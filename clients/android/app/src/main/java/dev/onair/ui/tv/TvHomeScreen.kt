package dev.onair.ui.tv

import androidx.activity.compose.BackHandler
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Event
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Replay
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Today
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import dev.onair.data.DayPlanItem
import dev.onair.data.JellyfinApiClient
import dev.onair.data.PlaybackMode
import dev.onair.data.ServerProfileSlot
import dev.onair.data.WaitingShowItem
import dev.onair.data.WeekGridEntryItem
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.ui.AppNavTab
import dev.onair.ui.AppUpdateBanner
import dev.onair.ui.PosterColorExtractor
import dev.onair.ui.NewSeasonAlertBanner
import dev.onair.ui.OnAirFocusableButton
import dev.onair.ui.OnAirFocusableTextField
import dev.onair.ui.OnAirUiState
import dev.onair.ui.SettingsScreen
import dev.onair.ui.TvCircularIconButton
import dev.onair.ui.TvFocusButton
import dev.onair.ui.TvOverlayToast
import dev.onair.ui.UserAvatarCircle
import dev.onair.ui.ServerPluginUpdateBanner
import dev.onair.ui.UserAvatarTopBarButton
import dev.onair.ui.WeekPlannerView
import dev.onair.ui.theme.ConnectionPill
import dev.onair.ui.theme.DayPartEmblem
import dev.onair.ui.theme.MovieDateHelpers
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.dayPartDisplayName
import dev.onair.ui.theme.formatClockMs
import dev.onair.ui.theme.formatDurationMinutes
import java.time.DayOfWeek
import java.time.LocalDate

private data class TvMovieOverlayTarget(
    val movieId: String,
    val title: String,
    val productionYear: Int?,
    val runtimeMinutes: Int,
    val imageTag: String?,
    val isPlayed: Boolean = false,
)

