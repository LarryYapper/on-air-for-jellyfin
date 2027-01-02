package dev.onair.ui.phone

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bookmark
import androidx.compose.material.icons.filled.BookmarkBorder
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CalendarViewWeek
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.HourglassEmpty
import androidx.compose.material.icons.filled.Logout
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Scaffold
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import dev.onair.data.DayPlanItem
import dev.onair.data.JellyfinApiClient
import dev.onair.data.LibraryMovieItem
import dev.onair.data.PlaybackMode
import dev.onair.data.ScheduledMovieItem
import dev.onair.data.ServerProfileSlot
import dev.onair.data.WaitingShowItem
import dev.onair.data.WeekGridEntryItem
import dev.onair.ui.AppNavTab
import dev.onair.ui.AppUpdateBanner
import dev.onair.ui.PosterColorExtractor
import dev.onair.ui.NewSeasonAlertBanner
import dev.onair.ui.OnAirFocusableButton
import dev.onair.ui.OnAirUiState
import dev.onair.ui.ServerPluginUpdateBanner
import dev.onair.ui.SettingsScreen
import dev.onair.ui.UserAvatarCircle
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

private enum class PhoneMovieSubTab {
    SCHEDULED,
    WATCHLIST,
    BROWSE,
}

private data class SelectedMovieSheetTarget(
    val movieId: String,
    val title: String,
    val productionYear: Int?,
    val runtimeMinutes: Int,
    val imageTag: String?,
    val isPlayed: Boolean = false,
)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PhoneHomeScreen(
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
) {
    var detailItem by remember { mutableStateOf<DayPlanItem?>(null) }
    var movieSheetTarget by remember { mutableStateOf<SelectedMovieSheetTarget?>(null) }
    var weekShowSheetTarget by remember { mutableStateOf<WeekGridEntryItem?>(null) }
    var showProfileSheet by remember { mutableStateOf(false) }

    Scaffold(
        containerColor = OnAirColors.Obsidian,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Obsidian)
                    .statusBarsPadding()
                    .padding(horizontal = 18.dp, vertical = 12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OnAirBrandTitle(fontSize = 22.sp, dotSize = 9.dp)
                    val canForceLocal = state.session.localUrl.isNotBlank() &&
                        state.session.connectionKind != dev.onair.data.ConnectionKind.LOCAL
                    Box(
                        modifier = if (canForceLocal) {
                            Modifier.clickable(onClick = onForceHomeConnection)
                        } else {
                            Modifier
                        }
                    ) {
                        ConnectionPill(
                            kind = state.session.connectionKind,
                            profileSlot = state.session.activeProfileSlot,
                        )
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    IconButton(onClick = onRefresh) {
                        Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = OnAirColors.Cream)
                    }
                    val avatarUrl = JellyfinApiClient.userAvatarUrl(
                        baseUrl = state.session.activeUrl,
                        userId = state.session.userId,
                        imageTag = state.session.primaryImageTag,
                    )
                    UserAvatarTopBarButton(
                        avatarUrl = avatarUrl,
                        displayName = state.session.username.ifBlank { "User" },
                        isTv = false,
                        onClick = { showProfileSheet = true },
                    )
                }
            }
        },
        bottomBar = {
            NavigationBar(
                containerColor = OnAirColors.Surface,
                tonalElevation = 0.dp,
                modifier = Modifier
                    .background(OnAirColors.Surface)
                    .navigationBarsPadding(),
            ) {
                val itemColors = NavigationBarItemDefaults.colors(
                    selectedIconColor = OnAirColors.Terracotta,
                    selectedTextColor = OnAirColors.Cream,
                    unselectedIconColor = OnAirColors.Muted,
                    unselectedTextColor = OnAirColors.Muted,
                    indicatorColor = OnAirColors.Terracotta.copy(alpha = 0.14f),
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.ON_AIR,
                    onClick = { onSelectTab(AppNavTab.ON_AIR) },
                    icon = { Icon(Icons.Default.Tv, contentDescription = null) },
                    label = { Text("On Air", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.WEEK,
                    onClick = { onSelectTab(AppNavTab.WEEK) },
                    icon = { Icon(Icons.Default.CalendarViewWeek, contentDescription = null) },
                    label = { Text("Week", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.MOVIES,
                    onClick = { onSelectTab(AppNavTab.MOVIES) },
                    icon = { Icon(Icons.Default.Movie, contentDescription = null) },
                    label = { Text("Movies", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.WAITING,
                    onClick = { onSelectTab(AppNavTab.WAITING) },
                    icon = {
                        Box {
                            Icon(Icons.Default.HourglassEmpty, contentDescription = null)
                            if (state.visibleReadyWaitingShows.isNotEmpty() || (state.dayPlan?.waitingNewSeasonCount ?: 0) > 0) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .align(Alignment.TopEnd)
                                        .background(OnAirColors.Emerald, CircleShape)
                                )
                            }
                        }
                    },
                    label = { Text("Waiting", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.SETTINGS,
                    onClick = { onSelectTab(AppNavTab.SETTINGS) },
                    icon = {
                        Box {
                            Icon(Icons.Default.Settings, contentDescription = null)
                            if (state.availableUpdate != null) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .align(Alignment.TopEnd)
                                        .background(OnAirColors.Amber, CircleShape)
                                )
                            }
                        }
                    },
                    label = { Text("Settings", maxLines = 1, overflow = TextOverflow.Ellipsis) },
                    colors = itemColors,
                )
            }
        },
    ) { padding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(padding)
        ) {
            when (state.activeTab) {
                AppNavTab.ON_AIR -> PhoneOnAirTab(
                    state = state,
                    onSelectDay = onSelectDay,
                    onOpenDetail = { detailItem = it },
                    onQuickPlay = { item ->
                        val start = if (item.isCompleted) 0L else item.playbackPositionTicks
                        onPlayItem(item.itemId, start, item.title)
                    },
                    onRestoreWaitingShow = onRestoreWaitingShow,
                    onDismissReadyWaiting = onDismissReadyWaiting,
                    onDownloadUpdate = onDownloadUpdate,
                    onDismissUpdate = onDismissUpdate,
                    onDismissServerPluginMismatch = onDismissServerPluginMismatch,
                )
                AppNavTab.WEEK -> WeekPlannerView(
                    baseUrl = state.session.activeUrl,
                    weekPlan = state.weekPlan,
                    isLoading = state.isLoadingWeek,
                    isTv = false,
                    onSelectShow = { entry -> weekShowSheetTarget = entry },
                    onSelectMovie = { mv ->
                        movieSheetTarget = SelectedMovieSheetTarget(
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
                AppNavTab.MOVIES -> PhoneMoviesTab(
                    state = state,
                    onLoadBrowseMovies = onLoadBrowseMovies,
                    onOpenMoviePlanner = { target -> movieSheetTarget = target },
                    onQuickPlayMovie = { movieId, title -> onPlayItem(movieId, null, title) },
                )
                AppNavTab.WAITING -> PhoneWaitingTab(
                    baseUrl = state.session.activeUrl,
                    shows = state.waitingShows,
                    onRestoreShow = onRestoreWaitingShow,
                )
                AppNavTab.SETTINGS -> SettingsScreen(
                    isTv = false,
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

    val openItem = detailItem
    if (openItem != null) {
        ModalBottomSheet(
            onDismissRequest = { detailItem = null },
            containerColor = OnAirColors.Surface,
            contentWindowInsets = { WindowInsets.navigationBars },
        ) {
            PhoneItemDetailSheet(
                baseUrl = state.session.activeUrl,
                item = openItem,
                onPlay = { startTicks ->
                    detailItem = null
                    onPlayItem(openItem.itemId, startTicks, openItem.title)
                },
                onToggleWatched = {
                    detailItem = null
                    onToggleWatched(openItem)
                },
            )
        }
    }

    if (showProfileSheet) {
        ModalBottomSheet(
            onDismissRequest = { showProfileSheet = false },
            containerColor = OnAirColors.Surface,
        ) {
            PhoneProfileSwitcherSheet(
                state = state,
                onSwitchUser = { key ->
                    showProfileSheet = false
                    onSwitchUserProfile(key)
                },
                onAddUser = {
                    showProfileSheet = false
                    onAddUser()
                },
                onSignOut = {
                    showProfileSheet = false
                    onSignOut()
                },
            )
        }
    }

    val openWeekShow = weekShowSheetTarget
    if (openWeekShow != null) {
        ModalBottomSheet(
            onDismissRequest = { weekShowSheetTarget = null },
            containerColor = OnAirColors.Surface,
        ) {
            PhoneWeekShowSheet(
                baseUrl = state.session.activeUrl,
                entry = openWeekShow,
                onWatchNext = {
                    weekShowSheetTarget = null
                    onPlaySeriesNextEpisode(openWeekShow.seriesId, openWeekShow.title)
                },
            )
        }
    }

    val movieTarget = movieSheetTarget
    if (movieTarget != null) {
        val scheduledDatesForMovie = state.scheduledMovies
            .filter { it.movieId == movieTarget.movieId }
            .map { it.date }
            .distinct()
            .sorted()
        val inWatchlist = state.watchlistMovies.any { it.movieId == movieTarget.movieId }
        val isPlayedNow = state.browseMovies.firstOrNull { it.movieId == movieTarget.movieId }?.isPlayed
            ?: state.scheduledMovies.firstOrNull { it.movieId == movieTarget.movieId }?.isPlayed
            ?: state.watchlistMovies.firstOrNull { it.movieId == movieTarget.movieId }?.isPlayed
            ?: movieTarget.isPlayed
        val isSaving = movieTarget.movieId in state.mutatingMovieIds

        ModalBottomSheet(
            onDismissRequest = { movieSheetTarget = null },
            containerColor = OnAirColors.Surface,
            contentWindowInsets = { WindowInsets.navigationBars },
        ) {
            PhoneMovieScheduleSheet(
                baseUrl = state.session.activeUrl,
                movie = movieTarget.copy(isPlayed = isPlayedNow),
                moviesPlan = state.moviesPlan,
                scheduledDates = scheduledDatesForMovie,
                inWatchlist = inWatchlist,
                isSaving = isSaving,
                onWatchNow = {
                    movieSheetTarget = null
                    onPlayItem(movieTarget.movieId, null, movieTarget.title)
                },
                onScheduleDate = { isoDate ->
                    onScheduleMovie(movieTarget.movieId, isoDate)
                },
                onUnscheduleDate = { isoDate ->
                    onUnscheduleMovie(movieTarget.movieId, isoDate)
                },
                onToggleWatchlist = {
                    onToggleMovieWatchlist(movieTarget.movieId, inWatchlist)
                },
                onToggleWatched = {
                    val nextPlayed = !isPlayedNow
                    movieSheetTarget = movieTarget.copy(isPlayed = nextPlayed)
                    onToggleMovieWatched(movieTarget.movieId, nextPlayed)
                },
            )
        }
    }
}

@Composable
private fun PhoneOnAirTab(
    state: OnAirUiState,
    onSelectDay: (String) -> Unit,
    onOpenDetail: (DayPlanItem) -> Unit,
    onQuickPlay: (DayPlanItem) -> Unit,
    onRestoreWaitingShow: (WaitingShowItem) -> Unit,
    onDismissReadyWaiting: () -> Unit,
    onDownloadUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
    onDismissServerPluginMismatch: () -> Unit = {},
) {
    val plan = state.dayPlan
    if (state.isLoading && plan == null) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = OnAirColors.Terracotta)
        }
        return
    }

    val schedule = if (state.selectedDay == "today") plan?.today else plan?.tomorrow
    val items = schedule?.items.orEmpty()
    val featured = items.firstOrNull { !it.isCompleted && it.isAvailableInLibrary && it.dayPart == plan?.activeDayPart }
        ?: items.firstOrNull { !it.isCompleted && it.isAvailableInLibrary }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 18.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Prominent Emerald "New Season Available!" Banner
        if (state.visibleReadyWaitingShows.isNotEmpty()) {
            item(key = "ready_waiting_banner") {
                NewSeasonAlertBanner(
                    baseUrl = state.session.activeUrl,
                    readyShows = state.visibleReadyWaitingShows,
                    isTv = false,
                    onRestoreShow = onRestoreWaitingShow,
                    onDismiss = onDismissReadyWaiting,
                )
            }
        }

        // In-App Update Available Banner
        if (state.availableUpdate != null && !state.updateBannerDismissed) {
            item(key = "update_banner") {
                AppUpdateBanner(
                    update = state.availableUpdate,
                    downloadProgress = state.updateDownloadProgress,
                    isTv = false,
                    onDownloadAndInstall = onDownloadUpdate,
                    onDismiss = onDismissUpdate,
                    serverPluginVersion = state.serverPluginVersion,
                    isReadyToInstall = state.isUpdateReadyToInstall,
                )
            }
        } else if (
            state.needsServerPluginUpdate &&
            !state.serverPluginMismatchDismissed &&
            !state.serverPluginVersion.isNullOrBlank()
        ) {
            item(key = "server_plugin_update_banner") {
                ServerPluginUpdateBanner(
                    serverVersion = state.serverPluginVersion,
                    requiredVersion = dev.onair.data.UpdateChecker.MIN_REQUIRED_SERVER_PLUGIN_VERSION,
                    isTv = false,
                    onDismiss = onDismissServerPluginMismatch,
                )
            }
        }

        // Today | Tomorrow segmented bar
        item {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
                    .padding(4.dp),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                listOf("today" to "Today", "tomorrow" to "Tomorrow").forEach { (key, label) ->
                    val active = state.selectedDay == key
                    Box(
                        modifier = Modifier
                            .weight(1f)
                            .clip(RoundedCornerShape(7.dp))
                            .background(if (active) OnAirColors.SurfaceElevated else Color.Transparent)
                            .clickable { onSelectDay(key) }
                            .padding(vertical = 9.dp),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = label,
                            color = if (active) OnAirColors.Cream else OnAirColors.Muted,
                            fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                            fontSize = 13.sp,
                        )
                    }
                }
            }
        }

        if (!state.errorMessage.isNullOrBlank()) {
            item {
                Text(
                    text = state.errorMessage,
                    color = Color(0xFFFFB8AD),
                    fontSize = 12.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(OnAirColors.Terracotta.copy(alpha = 0.14f), RoundedCornerShape(8.dp))
                        .padding(10.dp),
                )
            }
        }

        if (featured != null) {
            item {
                PhoneFeaturedCard(
                    baseUrl = state.session.activeUrl,
                    item = featured,
                    onWatch = { onQuickPlay(featured) },
                    onDetails = { onOpenDetail(featured) },
                )
            }
        }

        if (items.isEmpty()) {
            item {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 48.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = if (state.selectedDay == "today") "Nothing planned today" else "Nothing planned tomorrow",
                        color = OnAirColors.Cream,
                        fontSize = 16.sp,
                        fontWeight = FontWeight.Medium,
                    )
                    Text(
                        text = "Plan an evening movie in the Movies tab, or schedule weekly shows in Jellyfin Web / Windows.",
                        color = OnAirColors.Muted,
                        fontSize = 13.sp,
                    )
                }
            }
        } else {
            item {
                Text(
                    text = if (state.selectedDay == "today") "Today's Lineup" else "Tomorrow's Lineup",
                    color = OnAirColors.Muted,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            item {
                LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    items(items, key = { "${it.kind}-${it.dayPart}-${it.itemId}" }) { item ->
                        PhonePosterCard(
                            baseUrl = state.session.activeUrl,
                            item = item,
                            isActiveWindow = state.selectedDay == "today" && !item.isCompleted && item.dayPart == plan?.activeDayPart,
                            onClick = { onOpenDetail(item) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun PhoneFeaturedCard(
    baseUrl: String,
    item: DayPlanItem,
    onWatch: () -> Unit,
    onDetails: () -> Unit,
) {
    val backdrop = JellyfinApiClient.backdropUrl(baseUrl, item.backdropItemId, item.backdropImageTag, 900)
        ?: JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 600, item.externalPosterUrl)

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(210.dp)
            .clip(RoundedCornerShape(14.dp))
            .background(OnAirColors.Surface)
            .border(1.dp, OnAirColors.Border, RoundedCornerShape(14.dp))
            .clickable(onClick = onDetails),
    ) {
        if (backdrop != null) {
            AsyncImage(
                model = backdrop,
                contentDescription = item.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize().alpha(0.45f),
            )
        }
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Brush.verticalGradient(listOf(Color(0x33141311), Color(0xEE141311))))
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                DayPartEmblem(kind = item.kind, dayPart = item.dayPart, isNow = true, size = 22.dp)
                val kicker = listOfNotNull(
                    if (item.kind == "movie") "Tonight's Movie" else dayPartDisplayName(item.dayPart),
                    item.episodeCode,
                    formatDurationMinutes(item.runtimeMinutes).takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                Text(kicker, color = OnAirColors.Amber, fontSize = 11.sp, fontWeight = FontWeight.SemiBold)
            }
            Text(
                text = item.title,
                color = OnAirColors.Cream,
                fontSize = 20.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (!item.subtitle.isNullOrBlank()) {
                Text(
                    text = item.subtitle,
                    color = OnAirColors.Cream.copy(alpha = 0.78f),
                    fontSize = 13.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            val resumeMs = item.playbackPositionTicks / 10_000L
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Button(
                    onClick = onWatch,
                    colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                    shape = RoundedCornerShape(8.dp),
                ) {
                    Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (resumeMs > 10_000L) "Resume ${formatClockMs(resumeMs)}" else "Watch Now",
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
                OutlinedButton(onClick = onDetails, shape = RoundedCornerShape(8.dp)) {
                    Text("Details", color = OnAirColors.Cream, fontSize = 13.sp)
                }
            }
        }
    }
}

@Composable
private fun PhonePosterCard(
    baseUrl: String,
    item: DayPlanItem,
    isActiveWindow: Boolean,
    onClick: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 360, item.externalPosterUrl)
    Column(
        modifier = Modifier
            .width(126.dp)
            .alpha(if (item.isCompleted) 0.56f else 1f)
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        val pct = item.playbackProgressPercent ?: 0
        val showProgress = !item.isCompleted && pct > 0
        var progressColor by remember(poster) {
            mutableStateOf(PosterColorExtractor.peek(poster) ?: OnAirColors.Terracotta)
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(8.dp))
                .background(OnAirColors.Surface)
                .border(
                    width = if (isActiveWindow) 1.5.dp else 1.dp,
                    color = when {
                        item.kind == "movie" -> OnAirColors.Amber.copy(alpha = 0.55f)
                        isActiveWindow -> OnAirColors.Cream.copy(alpha = 0.5f)
                        else -> OnAirColors.Border
                    },
                    shape = RoundedCornerShape(8.dp),
                ),
        ) {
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
                        .size(22.dp)
                        .background(OnAirColors.SageGreen, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Default.Check, contentDescription = "Watched", tint = Color.Black, modifier = Modifier.size(14.dp))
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
            if (item.kind == "movie") item.subtitle else null,
            formatDurationMinutes(item.runtimeMinutes).takeIf { it.isNotBlank() },
        ).joinToString(" · ")
        Text(text = sub, color = OnAirColors.Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}

@Composable
private fun PhoneItemDetailSheet(
    baseUrl: String,
    item: DayPlanItem,
    onPlay: (Long?) -> Unit,
    onToggleWatched: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 320, item.externalPosterUrl)
    val resumeTicks = if (item.isCompleted) 0L else item.playbackPositionTicks
    val resumeMs = resumeTicks / 10_000L

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            Box(
                modifier = Modifier
                    .width(92.dp)
                    .aspectRatio(2f / 3f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(OnAirColors.Obsidian)
            ) {
                if (poster != null) {
                    AsyncImage(model = poster, contentDescription = item.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                }
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                Text(item.title, color = OnAirColors.Cream, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                if (!item.subtitle.isNullOrBlank()) {
                    Text(item.subtitle, color = OnAirColors.Muted, fontSize = 13.sp)
                }
                val meta = listOfNotNull(
                    if (item.kind == "movie") "Evening Movie" else dayPartDisplayName(item.dayPart),
                    item.episodeCode,
                    formatDurationMinutes(item.runtimeMinutes).takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                Text(meta, color = OnAirColors.Amber, fontSize = 12.sp)
            }
        }
        if (!item.overview.isNullOrBlank()) {
            Text(item.overview, color = OnAirColors.Cream.copy(alpha = 0.78f), fontSize = 13.sp, lineHeight = 19.sp)
        }
        if (item.isAvailableInLibrary) {
            Button(
                onClick = { onPlay(resumeTicks) },
                colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                shape = RoundedCornerShape(9.dp),
                modifier = Modifier.fillMaxWidth().height(46.dp),
            ) {
                Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White)
                Spacer(Modifier.width(6.dp))
                Text(
                    if (resumeMs > 10_000L) "Resume at ${formatClockMs(resumeMs)}" else "Watch Now",
                    color = Color.White,
                    fontWeight = FontWeight.SemiBold,
                )
            }
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (resumeMs > 10_000L) {
                    OutlinedButton(onClick = { onPlay(0L) }, modifier = Modifier.weight(1f)) {
                        Text("Start Over", color = OnAirColors.Cream)
                    }
                }
                OutlinedButton(onClick = onToggleWatched, modifier = Modifier.weight(1f)) {
                    Text(if (item.isCompleted) "Mark Unwatched" else "Mark Watched", color = OnAirColors.Cream)
                }
            }
        } else {
            Text("Not in library yet · Airs ${item.airDateLabel ?: "soon"}", color = OnAirColors.Amber, fontSize = 13.sp)
        }
        Spacer(Modifier.height(12.dp))
    }
}

@Composable
private fun PhoneMoviesTab(
    state: OnAirUiState,
    onLoadBrowseMovies: (query: String, unwatchedOnly: Boolean, sortBy: String) -> Unit,
    onOpenMoviePlanner: (SelectedMovieSheetTarget) -> Unit,
    onQuickPlayMovie: (movieId: String, title: String) -> Unit,
) {
    var subTab by rememberSaveable {
        mutableStateOf(
            when {
                state.scheduledMovies.isNotEmpty() -> PhoneMovieSubTab.SCHEDULED
                state.watchlistMovies.isNotEmpty() -> PhoneMovieSubTab.WATCHLIST
                else -> PhoneMovieSubTab.BROWSE
            }
        )
    }
    var hasAutoPickedTab by rememberSaveable { mutableStateOf(state.moviesPlan != null) }
    var searchInput by rememberSaveable { mutableStateOf(state.movieQuery) }

    LaunchedEffect(state.moviesPlan) {
        if (state.moviesPlan != null && !hasAutoPickedTab) {
            hasAutoPickedTab = true
            subTab = when {
                state.scheduledMovies.isNotEmpty() -> PhoneMovieSubTab.SCHEDULED
                state.watchlistMovies.isNotEmpty() -> PhoneMovieSubTab.WATCHLIST
                else -> PhoneMovieSubTab.BROWSE
            }
        }
    }

    LaunchedEffect(subTab) {
        if (subTab == PhoneMovieSubTab.BROWSE && state.browseMovies.isEmpty() && !state.isLoadingBrowseMovies) {
            onLoadBrowseMovies(searchInput, state.movieUnwatchedOnly, state.movieSortBy)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Sub-filter Segmented Bar: Scheduled | Watchlist | Browse / Search
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            val tabs = listOf(
                PhoneMovieSubTab.SCHEDULED to "Scheduled (${state.scheduledMovies.size})",
                PhoneMovieSubTab.WATCHLIST to "Watchlist (${state.watchlistMovies.size})",
                PhoneMovieSubTab.BROWSE to "Browse",
            )
            tabs.forEach { (tab, label) ->
                val active = subTab == tab
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(7.dp))
                        .background(if (active) OnAirColors.SurfaceElevated else Color.Transparent)
                        .clickable { subTab = tab }
                        .padding(vertical = 9.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        text = label,
                        color = if (active) OnAirColors.Cream else OnAirColors.Muted,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                        fontSize = 12.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        when (subTab) {
            PhoneMovieSubTab.SCHEDULED -> {
                if (state.scheduledMovies.isEmpty()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text("No upcoming evening movies planned.", color = OnAirColors.Muted, fontSize = 14.sp)
                            OnAirFocusableButton(
                                label = "Browse Movies to Plan",
                                primary = true,
                                onClick = { subTab = PhoneMovieSubTab.BROWSE },
                            )
                        }
                    }
                } else {
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(state.scheduledMovies, key = { "${it.movieId}-${it.date}" }) { mv ->
                            PhoneMovieRowCard(
                                baseUrl = state.session.activeUrl,
                                movieId = mv.movieId,
                                imageTag = mv.imageTag,
                                title = mv.title,
                                accentLine = listOfNotNull(
                                    MovieDateHelpers.formatShortMovieDate(mv.date),
                                    mv.productionYear?.toString(),
                                    formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                ).joinToString(" · "),
                                onPlanClick = {
                                    onOpenMoviePlanner(
                                        SelectedMovieSheetTarget(
                                            movieId = mv.movieId,
                                            title = mv.title,
                                            productionYear = mv.productionYear,
                                            runtimeMinutes = mv.runtimeMinutes,
                                            imageTag = mv.imageTag,
                                            isPlayed = mv.isPlayed,
                                        )
                                    )
                                },
                                onPlayClick = { onQuickPlayMovie(mv.movieId, mv.title) },
                            )
                        }
                    }
                }
            }

            PhoneMovieSubTab.WATCHLIST -> {
                if (state.watchlistMovies.isEmpty()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp),
                        ) {
                            Text("Your movie watchlist is empty.", color = OnAirColors.Muted, fontSize = 14.sp)
                            OnAirFocusableButton(
                                label = "Browse Movie Library",
                                primary = true,
                                onClick = { subTab = PhoneMovieSubTab.BROWSE },
                            )
                        }
                    }
                } else {
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(state.watchlistMovies, key = { it.movieId }) { mv ->
                            val schedLabel = mv.scheduledDates.firstOrNull()?.let { "Planned ${MovieDateHelpers.formatShortMovieDate(it)}" }
                            PhoneMovieRowCard(
                                baseUrl = state.session.activeUrl,
                                movieId = mv.movieId,
                                imageTag = mv.imageTag,
                                title = mv.displayTitle,
                                accentLine = listOfNotNull(
                                    schedLabel,
                                    mv.productionYear?.toString(),
                                    formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                ).joinToString(" · "),
                                onPlanClick = {
                                    onOpenMoviePlanner(
                                        SelectedMovieSheetTarget(
                                            movieId = mv.movieId,
                                            title = mv.displayTitle,
                                            productionYear = mv.productionYear,
                                            runtimeMinutes = mv.runtimeMinutes,
                                            imageTag = mv.imageTag,
                                            isPlayed = mv.isPlayed,
                                        )
                                    )
                                },
                                onPlayClick = { onQuickPlayMovie(mv.movieId, mv.displayTitle) },
                            )
                        }
                    }
                }
            }

            PhoneMovieSubTab.BROWSE -> {
                // Search Bar + Unwatched Toggle + Sort Selector
                OutlinedTextField(
                    value = searchInput,
                    onValueChange = { searchInput = it },
                    placeholder = { Text("Search your movie library…", color = OnAirColors.Muted) },
                    singleLine = true,
                    leadingIcon = { Icon(Icons.Default.Search, contentDescription = null, tint = OnAirColors.Muted) },
                    trailingIcon = {
                        if (searchInput.isNotEmpty()) {
                            IconButton(
                                onClick = {
                                    searchInput = ""
                                    onLoadBrowseMovies("", state.movieUnwatchedOnly, state.movieSortBy)
                                }
                            ) {
                                Icon(Icons.Default.Close, contentDescription = "Clear", tint = OnAirColors.Muted)
                            }
                        }
                    },
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(
                        onSearch = {
                            onLoadBrowseMovies(searchInput, state.movieUnwatchedOnly, state.movieSortBy)
                        }
                    ),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = OnAirColors.Terracotta,
                        unfocusedBorderColor = OnAirColors.Border,
                        focusedTextColor = OnAirColors.Cream,
                        unfocusedTextColor = OnAirColors.Cream,
                        focusedContainerColor = OnAirColors.Surface,
                        unfocusedContainerColor = OnAirColors.Surface,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )

                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    item {
                        FilterChipPill(
                            label = if (state.movieUnwatchedOnly) "● Unwatched" else "Unwatched",
                            selected = state.movieUnwatchedOnly,
                            onClick = {
                                onLoadBrowseMovies(searchInput, !state.movieUnwatchedOnly, state.movieSortBy)
                            },
                        )
                    }
                    item {
                        FilterChipPill(
                            label = "Latest Added",
                            selected = state.movieSortBy == "dateAdded",
                            onClick = { onLoadBrowseMovies(searchInput, state.movieUnwatchedOnly, "dateAdded") },
                        )
                    }
                    item {
                        FilterChipPill(
                            label = "A–Z",
                            selected = state.movieSortBy == "name",
                            onClick = { onLoadBrowseMovies(searchInput, state.movieUnwatchedOnly, "name") },
                        )
                    }
                    item {
                        FilterChipPill(
                            label = "Year",
                            selected = state.movieSortBy == "year",
                            onClick = { onLoadBrowseMovies(searchInput, state.movieUnwatchedOnly, "year") },
                        )
                    }
                    item {
                        FilterChipPill(
                            label = "Search",
                            selected = false,
                            onClick = { onLoadBrowseMovies(searchInput, state.movieUnwatchedOnly, state.movieSortBy) },
                        )
                    }
                }

                val displayedBrowse = state.visibleBrowseMovies
                if (state.isLoadingBrowseMovies) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = OnAirColors.Terracotta)
                    }
                } else if (displayedBrowse.isEmpty()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("No matching unwatched movies found.", color = OnAirColors.Muted, fontSize = 14.sp)
                    }
                } else {
                    LazyColumn(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        items(displayedBrowse, key = { it.movieId }) { mv ->
                            val badges = buildList {
                                mv.scheduledDates.firstOrNull()?.let { add("Planned ${MovieDateHelpers.formatShortMovieDate(it)}") }
                                if (mv.inWatchlist) add("Watchlist")
                                mv.productionYear?.let { add(it.toString()) }
                                formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() }?.let { add(it) }
                            }.joinToString(" · ")

                            PhoneMovieRowCard(
                                baseUrl = state.session.activeUrl,
                                movieId = mv.movieId,
                                imageTag = mv.imageTag,
                                title = mv.displayTitle,
                                accentLine = badges,
                                onPlanClick = {
                                    onOpenMoviePlanner(
                                        SelectedMovieSheetTarget(
                                            movieId = mv.movieId,
                                            title = mv.displayTitle,
                                            productionYear = mv.productionYear,
                                            runtimeMinutes = mv.runtimeMinutes,
                                            imageTag = mv.imageTag,
                                            isPlayed = mv.isPlayed,
                                        )
                                    )
                                },
                                onPlayClick = { onQuickPlayMovie(mv.movieId, mv.displayTitle) },
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FilterChipPill(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(999.dp))
            .background(if (selected) OnAirColors.Terracotta.copy(alpha = 0.22f) else OnAirColors.Surface)
            .border(1.dp, if (selected) OnAirColors.Terracotta else OnAirColors.Border, RoundedCornerShape(999.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
    ) {
        Text(
            text = label,
            color = if (selected) OnAirColors.Cream else OnAirColors.Muted,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
        )
    }
}

@Composable
private fun PhoneMovieRowCard(
    baseUrl: String,
    movieId: String,
    imageTag: String?,
    title: String,
    accentLine: String,
    onPlanClick: () -> Unit,
    onPlayClick: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, movieId, imageTag, 220)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
            .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
            .clickable(onClick = onPlanClick)
            .padding(10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            modifier = Modifier
                .width(48.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(6.dp))
                .background(OnAirColors.Obsidian)
        ) {
            if (poster != null) {
                AsyncImage(model = poster, contentDescription = title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = title,
                color = OnAirColors.Cream,
                fontWeight = FontWeight.SemiBold,
                fontSize = 14.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (accentLine.isNotBlank()) {
                Text(
                    text = accentLine,
                    color = OnAirColors.Amber,
                    fontSize = 12.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        IconButton(onClick = onPlanClick) {
            Icon(Icons.Default.CalendarMonth, contentDescription = "Plan movie", tint = OnAirColors.Amber)
        }
        IconButton(onClick = onPlayClick) {
            Icon(Icons.Default.PlayArrow, contentDescription = "Watch now", tint = OnAirColors.Cream)
        }
    }
}

@Composable
private fun PhoneWeekShowSheet(
    baseUrl: String,
    entry: WeekGridEntryItem,
    onWatchNext: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, entry.seriesId, entry.imageTag, 280, entry.externalPosterUrl)
    val weekdayName = when (entry.weekday) {
        1 -> "Monday"
        2 -> "Tuesday"
        3 -> "Wednesday"
        4 -> "Thursday"
        5 -> "Friday"
        6 -> "Saturday"
        else -> "Sunday"
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .width(72.dp)
                    .aspectRatio(2f / 3f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(OnAirColors.Obsidian)
            ) {
                if (poster != null) {
                    AsyncImage(model = poster, contentDescription = entry.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                }
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(entry.title, color = OnAirColors.Cream, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                val meta = listOfNotNull(
                    "$weekdayName · ${dayPartDisplayName(entry.dayPart)}",
                    entry.episodeCode?.takeIf { it.isNotBlank() },
                    formatDurationMinutes(entry.effectiveRuntimeMinutes).takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                Text(meta, color = OnAirColors.Amber, fontSize = 12.sp)
                if (entry.mode.equals("airing", ignoreCase = true)) {
                    val statusText = if (entry.isHiatus) {
                        if (!entry.nextAirDate.isNullOrBlank()) "On hiatus · Returns ${entry.nextAirDate}" else "Currently on hiatus"
                    } else {
                        if (!entry.airDate.isNullOrBlank()) "Airing weekly · ${entry.airDate}" else "Airing weekly"
                    }
                    Text(
                        text = statusText,
                        color = if (entry.isHiatus) OnAirColors.Amber else OnAirColors.SageGreen,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }
        }
        Button(
            onClick = onWatchNext,
            colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
            shape = RoundedCornerShape(9.dp),
            modifier = Modifier.fillMaxWidth().height(46.dp),
        ) {
            Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White)
            Spacer(Modifier.width(6.dp))
            Text(
                text = if (!entry.episodeCode.isNullOrBlank()) "Watch ${entry.episodeCode}" else "Watch Next Episode",
                color = Color.White,
                fontWeight = FontWeight.SemiBold,
            )
        }
        Spacer(Modifier.height(6.dp))
    }
}

@Composable
private fun PhoneProfileSwitcherSheet(
    state: OnAirUiState,
    onSwitchUser: (profileKey: String) -> Unit,
    onAddUser: () -> Unit,
    onSignOut: () -> Unit,
) {
    val saved = state.session.savedUsers
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text(
            text = "Switch Profile",
            color = OnAirColors.Cream,
            fontSize = 18.sp,
            fontWeight = FontWeight.Bold,
        )
        Text(
            text = "Tap any saved Jellyfin user to switch instantly.",
            color = OnAirColors.Muted,
            fontSize = 12.sp,
        )

        if (saved.isEmpty()) {
            val activeAvatar = JellyfinApiClient.userAvatarUrl(
                baseUrl = state.session.activeUrl,
                userId = state.session.userId,
                imageTag = state.session.primaryImageTag,
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(10.dp))
                    .background(OnAirColors.Terracotta.copy(alpha = 0.14f))
                    .border(1.dp, OnAirColors.Terracotta.copy(alpha = 0.7f), RoundedCornerShape(10.dp))
                    .padding(12.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                UserAvatarCircle(avatarUrl = activeAvatar, displayName = state.session.username.ifBlank { "User" }, size = 40.dp)
                Column(modifier = Modifier.weight(1f)) {
                    Text(state.session.username.ifBlank { "Jellyfin User" }, color = OnAirColors.Cream, fontWeight = FontWeight.SemiBold)
                    Text(state.session.serverName.ifBlank { "Jellyfin" }, color = OnAirColors.Muted, fontSize = 12.sp)
                }
                Text("Active", color = OnAirColors.SageGreen, fontSize = 11.sp, fontWeight = FontWeight.Bold)
            }
        } else {
            saved.forEach { prof ->
                val isCurrent = prof.resolvedId().equals(state.session.activeUserKey, ignoreCase = true)
                val avatarUrl = JellyfinApiClient.userAvatarUrl(
                    baseUrl = prof.primaryUrlForDisplay(),
                    userId = prof.userId,
                    imageTag = prof.primaryImageTag,
                )
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isCurrent) OnAirColors.Terracotta.copy(alpha = 0.14f) else OnAirColors.Obsidian.copy(alpha = 0.7f))
                        .border(
                            1.dp,
                            if (isCurrent) OnAirColors.Terracotta.copy(alpha = 0.75f) else OnAirColors.Border,
                            RoundedCornerShape(10.dp),
                        )
                        .clickable { onSwitchUser(prof.resolvedId()) }
                        .padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    UserAvatarCircle(
                        avatarUrl = avatarUrl,
                        displayName = prof.username.ifBlank { "User" },
                        size = 40.dp,
                        borderColor = if (isCurrent) OnAirColors.Terracotta else OnAirColors.Border,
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
                        modifier = Modifier
                            .background(
                                (if (isCurrent) OnAirColors.SageGreen else OnAirColors.Amber).copy(alpha = 0.16f),
                                RoundedCornerShape(999.dp),
                            )
                            .padding(horizontal = 9.dp, vertical = 3.dp),
                    )
                }
            }
        }

        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Button(
                onClick = onAddUser,
                colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                shape = RoundedCornerShape(9.dp),
                modifier = Modifier.weight(1.2f),
            ) {
                Icon(Icons.Default.PersonAdd, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("+ Add User", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
            }
            OutlinedButton(
                onClick = onSignOut,
                modifier = Modifier.weight(1f),
            ) {
                Icon(Icons.Default.Logout, contentDescription = null, tint = OnAirColors.Cream, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("Sign Out", color = OnAirColors.Cream, fontSize = 13.sp)
            }
        }

        Spacer(Modifier.height(8.dp))
    }
}

@Composable
private fun PhoneMovieScheduleSheet(
    baseUrl: String,
    movie: SelectedMovieSheetTarget,
    moviesPlan: dev.onair.data.MoviesPlanResponse?,
    scheduledDates: List<String>,
    inWatchlist: Boolean,
    isSaving: Boolean,
    onWatchNow: () -> Unit,
    onScheduleDate: (String) -> Unit,
    onUnscheduleDate: (String) -> Unit,
    onToggleWatchlist: () -> Unit,
    onToggleWatched: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, movie.movieId, movie.imageTag, 280)
    val today = remember { MovieDateHelpers.todayIso() }
    val tomorrow = remember { MovieDateHelpers.tomorrowIso() }
    val nextFri = remember { MovieDateHelpers.nextWeekdayIso(DayOfWeek.FRIDAY) }
    val nextSat = remember { MovieDateHelpers.nextWeekdayIso(DayOfWeek.SATURDAY) }
    val sevenDays = remember { MovieDateHelpers.nextSevenDays() }

    val movieByDate = remember(moviesPlan) {
        moviesPlan?.allScheduledMovies
            ?.filter { !it.isPlayed }
            ?.associateBy { it.date }
            ?: emptyMap()
    }
    val tvLoadByWeekday = remember(moviesPlan) {
        moviesPlan?.weekdayTvEveningLoads?.associateBy { it.weekday } ?: emptyMap()
    }

    fun dayPlanningContext(isoDate: String): Pair<String, Color> {
        val existingMovie = movieByDate[isoDate]
        if (existingMovie != null && existingMovie.movieId != movie.movieId) {
            return "Movie: ${existingMovie.title}" to OnAirColors.Amber
        }
        val isoWeekday = runCatching { java.time.LocalDate.parse(isoDate).dayOfWeek.value }.getOrNull()
        val tvLoad = isoWeekday?.let { tvLoadByWeekday[it] }
        val tvCount = (tvLoad?.libraryShowCount ?: 0) + (tvLoad?.airingShowCount ?: 0)
        if (tvCount > 0) {
            val dur = formatDurationMinutes(tvLoad?.totalRuntimeMinutes ?: 0)
            val label = if (dur.isNotBlank()) "$tvCount TV · $dur" else "$tvCount TV"
            return label to OnAirColors.Muted
        }
        return "Free" to OnAirColors.SageGreen
    }

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .navigationBarsPadding()
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(
                modifier = Modifier
                    .width(70.dp)
                    .aspectRatio(2f / 3f)
                    .clip(RoundedCornerShape(8.dp))
                    .background(OnAirColors.Obsidian)
            ) {
                if (poster != null) {
                    AsyncImage(model = poster, contentDescription = movie.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                }
            }
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(movie.title, color = OnAirColors.Cream, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                val meta = listOfNotNull(
                    movie.productionYear?.toString(),
                    formatDurationMinutes(movie.runtimeMinutes).takeIf { it.isNotBlank() },
                ).joinToString(" · ")
                if (meta.isNotBlank()) {
                    Text(meta, color = OnAirColors.Muted, fontSize = 13.sp)
                }
                if (scheduledDates.isNotEmpty()) {
                    Text(
                        text = "Planned: " + scheduledDates.joinToString(", ") { MovieDateHelpers.formatShortMovieDate(it) },
                        color = OnAirColors.Amber,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
        }

        // 1-Tap Quick Schedule Cards with live Free / TV Load / Existing Movie context
        Text(
            text = if (isSaving) "SAVING SCHEDULE…" else "PLAN MOVIE",
            color = if (isSaving) OnAirColors.Amber else OnAirColors.Muted,
            fontSize = 11.sp,
            fontWeight = FontWeight.Bold,
            letterSpacing = 0.8.sp,
        )
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("Tonight" to today, "Tomorrow" to tomorrow).forEach { (titleLabel, isoDate) ->
                val isSelected = isoDate in scheduledDates
                val (hint, hintColor) = dayPlanningContext(isoDate)
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isSelected) OnAirColors.Terracotta.copy(alpha = 0.2f) else OnAirColors.SurfaceElevated)
                        .border(
                            1.dp,
                            if (isSelected) OnAirColors.Terracotta else OnAirColors.Border,
                            RoundedCornerShape(10.dp),
                        )
                        .clickable(enabled = !isSaving) {
                            if (isSelected) onUnscheduleDate(isoDate) else onScheduleDate(isoDate)
                        }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = if (isSelected) "✓ $titleLabel" else titleLabel,
                        color = OnAirColors.Cream,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = hint,
                        color = hintColor,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            listOf("Next Friday" to nextFri, "Next Saturday" to nextSat).forEach { (titleLabel, isoDate) ->
                val isSelected = isoDate in scheduledDates
                val (hint, hintColor) = dayPlanningContext(isoDate)
                Column(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isSelected) OnAirColors.Terracotta.copy(alpha = 0.2f) else OnAirColors.SurfaceElevated)
                        .border(
                            1.dp,
                            if (isSelected) OnAirColors.Terracotta else OnAirColors.Border,
                            RoundedCornerShape(10.dp),
                        )
                        .clickable(enabled = !isSaving) {
                            if (isSelected) onUnscheduleDate(isoDate) else onScheduleDate(isoDate)
                        }
                        .padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = if (isSelected) "✓ $titleLabel" else titleLabel,
                        color = OnAirColors.Cream,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(
                        text = hint,
                        color = hintColor,
                        fontSize = 11.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        // +7d Date Cards with Free / TV / Movie planning hints
        Text("NEXT 7 DAYS", color = OnAirColors.Muted, fontSize = 11.sp, fontWeight = FontWeight.Bold, letterSpacing = 0.8.sp)
        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            items(sevenDays) { (label, isoDate) ->
                val isPlanned = isoDate in scheduledDates
                val (hint, hintColor) = dayPlanningContext(isoDate)
                Column(
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (isPlanned) OnAirColors.Terracotta.copy(alpha = 0.22f) else OnAirColors.SurfaceElevated)
                        .border(
                            1.dp,
                            if (isPlanned) OnAirColors.Terracotta else OnAirColors.Border,
                            RoundedCornerShape(10.dp),
                        )
                        .clickable(enabled = !isSaving) {
                            if (isPlanned) onUnscheduleDate(isoDate) else onScheduleDate(isoDate)
                        }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Text(
                        text = if (isPlanned) "✓ $label" else label,
                        color = OnAirColors.Cream,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                        maxLines = 1,
                    )
                    Text(
                        text = hint,
                        color = hintColor,
                        fontSize = 10.sp,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }

        // Unschedule pills for any currently planned dates
        if (scheduledDates.isNotEmpty()) {
            LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(scheduledDates) { isoDate ->
                    OutlinedButton(enabled = !isSaving, onClick = { onUnscheduleDate(isoDate) }) {
                        Text(
                            "Unschedule ${MovieDateHelpers.formatShortMovieDate(isoDate)}",
                            color = Color(0xFFFFB8AD),
                            fontSize = 12.sp,
                        )
                    }
                }
            }
        }

        // Watchlist Toggle + Watch Now
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            OutlinedButton(
                onClick = onToggleWatchlist,
                modifier = Modifier.weight(1f),
            ) {
                Icon(
                    imageVector = if (inWatchlist) Icons.Default.Bookmark else Icons.Default.BookmarkBorder,
                    contentDescription = null,
                    tint = if (inWatchlist) OnAirColors.Amber else OnAirColors.Cream,
                    modifier = Modifier.size(18.dp),
                )
                Spacer(Modifier.width(6.dp))
                Text(
                    if (inWatchlist) "In Watchlist" else "Watchlist",
                    color = OnAirColors.Cream,
                    fontSize = 13.sp,
                )
            }
            Button(
                onClick = onWatchNow,
                colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                shape = RoundedCornerShape(9.dp),
                modifier = Modifier.weight(1f),
            ) {
                Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(4.dp))
                Text("Watch Now", color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 13.sp)
            }
        }

        // Mark Watched / Unwatched action
        OutlinedButton(
            onClick = onToggleWatched,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Icon(
                imageVector = if (movie.isPlayed) Icons.Default.CheckCircle else Icons.Default.RadioButtonUnchecked,
                contentDescription = null,
                tint = if (movie.isPlayed) OnAirColors.SageGreen else OnAirColors.Cream,
                modifier = Modifier.size(18.dp),
            )
            Spacer(Modifier.width(6.dp))
            Text(
                text = if (movie.isPlayed) "Watched · Mark Unwatched" else "Mark Watched",
                color = OnAirColors.Cream,
                fontSize = 13.sp,
            )
        }

        // Extra bottom clearance so Mark Watched never collides with Android's gesture navigation bar
        Spacer(Modifier.height(28.dp))
    }
}

@Composable
private fun PhoneWaitingTab(
    baseUrl: String,
    shows: List<WaitingShowItem>,
    onRestoreShow: (WaitingShowItem) -> Unit,
) {
    if (shows.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("No shows waiting for a new season.", color = OnAirColors.Muted, fontSize = 14.sp)
        }
        return
    }
    LazyColumn(
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        items(shows, key = { it.seriesId }) { show ->
            val poster = JellyfinApiClient.posterUrl(baseUrl, show.seriesId, show.imageTag, 220, show.externalPosterUrl)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
                    .border(
                        width = 1.dp,
                        color = if (show.hasNewSeasonAvailable) OnAirColors.Emerald.copy(alpha = 0.65f) else OnAirColors.Border,
                        shape = RoundedCornerShape(10.dp),
                    )
                    .padding(10.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Box(
                    modifier = Modifier
                        .width(48.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(6.dp))
                        .background(OnAirColors.Obsidian)
                ) {
                    if (poster != null) {
                        AsyncImage(model = poster, contentDescription = show.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Text(show.title, color = OnAirColors.Cream, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    val note = when {
                        show.hasNewSeasonAvailable -> "New season available! ${show.displayEpisodeCode.orEmpty()}".trim()
                        !show.nextAirDate.isNullOrBlank() -> "Returns ${show.nextAirDate}"
                        else -> show.displayStatusText ?: "Waiting for next season"
                    }
                    Text(
                        text = note,
                        color = if (show.hasNewSeasonAvailable) OnAirColors.Emerald else OnAirColors.Muted,
                        fontSize = 12.sp,
                    )
                }
                if (show.hasNewSeasonAvailable) {
                    OnAirFocusableButton(
                        label = "Restore",
                        primary = true,
                        accentColor = OnAirColors.SageGreen,
                        onClick = { onRestoreShow(show) },
                    )
                }
            }
        }
    }
}
