package dev.onair.playback

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color as AndroidColor
import android.graphics.Typeface
import android.net.Uri
import android.os.Bundle
import android.util.TypedValue
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Audiotrack
import androidx.compose.material.icons.filled.Forward30
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Replay10
import androidx.compose.material.icons.filled.Subtitles
import androidx.compose.material.icons.filled.TextFormat
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.CaptionStyleCompat
import androidx.media3.ui.PlayerView
import dev.onair.data.JellyfinApiClient
import dev.onair.data.LanguagePrefs
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.data.SessionState
import dev.onair.data.SessionStore
import dev.onair.data.SubtitleBackgroundPreset
import dev.onair.data.SubtitleBorderStyle
import dev.onair.data.SubtitleColorPreset
import dev.onair.data.SubtitleEdgeKind
import dev.onair.data.SubtitleSizePreset
import dev.onair.data.SubtitleStylePrefs
import dev.onair.ui.OnAirFocusableButton
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.OnAirTheme
import dev.onair.ui.theme.formatClockMs
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

@OptIn(UnstableApi::class)
class PlayerActivity : ComponentActivity() {
    companion object {
        const val EXTRA_ITEM_ID = "item_id"
        const val EXTRA_START_TICKS = "start_ticks"

        fun createIntent(context: Context, itemId: String, startPositionTicks: Long? = null): Intent {
            return Intent(context, PlayerActivity::class.java).apply {
                putExtra(EXTRA_ITEM_ID, itemId)
                if (startPositionTicks != null) {
                    putExtra(EXTRA_START_TICKS, startPositionTicks)
                }
            }
        }
    }

    private var exoPlayer: ExoPlayer? = null
    private var activeSession: SessionState? = null
    private var activePlan: ResolvedAndroidPlayback? = null
    private var reportedStop = false
    private var hasRetriedH264Fallback = false
    private var initialStartMs = 0L

    private val hudVisibleState = mutableStateOf(true)
    private val isPlayingState = mutableStateOf(false)
    private val isBufferingState = mutableStateOf(true)
    private val statusOverlayTextState = mutableStateOf<String?>("Connecting to Jellyfin…")
    private val trackStatusTextState = mutableStateOf<String?>(null)
    private val positionMsState = mutableLongStateOf(0L)
    private val durationMsState = mutableLongStateOf(0L)
    private val errorState = mutableStateOf<String?>(null)
    private val planState = mutableStateOf<ResolvedAndroidPlayback?>(null)
    private val subtitleStyleState = mutableStateOf(SubtitleStylePrefs())

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemBars()

        val itemId = intent.getStringExtra(EXTRA_ITEM_ID).orEmpty()
        val hasExplicitStart = intent.hasExtra(EXTRA_START_TICKS)
        val explicitStartTicks = if (hasExplicitStart) intent.getLongExtra(EXTRA_START_TICKS, 0L) else null

