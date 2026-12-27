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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.BuildConfig
import dev.onair.data.ConnectionKind
import dev.onair.data.PlaybackMode
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfile
import dev.onair.data.ServerProfileSlot
import dev.onair.playback.ExternalPlayerLauncher
import dev.onair.playback.PlayerCategory
import dev.onair.ui.theme.OnAirColors

@Composable
fun SettingsScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onUpdatePlayback: (mode: PlaybackMode, preferredClientId: String, externalPackage: String) -> Unit,
    onSwitchServerProfile: (ServerProfileSlot) -> Unit,
    onUpdateServerUrls: (localUrl: String, remoteUrl: String) -> Unit,
    onSignOut: () -> Unit,
    onCheckUpdates: () -> Unit,
    onDownloadUpdate: () -> Unit,
) {
    val activeSlot = state.session.activeProfileSlot
    var localStructured by remember(activeSlot, state.session.localUrl) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(state.session.localUrl))
    }
    var remoteStructured by remember(activeSlot, state.session.tailscaleUrl) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(state.session.tailscaleUrl))
    }

    val jellyfinClients = remember(state.detectedClients, isTv) {
        state.detectedClients
            .filter { it.descriptor.category == PlayerCategory.JELLYFIN_CLIENT }
            .sortedWith(
                compareByDescending<dev.onair.playback.DetectedClientOption> { it.isInstalled }
                    .thenByDescending { if (isTv) it.descriptor.tvRecommended else it.descriptor.phoneRecommended }
            )
    }

    val externalPlayers = remember(state.detectedClients, isTv) {
        state.detectedClients
            .filter { it.descriptor.category == PlayerCategory.EXTERNAL_VIDEO }
            .sortedWith(
                compareByDescending<dev.onair.playback.DetectedClientOption> { it.isInstalled }
                    .thenByDescending { if (isTv) it.descriptor.tvRecommended else it.descriptor.phoneRecommended }
            )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = if (isTv) 48.dp else 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        // --- 1. Updates Banner / Version ---
        if (state.availableUpdate != null) {
            AppUpdateBanner(
                update = state.availableUpdate,
                downloadProgress = state.updateDownloadProgress,
                isTv = isTv,
                onDownloadAndInstall = onDownloadUpdate,
            )
        }

        // --- 2. Playback Engine & Multi-Client Explainer ---
        SectionHeader("Clients & Players")

        // Explainer Card
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(12.dp))
                .padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                text = "How Playback Handoff Works",
                color = OnAirColors.Cream,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = "• Built-in ExoPlayer: Instant playback inside On Air with live subtitle styling, audio/subtitle switching, and automatic Jellyfin progress sync.\n" +
                    "• Jellyfin Clients (Wholphin, Moonfin, Official Jellyfin, Findroid, Streamyfin): On Air hands off directly via native deep links so your favorite client handles HDR/Dolby Vision, frame-rate matching, and sync.\n" +
                    "• External Video Players (mpv, VLC, Nova, Just, MX): On Air sends the direct Jellyfin stream and syncs resume position when you return.",
                color = OnAirColors.Muted,
                fontSize = 12.sp,
                lineHeight = 18.sp,
            )
        }

        // Built-in Seamless ExoPlayer
        TvFocusableOptionCard(
            title = "Built-in Seamless Player (ExoPlayer)",
            subtitle = "Plays directly inside On Air with fast startup buffers, custom subtitle size/color/background, and live Jellyfin resume sync.",
            badgeText = "Built-in",
            badgeColor = OnAirColors.SageGreen,
            selected = state.session.playbackMode == PlaybackMode.INTEGRATED,
            isTv = isTv,
            onClick = { onUpdatePlayback(PlaybackMode.INTEGRATED, "", "") },
        )

        // Jellyfin Clients (Wholphin, Moonfin, Official Jellyfin TV/Mobile, Findroid, Streamyfin)
        SectionHeader(if (isTv) "Jellyfin TV & Mobile Clients (Wholphin Default on TV)" else "Jellyfin Clients")

        jellyfinClients.forEach { opt ->
            val desc = opt.descriptor
            val isSelected = when {
                desc.id == ExternalPlayerLauncher.CLIENT_WHOLPHIN ->
                    state.session.playbackMode == PlaybackMode.WHOLPHIN ||
                        (state.session.playbackMode == PlaybackMode.JELLYFIN_CLIENT && state.session.preferredClientId == desc.id)
                else ->
                    state.session.playbackMode == PlaybackMode.JELLYFIN_CLIENT && state.session.preferredClientId == desc.id
            }

            val badgeText = if (opt.isInstalled) "Installed" else "Not installed"
            val badgeColor = if (opt.isInstalled) OnAirColors.SageGreen else OnAirColors.Amber
            val subText = if (opt.isInstalled) {
                desc.description
            } else {
                "${desc.description}\n${desc.installHint}"
            }

            TvFocusableOptionCard(
                title = desc.displayName,
                subtitle = subText,
                badgeText = badgeText,
                badgeColor = badgeColor,
                selected = isSelected,
                isTv = isTv,
                onClick = {
                    val targetMode = if (desc.id == ExternalPlayerLauncher.CLIENT_WHOLPHIN) {
                        PlaybackMode.WHOLPHIN
                    } else {
                        PlaybackMode.JELLYFIN_CLIENT
                    }
                    onUpdatePlayback(targetMode, desc.id, opt.installedPackage.orEmpty())
                },
            )
        }

        // External Direct-Stream Video Players
        SectionHeader("External Direct-Stream Video Players")

        TvFocusableOptionCard(
            title = "External Player — Android System Chooser",
            subtitle = "Always ask which installed video player app to open for direct stream playback.",
            badgeText = "Any app",
            badgeColor = OnAirColors.Muted,
            selected = state.session.playbackMode == PlaybackMode.EXTERNAL && state.session.externalPlayerPackage.isBlank(),
            isTv = isTv,
            onClick = { onUpdatePlayback(PlaybackMode.EXTERNAL, "", "") },
        )

        externalPlayers.forEach { opt ->
            val desc = opt.descriptor
            val pkg = opt.installedPackage ?: desc.packages.first()
            val isSelected = state.session.playbackMode == PlaybackMode.EXTERNAL &&
                state.session.externalPlayerPackage == pkg
            val subText = if (opt.isInstalled) {
                desc.description
            } else {
                "${desc.description}\n${desc.installHint}"
            }

            TvFocusableOptionCard(
                title = desc.displayName,
                subtitle = subText,
                badgeText = if (opt.isInstalled) "Installed" else "Not installed",
                badgeColor = if (opt.isInstalled) OnAirColors.SageGreen else OnAirColors.Muted,
                selected = isSelected,
                isTv = isTv,
                onClick = { onUpdatePlayback(PlaybackMode.EXTERNAL, desc.id, pkg) },
            )
        }

        // --- 3. Dual Servers (Home & Remote Profiles) ---
        Spacer(Modifier.height(4.dp))
        SectionHeader("Servers (Home LAN & Remote)")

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

        // Active Profile URL Editor (Structured http/https + host + port)
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(12.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            val slotName = if (activeSlot == ServerProfileSlot.HOME) "Home Server" else "Remote Server"
            val connText = if (state.session.connectionKind == ConnectionKind.LOCAL) "Home LAN" else "Remote / Tailscale"
            Text(
                text = "Editing $slotName · Active via $connText",
                color = OnAirColors.Cream,
                fontSize = 14.sp,
                fontWeight = FontWeight.SemiBold,
            )
            Text(
                text = "${state.session.serverName.ifBlank { "Jellyfin" }} (${state.session.username}) · ${state.session.activeUrl}",
                color = OnAirColors.Muted,
                fontSize = 12.sp,
            )

            StructuredUrlInput(
                title = "Local LAN URL (Primary at home)",
                value = localStructured,
                onValueChange = { localStructured = it },
                hostPlaceholder = "192.168.1.50",
                isTv = isTv,
            )

            StructuredUrlInput(
                title = "Remote / Tailscale URL (Automatic failover)",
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
        }

        // --- 4. App Version & Manual Update Check ---
        SectionHeader("About On Air")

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

        Spacer(Modifier.height(28.dp))
    }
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
                text = (if (focused) "▸ " else "") + if (profile.slot == ServerProfileSlot.HOME) "Home Server" else "Remote Server",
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
        targetValue = if (focused && isTv) 1.025f else 1f,
        label = "optCardFocusScale",
    )

    val bg = when {
        focused -> OnAirColors.FocusFill
        selected -> OnAirColors.Terracotta.copy(alpha = 0.16f)
        else -> OnAirColors.Surface
    }
    val borderWidth = when {
        focused -> 3.dp
        selected -> 1.5.dp
        else -> 1.dp
    }
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.Terracotta.copy(alpha = 0.8f)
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
            .padding(16.dp),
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
                fontSize = if (isTv) 16.sp else 15.sp,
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
