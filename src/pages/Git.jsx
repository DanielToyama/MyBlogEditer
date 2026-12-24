import React, { useEffect, useState, useCallback } from 'react';
import { api, toast } from '../api.js';

const CODE_LABEL = {
  M: '修改',
  A: '新增',
  D: '删除',
  R: '重命名',
  C: '复制',
  T: '类型变更',
  U: '冲突',
  '?': '未跟踪',
};

function labelFor(f) {
  const parts = [];
  if (f.x !== ' ' && f.x !== '?') parts.push(CODE_LABEL[f.x] || f.x);
  if (f.y !== ' ' && f.y !== '?') parts.push(CODE_LABEL[f.y] || f.y);
  if (!parts.length) parts.push(f.x === '?' ? '未跟踪' : '变更');
  return parts.join('+');
}

function parseHunks(text) {
  const re = /<<<<<<<[^\n]*\n([\s\S]*?)\n=======\n([\s\S]*?)\n>>>>>>>[^\n]*\n?/g;
  const hunks = [];
  let m;
  while ((m = re.exec(text))) {
    hunks.push({ start: m.index, end: m.index + m[0].length, ours: m[1], theirs: m[2], raw: m[0] });
  }
  return hunks;
}

function ConflictModal({ path, onClose, onResolved }) {
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        setContent(await api.getText(`api/asset?path=${encodeURIComponent(path)}`));
      } catch (e) {
        toast(e.message, 'error');
        onClose();
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path]);

  const hunks = parseHunks(content);

  const applyHunk = (h, pick) => {
    const repl =
      pick === 'ours' ? h.ours : pick === 'theirs' ? h.theirs : `${h.ours}\n${h.theirs}`;
    setContent(content.slice(0, h.start) + repl + content.slice(h.end));
  };

  const resolveAll = async (pick) => {
    let c = content;
    for (;;) {
      const hs = parseHunks(c);
      if (!hs.length) break;
      const h = hs[0];
      const repl = pick === 'ours' ? h.ours : pick === 'theirs' ? h.theirs : `${h.ours}\n${h.theirs}`;
      c = c.slice(0, h.start) + repl + c.slice(h.end);
    }
    setContent(c);
  };

  const save = async () => {
    if (parseHunks(content).length) {
      return toast('还有未解决的冲突标记', 'error');
    }
    setBusy(true);
    try {
      await api.post('api/git/resolve', { path, content });
      toast(`已标记 ${path} 为已解决`);
      onResolved();
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="card modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>解决冲突：<code>{path}</code></h2>
        {hunks.length > 0 && (
          <div className="hunk-actions">
            <span className="muted">{hunks.length} 处冲突，逐个处理：</span>
            {hunks.slice(0, 20).map((h, i) => (
              <div key={h.start} className="hunk-row">
                <span>#{i + 1}</span>
                <button onClick={() => applyHunk(h, 'ours')}>用我的</button>
                <button onClick={() => applyHunk(h, 'theirs')}>用来电的</button>
                <button onClick={() => applyHunk(h, 'both')}>都保留</button>
              </div>
            ))}
            <div className="hunk-row">
              <span className="muted">全部：</span>
              <button onClick={() => resolveAll('ours')}>全用我的</button>
              <button onClick={() => resolveAll('theirs')}>全用来电的</button>
            </div>
          </div>
        )}
        {hunks.length === 0 && <p className="ok">✓ 冲突标记已清空，检查无误后保存</p>}
        <textarea
          className="conflict-editor"
          value={content}
          onChange={(e) => setContent(e.target.value)}
          spellCheck={false}
        />
        <div className="btn-row">
          <button onClick={onClose}>取消</button>
          <button className="primary" onClick={save} disabled={busy}>
            保存并标记已解决
          </button>
        </div>
      </div>
    </div>
  );
}

