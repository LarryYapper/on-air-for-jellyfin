package dev.onair.ui.theme

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DarkMode
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material.icons.filled.WbTwilight
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.data.ConnectionKind
import dev.onair.data.ServerProfileSlot
import java.time.DayOfWeek
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.temporal.TemporalAdjusters
import java.util.Locale

object OnAirColors {
    val Obsidian = Color(0xFF141311)
    val Surface = Color(0xFF1C1A17)
    val SurfaceElevated = Color(0xFF26231F)
    val FocusFill = Color(0xFF332721)
    val Terracotta = Color(0xFFE05A47)
    val TerracottaHalo = Color(0x45E05A47)
    val Amber = Color(0xFFE5A94C)
    val SageGreen = Color(0xFF58B970)
    val Emerald = Color(0xFF34D399)
    val EmeraldSurface = Color(0xFF13261E)
    val Cream = Color(0xFFF4F0E6)
    val Muted = Color(0xFFA39B8F)
    val Border = Color(0x1FF4F0E6)
    val MorningTint = Color(0xFFE9A36B)
    val AfternoonTint = Color(0xFFF0CB69)
    val EveningTint = Color(0xFFA7B5E8)
}

private val OnAirDarkColorScheme = darkColorScheme(
    primary = OnAirColors.Terracotta,
    onPrimary = Color.White,
    secondary = OnAirColors.Amber,
    onSecondary = OnAirColors.Obsidian,
    background = OnAirColors.Obsidian,
    onBackground = OnAirColors.Cream,
    surface = OnAirColors.Surface,
    onSurface = OnAirColors.Cream,
    surfaceVariant = OnAirColors.SurfaceElevated,
    onSurfaceVariant = OnAirColors.Muted,
    outline = OnAirColors.Border,
)

@Composable
fun OnAirTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = OnAirDarkColorScheme,
        content = content,
    )
}

@Composable
fun OnAirBrandTitle(
    fontSize: TextUnit = 24.sp,
    dotSize: Dp = 11.dp,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Canvas(modifier = Modifier.size(dotSize + 8.dp)) {
            drawCircle(color = OnAirColors.TerracottaHalo, radius = size.minDimension / 2f)
            drawCircle(color = OnAirColors.Terracotta, radius = (size.minDimension / 2f) * 0.56f)
        }
        Text(
            text = "On Air",
            color = OnAirColors.Cream,
            fontFamily = FontFamily.Serif,
            fontStyle = FontStyle.Italic,
            fontWeight = FontWeight.Normal,
            fontSize = fontSize,
            letterSpacing = 0.2.sp,
        )
    }
}

@Composable
fun ConnectionPill(
    kind: ConnectionKind,
    profileSlot: ServerProfileSlot = ServerProfileSlot.HOME,
    modifier: Modifier = Modifier,
) {
    val dotColor = if (kind == ConnectionKind.LOCAL) OnAirColors.SageGreen else OnAirColors.Amber
    val label = when {
        profileSlot == ServerProfileSlot.REMOTE -> "Remote"
        kind == ConnectionKind.LOCAL -> "Home LAN"
        else -> "Tailscale"
    }
    Row(
        modifier = modifier
            .background(Color(0x0DF4F0E6), RoundedCornerShape(999.dp))
            .border(1.dp, OnAirColors.Border, RoundedCornerShape(999.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Box(
            modifier = Modifier
                .size(6.dp)
                .background(dotColor, CircleShape)
        )
        Text(text = label, color = OnAirColors.Cream.copy(alpha = 0.85f), fontSize = 11.sp, fontWeight = FontWeight.Medium)
    }
}

@Composable
fun DayPartEmblem(
    kind: String,
    dayPart: String,
    isNow: Boolean = false,
    size: Dp = 26.dp,
    modifier: Modifier = Modifier,
) {
    val (icon, tint) = when {
        kind.equals("movie", ignoreCase = true) -> Icons.Default.Movie to OnAirColors.Amber
        dayPart.equals("morning", ignoreCase = true) -> Icons.Default.WbTwilight to OnAirColors.MorningTint
        dayPart.equals("afternoon", ignoreCase = true) -> Icons.Default.WbSunny to OnAirColors.AfternoonTint
        else -> Icons.Default.DarkMode to OnAirColors.EveningTint
    }

    Box(
        modifier = modifier
            .size(size)
            .background(Color(0xCC141311), CircleShape)
            .border(
                width = if (isNow) 1.5.dp else 1.dp,
                color = if (isNow) tint else OnAirColors.Border,
                shape = CircleShape,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = if (kind == "movie") "Evening Movie" else dayPart,
            tint = tint,
            modifier = Modifier.size(size * 0.54f),
        )
    }
}

fun dayPartDisplayName(dayPart: String): String = when (dayPart.lowercase()) {
    "morning" -> "Morning"
    "afternoon" -> "Afternoon"
    else -> "Evening"
}

fun formatDurationMinutes(minutes: Int?): String {
    if (minutes == null || minutes <= 0) return ""
    val h = minutes / 60
    val m = minutes % 60
    return when {
        h > 0 && m > 0 -> "${h}h ${m}m"
        h > 0 -> "${h}h"
        else -> "${m}m"
    }
}

fun formatClockMs(ms: Long): String {
    if (ms <= 0L) return "0:00"
    val totalSec = ms / 1000L
    val h = totalSec / 3600L
    val m = (totalSec % 3600L) / 60L
    val s = totalSec % 60L
    return if (h > 0L) "%d:%02d:%02d".format(h, m, s) else "%d:%02d".format(m, s)
}

object MovieDateHelpers {
    private val shortFmt = DateTimeFormatter.ofPattern("EEE, MMM d", Locale.getDefault())
    private val pillFmt = DateTimeFormatter.ofPattern("EEE d", Locale.getDefault())

    fun todayIso(now: LocalDate = LocalDate.now()): String = now.toString()

    fun tomorrowIso(now: LocalDate = LocalDate.now()): String = now.plusDays(1).toString()

    fun nextWeekdayIso(target: DayOfWeek, now: LocalDate = LocalDate.now()): String =
        now.with(TemporalAdjusters.nextOrSame(target)).toString()

    fun nextSevenDays(now: LocalDate = LocalDate.now()): List<Pair<String, String>> =
        (0L..6L).map { offset ->
            val d = now.plusDays(offset)
            val label = when (offset) {
                0L -> "Tonight"
                1L -> "Tomorrow"
                else -> d.format(pillFmt)
            }
            label to d.toString()
        }

    fun formatShortMovieDate(isoDate: String, now: LocalDate = LocalDate.now()): String {
        val parsed = runCatching { LocalDate.parse(isoDate) }.getOrNull() ?: return isoDate
        return when (parsed) {
            now -> "Tonight"
            now.plusDays(1) -> "Tomorrow"
            else -> parsed.format(shortFmt)
        }
    }
}
