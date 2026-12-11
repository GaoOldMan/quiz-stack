'use strict';
/**
 * 桌面版入口（仅用于 SEA 打包，不参与网页运行）。
 * 职责：把内嵌资源释放到用户目录 → 检查是否已有实例 → 启动服务 → 打开浏览器。
 * 数据落在 %LOCALAPPDATA%\QuizStack\app\data，升级时只覆盖代码，不动 db.json。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const sea = require('node:sea');

const PORT = Number(process.env.QUIZSTACK_PORT || 4173);
const HOME = path.join(
  process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
  'QuizStack',
);
const APP_DIR = path.join(HOME, 'app');
const LOG_FILE = path.join(HOME, 'logs', 'app.log');
const URL_BASE = `http://localhost:${PORT}`;

function log(msg) {
  const line = `[${new Date().toISOString().slice(0, 19).replace('T', ' ')}] ${msg}\n`;
  try {
    fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    fs.appendFileSync(LOG_FILE, line);
  } catch {
    /* 日志失败不影响启动 */
  }
}

/** 释放内嵌资源；内容相同的文件跳过，保证 data/db.json 不被覆盖 */
function unpack() {
  const manifest = JSON.parse(sea.getAsset('__manifest.json', 'utf8'));
  let written = 0;
  for (const rel of manifest.files) {
    const dest = path.join(APP_DIR, rel);
    const buf = Buffer.from(sea.getAsset(rel));
    try {
      if (fs.statSync(dest).size === buf.length && Buffer.compare(fs.readFileSync(dest), buf) === 0) {
        continue;
      }
    } catch {
      /* 不存在则写入 */
    }
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    written += 1;
  }
  fs.mkdirSync(path.join(APP_DIR, 'data'), { recursive: true });
  return written;
}

async function isRunning() {
  try {
    const res = await fetch(`${URL_BASE}/api/health`, { signal: AbortSignal.timeout(900) });
    return res.ok;
  } catch {
    return false;
  }
}

function openBrowser() {
  spawn('cmd', ['/c', 'start', '', URL_BASE], {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  }).unref();
}

(async () => {
  if (await isRunning()) {
    // 已有实例：直接唤起页面，不再启动第二个服务
    log('已有实例在运行，打开浏览器');
    openBrowser();
    return;
  }

  const written = unpack();
  log(`资源释放完成（${written} 个文件）→ ${APP_DIR}`);

  process.env.PORT = String(PORT);
  process.env.QUIZSTACK_DESKTOP = '1';
  process.chdir(APP_DIR);

  await import(pathToFileURL(path.join(APP_DIR, 'server.js')).href);

  log(`服务已启动 ${URL_BASE}`);
  setTimeout(openBrowser, 700);

  // 控制台模式下提示如何退出；GUI 模式没有控制台，这行会被忽略
  process.on('SIGINT', () => process.exit(0));
})().catch((err) => {
  log(`启动失败：${(err && err.stack) || err}`);
  process.stderr.write(`\n启动失败：${(err && err.message) || err}\n日志：${LOG_FILE}\n`);
  process.exit(1);
});
