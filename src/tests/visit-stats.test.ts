import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VISIT_WINDOW_MS } from '../../shared/visitStatsClock';

const statsEndpoint = 'https://stats.example.test';
let stats: typeof import('@/lib/visitStats');

beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_STATS_API_URL', statsEndpoint);
  vi.useFakeTimers({ now: new Date('2026-12-17T04:00:00Z') });
  localStorage.clear();
  sessionStorage.clear();
  stats = await import('@/lib/visitStats');
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function hitResponse(counted = true, retryAfterMs = VISIT_WINDOW_MS) {
  return Response.json({ ok: true, counted, retryAfterMs });
}

describe('全网访问统计', () => {
  it('同一标签页可上报不同账号，同一账号只在服务端窗口到期后再次上报', async () => {
    const fetch = vi.fn(async () => hitResponse());
    vi.stubGlobal('fetch', fetch);

    await stats.recordGlobalVisit('account-a');
    await stats.recordGlobalVisit('account-b');
    await vi.advanceTimersByTimeAsync(VISIT_WINDOW_MS - 1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch.mock.calls).toHaveLength(2);
    expect(fetch).toHaveBeenNthCalledWith(2, `${statsEndpoint}/v1/hit`, expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer account-b' }),
    }));

    await vi.advanceTimersByTimeAsync(1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch.mock.calls).toHaveLength(3);
  });

  it('跨标签页被服务端去重时只等原窗口的剩余时间', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(hitResponse(false, 2 * 60_000))
      .mockResolvedValueOnce(hitResponse());
    vi.stubGlobal('fetch', fetch);

    await stats.recordGlobalVisit('account-a');
    await vi.advanceTimersByTimeAsync(2 * 60_000 - 1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('网络短暂失败后自动重试同一访问，多个触发合并为一个在途请求', async () => {
    const fetch = vi.fn()
      .mockRejectedValueOnce(new TypeError('network unavailable'))
      .mockResolvedValueOnce(hitResponse());
    vi.stubGlobal('fetch', fetch);

    await Promise.all([stats.recordGlobalVisit('account-a'), stats.recordGlobalVisit('account-a')]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const originalBody = fetch.mock.calls[0][1].body;
    await vi.advanceTimersByTimeAsync(2_000);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][1].body).toBe(originalBody);
  });

  it('恢复联网时补报待发送访问，离开账号后清理待重试的请求', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetch = vi.fn().mockRejectedValueOnce(new TypeError('temporary failure'));
    vi.stubGlobal('fetch', fetch);
    const stop = stats.enableVisitRecovery('account-a');

    await stats.recordGlobalVisit('account-a');
    expect(fetch).not.toHaveBeenCalled();

    onLine.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(fetch).toHaveBeenCalledTimes(1);

    stop();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('等待当前访问上报后再读取统计，并绕过 HTTP 缓存', async () => {
    let finishHit!: (response: Response) => void;
    const fetch = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(resolve => { finishHit = resolve; }))
      .mockResolvedValueOnce(Response.json({ today: { visits: 5 } }));
    vi.stubGlobal('fetch', fetch);

    const hit = stats.recordGlobalVisit('account-a');
    const summary = stats.fetchVisitStats(7, 'account-a');
    expect(fetch).toHaveBeenCalledTimes(1);
    finishHit(hitResponse());

    await hit;
    expect((await summary).summary.todayVisits).toBe(5);
    expect(fetch).toHaveBeenLastCalledWith(`${statsEndpoint}/v1/summary?days=7`, expect.objectContaining({
      cache: 'no-store',
    }));
  });

  it('响应缺少 retryAfterMs 时按完整窗口兜底，不会每次触发都重发', async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true, counted: false }));
    vi.stubGlobal('fetch', fetch);

    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(VISIT_WINDOW_MS - 1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('4xx 响应后一个窗口内不再重发上报', async () => {
    const fetch = vi.fn(async () => new Response('{"ok":false}', { status: 401 }));
    vi.stubGlobal('fetch', fetch);

    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(VISIT_WINDOW_MS - 1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    await stats.recordGlobalVisit('account-a');
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

it('本机统计按北京时间午夜分日，时间显示采用 00–23 时', async () => {
  vi.setSystemTime(new Date('2026-12-16T15:59:59Z'));
  await stats.recordVisit('/before-midnight');
  vi.setSystemTime(new Date('2026-12-16T16:00:00Z'));
  await stats.recordVisit('/after-midnight');
  const result = await stats.fetchVisitStats(2);
  expect(result.trend.map(({ date, visits }) => [date, visits])).toEqual([
    ['2026-12-16', 1],
    ['2026-12-17', 1],
  ]);
  expect(stats.formatVisitTime('2026-12-16T16:00:00Z')).toContain('00:00:00');
  expect(stats.formatVisitTime('2026-12-17T07:08:09Z')).toContain('15:08:09');
});
