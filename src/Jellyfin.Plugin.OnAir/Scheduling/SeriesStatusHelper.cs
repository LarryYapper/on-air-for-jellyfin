namespace Jellyfin.Plugin.OnAir.Scheduling;

/// <summary>
/// Pure helper for determining whether a TV series has ended or is continuing
/// across Jellyfin SeriesStatus and optional TMDB status metadata.
/// </summary>
public static class SeriesStatusHelper
{
    public static bool IsEnded(string? jellyfinStatus, string? tmdbStatus = null)
    {
        if (string.Equals(jellyfinStatus, "Ended", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        if (string.Equals(tmdbStatus, "Ended", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(tmdbStatus, "Canceled", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(tmdbStatus, "Cancelled", StringComparison.OrdinalIgnoreCase))
        {
            return true;
        }

        return false;
    }

    public static bool IsContinuing(string? jellyfinStatus, string? tmdbStatus = null)
    {
        if (IsEnded(jellyfinStatus, tmdbStatus))
        {
            return false;
        }

        return string.Equals(jellyfinStatus, "Continuing", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(tmdbStatus, "Returning Series", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(tmdbStatus, "In Production", StringComparison.OrdinalIgnoreCase) ||
               string.Equals(tmdbStatus, "Pilot", StringComparison.OrdinalIgnoreCase);
    }
}
