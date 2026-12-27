package dev.onair.ui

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
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WbTwilight
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import dev.onair.data.JellyfinApiClient
import dev.onair.data.WeekCellItem
import dev.onair.data.WeekDaySummaryItem
import dev.onair.data.WeekGridEntryItem
import dev.onair.data.WeekMovieEntryItem
import dev.onair.data.WeekPlanResponse
import dev.onair.ui.theme.OnAirColors
import dev.onair.ui.theme.dayPartDisplayName
import dev.onair.ui.theme.formatDurationMinutes
import kotlinx.coroutines.launch

private val WEEKDAY_SHORT = mapOf(
    1 to "Mon",
    2 to "Tue",
    3 to "Wed",
    4 to "Thu",
    5 to "Fri",
    6 to "Sat",
    7 to "Sun",
)

private val WEEKDAY_FULL = mapOf(
    1 to "Monday",
    2 to "Tuesday",
    3 to "Wednesday",
    4 to "Thursday",
    5 to "Friday",
    6 to "Saturday",
    7 to "Sunday",
)

private val DAY_PARTS = listOf("morning", "afternoon", "evening")

/**
 * Full 7-day (`Mon–Sun`) Weekly Planner View shared across BOTH Android Phone and Android TV.
 * - Renders `WeekPlanResponse.cells` & `daySummaries`: Morning / Afternoon / Evening slots,
 *   daily runtime totals, airing / hiatus badges, and scheduled evening movies.
 * - Clicking a show opens details or launches its next episode; clicking a scheduled movie opens/plays it.
 */
@Composable
fun WeekPlannerView(
    baseUrl: String,
    weekPlan: WeekPlanResponse?,
    isLoading: Boolean,
    isTv: Boolean,
    onSelectShow: (WeekGridEntryItem) -> Unit,
    onSelectMovie: (WeekMovieEntryItem) -> Unit,
    onRefresh: () -> Unit,
) {
    if (isLoading && weekPlan == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = OnAirColors.Terracotta)
        }
        return
    }

    if (weekPlan == null) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text("Weekly schedule unavailable", color = OnAirColors.Cream, fontSize = if (isTv) 20.sp else 16.sp, fontWeight = FontWeight.SemiBold)
                OnAirFocusableButton(
                    label = "Retry",
                    primary = true,
                    isTv = isTv,
                    onClick = onRefresh,
                )
            }
        }
        return
    }

    val hasAnyEntries = weekPlan.cells.any { it.entries.isNotEmpty() || it.scheduledMovies.isNotEmpty() }
    if (!hasAnyEntries) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.padding(24.dp),
            ) {
                Text(
                    text = "Your weekly schedule is empty",
                    color = OnAirColors.Cream,
                    fontSize = if (isTv) 22.sp else 17.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = "Assign shows in Jellyfin Web / Desktop or plan evening movies in the Movies tab to fill your Mon–Sun lineup.",
                    color = OnAirColors.Muted,
                    fontSize = if (isTv) 14.sp else 13.sp,
                )
            }
        }
        return
    }

    if (isTv) {
        TvWeekGrid(
            baseUrl = baseUrl,
            weekPlan = weekPlan,
            onSelectShow = onSelectShow,
            onSelectMovie = onSelectMovie,
        )
    } else {
        PhoneWeekAgenda(
            baseUrl = baseUrl,
            weekPlan = weekPlan,
            onSelectShow = onSelectShow,
            onSelectMovie = onSelectMovie,
        )
    }
}

