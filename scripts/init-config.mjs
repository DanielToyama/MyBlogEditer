#!/usr/bin/env node
// 交互式生成 .env 配置（也可 node scripts/init-config.mjs --yes 使用默认值）
// 不会回显/记录已设置或输入的密码与 Token。
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const ROOT = process.env.BLOG_EDITOR_ROOT
  ? path.resolve(process.env.BLOG_EDITOR_ROOT)
  : path.resolve(import.meta.dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');

const args = new Set(process.argv.slice(2));
const AUTO = args.has('--yes') || args.has('-y') || !input.isTTY;
const FORCE = args.has('--force');

if (args.has('--help') || args.has('-h')) {
  console.log(`用法: npm run init [-- --yes --force]
  --yes    非交互：使用自动检测的默认值生成配置
  --force  已存在 .env 时覆盖（默认不覆盖）`);
  process.exit(0);
}

function readEnvFile(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    /* 文件不存在 */
  }
  return out;
}

const existing = fs.existsSync(ENV_FILE) ? readEnvFile(ENV_FILE) : {};

// 自动查找编辑器旁边的 Docusaurus 博客仓库
function detectBlogRoot() {
  const fromEnv = (process.env.BLOG_ROOT || existing.BLOG_ROOT || '').trim();
  if (fromEnv && fs.existsSync(fromEnv) && fs.existsSync(path.join(fromEnv, '.git'))) return fromEnv;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  const parent = path.dirname(ROOT);
  let siblings = [];
  try {
    siblings = fs.readdirSync(parent, { withFileTypes: true });
  } catch {
    /* ignore */
  }
  for (const e of siblings) {
    if (!e.isDirectory()) continue;
    const dir = path.join(parent, e.name);
    if (path.resolve(dir) === ROOT) continue;
    const hasConfig = ['docusaurus.config.js', 'docusaurus.config.ts'].some((f) =>
      fs.existsSync(path.join(dir, f))
    );
    if (hasConfig && fs.existsSync(path.join(dir, 'blog'))) {
      return dir;
    }
  }
  return '';
}

const defaults = {
  BLOG_ROOT: detectBlogRoot(),
  PORT: process.env.PORT || existing.PORT || '4870',
  HOST: process.env.HOST || existing.HOST || '127.0.0.1',
  ADMIN_USERNAME: process.env.ADMIN_USERNAME || existing.ADMIN_USERNAME || 'admin',
  ADMIN_PASSWORD:
    process.env.ADMIN_PASSWORD !== undefined
      ? process.env.ADMIN_PASSWORD
      : existing.ADMIN_PASSWORD || '',
  BASE_PATH: process.env.BASE_PATH !== undefined ? process.env.BASE_PATH : existing.BASE_PATH || '',
  PREVIEW_BASE_URL:
    process.env.PREVIEW_BASE_URL || existing.PREVIEW_BASE_URL || 'preview',
  GITHUB_TOKEN:
    process.env.GITHUB_TOKEN !== undefined
      ? process.env.GITHUB_TOKEN
      : existing.GITHUB_TOKEN || '',
  GITHUB_REPO: process.env.GITHUB_REPO || existing.GITHUB_REPO || '',
  GITHUB_BRANCH: process.env.GITHUB_BRANCH || existing.GITHUB_BRANCH || '',
};

function validPort(v) {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= 65535;
}

function cleanLine(v) {
  if (/[\r\n]/.test(v)) throw new Error('配置值不能包含换行');
  return v;
}

async function askHidden(question) {
  // 非 TTY 或 raw mode 不可用时退回普通输入（仍不回显已保存的值）
  if (!input.isTTY || typeof input.setRawMode !== 'function') {
    const rl = readline.createInterface({ input, output });
    try {
      return (await rl.question(question)).trim();
    } finally {
      rl.close();
    }
  }
  return new Promise((resolve) => {
    output.write(question);
    let wasRaw = false;
    try {
      wasRaw = Boolean(input.isRaw);
      input.setRawMode(true);
      input.resume();
      input.setEncoding('utf8');
    } catch {
      const rl = readline.createInterface({ input, output });
      rl.question('').then((v) => {
        rl.close();
        resolve(String(v || '').trim());
      });
      return;
    }
    let value = '';
    const finish = (ok) => {
      input.removeListener('data', onData);
      try {
        input.setRawMode(Boolean(wasRaw));
      } catch {}
      if (!ok) {
        output.write('\n');
        process.exit(130);
      }
      output.write('\n');
      input.pause();
      resolve(value);
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return finish(true);
        if (ch === '\u0003') return finish(false);
        if (ch === '\u007f' || ch === '\b') {
          if (value) {
            value = value.slice(0, -1);
            output.write('\b \b');
          }
        } else if (ch >= ' ') {
          value += ch;
          output.write('*');
        }
      }
    };
    input.on('data', onData);
  });
}

