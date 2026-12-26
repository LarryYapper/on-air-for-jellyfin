using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class WaitingShelfResolverTests
{
    private static readonly DateOnly Today = new(2026, 4, 15);

    [Fact]
    public void NewSeasonAvailable_DetectedFromJellyfinAndTmdb_BubblesToTopAndPreservesSlots()
    {
        var quietShowId = Guid.NewGuid();
        var jellyfinNewId = Guid.NewGuid();
        var tmdbNewId = Guid.NewGuid();
        var returningSoonId = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = quietShowId,
                    Status = ShowStatus.Waiting,
                    Weekdays = [2],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [2] = [DayPart.Evening] }
                },
                new TrackedShow
                {
                    SeriesId = returningSoonId,
                    Status = ShowStatus.Waiting,
                    Weekdays = [5],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [5] = [DayPart.Evening] }
                },
                new TrackedShow
                {
                    SeriesId = jellyfinNewId,
                    Status = ShowStatus.Waiting,
                    Weekdays = [1, 4],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Morning, DayPart.Evening],
                        [4] = [DayPart.Evening]
                    },
                    WaitingSinceUtc = new DateTime(2026, 1, 1, 0, 0, 0, DateTimeKind.Utc)
                },
                new TrackedShow
                {
                    SeriesId = tmdbNewId,
                    Status = ShowStatus.Waiting,
                    Weekdays = [7],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [7] = [DayPart.Afternoon] }
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [quietShowId] = new SeriesSnapshot(quietShowId, "Arcane", null, 2021, 42, null, null, "Ended", null,
                [new EpisodeSnapshot(Guid.NewGuid(), quietShowId, 2, 9, "Finale", 45, new DateOnly(2024, 11, 23), IsPlayed: true, null, null)]),
            [returningSoonId] = new SeriesSnapshot(returningSoonId, "Slow Horses", null, 2022, 44, null, null, "Continuing", "95480",
                [new EpisodeSnapshot(Guid.NewGuid(), returningSoonId, 4, 6, "S4 Finale", 45, new DateOnly(2024, 10, 9), IsPlayed: true, null, null)]),
            [jellyfinNewId] = new SeriesSnapshot(jellyfinNewId, "The Bear", null, 2022, 34, null, null, "Continuing", null,
                [
                    new EpisodeSnapshot(Guid.NewGuid(), jellyfinNewId, 3, 10, "S3 Finale", 38, new DateOnly(2024, 6, 26), IsPlayed: true, null, null),
                    new EpisodeSnapshot(Guid.NewGuid(), jellyfinNewId, 4, 1, "S4 Premiere", 35, new DateOnly(2026, 4, 10), IsPlayed: false, null, new DateTime(2026, 4, 11, 0, 0, 0, DateTimeKind.Utc))
                ]),
            [tmdbNewId] = new SeriesSnapshot(tmdbNewId, "Andor", null, 2022, 46, null, null, "Continuing", "83867",
                [new EpisodeSnapshot(Guid.NewGuid(), tmdbNewId, 1, 12, "Rix Road", 55, new DateOnly(2022, 11, 23), IsPlayed: true, null, null)])
        };

        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["95480"] = new TmdbShowInfo(
                "95480", "Returning Series",
                NextEpisodeToAir: new TmdbEpisodeInfo(5, 1, new DateOnly(2026, 5, 2), "S5E1"),
                LastEpisodeToAir: null,
                RecentAndUpcomingEpisodes: []),
            ["83867"] = new TmdbShowInfo(
                "83867", "Returning Series",
                NextEpisodeToAir: null,
                LastEpisodeToAir: new TmdbEpisodeInfo(2, 1, new DateOnly(2026, 4, 14), "S2 Premiere"),
                RecentAndUpcomingEpisodes: [])
        };

        var waiting = WaitingShelfResolver.Resolve(plan, seriesMap, tmdbMap, Today);

        Assert.Equal(4, waiting.Count);

        // Top 2 must be the new-season-available shows (alphabetical tiebreak: Andor, The Bear).
        Assert.True(waiting[0].HasNewSeasonAvailable);
        Assert.Equal("Andor", waiting[0].Title);
        Assert.Equal("S02E01", waiting[0].NewEpisodeCode);

        Assert.True(waiting[1].HasNewSeasonAvailable);
        Assert.Equal("The Bear", waiting[1].Title);
        Assert.Equal("S04E01", waiting[1].NewEpisodeCode);
        Assert.Equal([1, 4], waiting[1].Weekdays);
        Assert.Equal([DayPart.Morning, DayPart.Evening], waiting[1].WeekdayTimeSlots[1]);

        // 3rd: Slow Horses (known upcoming return date)
        Assert.False(waiting[2].HasNewSeasonAvailable);
        Assert.Equal("Slow Horses", waiting[2].Title);
        Assert.Equal("2026-05-02", waiting[2].NextAirDate);

        // 4th: Arcane (no known return date)
        Assert.False(waiting[3].HasNewSeasonAvailable);
        Assert.Equal("Arcane", waiting[3].Title);
        Assert.Null(waiting[3].NextAirDate);
    }
}
