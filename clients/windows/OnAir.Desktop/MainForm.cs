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

    [DllImport("dwmapi.dll", PreserveSig = true)]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    private readonly AppStateStore _stateStore = new();
    private readonly ExternalPlayerService _externalPlayers = new();
    private readonly WebView2 _webView = new();
    private LocalStaticServer? _staticServer;

    public MainForm()
    {
        Text = "On Air — Watch Planner";
        BackColor = Color.FromArgb(20, 19, 17);
        ForeColor = Color.FromArgb(244, 240, 230);
        MinimumSize = new Size(920, 620);
        StartPosition = FormStartPosition.CenterScreen;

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
        FormClosing += (_, _) => PersistWindowBounds();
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

        try
        {
            object? result = action switch
            {
                "loadState" => _stateStore.LoadStateJson(),
                "saveState" => SaveStateAction(payload),
                "detectExternalPlayers" => _externalPlayers.DetectInstalledPlayers(),
                "browseForPlayerExecutable" => BrowseForExecutable(),
                "launchExternalPlayer" => LaunchExternalAction(payload),
                _ => throw new NotSupportedException($"Unknown bridge action: {action}")
            };

            PostResponse(requestId, ok: true, result: result);
        }
        catch (Exception ex)
        {
            PostResponse(requestId, ok: false, error: ex.Message);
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

        var dto = payload.Deserialize<ExternalLaunchRequestDto>();
        if (dto is null)
        {
            return new ExternalLaunchResultDto(false, "Invalid launch payload.");
        }

        return _externalPlayers.Launch(dto);
    }

    private void OnExternalPlaybackStopped(ExternalPlaybackStoppedDto evt)
    {
        if (IsDisposed || _webView.CoreWebView2 is null)
        {
            return;
        }

        BeginInvoke(() =>
        {
            if (IsDisposed || _webView.CoreWebView2 is null)
            {
                return;
            }

            var message = JsonSerializer.Serialize(new
            {
                type = "event",
                @event = "externalPlaybackStopped",
                payload = evt,
            });
            _webView.CoreWebView2.PostWebMessageAsJson(message);
        });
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
        var bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        _stateStore.SaveWindowBounds(new WindowBoundsState(
            bounds.X,
            bounds.Y,
            bounds.Width,
            bounds.Height,
            WindowState == FormWindowState.Maximized));
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _externalPlayers.PlaybackStopped -= OnExternalPlaybackStopped;
            _staticServer?.Dispose();
            _webView.Dispose();
        }

        base.Dispose(disposing);
    }
}
