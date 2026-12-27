import { ALL_DAY_PARTS } from './time';
import type { DayPart, IsoWeekday, ShowMode, TrackedShowView, UpsertShowRequest } from './types';

export interface SlotCoord {
  weekday: IsoWeekday;
  dayPart: DayPart;
}

export type DragKind = 'move' | 'duplicate' | 'add-from-search';

export type DragSourceOrigin = 'grid' | 'unassigned' | 'search' | 'inspector';

export interface DragPayload {
  kind: DragKind;
  seriesId: string;
  source?: SlotCoord;
  modeHint?: ShowMode;
  sourceOrigin?: DragSourceOrigin;
}

function sortDayParts(parts: Iterable<DayPart>): DayPart[] {
  const unique = new Set<DayPart>(parts);
  return ALL_DAY_PARTS.filter((p) => unique.has(p));
}

/**
 * Converts an existing TrackedShowView into a mutable UpsertShowRequest snapshot.
 */
export function toUpsertRequest(show: TrackedShowView): UpsertShowRequest {
  const slots: Record<number, DayPart[]> = {};
  for (const day of show.weekdays) {
    const existing = show.weekdayTimeSlots[String(day)];
    slots[day] = existing && existing.length > 0 ? sortDayParts(existing) : [show.preferredTimeOfDay];
  }

  return {
    mode: show.mode,
    status: show.status,
    weekdays: [...show.weekdays].sort((a, b) => a - b) as IsoWeekday[],
    weekdayTimeSlots: slots,
    preferredTimeOfDay: show.preferredTimeOfDay,
    airOffsetDays: show.airOffsetDays,
    runtimeOverrideMinutes: show.runtimeOverrideMinutes ?? null,
  };
}

function normalizeRequest(req: UpsertShowRequest): UpsertShowRequest {
  const cleanedSlots: Record<number, DayPart[]> = {};
  const daySet = new Set<IsoWeekday>();

  for (const [k, parts] of Object.entries(req.weekdayTimeSlots)) {
    const day = Number(k) as IsoWeekday;
    if (day >= 1 && day <= 7 && parts.length > 0) {
      cleanedSlots[day] = sortDayParts(parts);
      daySet.add(day);
    }
  }

  for (const day of req.weekdays) {
    if (day >= 1 && day <= 7) {
      daySet.add(day);
      if (!cleanedSlots[day]) {
        cleanedSlots[day] = [req.preferredTimeOfDay];
      }
    }
  }

  const weekdays = Array.from(daySet).sort((a, b) => a - b);
  return {
    ...req,
    weekdays,
    weekdayTimeSlots: cleanedSlots,
    airOffsetDays: Math.max(0, Math.min(3, Math.round(req.airOffsetDays))),
    runtimeOverrideMinutes: req.runtimeOverrideMinutes && req.runtimeOverrideMinutes > 0
      ? Math.round(req.runtimeOverrideMinutes)
      : null,
  };
}

/**
 * Builds an UpsertShowRequest for adding a brand-new show from Library Search onto a grid cell.
 * Airing shows default to "On air day" (empty weekdays) unless explicitly constrained via "Hold for days".
 */
export function createShowAtSlot(target: SlotCoord, mode: ShowMode = 'library'): UpsertShowRequest {
  if (mode === 'airing') {
    return normalizeRequest({
      mode: 'airing',
      status: 'active',
      weekdays: [],
      weekdayTimeSlots: {},
      preferredTimeOfDay: target.dayPart,
      airOffsetDays: 0,
      runtimeOverrideMinutes: null,
    });
  }

  return normalizeRequest({
    mode,
    status: 'active',
    weekdays: [target.weekday],
    weekdayTimeSlots: { [target.weekday]: [target.dayPart] },
    preferredTimeOfDay: target.dayPart,
    airOffsetDays: 0,
    runtimeOverrideMinutes: null,
  });
}

/**
 * Adds a show into a target (weekday, dayPart) cell while enforcing one part of day per weekday:
 * if the show already has a slot on target.weekday, that day switches to target.dayPart cleanly.
 */
export function duplicateShowIntoSlot(show: TrackedShowView, target: SlotCoord): UpsertShowRequest {
  const req = toUpsertRequest(show);
  req.weekdayTimeSlots[target.weekday] = [target.dayPart];
  if (!req.weekdays.includes(target.weekday)) {
    req.weekdays.push(target.weekday);
  }
  req.status = 'active';
  return normalizeRequest(req);
}

/**
 * Moves a single slot from source to target.
 * If source and target are identical, returns null (no-op).
 * For an Airing show in Immediate mode (no weekdays), dragging onto a cell constrains it to that weekday & slot.
 * Enforces one part of day per weekday on target.weekday.
 */
