export type IsoWeekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type DayPart = 'morning' | 'afternoon' | 'evening';
export type ShowMode = 'library' | 'airing';
export type ShowStatus = 'active' | 'waiting';
export type TitleDisplayMode = 'localized' | 'original';
export type HomeSectionPosition = 'afterMyMedia' | 'top' | 'afterContinueWatching';
export type MovieEveningBehavior = 'pauseEveningTv' | 'coexist';
export type DayPlanItemKind = 'episode' | 'movie';

export interface SlotBudgetPreferences {
  morning: number;
  afternoon: number;
  evening: number;
}

export interface DailyBudgetPreferences {
  defaultMinutes: number;
  perDayOverrides: Record<string, number>;
}

export interface TimeWindowPreferences {
  morningStartHour: number;
  afternoonStartHour: number;
  eveningStartHour: number;
}

export interface UserPreferences {
  slotBudgets: SlotBudgetPreferences;
  dailyBudgets?: DailyBudgetPreferences;
  timeWindows: TimeWindowPreferences;
  titleDisplay: TitleDisplayMode;
  hideHiatus: boolean;
  homePosition: HomeSectionPosition;
  hideHomeWhenBothDaysEmpty: boolean;
  movieEveningBehavior?: MovieEveningBehavior;
  defaultMovieDayPart?: DayPart;
  preferredAudioLanguage?: string;
  preferredSubtitleLanguage?: string;
  customExternalServices?: string[];
  defaultAirOffsetDays?: number;
  setupCompleted?: boolean;
  setupDismissed?: boolean;
}

export interface DayPlanItem {
  kind: DayPlanItemKind;
  dayPart: DayPart;
  itemId: string;
  seriesId?: string | null;
  episodeId?: string | null;
  title: string;
  subtitle?: string | null;
  episodeCode?: string | null;
  runtimeMinutes?: number | null;
  imageItemId?: string | null;
  imageTag?: string | null;
  backdropItemId?: string | null;
  backdropImageTag?: string | null;
  overview?: string | null;
  playbackPositionTicks?: number;
  playbackProgressPercent?: number | null;
  showMode?: ShowMode | null;
  isCompleted: boolean;
  isAvailableInLibrary: boolean;
  airDateLabel?: string | null;
  isExternal?: boolean;
  externalService?: string | null;
  externalUrl?: string | null;
  externalPosterUrl?: string | null;
}

export interface DaySchedule {
  date: string;
  isoWeekday: IsoWeekday;
  items: DayPlanItem[];
}

export interface WaitingShowView {
  seriesId: string;
  title: string;
  name?: string;
  originalTitle?: string | null;
  productionYear?: number | null;
  imageTag?: string | null;
  mode?: ShowMode;
  status?: ShowStatus;
  weekdays?: IsoWeekday[];
  weekdayTimeSlots?: Record<string, DayPart[]>;
  preferredTimeOfDay?: DayPart;
  airOffsetDays?: number;
  defaultRuntimeMinutes?: number;
  runtimeOverrideMinutes?: number | null;
  effectiveRuntimeMinutes?: number;
  isEnded?: boolean;
  seriesStatus?: string | null;
  hasNewSeasonAvailable?: boolean;
  newEpisodeCode?: string | null;
  nextAirDate?: string | null;
  nextEpisodeCode?: string | null;
  waitingReason?: string | null;
  addedAtUtc?: string;
  waitingSinceUtc?: string | null;
  isExternal?: boolean;
  externalService?: string | null;
  externalUrl?: string | null;
  externalPosterUrl?: string | null;
}

export interface DayPlanResponse {
  activeDayPart: DayPart;
  today: DaySchedule;
  tomorrow: DaySchedule;
  preferences: UserPreferences;
  waitingNewSeasonCount: number;
  readyWaitingShows?: WaitingShowView[];
  hasAnyTrackedContent: boolean;
  needsSetup?: boolean;
  isAdmin?: boolean;
  tmdbConfigured?: boolean;
  detectedWatchingCount?: number;
}

export interface WeekGridEntry {
  seriesId: string;
  title: string;
  imageTag?: string | null;
  mode: ShowMode;
  weekday: IsoWeekday;
  dayPart: DayPart;
  effectiveRuntimeMinutes: number;
  isHiatus: boolean;
  nextAirDate?: string | null;
  episodeCode?: string | null;
  airDate?: string | null;
  isExternal?: boolean;
  externalService?: string | null;
  externalUrl?: string | null;
  externalPosterUrl?: string | null;
}

