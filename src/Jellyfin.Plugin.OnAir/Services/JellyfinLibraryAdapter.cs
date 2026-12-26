using Jellyfin.Data.Enums;
using Jellyfin.Plugin.OnAir.Models;
using MediaBrowser.Controller.Dto;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using MediaBrowser.Controller.TV;
using MediaBrowser.Model.Entities;
using MediaBrowser.Model.Querying;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Thin adapter translating Jellyfin's ILibraryManager, IUserManager, IUserDataManager,
/// and ITVSeriesManager into pure domain snapshots for On Air's scheduling engine.
/// </summary>
public sealed class JellyfinLibraryAdapter
{
    private const int FallbackEpisodeRuntimeMinutes = 42;
    private const int FallbackMovieRuntimeMinutes = 110;

    private readonly ILibraryManager _libraryManager;
    private readonly IUserManager _userManager;
    private readonly IUserDataManager _userDataManager;
    private readonly ITVSeriesManager _tvSeriesManager;

    public JellyfinLibraryAdapter(
        ILibraryManager libraryManager,
        IUserManager userManager,
        IUserDataManager userDataManager,
        ITVSeriesManager tvSeriesManager)
    {
        _libraryManager = libraryManager;
        _userManager = userManager;
        _userDataManager = userDataManager;
        _tvSeriesManager = tvSeriesManager;
    }

    public JellyfinUser? GetUser(Guid userId) => _userManager.GetUserById(userId);

