/**
 * PWA 图标自愈。
 *
 * 仓库里只提交 assets/*.b64（base64 文本），public/icon-192.png、public/icon-512.png
 * 被 .gitignore 忽略、不入库（避免二进制文件在传输中被损坏）。
 * 但新克隆的仓库如果忘了先跑 `npm run icons`：
 *   - manifest.webmanifest 里的两个图标 404；
 *   - public/sw.js 的 cache.addAll(ASSETS) 只要有一项 404 就整体失败 → PWA 离线缓存直接失效。
 * 所以 server 启动时自动检查：缺哪个就从 assets/*.b64 还原哪个，不需要用户手动操作。
 */
import fs from 'node:fs';
import path from 'node:path';

export const PWA_ICONS = [
  { b64: 'icon-192.png.b64', out: 'public/icon-192.png' },
  { b64: 'icon-512.png.b64', out: 'public/icon-512.png' },
];

/**
 * 确保 PWA 图标存在：缺失的从 assets/*.b64 还原。
 * @param {string} root 项目根目录
 * @param {{force?: boolean, log?: (msg: string) => void}} [opts]
 *   force=true 时即使图标已存在也重新写一遍（`npm run icons` 手动重置用）
 * @returns {string[]} 实际还原出来的文件（相对 root）
 */
export function ensurePwaIcons(root, { force = false, log = console.log } = {}) {
  const restored = [];
  for (const item of PWA_ICONS) {
    const outPath = path.join(root, item.out);
    if (!force && fs.existsSync(outPath)) continue;
    const b64Path = path.join(root, 'assets', item.b64);
    // 打包后的运行目录 / 精简部署可能不带 assets/：静默跳过，不影响启动
    if (!fs.existsSync(b64Path)) continue;
    try {
      const data = Buffer.from(fs.readFileSync(b64Path, 'utf8').replace(/\s+/g, ''), 'base64');
      if (!data.length) continue;
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      fs.writeFileSync(outPath, data);
      restored.push(item.out);
    } catch (err) {
      log(`[提示] 图标 ${item.out} 自动还原失败（${err.message}），PWA 图标可能 404`);
    }
  }
  if (restored.length) {
    log(`[提示] 已从 assets/ 自动还原 PWA 图标：${restored.join('、')}`);
  }
  return restored;
}