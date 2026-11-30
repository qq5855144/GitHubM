import { createStore } from 'zustand/vanilla';
import { getAllStarredRepos } from '@/services/github';
import type { GitHubRepo } from '@/types/types';

export type StarredCard = Pick<GitHubRepo,
  'id' | 'name' | 'full_name' | 'description' | 'language' | 'private' | 'fork'
  | 'stargazers_count' | 'forks_count' | 'pushed_at' | 'updated_at' | 'created_at'
  | 'starred_at' | 'topics'>;

function toStarredCard(repo: GitHubRepo): StarredCard {
  const { id, name, full_name, description, language, private: isPrivate, fork,
    stargazers_count, forks_count, pushed_at, updated_at, created_at, starred_at, topics } = repo;
  return { id, name, full_name, description, language, private: isPrivate, fork,
    stargazers_count, forks_count, pushed_at, updated_at, created_at, starred_at, topics };
}

interface StarredListState {
  repos: StarredCard[] | null;
  fetching: boolean;
  failed: boolean;
  loadedAt: number | null;
}

const INITIAL_STATE: StarredListState = { repos: null, fetching: false, failed: false, loadedAt: null };
const FRESH_TIME_MS = 5 * 60 * 1000;

// A single compact snapshot for the signed-in session. Repository detail caches cannot evict it.
export const starredListStore = createStore<StarredListState>(() => INITIAL_STATE);
let activeRequest: { controller: AbortController; removedIds: Set<number> } | null = null;

export async function loadStarredList({ force = false, returning = false } = {}) {
  if (activeRequest) return;
  const { loadedAt, repos } = starredListStore.getState();
  if (!force && loadedAt !== null && (returning || Date.now() - loadedAt <= FRESH_TIME_MS)) return;

  const request = { controller: new AbortController(), removedIds: new Set<number>() };
  activeRequest = request;
  starredListStore.setState({ fetching: true, failed: false });
  const toCards = (rows: GitHubRepo[]) => rows
    .filter(repo => !request.removedIds.has(repo.id))
    .map(toStarredCard);

  try {
    const data = await getAllStarredRepos('updated', 'desc', (firstPage) => {
      if (activeRequest === request && !repos) starredListStore.setState({ repos: toCards(firstPage) });
    }, request.controller.signal);
    if (activeRequest !== request) return;
    starredListStore.setState({ repos: toCards(data), loadedAt: Date.now() });
  } catch {
    if (activeRequest !== request) return;
    starredListStore.setState(state => ({ repos: state.repos ?? [], failed: true }));
  } finally {
    if (activeRequest === request) {
      activeRequest = null;
      starredListStore.setState({ fetching: false });
    }
  }
}

export function removeStarredRepository(id: number) {
  activeRequest?.removedIds.add(id);
  starredListStore.setState(state => ({ repos: state.repos?.filter(repo => repo.id !== id) ?? null }));
}

export function resetStarredList() {
  activeRequest?.controller.abort();
  activeRequest = null;
  starredListStore.setState(INITIAL_STATE);
}