@Composable
private fun TvWeekGrid(
    baseUrl: String,
    weekPlan: WeekPlanResponse,
    onSelectShow: (WeekGridEntryItem) -> Unit,
    onSelectMovie: (WeekMovieEntryItem) -> Unit,
) {
    val weekdays = (1..7).toList()
    val todayIdx = (weekPlan.currentIsoWeekday - 1).coerceIn(0, 6)
    val rowState = rememberLazyListState(initialFirstVisibleItemIndex = todayIdx.coerceAtMost(3))

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = 4.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Header strip with week date range + legend
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 48.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Text(
                    text = "This Week",
                    color = OnAirColors.Cream,
                    fontSize = 22.sp,
                    fontWeight = FontWeight.Bold,
                )
                if (weekPlan.weekStartDate.isNotBlank() && weekPlan.weekEndDate.isNotBlank()) {
                    Text(
                        text = "${weekPlan.weekStartDate} – ${weekPlan.weekEndDate}",
                        color = OnAirColors.Muted,
                        fontSize = 13.sp,
                    )
                }
            }
            Text(
                text = "Press OK on any show or movie to watch",
                color = OnAirColors.Muted,
                fontSize = 12.sp,
            )
        }

        // 7-day horizontal columns (D-pad scrollable Mon -> Sun)
        LazyRow(
            state = rowState,
            contentPadding = PaddingValues(horizontal = 48.dp, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier
                .fillMaxWidth()
                .weight(1f),
        ) {
            items(weekdays, key = { it }) { weekday ->
                val isToday = weekday == weekPlan.currentIsoWeekday
                val summary = weekPlan.summaryForWeekday(weekday)
                val dayCells = weekPlan.cellsForWeekday(weekday)

                TvDayColumn(
                    baseUrl = baseUrl,
                    weekday = weekday,
                    isToday = isToday,
                    summary = summary,
                    cells = dayCells,
                    onSelectShow = onSelectShow,
                    onSelectMovie = onSelectMovie,
                )
            }
        }
        Spacer(Modifier.height(10.dp))
    }
}

