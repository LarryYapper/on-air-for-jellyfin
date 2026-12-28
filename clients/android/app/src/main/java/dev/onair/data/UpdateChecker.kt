package dev.onair.data

import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.Settings
import androidx.core.content.FileProvider
import dev.onair.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.TimeUnit

data class AppUpdateInfo(
    val versionName: String,
    val releaseNotes: String,
    val apkDownloadUrl: String,
    val htmlUrl: String,
    val assetName: String,
    val assetSizeBytes: Long,
    val minServerPluginVersion: String? = null,
)

@Serializable
private data class GitHubReleaseDto(
    @SerialName("tag_name") val tagName: String = "",
    @SerialName("name") val name: String = "",
    @SerialName("body") val body: String = "",
    @SerialName("html_url") val htmlUrl: String = "",
    @SerialName("assets") val assets: List<GitHubReleaseAssetDto> = emptyList(),
)

@Serializable
private data class GitHubReleaseAssetDto(
    @SerialName("name") val name: String = "",
    @SerialName("size") val size: Long = 0L,
    @SerialName("browser_download_url") val browserDownloadUrl: String = "",
)

object UpdateChecker {
    const val RELEASES_API_URL = "https://api.github.com/repos/LarryYapper/on-air-for-jellyfin/releases/latest"
    const val PREFERRED_APK_NAME = "OnAir-Android.apk"
    /**
     * Minimum Jellyfin server plugin version required by this Android client build.
     * Only bump this when a release introduces server-side API/DTO/scheduling changes
     * so client-only updates never nag users to restart Jellyfin.
     */
    const val MIN_REQUIRED_SERVER_PLUGIN_VERSION = "2.8.0"

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .build()

    /**
     * Extracts numeric major.minor.patch components from tags like "v2.1.0", "2.1.0-beta.1", "v2.10".
     */
    fun parseSemver(raw: String): List<Int> {
        val clean = raw.trim()
            .removePrefix("v")
            .removePrefix("V")
            .substringBefore('-')
            .substringBefore('+')
        if (clean.isBlank()) return listOf(0, 0, 0)
        val parts = clean.split('.').mapNotNull { it.trim().toIntOrNull() }
        return when {
            parts.isEmpty() -> listOf(0, 0, 0)
            parts.size == 1 -> listOf(parts[0], 0, 0)
            parts.size == 2 -> listOf(parts[0], parts[1], 0)
            else -> parts.take(3)
        }
    }

    /**
     * Returns true strictly when [latestTag] is a newer semantic version than [currentVersion].
     */
    fun isNewerVersion(latestTag: String, currentVersion: String): Boolean {
        val latest = parseSemver(latestTag)
        val current = parseSemver(currentVersion)
        for (i in 0 until 3) {
            val l = latest.getOrElse(i) { 0 }
            val c = current.getOrElse(i) { 0 }
            if (l != c) return l > c
        }
        return false
    }

    private val commentMinPluginRegex = Regex(
        """<!--\s*onair:min-server-plugin\s*=\s*v?(\d+\.\d+(?:\.\d+)?)\s*-->""",
        RegexOption.IGNORE_CASE,
    )
    private val plainMinPluginRegex = Regex(
        """min[- ]server[- ]plugin(?:\s+version)?\s*[:=]\s*v?(\d+\.\d+(?:\.\d+)?)""",
        RegexOption.IGNORE_CASE,
    )

    /**
     * Extracts an optional minimum required Jellyfin server plugin version from GitHub release notes.
     * Returns null when a release is client-only and does not require updating the server plugin.
     */
    fun parseMinServerPluginVersion(releaseNotes: String): String? {
        if (releaseNotes.isBlank()) return null
        commentMinPluginRegex.find(releaseNotes)?.groupValues?.getOrNull(1)?.let { return it }
        return plainMinPluginRegex.find(releaseNotes)?.groupValues?.getOrNull(1)
    }

    /**
     * Returns true ONLY when the installed Jellyfin server plugin is strictly older than
     * [requiredMinVersion]. Returns false when no minimum is declared or the server meets it.
     */
    fun needsServerPluginUpdate(
        requiredMinVersion: String?,
        installedServerVersion: String?,
    ): Boolean {
        if (requiredMinVersion.isNullOrBlank() || installedServerVersion.isNullOrBlank()) return false
        return isNewerVersion(requiredMinVersion, installedServerVersion)
    }

    /**
     * Pure parser for GitHub latest-release JSON so tests can verify asset selection & semver gating without network.
     */
    fun parseReleaseUpdate(jsonBody: String, currentVersion: String): AppUpdateInfo? {
        val release = json.decodeFromString(GitHubReleaseDto.serializer(), jsonBody)
        val versionTag = release.tagName.trim().removePrefix("v").removePrefix("V")
        if (versionTag.isBlank() || !isNewerVersion(release.tagName, currentVersion)) {
            return null
        }
        val apkAsset = release.assets.firstOrNull { it.name.equals(PREFERRED_APK_NAME, ignoreCase = true) }
            ?: release.assets.firstOrNull { it.name.endsWith(".apk", ignoreCase = true) }
            ?: return null

        if (apkAsset.browserDownloadUrl.isBlank()) return null

        val notes = release.body.trim()
        return AppUpdateInfo(
            versionName = versionTag,
            releaseNotes = notes,
            apkDownloadUrl = apkAsset.browserDownloadUrl,
            htmlUrl = release.htmlUrl,
            assetName = apkAsset.name,
            assetSizeBytes = apkAsset.size,
            minServerPluginVersion = parseMinServerPluginVersion(notes),
        )
    }

