import { randomBytes } from 'node:crypto';
import { db, persist, dbMeta } from './db.js';
import { AppError } from './errors.js';
import { PROVIDERS, envConfig } from './env.js';
import { resolveConfig } from './ai.js';
import { validateQuestion, adminQuestion } from './schema.js';
import { TYPE_META, TYPE_KEYS } from './prompts.js';

const now = () => Date.now();
const uid = (prefix) => `${prefix}_${randomBytes(4).toString('hex')}`;
const str = (v, max) => String(v ?? '').trim().slice(0, max);

const DIFFICULTIES = ['easy', 'medium', 'hard'];

/* --------------------------------- 题库 --------------------------------- */

/** 按 bankId 分组，避免每个题库都全表扫一遍（原来是 O(题库数 × 题数)） */
function indexByBank(data) {
  const questions = new Map();
  const attempts = new Map();
  for (const q of data.questions) {
    const list = questions.get(q.bankId);
    if (list) list.push(q);
    else questions.set(q.bankId, [q]);
  }
  for (const a of data.attempts) {
    const list = attempts.get(a.bankId);
    if (list) list.push(a);
    else attempts.set(a.bankId, [a]);
  }
  return { questions, attempts };
}

function bankView(bank, index) {
  const questions = index ? index.questions.get(bank.id) || [] : db().questions.filter((q) => q.bankId === bank.id);
  const attempts = index ? index.attempts.get(bank.id) || [] : db().attempts.filter((a) => a.bankId === bank.id);
  const byType = {};
  for (const q of questions) byType[q.type] = (byType[q.type] || 0) + 1;
  return {
    ...bank,
    questionCount: questions.length,
    byType,
    attemptCount: attempts.length,
    lastScore: attempts.length ? attempts[attempts.length - 1].percent : null,
  };
}

export function listBanks() {
  const data = db();
  const index = indexByBank(data);
  return data.banks
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map((bank) => bankView(bank, index));
}

export function getBank(id) {
  const bank = db().banks.find((b) => b.id === id);
  if (!bank) throw new AppError('BANK_NOT_FOUND', '题库不存在或已被删除。', 404);
  return bank;
}

export function createBank(input = {}) {
  const name = str(input.name, 60);
  if (name.length < 2) throw new AppError('VALIDATION_ERROR', '题库名称至少需要 2 个字。', 400, { fields: { name: '题库名称至少需要 2 个字。' } });

  const bank = {
    id: uid('bank'),
    name,
    subject: str(input.subject, 30),
    description: str(input.description, 300),
    createdAt: now(),
    updatedAt: now(),
  };
  db().banks.push(bank);
  persist();
  return bankView(bank);
}

export function updateBank(id, input = {}) {
  const bank = getBank(id);
  if (input.name !== undefined) {
    const name = str(input.name, 60);
    if (name.length < 2) throw new AppError('VALIDATION_ERROR', '题库名称至少需要 2 个字。', 400, { fields: { name: '题库名称至少需要 2 个字。' } });
    bank.name = name;
  }
  if (input.subject !== undefined) bank.subject = str(input.subject, 30);
  if (input.description !== undefined) bank.description = str(input.description, 300);
  bank.updatedAt = now();
  persist();
  return bankView(bank);
}

export function deleteBank(id) {
  const bank = getBank(id);
  const data = db();
  const removed = data.questions.filter((q) => q.bankId === id).length;
  data.questions = data.questions.filter((q) => q.bankId !== id);
  data.banks = data.banks.filter((b) => b.id !== id);
  data.attempts = data.attempts.filter((a) => a.bankId !== id);
  persist();
  return { id: bank.id, removedQuestions: removed };
}

/* --------------------------------- 题目 --------------------------------- */

const matchText = (q, kw) => {
  if (!kw) return true;
  const hay = `${q.stem} ${q.knowledgePoint || ''} ${(q.tags || []).join(' ')}`.toLowerCase();
  return hay.includes(kw.toLowerCase());
};

