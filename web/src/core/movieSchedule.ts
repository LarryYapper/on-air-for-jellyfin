import { WEEKDAY_SHORT } from './time';
import type { IsoWeekday, MoviesPlanResponse, WeekdayTvEveningLoad } from './types';

export const DEFAULT_MAX_FREE_SEARCH_WEEKS = 520;

export function parseIsoDate(isoDate: string): Date {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDaysIso(isoDate: string, days: number): string {
  const dt = parseIsoDate(isoDate);
  dt.setDate(dt.getDate() + days);
  return formatIsoDate(dt);
}

export function getIsoWeekdayFromIsoDate(isoDate: string): IsoWeekday {
  const day = parseIsoDate(isoDate).getDay();
  return (day === 0 ? 7 : day) as IsoWeekday;
}

/**
 * Resolves "Next [Weekday]": the strictly upcoming date matching targetWeekday
 * after fromIsoDate (+1..+7 days).
 */
export function resolveNextWeekday(fromIsoDate: string, targetWeekday: IsoWeekday): string {
  const fromIso = getIsoWeekdayFromIsoDate(fromIsoDate);
  let delta = (targetWeekday - fromIso + 7) % 7;
  if (delta === 0) {
    delta = 7;
  }
  return addDaysIso(fromIsoDate, delta);
}

/**
 * Resolves "Closest free [Weekday]": starting from the nearest occurrence of targetWeekday
 * on or after fromIsoDate (+0..+6 days), scans forward week-by-week until finding a date
 * with no movie scheduled in occupiedDates.
 */
export function resolveClosestFreeWeekday(
  fromIsoDate: string,
  targetWeekday: IsoWeekday,
  occupiedDates: ReadonlySet<string>,
  maxWeeksAhead = DEFAULT_MAX_FREE_SEARCH_WEEKS,
): string {
  const fromIso = getIsoWeekdayFromIsoDate(fromIsoDate);
  const delta = (targetWeekday - fromIso + 7) % 7;
  let candidate = addDaysIso(fromIsoDate, delta);

  const limit = Math.max(1, maxWeeksAhead);
  for (let week = 0; week < limit; week++) {
    if (!occupiedDates.has(candidate)) {
      return candidate;
    }
    candidate = addDaysIso(candidate, 7);
  }
  return candidate;
}

export function collectOccupiedMovieDates(plan: MoviesPlanResponse): Set<string> {
  const occupied = new Set<string>();
  for (const m of plan.tonight) occupied.add(m.date);
  for (const m of plan.tomorrow) occupied.add(m.date);
  for (const m of plan.upcoming) occupied.add(m.date);
  return occupied;
}

export function getTvEveningLoadForDate(
  isoDate: string,
  loads: readonly WeekdayTvEveningLoad[] | undefined,
): WeekdayTvEveningLoad | undefined {
  if (!loads || loads.length === 0) return undefined;
  const weekday = getIsoWeekdayFromIsoDate(isoDate);
  return loads.find((l) => l.weekday === weekday);
}

export function formatShortDateWithYear(isoDate: string, referenceIsoDate: string): string {
  const dt = parseIsoDate(isoDate);
  const ref = parseIsoDate(referenceIsoDate);
  if (dt.getFullYear() !== ref.getFullYear()) {
    return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatWeekdayAndDate(isoDate: string, referenceIsoDate: string): string {
  const weekday = WEEKDAY_SHORT[getIsoWeekdayFromIsoDate(isoDate)];
  return `${weekday} · ${formatShortDateWithYear(isoDate, referenceIsoDate)}`;
}
