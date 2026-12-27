package dev.onair.playback

import android.annotation.SuppressLint
import android.app.UiModeManager
import android.content.ContentUris
import android.content.Context
import android.content.res.Configuration
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.net.Uri
import androidx.tvprovider.media.tv.Channel
import androidx.tvprovider.media.tv.ChannelLogoUtils
import androidx.tvprovider.media.tv.PreviewProgram
import androidx.tvprovider.media.tv.TvContractCompat
import dev.onair.data.DayPlanItem
import dev.onair.data.DayPlanResponse
import dev.onair.data.JellyfinApiClient
import dev.onair.data.SessionState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import java.net.URLEncoder

/**
 * Publishes an Android TV / Projectivy Launcher Home Preview Channel ("On Air — Today")
 * containing today's planned TV episodes & evening movies with deep links back into On Air (`onair://play?itemId=...`).
 * Safe no-op on non-TV devices or launchers without TvProvider support.
 */
object TvChannelSync {
    const val CHANNEL_NAME = "On Air — Today"
    private const val CHANNEL_INTERNAL_ID = "onair_today_channel"
    private const val PREFS_NAME = "onair_tv_channel"
    private const val KEY_CHANNEL_ID = "today_channel_id"
    private val syncScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    fun buildPlayDeepLinkUri(itemId: String): String =
        "onair://play?itemId=${URLEncoder.encode(itemId.trim(), "UTF-8")}"

    /**
     * Extracts `itemId` from an incoming `onair://play?itemId=<uuid>` URI (safe for MainActivity onCreate / onNewIntent).
     */
    fun parsePlayItemId(uri: Uri?): String? {
        if (uri == null) return null
        if (!uri.scheme.equals("onair", ignoreCase = true)) return null
        if (!uri.host.equals("play", ignoreCase = true)) return null
        return uri.getQueryParameter("itemId")?.trim()?.takeIf { it.isNotEmpty() }
    }

    /** Pure string parser variant for JVM unit testing without android.net.Uri stubs. */
    fun parsePlayItemIdFromString(rawUri: String?): String? {
        if (rawUri.isNullOrBlank()) return null
        val trimmed = rawUri.trim()
        if (!trimmed.startsWith("onair://play", ignoreCase = true)) return null
        val query = trimmed.substringAfter('?', missingDelimiterValue = "")
        if (query.isBlank()) return null
        return query.split('&')
            .mapNotNull { part ->
                val idx = part.indexOf('=')
                if (idx <= 0) null else part.substring(0, idx) to part.substring(idx + 1)
            }
            .firstOrNull { (k, _) -> k == "itemId" }
            ?.second
            ?.trim()
            ?.takeIf { it.isNotEmpty() }
    }

    /** Pure description builder (e.g. "Evening · S02E05 · 38m" or "Tonight's Movie · 2h 12m"). */
    fun buildProgramDescription(item: DayPlanItem): String {
        val slotLabel = when {
            item.kind.equals("movie", ignoreCase = true) -> "Tonight's Movie"
            item.dayPart.equals("morning", ignoreCase = true) -> "Morning"
            item.dayPart.equals("afternoon", ignoreCase = true) -> "Afternoon"
            else -> "Evening"
        }
        val runtimeLabel = item.runtimeMinutes?.takeIf { it > 0 }?.let { mins ->
            val h = mins / 60
            val m = mins % 60
            when {
                h > 0 && m > 0 -> "${h}h ${m}m"
                h > 0 -> "${h}h"
                else -> "${m}m"
            }
        }
        return listOfNotNull(
            slotLabel,
            item.episodeCode?.takeIf { it.isNotBlank() },
            runtimeLabel,
            if (item.isCompleted) "Watched" else null,
        ).joinToString(" · ")
    }

    /**
     * Pure filter for Android TV / Projectivy Home Channel rows:
     * includes only available items that have NOT already been watched today.
     */
    fun filterChannelItems(items: List<DayPlanItem>): List<DayPlanItem> =
        items.filter { it.itemId.isNotBlank() && it.isAvailableInLibrary && !it.isCompleted }

