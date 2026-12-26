import { describe, expect, it, vi } from 'vitest';
import type { DayPlanResponse, TrackedShowView, WeekPlanResponse } from '../src/core/types';
import { HomeSectionController } from '../src/ui/homeSection';
import { renderInspectorPanel } from '../src/ui/inspectorPanel';
import { renderMatrixView } from '../src/ui/matrixView';
import { renderSettingsView } from '../src/ui/settingsView';

function buildSamplePlan(): WeekPlanResponse {
  const showA: TrackedShowView = {
    seriesId: 's1',
    title: 'Severance',
    name: 'Severance',
    mode: 'library',
    status: 'active',
    weekdays: [1, 6],
    weekdayTimeSlots: { '1': ['evening'], '6': ['afternoon', 'evening'] },
    preferredTimeOfDay: 'evening',
    airOffsetDays: 0,
    defaultRuntimeMinutes: 50,
    effectiveRuntimeMinutes: 50,
    isHiatus: false,
    hasNewSeasonAvailable: false,
    addedAtUtc: '2026-03-01T00:00:00Z',
  };

  return {
    localDate: '2026-03-02',
    weekStartDate: '2026-03-02',
    weekEndDate: '2026-03-08',
    currentIsoWeekday: 1,
    cells: [
      {
        weekday: 1,
        dayPart: 'evening',
        totalRuntimeMinutes: 50,
        budgetMinutes: 45, // Over budget!
        entries: [
          {
            seriesId: 's1',
            title: 'Severance',
            mode: 'library',
            weekday: 1,
            dayPart: 'evening',
            effectiveRuntimeMinutes: 50,
            isHiatus: false,
          },
          {
            seriesId: 's2',
            title: 'Hiatus Show',
            mode: 'airing',
            weekday: 1,
            dayPart: 'evening',
            effectiveRuntimeMinutes: 60,
            isHiatus: true,
            nextAirDate: '2026-07-01',
          },
        ],
      },
    ],
    activeShows: [showA],
    waitingShows: [],
    hasWaitingNewSeason: false,
    preferences: {
      slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
      dailyBudgets: { defaultMinutes: 45, perDayOverrides: {} },
      timeWindows: { morningStartHour: 8, afternoonStartHour: 14, eveningStartHour: 20 },
      titleDisplay: 'localized',
      hideHiatus: false,
      homePosition: 'afterMyMedia',
      hideHomeWhenBothDaysEmpty: false,
    },
    tmdbConfigured: false,
  };
}

