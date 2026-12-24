import React, { useEffect, useRef, useState, useDeferredValue } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { api, toast, nav } from '../api.js';
import MdEditor from '../components/MdEditor.jsx';

function posixDir(p) {
  const i = String(p).lastIndexOf('/');
  return i === -1 ? '' : p.slice(0, i);
}

// 把 md 里的相对引用解析成仓库内路径（预览时经 api/asset 读取）
function resolveRel(fromDir, href) {
  const parts = fromDir ? fromDir.split('/').filter(Boolean) : [];
  for (const seg of href.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function renderPreview(body, postPath) {
  const raw = marked.parse(body || '', { gfm: true, breaks: false });
  const doc = new DOMParser().parseFromString(raw, 'text/html');
  const fromDir = posixDir(postPath);
  doc.querySelectorAll('img').forEach((img) => {
    const src = img.getAttribute('src') || '';
    if (/^(https?:|data:|\/\/)/i.test(src)) return;
    img.setAttribute('src', `api/asset?path=${encodeURIComponent(resolveRel(fromDir, src))}`);
    img.setAttribute('loading', 'lazy');
  });
  doc.querySelectorAll('a').forEach((a) => {
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener');
  });
  return DOMPurify.sanitize(doc.body.innerHTML, { ADD_ATTR: ['target'] });
}

// 根据文章路径 + frontmatter.slug 推导真实博客页面地址
function articleWebUrl(base, postPath, fm) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  if (!b) return '';
  if (postPath.startsWith('blog/')) {
    const rawSlug = String(fm?.slug || '').trim().replace(/^\/+/, '');
    const slug = rawSlug || postPath.split('/').pop().replace(/\.mdx?$/i, '');
    return `${b}/blog/${slug.split('/').map(encodeURIComponent).join('/')}`;
  }
  if (postPath.startsWith('docs/')) {
    let rel = postPath.slice('docs/'.length).replace(/\.mdx?$/i, '');
    if (rel.endsWith('/index')) rel = rel.slice(0, -6);
    return `${b}/docs/${rel.split('/').map(encodeURIComponent).join('/')}`;
  }
  return b;
}

// 统一换行（CodeMirror 内部使用 LF），避免 Windows CRLF 在打开文章时被误判成修改
const normNl = (s) => String(s ?? '').replace(/\r\n?/g, '\n');

// 表单字段都是原始值，按字段名比较，忽略对象 key 顺序差异
function sameFm(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && a[k] === b[k]);
}

function fmToForm(fm) {
  const authors = Array.isArray(fm.authors) ? fm.authors[0] || {} : fm.authors || {};
  const title = typeof fm.title === 'string' ? fm.title : '';
  return {
    short: fm.short === true || fm.title === '',
    title,
    slug: typeof fm.slug === 'string' ? fm.slug : '',
    date: String(fm.date || '').slice(0, 16),
    description: typeof fm.description === 'string' ? fm.description : '',
    tags: Array.isArray(fm.tags) ? fm.tags.join(', ') : '',
    authorName: authors.name || '',
    authorImg: authors.image_url || '',
    draft: fm.draft === true,
  };
}

function formToFm(f) {
  const fm = { date: f.date, slug: f.slug };
  if (f.title && f.title.trim()) fm.title = f.title;
  fm.description = f.description;
  fm.tags = f.tags.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
  if (f.short || !String(f.title || '').trim()) fm.short = true;
  fm.authors = { name: f.authorName, image_url: f.authorImg };
  if (f.draft) fm.draft = true;
  return fm;
}

const TABLE_SNIPPET = '\n| 表头 | 表头 |\n| --- | --- |\n| 内容 | 内容 |\n';

