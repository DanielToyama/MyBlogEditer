#!/usr/bin/env node
// 一键启动器：初始化配置 → 安装依赖 → 构建前端 → 启动服务 → 用 Edge/Chrome app 模式打开
// 由 启动编辑器.bat 调用；也可直接 node scripts/launch.mjs [--no-open]
import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const ROOT = process.env.BLOG_EDITOR_ROOT
  ? path.resolve(process.env.BLOG_EDITOR_ROOT)
  : path.resolve(import.meta.dirname, '..');
const ENV_FILE = path.join(ROOT, '.env');
const noOpen = process.argv.includes('--no-open');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function readEnvFile(file) {
  const out = {};
  try {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {
    /* ignore */
  }
  return out;
}

function findNpmCli() {
  const nodeDir = path.dirname(process.execPath);
  const cands = [
    path.join(nodeDir, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    path.join(nodeDir, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  return cands.find((p) => fs.existsSync(p));
}

function runNpm(args) {
  const cli = findNpmCli();
  if (cli) {
    const r = spawnSync(process.execPath, [cli, ...args], { cwd: ROOT, stdio: 'inherit' });
    return r.status ?? 1;
  }
  const cmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  return r.status ?? 1;
}

function treeMtime(target) {
  let max = 0;
  let st;
  try {
    st = fs.statSync(target);
  } catch {
    return 0;
  }
  if (st.isFile()) return st.mtimeMs;
  if (!st.isDirectory()) return 0;
  for (const e of fs.readdirSync(target, { withFileTypes: true })) {
    const p = path.join(target, e.name);
    if (e.isDirectory()) max = Math.max(max, treeMtime(p));
    else max = Math.max(max, fs.statSync(p).mtimeMs);
  }
  return max;
}

function needsBuild() {
  const indexHtml = path.join(ROOT, 'dist', 'index.html');
  if (!fs.existsSync(indexHtml)) return true;
  const builtAt = fs.statSync(indexHtml).mtimeMs;
  const inputs = ['src', 'index.html', 'vite.config.mjs', 'package.json'];
  return inputs.some((p) => treeMtime(path.join(ROOT, p)) > builtAt + 500);
}

function preferredBrowser() {
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const pf = process.env.ProgramFiles || 'C:\\Program Files';
  const local = process.env.LOCALAPPDATA || '';
  const candidates = [
    path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    local && path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    local && path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || '';
}

function openBrowser(url) {
  if (noOpen) {
    console.log(`请手动打开: ${url}`);
    return;
  }
  const browser = process.platform === 'win32' ? preferredBrowser() : '';
  if (browser) {
    const child = spawn(browser, [`--app=${url}`], { detached: true, stdio: 'ignore' });
    child.unref();
    return;
  }
  if (process.platform === 'win32') {
    const child = spawn('cmd', ['/c', 'start', '', url], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function main() {
  const major = Number(process.versions.node.split('.')[0]);
  if (major < 20) {
    console.error(`需要 Node.js 20 及以上版本，当前是 ${process.versions.node}`);
    return 1;
  }

  // 1) 没有 .env 时先初始化（交互式，可在当前窗口输入）
  if (!fs.existsSync(ENV_FILE)) {
    console.log('未找到 .env，先进行初始化配置...\n');
    const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'init-config.mjs')], {
      cwd: ROOT,
      stdio: 'inherit',
    });
    if (r.status !== 0 || !fs.existsSync(ENV_FILE)) {
      console.error('初始化配置未完成，启动中止。');
      return r.status || 1;
    }
    console.log('');
  }

  // 2) 依赖
  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'express', 'package.json'))) {
    console.log('正在安装依赖（首次运行可能需要几分钟）...');
    if (runNpm(['install']) !== 0) {
      console.error('依赖安装失败。');
      return 1;
    }
  }

  // 3) 前端构建（源码比 dist 新时自动重建）
  if (needsBuild()) {
    console.log('正在构建前端...');
    const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    const ok = fs.existsSync(viteBin)
      ? spawnSync(process.execPath, [viteBin, 'build'], { cwd: ROOT, stdio: 'inherit' }).status === 0
      : runNpm(['run', 'build']) === 0;
    if (!ok) {
      console.error('前端构建失败。');
      return 1;
    }
  }

  // 4) 解析 .env 得到访问地址
  const fileEnv = readEnvFile(ENV_FILE);
  const port = String(process.env.PORT || fileEnv.PORT || '4870').trim();
  const host = (process.env.HOST || fileEnv.HOST || '127.0.0.1').trim();
  const baseRaw = (process.env.BASE_PATH !== undefined ? process.env.BASE_PATH : fileEnv.BASE_PATH || '')
    .trim()
    .replace(/\/+$/, '');
  const basePath = baseRaw ? (baseRaw.startsWith('/') ? baseRaw : '/' + baseRaw) : '';
  const loopbackHost = host === '0.0.0.0' || host === '::' || host === '::0' || host === 'localhost'
    ? '127.0.0.1'
    : host.includes(':')
      ? `[${host}]`
      : host;
  const url = `http://${loopbackHost}:${port}${basePath}/`;
  const healthUrl = `${url}api/health`;
  const password = process.env.ADMIN_PASSWORD !== undefined
    ? process.env.ADMIN_PASSWORD
    : fileEnv.ADMIN_PASSWORD || '';
  if (!password && host !== '127.0.0.1' && host !== 'localhost' && host !== '::1') {
    console.warn('警告: 未设置 ADMIN_PASSWORD 且监听地址不是仅本机，可能被他人访问！');
  }

  const healthy = async (timeout = 1000) => {
    try {
      const res = await fetch(healthUrl, { signal: AbortSignal.timeout(timeout) });
      return res.ok;
    } catch {
      return false;
    }
  };

  if (await healthy(500)) {
    console.log(`编辑器已经在运行: ${url}`);
    openBrowser(url);
    return 0;
  }

  // 5) 启动服务（前台子进程，关闭窗口 / Ctrl+C 即停止）
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'index.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  let exitCode = null;
  server.on('exit', (code) => {
    exitCode = code ?? 0;
  });

  let up = false;
  for (let i = 0; i < 80; i++) {
    if (await healthy(700)) {
      up = true;
      break;
    }
    if (exitCode !== null) break;
    await sleep(250);
  }

  if (!up) {
    if (exitCode === null) {
      try {
        server.kill();
      } catch {}
    }
    console.error('服务未能正常启动，请查看上面的日志。');
    return 1;
  }

  console.log(`\n编辑器已启动: ${url}`);
  console.log('关闭此窗口或按 Ctrl+C 可停止服务。');
  if (password) console.log('访问密码: 已启用（不会显示）');
  else console.log('访问密码: 未设置（仅本机使用）');
  openBrowser(url);

  if (exitCode === null) {
    await new Promise((resolve) => server.once('exit', resolve));
  }
  return exitCode ?? 0;
}

main()
  .then((code) => {
    process.exitCode = code || 0;
  })
  .catch((e) => {
    console.error('启动失败:', e.message);
    process.exitCode = 1;
  });
