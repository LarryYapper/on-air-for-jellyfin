package dev.onair.playback

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import dev.onair.data.PlaybackMode
import java.net.URLEncoder

enum class PlayerCategory {
    JELLYFIN_CLIENT,
    EXTERNAL_VIDEO,
}

data class PlaybackClientDescriptor(
    val id: String,
    val displayName: String,
    val packages: List<String>,
    val category: PlayerCategory,
    val tvRecommended: Boolean,
    val phoneRecommended: Boolean,
    val description: String,
    val installHint: String,
)

data class DetectedClientOption(
    val descriptor: PlaybackClientDescriptor,
    val installedPackage: String?,
) {
    val isInstalled: Boolean get() = installedPackage != null
}

data class InstalledPlayerOption(
    val packageName: String,
    val displayName: String,
)

data class DefaultPlaybackChoice(
    val mode: PlaybackMode,
    val preferredClientId: String = "",
    val externalPackage: String = "",
)

data class ExternalPlayerReturnResult(
    val positionMs: Long?,
    val durationMs: Long?,
) {
    fun isConsideredCompleted(): Boolean {
        val pos = positionMs ?: return false
        val dur = durationMs ?: return false
        return dur > 0L && (pos.toDouble() / dur.toDouble()) >= 0.90
    }
}

object ExternalPlayerLauncher {
    const val WHOLPHIN_ACTION_PLAYBACK = "com.github.damontecres.wholphin.PLAYBACK"

    const val CLIENT_WHOLPHIN = "wholphin"
    const val CLIENT_MOONFIN = "moonfin"
    const val CLIENT_JELLYFIN_TV = "jellyfin_tv"
    const val CLIENT_JELLYFIN_MOBILE = "jellyfin_mobile"
    const val CLIENT_FINDROID = "findroid"
    const val CLIENT_STREAMYFIN = "streamyfin"
    const val CLIENT_MPV = "mpv"
    const val CLIENT_VLC = "vlc"
    const val CLIENT_NOVA = "nova"
    const val CLIENT_JUST_PLAYER = "just_player"
    const val CLIENT_MX_PRO = "mx_pro"
    const val CLIENT_MX_FREE = "mx_free"

    private val WHOLPHIN_PACKAGES = listOf(
        "com.github.damontecres.wholphin",
        "com.github.damontecres.wholphin.debug",
    )

