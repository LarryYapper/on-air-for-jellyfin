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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Dns
import androidx.compose.material.icons.filled.Refresh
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.scale
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.data.DiscoveredServer
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfileSlot
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors

/**
 * Unified single-form Login screen (v2.2):
 * - Auto-discovers local Jellyfin servers via UDP 7359 on open (tapping fills Home URL).
 * - Shows BOTH Home URL (Local LAN) and optional Remote URL (Tailscale / Public) on the SAME form
 *   so switching tabs never loses typed addresses.
 * - Quick Connect | Password authentication directly below.
 */
@Composable
fun LoginScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onDiscoverServers: () -> Unit,
    onSelectProfileSlot: (ServerProfileSlot) -> Unit,
    onSignInPassword: (slot: ServerProfileSlot, localUrl: String, remoteUrl: String, user: String, pass: String) -> Unit,
    onStartQuickConnect: (slot: ServerProfileSlot, localUrl: String, remoteUrl: String) -> Unit,
) {
    val activeSlot = state.session.activeProfileSlot
    val profile = state.session.profileFor(activeSlot)
    val otherSlot = state.session.otherSlot()
    val otherProfile = state.session.profileFor(otherSlot)

    var localStructured by remember(activeSlot, profile.localUrl) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(profile.localUrl))
    }
    var remoteStructured by remember(activeSlot, profile.remoteUrl) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(profile.remoteUrl))
    }
    var username by rememberSaveable(activeSlot) { mutableStateOf(profile.username) }
    var password by rememberSaveable { mutableStateOf("") }
    // Default to Quick Connect on Android TV (zero password typing with TV remote!)
    var useQuickConnect by rememberSaveable { mutableStateOf(isTv) }

    // Auto-scan the local network for Jellyfin servers as soon as Login opens
    LaunchedEffect(Unit) {
        onDiscoverServers()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(OnAirColors.Obsidian)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = if (isTv) 48.dp else 18.dp, vertical = if (isTv) 20.dp else 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = if (isTv) 820.dp else 480.dp)
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(14.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(14.dp))
                .verticalScroll(rememberScrollState())
                .padding(if (isTv) 24.dp else 18.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            // Header
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    OnAirBrandTitle(fontSize = if (isTv) 28.sp else 24.sp)
                    Text(
                        text = if (otherProfile.isAuthenticated) {
                            "Add a second Jellyfin server (optional)"
                        } else {
                            "Connect to your Jellyfin server — local LAN tried first, remote failover automatic."
                        },
                        color = OnAirColors.Muted,
                        fontSize = 12.sp,
                    )
                }
                if (otherProfile.isAuthenticated) {
                    val backLabel = "← Back to ${otherProfile.displayTitle()}"
                    OnAirFocusableButton(
                        label = backLabel,
                        isTv = isTv,
                        onClick = { onSelectProfileSlot(otherSlot) },
                    )
                }
            }

            // 1. Auto-Discovered Local Servers Strip
            DiscoveredServersStrip(
                servers = state.discoveredServers,
                isScanning = state.isScanningServers,
                selectedAddress = localStructured.compose(),
                isTv = isTv,
                onScanAgain = onDiscoverServers,
                onPickServer = { srv ->
                    localStructured = ServerConnectionResolver.parseStructuredUrl(srv.address)
                },
            )

            // 2. Unified Home URL (Local LAN) + Remote URL (Tailscale / Public — optional)
            if (isTv) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.Top,
                ) {
                    StructuredUrlInput(
                        title = "Home URL (Local LAN)",
                        value = localStructured,
                        onValueChange = { localStructured = it },
                        hostPlaceholder = "192.168.1.50",
                        isTv = true,
                        modifier = Modifier.weight(1f),
                    )
                    StructuredUrlInput(
                        title = "Remote URL (Tailscale / Public — optional)",
                        value = remoteStructured,
                        onValueChange = { remoteStructured = it },
                        hostPlaceholder = "100.x.y.z or jf.example.com",
                        isTv = true,
                        modifier = Modifier.weight(1f),
                    )
                }
            } else {
                StructuredUrlInput(
                    title = "Home URL (Local LAN)",
                    value = localStructured,
                    onValueChange = { localStructured = it },
                    hostPlaceholder = "192.168.1.50",
                    isTv = false,
                )
                StructuredUrlInput(
                    title = "Remote URL (Tailscale / Public — optional)",
                    value = remoteStructured,
                    onValueChange = { remoteStructured = it },
                    hostPlaceholder = "100.x.y.z or jf.example.com",
                    isTv = false,
                )
            }

            // 3. Quick Connect | Password Auth Selector
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OnAirFocusableButton(
                    label = "Quick Connect",
                    selected = useQuickConnect,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onClick = { useQuickConnect = true },
                )
                OnAirFocusableButton(
                    label = "Password",
                    selected = !useQuickConnect,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onClick = { useQuickConnect = false },
                )
            }

            val composedLocal = localStructured.compose()
            val composedRemote = remoteStructured.compose()

            if (useQuickConnect) {
                if (!state.quickConnectCode.isNullOrBlank()) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(OnAirColors.Obsidian, RoundedCornerShape(10.dp))
                            .border(1.5.dp, OnAirColors.Terracotta.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
                            .padding(16.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Text(
                            text = state.quickConnectCode,
                            color = OnAirColors.Cream,
                            fontSize = 36.sp,
                            fontWeight = FontWeight.Bold,
                            fontFamily = FontFamily.Monospace,
                            letterSpacing = 6.sp,
                            textAlign = TextAlign.Center,
                        )
                        if (!state.quickConnectStatus.isNullOrBlank()) {
                            Text(
                                text = state.quickConnectStatus,
                                color = OnAirColors.Muted,
                                fontSize = 12.sp,
                                textAlign = TextAlign.Center,
                            )
                        }
                    }
                } else {
                    Text(
                        text = "Generates a 6-digit code to approve in Jellyfin → Profile → Quick Connect.",
                        color = OnAirColors.Muted,
                        fontSize = 12.sp,
                    )
                }

                if (state.isLoading) {
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = OnAirColors.Terracotta, strokeWidth = 2.5.dp)
                    }
                } else {
                    OnAirFocusableButton(
                        label = if (state.quickConnectCode.isNullOrBlank()) "Get Quick Connect Code" else "Generate New Code",
                        primary = true,
                        isTv = isTv,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { onStartQuickConnect(activeSlot, composedLocal, composedRemote) },
                    )
                }
            } else {
                if (isTv) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        OnAirFocusableTextField(
                            value = username,
                            onValueChange = { username = it },
                            label = "Username",
                            isTv = true,
                            modifier = Modifier.weight(1f),
                        )
                        OnAirFocusableTextField(
                            value = password,
                            onValueChange = { password = it },
                            label = "Password",
                            keyboardType = KeyboardType.Password,
                            visualTransformation = PasswordVisualTransformation(),
                            isTv = true,
                            modifier = Modifier.weight(1f),
                        )
                    }
                } else {
                    OnAirFocusableTextField(
                        value = username,
                        onValueChange = { username = it },
                        label = "Username",
                        isTv = false,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OnAirFocusableTextField(
                        value = password,
                        onValueChange = { password = it },
                        label = "Password",
                        keyboardType = KeyboardType.Password,
                        visualTransformation = PasswordVisualTransformation(),
                        isTv = false,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                if (state.isLoading) {
                    Box(modifier = Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = OnAirColors.Terracotta, strokeWidth = 2.5.dp)
                    }
                } else {
                    OnAirFocusableButton(
                        label = "Sign In",
                        primary = true,
                        isTv = isTv,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { onSignInPassword(activeSlot, composedLocal, composedRemote, username, password) },
                    )
                }
            }

            if (!state.errorMessage.isNullOrBlank()) {
                Text(
                    text = state.errorMessage,
                    color = Color(0xFFFFB8AD),
                    fontSize = 12.sp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(OnAirColors.Terracotta.copy(alpha = 0.14f), RoundedCornerShape(8.dp))
                        .border(1.dp, OnAirColors.Terracotta.copy(alpha = 0.5f), RoundedCornerShape(8.dp))
                        .padding(10.dp),
                )
            }

            Spacer(Modifier.height(2.dp))
        }
    }
}