@Composable
fun TvHomeScreen(
    state: OnAirUiState,
    onSelectDay: (String) -> Unit,
    onSelectTab: (AppNavTab) -> Unit,
    onRefresh: () -> Unit,
    onPlayItem: (itemId: String, startTicks: Long?, title: String) -> Unit,
    onPlaySeriesNextEpisode: (seriesId: String, title: String) -> Unit,
    onToggleWatched: (DayPlanItem) -> Unit,
    onRestoreWaitingShow: (WaitingShowItem) -> Unit,
    onDismissReadyWaiting: () -> Unit,
    onLoadBrowseMovies: (query: String, unwatchedOnly: Boolean, sortBy: String) -> Unit,
    onScheduleMovie: (movieId: String, isoDate: String) -> Unit,
    onUnscheduleMovie: (movieId: String, isoDate: String) -> Unit,
    onToggleMovieWatchlist: (movieId: String, currentlyInWatchlist: Boolean) -> Unit,
    onToggleMovieWatched: (movieId: String, played: Boolean) -> Unit,
    onUpdatePlayback: (PlaybackMode, String, String) -> Unit,
    onUpdateLanguagePrefs: (String, String) -> Unit = { _, _ -> },
    onRefreshPlayers: () -> Unit = {},
    onOpenPlayerWizard: () -> Unit,
    onSwitchUserProfile: (profileKey: String) -> Unit,
    onAddUser: () -> Unit,
    onSwitchServerProfile: (ServerProfileSlot) -> Unit,
    onUpdateServerUrls: (String, String) -> Unit,
    onForceHomeConnection: () -> Unit = {},
    onSignOut: () -> Unit,
    onCheckUpdates: () -> Unit,
    onDownloadUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
    onDismissServerPluginMismatch: () -> Unit = {},
    onClearBanner: () -> Unit,
) {
    val plan = state.dayPlan
    val schedule = if (state.selectedDay == "today") plan?.today else plan?.tomorrow
    val dayItems = schedule?.items.orEmpty()

    var focusedItem by remember(state.selectedDay, dayItems) {
        mutableStateOf(
            dayItems.firstOrNull { !it.isCompleted && it.dayPart == plan?.activeDayPart }
                ?: dayItems.firstOrNull()
        )
    }

    var movieOverlayTarget by remember { mutableStateOf<TvMovieOverlayTarget?>(null) }
    var weekShowOverlayTarget by remember { mutableStateOf<WeekGridEntryItem?>(null) }
    var showProfileOverlay by remember { mutableStateOf(false) }

    LaunchedEffect(dayItems) {
        if (focusedItem == null || dayItems.none { it.itemId == focusedItem?.itemId }) {
            focusedItem = dayItems.firstOrNull { !it.isCompleted && it.dayPart == plan?.activeDayPart }
                ?: dayItems.firstOrNull()
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(OnAirColors.Obsidian)
    ) {
        // Ambient backdrop of currently focused item on the On Air tab
        val heroItem = if (state.activeTab == AppNavTab.ON_AIR) focusedItem else null
        val backdrop = heroItem?.let {
            JellyfinApiClient.backdropUrl(state.session.activeUrl, it.backdropItemId, it.backdropImageTag, 1440)
        }
        if (backdrop != null) {
            AsyncImage(
                model = backdrop,
                contentDescription = null,
                contentScale = ContentScale.Crop,
                modifier = Modifier
                    .fillMaxSize()
                    .alpha(0.32f),
            )
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(Color(0xAA141311), Color(0xC8141311), OnAirColors.Obsidian),
                        )
                    )
            )
        }

        Column(modifier = Modifier.fillMaxSize()) {
            // --- Clean TV Top Navigation Bar ---
            // Left: ● On Air + Connection Pill | Center: Today, Tomorrow, Week, Movies, Waiting | Right: Circular Refresh & Settings Icon Buttons
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 44.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    OnAirBrandTitle(fontSize = 24.sp, dotSize = 10.dp)
                    ConnectionPill(
                        kind = state.session.connectionKind,
                        profileSlot = state.session.activeProfileSlot,
                    )
                }

                // Clean center text tabs
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    TvNavTextTab(
                        label = "Today",
                        selected = state.activeTab == AppNavTab.ON_AIR && state.selectedDay == "today",
                        onClick = {
                            onSelectTab(AppNavTab.ON_AIR)
                            onSelectDay("today")
                        },
                    )
                    TvNavTextTab(
                        label = "Tomorrow",
                        selected = state.activeTab == AppNavTab.ON_AIR && state.selectedDay == "tomorrow",
                        onClick = {
                            onSelectTab(AppNavTab.ON_AIR)
                            onSelectDay("tomorrow")
                        },
                    )
                    TvNavTextTab(
                        label = "Week",
                        selected = state.activeTab == AppNavTab.WEEK,
                        onClick = { onSelectTab(AppNavTab.WEEK) },
                    )
                    TvNavTextTab(
                        label = "Movies",
                        selected = state.activeTab == AppNavTab.MOVIES,
                        onClick = { onSelectTab(AppNavTab.MOVIES) },
                    )
                    TvNavTextTab(
                        label = "Waiting",
                        selected = state.activeTab == AppNavTab.WAITING,
                        showDot = state.visibleReadyWaitingShows.isNotEmpty() || (plan?.waitingNewSeasonCount ?: 0) > 0,
                        dotColor = OnAirColors.Emerald,
                        onClick = { onSelectTab(AppNavTab.WAITING) },
                    )
                }

                // Right: Crisp circular Icon Buttons (Refresh, Settings, User Avatar Profile Switcher)
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    TvCircularIconButton(
                        icon = Icons.Default.Refresh,
                        contentDescription = "Refresh",
                        onClick = onRefresh,
                    )
                    TvCircularIconButton(
                        icon = Icons.Default.Settings,
                        contentDescription = "Settings",
                        selected = state.activeTab == AppNavTab.SETTINGS,
                        showBadgeDot = state.availableUpdate != null,
                        badgeColor = OnAirColors.Amber,
                        onClick = { onSelectTab(AppNavTab.SETTINGS) },
                    )
                    val tvAvatarUrl = JellyfinApiClient.userAvatarUrl(
                        baseUrl = state.session.activeUrl,
                        userId = state.session.userId,
                        imageTag = state.session.primaryImageTag,
                    )
                    UserAvatarTopBarButton(
                        avatarUrl = tvAvatarUrl,
                        displayName = state.session.username.ifBlank { "User" },
                        isTv = true,
                        onClick = { showProfileOverlay = true },
                    )
                }
            }

            when (state.activeTab) {
                AppNavTab.ON_AIR -> {
                    val showUpdateBanner = state.availableUpdate != null && !state.updateBannerDismissed
                    val showServerMismatchBanner = !showUpdateBanner &&
                        state.needsServerPluginUpdate &&
                        !state.serverPluginMismatchDismissed &&
                        !state.serverPluginVersion.isNullOrBlank()
                    // On 540dp Android TV screens, render at most ONE top alert banner at a time so
                    // the hero title, action buttons, and poster row never overlap or get crushed.
                    val showNewSeasonBanner = !showUpdateBanner && !showServerMismatchBanner &&
                        state.visibleReadyWaitingShows.isNotEmpty()
                    val hasAlertBanner = showUpdateBanner || showServerMismatchBanner || showNewSeasonBanner

                    if (showUpdateBanner && state.availableUpdate != null) {
                        AppUpdateBanner(
                            update = state.availableUpdate,
                            downloadProgress = state.updateDownloadProgress,
                            isTv = true,
                            onDownloadAndInstall = onDownloadUpdate,
                            onDismiss = onDismissUpdate,
                            serverPluginVersion = state.serverPluginVersion,
                            isReadyToInstall = state.isUpdateReadyToInstall,
                            modifier = Modifier.padding(horizontal = 44.dp, vertical = 2.dp),
                        )
                    } else if (showServerMismatchBanner && !state.serverPluginVersion.isNullOrBlank()) {
                        ServerPluginUpdateBanner(
                            serverVersion = state.serverPluginVersion,
                            requiredVersion = dev.onair.data.UpdateChecker.MIN_REQUIRED_SERVER_PLUGIN_VERSION,
                            isTv = true,
                            onDismiss = onDismissServerPluginMismatch,
                            modifier = Modifier.padding(horizontal = 44.dp, vertical = 2.dp),
                        )
                    } else if (showNewSeasonBanner) {
                        NewSeasonAlertBanner(
                            baseUrl = state.session.activeUrl,
                            readyShows = state.visibleReadyWaitingShows,
                            isTv = true,
                            onRestoreShow = onRestoreWaitingShow,
                            onDismiss = onDismissReadyWaiting,
                            modifier = Modifier.padding(horizontal = 44.dp, vertical = 2.dp),
                        )
                    }

                    if (state.isLoading && plan == null) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = OnAirColors.Terracotta)
                        }
                    } else if (dayItems.isEmpty()) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(12.dp),
                            ) {
                                Text(
                                    text = if (state.selectedDay == "today") "Nothing planned today" else "Nothing planned tomorrow",
                                    color = OnAirColors.Cream,
                                    fontSize = 24.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    text = "Plan a movie tonight from the Movies tab, or check your Week schedule.",
                                    color = OnAirColors.Muted,
                                    fontSize = 15.sp,
                                )
                                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                    TvFocusButton(
                                        label = "Open Movies Planner",
                                        icon = Icons.Default.CalendarMonth,
                                        primary = true,
                                        onClick = { onSelectTab(AppNavTab.MOVIES) },
                                    )
                                    TvFocusButton(
                                        label = "View Full Week",
                                        icon = Icons.Default.Event,
                                        onClick = { onSelectTab(AppNavTab.WEEK) },
                                    )
                                }
                            }
                        }
                    } else {
                        // Upper Hero Stage for Focused Item — carefully budgeted for 960x540dp TV so Hero buttons NEVER clip!
                        val active = focusedItem ?: dayItems.first()
                        val resumeTicks = if (active.isCompleted) 0L else active.playbackPositionTicks
                        val resumeMs = resumeTicks / 10_000L
                        val externalName = ExternalPlayerLauncher.descriptorById(state.session.preferredClientId)?.displayName
                        val playerVerb = when (state.session.playbackMode) {
                            PlaybackMode.WHOLPHIN -> if (resumeMs > 10_000L) "Resume in Wholphin (${formatClockMs(resumeMs)})" else "Watch in Wholphin"
                            PlaybackMode.JELLYFIN_CLIENT -> {
                                val target = externalName ?: "Client"
                                if (resumeMs > 10_000L) "Resume in $target (${formatClockMs(resumeMs)})" else "Watch in $target"
                            }
                            PlaybackMode.EXTERNAL -> {
                                val target = externalName ?: "External Player"
                                if (resumeMs > 10_000L) "Resume in $target (${formatClockMs(resumeMs)})" else "Watch in $target"
                            }
                            PlaybackMode.INTEGRATED, PlaybackMode.INTEGRATED_MPV -> if (resumeMs > 10_000L) "Resume (${formatClockMs(resumeMs)})" else "Watch Now"
                        }

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f)
                                .padding(
                                    start = 44.dp,
                                    end = 44.dp,
                                    top = if (hasAlertBanner) 6.dp else 4.dp,
                                    bottom = if (hasAlertBanner) 6.dp else 8.dp,
                                ),
                            verticalArrangement = Arrangement.Bottom,
                        ) {
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                DayPartEmblem(
                                    kind = active.kind,
                                    dayPart = active.dayPart,
                                    isNow = state.selectedDay == "today" && !active.isCompleted && active.dayPart == plan?.activeDayPart,
                                    size = if (hasAlertBanner) 20.dp else 24.dp,
                                )
                                val kicker = listOfNotNull(
                                    if (active.kind == "movie") "Evening Movie" else dayPartDisplayName(active.dayPart),
                                    active.episodeCode,
                                    formatDurationMinutes(active.runtimeMinutes).takeIf { it.isNotBlank() },
                                    if (active.isCompleted) "Watched" else null,
                                ).joinToString(" · ")
                                Text(kicker, color = OnAirColors.Amber, fontSize = if (hasAlertBanner) 12.sp else 13.sp, fontWeight = FontWeight.SemiBold)
                            }
                            Spacer(Modifier.height(if (hasAlertBanner) 2.dp else 4.dp))
                            Text(
                                text = active.title,
                                color = OnAirColors.Cream,
                                fontSize = if (hasAlertBanner) 22.sp else 30.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (!active.subtitle.isNullOrBlank() && !hasAlertBanner) {
                                Text(
                                    text = active.subtitle,
                                    color = OnAirColors.Cream.copy(alpha = 0.82f),
                                    fontSize = 15.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (!active.overview.isNullOrBlank() && !hasAlertBanner) {
                                Spacer(Modifier.height(4.dp))
                                Text(
                                    text = active.overview,
                                    color = OnAirColors.Muted,
                                    fontSize = 13.sp,
                                    lineHeight = 18.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.fillMaxWidth(0.68f),
                                )
                            }
                            Spacer(Modifier.height(if (hasAlertBanner) 6.dp else 10.dp))

                            // Properly sized (requiredHeightIn >= 44.dp), unmistakable Hero TvFocusButtons with icon + label
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                if (active.isAvailableInLibrary) {
                                    TvFocusButton(
                                        label = playerVerb,
                                        icon = Icons.Default.PlayArrow,
                                        primary = true,
                                        onClick = { onPlayItem(active.itemId, resumeTicks, active.title) },
                                    )
                                    if (resumeMs > 10_000L) {
                                        TvFocusButton(
                                            label = "Start Over",
                                            icon = Icons.Default.Replay,
                                            onClick = { onPlayItem(active.itemId, 0L, active.title) },
                                        )
                                    }
                                    TvFocusButton(
                                        label = if (active.isCompleted) "Mark Unwatched" else "Mark Watched",
                                        icon = if (active.isCompleted) Icons.Default.RadioButtonUnchecked else Icons.Default.CheckCircle,
                                        onClick = { onToggleWatched(active) },
                                    )
                                } else {
                                    Text(
                                        text = "Not in library yet · Airs ${active.airDateLabel ?: "soon"}",
                                        color = OnAirColors.Amber,
                                        fontSize = 14.sp,
                                        fontWeight = FontWeight.Medium,
                                    )
                                }
                            }
                            if (!hasAlertBanner) {
                                Spacer(Modifier.height(6.dp))
                            }
                        }

                        // Lower Poster Row (D-pad scrollable)
                        LazyRow(
                            contentPadding = PaddingValues(
                                horizontal = 44.dp,
                                vertical = if (hasAlertBanner) 4.dp else 10.dp,
                            ),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            items(dayItems, key = { "${it.kind}-${it.dayPart}-${it.itemId}" }) { item ->
                                TvPosterCard(
                                    baseUrl = state.session.activeUrl,
                                    item = item,
                                    isActiveWindow = state.selectedDay == "today" && !item.isCompleted && item.dayPart == plan?.activeDayPart,
                                    cardWidth = if (hasAlertBanner) 96.dp else 120.dp,
                                    onFocused = { focusedItem = item },
                                    onClick = {
                                        if (item.isAvailableInLibrary) {
                                            val start = if (item.isCompleted) 0L else item.playbackPositionTicks
                                            onPlayItem(item.itemId, start, item.title)
                                        }
                                    },
                                )
                            }
                        }
                        Spacer(Modifier.height(10.dp))
                    }
                }

                AppNavTab.WEEK -> {
                    WeekPlannerView(
                        baseUrl = state.session.activeUrl,
                        weekPlan = state.weekPlan,
                        isLoading = state.isLoadingWeek,
                        isTv = true,
                        onSelectShow = { entry -> weekShowOverlayTarget = entry },
                        onSelectMovie = { mv ->
                            movieOverlayTarget = TvMovieOverlayTarget(
                                movieId = mv.movieId,
                                title = mv.title,
                                productionYear = mv.productionYear,
                                runtimeMinutes = mv.runtimeMinutes,
                                imageTag = mv.imageTag,
                                isPlayed = mv.isPlayed,
                            )
                        },
                        onRefresh = onRefresh,
                    )
                }

                AppNavTab.MOVIES -> {
                    TvMoviesPlannerTab(
                        state = state,
                        onLoadBrowseMovies = onLoadBrowseMovies,
                        onSelectMovie = { movieOverlayTarget = it },
                    )
                }

                AppNavTab.WAITING -> {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 44.dp, vertical = 14.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        Text("Waiting for Next Season", color = OnAirColors.Cream, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
                        if (state.waitingShows.isEmpty()) {
                            Text("No shows on your Waiting shelf.", color = OnAirColors.Muted, fontSize = 15.sp)
                        } else {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                                items(state.waitingShows, key = { it.seriesId }) { show ->
                                    val note = when {
                                        show.hasNewSeasonAvailable -> "New season! ${show.displayEpisodeCode.orEmpty()} — Press OK to restore".trim()
                                        !show.nextAirDate.isNullOrBlank() -> "Returns ${show.nextAirDate}"
                                        else -> show.displayStatusText ?: "Waiting"
                                    }
                                    TvSimpleCard(
                                        posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, show.seriesId, show.imageTag, 320, show.externalPosterUrl),
                                        title = show.title,
                                        subtitle = note,
                                        accentBorder = if (show.hasNewSeasonAvailable) OnAirColors.Emerald else OnAirColors.Border,
                                        onClick = {
                                            if (show.hasNewSeasonAvailable) {
                                                onRestoreWaitingShow(show)
                                            }
                                        },
                                    )
                                }
                            }
                        }
                    }
                }

                AppNavTab.SETTINGS -> {
                    SettingsScreen(
                        isTv = true,
                        state = state,
                        onUpdatePlayback = onUpdatePlayback,
                        onUpdateLanguagePrefs = onUpdateLanguagePrefs,
                        onRefreshPlayers = onRefreshPlayers,
                        onOpenPlayerWizard = onOpenPlayerWizard,
                        onSwitchUserProfile = onSwitchUserProfile,
                        onAddUser = onAddUser,
                        onSwitchServerProfile = onSwitchServerProfile,
                        onUpdateServerUrls = onUpdateServerUrls,
                        onForceHomeConnection = onForceHomeConnection,
                        onSignOut = onSignOut,
                        onCheckUpdates = onCheckUpdates,
                        onDownloadUpdate = onDownloadUpdate,
                    )
                }
            }
        }

        // --- Floating Top-Right Error / Status Overlay Toast (zIndex 50f, auto-dismisses after 5s) ---
        val toastMessage = state.errorMessage?.takeIf { it.isNotBlank() } ?: state.statusBanner?.takeIf { it.isNotBlank() }
        val toastIsError = !state.errorMessage.isNullOrBlank()
        TvOverlayToast(
            message = toastMessage,
            isError = toastIsError,
            onDismiss = onClearBanner,
            modifier = Modifier
                .align(Alignment.TopEnd)
                .padding(top = 68.dp, end = 44.dp),
        )

        // --- TV Profile Switcher Overlay (1-tap D-pad user switching with Jellyfin avatars) ---
        if (showProfileOverlay) {
            TvProfileSwitcherOverlay(
                state = state,
                onSwitchUser = { key ->
                    showProfileOverlay = false
                    onSwitchUserProfile(key)
                },
                onAddUser = {
                    showProfileOverlay = false
                    onAddUser()
                },
                onSignOut = {
                    showProfileOverlay = false
                    onSignOut()
                },
                onDismiss = { showProfileOverlay = false },
            )
        }

        // --- TV Week Show Quick Action Overlay ---
        val showTarget = weekShowOverlayTarget
        if (showTarget != null) {
            TvWeekShowOverlay(
                baseUrl = state.session.activeUrl,
                entry = showTarget,
                onWatchNext = {
                    weekShowOverlayTarget = null
                    onPlaySeriesNextEpisode(showTarget.seriesId, showTarget.title)
                },
                onDismiss = { weekShowOverlayTarget = null },
            )
        }

        // --- Calm, Minimal 4-Button D-pad Movie Action Overlay ---
        val overlayTarget = movieOverlayTarget
        if (overlayTarget != null) {
            val scheduledDates = state.scheduledMovies
                .filter { it.movieId == overlayTarget.movieId }
                .map { it.date }
                .distinct()
                .sorted()
            val inWatchlist = state.watchlistMovies.any { it.movieId == overlayTarget.movieId }
            val isPlayedNow = state.browseMovies.firstOrNull { it.movieId == overlayTarget.movieId }?.isPlayed
                ?: state.scheduledMovies.firstOrNull { it.movieId == overlayTarget.movieId }?.isPlayed
                ?: state.watchlistMovies.firstOrNull { it.movieId == overlayTarget.movieId }?.isPlayed
                ?: overlayTarget.isPlayed
            val isSaving = overlayTarget.movieId in state.mutatingMovieIds

            val watchLabel = when (state.session.playbackMode) {
                PlaybackMode.WHOLPHIN -> "Watch in Wholphin"
                PlaybackMode.JELLYFIN_CLIENT, PlaybackMode.EXTERNAL -> {
                    val target = ExternalPlayerLauncher.descriptorById(state.session.preferredClientId)?.displayName
                    if (!target.isNullOrBlank()) "Watch in $target" else "Watch Now"
                }
                PlaybackMode.INTEGRATED, PlaybackMode.INTEGRATED_MPV -> "Watch Now"
            }

            TvMovieActionOverlay(
                baseUrl = state.session.activeUrl,
                movie = overlayTarget.copy(isPlayed = isPlayedNow),
                scheduledDates = scheduledDates,
                inWatchlist = inWatchlist,
                isSaving = isSaving,
                watchLabel = watchLabel,
                onPlanDate = { iso ->
                    onScheduleMovie(overlayTarget.movieId, iso)
                    movieOverlayTarget = null
                },
                onUnscheduleDate = { iso ->
                    onUnscheduleMovie(overlayTarget.movieId, iso)
                    movieOverlayTarget = null
                },
                onToggleWatchlist = {
                    onToggleMovieWatchlist(overlayTarget.movieId, inWatchlist)
                    movieOverlayTarget = null
                },
                onToggleWatched = {
                    onToggleMovieWatched(overlayTarget.movieId, !isPlayedNow)
                    movieOverlayTarget = null
                },
                onWatchNow = {
                    val targetId = overlayTarget.movieId
                    val targetTitle = overlayTarget.title
                    onPlayItem(targetId, 0L, targetTitle)
                    movieOverlayTarget = null
                },
                onDismiss = { movieOverlayTarget = null },
            )
        }
    }
}

