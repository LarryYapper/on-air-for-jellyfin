using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Pure, unit-testable classification of auto-discovered Jellyfin shows
/// (Continue Watching, Next Up, and Caught-Up Returning series) for the Setup Wizard.
/// </summary>
public static class OnboardingHelper
{
    private const int RecentAirLookbackDays = 21;
    private const int UpcomingAirLookaheadDays = 28;

    public static OnboardingShowCandidateDto ClassifyShowCandidate(
        SeriesSnapshot series,
        TmdbShowInfo? tmdb,
        string source,
        int? resumePercent,
        bool alreadyTracked,
        TitleDisplayMode titleMode,
        DateOnly localToday)
    {
        var playable = series.Episodes
            .Where(e => e.SeasonNumber > 0 && !e.IsMissing)
            .OrderBy(e => e.SeasonNumber)
            .ThenBy(e => e.EpisodeNumber)
            .ToList();

        var nextEp = series.NextUpEpisode is { IsPlayed: false, IsMissing: false }
            ? series.NextUpEpisode
            : playable.FirstOrDefault(e => !e.IsPlayed);

        var isContinuing =
            string.Equals(series.SeriesStatus, "Continuing", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(tmdb?.Status, "Returning Series", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(tmdb?.Status, "In Production", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(tmdb?.Status, "Pilot", StringComparison.OrdinalIgnoreCase);

        // Gather known air dates from TMDB and Jellyfin episode premieres.
        var recentCutoff = localToday.AddDays(-RecentAirLookbackDays);
        var upcomingCutoff = localToday.AddDays(UpcomingAirLookaheadDays);

        DateOnly? activeAnchorAirDate = null;
        DateOnly? earliestUpcomingAirDate = null;

        void ConsiderAirDate(DateOnly? d)
        {
            if (!d.HasValue)
            {
                return;
            }

            var val = d.Value;
            if (val >= localToday && (!earliestUpcomingAirDate.HasValue || val < earliestUpcomingAirDate.Value))
            {
                earliestUpcomingAirDate = val;
            }

            if (val >= recentCutoff && val <= upcomingCutoff)
            {
                // Prefer upcoming or closest recent air date as anchor weekday.
                if (!activeAnchorAirDate.HasValue)
                {
                    activeAnchorAirDate = val;
                }
                else
                {
                    var curDist = Math.Abs(val.DayNumber - localToday.DayNumber);
                    var bestDist = Math.Abs(activeAnchorAirDate.Value.DayNumber - localToday.DayNumber);
                    if (curDist < bestDist || (curDist == bestDist && val >= localToday))
                    {
                        activeAnchorAirDate = val;
                    }
                }
            }
        }

        if (tmdb is not null)
        {
            ConsiderAirDate(tmdb.NextEpisodeToAir?.AirDate);
            ConsiderAirDate(tmdb.LastEpisodeToAir?.AirDate);
            foreach (var ep in tmdb.RecentAndUpcomingEpisodes)
            {
                ConsiderAirDate(ep.AirDate);
            }
        }

        foreach (var ep in series.Episodes)
        {
            if (ep.SeasonNumber > 0)
            {
                ConsiderAirDate(ep.PremiereDate);
            }
        }

        var isAiringNow = activeAnchorAirDate.HasValue && (isContinuing || activeAnchorAirDate.Value >= localToday);
        int? detectedWeekday = activeAnchorAirDate.HasValue
            ? (int)TimeSlotHelpers.ToIsoWeekday(activeAnchorAirDate.Value)
            : null;

        string suggestedAction;
        if (string.Equals(source, "caughtUp", StringComparison.OrdinalIgnoreCase) && nextEp is null)
        {
            // Caught up on every released episode in the library.
            // If an upcoming episode airs within the next 28 days, suggest Airing so they catch it on drop;
            // otherwise suggest Waiting for next season!
            var airsSoon = earliestUpcomingAirDate.HasValue && earliestUpcomingAirDate.Value <= upcomingCutoff;
            suggestedAction = airsSoon ? "airing" : "waiting";
        }
        else if (isAiringNow)
        {
            suggestedAction = "airing";
        }
        else
        {
            suggestedAction = "library";
        }

        return new OnboardingShowCandidateDto
        {
            SeriesId = series.SeriesId,
            Title = series.GetDisplayTitle(titleMode),
            Name = series.Name,
            OriginalTitle = series.OriginalTitle,
            ProductionYear = series.ProductionYear,
            ImageTag = series.PrimaryImageTag,
            DefaultRuntimeMinutes = series.DefaultEpisodeRuntimeMinutes,
            Source = source,
            NextEpisodeCode = nextEp is null
                ? null
                : TimeSlotHelpers.FormatEpisodeCode(nextEp.SeasonNumber, nextEp.EpisodeNumber),
            NextEpisodeName = nextEp?.Name,
            ResumePercent = resumePercent,
            IsContinuing = isContinuing,
            IsAiringNow = isAiringNow,
            DetectedAirWeekday = detectedWeekday,
            NextAirDate = earliestUpcomingAirDate?.ToString("yyyy-MM-dd"),
            SuggestedAction = suggestedAction,
            AlreadyTracked = alreadyTracked
        };
    }
}
