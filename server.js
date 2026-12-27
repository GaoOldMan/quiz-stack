import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadEnv, PROVIDERS } from './lib/env.js';
import { AppError, chat, resolveConfig, missingConfigReason } from './lib/ai.js';
import { DIFFICULTY_META, TYPE_KEYS, TYPE_META } from './lib/prompts.js';
import { publicQuestion } from './lib/schema.js';
import { generateQuiz } from './lib/generate.js';
import { gradeQuiz, parseGradingVerdicts, pendingSubjectiveItems } from './lib/grade.js';
import { initDb, flushDb, dbMeta, startBackups, DATA_DIR } from './lib/db.js';
import { acceptModelText, createGradingJob, createJob, preparePayload, takeGradingJob } from './lib/hosted.js';
import { parseImportPayload, parseTextBlocks, toCsv, toJson } from './lib/importers.js';
import { extractTextFromFile, extOf, MAX_FILE_BYTES } from './lib/docx.js';
import { createSession, getSession, markSubmitted, flushSessions } from './lib/sessions.js';
import {
  accessRequired,
  clearCookieHeader,
  clearPasscode,
  cookieHeader,
  expectedToken,
  isLoopback,
  readToken,
  setPasscode,
  verifyPasscode,
} from './lib/access.js';
import * as repo from './lib/repo.js';
import { ensurePwaIcons } from './lib/icons.js';

import {
  createRouter,
  readBody,
  sendError,
  sendJson,
  serveStatic,
  sendText,
} from './lib/http.js';

loadEnv();
initDb();
repo.seedProviderFromEnv();
startBackups();

const root = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(root, 'public');
const PORT = Number(process.env.PORT || 4173);

// public/icon-*.png 不入库：启动时若缺失，自动从 assets/*.b64 还原。
// 否则忘了跑 `npm run icons` 时 manifest 图标 404 → sw.js 的 cache.addAll 整体失败 → 离线缓存失效。
ensurePwaIcons(root);


/* -------------------------------- 路由表 -------------------------------- */

const router = createRouter();
const route = router.route;

/* -------------------------------- 题库 --------------------------------- */

route('GET', '/api/bootstrap', async (req, res) => {
  sendJson(res, 200, {
    overview: repo.overview(),
    banks: repo.listBanks(),
    providers: repo.listProviders(),
    attempts: repo.listAttempts(6),
    wrongbook: (() => {
      const wb = repo.listWrongBook();
      return { total: wb.total, byKnowledge: wb.byKnowledge };
    })(),
    config: repo.getConfig(),
    presets: PROVIDERS,
    types: TYPE_KEYS.map((k) => ({ key: k, ...TYPE_META[k] })),
    difficulties: Object.entries(DIFFICULTY_META).map(([k, v]) => ({ key: k, ...v })),
    env: { db: dbMeta() },
  });
});

route('GET', '/api/banks', async (req, res) => {
  sendJson(res, 200, { banks: repo.listBanks() });
});

route('POST', '/api/banks', async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 201, { bank: repo.createBank(body) });
});

route('GET', '/api/banks/:id', async (req, res, params) => {
  sendJson(res, 200, { bank: repo.getBank(params.id) });
});

route('PATCH', '/api/banks/:id', async (req, res, params) => {
  const body = await readBody(req);
  sendJson(res, 200, { bank: repo.updateBank(params.id, body) });
});

route('DELETE', '/api/banks/:id', async (req, res, params) => {
  sendJson(res, 200, { ok: true, ...repo.deleteBank(params.id) });
});

/* -------------------------------- 题目 --------------------------------- */

route('GET', '/api/banks/:id/questions', async (req, res, params, url) => {
  sendJson(res, 200, repo.listQuestions(params.id, {
    q: url.searchParams.get('q') || '',
    type: url.searchParams.get('type') || '',
    difficulty: url.searchParams.get('difficulty') || '',
    page: url.searchParams.get('page') || 1,
    size: url.searchParams.get('size') || 20,
  }));
});

