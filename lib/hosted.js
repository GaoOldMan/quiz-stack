import { randomUUID } from 'node:crypto';
import { AppError } from './errors.js';
import { interpretGeneration, prepareGeneration } from './generate.js';
import { prepareGrading } from './grade.js';

/**
 * 托管模型（免 Key）的「两段式生成」。
 *
 * 托管模型的凭证只认发布域名的来源，只能在浏览器里直连，服务端拿不到。
 * 为了不把提示词、校验、标准答案一并搬到前端，这里把一次生成拆成两段：
 *
 *   1. prepare：服务端按主题构造 messages，存成 job，只把 messages 交给浏览器
 *   2. commit ：浏览器把模型返回的原文交回来，服务端照旧解析 / 校验 / 入库
 *
 * 这样标准答案依然只在服务端落地，前端最多在内存里短暂持有模型原文。
 */

const JOB_TTL = 15 * 60 * 1000;
const MAX_JOBS = 80;

/** @type {Map<string, any>} */
const jobs = new Map();

function sweep() {
  const now = Date.now();
  for (const [id, job] of jobs) {
    if (now - job.createdAt > JOB_TTL) jobs.delete(id);
  }
  // 兜底：极端情况下按创建时间丢掉最旧的
  while (jobs.size > MAX_JOBS) {
    const oldest = [...jobs.entries()].sort((a, b) => a[1].createdAt - b[1].createdAt)[0];
    if (!oldest) break;
    jobs.delete(oldest[0]);
  }
}

export function createJob({ purpose, cfg, extra = {} }) {
  sweep();
  const prepared = prepareGeneration(cfg);
  const job = {
    id: randomUUID(),
    kind: 'generate',
    purpose,
    cfg,
    extra,
    plan: prepared.plan,
    messages: prepared.messages,
    temperature: prepared.temperature,
    maxTokens: prepared.maxTokens,
    attempts: 0,
    createdAt: Date.now(),
  };
  jobs.set(job.id, job);
  return job;
}

export function preparePayload(job) {
  return {
    jobId: job.id,
    purpose: job.purpose,
    messages: job.messages,
    temperature: job.temperature,
    maxTokens: job.maxTokens,
  };
}

function takeJob(id) {
  const job = jobs.get(String(id || ''));
  if (!job) {
    throw new AppError('JOB_NOT_FOUND', '这次生成已经失效，请重新点一次生成。', 404);
  }
  if (Date.now() - job.createdAt > JOB_TTL) {
    jobs.delete(job.id);
    throw new AppError('JOB_EXPIRED', '这次生成已超过 15 分钟，请重新点一次生成。', 410);
  }
  return job;
}

/**
 * 浏览器把模型输出交回来。
 * - {status:'retry', messages, temperature, maxTokens} → 让前端按新 messages 再调一次
 * - {status:'ok', job, quiz}                          → 交给调用方组装最终响应
 */
export function acceptModelText(jobId, text, finishReason) {
  const job = takeJob(jobId);

  if (typeof text !== 'string' || !text.trim()) {
    jobs.delete(job.id);
    throw new AppError('AI_EMPTY_OUTPUT', '模型没有返回任何内容，请重试。', 502);
  }

  const result = interpretGeneration(job.cfg, job.plan, job.messages, text, finishReason);

  if (result.ok) {
    jobs.delete(job.id);
    return { status: 'ok', job, quiz: result.quiz };
  }

  if (job.attempts < 1) {
    job.attempts += 1;
    job.messages = result.retryMessages;
    job.temperature = 0.3;
    return {
      status: 'retry',
      jobId: job.id,
      messages: job.messages,
      temperature: job.temperature,
      maxTokens: job.maxTokens,
      hint: result.error.message,
    };
  }

  jobs.delete(job.id);
  throw result.error;
}

/* --------------------------- 阅卷（托管模式） --------------------------- */

/** 主观题判定要跑模型，同样拆成「先给 messages、后收判定」 */
export function createGradingJob({ sessionId, answers, timeSpent, items }) {
  sweep();
  const prepared = prepareGrading(items);
  const job = {
    id: randomUUID(),
    kind: 'grade',
    sessionId,
    answers,
    timeSpent,
    messages: prepared.messages,
    temperature: prepared.temperature,
    maxTokens: prepared.maxTokens,
    createdAt: Date.now(),
  };
  jobs.set(job.id, job);
  return job;
}

export function takeGradingJob(jobId, sessionId) {
  const job = takeJob(jobId);
  if (job.kind !== 'grade' || job.sessionId !== sessionId) {
    throw new AppError('JOB_MISMATCH', '这次阅卷的任务对不上，请重新提交。', 400);
  }
  jobs.delete(job.id);
  return job;
}
