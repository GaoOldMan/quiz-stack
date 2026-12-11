import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(root, 'data');
export const DB_FILE = path.join(DATA_DIR, 'db.json');
const SEED_FILE = path.join(DATA_DIR, 'seed.json');

let state = null;
let writeTimer = null;

function ensureShape(s) {
  s.banks ||= [];
  s.questions ||= [];
  s.providers ||= [];
  s.attempts ||= [];
  s.config ||= {};
  s.config.activeProviderId ??= null;
  s.config.defaultCount ??= 8;
  s.config.defaultDifficulty ??= 'medium';
  return s;
}

/** 首次启动用 seed.json 生成 db.json，之后只读写 db.json。 */
export function initDb() {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (fs.existsSync(DB_FILE)) {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    } catch (err) {
      throw new Error(`data/db.json 无法解析（${err.message}）。可以删除该文件让它用 seed.json 重新生成。`);
    }
    state = ensureShape(raw);
    return state;
  }

  const seed = JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
  const now = Date.now();
  // 示例数据的时间戳按首次启动时间刷新，避免列表里显示「一年前更新」
  for (const row of [...(seed.banks || []), ...(seed.questions || []), ...(seed.providers || [])]) {
    row.createdAt = now;
    row.updatedAt = now;
  }
  if (seed.config) delete seed.config.activeProviderId;
  state = ensureShape({ version: 1, createdAt: now, updatedAt: now, ...seed, config: { ...(seed.config || {}), activeProviderId: null } });
  writeNow();
  return state;
}

export function db() {
  if (!state) throw new Error('数据库尚未初始化，请先调用 initDb()');
  return state;
}

/** 写入文件（原子替换：先写临时文件再 rename，避免半截写入损坏数据）。 */
function writeNow() {
  if (!state) return;
  state.updatedAt = Date.now();
  const tmp = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, DB_FILE);
}

/** 合并短时间内的多次写入，避免逐条保存时频繁落盘。 */
export function persist() {
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    try {
      writeNow();
    } catch (err) {
      console.error('[db] 写入失败:', err.message);
    }
  }, 120);
  if (typeof writeTimer.unref === 'function') writeTimer.unref();
}

export function flushDb() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  writeNow();
}

export function dbMeta() {
  return {
    file: path.relative(root, DB_FILE).replace(/\\/g, '/'),
    exists: fs.existsSync(DB_FILE),
    sizeBytes: fs.existsSync(DB_FILE) ? fs.statSync(DB_FILE).size : 0,
    updatedAt: state?.updatedAt || 0,
  };
}
