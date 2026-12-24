import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const EDITOR_ROOT = path.resolve(__dirname, '..');

// 极简 .env 加载器（避免额外依赖）；已存在的环境变量优先
const envFile = path.join(EDITOR_ROOT, '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#') && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
}

export const BLOG_ROOT = path.resolve(
  process.env.BLOG_ROOT || path.join(EDITOR_ROOT, '..', 'DanielToyama-homepage')
);
export const PORT = parseInt(process.env.PORT || '4870', 10);
export const ADMIN_USERNAME = process.env.ADMIN_USERNAME || 'admin';
export const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
// 未配置密码：只绑本机；配置了密码：默认对外开放（供内网穿透），HOST 可覆盖
export const HOST = process.env.HOST || (ADMIN_PASSWORD ? '0.0.0.0' : '127.0.0.1');

// 网页预览的博客站点地址（默认相对路径 preview：经编辑器内置代理转发到本机 dev server）
export const PREVIEW_BASE_URL = (
  process.env.PREVIEW_BASE_URL || 'preview'
).replace(/\/+$/, '');

const rawBase = (process.env.BASE_PATH || '').trim();
export const BASE_PATH = rawBase ? '/' + rawBase.replace(/^\/+|\/+$/g, '') : '';

if (!fs.existsSync(BLOG_ROOT) || !fs.existsSync(path.join(BLOG_ROOT, '.git'))) {
  console.warn(`[警告] BLOG_ROOT 不是一个 git 仓库: ${BLOG_ROOT}`);
  console.warn('请在 .env 中把 BLOG_ROOT 指向博客仓库目录。');
}
