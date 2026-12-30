using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Pure resolver that produces Today's and Tomorrow's ordered Home Screen Watch Plan rows,
/// implementing slot-anchored anti-binge episode progression and evening movie placement.
/// </summary>
public static class DayPlanResolver
{
    public static DayPlanResponseDto Resolve(
        WatchPlanData plan,
        IReadOnlyDictionary<Guid, SeriesSnapshot> seriesById,
        IReadOnlyDictionary<Guid, MovieSnapshot> moviesById,
        IReadOnlyDictionary<string, TmdbShowInfo> tmdbById,
        DateOnly localToday,
        int localHour,
        int tzOffsetMinutes,
        IReadOnlyList<MovieSnapshot>? resumableMovies = null)
    {
        var prefs = plan.Preferences ?? new UserPreferences();
        prefs.Normalize();

        var localTomorrow = localToday.AddDays(1);
        var todayWeekday = TimeSlotHelpers.ToIsoWeekday(localToday);
        var tomorrowWeekday = TimeSlotHelpers.ToIsoWeekday(localTomorrow);

        var pauseTodayEveningLibrary = MovieScheduleHelper.ShouldPauseEveningLibraryTv(plan, localToday);
        var pauseTomorrowEveningLibrary = MovieScheduleHelper.ShouldPauseEveningLibraryTv(plan, localTomorrow);

        var todayItems = new List<DayPlanItemDto>();
        var tomorrowItems = new List<DayPlanItemDto>();

        var activeShows = plan.Shows
            .Where(s => s.Status == ShowStatus.Active)
            .OrderBy(s => seriesById.TryGetValue(s.SeriesId, out var sr) ? sr.GetDisplayTitle(prefs.TitleDisplay) : string.Empty, StringComparer.OrdinalIgnoreCase)
            .ToList();

        foreach (var show in activeShows)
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

            var displayTitle = series.GetDisplayTitle(prefs.TitleDisplay);

            if (show.Mode == ShowMode.Library)
            {
                // External show with a future manual Next Episode Date is on break until that date arrives.
                DateOnly? manualNextAir = show.IsExternal && DateOnly.TryParse(show.ExternalNextAirDate, out var parsedNextAir)
                    ? parsedNextAir
                    : null;

                var hideTodayForBreak = manualNextAir.HasValue && localToday < manualNextAir.Value;
                var hideTomorrowForBreak = manualNextAir.HasValue && localTomorrow < manualNextAir.Value;
                if (hideTodayForBreak && hideTomorrowForBreak)
                {
                    continue;
                }

                var beforeTodayCount = todayItems.Count;
                var beforeTomorrowCount = tomorrowItems.Count;
                ResolveLibraryShowForTodayAndTomorrow(
                    show,
                    series,
                    displayTitle,
                    localToday,
                    todayWeekday,
                    tomorrowWeekday,
                    tzOffsetMinutes,
                    pauseTodayEveningLibrary,
                    pauseTomorrowEveningLibrary,
                    todayItems,
                    tomorrowItems);

                if (hideTodayForBreak && todayItems.Count > beforeTodayCount)
                {
                    todayItems.RemoveRange(beforeTodayCount, todayItems.Count - beforeTodayCount);
                }

                if (hideTomorrowForBreak && tomorrowItems.Count > beforeTomorrowCount)
                {
                    tomorrowItems.RemoveRange(beforeTomorrowCount, tomorrowItems.Count - beforeTomorrowCount);
                }
            }
            else
            {
                var airingEpisodes = AiringScheduleHelper.ResolveAiringEpisodes(show, series, tmdbInfo);

                ResolveAiringShowForDate(
                    show,
                    series,
                    displayTitle,
                    airingEpisodes,
                    localToday,
                    todayItems);

                ResolveAiringShowForDate(
                    show,
                    series,
                    displayTitle,
                    airingEpisodes,
                    localTomorrow,
                    tomorrowItems);
            }
        }

