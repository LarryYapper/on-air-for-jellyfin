package dev.onair

import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.playback.ExternalPlayerReturnResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ExternalPlayerLauncherTest {
    @Test
    fun buildWholphinUri_includesItemServerUserAndResumePosition() {
        val uri = ExternalPlayerLauncher.buildWholphinUri(
            itemId = "ep-123",
            serverId = "srv-1",
            userId = "usr-9",
            positionMs = 45_000L,
        )
        assertEquals("wholphin://play?itemId=ep-123&serverId=srv-1&userId=usr-9&position=45000", uri)
    }

    @Test
    fun buildWholphinUri_omitsTinyPositionAndBlanks() {
        val uri = ExternalPlayerLauncher.buildWholphinUri(
            itemId = "mv-77",
            serverId = "",
            userId = null,
            positionMs = 500L,
        )
        assertEquals("wholphin://play?itemId=mv-77", uri)
    }

    @Test
    fun externalPlayerResult_completionThresholdUsesNinetyPercent() {
        assertFalse(ExternalPlayerReturnResult(positionMs = 89_000L, durationMs = 100_000L).isConsideredCompleted())
        assertTrue(ExternalPlayerReturnResult(positionMs = 90_000L, durationMs = 100_000L).isConsideredCompleted())
        assertFalse(ExternalPlayerReturnResult(positionMs = null, durationMs = 100_000L).isConsideredCompleted())
    }
}
