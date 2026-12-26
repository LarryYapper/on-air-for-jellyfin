using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class AutoWaitingAndStatusTests
{
    private static readonly DateOnly Today = new(2026, 12, 26);

    [Fact]
    public void SeriesStatusHelper_DetectsEnded_FromJellyfinOrTmdb()
    {
        Assert.True(SeriesStatusHelper.IsEnded("Ended", null));
        Assert.True(SeriesStatusHelper.IsEnded("ended", "Returning Series"));
        Assert.True(SeriesStatusHelper.IsEnded(null, "Ended"));
        Assert.True(SeriesStatusHelper.IsEnded("Continuing", "Canceled"));
        Assert.False(SeriesStatusHelper.IsEnded("Continuing", "Returning Series"));
        Assert.False(SeriesStatusHelper.IsEnded(null, null));
    }

    [Fact]
    public void AutoWaiting_MovesContinuingShowToWaiting_WhenAllPublishedEpisodesWatched()
    {
        var seriesId = Guid.NewGuid();
        var show = new TrackedShow
        {
            SeriesId = seriesId,
            Mode = ShowMode.Library,
            Status = ShowStatus.Active,
            Weekdays = [2, 5]
        };

        var series = new SeriesSnapshot(
            seriesId,
            "Severance",
            null,
            2022,
            48,
            "tag",
            null,
            "Continuing",
            "95396",
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 2, 9, "The After Hours", 48, new DateOnly(2026, 12, 12), true, DateTime.UtcNow.AddDays(-7), null),
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 2, 10, "Cold Harbor", 52, new DateOnly(2026, 12, 19), true, DateTime.UtcNow, null)
            ],
            NextUpEpisode: null);

        var decision = AutoWaitingEvaluator.Evaluate(show, series, tmdbInfo: null, Today);

        Assert.True(decision.ShouldMoveToWaiting);
        Assert.Equal("Finished Season 2", decision.Reason);
        Assert.Equal(2, decision.PlayedRegularEpisodeCount);
    }

    [Fact]
    public void AutoWaiting_DoesNotMoveEndedShow()
    {
        var seriesId = Guid.NewGuid();
        var show = new TrackedShow { SeriesId = seriesId, Mode = ShowMode.Library, Status = ShowStatus.Active, Weekdays = [6] };
        var series = new SeriesSnapshot(
            seriesId,
            "Arrested Development",
            null,
            2003,
            22,
            "tag",
            null,
            "Ended",
            "4589",
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 5, 16, "The Fallout", 28, new DateOnly(2019, 3, 15), true, DateTime.UtcNow, null)
            ]);

        var decision = AutoWaitingEvaluator.Evaluate(show, series, null, Today);
        Assert.False(decision.ShouldMoveToWaiting);
    }

    [Fact]
    public void AutoWaiting_DoesNotMoveMidSeasonAiringShow_WhenNextSameSeasonEpisodeAirsSoon()
    {
        var seriesId = Guid.NewGuid();
        var show = new TrackedShow { SeriesId = seriesId, Mode = ShowMode.Airing, Status = ShowStatus.Active };
        var series = new SeriesSnapshot(
            seriesId,
            "The White Lotus",
            null,
            2021,
            58,
            "tag",
            null,
            "Continuing",
            "111803",
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 3, 4, "Hide or Seek", 58, new DateOnly(2026, 12, 20), true, DateTime.UtcNow, null)
            ]);

        var tmdb = new TmdbShowInfo(
            "111803",
            "Returning Series",
            NextEpisodeToAir: new TmdbEpisodeInfo(3, 5, new DateOnly(2026, 12, 27), "Full-Moon Party", 59),
            LastEpisodeToAir: new TmdbEpisodeInfo(3, 4, new DateOnly(2026, 12, 20), "Hide or Seek", 58),
            RecentAndUpcomingEpisodes: []);

        var decision = AutoWaitingEvaluator.Evaluate(show, series, tmdb, Today);
        Assert.False(decision.ShouldMoveToWaiting);
    }

    [Fact]
    public void AutoWaiting_MovesShowToWaiting_WhenNextEpisodeIsNextSeasonPremiere()
    {
        var seriesId = Guid.NewGuid();
        var show = new TrackedShow { SeriesId = seriesId, Mode = ShowMode.Airing, Status = ShowStatus.Active };
        var series = new SeriesSnapshot(
            seriesId,
            "Slow Horses",
            null,
            2022,
            45,
            "tag",
            null,
            "Continuing",
            "95480",
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 4, 6, "Hello Goodbye", 46, new DateOnly(2026, 12, 20), true, DateTime.UtcNow, null)
            ]);

        var tmdb = new TmdbShowInfo(
            "95480",
            "Returning Series",
            NextEpisodeToAir: new TmdbEpisodeInfo(5, 1, new DateOnly(2027, 4, 15), "Bad Dates", 45),
            LastEpisodeToAir: new TmdbEpisodeInfo(4, 6, new DateOnly(2026, 12, 20), "Hello Goodbye", 46),
            RecentAndUpcomingEpisodes: []);

        var decision = AutoWaitingEvaluator.Evaluate(show, series, tmdb, Today);
        Assert.True(decision.ShouldMoveToWaiting);
        Assert.Equal("Finished Season 4", decision.Reason);
    }

    [Fact]
    public void AutoWaiting_DoesNotMove_WhenTmdbHasAlreadyAiredUnwatchedEpisode()
    {
        var seriesId = Guid.NewGuid();
        var show = new TrackedShow { SeriesId = seriesId, Mode = ShowMode.Library, Status = ShowStatus.Active, Weekdays = [1] };
        var series = new SeriesSnapshot(
            seriesId,
            "The Bear",
            null,
            2022,
            34,
            "tag",
            null,
            "Continuing",
            "136315",
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 3, 9, "Apologies", 35, new DateOnly(2026, 12, 10), true, DateTime.UtcNow, null)
            ]);

        var tmdb = new TmdbShowInfo(
            "136315",
            "Returning Series",
            NextEpisodeToAir: null,
            LastEpisodeToAir: new TmdbEpisodeInfo(3, 10, new DateOnly(2026, 12, 17), "Forever", 42),
            RecentAndUpcomingEpisodes: []);

        var decision = AutoWaitingEvaluator.Evaluate(show, series, tmdb, Today);
        Assert.False(decision.ShouldMoveToWaiting);
    }

    [Fact]
    public void AutoWaiting_RespectsManualRestoreSuppression_UntilNewEpisodeWatched()
    {
        var seriesId = Guid.NewGuid();
        var show = new TrackedShow
        {
            SeriesId = seriesId,
            Mode = ShowMode.Library,
            Status = ShowStatus.Active,
            Weekdays = [3],
            AutoWaitingSuppressedAtPlayedCount = 2
        };

        var seriesSameCount = new SeriesSnapshot(
            seriesId,
            "Silo",
            null,
            2023,
            49,
            "tag",
            null,
            "Continuing",
            null,
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 2, 1, "The Engineer", 48, new DateOnly(2026, 12, 1), true, DateTime.UtcNow, null),
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 2, 2, "Order", 49, new DateOnly(2026, 12, 8), true, DateTime.UtcNow, null)
            ]);

        Assert.False(AutoWaitingEvaluator.Evaluate(show, seriesSameCount, null, Today).ShouldMoveToWaiting);

        var seriesAfterNewEp = seriesSameCount with
        {
            Episodes =
            [
                .. seriesSameCount.Episodes,
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 2, 3, "Solo", 50, new DateOnly(2026, 12, 15), true, DateTime.UtcNow, null)
            ]
        };

        Assert.True(AutoWaitingEvaluator.Evaluate(show, seriesAfterNewEp, null, Today).ShouldMoveToWaiting);
    }
}
