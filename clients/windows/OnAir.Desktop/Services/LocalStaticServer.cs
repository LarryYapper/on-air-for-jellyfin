using System.Net;
using System.Net.Sockets;

namespace OnAir.Desktop.Services;

/// <summary>
/// Tiny loopback-only static HTTP server serving wwwroot/ on http://127.0.0.1:&lt;port&gt;/
/// so WebView2 avoids HTTPS->HTTP mixed-content blocks when talking to Local LAN or Tailscale Jellyfin servers.
/// </summary>
public sealed class LocalStaticServer : IDisposable
{
    private static readonly Dictionary<string, string> MimeTypes = new(StringComparer.OrdinalIgnoreCase)
    {
        [".html"] = "text/html; charset=utf-8",
        [".js"] = "application/javascript; charset=utf-8",
        [".mjs"] = "application/javascript; charset=utf-8",
        [".css"] = "text/css; charset=utf-8",
        [".json"] = "application/json; charset=utf-8",
        [".svg"] = "image/svg+xml",
        [".png"] = "image/png",
        [".jpg"] = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".webp"] = "image/webp",
        [".ico"] = "image/x-icon",
        [".woff2"] = "font/woff2",
        [".woff"] = "font/woff",
    };

    private readonly string _rootDir;
    private readonly HttpListener _listener;
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _loopTask;

    public Uri BaseUri { get; }

    public LocalStaticServer(string rootDir)
    {
        _rootDir = Path.GetFullPath(rootDir);
        var port = FindFreeLoopbackPort();
        BaseUri = new Uri($"http://127.0.0.1:{port}/");

        _listener = new HttpListener();
        _listener.Prefixes.Add(BaseUri.ToString());
        _listener.Start();
        _loopTask = Task.Run(() => ServeLoopAsync(_cts.Token));
    }

    private static int FindFreeLoopbackPort()
    {
        using var tcp = new TcpListener(IPAddress.Loopback, 0);
        tcp.Start();
        return ((IPEndPoint)tcp.LocalEndpoint).Port;
    }

    private async Task ServeLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested && _listener.IsListening)
        {
            HttpListenerContext ctx;
            try
            {
                ctx = await _listener.GetContextAsync().ConfigureAwait(false);
            }
            catch (HttpListenerException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }

            _ = Task.Run(() => HandleRequestAsync(ctx), ct);
        }
    }

    private async Task HandleRequestAsync(HttpListenerContext ctx)
    {
        try
        {
            var reqPath = Uri.UnescapeDataString(ctx.Request.Url?.AbsolutePath ?? "/");
            if (string.IsNullOrEmpty(reqPath) || reqPath == "/")
            {
                reqPath = "/standalone.html";
            }

            var relative = reqPath.TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
            var fullPath = Path.GetFullPath(Path.Combine(_rootDir, relative));

            // Strict directory-traversal guard.
            if (!fullPath.StartsWith(_rootDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
            {
                ctx.Response.StatusCode = 404;
                ctx.Response.Close();
                return;
            }

            var ext = Path.GetExtension(fullPath);
            ctx.Response.ContentType = MimeTypes.TryGetValue(ext, out var mime) ? mime : "application/octet-stream";
            ctx.Response.Headers["Cache-Control"] = ext.Equals(".html", StringComparison.OrdinalIgnoreCase)
                ? "no-store"
                : "public, max-age=3600";

            var bytes = await File.ReadAllBytesAsync(fullPath).ConfigureAwait(false);
            ctx.Response.ContentLength64 = bytes.Length;
            await ctx.Response.OutputStream.WriteAsync(bytes).ConfigureAwait(false);
            ctx.Response.Close();
        }
        catch
        {
            try
            {
                ctx.Response.StatusCode = 500;
                ctx.Response.Close();
            }
            catch
            {
                // Ignore closed sockets.
            }
        }
    }

    public void Dispose()
    {
        _cts.Cancel();
        try
        {
            _listener.Stop();
            _listener.Close();
        }
        catch
        {
            // Ignore shutdown races.
        }

        _cts.Dispose();
    }
}
