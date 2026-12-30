using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Pure resolver for the "Waiting for Next Season" shelf.
/// Detects newly available episodes from Jellyfin and/or TMDB and bubbles them to the top.
/// </summary>
public static class WaitingShelfResolver
{
    public static List<TrackedShowViewDto> Resolve(
        WatchPlanData plan,
        IReadOnlyDictionary<Guid, SeriesSnapshot> seriesById,
        IReadOnlyDictionary<string, TmdbShowInfo> tmdbById,
        DateOnly localToday)
    {
        var prefs = plan.Preferences ?? new UserPreferences();
        var waitingResults = new List<TrackedShowViewDto>();

        foreach (var show in plan.Shows.Where(s => s.Status == ShowStatus.Waiting))
        {
            if (!seriesById.TryGetValue(show.SeriesId, out var series))
            {
                continue;
            }

            TmdbShowInfo? tmdbInfo = null;
            if (!string.IsNullOrWhiteSpace(series.TmdbId))
            {
                tmdbById.TryGetValue(series.TmdbId, out tmdbInfo);
            }

            var regularEpisodes = series.Episodes
                .Where(e => e.SeasonNumber > 0 && e.EpisodeNumber > 0)
                .OrderBy(e => e.SeasonNumber)
                .ThenBy(e => e.EpisodeNumber)
                .ToList();

            var highestWatched = series.IsExternal
                ? (Math.Max(1, show.ExternalCurrentSeason), Math.Max(0, show.ExternalCurrentEpisode - 1))
                : regularEpisodes
                    .Where(e => e.IsPlayed)
                    .Select(e => (e.SeasonNumber, e.EpisodeNumber))
                    .DefaultIfEmpty((0, 0))
                    .Max();

            // 1. Check Jellyfin library for a newly available unwatched episode (skipped for external shows).
            var newJellyfinEp = series.IsExternal
                ? null
                : regularEpisodes
                    .Where(e => !e.IsPlayed && !e.IsMissing)
                    .FirstOrDefault(e =>
                    {
                        var isAfterWatched = CompareSeasonEpisode((e.SeasonNumber, e.EpisodeNumber), highestWatched) > 0;
                        var hasAiredOrUnknown = !e.PremiereDate.HasValue || e.PremiereDate.Value <= localToday;
                        var addedSinceWaiting = show.WaitingSinceUtc.HasValue &&
                                                e.DateCreatedUtc.HasValue &&
                                                e.DateCreatedUtc.Value > show.WaitingSinceUtc.Value;

                        return (isAfterWatched && hasAiredOrUnknown) || addedSinceWaiting;
                    });

            var hasNewSeason = newJellyfinEp is not null;
            string? newEpisodeCode = newJellyfinEp is not null
                ? TimeSlotHelpers.FormatEpisodeCode(newJellyfinEp.SeasonNumber, newJellyfinEp.EpisodeNumber)
                : null;

            // 2. Check optional TMDB for an aired episode newer than highest watched.
            if (!hasNewSeason && tmdbInfo is not null)
            {
                var tmdbCandidates = new List<TmdbEpisodeInfo>();
                tmdbCandidates.AddRange(tmdbInfo.RecentAndUpcomingEpisodes);
                if (tmdbInfo.LastEpisodeToAir is not null)
                {
                    tmdbCandidates.Add(tmdbInfo.LastEpisodeToAir);
                }

                if (tmdbInfo.NextEpisodeToAir is not null)
                {
                    tmdbCandidates.Add(tmdbInfo.NextEpisodeToAir);
                }

                var newTmdbEp = tmdbCandidates
                    .Where(e => e.SeasonNumber > 0 && e.EpisodeNumber > 0 && e.AirDate <= localToday)
                    .OrderBy(e => e.SeasonNumber)
                    .ThenBy(e => e.EpisodeNumber)
                    .FirstOrDefault(e => CompareSeasonEpisode((e.SeasonNumber, e.EpisodeNumber), highestWatched) > 0);

                if (newTmdbEp is not null)
                {
                    hasNewSeason = true;
                    newEpisodeCode = TimeSlotHelpers.FormatEpisodeCode(newTmdbEp.SeasonNumber, newTmdbEp.EpisodeNumber);
                }
            }

            // 3. Find earliest future air date for "Returns ..." hint.
            DateOnly? nextAirDate = null;
            string? nextEpisodeCode = null;

            var futureJellyfin = regularEpisodes
                .Where(e => e.PremiereDate.HasValue && e.PremiereDate.Value > localToday)
                .OrderBy(e => e.PremiereDate!.Value)
                .ThenBy(e => e.SeasonNumber)
                .ThenBy(e => e.EpisodeNumber)
                .FirstOrDefault();

            if (futureJellyfin is not null)
            {
                nextAirDate = futureJellyfin.PremiereDate;
                nextEpisodeCode = TimeSlotHelpers.FormatEpisodeCode(futureJellyfin.SeasonNumber, futureJellyfin.EpisodeNumber);
            }

            if (tmdbInfo?.NextEpisodeToAir is { } tmdbNext && tmdbNext.AirDate > localToday)
            {
                if (!nextAirDate.HasValue || tmdbNext.AirDate < nextAirDate.Value)
                {
                    nextAirDate = tmdbNext.AirDate;
                    nextEpisodeCode = TimeSlotHelpers.FormatEpisodeCode(tmdbNext.SeasonNumber, tmdbNext.EpisodeNumber);
                }
            }

            var displayTitle = series.GetDisplayTitle(prefs.TitleDisplay);
            var effectiveRuntime = show.RuntimeOverrideMinutes is > 0
                ? show.RuntimeOverrideMinutes.Value
                : series.DefaultEpisodeRuntimeMinutes;

            waitingResults.Add(new TrackedShowViewDto
            {
                SeriesId = show.SeriesId,
                Title = displayTitle,
                Name = series.Name,
                OriginalTitle = series.OriginalTitle,
                ProductionYear = series.ProductionYear,
                ImageTag = series.PrimaryImageTag,
                Mode = show.Mode,
                Status = show.Status,
                Weekdays = show.GetNormalizedWeekdays().Select(d => (int)d).ToList(),
                WeekdayTimeSlots = show.WeekdayTimeSlots.ToDictionary(k => k.Key, v => v.Value.ToList()),
                PreferredTimeOfDay = show.PreferredTimeOfDay,
                AirOffsetDays = Math.Clamp(show.AirOffsetDays, 0, 3),
                DefaultRuntimeMinutes = series.DefaultEpisodeRuntimeMinutes,
                RuntimeOverrideMinutes = show.RuntimeOverrideMinutes,
                EffectiveRuntimeMinutes = effectiveRuntime,
                IsEnded = SeriesStatusHelper.IsEnded(series.SeriesStatus, tmdbInfo?.Status),
                SeriesStatus = series.SeriesStatus,
                IsHiatus = false,
                NextAirDate = nextAirDate?.ToString("yyyy-MM-dd"),
                NextEpisodeCode = nextEpisodeCode,
                HasNewSeasonAvailable = hasNewSeason,
                NewEpisodeCode = newEpisodeCode,
                WaitingReason = show.WaitingReason,
                AddedAtUtc = show.AddedAtUtc,
                WaitingSinceUtc = show.WaitingSinceUtc,
                IsExternal = series.IsExternal,
                ExternalService = series.ExternalService,
                ExternalUrl = series.ExternalUrl,
                ExternalPosterUrl = series.ExternalPosterUrl,
                ExternalTmdbId = show.ExternalTmdbId,
                ExternalCurrentSeason = Math.Max(1, show.ExternalCurrentSeason),
                ExternalCurrentEpisode = Math.Max(1, show.ExternalCurrentEpisode)
            });
        }

        // Bubble new-season-available shows to top, then earliest returning date, then alphabetical.
        waitingResults.Sort((a, b) =>
        {
            var newCmp = b.HasNewSeasonAvailable.CompareTo(a.HasNewSeasonAvailable);
            if (newCmp != 0) return newCmp;

            var hasDateA = !string.IsNullOrEmpty(a.NextAirDate);
            var hasDateB = !string.IsNullOrEmpty(b.NextAirDate);
            if (hasDateA != hasDateB) return hasDateB.CompareTo(hasDateA);
            if (hasDateA && hasDateB)
            {
                var dateCmp = StringComparer.Ordinal.Compare(a.NextAirDate, b.NextAirDate);
                if (dateCmp != 0) return dateCmp;
            }

            return StringComparer.OrdinalIgnoreCase.Compare(a.Title, b.Title);
        });

        return waitingResults;
    }

    private static int CompareSeasonEpisode((int Season, int Episode) left, (int Season, int Episode) right)
    {
        var seasonCmp = left.Season.CompareTo(right.Season);
        return seasonCmp != 0 ? seasonCmp : left.Episode.CompareTo(right.Episode);
    }
}
