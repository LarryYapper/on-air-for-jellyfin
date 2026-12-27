using System.Drawing;
using System.Text.Json;
using System.Windows.Forms;
using OnAir.Desktop.Services;
using Xunit;

namespace OnAir.Desktop.Tests;

public sealed class PipAndSingleInstanceTests
{
    [Theory]
    [InlineData(null, 16.0 / 9.0)]
    [InlineData(0.0, 16.0 / 9.0)]
    [InlineData(-1.5, 16.0 / 9.0)]
    [InlineData(double.NaN, 16.0 / 9.0)]
    [InlineData(double.PositiveInfinity, 16.0 / 9.0)]
    [InlineData(0.2, 0.5)]
    [InlineData(4.5, 3.0)]
    [InlineData(2.39, 2.39)]
    [InlineData(4.0 / 3.0, 4.0 / 3.0)]
    public void ClampAspectRatio_HandlesInvalidAndOutOfRangeValues(double? input, double expected)
    {
        Assert.Equal(expected, PipStateHelper.ClampAspectRatio(input), precision: 6);
    }

    [Theory]
    [InlineData(PipStateHelper.WmszLeft, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszRight, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszTop, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszBottom, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszTopLeft, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszTopRight, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszBottomLeft, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszBottomRight, 16.0 / 9.0)]
    [InlineData(PipStateHelper.WmszBottomRight, 2.39)]
    [InlineData(PipStateHelper.WmszTopLeft, 2.39)]
    [InlineData(PipStateHelper.WmszTop, 2.39)]
    [InlineData(PipStateHelper.WmszBottom, 4.0 / 3.0)]
    [InlineData(PipStateHelper.WmszLeft, 4.0 / 3.0)]
    [InlineData(PipStateHelper.WmszTopRight, 4.0 / 3.0)]
    [InlineData(PipStateHelper.WmszBottomLeft, 9.0 / 16.0)]
    public void AdjustRectToAspectRatio_AllEdgesAndRatios_PreservesAspectRatioAndAnchor(int edge, double aspectRatio)
    {
        var initial = new NativeRect(left: 500, top: 300, right: 1140, bottom: 720); // 640x420 (off-ratio drag)
        var rect = initial;

        PipStateHelper.AdjustRectToAspectRatio(
            ref rect,
            edge,
            aspectRatio,
            minWidth: 280,
            minHeight: 140);

        Assert.True(rect.Width >= 280, $"Width {rect.Width} should be >= 280");
        Assert.True(rect.Height >= 140, $"Height {rect.Height} should be >= 140");

        var actualRatio = (double)rect.Width / rect.Height;
        Assert.InRange(actualRatio, aspectRatio - 0.02, aspectRatio + 0.02);

        // Verify anchored opposite edge(s) never drifted
        switch (edge)
        {
            case PipStateHelper.WmszLeft:
                Assert.Equal(initial.Right, rect.Right);
                Assert.Equal(initial.Top, rect.Top);
                break;
            case PipStateHelper.WmszRight:
                Assert.Equal(initial.Left, rect.Left);
                Assert.Equal(initial.Top, rect.Top);
                break;
            case PipStateHelper.WmszTop:
                Assert.Equal(initial.Bottom, rect.Bottom);
                Assert.Equal(initial.Left, rect.Left);
                break;
            case PipStateHelper.WmszBottom:
                Assert.Equal(initial.Top, rect.Top);
                Assert.Equal(initial.Left, rect.Left);
                break;
            case PipStateHelper.WmszTopLeft:
                Assert.Equal(initial.Right, rect.Right);
                Assert.Equal(initial.Bottom, rect.Bottom);
                break;
            case PipStateHelper.WmszTopRight:
                Assert.Equal(initial.Left, rect.Left);
                Assert.Equal(initial.Bottom, rect.Bottom);
                break;
            case PipStateHelper.WmszBottomLeft:
                Assert.Equal(initial.Right, rect.Right);
                Assert.Equal(initial.Top, rect.Top);
                break;
            case PipStateHelper.WmszBottomRight:
                Assert.Equal(initial.Left, rect.Left);
                Assert.Equal(initial.Top, rect.Top);
                break;
        }
    }

    [Theory]
    [InlineData(16.0 / 9.0, 280, 158)]
    [InlineData(4.0 / 3.0, 280, 210)]
    [InlineData(2.39, 335, 140)]
    public void AdjustRectToAspectRatio_ClampsToMinimumSizeWhilePreservingAspectRatio(
        double aspectRatio,
        int expectedMinWidth,
        int expectedMinHeight)
    {
        var rect = new NativeRect(left: 1000, top: 600, right: 1120, bottom: 660); // 120x60 too small!

        PipStateHelper.AdjustRectToAspectRatio(
            ref rect,
            PipStateHelper.WmszBottomRight,
            aspectRatio,
            minWidth: 280,
            minHeight: 140);

        Assert.Equal(expectedMinWidth, rect.Width);
        Assert.Equal(expectedMinHeight, rect.Height);
        Assert.Equal(1000, rect.Left);
        Assert.Equal(600, rect.Top);
    }

