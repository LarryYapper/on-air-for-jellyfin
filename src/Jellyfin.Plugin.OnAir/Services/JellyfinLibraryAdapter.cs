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

public sealed record OnboardingRawShow(Guid SeriesId, string Source, int? ResumePercent);

public sealed record OnboardingRawDiscovery(
    List<OnboardingRawShow> RawShows,
    Dictionary<Guid, SeriesSnapshot> SeriesById,
    List<OnboardingMovieCandidateDto> Movies);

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

    /// <summary>
    /// Lightweight count of shows currently in Continue Watching or Next Up for the Home onboarding banner.
    /// </summary>
    public int CountDetectedWatchingShows(JellyfinUser user)
    {
        var seen = new HashSet<Guid>();

        try
        {
            var resumable = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Episode],
                IsResumable = true,
                Recursive = true,
                Limit = 20
            });

            foreach (var ep in resumable.OfType<Episode>())
            {
                if (ep.SeriesId != Guid.Empty)
                {
                    seen.Add(ep.SeriesId);
                }
            }
        }
        catch
        {
            // Continue gracefully to Next Up.
        }

        try
        {
            var nextUp = _tvSeriesManager.GetNextUp(
                new NextUpQuery
                {
                    User = user,
                    Limit = 24,
                    EnableRewatching = false
                },
                new DtoOptions(false));

            if (nextUp.Items is not null)
            {
                foreach (var ep in nextUp.Items.OfType<Episode>())
                {
                    if (ep.SeriesId != Guid.Empty)
                    {
                        seen.Add(ep.SeriesId);
                    }
                }
            }
        }
        catch
        {
            // Ignore gracefully.
        }

        return seen.Count;
    }

    /// <summary>
    /// Discovers Continue Watching shows, Next Up shows, recently caught-up returning shows,
    /// and in-progress/favorite movies to seed the Home Setup Wizard.
    /// </summary>
    public OnboardingRawDiscovery DiscoverOnboardingCandidates(JellyfinUser user, WatchPlanData plan)
    {
        var rawShows = new List<OnboardingRawShow>();
        var seenSeries = new HashSet<Guid>();

        // 1. Continue Watching (in-progress episodes).
        try
        {
            var resumableEpisodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Episode],
                IsResumable = true,
                Recursive = true,
                Limit = 24,
                OrderBy = [(ItemSortBy.DatePlayed, JellyfinSortOrder.Descending)]
            });

            foreach (var ep in resumableEpisodes.OfType<Episode>())
            {
                if (ep.SeriesId == Guid.Empty || !seenSeries.Add(ep.SeriesId))
                {
                    continue;
                }

                int? pct = null;
                var ud = _userDataManager.GetUserData(user, ep);
                if (ud is not null && ud.PlaybackPositionTicks > 0 && ep.RunTimeTicks is > 0)
                {
                    pct = Math.Clamp((int)Math.Round(ud.PlaybackPositionTicks * 100.0 / ep.RunTimeTicks.Value), 1, 99);
                }

                rawShows.Add(new OnboardingRawShow(ep.SeriesId, "continueWatching", pct));
            }
        }
        catch
        {
            // Continue gracefully.
        }

        // 2. Next Up (Jellyfin native TV queue).
        try
        {
            var nextUp = _tvSeriesManager.GetNextUp(
                new NextUpQuery
                {
                    User = user,
                    Limit = 24,
                    EnableRewatching = false
                },
                new DtoOptions(false));

            if (nextUp.Items is not null)
            {
                foreach (var ep in nextUp.Items.OfType<Episode>())
                {
                    if (ep.SeriesId == Guid.Empty || !seenSeries.Add(ep.SeriesId))
                    {
                        continue;
                    }

                    rawShows.Add(new OnboardingRawShow(ep.SeriesId, "nextUp", null));
                }
            }
        }
        catch
        {
            // Continue gracefully.
        }

        // 3. Recently watched series not in Continue Watching or Next Up -> potential caught-up returning shows.
        var caughtUpCandidateIds = new List<Guid>();
        try
        {
            var recentPlayed = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Episode],
                IsPlayed = true,
                Recursive = true,
                Limit = 80,
                OrderBy = [(ItemSortBy.DatePlayed, JellyfinSortOrder.Descending)]
            });

            foreach (var ep in recentPlayed.OfType<Episode>())
            {
                if (ep.SeriesId == Guid.Empty || !seenSeries.Add(ep.SeriesId))
                {
                    continue;
                }

                caughtUpCandidateIds.Add(ep.SeriesId);
                if (caughtUpCandidateIds.Count >= 16)
                {
                    break;
                }
            }
        }
        catch
        {
            // Continue gracefully.
        }

        var allSeriesIds = rawShows.Select(s => s.SeriesId).Concat(caughtUpCandidateIds).ToList();
        var seriesById = GetSeriesSnapshots(user, allSeriesIds);

        // Include caught-up candidates only when all regular available episodes are watched and series is Continuing.
        foreach (var id in caughtUpCandidateIds)
        {
            if (!seriesById.TryGetValue(id, out var snapshot))
            {
                continue;
            }

            var isContinuing = string.Equals(snapshot.SeriesStatus, "Continuing", StringComparison.OrdinalIgnoreCase);
            var hasUnwatched = snapshot.Episodes.Any(e => e.SeasonNumber > 0 && !e.IsMissing && !e.IsPlayed);
            if (isContinuing && !hasUnwatched)
            {
                rawShows.Add(new OnboardingRawShow(id, "caughtUp", null));
            }
            else
            {
                seriesById.Remove(id);
            }
        }

        // 4. Movies: In-progress (Continue Watching) + Unwatched Favorites.
        var movies = new List<OnboardingMovieCandidateDto>();
        var seenMovies = new HashSet<Guid>();
        var watchlistIds = plan.MovieWatchlist.Select(w => w.MovieId).ToHashSet();
        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;

        void AddMovieCandidate(Movie movie, string source, int? resumePct)
        {
            if (!seenMovies.Add(movie.Id))
            {
                return;
            }

            var title = titleMode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(movie.OriginalTitle)
                ? movie.OriginalTitle!
                : (movie.Name ?? "Unknown Movie");

            movies.Add(new OnboardingMovieCandidateDto
            {
                MovieId = movie.Id,
                Title = title,
                ProductionYear = movie.ProductionYear,
                RuntimeMinutes = TicksToMinutes(movie.RunTimeTicks) ?? FallbackMovieRuntimeMinutes,
                ImageTag = GetImageTag(movie, ImageType.Primary),
                Source = source,
                ResumePercent = resumePct,
                AlreadyInWatchlist = watchlistIds.Contains(movie.Id)
            });
        }

        try
        {
            var resumableMovies = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Movie],
                IsResumable = true,
                Recursive = true,
                Limit = 8,
                OrderBy = [(ItemSortBy.DatePlayed, JellyfinSortOrder.Descending)]
            });

            foreach (var movie in resumableMovies.OfType<Movie>())
            {
                int? pct = null;
                var ud = _userDataManager.GetUserData(user, movie);
                if (ud is not null && ud.PlaybackPositionTicks > 0 && movie.RunTimeTicks is > 0)
                {
                    pct = Math.Clamp((int)Math.Round(ud.PlaybackPositionTicks * 100.0 / movie.RunTimeTicks.Value), 1, 99);
                }

                AddMovieCandidate(movie, "continueWatching", pct);
            }
        }
        catch
        {
            // Ignore gracefully.
        }

        try
        {
            var favoriteMovies = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Movie],
                IsFavorite = true,
                IsPlayed = false,
                Recursive = true,
                Limit = 16,
                OrderBy = [(ItemSortBy.SortName, JellyfinSortOrder.Ascending)]
            });

            foreach (var movie in favoriteMovies.OfType<Movie>())
            {
                AddMovieCandidate(movie, "favorite", null);
            }
        }
        catch
        {
            // Ignore gracefully.
        }

        return new OnboardingRawDiscovery(rawShows, seriesById, movies);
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
