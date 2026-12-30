using Jellyfin.Plugin.OnAir.Models;
using Jellyfin.Plugin.OnAir.Scheduling;
using Jellyfin.Plugin.OnAir.Storage;

namespace Jellyfin.Plugin.OnAir.Services;

/// <summary>
/// Application facade orchestrating UserWatchPlanStore, JellyfinLibraryAdapter,
/// TmdbMetadataService, and the pure Scheduling resolvers.
/// </summary>
public sealed class OnAirService
{
    private readonly UserWatchPlanStore _store;
    private readonly JellyfinLibraryAdapter _library;
    private readonly TmdbMetadataService _tmdb;

    public OnAirService(
        UserWatchPlanStore store,
        JellyfinLibraryAdapter library,
        TmdbMetadataService tmdb)
    {
        _store = store;
        _library = library;
        _tmdb = tmdb;
    }

    public JellyfinUser? GetUser(Guid userId) => _library.GetUser(userId);

    public async Task<DayPlanResponseDto> GetDayPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        int localHour,
        int tzOffsetMinutes,
        bool isAdmin = false,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        var seriesMap = GetCombinedSeriesSnapshots(user, plan.Shows, localToday);

        var relevantDates = new HashSet<DateOnly> { localToday, localToday.AddDays(1) };
        var movieIds = plan.ScheduledMovies
            .Where(m => relevantDates.Contains(m.Date))
            .Select(m => m.MovieId);
        var movieMap = _library.GetMovieSnapshots(user, movieIds);
        var resumableMovies = _library.GetResumableMovies(user);

        // Stale-while-revalidate TMDB metadata: 0ms when warm in cache, max 450ms soft-wait on cold start,
        // while background refreshes always complete and populate the cache. Skip Ended Library shows.
        var tmdbIds = plan.Shows
            .Where(s =>
                s.Mode == ShowMode.Airing ||
                s.Status == ShowStatus.Waiting ||
                (s.Status == ShowStatus.Active &&
                 seriesMap.TryGetValue(s.SeriesId, out var srCheck) &&
                 !SeriesStatusHelper.IsEnded(srCheck.SeriesStatus)))
            .Select(s => seriesMap.TryGetValue(s.SeriesId, out var sr) ? sr.TmdbId : null)
            .ToList();
        var tmdbMap = await FetchTmdbBoundedAsync(
            tmdbIds,
            TimeSpan.FromMilliseconds(450),
            includeSeasonEpisodes: true,
            cancellationToken).ConfigureAwait(false);

        // Auto-move active non-ended shows that finished the last episode of the last published season to Waiting.
        plan = await ReconcileAutoWaitingAsync(user, plan, seriesMap, tmdbMap, localToday, cancellationToken)
            .ConfigureAwait(false);

        var dto = DayPlanResolver.Resolve(
            plan,
            seriesMap,
            movieMap,
            tmdbMap,
            localToday,
            localHour,
            tzOffsetMinutes,
            resumableMovies);

        dto.IsAdmin = isAdmin;
        dto.TmdbConfigured = _tmdb.IsConfigured;
        dto.NeedsSetup = !plan.Preferences.SetupCompleted
                         && !plan.Preferences.SetupDismissed
                         && !dto.HasAnyTrackedContent;
        dto.DetectedWatchingCount = dto.NeedsSetup
            ? _library.CountDetectedWatchingShows(user)
            : 0;

