import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Link, MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import RouteScrollManager from '@/components/system/RouteScrollManager';
import i18n from '@/i18n';
import { pageCache } from '@/lib/page-cache';
import RepoDetailPage from '@/pages/RepoDetailPage';
import ReposPage from '@/pages/ReposPage';
import StarredPage from '@/pages/StarredPage';
import { getAllStarredRepos, getOpenPullRequestCount, getUserRepos } from '@/services/github';
import { resetStarredList } from '@/stores/starredListStore';
import type { GitHubRepo } from '@/types/types';

vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 1, login: 'octocat' }, token: 'test-token' }),
}));

vi.mock('@/services/github', async importOriginal => ({
  ...await importOriginal<typeof import('@/services/github')>(),
  getAllStarredRepos: vi.fn(),
  getOpenPullRequestCount: vi.fn(),
  getUserRepos: vi.fn(),
}));

function repo(id: number): GitHubRepo {
  const name = `repo-${String(id).padStart(2, '0')}`;
  return {
    id,
    name,
    full_name: `octocat/${name}`,
    owner: { login: 'octocat' },
    stargazers_count: 0,
    forks_count: 0,
    open_issues_count: 0,
    default_branch: 'main',
    pushed_at: '2026-01-01T00:00:00Z',
  } as GitHubRepo;
}

function RepoDetail() {
  const navigate = useNavigate();
  return <button type="button" onClick={() => navigate(-1)}>Back to list</button>;
}

function renderRoutes(path: string, detailPage = <RepoDetail />) {
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(3000);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  render(
    <MemoryRouter>
      <RouteScrollManager />
      <Routes>
        <Route path="/" element={<Link to={path}>Open list</Link>} />
        <Route path="/repos" element={<ReposPage />} />
        <Route path="/starred" element={<StarredPage />} />
        <Route path="/repos/:owner/:repo" element={detailPage} />
      </Routes>
    </MemoryRouter>,
  );
  fireEvent.click(screen.getByRole('link', { name: 'Open list' }));
}

afterEach(() => {
  pageCache.clear();
  sessionStorage.clear();
  resetStarredList();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('restores the expanded repository list after back and continues from the next page', async () => {
  const getRepos = vi.mocked(getUserRepos).mockImplementation(async ({ page = 1 } = {}) => ({
    data: [repo(page)], hasNextPage: page < 3,
  }));
  renderRoutes('/repos');
  await screen.findByText('repo-01');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  fireEvent.click(await screen.findByText('repo-02'));
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60 * 1000);
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));

  expect(await screen.findByText('repo-02')).toBeVisible();
  expect(getRepos).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  expect(await screen.findByText('repo-03')).toBeVisible();
  expect(getRepos).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 }));
  expect(screen.queryByRole('button', { name: i18n.t('加载更多') })).toBeNull();
});

it('reloads previously opened pages automatically if the repository cache was evicted', async () => {
  const getRepos = vi.mocked(getUserRepos).mockReset().mockImplementation(async ({ page = 1 } = {}) => ({
    data: [repo(page)], hasNextPage: page < 3,
  }));
  renderRoutes('/repos');
  await screen.findByText('repo-01');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  fireEvent.click(await screen.findByText('repo-02'));
  pageCache.clear();
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  expect(await screen.findByText('repo-02')).toBeVisible();
  expect(getRepos.mock.calls.map(([options]) => options?.page)).toEqual([1, 2, 1, 2]);
});

