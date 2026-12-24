import fs from 'node:fs/promises';
import path from 'node:path';
import matter from 'gray-matter';
import { BLOG_ROOT } from './env.mjs';
import { resolveSafe, isMarkdown, HttpError, isImage } from './paths.mjs';

const p2 = (n) => String(n).padStart(2, '0');

// js-yaml 可能把无引号的日期解析成 Date，统一转回本地时间字符串
function normDate(value) {
  if (value instanceof Date && !isNaN(value)) {
    return `${value.getFullYear()}-${p2(value.getMonth() + 1)}-${p2(value.getDate())}T${p2(value.getHours())}:${p2(value.getMinutes())}`;
  }
  return value === undefined || value === null ? '' : String(value);
}

// 博客新特性「随笔」：frontmatter 写 short: true，或者把 title 显式留空。
// 列表页只显示 description 摘要、不显示标题，详情页标题视觉隐藏。
function isShortData(data) {
  return data.short === true || data.title === '';
}

async function walkMd(dirAbs, rel, out, depth = 0) {
  if (depth > 6) return;
  let entries;
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const childAbs = path.join(dirAbs, e.name);
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) await walkMd(childAbs, childRel, out, depth + 1);
    else if (isMarkdown(e.name)) out.push(await describe(childRel, childAbs));
  }
}

async function describe(rel, abs) {
  const raw = await fs.readFile(abs, 'utf8');
  const parsed = matter(raw);
  const st = await fs.stat(abs);
  const dirRel = path.posix.dirname(rel);
  const flat = dirRel === 'blog' || dirRel === 'docs';
  const short = isShortData(parsed.data);
  let title = typeof parsed.data.title === 'string' ? parsed.data.title : '';
  if (!short && !title) {
    const m = parsed.content.match(/^#\s+(.+)$/m);
    title = m ? m[1].trim() : path.basename(rel, path.extname(rel));
  }
  const description =
    typeof parsed.data.description === 'string' ? parsed.data.description : '';
  const date =
    normDate(parsed.data.date) || path.basename(rel).match(/^\d{4}-\d{1,2}-\d{1,2}/)?.[0] || '';
  return {
    path: rel,
    title,
    description,
    short,
    date,
    slug: typeof parsed.data.slug === 'string' ? parsed.data.slug : '',
    tags: Array.isArray(parsed.data.tags) ? parsed.data.tags.map(String) : [],
    draft: parsed.data.draft === true,
    layout: flat ? 'flat' : 'folder',
    words: parsed.content.replace(/\s/g, '').length,
    mtime: st.mtimeMs,
  };
}

export async function listPosts() {
  const posts = [];
  const docs = [];
  await walkMd(path.join(BLOG_ROOT, 'blog'), 'blog', posts);
  await walkMd(path.join(BLOG_ROOT, 'docs'), 'docs', docs);
  const byDate = (a, b) =>
    String(b.date).localeCompare(String(a.date)) || a.path.localeCompare(b.path);
  posts.sort(byDate);
  docs.sort(byDate);
  return { posts, docs };
}

// 文章的资源文件夹：文件夹式 → 文章所在目录；单文件式 → 同名兄弟文件夹
export function assetDirFor(rel) {
  const dirRel = path.posix.dirname(rel);
  const flat = dirRel === 'blog' || dirRel === 'docs';
  const base = path.basename(rel, path.extname(rel));
  return flat
    ? { assetDir: `${dirRel}/${base}`, refBase: `./${base}/`, flat }
    : { assetDir: dirRel, refBase: './', flat };
}

async function listTree(dirAbs, depth = 0) {
  const node = { files: [], folders: [] };
  let entries;
  try {
    entries = await fs.readdir(dirAbs, { withFileTypes: true });
  } catch {
    return node;
  }
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    if (e.isFile()) {
      node.files.push({ name: e.name, image: isImage(e.name) });
    } else if (e.isDirectory() && depth < 2) {
      node.folders.push({ name: e.name, ...(await listTree(path.join(dirAbs, e.name), depth + 1)) });
    }
  }
  node.files.sort((a, b) => a.name.localeCompare(b.name));
  node.folders.sort((a, b) => a.name.localeCompare(b.name));
  return node;
}