export interface WeekMovieEntry {
  movieId: string;
  date: string;
  title: string;
  productionYear?: number | null;
  runtimeMinutes: number;
  imageTag?: string | null;
  isPlayed: boolean;
  effectivePauseEveningTv: boolean;
}

export interface WeekCell {
  weekday: IsoWeekday;
  dayPart: DayPart;
  totalRuntimeMinutes: number;
  budgetMinutes: number;
  entries: WeekGridEntry[];
  scheduledMovies?: WeekMovieEntry[];
  hasMoviePause?: boolean;
}

export interface WeekDaySummary {
  weekday: IsoWeekday;
  totalRuntimeMinutes: number;
  dailyBudgetMinutes: number;
  isOverBudget: boolean;
}

export interface TrackedShowView {
  seriesId: string;
  title: string;
  name: string;
  originalTitle?: string | null;
  productionYear?: number | null;
  imageTag?: string | null;
  mode: ShowMode;
  status: ShowStatus;
  weekdays: IsoWeekday[];
  weekdayTimeSlots: Record<string, DayPart[]>;
  preferredTimeOfDay: DayPart;
  airOffsetDays: number;
  defaultRuntimeMinutes: number;
  runtimeOverrideMinutes?: number | null;
  effectiveRuntimeMinutes: number;
  isEnded?: boolean;
  seriesStatus?: string | null;
  isHiatus: boolean;
  nextAirDate?: string | null;
  nextEpisodeCode?: string | null;
  hasNewSeasonAvailable: boolean;
  newEpisodeCode?: string | null;
  waitingReason?: string | null;
  addedAtUtc: string;
  waitingSinceUtc?: string | null;
  isExternal?: boolean;
  externalService?: string | null;
  externalUrl?: string | null;
  externalPosterUrl?: string | null;
  externalTmdbId?: string | null;
  externalCurrentSeason?: number;
  externalCurrentEpisode?: number;
  externalNextAirDate?: string | null;
}

export interface UnassignedWatchingShow {
  seriesId: string;
  title: string;
  name: string;
  originalTitle?: string | null;
  productionYear?: number | null;
  defaultRuntimeMinutes: number;
  imageTag?: string | null;
  seriesStatus?: string | null;
  isEnded?: boolean;
  source: 'continueWatching' | 'nextUp';
  nextEpisodeCode?: string | null;
  resumePercent?: number | null;
}

export interface WeekPlanResponse {
  localDate: string;
  weekStartDate: string;
  weekEndDate: string;
  currentIsoWeekday: IsoWeekday;
  cells: WeekCell[];
  daySummaries?: WeekDaySummary[];
  activeShows: TrackedShowView[];
  waitingShows: TrackedShowView[];
  unassignedWatchingShows?: UnassignedWatchingShow[];
  hasWaitingNewSeason: boolean;
  preferences: UserPreferences;
  tmdbConfigured: boolean;
}

export interface UpsertShowRequest {
  mode: ShowMode;
  status: ShowStatus;
  weekdays: IsoWeekday[];
  weekdayTimeSlots: Record<number, DayPart[]>;
  preferredTimeOfDay: DayPart;
  airOffsetDays: number;
  runtimeOverrideMinutes: number | null;
  constrainAiringWeekdays?: boolean;
  isExternal?: boolean;
  externalTitle?: string | null;
  externalService?: string | null;
  externalUrl?: string | null;
  externalPosterUrl?: string | null;
  externalTmdbId?: string | null;
  externalCurrentSeason?: number;
  externalCurrentEpisode?: number;
  externalStatus?: string | null;
  externalNextAirDate?: string | null;
}

export interface ExternalTmdbSearchResult {
  tmdbId: string;
  title: string;
  originalTitle?: string | null;
  firstAirYear?: number | null;
  posterUrl?: string | null;
  overview?: string | null;
}

export interface CreateExternalShowRequest {
  title: string;
  service?: string | null;
  url?: string | null;
  posterUrl?: string | null;
  tmdbId?: string | null;
  runtimeMinutes?: number | null;
  currentSeason?: number;
  currentEpisode?: number;
  seriesStatus?: string | null;
  nextAirDate?: string | null;
  mode?: ShowMode;
  weekdays?: IsoWeekday[];
  weekdayTimeSlots?: Record<number, DayPart[]>;
  preferredTimeOfDay?: DayPart;
  airOffsetDays?: number;
}

export type ShowSortBy = 'dateAdded' | 'name' | 'year';