function DiffModal({ file, onClose }) {
  const [diff, setDiff] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    (async () => {
      try {
        const r = await api.get(
          `api/git/diff?path=${encodeURIComponent(file.path)}&staged=${file.staged ? '1' : '0'}`
        );
        setDiff(r.diff || '');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  return (
    <div className="modal-mask" onClick={onClose}>
      <div className="card modal modal-wide" onClick={(e) => e.stopPropagation()}>
        <h2>
          差异：{file.path} {file.staged ? '（已暂存）' : '（未暂存）'}
        </h2>
        {loading ? (
          <p className="muted">加载中…</p>
        ) : diff ? (
          <pre className="diff-view">
            {diff.split('\n').map((line, i) => (
              <div
                key={i}
                className={
                  line.startsWith('+') && !line.startsWith('+++')
                    ? 'add'
                    : line.startsWith('-') && !line.startsWith('---')
                      ? 'del'
                      : line.startsWith('@@')
                        ? 'hunk'
                        : ''
                }
              >
                {line || ' '}
              </div>
            ))}
          </pre>
        ) : (
          <p className="muted">无差异内容（新文件可直接在文章列表里打开查看）。</p>
        )}
        <div className="btn-row">
          <button onClick={onClose}>关闭</button>
        </div>
      </div>
    </div>
  );
}

// ---------------- 本地 Git 模式 ----------------
function FileRow({ f, onDiff, onStage, onUnstage, onDiscard, staged }) {
  return (
    <div className="file-row">
      <span className="file-status">{labelFor(f)}</span>
      <span className="file-path" title={f.path}>
        {f.path}
      </span>
      <span className="file-actions">
        {!staged && (
          <button title="查看差异" onClick={() => onDiff(f, false)}>
            差异
          </button>
        )}
        {staged ? (
          <button title="取消暂存" onClick={() => onUnstage(f.path)}>
            取消暂存
          </button>
        ) : (
          <button className="primary" title="暂存" onClick={() => onStage(f.path)}>
            暂存
          </button>
        )}
        {!staged && (
          <button className="danger" title="丢弃修改" onClick={() => onDiscard(f.path)}>
            丢弃
          </button>
        )}
      </span>
    </div>
  );
}

function LocalGitPanel() {
  const [st, setSt] = useState(null);
  const [log, setLog] = useState([]);
  const [branchInfo, setBranchInfo] = useState(null);
  const [msg, setMsg] = useState('');
  const [diffFile, setDiffFile] = useState(null);
  const [conflictFile, setConflictFile] = useState(null);
  const [busy, setBusy] = useState(false);

  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const defaultMsg = `docs: 更新文章 ${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;

  const load = useCallback(async () => {
    try {
      const [s, l, b] = await Promise.all([
        api.get('api/git/status'),
        api.get('api/git/log'),
        api.get('api/git/branches'),
      ]);
      setSt(s);
      setLog(l);
      setBranchInfo(b);
    } catch (e) {
      toast(e.message, 'error');
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (st && !msg) setMsg(defaultMsg);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!st]);

  const act = async (fn, okMsg) => {
    setBusy(true);
    try {
      await fn();
      if (okMsg) toast(okMsg);
      await load();
    } catch (e) {
      toast(e.message, 'error');
      try {
        setSt(await api.get('api/git/status'));
      } catch {
        /* ignore */
      }
    } finally {
      setBusy(false);
    }
  };

  if (!st) return <p className="muted">加载中…</p>;

  const conflictedSet = new Set(st.conflicted);
  const staged = st.files.filter((f) => f.x !== ' ' && f.x !== '?' && !conflictedSet.has(f.path));
  const unstaged = st.files.filter(
    (f) => f.y !== ' ' && f.y !== '?' && f.x !== '?' && !conflictedSet.has(f.path)
  );
  const untracked = st.files.filter((f) => f.x === '?' && f.y === '?');

  const onDiscard = (path) => {
    const f = [...unstaged, ...untracked].find((x) => x.path === path);
    const isUntracked = f && f.x === '?' && f.y === '?';
    confirm(
      isUntracked
        ? `未跟踪文件：确定删除 ${path} ？`
        : `确定丢弃 ${path} 的所有未提交修改？此操作不可撤销。`
    ) && act(() => api.post('api/git/discard', { paths: [path] }));
  };

  return (
    <div className="git-panel">
      <div className="card git-top">
        <div className="git-branch-row">
          <span className="muted">分支</span>
          <select
            value={st.branch || ''}
            onChange={(e) =>
              act(
                () => api.post('api/git/checkout', { branch: e.target.value }),
                `已切换到 ${e.target.value}`
              )
            }
          >
            {(branchInfo?.all || [st.branch]).map((b) => (
              <option key={b} value={b}>
                {b}
                {b === branchInfo?.current ? '（当前）' : ''}
              </option>
            ))}
          </select>
          <span className="muted">
            ↑{st.ahead} ↓{st.behind} {st.tracking ? `(${st.tracking})` : ''}
          </span>
          <span className="grow" />
          <button onClick={() => load()}>↻ 刷新</button>
          <button
            disabled={busy}
            onClick={() =>
              confirm('拉取远程更新（有冲突会进入冲突解决）？') &&
              act(() => api.post('api/git/pull'), '拉取完成')
            }
          >
            ⬇ 拉取
          </button>
          <button
            className="primary"
            disabled={busy || !st.ahead}
            title={
              st.ahead ? `推送 ${st.ahead} 个提交到 GitHub（将触发自动部署）` : '没有待推送的提交'
            }
            onClick={() => act(() => api.post('api/git/push'), '已推送，GitHub Actions 正在部署')}
          >
            ⬆ 推送 ({st.ahead})
          </button>
        </div>

        {(st.merging || st.rebasing) && (
          <div className="merge-banner">
            ⚠ 正处于合并{st.rebasing ? '/变基' : ''}过程中。
            {st.conflicted.length === 0 &&
              ' 冲突已全部解决，写好提交信息后点「提交」完成合并。'}
            <button
              className="danger"
              onClick={() =>
                confirm('放弃本次合并，恢复到合并前？') && act(() => api.post('api/git/abort'), '已中止合并')
              }
            >
              中止合并
            </button>
          </div>
        )}
      </div>

      {st.conflicted.length > 0 && (
        <div className="card conflict-card">
          <h3>🔴 冲突文件（点击解决）</h3>
          {st.conflicted.map((p) => (
            <div key={p} className="file-row conflict">
              <span className="file-status">冲突</span>
              <span className="file-path">{p}</span>
              <button className="primary" onClick={() => setConflictFile(p)}>
                解决冲突
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="card">
        <h3>已暂存 ({staged.length})</h3>
        {staged.length === 0 && <p className="muted">空。点下方文件的「暂存」把要提交的改动放进来。</p>}
        {staged.map((f) => (
          <FileRow
            key={f.path}
            f={f}
            staged
            onDiff={(_, s) => setDiffFile({ path: f.path, staged: true })}
            onUnstage={(p) => act(() => api.post('api/git/unstage', { paths: [p] }))}
            onStage={null}
            onDiscard={null}
          />
        ))}
        <div className="commit-box">
          <textarea
            rows={2}
            value={msg}
            onChange={(e) => setMsg(e.target.value)}
            placeholder="提交信息，如：docs: 新增 xxx 文章"
          />
          <button
            className="primary"
            disabled={busy || !staged.length || !msg.trim()}
            onClick={() =>
              act(() => api.post('api/git/commit', { message: msg.trim() }), '已提交（别忘了推送）')
            }
          >
            提交已暂存
          </button>
        </div>
      </div>

      <div className="card">
        <h3>未暂存修改 ({unstaged.length})</h3>
        {unstaged.length === 0 && <p className="muted">没有未暂存的修改。</p>}
        {unstaged.map((f) => (
          <FileRow
            key={f.path}
            f={f}
            onDiff={(file, s) => setDiffFile({ path: file.path, staged: s })}
            onStage={(p) => act(() => api.post('api/git/stage', { paths: [p] }))}
            onUnstage={null}
            onDiscard={onDiscard}
          />
        ))}
        {(unstaged.length > 0 || untracked.length > 0) && (
          <div className="btn-row">
            <button
              disabled={busy}
              onClick={() => act(() => api.post('api/git/stage', { paths: [] }), '已全部暂存')}
            >
              全部暂存（含新文件）
            </button>
          </div>
        )}
      </div>

      <div className="card">
        <h3>未跟踪 ({untracked.length})</h3>
        {untracked.length === 0 && <p className="muted">没有新文件。</p>}
        {untracked.map((f) => (
          <FileRow
            key={f.path}
            f={f}
            onDiff={null}
            onStage={(p) => act(() => api.post('api/git/stage', { paths: [p] }))}
            onUnstage={null}
            onDiscard={onDiscard}
          />
        ))}
      </div>

      <div className="card">
        <h3>最近提交</h3>
        <div className="log-list">
          {log.map((c) => (
            <div key={c.hash} className="log-row">
              <code>{c.hash}</code>
              <span className="log-msg">{c.message}</span>
              <span className="muted">
                {c.author} · {c.date?.slice(0, 16).replace('T', ' ')}
              </span>
            </div>
          ))}
        </div>
      </div>

      {diffFile && <DiffModal file={diffFile} onClose={() => setDiffFile(null)} />}
      {conflictFile && (
        <ConflictModal
          path={conflictFile}
          onClose={() => setConflictFile(null)}
          onResolved={() => {
            setConflictFile(null);
            load();
          }}
        />
      )}
    </div>
  );
}

// ---------------- GitHub API 上传模式 ----------------
const API_STATUS_LABEL = { added: '新增', modified: '修改', deleted: '删除' };

function GitHubApiPanel({ cfg, onCfgChange }) {
  const [showCfg, setShowCfg] = useState(!cfg?.hasToken);
  const [token, setToken] = useState('');
  const [repo, setRepo] = useState(cfg?.repo || '');
  const [branch, setBranch] = useState(cfg?.branch || 'master');
  const [savingCfg, setSavingCfg] = useState(false);

  const [loading, setLoading] = useState(false);
  const [changesData, setChangesData] = useState(null);
  const [selected, setSelected] = useState(new Set());
  const [err, setErr] = useState('');
  const [log, setLog] = useState([]);
  const [busy, setBusy] = useState(false);

  const today = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const defaultMsg = `docs: 更新文章 ${today.getFullYear()}-${p2(today.getMonth() + 1)}-${p2(today.getDate())}`;
  const [msg, setMsg] = useState(defaultMsg);

  useEffect(() => {
    if (cfg) {
      setRepo(cfg.repo || '');
      setBranch(cfg.branch || 'master');
      if (!cfg.hasToken) setShowCfg(true);
    }
  }, [cfg?.repo, cfg?.branch, cfg?.hasToken]);

  const refresh = useCallback(async () => {
    if (!cfg?.hasToken) return;
    setLoading(true);
    setErr('');
    try {
      const [c, l] = await Promise.all([api.get('api/github/changes'), api.get('api/github/log')]);
      setChangesData(c);
      setLog(l);
      setSelected(new Set(c.changes.map((x) => x.path)));
    } catch (e) {
      setErr(e.message);
      setChangesData(null);
    } finally {
      setLoading(false);
    }
  }, [cfg?.hasToken, cfg?.repo, cfg?.branch]);

  useEffect(() => {
    if (cfg?.hasToken) refresh();
  }, [refresh, cfg?.hasToken]);

  const saveConfig = async (e) => {
    e?.preventDefault();
    if (!token.trim() && !cfg?.hasToken) return toast('请填写 GitHub Token', 'error');
    setSavingCfg(true);
    try {
      const next = await api.post('api/github/config', {
        token: token.trim() || undefined,
        repo: repo.trim(),
        branch: branch.trim(),
      });
      onCfgChange(next);
      setToken('');
      toast('GitHub API 配置已保存');
      setShowCfg(false);
    } catch (e2) {
      toast(e2.message, 'error');
    } finally {
      setSavingCfg(false);
    }
  };

  const toggle = (path, checked) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (checked) next.add(path);
      else next.delete(path);
      return next;
    });
  };

  const push = async () => {
    if (!selected.size) return toast('请勾选要上传的文件', 'error');
    if (!msg.trim()) return toast('提交信息不能为空', 'error');
    setBusy(true);
    setErr('');
    try {
      const r = await api.post('api/github/push', {
        message: msg.trim(),
        paths: [...selected],
      });
      toast(`已上传 ${r.count} 个文件，提交 ${r.commit} ✓ GitHub Actions 将自动部署`);
      await refresh();
    } catch (e) {
      toast(e.message, 'error');
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const changes = changesData?.changes || [];

  return (
    <div className="git-panel">
      <div className="card">
        <div className="git-branch-row">
          <h3 style={{ margin: 0 }}>GitHub API 上传</h3>
          <span className="muted">
            {cfg?.repo || '—'} · 分支 {cfg?.branch || '—'} ·{' '}
            {cfg?.hasToken ? 'Token 已写入' : 'Token 未配置'}
          </span>
          <span className="grow" />
          <button onClick={() => setShowCfg((v) => !v)}>
            {showCfg ? '收起配置' : '配置 Token / 仓库'}
          </button>
        </div>
        {showCfg && (
          <form className="github-config" onSubmit={saveConfig}>
            <label>
              GitHub Token（只写，保存后不回显、无法查看）
              <input
                type="password"
                name="blog-editor-github-token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder={
                  cfg?.hasToken
                    ? '已保存（无法查看；输入新 Token 可覆盖）'
                    : 'ghp_... 或 github_pat_...'
                }
                disabled={cfg?.fromEnv?.token}
                autoComplete="new-password"
                spellCheck={false}
                data-lpignore="true"
                data-1p-ignore="true"
              />
            </label>
            <div className="fm-row">
              <label>
                仓库 owner/repo
                <input
                  value={repo}
                  onChange={(e) => setRepo(e.target.value)}
                  disabled={cfg?.fromEnv?.repo}
                  placeholder="DanielToyama/DanielToyama-homepage"
                />
              </label>
              <label>
                分支
                <input
                  value={branch}
                  onChange={(e) => setBranch(e.target.value)}
                  disabled={cfg?.fromEnv?.branch}
                  placeholder="master"
                />
              </label>
            </div>
            <p className="muted hint">
              Token 只允许写入：只保存在服务器的 .github-config.json（已加入 .gitignore），
              所有接口都不会返回它，前端也无法查看；也可以用 .env 的 GITHUB_TOKEN 配置。
            </p>
            <div className="btn-row">
              <button className="primary" disabled={savingCfg}>
                {savingCfg ? '保存中…' : '保存并测试连接'}
              </button>
            </div>
          </form>
        )}
      </div>

      {!cfg?.hasToken ? (
        <div className="card">
          <p className="muted">
            还没有配置 GitHub Token。填写上面的 Token 后，就可以不依赖服务器的 git 登录，
            直接通过 GitHub API 把文章和图片提交到远程仓库。
          </p>
        </div>
      ) : (
        <>
          <div className="card">
            <div className="git-branch-row">
              <h3 style={{ margin: 0 }}>待上传差异（本地 ↔ GitHub {cfg.branch}）</h3>
              <span className="grow" />
              <button onClick={refresh} disabled={loading || busy}>
                {loading ? '对比中…' : '↻ 刷新对比'}
              </button>
            </div>
            {err && <p className="error">{err}</p>}
            {changesData?.warning && <div className="merge-banner">⚠ {changesData.warning}</div>}
            {loading && !changesData && <p className="muted">正在对比 GitHub 上的文件…</p>}
            {changesData && changes.length === 0 && (
              <p className="muted">本地和 GitHub 分支完全一致，没有要上传的内容。</p>
            )}
            {changesData && changes.length > 0 && (
              <>
                <div className="api-change-toolbar">
                  <span className="muted">共 {changes.length} 个差异，已选 {selected.size}：</span>
                  <button onClick={() => setSelected(new Set(changes.map((c) => c.path)))}>
                    全选
                  </button>
                  <button onClick={() => setSelected(new Set())}>清空</button>
                </div>
                <div className="api-change-list">
                  {changes.map((c) => (
                    <label key={c.path} className="file-row api-change">
                      <input
                        type="checkbox"
                        checked={selected.has(c.path)}
                        onChange={(e) => toggle(c.path, e.target.checked)}
                      />
                      <span className={`file-status api-${c.status}`}>
                        {API_STATUS_LABEL[c.status] || c.status}
                      </span>
                      <span className="file-path" title={c.path}>
                        {c.path}
                      </span>
                    </label>
                  ))}
                </div>
                <div className="commit-box">
                  <textarea
                    rows={2}
                    value={msg}
                    onChange={(e) => setMsg(e.target.value)}
                    placeholder="提交信息，如：docs: 新增 xxx 文章"
                  />
                  <button
                    className="primary"
                    disabled={busy || !selected.size || !msg.trim()}
                    onClick={push}
                  >
                    {busy ? '上传中…' : `⬆ 上传到 GitHub (${selected.size})`}
                  </button>
                </div>
                <p className="muted hint">
                  通过 GitHub API 直接在 {cfg.branch} 上创建提交（不需要服务器配置 git 账号），
                  提交后 GitHub Actions 会自动构建部署。
                </p>
              </>
            )}
          </div>

          <div className="card">
            <h3>GitHub 最近提交</h3>
            <div className="log-list">
              {log.map((c) => (
                <div key={c.hash} className="log-row">
                  <code>{c.hash}</code>
                  <span className="log-msg">{c.message}</span>
                  <span className="muted">
                    {c.author} · {String(c.date || '').slice(0, 16).replace('T', ' ')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------- 入口：模式切换 ----------------
export default function Git() {
  const [cfg, setCfg] = useState(null);
  const [mode, setMode] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get('api/github/config')
      .then((c) => {
        if (cancelled) return;
        setCfg(c);
        const saved = localStorage.getItem('be-git-mode');
        const initial =
          saved === 'api' || saved === 'local' ? saved : c.hasToken ? 'api' : 'local';
        setMode(initial);
      })
      .catch(() => {
        if (cancelled) return;
        setCfg({ hasToken: false, repo: '', branch: 'master', fromEnv: {} });
        setMode('local');
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const switchMode = (m) => {
    setMode(m);
    localStorage.setItem('be-git-mode', m);
  };

  if (!mode) return <p className="muted page">加载中…</p>;

  return (
    <div className="page git-page">
      <div className="card git-mode-bar">
        <div className="seg">
          <button
            className={mode === 'api' ? 'seg-item active' : 'seg-item'}
            onClick={() => switchMode('api')}
          >
            GitHub API 上传
          </button>
          <button
            className={mode === 'local' ? 'seg-item active' : 'seg-item'}
            onClick={() => switchMode('local')}
          >
            本地 Git
          </button>
        </div>
        <span className="muted">
          {mode === 'api'
            ? '用 Token 直接提交到 GitHub，不依赖服务器 git 登录'
            : '使用本地 git 仓库（commit / push 需本机凭证）'}
        </span>
      </div>
      {mode === 'api' ? <GitHubApiPanel cfg={cfg} onCfgChange={setCfg} /> : <LocalGitPanel />}
    </div>
  );
}
