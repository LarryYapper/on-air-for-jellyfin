// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onAirApi } from '../src/api/client';
import { createShowAtSlot } from '../src/core/dragDrop';
import {
  isImagePreloadingPaused,
  pauseImagePreloading,
  preloadImageUrls,
  resetPreloadedImageCache,
  resumeImagePreloading,
} from '../src/core/imagePreloader';
import {
  applyOptimisticMoveMovie,
  applyOptimisticSetMoviePlayed,
} from '../src/core/optimistic';
import type {
  LibraryMovieItem,
  MoviesPlanResponse,
  TrackedShowView,
  WeekPlanResponse,
} from '../src/core/types';
import { renderInspectorPanel } from '../src/ui/inspectorPanel';
import { MovieModalController } from '../src/ui/movieModal';
import { PlannerModalController } from '../src/ui/plannerModal';

function makeWeekPlan(): WeekPlanResponse {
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
        title: 'Severance',
        name: 'Severance',
        imageTag: 'tag-sev',
        mode: 'library',
        status: 'active',
        weekdays: [1, 4],
        weekdayTimeSlots: { '1': ['evening'], '4': ['evening'] },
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
    ],
    waitingShows: [],
    unassignedWatchingShows: [],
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

function makeMoviesPlan(): MoviesPlanResponse {
  return {
    todayDate: '2026-12-26',
    tomorrowDate: '2026-12-27',
    defaultMovieEveningBehavior: 'pauseEveningTv',
    weekdayTvEveningLoads: [
      { weekday: 6, libraryShowCount: 1, airingShowCount: 0, totalRuntimeMinutes: 48, showTitles: ['Severance'] },
      { weekday: 7, libraryShowCount: 0, airingShowCount: 0, totalRuntimeMinutes: 0, showTitles: [] },
    ],
    tonight: [
      {
        movieId: 'mov-dune',
        date: '2026-12-26',
        title: 'Dune: Part Two',
        productionYear: 2024,
        runtimeMinutes: 166,
        imageTag: 'tag-dune',
        isPlayed: false,
        pauseEveningTvOverride: false,
        effectivePauseEveningTv: false,
        eveningTvShowCount: 1,
      },
    ],
    tomorrow: [],
    upcoming: [],
    watchlist: [
      {
        movieId: 'mov-arrival',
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

function makeBrowseMovies(): LibraryMovieItem[] {
  return [
    {
      movieId: 'mov-anatomy',
      title: 'Anatomy of a Fall',
      name: 'Anatomy of a Fall',
      productionYear: 2023,
      runtimeMinutes: 151,
      imageTag: 'tag-anat',
      isPlayed: false,
      inWatchlist: false,
      scheduledDates: [],
    },
    {
      movieId: 'mov-holdovers',
      title: 'The Holdovers',
      name: 'The Holdovers',
      productionYear: 2023,
      runtimeMinutes: 133,
      imageTag: 'tag-hold',
      isPlayed: false,
      inWatchlist: false,
      scheduledDates: [],
    },
  ];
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

describe('On Air v2.2 Performance, Movies D&D, Mark Watched & Airing Defaults', () => {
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
    resetPreloadedImageCache();
    document.body.innerHTML = '';
  });

  describe('Throttled & pausable imagePreloader', () => {
    it('enforces max 2 images in flight and pauses/resumes cleanly during drag or mutations', async () => {
      vi.useFakeTimers();
      const pendingLoads: Array<{ src: string; completeLoad: () => void }> = [];

      class ControlledImage {
        public decoding = '';
        public onload: (() => void) | null = null;
        public onerror: (() => void) | null = null;
        public complete = false;
        private _src = '';
        public get src() {
          return this._src;
        }
        public set src(value: string) {
          this._src = value;
          pendingLoads.push({
            src: value,
            completeLoad: () => {
              this.complete = true;
              this.onload?.();
            },
          });
        }
      }

      vi.stubGlobal('Image', ControlledImage);

      preloadImageUrls([
        'http://jellyfin.local:8096/1.jpg',
        'http://jellyfin.local:8096/2.jpg',
        'http://jellyfin.local:8096/3.jpg',
        'http://jellyfin.local:8096/4.jpg',
      ]);

      await vi.advanceTimersByTimeAsync(100);
      // Strictly max 2 concurrent in flight!
      expect(pendingLoads.map((p) => p.src)).toEqual([
        'http://jellyfin.local:8096/1.jpg',
        'http://jellyfin.local:8096/2.jpg',
      ]);

      // Pause while dragging: finishing image #1 must NOT start image #3
      pauseImagePreloading('drag');
      expect(isImagePreloadingPaused()).toBe(true);
      pendingLoads[0].completeLoad();
      await vi.advanceTimersByTimeAsync(500);
      expect(pendingLoads).toHaveLength(2);

      // Resume after drag: image #3 starts after cooldown, still capped at 2 in flight (#2 + #3)
      resumeImagePreloading('drag');
      expect(isImagePreloadingPaused()).toBe(false);
      await vi.advanceTimersByTimeAsync(200);
      expect(pendingLoads.map((p) => p.src)).toEqual([
        'http://jellyfin.local:8096/1.jpg',
        'http://jellyfin.local:8096/2.jpg',
        'http://jellyfin.local:8096/3.jpg',
      ]);

      // Finish #2 and #3 -> #4 loads
      pendingLoads[1].completeLoad();
      pendingLoads[2].completeLoad();
      await vi.advanceTimersByTimeAsync(200);
      expect(pendingLoads.map((p) => p.src)).toEqual([
        'http://jellyfin.local:8096/1.jpg',
        'http://jellyfin.local:8096/2.jpg',
        'http://jellyfin.local:8096/3.jpg',
        'http://jellyfin.local:8096/4.jpg',
      ]);

      vi.unstubAllGlobals();
    });
  });

  describe('Instant SWR tab switching memory', () => {
    it('reopens Planner and Movies in 0ms from fresh cache with zero loading flash and zero redundant fetches', async () => {
      const weekPlan = makeWeekPlan();
      const moviesPlan = makeMoviesPlan();

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/OnAir/Plan/Week')) {
          return new Response(JSON.stringify(weekPlan), { status: 200 });
        }
        if (url.includes('/OnAir/Movies')) {
          return new Response(JSON.stringify(moviesPlan), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      });

      const planner = new PlannerModalController({
        onPlanMutated: vi.fn(),
        onSwitchToMovies: vi.fn(),
      });
      const movies = new MovieModalController({
        onMoviesMutated: vi.fn(),
        onSwitchToTvPlanner: vi.fn(),
      });

      // 1st open fetches once each
      await planner.open('week');
      planner.close();
      await movies.open();
      movies.close();
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Switching back to TV Shows & Movies within 60s uses fresh cache (0 extra fetches, 0 spinner!)
      await planner.open('week');
      expect(document.querySelector('.onair-modal-loading')).toBeNull();
      planner.close();

      await movies.open();
      expect(document.querySelector('.onair-modal-loading')).toBeNull();
      movies.close();

      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('keeps cached MoviesPlan available for 0ms render even after a TV show mutation marks it stale', async () => {
      const weekPlan = makeWeekPlan();
      const moviesPlan = makeMoviesPlan();

      vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/OnAir/Movies')) {
          return new Response(JSON.stringify(moviesPlan), { status: 200 });
        }
        return new Response(JSON.stringify(weekPlan), { status: 200 });
      });

      await onAirApi.getMoviesPlan();
      expect(onAirApi.isMoviesPlanFresh()).toBe(true);

      await onAirApi.upsertShow('show-1', {
        mode: 'library',
        status: 'active',
        weekdays: [1],
        weekdayTimeSlots: { 1: ['evening'] },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
      });

      // Data stays cached for 0ms instant render, only marked stale for quiet background revalidation!
      expect(onAirApi.peekMoviesPlan()).not.toBeNull();
      expect(onAirApi.isMoviesPlanFresh()).toBe(false);
    });
  });

  describe('Movie Drag-and-Drop Plan & Replan', () => {
    it('applyOptimisticMoveMovie atomically moves a movie to another evening while preserving TV pause override', () => {
      const moved = applyOptimisticMoveMovie(makeMoviesPlan(), 'mov-dune', '2026-12-26', '2026-12-27');
      expect(moved.tonight).toHaveLength(0);
      expect(moved.tomorrow).toHaveLength(1);
      expect(moved.tomorrow[0].movieId).toBe('mov-dune');
      expect(moved.tomorrow[0].pauseEveningTvOverride).toBe(false);
    });

    it('drags a Watchlist card onto an evening to schedule, and drags a scheduled evening poster onto another day to replan', async () => {
      const moviesPlan = makeMoviesPlan();
      vi.spyOn(onAirApi, 'getMoviesPlan').mockResolvedValue(moviesPlan);
      const schedSpy = vi.spyOn(onAirApi, 'scheduleMovie').mockImplementation(async (movieId, date) => ({
        ...moviesPlan,
        tonight: moviesPlan.tonight.filter((m) => m.movieId !== movieId),
        tomorrow: [
          {
            movieId,
            date,
            title: movieId === 'mov-dune' ? 'Dune: Part Two' : 'Arrival',
            runtimeMinutes: 120,
            isPlayed: false,
          },
        ],
      }));
      const unschedSpy = vi.spyOn(onAirApi, 'unscheduleMovie').mockResolvedValue({
        ...moviesPlan,
        tonight: [],
      });

      const modal = new MovieModalController({
        onMoviesMutated: vi.fn(),
        onSwitchToTvPlanner: vi.fn(),
      });
      await modal.open();

      const dialog = document.querySelector<HTMLDialogElement>('dialog.onair-movie-modal')!;

      // 1. Drag Watchlist card (Arrival) onto Tomorrow (2026-12-27)
      const arrivalCard = dialog.querySelector<HTMLElement>('.onair-mcard[data-movie-id="mov-arrival"]')!;
      const tomorrowCol = dialog.querySelector<HTMLElement>('.onair-movie-cal-day[data-date="2026-12-27"]')!;
      const dt1 = createMockDataTransfer();

      const ds1 = new Event('dragstart', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt1 };
      ds1.dataTransfer = dt1;
      arrivalCard.dispatchEvent(ds1);

      const drop1 = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt1 };
      drop1.dataTransfer = dt1;
      tomorrowCol.dispatchEvent(drop1);

      // 0ms optimistic placement on Tomorrow!
      expect(dialog.querySelector('.onair-movie-cal-day[data-date="2026-12-27"] .onair-movie-cal-item[data-movie-id="mov-arrival"]')).not.toBeNull();
      await vi.waitFor(() => {
        expect(schedSpy).toHaveBeenCalledWith('mov-arrival', '2026-12-27', undefined);
      });

      // 2. Drag already-scheduled Dune from Tonight (2026-12-26) onto Monday (2026-12-28) to replan!
      schedSpy.mockClear();
      unschedSpy.mockClear();

      const duneTile = dialog.querySelector<HTMLElement>('.onair-movie-cal-item[data-movie-id="mov-dune"]')!;
      expect(duneTile.draggable).toBe(true);
      const monCol = dialog.querySelector<HTMLElement>('.onair-movie-cal-day[data-date="2026-12-28"]')!;
      const dt2 = createMockDataTransfer();

      const ds2 = new Event('dragstart', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt2 };
      ds2.dataTransfer = dt2;
      duneTile.dispatchEvent(ds2);

      const drop2 = new Event('drop', { bubbles: true, cancelable: true }) as Event & { dataTransfer?: typeof dt2 };
      drop2.dataTransfer = dt2;
      monCol.dispatchEvent(drop2);

      // 0ms optimistic move: gone from Tonight, present on Monday!
      expect(dialog.querySelector('.onair-movie-cal-day[data-date="2026-12-26"] .onair-movie-cal-item[data-movie-id="mov-dune"]')).toBeNull();
      expect(dialog.querySelector('.onair-movie-cal-day[data-date="2026-12-28"] .onair-movie-cal-item[data-movie-id="mov-dune"]')).not.toBeNull();

      await vi.waitFor(() => {
        expect(unschedSpy).toHaveBeenCalledWith('mov-dune', '2026-12-26');
        expect(schedSpy).toHaveBeenCalledWith('mov-dune', '2026-12-28', false);
      });

      modal.close();
    });
  });

  describe('Mark Movie as Watched & Exclude Planned in Browse Unwatched', () => {
    it('onAirApi.setMoviePlayed calls POST OnAir/Movies/{id}/Played with { played }', async () => {
      const updated = applyOptimisticSetMoviePlayed(makeMoviesPlan(), 'mov-dune', true);
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify(updated), { status: 200 }),
      );

      const res = await onAirApi.setMoviePlayed('mov-dune', true);
      // Marking watched removes the movie from Scheduled (Tonight) immediately.
      expect(res.tonight).toHaveLength(0);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(String(url)).toMatch(/\/OnAir\/Movies\/mov-dune\/Played\?localDate=/);
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({ played: true });
    });

    it('sends excludePlanned=true when browsing Unwatched and immediately filters scheduled/watchlisted/watched movies client-side', async () => {
      const moviesPlan = makeMoviesPlan();
      const browseItems = makeBrowseMovies();

      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes('/OnAir/Library/Movies')) {
          return new Response(JSON.stringify(browseItems), { status: 200 });
        }
        if (url.includes('/OnAir/Movies/Watchlist/')) {
          return new Response(
            JSON.stringify({
              ...moviesPlan,
              watchlist: [browseItems[0], ...moviesPlan.watchlist],
            }),
            { status: 200 },
          );
        }
        if (url.includes('/Played')) {
          return new Response(JSON.stringify(moviesPlan), { status: 200 });
        }
        return new Response(JSON.stringify(moviesPlan), { status: 200 });
      });

      const modal = new MovieModalController({
        onMoviesMutated: vi.fn(),
        onSwitchToTvPlanner: vi.fn(),
      });
      await modal.open();

      const dialog = document.querySelector<HTMLDialogElement>('dialog.onair-movie-modal')!;
      // Switch to Browse Library tab
      const browseTab = Array.from(dialog.querySelectorAll<HTMLButtonElement>('.onair-movie-shelf-tabs .onair-tab-btn'))
        .find((b) => b.textContent?.includes('Browse Library'))!;
      browseTab.click();

      await vi.waitFor(() => {
        expect(dialog.querySelectorAll('.onair-mcard')).toHaveLength(2);
      });

      // Verify excludePlanned=true was sent on the browse request
      const browseCall = fetchSpy.mock.calls.find(([u]) => String(u).includes('/OnAir/Library/Movies'));
      expect(String(browseCall?.[0])).toContain('unwatchedOnly=true');
      expect(String(browseCall?.[0])).toContain('excludePlanned=true');

      // Bookmark Anatomy of a Fall -> vanishes in 0ms from Browse Unwatched!
      const anatCard = dialog.querySelector<HTMLElement>('.onair-mcard[data-movie-id="mov-anatomy"]')!;
      anatCard.querySelector<HTMLButtonElement>('.onair-mcard-bm')!.click();
      expect(dialog.querySelector('.onair-mcard[data-movie-id="mov-anatomy"]')).toBeNull();
      expect(dialog.querySelectorAll('.onair-mcard')).toHaveLength(1);

      // Mark The Holdovers as Watched -> vanishes in 0ms from Browse Unwatched and calls /Played!
      const holdCard = dialog.querySelector<HTMLElement>('.onair-mcard[data-movie-id="mov-holdovers"]')!;
      holdCard.querySelector<HTMLButtonElement>('.onair-mcard-watched')!.click();
      expect(dialog.querySelector('.onair-mcard[data-movie-id="mov-holdovers"]')).toBeNull();

      await vi.waitFor(() => {
        expect(fetchSpy.mock.calls.some(([u]) => String(u).includes('/OnAir/Movies/mov-holdovers/Played'))).toBe(true);
      });

      modal.close();
    });
  });

  describe('Default Airing Behavior = On Air Day', () => {
    it('defaults Airing shows to empty weekdays (On air day) in createShowAtSlot and Inspector mode toggle', () => {
      const created = createShowAtSlot({ weekday: 3, dayPart: 'evening' }, 'airing');
      expect(created.mode).toBe('airing');
      expect(created.weekdays).toEqual([]);
      expect(created.weekdayTimeSlots).toEqual({});
      expect(created.preferredTimeOfDay).toBe('evening');

      const show: TrackedShowView = makeWeekPlan().activeShows[0];
      const onUpdateShow = vi.fn();
      const panel = renderInspectorPanel(show, 1, {
        onClose: vi.fn(),
        onUpdateShow,
        onMoveToWaiting: vi.fn(),
        onRemoveShow: vi.fn(),
      });

      const airingBtn = Array.from(panel.querySelectorAll<HTMLButtonElement>('.onair-seg-opt'))
        .find((b) => b.textContent === 'Airing')!;
      airingBtn.click();

      expect(onUpdateShow).toHaveBeenCalledTimes(1);
      const [, req] = onUpdateShow.mock.calls[0];
      expect(req.mode).toBe('airing');
      expect(req.weekdays).toEqual([]);
      expect(req.weekdayTimeSlots).toEqual({});
    });
  });
});
