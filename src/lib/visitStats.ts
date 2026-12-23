// 访问统计：全网统一访问量 + 本机访问量兜底
// 全网数据存放于 Cloudflare Durable Object。
import { shiftVisitDay, visitDay, VISIT_TIME_ZONE, VISIT_WINDOW_MS } from '../../shared/visitStatsClock';

const STORE_KEY = 'visit_stats_local';
const LAST_VISIT_KEY = 'visit_last_path';
const VISIT_DEBOUNCE_MS = 2000;

const REMOTE_CACHE_KEY = 'visit_stats_global_cache_v3';
const HIT_TIMEOUT_MS = 10_000;
const RETRY_DELAYS_MS = [2_000, 10_000, 30_000];
const MAX_PENDING_AGE_MS = 24 * 60 * 60 * 1000;
const reportTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: VISIT_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

const STATS_API_URL = (import.meta.env.VITE_STATS_API_URL || '').trim().replace(/\/+$/, '');

interface VisitDayRecord {
  pv: number;
}

interface VisitStore {
  deviceId: string;
  days: Record<string, VisitDayRecord>;
}

interface GlobalSummaryPayload {
  generatedAt?: string;
  today?: { visits?: number };
  period?: { days?: number; visits?: number; activeDays?: number };
  total?: { visits?: number; activeDays?: number };
  days?: Array<{ date?: string; visits?: number }>;
}

interface GlobalCache {
  savedAt: string;
  days: number;
  trend: DailyStats[];
  summary: VisitSummary;
}

export interface DailyStats {
  date: string;
  label: string;
  visits: number;
}

export interface VisitSummary {
  todayVisits: number;
  periodVisits: number;
  allTimeVisits: number;
  activeDays: number;
}

export type VisitStatsSource = 'global' | 'global-cache' | 'local';

export interface VisitStatsResult {
  trend: DailyStats[];
  summary: VisitSummary;
  source: VisitStatsSource;
  updatedAt?: string;
}

function loadStore(): VisitStore {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<VisitStore>;
      if (parsed && typeof parsed === 'object') {
        return {
          deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : genDeviceId(),
          days: parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
        };
      }
    }
  } catch { /* ignore */ }
  return { deviceId: genDeviceId(), days: {} };
}

