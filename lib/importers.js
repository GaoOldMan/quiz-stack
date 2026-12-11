import { AppError } from './errors.js';
import { validateQuestion } from './schema.js';

const TYPE_NAME_MAP = {
  单选: 'single',
  单选题: 'single',
  多选: 'multiple',
  多选题: 'multiple',
  判断: 'truefalse',
  判断题: 'truefalse',
  填空: 'fill',
  填空题: 'fill',
  简答: 'short',
  简答题: 'short',
  single: 'single',
  multiple: 'multiple',
  truefalse: 'truefalse',
  fill: 'fill',
  short: 'short',
};

const RE = {
  // 选项：A. / A、/ A) / A） / （A）/ (A)  —— 括号式允许省略尾部标点
  option: /^(?:[(（]\s*([A-Ha-h])\s*[)）]|([A-Ha-h])\s*[.、．)）:：])\s*(.*)$/,
  // 答案：【答案】/ [答案] / 答案：/ 正确答案:B / 参考答案：/ 答案是B
  answer: /^[【\[(（]?\s*(?:正确|标准|参考)?答案\s*[】\])）]?\s*(?:是|为)?\s*[：:．.、]?\s*(.*)$/,
  // 解析：【解析】/ 解析：/ 答案解析：/ 分析：/ 详解：/ 说明：
  explanation: /^[【\[(（]?\s*(?:答案|试题)?(?:解析|分析|详解|说明)\s*[】\])）]?\s*[：:．.]?\s*(.*)$/,
  errorTip: /^[【\[(（]?\s*(?:易错点?|错误点|提示|errorTip)\s*[】\])）]?\s*[：:．.]?\s*(.*)$/i,
  knowledge: /^[【\[(（]?\s*(?:知识点|考点|knowledge)\s*[】\])）]?\s*[：:．.]?\s*(.*)$/i,
  difficulty: /^[【\[(（]?\s*难度\s*[】\])）]?\s*[：:．.]?\s*(.*)$/,
  type: /^[【\[(（]?\s*(?:题型|类型|type)\s*[】\])）]?\s*[：:．.]?\s*(.*)$/i,
  tags: /^[【\[(（]?\s*(?:标签|tags?)\s*[】\])）]?\s*[：:．.]?\s*(.*)$/i,
  // 编号：1. / 1、/ 1) / (1) / （1） / 第1题 / 一、 / ①
  numbered: /^(?:\d{1,3}\s*[.、)）．]|[(（]\s*\d{1,3}\s*[)）]|第\s*\d{1,3}\s*[题问]|[一二三四五六七八九十]{1,3}\s*[、.．]|[①-⑳])/,
};

/** 去掉行首编号，返回正文 */
function stripNumbering(line) {
  return line
    .replace(/^\s*\d{1,3}\s*[.、)）．]\s*/, '')
    .replace(/^\s*[(（]\s*\d{1,3}\s*[)）]\s*/, '')
    .replace(/^\s*第\s*\d{1,3}\s*[题问]\s*[.、：:]?\s*/, '')
    .replace(/^\s*[一二三四五六七八九十]{1,3}\s*[、.．]\s*/, '')
    .replace(/^\s*[①-⑳]\s*/, '');
}

const pickOptionText = (m) => (m[1] !== undefined ? m[2] : m[3]) || '';

/** 同一行写了多个选项时的切分点 */
const INLINE_OPTION_BREAK = /(?=(?:[(（]\s*[A-Ha-h]\s*[)）])|(?:[A-Ha-h]\s*[.、．)）:：]\s))/;

function splitOptionLine(line) {
  const pieces = line.split(INLINE_OPTION_BREAK).map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const piece of pieces) {
    const m = piece.match(RE.option);
    if (m) out.push(pickOptionText(m).trim());
    else if (out.length) out[out.length - 1] += ` ${piece}`;
  }
  return out;
}

const TRUE_WORDS = /^(对|正确|是|√|✓|true|t|yes|y|1)$/i;
const FALSE_WORDS = /^(错|错误|否|×|✗|x|false|f|no|n|0)$/i;

/** 判断题答案归一化，认不出来就返回 null 交给校验去报错 */
function normalizeBoolean(raw) {
  const s = String(raw || '').trim().replace(/[。．.]$/, '');
  if (TRUE_WORDS.test(s)) return true;
  if (FALSE_WORDS.test(s)) return false;
  return null;
}

const DIFFICULTY_MAP = {
  简单: 'easy',
  容易: 'easy',
  入门: 'easy',
  基础: 'easy',
  中等: 'medium',
  进阶: 'medium',
  一般: 'medium',
  困难: 'hard',
  挑战: 'hard',
  较难: 'hard',
  难: 'hard',
};

