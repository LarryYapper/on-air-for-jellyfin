package dev.onair.playback

import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.os.Bundle
import android.view.KeyEvent
import android.view.SurfaceHolder
import android.view.SurfaceView
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import dev.jdtech.mpv.MPVLib
import dev.onair.data.JellyfinApiClient
import dev.onair.data.LanguagePrefs
import dev.onair.data.MediaTrackOption
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.data.SessionState
import dev.onair.data.SessionStore
import dev.onair.data.SubtitleColorPreset
import dev.onair.data.SubtitleSizePreset
import dev.onair.data.SubtitleStylePrefs
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.OnAirTheme
import dev.onair.ui.theme.formatClockMs
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking

/**
 * Embedded libmpv Direct-Play Video Player Activity for Android Phone & TV.
 * Plays MKV, 4K HDR/Dolby Vision, 10-bit H.264/HEVC/AV1, DTS/TrueHD/AC3, and ASS/PGS subtitles
 * directly inside On Air with zero server transcoding and automatic Jellyfin resume sync.
 */
class MpvPlayerActivity : ComponentActivity() {
    companion object {
        const val EXTRA_ITEM_ID = "item_id"
        const val EXTRA_START_TICKS = "start_ticks"

        fun createIntent(context: Context, itemId: String, startPositionTicks: Long? = null): Intent {
            return Intent(context, MpvPlayerActivity::class.java).apply {
                putExtra(EXTRA_ITEM_ID, itemId)
                if (startPositionTicks != null) {
                    putExtra(EXTRA_START_TICKS, startPositionTicks)
                }
            }
        }
    }

    private var mpvInitialized = false
    private var surfaceAttached = false
    private var pendingLoadPlan: ResolvedAndroidPlayback? = null
    private var activeSession: SessionState? = null
    private var activePlan: ResolvedAndroidPlayback? = null
    private var reportedStop = false

    private val hudVisibleState = mutableStateOf(true)
    private val isPlayingState = mutableStateOf(false)
    private val isBufferingState = mutableStateOf(true)
    private val statusOverlayTextState = mutableStateOf<String?>("Starting Direct Play (mpv)…")
    private val trackStatusTextState = mutableStateOf<String?>(null)
    private val positionMsState = mutableLongStateOf(0L)
    private val durationMsState = mutableLongStateOf(0L)
    private val errorState = mutableStateOf<String?>(null)
    private val planState = mutableStateOf<ResolvedAndroidPlayback?>(null)
    private val selectedAudioIndexState = mutableIntStateOf(1)
    private val selectedSubtitleIndexState = mutableIntStateOf(0) // 0 = Off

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

        if (!initMpvEngine()) {
            // Graceful fallback to ExoPlayer if native libmpv cannot load on this device
            startActivity(PlayerActivity.createIntent(this, itemId, explicitStartTicks))
            finish()
            return
        }

