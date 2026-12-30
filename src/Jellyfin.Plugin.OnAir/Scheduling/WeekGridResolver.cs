using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Pure resolver that maps all Active shows onto the 7x3 Weekly TV Planner matrix
/// and computes hiatus status and per-cell duration budgets.
/// </summary>
public static class WeekGridResolver
{
    public static WeekPlanResponseDto Resolve(
        WatchPlanData plan,
        IReadOnlyDictionary<Guid, SeriesSnapshot> seriesById,
        IReadOnlyDictionary<string, TmdbShowInfo> tmdbById,
        DateOnly localToday,
        bool tmdbConfigured,
        IReadOnlyDictionary<Guid, MovieSnapshot>? moviesById = null)
    {
        var prefs = plan.Preferences ?? new UserPreferences();
        prefs.Normalize();

        var weekStart = TimeSlotHelpers.GetIsoWeekStart(localToday);
        var weekEnd = weekStart.AddDays(6);

        // Initialize all 21 (7 x 3) cells deterministically.
        var cellMap = new Dictionary<(IsoWeekday Day, DayPart Part), WeekCellDto>(21);
        foreach (var day in TimeSlotHelpers.AllWeekdays)
        {
            foreach (var part in TimeSlotHelpers.OrderedDayParts)
            {
                cellMap[(day, part)] = new WeekCellDto
                {
                    Weekday = (int)day,
                    DayPart = part,
                    BudgetMinutes = GetBudgetForDayPart(prefs.SlotBudgets, part),
                    TotalRuntimeMinutes = 0,
                    Entries = new List<WeekGridEntryDto>()
                };
            }
        }

        var activeShowViews = new List<TrackedShowViewDto>();

        foreach (var show in plan.Shows.Where(s => s.Status == ShowStatus.Active))
        {
            if (!seriesById.TryGetValue(show.SeriesId, out var series))
            {
                continue;
            }

            TmdbShowInfo? tmdbInfo = null;
            if (!string.IsNullOrWhiteSpace(series.TmdbId))
            {
                tmdbById.TryGetValue(series.TmdbId, out tmdbInfo);
            }

            var displayTitle = series.GetDisplayTitle(prefs.TitleDisplay);
            var effectiveRuntime = show.RuntimeOverrideMinutes is > 0
                ? show.RuntimeOverrideMinutes.Value
                : series.DefaultEpisodeRuntimeMinutes;

            var isHiatus = false;
            DateOnly? nextAirDate = null;
            string? nextEpisodeCode = null;

            if (show.Mode == ShowMode.Library)
            {
                DateOnly? manualNextAir = show.IsExternal && DateOnly.TryParse(show.ExternalNextAirDate, out var parsedNextAir)
                    ? parsedNextAir
                    : null;
                var isOnBreakThisWeek = manualNextAir.HasValue && manualNextAir.Value > weekEnd;
                if (manualNextAir.HasValue && manualNextAir.Value > localToday)
                {
                    nextAirDate = manualNextAir;
                }

                var weekdays = show.GetNormalizedWeekdays();
                foreach (var day in weekdays)
                {
                    var dayDate = weekStart.AddDays((int)day - 1);
                    var slotOnBreak = isOnBreakThisWeek || (manualNextAir.HasValue && dayDate < manualNextAir.Value);
                    if (slotOnBreak)
                    {
                        isHiatus = true;
                    }

                    foreach (var part in show.GetSlotsForWeekday(day))
                    {
                        var entry = new WeekGridEntryDto
                        {
                            SeriesId = show.SeriesId,
                            Title = displayTitle,
                            ImageTag = series.PrimaryImageTag,
                            Mode = ShowMode.Library,
                            Weekday = (int)day,
                            DayPart = part,
                            EffectiveRuntimeMinutes = effectiveRuntime,
                            IsHiatus = slotOnBreak,
                            NextAirDate = nextAirDate?.ToString("yyyy-MM-dd"),
                            IsExternal = series.IsExternal,
                            ExternalService = series.ExternalService,
                            ExternalUrl = series.ExternalUrl,
                            ExternalPosterUrl = series.ExternalPosterUrl
                        };

                        var cell = cellMap[(day, part)];
                        cell.Entries.Add(entry);
                        if (!slotOnBreak)
                        {
                            cell.TotalRuntimeMinutes += effectiveRuntime;
                        }
                    }
                }
            }
            else
            {
                // Airing mode
                var airingEpisodes = AiringScheduleHelper.ResolveAiringEpisodes(show, series, tmdbInfo);
                (nextAirDate, nextEpisodeCode) = AiringScheduleHelper.FindNextUpcomingEpisode(airingEpisodes, tmdbInfo, localToday);

                var thisWeekEpisodes = airingEpisodes
                    .Where(e => e.ScheduledDate >= weekStart && e.ScheduledDate <= weekEnd)
                    .ToList();

                if (thisWeekEpisodes.Count > 0)
                {
                    isHiatus = false;

                    // Group by scheduled date so multi-episode drops on the same day render one clean tile per slot.
                    foreach (var dateGroup in thisWeekEpisodes.GroupBy(e => e.ScheduledDate))
                    {
                        var primaryEp = dateGroup
                            .OrderBy(e => e.LibraryEpisode?.IsPlayed == true ? 1 : 0)
                            .ThenBy(e => e.SeasonNumber)
                            .ThenBy(e => e.EpisodeNumber)
                            .First();

                        var day = TimeSlotHelpers.ToIsoWeekday(dateGroup.Key);
                        var epRuntime = show.RuntimeOverrideMinutes is > 0
                            ? show.RuntimeOverrideMinutes.Value
                            : (primaryEp.RuntimeMinutes is > 0 ? primaryEp.RuntimeMinutes.Value : effectiveRuntime);

                        var epCode = dateGroup.Count() > 1
                            ? $"{TimeSlotHelpers.FormatEpisodeCode(primaryEp.SeasonNumber, primaryEp.EpisodeNumber)} +{dateGroup.Count() - 1}"
                            : TimeSlotHelpers.FormatEpisodeCode(primaryEp.SeasonNumber, primaryEp.EpisodeNumber);

                        foreach (var part in primaryEp.Slots)
                        {
                            var entry = new WeekGridEntryDto
                            {
                                SeriesId = show.SeriesId,
                                Title = displayTitle,
                                ImageTag = series.PrimaryImageTag,
                                Mode = ShowMode.Airing,
                                Weekday = (int)day,
                                DayPart = part,
                                EffectiveRuntimeMinutes = epRuntime,
                                IsHiatus = false,
                                NextAirDate = nextAirDate?.ToString("yyyy-MM-dd"),
                                EpisodeCode = epCode,
                                AirDate = primaryEp.AirDate.ToString("yyyy-MM-dd"),
                                IsExternal = series.IsExternal,
                                ExternalService = series.ExternalService,
                                ExternalUrl = series.ExternalUrl,
                                ExternalPosterUrl = series.ExternalPosterUrl
                            };

                            var cell = cellMap[(day, part)];
                            cell.Entries.Add(entry);
                            cell.TotalRuntimeMinutes += epRuntime;
                        }
                    }
                }
                else
                {
                    // Hiatus: place muted tile on fallback slot, excluded from cell TotalRuntimeMinutes.
                    isHiatus = true;
                    var (fallbackDay, fallbackPart) = AiringScheduleHelper.ResolveHiatusFallbackSlot(
                        show,
                        airingEpisodes,
                        nextAirDate,
                        localToday,
                        series.AirDays);

                    var entry = new WeekGridEntryDto
                    {
                        SeriesId = show.SeriesId,
                        Title = displayTitle,
                        ImageTag = series.PrimaryImageTag,
                        Mode = ShowMode.Airing,
                        Weekday = (int)fallbackDay,
                        DayPart = fallbackPart,
                        EffectiveRuntimeMinutes = effectiveRuntime,
                        IsHiatus = true,
                        NextAirDate = nextAirDate?.ToString("yyyy-MM-dd"),
                        IsExternal = series.IsExternal,
                        ExternalService = series.ExternalService,
                        ExternalUrl = series.ExternalUrl,
                        ExternalPosterUrl = series.ExternalPosterUrl
                    };

                    cellMap[(fallbackDay, fallbackPart)].Entries.Add(entry);
                }
            }

            activeShowViews.Add(new TrackedShowViewDto
            {
                SeriesId = show.SeriesId,
                Title = displayTitle,
                Name = series.Name,
                OriginalTitle = series.OriginalTitle,
                ProductionYear = series.ProductionYear,
                ImageTag = series.PrimaryImageTag,
                Mode = show.Mode,
                Status = show.Status,
                Weekdays = show.GetNormalizedWeekdays().Select(d => (int)d).ToList(),
                WeekdayTimeSlots = show.WeekdayTimeSlots.ToDictionary(k => k.Key, v => v.Value.ToList()),
                PreferredTimeOfDay = show.PreferredTimeOfDay,
                AirOffsetDays = Math.Clamp(show.AirOffsetDays, 0, 3),
                DefaultRuntimeMinutes = series.DefaultEpisodeRuntimeMinutes,
                RuntimeOverrideMinutes = show.RuntimeOverrideMinutes,
                EffectiveRuntimeMinutes = effectiveRuntime,
                IsEnded = SeriesStatusHelper.IsEnded(series.SeriesStatus, tmdbInfo?.Status),
                SeriesStatus = series.SeriesStatus,
                IsHiatus = isHiatus,
                NextAirDate = nextAirDate?.ToString("yyyy-MM-dd"),
                NextEpisodeCode = nextEpisodeCode,
                WaitingReason = show.WaitingReason,
                AddedAtUtc = show.AddedAtUtc,
                WaitingSinceUtc = show.WaitingSinceUtc,
                IsExternal = series.IsExternal,
                ExternalService = series.ExternalService,
                ExternalUrl = series.ExternalUrl,
                ExternalPosterUrl = series.ExternalPosterUrl,
                ExternalTmdbId = show.ExternalTmdbId,
                ExternalCurrentSeason = Math.Max(1, show.ExternalCurrentSeason),
                ExternalCurrentEpisode = Math.Max(1, show.ExternalCurrentEpisode),
                ExternalNextAirDate = show.ExternalNextAirDate
            });
        }

        // Deterministic ordering inside each cell: non-hiatus first (Airing then Library, then alphabetical), hiatus last.
        foreach (var cell in cellMap.Values)
        {
            cell.Entries.Sort((a, b) =>
            {
                var hiatusCmp = a.IsHiatus.CompareTo(b.IsHiatus);
                if (hiatusCmp != 0) return hiatusCmp;
                var modeCmp = (b.Mode == ShowMode.Airing).CompareTo(a.Mode == ShowMode.Airing);
                if (modeCmp != 0) return modeCmp;
                return StringComparer.OrdinalIgnoreCase.Compare(a.Title, b.Title);
            });
        }

        // Attach movies scheduled in the current ISO week onto their weekday's Evening cell
        // without altering recurring TV slot budgets or daily TV totals.
        if (moviesById is not null && plan.ScheduledMovies is { Count: > 0 })
        {
            var weekMovies = plan.ScheduledMovies
                .Where(m => m.Date >= weekStart && m.Date <= weekEnd)
                .OrderBy(m => m.Date)
                .ThenBy(m => m.AddedAtUtc);

            foreach (var sm in weekMovies)
            {
                if (!moviesById.TryGetValue(sm.MovieId, out var movie))
                {
                    continue;
                }

                var day = TimeSlotHelpers.ToIsoWeekday(sm.Date);
                var cell = cellMap[(day, prefs.DefaultMovieDayPart)];
                var effectivePause = MovieScheduleHelper.ResolveEffectivePauseEveningTv(sm, prefs);

                cell.ScheduledMovies.Add(new WeekMovieEntryDto
                {
                    MovieId = movie.MovieId,
                    Date = sm.Date.ToString("yyyy-MM-dd"),
                    Title = movie.GetDisplayTitle(prefs.TitleDisplay),
                    ProductionYear = movie.ProductionYear,
                    RuntimeMinutes = movie.RuntimeMinutes,
                    ImageTag = movie.PrimaryImageTag,
                    IsPlayed = movie.IsPlayed,
                    EffectivePauseEveningTv = effectivePause
                });

                if (effectivePause)
                {
                    cell.HasMoviePause = true;
                }
            }
        }

        var waitingShows = WaitingShelfResolver.Resolve(plan, seriesById, tmdbById, localToday);

        var daySummaries = TimeSlotHelpers.AllWeekdays.Select(day =>
        {
            var totalMin = TimeSlotHelpers.OrderedDayParts.Sum(p => cellMap[(day, p)].TotalRuntimeMinutes);
            var limitMin = prefs.DailyBudgets.GetLimitForWeekday(day);
            return new WeekDaySummaryDto
            {
                Weekday = (int)day,
                TotalRuntimeMinutes = totalMin,
                DailyBudgetMinutes = limitMin,
                IsOverBudget = limitMin > 0 && totalMin > limitMin
            };
        }).ToList();

        return new WeekPlanResponseDto
        {
            LocalDate = localToday.ToString("yyyy-MM-dd"),
            WeekStartDate = weekStart.ToString("yyyy-MM-dd"),
            WeekEndDate = weekEnd.ToString("yyyy-MM-dd"),
            CurrentIsoWeekday = (int)TimeSlotHelpers.ToIsoWeekday(localToday),
            Cells = TimeSlotHelpers.AllWeekdays
                .SelectMany(d => TimeSlotHelpers.OrderedDayParts.Select(p => cellMap[(d, p)]))
                .ToList(),
            DaySummaries = daySummaries,
            ActiveShows = activeShowViews,
            WaitingShows = waitingShows,
            HasWaitingNewSeason = waitingShows.Any(w => w.HasNewSeasonAvailable),
            Preferences = prefs,
            TmdbConfigured = tmdbConfigured
        };
    }

    public static int GetBudgetForDayPart(SlotBudgetPreferences budgets, DayPart part) => part switch
    {
        DayPart.Morning => budgets.Morning,
        DayPart.Afternoon => budgets.Afternoon,
        DayPart.Evening => budgets.Evening,
        _ => budgets.Evening
    };
}