/**
 * Calm, serene 2-section Android TV Movies view:
 * - Header row with compact Search icon button (inline search bar expands only when needed).
 * - Section 1: Planned Evenings (Scheduled evening movies + Watchlist picks).
 * - Section 2: Browse Unwatched Library (automatically hides already scheduled/watchlisted/watched movies).
 */
@Composable
private fun TvMoviesPlannerTab(
    state: OnAirUiState,
    onLoadBrowseMovies: (query: String, unwatchedOnly: Boolean, sortBy: String) -> Unit,
    onSelectMovie: (TvMovieOverlayTarget) -> Unit,
) {
    var searchOpen by rememberSaveable { mutableStateOf(state.movieQuery.isNotBlank()) }
    var searchText by rememberSaveable { mutableStateOf(state.movieQuery) }

    LaunchedEffect(Unit) {
        if (state.browseMovies.isEmpty() && !state.isLoadingBrowseMovies) {
            onLoadBrowseMovies(searchText, true, "dateAdded")
        }
    }

    val scheduledIds = remember(state.scheduledMovies) { state.scheduledMovies.map { it.movieId }.toSet() }
    val unscheduledWatchlist = remember(state.watchlistMovies, scheduledIds) {
        state.watchlistMovies.filter { it.movieId !in scheduledIds }
    }
    val browseList = state.visibleBrowseMovies

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 44.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        // Calm Header + Compact Search Icon Button
        item(key = "tv_movies_header") {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = "Movies",
                            color = OnAirColors.Cream,
                            fontSize = 22.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = "Press OK on any poster to plan an evening, watch now, or mark watched",
                            color = OnAirColors.Muted,
                            fontSize = 12.sp,
                        )
                    }
                    TvCircularIconButton(
                        icon = if (searchOpen) Icons.Default.Close else Icons.Default.Search,
                        contentDescription = if (searchOpen) "Close Search" else "Search Movies",
                        selected = searchOpen || state.movieQuery.isNotBlank(),
                        onClick = {
                            if (searchOpen) {
                                searchOpen = false
                                if (searchText.isNotBlank() || state.movieQuery.isNotBlank()) {
                                    searchText = ""
                                    onLoadBrowseMovies("", true, "dateAdded")
                                }
                            } else {
                                searchOpen = true
                            }
                        },
                    )
                }

                if (searchOpen) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        OnAirFocusableTextField(
                            value = searchText,
                            onValueChange = { searchText = it },
                            label = "Search movie library",
                            placeholder = "Type a title…",
                            isTv = true,
                            modifier = Modifier.weight(1f),
                        )
                        TvFocusButton(
                            label = "Search",
                            icon = Icons.Default.Search,
                            primary = true,
                            onClick = { onLoadBrowseMovies(searchText, state.movieUnwatchedOnly, "dateAdded") },
                        )
                        if (searchText.isNotBlank() || state.movieQuery.isNotBlank()) {
                            TvFocusButton(
                                label = "Clear",
                                icon = Icons.Default.Close,
                                onClick = {
                                    searchText = ""
                                    onLoadBrowseMovies("", true, "dateAdded")
                                },
                            )
                        }
                    }
                }
            }
        }

        // Section 1: Planned Evenings (Scheduled + Watchlist)
        if (state.movieQuery.isBlank()) {
            item(key = "tv_planned_evenings") {
                val plannedCount = state.scheduledMovies.size + unscheduledWatchlist.size
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = if (plannedCount > 0) "Planned Evenings ($plannedCount)" else "Planned Evenings",
                        color = OnAirColors.Cream,
                        fontSize = 17.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    if (plannedCount == 0) {
                        Text(
                            text = "No movies planned yet — pick an unwatched movie below to schedule Tonight or Tomorrow.",
                            color = OnAirColors.Muted,
                            fontSize = 13.sp,
                        )
                    } else {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            items(state.scheduledMovies, key = { "sched-${it.movieId}-${it.date}" }) { mv ->
                                TvSimpleCard(
                                    posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                    title = mv.title,
                                    subtitle = listOfNotNull(
                                        MovieDateHelpers.formatShortMovieDate(mv.date),
                                        formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                    ).joinToString(" · "),
                                    accentBorder = OnAirColors.Amber.copy(alpha = 0.72f),
                                    onClick = {
                                        onSelectMovie(
                                            TvMovieOverlayTarget(
                                                movieId = mv.movieId,
                                                title = mv.title,
                                                productionYear = mv.productionYear,
                                                runtimeMinutes = mv.runtimeMinutes,
                                                imageTag = mv.imageTag,
                                                isPlayed = mv.isPlayed,
                                            )
                                        )
                                    },
                                )
                            }
                            items(unscheduledWatchlist, key = { "wl-${it.movieId}" }) { mv ->
                                TvSimpleCard(
                                    posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                    title = mv.displayTitle,
                                    subtitle = listOfNotNull(
                                        "Watchlist",
                                        mv.productionYear?.toString(),
                                        formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                    ).joinToString(" · "),
                                    accentBorder = OnAirColors.Terracotta.copy(alpha = 0.5f),
                                    onClick = {
                                        onSelectMovie(
                                            TvMovieOverlayTarget(
                                                movieId = mv.movieId,
                                                title = mv.displayTitle,
                                                productionYear = mv.productionYear,
                                                runtimeMinutes = mv.runtimeMinutes,
                                                imageTag = mv.imageTag,
                                                isPlayed = mv.isPlayed,
                                            )
                                        )
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }

        // Section 2: Browse Unwatched Library (or Search Results)
        item(key = "tv_browse_unwatched") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = if (state.movieQuery.isNotBlank()) {
                        "Results for \"${state.movieQuery}\" (${browseList.size})"
                    } else {
                        "Browse Unwatched Library"
                    },
                    color = OnAirColors.Cream,
                    fontSize = 17.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (state.isLoadingBrowseMovies && browseList.isEmpty()) {
                    CircularProgressIndicator(color = OnAirColors.Terracotta)
                } else if (browseList.isEmpty()) {
                    Text(
                        text = if (state.movieQuery.isNotBlank()) {
                            "No movies matched your search."
                        } else {
                            "All recent unwatched movies are already planned or watched."
                        },
                        color = OnAirColors.Muted,
                        fontSize = 13.sp,
                    )
                } else {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                        items(browseList, key = { "browse-${it.movieId}" }) { mv ->
                            TvSimpleCard(
                                posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                title = mv.displayTitle,
                                subtitle = listOfNotNull(
                                    mv.productionYear?.toString(),
                                    formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                ).joinToString(" · "),
                                accentBorder = OnAirColors.Border,
                                onClick = {
                                    onSelectMovie(
                                        TvMovieOverlayTarget(
                                            movieId = mv.movieId,
                                            title = mv.displayTitle,
                                            productionYear = mv.productionYear,
                                            runtimeMinutes = mv.runtimeMinutes,
                                            imageTag = mv.imageTag,
                                            isPlayed = mv.isPlayed,
                                        )
                                    )
                                },
                            )
                        }
                    }
                }
            }
        }

        item { Spacer(Modifier.height(18.dp)) }
    }
}

