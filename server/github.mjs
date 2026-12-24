import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { simpleGit } from 'simple-git';
import { BLOG_ROOT, EDITOR_ROOT } from './env.mjs';
import { HttpError } from './paths.mjs';

// GitHub API 上传模式：不依赖服务器的 git 登录，用 Personal Access Token 直接提交。
// 通过 Git Data API（blob → tree → commit → 更新 ref）在远程分支上生成一个提交。
const CONFIG_FILE = path.join(EDITOR_ROOT, '.github-config.json');
const API_URL = (process.env.GITHUB_API_URL || 'https://api.github.com').replace(/\/+$/, '');
const DEFAULT_REPO = 'DanielToyama/DanielToyama-homepage';
const DEFAULT_BRANCH = 'master';
// 允许通过 API 上传的目录（与编辑器路径白名单一致）
const TOPS = ['blog', 'docs', 'static'];

// ---------- 配置存取 ----------
async function readFileConfig() {
  try {
    return JSON.parse(await fs.readFile(CONFIG_FILE, 'utf8')) || {};
  } catch {
    return {};
  }
}

export async function getGithubConfig() {
  const file = await readFileConfig();
  return {
    token: process.env.GITHUB_TOKEN || file.token || '',
    repo: process.env.GITHUB_REPO || file.repo || DEFAULT_REPO,
    branch: process.env.GITHUB_BRANCH || file.branch || DEFAULT_BRANCH,
    fromEnv: {
      token: !!process.env.GITHUB_TOKEN,
      repo: !!process.env.GITHUB_REPO,
      branch: !!process.env.GITHUB_BRANCH,
    },
  };
}

// 对外配置视图：Token 只写不读，任何接口都只返回“是否已写入”，绝不返回 Token 本体或片段
export async function publicGithubConfig() {
  const c = await getGithubConfig();
  return {
    configured: !!(c.token && c.repo && c.branch),
    hasToken: !!c.token,
    repo: c.repo,
    branch: c.branch,
    fromEnv: c.fromEnv,
  };
}

export async function saveGithubConfig({ token, repo, branch }) {
  const file = await readFileConfig();
  if (typeof token === 'string' && token.trim()) {
    if (/\s/.test(token.trim())) throw new HttpError(400, 'Token 不能包含空白字符');
    file.token = token.trim();
  }
  if (typeof repo === 'string' && repo.trim()) {
    const r = repo.trim();
    const parts = r.split('/');
    if (
      parts.length !== 2 ||
      parts.some((s) => !/^[A-Za-z0-9_.-]+$/.test(s) || s === '.' || s === '..')
    ) {
      throw new HttpError(400, '仓库格式应为 owner/repo');
    }
    file.repo = r;
  }
  if (typeof branch === 'string' && branch.trim()) {
    const b = branch.trim();
    if (
      !/^[A-Za-z0-9_][A-Za-z0-9._/-]*$/.test(b) ||
      b.includes('..') ||
      b.endsWith('/') ||
      b.endsWith('.lock')
    ) {
      throw new HttpError(400, '分支名不合法');
    }
    file.branch = b;
  }
  await fs.writeFile(CONFIG_FILE, JSON.stringify(file, null, 2), { mode: 0o600 });
  await fs.chmod(CONFIG_FILE, 0o600).catch(() => {});
  return publicGithubConfig();
}

