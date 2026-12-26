using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using Jellyfin.Plugin.OnAir.Configuration;
using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Net;
using MediaBrowser.Controller.Configuration;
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
    private const string CssStartMarker = "<!-- on-air-plugin:css:start -->";
    private const string CssEndMarker = "<!-- on-air-plugin:css:end -->";
    private const string StartMarker = "<!-- on-air-plugin:start -->";
    private const string EndMarker = "<!-- on-air-plugin:end -->";

    private static readonly Regex ExistingCssBlockRegex = new(
        @"<!-- on-air-plugin:css:start -->.*?<!-- on-air-plugin:css:end -->\r?\n?",
        RegexOptions.Singleline | RegexOptions.Compiled);

    private static readonly Regex ExistingBlockRegex = new(
        @"<!-- on-air-plugin:start -->.*?<!-- on-air-plugin:end -->\r?\n?",
        RegexOptions.Singleline | RegexOptions.Compiled);

    private static volatile string _configuredRootPath = string.Empty;

    public static void SetRootPath(string? baseUrl)
    {
        var trimmed = baseUrl?.Trim().Trim('/') ?? string.Empty;
        _configuredRootPath = string.IsNullOrEmpty(trimmed) ? string.Empty : "/" + trimmed;
    }

    /// <summary>
    /// Builds the idempotent stylesheet block injected before &lt;/head&gt; in jellyfin-web/index.html.
    /// </summary>
    public static string BuildStylesheetBlock(string version, string? rootPath = null)
    {
        var safeVersion = Uri.EscapeDataString(string.IsNullOrWhiteSpace(version) ? "1.0.0" : version);
        var prefix = rootPath ?? _configuredRootPath;
        return
            $"{CssStartMarker}\n" +
            $"<link rel=\"stylesheet\" href=\"{prefix}/OnAir/client.css?v={safeVersion}\" data-onair=\"1\" />\n" +
            $"{CssEndMarker}\n";
    }

    /// <summary>
    /// Builds the idempotent script block injected before &lt;/body&gt; in jellyfin-web/index.html.
    /// </summary>
    public static string BuildInjectionBlock(string version, string? rootPath = null)
    {
        var safeVersion = Uri.EscapeDataString(string.IsNullOrWhiteSpace(version) ? "1.0.0" : version);
        var prefix = rootPath ?? _configuredRootPath;
        return
            $"{StartMarker}\n" +
            $"<script type=\"text/javascript\" defer src=\"{prefix}/OnAir/client.js?v={safeVersion}\" data-onair=\"1\"></script>\n" +
            $"{EndMarker}\n";
    }

    /// <summary>
    /// Pure helper to inject (or update) the On Air CSS &amp; JS blocks inside an HTML document.
    /// </summary>
    public static string InjectIntoHtml(string html, string version, string? rootPath = null)
    {
        if (string.IsNullOrEmpty(html))
        {
            return html;
        }

        var cleaned = RemoveFromHtml(html);
        var cssBlock = BuildStylesheetBlock(version, rootPath);
        var scriptBlock = BuildInjectionBlock(version, rootPath);

        var headCloseIndex = cleaned.LastIndexOf("</head>", StringComparison.OrdinalIgnoreCase);
        if (headCloseIndex >= 0)
        {
            cleaned = cleaned.Insert(headCloseIndex, cssBlock);
        }
        else
        {
            scriptBlock = cssBlock + scriptBlock;
        }

        var bodyCloseIndex = cleaned.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
        if (bodyCloseIndex >= 0)
        {
            return cleaned.Insert(bodyCloseIndex, scriptBlock);
        }

        return cleaned + "\n" + scriptBlock;
    }

    /// <summary>
    /// Pure helper to cleanly strip all On Air asset blocks from an HTML document.
    /// </summary>
    public static string RemoveFromHtml(string html)
    {
        if (string.IsNullOrEmpty(html))
        {
            return html;
        }

        var withoutCss = ExistingCssBlockRegex.Replace(html, string.Empty);
        return ExistingBlockRegex.Replace(withoutCss, string.Empty);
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
    private readonly IServerConfigurationManager _serverConfigurationManager;
    private readonly IHostApplicationLifetime _applicationLifetime;
    private readonly ILogger<WebInjectionService> _logger;
    private readonly object _sync = new();
    private CancellationTokenRegistration _startedRegistration;
    private CancellationTokenSource? _retryCts;

    public WebInjectionService(
        IApplicationPaths applicationPaths,
        IServerConfigurationManager serverConfigurationManager,
        IHostApplicationLifetime applicationLifetime,
        ILogger<WebInjectionService> logger)
    {
        _applicationPaths = applicationPaths;
        _serverConfigurationManager = serverConfigurationManager;
        _applicationLifetime = applicationLifetime;
        _logger = logger;
    }

    public bool FileTransformationDetected { get; private set; }

    public bool FileTransformationRegistered { get; private set; }

    public string? FileTransformationDetail { get; private set; }

    public bool DirectIndexHtmlPatched { get; private set; }

    public Task StartAsync(CancellationToken cancellationToken)
    {
        if (Plugin.Instance is not null)
        {
            Plugin.Instance.ConfigurationChanged += OnConfigurationChanged;
        }

        SyncConfiguredRootPath();
        ApplyCurrentConfiguration();

        // Re-apply once all Jellyfin plugins and hosted services finish booting
        // so File Transformation is detected regardless of plugin load order.
        _startedRegistration = _applicationLifetime.ApplicationStarted.Register(() =>
        {
            try
            {
                EnsureFileTransformationSynced();
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "On Air: Deferred FileTransformation registration check failed.");
            }
        });

        _retryCts = new CancellationTokenSource();
        _ = RunStartupRetryLoopAsync(_retryCts.Token);

        return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
        _retryCts?.Cancel();
        _retryCts?.Dispose();
        _retryCts = null;

        _startedRegistration.Dispose();

        if (Plugin.Instance is not null)
        {
            Plugin.Instance.ConfigurationChanged -= OnConfigurationChanged;
        }

        TryUnregisterFileTransformation();
        return Task.CompletedTask;
    }

    private async Task RunStartupRetryLoopAsync(CancellationToken ct)
    {
        int[] delaysMs = [1500, 4000, 8000];
        foreach (var delay in delaysMs)
        {
            try
            {
                await Task.Delay(delay, ct).ConfigureAwait(false);
                if (FileTransformationRegistered)
                {
                    return;
                }

                EnsureFileTransformationSynced();
            }
            catch (OperationCanceledException)
            {
                return;
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "On Air: Startup retry for FileTransformation failed.");
            }
        }
    }

    private void SyncConfiguredRootPath()
    {
        try
        {
            var netConfig = _serverConfigurationManager.GetNetworkConfiguration();
            WebTransformationCallbacks.SetRootPath(netConfig?.BaseUrl);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "On Air: Could not read Jellyfin NetworkConfiguration.BaseUrl; defaulting to root path.");
            WebTransformationCallbacks.SetRootPath(null);
        }
    }

    /// <summary>
    /// Idempotent retry hook used after server startup and on /OnAir/Status checks in case
    /// File Transformation finished initializing after On Air's hosted service started.
    /// </summary>
    public void EnsureFileTransformationSynced()
    {
        var config = Plugin.Instance?.Configuration ?? new PluginConfiguration();
        if (config.EnableFileTransformation && !FileTransformationRegistered)
        {
            ApplyCurrentConfiguration();
        }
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
                if (!FileTransformationRegistered)
                {
                    FileTransformationRegistered = TryRegisterFileTransformation(ftInterface);
                }

                if (FileTransformationRegistered)
                {
                    FileTransformationDetail = null;
                }
            }
            else
            {
                if (ftInterface is not null && FileTransformationRegistered)
                {
                    TryUnregisterFileTransformation(ftInterface);
                }

                FileTransformationRegistered = false;
                FileTransformationDetail = ftInterface is null ? null : "Disabled in settings";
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
            var assemblies = AssemblyLoadContext.All
                .SelectMany(ctx => ctx.Assemblies)
                .Where(a =>
                    a.FullName is not null &&
                    a.FullName.Contains(".FileTransformation", StringComparison.OrdinalIgnoreCase))
                .ToList();

            foreach (var asm in assemblies)
            {
                var exact = asm.GetType("Jellyfin.Plugin.FileTransformation.PluginInterface");
                if (exact is not null)
                {
                    return exact;
                }
            }

            foreach (var asm in assemblies)
            {
                try
                {
                    var fallback = asm.GetExportedTypes().FirstOrDefault(t =>
                        string.Equals(t.Name, "PluginInterface", StringComparison.Ordinal));
                    if (fallback is not null)
                    {
                        return fallback;
                    }
                }
                catch
                {
                    // Skip assemblies that cannot enumerate exported types.
                }
            }

            return null;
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
                FileTransformationDetail = "PluginInterface.RegisterTransformation not found";
                _logger.LogWarning("On Air: FileTransformation PluginInterface found, but RegisterTransformation method was missing.");
                return false;
            }

            var payloadJson = JsonSerializer.Serialize(new
            {
                id = TransformationRuleId.ToString(),
                fileNamePattern = "index.html",
                callbackAssembly = typeof(WebTransformationCallbacks).Assembly.FullName,
                callbackClass = typeof(WebTransformationCallbacks).FullName,
                callbackMethod = nameof(WebTransformationCallbacks.TransformIndexHtml)
            });

            var parameters = registerMethod.GetParameters();
            if (parameters.Length != 1)
            {
                FileTransformationDetail = $"Unexpected parameter count ({parameters.Length})";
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
                // Dynamically parse into FileTransformation's own JObject / JsonNode type across ALC boundaries.
                // Handles both 1-param Parse(string) (Newtonsoft JObject) and optional-param Parse(string, ...) (System.Text.Json JsonNode).
                var exactParse = paramType.GetMethod("Parse", BindingFlags.Public | BindingFlags.Static, null, [typeof(string)], null);
                if (exactParse is not null)
                {
                    arg = exactParse.Invoke(null, [payloadJson]);
                }
                else
                {
                    var optParse = paramType
                        .GetMethods(BindingFlags.Public | BindingFlags.Static)
                        .FirstOrDefault(m =>
                        {
                            if (!string.Equals(m.Name, "Parse", StringComparison.Ordinal))
                            {
                                return false;
                            }

                            var ps = m.GetParameters();
                            return ps.Length >= 1
                                && ps[0].ParameterType == typeof(string)
                                && ps.Skip(1).All(p => p.IsOptional);
                        });

                    if (optParse is null)
                    {
                        FileTransformationDetail = $"Unsupported parameter type {paramType.FullName}";
                        _logger.LogWarning("On Air: Unsupported RegisterTransformation parameter type {Type}.", paramType.FullName);
                        return false;
                    }

                    var invokeArgs = new object?[optParse.GetParameters().Length];
                    invokeArgs[0] = payloadJson;
                    for (var i = 1; i < invokeArgs.Length; i++)
                    {
                        invokeArgs[i] = Type.Missing;
                    }

                    arg = optParse.Invoke(null, invokeArgs);
                }
            }

            registerMethod.Invoke(null, [arg]);
            _logger.LogInformation("On Air: Registered index.html transformation with Jellyfin.Plugin.FileTransformation.");
            return true;
        }
        catch (Exception ex)
        {
            FileTransformationDetail = ex.InnerException?.Message ?? ex.Message;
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
