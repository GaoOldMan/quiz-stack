/**
 * 文档取文：把上传的文件转成纯文本，交给 importers 解析。
 *
 * 支持 .txt/.md（直读）与 .docx（ZIP + XML，纯 Node 实现，不引第三方库）。
 * 刻意不支持 .pdf：PDF 文本抽取受字体编码、分栏、扫描件影响，
 * 用几百行手写代码做出来的结果会「看起来成功了但内容是错的」，比明确拒绝更糟。
 */
import { inflateRawSync } from 'node:zlib';

import { AppError } from './errors.js';

export const MAX_FILE_BYTES = 3 * 1024 * 1024;

const TEXT_EXT = new Set(['.txt', '.md', '.markdown', '.text', '.log']);

export function extOf(filename) {
  const m = String(filename || '').toLowerCase().match(/\.[a-z0-9]+$/);
  return m ? m[0] : '';
}

/* ------------------------------- ZIP 读取 ------------------------------- */

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const LOC_SIG = 0x04034b50;

function findEndOfCentralDirectory(buf) {
  // EOCD 固定在末尾，注释最长 65535 字节
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

/** 有些打包工具（如 PowerShell 的 Compress-Archive）用反斜杠作分隔符，统一后再比较 */
const normalizeEntryName = (name) => String(name).replace(/\\/g, '/').toLowerCase();

/** 从 ZIP 里取一个文件并解压；没有则返回 null */
function readZipEntry(buf, wanted) {
  const eocd = findEndOfCentralDirectory(buf);
  if (eocd < 0) throw new AppError('DOCX_INVALID', '这个 docx 文件结构不完整，无法读取。', 400);

  const target = normalizeEntryName(wanted);
  const entryCount = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);

  for (let i = 0; i < entryCount; i += 1) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CEN_SIG) break;

    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);

    if (normalizeEntryName(name) === target) {
      if (buf.readUInt32LE(localOffset) !== LOC_SIG) return null;
      const localNameLen = buf.readUInt16LE(localOffset + 26);
      const localExtraLen = buf.readUInt16LE(localOffset + 28);
      const start = localOffset + 30 + localNameLen + localExtraLen;
      const data = buf.subarray(start, start + compSize);
      if (method === 0) return data;
      if (method === 8) {
        try {
          return inflateRawSync(data);
        } catch {
          throw new AppError('DOCX_INVALID', 'docx 内部数据损坏，解压失败。', 400);
        }
      }
      throw new AppError('DOCX_INVALID', `docx 使用了不支持的压缩方式（${method}）。`, 400);
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

/* ------------------------------ docx → 文本 ------------------------------ */

const ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&nbsp;': ' ',
};

function decodeEntities(s) {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/g, (m) => ENTITIES[m] || m);
}

function docxXmlToText(xml) {
  let s = xml
    // 域代码、修订删除内容不是正文
    .replace(/<w:instrText[\s\S]*?<\/w:instrText>/g, '')
    .replace(/<w:delText[\s\S]*?<\/w:delText>/g, '')
    // 只压缩「标签之间」的换行与缩进；<w:t> 内部的文本一个字符都不动
    .replace(/>\s*\r?\n\s*</g, '><')
    // 结构标记转成文本里的分隔符
    .replace(/<w:tab\b[^>]*\/?>/g, '\t')
    .replace(/<w:br\b[^>]*\/?>/g, '\n')
    .replace(/<\/w:tc>/g, '\t')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:p\b[^>]*>/g, '');

  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);
  // 全角空格、不换行空格统一成普通空格
  s = s.replace(/\u00a0|\u3000/g, ' ');

  return s
    .split('\n')
    .map((line) => line.replace(/ {2,}/g, ' ').trim()) // 保留单个 tab（表格单元格）
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/* -------------------------------- 对外入口 -------------------------------- */

/**
 * @param {string} filename 原始文件名（用于判断类型、给错误提示）
 * @param {Buffer} buffer 文件内容
 * @returns {{ text: string, kind: string, chars: number }}
 */
export function extractTextFromFile(filename, buffer) {
  const ext = extOf(filename);
  const size = buffer.length;

  if (size === 0) throw new AppError('FILE_EMPTY', '文件是空的，没有可提取的内容。', 400);
  if (size > MAX_FILE_BYTES) {
    throw new AppError(
      'FILE_TOO_LARGE',
      `文件 ${(size / 1024 / 1024).toFixed(1)}MB，超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限。请拆分后再导入。`,
      413,
    );
  }

  if (ext === '.pdf') {
    throw new AppError(
      'FILE_UNSUPPORTED',
      '暂不支持 PDF：PDF 里的文字常带排版编码，自动提取容易得到错误内容。',
      400,
      { hint: '用 Word 打开后「另存为 .docx」，或用「复制文字 → 粘贴」导入，结果更准。' },
    );
  }
  if (ext === '.doc') {
    throw new AppError('FILE_UNSUPPORTED', '不支持旧版 .doc 格式。', 400, {
      hint: '在 Word 里「另存为」.docx 后再上传。',
    });
  }

  if (TEXT_EXT.has(ext)) {
    let text = buffer.toString('utf8');
    // 去掉 UTF-8 BOM
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    // 明显的二进制（比如把 exe 改名成 txt）直接拒绝，避免解析出乱码题目
    const sample = text.slice(0, 2000);
    const bad = (sample.match(/[\u0000-\u0008\u000e-\u001f]/g) || []).length;
    if (bad > 20) {
      throw new AppError('FILE_NOT_TEXT', '这个文件看起来不是纯文本（可能是二进制文件）。', 400, {
        hint: '确认后缀名是否被改过，或换一个 .txt / .docx 文件。',
      });
    }
    if (!text.trim()) throw new AppError('FILE_EMPTY', '文件里没有文字内容。', 400);
    return { text, kind: 'text', chars: text.length };
  }

  if (ext === '.docx') {
    const xmlBuf = readZipEntry(buffer, 'word/document.xml');
    if (!xmlBuf) {
      throw new AppError('DOCX_INVALID', '这个 docx 里找不到正文（word/document.xml），可能不是 Word 文档。', 400);
    }
    const text = docxXmlToText(xmlBuf.toString('utf8'));
    if (!text.trim()) throw new AppError('FILE_EMPTY', '文档里没有提取到文字，可能只有图片。', 400);
    return { text, kind: 'docx', chars: text.length };
  }

  throw new AppError('FILE_UNSUPPORTED', `不支持的文件类型「${ext || '无后缀'}」。`, 400, {
    hint: '目前支持 .txt、.md、.docx。PDF 请先转成 Word，.doc 请另存为 .docx。',
  });
}