export function listQuestions(bankId, { q = '', type = '', difficulty = '', page = 1, size = 20 } = {}) {
  getBank(bankId);
  let items = db().questions.filter((item) => item.bankId === bankId);
  if (type && TYPE_KEYS.includes(type)) items = items.filter((item) => item.type === type);
  if (difficulty && DIFFICULTIES.includes(difficulty)) items = items.filter((item) => item.difficulty === difficulty);
  if (q) items = items.filter((item) => matchText(item, q));

  items = items.slice().sort((a, b) => b.updatedAt - a.updatedAt);
  const total = items.length;
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(size) || 20));
  const slice = items.slice((pageNum - 1) * pageSize, pageNum * pageSize);

  return {
    items: slice.map(adminQuestion),
    total,
    page: pageNum,
    size: pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

function composeQuestion(bankId, input, existing = null) {
  const res = validateQuestion(input);
  if (!res.ok) {
    throw new AppError('VALIDATION_ERROR', res.error, 400, { fields: { question: res.error } });
  }
  const difficulty = DIFFICULTIES.includes(input.difficulty) ? input.difficulty : existing?.difficulty || 'medium';
  const tags = Array.isArray(input.tags)
    ? [...new Set(input.tags.map((t) => str(t, 20)).filter(Boolean))].slice(0, 8)
    : existing?.tags || [];

  return {
    ...res.question,
    bankId,
    difficulty,
    tags,
    updatedAt: now(),
  };
}

export function createQuestion(bankId, input = {}) {
  const bank = getBank(bankId);
  const base = composeQuestion(bankId, input);
  const question = {
    id: uid('q'),
    ...base,
    createdAt: now(),
    stats: { attempts: 0, correct: 0 },
  };
  db().questions.push(question);
  bank.updatedAt = now();
  persist();
  return adminQuestion(question);
}

export function getQuestion(id) {
  const question = db().questions.find((q) => q.id === id);
  if (!question) throw new AppError('QUESTION_NOT_FOUND', '题目不存在或已被删除。', 404);
  return question;
}

export function updateQuestion(id, input = {}) {
  const question = getQuestion(id);
  const bank = getBank(question.bankId);
  const next = composeQuestion(question.bankId, { ...adminQuestion(question), ...input });
  Object.assign(question, next);
  bank.updatedAt = now();
  persist();
  return adminQuestion(question);
}

export function deleteQuestion(id) {
  const question = getQuestion(id);
  const data = db();
  data.questions = data.questions.filter((q) => q.id !== id);
  const bank = data.banks.find((b) => b.id === question.bankId);
  if (bank) bank.updatedAt = now();
  persist();
  return { id, bankId: question.bankId };
}

/** 批量写入（导入用）。逐条校验，返回成功数与失败明细，不因单条错误中断整批。 */
export function bulkInsertQuestions(bankId, raws = []) {
  const bank = getBank(bankId);
  const skipped = [];
  const created = [];

  raws.forEach((raw, index) => {
    const res = validateQuestion(raw);
    if (!res.ok) {
      skipped.push({ index: index + 1, reason: res.error, stem: str(raw?.stem, 40) });
      return;
    }
    const question = {
      id: uid('q'),
      ...res.question,
      bankId,
      difficulty: DIFFICULTIES.includes(raw?.difficulty) ? raw.difficulty : 'medium',
      tags: Array.isArray(raw?.tags) ? raw.tags.map((t) => str(t, 20)).filter(Boolean).slice(0, 8) : [],
      createdAt: now(),
      updatedAt: now(),
      stats: { attempts: 0, correct: 0 },
    };
    db().questions.push(question);
    created.push(question.id);
  });

  bank.updatedAt = now();
  persist();
  return { inserted: created.length, ids: created, skipped, total: raws.length };
}

/** 练习抽题：按数量随机抽样；不足时全取。返回含答案的对象，仅供服务端会话使用。 */
export function pickQuestions(bankId, count, { shuffle = true, onlyIds = null } = {}) {
  getBank(bankId);
  let pool = db().questions.filter((q) => q.bankId === bankId);
  if (onlyIds?.length) pool = pool.filter((q) => onlyIds.includes(q.id));
  if (!pool.length) throw new AppError('EMPTY_BANK', '这个题库还没有题目，先添加或导入一些吧。', 400);

  const list = pool.slice();
  if (shuffle) {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  }
  const picked = list.slice(0, Math.min(count || list.length, list.length));
  return picked.map((q, i) => ({ ...q, id: q.id, index: i + 1 }));
}

export function bumpStats(questionResults = []) {
  for (const r of questionResults) {
    const question = db().questions.find((q) => q.id === r.id);
    if (!question) continue;
    question.stats ||= { attempts: 0, correct: 0 };
    question.stats.attempts += 1;
    if (r.verdict === 'correct') question.stats.correct += 1;
  }
  persist();
}

/* --------------------------------- 模型 --------------------------------- */

const maskKey = (key) => {
  if (!key) return { hasKey: false, keyHint: '' };
  const tail = key.slice(-4);
  return { hasKey: true, keyHint: `••••${tail}` };
};

export function providerView(p) {
  const preset = PROVIDERS[p.preset] || {};
  const { hasKey, keyHint } = maskKey(p.apiKey);
  return {
    id: p.id,
    name: p.name,
    kind: p.kind || 'cloud',
    preset: p.preset || 'custom',
    baseUrl: p.baseUrl,
    model: p.model,
    temperature: p.temperature ?? 0.7,
    maxTokens: p.maxTokens ?? 4096,
    hasKey,
    keyHint,
    keyOptional: preset.keyOptional === true,
    ready: Boolean(p.baseUrl && p.model && (hasKey || preset.keyOptional)),
    lastTest: p.lastTest || null,
    active: db().config.activeProviderId === p.id,
  };
}

export function listProviders() {
  return db().providers.slice().map(providerView);
}

export function getProvider(id) {
  const p = db().providers.find((x) => x.id === id);
  if (!p) throw new AppError('PROVIDER_NOT_FOUND', '模型配置不存在。', 404);
  return p;
}

function composeProvider(input, existing = null) {
  const name = str(input.name ?? existing?.name, 40);
  if (!name) throw new AppError('VALIDATION_ERROR', '请填写模型配置名称。', 400, { fields: { name: '请填写配置名称。' } });

  const preset = str(input.preset ?? existing?.preset ?? 'custom', 30);
  const known = PROVIDERS[preset] || PROVIDERS.custom;
  const baseUrl = str(input.baseUrl ?? existing?.baseUrl ?? known.baseUrl, 300).replace(/\/+$/, '');
  const model = str(input.model ?? existing?.model ?? known.model, 120);

  if (!baseUrl) throw new AppError('VALIDATION_ERROR', '请填写 Base URL。', 400, { fields: { baseUrl: '请填写 Base URL。' } });
  if (!/^https?:\/\//i.test(baseUrl)) {
    throw new AppError('VALIDATION_ERROR', 'Base URL 需以 http:// 或 https:// 开头。', 400, { fields: { baseUrl: '需以 http:// 或 https:// 开头。' } });
  }
  if (!model) throw new AppError('VALIDATION_ERROR', '请填写模型名称。', 400, { fields: { model: '请填写模型名称。' } });

  let apiKey = existing?.apiKey || '';
  if (input.clearKey === true) apiKey = '';
  else if (typeof input.apiKey === 'string' && input.apiKey.trim()) apiKey = input.apiKey.trim();

  if (!apiKey && !known.keyOptional) {
    throw new AppError('VALIDATION_ERROR', '这个模型需要 API Key。', 400, { fields: { apiKey: '请填写 API Key；本地模型可留空。' } });
  }

  const temperature = Number(input.temperature ?? existing?.temperature ?? 0.7);
  const maxTokens = Number(input.maxTokens ?? existing?.maxTokens ?? 4096);

  return {
    name,
    kind: known.keyOptional ? 'local' : preset === 'custom' ? 'custom' : 'cloud',
    preset,
    baseUrl,
    model,
    apiKey,
    temperature: Number.isFinite(temperature) ? Math.min(2, Math.max(0, temperature)) : 0.7,
    maxTokens: Number.isFinite(maxTokens) ? Math.min(16000, Math.max(256, Math.trunc(maxTokens))) : 4096,
  };
}

export function createProvider(input = {}) {
  const data = db();
  const provider = {
    id: uid('prov'),
    ...composeProvider(input),
    createdAt: now(),
    updatedAt: now(),
    lastTest: null,
  };
  data.providers.push(provider);
  if (!data.config.activeProviderId) data.config.activeProviderId = provider.id;
  persist();
  return providerView(provider);
}

export function updateProvider(id, input = {}) {
  const provider = getProvider(id);
  Object.assign(provider, composeProvider(input, provider), { updatedAt: now() });
  persist();
  return providerView(provider);
}

export function deleteProvider(id) {
  const provider = getProvider(id);
  const data = db();
  data.providers = data.providers.filter((p) => p.id !== id);
  if (data.config.activeProviderId === id) {
    data.config.activeProviderId = data.providers[0]?.id || null;
  }
  persist();
  return { id, activeProviderId: data.config.activeProviderId };
}

export function activateProvider(id) {
  const provider = getProvider(id);
  db().config.activeProviderId = provider.id;
  persist();
  return providerView(provider);
}

export function recordProviderTest(id, result) {
  const provider = getProvider(id);
  provider.lastTest = { at: now(), ...result };
  persist();
  return provider.lastTest;
}

/**
 * 可选：如果 .env 里配置了 AI_* ，首次启动时预置一条模型配置并设为当前。
 * 这样「页面配置」和「服务端配置」两条路都能用；已有带 Key 的配置时不覆盖。
 */
export function seedProviderFromEnv() {
  const cfg = envConfig();
  if (!cfg.apiKey || !cfg.baseUrl || !cfg.model) return null;
  const data = db();
  if (data.providers.some((p) => p.apiKey)) return null;

  const preset = PROVIDERS[cfg.provider] ? cfg.provider : 'custom';
  const provider = createProvider({
    name: `${PROVIDERS[preset]?.label || cfg.provider}（.env）`,
    preset,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    apiKey: cfg.apiKey,
  });
  activateProvider(provider.id);
  return provider;
}

/** 练习 / AI 调用统一从这里取连接配置；没有可用模型时给出明确可执行的错误。 */
export function activeProviderConfig({ required = true } = {}) {
  const data = db();
  const id = data.config.activeProviderId;
  const provider = id ? data.providers.find((p) => p.id === id) : null;

  if (!provider) {
    if (!required) return null;
    throw new AppError('AI_NOT_CONFIGURED', '还没有选择要使用的模型。', 400, {
      hint: '到「设置 · 模型」里添加一个模型（本地 Ollama 无需 Key），并点「设为当前」。',
    });
  }

  const preset = PROVIDERS[provider.preset] || {};
  if (!provider.apiKey && !preset.keyOptional) {
    throw new AppError('AI_NOT_CONFIGURED', `「${provider.name}」还没有填写 API Key。`, 400, {
      hint: '到「设置 · 模型」里编辑这条配置，补上 Key 后再试。',
    });
  }

  return {
    ...resolveConfig({
      provider: provider.preset || 'custom',
      baseUrl: provider.baseUrl,
      model: provider.model,
      apiKey: provider.apiKey,
    }),
    temperature: provider.temperature,
    maxTokens: provider.maxTokens,
    providerName: provider.name,
    providerId: provider.id,
  };
}

/* --------------------------------- 统计 --------------------------------- */

export function recordAttempt(attempt) {
  const data = db();
  const row = {
    id: uid('att'),
    bankId: attempt.bankId || null,
    title: str(attempt.title, 80),
    score: Number(attempt.score) || 0,
    percent: Number(attempt.percent) || 0,
    total: Number(attempt.total) || 0,
    correct: Number(attempt.correct) || 0,
    durationSec: Number(attempt.durationSec) || 0,
    at: now(),
  };
  data.attempts.push(row);
  if (data.attempts.length > 200) data.attempts = data.attempts.slice(-200);
  persist();
  return row;
}

export function listAttempts(limit = 8) {
  return db().attempts.slice().sort((a, b) => b.at - a.at).slice(0, limit);
}

/* ------------------------------ 错题本 ------------------------------ */

/**
 * 批改后归集：答错 / 部分正确 / 未作答的题进入错题本；
 * 同一道题重练时答对了就移出。
 */
export function recordGradedOutcomes(graded = []) {
  const data = db();
  let changed = false;
  for (const g of graded || []) {
    if (!g?.id) continue;
    const bad = g.verdict === 'wrong' || g.verdict === 'partial' || g.verdict === 'unanswered';
    const entry = data.wrongBook.find((e) => e.questionId === g.id);

    if (!bad) {
      if (entry) {
        data.wrongBook = data.wrongBook.filter((e) => e.questionId !== g.id);
        changed = true;
      }
      continue;
    }

    const q = data.questions.find((x) => x.id === g.id);
    if (!q) continue; // 题目已被删除，无从归集

    if (entry) {
      entry.count += 1;
      entry.lastAt = now();
      entry.lastVerdict = g.verdict;
    } else {
      data.wrongBook.push({
        questionId: g.id,
        bankId: q.bankId || null,
        count: 1,
        firstAt: now(),
        lastAt: now(),
        lastVerdict: g.verdict,
      });
    }
    changed = true;
  }
  if (changed) persist();
}

/** 错题本列表 + 按知识点的薄弱统计 */
export function listWrongBook() {
  const data = db();
  const items = [];
  const byKnowledge = {};
  for (const e of data.wrongBook) {
    const q = data.questions.find((x) => x.id === e.questionId);
    if (!q) continue; // 题目已删除的条目直接跳过（下次写库时清理）
    items.push({
      questionId: e.questionId,
      bankId: e.bankId,
      count: e.count,
      lastAt: e.lastAt,
      lastVerdict: e.lastVerdict,
      stem: q.stem,
      type: q.type,
      knowledgePoint: q.knowledgePoint || '',
    });
    const k = q.knowledgePoint || '';
    if (k) byKnowledge[k] = (byKnowledge[k] || 0) + 1;
  }
  items.sort((a, b) => b.lastAt - a.lastAt);
  const knowledgeStats = Object.entries(byKnowledge)
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count);
  return { total: items.length, items, byKnowledge: knowledgeStats };
}

