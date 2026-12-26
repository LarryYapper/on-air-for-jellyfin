using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class WeekGridResolverTests
{
    private static readonly DateOnly Wednesday = new(2026, 3, 4); // Week: Mon Mar 2 .. Sun Mar 8

    [Fact]
    public void LibraryMode_MultiSlotSameDayAndRuntimeOverride_TotalsCalculatedCorrectly()
    {
        var showId = Guid.NewGuid();
        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = showId,
                    Mode = ShowMode.Library,
                    Status = ShowStatus.Active,
                    Weekdays = [1, 6], // Mon & Sat
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Morning, DayPart.Evening],
                        [6] = [DayPart.Afternoon]
                    },
                    RuntimeOverrideMinutes = 37
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new SeriesSnapshot(showId, "Andor", null, 2022, 48, "t", null, "Ended", null, [])
        };

        var result = WeekGridResolver.Resolve(
            plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        Assert.Equal(21, result.Cells.Count);

        var monMorning = result.Cells.Single(c => c.Weekday == 1 && c.DayPart == DayPart.Morning);
        var monEvening = result.Cells.Single(c => c.Weekday == 1 && c.DayPart == DayPart.Evening);
        var satAfternoon = result.Cells.Single(c => c.Weekday == 6 && c.DayPart == DayPart.Afternoon);

        Assert.Single(monMorning.Entries);
        Assert.Equal(37, monMorning.TotalRuntimeMinutes);
        Assert.Single(monEvening.Entries);
        Assert.Equal(37, monEvening.TotalRuntimeMinutes);
        Assert.Single(satAfternoon.Entries);
        Assert.Equal(37, satAfternoon.TotalRuntimeMinutes);
    }

    [Fact]
    public void AiringMode_ImmediateWithOffset_ShiftsAirWeekdayIncludingWrap()
    {
        var showId = Guid.NewGuid();
        // Episode airs Sunday Mar 1 -> with +2d offset lands on Tuesday Mar 3 (inside current week Mon Mar 2..Sun Mar 8)!
        var ep = new EpisodeSnapshot(
            Guid.NewGuid(), showId, 2, 1, "Premiere", 55, new DateOnly(2026, 3, 1),
            IsPlayed: false, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = showId,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [],
                    PreferredTimeOfDay = DayPart.Evening,
                    AirOffsetDays = 2
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new SeriesSnapshot(showId, "Silo", null, 2023, 50, "t", null, "Continuing", null, [ep])
        };

        var result = WeekGridResolver.Resolve(
            plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        var tueEvening = result.Cells.Single(c => c.Weekday == 2 && c.DayPart == DayPart.Evening);
        var entry = Assert.Single(tueEvening.Entries);
        Assert.False(entry.IsHiatus);
        Assert.Equal("S02E01", entry.EpisodeCode);
        Assert.Equal(55, tueEvening.TotalRuntimeMinutes);
    }

    [Fact]
    public void AiringMode_ConstrainedWeekdays_QueuesToFirstPreferredDayOnOrAfterRelease()
    {
        var showId = Guid.NewGuid();
        // Episode airs Wednesday Mar 4 + 1d offset = Thursday Mar 5.
        // User constrained show to Saturday Afternoon / Sunday Evening -> lands on Saturday Afternoon (Mar 7)!
        var ep = new EpisodeSnapshot(
            Guid.NewGuid(), showId, 1, 5, "Midseason", 48, new DateOnly(2026, 3, 4),
            IsPlayed: false, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = showId,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [6, 7],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [6] = [DayPart.Afternoon],
                        [7] = [DayPart.Evening]
                    },
                    AirOffsetDays = 1
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new SeriesSnapshot(showId, "Fallout", null, 2024, 52, "t", null, "Continuing", null, [ep])
        };

        var result = WeekGridResolver.Resolve(
            plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        var satAfternoon = result.Cells.Single(c => c.Weekday == 6 && c.DayPart == DayPart.Afternoon);
        var entry = Assert.Single(satAfternoon.Entries);
        Assert.False(entry.IsHiatus);
        Assert.Equal("S01E05", entry.EpisodeCode);
        Assert.Equal(48, satAfternoon.TotalRuntimeMinutes);

        // Sunday Evening should remain empty.
        var sunEvening = result.Cells.Single(c => c.Weekday == 7 && c.DayPart == DayPart.Evening);
        Assert.Empty(sunEvening.Entries);
    }

    [Fact]
    public void AiringMode_HiatusShow_ExcludedFromCellRuntimeAndIncludesNextAirDate()
    {
        var showId = Guid.NewGuid();
        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = showId,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [],
                    PreferredTimeOfDay = DayPart.Evening,
                    AirOffsetDays = 0
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new SeriesSnapshot(showId, "House of the Dragon", null, 2022, 60, "t", null, "Continuing", "94997", [])
        };

        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["94997"] = new TmdbShowInfo(
                "94997", "Returning Series",
                NextEpisodeToAir: new TmdbEpisodeInfo(3, 1, new DateOnly(2026, 6, 14), "Season 3 Premiere", 62), // Sunday
                LastEpisodeToAir: new TmdbEpisodeInfo(2, 8, new DateOnly(2024, 8, 4), "Finale", 65),
                RecentAndUpcomingEpisodes: [])
        };

        var result = WeekGridResolver.Resolve(plan, seriesMap, tmdbMap, Wednesday, tmdbConfigured: true);

        var sunEvening = result.Cells.Single(c => c.Weekday == 7 && c.DayPart == DayPart.Evening);
        var entry = Assert.Single(sunEvening.Entries);
        Assert.True(entry.IsHiatus);
        Assert.Equal("2026-06-14", entry.NextAirDate);
        // Critical: hiatus runtime MUST NOT count toward cell budget!
        Assert.Equal(0, sunEvening.TotalRuntimeMinutes);
    }

    [Fact]
    public void WaitingShows_NeverAppearOnWeeklyGrid()
    {
        var showId = Guid.NewGuid();
        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = showId,
                    Mode = ShowMode.Library,
                    Status = ShowStatus.Waiting,
                    Weekdays = [1, 3, 5],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Evening],
                        [3] = [DayPart.Evening],
                        [5] = [DayPart.Evening]
                    }
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new SeriesSnapshot(showId, "Shogun", null, 2024, 58, "t", null, "Continuing", null, [])
        };

        var result = WeekGridResolver.Resolve(
            plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        Assert.All(result.Cells, cell => Assert.Empty(cell.Entries));
        Assert.Empty(result.ActiveShows);
        var waiting = Assert.Single(result.WaitingShows);
        Assert.Equal([1, 3, 5], waiting.Weekdays); // Saved slots preserved!
    }

    [Fact]
    public void DailyBudgets_GeneralAndPerDayOverrides_ComputesDaySummariesExcludingHiatus()
    {
        var showA = Guid.NewGuid();
        var showB = Guid.NewGuid();
        var hiatusShow = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Preferences = new UserPreferences
            {
                DailyBudgets = new DailyBudgetPreferences
                {
                    DefaultMinutes = 90,
                    PerDayOverrides = new Dictionary<int, int>
                    {
                        [6] = 180 // Saturday has a higher 3h weekend daily limit
                    }
                }
            },
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = showA,
                    Mode = ShowMode.Library,
                    Status = ShowStatus.Active,
                    Weekdays = [1, 6],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [1] = [DayPart.Morning, DayPart.Evening], // 50 + 50 = 100m > 90m general limit -> over!
                        [6] = [DayPart.Morning, DayPart.Evening]  // 50 + 50 = 100m
                    }
                },
                new TrackedShow
                {
                    SeriesId = showB,
                    Mode = ShowMode.Library,
                    Status = ShowStatus.Active,
                    Weekdays = [6],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [6] = [DayPart.Evening] // +60m => Sat total = 160m <= 180m Sat override -> NOT over!
                    }
                },
                new TrackedShow
                {
                    SeriesId = hiatusShow,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [6],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [6] = [DayPart.Afternoon] }
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showA] = new SeriesSnapshot(showA, "Show A", null, 2024, 50, null, null, "Ended", null, []),
            [showB] = new SeriesSnapshot(showB, "Show B", null, 2024, 60, null, null, "Ended", null, []),
            [hiatusShow] = new SeriesSnapshot(hiatusShow, "Hiatus", null, 2024, 65, null, null, "Continuing", null, [])
        };

        var result = WeekGridResolver.Resolve(
            plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        Assert.Equal(7, result.DaySummaries.Count);

        var mon = result.DaySummaries.Single(d => d.Weekday == 1);
        Assert.Equal(100, mon.TotalRuntimeMinutes);
        Assert.Equal(90, mon.DailyBudgetMinutes);
        Assert.True(mon.IsOverBudget);

        var sat = result.DaySummaries.Single(d => d.Weekday == 6);
        Assert.Equal(160, sat.TotalRuntimeMinutes); // Hiatus 65m excluded!
        Assert.Equal(180, sat.DailyBudgetMinutes);
        Assert.False(sat.IsOverBudget);
    }
}
