using System.Diagnostics;
using System.Globalization;
using System.Reflection;
using System.Text.Json.Serialization;

namespace OnAir.Desktop.Services;

public sealed record AppVersionDto(
    [property: JsonPropertyName("version")] string Version);

public sealed record UpdateDownloadRequestDto(
    [property: JsonPropertyName("downloadUrl")] string DownloadUrl,
    [property: JsonPropertyName("fileName")] string FileName,
    [property: JsonPropertyName("version")] string Version);

public sealed record UpdateDownloadProgressDto(
    [property: JsonPropertyName("percent")] int Percent,
    [property: JsonPropertyName("status")] string Status);

public sealed record UpdateDownloadResultDto(
    [property: JsonPropertyName("started")] bool Started,
    [property: JsonPropertyName("error")] string? Error = null);

public sealed record UpdateInstallOutcome(
    UpdateDownloadResultDto Result,
    bool ShouldCloseApp,
    string? DownloadedFilePath = null);

/// <summary>
/// Handles app version reporting, validated external URL launching, and secure in-app
/// GitHub Release update downloading &amp; silent Inno Setup installation.
/// </summary>
public sealed class UpdateService : IDisposable
{
    public const string SilentInstallerArguments = "/SILENT /CLOSEAPPLICATIONS /RESTARTAPPLICATIONS";

    private static readonly HashSet<string> AllowedUpdateHosts = new(StringComparer.OrdinalIgnoreCase)
    {
        "github.com",
        "objects.githubusercontent.com",
        "release-assets.githubusercontent.com",
    };

    private static readonly HashSet<string> AllowedUpdateExtensions = new(StringComparer.OrdinalIgnoreCase)
    {
        ".exe",
        ".zip",
    };

    private readonly HttpClient _httpClient;
    private readonly bool _ownsHttpClient;
    private readonly Func<ProcessStartInfo, bool> _processStarter;
    private readonly string _updatesDirectory;
    private int _downloadInProgress;

    public UpdateService(
        HttpClient? httpClient = null,
        Func<ProcessStartInfo, bool>? processStarter = null,
        string? updatesDirectory = null)
    {
        if (httpClient is not null)
        {
            _httpClient = httpClient;
            _ownsHttpClient = false;
        }
        else
        {
            _httpClient = new HttpClient
            {
                Timeout = TimeSpan.FromMinutes(15),
            };
            _httpClient.DefaultRequestHeaders.UserAgent.ParseAdd($"OnAir-Desktop/{GetCurrentAppVersion()}");
            _ownsHttpClient = true;
        }

        _processStarter = processStarter ?? DefaultProcessStarter;
        _updatesDirectory = updatesDirectory ?? Path.Combine(Path.GetTempPath(), "OnAir-Updates");
    }

    public static string GetCurrentAppVersion(Assembly? assembly = null)
    {
        var targetAssembly = assembly ?? typeof(UpdateService).Assembly;

        var infoVersion = targetAssembly.GetCustomAttribute<AssemblyInformationalVersionAttribute>()?.InformationalVersion;
        var normalized = NormalizeVersion(infoVersion);
        if (!string.IsNullOrEmpty(normalized))
        {
            return normalized;
        }

        var fileVersion = targetAssembly.GetCustomAttribute<AssemblyFileVersionAttribute>()?.Version;
        normalized = NormalizeVersion(fileVersion);
        if (!string.IsNullOrEmpty(normalized))
        {
            return normalized;
        }

        var asmVersion = targetAssembly.GetName().Version?.ToString();
        normalized = NormalizeVersion(asmVersion);
        return string.IsNullOrEmpty(normalized) ? "2.1.0" : normalized;
    }

