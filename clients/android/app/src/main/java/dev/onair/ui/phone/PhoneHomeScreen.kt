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
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.HourglassEmpty
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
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
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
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
import dev.onair.data.ScheduledMovieItem
import dev.onair.data.WaitingShowItem
import dev.onair.ui.AppNavTab
import dev.onair.ui.OnAirUiState
import dev.onair.ui.SettingsScreen
import dev.onair.ui.theme.ConnectionPill
import dev.onair.ui.theme.DayPartEmblem
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.dayPartDisplayName
import dev.onair.ui.theme.formatClockMs
import dev.onair.ui.theme.formatDurationMinutes

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PhoneHomeScreen(
    state: OnAirUiState,
    onSelectDay: (String) -> Unit,
    onSelectTab: (AppNavTab) -> Unit,
    onRefresh: () -> Unit,
    onPlayItem: (itemId: String, startTicks: Long?) -> Unit,
    onToggleWatched: (DayPlanItem) -> Unit,
    onUpdatePlayback: (PlaybackMode, String) -> Unit,
    onUpdateServerUrls: (String, String) -> Unit,
    onSignOut: () -> Unit,
) {
    var detailItem by remember { mutableStateOf<DayPlanItem?>(null) }

    Scaffold(
        containerColor = OnAirColors.Obsidian,
        topBar = {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Obsidian)
                    .padding(horizontal = 18.dp, vertical = 14.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    OnAirBrandTitle(fontSize = 22.sp, dotSize = 9.dp)
                    ConnectionPill(kind = state.session.connectionKind)
                }
                IconButton(onClick = onRefresh) {
                    Icon(Icons.Default.Refresh, contentDescription = "Refresh", tint = OnAirColors.Cream)
                }
            }
        },
        bottomBar = {
            NavigationBar(containerColor = OnAirColors.Surface, tonalElevation = 0.dp) {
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
                    label = { Text("On Air") },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.MOVIES,
                    onClick = { onSelectTab(AppNavTab.MOVIES) },
                    icon = { Icon(Icons.Default.Movie, contentDescription = null) },
                    label = { Text("Movies") },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.WAITING,
                    onClick = { onSelectTab(AppNavTab.WAITING) },
                    icon = {
                        Box {
                            Icon(Icons.Default.HourglassEmpty, contentDescription = null)
                            if ((state.dayPlan?.waitingNewSeasonCount ?: 0) > 0) {
                                Box(
                                    modifier = Modifier
                                        .size(8.dp)
                                        .align(Alignment.TopEnd)
                                        .background(OnAirColors.SageGreen, CircleShape)
                                )
                            }
                        }
                    },
                    label = { Text("Waiting") },
                    colors = itemColors,
                )
                NavigationBarItem(
                    selected = state.activeTab == AppNavTab.SETTINGS,
                    onClick = { onSelectTab(AppNavTab.SETTINGS) },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                    label = { Text("Settings") },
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
                        onPlayItem(item.itemId, start)
                    },
                )
                AppNavTab.MOVIES -> PhoneMoviesTab(
                    baseUrl = state.session.activeUrl,
                    movies = state.scheduledMovies,
                    onPlayMovie = { movieId -> onPlayItem(movieId, null) },
                )
                AppNavTab.WAITING -> PhoneWaitingTab(
                    baseUrl = state.session.activeUrl,
                    shows = state.waitingShows,
                )
                AppNavTab.SETTINGS -> SettingsScreen(
                    isTv = false,
                    state = state,
                    onUpdatePlayback = onUpdatePlayback,
                    onUpdateServerUrls = onUpdateServerUrls,
                    onSignOut = onSignOut,
                )
            }
        }
    }

    val openItem = detailItem
    if (openItem != null) {
        ModalBottomSheet(
            onDismissRequest = { detailItem = null },
            containerColor = OnAirColors.Surface,
        ) {
            PhoneItemDetailSheet(
                baseUrl = state.session.activeUrl,
                item = openItem,
                onPlay = { startTicks ->
                    detailItem = null
                    onPlayItem(openItem.itemId, startTicks)
                },
                onToggleWatched = {
                    detailItem = null
                    onToggleWatched(openItem)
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
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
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
                        text = "Schedule shows or evening movies from On Air on your computer.",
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
        ?: JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 600)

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
    val poster = JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 320)
    Column(
        modifier = Modifier
            .width(126.dp)
            .alpha(if (item.isCompleted) 0.56f else 1f)
            .clickable(onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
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
            val pct = item.playbackProgressPercent ?: 0
            if (!item.isCompleted && pct > 0) {
                Box(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .height(3.dp)
                        .background(Color(0xBB141311))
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
    val poster = JellyfinApiClient.posterUrl(baseUrl, item.imageItemId ?: item.itemId, item.imageTag, 320)
    val resumeTicks = if (item.isCompleted) 0L else item.playbackPositionTicks
    val resumeMs = resumeTicks / 10_000L

    Column(
        modifier = Modifier
            .fillMaxWidth()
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
        Spacer(Modifier.height(16.dp))
    }
}

@Composable
private fun PhoneMoviesTab(
    baseUrl: String,
    movies: List<ScheduledMovieItem>,
    onPlayMovie: (String) -> Unit,
) {
    if (movies.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("No upcoming evening movies planned.", color = OnAirColors.Muted, fontSize = 14.sp)
        }
        return
    }
    LazyColumn(
        contentPadding = PaddingValues(18.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        items(movies, key = { "${it.movieId}-${it.date}" }) { mv ->
            val poster = JellyfinApiClient.posterUrl(baseUrl, mv.movieId, mv.imageTag, 200)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
                    .clickable { onPlayMovie(mv.movieId) }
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
                        AsyncImage(model = poster, contentDescription = mv.title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
                    }
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(mv.title, color = OnAirColors.Cream, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    val meta = listOfNotNull(mv.date, mv.productionYear?.toString(), formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() }).joinToString(" · ")
                    Text(meta, color = OnAirColors.Amber, fontSize = 12.sp)
                }
                Icon(Icons.Default.PlayArrow, contentDescription = "Play", tint = OnAirColors.Cream)
            }
        }
    }
}

@Composable
private fun PhoneWaitingTab(
    baseUrl: String,
    shows: List<WaitingShowItem>,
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
            val poster = JellyfinApiClient.posterUrl(baseUrl, show.seriesId, show.imageTag, 200)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
                    .border(
                        width = 1.dp,
                        color = if (show.hasNewSeasonAvailable) OnAirColors.SageGreen.copy(alpha = 0.6f) else OnAirColors.Border,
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
                Column(modifier = Modifier.weight(1f)) {
                    Text(show.title, color = OnAirColors.Cream, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                    val note = when {
                        show.hasNewSeasonAvailable -> "New season available! ${show.newSeasonEpisodeCode.orEmpty()}".trim()
                        !show.nextAirDate.isNullOrBlank() -> "Returns ${show.nextAirDate}"
                        else -> show.statusText ?: "Waiting for next season"
                    }
                    Text(
                        text = note,
                        color = if (show.hasNewSeasonAvailable) OnAirColors.SageGreen else OnAirColors.Muted,
                        fontSize = 12.sp,
                    )
                }
            }
        }
    }
}