    [Fact]
    public void AdjustRectToAspectRatio_AccountsForPipBorderChrome_SoInnerVideoIsExactRatio()
    {
        const int chrome = 10; // 5px border on each side
        var rect = new NativeRect(left: 200, top: 200, right: 200 + 640 + chrome, bottom: 200 + 500 + chrome);

        PipStateHelper.AdjustRectToAspectRatio(
            ref rect,
            PipStateHelper.WmszBottomRight,
            16.0 / 9.0,
            minWidth: 280 + chrome,
            minHeight: 158 + chrome,
            chromeWidth: chrome,
            chromeHeight: chrome);

        var innerWidth = rect.Width - chrome;
        var innerHeight = rect.Height - chrome;
        Assert.Equal(640, innerWidth);
        Assert.Equal(360, innerHeight);
    }

    [Fact]
    public void ComputeInitialPipBounds_Positions480pxWindowInBottomRightWorkingArea()
    {
        var workingArea = new Rectangle(0, 0, 1920, 1040);
        var bounds = PipStateHelper.ComputeInitialPipBounds(workingArea, 16.0 / 9.0, chromeWidth: 10, chromeHeight: 10);

        Assert.Equal(490, bounds.Width);  // 480 video + 10px border
        Assert.Equal(280, bounds.Height); // 270 video + 10px border
        Assert.Equal(1920 - 490 - 24, bounds.X);
        Assert.Equal(1040 - 280 - 24, bounds.Y);
    }

    [Fact]
    public void PipStateHelper_EnterUpdatePersistAndExit_RestoresPriorWindowStateCleanly()
    {
        var helper = new PipStateHelper();
        var normalBounds = new Rectangle(140, 90, 1280, 820);
        var maxBounds = new Rectangle(0, 0, 1920, 1040);
        var normalMinSize = new Size(920, 620);

        Assert.False(helper.IsPipActive);
        Assert.Null(helper.TryExit());
        Assert.Null(helper.GetPersistableBounds());

        var saved = helper.TryEnter(
            FormBorderStyle.Sizable,
            FormWindowState.Maximized,
            currentBounds: maxBounds,
            restoreBounds: normalBounds,
            currentMinimumSize: normalMinSize,
            currentTopMost: false,
            aspectRatio: 2.39);

        Assert.NotNull(saved);
        Assert.True(helper.IsPipActive);
        Assert.Equal(2.39, helper.AspectRatio, precision: 4);
        Assert.Equal(normalBounds, saved!.Bounds);

        // Updating aspect ratio while already in PiP must NOT overwrite saved normal snapshot
        Assert.Null(helper.TryEnter(
            FormBorderStyle.None,
            FormWindowState.Normal,
            new Rectangle(1400, 700, 480, 201),
            new Rectangle(1400, 700, 480, 201),
            new Size(335, 140),
            true,
            16.0 / 9.0));
        Assert.Equal(16.0 / 9.0, helper.AspectRatio, precision: 4);
        Assert.Equal(normalBounds, helper.SavedSnapshot!.Bounds);

        // Persisting bounds while in PiP preserves the pre-PiP normal window bounds
        var persisted = helper.GetPersistableBounds();
        Assert.Equal(new WindowBoundsState(140, 90, 1280, 820, Maximized: true), persisted);

        // Exiting PiP returns exact saved snapshot and clears active state
        var restored = helper.TryExit();
        Assert.NotNull(restored);
        Assert.False(helper.IsPipActive);
        Assert.Equal(FormBorderStyle.Sizable, restored!.BorderStyle);
        Assert.Equal(FormWindowState.Maximized, restored.WindowState);
        Assert.Equal(normalBounds, restored.Bounds);
        Assert.Equal(normalMinSize, restored.MinimumSize);
        Assert.False(restored.TopMost);

        // Verify PipStateDto JSON matches desktop-player-ui ({ enabled, aspectRatio })
        var json = JsonSerializer.Serialize(new PipStateDto(true, 16.0 / 9.0));
        using var doc = JsonDocument.Parse(json);
        Assert.True(doc.RootElement.GetProperty("enabled").GetBoolean());
        Assert.InRange(doc.RootElement.GetProperty("aspectRatio").GetDouble(), 1.77, 1.78);
    }

    [Fact]
    public async Task SingleInstanceService_NamedPipeRoundTrip_ActivatesRunningInstanceMultipleTimes()
    {
        var pipeName = $"OnAirDesktopActivate-Test-{Guid.NewGuid():N}";
        var activationCount = 0;
        var firstSignal = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var secondSignal = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);

        using var service = new SingleInstanceService(pipeName);
        service.ActivationRequested += () =>
        {
            var count = Interlocked.Increment(ref activationCount);
            if (count == 1) firstSignal.TrySetResult(true);
            if (count == 2) secondSignal.TrySetResult(true);
        };
        service.StartListening();

        // Give the server pipe a moment to initialize on the thread pool
        await Task.Delay(50);

        Assert.True(SingleInstanceService.TrySignalExistingInstance(pipeName, timeoutMs: 1200));
        Assert.True(await firstSignal.Task.WaitAsync(TimeSpan.FromSeconds(2)));

        // Wait briefly for server loop to recreate next pipe listener, then signal a second time
        await Task.Delay(50);
        Assert.True(SingleInstanceService.TrySignalExistingInstance(pipeName, timeoutMs: 1200));
        Assert.True(await secondSignal.Task.WaitAsync(TimeSpan.FromSeconds(2)));
        Assert.Equal(2, activationCount);
    }

    [Fact]
    public void SingleInstanceService_ReturnsFalseWhenNoInstanceListening()
    {
        var missingPipe = $"OnAirDesktopActivate-Missing-{Guid.NewGuid():N}";
        Assert.False(SingleInstanceService.TrySignalExistingInstance(missingPipe, timeoutMs: 120));
    }
}
