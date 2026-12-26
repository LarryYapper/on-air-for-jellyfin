using System.Text.Json;
using Jellyfin.Plugin.OnAir.Api;
using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Services;
using Xunit;

namespace Jellyfin.Plugin.OnAir.Tests;

public class WebInjectionAndJsonTests
{
    [Fact]
    public void TransformIndexHtml_InjectsOnceAndIsIdempotent()
    {
        WebTransformationCallbacks.SetRootPath(null);
        const string html = "<html><head></head><body><div id=\"root\"></div></body></html>";
        var payload = new PatchRequestPayload { Contents = html };

        var first = WebTransformationCallbacks.TransformIndexHtml(payload);
        Assert.Contains("/OnAir/client.css?v=", first, StringComparison.Ordinal);
        Assert.Contains("/OnAir/client.js?v=", first, StringComparison.Ordinal);
        Assert.Contains("</head>", first, StringComparison.Ordinal);
        Assert.Contains("</body>", first, StringComparison.Ordinal);
        Assert.Equal(first, payload.Contents);

        // Second invocation must replace, never duplicate.
        var second = WebTransformationCallbacks.TransformIndexHtml(new PatchRequestPayload { Contents = first });
        Assert.Equal(first, second);

        // Subpath BaseUrl support (e.g. reverse proxy /jellyfin).
        var subpathed = WebTransformationCallbacks.InjectIntoHtml(html, "1.1.0.2", "/jellyfin");
        Assert.Contains("/jellyfin/OnAir/client.css?v=1.1.0.2", subpathed, StringComparison.Ordinal);
        Assert.Contains("/jellyfin/OnAir/client.js?v=1.1.0.2", subpathed, StringComparison.Ordinal);

        var cleaned = WebTransformationCallbacks.RemoveFromHtml(second);
        Assert.Equal(html, cleaned);
    }

    [Fact]
    public void StatusDto_SerializesInCamelCaseForDashboardAndWebClient()
    {
        var dto = new PluginStatusResponseDto
        {
            Version = "1.0.1.2",
            TmdbConfigured = true,
            FileTransformationDetected = true,
            FileTransformationRegistered = true,
            FileTransformationDetail = null,
            DirectIndexHtmlPatched = false
        };

        var json = JsonSerializer.Serialize(dto, OnAirController.CamelCaseJsonOptions);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.Equal("1.0.1.2", root.GetProperty("version").GetString());
        Assert.True(root.GetProperty("tmdbConfigured").GetBoolean());
        Assert.True(root.GetProperty("fileTransformationDetected").GetBoolean());
        Assert.True(root.GetProperty("fileTransformationRegistered").GetBoolean());
        Assert.False(root.GetProperty("directIndexHtmlPatched").GetBoolean());
        Assert.False(root.TryGetProperty("Version", out _));
    }

    [Fact]
    public void ScheduleMovieRequest_DeserializesCamelCasePayload()
    {
        var movieId = Guid.NewGuid();
        var raw = $$"""{"movieId":"{{movieId}}","date":"2026-12-31","pauseEveningTvOverride":true}""";

        var parsed = JsonSerializer.Deserialize<ScheduleMovieRequestDto>(raw, OnAirController.CamelCaseJsonOptions);

        Assert.NotNull(parsed);
        Assert.Equal(movieId, parsed!.MovieId);
        Assert.Equal("2026-12-31", parsed.Date);
        Assert.True(parsed.PauseEveningTvOverride);
    }
}
