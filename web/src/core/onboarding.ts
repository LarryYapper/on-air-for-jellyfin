import { getDailyLimitForWeekday } from './matrix';
import { ALL_WEEKDAYS } from './time';
import type {
  DailyBudgetPreferences,
  DayPart,
  IsoWeekday,
  OnboardingShowAction,
  OnboardingShowCandidate,
  OnboardingShowSelection,
  SlotBudgetPreferences,
  UserPreferences,
} from './types';

export type RhythmPresetId = 'light' | 'balanced' | 'weekendHeavy';

export interface RhythmPreset {
  id: RhythmPresetId;
  label: string;
  tagline: string;
  detail: string;
  slotBudgets: SlotBudgetPreferences;
  dailyBudgets: DailyBudgetPreferences;
}

export const RHYTHM_PRESETS: RhythmPreset[] = [
  {
    id: 'light',
    label: 'Light',
    tagline: '~45m / day',
    detail: 'One episode a day, unhurried pace',
    slotBudgets: { morning: 30, afternoon: 45, evening: 45 },
    dailyBudgets: { defaultMinutes: 60, perDayOverrides: {} },
  },
  {
    id: 'balanced',
    label: 'Balanced',
    tagline: '~2h / day',
    detail: '45m Morn · 1h Aft · 1h 30m Eve',
    slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
    dailyBudgets: { defaultMinutes: 120, perDayOverrides: {} },
  },
  {
    id: 'weekendHeavy',
    label: 'Weekend Heavy',
    tagline: '1h / 3h wkend',
    detail: 'Crisp weeknights, longer Sat & Sun',
    slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
    dailyBudgets: {
      defaultMinutes: 60,
      perDayOverrides: { '6': 180, '7': 180 },
    },
  },
];

export interface WizardShowDraft {
  seriesId: string;
  action: OnboardingShowAction;
  weekdays: IsoWeekday[];
  dayPart: DayPart;
  airOffsetDays: number;
  constrainAiringDays: boolean;
}

export interface WizardDayLoad {
  weekday: IsoWeekday;
  minutes: number;
  dailyLimit: number;
  isOverBudget: boolean;
  showCount: number;
}

export interface WizardPreviewSummary {
  days: WizardDayLoad[];
  libraryCount: number;
  airingCount: number;
  waitingCount: number;
  skippedCount: number;
  unassignedLibraryCount: number;
}

export function detectMatchingPreset(prefs: UserPreferences): RhythmPresetId | null {
  const def = prefs.dailyBudgets?.defaultMinutes ?? 120;
  const overrides = prefs.dailyBudgets?.perDayOverrides ?? {};
  const hasWeekendOverride = overrides['6'] === 180 && overrides['7'] === 180;
  if (def === 60 && hasWeekendOverride) return 'weekendHeavy';
  if (def === 60 && Object.keys(overrides).length === 0 && prefs.slotBudgets.evening <= 50) return 'light';
  if (def === 120 && Object.keys(overrides).length === 0) return 'balanced';
  return null;
}

export function applyRhythmPreset(prefs: UserPreferences, presetId: RhythmPresetId): UserPreferences {
  const preset = RHYTHM_PRESETS.find((p) => p.id === presetId) ?? RHYTHM_PRESETS[1];
  return {
    ...prefs,
    slotBudgets: { ...preset.slotBudgets },
    dailyBudgets: {
      defaultMinutes: preset.dailyBudgets.defaultMinutes,
      perDayOverrides: { ...preset.dailyBudgets.perDayOverrides },
    },
  };
}

export function buildInitialShowDrafts(
  shows: OnboardingShowCandidate[],
  defaultAirOffsetDays: number,
): Map<string, WizardShowDraft> {
  const map = new Map<string, WizardShowDraft>();
  for (const show of shows) {
    map.set(show.seriesId, {
      seriesId: show.seriesId,
      action: show.suggestedAction,
      weekdays: [],
      dayPart: 'evening',
      airOffsetDays: Math.max(0, Math.min(3, defaultAirOffsetDays)),
      constrainAiringDays: false,
    });
  }
  return map;
}

/**
 * Pure greedy load-balancer that spreads Library shows evenly across Mon–Sun
 * respecting the user's daily budgets and any Airing shows' detected air days.
 */
