/**
 * 把 assets/ 下的 base64 图标还原成真实图片文件（`npm run icons`）。
 *
 * 注意：server.js 启动时已经会自动做同样的事（缺哪个补哪个），新克隆后直接 `node server.js` 即可，
 * 不再要求先手动跑这一步。这个脚本保留给「手动重置图标 / 顺便还原 dist/app.ico」的场景，默认强制覆盖重写。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensurePwaIcons } from '../lib/icons.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let done = ensurePwaIcons(root, { force: true }).length;

// dist/app.ico（可选，存在 assets/app.ico.b64 才还原）
const icoB64 = path.join(root, 'assets', 'app.ico.b64');
if (fs.existsSync(icoB64)) {
  const data = Buffer.from(fs.readFileSync(icoB64, 'utf8').replace(/\s+/g, ''), 'base64');
  if (data.length) {
    const out = path.join(root, 'dist', 'app.ico');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, data);
    console.log(`还原 dist/app.ico（${data.length} 字节）`);
    done += 1;
  }
}

if (!done) {
  console.error('没有任何图标被还原，检查 assets/ 目录。');
  process.exit(1);
}