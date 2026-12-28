using System.Runtime.InteropServices;
using System.Text.Json.Serialization;

namespace OnAir.Desktop.Services;

[StructLayout(LayoutKind.Sequential)]
public struct NativeRect
{
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;

    public NativeRect(int left, int top, int right, int bottom)
    {
        Left = left;
        Top = top;
        Right = right;
        Bottom = bottom;
    }

    public readonly int Width => Right - Left;
    public readonly int Height => Bottom - Top;
}

public sealed record PipStateDto(
    [property: JsonPropertyName("enabled")] bool Enabled,
    [property: JsonPropertyName("aspectRatio")] double AspectRatio);

public sealed record PipWindowSnapshot(
    FormBorderStyle BorderStyle,
    FormWindowState WindowState,
    Rectangle Bounds,
    Size MinimumSize,
    bool TopMost);

/// <summary>
/// Manages Picture-in-Picture (PiP) window state and fixed-aspect-ratio Win32 WM_SIZING geometry.
/// </summary>
public sealed class PipStateHelper
{
    public const double DefaultAspectRatio = 16.0 / 9.0;
    public const double MinAspectRatio = 0.5;
    public const double MaxAspectRatio = 3.0;
    public const int DefaultPipWidth = 480;
    public const int DefaultMinPipWidth = 280;
    public const int DefaultMinPipHeight = 140;
    public const int DefaultMargin = 24;

    // Win32 WM_SIZING wParam edge constants
    public const int WmszLeft = 1;
    public const int WmszRight = 2;
    public const int WmszTop = 3;
    public const int WmszTopLeft = 4;
    public const int WmszTopRight = 5;
    public const int WmszBottom = 6;
    public const int WmszBottomLeft = 7;
    public const int WmszBottomRight = 8;

    public bool IsPipActive { get; private set; }

    public double AspectRatio { get; private set; } = DefaultAspectRatio;

    public PipWindowSnapshot? SavedSnapshot { get; private set; }

    public static double ClampAspectRatio(double? requested)
    {
        if (!requested.HasValue || double.IsNaN(requested.Value) || double.IsInfinity(requested.Value) || requested.Value <= 0)
        {
            return DefaultAspectRatio;
        }

        return Math.Clamp(requested.Value, MinAspectRatio, MaxAspectRatio);
    }

    public static Size ComputeMinimumPipSize(double aspectRatio, int chromeWidth = 0, int chromeHeight = 0)
    {
        var ratio = ClampAspectRatio(aspectRatio);
        var minContentW = Math.Max(DefaultMinPipWidth, (int)Math.Round(DefaultMinPipHeight * ratio));
        var minContentH = Math.Max(DefaultMinPipHeight, (int)Math.Round(minContentW / ratio));
        return new Size(minContentW + Math.Max(0, chromeWidth), minContentH + Math.Max(0, chromeHeight));
    }

    public static Rectangle ComputeInitialPipBounds(
        Rectangle workingArea,
        double aspectRatio,
        int chromeWidth = 0,
        int chromeHeight = 0)
    {
        var ratio = ClampAspectRatio(aspectRatio);
        var cw = Math.Max(0, chromeWidth);
        var ch = Math.Max(0, chromeHeight);
        var minSize = ComputeMinimumPipSize(ratio, cw, ch);

        var maxAllowedW = Math.Max(minSize.Width, workingArea.Width - DefaultMargin * 2);
        var maxAllowedH = Math.Max(minSize.Height, workingArea.Height - DefaultMargin * 2);

        var contentW = Math.Min(DefaultPipWidth, maxAllowedW - cw);
        var contentH = (int)Math.Round(contentW / ratio);

        if (contentH + ch > maxAllowedH)
        {
            contentH = Math.Max(DefaultMinPipHeight, maxAllowedH - ch);
            contentW = (int)Math.Round(contentH * ratio);
        }

        var totalW = Math.Max(minSize.Width, contentW + cw);
        var totalH = Math.Max(minSize.Height, contentH + ch);

        var x = Math.Max(workingArea.Left, workingArea.Right - totalW - DefaultMargin);
        var y = Math.Max(workingArea.Top, workingArea.Bottom - totalH - DefaultMargin);
        return new Rectangle(x, y, totalW, totalH);
    }