        setContent {
            OnAirTheme {
                MpvPlayerScreen(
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
                    selectedAudioIdx = selectedAudioIndexState.intValue,
                    selectedSubIdx = selectedSubtitleIndexState.intValue,
                    onSurfaceCreated = { holder ->
                        if (mpvInitialized) {
                            MPVLib.attachSurface(holder.surface)
                            surfaceAttached = true
                            MPVLib.setOptionString("force-window", "yes")
                            MPVLib.setPropertyString("vo", "gpu")
                            pendingLoadPlan?.let { p ->
                                pendingLoadPlan = null
                                loadStreamIntoMpv(p)
                            }
                        }
                    },
                    onSurfaceChanged = { width, height ->
                        if (mpvInitialized && width > 0 && height > 0) {
                            MPVLib.setPropertyString("android-surface-size", "${width}x${height}")
                        }
                    },
                    onSurfaceDestroyed = {
                        if (mpvInitialized && surfaceAttached) {
                            MPVLib.setPropertyString("vo", "null")
                            MPVLib.setOptionString("force-window", "no")
                            MPVLib.detachSurface()
                            surfaceAttached = false
                        }
                    },
                    onToggleHud = { hudVisibleState.value = !hudVisibleState.value },
                    onTogglePlayPause = { togglePlayPause() },
                    onSeekDelta = { deltaSec -> seekRelative(deltaSec) },
                    onSeekToMs = { targetMs -> seekAbsoluteMs(targetMs) },
                    onSelectAudio = { oneBasedAid, label ->
                        selectAudioTrack(oneBasedAid, label)
                    },
                    onSelectSubtitle = { oneBasedSidOrZero, label ->
                        selectSubtitleTrack(oneBasedSidOrZero, label)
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
            applySubtitleStyleToMpv(session.subtitleStyle)
            statusOverlayTextState.value = "Negotiating Direct Play…"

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
                if (plan.runTimeTicks > 0L) {
                    durationMsState.longValue = plan.runTimeTicks / 10_000L
                }
                if (surfaceAttached) {
                    loadStreamIntoMpv(plan)
                } else {
                    pendingLoadPlan = plan
                }
                JellyfinApiClient.reportPlaybackEvent(
                    session = session,
                    endpoint = "Sessions/Playing",
                    itemId = plan.itemId,
                    mediaSourceId = plan.mediaSourceId,
                    playSessionId = plan.playSessionId,
                    playMethod = "DirectPlay",
                    positionTicks = plan.startPositionTicks,
                    isPaused = false,
                )
            }.onFailure { err ->
                isBufferingState.value = false
                statusOverlayTextState.value = null
                errorState.value = err.message ?: "Unable to start playback."
            }
        }

        // Poll mpv properties smoothly for HUD clock, buffering state & 10s Jellyfin progress sync
        lifecycleScope.launch {
            var ticks = 0
            while (true) {
                delay(500L)
                if (!mpvInitialized) continue
                runCatching {
                    val posSec = MPVLib.getPropertyDouble("time-pos")
                    val durSec = MPVLib.getPropertyDouble("duration")
                    val paused = MPVLib.getPropertyBoolean("pause") ?: false
                    val caching = MPVLib.getPropertyBoolean("paused-for-cache") ?: false
                    val eof = MPVLib.getPropertyBoolean("eof-reached") ?: false

                    if (posSec != null && posSec >= 0.0) {
                        positionMsState.longValue = (posSec * 1000.0).toLong()
                        if (!caching && statusOverlayTextState.value != null) {
                            statusOverlayTextState.value = null
                        }
                    }
                    if (durSec != null && durSec > 0.0) {
                        durationMsState.longValue = (durSec * 1000.0).toLong()
                    }
                    isPlayingState.value = !paused && !eof
                    isBufferingState.value = caching || (posSec == null && errorState.value == null)

                    if (eof && durationMsState.longValue > 0L) {
                        finish()
                    }
                }
                ticks++
                if (ticks % 20 == 0) {
                    reportCurrentProgress()
                }
            }
        }
    }

    private fun initMpvEngine(): Boolean {
        return runCatching {
            MPVLib.create(applicationContext)
            MPVLib.setOptionString("profile", "fast")
            MPVLib.setOptionString("vo", "gpu")
            MPVLib.setOptionString("gpu-context", "android")
            MPVLib.setOptionString("opengl-es", "yes")
            MPVLib.setOptionString("hwdec", "mediacodec-copy")
            MPVLib.setOptionString("hwdec-codecs", "all")
            MPVLib.setOptionString("ao", "audiotrack,opensles")
            MPVLib.setOptionString("keep-open", "yes")
            MPVLib.setOptionString("save-position-on-quit", "no")
            MPVLib.setOptionString("cache", "yes")
            MPVLib.setOptionString("demuxer-max-bytes", "64MiB")
            MPVLib.setOptionString("demuxer-max-back-bytes", "32MiB")
            MPVLib.setOptionString("sub-auto", "no")
            MPVLib.setOptionString("ytdl", "no")
            MPVLib.init()
            mpvInitialized = true
            true
        }.getOrElse {
            mpvInitialized = false
            false
        }
    }

    private fun applySubtitleStyleToMpv(style: SubtitleStylePrefs) {
        if (!mpvInitialized) return
        runCatching {
            val scale = when (style.size) {
                SubtitleSizePreset.SMALL -> "0.8"
                SubtitleSizePreset.MEDIUM -> "1.0"
                SubtitleSizePreset.LARGE -> "1.25"
                SubtitleSizePreset.XL -> "1.5"
            }
            val hexColor = when (style.color) {
                SubtitleColorPreset.WHITE -> "#FFFFFFFF"
                SubtitleColorPreset.YELLOW -> "#FFFFE066"
                SubtitleColorPreset.CREAM -> "#FFF4F0E6"
            }
            MPVLib.setPropertyString("sub-scale", scale)
            MPVLib.setPropertyString("sub-color", hexColor)
            MPVLib.setPropertyString("sub-border-size", "2.5")
        }
    }

    private fun loadStreamIntoMpv(plan: ResolvedAndroidPlayback) {
        if (!mpvInitialized) return
        runCatching {
            val session = activeSession
            val audioPref = LanguagePrefs.normalizeAudioCode(session?.preferredAudioLanguage)
            val subPref = LanguagePrefs.normalizeSubtitleCode(session?.preferredSubtitleLanguage)

            if (audioPref == LanguagePrefs.AUDIO_ORIGINAL) {
                MPVLib.setPropertyString("alang", "")
            } else {
                MPVLib.setPropertyString("alang", LanguagePrefs.mpvLanguageList(audioPref))
            }

            if (subPref == LanguagePrefs.SUBTITLE_OFF) {
                MPVLib.setPropertyString("slang", "")
                MPVLib.setPropertyString("sid", "no")
                selectedSubtitleIndexState.intValue = 0
            } else {
                MPVLib.setPropertyString("slang", LanguagePrefs.mpvLanguageList(subPref))
                MPVLib.setPropertyString("sid", "auto")
            }

            val audioOneBased = plan.audioTracks.indexOfFirst { it.index == plan.selectedAudioIndex }
            if (audioOneBased >= 0) {
                selectedAudioIndexState.intValue = audioOneBased + 1
            }

            val startSec = (plan.startPositionTicks / 10_000_000.0).coerceAtLeast(0.0)
            if (startSec > 2.0) {
                MPVLib.setOptionString("start", startSec.toInt().toString())
            }
            MPVLib.command(arrayOf("loadfile", plan.directRawStreamUrl, "replace"))

            // Attach external text subtitles (if any) cleanly
            plan.subtitleTracks
                .filter { !it.vttUrl.isNullOrBlank() }
                .take(8)
                .forEachIndexed { idx, sub ->
                    val shouldSelect = subPref != LanguagePrefs.SUBTITLE_OFF && plan.selectedSubtitleIndex == sub.index
                    val selectFlag = if (shouldSelect) "select" else "auto"
                    MPVLib.command(arrayOf("sub-add", sub.vttUrl!!, selectFlag, sub.label, sub.language))
                    if (shouldSelect) {
                        selectedSubtitleIndexState.intValue = idx + 1
                    }
                }

            if (subPref == LanguagePrefs.SUBTITLE_OFF) {
                MPVLib.setPropertyString("sid", "no")
            }
        }.onFailure { err ->
            errorState.value = err.message ?: "mpv failed to open stream."
        }
    }

    private fun togglePlayPause() {
        if (!mpvInitialized) return
        runCatching {
            val paused = MPVLib.getPropertyBoolean("pause") ?: false
            MPVLib.setPropertyBoolean("pause", !paused)
            isPlayingState.value = paused
            reportCurrentProgress()
        }
    }

    private fun seekRelative(deltaSeconds: Int) {
        if (!mpvInitialized) return
        runCatching {
            MPVLib.command(arrayOf("seek", deltaSeconds.toString(), "relative"))
        }
    }

    private fun seekAbsoluteMs(targetMs: Long) {
        if (!mpvInitialized) return
        val sec = (targetMs.coerceAtLeast(0L) / 1000.0)
        positionMsState.longValue = targetMs.coerceAtLeast(0L)
        runCatching {
            MPVLib.command(arrayOf("seek", sec.toString(), "absolute"))
        }
    }

    private fun selectAudioTrack(oneBasedAid: Int, label: String) {
        if (!mpvInitialized) return
        selectedAudioIndexState.intValue = oneBasedAid
        trackStatusTextState.value = "Audio: $label"
        runCatching { MPVLib.setPropertyInt("aid", oneBasedAid) }
        lifecycleScope.launch {
            delay(1000L)
            trackStatusTextState.value = null
        }
    }

    private fun selectSubtitleTrack(oneBasedSidOrZero: Int, label: String) {
        if (!mpvInitialized) return
        selectedSubtitleIndexState.intValue = oneBasedSidOrZero
        trackStatusTextState.value = if (oneBasedSidOrZero == 0) "Subtitles: Off" else "Subtitles: $label"
        runCatching {
            if (oneBasedSidOrZero == 0) {
                MPVLib.setPropertyString("sid", "no")
            } else {
                MPVLib.setPropertyInt("sid", oneBasedSidOrZero)
            }
        }
        lifecycleScope.launch {
            delay(1000L)
            trackStatusTextState.value = null
        }
    }

    private fun reportCurrentProgress() {
        val session = activeSession ?: return
        val plan = activePlan ?: return
        val posTicks = positionMsState.longValue.coerceAtLeast(0L) * 10_000L
        val paused = !isPlayingState.value
        lifecycleScope.launch {
            JellyfinApiClient.reportPlaybackEvent(
                session = session,
                endpoint = "Sessions/Playing/Progress",
                itemId = plan.itemId,
                mediaSourceId = plan.mediaSourceId,
                playSessionId = plan.playSessionId,
                playMethod = "DirectPlay",
                positionTicks = posTicks,
                isPaused = paused,
            )
        }
    }

    private fun reportStoppedIfNeeded() {
        if (reportedStop) return
        reportedStop = true
        val session = activeSession ?: return
        val plan = activePlan ?: return
        val posTicks = positionMsState.longValue.coerceAtLeast(0L) * 10_000L
        runBlocking {
            JellyfinApiClient.reportPlaybackEvent(
                session = session,
                endpoint = "Sessions/Playing/Stopped",
                itemId = plan.itemId,
                mediaSourceId = plan.mediaSourceId,
                playSessionId = plan.playSessionId,
                playMethod = "DirectPlay",
                positionTicks = posTicks,
                isPaused = true,
            )
        }
    }

    override fun onKeyDown(keyCode: Int, event: KeyEvent?): Boolean {
        return when (keyCode) {
            KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                hudVisibleState.value = true
                togglePlayPause()
                true
            }
            KeyEvent.KEYCODE_DPAD_LEFT, KeyEvent.KEYCODE_MEDIA_REWIND -> {
                hudVisibleState.value = true
                seekRelative(-10)
                true
            }
            KeyEvent.KEYCODE_DPAD_RIGHT, KeyEvent.KEYCODE_MEDIA_FAST_FORWARD -> {
                hudVisibleState.value = true
                seekRelative(30)
                true
            }
            KeyEvent.KEYCODE_BACK -> {
                finish()
                true
            }
            else -> super.onKeyDown(keyCode, event)
        }
    }

