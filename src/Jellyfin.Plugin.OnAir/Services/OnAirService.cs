using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Storage;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Application facade orchestrating UserWatchPlanStore, JellyfinLibraryAdapter,
/// TmdbMetadataService, and the pure Scheduling resolvers.
/// </summary>
public sealed class OnAirService
{
    private readonly UserWatchPlanStore _store;
    private readonly JellyfinLibraryAdapter _library;
    private readonly TmdbMetadataService _tmdb;

    public OnAirService(
        UserWatchPlanStore store,
        JellyfinLibraryAdapter library,
        TmdbMetadataService tmdb)
    {
        _store = store;
        _library = library;
        _tmdb = tmdb;
    }

    public JellyfinUser? GetUser(Guid userId) => _library.GetUser(userId);

    public async Task<DayPlanResponseDto> GetDayPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        int localHour,
        int tzOffsetMinutes,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        var seriesMap = _library.GetSeriesSnapshots(user, plan.Shows.Select(s => s.SeriesId));

        var relevantDates = new HashSet<DateOnly> { localToday, localToday.AddDays(1) };
        var movieIds = plan.ScheduledMovies
            .Where(m => relevantDates.Contains(m.Date))
            .Select(m => m.MovieId);
        var movieMap = _library.GetMovieSnapshots(user, movieIds);

        // Fetch TMDB metadata only for Airing or Waiting shows that have a TMDB ID.
        var tmdbIds = plan.Shows
            .Where(s => s.Mode == ShowMode.Airing || s.Status == ShowStatus.Waiting)
            .Select(s => seriesMap.TryGetValue(s.SeriesId, out var sr) ? sr.TmdbId : null);
        var tmdbMap = await _tmdb.GetShowsAsync(tmdbIds, cancellationToken).ConfigureAwait(false);

