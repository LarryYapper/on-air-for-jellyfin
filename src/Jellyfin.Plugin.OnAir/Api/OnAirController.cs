using System.Security.Claims;
using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace Jellyfin.Plugin.OnAir.Api;

/// <summary>
/// Authenticated per-user REST API for On Air Watch Planner.
/// Strictly derives the Jellyfin UserId from the authenticated request principal.
/// </summary>
[ApiController]
[Authorize]
[Route("OnAir")]
[Produces("application/json")]
public sealed class OnAirController : ControllerBase
{
    private readonly OnAirService _service;
    private readonly WebInjectionService _injectionService;
    private readonly TmdbMetadataService _tmdbService;

    public OnAirController(
        OnAirService service,
        WebInjectionService injectionService,
        TmdbMetadataService tmdbService)
    {
        _service = service;
        _injectionService = injectionService;
        _tmdbService = tmdbService;
    }

    [HttpGet("Status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public ActionResult<PluginStatusResponseDto> GetStatus()
    {
        return Ok(new PluginStatusResponseDto
        {
            Version = typeof(Plugin).Assembly.GetName().Version?.ToString() ?? "1.0.0.0",
            TmdbConfigured = _tmdbService.IsConfigured,
            FileTransformationDetected = _injectionService.FileTransformationDetected,
            FileTransformationRegistered = _injectionService.FileTransformationRegistered,
            DirectIndexHtmlPatched = _injectionService.DirectIndexHtmlPatched
        });
    }

    [HttpGet("Plan/Day")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<DayPlanResponseDto>> GetDayPlan(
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

        var result = await _service.GetDayPlanAsync(user, today, hour, tz, cancellationToken).ConfigureAwait(false);
        return Ok(result);
    }

    [HttpGet("Plan/Week")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<WeekPlanResponseDto>> GetWeekPlan(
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
        return Ok(result);
    }

    [HttpPut("Shows/{seriesId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<WeekPlanResponseDto>> UpsertShow(
        [FromRoute] Guid seriesId,
        [FromBody] UpsertShowRequestDto request,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UpsertShowAsync(user, seriesId, request, today, cancellationToken).ConfigureAwait(false);
        return Ok(result);
    }

    [HttpPatch("Shows/{seriesId:guid}/Status")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<WeekPlanResponseDto>> UpdateShowStatus(
        [FromRoute] Guid seriesId,
        [FromBody] UpdateShowStatusRequestDto request,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UpdateShowStatusAsync(user, seriesId, request.Status, today, cancellationToken).ConfigureAwait(false);
        return Ok(result);
    }

    [HttpDelete("Shows/{seriesId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<WeekPlanResponseDto>> DeleteShow(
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
        return Ok(result);
    }

    [HttpGet("Library/Shows")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<List<LibraryShowSearchItemDto>>> SearchShows(
        [FromQuery] string? query,
        [FromQuery] int limit = 30,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var results = await _service.SearchShowsAsync(user, query, limit, cancellationToken).ConfigureAwait(false);
        return Ok(results);
    }

    [HttpGet("Library/Movies")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<List<LibraryMovieItemDto>>> SearchMovies(
        [FromQuery] string? query,
        [FromQuery] int limit = 30,
        [FromQuery] string? localDate = null,
        [FromQuery] int? tzOffsetMinutes = null,
        CancellationToken cancellationToken = default)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var results = await _service.SearchMoviesAsync(user, query, limit, today, cancellationToken).ConfigureAwait(false);
        return Ok(results);
    }

    [HttpGet("Movies")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<MoviesPlanResponseDto>> GetMoviesPlan(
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
        return Ok(result);
    }

    [HttpPut("Movies/Watchlist/{movieId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<MoviesPlanResponseDto>> AddToWatchlist(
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
        return Ok(result);
    }

    [HttpDelete("Movies/Watchlist/{movieId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<MoviesPlanResponseDto>> RemoveFromWatchlist(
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
        return Ok(result);
    }

    [HttpPut("Movies/Schedule")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<MoviesPlanResponseDto>> ScheduleMovie(
        [FromBody] ScheduleMovieRequestDto request,
        [FromQuery] string? localDate,
        [FromQuery] int? tzOffsetMinutes,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        if (!DateOnly.TryParse(request.Date, out var targetDate))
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
        return Ok(result);
    }

    [HttpDelete("Movies/Schedule/{movieId:guid}")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status400BadRequest)]
    public async Task<ActionResult<MoviesPlanResponseDto>> UnscheduleMovie(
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

        if (!DateOnly.TryParse(date, out var targetDate))
        {
            return BadRequest(new { error = "Invalid date query parameter. Expected YYYY-MM-DD." });
        }

        var today = ParseLocalDateOrDefault(localDate, Math.Clamp(tzOffsetMinutes ?? 0, -720, 840));
        var result = await _service.UnscheduleMovieAsync(user, movieId, targetDate, today, cancellationToken).ConfigureAwait(false);
        return Ok(result);
    }

    [HttpPut("Preferences")]
    [ProducesResponseType(StatusCodes.Status200OK)]
    public async Task<ActionResult<UserPreferences>> UpdatePreferences(
        [FromBody] UserPreferences preferences,
        CancellationToken cancellationToken)
    {
        if (!TryGetCurrentUser(out var user))
        {
            return Unauthorized();
        }

        var saved = await _service.UpdatePreferencesAsync(user, preferences, cancellationToken).ConfigureAwait(false);
        return Ok(saved);
    }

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

    private static DateOnly ParseLocalDateOrDefault(string? localDate, int tzOffsetMinutes)
    {
        if (!string.IsNullOrWhiteSpace(localDate) && DateOnly.TryParse(localDate, out var parsed))
        {
            return parsed;
        }

        return DateOnly.FromDateTime(DateTime.UtcNow.AddMinutes(tzOffsetMinutes));
    }
}