it('restores the expanded starred list, search and scroll position after back', async () => {
  const getStarred = vi.mocked(getAllStarredRepos)
    .mockResolvedValue(Array.from({ length: 70 }, (_, index) => repo(index + 1)));
  renderRoutes('/starred');
  await screen.findByText('repo-01');
  const search = screen.getByRole('textbox');
  fireEvent.change(search, { target: { value: 'repo-' } });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));

  vi.stubGlobal('scrollY', 850);
  fireEvent.scroll(window);
  await waitFor(() => expect(sessionStorage.getItem('githubm_scroll_position:/starred')).toBe('850'));
  fireEvent.click(await screen.findByText('repo-45'));
  for (let i = 0; i < 65; i += 1) pageCache.set(`repodetail:${i}`, {});
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 35 * 60 * 1000);
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));

  expect(await screen.findByText('repo-60')).toBeVisible();
  expect(screen.getByRole('textbox')).toHaveValue('repo-');
  expect(screen.queryByText('repo-61')).toBeNull();
  expect(window.scrollTo).toHaveBeenCalledWith({ top: 850, left: 0, behavior: 'auto' });
  expect(getStarred).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  expect(screen.getByText('repo-70')).toBeVisible();
});

it('continues loading later starred pages while repository details are open', async () => {
  const allRepos = Array.from({ length: 140 }, (_, index) => repo(index + 1));
  let finishLoading!: (repos: GitHubRepo[]) => void;
  const result = new Promise<GitHubRepo[]>(resolve => { finishLoading = resolve; });
  const getStarred = vi.mocked(getAllStarredRepos).mockImplementation(async (_sort, _direction, firstPage) => {
    firstPage?.(allRepos.slice(0, 100));
    return result;
  });
  vi.mocked(getOpenPullRequestCount).mockResolvedValue(0);
  pageCache.set('repodetail:octocat/repo-45:default', {
    repo: repo(45), languages: {}, readme: '', commits: [], starred: true,
  });

  renderRoutes('/starred', <RepoDetailPage />);
  await screen.findByText('repo-01');
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  fireEvent.click(screen.getByText('repo-45'));
  const back = await screen.findByRole('button', { name: i18n.t('我的收藏') });
  expect(getStarred.mock.calls[0][3]?.aborted).toBe(false);
  fireEvent.click(back);

  expect(screen.getByText('repo-45')).toBeVisible();
  expect(getStarred).toHaveBeenCalledTimes(1);
  await act(async () => { finishLoading(allRepos); });
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  fireEvent.click(screen.getByRole('button', { name: i18n.t('加载更多') }));
  expect(screen.getByText('repo-105')).toBeVisible();
  expect(getStarred).toHaveBeenCalledTimes(1);
});

it('tracks the main desktop pane independently of the sidebar', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const setupPane = (element: HTMLDivElement | null) => {
    if (!element) return;
    Object.defineProperties(element, {
      scrollHeight: { configurable: true, value: 2400 },
      clientHeight: { configurable: true, value: 600 },
    });
  };

  render(
    <MemoryRouter initialEntries={['/repos']}>
      <aside aria-label="Sidebar" />
      <div data-route-scroll="desktop" ref={setupPane} role="region" aria-label="Main pane">
        <Routes>
          <Route path="/repos" element={<Link to="/repos/octocat/demo">Open repo</Link>} />
          <Route path="/repos/:owner/:repo" element={<RepoDetail />} />
        </Routes>
      </div>
      <RouteScrollManager />
    </MemoryRouter>,
  );

  const pane = screen.getByRole('region', { name: 'Main pane' });
  pane.scrollTop = 750;
  fireEvent.scroll(pane);
  await waitFor(() => expect(sessionStorage.getItem('githubm_scroll_position:/repos')).toBe('750'));
  fireEvent.click(screen.getByRole('link', { name: 'Open repo' }));
  expect(pane.scrollTop).toBe(0);
  const sidebar = screen.getByRole('complementary', { name: 'Sidebar' });
  sidebar.scrollTop = 200;
  fireEvent.scroll(sidebar);
  await act(async () => new Promise<void>(resolve => window.requestAnimationFrame(() => resolve())));
  expect(sessionStorage.getItem('githubm_scroll_position:/repos/octocat/demo')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Back to list' }));
  expect(pane.scrollTop).toBe(750);
  expect(sidebar.scrollTop).toBe(200);
  expect(window.scrollTo).not.toHaveBeenCalled();
});
