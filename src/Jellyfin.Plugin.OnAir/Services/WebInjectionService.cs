using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.OnAir.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Model.Plugins;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Payload model accepted by Jellyfin.Plugin.FileTransformation when invoking our callback via reflection.
/// </summary>
public sealed class PatchRequestPayload
{
    [JsonPropertyName("contents")]
    public string? Contents { get; set; }
}

/// <summary>
/// Static callback class invoked by Jellyfin.Plugin.FileTransformation via reflection.
/// </summary>
public static class WebTransformationCallbacks
{
    private const string StartMarker = "<!-- on-air-plugin:start -->";
    private const string EndMarker = "<!-- on-air-plugin:end -->";

    private static readonly Regex ExistingBlockRegex = new(
        @"<!-- on-air-plugin:start -->.*?<!-- on-air-plugin:end -->\r?\n?",
        RegexOptions.Singleline | RegexOptions.Compiled);

    /// <summary>
    /// Builds the idempotent HTML snippet injected before &lt;/body&gt; in jellyfin-web/index.html.
    /// Uses ../OnAir/ relative paths so both root (/web/index.html) and subpath (/jellyfin/web/index.html) work without inline CSP violations.
    /// </summary>
    public static string BuildInjectionBlock(string version)
    {
        var safeVersion = Uri.EscapeDataString(string.IsNullOrWhiteSpace(version) ? "1.0.0" : version);
        return
            $"{StartMarker}\n" +
            $"<link rel=\"stylesheet\" href=\"../OnAir/client.css?v={safeVersion}\" data-onair=\"1\" />\n" +
            $"<script defer src=\"../OnAir/client.js?v={safeVersion}\" data-onair=\"1\"></script>\n" +
            $"{EndMarker}\n";
    }

    /// <summary>
    /// Pure helper to inject (or update) the On Air asset block inside an HTML document.
    /// </summary>
    public static string InjectIntoHtml(string html, string version)
    {
        if (string.IsNullOrEmpty(html))
        {
            return html;
        }

        var cleaned = RemoveFromHtml(html);
        var block = BuildInjectionBlock(version);

        var bodyCloseIndex = cleaned.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
        if (bodyCloseIndex >= 0)
        {
            return cleaned.Insert(bodyCloseIndex, block);
        }

        return cleaned + "\n" + block;
    }

    /// <summary>
    /// Pure helper to cleanly strip the On Air asset block from an HTML document.
    /// </summary>
    public static string RemoveFromHtml(string html)
    {
        if (string.IsNullOrEmpty(html))
        {
            return html;
        }

        return ExistingBlockRegex.Replace(html, string.Empty);
    }

    /// <summary>
    /// Callback invoked reflectively by Jellyfin.Plugin.FileTransformation.
    /// Both updates payload.Contents and returns the transformed string for cross-version compatibility.
    /// </summary>
    public static string TransformIndexHtml(PatchRequestPayload payload)
    {
        var original = payload?.Contents ?? string.Empty;
        var version = typeof(Plugin).Assembly.GetName().Version?.ToString() ?? "1.0.0.0";
        var transformed = InjectIntoHtml(original, version);
        if (payload is not null)
        {
            payload.Contents = transformed;
        }

        return transformed;
    }
}

/// <summary>
/// Manages triple-compatible Jellyfin Web injection:
/// 1. Automatic reflection registration with Jellyfin.Plugin.FileTransformation (zero disk writes).
/// 2. Opt-in fallback patching of jellyfin-web/index.html (cleanly reversible on disable).
/// 3. Status reporting for the admin config page (alongside copyable JS Injector snippet).
/// </summary>
public sealed class WebInjectionService : IHostedService
{
    private static readonly Guid TransformationRuleId = Guid.Parse("a9c4d10e-5c23-4c7a-a88d-2f4b91e07b11");

    private readonly IApplicationPaths _applicationPaths;
    private readonly ILogger<WebInjectionService> _logger;
    private readonly object _sync = new();

    public WebInjectionService(
        IApplicationPaths applicationPaths,
        ILogger<WebInjectionService> logger)
    {
        _applicationPaths = applicationPaths;
        _logger = logger;
    }

    public bool FileTransformationDetected { get; private set; }

    public bool FileTransformationRegistered { get; private set; }

    public bool DirectIndexHtmlPatched { get; private set; }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        if (Plugin.Instance is not null)
        {
            Plugin.Instance.ConfigurationChanged += OnConfigurationChanged;
        }

        ApplyCurrentConfiguration();
        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        if (Plugin.Instance is not null)
        {
            Plugin.Instance.ConfigurationChanged -= OnConfigurationChanged;
        }

