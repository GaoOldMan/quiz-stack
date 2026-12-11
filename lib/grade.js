import { AppError, chat, parseJsonLoose } from './ai.js';
import { buildGradingSystemPrompt, buildGradingUserPrompt, TYPE_META } from './prompts.js';
import { answerTextFor, OPTION_LETTERS } from './schema.js';

/** 全角转半角 + 去标点空白 + 小写，用于人工判分前的严格比较。 */
export function normalizeText(input) {
  return String(input ?? '')
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, ' ')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');
}

function optionDisplay(q, index) {
  if (typeof index !== 'number') return '';
  return `${OPTION_LETTERS[index]}. ${q.options[index] ?? ''}`;
}

function answeredText(q, value) {
  if (q.type === 'single') return optionDisplay(q, value);
  if (q.type === 'multiple') {
    if (!Array.isArray(value) || !value.length) return '';
    return value.map((i) => optionDisplay(q, i)).join('；');
  }
  if (q.type === 'truefalse') {
    if (typeof value !== 'boolean') return '';
    return value ? '正确' : '错误';
  }
  return String(value ?? '').trim();
}

function isAnswered(q, value) {
  if (q.type === 'single') return typeof value === 'number';
  if (q.type === 'multiple') return Array.isArray(value) && value.length > 0;
  if (q.type === 'truefalse') return typeof value === 'boolean';
  return typeof value === 'string' && value.trim().length > 0;
}

function gradeObjective(q, value) {
  if (q.type === 'single') {
    return typeof value === 'number' && value === q.answer[0] ? 1 : 0;
  }
  if (q.type === 'multiple') {
    if (!Array.isArray(value)) return 0;
    const picked = [...new Set(value)].sort((a, b) => a - b);
    return picked.length === q.answer.length && picked.every((v, i) => v === q.answer[i]) ? 1 : 0;
  }
  if (q.type === 'truefalse') {
    return value === q.answer ? 1 : 0;
  }
  return 0;
}

function noteOf(q, index) {
  const raw = q.optionNotes?.[index];
  if (!raw) return '';
  const cleaned = raw.replace(/^(错误|正确)[。．.，,：:、]\s*/, '').trim();
  return cleaned === '正确' ? '' : cleaned;
}

function objectiveErrorPoint(q, value) {
  const mine = answeredText(q, value);
  if (!mine) return '本题未作答。';
  const correct = answerTextFor(q);

  if (q.type === 'multiple' && Array.isArray(value)) {
    const picked = new Set(value);
    const missed = q.answer.filter((i) => !picked.has(i));
    const extra = [...picked].filter((i) => !q.answer.includes(i));
    const parts = [];
    if (missed.length) {
      parts.push(`漏选了「${missed.map((i) => optionDisplay(q, i)).join('、')}」`);
    }
    if (extra.length) {
      const reason = extra.map((i) => noteOf(q, i)).filter(Boolean).join(' ');
      parts.push(`多选了「${extra.map((i) => optionDisplay(q, i)).join('、')}」${reason ? `，${reason}` : ''}`);
    }
    if (parts.length) {
      return `你的选择是「${mine}」。${parts.join('；')}。多选题少选、多选均不得分，正确答案是「${correct}」。`;
    }
    return `你的选择是「${mine}」，正确答案是「${correct}」。`;
  }

  if (q.type === 'single' && q.optionNotes?.length) {
    const reason = noteOf(q, value);
    if (reason) {
      return `你选了「${mine}」。${reason} 正确答案是「${correct}」。`;
    }
  }
  return `你选了「${mine}」，正确答案是「${correct}」。`;
}

/** 贪心求 key 的字符在 user 中按序出现的最长覆盖率，用来判断要点是否被提到。 */
function subsequenceRatio(user, key) {
  if (!user || !key) return 0;
  let cursor = 0;
  let hit = 0;
  for (const ch of key) {
    const idx = user.indexOf(ch, cursor);
    if (idx >= 0) {
      hit += 1;
      cursor = idx + 1;
    }
  }
  return hit / [...key].length;
}

