package dev.onair.ui

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.requiredHeightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ErrorOutline
import androidx.compose.material.icons.filled.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import coil.compose.AsyncImage
import dev.onair.data.AppUpdateInfo
import dev.onair.data.JellyfinApiClient
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.StructuredServerUrl
import dev.onair.data.WaitingShowItem
import dev.onair.ui.theme.OnAirColors
import kotlinx.coroutines.delay

/**
 * High-contrast, D-pad unmistakable action button for both Android TV & Phone.
 * On focus: bright 3dp terracotta border + warm elevated fill + slight scale + `▸` focus indicator arrow.
 */
@Composable
fun OnAirFocusableButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    primary: Boolean = false,
    accentColor: Color = OnAirColors.Terracotta,
    selected: Boolean = false,
    enabled: Boolean = true,
    isTv: Boolean = false,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused && isTv) 1.04f else if (focused) 1.01f else 1f,
        label = "btnFocusScale",
    )

    val bg = when {
        !enabled -> OnAirColors.Surface.copy(alpha = 0.5f)
        focused && primary -> accentColor
        focused -> OnAirColors.FocusFill
        primary -> accentColor.copy(alpha = 0.92f)
        selected -> accentColor.copy(alpha = 0.22f)
        else -> OnAirColors.SurfaceElevated
    }

    val borderWidth = if (focused) 3.dp else if (selected) 1.5.dp else 1.dp
    val borderColor = when {
        focused -> if (primary) OnAirColors.Cream else OnAirColors.Terracotta
        selected -> accentColor
        else -> OnAirColors.Border
    }

    val textColor = when {
        !enabled -> OnAirColors.Muted.copy(alpha = 0.5f)
        primary -> Color.White
        focused -> OnAirColors.Cream
        selected -> OnAirColors.Cream
        else -> OnAirColors.Cream.copy(alpha = 0.9f)
    }

    Box(
        modifier = modifier
            .heightIn(min = if (isTv) 44.dp else 40.dp)
            .scale(scale)
            .clip(RoundedCornerShape(9.dp))
            .background(bg)
            .border(borderWidth, borderColor, RoundedCornerShape(9.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable(enabled = enabled)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = if (isTv) 18.dp else 14.dp, vertical = if (isTv) 11.dp else 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = if (focused) "▸ $label" else label,
            color = textColor,
            fontSize = if (isTv) 14.sp else 13.sp,
            fontWeight = if (primary || selected || focused) FontWeight.SemiBold else FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Guaranteed non-clipping 10-foot Android TV action button (`requiredHeightIn(min = 44.dp)` + optional icon + clear label).
 * Designed specifically for Hero action rows & modals so buttons NEVER collapse into thin slivers on 540dp TV viewports.
 */
@Composable
fun TvFocusButton(
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    primary: Boolean = false,
    selected: Boolean = false,
    accentColor: Color = OnAirColors.Terracotta,
    enabled: Boolean = true,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) 1.05f else 1f,
        label = "tvHeroBtnScale",
    )

    val bg = when {
        !enabled -> OnAirColors.Surface.copy(alpha = 0.55f)
        focused && primary -> accentColor
        focused -> OnAirColors.FocusFill
        primary -> accentColor.copy(alpha = 0.94f)
        selected -> accentColor.copy(alpha = 0.24f)
        else -> OnAirColors.SurfaceElevated.copy(alpha = 0.94f)
    }
    val borderWidth = if (focused) 2.5.dp else if (selected) 1.5.dp else 1.dp
    val borderColor = when {
        focused -> if (primary) OnAirColors.Cream else OnAirColors.Terracotta
        selected -> accentColor
        primary -> accentColor.copy(alpha = 0.9f)
        else -> OnAirColors.Cream.copy(alpha = 0.18f)
    }
    val contentColor = when {
        !enabled -> OnAirColors.Muted.copy(alpha = 0.5f)
        primary -> Color.White
        focused -> OnAirColors.Cream
        else -> OnAirColors.Cream.copy(alpha = 0.94f)
    }

    Row(
        modifier = modifier
            .requiredHeightIn(min = 44.dp)
            .scale(scale)
            .clip(RoundedCornerShape(10.dp))
            .background(bg)
            .border(borderWidth, borderColor, RoundedCornerShape(10.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable(enabled = enabled)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 18.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        if (icon != null) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = contentColor,
                modifier = Modifier.size(18.dp),
            )
        }
        Text(
            text = label,
            color = contentColor,
            fontSize = 14.sp,
            fontWeight = if (primary || focused || selected) FontWeight.SemiBold else FontWeight.Medium,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Circular Android TV icon button (e.g. Refresh, Settings, Search) with bright terracotta D-pad focus ring
 * and optional status dot (for available updates).
 */
@Composable
fun TvCircularIconButton(
    icon: ImageVector,
    contentDescription: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    selected: Boolean = false,
    showBadgeDot: Boolean = false,
    badgeColor: Color = OnAirColors.Amber,
    size: Dp = 40.dp,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused) 1.12f else 1f,
        label = "tvCircleIconScale",
    )

    val bg = when {
        focused -> OnAirColors.FocusFill
        selected -> OnAirColors.Terracotta.copy(alpha = 0.24f)
        else -> OnAirColors.SurfaceElevated.copy(alpha = 0.85f)
    }
    val borderWidth = if (focused) 2.5.dp else if (selected) 1.5.dp else 1.dp
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.Terracotta.copy(alpha = 0.85f)
        else -> OnAirColors.Border
    }
    val tint = when {
        focused || selected -> OnAirColors.Cream
        else -> OnAirColors.Cream.copy(alpha = 0.82f)
    }

    Box(
        modifier = modifier
            .size(size)
            .scale(scale)
            .clip(CircleShape)
            .background(bg)
            .border(borderWidth, borderColor, CircleShape)
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            imageVector = icon,
            contentDescription = contentDescription,
            tint = tint,
            modifier = Modifier.size(size * 0.50f),
        )
        if (showBadgeDot) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .padding(6.dp)
                    .size(8.dp)
                    .background(badgeColor, CircleShape)
            )
        }
    }
}