/**
 * Calm, minimal 4-button D-pad Movie Action overlay:
 * 1. Plan Tonight
 * 2. Plan Tomorrow
 * 3. Pick Another Day… (expands Fri / Sat / Sun / Next Week)
 * 4. Watch Now
 * Plus Mark Watched / Watchlist / Unschedule actions cleanly below.
 */
@Composable
private fun TvProfileSwitcherOverlay(
    state: OnAirUiState,
    onSwitchUser: (profileKey: String) -> Unit,
    onAddUser: () -> Unit,
    onSignOut: () -> Unit,
    onDismiss: () -> Unit,
) {
    val initialFocus = remember { FocusRequester() }
    val saved = state.session.savedUsers

    BackHandler(onBack = onDismiss)
    LaunchedEffect(Unit) {
        runCatching { initialFocus.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xDE0C0B0A))
            .clickable(onClick = onDismiss)
            .padding(44.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(OnAirColors.Surface)
                .border(1.5.dp, OnAirColors.Terracotta.copy(alpha = 0.72f), RoundedCornerShape(16.dp))
                .clickable(enabled = false, onClick = {})
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(
                text = "Switch Profile",
                color = OnAirColors.Cream,
                fontSize = 22.sp,
                fontWeight = FontWeight.Bold,
            )

            if (saved.isNotEmpty()) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    saved.forEachIndexed { idx, prof ->
                        val isCurrent = prof.resolvedId().equals(state.session.activeUserKey, ignoreCase = true)
                        val avatarUrl = JellyfinApiClient.userAvatarUrl(
                            baseUrl = prof.primaryUrlForDisplay(),
                            userId = prof.userId,
                            imageTag = prof.primaryImageTag,
                        )
                        var focused by remember { mutableStateOf(false) }
                        val scale by animateFloatAsState(targetValue = if (focused) 1.03f else 1f, label = "tvProfRowScale")
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .then(if (idx == 0) Modifier.focusRequester(initialFocus) else Modifier)
                                .scale(scale)
                                .clip(RoundedCornerShape(12.dp))
                                .background(
                                    when {
                                        focused -> OnAirColors.FocusFill
                                        isCurrent -> OnAirColors.Terracotta.copy(alpha = 0.16f)
                                        else -> OnAirColors.Obsidian.copy(alpha = 0.72f)
                                    }
                                )
                                .border(
                                    width = if (focused) 2.5.dp else if (isCurrent) 1.5.dp else 1.dp,
                                    color = if (focused || isCurrent) OnAirColors.Terracotta else OnAirColors.Border,
                                    shape = RoundedCornerShape(12.dp),
                                )
                                .onFocusChanged { focused = it.isFocused }
                                .focusable()
                                .clickable { onSwitchUser(prof.resolvedId()) }
                                .padding(horizontal = 14.dp, vertical = 10.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            UserAvatarCircle(
                                avatarUrl = avatarUrl,
                                displayName = prof.username.ifBlank { "User" },
                                size = 42.dp,
                                borderColor = if (focused || isCurrent) OnAirColors.Terracotta else OnAirColors.Border,
                            )
                            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(
                                    text = prof.username.ifBlank { "Jellyfin User" },
                                    color = OnAirColors.Cream,
                                    fontSize = 15.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    text = prof.displayServerName(),
                                    color = OnAirColors.Muted,
                                    fontSize = 12.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            Text(
                                text = if (isCurrent) "Active" else "Switch",
                                color = if (isCurrent) OnAirColors.SageGreen else OnAirColors.Amber,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.Bold,
                            )
                        }
                    }
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TvFocusButton(
                    label = "+ Add User",
                    icon = Icons.Default.PersonAdd,
                    primary = true,
                    modifier = Modifier
                        .weight(1.2f)
                        .then(if (saved.isEmpty()) Modifier.focusRequester(initialFocus) else Modifier),
                    onClick = onAddUser,
                )
                TvFocusButton(
                    label = "Sign Out",
                    icon = Icons.Default.Logout,
                    modifier = Modifier.weight(1f),
                    onClick = onSignOut,
                )
                TvFocusButton(
                    label = "Close",
                    icon = Icons.Default.Close,
                    modifier = Modifier.weight(0.8f),
                    onClick = onDismiss,
                )
            }
        }
    }
}

