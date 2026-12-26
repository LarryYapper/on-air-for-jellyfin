using OnAir.Desktop.Services;
using Xunit;

namespace OnAir.Desktop.Tests;

public sealed class ExternalPlayerServiceTests
{
    [Fact]
    public void BuildLaunchArguments_Mpv_IncludesTitleStartIpcAndSubtitles()
    {
        var req = new ExternalLaunchRequestDto(
            ItemId: "ep-1",
            Title: "The Bear — S02E06 · Fishes",
            StreamUrl: "http://192.168.1.50:8096/Videos/ep-1/stream?static=true",
            StartPositionSeconds: 325.8,
            DurationSeconds: 2400,
            Preset: "mpv",
            ExecutablePath: @"C:\mpv\mpv.exe",
            SubtitleUrls: new List<ExternalSubtitleDto>
            {
                new("English", "eng", "http://192.168.1.50:8096/Videos/ep-1/ms/Subtitles/2/0/Stream.vtt")
            });

        var args = ExternalPlayerService.BuildLaunchArguments(req, "onair-mpv-testpipe");

        Assert.Contains("--force-window=immediate", args);
        Assert.Contains("--force-media-title=The Bear — S02E06 · Fishes", args);
        Assert.Contains("--start=325", args);
        Assert.Contains(@"--input-ipc-server=\\.\pipe\onair-mpv-testpipe", args);
        Assert.Contains("--sub-file=http://192.168.1.50:8096/Videos/ep-1/ms/Subtitles/2/0/Stream.vtt", args);
        Assert.Equal("http://192.168.1.50:8096/Videos/ep-1/stream?static=true", args[^1]);
    }

    [Fact]
    public void BuildLaunchArguments_Vlc_IncludesStartTimeAndPlayAndExit()
    {
        var req = new ExternalLaunchRequestDto(
            ItemId: "mv-1",
            Title: "Dune",
            StreamUrl: "http://100.84.1.2:8096/Videos/mv-1/stream?static=true",
            StartPositionSeconds: 90,
            DurationSeconds: 9000,
            Preset: "vlc",
            ExecutablePath: @"C:\vlc\vlc.exe",
            SubtitleUrls: null);

        var args = ExternalPlayerService.BuildLaunchArguments(req);

        Assert.Contains("--play-and-exit", args);
        Assert.Contains("--start-time=90", args);
        Assert.Contains("--meta-title=Dune", args);
        Assert.Equal(req.StreamUrl, args[^1]);
    }

    [Fact]
    public void ParseMpvDoubleProperty_ParsesValidResponsesAndIgnoresErrors()
    {
        Assert.Equal(142.5, ExternalPlayerService.ParseMpvDoubleProperty("""{"data":142.5,"request_id":1,"error":"success"}"""));
        Assert.Null(ExternalPlayerService.ParseMpvDoubleProperty("""{"error":"property unavailable","request_id":1}"""));
        Assert.Null(ExternalPlayerService.ParseMpvDoubleProperty("""{"event":"file-loaded"}"""));
    }

    [Fact]
    public void IsConsideredCompleted_UsesNinetyPercentThreshold()
    {
        Assert.False(ExternalPlayerService.IsConsideredCompleted(1799, 2000));
        Assert.True(ExternalPlayerService.IsConsideredCompleted(1800, 2000));
        Assert.False(ExternalPlayerService.IsConsideredCompleted(100, 0));
    }

    [Fact]
    public void AppStateStore_RoundTripsStateAtomically()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"onair-store-test-{Guid.NewGuid():N}");
        try
        {
            var store = new AppStateStore(tempDir);
            Assert.Null(store.LoadStateJson());

            store.SaveStateJson("""{"session":{"username":"Filip"}}""");
            Assert.Equal("""{"session":{"username":"Filip"}}""", store.LoadStateJson());
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }
}
