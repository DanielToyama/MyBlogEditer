import express from 'express';
import multer from 'multer';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import {
  EDITOR_ROOT,
  BLOG_ROOT,
  PORT,
  HOST,
  BASE_PATH,
  ADMIN_PASSWORD,
  PREVIEW_BASE_URL,
} from './env.mjs';
import {
  apiGuard,
  setAuthCookie,
  clearAuthCookie,
  checkLogin,
  isAuthed,
  loginAllowed,
  noteLoginFail,
  noteLoginSuccess,
} from './auth.mjs';
import { resolveSafe, HttpError } from './paths.mjs';
import * as posts from './posts.mjs';
import * as images from './images.mjs';
import * as convertMod from './convert.mjs';
import * as gitmod from './git.mjs';
import * as github from './github.mjs';

const app = express();
app.set('trust proxy', true);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
  next();
});
app.use(express.json({ limit: '10mb' }));
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024, files: 30 },
});

// async 路由统一转交错误中间件
const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const r = express.Router();

// ---------- 鉴权 ----------
r.get('/api/health', (req, res) => {
  const authed = isAuthed(req);
  res.json({
    authRequired: !!ADMIN_PASSWORD,
    authed,
    basePath: BASE_PATH || '/',
    // 未登录时不暴露服务器绝对路径
    ...(authed ? { blogRoot: BLOG_ROOT } : {}),
  });
});

r.post('/api/login', (req, res) => {
  if (!loginAllowed(req)) {
    return res.status(429).json({ error: '登录尝试过于频繁，请稍后再试' });
  }
  if (!checkLogin(req.body?.username, req.body?.password)) {
    noteLoginFail(req);
    return res.status(401).json({ error: '用户名或密码错误' });
  }
  noteLoginSuccess(req);
  setAuthCookie(req, res);
  res.json({ ok: true });
});

r.post('/api/logout', (req, res) => {
  clearAuthCookie(res);
  res.json({ ok: true });
});

// 以下所有 /api 都需要登录（health/login 除外）
r.use('/api', (req, res, next) => apiGuard(req, res, next));

// ---------- 前端配置 ----------
r.get('/api/config', (req, res) => {
  res.json({ previewBaseUrl: PREVIEW_BASE_URL });
});

// ---------- 文章 ----------
r.get('/api/posts', h(async (req, res) => res.json(await posts.listPosts())));
r.post('/api/posts', h(async (req, res) => res.json(await posts.createPost(req.body || {}))));
r.get('/api/post', h(async (req, res) => res.json(await posts.getPost(req.query.path))));
r.put('/api/post', h(async (req, res) => res.json(await posts.savePost(req.body || {}))));

// ---------- 图片 ----------
r.post(
  '/api/upload',
  upload.array('files', 30),
  h(async (req, res) => {
    const items = await images.uploadImages(req.body.path, req.body.subfolder, req.files || []);
    res.json({ items });
  })
);

r.post(
  '/api/mkdir',
  h(async (req, res) => res.json(await images.makeDir(req.body?.path, req.body?.name)))
);

// ---------- 格式转换 ----------
r.post(
  '/api/convert',
  upload.single('file'),
  h(async (req, res) => {
    if (!req.file) throw new HttpError(400, '没有收到文件');
    res.json(await convertMod.convertUpload(req.file, req.body.path, req.body.subfolder));
  })
);

// ---------- 静态资源（预览图片 / 冲突文件原文） ----------
r.get(
  '/api/asset',
  h(async (req, res) => {
    const { abs } = resolveSafe(req.query.path);
    const st = await fs.promises.stat(abs).catch(() => null);
    if (!st || !st.isFile()) throw new HttpError(404, '文件不存在');
    res.setHeader('Cache-Control', 'no-store');
    // 防止上传的 SVG/HTML 在编辑器同源域名下执行脚本
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.sendFile(abs);
  })
);