export interface JellyfinLibraryView {
  id: string;
  name: string;
  collectionType: 'movies' | 'tvshows' | 'mixed';
  excluded: boolean;
}

export interface LibraryShowSearchItem {
  seriesId: string;
  title: string;
  name: string;
  originalTitle?: string | null;
  productionYear?: number | null;
  defaultRuntimeMinutes: number;
  imageTag?: string | null;
  seriesStatus?: string | null;
  isEnded?: boolean;
  isPlayed?: boolean;
  dateCreatedUtc?: string | null;
  isTracked: boolean;
  trackedStatus?: ShowStatus | null;
}

export type MovieSortBy = 'dateAdded' | 'name' | 'year' | 'runtime';

export interface LibraryMovieItem {
  movieId: string;
  title: string;
  name: string;
  originalTitle?: string | null;
  productionYear?: number | null;
  runtimeMinutes: number;
  imageTag?: string | null;
  isPlayed: boolean;
  dateCreatedUtc?: string | null;
  inWatchlist: boolean;
  scheduledDates: string[];
}

export interface WeekdayTvEveningLoad {
  weekday: IsoWeekday;
  libraryShowCount: number;
  airingShowCount: number;
  totalRuntimeMinutes: number;
  showTitles: string[];
}

export interface ScheduledMovieView {
  movieId: string;
  date: string;
  title: string;
  productionYear?: number | null;
  runtimeMinutes: number;
  imageTag?: string | null;
  isPlayed: boolean;
  pauseEveningTvOverride?: boolean | null;
  effectivePauseEveningTv?: boolean;
  eveningTvShowCount?: number;
  eveningTvRuntimeMinutes?: number;
  eveningTvShowTitles?: string[];
}

export interface MoviesPlanResponse {
  todayDate: string;
  tomorrowDate: string;
  defaultMovieEveningBehavior?: MovieEveningBehavior;
  weekdayTvEveningLoads?: WeekdayTvEveningLoad[];
  tonight: ScheduledMovieView[];
  tomorrow: ScheduledMovieView[];
  upcoming: ScheduledMovieView[];
  watchlist: LibraryMovieItem[];
}

export type OnboardingShowAction = 'library' | 'airing' | 'waiting' | 'skip';

export interface OnboardingShowCandidate {
  seriesId: string;
  title: string;
  name: string;
  originalTitle?: string | null;
  productionYear?: number | null;
  imageTag?: string | null;
  defaultRuntimeMinutes: number;
  source: 'continueWatching' | 'nextUp' | 'caughtUp';
  nextEpisodeCode?: string | null;
  nextEpisodeName?: string | null;
  resumePercent?: number | null;
  isContinuing: boolean;
  isEnded?: boolean;
  isAiringNow: boolean;
  detectedAirWeekday?: IsoWeekday | null;
  nextAirDate?: string | null;
  suggestedAction: 'airing' | 'library' | 'waiting';
  alreadyTracked: boolean;
  existingMode?: ShowMode | null;
  existingStatus?: ShowStatus | null;
  existingWeekdays?: IsoWeekday[] | null;
  existingWeekdayTimeSlots?: Record<string, DayPart[]> | null;
  existingPreferredTimeOfDay?: DayPart | null;
  existingAirOffsetDays?: number | null;
}

export interface OnboardingMovieCandidate {
  movieId: string;
  title: string;
  productionYear?: number | null;
  runtimeMinutes: number;
  imageTag?: string | null;
  source: 'continueWatching' | 'favorite';
  resumePercent?: number | null;
  alreadyInWatchlist: boolean;
}

export interface OnboardingDiscoveryResponse {
  isAdmin: boolean;
  tmdbConfigured: boolean;
  setupCompleted: boolean;
  preferences: UserPreferences;
  shows: OnboardingShowCandidate[];
  movies: OnboardingMovieCandidate[];
}

export interface OnboardingShowSelection {
  seriesId: string;
  action: OnboardingShowAction;
  weekdays: IsoWeekday[];
  weekdayTimeSlots: Record<number, DayPart[]>;
  preferredTimeOfDay: DayPart;
  airOffsetDays: number;
}

export interface OnboardingApplyRequest {
  preferences: UserPreferences;
  shows: OnboardingShowSelection[];
  skippedSeriesIds?: string[];
  watchlistMovieIds: string[];
  markSetupCompleted: boolean;
}

export interface AdminTmdbResponse {
  valid: boolean;
  saved: boolean;
  configured: boolean;
  message: string;
}
