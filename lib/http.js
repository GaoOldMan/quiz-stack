/**
 * HTTP 基础设施：响应封装、请求体读取、路由匹配、静态资源服务。
 * 从 server.js 抽出来，业务路由只管业务。
 */
import path from 'node:path';
import fs from 'node:fs';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

import { AppError } from './errors.js';

/** 请求体上限：够放一份题库 JSON，又不至于被单个请求拖垮内存 */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

/** 值得压缩的类型（图片/字体本身已压缩，再压只浪费 CPU） */
const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.mjs', '.json', '.webmanifest', '.svg', '.txt', '.map']);

/* ------------------------------- 响应封装 ------------------------------- */

export function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

export function sendText(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

export function sendError(res, err) {
  if (err instanceof AppError) {
    // extra 只放面向用户的字段（fields / hint），内部细节不进响应
    const { fields, hint } = err.extra || {};
    const body = JSON.stringify({ error: { code: err.code, message: err.message, fields, hint } });
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
    };
    // 请求体超限时连接里还有没读完的数据，直接关掉更干净
    if (err.status === 413) headers.Connection = 'close';
    res.writeHead(err.status, headers);
    res.end(body);
    return;
  }
  console.error('[server] 未捕获异常:', err);
  sendJson(res, 500, { error: { code: 'INTERNAL_ERROR', message: '服务端出错了，请查看服务端日志。' } });
}

/* ------------------------------- 请求体 ------------------------------- */

export function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    let overflow = false;

    req.on('data', (chunk) => {
      if (settled && !overflow) return;
      size += chunk.length;

      if (!overflow && size > limit) {
        // 超限后继续把剩余数据读掉再丢弃：直接 destroy 会让 413 响应发不出去，
        // 客户端只看到连接被重置。超过三倍上限才强制断开，防止被大流量拖住。
        overflow = true;
        reject(new AppError('PAYLOAD_TOO_LARGE', `请求体超过上限（${Math.round(limit / 1024 / 1024)}MB）。`, 413));
        return;
      }
      if (overflow) {
        if (size > limit * 3) req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled || overflow) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new AppError('INVALID_JSON', '请求体不是合法 JSON。', 400));
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(new AppError('BODY_READ_ERROR', '读取请求体失败。', 400, { hint: err.message }));
    });
  });
}

/* ------------------------------- 路由表 ------------------------------- */

export function createRouter() {
  const routes = [];

  const add = (method, pattern, handler) => {
    const keys = [];
    const source = pattern.replace(/:[a-zA-Z]+/g, (m) => {
      keys.push(m.slice(1));
      return '([^/]+)';
    });
    routes.push({ method, regex: new RegExp(`^${source}$`), keys, handler });
  };

  const match = (method, pathname) => {
    for (const r of routes) {
      if (r.method !== method) continue;
      const m = pathname.match(r.regex);
      if (!m) continue;
      const params = {};
      for (let i = 0; i < r.keys.length; i += 1) {
        try {
          params[r.keys[i]] = decodeURIComponent(m[i + 1]);
        } catch {
          // 非法百分号编码不应变成 500
          throw new AppError('BAD_PARAM', '请求路径里的参数编码不合法。', 400);
        }
      }
      return { handler: r.handler, params };
    }
    return null;
  };

  return {
    route: add,
    get: (p, h) => add('GET', p, h),
    post: (p, h) => add('POST', p, h),
    patch: (p, h) => add('PATCH', p, h),
    delete: (p, h) => add('DELETE', p, h),
    match,
    size: () => routes.length,
  };
}

/* ------------------------------ 静态资源 ------------------------------ */

// 压缩结果按「路径 + mtime」缓存，文件没变就不重复压
const gzipCache = new Map();
const GZIP_CACHE_MAX = 64;

function gzipFor(filePath, buffer, mtimeMs) {
  const hit = gzipCache.get(filePath);
  if (hit && hit.mtimeMs === mtimeMs && hit.size === buffer.length) return hit.gz;
  const gz = gzipSync(buffer, { level: 6 });
  if (gzipCache.size >= GZIP_CACHE_MAX) {
    gzipCache.delete(gzipCache.keys().next().value);
  }
  gzipCache.set(filePath, { mtimeMs, size: buffer.length, gz });
  return gz;
}

function etagOf(info) {
  return `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
}

/**
 * 静态文件服务：ETag 协商 + 按需 gzip。
 * - index/sw 每次校验（改完能立刻看到），其余缓存 5 分钟但带 ETag
 * - 支持 HEAD，不返回 body
 */
export async function serveStatic(req, res, { root, pathname }) {
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    sendText(res, 400, '400 Bad Request');
    return;
  }
  if (rel === '/' || rel === '') rel = '/index.html';

  // 用 '.' 前缀拼接，避免 path.resolve 把绝对路径整体替换掉
  const target = path.resolve(root, `.${path.posix.normalize(rel)}`);
  const rootPrefix = root.endsWith(path.sep) ? root : root + path.sep;
  if (target !== root && !target.startsWith(rootPrefix)) {
    sendText(res, 403, '403 Forbidden');
    return;
  }

  let info;
  try {
    info = await stat(target);
    if (!info.isFile()) throw new Error('not a file');
  } catch {
    sendText(res, 404, '404 Not Found');
    return;
  }

  const ext = path.extname(target).toLowerCase();
  const etag = etagOf(info);
  const isVolatile = ext === '.html' || path.basename(target) === 'sw.js';

  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    ETag: etag,
    'Last-Modified': new Date(info.mtimeMs).toUTCString(),
    'Cache-Control': isVolatile ? 'no-cache' : 'public, max-age=300, must-revalidate',
    Vary: 'Accept-Encoding',
  };

  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': headers['Cache-Control'], Vary: 'Accept-Encoding' });
    res.end();
    return;
  }

  const acceptsGzip = /\bgzip\b/.test(req.headers['accept-encoding'] || '');
  const wantGzip = acceptsGzip && COMPRESSIBLE.has(ext) && info.size >= 1024 && info.size <= 2 * 1024 * 1024;

  if (wantGzip) {
    let buf;
    try {
      buf = fs.readFileSync(target);
    } catch {
      sendText(res, 500, '读取文件失败');
      return;
    }
    const gz = gzipFor(target, buf, info.mtimeMs);
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = gz.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : gz);
    return;
  }

  headers['Content-Length'] = info.size;
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(target)
    .on('error', () => res.destroy())
    .pipe(res);
}