/**
 * Floating Top-Right Android TV overlay toast (`Alignment.TopEnd`, `zIndex(50f)`).
 * Auto-dismisses after [durationMs] (default 5 seconds) with a crisp terracotta border for errors.
 */
@Composable
fun TvOverlayToast(
    message: String?,
    isError: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
    durationMs: Long = 5000L,
) {
    if (message.isNullOrBlank()) return

    LaunchedEffect(message, isError) {
        delay(durationMs)
        onDismiss()
    }

    val accent = if (isError) OnAirColors.Terracotta else OnAirColors.SageGreen
    Row(
        modifier = modifier
            .zIndex(50f)
            .widthIn(min = 240.dp, max = 440.dp)
            .shadow(12.dp, RoundedCornerShape(12.dp))
            .clip(RoundedCornerShape(12.dp))
            .background(Color(0xF21E1B18))
            .border(1.5.dp, accent, RoundedCornerShape(12.dp))
            .clickable(onClick = onDismiss)
            .padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Icon(
            imageVector = if (isError) Icons.Default.ErrorOutline else Icons.Default.Info,
            contentDescription = null,
            tint = accent,
            modifier = Modifier.size(20.dp),
        )
        Text(
            text = message,
            color = OnAirColors.Cream,
            fontSize = 13.sp,
            lineHeight = 18.sp,
            maxLines = 3,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Icon(
            imageVector = Icons.Default.Close,
            contentDescription = "Dismiss",
            tint = OnAirColors.Muted,
            modifier = Modifier.size(16.dp),
        )
    }
}

/**
 * Circular Jellyfin user profile avatar with Coil `AsyncImage` and warm obsidian/terracotta initials fallback.
 */
@Composable
fun UserAvatarCircle(
    avatarUrl: String?,
    displayName: String,
    size: Dp = 36.dp,
    borderColor: Color = OnAirColors.Border,
    borderWidth: Dp = 1.5.dp,
    modifier: Modifier = Modifier,
) {
    val initials = remember(displayName) {
        val parts = displayName.trim().split(Regex("\\s+")).filter { it.isNotEmpty() }
        when {
            parts.size >= 2 -> "${parts[0].first()}${parts[1].first()}".uppercase()
            parts.size == 1 -> parts[0].take(2).uppercase()
            else -> "?"
        }
    }

    Box(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .background(OnAirColors.FocusFill)
            .border(borderWidth, borderColor, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = initials,
            color = OnAirColors.Cream,
            fontSize = (size.value * 0.36f).sp,
            fontWeight = FontWeight.Bold,
            maxLines = 1,
        )
        if (!avatarUrl.isNullOrBlank()) {
            AsyncImage(
                model = avatarUrl,
                contentDescription = displayName,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        }
    }
}

/**
 * Focusable circular User Profile Switcher button for Phone & TV top bars.
 */
@Composable
fun UserAvatarTopBarButton(
    avatarUrl: String?,
    displayName: String,
    isTv: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    size: Dp = if (isTv) 40.dp else 34.dp,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused && isTv) 1.12f else 1f,
        label = "avatarTopScale",
    )

    Box(
        modifier = modifier
            .scale(scale)
            .clip(CircleShape)
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        UserAvatarCircle(
            avatarUrl = avatarUrl,
            displayName = displayName,
            size = size,
            borderColor = if (focused) OnAirColors.Terracotta else OnAirColors.Terracotta.copy(alpha = 0.55f),
            borderWidth = if (focused) 2.5.dp else 1.5.dp,
        )
    }
}