export function moveShowSlot(
  show: TrackedShowView,
  source: SlotCoord,
  target: SlotCoord,
): UpsertShowRequest | null {
  if (source.weekday === target.weekday && source.dayPart === target.dayPart) {
    return null;
  }

  const req = toUpsertRequest(show);

  // If Airing show was in Immediate mode (empty weekdays), moving it constrains it to target.
  if (show.mode === 'airing' && req.weekdays.length === 0) {
    req.weekdays = [target.weekday];
    req.weekdayTimeSlots = { [target.weekday]: [target.dayPart] };
    req.preferredTimeOfDay = target.dayPart;
    return normalizeRequest(req);
  }

  // Remove only the source (weekday, dayPart) slot.
  const srcParts = (req.weekdayTimeSlots[source.weekday] ?? []).filter((p) => p !== source.dayPart);
  if (srcParts.length > 0) {
    req.weekdayTimeSlots[source.weekday] = srcParts;
  } else {
    delete req.weekdayTimeSlots[source.weekday];
    req.weekdays = req.weekdays.filter((d) => d !== source.weekday);
  }

  // Assign target (weekday, dayPart) — one part of day per weekday.
  req.weekdayTimeSlots[target.weekday] = [target.dayPart];
  if (!req.weekdays.includes(target.weekday)) {
    req.weekdays.push(target.weekday);
  }

  return normalizeRequest(req);
}

/**
 * Removes a single (weekday, dayPart) slot from a show.
 * Returns `'delete'` if removing that slot leaves a Library show with zero slots,
 * or reverts an Airing show to Immediate mode if removing its last constrained slot.
 */
export function removeShowSlot(
  show: TrackedShowView,
  slot: SlotCoord,
): UpsertShowRequest | 'delete' {
  const req = toUpsertRequest(show);

  // Removing a single tile on an Immediate Airing show removes the show itself.
  if (show.mode === 'airing' && req.weekdays.length === 0) {
    return 'delete';
  }

  const remaining = (req.weekdayTimeSlots[slot.weekday] ?? []).filter((p) => p !== slot.dayPart);
  if (remaining.length > 0) {
    req.weekdayTimeSlots[slot.weekday] = remaining;
  } else {
    delete req.weekdayTimeSlots[slot.weekday];
    req.weekdays = req.weekdays.filter((d) => d !== slot.weekday);
  }

  if (req.weekdays.length === 0) {
    return 'delete';
  }

  return normalizeRequest(req);
}

/**
 * Toggles an entire weekday in the Inspector's 7-day strip.
 */
export function toggleShowWeekday(show: TrackedShowView, weekday: IsoWeekday): UpsertShowRequest | null {
  const req = toUpsertRequest(show);
  const exists = req.weekdays.includes(weekday);

  if (exists) {
    // Prevent Library shows from reaching 0 days via toggle strip (use Remove button for deletion).
    if (show.mode === 'library' && req.weekdays.length <= 1) {
      return null;
    }
    delete req.weekdayTimeSlots[weekday];
    req.weekdays = req.weekdays.filter((d) => d !== weekday);
    return normalizeRequest(req);
  }

  req.weekdays.push(weekday);
  req.weekdayTimeSlots[weekday] = [req.preferredTimeOfDay];
  return normalizeRequest(req);
}

/**
 * Exclusive per-day part-of-day toggle on one of the Inspector's unified 7 weekday rows:
 * - Clicking a different part of day switches that day cleanly to `[dayPart]`.
 * - Clicking the already-selected part of day toggles that weekday off (unless it is the last day of a Library show).
 */
export function toggleShowDaySlot(
  show: TrackedShowView,
  weekday: IsoWeekday,
  dayPart: DayPart,
): UpsertShowRequest | null {
  const req = toUpsertRequest(show);
  const current = req.weekdayTimeSlots[weekday] ?? [];
  const isAlreadyOnlySelected = current.length === 1 && current[0] === dayPart;

  if (isAlreadyOnlySelected) {
    // Clicking the active slot again removes this day (unless last day of Library show).
    if (show.mode === 'library' && req.weekdays.length <= 1) {
      return null;
    }

    delete req.weekdayTimeSlots[weekday];
    req.weekdays = req.weekdays.filter((d) => d !== weekday);
    return normalizeRequest(req);
  }

  req.weekdayTimeSlots[weekday] = [dayPart];
  if (!req.weekdays.includes(weekday)) {
    req.weekdays.push(weekday);
  }
  return normalizeRequest(req);
}

/**
 * Switches an Airing show back to Immediate mode (clears constrained weekdays).
 */
export function setAiringImmediate(show: TrackedShowView): UpsertShowRequest {
  const req = toUpsertRequest(show);
  req.mode = 'airing';
  req.weekdays = [];
  req.weekdayTimeSlots = {};
  req.constrainAiringWeekdays = false;
  return normalizeRequest(req);
}