        val isTv = (getSystemService(UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION

        val sessionStore = SessionStore(applicationContext)

        setContent {
            OnAirTheme {
                PlayerScreen(
                    isTv = isTv,
                    plan = planState.value,
                    error = errorState.value,
                    hudVisible = hudVisibleState.value,
                    isPlaying = isPlayingState.value,
                    isBuffering = isBufferingState.value,
                    statusOverlayText = statusOverlayTextState.value,
                    trackStatusText = trackStatusTextState.value,
                    positionMs = positionMsState.longValue,
                    durationMs = durationMsState.longValue,
                    subtitleStyle = subtitleStyleState.value,
                    playerProvider = { exoPlayer },
                    onToggleHud = { hudVisibleState.value = !hudVisibleState.value },
                    onTogglePlayPause = { togglePlayPause() },
                    onSeekDelta = { deltaMs -> seekBy(deltaMs) },
                    onSeekTo = { targetMs ->
                        exoPlayer?.seekTo(targetMs.coerceAtLeast(0L))
                        positionMsState.longValue = targetMs.coerceAtLeast(0L)
                    },
                    onSelectAudioTrack = { groupIndex, trackIndex ->
                        trackStatusTextState.value = "Switching audio track…"
                        applyTrackOverride(C.TRACK_TYPE_AUDIO, groupIndex, trackIndex)
                        lifecycleScope.launch {
                            delay(900L)
                            trackStatusTextState.value = null
                        }
                    },
                    onSelectSubtitleTrack = { groupIndex, trackIndex ->
                        trackStatusTextState.value = if (groupIndex == null) "Turning off subtitles…" else "Loading subtitles…"
                        if (groupIndex == null || trackIndex == null) {
                            disableSubtitles()
                        } else {
                            applyTrackOverride(C.TRACK_TYPE_TEXT, groupIndex, trackIndex)
                        }
                        lifecycleScope.launch {
                            delay(900L)
                            trackStatusTextState.value = null
                        }
                    },
                    onUpdateSubtitleStyle = { nextStyle ->
                        subtitleStyleState.value = nextStyle
                        lifecycleScope.launch { sessionStore.saveSubtitleStyle(nextStyle) }
                    },
                    onBack = { finish() },
                )
            }
        }

        if (itemId.isBlank()) {
            isBufferingState.value = false
            statusOverlayTextState.value = null
            errorState.value = "No playable item specified."
            return
        }

        lifecycleScope.launch {
            val session = sessionStore.stateFlow.first()
            activeSession = session
            subtitleStyleState.value = session.subtitleStyle
            statusOverlayTextState.value = "Negotiating stream…"

            val res = JellyfinApiClient.requestPlaybackPlan(
                session = session,
                itemId = itemId,
                startPositionTicks = explicitStartTicks,
                preferredAudioLanguage = session.preferredAudioLanguage,
                preferredSubtitleLanguage = session.preferredSubtitleLanguage,
            )
            res.onSuccess { plan ->
                activePlan = plan
                planState.value = plan
                initialStartMs = (plan.startPositionTicks / 10_000L).coerceAtLeast(0L)
                statusOverlayTextState.value = "Starting ${plan.playMethod}…"
                startExoPlayer(session, plan)
                JellyfinApiClient.reportPlaybackEvent(
                    session = session,
                    endpoint = "Sessions/Playing",
                    itemId = plan.itemId,
                    mediaSourceId = plan.mediaSourceId,
                    playSessionId = plan.playSessionId,
                    playMethod = plan.playMethod,
                    positionTicks = plan.startPositionTicks,
                    isPaused = false,
                )
            }.onFailure { err ->
                isBufferingState.value = false
                statusOverlayTextState.value = null
                errorState.value = err.message ?: "Unable to negotiate stream with Jellyfin."
            }
        }

        // Poll player state for UI + periodic 10s Jellyfin progress sync
        lifecycleScope.launch {
            var tickCount = 0
            while (true) {
                delay(1000L)
                val p = exoPlayer
                if (p != null) {
                    positionMsState.longValue = p.currentPosition.coerceAtLeast(0L)
                    val dur = p.duration
                    if (dur > 0L) durationMsState.longValue = dur
                    isPlayingState.value = p.isPlaying
                    val buffering = p.playbackState == Player.STATE_BUFFERING
                    isBufferingState.value = buffering
                    if (!buffering && p.playbackState == Player.STATE_READY) {
                        statusOverlayTextState.value = null
                    } else if (buffering && statusOverlayTextState.value == null) {
                        statusOverlayTextState.value = "Buffering…"
                    }

                    // Audio-only / black-video watchdog: if playback advances >2.5s with 0x0 video frames,
                    // automatically retry once with strict H.264 8-bit transcoding.
                    if (!hasRetriedH264Fallback &&
                        p.isPlaying &&
                        p.playbackState == Player.STATE_READY &&
                        p.videoSize.width == 0 &&
                        p.currentPosition > initialStartMs + 2500L
                    ) {
                        hasRetriedH264Fallback = true
                        val session = activeSession
                        val curPlan = activePlan
                        if (session != null && curPlan != null) {
                            val resumeTicks = (p.currentPosition.coerceAtLeast(0L)) * 10_000L
                            trackStatusTextState.value = "Switching to H.264 video…"
                            p.release()
                            exoPlayer = null
                            JellyfinApiClient.requestPlaybackPlan(
                                session = session,
                                itemId = curPlan.itemId,
                                startPositionTicks = resumeTicks,
                                forceH264Transcode = true,
                            ).onSuccess { h264Plan ->
                                activePlan = h264Plan
                                planState.value = h264Plan
                                initialStartMs = (resumeTicks / 10_000L).coerceAtLeast(0L)
                                startExoPlayer(session, h264Plan)
                                delay(1200L)
                                trackStatusTextState.value = null
                            }.onFailure {
                                trackStatusTextState.value = null
                            }
                        }
                    }

                    tickCount++
                    if (tickCount % 10 == 0) {
                        reportCurrentProgress()
                    }
                }
            }
        }
    }

    private fun startExoPlayer(session: SessionState, plan: ResolvedAndroidPlayback) {
        val dataSourceFactory = OkHttpDataSource.Factory(JellyfinApiClient.httpClient)
            .setDefaultRequestProperties(
                mapOf(
                    "Authorization" to JellyfinApiClient.buildAuthHeader(session.deviceId, session.accessToken),
                    "X-Emby-Token" to session.accessToken,
                )
            )

        // Fast stream startup LoadControl: start playback at 750ms buffer & quick rebuffer recovery
        val fastLoadControl = DefaultLoadControl.Builder()
            .setBufferDurationsMs(
                /* minBufferMs = */ 15_000,
                /* maxBufferMs = */ 50_000,
                /* bufferForPlaybackMs = */ 750,
                /* bufferForPlaybackAfterRebufferMs = */ 1_500,
            )
            .setBackBuffer(5_000, true)
            .setPrioritizeTimeOverSizeThresholds(true)
            .build()

        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .setLoadControl(fastLoadControl)
            .build()

        // Apply user's default audio & subtitle language preferences
        val audioPref = LanguagePrefs.normalizeAudioCode(session.preferredAudioLanguage)
        val subPref = LanguagePrefs.normalizeSubtitleCode(session.preferredSubtitleLanguage)
        val trackParamsBuilder = player.trackSelectionParameters.buildUpon()
        val audioAliases = LanguagePrefs.isoAliases(audioPref)
        if (audioPref != LanguagePrefs.AUDIO_ORIGINAL && audioAliases.isNotEmpty()) {
            trackParamsBuilder.setPreferredAudioLanguages(*audioAliases.toTypedArray())
        }
        if (subPref == LanguagePrefs.SUBTITLE_OFF) {
            trackParamsBuilder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
        } else {
            trackParamsBuilder.setTrackTypeDisabled(C.TRACK_TYPE_TEXT, false)
            val subAliases = LanguagePrefs.isoAliases(subPref)
            if (subAliases.isNotEmpty()) {
                trackParamsBuilder.setPreferredTextLanguages(*subAliases.toTypedArray())
            }
        }
        player.trackSelectionParameters = trackParamsBuilder.build()

        val subtitleConfigs = plan.subtitleTracks
            .filter { !it.vttUrl.isNullOrBlank() }
            .map { sub ->
                MediaItem.SubtitleConfiguration.Builder(Uri.parse(sub.vttUrl))
                    .setMimeType(MimeTypes.TEXT_VTT)
                    .setLanguage(sub.language.ifBlank { "und" })
                    .setLabel(sub.label)
                    .setSelectionFlags(if (plan.selectedSubtitleIndex == sub.index) C.SELECTION_FLAG_DEFAULT else 0)
                    .build()
            }

        val mediaItem = MediaItem.Builder()
            .setUri(Uri.parse(plan.streamUrl))
            .apply {
                if (plan.isHls) setMimeType(MimeTypes.APPLICATION_M3U8)
                if (subtitleConfigs.isNotEmpty()) setSubtitleConfigurations(subtitleConfigs)
            }
            .build()

        player.addListener(object : Player.Listener {
            override fun onPlaybackStateChanged(state: Int) {
                when (state) {
                    Player.STATE_BUFFERING -> {
                        isBufferingState.value = true
                        if (statusOverlayTextState.value == null) {
                            statusOverlayTextState.value = "Buffering…"
                        }
                    }
                    Player.STATE_READY -> {
                        isBufferingState.value = false
                        statusOverlayTextState.value = null
                    }
                    Player.STATE_ENDED -> {
                        finish()
                    }
                }
            }

            override fun onIsPlayingChanged(isPlaying: Boolean) {
                isPlayingState.value = isPlaying
                if (!isPlaying) {
                    hudVisibleState.value = true
                }
                lifecycleScope.launch { reportCurrentProgress() }
            }
        })

        player.setMediaItem(mediaItem)
        val startMs = plan.startPositionTicks / 10_000L
        if (startMs > 2000L) {
            player.seekTo(startMs)
        }
        player.prepare()
        player.playWhenReady = true
        exoPlayer = player
    }

    private fun togglePlayPause() {
        val p = exoPlayer ?: return
        if (p.isPlaying) {
            p.pause()
        } else {
            p.play()
        }
        hudVisibleState.value = true
    }

    private fun seekBy(deltaMs: Long) {
        val p = exoPlayer ?: return
        val target = (p.currentPosition + deltaMs).coerceAtLeast(0L)
        val max = p.duration.takeIf { it > 0L } ?: Long.MAX_VALUE
        p.seekTo(target.coerceAtMost(max))
        positionMsState.longValue = target.coerceAtMost(max)
        hudVisibleState.value = true
    }

    private fun applyTrackOverride(trackType: Int, groupIndex: Int, trackIndex: Int) {
        val p = exoPlayer ?: return
        val groups = p.currentTracks.groups.filter { it.type == trackType }
        val targetGroup = groups.getOrNull(groupIndex) ?: return
        val builder = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(trackType, false)
            .clearOverridesOfType(trackType)
            .addOverride(TrackSelectionOverride(targetGroup.mediaTrackGroup, listOf(trackIndex)))
        p.trackSelectionParameters = builder.build()
    }

    private fun disableSubtitles() {
        val p = exoPlayer ?: return
        p.trackSelectionParameters = p.trackSelectionParameters.buildUpon()
            .setTrackTypeDisabled(C.TRACK_TYPE_TEXT, true)
            .build()
    }

    private suspend fun reportCurrentProgress() {
        val session = activeSession ?: return
        val plan = activePlan ?: return
        val p = exoPlayer ?: return
        JellyfinApiClient.reportPlaybackEvent(
            session = session,
            endpoint = "Sessions/Playing/Progress",
            itemId = plan.itemId,
            mediaSourceId = plan.mediaSourceId,
            playSessionId = plan.playSessionId,
            playMethod = plan.playMethod,
            positionTicks = p.currentPosition.coerceAtLeast(0L) * 10_000L,
            isPaused = !p.isPlaying,
        )
    }

    private fun reportStopIfNeeded() {
        if (reportedStop) return
        reportedStop = true
        val session = activeSession ?: return
        val plan = activePlan ?: return
        val finalPosTicks = (exoPlayer?.currentPosition ?: positionMsState.longValue).coerceAtLeast(0L) * 10_000L
        runBlocking {
            JellyfinApiClient.reportPlaybackEvent(
                session = session,
                endpoint = "Sessions/Playing/Stopped",
                itemId = plan.itemId,
                mediaSourceId = plan.mediaSourceId,
                playSessionId = plan.playSessionId,
                playMethod = plan.playMethod,
                positionTicks = finalPosTicks,
                isPaused = true,
            )
        }
    }

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        if (event.action == KeyEvent.ACTION_DOWN) {
            when (event.keyCode) {
                KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                    togglePlayPause()
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                    seekBy(30_000L)
                    return true
                }
                KeyEvent.KEYCODE_MEDIA_REWIND -> {
                    seekBy(-10_000L)
                    return true
                }
                KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER -> {
                    if (!hudVisibleState.value) {
                        togglePlayPause()
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_LEFT -> {
                    if (!hudVisibleState.value) {
                        seekBy(-10_000L)
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_RIGHT -> {
                    if (!hudVisibleState.value) {
                        seekBy(30_000L)
                        return true
                    }
                }
                KeyEvent.KEYCODE_DPAD_UP, KeyEvent.KEYCODE_DPAD_DOWN -> {
                    if (!hudVisibleState.value) {
                        hudVisibleState.value = true
                        return true
                    }
                }
            }
        }
        return super.dispatchKeyEvent(event)
    }

    override fun onStop() {
        super.onStop()
        exoPlayer?.pause()
        if (isFinishing) {
            reportStopIfNeeded()
        }
    }

    override fun onDestroy() {
        reportStopIfNeeded()
        exoPlayer?.release()
        exoPlayer = null
        super.onDestroy()
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }
}

@OptIn(UnstableApi::class)
private fun applySubtitleStyleToView(view: PlayerView, style: SubtitleStylePrefs) {
    val subView = view.subtitleView ?: return
    val bgColor = when (style.background) {
        SubtitleBackgroundPreset.DROP_SHADOW -> AndroidColor.TRANSPARENT
        SubtitleBackgroundPreset.TRANSLUCENT_BOX -> 0x99000000.toInt()
        SubtitleBackgroundPreset.SOLID_BOX -> 0xE6000000.toInt()
    }
    val edgeType = when (style.effectiveEdgeKind()) {
        SubtitleEdgeKind.OUTLINE -> CaptionStyleCompat.EDGE_TYPE_OUTLINE
        SubtitleEdgeKind.SHADOW -> CaptionStyleCompat.EDGE_TYPE_DROP_SHADOW
        SubtitleEdgeKind.NONE -> CaptionStyleCompat.EDGE_TYPE_NONE
    }
    val typeface = if (style.border.bold) Typeface.DEFAULT_BOLD else Typeface.SANS_SERIF
    val captionStyle = CaptionStyleCompat(
        style.color.colorArgb,
        bgColor,
        AndroidColor.TRANSPARENT,
        edgeType,
        AndroidColor.BLACK,
        typeface,
    )
    subView.setApplyEmbeddedStyles(false)
    subView.setApplyEmbeddedFontSizes(false)
    subView.setStyle(captionStyle)
    subView.setFixedTextSize(TypedValue.COMPLEX_UNIT_SP, style.size.sizeSp)
}

@OptIn(UnstableApi::class)
@Composable
private fun PlayerScreen(
    isTv: Boolean,
    plan: ResolvedAndroidPlayback?,
    error: String?,
    hudVisible: Boolean,
    isPlaying: Boolean,
    isBuffering: Boolean,
    statusOverlayText: String?,
    trackStatusText: String?,
    positionMs: Long,
    durationMs: Long,
    subtitleStyle: SubtitleStylePrefs,
    playerProvider: () -> ExoPlayer?,
    onToggleHud: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onSeekDelta: (Long) -> Unit,
    onSeekTo: (Long) -> Unit,
    onSelectAudioTrack: (Int, Int) -> Unit,
    onSelectSubtitleTrack: (Int?, Int?) -> Unit,
    onUpdateSubtitleStyle: (SubtitleStylePrefs) -> Unit,
    onBack: () -> Unit,
) {
    var showAudioDialog by remember { mutableStateOf(false) }
    var showSubDialog by remember { mutableStateOf(false) }
    var showStyleDialog by remember { mutableStateOf(false) }

    // Auto-hide HUD after 4 seconds while playing
    LaunchedEffect(hudVisible, isPlaying, showAudioDialog, showSubDialog, showStyleDialog) {
        if (hudVisible && isPlaying && !showAudioDialog && !showSubDialog && !showStyleDialog) {
            delay(4000L)
            onToggleHud()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onToggleHud,
            )
    ) {
        if (error != null) {
            Column(
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(32.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Text("Unable to play video", color = OnAirColors.Cream, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                Text(error, color = OnAirColors.Muted, fontSize = 14.sp)
                Button(
                    onClick = onBack,
                    colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                ) {
                    Text("Back to On Air", color = Color.White)
                }
            }
            return@Box
        }

        // Video Surface + Live Subtitle Styling
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                PlayerView(ctx).apply {
                    useController = false
                    player = playerProvider()
                    applySubtitleStyleToView(this, subtitleStyle)
                }
            },
            update = { view ->
                val p = playerProvider()
                if (view.player !== p) {
                    view.player = p
                }
                applySubtitleStyleToView(view, subtitleStyle)
            },
        )

        // Centered Loading / Buffering Spinner Overlay ONLY for initial stream start & video buffering
        if (isBuffering || !statusOverlayText.isNullOrBlank()) {
            Row(
                modifier = Modifier
                    .align(Alignment.Center)
                    .background(Color(0xD9141311), RoundedCornerShape(14.dp))
                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(14.dp))
                    .padding(horizontal = 22.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                CircularProgressIndicator(
                    color = OnAirColors.Terracotta,
                    strokeWidth = 3.dp,
                    modifier = Modifier.size(26.dp),
                )
                Text(
                    text = statusOverlayText ?: "Buffering…",
                    color = OnAirColors.Cream,
                    fontSize = if (isTv) 16.sp else 14.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }

        // Unobtrusive Bottom-Right Floating Pill for Subtitle / Audio Track Loading
        AnimatedVisibility(
            visible = !trackStatusText.isNullOrBlank(),
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .padding(end = if (isTv) 36.dp else 24.dp, bottom = if (isTv) 104.dp else 92.dp),
        ) {
            Row(
                modifier = Modifier
                    .background(Color(0xE0141311), RoundedCornerShape(999.dp))
                    .border(1.dp, OnAirColors.Terracotta.copy(alpha = 0.55f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 14.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(9.dp),
            ) {
                CircularProgressIndicator(
                    color = OnAirColors.Terracotta,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(16.dp),
                )
                Text(
                    text = trackStatusText.orEmpty(),
                    color = OnAirColors.Cream,
                    fontSize = if (isTv) 13.sp else 12.sp,
                    fontWeight = FontWeight.Medium,
                )
            }
        }

        // Cinema Overlay HUD
        AnimatedVisibility(
            visible = hudVisible,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize(),
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                // Top gradient bar
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopCenter)
                        .background(Brush.verticalGradient(listOf(Color(0xD6000000), Color.Transparent)))
                        .padding(horizontal = if (isTv) 36.dp else 18.dp, vertical = 18.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = OnAirColors.Cream)
                    }
                    Spacer(Modifier.width(8.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = plan?.title ?: "Loading…",
                            color = OnAirColors.Cream,
                            fontSize = if (isTv) 20.sp else 16.sp,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (!plan?.subtitle.isNullOrBlank()) {
                            Text(
                                text = plan!!.subtitle,
                                color = OnAirColors.Muted,
                                fontSize = if (isTv) 14.sp else 12.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    if (plan != null) {
                        Text(
                            text = plan.playMethod,
                            color = OnAirColors.Cream.copy(alpha = 0.85f),
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            modifier = Modifier
                                .background(Color(0x3DF4F0E6), RoundedCornerShape(999.dp))
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }

                // Bottom transport controls
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xE6000000))))
                        .padding(horizontal = if (isTv) 36.dp else 18.dp, vertical = 18.dp),
                ) {
                    val safeDuration = durationMs.coerceAtLeast(1L)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(formatClockMs(positionMs), color = OnAirColors.Cream, fontSize = 12.sp, fontWeight = FontWeight.Medium)
                        Slider(
                            value = (positionMs.toFloat() / safeDuration.toFloat()).coerceIn(0f, 1f),
                            onValueChange = { frac -> onSeekTo((frac * safeDuration).toLong()) },
                            modifier = Modifier.weight(1f),
                            colors = SliderDefaults.colors(
                                thumbColor = OnAirColors.Terracotta,
                                activeTrackColor = OnAirColors.Terracotta,
                                inactiveTrackColor = Color(0x44F4F0E6),
                            ),
                        )
                        Text(formatClockMs(durationMs), color = OnAirColors.Muted, fontSize = 12.sp)
                    }

                    Spacer(Modifier.height(6.dp))

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            IconButton(onClick = { onSeekDelta(-10_000L) }) {
                                Icon(Icons.Default.Replay10, contentDescription = "Rewind 10 seconds", tint = OnAirColors.Cream)
                            }
                            Button(
                                onClick = onTogglePlayPause,
                                colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                                shape = RoundedCornerShape(9.dp),
                            ) {
                                Icon(
                                    imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                    contentDescription = if (isPlaying) "Pause" else "Play",
                                    tint = Color.White,
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(if (isPlaying) "Pause" else "Play", color = Color.White, fontWeight = FontWeight.SemiBold)
                            }
                            IconButton(onClick = { onSeekDelta(30_000L) }) {
                                Icon(Icons.Default.Forward30, contentDescription = "Forward 30 seconds", tint = OnAirColors.Cream)
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { showAudioDialog = true }) {
                                Icon(Icons.Default.Audiotrack, contentDescription = null, tint = OnAirColors.Cream, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(5.dp))
                                Text("Audio", color = OnAirColors.Cream, fontSize = 12.sp)
                            }
                            OutlinedButton(onClick = { showSubDialog = true }) {
                                Icon(Icons.Default.Subtitles, contentDescription = null, tint = OnAirColors.Cream, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(5.dp))
                                Text("Subtitles", color = OnAirColors.Cream, fontSize = 12.sp)
                            }
                            OutlinedButton(onClick = { showStyleDialog = true }) {
                                Icon(Icons.Default.TextFormat, contentDescription = null, tint = OnAirColors.Amber, modifier = Modifier.size(18.dp))
                                Spacer(Modifier.width(5.dp))
                                Text("Style", color = OnAirColors.Cream, fontSize = 12.sp)
                            }
                        }
                    }
                }
            }
        }

        // Audio Track Picker Dialog
        if (showAudioDialog) {
            val audioGroups = playerProvider()?.currentTracks?.groups?.filter { it.type == C.TRACK_TYPE_AUDIO }.orEmpty()
            AlertDialog(
                onDismissRequest = { showAudioDialog = false },
                containerColor = OnAirColors.Surface,
                title = { Text("Audio Track", color = OnAirColors.Cream) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        if (audioGroups.isEmpty()) {
                            Text("Default audio track active.", color = OnAirColors.Muted)
                        } else {
                            audioGroups.forEachIndexed { gIdx, group ->
                                for (tIdx in 0 until group.length) {
                                    val fmt = group.getTrackFormat(tIdx)
                                    val label = listOfNotNull(
                                        fmt.label,
                                        fmt.language?.uppercase(),
                                        fmt.codecs,
                                    ).distinct().joinToString(" · ").ifBlank { "Track ${gIdx + 1}" }
                                    val selected = group.isTrackSelected(tIdx)
                                    OnAirFocusableButton(
                                        label = if (selected) "● $label" else label,
                                        selected = selected,
                                        isTv = isTv,
                                        modifier = Modifier.fillMaxWidth(),
                                        onClick = {
                                            onSelectAudioTrack(gIdx, tIdx)
                                            showAudioDialog = false
                                        },
                                    )
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { showAudioDialog = false }) {
                        Text("Close", color = OnAirColors.Cream)
                    }
                },
            )
        }

        // Subtitle Track Picker Dialog
        if (showSubDialog) {
            val textGroups = playerProvider()?.currentTracks?.groups?.filter { it.type == C.TRACK_TYPE_TEXT }.orEmpty()
            AlertDialog(
                onDismissRequest = { showSubDialog = false },
                containerColor = OnAirColors.Surface,
                title = { Text("Subtitles", color = OnAirColors.Cream) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        OnAirFocusableButton(
                            label = "Off",
                            isTv = isTv,
                            modifier = Modifier.fillMaxWidth(),
                            onClick = {
                                onSelectSubtitleTrack(null, null)
                                showSubDialog = false
                            },
                        )
                        textGroups.forEachIndexed { gIdx, group ->
                            for (tIdx in 0 until group.length) {
                                val fmt = group.getTrackFormat(tIdx)
                                val label = listOfNotNull(fmt.label, fmt.language?.uppercase())
                                    .distinct()
                                    .joinToString(" · ")
                                    .ifBlank { "Subtitle ${gIdx + 1}" }
                                val selected = group.isTrackSelected(tIdx)
                                OnAirFocusableButton(
                                    label = if (selected) "● $label" else label,
                                    selected = selected,
                                    isTv = isTv,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = {
                                        onSelectSubtitleTrack(gIdx, tIdx)
                                        showSubDialog = false
                                    },
                                )
                            }
                        }
                    }
                },
                dismissButton = {
                    TextButton(
                        onClick = {
                            showSubDialog = false
                            showStyleDialog = true
                        }
                    ) {
                        Text("Subtitle Style…", color = OnAirColors.Amber)
                    }
                },
                confirmButton = {
                    TextButton(onClick = { showSubDialog = false }) {
                        Text("Close", color = OnAirColors.Cream)
                    }
                },
            )
        }

        // Live Subtitle Styling Dialog (Size / Color / Background)
        if (showStyleDialog) {
            AlertDialog(
                onDismissRequest = { showStyleDialog = false },
                containerColor = OnAirColors.Surface,
                title = { Text("Subtitle Styling", color = OnAirColors.Cream, fontWeight = FontWeight.Bold) },
                text = {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        // Live Preview strip
                        val previewBg = when (subtitleStyle.background) {
                            SubtitleBackgroundPreset.DROP_SHADOW -> Color.Transparent
                            SubtitleBackgroundPreset.TRANSLUCENT_BOX -> Color(0x99000000)
                            SubtitleBackgroundPreset.SOLID_BOX -> Color(0xE6000000)
                        }
                        val previewShadow = when (subtitleStyle.effectiveEdgeKind()) {
                            SubtitleEdgeKind.OUTLINE -> Shadow(
                                color = Color.Black,
                                offset = Offset(0f, 0f),
                                blurRadius = if (subtitleStyle.border.bold) 6f else 4f,
                            )
                            SubtitleEdgeKind.SHADOW -> Shadow(
                                color = Color.Black,
                                offset = Offset(2f, 2f),
                                blurRadius = 3f,
                            )
                            SubtitleEdgeKind.NONE -> null
                        }
                        Box(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(OnAirColors.Obsidian, RoundedCornerShape(8.dp))
                                .padding(vertical = 12.dp, horizontal = 10.dp),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text(
                                text = "Preview subtitle appearance",
                                color = Color(subtitleStyle.color.colorArgb),
                                fontSize = (subtitleStyle.size.sizeSp * 0.85f).sp,
                                fontWeight = if (subtitleStyle.border.bold) FontWeight.Bold else FontWeight.Normal,
                                style = TextStyle(shadow = previewShadow),
                                modifier = Modifier
                                    .background(previewBg, RoundedCornerShape(4.dp))
                                    .padding(horizontal = 8.dp, vertical = 2.dp),
                            )
                        }

                        Text("SIZE", color = OnAirColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            SubtitleSizePreset.entries.forEach { preset ->
                                OnAirFocusableButton(
                                    label = preset.label,
                                    selected = subtitleStyle.size == preset,
                                    isTv = isTv,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onUpdateSubtitleStyle(subtitleStyle.copy(size = preset)) },
                                )
                            }
                        }

                        Text("COLOR", color = OnAirColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            SubtitleColorPreset.entries.forEach { preset ->
                                OnAirFocusableButton(
                                    label = preset.label,
                                    selected = subtitleStyle.color == preset,
                                    isTv = isTv,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onUpdateSubtitleStyle(subtitleStyle.copy(color = preset)) },
                                )
                            }
                        }

                        Text("BORDER / OUTLINE", color = OnAirColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            SubtitleBorderStyle.entries.forEach { preset ->
                                OnAirFocusableButton(
                                    label = preset.label,
                                    selected = subtitleStyle.border == preset,
                                    isTv = isTv,
                                    modifier = Modifier.weight(1f),
                                    onClick = { onUpdateSubtitleStyle(subtitleStyle.copy(border = preset)) },
                                )
                            }
                        }

                        Text("BACKGROUND", color = OnAirColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            SubtitleBackgroundPreset.entries.forEach { preset ->
                                OnAirFocusableButton(
                                    label = preset.label,
                                    selected = subtitleStyle.background == preset,
                                    isTv = isTv,
                                    modifier = Modifier.fillMaxWidth(),
                                    onClick = { onUpdateSubtitleStyle(subtitleStyle.copy(background = preset)) },
                                )
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { showStyleDialog = false }) {
                        Text("Done", color = OnAirColors.Terracotta, fontWeight = FontWeight.SemiBold)
                    }
                },
            )
        }
    }
}
