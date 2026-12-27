import { describe, expect, it } from 'vitest';
import {
  applyRhythmPreset,
  autoSpreadLibraryShows,
  buildApplySelections,
  buildInitialShowDrafts,
  buildSkippedSeriesIds,
  computeWizardWeekPreview,
  detectMatchingPreset,
  getDraftSlotsForWeekday,
  shiftWeekday,
  toggleDraftWeekday,
  toggleDraftWeekdaySlot,
} from '../src/core/onboarding';
import type { OnboardingShowCandidate, UserPreferences } from '../src/core/types';

const BASE_PREFS: UserPreferences = {
  slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
  dailyBudgets: { defaultMinutes: 120, perDayOverrides: {} },
  timeWindows: { morningStartHour: 8, afternoonStartHour: 14, eveningStartHour: 20 },
  titleDisplay: 'localized',
  hideHiatus: false,
  homePosition: 'afterMyMedia',
  hideHomeWhenBothDaysEmpty: false,
  movieEveningBehavior: 'pauseEveningTv',
  defaultAirOffsetDays: 0,
};

function makeShow(overrides: Partial<OnboardingShowCandidate> & { seriesId: string; title: string }): OnboardingShowCandidate {
  return {
    name: overrides.title,
    defaultRuntimeMinutes: 45,
    source: 'nextUp',
    isContinuing: false,
    isAiringNow: false,
    suggestedAction: 'library',
    alreadyTracked: false,
    ...overrides,
  };
}

