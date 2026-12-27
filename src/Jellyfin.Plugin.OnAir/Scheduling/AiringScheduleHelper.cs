using Jellyfin.Plugin.OnAir.Models;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Represents a candidate episode (from Jellyfin library and/or TMDB) mapped to its effective scheduled watch date.
/// </summary>
public sealed record ResolvedAiringEpisode(
    int SeasonNumber,
    int EpisodeNumber,
    DateOnly AirDate,
    DateOnly EffectiveReleaseDate,
    DateOnly ScheduledDate,
    IReadOnlyList<DayPart> Slots,
    EpisodeSnapshot? LibraryEpisode,
    string? Title,
    int? RuntimeMinutes);

/// <summary>
/// Pure helper shared by WeekGridResolver and DayPlanResolver for Airing Mode scheduling.
/// </summary>
public static class AiringScheduleHelper
{
    /// <summary>
    /// Merges Jellyfin regular-season episodes and optional TMDB episode dates into a unified, sorted list.
    /// </summary>
    public static IReadOnlyList<ResolvedAiringEpisode> ResolveAiringEpisodes(
        TrackedShow show,
        SeriesSnapshot series,
        TmdbShowInfo? tmdbInfo)
    {
        var merged = new Dictionary<(int Season, int Episode), (DateOnly AirDate, EpisodeSnapshot? Ep, string? Title, int? Runtime)>();

        // 1. Seed from TMDB episodes (if available).
        if (tmdbInfo is not null)
        {
            foreach (var ep in EnumerateTmdbEpisodes(tmdbInfo))
            {
                if (ep.SeasonNumber <= 0 || ep.EpisodeNumber <= 0)
                {
                    continue;
                }

                merged[(ep.SeasonNumber, ep.EpisodeNumber)] = (ep.AirDate, null, ep.Name, ep.RuntimeMinutes);
            }
        }

        // 2. Overlay Jellyfin library episodes (authoritative for EpisodeId, IsPlayed, and local availability).
        foreach (var ep in series.Episodes)
        {
            if (ep.SeasonNumber <= 0 || ep.EpisodeNumber <= 0)
            {
                continue;
            }

            var key = (ep.SeasonNumber, ep.EpisodeNumber);
            if (ep.PremiereDate.HasValue)
            {
                merged[key] = (
                    ep.PremiereDate.Value,
                    ep,
                    !string.IsNullOrWhiteSpace(ep.Name) ? ep.Name : (merged.TryGetValue(key, out var existing) ? existing.Title : null),
                    ep.RuntimeMinutes ?? (merged.TryGetValue(key, out var ex) ? ex.Runtime : null));
            }
            else if (merged.TryGetValue(key, out var tmdbEntry))
            {
                merged[key] = (
                    tmdbEntry.AirDate,
                    ep,
                    !string.IsNullOrWhiteSpace(ep.Name) ? ep.Name : tmdbEntry.Title,
                    ep.RuntimeMinutes ?? tmdbEntry.Runtime);
            }
        }

        var normalizedWeekdays = show.GetNormalizedWeekdays();
        var offsetDays = Math.Clamp(show.AirOffsetDays, 0, 3);

        var results = new List<ResolvedAiringEpisode>(merged.Count);
        foreach (var kvp in merged.OrderBy(k => k.Value.AirDate).ThenBy(k => k.Key.Season).ThenBy(k => k.Key.Episode))
        {
            var (season, episode) = kvp.Key;
            var (airDate, libEp, title, runtime) = kvp.Value;
            var effectiveRelease = airDate.AddDays(offsetDays);

            DateOnly scheduledDate;
            IReadOnlyList<DayPart> slots;

            if (normalizedWeekdays.Count == 0)
            {
                // Immediate mode: watch on effectiveRelease in PreferredTimeOfDay.
                scheduledDate = effectiveRelease;
                slots = [show.PreferredTimeOfDay];
            }
            else
            {
                // Constrained mode: first preferred weekday on or after effectiveRelease.
                scheduledDate = FindFirstPreferredDateOnOrAfter(effectiveRelease, normalizedWeekdays);
                var scheduledDay = TimeSlotHelpers.ToIsoWeekday(scheduledDate);
                slots = show.GetSlotsForWeekday(scheduledDay);
            }

            results.Add(new ResolvedAiringEpisode(
                season,
                episode,
                airDate,
                effectiveRelease,
                scheduledDate,
                slots,
                libEp,
                title,
                runtime));
        }

        return results;
    }

    public static DateOnly FindFirstPreferredDateOnOrAfter(
        DateOnly effectiveRelease,
        IReadOnlyList<IsoWeekday> preferredWeekdays)
    {
        for (var delta = 0; delta < 7; delta++)
        {
            var candidate = effectiveRelease.AddDays(delta);
            var iso = TimeSlotHelpers.ToIsoWeekday(candidate);
            if (preferredWeekdays.Contains(iso))
            {
                return candidate;
            }
        }

        return effectiveRelease;
    }

