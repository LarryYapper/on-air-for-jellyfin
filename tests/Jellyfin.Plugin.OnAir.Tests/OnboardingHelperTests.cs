using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public class OnboardingHelperTests
{
    private static readonly DateOnly Today = new(2026, 12, 26); // Saturday (ISO 6)

    [Fact]
    public void ClassifyShowCandidate_DetectsActivelyAiringShowFromTmdb()
    {
        var seriesId = Guid.NewGuid();
        var series = new SeriesSnapshot(
            SeriesId: seriesId,
            Name: "The White Lotus",
            OriginalTitle: null,
            ProductionYear: 2021,
            DefaultEpisodeRuntimeMinutes: 58,
            PrimaryImageTag: "img",
            BackdropImageTag: null,
            SeriesStatus: "Continuing",
            TmdbId: "111803",
            Episodes:
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 3, 4, "Ep 4", 58, new DateOnly(2026, 12, 20), false, null, null, false, null)
            ],
            NextUpEpisode: null);

        var tmdb = new TmdbShowInfo(
            TmdbId: "111803",
            Status: "Returning Series",
            NextEpisodeToAir: new TmdbEpisodeInfo(3, 5, new DateOnly(2026, 12, 27), "Ep 5", 58), // Sunday (ISO 7)
            LastEpisodeToAir: new TmdbEpisodeInfo(3, 4, new DateOnly(2026, 12, 20), "Ep 4", 58),
            RecentAndUpcomingEpisodes: []);

        var dto = OnboardingHelper.ClassifyShowCandidate(
            series,
            tmdb,
            source: "continueWatching",
            resumePercent: 25,
            alreadyTracked: false,
            titleMode: TitleDisplayMode.Localized,
            localToday: Today);

        Assert.True(dto.IsAiringNow);
        Assert.Equal(7, dto.DetectedAirWeekday);
        Assert.Equal("2026-12-27", dto.NextAirDate);
        Assert.Equal("airing", dto.SuggestedAction);
        Assert.Equal("S03E04", dto.NextEpisodeCode);
        Assert.Equal(25, dto.ResumePercent);
    }

    [Fact]
    public void ClassifyShowCandidate_SuggestsWaitingForCaughtUpReturningShow()
    {
        var seriesId = Guid.NewGuid();
        var series = new SeriesSnapshot(
            SeriesId: seriesId,
            Name: "Shogun",
            OriginalTitle: "将軍",
            ProductionYear: 2024,
            DefaultEpisodeRuntimeMinutes: 58,
            PrimaryImageTag: "img",
            BackdropImageTag: null,
            SeriesStatus: "Continuing",
            TmdbId: "126308",
            Episodes:
            [
                new EpisodeSnapshot(Guid.NewGuid(), seriesId, 1, 10, "A Dream of a Dream", 60, new DateOnly(2024, 4, 23), true, DateTime.UtcNow.AddDays(-5), null, false, null)
            ],
            NextUpEpisode: null);

        var tmdb = new TmdbShowInfo(
            TmdbId: "126308",
            Status: "Returning Series",
            NextEpisodeToAir: new TmdbEpisodeInfo(2, 1, new DateOnly(2027, 4, 12), "Premiere", 60),
            LastEpisodeToAir: new TmdbEpisodeInfo(1, 10, new DateOnly(2024, 4, 23), "Finale", 60),
            RecentAndUpcomingEpisodes: []);

        var dto = OnboardingHelper.ClassifyShowCandidate(
            series,
            tmdb,
            source: "caughtUp",
            resumePercent: null,
            alreadyTracked: false,
            titleMode: TitleDisplayMode.Original,
            localToday: Today);

        Assert.False(dto.IsAiringNow);
        Assert.Equal("waiting", dto.SuggestedAction);
        Assert.Equal("2027-04-12", dto.NextAirDate);
        Assert.Equal("将軍", dto.Title);
    }

    [Fact]
    public void ClassifyShowCandidate_SuggestsLibraryForEndedSeries()
    {
        var seriesId = Guid.NewGuid();
        var ep = new EpisodeSnapshot(Guid.NewGuid(), seriesId, 1, 4, "For the Children", 34, new DateOnly(2020, 8, 21), false, null, null, false, null);
        var series = new SeriesSnapshot(
            SeriesId: seriesId,
            Name: "Ted Lasso",
            OriginalTitle: null,
            ProductionYear: 2020,
            DefaultEpisodeRuntimeMinutes: 34,
            PrimaryImageTag: "img",
            BackdropImageTag: null,
            SeriesStatus: "Ended",
            TmdbId: "97546",
            Episodes: [ep],
            NextUpEpisode: ep);

        var dto = OnboardingHelper.ClassifyShowCandidate(
            series,
            tmdb: null,
            source: "nextUp",
            resumePercent: null,
            alreadyTracked: false,
            titleMode: TitleDisplayMode.Localized,
            localToday: Today);

        Assert.False(dto.IsAiringNow);
        Assert.False(dto.IsContinuing);
        Assert.Equal("library", dto.SuggestedAction);
        Assert.Equal("S01E04", dto.NextEpisodeCode);
    }
}