/** 从错题本抽题：错得多的、最近错的优先 */
export function pickWrongQuestions(count, { shuffle = true } = {}) {
  const data = db();
  const entries = [...data.wrongBook].sort((a, b) => b.count - a.count || b.lastAt - a.lastAt);
  const pool = entries.map((e) => data.questions.find((q) => q.id === e.questionId)).filter(Boolean);
  if (!pool.length) throw new AppError('WRONG_BOOK_EMPTY', '错题本还没有题目，先做几套练习吧。', 400);

  const list = pool.slice();
  if (shuffle) {
    for (let i = list.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
  }
  return list.slice(0, Math.min(count || list.length, list.length)).map((q, i) => ({ ...q, index: i + 1 }));
}

export function overview() {
  const data = db();
  const byType = {};
  for (const t of TYPE_KEYS) byType[t] = { type: t, label: TYPE_META[t].label, total: 0 };
  for (const q of data.questions) {
    if (!byType[q.type]) byType[q.type] = { type: q.type, label: q.type, total: 0 };
    byType[q.type].total += 1;
  }
  const attempts = data.attempts;
  const avg = attempts.length
    ? Math.round(attempts.reduce((s, a) => s + a.percent, 0) / attempts.length)
    : null;

  return {
    bankCount: data.banks.length,
    questionCount: data.questions.length,
    attemptCount: attempts.length,
    avgPercent: avg,
    byType: Object.values(byType).filter((t) => t.total > 0),
    activeProviderId: data.config.activeProviderId,
    db: dbMeta(),
  };
}

export function getConfig() {
  return { ...db().config };
}

export function updateConfig(patch = {}) {
  const config = db().config;
  if (patch.defaultCount !== undefined) {
    const n = Number(patch.defaultCount);
    if (Number.isInteger(n) && n >= 1 && n <= 50) config.defaultCount = n;
  }
  if (patch.defaultDifficulty !== undefined && DIFFICULTIES.includes(patch.defaultDifficulty)) {
    config.defaultDifficulty = patch.defaultDifficulty;
  }
  persist();
  return { ...config };
}
