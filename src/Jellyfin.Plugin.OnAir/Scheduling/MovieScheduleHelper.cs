using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Pure scheduling helpers for indefinite movie planning, smart weekday resolution
/// ("Next [Weekday]" and "Closest free [Weekday]"), and TV-evening clash handling.
/// </summary>
public static class MovieScheduleHelper
{
    public const int DefaultMaxFreeSearchWeeks = 520; // 10 years forward cap

    /// <summary>
    /// Resolves "Next [Weekday]": the strictly upcoming date matching <paramref name="targetWeekday"/>
    /// after <paramref name="fromDate"/> (+1..+7 days).
    /// </summary>
    public static DateOnly ResolveNextWeekday(DateOnly fromDate, IsoWeekday targetWeekday)
    {
        var fromIso = (int)TimeSlotHelpers.ToIsoWeekday(fromDate);
        var targetIso = (int)targetWeekday;
        var delta = (targetIso - fromIso + 7) % 7;
        if (delta == 0)
        {
            delta = 7;
        }

        return fromDate.AddDays(delta);
    }

    /// <summary>
    /// Resolves "Closest free [Weekday]": starting from the nearest occurrence of
    /// <paramref name="targetWeekday"/> on or after <paramref name="fromDate"/> (+0..+6 days),
    /// scans forward week-by-week until finding a date with no movie in <paramref name="occupiedMovieDates"/>.
    /// </summary>
    public static DateOnly ResolveClosestFreeWeekday(
        DateOnly fromDate,
        IsoWeekday targetWeekday,
        IReadOnlySet<DateOnly> occupiedMovieDates,
        int maxWeeksAhead = DefaultMaxFreeSearchWeeks)
    {
        var fromIso = (int)TimeSlotHelpers.ToIsoWeekday(fromDate);
        var targetIso = (int)targetWeekday;
        var delta = (targetIso - fromIso + 7) % 7;
        var candidate = fromDate.AddDays(delta);

        var limit = Math.Max(1, maxWeeksAhead);
        for (var week = 0; week < limit; week++)
        {
            if (!occupiedMovieDates.Contains(candidate))
            {
                return candidate;
            }

            candidate = candidate.AddDays(7);
        }

        return candidate;
    }

    /// <summary>
    /// Resolves whether a specific scheduled movie pauses evening Library TV on its date,
    /// applying its per-movie override when present or falling back to the user's global preference.
    /// </summary>
    public static bool ResolveEffectivePauseEveningTv(ScheduledMovie scheduledMovie, UserPreferences? preferences)
    {
        if (scheduledMovie.PauseEveningTvOverride.HasValue)
        {
            return scheduledMovie.PauseEveningTvOverride.Value;
        }

        var defaultBehavior = preferences?.MovieEveningBehavior ?? MovieEveningBehavior.PauseEveningTv;
        return defaultBehavior == MovieEveningBehavior.PauseEveningTv;
    }

    /// <summary>
    /// Returns true if any movie scheduled on <paramref name="targetDate"/> pauses evening Library TV.
    /// </summary>
    public static bool ShouldPauseEveningLibraryTv(WatchPlanData plan, DateOnly targetDate)
    {
        if (plan.ScheduledMovies is null || plan.ScheduledMovies.Count == 0)
        {
            return false;
        }

        return plan.ScheduledMovies.Any(m =>
            m.Date == targetDate &&
            ResolveEffectivePauseEveningTv(m, plan.Preferences));
    }

    /// <summary>
    /// Computes the recurring Evening TV load for each ISO weekday (1=Mon..7=Sun)
    /// so the Movie Picker can display TV-clash hints for any date or weekday.
    /// </summary>
    public static List<WeekdayTvEveningLoadDto> ComputeWeekdayEveningTvLoads(
        WatchPlanData plan,
        IReadOnlyDictionary<Guid, SeriesSnapshot> seriesById)
    {
        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;
        var movieSlot = plan.Preferences?.DefaultMovieDayPart ?? DayPart.Evening;
        var map = TimeSlotHelpers.AllWeekdays.ToDictionary(
            d => d,
            d => new WeekdayTvEveningLoadDto { Weekday = (int)d });

        foreach (var show in plan.Shows.Where(s => s.Status == ShowStatus.Active))
        {
            if (!seriesById.TryGetValue(show.SeriesId, out var series))
            {
                continue;
            }

            var displayTitle = series.GetDisplayTitle(titleMode);
            var runtime = show.RuntimeOverrideMinutes is > 0
                ? show.RuntimeOverrideMinutes.Value
                : series.DefaultEpisodeRuntimeMinutes;

            var normalizedDays = show.GetNormalizedWeekdays();
            foreach (var day in normalizedDays)
            {
                var slots = show.GetSlotsForWeekday(day);
                if (!slots.Contains(movieSlot))
                {
                    continue;
                }

                var load = map[day];
                if (show.Mode == ShowMode.Library)
                {
                    load.LibraryShowCount++;
                }
                else
                {
                    load.AiringShowCount++;
                }

                load.TotalRuntimeMinutes += runtime;
                load.ShowTitles.Add(displayTitle);
            }
        }

        foreach (var load in map.Values)
        {
            load.ShowTitles.Sort(StringComparer.OrdinalIgnoreCase);
        }

        return TimeSlotHelpers.AllWeekdays.Select(d => map[d]).ToList();
    }
}
