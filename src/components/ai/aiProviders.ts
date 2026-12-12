// AI 平台直连层（已脱离 Supabase 后端）
// - 各平台 OpenAI 兼容端点地址构建
// - 模型列表拉取（前端直连各家官方 API）
// - 连接测试（最小 chat 请求）
// 所有请求均由浏览器直接发出；Android 的 API Key 由 Keystore 加密保存，Web 回退 localStorage。
import type { AvailableModel, ModelType } from './aiTypes';
import i18n from "@/i18n";
import { normalizeApiKey, normalizeChatEndpoint, normalizeModelsEndpoint, postChatCompletion } from '@/lib/ai-endpoint';

// ── 各平台 OpenAI 兼容 Chat Completions 端点 ──────────────────────────────
export function getProviderChatUrl(type: ModelType, endpoint?: string): string {
  switch (type) {
    case 'deepseek': return 'https://api.deepseek.com/v1/chat/completions';
    case 'gemini':   return 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions';
    case 'qwen':     return 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions';
    case 'openai':   return 'https://api.openai.com/v1/chat/completions';
    case 'openrouter': return 'https://openrouter.ai/api/v1/chat/completions';
    case 'cloudflare': return ''; // 需要显式配置代理（Workers AI 绑定在代理侧）
    case 'custom': return normalizeChatEndpoint(endpoint);
    case 'wenxin':   // 平台内置免费通道已随后端移除，不再支持
      return '';
  }
}

/** 从 chat/completions 端点推导 models 列表端点（OpenAI 兼容） */
export function getProviderModelsUrl(type: ModelType, endpoint?: string): string {
  switch (type) {
    case 'deepseek': return 'https://api.deepseek.com/v1/models';
    case 'gemini':   return 'https://generativelanguage.googleapis.com/v1beta/openai/models';
    case 'qwen':     return 'https://dashscope.aliyuncs.com/compatible-mode/v1/models';
    case 'openai':   return 'https://api.openai.com/v1/models';
    case 'openrouter': return 'https://openrouter.ai/api/v1/models';
    case 'cloudflare': return '';
    case 'custom': return normalizeModelsEndpoint(endpoint);
    case 'wenxin':   return '';
  }
}

function probeSignal(): AbortSignal {
  if (typeof AbortSignal.timeout === 'function') return AbortSignal.timeout(15_000);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 15_000);
  return controller.signal;
}

/** 构建请求认证头（gemini OpenAI 兼容端点用 Bearer，其余同样） */
function authHeaders(apiKey: string): Record<string, string> {
  const key = normalizeApiKey(apiKey);
  return key ? { Authorization: `Bearer ${key}` } : {};
}

// ── 默认模型 ────────────────────────────────────────────────────────────────
/** 各平台未显式选择模型时用于连接测试和首次请求的默认值 */
export function getDefaultProviderModel(type: ModelType): string {
  switch (type) {
    case 'deepseek': return 'deepseek-v4-flash';
    case 'gemini': return 'gemini-2.5-flash-preview-05-20';
    case 'qwen': return 'qwen2.5-coder-32b-instruct';
    case 'openai': return 'gpt-4o-mini';
    case 'openrouter': return 'particle-ai/particle-1:free';
    case 'cloudflare': return '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
    case 'custom':
    case 'wenxin':
      return 'default';
  }
}

// ── 模型列表 ───────────────────────────────────────────────────────────────

function parseModelsList(json: unknown): AvailableModel[] {
  const wrapped = json as { data?: unknown; models?: unknown } | null;
  const items = Array.isArray(json) ? json
    : Array.isArray(wrapped?.data) ? wrapped.data
      : Array.isArray(wrapped?.models) ? wrapped.models : null;
  if (!items) throw new Error(i18n.t('模型接口未返回有效的模型列表'));

  const models = new Map<string, AvailableModel>();
  for (const item of items) {
    const value: unknown = typeof item === 'string' ? item : item?.id ?? item?.model;
    if (typeof value !== 'string' || !value.trim()) continue;
    const id = value.trim();
    const name = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!models.has(id) || (name && models.get(id)?.name === id)) models.set(id, { id, name: name || id });
  }
  return [...models.values()];
}

function providerErrorDetail(json: unknown, key: string): string {
  const payload = json as { error?: unknown; message?: unknown; detail?: unknown } | null;
  const error = payload?.error;
  const value = typeof error === 'object' && error ? (error as { message?: unknown }).message : error;
  const detail = value ?? payload?.message ?? payload?.detail;
  if (typeof detail !== 'string') return '';
  return (key ? detail.split(key).join('[redacted]') : detail).slice(0, 200);
}

