import { getDailyLimitForWeekday } from './matrix';
import { addDaysIso, getIsoWeekdayFromIsoDate, getTvEveningLoadForDate } from './movieSchedule';
import { ALL_DAY_PARTS, ALL_WEEKDAYS } from './time';
import type {
  DayPart,
  IsoWeekday,
  LibraryMovieItem,
  MoviesPlanResponse,
  ScheduledMovieView,
  ShowStatus,
  TrackedShowView,
  UpsertShowRequest,
  WeekCell,
  WeekdayTvEveningLoad,
  WeekGridEntry,
  WeekPlanResponse,
} from './types';

export interface OptimisticShowSeed {
  title: string;
  name?: string;
  imageTag?: string | null;
  defaultRuntimeMinutes?: number;
  productionYear?: number | null;
  seriesStatus?: string | null;
  isEnded?: boolean;
}

function rebuildWeekCells(
  plan: WeekPlanResponse,
  activeShows: TrackedShowView[],
  waitingShows: TrackedShowView[],
): WeekPlanResponse {
  // Preserve existing scheduled movies per cell from prior week state.
  const priorMoviesByCell = new Map<string, { movies: WeekCell['scheduledMovies']; hasPause: boolean }>();
  for (const c of plan.cells) {
    priorMoviesByCell.set(`${c.weekday}:${c.dayPart}`, {
      movies: c.scheduledMovies ? [...c.scheduledMovies] : [],
      hasPause: Boolean(c.hasMoviePause),
    });
  }

  // Remember existing Airing grid placement when an Airing show stays in Immediate mode.
  const priorAiringEntries = new Map<string, WeekGridEntry[]>();
  for (const c of plan.cells) {
    for (const e of c.entries) {
      if (e.mode === 'airing') {
        const list = priorAiringEntries.get(e.seriesId) ?? [];
        list.push(e);
        priorAiringEntries.set(e.seriesId, list);
      }
    }
  }

  const cellMap = new Map<string, WeekCell>();
  for (const day of ALL_WEEKDAYS) {
    for (const part of ALL_DAY_PARTS) {
      const key = `${day}:${part}`;
      const priorM = priorMoviesByCell.get(key);
      cellMap.set(key, {
        weekday: day,
        dayPart: part,
        totalRuntimeMinutes: 0,
        budgetMinutes: plan.preferences.slotBudgets[part],
        entries: [],
        scheduledMovies: priorM?.movies ?? [],
        hasMoviePause: priorM?.hasPause ?? false,
      });
    }
  }

  for (const show of activeShows) {
    const effRuntime = show.runtimeOverrideMinutes && show.runtimeOverrideMinutes > 0
      ? show.runtimeOverrideMinutes
      : show.defaultRuntimeMinutes;

    if (show.mode === 'library') {
      for (const day of show.weekdays) {
        const slots = show.weekdayTimeSlots[String(day)]?.length
          ? show.weekdayTimeSlots[String(day)]
          : [show.preferredTimeOfDay];
        for (const part of slots) {
          const cell = cellMap.get(`${day}:${part}`);
          if (!cell) continue;
          cell.entries.push({
            seriesId: show.seriesId,
            title: show.title,
            imageTag: show.imageTag,
            mode: 'library',
            weekday: day,
            dayPart: part,
            effectiveRuntimeMinutes: effRuntime,
            isHiatus: false,
          });
          cell.totalRuntimeMinutes += effRuntime;
        }
      }
    } else {
      // Airing show: if constrained to weekdays, place optimistically on first constrained weekday;
      // if Immediate, keep existing day(s) with updated preferredTimeOfDay / runtime.
      if (show.weekdays.length > 0) {
        const day = show.weekdays[0];
        const slots = show.weekdayTimeSlots[String(day)]?.length
          ? show.weekdayTimeSlots[String(day)]
          : [show.preferredTimeOfDay];
        for (const part of slots) {
          const cell = cellMap.get(`${day}:${part}`);
          if (!cell) continue;
          cell.entries.push({
            seriesId: show.seriesId,
            title: show.title,
            imageTag: show.imageTag,
            mode: 'airing',
            weekday: day,
            dayPart: part,
            effectiveRuntimeMinutes: effRuntime,
            isHiatus: show.isHiatus,
            nextAirDate: show.nextAirDate,
            episodeCode: show.nextEpisodeCode,
          });
          if (!show.isHiatus) cell.totalRuntimeMinutes += effRuntime;
        }
      } else {
        const prev = priorAiringEntries.get(show.seriesId);
        const fallbackDay: IsoWeekday = prev?.[0]?.weekday ?? plan.currentIsoWeekday;
        const cell = cellMap.get(`${fallbackDay}:${show.preferredTimeOfDay}`);
        if (cell) {
          cell.entries.push({
            seriesId: show.seriesId,
            title: show.title,
            imageTag: show.imageTag,
            mode: 'airing',
            weekday: fallbackDay,
            dayPart: show.preferredTimeOfDay,
            effectiveRuntimeMinutes: effRuntime,
            isHiatus: show.isHiatus,
            nextAirDate: show.nextAirDate,
            episodeCode: prev?.[0]?.episodeCode ?? show.nextEpisodeCode,
          });
          if (!show.isHiatus) cell.totalRuntimeMinutes += effRuntime;
        }
      }
    }
  }

  for (const cell of cellMap.values()) {
    cell.entries.sort((a, b) => {
      const hiatusCmp = Number(a.isHiatus) - Number(b.isHiatus);
      if (hiatusCmp !== 0) return hiatusCmp;
      const modeCmp = Number(b.mode === 'airing') - Number(a.mode === 'airing');
      if (modeCmp !== 0) return modeCmp;
      return a.title.localeCompare(b.title);
    });
  }

  const cells = Array.from(cellMap.values());
  const daySummaries = ALL_WEEKDAYS.map((weekday) => {
    const totalRuntimeMinutes = ALL_DAY_PARTS.reduce(
      (sum, part) => sum + (cellMap.get(`${weekday}:${part}`)?.totalRuntimeMinutes ?? 0),
      0,
    );
    const { limitMinutes } = getDailyLimitForWeekday(weekday, plan.preferences.dailyBudgets);
    return {
      weekday,
      totalRuntimeMinutes,
      dailyBudgetMinutes: limitMinutes,
      isOverBudget: limitMinutes > 0 && totalRuntimeMinutes > limitMinutes,
    };
  });

  const trackedIds = new Set<string>([
    ...activeShows.map((s) => s.seriesId),
    ...waitingShows.map((s) => s.seriesId),
  ]);
  const unassignedWatchingShows = (plan.unassignedWatchingShows ?? []).filter(
    (u) => !trackedIds.has(u.seriesId),
  );

  return {
    ...plan,
    cells,
    daySummaries,
    activeShows,
    waitingShows,
    unassignedWatchingShows,
    hasWaitingNewSeason: waitingShows.some((w) => w.hasNewSeasonAvailable),
  };
}

