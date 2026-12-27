package dev.onair.ui

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PlayCircleOutline
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material3.Icon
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
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.data.PlaybackMode
import dev.onair.playback.DetectedClientOption
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors

private data class WizardSelection(
    val mode: PlaybackMode,
    val clientId: String,
    val externalPackage: String,
)

/**
 * First-run (and re-openable from Settings) External Player Setup Wizard (v2.2).
 * - Explains why external players (Wholphin on TV; mpv-android / VLC / Nova / Just Player on Phone & TV)
 *   are more reliable for direct-play MKV / HDR / subtitles than the built-in player.
 * - Shows ONLY clients/players supported on THIS device (`isTv = true` vs `isTv = false`).
 * - Auto-preselects the best installed external player (or Built-in with install guidance if none installed).
 */
@Composable
fun SetupWizardScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onRefreshPlayers: () -> Unit,
    onComplete: (mode: PlaybackMode, preferredClientId: String, externalPackage: String) -> Unit,
    onSkip: () -> Unit,
) {
    // Platform-filtered catalog (never shows Wholphin / TV-only apps on Android Phone)
    val deviceCatalog = remember(state.detectedClients, isTv) {
        state.detectedClients.filter { if (isTv) it.descriptor.supportedOnTv else it.descriptor.supportedOnPhone }
    }
    val installedExternal = remember(deviceCatalog) { deviceCatalog.filter { it.isInstalled } }
    val notInstalledRecommended = remember(deviceCatalog) { deviceCatalog.filter { !it.isInstalled }.take(4) }

    val recommendedDefault = remember(deviceCatalog, isTv) {
        val best = ExternalPlayerLauncher.selectDefaultPlaybackChoice(isTv, deviceCatalog)
        WizardSelection(best.mode, best.preferredClientId, best.externalPackage)
    }

    var selection by remember(recommendedDefault) {
        mutableStateOf(
            if (state.session.playerSetupCompleted) {
                WizardSelection(
                    mode = state.session.playbackMode,
                    clientId = state.session.preferredClientId,
                    externalPackage = state.session.externalPlayerPackage,
                )
            } else {
                recommendedDefault
            }
        )
    }

    LaunchedEffect(Unit) {
        onRefreshPlayers()
    }

    if (state.session.playerSetupCompleted) {
        BackHandler(onBack = onSkip)
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(OnAirColors.Obsidian)
            .statusBarsPadding()
            .navigationBarsPadding()
            .padding(horizontal = if (isTv) 52.dp else 18.dp, vertical = if (isTv) 20.dp else 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = if (isTv) 760.dp else 500.dp)
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(16.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(16.dp))
                .verticalScroll(rememberScrollState())
                .padding(if (isTv) 26.dp else 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(3.dp), modifier = Modifier.weight(1f)) {
                    OnAirBrandTitle(fontSize = if (isTv) 26.sp else 22.sp)
                    Text(
                        text = "Choose Your Video Player",
                        color = OnAirColors.Cream,
                        fontSize = if (isTv) 22.sp else 19.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }

                // Re-scan installed apps button
                if (isTv) {
                    TvFocusButton(
                        label = "Re-scan",
                        icon = Icons.Default.Refresh,
                        onClick = onRefreshPlayers,
                    )
                } else {
                    OnAirFocusableButton(
                        label = "Re-scan",
                        isTv = false,
                        onClick = onRefreshPlayers,
                    )
                }
            }

            // Clear Explainer Banner
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Terracotta.copy(alpha = 0.11f), RoundedCornerShape(12.dp))
                    .border(1.dp, OnAirColors.Terracotta.copy(alpha = 0.42f), RoundedCornerShape(12.dp))
                    .padding(14.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.Top,
            ) {
                Icon(
                    imageVector = Icons.Default.Info,
                    contentDescription = null,
                    tint = OnAirColors.Amber,
                    modifier = Modifier.size(20.dp),
                )
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        text = if (isTv) {
                            "Why we recommend an external player on Android TV"
                        } else {
                            "Why we recommend an external player on Android"
                        },
                        color = OnAirColors.Cream,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                    Text(
                        text = if (isTv) {
                            "External players like Wholphin (for native Jellyfin TV handoff), mpv-android, VLC, Nova, and Just Player handle direct-play MKV, HDR/Dolby Vision, frame-rate matching, and ASS/PGS subtitles far more reliably than the built-in player — while still syncing your progress back to Jellyfin."
                        } else {
                            "External players like mpv-android, VLC, Nova Video Player, and Just Player direct-play MKV, HDR, and complex subtitles (ASS/PGS) more reliably than the built-in player — and On Air automatically syncs your resume position back to Jellyfin when you return."
                        },
                        color = OnAirColors.Cream.copy(alpha = 0.82f),
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                }
            }

            // Installed External Players (auto-detected for THIS device)
            if (installedExternal.isNotEmpty()) {
                Text(
                    text = "DETECTED ON THIS DEVICE (${installedExternal.size})",
                    color = OnAirColors.SageGreen,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 0.8.sp,
                )

                installedExternal.forEachIndexed { index, opt ->
                    val target = optionToSelection(opt)
                    val isSelected = selection == target
                    WizardPlayerOptionCard(
                        title = opt.descriptor.displayName,
                        subtitle = opt.descriptor.description,
                        badge = if (index == 0) "Recommended · Installed" else "Installed",
                        badgeColor = OnAirColors.SageGreen,
                        selected = isSelected,
                        isTv = isTv,
                        onClick = { selection = target },
                    )
                }
            } else {
                // Clear "Install recommended player" guidance when none installed
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(OnAirColors.Obsidian.copy(alpha = 0.72f), RoundedCornerShape(12.dp))
                        .border(1.dp, OnAirColors.Amber.copy(alpha = 0.45f), RoundedCornerShape(12.dp))
                        .padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    Text(
                        text = "No external players detected yet — Install a recommended player",
                        color = OnAirColors.Amber,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Bold,
                    )
                    Text(
                        text = if (isTv) {
                            "For the best TV experience, install Wholphin (GitHub: damontecres/Wholphin), mpv-android, VLC, Nova Video Player, or Just Player, then tap Re-scan — or continue with Built-in Seamless Player now and switch anytime in Settings."
                        } else {
                            "For the most reliable MKV/HDR/subtitle playback, install mpv-android, VLC, Nova Video Player, or Just Player from Play Store / GitHub, then tap Re-scan — or continue with Built-in Seamless Player now and switch anytime in Settings."
                        },
                        color = OnAirColors.Muted,
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                    val wizardContext = LocalContext.current
                    notInstalledRecommended.forEach { opt ->
                        if (!isTv) {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(OnAirColors.Surface)
                                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(8.dp))
                                    .clickable { ExternalPlayerLauncher.openInstallPage(wizardContext, opt.descriptor) }
                                    .padding(horizontal = 10.dp, vertical = 8.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = opt.descriptor.displayName,
                                    color = OnAirColors.Cream,
                                    fontSize = 12.sp,
                                    fontWeight = FontWeight.SemiBold,
                                )
                                Text(
                                    text = "Play Store ↗",
                                    color = OnAirColors.Amber,
                                    fontSize = 11.sp,
                                    fontWeight = FontWeight.Bold,
                                )
                            }
                        } else {
                            Text(
                                text = "• ${opt.descriptor.displayName} — ${opt.descriptor.installHint}",
                                color = OnAirColors.Cream.copy(alpha = 0.82f),
                                fontSize = 11.sp,
                            )
                        }
                    }
                }
            }

            // Built-in Seamless Player option
            Text(
                text = "BUILT-IN PLAYER",
                color = OnAirColors.Muted,
                fontSize = 11.sp,
                fontWeight = FontWeight.Bold,
                letterSpacing = 0.8.sp,
            )

            WizardPlayerOptionCard(
                title = "Built-in MPV Player (Direct Play)",
                subtitle = "Embedded libmpv right inside On Air — direct-plays MKV, HDR, DTS/TrueHD & ASS subtitles with zero server transcoding and automatic Jellyfin resume sync.",
                badge = if (selection.mode == PlaybackMode.INTEGRATED_MPV) "Selected" else "Built-in Direct Play",
                badgeColor = if (selection.mode == PlaybackMode.INTEGRATED_MPV) OnAirColors.SageGreen else OnAirColors.Terracotta,
                selected = selection.mode == PlaybackMode.INTEGRATED_MPV,
                isTv = isTv,
                onClick = { selection = WizardSelection(PlaybackMode.INTEGRATED_MPV, "", "") },
            )

            WizardPlayerOptionCard(
                title = "Built-in Seamless Player (ExoPlayer)",
                subtitle = "Zero extra apps required. Plays directly inside On Air with customizable subtitle size, color, border & background, and live Jellyfin resume sync.",
                badge = if (installedExternal.isEmpty()) "Selected" else "Fallback",
                badgeColor = if (installedExternal.isEmpty()) OnAirColors.SageGreen else OnAirColors.Muted,
                selected = selection.mode == PlaybackMode.INTEGRATED,
                isTv = isTv,
                onClick = { selection = WizardSelection(PlaybackMode.INTEGRATED, "", "") },
            )

            // Honest compatibility footnote
            Text(
                text = ExternalPlayerLauncher.UNSUPPORTED_CLIENTS_EXPLAINER,
                color = OnAirColors.Muted,
                fontSize = 11.sp,
                lineHeight = 16.sp,
            )

            // Action buttons (1-click Continue!)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                if (state.session.playerSetupCompleted) {
                    if (isTv) {
                        TvFocusButton(
                            label = "Cancel",
                            modifier = Modifier.weight(0.8f),
                            onClick = onSkip,
                        )
                    } else {
                        OnAirFocusableButton(
                            label = "Cancel",
                            isTv = false,
                            modifier = Modifier.weight(0.8f),
                            onClick = onSkip,
                        )
                    }
                }

                val selectedName = when (selection.mode) {
                    PlaybackMode.INTEGRATED -> "Built-in Player"
                PlaybackMode.INTEGRATED_MPV -> "Built-in MPV Player"
                    else -> ExternalPlayerLauncher.descriptorById(selection.clientId)?.displayName ?: "External Player"
                }

                if (isTv) {
                    TvFocusButton(
                        label = "Continue with $selectedName",
                        icon = Icons.Default.CheckCircle,
                        primary = true,
                        modifier = Modifier.weight(1.5f),
                        onClick = { onComplete(selection.mode, selection.clientId, selection.externalPackage) },
                    )
                } else {
                    OnAirFocusableButton(
                        label = "Continue with $selectedName",
                        primary = true,
                        isTv = false,
                        modifier = Modifier.weight(1.5f),
                        onClick = { onComplete(selection.mode, selection.clientId, selection.externalPackage) },
                    )
                }
            }

            Spacer(Modifier.height(2.dp))
        }
    }
}

