package dev.onair.data

data class LanguageOption(
    val code: String,
    val label: String,
)

object LanguagePrefs {
    const val AUDIO_ORIGINAL = "original"
    const val SUBTITLE_OFF = "off"

    val AUDIO_LANGUAGE_OPTIONS: List<LanguageOption> = listOf(
        LanguageOption(AUDIO_ORIGINAL, "Original audio track (Default)"),
        LanguageOption("eng", "English"),
        LanguageOption("ces", "Czech (Čeština)"),
        LanguageOption("slk", "Slovak (Slovenčina)"),
        LanguageOption("deu", "German (Deutsch)"),
        LanguageOption("fra", "French (Français)"),
        LanguageOption("spa", "Spanish (Español)"),
        LanguageOption("pol", "Polish (Polski)"),
        LanguageOption("ita", "Italian (Italiano)"),
        LanguageOption("jpn", "Japanese (日本語)"),
        LanguageOption("kor", "Korean (한국어)"),
    )

    val SUBTITLE_LANGUAGE_OPTIONS: List<LanguageOption> = listOf(
        LanguageOption(SUBTITLE_OFF, "Off (No auto subtitles)"),
        LanguageOption("eng", "English"),
        LanguageOption("ces", "Czech (Čeština)"),
        LanguageOption("slk", "Slovak (Slovenčina)"),
        LanguageOption("deu", "German (Deutsch)"),
        LanguageOption("fra", "French (Français)"),
        LanguageOption("spa", "Spanish (Español)"),
        LanguageOption("pol", "Polish (Polski)"),
        LanguageOption("ita", "Italian (Italiano)"),
        LanguageOption("jpn", "Japanese (日本語)"),
        LanguageOption("kor", "Korean (한국어)"),
    )

    private val LANGUAGE_ALIASES: Map<String, List<String>> = mapOf(
        "eng" to listOf("eng", "en", "english"),
        "ces" to listOf("ces", "cze", "cs", "czech", "čeština", "cestina"),
        "slk" to listOf("slk", "slo", "sk", "slovak", "slovenčina", "slovencina"),
        "deu" to listOf("deu", "ger", "de", "german", "deutsch"),
        "fra" to listOf("fra", "fre", "fr", "french", "français", "francais"),
        "spa" to listOf("spa", "es", "spanish", "español", "espanol"),
        "pol" to listOf("pol", "pl", "polish", "polski"),
        "ita" to listOf("ita", "it", "italian", "italiano"),
        "jpn" to listOf("jpn", "ja", "japanese"),
        "kor" to listOf("kor", "ko", "korean"),
    )

    fun normalizeAudioCode(code: String?): String {
        val trimmed = code?.trim()?.lowercase().orEmpty()
        return trimmed.ifBlank { AUDIO_ORIGINAL }
    }

    fun normalizeSubtitleCode(code: String?): String {
        val trimmed = code?.trim()?.lowercase().orEmpty()
        return trimmed.ifBlank { SUBTITLE_OFF }
    }

    fun audioLabel(code: String?): String {
        val norm = normalizeAudioCode(code)
        return AUDIO_LANGUAGE_OPTIONS.firstOrNull { it.code == norm }?.label ?: norm.uppercase()
    }

    fun subtitleLabel(code: String?): String {
        val norm = normalizeSubtitleCode(code)
        return SUBTITLE_LANGUAGE_OPTIONS.firstOrNull { it.code == norm }?.label ?: norm.uppercase()
    }

    fun isoAliases(code: String?): List<String> {
        val norm = code?.trim()?.lowercase().orEmpty()
        if (norm.isBlank() || norm == AUDIO_ORIGINAL || norm == SUBTITLE_OFF) return emptyList()
        return (LANGUAGE_ALIASES[norm] ?: listOf(norm)).filter { it.length <= 3 }
    }

    fun mpvLanguageList(code: String?): String = isoAliases(code).joinToString(",")

    fun matchesLanguageCode(
        trackLanguage: String?,
        preferredCode: String?,
        trackLabel: String? = null,
    ): Boolean {
        val pref = preferredCode?.trim()?.lowercase().orEmpty()
        if (pref.isBlank() || pref == AUDIO_ORIGINAL || pref == SUBTITLE_OFF) return false
        val aliases = LANGUAGE_ALIASES[pref] ?: listOf(pref)
        val lang = trackLanguage?.trim()?.lowercase().orEmpty()
        if (lang.isNotEmpty() && aliases.any { a -> lang == a || lang.startsWith("$a-") || lang.startsWith("${a}_") }) {
            return true
        }
        val label = trackLabel?.trim()?.lowercase().orEmpty()
        if (label.isNotEmpty() && aliases.any { a -> a.length >= 4 && label.contains(a) }) {
            return true
        }
        return false
    }

    fun pickPreferredAudioIndex(
        tracks: List<MediaTrackOption>,
        preferredLanguage: String?,
        serverDefaultIndex: Int?,
    ): Int? {
        if (tracks.isEmpty()) return serverDefaultIndex
        val pref = normalizeAudioCode(preferredLanguage)
        if (pref != AUDIO_ORIGINAL) {
            val matched = tracks.firstOrNull { matchesLanguageCode(it.language, pref, it.label) }
            if (matched != null) return matched.index
        }
        return serverDefaultIndex ?: tracks.firstOrNull()?.index
    }

    fun pickPreferredSubtitleIndex(
        tracks: List<MediaTrackOption>,
        preferredLanguage: String?,
        serverDefaultIndex: Int?,
    ): Int? {
        val pref = normalizeSubtitleCode(preferredLanguage)
        if (pref == SUBTITLE_OFF) {
            return null
        }
        val matchedWithVtt = tracks.firstOrNull {
            !it.vttUrl.isNullOrBlank() && matchesLanguageCode(it.language, pref, it.label)
        }
        if (matchedWithVtt != null) return matchedWithVtt.index
        val matchedAny = tracks.firstOrNull { matchesLanguageCode(it.language, pref, it.label) }
        if (matchedAny != null) return matchedAny.index
        return serverDefaultIndex
    }
}