/** 返回采分点覆盖率与未覆盖的采分点，用于无 AI 时的兜底判定与错误点说明。 */
function matchKeyPoints(q, userText) {
  const points = (q.keyPoints?.length ? q.keyPoints : [q.answer]).filter(Boolean);
  const text = normalizeText(userText);
  if (!text || !points.length) return { coverage: 0, misses: points };

  let total = 0;
  let hit = 0;
  const misses = [];
  for (const p of points) {
    const key = normalizeText(p);
    if (!key) continue;
    total += 1;
    const matched = text.includes(key) || (key.length <= 4 && text.includes(key)) || subsequenceRatio(text, key) >= 0.6;
    if (matched) hit += 1;
    else misses.push(p);
  }
  return { coverage: total ? hit / total : 0, misses };
}


/** 阅卷提示词单独暴露，托管模式（浏览器直连模型）也要用同一套 */
export function prepareGrading(items) {
  return {
    messages: [
      { role: 'system', content: buildGradingSystemPrompt() },
      { role: 'user', content: buildGradingUserPrompt(items) },
    ],
    temperature: 0.1,
    maxTokens: 2048,
  };
}

/** 解析阅卷返回的 JSON，得到 id → 判定 的映射 */
export function parseGradingVerdicts(content) {
  const parsed = parseJsonLoose(content);
  const results = Array.isArray(parsed?.results) ? parsed.results : [];
  const map = new Map();
  for (const r of results) {
    if (!r || typeof r !== 'object') continue;
    const id = String(r.id ?? '');
    if (!id) continue;
    let ratio = Number(r.ratio);
    if (!Number.isFinite(ratio)) ratio = 0;
    ratio = ratio >= 0.75 ? 1 : ratio >= 0.25 ? 0.5 : 0;
    map.set(id, {
      ratio,
      errorPoint: String(r.errorPoint ?? '').trim(),
      comment: String(r.comment ?? '').trim(),
    });
  }
  if (!map.size) throw new AppError('AI_BAD_OUTPUT', '阅卷结果为空。', 502);
  return map;
}

async function aiGradeSubjective(items, cfg) {
  const { content } = await chat(cfg, prepareGrading(items));
  return parseGradingVerdicts(content);
}

/**
 * 批改整卷。
 * 客观题本地严格判定；填空/简答优先交给 AI，接口不可用时回落到要点覆盖率判定并标注。
 */
function buildItems(quiz, rawAnswers) {
  const answers = rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {};
  return quiz.questions.map((q) => {
    const value = answers[q.id];
    return {
      q,
      value,
      answered: isAnswered(q, value),
      userText: answeredText(q, value),
      // 填空先走严格比对，命中即满分，不必消耗 AI 调用
      exact:
        q.type === 'fill' && isAnswered(q, value)
          ? q.answer.some((a) => normalizeText(a) === normalizeText(value))
          : false,
    };
  });
}

/** 只有「填空未精确命中」和「已作答的简答」需要 AI 判 */
function needsAi(it) {
  if (it.q.type === 'single' || it.q.type === 'multiple' || it.q.type === 'truefalse') return false;
  if (it.q.type === 'fill') return it.answered && !it.exact;
  return it.answered; // short
}

/** 挑出需要 AI 判定的题 */
function pickPending(quiz, rawAnswers) {
  return buildItems(quiz, rawAnswers).filter(needsAi);
}

/** 托管模式下，服务端先把「需要 AI 判的题」列出来交给浏览器 */
export function pendingSubjectiveItems(quiz, rawAnswers) {
  return pickPending(quiz, rawAnswers).map((it) => ({
    id: it.q.id,
    type: it.q.type,
    stem: it.q.stem,
    answerText: answerTextFor(it.q),
    keyPoints: it.q.keyPoints || [],
    userText: it.userText,
  }));
}