    /// <summary>
    /// Builds full SeriesSnapshots (including regular episodes and NextUp) for a set of tracked series IDs.
    /// </summary>
    public Dictionary<Guid, SeriesSnapshot> GetSeriesSnapshots(JellyfinUser user, IEnumerable<Guid> seriesIds)
    {
        var ids = seriesIds.Distinct().ToArray();
        var result = new Dictionary<Guid, SeriesSnapshot>(ids.Length);
        if (ids.Length == 0)
        {
            return result;
        }

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            ItemIds = ids,
            IncludeItemTypes = [BaseItemKind.Series],
            Recursive = true
        });

        foreach (var item in items.OfType<Series>())
        {
            var episodes = LoadEpisodesForSeries(user, item.Id);
            var nextUp = ResolveNextUpEpisode(user, item.Id, episodes);
            var defaultRuntime = ComputeDefaultEpisodeRuntime(item, episodes);

            result[item.Id] = new SeriesSnapshot(
                SeriesId: item.Id,
                Name: item.Name ?? "Unknown Series",
                OriginalTitle: item.OriginalTitle,
                ProductionYear: item.ProductionYear,
                DefaultEpisodeRuntimeMinutes: defaultRuntime,
                PrimaryImageTag: GetImageTag(item, ImageType.Primary),
                BackdropImageTag: GetImageTag(item, ImageType.Backdrop),
                SeriesStatus: item.Status?.ToString(),
                TmdbId: GetProviderId(item, MetadataProvider.Tmdb),
                Episodes: episodes,
                NextUpEpisode: nextUp);
        }

        return result;
    }

    /// <summary>
    /// Builds MovieSnapshots for a set of movie IDs.
    /// </summary>
    public Dictionary<Guid, MovieSnapshot> GetMovieSnapshots(JellyfinUser user, IEnumerable<Guid> movieIds)
    {
        var ids = movieIds.Distinct().ToArray();
        var result = new Dictionary<Guid, MovieSnapshot>(ids.Length);
        if (ids.Length == 0)
        {
            return result;
        }

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            ItemIds = ids,
            IncludeItemTypes = [BaseItemKind.Movie],
            Recursive = true
        });

        foreach (var movie in items.OfType<Movie>())
        {
            var userData = _userDataManager.GetUserData(user, movie);
            result[movie.Id] = new MovieSnapshot(
                MovieId: movie.Id,
                Name: movie.Name ?? "Unknown Movie",
                OriginalTitle: movie.OriginalTitle,
                ProductionYear: movie.ProductionYear,
                RuntimeMinutes: TicksToMinutes(movie.RunTimeTicks) ?? FallbackMovieRuntimeMinutes,
                PrimaryImageTag: GetImageTag(movie, ImageType.Primary),
                IsPlayed: userData?.Played == true,
                LastPlayedDateUtc: userData?.LastPlayedDate);
        }

        return result;
    }

    /// <summary>
    /// Searches the user's accessible Jellyfin TV series library.
    /// </summary>
    public List<LibraryShowSearchItemDto> SearchSeries(
        JellyfinUser user,
        string? query,
        int limit,
        WatchPlanData plan)
    {
        var clampedLimit = Math.Clamp(limit, 1, 100);
        var trimmed = query?.Trim();

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            IncludeItemTypes = [BaseItemKind.Series],
            Recursive = true,
            SearchTerm = string.IsNullOrEmpty(trimmed) ? null : trimmed,
            Limit = clampedLimit,
            OrderBy = [(ItemSortBy.SortName, JellyfinSortOrder.Ascending)]
        });

        var trackedById = plan.Shows.ToDictionary(s => s.SeriesId, s => s);
        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;
        var results = new List<LibraryShowSearchItemDto>(items.Count);

        foreach (var series in items.OfType<Series>())
        {
            trackedById.TryGetValue(series.Id, out var tracked);
            var title = titleMode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(series.OriginalTitle)
                ? series.OriginalTitle!
                : (series.Name ?? "Unknown Series");

            results.Add(new LibraryShowSearchItemDto
            {
                SeriesId = series.Id,
                Title = title,
                Name = series.Name ?? "Unknown Series",
                OriginalTitle = series.OriginalTitle,
                ProductionYear = series.ProductionYear,
                DefaultRuntimeMinutes = TicksToMinutes(series.RunTimeTicks) ?? FallbackEpisodeRuntimeMinutes,
                ImageTag = GetImageTag(series, ImageType.Primary),
                SeriesStatus = series.Status?.ToString(),
                IsTracked = tracked is not null,
                TrackedStatus = tracked?.Status
            });
        }

        return results;
    }

    /// <summary>
    /// Searches the user's accessible Jellyfin Movies library.
    /// </summary>
    public List<LibraryMovieItemDto> SearchMovies(
        JellyfinUser user,
        string? query,
        int limit,
        WatchPlanData plan,
        DateOnly localToday)
    {
        var clampedLimit = Math.Clamp(limit, 1, 100);
        var trimmed = query?.Trim();

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            IncludeItemTypes = [BaseItemKind.Movie],
            Recursive = true,
            SearchTerm = string.IsNullOrEmpty(trimmed) ? null : trimmed,
            Limit = clampedLimit,
            OrderBy = [(ItemSortBy.SortName, JellyfinSortOrder.Ascending)]
        });

        var watchlistIds = plan.MovieWatchlist.Select(w => w.MovieId).ToHashSet();
        var scheduledByMovie = plan.ScheduledMovies
            .Where(s => s.Date >= localToday)
            .GroupBy(s => s.MovieId)
            .ToDictionary(g => g.Key, g => g.OrderBy(x => x.Date).Select(x => x.Date.ToString("yyyy-MM-dd")).ToList());

        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;
        var results = new List<LibraryMovieItemDto>(items.Count);

        foreach (var movie in items.OfType<Movie>())
        {
            var userData = _userDataManager.GetUserData(user, movie);
            var title = titleMode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(movie.OriginalTitle)
                ? movie.OriginalTitle!
                : (movie.Name ?? "Unknown Movie");

            results.Add(new LibraryMovieItemDto
            {
                MovieId = movie.Id,
                Title = title,
                Name = movie.Name ?? "Unknown Movie",
                OriginalTitle = movie.OriginalTitle,
                ProductionYear = movie.ProductionYear,
                RuntimeMinutes = TicksToMinutes(movie.RunTimeTicks) ?? FallbackMovieRuntimeMinutes,
                ImageTag = GetImageTag(movie, ImageType.Primary),
                IsPlayed = userData?.Played == true,
                InWatchlist = watchlistIds.Contains(movie.Id),
                ScheduledDates = scheduledByMovie.TryGetValue(movie.Id, out var dates) ? dates : new List<string>()
            });
        }

        return results;
    }

    private List<EpisodeSnapshot> LoadEpisodesForSeries(JellyfinUser user, Guid seriesId)
    {
        var rawEpisodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            AncestorIds = [seriesId],
            IncludeItemTypes = [BaseItemKind.Episode],
            Recursive = true
        });

        var snapshots = new List<EpisodeSnapshot>(rawEpisodes.Count);
        foreach (var ep in rawEpisodes.OfType<Episode>())
        {
            var seasonNum = ep.ParentIndexNumber ?? 0;
            var epNum = ep.IndexNumber ?? 0;
            if (seasonNum <= 0 || epNum <= 0)
            {
                continue;
            }

            var userData = _userDataManager.GetUserData(user, ep);
            DateOnly? premiereDate = ep.PremiereDate.HasValue
                ? DateOnly.FromDateTime(ep.PremiereDate.Value)
                : null;

            snapshots.Add(new EpisodeSnapshot(
                EpisodeId: ep.Id,
                SeriesId: seriesId,
                SeasonNumber: seasonNum,
                EpisodeNumber: epNum,
                Name: ep.Name ?? string.Empty,
                RuntimeMinutes: TicksToMinutes(ep.RunTimeTicks),
                PremiereDate: premiereDate,
                IsPlayed: userData?.Played == true,
                LastPlayedDateUtc: userData?.LastPlayedDate,
                DateCreatedUtc: ep.DateCreated == default ? null : ep.DateCreated,
                IsMissing: ep.LocationType == LocationType.Virtual,
                ImageTag: GetImageTag(ep, ImageType.Primary)));
        }

        snapshots.Sort((a, b) =>
        {
            var sCmp = a.SeasonNumber.CompareTo(b.SeasonNumber);
            return sCmp != 0 ? sCmp : a.EpisodeNumber.CompareTo(b.EpisodeNumber);
        });

        return snapshots;
    }

    private EpisodeSnapshot? ResolveNextUpEpisode(
        JellyfinUser user,
        Guid seriesId,
        IReadOnlyList<EpisodeSnapshot> episodes)
    {
        try
        {
            var query = new NextUpQuery
            {
                User = user,
                SeriesId = seriesId,
                Limit = 1,
                EnableRewatching = false
            };

            var nextUp = _tvSeriesManager.GetNextUp(query, new DtoOptions(false));
            var first = nextUp.Items?.OfType<Episode>().FirstOrDefault();
            if (first is null)
            {
                return null;
            }

            return episodes.FirstOrDefault(e => e.EpisodeId == first.Id);
        }
        catch
        {
            // Fallback gracefully to chronological unwatched episode resolution.
            return null;
        }
    }

    private static int ComputeDefaultEpisodeRuntime(Series series, IReadOnlyList<EpisodeSnapshot> episodes)
    {
        var episodeRuntimes = episodes
            .Where(e => !e.IsMissing && e.RuntimeMinutes is > 0)
            .Select(e => e.RuntimeMinutes!.Value)
            .ToList();

        if (episodeRuntimes.Count > 0)
        {
            // Use median runtime to avoid pilot/finale outliers skewing the weekly budget.
            episodeRuntimes.Sort();
            return episodeRuntimes[episodeRuntimes.Count / 2];
        }

        return TicksToMinutes(series.RunTimeTicks) ?? FallbackEpisodeRuntimeMinutes;
    }

    private static int? TicksToMinutes(long? ticks)
    {
        if (!ticks.HasValue || ticks.Value <= 0)
        {
            return null;
        }

        return Math.Max(1, (int)Math.Round(TimeSpan.FromTicks(ticks.Value).TotalMinutes));
    }

    private static string? GetImageTag(BaseItem item, ImageType type)
    {
        if (!item.HasImage(type))
        {
            return null;
        }

        var info = item.GetImageInfo(type, 0);
        return info is null ? "1" : info.DateModified.ToUniversalTime().Ticks.ToString("x");
    }

    private static string? GetProviderId(BaseItem item, MetadataProvider provider)
    {
        if (item.ProviderIds is null)
        {
            return null;
        }

        var key = provider.ToString();
        if (item.ProviderIds.TryGetValue(key, out var val) && !string.IsNullOrWhiteSpace(val))
        {
            return val.Trim();
        }

        foreach (var kvp in item.ProviderIds)
        {
            if (string.Equals(kvp.Key, key, StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(kvp.Value))
            {
                return kvp.Value.Trim();
            }
        }

        return null;
    }
}
