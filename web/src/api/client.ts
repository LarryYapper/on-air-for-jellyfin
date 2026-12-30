import { pauseImagePreloading, resumeImagePreloading } from '../core/imagePreloader';
import { getLocalDateString, getLocalHour, getTzOffsetMinutes } from '../core/time';
import type {
  AdminTmdbResponse,
  CreateExternalShowRequest,
  DayPlanItem,
  DayPlanResponse,
  ExternalTmdbSearchResult,
  JellyfinLibraryView,
  LibraryMovieItem,
  LibraryShowSearchItem,
  MovieSortBy,
  MoviesPlanResponse,
  OnboardingApplyRequest,
  OnboardingDiscoveryResponse,
  ShowSortBy,
  ShowStatus,
  UpsertShowRequest,
  UserPreferences,
  WeekPlanResponse,
} from '../core/types';

export interface StandaloneItemHandlers {
  onOpen?: (itemId: string, item?: DayPlanItem) => void;
  onPlay?: (itemId: string, item?: DayPlanItem) => void;
}

let standaloneItemHandlers: StandaloneItemHandlers | null = null;

export function registerStandaloneItemHandlers(handlers: StandaloneItemHandlers | null): void {
  standaloneItemHandlers = handlers;
}

interface JellyfinApiClient {
  serverAddress?: () => string;
  accessToken?: () => string;
  getCurrentUserId?: () => string;
  serverId?: () => string;
  getUrl?: (name: string, params?: Record<string, string>) => string;
}

declare global {
  interface Window {
    ApiClient?: JellyfinApiClient;
    Dashboard?: { navigate?: (url: string) => void };
    Emby?: { Page?: { showItem?: (id: string, serverId?: string) => void } };
    __onAirLoaded?: boolean;
  }
}

export function getJellyfinApiClient(): JellyfinApiClient | null {
  return window.ApiClient ?? null;
}

export function isJellyfinAuthenticated(): boolean {
  const client = getJellyfinApiClient();
  if (!client) return false;
  try {
    return Boolean(client.accessToken?.() && client.getCurrentUserId?.());
  } catch {
    return false;
  }
}

function getBaseUrl(): string {
  const client = getJellyfinApiClient();
  try {
    const addr = client?.serverAddress?.();
    if (addr) {
      return addr.replace(/\/+$/, '');
    }
  } catch {
    // Fallback to origin.
  }
  return window.location.origin;
}

function buildAuthHeaders(): HeadersInit {
  const client = getJellyfinApiClient();
  const token = client?.accessToken?.() ?? '';
  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token) {
    headers['X-Emby-Token'] = token;
    headers['Authorization'] = `MediaBrowser Token="${token}"`;
  }
  return headers;
}

export function buildPosterUrl(itemId: string | null | undefined, imageTag?: string | null, fillWidth = 240): string | null {
  if (!itemId || !imageTag) {
    return null;
  }
  const base = getBaseUrl();
  const params = new URLSearchParams({
    fillWidth: String(fillWidth),
    quality: '90',
    tag: imageTag,
  });
  return `${base}/Items/${encodeURIComponent(itemId)}/Images/Primary?${params.toString()}`;
}

export function buildBackdropUrl(itemId: string | null | undefined, imageTag?: string | null, fillWidth = 1280): string | null {
  if (!itemId || !imageTag) {
    return null;
  }
  const base = getBaseUrl();
  const params = new URLSearchParams({
    fillWidth: String(fillWidth),
    quality: '85',
    tag: imageTag,
  });
  return `${base}/Items/${encodeURIComponent(itemId)}/Images/Backdrop/0?${params.toString()}`;
}

function openExternalShowUrl(url: string | null | undefined): boolean {
  const trimmed = (url ?? '').trim();
  if (!trimmed) return false;
  const win = window as unknown as { __onAirDesktop?: { openExternalUrl?: (u: string) => Promise<void> } };
  if (win.__onAirDesktop?.openExternalUrl) {
    void win.__onAirDesktop.openExternalUrl(trimmed);
    return true;
  }
  window.open(trimmed, '_blank', 'noopener,noreferrer');
  return true;
}

