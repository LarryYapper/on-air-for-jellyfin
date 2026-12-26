package dev.onair.ui

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import dev.onair.data.ConnectionKind
import dev.onair.data.DayPlanItem
import dev.onair.data.DayPlanResponse
import dev.onair.data.JellyfinApiClient
import dev.onair.data.PlaybackMode
import dev.onair.data.QuickConnectResult
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.data.ScheduledMovieItem
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.SessionState
import dev.onair.data.SessionStore
import dev.onair.data.WaitingShowItem
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.playback.ExternalPlayerReturnResult
import dev.onair.playback.InstalledPlayerOption
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class AppNavTab {
    ON_AIR,
    MOVIES,
    WAITING,
    SETTINGS,
}

data class OnAirUiState(
    val isBooting: Boolean = true,
    val isLoading: Boolean = false,
    val session: SessionState = SessionState(),
    val dayPlan: DayPlanResponse? = null,
    val waitingShows: List<WaitingShowItem> = emptyList(),
    val scheduledMovies: List<ScheduledMovieItem> = emptyList(),
    val selectedDay: String = "today",
    val activeTab: AppNavTab = AppNavTab.ON_AIR,
    val errorMessage: String? = null,
    val statusBanner: String? = null,
    val wholphinInstalled: Boolean = false,
    val installedPlayers: List<InstalledPlayerOption> = emptyList(),
    val quickConnectCode: String? = null,
    val quickConnectStatus: String? = null,
)

class OnAirViewModel(application: Application) : AndroidViewModel(application) {
    private val store = SessionStore(application.applicationContext)
    private val _uiState = MutableStateFlow(OnAirUiState())
    val uiState: StateFlow<OnAirUiState> = _uiState.asStateFlow()

    private var qcPollJob: Job? = null

    init {
        boot()
    }