@Composable
private fun TvMovieActionOverlay(
    baseUrl: String,
    movie: TvMovieOverlayTarget,
    scheduledDates: List<String>,
    inWatchlist: Boolean,
    isSaving: Boolean,
    watchLabel: String = "Watch Now",
    onPlanDate: (String) -> Unit,
    onUnscheduleDate: (String) -> Unit,
    onToggleWatchlist: () -> Unit,
    onToggleWatched: () -> Unit,
    onWatchNow: () -> Unit,
    onDismiss: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, movie.movieId, movie.imageTag, 320)
    val today = remember { MovieDateHelpers.todayIso() }
    val tomorrow = remember { MovieDateHelpers.tomorrowIso() }
    val extraDayChoices = remember {
        val now = LocalDate.now()
        listOf(
            "Fri" to MovieDateHelpers.nextWeekdayIso(DayOfWeek.FRIDAY, now),
            "Sat" to MovieDateHelpers.nextWeekdayIso(DayOfWeek.SATURDAY, now),
            "Sun" to MovieDateHelpers.nextWeekdayIso(DayOfWeek.SUNDAY, now),
            "Next Week" to now.plusDays(7).toString(),
        ).distinctBy { it.second }
    }
    var showMoreDays by remember { mutableStateOf(false) }
    val initialFocus = remember { FocusRequester() }

    BackHandler(onBack = onDismiss)
    LaunchedEffect(movie.movieId) {
        runCatching { initialFocus.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xDE0C0B0A))
            .clickable(onClick = onDismiss)
            .padding(44.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 640.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(OnAirColors.Surface)
                .border(1.5.dp, OnAirColors.Terracotta.copy(alpha = 0.72f), RoundedCornerShape(16.dp))
                .clickable(enabled = false, onClick = {})
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .width(78.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(8.dp))
                        .background(OnAirColors.Obsidian)
                ) {
                    if (poster != null) {
                        AsyncImage(model = poster, contentDescription = movie.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = movie.title,
                        color = OnAirColors.Cream,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val meta = listOfNotNull(
                        movie.productionYear?.toString(),
                        formatDurationMinutes(movie.runtimeMinutes).takeIf { it.isNotBlank() },
                        if (movie.isPlayed) "Watched" else null,
                    ).joinToString(" · ")
                    if (meta.isNotBlank()) {
                        Text(meta, color = OnAirColors.Muted, fontSize = 13.sp)
                    }
                    if (scheduledDates.isNotEmpty()) {
                        Text(
                            text = "Planned: " + scheduledDates.joinToString(", ") { MovieDateHelpers.formatShortMovieDate(it) },
                            color = OnAirColors.Amber,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }

            // Primary 4-button D-pad grid (debounced while saving)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TvFocusButton(
                    label = "Plan Tonight",
                    icon = Icons.Default.Today,
                    selected = today in scheduledDates,
                    enabled = !isSaving,
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(initialFocus),
                    onClick = { onPlanDate(today) },
                )
                TvFocusButton(
                    label = "Plan Tomorrow",
                    icon = Icons.Default.Event,
                    selected = tomorrow in scheduledDates,
                    enabled = !isSaving,
                    modifier = Modifier.weight(1f),
                    onClick = { onPlanDate(tomorrow) },
                )
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TvFocusButton(
                    label = if (showMoreDays) "Hide Other Days" else "Pick Another Day…",
                    icon = Icons.Default.CalendarMonth,
                    selected = showMoreDays,
                    enabled = !isSaving,
                    modifier = Modifier.weight(1f),
                    onClick = { showMoreDays = !showMoreDays },
                )
                TvFocusButton(
                    label = watchLabel,
                    icon = Icons.Default.PlayArrow,
                    primary = true,
                    modifier = Modifier.weight(1f),
                    onClick = onWatchNow,
                )
            }

            // Expandable Fri / Sat / Sun / Next Week strip
            if (showMoreDays) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    extraDayChoices.forEach { (label, isoDate) ->
                        TvFocusButton(
                            label = label,
                            selected = isoDate in scheduledDates,
                            enabled = !isSaving,
                            modifier = Modifier.weight(1f),
                            onClick = { onPlanDate(isoDate) },
                        )
                    }
                }
            }

            // Secondary actions: Mark Watched + Watchlist + Unschedule (if planned)
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                TvFocusButton(
                    label = if (movie.isPlayed) "Mark Unwatched" else "Mark Watched",
                    icon = if (movie.isPlayed) Icons.Default.RadioButtonUnchecked else Icons.Default.CheckCircle,
                    modifier = Modifier.weight(1f),
                    onClick = onToggleWatched,
                )
                TvFocusButton(
                    label = if (inWatchlist) "In Watchlist" else "Watchlist",
                    icon = if (inWatchlist) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                    selected = inWatchlist,
                    modifier = Modifier.weight(1f),
                    onClick = onToggleWatchlist,
                )
            }

            if (scheduledDates.isNotEmpty()) {
                val firstDate = scheduledDates.first()
                TvFocusButton(
                    label = "Remove from ${MovieDateHelpers.formatShortMovieDate(firstDate)}",
                    icon = Icons.Default.Close,
                    enabled = !isSaving,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = { onUnscheduleDate(firstDate) },
                )
            }
        }
    }
}