export async function getPost(relPath) {
  const { abs, rel } = resolveSafe(relPath, { tops: ['blog', 'docs'] });
  if (!isMarkdown(path.basename(rel))) throw new HttpError(400, '只能打开 .md 文件');
  let raw;
  try {
    raw = await fs.readFile(abs, 'utf8');
  } catch {
    throw new HttpError(404, '文章不存在');
  }
  const parsed = matter(raw);
  const st = await fs.stat(abs);
  const { assetDir, refBase, flat } = assetDirFor(rel);
  const tree = await listTree(path.join(BLOG_ROOT, assetDir));
  return {
    path: rel,
    frontmatter: parsed.data,
    body: parsed.content,
    mtime: st.mtimeMs,
    flat,
    short: isShortData(parsed.data),
    assetDir,
    refBase,
    files: tree,
  };
}

function cleanSlug(s) {
  return String(s || '')
    .replace(/[^a-zA-Z0-9-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function createPost({ title, slug, date, tags, layout, draft, short, description }) {
  title = String(title || '').trim();
  // 博客列表会自动把无标题文章按「随笔 · 日期」处理：标题留空就视为短随笔，不强制标题。
  const isShort = short === true || !title;
  const now = new Date();
  const dateStr =
    String(date || '').trim() || `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
  const datePart = dateStr.slice(0, 10);
  let slugClean = cleanSlug(slug) || cleanSlug(datePart) || 'post';
  const fm = {
    date: /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? `${dateStr}T12:00` : dateStr,
    slug: slugClean,
  };
  if (title) fm.title = title;
  fm.description = String(description || '');
  fm.tags = Array.isArray(tags) ? tags.map(String).filter(Boolean) : [];
  if (isShort) fm.short = true;
  if (draft) fm.draft = true;
  fm.authors = { name: '兔兔', image_url: '/img/rabbit.jpg' };

  let relFile = layout === 'flat' ? `blog/${slugClean}.md` : `blog/${slugClean}/${slugClean}.md`;
  let n = 1;
  for (;;) {
    try {
      await fs.access(path.join(BLOG_ROOT, relFile));
      n += 1;
      const suffixed = `${slugClean}-${n}`;
      relFile = layout === 'flat' ? `blog/${suffixed}.md` : `blog/${suffixed}/${suffixed}.md`;
      slugClean = suffixed;
      fm.slug = suffixed;
    } catch {
      break;
    }
  }
  const abs = path.join(BLOG_ROOT, relFile);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, matter.stringify(``, fm), 'utf8');
  return { path: relFile };
}

export async function savePost({ path: relPath, frontmatter, body, mtime, force }) {
  const { abs, rel } = resolveSafe(relPath, { tops: ['blog', 'docs'] });
  if (!isMarkdown(path.basename(rel))) throw new HttpError(400, '只能保存 .md 文件');
  const st = await fs.stat(abs).catch(() => null);
  if (st && mtime && !force && Math.abs(st.mtimeMs - Number(mtime)) > 2000) {
    throw new HttpError(409, '文件在磁盘上已被修改（可能被 pull 过），请刷新后再保存');
  }
  const fm = { ...(frontmatter || {}) };
  if (fm.date) fm.date = normDate(fm.date);
  if (Array.isArray(fm.tags)) fm.tags = fm.tags.map(String).filter(Boolean);
  // 统一 short / 空标题 / draft 的写法，贴合博客主题里的判断逻辑：
  // 没有标题的文章自动按短随笔保存（short: true），不强制标题。
  const hasTitle = typeof fm.title === 'string' && fm.title.trim() !== '';
  const isShort = fm.short === true || !hasTitle;
  if (isShort) {
    fm.short = true;
    if (!hasTitle) delete fm.title;
  } else {
    delete fm.short;
  }
  if (fm.draft !== true) delete fm.draft;
  if (fm.description === undefined) fm.description = '';
  await fs.writeFile(abs, matter.stringify(body || '', fm), 'utf8');
  const after = await fs.stat(abs);
  return { ok: true, mtime: after.mtimeMs };
}