        return dto;
    }

    public async Task<OnboardingDiscoveryResponseDto> GetOnboardingDiscoveryAsync(
        JellyfinUser user,
        bool isAdmin,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        plan.Preferences ??= new UserPreferences();
        plan.Preferences.Normalize();

        var raw = _library.DiscoverOnboardingCandidates(user, plan, localToday);
        var trackedById = plan.Shows.ToDictionary(s => s.SeriesId, s => s);

        // Enrich ONLY Continuing discovery shows with lightweight TMDB /tv/{id} calls (skip Ended shows,
        // skip per-season HTTP hops, and enforce a 3-second soft cap so the wizard always loads snappily).
        var tmdbIds = raw.SeriesById.Values
            .Where(s =>
                !string.IsNullOrWhiteSpace(s.TmdbId) &&
                string.Equals(s.SeriesStatus, "Continuing", StringComparison.OrdinalIgnoreCase))
            .Select(s => s.TmdbId);

        Dictionary<string, TmdbShowInfo> tmdbMap;
        if (_tmdb.IsConfigured)
        {
            using var tmdbCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            tmdbCts.CancelAfter(TimeSpan.FromSeconds(3));
            try
            {
                tmdbMap = await _tmdb.GetShowsAsync(tmdbIds, tmdbCts.Token, includeSeasonEpisodes: false)
                    .ConfigureAwait(false);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                tmdbMap = new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal);
            }
        }
        else
        {
            tmdbMap = new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal);
        }

        var titleMode = plan.Preferences.TitleDisplay;
        var candidates = new List<OnboardingShowCandidateDto>(raw.RawShows.Count);
        foreach (var item in raw.RawShows)
        {
            if (!raw.SeriesById.TryGetValue(item.SeriesId, out var snapshot))
            {
                continue;
            }

            TmdbShowInfo? tmdbInfo = null;
            if (!string.IsNullOrWhiteSpace(snapshot.TmdbId))
            {
                tmdbMap.TryGetValue(snapshot.TmdbId, out tmdbInfo);
            }

            trackedById.TryGetValue(item.SeriesId, out var existingTracked);
            var candidate = OnboardingHelper.ClassifyShowCandidate(
                snapshot,
                tmdbInfo,
                item.Source,
                item.ResumePercent,
                existingTracked is not null,
                titleMode,
                localToday);

            if (existingTracked is not null)
            {
                candidate.ExistingMode = existingTracked.Mode;
                candidate.ExistingStatus = existingTracked.Status;
                candidate.ExistingWeekdays = existingTracked.Weekdays.ToList();
                candidate.ExistingWeekdayTimeSlots = existingTracked.WeekdayTimeSlots.ToDictionary(
                    k => k.Key,
                    v => v.Value.ToList());
                candidate.ExistingPreferredTimeOfDay = existingTracked.PreferredTimeOfDay;
                candidate.ExistingAirOffsetDays = existingTracked.AirOffsetDays;
            }

            candidates.Add(candidate);
        }

        return new OnboardingDiscoveryResponseDto
        {
            IsAdmin = isAdmin,
            TmdbConfigured = _tmdb.IsConfigured,
            SetupCompleted = plan.Preferences.SetupCompleted,
            Preferences = plan.Preferences,
            Shows = candidates,
            Movies = raw.Movies
        };
    }

    public async Task<DayPlanResponseDto> CompleteOnboardingAsync(
        JellyfinUser user,
        bool isAdmin,
        OnboardingApplyRequestDto request,
        DateOnly localToday,
        int localHour,
        int tzOffsetMinutes,
        CancellationToken cancellationToken = default)
    {
        // Resolve ended status upfront for any requested Airing selections so ended shows never enter Airing mode.
        var airingSelectionIds = (request.Shows ?? new List<OnboardingShowSelectionDto>())
            .Where(s => s.SeriesId != Guid.Empty &&
                        string.Equals((s.Action ?? string.Empty).Trim(), "airing", StringComparison.OrdinalIgnoreCase))
            .Select(s => s.SeriesId)
            .Distinct()
            .ToList();
        var endedSeriesIds = new HashSet<Guid>();
        foreach (var sid in airingSelectionIds)
        {
            if (_library.IsSeriesEnded(user, sid))
            {
                endedSeriesIds.Add(sid);
            }
        }

        await _store.UpdateAsync(user.Id, plan =>
        {
            ApplyOnboardingToPlan(plan, request, endedSeriesIds);
        }, cancellationToken).ConfigureAwait(false);

        // Return immediately using cached TMDB data (0ms wait + background warmup) so "Finish & Show on Home" is instant!
        var savedPlan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        var seriesMap = _library.GetSeriesSnapshots(user, savedPlan.Shows.Select(s => s.SeriesId));
        var relevantDates = new HashSet<DateOnly> { localToday, localToday.AddDays(1) };
        var movieIds = savedPlan.ScheduledMovies
            .Where(m => relevantDates.Contains(m.Date))
            .Select(m => m.MovieId);
        var movieMap = _library.GetMovieSnapshots(user, movieIds);
        var tmdbIds = savedPlan.Shows
            .Where(s => s.Mode == ShowMode.Airing || s.Status == ShowStatus.Waiting)
            .Select(s => seriesMap.TryGetValue(s.SeriesId, out var sr) ? sr.TmdbId : null)
            .ToList();
        var tmdbMap = await FetchTmdbBoundedAsync(
            tmdbIds,
            TimeSpan.Zero,
            includeSeasonEpisodes: true,
            cancellationToken).ConfigureAwait(false);

        var dto = DayPlanResolver.Resolve(
            savedPlan,
            seriesMap,
            movieMap,
            tmdbMap,
            localToday,
            localHour,
            tzOffsetMinutes);
        dto.IsAdmin = isAdmin;
        dto.TmdbConfigured = _tmdb.IsConfigured;
        dto.NeedsSetup = false;
        dto.DetectedWatchingCount = 0;
        return dto;
    }

    private Task<Dictionary<string, TmdbShowInfo>> FetchTmdbBoundedAsync(
        IReadOnlyCollection<string?> tmdbIds,
        TimeSpan maxWait,
        bool includeSeasonEpisodes,
        CancellationToken cancellationToken)
    {
        return _tmdb.GetShowsFastAsync(tmdbIds, maxWait, includeSeasonEpisodes, cancellationToken);
    }

    /// <summary>
    /// Evaluates active non-ended shows and automatically parks any show where the user has finished
    /// the last episode of the last published season into Waiting (preserving its saved schedule).
    /// </summary>
    private async Task<WatchPlanData> ReconcileAutoWaitingAsync(
        JellyfinUser user,
        WatchPlanData plan,
        IReadOnlyDictionary<Guid, SeriesSnapshot> seriesMap,
        IReadOnlyDictionary<string, TmdbShowInfo> tmdbMap,
        DateOnly localToday,
        CancellationToken cancellationToken)
    {
        Dictionary<Guid, string?>? toPark = null;

        foreach (var show in plan.Shows)
        {
            if (show.Status != ShowStatus.Active || !seriesMap.TryGetValue(show.SeriesId, out var series))
            {
                continue;
            }

            TmdbShowInfo? tmdbInfo = null;
            if (!string.IsNullOrWhiteSpace(series.TmdbId))
            {
                tmdbMap.TryGetValue(series.TmdbId, out tmdbInfo);
            }

            var decision = AutoWaitingEvaluator.Evaluate(show, series, tmdbInfo, localToday);
            if (decision.ShouldMoveToWaiting)
            {
                toPark ??= new Dictionary<Guid, string?>();
                toPark[show.SeriesId] = decision.Reason;
            }
        }

        if (toPark is null || toPark.Count == 0)
        {
            return plan;
        }

        return await _store.UpdateAsync(user.Id, data =>
        {
            foreach (var (seriesId, reason) in toPark)
            {
                var target = data.Shows.FirstOrDefault(s => s.SeriesId == seriesId && s.Status == ShowStatus.Active);
                if (target is null)
                {
                    continue;
                }

                target.Status = ShowStatus.Waiting;
                target.WaitingSinceUtc = DateTime.UtcNow;
                target.WaitingReason = reason;
                target.AutoWaitingSuppressedAtPlayedCount = null;
            }
        }, cancellationToken).ConfigureAwait(false);
    }

    /// <summary>
    /// Real-time hook triggered when a user finishes watching an episode in Jellyfin.
    /// Moves that tracked series to Waiting if the user just finished the last published episode of a non-ended show.
    /// </summary>
    public async Task EvaluateAutoWaitingForSeriesAsync(
        Guid userId,
        Guid seriesId,
        CancellationToken cancellationToken = default)
    {
        if (userId == Guid.Empty || seriesId == Guid.Empty)
        {
            return;
        }

        var user = _library.GetUser(userId);
        if (user is null)
        {
            return;
        }

        var plan = await _store.GetAsync(userId, cancellationToken).ConfigureAwait(false);
        var tracked = plan.Shows.FirstOrDefault(s => s.SeriesId == seriesId && s.Status == ShowStatus.Active);
        if (tracked is null)
        {
            return;
        }

        var seriesMap = _library.GetSeriesSnapshots(user, [seriesId]);
        if (!seriesMap.TryGetValue(seriesId, out var series))
        {
            return;
        }

        var tmdbMap = string.IsNullOrWhiteSpace(series.TmdbId)
            ? new Dictionary<string, TmdbShowInfo>(StringComparer.Ordinal)
            : await FetchTmdbBoundedAsync([series.TmdbId], TimeSpan.FromSeconds(1.5), includeSeasonEpisodes: true, cancellationToken)
                .ConfigureAwait(false);

        var localToday = DateOnly.FromDateTime(DateTime.UtcNow);
        await ReconcileAutoWaitingAsync(user, plan, seriesMap, tmdbMap, localToday, cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task DismissOnboardingAsync(
        JellyfinUser user,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            plan.Preferences ??= new UserPreferences();
            plan.Preferences.SetupDismissed = true;
        }, cancellationToken).ConfigureAwait(false);
    }

    public async Task<DayPlanResponseDto> ResetUserPlanAsync(
        JellyfinUser user,
        bool isAdmin,
        DateOnly localToday,
        int localHour,
        int tzOffsetMinutes,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, ApplyResetToPlan, cancellationToken).ConfigureAwait(false);

        return await GetDayPlanAsync(user, localToday, localHour, tzOffsetMinutes, isAdmin, cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<AdminTmdbResponseDto> TestAndSaveTmdbKeyAsync(
        string apiKey,
        CancellationToken cancellationToken = default)
    {
        var trimmed = apiKey?.Trim() ?? string.Empty;
        if (string.IsNullOrEmpty(trimmed))
        {
            if (Plugin.Instance is not null)
            {
                Plugin.Instance.Configuration.TmdbApiKey = string.Empty;
                Plugin.Instance.SaveConfiguration();
                _tmdb.ClearCache();
            }

            return new AdminTmdbResponseDto
            {
                Valid = true,
                Saved = true,
                Configured = false,
                Message = "TMDB key cleared. On Air will use Jellyfin metadata only."
            };
        }

        var (valid, message) = await _tmdb.ValidateApiKeyAsync(trimmed, cancellationToken).ConfigureAwait(false);
        if (!valid)
        {
            return new AdminTmdbResponseDto
            {
                Valid = false,
                Saved = false,
                Configured = _tmdb.IsConfigured,
                Message = message
            };
        }

        if (Plugin.Instance is not null)
        {
            Plugin.Instance.Configuration.TmdbApiKey = trimmed;
            Plugin.Instance.SaveConfiguration();
            _tmdb.ClearCache();
        }

        return new AdminTmdbResponseDto
        {
            Valid = true,
            Saved = true,
            Configured = true,
            Message = message
        };
    }

    public Task<WeekPlanResponseDto> GetWeekPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        return BuildWeekPlanAsync(user, localToday, TimeSpan.FromMilliseconds(450), reconcileAutoWaiting: true, cancellationToken);
    }

    private async Task<WeekPlanResponseDto> BuildWeekPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        TimeSpan tmdbMaxWait,
        bool reconcileAutoWaiting,
        CancellationToken cancellationToken)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        var seriesMap = GetCombinedSeriesSnapshots(user, plan.Shows, localToday);

        var weekStart = TimeSlotHelpers.GetIsoWeekStart(localToday);
        var weekEnd = weekStart.AddDays(6);
        var weekMovieIds = plan.ScheduledMovies
            .Where(m => m.Date >= weekStart && m.Date <= weekEnd)
            .Select(m => m.MovieId);
        var movieMap = _library.GetMovieSnapshots(user, weekMovieIds);

        // Only fetch TMDB for shows that actually require it (Airing, Waiting, or Active non-ended Library during auto-waiting checks).
        var tmdbIds = plan.Shows
            .Where(s =>
                s.Mode == ShowMode.Airing ||
                s.Status == ShowStatus.Waiting ||
                (reconcileAutoWaiting &&
                 s.Status == ShowStatus.Active &&
                 seriesMap.TryGetValue(s.SeriesId, out var srCheck) &&
                 !SeriesStatusHelper.IsEnded(srCheck.SeriesStatus)))
            .Select(s => seriesMap.TryGetValue(s.SeriesId, out var sr) ? sr.TmdbId : null)
            .ToList();
        var tmdbMap = await FetchTmdbBoundedAsync(
            tmdbIds,
            tmdbMaxWait,
            includeSeasonEpisodes: true,
            cancellationToken).ConfigureAwait(false);

        if (reconcileAutoWaiting)
        {
            plan = await ReconcileAutoWaitingAsync(user, plan, seriesMap, tmdbMap, localToday, cancellationToken)
                .ConfigureAwait(false);
        }

        var response = WeekGridResolver.Resolve(
            plan,
            seriesMap,
            tmdbMap,
            localToday,
            _tmdb.IsConfigured,
            movieMap);

        response.UnassignedWatchingShows = _library.GetUnassignedWatchingShows(user, plan);
        return response;
    }

    public async Task<WeekPlanResponseDto> UpsertShowAsync(
        JellyfinUser user,
        Guid seriesId,
        UpsertShowRequestDto request,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var planForLookup = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        var existingForLookup = planForLookup.Shows.FirstOrDefault(s => s.SeriesId == seriesId);
        var snapshots = existingForLookup?.IsExternal == true
            ? new Dictionary<Guid, SeriesSnapshot> { [seriesId] = SeriesSnapshot.FromExternalShow(existingForLookup, localToday) }
            : _library.GetSeriesSnapshots(user, [seriesId]);
        snapshots.TryGetValue(seriesId, out var targetSnapshot);

        // Enforce server-side rule: ended shows cannot be switched to Airing mode.
        var effectiveMode = request.Mode;
        if (effectiveMode == ShowMode.Airing &&
            (targetSnapshot is not null
                ? SeriesStatusHelper.IsEnded(targetSnapshot.SeriesStatus)
                : existingForLookup?.IsExternal != true && _library.IsSeriesEnded(user, seriesId)))
        {
            effectiveMode = ShowMode.Library;
        }

        var restoredSnapshot = request.Status == ShowStatus.Active ? targetSnapshot : null;

        await _store.UpdateAsync(user.Id, plan =>
        {
            ApplyUpsertShowToPlan(plan, seriesId, request, effectiveMode, restoredSnapshot);
        }, cancellationToken).ConfigureAwait(false);

        // Fast single-show TMDB summary warm for Airing shows (never waits on unrelated shows or full season lists;
        // tightly capped at 900ms, 0ms if already warm, falling back cleanly to local Jellyfin episodes + AirDays).
        var tmdbIdToWarm = !string.IsNullOrWhiteSpace(request.ExternalTmdbId)
            ? request.ExternalTmdbId
            : targetSnapshot?.TmdbId;
        if (effectiveMode == ShowMode.Airing && !string.IsNullOrWhiteSpace(tmdbIdToWarm))
        {
            await _tmdb.WarmShowSummaryFastAsync(
                tmdbIdToWarm,
                TimeSpan.FromMilliseconds(900),
                cancellationToken).ConfigureAwait(false);
        }

        // Mutations return immediately from cache (0ms wait on other shows) for snappy responsiveness!
        return await BuildWeekPlanAsync(user, localToday, TimeSpan.Zero, reconcileAutoWaiting: false, cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<WeekPlanResponseDto> DismissUnassignedShowAsync(
        JellyfinUser user,
        Guid seriesId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            plan.DismissUnassignedSeries(seriesId);
        }, cancellationToken).ConfigureAwait(false);

        return await BuildWeekPlanAsync(user, localToday, TimeSpan.Zero, reconcileAutoWaiting: false, cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<WeekPlanResponseDto> RestoreUnassignedShowAsync(
        JellyfinUser user,
        Guid seriesId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            plan.RestoreUnassignedSeries(seriesId);
        }, cancellationToken).ConfigureAwait(false);

        return await BuildWeekPlanAsync(user, localToday, TimeSpan.Zero, reconcileAutoWaiting: false, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Pure mutation helper applied by CompleteOnboardingAsync (exposed for unit testing).
    /// </summary>
    public static void ApplyOnboardingToPlan(
        WatchPlanData plan,
        OnboardingApplyRequestDto request,
        IReadOnlySet<Guid>? endedSeriesIds = null)
    {
        if (request.Preferences is not null)
        {
            request.Preferences.Normalize();
            plan.Preferences = request.Preferences;
        }
        else
        {
            plan.Preferences ??= new UserPreferences();
            plan.Preferences.Normalize();
        }

        if (request.MarkSetupCompleted)
        {
            plan.Preferences.SetupCompleted = true;
            plan.Preferences.SetupDismissed = false;
        }

        foreach (var sel in request.Shows ?? new List<OnboardingShowSelectionDto>())
        {
            if (sel.SeriesId == Guid.Empty)
            {
                continue;
            }

            var action = (sel.Action ?? "skip").Trim().ToLowerInvariant();
            if (action == "skip")
            {
                if (plan.Shows.All(s => s.SeriesId != sel.SeriesId))
                {
                    plan.DismissUnassignedSeries(sel.SeriesId);
                }

                continue;
            }

            plan.RestoreUnassignedSeries(sel.SeriesId);

            var existing = plan.Shows.FirstOrDefault(s => s.SeriesId == sel.SeriesId);
            if (existing is null)
            {
                existing = new TrackedShow
                {
                    SeriesId = sel.SeriesId,
                    AddedAtUtc = DateTime.UtcNow
                };
                plan.Shows.Add(existing);
            }

            var isEnded = endedSeriesIds?.Contains(sel.SeriesId) == true;
            if (action == "waiting")
            {
                existing.Status = ShowStatus.Waiting;
                existing.WaitingSinceUtc ??= DateTime.UtcNow;
                existing.WaitingReason = null;
                existing.AutoWaitingSuppressedAtPlayedCount = null;
                existing.Mode = isEnded ? ShowMode.Library : ShowMode.Airing;
                existing.PreferredTimeOfDay = sel.PreferredTimeOfDay;
                existing.AirOffsetDays = Math.Clamp(sel.AirOffsetDays, 0, 3);
                continue;
            }

            var effectiveMode = action == "airing" && !isEnded
                ? ShowMode.Airing
                : ShowMode.Library;

            existing.Status = ShowStatus.Active;
            existing.WaitingSinceUtc = null;
            existing.WaitingReason = null;
            existing.Mode = effectiveMode;
            existing.PreferredTimeOfDay = sel.PreferredTimeOfDay;
            existing.AirOffsetDays = Math.Clamp(sel.AirOffsetDays, 0, 3);
            existing.Weekdays = sel.Weekdays?.ToList() ?? new List<int>();
            existing.WeekdayTimeSlots = sel.WeekdayTimeSlots is not null
                ? sel.WeekdayTimeSlots.ToDictionary(k => k.Key, v => v.Value?.ToList() ?? new List<DayPart>())
                : new Dictionary<int, List<DayPart>>();
        }

        if (request.SkippedSeriesIds is not null)
        {
            foreach (var skippedId in request.SkippedSeriesIds)
            {
                if (skippedId != Guid.Empty && plan.Shows.All(s => s.SeriesId != skippedId))
                {
                    plan.DismissUnassignedSeries(skippedId);
                }
            }
        }

        foreach (var movieId in request.WatchlistMovieIds ?? new List<Guid>())
        {
            if (movieId == Guid.Empty)
            {
                continue;
            }

            if (plan.MovieWatchlist.All(m => m.MovieId != movieId))
            {
                plan.MovieWatchlist.Add(new WatchlistMovie
                {
                    MovieId = movieId,
                    AddedAtUtc = DateTime.UtcNow
                });
            }
        }
    }

    /// <summary>
    /// Pure mutation helper applied by UpsertShowAsync (exposed for unit testing).
    /// </summary>
    public static void ApplyUpsertShowToPlan(
        WatchPlanData plan,
        Guid seriesId,
        UpsertShowRequestDto request,
        ShowMode effectiveMode,
        SeriesSnapshot? restoredSnapshot = null)
    {
        var existing = plan.Shows.FirstOrDefault(s => s.SeriesId == seriesId);
        var isNew = existing is null;
        var previousMode = existing?.Mode;
        if (existing is null)
        {
            existing = new TrackedShow
            {
                SeriesId = seriesId,
                AddedAtUtc = DateTime.UtcNow
            };
            plan.Shows.Add(existing);
        }

        plan.RestoreUnassignedSeries(seriesId);

        var wasWaiting = existing.Status == ShowStatus.Waiting;
        existing.Mode = effectiveMode;
        existing.Status = request.Status;

        // Default Airing behavior = "On air day" (Immediate, empty Weekdays) whenever a show is newly added
        // in Airing mode or switched from Library -> Airing, unless constrained weekdays were explicitly chosen.
        var defaultAiringToImmediate = effectiveMode == ShowMode.Airing &&
            (request.ConstrainAiringWeekdays == false ||
             ((isNew || previousMode != ShowMode.Airing) && request.ConstrainAiringWeekdays != true));

        if (defaultAiringToImmediate)
        {
            existing.Weekdays = new List<int>();
            existing.WeekdayTimeSlots = new Dictionary<int, List<DayPart>>();
        }
        else
        {
            existing.Weekdays = request.Weekdays?.ToList() ?? new List<int>();
            existing.WeekdayTimeSlots = request.WeekdayTimeSlots is not null
                ? request.WeekdayTimeSlots.ToDictionary(k => k.Key, v => v.Value?.ToList() ?? new List<DayPart>())
                : new Dictionary<int, List<DayPart>>();
        }

        existing.PreferredTimeOfDay = request.PreferredTimeOfDay;
        existing.AirOffsetDays = Math.Clamp(request.AirOffsetDays, 0, 3);
        existing.RuntimeOverrideMinutes = request.RuntimeOverrideMinutes is > 0 ? request.RuntimeOverrideMinutes : null;

        if (request.IsExternal == true)
        {
            existing.IsExternal = true;
        }

        if (existing.IsExternal)
        {
            if (!string.IsNullOrWhiteSpace(request.ExternalTitle))
            {
                existing.ExternalTitle = request.ExternalTitle.Trim();
            }

            if (request.ExternalService is not null)
            {
                existing.ExternalService = string.IsNullOrWhiteSpace(request.ExternalService)
                    ? "External"
                    : request.ExternalService.Trim();
            }

            if (request.ExternalUrl is not null)
            {
                existing.ExternalUrl = string.IsNullOrWhiteSpace(request.ExternalUrl)
                    ? null
                    : request.ExternalUrl.Trim();
            }

            if (request.ExternalPosterUrl is not null)
            {
                existing.ExternalPosterUrl = string.IsNullOrWhiteSpace(request.ExternalPosterUrl)
                    ? null
                    : request.ExternalPosterUrl.Trim();
            }

            if (request.ExternalTmdbId is not null)
            {
                existing.ExternalTmdbId = string.IsNullOrWhiteSpace(request.ExternalTmdbId)
                    ? null
                    : request.ExternalTmdbId.Trim();
            }

            if (request.ExternalCurrentSeason is > 0)
            {
                existing.ExternalCurrentSeason = request.ExternalCurrentSeason.Value;
            }

            if (request.ExternalCurrentEpisode is > 0)
            {
                existing.ExternalCurrentEpisode = request.ExternalCurrentEpisode.Value;
            }

            if (!string.IsNullOrWhiteSpace(request.ExternalStatus))
            {
                existing.ExternalStatus = request.ExternalStatus.Trim();
            }

            if (request.ExternalNextAirDate is not null)
            {
                existing.ExternalNextAirDate = string.IsNullOrWhiteSpace(request.ExternalNextAirDate)
                    ? null
                    : request.ExternalNextAirDate.Trim();
            }

            RememberCustomExternalService(plan, existing.ExternalService);
        }

        if (existing.Status == ShowStatus.Waiting && !wasWaiting)
        {
            existing.WaitingSinceUtc = DateTime.UtcNow;
            existing.WaitingReason = null;
            existing.AutoWaitingSuppressedAtPlayedCount = null;
        }
        else if (existing.Status == ShowStatus.Active)
        {
            existing.WaitingSinceUtc = null;
            existing.WaitingReason = null;
            plan.ClearDismissedWaitingAlert(seriesId);
            if (wasWaiting && restoredSnapshot is not null)
            {
                existing.AutoWaitingSuppressedAtPlayedCount = AutoWaitingEvaluator.CountPlayedRegularEpisodes(restoredSnapshot);
            }
        }
    }

    /// <summary>
    /// Pure mutation helper applied by ResetUserPlanAsync (exposed for unit testing).
    /// </summary>
    public static void ApplyResetToPlan(WatchPlanData plan)
    {
        plan.Shows.Clear();
        plan.ClearDismissedUnassignedSeries();
        plan.ClearAllDismissedWaitingAlerts();
        plan.MovieWatchlist.Clear();
        plan.ScheduledMovies.Clear();
        plan.Preferences ??= new UserPreferences();
        plan.Preferences.SetupCompleted = false;
        plan.Preferences.SetupDismissed = false;
    }

    public async Task DismissWaitingAlertAsync(
        JellyfinUser user,
        Guid seriesId,
        string? episodeCode,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            plan.DismissWaitingAlert(seriesId, episodeCode);
        }, cancellationToken).ConfigureAwait(false);
    }

    public async Task<WeekPlanResponseDto> UpdateShowStatusAsync(
        JellyfinUser user,
        Guid seriesId,
        ShowStatus status,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var snapshotsForRestore = status == ShowStatus.Active
            ? _library.GetSeriesSnapshots(user, [seriesId])
            : null;

        await _store.UpdateAsync(user.Id, plan =>
        {
            var existing = plan.Shows.FirstOrDefault(s => s.SeriesId == seriesId);
            if (existing is null)
            {
                return;
            }

            if (existing.Status != status)
            {
                existing.Status = status;
                if (status == ShowStatus.Waiting)
                {
                    existing.WaitingSinceUtc = DateTime.UtcNow;
                    existing.WaitingReason = null;
                    existing.AutoWaitingSuppressedAtPlayedCount = null;
                }
                else
                {
                    existing.WaitingSinceUtc = null;
                    existing.WaitingReason = null;
                    plan.ClearDismissedWaitingAlert(seriesId);
                    if (snapshotsForRestore is not null && snapshotsForRestore.TryGetValue(seriesId, out var sr))
                    {
                        existing.AutoWaitingSuppressedAtPlayedCount = AutoWaitingEvaluator.CountPlayedRegularEpisodes(sr);
                    }
                }
            }
        }, cancellationToken).ConfigureAwait(false);

        return await BuildWeekPlanAsync(user, localToday, TimeSpan.Zero, reconcileAutoWaiting: false, cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<WeekPlanResponseDto> DeleteShowAsync(
        JellyfinUser user,
        Guid seriesId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        await _store.UpdateAsync(user.Id, plan =>
        {
            plan.Shows.RemoveAll(s => s.SeriesId == seriesId);
            plan.ClearDismissedWaitingAlert(seriesId);
        }, cancellationToken).ConfigureAwait(false);

        return await BuildWeekPlanAsync(user, localToday, TimeSpan.Zero, reconcileAutoWaiting: false, cancellationToken)
            .ConfigureAwait(false);
    }

    public async Task<List<JellyfinLibraryViewDto>> GetLibraryViewsAsync(
        JellyfinUser user,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return _library.GetUserMediaLibraries(user, plan);
    }

    public async Task<List<JellyfinLibraryViewDto>> UpdateExcludedBrowseLibrariesAsync(
        JellyfinUser user,
        IEnumerable<Guid> excludedLibraryIds,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            data.Preferences ??= new UserPreferences();
            data.Preferences.ExcludedBrowseLibraryIds = excludedLibraryIds
                .Where(id => id != Guid.Empty)
                .Distinct()
                .ToList();
        }, cancellationToken).ConfigureAwait(false);

        return _library.GetUserMediaLibraries(user, plan);
    }

    /// <summary>
    /// Searches TMDB for TV shows outside the user's Jellyfin library.
    /// </summary>
    public Task<List<ExternalTmdbSearchResultDto>> SearchExternalShowsAsync(
        string query,
        CancellationToken cancellationToken = default)
        => _tmdb.SearchTvShowsAsync(query, cancellationToken);

    /// <summary>
    /// Creates a new external (non-Jellyfin) show in the user's watch plan and returns the refreshed WeekPlan.
    /// </summary>
    public async Task<WeekPlanResponseDto> CreateExternalShowAsync(
        JellyfinUser user,
        CreateExternalShowRequestDto request,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var title = request.Title?.Trim() ?? string.Empty;
        if (string.IsNullOrWhiteSpace(title))
        {
            throw new ArgumentException("Title is required.", nameof(request));
        }

        var tmdbId = string.IsNullOrWhiteSpace(request.TmdbId) ? null : request.TmdbId.Trim();
        var effectiveStatus = string.IsNullOrWhiteSpace(request.SeriesStatus) ? "Continuing" : request.SeriesStatus.Trim();
        if (!string.IsNullOrWhiteSpace(tmdbId))
        {
            var warmed = await _tmdb.WarmShowSummaryFastAsync(
                tmdbId,
                TimeSpan.FromMilliseconds(900),
                cancellationToken).ConfigureAwait(false);
            if (!string.IsNullOrWhiteSpace(warmed?.Status))
            {
                effectiveStatus = warmed.Status;
            }
        }

        var effectiveMode = request.Mode == ShowMode.Airing && !SeriesStatusHelper.IsEnded(effectiveStatus)
            ? ShowMode.Airing
            : ShowMode.Library;

        var seriesId = Guid.NewGuid();
        var upsertReq = new UpsertShowRequestDto
        {
            Mode = effectiveMode,
            Status = ShowStatus.Active,
            Weekdays = request.Weekdays ?? new List<int>(),
            WeekdayTimeSlots = request.WeekdayTimeSlots ?? new Dictionary<int, List<DayPart>>(),
            PreferredTimeOfDay = request.PreferredTimeOfDay,
            AirOffsetDays = request.AirOffsetDays,
            RuntimeOverrideMinutes = request.RuntimeMinutes is > 0 ? request.RuntimeMinutes : 45,
            ConstrainAiringWeekdays = effectiveMode == ShowMode.Airing ? (request.Weekdays?.Count > 0) : null,
            IsExternal = true,
            ExternalTitle = title,
            ExternalService = string.IsNullOrWhiteSpace(request.Service) ? "External" : request.Service.Trim(),
            ExternalUrl = string.IsNullOrWhiteSpace(request.Url) ? null : request.Url.Trim(),
            ExternalPosterUrl = string.IsNullOrWhiteSpace(request.PosterUrl) ? null : request.PosterUrl.Trim(),
            ExternalTmdbId = tmdbId,
            ExternalCurrentSeason = Math.Max(1, request.CurrentSeason),
            ExternalCurrentEpisode = Math.Max(1, request.CurrentEpisode),
            ExternalStatus = effectiveStatus,
            ExternalNextAirDate = string.IsNullOrWhiteSpace(request.NextAirDate) ? null : request.NextAirDate.Trim()
        };

        await _store.UpdateAsync(user.Id, plan =>
        {
            ApplyUpsertShowToPlan(plan, seriesId, upsertReq, effectiveMode);
        }, cancellationToken).ConfigureAwait(false);

        return await BuildWeekPlanAsync(user, localToday, TimeSpan.Zero, reconcileAutoWaiting: false, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>
    /// Marks an external show as watched/unwatched for today, auto-advancing (or rolling back) its episode counter.
    /// </summary>
    public async Task<bool> SetExternalShowWatchedAsync(
        JellyfinUser user,
        Guid seriesId,
        bool watched,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var found = false;
        var todayIso = localToday.ToString("yyyy-MM-dd");

        await _store.UpdateAsync(user.Id, plan =>
        {
            var show = plan.Shows.FirstOrDefault(s => s.SeriesId == seriesId && s.IsExternal);
            if (show is null)
            {
                return;
            }

            found = true;
            var wasWatchedToday = string.Equals(show.ExternalLastWatchedDate, todayIso, StringComparison.Ordinal);
            if (watched)
            {
                if (!wasWatchedToday)
                {
                    show.ExternalCurrentSeason = Math.Max(1, show.ExternalCurrentSeason);
                    show.ExternalCurrentEpisode = Math.Max(1, show.ExternalCurrentEpisode) + 1;
                }

                show.ExternalLastWatchedDate = todayIso;
            }
            else
            {
                if (wasWatchedToday)
                {
                    show.ExternalCurrentEpisode = Math.Max(1, show.ExternalCurrentEpisode - 1);
                }

                show.ExternalLastWatchedDate = null;
            }
        }, cancellationToken).ConfigureAwait(false);

        return found;
    }

    private static readonly HashSet<string> BuiltInExternalServices = new(StringComparer.OrdinalIgnoreCase)
    {
        "External",
        "iVysílání",
        "BBC iPlayer",
        "Netflix",
        "Max",
        "Apple TV+",
        "Disney+",
        "YouTube"
    };

    private static void RememberCustomExternalService(WatchPlanData plan, string? serviceName)
    {
        var trimmed = serviceName?.Trim();
        if (string.IsNullOrWhiteSpace(trimmed) || BuiltInExternalServices.Contains(trimmed))
        {
            return;
        }

        plan.Preferences ??= new UserPreferences();
        plan.Preferences.CustomExternalServices ??= new List<string>();
        if (!plan.Preferences.CustomExternalServices.Any(s => string.Equals(s, trimmed, StringComparison.OrdinalIgnoreCase)))
        {
            plan.Preferences.CustomExternalServices.Add(trimmed);
        }
    }

    private Dictionary<Guid, SeriesSnapshot> GetCombinedSeriesSnapshots(
        JellyfinUser user,
        IEnumerable<TrackedShow> shows,
        DateOnly localToday)
    {
        var showList = shows.ToList();
        var libraryIds = showList.Where(s => !s.IsExternal).Select(s => s.SeriesId);
        var map = _library.GetSeriesSnapshots(user, libraryIds);
        foreach (var ext in showList.Where(s => s.IsExternal))
        {
            map[ext.SeriesId] = SeriesSnapshot.FromExternalShow(ext, localToday);
        }

        return map;
    }

    public async Task<List<LibraryShowSearchItemDto>> SearchShowsAsync(
        JellyfinUser user,
        string? query,
        int limit,
        bool unwatchedOnly = false,
        string? sortBy = null,
        int skip = 0,
        bool excludeTracked = false,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return _library.SearchSeries(user, query, limit, plan, unwatchedOnly, sortBy, skip, excludeTracked);
    }

    public async Task<List<LibraryMovieItemDto>> SearchMoviesAsync(
        JellyfinUser user,
        string? query,
        int limit,
        DateOnly localToday,
        bool unwatchedOnly = false,
        string? sortBy = null,
        int skip = 0,
        bool excludePlanned = false,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return _library.SearchMovies(user, query, limit, plan, localToday, unwatchedOnly, sortBy, skip, excludePlanned);
    }

    public bool SetSeriesPlayed(
        JellyfinUser user,
        Guid seriesId,
        bool played,
        CancellationToken cancellationToken = default)
    {
        return _library.SetSeriesPlayed(user, seriesId, played, cancellationToken);
    }

    public async Task<MoviesPlanResponseDto?> SetMoviePlayedAsync(
        JellyfinUser user,
        Guid movieId,
        bool played,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var updated = _library.SetMoviePlayed(user, movieId, played, cancellationToken);
        if (!updated)
        {
            return null;
        }

        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> GetMoviesPlanAsync(
        JellyfinUser user,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.GetAsync(user.Id, cancellationToken).ConfigureAwait(false);
        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> AddToWatchlistAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            if (movieId != Guid.Empty && data.MovieWatchlist.All(m => m.MovieId != movieId))
            {
                data.MovieWatchlist.Add(new WatchlistMovie
                {
                    MovieId = movieId,
                    AddedAtUtc = DateTime.UtcNow
                });
            }
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> RemoveFromWatchlistAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            data.MovieWatchlist.RemoveAll(m => m.MovieId == movieId);
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<MoviesPlanResponseDto> ScheduleMovieAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly targetDate,
        DateOnly localToday,
        bool? pauseEveningTvOverride = null,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            ApplyScheduleMovieToPlan(data, movieId, targetDate, localToday, pauseEveningTvOverride);
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    /// <summary>
    /// Pure mutation helper applied by ScheduleMovieAsync (exposed for unit testing).
    /// Ensures a movie can only be scheduled once at a time (rescheduling cleanly moves it instead of duplicating).
    /// </summary>
    public static void ApplyScheduleMovieToPlan(
        WatchPlanData data,
        Guid movieId,
        DateOnly targetDate,
        DateOnly localToday,
        bool? pauseEveningTvOverride = null,
        DateTime? utcNow = null)
    {
        if (movieId == Guid.Empty)
        {
            return;
        }

        data.ScheduledMovies ??= new List<ScheduledMovie>();

        // Prune expired dates older than yesterday to keep JSON tidy while preserving all future dates indefinitely.
        data.ScheduledMovies.RemoveAll(m => m.Date < localToday.AddDays(-1));

        var existingSameDate = data.ScheduledMovies.FirstOrDefault(m => m.MovieId == movieId && m.Date == targetDate);
        var addedAtUtc = existingSameDate?.AddedAtUtc ?? (utcNow ?? DateTime.UtcNow);

        // Remove any prior entries for this movie across all dates (and any same-date duplicates) before adding the target date.
        data.ScheduledMovies.RemoveAll(m => m.MovieId == movieId);

        data.ScheduledMovies.Add(new ScheduledMovie
        {
            MovieId = movieId,
            Date = targetDate,
            PauseEveningTvOverride = pauseEveningTvOverride,
            AddedAtUtc = addedAtUtc
        });
    }

    public async Task<MoviesPlanResponseDto> UnscheduleMovieAsync(
        JellyfinUser user,
        Guid movieId,
        DateOnly targetDate,
        DateOnly localToday,
        CancellationToken cancellationToken = default)
    {
        var plan = await _store.UpdateAsync(user.Id, data =>
        {
            data.ScheduledMovies.RemoveAll(m => m.MovieId == movieId && m.Date == targetDate);
        }, cancellationToken).ConfigureAwait(false);

        return BuildMoviesPlanResponse(user, plan, localToday);
    }

    public async Task<UserPreferences> UpdatePreferencesAsync(
        JellyfinUser user,
        UserPreferences preferences,
        CancellationToken cancellationToken = default)
    {
        var updated = await _store.UpdateAsync(user.Id, data =>
        {
            preferences.Normalize();
            data.Preferences = preferences;
        }, cancellationToken).ConfigureAwait(false);

        return updated.Preferences;
    }

    /// <summary>
    /// Filters scheduled movies for the Movies → Scheduled section: keeps only movies on or after
    /// localToday that have NOT been marked watched (so watched movies leave Scheduled immediately, even today).
    /// </summary>
    public static List<ScheduledMovie> FilterActiveUnwatchedScheduledMovies(
        IEnumerable<ScheduledMovie> scheduledMovies,
        IReadOnlyDictionary<Guid, MovieSnapshot> snapshots,
        DateOnly localToday)
    {
        return scheduledMovies
            .Where(s => s.Date >= localToday &&
                        snapshots.TryGetValue(s.MovieId, out var movie) &&
                        !movie.IsPlayed)
            .OrderBy(s => s.Date)
            .ThenBy(s => s.AddedAtUtc)
            .ToList();
    }

    private MoviesPlanResponseDto BuildMoviesPlanResponse(JellyfinUser user, WatchPlanData plan, DateOnly localToday)
    {
        var tomorrow = localToday.AddDays(1);
        var candidateScheduled = plan.ScheduledMovies
            .Where(s => s.Date >= localToday)
            .ToList();

        var allMovieIds = candidateScheduled.Select(s => s.MovieId)
            .Concat(plan.MovieWatchlist.Select(w => w.MovieId));
        var snapshots = _library.GetMovieSnapshots(user, allMovieIds);
        var activeScheduled = FilterActiveUnwatchedScheduledMovies(candidateScheduled, snapshots, localToday);
        var activeShowIds = plan.Shows.Where(s => s.Status == ShowStatus.Active).Select(s => s.SeriesId);
        var seriesSnapshots = _library.GetSeriesSnapshots(user, activeShowIds);
        var weekdayLoads = MovieScheduleHelper.ComputeWeekdayEveningTvLoads(plan, seriesSnapshots);
        var loadByWeekday = weekdayLoads.ToDictionary(l => l.Weekday, l => l);
        var titleMode = plan.Preferences?.TitleDisplay ?? TitleDisplayMode.Localized;

        var scheduledByMovie = activeScheduled
            .GroupBy(s => s.MovieId)
            .ToDictionary(g => g.Key, g => g.Select(x => x.Date.ToString("yyyy-MM-dd")).ToList());

        ScheduledMovieViewDto? ToScheduledView(ScheduledMovie sm)
        {
            if (!snapshots.TryGetValue(sm.MovieId, out var movie))
            {
                return null;
            }

            var weekday = (int)TimeSlotHelpers.ToIsoWeekday(sm.Date);
            loadByWeekday.TryGetValue(weekday, out var tvLoad);

            return new ScheduledMovieViewDto
            {
                MovieId = movie.MovieId,
                Date = sm.Date.ToString("yyyy-MM-dd"),
                Title = movie.GetDisplayTitle(titleMode),
                ProductionYear = movie.ProductionYear,
                RuntimeMinutes = movie.RuntimeMinutes,
                ImageTag = movie.PrimaryImageTag,
                IsPlayed = movie.IsPlayed,
                PauseEveningTvOverride = sm.PauseEveningTvOverride,
                EffectivePauseEveningTv = MovieScheduleHelper.ResolveEffectivePauseEveningTv(sm, plan.Preferences),
                EveningTvShowCount = tvLoad is null ? 0 : tvLoad.LibraryShowCount + tvLoad.AiringShowCount,
                EveningTvRuntimeMinutes = tvLoad?.TotalRuntimeMinutes ?? 0,
                EveningTvShowTitles = tvLoad?.ShowTitles.ToList() ?? new List<string>()
            };
        }

        var tonight = activeScheduled.Where(s => s.Date == localToday).Select(ToScheduledView).OfType<ScheduledMovieViewDto>().ToList();
        var tomorrowList = activeScheduled.Where(s => s.Date == tomorrow).Select(ToScheduledView).OfType<ScheduledMovieViewDto>().ToList();
        var upcoming = activeScheduled.Where(s => s.Date > tomorrow).Select(ToScheduledView).OfType<ScheduledMovieViewDto>().ToList();

        var watchlist = new List<LibraryMovieItemDto>();
        foreach (var entry in plan.MovieWatchlist.OrderByDescending(w => w.AddedAtUtc))
        {
            if (!snapshots.TryGetValue(entry.MovieId, out var movie))
            {
                continue;
            }

            watchlist.Add(new LibraryMovieItemDto
            {
                MovieId = movie.MovieId,
                Title = movie.GetDisplayTitle(titleMode),
                Name = movie.Name,
                OriginalTitle = movie.OriginalTitle,
                ProductionYear = movie.ProductionYear,
                RuntimeMinutes = movie.RuntimeMinutes,
                ImageTag = movie.PrimaryImageTag,
                IsPlayed = movie.IsPlayed,
                InWatchlist = true,
                ScheduledDates = scheduledByMovie.TryGetValue(movie.MovieId, out var dates) ? dates : new List<string>()
            });
        }

        return new MoviesPlanResponseDto
        {
            TodayDate = localToday.ToString("yyyy-MM-dd"),
            TomorrowDate = tomorrow.ToString("yyyy-MM-dd"),
            DefaultMovieEveningBehavior = plan.Preferences?.MovieEveningBehavior ?? MovieEveningBehavior.PauseEveningTv,
            WeekdayTvEveningLoads = weekdayLoads,
            Tonight = tonight,
            Tomorrow = tomorrowList,
            Upcoming = upcoming,
            Watchlist = watchlist
        };
    }
}
