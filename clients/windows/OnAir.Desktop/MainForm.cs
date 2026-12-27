using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using OnAir.Desktop.Services;

namespace OnAir.Desktop;

public sealed class MainForm : Form
{
    private const int DwmwaUseImmersiveDarkMode = 20;

    private static readonly JsonSerializerOptions BridgeJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly AppStateStore _stateStore = new();
    private readonly ExternalPlayerService _externalPlayers = new();
    private readonly UpdateService _updateService = new();
    private readonly ServerDiscoveryService _serverDiscovery = new();
    private readonly FullscreenStateHelper _fullscreen = new();
    private readonly WebView2 _webView = new();
    private readonly CancellationTokenSource _shutdownCts = new();
    private LocalStaticServer? _staticServer;
    private Icon? _appIcon;

    public MainForm()
    {
        Text = "On Air — Watch Planner";
        BackColor = Color.FromArgb(20, 19, 17);
        ForeColor = Color.FromArgb(244, 240, 230);
        MinimumSize = new Size(920, 620);
        StartPosition = FormStartPosition.CenterScreen;
        ApplyWindowIcon();

        var savedBounds = _stateStore.LoadWindowBounds();
        if (savedBounds is not null && savedBounds.Width >= 920 && savedBounds.Height >= 620)
        {
            StartPosition = FormStartPosition.Manual;
            Bounds = new Rectangle(savedBounds.X, savedBounds.Y, savedBounds.Width, savedBounds.Height);
            if (savedBounds.Maximized)
            {
                WindowState = FormWindowState.Maximized;
            }
        }
        else
        {
            Size = new Size(1280, 820);
        }

        _webView.Dock = DockStyle.Fill;
        _webView.DefaultBackgroundColor = Color.FromArgb(20, 19, 17);
        Controls.Add(_webView);

        _externalPlayers.PlaybackStopped += OnExternalPlaybackStopped;

        HandleCreated += (_, _) => EnableDarkTitleBar();
        Load += async (_, _) => await InitializeAsync();
        FormClosing += (_, _) =>
        {
            _shutdownCts.Cancel();
            PersistWindowBounds();
        };
    }

    private void ApplyWindowIcon()
    {
        try
        {
            var exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (exeIcon is not null)
            {
                _appIcon = exeIcon;
                Icon = exeIcon;
                return;
            }

            var fallbackPath = Path.Combine(AppContext.BaseDirectory, "Assets", "onair.ico");
            if (File.Exists(fallbackPath))
            {
                _appIcon = new Icon(fallbackPath);
                Icon = _appIcon;
            }
        }
        catch
        {
            // Non-fatal fallback to default form icon.
        }
    }

    private void EnableDarkTitleBar()
    {
        try
        {
            var dark = 1;
            DwmSetWindowAttribute(Handle, DwmwaUseImmersiveDarkMode, ref dark, sizeof(int));
        }
        catch
        {
            // Safe no-op on older Windows builds.
        }
    }

