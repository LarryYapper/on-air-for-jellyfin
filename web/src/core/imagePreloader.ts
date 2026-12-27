import { buildBackdropUrl, buildPosterUrl } from '../api/client';
import type {
  DayPlanResponse,
  LibraryMovieItem,
  MoviesPlanResponse,
  WeekPlanResponse,
} from './types';

const MAX_PRELOADED_CACHE = 600;
const MAX_IN_FLIGHT = 2;
const DISPATCH_DELAY_MS = 120;
const IMAGE_LOAD_TIMEOUT_MS = 4_000;

const preloadedUrls = new Set<string>();
const queuedSet = new Set<string>();
const highQueue: string[] = [];
const lowQueue: string[] = [];
const activePauseReasons = new Set<string>();

let anonymousPauseDepth = 0;
let inFlightCount = 0;
let drainScheduled = false;
let drainTimer: ReturnType<typeof setTimeout> | null = null;
let drainIdleId: number | null = null;

export interface PreloadOptions {
  priority?: 'high' | 'low';
}

export function isImagePreloadingPaused(): boolean {
  return anonymousPauseDepth > 0 || activePauseReasons.size > 0;
}

/**
 * Pauses background artwork preloading (e.g., during drag-and-drop or active API mutations)
 * so the browser's HTTP/1.1 connection pool and main thread stay 100% responsive.
 */
export function pauseImagePreloading(reason?: string): void {
  if (reason) {
    activePauseReasons.add(reason);
  } else {
    anonymousPauseDepth++;
  }
  cancelPendingDrain();
}

/**
 * Resumes background artwork preloading once all active drag/mutation pause tokens clear.
 */
export function resumeImagePreloading(reason?: string): void {
  if (reason) {
    activePauseReasons.delete(reason);
  } else if (anonymousPauseDepth > 0) {
    anonymousPauseDepth--;
  }
  if (!isImagePreloadingPaused() && hasPendingItems() && inFlightCount < MAX_IN_FLIGHT) {
    scheduleDrain(DISPATCH_DELAY_MS);
  }
}

function hasPendingItems(): boolean {
  return highQueue.length > 0 || lowQueue.length > 0;
}

function cancelPendingDrain(): void {
  drainScheduled = false;
  if (drainTimer !== null) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
  if (
    drainIdleId !== null &&
    typeof window !== 'undefined' &&
    typeof window.cancelIdleCallback === 'function'
  ) {
    window.cancelIdleCallback(drainIdleId);
    drainIdleId = null;
  }
}

function scheduleDrain(delayMs: number): void {
  if (drainScheduled || isImagePreloadingPaused() || !hasPendingItems()) return;
  drainScheduled = true;

  const isLowOnly = highQueue.length === 0;
  drainTimer = setTimeout(() => {
    drainTimer = null;
    if (isImagePreloadingPaused()) {
      drainScheduled = false;
      return;
    }

    if (
      isLowOnly &&
      typeof window !== 'undefined' &&
      typeof window.requestIdleCallback === 'function'
    ) {
      drainIdleId = window.requestIdleCallback(
        () => {
          drainIdleId = null;
          drainQueue();
        },
        { timeout: 1500 },
      );
      return;
    }

    drainQueue();
  }, delayMs);
}

function popNextUrl(): string | undefined {
  if (highQueue.length > 0) return highQueue.shift();
  return lowQueue.shift();
}

function drainQueue(): void {
  drainScheduled = false;
  if (isImagePreloadingPaused()) return;

  if (typeof Image === 'undefined') {
    highQueue.length = 0;
    lowQueue.length = 0;
    queuedSet.clear();
    return;
  }

  while (!isImagePreloadingPaused() && inFlightCount < MAX_IN_FLIGHT && hasPendingItems()) {
    const url = popNextUrl();
    if (!url) continue;
    queuedSet.delete(url);
    if (preloadedUrls.has(url)) continue;

    if (preloadedUrls.size >= MAX_PRELOADED_CACHE) {
      const oldest = preloadedUrls.values().next().value;
      if (oldest !== undefined) preloadedUrls.delete(oldest);
    }
    preloadedUrls.add(url);
    startSingleImageLoad(url);
  }
}

function startSingleImageLoad(url: string): void {
  inFlightCount++;
  let settled = false;
  let safetyTimer: ReturnType<typeof setTimeout> | null = null;

  const finish = () => {
    if (settled) return;
    settled = true;
    if (safetyTimer !== null) {
      clearTimeout(safetyTimer);
      safetyTimer = null;
    }
    inFlightCount = Math.max(0, inFlightCount - 1);
    if (!isImagePreloadingPaused() && hasPendingItems() && inFlightCount < MAX_IN_FLIGHT) {
      scheduleDrain(DISPATCH_DELAY_MS);
    }
  };

  safetyTimer = setTimeout(finish, IMAGE_LOAD_TIMEOUT_MS);

  try {
    const img = new Image();
    img.decoding = 'async';
    img.onload = finish;
    img.onerror = finish;
    img.src = url;
    if (img.complete) {
      finish();
    }
  } catch {
    finish();
  }
}

