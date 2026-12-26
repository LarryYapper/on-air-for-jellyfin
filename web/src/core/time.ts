import type { DayPart, IsoWeekday, TimeWindowPreferences } from './types';

export const ALL_WEEKDAYS: readonly IsoWeekday[] = [1, 2, 3, 4, 5, 6, 7];
export const ALL_DAY_PARTS: readonly DayPart[] = ['morning', 'afternoon', 'evening'];

export const WEEKDAY_SHORT: Record<IsoWeekday, string> = {
  1: 'Mon',
  2: 'Tue',
  3: 'Wed',
  4: 'Thu',
  5: 'Fri',
  6: 'Sat',
  7: 'Sun',
};

export const WEEKDAY_LETTER: Record<IsoWeekday, string> = {
  1: 'M',
  2: 'T',
  3: 'W',
  4: 'T',
  5: 'F',
  6: 'S',
  7: 'S',
};

export const DAY_PART_LABEL: Record<DayPart, string> = {
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
};

export const DAY_PART_SHORT: Record<DayPart, string> = {
  morning: 'M',
  afternoon: 'A',
  evening: 'E',
};

/**
 * Formats a Date into local YYYY-MM-DD (matching the viewer's clock, never UTC-shifted).
 */
export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns local timezone offset in minutes relative to UTC (positive east of UTC, e.g. CET = +60).
 */
export function getTzOffsetMinutes(date: Date = new Date()): number {
  return -date.getTimezoneOffset();
}

export function getLocalHour(date: Date = new Date()): number {
  return date.getHours();
}

export function getActiveDayPart(localHour: number, windows: TimeWindowPreferences): DayPart {
  const h = ((localHour % 24) + 24) % 24;
  if (h >= windows.eveningStartHour || h < windows.morningStartHour) {
    return 'evening';
  }
  if (h >= windows.afternoonStartHour) {
    return 'afternoon';
  }
  return 'morning';
}

/**
 * Formats minutes concisely: 37 -> "37m", 64 -> "1h 4m", 120 -> "2h".
 */
export function formatDuration(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes));
  if (safe < 60) {
    return `${safe}m`;
  }
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/**
 * Formats an ISO YYYY-MM-DD date string into a compact human label like "Apr 12".
 */
export function formatShortDate(isoDate: string): string {
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    return isoDate;
  }
  const [y, m, d] = parts;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatHour(hour: number): string {
  return `${String(((hour % 24) + 24) % 24).padStart(2, '0')}:00`;
}
