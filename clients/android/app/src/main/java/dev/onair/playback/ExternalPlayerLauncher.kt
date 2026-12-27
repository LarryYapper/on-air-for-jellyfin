package dev.onair.playback

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import dev.onair.data.PlaybackMode

enum class PlayerCategory {
    JELLYFIN_CLIENT,
    EXTERNAL_VIDEO,
}

data class PlaybackClientDescriptor(
    val id: String,
    val displayName: String,
    val packages: List<String>,
    val category: PlayerCategory,
    val supportedOnTv: Boolean,
    val supportedOnPhone: Boolean,
    val tvRecommended: Boolean,
    val phoneRecommended: Boolean,
    val priorityRank: Int,
    val description: String,
    val installHint: String,
) {
    val isTvOnly: Boolean get() = supportedOnTv && !supportedOnPhone
}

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
    const val CLIENT_MPV = "mpv"
    const val CLIENT_VLC = "vlc"
    const val CLIENT_NOVA = "nova"
    const val CLIENT_JUST_PLAYER = "just_player"
    const val CLIENT_MX_PRO = "mx_pro"
    const val CLIENT_MX_FREE = "mx_free"

    /**
     * Honest explanation surfaced in Settings / Setup Wizard for why third-party Jellyfin client apps
     * without a verified external stream-launch API are not listed as broken handoff targets.
     */
    const val UNSUPPORTED_CLIENTS_EXPLAINER =
        "Official Jellyfin, Findroid, Streamyfin, and Moonfin do not expose a reliable external playback API by item ID. " +
            "For rock-solid external playback with automatic Jellyfin resume sync, use Wholphin (Android TV) or a direct-stream player like mpv-android, VLC, Nova, or Just Player."

    private val WHOLPHIN_PACKAGES = listOf(
        "com.github.damontecres.wholphin",
        "com.github.damontecres.wholphin.debug",
    )

    /**
     * Verified external playback targets ONLY:
     * - Wholphin on Android TV (verified wholphin://play intent + Jellyfin sync)
     * - Direct-stream video players on Phone & TV (ACTION_VIEW video MIME + direct Jellyfin stream URL + ActivityResult resume sync)
     */
    val ALL_KNOWN_CLIENTS: List<PlaybackClientDescriptor> = listOf(
        PlaybackClientDescriptor(
            id = CLIENT_WHOLPHIN,
            displayName = "Wholphin",
            packages = WHOLPHIN_PACKAGES,
            category = PlayerCategory.JELLYFIN_CLIENT,
            supportedOnTv = true,
            supportedOnPhone = false,
            tvRecommended = true,
            phoneRecommended = false,
            priorityRank = 1,
            description = "Default Android TV player via wholphin://play — native HDR/Dolby Vision, MPV/ExoPlayer, and instant Jellyfin sync.",
            installHint = "Recommended on Android TV — Install from GitHub (damontecres/Wholphin)",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_MPV,
            displayName = "mpv-android",
            packages = listOf("is.xyz.mpv"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            supportedOnTv = true,
            supportedOnPhone = true,
            tvRecommended = true,
            phoneRecommended = true,
            priorityRank = 2,
            description = "Direct-plays MKV/HDR/ASS subtitles via mpv and returns resume position to Jellyfin automatically.",
            installHint = "Recommended — Install from Play Store / GitHub (mpv-android)",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_VLC,
            displayName = "VLC",
            packages = listOf("org.videolan.vlc"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            supportedOnTv = true,
            supportedOnPhone = true,
            tvRecommended = true,
            phoneRecommended = true,
            priorityRank = 3,
            description = "Plays virtually any codec directly from Jellyfin and syncs watch progress when you return.",
            installHint = "Recommended — Install from Play Store",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_NOVA,
            displayName = "Nova Video Player",
            packages = listOf("org.courville.nova"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            supportedOnTv = true,
            supportedOnPhone = true,
            tvRecommended = true,
            phoneRecommended = true,
            priorityRank = 4,
            description = "Hardware-accelerated Android TV & Phone player with clean direct-stream handoff.",
            installHint = "Recommended — Install from Play Store / GitHub",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_JUST_PLAYER,
            displayName = "Just (Video) Player",
            packages = listOf("com.brouken.player"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            supportedOnTv = true,
            supportedOnPhone = true,
            tvRecommended = true,
            phoneRecommended = true,
            priorityRank = 5,
            description = "Lightweight ExoPlayer-based player with HDR10+/Dolby Vision & frame-rate matching.",
            installHint = "Install from Play Store / GitHub",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_MX_PRO,
            displayName = "MX Player Pro",
            packages = listOf("com.mxtech.videoplayer.pro"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            supportedOnTv = false,
            supportedOnPhone = true,
            tvRecommended = false,
            phoneRecommended = true,
            priorityRank = 6,
            description = "Direct-stream playback in MX Player Pro with resume return.",
            installHint = "Install from Play Store",
        ),
        PlaybackClientDescriptor(
            id = CLIENT_MX_FREE,
            displayName = "MX Player",
            packages = listOf("com.mxtech.videoplayer.ad"),
            category = PlayerCategory.EXTERNAL_VIDEO,
            supportedOnTv = false,
            supportedOnPhone = true,
            tvRecommended = false,
            phoneRecommended = true,
            priorityRank = 7,
            description = "Direct-stream playback in MX Player with resume return.",
            installHint = "Install from Play Store",
        ),
    )

    fun descriptorById(id: String): PlaybackClientDescriptor? =
        ALL_KNOWN_CLIENTS.firstOrNull { it.id == id }

    /**
     * Returns the Google Play Store HTTPS URL for a Play Store distributed player,
     * or GitHub Releases URL for sideloaded TV-only apps like Wholphin.
     */
    fun buildInstallWebUrl(descriptor: PlaybackClientDescriptor): String {
        if (descriptor.id == CLIENT_WHOLPHIN) {
            return "https://github.com/damontecres/Wholphin/releases"
        }
        val pkg = descriptor.packages.firstOrNull().orEmpty()
        return if (pkg.isNotBlank()) {
            "https://play.google.com/store/apps/details?id=$pkg"
        } else {
            "https://play.google.com/store"
        }
    }

    /**
     * Opens the Google Play Store app directly (`market://details?id=...`) on Android Phone,
     * falling back cleanly to the HTTPS Play Store (or GitHub) link in the browser.
     */
    fun openInstallPage(context: Context, descriptor: PlaybackClientDescriptor) {
        val pkg = descriptor.packages.firstOrNull().orEmpty()
        if (descriptor.id != CLIENT_WHOLPHIN && pkg.isNotBlank()) {
            val marketIntent = Intent(Intent.ACTION_VIEW, Uri.parse("market://details?id=$pkg")).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            if (runCatching { context.startActivity(marketIntent) }.isSuccess) {
                return
            }
        }
        val webIntent = Intent(Intent.ACTION_VIEW, Uri.parse(buildInstallWebUrl(descriptor))).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        runCatching { context.startActivity(webIntent) }
    }

    /**
     * Pure platform filter (unit-testable): NEVER includes TV-only apps (like Wholphin) on Android Phone.
     */
    fun catalogDescriptorsForDevice(isTv: Boolean): List<PlaybackClientDescriptor> =
        ALL_KNOWN_CLIENTS
            .filter { if (isTv) it.supportedOnTv else it.supportedOnPhone }
            .sortedBy { it.priorityRank }

    /**
     * Detects ONLY clients/players supported on this device (`isTv = true` vs `isTv = false`),
     * sorted with installed apps first (in priority order) followed by recommended installs.
     */
    fun getCatalogForDevice(context: Context, isTv: Boolean): List<DetectedClientOption> {
        val pm = context.packageManager
        return catalogDescriptorsForDevice(isTv)
            .map { desc ->
                val foundPkg = desc.packages.firstOrNull { isPackageInstalled(pm, it) }
                DetectedClientOption(descriptor = desc, installedPackage = foundPkg)
            }
            .sortedWith(
                compareByDescending<DetectedClientOption> { it.isInstalled }
                    .thenBy { it.descriptor.priorityRank }
            )
    }

    /** Backward-compatible helper delegating to [getCatalogForDevice]. */
    fun detectAllClients(context: Context, isTv: Boolean = true): List<DetectedClientOption> =
        getCatalogForDevice(context, isTv)

    /**
     * Smart first-launch / Setup Wizard default playback selector (pure & unit-testable):
     * - Android TV: Wholphin if installed; else best installed direct-stream TV player (mpv -> VLC -> Nova -> Just);
     *   else Built-in ExoPlayer.
     * - Android Phone: NEVER selects Wholphin; picks best installed direct-stream phone player
     *   (mpv -> VLC -> Nova -> Just -> MX Pro -> MX); else Built-in ExoPlayer.
     */
    fun selectDefaultPlaybackChoice(
        isTv: Boolean,
        installedClientIds: Set<String>,
    ): DefaultPlaybackChoice {
        val eligible = catalogDescriptorsForDevice(isTv)
        val bestInstalled = eligible.firstOrNull { it.id in installedClientIds }
            ?: return DefaultPlaybackChoice(mode = PlaybackMode.INTEGRATED)

        return if (bestInstalled.id == CLIENT_WHOLPHIN) {
            DefaultPlaybackChoice(
                mode = PlaybackMode.WHOLPHIN,
                preferredClientId = CLIENT_WHOLPHIN,
            )
        } else {
            DefaultPlaybackChoice(
                mode = PlaybackMode.EXTERNAL,
                preferredClientId = bestInstalled.id,
                externalPackage = bestInstalled.packages.first(),
            )
        }
    }

    fun selectDefaultPlaybackChoice(
        isTv: Boolean,
        catalog: List<DetectedClientOption>,
    ): DefaultPlaybackChoice {
        val installedIds = catalog.filter { it.isInstalled }.map { it.descriptor.id }.toSet()
        val choice = selectDefaultPlaybackChoice(isTv, installedIds)
        if (choice.mode == PlaybackMode.EXTERNAL) {
            val installedPkg = catalog.firstOrNull { it.descriptor.id == choice.preferredClientId }?.installedPackage
            if (!installedPkg.isNullOrBlank()) {
                return choice.copy(externalPackage = installedPkg)
            }
        }
        return choice
    }

    fun detectInstalledExternalPlayers(context: Context, isTv: Boolean = false): List<InstalledPlayerOption> {
        return getCatalogForDevice(context, isTv)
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

    /**
     * Builds candidate Intents for verified Jellyfin client handoff (Wholphin on Android TV).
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
        if (clientId != CLIENT_WHOLPHIN) return emptyList()
        val pkg = findInstalledWholphinPackage(context)
        return listOf(
            buildWholphinIntent(context, itemId, serverId, userId, positionMs),
            Intent(Intent.ACTION_VIEW, Uri.parse(buildWholphinUri(itemId, serverId, userId, positionMs))).apply {
                if (pkg != null) setPackage(pkg)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            },
        )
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
