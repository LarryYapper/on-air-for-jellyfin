package dev.onair

import dev.onair.data.LanguagePrefs
import dev.onair.data.MediaTrackOption
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LanguagePrefsTest {
    private val sampleAudio = listOf(
        MediaTrackOption(index = 1, label = "Japanese (AAC)", language = "jpn", codec = "aac"),
        MediaTrackOption(index = 2, label = "English (AAC)", language = "eng", codec = "aac"),
        MediaTrackOption(index = 3, label = "Czech (AC3)", language = "cze", codec = "ac3"),
    )

    private val sampleSubs = listOf(
        MediaTrackOption(index = 4, label = "English", language = "en", codec = "subrip", vttUrl = "http://srv/4.vtt"),
        MediaTrackOption(index = 5, label = "Čeština", language = "cs", codec = "subrip", vttUrl = "http://srv/5.vtt"),
        MediaTrackOption(index = 6, label = "German (PGS)", language = "ger", codec = "pgssub", vttUrl = null),
    )

    @Test
    fun `original audio keeps server default track`() {
        val picked = LanguagePrefs.pickPreferredAudioIndex(sampleAudio, "original", serverDefaultIndex = 1)
        assertEquals(1, picked)
    }

    @Test
    fun `specific audio language matches ISO aliases`() {
        val picked = LanguagePrefs.pickPreferredAudioIndex(sampleAudio, "ces", serverDefaultIndex = 1)
        assertEquals(3, picked)
    }

    @Test
    fun `subtitle off disables auto subtitles even when server has default`() {
        val picked = LanguagePrefs.pickPreferredSubtitleIndex(sampleSubs, "off", serverDefaultIndex = 4)
        assertNull(picked)
    }

    @Test
    fun `specific subtitle language matches aliases and prefers vtt`() {
        val picked = LanguagePrefs.pickPreferredSubtitleIndex(sampleSubs, "ces", serverDefaultIndex = 4)
        assertEquals(5, picked)
        val pickedPgs = LanguagePrefs.pickPreferredSubtitleIndex(sampleSubs, "deu", serverDefaultIndex = 4)
        assertEquals(6, pickedPgs)
    }

    @Test
    fun `mpv language list and matchesLanguageCode handle aliases`() {
        assertEquals("ces,cze,cs", LanguagePrefs.mpvLanguageList("ces"))
        assertEquals("", LanguagePrefs.mpvLanguageList("original"))
        assertEquals("", LanguagePrefs.mpvLanguageList("off"))
        assertTrue(LanguagePrefs.matchesLanguageCode("cs-CZ", "ces"))
        assertFalse(LanguagePrefs.matchesLanguageCode("eng", "original"))
    }
}
