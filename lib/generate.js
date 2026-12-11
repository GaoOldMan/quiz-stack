import { AppError, chat, parseJsonLoose } from './ai.js';
import { buildRetryPrompt, buildSystemPrompt, buildUserPrompt, DIFFICULTY_META, TYPE_META } from './prompts.js';
import { normalizeQuiz } from './schema.js';

/** 把总题数按所选题型平均分配，余数从前往后补。 */
export function buildPlan(types, count) {
  const plan = {};
  const n = types.length;
  const base = Math.floor(count / n);
  let rest = count - base * n;
  for (const t of types) {
    plan[t] = base + (rest > 0 ? 1 : 0);
    if (rest > 0) rest -= 1;
  }
  return plan;
}

/**
 * 第一步：把请求变成要发给模型的 messages。
 * 拆出来是为了让「浏览器直连模型」的托管模式也能复用同一套提示词，
 * 不必在前后端各维护一份。
 */
export function prepareGeneration(cfg) {
  const plan = buildPlan(cfg.types, cfg.count);
  const payload = { ...cfg, plan };
  return {
    plan,
    messages: [
      { role: 'system', content: buildSystemPrompt() },
      { role: 'user', content: buildUserPrompt(payload) },
    ],
    temperature: 0.7,
    maxTokens: Math.min(8192, 900 + cfg.count * 620),
  };
}

function metaOf(cfg, plan, questions) {
  return {
    topic: cfg.topic,
    difficulty: cfg.difficulty,
    difficultyLabel: DIFFICULTY_META[cfg.difficulty].label,
    types: cfg.types,
    typeLabels: cfg.types.map((t) => TYPE_META[t].label),
    plan,
    requested: cfg.count,
    actual: questions.length,
  };
}

/**
 * 第二步：解析模型返回的文本。
 * 成功返回 { ok:true, quiz }；失败返回 { ok:false, error, retryMessages }，
 * retryMessages 已经拼好「把上一轮输出和纠错要求带上」的对话，可直接再发一次。
 */
export function interpretGeneration(cfg, plan, messages, content, finishReason) {
  let parsed;
  try {
    parsed = parseJsonLoose(content);
  } catch (err) {
    const error = new AppError('AI_BAD_OUTPUT', 'AI 返回的内容不是合法 JSON。', 502, {
      detail: String(err?.message || err),
    });
    if (finishReason === 'length') {
      error.message = 'AI 输出被长度限制截断（题目过多或解析过长），请减少题目数量后重试。';
    }
    return {
      ok: false,
      error,
      retryMessages: [
        ...messages,
        { role: 'assistant', content: String(content).slice(0, 1500) },
        { role: 'user', content: buildRetryPrompt(String(err?.message || err)) },
      ],
    };
  }

  const { title, questions, notice } = normalizeQuiz(parsed, cfg);
  if (questions.length) {
    return {
      ok: true,
      quiz: {
        title,
        questions,
        notice: notice || '',
        meta: metaOf(cfg, plan, questions),
      },
    };
  }

  return {
    ok: false,
    error: new AppError('EMPTY_RESULT', 'AI 没有产出可用的题目。', 502),
    retryMessages: [
      ...messages,
      { role: 'assistant', content: String(content).slice(0, 1500) },
      {
        role: 'user',
        content:
          '上面的题目全部未通过格式校验（缺少题干、选项不足、答案越界或题型不符）。请重新严格按照 schema 输出，确保每题都有合法答案。',
      },
    ],
  };
}

export async function generateQuiz(cfg, aiConfig) {
  const prepared = prepareGeneration(cfg);
  let { messages, temperature, maxTokens } = prepared;
  let lastError = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const { content, finishReason } = await chat(aiConfig, {
      messages,
      temperature,
      maxTokens,
      timeoutMs: 180_000,
    });

    const result = interpretGeneration(cfg, prepared.plan, messages, content, finishReason);
    if (result.ok) return result.quiz;

    lastError = result.error;
    messages = result.retryMessages;
    temperature = 0.3;
  }

  throw lastError || new AppError('EMPTY_RESULT', '未能生成题目，请调整主题或数量后重试。', 502);
}