/**
 * Pure 0ms optimistic update for upserting a show in the Weekly TV Planner.
 */
export function applyOptimisticUpsertShow(
  plan: WeekPlanResponse,
  seriesId: string,
  req: UpsertShowRequest,
  seed?: OptimisticShowSeed,
): WeekPlanResponse {
  const existing =
    plan.activeShows.find((s) => s.seriesId === seriesId) ??
    plan.waitingShows.find((s) => s.seriesId === seriesId);
  const unassignedSeed = plan.unassignedWatchingShows?.find((u) => u.seriesId === seriesId);

  const isEnded = existing?.isEnded ?? seed?.isEnded ?? unassignedSeed?.isEnded ?? false;
  const effectiveMode = isEnded && req.mode === 'airing' ? 'library' : req.mode;

  const stringSlots: Record<string, DayPart[]> = {};
  for (const [k, v] of Object.entries(req.weekdayTimeSlots)) {
    if (v && v.length > 0) {
      stringSlots[String(k)] = [...v];
    }
  }

  const defaultRuntime =
    existing?.defaultRuntimeMinutes ??
    seed?.defaultRuntimeMinutes ??
    unassignedSeed?.defaultRuntimeMinutes ??
    42;
  const runtimeOverride = req.runtimeOverrideMinutes && req.runtimeOverrideMinutes > 0
    ? req.runtimeOverrideMinutes
    : null;

  const updated: TrackedShowView = existing
    ? {
        ...existing,
        mode: effectiveMode,
        status: req.status,
        weekdays: [...req.weekdays].sort((a, b) => a - b) as IsoWeekday[],
        weekdayTimeSlots: stringSlots,
        preferredTimeOfDay: req.preferredTimeOfDay,
        airOffsetDays: req.airOffsetDays,
        runtimeOverrideMinutes: runtimeOverride,
        effectiveRuntimeMinutes: runtimeOverride ?? defaultRuntime,
        isEnded,
      }
    : {
        seriesId,
        title: seed?.title ?? unassignedSeed?.title ?? 'Loading…',
        name: seed?.name ?? seed?.title ?? unassignedSeed?.name ?? 'Loading…',
        productionYear: seed?.productionYear ?? unassignedSeed?.productionYear ?? null,
        imageTag: seed?.imageTag ?? unassignedSeed?.imageTag ?? null,
        mode: effectiveMode,
        status: req.status,
        weekdays: [...req.weekdays].sort((a, b) => a - b) as IsoWeekday[],
        weekdayTimeSlots: stringSlots,
        preferredTimeOfDay: req.preferredTimeOfDay,
        airOffsetDays: req.airOffsetDays,
        defaultRuntimeMinutes: defaultRuntime,
        runtimeOverrideMinutes: runtimeOverride,
        effectiveRuntimeMinutes: runtimeOverride ?? defaultRuntime,
        isEnded,
        seriesStatus: seed?.seriesStatus ?? unassignedSeed?.seriesStatus ?? null,
        isHiatus: false,
        hasNewSeasonAvailable: false,
        addedAtUtc: new Date().toISOString(),
      };

  const activeShows = plan.activeShows.filter((s) => s.seriesId !== seriesId);
  const waitingShows = plan.waitingShows.filter((s) => s.seriesId !== seriesId);

  if (updated.status === 'waiting') {
    waitingShows.unshift(updated);
  } else {
    activeShows.push(updated);
  }

  return rebuildWeekCells(plan, activeShows, waitingShows);
}