// ---------- Git ----------
r.get('/api/git/status', h(async (req, res) => res.json(await gitmod.status())));
r.post('/api/git/stage', h(async (req, res) => res.json(await gitmod.stage(req.body?.paths))));
r.post(
  '/api/git/unstage',
  h(async (req, res) => res.json(await gitmod.unstage(req.body?.paths)))
);
r.post(
  '/api/git/commit',
  h(async (req, res) => res.json(await gitmod.commit(req.body || {})))
);
r.post('/api/git/push', h(async (req, res) => res.json(await gitmod.push())));
r.post('/api/git/pull', h(async (req, res) => res.json(await gitmod.pull())));
r.get('/api/git/log', h(async (req, res) => res.json(await gitmod.log(req.query.count))));
r.get('/api/git/branches', h(async (req, res) => res.json(await gitmod.branches())));
r.post(
  '/api/git/checkout',
  h(async (req, res) => res.json(await gitmod.checkout(req.body?.branch)))
);
r.get(
  '/api/git/diff',
  h(async (req, res) =>
    res.json({ diff: await gitmod.diff(req.query.path, req.query.staged === '1') })
  )
);
r.post(
  '/api/git/resolve',
  h(async (req, res) =>
    res.json(await gitmod.resolveConflict(req.body?.path, req.body?.content))
  )
);
r.post('/api/git/abort', h(async (req, res) => res.json(await gitmod.abortMerge())));
r.post('/api/git/discard', h(async (req, res) => res.json(await gitmod.discard(req.body?.paths))));

// ---------- GitHub API 上传（不依赖服务器 git 登录） ----------
r.get(
  '/api/github/config',
  h(async (req, res) => res.json(await github.publicGithubConfig()))
);
r.post(
  '/api/github/config',
  h(async (req, res) => res.json(await github.saveGithubConfig(req.body || {})))
);
r.get(
  '/api/github/changes',
  h(async (req, res) => res.json(await github.getGithubChanges()))
);
r.post(
  '/api/github/push',
  h(async (req, res) => res.json(await github.pushGithub(req.body || {})))
);
r.get(
  '/api/github/log',
  h(async (req, res) => res.json(await github.getGithubLog(req.query.count)))
);

// ---------- 其余 /api 404 ----------
r.use('/api', (req, res) => res.status(404).json({ error: '未知接口' }));

// ---------- 内置网页预览代理（只依赖编辑器，不需要改博客配置或网关） ----------
// 浏览器访问 <编辑器挂载路径>/preview/<docusaurus 路径>
// -> 编辑器剥掉 /preview 后转发给本机 Docusaurus dev server（默认 127.0.0.1:3000，baseUrl=/）
// -> 把返回的 HTML/JS/CSS 里的根路径重写到预览前缀下，这样外网经编辑器/网关访问也能正常加载资源。
const PREVIEW_PROXY_TARGET = new URL(process.env.PREVIEW_PROXY_TARGET || 'http://127.0.0.1:3000');

function previewPublicPrefix(req) {
  // 经网关时由网关带 X-Forwarded-Prefix（如 /blogedit）；直连 + BASE_PATH 时用 BASE_PATH
  const xf = req.headers['x-forwarded-prefix'];
  const raw = String((Array.isArray(xf) ? xf[0] : xf) || BASE_PATH || '')
    .trim()
    .replace(/\/+$/, '');
  // 只接受安全的 URL 路径前缀，避免把请求头内容直接写进 HTML/JS 造成注入
  if (raw && (!/^\/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*$/.test(raw) || raw.includes('..') || raw.includes('//'))) {
    return '/preview/';
  }
  return `${raw}/preview/`;
}

// JSON 写进 <script> 时转义 < > &，防止 </script> 逃逸
function jsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}

