using System.Reflection;
using System.Text.Json;
using Jellyfin.Plugin.OnAir.Api;
using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Services;
using Microsoft.AspNetCore.Mvc;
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

    [Fact]
    public void OnboardingApplyRequest_DeserializesMultiSlotPerWeekdayAndPreferences()
    {
        var seriesId = Guid.NewGuid();
        var movieId = Guid.NewGuid();
        var raw = $$"""
        {
          "preferences": {
            "slotBudgets": { "morning": 45, "afternoon": 60, "evening": 90 },
            "dailyBudgets": { "defaultMinutes": 60, "perDayOverrides": { "6": 180, "7": 180 } },
            "timeWindows": { "morningStartHour": 8, "afternoonStartHour": 14, "eveningStartHour": 20 },
            "titleDisplay": "localized",
            "hideHiatus": false,
            "homePosition": "afterMyMedia",
            "hideHomeWhenBothDaysEmpty": false,
            "movieEveningBehavior": "pauseEveningTv",
            "defaultAirOffsetDays": 1,
            "setupCompleted": true,
            "setupDismissed": false
          },
          "shows": [
            {
              "seriesId": "{{seriesId}}",
              "action": "library",
              "weekdays": [2, 6],
              "weekdayTimeSlots": {
                "2": ["evening"],
                "6": ["morning", "evening"]
              },
              "preferredTimeOfDay": "evening",
              "airOffsetDays": 0
            }
          ],
          "watchlistMovieIds": ["{{movieId}}"],
          "markSetupCompleted": true
        }
        """;

        var parsed = JsonSerializer.Deserialize<OnboardingApplyRequestDto>(raw, OnAirController.CamelCaseJsonOptions);

        Assert.NotNull(parsed);
        Assert.NotNull(parsed!.Preferences);
        Assert.Equal(180, parsed.Preferences!.DailyBudgets.PerDayOverrides[6]);
        Assert.Equal(1, parsed.Preferences.DefaultAirOffsetDays);
        Assert.Single(parsed.Shows);
        Assert.Equal([DayPart.Morning, DayPart.Evening], parsed.Shows[0].WeekdayTimeSlots[6]);
        Assert.Equal([DayPart.Evening], parsed.Shows[0].WeekdayTimeSlots[2]);
        Assert.Equal([movieId], parsed.WatchlistMovieIds);
        Assert.Null(parsed.SkippedSeriesIds);
    }

    [Fact]
    public void OnboardingApplyRequest_DeserializesOptionalSkippedSeriesIds()
    {
        var skippedA = Guid.NewGuid();
        var skippedB = Guid.NewGuid();
        var raw = $$"""
        {
          "shows": [],
          "skippedSeriesIds": ["{{skippedA}}", "{{skippedB}}"],
          "watchlistMovieIds": [],
          "markSetupCompleted": true
        }
        """;

        var parsed = JsonSerializer.Deserialize<OnboardingApplyRequestDto>(raw, OnAirController.CamelCaseJsonOptions);

        Assert.NotNull(parsed);
        Assert.NotNull(parsed!.SkippedSeriesIds);
        Assert.Equal([skippedA, skippedB], parsed.SkippedSeriesIds);
    }

    [Fact]
    public void DayPlanResponse_SerializesReadyWaitingShowsInCamelCase()
    {
        var seriesId = Guid.NewGuid();
        var dto = new DayPlanResponseDto
        {
            WaitingNewSeasonCount = 1,
            ReadyWaitingShows =
            [
                new WaitingShowViewDto
                {
                    SeriesId = seriesId,
                    Title = "Severance",
                    Name = "Severance",
                    ImageTag = "tag123",
                    Mode = ShowMode.Airing,
                    Status = ShowStatus.Waiting,
                    HasNewSeasonAvailable = true,
                    NewEpisodeCode = "S03E01",
                    WaitingReason = "Finished Season 2"
                }
            ]
        };

        var json = JsonSerializer.Serialize(dto, OnAirController.CamelCaseJsonOptions);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.Equal(1, root.GetProperty("waitingNewSeasonCount").GetInt32());
        var ready = root.GetProperty("readyWaitingShows");
        Assert.Equal(1, ready.GetArrayLength());

        var item = ready[0];
        Assert.Equal(seriesId.ToString(), item.GetProperty("seriesId").GetString());
        Assert.Equal("Severance", item.GetProperty("title").GetString());
        Assert.Equal("tag123", item.GetProperty("imageTag").GetString());
        Assert.True(item.GetProperty("hasNewSeasonAvailable").GetBoolean());
        Assert.Equal("S03E01", item.GetProperty("newEpisodeCode").GetString());
        Assert.Equal("Finished Season 2", item.GetProperty("waitingReason").GetString());
    }

    [Fact]
    public void OnAirController_ExposesDismissUnassignedStatusAndMovieEndpoints()
    {
        var controllerType = typeof(OnAirController);

        var dismissRoutes = controllerType.GetMethod(nameof(OnAirController.DismissUnassignedShow))!
            .GetCustomAttributes<HttpPostAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Shows/{seriesId:guid}/DismissUnassigned", dismissRoutes);

        var restoreRoutes = controllerType.GetMethod(nameof(OnAirController.RestoreUnassignedShow))!
            .GetCustomAttributes<HttpDeleteAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Shows/{seriesId:guid}/DismissUnassigned", restoreRoutes);

        var statusPatch = controllerType.GetMethod(nameof(OnAirController.UpdateShowStatus))!
            .GetCustomAttributes<HttpPatchAttribute>().Select(a => a.Template).ToList();
        var statusPost = controllerType.GetMethod(nameof(OnAirController.UpdateShowStatus))!
            .GetCustomAttributes<HttpPostAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Shows/{seriesId:guid}/Status", statusPatch);
        Assert.Contains("Shows/{seriesId:guid}/Status", statusPost);

        var movieSearchRoutes = controllerType.GetMethod(nameof(OnAirController.SearchMovies))!
            .GetCustomAttributes<HttpGetAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Library/Movies", movieSearchRoutes);
        Assert.Contains("Movies/Library", movieSearchRoutes);

        var moviesPlanRoutes = controllerType.GetMethod(nameof(OnAirController.GetMoviesPlan))!
            .GetCustomAttributes<HttpGetAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Movies", moviesPlanRoutes);

        var addWatchlist = controllerType.GetMethod(nameof(OnAirController.AddToWatchlist))!
            .GetCustomAttributes<HttpPutAttribute>().Select(a => a.Template).ToList();
        var removeWatchlist = controllerType.GetMethod(nameof(OnAirController.RemoveFromWatchlist))!
            .GetCustomAttributes<HttpDeleteAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Movies/Watchlist/{movieId:guid}", addWatchlist);
        Assert.Contains("Movies/Watchlist/{movieId:guid}", removeWatchlist);

        var scheduleMovie = controllerType.GetMethod(nameof(OnAirController.ScheduleMovie))!
            .GetCustomAttributes<HttpPutAttribute>().Select(a => a.Template).ToList();
        var unscheduleById = controllerType.GetMethod(nameof(OnAirController.UnscheduleMovie))!
            .GetCustomAttributes<HttpDeleteAttribute>().Select(a => a.Template).ToList();
        var unscheduleByQuery = controllerType.GetMethod(nameof(OnAirController.UnscheduleMovieByQueryOrBody))!
            .GetCustomAttributes<HttpDeleteAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Movies/Schedule", scheduleMovie);
        Assert.Contains("Movies/Schedule/{movieId:guid}", unscheduleById);
        Assert.Contains("Movies/Schedule", unscheduleByQuery);

        var setMoviePlayed = controllerType.GetMethod(nameof(OnAirController.SetMoviePlayed))!
            .GetCustomAttributes<HttpPostAttribute>().Select(a => a.Template).ToList();
        Assert.Contains("Movies/{movieId:guid}/Played", setMoviePlayed);
    }

    [Fact]
    public void SetMoviePlayedRequest_DeserializesCamelCasePayload()
    {
        var parsedTrue = JsonSerializer.Deserialize<SetMoviePlayedRequestDto>("""{"played":true}""", OnAirController.CamelCaseJsonOptions);
        var parsedFalse = JsonSerializer.Deserialize<SetMoviePlayedRequestDto>("""{"played":false}""", OnAirController.CamelCaseJsonOptions);

        Assert.NotNull(parsedTrue);
        Assert.True(parsedTrue!.Played);
        Assert.NotNull(parsedFalse);
        Assert.False(parsedFalse!.Played);
    }
}
