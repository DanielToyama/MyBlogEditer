import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { simpleGit } from 'simple-git';
import { BLOG_ROOT } from './env.mjs';
import { resolveSafe, HttpError } from './paths.mjs';

const git = simpleGit({ baseDir: BLOG_ROOT, config: ['core.quotepath=false'] });

const clean = (p) => String(p || '').replace(/\\/g, '/');

export async function status() {
  const s = await git.status();
  return {
    branch: s.current,
    tracking: s.tracking,
    ahead: s.ahead,
    behind: s.behind,
    merging: fs.existsSync(path.join(BLOG_ROOT, '.git', 'MERGE_HEAD')),
    rebasing: fs.existsSync(path.join(BLOG_ROOT, '.git', 'REBASE_HEAD')),
    conflicted: (s.conflicted || []).map(clean),
    files: (s.files || []).map((f) => ({
      path: clean(f.path),
      x: f.index, // 暂存区状态
      y: f.working_dir, // 工作区状态
    })),
  };
}

function assertRepoPaths(paths) {
  if (!Array.isArray(paths)) throw new HttpError(400, 'paths 必须是数组');
  const out = [];
  for (const p of paths) {
    const raw = String(p ?? '');
    if (!raw || raw.includes('\0') || path.isAbsolute(raw)) throw new HttpError(400, '非法文件路径');
    const norm = raw.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!norm || norm.split('/').some((seg) => seg === '..')) throw new HttpError(403, '路径越界');
    out.push(norm);
  }
  return out;
}

export async function stage(paths) {
  if (!paths || !paths.length) await git.raw(['add', '-A']);
  else await git.raw(['add', '--', ...assertRepoPaths(paths)]);
  return { ok: true };
}

export async function unstage(paths) {
  if (!paths || !paths.length) throw new HttpError(400, '未指定文件');
  await git.raw(['reset', 'HEAD', '--', ...assertRepoPaths(paths)]);
  return { ok: true };
}

export async function commit({ message, paths }) {
  const msg = String(message || '').trim();
  if (!msg) throw new HttpError(400, '提交信息不能为空');
  if (paths && paths.length) {
    const r = await git.commit(msg, assertRepoPaths(paths));
    return { ok: true, commit: r.commit };
  }
  const r = await git.commit(msg);
  return { ok: true, commit: r.commit };
}

export async function push() {
  try {
    await git.push();
    return { ok: true };
  } catch (e) {
    throw new HttpError(500, `推送失败：${firstLines(e.message)}`);
  }
}

export async function pull() {
  try {
    const r = await git.pull(['--no-rebase']);
    return { ok: true, summary: r.summary || null, files: (r.files || []).map(clean) };
  } catch (e) {
    const msg = e.message || String(e);
    const conflict = /CONFLICT|conflict/i.test(msg);
    throw new HttpError(
      conflict ? 409 : 500,
      conflict ? `拉取产生冲突：${firstLines(msg)}` : `拉取失败：${firstLines(msg)}`
    );
  }
}

export async function log(count = 20) {
  const r = await git.log({ maxCount: Math.min(Number(count) || 20, 100) });
  return (r.all || []).map((c) => ({
    hash: c.hash.slice(0, 7),
    message: c.message,
    author: c.author_name,
    date: c.date,
  }));
}

export async function branches() {
  const r = await git.branchLocal();
  return { current: r.current, all: r.all };
}

export async function checkout(branch) {
  const b = String(branch || '');
  // 禁止前导 -（防被 git 当成选项）和 ..，其余格式交给 git 校验
  if (!/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(b) || b.includes('..')) {
    throw new HttpError(400, '非法分支名');
  }
  try {
    await git.raw(['check-ref-format', '--branch', b]);
  } catch {
    throw new HttpError(400, '非法分支名');
  }
  await git.raw(['checkout', b]);
  return { ok: true };
}

export async function diff(relPath, staged) {
  const { rel } = resolveSafe(relPath);
  if (staged) return git.diff(['--cached', '--', rel]);
  return git.diff(['--', rel]);
}

// 冲突解决后写回并标记已解决
export async function resolveConflict(relPath, content) {
  const { abs, rel } = resolveSafe(relPath, { tops: ['blog', 'docs'] });
  await fsp.writeFile(abs, String(content ?? ''), 'utf8');
  await git.raw(['add', '--', rel]);
  return { ok: true };
}

export async function abortMerge() {
  await git.raw(['merge', '--abort']);
  return { ok: true };
}

export async function discard(paths) {
  if (!paths || !paths.length) throw new HttpError(400, '未指定文件');
  const s = await git.status();
  const map = new Map((s.files || []).map((f) => [clean(f.path), f]));
  for (const p of paths) {
    const { abs, rel } = resolveSafe(p);
    const f = map.get(rel);
    const x = f?.index;
    const y = f?.working_dir;
    if (x === '?' && y === '?') {
      // 未跟踪：直接删除（可能是目录）
      await fsp.rm(abs, { recursive: true, force: true });
    } else if (x === 'A' || (x === '?' && y === 'A')) {
      // 新增并已暂存（HEAD 里没有）：还原为未跟踪再删除
      await git.raw(['reset', 'HEAD', '--', rel]).catch(() => {});
      await fsp.rm(abs, { recursive: true, force: true });
    } else {
      // 已跟踪文件：恢复到 HEAD
      await git.raw(['checkout', 'HEAD', '--', rel]);
    }
  }
  return { ok: true };
}

function firstLines(msg, n = 6) {
  return String(msg).split(/\r?\n/).filter(Boolean).slice(0, n).join('\n');
}
