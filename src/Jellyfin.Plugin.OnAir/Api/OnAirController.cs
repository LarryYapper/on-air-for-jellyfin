using System.Globalization;
using System.Security.Claims;
using System.Text.Json;
using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.OnAir.Api;

/// <summary>
/// Authenticated per-user REST API for On Air Watch Planner.
/// Strictly derives the Jellyfin UserId from the authenticated request principal
/// and explicitly serializes responses in camelCase without mutating Jellyfin's global PascalCase MVC options.
/// </summary>
[ApiController]
[Authorize]
[Route("OnAir")]
[Produces("application/json")]
public sealed class OnAirController : ControllerBase
{
    public static readonly JsonSerializerOptions CamelCaseJsonOptions = new(JsonSerializerDefaults.Web)
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private readonly OnAirService _service;
    private readonly WebInjectionService _injectionService;
    private readonly TmdbMetadataService _tmdbService;
    private readonly ILogger<OnAirController> _logger;

    public OnAirController(
        OnAirService service,
        WebInjectionService injectionService,
        TmdbMetadataService tmdbService,
        ILogger<OnAirController> logger)
    {
        _service = service;
        _injectionService = injectionService;
        _tmdbService = tmdbService;
        _logger = logger;
    }

    [HttpGet("Status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult GetStatus()
    {
        _injectionService.EnsureFileTransformationSynced();

        return CamelOk(new PluginStatusResponseDto
        {
            Version = typeof(Plugin).Assembly.GetName().Version?.ToString() ?? "1.0.0.0",
            TmdbConfigured = _tmdbService.IsConfigured,
            FileTransformationDetected = _injectionService.FileTransformationDetected,
            FileTransformationRegistered = _injectionService.FileTransformationRegistered,
            FileTransformationDetail = _injectionService.FileTransformationDetail,
            DirectIndexHtmlPatched = _injectionService.DirectIndexHtmlPatched
        });
    }

    [HttpGet("Plan/Day")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> GetDayPlan(
        [FromQuery] string? localDate,
        [FromQuery] int? localHour,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var tz = Math.Clamp(tzOffsetMinutes ?? 0, -720, 840);
        var today = ParseLocalDateOrDefault(localDate, tz);
        var hour = localHour.HasValue
            ? ((localHour.Value % 24) + 24) % 24
            : DateTime.UtcNow.AddMinutes(tz).Hour;

        var result = await _service.GetDayPlanAsync(
            user,
            today,
            hour,
            tz,
            IsCurrentUserAdmin(),
            cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpGet("Onboarding/Candidates")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> GetOnboardingCandidates(
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.GetOnboardingDiscoveryAsync(
            user,
            IsCurrentUserAdmin(),
            today,
            cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPost("Onboarding/Complete")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> CompleteOnboarding(
        [FromQuery] string? localDate,
        [FromQuery] int? localHour,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var request = await ReadJsonBodyAsync<OnboardingApplyRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid onboarding JSON body." });
        }

        var tz = Math.Clamp(tzOffsetMinutes ?? 0, -720, 840);
        var today = ParseLocalDateOrDefault(localDate, tz);
        var hour = localHour.HasValue
            ? ((localHour.Value % 24) + 24) % 24
            : DateTime.UtcNow.AddMinutes(tz).Hour;

        try
        {
            var result = await _service.CompleteOnboardingAsync(
                user,
                IsCurrentUserAdmin(),
                request,
                today,
                hour,
                tz,
                cancellationToken).ConfigureAwait(false);
            return CamelOk(result);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogError(ex, "On Air: CompleteOnboarding failed for user {UserId}.", user.Id);
            return StatusCode(StatusCodes.Status500InternalServerError, new { error = ex.Message });
        }
    }

    [HttpPost("Onboarding/Dismiss")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> DismissOnboarding(CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        await _service.DismissOnboardingAsync(user, cancellationToken).ConfigureAwait(false);
        return CamelOk(new { dismissed = true });
    }

    [HttpPost("Plan/Reset")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> ResetPlan(
        [FromQuery] string? localDate,
        [FromQuery] int? localHour,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var tz = Math.Clamp(tzOffsetMinutes ?? 0, -720, 840);
        var today = ParseLocalDateOrDefault(localDate, tz);
        var hour = localHour.HasValue
            ? ((localHour.Value % 24) + 24) % 24
            : DateTime.UtcNow.AddMinutes(tz).Hour;

        var result = await _service.ResetUserPlanAsync(
            user,
            IsCurrentUserAdmin(),
            today,
            hour,
            tz,
            cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPost("Admin/Tmdb")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> TestAndSaveTmdbKey(CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out _))
        {
            return Unauthorized();
        }

        if (!IsCurrentUserAdmin())
        {
            return Forbid();
        }

        var request = await ReadJsonBodyAsync<AdminTmdbRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid JSON request body." });
        }

        var result = await _service.TestAndSaveTmdbKeyAsync(request.ApiKey, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpGet("Plan/Week")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> GetWeekPlan(
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.GetWeekPlanAsync(user, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPut("Shows/{seriesId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> UpsertShow(
        [FromRoute] Guid seriesId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var request = await ReadJsonBodyAsync<UpsertShowRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid JSON request body." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UpsertShowAsync(user, seriesId, request, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPatch("Shows/{seriesId:guid}/Status")]
    [HttpPost("Shows/{seriesId:guid}/Status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> UpdateShowStatus(
        [FromRoute] Guid seriesId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var request = await ReadJsonBodyAsync<UpdateShowStatusRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid JSON request body." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UpdateShowStatusAsync(user, seriesId, request.Status, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPost("Waiting/{seriesId:guid}/DismissAlert")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> DismissWaitingAlert(
        [FromRoute] Guid seriesId,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var request = await ReadJsonBodyAsync<DismissWaitingAlertRequestDto>(cancellationToken).ConfigureAwait(false);
        await _service.DismissWaitingAlertAsync(user, seriesId, request?.EpisodeCode, cancellationToken).ConfigureAwait(false);
        return CamelOk(new { dismissed = true, seriesId, episodeCode = request?.EpisodeCode });
    }

    [HttpPost("Shows/{seriesId:guid}/DismissUnassigned")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> DismissUnassignedShow(
        [FromRoute] Guid seriesId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.DismissUnassignedShowAsync(user, seriesId, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpDelete("Shows/{seriesId:guid}/DismissUnassigned")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> RestoreUnassignedShow(
        [FromRoute] Guid seriesId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.RestoreUnassignedShowAsync(user, seriesId, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpDelete("Shows/{seriesId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> DeleteShow(
        [FromRoute] Guid seriesId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.DeleteShowAsync(user, seriesId, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpGet("Library/Views")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> GetLibraryViews(CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var views = await _service.GetLibraryViewsAsync(user, cancellationToken).ConfigureAwait(false);
        return CamelOk(views);
    }

    [HttpPut("Library/ExcludedViews")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> UpdateExcludedBrowseLibraries(CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var request = await ReadJsonBodyAsync<UpdateExcludedLibrariesRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid JSON request body." });
        }

        var views = await _service.UpdateExcludedBrowseLibrariesAsync(
            user,
            request.ExcludedLibraryIds ?? new List<Guid>(),
            cancellationToken).ConfigureAwait(false);
        return CamelOk(views);
    }

    [HttpGet("Library/Shows")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> SearchShows(
        [FromQuery] string? query,
        [FromQuery] int limit = 30,
        [FromQuery] bool unwatchedOnly = false,
        [FromQuery] string? sortBy = null,
        [FromQuery] int skip = 0,
        [FromQuery] bool excludeTracked = false,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var results = await _service.SearchShowsAsync(
            user,
            query,
            limit,
            unwatchedOnly,
            sortBy,
            skip,
            excludeTracked,
            cancellationToken).ConfigureAwait(false);
        return CamelOk(results);
    }

    [HttpGet("Library/Movies")]
    [HttpGet("Movies/Library")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> SearchMovies(
        [FromQuery] string? query,
        [FromQuery] int limit = 30,
        [FromQuery] bool unwatchedOnly = false,
        [FromQuery] string? sortBy = null,
        [FromQuery] int skip = 0,
        [FromQuery] bool? excludePlanned = null,
        [FromQuery] string? localDate = null,
        [FromQuery] int? tzOffsetMinutes = null,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var effectiveExcludePlanned = ResolveExcludePlanned(query, unwatchedOnly, excludePlanned);
        var results = await _service.SearchMoviesAsync(
            user,
            query,
            limit,
            today,
            unwatchedOnly,
            sortBy,
            skip,
            effectiveExcludePlanned,
            cancellationToken).ConfigureAwait(false);
        return CamelOk(results);
    }

    public static bool ResolveExcludePlanned(string? query, bool unwatchedOnly, bool? excludePlanned)
    {
        if (excludePlanned.HasValue)
        {
            return excludePlanned.Value;
        }

        return unwatchedOnly && string.IsNullOrWhiteSpace(query);
    }

    [HttpGet("Movies")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> GetMoviesPlan(
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.GetMoviesPlanAsync(user, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpGet("External/Search")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> SearchExternalShows(
        [FromQuery] string? query,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out _))
        {
            return Unauthorized();
        }

        var results = await _service.SearchExternalShowsAsync(query ?? string.Empty, cancellationToken)
            .ConfigureAwait(false);
        return CamelOk(results);
    }

    [HttpPost("External/Shows")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> CreateExternalShow(
        [FromQuery] string? date,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var body = await ReadJsonBodyAsync<CreateExternalShowRequestDto>(cancellationToken).ConfigureAwait(false);
        if (body is null || string.IsNullOrWhiteSpace(body.Title))
        {
            return BadRequest(new { error = "Title is required for an external show." });
        }

        var today = ParseLocalDateOrDefault(date, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.CreateExternalShowAsync(user, body, today, cancellationToken)
            .ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPost("External/Shows/{seriesId:guid}/Watched")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> SetExternalShowWatched(
        [FromRoute] Guid seriesId,
        [FromQuery] bool watched = true,
        [FromQuery] string? date = null,
        [FromQuery] int? tzOffsetMinutes = null,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(date, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var updated = await _service.SetExternalShowWatchedAsync(user, seriesId, watched, today, cancellationToken)
            .ConfigureAwait(false);
        if (!updated)
        {
            return NotFound();
        }

        return CamelOk(new { seriesId, watched });
    }

    [HttpPost("Library/Shows/{seriesId:guid}/Played")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> SetSeriesPlayed(
        [FromRoute] Guid seriesId,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        if (seriesId == Guid.Empty)
        {
            return BadRequest(new { error = "Invalid seriesId." });
        }

        var request = await ReadJsonBodyAsync<SetMoviePlayedRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid JSON request body." });
        }

        var updated = _service.SetSeriesPlayed(user, seriesId, request.Played, cancellationToken);
        if (!updated)
        {
            return NotFound(new { error = "Series not found." });
        }

        return CamelOk(new { seriesId, played = request.Played });
    }

    [HttpPost("Movies/{movieId:guid}/Played")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status404NotFound)]
    public async Task<ActionResult> SetMoviePlayed(
        [FromRoute] Guid movieId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        if (movieId == Guid.Empty)
        {
            return BadRequest(new { error = "Invalid movieId." });
        }

        var request = await ReadJsonBodyAsync<SetMoviePlayedRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null)
        {
            return BadRequest(new { error = "Invalid JSON request body." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.SetMoviePlayedAsync(
            user,
            movieId,
            request.Played,
            today,
            cancellationToken).ConfigureAwait(false);

        if (result is null)
        {
            return NotFound(new { error = "Movie not found." });
        }

        return CamelOk(result);
    }

    [HttpPut("Movies/Watchlist/{movieId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> AddToWatchlist(
        [FromRoute] Guid movieId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.AddToWatchlistAsync(user, movieId, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpDelete("Movies/Watchlist/{movieId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult> RemoveFromWatchlist(
        [FromRoute] Guid movieId,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.RemoveFromWatchlistAsync(user, movieId, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPut("Movies/Schedule")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> ScheduleMovie(
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var request = await ReadJsonBodyAsync<ScheduleMovieRequestDto>(cancellationToken).ConfigureAwait(false);
        if (request is null || request.MovieId == Guid.Empty)
        {
            return BadRequest(new { error = "Invalid movieId." });
        }

        if (!TryParseIsoDate(request.Date, out var targetDate))
        {
            return BadRequest(new { error = "Invalid date format. Expected YYYY-MM-DD." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.ScheduleMovieAsync(
            user,
            request.MovieId,
            targetDate,
            today,
            request.PauseEveningTvOverride,
            cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpDelete("Movies/Schedule/{movieId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> UnscheduleMovie(
        [FromRoute] Guid movieId,
        [FromQuery] string date,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        if (!TryParseIsoDate(date, out var targetDate))
        {
            return BadRequest(new { error = "Invalid date query parameter. Expected YYYY-MM-DD." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UnscheduleMovieAsync(user, movieId, targetDate, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpDelete("Movies/Schedule")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> UnscheduleMovieByQueryOrBody(
        [FromQuery] Guid? movieId,
        [FromQuery] string? date,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var resolvedMovieId = movieId ?? Guid.Empty;
        var resolvedDateStr = date;
        if (resolvedMovieId == Guid.Empty || string.IsNullOrWhiteSpace(resolvedDateStr))
        {
            var body = await ReadJsonBodyAsync<ScheduleMovieRequestDto>(cancellationToken).ConfigureAwait(false);
            if (body is not null)
            {
                if (resolvedMovieId == Guid.Empty)
                {
                    resolvedMovieId = body.MovieId;
                }

                if (string.IsNullOrWhiteSpace(resolvedDateStr))
                {
                    resolvedDateStr = body.Date;
                }
            }
        }

        if (resolvedMovieId == Guid.Empty)
        {
            return BadRequest(new { error = "Invalid movieId." });
        }

        if (!TryParseIsoDate(resolvedDateStr, out var targetDate))
        {
            return BadRequest(new { error = "Invalid date format. Expected YYYY-MM-DD." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UnscheduleMovieAsync(user, resolvedMovieId, targetDate, today, cancellationToken).ConfigureAwait(false);
        return CamelOk(result);
    }

    [HttpPut("Preferences")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult> UpdatePreferences(
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var preferences = await ReadJsonBodyAsync<UserPreferences>(cancellationToken).ConfigureAwait(false);
        if (preferences is null)
        {
            return BadRequest(new { error = "Invalid preferences JSON body." });
        }

        var saved = await _service.UpdatePreferencesAsync(user, preferences, cancellationToken).ConfigureAwait(false);
        return CamelOk(saved);
    }

    private async Task<T?> ReadJsonBodyAsync<T>(CancellationToken cancellationToken)
    {
        try
        {
            return await JsonSerializer.DeserializeAsync<T>(
                Request.Body,
                CamelCaseJsonOptions,
                cancellationToken).ConfigureAwait(false);
        }
        catch (JsonException ex)
        {
            _logger.LogWarning(ex, "On Air: Failed to deserialize JSON request body for {Type}.", typeof(T).Name);
            return default;
        }
    }

    private static ContentResult CamelOk(object value)
    {
        return new ContentResult
        {
            StatusCode = StatusCodes.Status200OK,
            ContentType = "application/json; charset=utf-8",
            Content = JsonSerializer.Serialize(value, CamelCaseJsonOptions)
        };
    }

    private bool IsCurrentUserAdmin() => User.IsInRole("Administrator");

    private bool TryGetCurrentUser(out JellyfinUser user)
    {
        user = null!;
        var rawId = User.FindFirstValue("Jellyfin-UserId")
                    ?? User.FindFirstValue(ClaimTypes.NameIdentifier);

        if (!Guid.TryParse(rawId, out var userId) || userId == Guid.Empty)
        {
            return false;
        }

        var found = _service.GetUser(userId);
        if (found is null)
        {
            return false;
        }

        user = found;
        return true;
    }

    private static bool TryParseIsoDate(string? value, out DateOnly parsed)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            parsed = default;
            return false;
        }

        return DateOnly.TryParseExact(value.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out parsed)
               || DateOnly.TryParse(value.Trim(), CultureInfo.InvariantCulture, DateTimeStyles.None, out parsed);
    }

    private static DateOnly ParseLocalDateOrDefault(string? localDate, int tzOffsetMinutes)
    {
        if (TryParseIsoDate(localDate, out var parsed))
        {
            return parsed;
        }

        return DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(tzOffsetMinutes));
    }
}
