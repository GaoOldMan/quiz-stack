/**
 * 访问口令：可选的应用级门禁。
 *
 * 背景：发布后的链接是公网的，而接口是全功能的（增删题库、调模型）。
 * 不设口令时一切照旧；设了口令，除登录接口外所有 /api/* 都要带有效 cookie。
 *
 * 存储只存 salt + sha256 哈希，不存明文。会话凭证是
 * HMAC(salt, 哈希) —— 改口令会让所有旧凭证立刻失效，无需维护黑名单。
 */
import crypto from 'node:crypto';
import { db, persist } from './db.js';

const COOKIE = 'qs_access';
const MAX_AGE_SECONDS = 30 * 24 * 3600;

function hash(passcode, salt) {
  return crypto.createHash('sha256').update(`${salt}:${passcode}`).digest('hex');
}

export function accessRequired() {
  return Boolean(db().config.accessPasscodeHash);
}

/** 合法凭证：由哈希派生，改口令即全体失效 */
export function expectedToken() {
  const c = db().config;
  if (!c.accessPasscodeHash) return '';
  return crypto.createHmac('sha256', c.accessSalt || '').update(c.accessPasscodeHash).digest('hex');
}

export function verifyPasscode(input) {
  const c = db().config;
  if (!c.accessPasscodeHash) return true;
  return hash(String(input ?? ''), c.accessSalt || '') === c.accessPasscodeHash;
}

export function setPasscode(passcode) {
  const c = db().config;
  c.accessSalt = crypto.randomBytes(8).toString('hex');
  c.accessPasscodeHash = hash(String(passcode), c.accessSalt);
  persist();
}

export function clearPasscode() {
  const c = db().config;
  delete c.accessPasscodeHash;
  delete c.accessSalt;
  persist();
}

export function readToken(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === COOKIE) {
      try {
        return decodeURIComponent(part.slice(idx + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}

export function cookieHeader(token) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE_SECONDS}`;
}

export function clearCookieHeader() {
  return `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

/** 是否来自本机（127.0.0.1 / ::1）——首次设口令只允许本机操作 */
export function isLoopback(req) {
  const addr = req.socket?.remoteAddress || '';
  return addr === '127.0.0.1' || addr === '::1' || addr === '::ffff:127.0.0.1';
}
