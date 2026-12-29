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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AutoFixHigh
import androidx.compose.material.icons.filled.ExpandLess
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.PlayCircleFilled
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.BuildConfig
import dev.onair.data.ConnectionKind
import dev.onair.data.JellyfinApiClient
import dev.onair.data.LanguageOption
import dev.onair.data.LanguagePrefs
import dev.onair.data.PlaybackMode
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfile
import dev.onair.data.ServerProfileSlot
import dev.onair.playback.DetectedClientOption
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.playback.PlayerCategory
import dev.onair.ui.theme.OnAirColors

@Composable
fun SettingsScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onUpdatePlayback: (mode: PlaybackMode, preferredClientId: String, externalPackage: String) -> Unit,
    onUpdateLanguagePrefs: (preferredAudioLanguage: String, preferredSubtitleLanguage: String) -> Unit = { _, _ -> },
    onRefreshPlayers: () -> Unit = {},
    onOpenPlayerWizard: () -> Unit,
    onSwitchUserProfile: (profileKey: String) -> Unit,
    onAddUser: () -> Unit,
    onSwitchServerProfile: (ServerProfileSlot) -> Unit,
    onUpdateServerUrls: (localUrl: String, remoteUrl: String) -> Unit,
    onForceHomeConnection: () -> Unit = {},
    onSignOut: () -> Unit,
    onCheckUpdates: () -> Unit,
    onDownloadUpdate: () -> Unit,
) {
    val activeSlot = state.session.activeProfileSlot
    var showAudioPicker by remember { mutableStateOf(false) }
    var showSubtitlePicker by remember { mutableStateOf(false) }
    var localStructured by remember(activeSlot, state.session.localUrl) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(state.session.localUrl))
    }
    var remoteStructured by remember(activeSlot, state.session.tailscaleUrl) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(state.session.tailscaleUrl))
    }

    // Platform-filtered catalog: NEVER show TV-only apps (Wholphin, etc.) on Android Phone
    val deviceCatalog = remember(state.detectedClients, isTv) {
        state.detectedClients.filter { if (isTv) it.descriptor.supportedOnTv else it.descriptor.supportedOnPhone }
    }
    val tvClients = remember(deviceCatalog) {
        deviceCatalog.filter { it.descriptor.category == PlayerCategory.JELLYFIN_CLIENT }
    }
    val externalPlayers = remember(deviceCatalog) {
        deviceCatalog.filter { it.descriptor.category == PlayerCategory.EXTERNAL_VIDEO }
    }
    val installedExternalCount = remember(deviceCatalog) {
        deviceCatalog.count { it.isInstalled }
    }

    val isBuiltInMpvSelected = state.session.playbackMode == PlaybackMode.INTEGRATED_MPV
    val isBuiltInExoSelected = state.session.playbackMode == PlaybackMode.INTEGRATED
    val isBuiltInSelected = isBuiltInMpvSelected || isBuiltInExoSelected
    // Collapse external player list when Built-in Seamless Player is active so active choice is crystal-clear!
    var showExternalList by remember(isBuiltInSelected) { mutableStateOf(!isBuiltInSelected) }

    val activePlayerSummary = remember(state.session, deviceCatalog) {
        resolveActivePlayerSummary(state.session, deviceCatalog)
    }

    val hasSecondServer = state.session.remoteProfile.isAuthenticated || activeSlot == ServerProfileSlot.REMOTE

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = if (isTv) 48.dp else 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // --- 1. App Updates (Top of Settings for quick access) ---
        SectionHeader("App Updates")

        if (state.availableUpdate != null) {
            AppUpdateBanner(
                update = state.availableUpdate,
                downloadProgress = state.updateDownloadProgress,
                isTv = isTv,
                onDownloadAndInstall = onDownloadUpdate,
                serverPluginVersion = state.serverPluginVersion,
                isReadyToInstall = state.isUpdateReadyToInstall,
            )
        }

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(12.dp))
                .padding(14.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text = "On Air for Android v${BuildConfig.VERSION_NAME}",
                    color = OnAirColors.Cream,
                    fontSize = 14.sp,
                    fontWeight = FontWeight.SemiBold,
                )
                Text(
                    text = if (state.availableUpdate != null) {
                        "v${state.availableUpdate.versionName} is ready to install"
                    } else {
                        "Checks GitHub releases for direct APK updates"
                    },
                    color = OnAirColors.Muted,
                    fontSize = 12.sp,
                )
            }
            OnAirFocusableButton(
                label = if (state.isCheckingUpdate) "Checking…" else "Check for Updates",
                enabled = !state.isCheckingUpdate,
                isTv = isTv,
                onClick = onCheckUpdates,
            )
        }

        // --- 2. Playback Section with Bold "Active Player" Banner ---
        SectionHeader("Playback")

        // Bold Active Player Banner
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Terracotta.copy(alpha = 0.14f), RoundedCornerShape(14.dp))
                .border(1.5.dp, OnAirColors.Terracotta.copy(alpha = 0.72f), RoundedCornerShape(14.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(
                    imageVector = Icons.Default.PlayCircleFilled,
                    contentDescription = null,
                    tint = OnAirColors.Terracotta,
                    modifier = Modifier.size(30.dp),
                )
                Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Text(
                            text = "Active Player: ${activePlayerSummary.name}",
                            color = OnAirColors.Cream,
                            fontSize = if (isTv) 17.sp else 16.sp,
                            fontWeight = FontWeight.Bold,
                        )
                    }
                    Text(
                        text = activePlayerSummary.detail,
                        color = OnAirColors.Cream.copy(alpha = 0.78f),
                        fontSize = 12.sp,
                        lineHeight = 17.sp,
                    )
                }
                Text(
                    text = activePlayerSummary.badge,
                    color = activePlayerSummary.badgeColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.Bold,
                    modifier = Modifier
                        .background(activePlayerSummary.badgeColor.copy(alpha = 0.18f), RoundedCornerShape(999.dp))
                        .border(1.dp, activePlayerSummary.badgeColor.copy(alpha = 0.5f), RoundedCornerShape(999.dp))
                        .padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }

            if (isTv) {
                TvFocusButton(
                    label = "Run Player Setup Wizard",
                    icon = Icons.Default.AutoFixHigh,
                    onClick = onOpenPlayerWizard,
                )
            } else {
                OnAirFocusableButton(
                    label = "Run Player Setup Wizard",
                    isTv = false,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = onOpenPlayerWizard,
                )
            }
        }

        // Built-in MPV Player (Direct Play — Recommended for MKV/HDR/DTS/ASS inside On Air)
        TvFocusableOptionCard(
            title = "Built-in MPV Player (Direct Play)",
            subtitle = "Embedded libmpv inside On Air — direct-plays MKV, 4K HDR/Dolby Vision, DTS/TrueHD & ASS subtitles with zero transcoding and live Jellyfin resume sync.",
            badgeText = if (isBuiltInMpvSelected) "Active" else "Recommended",
            badgeColor = if (isBuiltInMpvSelected) OnAirColors.SageGreen else OnAirColors.Terracotta,
            selected = isBuiltInMpvSelected,
            isTv = isTv,
            onClick = {
                onUpdatePlayback(PlaybackMode.INTEGRATED_MPV, "", "")
                showExternalList = false
            },
        )

        // Built-in ExoPlayer (Media3) Card
        TvFocusableOptionCard(
            title = "Built-in Seamless Player (ExoPlayer)",
            subtitle = "AndroidX Media3 player with customizable subtitle size, color, border & background, H.264 transcode fallback, and live Jellyfin resume sync.",
            badgeText = if (isBuiltInExoSelected) "Active" else "Built-in",
            badgeColor = if (isBuiltInExoSelected) OnAirColors.SageGreen else OnAirColors.Muted,
            selected = isBuiltInExoSelected,
            isTv = isTv,
            onClick = {
                onUpdatePlayback(PlaybackMode.INTEGRATED, "", "")
                showExternalList = false
            },
        )

        // Visually separated External Player Section: collapsed toggle when Built-in is selected!
        if (isBuiltInSelected && !showExternalList) {
            ExternalPlayersToggleRow(
                installedCount = installedExternalCount,
                expanded = false,
                isTv = isTv,
                onClick = { showExternalList = true },
            )
        } else {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Obsidian.copy(alpha = 0.55f), RoundedCornerShape(14.dp))
                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(14.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = if (isTv) "External Players (Recommended for TV)" else "External Direct-Stream Players",
                            color = OnAirColors.Cream,
                            fontSize = 14.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = "$installedExternalCount installed on this device · Direct-play MKV, HDR & subtitles with resume sync",
                            color = OnAirColors.Muted,
                            fontSize = 11.sp,
                        )
                    }
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        ExternalPlayersToggleChip(
                            label = "Re-scan",
                            isTv = isTv,
                            onClick = onRefreshPlayers,
                        )
                        if (isBuiltInSelected) {
                            ExternalPlayersToggleChip(
                                label = "Hide",
                                isTv = isTv,
                                onClick = { showExternalList = false },
                            )
                        }
                    }
                }

                // Android TV Native Client (Wholphin — TV ONLY, never shown on Phone!)
                if (isTv && tvClients.isNotEmpty()) {
                    tvClients.forEach { opt ->
                        val desc = opt.descriptor
                        val isSelected = state.session.playbackMode == PlaybackMode.WHOLPHIN ||
                            (state.session.playbackMode == PlaybackMode.JELLYFIN_CLIENT && state.session.preferredClientId == desc.id)
                        val subText = if (opt.isInstalled) desc.description else "${desc.description}\n${desc.installHint}"
                        TvFocusableOptionCard(
                            title = desc.displayName,
                            subtitle = subText,
                            badgeText = if (opt.isInstalled) "Installed · TV Default" else "Not installed",
                            badgeColor = if (opt.isInstalled) OnAirColors.SageGreen else OnAirColors.Amber,
                            selected = isSelected,
                            isTv = true,
                            onClick = {
                                onUpdatePlayback(PlaybackMode.WHOLPHIN, desc.id, opt.installedPackage.orEmpty())
                            },
                        )
                    }
                }

                // Direct-Stream External Video Players (mpv, VLC, Nova, Just Player, MX on Phone)
                val settingsContext = LocalContext.current
                externalPlayers.forEach { opt ->
                    val desc = opt.descriptor
                    val pkg = opt.installedPackage ?: desc.packages.first()
                    val isSelected = state.session.playbackMode == PlaybackMode.EXTERNAL &&
                        state.session.externalPlayerPackage == pkg
                    val subText = if (opt.isInstalled) desc.description else "${desc.description}\n${desc.installHint}"

                    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        TvFocusableOptionCard(
                            title = desc.displayName,
                            subtitle = subText,
                            badgeText = if (opt.isInstalled) "Installed" else "Play Store →",
                            badgeColor = if (opt.isInstalled) OnAirColors.SageGreen else OnAirColors.Amber,
                            selected = isSelected,
                            isTv = isTv,
                            onClick = {
                                if (!isTv && !opt.isInstalled) {
                                    ExternalPlayerLauncher.openInstallPage(settingsContext, desc)
                                } else {
                                    onUpdatePlayback(PlaybackMode.EXTERNAL, desc.id, pkg)
                                }
                            },
                        )
                        if (!isTv && !opt.isInstalled) {
                            OnAirFocusableButton(
                                label = "Install ${desc.displayName} on Play Store ↗",
                                isTv = false,
                                modifier = Modifier.fillMaxWidth(),
                                onClick = { ExternalPlayerLauncher.openInstallPage(settingsContext, desc) },
                            )
                        }
                    }
                }

                // System Chooser fallback
                TvFocusableOptionCard(
                    title = "Android System Chooser",
                    subtitle = "Ask Android which installed video player to open for each direct stream.",
                    badgeText = "Any app",
                    badgeColor = OnAirColors.Muted,
                    selected = state.session.playbackMode == PlaybackMode.EXTERNAL && state.session.externalPlayerPackage.isBlank(),
                    isTv = isTv,
                    onClick = { onUpdatePlayback(PlaybackMode.EXTERNAL, "", "") },
                )

                Text(
                    text = ExternalPlayerLauncher.UNSUPPORTED_CLIENTS_EXPLAINER,
                    color = OnAirColors.Muted,
                    fontSize = 11.sp,
                    lineHeight = 16.sp,
                )
            }
        }

        // --- 2b. Default Audio & Subtitle Tracks (synced with Jellyfin server) ---
        Spacer(Modifier.height(4.dp))
        SectionHeader("Default Audio & Subtitle Tracks")

        TvFocusableOptionCard(
            title = "Default Audio Track",
            subtitle = "Applied automatically in Built-in MPV & ExoPlayer and synced across your devices.",
            badgeText = LanguagePrefs.audioLabel(state.session.preferredAudioLanguage),
            badgeColor = OnAirColors.Amber,
            selected = false,
            isTv = isTv,
            onClick = { showAudioPicker = true },
        )

        TvFocusableOptionCard(
            title = "Default Subtitle Track",
            subtitle = "Auto-select subtitles in this language, or keep them off by default.",
            badgeText = LanguagePrefs.subtitleLabel(state.session.preferredSubtitleLanguage),
            badgeColor = if (LanguagePrefs.normalizeSubtitleCode(state.session.preferredSubtitleLanguage) == LanguagePrefs.SUBTITLE_OFF) {
                OnAirColors.Muted
            } else {
                OnAirColors.SageGreen
            },
            selected = false,
            isTv = isTv,
            onClick = { showSubtitlePicker = true },
        )

        if (showAudioPicker) {
            LanguagePickerDialog(
                title = "Default Audio Track",
                options = LanguagePrefs.AUDIO_LANGUAGE_OPTIONS,
                selectedCode = LanguagePrefs.normalizeAudioCode(state.session.preferredAudioLanguage),
                isTv = isTv,
                onSelect = { code ->
                    showAudioPicker = false
                    onUpdateLanguagePrefs(code, state.session.preferredSubtitleLanguage)
                },
                onDismiss = { showAudioPicker = false },
            )
        }

        if (showSubtitlePicker) {
            LanguagePickerDialog(
                title = "Default Subtitle Track",
                options = LanguagePrefs.SUBTITLE_LANGUAGE_OPTIONS,
                selectedCode = LanguagePrefs.normalizeSubtitleCode(state.session.preferredSubtitleLanguage),
                isTv = isTv,
                onSelect = { code ->
                    showSubtitlePicker = false
                    onUpdateLanguagePrefs(state.session.preferredAudioLanguage, code)
                },
                onDismiss = { showSubtitlePicker = false },
            )
        }

        // --- 3. User Profiles & Jellyfin Server Connection ---
        Spacer(Modifier.height(4.dp))
        SectionHeader("Profiles & Server Connection")

        // Saved User Profiles Card (1-tap switching with Jellyfin avatars)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(12.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    val activeAvatar = JellyfinApiClient.userAvatarUrl(
                        baseUrl = state.session.activeUrl,
                        userId = state.session.userId,
                        imageTag = state.session.primaryImageTag,
                    )
                    UserAvatarCircle(
                        avatarUrl = activeAvatar,
                        displayName = state.session.username.ifBlank { "User" },
                        size = 40.dp,
                        borderColor = OnAirColors.Terracotta,
                    )
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            text = state.session.username.ifBlank { "Jellyfin User" },
                            color = OnAirColors.Cream,
                            fontSize = 15.sp,
                            fontWeight = FontWeight.Bold,
                        )
                        Text(
                            text = "${state.session.savedUsers.size.coerceAtLeast(1)} saved profile(s) · ${state.session.serverName.ifBlank { "Jellyfin" }}",
                            color = OnAirColors.Muted,
                            fontSize = 12.sp,
                        )
                    }
                }
                OnAirFocusableButton(
                    label = "+ Add User",
                    isTv = isTv,
                    onClick = onAddUser,
                )
            }

            if (state.session.savedUsers.size > 1) {
                state.session.savedUsers.forEach { prof ->
                    val isCurrent = prof.resolvedId().equals(state.session.activeUserKey, ignoreCase = true)
                    val profAvatar = JellyfinApiClient.userAvatarUrl(
                        baseUrl = prof.primaryUrlForDisplay(),
                        userId = prof.userId,
                        imageTag = prof.primaryImageTag,
                    )
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(10.dp))
                            .background(if (isCurrent) OnAirColors.Terracotta.copy(alpha = 0.14f) else OnAirColors.Obsidian.copy(alpha = 0.6f))
                            .border(
                                1.dp,
                                if (isCurrent) OnAirColors.Terracotta.copy(alpha = 0.7f) else OnAirColors.Border,
                                RoundedCornerShape(10.dp),
                            )
                            .clickable(enabled = !isCurrent) { onSwitchUserProfile(prof.resolvedId()) }
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        UserAvatarCircle(avatarUrl = profAvatar, displayName = prof.username, size = 32.dp)
                        Column(modifier = Modifier.weight(1f)) {
                            Text(prof.username.ifBlank { "User" }, color = OnAirColors.Cream, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                            Text(prof.displayServerName(), color = OnAirColors.Muted, fontSize = 11.sp)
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

        // Only show server switcher cards if the user actually configured a second Jellyfin server
        if (hasSecondServer) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                ServerProfileCard(
                    profile = state.session.homeProfile,
                    isActive = activeSlot == ServerProfileSlot.HOME,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onSelect = { onSwitchServerProfile(ServerProfileSlot.HOME) },
                )
                ServerProfileCard(
                    profile = state.session.remoteProfile,
                    isActive = activeSlot == ServerProfileSlot.REMOTE,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onSelect = { onSwitchServerProfile(ServerProfileSlot.REMOTE) },
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(12.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val connText = if (state.session.connectionKind == ConnectionKind.LOCAL) "Home LAN" else "Remote / Tailscale"
            Text(
                text = "${state.session.serverName.ifBlank { "Jellyfin Server" }} · Connected via $connText",
                color = OnAirColors.Cream,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = "Signed in as ${state.session.username.ifBlank { "User" }} · ${state.session.activeUrl}",
                color = OnAirColors.Muted,
                fontSize = 12.sp,
            )

            StructuredUrlInput(
                title = "Home URL (Local LAN)",
                value = localStructured,
                onValueChange = { localStructured = it },
                hostPlaceholder = "192.168.1.50",
                isTv = isTv,
            )

            StructuredUrlInput(
                title = "Remote URL (Tailscale / Public — optional)",
                value = remoteStructured,
                onValueChange = { remoteStructured = it },
                hostPlaceholder = "100.x.y.z or jf.example.com",
                isTv = isTv,
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                OnAirFocusableButton(
                    label = "Test & Save URLs",
                    primary = true,
                    isTv = isTv,
                    modifier = Modifier.weight(1.2f),
                    onClick = { onUpdateServerUrls(localStructured.compose(), remoteStructured.compose()) },
                )
                OnAirFocusableButton(
                    label = "Sign Out (${state.session.username.ifBlank { "User" }})",
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onClick = onSignOut,
                )
            }

            if (state.session.localUrl.isNotBlank() && state.session.connectionKind != ConnectionKind.LOCAL) {
                OnAirFocusableButton(
                    label = "Force Home Server (Local LAN)",
                    primary = true,
                    accentColor = OnAirColors.SageGreen,
                    isTv = isTv,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = onForceHomeConnection,
                )
            }

            if (!hasSecondServer) {
                OnAirFocusableButton(
                    label = "+ Add Second Jellyfin Server",
                    isTv = isTv,
                    modifier = Modifier.fillMaxWidth(),
                    onClick = { onSwitchServerProfile(ServerProfileSlot.REMOTE) },
                )
            }
        }

        Spacer(Modifier.height(28.dp))
    }
}

private data class ActivePlayerSummary(
    val name: String,
    val badge: String,
    val badgeColor: Color,
    val detail: String,
)

private fun resolveActivePlayerSummary(
    session: dev.onair.data.SessionState,
    catalog: List<DetectedClientOption>,
): ActivePlayerSummary {
    return when (session.playbackMode) {
        PlaybackMode.INTEGRATED -> ActivePlayerSummary(
            name = "Built-in Seamless Player",
            badge = "Built-in",
            badgeColor = OnAirColors.SageGreen,
            detail = "Playing inside On Air via ExoPlayer with live subtitle styling and resume sync.",
        )

        PlaybackMode.INTEGRATED_MPV -> ActivePlayerSummary(
            name = "Built-in MPV Player",
            badge = "Direct Play",
            badgeColor = OnAirColors.SageGreen,
            detail = "Embedded libmpv inside On Air — direct-plays MKV/HDR/DTS/ASS with zero transcoding and automatic Jellyfin resume sync.",
        )

        PlaybackMode.WHOLPHIN -> ActivePlayerSummary(
            name = "Wholphin",
            badge = "External TV",
            badgeColor = OnAirColors.Amber,
            detail = "Handing off streams directly to Wholphin via wholphin://play.",
        )

        PlaybackMode.JELLYFIN_CLIENT -> {
            val desc = ExternalPlayerLauncher.descriptorById(session.preferredClientId)
            ActivePlayerSummary(
                name = desc?.displayName ?: "External Client",
                badge = "External",
                badgeColor = OnAirColors.Amber,
                detail = desc?.description ?: "Handing off playback to your selected Jellyfin client.",
            )
        }

        PlaybackMode.EXTERNAL -> {
            val pkg = session.externalPlayerPackage
            val matched = catalog.firstOrNull {
                it.installedPackage == pkg || pkg in it.descriptor.packages || it.descriptor.id == session.preferredClientId
            }
            val name = matched?.descriptor?.displayName
                ?: if (pkg.isBlank()) "Android System Chooser" else pkg
            ActivePlayerSummary(
                name = name,
                badge = "External",
                badgeColor = OnAirColors.Amber,
                detail = if (pkg.isBlank()) {
                    "Prompts Android to choose an installed video player on each stream."
                } else {
                    "Direct-stream handoff to $name with automatic resume sync on return."
                },
            )
        }
    }
}

@Composable
private fun ExternalPlayersToggleRow(
    installedCount: Int,
    expanded: Boolean,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused && isTv) 1.02f else 1f,
        label = "extToggleScale",
    )

    Row(
        modifier = Modifier
            .fillMaxWidth()
            .scale(scale)
            .clip(RoundedCornerShape(12.dp))
            .background(if (focused) OnAirColors.FocusFill else OnAirColors.Surface)
            .border(
                width = if (focused) 2.5.dp else 1.dp,
                color = if (focused) OnAirColors.Terracotta else OnAirColors.Border,
                shape = RoundedCornerShape(12.dp),
            )
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 14.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = "Switch to an external player ($installedCount installed)",
                color = OnAirColors.Cream,
                fontSize = if (isTv) 15.sp else 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = if (isTv) {
                    "Wholphin, mpv-android, VLC, Nova, Just Player & system chooser"
                } else {
                    "mpv-android, VLC, Nova, Just Player, MX Player & system chooser"
                },
                color = OnAirColors.Muted,
                fontSize = 12.sp,
            )
        }
        Icon(
            imageVector = if (expanded) Icons.Default.ExpandLess else Icons.Default.ExpandMore,
            contentDescription = null,
            tint = OnAirColors.Cream,
            modifier = Modifier.size(22.dp),
        )
    }
}

