using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using Jellyfin.Plugin.OnAir.Models;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.OnAir.Storage;

/// <summary>
/// Per-user atomic JSON file persistence for On Air watch plans.
/// Thread-safe per userId via SemaphoreSlim and atomic temp-file replacement.
/// </summary>
public sealed class UserWatchPlanStore
{
    public static readonly JsonSerializerOptions SerializerOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        WriteIndented = true,
        Converters =
        {
            new JsonStringEnumConverter(JsonNamingPolicy.CamelCase)
        }
    };

    private readonly string _usersDirectory;
    private readonly Func<UserPreferences> _defaultPreferencesFactory;
    private readonly ILogger<UserWatchPlanStore>? _logger;
    private readonly ConcurrentDictionary<Guid, SemaphoreSlim> _locks = new();
    private readonly ConcurrentDictionary<Guid, CachedPlanEntry> _memoryCache = new();

    private sealed record CachedPlanEntry(string SerializedJson, DateTime FileLastWriteUtc, bool FileExisted);

    public UserWatchPlanStore(
        string dataRootDirectory,
        Func<UserPreferences>? defaultPreferencesFactory = null,
        ILogger<UserWatchPlanStore>? logger = null)
    {
        _usersDirectory = Path.Combine(dataRootDirectory, "users");
        _defaultPreferencesFactory = defaultPreferencesFactory ?? (() => new UserPreferences());
        _logger = logger;
        Directory.CreateDirectory(_usersDirectory);
    }

    public async Task<WatchPlanData> GetAsync(Guid userId, CancellationToken cancellationToken = default)
    {
        var gate = _locks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            return await ReadUnlockedAsync(userId, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    public async Task<WatchPlanData> UpdateAsync(
        Guid userId,
        Action<WatchPlanData> mutator,
        CancellationToken cancellationToken = default)
    {
        var gate = _locks.GetOrAdd(userId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var data = await ReadUnlockedAsync(userId, cancellationToken).ConfigureAwait(false);
            mutator(data);
            NormalizePlan(data);
            await WriteUnlockedAsync(userId, data, cancellationToken).ConfigureAwait(false);
            return data;
        }
        finally
        {
            gate.Release();
        }
    }

    private string GetUserFilePath(Guid userId) => Path.Combine(_usersDirectory, $"{userId:N}.json");

    private async Task<WatchPlanData> ReadUnlockedAsync(Guid userId, CancellationToken cancellationToken)
    {
        var path = GetUserFilePath(userId);
        var exists = File.Exists(path);
        if (!exists)
        {
            _memoryCache.TryRemove(userId, out _);
            return CreateDefaultPlan();
        }

        var lastWriteUtc = File.GetLastWriteTimeUtc(path);
        if (_memoryCache.TryGetValue(userId, out var cached) &&
            cached.FileExisted &&
            cached.FileLastWriteUtc == lastWriteUtc)
        {
            var cloned = JsonSerializer.Deserialize<WatchPlanData>(cached.SerializedJson, SerializerOptions);
            if (cloned is not null)
            {
                return cloned;
            }
        }

        try
        {
            var json = await File.ReadAllTextAsync(path, cancellationToken).ConfigureAwait(false);
            var parsed = JsonSerializer.Deserialize<WatchPlanData>(json, SerializerOptions);

            if (parsed is null)
            {
                return CreateDefaultPlan();
            }

            NormalizePlan(parsed);
            var normalizedJson = JsonSerializer.Serialize(parsed, SerializerOptions);
            _memoryCache[userId] = new CachedPlanEntry(normalizedJson, lastWriteUtc, FileExisted: true);
            return parsed;
        }
        catch (Exception ex) when (ex is JsonException or IOException)
        {
            _logger?.LogWarning(ex, "On Air: Failed to read user watch plan at {Path}; backing up corrupt file and resetting.", path);
            _memoryCache.TryRemove(userId, out _);
            TryBackupCorruptFile(path);
            return CreateDefaultPlan();
        }
    }

    private async Task WriteUnlockedAsync(Guid userId, WatchPlanData data, CancellationToken cancellationToken)
    {
        Directory.CreateDirectory(_usersDirectory);
        var path = GetUserFilePath(userId);
        var tmpPath = $"{path}.{Guid.NewGuid():N}.tmp";

        try
        {
            var json = JsonSerializer.Serialize(data, SerializerOptions);
            await File.WriteAllTextAsync(tmpPath, json, cancellationToken).ConfigureAwait(false);
            File.Move(tmpPath, path, overwrite: true);

            var lastWriteUtc = File.GetLastWriteTimeUtc(path);
            _memoryCache[userId] = new CachedPlanEntry(json, lastWriteUtc, FileExisted: true);
        }
        catch
        {
            if (File.Exists(tmpPath))
            {
                try
                {
                    File.Delete(tmpPath);
                }
                catch
                {
                    // Best-effort cleanup of temp file.
                }
            }

            throw;
        }
    }

    private void TryBackupCorruptFile(string path)
    {
        try
        {
            if (File.Exists(path))
            {
                var backupPath = $"{path}.corrupt.{DateTime.UtcNow:yyyyMMddHHmmss}";
                File.Move(path, backupPath, overwrite: true);
            }
        }
        catch
        {
            // Ignore backup errors.
        }
    }

    private WatchPlanData CreateDefaultPlan()
    {
        var prefs = _defaultPreferencesFactory();
        prefs.Normalize();
        return new WatchPlanData
        {
            SchemaVersion = 1,
            Preferences = prefs
        };
    }

    private static void NormalizePlan(WatchPlanData data)
    {
        data.Shows ??= new List<TrackedShow>();
        data.NormalizeDismissedUnassigned();
        data.NormalizeDismissedWaitingAlerts();
        data.MovieWatchlist ??= new List<WatchlistMovie>();
        data.NormalizeScheduledMovies();
        data.Preferences ??= new UserPreferences();
        data.Preferences.Normalize();

        foreach (var show in data.Shows)
        {
            show.Normalize();
        }
    }
}