    public static (DateOnly? NextAirDate, string? NextEpisodeCode) FindNextUpcomingEpisode(
        IReadOnlyList<ResolvedAiringEpisode> episodes,
        TmdbShowInfo? tmdbInfo,
        DateOnly afterDate)
    {
        var nextFromList = episodes
            .Where(e => e.AirDate > afterDate || e.ScheduledDate > afterDate)
            .OrderBy(e => e.AirDate)
            .ThenBy(e => e.SeasonNumber)
            .ThenBy(e => e.EpisodeNumber)
            .FirstOrDefault();

        if (nextFromList is not null)
        {
            return (nextFromList.AirDate, TimeSlotHelpers.FormatEpisodeCode(nextFromList.SeasonNumber, nextFromList.EpisodeNumber));
        }

        if (tmdbInfo?.NextEpisodeToAir is { } tmdbNext && tmdbNext.AirDate > afterDate)
        {
            return (tmdbNext.AirDate, TimeSlotHelpers.FormatEpisodeCode(tmdbNext.SeasonNumber, tmdbNext.EpisodeNumber));
        }

        return (null, null);
    }

    public static (IsoWeekday Weekday, DayPart DayPart) ResolveHiatusFallbackSlot(
        TrackedShow show,
        IReadOnlyList<ResolvedAiringEpisode> episodes,
        DateOnly? nextAirDate,
        DateOnly localToday,
        IReadOnlyList<IsoWeekday>? seriesAirDays = null)
    {
        var offset = Math.Clamp(show.AirOffsetDays, 0, 3);
        var normalizedWeekdays = show.GetNormalizedWeekdays();

        var mostRecentPast = episodes
            .Where(e => e.AirDate <= localToday)
            .OrderByDescending(e => e.AirDate)
            .ThenByDescending(e => e.SeasonNumber)
            .ThenByDescending(e => e.EpisodeNumber)
            .FirstOrDefault();

        if (normalizedWeekdays.Count > 0)
        {
            IsoWeekday targetDay;
            if (nextAirDate.HasValue)
            {
                var scheduled = FindFirstPreferredDateOnOrAfter(nextAirDate.Value.AddDays(offset), normalizedWeekdays);
                targetDay = TimeSlotHelpers.ToIsoWeekday(scheduled);
            }
            else if (mostRecentPast is not null)
            {
                var scheduled = FindFirstPreferredDateOnOrAfter(mostRecentPast.AirDate.AddDays(offset), normalizedWeekdays);
                targetDay = TimeSlotHelpers.ToIsoWeekday(scheduled);
            }
            else if (seriesAirDays is { Count: > 0 })
            {
                var shiftedAirDay = TimeSlotHelpers.ShiftIsoWeekday(seriesAirDays[0], offset);
                targetDay = FindFirstPreferredWeekdayOnOrAfter(shiftedAirDay, normalizedWeekdays);
            }
            else
            {
                targetDay = normalizedWeekdays[0];
            }

            var firstSlot = show.GetSlotsForWeekday(targetDay)[0];
            return (targetDay, firstSlot);
        }

        if (nextAirDate.HasValue)
        {
            var projected = nextAirDate.Value.AddDays(offset);
            return (TimeSlotHelpers.ToIsoWeekday(projected), show.PreferredTimeOfDay);
        }

        if (mostRecentPast is not null)
        {
            var projected = mostRecentPast.AirDate.AddDays(offset);
            return (TimeSlotHelpers.ToIsoWeekday(projected), show.PreferredTimeOfDay);
        }

        if (seriesAirDays is { Count: > 0 })
        {
            var shiftedAirDay = TimeSlotHelpers.ShiftIsoWeekday(seriesAirDays[0], offset);
            return (shiftedAirDay, show.PreferredTimeOfDay);
        }

        return (IsoWeekday.Monday, show.PreferredTimeOfDay);
    }

    private static IsoWeekday FindFirstPreferredWeekdayOnOrAfter(
        IsoWeekday startWeekday,
        IReadOnlyList<IsoWeekday> preferredWeekdays)
    {
        for (var delta = 0; delta < 7; delta++)
        {
            var candidate = TimeSlotHelpers.ShiftIsoWeekday(startWeekday, delta);
            if (preferredWeekdays.Contains(candidate))
            {
                return candidate;
            }
        }

        return preferredWeekdays[0];
    }

    private static IEnumerable<TmdbEpisodeInfo> EnumerateTmdbEpisodes(TmdbShowInfo info)
    {
        foreach (var ep in info.RecentAndUpcomingEpisodes)
        {
            yield return ep;
        }

        if (info.LastEpisodeToAir is not null)
        {
            yield return info.LastEpisodeToAir;
        }

        if (info.NextEpisodeToAir is not null)
        {
            yield return info.NextEpisodeToAir;
        }
    }
}
