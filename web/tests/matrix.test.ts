import { describe, expect, it } from 'vitest';
import { computeCellMetrics, computeDaySummary, computeShowWeeklyStats } from '../src/core/matrix';
import type { TrackedShowView, WeekCell } from '../src/core/types';

function makeCell(entries: WeekCell['entries'], budgetMinutes = 60): WeekCell {
  return {
    weekday: 1,
    dayPart: 'evening',
    totalRuntimeMinutes: entries.filter((e) => !e.isHiatus).reduce((s, e) => s + e.effectiveRuntimeMinutes, 0),
    budgetMinutes,
    entries,
  };
}

describe('computeCellMetrics', () => {
  it('excludes hiatus shows from totalRuntimeMinutes and micro-bar segments even when visible', () => {
    const cell = makeCell(
      [
        {
          seriesId: 'show-1',
          title: 'Andor',
          mode: 'library',
          weekday: 1,
          dayPart: 'evening',
          effectiveRuntimeMinutes: 40,
          isHiatus: false,
        },
        {
          seriesId: 'show-hiatus',
          title: 'House of the Dragon',
          mode: 'airing',
          weekday: 1,
          dayPart: 'evening',
          effectiveRuntimeMinutes: 65,
          isHiatus: true,
          nextAirDate: '2026-06-14',
        },
      ],
      90,
    );

    const visible = computeCellMetrics(cell, false);
    expect(visible.visibleEntries).toHaveLength(2);
    expect(visible.totalRuntimeMinutes).toBe(40);
    expect(visible.status).toBe('normal');
    expect(visible.segments).toHaveLength(1);
    expect(visible.segments[0].seriesId).toBe('show-1');
    expect(visible.segments[0].widthPercent).toBeCloseTo((40 / 90) * 100, 1);

    const hidden = computeCellMetrics(cell, true);
    expect(hidden.visibleEntries).toHaveLength(1);
    expect(hidden.totalRuntimeMinutes).toBe(40);
  });

  it('transitions from normal -> warn (>=85%) -> over (>100%) and scales over-budget segments proportionally', () => {
    const warnCell = makeCell(
      [
        {
          seriesId: 'a',
          title: 'Show A',
          mode: 'library',
          weekday: 1,
          dayPart: 'morning',
          effectiveRuntimeMinutes: 40,
          isHiatus: false,
        },
      ],
      45, // 40/45 = 88.8%
    );
    expect(computeCellMetrics(warnCell, false).status).toBe('warn');

    const overCell = makeCell(
      [
        {
          seriesId: 'a',
          title: 'Show A',
          mode: 'library',
          weekday: 1,
          dayPart: 'evening',
          effectiveRuntimeMinutes: 60,
          isHiatus: false,
        },
        {
          seriesId: 'b',
          title: 'Show B',
          mode: 'airing',
          weekday: 1,
          dayPart: 'evening',
          effectiveRuntimeMinutes: 60,
          isHiatus: false,
        },
      ],
      90, // 120 / 90 -> over!
    );
    const metrics = computeCellMetrics(overCell, false);
    expect(metrics.status).toBe('over');
    expect(metrics.totalRuntimeMinutes).toBe(120);
    // Scaled against total (120) so both 60m shows get 50% each
    expect(metrics.segments[0].widthPercent).toBe(50);
    expect(metrics.segments[1].widthPercent).toBe(50);
  });
});

describe('computeShowWeeklyStats', () => {
  it('sums multi-slot weekly count and total minutes', () => {
    const show: TrackedShowView = {
      seriesId: 's1',
      title: 'Ted Lasso',
      name: 'Ted Lasso',
      mode: 'library',
      status: 'active',
      weekdays: [1, 6],
      weekdayTimeSlots: { '1': ['morning', 'evening'], '6': ['afternoon'] },
      preferredTimeOfDay: 'evening',
      airOffsetDays: 0,
      defaultRuntimeMinutes: 35,
      runtimeOverrideMinutes: 37,
      effectiveRuntimeMinutes: 37,
      isHiatus: false,
      hasNewSeasonAvailable: false,
      addedAtUtc: '2026-03-01T00:00:00Z',
    };

    expect(computeShowWeeklyStats(show)).toEqual({ slotCount: 3, totalMinutes: 111 });
  });
});

describe('computeDaySummary', () => {
  it('sums active slots per day excluding hiatus and evaluates general vs per-day overrides', () => {
    const cells: WeekCell[] = [
      {
        weekday: 1,
        dayPart: 'morning',
        totalRuntimeMinutes: 45,
        budgetMinutes: 45,
        entries: [{ seriesId: 'a', title: 'A', mode: 'library', weekday: 1, dayPart: 'morning', effectiveRuntimeMinutes: 45, isHiatus: false }],
      },
      {
        weekday: 1,
        dayPart: 'evening',
        totalRuntimeMinutes: 85,
        budgetMinutes: 90,
        entries: [
          { seriesId: 'b', title: 'B', mode: 'library', weekday: 1, dayPart: 'evening', effectiveRuntimeMinutes: 85, isHiatus: false },
          { seriesId: 'h', title: 'Hiatus', mode: 'airing', weekday: 1, dayPart: 'evening', effectiveRuntimeMinutes: 60, isHiatus: true },
        ],
      },
      {
        weekday: 6,
        dayPart: 'evening',
        totalRuntimeMinutes: 160,
        budgetMinutes: 90,
        entries: [{ seriesId: 'c', title: 'C', mode: 'library', weekday: 6, dayPart: 'evening', effectiveRuntimeMinutes: 160, isHiatus: false }],
      },
    ];

    const budgets = { defaultMinutes: 120, perDayOverrides: { '6': 240 } };

    const mon = computeDaySummary(1, cells, budgets);
    expect(mon.totalRuntimeMinutes).toBe(130); // 45 + 85, hiatus 60 excluded
    expect(mon.dailyBudgetMinutes).toBe(120);
    expect(mon.isOverride).toBe(false);
    expect(mon.status).toBe('over');

    const sat = computeDaySummary(6, cells, budgets);
    expect(sat.totalRuntimeMinutes).toBe(160);
    expect(sat.dailyBudgetMinutes).toBe(240);
    expect(sat.isOverride).toBe(true);
    expect(sat.status).toBe('normal');

    const unlimited = computeDaySummary(1, cells, { defaultMinutes: 0, perDayOverrides: {} });
    expect(unlimited.dailyBudgetMinutes).toBe(0);
    expect(unlimited.status).toBe('normal');
  });
});