    private async Task InitializeAsync()
    {
        try
        {
            var wwwroot = ResolveWebRootDirectory();
            if (wwwroot is null)
            {
                MessageBox.Show(
                    this,
                    "Standalone web assets (wwwroot/standalone.html) were not found next to OnAir.exe.\nRun 'npm run build:standalone' in web/ first.",
                    "On Air",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
                return;
            }

            _staticServer = new LocalStaticServer(wwwroot);

            var userDataFolder = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "OnAir",
                "WebView2");

            var env = await CoreWebView2Environment.CreateAsync(userDataFolder: userDataFolder);
            await _webView.EnsureCoreWebView2Async(env);

            var core = _webView.CoreWebView2;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.AreDevToolsEnabled = true;

            core.ContainsFullScreenElementChanged += OnContainsFullScreenElementChanged;
            core.WebMessageReceived += OnWebMessageReceived;
            core.Navigate(new Uri(_staticServer.BaseUri, "standalone.html").ToString());
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                this,
                $"Unable to initialize WebView2 runtime.\n\n{ex.Message}\n\nPlease install Microsoft Edge WebView2 Runtime if missing.",
                "On Air Startup Error",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private void OnContainsFullScreenElementChanged(object? sender, object e)
    {
        if (IsDisposed || _webView.CoreWebView2 is null)
        {
            return;
        }

        var wantsFullscreen = _webView.CoreWebView2.ContainsFullScreenElement;
        var actual = ApplyFullscreen(wantsFullscreen);
        PostEvent("fullscreenChanged", new { fullscreen = actual });
    }

    private bool ApplyFullscreen(bool enter)
    {
        if (enter)
        {
            // Capture the active monitor bounds BEFORE mutating WindowState or FormBorderStyle.
            var screenBounds = Screen.FromControl(this).Bounds;
            var saved = _fullscreen.TryEnter(FormBorderStyle, WindowState, Bounds, RestoreBounds);
            if (saved is not null)
            {
                SuspendLayout();
                try
                {
                    WindowState = FormWindowState.Normal;
                    FormBorderStyle = FormBorderStyle.None;
                    Bounds = screenBounds;
                }
                finally
                {
                    ResumeLayout(performLayout: true);
                }
            }
        }
        else
        {
            var restore = _fullscreen.TryExit();
            if (restore is not null)
            {
                SuspendLayout();
                try
                {
                    FormBorderStyle = restore.BorderStyle;
                    WindowState = FormWindowState.Normal;
                    Bounds = restore.Bounds;
                    if (restore.WindowState == FormWindowState.Maximized)
                    {
                        WindowState = FormWindowState.Maximized;
                    }
                }
                finally
                {
                    ResumeLayout(performLayout: true);
                }
            }
        }

        return _fullscreen.IsFullscreen;
    }

    private static string? ResolveWebRootDirectory()
    {
        var baseDir = AppContext.BaseDirectory;
        var candidates = new[]
        {
            Path.Combine(baseDir, "wwwroot"),
            Path.GetFullPath(Path.Combine(baseDir, "..", "..", "..", "..", "..", "web", "dist-standalone")),
        };

        return candidates.FirstOrDefault(dir => File.Exists(Path.Combine(dir, "standalone.html")));
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        JsonNode? root;
        try
        {
            root = JsonNode.Parse(e.WebMessageAsJson);
        }
        catch
        {
            return;
        }

        if (root is null || root["type"]?.GetValue<string>() != "request")
        {
            return;
        }

        var requestId = root["requestId"]?.GetValue<string>() ?? string.Empty;
        var action = root["action"]?.GetValue<string>() ?? string.Empty;
        var payload = root["payload"];

        if (string.Equals(action, "downloadAndInstallUpdate", StringComparison.Ordinal))
        {
            _ = HandleDownloadAndInstallUpdateAsync(requestId, payload);
            return;
        }

        if (string.Equals(action, "discoverLocalServers", StringComparison.Ordinal))
        {
            _ = HandleDiscoverLocalServersAsync(requestId, payload);
            return;
        }

        try
        {
            object? result = action switch
            {
                "loadState" => _stateStore.LoadStateJson(),
                "saveState" => SaveStateAction(payload),
                "detectExternalPlayers" => _externalPlayers.DetectInstalledPlayers(),
                "browseForPlayerExecutable" => BrowseForExecutable(),
                "launchExternalPlayer" => LaunchExternalAction(payload),
                "setFullscreen" => SetFullscreenAction(payload),
                "getAppVersion" => new AppVersionDto(UpdateService.GetCurrentAppVersion()),
                "openExternalUrl" => OpenExternalUrlAction(payload),
                _ => throw new NotSupportedException($"Unknown bridge action: {action}")
            };

            PostResponse(requestId, ok: true, result: result);
        }
        catch (Exception ex)
        {
            PostResponse(requestId, ok: false, error: ex.Message);
        }
    }

    private object SetFullscreenAction(JsonNode? payload)
    {
        var requested = payload switch
        {
            JsonValue val when val.TryGetValue<bool>(out var b) => b,
            JsonObject obj when obj["fullscreen"] is JsonValue fv && fv.TryGetValue<bool>(out var fb) => fb,
            _ => !_fullscreen.IsFullscreen,
        };

        var actual = ApplyFullscreen(requested);
        return new { fullscreen = actual };
    }

    private object OpenExternalUrlAction(JsonNode? payload)
    {
        var url = payload switch
        {
            JsonValue val when val.TryGetValue<string>(out var s) => s,
            JsonObject obj => obj["url"]?.GetValue<string>(),
            _ => null,
        };

        _updateService.OpenExternalUrl(url);
        return true;
    }

    private async Task HandleDiscoverLocalServersAsync(string requestId, JsonNode? payload)
    {
        try
        {
            var timeoutMs = ServerDiscoveryService.DefaultTimeoutMs;
            if (payload is JsonObject obj && obj["timeoutMs"] is JsonValue tv && tv.TryGetValue<int>(out var customMs))
            {
                timeoutMs = customMs;
            }

            var servers = await _serverDiscovery
                .DiscoverLocalServersAsync(timeoutMs, _shutdownCts.Token)
                .ConfigureAwait(false);

            PostResponseOnUiThread(requestId, ok: true, result: servers);
        }
        catch (Exception ex)
        {
            PostResponseOnUiThread(requestId, ok: false, error: ex.Message);
        }
    }

    private async Task HandleDownloadAndInstallUpdateAsync(string requestId, JsonNode? payload)
    {
        try
        {
            if (payload is null)
            {
                PostResponseOnUiThread(requestId, ok: true, result: new UpdateDownloadResultDto(false, "Missing update payload."));
                return;
            }

            var req = payload.Deserialize<UpdateDownloadRequestDto>(BridgeJsonOptions);
            if (req is null)
            {
                PostResponseOnUiThread(requestId, ok: true, result: new UpdateDownloadResultDto(false, "Invalid update payload."));
                return;
            }

            var outcome = await _updateService.DownloadAndInstallAsync(
                req,
                progress => PostEvent("updateDownloadProgress", progress),
                _shutdownCts.Token).ConfigureAwait(false);

            PostResponseOnUiThread(requestId, ok: true, result: outcome.Result);

            if (outcome.ShouldCloseApp && outcome.Result.Started)
            {
                // Brief grace period so WebView2 delivers the bridge response before the window closes.
                await Task.Delay(350).ConfigureAwait(false);
                if (!IsDisposed)
                {
                    try
                    {
                        BeginInvoke(() =>
                        {
                            if (!IsDisposed)
                            {
                                Close();
                            }
                        });
                    }
                    catch
                    {
                        // Window already closing.
                    }
                }
            }
        }
        catch (Exception ex)
        {
            PostResponseOnUiThread(requestId, ok: false, error: ex.Message);
        }
    }

    private object? SaveStateAction(JsonNode? payload)
    {
        var json = payload?["json"]?.GetValue<string>() ?? string.Empty;
        _stateStore.SaveStateJson(json);
        return true;
    }

    private string? BrowseForExecutable()
    {
        using var ofd = new OpenFileDialog
        {
            Title = "Select External Video Player",
            Filter = "Executable files (*.exe)|*.exe|All files (*.*)|*.*",
            CheckFileExists = true,
        };
        return ofd.ShowDialog(this) == DialogResult.OK ? ofd.FileName : null;
    }

    private ExternalLaunchResultDto LaunchExternalAction(JsonNode? payload)
    {
        if (payload is null)
        {
            return new ExternalLaunchResultDto(false, "Missing launch payload.");
        }

        var dto = payload.Deserialize<ExternalLaunchRequestDto>(BridgeJsonOptions);
        if (dto is null)
        {
            return new ExternalLaunchResultDto(false, "Invalid launch payload.");
        }

        return _externalPlayers.Launch(dto);
    }

    private void OnExternalPlaybackStopped(ExternalPlaybackStoppedDto evt)
    {
        PostEvent("externalPlaybackStopped", evt);
    }

    private void PostEvent(string eventName, object payload)
    {
        if (IsDisposed || !IsHandleCreated)
        {
            return;
        }

        void Send()
        {
            if (IsDisposed || _webView.CoreWebView2 is null)
            {
                return;
            }

            var message = JsonSerializer.Serialize(new
            {
                type = "event",
                @event = eventName,
                payload,
            });
            _webView.CoreWebView2.PostWebMessageAsJson(message);
        }

        if (InvokeRequired)
        {
            try
            {
                BeginInvoke(Send);
            }
            catch
            {
                // Ignore shutdown races.
            }
        }
        else
        {
            Send();
        }
    }

    private void PostResponseOnUiThread(string requestId, bool ok, object? result = null, string? error = null)
    {
        if (IsDisposed || !IsHandleCreated)
        {
            return;
        }

        if (InvokeRequired)
        {
            try
            {
                BeginInvoke(() => PostResponse(requestId, ok, result, error));
            }
            catch
            {
                // Ignore shutdown races.
            }
        }
        else
        {
            PostResponse(requestId, ok, result, error);
        }
    }

    private void PostResponse(string requestId, bool ok, object? result = null, string? error = null)
    {
        if (IsDisposed || _webView.CoreWebView2 is null)
        {
            return;
        }

        var message = JsonSerializer.Serialize(new
        {
            type = "response",
            requestId,
            ok,
            result,
            error,
        });
        _webView.CoreWebView2.PostWebMessageAsJson(message);
    }

    private void PersistWindowBounds()
    {
        var persistable = _fullscreen.GetPersistableBounds(WindowState, Bounds, RestoreBounds);
        _stateStore.SaveWindowBounds(persistable);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _shutdownCts.Cancel();
            _shutdownCts.Dispose();
            _externalPlayers.PlaybackStopped -= OnExternalPlaybackStopped;
            _updateService.Dispose();
            _staticServer?.Dispose();
            _webView.Dispose();
            _appIcon?.Dispose();
        }

        base.Dispose(disposing);
    }
}