/**
 * Unmistakable TV-friendly text input wrapper with bright 3dp terracotta focus border & `▸` label prefix.
 */
@Composable
fun OnAirFocusableTextField(
    value: String,
    onValueChange: (String) -> Unit,
    label: String,
    modifier: Modifier = Modifier,
    placeholder: String = "",
    keyboardType: KeyboardType = KeyboardType.Text,
    visualTransformation: VisualTransformation = VisualTransformation.None,
    isTv: Boolean = false,
) {
    var focused by remember { mutableStateOf(false) }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = OnAirColors.Terracotta,
        unfocusedBorderColor = OnAirColors.Border,
        focusedTextColor = OnAirColors.Cream,
        unfocusedTextColor = OnAirColors.Cream,
        focusedLabelColor = OnAirColors.Terracotta,
        unfocusedLabelColor = OnAirColors.Muted,
        cursorColor = OnAirColors.Terracotta,
        focusedContainerColor = if (focused && isTv) OnAirColors.FocusFill else OnAirColors.Obsidian,
        unfocusedContainerColor = OnAirColors.Obsidian,
    )

    Box(
        modifier = modifier
            .then(
                if (focused && isTv) {
                    Modifier
                        .border(3.dp, OnAirColors.Terracotta, RoundedCornerShape(10.dp))
                        .padding(2.dp)
                } else {
                    Modifier
                }
            )
    ) {
        OutlinedTextField(
            value = value,
            onValueChange = onValueChange,
            label = { Text(if (focused && isTv) "▸ $label" else label) },
            placeholder = if (placeholder.isNotBlank()) {
                { Text(placeholder, color = OnAirColors.Muted.copy(alpha = 0.55f)) }
            } else null,
            singleLine = true,
            visualTransformation = visualTransformation,
            keyboardOptions = KeyboardOptions(keyboardType = keyboardType),
            colors = fieldColors,
            modifier = Modifier
                .fillMaxWidth()
                .onFocusChanged { focused = it.isFocused || it.hasFocus },
        )
    }
}

/**
 * Structured Jellyfin URL picker with `http://` | `https://` toggle (defaults to `http://` + `:8096`),
 * Host/IP input, and Port input (`8096` default for `http://`, blank/optional for `https://`).
 */
@Composable
fun StructuredUrlInput(
    title: String,
    value: StructuredServerUrl,
    onValueChange: (StructuredServerUrl) -> Unit,
    hostPlaceholder: String = "192.168.1.50",
    isTv: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val composed = value.compose()

    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(OnAirColors.Obsidian.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
            .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(title, color = OnAirColors.Cream, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
            if (composed.isNotBlank()) {
                Text(
                    text = composed,
                    color = OnAirColors.Amber,
                    fontSize = 11.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }

        // Scheme selector: http:// (default) | https://
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            listOf("http" to "http://", "https" to "https://").forEach { (schemeKey, schemeLabel) ->
                val isSelected = value.scheme.equals(schemeKey, ignoreCase = true)
                OnAirFocusableButton(
                    label = schemeLabel,
                    selected = isSelected,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onClick = {
                        val nextPort = when {
                            schemeKey == "https" && value.port == "8096" -> ""
                            schemeKey == "http" && value.port.isBlank() -> "8096"
                            else -> value.port
                        }
                        onValueChange(value.copy(scheme = schemeKey, port = nextPort))
                    },
                )
            }
        }

        // Host/IP + Port side-by-side
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.Top,
        ) {
            OnAirFocusableTextField(
                value = value.host,
                onValueChange = { typed ->
                    val trimmed = typed.trim()
                    if (trimmed.startsWith("http://", ignoreCase = true) ||
                        trimmed.startsWith("https://", ignoreCase = true)
                    ) {
                        onValueChange(ServerConnectionResolver.parseStructuredUrl(trimmed))
                    } else {
                        onValueChange(value.copy(host = typed))
                    }
                },
                label = "Host or IP",
                placeholder = hostPlaceholder,
                keyboardType = KeyboardType.Uri,
                isTv = isTv,
                modifier = Modifier.weight(2.2f),
            )

            OnAirFocusableTextField(
                value = value.port,
                onValueChange = { typed ->
                    onValueChange(value.copy(port = typed.filter { it.isDigit() }.take(5)))
                },
                label = "Port",
                placeholder = if (value.scheme == "https") "443" else "8096",
                keyboardType = KeyboardType.Number,
                isTv = isTv,
                modifier = Modifier.weight(1f),
            )
        }
    }
}

