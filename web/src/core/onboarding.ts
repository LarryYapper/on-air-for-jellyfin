import { getDailyLimitForWeekday } from './matrix';
import { ALL_DAY_PARTS, ALL_WEEKDAYS } from './time';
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
  /**
   * Independent part(s) of day per ISO weekday (1..7 -> 1..3 sorted DayParts).
   * Supports e.g. Tue: ['evening'], Sat: ['morning', 'evening'].
   */
  weekdayTimeSlots: Record<number, DayPart[]>;
  /**
   * Default / fallback part of day (used for Auto Airing and when toggling a fresh weekday on).
   */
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

const DAY_PART_ORDER: Record<DayPart, number> = {
  morning: 0,
  afternoon: 1,
  evening: 2,
};

export function sortDayParts(parts: DayPart[]): DayPart[] {
  const unique = Array.from(new Set(parts.filter((p) => ALL_DAY_PARTS.includes(p))));
  return unique.sort((a, b) => DAY_PART_ORDER[a] - DAY_PART_ORDER[b]);
}

export function getDraftSlotsForWeekday(draft: WizardShowDraft, weekday: IsoWeekday): DayPart[] {
  const explicit = draft.weekdayTimeSlots[weekday];
  if (explicit && explicit.length > 0) {
    return sortDayParts(explicit);
  }
  return [draft.dayPart];
}

export function toggleDraftWeekday(draft: WizardShowDraft, weekday: IsoWeekday): void {
  if (draft.weekdays.includes(weekday)) {
    draft.weekdays = draft.weekdays.filter((d) => d !== weekday);
    delete draft.weekdayTimeSlots[weekday];
  } else {
    draft.weekdays = [...draft.weekdays, weekday].sort((a, b) => a - b);
    draft.weekdayTimeSlots[weekday] = [draft.dayPart];
  }
}

/**
 * Exclusive per-day part-of-day toggle in the Setup Wizard:
 * - Selecting another part of day switches that weekday to `[part]`.
 * - Clicking the already-selected part of day toggles that weekday off cleanly.
 */
