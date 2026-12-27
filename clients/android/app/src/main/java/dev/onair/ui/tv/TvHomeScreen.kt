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
import androidx.compose.material.icons.filled.Check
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
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.ui.AppNavTab
import dev.onair.ui.AppUpdateBanner
import dev.onair.ui.NewSeasonAlertBanner
import dev.onair.ui.OnAirFocusableButton
import dev.onair.ui.OnAirFocusableTextField
import dev.onair.ui.OnAirUiState
import dev.onair.ui.SettingsScreen
import dev.onair.ui.theme.ConnectionPill
import dev.onair.ui.theme.DayPartEmblem
import dev.onair.ui.theme.MovieDateHelpers
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.dayPartDisplayName
import dev.onair.ui.theme.formatClockMs
import dev.onair.ui.theme.formatDurationMinutes
import java.time.DayOfWeek

private data class TvMovieOverlayTarget(
    val movieId: String,
    val title: String,
    val productionYear: Int?,
    val runtimeMinutes: Int,
    val imageTag: String?,
)

@Composable
fun TvHomeScreen(
    state: OnAirUiState,
    onSelectDay: (String) -> Unit,
    onSelectTab: (AppNavTab) -> Unit,
    onRefresh: () -> Unit,
    onPlayItem: (itemId: String, startTicks: Long?, title: String) -> Unit,
    onToggleWatched: (DayPlanItem) -> Unit,
    onRestoreWaitingShow: (WaitingShowItem) -> Unit,
    onDismissReadyWaiting: () -> Unit,
    onLoadBrowseMovies: (query: String, unwatchedOnly: Boolean, sortBy: String) -> Unit,
    onScheduleMovie: (movieId: String, isoDate: String) -> Unit,
    onUnscheduleMovie: (movieId: String, isoDate: String) -> Unit,
    onToggleMovieWatchlist: (movieId: String, currentlyInWatchlist: Boolean) -> Unit,
    onUpdatePlayback: (PlaybackMode, String, String) -> Unit,
    onSwitchServerProfile: (ServerProfileSlot) -> Unit,
    onUpdateServerUrls: (String, String) -> Unit,
    onSignOut: () -> Unit,
    onCheckUpdates: () -> Unit,
    onDownloadUpdate: () -> Unit,
    onDismissUpdate: () -> Unit,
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
                            colors = listOf(Color(0xAA141311), Color(0xCC141311), OnAirColors.Obsidian),
                        )
                    )
            )
        }

        Column(modifier = Modifier.fillMaxSize()) {
            // Top TV Navigation Bar
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 48.dp, vertical = 20.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    OnAirBrandTitle(fontSize = 26.sp, dotSize = 11.dp)
                    ConnectionPill(
                        kind = state.session.connectionKind,
                        profileSlot = state.session.activeProfileSlot,
                    )
                }

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    TvNavChip(
                        label = "Today",
                        selected = state.activeTab == AppNavTab.ON_AIR && state.selectedDay == "today",
                        onClick = {
                            onSelectTab(AppNavTab.ON_AIR)
                            onSelectDay("today")
                        },
                    )
                    TvNavChip(
                        label = "Tomorrow",
                        selected = state.activeTab == AppNavTab.ON_AIR && state.selectedDay == "tomorrow",
                        onClick = {
                            onSelectTab(AppNavTab.ON_AIR)
                            onSelectDay("tomorrow")
                        },
                    )
                    TvNavChip(
                        label = "Movies",
                        selected = state.activeTab == AppNavTab.MOVIES,
                        onClick = { onSelectTab(AppNavTab.MOVIES) },
                    )
                    TvNavChip(
                        label = if (state.visibleReadyWaitingShows.isNotEmpty() || (plan?.waitingNewSeasonCount ?: 0) > 0) "Waiting •" else "Waiting",
                        selected = state.activeTab == AppNavTab.WAITING,
                        onClick = { onSelectTab(AppNavTab.WAITING) },
                    )
                    TvNavChip(
                        label = if (state.availableUpdate != null) "Settings •" else "Settings",
                        selected = state.activeTab == AppNavTab.SETTINGS,
                        onClick = { onSelectTab(AppNavTab.SETTINGS) },
                    )
                    TvNavChip(
                        label = "Refresh",
                        selected = false,
                        onClick = onRefresh,
                    )
                }
            }

            when (state.activeTab) {
                AppNavTab.ON_AIR -> {
                    // Prominent Emerald "New Season Available!" Banner on TV Home
                    if (state.visibleReadyWaitingShows.isNotEmpty()) {
                        NewSeasonAlertBanner(
                            baseUrl = state.session.activeUrl,
                            readyShows = state.visibleReadyWaitingShows,
                            isTv = true,
                            onRestoreShow = onRestoreWaitingShow,
                            onDismiss = onDismissReadyWaiting,
                            modifier = Modifier.padding(horizontal = 48.dp, vertical = 4.dp),
                        )
                    }

                    // In-App Update Banner on TV Home
                    if (state.availableUpdate != null && !state.updateBannerDismissed) {
                        AppUpdateBanner(
                            update = state.availableUpdate,
                            downloadProgress = state.updateDownloadProgress,
                            isTv = true,
                            onDownloadAndInstall = onDownloadUpdate,
                            onDismiss = onDismissUpdate,
                            modifier = Modifier.padding(horizontal = 48.dp, vertical = 4.dp),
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
                                verticalArrangement = Arrangement.spacedBy(10.dp),
                            ) {
                                Text(
                                    text = if (state.selectedDay == "today") "Nothing planned today" else "Nothing planned tomorrow",
                                    color = OnAirColors.Cream,
                                    fontSize = 24.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    text = "Plan a movie tonight from the Movies tab, or schedule shows on your computer.",
                                    color = OnAirColors.Muted,
                                    fontSize = 15.sp,
                                )
                                OnAirFocusableButton(
                                    label = "Open Movies Planner",
                                    primary = true,
                                    isTv = true,
                                    onClick = { onSelectTab(AppNavTab.MOVIES) },
                                )
                            }
                        }
                    } else {
                        // Upper Hero Stage for Focused Item
                        val active = focusedItem ?: dayItems.first()
                        val resumeTicks = if (active.isCompleted) 0L else active.playbackPositionTicks
                        val resumeMs = resumeTicks / 10_000L
                        val clientName = ExternalPlayerLauncher.descriptorById(state.session.preferredClientId)?.displayName
                        val playerVerb = when (state.session.playbackMode) {
                            PlaybackMode.WHOLPHIN -> if (resumeMs > 10_000L) "Resume in Wholphin (${formatClockMs(resumeMs)})" else "Watch in Wholphin"
                            PlaybackMode.JELLYFIN_CLIENT -> {
                                val target = clientName ?: "Client"
                                if (resumeMs > 10_000L) "Resume in $target (${formatClockMs(resumeMs)})" else "Watch in $target"
                            }
                            PlaybackMode.EXTERNAL -> if (resumeMs > 10_000L) "Resume (${formatClockMs(resumeMs)})" else "Watch in External Player"
                            PlaybackMode.INTEGRATED -> if (resumeMs > 10_000L) "Resume (${formatClockMs(resumeMs)})" else "Watch Now"
                        }

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f)
                                .padding(horizontal = 48.dp, vertical = 6.dp),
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
                                    size = 26.dp,
                                )
                                val kicker = listOfNotNull(
                                    if (active.kind == "movie") "Evening Movie" else dayPartDisplayName(active.dayPart),
                                    active.episodeCode,
                                    formatDurationMinutes(active.runtimeMinutes).takeIf { it.isNotBlank() },
                                    if (active.isCompleted) "Watched" else null,
                                ).joinToString(" · ")
                                Text(kicker, color = OnAirColors.Amber, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                            }
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = active.title,
                                color = OnAirColors.Cream,
                                fontSize = 34.sp,
                                fontWeight = FontWeight.Bold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            if (!active.subtitle.isNullOrBlank()) {
                                Text(
                                    text = active.subtitle,
                                    color = OnAirColors.Cream.copy(alpha = 0.8f),
                                    fontSize = 16.sp,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                            if (!active.overview.isNullOrBlank()) {
                                Spacer(Modifier.height(6.dp))
                                Text(
                                    text = active.overview,
                                    color = OnAirColors.Muted,
                                    fontSize = 14.sp,
                                    maxLines = 2,
                                    overflow = TextOverflow.Ellipsis,
                                    modifier = Modifier.fillMaxWidth(0.68f),
                                )
                            }
                            Spacer(Modifier.height(14.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                if (active.isAvailableInLibrary) {
                                    OnAirFocusableButton(
                                        label = playerVerb,
                                        primary = true,
                                        isTv = true,
                                        onClick = { onPlayItem(active.itemId, resumeTicks, active.title) },
                                    )
                                    if (resumeMs > 10_000L) {
                                        OnAirFocusableButton(
                                            label = "Start Over",
                                            isTv = true,
                                            onClick = { onPlayItem(active.itemId, 0L, active.title) },
                                        )
                                    }
                                    OnAirFocusableButton(
                                        label = if (active.isCompleted) "Mark Unwatched" else "Mark Watched",
                                        isTv = true,
                                        onClick = { onToggleWatched(active) },
                                    )
                                } else {
                                    Text(
                                        "Not in library yet · Airs ${active.airDateLabel ?: "soon"}",
                                        color = OnAirColors.Amber,
                                        fontSize = 14.sp,
                                    )
                                }
                            }
                            Spacer(Modifier.height(18.dp))
                        }

                        // Lower Poster Row (D-pad scrollable)
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 12.dp),
                            horizontalArrangement = Arrangement.spacedBy(18.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            items(dayItems, key = { "${it.kind}-${it.dayPart}-${it.itemId}" }) { item ->
                                TvPosterCard(
                                    baseUrl = state.session.activeUrl,
                                    item = item,
                                    isActiveWindow = state.selectedDay == "today" && !item.isCompleted && item.dayPart == plan?.activeDayPart,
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
                        Spacer(Modifier.height(14.dp))
                    }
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
                            .padding(horizontal = 48.dp, vertical = 16.dp),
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
                                        posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, show.seriesId, show.imageTag, 320),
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
                        onSwitchServerProfile = onSwitchServerProfile,
                        onUpdateServerUrls = onUpdateServerUrls,
                        onSignOut = onSignOut,
                        onCheckUpdates = onCheckUpdates,
                        onDownloadUpdate = onDownloadUpdate,
                    )
                }
            }
        }

        // TV Remote Movie Action Overlay (Press OK on any movie to plan Tonight/Tomorrow/Fri/Sat/Watchlist/Watch!)
        val overlayTarget = movieOverlayTarget
        if (overlayTarget != null) {
            val scheduledDates = state.scheduledMovies
                .filter { it.movieId == overlayTarget.movieId }
                .map { it.date }
                .distinct()
                .sorted()
            val inWatchlist = state.watchlistMovies.any { it.movieId == overlayTarget.movieId }

            TvMovieActionOverlay(
                baseUrl = state.session.activeUrl,
                movie = overlayTarget,
                scheduledDates = scheduledDates,
                inWatchlist = inWatchlist,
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
                onWatchNow = {
                    movieOverlayTarget = null
                    onPlayItem(overlayTarget.movieId, null, overlayTarget.title)
                },
                onDismiss = { movieOverlayTarget = null },
            )
        }
    }
}

