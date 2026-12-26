package dev.onair

import android.app.UiModeManager
import android.content.res.Configuration
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import dev.onair.data.JellyfinApiClient
import dev.onair.data.PlaybackMode
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.playback.PlayerActivity
import dev.onair.ui.LoginScreen
import dev.onair.ui.OnAirViewModel
import dev.onair.ui.phone.PhoneHomeScreen
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.OnAirTheme
import dev.onair.ui.tv.TvHomeScreen
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    private val viewModel: OnAirViewModel by viewModels()

    private var pendingExternalPlan: ResolvedAndroidPlayback? = null
    private var launchedWholphin = false

    private val integratedPlayerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        viewModel.refreshAll()
    }

    private val externalPlayerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { activityResult ->
        val plan = pendingExternalPlan
        pendingExternalPlan = null
        if (plan != null) {
            val parsed = ExternalPlayerLauncher.parseExternalPlayerResult(activityResult.data)
            viewModel.handleExternalPlayerResult(plan, parsed)
        } else {
            viewModel.refreshAll()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val isTv = (getSystemService(UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION

        setContent {
            OnAirTheme {
                val state by viewModel.uiState.collectAsState()

                LaunchedEffect(state.statusBanner) {
                    val banner = state.statusBanner
                    if (!banner.isNullOrBlank()) {
                        Toast.makeText(this@MainActivity, banner, Toast.LENGTH_SHORT).show()
                        viewModel.clearBanner()
                    }
                }

                when {
                    state.isBooting -> {
                        Box(
                            modifier = Modifier
                                .fillMaxSize()
                                .background(OnAirColors.Obsidian),
                            contentAlignment = Alignment.Center,
                        ) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(16.dp),
                            ) {
                                OnAirBrandTitle(fontSize = 30.sp)
                                CircularProgressIndicator(color = OnAirColors.Terracotta)
                                Text("Connecting (Local LAN → Tailscale)…", color = OnAirColors.Muted, fontSize = 13.sp)
                            }
                        }
                    }

                    !state.session.isAuthenticated -> {
                        LoginScreen(
                            isTv = isTv,
                            state = state,
                            onSignInPassword = viewModel::signInWithPassword,
                            onStartQuickConnect = viewModel::startQuickConnect,
                        )
                    }

                    isTv -> {
                        TvHomeScreen(
                            state = state,
                            onSelectDay = viewModel::selectDay,
                            onSelectTab = viewModel::selectTab,
                            onRefresh = viewModel::refreshAll,
                            onPlayItem = { itemId, startTicks -> launchPlayback(itemId, startTicks) },
                            onToggleWatched = viewModel::toggleItemWatched,
                            onUpdatePlayback = viewModel::updatePlaybackSettings,
                            onUpdateServerUrls = viewModel::updateServerUrls,
                            onSignOut = viewModel::signOut,
                        )
                    }

                    else -> {
                        PhoneHomeScreen(
                            state = state,
                            onSelectDay = viewModel::selectDay,
                            onSelectTab = viewModel::selectTab,
                            onRefresh = viewModel::refreshAll,
                            onPlayItem = { itemId, startTicks -> launchPlayback(itemId, startTicks) },
                            onToggleWatched = viewModel::toggleItemWatched,
                            onUpdatePlayback = viewModel::updatePlaybackSettings,
                            onUpdateServerUrls = viewModel::updateServerUrls,
                            onSignOut = viewModel::signOut,
                        )
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        if (launchedWholphin) {
            launchedWholphin = false
            viewModel.refreshAll()
        }
    }

    private fun launchPlayback(itemId: String, startPositionTicks: Long?) {
        val session = viewModel.uiState.value.session
        if (!session.isAuthenticated) return

        when (session.playbackMode) {
            PlaybackMode.INTEGRATED -> {
                integratedPlayerLauncher.launch(PlayerActivity.createIntent(this, itemId, startPositionTicks))
            }

            PlaybackMode.WHOLPHIN -> {
                val posMs = (startPositionTicks ?: 0L) / 10_000L
                val intent = ExternalPlayerLauncher.buildWholphinIntent(
                    context = this,
                    itemId = itemId,
                    serverId = session.serverId,
                    userId = session.userId,
                    positionMs = posMs,
                )
                try {
                    launchedWholphin = true
                    startActivity(intent)
                } catch (_: Exception) {
                    launchedWholphin = false
                    Toast.makeText(
                        this,
                        "Wholphin not found — falling back to built-in player.",
                        Toast.LENGTH_SHORT,
                    ).show()
                    integratedPlayerLauncher.launch(PlayerActivity.createIntent(this, itemId, startPositionTicks))
                }
            }

            PlaybackMode.EXTERNAL -> {
                lifecycleScope.launch {
                    val planRes = JellyfinApiClient.requestPlaybackPlan(
                        session = session,
                        itemId = itemId,
                        startPositionTicks = startPositionTicks,
                    )
                    planRes.onSuccess { plan ->
                        pendingExternalPlan = plan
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
                        val title = if (plan.subtitle.isNotBlank()) "${plan.title} — ${plan.subtitle}" else plan.title
                        val intent = ExternalPlayerLauncher.buildExternalVideoIntent(
                            streamUrl = plan.directRawStreamUrl,
                            title = title,
                            startPositionMs = plan.startPositionTicks / 10_000L,
                            targetPackage = session.externalPlayerPackage.ifBlank { null },
                        )
                        try {
                            externalPlayerLauncher.launch(intent)
                        } catch (_: Exception) {
                            pendingExternalPlan = null
                            Toast.makeText(
                                this@MainActivity,
                                "External player unavailable — using built-in player.",
                                Toast.LENGTH_SHORT,
                            ).show()
                            integratedPlayerLauncher.launch(PlayerActivity.createIntent(this@MainActivity, itemId, startPositionTicks))
                        }
                    }.onFailure { err ->
                        Toast.makeText(
                            this@MainActivity,
                            err.message ?: "Could not load stream.",
                            Toast.LENGTH_LONG,
                        ).show()
                    }
                }
            }
        }
    }
}
