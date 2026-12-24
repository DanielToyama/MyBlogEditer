// 全部用相对路径 —— 这是内网穿透任意前缀能跑的关键。
// 页面在 /blogedit/ 下时，fetch('api/x') 自动命中 /blogedit/api/x。
async function request(url, options = {}) {
  let res;
  try {
    res = await fetch(url, { credentials: 'same-origin', ...options });
  } catch {
    throw new Error('网络请求失败，请检查服务是否在运行');
  }
  if (res.status === 401 && !/\/api\/login$/.test(String(url))) {
    window.dispatchEvent(new CustomEvent('app-unauthorized'));
    throw new Error('未登录或登录已过期');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* 非 JSON 响应 */
  }
  if (!res.ok) {
    throw new Error(data?.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  get: (p) => request(p),
  // 取原始文本（冲突文件内容等）
  getText: async (p) => {
    const res = await fetch(p, { credentials: 'same-origin' });
    if (!res.ok) {
      let d = null;
      try {
        d = await res.json();
      } catch {
        /* ignore */
      }
      throw new Error(d?.error || `请求失败 (${res.status})`);
    }
    return res.text();
  },
  post: (p, body) => {
    if (body instanceof FormData) return request(p, { method: 'POST', body });
    return request(p, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
  },
  put: (p, body) =>
    request(p, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    }),
};

export function toast(msg, type = 'info') {
  window.dispatchEvent(new CustomEvent('app-toast', { detail: { msg, type } }));
}

// hash 路由：#/（文章列表） #/git  #/edit/<encodeURIComponent(文章路径)>
export const nav = {
  posts: () => (location.hash = '#/'),
  git: () => (location.hash = '#/git'),
  edit: (path) => (location.hash = `#/edit/${encodeURIComponent(path)}`),
  parse: () => {
    const h = location.hash.replace(/^#\/?/, '');
    if (h.startsWith('edit/')) return { name: 'edit', path: decodeURIComponent(h.slice(5)) };
    if (h === 'git') return { name: 'git' };
    return { name: 'posts' };
  },
};

export function fmtDate(s) {
  return String(s || '').replace('T', ' ').slice(0, 16);
}