function injectPreviewFixScript(html, pub) {
  const script =
    `<script>(function(){var P=${jsonForScript(pub)};` +
    `function fixEl(el){if(!el||el.nodeType!==1)return;var attrs=["src","href","poster"];` +
    `for(var i=0;i<attrs.length;i++){var a=attrs[i];var v=el.getAttribute&&el.getAttribute(a);` +
    `if(v&&v.charAt(0)==="/"&&v.charAt(1)!=="/"&&v.indexOf(P)!==0){el.setAttribute(a,P+v.slice(1));}}}` +
    `function walk(node){if(!node||node.nodeType!==1)return;fixEl(node);` +
    `if(node.querySelectorAll){var list=node.querySelectorAll("img[src^='/'],script[src^='/'],link[href^='/'],a[href^='/'],source[src^='/'],iframe[src^='/']");` +
    `for(var i=0;i<list.length;i++)fixEl(list[i]);}}` +
    `new MutationObserver(function(ms){for(var i=0;i<ms.length;i++){var m=ms[i];` +
    `if(m.type==="attributes")fixEl(m.target);else for(var j=0;j<m.addedNodes.length;j++)walk(m.addedNodes[j]);}})` +
    `.observe(document.documentElement,{subtree:true,childList:true,attributes:true,attributeFilter:["src","href","poster"]});` +
    `walk(document.documentElement);})();</script>`;
  if (html.includes('</head>')) return html.replace('</head>', script + '</head>');
  return script + html;
}