route('POST', '/api/banks/:id/questions', async (req, res, params) => {
  const body = await readBody(req);
  sendJson(res, 201, { question: repo.createQuestion(params.id, body) });
});

route('GET', '/api/questions/:id', async (req, res, params) => {
  sendJson(res, 200, { question: repo.getQuestion(params.id) });
});

route('PATCH', '/api/questions/:id', async (req, res, params) => {
  const body = await readBody(req);
  sendJson(res, 200, { question: repo.updateQuestion(params.id, body) });
});

route('DELETE', '/api/questions/:id', async (req, res, params) => {
  sendJson(res, 200, { ok: true, ...repo.deleteQuestion(params.id) });
});

/* ------------------------------ 导入 / 导出 ------------------------------ */

/** 上传文件 → 提取纯文本；解析成题目仍走 /import，前后职责分开 */
route('POST', '/api/import/extract', async (req, res) => {
  const body = await readBody(req, 6 * 1024 * 1024);
  const filename = String(body.filename || '').slice(0, 200) || '未命名文档';
  const raw = String(body.content || '').replace(/^data:[^,]*,/, '');

  if (!raw) throw new AppError('FILE_EMPTY', '没有收到文件内容，请重新选择文件。', 400);
  if (!/^[A-Za-z0-9+/=\s]+$/.test(raw)) {
    throw new AppError('FILE_INVALID', '文件内容编码不正确，请重新上传。', 400);
  }

  const buffer = Buffer.from(raw, 'base64');
  if (buffer.length > MAX_FILE_BYTES) {
    throw new AppError(
      'FILE_TOO_LARGE',
      `文件 ${(buffer.length / 1024 / 1024).toFixed(1)}MB，超过 ${MAX_FILE_BYTES / 1024 / 1024}MB 上限。`,
      413,
    );
  }

  const result = extractTextFromFile(filename, buffer);
  // 顺手统计能识别出多少题，前端据此提示「识别到 N 道」
  let detected = 0;
  try {
    detected = parseTextBlocks(result.text).length;
  } catch {
    detected = 0;
  }

  sendJson(res, 200, {
    filename,
    ext: extOf(filename),
    kind: result.kind,
    chars: result.chars,
    detected,
    text: result.text,
  });
});

route('POST', '/api/banks/:id/import', async (req, res, params) => {
  const body = await readBody(req);
  const format = body.format === 'text' ? 'text' : 'json';
  const mode = body.mode === 'commit' ? 'commit' : 'preview';
  repo.getBank(params.id);

  const parsed = parseImportPayload(format, body.payload);
  if (mode === 'preview') {
    // 带上完整题目（items），前端才能逐条修正后再提交
    const { raws, ...rest } = parsed;
    sendJson(res, 200, { ...rest, items: raws });
    return;
  }

  const result = repo.bulkInsertQuestions(params.id, parsed.raws);
  sendJson(res, 200, {
    ...result,
    invalid: result.skipped.length,
    bank: repo.listBanks().find((b) => b.id === params.id),
  });
});