/** 只占一行、没有选项也没有答案的「一、单选题」这类章节标题 */
function isSectionHeading(q) {
  if (q.options.length || q.answerText || q.explanation) return false;
  const stem = q.stem.replace(/\s+/g, '');
  if (!stem) return true;
  if (stem.length > 30) return false;
  return (
    /^[一二三四五六七八九十]{1,3}[、.．]/.test(stem) ||
    /^(单选|多选|判断|填空|简答|问答|选择题|判断题|填空题|简答题)/.test(stem) ||
    /[（(]共\d+题[)）]$/.test(stem)
  );
}

function parseAnswerLetters(raw, optionCount) {
  const letters = String(raw)
    .toUpperCase()
    .replace(/[^A-F]/g, '')
    .split('');
  return [...new Set(letters)]
    .map((l) => 'ABCDEF'.indexOf(l))
    .filter((i) => i >= 0 && i < optionCount)
    .sort((a, b) => a - b);
}

/** 答案直接写了选项内容（如「答案：甲」）时按文本反查下标 */
function matchOptionByText(raw, options) {
  const norm = (s) => String(s ?? '').trim().replace(/\s+/g, '').toLowerCase();
  const target = norm(raw);
  if (!target) return -1;
  return options.findIndex((o) => norm(o) === target);
}

function inferType({ options, answerText }) {
  if (options.length) {
    const letters = parseAnswerLetters(answerText, options.length);
    return letters.length > 1 ? 'multiple' : 'single';
  }
  if (normalizeBoolean(answerText) !== null) return 'truefalse';
  return String(answerText).length <= 20 ? 'fill' : 'short';
}

const isLabelLine = (line) =>
  RE.answer.test(line) ||
  RE.explanation.test(line) ||
  RE.type.test(line) ||
  RE.difficulty.test(line) ||
  RE.knowledge.test(line) ||
  RE.tags.test(line) ||
  RE.errorTip.test(line);

/**
 * 解析「粘贴文本 / 上传文档」里的题目。块之间用空行或新的编号分隔：
 *
 *   1. 题干            ← 1. / 1、/ (1) / 第1题 / 一、 都认
 *   A. 选项一 A、选项二
 *   【答案】B
 *   【解析】……
 */
export function parseTextBlocks(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    // 全角字母 Ａ→A，其他全角符号保持原样（中文题干里可能是正常用法）
    .replace(/[\uff21-\uff26\uff41-\uff46]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .split('\n');

  const blocks = [];
  let cur = [];
  const flush = () => {
    if (cur.some((l) => l.trim())) blocks.push(cur);
    cur = [];
  };

  for (const raw of lines) {
    const t = raw.trim();
    if (!t) {
      flush();
      continue;
    }
    // 遇到新编号，且当前块已经有实质内容（不只是选项/标签行）→ 分块
    if (RE.numbered.test(t)) {
      const hasContent = cur.some((l) => !RE.option.test(l) && !isLabelLine(l));
      if (hasContent) flush();
    }
    cur.push(t);
  }
  flush();

  const parsed = [];

  for (const block of blocks) {
    const q = {
      stem: '',
      options: [],
      answerText: '',
      explanation: '',
      errorTip: '',
      knowledgePoint: '',
      difficulty: '',
      tags: [],
      type: '',
    };
    const stemParts = [];

    for (let i = 0; i < block.length; i += 1) {
      const line = block[i];
      let m;

      // 解析要放在答案前面：「答案解析：」应归为解析而不是答案
      if ((m = line.match(RE.type))) {
        q.type = TYPE_NAME_MAP[m[1].trim()] || '';
        continue;
      }
      if ((m = line.match(RE.explanation)) && !/^答案\s*[：:]?\s*$/.test(line)) {
        q.explanation = m[1].trim();
        continue;
      }
      if ((m = line.match(RE.answer))) {
        q.answerText = m[1].trim();
        continue;
      }
      if ((m = line.match(RE.errorTip))) {
        q.errorTip = m[1].trim();
        continue;
      }
      if ((m = line.match(RE.knowledge))) {
        q.knowledgePoint = m[1].trim();
        continue;
      }
      if ((m = line.match(RE.difficulty))) {
        const d = m[1].trim();
        q.difficulty = DIFFICULTY_MAP[d] || d;
        continue;
      }
      if ((m = line.match(RE.tags))) {
        q.tags = m[1]
          .split(/[,，、\s]+/)
          .map((s) => s.trim())
          .filter(Boolean);
        continue;
      }
      if (RE.option.test(line)) {
        q.options.push(...splitOptionLine(line));
        continue;
      }
      stemParts.push(i === 0 ? stripNumbering(line) : line);
    }

    q.stem = stemParts.join(' ').replace(/\s{2,}/g, ' ').trim();

    // 章节标题（「一、单选题」这类）不是题目，直接丢掉
    if (isSectionHeading(q)) continue;

    const type = q.type || inferType({ options: q.options, answerText: q.answerText });
    let answer;
    if (type === 'single' || type === 'multiple') {
      const letters = parseAnswerLetters(q.answerText, q.options.length);
      if (letters.length) {
        answer = letters;
      } else {
        // 答案写成选项内容而不是字母
        const byText = matchOptionByText(q.answerText, q.options);
        answer = byText >= 0 ? [byText] : letters;
      }
    } else if (type === 'truefalse') {
      const bool = normalizeBoolean(q.answerText);
      // 认不出来就把原文交出去，让校验层给出「答案不合法」的具体提示
      answer = bool === null ? q.answerText : bool;
    } else {
      answer = q.answerText;
    }

    parsed.push({
      index: parsed.length + 1,
      type,
      stem: q.stem,
      options: q.options,
      answer,
      explanation: q.explanation,
      errorTip: q.errorTip,
      knowledgePoint: q.knowledgePoint,
      difficulty: q.difficulty || 'medium',
      tags: q.tags,
    });
  }

  return parsed;
}

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === 'object') {
    if (Array.isArray(payload.questions)) return payload.questions;
    if (Array.isArray(payload.items)) return payload.items;
    if (Array.isArray(payload.data)) return payload.data;
    if (payload.bank && Array.isArray(payload.bank.questions)) return payload.bank.questions;
  }
  return null;
}

