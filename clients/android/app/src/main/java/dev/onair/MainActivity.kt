package dev.onair

import android.app.UiModeManager
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color as AndroidColor
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.lifecycleScope
import dev.onair.data.JellyfinApiClient
import dev.onair.data.PlaybackMode
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.data.UpdateChecker
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.playback.MpvPlayerActivity
import dev.onair.playback.PlayerActivity
import dev.onair.playback.TvChannelSync
import dev.onair.ui.LoginScreen
import dev.onair.ui.OnAirViewModel
import dev.onair.ui.SetupWizardScreen
import dev.onair.ui.phone.PhoneHomeScreen
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.OnAirTheme
import dev.onair.ui.tv.TvHomeScreen
import kotlinx.coroutines.launch
import java.io.File

class MainActivity : ComponentActivity() {
    private val viewModel: OnAirViewModel by viewModels()

    private var pendingExternalPlan: ResolvedAndroidPlayback? = null
    private var launchedExternalClient = false
    private val pendingDeepLinkItemId = mutableStateOf<String?>(null)

    private val integratedPlayerLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { activityResult ->
        val data = activityResult.data
        val finishedItemId = data?.getStringExtra("itemId")
        val completed = data?.getBooleanExtra("completed", false) == true
        if (completed && !finishedItemId.isNullOrBlank()) {
            viewModel.markItemCompletedOptimistically(finishedItemId)
        }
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
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(AndroidColor.TRANSPARENT),
        )
        super.onCreate(savedInstanceState)

        captureDeepLinkIntent(intent)

