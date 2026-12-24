import fs from 'node:fs/promises';
import path from 'node:path';
import { resolveSafe, isMarkdown, HttpError } from './paths.mjs';

// 图片导入遵循现有结构：
// - 文件夹式文章 blog/xxx/xxx.md → 图片存 blog/xxx/（可再建子文件夹），引用 ./name.jpg
// - 单文件式文章 blog/xxx.md     → 自动建资源文件夹 blog/xxx/，引用 ./xxx/name.jpg
export function assetTarget(relPostPath, subfolder) {
  const { abs: postAbs, rel } = resolveSafe(relPostPath, { tops: ['blog', 'docs'] });
  if (!isMarkdown(path.basename(rel))) throw new HttpError(400, 'path 必须指向 .md 文章');
  const dirAbs = path.dirname(postAbs);
  const base = path.basename(rel, path.extname(rel));
  const dirRel = path.posix.dirname(rel);
  const flat = dirRel === 'blog' || dirRel === 'docs';
  let targetAbs = dirAbs;
  let refPrefix = './';
  if (flat) {
    targetAbs = path.join(dirAbs, base);
    refPrefix = `./${base}/`;
  }
  const sub = sanitizeSub(subfolder);
  if (sub) {
    targetAbs = path.join(targetAbs, sub);
    refPrefix += `${sub}/`;
  }
  return { targetAbs, refPrefix, postDirAbs: dirAbs, flat };
}

// markdown 引用里的编码：保留中文等可读字符，只处理会破坏 URL/markdown 解析的字符
export function encodeRef(name) {
  return name
    .replace(/%/g, '%25')
    .replace(/[\s()[\]]/g, (c) => encodeURIComponent(c));
}

function sanitizeSub(subfolder) {
  const sub = String(subfolder || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!sub) return '';
  if (sub.split('/').some((s) => !s || s === '.' || s === '..')) {
    throw new HttpError(400, '非法的子文件夹名');
  }
  return sub;
}

// busboy 按 latin1 解析 multipart 文件名，UTF-8 中文名会变成乱码；回转修复。
// 仅当回转结果不含 U+FFFD（即确为被读坏的 UTF-8）时才替换，真正的 latin1 字符不受影响。
function fixMojibake(name) {
  if (!/[\u0080-\u00ff]/.test(name)) return name;
  const round = Buffer.from(name, 'latin1').toString('utf8');
  return round.includes('\uFFFD') ? name : round;
}

function sanitizeName(name) {
  const base = path
    .basename(String(name || ''))
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '')
    .trim();
  return fixMojibake(base) || 'image';
}

async function uniquePath(dirAbs, name) {
  await fs.mkdir(dirAbs, { recursive: true });
  const ext = path.extname(name);
  const stem = ext ? name.slice(0, -ext.length) : name;
  let candidate = path.join(dirAbs, name);
  let i = 1;
  for (;;) {
    try {
      await fs.access(candidate);
      i += 1;
      candidate = path.join(dirAbs, `${stem}-${i}${ext}`);
    } catch {
      return candidate;
    }
  }
}

export async function saveBuffer(dirAbs, name, buffer) {
  const target = await uniquePath(dirAbs, sanitizeName(name));
  await fs.writeFile(target, buffer);
  return path.basename(target);
}

export async function uploadImages(relPostPath, subfolder, files) {
  const { targetAbs, refPrefix } = assetTarget(relPostPath, subfolder);
  const items = [];
  for (const f of files) {
    const saved = await saveBuffer(targetAbs, f.originalname, f.buffer);
    items.push({
      name: saved,
      snippet: `![](${refPrefix}${encodeRef(saved)})`,
    });
  }
  return items;
}

export async function makeDir(relPostPath, subfolder) {
  const { targetAbs } = assetTarget(relPostPath, null);
  const sub = sanitizeSub(subfolder);
  if (!sub) throw new HttpError(400, '文件夹名不能为空');
  await fs.mkdir(path.join(targetAbs, sub), { recursive: true });
  return { ok: true };
}