async function main() {
  if (fs.existsSync(ENV_FILE) && !FORCE) {
    if (AUTO) {
      console.log('已存在 .env，保持原样（需要覆盖请加 --force）');
      return 0;
    }
    const rl = readline.createInterface({ input, output });
    const a = (await rl.question('已存在 .env，是否重新生成？(y/N) ')).trim().toLowerCase();
    rl.close();
    if (a !== 'y' && a !== 'yes') {
      console.log('保持原样，未修改 .env');
      return 0;
    }
  }

  let cfg = { ...defaults };

  if (!AUTO) {
    const rl = readline.createInterface({ input, output });
    const ask = async (label, def) => {
      const tip = def ? ` [${def}]` : '';
      const v = (await rl.question(`${label}${tip}: `)).trim();
      return v || def || '';
    };
    try {
      const blogRoot = await ask('博客仓库路径', defaults.BLOG_ROOT);
      const port = await ask('服务端口', defaults.PORT);
      const host = await ask('监听地址（反向代理/本机用 127.0.0.1，直连 frp 用 0.0.0.0）', defaults.HOST);
      const username = await ask('登录用户名', defaults.ADMIN_USERNAME);
      let previewBase = await ask('网页预览地址（默认 preview 走内置代理）', defaults.PREVIEW_BASE_URL);
      let basePath = await ask('挂载子路径（反向代理剥前缀时留空；保留前缀时如 /blogedit）', defaults.BASE_PATH);
      const ghRepo = await ask('GitHub 仓库 owner/repo（可留空，稍后也可在网页配置）', defaults.GITHUB_REPO);
      const ghBranch = await ask('GitHub 分支（可留空，默认 master）', defaults.GITHUB_BRANCH);
      cfg.BLOG_ROOT = blogRoot;
      cfg.PORT = port;
      cfg.HOST = host;
      cfg.ADMIN_USERNAME = username;
      cfg.PREVIEW_BASE_URL = previewBase || 'preview';
      cfg.BASE_PATH = basePath;
      cfg.GITHUB_REPO = ghRepo;
      cfg.GITHUB_BRANCH = ghBranch;
    } finally {
      rl.close();
    }

    const hasExistingPass = Boolean(existing.ADMIN_PASSWORD);
    const tip = hasExistingPass ? '（输入内容会覆盖；直接回车保留现有密码；输入 none 清空）' : '（留空 = 不启用登录，仅建议本机使用）';
    const inputPass = await askHidden(`访问密码${tip}: `);
    if (inputPass === 'none') cfg.ADMIN_PASSWORD = '';
    else if (inputPass) cfg.ADMIN_PASSWORD = inputPass;
    else if (!hasExistingPass) cfg.ADMIN_PASSWORD = '';
    // 直接回车且已有密码：保留 defaults / existing

    const hasExistingToken = Boolean(existing.GITHUB_TOKEN);
    const tTip = hasExistingToken ? '（回车保留现有 Token；输入新值会覆盖；输入 none 清空）' : '（可留空，推荐稍后在网页 Git 页面填写）';
    const tokenInput = await askHidden(`GitHub Token${tTip}: `);
    if (tokenInput === 'none') cfg.GITHUB_TOKEN = '';
    else if (tokenInput) cfg.GITHUB_TOKEN = tokenInput;
  }

  cfg = {
    BLOG_ROOT: cleanLine(cfg.BLOG_ROOT || ''),
    PORT: String(cfg.PORT || '4870').trim(),
    HOST: (cfg.HOST || '127.0.0.1').trim(),
    ADMIN_USERNAME: cleanLine(cfg.ADMIN_USERNAME || 'admin').trim(),
    ADMIN_PASSWORD: cleanLine(cfg.ADMIN_PASSWORD || ''),
    BASE_PATH: (cfg.BASE_PATH || '').trim(),
    PREVIEW_BASE_URL: (cfg.PREVIEW_BASE_URL || 'preview').trim().replace(/\/+$/, ''),
    GITHUB_TOKEN: cleanLine(cfg.GITHUB_TOKEN || '').trim(),
    GITHUB_REPO: cleanLine(cfg.GITHUB_REPO || '').trim(),
    GITHUB_BRANCH: cleanLine(cfg.GITHUB_BRANCH || '').trim(),
  };

  if (!cfg.BLOG_ROOT) {
    console.error('未找到博客仓库路径，请运行 npm run init 手动填写，或设置 BLOG_ROOT 环境变量。');
    return 1;
  }
  if (!fs.existsSync(cfg.BLOG_ROOT) || !fs.statSync(cfg.BLOG_ROOT).isDirectory()) {
    console.error(`博客仓库路径不存在：${cfg.BLOG_ROOT}`);
    return 1;
  }
  if (!validPort(cfg.PORT)) {
    console.error('端口必须是 1-65535 的整数');
    return 1;
  }
  if (!cfg.HOST || /[\s/\\]/.test(cfg.HOST)) {
    console.error('监听地址格式不正确');
    return 1;
  }
  if (!cfg.ADMIN_USERNAME) cfg.ADMIN_USERNAME = 'admin';
  if (cfg.BASE_PATH && !/^\/[A-Za-z0-9._/-]*$/.test(cfg.BASE_PATH)) {
    console.error('BASE_PATH 格式不正确，例如 /blogedit 或留空');
    return 1;
  }
  if (cfg.BASE_PATH && cfg.BASE_PATH.replace(/\/+$/, '') === '') cfg.BASE_PATH = '';

  const envText = `# ===== 博客编辑器配置（由 scripts/init-config.mjs 生成）=====

# 博客仓库位置
BLOG_ROOT=${cfg.BLOG_ROOT}

# 服务端口
PORT=${cfg.PORT}

# 监听地址（反向代理时保持 127.0.0.1；直连内网穿透且不经过反向代理时用 0.0.0.0）
HOST=${cfg.HOST}

# 登录用户名
ADMIN_USERNAME=${cfg.ADMIN_USERNAME}

# 访问密码：留空 = 不启用登录（仅建议本机 127.0.0.1 使用）
ADMIN_PASSWORD=${cfg.ADMIN_PASSWORD}

# 挂载子路径：反向代理剥掉前缀时保持留空；保留前缀时填例如 /blogedit
BASE_PATH=${cfg.BASE_PATH}

# 网页预览（默认 preview：编辑器内置代理转发到本机 Docusaurus dev server）
PREVIEW_BASE_URL=${cfg.PREVIEW_BASE_URL}
# PREVIEW_PROXY_TARGET=http://127.0.0.1:3000

# ===== GitHub API 上传（也可在编辑器 Git 页面填写 Token，会保存到 .github-config.json）=====
${cfg.GITHUB_TOKEN ? `GITHUB_TOKEN=${cfg.GITHUB_TOKEN}` : '# GITHUB_TOKEN='}
${cfg.GITHUB_REPO ? `GITHUB_REPO=${cfg.GITHUB_REPO}` : '# GITHUB_REPO=owner/repo'}
${cfg.GITHUB_BRANCH ? `GITHUB_BRANCH=${cfg.GITHUB_BRANCH}` : '# GITHUB_BRANCH=master'}
# GITHUB_AUTHOR_NAME=
# GITHUB_AUTHOR_EMAIL=
`;

  fs.writeFileSync(ENV_FILE, envText, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(ENV_FILE, 0o600);
  } catch {
    /* Windows 下可忽略 */
  }

  console.log('已生成 .env：');
  console.log(`  博客仓库: ${cfg.BLOG_ROOT}`);
  console.log(`  监听地址: ${cfg.HOST}:${cfg.PORT}${cfg.BASE_PATH || ''}/`);
  console.log(`  用户名:   ${cfg.ADMIN_USERNAME}`);
  console.log(`  访问密码: ${cfg.ADMIN_PASSWORD ? '已设置（不会显示）' : '未设置（仅本机使用）'}`);
  console.log(`  GitHub Token: ${cfg.GITHUB_TOKEN ? '已设置（不会显示）' : '未设置（可在 Git 页面填写）'}`);
  if (!fs.existsSync(path.join(cfg.BLOG_ROOT, '.git'))) {
    console.log('提示: 该目录没有 .git，本地 Git 面板可能不可用（GitHub API 上传不受影响）。');
  }
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code || 0;
  })
  .catch((e) => {
    console.error('初始化失败:', e.message);
    process.exitCode = 1;
  });