export default function Editor({ postPath }) {
  const [post, setPost] = useState(null);
  const [fm, setFm] = useState(null);
  const [body, setBody] = useState('');
  const [mtime, setMtime] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [subfolder, setSubfolder] = useState('');
  const [showFm, setShowFm] = useState(false);
  const [showAssets, setShowAssets] = useState(false);
  const [mobileTab, setMobileTab] = useState('edit');
  const [busy, setBusy] = useState(false);
  const [previewTab, setPreviewTab] = useState('md');
  const [previewBase, setPreviewBase] = useState('');
  const [previewBaseInput, setPreviewBaseInput] = useState('');
  const [frameKey, setFrameKey] = useState(0);
  const editorApi = useRef(null);
  const fileInputRef = useRef(null);
  const importInputRef = useRef(null);

  const draftKey = `be-draft:${postPath}`;
  const initialRef = useRef(null); // 磁盘上的当前版本基准（不随草稿恢复而改变）
  const draftTimerRef = useRef(null);
  const clearDraftTimer = () => {
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
  };

  // 预览地址：优先 localStorage 覆盖，其次服务端 /api/config，最后默认本地 Docusaurus
  useEffect(() => {
    const saved = localStorage.getItem('be-preview-base');
    const apply = (serverBase) => {
      const base = saved !== null ? saved : serverBase || 'http://127.0.0.1:3000';
      setPreviewBase(base);
      setPreviewBaseInput(base);
    };
    api
      .get('api/config')
      .then((c) => apply(c?.previewBaseUrl))
      .catch(() => apply(''));
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const p = await api.get(`api/post?path=${encodeURIComponent(postPath)}`);
        const diskFm = fmToForm(p.frontmatter || {});
        const diskBody = normNl(p.body || '');
        let startFm = diskFm;
        let startBody = diskBody;
        clearDraftTimer();
        const draft = localStorage.getItem(draftKey);
        if (draft) {
          try {
            const d = JSON.parse(draft);
            const draftBody = normNl(d?.body);
            // 只取当前表单认识的字段，旧版本草稿缺字段时沿用磁盘值，避免误报
            const draftFm = {};
            for (const k of Object.keys(diskFm)) {
              draftFm[k] =
                d?.fm && Object.prototype.hasOwnProperty.call(d.fm, k) ? d.fm[k] : diskFm[k];
            }
            const differs = d && (draftBody !== diskBody || !sameFm(draftFm, diskFm));
            if (!differs) {
              // 草稿和磁盘内容完全一致：静默清掉，不打扰
              localStorage.removeItem(draftKey);
            } else if (
              confirm(
                `发现 ${new Date(d.savedAt).toLocaleString()} 的未保存草稿。\n\n确定 = 恢复草稿内容\n取消 = 忽略并丢弃草稿，显示磁盘上的当前内容`
              )
            ) {
              // 恢复草稿：以磁盘版本为基准，因此会正确显示「未保存」并保留草稿
              startFm = draftFm;
              startBody = draftBody;
            } else {
              // 忽略草稿：丢弃 localStorage 草稿，显示磁盘上的当前版本
              localStorage.removeItem(draftKey);
              toast('已忽略草稿，显示磁盘上的当前版本');
            }
          } catch {
            localStorage.removeItem(draftKey);
          }
        }
        // 基准永远是磁盘版本（即使恢复了草稿，也要和磁盘比出“未保存”）
        initialRef.current = { fm: diskFm, body: diskBody };
        setPost(p);
        setFm(startFm);
        setBody(startBody);
        setMtime(p.mtime);
      } catch (e) {
        toast(e.message, 'error');
        nav.posts();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postPath]);

  // 脏检测 + 草稿防丢
  useEffect(() => {
    if (!initialRef.current || fm === null) return;
    const isDirty =
      !sameFm(fm, initialRef.current.fm) ||
      normNl(body) !== normNl(initialRef.current.body);
    setDirty(isDirty);
    clearDraftTimer();
    if (isDirty) {
      draftTimerRef.current = setTimeout(() => {
        draftTimerRef.current = null;
        localStorage.setItem(draftKey, JSON.stringify({ fm, body, savedAt: Date.now() }));
      }, 500);
    } else {
      localStorage.removeItem(draftKey);
    }
    return () => clearDraftTimer();
  }, [fm, body]);

  const save = async () => {
    if (!post) return;
    // 标题留空就按短随笔保存，不强制标题（与博客列表的自动处理一致）
    const saveFm = fm.title.trim() ? fm : { ...fm, short: true };
    setBusy(true);
    try {
      const r = await api.put('api/post', {
        path: postPath,
        frontmatter: formToFm(saveFm),
        body,
        mtime,
      });
      setMtime(r.mtime);
      clearDraftTimer();
      initialRef.current = { fm: saveFm, body: normNl(body) };
      if (saveFm !== fm) setFm(saveFm);
      setDirty(false);
      localStorage.removeItem(draftKey);
      toast('已保存 ✓');
    } catch (e) {
      if (String(e.message).includes('已被修改')) {
        if (confirm('文件在磁盘上已被修改（可能被 pull 过）。强制覆盖吗？')) {
          try {
            const r = await api.put('api/post', {
              path: postPath,
              frontmatter: formToFm(saveFm),
              body,
              mtime,
              force: true,
            });
            setMtime(r.mtime);
            clearDraftTimer();
            initialRef.current = { fm: saveFm, body: normNl(body) };
            if (saveFm !== fm) setFm(saveFm);
            setDirty(false);
            localStorage.removeItem(draftKey);
            toast('已强制保存 ✓');
          } catch (e2) {
            toast(e2.message, 'error');
          }
        }
      } else {
        toast(e.message, 'error');
      }
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    const onKey = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fm, body, mtime]);

  const reloadAssets = async () => {
    try {
      const p = await api.get(`api/post?path=${encodeURIComponent(postPath)}`);
      setPost((old) => ({ ...old, files: p.files }));
    } catch {
      /* 忽略 */
    }
  };

  const uploadFiles = async (files) => {
    if (!files.length) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('path', postPath);
      if (subfolder.trim()) fd.append('subfolder', subfolder.trim());
      for (const f of files) fd.append('files', f);
      const r = await api.post('api/upload', fd);
      editorApi.current?.insert(r.items.map((i) => i.snippet).join('\n') + '\n');
      toast(`已上传 ${r.items.length} 个文件并插入引用`);
      reloadAssets();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  // 富文本粘贴 / 导入文件 → 服务端转 Markdown
  const convertThroughServer = async (blob, filename) => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('path', postPath);
      if (subfolder.trim()) fd.append('subfolder', subfolder.trim());
      fd.append('file', blob, filename);
      const r = await api.post('api/convert', fd);
      return r;
    } finally {
      setBusy(false);
    }
  };

  const onPasteHtml = async (html) => {
    const r = await convertThroughServer(new Blob([html], { type: 'text/html' }), 'paste.html');
    editorApi.current?.insert(r.markdown + '\n');
    if (r.images?.length) {
      toast(`富文本已转换，含 ${r.images.length} 张图片`);
      reloadAssets();
    }
  };

  const onImportFile = async (file) => {
    if (!file) return;
    if (dirty && !confirm('导入会替换当前正文（frontmatter 不变），且当前有未保存修改。继续吗？')) return;
    try {
      const r = await convertThroughServer(file, file.name);
      setBody(r.markdown);
      toast(
        `已导入 ${file.name}` + (r.images?.length ? `（含 ${r.images.length} 张图片，已存到文章目录）` : '')
      );
      reloadAssets();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const makeSubFolder = async () => {
    if (!subfolder.trim()) return toast('先在输入框里填写文件夹名', 'error');
    try {
      await api.post('api/mkdir', { path: postPath, name: subfolder.trim() });
      toast(`已创建 ${subfolder.trim()}/`);
      reloadAssets();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const insertAssetRef = (relPathInAssetDir) => {
    if (!post) return;
    const ref = `${post.refBase}${encodeURI(relPathInAssetDir)}`;
    editorApi.current?.insert(`![](${ref})\n`);
  };

  const deferredBody = useDeferredValue(body);
  const previewHtml = post ? renderPreview(deferredBody, post.path) : '';
  const webUrl = post && fm ? articleWebUrl(previewBase, post.path, fm) : '';

  const applyPreviewBase = (e) => {
    e.preventDefault();
    const v = previewBaseInput.trim();
    setPreviewBase(v);
    if (v) localStorage.setItem('be-preview-base', v);
    else localStorage.removeItem('be-preview-base');
    setFrameKey((k) => k + 1);
  };

  if (!post || fm === null) return <p className="muted page">加载中…</p>;

  const assetRel = (folderName, f) => (folderName ? `${folderName}/${f.name}` : f.name);
  const anyFiles = post.files.files.length > 0 || post.files.folders.length > 0;

  return (
    <div className="page editor-page">
      <div className="editor-top">
        <button onClick={nav.posts}>← 返回</button>
        <span className="editor-title">
          {fm.short && <span className="badge short">随笔</span>}
          {fm.title ||
            fm.description ||
            (fm.short
              ? `随笔 · ${String(fm.date || '').slice(5, 10) || '（无标题）'}`
              : post.path)}
        </span>
        {dirty && <span className="badge draft">未保存</span>}
        <div className="grow" />
        <div className="seg mobile-only">
          <button
            className={mobileTab === 'edit' ? 'seg-item active' : 'seg-item'}
            onClick={() => setMobileTab('edit')}
          >
            编辑
          </button>
          <button
            className={mobileTab === 'preview' ? 'seg-item active' : 'seg-item'}
            onClick={() => setMobileTab('preview')}
          >
            预览
          </button>
        </div>
        <button className="primary" onClick={save} disabled={busy}>
          保存 ⌘S
        </button>
      </div>

      <div className={`editor-grid ${mobileTab === 'preview' ? 'show-preview' : ''}`}>
        <section className="editor-left">
          <div className="card fm-card">
            <button className="fm-toggle" onClick={() => setShowFm(!showFm)}>
              {showFm ? '▾' : '▸'} 文章信息（frontmatter）
            </button>
            {showFm && (
              <div className="fm-form">
                <label className="radio">
                  <input
                    type="checkbox"
                    checked={fm.short}
                    onChange={(e) => setFm({ ...fm, short: e.target.checked })}
                  />
                  短随笔（<code>short: true</code>：不强制标题；列表显示「随笔 · 日期」，description 留空时自动取正文摘要）
                </label>
                <label>
                  标题（随笔可不填，留空则按随笔处理）
                  <input
                    value={fm.title}
                    onChange={(e) => setFm({ ...fm, title: e.target.value })}
                    placeholder={fm.short ? '短随笔一般留空' : '文章标题'}
                  />
                </label>
                <div className="fm-row">
                  <label>
                    slug
                    <input value={fm.slug} onChange={(e) => setFm({ ...fm, slug: e.target.value })} />
                  </label>
                  <label>
                    日期
                    <input
                      type="datetime-local"
                      value={fm.date}
                      onChange={(e) => setFm({ ...fm, date: e.target.value })}
                    />
                  </label>
                </div>
                <label>
                  {fm.short ? 'description（随笔摘要，可留空：留空时列表自动取正文摘要）' : 'description（摘要）'}
                  <textarea
                    rows={2}
                    value={fm.description}
                    onChange={(e) => setFm({ ...fm, description: e.target.value })}
                    placeholder={fm.short ? '可留空，博客列表会自动从正文生成摘要' : ''}
                  />
                </label>
                <label>
                  标签（逗号分隔）
                  <input value={fm.tags} onChange={(e) => setFm({ ...fm, tags: e.target.value })} />
                </label>
                <div className="fm-row">
                  <label>
                    作者名
                    <input
                      value={fm.authorName}
                      onChange={(e) => setFm({ ...fm, authorName: e.target.value })}
                    />
                  </label>
                  <label>
                    作者头像
                    <input
                      value={fm.authorImg}
                      onChange={(e) => setFm({ ...fm, authorImg: e.target.value })}
                    />
                  </label>
                </div>
                <label className="radio">
                  <input
                    type="checkbox"
                    checked={fm.draft}
                    onChange={(e) => setFm({ ...fm, draft: e.target.checked })}
                  />
                  草稿（draft: true，构建时不发布）
                </label>
              </div>
            )}
          </div>

          <div className="card editor-card">
            <div className="editor-toolbar">
              <button title="加粗" onClick={() => editorApi.current?.wrap('**')}>B</button>
              <button title="斜体" onClick={() => editorApi.current?.wrap('*')}>i</button>
              <button title="二级标题" onClick={() => editorApi.current?.insertAtLineStart('## ')}>H2</button>
              <button title="三级标题" onClick={() => editorApi.current?.insertAtLineStart('### ')}>H3</button>
              <button title="链接" onClick={() => editorApi.current?.wrap('[', '](https://)')}>🔗</button>
              <button title="行内代码" onClick={() => editorApi.current?.wrap('`')}>{'<' }code{'>'}</button>
              <button title="代码块" onClick={() => editorApi.current?.insert('\n```js\n\n```\n')}>{'{ }'}</button>
              <button title="表格" onClick={() => editorApi.current?.insert(TABLE_SNIPPET)}>表格</button>
              <button title="引用" onClick={() => editorApi.current?.insertAtLineStart('> ')}>❝</button>
              <span className="grow" />
              <button title="插入图片/文件" onClick={() => fileInputRef.current?.click()}>📤 插图</button>
              <button title="从 docx/html/txt/md 导入" onClick={() => importInputRef.current?.click()}>
                📥 导入转换
              </button>
            </div>
            <MdEditor
              value={body}
              onChange={setBody}
              onFiles={uploadFiles}
              onHtml={onPasteHtml}
              apiRef={editorApi}
            />
            <div className="upload-row">
              <span className="muted">
                {post.flat ? '图片存入资源文件夹' : '图片存入文章目录'}（可直接拖图/截图粘贴）
              </span>
              <input
                className="subfolder-input"
                value={subfolder}
                onChange={(e) => setSubfolder(e.target.value)}
                placeholder="可选子文件夹，如 screenshots"
              />
              <button onClick={makeSubFolder} title="在文章目录下创建子文件夹">建文件夹</button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept="image/*"
                hidden
                onChange={(e) => {
                  uploadFiles([...e.target.files]);
                  e.target.value = '';
                }}
              />
              <input
                ref={importInputRef}
                type="file"
                accept=".docx,.html,.htm,.txt,.md,.markdown"
                hidden
                onChange={(e) => {
                  onImportFile(e.target.files[0]);
                  e.target.value = '';
                }}
              />
            </div>
          </div>

          <div className="card assets-card">
            <button className="fm-toggle" onClick={() => setShowAssets(!showAssets)}>
              {showAssets ? '▾' : '▸'} 文章目录文件（点击插入引用）
            </button>
            {showAssets && (
              <div className="assets-body">
                {!anyFiles && <p className="muted">还没有文件，拖图片进编辑器即可上传。</p>}
                <div className="asset-files">
                  {post.files.files.map((f) => (
                    <button
                      key={f.name}
                      className="chip"
                      onClick={() => insertAssetRef(f.name)}
                      title="插入引用"
                    >
                      {f.image ? '🖼 ' : '📄 '}
                      {f.name}
                    </button>
                  ))}
                </div>
                {post.files.folders.map((folder) => (
                  <div key={folder.name} className="asset-folder">
                    <span className="muted">📁 {folder.name}/</span>
                    <div className="asset-files">
                      {folder.files.map((f) => (
                        <button
                          key={f.name}
                          className="chip"
                          onClick={() => insertAssetRef(assetRel(folder.name, f))}
                          title="插入引用"
                        >
                          {f.image ? '🖼 ' : '📄 '}
                          {f.name}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        <section className="editor-right">
          <div className="card preview-card">
            <div className="preview-head">
              <div className="seg">
                <button
                  className={previewTab === 'md' ? 'seg-item active' : 'seg-item'}
                  onClick={() => setPreviewTab('md')}
                >
                  Markdown 预览
                </button>
                <button
                  className={previewTab === 'web' ? 'seg-item active' : 'seg-item'}
                  onClick={() => setPreviewTab('web')}
                >
                  网页预览
                </button>
              </div>
              {previewTab === 'web' && (
                <span className="preview-actions">
                  <button onClick={() => setFrameKey((k) => k + 1)} title="刷新预览" type="button">
                    ↻
                  </button>
                  <button
                    onClick={() => webUrl && window.open(webUrl, '_blank', 'noopener')}
                    disabled={!webUrl}
                    type="button"
                  >
                    新窗口 ↗
                  </button>
                </span>
              )}
            </div>
            {previewTab === 'md' ? (
              <div
                className="preview markdown-body"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            ) : (
              <div className="web-preview">
                <form className="preview-base-row" onSubmit={applyPreviewBase}>
                  <input
                    value={previewBaseInput}
                    onChange={(e) => setPreviewBaseInput(e.target.value)}
                    placeholder="默认 preview（编辑器内置代理到本机 dev server）；也可填 https://danieluu.top"
                  />
                  <button type="submit">应用</button>
                </form>
                {webUrl ? (
                  <>
                    <div className="preview-url muted">{webUrl}</div>
                    <iframe key={frameKey} src={webUrl} title="博客网页预览" />
                  </>
                ) : (
                  <p className="muted">
                    请先填预览地址（默认 preview 会经编辑器代理到本机 Docusaurus 开发服务器，
                    先在博客仓库运行 npm run local）。
                  </p>
                )}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