@Composable
private fun TvDayColumn(
    baseUrl: String,
    weekday: Int,
    isToday: Boolean,
    summary: WeekDaySummaryItem?,
    cells: List<WeekCellItem>,
    onSelectShow: (WeekGridEntryItem) -> Unit,
    onSelectMovie: (WeekMovieEntryItem) -> Unit,
) {
    val totalMin = summary?.totalRuntimeMinutes ?: cells.sumOf { it.totalRuntimeMinutes }
    val isOverBudget = summary?.isOverBudget == true

    Column(
        modifier = Modifier
            .width(248.dp)
            .fillMaxHeight()
            .clip(RoundedCornerShape(12.dp))
            .background(if (isToday) OnAirColors.SurfaceElevated.copy(alpha = 0.7f) else OnAirColors.Surface)
            .border(
                width = if (isToday) 1.5.dp else 1.dp,
                color = if (isToday) OnAirColors.Terracotta.copy(alpha = 0.85f) else OnAirColors.Border,
                shape = RoundedCornerShape(12.dp),
            )
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        // Day header
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                if (isToday) {
                    Box(
                        modifier = Modifier
                            .size(7.dp)
                            .background(OnAirColors.Terracotta, CircleShape)
                    )
                }
                Text(
                    text = WEEKDAY_FULL[weekday] ?: "Day $weekday",
                    color = if (isToday) OnAirColors.Cream else OnAirColors.Cream.copy(alpha = 0.9f),
                    fontSize = 15.sp,
                    fontWeight = FontWeight.Bold,
                )
            }
            if (totalMin > 0) {
                val durColor = if (isOverBudget) OnAirColors.Amber else OnAirColors.Muted
                Text(
                    text = formatDurationMinutes(totalMin),
                    color = durColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier
                        .background(durColor.copy(alpha = 0.14f), RoundedCornerShape(999.dp))
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }

        // Slots inside scrollable column
        LazyColumn(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            DAY_PARTS.forEach { dpKey ->
                val cell = cells.firstOrNull { it.dayPart.equals(dpKey, ignoreCase = true) }
                val entries = cell?.entries.orEmpty()
                val movies = cell?.scheduledMovies.orEmpty()
                if (entries.isEmpty() && movies.isEmpty()) return@forEach

                item(key = "hdr-$weekday-$dpKey") {
                    SlotSubHeader(dayPart = dpKey, hasMoviePause = cell?.hasMoviePause == true)
                }

                items(movies, key = { "mv-$weekday-$dpKey-${it.movieId}" }) { mv ->
                    WeekMovieTile(
                        baseUrl = baseUrl,
                        movie = mv,
                        isTv = true,
                        onClick = { onSelectMovie(mv) },
                    )
                }

                items(entries, key = { "ep-$weekday-$dpKey-${it.seriesId}" }) { entry ->
                    WeekShowTile(
                        baseUrl = baseUrl,
                        entry = entry,
                        pausedByMovie = cell?.hasMoviePause == true && dpKey == "evening",
                        isTv = true,
                        onClick = { onSelectShow(entry) },
                    )
                }
            }

            if (cells.all { it.entries.isEmpty() && it.scheduledMovies.isEmpty() }) {
                item(key = "empty-$weekday") {
                    Text(
                        text = "Free day",
                        color = OnAirColors.Muted.copy(alpha = 0.7f),
                        fontSize = 12.sp,
                        modifier = Modifier.padding(vertical = 18.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun PhoneWeekAgenda(
    baseUrl: String,
    weekPlan: WeekPlanResponse,
    onSelectShow: (WeekGridEntryItem) -> Unit,
    onSelectMovie: (WeekMovieEntryItem) -> Unit,
) {
    val weekdays = (1..7).toList()
    var selectedWeekday by remember(weekPlan.currentIsoWeekday) {
        mutableStateOf<Int?>(null) // null = All 7 days stacked (quick jump chips scroll right to any day!)
    }
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(top = 6.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        // Mon–Sun summary pill bar with daily runtime totals
        LazyRow(
            contentPadding = PaddingValues(horizontal = 18.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            item(key = "day_all") {
                val active = selectedWeekday == null
                Column(
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (active) OnAirColors.Terracotta.copy(alpha = 0.22f) else OnAirColors.Surface)
                        .border(
                            1.dp,
                            if (active) OnAirColors.Terracotta else OnAirColors.Border,
                            RoundedCornerShape(10.dp),
                        )
                        .clickable {
                            selectedWeekday = null
                            scope.launch { listState.animateScrollToItem(0) }
                        }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(
                        text = "All",
                        color = if (active) OnAirColors.Cream else OnAirColors.Muted,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        text = "7 days",
                        color = OnAirColors.Muted,
                        fontSize = 10.sp,
                    )
                }
            }

            items(weekdays, key = { "pill-$it" }) { weekday ->
                val isToday = weekday == weekPlan.currentIsoWeekday
                val isSelected = selectedWeekday == weekday
                val summary = weekPlan.summaryForWeekday(weekday)
                val totalMin = summary?.totalRuntimeMinutes
                    ?: weekPlan.cellsForWeekday(weekday).sumOf { it.totalRuntimeMinutes }
                val isOver = summary?.isOverBudget == true

                Column(
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(
                            when {
                                isSelected -> OnAirColors.Terracotta.copy(alpha = 0.22f)
                                isToday -> OnAirColors.SurfaceElevated
                                else -> OnAirColors.Surface
                            }
                        )
                        .border(
                            width = if (isSelected || isToday) 1.5.dp else 1.dp,
                            color = when {
                                isSelected -> OnAirColors.Terracotta
                                isToday -> OnAirColors.Terracotta.copy(alpha = 0.6f)
                                else -> OnAirColors.Border
                            },
                            shape = RoundedCornerShape(10.dp),
                        )
                        .clickable {
                            selectedWeekday = if (selectedWeekday == weekday) null else weekday
                        }
                        .padding(horizontal = 12.dp, vertical = 8.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(4.dp),
                    ) {
                        if (isToday) {
                            Box(
                                modifier = Modifier
                                    .size(5.dp)
                                    .background(OnAirColors.Terracotta, CircleShape)
                            )
                        }
                        Text(
                            text = WEEKDAY_SHORT[weekday] ?: "D$weekday",
                            color = if (isSelected || isToday) OnAirColors.Cream else OnAirColors.Muted,
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                    Text(
                        text = if (totalMin > 0) formatDurationMinutes(totalMin) else "—",
                        color = if (isOver) OnAirColors.Amber else OnAirColors.Muted,
                        fontSize = 10.sp,
                        fontWeight = if (isOver) FontWeight.SemiBold else FontWeight.Normal,
                    )
                }
            }
        }

        val visibleDays = if (selectedWeekday != null) listOf(selectedWeekday!!) else weekdays

        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(horizontal = 18.dp, vertical = 4.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.weight(1f),
        ) {
            items(visibleDays, key = { "daycard-$it" }) { weekday ->
                val isToday = weekday == weekPlan.currentIsoWeekday
                val summary = weekPlan.summaryForWeekday(weekday)
                val cells = weekPlan.cellsForWeekday(weekday)
                val totalMin = summary?.totalRuntimeMinutes ?: cells.sumOf { it.totalRuntimeMinutes }
                val isOverBudget = summary?.isOverBudget == true

                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(12.dp))
                        .background(OnAirColors.Surface)
                        .border(
                            width = if (isToday) 1.5.dp else 1.dp,
                            color = if (isToday) OnAirColors.Terracotta.copy(alpha = 0.75f) else OnAirColors.Border,
                            shape = RoundedCornerShape(12.dp),
                        )
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    // Day card header
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Text(
                                text = WEEKDAY_FULL[weekday] ?: "Day $weekday",
                                color = OnAirColors.Cream,
                                fontSize = 16.sp,
                                fontWeight = FontWeight.Bold,
                            )
                            if (isToday) {
                                Text(
                                    text = "TODAY",
                                    color = OnAirColors.Terracotta,
                                    fontSize = 10.sp,
                                    fontWeight = FontWeight.Bold,
                                    letterSpacing = 0.6.sp,
                                    modifier = Modifier
                                        .background(OnAirColors.Terracotta.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
                                        .padding(horizontal = 8.dp, vertical = 2.dp),
                                )
                            }
                        }

                        if (totalMin > 0) {
                            val badgeColor = if (isOverBudget) OnAirColors.Amber else OnAirColors.Muted
                            Text(
                                text = buildString {
                                    append(formatDurationMinutes(totalMin))
                                    if (isOverBudget) append(" · Over budget")
                                },
                                color = badgeColor,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                            )
                        }
                    }

                    val anySlot = cells.any { it.entries.isNotEmpty() || it.scheduledMovies.isNotEmpty() }
                    if (!anySlot) {
                        Text("Nothing scheduled", color = OnAirColors.Muted, fontSize = 12.sp)
                    } else {
                        DAY_PARTS.forEach { dpKey ->
                            val cell = cells.firstOrNull { it.dayPart.equals(dpKey, ignoreCase = true) }
                            val entries = cell?.entries.orEmpty()
                            val movies = cell?.scheduledMovies.orEmpty()
                            if (entries.isEmpty() && movies.isEmpty()) return@forEach

                            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                SlotSubHeader(dayPart = dpKey, hasMoviePause = cell?.hasMoviePause == true)
                                movies.forEach { mv ->
                                    WeekMovieTile(
                                        baseUrl = baseUrl,
                                        movie = mv,
                                        isTv = false,
                                        onClick = { onSelectMovie(mv) },
                                    )
                                }
                                entries.forEach { entry ->
                                    WeekShowTile(
                                        baseUrl = baseUrl,
                                        entry = entry,
                                        pausedByMovie = cell?.hasMoviePause == true && dpKey == "evening",
                                        isTv = false,
                                        onClick = { onSelectShow(entry) },
                                    )
                                }
                            }
                        }
                    }
                }
            }

            item { Spacer(Modifier.height(14.dp)) }
        }
    }
}

@Composable
private fun SlotSubHeader(
    dayPart: String,
    hasMoviePause: Boolean,
) {
    val (icon, tint) = when (dayPart.lowercase()) {
        "morning" -> Icons.Default.WbTwilight to OnAirColors.MorningTint
        "afternoon" -> Icons.Default.WbSunny to OnAirColors.AfternoonTint
        else -> Icons.Default.DarkMode to OnAirColors.EveningTint
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(14.dp))
            Text(
                text = dayPartDisplayName(dayPart).uppercase(),
                color = tint,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.7.sp,
            )
        }
        if (hasMoviePause && dayPart.equals("evening", ignoreCase = true)) {
            Text(
                text = "Movie night",
                color = OnAirColors.Amber,
                fontSize = 10.sp,
                fontWeight = FontWeight.SemiBold,
            )
        }
    }
}

@Composable
private fun WeekShowTile(
    baseUrl: String,
    entry: WeekGridEntryItem,
    pausedByMovie: Boolean,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused && isTv) 1.03f else 1f, label = "wkShowScale")
    val poster = JellyfinApiClient.posterUrl(baseUrl, entry.seriesId, entry.imageTag, 180)
    val isAiring = entry.mode.equals("airing", ignoreCase = true)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .scale(scale)
            .alpha(if ((entry.isHiatus || pausedByMovie) && !focused) 0.62f else 1f)
            .clip(RoundedCornerShape(9.dp))
            .background(if (focused) OnAirColors.FocusFill else OnAirColors.Obsidian.copy(alpha = 0.72f))
            .border(
                width = if (focused) 2.5.dp else 1.dp,
                color = when {
                    focused -> OnAirColors.Terracotta
                    isAiring && !entry.isHiatus -> OnAirColors.SageGreen.copy(alpha = 0.45f)
                    else -> OnAirColors.Border
                },
                shape = RoundedCornerShape(9.dp),
            )
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            modifier = Modifier
                .width(if (isTv) 34.dp else 38.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(5.dp))
                .background(OnAirColors.Surface),
        ) {
            if (poster != null) {
                AsyncImage(
                    model = poster,
                    contentDescription = entry.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = entry.title,
                color = OnAirColors.Cream,
                fontSize = if (isTv) 12.sp else 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                entry.episodeCode?.takeIf { it.isNotBlank() },
                formatDurationMinutes(entry.effectiveRuntimeMinutes).takeIf { it.isNotBlank() },
            ).joinToString(" · ")
            if (meta.isNotBlank()) {
                Text(
                    text = meta,
                    color = OnAirColors.Muted,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }

            // Airing / Hiatus / Paused badges
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                if (isAiring) {
                    val badgeText = if (entry.isHiatus) {
                        if (!entry.nextAirDate.isNullOrBlank()) "Hiatus · ${entry.nextAirDate}" else "Hiatus"
                    } else {
                        "Airing"
                    }
                    val badgeColor = if (entry.isHiatus) OnAirColors.Amber else OnAirColors.SageGreen
                    Text(
                        text = badgeText,
                        color = badgeColor,
                        fontSize = 9.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier
                            .background(badgeColor.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
                            .padding(horizontal = 6.dp, vertical = 1.dp),
                    )
                }
                if (pausedByMovie) {
                    Text(
                        text = "Paused",
                        color = OnAirColors.Muted,
                        fontSize = 9.sp,
                        fontWeight = FontWeight.SemiBold,
                        modifier = Modifier
                            .background(OnAirColors.SurfaceElevated, RoundedCornerShape(999.dp))
                            .padding(horizontal = 6.dp, vertical = 1.dp),
                    )
                }
            }
        }

        if (!isTv) {
            Icon(
                imageVector = Icons.Default.PlayArrow,
                contentDescription = "Play next episode",
                tint = OnAirColors.Cream.copy(alpha = 0.72f),
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

@Composable
private fun WeekMovieTile(
    baseUrl: String,
    movie: WeekMovieEntryItem,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused && isTv) 1.03f else 1f, label = "wkMovScale")
    val poster = JellyfinApiClient.posterUrl(baseUrl, movie.movieId, movie.imageTag, 180)

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .scale(scale)
            .clip(RoundedCornerShape(9.dp))
            .background(if (focused) OnAirColors.FocusFill else OnAirColors.Amber.copy(alpha = 0.10f))
            .border(
                width = if (focused) 2.5.dp else 1.dp,
                color = if (focused) OnAirColors.Terracotta else OnAirColors.Amber.copy(alpha = 0.55f),
                shape = RoundedCornerShape(9.dp),
            )
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            modifier = Modifier
                .width(if (isTv) 34.dp else 38.dp)
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(5.dp))
                .background(OnAirColors.Surface),
        ) {
            if (poster != null) {
                AsyncImage(
                    model = poster,
                    contentDescription = movie.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }

        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                Icon(
                    imageVector = Icons.Default.Movie,
                    contentDescription = null,
                    tint = OnAirColors.Amber,
                    modifier = Modifier.size(12.dp),
                )
                Text(
                    text = "EVENING MOVIE",
                    color = OnAirColors.Amber,
                    fontSize = 9.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.5.sp,
                )
            }
            Text(
                text = movie.title,
                color = OnAirColors.Cream,
                fontSize = if (isTv) 12.sp else 13.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val meta = listOfNotNull(
                movie.productionYear?.toString(),
                formatDurationMinutes(movie.runtimeMinutes).takeIf { it.isNotBlank() },
            ).joinToString(" · ")
            if (meta.isNotBlank()) {
                Text(text = meta, color = OnAirColors.Muted, fontSize = 11.sp, maxLines = 1)
            }
        }

        if (!isTv) {
            Icon(
                imageVector = Icons.Default.PlayArrow,
                contentDescription = "Open movie",
                tint = OnAirColors.Amber,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}
