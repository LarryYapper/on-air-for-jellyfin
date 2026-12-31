package dev.onair.ui

import android.app.Application
import android.app.UiModeManager
import android.content.Context
import android.content.res.Configuration
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import coil.Coil
import coil.request.ImageRequest
import dev.onair.BuildConfig
import dev.onair.data.AppUpdateInfo
import dev.onair.data.ConnectionKind
import dev.onair.data.DayPlanItem
import dev.onair.data.DayPlanResponse
import dev.onair.data.DiscoveredServer
import dev.onair.data.ServerDiscovery
import dev.onair.data.WeekPlanResponse
import dev.onair.playback.TvChannelSync
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import dev.onair.data.JellyfinApiClient
import dev.onair.data.LanguagePrefs
import dev.onair.data.LibraryMovieItem
import dev.onair.data.LocalUpdateStatus
import dev.onair.data.MoviesPlanResponse
import dev.onair.data.PlaybackMode
import dev.onair.data.PublicUserDto
import dev.onair.data.QuickConnectResult
import dev.onair.data.ResolvedAndroidPlayback
import dev.onair.data.ScheduledMovieItem
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfile
import dev.onair.data.ServerProfileSlot
import dev.onair.data.SessionState
import dev.onair.data.SessionStore
import dev.onair.data.UpdateChecker
import dev.onair.data.WaitingShowItem
import dev.onair.playback.DetectedClientOption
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
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.Request
import java.io.File
import java.net.URLEncoder

enum class AppNavTab {
    ON_AIR,
    WEEK,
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
    val dismissedReadyShowIds: Set<String> = emptySet(),
    val moviesPlan: MoviesPlanResponse? = null,
    val scheduledMovies: List<ScheduledMovieItem> = emptyList(),
    val watchlistMovies: List<LibraryMovieItem> = emptyList(),
    val browseMovies: List<LibraryMovieItem> = emptyList(),
    val isLoadingBrowseMovies: Boolean = false,
    val movieQuery: String = "",
    val movieUnwatchedOnly: Boolean = true,
    val movieSortBy: String = "dateAdded",
    val selectedDay: String = "today",
    val activeTab: AppNavTab = AppNavTab.ON_AIR,
    val errorMessage: String? = null,
    val statusBanner: String? = null,
    val wholphinInstalled: Boolean = false,
    val installedPlayers: List<InstalledPlayerOption> = emptyList(),
    val detectedClients: List<DetectedClientOption> = emptyList(),
    val quickConnectCode: String? = null,
    val quickConnectStatus: String? = null,
    val availableUpdate: AppUpdateInfo? = null,
    val updateBannerDismissed: Boolean = false,
    val serverPluginVersion: String? = null,
    val serverPluginMismatchDismissed: Boolean = false,
    val isCheckingUpdate: Boolean = false,
    val updateDownloadProgress: Int? = null,
    val isUpdateReadyToInstall: Boolean = false,
    val isTv: Boolean = false,
    val weekPlan: WeekPlanResponse? = null,
    val isLoadingWeek: Boolean = false,
    val discoveredServers: List<DiscoveredServer> = emptyList(),
    val isScanningServers: Boolean = false,
    val showPlayerSetupWizard: Boolean = false,
    val hiddenBrowseMovieIds: Set<String> = emptySet(),
    val mutatingMovieIds: Set<String> = emptySet(),
    val isAddingUser: Boolean = false,
    val publicUsers: List<PublicUserDto> = emptyList(),
    val publicUsersBaseUrl: String = "",
    val isLoadingPublicUsers: Boolean = false,
) {
    /** True ONLY when the connected Jellyfin server plugin is strictly older than this client's minimum required server version. */
    val needsServerPluginUpdate: Boolean
        get() = UpdateChecker.needsServerPluginUpdate(
            UpdateChecker.MIN_REQUIRED_SERVER_PLUGIN_VERSION,
            serverPluginVersion,
        )

    /** True while the first-run (or re-opened) External Player Setup Wizard must be displayed. */
    val needsPlayerSetup: Boolean
        get() = session.isAuthenticated && (!session.playerSetupCompleted || showPlayerSetupWizard)

    /**
     * Browse list with already planned / watchlisted / watched movies hidden when the user is browsing
     * the plain "Unwatched" library (backend also excludes them; this keeps the UI instantly in sync).
     */
    val visibleBrowseMovies: List<LibraryMovieItem>
        get() {
            if (!movieUnwatchedOnly) return browseMovies
            val plannedIds = (scheduledMovies.map { it.movieId } + watchlistMovies.map { it.movieId }).toSet()
            val plainBrowse = movieQuery.isBlank()
            return browseMovies.filter { mv ->
                when {
                    mv.isPlayed -> false
                    mv.movieId in hiddenBrowseMovieIds -> false
                    plainBrowse && (mv.inWatchlist || mv.scheduledDates.isNotEmpty() || mv.movieId in plannedIds) -> false
                    else -> true
                }
            }
        }

    val visibleReadyWaitingShows: List<WaitingShowItem>
        get() {
            val fromDay = dayPlan?.readyWaitingShows.orEmpty()
            val source = if (fromDay.isNotEmpty()) fromDay else waitingShows.filter { it.hasNewSeasonAvailable }
            return source.filter { it.seriesId.isNotBlank() && it.seriesId !in dismissedReadyShowIds }
        }
}

class OnAirViewModel(application: Application) : AndroidViewModel(application) {
    private val store = SessionStore(application.applicationContext)
    private val _uiState = MutableStateFlow(OnAirUiState())
    val uiState: StateFlow<OnAirUiState> = _uiState.asStateFlow()

    private var qcPollJob: Job? = null
    private var browseMoviesJob: Job? = null
    private var discoveryJob: Job? = null
    private var publicUsersJob: Job? = null
    private val jsonParser = Json { ignoreUnknownKeys = true; isLenient = true }
    private val preloadedImageUrls = LinkedHashSet<String>()

    init {
        boot()
    }

    private fun isTelevisionDevice(): Boolean {
        val ctx = getApplication<Application>().applicationContext
        return (ctx.getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager)?.currentModeType ==
            Configuration.UI_MODE_TYPE_TELEVISION
    }

    fun boot() {
        viewModelScope.launch {
            val ctx = getApplication<Application>().applicationContext
            val isTv = isTelevisionDevice()
            val detectedClients = ExternalPlayerLauncher.getCatalogForDevice(ctx, isTv)
            val wholphinInstalled = detectedClients.any {
                it.descriptor.id == ExternalPlayerLauncher.CLIENT_WHOLPHIN && it.isInstalled
            }
            val externalPlayers = detectedClients
                .filter { it.descriptor.category == dev.onair.playback.PlayerCategory.EXTERNAL_VIDEO && it.isInstalled }
                .map { InstalledPlayerOption(it.installedPackage!!, it.descriptor.displayName) }

            var saved = store.loadOrInitDeviceId()

            // Smart First-Launch Auto-Selection: prefers best installed external player for this device (ExoPlayer fallback).
            if (!saved.playbackModeConfigured) {
                val defaultChoice = ExternalPlayerLauncher.selectDefaultPlaybackChoice(isTv, detectedClients)
                saved = saved.copy(
                    playbackMode = defaultChoice.mode,
                    preferredClientId = defaultChoice.preferredClientId,
                    externalPlayerPackage = defaultChoice.externalPackage,
                    playbackModeConfigured = true,
                )
                store.save(saved)
            }

            _uiState.update {
                it.copy(
                    isBooting = true,
                    session = saved,
                    isTv = isTv,
                    wholphinInstalled = wholphinInstalled,
                    installedPlayers = externalPlayers,
                    detectedClients = detectedClients,
                    errorMessage = null,
                )
            }

            // Quietly check GitHub releases for an APK update on startup
            checkForUpdates(silent = true)

            if (!saved.isAuthenticated) {
                _uiState.update { it.copy(isBooting = false) }
                return@launch
            }

            resolveAndConnectSession(saved)
        }
    }

