using Jellyfin.Plugin.OnAir.Api;
using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Services;
using MediaBrowser.Controller.Entities;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class MovieScheduleTests
{
    private static readonly DateOnly Saturday = new(2026, 12, 26); // ISO Saturday (6)

    [Fact]
    public void ResolveNextWeekday_AlwaysPicksStrictlyUpcomingDate()
    {
        // Saturday Dec 26 -> Next Sunday = Dec 27 (+1d), Next Friday = Jan 1 (+6d), Next Saturday = Jan 2 (+7d).
        Assert.Equal(new DateOnly(2026, 12, 27), MovieScheduleHelper.ResolveNextWeekday(Saturday, IsoWeekday.Sunday));
        Assert.Equal(new DateOnly(2026, 12, 28), MovieScheduleHelper.ResolveNextWeekday(Saturday, IsoWeekday.Monday));
        Assert.Equal(new DateOnly(2027, 1, 1), MovieScheduleHelper.ResolveNextWeekday(Saturday, IsoWeekday.Friday));
        Assert.Equal(new DateOnly(2027, 1, 2), MovieScheduleHelper.ResolveNextWeekday(Saturday, IsoWeekday.Saturday));
    }

    [Fact]
    public void ResolveClosestFreeWeekday_SkipsOccupiedMovieDatesIndefinitely()
    {
        var occupied = new HashSet<DateOnly>
        {
            new(2026, 12, 26), // Sat today occupied
            new(2027, 1, 1),   // Fri #1 occupied
            new(2027, 1, 8),   // Fri #2 occupied
            new(2027, 1, 15)   // Fri #3 occupied
        };

        // Closest free Saturday skips today (occupied) -> Jan 2
        Assert.Equal(new DateOnly(2027, 1, 2), MovieScheduleHelper.ResolveClosestFreeWeekday(Saturday, IsoWeekday.Saturday, occupied));

        // Closest free Friday skips Jan 1, Jan 8, Jan 15 -> Jan 22
        Assert.Equal(new DateOnly(2027, 1, 22), MovieScheduleHelper.ResolveClosestFreeWeekday(Saturday, IsoWeekday.Friday, occupied));

        // Closest free Saturday when today is NOT occupied returns today
        Assert.Equal(Saturday, MovieScheduleHelper.ResolveClosestFreeWeekday(Saturday, IsoWeekday.Saturday, new HashSet<DateOnly>()));
    }

    [Fact]
    public void DayPlan_MovieNightDefault_PausesEveningLibraryTvButKeepsMorningAiringAndTomorrowNextUp()
    {
        var librarySeriesId = Guid.NewGuid();
        var airingSeriesId = Guid.NewGuid();
        var movieId = Guid.NewGuid();

        var ep1 = new EpisodeSnapshot(Guid.NewGuid(), librarySeriesId, 1, 1, "Morning Ep", 30, null, false, null, null);
        var ep2 = new EpisodeSnapshot(Guid.NewGuid(), librarySeriesId, 1, 2, "Next Ep", 30, null, false, null, null);
        var airingEp = new EpisodeSnapshot(Guid.NewGuid(), airingSeriesId, 3, 4, "Live Drop", 58, Saturday, false, null, null);

        var plan = new WatchPlanData
        {
            Preferences = new UserPreferences { MovieEveningBehavior = MovieEveningBehavior.PauseEveningTv },
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = librarySeriesId,
                    Mode = ShowMode.Library,
                    Weekdays = [6, 7], // Sat & Sun
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [6] = [DayPart.Morning, DayPart.Evening],
                        [7] = [DayPart.Evening]
                    }
                },
                new TrackedShow
                {
                    SeriesId = airingSeriesId,
                    Mode = ShowMode.Airing,
                    Weekdays = [],
                    PreferredTimeOfDay = DayPart.Evening,
                    AirOffsetDays = 0
                }
            ],
            ScheduledMovies =
            [
                new ScheduledMovie { MovieId = movieId, Date = Saturday } // Inherits PauseEveningTv
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [librarySeriesId] = new(librarySeriesId, "Andor", null, 2022, 46, "t", null, "Ended", null, [ep1, ep2], ep1),
            [airingSeriesId] = new(airingSeriesId, "The White Lotus", null, 2021, 58, "t", null, "Continuing", null, [airingEp], airingEp)
        };

        var movieMap = new Dictionary<Guid, MovieSnapshot>
        {
            [movieId] = new(movieId, "Dune: Part Two", null, 2024, 166, "m", false, null)
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, movieMap, new Dictionary<string, TmdbShowInfo>(),
            localToday: Saturday, localHour: 20, tzOffsetMinutes: 0);

        // Today keeps Morning Library TV (ep1), Evening Library TV (ep2), Evening Airing TV (Live Drop), and Movie (Dune)
        // so the user can still watch their shows throughout the day (while the Weekly Planner dims the overridden slot).
        Assert.Equal(4, result.Today.Items.Count);
        Assert.Equal(DayPart.Morning, result.Today.Items[0].DayPart);
        Assert.Equal("S01E01", result.Today.Items[0].EpisodeCode);
        Assert.Contains(result.Today.Items, i => i.DayPart == DayPart.Evening && i.EpisodeCode == "S01E02");
        Assert.Contains(result.Today.Items, i => i.ShowMode == ShowMode.Airing);
        Assert.Equal(DayPlanItemKind.Movie, result.Today.Items[3].Kind);

        // Tomorrow (Sunday) projects past Saturday's 2 uncompleted slots (ep1 + ep2 -> no ep3 left).
        Assert.Empty(result.Tomorrow.Items);
    }

    [Fact]
    public void DayPlan_PerMovieOverride_OverridesGlobalMovieEveningBehavior()
    {
        var seriesId = Guid.NewGuid();
        var movieId = Guid.NewGuid();
        var ep1 = new EpisodeSnapshot(Guid.NewGuid(), seriesId, 1, 1, "Ep1", 45, null, false, null, null);

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = new(seriesId, "Severance", null, 2022, 48, "t", null, "Continuing", null, [ep1], ep1)
        };
        var movieMap = new Dictionary<Guid, MovieSnapshot>
        {
            [movieId] = new(movieId, "Arrival", null, 2016, 116, "m", false, null)
        };

        // Case 1: Global PauseEveningTv, per-movie override = false -> Coexist!
        var planCoexistOverride = new WatchPlanData
        {
            Preferences = new UserPreferences { MovieEveningBehavior = MovieEveningBehavior.PauseEveningTv },
            Shows = [new TrackedShow { SeriesId = seriesId, Weekdays = [6], WeekdayTimeSlots = new() { [6] = [DayPart.Evening] } }],
            ScheduledMovies = [new ScheduledMovie { MovieId = movieId, Date = Saturday, PauseEveningTvOverride = false }]
        };

        var res1 = DayPlanResolver.Resolve(planCoexistOverride, seriesMap, movieMap, new Dictionary<string, TmdbShowInfo>(), Saturday, 20, 0);
        Assert.Equal(2, res1.Today.Items.Count);
        Assert.Equal(DayPlanItemKind.Episode, res1.Today.Items[0].Kind);
        Assert.Equal(DayPlanItemKind.Movie, res1.Today.Items[1].Kind);

        // Case 2: Global Coexist, per-movie override = true -> kept on Today's Home row alongside the movie,
        // while WeekGrid marks HasMoviePause = true to dim the TV show in the Weekly Planner.
        var planPauseOverride = new WatchPlanData
        {
            Preferences = new UserPreferences { MovieEveningBehavior = MovieEveningBehavior.Coexist },
            Shows = [new TrackedShow { SeriesId = seriesId, Weekdays = [6], WeekdayTimeSlots = new() { [6] = [DayPart.Evening] } }],
            ScheduledMovies = [new ScheduledMovie { MovieId = movieId, Date = Saturday, PauseEveningTvOverride = true }]
        };

        var res2 = DayPlanResolver.Resolve(planPauseOverride, seriesMap, movieMap, new Dictionary<string, TmdbShowInfo>(), Saturday, 20, 0);
        Assert.Equal(2, res2.Today.Items.Count);
        Assert.Equal(DayPlanItemKind.Episode, res2.Today.Items[0].Kind);
        Assert.Equal(DayPlanItemKind.Movie, res2.Today.Items[1].Kind);
        Assert.True(MovieScheduleHelper.ShouldPauseEveningLibraryTv(planPauseOverride, Saturday));
    }

    [Fact]
    public void WeekGrid_AttachesCurrentWeekMoviesWithoutAlteringTvBudgets()
    {
        var seriesId = Guid.NewGuid();
        var thisWeekMovieId = Guid.NewGuid();
        var nextWeekMovieId = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Preferences = new UserPreferences { MovieEveningBehavior = MovieEveningBehavior.PauseEveningTv },
            Shows = [new TrackedShow { SeriesId = seriesId, Weekdays = [6], WeekdayTimeSlots = new() { [6] = [DayPart.Evening] } }],
            ScheduledMovies =
            [
                new ScheduledMovie { MovieId = thisWeekMovieId, Date = Saturday },
                new ScheduledMovie { MovieId = nextWeekMovieId, Date = Saturday.AddDays(7) } // Next week -> not on this week's grid
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = new(seriesId, "Severance", null, 2022, 48, "t", null, "Continuing", null, [])
        };
        var movieMap = new Dictionary<Guid, MovieSnapshot>
        {
            [thisWeekMovieId] = new(thisWeekMovieId, "Dune: Part Two", null, 2024, 166, "m1", false, null),
            [nextWeekMovieId] = new(nextWeekMovieId, "Interstellar", null, 2014, 169, "m2", false, null)
        };

        var week = WeekGridResolver.Resolve(plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Saturday, tmdbConfigured: false, moviesById: movieMap);

        var satEvening = week.Cells.Single(c => c.Weekday == 6 && c.DayPart == DayPart.Evening);
        Assert.Equal(48, satEvening.TotalRuntimeMinutes); // Movie runtime does not inflate recurring TV budget
        Assert.True(satEvening.HasMoviePause);
        var movieTile = Assert.Single(satEvening.ScheduledMovies);
        Assert.Equal("Dune: Part Two", movieTile.Title);
        Assert.True(movieTile.EffectivePauseEveningTv);

        // Next week's movie is excluded from the current ISO week grid
        Assert.Equal(1, week.Cells.Sum(c => c.ScheduledMovies.Count));
    }

    [Fact]
    public void BrowseMovies_ExcludePlanned_HidesWatchlistedAndTodayOrFutureScheduled_KeepsPastAndSearch()
    {
        var watchlistedId = Guid.NewGuid();
        var scheduledTodayId = Guid.NewGuid();
        var scheduledFutureId = Guid.NewGuid();
        var scheduledPastId = Guid.NewGuid();
        var unplannedId = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            MovieWatchlist = [new WatchlistMovie { MovieId = watchlistedId }],
            ScheduledMovies =
            [
                new ScheduledMovie { MovieId = scheduledTodayId, Date = Saturday },
                new ScheduledMovie { MovieId = scheduledFutureId, Date = Saturday.AddDays(5) },
                new ScheduledMovie { MovieId = scheduledPastId, Date = Saturday.AddDays(-2) }
            ]
        };

        var library = new List<LibraryMovieItemDto>
        {
            new() { MovieId = watchlistedId, Title = "Watchlisted Movie", Name = "Watchlisted Movie" },
            new() { MovieId = scheduledTodayId, Title = "Tonight Movie", Name = "Tonight Movie" },
            new() { MovieId = scheduledFutureId, Title = "Future Movie", Name = "Future Movie" },
            new() { MovieId = scheduledPastId, Title = "Past Movie", Name = "Past Movie" },
            new() { MovieId = unplannedId, Title = "Fresh Unwatched", Name = "Fresh Unwatched" }
        };

        // Controller default resolution: true for unwatched browse with blank query, false when searching by name.
        Assert.True(OnAirController.ResolveExcludePlanned(query: null, unwatchedOnly: true, excludePlanned: null));
        Assert.True(OnAirController.ResolveExcludePlanned(query: "   ", unwatchedOnly: true, excludePlanned: null));
        Assert.False(OnAirController.ResolveExcludePlanned(query: "Tonight", unwatchedOnly: true, excludePlanned: null));
        Assert.False(OnAirController.ResolveExcludePlanned(query: null, unwatchedOnly: false, excludePlanned: null));
        Assert.False(OnAirController.ResolveExcludePlanned(query: null, unwatchedOnly: true, excludePlanned: false));
        Assert.True(OnAirController.ResolveExcludePlanned(query: "Tonight", unwatchedOnly: false, excludePlanned: true));

        // excludePlanned = true hides watchlisted + today + future, keeps past + unplanned.
        var filtered = JellyfinLibraryAdapter.FilterLibraryMovies(library, plan, Saturday, excludePlanned: true);
        Assert.Equal([scheduledPastId, unplannedId], filtered.Select(m => m.MovieId).ToArray());

        // excludePlanned = false (explicit name search) returns all movies.
        var unfiltered = JellyfinLibraryAdapter.FilterLibraryMovies(library, plan, Saturday, excludePlanned: false);
        Assert.Equal(5, unfiltered.Count);
    }

    [Fact]
    public void SetMoviePlayed_ApplyMoviePlayedState_UpdatesPlayedFlagPositionCountAndTimestamp()
    {
        var userData = new UserItemData
        {
            Key = "movie-key",
            Played = false,
            PlayCount = 0,
            PlaybackPositionTicks = 123_456_789L
        };
        var now = new DateTime(2026, 12, 26, 21, 0, 0, DateTimeKind.Utc);

        JellyfinLibraryAdapter.ApplyMoviePlayedState(userData, played: true, now);
        Assert.True(userData.Played);
        Assert.Equal(0, userData.PlaybackPositionTicks);
        Assert.Equal(1, userData.PlayCount);
        Assert.Equal(now, userData.LastPlayedDate);

        // Marking played again does not double-increment PlayCount.
        var later = now.AddMinutes(5);
        JellyfinLibraryAdapter.ApplyMoviePlayedState(userData, played: true, later);
        Assert.True(userData.Played);
        Assert.Equal(1, userData.PlayCount);
        Assert.Equal(later, userData.LastPlayedDate);

        // Marking unwatched resets Played and PlaybackPositionTicks cleanly.
        userData.PlaybackPositionTicks = 999L;
        JellyfinLibraryAdapter.ApplyMoviePlayedState(userData, played: false, later);
        Assert.False(userData.Played);
        Assert.Equal(0, userData.PlaybackPositionTicks);
    }

    [Fact]
    public void ScheduleMovie_ReschedulingOrDoubleClickingTonight_NeverCreatesDuplicatesAcrossDays()
    {
        var movieA = Guid.NewGuid();
        var movieB = Guid.NewGuid();
        var tomorrow = Saturday.AddDays(1);
        var nextFriday = Saturday.AddDays(6);
        var t0 = new DateTime(2026, 12, 26, 18, 0, 0, DateTimeKind.Utc);

        var plan = new WatchPlanData();

        // Schedule Movie A for Tonight, then double-click Tonight -> still exactly 1 entry.
        OnAirService.ApplyScheduleMovieToPlan(plan, movieA, Saturday, Saturday, pauseEveningTvOverride: null, utcNow: t0);
        OnAirService.ApplyScheduleMovieToPlan(plan, movieA, Saturday, Saturday, pauseEveningTvOverride: true, utcNow: t0.AddSeconds(1));

        var singleTonight = Assert.Single(plan.ScheduledMovies, m => m.MovieId == movieA);
        Assert.Equal(Saturday, singleTonight.Date);
        Assert.True(singleTonight.PauseEveningTvOverride);
        Assert.Equal(t0, singleTonight.AddedAtUtc);

        // Schedule Movie B for Tonight (should coexist cleanly alongside Movie A).
        OnAirService.ApplyScheduleMovieToPlan(plan, movieB, Saturday, Saturday, pauseEveningTvOverride: null, utcNow: t0.AddSeconds(2));
        Assert.Equal(2, plan.ScheduledMovies.Count);

        // Re-schedule Movie A to Tomorrow, then to Next Friday -> Movie A moves cleanly, still only 1 entry!
        OnAirService.ApplyScheduleMovieToPlan(plan, movieA, tomorrow, Saturday, pauseEveningTvOverride: false, utcNow: t0.AddMinutes(1));
        var movedTomorrow = Assert.Single(plan.ScheduledMovies, m => m.MovieId == movieA);
        Assert.Equal(tomorrow, movedTomorrow.Date);
        Assert.False(movedTomorrow.PauseEveningTvOverride);

        OnAirService.ApplyScheduleMovieToPlan(plan, movieA, nextFriday, Saturday, pauseEveningTvOverride: null, utcNow: t0.AddMinutes(2));
        var movedFriday = Assert.Single(plan.ScheduledMovies, m => m.MovieId == movieA);
        Assert.Equal(nextFriday, movedFriday.Date);

        // Movie B remains untouched on Tonight.
        var stillB = Assert.Single(plan.ScheduledMovies, m => m.MovieId == movieB);
        Assert.Equal(Saturday, stillB.Date);
    }
}
