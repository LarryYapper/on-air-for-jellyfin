using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

public sealed record AutoWaitingDecision(
    bool ShouldMoveToWaiting,
    string? Reason,
    int PlayedRegularEpisodeCount);

/// <summary>
/// Pure evaluator that detects when a user has finished the last episode of the last
/// published season of an active, non-ended TV show and should automatically move it to
/// the "Waiting for Next Season" shelf while preserving its saved schedule.
/// </summary>
public static class AutoWaitingEvaluator
{
    /// <summary>
    /// If another episode of the same season airs within this many days, the show is mid-season
    /// (not finished with its published season) and should remain Active.
    /// </summary>
    private const int MidSeasonLookaheadDays = 35;

    public static AutoWaitingDecision Evaluate(
        TrackedShow show,
        SeriesSnapshot series,
        TmdbShowInfo? tmdbInfo,
        DateOnly localToday)
    {
        var regularPlayable = series.Episodes
            .Where(e => e.SeasonNumber > 0 && e.EpisodeNumber > 0 && !e.IsMissing)
            .OrderBy(e => e.SeasonNumber)
            .ThenBy(e => e.EpisodeNumber)
            .ToList();

        var playedCount = regularPlayable.Count(e => e.IsPlayed);

        if (show.Status != ShowStatus.Active)
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        // Ended / canceled shows are never auto-moved to Waiting for next season.
        if (SeriesStatusHelper.IsEnded(series.SeriesStatus, tmdbInfo?.Status))
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        // Only evaluate shows that actually have published playable episodes in Jellyfin.
        var publishedEpisodes = regularPlayable
            .Where(e => !e.PremiereDate.HasValue || e.PremiereDate.Value <= localToday)
            .ToList();

        if (publishedEpisodes.Count == 0)
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        // User must have watched every published playable episode (and have no unwatched NextUp).
        if (publishedEpisodes.Any(e => !e.IsPlayed))
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        if (series.NextUpEpisode is { IsPlayed: false, IsMissing: false } nextUp &&
            nextUp.SeasonNumber > 0 &&
            (!nextUp.PremiereDate.HasValue || nextUp.PremiereDate.Value <= localToday))
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        // Respect an explicit user restore until they watch at least one additional episode.
        if (show.AutoWaitingSuppressedAtPlayedCount.HasValue &&
            playedCount <= show.AutoWaitingSuppressedAtPlayedCount.Value)
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        var highestWatched = publishedEpisodes
            .Select(e => (e.SeasonNumber, e.EpisodeNumber))
            .Max();
        var highestSeason = highestWatched.SeasonNumber;

        // Check if Jellyfin knows about an upcoming episode in the SAME season within 35 days (mid-season).
        var midSeasonCutoff = localToday.AddDays(MidSeasonLookaheadDays);
        var hasUpcomingSameSeasonInJellyfin = series.Episodes.Any(e =>
            e.SeasonNumber == highestSeason &&
            e.EpisodeNumber > highestWatched.EpisodeNumber &&
            e.PremiereDate.HasValue &&
            e.PremiereDate.Value > localToday &&
            e.PremiereDate.Value <= midSeasonCutoff);

        if (hasUpcomingSameSeasonInJellyfin)
        {
            return new AutoWaitingDecision(false, null, playedCount);
        }

        // Check TMDB metadata if available:
        // 1) If a newer episode has ALREADY aired (<= localToday), the user hasn't finished the last published season yet.
        // 2) If a newer episode in the SAME season airs within 35 days, the show is still mid-season.
        if (tmdbInfo is not null)
        {
            var tmdbCandidates = EnumerateTmdbEpisodes(tmdbInfo).ToList();

            var hasUnwatchedAlreadyAiredOnTmdb = tmdbCandidates.Any(e =>
                e.SeasonNumber > 0 &&
                e.EpisodeNumber > 0 &&
                e.AirDate <= localToday &&
                CompareSeasonEpisode((e.SeasonNumber, e.EpisodeNumber), highestWatched) > 0);

            if (hasUnwatchedAlreadyAiredOnTmdb)
            {
                return new AutoWaitingDecision(false, null, playedCount);
            }

            var hasUpcomingSameSeasonOnTmdb = tmdbCandidates.Any(e =>
                e.SeasonNumber == highestSeason &&
                e.EpisodeNumber > highestWatched.EpisodeNumber &&
                e.AirDate > localToday &&
                e.AirDate <= midSeasonCutoff);

            if (hasUpcomingSameSeasonOnTmdb)
            {
                return new AutoWaitingDecision(false, null, playedCount);
            }
        }

        var reason = highestSeason > 0
            ? $"Finished Season {highestSeason}"
            : "Caught up on all published episodes";

        return new AutoWaitingDecision(true, reason, playedCount);
    }

    public static int CountPlayedRegularEpisodes(SeriesSnapshot series)
    {
        return series.Episodes.Count(e => e.SeasonNumber > 0 && e.EpisodeNumber > 0 && !e.IsMissing && e.IsPlayed);
    }

    private static IEnumerable<TmdbEpisodeInfo> EnumerateTmdbEpisodes(TmdbShowInfo info)
    {
        foreach (var ep in info.RecentAndUpcomingEpisodes)
        {
            yield return ep;
        }

        if (info.LastEpisodeToAir is not null)
        {
            yield return info.LastEpisodeToAir;
        }

        if (info.NextEpisodeToAir is not null)
        {
            yield return info.NextEpisodeToAir;
        }
    }

    private static int CompareSeasonEpisode((int Season, int Episode) left, (int Season, int Episode) right)
    {
        var seasonCmp = left.Season.CompareTo(right.Season);
        return seasonCmp != 0 ? seasonCmp : left.Episode.CompareTo(right.Episode);
    }
}