@Composable
private fun DiscoveredServersStrip(
    servers: List<DiscoveredServer>,
    isScanning: Boolean,
    selectedAddress: String,
    isTv: Boolean,
    onScanAgain: () -> Unit,
    onPickServer: (DiscoveredServer) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(OnAirColors.Obsidian.copy(alpha = 0.72f), RoundedCornerShape(10.dp))
            .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Box(
                    modifier = Modifier
                        .size(7.dp)
                        .background(
                            if (servers.isNotEmpty()) OnAirColors.SageGreen
                            else if (isScanning) OnAirColors.Amber
                            else OnAirColors.Muted,
                            CircleShape,
                        )
                )
                Text(
                    text = when {
                        isScanning -> "Scanning local network for Jellyfin servers…"
                        servers.isNotEmpty() -> "Auto-Discovered Local Servers (${servers.size})"
                        else -> "Auto-Discovered Local Servers"
                    },
                    color = OnAirColors.Cream,
                    fontSize = 12.sp,
                    fontWeight = FontWeight.SemiBold,
                )
            }

            if (isScanning) {
                CircularProgressIndicator(
                    color = OnAirColors.Terracotta,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(18.dp),
                )
            } else {
                var btnFocused by remember { mutableStateOf(false) }
                Row(
                    modifier = Modifier
                        .clip(RoundedCornerShape(7.dp))
                        .background(if (btnFocused) OnAirColors.FocusFill else OnAirColors.SurfaceElevated)
                        .border(
                            if (btnFocused) 2.dp else 1.dp,
                            if (btnFocused) OnAirColors.Terracotta else OnAirColors.Border,
                            RoundedCornerShape(7.dp),
                        )
                        .onFocusChanged { btnFocused = it.isFocused }
                        .focusable()
                        .clickable(onClick = onScanAgain)
                        .padding(horizontal = 10.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                ) {
                    Icon(
                        imageVector = Icons.Default.Refresh,
                        contentDescription = null,
                        tint = OnAirColors.Cream,
                        modifier = Modifier.size(14.dp),
                    )
                    Text("Scan again", color = OnAirColors.Cream, fontSize = 11.sp, fontWeight = FontWeight.Medium)
                }
            }
        }

        if (servers.isEmpty()) {
            if (!isScanning) {
                Text(
                    text = "No Jellyfin servers responded on this LAN. Enter your Home or Remote URL below.",
                    color = OnAirColors.Muted,
                    fontSize = 11.sp,
                )
            }
        } else {
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(vertical = 2.dp),
            ) {
                items(servers, key = { it.id.ifBlank { it.address } }) { srv ->
                    val isPicked = selectedAddress.equals(srv.address.trimEnd('/'), ignoreCase = true)
                    DiscoveredServerPill(
                        server = srv,
                        selected = isPicked,
                        isTv = isTv,
                        onClick = { onPickServer(srv) },
                    )
                }
            }
        }
    }
}

