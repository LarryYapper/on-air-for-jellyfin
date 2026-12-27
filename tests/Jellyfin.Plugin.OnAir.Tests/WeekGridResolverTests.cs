using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Services;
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

    [Fact]
    public void AiringMode_HiatusWithAirOffset_SaturdayNextAirDatePlusOneLandsOnSunday()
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
                    AirOffsetDays = 1 // Saturday + 1d -> Sunday
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new(showId, "Saturday Night Live UK", null, 2026, 60, "t", null, "Continuing", "999001", [])
        };

        var tmdbMap = new Dictionary<string, TmdbShowInfo>
        {
            ["999001"] = new(
                "999001", "Returning Series",
                NextEpisodeToAir: new TmdbEpisodeInfo(1, 5, new DateOnly(2026, 3, 14), "Episode 5", 60), // Saturday next week
                LastEpisodeToAir: null,
                RecentAndUpcomingEpisodes: [])
        };

        var result = WeekGridResolver.Resolve(plan, seriesMap, tmdbMap, Wednesday, tmdbConfigured: true);

        var satEvening = result.Cells.Single(c => c.Weekday == 6 && c.DayPart == DayPart.Evening);
        Assert.Empty(satEvening.Entries);

        var sunEvening = result.Cells.Single(c => c.Weekday == 7 && c.DayPart == DayPart.Evening);
        var entry = Assert.Single(sunEvening.Entries);
        Assert.True(entry.IsHiatus);
        Assert.Equal("2026-03-14", entry.NextAirDate);
        Assert.Equal(0, sunEvening.TotalRuntimeMinutes);
    }

    [Fact]
    public void AiringMode_HiatusWithAirOffset_SeriesAirDaysSaturdayPlusOneLandsOnSunday()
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
                    AirOffsetDays = 1
                }
            ]
        };

        // No TMDB info and no episodes yet, only Jellyfin Series.AirDays = Saturday.
        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [showId] = new(
                showId, "SNL UK", null, 2026, 60, "t", null, "Continuing", null, [],
                NextUpEpisode: null,
                AirDays: [IsoWeekday.Saturday])
        };

        var result = WeekGridResolver.Resolve(plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        var satEvening = result.Cells.Single(c => c.Weekday == 6 && c.DayPart == DayPart.Evening);
        Assert.Empty(satEvening.Entries);

        var sunEvening = result.Cells.Single(c => c.Weekday == 7 && c.DayPart == DayPart.Evening);
        var entry = Assert.Single(sunEvening.Entries);
        Assert.True(entry.IsHiatus);
    }

    [Fact]
    public void AiringMode_HiatusWithAirOffset_MostRecentPastAndConstrainedSatSun_LandsOnSunday()
    {
        var immediateShowId = Guid.NewGuid();
        var constrainedShowId = Guid.NewGuid();

        var pastSatEp = new EpisodeSnapshot(
            Guid.NewGuid(), immediateShowId, 51, 12, "Past Ep", 60, new DateOnly(2026, 2, 21), // Saturday
            IsPlayed: true, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var constrainedPastSatEp = new EpisodeSnapshot(
            Guid.NewGuid(), constrainedShowId, 1, 4, "Past Ep", 60, new DateOnly(2026, 2, 21), // Saturday
            IsPlayed: true, LastPlayedDateUtc: null, DateCreatedUtc: null);

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = immediateShowId,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [],
                    PreferredTimeOfDay = DayPart.Evening,
                    AirOffsetDays = 1
                },
                new TrackedShow
                {
                    SeriesId = constrainedShowId,
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Active,
                    Weekdays = [6, 7],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                    {
                        [6] = [DayPart.Evening],
                        [7] = [DayPart.Afternoon]
                    },
                    AirOffsetDays = 1
                }
            ]
        };

        var seriesMap = new Dictionary<Guid, SeriesSnapshot>
        {
            [immediateShowId] = new(immediateShowId, "SNL US", null, 1975, 60, "t", null, "Continuing", null, [pastSatEp]),
            [constrainedShowId] = new(constrainedShowId, "SNL UK Constrained", null, 2026, 60, "t", null, "Continuing", null, [constrainedPastSatEp])
        };

        var result = WeekGridResolver.Resolve(plan, seriesMap, new Dictionary<string, TmdbShowInfo>(), Wednesday, tmdbConfigured: false);

        // Immediate mode: Saturday + 1d -> Sunday Evening
        var sunEvening = result.Cells.Single(c => c.Weekday == 7 && c.DayPart == DayPart.Evening);
        var immEntry = Assert.Single(sunEvening.Entries);
        Assert.Equal(immediateShowId, immEntry.SeriesId);
        Assert.True(immEntry.IsHiatus);

        // Constrained [Sat, Sun] with Saturday + 1d -> Sunday Afternoon (NOT Saturday!)
        var sunAfternoon = result.Cells.Single(c => c.Weekday == 7 && c.DayPart == DayPart.Afternoon);
        var conEntry = Assert.Single(sunAfternoon.Entries);
        Assert.Equal(constrainedShowId, conEntry.SeriesId);
        Assert.True(conEntry.IsHiatus);
    }

    [Fact]
    public void AiringMode_DefaultImmediate_NewAndSwitchedShowsClearWeekdaysUnlessExplicitlyConstrained()
    {
        var newShowId = Guid.NewGuid();
        var switchedShowId = Guid.NewGuid();
        var explicitConstrainedId = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Shows =
            [
                new TrackedShow
                {
                    SeriesId = switchedShowId,
                    Mode = ShowMode.Library,
                    Status = ShowStatus.Active,
                    Weekdays = [6],
                    WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [6] = [DayPart.Evening] },
                    PreferredTimeOfDay = DayPart.Evening
                }
            ]
        };

        // 1. Newly added Airing show dragged onto Saturday -> defaults to empty Weekdays (On air day).
        OnAirService.ApplyUpsertShowToPlan(
            plan,
            newShowId,
            new UpsertShowRequestDto
            {
                Mode = ShowMode.Airing,
                Status = ShowStatus.Active,
                Weekdays = [6],
                WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [6] = [DayPart.Evening] },
                PreferredTimeOfDay = DayPart.Evening,
                AirOffsetDays = 1
            },
            ShowMode.Airing);

        var newShow = Assert.Single(plan.Shows, s => s.SeriesId == newShowId);
        Assert.Empty(newShow.Weekdays);
        Assert.Empty(newShow.WeekdayTimeSlots);
        Assert.Equal(1, newShow.AirOffsetDays);

        // 2. Existing Library show switched to Airing -> clears old Library weekdays to Immediate by default.
        OnAirService.ApplyUpsertShowToPlan(
            plan,
            switchedShowId,
            new UpsertShowRequestDto
            {
                Mode = ShowMode.Airing,
                Status = ShowStatus.Active,
                Weekdays = [6],
                WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [6] = [DayPart.Evening] },
                PreferredTimeOfDay = DayPart.Evening,
                AirOffsetDays = 1
            },
            ShowMode.Airing);

        var switchedShow = Assert.Single(plan.Shows, s => s.SeriesId == switchedShowId);
        Assert.Empty(switchedShow.Weekdays);
        Assert.Empty(switchedShow.WeekdayTimeSlots);

        // 3. Already-Airing show explicitly choosing "Hold for days" preserves chosen weekdays.
        OnAirService.ApplyUpsertShowToPlan(
            plan,
            switchedShowId,
            new UpsertShowRequestDto
            {
                Mode = ShowMode.Airing,
                Status = ShowStatus.Active,
                Weekdays = [6, 7],
                WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                {
                    [6] = [DayPart.Evening],
                    [7] = [DayPart.Evening]
                },
                PreferredTimeOfDay = DayPart.Evening,
                AirOffsetDays = 1
            },
            ShowMode.Airing);

        Assert.Equal([6, 7], switchedShow.Weekdays);

        // 4. New Airing show with explicit ConstrainAiringWeekdays = true preserves chosen weekdays.
        OnAirService.ApplyUpsertShowToPlan(
            plan,
            explicitConstrainedId,
            new UpsertShowRequestDto
            {
                Mode = ShowMode.Airing,
                Status = ShowStatus.Active,
                Weekdays = [5, 6],
                WeekdayTimeSlots = new Dictionary<int, List<DayPart>>
                {
                    [5] = [DayPart.Evening],
                    [6] = [DayPart.Evening]
                },
                PreferredTimeOfDay = DayPart.Evening,
                ConstrainAiringWeekdays = true
            },
            ShowMode.Airing);

        var explicitShow = Assert.Single(plan.Shows, s => s.SeriesId == explicitConstrainedId);
        Assert.Equal([5, 6], explicitShow.Weekdays);
    }
}
