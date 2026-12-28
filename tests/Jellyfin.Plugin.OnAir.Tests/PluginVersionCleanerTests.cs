using Jellyfin.Plugin.OnAir.Services;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public sealed class PluginVersionCleanerTests : IDisposable
{
    private readonly string _tempRoot;

    public PluginVersionCleanerTests()
    {
        _tempRoot = Path.Combine(Path.GetTempPath(), $"onair-cleaner-test-{Guid.NewGuid():N}");
        Directory.CreateDirectory(_tempRoot);
    }

    public void Dispose()
    {
        try
        {
            if (Directory.Exists(_tempRoot))
            {
                Directory.Delete(_tempRoot, recursive: true);
            }
        }
        catch
        {
            // Ignore temp cleanup errors.
        }
    }

    [Fact]
    public void RemovesStrictlyOlderOnAirFolders_PreservesCurrentNewerAndOtherPlugins()
    {
        var guid = Plugin.PluginGuid;
        var oldByMeta = CreatePluginDir("On Air_2.6.0.2", guid, "2.6.0.2");
        var oldByDll = CreatePluginDirWithDllOnly("OnAir_2.5.1.2");
        var currentDir = CreatePluginDir("On Air_2.7.1.2", guid, "2.7.1.2");
        var newerStaged = CreatePluginDir("On Air_2.8.0.2", guid, "2.8.0.2");
        var otherPlugin = CreatePluginDir("FileTransformation_1.0.0.0", Guid.NewGuid(), "1.0.0.0");

        var result = PluginVersionCleaner.CleanupOlderPluginFolders(
            _tempRoot,
            currentDir,
            new Version(2, 7, 1, 2),
            guid);

        Assert.Equal(2, result.RemovedCount);
        Assert.False(Directory.Exists(oldByMeta));
        Assert.False(Directory.Exists(oldByDll));
        Assert.True(Directory.Exists(currentDir));
        Assert.True(Directory.Exists(newerStaged));
        Assert.True(Directory.Exists(otherPlugin));
    }

    private string CreatePluginDir(string folderName, Guid guid, string version)
    {
        var dir = Path.Combine(_tempRoot, folderName);
        Directory.CreateDirectory(dir);
        File.WriteAllText(
            Path.Combine(dir, "meta.json"),
            $$"""{"guid":"{{guid}}","name":"On Air","version":"{{version}}","status":"Active"}""");
        File.WriteAllText(Path.Combine(dir, "Jellyfin.Plugin.OnAir.dll"), "stub");
        return dir;
    }

    private string CreatePluginDirWithDllOnly(string folderName)
    {
        var dir = Path.Combine(_tempRoot, folderName);
        Directory.CreateDirectory(dir);
        File.WriteAllText(Path.Combine(dir, "Jellyfin.Plugin.OnAir.dll"), "stub");
        return dir;
    }
}
