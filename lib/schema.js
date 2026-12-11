import { TYPE_KEYS } from './prompts.js';

const clean = (v, max) =>
  String(v ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

const OPTION_LETTERS = 'ABCDEF';

function toIndex(value, optionsLength) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const n = Math.trunc(value);
    return n >= 0 && n < optionsLength ? n : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim().toUpperCase();
    if (/^[A-F]$/.test(trimmed)) {
      const idx = OPTION_LETTERS.indexOf(trimmed);
      return idx < optionsLength ? idx : null;
    }
    if (/^\d+$/.test(trimmed)) {
      const n = Number(trimmed);
      if (n >= 0 && n < optionsLength) return n;
      if (n >= 1 && n <= optionsLength) return n - 1; // 1 基写法
    }
  }
  return null;
}

function toBooleanAnswer(value) {
  if (typeof value === 'boolean') return value;
  const s = clean(value, 12).toLowerCase();
  if (['true', 't', '对', '正确', '是', '√', '1', 'yes'].includes(s)) return true;
  if (['false', 'f', '错', '错误', '否', '×', '0', 'no'].includes(s)) return false;
  return null;
}

function normalizeOptions(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((o) => (typeof o === 'string' ? o : o?.text ?? o?.label ?? ''))
    .map((o) => clean(o, 220))
    .filter(Boolean);
}

/**
 * 校验并规范化单道题目。返回 { ok:true, question } 或 { ok:false, error }。
 * 模型输出清洗、手工录入、批量导入三条链路共用，保证产出同一种结构。
 */
export function validateQuestion(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: '题目内容不是对象。' };

  const type = clean(raw.type, 20).toLowerCase();
  if (!TYPE_KEYS.includes(type)) {
    return { ok: false, error: `题型「${type || '空'}」不受支持。` };
  }

  const stem = clean(raw.stem ?? raw.question ?? raw.title, 900);
  if (stem.length < 4) return { ok: false, error: '题干至少需要 4 个字。' };

  const base = {
    type,
    stem,
    explanation: clean(raw.explanation ?? raw.analysis, 400),
    errorTip: clean(raw.errorTip ?? raw.error_point, 160),
    knowledgePoint: clean(raw.knowledgePoint ?? raw.knowledge_point, 40),
  };

  if (type === 'single' || type === 'multiple') {
    const options = normalizeOptions(raw.options ?? raw.choices);
    if (options.length < 2) return { ok: false, error: '选择题至少需要 2 个选项。' };

    let answers = Array.isArray(raw.answer) ? raw.answer : [raw.answer];
    answers = answers.map((a) => toIndex(a, options.length)).filter((a) => a !== null);
    answers = [...new Set(answers)].sort((a, b) => a - b);

    if (type === 'single') {
      if (answers.length !== 1) return { ok: false, error: '单选题必须且只能有 1 个正确答案。' };
    } else {
      if (answers.length < 1) return { ok: false, error: '多选题至少需要 1 个正确答案。' };
      if (answers.length >= options.length) return { ok: false, error: '多选题不能把所有选项都设为正确答案。' };
    }

    const notesRaw = Array.isArray(raw.optionNotes) ? raw.optionNotes : [];
    const optionNotes = options.map((_, i) => clean(notesRaw[i], 160));
    return { ok: true, question: { ...base, options, answer: answers, optionNotes } };
  }

  if (type === 'truefalse') {
    const answer = toBooleanAnswer(raw.answer);
    if (answer === null) return { ok: false, error: '判断题的答案必须是「正确」或「错误」。' };
    return { ok: true, question: { ...base, options: ['正确', '错误'], answer } };
  }

  if (type === 'fill') {
    const rawAnswer = Array.isArray(raw.answer) ? raw.answer : [raw.answer];
    const accepted = [...new Set(rawAnswer.map((a) => clean(a, 80)).filter(Boolean))];
    if (!accepted.length) return { ok: false, error: '填空题需要至少 1 个可接受答案。' };
    return { ok: true, question: { ...base, answer: accepted, keyPoints: accepted.slice(0, 4) } };
  }

  const reference = clean(raw.answer ?? raw.reference, 900);
  const keyPoints = (Array.isArray(raw.keyPoints) ? raw.keyPoints : [])
    .map((k) => clean(k, 80))
    .filter(Boolean)
    .slice(0, 6);
  if (!reference && !keyPoints.length) {
    return { ok: false, error: '简答题需要参考答案或至少 1 个采分点。' };
  }
  return {
    ok: true,
    question: { ...base, answer: reference || keyPoints.join('；'), keyPoints },
  };
}

function buildQuestion(raw, index) {
  const res = validateQuestion(raw);
  if (!res.ok) return null;
  return { id: `q${index + 1}`, index: index + 1, ...res.question };
}

const dedupeKey = (stem) => stem.replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();

/**
 * 校验并清洗模型输出。无法修复的题目直接丢弃；全部丢弃时 questions 为空数组（前端走空结果分支）。
 */
export function normalizeQuiz(raw, cfg) {
  if (!raw || typeof raw !== 'object') return { title: '', questions: [] };

  const list = Array.isArray(raw.questions)
    ? raw.questions
    : Array.isArray(raw.items)
      ? raw.items
      : Array.isArray(raw)
        ? raw
        : [];

  const questions = [];
  const seen = new Set();

  for (const item of list) {
    if (questions.length >= cfg.count) break;
    const q = buildQuestion(item, questions.length);
    if (!q) continue;
    const key = dedupeKey(q.stem);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    questions.push(q);
  }

  questions.forEach((q, i) => {
    q.id = `q${i + 1}`;
    q.index = i + 1;
  });

  const title = clean(raw.title, 60) || `${cfg.topic} · 自测卷`;

  let notice = '';
  if (questions.length && questions.length < cfg.count) {
    notice = `模型只返回了 ${questions.length} 道可用题目（计划 ${cfg.count} 道），已按实际数量出卷。`;
  }

  return { title, questions, notice };
}

/** 练习接口用的题目视图：剥离答案与判分依据。 */
export function publicQuestion(q) {
  return {
    id: q.id,
    index: q.index,
    type: q.type,
    stem: q.stem,
    options: q.options || [],
  };
}

/** 管理端视图：含答案（编辑需要），不含任何凭据。练习链路永远不要用它。 */
export function adminQuestion(q) {
  return {
    id: q.id,
    bankId: q.bankId,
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
    stats: q.stats || { attempts: 0, correct: 0 },
    createdAt: q.createdAt || 0,
    updatedAt: q.updatedAt || 0,
  };
}

export function answerTextFor(q) {
  if (q.type === 'single' || q.type === 'multiple') {
    return q.answer.map((i) => `${OPTION_LETTERS[i]}. ${q.options[i]}`).join('；');
  }
  if (q.type === 'truefalse') return q.answer ? '正确' : '错误';
  if (q.type === 'fill') return q.answer.join(' / ');
  return q.answer;
}

export { OPTION_LETTERS };