    override fun onPause() {
        super.onPause()
        if (mpvInitialized) {
            runCatching { MPVLib.setPropertyBoolean("pause", true) }
        }
    }

    override fun finish() {
        val plan = activePlan
        if (plan != null) {
            val dur = durationMsState.longValue
            val pos = positionMsState.longValue
            val completed = dur > 0L && pos >= (dur * 90L) / 100L
            setResult(
                RESULT_OK,
                Intent()
                    .putExtra("itemId", plan.itemId)
                    .putExtra("completed", completed),
            )
        }
        super.finish()
    }

    override fun onDestroy() {
        reportStoppedIfNeeded()
        if (mpvInitialized) {
            runCatching {
                if (surfaceAttached) {
                    MPVLib.detachSurface()
                    surfaceAttached = false
                }
                MPVLib.destroy()
            }
            mpvInitialized = false
        }
        super.onDestroy()
    }

    private fun hideSystemBars() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.hide(WindowInsetsCompat.Type.systemBars())
        controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    }
}

@Composable
private fun MpvPlayerScreen(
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
    selectedAudioIdx: Int,
    selectedSubIdx: Int,
    onSurfaceCreated: (SurfaceHolder) -> Unit,
    onSurfaceChanged: (Int, Int) -> Unit,
    onSurfaceDestroyed: () -> Unit,
    onToggleHud: () -> Unit,
    onTogglePlayPause: () -> Unit,
    onSeekDelta: (Int) -> Unit,
    onSeekToMs: (Long) -> Unit,
    onSelectAudio: (Int, String) -> Unit,
    onSelectSubtitle: (Int, String) -> Unit,
    onBack: () -> Unit,
) {
    var showAudioDialog by remember { mutableStateOf(false) }
    var showSubtitleDialog by remember { mutableStateOf(false) }

    LaunchedEffect(hudVisible, isPlaying, showAudioDialog, showSubtitleDialog) {
        if (hudVisible && isPlaying && !showAudioDialog && !showSubtitleDialog) {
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
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                SurfaceView(ctx).apply {
                    holder.addCallback(object : SurfaceHolder.Callback {
                        override fun surfaceCreated(holder: SurfaceHolder) = onSurfaceCreated(holder)
                        override fun surfaceChanged(holder: SurfaceHolder, format: Int, width: Int, height: Int) =
                            onSurfaceChanged(width, height)
                        override fun surfaceDestroyed(holder: SurfaceHolder) = onSurfaceDestroyed()
                    })
                }
            },
        )

        if (isBuffering && error == null) {
            Column(
                modifier = Modifier.align(Alignment.Center),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                CircularProgressIndicator(color = OnAirColors.Terracotta)
                if (!statusOverlayText.isNullOrBlank()) {
                    Text(
                        text = statusOverlayText,
                        color = OnAirColors.Cream,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        modifier = Modifier
                            .background(Color(0xB8141311), RoundedCornerShape(999.dp))
                            .padding(horizontal = 14.dp, vertical = 6.dp),
                    )
                }
            }
        }

        if (!trackStatusText.isNullOrBlank()) {
            Text(
                text = trackStatusText,
                color = OnAirColors.Cream,
                fontSize = 12.sp,
                fontWeight = FontWeight.Medium,
                modifier = Modifier
                    .align(Alignment.BottomEnd)
                    .padding(end = 24.dp, bottom = 92.dp)
                    .background(Color(0xD6141311), RoundedCornerShape(999.dp))
                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(999.dp))
                    .padding(horizontal = 12.dp, vertical = 6.dp),
            )
        }

        if (error != null) {
            Column(
                modifier = Modifier
                    .align(Alignment.Center)
                    .padding(24.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Playback Error", color = OnAirColors.Cream, fontSize = 20.sp, fontWeight = FontWeight.Bold)
                Text(error, color = OnAirColors.Muted, fontSize = 14.sp)
                Button(
                    onClick = onBack,
                    colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                ) {
                    Text("Back to On Air", color = Color.White)
                }
            }
        }

        AnimatedVisibility(
            visible = hudVisible && error == null,
            enter = fadeIn(),
            exit = fadeOut(),
            modifier = Modifier.fillMaxSize(),
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                // Top Bar
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.TopCenter)
                        .background(Brush.verticalGradient(listOf(Color(0xCC000000), Color.Transparent)))
                        .padding(horizontal = if (isTv) 36.dp else 18.dp, vertical = 16.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = OnAirColors.Cream)
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = plan?.title.orEmpty(),
                            color = OnAirColors.Cream,
                            fontSize = if (isTv) 20.sp else 17.sp,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        if (!plan?.subtitle.isNullOrBlank()) {
                            Text(
                                text = plan?.subtitle.orEmpty(),
                                color = OnAirColors.Cream.copy(alpha = 0.78f),
                                fontSize = 13.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                    Text(
                        text = "Direct Play · mpv",
                        color = OnAirColors.SageGreen,
                        fontSize = 11.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .background(Color(0x88141311), RoundedCornerShape(999.dp))
                            .border(1.dp, OnAirColors.SageGreen.copy(alpha = 0.45f), RoundedCornerShape(999.dp))
                            .padding(horizontal = 10.dp, vertical = 4.dp),
                    )
                }

                // Bottom Controls
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .align(Alignment.BottomCenter)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xE0000000))))
                        .padding(horizontal = if (isTv) 36.dp else 18.dp, vertical = 16.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    val safeDuration = durationMs.coerceAtLeast(1L)
                    Slider(
                        value = positionMs.coerceIn(0L, safeDuration).toFloat(),
                        onValueChange = { onSeekToMs(it.toLong()) },
                        valueRange = 0f..safeDuration.toFloat(),
                        colors = SliderDefaults.colors(
                            thumbColor = OnAirColors.Terracotta,
                            activeTrackColor = OnAirColors.Terracotta,
                            inactiveTrackColor = Color(0x55F4F0E6),
                        ),
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            IconButton(onClick = onTogglePlayPause) {
                                Icon(
                                    imageVector = if (isPlaying) Icons.Default.Pause else Icons.Default.PlayArrow,
                                    contentDescription = if (isPlaying) "Pause" else "Play",
                                    tint = OnAirColors.Cream,
                                    modifier = Modifier.size(30.dp),
                                )
                            }
                            IconButton(onClick = { onSeekDelta(-10) }) {
                                Icon(Icons.Default.Replay10, contentDescription = "Rewind 10s", tint = OnAirColors.Cream)
                            }
                            IconButton(onClick = { onSeekDelta(30) }) {
                                Icon(Icons.Default.Forward30, contentDescription = "Forward 30s", tint = OnAirColors.Cream)
                            }
                            Spacer(Modifier.width(6.dp))
                            Text(
                                text = "${formatClockMs(positionMs)} / ${formatClockMs(durationMs)}",
                                color = OnAirColors.Cream,
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Medium,
                            )
                        }

                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if ((plan?.audioTracks?.size ?: 0) > 1) {
                                IconButton(onClick = { showAudioDialog = true }) {
                                    Icon(Icons.Default.Audiotrack, contentDescription = "Audio Track", tint = OnAirColors.Cream)
                                }
                            }
                            if ((plan?.subtitleTracks?.size ?: 0) > 0) {
                                IconButton(onClick = { showSubtitleDialog = true }) {
                                    Icon(Icons.Default.Subtitles, contentDescription = "Subtitles", tint = OnAirColors.Cream)
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    if (showAudioDialog && plan != null) {
        MpvTrackPickerDialog(
            title = "Audio Track",
            tracks = plan.audioTracks,
            includeOff = false,
            selectedOneBased = selectedAudioIdx,
            onPick = { idx, label ->
                showAudioDialog = false
                onSelectAudio(idx, label)
            },
            onDismiss = { showAudioDialog = false },
        )
    }

    if (showSubtitleDialog && plan != null) {
        MpvTrackPickerDialog(
            title = "Subtitles",
            tracks = plan.subtitleTracks,
            includeOff = true,
            selectedOneBased = selectedSubIdx,
            onPick = { idx, label ->
                showSubtitleDialog = false
                onSelectSubtitle(idx, label)
            },
            onDismiss = { showSubtitleDialog = false },
        )
    }
}

@Composable
private fun MpvTrackPickerDialog(
    title: String,
    tracks: List<MediaTrackOption>,
    includeOff: Boolean,
    selectedOneBased: Int,
    onPick: (Int, String) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = OnAirColors.Surface,
        title = { Text(title, color = OnAirColors.Cream, fontWeight = FontWeight.Bold) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (includeOff) {
                    TextButton(onClick = { onPick(0, "Off") }, modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = if (selectedOneBased == 0) "✓ Off" else "Off",
                            color = if (selectedOneBased == 0) OnAirColors.Terracotta else OnAirColors.Cream,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
                tracks.forEachIndexed { idx, track ->
                    val oneBased = idx + 1
                    val selected = selectedOneBased == oneBased
                    TextButton(onClick = { onPick(oneBased, track.label) }, modifier = Modifier.fillMaxWidth()) {
                        Text(
                            text = if (selected) "✓ ${track.label}" else track.label,
                            color = if (selected) OnAirColors.Terracotta else OnAirColors.Cream,
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = OnAirColors.Muted)
            }
        },
    )
}