/**
 * Deduplicates and strictly throttles (max 2 concurrent) image preloads using `new Image()`
 * with `decoding = 'async'`, pausing automatically during drag-and-drop and API mutations.
 */
export function preloadImageUrls(
  urls: Array<string | null | undefined>,
  options?: PreloadOptions,
): void {
  const targetQueue = options?.priority === 'low' ? lowQueue : highQueue;
  let added = false;

  for (const raw of urls) {
    const url = typeof raw === 'string' ? raw.trim() : '';
    if (!url || preloadedUrls.has(url) || queuedSet.has(url)) continue;
    queuedSet.add(url);
    targetQueue.push(url);
    added = true;
  }

  if (added && !isImagePreloadingPaused() && inFlightCount < MAX_IN_FLIGHT) {
    scheduleDrain(options?.priority === 'low' ? DISPATCH_DELAY_MS : 24);
  }
}

/**
 * Preloads BOTH Today and Tomorrow posters + backdrops (plus any Ready Waiting Show posters)
 * at high priority so switching Home days or opening item details is instantaneous.
 */
export function preloadDayPlanArtwork(plan: DayPlanResponse): void {
  const urls: Array<string | null> = [];
  const allItems = [...plan.today.items, ...plan.tomorrow.items];

  for (const item of allItems) {
    urls.push(buildPosterUrl(item.imageItemId ?? item.itemId, item.imageTag, 300));
    if (item.backdropItemId && item.backdropImageTag) {
      urls.push(buildBackdropUrl(item.backdropItemId, item.backdropImageTag, 1440));
    }
  }

  if (plan.readyWaitingShows) {
    for (const show of plan.readyWaitingShows) {
      urls.push(buildPosterUrl(show.seriesId, show.imageTag, 120));
    }
  }

  preloadImageUrls(urls, { priority: 'high' });
}

/**
 * Gently preloads tracked grid posters, unassigned rail posters, and waiting shelf posters in idle slots.
 */
export function preloadWeekPlanArtwork(plan: WeekPlanResponse): void {
  const urls: Array<string | null> = [];

  for (const show of plan.activeShows) {
    urls.push(buildPosterUrl(show.seriesId, show.imageTag, 160));
    if (show.mode === 'library' && show.weekdays.length === 0) {
      urls.push(buildPosterUrl(show.seriesId, show.imageTag, 96));
    }
  }

  for (const cell of plan.cells) {
    if (cell.scheduledMovies) {
      for (const movie of cell.scheduledMovies) {
        urls.push(buildPosterUrl(movie.movieId, movie.imageTag, 160));
      }
    }
  }

  if (plan.unassignedWatchingShows) {
    for (const show of plan.unassignedWatchingShows) {
      urls.push(buildPosterUrl(show.seriesId, show.imageTag, 96));
    }
  }

  for (const show of plan.waitingShows) {
    urls.push(buildPosterUrl(show.seriesId, show.imageTag, 120));
  }

  preloadImageUrls(urls, { priority: 'low' });
}

/**
 * Gently preloads scheduled calendar movies, watchlist cards, and optional browse library movie posters.
 */
export function preloadMoviesPlanArtwork(
  plan: MoviesPlanResponse,
  browseMovies?: readonly LibraryMovieItem[],
): void {
  const urls: Array<string | null> = [];

  for (const movie of [...plan.tonight, ...plan.tomorrow, ...plan.upcoming]) {
    urls.push(buildPosterUrl(movie.movieId, movie.imageTag, 120));
  }

  for (const movie of plan.watchlist) {
    urls.push(buildPosterUrl(movie.movieId, movie.imageTag, 140));
  }

  if (browseMovies) {
    for (const movie of browseMovies) {
      urls.push(buildPosterUrl(movie.movieId, movie.imageTag, 140));
    }
  }

  preloadImageUrls(urls, { priority: 'low' });
}

/**
 * Clears internal preloaded URL tracking & pause state (primarily for unit tests).
 */
export function resetPreloadedImageCache(): void {
  cancelPendingDrain();
  preloadedUrls.clear();
  queuedSet.clear();
  highQueue.length = 0;
  lowQueue.length = 0;
  activePauseReasons.clear();
  anonymousPauseDepth = 0;
  inFlightCount = 0;
}