function genDeviceId(): string {
  return `d_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function saveStore(store: VisitStore): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch { /* ignore */ }
}

export function formatVisitTime(timestamp: string): string {
  return reportTimeFormatter.format(new Date(timestamp));
}

function toCount(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(number) && number >= 0 ? Math.floor(number) : 0;
}

function labelForDate(date: string): string {
  const [, month, day] = date.split('-');
  return month && day ? `${Number(month)}/${Number(day)}` : date;
}

// ── 本机访问记录 ─────────────────────────────────────────────────────────
export async function recordVisit(pagePath?: string): Promise<void> {
  try {
    const path = pagePath ?? (typeof location !== 'undefined' ? location.pathname || '/' : '/');

    try {
      const last = sessionStorage.getItem(LAST_VISIT_KEY);
      if (last) {
        const [lastPath, lastTime] = last.split('|');
        if (lastPath === path && Date.now() - parseInt(lastTime, 10) < VISIT_DEBOUNCE_MS) {
          return;
        }
      }
      sessionStorage.setItem(LAST_VISIT_KEY, `${path}|${Date.now()}`);
    } catch {
      // sessionStorage 不可用时忽略节流
    }

    const store = loadStore();
    const key = visitDay();
    const day = store.days[key] ?? { pv: 0 };
    day.pv += 1;
    store.days[key] = day;
    saveStore(store);
  } catch (error) {
    console.warn('[visitStats] recordVisit 失败:', error);
  }
}

// ── 全网访问上报 ─────────────────────────────────────────────────────────
interface VisitReporter {
  inFlight?: Promise<void>;
  pending?: { id: string; createdAt: number };
  eligibleAt: number;
  retries: number;
  retryTimer?: ReturnType<typeof setTimeout>;
}

const visitReporters = new Map<string, VisitReporter>();

function clearVisitRetry(reporter: VisitReporter): void {
  clearTimeout(reporter.retryTimer);
  reporter.retryTimer = undefined;
}

export function enableVisitRecovery(token: string): () => void {
  const onOnline = () => {
    const reporter = visitReporters.get(token);
    if (!reporter?.pending) return;
    clearVisitRetry(reporter);
    reporter.retries = 0;
    void recordGlobalVisit(token);
  };
  window.addEventListener('online', onOnline);
  return () => {
    window.removeEventListener('online', onOnline);
    const reporter = visitReporters.get(token);
    if (reporter) clearVisitRetry(reporter);
    visitReporters.delete(token);
  };
}

function scheduleVisitRetry(token: string, reporter: VisitReporter): void {
  const delay = RETRY_DELAYS_MS[reporter.retries];
  if (delay === undefined || navigator.onLine === false || visitReporters.get(token) !== reporter) return;
  reporter.retries += 1;
  reporter.retryTimer = setTimeout(() => {
    reporter.retryTimer = undefined;
    void recordGlobalVisit(token);
  }, delay);
}

async function submitVisit(token: string, reporter: VisitReporter, visitId: string): Promise<void> {
  // 以请求发出时的单调时钟为起点，网络往返时间不会把服务端剩余窗口延长。
  const startedAt = performance.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), HIT_TIMEOUT_MS);
  try {
    const response = await fetch(`${STATS_API_URL}/v1/hit`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ visitId }),
      credentials: 'omit',
      keepalive: true,
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status >= 500 || response.status === 408 || response.status === 429) {
        scheduleVisitRetry(token, reporter);
        return;
      }
      // 其它 4xx（Token 失效、请求被拒等）重试也不会成功：冷却一个窗口，避免每次触发都重复请求。
      reporter.eligibleAt = startedAt + VISIT_WINDOW_MS;
    } else {
      const result = await response.json() as { ok?: boolean; retryAfterMs?: number };
      if (!result.ok) throw new Error('访问上报尚未确认');
      // 服务端未返回 retryAfterMs（旧版 Worker）时按完整窗口兜底，避免每次路由切换都重新上报。
      const delay = typeof result.retryAfterMs === 'number' ? toCount(result.retryAfterMs) : VISIT_WINDOW_MS;
      reporter.eligibleAt = startedAt + Math.min(delay, VISIT_WINDOW_MS);
    }
    reporter.pending = undefined;
    reporter.retries = 0;
  } catch {
    scheduleVisitRetry(token, reporter);
  } finally {
    clearTimeout(timeout);
  }
}

export async function recordGlobalVisit(token?: string | null): Promise<void> {
  if (!token || !STATS_API_URL) return;

  let reporter = visitReporters.get(token);
  if (!reporter) {
    reporter = { eligibleAt: 0, retries: 0 };
    visitReporters.set(token, reporter);
  }
  if (reporter.inFlight) return reporter.inFlight;
  if (performance.now() < reporter.eligibleAt || reporter.retryTimer !== undefined) return;

  const now = Date.now();
  if (!reporter.pending || now - reporter.pending.createdAt >= MAX_PENDING_AGE_MS) {
    reporter.pending = { id: crypto.randomUUID(), createdAt: now };
    reporter.retries = 0;
  }
  if (navigator.onLine === false) return;

  reporter.inFlight = submitVisit(token, reporter, reporter.pending.id);
  try {
    await reporter.inFlight;
  } finally {
    reporter.inFlight = undefined;
  }
}

// ── 全网统计读取 ─────────────────────────────────────────────────────────
function readGlobalCache(): GlobalCache | null {
  try {
    const raw = localStorage.getItem(REMOTE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GlobalCache>;
    if (
      !parsed ||
      typeof parsed.savedAt !== 'string' ||
      typeof parsed.days !== 'number' ||
      !Array.isArray(parsed.trend) ||
      !parsed.summary
    ) {
      return null;
    }
    return parsed as GlobalCache;
  } catch {
    return null;
  }
}

function writeGlobalCache(days: number, trend: DailyStats[], summary: VisitSummary, updatedAt: string): void {
  try {
    localStorage.setItem(
      REMOTE_CACHE_KEY,
      JSON.stringify({ savedAt: new Date().toISOString(), days, trend, summary, updatedAt }),
    );
  } catch { /* ignore */ }
}

async function fetchGlobalVisitStats(token: string, days: number): Promise<VisitStatsResult> {
  await visitReporters.get(token)?.inFlight;
  const response = await fetch(`${STATS_API_URL}/v1/summary?days=${days}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
    credentials: 'omit',
    cache: 'no-store',
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const payload = (await response.json()) as GlobalSummaryPayload;
  const trend = (payload.days ?? [])
    .filter((item): item is { date: string; visits?: number } => typeof item?.date === 'string')
    .map((item) => ({
      date: item.date,
      label: labelForDate(item.date),
      visits: toCount(item.visits),
    }));

  const summary: VisitSummary = {
    todayVisits: toCount(payload.today?.visits),
    periodVisits: toCount(payload.period?.visits),
    allTimeVisits: toCount(payload.total?.visits),
    activeDays: toCount(payload.total?.activeDays),
  };
  const updatedAt = payload.generatedAt || new Date().toISOString();
  writeGlobalCache(days, trend, summary, updatedAt);

  return { trend, summary, source: 'global', updatedAt };
}

// ── 本机统计读取 ─────────────────────────────────────────────────────────
function fetchLocalVisitStats(days: number): VisitStatsResult {
  const store = loadStore();
  const today = visitDay();
  const trend: DailyStats[] = [];
  let periodVisits = 0;
  let allTimeVisits = 0;
  let activeDays = 0;

  for (const day of Object.values(store.days)) {
    allTimeVisits += day.pv;
    if (day.pv > 0) activeDays += 1;
  }

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const key = shiftVisitDay(today, -offset);
    const visits = store.days[key]?.pv ?? 0;
    periodVisits += visits;
    trend.push({
      date: key,
      label: labelForDate(key),
      visits,
    });
  }

  const todayVisits = store.days[today]?.pv ?? 0;

  return {
    trend,
    summary: {
      todayVisits,
      periodVisits,
      allTimeVisits,
      activeDays,
    },
    source: 'local',
  };
}

// ── 对外读取入口 ─────────────────────────────────────────────────────────
export async function fetchVisitStats(days = 7, token?: string | null): Promise<VisitStatsResult> {
  const local = fetchLocalVisitStats(days);
  if (!token || !STATS_API_URL) return local;

  try {
    return await fetchGlobalVisitStats(token, days);
  } catch (error) {
    console.warn('[visitStats] 全网统计读取失败，使用缓存或本地数据:', error);
    const cached = readGlobalCache();
    if (cached && cached.days === days) {
      return {
        trend: cached.trend,
        summary: cached.summary,
        source: 'global-cache',
        updatedAt: cached.savedAt,
      };
    }
    return local;
  }
}