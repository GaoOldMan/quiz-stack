/**
 * 练习会话：内存存储，含标准答案，只存在于服务端。
 * 提交后才能通过结果接口看到答案与解析。
 */
const sessions = new Map();
const TTL_MS = 4 * 60 * 60 * 1000;

let lastSweep = 0;

function sweep(now) {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [id, s] of sessions) {
    if (now - s.createdAt > TTL_MS) sessions.delete(id);
  }
}

export function createSession({ bankId = null, title, questions, source, meta = {} }) {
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
  return session;
}

export function getSession(id) {
  const s = sessions.get(id);
  if (!s) return null;
  if (Date.now() - s.createdAt > TTL_MS) {
    sessions.delete(id);
    return null;
  }
  return s;
}

export function markSubmitted(id, result) {
  const s = sessions.get(id);
  if (!s) return null;
  s.submitted = true;
  s.result = result;
  return s;
}

export function sessionCount() {
  return sessions.size;
}
