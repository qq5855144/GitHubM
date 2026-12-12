import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchModelsFromAPI, testProviderConnection } from '@/components/ai/aiProviders';
import { normalizeBaseEndpoint, normalizeChatEndpoint } from '@/lib/ai-endpoint';

const endpoint = 'https://api.runcomputer.id/v1';

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI-compatible custom provider', () => {
  it('preserves the API path and query when converting a complete resource URL', () => {
    const base = 'https://gateway.example/openai/deployments/team?api-version=2026-01-01';
    expect(normalizeBaseEndpoint('https://gateway.example/openai/deployments/team/models/?api-version=2026-01-01#example'))
      .toBe(base);
    expect(normalizeChatEndpoint(base))
      .toBe('https://gateway.example/openai/deployments/team/chat/completions?api-version=2026-01-01');
    expect(normalizeChatEndpoint('https://username:password@gateway.example/v1')).toBe('');
    expect(normalizeChatEndpoint('file:///v1')).toBe('');
  });

  it('requests a fresh model catalog using the full RunComputer URL and a pasted Bearer key', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ object: 'list', data: [
      { id: 'qwen4-max', owned_by: 'qwen' },
      { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' },
      { id: ' qwen4-max ', name: 'Qwen Max' },
      { id: '' },
    ] }));
    vi.stubGlobal('fetch', request);
    await expect(fetchModelsFromAPI('custom', ' Bearer  fake-key ', endpoint + '/chat/completions/'))
      .resolves.toEqual([
        { id: 'qwen4-max', name: 'Qwen Max' },
        { id: 'gemini-4-hydrogen', name: 'Gemini Hydrogen' },
      ]);
    expect(request).toHaveBeenCalledWith(endpoint + '/models', expect.objectContaining({
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json', Authorization: 'Bearer fake-key' },
    }));
  });

  it('supports unauthenticated catalogs without sending an Authorization header', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ models: ['local-chat', { model: 'local-coder' }] }));
    vi.stubGlobal('fetch', request);
    await expect(fetchModelsFromAPI('custom', ' ', 'http://127.0.0.1:11434/v1/models')).resolves.toEqual([
      { id: 'local-chat', name: 'local-chat' }, { id: 'local-coder', name: 'local-coder' },
    ]);
    expect(request).toHaveBeenCalledWith('http://127.0.0.1:11434/v1/models', expect.objectContaining({
      headers: { Accept: 'application/json' },
    }));
  });

  it('reports authorization, absent catalogs, and invalid responses separately', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ error: { message: 'Invalid key test-key' } }, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(new Response('<html>Unexpected page</html>')));
    await expect(fetchModelsFromAPI('custom', 'test-key', endpoint)).rejects.toThrow('HTTP 401: Invalid key [redacted]');
    await expect(fetchModelsFromAPI('custom', '', endpoint)).rejects.toThrow('HTTP 404');
    await expect(fetchModelsFromAPI('custom', '', endpoint)).rejects.toThrow('模型接口未返回有效的模型列表');
  });

  it('retries an explicitly rejected legacy token parameter and accepts a valid chat response', async () => {
    const request = vi.fn()
      .mockResolvedValueOnce(Response.json({ error: {
        param: 'max_tokens', code: 'unsupported_parameter',
      } }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: 'OK' } }] }));
    vi.stubGlobal('fetch', request);
    await expect(testProviderConnection('custom', 'Bearer fake-key', endpoint + '/models', 'model-b'))
      .resolves.toMatchObject({ success: true });
    expect(request).toHaveBeenCalledTimes(2);
    const [url, init] = request.mock.calls[1];
    const payload = JSON.parse(init.body);
    expect(url).toBe(endpoint + '/chat/completions');
    expect(payload).toMatchObject({ model: 'model-b', max_completion_tokens: 32, stream: false });
    expect(payload).not.toHaveProperty('max_tokens');
  });
});
