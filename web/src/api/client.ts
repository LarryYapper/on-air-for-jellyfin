import { getLocalDateString, getLocalHour, getTzOffsetMinutes } from '../core/time';
import type {
  AdminTmdbResponse,
  DayPlanResponse,
  LibraryMovieItem,
  LibraryShowSearchItem,
  MoviesPlanResponse,
  OnboardingApplyRequest,
  OnboardingDiscoveryResponse,
  ShowStatus,
  UpsertShowRequest,
  UserPreferences,
  WeekPlanResponse,
} from '../core/types';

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

export function openJellyfinItem(itemId: string): void {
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

export function playJellyfinItem(itemId: string): void {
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
          openJellyfinItem(itemId);
        }
      });
      return;
    } catch {
      // Fall back to details page cleanly.
    }
  }

  openJellyfinItem(itemId);
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const url = `${getBaseUrl()}/${path.replace(/^\/+/, '')}`;
  const headers: Record<string, string> = {
    ...(buildAuthHeaders() as Record<string, string>),
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, { ...init, headers });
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
}

function localContextParams(): URLSearchParams {
  const now = new Date();
  return new URLSearchParams({
    localDate: getLocalDateString(now),
    localHour: String(getLocalHour(now)),
    tzOffsetMinutes: String(getTzOffsetMinutes(now)),
  });
}

export const onAirApi = {
  getDayPlan(): Promise<DayPlanResponse> {
    return requestJson<DayPlanResponse>(`OnAir/Plan/Day?${localContextParams().toString()}`);
  },

  getWeekPlan(): Promise<WeekPlanResponse> {
    return requestJson<WeekPlanResponse>(`OnAir/Plan/Week?${localContextParams().toString()}`);
  },

  upsertShow(seriesId: string, body: UpsertShowRequest): Promise<WeekPlanResponse> {
    return requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}?${localContextParams().toString()}`,
      { method: 'PUT', body: JSON.stringify(body) },
    );
  },

  updateShowStatus(seriesId: string, status: ShowStatus): Promise<WeekPlanResponse> {
    return requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}/Status?${localContextParams().toString()}`,
      { method: 'PATCH', body: JSON.stringify({ status }) },
    );
  },

  deleteShow(seriesId: string): Promise<WeekPlanResponse> {
    return requestJson<WeekPlanResponse>(
      `OnAir/Shows/${encodeURIComponent(seriesId)}?${localContextParams().toString()}`,
      { method: 'DELETE' },
    );
  },

  searchShows(query: string, limit = 25): Promise<LibraryShowSearchItem[]> {
    const params = new URLSearchParams({ query, limit: String(limit) });
    return requestJson<LibraryShowSearchItem[]>(`OnAir/Library/Shows?${params.toString()}`);
  },

  searchMovies(query: string, limit = 25): Promise<LibraryMovieItem[]> {
    const params = localContextParams();
    params.set('query', query);
    params.set('limit', String(limit));
    return requestJson<LibraryMovieItem[]>(`OnAir/Library/Movies?${params.toString()}`);
  },

  getMoviesPlan(): Promise<MoviesPlanResponse> {
    return requestJson<MoviesPlanResponse>(`OnAir/Movies?${localContextParams().toString()}`);
  },

  addToWatchlist(movieId: string): Promise<MoviesPlanResponse> {
    return requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Watchlist/${encodeURIComponent(movieId)}?${localContextParams().toString()}`,
      { method: 'PUT' },
    );
  },

  removeFromWatchlist(movieId: string): Promise<MoviesPlanResponse> {
    return requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Watchlist/${encodeURIComponent(movieId)}?${localContextParams().toString()}`,
      { method: 'DELETE' },
    );
  },

  scheduleMovie(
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
    return requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Schedule?${localContextParams().toString()}`,
      { method: 'PUT', body: JSON.stringify(payload) },
    );
  },

  unscheduleMovie(movieId: string, date: string): Promise<MoviesPlanResponse> {
    const params = localContextParams();
    params.set('date', date);
    return requestJson<MoviesPlanResponse>(
      `OnAir/Movies/Schedule/${encodeURIComponent(movieId)}?${params.toString()}`,
      { method: 'DELETE' },
    );
  },

  updatePreferences(preferences: UserPreferences): Promise<UserPreferences> {
    return requestJson<UserPreferences>('OnAir/Preferences', {
      method: 'PUT',
      body: JSON.stringify(preferences),
    });
  },

  getOnboardingCandidates(): Promise<OnboardingDiscoveryResponse> {
    return requestJson<OnboardingDiscoveryResponse>(
      `OnAir/Onboarding/Candidates?${localContextParams().toString()}`,
    );
  },

  completeOnboarding(body: OnboardingApplyRequest): Promise<DayPlanResponse> {
    return requestJson<DayPlanResponse>(
      `OnAir/Onboarding/Complete?${localContextParams().toString()}`,
      { method: 'POST', body: JSON.stringify(body) },
    );
  },

  dismissOnboarding(): Promise<{ dismissed: boolean }> {
    return requestJson<{ dismissed: boolean }>('OnAir/Onboarding/Dismiss', {
      method: 'POST',
    });
  },

  resetPlan(): Promise<DayPlanResponse> {
    return requestJson<DayPlanResponse>(
      `OnAir/Plan/Reset?${localContextParams().toString()}`,
      { method: 'POST' },
    );
  },

  testAndSaveTmdbKey(apiKey: string): Promise<AdminTmdbResponse> {
    return requestJson<AdminTmdbResponse>('OnAir/Admin/Tmdb', {
      method: 'POST',
      body: JSON.stringify({ apiKey }),
    });
  },
};
