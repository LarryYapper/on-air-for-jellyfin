using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Library;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Subscribes to Jellyfin watch-state and library events to keep On Air's snapshot caches fresh
/// and automatically move non-ended shows to "Waiting for Next Season" the moment a user finishes
/// the last episode of the last published season.
/// </summary>
public sealed class WatchProgressMonitorService : IHostedService, IDisposable
{
    private readonly IUserDataManager _userDataManager;
    private readonly ILibraryManager _libraryManager;
    private readonly JellyfinLibraryAdapter _libraryAdapter;
    private readonly OnAirService _onAirService;
    private readonly ILogger<WatchProgressMonitorService> _logger;

    public WatchProgressMonitorService(
        IUserDataManager userDataManager,
        ILibraryManager libraryManager,
        JellyfinLibraryAdapter libraryAdapter,
        OnAirService onAirService,
        ILogger<WatchProgressMonitorService> logger)
    {
        _userDataManager = userDataManager;
        _libraryManager = libraryManager;
        _libraryAdapter = libraryAdapter;
        _onAirService = onAirService;
        _logger = logger;
    }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        _userDataManager.UserDataSaved += OnUserDataSaved;
        _libraryManager.ItemAdded += OnLibraryItemChanged;
        _libraryManager.ItemUpdated += OnLibraryItemChanged;
        _libraryManager.ItemRemoved += OnLibraryItemChanged;
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        Detach();
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        Detach();
    }

    private void Detach()
    {
        _userDataManager.UserDataSaved -= OnUserDataSaved;
        _libraryManager.ItemAdded -= OnLibraryItemChanged;
        _libraryManager.ItemUpdated -= OnLibraryItemChanged;
        _libraryManager.ItemRemoved -= OnLibraryItemChanged;
    }

    private void OnUserDataSaved(object? sender, UserDataSaveEventArgs e)
    {
        if (e.UserId == Guid.Empty)
        {
            return;
        }

        // Always invalidate this user's cached snapshots immediately when watch progress changes.
        _libraryAdapter.InvalidateUserCache(e.UserId);

        if (e.Item is Episode episode && episode.SeriesId != Guid.Empty && e.UserData?.Played == true)
        {
            var userId = e.UserId;
            var seriesId = episode.SeriesId;
            _ = Task.Run(async () =>
            {
                try
                {
                    await _onAirService.EvaluateAutoWaitingForSeriesAsync(userId, seriesId).ConfigureAwait(false);
                }
                catch (Exception ex)
                {
                    _logger.LogDebug(ex, "On Air: Background auto-waiting check failed for series {SeriesId}.", seriesId);
                }
            });
        }
    }

    private void OnLibraryItemChanged(object? sender, ItemChangeEventArgs e)
    {
        if (e.Item is Series or Episode or Movie)
        {
            _libraryAdapter.InvalidateAllCaches();
        }
    }
}