    /// <summary>
    /// Strips leading 'v', build metadata ('+gitsha'), and trailing '.0' from 4-segment assembly versions.
    /// </summary>
    public static string NormalizeVersion(string? rawVersion)
    {
        if (string.IsNullOrWhiteSpace(rawVersion))
        {
            return string.Empty;
        }

        var cleaned = rawVersion.Trim();
        var plusIndex = cleaned.IndexOf('+');
        if (plusIndex >= 0)
        {
            cleaned = cleaned[..plusIndex];
        }

        cleaned = cleaned.TrimStart('v', 'V').Trim();
        if (string.IsNullOrWhiteSpace(cleaned))
        {
            return string.Empty;
        }

        // Convert 4-part assembly versions like "2.1.0.0" to clean semver "2.1.0".
        var parts = cleaned.Split('.');
        if (parts.Length == 4
            && parts[3] == "0"
            && int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out _)
            && int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out _)
            && int.TryParse(parts[2], NumberStyles.None, CultureInfo.InvariantCulture, out _))
        {
            return $"{parts[0]}.{parts[1]}.{parts[2]}";
        }

        return cleaned;
    }

    public static bool IsAllowedExternalUrl(string? url, out Uri? parsedUri)
    {
        parsedUri = null;
        if (string.IsNullOrWhiteSpace(url))
        {
            return false;
        }

        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri))
        {
            return false;
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttp, StringComparison.OrdinalIgnoreCase)
            && !string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(uri.Host))
        {
            return false;
        }

        parsedUri = uri;
        return true;
    }

    public void OpenExternalUrl(string? url)
    {
        if (!IsAllowedExternalUrl(url, out var uri) || uri is null)
        {
            throw new ArgumentException("Only valid http:// or https:// URLs can be opened externally.", nameof(url));
        }

        var started = _processStarter(new ProcessStartInfo(uri.AbsoluteUri)
        {
            UseShellExecute = true,
        });

        if (!started)
        {
            throw new InvalidOperationException("Failed to open external browser.");
        }
    }

    public static bool IsAllowedUpdateDownloadUrl(string? url, out Uri? parsedUri)
    {
        parsedUri = null;
        if (string.IsNullOrWhiteSpace(url))
        {
            return false;
        }

        if (!Uri.TryCreate(url.Trim(), UriKind.Absolute, out var uri))
        {
            return false;
        }

        if (!string.Equals(uri.Scheme, Uri.UriSchemeHttps, StringComparison.OrdinalIgnoreCase))
        {
            return false;
        }

        if (!string.IsNullOrEmpty(uri.UserInfo))
        {
            return false;
        }

        if (!AllowedUpdateHosts.Contains(uri.Host))
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(uri.AbsolutePath) || uri.AbsolutePath == "/")
        {
            return false;
        }

        parsedUri = uri;
        return true;
    }

    public static bool TrySanitizeUpdateFileName(
        string? requestedFileName,
        Uri? fallbackUri,
        out string sanitizedFileName,
        out string? error)
    {
        sanitizedFileName = string.Empty;
        error = null;

        var candidate = string.IsNullOrWhiteSpace(requestedFileName)
            ? (fallbackUri is not null ? Path.GetFileName(Uri.UnescapeDataString(fallbackUri.AbsolutePath)) : string.Empty)
            : requestedFileName.Trim();

        if (string.IsNullOrWhiteSpace(candidate))
        {
            error = "Missing update file name.";
            return false;
        }

        // Explicitly reject directory traversal or path separators in requested filename.
        if (candidate.Contains("..", StringComparison.Ordinal)
            || candidate.Contains('/')
            || candidate.Contains('\\')
            || candidate.Contains(':'))
        {
            error = "Invalid update file name.";
            return false;
        }

        var invalidChars = Path.GetInvalidFileNameChars();
        if (candidate.IndexOfAny(invalidChars) >= 0)
        {
            error = "Update file name contains invalid characters.";
            return false;
        }

        var ext = Path.GetExtension(candidate);
        if (!AllowedUpdateExtensions.Contains(ext))
        {
            error = $"Unsupported update package type '{ext}'. Expected .exe or .zip.";
            return false;
        }

        sanitizedFileName = candidate;
        return true;
    }

    public async Task<UpdateInstallOutcome> DownloadAndInstallAsync(
        UpdateDownloadRequestDto request,
        Action<UpdateDownloadProgressDto>? onProgress = null,
        CancellationToken cancellationToken = default)
    {
        if (!IsAllowedUpdateDownloadUrl(request.DownloadUrl, out var downloadUri) || downloadUri is null)
        {
            return new UpdateInstallOutcome(
                new UpdateDownloadResultDto(false, "Update URL must be a valid HTTPS GitHub release URL."),
                ShouldCloseApp: false);
        }

        if (!TrySanitizeUpdateFileName(request.FileName, downloadUri, out var safeFileName, out var nameError))
        {
            return new UpdateInstallOutcome(
                new UpdateDownloadResultDto(false, nameError ?? "Invalid update file name."),
                ShouldCloseApp: false);
        }

        if (Interlocked.CompareExchange(ref _downloadInProgress, 1, 0) != 0)
        {
            return new UpdateInstallOutcome(
                new UpdateDownloadResultDto(false, "An update download is already in progress."),
                ShouldCloseApp: false);
        }

        string? partPath = null;
        try
        {
            Directory.CreateDirectory(_updatesDirectory);

            var fullRoot = Path.GetFullPath(_updatesDirectory);
            var targetPath = Path.GetFullPath(Path.Combine(fullRoot, safeFileName));
            if (!targetPath.StartsWith(fullRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
            {
                return new UpdateInstallOutcome(
                    new UpdateDownloadResultDto(false, "Resolved update destination is outside the updates folder."),
                    ShouldCloseApp: false);
            }

            partPath = targetPath + ".part";
            var versionLabel = string.IsNullOrWhiteSpace(request.Version)
                ? safeFileName
                : $"v{NormalizeVersion(request.Version)}";

            onProgress?.Invoke(new UpdateDownloadProgressDto(0, $"Connecting to GitHub for {versionLabel}…"));

            using var response = await _httpClient.GetAsync(
                downloadUri,
                HttpCompletionOption.ResponseHeadersRead,
                cancellationToken).ConfigureAwait(false);

            if (!response.IsSuccessStatusCode)
            {
                return new UpdateInstallOutcome(
                    new UpdateDownloadResultDto(false, $"Download failed with HTTP {(int)response.StatusCode}."),
                    ShouldCloseApp: false);
            }

            // Re-validate final URI in case GitHub redirected somewhere unexpected.
            var finalUri = response.RequestMessage?.RequestUri;
            if (finalUri is not null && !IsAllowedUpdateDownloadUrl(finalUri.AbsoluteUri, out _))
            {
                return new UpdateInstallOutcome(
                    new UpdateDownloadResultDto(false, "Update download redirected to an untrusted host."),
                    ShouldCloseApp: false);
            }

            var totalBytes = response.Content.Headers.ContentLength;
            await using (var remoteStream = await response.Content.ReadAsStreamAsync(cancellationToken).ConfigureAwait(false))
            await using (var fileStream = new FileStream(
                partPath,
                FileMode.Create,
                FileAccess.Write,
                FileShare.None,
                bufferSize: 81920,
                useAsync: true))
            {
                var buffer = new byte[81920];
                long totalRead = 0;
                var lastReportedPercent = -1;
                var lastReportTick = Environment.TickCount64;

                while (true)
                {
                    var bytesRead = await remoteStream.ReadAsync(buffer, cancellationToken).ConfigureAwait(false);
                    if (bytesRead == 0)
                    {
                        break;
                    }

                    await fileStream.WriteAsync(buffer.AsMemory(0, bytesRead), cancellationToken).ConfigureAwait(false);
                    totalRead += bytesRead;

                    var now = Environment.TickCount64;
                    var percent = totalBytes.HasValue && totalBytes.Value > 0
                        ? Math.Clamp((int)Math.Round(totalRead * 100.0 / totalBytes.Value), 0, 99)
                        : 0;

                    if (percent != lastReportedPercent || (now - lastReportTick) >= 150)
                    {
                        lastReportedPercent = percent;
                        lastReportTick = now;

                        var status = totalBytes.HasValue && totalBytes.Value > 0
                            ? $"Downloading {safeFileName}… ({FormatMegabytes(totalRead)} / {FormatMegabytes(totalBytes.Value)})"
                            : $"Downloading {safeFileName}… ({FormatMegabytes(totalRead)})";

                        onProgress?.Invoke(new UpdateDownloadProgressDto(percent, status));
                    }
                }

                await fileStream.FlushAsync(cancellationToken).ConfigureAwait(false);
            }

            File.Move(partPath, targetPath, overwrite: true);
            partPath = null;

            var extension = Path.GetExtension(targetPath);
            if (string.Equals(extension, ".exe", StringComparison.OrdinalIgnoreCase))
            {
                onProgress?.Invoke(new UpdateDownloadProgressDto(100, "Launching installer…"));
                var started = _processStarter(new ProcessStartInfo
                {
                    FileName = targetPath,
                    Arguments = SilentInstallerArguments,
                    UseShellExecute = true,
                });

                if (!started)
                {
                    return new UpdateInstallOutcome(
                        new UpdateDownloadResultDto(false, "Downloaded installer could not be launched."),
                        ShouldCloseApp: false,
                        DownloadedFilePath: targetPath);
                }

                return new UpdateInstallOutcome(
                    new UpdateDownloadResultDto(true),
                    ShouldCloseApp: true,
                    DownloadedFilePath: targetPath);
            }
            else
            {
                onProgress?.Invoke(new UpdateDownloadProgressDto(100, "Download complete — opening Explorer…"));
                var started = _processStarter(new ProcessStartInfo
                {
                    FileName = "explorer.exe",
                    Arguments = $"/select,\"{targetPath}\"",
                    UseShellExecute = true,
                });

                if (!started)
                {
                    return new UpdateInstallOutcome(
                        new UpdateDownloadResultDto(false, "Update archive downloaded, but Explorer could not be opened."),
                        ShouldCloseApp: false,
                        DownloadedFilePath: targetPath);
                }

                return new UpdateInstallOutcome(
                    new UpdateDownloadResultDto(true),
                    ShouldCloseApp: false,
                    DownloadedFilePath: targetPath);
            }
        }
        catch (OperationCanceledException)
        {
            return new UpdateInstallOutcome(
                new UpdateDownloadResultDto(false, "Update download was cancelled."),
                ShouldCloseApp: false);
        }
        catch (Exception ex)
        {
            return new UpdateInstallOutcome(
                new UpdateDownloadResultDto(false, ex.Message),
                ShouldCloseApp: false);
        }
        finally
        {
            if (partPath is not null)
            {
                try
                {
                    if (File.Exists(partPath))
                    {
                        File.Delete(partPath);
                    }
                }
                catch
                {
                    // Best-effort temp file cleanup.
                }
            }

            Interlocked.Exchange(ref _downloadInProgress, 0);
        }
    }

    private static string FormatMegabytes(long bytes)
    {
        var mb = bytes / (1024.0 * 1024.0);
        return $"{mb.ToString("0.0", CultureInfo.InvariantCulture)} MB";
    }

    private static bool DefaultProcessStarter(ProcessStartInfo psi)
    {
        return Process.Start(psi) is not null;
    }

    public void Dispose()
    {
        if (_ownsHttpClient)
        {
            _httpClient.Dispose();
        }
    }
}
