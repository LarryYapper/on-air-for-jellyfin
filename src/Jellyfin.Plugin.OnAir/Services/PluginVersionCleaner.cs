using System.Diagnostics;
using System.Text.Json;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Safely removes stale, strictly older On Air plugin version folders left behind by Jellyfin's
/// plugin updater (which can otherwise keep old versions active or trigger restart loops).
/// Never touches the active folder, any newer staged folder, or any other plugin.
/// </summary>
public static class PluginVersionCleaner
{
    public sealed record CleanupResult(int RemovedCount, IReadOnlyList<string> RemovedDirectories);

    public static CleanupResult CleanupOlderPluginFolders(
        string? pluginsRootPath,
        string? currentPluginDirectory,
        Version? currentVersion,
        Guid pluginGuid)
    {
        var removed = new List<string>();
        if (string.IsNullOrWhiteSpace(pluginsRootPath) ||
            currentVersion is null ||
            !Directory.Exists(pluginsRootPath))
        {
            return new CleanupResult(0, removed);
        }

        string? normalizedCurrentDir = null;
        if (!string.IsNullOrWhiteSpace(currentPluginDirectory))
        {
            try
            {
                normalizedCurrentDir = Path.GetFullPath(currentPluginDirectory).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
            }
            catch
            {
                normalizedCurrentDir = null;
            }
        }

        IEnumerable<string> subdirs;
        try
        {
            subdirs = Directory.EnumerateDirectories(pluginsRootPath);
        }
        catch
        {
            return new CleanupResult(0, removed);
        }

        foreach (var dir in subdirs)
        {
            try
            {
                var fullDir = Path.GetFullPath(dir).TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar);
                if (normalizedCurrentDir is not null &&
                    string.Equals(fullDir, normalizedCurrentDir, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (!IsOnAirPluginDirectory(fullDir, pluginGuid, out var metaVersion))
                {
                    continue;
                }

                var folderVersion = metaVersion ?? TryParseVersionFromDirectory(fullDir);
                if (folderVersion is null || folderVersion >= currentVersion)
                {
                    // Never delete an equal or newer staged version (e.g. pending restart upgrade).
                    continue;
                }

                Directory.Delete(fullDir, recursive: true);
                removed.Add(fullDir);
            }
            catch
            {
                // Ignore locked files (e.g. if Windows holds an old DLL open until next restart)
                // and try removing meta.json so Jellyfin stops rediscovering the old folder on next boot.
                try
                {
                    var metaPath = Path.Combine(dir, "meta.json");
                    if (File.Exists(metaPath))
                    {
                        File.Delete(metaPath);
                    }
                }
                catch
                {
                    // Best-effort only; never disrupt plugin startup.
                }
            }
        }

        return new CleanupResult(removed.Count, removed);
    }

    private static bool IsOnAirPluginDirectory(string dirPath, Guid expectedGuid, out Version? metaVersion)
    {
        metaVersion = null;
        var metaPath = Path.Combine(dirPath, "meta.json");
        if (File.Exists(metaPath))
        {
            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(metaPath));
                var root = doc.RootElement;
                if (root.TryGetProperty("guid", out var guidEl) &&
                    guidEl.ValueKind == JsonValueKind.String &&
                    Guid.TryParse(guidEl.GetString(), out var parsedGuid))
                {
                    if (parsedGuid != expectedGuid)
                    {
                        return false;
                    }

                    if (root.TryGetProperty("version", out var verEl) &&
                        verEl.ValueKind == JsonValueKind.String &&
                        Version.TryParse(verEl.GetString(), out var parsedVer))
                    {
                        metaVersion = parsedVer;
                    }

                    return true;
                }
            }
            catch
            {
                // Fall through to DLL check.
            }
        }

        return File.Exists(Path.Combine(dirPath, "Jellyfin.Plugin.OnAir.dll"));
    }

    private static Version? TryParseVersionFromDirectory(string dirPath)
    {
        var folderName = Path.GetFileName(dirPath);
        var underscoreIdx = folderName.LastIndexOf('_');
        if (underscoreIdx > 0 && underscoreIdx < folderName.Length - 1)
        {
            var suffix = folderName[(underscoreIdx + 1)..];
            if (Version.TryParse(suffix, out var fromName))
            {
                return fromName;
            }
        }

        var dllPath = Path.Combine(dirPath, "Jellyfin.Plugin.OnAir.dll");
        if (File.Exists(dllPath))
        {
            try
            {
                var fvi = FileVersionInfo.GetVersionInfo(dllPath);
                if (!string.IsNullOrWhiteSpace(fvi.FileVersion) &&
                    Version.TryParse(fvi.FileVersion, out var fromDll))
                {
                    return fromDll;
                }
            }
            catch
            {
                // Ignore unreadable DLL metadata.
            }
        }

        return null;
    }
}
