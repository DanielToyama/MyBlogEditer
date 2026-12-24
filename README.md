# 🐰 兔兔博客编辑器

给 Docusaurus 博客配套的本地写作工具（不放在博客仓库内部，通过 `BLOG_ROOT` 指向博客仓库）。
支持写文章、图片上传、格式转换、Git 面板、GitHub API 上传、网页预览和内网穿透。

## 功能

- **写文章**：新建（文件夹式 / 单文件式）、frontmatter 表单化编辑、CodeMirror 编辑器、实时预览、草稿防丢（localStorage + Ctrl+S 保存）
- **网页预览**：编辑器右侧可切换到「网页预览」，用 iframe 直接加载真实博客页面（按 slug 拼接 `/blog/<slug>` 或 `/docs/...`），支持刷新、新窗口打开
  - **内置代理**：不需要改博客配置或网关——编辑器把 `preview/*` 转发到本机 Docusaurus dev server（默认 `127.0.0.1:3000`），并自动改写 HTML/JS/CSS 里的根路径（含 webpack publicPath / `baseUrl`）
  - 只要在博客仓库运行 `npm run local`（默认 baseUrl `/` 即可），本机访问编辑器、以及外网经网关 `/blogedit/` 访问编辑器时，预览页都能正常加载开发服务器页面；预览地址可用 `PREVIEW_BASE_URL` 或预览页内输入框覆盖
- **支持「随笔」短文章**：frontmatter `short: true`，不强制标题（标题留空也会自动按随笔保存）；列表显示「随笔 · 日期」，`description` 留空时博客会自动从正文生成摘要
- **description 摘要**：新建和编辑时都能填，博客列表页会显示
- **图片导入**：拖拽 / 截图粘贴 / 选文件上传到文章同目录，支持输入子文件夹名自动创建；重名自动加 `-2` 序号
- **格式转换**：`docx / html / txt / md` → Markdown，docx 里的图片自动提取到文章目录并改写引用；从 Word 复制富文本直接粘贴也能转
- **Git 面板**：状态 / diff / 暂存 / 提交 / 推送 / 拉取 / 日志 / 分支切换 / 冲突解决（逐处选择）/ 中止合并 / 丢弃更改
- **GitHub API 上传**：不依赖服务器 Git 登录，用 Personal Access Token 通过 GitHub Git Data API 提交文章和图片
- **移动端**：响应式布局，手机上编辑 / 预览分 Tab
- **内网穿透**：前端全部使用相对路径 + hash 路由，支持挂在域名根路径或任意子路径（frp / cloudflared / 反向代理等）

## 快速开始

要求：Node.js 20+。

### 方式一：一键启动器（Windows）

双击 `启动编辑器.bat`：

1. 首次运行若没有 `.env`，会自动进入配置初始化（输入博客仓库路径、端口、用户名、密码等）
2. 自动检查并安装依赖
3. 源码比 `dist/` 新时自动重新构建前端
4. 启动后端服务并等待健康检查通过
5. 用 Edge / Chrome 的 app 模式打开独立窗口（没有则用默认浏览器）

关闭启动器窗口或按 `Ctrl+C` 可停止服务。启动器脚本本身只使用 ASCII 字符并强制 UTF-8（`chcp 65001`），避免中文在 cmd 下编码报错。

### 方式二：手动命令

```bash
npm install
npm run init    # 交互式生成 .env（已存在则默认不覆盖）
npm run build   # 构建前端
npm start       # 启动服务
```

### 自动化初始化配置

```bash
npm run init                 # 交互式向导
npm run init -- --yes        # 非交互：使用自动检测的默认值（需已有博客仓库或设置 BLOG_ROOT）
npm run init -- --force      # 已存在 .env 时覆盖（默认不覆盖）
node scripts/init-config.mjs --help
```

说明：

- 自动检测编辑器旁边的 Docusaurus 博客仓库（含 `docusaurus.config.js` 和 `blog/`）
- 生成的 `.env` 权限设为 600（Windows 下尽力而为），已加入 `.gitignore`
- **不会回显/打印**已保存或新输入的密码、GitHub Token；需要查看请自行编辑 `.env`
- GitHub Token 也可不写进 `.env`，直接在网页 Git 页面填写（保存到 `.github-config.json`，同样被忽略）
- `.env.example` 是配置模板，不含任何真实密钥

