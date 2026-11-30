import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearApiCache, getOpenPullRequestCount, deleteWorkflowRun, getRepoFileRaw, setToken } from '@/services/github';

afterEach(() => {
  vi.unstubAllGlobals();
  clearApiCache();
  setToken(null);
});

describe('repository PR and run endpoints', () => {
  it('counts open pull requests from the last page with one result per page', async () => {
    const fetchMock = vi.fn(async (_url: string) => Response.json([{ number: 1 }], {
      headers: { Link: '<https://api.github.com/repositories/1/pulls?state=open&page=2>; rel="next", <https://api.github.com/repositories/1/pulls?state=open&page=73>; rel="last"' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await getOpenPullRequestCount('alice', 'demo')).toBe(73);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/repos/alice/demo/pulls');
    expect(url.searchParams.get('state')).toBe('open');
    expect(url.searchParams.get('per_page')).toBe('1');
  });

  it('counts additional open PR pages when the last-page link is unavailable', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const query = new URL(url).searchParams;
      const headers = query.get('page') === '1'
        ? { Link: '<https://api.github.com/repositories/1/pulls?page=2>; rel="next"' } : {};
      return Response.json(query.get('per_page') === '1' || query.get('page') === '2'
        ? [{ number: 1 }] : Array.from({ length: 100 }, (_, number) => ({ number })), { headers });
    });
    vi.stubGlobal('fetch', fetchMock);
    expect(await getOpenPullRequestCount('alice', 'demo')).toBe(101);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('deletes only the selected run and accepts the empty 204 response', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await deleteWorkflowRun('alice', 'demo', 42);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://api.github.com/repos/alice/demo/actions/runs/42', expect.objectContaining({ method: 'DELETE' }));
  });

  it('requests private attachment bytes from GitHub with the selected ref and token', async () => {
    setToken('fixture-token');
    const fetchMock = vi.fn(async () => new Response('bytes'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await getRepoFileRaw('alice', 'demo', 'githubm-assets/issues/my clip.mp4', 'feature/test');
    expect(await response.text()).toBe('bytes');
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      'https://api.github.com/repos/alice/demo/contents/githubm-assets/issues/my%20clip.mp4?ref=feature%2Ftest',
      expect.objectContaining({ headers: expect.objectContaining({ Accept: 'application/vnd.github.raw+json', Authorization: 'Bearer fixture-token' }) }),
    );
  });
});