    private suspend fun resolveAndConnectSession(saved: SessionState) {
        // Unified login: Home LAN is always tried first; Remote / Tailscale is the automatic failover.
        val preferRemote = false
        val resolved = ServerConnectionResolver.resolveBestEndpoint(
            localUrlRaw = saved.localUrl.ifBlank { if (!preferRemote) saved.activeUrl else "" },
            tailscaleUrlRaw = saved.tailscaleUrl.ifBlank { if (preferRemote) saved.activeUrl else "" },
            preferRemoteFirst = preferRemote,
        )

        resolved.onSuccess { ep ->
            val updatedProfile = saved.activeProfile().copy(
                activeUrl = ep.activeUrl,
                connectionKind = ep.kind,
                serverId = ep.info.id.ifBlank { saved.serverId },
                serverName = ep.info.serverName.ifBlank { saved.serverName },
            )
            val updated = saved.withUpdatedProfile(saved.activeProfileSlot, updatedProfile)
            store.save(updated)
            _uiState.update { it.copy(session = updated, isBooting = false, errorMessage = null) }
            syncCurrentUserProfile(updated)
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

    fun refreshDetectedClients() {
        val ctx = getApplication<Application>().applicationContext
        val detected = ExternalPlayerLauncher.getCatalogForDevice(ctx, isTelevisionDevice())
        val wholphinInstalled = detected.any {
            it.descriptor.id == ExternalPlayerLauncher.CLIENT_WHOLPHIN && it.isInstalled
        }
        val externalPlayers = detected
            .filter { it.descriptor.category == dev.onair.playback.PlayerCategory.EXTERNAL_VIDEO && it.isInstalled }
            .map { InstalledPlayerOption(it.installedPackage!!, it.descriptor.displayName) }
        _uiState.update {
            it.copy(
                detectedClients = detected,
                wholphinInstalled = wholphinInstalled,
                installedPlayers = externalPlayers,
            )
        }
    }

    /**
     * Forces On Air to probe and switch directly to the configured Home (Local LAN) URL
     * without falling back to Tailscale / Remote.
     */
    fun forceConnectHomeServer() {
        val current = _uiState.value.session
        val localUrl = current.localUrl.trim().ifBlank { current.homeProfile.localUrl.trim() }
        if (localUrl.isBlank()) {
            _uiState.update { it.copy(errorMessage = "No Home (Local LAN) URL configured in Settings.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(statusBanner = "Connecting to Home Server (Local LAN)…", errorMessage = null) }
            val probe = ServerConnectionResolver.probeServer(localUrl, timeoutMs = 3500L)
            probe.onSuccess { (resolvedUrl, info) ->
                val cur = _uiState.value.session
                val updatedProfile = cur.activeProfile().copy(
                    localUrl = resolvedUrl,
                    activeUrl = resolvedUrl,
                    connectionKind = ConnectionKind.LOCAL,
                    serverId = info.id.ifBlank { cur.serverId },
                    serverName = info.serverName.ifBlank { cur.serverName },
                )
                val next = cur.withUpdatedProfile(cur.activeProfileSlot, updatedProfile)
                store.save(next)
                _uiState.update {
                    it.copy(
                        session = next,
                        statusBanner = "Connected to Home Server (Local LAN)",
                        errorMessage = null,
                    )
                }
                refreshAll()
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        statusBanner = null,
                        errorMessage = "Home LAN ($localUrl) unreachable: ${err.message ?: "check Wi-Fi"}",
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
        if (tab == AppNavTab.MOVIES && _uiState.value.browseMovies.isEmpty() && !_uiState.value.isLoadingBrowseMovies) {
            loadBrowseMovies()
        }
        if (tab == AppNavTab.SETTINGS) {
            refreshDetectedClients()
        }
        if (tab == AppNavTab.WEEK) {
            refreshWeekPlan()
        }
    }

    fun refreshWeekPlan() {
        val session = _uiState.value.session
        if (!session.isAuthenticated || session.activeUrl.isBlank()) return
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingWeek = _uiState.value.weekPlan == null) }
            JellyfinApiClient.getWeekPlan(session).onSuccess { week ->
                _uiState.update { it.copy(weekPlan = week, waitingShows = week.waitingShows, isLoadingWeek = false) }
                preloadWaitingArtwork(session.activeUrl, week.waitingShows)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(isLoadingWeek = false, errorMessage = "Could not load weekly planner: ${err.message.orEmpty()}")
                }
            }
        }
    }

    // --- LAN auto-discovery (Jellyfin UDP 7359) ---
    fun discoverServers() {
        if (_uiState.value.isScanningServers) return
        discoveryJob?.cancel()
        discoveryJob = viewModelScope.launch {
            _uiState.update { it.copy(isScanningServers = true) }
            val found = runCatching {
                withContext(Dispatchers.IO) { ServerDiscovery.discoverLocalServers() }
            }.getOrDefault(emptyList())
            _uiState.update { it.copy(discoveredServers = found, isScanningServers = false) }
        }
    }

    // --- First-run / re-openable External Player Setup Wizard ---
    fun openPlayerSetupWizard() {
        refreshDetectedClients()
        _uiState.update { it.copy(showPlayerSetupWizard = true) }
    }

    fun completePlayerSetup(mode: PlaybackMode, preferredClientId: String, externalPackage: String) {
        viewModelScope.launch {
            val updated = _uiState.value.session.copy(
                playbackMode = mode,
                playbackModeConfigured = true,
                preferredClientId = preferredClientId,
                externalPlayerPackage = externalPackage,
                playerSetupCompleted = true,
            )
            store.save(updated)
            val label = when (mode) {
                PlaybackMode.INTEGRATED -> "Built-in Seamless Player"
            PlaybackMode.INTEGRATED_MPV -> "Built-in MPV Player (Direct Play)"
                PlaybackMode.EXTERNAL -> _uiState.value.installedPlayers.firstOrNull { it.packageName == externalPackage }?.displayName
                    ?: ExternalPlayerLauncher.descriptorById(preferredClientId)?.displayName
                    ?: "External Player"
                else -> ExternalPlayerLauncher.descriptorById(preferredClientId)?.displayName ?: "Jellyfin client"
            }
            _uiState.update {
                it.copy(
                    session = updated,
                    showPlayerSetupWizard = false,
                    statusBanner = "Active player: $label",
                )
            }
        }
    }

    /** Closes the wizard keeping the current playback choice (marks setup as completed so it never nags again). */
    fun skipPlayerSetup() {
        val s = _uiState.value.session
        completePlayerSetup(s.playbackMode, s.preferredClientId, s.externalPlayerPackage)
    }

    fun clearBanner() {
        _uiState.update { it.copy(statusBanner = null, errorMessage = null) }
    }

    private var lastRefreshAtMs: Long = 0L

    fun refreshIfStaleOrDateChanged() {
        val state = _uiState.value
        val session = state.session
        if (!session.isAuthenticated || session.activeUrl.isBlank() || state.isLoading) return

        val todayIso = java.time.LocalDate.now().toString()
        val loadedDate = state.dayPlan?.today?.date
        val dateChanged = !loadedDate.isNullOrBlank() && loadedDate != todayIso
        if (dateChanged) {
            _uiState.update { it.copy(selectedDay = "today") }
            refreshAll()
            return
        }

        if (lastRefreshAtMs > 0L && System.currentTimeMillis() - lastRefreshAtMs > 60_000L) {
            refreshAll()
        }
    }

    fun markItemCompletedOptimistically(itemId: String) {
        val currentPlan = _uiState.value.dayPlan ?: return
        val patch: (List<DayPlanItem>) -> List<DayPlanItem> = { list ->
            list.map { item ->
                if (item.itemId == itemId || item.episodeId == itemId) {
                    item.copy(isCompleted = true, playbackPositionTicks = 0L, playbackProgressPercent = null)
                } else {
                    item
                }
            }
        }
        val updated = currentPlan.copy(
            today = currentPlan.today.copy(items = patch(currentPlan.today.items)),
            tomorrow = currentPlan.tomorrow.copy(items = patch(currentPlan.tomorrow.items)),
        )
        _uiState.update { it.copy(dayPlan = updated) }
    }

    fun refreshAll() {
        val session = _uiState.value.session
        if (!session.isAuthenticated || session.activeUrl.isBlank()) return

        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val dayRes = JellyfinApiClient.getDayPlan(session)
            dayRes.onSuccess { plan ->
                lastRefreshAtMs = System.currentTimeMillis()
                val serverPrefs = plan.preferences
                var syncedSession = _uiState.value.session
                if (serverPrefs != null) {
                    val serverAudio = LanguagePrefs.normalizeAudioCode(serverPrefs.preferredAudioLanguage)
                    val serverSub = LanguagePrefs.normalizeSubtitleCode(serverPrefs.preferredSubtitleLanguage)
                    if (serverAudio != syncedSession.preferredAudioLanguage ||
                        serverSub != syncedSession.preferredSubtitleLanguage
                    ) {
                        syncedSession = syncedSession.copy(
                            preferredAudioLanguage = serverAudio,
                            preferredSubtitleLanguage = serverSub,
                        )
                        store.saveLanguagePrefs(serverAudio, serverSub)
                    }
                }
                _uiState.update { it.copy(session = syncedSession, dayPlan = plan, isLoading = false) }
                preloadDayPlanArtwork(session.activeUrl, plan)
                syncTvChannel(session, plan)
            }.onFailure { err ->
                val msg = err.message.orEmpty()
                if (msg.contains("401")) {
                    store.clearAuthPreservingServerUrls()
                    val reloaded = store.loadOrInitDeviceId()
                    _uiState.update {
                        it.copy(
                            isLoading = false,
                            session = reloaded,
                            errorMessage = "Session expired — please sign in again.",
                        )
                    }
                    return@launch
                }
                _uiState.update { it.copy(isLoading = false, errorMessage = "Could not load plan: $msg") }
            }

            // Refresh Waiting, Movies, Server Plugin Version, and Recently Added Unwatched Movies quietly in background + preload artwork
            if (_uiState.value.serverPluginVersion.isNullOrBlank() || _uiState.value.needsServerPluginUpdate) {
                launch {
                    JellyfinApiClient.getServerPluginVersion(session).onSuccess { ver ->
                        if (!ver.isNullOrBlank()) {
                            _uiState.update {
                                val stillNeedsUpdate = UpdateChecker.needsServerPluginUpdate(
                                    UpdateChecker.MIN_REQUIRED_SERVER_PLUGIN_VERSION,
                                    ver,
                                )
                                it.copy(
                                    serverPluginVersion = ver,
                                    serverPluginMismatchDismissed = if (!stillNeedsUpdate) false else it.serverPluginMismatchDismissed,
                                )
                            }
                        }
                    }
                }
            }
            launch {
                JellyfinApiClient.getWeekPlan(session).onSuccess { week ->
                    _uiState.update { it.copy(waitingShows = week.waitingShows, weekPlan = week) }
                    preloadWaitingArtwork(session.activeUrl, week.waitingShows)
                }
            }
            launch {
                JellyfinApiClient.getMoviesPlan(session).onSuccess { movies ->
                    val scheduled = movies.allScheduledMovies
                    _uiState.update {
                        it.copy(
                            moviesPlan = movies,
                            scheduledMovies = scheduled,
                            watchlistMovies = movies.watchlist,
                        )
                    }
                    preloadMoviesArtwork(session.activeUrl, scheduled, movies.watchlist)
                }
            }
            launch {
                val cur = _uiState.value
                JellyfinApiClient.getMoviesLibrary(
                    session = session,
                    query = cur.movieQuery,
                    unwatchedOnly = cur.movieUnwatchedOnly,
                    sortBy = cur.movieSortBy,
                    limit = 36,
                ).onSuccess { list ->
                    _uiState.update { it.copy(browseMovies = list, isLoadingBrowseMovies = false, hiddenBrowseMovieIds = emptySet()) }
                    preloadLibraryMoviesArtwork(session.activeUrl, list)
                }
            }
        }
    }

    fun loadBrowseMovies(
        query: String = _uiState.value.movieQuery,
        unwatchedOnly: Boolean = _uiState.value.movieUnwatchedOnly,
        sortBy: String = _uiState.value.movieSortBy,
    ) {
        val session = _uiState.value.session
        if (!session.isAuthenticated || session.activeUrl.isBlank()) return
        _uiState.update {
            it.copy(
                movieQuery = query,
                movieUnwatchedOnly = unwatchedOnly,
                movieSortBy = sortBy,
                isLoadingBrowseMovies = true,
            )
        }
        browseMoviesJob?.cancel()
        browseMoviesJob = viewModelScope.launch {
            JellyfinApiClient.getMoviesLibrary(
                session = session,
                query = query,
                unwatchedOnly = unwatchedOnly,
                sortBy = sortBy,
                limit = 40,
            ).onSuccess { items ->
                _uiState.update { it.copy(browseMovies = items, isLoadingBrowseMovies = false, hiddenBrowseMovieIds = emptySet()) }
                preloadLibraryMoviesArtwork(session.activeUrl, items)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isLoadingBrowseMovies = false,
                        errorMessage = err.message ?: "Could not load movies library.",
                    )
                }
            }
        }
    }

    fun scheduleMovie(movieId: String, isoDate: String) {
        val currentState = _uiState.value
        val session = currentState.session
        if (!session.isAuthenticated || movieId.isBlank()) return
        // Debounce rapid double-taps while an earlier schedule/unschedule call for this movie is in flight.
        if (movieId in currentState.mutatingMovieIds) return

        val prevScheduled = currentState.scheduledMovies
        val prevWatchlist = currentState.watchlistMovies
        val prevBrowse = currentState.browseMovies

        // Build optimistic ScheduledMovieItem deduplicated by movieId (moves existing entry instead of duplicating across days)
        val existingSched = prevScheduled.firstOrNull { it.movieId == movieId }
        val existingMeta = prevBrowse.firstOrNull { it.movieId == movieId }
            ?: prevWatchlist.firstOrNull { it.movieId == movieId }
        val optimisticEntry = existingSched?.copy(date = isoDate) ?: ScheduledMovieItem(
            movieId = movieId,
            date = isoDate,
            title = existingMeta?.displayTitle.orEmpty(),
            productionYear = existingMeta?.productionYear,
            runtimeMinutes = existingMeta?.runtimeMinutes ?: 0,
            imageTag = existingMeta?.imageTag,
            isPlayed = existingMeta?.isPlayed ?: false,
        )

        val optimisticScheduled = (prevScheduled.filterNot { it.movieId == movieId } + optimisticEntry)
            .sortedBy { it.date }
        val optimisticWatchlist = prevWatchlist.map {
            if (it.movieId == movieId) it.copy(scheduledDates = listOf(isoDate)) else it
        }
        val optimisticBrowse = prevBrowse.map {
            if (it.movieId == movieId) it.copy(scheduledDates = listOf(isoDate)) else it
        }

        _uiState.update {
            it.copy(
                mutatingMovieIds = it.mutatingMovieIds + movieId,
                scheduledMovies = optimisticScheduled,
                watchlistMovies = optimisticWatchlist,
                browseMovies = optimisticBrowse,
                hiddenBrowseMovieIds = it.hiddenBrowseMovieIds + movieId,
            )
        }

        viewModelScope.launch {
            JellyfinApiClient.scheduleMovie(session, movieId, isoDate)
                .onSuccess { movies ->
                    // Deduplicate by movieId defensively even if talking to an older server
                    val deduped = movies.allScheduledMovies
                        .distinctBy { it.movieId }
                        .sortedBy { it.date }
                    _uiState.update {
                        it.copy(
                            mutatingMovieIds = it.mutatingMovieIds - movieId,
                            moviesPlan = movies,
                            scheduledMovies = deduped,
                            watchlistMovies = movies.watchlist,
                            statusBanner = "Scheduled movie for $isoDate",
                        )
                    }
                    refreshAfterMovieMutation()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            mutatingMovieIds = it.mutatingMovieIds - movieId,
                            scheduledMovies = prevScheduled,
                            watchlistMovies = prevWatchlist,
                            browseMovies = prevBrowse,
                            hiddenBrowseMovieIds = it.hiddenBrowseMovieIds - movieId,
                            errorMessage = err.message ?: "Could not schedule movie.",
                        )
                    }
                }
        }
    }

    fun unscheduleMovie(movieId: String, isoDate: String) {
        val currentState = _uiState.value
        val session = currentState.session
        if (!session.isAuthenticated || movieId.isBlank()) return
        if (movieId in currentState.mutatingMovieIds) return

        val prevScheduled = currentState.scheduledMovies
        val prevWatchlist = currentState.watchlistMovies
        val prevBrowse = currentState.browseMovies

        _uiState.update {
            it.copy(
                mutatingMovieIds = it.mutatingMovieIds + movieId,
                scheduledMovies = prevScheduled.filterNot { mv -> mv.movieId == movieId && mv.date == isoDate },
                watchlistMovies = prevWatchlist.map { mv ->
                    if (mv.movieId == movieId) mv.copy(scheduledDates = mv.scheduledDates.filterNot { d -> d == isoDate }) else mv
                },
                browseMovies = prevBrowse.map { mv ->
                    if (mv.movieId == movieId) mv.copy(scheduledDates = mv.scheduledDates.filterNot { d -> d == isoDate }) else mv
                },
            )
        }

        viewModelScope.launch {
            JellyfinApiClient.unscheduleMovie(session, movieId, isoDate)
                .onSuccess { movies ->
                    _uiState.update {
                        it.copy(
                            mutatingMovieIds = it.mutatingMovieIds - movieId,
                            moviesPlan = movies,
                            scheduledMovies = movies.allScheduledMovies.distinctBy { it.movieId }.sortedBy { it.date },
                            watchlistMovies = movies.watchlist,
                            statusBanner = "Removed movie from $isoDate",
                        )
                    }
                    refreshAfterMovieMutation()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            mutatingMovieIds = it.mutatingMovieIds - movieId,
                            scheduledMovies = prevScheduled,
                            watchlistMovies = prevWatchlist,
                            browseMovies = prevBrowse,
                            errorMessage = err.message ?: "Could not unschedule movie.",
                        )
                    }
                }
        }
    }

    fun toggleMovieWatchlist(movieId: String, currentlyInWatchlist: Boolean) {
        val session = _uiState.value.session
        if (!session.isAuthenticated) return
        if (!currentlyInWatchlist) {
            _uiState.update { it.copy(hiddenBrowseMovieIds = it.hiddenBrowseMovieIds + movieId) }
        }
        viewModelScope.launch {
            val res = if (currentlyInWatchlist) {
                JellyfinApiClient.removeMovieFromWatchlist(session, movieId)
            } else {
                JellyfinApiClient.addMovieToWatchlist(session, movieId)
            }
            res.onSuccess { movies ->
                _uiState.update {
                    it.copy(
                        moviesPlan = movies,
                        scheduledMovies = movies.allScheduledMovies,
                        watchlistMovies = movies.watchlist,
                        statusBanner = if (currentlyInWatchlist) "Removed from Watchlist" else "Added to Watchlist",
                    )
                }
                refreshAfterMovieMutation()
            }.onFailure { err ->
                _uiState.update { it.copy(errorMessage = err.message ?: "Could not update Watchlist.") }
            }
        }
    }

    /** Marks a movie as watched / unwatched on Jellyfin (0ms optimistic UI + background sync). */
    fun toggleMovieWatched(movieId: String, played: Boolean) {
        val currentState = _uiState.value
        val session = currentState.session
        if (!session.isAuthenticated || movieId.isBlank()) return

        val prevDayPlan = currentState.dayPlan
        val prevBrowse = currentState.browseMovies
        val prevScheduled = currentState.scheduledMovies
        val prevWatchlist = currentState.watchlistMovies

        _uiState.update { s ->
            s.copy(
                dayPlan = s.dayPlan?.let { updateDayPlanItemWatched(it, movieId, played) },
                browseMovies = s.browseMovies.map { if (it.movieId == movieId) it.copy(isPlayed = played) else it },
                scheduledMovies = if (played) {
                    s.scheduledMovies.filterNot { it.movieId == movieId }
                } else {
                    s.scheduledMovies.map { if (it.movieId == movieId) it.copy(isPlayed = false) else it }
                },
                watchlistMovies = s.watchlistMovies.map { if (it.movieId == movieId) it.copy(isPlayed = played) else it },
                hiddenBrowseMovieIds = if (played) s.hiddenBrowseMovieIds + movieId else s.hiddenBrowseMovieIds - movieId,
                statusBanner = if (played) "Marked movie as watched" else "Marked movie as unwatched",
            )
        }
        viewModelScope.launch {
            JellyfinApiClient.setMoviePlayed(session, movieId, played)
                .onSuccess { movies ->
                    _uiState.update {
                        it.copy(
                            moviesPlan = movies,
                            scheduledMovies = movies.allScheduledMovies
                                .filterNot { mv -> mv.isPlayed }
                                .distinctBy { mv -> mv.movieId }
                                .sortedBy { mv -> mv.date },
                            watchlistMovies = movies.watchlist,
                        )
                    }
                    refreshAfterMovieMutation()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            dayPlan = prevDayPlan,
                            browseMovies = prevBrowse,
                            scheduledMovies = prevScheduled,
                            watchlistMovies = prevWatchlist,
                            hiddenBrowseMovieIds = it.hiddenBrowseMovieIds - movieId,
                            errorMessage = err.message ?: "Could not update watched status.",
                        )
                    }
                    refreshAfterMovieMutation()
                }
        }
    }

    /**
     * Resolves the next playable episode for a series (used when clicking a show in the Weekly Planner).
     * Checks already-loaded Today/Tomorrow schedules first, then queries Jellyfin's NextUp / unwatched episodes API.
     */
    fun resolveAndPlaySeriesNextEpisode(
        seriesId: String,
        title: String,
        onPlay: (itemId: String, startTicks: Long?, title: String) -> Unit,
    ) {
        val state = _uiState.value
        val session = state.session
        if (!session.isAuthenticated || seriesId.isBlank()) return

        // 1. External show fast path (check both DayPlan and WeekPlan)
        val isExternalShow = (state.dayPlan?.today?.items.orEmpty() + state.dayPlan?.tomorrow?.items.orEmpty())
            .any { it.isExternal && (it.seriesId.equals(seriesId, ignoreCase = true) || it.itemId.equals(seriesId, ignoreCase = true)) } ||
            state.weekPlan?.activeShows.orEmpty().any { it.isExternal && it.seriesId.equals(seriesId, ignoreCase = true) } ||
            state.weekPlan?.cells.orEmpty().flatMap { it.entries }.any { it.isExternal && it.seriesId.equals(seriesId, ignoreCase = true) }
        if (isExternalShow) {
            onPlay(seriesId, 0L, title)
            return
        }

        // 2. Fast path: already in today's or tomorrow's plan
        val cached = (state.dayPlan?.today?.items.orEmpty() + state.dayPlan?.tomorrow?.items.orEmpty())
            .firstOrNull { it.seriesId.equals(seriesId, ignoreCase = true) && it.isAvailableInLibrary && it.itemId.isNotBlank() }
        if (cached != null) {
            val start = if (cached.isCompleted) 0L else cached.playbackPositionTicks
            onPlay(cached.itemId, start, cached.title.ifBlank { title })
            return
        }

        // 3. Network fallback: Jellyfin Shows/NextUp -> Shows/{id}/Episodes -> Users/{user}/Items
        viewModelScope.launch {
            _uiState.update { it.copy(statusBanner = "Loading next episode of $title…") }
            val resolved = withContext(Dispatchers.IO) {
                runCatching {
                    val base = session.activeUrl.trimEnd('/')
                    val encUser = URLEncoder.encode(session.userId, "UTF-8")
                    val encSeries = URLEncoder.encode(seriesId, "UTF-8")

                    fun fetchItems(url: String): List<kotlinx.serialization.json.JsonObject> {
                        val req = Request.Builder()
                            .url(url)
                            .header("Accept", "application/json")
                            .header("Authorization", JellyfinApiClient.buildAuthHeader(session.deviceId, session.accessToken))
                            .header("X-Emby-Token", session.accessToken)
                            .get()
                            .build()
                        return JellyfinApiClient.httpClient.newCall(req).execute().use { res ->
                            if (!res.isSuccessful) return@use emptyList()
                            val body = res.body?.string().orEmpty()
                            val root = jsonParser.parseToJsonElement(body).jsonObject
                            root["Items"]?.jsonArray?.mapNotNull { runCatching { it.jsonObject }.getOrNull() }.orEmpty()
                        }
                    }

                    fun extractPair(ep: kotlinx.serialization.json.JsonObject): Pair<String, Long>? {
                        val id = ep["Id"]?.jsonPrimitive?.content.orEmpty()
                        if (id.isBlank()) return null
                        val posTicks = ep["UserData"]?.jsonObject
                            ?.get("PlaybackPositionTicks")?.jsonPrimitive?.content?.toLongOrNull() ?: 0L
                        return id to posTicks
                    }

                    // 3a. Jellyfin NextUp
                    fetchItems("$base/Shows/NextUp?UserId=$encUser&SeriesId=$encSeries&Limit=1&Fields=UserData")
                        .firstOrNull()?.let { extractPair(it) }?.let { return@runCatching it }

                    // 3b. Canonical Shows/{seriesId}/Episodes (pick first unwatched regular-season episode)
                    val episodes = fetchItems("$base/Shows/$encSeries/Episodes?UserId=$encUser&IsMissing=false&Fields=UserData")
                    val regularEps = episodes.filter { ep ->
                        (ep["ParentIndexNumber"]?.jsonPrimitive?.content?.toIntOrNull() ?: 1) > 0
                    }.ifEmpty { episodes }
                    val firstUnwatched = regularEps.firstOrNull { ep ->
                        ep["UserData"]?.jsonObject?.get("Played")?.jsonPrimitive?.content?.equals("true", ignoreCase = true) != true
                    } ?: regularEps.firstOrNull()
                    firstUnwatched?.let { extractPair(it) }?.let { return@runCatching it }

                    // 3c. Final Items fallback
                    fetchItems("$base/Users/$encUser/Items?ParentId=$encSeries&IncludeItemTypes=Episode&Recursive=true&IsPlayed=false&Limit=1&Fields=UserData")
                        .firstOrNull()?.let { extractPair(it) }
                }.getOrNull()
            }

            if (resolved != null) {
                _uiState.update { it.copy(statusBanner = null) }
                onPlay(resolved.first, resolved.second, title)
            } else {
                val msg = "No playable episode found in library for $title."
                _uiState.update { it.copy(statusBanner = msg, errorMessage = msg) }
            }
        }
    }

    private fun refreshAfterMovieMutation() {
        val session = _uiState.value.session
        if (!session.isAuthenticated) return
        viewModelScope.launch {
            JellyfinApiClient.getDayPlan(session).onSuccess { plan ->
                _uiState.update { it.copy(dayPlan = plan) }
                preloadDayPlanArtwork(session.activeUrl, plan)
                syncTvChannel(session, plan)
            }
            JellyfinApiClient.getMoviesPlan(session).onSuccess { movies ->
                _uiState.update {
                    it.copy(
                        scheduledMovies = movies.allScheduledMovies.filterNot { mv -> mv.isPlayed },
                        watchlistMovies = movies.watchlist,
                    )
                }
            }
            loadBrowseMovies()
        }
    }

    /** Keeps Projectivy Launcher's "On Air — Today" Home row live (Android TV only; safe no-op elsewhere). */
    private fun syncTvChannel(session: SessionState, plan: DayPlanResponse) {
        if (!isTelevisionDevice()) return
        val ctx = getApplication<Application>().applicationContext
        viewModelScope.launch(Dispatchers.IO) {
            runCatching { TvChannelSync.syncTodayChannel(ctx, session, plan) }
        }
    }

    fun restoreWaitingShow(show: WaitingShowItem) {
        val session = _uiState.value.session
        if (!session.isAuthenticated || show.seriesId.isBlank()) return
        viewModelScope.launch {
            JellyfinApiClient.setShowStatus(session, show.seriesId, "active")
                .onSuccess { week ->
                    _uiState.update {
                        it.copy(
                            waitingShows = week.waitingShows,
                            dismissedReadyShowIds = it.dismissedReadyShowIds + show.seriesId,
                            statusBanner = "Restored ${show.title} to your weekly schedule",
                        )
                    }
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update { it.copy(errorMessage = err.message ?: "Could not restore ${show.title}.") }
                }
        }
    }

    fun dismissReadyWaitingBanner() {
        val visible = _uiState.value.visibleReadyWaitingShows
        if (visible.isEmpty()) return
        val ids = visible.map { it.seriesId }
        _uiState.update { it.copy(dismissedReadyShowIds = it.dismissedReadyShowIds + ids) }
        val session = _uiState.value.session
        if (session.isAuthenticated) {
            viewModelScope.launch {
                visible.forEach { show ->
                    JellyfinApiClient.dismissWaitingAlert(session, show.seriesId, show.displayEpisodeCode)
                }
            }
        }
    }

    // --- Multi-User Profiles & Synced Jellyfin Avatars ---

    fun syncCurrentUserProfile(session: SessionState = _uiState.value.session) {
        if (!session.isAuthenticated || session.activeUrl.isBlank()) return
        viewModelScope.launch {
            JellyfinApiClient.getCurrentUserInfo(session).onSuccess { info ->
                val cur = _uiState.value.session
                if (!cur.userId.equals(session.userId, ignoreCase = true)) return@onSuccess
                val updatedProfile = cur.activeProfile().copy(
                    username = info.name.ifBlank { cur.username },
                    primaryImageTag = info.primaryImageTag,
                )
                val next = cur.withUpdatedProfile(cur.activeProfileSlot, updatedProfile)
                store.save(next)
                _uiState.update { it.copy(session = next) }
            }
        }
    }

    fun loadPublicUsers(localUrlRaw: String, remoteUrlRaw: String = "") {
        val local = ServerConnectionResolver.normalizeUrl(localUrlRaw)
        val remote = ServerConnectionResolver.normalizeUrl(remoteUrlRaw)
        if (local.isEmpty() && remote.isEmpty()) {
            _uiState.update { it.copy(publicUsers = emptyList(), publicUsersBaseUrl = "", isLoadingPublicUsers = false) }
            return
        }

        publicUsersJob?.cancel()
        publicUsersJob = viewModelScope.launch {
            _uiState.update { it.copy(isLoadingPublicUsers = true) }
            val deviceId = _uiState.value.session.deviceId.ifBlank { "onair-android" }
            val candidates = listOf(local, remote).filter { it.isNotBlank() }.distinct()
            for (url in candidates) {
                val res = JellyfinApiClient.getPublicUsers(url, deviceId)
                if (res.isSuccess) {
                    _uiState.update {
                        it.copy(
                            publicUsers = res.getOrDefault(emptyList()),
                            publicUsersBaseUrl = url,
                            isLoadingPublicUsers = false,
                        )
                    }
                    return@launch
                }
            }
            _uiState.update { it.copy(publicUsers = emptyList(), publicUsersBaseUrl = "", isLoadingPublicUsers = false) }
        }
    }

    fun switchUserProfile(profileKey: String) {
        stopQuickConnectPolling()
        viewModelScope.launch {
            val current = _uiState.value.session
            if (current.activeUserKey.equals(profileKey, ignoreCase = true) && current.isAuthenticated && !_uiState.value.isAddingUser) {
                return@launch
            }
            val switched = current.switchToSavedUser(profileKey)
            if (!switched.isAuthenticated) return@launch
            store.save(switched)
            preloadedImageUrls.clear()
            _uiState.update {
                it.copy(
                    session = switched,
                    isAddingUser = false,
                    dayPlan = null,
                    weekPlan = null,
                    waitingShows = emptyList(),
                    scheduledMovies = emptyList(),
                    watchlistMovies = emptyList(),
                    browseMovies = emptyList(),
                    hiddenBrowseMovieIds = emptySet(),
                    mutatingMovieIds = emptySet(),
                    activeTab = AppNavTab.ON_AIR,
                    quickConnectCode = null,
                    quickConnectStatus = null,
                    errorMessage = null,
                    isBooting = true,
                    statusBanner = "Switched to ${switched.username.ifBlank { "User" }}",
                )
            }
            resolveAndConnectSession(switched)
        }
    }

    fun beginAddUser() {
        stopQuickConnectPolling()
        val s = _uiState.value.session
        _uiState.update {
            it.copy(
                isAddingUser = true,
                quickConnectCode = null,
                quickConnectStatus = null,
                errorMessage = null,
            )
        }
        loadPublicUsers(s.localUrl.ifBlank { s.activeUrl }, s.tailscaleUrl)
    }

    fun cancelAddUser() {
        stopQuickConnectPolling()
        _uiState.update {
            it.copy(
                isAddingUser = false,
                quickConnectCode = null,
                quickConnectStatus = null,
                errorMessage = null,
            )
        }
    }

    fun removeSavedUser(profileKey: String) {
        viewModelScope.launch {
            val current = _uiState.value.session
            val next = current.removeSavedUser(profileKey)
            store.save(next)
            _uiState.update { it.copy(session = next) }
        }
    }

    fun switchServerProfile(slot: ServerProfileSlot) {
        stopQuickConnectPolling()
        viewModelScope.launch {
            val current = _uiState.value.session
            if (current.activeProfileSlot == slot && current.isAuthenticated) return@launch

            val switched = current.switchToProfile(slot)
            store.save(switched)
            preloadedImageUrls.clear()
            _uiState.update {
                it.copy(
                    session = switched,
                    dayPlan = null,
                    waitingShows = emptyList(),
                    scheduledMovies = emptyList(),
                    watchlistMovies = emptyList(),
                    browseMovies = emptyList(),
                    activeTab = AppNavTab.ON_AIR,
                    quickConnectCode = null,
                    quickConnectStatus = null,
                    errorMessage = null,
                    isBooting = switched.isAuthenticated,
                    statusBanner = if (switched.isAuthenticated) {
                        "Switching to ${switched.activeProfile().displayTitle()}…"
                    } else null,
                )
            }

            if (switched.isAuthenticated) {
                resolveAndConnectSession(switched)
            }
        }
    }

    fun signInWithPassword(
        slot: ServerProfileSlot,
        localUrlRaw: String,
        remoteUrlRaw: String,
        username: String,
        password: String,
    ) {
        stopQuickConnectPolling()
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val localUrl = ServerConnectionResolver.normalizeUrl(localUrlRaw)
            val remoteUrl = ServerConnectionResolver.normalizeUrl(remoteUrlRaw)
            val deviceId = _uiState.value.session.deviceId.ifBlank { store.loadOrInitDeviceId().deviceId }

            val resolved = ServerConnectionResolver.resolveBestEndpoint(
                localUrlRaw = localUrl,
                tailscaleUrlRaw = remoteUrl,
                preferRemoteFirst = localUrl.isBlank(),
            )
            if (resolved.isFailure) {
                _uiState.update {
                    it.copy(isLoading = false, errorMessage = resolved.exceptionOrNull()?.message ?: "Server unreachable.")
                }
                return@launch
            }
            val ep = resolved.getOrThrow()

            val auth = JellyfinApiClient.authenticateByName(ep.activeUrl, username.trim(), password, deviceId)
            auth.onSuccess { res ->
                val profile = ServerProfile(
                    slot = slot,
                    label = if (slot == ServerProfileSlot.HOME) "Home Server" else "Remote Server",
                    localUrl = localUrl,
                    remoteUrl = remoteUrl,
                    activeUrl = ep.activeUrl,
                    connectionKind = ep.kind,
                    serverId = res.serverId.ifBlank { ep.info.id },
                    serverName = ep.info.serverName,
                    userId = res.user?.id.orEmpty(),
                    username = res.user?.name?.ifBlank { username.trim() } ?: username.trim(),
                    accessToken = res.accessToken,
                    primaryImageTag = res.user?.primaryImageTag,
                )
                val nextSession = _uiState.value.session
                    .copy(deviceId = deviceId)
                    .switchToProfile(slot)
                    .withUpdatedProfile(slot, profile)
                store.save(nextSession)
                preloadedImageUrls.clear()
                _uiState.update {
                    it.copy(
                        session = nextSession,
                        isLoading = false,
                        isAddingUser = false,
                        errorMessage = null,
                        activeTab = AppNavTab.ON_AIR,
                        dayPlan = null,
                        weekPlan = null,
                    )
                }
                syncCurrentUserProfile(nextSession)
                refreshAll()
            }.onFailure { err ->
                _uiState.update { it.copy(isLoading = false, errorMessage = err.message ?: "Sign-in failed.") }
            }
        }
    }

    fun startQuickConnect(
        slot: ServerProfileSlot,
        localUrlRaw: String,
        remoteUrlRaw: String,
    ) {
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
            val remoteUrl = ServerConnectionResolver.normalizeUrl(remoteUrlRaw)
            val deviceId = _uiState.value.session.deviceId.ifBlank { store.loadOrInitDeviceId().deviceId }

            val resolved = ServerConnectionResolver.resolveBestEndpoint(
                localUrlRaw = localUrl,
                tailscaleUrlRaw = remoteUrl,
                preferRemoteFirst = localUrl.isBlank(),
            )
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
            val connLabel = if (ep.kind == ConnectionKind.LOCAL) "Home LAN" else "Remote"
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
                        val profile = ServerProfile(
                            slot = slot,
                            label = if (slot == ServerProfileSlot.HOME) "Home Server" else "Remote Server",
                            localUrl = localUrl,
                            remoteUrl = remoteUrl,
                            activeUrl = ep.activeUrl,
                            connectionKind = ep.kind,
                            serverId = auth.serverId.ifBlank { ep.info.id },
                            serverName = ep.info.serverName,
                            userId = auth.user?.id.orEmpty(),
                            username = auth.user?.name.orEmpty().ifBlank { "Jellyfin User" },
                            accessToken = auth.accessToken,
                            primaryImageTag = auth.user?.primaryImageTag,
                        )
                        val nextSession = _uiState.value.session
                            .copy(deviceId = deviceId)
                            .switchToProfile(slot)
                            .withUpdatedProfile(slot, profile)
                        store.save(nextSession)
                        preloadedImageUrls.clear()
                        _uiState.update {
                            it.copy(
                                session = nextSession,
                                isAddingUser = false,
                                quickConnectCode = null,
                                quickConnectStatus = null,
                                errorMessage = null,
                                activeTab = AppNavTab.ON_AIR,
                                dayPlan = null,
                                weekPlan = null,
                            )
                        }
                        syncCurrentUserProfile(nextSession)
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

    /** 0ms optimistic Mark Watched / Unwatched for Today/Tomorrow episodes & movies. */
    fun toggleItemWatched(item: DayPlanItem) {
        val currentState = _uiState.value
        val session = currentState.session
        if (!session.isAuthenticated || item.itemId.isBlank()) return

        val nextPlayed = !item.isCompleted
        val prevDayPlan = currentState.dayPlan
        val prevScheduled = currentState.scheduledMovies
        val prevWatchlist = currentState.watchlistMovies
        val prevBrowse = currentState.browseMovies

        // 0ms optimistic state mutation across dayPlan (and movie lists if item is a movie)
        _uiState.update { s ->
            val updatedPlan = s.dayPlan?.let { updateDayPlanItemWatched(it, item.itemId, nextPlayed) }
            val isMovie = item.kind.equals("movie", ignoreCase = true)
            s.copy(
                dayPlan = updatedPlan,
                scheduledMovies = if (isMovie) {
                    s.scheduledMovies.map { if (it.movieId == item.itemId) it.copy(isPlayed = nextPlayed) else it }
                } else s.scheduledMovies,
                watchlistMovies = if (isMovie) {
                    s.watchlistMovies.map { if (it.movieId == item.itemId) it.copy(isPlayed = nextPlayed) else it }
                } else s.watchlistMovies,
                browseMovies = if (isMovie) {
                    s.browseMovies.map { if (it.movieId == item.itemId) it.copy(isPlayed = nextPlayed) else it }
                } else s.browseMovies,
                statusBanner = if (nextPlayed) "Marked watched" else "Marked unwatched",
            )
        }

        viewModelScope.launch {
            val result = if (item.isExternal) {
                JellyfinApiClient.setExternalShowWatched(session, item.seriesId ?: item.itemId, nextPlayed)
            } else {
                JellyfinApiClient.setItemPlayed(session, item.itemId, nextPlayed)
            }
            result
                .onSuccess {
                    // Quiet background sync so next episode / watch counts refresh without blocking UI
                    refreshAll()
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            dayPlan = prevDayPlan,
                            scheduledMovies = prevScheduled,
                            watchlistMovies = prevWatchlist,
                            browseMovies = prevBrowse,
                            errorMessage = err.message ?: "Could not update watched status.",
                        )
                    }
                }
        }
    }

    private fun updateDayPlanItemWatched(plan: DayPlanResponse, itemId: String, played: Boolean): DayPlanResponse {
        fun patchList(items: List<DayPlanItem>): List<DayPlanItem> = items.map { entry ->
            if (entry.itemId == itemId) {
                entry.copy(
                    isCompleted = played,
                    playbackPositionTicks = 0L,
                    playbackProgressPercent = if (played) 100 else 0,
                )
            } else {
                entry
            }
        }
        return plan.copy(
            today = plan.today.copy(items = patchList(plan.today.items)),
            tomorrow = plan.tomorrow.copy(items = patchList(plan.tomorrow.items)),
        )
    }

    fun updateLanguagePreferences(preferredAudioLanguage: String, preferredSubtitleLanguage: String) {
        viewModelScope.launch {
            val normAudio = LanguagePrefs.normalizeAudioCode(preferredAudioLanguage)
            val normSub = LanguagePrefs.normalizeSubtitleCode(preferredSubtitleLanguage)
            val updated = _uiState.value.session.copy(
                preferredAudioLanguage = normAudio,
                preferredSubtitleLanguage = normSub,
            )
            store.saveLanguagePrefs(normAudio, normSub)
            _uiState.update {
                it.copy(
                    session = updated,
                    statusBanner = "Audio: ${LanguagePrefs.audioLabel(normAudio)} · Subtitles: ${LanguagePrefs.subtitleLabel(normSub)}",
                )
            }
            if (updated.isAuthenticated && updated.activeUrl.isNotBlank()) {
                JellyfinApiClient.updateLanguagePreferences(updated, normAudio, normSub)
            }
        }
    }

    fun updatePlaybackSettings(
        mode: PlaybackMode,
        preferredClientId: String = "",
        externalPackage: String = "",
    ) {
        viewModelScope.launch {
            val updated = _uiState.value.session.copy(
                playbackMode = mode,
                playbackModeConfigured = true,
                preferredClientId = preferredClientId,
                externalPlayerPackage = externalPackage,
            )
            store.save(updated)
            val clientName = ExternalPlayerLauncher.descriptorById(preferredClientId)?.displayName
            val externalName = _uiState.value.installedPlayers.firstOrNull { it.packageName == externalPackage }?.displayName
            _uiState.update {
                it.copy(
                    session = updated,
                    statusBanner = when (mode) {
                        PlaybackMode.INTEGRATED -> "Using Built-in Seamless Player"
            PlaybackMode.INTEGRATED_MPV -> "Using Built-in MPV Player (Direct Play)"
                        PlaybackMode.WHOLPHIN -> "Using Wholphin for playback"
                        PlaybackMode.JELLYFIN_CLIENT -> "Using ${clientName ?: "Jellyfin client"} for playback"
                        PlaybackMode.EXTERNAL -> "Using ${externalName ?: "External Video Player"}"
                    },
                )
            }
        }
    }

    fun updateServerUrls(localUrlRaw: String, remoteUrlRaw: String) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, errorMessage = null) }
            val current = _uiState.value.session
            val local = ServerConnectionResolver.normalizeUrl(localUrlRaw)
            val remote = ServerConnectionResolver.normalizeUrl(remoteUrlRaw)
            val res = ServerConnectionResolver.resolveBestEndpoint(
                localUrlRaw = local,
                tailscaleUrlRaw = remote,
                preferRemoteFirst = local.isBlank(),
            )
            res.onSuccess { ep ->
                val updatedProfile = current.activeProfile().copy(
                    localUrl = local,
                    remoteUrl = remote,
                    activeUrl = ep.activeUrl,
                    connectionKind = ep.kind,
                    serverId = ep.info.id.ifBlank { current.serverId },
                    serverName = ep.info.serverName.ifBlank { current.serverName },
                )
                val updated = current.withUpdatedProfile(current.activeProfileSlot, updatedProfile)
                store.save(updated)
                val label = if (ep.kind == ConnectionKind.LOCAL) "Home LAN" else "Remote"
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
            preloadedImageUrls.clear()
            _uiState.update {
                it.copy(
                    session = refreshed,
                    isAddingUser = false,
                    dayPlan = null,
                    weekPlan = null,
                    waitingShows = emptyList(),
                    scheduledMovies = emptyList(),
                    watchlistMovies = emptyList(),
                    browseMovies = emptyList(),
                    activeTab = AppNavTab.ON_AIR,
                    errorMessage = null,
                    statusBanner = null,
                )
            }
            if (refreshed.localUrl.isNotBlank() || refreshed.tailscaleUrl.isNotBlank()) {
                loadPublicUsers(refreshed.localUrl, refreshed.tailscaleUrl)
            }
        }
    }

    fun checkForUpdates(silent: Boolean = false) {
        if (_uiState.value.isCheckingUpdate) return
        viewModelScope.launch {
            if (!silent) {
                _uiState.update { it.copy(isCheckingUpdate = true) }
            }
            val res = UpdateChecker.checkForUpdate(BuildConfig.VERSION_NAME)
            res.onSuccess { info ->
                val ctx = getApplication<Application>().applicationContext
                val localState = if (info != null) {
                    UpdateChecker.inspectLocalDownloadState(ctx, info.versionName, info.assetSizeBytes)
                } else {
                    null
                }
                _uiState.update {
                    it.copy(
                        isCheckingUpdate = false,
                        availableUpdate = info,
                        isUpdateReadyToInstall = localState?.status == LocalUpdateStatus.READY,
                        updateBannerDismissed = if (info != null && (!silent || localState?.status == LocalUpdateStatus.READY)) false else it.updateBannerDismissed,
                        statusBanner = when {
                            localState?.status == LocalUpdateStatus.READY && info != null ->
                                "Update v${info.versionName} downloaded — tap Install Update"
                            silent -> it.statusBanner
                            info != null -> "Update v${info.versionName} available!"
                            else -> "On Air v${BuildConfig.VERSION_NAME} is up to date"
                        },
                    )
                }
                if (info != null && localState?.status == LocalUpdateStatus.IN_PROGRESS && localState.activeDownloadId != null) {
                    attachToActiveDownload(info, localState.activeDownloadId, localState.progressPercent ?: 0)
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        isCheckingUpdate = false,
                        statusBanner = if (silent) it.statusBanner else (err.message ?: "Update check failed"),
                    )
                }
            }
        }
    }

    fun dismissUpdateBanner() {
        _uiState.update { it.copy(updateBannerDismissed = true) }
    }

    fun dismissServerPluginMismatch() {
        _uiState.update { it.copy(serverPluginMismatchDismissed = true) }
    }

    fun syncUpdateDownloadState() {
        val update = _uiState.value.availableUpdate ?: return
        val ctx = getApplication<Application>().applicationContext
        val local = UpdateChecker.inspectLocalDownloadState(ctx, update.versionName, update.assetSizeBytes)
        when (local.status) {
            LocalUpdateStatus.READY -> {
                _uiState.update {
                    it.copy(
                        updateDownloadProgress = null,
                        isUpdateReadyToInstall = true,
                        updateBannerDismissed = false,
                    )
                }
            }
            LocalUpdateStatus.IN_PROGRESS -> {
                val id = local.activeDownloadId
                if (id != null && _uiState.value.updateDownloadProgress == null) {
                    attachToActiveDownload(update, id, local.progressPercent ?: 0)
                }
            }
            LocalUpdateStatus.NONE -> {
                if (_uiState.value.isUpdateReadyToInstall) {
                    _uiState.update { it.copy(isUpdateReadyToInstall = false) }
                }
            }
        }
    }

    private fun attachToActiveDownload(update: AppUpdateInfo, downloadId: Long, initialPct: Int) {
        if (_uiState.value.updateDownloadProgress != null) return
        viewModelScope.launch {
            _uiState.update { it.copy(updateDownloadProgress = initialPct) }
            val ctx = getApplication<Application>().applicationContext
            val res = UpdateChecker.awaitExistingDownload(
                context = ctx,
                downloadId = downloadId,
                versionName = update.versionName,
                downloadUrl = update.apkDownloadUrl,
                expectedSizeBytes = update.assetSizeBytes,
            ) { pct ->
                _uiState.update { it.copy(updateDownloadProgress = pct) }
            }
            res.onSuccess {
                _uiState.update {
                    it.copy(
                        updateDownloadProgress = null,
                        isUpdateReadyToInstall = true,
                        updateBannerDismissed = false,
                        statusBanner = "Update v${update.versionName} downloaded — tap Install Update",
                    )
                }
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        updateDownloadProgress = null,
                        errorMessage = err.message ?: "APK download failed.",
                    )
                }
            }
        }
    }

    fun downloadUpdateApk(onDownloaded: (File) -> Unit) {
        val update = _uiState.value.availableUpdate ?: return
        if (_uiState.value.updateDownloadProgress != null) return

        viewModelScope.launch {
            val ctx = getApplication<Application>().applicationContext
            val local = UpdateChecker.inspectLocalDownloadState(ctx, update.versionName, update.assetSizeBytes)
            if (local.status == LocalUpdateStatus.READY && local.readyFile != null) {
                _uiState.update {
                    it.copy(
                        updateDownloadProgress = null,
                        isUpdateReadyToInstall = true,
                    )
                }
                onDownloaded(local.readyFile)
                return@launch
            }

            _uiState.update { it.copy(updateDownloadProgress = local.progressPercent ?: 0) }
            val res = UpdateChecker.downloadApk(
                context = ctx,
                downloadUrl = update.apkDownloadUrl,
                versionName = update.versionName,
                expectedSizeBytes = update.assetSizeBytes,
            ) { pct ->
                _uiState.update { it.copy(updateDownloadProgress = pct) }
            }
            res.onSuccess { file ->
                _uiState.update {
                    it.copy(
                        updateDownloadProgress = null,
                        isUpdateReadyToInstall = true,
                    )
                }
                onDownloaded(file)
            }.onFailure { err ->
                _uiState.update {
                    it.copy(
                        updateDownloadProgress = null,
                        errorMessage = err.message ?: "APK download failed.",
                    )
                }
            }
        }
    }

    // --- Artwork Preloading into Coil cache so Today/Tomorrow/Movies/Waiting feel instantaneous ---

    private fun preloadDayPlanArtwork(baseUrl: String, plan: DayPlanResponse) {
        val urls = buildList {
            (plan.today.items + plan.tomorrow.items).forEach { item ->
                add(JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 360))
                add(JellyfinApiClient.backdropUrl(baseUrl, item.backdropItemId, item.backdropImageTag, 1440))
                add(JellyfinApiClient.backdropUrl(baseUrl, item.backdropItemId, item.backdropImageTag, 900))
            }
            plan.readyWaitingShows.forEach { show ->
                add(JellyfinApiClient.posterUrl(baseUrl, show.seriesId, show.imageTag, 220))
            }
        }
        enqueuePreloadUrls(urls)
    }

    private fun preloadWaitingArtwork(baseUrl: String, shows: List<WaitingShowItem>) {
        val urls = shows.map { JellyfinApiClient.posterUrl(baseUrl, it.seriesId, it.imageTag, 320) }
        enqueuePreloadUrls(urls)
    }

    private fun preloadMoviesArtwork(
        baseUrl: String,
        scheduled: List<ScheduledMovieItem>,
        watchlist: List<LibraryMovieItem>,
    ) {
        val urls = buildList {
            scheduled.forEach { add(JellyfinApiClient.posterUrl(baseUrl, it.movieId, it.imageTag, 320)) }
            watchlist.forEach { add(JellyfinApiClient.posterUrl(baseUrl, it.movieId, it.imageTag, 320)) }
        }
        enqueuePreloadUrls(urls)
    }

    private fun preloadLibraryMoviesArtwork(baseUrl: String, movies: List<LibraryMovieItem>) {
        val urls = movies.take(24).map { JellyfinApiClient.posterUrl(baseUrl, it.movieId, it.imageTag, 320) }
        enqueuePreloadUrls(urls)
    }

    private fun enqueuePreloadUrls(urls: Collection<String?>) {
        val ctx = getApplication<Application>().applicationContext
        val loader = Coil.imageLoader(ctx)
        urls.asSequence()
            .filterNotNull()
            .filter { it.isNotBlank() }
            .forEach { url ->
                if (preloadedImageUrls.add(url)) {
                    loader.enqueue(
                        ImageRequest.Builder(ctx)
                            .data(url)
                            .build()
                    )
                }
            }
    }
}
