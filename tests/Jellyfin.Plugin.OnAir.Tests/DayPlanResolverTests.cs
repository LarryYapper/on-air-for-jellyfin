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
}
