/**
 * 练习会话：落盘存储（data/sessions.json），含标准答案，只存在于服务端。
 * 提交后才能通过结果接口看到答案与解析。
 *
 * 之前是纯内存：服务重启或超过 4 小时后，进行中的练习会凭空消失。
 * 现在写入独立文件（不混进题库的 db.json），TTL 之外还有数量上限兜底。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './db.js';

const FILE = path.join(DATA_DIR, 'sessions.json');
const TTL_MS = 4 * 60 * 60 * 1000;
const MAX_SESSIONS = 200;

/** @type {Map<string, any>} */
const sessions = new Map();
let loaded = false;
let writeTimer = null;

function load() {
  if (loaded) return;
  loaded = true;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    for (const s of Object.values(raw.sessions || {})) sessions.set(s.id, s);
  } catch {
    /* 文件不存在或损坏：从空开始 */
  }
}

function sweep(now) {
  for (const [id, s] of sessions) {
    if (now - s.createdAt > TTL_MS) sessions.delete(id);
  }
  // 数量兜底：按创建时间丢最旧的
  while (sessions.size > MAX_SESSIONS) {
    const oldest = [...sessions.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
    if (!oldest) break;
    sessions.delete(oldest[0]);
  }
}

function persistNow() {
  const out = { updatedAt: Date.now(), sessions: Object.fromEntries(sessions) };
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(out), 'utf8');
  fs.renameSync(tmp, FILE);
}

function persist() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try {
      persistNow();
    } catch (err) {
      console.error('[sessions] 写入失败:', err.message);
    }
  }, 200);
  if (typeof writeTimer.unref === 'function') writeTimer.unref();
}

export function createSession({ bankId = null, title, questions, source, meta = {} }) {
  load();
  const now = Date.now();
  sweep(now);
  const id = `s_${Math.random().toString(16).slice(2, 10)}${Date.now().toString(36)}`;
  const session = {
    id,
    bankId,
    title,
    source,
    questions,
    meta,
    createdAt: now,
    submitted: false,
    result: null,
  };
  sessions.set(id, session);
  persist();
  return session;
}

export function getSession(id) {
  load();
  const s = sessions.get(id);
  if (!s) return null;
  if (Date.now() - s.createdAt > TTL_MS) {
    sessions.delete(id);
    persist();
    return null;
  }
  return s;
}

export function markSubmitted(id, result) {
  load();
  const s = sessions.get(id);
  if (!s) return null;
  s.submitted = true;
  s.result = result;
  persist();
  return s;
}

export function sessionCount() {
  load();
  return sessions.size;
}

/** 进程退出前把进行中的练习落盘 */
export function flushSessions() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (!loaded || !sessions.size) return;
  try {
    persistNow();
  } catch (err) {
    console.error('[sessions] 退出落盘失败:', err.message);
  }
}