/**
 * Prominent emerald-accented "New Season Available!" banner shown at the top of Home on BOTH Phone & TV.
 */
@Composable
fun NewSeasonAlertBanner(
    baseUrl: String,
    readyShows: List<WaitingShowItem>,
    isTv: Boolean,
    onRestoreShow: (WaitingShowItem) -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    if (readyShows.isEmpty()) return
    val lead = readyShows.first()
    val extraCount = readyShows.size - 1
    val poster = JellyfinApiClient.posterUrl(baseUrl, lead.seriesId, lead.imageTag, 220)

    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(OnAirColors.EmeraldSurface, RoundedCornerShape(12.dp))
            .border(1.5.dp, OnAirColors.Emerald.copy(alpha = 0.72f), RoundedCornerShape(12.dp))
            .padding(
                horizontal = if (isTv) 14.dp else 14.dp,
                vertical = if (isTv) 8.dp else 14.dp,
            ),
        verticalArrangement = Arrangement.spacedBy(if (isTv) 6.dp else 10.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(if (isTv) 10.dp else 12.dp),
        ) {
            if (poster != null) {
                Box(
                    modifier = Modifier
                        .width(if (isTv) 32.dp else 44.dp)
                        .aspectRatio(2f / 3f)
                        .clip(RoundedCornerShape(5.dp))
                        .background(OnAirColors.Obsidian)
                ) {
                    AsyncImage(
                        model = poster,
                        contentDescription = lead.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                }
            }

            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(if (isTv) 1.dp else 3.dp)) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Box(
                        modifier = Modifier
                            .size(if (isTv) 7.dp else 8.dp)
                            .background(OnAirColors.Emerald, CircleShape)
                    )
                    Text(
                        text = if (extraCount > 0) "NEW SEASONS AVAILABLE (${readyShows.size})" else "NEW SEASON AVAILABLE!",
                        color = OnAirColors.Emerald,
                        fontSize = if (isTv) 10.sp else 11.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 0.8.sp,
                    )
                }

                val headline = if (extraCount > 0) {
                    "${lead.title} + $extraCount more returned"
                } else {
                    lead.title
                }
                val epCode = lead.displayEpisodeCode
                if (isTv) {
                    Text(
                        text = if (!epCode.isNullOrBlank()) "$headline · $epCode ready" else "$headline · New episode ready",
                        color = OnAirColors.Cream,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                } else {
                    Text(
                        text = headline,
                        color = OnAirColors.Cream,
                        fontSize = 15.sp,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )

                    val epDetail = buildString {
                        if (!epCode.isNullOrBlank()) {
                            append("$epCode is ready in your library")
                        } else {
                            append("A new episode is ready to watch")
                        }
                        if (extraCount > 0) {
                            val others = readyShows.drop(1).joinToString(", ") { it.title }
                            append(" · Also: $others")
                        }
                    }
                    Text(
                        text = epDetail,
                        color = OnAirColors.Cream.copy(alpha = 0.8f),
                        fontSize = 12.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            if (isTv) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OnAirFocusableButton(
                        label = "Restore",
                        primary = true,
                        accentColor = OnAirColors.SageGreen,
                        isTv = true,
                        onClick = { onRestoreShow(lead) },
                    )
                    OnAirFocusableButton(
                        label = "Dismiss",
                        isTv = true,
                        onClick = onDismiss,
                    )
                }
            }
        }

        if (!isTv) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OnAirFocusableButton(
                    label = "Restore to Schedule",
                    primary = true,
                    accentColor = OnAirColors.SageGreen,
                    isTv = false,
                    modifier = Modifier.weight(1.4f),
                    onClick = { onRestoreShow(lead) },
                )
                OnAirFocusableButton(
                    label = "Dismiss",
                    isTv = false,
                    modifier = Modifier.weight(0.8f),
                    onClick = onDismiss,
                )
            }
        }
    }
}

