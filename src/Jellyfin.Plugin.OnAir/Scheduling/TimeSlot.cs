using System.Text.Json;
using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Serializes enums as camelCase strings consistently across ASP.NET Core MVC and JSON file persistence.
/// </summary>
public sealed class CamelCaseStringEnumConverter : JsonStringEnumConverter
{
    public CamelCaseStringEnumConverter()
        : base(JsonNamingPolicy.CamelCase)
    {
    }
}

/// <summary>
/// ISO-8601 weekday (Monday = 1 .. Sunday = 7).
/// </summary>
public enum IsoWeekday
{
    Monday = 1,
    Tuesday = 2,
    Wednesday = 3,
    Thursday = 4,
    Friday = 5,
    Saturday = 6,
    Sunday = 7
}

/// <summary>
/// Part of the day for scheduling shows.
/// </summary>
[JsonConverter(typeof(CamelCaseStringEnumConverter))]
public enum DayPart
{
    Morning = 0,
    Afternoon = 1,
    Evening = 2
}

/// <summary>
/// Pure helper methods for ISO weekdays, day parts, and viewer-local time windows.
/// </summary>
public static class TimeSlotHelpers
{
    public static readonly IReadOnlyList<IsoWeekday> AllWeekdays =
    [
        IsoWeekday.Monday,
        IsoWeekday.Tuesday,
        IsoWeekday.Wednesday,
        IsoWeekday.Thursday,
        IsoWeekday.Friday,
        IsoWeekday.Saturday,
        IsoWeekday.Sunday
    ];

    public static readonly IReadOnlyList<DayPart> OrderedDayParts =
    [
        DayPart.Morning,
        DayPart.Afternoon,
        DayPart.Evening
    ];

    public static IsoWeekday ToIsoWeekday(DateOnly date)
    {
        return ToIsoWeekday(date.DayOfWeek);
    }

    public static IsoWeekday ToIsoWeekday(DayOfWeek dayOfWeek)
    {
        return dayOfWeek == DayOfWeek.Sunday
            ? IsoWeekday.Sunday
            : (IsoWeekday)(int)dayOfWeek;
    }

    public static IsoWeekday ShiftIsoWeekday(IsoWeekday weekday, int offsetDays)
    {
        var zeroBased = (((int)weekday - 1 + offsetDays) % 7 + 7) % 7;
        return (IsoWeekday)(zeroBased + 1);
    }

    public static DateOnly GetIsoWeekStart(DateOnly date)
    {
        var iso = (int)ToIsoWeekday(date);
        return date.AddDays(-(iso - 1));
    }

    public static DateOnly ToLocalDate(DateTime utcTimestamp, int tzOffsetMinutes)
    {
        var utc = utcTimestamp.Kind == DateTimeKind.Utc
            ? utcTimestamp
            : DateTime.SpecifyKind(utcTimestamp, DateTimeKind.Utc);
        var local = utc.AddMinutes(tzOffsetMinutes);
        return DateOnly.FromDateTime(local);
    }

    /// <summary>
    /// Computes the active part of day given the viewer's local hour (0-23) and configured window starts.
    /// Hours before MorningStartHour roll over to Evening (late-night viewing).
    /// </summary>
    public static DayPart GetActiveDayPart(int localHour, int morningStartHour, int afternoonStartHour, int eveningStartHour)
    {
        var h = ((localHour % 24) + 24) % 24;
        if (h >= eveningStartHour || h < morningStartHour)
        {
            return DayPart.Evening;
        }

        if (h >= afternoonStartHour)
        {
            return DayPart.Afternoon;
        }

        return DayPart.Morning;
    }

    public static string FormatEpisodeCode(int seasonNumber, int episodeNumber)
    {
        return $"S{seasonNumber:D2}E{episodeNumber:D2}";
    }

    public static bool IsValidIsoWeekday(int weekday) => weekday is >= 1 and <= 7;
}