export function toggleDraftWeekdaySlot(
  draft: WizardShowDraft,
  weekday: IsoWeekday,
  part: DayPart,
): void {
  const current = getDraftSlotsForWeekday(draft, weekday);
  const isAlreadyOnlySelected = draft.weekdays.includes(weekday) && current.length === 1 && current[0] === part;

  if (isAlreadyOnlySelected) {
    draft.weekdays = draft.weekdays.filter((d) => d !== weekday);
    delete draft.weekdayTimeSlots[weekday];
    return;
  }

  draft.dayPart = part;
  if (!draft.weekdays.includes(weekday)) {
    draft.weekdays = [...draft.weekdays, weekday].sort((a, b) => a - b);
  }
  draft.weekdayTimeSlots[weekday] = [part];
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

export function buildDraftForShow(
  show: OnboardingShowCandidate,
  defaultAirOffsetDays: number,
): WizardShowDraft {
  if (show.alreadyTracked && show.existingStatus) {
    const action: OnboardingShowAction =
      show.existingStatus === 'waiting'
        ? 'waiting'
        : show.existingMode === 'airing'
          ? 'airing'
          : 'library';
    const weekdays = [...(show.existingWeekdays ?? [])].sort((a, b) => a - b) as IsoWeekday[];
    const slots: Record<number, DayPart[]> = {};
    if (show.existingWeekdayTimeSlots) {
      for (const [k, v] of Object.entries(show.existingWeekdayTimeSlots)) {
        const day = Number(k);
        if (day >= 1 && day <= 7 && Array.isArray(v) && v.length > 0) {
          slots[day] = sortDayParts(v);
        }
      }
    }
    const dayPart = show.existingPreferredTimeOfDay ?? 'evening';
    for (const wd of weekdays) {
      if (!slots[wd] || slots[wd].length === 0) {
        slots[wd] = [dayPart];
      }
    }
    return {
      seriesId: show.seriesId,
      action,
      weekdays,
      weekdayTimeSlots: slots,
      dayPart,
      airOffsetDays: Math.max(0, Math.min(3, show.existingAirOffsetDays ?? defaultAirOffsetDays)),
      constrainAiringDays: action === 'airing' && weekdays.length > 0,
    };
  }

  return {
    seriesId: show.seriesId,
    action: show.suggestedAction,
    weekdays: [],
    weekdayTimeSlots: {},
    dayPart: 'evening',
    airOffsetDays: Math.max(0, Math.min(3, defaultAirOffsetDays)),
    constrainAiringDays: false,
  };
}

export function buildInitialShowDrafts(
  shows: OnboardingShowCandidate[],
  defaultAirOffsetDays: number,
): Map<string, WizardShowDraft> {
  const map = new Map<string, WizardShowDraft>();
  for (const show of shows) {
    map.set(show.seriesId, buildDraftForShow(show, defaultAirOffsetDays));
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

  const toAssign: Array<{ draft: WizardShowDraft; runtime: number }> = [];

  for (const [id, d] of drafts.entries()) {
    const clonedSlots: Record<number, DayPart[]> = {};
    for (const [k, v] of Object.entries(d.weekdayTimeSlots)) {
      clonedSlots[Number(k)] = [...v];
    }
    const clone: WizardShowDraft = {
      ...d,
      weekdays: [...d.weekdays],
      weekdayTimeSlots: clonedSlots,
    };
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
        clone.weekdayTimeSlots = {};
        toAssign.push({ draft: clone, runtime });
      } else {
        for (const wd of clone.weekdays) {
          const slots = getDraftSlotsForWeekday(clone, wd);
          dayLoad[wd] += runtime * slots.length;
          dayCount[wd] += slots.length;
        }
      }
    }
  }

  toAssign.sort((a, b) => b.runtime - a.runtime);

  for (const item of toAssign) {
    let bestDay: IsoWeekday = 1;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const wd of ALL_WEEKDAYS) {
      const limit = getDailyLimitForWeekday(wd, prefs.dailyBudgets).limitMinutes;
      const projected = dayLoad[wd] + item.runtime;
      const overPenalty = limit > 0 && projected > limit ? 10_000 + (projected - limit) * 20 : 0;
      const ratio = limit > 0 ? projected / limit : projected / 120;
      const score = overPenalty + dayCount[wd] * 120 + ratio * 100 + dayLoad[wd] * 0.25;
      if (score < bestScore) {
        bestScore = score;
        bestDay = wd;
      }
    }

    item.draft.weekdays = [bestDay];
    item.draft.weekdayTimeSlots = { [bestDay]: [item.draft.dayPart] };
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
        const slotCount = d.constrainAiringDays ? getDraftSlotsForWeekday(d, wd).length : 1;
        dayMinutes[wd] += runtime * slotCount;
        dayShows[wd] += slotCount;
      }
      continue;
    }

    // Library
    libraryCount++;
    if (d.weekdays.length === 0) {
      unassignedLibraryCount++;
    } else {
      for (const wd of d.weekdays) {
        const slotCount = getDraftSlotsForWeekday(d, wd).length;
        dayMinutes[wd] += runtime * slotCount;
        dayShows[wd] += slotCount;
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
        slots[wd] = getDraftSlotsForWeekday(d, wd);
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
      slots[wd] = getDraftSlotsForWeekday(d, wd);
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

/**
 * Collects series IDs that the user explicitly skipped OR left as unassigned Library shows
 * in the Setup Wizard so skipping in the wizard matches dismissing from the Unassigned rail.
 */
export function buildSkippedSeriesIds(drafts: Map<string, WizardShowDraft>): string[] {
  const skipped: string[] = [];
  for (const d of drafts.values()) {
    if (d.action === 'skip' || (d.action === 'library' && d.weekdays.length === 0)) {
      skipped.push(d.seriesId);
    }
  }
  return skipped;
}

export function shiftWeekday(weekday: IsoWeekday, offsetDays: number): IsoWeekday {
  const shifted = ((((weekday - 1) + offsetDays) % 7) + 7) % 7;
  return (shifted + 1) as IsoWeekday;
}
