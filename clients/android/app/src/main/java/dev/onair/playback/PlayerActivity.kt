package dev.onair.playback

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.view.KeyEvent
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.annotation.OptIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.background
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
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
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.PlayerView
import dev.onair.data.JellyfinApiClient
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.data.SessionState
import dev.onair.data.SessionStore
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

    private val hudVisibleState = mutableStateOf(true)
    private val isPlayingState = mutableStateOf(false)
    private val isBufferingState = mutableStateOf(true)
    private val positionMsState = mutableLongStateOf(0L)
    private val durationMsState = mutableLongStateOf(0L)
    private val errorState = mutableStateOf<String?>(null)
    private val planState = mutableStateOf<ResolvedAndroidPlayback?>(null)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        hideSystemBars()

        val itemId = intent.getStringExtra(EXTRA_ITEM_ID).orEmpty()
        val hasExplicitStart = intent.hasExtra(EXTRA_START_TICKS)
        val explicitStartTicks = if (hasExplicitStart) intent.getLongExtra(EXTRA_START_TICKS, 0L) else null

        val isTv = (getSystemService(UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION

        setContent {
            OnAirTheme {
                PlayerScreen(
                    isTv = isTv,
                    plan = planState.value,
                    error = errorState.value,
                    hudVisible = hudVisibleState.value,
                    isPlaying = isPlayingState.value,
                    isBuffering = isBufferingState.value,
                    positionMs = positionMsState.longValue,
                    durationMs = durationMsState.longValue,
                    playerProvider = { exoPlayer },
                    onToggleHud = { hudVisibleState.value = !hudVisibleState.value },
                    onTogglePlayPause = { togglePlayPause() },
                    onSeekDelta = { deltaMs -> seekBy(deltaMs) },
                    onSeekTo = { targetMs ->
                        exoPlayer?.seekTo(targetMs.coerceAtLeast(0L))
                        positionMsState.longValue = targetMs.coerceAtLeast(0L)
                    },
                    onSelectAudioTrack = { groupIndex, trackIndex ->
                        applyTrackOverride(C.TRACK_TYPE_AUDIO, groupIndex, trackIndex)
                    },
                    onSelectSubtitleTrack = { groupIndex, trackIndex ->
                        if (groupIndex == null || trackIndex == null) {
                            disableSubtitles()
                        } else {
                            applyTrackOverride(C.TRACK_TYPE_TEXT, groupIndex, trackIndex)
                        }
                    },
                    onBack = { finish() },
                )
            }
        }

        if (itemId.isBlank()) {
            errorState.value = "No playable item specified."
            return
        }

        lifecycleScope.launch {
            val session = SessionStore(applicationContext).stateFlow.first()
            activeSession = session
            val res = JellyfinApiClient.requestPlaybackPlan(
                session = session,
                itemId = itemId,
                startPositionTicks = explicitStartTicks,
            )
            res.onSuccess { plan ->
                activePlan = plan
                planState.value = plan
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
                    isBufferingState.value = p.playbackState == Player.STATE_BUFFERING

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

        val player = ExoPlayer.Builder(this)
            .setMediaSourceFactory(DefaultMediaSourceFactory(dataSourceFactory))
            .build()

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
                isBufferingState.value = state == Player.STATE_BUFFERING
                if (state == Player.STATE_ENDED) {
                    finish()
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
@Composable
private fun PlayerScreen(
    isTv: Boolean,
    plan: ResolvedAndroidPlayback?,
    error: String?,
    hudVisible: Boolean,
    isPlaying: Boolean,
    isBuffering: Boolean,
    positionMs: Long,
    durationMs: Long,
    playerProvider: () -> ExoPlayer?,
    onToggleHud: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onSeekDelta: (Long) -> Unit,
    onSeekTo: (Long) -> Unit,
    onSelectAudioTrack: (Int, Int) -> Unit,
    onSelectSubtitleTrack: (Int?, Int?) -> Unit,
    onBack: () -> Unit,
) {
    var showAudioDialog by remember { mutableStateOf(false) }
    var showSubDialog by remember { mutableStateOf(false) }

    // Auto-hide HUD after 4 seconds while playing
    LaunchedEffect(hudVisible, isPlaying, showAudioDialog, showSubDialog) {
        if (hudVisible && isPlaying && !showAudioDialog && !showSubDialog) {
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

        // Video Surface
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                PlayerView(ctx).apply {
                    useController = false
                    player = playerProvider()
                }
            },
            update = { view ->
                val p = playerProvider()
                if (view.player !== p) {
                    view.player = p
                }
            },
        )

        if (isBuffering) {
            CircularProgressIndicator(
                modifier = Modifier.align(Alignment.Center),
                color = OnAirColors.Terracotta,
            )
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
                        .background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent)))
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
                            color = OnAirColors.Cream.copy(alpha = 0.78f),
                            fontSize = 11.sp,
                            modifier = Modifier
                                .background(Color(0x33F4F0E6), RoundedCornerShape(999.dp))
                                .padding(horizontal = 10.dp, vertical = 4.dp),
                        )
                    }
                }

                // Bottom transport controls
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xDD000000))))
                        .padding(horizontal = if (isTv) 36.dp else 20.dp, vertical = 18.dp),
                ) {
                    val safeDuration = durationMs.coerceAtLeast(1L)
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Text(formatClockMs(positionMs), color = OnAirColors.Cream, fontSize = 12.sp)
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
                                shape = RoundedCornerShape(8.dp),
                            ) {
                                Icon(
                                    imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                    contentDescription = if (isPlaying) "Pause" else "Play",
                                    tint = Color.White,
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(if (isPlaying) "Pause" else "Play", color = Color.White)
                            }
                            IconButton(onClick = { onSeekDelta(30_000L) }) {
                                Icon(Icons.Default.Forward30, contentDescription = "Forward 30 seconds", tint = OnAirColors.Cream)
                            }
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedButton(onClick = { showAudioDialog = true }) {
                                Icon(Icons.Default.Audiotrack, contentDescription = null, tint = OnAirColors.Cream)
                                Spacer(Modifier.width(6.dp))
                                Text("Audio", color = OnAirColors.Cream)
                            }
                            OutlinedButton(onClick = { showSubDialog = true }) {
                                Icon(Icons.Default.Subtitles, contentDescription = null, tint = OnAirColors.Cream)
                                Spacer(Modifier.width(6.dp))
                                Text("Subtitles", color = OnAirColors.Cream)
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
                                    TextButton(
                                        onClick = {
                                            onSelectAudioTrack(gIdx, tIdx)
                                            showAudioDialog = false
                                        },
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Text(
                                            text = if (selected) "● $label" else label,
                                            color = if (selected) OnAirColors.Terracotta else OnAirColors.Cream,
                                        )
                                    }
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
                        TextButton(
                            onClick = {
                                onSelectSubtitleTrack(null, null)
                                showSubDialog = false
                            },
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text("Off", color = OnAirColors.Cream)
                        }
                        textGroups.forEachIndexed { gIdx, group ->
                            for (tIdx in 0 until group.length) {
                                val fmt = group.getTrackFormat(tIdx)
                                val label = listOfNotNull(fmt.label, fmt.language?.uppercase())
                                    .distinct()
                                    .joinToString(" · ")
                                    .ifBlank { "Subtitle ${gIdx + 1}" }
                                val selected = group.isTrackSelected(tIdx)
                                TextButton(
                                    onClick = {
                                        onSelectSubtitleTrack(gIdx, tIdx)
                                        showSubDialog = false
                                    },
                                    modifier = Modifier.fillMaxWidth(),
                                ) {
                                    Text(
                                        text = if (selected) "● $label" else label,
                                        color = if (selected) OnAirColors.Terracotta else OnAirColors.Cream,
                                    )
                                }
                            }
                        }
                    }
                },
                confirmButton = {
                    TextButton(onClick = { showSubDialog = false }) {
                        Text("Close", color = OnAirColors.Cream)
                    }
                },
            )
        }
    }
}
