import { describe, expect, it } from 'vitest';
import { partitionAndSortShows } from '../src/core/listSort';
import type { TrackedShowView } from '../src/core/types';

function makeShow(id: string, title: string, addedAtUtc: string): TrackedShowView {
  return {
    seriesId: id,
    title,
    name: title,
    mode: 'library',
    status: 'active',
    weekdays: [1],
    weekdayTimeSlots: { '1': ['evening'] },
    preferredTimeOfDay: 'evening',
    airOffsetDays: 0,
    defaultRuntimeMinutes: 42,
    effectiveRuntimeMinutes: 42,
    isHiatus: false,
    hasNewSeasonAvailable: false,
    addedAtUtc,
  };
}

describe('partitionAndSortShows', () => {
  it('pins newly added shows to the top (newest first) and sorts older shows alphabetically', () => {
    const now = Date.parse('2026-03-10T12:00:00Z');
    const shows = [
      makeShow('1', 'Succession', '2026-01-01T00:00:00Z'),
      makeShow('2', 'Andor', '2026-01-05T00:00:00Z'),
      makeShow('3', 'Zebra Show', '2026-03-10T10:00:00Z'), // 2h ago -> recent!
      makeShow('4', 'Fallout', '2026-03-09T18:00:00Z'), // 18h ago -> recent!
      makeShow('5', 'Dark', '2026-02-01T00:00:00Z'),
    ];

    const { recentlyAdded, alphabetical } = partitionAndSortShows(shows, now, 48);

    expect(recentlyAdded.map((s) => s.title)).toEqual(['Zebra Show', 'Fallout']);
    expect(alphabetical.map((s) => s.title)).toEqual(['Andor', 'Dark', 'Succession']);
  });
});
