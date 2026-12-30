using System.Text.Json.Serialization;
using Jellyfin.Plugin.OnAir.Scheduling;

namespace Jellyfin.Plugin.OnAir.Models;

[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum ShowMode
{
    Library,
    Airing
}

[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum ShowStatus
{
    Active,
    Waiting
}

[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum TitleDisplayMode
{
    Localized,
    Original
}

[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum HomeSectionPosition
{
    AfterMyMedia,
    Top,
    AfterContinueWatching
}

[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum MovieEveningBehavior
{
    PauseEveningTv,
    Coexist
}

/// <summary>
/// Root per-user watch plan persisted as JSON.
/// </summary>
public sealed class WatchPlanData
{
    public int SchemaVersion { get; set; } = 1;

    public List<TrackedShow> Shows { get; set; } = new();

    /// <summary>
    /// Series IDs dismissed from the Unassigned Watching list (or skipped during the Setup Wizard)
    /// so they stay hidden until explicitly restored, tracked, or reset.
    /// </summary>
    public List<Guid> DismissedUnassignedSeriesIds { get; set; } = new();

    /// <summary>
    /// Persistent dismissal map for Home screen "New season available" announcements.
    /// Maps seriesId -> dismissed episode code (e.g. "S03E01" or "*" when no code was available)
    /// so dismissing survives app reloads/restarts and syncs across devices, while still alerting
    /// if a newer season/episode drops later.
    /// </summary>
    public Dictionary<Guid, string> DismissedWaitingAlerts { get; set; } = new();

    public List<WatchlistMovie> MovieWatchlist { get; set; } = new();

    public List<ScheduledMovie> ScheduledMovies { get; set; } = new();

    public UserPreferences Preferences { get; set; } = new();

    public void DismissWaitingAlert(Guid seriesId, string? episodeCode)
    {
        if (seriesId == Guid.Empty)
        {
            return;
        }

        DismissedWaitingAlerts ??= new Dictionary<Guid, string>();
        DismissedWaitingAlerts[seriesId] = string.IsNullOrWhiteSpace(episodeCode)
            ? "*"
            : episodeCode.Trim();
    }

    public void ClearDismissedWaitingAlert(Guid seriesId)
    {
        if (seriesId == Guid.Empty || DismissedWaitingAlerts is null)
        {
            return;
        }

        DismissedWaitingAlerts.Remove(seriesId);
    }

    public void ClearAllDismissedWaitingAlerts()
    {
        DismissedWaitingAlerts ??= new Dictionary<Guid, string>();
        DismissedWaitingAlerts.Clear();
    }

    public bool IsWaitingAlertDismissed(Guid seriesId, string? episodeCode)
    {
        if (seriesId == Guid.Empty || DismissedWaitingAlerts is null)
        {
            return false;
        }

        if (!DismissedWaitingAlerts.TryGetValue(seriesId, out var dismissedCode) || string.IsNullOrWhiteSpace(dismissedCode))
        {
            return false;
        }

        if (string.Equals(dismissedCode, "*", StringComparison.Ordinal))
        {
            return true;
        }

        if (string.IsNullOrWhiteSpace(episodeCode))
        {
            return true;
        }

        return string.Equals(dismissedCode.Trim(), episodeCode.Trim(), StringComparison.OrdinalIgnoreCase);
    }

    public void NormalizeDismissedWaitingAlerts()
    {
        DismissedWaitingAlerts ??= new Dictionary<Guid, string>();
        var cleaned = new Dictionary<Guid, string>();
        foreach (var kvp in DismissedWaitingAlerts)
        {
            if (kvp.Key == Guid.Empty)
            {
                continue;
            }

            cleaned[kvp.Key] = string.IsNullOrWhiteSpace(kvp.Value) ? "*" : kvp.Value.Trim();
        }

        DismissedWaitingAlerts = cleaned;
    }

    public void DismissUnassignedSeries(Guid seriesId)
    {
        if (seriesId == Guid.Empty)
        {
            return;
        }

        DismissedUnassignedSeriesIds ??= new List<Guid>();
        if (!DismissedUnassignedSeriesIds.Contains(seriesId))
        {
            DismissedUnassignedSeriesIds.Add(seriesId);
        }
    }

    public void RestoreUnassignedSeries(Guid seriesId)
    {
        if (seriesId == Guid.Empty || DismissedUnassignedSeriesIds is null)
        {
            return;
        }

        DismissedUnassignedSeriesIds.RemoveAll(id => id == seriesId);
    }

    public void ClearDismissedUnassignedSeries()
    {
        DismissedUnassignedSeriesIds ??= new List<Guid>();
        DismissedUnassignedSeriesIds.Clear();
    }

    public void NormalizeDismissedUnassigned()
    {
        DismissedUnassignedSeriesIds ??= new List<Guid>();
        DismissedUnassignedSeriesIds = DismissedUnassignedSeriesIds
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();
    }

    /// <summary>
    /// Deduplicates ScheduledMovies by MovieId so a movie can only be scheduled once at a time
    /// (heals legacy multi-day duplicates by keeping the most recently added entry, breaking ties by earliest date).
    /// </summary>
    public void NormalizeScheduledMovies()
    {
        ScheduledMovies ??= new List<ScheduledMovie>();
        if (ScheduledMovies.Count == 0)
        {
            return;
        }

        ScheduledMovies = ScheduledMovies
            .Where(m => m is not null && m.MovieId != Guid.Empty)
            .GroupBy(m => m.MovieId)
            .Select(g => g
                .OrderByDescending(m => m.AddedAtUtc)
                .ThenBy(m => m.Date)
                .First())
            .OrderBy(m => m.Date)
            .ThenBy(m => m.AddedAtUtc)
            .ToList();
    }
}

/// <summary>
/// A tracked TV series in the user's watch planner.
/// </summary>
public sealed class TrackedShow
{
    public Guid SeriesId { get; set; }

    public ShowMode Mode { get; set; } = ShowMode.Library;

    public ShowStatus Status { get; set; } = ShowStatus.Active;

    /// <summary>
    /// ISO weekdays (1=Mon..7=Sun).
    /// In Library mode: the scheduled days.
    /// In Airing mode: empty = Immediate (airDate + offset), non-empty = constrained to preferred weekdays.
    /// </summary>
    public List<int> Weekdays { get; set; } = new();

    /// <summary>
    /// Per-weekday parts of day (1..7 -> list of Morning/Afternoon/Evening).
    /// </summary>
    public Dictionary<int, List<DayPart>> WeekdayTimeSlots { get; set; } = new();

    /// <summary>
    /// Fallback part of day when a weekday has no explicit slot list, or in Airing Immediate mode.
    /// </summary>
    public DayPart PreferredTimeOfDay { get; set; } = DayPart.Evening;

    /// <summary>
    /// Airing mode lag offset in days (0..3).
    /// </summary>
    public int AirOffsetDays { get; set; }

    /// <summary>
    /// Optional user override for episode runtime in minutes.
    /// </summary>
    public int? RuntimeOverrideMinutes { get; set; }

    public DateTime AddedAtUtc { get; set; } = DateTime.UtcNow;

    public DateTime? WaitingSinceUtc { get; set; }

    /// <summary>
    /// Optional friendly note explaining why the show is waiting (e.g. "Finished Season 2").
    /// </summary>
    public string? WaitingReason { get; set; }

    /// <summary>
    /// If the user explicitly restored this show from Waiting while caught up, suppresses
    /// automatic re-parking until they watch at least one additional episode.
    /// </summary>
    public int? AutoWaitingSuppressedAtPlayedCount { get; set; }

    /// <summary>
    /// True when this show lives outside the user's Jellyfin library (e.g., iVysílání, BBC iPlayer, Netflix).
    /// </summary>
    public bool IsExternal { get; set; }

    /// <summary>
    /// Display title for external shows (not backed by a Jellyfin Series item).
    /// </summary>
    public string? ExternalTitle { get; set; }

    /// <summary>
    /// Streaming/broadcast service name for external shows (e.g., "iVysílání", "BBC iPlayer").
    /// </summary>
    public string? ExternalService { get; set; }

    /// <summary>
    /// Optional watch URL opened when the user clicks Play on an external show.
    /// </summary>
    public string? ExternalUrl { get; set; }

    /// <summary>
    /// Optional poster image URL (e.g., TMDB w342 URL) for external shows.
    /// </summary>
    public string? ExternalPosterUrl { get; set; }

    /// <summary>
    /// Optional TMDB TV series ID for external shows (enables automatic Airing dates &amp; Waiting shelf alerts).
    /// </summary>
    public string? ExternalTmdbId { get; set; }

    /// <summary>
    /// User-tracked current season number for external shows (default 1).
    /// </summary>
    public int ExternalCurrentSeason { get; set; } = 1;

    /// <summary>
    /// User-tracked next unwatched episode number for external shows (default 1).
    /// </summary>
    public int ExternalCurrentEpisode { get; set; } = 1;

    /// <summary>
    /// Local ISO date (yyyy-MM-dd) when this external show was last marked watched.
    /// </summary>
    public string? ExternalLastWatchedDate { get; set; }

    /// <summary>
    /// Optional series status ("Continuing" or "Ended") for external shows.
    /// </summary>
    public string? ExternalStatus { get; set; }

    /// <summary>
    /// Optional manual next-available episode date (yyyy-MM-dd) for external shows on hiatus/break.
    /// While this date is in the future, the show is held as hiatus until that date arrives.
    /// </summary>
    public string? ExternalNextAirDate { get; set; }

    /// <summary>
    /// Returns normalized, deduplicated, sorted slots for a given ISO weekday.
    /// </summary>
    public IReadOnlyList<DayPart> GetSlotsForWeekday(IsoWeekday weekday)
    {
        var key = (int)weekday;
        if (WeekdayTimeSlots.TryGetValue(key, out var slots) && slots.Count > 0)
        {
            return slots.Distinct().OrderBy(s => (int)s).ToList();
        }

        return [PreferredTimeOfDay];
    }

    /// <summary>
    /// Returns all normalized ISO weekdays configured on this show.
    /// </summary>
    public IReadOnlyList<IsoWeekday> GetNormalizedWeekdays()
    {
        var set = new SortedSet<int>();
        foreach (var d in Weekdays)
        {
            if (TimeSlotHelpers.IsValidIsoWeekday(d))
            {
                set.Add(d);
            }
        }

        foreach (var kvp in WeekdayTimeSlots)
        {
            if (TimeSlotHelpers.IsValidIsoWeekday(kvp.Key) && kvp.Value.Count > 0)
            {
                set.Add(kvp.Key);
            }
        }

        return set.Select(d => (IsoWeekday)d).ToList();
    }

    /// <summary>
    /// Sanitizes weekdays, weekdayTimeSlots, and airOffsetDays in place.
    /// </summary>
    public void Normalize()
    {
        AirOffsetDays = Math.Clamp(AirOffsetDays, 0, 3);
        if (RuntimeOverrideMinutes is <= 0)
        {
            RuntimeOverrideMinutes = null;
        }

        var cleanedSlots = new Dictionary<int, List<DayPart>>();
        foreach (var kvp in WeekdayTimeSlots)
        {
            if (!TimeSlotHelpers.IsValidIsoWeekday(kvp.Key) || kvp.Value is null || kvp.Value.Count == 0)
            {
                continue;
            }

            cleanedSlots[kvp.Key] = kvp.Value.Distinct().OrderBy(s => (int)s).ToList();
        }

        var mergedDays = new SortedSet<int>(
            Weekdays.Where(TimeSlotHelpers.IsValidIsoWeekday));
        foreach (var day in cleanedSlots.Keys)
        {
            mergedDays.Add(day);
        }

        // For any weekday without explicit slots, seed with PreferredTimeOfDay so UI & backend stay consistent.
        foreach (var day in mergedDays)
        {
            if (!cleanedSlots.ContainsKey(day))
            {
                cleanedSlots[day] = [PreferredTimeOfDay];
            }
        }

        Weekdays = mergedDays.ToList();
        WeekdayTimeSlots = cleanedSlots;
    }
}

public sealed class WatchlistMovie
{
    public Guid MovieId { get; set; }

    public DateTime AddedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class ScheduledMovie
{
    public Guid MovieId { get; set; }

    public DateOnly Date { get; set; }

    /// <summary>
    /// Optional per-movie override for evening TV behavior on this date.
    /// null inherits UserPreferences.MovieEveningBehavior; true pauses evening Library TV; false coexists.
    /// </summary>
    public bool? PauseEveningTvOverride { get; set; }

    public DateTime AddedAtUtc { get; set; } = DateTime.UtcNow;
}

public sealed class UserPreferences
{
    public SlotBudgetPreferences SlotBudgets { get; set; } = new();

    public DailyBudgetPreferences DailyBudgets { get; set; } = new();

    public TimeWindowPreferences TimeWindows { get; set; } = new();

    public TitleDisplayMode TitleDisplay { get; set; } = TitleDisplayMode.Localized;

    public bool HideHiatus { get; set; }

    public HomeSectionPosition HomePosition { get; set; } = HomeSectionPosition.AfterMyMedia;

    public bool HideHomeWhenBothDaysEmpty { get; set; }

    public MovieEveningBehavior MovieEveningBehavior { get; set; } = MovieEveningBehavior.PauseEveningTv;

    public DayPart DefaultMovieDayPart { get; set; } = DayPart.Evening;

    /// <summary>
    /// Preferred audio track language ("original" = prefer original/default track, or ISO-639 code like "eng", "ces").
    /// </summary>
    public string PreferredAudioLanguage { get; set; } = "original";

    /// <summary>
    /// Preferred subtitle track language ("off" = no automatic subtitles, or ISO-639 code like "eng", "ces").
    /// </summary>
    public string PreferredSubtitleLanguage { get; set; } = "off";

    /// <summary>
    /// User-saved custom external streaming/broadcast platforms (e.g., "Oneplay", "Prima+", "Arte").
    /// Automatically populated whenever a user adds an external show with a new platform name.
    /// </summary>
    public List<string> CustomExternalServices { get; set; } = new();

    public int DefaultAirOffsetDays { get; set; }

    public bool SetupCompleted { get; set; }

    public bool SetupDismissed { get; set; }

    /// <summary>
    /// Jellyfin media library (CollectionFolder) IDs permanently excluded from Browse Library (TV Shows &amp; Movies).
    /// </summary>
    public List<Guid> ExcludedBrowseLibraryIds { get; set; } = new();

    public void Normalize()
    {
        SlotBudgets ??= new SlotBudgetPreferences();
        DailyBudgets ??= new DailyBudgetPreferences();
        TimeWindows ??= new TimeWindowPreferences();
        ExcludedBrowseLibraryIds = (ExcludedBrowseLibraryIds ?? new List<Guid>())
            .Where(id => id != Guid.Empty)
            .Distinct()
            .ToList();

        SlotBudgets.Morning = Math.Clamp(SlotBudgets.Morning, 10, 480);
        SlotBudgets.Afternoon = Math.Clamp(SlotBudgets.Afternoon, 10, 480);
        SlotBudgets.Evening = Math.Clamp(SlotBudgets.Evening, 10, 480);

        DailyBudgets.Normalize();
        DefaultAirOffsetDays = Math.Clamp(DefaultAirOffsetDays, 0, 3);
        PreferredAudioLanguage = string.IsNullOrWhiteSpace(PreferredAudioLanguage)
            ? "original"
            : PreferredAudioLanguage.Trim().ToLowerInvariant();
        PreferredSubtitleLanguage = string.IsNullOrWhiteSpace(PreferredSubtitleLanguage)
            ? "off"
            : PreferredSubtitleLanguage.Trim().ToLowerInvariant();

        TimeWindows.MorningStartHour = Math.Clamp(TimeWindows.MorningStartHour, 0, 23);
        TimeWindows.AfternoonStartHour = Math.Clamp(TimeWindows.AfternoonStartHour, 0, 23);
        TimeWindows.EveningStartHour = Math.Clamp(TimeWindows.EveningStartHour, 0, 23);

        // Enforce strictly monotonic windows if misconfigured.
        if (TimeWindows.AfternoonStartHour <= TimeWindows.MorningStartHour)
        {
            TimeWindows.AfternoonStartHour = Math.Min(22, TimeWindows.MorningStartHour + 1);
        }

        if (TimeWindows.EveningStartHour <= TimeWindows.AfternoonStartHour)
        {
            TimeWindows.EveningStartHour = Math.Min(23, TimeWindows.AfternoonStartHour + 1);
        }
    }
}

public sealed class SlotBudgetPreferences
{
    public int Morning { get; set; } = 45;

    public int Afternoon { get; set; } = 60;

    public int Evening { get; set; } = 90;
}

/// <summary>
/// General daily runtime limit (minutes, 0 = unlimited) with optional per-weekday overrides (ISO 1=Mon..7=Sun).
/// </summary>
public sealed class DailyBudgetPreferences
{
    public int DefaultMinutes { get; set; } = 120;

    public Dictionary<int, int> PerDayOverrides { get; set; } = new();

    public int GetLimitForWeekday(IsoWeekday weekday)
    {
        if (PerDayOverrides is not null &&
            PerDayOverrides.TryGetValue((int)weekday, out var overrideMinutes) &&
            overrideMinutes > 0)
        {
            return overrideMinutes;
        }

        return Math.Max(0, DefaultMinutes);
    }

    public void Normalize()
    {
        DefaultMinutes = DefaultMinutes <= 0 ? 0 : Math.Clamp(DefaultMinutes, 15, 720);
        PerDayOverrides ??= new Dictionary<int, int>();

        var cleaned = new Dictionary<int, int>();
        foreach (var kvp in PerDayOverrides)
        {
            if (TimeSlotHelpers.IsValidIsoWeekday(kvp.Key) && kvp.Value > 0)
            {
                cleaned[kvp.Key] = Math.Clamp(kvp.Value, 15, 720);
            }
        }

        PerDayOverrides = cleaned;
    }
}

public sealed class TimeWindowPreferences
{
    public int MorningStartHour { get; set; } = 8;

    public int AfternoonStartHour { get; set; } = 14;

    public int EveningStartHour { get; set; } = 20;
}