export async function gradeQuiz(quiz, rawAnswers, aiConfig, presetVerdicts = null) {
  const answers = rawAnswers && typeof rawAnswers === 'object' ? rawAnswers : {};
  const n = quiz.questions.length;
  const weight = n > 0 ? 100 / n : 0;

  const items = buildItems(quiz, answers);
  const pending = items.filter(needsAi);

  let aiVerdicts = new Map();
  let gradingMode = 'local';
  let gradingNotice = '';

  if (pending.length) {
    if (presetVerdicts && presetVerdicts.size) {
      // 托管模式：判定由浏览器那侧跑完模型后解析出来，这里直接用
      aiVerdicts = presetVerdicts;
      gradingMode = 'ai';
    } else if (aiConfig?.apiKey) {
      try {
        aiVerdicts = await aiGradeSubjective(
          pending.map((it) => ({
            id: it.q.id,
            type: it.q.type,
            stem: it.q.stem,
            answerText: answerTextFor(it.q),
            keyPoints: it.q.keyPoints || [],
            userText: it.userText,
          })),
          aiConfig,
        );
        gradingMode = 'ai';
      } catch (err) {
        gradingMode = 'fallback';
        gradingNotice =
          '主观题 AI 阅卷暂时不可用，已改用采分点关键词匹配，分数仅供参考（客观题判定不受影响）。';
        console.warn('[grade] AI 阅卷失败，回落关键词判定：', err?.message);
      }
    } else {
      gradingMode = 'fallback';
      gradingNotice = '未配置 AI 接口，主观题按采分点关键词匹配给分，仅供参考（客观题判定不受影响）。';
    }
  }

  let scoreRaw = 0;
  const graded = items.map((it) => {
    const { q, value, answered, userText } = it;
    const isObjective = ['single', 'multiple', 'truefalse'].includes(q.type);
    let ratio = 0;
    let errorPoint = '';
    let comment = '';

    if (isObjective) {
      ratio = gradeObjective(q, value);
      if (!ratio) errorPoint = objectiveErrorPoint(q, value);
    } else if (!answered) {
      ratio = 0;
    } else if (q.type === 'fill' && it.exact) {
      ratio = 1;
    } else {
      const verdict = aiVerdicts.get(q.id);
      if (verdict) {
        ratio = verdict.ratio;
        errorPoint = verdict.ratio === 1 ? '' : verdict.errorPoint || '要点覆盖不完整。';
        comment = verdict.comment;
      } else {
        const { coverage, misses } = matchKeyPoints(q, userText);
        ratio = coverage >= 0.75 ? 1 : coverage >= 0.4 ? 0.5 : 0;
        if (ratio === 1) {
          errorPoint = '';
        } else if (q.type === 'fill') {
          errorPoint = `你填写「${userText}」，标准答案为「${q.answer[0]}」。形近字、多字少字都会被判为错误。`;
        } else {
          const shown = misses.slice(0, 4).map((m) => (m.length > 18 ? `${m.slice(0, 18)}…` : m));
          errorPoint = shown.length
            ? `你的作答缺少这些采分点：${shown.join('、')}。`
            : '要点覆盖不完整，表述过于简略。';
        }
      }
    }

    const earned = Math.round(weight * ratio * 10) / 10;
    scoreRaw += weight * ratio;

    const verdictLabel = !answered
      ? 'unanswered'
      : ratio >= 1
        ? 'correct'
        : ratio > 0
          ? 'partial'
          : 'wrong';

    return {
      id: q.id,
      index: q.index,
      type: q.type,
      typeLabel: TYPE_META[q.type].label,
      stem: q.stem,
      options: q.options || [],
      answered,
      userText: userText || '未作答',
      correctText: answerTextFor(q),
      verdict: verdictLabel,
      ratio,
      earned,
      weight: Math.round(weight * 10) / 10,
      errorPoint: answered ? errorPoint : '本题未作答。',
      errorTip: q.errorTip || '',
      comment,
      explanation: q.explanation,
      knowledgePoint: q.knowledgePoint || '',
    };
  });

  const score = Math.round(scoreRaw * 10) / 10;
  const correctCount = graded.filter((g) => g.verdict === 'correct').length;
  const partialCount = graded.filter((g) => g.verdict === 'partial').length;
  const wrongCount = graded.filter((g) => g.verdict === 'wrong').length;
  const unanswered = graded.filter((g) => !g.answered).length;

  const byTypeMap = new Map();
  for (const g of graded) {
    const row = byTypeMap.get(g.type) || { type: g.type, label: g.typeLabel, total: 0, correct: 0 };
    row.total += 1;
    if (g.verdict === 'correct') row.correct += 1;
    byTypeMap.set(g.type, row);
  }

  return {
    score,
    fullScore: 100,
    percent: Math.round(score),
    correctCount,
    partialCount,
    wrongCount,
    unanswered,
    total: n,
    graded,
    byType: [...byTypeMap.values()],
    gradingMode,
    gradingNotice,
  };
}