route('GET', '/api/banks/:id/export', async (req, res, params, url) => {
  const bank = repo.getBank(params.id);
  const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
  const items = repo.listQuestions(params.id, { size: 1000 }).items;
  const safeName = bank.name.replace(/[\\/:*?"<>|]/g, '_');

  if (format === 'csv') {
    sendText(res, 200, toCsv(items), {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${safeName}.csv`)}`,
    });
  } else {
    sendText(res, 200, toJson(bank, items), {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(`${safeName}.json`)}`,
    });
  }
});

/* ------------------------------ AI 生成入库 ------------------------------ */

function validateAiRequest(body) {
  const fields = {};
  const topic = typeof body.topic === 'string' ? body.topic.trim() : '';
  if (!topic) fields.topic = '请填写出题主题。';
  else if (topic.length < 2) fields.topic = '主题至少需要 2 个字。';
  else if (topic.length > 100) fields.topic = '主题不能超过 100 个字。';

  const types = Array.isArray(body.types) ? body.types.filter((t) => TYPE_KEYS.includes(t)) : [];
  if (!types.length) fields.types = '至少选择一种题型。';

  const count = Number(body.count);
  if (!Number.isInteger(count)) fields.count = '题目数量必须是整数。';
  else if (count < 1) fields.count = '题目数量至少为 1。';
  else if (count > 20) fields.count = '单次最多生成 20 题。';

  const difficulty = typeof body.difficulty === 'string' ? body.difficulty : '';
  if (!DIFFICULTY_META[difficulty]) fields.difficulty = '请选择难度。';

  const extra = typeof body.extra === 'string' ? body.extra.trim() : '';
  if (extra.length > 600) fields.extra = '其他要求不能超过 600 个字。';

  if (Object.keys(fields).length) {
    throw new AppError('VALIDATION_ERROR', Object.values(fields)[0], 400, { fields });
  }
  return { topic, types: [...new Set(types)], count, difficulty, extra };
}

/** 题库抽题 / AI 生成共用的响应结构 */
function practiceResponse(generated, cfg, providerName = '') {
  if (!generated.questions.length) {
    return {
      sessionId: null,
      title: '',
      source: 'ai',
      notice: '模型没有返回符合要求的题目，试试更具体的主题或减少题目数量。',
      questions: [],
      meta: { requested: cfg.count, actual: 0 },
    };
  }

  const session = createSession({
    bankId: null,
    title: generated.title,
    questions: generated.questions,
    source: 'ai',
    meta: { ...generated.meta, provider: providerName },
  });

  return {
    sessionId: session.id,
    title: session.title,
    source: 'ai',
    notice: generated.notice,
    questions: generated.questions.map(publicQuestion),
    meta: session.meta,
  };
}

/** AI 生成入题库的响应结构 */
function bankGenerateResponse(bank, generated, cfg) {
  if (!generated.questions.length) {
    return { inserted: 0, invalid: 0, notice: '模型没有产出可用题目，请调整主题或减少数量后重试。' };
  }

  const result = repo.bulkInsertQuestions(
    bank.id,
    generated.questions.map((q) => ({ ...q, difficulty: cfg.difficulty })),
  );
  return {
    ...result,
    invalid: result.skipped.length,
    title: generated.title,
    notice: generated.notice || `已把 ${result.inserted} 道题写入「${bank.name}」。`,
    bank: repo.listBanks().find((b) => b.id === bank.id),
  };
}

route('POST', '/api/banks/:id/generate', async (req, res, params) => {
  const body = await readBody(req);
  const bank = repo.getBank(params.id);
  const cfg = validateAiRequest(body);
  const conn = repo.activeProviderConfig();

  const generated = await generateQuiz(cfg, conn);
  sendJson(res, 200, bankGenerateResponse(bank, generated, cfg));
});

/* --------------------- 托管模型：免 Key，浏览器直连 --------------------- */

/** 托管模型的接入参数（公开信息，由开通云服务时下发） */
function readCloudConfig() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'cloud.json'), 'utf8'));
    if (!cfg?.endpoint || !cfg?.publishableKey) return null;
    return cfg;
  } catch {
    return null;
  }
}

route('GET', '/api/hosted', async (req, res) => {
  const cfg = readCloudConfig();
  sendJson(res, 200, {
    available: Boolean(cfg),
    endpoint: cfg?.endpoint || '',
    publishableKey: cfg?.publishableKey || '',
    model: cfg?.model || '',
  });
});

/** 第一段：给出要发给模型的 messages，题目本身还没生成 */
route('POST', '/api/ai/prepare', async (req, res) => {
  if (!readCloudConfig()) {
    throw new AppError('HOSTED_UNAVAILABLE', '这个版本没有接入托管模型，请改用自己配置的模型。', 503);
  }
  const body = await readBody(req);
  const purpose = body.purpose === 'bank' ? 'bank' : 'practice';
  const cfg = validateAiRequest(body);

  let extra = {};
  if (purpose === 'bank') {
    const bank = repo.getBank(body.bankId);
    extra = { bankId: bank.id };
  }

  sendJson(res, 200, preparePayload(createJob({ purpose, cfg, extra })));
});

/** 第二段：浏览器把模型原文交回来，这里照旧校验、入库、剥答案 */
route('POST', '/api/ai/commit', async (req, res) => {
  const body = await readBody(req);
  const result = acceptModelText(body.jobId, body.text, body.finishReason);

  if (result.status === 'retry') {
    sendJson(res, 200, result);
    return;
  }

  const { job, quiz } = result;
  if (job.purpose === 'bank') {
    sendJson(res, 200, bankGenerateResponse(repo.getBank(job.extra.bankId), quiz, job.cfg));
    return;
  }
  sendJson(res, 200, practiceResponse(quiz, job.cfg, '托管模型'));
});

/* -------------------------------- 模型 --------------------------------- */

route('GET', '/api/providers', async (req, res) => {
  sendJson(res, 200, { providers: repo.listProviders(), presets: PROVIDERS });
});

route('POST', '/api/providers', async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 201, { provider: repo.createProvider(body) });
});

route('PATCH', '/api/providers/:id', async (req, res, params) => {
  const body = await readBody(req);
  sendJson(res, 200, { provider: repo.updateProvider(params.id, body) });
});

route('DELETE', '/api/providers/:id', async (req, res, params) => {
  sendJson(res, 200, { ok: true, ...repo.deleteProvider(params.id) });
});

route('POST', '/api/providers/:id/activate', async (req, res, params) => {
  sendJson(res, 200, { provider: repo.activateProvider(params.id), config: repo.getConfig() });
});

route('POST', '/api/providers/:id/test', async (req, res, params) => {
  const provider = repo.getProvider(params.id);
  const cfg = resolveConfig({
    provider: provider.preset || 'custom',
    baseUrl: provider.baseUrl,
    model: provider.model,
    apiKey: provider.apiKey,
  });
  const reason = missingConfigReason(cfg);
  if (reason) {
    const map = {
      missing_key: '这条配置还没有 API Key。',
      missing_base_url: '还没有填写 Base URL。',
      missing_model: '还没有填写模型名称。',
    };
    throw new AppError('AI_NOT_CONFIGURED', map[reason] || '模型配置不完整。', 400);
  }

  const started = Date.now();
  try {
    const { content } = await chat(cfg, {
      messages: [
        { role: 'system', content: '你是连通性测试助手，只回复「可用」两个字。' },
        { role: 'user', content: '请确认连通性。' },
      ],
      temperature: 0,
      maxTokens: 32,
      timeoutMs: 30_000,
    });
    const result = {
      ok: true,
      latencyMs: Date.now() - started,
      reply: content.trim().slice(0, 40),
      message: `连接正常 · ${Date.now() - started} ms`,
    };
    repo.recordProviderTest(provider.id, result);
    sendJson(res, 200, { ...result, provider: repo.listProviders().find((p) => p.id === provider.id) });
  } catch (err) {
    repo.recordProviderTest(provider.id, {
      ok: false,
      latencyMs: Date.now() - started,
      message: err instanceof AppError ? err.message : String(err?.message || err),
    });
    throw err;
  }
});

/* -------------------------------- 练习 --------------------------------- */

route('POST', '/api/practice/start', async (req, res) => {
  const body = await readBody(req);
  const mode = body.mode === 'ai' ? 'ai' : body.mode === 'wrongbook' ? 'wrongbook' : 'bank';

  if (mode === 'wrongbook') {
    const count = Math.min(50, Math.max(1, Number(body.count) || 10));
    const questions = repo.pickWrongQuestions(count);
    const session = createSession({
      bankId: null,
      title: `错题重练 · ${questions.length} 题`,
      questions,
      source: 'wrongbook',
      meta: {
        requested: count,
        actual: questions.length,
        difficultyLabel: '混合',
        typeLabels: [...new Set(questions.map((q) => TYPE_META[q.type].label))],
      },
    });
    sendJson(res, 200, {
      sessionId: session.id,
      title: session.title,
      source: 'wrongbook',
      notice: '',
      questions: questions.map(publicQuestion),
      meta: session.meta,
    });
    return;
  }

  if (mode === 'bank') {
    const bank = repo.getBank(body.bankId);
    const count = Math.min(50, Math.max(1, Number(body.count) || 10));
    const questions = repo.pickQuestions(bank.id, count, { shuffle: body.shuffle !== false });
    const session = createSession({
      bankId: bank.id,
      title: `${bank.name} · ${questions.length} 题`,
      questions,
      source: 'bank',
      meta: {
        bankName: bank.name,
        requested: count,
        actual: questions.length,
        difficultyLabel: '混合',
        typeLabels: [...new Set(questions.map((q) => TYPE_META[q.type].label))],
      },
    });
    sendJson(res, 200, {
      sessionId: session.id,
      title: session.title,
      source: 'bank',
      notice: questions.length < count ? `题库里只有 ${questions.length} 道题，已全部抽取。` : '',
      questions: questions.map(publicQuestion),
      meta: session.meta,
    });
    return;
  }

  const cfg = validateAiRequest(body);
  const conn = repo.activeProviderConfig();
  const generated = await generateQuiz(cfg, conn);
  sendJson(res, 200, practiceResponse(generated, cfg, conn.providerName));
});

route('GET', '/api/practice/:id', async (req, res, params) => {
  const session = getSession(params.id);
  if (!session) throw new AppError('SESSION_NOT_FOUND', '这份练习已过期（服务重启会清空进行中的练习），请重新开始。', 404);
  sendJson(res, 200, {
    sessionId: session.id,
    title: session.title,
    source: session.source,
    submitted: session.submitted,
    questions: session.questions.map(publicQuestion),
    meta: session.meta,
  });
});

/** 落库：标记会话已提交、记录练习、累加统计 */
function persistSubmission(session, body, result) {
  const payload = {
    sessionId: session.id,
    title: session.title,
    source: session.source,
    bankId: session.bankId,
    timeSpent: Number(body.timeSpent) > 0 ? Math.round(Number(body.timeSpent)) : null,
    ...result,
  };

  markSubmitted(session.id, payload);
  repo.recordGradedOutcomes(result.graded);
  repo.recordAttempt({
    bankId: session.bankId,
    title: session.title,
    score: result.score,
    percent: result.percent,
    total: result.total,
    correct: result.correctCount,
    durationSec: payload.timeSpent || 0,
  });
  repo.bumpStats(result.graded);
  return payload;
}

route('POST', '/api/practice/:id/submit', async (req, res, params) => {
  const session = getSession(params.id);
  if (!session) throw new AppError('SESSION_NOT_FOUND', '这份练习已过期，请重新开始。', 404);

  const body = await readBody(req);
  if (session.submitted && session.result) {
    sendJson(res, 200, { ...session.result, cached: true });
    return;
  }

  const conn = repo.activeProviderConfig({ required: false });
  const result = await gradeQuiz({ questions: session.questions }, body.answers, conn);
  sendJson(res, 200, persistSubmission(session, body, result));
});

/* ------------------------------ 错题本 ------------------------------ */

route('GET', '/api/wrongbook', async (req, res) => {
  sendJson(res, 200, repo.listWrongBook());
});

/* ---------------------------- 访问口令 ----------------------------- */

route('GET', '/api/auth/status', async (req, res) => {
  const required = accessRequired();
  sendJson(res, 200, { required, ok: !required || readToken(req) === expectedToken() });
});

route('POST', '/api/auth/login', async (req, res) => {
  const body = await readBody(req);
  if (!accessRequired()) {
    sendJson(res, 200, { ok: true, required: false });
    return;
  }
  if (!verifyPasscode(body.passcode)) {
    throw new AppError('BAD_PASSCODE', '口令不对。', 401);
  }
  res.setHeader('Set-Cookie', cookieHeader(expectedToken()));
  sendJson(res, 200, { ok: true, required: true });
});

route('POST', '/api/auth/logout', async (req, res) => {
  res.setHeader('Set-Cookie', clearCookieHeader());
  sendJson(res, 200, { ok: true });
});

/** 设置 / 修改 / 清除口令。已设口令时验证当前口令；首次设置只允许本机。 */
route('POST', '/api/config/passcode', async (req, res) => {
  const body = await readBody(req);
  const next = typeof body.next === 'string' ? body.next.trim() : '';

  if (accessRequired()) {
    if (!verifyPasscode(body.current)) {
      throw new AppError('BAD_PASSCODE', '当前口令不对，改不了。', 401);
    }
  } else if (!isLoopback(req)) {
    throw new AppError(
      'FORBIDDEN_SETUP',
      '首次设置口令请在本机版（localhost）里操作，防止陌生人把你的网页版锁在外面。',
      403,
    );
  }

  if (!next) {
    clearPasscode();
    sendJson(res, 200, { required: false, notice: '口令已清除，任何人都可以访问。' });
    return;
  }
  if (next.length < 4) {
    throw new AppError('VALIDATION_ERROR', '口令至少 4 个字符。', 400, {
      fields: { next: '至少 4 个字符' },
    });
  }
  setPasscode(next);
  // 让当前浏览器立刻拿到新凭证，避免改完口令自己被挡在外面
  res.setHeader('Set-Cookie', cookieHeader(expectedToken()));
  sendJson(res, 200, { required: true, notice: '口令已生效。' });
});

/**
 * 托管模式阅卷第一段：
 * 客观题和「填空精确命中」都不需要模型，能本地判完就直接返回结果；
 * 只有真的需要 AI 判主观题时才把 messages 交给浏览器。
 */
route('POST', '/api/practice/:id/prepare-grade', async (req, res, params) => {
  const session = getSession(params.id);
  if (!session) throw new AppError('SESSION_NOT_FOUND', '这份练习已过期，请重新开始。', 404);

  const body = await readBody(req);
  if (session.submitted && session.result) {
    sendJson(res, 200, { status: 'done', result: { ...session.result, cached: true } });
    return;
  }

  const quiz = { questions: session.questions };
  const conn = repo.activeProviderConfig({ required: false });
  const items = conn?.apiKey ? [] : pendingSubjectiveItems(quiz, body.answers);

  if (!items.length) {
    const result = await gradeQuiz(quiz, body.answers, conn);
    sendJson(res, 200, { status: 'done', result: persistSubmission(session, body, result) });
    return;
  }

  const job = createGradingJob({
    sessionId: session.id,
    answers: body.answers,
    timeSpent: body.timeSpent,
    items,
  });

  sendJson(res, 200, {
    status: 'need_ai',
    jobId: job.id,
    messages: job.messages,
    temperature: job.temperature,
    maxTokens: job.maxTokens,
    count: items.length,
  });
});

/** 托管模式阅卷第二段：拿浏览器交回的主观题判定，算总分 */
route('POST', '/api/practice/:id/commit-grade', async (req, res, params) => {
  const session = getSession(params.id);
  if (!session) throw new AppError('SESSION_NOT_FOUND', '这份练习已过期，请重新开始。', 404);

  const body = await readBody(req);
  if (session.submitted && session.result) {
    sendJson(res, 200, { status: 'done', result: { ...session.result, cached: true } });
    return;
  }

  const job = takeGradingJob(body.jobId, session.id);

  let verdicts = null;
  try {
    verdicts = parseGradingVerdicts(String(body.text || ''));
  } catch {
    // 模型这次的输出没法解析：不重试，直接回落关键词判定，别让用户卡在交卷这一步
    verdicts = null;
  }

  const result = await gradeQuiz({ questions: session.questions }, job.answers, null, verdicts);
  sendJson(res, 200, { status: 'done', result: persistSubmission(session, { timeSpent: job.timeSpent }, result) });
});

/* -------------------------------- 其它 --------------------------------- */

route('GET', '/api/attempts', async (req, res) => {
  sendJson(res, 200, { attempts: repo.listAttempts(20) });
});

route('POST', '/api/config', async (req, res) => {
  const body = await readBody(req);
  sendJson(res, 200, { config: repo.updateConfig(body) });
});

route('GET', '/api/health', async (req, res) => {
  sendJson(res, 200, { ok: true, db: dbMeta(), ...repo.overview() });
});

/** 手机同网段访问用的地址：取本机可用 IPv4，按常见家用网段排序 */
route('GET', '/api/lan', async (req, res) => {
  const list = [];
  for (const [iface, items] of Object.entries(os.networkInterfaces())) {
    for (const item of items || []) {
      if (item.family !== 'IPv4' || item.internal) continue;
      if (item.address.startsWith('169.254.')) continue; // 未拿到 DHCP 的自动地址
      list.push({ iface, ip: item.address, url: `http://${item.address}:${PORT}` });
    }
  }
  list.sort((a, b) => {
    const score = (ip) =>
      ip.startsWith('192.168.') ? 0 : ip.startsWith('10.') ? 1 : /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ? 2 : 3;
    return score(a.ip) - score(b.ip) || a.iface.localeCompare(b.iface);
  });
  sendJson(res, 200, {
    port: PORT,
    urls: list.map((it) => it.url),
    hosts: list,
    desktop: isDesktop,
  });
});

/* -------------------------------- 启动 --------------------------------- */

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const { pathname } = url;

  try {
    if (pathname.startsWith('/api/')) {
      // 访问口令：除 status / login 外全部要凭证。静态资源不拦（里面没有答案）。
      const openPath =
        pathname === '/api/auth/status' ||
        pathname === '/api/auth/login';
      if (!openPath && accessRequired() && readToken(req) !== expectedToken()) {
        sendJson(res, 401, {
          error: { code: 'AUTH_REQUIRED', message: '需要访问口令。' },
        });
        return;
      }
      const hit = router.match(req.method, pathname);
      if (!hit) {
        sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `接口不存在：${req.method} ${pathname}` } });
        return;
      }
      await hit.handler(req, res, hit.params, url);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end('Method Not Allowed');
      return;
    }
    await serveStatic(req, res, { root: publicDir, pathname });
  } catch (err) {
    sendError(res, err);
  }
});