    suspend fun checkForUpdate(
        currentVersion: String = BuildConfig.VERSION_NAME,
        endpointUrl: String = RELEASES_API_URL,
    ): Result<AppUpdateInfo?> = withContext(Dispatchers.IO) {
        runCatching {
            val req = Request.Builder()
                .url(endpointUrl)
                .header("Accept", "application/vnd.github+json")
                .header("User-Agent", "OnAir-Android/$currentVersion")
                .get()
                .build()

            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    error("Update check failed (HTTP ${res.code})")
                }
                val body = res.body?.string().orEmpty()
                parseReleaseUpdate(body, currentVersion)
            }
        }
    }

    suspend fun downloadApk(
        context: Context,
        downloadUrl: String,
        onProgress: (percent: Int) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
            val extDownloadsDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
            if (dm != null && extDownloadsDir != null) {
                downloadViaSystemManager(context, dm, extDownloadsDir, downloadUrl, onProgress)
            } else {
                downloadViaOkHttpFallback(context, downloadUrl, onProgress)
            }
        }
    }

    /**
     * Uses Android's system DownloadManager so APK downloads continue reliably in the background
     * even when the user switches apps or turns off the screen.
     */
    private suspend fun downloadViaSystemManager(
        context: Context,
        dm: DownloadManager,
        extDownloadsDir: File,
        downloadUrl: String,
        onProgress: (percent: Int) -> Unit,
    ): File {
        extDownloadsDir.mkdirs()
        val outFile = File(extDownloadsDir, PREFERRED_APK_NAME)
        if (outFile.exists()) {
            outFile.delete()
        }

        val request = DownloadManager.Request(Uri.parse(downloadUrl))
            .setTitle("On Air Update")
            .setDescription("Downloading On Air APK…")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(true)
            .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, PREFERRED_APK_NAME)

        val downloadId = dm.enqueue(request)
        var lastPct = -1

        while (true) {
            val query = DownloadManager.Query().setFilterById(downloadId)
            var status = DownloadManager.STATUS_PENDING
            var downloaded = 0L
            var total = 0L
            var reason = 0

            dm.query(query)?.use { cursor ->
                if (!cursor.moveToFirst()) {
                    error("Download was cancelled.")
                }
                status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
            } ?: error("Download manager unavailable.")

            if (total > 0L) {
                val pct = ((downloaded * 100L) / total).toInt().coerceIn(0, 100)
                if (pct != lastPct) {
                    lastPct = pct
                    onProgress(pct)
                }
            }

            when (status) {
                DownloadManager.STATUS_SUCCESSFUL -> {
                    onProgress(100)
                    if (!outFile.exists()) {
                        error("Downloaded APK file missing.")
                    }
                    return outFile
                }
                DownloadManager.STATUS_FAILED -> {
                    error("Background download failed (code $reason).")
                }
            }

            delay(400)
        }
    }

    private fun downloadViaOkHttpFallback(
        context: Context,
        downloadUrl: String,
        onProgress: (percent: Int) -> Unit,
    ): File {
        val updatesDir = File(context.cacheDir, "updates").apply { mkdirs() }
        val outFile = File(updatesDir, PREFERRED_APK_NAME)
        val tmpFile = File(updatesDir, "$PREFERRED_APK_NAME.part")
        if (tmpFile.exists()) tmpFile.delete()

        val req = Request.Builder()
            .url(downloadUrl)
            .header("User-Agent", "OnAir-Android/${BuildConfig.VERSION_NAME}")
            .get()
            .build()

        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) {
                error("Download failed (HTTP ${res.code})")
            }
            val body = res.body ?: error("Empty download body")
            val totalBytes = body.contentLength()
            var downloaded = 0L
            var lastPct = -1

            body.byteStream().use { input ->
                FileOutputStream(tmpFile).use { output ->
                    val buffer = ByteArray(16 * 1024)
                    while (true) {
                        val read = input.read(buffer)
                        if (read <= 0) break
                        output.write(buffer, 0, read)
                        downloaded += read
                        if (totalBytes > 0L) {
                            val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 100)
                            if (pct != lastPct) {
                                lastPct = pct
                                onProgress(pct)
                            }
                        }
                    }
                    output.flush()
                }
            }
        }

        if (outFile.exists()) outFile.delete()
        if (!tmpFile.renameTo(outFile)) {
            tmpFile.copyTo(outFile, overwrite = true)
            tmpFile.delete()
        }
        onProgress(100)
        return outFile
    }

    fun canRequestPackageInstalls(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun buildUnknownSourcesSettingsIntent(context: Context): Intent {
        return Intent(
            Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:${context.packageName}"),
        ).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }

    fun buildInstallApkIntent(context: Context, apkFile: File): Intent {
        val uri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile,
        )
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
    }
}