开发模式（前端热更新）：

```bash
npm run dev     # 同时起 server(4870) 和 vite(5174)，访问 5174
```

## GitHub API 上传（服务器部署、不配置 git 登录）

编辑器内置 GitHub API 上传模式：不需要在服务器上登录 git / 配置 SSH key，
用 Personal Access Token 通过 GitHub Git Data API 直接创建提交（支持文章和图片）。

### 配置 Token（二选一）

- **页面里填**（推荐）：打开 Git 页面 → 选「GitHub API 上传」→ 填 Token / 仓库 / 分支 → 保存。
  Token 存在服务器上的 `.github-config.json`（已加入 `.gitignore`，文件权限 600）。
  **Token 只写不读**：任何接口都不会返回它（连掩码片段都不返回），前端也看不到已保存的值；需要更换时重新填入覆盖即可。
- **`.env` 里填**：设置 `GITHUB_TOKEN`（可选 `GITHUB_REPO`、`GITHUB_BRANCH`，默认
  `DanielToyama/DanielToyama-homepage` + `master`）。环境变量优先级高于页面保存的配置。

Token 权限要求：

- classic PAT：勾选 `repo`
- fine-grained PAT：`Contents: Read and write`

### 使用方式

1. 打开 Git 页面切换到「GitHub API 上传」。
2. 点「↻ 刷新对比」：编辑器把本地 `blog/ docs/ static/` 与 GitHub 目标分支上的文件对比
   （按 git blob sha 比较，文本自动按 LF 归一化，不会因 Windows 换行误报），列出新增 / 修改 / 删除。
3. 勾选要上传的文件（默认全选）、写提交信息、点「⬆ 上传到 GitHub」。
4. 编辑器通过 Git Data API 创建 blob → tree → commit → 更新分支 ref，生成一个普通提交；
   GitHub Actions 会像平常 push 一样自动构建部署。
5. 若本地 `.git` 落后于远程，页面会给出黄色提醒（避免把旧内容当修改覆盖远程）。

> 注意：此模式只上传 `blog/ docs/ static/` 三个目录内的文件；Theme、配置文件等仍走常规 git 操作。
> `本地 Git` 模式仍然保留，可以随时切换（本地模式需要机器上有 git 凭证）。

## 配置（`.env`）

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `BLOG_ROOT` | 自动检测 | 博客仓库位置（需包含 `blog/ docs/ static/`） |
| `PORT` | `4870` | 服务端口 |
| `HOST` | `127.0.0.1` | 监听地址；走反向代理/本机时保持 `127.0.0.1`；直连 frp 且不经过反向代理时可用 `0.0.0.0` |
| `ADMIN_USERNAME` | `admin` | 登录用户名 |
| `ADMIN_PASSWORD` | 空 | **留空 = 无密码且仅限本机访问**；暴露到公网/内网穿透前务必设置强密码 |
| `BASE_PATH` | 空 | 子路径挂载方式：反向代理剥掉前缀转发时**保持留空**；反向代理保留前缀转发时填例如 `/blogedit` |
| `PREVIEW_BASE_URL` | `preview` | 网页预览地址；默认相对路径走内置代理，也可填线上域名 |
| `PREVIEW_PROXY_TARGET` | `http://127.0.0.1:3000` | 网页预览代理转发目标（Docusaurus dev server 地址） |
| `GITHUB_TOKEN` | 空 | GitHub API 上传用的 Token（也可在页面保存到 `.github-config.json`） |
| `GITHUB_REPO` | `DanielToyama/DanielToyama-homepage` | 目标仓库 `owner/repo` |
| `GITHUB_BRANCH` | `master` | 目标分支 |
| `GITHUB_AUTHOR_NAME` / `GITHUB_AUTHOR_EMAIL` | 空 | 可选，自定义提交者（默认用 Token 对应账号） |

> 旧版本在未设置 `HOST` 且设置了密码时会自动监听 `0.0.0.0`；现在初始化脚本会显式写入 `HOST=127.0.0.1`，需要外部直连时请手动改为 `0.0.0.0`。

## 反向代理 / 网关挂载子路径

