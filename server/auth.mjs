import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { EDITOR_ROOT, ADMIN_USERNAME, ADMIN_PASSWORD } from './env.mjs';
import { HttpError } from './paths.mjs';

// 签名密钥持久化到本地，重启服务不掉登录
const secretFile = path.join(EDITOR_ROOT, '.auth-secret');
let SECRET = fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8').trim() : '';
if (!SECRET || SECRET.length < 32) {
  SECRET = crypto.randomBytes(32).toString('hex');
  try {
    fs.writeFileSync(secretFile, SECRET, { mode: 0o600 });
    fs.chmodSync(secretFile, 0o600);
  } catch {
    /* 权限设置失败不阻塞启动 */
  }
}

export const COOKIE_NAME = 'blogedit_auth';
const MAX_AGE = 30 * 24 * 3600; // 30 天（秒）

// 简单的登录失败限流：同一连接来源 10 分钟内最多失败 10 次
const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const loginFails = new Map();

function loginKey(req) {
  // 用底层连接地址（不信任可伪造的 X-Forwarded-For）做限流键
  return String(req.socket?.remoteAddress || req.ip || 'unknown');
}

export function loginAllowed(req) {
  const key = loginKey(req);
  const rec = loginFails.get(key);
  if (!rec) return true;
  if (Date.now() > rec.resetAt) {
    loginFails.delete(key);
    return true;
  }
  return rec.count < LOGIN_MAX_FAILS;
}

export function noteLoginFail(req) {
  const key = loginKey(req);
  const now = Date.now();
  const rec = loginFails.get(key);
  if (!rec || now > rec.resetAt) loginFails.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  else rec.count += 1;
  if (loginFails.size > 5000) {
    for (const [k, v] of loginFails) if (now > v.resetAt) loginFails.delete(k);
  }
}

export function noteLoginSuccess(req) {
  loginFails.delete(loginKey(req));
}

function sign(exp) {
  return crypto.createHmac('sha256', SECRET).update(String(exp)).digest('hex');
}

export function issueToken() {
  const exp = Math.floor(Date.now() / 1000) + MAX_AGE;
  return `${exp}.${sign(exp)}`;
}

function verifyToken(token) {
  if (!token) return false;
  const [expStr, sig] = token.split('.');
  const exp = parseInt(expStr, 10);
  if (!exp || exp < Date.now() / 1000) return false;
  const expect = sign(exp);
  return (
    sig?.length === expect.length &&
    crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expect))
  );
}

function getCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return '';
}

export function isAuthed(req) {
  if (!ADMIN_PASSWORD) return true;
  return verifyToken(getCookie(req, COOKIE_NAME));
}

// 保护 /api（login/health 除外）。静态页面本身公开，数据都在 API 后面。
export function apiGuard(req, res, next) {
  if (isAuthed(req)) return next();
  throw new HttpError(401, '未登录');
}

export function setAuthCookie(req, res) {
  const secure = req.secure ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${issueToken()}; Path=/; Max-Age=${MAX_AGE}; HttpOnly; SameSite=Lax${secure}`
  );
}

export function clearAuthCookie(res) {
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`
  );
}

function safeEqual(a, b) {
  const ba = Buffer.from(String(a ?? ''));
  const bb = Buffer.from(String(b ?? ''));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

export function checkLogin(username, password) {
  if (!ADMIN_PASSWORD) return true;
  // 用户名和密码都要校验，且都做常量时间比较
  const userOk = safeEqual(username, ADMIN_USERNAME);
  const passOk = safeEqual(password, ADMIN_PASSWORD);
  return userOk && passOk;
}
