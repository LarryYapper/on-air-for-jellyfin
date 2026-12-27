// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  registerStandaloneItemHandlers,
  setJellyfinItemPlayed,
} from '../src/api/client';
import type { DayPlanItem, DayPlanResponse } from '../src/core/types';
import { HomeSectionController } from '../src/ui/homeSection';

function makeDayPlan(items?: DayPlanItem[], tomorrowItems?: DayPlanItem[]): DayPlanResponse {
  return {
    activeDayPart: 'evening',
    today: {
      date: '2026-12-26',
      isoWeekday: 6,
      items: items ?? [
        {
          kind: 'episode',
          dayPart: 'evening',
          itemId: 'ep-sev-6',
          seriesId: 'show-1',
          episodeId: 'ep-sev-6',
          title: 'Severance',
          subtitle: 'Attila',
          episodeCode: 'S02E06',
          runtimeMinutes: 48,
          imageItemId: 'show-1',
          imageTag: 'tag-sev',
          playbackPositionTicks: 12_000_000_000,
          playbackProgressPercent: 42,
          showMode: 'library',
          isCompleted: false,
          isAvailableInLibrary: true,
        },
        {
          kind: 'movie',
          dayPart: 'evening',
          itemId: 'mov-dune',
          title: 'Dune: Part Two',
          subtitle: '2024',
          runtimeMinutes: 166,
          imageItemId: 'mov-dune',
          imageTag: 'tag-dune',
          isCompleted: true,
          isAvailableInLibrary: true,
        },
        {
          kind: 'episode',
          dayPart: 'evening',
          itemId: 'show-future',
          seriesId: 'show-future',
          title: 'Airing Soon',
          episodeCode: 'S03E01',
          showMode: 'airing',
          isCompleted: false,
          isAvailableInLibrary: false,
          airDateLabel: '2026-12-26',
        },
      ],
    },
    tomorrow: {
      date: '2026-12-27',
      isoWeekday: 7,
      items: tomorrowItems ?? [
        {
          kind: 'episode',
          dayPart: 'morning',
          itemId: 'ep-ted-5',
          seriesId: 'show-2',
          episodeId: 'ep-ted-5',
          title: 'Ted Lasso',
          subtitle: 'Tan Lines',
          episodeCode: 'S01E05',
          runtimeMinutes: 32,
          imageItemId: 'show-2',
          imageTag: 'tag-ted',
          showMode: 'library',
          isCompleted: false,
          isAvailableInLibrary: true,
        },
      ],
    },
    preferences: {
      slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
      dailyBudgets: { defaultMinutes: 120, perDayOverrides: {} },
      timeWindows: { morningStartHour: 8, afternoonStartHour: 14, eveningStartHour: 20 },
      titleDisplay: 'localized',
      hideHiatus: false,
      homePosition: 'afterMyMedia',
      hideHomeWhenBothDaysEmpty: false,
    },
    waitingNewSeasonCount: 0,
    hasAnyTrackedContent: true,
  };
}

