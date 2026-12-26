import { describe, expect, it } from 'vitest';
import { formatDuration, getActiveDayPart, getLocalDateString } from '../src/core/time';

describe('time helpers', () => {
  it('formats durations compactly', () => {
    expect(formatDuration(37)).toBe('37m');
    expect(formatDuration(60)).toBe('1h');
    expect(formatDuration(64)).toBe('1h 4m');
    expect(formatDuration(135)).toBe('2h 15m');
  });

  it('resolves active day part including late-night rollover to evening', () => {
    const windows = { morningStartHour: 8, afternoonStartHour: 14, eveningStartHour: 20 };
    expect(getActiveDayPart(8, windows)).toBe('morning');
    expect(getActiveDayPart(13, windows)).toBe('morning');
    expect(getActiveDayPart(14, windows)).toBe('afternoon');
    expect(getActiveDayPart(19, windows)).toBe('afternoon');
    expect(getActiveDayPart(20, windows)).toBe('evening');
    expect(getActiveDayPart(2, windows)).toBe('evening');
  });

  it('formats local date without UTC drift', () => {
    const d = new Date(2026, 2, 5, 23, 55, 0); // Mar 5, 2026 local
    expect(getLocalDateString(d)).toBe('2026-03-05');
  });
});
