package dev.onair.ui.tv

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
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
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

@Composable
fun TvHomeScreen(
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
    val plan = state.dayPlan
    val schedule = if (state.selectedDay == "today") plan?.today else plan?.tomorrow
    val dayItems = schedule?.items.orEmpty()

    var focusedItem by remember(state.selectedDay, dayItems) {
        mutableStateOf(
            dayItems.firstOrNull { !it.isCompleted && it.dayPart == plan?.activeDayPart }
                ?: dayItems.firstOrNull()
        )
    }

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
                    .padding(horizontal = 48.dp, vertical = 22.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    OnAirBrandTitle(fontSize = 26.sp, dotSize = 11.dp)
                    ConnectionPill(kind = state.session.connectionKind)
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
                        label = if ((plan?.waitingNewSeasonCount ?: 0) > 0) "Waiting •" else "Waiting",
                        selected = state.activeTab == AppNavTab.WAITING,
                        onClick = { onSelectTab(AppNavTab.WAITING) },
                    )
                    TvNavChip(
                        label = "Settings",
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
                    if (state.isLoading && plan == null) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator(color = OnAirColors.Terracotta)
                        }
                    } else if (dayItems.isEmpty()) {
                        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                verticalArrangement = Arrangement.spacedBy(8.dp),
                            ) {
                                Text(
                                    text = if (state.selectedDay == "today") "Nothing planned today" else "Nothing planned tomorrow",
                                    color = OnAirColors.Cream,
                                    fontSize = 24.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    text = "Arrange your weekly TV schedule & evening movies on your computer.",
                                    color = OnAirColors.Muted,
                                    fontSize = 15.sp,
                                )
                            }
                        }
                    } else {
                        // Upper Hero Stage for Focused Item
                        val active = focusedItem ?: dayItems.first()
                        val resumeTicks = if (active.isCompleted) 0L else active.playbackPositionTicks
                        val resumeMs = resumeTicks / 10_000L
                        val playerVerb = when (state.session.playbackMode) {
                            PlaybackMode.WHOLPHIN -> if (resumeMs > 10_000L) "Resume in Wholphin (${formatClockMs(resumeMs)})" else "Watch in Wholphin"
                            PlaybackMode.EXTERNAL -> if (resumeMs > 10_000L) "Resume (${formatClockMs(resumeMs)})" else "Watch in External Player"
                            PlaybackMode.INTEGRATED -> if (resumeMs > 10_000L) "Resume (${formatClockMs(resumeMs)})" else "Watch Now"
                        }

                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .weight(1f)
                                .padding(horizontal = 48.dp, vertical = 10.dp),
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
                                fontSize = 36.sp,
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
                                    Button(
                                        onClick = { onPlayItem(active.itemId, resumeTicks) },
                                        colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                                        shape = RoundedCornerShape(8.dp),
                                    ) {
                                        Icon(Icons.Default.PlayArrow, contentDescription = null, tint = Color.White)
                                        Spacer(Modifier.width(6.dp))
                                        Text(playerVerb, color = Color.White, fontWeight = FontWeight.SemiBold)
                                    }
                                    if (resumeMs > 10_000L) {
                                        OutlinedButton(onClick = { onPlayItem(active.itemId, 0L) }) {
                                            Text("Start Over", color = OnAirColors.Cream)
                                        }
                                    }
                                    OutlinedButton(onClick = { onToggleWatched(active) }) {
                                        Text(
                                            if (active.isCompleted) "Mark Unwatched" else "Mark Watched",
                                            color = OnAirColors.Cream,
                                        )
                                    }
                                } else {
                                    Text(
                                        "Not in library yet · Airs ${active.airDateLabel ?: "soon"}",
                                        color = OnAirColors.Amber,
                                        fontSize = 14.sp,
                                    )
                                }
                            }
                            Spacer(Modifier.height(22.dp))
                        }

                        // Lower Poster Row (D-pad scrollable)
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 14.dp),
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
                                            onPlayItem(item.itemId, start)
                                        }
                                    },
                                )
                            }
                        }
                        Spacer(Modifier.height(16.dp))
                    }
                }

                AppNavTab.MOVIES -> {
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .padding(horizontal = 48.dp, vertical = 16.dp),
                        verticalArrangement = Arrangement.spacedBy(16.dp),
                    ) {
                        Text("Scheduled Evening Movies", color = OnAirColors.Cream, fontSize = 22.sp, fontWeight = FontWeight.SemiBold)
                        if (state.scheduledMovies.isEmpty()) {
                            Text("No upcoming evening movies scheduled.", color = OnAirColors.Muted, fontSize = 15.sp)
                        } else {
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                                items(state.scheduledMovies, key = { "${it.movieId}-${it.date}" }) { mv ->
                                    TvSimpleCard(
                                        posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, mv.movieId, mv.imageTag, 320),
                                        title = mv.title,
                                        subtitle = listOfNotNull(mv.date, formatDurationMinutes(mv.runtimeMinutes).takeIf { it.isNotBlank() }).joinToString(" · "),
                                        accentBorder = OnAirColors.Amber.copy(alpha = 0.5f),
                                        onClick = { onPlayItem(mv.movieId, null) },
                                    )
                                }
                            }
                        }
                    }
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
                                        show.hasNewSeasonAvailable -> "New season! ${show.newSeasonEpisodeCode.orEmpty()}".trim()
                                        !show.nextAirDate.isNullOrBlank() -> "Returns ${show.nextAirDate}"
                                        else -> show.statusText ?: "Waiting"
                                    }
                                    TvSimpleCard(
                                        posterUrl = JellyfinApiClient.posterUrl(state.session.activeUrl, show.seriesId, show.imageTag, 320),
                                        title = show.title,
                                        subtitle = note,
                                        accentBorder = if (show.hasNewSeasonAvailable) OnAirColors.SageGreen else OnAirColors.Border,
                                        onClick = {},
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
                        onUpdateServerUrls = onUpdateServerUrls,
                        onSignOut = onSignOut,
                    )
                }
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
            .clip(RoundedCornerShape(8.dp))
            .background(bg)
            .border(if (focused) 2.dp else 1.dp, borderColor, RoundedCornerShape(8.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
    ) {
        Text(
            text = label,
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
                    width = if (focused) 2.5.dp else 1.dp,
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
                .border(if (focused) 2.5.dp else 1.dp, if (focused) OnAirColors.Terracotta else accentBorder, RoundedCornerShape(10.dp))
        ) {
            if (posterUrl != null) {
                AsyncImage(model = posterUrl, contentDescription = title, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize())
            }
        }
        Text(title, color = OnAirColors.Cream, fontSize = 13.sp, fontWeight = FontWeight.Medium, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(subtitle, color = OnAirColors.Muted, fontSize = 11.sp, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
