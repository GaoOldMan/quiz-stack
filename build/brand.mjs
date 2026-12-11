/**
 * 给打包好的 exe 写入图标与版本信息（纯 JS 改 PE 资源，不依赖 rcedit）。
 *   node build/brand.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ResEdit = require('resedit');

const buildDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(buildDir, '..');
const exePath = path.join(root, 'dist', '题栈.exe');
const icoPath = path.join(root, 'dist', 'app.ico');

if (!fs.existsSync(exePath)) throw new Error(`找不到 ${exePath}，请先执行 npm run build:exe`);
if (!fs.existsSync(icoPath)) throw new Error(`找不到 ${icoPath}`);

const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version || '1.0.0';
const [major, minor, patch] = version.split('.').map((n) => Number(n) || 0);

const exe = ResEdit.NtExecutable.from(fs.readFileSync(exePath), { ignoreCert: true });
const res = ResEdit.NtExecutableResource.from(exe);

// 图标：替换默认的 Node 图标（资源 ID 1，语言 1033）
const iconFile = ResEdit.Data.IconFile.from(fs.readFileSync(icoPath));
ResEdit.Resource.IconGroupEntry.replaceIconsForResource(
  res.entries,
  1,
  1033,
  iconFile.icons.map((item) => item.data),
);

// 先清掉可能已存在的版本资源，避免重复构建时叠加出多份
const RT_VERSION = 16;
res.entries = res.entries.filter((entry) => entry.type !== RT_VERSION);

// 版本信息：右键属性里能看到的中文名称
const vi = ResEdit.Resource.VersionInfo.createEmpty();
vi.setFileVersion(major, minor, patch, 0);
vi.setProductVersion(major, minor, patch, 0);
// 同时写英文与简体中文两张语言表，保证任何系统语言下属性页都能读到名称
const strings = {
  ProductName: '题栈',
  FileDescription: '题栈 · 题库管理与练习',
  CompanyName: 'QuizStack',
  LegalCopyright: 'MIT License',
  OriginalFilename: '题栈.exe',
};
vi.setStringValues({ lang: 0x0409, codepage: 1200 }, strings);
vi.setStringValues({ lang: 0x0804, codepage: 1200 }, strings);
vi.outputToResourceEntries(res.entries);

res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));
console.log(`已写入图标与版本信息：${exePath}（v${version}）`);