    /// <summary>
    /// Restores the last used PiP position and size while enforcing the current video's aspect ratio
    /// and ensuring the window remains visible on an active monitor (never off-screen if a display was unplugged).
    /// </summary>
    public static Rectangle ComputeRestoredPipBounds(
        WindowBoundsState? saved,
        Rectangle fallbackWorkingArea,
        IEnumerable<Rectangle> allWorkingAreas,
        double aspectRatio,
        int chromeWidth = 0,
        int chromeHeight = 0)
    {
        if (saved is null || saved.Width <= 0 || saved.Height <= 0)
        {
            return ComputeInitialPipBounds(fallbackWorkingArea, aspectRatio, chromeWidth, chromeHeight);
        }

        var ratio = ClampAspectRatio(aspectRatio);
        var cw = Math.Max(0, chromeWidth);
        var ch = Math.Max(0, chromeHeight);
        var minSize = ComputeMinimumPipSize(ratio, cw, ch);

        var savedRect = new Rectangle(saved.X, saved.Y, saved.Width, saved.Height);
        var targetArea = fallbackWorkingArea;
        foreach (var area in allWorkingAreas)
        {
            if (area.IntersectsWith(savedRect))
            {
                targetArea = area;
                break;
            }
        }

        var maxAllowedW = Math.Max(minSize.Width, targetArea.Width - DefaultMargin);
        var maxAllowedH = Math.Max(minSize.Height, targetArea.Height - DefaultMargin);

        var desiredContentW = Math.Clamp(saved.Width - cw, minSize.Width - cw, Math.Max(minSize.Width - cw, maxAllowedW - cw));
        var desiredContentH = (int)Math.Round(desiredContentW / ratio);

        if (desiredContentH + ch > maxAllowedH)
        {
            desiredContentH = Math.Max(DefaultMinPipHeight, maxAllowedH - ch);
            desiredContentW = (int)Math.Round(desiredContentH * ratio);
        }

        var totalW = Math.Max(minSize.Width, desiredContentW + cw);
        var totalH = Math.Max(minSize.Height, desiredContentH + ch);

        var maxX = Math.Max(targetArea.Left, targetArea.Right - totalW);
        var maxY = Math.Max(targetArea.Top, targetArea.Bottom - totalH);
        var clampedX = Math.Clamp(saved.X, targetArea.Left, maxX);
        var clampedY = Math.Clamp(saved.Y, targetArea.Top, maxY);

        return new Rectangle(clampedX, clampedY, totalW, totalH);
    }

