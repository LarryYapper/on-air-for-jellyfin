using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Services;
using Jellyfin.Plugin.OnAir.Storage;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class UserWatchPlanStoreTests : IDisposable
{
    private readonly string _tempDir;

    public UserWatchPlanStoreTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"onair-tests-{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempDir);
    }

    public void Dispose()
    {
        if (Directory.Exists(_tempDir))
        {
            Directory.Delete(_tempDir, recursive: true);
        }
    }

    [Fact]
    public async Task PerUserIsolation_AndAtomicRoundTrip_WorksCleanly()
    {
        var store = new UserWatchPlanStore(_tempDir);
        var userA = Guid.NewGuid();
        var userB = Guid.NewGuid();
        var showA = Guid.NewGuid();
        var showB = Guid.NewGuid();

        await store.UpdateAsync(userA, p =>
        {
            p.Shows.Add(new TrackedShow
            {
                SeriesId = showA,
                Weekdays = [1, 3],
                WeekdayTimeSlots = new Dictionary<int, List<DayPart>> { [1] = [DayPart.Morning, DayPart.Evening] }
            });
        });

        await store.UpdateAsync(userB, p =>
        {
            p.Shows.Add(new TrackedShow { SeriesId = showB, Weekdays = [6] });
        });

        var loadedA = await store.GetAsync(userA);
        var loadedB = await store.GetAsync(userB);

        var sa = Assert.Single(loadedA.Shows);
        Assert.Equal(showA, sa.SeriesId);
        Assert.Equal([DayPart.Morning, DayPart.Evening], sa.WeekdayTimeSlots[1]);
        Assert.Equal([DayPart.Evening], sa.WeekdayTimeSlots[3]); // Normalized fallback slot seeded!

        var sb = Assert.Single(loadedB.Shows);
        Assert.Equal(showB, sb.SeriesId);
    }

    [Fact]
    public async Task ConcurrentUpdates_SameUser_PreservesAllWritesWithoutLoss()
    {
        var store = new UserWatchPlanStore(_tempDir);
        var userId = Guid.NewGuid();
        var showIds = Enumerable.Range(0, 20).Select(_ => Guid.NewGuid()).ToList();

        await Task.WhenAll(showIds.Select(id => store.UpdateAsync(userId, p =>
        {
            p.Shows.Add(new TrackedShow { SeriesId = id, Weekdays = [1] });
        })));

        var loaded = await store.GetAsync(userId);
        Assert.Equal(20, loaded.Shows.Count);
        Assert.Equal(showIds.ToHashSet(), loaded.Shows.Select(s => s.SeriesId).ToHashSet());
    }

    [Fact]
    public async Task CorruptFile_BacksUpAndRecoversDefaultPlan()
    {
        var store = new UserWatchPlanStore(_tempDir);
        var userId = Guid.NewGuid();
        var userFile = Path.Combine(_tempDir, "users", $"{userId:N}.json");
        Directory.CreateDirectory(Path.GetDirectoryName(userFile)!);
        await File.WriteAllTextAsync(userFile, "{ this is not valid json");

        var loaded = await store.GetAsync(userId);
        Assert.NotNull(loaded);
        Assert.Empty(loaded.Shows);

        var backups = Directory.GetFiles(Path.Combine(_tempDir, "users"), $"{userId:N}.json.corrupt.*");
        Assert.Single(backups);
    }

    [Fact]
    public void WebTransformationCallbacks_InjectAndRemove_AreIdempotent()
    {
        const string original = "<!doctype html><html><head></head><body><div id=\"root\"></div></body></html>";

        var once = WebTransformationCallbacks.InjectIntoHtml(original, "1.0.0", string.Empty);
        Assert.Contains("/OnAir/client.js?v=1.0.0", once);
        Assert.Contains("/OnAir/client.css?v=1.0.0", once);
        Assert.EndsWith("</body></html>", once);

        var twice = WebTransformationCallbacks.InjectIntoHtml(once, "1.0.1");
        Assert.DoesNotContain("1.0.0", twice);
        Assert.Contains("1.0.1", twice);

        var payload = new PatchRequestPayload { Contents = original };
        var transformed = WebTransformationCallbacks.TransformIndexHtml(payload);
        Assert.Equal(transformed, payload.Contents);
        Assert.Contains("on-air-plugin:start", transformed);

        var stripped = WebTransformationCallbacks.RemoveFromHtml(twice);
        Assert.Equal(original, stripped);
    }

    [Fact]
    public async Task LegacyPlanWithDuplicateScheduledMovies_DeduplicatesAutomaticallyOnLoad()
    {
        var store = new UserWatchPlanStore(_tempDir);
        var userId = Guid.NewGuid();
        var dupMovieId = Guid.NewGuid();
        var tiedMovieId = Guid.NewGuid();
        var otherMovieId = Guid.NewGuid();

        var userFile = Path.Combine(_tempDir, "users", $"{userId:N}.json");
        Directory.CreateDirectory(Path.GetDirectoryName(userFile)!);

        var legacyJson = $$"""
        {
          "schemaVersion": 1,
          "shows": [],
          "movieWatchlist": [],
          "scheduledMovies": [
            { "movieId": "{{dupMovieId}}", "date": "2026-12-26", "addedAtUtc": "2026-12-26T18:00:00Z" },
            { "movieId": "{{dupMovieId}}", "date": "2026-12-27", "addedAtUtc": "2026-12-26T18:05:00Z" },
            { "movieId": "{{dupMovieId}}", "date": "2026-12-28", "addedAtUtc": "2026-12-26T18:02:00Z" },
            { "movieId": "{{tiedMovieId}}", "date": "2026-12-30", "addedAtUtc": "2026-12-26T17:00:00Z" },
            { "movieId": "{{tiedMovieId}}", "date": "2026-12-29", "addedAtUtc": "2026-12-26T17:00:00Z" },
            { "movieId": "{{otherMovieId}}", "date": "2026-12-26", "addedAtUtc": "2026-12-26T16:00:00Z" }
          ],
          "preferences": {}
        }
        """;
        await File.WriteAllTextAsync(userFile, legacyJson);

        var loaded = await store.GetAsync(userId);
        Assert.Equal(3, loaded.ScheduledMovies.Count);

        // Most recently added entry wins for dupMovieId (2026-12-27 at 18:05Z).
        var healedDup = Assert.Single(loaded.ScheduledMovies, m => m.MovieId == dupMovieId);
        Assert.Equal(new DateOnly(2026, 12, 27), healedDup.Date);

        // Equal AddedAtUtc ties break cleanly to earliest date (2026-12-29).
        var healedTied = Assert.Single(loaded.ScheduledMovies, m => m.MovieId == tiedMovieId);
        Assert.Equal(new DateOnly(2026, 12, 29), healedTied.Date);

        // Distinct movie remains intact.
        var keptOther = Assert.Single(loaded.ScheduledMovies, m => m.MovieId == otherMovieId);
        Assert.Equal(new DateOnly(2026, 12, 26), keptOther.Date);
    }
}
