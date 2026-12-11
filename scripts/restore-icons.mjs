/**
 * 把 assets/ 下的 base64 图标还原成真实图片文件。
 *
 * 为什么这么做：图标是二进制，直接以文本方式提交到仓库会损坏。
 * 这里保存成 base64 文本，克隆后跑一次 `npm run icons` 就能还原。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(root, 'assets');

const targets = [
  { b64: 'icon-192.png.b64', out: 'public/icon-192.png' },
  { b64: 'icon-512.png.b64', out: 'public/icon-512.png' },
  { b64: 'app.ico.b64', out: 'dist/app.ico', optional: true },
];

let done = 0;
for (const item of targets) {
  const from = path.join(ASSETS, item.b64);
  if (!fs.existsSync(from)) {
    if (!item.optional) console.warn(`跳过（缺少 ${item.b64}）`);
    continue;
  }
  const out = path.join(root, item.out);
  const data = Buffer.from(fs.readFileSync(from, 'utf8').replace(/\s+/g, ''), 'base64');
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, data);
  console.log(`还原 ${item.out}（${data.length} 字节）`);
  done += 1;
}

if (!done) {
  console.error('没有任何图标被还原，检查 assets/ 目录。');
  process.exit(1);
}
