// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onAirApi } from '../src/api/client';
import {
  preloadDayPlanArtwork,
  preloadImageUrls,
  preloadMoviesPlanArtwork,
  preloadWeekPlanArtwork,
  resetPreloadedImageCache,
} from '../src/core/imagePreloader';
import { applyOptimisticDismissUnassigned } from '../src/core/optimistic';
import type {
  DayPlanResponse,
  LibraryShowSearchItem,
  MoviesPlanResponse,
  WeekPlanResponse,
} from '../src/core/types';
import { HomeSectionController } from '../src/ui/homeSection';
import { MovieModalController } from '../src/ui/movieModal';
import { PlannerModalController } from '../src/ui/plannerModal';
import { renderUnassignedPanel } from '../src/ui/unassignedPanel';

function makeWeekPlan(): WeekPlanResponse {
  return {
    localDate: '2026-12-26',
    weekStartDate: '2026-12-21',
    weekEndDate: '2026-12-27',
    currentIsoWeekday: 6,
    cells: [
      {
        weekday: 6,
        dayPart: 'evening',
        totalRuntimeMinutes: 48,
        budgetMinutes: 90,
        entries: [
          {
            seriesId: 'show-1',
            title: 'Severance',
            imageTag: 'tag-sev',
            mode: 'library',
            weekday: 6,
            dayPart: 'evening',
            effectiveRuntimeMinutes: 48,
            isHiatus: false,
          },
        ],
      },
    ],
    daySummaries: [],
    activeShows: [
      {
        seriesId: 'show-1',
        title: 'Severance',
        name: 'Severance',
        imageTag: 'tag-sev',
        mode: 'library',
        status: 'active',
        weekdays: [6],
        weekdayTimeSlots: { '6': ['evening'] },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        defaultRuntimeMinutes: 48,
        runtimeOverrideMinutes: null,
        effectiveRuntimeMinutes: 48,
        isEnded: false,
        seriesStatus: 'Continuing',
        isHiatus: false,
        hasNewSeasonAvailable: false,
        addedAtUtc: '2026-12-01T00:00:00Z',
      },
      {
        seriesId: 'tracked-unassigned-1',
        title: 'The Bear',
        name: 'The Bear',
        imageTag: 'tag-bear',
        mode: 'library',
        status: 'active',
        weekdays: [],
        weekdayTimeSlots: {},
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        defaultRuntimeMinutes: 33,
        runtimeOverrideMinutes: null,
        effectiveRuntimeMinutes: 33,
        isEnded: false,
        seriesStatus: 'Continuing',
        isHiatus: false,
        hasNewSeasonAvailable: false,
        addedAtUtc: '2026-12-10T00:00:00Z',
      },
    ],
    waitingShows: [
      {
        seriesId: 'wait-1',
        title: 'Slow Horses',
        name: 'Slow Horses',
        imageTag: 'tag-sh',
        mode: 'library',
        status: 'waiting',
        weekdays: [5],
        weekdayTimeSlots: { '5': ['evening'] },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        defaultRuntimeMinutes: 44,
        runtimeOverrideMinutes: null,
        effectiveRuntimeMinutes: 44,
        isHiatus: false,
        hasNewSeasonAvailable: true,
        newEpisodeCode: 'S05E01',
        addedAtUtc: '2026-10-01T00:00:00Z',
      },
    ],
    unassignedWatchingShows: [
      {
        seriesId: 'watch-1',
        title: 'Silo',
        name: 'Silo',
        imageTag: 'tag-silo',
        defaultRuntimeMinutes: 49,
        source: 'continueWatching',
        nextEpisodeCode: 'S02E03',
        resumePercent: 45,
        isEnded: false,
      },
    ],
    hasWaitingNewSeason: true,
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

function makeDayPlan(overrides: Partial<DayPlanResponse> = {}): DayPlanResponse {
  return {
    activeDayPart: 'evening',
    today: {
      date: '2026-12-26',
      isoWeekday: 6,
      items: [
        {
          kind: 'episode',
          dayPart: 'evening',
          itemId: 'ep-1',
          seriesId: 'show-1',
          episodeId: 'ep-1',
          title: 'Severance',
          subtitle: 'Attila',
          episodeCode: 'S02E06',
          runtimeMinutes: 48,
          imageItemId: 'show-1',
          imageTag: 'tag-sev',
          backdropItemId: 'show-1',
          backdropImageTag: 'bd-sev',
          isCompleted: false,
          isAvailableInLibrary: true,
        },
      ],
    },
    tomorrow: {
      date: '2026-12-27',
      isoWeekday: 7,
      items: [
        {
          kind: 'episode',
          dayPart: 'morning',
          itemId: 'ep-2',
          seriesId: 'show-2',
          episodeId: 'ep-2',
          title: 'Ted Lasso',
          subtitle: 'Tan Lines',
          episodeCode: 'S01E05',
          runtimeMinutes: 32,
          imageItemId: 'show-2',
          imageTag: 'tag-ted',
          backdropItemId: 'show-2',
          backdropImageTag: 'bd-ted',
          isCompleted: false,
          isAvailableInLibrary: true,
        },
      ],
    },
    preferences: makeWeekPlan().preferences,
    waitingNewSeasonCount: 1,
    readyWaitingShows: [
      {
        seriesId: 'wait-1',
        title: 'Slow Horses',
        imageTag: 'tag-sh',
        hasNewSeasonAvailable: true,
        newEpisodeCode: 'S05E01',
      },
    ],
    hasAnyTrackedContent: true,
    ...overrides,
  };
}

function makeMoviesPlan(): MoviesPlanResponse {
  return {
    todayDate: '2026-12-26',
    tomorrowDate: '2026-12-27',
    defaultMovieEveningBehavior: 'pauseEveningTv',
    weekdayTvEveningLoads: [],
    tonight: [
      {
        movieId: 'mov-1',
        date: '2026-12-26',
        title: 'Dune: Part Two',
        productionYear: 2024,
        runtimeMinutes: 166,
        imageTag: 'tag-dune',
        isPlayed: false,
      },
    ],
    tomorrow: [],
    upcoming: [
      {
        movieId: 'mov-2',
        date: '2027-01-01',
        title: 'Interstellar',
        productionYear: 2014,
        runtimeMinutes: 169,
        imageTag: 'tag-inter',
        isPlayed: false,
      },
    ],
    watchlist: [
      {
        movieId: 'mov-3',
        title: 'Arrival',
        name: 'Arrival',
        productionYear: 2016,
        runtimeMinutes: 116,
        imageTag: 'tag-arr',
        isPlayed: false,
        inWatchlist: true,
        scheduledDates: [],
      },
    ],
  };
}

function createMockDataTransfer() {
  const store = new Map<string, string>();
  return {
    effectAllowed: 'uninitialized',
    dropEffect: 'none',
    setData: (type: string, val: string) => {
      store.set(type, val);
    },
    getData: (type: string) => store.get(type) ?? '',
  };
}

describe('On Air v2.1 UX improvements', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    onAirApi.invalidateCaches();
    resetPreloadedImageCache();
    window.ApiClient = {
      serverAddress: () => 'http://jellyfin.local:8096',
      accessToken: () => 'test-token',
      getCurrentUserId: () => 'user-1',
      serverId: () => 'server-1',
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('dismissUnassigned & Unassigned skip button', () => {
    it('optimistically removes watching and 0-day tracked shows without touching scheduled shows', () => {
      const plan = makeWeekPlan();

      const afterWatch = applyOptimisticDismissUnassigned(plan, 'watch-1');
      expect(afterWatch.unassignedWatchingShows).toHaveLength(0);
      expect(afterWatch.activeShows).toHaveLength(2);

      const afterTracked = applyOptimisticDismissUnassigned(afterWatch, 'tracked-unassigned-1');
      expect(afterTracked.activeShows.map((s) => s.seriesId)).toEqual(['show-1']);
    });

    it('renders a dismiss button on every Unassigned card that stops propagation from card click', () => {
      const plan = makeWeekPlan();
      const onSelectTracked = vi.fn();
      const onQuickAdd = vi.fn();
      const onDismiss = vi.fn();

      const panel = renderUnassignedPanel(
        plan.activeShows.filter((s) => s.weekdays.length === 0),
        plan.unassignedWatchingShows ?? [],
        {
          onClose: vi.fn(),
          onSelectTrackedShow: onSelectTracked,
          onQuickAddWatchingShow: onQuickAdd,
          onDismissUnassignedShow: onDismiss,
        },
      );

      const dismissBtns = panel.querySelectorAll<HTMLButtonElement>('.onair-unassigned-dismiss-btn');
      expect(dismissBtns).toHaveLength(2);

      dismissBtns[0].click();
      expect(onDismiss).toHaveBeenNthCalledWith(1, 'tracked-unassigned-1', true);
      expect(onSelectTracked).not.toHaveBeenCalled();

      dismissBtns[1].click();
      expect(onDismiss).toHaveBeenNthCalledWith(2, 'watch-1', false);
      expect(onQuickAdd).not.toHaveBeenCalled();
    });

    it('onAirApi.dismissUnassignedShow calls POST OnAir/Shows/{id}/DismissUnassigned', async () => {
      const plan = makeWeekPlan();
      plan.unassignedWatchingShows = [];
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(plan), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      );

      const res = await onAirApi.dismissUnassignedShow('watch-1');
      expect(res.unassignedWatchingShows).toEqual([]);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(String(url)).toMatch(/\/OnAir\/Shows\/watch-1\/DismissUnassigned\?localDate=/);
      expect(init?.method).toBe('POST');
    });

    it('PlannerModalController removes an unassigned watching show in 0ms and commits dismissUnassignedShow', async () => {
      const plan = makeWeekPlan();
      vi.spyOn(onAirApi, 'getWeekPlan').mockResolvedValue(plan);
      const dismissSpy = vi.spyOn(onAirApi, 'dismissUnassignedShow').mockResolvedValue({
        ...plan,
        unassignedWatchingShows: [],
      });

      const controller = new PlannerModalController({
        onPlanMutated: vi.fn(),
        onSwitchToMovies: vi.fn(),
      });
      await controller.open('week');

      const dialog = document.querySelector<HTMLDialogElement>('dialog.onair-planner-modal')!;
      const watchCard = dialog.querySelector<HTMLElement>('.onair-unassigned-card[data-series-id="watch-1"]')!;
      expect(watchCard).not.toBeNull();

      watchCard.querySelector<HTMLButtonElement>('.onair-unassigned-dismiss-btn')!.click();

      // 0ms optimistic removal before API resolves
      expect(dialog.querySelector('.onair-unassigned-card[data-series-id="watch-1"]')).toBeNull();
      await vi.waitFor(() => {
        expect(dismissSpy).toHaveBeenCalledWith('watch-1');
      });
      controller.close();
    });
  });

  describe('no Inspector switch on Unassigned drop & auto-close Search', () => {
    it('keeps the Unassigned panel open after dragging a show from Unassigned onto the grid, while clicking a tile opens Inspector', async () => {
      const plan = makeWeekPlan();
      vi.spyOn(onAirApi, 'getWeekPlan').mockResolvedValue(plan);
      const upsertSpy = vi.spyOn(onAirApi, 'upsertShow').mockImplementation(async (_id, _req) => ({
        ...plan,
        unassignedWatchingShows: [],
      }));

      const controller = new PlannerModalController({
        onPlanMutated: vi.fn(),
        onSwitchToMovies: vi.fn(),
      });
      await controller.open('week');

      const dialog = document.querySelector<HTMLDialogElement>('dialog.onair-planner-modal')!;
      expect(dialog.querySelector('.onair-unassigned-panel')).not.toBeNull();

      const watchCard = dialog.querySelector<HTMLElement>('.onair-unassigned-card[data-series-id="watch-1"]')!;
      const tueEve = dialog.querySelector<HTMLElement>('.onair-matrix-cell[data-weekday="2"][data-day-part="evening"]')!;

      const dt = createMockDataTransfer();
      const dragStart = new Event('dragstart', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
      dragStart.dataTransfer = dt;
      watchCard.dispatchEvent(dragStart);

      const drop = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
      drop.dataTransfer = dt;
      tueEve.dispatchEvent(drop);

      // 0ms optimistic state: right rail MUST remain the Unassigned panel, NOT the Show Inspector!
      expect(dialog.querySelector('.onair-unassigned-panel')).not.toBeNull();
      expect(dialog.querySelector('.onair-inspector:not(.onair-unassigned-panel)')).toBeNull();

      await vi.waitFor(() => {
        expect(upsertSpy).toHaveBeenCalledTimes(1);
      });
      // Still stays on Unassigned panel after server reconciliation!
      expect(dialog.querySelector('.onair-unassigned-panel')).not.toBeNull();
      expect(dialog.querySelector('.onair-inspector:not(.onair-unassigned-panel)')).toBeNull();

      // Clicking an already-placed grid tile still opens Show Inspector as usual.
      const placedTile = dialog.querySelector<HTMLElement>('.onair-poster-tile')!;
      placedTile.click();
      expect(dialog.querySelector('.onair-inspector:not(.onair-unassigned-panel)')).not.toBeNull();
      expect(dialog.querySelector('.onair-unassigned-panel')).toBeNull();

      controller.close();
    });

    it('immediately clears query, hides search dropdown, and avoids opening Inspector when dragging or clicking a search result', async () => {
      vi.useFakeTimers();
      const plan = makeWeekPlan();
      const searchHits: LibraryShowSearchItem[] = [
        {
          seriesId: 'search-fallout',
          title: 'Fallout',
          name: 'Fallout',
          productionYear: 2024,
          defaultRuntimeMinutes: 55,
          imageTag: 'tag-fallout',
          seriesStatus: 'Continuing',
          isEnded: false,
          isTracked: false,
        },
      ];

      vi.spyOn(onAirApi, 'getWeekPlan').mockResolvedValue(plan);
      vi.spyOn(onAirApi, 'searchShows').mockResolvedValue(searchHits);
      vi.spyOn(onAirApi, 'upsertShow').mockResolvedValue(plan);

      const controller = new PlannerModalController({
        onPlanMutated: vi.fn(),
        onSwitchToMovies: vi.fn(),
      });
      await controller.open('week');

      const dialog = document.querySelector<HTMLDialogElement>('dialog.onair-planner-modal')!;
      const searchInput = dialog.querySelector<HTMLInputElement>('.onair-search-input')!;
      searchInput.value = 'fallout';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(150);

      const dropdown = dialog.querySelector<HTMLElement>('#onair-tv-search-dropdown')!;
      expect(dropdown.classList.contains('is-open')).toBe(true);
      const resultCard = dropdown.querySelector<HTMLElement>('.onair-search-result-card')!;
      expect(resultCard).not.toBeNull();

      // Drag search result onto Wednesday Afternoon
      const wedAft = dialog.querySelector<HTMLElement>('.onair-matrix-cell[data-weekday="3"][data-day-part="afternoon"]')!;
      const dt = createMockDataTransfer();
      const dragStart = new Event('dragstart', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
      dragStart.dataTransfer = dt;
      resultCard.dispatchEvent(dragStart);

      const drop = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt };
      drop.dataTransfer = dt;
      wedAft.dispatchEvent(drop);

      // Query cleared, dropdown closed, Inspector NOT auto-opened!
      expect(dialog.querySelector<HTMLInputElement>('.onair-search-input')!.value).toBe('');
      expect(dialog.querySelector<HTMLElement>('#onair-tv-search-dropdown')!.classList.contains('is-open')).toBe(false);
      expect(dialog.querySelector('.onair-inspector:not(.onair-unassigned-panel)')).toBeNull();

      // Repeat via click-to-add
      const searchInput2 = dialog.querySelector<HTMLInputElement>('.onair-search-input')!;
      searchInput2.value = 'fallout';
      searchInput2.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(150);

      const dropdown2 = dialog.querySelector<HTMLElement>('#onair-tv-search-dropdown')!;
      expect(dropdown2.classList.contains('is-open')).toBe(true);
      dropdown2.querySelector<HTMLElement>('.onair-search-result-card')!.click();

      expect(dialog.querySelector<HTMLInputElement>('.onair-search-input')!.value).toBe('');
      expect(dialog.querySelector<HTMLElement>('#onair-tv-search-dropdown')!.classList.contains('is-open')).toBe(false);
      expect(dialog.querySelector('.onair-inspector:not(.onair-unassigned-panel)')).toBeNull();

      controller.close();
    });
  });

  describe('TV Shows | Movies header switcher', () => {
    it('renders labeled TV Shows | Movies switcher beside brand in both Planner and Movie modals without far-right swap icons', async () => {
      vi.spyOn(onAirApi, 'getWeekPlan').mockResolvedValue(makeWeekPlan());
      vi.spyOn(onAirApi, 'getMoviesPlan').mockResolvedValue(makeMoviesPlan());
      const onSwitchToMovies = vi.fn();
      const onSwitchToTv = vi.fn();

      const planner = new PlannerModalController({
        onPlanMutated: vi.fn(),
        onSwitchToMovies,
      });
      await planner.open('week');

      const plannerDialog = document.querySelector<HTMLDialogElement>('dialog.onair-planner-modal')!;
      const plannerHeader = plannerDialog.querySelector('.onair-modal-header')!;
      expect(plannerHeader.children[0].classList.contains('onair-modal-brand')).toBe(true);
      expect(plannerHeader.children[1].classList.contains('onair-mode-switcher')).toBe(true);
      const pBtns = Array.from(plannerHeader.querySelectorAll<HTMLButtonElement>('.onair-mode-switch-btn'));
      expect(pBtns.map((b) => b.textContent)).toEqual(['TV Shows', 'Movies']);
      expect(pBtns[0].classList.contains('is-active')).toBe(true);
      // Sub-tabs preserved (Week, List, Browse, Waiting)
      expect(plannerHeader.querySelectorAll('.onair-modal-tabs .onair-tab-btn')).toHaveLength(4);
      // Far-right cryptic movie icon removed
      expect(plannerHeader.querySelector('button[aria-label="Open Evening Movie Picker"]')).toBeNull();

      pBtns[1].click();
      expect(onSwitchToMovies).toHaveBeenCalledTimes(1);

      const movies = new MovieModalController({
        onMoviesMutated: vi.fn(),
        onSwitchToTvPlanner: onSwitchToTv,
      });
      await movies.open();

      const movieDialog = document.querySelector<HTMLDialogElement>('dialog.onair-movie-modal')!;
      const movieHeader = movieDialog.querySelector('.onair-modal-header')!;
      expect(movieHeader.children[0].classList.contains('onair-modal-brand')).toBe(true);
      expect(movieHeader.children[1].classList.contains('onair-mode-switcher')).toBe(true);
      const mBtns = Array.from(movieHeader.querySelectorAll<HTMLButtonElement>('.onair-mode-switch-btn'));
      expect(mBtns.map((b) => b.textContent)).toEqual(['TV Shows', 'Movies']);
      expect(mBtns[1].classList.contains('is-active')).toBe(true);
      // Far-right cryptic calendar icon removed
      expect(movieHeader.querySelector('button[aria-label="Switch to Weekly TV Planner"]')).toBeNull();

      mBtns[0].click();
      expect(onSwitchToTv).toHaveBeenCalledTimes(1);
    });
  });

  describe('Home Screen readyWaitingShows notification banner', () => {
    it('renders New Season Available banner, restores show via setShowStatus, opens Waiting, and dismisses for session', async () => {
      const onOpenWaiting = vi.fn();
      const onWaitingShowRestored = vi.fn();
      const setStatusSpy = vi.spyOn(onAirApi, 'setShowStatus').mockResolvedValue(makeWeekPlan());

      const controller = new HomeSectionController({
        onOpenTvPlanner: vi.fn(),
        onOpenMoviePicker: vi.fn(),
        onOpenSetupWizard: vi.fn(),
        onDismissSetup: vi.fn(),
        onOpenWaiting,
        onWaitingShowRestored,
      });

      const container = document.createElement('div');
      document.body.appendChild(container);
      const dayPlan = makeDayPlan();
      controller.update(dayPlan);
      controller.mountInto(container);

      const banner = container.querySelector('.onair-ready-banner')!;
      expect(banner).not.toBeNull();
      expect(banner.textContent).toContain('New Season Available');
      expect(banner.textContent).toContain('Slow Horses');
      expect(banner.textContent).toContain('S05E01');
      expect(banner.querySelector('img.onair-ready-poster')).not.toBeNull();

      // View Waiting button
      banner.querySelector<HTMLButtonElement>('.onair-ready-view-btn')!.click();
      expect(onOpenWaiting).toHaveBeenCalledTimes(1);

      // Restore to Schedule button
      banner.querySelector<HTMLButtonElement>('.onair-ready-restore-btn')!.click();
      await vi.waitFor(() => {
        expect(setStatusSpy).toHaveBeenCalledWith('wait-1', 'active');
        expect(onWaitingShowRestored).toHaveBeenCalledWith('wait-1');
      });
      // Banner gone after restore
      expect(container.querySelector('.onair-ready-banner')).toBeNull();
    });

    it('dismisses the banner for the current session and keeps Home visible when readyWaitingShows exist even if days are empty', () => {
      const controller = new HomeSectionController({
        onOpenTvPlanner: vi.fn(),
        onOpenMoviePicker: vi.fn(),
        onOpenSetupWizard: vi.fn(),
        onDismissSetup: vi.fn(),
      });

      const container = document.createElement('div');
      document.body.appendChild(container);
      const emptyDaysWithReady = makeDayPlan({
        today: { date: '2026-12-26', isoWeekday: 6, items: [] },
        tomorrow: { date: '2026-12-27', isoWeekday: 7, items: [] },
        preferences: {
          ...makeWeekPlan().preferences,
          hideHomeWhenBothDaysEmpty: true,
        },
      });

      controller.update(emptyDaysWithReady);
      expect(controller.mountInto(container)).toBe(true);
      expect(container.querySelector('.onair-ready-banner')).not.toBeNull();

      container.querySelector<HTMLButtonElement>('.onair-ready-dismiss-btn')!.click();
      expect(container.querySelector('.onair-ready-banner')).toBeNull();
    });
  });

  describe('imagePreloader', () => {
    it('deduplicates URLs, sets decoding=async, and preloads Day, Week, and Movies artwork', async () => {
      vi.useFakeTimers();
      const loadedImages: Array<{ src: string; decoding: string }> = [];

      class FakeImage {
        public decoding = '';
        public onload: (() => void) | null = null;
        private _src = '';
        public get src() {
          return this._src;
        }
        public set src(value: string) {
          this._src = value;
          loadedImages.push({ src: value, decoding: this.decoding });
          setTimeout(() => this.onload?.(), 5);
        }
      }

      vi.stubGlobal('Image', FakeImage);

      preloadImageUrls([
        'http://jellyfin.local:8096/a.jpg',
        null,
        undefined,
        '',
        'http://jellyfin.local:8096/a.jpg',
        'http://jellyfin.local:8096/b.jpg',
      ]);
      await vi.advanceTimersByTimeAsync(1000);
      expect(loadedImages).toEqual([
        { src: 'http://jellyfin.local:8096/a.jpg', decoding: 'async' },
        { src: 'http://jellyfin.local:8096/b.jpg', decoding: 'async' },
      ]);

      // DayPlan: Today + Tomorrow posters + backdrops + readyWaitingShows
      loadedImages.length = 0;
      preloadDayPlanArtwork(makeDayPlan());
      await vi.advanceTimersByTimeAsync(2000);
      const dayUrls = loadedImages.map((i) => i.src);
      expect(dayUrls.some((u) => u.includes('/Items/show-1/Images/Primary'))).toBe(true);
      expect(dayUrls.some((u) => u.includes('/Items/show-1/Images/Backdrop/0'))).toBe(true);
      expect(dayUrls.some((u) => u.includes('/Items/show-2/Images/Primary'))).toBe(true);
      expect(dayUrls.some((u) => u.includes('/Items/show-2/Images/Backdrop/0'))).toBe(true);
      expect(dayUrls.some((u) => u.includes('/Items/wait-1/Images/Primary'))).toBe(true);

      // WeekPlan: tracked, unassigned, waiting posters
      loadedImages.length = 0;
      preloadWeekPlanArtwork(makeWeekPlan());
      await vi.advanceTimersByTimeAsync(2000);
      const weekUrls = loadedImages.map((i) => i.src);
      expect(weekUrls.some((u) => u.includes('/Items/show-1/Images/Primary') && u.includes('fillWidth=160'))).toBe(true);
      expect(weekUrls.some((u) => u.includes('/Items/watch-1/Images/Primary') && u.includes('fillWidth=96'))).toBe(true);
      expect(weekUrls.some((u) => u.includes('/Items/tracked-unassigned-1/Images/Primary'))).toBe(true);

      // MoviesPlan: tonight, upcoming, watchlist, and browse posters
      loadedImages.length = 0;
      preloadMoviesPlanArtwork(makeMoviesPlan(), [
        {
          movieId: 'mov-browse',
          title: 'Past Lives',
          name: 'Past Lives',
          runtimeMinutes: 106,
          imageTag: 'tag-pl',
          isPlayed: false,
          inWatchlist: false,
          scheduledDates: [],
        },
      ]);
      await vi.advanceTimersByTimeAsync(2000);
      const movieUrls = loadedImages.map((i) => i.src);
      expect(movieUrls.some((u) => u.includes('/Items/mov-1/Images/Primary'))).toBe(true);
      expect(movieUrls.some((u) => u.includes('/Items/mov-2/Images/Primary'))).toBe(true);
      expect(movieUrls.some((u) => u.includes('/Items/mov-3/Images/Primary'))).toBe(true);
      expect(movieUrls.some((u) => u.includes('/Items/mov-browse/Images/Primary'))).toBe(true);

      vi.unstubAllGlobals();
    });
  });
});