describe('On Air v2.3 Home poster hover Mark Watched toggle', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    registerStandaloneItemHandlers(null);
    window.ApiClient = {
      serverAddress: () => 'http://jellyfin.local:8096',
      accessToken: () => 'test-token',
      getCurrentUserId: () => 'user-42',
      serverId: () => 'server-1',
    };
  });

  afterEach(() => {
    registerStandaloneItemHandlers(null);
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('renders top-right watch toggle on playable Today & Tomorrow cards (episodes + movies) and skips unavailable episodes', () => {
    const controller = new HomeSectionController({
      onOpenTvPlanner: vi.fn(),
      onOpenMoviePicker: vi.fn(),
      onOpenSetupWizard: vi.fn(),
      onDismissSetup: vi.fn(),
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    controller.update(makeDayPlan());
    controller.mountInto(container);

    const todayCards = container.querySelectorAll('.onair-home-card');
    expect(todayCards).toHaveLength(3);

    // Card 1: Playable unwatched episode -> has toggle button (not watched)
    const btn1 = todayCards[0].querySelector<HTMLButtonElement>('.onair-watch-toggle-btn')!;
    expect(btn1).not.toBeNull();
    expect(btn1.classList.contains('is-watched')).toBe(false);
    expect(btn1.title).toBe('Mark as watched');
    expect(btn1.getAttribute('aria-pressed')).toBe('false');

    // Card 2: Playable watched movie -> has toggle button (is-watched)
    const btn2 = todayCards[1].querySelector<HTMLButtonElement>('.onair-watch-toggle-btn')!;
    expect(btn2).not.toBeNull();
    expect(btn2.classList.contains('is-watched')).toBe(true);
    expect(btn2.title).toBe('Mark as unwatched');
    expect(btn2.getAttribute('aria-pressed')).toBe('true');

    // Card 3: Unavailable future episode -> no watch toggle button
    expect(todayCards[2].querySelector('.onair-watch-toggle-btn')).toBeNull();

    // Switch to Tomorrow -> playable Tomorrow card also has top-right watch toggle
    container.querySelector<HTMLButtonElement>('.onair-seg-btn:last-child')!.click();
    const tomorrowBtn = container.querySelector<HTMLButtonElement>('.onair-watch-toggle-btn');
    expect(tomorrowBtn).not.toBeNull();
    expect(tomorrowBtn!.title).toBe('Mark as watched');
  });

  it('optimistically toggles watched state in 0ms, clears progress, stops propagation, and fires onToggleItemWatched', async () => {
    const onOpen = vi.fn();
    registerStandaloneItemHandlers({ onOpen });

    let resolveToggle!: () => void;
    const onToggleItemWatched = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveToggle = resolve;
        }),
    );

    const controller = new HomeSectionController({
      onOpenTvPlanner: vi.fn(),
      onOpenMoviePicker: vi.fn(),
      onOpenSetupWizard: vi.fn(),
      onDismissSetup: vi.fn(),
      onToggleItemWatched,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const plan = makeDayPlan();
    controller.update(plan);
    controller.mountInto(container);

    const firstCard = container.querySelectorAll('.onair-home-card')[0];
    const watchBtn = firstCard.querySelector<HTMLButtonElement>('.onair-watch-toggle-btn')!;
    const progressEl = firstCard.querySelector<HTMLElement>('.onair-card-progress')!;
    expect(progressEl.hidden).toBe(false);

    // Click top-right checkmark -> 0ms optimistic state BEFORE promise settles!
    watchBtn.click();

    expect(onOpen).not.toHaveBeenCalled();
    expect(plan.today.items[0].isCompleted).toBe(true);
    expect(plan.today.items[0].playbackPositionTicks).toBe(0);
    expect(plan.today.items[0].playbackProgressPercent).toBeNull();
    expect(firstCard.classList.contains('is-completed')).toBe(true);
    expect(watchBtn.classList.contains('is-watched')).toBe(true);
    expect(watchBtn.title).toBe('Mark as unwatched');
    expect(progressEl.hidden).toBe(true);
    expect(onToggleItemWatched).toHaveBeenCalledTimes(1);
    expect(onToggleItemWatched).toHaveBeenCalledWith(plan.today.items[0], true);

    resolveToggle();

    // Clicking again toggles back to unwatched in 0ms
    watchBtn.click();
    expect(plan.today.items[0].isCompleted).toBe(false);
    expect(firstCard.classList.contains('is-completed')).toBe(false);
    expect(watchBtn.classList.contains('is-watched')).toBe(false);
    expect(watchBtn.title).toBe('Mark as watched');
    expect(onToggleItemWatched).toHaveBeenLastCalledWith(plan.today.items[0], false);
  });

  it('rolls back optimistic watched toggle if onToggleItemWatched rejects', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onToggleItemWatched = vi.fn().mockRejectedValue(new Error('network down'));

    const controller = new HomeSectionController({
      onOpenTvPlanner: vi.fn(),
      onOpenMoviePicker: vi.fn(),
      onOpenSetupWizard: vi.fn(),
      onDismissSetup: vi.fn(),
      onToggleItemWatched,
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const plan = makeDayPlan();
    controller.update(plan);
    controller.mountInto(container);

    const firstCard = container.querySelectorAll('.onair-home-card')[0];
    const watchBtn = firstCard.querySelector<HTMLButtonElement>('.onair-watch-toggle-btn')!;

    watchBtn.click();
    expect(firstCard.classList.contains('is-completed')).toBe(true);

    await vi.waitFor(() => {
      expect(plan.today.items[0].isCompleted).toBe(false);
      expect(plan.today.items[0].playbackProgressPercent).toBe(42);
      expect(firstCard.classList.contains('is-completed')).toBe(false);
      expect(watchBtn.classList.contains('is-watched')).toBe(false);
    });
  });

  it('defaults to Jellyfin PlayedItems endpoint when onToggleItemWatched is omitted and supports POST/DELETE', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ Played: true }), { status: 200 }),
    );

    const controller = new HomeSectionController({
      onOpenTvPlanner: vi.fn(),
      onOpenMoviePicker: vi.fn(),
      onOpenSetupWizard: vi.fn(),
      onDismissSetup: vi.fn(),
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    controller.update(makeDayPlan());
    controller.mountInto(container);

    // Click unwatched episode -> POST /Users/user-42/PlayedItems/ep-sev-6
    const cards = container.querySelectorAll('.onair-home-card');
    cards[0].querySelector<HTMLButtonElement>('.onair-watch-toggle-btn')!.click();

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    expect(String(fetchSpy.mock.calls[0][0])).toBe('http://jellyfin.local:8096/Users/user-42/PlayedItems/ep-sev-6');
    expect(fetchSpy.mock.calls[0][1]?.method).toBe('POST');

    // Direct helper DELETE check
    await setJellyfinItemPlayed('mov-dune', false);
    expect(String(fetchSpy.mock.calls[1][0])).toBe('http://jellyfin.local:8096/Users/user-42/PlayedItems/mov-dune');
    expect(fetchSpy.mock.calls[1][1]?.method).toBe('DELETE');
  });
});