export async function fetchModelsFromAPI(
  type: ModelType,
  apiKey: string,
  endpoint?: string,
  signal?: AbortSignal,
): Promise<AvailableModel[]> {
  if (type === 'wenxin') return [];
  const url = getProviderModelsUrl(type, endpoint);
  if (!url) throw new Error(i18n.t(type === 'custom' ? '请输入有效的 HTTP(S) 接口地址' : '该平台不支持模型列表查询'));

  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 20_000);
  let response: Response;
  let json: unknown;
  try {
    response = await fetch(url, {
      headers: { Accept: 'application/json', ...authHeaders(apiKey) },
      cache: 'no-store',
      credentials: 'omit',
      signal: controller.signal,
    });
    json = await response.json().catch(error => {
      if (controller.signal.aborted) throw error;
      return null;
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (controller.signal.aborted) throw new Error(i18n.t('获取模型列表超时，请重试'));
    throw new Error(i18n.t('无法读取模型列表，请检查网络、接口地址和服务端跨域设置'));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }

  const detail = providerErrorDetail(json, normalizeApiKey(apiKey));
  if (response.status === 401 || response.status === 403) {
    throw new Error(detail ? `HTTP ${response.status}: ${detail}` : i18n.t('API Key 无效或无权访问（401/403）'));
  }
  if (type === 'custom' && (response.status === 404 || response.status === 405)) {
    throw new Error(i18n.t('接口未提供模型列表（HTTP {{status}}），可手动添加模型 ID', { status: response.status }));
  }
  if (!response.ok) throw new Error(`HTTP ${response.status}${detail ? `: ${detail}` : ''}`);
  if (json && typeof json === 'object' && 'error' in json && json.error) {
    throw new Error(detail || i18n.t('模型接口未返回有效的模型列表'));
  }
  const models = parseModelsList(json);
  if (models.length === 0) throw new Error(i18n.t('模型列表为空，可手动添加模型 ID'));
  return models;
}

// ── 连接测试 ───────────────────────────────────────────────────────────────

export interface TestConnectionResult {
  success: boolean;
  elapsedMs?: number;
  error?: string;
}

/**
 * 前端直连测试模型连接：发送最小 chat 请求验证 key 与端点可用性。
 * 已脱离 Edge Function ai-test-connection。
 */
export async function testProviderConnection(
  type: ModelType,
  apiKey: string,
  endpoint?: string,
  model?: string,
  proxyUrl?: string,
): Promise<TestConnectionResult> {
  if (type === 'wenxin') return { success: false, error: i18n.t('该平台已不再支持') };
  if (type === 'custom' && !normalizeChatEndpoint(endpoint)) {
    return { success: false, error: i18n.t('请输入有效的 HTTP(S) 接口地址') };
  }
  const modelId = model?.trim();
  if (type === 'custom' && !modelId) return { success: false, error: i18n.t('请先选择或输入模型 ID') };
  // 默认直连；只有显式传入代理地址时才走代理。
  const proxyBase = type === 'custom' && !normalizeApiKey(apiKey) ? '' : proxyUrl?.trim().replace(/\/+$/, '') || '';
  const url = proxyBase
    ? `${proxyBase}/v1/chat/completions`
    : getProviderChatUrl(type, endpoint);
  if (!url) return { success: false, error: i18n.t('接口地址为空，请先填写') };
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...authHeaders(apiKey),
    ...(proxyBase ? { 'x-llm-provider': type } : {}),
    ...(proxyBase && type === 'custom' && endpoint ? { 'x-llm-upstream': getProviderChatUrl(type, endpoint) } : {}),
  };
  const startedAt = Date.now();
  try {
    const res = await postChatCompletion(url, headers, {
      model: modelId || getDefaultProviderModel(type),
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      max_tokens: 32,
      stream: false,
    }, probeSignal());
    const elapsedMs = Date.now() - startedAt;

    const payload = await res.json().catch(() => null);
    const detail = providerErrorDetail(payload, normalizeApiKey(apiKey));
    if (res.ok) {
      if (Array.isArray(payload?.choices) && !payload?.error) return { success: true, elapsedMs };
      return { success: false, elapsedMs, error: detail || i18n.t('接口未返回 OpenAI 聊天响应') };
    }

    if (res.status === 401 || res.status === 403) {
      return { success: false, elapsedMs, error: detail ? `HTTP ${res.status}: ${detail}` : i18n.t('API Key 无效或无权访问（401/403）') };
    }
    if (res.status === 404) {
      return { success: false, elapsedMs, error: i18n.t('接口地址不正确（404），请检查平台与地址') };
    }
    return {
      success: false,
      elapsedMs,
      error: detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`,
    };
  } catch (e) {
    const msg = (e as Error)?.message ?? String(e);
    if (msg.includes('CORS') || msg.includes('Failed to fetch')) {
      return { success: false, error: i18n.t('无法连接模型，请检查网络和服务端跨域设置') };
    }
    return { success: false, error: msg || i18n.t('网络请求失败') };
  }
}