using Jellyfin.Plugin.OnAir.Scheduling;

namespace Jellyfin.Plugin.OnAir.Models;

/// <summary>
/// Pure snapshot of a Jellyfin TV episode used by the scheduling engine.
/// </summary>
public sealed record EpisodeSnapshot(
    Guid EpisodeId,
    Guid SeriesId,
    int SeasonNumber,
    int EpisodeNumber,
    string Name,
    int? RuntimeMinutes,
    DateOnly? PremiereDate,
    bool IsPlayed,
    DateTime? LastPlayedDateUtc,
    DateTime? DateCreatedUtc,
    bool IsMissing = false,
    string? ImageTag = null,
    string? Overview = null,
    long PlaybackPositionTicks = 0,
    int? PlaybackProgressPercent = null);

/// <summary>
/// Pure snapshot of a Jellyfin TV series and its regular-season episodes.
/// </summary>
public sealed record SeriesSnapshot(
    Guid SeriesId,
    string Name,
    string? OriginalTitle,
    int? ProductionYear,
    int DefaultEpisodeRuntimeMinutes,
    string? PrimaryImageTag,
    string? BackdropImageTag,
    string? SeriesStatus,
    string? TmdbId,
    IReadOnlyList<EpisodeSnapshot> Episodes,
    EpisodeSnapshot? NextUpEpisode = null,
    IReadOnlyList<IsoWeekday>? AirDays = null,
    bool IsExternal = false,
    string? ExternalService = null,
    string? ExternalUrl = null,
    string? ExternalPosterUrl = null)
{
    public string GetDisplayTitle(TitleDisplayMode mode)
    {
        if (mode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(OriginalTitle))
        {
            return OriginalTitle;
        }

        return Name;
    }

    /// <summary>
    /// Synthesizes a virtual <see cref="SeriesSnapshot"/> for an external (non-Jellyfin) show
    /// so the entire scheduling, airing, waiting-shelf, and day-plan pipeline handles it natively.
    /// </summary>
    public static SeriesSnapshot FromExternalShow(TrackedShow show, DateOnly localToday)
    {
        var season = Math.Max(1, show.ExternalCurrentSeason);
        var episode = Math.Max(1, show.ExternalCurrentEpisode);
        var runtime = show.RuntimeOverrideMinutes is > 0 ? show.RuntimeOverrideMinutes.Value : 45;
        var todayIso = localToday.ToString("yyyy-MM-dd");
        var watchedToday = string.Equals(show.ExternalLastWatchedDate, todayIso, StringComparison.Ordinal);

        var episodes = new List<EpisodeSnapshot>(2);
        if (watchedToday)
        {
            var watchedEpNum = Math.Max(1, episode - 1);
            episodes.Add(new EpisodeSnapshot(
                EpisodeId: show.SeriesId,
                SeriesId: show.SeriesId,
                SeasonNumber: season,
                EpisodeNumber: watchedEpNum,
                Name: show.ExternalService ?? "External",
                RuntimeMinutes: runtime,
                PremiereDate: null,
                IsPlayed: true,
                LastPlayedDateUtc: new DateTime(localToday.Year, localToday.Month, localToday.Day, 12, 0, 0, DateTimeKind.Utc),
                DateCreatedUtc: show.AddedAtUtc));

            episodes.Add(new EpisodeSnapshot(
                EpisodeId: show.SeriesId,
                SeriesId: show.SeriesId,
                SeasonNumber: season,
                EpisodeNumber: episode,
                Name: show.ExternalService ?? "External",
                RuntimeMinutes: runtime,
                PremiereDate: null,
                IsPlayed: false,
                LastPlayedDateUtc: null,
                DateCreatedUtc: show.AddedAtUtc));
        }
        else
        {
            episodes.Add(new EpisodeSnapshot(
                EpisodeId: show.SeriesId,
                SeriesId: show.SeriesId,
                SeasonNumber: season,
                EpisodeNumber: episode,
                Name: show.ExternalService ?? "External",
                RuntimeMinutes: runtime,
                PremiereDate: null,
                IsPlayed: false,
                LastPlayedDateUtc: null,
                DateCreatedUtc: show.AddedAtUtc));

            episodes.Add(new EpisodeSnapshot(
                EpisodeId: show.SeriesId,
                SeriesId: show.SeriesId,
                SeasonNumber: season,
                EpisodeNumber: episode + 1,
                Name: show.ExternalService ?? "External",
                RuntimeMinutes: runtime,
                PremiereDate: null,
                IsPlayed: false,
                LastPlayedDateUtc: null,
                DateCreatedUtc: show.AddedAtUtc));
        }

        return new SeriesSnapshot(
            SeriesId: show.SeriesId,
            Name: string.IsNullOrWhiteSpace(show.ExternalTitle) ? "External Show" : show.ExternalTitle.Trim(),
            OriginalTitle: null,
            ProductionYear: null,
            DefaultEpisodeRuntimeMinutes: runtime,
            PrimaryImageTag: null,
            BackdropImageTag: null,
            SeriesStatus: string.IsNullOrWhiteSpace(show.ExternalStatus) ? "Continuing" : show.ExternalStatus.Trim(),
            TmdbId: string.IsNullOrWhiteSpace(show.ExternalTmdbId) ? null : show.ExternalTmdbId.Trim(),
            Episodes: episodes,
            NextUpEpisode: episodes.FirstOrDefault(e => !e.IsPlayed),
            AirDays: null,
            IsExternal: true,
            ExternalService: string.IsNullOrWhiteSpace(show.ExternalService) ? "External" : show.ExternalService.Trim(),
            ExternalUrl: string.IsNullOrWhiteSpace(show.ExternalUrl) ? null : show.ExternalUrl.Trim(),
            ExternalPosterUrl: string.IsNullOrWhiteSpace(show.ExternalPosterUrl) ? null : show.ExternalPosterUrl.Trim());
    }
}

/// <summary>
/// Pure snapshot of a TMDB episode air date entry.
/// </summary>
public sealed record TmdbEpisodeInfo(
    int SeasonNumber,
    int EpisodeNumber,
    DateOnly AirDate,
    string? Name = null,
    int? RuntimeMinutes = null);

/// <summary>
/// Pure snapshot of cached TMDB show metadata used for airing and waiting-shelf detection.
/// </summary>
public sealed record TmdbShowInfo(
    string TmdbId,
    string? Status,
    TmdbEpisodeInfo? NextEpisodeToAir,
    TmdbEpisodeInfo? LastEpisodeToAir,
    IReadOnlyList<TmdbEpisodeInfo> RecentAndUpcomingEpisodes);

/// <summary>
/// Pure snapshot of a Jellyfin movie.
/// </summary>
public sealed record MovieSnapshot(
    Guid MovieId,
    string Name,
    string? OriginalTitle,
    int? ProductionYear,
    int RuntimeMinutes,
    string? PrimaryImageTag,
    bool IsPlayed,
    DateTime? LastPlayedDateUtc,
    string? BackdropImageTag = null,
    string? Overview = null,
    long PlaybackPositionTicks = 0,
    int? PlaybackProgressPercent = null)
{
    public string GetDisplayTitle(TitleDisplayMode mode)
    {
        if (mode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(OriginalTitle))
        {
            return OriginalTitle;
        }

        return Name;
    }
}