export function autoSpreadLibraryShows(
  drafts: Map<string, WizardShowDraft>,
  showsById: Map<string, OnboardingShowCandidate>,
  prefs: UserPreferences,
  overwriteAssigned = false,
): Map<string, WizardShowDraft> {
  const next = new Map<string, WizardShowDraft>();
  const dayLoad: Record<IsoWeekday, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  const dayCount: Record<IsoWeekday, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };

  // Clone drafts and seed existing day loads from airing shows + preserved library assignments.
  const toAssign: Array<{ draft: WizardShowDraft; runtime: number }> = [];

  for (const [id, d] of drafts.entries()) {
    const clone: WizardShowDraft = { ...d, weekdays: [...d.weekdays] };
    next.set(id, clone);

    const show = showsById.get(id);
    const runtime = Math.max(10, show?.defaultRuntimeMinutes ?? 42);

    if (clone.action === 'airing') {
      const airDays: IsoWeekday[] = clone.constrainAiringDays && clone.weekdays.length > 0
        ? [clone.weekdays[0]]
        : show?.detectedAirWeekday
          ? [shiftWeekday(show.detectedAirWeekday, clone.airOffsetDays)]
          : [];
      for (const wd of airDays) {
        dayLoad[wd] += runtime;
        dayCount[wd] += 1;
      }
      continue;
    }

    if (clone.action === 'library') {
      if (overwriteAssigned || clone.weekdays.length === 0) {
        clone.weekdays = [];
        toAssign.push({ draft: clone, runtime });
      } else {
        for (const wd of clone.weekdays) {
          dayLoad[wd] += runtime;
          dayCount[wd] += 1;
        }
      }
    }
  }

  // Assign longest-runtime shows first for cleanest bin-packing across the week.
  toAssign.sort((a, b) => b.runtime - a.runtime);

  for (const item of toAssign) {
    let bestDay: IsoWeekday = 1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const wd of ALL_WEEKDAYS) {
      const limit = getDailyLimitForWeekday(wd, prefs.dailyBudgets).limitMinutes;
      const projected = dayLoad[wd] + item.runtime;
      const overPenalty = limit > 0 && projected > limit ? 10_000 + (projected - limit) * 20 : 0;
      const ratio = limit > 0 ? projected / limit : projected / 120;
      // Favor empty days first, then lowest fill ratio relative to each day's personal budget.
      const score = overPenalty + dayCount[wd] * 120 + ratio * 100 + dayLoad[wd] * 0.25;
      if (score < bestScore) {
        bestScore = score;
        bestDay = wd;
      }
    }

    item.draft.weekdays = [bestDay];
    dayLoad[bestDay] += item.runtime;
    dayCount[bestDay] += 1;
  }

  return next;
}

export function computeWizardWeekPreview(
  drafts: Map<string, WizardShowDraft>,
  showsById: Map<string, OnboardingShowCandidate>,
  prefs: UserPreferences,
): WizardPreviewSummary {
  const dayMinutes: Record<IsoWeekday, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };
  const dayShows: Record<IsoWeekday, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0, 7: 0 };

  let libraryCount = 0;
  let airingCount = 0;
  let waitingCount = 0;
  let skippedCount = 0;
  let unassignedLibraryCount = 0;

  for (const [id, d] of drafts.entries()) {
    const show = showsById.get(id);
    const runtime = Math.max(10, show?.defaultRuntimeMinutes ?? 42);

    if (d.action === 'skip') {
      skippedCount++;
      continue;
    }

    if (d.action === 'waiting') {
      waitingCount++;
      continue;
    }

    if (d.action === 'airing') {
      airingCount++;
      const days: IsoWeekday[] = d.constrainAiringDays && d.weekdays.length > 0
        ? [d.weekdays[0]]
        : show?.detectedAirWeekday
          ? [shiftWeekday(show.detectedAirWeekday, d.airOffsetDays)]
          : [];
      for (const wd of days) {
        dayMinutes[wd] += runtime;
        dayShows[wd] += 1;
      }
      continue;
    }

    // Library
    libraryCount++;
    if (d.weekdays.length === 0) {
      unassignedLibraryCount++;
    } else {
      for (const wd of d.weekdays) {
        dayMinutes[wd] += runtime;
        dayShows[wd] += 1;
      }
    }
  }

  const days: WizardDayLoad[] = ALL_WEEKDAYS.map((wd) => {
    const limit = getDailyLimitForWeekday(wd, prefs.dailyBudgets).limitMinutes;
    const minutes = dayMinutes[wd];
    return {
      weekday: wd,
      minutes,
      dailyLimit: limit,
      isOverBudget: limit > 0 && minutes > limit,
      showCount: dayShows[wd],
    };
  });

  return {
    days,
    libraryCount,
    airingCount,
    waitingCount,
    skippedCount,
    unassignedLibraryCount,
  };
}

export function buildApplySelections(drafts: Map<string, WizardShowDraft>): OnboardingShowSelection[] {
  const result: OnboardingShowSelection[] = [];
  for (const d of drafts.values()) {
    if (d.action === 'skip') {
      continue;
    }

    if (d.action === 'waiting') {
      result.push({
        seriesId: d.seriesId,
        action: 'waiting',
        weekdays: [],
        weekdayTimeSlots: {},
        preferredTimeOfDay: d.dayPart,
        airOffsetDays: d.airOffsetDays,
      });
      continue;
    }

    if (d.action === 'airing') {
      const days = d.constrainAiringDays ? [...d.weekdays].sort((a, b) => a - b) : [];
      const slots: Record<number, DayPart[]> = {};
      for (const wd of days) {
        slots[wd] = [d.dayPart];
      }
      result.push({
        seriesId: d.seriesId,
        action: 'airing',
        weekdays: days,
        weekdayTimeSlots: slots,
        preferredTimeOfDay: d.dayPart,
        airOffsetDays: d.airOffsetDays,
      });
      continue;
    }

    // Library show: skip if user didn't assign any weekday.
    const sortedDays = [...d.weekdays].sort((a, b) => a - b);
    if (sortedDays.length === 0) {
      continue;
    }

    const slots: Record<number, DayPart[]> = {};
    for (const wd of sortedDays) {
      slots[wd] = [d.dayPart];
    }
    result.push({
      seriesId: d.seriesId,
      action: 'library',
      weekdays: sortedDays,
      weekdayTimeSlots: slots,
      preferredTimeOfDay: d.dayPart,
      airOffsetDays: 0,
    });
  }
  return result;
}

export function shiftWeekday(weekday: IsoWeekday, offsetDays: number): IsoWeekday {
  const shifted = ((((weekday - 1) + offsetDays) % 7) + 7) % 7;
  return (shifted + 1) as IsoWeekday;
}