describe('Matrix & Inspector DOM rendering', () => {
  it('renders 21 cells, excludes hiatus from runtime/micro-bar, and wires single-slot remove', () => {
    const onRemoveSlot = vi.fn();
    const onSelectTile = vi.fn();
    const plan = buildSamplePlan();

    const matrix = renderMatrixView(plan, {
      selectedSeriesId: 's1',
      selectedDay: 1,
      onSelectTile,
      onRemoveSlot,
      onDropOnCell: vi.fn(),
    });

    const cells = matrix.querySelectorAll('.onair-matrix-cell');
    expect(cells).toHaveLength(21);

    const monEvening = matrix.querySelector('.onair-matrix-cell[data-weekday="1"][data-day-part="evening"]')!;
    expect(monEvening.classList.contains('is-budget-over')).toBe(true);
    expect(monEvening.querySelector('.onair-cell-runtime')?.textContent).toBe('50m');
    // Only 1 non-hiatus segment in micro-bar
    expect(monEvening.querySelectorAll('.onair-microbar-seg')).toHaveLength(1);
    // 2 visible tiles (Library + Hiatus)
    expect(monEvening.querySelectorAll('.onair-poster-tile')).toHaveLength(2);
    expect(monEvening.querySelectorAll('.onair-poster-tile.is-hiatus')).toHaveLength(1);

    // Clicking 'x' on first tile triggers onRemoveSlot for only Mon Evening
    const removeBtn = monEvening.querySelector<HTMLButtonElement>('.onair-tile-remove-btn')!;
    removeBtn.click();
    expect(onRemoveSlot).toHaveBeenCalledWith('s1', { weekday: 1, dayPart: 'evening' });

    // Very small daily total renders directly under Monday in the row header and flags over-budget (50m > 45m)
    const monRowHead = matrix.querySelectorAll('.onair-matrix-rowhead')[0];
    const dayTotal = monRowHead.querySelector('.onair-day-total')!;
    expect(dayTotal.textContent).toBe('50m');
    expect(dayTotal.classList.contains('is-budget-over')).toBe(true);
  });

  it('settings view exposes general daily limit and per-day overrides and saves them', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    const plan = buildSamplePlan();

    const settings = renderSettingsView(plan.preferences, false, {
      onSavePreferences: onSave,
      onBack: vi.fn(),
    });

    const generalInput = settings.querySelector<HTMLInputElement>('#onair-daily-general')!;
    expect(generalInput.value).toBe('45');
    generalInput.value = '120';
    generalInput.dispatchEvent(new Event('change'));

    const satInput = settings.querySelector<HTMLInputElement>('#onair-daily-day-6')!;
    satInput.value = '240';
    satInput.dispatchEvent(new Event('change'));

    const saveBtn = Array.from(settings.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Save Preferences'),
    )!;
    saveBtn.click();

    expect(onSave).toHaveBeenCalledTimes(1);
    const savedPrefs = onSave.mock.calls[0][0];
    expect(savedPrefs.dailyBudgets).toEqual({
      defaultMinutes: 120,
      perDayOverrides: { '6': 240 },
    });
  });

  it('inspector displays all scheduled days simultaneously and highlights the clicked day', () => {
    const plan = buildSamplePlan();
    const show = plan.activeShows[0];
    const onMoveToWaiting = vi.fn();

    const inspector = renderInspectorPanel(show, 6, {
      onClose: vi.fn(),
      onUpdateShow: vi.fn(),
      onMoveToWaiting,
      onRemoveShow: vi.fn(),
    });

    const allRows = inspector.querySelectorAll('.onair-unified-day-row');
    expect(allRows).toHaveLength(7); // Unified Mon–Sun rows (no duplicate weekdays!)
    const activeRows = inspector.querySelectorAll('.onair-unified-day-row.is-active');
    expect(activeRows).toHaveLength(2); // Mon & Sat active simultaneously
    expect(activeRows[0].classList.contains('is-highlighted')).toBe(false);
    expect(activeRows[1].classList.contains('is-highlighted')).toBe(true); // Sat highlighted!

    // Draggable poster has '+' duplicate badge
    expect(inspector.querySelector('.onair-inspector-poster-wrap')?.getAttribute('draggable')).toBe('true');

    // Footer has Waiting for season button
    const waitBtn = Array.from(inspector.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Waiting for season'),
    )!;
    waitBtn.click();
    expect(onMoveToWaiting).toHaveBeenCalledWith('s1');
  });

  it('HomeSectionController.mountInto is idempotent and does not recreate setup buttons on repeated mounts', () => {
    const onOpenSetupWizard = vi.fn();
    const controller = new HomeSectionController({
      onOpenTvPlanner: vi.fn(),
      onOpenMoviePicker: vi.fn(),
      onOpenSetupWizard,
      onDismissSetup: vi.fn(),
    });

    const dayPlan: DayPlanResponse = {
      activeDayPart: 'evening',
      today: { date: '2026-12-26', isoWeekday: 6, items: [] },
      tomorrow: { date: '2026-12-27', isoWeekday: 7, items: [] },
      preferences: buildSamplePlan().preferences,
      waitingNewSeasonCount: 0,
      hasAnyTrackedContent: false,
      needsSetup: true,
      isAdmin: true,
      tmdbConfigured: false,
      detectedWatchingCount: 18,
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    try {
      controller.update(dayPlan);
      controller.mountInto(container);
      const firstBtn = container.querySelector<HTMLButtonElement>('.onair-setup-start-btn');
      expect(firstBtn).not.toBeNull();

      // Repeated mountInto calls with unchanged data must preserve the exact same DOM node (no flicker/click loss!)
      controller.mountInto(container);
      controller.mountInto(container);
      const afterBtn = container.querySelector<HTMLButtonElement>('.onair-setup-start-btn');
      expect(afterBtn).toBe(firstBtn);

      firstBtn!.click();
      expect(onOpenSetupWizard).toHaveBeenCalledTimes(1);
    } finally {
      container.remove();
    }
  });
});