        return DayPlanResolver.Resolve(
            plan,
            seriesMap,
            movieMap,
            tmdbMap,
            localToday,
            localHour,
            tzOffsetMinutes);
    }

    public async Task<WeekPlanResponseDto> GetWeekPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        var seriesMap = _library.GetSeriesSnapshots(user, plan.Shows.Select(s => s.SeriesId));

        var weekStart = TimeSlotHelpers.GetIsoWeekStart(localToday);
        var weekEnd = weekStart.AddDays(6);
        var weekMovieIds = plan.ScheduledMovies
            .Where(m => m.Date >= weekStart && m.Date <= weekEnd)
            .Select(m => m.MovieId);
        var movieMap = _library.GetMovieSnapshots(user, weekMovieIds);

        var tmdbIds = plan.Shows
            .Where(s => s.Mode == ShowMode.Airing || s.Status == ShowStatus.Waiting)
            .Select(s => seriesMap.TryGetValue(s.SeriesId, out var sr) ? sr.TmdbId : null);
        var tmdbMap = await _tmdb.GetShowsAsync(tmdbIds, cancellationToken).ConfigureAwait(false);

        return WeekGridResolver.Resolve(
            plan,
            seriesMap,
            tmdbMap,
            localToday,
            _tmdb.IsConfigured,
            movieMap);
    }

    public async Task<WeekPlanResponseDto> UpsertShowAsync(
        JellyfinUser user,
        Guid seriesId,
        UpsertShowRequestDto request,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            var existing = plan.Shows.FirstOrDefault(s => s.SeriesId == seriesId);
            if (existing is null)
            {
                existing = new TrackedShow
                {
                    SeriesId = seriesId,
                    AddedAtUtc = DateTime.UtcNow
                };
                plan.Shows.Add(existing);
            }

            var wasWaiting = existing.Status == ShowStatus.Waiting;
            existing.Mode = request.Mode;
            existing.Status = request.Status;
            existing.Weekdays = request.Weekdays?.ToList() ?? new List<int>();
            existing.WeekdayTimeSlots = request.WeekdayTimeSlots is not null
                ? request.WeekdayTimeSlots.ToDictionary(k => k.Key, v => v.Value?.ToList() ?? new List<DayPart>())
                : new Dictionary<int, List<DayPart>>();
            existing.PreferredTimeOfDay = request.PreferredTimeOfDay;
            existing.AirOffsetDays = Math.Clamp(request.AirOffsetDays, 0, 3);
            existing.RuntimeOverrideMinutes = request.RuntimeOverrideMinutes is > 0 ? request.RuntimeOverrideMinutes : null;

            if (existing.Status == ShowStatus.Waiting && !wasWaiting)
            {
                existing.WaitingSinceUtc = DateTime.UtcNow;
            }
            else if (existing.Status == ShowStatus.Active)
            {
                existing.WaitingSinceUtc = null;
            }
        }, cancellationToken).ConfigureAwait(false);

        return await GetWeekPlanAsync(user, localToday, cancellationToken).ConfigureAwait(false);
    }

    public async Task<WeekPlanResponseDto> UpdateShowStatusAsync(
        JellyfinUser user,
        Guid seriesId,
        ShowStatus status,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            var existing = plan.Shows.FirstOrDefault(s => s.SeriesId == seriesId);
            if (existing is null)
            {
                return;
            }

            if (existing.Status != status)
            {
                existing.Status = status;
                existing.WaitingSinceUtc = status == ShowStatus.Waiting ? DateTime.UtcNow : null;
            }
        }, cancellationToken).ConfigureAwait(false);

        return await GetWeekPlanAsync(user, localToday, cancellationToken).ConfigureAwait(false);
    }

    public async Task<WeekPlanResponseDto> DeleteShowAsync(
        JellyfinUser user,
        Guid seriesId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            plan.Shows.RemoveAll(s => s.SeriesId == seriesId);
        }, cancellationToken).ConfigureAwait(false);

        return await GetWeekPlanAsync(user, localToday, cancellationToken).ConfigureAwait(false);
    }

    public async Task<List<LibraryShowSearchItemDto>> SearchShowsAsync(
        JellyfinUser user,
        string? query,
        int limit,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return _library.SearchSeries(user, query, limit, plan);
    }

    public async Task<List<LibraryMovieItemDto>> SearchMoviesAsync(
        JellyfinUser user,
        string? query,
        int limit,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return _library.SearchMovies(user, query, limit, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> GetMoviesPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> AddToWatchlistAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            if (data.MovieWatchlist.All(m => m.MovieId != movieId))
            {
                data.MovieWatchlist.Add(new WatchlistMovie
                {
                    MovieId = movieId,
                    AddedAtUtc = DateTime.UtcNow
                });
            }
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> RemoveFromWatchlistAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            data.MovieWatchlist.RemoveAll(m => m.MovieId == movieId);
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> ScheduleMovieAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly targetDate,
        DateOnly localToday,
        bool? pauseEveningTvOverride = null,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            // Prune expired dates older than yesterday to keep JSON tidy while preserving all future dates indefinitely.
            data.ScheduledMovies.RemoveAll(m => m.Date < localToday.AddDays(-1));

            var existing = data.ScheduledMovies.FirstOrDefault(m => m.MovieId == movieId && m.Date == targetDate);
            if (existing is not null)
            {
                existing.PauseEveningTvOverride = pauseEveningTvOverride;
            }
            else
            {
                data.ScheduledMovies.Add(new ScheduledMovie
                {
                    MovieId = movieId,
                    Date = targetDate,
                    PauseEveningTvOverride = pauseEveningTvOverride,
                    AddedAtUtc = DateTime.UtcNow
                });
            }
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> UnscheduleMovieAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly targetDate,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            data.ScheduledMovies.RemoveAll(m => m.MovieId == movieId && m.Date == targetDate);
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<UserPreferences> UpdatePreferencesAsync(
        JellyfinUser user,
        UserPreferences preferences,
        CancellationToken cancellationToken = default)
    {
        var updated = await _store.UpdateAsync(user.Id, data =>
        {
            preferences.Normalize();
            data.Preferences = preferences;
        }, cancellationToken).ConfigureAwait(false);

        return updated.Preferences;
    }

    private MoviesPlanResponseDto BuildMoviesPlanResponse(JellyfinUser user, WatchPlanData plan, DateOnly localToday)
    {
        var tomorrow = localToday.AddDays(1);
        var activeScheduled = plan.ScheduledMovies
            .Where(s => s.Date >= localToday)
            .OrderBy(s => s.Date)
            .ThenBy(s => s.AddedAtUtc)
            .ToList();

        var allMovieIds = activeScheduled.Select(s => s.MovieId)
            .Concat(plan.MovieWatchlist.Select(w => w.MovieId));
        var snapshots = _library.GetMovieSnapshots(user, allMovieIds);
        var activeShowIds = plan.Shows.Where(s => s.Status == ShowStatus.Active).Select(s => s.SeriesId);
        var seriesSnapshots = _library.GetSeriesSnapshots(user, activeShowIds);
        var weekdayLoads = MovieScheduleHelper.ComputeWeekdayEveningTvLoads(plan, seriesSnapshots);
        var loadByWeekday = weekdayLoads.ToDictionary(l => l.Weekday, l => l);
        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;

        var scheduledByMovie = activeScheduled
            .GroupBy(s => s.MovieId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.Date.ToString("yyyy-MM-dd")).ToList());

        ScheduledMovieViewDto? ToScheduledView(ScheduledMovie sm)
        {
            if (!snapshots.TryGetValue(sm.MovieId, out var movie))
            {
                return null;
            }

            var weekday = (int)TimeSlotHelpers.ToIsoWeekday(sm.Date);
            loadByWeekday.TryGetValue(weekday, out var tvLoad);

            return new ScheduledMovieViewDto
            {
                MovieId = movie.MovieId,
                Date = sm.Date.ToString("yyyy-MM-dd"),
                Title = movie.GetDisplayTitle(titleMode),
                ProductionYear = movie.ProductionYear,
                RuntimeMinutes = movie.RuntimeMinutes,
                ImageTag = movie.PrimaryImageTag,
                IsPlayed = movie.IsPlayed,
                PauseEveningTvOverride = sm.PauseEveningTvOverride,
                EffectivePauseEveningTv = MovieScheduleHelper.ResolveEffectivePauseEveningTv(sm, plan.Preferences),
                EveningTvShowCount = tvLoad is null ? 0 : tvLoad.LibraryShowCount + tvLoad.AiringShowCount,
                EveningTvRuntimeMinutes = tvLoad?.TotalRuntimeMinutes ?? 0,
                EveningTvShowTitles = tvLoad?.ShowTitles.ToList() ?? new List<string>()
            };
        }

        var tonight = activeScheduled.Where(s => s.Date == localToday).Select(ToScheduledView).OfType<ScheduledMovieViewDto>().ToList();
        var tomorrowList = activeScheduled.Where(s => s.Date == tomorrow).Select(ToScheduledView).OfType<ScheduledMovieViewDto>().ToList();
        var upcoming = activeScheduled.Where(s => s.Date > tomorrow).Select(ToScheduledView).OfType<ScheduledMovieViewDto>().ToList();

        var watchlist = new List<LibraryMovieItemDto>();
        foreach (var entry in plan.MovieWatchlist.OrderByDescending(w => w.AddedAtUtc))
        {
            if (!snapshots.TryGetValue(entry.MovieId, out var movie))
            {
                continue;
            }

            watchlist.Add(new LibraryMovieItemDto
            {
                MovieId = movie.MovieId,
                Title = movie.GetDisplayTitle(titleMode),
                Name = movie.Name,
                OriginalTitle = movie.OriginalTitle,
                ProductionYear = movie.ProductionYear,
                RuntimeMinutes = movie.RuntimeMinutes,
                ImageTag = movie.PrimaryImageTag,
                IsPlayed = movie.IsPlayed,
                InWatchlist = true,
                ScheduledDates = scheduledByMovie.TryGetValue(movie.MovieId, out var dates) ? dates : new List<string>()
            });
        }

        return new MoviesPlanResponseDto
        {
            TodayDate = localToday.ToString("yyyy-MM-dd"),
            TomorrowDate = tomorrow.ToString("yyyy-MM-dd"),
            DefaultMovieEveningBehavior = plan.Preferences?.MovieEveningBehavior ?? MovieEveningBehavior.PauseEveningTv,
            WeekdayTvEveningLoads = weekdayLoads,
            Tonight = tonight,
            Tomorrow = tomorrowList,
            Upcoming = upcoming,
            Watchlist = watchlist
        };
    }
}
