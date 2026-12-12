const RESOURCE_SUFFIX = /\/(?:chat\/completions|models)$/i;

function normalizeEndpoint(endpoint?: string, resource = ''): string {
  try {
    const url = new URL(endpoint?.trim() || '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    const basePath = url.pathname.replace(/\/+$/, '').replace(RESOURCE_SUFFIX, '').replace(/\/+$/, '');
    return `${url.origin}${basePath}${resource}${url.search}`;
  } catch {
    return '';
  }
}

export function normalizeBaseEndpoint(endpoint?: string): string {
  return normalizeEndpoint(endpoint);
}

export function normalizeChatEndpoint(endpoint?: string): string {
  return normalizeEndpoint(endpoint, '/chat/completions');
}

export function normalizeModelsEndpoint(endpoint?: string): string {
  return normalizeEndpoint(endpoint, '/models');
}

export function normalizeApiKey(apiKey?: string): string {
  return (apiKey?.trim() || '').replace(/^Bearer(?:\s+|$)/i, '').trim();
}

export async function postChatCompletion(
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  signal: AbortSignal,
): Promise<Response> {
  const post = (payload: Record<string, unknown>) => fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
    signal,
  });
  const response = await post(body);
  if (response.status !== 400 || typeof body.max_tokens !== 'number' || signal.aborted) return response;

  const payload = await response.clone().json().catch(() => null) as {
    error?: { param?: string; code?: string; message?: string };
  } | null;
  const error = payload?.error;
  const rejected =
    (error?.param === 'max_tokens' && error.code === 'unsupported_parameter')
    || (typeof error?.message === 'string' && /\bmax_tokens\b/i.test(error.message)
      && /\bmax_completion_tokens\b/i.test(error.message) && /unsupported|not supported/i.test(error.message));
  if (!rejected || signal.aborted) return response;

  const { max_tokens, ...rest } = body;
  await response.body?.cancel().catch(() => {});
  return post({ ...rest, max_completion_tokens: max_tokens });
}
