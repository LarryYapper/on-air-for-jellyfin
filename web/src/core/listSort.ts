import type { TrackedShowView } from './types';

export interface PartitionedShowList {
  recentlyAdded: TrackedShowView[];
  alphabetical: TrackedShowView[];
}

/**
 * Partitions active shows into newly added (pinned to top, newest first)
 * and remaining shows sorted alphabetically by display title.
 */
export function partitionAndSortShows(
  shows: readonly TrackedShowView[],
  nowMs: number = Date.now(),
  recentWindowHours: number = 48,
  sessionAddedIds?: ReadonlySet<string>,
): PartitionedShowList {
  const cutoffMs = nowMs - recentWindowHours * 60 * 60 * 1000;
  const recentlyAdded: TrackedShowView[] = [];
  const alphabetical: TrackedShowView[] = [];

  for (const show of shows) {
    const addedMs = Date.parse(show.addedAtUtc);
    const isRecent =
      (sessionAddedIds?.has(show.seriesId) ?? false) ||
      (!Number.isNaN(addedMs) && addedMs >= cutoffMs);

    if (isRecent) {
      recentlyAdded.push(show);
    } else {
      alphabetical.push(show);
    }
  }

  recentlyAdded.sort((a, b) => {
    const tDiff = (Date.parse(b.addedAtUtc) || 0) - (Date.parse(a.addedAtUtc) || 0);
    if (tDiff !== 0) return tDiff;
    return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' });
  });

  alphabetical.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }));

  return { recentlyAdded, alphabetical };
}