        val isTv = (getSystemService(UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION

        setContent {
            OnAirTheme {
                val state by viewModel.uiState.collectAsState()
                val deepLinkItem by pendingDeepLinkItemId

                // Handle Projectivy Launcher / Android TV Home Channel deep links (`onair://play?itemId=...`)
                LaunchedEffect(deepLinkItem, state.isBooting, state.session.isAuthenticated) {
                    val targetId = deepLinkItem
                    if (!targetId.isNullOrBlank() && !state.isBooting && state.session.isAuthenticated) {
                        pendingDeepLinkItemId.value = null
                        launchPlayback(targetId, null, "")
                    }
                }

                // On Android Phone, show quick Toast for status banners; on Android TV, TvHomeScreen renders
                // a floating Top-Right overlay toast (zIndex 50f) for both errors and status banners.
                if (!isTv) {
                    LaunchedEffect(state.statusBanner) {
                        val banner = state.statusBanner
                        if (!banner.isNullOrBlank()) {
                            Toast.makeText(this@MainActivity, banner, Toast.LENGTH_SHORT).show()
                            viewModel.clearBanner()
                        }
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
                                Text("Connecting (Home LAN → Remote)…", color = OnAirColors.Muted, fontSize = 13.sp)
                            }
                        }
                    }

                    !state.session.isAuthenticated || state.isAddingUser -> {
                        LoginScreen(
                            isTv = isTv,
                            state = state,
                            onDiscoverServers = viewModel::discoverServers,
                            onLoadPublicUsers = viewModel::loadPublicUsers,
                            onSelectProfileSlot = viewModel::switchServerProfile,
                            onSwitchUserProfile = viewModel::switchUserProfile,
                            onCancelAddUser = viewModel::cancelAddUser,
                            onSignInPassword = viewModel::signInWithPassword,
                            onStartQuickConnect = viewModel::startQuickConnect,
                        )
                    }

                    state.needsPlayerSetup -> {
                        SetupWizardScreen(
                            isTv = isTv,
                            state = state,
                            onRefreshPlayers = viewModel::refreshDetectedClients,
                            onComplete = viewModel::completePlayerSetup,
                            onSkip = viewModel::skipPlayerSetup,
                        )
                    }

                    isTv -> {
                        TvHomeScreen(
                            state = state,
                            onSelectDay = viewModel::selectDay,
                            onSelectTab = viewModel::selectTab,
                            onRefresh = viewModel::refreshAll,
                            onPlayItem = { itemId, startTicks, title -> launchPlayback(itemId, startTicks, title) },
                            onPlaySeriesNextEpisode = { seriesId, title ->
                                viewModel.resolveAndPlaySeriesNextEpisode(seriesId, title) { epId, startTicks, resolvedTitle ->
                                    launchPlayback(epId, startTicks, resolvedTitle)
                                }
                            },
                            onToggleWatched = viewModel::toggleItemWatched,
                            onRestoreWaitingShow = viewModel::restoreWaitingShow,
                            onDismissReadyWaiting = viewModel::dismissReadyWaitingBanner,
                            onLoadBrowseMovies = viewModel::loadBrowseMovies,
                            onScheduleMovie = viewModel::scheduleMovie,
                            onUnscheduleMovie = viewModel::unscheduleMovie,
                            onToggleMovieWatchlist = viewModel::toggleMovieWatchlist,
                            onToggleMovieWatched = viewModel::toggleMovieWatched,
                            onUpdatePlayback = viewModel::updatePlaybackSettings,
                            onUpdateLanguagePrefs = viewModel::updateLanguagePreferences,
                            onRefreshPlayers = viewModel::refreshDetectedClients,
                            onOpenPlayerWizard = viewModel::openPlayerSetupWizard,
                            onSwitchUserProfile = viewModel::switchUserProfile,
                            onAddUser = viewModel::beginAddUser,
                            onSwitchServerProfile = viewModel::switchServerProfile,
                            onUpdateServerUrls = viewModel::updateServerUrls,
                            onForceHomeConnection = viewModel::forceConnectHomeServer,
                            onSignOut = viewModel::signOut,
                            onCheckUpdates = { viewModel.checkForUpdates(silent = false) },
                            onDownloadUpdate = { viewModel.downloadUpdateApk(::installDownloadedApk) },
                            onDismissUpdate = viewModel::dismissUpdateBanner,
                            onDismissServerPluginMismatch = viewModel::dismissServerPluginMismatch,
                            onClearBanner = viewModel::clearBanner,
                        )
                    }

                    else -> {
                        PhoneHomeScreen(
                            state = state,
                            onSelectDay = viewModel::selectDay,
                            onSelectTab = viewModel::selectTab,
                            onRefresh = viewModel::refreshAll,
                            onPlayItem = { itemId, startTicks, title -> launchPlayback(itemId, startTicks, title) },
                            onPlaySeriesNextEpisode = { seriesId, title ->
                                viewModel.resolveAndPlaySeriesNextEpisode(seriesId, title) { epId, startTicks, resolvedTitle ->
                                    launchPlayback(epId, startTicks, resolvedTitle)
                                }
                            },
                            onToggleWatched = viewModel::toggleItemWatched,
                            onRestoreWaitingShow = viewModel::restoreWaitingShow,
                            onDismissReadyWaiting = viewModel::dismissReadyWaitingBanner,
                            onLoadBrowseMovies = viewModel::loadBrowseMovies,
                            onScheduleMovie = viewModel::scheduleMovie,
                            onUnscheduleMovie = viewModel::unscheduleMovie,
                            onToggleMovieWatchlist = viewModel::toggleMovieWatchlist,
                            onToggleMovieWatched = viewModel::toggleMovieWatched,
                            onUpdatePlayback = viewModel::updatePlaybackSettings,
                            onUpdateLanguagePrefs = viewModel::updateLanguagePreferences,
                            onRefreshPlayers = viewModel::refreshDetectedClients,
                            onOpenPlayerWizard = viewModel::openPlayerSetupWizard,
                            onSwitchUserProfile = viewModel::switchUserProfile,
                            onAddUser = viewModel::beginAddUser,
                            onSwitchServerProfile = viewModel::switchServerProfile,
                            onUpdateServerUrls = viewModel::updateServerUrls,
                            onForceHomeConnection = viewModel::forceConnectHomeServer,
                            onSignOut = viewModel::signOut,
                            onCheckUpdates = { viewModel.checkForUpdates(silent = false) },
                            onDownloadUpdate = { viewModel.downloadUpdateApk(::installDownloadedApk) },
                            onDismissUpdate = viewModel::dismissUpdateBanner,
                            onDismissServerPluginMismatch = viewModel::dismissServerPluginMismatch,
                        )
                    }
                }
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        captureDeepLinkIntent(intent)
    }

    private fun captureDeepLinkIntent(intent: Intent?) {
        val itemId = TvChannelSync.parsePlayItemId(intent?.data)
        if (!itemId.isNullOrBlank()) {
            pendingDeepLinkItemId.value = itemId
        }
    }

    override fun onResume() {
        super.onResume()
        viewModel.syncUpdateDownloadState()
        if (launchedExternalClient) {
            launchedExternalClient = false
            viewModel.refreshAll()
        } else {
            viewModel.refreshIfStaleOrDateChanged()
        }
    }

    private fun installDownloadedApk(apkFile: File) {
        if (!UpdateChecker.canRequestPackageInstalls(this)) {
            Toast.makeText(
                this,
                "Allow 'Install unknown apps' for On Air, then tap Download & Install again.",
                Toast.LENGTH_LONG,
            ).show()
            runCatching { startActivity(UpdateChecker.buildUnknownSourcesSettingsIntent(this)) }
            return
        }
        runCatching {
            startActivity(UpdateChecker.buildInstallApkIntent(this, apkFile))
        }.onFailure { err ->
            Toast.makeText(
                this,
                err.message ?: "Could not open Android package installer.",
                Toast.LENGTH_LONG,
            ).show()
        }
    }

    private fun launchPlayback(itemId: String, startPositionTicks: Long?, title: String = "") {
        val state = viewModel.uiState.value
        val session = state.session
        if (!session.isAuthenticated) return

        // Check if this item is an external show (in DayPlan OR WeekPlan) -> open its watch URL directly!
        val dayExt = (state.dayPlan?.today?.items.orEmpty() + state.dayPlan?.tomorrow?.items.orEmpty())
            .firstOrNull { it.isExternal && (it.itemId.equals(itemId, ignoreCase = true) || it.seriesId.equals(itemId, ignoreCase = true)) }
        val weekShowExt = state.weekPlan?.activeShows.orEmpty()
            .firstOrNull { it.isExternal && it.seriesId.equals(itemId, ignoreCase = true) }
        val weekEntryExt = state.weekPlan?.cells.orEmpty().flatMap { it.entries }
            .firstOrNull { it.isExternal && it.seriesId.equals(itemId, ignoreCase = true) }

        val extUrl = dayExt?.externalUrl ?: weekShowExt?.externalUrl ?: weekEntryExt?.externalUrl
        val extService = dayExt?.externalService ?: weekShowExt?.externalService ?: weekEntryExt?.externalService
        val extTitle = dayExt?.title ?: weekShowExt?.displayTitle ?: weekEntryExt?.title ?: title
        if (dayExt != null || weekShowExt != null || weekEntryExt != null) {
            val url = extUrl?.trim().orEmpty()
            if (url.isNotBlank()) {
                runCatching {
                    val intent = Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    startActivity(intent)
                }.onFailure {
                    Toast.makeText(this, "Could not open ${extService ?: "external"} link.", Toast.LENGTH_SHORT).show()
                }
            } else {
                Toast.makeText(
                    this,
                    "$extTitle (${extService ?: "External"}) has no watch link set.",
                    Toast.LENGTH_SHORT,
                ).show()
            }
            return
        }

        when (session.playbackMode) {
            PlaybackMode.INTEGRATED -> {
                integratedPlayerLauncher.launch(PlayerActivity.createIntent(this, itemId, startPositionTicks))
            }

            PlaybackMode.INTEGRATED_MPV -> {
                integratedPlayerLauncher.launch(MpvPlayerActivity.createIntent(this, itemId, startPositionTicks))
            }

            PlaybackMode.WHOLPHIN -> {
                launchJellyfinClientHandoff(
                    clientId = ExternalPlayerLauncher.CLIENT_WHOLPHIN,
                    itemId = itemId,
                    title = title,
                    startPositionTicks = startPositionTicks,
                )
            }

            PlaybackMode.JELLYFIN_CLIENT -> {
                val clientId = session.preferredClientId.ifBlank { ExternalPlayerLauncher.CLIENT_WHOLPHIN }
                launchJellyfinClientHandoff(
                    clientId = clientId,
                    itemId = itemId,
                    title = title,
                    startPositionTicks = startPositionTicks,
                )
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
                        val fullTitle = if (plan.subtitle.isNotBlank()) "${plan.title} — ${plan.subtitle}" else plan.title
                        val intent = ExternalPlayerLauncher.buildExternalVideoIntent(
                            streamUrl = plan.directRawStreamUrl,
                            title = fullTitle,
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

    private fun launchJellyfinClientHandoff(
        clientId: String,
        itemId: String,
        title: String,
        startPositionTicks: Long?,
    ) {
        val session = viewModel.uiState.value.session
        val posMs = (startPositionTicks ?: 0L) / 10_000L
        val intents = ExternalPlayerLauncher.buildJellyfinClientIntents(
            context = this,
            clientId = clientId,
            itemId = itemId,
            title = title,
            baseUrl = session.activeUrl,
            serverId = session.serverId,
            userId = session.userId,
            positionMs = posMs,
        )
        for (intent in intents) {
            try {
                launchedExternalClient = true
                startActivity(intent)
                return
            } catch (_: Exception) {
                launchedExternalClient = false
            }
        }
        val name = ExternalPlayerLauncher.descriptorById(clientId)?.displayName ?: "Jellyfin client"
        Toast.makeText(
            this,
            "$name not found — falling back to built-in player.",
            Toast.LENGTH_SHORT,
        ).show()
        integratedPlayerLauncher.launch(PlayerActivity.createIntent(this, itemId, startPositionTicks))
    }
}