/**
 * 统一导入入口：把 JSON 或文本转成「原始题目数组」并逐条试校验，返回预览结果。
 * 真正的写库由 repo.bulkInsertQuestions 完成，这里不落盘。
 */
export function parseImportPayload(format, payload) {
  let raws = [];
  let bankName = '';

  if (format === 'text') {
    raws = parseTextBlocks(payload);
    if (!raws.length) throw new AppError('IMPORT_EMPTY', '没有解析出任何题目，请检查文本格式。', 400);
  } else {
    let data = payload;
    if (typeof payload === 'string') {
      try {
        data = JSON.parse(payload);
      } catch (err) {
        throw new AppError('IMPORT_INVALID_JSON', `JSON 解析失败：${err.message}`, 400);
      }
    }
    const list = extractList(data);
    if (!list) throw new AppError('IMPORT_INVALID_JSON', 'JSON 里没有找到题目数组（支持 {questions:[...]} 或直接是数组）。', 400);
    if (!list.length) throw new AppError('IMPORT_EMPTY', '题目数组是空的。', 400);
    if (data?.bank?.name) bankName = String(data.bank.name).slice(0, 60);
    if (data?.name && !bankName) bankName = String(data.name).slice(0, 60);
    raws = list;
  }

  const preview = raws.map((raw, i) => {
    const res = validateQuestion(raw);
    return {
      index: i + 1,
      ok: res.ok,
      error: res.ok ? '' : res.error,
      type: res.ok ? res.question.type : String(raw?.type || ''),
      stem: String(raw?.stem || raw?.question || '').slice(0, 80),
    };
  });

  return {
    bankName,
    total: raws.length,
    valid: preview.filter((p) => p.ok).length,
    invalid: preview.filter((p) => !p.ok).length,
    preview: preview.slice(0, 30),
    raws,
  };
}

/** 导出为 CSV（Excel 可直接打开）。 */
export function toCsv(questions) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const answerText = (q) => {
    if (q.type === 'single' || q.type === 'multiple') {
      return q.answer.map((i) => 'ABCDEF'[i]).join('');
    }
    if (q.type === 'truefalse') return q.answer ? '正确' : '错误';
    if (q.type === 'fill') return q.answer.join(' / ');
    return q.answer;
  };

  const header = ['题型', '题干', 'A', 'B', 'C', 'D', '答案', '解析', '易错点', '知识点', '难度', '标签'];
  const rows = questions.map((q) => {
    const opts = q.options || [];
    return [
      q.type,
      q.stem,
      opts[0] || '',
      opts[1] || '',
      opts[2] || '',
      opts[3] || '',
      answerText(q),
      q.explanation || '',
      q.errorTip || '',
      q.knowledgePoint || '',
      q.difficulty || '',
      (q.tags || []).join(' '),
    ].map(esc).join(',');
  });

  return `\uFEFF${[header.join(','), ...rows].join('\r\n')}`;
}

/** 导出为 JSON（本应用可直接再导入）。 */
export function toJson(bank, questions) {
  return JSON.stringify(
    {
      bank: { name: bank.name, subject: bank.subject, description: bank.description },
      exportedAt: new Date().toISOString(),
      questions: questions.map((q) => ({
        type: q.type,
        stem: q.stem,
        options: q.options || [],
        answer: q.answer,
        optionNotes: q.optionNotes || [],
        keyPoints: q.keyPoints || [],
        explanation: q.explanation || '',
        errorTip: q.errorTip || '',
        knowledgePoint: q.knowledgePoint || '',
        difficulty: q.difficulty || 'medium',
        tags: q.tags || [],
      })),
    },
    null,
    2,
  );
}
