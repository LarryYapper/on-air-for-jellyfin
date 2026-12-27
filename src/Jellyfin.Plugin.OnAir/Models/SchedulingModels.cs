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
    IReadOnlyList<IsoWeekday>? AirDays = null)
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
