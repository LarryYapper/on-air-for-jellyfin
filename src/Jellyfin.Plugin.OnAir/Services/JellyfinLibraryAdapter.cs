using System.Collections.Concurrent;
using Jellyfin.Data.Enums;
using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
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
    private static readonly TimeSpan SnapshotCacheTtl = TimeSpan.FromSeconds(30);

    private readonly ILibraryManager _libraryManager;
    private readonly IUserManager _userManager;
    private readonly IUserDataManager _userDataManager;
    private readonly ITVSeriesManager _tvSeriesManager;
    private readonly ConcurrentDictionary<Guid, UserSnapshotCache> _userCaches = new();

    private sealed class UserSnapshotCache
    {
        public ConcurrentDictionary<Guid, (SeriesSnapshot Snapshot, DateTime FetchedAtUtc)> Series { get; } = new();
        public ConcurrentDictionary<Guid, (MovieSnapshot Snapshot, DateTime FetchedAtUtc)> Movies { get; } = new();
        public (List<UnassignedWatchingRaw> Items, DateTime FetchedAtUtc)? UnassignedWatching { get; set; }
    }

    private sealed record UnassignedWatchingRaw(
        Guid SeriesId,
        string Name,
        string? OriginalTitle,
        int? ProductionYear,
        int DefaultRuntimeMinutes,
        string? ImageTag,
        string? SeriesStatus,
        bool IsEnded,
        string Source,
        string? NextEpisodeCode,
        int? ResumePercent);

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

    public void InvalidateUserCache(Guid userId)
    {
        _userCaches.TryRemove(userId, out _);
    }

    public void InvalidateAllCaches()
    {
        _userCaches.Clear();
    }

    public bool IsSeriesEnded(JellyfinUser user, Guid seriesId)
    {
        if (seriesId == Guid.Empty)
        {
            return false;
        }

        var now = DateTime.UtcNow;
        var cache = _userCaches.GetOrAdd(user.Id, _ => new UserSnapshotCache());
        if (cache.Series.TryGetValue(seriesId, out var cached) && now - cached.FetchedAtUtc < SnapshotCacheTtl)
        {
            return SeriesStatusHelper.IsEnded(cached.Snapshot.SeriesStatus);
        }

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            ItemIds = [seriesId],
            IncludeItemTypes = [BaseItemKind.Series],
            Recursive = true
        });
        var series = items.OfType<Series>().FirstOrDefault();
        return series is not null && SeriesStatusHelper.IsEnded(series.Status?.ToString());
    }

    /// <summary>
    /// Builds full SeriesSnapshots (including regular episodes and NextUp) for a set of tracked series IDs
    /// using short-TTL per-user caching and batched episode &amp; NextUp queries to avoid N+1 database loops.
    /// </summary>
    public Dictionary<Guid, SeriesSnapshot> GetSeriesSnapshots(JellyfinUser user, IEnumerable<Guid> seriesIds)
    {
        var ids = seriesIds.Distinct().ToArray();
        var result = new Dictionary<Guid, SeriesSnapshot>(ids.Length);
        if (ids.Length == 0)
        {
            return result;
        }

        var now = DateTime.UtcNow;
        var cache = _userCaches.GetOrAdd(user.Id, _ => new UserSnapshotCache());
        var missingIds = new List<Guid>(ids.Length);

        foreach (var id in ids)
        {
            if (cache.Series.TryGetValue(id, out var cached) && now - cached.FetchedAtUtc < SnapshotCacheTtl)
            {
                result[id] = cached.Snapshot;
            }
            else
            {
                missingIds.Add(id);
            }
        }

        if (missingIds.Count == 0)
        {
            return result;
        }

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            ItemIds = missingIds.ToArray(),
            IncludeItemTypes = [BaseItemKind.Series],
            Recursive = true
        });

        var seriesList = items.OfType<Series>().ToList();
        if (seriesList.Count == 0)
        {
            return result;
        }

        var foundIds = seriesList.Select(s => s.Id).ToArray();
        var episodesBySeries = LoadEpisodesForSeriesBatch(user, foundIds);
        var nextUpIdBySeries = LoadNextUpEpisodeIdsBatch(user, foundIds);

        foreach (var item in seriesList)
        {
            episodesBySeries.TryGetValue(item.Id, out var episodes);
            episodes ??= new List<EpisodeSnapshot>();

            EpisodeSnapshot? nextUp = null;
            if (nextUpIdBySeries.TryGetValue(item.Id, out var nextUpEpId))
            {
                nextUp = episodes.FirstOrDefault(e => e.EpisodeId == nextUpEpId);
            }

            var defaultRuntime = ComputeDefaultEpisodeRuntime(item, episodes);

            var snapshot = new SeriesSnapshot(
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
                NextUpEpisode: nextUp,
                AirDays: ExtractIsoAirDays(item.AirDays));

            result[item.Id] = snapshot;
            cache.Series[item.Id] = (snapshot, now);
        }

        return result;
    }

    /// <summary>
    /// Builds MovieSnapshots for a set of movie IDs with short-TTL per-user caching.
    /// </summary>
    public Dictionary<Guid, MovieSnapshot> GetMovieSnapshots(JellyfinUser user, IEnumerable<Guid> movieIds)
    {
        var ids = movieIds.Distinct().ToArray();
        var result = new Dictionary<Guid, MovieSnapshot>(ids.Length);
        if (ids.Length == 0)
        {
            return result;
        }

        var now = DateTime.UtcNow;
        var cache = _userCaches.GetOrAdd(user.Id, _ => new UserSnapshotCache());
        var missingIds = new List<Guid>(ids.Length);

        foreach (var id in ids)
        {
            if (cache.Movies.TryGetValue(id, out var cached) && now - cached.FetchedAtUtc < SnapshotCacheTtl)
            {
                result[id] = cached.Snapshot;
            }
            else
            {
                missingIds.Add(id);
            }
        }

        if (missingIds.Count == 0)
        {
            return result;
        }

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            ItemIds = missingIds.ToArray(),
            IncludeItemTypes = [BaseItemKind.Movie],
            Recursive = true
        });

        foreach (var movie in items.OfType<Movie>())
        {
            var userData = _userDataManager.GetUserData(user, movie);
            var posTicks = userData?.PlaybackPositionTicks ?? 0;
            var pct = ComputeResumePercent(posTicks, movie.RunTimeTicks, userData?.Played == true);
            var snapshot = new MovieSnapshot(
                MovieId: movie.Id,
                Name: movie.Name ?? "Unknown Movie",
                OriginalTitle: movie.OriginalTitle,
                ProductionYear: movie.ProductionYear,
                RuntimeMinutes: TicksToMinutes(movie.RunTimeTicks) ?? FallbackMovieRuntimeMinutes,
                PrimaryImageTag: GetImageTag(movie, ImageType.Primary),
                IsPlayed: userData?.Played == true,
                LastPlayedDateUtc: userData?.LastPlayedDate,
                BackdropImageTag: GetImageTag(movie, ImageType.Backdrop),
                Overview: TruncateOverview(movie.Overview),
                PlaybackPositionTicks: posTicks,
                PlaybackProgressPercent: pct);

            result[movie.Id] = snapshot;
            cache.Movies[movie.Id] = (snapshot, now);
        }

        return result;
    }

    /// <summary>
    /// Returns in-progress (partially watched, unfinished) movies for the user so movies started
    /// out of schedule are automatically included in Today's lineup and carried over to Tomorrow until finished.
    /// </summary>
    public List<MovieSnapshot> GetResumableMovies(JellyfinUser user, int limit = 12)
    {
        var results = new List<MovieSnapshot>();
        try
        {
            var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Movie],
                IsResumable = true,
                Recursive = true,
                Limit = Math.Clamp(limit, 1, 25),
                OrderBy = [(ItemSortBy.DatePlayed, JellyfinSortOrder.Descending)]
            });

            foreach (var movie in items.OfType<Movie>())
            {
                var userData = _userDataManager.GetUserData(user, movie);
                var posTicks = userData?.PlaybackPositionTicks ?? 0;
                if (userData?.Played == true || posTicks <= 0)
                {
                    continue;
                }

                var pct = ComputeResumePercent(posTicks, movie.RunTimeTicks, false);
                results.Add(new MovieSnapshot(
                    MovieId: movie.Id,
                    Name: movie.Name ?? "Unknown Movie",
                    OriginalTitle: movie.OriginalTitle,
                    ProductionYear: movie.ProductionYear,
                    RuntimeMinutes: TicksToMinutes(movie.RunTimeTicks) ?? FallbackMovieRuntimeMinutes,
                    PrimaryImageTag: GetImageTag(movie, ImageType.Primary),
                    IsPlayed: false,
                    LastPlayedDateUtc: userData?.LastPlayedDate,
                    BackdropImageTag: GetImageTag(movie, ImageType.Backdrop),
                    Overview: TruncateOverview(movie.Overview),
                    PlaybackPositionTicks: posTicks,
                    PlaybackProgressPercent: pct));
            }
        }
        catch
        {
            // Non-fatal.
        }

        return results;
    }

    /// <summary>
    /// Returns Continue Watching and Next Up TV shows not yet tracked in the user's watch plan
    /// so they can be dragged directly from the Week Planner's Unassigned column onto the 7x3 grid.
    /// </summary>
    public List<UnassignedWatchingShowDto> GetUnassignedWatchingShows(JellyfinUser user, WatchPlanData plan)
    {
        var now = DateTime.UtcNow;
        var cache = _userCaches.GetOrAdd(user.Id, _ => new UserSnapshotCache());
        var cachedRaw = cache.UnassignedWatching;

        List<UnassignedWatchingRaw> rawItems;
        if (cachedRaw.HasValue && now - cachedRaw.Value.FetchedAtUtc < SnapshotCacheTtl)
        {
            rawItems = cachedRaw.Value.Items;
        }
        else
        {
            rawItems = LoadWatchingShowsRaw(user);
            cache.UnassignedWatching = (rawItems, now);
        }

        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;
        var candidates = new List<UnassignedWatchingShowDto>(rawItems.Count);

        foreach (var item in rawItems)
        {
            var displayTitle = titleMode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(item.OriginalTitle)
                ? item.OriginalTitle!
                : item.Name;

            candidates.Add(new UnassignedWatchingShowDto
            {
                SeriesId = item.SeriesId,
                Title = displayTitle,
                Name = item.Name,
                OriginalTitle = item.OriginalTitle,
                ProductionYear = item.ProductionYear,
                DefaultRuntimeMinutes = item.DefaultRuntimeMinutes,
                ImageTag = item.ImageTag,
                SeriesStatus = item.SeriesStatus,
                IsEnded = item.IsEnded,
                Source = item.Source,
                NextEpisodeCode = item.NextEpisodeCode,
                ResumePercent = item.ResumePercent
            });
        }

        return FilterUnassignedWatchingShows(candidates, plan);
    }

    /// <summary>
    /// Filters unassigned watching candidates, excluding any series already tracked in the plan
    /// or explicitly dismissed by the user (or skipped during the Setup Wizard).
    /// </summary>
    public static List<UnassignedWatchingShowDto> FilterUnassignedWatchingShows(
        IEnumerable<UnassignedWatchingShowDto> candidates,
        WatchPlanData plan)
    {
        var trackedIds = (plan.Shows ?? new List<TrackedShow>()).Select(s => s.SeriesId).ToHashSet();
        var dismissedIds = (plan.DismissedUnassignedSeriesIds ?? new List<Guid>()).ToHashSet();

        return candidates
            .Where(item => item.SeriesId != Guid.Empty
                           && !trackedIds.Contains(item.SeriesId)
                           && !dismissedIds.Contains(item.SeriesId))
            .ToList();
    }

    private List<UnassignedWatchingRaw> LoadWatchingShowsRaw(JellyfinUser user)
    {
        var ordered = new List<(Guid SeriesId, string Source, string? NextCode, int? ResumePct, int? EpRuntime)>();
        var seen = new HashSet<Guid>();

        try
        {
            var resumable = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Episode],
                IsResumable = true,
                Recursive = true,
                Limit = 25,
                OrderBy = [(ItemSortBy.DatePlayed, JellyfinSortOrder.Descending)]
            });

            foreach (var ep in resumable.OfType<Episode>())
            {
                if (ep.SeriesId == Guid.Empty || !seen.Add(ep.SeriesId))
                {
                    continue;
                }

                int? pct = null;
                var ud = _userDataManager.GetUserData(user, ep);
                if (ud is not null && ud.PlaybackPositionTicks > 0 && ep.RunTimeTicks is > 0)
                {
                    pct = Math.Clamp((int)Math.Round(ud.PlaybackPositionTicks * 100.0 / ep.RunTimeTicks.Value), 1, 99);
                }

                var code = (ep.ParentIndexNumber ?? 0) > 0 && (ep.IndexNumber ?? 0) > 0
                    ? TimeSlotHelpers.FormatEpisodeCode(ep.ParentIndexNumber!.Value, ep.IndexNumber!.Value)
                    : null;

                ordered.Add((ep.SeriesId, "continueWatching", code, pct, TicksToMinutes(ep.RunTimeTicks)));
            }
        }
        catch
        {
            // Continue to Next Up gracefully.
        }

        try
        {
            var nextUp = _tvSeriesManager.GetNextUp(
                new NextUpQuery
                {
                    User = user,
                    Limit = 35,
                    EnableRewatching = false
                },
                new DtoOptions(false));

            if (nextUp.Items is not null)
            {
                foreach (var ep in nextUp.Items.OfType<Episode>())
                {
                    if (ep.SeriesId == Guid.Empty || !seen.Add(ep.SeriesId))
                    {
                        continue;
                    }

                    var code = (ep.ParentIndexNumber ?? 0) > 0 && (ep.IndexNumber ?? 0) > 0
                        ? TimeSlotHelpers.FormatEpisodeCode(ep.ParentIndexNumber!.Value, ep.IndexNumber!.Value)
                        : null;

                    ordered.Add((ep.SeriesId, "nextUp", code, null, TicksToMinutes(ep.RunTimeTicks)));
                }
            }
        }
        catch
        {
            // Non-fatal.
        }

        if (ordered.Count == 0)
        {
            return new List<UnassignedWatchingRaw>();
        }

        var seriesIds = ordered.Select(x => x.SeriesId).ToArray();
        var seriesEntities = new Dictionary<Guid, Series>(seriesIds.Length);
        var rawSeries = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            ItemIds = seriesIds,
            IncludeItemTypes = [BaseItemKind.Series],
            Recursive = true
        });
        foreach (var s in rawSeries.OfType<Series>())
        {
            seriesEntities[s.Id] = s;
        }

        var results = new List<UnassignedWatchingRaw>(ordered.Count);
        foreach (var entry in ordered)
        {
            if (!seriesEntities.TryGetValue(entry.SeriesId, out var s))
            {
                continue;
            }

            var statusStr = s.Status?.ToString();
            results.Add(new UnassignedWatchingRaw(
                SeriesId: s.Id,
                Name: s.Name ?? "Unknown Series",
                OriginalTitle: s.OriginalTitle,
                ProductionYear: s.ProductionYear,
                DefaultRuntimeMinutes: entry.EpRuntime is > 0
                    ? entry.EpRuntime.Value
                    : (TicksToMinutes(s.RunTimeTicks) ?? FallbackEpisodeRuntimeMinutes),
                ImageTag: GetImageTag(s, ImageType.Primary),
                SeriesStatus: statusStr,
                IsEnded: SeriesStatusHelper.IsEnded(statusStr),
                Source: entry.Source,
                NextEpisodeCode: entry.NextCode,
                ResumePercent: entry.ResumePct));
        }

        return results;
    }

    /// <summary>
    /// Returns the user's Jellyfin TV &amp; Movie media libraries (CollectionFolders) with permanent browse-exclusion flags.
    /// </summary>
    public List<JellyfinLibraryViewDto> GetUserMediaLibraries(JellyfinUser user, WatchPlanData plan)
    {
        var excludedSet = (plan.Preferences?.ExcludedBrowseLibraryIds ?? new List<Guid>()).ToHashSet();
        var root = _libraryManager.GetUserRootFolder();
        var children = root.GetChildren(user, true);
        var views = new List<JellyfinLibraryViewDto>();

        foreach (var folder in children.OfType<Folder>())
        {
            var rawType = (folder as CollectionFolder)?.CollectionType?.ToString()?.Trim().ToLowerInvariant();
            string? normalizedType = rawType switch
            {
                "movies" => "movies",
                "tvshows" => "tvshows",
                null or "" or "mixed" => "mixed",
                _ => null
            };

            if (normalizedType is null)
            {
                continue;
            }

            views.Add(new JellyfinLibraryViewDto
            {
                Id = folder.Id,
                Name = folder.Name ?? "Library",
                CollectionType = normalizedType,
                Excluded = excludedSet.Contains(folder.Id)
            });
        }

        views.Sort((a, b) => StringComparer.OrdinalIgnoreCase.Compare(a.Name, b.Name));
        return views;
    }

    /// <summary>
    /// Returns the included library folder IDs to pass as AncestorIds when the user has permanently excluded
    /// one or more Jellyfin libraries from Browse Library. Returns null when no libraries are excluded (unrestricted).
    /// </summary>
    private Guid[]? ResolveIncludedLibraryAncestorIds(JellyfinUser user, WatchPlanData plan, string kind)
    {
        var excluded = plan.Preferences?.ExcludedBrowseLibraryIds;
        if (excluded is null || excluded.Count == 0)
        {
            return null;
        }

        var views = GetUserMediaLibraries(user, plan)
            .Where(v => v.CollectionType == kind || v.CollectionType == "mixed")
            .ToList();

        if (views.Count == 0 || views.All(v => !v.Excluded))
        {
            return null;
        }

        return views.Where(v => !v.Excluded).Select(v => v.Id).ToArray();
    }

    /// <summary>
    /// Searches or browses the user's accessible Jellyfin TV series library with optional
    /// unwatched filtering, sorting (latest added, A-Z, release year), pagination,
    /// tracked exclusion, and permanent Jellyfin library filtering.
    /// </summary>
    public List<LibraryShowSearchItemDto> SearchSeries(
        JellyfinUser user,
        string? query,
        int limit,
        WatchPlanData plan,
        bool unwatchedOnly = false,
        string? sortBy = null,
        int skip = 0,
        bool excludeTracked = false)
    {
        var clampedLimit = Math.Clamp(limit, 1, 100);
        var clampedSkip = Math.Max(0, skip);
        var trimmed = query?.Trim();

        var includedAncestors = ResolveIncludedLibraryAncestorIds(user, plan, "tvshows");
        if (includedAncestors is not null && includedAncestors.Length == 0)
        {
            return new List<LibraryShowSearchItemDto>();
        }

        var sortMode = (sortBy ?? string.Empty).Trim().ToLowerInvariant();
        (ItemSortBy, JellyfinSortOrder)[] orderBy = sortMode switch
        {
            "dateadded" or "latest" or "datecreated" =>
            [
                (ItemSortBy.DateCreated, JellyfinSortOrder.Descending),
                (ItemSortBy.SortName, JellyfinSortOrder.Ascending)
            ],
            "year" or "release" =>
            [
                (ItemSortBy.ProductionYear, JellyfinSortOrder.Descending),
                (ItemSortBy.SortName, JellyfinSortOrder.Ascending)
            ],
            _ => [(ItemSortBy.SortName, JellyfinSortOrder.Ascending)]
        };

        var trackedIds = excludeTracked
            ? plan.Shows.Select(s => s.SeriesId).Where(id => id != Guid.Empty).Distinct().ToArray()
            : Array.Empty<Guid>();

        var queryLimit = unwatchedOnly ? Math.Min(clampedLimit * 2 + 24, 200) : clampedLimit;
        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            IncludeItemTypes = [BaseItemKind.Series],
            Recursive = true,
            SearchTerm = string.IsNullOrEmpty(trimmed) ? null : trimmed,
            ExcludeItemIds = trackedIds,
            AncestorIds = includedAncestors ?? Array.Empty<Guid>(),
            StartIndex = clampedSkip > 0 ? clampedSkip : null,
            Limit = queryLimit,
            OrderBy = orderBy
        });

        var candidateSeries = items.OfType<Series>().ToList();
        var seriesWithUnplayedEpisodes = new HashSet<Guid>();
        var seriesWithAnyEpisodes = new HashSet<Guid>();

        if (candidateSeries.Count > 0)
        {
            var candidateIds = candidateSeries.Select(s => s.Id).ToArray();
            var allRegularEpisodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                AncestorIds = candidateIds,
                IncludeItemTypes = [BaseItemKind.Episode],
                IsVirtualItem = false,
                Recursive = true
            });

            foreach (var ep in allRegularEpisodes.OfType<Episode>())
            {
                if (ep.SeriesId == Guid.Empty || (ep.ParentIndexNumber ?? 0) <= 0)
                {
                    continue;
                }

                seriesWithAnyEpisodes.Add(ep.SeriesId);
                var epUd = _userDataManager.GetUserData(user, ep);
                if (epUd?.Played != true)
                {
                    seriesWithUnplayedEpisodes.Add(ep.SeriesId);
                }
            }
        }

        var trackedById = plan.Shows.ToDictionary(s => s.SeriesId, s => s);
        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;
        var results = new List<LibraryShowSearchItemDto>(Math.Min(candidateSeries.Count, clampedLimit));

        foreach (var series in candidateSeries)
        {
            trackedById.TryGetValue(series.Id, out var tracked);
            var userData = _userDataManager.GetUserData(user, series);
            var hasAnyEp = seriesWithAnyEpisodes.Contains(series.Id);
            var isPlayed = hasAnyEp
                ? !seriesWithUnplayedEpisodes.Contains(series.Id)
                : userData?.Played == true;

            if (unwatchedOnly && isPlayed)
            {
                continue;
            }

            var title = titleMode == TitleDisplayMode.Original && !string.IsNullOrWhiteSpace(series.OriginalTitle)
                ? series.OriginalTitle!
                : (series.Name ?? "Unknown Series");

            var statusStr = series.Status?.ToString();
            results.Add(new LibraryShowSearchItemDto
            {
                SeriesId = series.Id,
                Title = title,
                Name = series.Name ?? "Unknown Series",
                OriginalTitle = series.OriginalTitle,
                ProductionYear = series.ProductionYear,
                DefaultRuntimeMinutes = TicksToMinutes(series.RunTimeTicks) ?? FallbackEpisodeRuntimeMinutes,
                ImageTag = GetImageTag(series, ImageType.Primary),
                SeriesStatus = statusStr,
                IsEnded = SeriesStatusHelper.IsEnded(statusStr),
                IsPlayed = isPlayed,
                DateCreatedUtc = series.DateCreated == default ? null : DateTime.SpecifyKind(series.DateCreated, DateTimeKind.Utc),
                IsTracked = tracked is not null,
                TrackedStatus = tracked?.Status
            });

            if (results.Count >= clampedLimit)
            {
                break;
            }
        }

        return results;
    }

    /// <summary>
    /// Marks all regular episodes of a Jellyfin TV series (and the series item itself) as watched/unwatched
    /// for the authenticated user and invalidates the snapshot cache.
    /// </summary>
    public bool SetSeriesPlayed(
        JellyfinUser user,
        Guid seriesId,
        bool played,
        CancellationToken cancellationToken = default)
    {
        if (seriesId == Guid.Empty)
        {
            return false;
        }

        var series = _libraryManager.GetItemById(seriesId) as Series;
        if (series is null)
        {
            var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                ItemIds = [seriesId],
                IncludeItemTypes = [BaseItemKind.Series],
                Recursive = true
            });
            series = items.OfType<Series>().FirstOrDefault();
        }

        if (series is null)
        {
            return false;
        }

        var nowUtc = DateTime.UtcNow;
        var episodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            AncestorIds = [series.Id],
            IncludeItemTypes = [BaseItemKind.Episode],
            IsVirtualItem = false,
            Recursive = true
        }).OfType<Episode>();

        foreach (var ep in episodes)
        {
            if ((ep.ParentIndexNumber ?? 0) <= 0)
            {
                continue;
            }

            var epData = _userDataManager.GetUserData(user, ep) ?? new UserItemData
            {
                Key = ep.GetUserDataKeys().FirstOrDefault() ?? ep.Id.ToString("N")
            };
            ApplyMoviePlayedState(epData, played, nowUtc);
            _userDataManager.SaveUserData(user, ep, epData, UserDataSaveReason.TogglePlayed, cancellationToken);
        }

        var seriesData = _userDataManager.GetUserData(user, series) ?? new UserItemData
        {
            Key = series.GetUserDataKeys().FirstOrDefault() ?? series.Id.ToString("N")
        };
        ApplyMoviePlayedState(seriesData, played, nowUtc);
        _userDataManager.SaveUserData(user, series, seriesData, UserDataSaveReason.TogglePlayed, cancellationToken);

        InvalidateUserCache(user.Id);
        return true;
    }

    /// <summary>
    /// Marks a Jellyfin movie as watched/unwatched for the authenticated user and invalidates snapshot cache.
    /// </summary>
    public bool SetMoviePlayed(
        JellyfinUser user,
        Guid movieId,
        bool played,
        CancellationToken cancellationToken = default)
    {
        if (movieId == Guid.Empty)
        {
            return false;
        }

        var movie = _libraryManager.GetItemById(movieId) as Movie;
        if (movie is null)
        {
            var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                ItemIds = [movieId],
                IncludeItemTypes = [BaseItemKind.Movie],
                Recursive = true
            });
            movie = items.OfType<Movie>().FirstOrDefault();
        }

        if (movie is null)
        {
            return false;
        }

        var userData = _userDataManager.GetUserData(user, movie) ?? new UserItemData
        {
            Key = movie.GetUserDataKeys().FirstOrDefault() ?? movie.Id.ToString("N")
        };

        ApplyMoviePlayedState(userData, played, DateTime.UtcNow);
        _userDataManager.SaveUserData(user, movie, userData, UserDataSaveReason.TogglePlayed, cancellationToken);
        InvalidateUserCache(user.Id);
        return true;
    }

    /// <summary>
    /// Pure helper updating UserItemData played state cleanly (exposed for unit testing).
    /// </summary>
    public static void ApplyMoviePlayedState(UserItemData userData, bool played, DateTime utcNow)
    {
        var wasPlayed = userData.Played;
        userData.Played = played;
        userData.PlaybackPositionTicks = 0;

        if (played)
        {
            userData.LastPlayedDate = utcNow;
            if (!wasPlayed || userData.PlayCount <= 0)
            {
                userData.PlayCount = Math.Max(1, userData.PlayCount + (wasPlayed ? 0 : 1));
            }
        }
    }

    /// <summary>
    /// Searches or browses the user's accessible Jellyfin Movies library with optional
    /// unwatched filtering, sorting (latest added, A-Z, release year, runtime), pagination,
    /// and optional exclusion of movies already in the user's watchlist or scheduled for today/future.
    /// </summary>
    public List<LibraryMovieItemDto> SearchMovies(
        JellyfinUser user,
        string? query,
        int limit,
        WatchPlanData plan,
        DateOnly localToday,
        bool unwatchedOnly = false,
        string? sortBy = null,
        int skip = 0,
        bool excludePlanned = false)
    {
        var clampedLimit = Math.Clamp(limit, 1, 100);
        var clampedSkip = Math.Max(0, skip);
        var trimmed = query?.Trim();

        var sortMode = (sortBy ?? string.Empty).Trim().ToLowerInvariant();
        (ItemSortBy, JellyfinSortOrder)[] orderBy = sortMode switch
        {
            "dateadded" or "latest" or "datecreated" =>
            [
                (ItemSortBy.DateCreated, JellyfinSortOrder.Descending),
                (ItemSortBy.SortName, JellyfinSortOrder.Ascending)
            ],
            "year" or "release" =>
            [
                (ItemSortBy.ProductionYear, JellyfinSortOrder.Descending),
                (ItemSortBy.SortName, JellyfinSortOrder.Ascending)
            ],
            "runtime" =>
            [
                (ItemSortBy.Runtime, JellyfinSortOrder.Ascending),
                (ItemSortBy.SortName, JellyfinSortOrder.Ascending)
            ],
            _ => [(ItemSortBy.SortName, JellyfinSortOrder.Ascending)]
        };

        var includedAncestors = ResolveIncludedLibraryAncestorIds(user, plan, "movies");
        if (includedAncestors is not null && includedAncestors.Length == 0)
        {
            return new List<LibraryMovieItemDto>();
        }

        var plannedIds = excludePlanned ? GetPlannedMovieIds(plan, localToday) : null;

        var items = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            IncludeItemTypes = [BaseItemKind.Movie],
            Recursive = true,
            SearchTerm = string.IsNullOrEmpty(trimmed) ? null : trimmed,
            IsPlayed = unwatchedOnly ? false : null,
            ExcludeItemIds = plannedIds is { Count: > 0 } ? plannedIds.ToArray() : Array.Empty<Guid>(),
            AncestorIds = includedAncestors ?? Array.Empty<Guid>(),
            StartIndex = clampedSkip > 0 ? clampedSkip : null,
            Limit = clampedLimit,
            OrderBy = orderBy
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
                DateCreatedUtc = movie.DateCreated == default ? null : DateTime.SpecifyKind(movie.DateCreated, DateTimeKind.Utc),
                InWatchlist = watchlistIds.Contains(movie.Id),
                ScheduledDates = scheduledByMovie.TryGetValue(movie.Id, out var dates) ? dates : new List<string>()
            });
        }

        return FilterLibraryMovies(results, plan, localToday, excludePlanned);
    }

    /// <summary>
    /// Collects all movie IDs currently planned in the user's watchlist or scheduled for today/future.
    /// </summary>
    public static HashSet<Guid> GetPlannedMovieIds(WatchPlanData plan, DateOnly localToday)
    {
        var ids = new HashSet<Guid>();
        if (plan.MovieWatchlist is not null)
        {
            foreach (var w in plan.MovieWatchlist)
            {
                if (w.MovieId != Guid.Empty)
                {
                    ids.Add(w.MovieId);
                }
            }
        }

        if (plan.ScheduledMovies is not null)
        {
            foreach (var s in plan.ScheduledMovies)
            {
                if (s.MovieId != Guid.Empty && s.Date >= localToday)
                {
                    ids.Add(s.MovieId);
                }
            }
        }

        return ids;
    }

    /// <summary>
    /// Pure helper filtering library movie browse results when excludePlanned is enabled.
    /// </summary>
    public static List<LibraryMovieItemDto> FilterLibraryMovies(
        IEnumerable<LibraryMovieItemDto> movies,
        WatchPlanData plan,
        DateOnly localToday,
        bool excludePlanned)
    {
        if (!excludePlanned)
        {
            return movies.ToList();
        }

        var plannedIds = GetPlannedMovieIds(plan, localToday);
        if (plannedIds.Count == 0)
        {
            return movies.ToList();
        }

        return movies.Where(m => !plannedIds.Contains(m.MovieId)).ToList();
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
    /// Fast batched discovery of Continue Watching shows, Next Up shows, recently caught-up returning shows,
    /// and in-progress/favorite movies to seed the Home Setup Wizard without N+1 episode or GetNextUp loops.
    /// </summary>
    public OnboardingRawDiscovery DiscoverOnboardingCandidates(
        JellyfinUser user,
        WatchPlanData plan,
        DateOnly localToday)
    {
        var rawShows = new List<OnboardingRawShow>();
        var seenSeries = new HashSet<Guid>();
        var nextEpisodeBySeries = new Dictionary<Guid, EpisodeSnapshot>();

        static EpisodeSnapshot ToLightweightEpisodeSnapshot(Episode ep, bool isPlayed = false)
        {
            return new EpisodeSnapshot(
                EpisodeId: ep.Id,
                SeriesId: ep.SeriesId,
                SeasonNumber: ep.ParentIndexNumber ?? 0,
                EpisodeNumber: ep.IndexNumber ?? 0,
                Name: ep.Name ?? string.Empty,
                RuntimeMinutes: TicksToMinutes(ep.RunTimeTicks),
                PremiereDate: ep.PremiereDate.HasValue ? ExtractPremiereDate(ep.PremiereDate.Value) : null,
                IsPlayed: isPlayed,
                LastPlayedDateUtc: null,
                DateCreatedUtc: ep.DateCreated == default ? null : ep.DateCreated,
                IsMissing: ep.LocationType == LocationType.Virtual,
                ImageTag: null);
        }

        // 1. Continue Watching (in-progress episodes) — 1 query.
        try
        {
            var resumableEpisodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                IncludeItemTypes = [BaseItemKind.Episode],
                IsResumable = true,
                Recursive = true,
                Limit = 30,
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

                if ((ep.ParentIndexNumber ?? 0) > 0 && (ep.IndexNumber ?? 0) > 0)
                {
                    nextEpisodeBySeries[ep.SeriesId] = ToLightweightEpisodeSnapshot(ep, isPlayed: false);
                }

                rawShows.Add(new OnboardingRawShow(ep.SeriesId, "continueWatching", pct));
            }
        }
        catch
        {
            // Continue gracefully.
        }

        // 2. Next Up (Jellyfin native TV queue) — 1 single batched call (reuses returned Episode directly!).
        try
        {
            var nextUp = _tvSeriesManager.GetNextUp(
                new NextUpQuery
                {
                    User = user,
                    Limit = 40,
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

                    if ((ep.ParentIndexNumber ?? 0) > 0 && (ep.IndexNumber ?? 0) > 0)
                    {
                        nextEpisodeBySeries[ep.SeriesId] = ToLightweightEpisodeSnapshot(ep, isPlayed: false);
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
                Limit = 60,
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

        // 4. Fetch all candidate Series items in ONE single batched query (no per-series episode loading!).
        var allSeriesIds = rawShows.Select(s => s.SeriesId).Concat(caughtUpCandidateIds).Distinct().ToArray();
        var seriesEntities = new Dictionary<Guid, Series>(allSeriesIds.Length);
        if (allSeriesIds.Length > 0)
        {
            var rawSeries = _libraryManager.GetItemList(new InternalItemsQuery(user)
            {
                ItemIds = allSeriesIds,
                IncludeItemTypes = [BaseItemKind.Series],
                Recursive = true
            });
            foreach (var s in rawSeries.OfType<Series>())
            {
                seriesEntities[s.Id] = s;
            }
        }

        // 5. Verify caught-up candidates in ONE batched query: only Continuing series with zero unwatched regular episodes.
        var continuingCaughtUpIds = caughtUpCandidateIds
            .Where(id => seriesEntities.TryGetValue(id, out var s) && s.Status == SeriesStatus.Continuing)
            .ToArray();

        if (continuingCaughtUpIds.Length > 0)
        {
            var seriesWithUnwatched = new HashSet<Guid>();
            try
            {
                var unwatchedEps = _libraryManager.GetItemList(new InternalItemsQuery(user)
                {
                    AncestorIds = continuingCaughtUpIds,
                    IncludeItemTypes = [BaseItemKind.Episode],
                    IsPlayed = false,
                    Recursive = true
                });

                foreach (var ep in unwatchedEps.OfType<Episode>())
                {
                    if ((ep.ParentIndexNumber ?? 0) > 0 &&
                        (ep.IndexNumber ?? 0) > 0 &&
                        ep.LocationType != LocationType.Virtual &&
                        ep.SeriesId != Guid.Empty)
                    {
                        seriesWithUnwatched.Add(ep.SeriesId);
                    }
                }
            }
            catch
            {
                // If query fails, conservatively skip caught-up auto-suggestions rather than misclassifying.
                foreach (var id in continuingCaughtUpIds)
                {
                    seriesWithUnwatched.Add(id);
                }
            }

            foreach (var id in continuingCaughtUpIds)
            {
                if (!seriesWithUnwatched.Contains(id))
                {
                    rawShows.Add(new OnboardingRawShow(id, "caughtUp", null));
                }
            }
        }

        // 6. Single batched recent/upcoming premiere check on ONLY Continuing candidate shows for Jellyfin airing detection.
        var recentPremieresBySeries = new Dictionary<Guid, List<EpisodeSnapshot>>();
        var continuingIds = rawShows
            .Select(r => r.SeriesId)
            .Distinct()
            .Where(id => seriesEntities.TryGetValue(id, out var s) && s.Status == SeriesStatus.Continuing)
            .ToArray();

        if (continuingIds.Length > 0)
        {
            try
            {
                var recentEpisodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
                {
                    AncestorIds = continuingIds,
                    IncludeItemTypes = [BaseItemKind.Episode],
                    MinPremiereDate = localToday.AddDays(-21).ToDateTime(TimeOnly.MinValue),
                    Recursive = true
                });

                foreach (var ep in recentEpisodes.OfType<Episode>())
                {
                    if (ep.SeriesId == Guid.Empty || (ep.ParentIndexNumber ?? 0) <= 0 || (ep.IndexNumber ?? 0) <= 0)
                    {
                        continue;
                    }

                    if (!recentPremieresBySeries.TryGetValue(ep.SeriesId, out var list))
                    {
                        list = new List<EpisodeSnapshot>();
                        recentPremieresBySeries[ep.SeriesId] = list;
                    }

                    list.Add(ToLightweightEpisodeSnapshot(ep));
                }
            }
            catch
            {
                // Non-fatal; TMDB or series metadata still applies.
            }
        }

        // Build lightweight SeriesSnapshots for all confirmed candidates.
        var seriesById = new Dictionary<Guid, SeriesSnapshot>(rawShows.Count);
        foreach (var raw in rawShows)
        {
            if (seriesById.ContainsKey(raw.SeriesId) || !seriesEntities.TryGetValue(raw.SeriesId, out var item))
            {
                continue;
            }

            nextEpisodeBySeries.TryGetValue(raw.SeriesId, out var nextEp);
            recentPremieresBySeries.TryGetValue(raw.SeriesId, out var epList);
            var episodes = epList ?? new List<EpisodeSnapshot>();
            if (nextEp is not null && episodes.All(e => e.EpisodeId != nextEp.EpisodeId))
            {
                episodes = [.. episodes, nextEp];
            }

            var defaultRuntime = nextEp?.RuntimeMinutes is > 0
                ? nextEp.RuntimeMinutes.Value
                : (TicksToMinutes(item.RunTimeTicks) ?? FallbackEpisodeRuntimeMinutes);

            seriesById[item.Id] = new SeriesSnapshot(
                SeriesId: item.Id,
                Name: item.Name ?? "Unknown Series",
                OriginalTitle: item.OriginalTitle,
                ProductionYear: item.ProductionYear,
                DefaultEpisodeRuntimeMinutes: defaultRuntime,
                PrimaryImageTag: GetImageTag(item, ImageType.Primary),
                BackdropImageTag: null,
                SeriesStatus: item.Status?.ToString(),
                TmdbId: GetProviderId(item, MetadataProvider.Tmdb),
                Episodes: episodes,
                NextUpEpisode: nextEp,
                AirDays: ExtractIsoAirDays(item.AirDays));
        }

        // 7. Movies: In-progress (Continue Watching) + Unwatched Favorites.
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

    private Dictionary<Guid, List<EpisodeSnapshot>> LoadEpisodesForSeriesBatch(JellyfinUser user, Guid[] seriesIds)
    {
        var grouped = new Dictionary<Guid, List<EpisodeSnapshot>>(seriesIds.Length);
        if (seriesIds.Length == 0)
        {
            return grouped;
        }

        var rawEpisodes = _libraryManager.GetItemList(new InternalItemsQuery(user)
        {
            AncestorIds = seriesIds,
            IncludeItemTypes = [BaseItemKind.Episode],
            Recursive = true
        });

        foreach (var ep in rawEpisodes.OfType<Episode>())
        {
            var seasonNum = ep.ParentIndexNumber ?? 0;
            var epNum = ep.IndexNumber ?? 0;
            if (seasonNum <= 0 || epNum <= 0 || ep.SeriesId == Guid.Empty)
            {
                continue;
            }

            var userData = _userDataManager.GetUserData(user, ep);
            DateOnly? premiereDate = ep.PremiereDate.HasValue
                ? ExtractPremiereDate(ep.PremiereDate.Value)
                : null;

            if (!grouped.TryGetValue(ep.SeriesId, out var list))
            {
                list = new List<EpisodeSnapshot>();
                grouped[ep.SeriesId] = list;
            }

            var posTicks = userData?.PlaybackPositionTicks ?? 0;
            var pct = ComputeResumePercent(posTicks, ep.RunTimeTicks, userData?.Played == true);

            list.Add(new EpisodeSnapshot(
                EpisodeId: ep.Id,
                SeriesId: ep.SeriesId,
                SeasonNumber: seasonNum,
                EpisodeNumber: epNum,
                Name: ep.Name ?? string.Empty,
                RuntimeMinutes: TicksToMinutes(ep.RunTimeTicks),
                PremiereDate: premiereDate,
                IsPlayed: userData?.Played == true,
                LastPlayedDateUtc: userData?.LastPlayedDate,
                DateCreatedUtc: ep.DateCreated == default ? null : ep.DateCreated,
                IsMissing: ep.LocationType == LocationType.Virtual,
                ImageTag: null,
                Overview: TruncateOverview(ep.Overview),
                PlaybackPositionTicks: posTicks,
                PlaybackProgressPercent: pct));
        }

        foreach (var list in grouped.Values)
        {
            list.Sort((a, b) =>
            {
                var sCmp = a.SeasonNumber.CompareTo(b.SeasonNumber);
                return sCmp != 0 ? sCmp : a.EpisodeNumber.CompareTo(b.EpisodeNumber);
            });
        }

        return grouped;
    }

    private Dictionary<Guid, Guid> LoadNextUpEpisodeIdsBatch(JellyfinUser user, Guid[] seriesIds)
    {
        var result = new Dictionary<Guid, Guid>();
        if (seriesIds.Length == 0)
        {
            return result;
        }

        var wanted = seriesIds.ToHashSet();
        try
        {
            var nextUp = _tvSeriesManager.GetNextUp(
                new NextUpQuery
                {
                    User = user,
                    Limit = 100,
                    EnableRewatching = false
                },
                new DtoOptions(false));

            if (nextUp.Items is not null)
            {
                foreach (var ep in nextUp.Items.OfType<Episode>())
                {
                    if (ep.SeriesId != Guid.Empty && wanted.Contains(ep.SeriesId))
                    {
                        result.TryAdd(ep.SeriesId, ep.Id);
                    }
                }
            }
        }
        catch
        {
            // Fallback gracefully to chronological unwatched episode resolution.
        }

        return result;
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

    private static int? ComputeResumePercent(long positionTicks, long? runtimeTicks, bool isPlayed)
    {
        if (isPlayed || positionTicks <= 0 || !runtimeTicks.HasValue || runtimeTicks.Value <= 0)
        {
            return null;
        }

        return Math.Clamp((int)Math.Round(positionTicks * 100.0 / runtimeTicks.Value), 1, 99);
    }

    private static string? TruncateOverview(string? overview)
    {
        if (string.IsNullOrWhiteSpace(overview))
        {
            return null;
        }

        var trimmed = overview.Trim();
        return trimmed.Length <= 420 ? trimmed : trimmed[..417].TrimEnd() + "...";
    }

    private static int? TicksToMinutes(long? ticks)
    {
        if (!ticks.HasValue || ticks.Value <= 0)
        {
            return null;
        }

        return Math.Max(1, (int)Math.Round(TimeSpan.FromTicks(ticks.Value).TotalMinutes));
    }

    /// <summary>
    /// Extracts the true broadcast calendar date from Jellyfin's stored PremiereDate.
    /// Jellyfin frequently persists local-midnight dates (e.g. CET/CEST UTC+1/+2) as UTC timestamps
    /// like 23:00Z or 22:00Z on the previous UTC day; snapping UTC timestamps &gt;= 18:00Z forward
    /// restores the intended broadcast date even when Jellyfin runs in a UTC Docker container.
    /// </summary>
    public static DateOnly ExtractPremiereDate(DateTime premiereDate)
    {
        if (premiereDate.Kind == DateTimeKind.Utc)
        {
            if (premiereDate.TimeOfDay == TimeSpan.Zero)
            {
                return DateOnly.FromDateTime(premiereDate);
            }

            if (premiereDate.TimeOfDay >= TimeSpan.FromHours(18))
            {
                return DateOnly.FromDateTime(premiereDate.AddHours(6));
            }

            return DateOnly.FromDateTime(premiereDate);
        }

        return DateOnly.FromDateTime(premiereDate);
    }

    private static IReadOnlyList<IsoWeekday>? ExtractIsoAirDays(DayOfWeek[]? airDays)
    {
        if (airDays is null || airDays.Length == 0)
        {
            return null;
        }

        return airDays.Select(TimeSlotHelpers.ToIsoWeekday).Distinct().ToList();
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
