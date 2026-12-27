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
    fun catalogDescriptorsForDevice_neverIncludesTvOnlyAppsOnPhone() {
        val phoneCatalog = ExternalPlayerLauncher.catalogDescriptorsForDevice(isTv = false)
        val phoneIds = phoneCatalog.map { it.id }.toSet()
        assertFalse("Wholphin must NEVER appear on Android Phone", ExternalPlayerLauncher.CLIENT_WHOLPHIN in phoneIds)
        assertTrue(phoneCatalog.none { it.isTvOnly })
        assertTrue(ExternalPlayerLauncher.CLIENT_MPV in phoneIds)
        assertTrue(ExternalPlayerLauncher.CLIENT_VLC in phoneIds)
        assertTrue(ExternalPlayerLauncher.CLIENT_NOVA in phoneIds)
        assertTrue(ExternalPlayerLauncher.CLIENT_JUST_PLAYER in phoneIds)

        val tvCatalog = ExternalPlayerLauncher.catalogDescriptorsForDevice(isTv = true)
        assertEquals(ExternalPlayerLauncher.CLIENT_WHOLPHIN, tvCatalog.first().id)
        assertTrue(tvCatalog.any { it.id == ExternalPlayerLauncher.CLIENT_MPV })
        assertTrue(tvCatalog.any { it.id == ExternalPlayerLauncher.CLIENT_VLC })
        assertTrue(tvCatalog.none { it.id == ExternalPlayerLauncher.CLIENT_MX_FREE })
    }

    @Test
    fun selectDefaultPlaybackChoice_picksBestVerifiedExternalPlayerPerDevice() {
        // Android TV with Wholphin installed -> Wholphin default
        val tvWithWholphin = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = true,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_WHOLPHIN, ExternalPlayerLauncher.CLIENT_VLC),
        )
        assertEquals(PlaybackMode.WHOLPHIN, tvWithWholphin.mode)
        assertEquals(ExternalPlayerLauncher.CLIENT_WHOLPHIN, tvWithWholphin.preferredClientId)

        // Android TV without Wholphin, with VLC installed -> External VLC
        val tvWithVlc = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = true,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_VLC),
        )
        assertEquals(PlaybackMode.EXTERNAL, tvWithVlc.mode)
        assertEquals(ExternalPlayerLauncher.CLIENT_VLC, tvWithVlc.preferredClientId)
        assertEquals("org.videolan.vlc", tvWithVlc.externalPackage)

        // Android TV with no external players -> Built-in ExoPlayer
        val tvNone = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = true,
            installedClientIds = emptySet(),
        )
        assertEquals(PlaybackMode.INTEGRATED, tvNone.mode)

        // Android Phone with Wholphin + mpv -> ignores Wholphin, picks mpv!
        val phoneWithMpv = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = false,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_WHOLPHIN, ExternalPlayerLauncher.CLIENT_MPV),
        )
        assertEquals(PlaybackMode.EXTERNAL, phoneWithMpv.mode)
        assertEquals(ExternalPlayerLauncher.CLIENT_MPV, phoneWithMpv.preferredClientId)
        assertEquals("is.xyz.mpv", phoneWithMpv.externalPackage)

        // Android Phone with only Wholphin (TV-only) -> ignores it, falls back to Built-in ExoPlayer
        val phoneOnlyWholphin = ExternalPlayerLauncher.selectDefaultPlaybackChoice(
            isTv = false,
            installedClientIds = setOf(ExternalPlayerLauncher.CLIENT_WHOLPHIN),
        )
        assertEquals(PlaybackMode.INTEGRATED, phoneOnlyWholphin.mode)
    }

    @Test
    fun knownClientsRegistry_containsOnlyVerifiedPlaybackPackages() {
        val allPackages = ExternalPlayerLauncher.ALL_KNOWN_CLIENTS.flatMap { it.packages }.toSet()
        listOf(
            "com.github.damontecres.wholphin",
            "is.xyz.mpv",
            "org.videolan.vlc",
            "org.courville.nova",
            "com.brouken.player",
            "com.mxtech.videoplayer.pro",
            "com.mxtech.videoplayer.ad",
        ).forEach { pkg ->
            assertTrue("Missing verified package $pkg", pkg in allPackages)
        }
        // Broken third-party Jellyfin clients without working playback intents must not be listed
        assertFalse("org.moonfin.androidtv" in allPackages)
        assertFalse("dev.jdtech.jellyfin" in allPackages)
        assertFalse("com.fredrikburmester.streamyfin" in allPackages)
        assertFalse("org.jellyfin.mobile" in allPackages)
        assertFalse("org.jellyfin.androidtv" in allPackages)
    }

    @Test
    fun externalPlayerResult_completionThresholdUsesNinetyPercent() {
        assertFalse(ExternalPlayerReturnResult(positionMs = 89_000L, durationMs = 100_000L).isConsideredCompleted())
        assertTrue(ExternalPlayerReturnResult(positionMs = 90_000L, durationMs = 100_000L).isConsideredCompleted())
        assertFalse(ExternalPlayerReturnResult(positionMs = null, durationMs = 100_000L).isConsideredCompleted())
    }
}
