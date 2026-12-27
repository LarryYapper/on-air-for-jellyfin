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
import dev.onair.data.JellyfinApiClient
import dev.onair.data.PublicUserDto
import dev.onair.data.SavedUserProfile
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfileSlot
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors

/**
 * Unified single-form Login screen (v2.3):
 * - Auto-discovers local Jellyfin servers via UDP 7359 on open (tapping fills Home URL & loads public users).
 * - Shows BOTH Home URL (Local LAN) and optional Remote URL (Tailscale / Public) on the SAME form.
 * - Shows clickable Jellyfin public users with synced avatars when a server is known (or saved profiles for 1-tap switch).
 * - Quick Connect | Password authentication directly below.
 */
@Composable
fun LoginScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onDiscoverServers: () -> Unit,
    onLoadPublicUsers: (localUrl: String, remoteUrl: String) -> Unit,
    onSelectProfileSlot: (ServerProfileSlot) -> Unit,
    onSwitchUserProfile: (profileKey: String) -> Unit,
    onCancelAddUser: () -> Unit,
    onSignInPassword: (slot: ServerProfileSlot, localUrl: String, remoteUrl: String, user: String, pass: String) -> Unit,
    onStartQuickConnect: (slot: ServerProfileSlot, localUrl: String, remoteUrl: String) -> Unit,
) {
    val activeSlot = state.session.activeProfileSlot
    val profile = state.session.profileFor(activeSlot)
    val otherSlot = state.session.otherSlot()
    val otherProfile = state.session.profileFor(otherSlot)

    var localStructured by remember(activeSlot, profile.localUrl, state.isAddingUser) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(profile.localUrl.ifBlank { state.session.activeUrl }))
    }
    var remoteStructured by remember(activeSlot, profile.remoteUrl, state.isAddingUser) {
        mutableStateOf(ServerConnectionResolver.parseStructuredUrl(profile.remoteUrl))
    }
    var username by rememberSaveable(activeSlot, state.isAddingUser) {
        mutableStateOf(if (state.isAddingUser) "" else profile.username)
    }
    var password by rememberSaveable { mutableStateOf("") }
    // Default to Quick Connect on Android TV (zero password typing with TV remote!)
    var useQuickConnect by rememberSaveable { mutableStateOf(isTv) }

    val composedLocal = localStructured.compose()
    val composedRemote = remoteStructured.compose()

    // On Android TV, use a crisp 2-step flow so picking an auto-discovered server hides the URL inputs
    // and jumps straight to User selection + Quick Connect / Password without scrolling up and down!
    val hasInitialServer = composedLocal.isNotBlank() || composedRemote.isNotBlank()
    var tvStep by rememberSaveable(activeSlot, state.isAddingUser) {
        mutableStateOf(if (isTv && state.isAddingUser && hasInitialServer) 2 else 1)
    }
    var tvManualUrlsExpanded by rememberSaveable { mutableStateOf(false) }
    var tvSelectedServerLabel by rememberSaveable { mutableStateOf(profile.serverName) }

    if (isTv && tvStep == 2) {
        BackHandler { tvStep = 1 }
    } else if (state.isAddingUser && state.session.isAuthenticated) {
        BackHandler(onBack = onCancelAddUser)
    }

    // Auto-scan the local network for Jellyfin servers as soon as Login opens
    LaunchedEffect(Unit) {
        onDiscoverServers()
    }

    // Load public Jellyfin users automatically when server URLs are pre-filled (e.g. "+ Add User" or returning server)
    LaunchedEffect(composedLocal, composedRemote) {
        if (composedLocal.isNotBlank() || composedRemote.isNotBlank()) {
            onLoadPublicUsers(composedLocal, composedRemote)
        }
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
                Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                    OnAirBrandTitle(fontSize = if (isTv) 28.sp else 24.sp)
                    Text(
                        text = when {
                            state.isAddingUser -> "Add another Jellyfin user profile on this or another server."
                            otherProfile.isAuthenticated -> "Add a second Jellyfin server (optional)"
                            else -> "Connect to your Jellyfin server — local LAN tried first, remote failover automatic."
                        },
                        color = OnAirColors.Muted,
                        fontSize = 12.sp,
                    )
                }
                when {
                    state.isAddingUser && state.session.isAuthenticated -> {
                        OnAirFocusableButton(
                            label = "← Back to ${state.session.username.ifBlank { "Profile" }}",
                            isTv = isTv,
                            onClick = onCancelAddUser,
                        )
                    }
                    otherProfile.isAuthenticated -> {
                        OnAirFocusableButton(
                            label = "← Back to ${otherProfile.displayTitle()}",
                            isTv = isTv,
                            onClick = { onSelectProfileSlot(otherSlot) },
                        )
                    }
                }
            }

            // 0. Saved User Profiles (1-tap quick switch if returning after signing out of another user)
            if (!state.session.isAuthenticated && state.session.savedUsers.isNotEmpty()) {
                SavedProfilesQuickStrip(
                    profiles = state.session.savedUsers,
                    isTv = isTv,
                    onPickProfile = { onSwitchUserProfile(it.resolvedId()) },
                )
            }

            // 1. Auto-Discovered Local Servers + URL Inputs
            if (isTv) {
                if (tvStep == 1) {
                    DiscoveredServersStrip(
                        servers = state.discoveredServers,
                        isScanning = state.isScanningServers,
                        selectedAddress = composedLocal,
                        isTv = true,
                        onScanAgain = onDiscoverServers,
                        onPickServer = { srv ->
                            localStructured = ServerConnectionResolver.parseStructuredUrl(srv.address)
                            tvSelectedServerLabel = srv.name
                            onLoadPublicUsers(srv.address, composedRemote)
                            tvStep = 2
                        },
                    )

                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        OnAirFocusableButton(
                            label = if (tvManualUrlsExpanded) "Hide Manual / Remote URLs" else "Enter Server URL Manually / Add Remote",
                            selected = tvManualUrlsExpanded,
                            isTv = true,
                            modifier = Modifier.weight(1.3f),
                            onClick = { tvManualUrlsExpanded = !tvManualUrlsExpanded },
                        )
                        if (composedLocal.isNotBlank() || composedRemote.isNotBlank()) {
                            OnAirFocusableButton(
                                label = "Continue to Sign In →",
                                primary = true,
                                isTv = true,
                                modifier = Modifier.weight(1f),
                                onClick = {
                                    onLoadPublicUsers(composedLocal, composedRemote)
                                    tvStep = 2
                                },
                            )
                        }
                    }

                    if (tvManualUrlsExpanded || (state.discoveredServers.isEmpty() && !state.isScanningServers)) {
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
                    }
                } else {
                    // Step 2 compact Server Summary bar — URL boxes stay completely out of the way!
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(OnAirColors.Obsidian.copy(alpha = 0.72f), RoundedCornerShape(10.dp))
                            .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
                            .padding(horizontal = 14.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween,
                    ) {
                        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = tvSelectedServerLabel.ifBlank { "Selected Jellyfin Server" },
                                color = OnAirColors.Cream,
                                fontSize = 14.sp,
                                fontWeight = FontWeight.SemiBold,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                            Text(
                                text = listOfNotNull(
                                    composedLocal.takeIf { it.isNotBlank() },
                                    composedRemote.takeIf { it.isNotBlank() }?.let { "Remote: $it" },
                                ).joinToString(" · "),
                                color = OnAirColors.Amber,
                                fontSize = 11.sp,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        OnAirFocusableButton(
                            label = "Change Server",
                            isTv = true,
                            onClick = { tvStep = 1 },
                        )
                    }
                }
            } else {
                DiscoveredServersStrip(
                    servers = state.discoveredServers,
                    isScanning = state.isScanningServers,
                    selectedAddress = composedLocal,
                    isTv = false,
                    onScanAgain = onDiscoverServers,
                    onPickServer = { srv ->
                        localStructured = ServerConnectionResolver.parseStructuredUrl(srv.address)
                        onLoadPublicUsers(srv.address, composedRemote)
                    },
                )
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

            // 3. Public Jellyfin Users + Auth Section (shown immediately on Phone, or on Step 2 on TV!)
            if (!isTv || tvStep == 2) {
            if (state.publicUsers.isNotEmpty() || state.isLoadingPublicUsers) {
                PublicUsersStrip(
                    baseUrl = state.publicUsersBaseUrl,
                    users = state.publicUsers,
                    isLoading = state.isLoadingPublicUsers,
                    selectedUsername = username,
                    isTv = isTv,
                    onPickUser = { user ->
                        username = user.name
                        if (!user.hasPassword) {
                            onSignInPassword(activeSlot, composedLocal, composedRemote, user.name, "")
                        } else {
                            useQuickConnect = false
                        }
                    },
                )
            }

            // 4. Quick Connect | Password Auth Selector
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
            } // end if (!isTv || tvStep == 2)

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
private fun SavedProfilesQuickStrip(
    profiles: List<SavedUserProfile>,
    isTv: Boolean,
    onPickProfile: (SavedUserProfile) -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(OnAirColors.Obsidian.copy(alpha = 0.72f), RoundedCornerShape(10.dp))
            .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(
            text = "Saved Profiles — Tap to switch back in 1 click",
            color = OnAirColors.Cream,
            fontSize = 12.sp,
            fontWeight = FontWeight.SemiBold,
        )
        LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            items(profiles, key = { it.resolvedId() }) { prof ->
                val avatarUrl = JellyfinApiClient.userAvatarUrl(
                    baseUrl = prof.primaryUrlForDisplay(),
                    userId = prof.userId,
                    imageTag = prof.primaryImageTag,
                )
                var focused by remember { mutableStateOf(false) }
                val scale by animateFloatAsState(targetValue = if (focused && isTv) 1.05f else 1f, label = "savedProfScale")
                Row(
                    modifier = Modifier
                        .scale(scale)
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (focused) OnAirColors.FocusFill else OnAirColors.Surface)
                        .border(if (focused) 2.5.dp else 1.dp, if (focused) OnAirColors.Terracotta else OnAirColors.Border, RoundedCornerShape(10.dp))
                        .onFocusChanged { focused = it.isFocused }
                        .focusable()
                        .clickable { onPickProfile(prof) }
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    UserAvatarCircle(avatarUrl = avatarUrl, displayName = prof.username, size = 32.dp)
                    Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                        Text(prof.username.ifBlank { "User" }, color = OnAirColors.Cream, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        Text(prof.displayServerName(), color = OnAirColors.Muted, fontSize = 10.sp)
                    }
                }
            }
        }
    }
}

