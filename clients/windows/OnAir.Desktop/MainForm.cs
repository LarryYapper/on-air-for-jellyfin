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
    private const int WmSetIcon = 0x0080;
    private const int IconSmall = 0;
    private const int IconBig = 1;
    private const int WmNcHitTest = 0x0084;
    private const int WmNcLButtonDown = 0x00A1;
    private const int WmSizing = 0x0214;

    private const int HtCaption = 2;
    private const int HtLeft = 10;
    private const int HtRight = 11;
    private const int HtTop = 12;
    private const int HtTopLeft = 13;
    private const int HtTopRight = 14;
    private const int HtBottom = 15;
    private const int HtBottomLeft = 16;
    private const int HtBottomRight = 17;

    // Exposed outer border on MainForm during borderless PiP so WebView2's child HWND
    // doesn't intercept mouse hover/drag on resize edges & corners.
    private const int PipResizeBorderPx = 5;
    private const int PipResizeGripPx = 10;

    private static readonly JsonSerializerOptions BridgeJsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
    };

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();

    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);

    private readonly AppStateStore _stateStore = new();
    private readonly ExternalPlayerService _externalPlayers = new();
    private readonly UpdateService _updateService = new();
    private readonly ServerDiscoveryService _serverDiscovery = new();
    private readonly SingleInstanceService _singleInstance = new();
    private readonly FullscreenStateHelper _fullscreen = new();
    private readonly PipStateHelper _pip = new();
    private readonly WebView2 _webView = new();
    private readonly CancellationTokenSource _shutdownCts = new();
    private LocalStaticServer? _staticServer;
    private Icon? _appIconBig;
    private Icon? _appIconSmall;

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
        _singleInstance.ActivationRequested += OnActivationRequested;
        _singleInstance.StartListening();

        HandleCreated += (_, _) => EnableDarkTitleBar();
        Load += async (_, _) => await InitializeAsync();
        FormClosing += (_, _) =>
        {
            _shutdownCts.Cancel();
            PersistWindowBounds();
        };
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);

        if (_pip.IsPipActive && Width > 2 && Height > 2)
        {
            using var pen = new Pen(Color.FromArgb(64, 59, 54), 1f);
            e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
        }
    }

    protected override void WndProc(ref Message m)
    {
        if (_pip.IsPipActive)
        {
            if (m.Msg == WmNcHitTest)
            {
                var hit = HitTestPipResizeBorder(m.LParam);
                if (hit != 0)
                {
                    m.Result = (IntPtr)hit;
                    return;
                }
            }
            else if (m.Msg == WmSizing && m.LParam != IntPtr.Zero)
            {
                var rect = Marshal.PtrToStructure<NativeRect>(m.LParam);
                var chrome = PipResizeBorderPx * 2;
                PipStateHelper.AdjustRectToAspectRatio(
                    ref rect,
                    m.WParam.ToInt32(),
                    _pip.AspectRatio,
                    MinimumSize.Width,
                    MinimumSize.Height,
                    chromeWidth: chrome,
                    chromeHeight: chrome);
                Marshal.StructureToPtr(rect, m.LParam, fDeleteOld: false);
                m.Result = (IntPtr)1;
                return;
            }
        }

        base.WndProc(ref m);
    }

    private int HitTestPipResizeBorder(IntPtr lParam)
    {
        var raw = lParam.ToInt64();
        var screenX = unchecked((short)(raw & 0xFFFF));
        var screenY = unchecked((short)((raw >> 16) & 0xFFFF));
        var pt = PointToClient(new Point(screenX, screenY));

        var onLeft = pt.X <= PipResizeGripPx;
        var onRight = pt.X >= ClientSize.Width - PipResizeGripPx;
        var onTop = pt.Y <= PipResizeGripPx;
        var onBottom = pt.Y >= ClientSize.Height - PipResizeGripPx;

        if (onTop && onLeft) return HtTopLeft;
        if (onTop && onRight) return HtTopRight;
        if (onBottom && onLeft) return HtBottomLeft;
        if (onBottom && onRight) return HtBottomRight;
        if (onLeft) return HtLeft;
        if (onRight) return HtRight;
        if (onTop) return HtTop;
        if (onBottom) return HtBottom;
        return 0;
    }

    private void OnActivationRequested()
    {
        if (IsDisposed || !IsHandleCreated)
        {
            return;
        }

        try
        {
            BeginInvoke(() =>
            {
                if (IsDisposed)
                {
                    return;
                }

                if (!Visible)
                {
                    Show();
                }

                if (WindowState == FormWindowState.Minimized)
                {
                    WindowState = FormWindowState.Normal;
                }

                if (!_pip.IsPipActive)
                {
                    var prevTopMost = TopMost;
                    TopMost = true;
                    TopMost = prevTopMost;
                }

                BringToFront();
                Activate();
                Focus();
            });
        }
        catch
        {
            // Ignore shutdown races.
        }
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        ApplyTaskbarIcons();
    }

    private void ApplyWindowIcon()
    {
        try
        {
            var icoPath = Path.Combine(AppContext.BaseDirectory, "Assets", "onair.ico");
            if (File.Exists(icoPath))
            {
                // Load explicit HiDPI-ready sizes instead of Icon.ExtractAssociatedIcon (which returns a single
                // 32x32 bitmap that Windows 11 renders shifted top-left on 125%/150%/200% DPI taskbars).
                _appIconBig = new Icon(icoPath, new Size(128, 128));
                _appIconSmall = new Icon(icoPath, new Size(32, 32));
                Icon = _appIconBig;
                ApplyTaskbarIcons();
                return;
            }

            var exeIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            if (exeIcon is not null)
            {
                _appIconBig = exeIcon;
                Icon = exeIcon;
                ApplyTaskbarIcons();
            }
        }
        catch
        {
            // Non-fatal fallback to default form icon.
        }
    }

    private void ApplyTaskbarIcons()
    {
        if (!IsHandleCreated)
        {
            return;
        }

        try
        {
            if (_appIconBig is not null)
            {
                SendMessage(Handle, WmSetIcon, (IntPtr)IconBig, _appIconBig.Handle);
            }

            if (_appIconSmall is not null)
            {
                SendMessage(Handle, WmSetIcon, (IntPtr)IconSmall, _appIconSmall.Handle);
            }
        }
        catch
        {
            // Non-fatal.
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
            if (_pip.IsPipActive)
            {
                ApplyPictureInPicture(enabled: false, aspectRatio: null);
            }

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

    private PipStateDto ApplyPictureInPicture(bool enabled, double? aspectRatio)
    {
        var wasPip = _pip.IsPipActive;
        var chrome = PipResizeBorderPx * 2;

        if (enabled)
        {
            if (_fullscreen.IsFullscreen)
            {
                ApplyFullscreen(false);
                PostEvent("fullscreenChanged", new { fullscreen = false });
            }

            var workingArea = Screen.FromControl(this).WorkingArea;
            var clampedRatio = PipStateHelper.ClampAspectRatio(aspectRatio);
            var minSize = PipStateHelper.ComputeMinimumPipSize(clampedRatio, chrome, chrome);
            var entered = _pip.TryEnter(
                FormBorderStyle,
                WindowState,
                Bounds,
                RestoreBounds,
                MinimumSize,
                TopMost,
                clampedRatio);

            SuspendLayout();
            try
            {
                if (entered is not null)
                {
                    WindowState = FormWindowState.Normal;
                    FormBorderStyle = FormBorderStyle.None;
                    Padding = new Padding(PipResizeBorderPx);
                    MinimumSize = minSize;
                    TopMost = true;
                    var savedPip = _stateStore.LoadPipBounds();
                    var allAreas = Screen.AllScreens.Select(s => s.WorkingArea);
                    Bounds = PipStateHelper.ComputeRestoredPipBounds(
                        savedPip,
                        workingArea,
                        allAreas,
                        clampedRatio,
                        chrome,
                        chrome);
                }
                else
                {
                    // Already in PiP — live-update aspect ratio keeping current right/bottom anchor.
                    MinimumSize = minSize;
                    var rect = new NativeRect(Bounds.Left, Bounds.Top, Bounds.Right, Bounds.Bottom);
                    PipStateHelper.AdjustRectToAspectRatio(
                        ref rect,
                        PipStateHelper.WmszTopLeft,
                        clampedRatio,
                        minSize.Width,
                        minSize.Height,
                        chromeWidth: chrome,
                        chromeHeight: chrome);
                    Bounds = Rectangle.FromLTRB(rect.Left, rect.Top, rect.Right, rect.Bottom);
                }
            }
            finally
            {
                ResumeLayout(performLayout: true);
                Invalidate();
            }
        }
        else
        {
            if (_pip.IsPipActive && Width > 0 && Height > 0)
            {
                _stateStore.SavePipBounds(new WindowBoundsState(Bounds.X, Bounds.Y, Bounds.Width, Bounds.Height, false));
            }
            var restore = _pip.TryExit();
            if (restore is not null)
            {
                SuspendLayout();
                try
                {
                    TopMost = restore.TopMost;
                    Padding = Padding.Empty;
                    FormBorderStyle = restore.BorderStyle;
                    MinimumSize = restore.MinimumSize;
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
                    Invalidate();
                }
            }
        }

        if (wasPip != _pip.IsPipActive)
        {
            PostEvent("pipChanged", new { enabled = _pip.IsPipActive });
        }

        return new PipStateDto(_pip.IsPipActive, _pip.AspectRatio);
    }

    private void StartNativeWindowDrag()
    {
        if (IsDisposed || !IsHandleCreated)
        {
            return;
        }

        try
        {
            ReleaseCapture();
            SendMessage(Handle, WmNcLButtonDown, (IntPtr)HtCaption, IntPtr.Zero);
        }
        catch
        {
            // Safe no-op if capture cannot be acquired.
        }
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

        if (string.Equals(action, "startWindowDrag", StringComparison.Ordinal))
        {
            // Post response BEFORE entering Win32's modal drag loop so WebView2 resolves immediately.
            PostResponse(requestId, ok: true, result: true);
            BeginInvoke(StartNativeWindowDrag);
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
                "setPictureInPicture" => SetPictureInPictureAction(payload),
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

    private PipStateDto SetPictureInPictureAction(JsonNode? payload)
    {
        var enabled = payload switch
        {
            JsonValue val when val.TryGetValue<bool>(out var b) => b,
            JsonObject obj when obj["enabled"] is JsonValue ev && ev.TryGetValue<bool>(out var eb) => eb,
            _ => !_pip.IsPipActive,
        };

        double? aspectRatio = null;
        if (payload is JsonObject pObj && pObj["aspectRatio"] is JsonValue av && av.TryGetValue<double>(out var ar))
        {
            aspectRatio = ar;
        }

        return ApplyPictureInPicture(enabled, aspectRatio);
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
        if (_pip.IsPipActive && Width > 0 && Height > 0)
        {
            _stateStore.SavePipBounds(new WindowBoundsState(Bounds.X, Bounds.Y, Bounds.Width, Bounds.Height, false));
        }
        var persistable = _pip.GetPersistableBounds()
            ?? _fullscreen.GetPersistableBounds(WindowState, Bounds, RestoreBounds);
        _stateStore.SaveWindowBounds(persistable);
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _shutdownCts.Cancel();
            _shutdownCts.Dispose();
            _singleInstance.ActivationRequested -= OnActivationRequested;
            _singleInstance.Dispose();
            _externalPlayers.PlaybackStopped -= OnExternalPlaybackStopped;
            _updateService.Dispose();
            _staticServer?.Dispose();
            _webView.Dispose();
            _appIconBig?.Dispose();
            _appIconSmall?.Dispose();
        }

        base.Dispose(disposing);
    }
}