@Composable
private fun TvWeekShowOverlay(
    baseUrl: String,
    entry: WeekGridEntryItem,
    onWatchNext: () -> Unit,
    onDismiss: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, entry.seriesId, entry.imageTag, 320, entry.externalPosterUrl)
    val initialFocus = remember { FocusRequester() }
    val weekdayName = when (entry.weekday) {
        1 -> "Monday"
        2 -> "Tuesday"
        3 -> "Wednesday"
        4 -> "Thursday"
        5 -> "Friday"
        6 -> "Saturday"
        else -> "Sunday"
    }

    BackHandler(onBack = onDismiss)
    LaunchedEffect(entry.seriesId) {
        runCatching { initialFocus.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xDE0C0B0A))
            .clickable(onClick = onDismiss)
            .padding(48.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 560.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(OnAirColors.Surface)
                .border(1.5.dp, OnAirColors.Terracotta.copy(alpha = 0.72f), RoundedCornerShape(16.dp))
                .clickable(enabled = false, onClick = {})
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .width(78.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(8.dp))
                        .background(OnAirColors.Obsidian)
                ) {
                    if (poster != null) {
                        AsyncImage(model = poster, contentDescription = entry.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = entry.title,
                        color = OnAirColors.Cream,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val meta = listOfNotNull(
                        "$weekdayName · ${dayPartDisplayName(entry.dayPart)}",
                        entry.episodeCode?.takeIf { it.isNotBlank() },
                        formatDurationMinutes(entry.effectiveRuntimeMinutes).takeIf { it.isNotBlank() },
                    ).joinToString(" · ")
                    Text(meta, color = OnAirColors.Amber, fontSize = 13.sp)
                    if (entry.mode.equals("airing", ignoreCase = true)) {
                        val badge = if (entry.isHiatus) {
                            if (!entry.nextAirDate.isNullOrBlank()) "On hiatus · Returns ${entry.nextAirDate}" else "On hiatus"
                        } else {
                            "Airing weekly"
                        }
                        Text(badge, color = if (entry.isHiatus) OnAirColors.Amber else OnAirColors.SageGreen, fontSize = 12.sp)
                    }
                }
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TvFocusButton(
                    label = if (!entry.episodeCode.isNullOrBlank()) "Watch ${entry.episodeCode}" else "Watch Next Episode",
                    icon = Icons.Default.PlayArrow,
                    primary = true,
                    modifier = Modifier
                        .weight(1.4f)
                        .focusRequester(initialFocus),
                    onClick = onWatchNext,
                )
                TvFocusButton(
                    label = "Close",
                    icon = Icons.Default.Close,
                    modifier = Modifier.weight(0.8f),
                    onClick = onDismiss,
                )
            }
        }
    }
}