    val ALL_KNOWN_CLIENTS: List<PlaybackClientDescriptor> = listOf(
        // Jellyfin Native Clients
        PlaybackClientDescriptor(
            id = CLIENT_WHOLPHIN,
            displayName = "Wholphin",
            packages = WHOLPHIN_PACKAGES,
            category = PlayerCategory.JELLYFIN_CLIENT,
            tvRecommended = true,
            phoneRecommended = false,
            description = "Default Android TV handoff via wholphin://play — native HDR/Dolby Vision, MPV/ExoPlayer, and instant Jellyfin sync.",
            installHint = "Recommended on Android TV — Install from GitHub (damontecres/Wholphin)",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_MOONFIN,
            displayName = "Moonfin",
            packages = listOf("org.moonfin.androidtv"),
            category = PlayerCategory.JELLYFIN_CLIENT,
            tvRecommended = true,
            phoneRecommended = false,
            description = "Hands off directly via moonfin://play with user profile context for seamless Android TV playback.",
            installHint = "Recommended — Install from Play Store / GitHub (Moonfin-Client)",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_JELLYFIN_TV,
            displayName = "Official Jellyfin TV",
            packages = listOf("org.jellyfin.androidtv"),
            category = PlayerCategory.JELLYFIN_CLIENT,
            tvRecommended = true,
            phoneRecommended = false,
            description = "Opens the item in the official Jellyfin Android TV app (org.jellyfin.androidtv).",
            installHint = "Recommended — Install from Google Play Store",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_JELLYFIN_MOBILE,
            displayName = "Official Jellyfin Mobile",
            packages = listOf("org.jellyfin.mobile"),
            category = PlayerCategory.JELLYFIN_CLIENT,
            tvRecommended = false,
            phoneRecommended = true,
            description = "Opens the item inside the official Jellyfin Mobile app (org.jellyfin.mobile).",
            installHint = "Recommended — Install from Google Play Store / F-Droid",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_FINDROID,
            displayName = "Findroid",
            packages = listOf("dev.jdtech.jellyfin"),
            category = PlayerCategory.JELLYFIN_CLIENT,
            tvRecommended = false,
            phoneRecommended = true,
            description = "Opens directly via jellyfin://item/<id> in Findroid's lightweight native client.",
            installHint = "Recommended — Install from Play Store / GitHub (jarnedemeulemeester/findroid)",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_STREAMYFIN,
            displayName = "Streamyfin",
            packages = listOf("com.fredrikburmester.streamyfin"),
            category = PlayerCategory.JELLYFIN_CLIENT,
            tvRecommended = false,
            phoneRecommended = true,
            description = "Launches Streamyfin for Jellyfin mobile streaming and downloads.",
            installHint = "Recommended — Install from Play Store / GitHub (streamyfin)",
        ),

        // External Direct-Stream Video Players
        PlaybackClientDescriptor(
            id = CLIENT_MPV,
            displayName = "mpv-android",
            packages = listOf("is.xyz.mpv"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            tvRecommended = true,
            phoneRecommended = true,
            description = "Direct-plays MKV/ASS/Dolby streams via mpv with resume position returned to Jellyfin.",
            installHint = "Recommended — Install from Play Store / GitHub (mpv-android)",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_VLC,
            displayName = "VLC",
            packages = listOf("org.videolan.vlc"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            tvRecommended = true,
            phoneRecommended = true,
            description = "Plays the direct Jellyfin video stream in VLC and reports resume progress on return.",
            installHint = "Recommended — Install from Play Store",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_NOVA,
            displayName = "Nova Video Player",
            packages = listOf("org.courville.nova"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            tvRecommended = true,
            phoneRecommended = true,
            description = "Hardware-accelerated Android TV & phone video player with direct stream handoff.",
            installHint = "Install from Play Store / GitHub",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_JUST_PLAYER,
            displayName = "Just (Video) Player",
            packages = listOf("com.brouken.player"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            tvRecommended = true,
            phoneRecommended = true,
            description = "Minimal ExoPlayer-based player with HDR10+/Dolby Vision & AFR support.",
            installHint = "Install from Play Store / GitHub",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_MX_PRO,
            displayName = "MX Player Pro",
            packages = listOf("com.mxtech.videoplayer.pro"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            tvRecommended = false,
            phoneRecommended = true,
            description = "Direct-stream playback in MX Player Pro with resume return.",
            installHint = "Install from Play Store",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_MX_FREE,
            displayName = "MX Player",
            packages = listOf("com.mxtech.videoplayer.ad"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            tvRecommended = false,
            phoneRecommended = true,
            description = "Direct-stream playback in MX Player with resume return.",
            installHint = "Install from Play Store",
        ),
    )

    fun descriptorById(id: String): PlaybackClientDescriptor? =
        ALL_KNOWN_CLIENTS.firstOrNull { it.id == id }

    /**
     * Pure first-launch default engine selector (unit-testable):
     * - Android TV: automatically prefers Wholphin when installed; otherwise Built-in ExoPlayer
     *   (keeping Moonfin / Official Jellyfin TV / external players ready as 1-tap detected options).
     * - Android Phone: defaults to Built-in ExoPlayer (fast, zero-friction, built-in subtitles).
     */
    fun selectDefaultPlaybackChoice(
        isTv: Boolean,
        installedClientIds: Set<String>,
    ): DefaultPlaybackChoice {
        if (isTv) {
            if (CLIENT_WHOLPHIN in installedClientIds) {
                return DefaultPlaybackChoice(
                    mode = PlaybackMode.WHOLPHIN,
                    preferredClientId = CLIENT_WHOLPHIN,
                )
            }
            return DefaultPlaybackChoice(mode = PlaybackMode.INTEGRATED)
        }
        return DefaultPlaybackChoice(mode = PlaybackMode.INTEGRATED)
    }

    fun detectAllClients(context: Context): List<DetectedClientOption> {
        val pm = context.packageManager
        return ALL_KNOWN_CLIENTS.map { desc ->
            val foundPkg = desc.packages.firstOrNull { isPackageInstalled(pm, it) }
            DetectedClientOption(descriptor = desc, installedPackage = foundPkg)
        }
    }

    fun detectInstalledExternalPlayers(context: Context): List<InstalledPlayerOption> {
        return detectAllClients(context)
            .filter { it.descriptor.category == PlayerCategory.EXTERNAL_VIDEO && it.isInstalled }
            .map { InstalledPlayerOption(it.installedPackage!!, it.descriptor.displayName) }
    }

    fun findInstalledWholphinPackage(context: Context): String? {
        val pm = context.packageManager
        return WHOLPHIN_PACKAGES.firstOrNull { isPackageInstalled(pm, it) }
    }

    fun isWholphinInstalled(context: Context): Boolean = findInstalledWholphinPackage(context) != null

    fun buildWholphinUri(
        itemId: String,
        serverId: String? = null,
        userId: String? = null,
        positionMs: Long = 0L,
    ): String {
        val params = mutableListOf("itemId=$itemId")
        if (!serverId.isNullOrBlank()) params.add("serverId=$serverId")
        if (!userId.isNullOrBlank()) params.add("userId=$userId")
        if (positionMs > 2000L) params.add("position=$positionMs")
        return "wholphin://play?${params.joinToString("&")}"
    }

    fun buildMoonfinUri(
        itemId: String,
        userId: String? = null,
    ): String {
        val params = mutableListOf("id=$itemId")
        if (!userId.isNullOrBlank()) params.add("userId=$userId")
        return "moonfin://play?${params.joinToString("&")}"
    }

    fun buildFindroidUri(itemId: String): String = "jellyfin://item/$itemId"

    fun buildWholphinIntent(
        context: Context,
        itemId: String,
        serverId: String? = null,
        userId: String? = null,
        positionMs: Long = 0L,
    ): Intent {
        val uriStr = buildWholphinUri(itemId, serverId, userId, positionMs)
        val pkg = findInstalledWholphinPackage(context)
        return Intent(WHOLPHIN_ACTION_PLAYBACK, Uri.parse(uriStr)).apply {
            if (pkg != null) {
                setPackage(pkg)
            }
            putExtra("itemId", itemId)
            if (!serverId.isNullOrBlank()) putExtra("serverId", serverId)
            if (!userId.isNullOrBlank()) putExtra("userId", userId)
            if (positionMs > 2000L) putExtra("position", positionMs)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun buildMoonfinIntent(
        itemId: String,
        userId: String? = null,
    ): Intent {
        return Intent(Intent.ACTION_VIEW, Uri.parse(buildMoonfinUri(itemId, userId))).apply {
            setPackage("org.moonfin.androidtv")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun buildFindroidIntent(itemId: String): Intent {
        return Intent(Intent.ACTION_VIEW, Uri.parse(buildFindroidUri(itemId))).apply {
            setPackage("dev.jdtech.jellyfin")
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    /**
     * Builds an ordered list of candidate Intents for a Jellyfin client handoff (primary deep link, then fallback launch).
     */
    fun buildJellyfinClientIntents(
        context: Context,
        clientId: String,
        itemId: String,
        title: String = "",
        baseUrl: String = "",
        serverId: String? = null,
        userId: String? = null,
        positionMs: Long = 0L,
    ): List<Intent> {
        val pm = context.packageManager
        val list = mutableListOf<Intent>()
        when (clientId) {
            CLIENT_WHOLPHIN -> {
                list.add(buildWholphinIntent(context, itemId, serverId, userId, positionMs))
                val pkg = findInstalledWholphinPackage(context)
                list.add(
                    Intent(Intent.ACTION_VIEW, Uri.parse(buildWholphinUri(itemId, serverId, userId, positionMs))).apply {
                        if (pkg != null) setPackage(pkg)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                )
            }

            CLIENT_MOONFIN -> {
                list.add(buildMoonfinIntent(itemId, userId))
                list.add(
                    Intent(Intent.ACTION_VIEW, Uri.parse("moonfin://item?id=$itemId")).apply {
                        setPackage("org.moonfin.androidtv")
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                )
                pm.getLaunchIntentForPackage("org.moonfin.androidtv")?.let { list.add(it) }
            }

            CLIENT_JELLYFIN_TV -> {
                val startup = ComponentName(
                    "org.jellyfin.androidtv",
                    "org.jellyfin.androidtv.ui.startup.StartupActivity",
                )
                list.add(
                    Intent(Intent.ACTION_VIEW, Uri.parse(itemId)).apply {
                        component = startup
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                )
                if (title.isNotBlank()) {
                    list.add(
                        Intent(Intent.ACTION_SEARCH).apply {
                            component = startup
                            putExtra("query", title)
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                    )
                }
                pm.getLaunchIntentForPackage("org.jellyfin.androidtv")?.let { list.add(it) }
            }

            CLIENT_JELLYFIN_MOBILE -> {
                if (baseUrl.isNotBlank()) {
                    val encId = URLEncoder.encode(itemId, "UTF-8")
                    val detailsUrl = if (!serverId.isNullOrBlank()) {
                        "${baseUrl.trimEnd('/')}/web/index.html#!/details?id=$encId&serverId=${URLEncoder.encode(serverId, "UTF-8")}"
                    } else {
                        "${baseUrl.trimEnd('/')}/web/index.html#!/details?id=$encId"
                    }
                    list.add(
                        Intent(Intent.ACTION_VIEW, Uri.parse(detailsUrl)).apply {
                            setPackage("org.jellyfin.mobile")
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                    )
                }
                pm.getLaunchIntentForPackage("org.jellyfin.mobile")?.let { list.add(it) }
            }

            CLIENT_FINDROID -> {
                list.add(buildFindroidIntent(itemId))
                pm.getLaunchIntentForPackage("dev.jdtech.jellyfin")?.let { list.add(it) }
            }

            CLIENT_STREAMYFIN -> {
                list.add(
                    Intent(Intent.ACTION_VIEW, Uri.parse("streamyfin://item/$itemId")).apply {
                        setPackage("com.fredrikburmester.streamyfin")
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                )
                pm.getLaunchIntentForPackage("com.fredrikburmester.streamyfin")?.let { list.add(it) }
            }
        }
        return list
    }

    fun buildExternalVideoIntent(
        streamUrl: String,
        title: String,
        startPositionMs: Long,
        targetPackage: String?,
    ): Intent {
        val intent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(Uri.parse(streamUrl), "video/*")
            putExtra("title", title)
            putExtra("return_result", true)
            if (startPositionMs > 2000L) {
                putExtra("position", startPositionMs.toInt())
                putExtra("from_start", false)
            }
            if (!targetPackage.isNullOrBlank()) {
                setPackage(targetPackage)
            }
        }
        return if (targetPackage.isNullOrBlank()) {
            Intent.createChooser(intent, "Play with…")
        } else {
            intent
        }
    }

    fun parseExternalPlayerResult(data: Intent?): ExternalPlayerReturnResult {
        if (data == null || data.extras == null) {
            return ExternalPlayerReturnResult(null, null)
        }
        val extras = data.extras!!
        val pos = extractLongExtra(extras, listOf("position", "extra_position"))
        val dur = extractLongExtra(extras, listOf("duration", "extra_duration"))
        return ExternalPlayerReturnResult(pos, dur)
    }

    private fun extractLongExtra(bundle: android.os.Bundle, keys: List<String>): Long? {
        for (key in keys) {
            if (!bundle.containsKey(key)) continue
            @Suppress("DEPRECATION")
            val raw = bundle.get(key)
            when (raw) {
                is Long -> if (raw >= 0L) return raw
                is Int -> if (raw >= 0) return raw.toLong()
            }
        }
        return null
    }

    private fun isPackageInstalled(pm: PackageManager, pkg: String): Boolean {
        return try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                pm.getPackageInfo(pkg, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                pm.getPackageInfo(pkg, 0)
            }
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
    }
}
