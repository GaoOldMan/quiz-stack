/**
 * 构建 Windows 单文件程序：
 *   node build/pack.mjs
 * 产物：dist/题栈.exe
 *
 * 原理：Node SEA（Single Executable Application）把 server.js / lib / public / seed
 * 作为资源嵌进 node.exe 的副本，运行时由 build/entry.cjs 释放到用户目录再启动。
 * 不依赖 npm 运行时包，构建只需要 postject。
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const buildDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(buildDir, '..');
const distDir = path.join(root, 'dist');
const blobFile = path.join(buildDir, 'sea-prep.blob');
const exeName = '题栈.exe';
const exePath = path.join(distDir, exeName);
const nodeExe = process.execPath;

function walk(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, base, out);
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

function collectFiles() {
  const files = [];
  const push = (rel) => files.push(rel);

  push('package.json');
  push('server.js');
  for (const rel of walk(path.join(root, 'lib'))) push(`lib/${rel}`);
  for (const rel of walk(path.join(root, 'public'))) push(`public/${rel}`);
  // 带上 base64 图标源：万一构建时 public/ 里还没还原图标，exe 启动时 server 也能自愈
  const assetsDir = path.join(root, 'assets');
  if (fs.existsSync(assetsDir)) {
    for (const rel of walk(assetsDir)) push(`assets/${rel}`);
  }
  push('data/seed.json');

  return files.filter((rel) => fs.existsSync(path.join(root, rel)));
}

function buildIco() {
  const pngs = [256, 128, 64, 48, 32, 16];
  const available = pngs
    .map((size) => ({ size, file: path.join(buildDir, `icon-${size}.png`) }))
    .filter((it) => fs.existsSync(it.file));
  if (!available.length) return null;

  const images = available.map((it) => ({ size: it.size, buf: fs.readFileSync(it.file) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const img of images) {
    const e = Buffer.alloc(16);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 0);
    e.writeUInt8(img.size >= 256 ? 0 : img.size, 1);
    e.writeUInt8(0, 2);
    e.writeUInt8(0, 3);
    e.writeUInt16LE(1, 4);
    e.writeUInt16LE(32, 6);
    e.writeUInt32LE(img.buf.length, 8);
    e.writeUInt32LE(offset, 12);
    offset += img.buf.length;
    entries.push(e);
  }

  const ico = path.join(distDir, 'app.ico');
  fs.writeFileSync(ico, Buffer.concat([header, ...entries, ...images.map((i) => i.buf)]));
  return ico;
}

function main() {
  const files = collectFiles();
  fs.mkdirSync(distDir, { recursive: true });

  const assets = { '__manifest.json': path.join(buildDir, 'manifest.gen.json') };
  fs.writeFileSync(assets['__manifest.json'], JSON.stringify({ files }, null, 2));
  for (const rel of files) assets[rel] = path.join(root, rel);

  const seaConfig = {
    main: path.join(buildDir, 'entry.cjs'),
    output: blobFile,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    assets,
  };
  const cfgFile = path.join(buildDir, 'sea-config.json');
  fs.writeFileSync(cfgFile, JSON.stringify(seaConfig, null, 2));

  console.log(`资源 ${files.length} 个文件，开始生成 SEA blob…`);
  execFileSync(process.execPath, ['--experimental-sea-config', cfgFile], { stdio: 'inherit' });

  fs.rmSync(exePath, { force: true });
  fs.copyFileSync(nodeExe, exePath);
  console.log(`已复制运行时：${nodeExe} → ${exePath}`);

  const postjectCli = path.join(root, 'node_modules', 'postject', 'dist', 'cli.js');
  if (!fs.existsSync(postjectCli)) {
    throw new Error('缺少 postject，请先执行 npm install');
  }
  execFileSync(
    process.execPath,
    [
      postjectCli,
      exePath,
      'NODE_SEA_BLOB',
      blobFile,
      '--sentinel-fuse',
      'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2',
    ],
    { stdio: 'inherit' },
  );

  const ico = buildIco();
  const size = (fs.statSync(exePath).size / 1024 / 1024).toFixed(1);
  console.log(`\n构建完成：${exePath}（${size} MB）${ico ? `\n图标：${ico}` : ''}`);
}

main();