private fun optionToSelection(opt: DetectedClientOption): WizardSelection {
    val desc = opt.descriptor
    return if (desc.id == ExternalPlayerLauncher.CLIENT_WHOLPHIN) {
        WizardSelection(
            mode = PlaybackMode.WHOLPHIN,
            clientId = ExternalPlayerLauncher.CLIENT_WHOLPHIN,
            externalPackage = opt.installedPackage.orEmpty(),
        )
    } else {
        WizardSelection(
            mode = PlaybackMode.EXTERNAL,
            clientId = desc.id,
            externalPackage = opt.installedPackage ?: desc.packages.first(),
        )
    }
}

@Composable
private fun WizardPlayerOptionCard(
    title: String,
    subtitle: String,
    badge: String,
    badgeColor: Color,
    selected: Boolean,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused && isTv) 1.02f else 1f,
        label = "wizOptScale",
    )

    val bg = when {
        focused -> OnAirColors.FocusFill
        selected -> OnAirColors.Terracotta.copy(alpha = 0.16f)
        else -> OnAirColors.Obsidian.copy(alpha = 0.65f)
    }
    val borderWidth = if (focused) 2.5.dp else if (selected) 1.5.dp else 1.dp
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.Terracotta.copy(alpha = 0.85f)
        else -> OnAirColors.Border
    }

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .scale(scale)
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .border(borderWidth, borderColor, RoundedCornerShape(12.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Icon(
            imageVector = if (selected) Icons.Default.CheckCircle else Icons.Default.PlayCircleOutline,
            contentDescription = null,
            tint = if (selected) OnAirColors.Terracotta else OnAirColors.Muted,
            modifier = Modifier.size(22.dp),
        )
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text(
                    text = title,
                    color = OnAirColors.Cream,
                    fontSize = if (isTv) 15.sp else 14.sp,
                    fontWeight = FontWeight.SemiBold,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = badge,
                    color = badgeColor,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .background(badgeColor.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
            Text(
                text = subtitle,
                color = if (focused) OnAirColors.Cream.copy(alpha = 0.85f) else OnAirColors.Muted,
                fontSize = 12.sp,
                lineHeight = 16.sp,
            )
        }
    }
}