@Composable
private fun TvMoviesPlannerTab(
    state: OnAirUiState,
    onLoadBrowseMovies: (query: String, unwatchedOnly: Boolean, sortBy: String) -> Unit,
    onSelectMovie: (TvMovieOverlayTarget) -> Unit,
) {
    var searchText by rememberSaveable { mutableStateOf(state.movieQuery) }

    LaunchedEffect(Unit) {
        if (state.browseMovies.isEmpty() && !state.isLoadingBrowseMovies) {
            onLoadBrowseMovies(searchText, true, "dateAdded")
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 48.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(22.dp),
    ) {
        // Quick TV Search Bar
        item(key = "tv_movie_search") {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                OnAirFocusableTextField(
                    value = searchText,
                    onValueChange = { searchText = it },
                    label = "Quick Movie Search",
                    placeholder = "Type a movie title…",
                    isTv = true,
                    modifier = Modifier.weight(1f),
                )
                OnAirFocusableButton(
                    label = "Search",
                    primary = true,
                    isTv = true,
                    onClick = { onLoadBrowseMovies(searchText, state.movieUnwatchedOnly, "dateAdded") },
                )
                if (searchText.isNotBlank() || state.movieQuery.isNotBlank()) {
                    OnAirFocusableButton(
                        label = "Clear",
                        isTv = true,
                        onClick = {
                            searchText = ""
                            onLoadBrowseMovies("", true, "dateAdded")
                        },
                    )
                }
            }
        }

        // Search Results Row (when a query is active)
        if (state.movieQuery.isNotBlank()) {
            item(key = "tv_search_results") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Search Results for \"${state.movieQuery}\" (${state.browseMovies.size})",
                        color = OnAirColors.Cream,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    if (state.isLoadingBrowseMovies) {
                        CircularProgressIndicator(color = OnAirColors.Terracotta)
                    } else if (state.browseMovies.isEmpty()) {
                        Text("No movies matched your search.", color = OnAirColors.Muted, fontSize = 14.sp)
                    } else {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                            items(state.browseMovies, key = { "search-${it.movieId}" }) { mv ->
                                TvSimpleCard(
                                    posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                    title = mv.displayTitle,
                                    subtitle = listOfNotNull(
                                        mv.scheduledDates.firstOrNull()?.let { MovieDateHelpers.formatShortMovieDate(it) },
                                        mv.productionYear?.toString(),
                                        formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                    ).joinToString(" · "),
                                    accentBorder = if (mv.scheduledDates.isNotEmpty()) OnAirColors.Amber else OnAirColors.Border,
                                    onClick = {
                                        onSelectMovie(
                                            TvMovieOverlayTarget(
                                                movieId = mv.movieId,
                                                title = mv.displayTitle,
                                                productionYear = mv.productionYear,
                                                runtimeMinutes = mv.runtimeMinutes,
                                                imageTag = mv.imageTag,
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

        // Row 1: Scheduled Movies
        item(key = "tv_scheduled_movies") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Scheduled Movies (${state.scheduledMovies.size}) · Press OK to reschedule or watch",
                    color = OnAirColors.Cream,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (state.scheduledMovies.isEmpty()) {
                    Text(
                        text = "No movies scheduled yet — press OK on any movie below to plan Tonight, Tomorrow, or the weekend.",
                        color = OnAirColors.Muted,
                        fontSize = 14.sp,
                    )
                } else {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                        items(state.scheduledMovies, key = { "sched-${it.movieId}-${it.date}" }) { mv ->
                            TvSimpleCard(
                                posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                title = mv.title,
                                subtitle = listOfNotNull(
                                    MovieDateHelpers.formatShortMovieDate(mv.date),
                                    formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                ).joinToString(" · "),
                                accentBorder = OnAirColors.Amber.copy(alpha = 0.7f),
                                onClick = {
                                    onSelectMovie(
                                        TvMovieOverlayTarget(
                                            movieId = mv.movieId,
                                            title = mv.title,
                                            productionYear = mv.productionYear,
                                            runtimeMinutes = mv.runtimeMinutes,
                                            imageTag = mv.imageTag,
                                        )
                                    )
                                },
                            )
                        }
                    }
                }
            }
        }

        // Row 2: Watchlist
        item(key = "tv_watchlist_movies") {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Watchlist (${state.watchlistMovies.size})",
                    color = OnAirColors.Cream,
                    fontSize = 18.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                if (state.watchlistMovies.isEmpty()) {
                    Text(
                        text = "Press OK on any movie below and choose Add to Watchlist.",
                        color = OnAirColors.Muted,
                        fontSize = 14.sp,
                    )
                } else {
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                        items(state.watchlistMovies, key = { "wl-${it.movieId}" }) { mv ->
                            TvSimpleCard(
                                posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                title = mv.displayTitle,
                                subtitle = listOfNotNull(
                                    mv.scheduledDates.firstOrNull()?.let { MovieDateHelpers.formatShortMovieDate(it) },
                                    mv.productionYear?.toString(),
                                    formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() },
                                ).joinToString(" · "),
                                accentBorder = OnAirColors.Terracotta.copy(alpha = 0.55f),
                                onClick = {
                                    onSelectMovie(
                                        TvMovieOverlayTarget(
                                            movieId = mv.movieId,
                                            title = mv.displayTitle,
                                            productionYear = mv.productionYear,
                                            runtimeMinutes = mv.runtimeMinutes,
                                            imageTag = mv.imageTag,
                                        )
                                    )
                                },
                            )
                        }
                    }
                }
            }
        }

        // Row 3: Recently Added Unwatched Movies
        if (state.movieQuery.isBlank()) {
            item(key = "tv_recent_unwatched") {
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(
                        text = "Recently Added Unwatched Movies",
                        color = OnAirColors.Cream,
                        fontSize = 18.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    if (state.isLoadingBrowseMovies && state.browseMovies.isEmpty()) {
                        CircularProgressIndicator(color = OnAirColors.Terracotta)
                    } else if (state.browseMovies.isEmpty()) {
                        Text("No unwatched movies found in library.", color = OnAirColors.Muted, fontSize = 14.sp)
                    } else {
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                            items(state.browseMovies, key = { "recent-${it.movieId}" }) { mv ->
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

        item { Spacer(Modifier.height(20.dp)) }
    }
}

@Composable
private fun TvMovieActionOverlay(
    baseUrl: String,
    movie: TvMovieOverlayTarget,
    scheduledDates: List<String>,
    inWatchlist: Boolean,
    onPlanDate: (String) -> Unit,
    onUnscheduleDate: (String) -> Unit,
    onToggleWatchlist: () -> Unit,
    onWatchNow: () -> Unit,
    onDismiss: () -> Unit,
) {
    val poster = JellyfinApiClient.posterUrl(baseUrl, movie.movieId, movie.imageTag, 320)
    val today = remember { MovieDateHelpers.todayIso() }
    val tomorrow = remember { MovieDateHelpers.tomorrowIso() }
    val nextFri = remember { MovieDateHelpers.nextWeekdayIso(DayOfWeek.FRIDAY) }
    val nextSat = remember { MovieDateHelpers.nextWeekdayIso(DayOfWeek.SATURDAY) }
    val initialFocus = remember { FocusRequester() }

    BackHandler(onBack = onDismiss)
    LaunchedEffect(movie.movieId) {
        runCatching { initialFocus.requestFocus() }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color(0xD90C0B0A))
            .clickable(onClick = onDismiss)
            .padding(48.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 660.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(OnAirColors.Surface)
                .border(2.dp, OnAirColors.Terracotta.copy(alpha = 0.7f), RoundedCornerShape(16.dp))
                .clickable(enabled = false, onClick = {})
                .padding(26.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp), verticalAlignment = Alignment.CenterVertically) {
                Box(
                    modifier = Modifier
                        .width(86.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(8.dp))
                        .background(OnAirColors.Obsidian)
                ) {
                    if (poster != null) {
                        AsyncImage(model = poster, contentDescription = movie.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                    Text(
                        text = movie.title,
                        color = OnAirColors.Cream,
                        fontSize = 24.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    val meta = listOfNotNull(
                        movie.productionYear?.toString(),
                        formatDurationMinutes(movie.runtimeMinutes).takeIf { it.isNotBlank() },
                    ).joinToString(" · ")
                    if (meta.isNotBlank()) {
                        Text(meta, color = OnAirColors.Muted, fontSize = 14.sp)
                    }
                    if (scheduledDates.isNotEmpty()) {
                        Text(
                            text = "Currently scheduled: " + scheduledDates.joinToString(", ") { MovieDateHelpers.formatShortMovieDate(it) },
                            color = OnAirColors.Amber,
                            fontSize = 13.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }

            // Big Unmistakable TV Remote Buttons
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OnAirFocusableButton(
                    label = "Plan Tonight",
                    selected = today in scheduledDates,
                    isTv = true,
                    modifier = Modifier
                        .weight(1f)
                        .focusRequester(initialFocus),
                    onClick = { onPlanDate(today) },
                )
                OnAirFocusableButton(
                    label = "Plan Tomorrow",
                    selected = tomorrow in scheduledDates,
                    isTv = true,
                    modifier = Modifier.weight(1f),
                    onClick = { onPlanDate(tomorrow) },
                )
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OnAirFocusableButton(
                    label = "Next Friday",
                    selected = nextFri in scheduledDates,
                    isTv = true,
                    modifier = Modifier.weight(1f),
                    onClick = { onPlanDate(nextFri) },
                )
                OnAirFocusableButton(
                    label = "Next Saturday",
                    selected = nextSat in scheduledDates,
                    isTv = true,
                    modifier = Modifier.weight(1f),
                    onClick = { onPlanDate(nextSat) },
                )
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                OnAirFocusableButton(
                    label = if (inWatchlist) "Remove from Watchlist" else "Add to Watchlist",
                    selected = inWatchlist,
                    isTv = true,
                    modifier = Modifier.weight(1f),
                    onClick = onToggleWatchlist,
                )
                OnAirFocusableButton(
                    label = "Watch Now",
                    primary = true,
                    isTv = true,
                    modifier = Modifier.weight(1f),
                    onClick = onWatchNow,
                )
            }

            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                scheduledDates.firstOrNull()?.let { firstDate ->
                    OnAirFocusableButton(
                        label = "Unschedule (${MovieDateHelpers.formatShortMovieDate(firstDate)})",
                        isTv = true,
                        modifier = Modifier.weight(1f),
                        onClick = { onUnscheduleDate(firstDate) },
                    )
                }
                OnAirFocusableButton(
                    label = "Close",
                    isTv = true,
                    modifier = Modifier.weight(1f),
                    onClick = onDismiss,
                )
            }
        }
    }
}

@Composable
private fun TvNavChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused) 1.06f else 1f, label = "tvNavScale")
    val bg = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.SurfaceElevated
        else -> Color(0x14F4F0E6)
    }
    val borderColor = when {
        focused -> OnAirColors.Cream
        selected -> OnAirColors.Terracotta.copy(alpha = 0.7f)
        else -> OnAirColors.Border
    }

    Box(
        modifier = Modifier
            .scale(scale)
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .border(if (focused) 3.dp else 1.dp, borderColor, RoundedCornerShape(8.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(
            text = if (focused) "▸ $label" else label,
            color = if (focused || selected) OnAirColors.Cream else OnAirColors.Muted,
            fontSize = 13.sp,
            fontWeight = if (focused || selected) FontWeight.SemiBold else FontWeight.Normal,
        )
    }
}

@Composable
private fun TvPosterCard(
    baseUrl: String,
    item: DayPlanItem,
    isActiveWindow: Boolean,
    onFocused: () -> Unit,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused) 1.07f else 1f, label = "tvPosterScale")
    val poster = JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 360)

    Column(
        modifier = Modifier
            .width(136.dp)
            .scale(scale)
            .alpha(if (item.isCompleted && !focused) 0.56f else 1f)
            .onFocusChanged {
                focused = it.isFocused
                if (it.isFocused) onFocused()
            }
            .focusable()
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(7.dp),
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
            if (poster != null) {
                AsyncImage(
                    model = poster,
                    contentDescription = item.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
            DayPartEmblem(
                kind = item.kind,
                dayPart = item.dayPart,
                isNow = isActiveWindow,
                size = 26.dp,
                modifier = Modifier
                    .align(Alignment.TopStart)
                    .padding(7.dp),
            )
            if (item.isCompleted) {
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(7.dp)
                        .size(22.dp)
                        .background(OnAirColors.SageGreen, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Default.Check, contentDescription = "Watched", tint = Color.Black, modifier = Modifier.size(14.dp))
                }
            }
            val pct = item.playbackProgressPercent ?: 0
            if (!item.isCompleted && pct > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .height(3.dp)
                        .background(Color(0xCC141311))
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth(fraction = (pct / 100f).coerceIn(0.03f, 1f))
                            .height(3.dp)
                            .background(OnAirColors.Terracotta)
                    )
                }
            }
        }
        Text(
            text = item.title,
            color = OnAirColors.Cream,
            fontSize = 13.sp,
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
            .width(142.dp)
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