export function applyOptimisticShowStatus(
  plan: WeekPlanResponse,
  seriesId: string,
  status: ShowStatus,
): WeekPlanResponse {
  const existing =
    plan.activeShows.find((s) => s.seriesId === seriesId) ??
    plan.waitingShows.find((s) => s.seriesId === seriesId);
  if (!existing) return plan;

  const updated: TrackedShowView = {
    ...existing,
    status,
    waitingSinceUtc: status === 'waiting' ? new Date().toISOString() : null,
    waitingReason: status === 'active' ? null : existing.waitingReason,
  };

  const activeShows = plan.activeShows.filter((s) => s.seriesId !== seriesId);
  const waitingShows = plan.waitingShows.filter((s) => s.seriesId !== seriesId);

  if (status === 'waiting') {
    waitingShows.unshift(updated);
  } else {
    activeShows.push(updated);
  }

  return rebuildWeekCells(plan, activeShows, waitingShows);
}

export function applyOptimisticDeleteShow(
  plan: WeekPlanResponse,
  seriesId: string,
): WeekPlanResponse {
  const activeShows = plan.activeShows.filter((s) => s.seriesId !== seriesId);
  const waitingShows = plan.waitingShows.filter((s) => s.seriesId !== seriesId);
  return rebuildWeekCells(plan, activeShows, waitingShows);
}

/**
 * Pure 0ms optimistic removal of an unassigned show (either Continue Watching/Next Up
 * or a tracked Library show with zero assigned weekdays) from the Unassigned rail.
 */
