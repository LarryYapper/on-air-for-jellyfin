import type {
  DailyBudgetPreferences,
  DayPart,
  IsoWeekday,
  TrackedShowView,
  WeekCell,
  WeekGridEntry,
} from './types';

export type BudgetStatus = 'empty' | 'normal' | 'warn' | 'over';

export interface MicroBarSegment {
  seriesId: string;
  title: string;
  minutes: number;
  widthPercent: number;
  mode: 'library' | 'airing';
}

export interface CellMetrics {
  visibleEntries: WeekGridEntry[];
  activeEntries: WeekGridEntry[];
  totalRuntimeMinutes: number;
  budgetMinutes: number;
  fillRatio: number;
  status: BudgetStatus;
  segments: MicroBarSegment[];
}

export interface DaySummaryMetrics {
  weekday: IsoWeekday;
  totalRuntimeMinutes: number;
  dailyBudgetMinutes: number;
  isOverride: boolean;
  status: BudgetStatus;
}

export const DEFAULT_DAILY_BUDGET_MINUTES = 120;

/**
 * Resolves the effective daily runtime limit (in minutes; 0 = unlimited) for a weekday,
 * checking per-day overrides first before falling back to the general daily limit.
 */
export function getDailyLimitForWeekday(
  weekday: IsoWeekday,
  dailyBudgets?: DailyBudgetPreferences | null,
): { limitMinutes: number; isOverride: boolean } {
  const override = dailyBudgets?.perDayOverrides?.[String(weekday)];
  if (typeof override === 'number' && override > 0) {
    return { limitMinutes: Math.round(override), isOverride: true };
  }
  const general = dailyBudgets?.defaultMinutes ?? DEFAULT_DAILY_BUDGET_MINUTES;
  return { limitMinutes: general <= 0 ? 0 : Math.round(general), isOverride: false };
}

/**
 * Computes a weekday's total active runtime across Morning/Afternoon/Evening (excluding hiatus)
 * and evaluates it against the day's general or per-day limit.
 */
export function computeDaySummary(
  weekday: IsoWeekday,
  cells: readonly WeekCell[],
  dailyBudgets?: DailyBudgetPreferences | null,
): DaySummaryMetrics {
  let totalRuntimeMinutes = 0;
  for (const cell of cells) {
    if (cell.weekday !== weekday) continue;
    for (const entry of cell.entries) {
      if (!entry.isHiatus) {
        totalRuntimeMinutes += Math.max(0, entry.effectiveRuntimeMinutes);
      }
    }
  }

  const { limitMinutes, isOverride } = getDailyLimitForWeekday(weekday, dailyBudgets);
  let status: BudgetStatus = 'empty';
  if (totalRuntimeMinutes > 0) {
    if (limitMinutes > 0 && totalRuntimeMinutes > limitMinutes) {
      status = 'over';
    } else if (limitMinutes > 0 && totalRuntimeMinutes / limitMinutes >= 0.85) {
      status = 'warn';
    } else {
      status = 'normal';
    }
  }

  return {
    weekday,
    totalRuntimeMinutes,
    dailyBudgetMinutes: limitMinutes,
    isOverride,
    status,
  };
}

/**
 * Computes visible entries, hiatus-excluded runtime total, budget status,
 * and proportional micro-bar segments for a single (Weekday, DayPart) cell.
 */
export function computeCellMetrics(cell: WeekCell, hideHiatus: boolean): CellMetrics {
  const visibleEntries = hideHiatus
    ? cell.entries.filter((e) => !e.isHiatus)
    : cell.entries;

  // Hiatus shows are ALWAYS excluded from runtime totals and micro-bars.
  const activeEntries = cell.entries.filter((e) => !e.isHiatus);
  const totalRuntimeMinutes = activeEntries.reduce(
    (sum, entry) => sum + Math.max(0, entry.effectiveRuntimeMinutes),
    0,
  );

  const budgetMinutes = Math.max(1, cell.budgetMinutes);
  const fillRatio = totalRuntimeMinutes / budgetMinutes;

  let status: BudgetStatus = 'empty';
  if (totalRuntimeMinutes > 0) {
    if (totalRuntimeMinutes > budgetMinutes) {
      status = 'over';
    } else if (fillRatio >= 0.85) {
      status = 'warn';
    } else {
      status = 'normal';
    }
  }

  // Scale segments against max(budget, total) so over-budget cells still show relative proportions inside 100%.
  const denominator = Math.max(budgetMinutes, totalRuntimeMinutes, 1);
  const segments: MicroBarSegment[] = activeEntries.map((entry) => ({
    seriesId: entry.seriesId,
    title: entry.title,
    minutes: Math.max(0, entry.effectiveRuntimeMinutes),
    widthPercent: Number(((Math.max(0, entry.effectiveRuntimeMinutes) / denominator) * 100).toFixed(2)),
    mode: entry.mode,
  }));

  return {
    visibleEntries,
    activeEntries,
    totalRuntimeMinutes,
    budgetMinutes,
    fillRatio,
    status,
    segments,
  };
}

/**
 * Counts how many weekly slots and total minutes a tracked show occupies.
 */
export function computeShowWeeklyStats(show: TrackedShowView): { slotCount: number; totalMinutes: number } {
  if (show.mode === 'airing' && show.weekdays.length === 0) {
    return {
      slotCount: show.isHiatus ? 0 : 1,
      totalMinutes: show.isHiatus ? 0 : show.effectiveRuntimeMinutes,
    };
  }

  let slotCount = 0;
  for (const day of show.weekdays) {
    const slots = show.weekdayTimeSlots[String(day)] ?? [show.preferredTimeOfDay];
    slotCount += Math.max(1, slots.length);
  }

  return {
    slotCount,
    totalMinutes: slotCount * show.effectiveRuntimeMinutes,
  };
}

export function getShowDaySlots(show: TrackedShowView, weekday: number): DayPart[] {
  const raw = show.weekdayTimeSlots[String(weekday)];
  if (raw && raw.length > 0) {
    return [...raw];
  }
  if (show.weekdays.includes(weekday as never)) {
    return [show.preferredTimeOfDay];
  }
  return [];
}
