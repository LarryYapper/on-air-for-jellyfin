package dev.onair

import dev.onair.data.DayPlanItem
import dev.onair.playback.TvChannelSync
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class TvChannelSyncTest {
    @Test
    fun buildAndParsePlayDeepLinkUri_roundTripsItemId() {
        val uri = TvChannelSync.buildPlayDeepLinkUri("abc-123-def")
        assertEquals("onair://play?itemId=abc-123-def", uri)
        assertEquals("abc-123-def", TvChannelSync.parsePlayItemIdFromString(uri))
        assertNull(TvChannelSync.parsePlayItemIdFromString("onair://home"))
        assertNull(TvChannelSync.parsePlayItemIdFromString("https://example.com"))
    }

    @Test
    fun buildProgramDescription_formatsEpisodeAndMovieMetadata() {
        val ep = DayPlanItem(
            kind = "episode",
            dayPart = "morning",
            itemId = "ep-1",
            title = "Severance",
            episodeCode = "S02E05",
            runtimeMinutes = 48,
        )
        assertEquals("Morning · S02E05 · 48m", TvChannelSync.buildProgramDescription(ep))

        val mv = DayPlanItem(
            kind = "movie",
            dayPart = "evening",
            itemId = "mv-1",
            title = "Arrival",
            runtimeMinutes = 116,
            isCompleted = true,
        )
        assertEquals("Tonight's Movie · 1h 56m · Watched", TvChannelSync.buildProgramDescription(mv))
    }
}
