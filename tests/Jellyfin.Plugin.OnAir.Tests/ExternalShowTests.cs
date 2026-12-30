using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class ExternalShowTests
{
    [Fact]
    public void ExternalLibraryShow_ResolvesInDayPlanAndWeekGrid_AndMarksWatchedToday()
    {
        var seriesId = Guid.NewGuid();
        var today = new DateOnly(2026, 12, 30); // Wednesday (IsoWeekday = 3)
        var tomorrow = today.AddDays(1);        // Thursday (IsoWeekday = 4)

        var show = new TrackedShow
        {
            SeriesId = seriesId,
            Mode = ShowMode.Library,
            Status = ShowStatus.Active,
            Weekdays = new List<int> { 3, 4 },
            WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
            {
                [3] = new List<DayPart> { DayPart.Evening },
                [4] = new List<DayPart> { DayPart.Evening }
            },
            PreferredTimeOfDay = DayPart.Evening,
            RuntimeOverrideMinutes = 52,
            IsExternal = true,
            ExternalTitle = "Most!",
            ExternalService = "iVysílání",
            ExternalUrl = "https://www.ceskatelevize.cz/porady/11412378947-most/",
            ExternalPosterUrl = "https://image.tmdb.org/t/p/w342/most.jpg",
            ExternalCurrentSeason = 1,
            ExternalCurrentEpisode = 3
        };

        var plan = new WatchPlanData { Shows = new List<TrackedShow> { show } };
        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = SeriesSnapshot.FromExternalShow(show, today)
        };

        var dayRes = DayPlanResolver.Resolve(
            plan,
            seriesMap,
            new Dictionary<Guid, MovieSnapshot>(),
            new Dictionary<string, TmdbShowInfo>(),
            today,
            localHour: 20,
            tzOffsetMinutes: 60);

        var todayItem = Assert.Single(dayRes.Today.Items);
        Assert.True(todayItem.IsExternal);
        Assert.Equal("Most!", todayItem.Title);
        Assert.Equal("iVysílání", todayItem.ExternalService);
        Assert.Equal("https://www.ceskatelevize.cz/porady/11412378947-most/", todayItem.ExternalUrl);
        Assert.Equal("https://image.tmdb.org/t/p/w342/most.jpg", todayItem.ExternalPosterUrl);
        Assert.Equal("S01E03", todayItem.EpisodeCode);
        Assert.False(todayItem.IsCompleted);

        var tomorrowItem = Assert.Single(dayRes.Tomorrow.Items);
        Assert.Equal("S01E04", tomorrowItem.EpisodeCode);
        Assert.False(tomorrowItem.IsCompleted);

        // Simulate marking watched today (episode counter advances to 4, ExternalLastWatchedDate = today)
        show.ExternalCurrentEpisode = 4;
        show.ExternalLastWatchedDate = today.ToString("yyyy-MM-dd");
        seriesMap[seriesId] = SeriesSnapshot.FromExternalShow(show, today);

        var afterWatch = DayPlanResolver.Resolve(
            plan,
            seriesMap,
            new Dictionary<Guid, MovieSnapshot>(),
            new Dictionary<string, TmdbShowInfo>(),
            today,
            localHour: 20,
            tzOffsetMinutes: 60);

        var watchedToday = Assert.Single(afterWatch.Today.Items);
        Assert.True(watchedToday.IsCompleted);
        Assert.Equal("S01E03", watchedToday.EpisodeCode);

        var nextTomorrow = Assert.Single(afterWatch.Tomorrow.Items);
        Assert.False(nextTomorrow.IsCompleted);
        Assert.Equal("S01E04", nextTomorrow.EpisodeCode);

        // WeekGridResolver includes external metadata & runtime
        var weekRes = WeekGridResolver.Resolve(
            plan,
            seriesMap,
            new Dictionary<string, TmdbShowInfo>(),
            today,
            tmdbConfigured: true);

        var wedCell = weekRes.Cells.Single(c => c.Weekday == 3 && c.DayPart == DayPart.Evening);
        var entry = Assert.Single(wedCell.Entries);
        Assert.True(entry.IsExternal);
        Assert.Equal("iVysílání", entry.ExternalService);
        Assert.Equal(52, wedCell.TotalRuntimeMinutes);
    }

    [Fact]
    public void ExternalWaitingShow_OnlyTriggersNewSeasonFromTmdb_NotSyntheticEpisodes()
    {
        var seriesId = Guid.NewGuid();
        var today = new DateOnly(2026, 12, 30);

        var show = new TrackedShow
        {
            SeriesId = seriesId,
            Mode = ShowMode.Airing,
            Status = ShowStatus.Waiting,
            IsExternal = true,
            ExternalTitle = "Doctor Who",
            ExternalService = "BBC iPlayer",
            ExternalTmdbId = "57243",
            ExternalCurrentSeason = 2,
            ExternalCurrentEpisode = 1
        };

        var plan = new WatchPlanData { Shows = new List<TrackedShow> { show } };
        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [seriesId] = SeriesSnapshot.FromExternalShow(show, today)
        };

        // Without TMDB data, synthetic episode must NOT falsely trigger "New season available!"
        var waitingNoTmdb = WaitingShelfResolver.Resolve(
            plan,
            seriesMap,
            new Dictionary<string, TmdbShowInfo>(),
            today);
        var w1 = Assert.Single(waitingNoTmdb);
        Assert.False(w1.HasNewSeasonAvailable);

        // With TMDB reporting S02E01 aired today, it SHOULD trigger "New season available!"
        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["57243"] = new TmdbShowInfo(
                TmdbId: "57243",
                Status: "Returning Series",
                NextEpisodeToAir: null,
                LastEpisodeToAir: new TmdbEpisodeInfo(2, 1, today, "Season 2 Premiere", 50),
                RecentAndUpcomingEpisodes: new[] { new TmdbEpisodeInfo(2, 1, today, "Season 2 Premiere", 50) })
        };

        var waitingWithTmdb = WaitingShelfResolver.Resolve(plan, seriesMap, tmdbMap, today);
        var w2 = Assert.Single(waitingWithTmdb);
        Assert.True(w2.HasNewSeasonAvailable);
        Assert.Equal("S02E01", w2.NewEpisodeCode);
        Assert.True(w2.IsExternal);
        Assert.Equal("BBC iPlayer", w2.ExternalService);
    }
}
