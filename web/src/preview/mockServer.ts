import {
  addDaysIso,
  getIsoWeekdayFromIsoDate,
  resolveNextWeekday,
} from '../core/movieSchedule';
import {
  ALL_DAY_PARTS,
  ALL_WEEKDAYS,
  getActiveDayPart,
  getLocalDateString,
  getLocalHour,
} from '../core/time';
import type {
  DayPart,
  DayPlanItem,
  DayPlanResponse,
  IsoWeekday,
  LibraryMovieItem,
  LibraryShowSearchItem,
  MoviesPlanResponse,
  OnboardingApplyRequest,
  OnboardingDiscoveryResponse,
  OnboardingMovieCandidate,
  OnboardingShowCandidate,
  ScheduledMovieView,
  ShowMode,
  ShowStatus,
  TrackedShowView,
  UpsertShowRequest,
  UserPreferences,
  WeekCell,
  WeekdayTvEveningLoad,
  WeekGridEntry,
  WeekPlanResponse,
} from '../core/types';

interface MockEpisode {
  id: string;
  season: number;
  episode: number;
  name: string;
  runtime: number;
  playedToday?: boolean;
  played?: boolean;
}

interface MockSeries {
  id: string;
  name: string;
  originalTitle?: string;
  year: number;
  runtime: number;
  status: 'Continuing' | 'Ended';
  accent: [string, string];
  episodes: MockEpisode[];
  airingThisWeek?: boolean;
  hiatusNextDate?: string;
  waitingNewSeasonCode?: string;
  waitingNextDate?: string;
}

interface MockMovie {
  id: string;
  name: string;
  originalTitle?: string;
  year: number;
  runtime: number;
  played: boolean;
  addedDaysAgo: number;
  accent: [string, string];
}

interface StoredShow {
  seriesId: string;
  mode: ShowMode;
  status: ShowStatus;
  weekdays: IsoWeekday[];
  weekdayTimeSlots: Record<string, DayPart[]>;
  preferredTimeOfDay: DayPart;
  airOffsetDays: number;
  runtimeOverrideMinutes: number | null;
  addedAtUtc: string;
}

interface MockScheduledMovie {
  movieId: string;
  date: string;
  pauseEveningTvOverride?: boolean | null;
}

interface MockState {
  shows: StoredShow[];
  dismissedUnassignedSeriesIds: Set<string>;
  movieWatchlist: string[];
  scheduledMovies: MockScheduledMovie[];
  preferences: UserPreferences;
  watchedTodaySeries: Set<string>;
  tmdbConfigured: boolean;
  needsSetupOverride: boolean;
}

const POSTER_CACHE = new Map<string, string>();

