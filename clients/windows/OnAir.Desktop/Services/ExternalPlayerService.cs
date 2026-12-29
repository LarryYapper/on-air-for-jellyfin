using System.Diagnostics;
using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Win32;

namespace OnAir.Desktop.Services;

public sealed record DetectedExternalPlayerDto(
    [property: JsonPropertyName("preset")] string Preset,
    [property: JsonPropertyName("name")] string Name,
    [property: JsonPropertyName("executablePath")] string ExecutablePath,
    [property: JsonPropertyName("supportsIpcSync")] bool SupportsIpcSync,
    [property: JsonPropertyName("installed")] bool Installed,
    [property: JsonPropertyName("downloadUrl")] string DownloadUrl,
    [property: JsonPropertyName("description")] string Description,
    [property: JsonPropertyName("category")] string Category);

public sealed record ExternalSubtitleDto(
    [property: JsonPropertyName("label")] string Label,
    [property: JsonPropertyName("language")] string Language,
    [property: JsonPropertyName("url")] string Url);

public sealed record ExternalLaunchRequestDto(
    [property: JsonPropertyName("itemId")] string ItemId,
    [property: JsonPropertyName("title")] string Title,
    [property: JsonPropertyName("streamUrl")] string StreamUrl,
    [property: JsonPropertyName("startPositionSeconds")] double StartPositionSeconds,
    [property: JsonPropertyName("durationSeconds")] double DurationSeconds,
    [property: JsonPropertyName("preset")] string Preset,
    [property: JsonPropertyName("executablePath")] string ExecutablePath,
    [property: JsonPropertyName("subtitleUrls")] List<ExternalSubtitleDto>? SubtitleUrls,
    [property: JsonPropertyName("preferredAudioLanguage")] string? PreferredAudioLanguage = null,
    [property: JsonPropertyName("preferredSubtitleLanguage")] string? PreferredSubtitleLanguage = null);

public sealed record ExternalPlaybackStoppedDto(
    [property: JsonPropertyName("itemId")] string ItemId,
    [property: JsonPropertyName("positionSeconds")] double PositionSeconds,
    [property: JsonPropertyName("durationSeconds")] double DurationSeconds,
    [property: JsonPropertyName("completed")] bool Completed,
    [property: JsonPropertyName("ipcTracked")] bool IpcTracked);

public sealed record ExternalLaunchResultDto(
    [property: JsonPropertyName("started")] bool Started,
    [property: JsonPropertyName("error")] string? Error = null,
    [property: JsonPropertyName("ipcTracked")] bool IpcTracked = false);

public sealed record PlayerSearchRoots(
    string ProgramFiles,
    string ProgramFilesX86,
    string LocalAppData,
    string UserProfile);

public sealed class ExternalPlayerService
{
    public event Action<ExternalPlaybackStoppedDto>? PlaybackStopped;

    public IReadOnlyList<DetectedExternalPlayerDto> DetectInstalledPlayers()
    {
        var roots = new PlayerSearchRoots(
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile));