// ---------- GitHub REST 请求 ----------
async function gh(cfg, method, apiPath, body) {
  if (!cfg.token) throw new HttpError(400, '尚未配置 GitHub Token');
  let res;
  try {
    res = await fetch(API_URL + apiPath, {
      method,
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'blog-editor',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new HttpError(502, `无法连接 GitHub API：${e.message}`);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* 非 JSON */
  }
  if (!res.ok) {
    const msg = data?.message || text || `HTTP ${res.status}`;
    // 注意：不要把 401 透传给前端（前端会把 401 当作编辑器登录失效），统一转成 400
    if (res.status === 401) throw new HttpError(400, 'GitHub Token 无效或已过期');
    if (res.status === 403 && /rate limit/i.test(msg)) {
      throw new HttpError(429, `GitHub API 触发限流：${msg}`);
    }
    if (res.status === 404) {
      throw new HttpError(400, `GitHub 资源不存在（检查仓库、分支名或 Token 权限）：${msg}`);
    }
    if (res.status === 422) {
      throw new HttpError(409, `GitHub 拒绝了请求：${msg}`);
    }
    throw new HttpError(res.status >= 500 ? 502 : 400, `GitHub API 错误：${msg}`);
  }
  return data;
}

const repoPath = (cfg) => `/repos/${cfg.repo}`;
const branchPath = (cfg) => cfg.branch.split('/').map(encodeURIComponent).join('/');

async function getHead(cfg) {
  const ref = await gh(cfg, 'GET', `${repoPath(cfg)}/git/ref/heads/${branchPath(cfg)}`);
  if (!ref?.object?.sha) throw new HttpError(400, '无法获取远程分支 HEAD');
  return ref.object.sha;
}

async function getCommitTreeSha(cfg, commitSha) {
  const c = await gh(cfg, 'GET', `${repoPath(cfg)}/git/commits/${commitSha}`);
  if (!c?.tree?.sha) throw new HttpError(400, '无法获取远程提交树');
  return c.tree.sha;
}

// 只拉取白名单目录（blog/docs/static）的远端文件，避免整库 tree 过大被截断
async function getRemoteFiles(cfg, rootTreeSha) {
  const map = new Map();
  const root = await gh(cfg, 'GET', `${repoPath(cfg)}/git/trees/${rootTreeSha}`);
  for (const entry of root.tree || []) {
    if (entry.type !== 'tree' || !TOPS.includes(entry.path)) continue;
    const sub = await gh(
      cfg,
      'GET',
      `${repoPath(cfg)}/git/trees/${entry.sha}?recursive=1`
    );
    if (sub.truncated) {
      throw new HttpError(400, '远程目录树过大被 GitHub 截断，无法安全对比');
    }
    for (const f of sub.tree || []) {
      if (f.type === 'blob') map.set(`${entry.path}/${f.path}`, f.sha);
    }
  }
  return map;
}

// ---------- 本地文件与 blob sha ----------
function isBinary(buf) {
  const n = Math.min(buf.length, 8000);
  for (let i = 0; i < n; i++) if (buf[i] === 0) return true;
  return false;
}

// 文本文件统一成 LF 再算 sha / 上传，避免 Windows CRLF 检出导致整库被当成修改
function normalizeContent(buf) {
  if (isBinary(buf)) return buf;
  const s = buf.toString('utf8');
  if (!s.includes('\r\n')) return buf;
  return Buffer.from(s.replace(/\r\n/g, '\n'), 'utf8');
}

function blobSha(buf) {
  return crypto.createHash('sha1').update(`blob ${buf.length}\0`, 'utf8').update(buf).digest('hex');
}

async function walkDir(dirAbs, relPrefix, files) {
  let entries;
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name === 'node_modules') continue;
    const abs = path.join(dirAbs, e.name);
    const rel = `${relPrefix}/${e.name}`;
    if (e.isDirectory()) await walkDir(abs, rel, files);
    else if (e.isFile()) {
      const buf = normalizeContent(await fs.readFile(abs));
      files.set(rel, { sha: blobSha(buf), abs });
    }
  }
}

async function getLocalFiles() {
  const files = new Map();
  const tops = new Set();
  for (const top of TOPS) {
    const topAbs = path.join(BLOG_ROOT, top);
    try {
      const st = await fs.stat(topAbs);
      if (!st.isDirectory()) continue;
    } catch {
      continue;
    }
    tops.add(top);
    await walkDir(topAbs, top, files);
  }
  return { files, tops };
}

