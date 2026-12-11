/**
 * 托管模型（免 Key）前端模块。
 *
 * 为什么必须在前端跑：托管模型的凭证只认「已发布域名的来源」，服务端拿不到也不该拿。
 * 所以模型调用发生在这里，但提示词、校验、标准答案都留在服务端：
 *   1. 调 /api/ai/prepare 拿到 messages
 *   2. 浏览器直连模型，收集完整文本
 *   3. 把原文交给 /api/ai/commit，服务端校验并落库，回给前端的是不含答案的题目
 */

const SDK_SRC = '/vendor/workbuddy-cloud-sdk.js';
const PREFERRED_MODELS = ['deepseek-v4.1-flash', 'glm-5.3-flash', 'fast-model', 'auto'];

const state = {
  config: null,
  client: null,
  model: null,
  sdkLoading: null,
  lastError: '',
};

/** 只有在发布域名下打开时才可用：来源不一致时服务端会直接拒绝 */
export function hostedOriginOk() {
  if (!state.config?.available || !state.config.endpoint) return false;
  try {
    return location.host === new URL(state.config.endpoint).host;
  } catch {
    return false;
  }
}

export function hostedReady() {
  return hostedOriginOk();
}

export function hostedInfo() {
  return state.config;
}

export async function initHosted() {
  try {
    const res = await fetch('/api/hosted', { headers: { Accept: 'application/json' } });
    if (!res.ok) return;
    state.config = await res.json();
  } catch {
    state.config = null;
  }
}

function loadSdk() {
  if (window.WorkBuddyCloud) return Promise.resolve(window.WorkBuddyCloud);
  if (state.sdkLoading) return state.sdkLoading;

  state.sdkLoading = new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = SDK_SRC;
    el.async = true;
    el.onload = () => {
      if (window.WorkBuddyCloud) resolve(window.WorkBuddyCloud);
      else reject(new Error('模型 SDK 加载后不可用。'));
    };
    el.onerror = () => {
      state.sdkLoading = null;
      reject(new Error('模型 SDK 加载失败，请检查网络后刷新。'));
    };
    document.head.appendChild(el);
  });

  return state.sdkLoading;
}

async function ensureClient() {
  if (state.client) return state.client;
  const sdk = await loadSdk();
  state.client = sdk.createWorkBuddyCloud({
    endpoint: state.config.endpoint,
    publishableKey: state.config.publishableKey,
  });
  return state.client;
}

async function pickModel(client) {
  if (state.model) return state.model;

  const wanted = state.config?.model;
  const list = await client.llm.models.list().catch(() => []);
  const usable = (list || []).filter((m) => m && m.disabled !== true);
  const ids = usable.map((m) => m.id);

  state.model =
    (wanted && (ids.length === 0 || ids.includes(wanted)) && wanted) ||
    PREFERRED_MODELS.find((id) => ids.includes(id)) ||
    ids[0] ||
    '';
  return state.model;
}

function errorText(err) {
  const code = String(err?.code || err?.error?.code || '');
  const raw = String(err?.message || err?.error?.message || err || '');

  if (code === 'login_required') return '托管模型要求登录后才能使用，请在设置里改用自己配置的模型。';
  if (code === 'capability_disabled') return '托管模型未开启，请在 WorkBuddy 控制台开启后重试。';
  if (code === 'quota_rate_limited') return '调用太频繁了，等几秒再试。';
  if (code === 'model_not_granted' || code === 'model_not_available') {
    return '当前模型不可用，请稍后重试或改用自己配置的模型。';
  }
  if (code === 'gateway_upstream_error') return '模型服务临时故障，过一会儿再试。';
  if (code.startsWith('auth_')) {
    return '来源校验失败：托管模型只能在发布后的网址里使用，本地打开请改用自己配置的模型。';
  }
  if (/load|fetch|network/i.test(raw)) return '连不上模型服务，请检查网络后重试。';
  return raw || '模型调用失败。';
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* 非 JSON */
  }
  if (!res.ok) {
    const err = new Error(data?.error?.message || `请求失败（HTTP ${res.status}）`);
    err.code = data?.error?.code || '';
    err.hint = data?.error?.hint || '';
    throw err;
  }
  return data;
}

/** 让模型把一轮对话跑完，返回全文与结束原因 */
async function runOnce(client, { messages, temperature, maxTokens }) {
  const model = await pickModel(client);
  if (!model) throw new Error('没有可用的托管模型。');

  const stream = await client.llm.chat.completions.create({
    model,
    messages,
    stream: true,
    temperature: typeof temperature === 'number' ? temperature : 0.7,
    max_tokens: maxTokens,
  });

  let text = '';
  let finishReason = '';
  for await (const chunk of stream) {
    const choice = chunk?.choices?.[0];
    const piece = choice?.delta?.content;
    if (piece) text += piece;
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  }
  return { text, finishReason };
}

/**
 * 生成题目。返回结构与 /api/practice/start、/api/banks/:id/generate 完全一致，
 * 调用方不必区分走的是哪条链路。
 */
export async function hostedGenerate(purpose, payload) {
  state.lastError = '';
  try {
    const client = await ensureClient();
    const prepared = await postJson('/api/ai/prepare', { purpose, ...payload });

    let messages = prepared.messages;
    let temperature = prepared.temperature;
    let maxTokens = prepared.maxTokens;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const { text, finishReason } = await runOnce(client, { messages, temperature, maxTokens });
      const result = await postJson('/api/ai/commit', {
        jobId: prepared.jobId,
        text,
        finishReason,
      });

      if (result.status !== 'retry') return result;
      messages = result.messages;
      temperature = result.temperature;
      maxTokens = result.maxTokens;
    }

    throw new Error('模型连续两次输出都不合格，请换个主题或减少题目数量后重试。');
  } catch (err) {
    const message = errorText(err);
    state.lastError = message;
    const wrapped = new Error(message);
    wrapped.code = err?.code || '';
    wrapped.hint = err?.hint || '';
    throw wrapped;
  }
}

/**
 * 托管模式交卷。
 * 客观题服务端本地就能判完（status:'done'），只有主观题才需要跑模型；
 * 模型这一步失败时不能让用户拿不到成绩，所以自动回落到服务端批改。
 */
export async function hostedGrade(sessionId, answers, timeSpent) {
  const base = `/api/practice/${encodeURIComponent(sessionId)}`;

  try {
    const prep = await postJson(`${base}/prepare-grade`, { answers, timeSpent });
    if (prep.status === 'done') return prep.result;

    const client = await ensureClient();
    const { text } = await runOnce(client, {
      messages: prep.messages,
      temperature: prep.temperature,
      maxTokens: prep.maxTokens,
    });

    const done = await postJson(`${base}/commit-grade`, { jobId: prep.jobId, text });
    if (done.status === 'done') return done.result;
  } catch (err) {
    state.lastError = errorText(err);
  }

  return postJson(`${base}/submit`, { answers, timeSpent });
}
