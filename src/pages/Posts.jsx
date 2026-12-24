import React, { useEffect, useState } from 'react';
import { api, toast, nav, fmtDate } from '../api.js';

function NewPostModal({ allTags, onClose, onCreated }) {
  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const dateDefault = `${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;

  const [title, setTitle] = useState('');
  const [slug, setSlug] = useState(dateDefault);
  const [date, setDate] = useState(dateDefault);
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [layout, setLayout] = useState('folder');
  const [draft, setDraft] = useState(false);
  const [shortPost, setShortPost] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const isShortNote = shortPost || !title.trim();
    setBusy(true);
    try {
      const r = await api.post('api/posts', {
        title,
        slug,
        date,
        description,
        tags: tags.split(/[,，]/).map((s) => s.trim()).filter(Boolean),
        layout,
        draft,
        short: isShortNote,
      });
      toast(isShortNote ? '随笔已创建' : '文章已创建');
      onCreated(r.path);
    } catch (e2) {
      toast(e2.message, 'error');
      setBusy(false);
    }
  };

  const toggleTag = (t) => {
    const list = tags.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
    if (list.includes(t)) setTags(list.filter((x) => x !== t).join(', '));
    else setTags([...list, t].join(', '));
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <form className="card modal" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>新建{shortPost ? '随笔' : '文章'}</h2>
        <label className="radio">
          <input
            type="checkbox"
            checked={shortPost}
            onChange={(e) => setShortPost(e.target.checked)}
          />
          短随笔（frontmatter 写 <code>short: true</code>，不强制标题；列表显示「随笔 · 日期」，摘要留空时自动取正文）
        </label>
        <label>
          标题（随笔可不填，留空则按随笔处理）
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
            placeholder={shortPost ? '短随笔一般留空' : '文章标题（留空 = 随笔）'}
          />
        </label>
        <label>
          slug（文件名，只留字母数字-_)
          <input value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="2026-10-28-my-post" />
        </label>
        <label>
          日期
          <input type="date" value={date.slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label>
          {shortPost ? '摘要 description（可选，留空时自动取正文摘要）' : '摘要 description'}
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={shortPost ? '可留空，博客列表会自动从正文生成摘要' : '可选，博客列表页会显示摘要'}
          />
        </label>
        <label>
          标签（逗号分隔）
          <input value={tags} onChange={(e) => setTags(e.target.value)} placeholder="工具, 技术" />
        </label>
        {allTags.length > 0 && (
          <div className="tag-suggest">
            {allTags.map((t) => (
              <button type="button" key={t} className="chip" onClick={() => toggleTag(t)}>
                {t}
              </button>
            ))}
          </div>
        )}
        <div className="radio-row">
          <label className="radio">
            <input
              type="radio"
              checked={layout === 'folder'}
              onChange={() => setLayout('folder')}
            />
            文件夹式（图片放文章同目录，推荐）
          </label>
          <label className="radio">
            <input type="radio" checked={layout === 'flat'} onChange={() => setLayout('flat')} />
            单文件式（图片自动建同名文件夹）
          </label>
        </div>
        <label className="radio">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
          存为草稿（draft: true，不会发布）
        </label>
        <p className="muted hint">
          将创建{' '}
          {layout === 'folder'
            ? `blog/${slug || dateDefault}/${slug || dateDefault}.md`
            : `blog/${slug || dateDefault}.md`}
          {(shortPost || !title.trim()) && '（含 short: true）'}
        </p>
        <div className="btn-row">
          <button type="button" onClick={onClose}>
            取消
          </button>
          <button className="primary" disabled={busy}>
            {busy ? '创建中…' : '创建'}
          </button>
        </div>
      </form>
    </div>
  );
}

function shortNoteLabel(p) {
  const m = String(p.date || '').match(/^\d{4}-(\d{2})-(\d{2})/);
  return m ? `随笔 · ${m[1]}-${m[2]}` : '（无标题随笔）';
}

function PostList({ items, empty }) {
  if (!items.length) return <p className="muted">{empty}</p>;
  return (
    <div className="post-list">
      {items.map((p) => {
        const displayTitle = p.short
          ? p.description || p.title || shortNoteLabel(p)
          : p.title || p.description || p.path;
        return (
          <button key={p.path} className="post-item" onClick={() => nav.edit(p.path)}>
            <div className="post-main">
              <span className="post-title">
                {p.short && <span className="badge short">随笔</span>}
                {displayTitle}
                {p.draft && <span className="badge draft">草稿</span>}
                {p.layout === 'flat' && <span className="badge">单文件</span>}
              </span>
              {!p.short && p.description && <span className="post-desc">{p.description}</span>}
              <span className="post-path">{p.path}</span>
            </div>
            <div className="post-meta">
              {fmtDate(p.date)}
              {p.tags?.length > 0 && <span className="post-tags">{p.tags.join(' / ')}</span>}
              <span>{p.words} 字</span>
            </div>
          </button>
        );
      })}
    </div>
  );
}

export default function Posts() {
  const [data, setData] = useState(null);
  const [tab, setTab] = useState('posts');
  const [showNew, setShowNew] = useState(false);
  const [q, setQ] = useState('');

  const load = async () => {
    try {
      setData(await api.get('api/posts'));
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  useEffect(() => {
    load();
  }, []);

  const allTags = [...new Set((data?.posts || []).flatMap((p) => p.tags))].sort();
  const filter = (list) => {
    const kw = q.trim().toLowerCase();
    if (!kw) return list;
    return list.filter(
      (p) =>
        p.title.toLowerCase().includes(kw) ||
        (p.description || '').toLowerCase().includes(kw) ||
        p.path.toLowerCase().includes(kw) ||
        p.tags.some((t) => t.toLowerCase().includes(kw))
    );
  };

  return (
    <div className="page">
      <div className="toolbar">
        <div className="seg">
          <button
            className={tab === 'posts' ? 'seg-item active' : 'seg-item'}
            onClick={() => setTab('posts')}
          >
            博客文章
          </button>
          <button
            className={tab === 'docs' ? 'seg-item active' : 'seg-item'}
            onClick={() => setTab('docs')}
          >
            文档页
          </button>
        </div>
        <input
          className="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="搜索标题 / 摘要 / 路径 / 标签…"
        />
        <button className="primary" onClick={() => setShowNew(true)}>
          ＋ 新建文章
        </button>
      </div>

      {!data ? (
        <p className="muted">加载中…</p>
      ) : tab === 'posts' ? (
        <PostList items={filter(data.posts)} empty="还没有博客文章" />
      ) : (
        <PostList items={filter(data.docs)} empty="docs/ 下没有文档" />
      )}

      {showNew && (
        <NewPostModal
          allTags={allTags}
          onClose={() => setShowNew(false)}
          onCreated={(path) => {
            setShowNew(false);
            nav.edit(path);
          }}
        />
      )}
    </div>
  );
}