        AppendMoviesForDate(plan, moviesById, resumableMovies, prefs.TitleDisplay, prefs.DefaultMovieDayPart, localToday, todayItems);
        AppendMoviesForDate(plan, moviesById, resumableMovies, prefs.TitleDisplay, prefs.DefaultMovieDayPart, localTomorrow, tomorrowItems);

        SortDayItems(todayItems);
        SortDayItems(tomorrowItems);

        var waitingShows = WaitingShelfResolver.Resolve(plan, seriesById, tmdbById, localToday);
        var readyWaitingShows = waitingShows
            .Where(w => w.HasNewSeasonAvailable && !plan.IsWaitingAlertDismissed(w.SeriesId, w.NewEpisodeCode))
            .Select(WaitingShowViewDto.FromTrackedShow)
            .ToList();
        var activeDayPart = TimeSlotHelpers.GetActiveDayPart(
            localHour,
            prefs.TimeWindows.MorningStartHour,
            prefs.TimeWindows.AfternoonStartHour,
            prefs.TimeWindows.EveningStartHour);

        return new DayPlanResponseDto
        {
            ActiveDayPart = activeDayPart,
            Today = new DayScheduleDto
            {
                Date = localToday.ToString("yyyy-MM-dd"),
                IsoWeekday = (int)todayWeekday,
                Items = todayItems
            },
            Tomorrow = new DayScheduleDto
            {
                Date = localTomorrow.ToString("yyyy-MM-dd"),
                IsoWeekday = (int)tomorrowWeekday,
                Items = tomorrowItems
            },
            Preferences = prefs,
            WaitingNewSeasonCount = readyWaitingShows.Count,
            ReadyWaitingShows = readyWaitingShows,
            HasAnyTrackedContent = plan.Shows.Count > 0 || plan.MovieWatchlist.Count > 0 || plan.ScheduledMovies.Any(m => m.Date >= localToday)
        };
    }

    private static void ResolveLibraryShowForTodayAndTomorrow(
        TrackedShow show,
        SeriesSnapshot series,
        string displayTitle,
        DateOnly localToday,
        IsoWeekday todayWeekday,
        IsoWeekday tomorrowWeekday,
        int tzOffsetMinutes,
        bool pauseTodayEveningLibrary,
        bool pauseTomorrowEveningLibrary,
        List<DayPlanItemDto> todayItems,
        List<DayPlanItemDto> tomorrowItems)
    {
        var normalizedWeekdays = show.GetNormalizedWeekdays();
        IReadOnlyList<DayPart> todaySlots = normalizedWeekdays.Contains(todayWeekday)
            ? show.GetSlotsForWeekday(todayWeekday)
            : Array.Empty<DayPart>();
        IReadOnlyList<DayPart> tomorrowSlots = normalizedWeekdays.Contains(tomorrowWeekday)
            ? show.GetSlotsForWeekday(tomorrowWeekday)
            : Array.Empty<DayPart>();

        // Note: When a movie overrides the slot, TV shows are dimmed in the Weekly Planner
        // but kept in Today/Tomorrow's Home row so the user can still watch them throughout the day.
        _ = pauseTodayEveningLibrary;
        _ = pauseTomorrowEveningLibrary;

        if (todaySlots.Count == 0 && tomorrowSlots.Count == 0)
        {
            return;
        }

        // Regular playable episodes ordered chronologically.
        var playableEpisodes = series.Episodes
            .Where(e => e.SeasonNumber > 0 && !e.IsMissing)
            .OrderBy(e => e.SeasonNumber)
            .ThenBy(e => e.EpisodeNumber)
            .ToList();

        var unwatched = BuildUnwatchedQueue(playableEpisodes, series.NextUpEpisode);

        // Episodes of this series marked watched on the viewer's localToday.
        var watchedToday = playableEpisodes
            .Where(e => e.IsPlayed &&
                        e.LastPlayedDateUtc.HasValue &&
                        TimeSlotHelpers.ToLocalDate(e.LastPlayedDateUtc.Value, tzOffsetMinutes) == localToday)
            .OrderBy(e => e.LastPlayedDateUtc)
            .ThenBy(e => e.SeasonNumber)
            .ThenBy(e => e.EpisodeNumber)
            .ToList();

        // Today: slot-anchored anti-binge assignment.
        var uncompletedTodayCount = 0;
        for (var i = 0; i < todaySlots.Count; i++)
        {
            var slot = todaySlots[i];
            if (i < watchedToday.Count)
            {
                var ep = watchedToday[i];
                todayItems.Add(BuildEpisodeItem(show, series, displayTitle, slot, ep, isCompleted: true));
            }
            else
            {
                var unwatchedIdx = i - watchedToday.Count;
                if (unwatchedIdx < unwatched.Count)
                {
                    var ep = unwatched[unwatchedIdx];
                    todayItems.Add(BuildEpisodeItem(show, series, displayTitle, slot, ep, isCompleted: false));
                    uncompletedTodayCount++;
                }
            }
        }

        // Tomorrow: project forward past today's still-uncompleted slots.
        for (var j = 0; j < tomorrowSlots.Count; j++)
        {
            var slot = tomorrowSlots[j];
            var unwatchedIdx = uncompletedTodayCount + j;
            if (unwatchedIdx < unwatched.Count)
            {
                var ep = unwatched[unwatchedIdx];
                tomorrowItems.Add(BuildEpisodeItem(show, series, displayTitle, slot, ep, isCompleted: false));
            }
        }
    }

    private static List<EpisodeSnapshot> BuildUnwatchedQueue(
        IReadOnlyList<EpisodeSnapshot> orderedPlayableEpisodes,
        EpisodeSnapshot? nextUpSeed)
    {
        var allUnwatched = orderedPlayableEpisodes.Where(e => !e.IsPlayed).ToList();
        if (nextUpSeed is null || nextUpSeed.IsPlayed || nextUpSeed.IsMissing)
        {
            return allUnwatched;
        }

        var seedIndex = allUnwatched.FindIndex(e => e.EpisodeId == nextUpSeed.EpisodeId);
        if (seedIndex >= 0)
        {
            // Keep NextUpSeed first followed by all subsequent unwatched episodes.
            return allUnwatched.Skip(seedIndex).ToList();
        }

        // If NextUpSeed wasn't in the list (e.g. special handling), prepend it safely.
        var result = new List<EpisodeSnapshot>(allUnwatched.Count + 1) { nextUpSeed };
        result.AddRange(allUnwatched.Where(e =>
            e.SeasonNumber > nextUpSeed.SeasonNumber ||
            (e.SeasonNumber == nextUpSeed.SeasonNumber && e.EpisodeNumber > nextUpSeed.EpisodeNumber)));
        return result;
    }

    private static void ResolveAiringShowForDate(
        TrackedShow show,
        SeriesSnapshot series,
        string displayTitle,
        IReadOnlyList<ResolvedAiringEpisode> airingEpisodes,
        DateOnly targetDate,
        List<DayPlanItemDto> output)
    {
        var matching = airingEpisodes
            .Where(e => e.ScheduledDate == targetDate)
            .OrderBy(e => e.SeasonNumber)
            .ThenBy(e => e.EpisodeNumber)
            .ToList();

        if (matching.Count == 0)
        {
            return;
        }

        var slots = matching[0].Slots;
        if (slots.Count >= matching.Count)
        {
            for (var i = 0; i < matching.Count; i++)
            {
                output.Add(BuildAiringEpisodeItem(show, series, displayTitle, slots[i], matching[i]));
            }

            return;
        }

        // Fewer slots than episodes dropping on this date (e.g., 2-episode premiere on 1 Evening slot).
        if (slots.Count == 1)
        {
            var chosen = matching.FirstOrDefault(e => e.LibraryEpisode?.IsPlayed != true) ?? matching[^1];
            output.Add(BuildAiringEpisodeItem(show, series, displayTitle, slots[0], chosen));
            return;
        }

        for (var i = 0; i < slots.Count; i++)
        {
            output.Add(BuildAiringEpisodeItem(show, series, displayTitle, slots[i], matching[i]));
        }
    }

    private static DayPlanItemDto BuildEpisodeItem(
        TrackedShow show,
        SeriesSnapshot series,
        string displayTitle,
        DayPart dayPart,
        EpisodeSnapshot episode,
        bool isCompleted)
    {
        var runtime = show.RuntimeOverrideMinutes is > 0
            ? show.RuntimeOverrideMinutes.Value
            : (episode.RuntimeMinutes is > 0 ? episode.RuntimeMinutes.Value : series.DefaultEpisodeRuntimeMinutes);

        return new DayPlanItemDto
        {
            Kind = DayPlanItemKind.Episode,
            DayPart = dayPart,
            ItemId = episode.EpisodeId,
            SeriesId = series.SeriesId,
            EpisodeId = episode.EpisodeId,
            Title = displayTitle,
            Subtitle = episode.Name,
            EpisodeCode = TimeSlotHelpers.FormatEpisodeCode(episode.SeasonNumber, episode.EpisodeNumber),
            RuntimeMinutes = runtime,
            ImageItemId = series.SeriesId.ToString("N"),
            ImageTag = series.PrimaryImageTag,
            BackdropItemId = series.BackdropImageTag is not null ? series.SeriesId.ToString("N") : null,
            BackdropImageTag = series.BackdropImageTag,
            Overview = episode.Overview,
            PlaybackPositionTicks = isCompleted ? 0 : episode.PlaybackPositionTicks,
            PlaybackProgressPercent = isCompleted ? null : episode.PlaybackProgressPercent,
            ShowMode = show.Mode,
            IsCompleted = isCompleted,
            IsAvailableInLibrary = true,
            IsExternal = series.IsExternal,
            ExternalService = series.ExternalService,
            ExternalUrl = series.ExternalUrl,
            ExternalPosterUrl = series.ExternalPosterUrl
        };
    }

    private static DayPlanItemDto BuildAiringEpisodeItem(
        TrackedShow show,
        SeriesSnapshot series,
        string displayTitle,
        DayPart dayPart,
        ResolvedAiringEpisode airingEp)
    {
        var libEp = airingEp.LibraryEpisode is { IsMissing: false } availableEp ? availableEp : null;
        var runtime = show.RuntimeOverrideMinutes is > 0
            ? show.RuntimeOverrideMinutes.Value
            : (airingEp.RuntimeMinutes is > 0 ? airingEp.RuntimeMinutes.Value : series.DefaultEpisodeRuntimeMinutes);
        var isCompleted = series.IsExternal
            ? string.Equals(show.ExternalLastWatchedDate, airingEp.ScheduledDate.ToString("yyyy-MM-dd"), StringComparison.Ordinal)
            : libEp?.IsPlayed == true;

        return new DayPlanItemDto
        {
            Kind = DayPlanItemKind.Episode,
            DayPart = dayPart,
            ItemId = libEp?.EpisodeId ?? series.SeriesId,
            SeriesId = series.SeriesId,
            EpisodeId = libEp?.EpisodeId,
            Title = displayTitle,
            Subtitle = series.IsExternal ? (series.ExternalService ?? airingEp.Title) : (libEp?.Name ?? airingEp.Title),
            EpisodeCode = TimeSlotHelpers.FormatEpisodeCode(airingEp.SeasonNumber, airingEp.EpisodeNumber),
            RuntimeMinutes = runtime,
            ImageItemId = series.SeriesId.ToString("N"),
            ImageTag = series.PrimaryImageTag,
            BackdropItemId = series.BackdropImageTag is not null ? series.SeriesId.ToString("N") : null,
            BackdropImageTag = series.BackdropImageTag,
            Overview = libEp?.Overview,
            PlaybackPositionTicks = isCompleted ? 0 : (libEp?.PlaybackPositionTicks ?? 0),
            PlaybackProgressPercent = isCompleted ? null : libEp?.PlaybackProgressPercent,
            ShowMode = ShowMode.Airing,
            IsCompleted = isCompleted,
            IsAvailableInLibrary = series.IsExternal || libEp is not null,
            AirDateLabel = airingEp.AirDate.ToString("yyyy-MM-dd"),
            IsExternal = series.IsExternal,
            ExternalService = series.ExternalService,
            ExternalUrl = series.ExternalUrl,
            ExternalPosterUrl = series.ExternalPosterUrl
        };
    }

    private static void AppendMoviesForDate(
        WatchPlanData plan,
        IReadOnlyDictionary<Guid, MovieSnapshot> moviesById,
        IReadOnlyList<MovieSnapshot>? resumableMovies,
        TitleDisplayMode titleDisplay,
        DayPart movieDayPart,
        DateOnly targetDate,
        List<DayPlanItemDto> items)
    {
        var addedMovieIds = new HashSet<Guid>();
        var scheduled = plan.ScheduledMovies
            .Where(m => m.Date == targetDate)
            .OrderBy(m => m.AddedAtUtc)
            .ToList();

        foreach (var sm in scheduled)
        {
            if (!moviesById.TryGetValue(sm.MovieId, out var movie))
            {
                continue;
            }

            addedMovieIds.Add(movie.MovieId);
            items.Add(BuildMovieDayItem(movie, titleDisplay, movieDayPart));
        }

        // Auto-include any in-progress (unfinished) movie started out of schedule in Today's lineup
        // and carry it over to Tomorrow until it is finished.
        if (resumableMovies is { Count: > 0 })
        {
            foreach (var movie in resumableMovies)
            {
                if (movie.IsPlayed || movie.PlaybackPositionTicks <= 0 || !addedMovieIds.Add(movie.MovieId))
                {
                    continue;
                }

                items.Add(BuildMovieDayItem(movie, titleDisplay, movieDayPart));
            }
        }
    }

    private static DayPlanItemDto BuildMovieDayItem(
        MovieSnapshot movie,
        TitleDisplayMode titleDisplay,
        DayPart movieDayPart)
    {
        return new DayPlanItemDto
        {
            Kind = DayPlanItemKind.Movie,
            DayPart = movieDayPart,
            ItemId = movie.MovieId,
            Title = movie.GetDisplayTitle(titleDisplay),
            Subtitle = movie.ProductionYear?.ToString(),
            RuntimeMinutes = movie.RuntimeMinutes > 0 ? movie.RuntimeMinutes : null,
            ImageItemId = movie.MovieId.ToString("N"),
            ImageTag = movie.PrimaryImageTag,
            BackdropItemId = movie.BackdropImageTag is not null ? movie.MovieId.ToString("N") : null,
            BackdropImageTag = movie.BackdropImageTag,
            Overview = movie.Overview,
            PlaybackPositionTicks = movie.IsPlayed ? 0 : movie.PlaybackPositionTicks,
            PlaybackProgressPercent = movie.IsPlayed ? null : movie.PlaybackProgressPercent,
            IsCompleted = movie.IsPlayed,
            IsAvailableInLibrary = true
        };
    }

    private static void SortDayItems(List<DayPlanItemDto> items)
    {
        // Strictly Morning -> Afternoon -> Evening; within the same DayPart, TV shows before Movies.
        items.Sort((a, b) =>
        {
            var partCmp = ((int)a.DayPart).CompareTo((int)b.DayPart);
            if (partCmp != 0)
            {
                return partCmp;
            }

            var kindRankA = a.Kind == DayPlanItemKind.Movie ? 1 : 0;
            var kindRankB = b.Kind == DayPlanItemKind.Movie ? 1 : 0;
            if (kindRankA != kindRankB)
            {
                return kindRankA.CompareTo(kindRankB);
            }

            return StringComparer.OrdinalIgnoreCase.Compare(a.Title, b.Title);
        });
    }
}
