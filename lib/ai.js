import { PROVIDERS } from './env.js';
import { AppError } from './errors.js';

export { AppError };

/**
 * 把前端传来的连接设置与 .env 合并。
 * 前端显式填写的优先（Key 只存活于当次请求内，不落服务端）。
 */
export function resolveConfig(override = {}) {
  const provider = String(override.provider || 'doubao');
  const preset = PROVIDERS[provider] || {};
  const apiKey = String(override.apiKey || '').trim();
  const baseUrl = String(override.baseUrl || preset.baseUrl || '').trim().replace(/\/+$/, '');
  const model = String(override.model || preset.model || '').trim();
  return {
    provider,
    baseUrl,
    model,
    apiKey,
    disableThinking: preset.disableThinking === true,
    keyOptional: preset.keyOptional === true,
  };
}

export function missingConfigReason(cfg) {
  if (!cfg.keyOptional && !cfg.apiKey) return 'missing_key';
  if (!cfg.baseUrl) return 'missing_base_url';
  if (!cfg.model) return 'missing_model';
  return null;
}

function normalizeBase(baseUrl) {
  const url = baseUrl.replace(/\/+$/, '');
  // 用户可能直接粘贴完整的 chat/completions 地址
  if (/\/chat\/completions$/.test(url)) return url;
  // 已经带版本段或已知网关后缀的，直接补路径
  // 例：/v1、/v3、/v2、/v1beta/openai、/compatible-mode/v1、/api/paas/v4
  if (/\/(v\d+(?:beta)?|openai|compatible-mode\/v1|paas\/v4)$/i.test(url)) {
    return `${url}/chat/completions`;
  }
  return `${url}/v1/chat/completions`;
}

export async function chat(cfg, { messages, temperature = 0.5, maxTokens = 4096, timeoutMs = 150_000 }) {
  const url = normalizeBase(cfg.baseUrl);
  const body = {
    model: cfg.model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
  };
  // 方舟的深度思考模型默认会先输出思维链，出题/阅卷不需要，关掉可显著降延迟与 token 消耗。
  // 只在本机确认是方舟端点时才附加该扩展字段，避免其他兼容服务因未知参数报 400。
  if (cfg.disableThinking && /volces\.com/i.test(cfg.baseUrl)) {
    body.thinking = { type: 'disabled' };
  }

  let res;
  try {
    const headers = { 'Content-Type': 'application/json' };
    // 本地 Ollama 之类的服务不校验鉴权头，没有 Key 时不要发空的 Bearer
    if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;

    res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const aborted = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    const isLocal = /localhost|127\.0\.0\.1|0\.0\.0\.0|::1/.test(cfg.baseUrl);
    throw new AppError(
      'AI_UNREACHABLE',
      aborted
        ? 'AI 接口响应超时（超过 150 秒），请稍后重试或换用更快的模型。'
        : isLocal
          ? '连不上本地的模型服务。请确认 Ollama 已启动（终端执行 ollama serve），并且已 ollama pull 对应的模型。'
          : '无法连接到 AI 接口，请检查网络、Base URL 是否正确。',
      502,
      { detail: err?.message || String(err) },
    );
  }

  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 500);
    try {
      const parsed = JSON.parse(text);
      detail = parsed?.error?.message || parsed?.message || detail;
    } catch {
      /* 保留原始文本 */
    }
    const hint =
      res.status === 401 || res.status === 403
        ? 'API Key 无效或没有该模型的权限。'
        : res.status === 404
          ? '模型名称或 Base URL 不存在，请核对。'
          : res.status === 429
            ? '请求过于频繁或额度不足，请稍后再试。'
            : 'AI 服务返回异常。';
    throw new AppError('AI_REQUEST_FAILED', `${hint}（HTTP ${res.status}）`, 502, { detail });
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new AppError('AI_BAD_RESPONSE', 'AI 返回了无法解析的响应体。', 502, { detail: text.slice(0, 300) });
  }

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) {
    throw new AppError('AI_EMPTY_RESPONSE', 'AI 没有返回内容，请重试。', 502);
  }
  return { content, usage: data?.usage || null, finishReason: data?.choices?.[0]?.finish_reason || '' };
}

/** 宽容地把模型输出解析成 JSON：去代码围栏、截取最外层大括号、修尾逗号。 */
export function parseJsonLoose(raw) {
  if (typeof raw !== 'string') throw new Error('empty');
  let text = raw.trim();
  text = text.replace(/^\uFEFF/, '');

  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) text = fence[1].trim();

  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) text = text.slice(start, end + 1);

  text = text.replace(/,\s*([}\]])/g, '$1');

  try {
    return JSON.parse(text);
  } catch (first) {
    // 处理模型把中文引号当 JSON 引号、或未转义换行的情况
    const relaxed = text
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/,\s*([}\]])/g, '$1');
    try {
      return JSON.parse(relaxed);
    } catch {
      throw new Error(first.message);
    }
  }
}
