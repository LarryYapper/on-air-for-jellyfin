package dev.onair.playback

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build

data class InstalledPlayerOption(
    val packageName: String,
    val displayName: String,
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
    private val WHOLPHIN_PACKAGES = listOf(
        "com.github.damontecres.wholphin",
        "com.github.damontecres.wholphin.debug",
    )

    private val KNOWN_PLAYERS = listOf(
        "is.xyz.mpv" to "mpv-android",
        "org.videolan.vlc" to "VLC",
        "org.courville.nova" to "Nova Video Player",
        "com.brouken.player" to "Just (Video) Player",
        "com.mxtech.videoplayer.pro" to "MX Player Pro",
        "com.mxtech.videoplayer.ad" to "MX Player",
    )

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

    fun findInstalledWholphinPackage(context: Context): String? {
        val pm = context.packageManager
        return WHOLPHIN_PACKAGES.firstOrNull { isPackageInstalled(pm, it) }
    }

    fun isWholphinInstalled(context: Context): Boolean = findInstalledWholphinPackage(context) != null

    fun detectInstalledExternalPlayers(context: Context): List<InstalledPlayerOption> {
        val pm = context.packageManager
        return KNOWN_PLAYERS
            .filter { (pkg, _) -> isPackageInstalled(pm, pkg) }
            .map { (pkg, label) -> InstalledPlayerOption(pkg, label) }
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