    fun isTelevisionDevice(context: Context): Boolean {
        return (context.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION
    }

    /**
     * Non-suspend, safe to call from any thread (including Main) and safe no-op on non-TV devices.
     * Dispatches TvProvider I/O on a background IO scope.
     */
    @SuppressLint("RestrictedApi")
    fun syncTodayChannel(
        context: Context,
        session: SessionState,
        dayPlan: DayPlanResponse,
    ) {
        val appCtx = context.applicationContext
        if (!isTelevisionDevice(appCtx)) return
        if (!session.isAuthenticated || session.activeUrl.isBlank()) return

        syncScope.launch {
            runCatching {
                val channelId = getOrCreateTodayChannelId(appCtx) ?: return@launch

                // Clear stale preview programs before re-populating today's lineup
                val channelProgramsUri = TvContractCompat.buildPreviewProgramsUriForChannel(channelId)
                appCtx.contentResolver.delete(channelProgramsUri, null, null)

                val todayItems = filterChannelItems(dayPlan.today.items)
                val total = todayItems.size
                todayItems.forEachIndexed { index, item ->
                    val poster = JellyfinApiClient.posterUrl(
                        baseUrl = session.activeUrl,
                        itemId = item.imageItemId ?: item.itemId,
                        imageTag = item.imageTag,
                        fillWidth = 420,
                    )
                    val programType = if (item.kind.equals("movie", ignoreCase = true)) {
                        TvContractCompat.PreviewPrograms.TYPE_MOVIE
                    } else {
                        TvContractCompat.PreviewPrograms.TYPE_TV_EPISODE
                    }

                    val builder = PreviewProgram.Builder()
                        .setChannelId(channelId)
                        .setType(programType)
                        .setTitle(item.title.ifBlank { "On Air" })
                        .setDescription(buildProgramDescription(item))
                        .setPosterArtAspectRatio(TvContractCompat.PreviewPrograms.ASPECT_RATIO_2_3)
                        .setIntentUri(Uri.parse(buildPlayDeepLinkUri(item.itemId)))
                        .setInternalProviderId("${item.kind}:${item.itemId}")
                        .setWeight(total - index)

                    if (!poster.isNullOrBlank()) {
                        builder.setPosterArtUri(Uri.parse(poster))
                    }

                    appCtx.contentResolver.insert(
                        TvContractCompat.PreviewPrograms.CONTENT_URI,
                        builder.build().toContentValues(),
                    )
                }
            }
        }
    }

    @SuppressLint("RestrictedApi")
    private fun getOrCreateTodayChannelId(context: Context): Long? {
        val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        val savedId = prefs.getLong(KEY_CHANNEL_ID, -1L)
        if (savedId > 0L && channelExists(context, savedId)) {
            return savedId
        }

        // Check if a channel with our internal provider ID already exists
        findExistingChannelId(context)?.let { existingId ->
            prefs.edit().putLong(KEY_CHANNEL_ID, existingId).apply()
            return existingId
        }

        val channel = Channel.Builder()
            .setType(TvContractCompat.Channels.TYPE_PREVIEW)
            .setDisplayName(CHANNEL_NAME)
            .setDescription("Today's planned TV episodes & evening movies")
            .setAppLinkIntentUri(Uri.parse("onair://home"))
            .setInternalProviderId(CHANNEL_INTERNAL_ID)
            .build()

        val channelUri = context.contentResolver.insert(
            TvContractCompat.Channels.CONTENT_URI,
            channel.toContentValues(),
        ) ?: return null

        val channelId = ContentUris.parseId(channelUri)
        if (channelId <= 0L) return null

        prefs.edit().putLong(KEY_CHANNEL_ID, channelId).apply()
        runCatching {
            ChannelLogoUtils.storeChannelLogo(context, channelId, createOnAirChannelLogoBitmap())
        }
        runCatching {
            TvContractCompat.requestChannelBrowsable(context, channelId)
        }
        return channelId
    }

    private fun channelExists(context: Context, channelId: Long): Boolean {
        val uri = TvContractCompat.buildChannelUri(channelId)
        return runCatching {
            context.contentResolver.query(
                uri,
                arrayOf(TvContractCompat.Channels._ID),
                null,
                null,
                null,
            )?.use { cursor -> cursor.moveToFirst() } ?: false
        }.getOrDefault(false)
    }

    private fun findExistingChannelId(context: Context): Long? {
        return runCatching {
            context.contentResolver.query(
                TvContractCompat.Channels.CONTENT_URI,
                arrayOf(
                    TvContractCompat.Channels._ID,
                    TvContractCompat.Channels.COLUMN_INTERNAL_PROVIDER_ID,
                ),
                null,
                null,
                null,
            )?.use { cursor ->
                val idIdx = cursor.getColumnIndex(TvContractCompat.Channels._ID)
                val provIdx = cursor.getColumnIndex(TvContractCompat.Channels.COLUMN_INTERNAL_PROVIDER_ID)
                while (cursor.moveToNext()) {
                    if (provIdx >= 0 && cursor.getString(provIdx) == CHANNEL_INTERNAL_ID && idIdx >= 0) {
                        return@use cursor.getLong(idIdx)
                    }
                }
                null
            }
        }.getOrNull()
    }

    private fun createOnAirChannelLogoBitmap(): Bitmap {
        val size = 160
        val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val bgPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFF141311.toInt() }
        val haloPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0x4AE05A47.toInt() }
        val dotPaint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = 0xFFE05A47.toInt() }
        val c = size / 2f
        canvas.drawRect(0f, 0f, size.toFloat(), size.toFloat(), bgPaint)
        canvas.drawCircle(c, c, size * 0.30f, haloPaint)
        canvas.drawCircle(c, c, size * 0.19f, dotPaint)
        return bmp
    }
}