        TryUnregisterFileTransformation();
        return Task.CompletedTask;
    }

    private void OnConfigurationChanged(object? sender, BasePluginConfiguration e)
    {
        ApplyCurrentConfiguration();
    }

    public void ApplyCurrentConfiguration()
    {
        lock (_sync)
        {
            var config = Plugin.Instance?.Configuration ?? new PluginConfiguration();

            // 1. File Transformation hook via reflection.
            var ftInterface = FindFileTransformationInterface();
            FileTransformationDetected = ftInterface is not null;

            if (ftInterface is not null && config.EnableFileTransformation)
            {
                FileTransformationRegistered = TryRegisterFileTransformation(ftInterface);
            }
            else
            {
                if (ftInterface is not null && FileTransformationRegistered)
                {
                    TryUnregisterFileTransformation(ftInterface);
                }

                FileTransformationRegistered = false;
            }

            // 2. Opt-in direct index.html fallback.
            if (config.EnableDirectIndexHtmlInjection)
            {
                DirectIndexHtmlPatched = TryPatchIndexHtmlOnDisk();
            }
            else
            {
                TryRemoveIndexHtmlPatchOnDisk();
                DirectIndexHtmlPatched = IsIndexHtmlCurrentlyPatchedOnDisk();
            }
        }
    }

    private static Type? FindFileTransformationInterface()
    {
        try
        {
            var ftAssembly = AssemblyLoadContext.All
                .SelectMany(ctx => ctx.Assemblies)
                .FirstOrDefault(a =>
                    a.FullName is not null &&
                    a.FullName.Contains("Jellyfin.Plugin.FileTransformation", StringComparison.OrdinalIgnoreCase));

            return ftAssembly?.GetType("Jellyfin.Plugin.FileTransformation.PluginInterface");
        }
        catch
        {
            return null;
        }
    }

    private bool TryRegisterFileTransformation(Type pluginInterfaceType)
    {
        try
        {
            var registerMethod = pluginInterfaceType.GetMethod("RegisterTransformation", BindingFlags.Public | BindingFlags.Static);
            if (registerMethod is null)
            {
                _logger.LogWarning("On Air: FileTransformation PluginInterface found, but RegisterTransformation method was missing.");
                return false;
            }

            var payloadJson = JsonSerializer.Serialize(new
            {
                id = TransformationRuleId.ToString(),
                fileNamePattern = @"index\.html$",
                callbackAssembly = typeof(WebTransformationCallbacks).Assembly.FullName,
                callbackClass = typeof(WebTransformationCallbacks).FullName,
                callbackMethod = nameof(WebTransformationCallbacks.TransformIndexHtml)
            });

            var parameters = registerMethod.GetParameters();
            if (parameters.Length != 1)
            {
                return false;
            }

            var paramType = parameters[0].ParameterType;
            object? arg;

            if (paramType == typeof(string))
            {
                arg = payloadJson;
            }
            else
            {
                // Dynamically parse into FileTransformation's own JObject / JsonNode type to avoid cross-ALC mismatch.
                var parseMethod = paramType.GetMethod("Parse", BindingFlags.Public | BindingFlags.Static, null, [typeof(string)], null);
                if (parseMethod is null)
                {
                    _logger.LogWarning("On Air: Unsupported RegisterTransformation parameter type {Type}.", paramType.FullName);
                    return false;
                }

                arg = parseMethod.Invoke(null, [payloadJson]);
            }

            registerMethod.Invoke(null, [arg]);
            _logger.LogInformation("On Air: Registered index.html transformation with Jellyfin.Plugin.FileTransformation.");
            return true;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "On Air: Failed to register with FileTransformation plugin.");
            return false;
        }
    }

    private void TryUnregisterFileTransformation(Type? pluginInterfaceType = null)
    {
        try
        {
            var ftType = pluginInterfaceType ?? FindFileTransformationInterface();
            var removeMethod = ftType?.GetMethod("RemoveTransformation", BindingFlags.Public | BindingFlags.Static);
            if (removeMethod is null)
            {
                return;
            }

            var parameters = removeMethod.GetParameters();
            if (parameters.Length == 1)
            {
                object arg = parameters[0].ParameterType == typeof(Guid)
                    ? TransformationRuleId
                    : TransformationRuleId.ToString();
                removeMethod.Invoke(null, [arg]);
            }
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "On Air: Error unregistering FileTransformation rule.");
        }
    }

    private string? ResolveIndexHtmlPath()
    {
        if (string.IsNullOrWhiteSpace(_applicationPaths.WebPath))
        {
            return null;
        }

        var path = Path.Combine(_applicationPaths.WebPath, "index.html");
        return File.Exists(path) ? path : null;
    }

    private bool TryPatchIndexHtmlOnDisk()
    {
        var path = ResolveIndexHtmlPath();
        if (path is null)
        {
            _logger.LogWarning("On Air: Could not locate jellyfin-web index.html at {WebPath}.", _applicationPaths.WebPath);
            return false;
        }

        try
        {
            var original = File.ReadAllText(path);
            var version = typeof(Plugin).Assembly.GetName().Version?.ToString() ?? "1.0.0.0";
            var updated = WebTransformationCallbacks.InjectIntoHtml(original, version);
            if (!string.Equals(original, updated, StringComparison.Ordinal))
            {
                File.WriteAllText(path, updated);
                _logger.LogInformation("On Air: Patched jellyfin-web index.html directly at {Path}.", path);
            }

            return true;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "On Air: Unable to patch index.html at {Path} (likely read-only filesystem). Use File Transformation or JavaScript Injector instead.", path);
            return false;
        }
    }

    private void TryRemoveIndexHtmlPatchOnDisk()
    {
        var path = ResolveIndexHtmlPath();
        if (path is null)
        {
            return;
        }

        try
        {
            var original = File.ReadAllText(path);
            if (!original.Contains("on-air-plugin:start", StringComparison.Ordinal))
            {
                return;
            }

            var cleaned = WebTransformationCallbacks.RemoveFromHtml(original);
            File.WriteAllText(path, cleaned);
            _logger.LogInformation("On Air: Removed direct index.html patch at {Path}.", path);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "On Air: Could not clean index.html patch at {Path}.", path);
        }
    }

    private bool IsIndexHtmlCurrentlyPatchedOnDisk()
    {
        var path = ResolveIndexHtmlPath();
        if (path is null)
        {
            return false;
        }

        try
        {
            return File.ReadAllText(path).Contains("on-air-plugin:start", StringComparison.Ordinal);
        }
        catch
        {
            return false;
        }
    }
}
