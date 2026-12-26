// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  applyOptimisticDeleteShow,
  applyOptimisticScheduleMovie,
  applyOptimisticShowStatus,
  applyOptimisticUnscheduleMovie,
  applyOptimisticUpsertShow,
  findNextFreeEvenings,
} from '../src/core/optimistic';
import type { MoviesPlanResponse, TrackedShowView, WeekPlanResponse } from '../src/core/types';
import { createClearableSearchBar, createNumberStepper } from '../src/ui/dom';
import { renderInspectorPanel } from '../src/ui/inspectorPanel';
import { renderMatrixView } from '../src/ui/matrixView';
import { renderUnassignedPanel } from '../src/ui/unassignedPanel';

function makeBaseWeekPlan(): WeekPlanResponse {
  return {
    localDate: '2026-12-26',
    weekStartDate: '2026-12-21',
    weekEndDate: '2026-12-27',
    currentIsoWeekday: 6,
    cells: [],
    daySummaries: [],
    activeShows: [
      {
        seriesId: 'show-1',
        title: 'Arrested Development',
        name: 'Arrested Development',
        mode: 'library',
        status: 'active',
        weekdays: [6],
        weekdayTimeSlots: { '6': ['evening'] },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        defaultRuntimeMinutes: 22,
        runtimeOverrideMinutes: null,
        effectiveRuntimeMinutes: 22,
        isEnded: true,
        seriesStatus: 'Ended',
        isHiatus: false,
        hasNewSeasonAvailable: false,
        addedAtUtc: '2026-12-01T00:00:00Z',
      },
    ],
    waitingShows: [],
    unassignedWatchingShows: [
      {
        seriesId: 'watch-1',
        title: 'Silo',
        name: 'Silo',
        defaultRuntimeMinutes: 49,
        source: 'continueWatching',
        nextEpisodeCode: 'S02E03',
        resumePercent: 45,
        isEnded: false,
      },
    ],
    hasWaitingNewSeason: false,
    preferences: {
      slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
      dailyBudgets: { defaultMinutes: 120, perDayOverrides: {} },
      timeWindows: { morningStartHour: 8, afternoonStartHour: 14, eveningStartHour: 20 },
      titleDisplay: 'localized',
      hideHiatus: false,
      homePosition: 'afterMyMedia',
      hideHomeWhenBothDaysEmpty: false,
    },
    tmdbConfigured: true,
  };
}

