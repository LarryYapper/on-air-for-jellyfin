using System.Buffers.Binary;
using System.Drawing;
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Text.Json;
using System.Windows.Forms;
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

    [Theory]
    [InlineData("jmp", @"C:\Program Files\Jellyfin\Jellyfin Media Player\JellyfinMediaPlayer.exe")]
    [InlineData("jmp", @"C:\Program Files\Jellyfin\Jellyfin Desktop\JellyfinDesktop.exe")]
    [InlineData("jellyfin-desktop", @"C:\Users\Test\AppData\Local\Programs\Jellyfin Desktop\Jellyfin Desktop.exe")]
    [InlineData("jellyfin-media-player", @"C:\Users\Test\AppData\Local\Programs\Jellyfin\Jellyfin Media Player\JellyfinMediaPlayer.exe")]
    [InlineData("custom", @"D:\Apps\JellyfinDesktop.exe")]
    public void BuildLaunchArguments_JellyfinMediaPlayer_LaunchesClientCleanlyWithoutRawStreamArg(string preset, string exePath)
    {
        var req = new ExternalLaunchRequestDto(
            ItemId: "ep-9",
            Title: "Severance — S02E01",
            StreamUrl: "http://192.168.1.50:8096/Videos/ep-9/stream?static=true",
            StartPositionSeconds: 120,
            DurationSeconds: 3000,
            Preset: preset,
            ExecutablePath: exePath,
            SubtitleUrls: null);

        var args = ExternalPlayerService.BuildLaunchArguments(req, "ignored-pipe");

        Assert.Empty(args);
        Assert.True(ExternalPlayerService.IsJellyfinMediaPlayer(preset, exePath));
    }

    [Fact]
    public void DetectCatalogPlayers_ReturnsFullRecommendationsCatalog_WhenNothingInstalled()
    {
        var roots = new PlayerSearchRoots(
            ProgramFiles: @"C:\Program Files",
            ProgramFilesX86: @"C:\Program Files (x86)",
            LocalAppData: @"C:\Users\Test\AppData\Local",
            UserProfile: @"C:\Users\Test");

        var catalog = ExternalPlayerService.DetectCatalogPlayers(
            fileExists: _ => false,
            findOnPath: _ => null,
            roots: roots);

        Assert.Equal(5, catalog.Count);
        Assert.Equal(
            new[] { "jmp", "vlc", "potplayer", "mpv", "mpchc" },
            catalog.Select(p => p.Preset).ToArray());
        Assert.All(catalog, entry =>
        {
            Assert.False(entry.Installed);
            Assert.Equal(string.Empty, entry.ExecutablePath);
            Assert.StartsWith("https://", entry.DownloadUrl);
            Assert.False(string.IsNullOrWhiteSpace(entry.Description));
            Assert.Contains(entry.Category, new[] { "client", "player" });
        });

        var mpv = Assert.Single(catalog, p => p.Preset == "mpv");
        Assert.True(mpv.SupportsIpcSync);
        Assert.Equal("player", mpv.Category);
        Assert.Equal("https://mpv.io/installation/", mpv.DownloadUrl);

        var jmp = Assert.Single(catalog, p => p.Preset == "jmp");
        Assert.Equal("Jellyfin Desktop", jmp.Name);
        Assert.Equal("client", jmp.Category);
        Assert.False(jmp.SupportsIpcSync);
        Assert.Equal("https://github.com/jellyfin/jellyfin-desktop/releases", jmp.DownloadUrl);

        var vlc = Assert.Single(catalog, p => p.Preset == "vlc");
        Assert.Equal("https://www.videolan.org/vlc/", vlc.DownloadUrl);

        var pot = Assert.Single(catalog, p => p.Preset == "potplayer");
        Assert.Equal("https://potplayer.daum.net/", pot.DownloadUrl);

        var mpchc = Assert.Single(catalog, p => p.Preset == "mpchc");
        Assert.Equal("https://github.com/clsid2/mpc-hc/releases", mpchc.DownloadUrl);
    }

    [Fact]
    public void DetectCatalogPlayers_DetectsInstalledAppsAlongsideUninstalledRecommendations()
    {
        var roots = new PlayerSearchRoots(
            ProgramFiles: @"C:\Program Files",
            ProgramFilesX86: @"C:\Program Files (x86)",
            LocalAppData: @"C:\Users\Test\AppData\Local",
            UserProfile: @"C:\Users\Test");

        var installedFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            @"C:\Users\Test\scoop\shims\mpv.exe",
            @"C:\Users\Test\AppData\Local\Programs\Jellyfin\Jellyfin Media Player\JellyfinMediaPlayer.exe",
            @"C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe",
        };

        var catalog = ExternalPlayerService.DetectCatalogPlayers(
            fileExists: path => installedFiles.Contains(path),
            findOnPath: _ => null,
            roots: roots);

        Assert.Equal(5, catalog.Count);

        var mpv = Assert.Single(catalog, p => p.Preset == "mpv");
        Assert.True(mpv.Installed);
        Assert.Equal(@"C:\Users\Test\scoop\shims\mpv.exe", mpv.ExecutablePath);

        var jmp = Assert.Single(catalog, p => p.Preset == "jmp");
        Assert.True(jmp.Installed);
        Assert.Equal(@"C:\Users\Test\AppData\Local\Programs\Jellyfin\Jellyfin Media Player\JellyfinMediaPlayer.exe", jmp.ExecutablePath);
        Assert.Equal("client", jmp.Category);

        var pot = Assert.Single(catalog, p => p.Preset == "potplayer");
        Assert.True(pot.Installed);
        Assert.Equal(@"C:\Program Files\DAUM\PotPlayer\PotPlayerMini64.exe", pot.ExecutablePath);

        var vlc = Assert.Single(catalog, p => p.Preset == "vlc");
        Assert.False(vlc.Installed);
        Assert.Equal(string.Empty, vlc.ExecutablePath);

        var mpchc = Assert.Single(catalog, p => p.Preset == "mpchc");
        Assert.False(mpchc.Installed);

        // Verify JSON contract matches desktop-player-ui expectations
        var json = JsonSerializer.Serialize(jmp);
        using var doc = JsonDocument.Parse(json);
        Assert.True(doc.RootElement.GetProperty("installed").GetBoolean());
        Assert.Equal("client", doc.RootElement.GetProperty("category").GetString());
        Assert.Equal("https://github.com/jellyfin/jellyfin-desktop/releases", doc.RootElement.GetProperty("downloadUrl").GetString());
        Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("description").GetString()));
    }

    [Fact]
    public void DetectCatalogPlayers_DetectsJellyfinDesktopFromProgramFilesAndRegistry()
    {
        var roots = new PlayerSearchRoots(
            ProgramFiles: @"C:\Program Files",
            ProgramFilesX86: @"C:\Program Files (x86)",
            LocalAppData: @"C:\Users\Test\AppData\Local",
            UserProfile: @"C:\Users\Test");

        var customRegPath = @"D:\CustomApps\Jellyfin Desktop\JellyfinDesktop.exe";
        var catalog = ExternalPlayerService.DetectCatalogPlayers(
            fileExists: path => string.Equals(path, customRegPath, StringComparison.OrdinalIgnoreCase),
            findOnPath: _ => null,
            roots: roots,
            findInRegistry: (names, _) => names.Contains("Jellyfin Desktop") ? customRegPath : null);

        var jmp = Assert.Single(catalog, p => p.Preset == "jmp");
        Assert.True(jmp.Installed);
        Assert.Equal(customRegPath, jmp.ExecutablePath);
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

    [Theory]
    [InlineData("https://github.com/LarryYapper/on-air-for-jellyfin/releases/download/v2.2.0/OnAir-Setup-x64.exe", true)]
    [InlineData("https://objects.githubusercontent.com/github-production-release-asset-2e65be/12345/OnAir-Setup-x64.exe", true)]
    [InlineData("https://release-assets.githubusercontent.com/github-production-release-asset-2e65be/12345/OnAir-Windows-x64.zip", true)]
    [InlineData("http://github.com/LarryYapper/on-air-for-jellyfin/releases/download/v2.2.0/OnAir-Setup-x64.exe", false)]
    [InlineData("https://evil-github.com/OnAir-Setup-x64.exe", false)]
    [InlineData("https://github.com.evil.org/OnAir-Setup-x64.exe", false)]
    [InlineData("https://github.com@evil.org/OnAir-Setup-x64.exe", false)]
    [InlineData("https://github.com/", false)]
    [InlineData("file:///C:/Users/Test/OnAir-Setup-x64.exe", false)]
    [InlineData("", false)]
    public void UpdateService_IsAllowedUpdateDownloadUrl_EnforcesHttpsGitHubAllowlist(string url, bool expected)
    {
        var actual = UpdateService.IsAllowedUpdateDownloadUrl(url, out _);
        Assert.Equal(expected, actual);
    }

    [Theory]
    [InlineData("https://mpv.io/installation/", true)]
    [InlineData("http://192.168.1.50:8096", true)]
    [InlineData("file:///C:/Windows/System32/cmd.exe", false)]
    [InlineData("javascript:alert(1)", false)]
    [InlineData("ftp://example.com/file", false)]
    [InlineData("not-a-url", false)]
    public void UpdateService_IsAllowedExternalUrl_AllowsOnlyHttpAndHttps(string url, bool expected)
    {
        var actual = UpdateService.IsAllowedExternalUrl(url, out _);
        Assert.Equal(expected, actual);
    }

    [Theory]
    [InlineData("OnAir-Setup-x64.exe", true)]
    [InlineData("OnAir-Windows-x64.zip", true)]
    [InlineData("../OnAir-Setup-x64.exe", false)]
    [InlineData(@"sub\OnAir-Setup-x64.exe", false)]
    [InlineData("script.ps1", false)]
    [InlineData("installer.bat", false)]
    public void UpdateService_TrySanitizeUpdateFileName_ValidatesExtensionAndPreventsTraversal(string fileName, bool expected)
    {
        var ok = UpdateService.TrySanitizeUpdateFileName(fileName, fallbackUri: null, out var sanitized, out _);
        Assert.Equal(expected, ok);
        if (expected)
        {
            Assert.Equal(fileName, sanitized);
        }
    }

    [Fact]
    public async Task UpdateService_DownloadAndInstallAsync_StreamsExeAndLaunchesSilentInstaller()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"onair-upd-test-{Guid.NewGuid():N}");
        var payloadBytes = new byte[200_000];
        new Random(42).NextBytes(payloadBytes);

        ProcessStartInfo? launchedPsi = null;
        var progressEvents = new List<UpdateDownloadProgressDto>();

        using var handler = new StubHttpMessageHandler(_ =>
        {
            var resp = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new ByteArrayContent(payloadBytes),
            };
            resp.Content.Headers.ContentLength = payloadBytes.Length;
            return resp;
        });
        using var http = new HttpClient(handler);
        using var service = new UpdateService(
            httpClient: http,
            processStarter: psi =>
            {
                launchedPsi = psi;
                return true;
            },
            updatesDirectory: tempDir);

        try
        {
            var req = new UpdateDownloadRequestDto(
                DownloadUrl: "https://github.com/LarryYapper/on-air-for-jellyfin/releases/download/v2.2.0/OnAir-Setup-x64.exe",
                FileName: "OnAir-Setup-x64.exe",
                Version: "2.2.0");

            var outcome = await service.DownloadAndInstallAsync(req, p => progressEvents.Add(p));

            Assert.True(outcome.Result.Started);
            Assert.Null(outcome.Result.Error);
            Assert.True(outcome.ShouldCloseApp);
            Assert.NotNull(outcome.DownloadedFilePath);
            Assert.True(File.Exists(outcome.DownloadedFilePath));
            Assert.Equal(payloadBytes, await File.ReadAllBytesAsync(outcome.DownloadedFilePath!));

            Assert.NotNull(launchedPsi);
            Assert.Equal(outcome.DownloadedFilePath, launchedPsi!.FileName);
            Assert.Equal("/SILENT /CLOSEAPPLICATIONS /RESTARTAPPLICATIONS", launchedPsi.Arguments);
            Assert.True(launchedPsi.UseShellExecute);

            Assert.NotEmpty(progressEvents);
            Assert.Equal(0, progressEvents[0].Percent);
            Assert.Equal(100, progressEvents[^1].Percent);
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }

    [Fact]
    public async Task UpdateService_DownloadAndInstallAsync_OpensExplorerForZipWithoutClosingApp()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"onair-upd-zip-{Guid.NewGuid():N}");
        var payloadBytes = "PK-test-archive"u8.ToArray();
        ProcessStartInfo? launchedPsi = null;

        using var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new ByteArrayContent(payloadBytes),
        });
        using var http = new HttpClient(handler);
        using var service = new UpdateService(
            httpClient: http,
            processStarter: psi =>
            {
                launchedPsi = psi;
                return true;
            },
            updatesDirectory: tempDir);

        try
        {
            var req = new UpdateDownloadRequestDto(
                DownloadUrl: "https://objects.githubusercontent.com/assets/OnAir-Windows-x64.zip",
                FileName: "OnAir-Windows-x64.zip",
                Version: "2.2.0");

            var outcome = await service.DownloadAndInstallAsync(req);

            Assert.True(outcome.Result.Started);
            Assert.False(outcome.ShouldCloseApp);
            Assert.NotNull(launchedPsi);
            Assert.Equal("explorer.exe", launchedPsi!.FileName);
            Assert.Equal($"/select,\"{outcome.DownloadedFilePath}\"", launchedPsi.Arguments);
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }

    [Fact]
    public async Task UpdateService_DownloadAndInstallAsync_RejectsRedirectToUntrustedHost()
    {
        var tempDir = Path.Combine(Path.GetTempPath(), $"onair-upd-redir-{Guid.NewGuid():N}");
        var processStarted = false;

        using var handler = new StubHttpMessageHandler(_ => new HttpResponseMessage(HttpStatusCode.OK)
        {
            RequestMessage = new HttpRequestMessage(HttpMethod.Get, "https://evil.example.com/OnAir-Setup-x64.exe"),
            Content = new ByteArrayContent("malicious"u8.ToArray()),
        });
        using var http = new HttpClient(handler);
        using var service = new UpdateService(
            httpClient: http,
            processStarter: _ =>
            {
                processStarted = true;
                return true;
            },
            updatesDirectory: tempDir);

        try
        {
            var req = new UpdateDownloadRequestDto(
                DownloadUrl: "https://github.com/LarryYapper/on-air-for-jellyfin/releases/download/v2.2.0/OnAir-Setup-x64.exe",
                FileName: "OnAir-Setup-x64.exe",
                Version: "2.2.0");

            var outcome = await service.DownloadAndInstallAsync(req);

            Assert.False(outcome.Result.Started);
            Assert.Contains("untrusted", outcome.Result.Error, StringComparison.OrdinalIgnoreCase);
            Assert.False(outcome.ShouldCloseApp);
            Assert.False(processStarted);
            Assert.False(File.Exists(Path.Combine(tempDir, "OnAir-Setup-x64.exe")));
        }
        finally
        {
            if (Directory.Exists(tempDir))
            {
                Directory.Delete(tempDir, recursive: true);
            }
        }
    }

    [Fact]
    public void InnoSetupScript_DeclaresPerUserInstallIconAndSeamlessAutoUpdateDirectives()
    {
        var repoRoot = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "..", ".."));
        var issPath = Path.Combine(repoRoot, "scripts", "windows", "OnAir.iss");
        Assert.True(File.Exists(issPath), $"Expected Inno Setup script at {issPath}");

        var iss = File.ReadAllText(issPath);
        Assert.Contains("#ifndef MyAppVersion", iss);
        Assert.Contains(@"#define MyAppVersion ""2.8.0""", iss);
        Assert.Contains("PrivilegesRequired=lowest", iss);
        Assert.Contains(@"DefaultDirName={localappdata}\Programs\On Air", iss);
        Assert.Contains(@"SetupIconFile=..\..\clients\windows\OnAir.Desktop\Assets\onair.ico", iss);
        Assert.Contains(@"UninstallDisplayIcon={app}\{#MyAppExeName}", iss);
        Assert.Contains("OutputBaseFilename=OnAir-Setup-x64", iss);
        Assert.Contains("CloseApplications=force", iss);
        Assert.Contains("RestartApplications=yes", iss);
        Assert.Contains("AppMutex={#MyAppMutex}", iss);
        Assert.Contains(@"Source: ""..\..\dist\OnAir-Windows-x64\*""", iss);

        var resolvedIconFromIss = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(issPath)!, @"..\..\clients\windows\OnAir.Desktop\Assets\onair.ico"));
        Assert.True(File.Exists(resolvedIconFromIss), $"SetupIconFile path did not resolve: {resolvedIconFromIss}");
    }

    [Fact]
    public void FullscreenStateHelper_EnterExitAndPersistBounds_HandlesNormalAndMaximizedWindows()
    {
        var helper = new FullscreenStateHelper();
        var normalBounds = new Rectangle(120, 80, 1280, 820);
        var monitorBounds = new Rectangle(0, 0, 2560, 1440);

        Assert.False(helper.IsFullscreen);
        Assert.Null(helper.TryExit());

        // Enter fullscreen from Maximized -> must save RestoreBounds, not maximized monitor bounds
        var entered = helper.TryEnter(
            FormBorderStyle.Sizable,
            FormWindowState.Maximized,
            currentBounds: monitorBounds,
            restoreBounds: normalBounds);

        Assert.NotNull(entered);
        Assert.True(helper.IsFullscreen);
        Assert.Equal(FormBorderStyle.Sizable, entered!.BorderStyle);
        Assert.Equal(FormWindowState.Maximized, entered.WindowState);
        Assert.Equal(normalBounds, entered.Bounds);

        // Double-enter is idempotent and does NOT overwrite original saved snapshot
        Assert.Null(helper.TryEnter(FormBorderStyle.None, FormWindowState.Normal, monitorBounds, monitorBounds));
        Assert.Equal(normalBounds, helper.SavedSnapshot!.Bounds);

        // Persisting bounds while fullscreen preserves pre-fullscreen bounds & maximized flag
        var persistedWhileFs = helper.GetPersistableBounds(FormWindowState.Normal, monitorBounds, monitorBounds);
        Assert.Equal(new WindowBoundsState(120, 80, 1280, 820, Maximized: true), persistedWhileFs);

        // Exit returns saved snapshot cleanly and resets state
        var restored = helper.TryExit();
        Assert.NotNull(restored);
        Assert.False(helper.IsFullscreen);
        Assert.Equal(FormBorderStyle.Sizable, restored!.BorderStyle);
        Assert.Equal(FormWindowState.Maximized, restored.WindowState);
        Assert.Equal(normalBounds, restored.Bounds);
        Assert.Null(helper.TryExit());

        // Persisting when windowed normal uses currentBounds
        var updatedNormal = new Rectangle(200, 150, 1400, 900);
        var persistedWindowed = helper.GetPersistableBounds(FormWindowState.Normal, updatedNormal, normalBounds);
        Assert.Equal(new WindowBoundsState(200, 150, 1400, 900, Maximized: false), persistedWindowed);
    }

    [Fact]
    public void UpdateService_VersionHelpers_ReturnCurrentVersionAndNormalizeMetadata()
    {
        Assert.Equal("2.10.3", UpdateService.GetCurrentAppVersion());
        Assert.Equal("2.8.0", UpdateService.NormalizeVersion("2.8.0"));
        Assert.Equal("2.8.0", UpdateService.NormalizeVersion("v2.8.0"));
        Assert.Equal("2.8.0", UpdateService.NormalizeVersion("2.8.0+abcdef123456"));
        Assert.Equal("2.8.0", UpdateService.NormalizeVersion("2.8.0.0"));
        Assert.Equal("2.8.0-rc.1", UpdateService.NormalizeVersion("v2.8.0-rc.1+build99"));
        Assert.Equal(string.Empty, UpdateService.NormalizeVersion("   "));
    }

    [Fact]
    public void AppIcon_ContainsAllSixMultiResolutionPngFramesAndLoadsInSystemDrawing()
    {
        var icoPath = Path.Combine(AppContext.BaseDirectory, "Assets", "onair.ico");
        Assert.True(File.Exists(icoPath), $"Expected icon at {icoPath}");

        var bytes = File.ReadAllBytes(icoPath);
        Assert.True(bytes.Length > 6 + 6 * 16);

        // ICONDIR header: reserved=0, type=1 (ICO), count=6
        Assert.Equal(0, BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(0, 2)));
        Assert.Equal(1, BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(2, 2)));
        var count = BinaryPrimitives.ReadUInt16LittleEndian(bytes.AsSpan(4, 2));
        Assert.Equal(6, count);

        var expectedSizes = new[] { 16, 32, 48, 64, 128, 256 };
        var pngSig = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 };

        for (var i = 0; i < count; i++)
        {
            var entryOffset = 6 + i * 16;
            var w = bytes[entryOffset] == 0 ? 256 : bytes[entryOffset];
            var h = bytes[entryOffset + 1] == 0 ? 256 : bytes[entryOffset + 1];
            var sizeInBytes = BinaryPrimitives.ReadInt32LittleEndian(bytes.AsSpan(entryOffset + 8, 4));
            var dataOffset = BinaryPrimitives.ReadInt32LittleEndian(bytes.AsSpan(entryOffset + 12, 4));

            Assert.Equal(expectedSizes[i], w);
            Assert.Equal(expectedSizes[i], h);
            Assert.True(dataOffset + sizeInBytes <= bytes.Length);

            // Verify PNG-in-ICO signature and IHDR dimensions
            var frame = bytes.AsSpan(dataOffset, sizeInBytes);
            Assert.True(frame[..8].SequenceEqual(pngSig));
            var ihdrW = BinaryPrimitives.ReadInt32BigEndian(frame.Slice(16, 4));
            var ihdrH = BinaryPrimitives.ReadInt32BigEndian(frame.Slice(20, 4));
            Assert.Equal(expectedSizes[i], ihdrW);
            Assert.Equal(expectedSizes[i], ihdrH);
        }

        using var icon = new Icon(icoPath);
        Assert.True(icon.Width > 0 && icon.Height > 0);
    }

    [Fact]
    public void BuildLaunchArguments_PassesDefaultAudioAndSubtitleLanguagesToMpvAndVlc()
    {
        var mpvReq = new ExternalLaunchRequestDto(
            ItemId: "ep-1",
            Title: "Test Show",
            StreamUrl: "http://192.168.1.50:8096/Videos/ep-1/stream",
            StartPositionSeconds: 0,
            DurationSeconds: 2400,
            Preset: "mpv",
            ExecutablePath: @"C:\Program Files\mpv\mpv.exe",
            SubtitleUrls: null,
            PreferredAudioLanguage: "ces",
            PreferredSubtitleLanguage: "eng");

        var mpvArgs = ExternalPlayerService.BuildLaunchArguments(mpvReq);
        Assert.Contains("--alang=ces,cze,cs", mpvArgs);
        Assert.Contains("--slang=eng,en", mpvArgs);
        Assert.DoesNotContain("--sid=no", mpvArgs);

        var mpvOrigOffArgs = ExternalPlayerService.BuildLaunchArguments(mpvReq with
        {
            PreferredAudioLanguage = "original",
            PreferredSubtitleLanguage = "off",
        });
        Assert.DoesNotContain(mpvOrigOffArgs, a => a.StartsWith("--alang=", StringComparison.Ordinal));
        Assert.Contains("--sid=no", mpvOrigOffArgs);

        var vlcArgs = ExternalPlayerService.BuildLaunchArguments(mpvReq with
        {
            Preset = "vlc",
            ExecutablePath = @"C:\Program Files\VideoLAN\VLC\vlc.exe",
            PreferredAudioLanguage = "deu",
            PreferredSubtitleLanguage = "off",
        });
        Assert.Contains("--audio-language=deu,ger,de", vlcArgs);
        Assert.Contains("--sub-track=-1", vlcArgs);
    }

    private sealed class StubHttpMessageHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _responder;

        public StubHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> responder)
        {
            _responder = responder;
        }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var response = _responder(request);
            response.RequestMessage ??= request;
            return Task.FromResult(response);
        }
    }
}