@Composable
private fun PublicUsersStrip(
    baseUrl: String,
    users: List<PublicUserDto>,
    isLoading: Boolean,
    selectedUsername: String,
    isTv: Boolean,
    onPickUser: (PublicUserDto) -> Unit,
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
            Text(
                text = if (isLoading && users.isEmpty()) "Loading Jellyfin users…" else "Choose a Jellyfin User",
                color = OnAirColors.Cream,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
            )
            if (isLoading) {
                CircularProgressIndicator(
                    color = OnAirColors.Terracotta,
                    strokeWidth = 2.dp,
                    modifier = Modifier.size(16.dp),
                )
            }
        }
        if (users.isNotEmpty()) {
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(vertical = 2.dp),
            ) {
                items(users, key = { it.id.ifBlank { it.name } }) { user ->
                    val isSelected = selectedUsername.equals(user.name, ignoreCase = true)
                    val avatarUrl = JellyfinApiClient.userAvatarUrl(baseUrl, user.id, user.primaryImageTag)
                    var focused by remember { mutableStateOf(false) }
                    val scale by animateFloatAsState(
                        targetValue = if (focused && isTv) 1.06f else 1f,
                        label = "pubUserScale",
                    )

                    Column(
                        modifier = Modifier
                            .widthIn(min = 78.dp, max = 104.dp)
                            .scale(scale)
                            .clip(RoundedCornerShape(10.dp))
                            .background(
                                when {
                                    focused -> OnAirColors.FocusFill
                                    isSelected -> OnAirColors.Terracotta.copy(alpha = 0.18f)
                                    else -> OnAirColors.Surface
                                }
                            )
                            .border(
                                width = if (focused) 2.5.dp else if (isSelected) 1.5.dp else 1.dp,
                                color = if (focused || isSelected) OnAirColors.Terracotta else OnAirColors.Border,
                                shape = RoundedCornerShape(10.dp),
                            )
                            .onFocusChanged { focused = it.isFocused }
                            .focusable()
                            .clickable { onPickUser(user) }
                            .padding(horizontal = 10.dp, vertical = 8.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(5.dp),
                    ) {
                        UserAvatarCircle(
                            avatarUrl = avatarUrl,
                            displayName = user.name,
                            size = if (isTv) 44.dp else 40.dp,
                            borderColor = if (isSelected || focused) OnAirColors.Terracotta else OnAirColors.Border,
                        )
                        Text(
                            text = user.name,
                            color = OnAirColors.Cream,
                            fontSize = 11.sp,
                            fontWeight = if (isSelected || focused) FontWeight.SemiBold else FontWeight.Medium,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            textAlign = TextAlign.Center,
                        )
                    }
                }
            }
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