export function applyOptimisticDismissUnassigned(
  plan: WeekPlanResponse,
  seriesId: string,
): WeekPlanResponse {
  const isTrackedUnassigned = plan.activeShows.some(
    (s) => s.seriesId === seriesId && s.mode === 'library' && s.weekdays.length === 0,
  );
  const unassignedWatchingShows = (plan.unassignedWatchingShows ?? []).filter(
    (u) => u.seriesId !== seriesId,
  );
  if (!isTrackedUnassigned) {
    return {
      ...plan,
      unassignedWatchingShows,
    };
  }
  const activeShows = plan.activeShows.filter((s) => s.seriesId !== seriesId);
  return rebuildWeekCells(
    { ...plan, unassignedWatchingShows },
    activeShows,
    plan.waitingShows,
  );
}

/**
 * Pure 0ms optimistic update for scheduling a movie on any future date.
 */
export function applyOptimisticScheduleMovie(
  data: MoviesPlanResponse,
  movie: Pick<LibraryMovieItem, 'movieId' | 'title' | 'productionYear' | 'runtimeMinutes' | 'imageTag' | 'isPlayed'>,
  date: string,
  pauseOverride?: boolean | null,
): MoviesPlanResponse {
  const defaultPause = (data.defaultMovieEveningBehavior ?? 'pauseEveningTv') === 'pauseEveningTv';
  const effectivePause = typeof pauseOverride === 'boolean' ? pauseOverride : defaultPause;
  const load = getTvEveningLoadForDate(date, data.weekdayTvEveningLoads);
  const tvCount = load ? load.libraryShowCount + load.airingShowCount : 0;

  const newView: ScheduledMovieView = {
    movieId: movie.movieId,
    date,
    title: movie.title,
    productionYear: movie.productionYear,
    runtimeMinutes: movie.runtimeMinutes,
    imageTag: movie.imageTag,
    isPlayed: movie.isPlayed,
    pauseEveningTvOverride: pauseOverride ?? null,
    effectivePauseEveningTv: effectivePause,
    eveningTvShowCount: tvCount,
    eveningTvRuntimeMinutes: load?.totalRuntimeMinutes ?? 0,
    eveningTvShowTitles: load?.showTitles ?? [],
  };

  const all = [...data.tonight, ...data.tomorrow, ...data.upcoming].filter(
    (m) => !(m.movieId === movie.movieId && m.date === date),
  );
  all.push(newView);
  all.sort((a, b) => a.date.localeCompare(b.date));

  const tonight = all.filter((m) => m.date === data.todayDate);
  const tomorrow = all.filter((m) => m.date === data.tomorrowDate);
  const upcoming = all.filter((m) => m.date > data.tomorrowDate);

  const datesByMovie = new Map<string, string[]>();
  for (const m of all) {
    const arr = datesByMovie.get(m.movieId) ?? [];
    arr.push(m.date);
    datesByMovie.set(m.movieId, arr);
  }

  const watchlist = data.watchlist.map((w) => ({
    ...w,
    scheduledDates: datesByMovie.get(w.movieId) ?? [],
  }));

  return { ...data, tonight, tomorrow, upcoming, watchlist };
}

export function applyOptimisticUnscheduleMovie(
  data: MoviesPlanResponse,
  movieId: string,
  date: string,
): MoviesPlanResponse {
  const all = [...data.tonight, ...data.tomorrow, ...data.upcoming].filter(
    (m) => !(m.movieId === movieId && m.date === date),
  );

  const tonight = all.filter((m) => m.date === data.todayDate);
  const tomorrow = all.filter((m) => m.date === data.tomorrowDate);
  const upcoming = all.filter((m) => m.date > data.tomorrowDate);

  const datesByMovie = new Map<string, string[]>();
  for (const m of all) {
    const arr = datesByMovie.get(m.movieId) ?? [];
    arr.push(m.date);
    datesByMovie.set(m.movieId, arr);
  }

  const watchlist = data.watchlist.map((w) => ({
    ...w,
    scheduledDates: datesByMovie.get(w.movieId) ?? [],
  }));

  return { ...data, tonight, tomorrow, upcoming, watchlist };
}

