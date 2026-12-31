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

enum class LocalUpdateStatus {
    NONE,
    IN_PROGRESS,
    READY,
}

data class LocalUpdateDownloadState(
    val status: LocalUpdateStatus,
    val progressPercent: Int? = null,
    val readyFile: File? = null,
    val activeDownloadId: Long? = null,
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
    private const val PREFS_NAME = "onair_update_state"
    private const val KEY_PENDING_ID = "pending_download_id"
    private const val KEY_PENDING_VERSION = "pending_version"
    private const val KEY_PENDING_STARTED_AT_MS = "pending_started_at_ms"
    private const val KEY_DOWNLOADED_VERSION = "downloaded_version"
    private const val KEY_DOWNLOADED_PATH = "downloaded_file_path"
    private const val STALL_PENDING_FALLBACK_MS = 6_000L
    private const val STALL_RUNNING_FALLBACK_MS = 12_000L
    private const val STALE_PENDING_CLEANUP_MS = 12_000L
    /**
     * Minimum Jellyfin server plugin version required by this Android client build.
     * Only bump this when a release introduces server-side API/DTO/scheduling changes
     * so client-only updates never nag users to restart Jellyfin.
     */
    const val MIN_REQUIRED_SERVER_PLUGIN_VERSION = "2.10.0"

    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    private val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(10, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .build()

    private val downloadClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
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

    /**
     * Checks whether an APK for [targetVersion] is already downloaded on disk or currently
     * downloading via Android's system DownloadManager (e.g. after returning from background).
     */
    fun inspectLocalDownloadState(
        context: Context,
        targetVersion: String,
        expectedSizeBytes: Long = 0L,
    ): LocalUpdateDownloadState {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
        val extDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
        val defaultOutFile = if (extDir != null) File(extDir, PREFERRED_APK_NAME) else null

        // 1. Check active/completed DownloadManager entry for this version
        val pendingId = prefs.getLong(KEY_PENDING_ID, -1L)
        val pendingVer = prefs.getString(KEY_PENDING_VERSION, "").orEmpty()
        if (dm != null && pendingId > 0L && pendingVer == targetVersion) {
            val query = DownloadManager.Query().setFilterById(pendingId)
            var found = false
            var status = DownloadManager.STATUS_FAILED
            var downloaded = 0L
            var total = 0L
            runCatching {
                dm.query(query)?.use { cursor ->
                    if (cursor.moveToFirst()) {
                        found = true
                        status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                        downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                        total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                    }
                }
            }

            if (found) {
                when (status) {
                    DownloadManager.STATUS_SUCCESSFUL -> {
                        if (defaultOutFile != null && isValidApkFile(defaultOutFile, expectedSizeBytes)) {
                            markDownloadReady(context, targetVersion, defaultOutFile)
                            return LocalUpdateDownloadState(
                                status = LocalUpdateStatus.READY,
                                progressPercent = 100,
                                readyFile = defaultOutFile,
                            )
                        }
                        clearPendingDownload(context)
                    }
                    DownloadManager.STATUS_PENDING,
                    DownloadManager.STATUS_RUNNING,
                    DownloadManager.STATUS_PAUSED,
                    -> {
                        val startedAt = prefs.getLong(KEY_PENDING_STARTED_AT_MS, 0L)
                        val elapsedMs = if (startedAt > 0L) System.currentTimeMillis() - startedAt else 0L
                        val isStuckAtZero = downloaded <= 0L &&
                            (status == DownloadManager.STATUS_PENDING || status == DownloadManager.STATUS_PAUSED) &&
                            elapsedMs > STALE_PENDING_CLEANUP_MS
                        if (isStuckAtZero) {
                            runCatching { dm.remove(pendingId) }
                            clearPendingDownload(context)
                        } else {
                            val pct = if (total > 0L) ((downloaded * 100L) / total).toInt().coerceIn(0, 100) else 0
                            return LocalUpdateDownloadState(
                                status = LocalUpdateStatus.IN_PROGRESS,
                                progressPercent = pct,
                                activeDownloadId = pendingId,
                            )
                        }
                    }
                    else -> clearPendingDownload(context)
                }
            } else {
                clearPendingDownload(context)
            }
        }

        // 2. Check previously recorded completed APK for this exact version
        val savedVer = prefs.getString(KEY_DOWNLOADED_VERSION, "").orEmpty()
        val savedPath = prefs.getString(KEY_DOWNLOADED_PATH, "").orEmpty()
        if (savedVer == targetVersion && savedPath.isNotBlank()) {
            val savedFile = File(savedPath)
            if (isValidApkFile(savedFile, expectedSizeBytes)) {
                return LocalUpdateDownloadState(
                    status = LocalUpdateStatus.READY,
                    progressPercent = 100,
                    readyFile = savedFile,
                )
            }
        }

        // 3. Fallback: exact-size match in Downloads folder (handles downloads finished before prefs existed)
        if (defaultOutFile != null && expectedSizeBytes > 0L && defaultOutFile.exists() && defaultOutFile.length() == expectedSizeBytes) {
            markDownloadReady(context, targetVersion, defaultOutFile)
            return LocalUpdateDownloadState(
                status = LocalUpdateStatus.READY,
                progressPercent = 100,
                readyFile = defaultOutFile,
            )
        }

        return LocalUpdateDownloadState(status = LocalUpdateStatus.NONE)
    }

    private fun isValidApkFile(file: File, expectedSizeBytes: Long): Boolean {
        if (!file.exists() || !file.isFile) return false
        val len = file.length()
        if (len <= 0L) return false
        return expectedSizeBytes <= 0L || len == expectedSizeBytes
    }

    private fun savePendingDownload(context: Context, downloadId: Long, versionName: String) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .putLong(KEY_PENDING_ID, downloadId)
            .putString(KEY_PENDING_VERSION, versionName)
            .putLong(KEY_PENDING_STARTED_AT_MS, System.currentTimeMillis())
            .apply()
    }

    private fun clearPendingDownload(context: Context) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .remove(KEY_PENDING_ID)
            .remove(KEY_PENDING_VERSION)
            .remove(KEY_PENDING_STARTED_AT_MS)
            .apply()
    }

    private fun markDownloadReady(context: Context, versionName: String, file: File) {
        context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit()
            .remove(KEY_PENDING_ID)
            .remove(KEY_PENDING_VERSION)
            .remove(KEY_PENDING_STARTED_AT_MS)
            .putString(KEY_DOWNLOADED_VERSION, versionName)
            .putString(KEY_DOWNLOADED_PATH, file.absolutePath)
            .apply()
    }

    suspend fun downloadApk(
        context: Context,
        downloadUrl: String,
        versionName: String = "",
        expectedSizeBytes: Long = 0L,
        onProgress: (percent: Int) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
            val extDownloadsDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)

            // Reuse already-downloaded APK or re-attach to active DownloadManager job
            if (versionName.isNotBlank()) {
                val local = inspectLocalDownloadState(context, versionName, expectedSizeBytes)
                if (local.status == LocalUpdateStatus.READY && local.readyFile != null) {
                    onProgress(100)
                    return@runCatching local.readyFile
                }
                if (local.status == LocalUpdateStatus.IN_PROGRESS &&
                    local.activeDownloadId != null &&
                    dm != null &&
                    extDownloadsDir != null
                ) {
                    val outFile = File(extDownloadsDir, PREFERRED_APK_NAME)
                    return@runCatching awaitDownloadManagerCompletion(
                        context = context,
                        dm = dm,
                        outFile = outFile,
                        downloadId = local.activeDownloadId,
                        downloadUrl = downloadUrl,
                        versionName = versionName,
                        expectedSizeBytes = expectedSizeBytes,
                        onProgress = onProgress,
                    )
                }
            }

            if (dm != null && extDownloadsDir != null) {
                downloadViaSystemManager(
                    context = context,
                    dm = dm,
                    extDownloadsDir = extDownloadsDir,
                    downloadUrl = downloadUrl,
                    versionName = versionName,
                    expectedSizeBytes = expectedSizeBytes,
                    onProgress = onProgress,
                )
            } else {
                val file = downloadViaOkHttpFallback(context, downloadUrl, expectedSizeBytes, onProgress)
                if (versionName.isNotBlank()) {
                    markDownloadReady(context, versionName, file)
                }
                file
            }
        }
    }

    suspend fun awaitExistingDownload(
        context: Context,
        downloadId: Long,
        versionName: String,
        downloadUrl: String = "",
        expectedSizeBytes: Long = 0L,
        onProgress: (percent: Int) -> Unit,
    ): Result<File> = withContext(Dispatchers.IO) {
        runCatching {
            val dm = context.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager
                ?: error("Download manager unavailable.")
            val extDownloadsDir = context.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS)
                ?: error("Downloads directory unavailable.")
            val outFile = File(extDownloadsDir, PREFERRED_APK_NAME)
            awaitDownloadManagerCompletion(
                context = context,
                dm = dm,
                outFile = outFile,
                downloadId = downloadId,
                downloadUrl = downloadUrl,
                versionName = versionName,
                expectedSizeBytes = expectedSizeBytes,
                onProgress = onProgress,
            )
        }
    }

    /**
     * Uses Android's system DownloadManager so APK downloads continue reliably in the background
     * even when the user switches apps or turns off the screen. Automatically falls back to
     * direct OkHttp streaming if DownloadManager stalls (common on Android TV devices).
     */
    private suspend fun downloadViaSystemManager(
        context: Context,
        dm: DownloadManager,
        extDownloadsDir: File,
        downloadUrl: String,
        versionName: String,
        expectedSizeBytes: Long,
        onProgress: (percent: Int) -> Unit,
    ): File {
        extDownloadsDir.mkdirs()
        val outFile = File(extDownloadsDir, PREFERRED_APK_NAME)
        if (outFile.exists()) {
            outFile.delete()
        }

        val request = DownloadManager.Request(Uri.parse(downloadUrl))
            .setTitle(if (versionName.isNotBlank()) "On Air v$versionName" else "On Air Update")
            .setDescription("Downloading On Air APK…")
            .setMimeType("application/vnd.android.package-archive")
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setAllowedOverMetered(true)
            .setAllowedOverRoaming(true)
            .setDestinationInExternalFilesDir(context, Environment.DIRECTORY_DOWNLOADS, PREFERRED_APK_NAME)

        val downloadId = runCatching { dm.enqueue(request) }.getOrNull()
        if (downloadId == null || downloadId <= 0L) {
            val file = downloadViaOkHttpFallback(context, downloadUrl, expectedSizeBytes, onProgress)
            if (versionName.isNotBlank()) {
                markDownloadReady(context, versionName, file)
            }
            return file
        }
        if (versionName.isNotBlank()) {
            savePendingDownload(context, downloadId, versionName)
        }
        return awaitDownloadManagerCompletion(
            context = context,
            dm = dm,
            outFile = outFile,
            downloadId = downloadId,
            downloadUrl = downloadUrl,
            versionName = versionName,
            expectedSizeBytes = expectedSizeBytes,
            onProgress = onProgress,
        )
    }

    private suspend fun awaitDownloadManagerCompletion(
        context: Context,
        dm: DownloadManager,
        outFile: File,
        downloadId: Long,
        downloadUrl: String,
        versionName: String,
        expectedSizeBytes: Long,
        onProgress: (percent: Int) -> Unit,
    ): File {
        var lastPct = -1
        var lastDownloaded = -1L
        var lastProgressAtMs = System.currentTimeMillis()

        while (true) {
            val query = DownloadManager.Query().setFilterById(downloadId)
            var status = DownloadManager.STATUS_PENDING
            var downloaded = 0L
            var total = 0L
            var reason = 0

            dm.query(query)?.use { cursor ->
                if (!cursor.moveToFirst()) {
                    clearPendingDownload(context)
                    error("Download was cancelled.")
                }
                status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                downloaded = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
            } ?: error("Download manager unavailable.")

            val now = System.currentTimeMillis()
            if (downloaded > lastDownloaded) {
                lastDownloaded = downloaded
                lastProgressAtMs = now
            }

            val effectiveTotal = if (total > 0L) total else expectedSizeBytes
            if (effectiveTotal > 0L && downloaded > 0L) {
                val pct = ((downloaded * 100L) / effectiveTotal).toInt().coerceIn(0, 100)
                if (pct != lastPct) {
                    lastPct = pct
                    onProgress(pct)
                }
            }

            when (status) {
                DownloadManager.STATUS_SUCCESSFUL -> {
                    onProgress(100)
                    if (!outFile.exists()) {
                        clearPendingDownload(context)
                        error("Downloaded APK file missing.")
                    }
                    if (versionName.isNotBlank()) {
                        markDownloadReady(context, versionName, outFile)
                    } else {
                        clearPendingDownload(context)
                    }
                    return outFile
                }
                DownloadManager.STATUS_FAILED -> {
                    clearPendingDownload(context)
                    if (downloadUrl.isNotBlank()) {
                        val file = downloadViaOkHttpFallback(context, downloadUrl, expectedSizeBytes, onProgress)
                        if (versionName.isNotBlank()) {
                            markDownloadReady(context, versionName, file)
                        }
                        return file
                    }
                    error("Background download failed (code $reason).")
                }
                DownloadManager.STATUS_PENDING,
                DownloadManager.STATUS_PAUSED,
                DownloadManager.STATUS_RUNNING,
                -> {
                    val stalledMs = now - lastProgressAtMs
                    val limitMs = if (status == DownloadManager.STATUS_RUNNING && downloaded > 0L) {
                        STALL_RUNNING_FALLBACK_MS * 3
                    } else if (status == DownloadManager.STATUS_RUNNING) {
                        STALL_RUNNING_FALLBACK_MS
                    } else {
                        STALL_PENDING_FALLBACK_MS
                    }
                    if (downloadUrl.isNotBlank() && stalledMs >= limitMs) {
                        runCatching { dm.remove(downloadId) }
                        clearPendingDownload(context)
                        val file = downloadViaOkHttpFallback(context, downloadUrl, expectedSizeBytes, onProgress)
                        if (versionName.isNotBlank()) {
                            markDownloadReady(context, versionName, file)
                        }
                        return file
                    }
                }
            }

            delay(400)
        }
    }

    private fun downloadViaOkHttpFallback(
        context: Context,
        downloadUrl: String,
        expectedSizeBytes: Long = 0L,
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

        downloadClient.newCall(req).execute().use { res ->
            if (!res.isSuccessful) {
                error("Download failed (HTTP ${res.code})")
            }
            val body = res.body ?: error("Empty download body")
            val contentLength = body.contentLength()
            val totalBytes = if (contentLength > 0L) contentLength else expectedSizeBytes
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
