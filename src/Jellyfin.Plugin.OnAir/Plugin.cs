using Jellyfin.Plugin.OnAir.Configuration;
using Jellyfin.Plugin.OnAir.Services;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.OnAir;

/// <summary>
/// On Air — Intentional TV Shows &amp; Movies Watch Planner plugin for Jellyfin.
/// </summary>
public sealed class Plugin : BasePlugin<PluginConfiguration>, IHasWebPages
{
    public static readonly Guid PluginGuid = Guid.Parse("7f2f6a94-6a98-4b75-9a2e-6d4b0f3e19c4");

    public Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
        : base(applicationPaths, xmlSerializer)
    {
        Instance = this;
        PluginDataPath = Path.Combine(applicationPaths.PluginConfigurationsPath, "OnAir");

        // Clean up stale, strictly older On Air plugin version folders left behind by Jellyfin's updater.
        var currentDir = Path.GetDirectoryName(typeof(Plugin).Assembly.Location);
        var currentVersion = typeof(Plugin).Assembly.GetName().Version;
        PluginVersionCleaner.CleanupOlderPluginFolders(
            applicationPaths.PluginsPath,
            currentDir,
            currentVersion,
            PluginGuid);
    }

    public static Plugin? Instance { get; private set; }

    public string PluginDataPath { get; }

    public override string Name => "On Air";

    public override Guid Id => PluginGuid;

    public override string Description =>
        "Intentional TV Shows & Movies Watch Planner with anti-binge weekly cadences, airing/hiatus tracking, and evening movie picks directly on the Jellyfin Home screen.";

    public IEnumerable<PluginPageInfo> GetPages()
    {
        return
        [
            new PluginPageInfo
            {
                Name = Name,
                EmbeddedResourcePath = $"{GetType().Namespace}.Configuration.configPage.html"
            }
        ];
    }
}