function rewritePreviewHtml(html, pub) {
  return html.replace(/(\b(?:src|href|action|poster)=["'])\/(?!\/)/gi, `$1${pub}`);
}

function rewritePreviewJs(js, pub) {
  let out = js.replace(
    /__webpack_require__\.p\s*=\s*["']\/["']/g,
    `__webpack_require__.p = ${JSON.stringify(pub)}`
  );
  // Docusaurus 站点配置里 siteConfig.baseUrl（生成在 main.js 内联模块里）
  // 开发模式下模块源码在 eval 字符串中，引号是转义的（\"baseUrl\": \"/\"），两种形式都处理
  out = out.replace(/(\\"baseUrl\\"\s*:\s*)\\"\/\\"/g, (_, prefix) => `${prefix}\\"${pub}\\"`);
  out = out.replace(
    /(["']?baseUrl["']?\s*:\s*)["']\/["']/g,
    (_, prefix) => `${prefix}${JSON.stringify(pub)}`
  );
  // Docusaurus 路由表（.docusaurus/routes.js 编进 main.js）：path:'/blog' -> path:'/preview/blog'
  // 路由 path 需要和改写后的 baseUrl（浏览器地址栏前缀）一致，否则 React Router 匹配不到会显示 404
  const base = pub.replace(/\/+$/, '');
  out = out.replace(/path:'(\/[^']*)'/g, (_, p) => `path:'${base}${p}'`);
  return out;
}

function rewritePreviewCss(css, pub) {
  return css.replace(/url\(\s*(["']?)\/(?!\/)/g, (_, q) => `url(${q}${pub}`);
}

function proxyPreview(req, res) {
  const rawUrl = req.url || '/preview/';
  let targetPath = rawUrl.replace(/^\/preview/, '');
  if (!targetPath) targetPath = '/';
  if (targetPath.startsWith('?')) targetPath = '/' + targetPath;

  const pub = previewPublicPrefix(req);
  const headers = { ...req.headers, host: PREVIEW_PROXY_TARGET.host };
  // 不要把编辑器的登录 Cookie / 凭据转发给预览目标
  delete headers.cookie;
  delete headers.authorization;
  delete headers['proxy-authorization'];
  headers['accept-encoding'] = 'identity';

  const proxyReq = http.request(
    {
      hostname: PREVIEW_PROXY_TARGET.hostname,
      port: PREVIEW_PROXY_TARGET.port || 80,
      method: req.method,
      path: targetPath,
      headers,
    },
    (proxyRes) => {
      const status = proxyRes.statusCode || 502;
      const ct = String(proxyRes.headers['content-type'] || '');
      const respHeaders = { ...proxyRes.headers };

      // 3xx Location 若是根路径，补上预览前缀
      if (status >= 300 && status < 400 && respHeaders.location) {
        const loc = String(respHeaders.location);
        if (loc.startsWith('/') && !loc.startsWith('//') && !loc.startsWith(pub)) {
          respHeaders.location = pub.replace(/\/+$/, '') + loc;
        }
      }

      const isHtml = /text\/html/i.test(ct) || /\.html?(\?|$)/i.test(targetPath);
      const isJs = /javascript/i.test(ct) || /\.js(\?|$)/i.test(targetPath);
      const isCss = /text\/css/i.test(ct) || /\.css(\?|$)/i.test(targetPath);

      if (!isHtml && !isJs && !isCss) {
        res.writeHead(status, respHeaders);
        proxyRes.pipe(res);
        return;
      }

      const chunks = [];
      proxyRes.on('data', (c) => chunks.push(c));
      proxyRes.on('end', () => {
        let body = Buffer.concat(chunks).toString('utf8');
        if (isHtml) body = injectPreviewFixScript(rewritePreviewHtml(body, pub), pub);
        else if (isJs) body = rewritePreviewJs(body, pub);
        else if (isCss) body = rewritePreviewCss(body, pub);
        const out = Buffer.from(body, 'utf8');
        delete respHeaders['content-length'];
        delete respHeaders['content-encoding'];
        delete respHeaders.etag;
        delete respHeaders['last-modified'];
        res.writeHead(status, respHeaders);
        res.end(req.method === 'HEAD' ? undefined : out);
      });
    }
  );
  proxyReq.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(
      '网页预览服务未启动：请先在博客仓库运行 npm run local 启动 Docusaurus 开发服务器（默认端口 3000）；如果改了端口，可在 .env 设 PREVIEW_PROXY_TARGET'
    );
  });
  req.pipe(proxyReq);
}

r.use((req, res, next) => {
  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    (req.path === '/preview' || req.path.startsWith('/preview/'))
  ) {
    // 预览同样要求登录（开发服务器可能含未发布草稿），iframe 与编辑器同源会自动带 Cookie
    if (!isAuthed(req)) {
      res.status(401).type('text/plain; charset=utf-8').send('请先登录编辑器后再预览');
      return;
    }
    return proxyPreview(req, res);
  }
  next();
});

// ---------- 静态 SPA ----------
const DIST = path.join(EDITOR_ROOT, 'dist');
if (fs.existsSync(DIST)) {
  r.use(express.static(DIST));
  r.get('*', (req, res) => res.sendFile(path.join(DIST, 'index.html')));
} else {
  r.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) return res.status(404).json({ error: '未知接口' });
    res
      .status(200)
      .send('<meta charset="utf-8"><p>前端尚未构建：请先 <code>npm run build</code>，或开发时用 <code>npm run dev</code> 走 Vite(5174)。</p>');
  });
}

// BASE_PATH 以外的根路径顺手重定向过去，方便本机访问（精确匹配，避免 /blogedit/ 循环）
if (BASE_PATH) {
  app.use((req, res, next) => {
    if (req.path === BASE_PATH) return res.redirect(BASE_PATH + '/');
    next();
  });
}
app.use(BASE_PATH || '/', r);

// ---------- 错误处理 ----------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status >= 500) console.error('[错误]', err);
  res.status(status).json({ error: err.message || '服务器错误' });
});

const server = app.listen(PORT, HOST, () => {
  const base = BASE_PATH || '/';
  console.log(`🐰 兔兔博客编辑器已启动`);
  console.log(`   本机访问:  http://127.0.0.1:${PORT}${base}`);
  console.log(`   博客仓库:  ${BLOG_ROOT}`);
  console.log(`   访问密码:  ${ADMIN_PASSWORD ? '已启用' : '未设置（仅限本机访问）'}`);
});
server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    console.log(`端口 ${PORT} 已被占用——编辑器应该已经在运行了，直接打开浏览器访问即可。`);
    process.exit(0);
  }
  throw e;
});
