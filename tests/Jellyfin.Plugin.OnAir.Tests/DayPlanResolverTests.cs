using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class DayPlanResolverTests
{
    private static readonly DateOnly Monday = new(2026, 3, 2); // ISO Monday (1)

    [Fact]
    public void AntiBinge_SingleSlotWatchedToday_DimsWatchedEpisodeWithoutAdvancingToNext()
    {
        var seriesId = Guid.NewGuid();
        var ep5 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 2, 5, "Trojan's Horse", 44, new DateOnly(2025, 2, 14),
            IsPlayed: true, LastPlayedDateUtc: new DateTime(2026, 3, 2, 19, 30, 0, DateTimeKind.Utc), DateCreatedUtc: null);
        var ep6 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 2, 6, "Attila", 46, new DateOnly(2025, 2, 21),
            IsPlayed: false, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = seriesId,
                    Mode = ShowMode.Library,
                    Status = ShowStatus.Active,
                    Weekdays = [1, 2], // Mon & Tue
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Evening],
                        [2] = [DayPart.Evening]
                    }
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = new SeriesSnapshot(seriesId, "Severance", null, 2022, 45, "tag1", null, "Continuing", "95396", [ep5, ep6], ep6)
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, new Dictionary<Guid, MovieSnapshot>(), new Dictionary<string, TmdbShowInfo>(),
            localToday: Monday, localHour: 21, tzOffsetMinutes: 0);

        // Today should stay anchored on S02E05 in completed/dimmed state (anti-binge!).
        var todayItem = Assert.Single(result.Today.Items);
        Assert.Equal("S02E05", todayItem.EpisodeCode);
        Assert.Equal(ep5.EpisodeId, todayItem.EpisodeId);
        Assert.True(todayItem.IsCompleted);

        // Tomorrow should project to S02E06 (since Today's slot is already completed).
        var tomorrowItem = Assert.Single(result.Tomorrow.Items);
        Assert.Equal("S02E06", tomorrowItem.EpisodeCode);
        Assert.False(tomorrowItem.IsCompleted);
    }

    [Fact]
    public void AntiBinge_MultiSlotSameDay_WatchingFirstMarksMorningDoneAndEveningShowsNextUp()
    {
        var seriesId = Guid.NewGuid();
        var ep1 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 1, 1, "Pilot", 30, null,
            IsPlayed: true, LastPlayedDateUtc: new DateTime(2026, 3, 2, 8, 15, 0, DateTimeKind.Utc), DateCreatedUtc: null);
        var ep2 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 1, 2, "Second", 32, null,
            IsPlayed: false, LastPlayedDateUtc: null, DateCreatedUtc: null);
        var ep3 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 1, 3, "Third", 31, null,
            IsPlayed: false, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = seriesId,
                    Mode = ShowMode.Library,
                    Weekdays = [1, 2],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Morning, DayPart.Evening],
                        [2] = [DayPart.Morning]
                    }
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = new SeriesSnapshot(seriesId, "Ted Lasso", null, 2020, 32, "t", null, "Ended", null, [ep1, ep2, ep3], ep2)
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, new Dictionary<Guid, MovieSnapshot>(), new Dictionary<string, TmdbShowInfo>(),
            localToday: Monday, localHour: 15, tzOffsetMinutes: 0);

        Assert.Equal(2, result.Today.Items.Count);
        Assert.Equal(DayPart.Morning, result.Today.Items[0].DayPart);
        Assert.Equal("S01E01", result.Today.Items[0].EpisodeCode);
        Assert.True(result.Today.Items[0].IsCompleted);

        Assert.Equal(DayPart.Evening, result.Today.Items[1].DayPart);
        Assert.Equal("S01E02", result.Today.Items[1].EpisodeCode);
        Assert.False(result.Today.Items[1].IsCompleted);

        // Tomorrow skips the 1 remaining uncompleted slot from Today (ep2) -> projects ep3!
        var tmr = Assert.Single(result.Tomorrow.Items);
        Assert.Equal("S01E03", tmr.EpisodeCode);
    }

    [Fact]
    public void Ordering_StrictlyMorningThenAfternoonThenEveningThenMovies()
    {
        var morningId = Guid.NewGuid();
        var afternoonId = Guid.NewGuid();
        var eveningId = Guid.NewGuid();
        var movieId = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Preferences = new UserPreferences { MovieEveningBehavior = MovieEveningBehavior.Coexist },
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = eveningId,
                    Weekdays = [1],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [1] = [DayPart.Evening] }
                },
                new TrackedShow
                {
                    SeriesId = morningId,
                    Weekdays = [1],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [1] = [DayPart.Morning] }
                },
                new TrackedShow
                {
                    SeriesId = afternoonId,
                    Weekdays = [1],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [1] = [DayPart.Afternoon] }
                }
            ],
            ScheduledMovies =
            [
                new ScheduledMovie { MovieId = movieId, Date = Monday },
                new ScheduledMovie { MovieId = Guid.NewGuid(), Date = Monday.AddDays(-1) } // Yesterday -> ignored
            ]
        };

        SeriesSnapshot MakeSeries(Guid id, string name) => new(
            id, name, null, 2024, 40, "tag", null, "Ended", null,
            [new EpisodeSnapshot(Guid.NewGuid(), id, 1, 1, "Ep1", 40, null, false, null, null)]);

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [morningId] = MakeSeries(morningId, "Z Morning Show"),
            [afternoonId] = MakeSeries(afternoonId, "A Afternoon Show"),
            [eveningId] = MakeSeries(eveningId, "B Evening Show")
        };

        var movieMap = new Dictionary<Guid, MovieSnapshot>
        {
            [movieId] = new MovieSnapshot(movieId, "Dune: Part Two", null, 2024, 166, "mtag", IsPlayed: false, null)
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, movieMap, new Dictionary<string, TmdbShowInfo>(),
            localToday: Monday, localHour: 9, tzOffsetMinutes: 60);

        Assert.Equal(DayPart.Morning, result.ActiveDayPart);
        Assert.Equal(4, result.Today.Items.Count);
        Assert.Equal("Z Morning Show", result.Today.Items[0].Title);
        Assert.Equal(DayPart.Morning, result.Today.Items[0].DayPart);
        Assert.Equal("A Afternoon Show", result.Today.Items[1].Title);
        Assert.Equal(DayPart.Afternoon, result.Today.Items[1].DayPart);
        Assert.Equal("B Evening Show", result.Today.Items[2].Title);
        Assert.Equal(DayPart.Evening, result.Today.Items[2].DayPart);
        Assert.Equal(DayPlanItemKind.Movie, result.Today.Items[3].Kind);
        Assert.Equal("Dune: Part Two", result.Today.Items[3].Title);
    }

    [Fact]
    public void TimezoneBoundary_WatchedLateEveningInPositiveOffset_CountsAsLocalToday()
    {
        var seriesId = Guid.NewGuid();
        // Viewer is UTC+2: 2026-03-01 23:30 UTC == 2026-03-02 01:30 local (Monday!).
        var ep1 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 1, 1, "Night Watch", 45, null,
            IsPlayed: true, LastPlayedDateUtc: new DateTime(2026, 3, 1, 23, 30, 0, DateTimeKind.Utc), DateCreatedUtc: null);
        var ep2 = new EpisodeSnapshot(
            Guid.NewGuid(), seriesId, 1, 2, "Next", 45, null,
            IsPlayed: false, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = seriesId,
                    Weekdays = [1],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [1] = [DayPart.Evening] }
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = new SeriesSnapshot(seriesId, "Dark", "Dark", 2017, 50, "t", null, "Ended", null, [ep1, ep2], ep2)
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, new Dictionary<Guid, MovieSnapshot>(), new Dictionary<string, TmdbShowInfo>(),
            localToday: Monday, localHour: 2, tzOffsetMinutes: 120);

        Assert.Equal(DayPart.Evening, result.ActiveDayPart); // 02:00 rolls into Evening window
        var card = Assert.Single(result.Today.Items);
        Assert.Equal("S01E01", card.EpisodeCode);
        Assert.True(card.IsCompleted);
    }

    [Fact]
    public void AiringShow_WithOffsetAndTmdbUpcoming_SurfacesOnExpectedDay()
    {
        var seriesId = Guid.NewGuid();
        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = seriesId,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [], // Immediate mode
                    PreferredTimeOfDay = DayPart.Evening,
                    AirOffsetDays = 1 // Airs Sunday Mar 1 -> drops Monday Mar 2 (+1d)
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = new SeriesSnapshot(seriesId, "The White Lotus", null, 2021, 58, "t", null, "Continuing", "111803", [])
        };

        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["111803"] = new TmdbShowInfo(
                "111803", "Returning Series",
                NextEpisodeToAir: new TmdbEpisodeInfo(3, 4, new DateOnly(2026, 3, 1), "Hide or Seek", 60),
                LastEpisodeToAir: null,
                RecentAndUpcomingEpisodes: [new TmdbEpisodeInfo(3, 4, new DateOnly(2026, 3, 1), "Hide or Seek", 60)])
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, new Dictionary<Guid, MovieSnapshot>(), tmdbMap,
            localToday: Monday, localHour: 20, tzOffsetMinutes: 0);

        var card = Assert.Single(result.Today.Items);
        Assert.Equal("S03E04", card.EpisodeCode);
        Assert.Equal(ShowMode.Airing, card.ShowMode);
        Assert.False(card.IsAvailableInLibrary);
        Assert.Equal("2026-03-01", card.AirDateLabel);
    }

    [Fact]
    public void ReadyWaitingShows_PopulatedWithOnlyNewSeasonAvailableShows_AndMatchesCount()
    {
        var jellyfinReadyId = Guid.NewGuid();
        var tmdbReadyId = Guid.NewGuid();
        var returningFutureId = Guid.NewGuid();
        var quietEndedId = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = jellyfinReadyId,
                    Status = ShowStatus.Waiting,
                    Mode = ShowMode.Library,
                    Weekdays = [1, 4],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Evening],
                        [4] = [DayPart.Evening]
                    },
                    WaitingReason = "Finished Season 3",
                    WaitingSinceUtc = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new TrackedShow
                {
                    SeriesId = tmdbReadyId,
                    Status = ShowStatus.Waiting,
                    Mode = ShowMode.Airing,
                    Weekdays = [7],
                    WaitingReason = "Finished Season 1"
                },
                new TrackedShow
                {
                    SeriesId = returningFutureId,
                    Status = ShowStatus.Waiting,
                    Mode = ShowMode.Airing,
                    Weekdays = [5]
                },
                new TrackedShow
                {
                    SeriesId = quietEndedId,
                    Status = ShowStatus.Waiting,
                    Mode = ShowMode.Library,
                    Weekdays = [2]
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [jellyfinReadyId] = new(
                jellyfinReadyId, "The Bear", null, 2022, 34, "bear-img", null, "Continuing", null,
                [
                    new EpisodeSnapshot(Guid.NewGuid(), jellyfinReadyId, 3, 10, "S3 Finale", 38, new DateOnly(2024, 6, 26), IsPlayed: true, null, null),
                    new EpisodeSnapshot(Guid.NewGuid(), jellyfinReadyId, 4, 1, "S4 Premiere", 35, new DateOnly(2026, 2, 28), IsPlayed: false, null, new DateTime(2026, 2, 28, 12, 0, 0, DateTimeKind.Utc))
                ]),
            [tmdbReadyId] = new(
                tmdbReadyId, "Andor", null, 2022, 46, "andor-img", null, "Continuing", "83867",
                [
                    new EpisodeSnapshot(Guid.NewGuid(), tmdbReadyId, 1, 12, "Rix Road", 55, new DateOnly(2022, 11, 23), IsPlayed: true, null, null)
                ]),
            [returningFutureId] = new(
                returningFutureId, "Slow Horses", null, 2022, 44, "sh-img", null, "Continuing", "95480",
                [
                    new EpisodeSnapshot(Guid.NewGuid(), returningFutureId, 4, 6, "S4 Finale", 45, new DateOnly(2024, 10, 9), IsPlayed: true, null, null)
                ]),
            [quietEndedId] = new(
                quietEndedId, "Arcane", null, 2021, 42, "arc-img", null, "Ended", null,
                [
                    new EpisodeSnapshot(Guid.NewGuid(), quietEndedId, 2, 9, "Finale", 45, new DateOnly(2024, 11, 23), IsPlayed: true, null, null)
                ])
        };

        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["83867"] = new(
                "83867", "Returning Series",
                NextEpisodeToAir: null,
                LastEpisodeToAir: new TmdbEpisodeInfo(2, 1, new DateOnly(2026, 3, 1), "S2 Premiere"),
                RecentAndUpcomingEpisodes: []),
            ["95480"] = new(
                "95480", "Returning Series",
                NextEpisodeToAir: new TmdbEpisodeInfo(5, 1, new DateOnly(2026, 5, 2), "S5E1"),
                LastEpisodeToAir: null,
                RecentAndUpcomingEpisodes: [])
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, new Dictionary<Guid, MovieSnapshot>(), tmdbMap,
            localToday: Monday, localHour: 20, tzOffsetMinutes: 0);

        Assert.Equal(2, result.WaitingNewSeasonCount);
        Assert.Equal(2, result.ReadyWaitingShows.Count);

        // Alphabetical order among ready waiting shows: Andor, The Bear
        Assert.Equal(tmdbReadyId, result.ReadyWaitingShows[0].SeriesId);
        Assert.Equal("Andor", result.ReadyWaitingShows[0].Title);
        Assert.Equal("andor-img", result.ReadyWaitingShows[0].ImageTag);
        Assert.True(result.ReadyWaitingShows[0].HasNewSeasonAvailable);
        Assert.Equal("S02E01", result.ReadyWaitingShows[0].NewEpisodeCode);
        Assert.Equal("Finished Season 1", result.ReadyWaitingShows[0].WaitingReason);

        Assert.Equal(jellyfinReadyId, result.ReadyWaitingShows[1].SeriesId);
        Assert.Equal("The Bear", result.ReadyWaitingShows[1].Title);
        Assert.Equal("bear-img", result.ReadyWaitingShows[1].ImageTag);
        Assert.True(result.ReadyWaitingShows[1].HasNewSeasonAvailable);
        Assert.Equal("S04E01", result.ReadyWaitingShows[1].NewEpisodeCode);
        Assert.Equal([1, 4], result.ReadyWaitingShows[1].Weekdays);
        Assert.Equal("Finished Season 3", result.ReadyWaitingShows[1].WaitingReason);
    }

    [Fact]
    public void ReadyWaitingShows_EmptyWhenNoWaitingShowsHaveNewSeason()
    {
        var waitingId = Guid.NewGuid();
        var plan = new WatchPlanData
        {
            Shows = [new TrackedShow { SeriesId = waitingId, Status = ShowStatus.Waiting }]
        };
        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [waitingId] = new(
                waitingId, "Slow Horses", null, 2022, 44, null, null, "Continuing", "95480",
                [new EpisodeSnapshot(Guid.NewGuid(), waitingId, 4, 6, "Finale", 45, new DateOnly(2024, 10, 9), IsPlayed: true, null, null)])
        };
        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["95480"] = new(
                "95480", "Returning Series",
                NextEpisodeToAir: new TmdbEpisodeInfo(5, 1, new DateOnly(2026, 6, 1), "S5E1"),
                LastEpisodeToAir: null,
                RecentAndUpcomingEpisodes: [])
        };

        var result = DayPlanResolver.Resolve(
            plan, seriesMap, new Dictionary<Guid, MovieSnapshot>(), tmdbMap,
            localToday: Monday, localHour: 20, tzOffsetMinutes: 0);

        Assert.Equal(0, result.WaitingNewSeasonCount);
        Assert.Empty(result.ReadyWaitingShows);
    }

    [Fact]
    public void ReadyWaitingShows_RespectsPersistentDismissedAlerts_AndReAlertsOnNewerEpisode()
    {
        var bearId = Guid.NewGuid();
        var plan = new WatchPlanData
        {
            Shows = [new TrackedShow { SeriesId = bearId, Status = ShowStatus.Waiting }]
        };
        plan.DismissWaitingAlert(bearId, "S04E01");

        var seriesMapS4 = new Dictionary<Guid, SeriesSnapshot>
        {
            [bearId] = new(
                bearId, "The Bear", null, 2022, 34, "bear-img", null, "Continuing", null,
                [
                    new EpisodeSnapshot(Guid.NewGuid(), bearId, 3, 10, "S3 Finale", 38, new DateOnly(2024, 6, 26), IsPlayed: true, null, null),
                    new EpisodeSnapshot(Guid.NewGuid(), bearId, 4, 1, "S4 Premiere", 35, new DateOnly(2026, 2, 28), IsPlayed: false, null, new DateTime(2026, 2, 28, 12, 0, 0, DateTimeKind.Utc))
                ])
        };

        var dismissedResult = DayPlanResolver.Resolve(
            plan, seriesMapS4, new Dictionary<Guid, MovieSnapshot>(), new Dictionary<string, TmdbShowInfo>(),
            localToday: Monday, localHour: 20, tzOffsetMinutes: 0);
        Assert.Equal(0, dismissedResult.WaitingNewSeasonCount);
        Assert.Empty(dismissedResult.ReadyWaitingShows);

        // When a newer season/episode (S05E01) arrives later, the banner alerts again automatically.
        var seriesMapS5 = new Dictionary<Guid, SeriesSnapshot>
        {
            [bearId] = new(
                bearId, "The Bear", null, 2022, 34, "bear-img", null, "Continuing", null,
                [
                    new EpisodeSnapshot(Guid.NewGuid(), bearId, 4, 10, "S4 Finale", 38, new DateOnly(2026, 6, 26), IsPlayed: true, null, null),
                    new EpisodeSnapshot(Guid.NewGuid(), bearId, 5, 1, "S5 Premiere", 35, new DateOnly(2026, 3, 1), IsPlayed: false, null, new DateTime(2026, 3, 1, 12, 0, 0, DateTimeKind.Utc))
                ])
        };

        var reAlertResult = DayPlanResolver.Resolve(
            plan, seriesMapS5, new Dictionary<Guid, MovieSnapshot>(), new Dictionary<string, TmdbShowInfo>(),
            localToday: Monday, localHour: 20, tzOffsetMinutes: 0);
        Assert.Equal(1, reAlertResult.WaitingNewSeasonCount);
        Assert.Equal("S05E01", Assert.Single(reAlertResult.ReadyWaitingShows).NewEpisodeCode);
    }

    [Fact]
    public void MoviesScheduled_ExcludesWatchedMoviesEvenWhenScheduledForToday()
    {
        var watchedTodayId = Guid.NewGuid();
        var unwatchedTodayId = Guid.NewGuid();
        var unwatchedTomorrowId = Guid.NewGuid();

        var scheduled = new List<ScheduledMovie>
        {
            new() { MovieId = watchedTodayId, Date = Monday, AddedAtUtc = new DateTime(2026, 3, 2, 10, 0, 0, DateTimeKind.Utc) },
            new() { MovieId = unwatchedTodayId, Date = Monday, AddedAtUtc = new DateTime(2026, 3, 2, 11, 0, 0, DateTimeKind.Utc) },
            new() { MovieId = unwatchedTomorrowId, Date = Monday.AddDays(1), AddedAtUtc = new DateTime(2026, 3, 2, 12, 0, 0, DateTimeKind.Utc) }
        };

        var snapshots = new Dictionary<Guid, MovieSnapshot>
        {
            [watchedTodayId] = new(watchedTodayId, "Watched Film", null, 2024, 110, "t1", IsPlayed: true, LastPlayedDateUtc: null),
            [unwatchedTodayId] = new(unwatchedTodayId, "Tonight Film", null, 2025, 105, "t2", IsPlayed: false, LastPlayedDateUtc: null),
            [unwatchedTomorrowId] = new(unwatchedTomorrowId, "Tomorrow Film", null, 2025, 120, "t3", IsPlayed: false, LastPlayedDateUtc: null)
        };

        var filtered = Jellyfin.Plugin.OnAir.Services.OnAirService.FilterActiveUnwatchedScheduledMovies(
            scheduled, snapshots, Monday);

        Assert.Equal(2, filtered.Count);
        Assert.DoesNotContain(filtered, m => m.MovieId == watchedTodayId);
        Assert.Contains(filtered, m => m.MovieId == unwatchedTodayId);
        Assert.Contains(filtered, m => m.MovieId == unwatchedTomorrowId);
    }
}