编辑器前端全部使用相对路径 + hash 路由，支持两种常见的子路径挂载方式：

### 方式 A：反向代理剥掉前缀（推荐）

例如 Nginx 把 `/blogedit/` 转发到服务根路径：

```nginx
location /blogedit/ {
    proxy_pass http://127.0.0.1:4870/;   # 末尾的 / 表示剥掉 /blogedit
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Prefix /blogedit;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

对应 `.env`：

```ini
HOST=127.0.0.1
BASE_PATH=
ADMIN_USERNAME=admin
ADMIN_PASSWORD=你的密码
```

此时服务端看到的是 `/`、`/assets/...`、`/api/...`，所以 `BASE_PATH` 必须为空。
如果代理支持并传递 `X-Forwarded-Prefix`，网页预览也会自动使用该前缀。

### 方式 B：代理/穿透工具保留前缀

如果转发后服务端看到的是 `/blogedit/...`，则设置：

```ini
HOST=127.0.0.1
BASE_PATH=/blogedit
```

访问入口对应 `https://你的域名/blogedit/`。

## 内网穿透（frp / cloudflared 等）

前端所有资源与 API 都是**相对路径**，所以无论映射到域名根路径还是任意子路径（例如
`https://your.domain/blogedit/` → `127.0.0.1:4870/blogedit/`）都能直接工作：

1. 在 `.env` 里设置 `ADMIN_PASSWORD=你的密码`（**必须**）
2. 如映射到子路径，设置 `BASE_PATH=/blogedit`（映射到根路径则不用）
3. 如穿透工具需要直接连本机端口（不经过反向代理），把 `HOST` 设为 `0.0.0.0`
4. 重启服务，穿透工具把 `https://your.domain/blogedit/` 指到 `127.0.0.1:4870/blogedit/` 即可
5. 手机浏览器打开就是移动端界面

> ⚠️ 编辑器能读写博客仓库、执行 git 操作，暴露到公网前务必设置强密码。

## 安全设计

- 所有路径参数经过规范化 + 白名单校验（只能访问仓库内 `blog/ docs/ static/`）；任何 `..` 段直接拒绝，防目录穿越
- 密码登录后发 HMAC 签名 Cookie（30 天，HttpOnly + SameSite=Lax），密钥存 `.auth-secret`（权限 600）
- 登录失败限流：同一来源 10 分钟内最多失败 10 次
- GitHub Token **只写不读**；`.github-config.json` 权限 600 且在 `.gitignore` 中
- 保存文章时带 mtime 冲突检测，避免覆盖外部更新
- git 危险操作（丢弃更改、中止合并）均有二次确认；分支名、暂存路径都做合法性校验
- 预览代理会移除转发给 dev server 的 Cookie/Authorization，并校验 `X-Forwarded-Prefix` 防止注入
- `/api/asset` 返回的图片/文件带 `CSP: sandbox` 与 `nosniff`，防止上传的 SVG/HTML 在编辑器同源执行脚本
- API 响应默认 `Cache-Control: no-store`；`.env`、`.auth-secret`、`.github-config.json`、备份压缩包均在 `.gitignore` 中

## 博客文章约定（当前）

- 存放：`blog/YYYY-MM-DD-slug/YYYY-MM-DD-slug.md`（文件夹式，图片同目录）或 `blog/YYYY-MM-DD-slug.md`（单文件式）
- frontmatter：`date`、`slug`、`title`、`description`、`tags`、`authors`（`name: 兔兔`，`image_url: /img/rabbit.jpg`）
- **随笔**：`short: true`（或 `title: ''`），**不强制标题**；列表页显示「随笔 · 日期」，`description` 留空时自动从正文生成摘要（图片转 `[图片]`）
- 草稿：`draft: true`

## 目录说明

```
blog-editor/
├── server/          # Express 后端（文章/图片/转换/git/GitHub API/预览代理）
├── src/             # React 前端（Vite 构建）
├── scripts/         # init-config.mjs（配置初始化）/ launch.mjs（一键启动）
├── dist/            # 构建产物（npm run build 生成，已忽略）
├── .env.example     # 配置模板（不含密钥）
├── .env             # 本地配置（含密钥，已忽略，勿提交）
└── 启动编辑器.bat    # Windows 一键启动
```
