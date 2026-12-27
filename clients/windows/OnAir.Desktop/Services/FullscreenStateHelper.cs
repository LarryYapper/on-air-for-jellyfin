namespace OnAir.Desktop.Services;

public sealed record WindowPresentationSnapshot(
    FormBorderStyle BorderStyle,
    FormWindowState WindowState,
    Rectangle Bounds);

/// <summary>
/// Tracks pre-fullscreen window state so entering/exiting true borderless fullscreen
/// is idempotent and preserves restored window bounds even if the app exits while fullscreen.
/// </summary>
public sealed class FullscreenStateHelper
{
    public bool IsFullscreen { get; private set; }

    public WindowPresentationSnapshot? SavedSnapshot { get; private set; }

    /// <summary>
    /// Transitions to fullscreen if not already fullscreen and returns the saved windowed snapshot.
    /// Returns null if already in fullscreen.
    /// </summary>
    public WindowPresentationSnapshot? TryEnter(
        FormBorderStyle currentBorderStyle,
        FormWindowState currentWindowState,
        Rectangle currentBounds,
        Rectangle restoreBounds)
    {
        if (IsFullscreen)
        {
            return null;
        }

        var effectiveBounds = currentWindowState == FormWindowState.Normal ? currentBounds : restoreBounds;
        SavedSnapshot = new WindowPresentationSnapshot(currentBorderStyle, currentWindowState, effectiveBounds);
        IsFullscreen = true;
        return SavedSnapshot;
    }

    /// <summary>
    /// Exits fullscreen if active and returns the snapshot to restore.
    /// Returns null if not currently fullscreen.
    /// </summary>
    public WindowPresentationSnapshot? TryExit()
    {
        if (!IsFullscreen)
        {
            return null;
        }

        var snapshot = SavedSnapshot;
        SavedSnapshot = null;
        IsFullscreen = false;
        return snapshot;
    }

    /// <summary>
    /// Computes the window bounds that should be persisted to disk when closing the app.
    /// If currently fullscreen, returns the saved non-fullscreen bounds instead of monitor bounds.
    /// </summary>
    public WindowBoundsState GetPersistableBounds(
        FormWindowState currentWindowState,
        Rectangle currentBounds,
        Rectangle restoreBounds)
    {
        if (IsFullscreen && SavedSnapshot is not null)
        {
            return new WindowBoundsState(
                SavedSnapshot.Bounds.X,
                SavedSnapshot.Bounds.Y,
                SavedSnapshot.Bounds.Width,
                SavedSnapshot.Bounds.Height,
                SavedSnapshot.WindowState == FormWindowState.Maximized);
        }

        var bounds = currentWindowState == FormWindowState.Normal ? currentBounds : restoreBounds;
        return new WindowBoundsState(
            bounds.X,
            bounds.Y,
            bounds.Width,
            bounds.Height,
            currentWindowState == FormWindowState.Maximized);
    }
}
