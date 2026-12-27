import { buildBackdropUrl, buildPosterUrl } from '../api/client';
import type {
  DayPlanResponse,
  LibraryMovieItem,
  MoviesPlanResponse,
  WeekPlanResponse,
} from './types';

const MAX_PRELOADED_CACHE = 600;
const IDLE_BATCH_SIZE = 6;

const preloadedUrls = new Set<string>();
const queuedSet = new Set<string>();
const pendingQueue: string[] = [];
let flushScheduled = false;

function scheduleIdle(cb: () => void): void {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(() => cb(), { timeout: 1200 });
    return;
  }
  setTimeout(cb, 32);
}

function flushNextBatch(): void {
  flushScheduled = false;
  if (typeof Image === 'undefined') {
    pendingQueue.length = 0;
    queuedSet.clear();
    return;
  }

  let processed = 0;
  while (pendingQueue.length > 0 && processed < IDLE_BATCH_SIZE) {
    const url = pendingQueue.shift();
    if (!url) continue;
    queuedSet.delete(url);
    if (preloadedUrls.has(url)) continue;

    if (preloadedUrls.size >= MAX_PRELOADED_CACHE) {
      const oldest = preloadedUrls.values().next().value;
      if (oldest !== undefined) preloadedUrls.delete(oldest);
    }
    preloadedUrls.add(url);

    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
    } catch {
      // Ignore synthetic environments without full Image implementation.
    }
    processed++;
  }

  if (pendingQueue.length > 0) {
    flushScheduled = true;
    scheduleIdle(flushNextBatch);
  }
}

/**
 * Deduplicates and idle-batches image URLs into browser HTTP cache using `new Image()` with `decoding = 'async'`.
 */
export function preloadImageUrls(urls: Array<string | null | undefined>): void {
  let added = false;
  for (const raw of urls) {
    const url = typeof raw === 'string' ? raw.trim() : '';
    if (!url || preloadedUrls.has(url) || queuedSet.has(url)) continue;
    queuedSet.add(url);
    pendingQueue.push(url);
    added = true;
  }

  if (added && !flushScheduled) {
    flushScheduled = true;
    scheduleIdle(flushNextBatch);
  }
}

/**
 * Preloads BOTH Today and Tomorrow posters + backdrops (plus any Ready Waiting Show posters)
 * so switching Home days or opening item details is instantaneous.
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

  preloadImageUrls(urls);
}

/**
 * Preloads tracked grid posters, unassigned rail posters, and waiting shelf posters.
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

  preloadImageUrls(urls);
}

/**
 * Preloads scheduled calendar movies, watchlist cards, and optional browse library movie posters.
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

  preloadImageUrls(urls);
}

/**
 * Clears internal preloaded URL tracking (primarily for unit tests).
 */
export function resetPreloadedImageCache(): void {
  preloadedUrls.clear();
  queuedSet.clear();
  pendingQueue.length = 0;
  flushScheduled = false;
}