/**
 * Clean center TV text tab (Today, Tomorrow, Week, Movies, Waiting) with crisp terracotta indicator & D-pad focus ring.
 */
@Composable
private fun TvNavTextTab(
    label: String,
    selected: Boolean,
    showDot: Boolean = false,
    dotColor: Color = OnAirColors.Emerald,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused) 1.06f else 1f, label = "tvTabScale")

    val bg = when {
        focused -> OnAirColors.FocusFill
        selected -> OnAirColors.Terracotta.copy(alpha = 0.16f)
        else -> Color.Transparent
    }
    val borderWidth = if (focused) 2.dp else if (selected) 1.dp else 0.dp
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.Terracotta.copy(alpha = 0.55f)
        else -> Color.Transparent
    }

    Row(
        modifier = Modifier
            .scale(scale)
            .clip(RoundedCornerShape(999.dp))
            .background(bg)
            .then(
                if (borderWidth > 0.dp) Modifier.border(borderWidth, borderColor, RoundedCornerShape(999.dp))
                else Modifier
            )
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(horizontal = 15.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Text(
            text = label,
            color = when {
                focused || selected -> OnAirColors.Cream
                else -> OnAirColors.Muted
            },
            fontSize = 14.sp,
            fontWeight = if (focused || selected) FontWeight.SemiBold else FontWeight.Medium,
        )
        if (showDot) {
            Box(
                modifier = Modifier
                    .size(7.dp)
                    .background(dotColor, CircleShape)
            )
        }
    }
}

