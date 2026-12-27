using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Services;
using Jellyfin.Plugin.OnAir.Storage;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class DismissedUnassignedShowsTests : IDisposable
{
    private readonly string _tempDir;

    public DismissedUnassignedShowsTests()
    {
        _tempDir = Path.Combine(Path.GetTempPath(), $"onair-dismiss-tests-{Guid.NewGuid():N}");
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
    public void FilterUnassignedWatchingShows_ExcludesTrackedAndDismissed_AndRestoresWhenUndismissed()
    {
        var trackedId = Guid.NewGuid();
        var dismissedId = Guid.NewGuid();
        var visibleId = Guid.NewGuid();

        var candidates = new List<UnassignedWatchingShowDto>
        {
            new() { SeriesId = trackedId, Title = "Tracked Show", Name = "Tracked Show", Source = "continueWatching" },
            new() { SeriesId = dismissedId, Title = "Dismissed Show", Name = "Dismissed Show", Source = "nextUp" },
            new() { SeriesId = visibleId, Title = "Visible Show", Name = "Visible Show", Source = "nextUp" }
        };

        var plan = new WatchPlanData
        {
            Shows = [new TrackedShow { SeriesId = trackedId, Weekdays = [1] }]
        };
        plan.DismissUnassignedSeries(dismissedId);

        var filtered = JellyfinLibraryAdapter.FilterUnassignedWatchingShows(candidates, plan);
        var onlyVisible = Assert.Single(filtered);
        Assert.Equal(visibleId, onlyVisible.SeriesId);

        // Restoring the dismissed show brings it back into Unassigned immediately.
        plan.RestoreUnassignedSeries(dismissedId);
        var afterRestore = JellyfinLibraryAdapter.FilterUnassignedWatchingShows(candidates, plan);
        Assert.Equal(2, afterRestore.Count);
        Assert.Equal([dismissedId, visibleId], afterRestore.Select(x => x.SeriesId).ToArray());
    }

    [Fact]
    public async Task DismissedUnassignedSeriesIds_PersistsAndNormalizesInStore()
    {
        var store = new UserWatchPlanStore(_tempDir);
        var userId = Guid.NewGuid();
        var seriesA = Guid.NewGuid();
        var seriesB = Guid.NewGuid();

        await store.UpdateAsync(userId, plan =>
        {
            plan.DismissedUnassignedSeriesIds.Add(seriesA);
            plan.DismissedUnassignedSeriesIds.Add(seriesA); // duplicate
            plan.DismissedUnassignedSeriesIds.Add(Guid.Empty); // invalid
            plan.DismissUnassignedSeries(seriesB);
        });

        var loaded = await store.GetAsync(userId);
        Assert.Equal([seriesA, seriesB], loaded.DismissedUnassignedSeriesIds);

        await store.UpdateAsync(userId, plan => plan.RestoreUnassignedSeries(seriesA));
        var afterRestore = await store.GetAsync(userId);
        Assert.Equal([seriesB], afterRestore.DismissedUnassignedSeriesIds);
    }

    [Fact]
    public void ApplyUpsertShowToPlan_AutoUnskipsDismissedSeries()
    {
        var seriesId = Guid.NewGuid();
        var otherDismissedId = Guid.NewGuid();

        var plan = new WatchPlanData();
        plan.DismissUnassignedSeries(seriesId);
        plan.DismissUnassignedSeries(otherDismissedId);

        Assert.Contains(seriesId, plan.DismissedUnassignedSeriesIds);

        OnAirService.ApplyUpsertShowToPlan(
            plan,
            seriesId,
            new UpsertShowRequestDto
            {
                Mode = ShowMode.Library,
                Status = ShowStatus.Active,
                Weekdays = [2, 5],
                PreferredTimeOfDay = DayPart.Evening
            },
            ShowMode.Library);

        Assert.DoesNotContain(seriesId, plan.DismissedUnassignedSeriesIds);
        Assert.Contains(otherDismissedId, plan.DismissedUnassignedSeriesIds);
        Assert.Single(plan.Shows, s => s.SeriesId == seriesId);
    }

    [Fact]
    public void ApplyOnboardingToPlan_RecordsSkippedSeriesIdsAndActionSkip_AndUnskipsTrackedShows()
    {
        var trackedPreviouslyDismissed = Guid.NewGuid();
        var skippedViaAction = Guid.NewGuid();
        var skippedViaList = Guid.NewGuid();
        var trackedAlsoInSkippedList = Guid.NewGuid();

        var plan = new WatchPlanData();
        plan.DismissUnassignedSeries(trackedPreviouslyDismissed);

        var request = new OnboardingApplyRequestDto
        {
            MarkSetupCompleted = true,
            Shows =
            [
                new OnboardingShowSelectionDto
                {
                    SeriesId = trackedPreviouslyDismissed,
                    Action = "library",
                    Weekdays = [1, 4],
                    PreferredTimeOfDay = DayPart.Evening
                },
                new OnboardingShowSelectionDto
                {
                    SeriesId = trackedAlsoInSkippedList,
                    Action = "waiting",
                    PreferredTimeOfDay = DayPart.Evening
                },
                new OnboardingShowSelectionDto
                {
                    SeriesId = skippedViaAction,
                    Action = "skip"
                }
            ],
            SkippedSeriesIds = [skippedViaAction, skippedViaList, trackedAlsoInSkippedList, Guid.Empty]
        };

        OnAirService.ApplyOnboardingToPlan(plan, request);

        Assert.True(plan.Preferences.SetupCompleted);
        Assert.DoesNotContain(trackedPreviouslyDismissed, plan.DismissedUnassignedSeriesIds);
        Assert.DoesNotContain(trackedAlsoInSkippedList, plan.DismissedUnassignedSeriesIds);
        Assert.Equal(
            new HashSet<Guid> { skippedViaAction, skippedViaList },
            plan.DismissedUnassignedSeriesIds.ToHashSet());
        Assert.Equal(2, plan.DismissedUnassignedSeriesIds.Count); // Deduplicated

        var candidates = new List<UnassignedWatchingShowDto>
        {
            new() { SeriesId = trackedPreviouslyDismissed, Title = "Tracked", Name = "Tracked" },
            new() { SeriesId = skippedViaAction, Title = "Skipped Action", Name = "Skipped Action" },
            new() { SeriesId = skippedViaList, Title = "Skipped List", Name = "Skipped List" }
        };
        Assert.Empty(JellyfinLibraryAdapter.FilterUnassignedWatchingShows(candidates, plan));
    }

    [Fact]
    public void ApplyResetToPlan_ClearsDismissedUnassignedSeriesIds()
    {
        var seriesA = Guid.NewGuid();
        var seriesB = Guid.NewGuid();

        var plan = new WatchPlanData
        {
            Shows = [new TrackedShow { SeriesId = seriesA, Weekdays = [1] }],
            MovieWatchlist = [new WatchlistMovie { MovieId = Guid.NewGuid() }],
            ScheduledMovies = [new ScheduledMovie { MovieId = Guid.NewGuid(), Date = new DateOnly(2026, 12, 27) }],
            Preferences = new UserPreferences { SetupCompleted = true, SetupDismissed = true }
        };
        plan.DismissUnassignedSeries(seriesB);

        OnAirService.ApplyResetToPlan(plan);

        Assert.Empty(plan.Shows);
        Assert.Empty(plan.DismissedUnassignedSeriesIds);
        Assert.Empty(plan.MovieWatchlist);
        Assert.Empty(plan.ScheduledMovies);
        Assert.False(plan.Preferences.SetupCompleted);
        Assert.False(plan.Preferences.SetupDismissed);

        var candidates = new List<UnassignedWatchingShowDto>
        {
            new() { SeriesId = seriesB, Title = "Show B", Name = "Show B" }
        };
        var visible = JellyfinLibraryAdapter.FilterUnassignedWatchingShows(candidates, plan);
        Assert.Single(visible, x => x.SeriesId == seriesB);
    }
}