const isDesktop = process.env.QUIZSTACK_DESKTOP === '1';
if (isDesktop) process.title = '题栈 · 题库管理与练习（关闭此窗口即退出）';

server.listen(PORT, () => {
  const providers = repo.listProviders();
  const active = providers.find((p) => p.active);
  const mode = active
    ? active.ready
      ? `当前模型 ${active.name}（${active.model}）`
      : `当前模型 ${active.name} 尚未配置完整`
    : '尚未选择模型（可在页面「设置」里添加）';
  console.log('');
  console.log('  题栈 · 题库管理与练习');
  console.log('  ─────────────────────────────');
  console.log(`  地址：http://localhost:${PORT}`);
  console.log(`  数据：${dbMeta().file}`);
  const overview = repo.overview();
  console.log(`  题库：${overview.bankCount} 个 / ${overview.questionCount} 道题`);
  console.log(`  状态：${mode}`);
  if (isDesktop) {
    console.log('');
    console.log('  浏览器已自动打开；如需手动访问，复制上面的地址。');
    console.log('  关闭此窗口即退出应用（数据已保存在上面的数据目录）。');
  }
  console.log('');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`端口 ${PORT} 已被占用。换端口启动：PORT=4180 node server.js`);
    process.exit(1);
  }
  throw err;
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    try {
      flushDb();
      flushSessions();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
}

/* ------------------------------ 进程级兜底 ------------------------------ */
// 本地工具场景下，一次未捕获异常不该让整个服务消失：
// 记录、尽量把内存里的改动落盘，然后继续服务。

process.on('uncaughtException', (err) => {
  console.error('[server] uncaughtException:', err);
  try {
    flushDb();
  } catch {
    /* ignore */
  }
});

process.on('unhandledRejection', (reason) => {
  console.error('[server] unhandledRejection:', reason);
});