describe('onboarding core helpers', () => {
  it('applies and detects watch rhythm presets accurately', () => {
    const wknd = applyRhythmPreset(BASE_PREFS, 'weekendHeavy');
    expect(wknd.dailyBudgets?.defaultMinutes).toBe(60);
    expect(wknd.dailyBudgets?.perDayOverrides['6']).toBe(180);
    expect(wknd.dailyBudgets?.perDayOverrides['7']).toBe(180);
    expect(detectMatchingPreset(wknd)).toBe('weekendHeavy');

    const light = applyRhythmPreset(BASE_PREFS, 'light');
    expect(light.slotBudgets.evening).toBe(45);
    expect(detectMatchingPreset(light)).toBe('light');
  });

  it('auto-spreads library shows across distinct weekdays while accounting for airing load', () => {
    const shows: OnboardingShowCandidate[] = [
      makeShow({ seriesId: 's1', title: 'Severance', defaultRuntimeMinutes: 50, source: 'continueWatching' }),
      makeShow({ seriesId: 's2', title: 'Andor', defaultRuntimeMinutes: 48 }),
      makeShow({ seriesId: 's3', title: 'Ted Lasso', defaultRuntimeMinutes: 32 }),
      makeShow({
        seriesId: 's4',
        title: 'White Lotus',
        defaultRuntimeMinutes: 60,
        isContinuing: true,
        isAiringNow: true,
        detectedAirWeekday: 7,
        suggestedAction: 'airing',
      }),
      makeShow({
        seriesId: 's5',
        title: 'Shogun',
        defaultRuntimeMinutes: 58,
        source: 'caughtUp',
        isContinuing: true,
        suggestedAction: 'waiting',
      }),
    ];

    const byId = new Map(shows.map((s) => [s.seriesId, s]));
    const initial = buildInitialShowDrafts(shows, 0);
    const spread = autoSpreadLibraryShows(initial, byId, BASE_PREFS, true);

    const assignedLibraryDays = ['s1', 's2', 's3'].map((id) => spread.get(id)!.weekdays[0]);
    // All 3 library shows land on distinct days, and none collide with Sunday where White Lotus already airs!
    expect(new Set(assignedLibraryDays).size).toBe(3);
    expect(assignedLibraryDays).not.toContain(7);

    const preview = computeWizardWeekPreview(spread, byId, BASE_PREFS);
    expect(preview.libraryCount).toBe(3);
    expect(preview.airingCount).toBe(1);
    expect(preview.waitingCount).toBe(1);
    expect(preview.unassignedLibraryCount).toBe(0);
    expect(preview.days.find((d) => d.weekday === 7)?.minutes).toBe(60);
  });

  it('excludes skipped and unassigned library shows when building apply selections', () => {
    const shows: OnboardingShowCandidate[] = [
      makeShow({ seriesId: 's1', title: 'Assigned Show' }),
      makeShow({ seriesId: 's2', title: 'Unassigned Show' }),
      makeShow({ seriesId: 's3', title: 'Skipped Show' }),
      makeShow({ seriesId: 's4', title: 'Airing Show', isAiringNow: true, suggestedAction: 'airing' }),
      makeShow({ seriesId: 's5', title: 'Waiting Show', source: 'caughtUp', suggestedAction: 'waiting' }),
    ];

    const drafts = buildInitialShowDrafts(shows, 1);
    drafts.get('s1')!.weekdays = [1, 4];
    drafts.get('s3')!.action = 'skip';

    const selections = buildApplySelections(drafts);
    const ids = selections.map((s) => s.seriesId);
    expect(ids).toEqual(['s1', 's4', 's5']);
    expect(selections.find((s) => s.seriesId === 's4')?.airOffsetDays).toBe(1);
    expect(shiftWeekday(7, 1)).toBe(1);

    // Both explicitly skipped and unassigned library shows are collected for DismissedUnassignedSeriesIds
    expect(buildSkippedSeriesIds(drafts)).toEqual(['s2', 's3']);
  });

  it('toggles one exclusive part of day per weekday and computes accurate preview runtimes', () => {
    const show = makeShow({ seriesId: 's1', title: 'Overcompensating', defaultRuntimeMinutes: 38 });
    const byId = new Map([[show.seriesId, show]]);
    const drafts = buildInitialShowDrafts([show], 0);
    const draft = drafts.get('s1')!;

    // Pick Tue and Sat (both seed with Evening)
    toggleDraftWeekday(draft, 2);
    toggleDraftWeekday(draft, 6);
    // Switch Sat to Morning and Tue to Afternoon (1 exclusive slot per day!)
    toggleDraftWeekdaySlot(draft, 6, 'morning');
    toggleDraftWeekdaySlot(draft, 2, 'afternoon');

    expect(getDraftSlotsForWeekday(draft, 2)).toEqual(['afternoon']);
    expect(getDraftSlotsForWeekday(draft, 6)).toEqual(['morning']);

    const preview = computeWizardWeekPreview(drafts, byId, BASE_PREFS);
    expect(preview.days.find((d) => d.weekday === 2)?.minutes).toBe(38);
    expect(preview.days.find((d) => d.weekday === 6)?.minutes).toBe(38);

    const selections = buildApplySelections(drafts);
    expect(selections[0].weekdayTimeSlots[2]).toEqual(['afternoon']);
    expect(selections[0].weekdayTimeSlots[6]).toEqual(['morning']);

    // Clicking the already-selected slot on Tue toggles Tue off cleanly
    toggleDraftWeekdaySlot(draft, 2, 'afternoon');
    expect(draft.weekdays).toEqual([6]);
  });

  it('pre-fills existing tracked schedule when re-running the Setup Wizard', () => {
    const tracked = makeShow({
      seriesId: 's-existing',
      title: 'Overcompensating',
      alreadyTracked: true,
      existingMode: 'library',
      existingStatus: 'active',
      existingWeekdays: [2, 6],
      existingWeekdayTimeSlots: { '2': ['evening'], '6': ['morning', 'evening'] },
      existingPreferredTimeOfDay: 'evening',
      existingAirOffsetDays: 0,
    });

    const drafts = buildInitialShowDrafts([tracked], 1);
    const d = drafts.get('s-existing')!;
    expect(d.action).toBe('library');
    expect(d.weekdays).toEqual([2, 6]);
    expect(getDraftSlotsForWeekday(d, 6)).toEqual(['morning', 'evening']);
  });
});
