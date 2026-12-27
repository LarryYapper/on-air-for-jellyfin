package dev.onair

import dev.onair.data.PlaybackMode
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
    fun buildMoonfinAndFindroidUris_matchExactDeepLinkSchemes() {
        assertEquals(
            "moonfin://play?id=ep-99&userId=usr-2",
            ExternalPlayerLauncher.buildMoonfinUri("ep-99", "usr-2"),
        )
        assertEquals(
            "moonfin://play?id=ep-99",
            ExternalPlayerLauncher.buildMoonfinUri("ep-99", null),
        )
        assertEquals(
            "jellyfin://item/mv-55",
            ExternalPlayerLauncher.buildFindroidUri("mv-55"),
        )
    }

    @Test
    fun selectDefaultPlaybackChoice_tvDefaultsToWholphinWhenInstalledOtherwiseExoPlayer() {
        val tvWithWholphin = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = true,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_WHOLPHIN, ExternalPlayerLauncher.CLIENT_MOONFIN),
        )
        assertEquals(PlaybackMode.WHOLPHIN, tvWithWholphin.mode)
        assertEquals(ExternalPlayerLauncher.CLIENT_WHOLPHIN, tvWithWholphin.preferredClientId)

        val tvWithoutWholphin = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = true,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_VLC),
        )
        assertEquals(PlaybackMode.INTEGRATED, tvWithoutWholphin.mode)

        val phoneWithWholphin = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = false,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_WHOLPHIN, ExternalPlayerLauncher.CLIENT_MPV),
        )
        assertEquals(PlaybackMode.INTEGRATED, phoneWithWholphin.mode)
    }

    @Test
    fun knownClientsRegistry_includesAllRequiredJellyfinClientsAndExternalPlayers() {
        val allPackages = ExternalPlayerLauncher.ALL_KNOWN_CLIENTS.flatMap { it.packages }.toSet()
        val expected = listOf(
            "com.github.damontecres.wholphin",
            "org.moonfin.androidtv",
            "org.jellyfin.androidtv",
            "org.jellyfin.mobile",
            "dev.jdtech.jellyfin",
            "com.fredrikburmester.streamyfin",
            "is.xyz.mpv",
            "org.videolan.vlc",
            "org.courville.nova",
            "com.brouken.player",
            "com.mxtech.videoplayer.pro",
            "com.mxtech.videoplayer.ad",
        )
        expected.forEach { pkg ->
            assertTrue("Missing package $pkg in ALL_KNOWN_CLIENTS", pkg in allPackages)
        }
    }

    @Test
    fun externalPlayerResult_completionThresholdUsesNinetyPercent() {
        assertFalse(ExternalPlayerReturnResult(positionMs = 89_000L, durationMs = 100_000L).isConsideredCompleted())
        assertTrue(ExternalPlayerReturnResult(positionMs = 90_000L, durationMs = 100_000L).isConsideredCompleted())
        assertFalse(ExternalPlayerReturnResult(positionMs = null, durationMs = 100_000L).isConsideredCompleted())
    }
}
