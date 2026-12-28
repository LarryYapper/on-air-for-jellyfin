package dev.onair

import dev.onair.data.UpdateChecker
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdateCheckerTest {
    @Test
    fun parseSemver_handlesPrefixesAndPrereleaseSuffixes() {
        assertEquals(listOf(2, 1, 0), UpdateChecker.parseSemver("v2.1.0"))
        assertEquals(listOf(2, 10, 3), UpdateChecker.parseSemver("2.10.3-rc1"))
        assertEquals(listOf(3, 0, 0), UpdateChecker.parseSemver("V3"))
        assertEquals(listOf(0, 0, 0), UpdateChecker.parseSemver(""))
    }

    @Test
    fun isNewerVersion_comparesSemanticVersionsAccurately() {
        assertTrue(UpdateChecker.isNewerVersion("v2.2.0", "2.1.0"))
        assertTrue(UpdateChecker.isNewerVersion("v2.1.1", "2.1.0"))
        assertTrue(UpdateChecker.isNewerVersion("v2.10.0", "2.2.9"))
        assertTrue(UpdateChecker.isNewerVersion("v3.0.0", "2.9.9"))

        assertFalse(UpdateChecker.isNewerVersion("v2.1.0", "2.1.0"))
        assertFalse(UpdateChecker.isNewerVersion("v2.0.9", "2.1.0"))
        assertFalse(UpdateChecker.isNewerVersion("1.9.9", "2.1.0"))
    }

    @Test
    fun parseReleaseUpdate_picksOnAirAndroidApkWhenNewer() {
        val releaseJson = """
            {
              "tag_name": "v2.2.0",
              "body": "Bug fixes and faster TV navigation.",
              "html_url": "https://github.com/LarryYapper/on-air-for-jellyfin/releases/tag/v2.2.0",
              "assets": [
                {
                  "name": "OnAir-Windows-x64.zip",
                  "size": 52000000,
                  "browser_download_url": "https://example.com/OnAir-Windows-x64.zip"
                },
                {
                  "name": "OnAir-Android.apk",
                  "size": 18500000,
                  "browser_download_url": "https://example.com/OnAir-Android.apk"
                }
              ]
            }
        """.trimIndent()

        val update = UpdateChecker.parseReleaseUpdate(releaseJson, currentVersion = "2.1.0")
        assertNotNull(update)
        assertEquals("2.2.0", update!!.versionName)
        assertEquals("https://example.com/OnAir-Android.apk", update.apkDownloadUrl)
        assertEquals(18500000L, update.assetSizeBytes)

        // Already up-to-date returns null
        assertNull(UpdateChecker.parseReleaseUpdate(releaseJson, currentVersion = "2.2.0"))
        assertNull(UpdateChecker.parseReleaseUpdate(releaseJson, currentVersion = "2.3.0"))
    }

    @Test
    fun parseMinServerPluginVersion_andGating_onlyFlagWhenServerIsBehindRequiredMinimum() {
        val commentNotes = "UI polish\n<!-- onair:min-server-plugin=2.8.0 -->"
        assertEquals("2.8.0", UpdateChecker.parseMinServerPluginVersion(commentNotes))
        assertEquals("2.9.0", UpdateChecker.parseMinServerPluginVersion("Min-Server-Plugin: v2.9.0"))
        assertNull(UpdateChecker.parseMinServerPluginVersion("Client-only bug fixes."))

        // Client 2.8.1 requiring server 2.8.0 -> server 2.8.0 does NOT need update
        assertFalse(UpdateChecker.needsServerPluginUpdate("2.8.0", "2.8.0"))
        assertFalse(UpdateChecker.needsServerPluginUpdate("2.8.0", "2.8.1"))
        // Server 2.7.3 is strictly older than 2.8.0 -> DOES need update
        assertTrue(UpdateChecker.needsServerPluginUpdate("2.8.0", "2.7.3"))
        // Missing/null -> never false-alarm
        assertFalse(UpdateChecker.needsServerPluginUpdate(null, "2.7.3"))
        assertFalse(UpdateChecker.needsServerPluginUpdate("2.8.0", null))
    }
}
