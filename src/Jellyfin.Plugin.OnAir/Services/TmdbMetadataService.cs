using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Text.Json;
using Jellyfin.Plugin.OnAir.Models;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Optional server-side cached TMDB TV metadata client.
/// Uses only the admin-configured API key (never sent to browsers) and degrades gracefully when unconfigured or offline.
/// </summary>
public sealed class TmdbMetadataService
{
    private const string BaseUrl = "https://api.themoviedb.org/3";

    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ILogger<TmdbMetadataService> _logger;
    private readonly ConcurrentDictionary<string, CacheEntry> _cache = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, Task<TmdbShowInfo?>> _inflight = new(StringComparer.Ordinal);

    public TmdbMetadataService(
        IHttpClientFactory httpClientFactory,
        ILogger<TmdbMetadataService> logger)
    {
        _httpClientFactory = httpClientFactory;
        _logger = logger;
    }

    public bool IsConfigured => !string.IsNullOrWhiteSpace(GetApiKey());

    public void ClearCache() => _cache.Clear();

    /// <summary>
    /// Searches TMDB TV shows by title so users can add external (non-Jellyfin) shows with automatic
    /// poster art, TMDB ID, airing dates, and waiting-shelf detection.
    /// </summary>
    public async Task<List<ExternalTmdbSearchResultDto>> SearchTvShowsAsync(
        string query,
        CancellationToken cancellationToken = default)
    {
        var trimmed = query?.Trim() ?? string.Empty;
        var apiKey = GetApiKey();
        if (string.IsNullOrEmpty(trimmed) || string.IsNullOrEmpty(apiKey))
        {
            return new List<ExternalTmdbSearchResultDto>();
        }

        try
        {
            var client = _httpClientFactory.CreateClient("OnAir.Tmdb");
            client.Timeout = TimeSpan.FromSeconds(8);

            var rel = $"/search/tv?query={Uri.EscapeDataString(trimmed)}&include_adult=false";
            using var doc = await SendTmdbJsonAsync(client, rel, apiKey, cancellationToken).ConfigureAwait(false);
            if (doc is null || !doc.RootElement.TryGetProperty("results", out var resultsEl) || resultsEl.ValueKind != JsonValueKind.Array)
            {
                return new List<ExternalTmdbSearchResultDto>();
            }

            var list = new List<ExternalTmdbSearchResultDto>();
            foreach (var item in resultsEl.EnumerateArray())
            {
                if (list.Count >= 12)
                {
                    break;
                }

                var id = GetInt(item, "id");
                var name = GetString(item, "name");
                if (!id.HasValue || string.IsNullOrWhiteSpace(name))
                {
                    continue;
                }

                var orig = GetString(item, "original_name");
                var firstAir = GetString(item, "first_air_date");
                int? year = null;
                if (!string.IsNullOrWhiteSpace(firstAir) && firstAir.Length >= 4 && int.TryParse(firstAir[..4], out var parsedYear))
                {
                    year = parsedYear;
                }

                var posterPath = GetString(item, "poster_path");
                var posterUrl = !string.IsNullOrWhiteSpace(posterPath)
                    ? $"https://image.tmdb.org/t/p/w342{posterPath}"
                    : null;

                list.Add(new ExternalTmdbSearchResultDto
                {
                    TmdbId = id.Value.ToString(),
                    Title = name.Trim(),
                    OriginalTitle = string.Equals(orig, name, StringComparison.OrdinalIgnoreCase) ? null : orig?.Trim(),
                    FirstAirYear = year,
                    PosterUrl = posterUrl,
                    Overview = GetString(item, "overview")?.Trim()
                });
            }

            return list;
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "On Air: TMDB TV search failed for query '{Query}'.", trimmed);
            return new List<ExternalTmdbSearchResultDto>();
        }
    }

    /// <summary>
    /// Validates a TMDB v3 API key or v4 Read Access Token against TMDB's lightweight /3/configuration endpoint.
    /// </summary>
    public async Task<(bool Valid, string Message)> ValidateApiKeyAsync(
        string apiKey,
        CancellationToken cancellationToken = default)
    {
        var trimmed = apiKey?.Trim() ?? string.Empty;
        if (string.IsNullOrEmpty(trimmed))
        {
            return (false, "Please enter a TMDB v3 API key or v4 Read Access Token.");
        }

        try
        {
            var client = _httpClientFactory.CreateClient("OnAir.Tmdb");
            client.Timeout = TimeSpan.FromSeconds(8);

            var isV4Bearer = trimmed.Length > 60 && trimmed.Contains('.', StringComparison.Ordinal);
            var url = isV4Bearer
                ? $"{BaseUrl}/configuration"
                : $"{BaseUrl}/configuration?api_key={Uri.EscapeDataString(trimmed)}";

            using var req = new HttpRequestMessage(HttpMethod.Get, url);
            req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            if (isV4Bearer)
            {
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", trimmed);
            }

            using var resp = await client.SendAsync(req, cancellationToken).ConfigureAwait(false);
            if (resp.IsSuccessStatusCode)
            {
                return (true, isV4Bearer ? "Connected to TMDB (v4 Read Access Token)." : "Connected to TMDB (v3 API Key).");
            }

            if ((int)resp.StatusCode == 401)
            {
                return (false, "TMDB rejected that key (HTTP 401). Double-check your v3 API key or v4 Read Access Token.");
            }

            return (false, $"TMDB returned HTTP {(int)resp.StatusCode}. Please verify your key and try again.");
        }
        catch (TaskCanceledException)
        {
            return (false, "Timed out reaching api.themoviedb.org. Check server internet connectivity.");
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "On Air: TMDB key validation failed.");
            return (false, $"Could not reach TMDB: {ex.Message}");
        }
    }

    /// <summary>
    /// Returns currently cached TMDB metadata immediately without performing any network calls.
    /// </summary>
    public Dictionary<string, TmdbShowInfo> GetCachedShows(IEnumerable<string?> tmdbIds)
    {
        var result = new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal);
        foreach (var raw in tmdbIds)
        {
            if (string.IsNullOrWhiteSpace(raw))
            {
                continue;
            }

            var id = raw.Trim();
            if (_cache.TryGetValue(id, out var entry))
            {
                result[id] = entry.Info;
            }
        }

        return result;
    }

    /// <summary>
    /// Fast single-show summary lookup for interactive Airing mutations (e.g. adding or switching a show to Airing).
    /// Returns immediately from cache when fresh; otherwise awaits ONLY the lightweight /tv/{id} call
    /// up to <paramref name="maxWait"/> (never waiting on unrelated shows or heavy season episode lists),
    /// and schedules full season episode enrichment in the background.
    /// </summary>
    public async Task<TmdbShowInfo?> WarmShowSummaryFastAsync(
        string? tmdbId,
        TimeSpan maxWait,
        CancellationToken cancellationToken = default)
    {
        var apiKey = GetApiKey();
        if (string.IsNullOrWhiteSpace(apiKey) || string.IsNullOrWhiteSpace(tmdbId))
        {
            return null;
        }

        var id = tmdbId.Trim();
        var ttl = TimeSpan.FromHours(Math.Clamp(Plugin.Instance?.Configuration.TmdbCacheHours ?? 6, 1, 72));
        var now = DateTime.UtcNow;

        if (_cache.TryGetValue(id, out var cached) && now - cached.FetchedAtUtc < ttl)
        {
            if (!cached.HasSeasonEpisodes)
            {
                TriggerBackgroundSeasonRefresh(id, cached.Info, apiKey);
            }

            return cached.Info;
        }

        var summaryKey = $"{id}:0";
        var summaryTask = _inflight.GetOrAdd(summaryKey, _k => Task.Run(async () =>
        {
            try
            {
                var summary = await GetShowAsync(id, apiKey, includeSeasonEpisodes: false, CancellationToken.None)
                    .ConfigureAwait(false);
                if (summary is not null)
                {
                    TriggerBackgroundSeasonRefresh(id, summary, apiKey);
                }

                return summary;
            }
            finally
            {
                _inflight.TryRemove(summaryKey, out _);
            }
        }));

        if (maxWait > TimeSpan.Zero)
        {
            try
            {
                await summaryTask.WaitAsync(maxWait, cancellationToken).ConfigureAwait(false);
            }
            catch (TimeoutException)
            {
                // Soft-timeout reached; background task still completes and warms the cache.
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                // Soft-timeout reached.
            }
        }

        return _cache.TryGetValue(id, out var updated) ? updated.Info : null;
    }

    private void TriggerBackgroundSeasonRefresh(string tmdbId, TmdbShowInfo summaryInfo, string apiKey)
    {
        var latestSeasonNum = summaryInfo.NextEpisodeToAir?.SeasonNumber ?? summaryInfo.LastEpisodeToAir?.SeasonNumber;
        if (latestSeasonNum is not > 0)
        {
            return;
        }

        var fullKey = $"{tmdbId}:1";
        _inflight.GetOrAdd(fullKey, _k => Task.Run(async () =>
        {
            try
            {
                var client = _httpClientFactory.CreateClient("OnAir.Tmdb");
                client.Timeout = TimeSpan.FromSeconds(5);

                var episodes = await FetchSeasonEpisodesAsync(client, tmdbId, latestSeasonNum.Value, apiKey, CancellationToken.None)
                    .ConfigureAwait(false);
                var enriched = summaryInfo with { RecentAndUpcomingEpisodes = episodes };
                _cache[tmdbId] = new CacheEntry(enriched, DateTime.UtcNow, HasSeasonEpisodes: true);
                return (TmdbShowInfo?)enriched;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "On Air: Background TMDB season enrichment failed for TV ID {TmdbId}.", tmdbId);
                return summaryInfo;
            }
            finally
            {
                _inflight.TryRemove(fullKey, out _);
            }
        }));
    }

    /// <summary>
    /// Stale-while-revalidate TMDB fetch:
    /// - Returns immediately (0ms) when all requested IDs are fresh in memory cache.
    /// - Kicks off deduplicated background fetches (decoupled from caller timeout so the cache always warms up!)
    ///   for any missing/stale IDs.
    /// - Waits at most <paramref name="maxWait"/> (can be TimeSpan.Zero for instant non-blocking mutations)
    ///   and returns all currently available cached entries without ever hanging UI clicks.
    /// </summary>
    public async Task<Dictionary<string, TmdbShowInfo>> GetShowsFastAsync(
        IEnumerable<string?> tmdbIds,
        TimeSpan maxWait,
        bool includeSeasonEpisodes = true,
        CancellationToken cancellationToken = default)
    {
        var apiKey = GetApiKey();
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal);
        }

        var distinctIds = tmdbIds
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Select(id => id!.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        if (distinctIds.Count == 0)
        {
            return new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal);
        }

        var ttl = TimeSpan.FromHours(Math.Clamp(Plugin.Instance?.Configuration.TmdbCacheHours ?? 6, 1, 72));
        var now = DateTime.UtcNow;
        var staleIds = new List<string>();

        foreach (var id in distinctIds)
        {
            if (!_cache.TryGetValue(id, out var cached) ||
                now - cached.FetchedAtUtc >= ttl ||
                (includeSeasonEpisodes && !cached.HasSeasonEpisodes))
            {
                staleIds.Add(id);
            }
        }

        if (staleIds.Count > 0)
        {
            // Trigger deduplicated background fetches that finish warming the cache even if caller moves on.
            var refreshTasks = new List<Task<TmdbShowInfo?>>(staleIds.Count);
            foreach (var id in staleIds)
            {
                var key = $"{id}:{(includeSeasonEpisodes ? '1' : '0')}";
                var task = _inflight.GetOrAdd(key, _k => Task.Run(async () =>
                {
                    try
                    {
                        return await GetShowAsync(id, apiKey, includeSeasonEpisodes, CancellationToken.None)
                            .ConfigureAwait(false);
                    }
                    finally
                    {
                        _inflight.TryRemove(key, out _);
                    }
                }));
                refreshTasks.Add(task);
            }

            if (maxWait > TimeSpan.Zero)
            {
                var allDone = Task.WhenAll(refreshTasks);
                try
                {
                    await allDone.WaitAsync(maxWait, cancellationToken).ConfigureAwait(false);
                }
                catch (TimeoutException)
                {
                    // Soft-timeout reached; background tasks continue warming cache for next call.
                }
                catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
                {
                    // Soft-timeout reached.
                }
            }
        }

        return GetCachedShows(distinctIds);
    }

    public async Task<Dictionary<string, TmdbShowInfo>> GetShowsAsync(
        IEnumerable<string?> tmdbIds,
        CancellationToken cancellationToken = default,
        bool includeSeasonEpisodes = true)
    {
        var result = new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal);
        var apiKey = GetApiKey();
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            return result;
        }

        var distinctIds = tmdbIds
            .Where(id => !string.IsNullOrWhiteSpace(id))
            .Select(id => id!.Trim())
            .Distinct(StringComparer.Ordinal)
            .ToList();

        if (distinctIds.Count == 0)
        {
            return result;
        }

        // Bound concurrency politely for TMDB rate limits.
        var maxConcurrency = includeSeasonEpisodes ? 4 : 6;
        using var throttler = new SemaphoreSlim(maxConcurrency, maxConcurrency);
        var tasks = distinctIds.Select(async id =>
        {
            try
            {
                await throttler.WaitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                return;
            }

            try
            {
                var info = await GetShowAsync(id, apiKey, includeSeasonEpisodes, cancellationToken).ConfigureAwait(false);
                if (info is not null)
                {
                    lock (result)
                    {
                        result[id] = info;
                    }
                }
            }
            finally
            {
                throttler.Release();
            }
        });

        await Task.WhenAll(tasks).ConfigureAwait(false);
        return result;
    }

    private async Task<TmdbShowInfo?> GetShowAsync(
        string tmdbId,
        string apiKey,
        bool includeSeasonEpisodes,
        CancellationToken cancellationToken)
    {
        var ttl = TimeSpan.FromHours(Math.Clamp(Plugin.Instance?.Configuration.TmdbCacheHours ?? 6, 1, 72));
        var now = DateTime.UtcNow;

        if (_cache.TryGetValue(tmdbId, out var cached) && now - cached.FetchedAtUtc < ttl)
        {
            if (!includeSeasonEpisodes || cached.HasSeasonEpisodes)
            {
                return cached.Info;
            }
        }

        try
        {
            var client = _httpClientFactory.CreateClient("OnAir.Tmdb");
            client.Timeout = TimeSpan.FromSeconds(includeSeasonEpisodes ? 5 : 3.5);

            using var showDoc = await SendTmdbJsonAsync(client, $"/tv/{Uri.EscapeDataString(tmdbId)}", apiKey, cancellationToken)
                .ConfigureAwait(false);

            if (showDoc is null)
            {
                return cached?.Info;
            }

            var root = showDoc.RootElement;
            var status = GetString(root, "status");
            var nextEp = ParseEpisode(root, "next_episode_to_air");
            var lastEp = ParseEpisode(root, "last_episode_to_air");

            var summaryInfo = new TmdbShowInfo(
                TmdbId: tmdbId,
                Status: status,
                NextEpisodeToAir: nextEp,
                LastEpisodeToAir: lastEp,
                RecentAndUpcomingEpisodes: cached?.Info.RecentAndUpcomingEpisodes ?? []);

            // Cache summary immediately after hop 1 so concurrent/subsequent calls get status, next/last air dates
            // and hiatus placement right away without waiting for season episode lists.
            _cache[tmdbId] = new CacheEntry(summaryInfo, now, HasSeasonEpisodes: false);

            var latestSeasonNum = nextEp?.SeasonNumber ?? lastEp?.SeasonNumber;
            if (!includeSeasonEpisodes || latestSeasonNum is not > 0)
            {
                if (latestSeasonNum is not > 0)
                {
                    _cache[tmdbId] = new CacheEntry(summaryInfo, now, HasSeasonEpisodes: true);
                }

                return summaryInfo;
            }

            var episodes = await FetchSeasonEpisodesAsync(client, tmdbId, latestSeasonNum.Value, apiKey, cancellationToken)
                .ConfigureAwait(false);

            var fullInfo = summaryInfo with { RecentAndUpcomingEpisodes = episodes };
            _cache[tmdbId] = new CacheEntry(fullInfo, DateTime.UtcNow, HasSeasonEpisodes: true);
            return fullInfo;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogDebug(ex, "On Air: Failed TMDB lookup for TV ID {TmdbId}.", tmdbId);
            return _cache.TryGetValue(tmdbId, out var latestCached) ? latestCached.Info : cached?.Info;
        }
    }

    private static async Task<List<TmdbEpisodeInfo>> FetchSeasonEpisodesAsync(
        HttpClient client,
        string tmdbId,
        int seasonNumber,
        string apiKey,
        CancellationToken cancellationToken)
    {
        var episodes = new List<TmdbEpisodeInfo>();
        using var seasonDoc = await SendTmdbJsonAsync(
            client,
            $"/tv/{Uri.EscapeDataString(tmdbId)}/season/{seasonNumber}",
            apiKey,
            cancellationToken).ConfigureAwait(false);

        if (seasonDoc is not null &&
            seasonDoc.RootElement.TryGetProperty("episodes", out var epArr) &&
            epArr.ValueKind == JsonValueKind.Array)
        {
            foreach (var el in epArr.EnumerateArray())
            {
                var parsed = ParseEpisodeObject(el);
                if (parsed is not null)
                {
                    episodes.Add(parsed);
                }
            }
        }

        return episodes;
    }

    private static async Task<JsonDocument?> SendTmdbJsonAsync(
        HttpClient client,
        string relativePath,
        string apiKey,
        CancellationToken cancellationToken)
    {
        // Support both v4 Bearer tokens (long JWTs starting with eyJ) and v3 api_key query param.
        var isV4Bearer = apiKey.Length > 60 && apiKey.Contains('.', StringComparison.Ordinal);
        var sep = relativePath.Contains('?', StringComparison.Ordinal) ? "&" : "?";
        var url = isV4Bearer
            ? $"{BaseUrl}{relativePath}"
            : $"{BaseUrl}{relativePath}{sep}api_key={Uri.EscapeDataString(apiKey)}";

        using var req = new HttpRequestMessage(HttpMethod.Get, url);
        req.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
        if (isV4Bearer)
        {
            req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", apiKey);
        }

        using var resp = await client.SendAsync(req, cancellationToken).ConfigureAwait(false);
        if (!resp.IsSuccessStatusCode)
        {
            return null;
        }

        await using var stream = await resp.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false);
        return await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken).ConfigureAwait(false);
    }

    private static TmdbEpisodeInfo? ParseEpisode(JsonElement root, string propertyName)
    {
        if (!root.TryGetProperty(propertyName, out var el) || el.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        return ParseEpisodeObject(el);
    }

    private static TmdbEpisodeInfo? ParseEpisodeObject(JsonElement el)
    {
        var airDateStr = GetString(el, "air_date");
        if (string.IsNullOrWhiteSpace(airDateStr) || !DateOnly.TryParse(airDateStr, out var airDate))
        {
            return null;
        }

        var seasonNum = GetInt(el, "season_number");
        var epNum = GetInt(el, "episode_number");
        if (!seasonNum.HasValue || !epNum.HasValue || seasonNum.Value <= 0 || epNum.Value <= 0)
        {
            return null;
        }

        return new TmdbEpisodeInfo(
            SeasonNumber: seasonNum.Value,
            EpisodeNumber: epNum.Value,
            AirDate: airDate,
            Name: GetString(el, "name"),
            RuntimeMinutes: GetInt(el, "runtime"));
    }

    private static string? GetString(JsonElement el, string prop)
    {
        return el.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.String
            ? val.GetString()
            : null;
    }

    private static int? GetInt(JsonElement el, string prop)
    {
        return el.TryGetProperty(prop, out var val) && val.ValueKind == JsonValueKind.Number && val.TryGetInt32(out var num)
            ? num
            : null;
    }

    private static string GetApiKey() => Plugin.Instance?.Configuration.TmdbApiKey?.Trim() ?? string.Empty;

    private sealed record CacheEntry(TmdbShowInfo Info, DateTime FetchedAtUtc, bool HasSeasonEpisodes);
}
