/**
 * 服务商预设。
 * 说明：这里的「免费」指这些平台提供永久免费额度或免费模型，但**仍然需要注册并拿到
 * 自己的 API Key**——免费的是调用量，不是接入。唯一真正不需要 Key 的是本地 Ollama。
 * 分组顺序即下拉框顺序。
 */
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 极简 .env 读取（零依赖），已存在的真实环境变量优先。 */
export function loadEnv() {
  const file = path.join(root, '.env');
  if (!existsSync(file)) return;
  let raw;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return;
  }
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!key || process.env[key] !== undefined) continue;
    process.env[key] = value;
  }
}

export const PROVIDERS = {
  // ---------------- 永久免费额度 ----------------
  zhipu: {
    label: '智谱 GLM-4-Flash（永久免费）',
    group: '永久免费额度',
    free: true,
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    note: 'GLM-4-Flash 永久免费、128K 上下文，手机号注册即可拿 Key，国内直连。免费层约 30 并发。',
  },
  siliconflow: {
    label: '硅基流动（9B 以下模型免费）',
    group: '永久免费额度',
    free: true,
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    note: '9B 参数以下的开源模型长期免费（如 Qwen2.5-7B、GLM-4-9B），新用户另有 2000 万 Token。国内直连。',
  },
  qianfan: {
    label: '百度千帆 ERNIE-Speed（永久免费）',
    group: '永久免费额度',
    free: true,
    baseUrl: 'https://qianfan.baidubce.com/v2',
    model: 'ernie-speed-128k',
    note: 'ERNIE-Speed 系列永久免费，QPS 50。Key 在百度智能云千帆控制台创建，需先创建应用。',
  },

  // ---------------- 新用户赠送额度 ----------------
  doubao: {
    label: '豆包（火山方舟）',
    group: '新用户赠送额度',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-seed-2-1-pro-260915',
    note: 'Key 来自火山引擎方舟控制台的 API Key，不是豆包 App 账号。模型填方舟 Model ID（如 doubao-seed-2-1-pro-260915）或推理接入点 ep-xxx。',
    disableThinking: true,
  },
  deepseek: {
    label: 'DeepSeek',
    group: '新用户赠送额度',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    note: '新用户赠送额度，中文与结构化输出都稳定，性价比高。',
  },
  dashscope: {
    label: '阿里云百炼（通义）',
    group: '新用户赠送额度',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    note: '新用户有 90 天免费额度，qwen-flash 系列更便宜。',
  },
  moonshot: {
    label: '月之暗面 Kimi',
    group: '新用户赠送额度',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    note: '长上下文见长，免费额度按分钟限速。',
  },

  // ---------------- 海外服务（大陆需代理） ----------------
  gemini: {
    label: 'Google Gemini（免费层）',
    group: '海外服务（需网络可达）',
    free: true,
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    model: 'gemini-2.5-flash',
    note: '官方提供 OpenAI 兼容层，免费层有每分钟/每天请求上限。大陆访问需自备网络条件。',
  },
  openai: {
    label: 'OpenAI',
    group: '海外服务（需网络可达）',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    note: '需付费账户，无免费层。大陆访问需自备网络条件。',
  },
  groq: {
    label: 'Groq（免费额度，速度极快）',
    group: '海外服务（需网络可达）',
    free: true,
    baseUrl: 'https://api.groq.com/openai/v1',
    model: 'llama-3.3-70b-versatile',
    note: '免费层有每分钟请求限制，推理速度很快。大陆访问需自备网络条件。',
  },
  openrouter: {
    label: 'OpenRouter（每日免费额度）',
    group: '海外服务（需网络可达）',
    free: true,
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'meta-llama/llama-3.3-70b-instruct:free',
    note: '聚合多家模型，带 :free 后缀的模型每日有免费次数。模型名需自行在 OpenRouter 模型页复制。',
  },

  // ---------------- 本地 ----------------
  ollama: {
    label: '本地 Ollama（完全免费、无需 Key）',
    group: '本地模型（无需 Key）',
    keyOptional: true,
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen2.5:7b-instruct',
    note: '先装 Ollama 并 ollama pull qwen2.5:7b-instruct；模型名必须和 ollama list 完全一致。8GB 显存跑 7B 刚好，出题质量与速度比较平衡。',
  },
  lmstudio: {
    label: '本地 LM Studio（无需 Key）',
    group: '本地模型（无需 Key）',
    keyOptional: true,
    baseUrl: 'http://localhost:1234/v1',
    model: 'qwen2.5-7b-instruct',
    note: '在 LM Studio 里加载模型后，打开 Developer 面板 → Start Server（默认 1234 端口）。模型名填 LM Studio 加载的那个模型的名称。',
  },

  // ---------------- 自定义 ----------------
  custom: {
    label: '自定义（任意 OpenAI 兼容）',
    group: '自定义',
    baseUrl: '',
    model: '',
    note: '填任意 OpenAI 兼容服务的 Base URL 与模型名，程序会自动补全 /chat/completions。',
  },
};

export function envConfig() {
  const provider = (process.env.AI_PROVIDER || '').trim();
  const preset = PROVIDERS[provider] || {};
  return {
    provider: provider || 'doubao',
    baseUrl: (process.env.AI_BASE_URL || preset.baseUrl || '').trim(),
    model: (process.env.AI_MODEL || preset.model || '').trim(),
    apiKey: (process.env.AI_API_KEY || process.env.OPENAI_API_KEY || process.env.ARK_API_KEY || '').trim(),
  };
}