function makeSvgPosterDataUri(title: string, c1: string, c2: string, badge?: string): string {
  const key = `${title}|${c1}|${c2}|${badge ?? ''}`;
  const cached = POSTER_CACHE.get(key);
  if (cached) return cached;

  const escaped = title
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const words = escaped.split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > 13 && line) {
      lines.push(line);
      line = w;
    } else {
      line = (line + ' ' + w).trim();
    }
  }
  if (line) lines.push(line);

  const textSvg = lines
    .slice(0, 3)
    .map(
      (l, i) =>
        `<text x="16" y="${178 + i * 24}" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="19" font-weight="700" opacity="0.96">${l}</text>`,
    )
    .join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300" viewBox="0 0 200 300">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="100%" stop-color="${c2}"/>
      </linearGradient>
    </defs>
    <rect width="200" height="300" fill="url(#g)"/>
    <circle cx="165" cy="52" r="68" fill="#ffffff" opacity="0.08"/>
    <circle cx="30" cy="260" r="84" fill="#000000" opacity="0.18"/>
    ${badge ? `<text x="16" y="34" fill="#ffffff" font-family="Segoe UI, sans-serif" font-size="11" font-weight="700" letter-spacing="1.2" opacity="0.65">${badge}</text>` : ''}
    ${textSvg}
  </svg>`;

  const uri = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  POSTER_CACHE.set(key, uri);
  return uri;
}

const SERIES_CATALOG: MockSeries[] = [
  {
    id: '11111111-1111-1111-1111-111111111101',
    name: 'Severance',
    year: 2022,
    runtime: 48,
    status: 'Continuing',
    accent: ['#0f4c5c', '#1b263b'],
    episodes: [
      { id: 'ep-sev-5', season: 2, episode: 5, name: "Trojan's Horse", runtime: 48 },
      { id: 'ep-sev-6', season: 2, episode: 6, name: 'Attila', runtime: 46 },
      { id: 'ep-sev-7', season: 2, episode: 7, name: "Chikhai Bardo", runtime: 50 },
    ],
  },
  {
    id: '11111111-1111-1111-1111-111111111102',
    name: 'Ted Lasso',
    year: 2020,
    runtime: 34,
    status: 'Ended',
    accent: ['#1d4ed8', '#0f172a'],
    episodes: [
      { id: 'ep-ted-4', season: 1, episode: 4, name: 'For the Children', runtime: 34 },
      { id: 'ep-ted-5', season: 1, episode: 5, name: 'Tan Lines', runtime: 32 },
      { id: 'ep-ted-6', season: 1, episode: 6, name: 'Two Aces', runtime: 31 },
    ],
  },
  {
    id: '11111111-1111-1111-1111-111111111103',
    name: 'Andor',
    year: 2022,
    runtime: 46,
    status: 'Ended',
    accent: ['#7c2d12', '#1c1917'],
    episodes: [
      { id: 'ep-and-7', season: 1, episode: 7, name: 'Announcement', runtime: 53 },
      { id: 'ep-and-8', season: 1, episode: 8, name: 'Narkina 5', runtime: 51 },
    ],
  },
  {
    id: '11111111-1111-1111-1111-111111111104',
    name: 'The Bear',
    year: 2022,
    runtime: 33,
    status: 'Continuing',
    accent: ['#115e59', '#132a13'],
    episodes: [
      { id: 'ep-bear-2', season: 2, episode: 2, name: 'Pasta', runtime: 33 },
      { id: 'ep-bear-3', season: 2, episode: 3, name: 'Sundae', runtime: 35 },
    ],
  },
  {
    id: '11111111-1111-1111-1111-111111111105',
    name: 'The White Lotus',
    year: 2021,
    runtime: 58,
    status: 'Continuing',
    accent: ['#9a3412', '#451a03'],
    airingThisWeek: true,
    episodes: [
      { id: 'ep-wl-4', season: 3, episode: 4, name: 'Hide or Seek', runtime: 58 },
    ],
  },
  {
    id: '11111111-1111-1111-1111-111111111106',
    name: 'House of the Dragon',
    year: 2022,
    runtime: 62,
    status: 'Continuing',
    accent: ['#7f1d1d', '#18181b'],
    airingThisWeek: false,
    hiatusNextDate: '2027-06-14',
    episodes: [],
  },
  {
    id: '11111111-1111-1111-1111-111111111107',
    name: 'Slow Horses',
    year: 2022,
    runtime: 44,
    status: 'Continuing',
    accent: ['#365314', '#1a2e05'],
    waitingNewSeasonCode: 'S05E01',
    episodes: [
      { id: 'ep-sh-1', season: 5, episode: 1, name: 'Bad Dates', runtime: 44 },
    ],
  },
  {
    id: '11111111-1111-1111-1111-111111111108',
    name: 'Shōgun',
    originalTitle: '将軍',
    year: 2024,
    runtime: 58,
    status: 'Continuing',
    accent: ['#831843', '#1e1b4b'],
    waitingNextDate: '2027-04-12',
    episodes: [],
  },
  // Extra searchable shows not yet scheduled
  {
    id: '11111111-1111-1111-1111-111111111109',
    name: 'Silo',
    year: 2023,
    runtime: 49,
    status: 'Continuing',
    accent: ['#334155', '#0f172a'],
    episodes: [{ id: 'ep-silo-1', season: 1, episode: 1, name: 'Freedom Day', runtime: 60 }],
  },
  {
    id: '11111111-1111-1111-1111-111111111110',
    name: 'Fallout',
    year: 2024,
    runtime: 55,
    status: 'Continuing',
    accent: ['#854d0e', '#1e3a8a'],
    episodes: [{ id: 'ep-fall-1', season: 1, episode: 1, name: 'The End', runtime: 74 }],
  },
  {
    id: '11111111-1111-1111-1111-111111111111',
    name: 'Succession',
    year: 2018,
    runtime: 60,
    status: 'Ended',
    accent: ['#3f3f46', '#18181b'],
    episodes: [{ id: 'ep-suc-1', season: 1, episode: 1, name: 'Celebration', runtime: 61 }],
  },
  {
    id: '11111111-1111-1111-1111-111111111112',
    name: 'Frieren: Beyond Journey\'s End',
    originalTitle: '葬送のフリーレン',
    year: 2023,
    runtime: 24,
    status: 'Continuing',
    accent: ['#0369a1', '#312e81'],
    episodes: [{ id: 'ep-fri-1', season: 1, episode: 1, name: "The Journey's End", runtime: 24 }],
  },
  {
    id: '11111111-1111-1111-1111-111111111113',
    name: 'Better Call Saul',
    year: 2015,
    runtime: 47,
    status: 'Ended',
    accent: ['#b45309', '#451a03'],
    episodes: [{ id: 'ep-bcs-1', season: 1, episode: 1, name: 'Uno', runtime: 53 }],
  },
];

const MOVIE_CATALOG: MockMovie[] = [
  { id: '22222222-2222-2222-2222-222222222201', name: 'Dune: Part Two', year: 2024, runtime: 166, played: false, addedDaysAgo: 2, accent: ['#c2410c', '#431407'] },
  { id: '22222222-2222-2222-2222-222222222202', name: 'Blade Runner 2049', year: 2017, runtime: 164, played: false, addedDaysAgo: 9, accent: ['#be123c', '#0f172a'] },
  { id: '22222222-2222-2222-2222-222222222203', name: 'Arrival', year: 2016, runtime: 116, played: false, addedDaysAgo: 21, accent: ['#475569', '#0f172a'] },
  { id: '22222222-2222-2222-2222-222222222204', name: 'Past Lives', year: 2023, runtime: 106, played: false, addedDaysAgo: 1, accent: ['#6d28d9', '#1e1b4b'] },
  { id: '22222222-2222-2222-2222-222222222205', name: 'Parasite', originalTitle: '기생충', year: 2019, runtime: 132, played: true, addedDaysAgo: 45, accent: ['#166534', '#052e16'] },
  { id: '22222222-2222-2222-2222-222222222206', name: 'Interstellar', year: 2014, runtime: 169, played: false, addedDaysAgo: 5, accent: ['#1e40af', '#020617'] },
  { id: '22222222-2222-2222-2222-222222222207', name: 'Anatomy of a Fall', year: 2023, runtime: 151, played: false, addedDaysAgo: 0, accent: ['#334155', '#0f172a'] },
  { id: '22222222-2222-2222-2222-222222222208', name: 'The Holdovers', year: 2023, runtime: 133, played: false, addedDaysAgo: 3, accent: ['#78350f', '#1c1917'] },
  { id: '22222222-2222-2222-2222-222222222209', name: 'Poor Things', year: 2023, runtime: 141, played: false, addedDaysAgo: 7, accent: ['#0f766e', '#1e1b4b'] },
];

function getIsoDay(date: Date): IsoWeekday {
  const d = date.getDay();
  return (d === 0 ? 7 : d) as IsoWeekday;
}

function nextDay(iso: IsoWeekday, offset = 1): IsoWeekday {
  return (((iso - 1 + offset) % 7) + 1) as IsoWeekday;
}

function createInitialState(): MockState {
  const now = new Date();
  const today = getIsoDay(now);
  const tomorrow = nextDay(today, 1);
  const todayStr = getLocalDateString(now);

  return {
    shows: [
      {
        seriesId: '11111111-1111-1111-1111-111111111101', // Severance
        mode: 'library',
        status: 'active',
        weekdays: [today, nextDay(today, 3)].sort((a, b) => a - b) as IsoWeekday[],
        weekdayTimeSlots: {
          [String(today)]: ['evening'],
          [String(nextDay(today, 3))]: ['evening'],
        },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 10 * 86400_000).toISOString(),
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111102', // Ted Lasso (multi-slot same day!)
        mode: 'library',
        status: 'active',
        weekdays: [today, tomorrow].sort((a, b) => a - b) as IsoWeekday[],
        weekdayTimeSlots: {
          [String(today)]: ['morning', 'afternoon'],
          [String(tomorrow)]: ['morning'],
        },
        preferredTimeOfDay: 'morning',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 12 * 86400_000).toISOString(),
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111103', // Andor
        mode: 'library',
        status: 'active',
        weekdays: [today, nextDay(today, 2), nextDay(today, 5)].sort((a, b) => a - b) as IsoWeekday[],
        weekdayTimeSlots: {
          [String(today)]: ['evening'],
          [String(nextDay(today, 2))]: ['evening'],
          [String(nextDay(today, 5))]: ['afternoon'],
        },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 2 * 3600_000).toISOString(), // Recently added!
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111104', // The Bear
        mode: 'library',
        status: 'active',
        weekdays: [tomorrow, nextDay(today, 4)].sort((a, b) => a - b) as IsoWeekday[],
        weekdayTimeSlots: {
          [String(tomorrow)]: ['evening'],
          [String(nextDay(today, 4))]: ['morning'],
        },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 20 * 86400_000).toISOString(),
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111105', // The White Lotus (Airing this week)
        mode: 'airing',
        status: 'active',
        weekdays: [],
        weekdayTimeSlots: {},
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 15 * 86400_000).toISOString(),
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111106', // House of the Dragon (Hiatus!)
        mode: 'airing',
        status: 'active',
        weekdays: [],
        weekdayTimeSlots: {},
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 40 * 86400_000).toISOString(),
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111107', // Slow Horses (Waiting - New Season Available!)
        mode: 'library',
        status: 'waiting',
        weekdays: [5],
        weekdayTimeSlots: { '5': ['evening'] },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 60 * 86400_000).toISOString(),
      },
      {
        seriesId: '11111111-1111-1111-1111-111111111108', // Shogun (Waiting - future return date)
        mode: 'library',
        status: 'waiting',
        weekdays: [7],
        weekdayTimeSlots: { '7': ['evening'] },
        preferredTimeOfDay: 'evening',
        airOffsetDays: 0,
        runtimeOverrideMinutes: null,
        addedAtUtc: new Date(Date.now() - 70 * 86400_000).toISOString(),
      },
    ],
    dismissedUnassignedSeriesIds: new Set<string>(),
    movieWatchlist: [
      '22222222-2222-2222-2222-222222222202',
      '22222222-2222-2222-2222-222222222203',
      '22222222-2222-2222-2222-222222222204',
    ],
    scheduledMovies: [
      { movieId: '22222222-2222-2222-2222-222222222201', date: todayStr, pauseEveningTvOverride: null },
      {
        movieId: '22222222-2222-2222-2222-222222222206',
        date: resolveNextWeekday(todayStr, 5), // Pre-seeded upcoming Friday Movie Night!
        pauseEveningTvOverride: null,
      },
    ],
    preferences: {
      slotBudgets: { morning: 45, afternoon: 60, evening: 90 },
      dailyBudgets: { defaultMinutes: 120, perDayOverrides: {} },
      timeWindows: { morningStartHour: 8, afternoonStartHour: 14, eveningStartHour: 20 },
      titleDisplay: 'localized',
      hideHiatus: false,
      homePosition: 'afterMyMedia',
      hideHomeWhenBothDaysEmpty: false,
      movieEveningBehavior: 'pauseEveningTv',
      defaultAirOffsetDays: 0,
      setupCompleted: true,
      setupDismissed: false,
    },
    watchedTodaySeries: new Set<string>(),
    tmdbConfigured: false,
    needsSetupOverride: false,
  };
}

let state: MockState = createInitialState();

function titleFor(item: { name: string; originalTitle?: string }): string {
  return state.preferences.titleDisplay === 'original' && item.originalTitle
    ? item.originalTitle
    : item.name;
}

function showToast(msg: string): void {
  const el = document.getElementById('preview-toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('is-visible');
  window.setTimeout(() => el.classList.remove('is-visible'), 2400);
}

function resolveEffectivePause(sm: MockScheduledMovie): boolean {
  if (typeof sm.pauseEveningTvOverride === 'boolean') {
    return sm.pauseEveningTvOverride;
  }
  return (state.preferences.movieEveningBehavior ?? 'pauseEveningTv') === 'pauseEveningTv';
}

function shouldPauseEveningTvForDate(isoDate: string): boolean {
  return state.scheduledMovies.some((m) => m.date === isoDate && resolveEffectivePause(m));
}

function computeWeekdayEveningTvLoads(): WeekdayTvEveningLoad[] {
  const map = new Map<IsoWeekday, WeekdayTvEveningLoad>();
  for (const day of ALL_WEEKDAYS) {
    map.set(day, {
      weekday: day,
      libraryShowCount: 0,
      airingShowCount: 0,
      totalRuntimeMinutes: 0,
      showTitles: [],
    });
  }

  for (const s of state.shows) {
    if (s.status !== 'active') continue;
    const meta = SERIES_CATALOG.find((x) => x.id === s.seriesId);
    if (!meta) continue;
    const title = titleFor(meta);
    const runtime = s.runtimeOverrideMinutes ?? meta.runtime;

    for (const day of s.weekdays) {
      const slots = s.weekdayTimeSlots[String(day)] ?? [s.preferredTimeOfDay];
      if (!slots.includes('evening')) continue;
      const load = map.get(day)!;
      if (s.mode === 'library') load.libraryShowCount++;
      else load.airingShowCount++;
      load.totalRuntimeMinutes += runtime;
      load.showTitles.push(title);
    }
  }

  for (const load of map.values()) {
    load.showTitles.sort((a, b) => a.localeCompare(b));
  }

  return ALL_WEEKDAYS.map((d) => map.get(d)!);
}

function buildWeekPlan(): WeekPlanResponse {
  const now = new Date();
  const todayIso = getIsoDay(now);
  const todayStr = getLocalDateString(now);
  const weekStartStr = addDaysIso(todayStr, -(todayIso - 1));
  const weekEndStr = addDaysIso(weekStartStr, 6);

  const cells = new Map<string, WeekCell>();
  for (const day of ALL_WEEKDAYS) {
    for (const part of ALL_DAY_PARTS) {
      cells.set(`${day}:${part}`, {
        weekday: day,
        dayPart: part,
        totalRuntimeMinutes: 0,
        budgetMinutes: state.preferences.slotBudgets[part],
        entries: [],
        scheduledMovies: [],
        hasMoviePause: false,
      });
    }
  }

  const activeShows: TrackedShowView[] = [];
  const waitingShows: TrackedShowView[] = [];

  for (const s of state.shows) {
    const meta = SERIES_CATALOG.find((x) => x.id === s.seriesId);
    if (!meta) continue;
    const displayTitle = titleFor(meta);
    const effRuntime = s.runtimeOverrideMinutes ?? meta.runtime;

    if (s.status === 'waiting') {
      waitingShows.push({
        seriesId: s.seriesId,
        title: displayTitle,
        name: meta.name,
        originalTitle: meta.originalTitle,
        productionYear: meta.year,
        imageTag: 'mock',
        mode: s.mode,
        status: 'waiting',
        weekdays: s.weekdays,
        weekdayTimeSlots: s.weekdayTimeSlots,
        preferredTimeOfDay: s.preferredTimeOfDay,
        airOffsetDays: s.airOffsetDays,
        defaultRuntimeMinutes: meta.runtime,
        runtimeOverrideMinutes: s.runtimeOverrideMinutes,
        effectiveRuntimeMinutes: effRuntime,
        isEnded: meta.status === 'Ended',
        seriesStatus: meta.status,
        isHiatus: false,
        nextAirDate: meta.waitingNextDate ?? null,
        hasNewSeasonAvailable: Boolean(meta.waitingNewSeasonCode),
        newEpisodeCode: meta.waitingNewSeasonCode ?? null,
        waitingReason: meta.id.endsWith('08') ? 'Finished Season 1' : null,
        addedAtUtc: s.addedAtUtc,
      });
      continue;
    }

    let isHiatus = false;
    if (s.mode === 'library') {
      for (const day of s.weekdays) {
        const slots = s.weekdayTimeSlots[String(day)] ?? [s.preferredTimeOfDay];
        for (const part of slots) {
          const cell = cells.get(`${day}:${part}`)!;
          const entry: WeekGridEntry = {
            seriesId: s.seriesId,
            title: displayTitle,
            imageTag: 'mock',
            mode: 'library',
            weekday: day,
            dayPart: part,
            effectiveRuntimeMinutes: effRuntime,
            isHiatus: false,
          };
          cell.entries.push(entry);
          cell.totalRuntimeMinutes += effRuntime;
        }
      }
    } else {
      isHiatus = !meta.airingThisWeek;
      const targetDay: IsoWeekday =
        s.weekdays.length > 0
          ? s.weekdays[0]
          : isHiatus
            ? 7
            : nextDay(todayIso, s.airOffsetDays);
      const targetSlots = s.weekdays.length > 0
        ? (s.weekdayTimeSlots[String(targetDay)] ?? [s.preferredTimeOfDay])
        : [s.preferredTimeOfDay];

      for (const part of targetSlots) {
        const cell = cells.get(`${targetDay}:${part}`)!;
        cell.entries.push({
          seriesId: s.seriesId,
          title: displayTitle,
          imageTag: 'mock',
          mode: 'airing',
          weekday: targetDay,
          dayPart: part,
          effectiveRuntimeMinutes: effRuntime,
          isHiatus,
          nextAirDate: meta.hiatusNextDate ?? null,
          episodeCode: !isHiatus ? 'S03E04' : null,
        });
        if (!isHiatus) cell.totalRuntimeMinutes += effRuntime;
      }
    }

    activeShows.push({
      seriesId: s.seriesId,
      title: displayTitle,
      name: meta.name,
      originalTitle: meta.originalTitle,
      productionYear: meta.year,
      imageTag: 'mock',
      mode: s.mode,
      status: 'active',
      weekdays: s.weekdays,
      weekdayTimeSlots: s.weekdayTimeSlots,
      preferredTimeOfDay: s.preferredTimeOfDay,
      airOffsetDays: s.airOffsetDays,
      defaultRuntimeMinutes: meta.runtime,
      runtimeOverrideMinutes: s.runtimeOverrideMinutes,
      effectiveRuntimeMinutes: effRuntime,
      isEnded: meta.status === 'Ended',
      seriesStatus: meta.status,
      isHiatus,
      nextAirDate: meta.hiatusNextDate ?? null,
      hasNewSeasonAvailable: false,
      addedAtUtc: s.addedAtUtc,
    });
  }

  waitingShows.sort((a, b) => Number(b.hasNewSeasonAvailable) - Number(a.hasNewSeasonAvailable));

  // Attach movies scheduled in the current ISO week onto their weekday's Evening cell
  for (const sm of state.scheduledMovies) {
    if (sm.date < weekStartStr || sm.date > weekEndStr) continue;
    const movie = MOVIE_CATALOG.find((x) => x.id === sm.movieId);
    if (!movie) continue;
    const day = getIsoWeekdayFromIsoDate(sm.date);
    const cell = cells.get(`${day}:evening`);
    if (!cell) continue;
    const effectivePause = resolveEffectivePause(sm);
    cell.scheduledMovies = cell.scheduledMovies ?? [];
    cell.scheduledMovies.push({
      movieId: movie.id,
      date: sm.date,
      title: titleFor(movie),
      productionYear: movie.year,
      runtimeMinutes: movie.runtime,
      imageTag: 'mock',
      isPlayed: movie.played,
      effectivePauseEveningTv: effectivePause,
    });
    if (effectivePause) {
      cell.hasMoviePause = true;
    }
  }

  const daySummaries = ALL_WEEKDAYS.map((day) => {
    const totalRuntimeMinutes = ALL_DAY_PARTS.reduce(
      (sum, part) => sum + (cells.get(`${day}:${part}`)?.totalRuntimeMinutes ?? 0),
      0,
    );
    const override = state.preferences.dailyBudgets?.perDayOverrides?.[String(day)];
    const dailyBudgetMinutes =
      typeof override === 'number' && override > 0
        ? override
        : (state.preferences.dailyBudgets?.defaultMinutes ?? 120);
    return {
      weekday: day,
      totalRuntimeMinutes,
      dailyBudgetMinutes,
      isOverBudget: dailyBudgetMinutes > 0 && totalRuntimeMinutes > dailyBudgetMinutes,
    };
  });

  const trackedIds = new Set(state.shows.map((s) => s.seriesId));
  const unassignedWatchingShows = SERIES_CATALOG
    .filter((m) => !trackedIds.has(m.id) && !state.dismissedUnassignedSeriesIds.has(m.id))
    .slice(0, 4)
    .map((m, idx) => ({
      seriesId: m.id,
      title: titleFor(m),
      name: m.name,
      originalTitle: m.originalTitle,
      productionYear: m.year,
      defaultRuntimeMinutes: m.runtime,
      imageTag: 'mock',
      seriesStatus: m.status,
      isEnded: m.status === 'Ended',
      source: (idx === 0 ? 'continueWatching' : 'nextUp') as 'continueWatching' | 'nextUp',
      nextEpisodeCode: m.episodes[0]
        ? `S${String(m.episodes[0].season).padStart(2, '0')}E${String(m.episodes[0].episode).padStart(2, '0')}`
        : null,
      resumePercent: idx === 0 ? 46 : null,
    }));

  return {
    localDate: todayStr,
    weekStartDate: weekStartStr,
    weekEndDate: weekEndStr,
    currentIsoWeekday: todayIso,
    cells: Array.from(cells.values()),
    daySummaries,
    activeShows,
    waitingShows,
    unassignedWatchingShows,
    hasWaitingNewSeason: waitingShows.some((w) => w.hasNewSeasonAvailable),
    preferences: state.preferences,
    tmdbConfigured: true,
  };
}

function buildDayPlan(): DayPlanResponse {
  const now = new Date();
  const tmr = new Date(now.getTime() + 86400_000);
  const todayIso = getIsoDay(now);
  const tmrIso = getIsoDay(tmr);
  const todayStr = getLocalDateString(now);
  const tmrStr = getLocalDateString(tmr);

  const pauseTodayEvening = shouldPauseEveningTvForDate(todayStr);
  const pauseTmrEvening = shouldPauseEveningTvForDate(tmrStr);

  const todayItems: DayPlanItem[] = [];
  const tmrItems: DayPlanItem[] = [];

  for (const s of state.shows) {
    if (s.status !== 'active') continue;
    const meta = SERIES_CATALOG.find((x) => x.id === s.seriesId);
    if (!meta) continue;
    const title = titleFor(meta);
    const eps = meta.episodes;
    const watchedCount = state.watchedTodaySeries.has(s.seriesId) ? 1 : 0;

    if (s.mode === 'library') {
      let todaySlots = s.weekdays.includes(todayIso)
        ? (s.weekdayTimeSlots[String(todayIso)] ?? [s.preferredTimeOfDay])
        : [];
      let tmrSlots = s.weekdays.includes(tmrIso)
        ? (s.weekdayTimeSlots[String(tmrIso)] ?? [s.preferredTimeOfDay])
        : [];

      if (pauseTodayEvening) {
        todaySlots = todaySlots.filter((slot) => slot !== 'evening');
      }
      if (pauseTmrEvening) {
        tmrSlots = tmrSlots.filter((slot) => slot !== 'evening');
      }

      let uncompletedToday = 0;
      todaySlots.forEach((slot, idx) => {
        const ep = eps[Math.min(idx, eps.length - 1)];
        if (!ep) return;
        const done = idx < watchedCount;
        if (!done) uncompletedToday++;
        todayItems.push({
          kind: 'episode',
          dayPart: slot,
          itemId: ep.id,
          seriesId: meta.id,
          episodeId: ep.id,
          title,
          subtitle: ep.name,
          episodeCode: `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`,
          runtimeMinutes: s.runtimeOverrideMinutes ?? ep.runtime,
          imageItemId: meta.id,
          imageTag: 'mock',
          showMode: 'library',
          isCompleted: done,
          isAvailableInLibrary: true,
        });
      });

      tmrSlots.forEach((slot, idx) => {
        const ep = eps[Math.min(uncompletedToday + idx, eps.length - 1)];
        if (!ep) return;
        tmrItems.push({
          kind: 'episode',
          dayPart: slot,
          itemId: ep.id,
          seriesId: meta.id,
          episodeId: ep.id,
          title,
          subtitle: ep.name,
          episodeCode: `S${String(ep.season).padStart(2, '0')}E${String(ep.episode).padStart(2, '0')}`,
          runtimeMinutes: s.runtimeOverrideMinutes ?? ep.runtime,
          imageItemId: meta.id,
          imageTag: 'mock',
          showMode: 'library',
          isCompleted: false,
          isAvailableInLibrary: true,
        });
      });
    } else if (meta.airingThisWeek && eps[0]) {
      const targetDay = s.weekdays.length > 0 ? s.weekdays[0] : nextDay(todayIso, s.airOffsetDays);
      const slot = s.weekdays.length > 0
        ? (s.weekdayTimeSlots[String(targetDay)]?.[0] ?? s.preferredTimeOfDay)
        : s.preferredTimeOfDay;
      const card: DayPlanItem = {
        kind: 'episode',
        dayPart: slot,
        itemId: eps[0].id,
        seriesId: meta.id,
        episodeId: eps[0].id,
        title,
        subtitle: eps[0].name,
        episodeCode: `S${String(eps[0].season).padStart(2, '0')}E${String(eps[0].episode).padStart(2, '0')}`,
        runtimeMinutes: s.runtimeOverrideMinutes ?? eps[0].runtime,
        imageItemId: meta.id,
        imageTag: 'mock',
        showMode: 'airing',
        isCompleted: watchedCount > 0 && targetDay === todayIso,
        isAvailableInLibrary: true,
      };
      if (targetDay === todayIso) todayItems.push(card);
      if (targetDay === tmrIso) tmrItems.push(card);
    }
  }

  for (const sm of state.scheduledMovies) {
    const m = MOVIE_CATALOG.find((x) => x.id === sm.movieId);
    if (!m) continue;
    const card: DayPlanItem = {
      kind: 'movie',
      dayPart: 'evening',
      itemId: m.id,
      title: titleFor(m),
      subtitle: String(m.year),
      runtimeMinutes: m.runtime,
      imageItemId: m.id,
      imageTag: 'mock',
      isCompleted: m.played,
      isAvailableInLibrary: true,
    };
    if (sm.date === todayStr) todayItems.push(card);
    if (sm.date === tmrStr) tmrItems.push(card);
  }

  const order = (arr: DayPlanItem[]) => {
    const partRank: Record<DayPart, number> = { morning: 0, afternoon: 1, evening: 2 };
    arr.sort((a, b) => {
      const k = (a.kind === 'movie' ? 1 : 0) - (b.kind === 'movie' ? 1 : 0);
      if (k !== 0) return k;
      const p = partRank[a.dayPart] - partRank[b.dayPart];
      if (p !== 0) return p;
      return a.title.localeCompare(b.title);
    });
  };
  order(todayItems);
  order(tmrItems);

  const week = buildWeekPlan();
  const needsSetup =
    state.needsSetupOverride ||
    (!state.preferences.setupCompleted &&
      !state.preferences.setupDismissed &&
      state.shows.length === 0 &&
      state.scheduledMovies.length === 0);

  const readyWaitingShows = week.waitingShows.filter((w) => w.hasNewSeasonAvailable);

  return {
    activeDayPart: getActiveDayPart(getLocalHour(now), state.preferences.timeWindows),
    today: { date: todayStr, isoWeekday: todayIso, items: todayItems },
    tomorrow: { date: tmrStr, isoWeekday: tmrIso, items: tmrItems },
    preferences: state.preferences,
    waitingNewSeasonCount: readyWaitingShows.length,
    readyWaitingShows,
    hasAnyTrackedContent: state.shows.length > 0 || state.movieWatchlist.length > 0 || state.scheduledMovies.length > 0,
    needsSetup,
    isAdmin: true,
    tmdbConfigured: state.tmdbConfigured,
    detectedWatchingCount: needsSetup ? 6 : 0,
  };
}

function buildOnboardingDiscovery(): OnboardingDiscoveryResponse {
  const trackedIds = new Set(state.shows.map((s) => s.seriesId));
  const candidates: OnboardingShowCandidate[] = [
    {
      seriesId: '11111111-1111-1111-1111-111111111101',
      title: 'Severance',
      name: 'Severance',
      productionYear: 2022,
      imageTag: 'mock',
      defaultRuntimeMinutes: 48,
      source: 'continueWatching',
      nextEpisodeCode: 'S02E05',
      nextEpisodeName: "Trojan's Horse",
      resumePercent: 42,
      isContinuing: true,
      isAiringNow: false,
      suggestedAction: 'library',
      alreadyTracked: trackedIds.has('11111111-1111-1111-1111-111111111101'),
    },
    {
      seriesId: '11111111-1111-1111-1111-111111111105',
      title: 'The White Lotus',
      name: 'The White Lotus',
      productionYear: 2021,
      imageTag: 'mock',
      defaultRuntimeMinutes: 58,
      source: 'continueWatching',
      nextEpisodeCode: 'S03E04',
      nextEpisodeName: 'Hide or Seek',
      resumePercent: 18,
      isContinuing: true,
      isAiringNow: true,
      detectedAirWeekday: 7,
      nextAirDate: '2026-12-27',
      suggestedAction: 'airing',
      alreadyTracked: trackedIds.has('11111111-1111-1111-1111-111111111105'),
    },
    {
      seriesId: '11111111-1111-1111-1111-111111111102',
      title: 'Ted Lasso',
      name: 'Ted Lasso',
      productionYear: 2020,
      imageTag: 'mock',
      defaultRuntimeMinutes: 34,
      source: 'nextUp',
      nextEpisodeCode: 'S01E04',
      nextEpisodeName: 'For the Children',
      isContinuing: false,
      isEnded: true,
      isAiringNow: false,
      suggestedAction: 'library',
      alreadyTracked: trackedIds.has('11111111-1111-1111-1111-111111111102'),
    },
    {
      seriesId: '11111111-1111-1111-1111-111111111103',
      title: 'Andor',
      name: 'Andor',
      productionYear: 2022,
      imageTag: 'mock',
      defaultRuntimeMinutes: 46,
      source: 'nextUp',
      nextEpisodeCode: 'S01E07',
      nextEpisodeName: 'Announcement',
      isContinuing: false,
      isEnded: true,
      isAiringNow: false,
      suggestedAction: 'library',
      alreadyTracked: trackedIds.has('11111111-1111-1111-1111-111111111103'),
    },
    {
      seriesId: '11111111-1111-1111-1111-111111111104',
      title: 'The Bear',
      name: 'The Bear',
      productionYear: 2022,
      imageTag: 'mock',
      defaultRuntimeMinutes: 33,
      source: 'nextUp',
      nextEpisodeCode: 'S02E02',
      nextEpisodeName: 'Pasta',
      isContinuing: true,
      isAiringNow: false,
      suggestedAction: 'library',
      alreadyTracked: trackedIds.has('11111111-1111-1111-1111-111111111104'),
    },
    {
      seriesId: '11111111-1111-1111-1111-111111111108',
      title: 'Shōgun',
      name: 'Shōgun',
      originalTitle: '将軍',
      productionYear: 2024,
      imageTag: 'mock',
      defaultRuntimeMinutes: 58,
      source: 'caughtUp',
      isContinuing: true,
      isAiringNow: false,
      nextAirDate: '2027-04-12',
      suggestedAction: 'waiting',
      alreadyTracked: trackedIds.has('11111111-1111-1111-1111-111111111108'),
    },
  ];

  const movies: OnboardingMovieCandidate[] = [
    {
      movieId: '22222222-2222-2222-2222-222222222201',
      title: 'Dune: Part Two',
      productionYear: 2024,
      runtimeMinutes: 166,
      imageTag: 'mock',
      source: 'continueWatching',
      resumePercent: 34,
      alreadyInWatchlist: state.movieWatchlist.includes('22222222-2222-2222-2222-222222222201'),
    },
    {
      movieId: '22222222-2222-2222-2222-222222222202',
      title: 'Blade Runner 2049',
      productionYear: 2017,
      runtimeMinutes: 164,
      imageTag: 'mock',
      source: 'favorite',
      alreadyInWatchlist: state.movieWatchlist.includes('22222222-2222-2222-2222-222222222202'),
    },
    {
      movieId: '22222222-2222-2222-2222-222222222203',
      title: 'Arrival',
      productionYear: 2016,
      runtimeMinutes: 116,
      imageTag: 'mock',
      source: 'favorite',
      alreadyInWatchlist: state.movieWatchlist.includes('22222222-2222-2222-2222-222222222203'),
    },
    {
      movieId: '22222222-2222-2222-2222-222222222204',
      title: 'Past Lives',
      productionYear: 2023,
      runtimeMinutes: 106,
      imageTag: 'mock',
      source: 'favorite',
      alreadyInWatchlist: state.movieWatchlist.includes('22222222-2222-2222-2222-222222222204'),
    },
  ];

  return {
    isAdmin: true,
    tmdbConfigured: state.tmdbConfigured,
    setupCompleted: Boolean(state.preferences.setupCompleted),
    preferences: state.preferences,
    shows: candidates,
    movies,
  };
}

function buildMoviesPlan(): MoviesPlanResponse {
  const now = new Date();
  const todayStr = getLocalDateString(now);
  const tmrStr = getLocalDateString(new Date(now.getTime() + 86400_000));
  const weekdayLoads = computeWeekdayEveningTvLoads();
  const loadByWeekday = new Map(weekdayLoads.map((l) => [l.weekday, l]));

  const toView = (sm: MockScheduledMovie): ScheduledMovieView => {
    const m = MOVIE_CATALOG.find((x) => x.id === sm.movieId)!;
    const weekday = getIsoWeekdayFromIsoDate(sm.date);
    const load = loadByWeekday.get(weekday);
    return {
      movieId: m.id,
      date: sm.date,
      title: titleFor(m),
      productionYear: m.year,
      runtimeMinutes: m.runtime,
      imageTag: 'mock',
      isPlayed: m.played,
      pauseEveningTvOverride: sm.pauseEveningTvOverride ?? null,
      effectivePauseEveningTv: resolveEffectivePause(sm),
      eveningTvShowCount: load ? load.libraryShowCount + load.airingShowCount : 0,
      eveningTvRuntimeMinutes: load?.totalRuntimeMinutes ?? 0,
      eveningTvShowTitles: load ? [...load.showTitles] : [],
    };
  };

  const activeScheduled = state.scheduledMovies
    .filter((s) => s.date >= todayStr)
    .sort((a, b) => a.date.localeCompare(b.date));

  const watchlist: LibraryMovieItem[] = state.movieWatchlist
    .map((id) => MOVIE_CATALOG.find((m) => m.id === id))
    .filter((m): m is MockMovie => Boolean(m))
    .map((m) => ({
      movieId: m.id,
      title: titleFor(m),
      name: m.name,
      originalTitle: m.originalTitle,
      productionYear: m.year,
      runtimeMinutes: m.runtime,
      imageTag: 'mock',
      isPlayed: m.played,
      inWatchlist: true,
      scheduledDates: activeScheduled.filter((s) => s.movieId === m.id).map((s) => s.date),
    }));

  return {
    todayDate: todayStr,
    tomorrowDate: tmrStr,
    defaultMovieEveningBehavior: state.preferences.movieEveningBehavior ?? 'pauseEveningTv',
    weekdayTvEveningLoads: weekdayLoads,
    tonight: activeScheduled.filter((s) => s.date === todayStr).map(toView),
    tomorrow: activeScheduled.filter((s) => s.date === tmrStr).map(toView),
    upcoming: activeScheduled.filter((s) => s.date > tmrStr).map(toView),
    watchlist,
  };
}

export function installMockJellyfinEnvironment(): void {
  // Mock Jellyfin global objects
  window.ApiClient = {
    serverAddress: () => window.location.origin,
    accessToken: () => 'mock-jellyfin-token',
    getCurrentUserId: () => '00000000-0000-0000-0000-000000000001',
    serverId: () => 'mock-server',
  };

  window.Emby = {
    Page: {
      showItem: (id: string) => showToast(`Mock Jellyfin: Opened detail page for item "${id}"`),
    },
  };

  (window as unknown as Record<string, unknown>)['require'] = (
    deps: string[],
    cb: (pm: { play: (opts: { ids: string[] }) => void }) => void,
  ) => {
    if (deps.includes('playbackManager')) {
      cb({
        play: ({ ids }) => showToast(`Mock Jellyfin: Started direct playback for "${ids[0]}"`),
      });
    }
  };

  // Intercept poster <img src="/Items/{id}/Images/Primary..."> seamlessly via Image prototype?
  // Even cleaner: observe newly added img nodes pointing to /Items/.../Images/Primary and swap to crisp SVG posters!
  const posterObserver = new MutationObserver(() => {
    document.querySelectorAll<HTMLImageElement>('img[src*="/Items/"]').forEach((img) => {
      const m = img.src.match(/\/Items\/([^/]+)\/Images\/Primary/);
      if (!m) return;
      const id = decodeURIComponent(m[1]);
      const series = SERIES_CATALOG.find((s) => s.id === id);
      if (series) {
        img.src = makeSvgPosterDataUri(titleFor(series), series.accent[0], series.accent[1], 'SERIES');
        return;
      }
      const movie = MOVIE_CATALOG.find((mv) => mv.id === id);
      if (movie) {
        img.src = makeSvgPosterDataUri(titleFor(movie), movie.accent[0], movie.accent[1], 'FILM');
      }
    });
  });
  posterObserver.observe(document.documentElement, { childList: true, subtree: true });

  // Intercept fetch calls for /OnAir/...
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(rawUrl, window.location.origin);

    const method = (init?.method ?? 'GET').toUpperCase();

    // Support Jellyfin's PlayedItems endpoint in preview so top-right hover Mark Watched works live.
    const playedMatch = url.pathname.match(/^\/Users\/[^/]+\/PlayedItems\/([^/]+)$/);
    if (playedMatch && (method === 'POST' || method === 'DELETE')) {
      const itemId = decodeURIComponent(playedMatch[1]);
      const played = method === 'POST';
      const movie = MOVIE_CATALOG.find((m) => m.id === itemId);
      if (movie) {
        movie.played = played;
      } else {
        const series = SERIES_CATALOG.find((s) => s.episodes.some((ep) => ep.id === itemId));
        if (series) {
          if (played) state.watchedTodaySeries.add(series.id);
          else state.watchedTodaySeries.delete(series.id);
        }
      }
      return new Response(JSON.stringify({ Played: played }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!url.pathname.startsWith('/OnAir/')) {
      return nativeFetch(input, init);
    }

    const path = url.pathname.replace(/^\/OnAir\//, '');
    const body = init?.body ? JSON.parse(String(init.body)) : null;

    const json = (data: unknown) =>
      new Response(JSON.stringify(data), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });

    if (path === 'Plan/Day' && method === 'GET') {
      return json(buildDayPlan());
    }

    if (path === 'Plan/Week' && method === 'GET') {
      return json(buildWeekPlan());
    }

    if (path.startsWith('Shows/') && path.endsWith('/DismissUnassigned') && method === 'POST') {
      const id = decodeURIComponent(path.slice('Shows/'.length, -'/DismissUnassigned'.length));
      state.dismissedUnassignedSeriesIds.add(id);
      return json(buildWeekPlan());
    }

    if (path.startsWith('Shows/') && path.endsWith('/DismissUnassigned') && method === 'DELETE') {
      const id = decodeURIComponent(path.slice('Shows/'.length, -'/DismissUnassigned'.length));
      state.dismissedUnassignedSeriesIds.delete(id);
      return json(buildWeekPlan());
    }

    if (path.startsWith('Shows/') && path.endsWith('/Status') && method === 'PATCH') {
      const id = decodeURIComponent(path.slice('Shows/'.length, -'/Status'.length));
      const existing = state.shows.find((s) => s.seriesId === id);
      if (existing) {
        existing.status = body.status as ShowStatus;
      }
      return json(buildWeekPlan());
    }

    if (path.startsWith('Shows/') && method === 'PUT') {
      const id = decodeURIComponent(path.slice('Shows/'.length));
      const req = body as UpsertShowRequest;
      state.dismissedUnassignedSeriesIds.delete(id);
      let existing = state.shows.find((s) => s.seriesId === id);
      if (!existing) {
        existing = {
          seriesId: id,
          mode: req.mode,
          status: req.status,
          weekdays: req.weekdays,
          weekdayTimeSlots: Object.fromEntries(
            Object.entries(req.weekdayTimeSlots).map(([k, v]) => [String(k), v]),
          ),
          preferredTimeOfDay: req.preferredTimeOfDay,
          airOffsetDays: req.airOffsetDays,
          runtimeOverrideMinutes: req.runtimeOverrideMinutes,
          addedAtUtc: new Date().toISOString(),
        };
        state.shows.push(existing);
      } else {
        existing.mode = req.mode;
        existing.status = req.status;
        existing.weekdays = req.weekdays;
        existing.weekdayTimeSlots = Object.fromEntries(
          Object.entries(req.weekdayTimeSlots).map(([k, v]) => [String(k), v]),
        );
        existing.preferredTimeOfDay = req.preferredTimeOfDay;
        existing.airOffsetDays = req.airOffsetDays;
        existing.runtimeOverrideMinutes = req.runtimeOverrideMinutes;
      }
      return json(buildWeekPlan());
    }

    if (path.startsWith('Shows/') && method === 'DELETE') {
      const id = decodeURIComponent(path.slice('Shows/'.length));
      state.shows = state.shows.filter((s) => s.seriesId !== id);
      return json(buildWeekPlan());
    }

    if (path === 'Library/Shows' && method === 'GET') {
      const q = (url.searchParams.get('query') ?? '').trim().toLowerCase();
      const matches: LibraryShowSearchItem[] = SERIES_CATALOG.filter(
        (s) => !q || s.name.toLowerCase().includes(q) || s.originalTitle?.toLowerCase().includes(q),
      ).map((s) => {
        const tracked = state.shows.find((x) => x.seriesId === s.id);
        return {
          seriesId: s.id,
          title: titleFor(s),
          name: s.name,
          originalTitle: s.originalTitle,
          productionYear: s.year,
          defaultRuntimeMinutes: s.runtime,
          imageTag: 'mock',
          seriesStatus: s.status,
          isEnded: s.status === 'Ended',
          isTracked: Boolean(tracked),
          trackedStatus: tracked?.status ?? null,
        };
      });
      return json(matches);
    }

    if (path === 'Library/Movies' && method === 'GET') {
      const q = (url.searchParams.get('query') ?? '').trim().toLowerCase();
      const unwatchedOnly = url.searchParams.get('unwatchedOnly') === 'true';
      const excludePlannedParam = url.searchParams.get('excludePlanned');
      const excludePlanned =
        excludePlannedParam !== null
          ? excludePlannedParam === 'true'
          : unwatchedOnly && !q;
      const sortBy = (url.searchParams.get('sortBy') ?? 'name').toLowerCase();
      const skip = Math.max(0, parseInt(url.searchParams.get('skip') ?? '0', 10) || 0);
      const limit = Math.max(1, parseInt(url.searchParams.get('limit') ?? '36', 10) || 36);
      const todayStr = getLocalDateString(new Date());
      const plannedIds = excludePlanned
        ? new Set<string>([
            ...state.movieWatchlist,
            ...state.scheduledMovies.filter((s) => s.date >= todayStr).map((s) => s.movieId),
          ])
        : null;

      const filtered = MOVIE_CATALOG.filter(
        (m) =>
          (!unwatchedOnly || !m.played) &&
          (!plannedIds || !plannedIds.has(m.id)) &&
          (!q || m.name.toLowerCase().includes(q) || m.originalTitle?.toLowerCase().includes(q)),
      );

      filtered.sort((a, b) => {
        if (sortBy === 'dateadded') return a.addedDaysAgo - b.addedDaysAgo;
        if (sortBy === 'year') return b.year - a.year;
        if (sortBy === 'runtime') return a.runtime - b.runtime;
        return titleFor(a).localeCompare(titleFor(b));
      });

      const matches: LibraryMovieItem[] = filtered.slice(skip, skip + limit).map((m) => ({
        movieId: m.id,
        title: titleFor(m),
        name: m.name,
        originalTitle: m.originalTitle,
        productionYear: m.year,
        runtimeMinutes: m.runtime,
        imageTag: 'mock',
        isPlayed: m.played,
        dateCreatedUtc: new Date(Date.now() - m.addedDaysAgo * 86_400_000).toISOString(),
        inWatchlist: state.movieWatchlist.includes(m.id),
        scheduledDates: state.scheduledMovies.filter((s) => s.movieId === m.id).map((s) => s.date),
      }));
      return json(matches);
    }

    if (path === 'Movies' && method === 'GET') {
      return json(buildMoviesPlan());
    }

    if (path.startsWith('Movies/Watchlist/') && method === 'PUT') {
      const id = decodeURIComponent(path.slice('Movies/Watchlist/'.length));
      if (!state.movieWatchlist.includes(id)) state.movieWatchlist.unshift(id);
      return json(buildMoviesPlan());
    }

    if (path.startsWith('Movies/Watchlist/') && method === 'DELETE') {
      const id = decodeURIComponent(path.slice('Movies/Watchlist/'.length));
      state.movieWatchlist = state.movieWatchlist.filter((x) => x !== id);
      return json(buildMoviesPlan());
    }

    if (path === 'Movies/Schedule' && method === 'PUT') {
      const { movieId, date, pauseEveningTvOverride } = body as {
        movieId: string;
        date: string;
        pauseEveningTvOverride?: boolean | null;
      };
      const existing = state.scheduledMovies.find((x) => x.movieId === movieId && x.date === date);
      if (existing) {
        existing.pauseEveningTvOverride = pauseEveningTvOverride ?? null;
      } else {
        state.scheduledMovies.push({
          movieId,
          date,
          pauseEveningTvOverride: pauseEveningTvOverride ?? null,
        });
      }
      return json(buildMoviesPlan());
    }

    if (path.startsWith('Movies/') && path.endsWith('/Played') && method === 'POST') {
      const id = decodeURIComponent(path.slice('Movies/'.length, -'/Played'.length));
      const movie = MOVIE_CATALOG.find((m) => m.id === id);
      if (movie) {
        movie.played = Boolean(body?.played);
      }
      return json(buildMoviesPlan());
    }

    if (path.startsWith('Movies/Schedule/') && method === 'DELETE') {
      const id = decodeURIComponent(path.slice('Movies/Schedule/'.length));
      const date = url.searchParams.get('date');
      state.scheduledMovies = state.scheduledMovies.filter((x) => !(x.movieId === id && x.date === date));
      return json(buildMoviesPlan());
    }

    if (path === 'Preferences' && method === 'PUT') {
      state.preferences = body as UserPreferences;
      return json(state.preferences);
    }

    if (path === 'Onboarding/Candidates' && method === 'GET') {
      return json(buildOnboardingDiscovery());
    }

    if (path === 'Onboarding/Complete' && method === 'POST') {
      const req = body as OnboardingApplyRequest;
      state.preferences = { ...req.preferences, setupCompleted: true, setupDismissed: false };
      state.needsSetupOverride = false;
      state.shows = [];
      for (const sel of req.shows) {
        if (sel.action === 'skip') continue;
        state.dismissedUnassignedSeriesIds.delete(sel.seriesId);
        state.shows.push({
          seriesId: sel.seriesId,
          mode: sel.action === 'airing' || sel.action === 'waiting' ? 'airing' : 'library',
          status: sel.action === 'waiting' ? 'waiting' : 'active',
          weekdays: sel.weekdays,
          weekdayTimeSlots: Object.fromEntries(
            Object.entries(sel.weekdayTimeSlots).map(([k, v]) => [String(k), v]),
          ),
          preferredTimeOfDay: sel.preferredTimeOfDay,
          airOffsetDays: sel.airOffsetDays,
          runtimeOverrideMinutes: null,
          addedAtUtc: new Date().toISOString(),
        });
      }
      for (const skippedId of req.skippedSeriesIds ?? []) {
        state.dismissedUnassignedSeriesIds.add(skippedId);
      }
      state.movieWatchlist = [...req.watchlistMovieIds];
      showToast('Setup complete! Your weekly broadcast is now live on Home.');
      return json(buildDayPlan());
    }

    if (path === 'Onboarding/Dismiss' && method === 'POST') {
      state.needsSetupOverride = false;
      state.preferences.setupDismissed = true;
      return json({ dismissed: true });
    }

    if (path === 'Plan/Reset' && method === 'POST') {
      state.shows = [];
      state.dismissedUnassignedSeriesIds.clear();
      state.movieWatchlist = [];
      state.scheduledMovies = [];
      state.preferences.setupCompleted = false;
      state.preferences.setupDismissed = false;
      state.needsSetupOverride = true;
      showToast('Watch plan reset — launching Setup Wizard');
      return json(buildDayPlan());
    }

    if (path === 'Admin/Tmdb' && method === 'POST') {
      const key = String(body?.apiKey ?? '').trim();
      if (!key) {
        state.tmdbConfigured = false;
        return json({ valid: true, saved: true, configured: false, message: 'TMDB key cleared.' });
      }
      if (key.length < 8) {
        return json({ valid: false, saved: false, configured: state.tmdbConfigured, message: 'TMDB rejected that key (HTTP 401).' });
      }
      state.tmdbConfigured = true;
      return json({ valid: true, saved: true, configured: true, message: 'Connected to TMDB (v3 API Key).' });
    }

    return new Response('Not Found', { status: 404 });
  };

  // Optional fresh-install preview mode via ?open=setup or ?open=wizard-*
  const openParam = new URLSearchParams(window.location.search).get('open') ?? '';
  if (openParam === 'setup' || openParam.startsWith('wizard')) {
    state.shows = [];
    state.scheduledMovies = [];
    state.movieWatchlist = [];
    state.preferences.setupCompleted = false;
    state.preferences.setupDismissed = false;
    state.needsSetupOverride = true;
  }

  // Wire floating sandbox controls
  const setupPreviewBtn = document.getElementById('preview-first-run');
  setupPreviewBtn?.addEventListener('click', () => {
    state.shows = [];
    state.scheduledMovies = [];
    state.movieWatchlist = [];
    state.preferences.setupCompleted = false;
    state.preferences.setupDismissed = false;
    state.needsSetupOverride = true;
    showToast('Switched to First-Run Setup Row on Home');
    document.dispatchEvent(new Event('viewshow'));
  });
  const toggleWatchedBtn = document.getElementById('preview-toggle-watched');
  toggleWatchedBtn?.addEventListener('click', () => {
    const tedId = '11111111-1111-1111-1111-111111111102';
    if (state.watchedTodaySeries.has(tedId)) {
      state.watchedTodaySeries.delete(tedId);
      toggleWatchedBtn.textContent = "Mark Today's 1st Show Watched";
      showToast('Unmarked Ted Lasso S01E04 — Morning slot active again');
    } else {
      state.watchedTodaySeries.add(tedId);
      toggleWatchedBtn.textContent = "Unmark Today's 1st Show";
      showToast('Marked Ted Lasso S01E04 watched — Morning dimmed (anti-binge!), Afternoon stays Next Up');
    }
    document.dispatchEvent(new Event('viewshow'));
  });

  const resetBtn = document.getElementById('preview-reset');
  resetBtn?.addEventListener('click', () => {
    state = createInitialState();
    if (toggleWatchedBtn) toggleWatchedBtn.textContent = "Mark Today's 1st Show Watched";
    showToast('Reset mock watch plan to default sample library');
    document.dispatchEvent(new Event('viewshow'));
  });
}