        return DetectCatalogPlayers(File.Exists, FindOnPath, roots, FindInUninstallRegistry);
    }

    /// <summary>
    /// Detects both installed and recommended-not-installed Windows playback clients &amp; players.
    /// Accepts injectable filesystem/PATH/registry lookups for deterministic unit testing.
    /// </summary>
    public static IReadOnlyList<DetectedExternalPlayerDto> DetectCatalogPlayers(
        Func<string, bool> fileExists,
        Func<string, string?> findOnPath,
        PlayerSearchRoots roots,
        Func<string[], string[], string?>? findInRegistry = null)
    {
        var pf = roots.ProgramFiles ?? string.Empty;
        var pf86 = roots.ProgramFilesX86 ?? string.Empty;
        var localApp = roots.LocalAppData ?? string.Empty;
        var userProfile = roots.UserProfile ?? string.Empty;

        string? RegFind(string[] displayNames, string[] exeNames) =>
            findInRegistry?.Invoke(displayNames, exeNames);

        // Recommended Windows external player order:
        // 1. Jellyfin Desktop / Media Player -> 2. VLC -> 3. PotPlayer -> 4. mpv -> 5. MPC-HC.
        var results = new List<DetectedExternalPlayerDto>
        {
            ResolveCatalogEntry(
                preset: "jmp",
                name: "Jellyfin Desktop",
                supportsIpc: false,
                category: "client",
                downloadUrl: "https://github.com/jellyfin/jellyfin-desktop/releases",
                description: "Official Jellyfin desktop client (Jellyfin Desktop / Media Player) with built-in mpv playback and native Jellyfin sync.",
                candidates: new[]
                {
                    findOnPath("JellyfinDesktop.exe"),
                    findOnPath("Jellyfin Desktop.exe"),
                    findOnPath("JellyfinMediaPlayer.exe"),
                    RegFind(
                        new[] { "Jellyfin Desktop", "Jellyfin Media Player" },
                        new[] { "JellyfinDesktop.exe", "Jellyfin Desktop.exe", "JellyfinMediaPlayer.exe" }),
                    SafeCombine(pf, "Jellyfin", "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(pf, "Jellyfin", "Jellyfin Desktop", "Jellyfin Desktop.exe"),
                    SafeCombine(pf, "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(pf, "Jellyfin Desktop", "Jellyfin Desktop.exe"),
                    SafeCombine(pf86, "Jellyfin", "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(pf86, "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(localApp, "Programs", "Jellyfin", "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(localApp, "Programs", "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(localApp, "Programs", "Jellyfin Desktop", "Jellyfin Desktop.exe"),
                    SafeCombine(localApp, "Jellyfin", "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(localApp, "Jellyfin Desktop", "JellyfinDesktop.exe"),
                    SafeCombine(localApp, "JellyfinDesktop", "JellyfinDesktop.exe"),
                    SafeCombine(pf, "Jellyfin", "Jellyfin Media Player", "JellyfinMediaPlayer.exe"),
                    SafeCombine(pf86, "Jellyfin", "Jellyfin Media Player", "JellyfinMediaPlayer.exe"),
                    SafeCombine(pf, "Jellyfin Media Player", "JellyfinMediaPlayer.exe"),
                    SafeCombine(localApp, "Programs", "Jellyfin", "Jellyfin Media Player", "JellyfinMediaPlayer.exe"),
                    SafeCombine(localApp, "Jellyfin", "Jellyfin Media Player", "JellyfinMediaPlayer.exe"),
                    SafeCombine(localApp, "JellyfinMediaPlayer", "JellyfinMediaPlayer.exe"),
                },
                fileExists),

            ResolveCatalogEntry(
                preset: "vlc",
                name: "VLC Media Player",
                supportsIpc: false,
                category: "player",
                downloadUrl: "https://www.videolan.org/vlc/",
                description: "Popular cross-platform media player supporting nearly every video, audio, and subtitle format.",
                candidates: new[]
                {
                    findOnPath("vlc.exe"),
                    RegFind(new[] { "VLC media player" }, new[] { "vlc.exe" }),
                    SafeCombine(pf, "VideoLAN", "VLC", "vlc.exe"),
                    SafeCombine(pf86, "VideoLAN", "VLC", "vlc.exe"),
                    SafeCombine(localApp, "Programs", "VideoLAN", "VLC", "vlc.exe"),
                },
                fileExists),

            ResolveCatalogEntry(
                preset: "potplayer",
                name: "PotPlayer",
                supportsIpc: false,
                category: "player",
                downloadUrl: "https://potplayer.daum.net/",
                description: "Hardware-accelerated Windows video player with rich subtitle, audio, and HDR playback controls.",
                candidates: new[]
                {
                    findOnPath("PotPlayerMini64.exe"),
                    findOnPath("PotPlayerMini.exe"),
                    findOnPath("PotPlayer64.exe"),
                    RegFind(
                        new[] { "PotPlayer" },
                        new[] { "PotPlayerMini64.exe", "PotPlayer64.exe", "PotPlayerMini.exe", "PotPlayer.exe" }),
                    SafeCombine(pf, "DAUM", "PotPlayer", "PotPlayerMini64.exe"),
                    SafeCombine(pf, "DAUM", "PotPlayer", "PotPlayer64.exe"),
                    SafeCombine(pf, "DAUM", "PotPlayer", "PotPlayerMini.exe"),
                    SafeCombine(pf86, "DAUM", "PotPlayer", "PotPlayerMini.exe"),
                    SafeCombine(pf86, "DAUM", "PotPlayer", "PotPlayer.exe"),
                    SafeCombine(localApp, "Programs", "DAUM", "PotPlayer", "PotPlayerMini64.exe"),
                },
                fileExists),

            ResolveCatalogEntry(
                preset: "mpv",
                name: "mpv",
                supportsIpc: true,
                category: "player",
                downloadUrl: "https://mpv.io/installation/",
                description: "Lightweight direct-play player with automatic Jellyfin watch-progress & resume sync via IPC.",
                candidates: new[]
                {
                    findOnPath("mpv.exe"),
                    RegFind(new[] { "mpv" }, new[] { "mpv.exe" }),
                    SafeCombine(pf, "mpv", "mpv.exe"),
                    SafeCombine(pf86, "mpv", "mpv.exe"),
                    SafeCombine(localApp, "Programs", "mpv", "mpv.exe"),
                    SafeCombine(localApp, "mpv", "mpv.exe"),
                    SafeCombine(userProfile, "scoop", "shims", "mpv.exe"),
                    SafeCombine(userProfile, "scoop", "apps", "mpv", "current", "mpv.exe"),
                    @"C:\ProgramData\chocolatey\bin\mpv.exe",
                },
                fileExists),

            ResolveCatalogEntry(
                preset: "mpchc",
                name: "MPC-HC",
                supportsIpc: false,
                category: "player",
                downloadUrl: "https://github.com/clsid2/mpc-hc/releases",
                description: "Fast, lightweight classic Windows media player (actively maintained clsid2 fork).",
                candidates: new[]
                {
                    findOnPath("mpc-hc64.exe"),
                    findOnPath("mpc-hc.exe"),
                    RegFind(new[] { "MPC-HC" }, new[] { "mpc-hc64.exe", "mpc-hc.exe" }),
                    SafeCombine(pf, "MPC-HC", "mpc-hc64.exe"),
                    SafeCombine(pf86, "MPC-HC", "mpc-hc.exe"),
                    SafeCombine(pf, "K-Lite Codec Pack", "MPC-HC64", "mpc-hc64.exe"),
                    SafeCombine(pf86, "K-Lite Codec Pack", "MPC-HC", "mpc-hc.exe"),
                    SafeCombine(localApp, "Programs", "MPC-HC", "mpc-hc64.exe"),
                },
                fileExists),
        };

        return results;
    }

    public static bool IsJellyfinMediaPlayer(string? preset, string? executablePath)
    {
        var normalizedPreset = (preset ?? string.Empty).Trim().ToLowerInvariant();
        if (normalizedPreset is "jmp" or "jellyfin" or "jellyfin-media-player" or "jellyfin-desktop")
        {
            return true;
        }

        if (!string.IsNullOrWhiteSpace(executablePath))
        {
            var fileName = Path.GetFileName(executablePath);
            if (fileName.Contains("JellyfinMediaPlayer", StringComparison.OrdinalIgnoreCase) ||
                fileName.Contains("JellyfinDesktop", StringComparison.OrdinalIgnoreCase) ||
                fileName.Contains("Jellyfin Desktop", StringComparison.OrdinalIgnoreCase))
            {
                return true;
            }
        }

        return false;
    }

    public static IReadOnlyList<string> BuildLaunchArguments(
        ExternalLaunchRequestDto request,
        string? mpvPipeName = null)
    {
        if (IsJellyfinMediaPlayer(request.Preset, request.ExecutablePath))
        {
            // Jellyfin Media Player is a full desktop client (QtWebEngine + libmpv)
            // and does not accept raw HTTP stream URLs as positional CLI arguments.
            // Open the client cleanly so the user can play natively with full Jellyfin sync.
            return Array.Empty<string>();
        }

        var args = new List<string>();
        var preset = (request.Preset ?? "custom").Trim().ToLowerInvariant();
        var startSec = Math.Max(0, (int)Math.Floor(request.StartPositionSeconds));
        var audioLang = (request.PreferredAudioLanguage ?? string.Empty).Trim().ToLowerInvariant();
        var subLang = (request.PreferredSubtitleLanguage ?? string.Empty).Trim().ToLowerInvariant();

        switch (preset)
        {
            case "mpv":
                args.Add("--force-window=immediate");
                if (!string.IsNullOrWhiteSpace(request.Title))
                {
                    args.Add($"--force-media-title={request.Title}");
                }

                if (startSec > 2)
                {
                    args.Add($"--start={startSec}");
                }

                if (!string.IsNullOrWhiteSpace(mpvPipeName))
                {
                    args.Add($@"--input-ipc-server=\\.\pipe\{mpvPipeName}");
                }

                if (!string.IsNullOrEmpty(audioLang) && audioLang != "original")
                {
                    args.Add($"--alang={GetLanguageAliasList(audioLang)}");
                }

                if (subLang == "off")
                {
                    args.Add("--sid=no");
                }
                else if (!string.IsNullOrEmpty(subLang))
                {
                    args.Add($"--slang={GetLanguageAliasList(subLang)}");
                }

                if (request.SubtitleUrls is not null)
                {
                    foreach (var sub in request.SubtitleUrls.Take(6))
                    {
                        if (!string.IsNullOrWhiteSpace(sub.Url))
                        {
                            args.Add($"--sub-file={sub.Url}");
                        }
                    }
                }

                args.Add(request.StreamUrl);
                break;

            case "vlc":
                args.Add("--play-and-exit");
                if (!string.IsNullOrWhiteSpace(request.Title))
                {
                    args.Add($"--meta-title={request.Title}");
                }

                if (startSec > 2)
                {
                    args.Add($"--start-time={startSec}");
                }

                if (!string.IsNullOrEmpty(audioLang) && audioLang != "original")
                {
                    args.Add($"--audio-language={GetLanguageAliasList(audioLang)}");
                }

                if (subLang == "off")
                {
                    args.Add("--no-sub-autodetect-file");
                    args.Add("--sub-track=-1");
                }
                else if (!string.IsNullOrEmpty(subLang))
                {
                    args.Add($"--sub-language={GetLanguageAliasList(subLang)}");
                }

                args.Add(request.StreamUrl);
                break;

            case "potplayer":
                args.Add(request.StreamUrl);
                if (startSec > 2)
                {
                    var ts = TimeSpan.FromSeconds(startSec);
                    args.Add($"/seek={ts:hh\\:mm\\:ss}");
                }

                break;

            case "mpchc":
                args.Add(request.StreamUrl);
                args.Add("/play");
                args.Add("/close");
                if (startSec > 2)
                {
                    args.Add("/start");
                    args.Add((startSec * 1000L).ToString());
                }

                break;

            default:
                args.Add(request.StreamUrl);
                break;
        }

        return args;
    }

    public static string GetLanguageAliasList(string code)
    {
        return (code ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "eng" => "eng,en",
            "ces" => "ces,cze,cs",
            "slk" => "slk,slo,sk",
            "deu" => "deu,ger,de",
            "fra" => "fra,fre,fr",
            "spa" => "spa,es",
            "pol" => "pol,pl",
            "ita" => "ita,it",
            "jpn" => "jpn,ja",
            "kor" => "kor,ko",
            var other => other,
        };
    }

    public static double? ParseMpvDoubleProperty(string jsonLine)
    {
        if (string.IsNullOrWhiteSpace(jsonLine))
        {
            return null;
        }

        try
        {
            using var doc = JsonDocument.Parse(jsonLine);
            var root = doc.RootElement;
            if (root.TryGetProperty("error", out var err) && err.GetString() != "success")
            {
                return null;
            }

            if (root.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Number)
            {
                return data.GetDouble();
            }
        }
        catch
        {
            // Ignore malformed or unsolicited event lines.
        }

        return null;
    }

    public static bool IsConsideredCompleted(double positionSeconds, double durationSeconds)
    {
        if (durationSeconds <= 0)
        {
            return false;
        }

        return (positionSeconds / durationSeconds) >= 0.90;
    }

    public ExternalLaunchResultDto Launch(ExternalLaunchRequestDto request)
    {
        if (string.IsNullOrWhiteSpace(request.ExecutablePath) || !File.Exists(request.ExecutablePath))
        {
            return new ExternalLaunchResultDto(false, $"Player executable not found: {request.ExecutablePath}");
        }

        var isJmp = IsJellyfinMediaPlayer(request.Preset, request.ExecutablePath);
        var isMpv = !isJmp && (
            string.Equals(request.Preset, "mpv", StringComparison.OrdinalIgnoreCase)
            || Path.GetFileName(request.ExecutablePath).Contains("mpv", StringComparison.OrdinalIgnoreCase));

        var pipeName = isMpv ? $"onair-mpv-{Guid.NewGuid():N}" : null;
        var args = BuildLaunchArguments(request, pipeName);

        var psi = new ProcessStartInfo
        {
            FileName = request.ExecutablePath,
            UseShellExecute = false,
            CreateNoWindow = false,
        };
        foreach (var arg in args)
        {
            psi.ArgumentList.Add(arg);
        }

        Process? proc;
        try
        {
            proc = Process.Start(psi);
        }
        catch (Exception ex)
        {
            return new ExternalLaunchResultDto(false, ex.Message);
        }

        if (proc is null)
        {
            return new ExternalLaunchResultDto(false, "Failed to start player process.");
        }

        _ = Task.Run(() => MonitorProcessAsync(proc, request, pipeName));
        return new ExternalLaunchResultDto(true, IpcTracked: isMpv);
    }

    private async Task MonitorProcessAsync(Process proc, ExternalLaunchRequestDto request, string? mpvPipeName)
    {
        var lastPos = Math.Max(0, request.StartPositionSeconds);
        var duration = Math.Max(0, request.DurationSeconds);
        var ipcTracked = false;

        try
        {
            if (!string.IsNullOrWhiteSpace(mpvPipeName))
            {
                (lastPos, duration, ipcTracked) = await MonitorMpvPipeAsync(proc, mpvPipeName, lastPos, duration)
                    .ConfigureAwait(false);
            }

            if (!proc.HasExited)
            {
                await proc.WaitForExitAsync().ConfigureAwait(false);
            }
        }
        catch
        {
            // Process exited or IPC closed.
        }
        finally
        {
            proc.Dispose();
            var completed = ipcTracked && IsConsideredCompleted(lastPos, duration);
            PlaybackStopped?.Invoke(new ExternalPlaybackStoppedDto(
                request.ItemId,
                lastPos,
                duration,
                completed,
                ipcTracked));
        }
    }

    private static async Task<(double Position, double Duration, bool Tracked)> MonitorMpvPipeAsync(
        Process proc,
        string pipeName,
        double initialPos,
        double initialDuration)
    {
        var lastPos = initialPos;
        var duration = initialDuration;
        var tracked = false;

        // Wait up to 8s for mpv to create its named pipe.
        NamedPipeClientStream? pipe = null;
        for (var attempt = 0; attempt < 24 && !proc.HasExited; attempt++)
        {
            try
            {
                var candidate = new NamedPipeClientStream(".", pipeName, PipeDirection.InOut, PipeOptions.Asynchronous);
                await candidate.ConnectAsync(300).ConfigureAwait(false);
                pipe = candidate;
                break;
            }
            catch
            {
                await Task.Delay(300).ConfigureAwait(false);
            }
        }

        if (pipe is null)
        {
            return (lastPos, duration, false);
        }

        await using (pipe)
        using (var reader = new StreamReader(pipe, Encoding.UTF8, leaveOpen: true))
        await using (var writer = new StreamWriter(pipe, new UTF8Encoding(false), leaveOpen: true) { AutoFlush = true })
        {
            while (!proc.HasExited && pipe.IsConnected)
            {
                try
                {
                    await writer.WriteLineAsync("{\"command\":[\"get_property\",\"time-pos\"],\"request_id\":1}").ConfigureAwait(false);
                    var posVal = await ReadMatchingResponseAsync(reader, 1).ConfigureAwait(false);
                    if (posVal.HasValue && posVal.Value >= 0)
                    {
                        lastPos = posVal.Value;
                        tracked = true;
                    }

                    if (duration <= 0)
                    {
                        await writer.WriteLineAsync("{\"command\":[\"get_property\",\"duration\"],\"request_id\":2}").ConfigureAwait(false);
                        var durVal = await ReadMatchingResponseAsync(reader, 2).ConfigureAwait(false);
                        if (durVal.HasValue && durVal.Value > 0)
                        {
                            duration = durVal.Value;
                        }
                    }
                }
                catch
                {
                    break;
                }

                await Task.Delay(2000).ConfigureAwait(false);
            }
        }

        return (lastPos, duration, tracked);
    }

    private static async Task<double?> ReadMatchingResponseAsync(StreamReader reader, int requestId)
    {
        using var cts = new CancellationTokenSource(800);
        for (var i = 0; i < 8; i++)
        {
            var line = await reader.ReadLineAsync(cts.Token).ConfigureAwait(false);
            if (line is null)
            {
                return null;
            }

            if (line.Contains($"\"request_id\":{requestId}", StringComparison.Ordinal))
            {
                return ParseMpvDoubleProperty(line);
            }
        }

        return null;
    }

    private static DetectedExternalPlayerDto ResolveCatalogEntry(
        string preset,
        string name,
        bool supportsIpc,
        string category,
        string downloadUrl,
        string description,
        IEnumerable<string?> candidates,
        Func<string, bool> fileExists)
    {
        foreach (var path in candidates)
        {
            if (!string.IsNullOrWhiteSpace(path) && fileExists(path))
            {
                return new DetectedExternalPlayerDto(
                    Preset: preset,
                    Name: name,
                    ExecutablePath: path,
                    SupportsIpcSync: supportsIpc,
                    Installed: true,
                    DownloadUrl: downloadUrl,
                    Description: description,
                    Category: category);
            }
        }

        return new DetectedExternalPlayerDto(
            Preset: preset,
            Name: name,
            ExecutablePath: string.Empty,
            SupportsIpcSync: supportsIpc,
            Installed: false,
            DownloadUrl: downloadUrl,
            Description: description,
            Category: category);
    }

    private static string? SafeCombine(string root, params string[] parts)
    {
        if (string.IsNullOrWhiteSpace(root))
        {
            return null;
        }

        var segments = new string[parts.Length + 1];
        segments[0] = root;
        Array.Copy(parts, 0, segments, 1, parts.Length);
        return Path.Combine(segments);
    }

    private static string? FindInUninstallRegistry(string[] displayNameSubstrings, string[] exeNames)
    {
        if (!OperatingSystem.IsWindows())
        {
            return null;
        }

        var hives = new[]
        {
            (Registry.CurrentUser, @"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
            (Registry.LocalMachine, @"Software\Microsoft\Windows\CurrentVersion\Uninstall"),
            (Registry.LocalMachine, @"Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall"),
        };

        foreach (var (hive, subKeyPath) in hives)
        {
            try
            {
                using var root = hive.OpenSubKey(subKeyPath);
                if (root is null)
                {
                    continue;
                }

                foreach (var name in root.GetSubKeyNames())
                {
                    try
                    {
                        using var appKey = root.OpenSubKey(name);
                        var displayName = appKey?.GetValue("DisplayName") as string;
                        if (string.IsNullOrWhiteSpace(displayName))
                        {
                            continue;
                        }

                        var matchesName = displayNameSubstrings.Any(s =>
                            displayName.Contains(s, StringComparison.OrdinalIgnoreCase));
                        if (!matchesName)
                        {
                            continue;
                        }

                        var installLocation = appKey?.GetValue("InstallLocation") as string;
                        if (!string.IsNullOrWhiteSpace(installLocation))
                        {
                            var dir = installLocation.Trim().Trim('"');
                            foreach (var exe in exeNames)
                            {
                                var candidate = Path.Combine(dir, exe);
                                if (File.Exists(candidate))
                                {
                                    return candidate;
                                }
                            }
                        }

                        var displayIcon = appKey?.GetValue("DisplayIcon") as string;
                        if (!string.IsNullOrWhiteSpace(displayIcon))
                        {
                            var iconPath = displayIcon.Split(',')[0].Trim().Trim('"');
                            if (iconPath.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && File.Exists(iconPath))
                            {
                                var dir = Path.GetDirectoryName(iconPath);
                                if (!string.IsNullOrWhiteSpace(dir))
                                {
                                    foreach (var exe in exeNames)
                                    {
                                        var candidate = Path.Combine(dir, exe);
                                        if (File.Exists(candidate))
                                        {
                                            return candidate;
                                        }
                                    }
                                }

                                if (exeNames.Any(exe =>
                                    string.Equals(Path.GetFileName(iconPath), exe, StringComparison.OrdinalIgnoreCase)))
                                {
                                    return iconPath;
                                }
                            }
                        }
                    }
                    catch
                    {
                        // Ignore inaccessible uninstall entries.
                    }
                }
            }
            catch
            {
                // Ignore inaccessible registry hives.
            }
        }

        return null;
    }

    private static string? FindOnPath(string exeName)
    {
        var pathVar = Environment.GetEnvironmentVariable("PATH");
        if (string.IsNullOrWhiteSpace(pathVar))
        {
            return null;
        }

        foreach (var dir in pathVar.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
        {
            try
            {
                var candidate = Path.Combine(dir.Trim(), exeName);
                if (File.Exists(candidate))
                {
                    return candidate;
                }
            }
            catch
            {
                // Ignore invalid PATH entries.
            }
        }

        return null;
    }
}