@Composable
private fun ExternalPlayersToggleChip(
    label: String,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (focused) OnAirColors.FocusFill else OnAirColors.SurfaceElevated)
            .border(
                if (focused) 2.dp else 1.dp,
                if (focused) OnAirColors.Terracotta else OnAirColors.Border,
                RoundedCornerShape(8.dp),
            )
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(label, color = OnAirColors.Cream, fontSize = if (isTv) 12.sp else 11.sp, fontWeight = FontWeight.Medium)
        Icon(Icons.Default.ExpandLess, contentDescription = null, tint = OnAirColors.Muted, modifier = Modifier.size(16.dp))
    }
}

@Composable
private fun LanguagePickerDialog(
    title: String,
    options: List<LanguageOption>,
    selectedCode: String,
    isTv: Boolean,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = OnAirColors.Surface,
        titleContentColor = OnAirColors.Cream,
        textContentColor = OnAirColors.Cream,
        title = {
            Text(
                text = title,
                fontWeight = FontWeight.SemiBold,
                fontSize = 18.sp,
                color = OnAirColors.Cream,
            )
        },
        text = {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                options.forEach { opt ->
                    val isSelected = opt.code == selectedCode
                    OnAirFocusableButton(
                        label = if (isSelected) "✓  ${opt.label}" else opt.label,
                        isTv = isTv,
                        primary = isSelected,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { onSelect(opt.code) },
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close", color = OnAirColors.Muted)
            }
        },
    )
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        text = title.uppercase(),
        color = OnAirColors.Muted,
        fontSize = 11.sp,
        fontWeight = FontWeight.Bold,
        letterSpacing = 0.9.sp,
    )
}