/**
 * Lightweight cached dominant-color extractor for poster bitmaps so watch-progress line bars
 * match each poster's palette while remaining bright enough against dark card edges.
 */
object PosterColorExtractor {
    private val cache = android.util.LruCache<String, Color>(96)

    fun peek(url: String?): Color? = if (url.isNullOrBlank()) null else cache.get(url)

    fun extractFromDrawable(url: String?, drawable: android.graphics.drawable.Drawable?): Color? {
        if (url.isNullOrBlank() || drawable == null) return null
        cache.get(url)?.let { return it }
        val rawBitmap = (drawable as? android.graphics.drawable.BitmapDrawable)?.bitmap ?: return null
        return runCatching {
            val scaled = android.graphics.Bitmap.createScaledBitmap(rawBitmap, 16, 24, true)
            val color = extractFromBitmap(scaled)
            if (scaled !== rawBitmap) scaled.recycle()
            if (color != null) cache.put(url, color)
            color
        }.getOrNull()
    }

    private fun extractFromBitmap(bmp: android.graphics.Bitmap): Color? {
        val weights = FloatArray(24)
        val sumR = FloatArray(24)
        val sumG = FloatArray(24)
        val sumB = FloatArray(24)
        val hsv = FloatArray(3)
        var totR = 0f
        var totG = 0f
        var totB = 0f
        var totCount = 0

        for (y in 0 until bmp.height) {
            for (x in 0 until bmp.width) {
                val px = bmp.getPixel(x, y)
                if (android.graphics.Color.alpha(px) < 180) continue
                val r = android.graphics.Color.red(px)
                val g = android.graphics.Color.green(px)
                val b = android.graphics.Color.blue(px)
                android.graphics.Color.RGBToHSV(r, g, b, hsv)
                val v = hsv[2]
                if (v < 0.12f) continue
                totR += r
                totG += g
                totB += b
                totCount++
                val s = hsv[1]
                if (s < 0.16f) continue
                val idx = ((hsv[0] / 360f) * 24f).toInt().coerceIn(0, 23)
                val w = (0.35f + s * 1.4f) * (0.4f + v * 0.6f)
                weights[idx] += w
                sumR[idx] += r * w
                sumG[idx] += g * w
                sumB[idx] += b * w
            }
        }

        var bestIdx = -1
        var bestW = 0f
        for (i in 0 until 24) {
            if (weights[i] > bestW) {
                bestW = weights[i]
                bestIdx = i
            }
        }

        val r: Int
        val g: Int
        val b: Int
        if (bestIdx >= 0 && bestW > 0f) {
            r = (sumR[bestIdx] / bestW).toInt().coerceIn(0, 255)
            g = (sumG[bestIdx] / bestW).toInt().coerceIn(0, 255)
            b = (sumB[bestIdx] / bestW).toInt().coerceIn(0, 255)
        } else if (totCount > 0) {
            r = (totR / totCount).toInt().coerceIn(0, 255)
            g = (totG / totCount).toInt().coerceIn(0, 255)
            b = (totB / totCount).toInt().coerceIn(0, 255)
        } else {
            return null
        }

        android.graphics.Color.RGBToHSV(r, g, b, hsv)
        hsv[1] = if (hsv[1] > 0.10f) hsv[1].coerceIn(0.45f, 0.90f) else hsv[1]
        hsv[2] = hsv[2].coerceIn(0.68f, 0.94f)
        return Color(android.graphics.Color.HSVToColor(hsv))
    }
}

/**
 * In-App Update banner shown on Home & Settings (Phone & TV) when a newer GitHub release APK is available.
 */