    /// <summary>
    /// Adjusts a Win32 WM_SIZING RECT so the content area preserves the exact playing video aspect ratio
    /// across all 8 resize edges/corners while keeping the opposite edge(s) anchored and honoring minimums.
    /// </summary>
    public static void AdjustRectToAspectRatio(
        ref NativeRect rect,
        int edge,
        double aspectRatio,
        int minWidth,
        int minHeight,
        int chromeWidth = 0,
        int chromeHeight = 0)
    {
        var ratio = ClampAspectRatio(aspectRatio);
        var cw = Math.Max(0, chromeWidth);
        var ch = Math.Max(0, chromeHeight);

        var baseMinContentW = Math.Max(1, minWidth - cw);
        var baseMinContentH = Math.Max(1, minHeight - ch);

        var effectiveMinContentW = Math.Max(baseMinContentW, (int)Math.Round(baseMinContentH * ratio));
        var effectiveMinContentH = Math.Max(baseMinContentH, (int)Math.Round(effectiveMinContentW / ratio));

        var currentContentW = Math.Max(1, (rect.Right - rect.Left) - cw);
        var currentContentH = Math.Max(1, (rect.Bottom - rect.Top) - ch);

        int targetContentW;
        int targetContentH;

        switch (edge)
        {
            case WmszLeft:
                targetContentW = Math.Max(effectiveMinContentW, currentContentW);
                targetContentH = Math.Max(effectiveMinContentH, (int)Math.Round(targetContentW / ratio));
                rect.Left = rect.Right - (targetContentW + cw);
                rect.Bottom = rect.Top + (targetContentH + ch);
                break;

            case WmszRight:
                targetContentW = Math.Max(effectiveMinContentW, currentContentW);
                targetContentH = Math.Max(effectiveMinContentH, (int)Math.Round(targetContentW / ratio));
                rect.Right = rect.Left + (targetContentW + cw);
                rect.Bottom = rect.Top + (targetContentH + ch);
                break;

            case WmszTop:
                targetContentH = Math.Max(effectiveMinContentH, currentContentH);
                targetContentW = Math.Max(effectiveMinContentW, (int)Math.Round(targetContentH * ratio));
                rect.Top = rect.Bottom - (targetContentH + ch);
                rect.Right = rect.Left + (targetContentW + cw);
                break;

            case WmszBottom:
                targetContentH = Math.Max(effectiveMinContentH, currentContentH);
                targetContentW = Math.Max(effectiveMinContentW, (int)Math.Round(targetContentH * ratio));
                rect.Bottom = rect.Top + (targetContentH + ch);
                rect.Right = rect.Left + (targetContentW + cw);
                break;

            case WmszTopLeft:
                targetContentW = Math.Max(effectiveMinContentW, currentContentW);
                targetContentH = Math.Max(effectiveMinContentH, (int)Math.Round(targetContentW / ratio));
                rect.Left = rect.Right - (targetContentW + cw);
                rect.Top = rect.Bottom - (targetContentH + ch);
                break;

            case WmszTopRight:
                targetContentW = Math.Max(effectiveMinContentW, currentContentW);
                targetContentH = Math.Max(effectiveMinContentH, (int)Math.Round(targetContentW / ratio));
                rect.Right = rect.Left + (targetContentW + cw);
                rect.Top = rect.Bottom - (targetContentH + ch);
                break;

            case WmszBottomLeft:
                targetContentW = Math.Max(effectiveMinContentW, currentContentW);
                targetContentH = Math.Max(effectiveMinContentH, (int)Math.Round(targetContentW / ratio));
                rect.Left = rect.Right - (targetContentW + cw);
                rect.Bottom = rect.Top + (targetContentH + ch);
                break;

            case WmszBottomRight:
            default:
                targetContentW = Math.Max(effectiveMinContentW, currentContentW);
                targetContentH = Math.Max(effectiveMinContentH, (int)Math.Round(targetContentW / ratio));
                rect.Right = rect.Left + (targetContentW + cw);
                rect.Bottom = rect.Top + (targetContentH + ch);
                break;
        }
    }

    public PipWindowSnapshot? TryEnter(
        FormBorderStyle currentBorderStyle,
        FormWindowState currentWindowState,
        Rectangle currentBounds,
        Rectangle restoreBounds,
        Size currentMinimumSize,
        bool currentTopMost,
        double? aspectRatio)
    {
        AspectRatio = ClampAspectRatio(aspectRatio);
        if (IsPipActive)
        {
            return null;
        }

        var effectiveBounds = currentWindowState == FormWindowState.Normal ? currentBounds : restoreBounds;
        SavedSnapshot = new PipWindowSnapshot(
            currentBorderStyle,
            currentWindowState,
            effectiveBounds,
            currentMinimumSize,
            currentTopMost);
        IsPipActive = true;
        return SavedSnapshot;
    }

    public PipWindowSnapshot? TryExit()
    {
        if (!IsPipActive)
        {
            return null;
        }

        var snapshot = SavedSnapshot;
        SavedSnapshot = null;
        IsPipActive = false;
        return snapshot;
    }

    public WindowBoundsState? GetPersistableBounds()
    {
        if (!IsPipActive || SavedSnapshot is null)
        {
            return null;
        }

        return new WindowBoundsState(
            SavedSnapshot.Bounds.X,
            SavedSnapshot.Bounds.Y,
            SavedSnapshot.Bounds.Width,
            SavedSnapshot.Bounds.Height,
            SavedSnapshot.WindowState == FormWindowState.Maximized);
    }
}
