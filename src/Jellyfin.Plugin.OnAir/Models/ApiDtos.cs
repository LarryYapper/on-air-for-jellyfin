using System.Text.Json.Serialization;
using Jellyfin.Plugin.OnAir.Scheduling;

namespace Jellyfin.Plugin.OnAir.Models;

[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum DayPlanItemKind
{
    Episode,
    Movie
}

/// <summary>
/// A single poster card rendered on the Jellyfin Home screen for Today or Tomorrow.
/// </summary>
public sealed class DayPlanItemDto
{
    public DayPlanItemKind Kind { get; set; }

    public DayPart DayPart { get; set; }

    /// <summary>
    /// Item ID to open/play in Jellyfin (EpisodeId for TV if in library, SeriesId fallback, MovieId for Movie).
    /// </summary>
    public Guid ItemId { get; set; }

    public Guid? SeriesId { get; set; }

    public Guid? EpisodeId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string? Subtitle { get; set; }

    public string? EpisodeCode { get; set; }

    public int? RuntimeMinutes { get; set; }

    public string? ImageItemId { get; set; }

    public string? ImageTag { get; set; }

    public string? BackdropItemId { get; set; }

    public string? BackdropImageTag { get; set; }

    public string? Overview { get; set; }

    public long PlaybackPositionTicks { get; set; }

    public int? PlaybackProgressPercent { get; set; }

    public ShowMode? ShowMode { get; set; }

    public bool IsCompleted { get; set; }

    public bool IsAvailableInLibrary { get; set; } = true;

    public string? AirDateLabel { get; set; }

    public bool IsExternal { get; set; }

    public string? ExternalService { get; set; }

    public string? ExternalUrl { get; set; }

    public string? ExternalPosterUrl { get; set; }
}

public sealed class DayScheduleDto
{
    public string Date { get; set; } = string.Empty;

    public int IsoWeekday { get; set; }

    public List<DayPlanItemDto> Items { get; set; } = new();
}

public sealed class DayPlanResponseDto
{
    public DayPart ActiveDayPart { get; set; }

    public DayScheduleDto Today { get; set; } = new();

    public DayScheduleDto Tomorrow { get; set; } = new();

    public UserPreferences Preferences { get; set; } = new();

    public int WaitingNewSeasonCount { get; set; }

    public List<WaitingShowViewDto> ReadyWaitingShows { get; set; } = new();

    public bool HasAnyTrackedContent { get; set; }

    public bool NeedsSetup { get; set; }

    public bool IsAdmin { get; set; }

    public bool TmdbConfigured { get; set; }

    public int DetectedWatchingCount { get; set; }
}

/// <summary>
/// A single show tile placed in a (Weekday, DayPart) cell of the 7x3 Weekly Planner grid.
/// </summary>
public sealed class WeekGridEntryDto
{
    public Guid SeriesId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string? ImageTag { get; set; }

    public ShowMode Mode { get; set; }

    public int Weekday { get; set; }

    public DayPart DayPart { get; set; }

    public int EffectiveRuntimeMinutes { get; set; }

    public bool IsHiatus { get; set; }

    public string? NextAirDate { get; set; }

    public string? EpisodeCode { get; set; }

    public string? AirDate { get; set; }

    public bool IsExternal { get; set; }

    public string? ExternalService { get; set; }

    public string? ExternalUrl { get; set; }

    public string? ExternalPosterUrl { get; set; }
}

public sealed class WeekMovieEntryDto
{
    public Guid MovieId { get; set; }

    public string Date { get; set; } = string.Empty;

    public string Title { get; set; } = string.Empty;

    public int? ProductionYear { get; set; }

    public int RuntimeMinutes { get; set; }

    public string? ImageTag { get; set; }

    public bool IsPlayed { get; set; }

    public bool EffectivePauseEveningTv { get; set; }
}

public sealed class WeekCellDto
{
    public int Weekday { get; set; }

    public DayPart DayPart { get; set; }

    public int TotalRuntimeMinutes { get; set; }

    public int BudgetMinutes { get; set; }

    public List<WeekGridEntryDto> Entries { get; set; } = new();

    public List<WeekMovieEntryDto> ScheduledMovies { get; set; } = new();

    public bool HasMoviePause { get; set; }
}

public sealed class WeekDaySummaryDto
{
    public int Weekday { get; set; }

    public int TotalRuntimeMinutes { get; set; }

    public int DailyBudgetMinutes { get; set; }

    public bool IsOverBudget { get; set; }
}

public sealed class TrackedShowViewDto
{
    public Guid SeriesId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? ProductionYear { get; set; }

    public string? ImageTag { get; set; }

    public ShowMode Mode { get; set; }

    public ShowStatus Status { get; set; }

    public List<int> Weekdays { get; set; } = new();

    public Dictionary<int, List<DayPart>> WeekdayTimeSlots { get; set; } = new();

    public DayPart PreferredTimeOfDay { get; set; }

    public int AirOffsetDays { get; set; }

    public int DefaultRuntimeMinutes { get; set; }

    public int? RuntimeOverrideMinutes { get; set; }

    public int EffectiveRuntimeMinutes { get; set; }

    public bool IsEnded { get; set; }

    public string? SeriesStatus { get; set; }

    public bool IsHiatus { get; set; }

    public string? NextAirDate { get; set; }

    public string? NextEpisodeCode { get; set; }

    public bool HasNewSeasonAvailable { get; set; }

    public string? NewEpisodeCode { get; set; }

    public string? WaitingReason { get; set; }

    public DateTime AddedAtUtc { get; set; }

    public DateTime? WaitingSinceUtc { get; set; }

    public bool IsExternal { get; set; }

    public string? ExternalService { get; set; }

    public string? ExternalUrl { get; set; }

    public string? ExternalPosterUrl { get; set; }

    public string? ExternalTmdbId { get; set; }

    public int ExternalCurrentSeason { get; set; } = 1;

    public int ExternalCurrentEpisode { get; set; } = 1;

    public string? ExternalNextAirDate { get; set; }
}

/// <summary>
/// Summary of a waiting show surfaced in Home screen new-season notifications.
/// </summary>
public sealed class WaitingShowViewDto
{
    public Guid SeriesId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? ProductionYear { get; set; }

    public string? ImageTag { get; set; }

    public ShowMode Mode { get; set; }

    public ShowStatus Status { get; set; } = ShowStatus.Waiting;

    public List<int> Weekdays { get; set; } = new();

    public Dictionary<int, List<DayPart>> WeekdayTimeSlots { get; set; } = new();

    public DayPart PreferredTimeOfDay { get; set; } = DayPart.Evening;

    public int AirOffsetDays { get; set; }

    public int DefaultRuntimeMinutes { get; set; }

    public int? RuntimeOverrideMinutes { get; set; }

    public int EffectiveRuntimeMinutes { get; set; }

    public bool IsEnded { get; set; }

    public string? SeriesStatus { get; set; }

    public bool HasNewSeasonAvailable { get; set; }

    public string? NewEpisodeCode { get; set; }

    public string? NextAirDate { get; set; }

    public string? NextEpisodeCode { get; set; }

    public string? WaitingReason { get; set; }

    public DateTime AddedAtUtc { get; set; }

    public DateTime? WaitingSinceUtc { get; set; }

    public bool IsExternal { get; set; }

    public string? ExternalService { get; set; }

    public string? ExternalUrl { get; set; }

    public string? ExternalPosterUrl { get; set; }

    public static WaitingShowViewDto FromTrackedShow(TrackedShowViewDto show) => new()
    {
        SeriesId = show.SeriesId,
        Title = show.Title,
        Name = show.Name,
        OriginalTitle = show.OriginalTitle,
        ProductionYear = show.ProductionYear,
        ImageTag = show.ImageTag,
        Mode = show.Mode,
        Status = show.Status,
        Weekdays = show.Weekdays.ToList(),
        WeekdayTimeSlots = show.WeekdayTimeSlots.ToDictionary(k => k.Key, v => v.Value.ToList()),
        PreferredTimeOfDay = show.PreferredTimeOfDay,
        AirOffsetDays = show.AirOffsetDays,
        DefaultRuntimeMinutes = show.DefaultRuntimeMinutes,
        RuntimeOverrideMinutes = show.RuntimeOverrideMinutes,
        EffectiveRuntimeMinutes = show.EffectiveRuntimeMinutes,
        IsEnded = show.IsEnded,
        SeriesStatus = show.SeriesStatus,
        HasNewSeasonAvailable = show.HasNewSeasonAvailable,
        NewEpisodeCode = show.NewEpisodeCode,
        NextAirDate = show.NextAirDate,
        NextEpisodeCode = show.NextEpisodeCode,
        WaitingReason = show.WaitingReason,
        AddedAtUtc = show.AddedAtUtc,
        WaitingSinceUtc = show.WaitingSinceUtc,
        IsExternal = show.IsExternal,
        ExternalService = show.ExternalService,
        ExternalUrl = show.ExternalUrl,
        ExternalPosterUrl = show.ExternalPosterUrl
    };
}

public sealed class WeekPlanResponseDto
{
    public string LocalDate { get; set; } = string.Empty;

    public string WeekStartDate { get; set; } = string.Empty;

    public string WeekEndDate { get; set; } = string.Empty;

    public int CurrentIsoWeekday { get; set; }

    public List<WeekCellDto> Cells { get; set; } = new();

    public List<WeekDaySummaryDto> DaySummaries { get; set; } = new();

    public List<TrackedShowViewDto> ActiveShows { get; set; } = new();

    public List<TrackedShowViewDto> WaitingShows { get; set; } = new();

    /// <summary>
    /// Continue Watching &amp; Next Up shows in Jellyfin not yet added to the user's planner,
    /// surfaced in the Week Planner's right-hand Unassigned column for direct drag-and-drop.
    /// </summary>
    public List<UnassignedWatchingShowDto> UnassignedWatchingShows { get; set; } = new();

    public bool HasWaitingNewSeason { get; set; }

    public UserPreferences Preferences { get; set; } = new();

    public bool TmdbConfigured { get; set; }
}

public sealed class UpsertShowRequestDto
{
    public ShowMode Mode { get; set; } = ShowMode.Library;

    public ShowStatus Status { get; set; } = ShowStatus.Active;

    public List<int> Weekdays { get; set; } = new();

    public Dictionary<int, List<DayPart>> WeekdayTimeSlots { get; set; } = new();

    public DayPart PreferredTimeOfDay { get; set; } = DayPart.Evening;

    public int AirOffsetDays { get; set; }

    public int? RuntimeOverrideMinutes { get; set; }

    /// <summary>
    /// Optional explicit flag for Airing mode: true preserves/sets constrained weekdays ("Hold for days"),
    /// false/null on newly added or Library->Airing switched shows defaults to Immediate ("On air day").
    /// </summary>
    public bool? ConstrainAiringWeekdays { get; set; }

    public bool? IsExternal { get; set; }

    public string? ExternalTitle { get; set; }

    public string? ExternalService { get; set; }

    public string? ExternalUrl { get; set; }

    public string? ExternalPosterUrl { get; set; }

    public string? ExternalTmdbId { get; set; }

    public int? ExternalCurrentSeason { get; set; }

    public int? ExternalCurrentEpisode { get; set; }

    public string? ExternalStatus { get; set; }

    public string? ExternalNextAirDate { get; set; }
}

public sealed class CreateExternalShowRequestDto
{
    public string Title { get; set; } = string.Empty;

    public string? Service { get; set; }

    public string? Url { get; set; }

    public string? PosterUrl { get; set; }

    public string? TmdbId { get; set; }

    public int? RuntimeMinutes { get; set; }

    public int CurrentSeason { get; set; } = 1;

    public int CurrentEpisode { get; set; } = 1;

    public string? SeriesStatus { get; set; }

    public string? NextAirDate { get; set; }

    public ShowMode Mode { get; set; } = ShowMode.Library;

    public List<int> Weekdays { get; set; } = new();

    public Dictionary<int, List<DayPart>> WeekdayTimeSlots { get; set; } = new();

    public DayPart PreferredTimeOfDay { get; set; } = DayPart.Evening;

    public int AirOffsetDays { get; set; }
}

public sealed class ExternalTmdbSearchResultDto
{
    public string TmdbId { get; set; } = string.Empty;

    public string Title { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? FirstAirYear { get; set; }

    public string? PosterUrl { get; set; }

    public string? Overview { get; set; }
}

public sealed class UpdateShowStatusRequestDto
{
    public ShowStatus Status { get; set; }
}

public sealed class DismissWaitingAlertRequestDto
{
    public string? EpisodeCode { get; set; }
}

public sealed class LibraryShowSearchItemDto
{
    public Guid SeriesId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? ProductionYear { get; set; }

    public int DefaultRuntimeMinutes { get; set; }

    public string? ImageTag { get; set; }

    public string? SeriesStatus { get; set; }

    public bool IsEnded { get; set; }

    public bool IsPlayed { get; set; }

    public DateTime? DateCreatedUtc { get; set; }

    public bool IsTracked { get; set; }

    public ShowStatus? TrackedStatus { get; set; }
}

public sealed class JellyfinLibraryViewDto
{
    public Guid Id { get; set; }

    public string Name { get; set; } = string.Empty;

    /// <summary>
    /// "movies", "tvshows", or "mixed".
    /// </summary>
    public string CollectionType { get; set; } = "mixed";

    public bool Excluded { get; set; }
}

public sealed class UpdateExcludedLibrariesRequestDto
{
    public List<Guid> ExcludedLibraryIds { get; set; } = new();
}

public sealed class UnassignedWatchingShowDto
{
    public Guid SeriesId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? ProductionYear { get; set; }

    public int DefaultRuntimeMinutes { get; set; }

    public string? ImageTag { get; set; }

    public string? SeriesStatus { get; set; }

    public bool IsEnded { get; set; }

    /// <summary>
    /// "continueWatching" or "nextUp".
    /// </summary>
    public string Source { get; set; } = "nextUp";

    public string? NextEpisodeCode { get; set; }

    public int? ResumePercent { get; set; }
}

public sealed class LibraryMovieItemDto
{
    public Guid MovieId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? ProductionYear { get; set; }

    public int RuntimeMinutes { get; set; }

    public string? ImageTag { get; set; }

    public bool IsPlayed { get; set; }

    public DateTime? DateCreatedUtc { get; set; }

    public bool InWatchlist { get; set; }

    public List<string> ScheduledDates { get; set; } = new();
}

public sealed class WeekdayTvEveningLoadDto
{
    public int Weekday { get; set; }

    public int LibraryShowCount { get; set; }

    public int AiringShowCount { get; set; }

    public int TotalRuntimeMinutes { get; set; }

    public List<string> ShowTitles { get; set; } = new();
}

public sealed class ScheduledMovieViewDto
{
    public Guid MovieId { get; set; }

    public string Date { get; set; } = string.Empty;

    public string Title { get; set; } = string.Empty;

    public int? ProductionYear { get; set; }

    public int RuntimeMinutes { get; set; }

    public string? ImageTag { get; set; }

    public bool IsPlayed { get; set; }

    public bool? PauseEveningTvOverride { get; set; }

    public bool EffectivePauseEveningTv { get; set; }

    public int EveningTvShowCount { get; set; }

    public int EveningTvRuntimeMinutes { get; set; }

    public List<string> EveningTvShowTitles { get; set; } = new();
}

public sealed class MoviesPlanResponseDto
{
    public string TodayDate { get; set; } = string.Empty;

    public string TomorrowDate { get; set; } = string.Empty;

    public MovieEveningBehavior DefaultMovieEveningBehavior { get; set; } = MovieEveningBehavior.PauseEveningTv;

    public List<WeekdayTvEveningLoadDto> WeekdayTvEveningLoads { get; set; } = new();

    public List<ScheduledMovieViewDto> Tonight { get; set; } = new();

    public List<ScheduledMovieViewDto> Tomorrow { get; set; } = new();

    public List<ScheduledMovieViewDto> Upcoming { get; set; } = new();

    public List<LibraryMovieItemDto> Watchlist { get; set; } = new();
}

public sealed class ScheduleMovieRequestDto
{
    public Guid MovieId { get; set; }

    public string Date { get; set; } = string.Empty;

    public bool? PauseEveningTvOverride { get; set; }
}

public sealed class SetMoviePlayedRequestDto
{
    public bool Played { get; set; }
}

public sealed class PluginStatusResponseDto
{
    public string Version { get; set; } = string.Empty;

    public bool TmdbConfigured { get; set; }

    public bool FileTransformationDetected { get; set; }

    public bool FileTransformationRegistered { get; set; }

    public string? FileTransformationDetail { get; set; }

    public bool DirectIndexHtmlPatched { get; set; }
}

public sealed class OnboardingShowCandidateDto
{
    public Guid SeriesId { get; set; }

    public string Title { get; set; } = string.Empty;

    public string Name { get; set; } = string.Empty;

    public string? OriginalTitle { get; set; }

    public int? ProductionYear { get; set; }

    public string? ImageTag { get; set; }

    public int DefaultRuntimeMinutes { get; set; }

    /// <summary>
    /// "continueWatching", "nextUp", or "caughtUp".
    /// </summary>
    public string Source { get; set; } = "nextUp";

    public string? NextEpisodeCode { get; set; }

    public string? NextEpisodeName { get; set; }

    public int? ResumePercent { get; set; }

    public bool IsContinuing { get; set; }

    public bool IsEnded { get; set; }

    public bool IsAiringNow { get; set; }

    public int? DetectedAirWeekday { get; set; }

    public string? NextAirDate { get; set; }

    /// <summary>
    /// Recommended initial wizard action: "airing", "library", or "waiting".
    /// </summary>
    public string SuggestedAction { get; set; } = "library";

    public bool AlreadyTracked { get; set; }

    public ShowMode? ExistingMode { get; set; }

    public ShowStatus? ExistingStatus { get; set; }

    public List<int>? ExistingWeekdays { get; set; }

    public Dictionary<int, List<DayPart>>? ExistingWeekdayTimeSlots { get; set; }

    public DayPart? ExistingPreferredTimeOfDay { get; set; }

    public int? ExistingAirOffsetDays { get; set; }
}

public sealed class OnboardingMovieCandidateDto
{
    public Guid MovieId { get; set; }

    public string Title { get; set; } = string.Empty;

    public int? ProductionYear { get; set; }

    public int RuntimeMinutes { get; set; }

    public string? ImageTag { get; set; }

    /// <summary>
    /// "continueWatching" or "favorite".
    /// </summary>
    public string Source { get; set; } = "favorite";

    public int? ResumePercent { get; set; }

    public bool AlreadyInWatchlist { get; set; }
}

public sealed class OnboardingDiscoveryResponseDto
{
    public bool IsAdmin { get; set; }

    public bool TmdbConfigured { get; set; }

    public bool SetupCompleted { get; set; }

    public UserPreferences Preferences { get; set; } = new();

    public List<OnboardingShowCandidateDto> Shows { get; set; } = new();

    public List<OnboardingMovieCandidateDto> Movies { get; set; } = new();
}

public sealed class OnboardingShowSelectionDto
{
    public Guid SeriesId { get; set; }

    /// <summary>
    /// "library", "airing", "waiting", or "skip".
    /// </summary>
    public string Action { get; set; } = "skip";

    public List<int> Weekdays { get; set; } = new();

    public Dictionary<int, List<DayPart>> WeekdayTimeSlots { get; set; } = new();

    public DayPart PreferredTimeOfDay { get; set; } = DayPart.Evening;

    public int AirOffsetDays { get; set; }
}

public sealed class OnboardingApplyRequestDto
{
    public UserPreferences? Preferences { get; set; }

    public List<OnboardingShowSelectionDto> Shows { get; set; } = new();

    public List<Guid>? SkippedSeriesIds { get; set; }

    public List<Guid> WatchlistMovieIds { get; set; } = new();

    public bool MarkSetupCompleted { get; set; } = true;
}

public sealed class AdminTmdbRequestDto
{
    public string ApiKey { get; set; } = string.Empty;
}

public sealed class AdminTmdbResponseDto
{
    public bool Valid { get; set; }

    public bool Saved { get; set; }

    public bool Configured { get; set; }

    public string Message { get; set; } = string.Empty;
}
