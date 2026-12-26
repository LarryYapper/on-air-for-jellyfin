import { describe, expect, it } from 'vitest';
import {
  createShowAtSlot,
  duplicateShowIntoSlot,
  moveShowSlot,
  removeShowSlot,
  setAiringImmediate,
  toggleShowDaySlot,
  toggleShowWeekday,
} from '../src/core/dragDrop';
import type { TrackedShowView } from '../src/core/types';

function makeShow(overrides: Partial<TrackedShowView> = {}): TrackedShowView {
  return {
    seriesId: 'series-1',
    title: 'Severance',
    name: 'Severance',
    mode: 'library',
    status: 'active',
    weekdays: [1, 3],
    weekdayTimeSlots: {
      '1': ['morning', 'evening'],
      '3': ['evening'],
    },
    preferredTimeOfDay: 'evening',
    airOffsetDays: 0,
    defaultRuntimeMinutes: 45,
    runtimeOverrideMinutes: null,
    effectiveRuntimeMinutes: 45,
    isHiatus: false,
    hasNewSeasonAvailable: false,
    addedAtUtc: '2026-03-01T00:00:00Z',
    ...overrides,
  };
}

describe('dragDrop pure reducers', () => {
  it('createShowAtSlot creates a single scheduled Library slot from search drag', () => {
    const req = createShowAtSlot({ weekday: 5, dayPart: 'afternoon' });
    expect(req.mode).toBe('library');
    expect(req.status).toBe('active');
    expect(req.weekdays).toEqual([5]);
    expect(req.weekdayTimeSlots).toEqual({ 5: ['afternoon'] });
    expect(req.preferredTimeOfDay).toBe('afternoon');
  });

  it('moveShowSlot moves ONLY the dragged slot while preserving other slots on the same & other days', () => {
    const show = makeShow();
    // Move Mon Morning -> Thu Afternoon (Mon Evening and Wed Evening must stay untouched!)
    const moved = moveShowSlot(show, { weekday: 1, dayPart: 'morning' }, { weekday: 4, dayPart: 'afternoon' });
    expect(moved).not.toBeNull();
    expect(moved!.weekdays).toEqual([1, 3, 4]);
    expect(moved!.weekdayTimeSlots[1]).toEqual(['evening']);
    expect(moved!.weekdayTimeSlots[3]).toEqual(['evening']);
    expect(moved!.weekdayTimeSlots[4]).toEqual(['afternoon']);
  });

  it('moveShowSlot returns null when dropped onto the exact same cell', () => {
    const show = makeShow();
    expect(moveShowSlot(show, { weekday: 1, dayPart: 'morning' }, { weekday: 1, dayPart: 'morning' })).toBeNull();
  });

  it('moveShowSlot constrains an Immediate Airing show when dragged onto a specific cell', () => {
    const airingShow = makeShow({
      mode: 'airing',
      weekdays: [],
      weekdayTimeSlots: {},
      preferredTimeOfDay: 'evening',
    });

    const moved = moveShowSlot(
      airingShow,
      { weekday: 3, dayPart: 'evening' },
      { weekday: 6, dayPart: 'afternoon' },
    );

    expect(moved!.mode).toBe('airing');
    expect(moved!.weekdays).toEqual([6]);
    expect(moved!.weekdayTimeSlots).toEqual({ 6: ['afternoon'] });
  });

  it('duplicateShowIntoSlot adds target weekday and enforces one part of day per weekday', () => {
    const show = makeShow({
      weekdays: [6],
      weekdayTimeSlots: { '6': ['afternoon'] },
    });

    // Dropping onto same day Evening switches Sat cleanly to Evening (1 slot per day)
    const dupSameDay = duplicateShowIntoSlot(show, { weekday: 6, dayPart: 'evening' });
    expect(dupSameDay.weekdays).toEqual([6]);
    expect(dupSameDay.weekdayTimeSlots[6]).toEqual(['evening']);

    // Duplicate onto Sunday morning keeps Sat Afternoon and adds Sun Morning
    const dupOtherDay = duplicateShowIntoSlot(show, { weekday: 7, dayPart: 'morning' });
    expect(dupOtherDay.weekdays).toEqual([6, 7]);
    expect(dupOtherDay.weekdayTimeSlots[6]).toEqual(['afternoon']);
    expect(dupOtherDay.weekdayTimeSlots[7]).toEqual(['morning']);
  });

  it('removeShowSlot removes a single slot or returns delete when removing the last slot', () => {
    const multi = makeShow();
    const afterOne = removeShowSlot(multi, { weekday: 1, dayPart: 'morning' });
    expect(afterOne).not.toBe('delete');
    if (afterOne !== 'delete') {
      expect(afterOne.weekdayTimeSlots[1]).toEqual(['evening']);
      expect(afterOne.weekdays).toEqual([1, 3]);
    }

    const single = makeShow({
      weekdays: [2],
      weekdayTimeSlots: { '2': ['evening'] },
    });
    expect(removeShowSlot(single, { weekday: 2, dayPart: 'evening' })).toBe('delete');
  });

  it('inspector toggles manage weekdays, per-day slots, and Immediate airing reset cleanly', () => {
    const show = makeShow({
      weekdays: [6],
      weekdayTimeSlots: { '6': ['evening'] },
    });

    // Cannot toggle off the final weekday of a Library show via strip
    expect(toggleShowWeekday(show, 6)).toBeNull();

    // Add Sunday
    const withSun = toggleShowWeekday(show, 7);
    expect(withSun!.weekdays).toEqual([6, 7]);

    // Switching Saturday to Morning replaces Evening (exclusive toggle per day!)
    const withSatMorning = toggleShowDaySlot(show, 6, 'morning');
    expect(withSatMorning!.weekdayTimeSlots[6]).toEqual(['morning']);

    // Clicking the already-active slot on a multi-day show removes that day cleanly
    const multi = makeShow({ weekdays: [6, 7], weekdayTimeSlots: { '6': ['evening'], '7': ['afternoon'] } });
    const removedSun = toggleShowDaySlot(multi, 7, 'afternoon');
    expect(removedSun!.weekdays).toEqual([6]);

    // Immediate airing reset clears constrained weekdays
    const airingConstrained = makeShow({ mode: 'airing', weekdays: [6, 7] });
    const immediate = setAiringImmediate(airingConstrained);
    expect(immediate.mode).toBe('airing');
    expect(immediate.weekdays).toEqual([]);
    expect(immediate.weekdayTimeSlots).toEqual({});
  });
});