    fun boot() {
        viewModelScope.launch {
            val ctx = getApplication<Application>().applicationContext
            val wholphinInstalled = ExternalPlayerLauncher.isWholphinInstalled(ctx)
            val players = ExternalPlayerLauncher.detectInstalledExternalPlayers(ctx)
            val saved = store.loadOrInitDeviceId()

            _uiState.update {
                it.copy(
                    isBooting = true,
                    session = saved,
                    wholphinInstalled = wholphinInstalled,
                    installedPlayers = players,
                    errorMessage = null,
                )
            }

            if (!saved.isAuthenticated) {
                _uiState.update { it.copy(isBooting = false) }
                return@launch
            }

            val resolved = ServerConnectionResolver.resolveBestEndpoint(
                localUrlRaw = saved.localUrl.ifBlank { saved.activeUrl },
                tailscaleUrlRaw = saved.tailscaleUrl,
            )

            resolved.onSuccess { ep ->
                val updated = saved.copy(
                    activeUrl = ep.activeUrl,
                    connectionKind = ep.kind,
                    serverId = ep.info.id.ifBlank { saved.serverId },
                    serverName = ep.info.serverName.ifBlank { saved.serverName },
                )
                store.save(updated)
                _uiState.update { it.copy(session = updated, isBooting = false) }
                refreshAll()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isBooting = false,
                        errorMessage = err.message ?: "Unable to connect to Jellyfin server.",
                    )
                }
            }
        }
    }

    fun selectDay(day: String) {
        _uiState.update { it.copy(selectedDay = day) }
    }

    fun selectTab(tab: AppNavTab) {
        _uiState.update { it.copy(activeTab = tab) }
    }

    fun clearBanner() {
        _uiState.update { it.copy(statusBanner = null, errorMessage = null) }
    }

    fun refreshAll() {
        val session = _uiState.value.session
        if (!session.isAuthenticated || session.activeUrl.isBlank()) return

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val dayRes = JellyfinApiClient.getDayPlan(session)
            dayRes.onSuccess { plan ->
                _uiState.update { it.copy(dayPlan = plan, isLoading = false) }
            }.onFailure { err ->
                val msg = err.message.orEmpty()
                if (msg.contains("401")) {
                    store.clearAuthPreservingServerUrls()
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            session = it.session.copy(accessToken = "", userId = ""),
                            errorMessage = "Session expired — please sign in again.",
                        )
                    }
                    return@launch
                }
                _uiState.update { it.copy(isLoading = false, errorMessage = "Could not load plan: $msg") }
            }

            // Secondary tabs (Waiting & Movies) refresh quietly in background
            JellyfinApiClient.getWeekPlan(session).onSuccess { week ->
                _uiState.update { it.copy(waitingShows = week.waitingShows) }
            }
            JellyfinApiClient.getMoviesPlan(session).onSuccess { movies ->
                _uiState.update { it.copy(scheduledMovies = movies.scheduledMovies) }
            }
        }
    }

    fun signInWithPassword(localUrlRaw: String, tailscaleUrlRaw: String, username: String, password: String) {
        stopQuickConnectPolling()
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val localUrl = ServerConnectionResolver.normalizeUrl(localUrlRaw)
            val tsUrl = ServerConnectionResolver.normalizeUrl(tailscaleUrlRaw)
            val deviceId = _uiState.value.session.deviceId.ifBlank { store.loadOrInitDeviceId().deviceId }

            val resolved = ServerConnectionResolver.resolveBestEndpoint(localUrl, tsUrl)
            if (resolved.isFailure) {
                _uiState.update {
                    it.copy(isLoading = false, errorMessage = resolved.exceptionOrNull()?.message ?: "Server unreachable.")
                }
                return@launch
            }
            val ep = resolved.getOrThrow()

            val auth = JellyfinApiClient.authenticateByName(ep.activeUrl, username.trim(), password, deviceId)
            auth.onSuccess { res ->
                val nextSession = _uiState.value.session.copy(
                    localUrl = localUrl,
                    tailscaleUrl = tsUrl,
                    activeUrl = ep.activeUrl,
                    connectionKind = ep.kind,
                    serverId = res.serverId.ifBlank { ep.info.id },
                    serverName = ep.info.serverName,
                    userId = res.user?.id.orEmpty(),
                    username = res.user?.name?.ifBlank { username.trim() } ?: username.trim(),
                    accessToken = res.accessToken,
                    deviceId = deviceId,
                )
                store.save(nextSession)
                _uiState.update { it.copy(session = nextSession, isLoading = false, errorMessage = null) }
                refreshAll()
            }.onFailure { err ->
                _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Sign-in failed.") }
            }
        }
    }

    fun startQuickConnect(localUrlRaw: String, tailscaleUrlRaw: String) {
        stopQuickConnectPolling()
        qcPollJob = viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isLoading = true,
                    errorMessage = null,
                    quickConnectCode = null,
                    quickConnectStatus = "Connecting to server…",
                )
            }
            val localUrl = ServerConnectionResolver.normalizeUrl(localUrlRaw)
            val tsUrl = ServerConnectionResolver.normalizeUrl(tailscaleUrlRaw)
            val deviceId = _uiState.value.session.deviceId.ifBlank { store.loadOrInitDeviceId().deviceId }

            val resolved = ServerConnectionResolver.resolveBestEndpoint(localUrl, tsUrl)
            if (resolved.isFailure) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        quickConnectStatus = null,
                        errorMessage = resolved.exceptionOrNull()?.message ?: "Server unreachable.",
                    )
                }
                return@launch
            }
            val ep = resolved.getOrThrow()

            val initRes = JellyfinApiClient.initiateQuickConnect(ep.activeUrl, deviceId)
            if (initRes.isFailure) {
                _uiState.update {
                    it.copy(
                        isLoading = false,
                        quickConnectStatus = null,
                        errorMessage = initRes.exceptionOrNull()?.message ?: "Quick Connect failed.",
                    )
                }
                return@launch
            }

            val qc: QuickConnectResult = initRes.getOrThrow()
            val connLabel = if (ep.kind == ConnectionKind.LOCAL) "Local LAN" else "Tailscale"
            _uiState.update {
                it.copy(
                    isLoading = false,
                    quickConnectCode = qc.code,
                    quickConnectStatus = "Connected via $connLabel (${ep.info.serverName}) · Approve in Jellyfin → Quick Connect",
                )
            }

            // Poll up to 5 minutes
            repeat(120) {
                delay(2500L)
                val approved = JellyfinApiClient.pollQuickConnect(ep.activeUrl, qc.secret, deviceId)
                if (approved) {
                    _uiState.update { it.copy(quickConnectStatus = "Approved! Signing in…") }
                    val authRes = JellyfinApiClient.authenticateWithQuickConnect(ep.activeUrl, qc.secret, deviceId)
                    authRes.onSuccess { auth ->
                        val nextSession = _uiState.value.session.copy(
                            localUrl = localUrl,
                            tailscaleUrl = tsUrl,
                            activeUrl = ep.activeUrl,
                            connectionKind = ep.kind,
                            serverId = auth.serverId.ifBlank { ep.info.id },
                            serverName = ep.info.serverName,
                            userId = auth.user?.id.orEmpty(),
                            username = auth.user?.name.orEmpty().ifBlank { "Jellyfin User" },
                            accessToken = auth.accessToken,
                            deviceId = deviceId,
                        )
                        store.save(nextSession)
                        _uiState.update {
                            it.copy(
                                session = nextSession,
                                quickConnectCode = null,
                                quickConnectStatus = null,
                                errorMessage = null,
                            )
                        }
                        refreshAll()
                    }.onFailure { err ->
                        _uiState.update {
                            it.copy(
                                quickConnectCode = null,
                                quickConnectStatus = null,
                                errorMessage = err.message ?: "Quick Connect sign-in failed.",
                            )
                        }
                    }
                    return@launch
                }
            }
        }
    }

    fun stopQuickConnectPolling() {
        qcPollJob?.cancel()
        qcPollJob = null
    }

    fun toggleItemWatched(item: DayPlanItem) {
        val session = _uiState.value.session
        if (!session.isAuthenticated) return
        viewModelScope.launch {
            JellyfinApiClient.setItemPlayed(session, item.itemId, !item.isCompleted)
                .onSuccess {
                    _uiState.update {
                        it.copy(statusBanner = if (!item.isCompleted) "Marked watched" else "Marked unwatched")
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message ?: "Could not update watched status.") }
                }
        }
    }

    fun updatePlaybackSettings(mode: PlaybackMode, externalPackage: String) {
        viewModelScope.launch {
            val updated = _uiState.value.session.copy(
                playbackMode = mode,
                externalPlayerPackage = externalPackage,
            )
            store.save(updated)
            _uiState.update {
                it.copy(
                    session = updated,
                    statusBanner = when (mode) {
                        PlaybackMode.INTEGRATED -> "Using Built-in Seamless Player"
                        PlaybackMode.WHOLPHIN -> "Using Wholphin for playback"
                        PlaybackMode.EXTERNAL -> "Using external video player"
                    },
                )
            }
        }
    }

    fun updateServerUrls(localUrlRaw: String, tailscaleUrlRaw: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val local = ServerConnectionResolver.normalizeUrl(localUrlRaw)
            val ts = ServerConnectionResolver.normalizeUrl(tailscaleUrlRaw)
            val res = ServerConnectionResolver.resolveBestEndpoint(local, ts)
            res.onSuccess { ep ->
                val updated = _uiState.value.session.copy(
                    localUrl = local,
                    tailscaleUrl = ts,
                    activeUrl = ep.activeUrl,
                    connectionKind = ep.kind,
                    serverName = ep.info.serverName.ifBlank { _uiState.value.session.serverName },
                )
                store.save(updated)
                val label = if (ep.kind == ConnectionKind.LOCAL) "Local LAN" else "Tailscale"
                _uiState.update {
                    it.copy(
                        session = updated,
                        isLoading = false,
                        statusBanner = "Connected via $label (${ep.info.serverName})",
                    )
                }
                refreshAll()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(isLoading = false, errorMessage = err.message ?: "Server unreachable.")
                }
            }
        }
    }

    fun handleExternalPlayerResult(
        plan: ResolvedAndroidPlayback,
        result: ExternalPlayerReturnResult,
    ) {
        val session = _uiState.value.session
        if (!session.isAuthenticated) return
        viewModelScope.launch {
            val posTicks = (result.positionMs ?: 0L) * 10_000L
            if (result.positionMs != null) {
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
                if (result.isConsideredCompleted()) {
                    JellyfinApiClient.setItemPlayed(session, plan.itemId, true)
                }
            }
            refreshAll()
        }
    }

    fun signOut() {
        stopQuickConnectPolling()
        viewModelScope.launch {
            store.clearAuthPreservingServerUrls()
            val refreshed = store.loadOrInitDeviceId()
            _uiState.update {
                it.copy(
                    session = refreshed,
                    dayPlan = null,
                    waitingShows = emptyList(),
                    scheduledMovies = emptyList(),
                    activeTab = AppNavTab.ON_AIR,
                    errorMessage = null,
                    statusBanner = null,
                )
            }
        }
    }
}