function validateRelPath(p) {
  const raw = String(p || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const clean = path.posix.normalize(raw);
  if (!clean || clean === '.' || clean !== raw || raw.includes('..')) {
    throw new HttpError(400, `非法路径：${p}`);
  }
  const top = clean.split('/')[0];
  if (!TOPS.includes(top)) throw new HttpError(403, `只能上传 ${TOPS.join('/ ')} 目录内的文件`);
  return clean;
}

// ---------- 状态对比与上传 ----------
async function detectBehindWarning(cfg, remoteHead) {
  try {
    const localHead = (await simpleGit({ baseDir: BLOG_ROOT }).revparse(['HEAD'])).trim();
    if (!localHead || localHead === remoteHead) return '';
    const cmp = await gh(
      cfg,
      'GET',
      `${repoPath(cfg)}/compare/${localHead}...${remoteHead}`
    );
    if (cmp.status === 'ahead') {
      return `本地仓库落后远程 ${cmp.ahead_by} 个提交；下面的差异只是“本地内容 vs 远程最新”的对比，建议先同步本地或核对后再上传。`;
    }
    if (cmp.status === 'diverged') {
      return `本地与远程已分叉（本地领先 ${cmp.ahead_by}，落后 ${cmp.behind_by}）；上传会覆盖下方列出的文件，请确认无误。`;
    }
    return '';
  } catch {
    // 没有本地 git、或 compare 失败：不影响 API 上传
    return '';
  }
}

export async function getGithubChanges() {
  const cfg = await getGithubConfig();
  if (!cfg.token) throw new HttpError(400, '尚未配置 GitHub Token');
  const headSha = await getHead(cfg);
  const treeSha = await getCommitTreeSha(cfg, headSha);
  const remote = await getRemoteFiles(cfg, treeSha);
  const { files: local, tops } = await getLocalFiles();
  const changes = [];
  for (const [p, l] of local) {
    if (!remote.has(p)) changes.push({ path: p, status: 'added' });
    else if (remote.get(p) !== l.sha) changes.push({ path: p, status: 'modified' });
  }
  for (const p of remote.keys()) {
    if (!local.has(p) && tops.has(p.split('/')[0])) {
      changes.push({ path: p, status: 'deleted' });
    }
  }
  changes.sort((a, b) => a.path.localeCompare(b.path));
  const warning = await detectBehindWarning(cfg, headSha);
  return { repo: cfg.repo, branch: cfg.branch, headSha, changes, warning };
}

let cachedAuthor = null;

async function getAuthor(cfg) {
  if (process.env.GITHUB_AUTHOR_NAME || process.env.GITHUB_AUTHOR_EMAIL) {
    return {
      name: process.env.GITHUB_AUTHOR_NAME || 'blog-editor',
      email: process.env.GITHUB_AUTHOR_EMAIL || 'blog-editor@users.noreply.github.com',
    };
  }
  if (cachedAuthor && cachedAuthor.token === cfg.token) return cachedAuthor.author;
  try {
    const u = await gh(cfg, 'GET', '/user');
    if (u?.login) {
      const author = {
        name: u.name || u.login,
        email: `${u.id}+${u.login}@users.noreply.github.com`,
      };
      cachedAuthor = { token: cfg.token, author };
      return author;
    }
  } catch {
    /* 退回让 GitHub 使用 Token 用户作为提交者 */
  }
  return null;
}

export async function pushGithub({ message, paths }) {
  const cfg = await getGithubConfig();
  if (!cfg.token) throw new HttpError(400, '尚未配置 GitHub Token');
  const msg = String(message || '').trim();
  if (!msg) throw new HttpError(400, '提交信息不能为空');

  const headSha = await getHead(cfg);
  const rootTreeSha = await getCommitTreeSha(cfg, headSha);
  const remote = await getRemoteFiles(cfg, rootTreeSha);
  const { files: local, tops } = await getLocalFiles();

  let targets;
  if (Array.isArray(paths) && paths.length) {
    targets = [...new Set(paths.map(validateRelPath))];
  } else {
    // 未指定路径：上传全部差异（与 getGithubChanges 保持一致）
    targets = [];
    for (const [p, l] of local) if (remote.get(p) !== l.sha) targets.push(p);
    for (const p of remote.keys()) {
      if (!local.has(p) && tops.has(p.split('/')[0])) targets.push(p);
    }
    targets = [...new Set(targets)];
  }

  const treeEntries = [];
  for (const p of targets) {
    const l = local.get(p);
    if (l) {
      if (remote.get(p) === l.sha) continue; // 远端已是最新，不必重复上传
      const buf = normalizeContent(await fs.readFile(l.abs));
      const blob = await gh(cfg, 'POST', `${repoPath(cfg)}/git/blobs`, {
        content: buf.toString('base64'),
        encoding: 'base64',
      });
      treeEntries.push({ path: p, mode: '100644', type: 'blob', sha: blob.sha });
    } else if (remote.has(p)) {
      // 本地已删除 → 在远程 tree 中删除
      treeEntries.push({ path: p, mode: '100644', type: 'blob', sha: null });
    }
  }
  if (!treeEntries.length) {
    throw new HttpError(400, '没有可上传的变更（远端已是最新，或所选文件不存在）');
  }

  const tree = await gh(cfg, 'POST', `${repoPath(cfg)}/git/trees`, {
    base_tree: rootTreeSha,
    tree: treeEntries,
  });

  const payload = {
    message: msg,
    tree: tree.sha,
    parents: [headSha],
  };
  const author = await getAuthor(cfg);
  if (author) {
    payload.author = author;
    payload.committer = author;
  }
  const commit = await gh(cfg, 'POST', `${repoPath(cfg)}/git/commits`, payload);

  await gh(cfg, 'PATCH', `${repoPath(cfg)}/git/refs/heads/${branchPath(cfg)}`, {
    sha: commit.sha,
    force: false,
  });

  return {
    ok: true,
    commit: commit.sha.slice(0, 7),
    sha: commit.sha,
    count: treeEntries.length,
    url: `https://github.com/${cfg.repo}/commit/${commit.sha}`,
  };
}

export async function getGithubLog(count = 20) {
  const cfg = await getGithubConfig();
  if (!cfg.token) throw new HttpError(400, '尚未配置 GitHub Token');
  const n = Math.min(Math.max(parseInt(count, 10) || 20, 1), 100);
  const data = await gh(
    cfg,
    'GET',
    `${repoPath(cfg)}/commits?sha=${encodeURIComponent(cfg.branch)}&per_page=${n}`
  );
  return (Array.isArray(data) ? data : []).map((c) => ({
    hash: c.sha.slice(0, 7),
    sha: c.sha,
    message: String(c.commit?.message || '').split('\n')[0],
    author: c.commit?.author?.name || c.author?.login || '',
    date: c.commit?.author?.date || '',
    url: c.html_url || '',
  }));
}