@Composable
private fun ServerProfileCard(
    profile: ServerProfile,
    isActive: Boolean,
    isTv: Boolean,
    modifier: Modifier = Modifier,
    onSelect: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(targetValue = if (focused && isTv) 1.03f else 1f, label = "srvCardScale")

    val bg = when {
        focused -> OnAirColors.FocusFill
        isActive -> OnAirColors.Terracotta.copy(alpha = 0.16f)
        else -> OnAirColors.Surface
    }
    val borderWidth = if (focused) 3.dp else if (isActive) 1.5.dp else 1.dp
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        isActive -> OnAirColors.Terracotta.copy(alpha = 0.85f)
        else -> OnAirColors.Border
    }

    Column(
        modifier = modifier
            .scale(scale)
            .clip(RoundedCornerShape(12.dp))
            .background(bg)
            .border(borderWidth, borderColor, RoundedCornerShape(12.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onSelect)
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = (if (focused) "▸ " else "") + if (profile.slot == ServerProfileSlot.HOME) "Primary Server" else "Second Server",
                color = OnAirColors.Cream,
                fontSize = 14.sp,
                fontWeight = FontWeight.Bold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            val badgeText = when {
                isActive -> "Active"
                profile.isAuthenticated -> "Switch"
                else -> "Set up"
            }
            val badgeColor = when {
                isActive -> OnAirColors.SageGreen
                profile.isAuthenticated -> OnAirColors.Amber
                else -> OnAirColors.Muted
            }
            Text(
                text = badgeText,
                color = badgeColor,
                fontSize = 10.sp,
                fontWeight = FontWeight.Bold,
                modifier = Modifier
                    .background(badgeColor.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 8.dp, vertical = 2.dp),
            )
        }
        Text(
            text = if (profile.isAuthenticated) {
                "${profile.serverName.ifBlank { "Jellyfin" }} · ${profile.username}"
            } else {
                "Not signed in yet"
            },
            color = OnAirColors.Cream.copy(alpha = 0.85f),
            fontSize = 12.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            text = profile.primaryUrlForDisplay().ifBlank { "Tap to configure" },
            color = OnAirColors.Muted,
            fontSize = 11.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun TvFocusableOptionCard(
    title: String,
    subtitle: String,
    badgeText: String,
    badgeColor: Color,
    selected: Boolean,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused && isTv) 1.02f else 1f,
        label = "optCardFocusScale",
    )

    val bg = when {
        focused -> OnAirColors.FocusFill
        selected -> OnAirColors.Terracotta.copy(alpha = 0.16f)
        else -> OnAirColors.Surface
    }
    val borderWidth = when {
        focused -> 2.5.dp
        selected -> 1.5.dp
        else -> 1.dp
    }
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.Terracotta.copy(alpha = 0.85f)
        else -> OnAirColors.Border
    }

    Column(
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
        verticalArrangement = Arrangement.spacedBy(5.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            val prefix = buildString {
                if (focused) append("▸ ")
                if (selected) append("● ")
            }
            Text(
                text = "$prefix$title",
                color = OnAirColors.Cream,
                fontSize = if (isTv) 15.sp else 14.sp,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier.weight(1f),
            )
            Box(
                modifier = Modifier
                    .background(badgeColor.copy(alpha = 0.16f), RoundedCornerShape(999.dp))
                    .border(1.dp, badgeColor.copy(alpha = 0.45f), RoundedCornerShape(999.dp))
                    .padding(horizontal = 9.dp, vertical = 3.dp),
            ) {
                Text(
                    text = badgeText,
                    color = badgeColor,
                    fontSize = 11.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }
        }
        Text(
            text = subtitle,
            color = if (focused) OnAirColors.Cream.copy(alpha = 0.85f) else OnAirColors.Muted,
            fontSize = 12.sp,
            lineHeight = 17.sp,
        )
    }
}
