import { describe, expect, it } from 'vitest';
import {
  getIsoWeekdayFromIsoDate,
  resolveClosestFreeWeekday,
  resolveNextWeekday,
} from '../src/core/movieSchedule';

describe('movieSchedule', () => {
  const saturday = '2026-12-26'; // ISO Saturday (6)

  it('computes ISO weekday accurately across year boundaries', () => {
    expect(getIsoWeekdayFromIsoDate(saturday)).toBe(6);
    expect(getIsoWeekdayFromIsoDate('2026-12-27')).toBe(7);
    expect(getIsoWeekdayFromIsoDate('2026-12-28')).toBe(1);
    expect(getIsoWeekdayFromIsoDate('2027-01-01')).toBe(5);
  });

  it('resolves Next [Weekday] as strictly upcoming (+1..+7 days)', () => {
    expect(resolveNextWeekday(saturday, 7)).toBe('2026-12-27');
    expect(resolveNextWeekday(saturday, 1)).toBe('2026-12-28');
    expect(resolveNextWeekday(saturday, 5)).toBe('2027-01-01');
    expect(resolveNextWeekday(saturday, 6)).toBe('2027-01-02');
  });

  it('resolves Closest free [Weekday] by skipping occupied dates week-by-week', () => {
    const occupied = new Set(['2026-12-26', '2027-01-01', '2027-01-08', '2027-01-15']);

    // Today (Sat) is occupied -> jumps to next Sat
    expect(resolveClosestFreeWeekday(saturday, 6, occupied)).toBe('2027-01-02');
    // Next 3 Fridays are occupied -> lands on Jan 22
    expect(resolveClosestFreeWeekday(saturday, 5, occupied)).toBe('2027-01-22');
    // Unoccupied weekday on today returns today
    expect(resolveClosestFreeWeekday(saturday, 6, new Set())).toBe('2026-12-26');
  });
});