export function applyOptimisticWatchlistToggle(
  data: MoviesPlanResponse,
  movie: LibraryMovieItem,
  add: boolean,
): MoviesPlanResponse {
  if (!add) {
    return {
      ...data,
      watchlist: data.watchlist.filter((w) => w.movieId !== movie.movieId),
    };
  }
  if (data.watchlist.some((w) => w.movieId === movie.movieId)) {
    return data;
  }
  return {
    ...data,
    watchlist: [{ ...movie, inWatchlist: true }, ...data.watchlist],
  };
}

/**
 * Pure 0ms optimistic replanning of a scheduled movie from one evening date to another.
 * Preserves the movie's per-date evening TV pause override cleanly.
 */
export function applyOptimisticMoveMovie(
  data: MoviesPlanResponse,
  movieId: string,
  fromDate: string,
  toDate: string,
): MoviesPlanResponse {
  if (fromDate === toDate) return data;
  const all = [...data.tonight, ...data.tomorrow, ...data.upcoming];
  const source = all.find((m) => m.movieId === movieId && m.date === fromDate);
  if (!source) return data;

  const withoutOld = applyOptimisticUnscheduleMovie(data, movieId, fromDate);
  return applyOptimisticScheduleMovie(
    withoutOld,
    {
      movieId: source.movieId,
      title: source.title,
      productionYear: source.productionYear,
      runtimeMinutes: source.runtimeMinutes,
      imageTag: source.imageTag,
      isPlayed: source.isPlayed,
    },
    toDate,
    source.pauseEveningTvOverride,
  );
}

/**
 * Pure 0ms optimistic update for marking a movie as watched or unwatched across
 * Tonight, Tomorrow, Upcoming, and Watchlist.
 */
export function applyOptimisticSetMoviePlayed(
  data: MoviesPlanResponse,
  movieId: string,
  played: boolean,
): MoviesPlanResponse {
  // When a movie is marked watched, remove it immediately from Scheduled (Tonight / Tomorrow / Upcoming).
  const filterOrMapScheduled = (list: ScheduledMovieView[]) =>
    played
      ? list.filter((m) => m.movieId !== movieId)
      : list.map((m) => (m.movieId === movieId ? { ...m, isPlayed: false } : m));

  return {
    ...data,
    tonight: filterOrMapScheduled(data.tonight),
    tomorrow: filterOrMapScheduled(data.tomorrow),
    upcoming: filterOrMapScheduled(data.upcoming),
    watchlist: data.watchlist.map((w) =>
      w.movieId === movieId
        ? {
            ...w,
            isPlayed: played,
            scheduledDates: played ? [] : w.scheduledDates,
          }
        : w,
    ),
  };
}

/**
 * Finds the next N completely clear evenings (no scheduled movie and ideally 0 evening TV shows).
 */
export function findNextFreeEvenings(
  todayDate: string,
  occupiedDates: ReadonlySet<string>,
  weekdayLoads: readonly WeekdayTvEveningLoad[] | undefined,
  count = 3,
  maxDaysAhead = 60,
): Array<{ date: string; weekday: IsoWeekday; tvCount: number }> {
  const completelyFree: Array<{ date: string; weekday: IsoWeekday; tvCount: number }> = [];
  const movieFreeFallback: Array<{ date: string; weekday: IsoWeekday; tvCount: number }> = [];

  for (let delta = 0; delta < maxDaysAhead; delta++) {
    const iso = addDaysIso(todayDate, delta);
    if (occupiedDates.has(iso)) continue;

    const weekday = getIsoWeekdayFromIsoDate(iso);
    const load = getTvEveningLoadForDate(iso, weekdayLoads);
    const tvCount = load ? load.libraryShowCount + load.airingShowCount : 0;

    if (tvCount === 0) {
      completelyFree.push({ date: iso, weekday, tvCount: 0 });
      if (completelyFree.length >= count) {
        return completelyFree;
      }
    } else if (movieFreeFallback.length < count) {
      movieFreeFallback.push({ date: iso, weekday, tvCount });
    }
  }

  return completelyFree.length > 0 ? completelyFree : movieFreeFallback;
}