@Composable
private fun DiscoveredServerPill(
    server: DiscoveredServer,
    selected: Boolean,
    isTv: Boolean,
    onClick: () -> Unit,
) {
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(
        targetValue = if (focused && isTv) 1.04f else 1f,
        label = "discSrvScale",
    )

    val bg = when {
        focused -> OnAirColors.FocusFill
        selected -> OnAirColors.SageGreen.copy(alpha = 0.16f)
        else -> OnAirColors.Surface
    }
    val borderColor = when {
        focused -> OnAirColors.Terracotta
        selected -> OnAirColors.SageGreen
        else -> OnAirColors.Border
    }

    Row(
        modifier = Modifier
            .scale(scale)
            .clip(RoundedCornerShape(9.dp))
            .background(bg)
            .border(if (focused) 2.5.dp else 1.dp, borderColor, RoundedCornerShape(9.dp))
            .onFocusChanged { focused = it.isFocused }
            .focusable()
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(
            imageVector = Icons.Default.Dns,
            contentDescription = null,
            tint = if (selected) OnAirColors.SageGreen else OnAirColors.Amber,
            modifier = Modifier.size(16.dp),
        )
        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                text = server.name.ifBlank { "Jellyfin Server" },
                color = OnAirColors.Cream,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = server.address,
                color = OnAirColors.Muted,
                fontSize = 11.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