@Composable
fun AppUpdateBanner(
    update: AppUpdateInfo,
    downloadProgress: Int?,
    isTv: Boolean,
    onDownloadAndInstall: () -> Unit,
    onDismiss: (() -> Unit)? = null,
    serverPluginVersion: String? = null,
    isReadyToInstall: Boolean = false,
    modifier: Modifier = Modifier,
) {
    val requiresServerUpdate = dev.onair.data.UpdateChecker.needsServerPluginUpdate(
        update.minServerPluginVersion,
        serverPluginVersion,
    )
    val accentColor = if (isReadyToInstall && downloadProgress == null) OnAirColors.SageGreen else OnAirColors.Amber
    val actionLabel = when {
        downloadProgress != null -> "Downloading $downloadProgress%"
        isReadyToInstall -> "Install Update"
        else -> "Download & Install"
    }
    val actionAccent = if (isReadyToInstall && downloadProgress == null) OnAirColors.SageGreen else OnAirColors.Terracotta
    Column(
        modifier = modifier
            .fillMaxWidth()
            .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
            .border(1.5.dp, accentColor.copy(alpha = 0.72f), RoundedCornerShape(12.dp))
            .padding(horizontal = if (isTv) 14.dp else 12.dp, vertical = if (isTv) 10.dp else 12.dp),
        verticalArrangement = Arrangement.spacedBy(if (isTv) 6.dp else 8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = if (isReadyToInstall && downloadProgress == null) {
                        "Update Ready to Install (v${update.versionName})"
                    } else {
                        "Update Available (v${update.versionName})"
                    },
                    color = accentColor,
                    fontSize = if (isTv) 15.sp else 14.sp,
                    fontWeight = FontWeight.Bold,
                )
                val sizeMb = if (update.assetSizeBytes > 0L) {
                    " · %.1f MB".format(update.assetSizeBytes / (1024.0 * 1024.0))
                } else ""
                Text(
                    text = when {
                        downloadProgress != null ->
                            "Downloading OnAir-Android.apk ($downloadProgress%)… Safe to leave screen."
                        isReadyToInstall ->
                            "Downloaded and ready to install — tap Install Update to apply v${update.versionName}."
                        requiresServerUpdate && !update.minServerPluginVersion.isNullOrBlank() ->
                            "New On Air release ready$sizeMb · Also requires On Air server plugin v${update.minServerPluginVersion}+ in Jellyfin Dashboard → Plugins."
                        else ->
                            "New On Air release ready$sizeMb · Client-only update (no server restart needed)."
                    },
                    color = OnAirColors.Cream.copy(alpha = 0.85f),
                    fontSize = 12.sp,
                )
            }

            if (isTv) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OnAirFocusableButton(
                        label = actionLabel,
                        primary = true,
                        accentColor = actionAccent,
                        enabled = downloadProgress == null,
                        isTv = true,
                        onClick = onDownloadAndInstall,
                    )
                    if (onDismiss != null) {
                        OnAirFocusableButton(
                            label = "Dismiss",
                            isTv = true,
                            onClick = onDismiss,
                        )
                    }
                }
            }
        }

        if (downloadProgress != null) {
            LinearProgressIndicator(
                progress = { (downloadProgress / 100f).coerceIn(0f, 1f) },
                color = OnAirColors.Terracotta,
                trackColor = OnAirColors.SurfaceElevated,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(4.dp)
                    .clip(RoundedCornerShape(999.dp)),
            )
        }

        if (!isTv) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OnAirFocusableButton(
                    label = actionLabel,
                    primary = true,
                    accentColor = actionAccent,
                    enabled = downloadProgress == null,
                    isTv = false,
                    modifier = Modifier.weight(1.4f),
                    onClick = onDownloadAndInstall,
                )
                if (onDismiss != null) {
                    OnAirFocusableButton(
                        label = "Dismiss",
                        isTv = false,
                        modifier = Modifier.weight(0.8f),
                        onClick = onDismiss,
                    )
                }
            }
        }
    }
}

/**
 * Shown ONLY when the connected Jellyfin server plugin is strictly older than this app's
 * [dev.onair.data.UpdateChecker.MIN_REQUIRED_SERVER_PLUGIN_VERSION].
 */
@Composable
fun ServerPluginUpdateBanner(
    serverVersion: String,
    requiredVersion: String,
    isTv: Boolean,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
            .border(1.5.dp, OnAirColors.Terracotta.copy(alpha = 0.72f), RoundedCornerShape(12.dp))
            .padding(if (isTv) 14.dp else 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = "Jellyfin Server Plugin Update Required",
                color = OnAirColors.Terracotta,
                fontSize = if (isTv) 15.sp else 14.sp,
                fontWeight = FontWeight.Bold,
            )
            Text(
                text = "Server is on v$serverVersion, while this app needs v$requiredVersion+. Update On Air in Jellyfin Dashboard → Plugins and restart Jellyfin.",
                color = OnAirColors.Cream.copy(alpha = 0.85f),
                fontSize = 12.sp,
            )
        }
        OnAirFocusableButton(
            label = "Dismiss",
            isTv = isTv,
            onClick = onDismiss,
        )
    }
}
