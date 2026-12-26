using MediaBrowser.Model.Plugins;

namespace Jellyfin.Plugin.OnAir.Configuration;

/// <summary>
/// Server-wide admin configuration for the On Air plugin.
/// </summary>
public sealed class PluginConfiguration : BasePluginConfiguration
{
    /// <summary>
    /// Optional TMDB v3 API key or v4 Read Access Token (server-side only, never exposed to browsers).
    /// </summary>
    public string TmdbApiKey { get; set; } = string.Empty;

    /// <summary>
    /// Server-side cache TTL in hours for TMDB TV responses.
    /// </summary>
    public int TmdbCacheHours { get; set; } = 6;

    /// <summary>
    /// Automatically hook into Jellyfin.Plugin.FileTransformation via reflection if installed.
    /// </summary>
    public bool EnableFileTransformation { get; set; } = true;

    /// <summary>
    /// Opt-in fallback: directly inject the On Air script tags into jellyfin-web/index.html.
    /// </summary>
    public bool EnableDirectIndexHtmlInjection { get; set; }

    /// <summary>
    /// Default Morning slot time budget (minutes) for new users.
    /// </summary>
    public int DefaultMorningBudgetMinutes { get; set; } = 45;

    /// <summary>
    /// Default Afternoon slot time budget (minutes) for new users.
    /// </summary>
    public int DefaultAfternoonBudgetMinutes { get; set; } = 60;

    /// <summary>
    /// Default Evening slot time budget (minutes) for new users.
    /// </summary>
    public int DefaultEveningBudgetMinutes { get; set; } = 90;

    /// <summary>
    /// Default general daily time limit (minutes, 0 = unlimited) for new users.
    /// </summary>
    public int DefaultDailyBudgetMinutes { get; set; } = 120;
}