describe('v1.2 optimistic updates, steppers, search clear, inspector & unassigned rail', () => {
  it('optimistically upserts a show, guards ended shows from Airing, and updates cells/summaries', () => {
    const plan = makeBaseWeekPlan();
    const updated = applyOptimisticUpsertShow(plan, 'show-1', {
      mode: 'airing', // should be forced to library because isEnded === true
      status: 'active',
      weekdays: [3, 6],
      weekdayTimeSlots: { 3: ['morning'], 6: ['evening'] },
      preferredTimeOfDay: 'evening',
      airOffsetDays: 0,
      runtimeOverrideMinutes: null,
    });

    const show = updated.activeShows.find((s) => s.seriesId === 'show-1')!;
    expect(show.mode).toBe('library');
    expect(show.weekdays).toEqual([3, 6]);
    const wedMorn = updated.cells.find((c) => c.weekday === 3 && c.dayPart === 'morning')!;
    expect(wedMorn.entries).toHaveLength(1);
    expect(wedMorn.totalRuntimeMinutes).toBe(22);

    const parked = applyOptimisticShowStatus(updated, 'show-1', 'waiting');
    expect(parked.activeShows).toHaveLength(0);
    expect(parked.waitingShows).toHaveLength(1);

    const deleted = applyOptimisticDeleteShow(parked, 'show-1');
    expect(deleted.waitingShows).toHaveLength(0);
  });

  it('optimistically schedules & unschedules movies and finds next completely free evenings', () => {
    const data: MoviesPlanResponse = {
      todayDate: '2026-12-26', // Saturday
      tomorrowDate: '2026-12-27', // Sunday
      defaultMovieEveningBehavior: 'pauseEveningTv',
      weekdayTvEveningLoads: [
        { weekday: 6, libraryShowCount: 1, airingShowCount: 0, totalRuntimeMinutes: 45, showTitles: ['Severance'] },
        { weekday: 7, libraryShowCount: 0, airingShowCount: 0, totalRuntimeMinutes: 0, showTitles: [] },
        { weekday: 1, libraryShowCount: 0, airingShowCount: 0, totalRuntimeMinutes: 0, showTitles: [] },
      ],
      tonight: [],
      tomorrow: [],
      upcoming: [],
      watchlist: [],
    };

    const movie = {
      movieId: 'mov-1',
      title: 'Dune: Part Two',
      productionYear: 2024,
      runtimeMinutes: 166,
      imageTag: 'tag',
      isPlayed: false,
    };

    const sched = applyOptimisticScheduleMovie(data, movie, '2026-12-26');
    expect(sched.tonight).toHaveLength(1);
    expect(sched.tonight[0].eveningTvShowCount).toBe(1);

    const free = findNextFreeEvenings('2026-12-26', new Set(['2026-12-26']), data.weekdayTvEveningLoads, 2);
    expect(free[0].date).toBe('2026-12-27');
    expect(free[0].tvCount).toBe(0);

    const unsched = applyOptimisticUnscheduleMovie(sched, 'mov-1', '2026-12-26');
    expect(unsched.tonight).toHaveLength(0);
  });

  it('number stepper steps down from inherited 120 baseline to 115 instead of jumping to min=15', () => {
    const onCommit = vi.fn();
    const { root, input } = createNumberStepper({
      id: 'test-tue',
      ariaLabel: 'Tue limit',
      min: 15,
      max: 720,
      step: 5,
      value: null,
      getBaseline: () => 120,
      allowEmpty: true,
      onCommit,
    });

    expect(input.value).toBe('');
    expect(input.placeholder).toBe('120');

    // Clicking '-' lowers 120 -> 115 (not 15!)
    const [decBtn, incBtn] = Array.from(root.querySelectorAll<HTMLButtonElement>('.onair-stepper-btn'));
    decBtn.click();
    expect(input.value).toBe('115');
    expect(onCommit).toHaveBeenLastCalledWith(115);

    incBtn.click();
    expect(input.value).toBe('120');
    expect(onCommit).toHaveBeenLastCalledWith(120);

    // ArrowDown from empty also lowers 120 -> 115
    input.value = '';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    expect(input.value).toBe('115');
  });

  it('clearable search bar reveals clear button when typed and clears in one click', () => {
    const onInput = vi.fn();
    const onClear = vi.fn();
    const { input, clearBtn } = createClearableSearchBar({
      placeholder: 'Search movies…',
      ariaLabel: 'Search movies',
      value: '',
      onInput,
      onClear,
    });

    expect(clearBtn.hidden).toBe(true);
    input.value = 'only l';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(clearBtn.hidden).toBe(false);
    expect(onInput).toHaveBeenCalledWith('only l');

    clearBtn.click();
    expect(input.value).toBe('');
    expect(clearBtn.hidden).toBe(true);
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('Inspector renders each weekday once (unified 7-row grid) and disables Airing on ended shows', () => {
    const onUpdateShow = vi.fn();
    const show: TrackedShowView = makeBaseWeekPlan().activeShows[0];
    const panel = renderInspectorPanel(show, 6, {
      onClose: vi.fn(),
      onUpdateShow,
      onMoveToWaiting: vi.fn(),
      onRemoveShow: vi.fn(),
    });

    // Exactly 7 unified day rows, zero duplicate weekday-strip pills
    const rows = panel.querySelectorAll('.onair-unified-day-row');
    expect(rows).toHaveLength(7);
    expect(panel.querySelectorAll('.onair-weekday-pill')).toHaveLength(0);

    // Airing button is disabled for ended shows
    const segBtns = Array.from(panel.querySelectorAll<HTMLButtonElement>('.onair-seg-opt'));
    const airingBtn = segBtns.find((b) => b.textContent === 'Airing')!;
    expect(airingBtn.disabled).toBe(true);

    // Clicking Morning icon on Wednesday (inactive row) adds Wed Morning in 1 click!
    const wedMorning = panel.querySelector<HTMLButtonElement>('button[aria-label="Wed Morning"]')!;
    wedMorning.click();
    expect(onUpdateShow).toHaveBeenCalledTimes(1);
    const [, req] = onUpdateShow.mock.calls[0];
    expect(req.weekdays).toEqual([3, 6]);
    expect(req.weekdayTimeSlots[3]).toEqual(['morning']);
  });

  it('Unassigned panel displays draggable cards for unassigned watching shows', () => {
    const onQuickAdd = vi.fn();
    const plan = makeBaseWeekPlan();
    const panel = renderUnassignedPanel([], plan.unassignedWatchingShows ?? [], {
      onClose: vi.fn(),
      onSelectTrackedShow: vi.fn(),
      onQuickAddWatchingShow: onQuickAdd,
    });

    const cards = panel.querySelectorAll<HTMLElement>('.onair-unassigned-card');
    expect(cards).toHaveLength(1);
    expect(cards[0].draggable).toBe(true);
    cards[0].click();
    expect(onQuickAdd).toHaveBeenCalledWith(plan.unassignedWatchingShows![0]);
  });

  it('dragging from Unassigned panel onto a matrix cell uses compatible effectAllowed/dropEffect and fires onDropOnCell', () => {
    const plan = makeBaseWeekPlan();
    const onDropOnCell = vi.fn();
    const unassigned = renderUnassignedPanel([], plan.unassignedWatchingShows ?? [], {
      onClose: vi.fn(),
      onSelectTrackedShow: vi.fn(),
      onQuickAddWatchingShow: vi.fn(),
    });
    const matrix = renderMatrixView(plan, {
      selectedSeriesId: null,
      selectedDay: null,
      onSelectTile: vi.fn(),
      onRemoveSlot: vi.fn(),
      onDropOnCell,
    });

    const card = unassigned.querySelector<HTMLElement>('.onair-unassigned-card')!;
    const thuEve = matrix.querySelector<HTMLElement>('.onair-matrix-cell[data-weekday="4"][data-day-part="evening"]')!;

    const store = new Map<string, string>();
    const dt = {
      effectAllowed: 'uninitialized',
      dropEffect: 'none',
      setData: (type: string, val: string) => { store.set(type, val); },
      getData: (type: string) => store.get(type) ?? '',
    };

    const dragStart = new Event('dragstart', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
    dragStart.dataTransfer = dt;
    card.dispatchEvent(dragStart);
    expect(dt.effectAllowed).toBe('copyMove');

    const dragOver = new Event('dragover', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
    dragOver.dataTransfer = dt;
    thuEve.dispatchEvent(dragOver);
    expect(dragOver.defaultPrevented).toBe(true);
    expect(['copy', 'move']).toContain(dt.dropEffect);

    const drop = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
    drop.dataTransfer = dt;
    thuEve.dispatchEvent(drop);

    expect(onDropOnCell).toHaveBeenCalledTimes(1);
    expect(onDropOnCell.mock.calls[0][0].seriesId).toBe('watch-1');
    expect(onDropOnCell.mock.calls[0][1]).toEqual({ weekday: 4, dayPart: 'evening' });
  });
});
