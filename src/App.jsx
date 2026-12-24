import React, { useEffect, useState } from 'react';
import { api, nav, toast } from './api.js';
import Posts from './pages/Posts.jsx';
import Editor from './pages/Editor.jsx';
import Git from './pages/Git.jsx';

function useHashRoute() {
  const [route, setRoute] = useState(nav.parse());
  useEffect(() => {
    const onChange = () => {
      setRoute(nav.parse());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

function Login({ onDone }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) return;
    setBusy(true);
    try {
      await api.post('api/login', { username: username.trim(), password });
      onDone();
    } catch (e2) {
      toast(e2.message || '用户名或密码错误', 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <input
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          placeholder="用户名"
          autoComplete="username"
          autoFocus
        />
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="密码"
          autoComplete="current-password"
        />
        <button className="login-btn" disabled={busy || !username.trim() || !password}>
          {busy ? '…' : '确认'}
        </button>
      </form>
    </div>
  );
}

function Toasts() {
  const [list, setList] = useState([]);
  useEffect(() => {
    const onToast = (e) => {
      const item = { id: Date.now() + Math.random(), ...e.detail };
      setList((l) => [...l, item]);
      setTimeout(() => setList((l) => l.filter((t) => t.id !== item.id)), 3500);
    };
    window.addEventListener('app-toast', onToast);
    return () => window.removeEventListener('app-toast', onToast);
  }, []);
  return (
    <div className="toasts">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.type || ''}`}>
          {t.msg}
        </div>
      ))}
    </div>
  );
}

export default function App() {
  const route = useHashRoute();
  const [authed, setAuthed] = useState(null); // null = 检查中

  const checkAuth = async () => {
    try {
      const health = await api.get('api/health');
      setAuthed(!health.authRequired || health.authed);
    } catch {
      setAuthed(false);
    }
  };
  useEffect(() => {
    checkAuth();
    const onUnauth = () => setAuthed(false);
    window.addEventListener('app-unauthorized', onUnauth);
    return () => window.removeEventListener('app-unauthorized', onUnauth);
  }, []);

  if (authed === null) {
    return <div className="login-wrap muted">加载中…</div>;
  }
  if (!authed) {
    return (
      <>
        <Login onDone={() => setAuthed(true)} />
        <Toasts />
      </>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <button className="brand" onClick={nav.posts}>
          🐰 兔兔博客编辑器
        </button>
        <nav className="tabs">
          <button className={route.name !== 'git' ? 'tab active' : 'tab'} onClick={nav.posts}>
            文章
          </button>
          <button className={route.name === 'git' ? 'tab active' : 'tab'} onClick={nav.git}>
            Git
          </button>
        </nav>
      </header>
      <main>
        {route.name === 'posts' && <Posts />}
        {route.name === 'edit' && <Editor key={route.path} postPath={route.path} />}
        {route.name === 'git' && <Git />}
      </main>
      <Toasts />
    </div>
  );
}
