import path from 'node:path';
import { BLOG_ROOT } from './env.mjs';

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// 所有 API 里的 path 参数都视作“仓库内相对路径”，统一：
// 1) 反斜杠转正斜杠 2) 去 URL 前导斜杠 3) normalize 4) 校验顶层目录白名单 + 防目录穿越
export function resolveSafe(rel, { tops = ['blog', 'docs', 'static'] } = {}) {
  const raw = String(rel || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (raw.includes('\0')) throw new HttpError(400, '非法路径');
  // 任何一段出现 .. 都直接拒绝，不做“悄悄剥掉前缀”的容错
  if (raw.split('/').some((seg) => seg === '..')) throw new HttpError(403, '路径越界');
  const clean = path.posix.normalize(raw);
  if (!clean || clean === '.' || clean.startsWith('..')) {
    throw new HttpError(400, '非法路径');
  }
  const top = clean.split('/')[0];
  if (!tops.includes(top)) {
    throw new HttpError(403, `只允许访问 ${tops.join('/ ')} 目录`);
  }
  const rootAbs = path.resolve(BLOG_ROOT);
  const abs = path.resolve(rootAbs, clean);
  const topAbs = path.resolve(rootAbs, top);
  if (abs !== topAbs && !abs.startsWith(topAbs + path.sep)) {
    throw new HttpError(403, '路径越界');
  }
  return { abs, rel: clean };
}

export function isImage(name) {
  return /\.(png|jpe?g|gif|webp|svg|avif|ico|bmp)$/i.test(name);
}

export function isMarkdown(name) {
  return /\.(md|mdx)$/i.test(name);
}