export function openJellyfinItem(itemId: string, item?: DayPlanItem): void {
  if (item?.isExternal) {
    openExternalShowUrl(item.externalUrl);
    return;
  }
  if (standaloneItemHandlers?.onOpen) {
    standaloneItemHandlers.onOpen(itemId, item);
    return;
  }
  const client = getJellyfinApiClient();
  const serverId = client?.serverId?.() ?? '';
  if (window.Emby?.Page?.showItem) {
    window.Emby.Page.showItem(itemId, serverId || undefined);
    return;
  }
  const route = serverId
    ? `details?id=${encodeURIComponent(itemId)}&serverId=${encodeURIComponent(serverId)}`
    : `details?id=${encodeURIComponent(itemId)}`;
  if (window.Dashboard?.navigate) {
    window.Dashboard.navigate(route);
    return;
  }
  window.location.hash = `#!/${route}`;
}

export function playJellyfinItem(itemId: string, item?: DayPlanItem): void {
  if (item?.isExternal) {
    openExternalShowUrl(item.externalUrl);
    return;
  }
  if (standaloneItemHandlers?.onPlay) {
    standaloneItemHandlers.onPlay(itemId, item);
    return;
  }
  // Attempt native Jellyfin playbackManager if available via require/window, else open details.
  const win = window as unknown as Record<string, unknown>;
  const req = win['require'] as ((deps: string[], cb: (pm: { play?: (opts: { ids: string[]; serverId?: string }) => void }) => void) => void) | undefined;
  const serverId = getJellyfinApiClient()?.serverId?.() ?? undefined;

  if (typeof req === 'function') {
    try {
      req(['playbackManager'], (playbackManager) => {
        if (playbackManager && typeof playbackManager.play === 'function') {
          playbackManager.play({ ids: [itemId], serverId });
        } else {
          openJellyfinItem(itemId, item);
        }
      });
      return;
    } catch {
      // Fall back to details page cleanly.
    }
  }

  openJellyfinItem(itemId, item);
}

/**
 * Marks a Jellyfin item (episode or movie) as watched or unwatched directly via Jellyfin's
 * PlayedItems endpoint (`POST`/`DELETE Users/{userId}/PlayedItems/{itemId}`).
 */