@Composable
private fun TvPosterCard(
    baseUrl: String,
    item: DayPlanItem,
    isActiveWindow: Boolean,
    cardWidth: androidx.compose.ui.unit.Dp = 120.dp,
    onFocused: () -> Unit,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused) 1.07f else 1f, label = "tvPosterScale")
    val poster = JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 360, item.externalPosterUrl)

    Column(
        modifier = Modifier
            .width(cardWidth)
            .scale(scale)
            .alpha(if (item.isCompleted && !focused) 0.56f else 1f)
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused()
            }
            .focusable()
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(OnAirColors.Surface)
                .border(
                    width = if (focused) 3.dp else 1.dp,
                    color = when {
                        focused -> OnAirColors.Terracotta
                        item.kind == "movie" -> OnAirColors.Amber.copy(alpha = 0.55f)
                        isActiveWindow -> OnAirColors.Cream.copy(alpha = 0.45f)
                        else -> OnAirColors.Border
                    },
                    shape = RoundedCornerShape(10.dp),
                ),
        ) {
            val pct = item.playbackProgressPercent ?: 0
            val showProgress = !item.isCompleted && pct > 0
            var progressColor by remember(poster) {
                mutableStateOf(PosterColorExtractor.peek(poster) ?: OnAirColors.Terracotta)
            }
            if (poster != null) {
                AsyncImage(
                    model = poster,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                    onSuccess = { resultState ->
                        if (showProgress) {
                            PosterColorExtractor.extractFromDrawable(poster, resultState.result.drawable)?.let {
                                progressColor = it
                            }
                        }
                    },
                )
            }
            DayPartEmblem(
                kind = item.kind,
                dayPart = item.dayPart,
                isNow = isActiveWindow,
                size = 24.dp,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(6.dp),
            )
            if (item.isCompleted) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp)
                        .size(20.dp)
                        .background(OnAirColors.SageGreen, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Default.Check, contentDescription = "Watched", tint = Color.Black, modifier = Modifier.size(13.dp))
                }
            }
            if (showProgress) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Transparent,
                                    Color(0x730C0B0A),
                                    Color(0xE60C0B0A),
                                ),
                            )
                        )
                        .padding(start = 8.dp, end = 8.dp, top = 14.dp, bottom = 7.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(5.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .background(Color.White.copy(alpha = 0.28f)),
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxWidth(fraction = (pct / 100f).coerceIn(0.06f, 1f))
                                .height(5.dp)
                                .clip(RoundedCornerShape(999.dp))
                                .background(progressColor),
                        )
                    }
                }
            }
        }
        Text(
            text = item.title,
            color = OnAirColors.Cream,
            fontSize = 12.sp,
            fontWeight = FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        val sub = listOfNotNull(
            item.episodeCode,
            formatDurationMinutes(item.runtimeMinutes).takeIf { it.isNotBlank() },
        ).joinToString(" · ")
        Text(text = sub, color = OnAirColors.Muted, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
private fun TvSimpleCard(
    posterUrl: String?,
    title: String,
    subtitle: String,
    accentBorder: Color,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused) 1.06f else 1f, label = "tvSimpleScale")

    Column(
        modifier = Modifier
            .width(136.dp)
            .scale(scale)
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(10.dp))
                .background(OnAirColors.Surface)
                .border(if (focused) 3.dp else 1.dp, if (focused) OnAirColors.Terracotta else accentBorder, RoundedCornerShape(10.dp))
        ) {
            if (posterUrl != null) {
                AsyncImage(model = posterUrl, contentDescription = title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
        }
        Text(
            text = if (focused) "▸ $title" else title,
            color = OnAirColors.Cream,
            fontSize = 13.sp,
            fontWeight = if (focused) FontWeight.SemiBold else FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(subtitle, color = if (focused) OnAirColors.Amber else OnAirColors.Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