export async function setJellyfinItemPlayed(itemId: string, played: boolean): Promise<void> {
  const userId = getJellyfinApiClient()?.getCurrentUserId?.();
  if (!userId) {
    throw new Error('Cannot update watched state: Jellyfin user is not signed in.');
  }
  const url = `${getBaseUrl()}/Users/${encodeURIComponent(userId)}/PlayedItems/${encodeURIComponent(itemId)}`;
  const pauseToken = `jf-played-${++activeMutationCounter}`;
  pauseImagePreloading(pauseToken);
  try {
    const response = await fetch(url, {
      method: played ? 'POST' : 'DELETE',
      headers: buildAuthHeaders(),
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} updating played status for ${itemId}`);
    }
  } finally {
    resumeImagePreloading(pauseToken);
  }
}

let activeMutationCounter = 0;

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${getBaseUrl()}/${path.replace(/^\/+/, '')}`;
  const method = (init.method ?? 'GET').toUpperCase();
  const isMutation = method !== 'GET';
  const pauseToken = isMutation ? `api-mut-${++activeMutationCounter}` : null;
  if (pauseToken) {
    pauseImagePreloading(pauseToken);
  }

  const headers: Record<string, string> = {
    ...(buildAuthHeaders() as Record<string, string>),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const response = await fetch(url, { cache: 'no-store', ...init, headers });
    if (!response.ok) {
      let detail = '';
      try {
        const errBody = (await response.json()) as { error?: string; title?: string; detail?: string };
        detail = errBody?.error ?? errBody?.detail ?? errBody?.title ?? '';
      } catch {
        // Ignore non-JSON error body.
      }
      throw new Error(detail ? `HTTP ${response.status}: ${detail}` : `HTTP ${response.status} on ${path}`);
    }
    return (await response.json()) as T;
  } finally {
    if (pauseToken) {
      resumeImagePreloading(pauseToken);
    }
  }
}

function localContextParams(): URLSearchParams {
  const now = new Date();
  return new URLSearchParams({
    localDate: getLocalDateString(now),
    localHour: String(getLocalHour(now)),
    tzOffsetMinutes: String(getTzOffsetMinutes(now)),
  });
}

// Stale-while-revalidate caches (5-minute memory) so switching TV Shows <-> Movies is 0ms instant
// with zero loading spinner flashes and no redundant fetches.
interface CachedPlan<T> {
  data: T;
  fetchedAt: number;
  stale: boolean;
}

const PLAN_CACHE_TTL_MS = 5 * 60_000;
const DEFAULT_REVALIDATE_AGE_MS = 60_000;
const SEARCH_CACHE_TTL_MS = 5 * 60_000;

let cachedWeekPlan: CachedPlan<WeekPlanResponse> | null = null;
const cachedOffsetWeekPlans = new Map<string, CachedPlan<WeekPlanResponse>>();
let cachedMoviesPlan: CachedPlan<MoviesPlanResponse> | null = null;
let cachedLibraryViews: { items: JellyfinLibraryView[]; fetchedAt: number } | null = null;
const showSearchCache = new Map<string, { items: LibraryShowSearchItem[]; fetchedAt: number }>();
const movieSearchCache = new Map<string, { items: LibraryMovieItem[]; fetchedAt: number }>();

function trimSearchCache<T>(map: Map<string, T>, max = 24): void {
  if (map.size <= max) return;
  const firstKey = map.keys().next().value;
  if (firstKey !== undefined) map.delete(firstKey);
}

function markWeekPlanStale(): void {
  if (cachedWeekPlan) {
    cachedWeekPlan.stale = true;
  }
  cachedOffsetWeekPlans.clear();
}

function markMoviesPlanStale(): void {
  if (cachedMoviesPlan) {
    cachedMoviesPlan.stale = true;
  }
}

export const onAirApi = {
  peekWeekPlan(localDateOverride?: string): WeekPlanResponse | null {
    const key = localDateOverride?.trim();
    if (key) {
      const entry = cachedOffsetWeekPlans.get(key);
      if (!entry) return null;
      if (Date.now() - entry.fetchedAt > PLAN_CACHE_TTL_MS) {
        cachedOffsetWeekPlans.delete(key);
        return null;
      }
      return entry.data;
    }
    if (!cachedWeekPlan) return null;
    if (Date.now() - cachedWeekPlan.fetchedAt > PLAN_CACHE_TTL_MS) {
      cachedWeekPlan = null;
      return null;
    }
    return cachedWeekPlan.data;
  },

  isWeekPlanFresh(maxAgeMs = DEFAULT_REVALIDATE_AGE_MS): boolean {
    if (!cachedWeekPlan || cachedWeekPlan.stale) return false;
    return Date.now() - cachedWeekPlan.fetchedAt < maxAgeMs;
  },

  peekMoviesPlan(): MoviesPlanResponse | null {
    if (!cachedMoviesPlan) return null;
    if (Date.now() - cachedMoviesPlan.fetchedAt > PLAN_CACHE_TTL_MS) {
      cachedMoviesPlan = null;
      return null;
    }
    return cachedMoviesPlan.data;
  },

  isMoviesPlanFresh(maxAgeMs = DEFAULT_REVALIDATE_AGE_MS): boolean {
    if (!cachedMoviesPlan || cachedMoviesPlan.stale) return false;
    return Date.now() - cachedMoviesPlan.fetchedAt < maxAgeMs;
  },

  invalidateCaches(): void {
    cachedWeekPlan = null;
    cachedOffsetWeekPlans.clear();
    cachedMoviesPlan = null;
    showSearchCache.clear();
    movieSearchCache.clear();
  },

  getStatus(): Promise<{ version?: string; tmdbConfigured?: boolean }> {
    return requestJson<{ version?: string; tmdbConfigured?: boolean }>('OnAir/Status');
  },

  getDayPlan(): Promise<DayPlanResponse> {
    return requestJson<DayPlanResponse>(`OnAir/Plan/Day?${localContextParams().toString()}`);
  },

  async getWeekPlan(localDateOverride?: string): Promise<WeekPlanResponse> {
    const params = localContextParams();
    const key = localDateOverride?.trim();
    if (key) {
      params.set('localDate', key);
    }
    const res = await requestJson<WeekPlanResponse>(`OnAir/Plan/Week?${params.toString()}`);
    if (key) {
      cachedOffsetWeekPlans.set(key, { data: res, fetchedAt: Date.now(), stale: false });
      if (cachedOffsetWeekPlans.size > 8) {
        const oldest = cachedOffsetWeekPlans.keys().next().value;
        if (oldest !== undefined) cachedOffsetWeekPlans.delete(oldest);
      }
    } else {
      cachedWeekPlan = { data: res, fetchedAt: Date.now(), stale: false };
    }
    return res;
  },

  async upsertShow(seriesId: string, body: UpsertShowRequest): Promise<WeekPlanResponse> {
    const res = await requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}?${localContextParams().toString()}`,
      { method: 'PUT', body: JSON.stringify(body) },
    );
    cachedWeekPlan = { data: res, fetchedAt: Date.now(), stale: false };
    cachedOffsetWeekPlans.clear();
    markMoviesPlanStale();
    showSearchCache.clear();
    return res;
  },

  async updateShowStatus(seriesId: string, status: ShowStatus): Promise<WeekPlanResponse> {
    const res = await requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}/Status?${localContextParams().toString()}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    );
    cachedWeekPlan = { data: res, fetchedAt: Date.now(), stale: false };
    cachedOffsetWeekPlans.clear();
    markMoviesPlanStale();
    showSearchCache.clear();
    return res;
  },

  setShowStatus(seriesId: string, status: ShowStatus): Promise<WeekPlanResponse> {
    return this.updateShowStatus(seriesId, status);
  },

  async dismissUnassignedShow(seriesId: string): Promise<WeekPlanResponse> {
    const res = await requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}/DismissUnassigned?${localContextParams().toString()}`,
      { method: 'POST' },
    );
    cachedWeekPlan = { data: res, fetchedAt: Date.now(), stale: false };
    showSearchCache.clear();
    return res;
  },

  async deleteShow(seriesId: string): Promise<WeekPlanResponse> {
    const res = await requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}?${localContextParams().toString()}`,
      { method: 'DELETE' },
    );
    cachedWeekPlan = { data: res, fetchedAt: Date.now(), stale: false };
    cachedOffsetWeekPlans.clear();
    markMoviesPlanStale();
    showSearchCache.clear();
    return res;
  },

  async getLibraryViews(force = false): Promise<JellyfinLibraryView[]> {
    if (!force && cachedLibraryViews && Date.now() - cachedLibraryViews.fetchedAt < 2 * 60_000) {
      return cachedLibraryViews.items;
    }
    const items = await requestJson<JellyfinLibraryView[]>('OnAir/Library/Views');
    cachedLibraryViews = { items, fetchedAt: Date.now() };
    return items;
  },

  async updateExcludedBrowseLibraries(excludedLibraryIds: string[]): Promise<JellyfinLibraryView[]> {
    const items = await requestJson<JellyfinLibraryView[]>('OnAir/Library/ExcludedViews', {
      method: 'PUT',
      body: JSON.stringify({ excludedLibraryIds }),
    });
    cachedLibraryViews = { items, fetchedAt: Date.now() };
    showSearchCache.clear();
    movieSearchCache.clear();
    return items;
  },

  async searchShows(
    query: string,
    limit = 25,
    signalOrOpts?:
      | AbortSignal
      | {
          unwatchedOnly?: boolean;
          excludeTracked?: boolean;
          sortBy?: ShowSortBy;
          skip?: number;
          signal?: AbortSignal;
        },
  ): Promise<LibraryShowSearchItem[]> {
    const opts =
      signalOrOpts && 'aborted' in signalOrOpts
        ? { signal: signalOrOpts }
        : (signalOrOpts ?? {});
    const unwatchedOnly = Boolean(opts.unwatchedOnly);
    const excludeTracked = Boolean(opts.excludeTracked);
    const sortBy: ShowSortBy = opts.sortBy ?? (query.trim() ? 'name' : 'dateAdded');
    const skip = Math.max(0, opts.skip ?? 0);

    const key = `${query.trim().toLowerCase()}|${limit}|${skip}|${unwatchedOnly ? 'u' : 'a'}|${excludeTracked ? 'et' : 'it'}|${sortBy}`;
    const hit = showSearchCache.get(key);
    if (hit && Date.now() - hit.fetchedAt < SEARCH_CACHE_TTL_MS) {
      return hit.items;
    }
    const params = new URLSearchParams({ query, limit: String(limit) });
    if (unwatchedOnly) params.set('unwatchedOnly', 'true');
    if (excludeTracked) params.set('excludeTracked', 'true');
    if (sortBy) params.set('sortBy', sortBy);
    if (skip > 0) params.set('skip', String(skip));

    const items = await requestJson<LibraryShowSearchItem[]>(`OnAir/Library/Shows?${params.toString()}`, {
      signal: opts.signal,
    });
    showSearchCache.set(key, { items, fetchedAt: Date.now() });
    trimSearchCache(showSearchCache);
    return items;
  },

  async searchMovies(
    query: string,
    limit = 36,
    signalOrOpts?:
      | AbortSignal
      | {
          unwatchedOnly?: boolean;
          excludePlanned?: boolean;
          sortBy?: MovieSortBy;
          skip?: number;
          signal?: AbortSignal;
        },
  ): Promise<LibraryMovieItem[]> {
    const opts =
      signalOrOpts && 'aborted' in signalOrOpts
        ? { signal: signalOrOpts }
        : (signalOrOpts ?? {});
    const unwatchedOnly = Boolean(opts.unwatchedOnly);
    const excludePlanned = opts.excludePlanned ?? (unwatchedOnly && !query.trim());
    const sortBy: MovieSortBy = opts.sortBy ?? 'dateAdded';
    const skip = Math.max(0, opts.skip ?? 0);

    const key = `${query.trim().toLowerCase()}|${limit}|${skip}|${unwatchedOnly ? 'u' : 'a'}|${excludePlanned ? 'ep' : 'ip'}|${sortBy}`;
    const hit = movieSearchCache.get(key);
    if (hit && Date.now() - hit.fetchedAt < SEARCH_CACHE_TTL_MS) {
      return hit.items;
    }
    const params = localContextParams();
    params.set('query', query);
    params.set('limit', String(limit));
    if (unwatchedOnly) params.set('unwatchedOnly', 'true');
    if (excludePlanned) params.set('excludePlanned', 'true');
    if (sortBy) params.set('sortBy', sortBy);
    if (skip > 0) params.set('skip', String(skip));

    const items = await requestJson<LibraryMovieItem[]>(`OnAir/Library/Movies?${params.toString()}`, {
      signal: opts.signal,
    });
    movieSearchCache.set(key, { items, fetchedAt: Date.now() });
    trimSearchCache(movieSearchCache);
    return items;
  },

  async searchExternalShows(query: string): Promise<ExternalTmdbSearchResult[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const params = new URLSearchParams({ query: trimmed });
    return requestJson<ExternalTmdbSearchResult[]>(`OnAir/External/Search?${params.toString()}`);
  },

  async createExternalShow(body: CreateExternalShowRequest): Promise<WeekPlanResponse> {
    const res = await requestJson<WeekPlanResponse>(
      `OnAir/External/Shows?${localContextParams().toString()}`,
      { method: 'POST', body: JSON.stringify(body) },
    );
    cachedWeekPlan = { data: res, fetchedAt: Date.now(), stale: false };
    cachedOffsetWeekPlans.clear();
    markMoviesPlanStale();
    return res;
  },

  async setExternalShowWatched(seriesId: string, watched: boolean): Promise<void> {
    const params = localContextParams();
    params.set('watched', String(watched));
    await requestJson<{ seriesId: string; watched: boolean }>(
      `OnAir/External/Shows/${encodeURIComponent(seriesId)}/Watched?${params.toString()}`,
      { method: 'POST' },
    );
    markWeekPlanStale();
  },

  async setShowPlayed(seriesId: string, played: boolean): Promise<void> {
    try {
      await requestJson<{ seriesId: string; played: boolean }>(
        `OnAir/Library/Shows/${encodeURIComponent(seriesId)}/Played`,
        { method: 'POST', body: JSON.stringify({ played }) },
      );
    } catch {
      await setJellyfinItemPlayed(seriesId, played);
    }
    showSearchCache.clear();
    markWeekPlanStale();
  },

  async getMoviesPlan(): Promise<MoviesPlanResponse> {
    const res = await requestJson<MoviesPlanResponse>(`OnAir/Movies?${localContextParams().toString()}`);
    cachedMoviesPlan = { data: res, fetchedAt: Date.now(), stale: false };
    return res;
  },

  async addToWatchlist(movieId: string): Promise<MoviesPlanResponse> {
    const res = await requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Watchlist/${encodeURIComponent(movieId)}?${localContextParams().toString()}`,
      { method: 'PUT' },
    );
    cachedMoviesPlan = { data: res, fetchedAt: Date.now(), stale: false };
    movieSearchCache.clear();
    return res;
  },

  async removeFromWatchlist(movieId: string): Promise<MoviesPlanResponse> {
    const res = await requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Watchlist/${encodeURIComponent(movieId)}?${localContextParams().toString()}`,
      { method: 'DELETE' },
    );
    cachedMoviesPlan = { data: res, fetchedAt: Date.now(), stale: false };
    movieSearchCache.clear();
    return res;
  },

  async scheduleMovie(
    movieId: string,
    date: string,
    pauseEveningTvOverride?: boolean | null,
  ): Promise<MoviesPlanResponse> {
    const payload: { movieId: string; date: string; pauseEveningTvOverride?: boolean | null } = {
      movieId,
      date,
    };
    if (pauseEveningTvOverride !== undefined) {
      payload.pauseEveningTvOverride = pauseEveningTvOverride;
    }
    const res = await requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Schedule?${localContextParams().toString()}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    );
    cachedMoviesPlan = { data: res, fetchedAt: Date.now(), stale: false };
    markWeekPlanStale();
    movieSearchCache.clear();
    return res;
  },

  async unscheduleMovie(movieId: string, date: string): Promise<MoviesPlanResponse> {
    const params = localContextParams();
    params.set('date', date);
    const res = await requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Schedule/${encodeURIComponent(movieId)}?${params.toString()}`,
      { method: 'DELETE' },
    );
    cachedMoviesPlan = { data: res, fetchedAt: Date.now(), stale: false };
    markWeekPlanStale();
    movieSearchCache.clear();
    return res;
  },

  async setMoviePlayed(movieId: string, played: boolean): Promise<MoviesPlanResponse> {
    try {
      const res = await requestJson<MoviesPlanResponse>(
        `OnAir/Movies/${encodeURIComponent(movieId)}/Played?${localContextParams().toString()}`,
        { method: 'POST', body: JSON.stringify({ played }) },
      );
      cachedMoviesPlan = { data: res, fetchedAt: Date.now(), stale: false };
      markWeekPlanStale();
      movieSearchCache.clear();
      return res;
    } catch {
      // Fallback to Jellyfin's native PlayedItems API so marking watched works even on older plugin builds.
      await setJellyfinItemPlayed(movieId, played);
      markWeekPlanStale();
      movieSearchCache.clear();
      return await this.getMoviesPlan();
    }
  },

  async updatePreferences(preferences: UserPreferences): Promise<UserPreferences> {
    const res = await requestJson<UserPreferences>('OnAir/Preferences', {
      method: 'PUT',
      body: JSON.stringify(preferences),
    });
    markWeekPlanStale();
    markMoviesPlanStale();
    return res;
  },

  getOnboardingCandidates(): Promise<OnboardingDiscoveryResponse> {
    return requestJson<OnboardingDiscoveryResponse>(
      `OnAir/Onboarding/Candidates?${localContextParams().toString()}`,
    );
  },

  async completeOnboarding(body: OnboardingApplyRequest): Promise<DayPlanResponse> {
    const res = await requestJson<DayPlanResponse>(
      `OnAir/Onboarding/Complete?${localContextParams().toString()}`,
      { method: 'POST', body: JSON.stringify(body) },
    );
    this.invalidateCaches();
    return res;
  },

  dismissOnboarding(): Promise<{ dismissed: boolean }> {
    return requestJson<{ dismissed: boolean }>('OnAir/Onboarding/Dismiss', {
      method: 'POST',
    });
  },

  dismissWaitingAlert(seriesId: string, episodeCode?: string | null): Promise<{ dismissed: boolean }> {
    return requestJson<{ dismissed: boolean }>(
      `OnAir/Waiting/${encodeURIComponent(seriesId)}/DismissAlert`,
      {
        method: 'POST',
        body: JSON.stringify({ episodeCode: episodeCode ?? null }),
      },
    );
  },

  async resetPlan(): Promise<DayPlanResponse> {
    const res = await requestJson<DayPlanResponse>(
      `OnAir/Plan/Reset?${localContextParams().toString()}`,
      { method: 'POST' },
    );
    this.invalidateCaches();
    return res;
  },

  testAndSaveTmdbKey(apiKey: string): Promise<AdminTmdbResponse> {
    return requestJson<AdminTmdbResponse>('OnAir/Admin/Tmdb', {
      method: 'POST',
      body: JSON.stringify({ apiKey }),
    });
  },
};
