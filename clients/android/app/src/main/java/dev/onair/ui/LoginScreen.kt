package dev.onair.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfileSlot
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors

@Composable
fun LoginScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onSelectProfileSlot: (ServerProfileSlot) -> Unit,
    onSignInPassword: (slot: ServerProfileSlot, localUrl: String, remoteUrl: String, user: String, pass: String) -> Unit,
    onStartQuickConnect: (slot: ServerProfileSlot, localUrl: String, remoteUrl: String) -> Unit,
) {
    val activeSlot = state.session.activeProfileSlot
    val profile = state.session.profileFor(activeSlot)
    val otherSlot = state.session.otherSlot()
    val otherProfile = state.session.profileFor(otherSlot)

    var localStructured by remember(activeSlot, profile.localUrl) {
        mutableStateOf(
            if (profile.localUrl.isNotBlank()) {
                ServerConnectionResolver.parseStructuredUrl(profile.localUrl)
            } else {
                ServerConnectionResolver.parseStructuredUrl("") // http:// + :8096 default
            }
        )
    }
    var remoteStructured by remember(activeSlot, profile.remoteUrl) {
        mutableStateOf(
            if (profile.remoteUrl.isNotBlank()) {
                ServerConnectionResolver.parseStructuredUrl(profile.remoteUrl)
            } else {
                ServerConnectionResolver.parseStructuredUrl("") // http:// + :8096 default
            }
        )
    }
    var showFallbackUrl by remember(activeSlot) {
        mutableStateOf(
            (activeSlot == ServerProfileSlot.HOME && profile.remoteUrl.isNotBlank()) ||
                (activeSlot == ServerProfileSlot.REMOTE && profile.localUrl.isNotBlank())
        )
    }
    var username by rememberSaveable { mutableStateOf(profile.username) }
    var password by rememberSaveable { mutableStateOf("") }
    // Default to Quick Connect on Android TV (zero password typing with TV remote!)
    var useQuickConnect by rememberSaveable { mutableStateOf(isTv) }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(OnAirColors.Obsidian)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = if (isTv) 56.dp else 18.dp, vertical = if (isTv) 24.dp else 16.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = if (isTv) 560.dp else 460.dp)
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(14.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(14.dp))
                .verticalScroll(rememberScrollState())
                .padding(if (isTv) 28.dp else 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                OnAirBrandTitle(fontSize = if (isTv) 30.sp else 26.sp)
                if (otherProfile.isAuthenticated) {
                    val backLabel = if (otherSlot == ServerProfileSlot.HOME) "← Home Server" else "← Remote Server"
                    OnAirFocusableButton(
                        label = backLabel,
                        isTv = isTv,
                        onClick = { onSelectProfileSlot(otherSlot) },
                    )
                }
            }

            Text(
                text = "Sign in to your Home (Local LAN) or Remote (Tailscale / Public) Jellyfin server.",
                color = OnAirColors.Muted,
                fontSize = 13.sp,
            )

            // Server Profile Selector (Home Server | Remote Server)
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val homeLabel = if (state.session.homeProfile.isAuthenticated) "● Home Server" else "Home Server"
                val remoteLabel = if (state.session.remoteProfile.isAuthenticated) "● Remote Server" else "Remote Server"
                OnAirFocusableButton(
                    label = homeLabel,
                    selected = activeSlot == ServerProfileSlot.HOME,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onClick = { onSelectProfileSlot(ServerProfileSlot.HOME) },
                )
                OnAirFocusableButton(
                    label = remoteLabel,
                    selected = activeSlot == ServerProfileSlot.REMOTE,
                    isTv = isTv,
                    modifier = Modifier.weight(1f),
                    onClick = { onSelectProfileSlot(ServerProfileSlot.REMOTE) },
                )
            }

            // Primary Structured URL Picker (http:// default, :8096 default)
            if (activeSlot == ServerProfileSlot.HOME) {
                StructuredUrlInput(
                    title = "Home Server (Local LAN)",
                    value = localStructured,
                    onValueChange = { localStructured = it },
                    hostPlaceholder = "192.168.1.50",
                    isTv = isTv,
                )

                if (showFallbackUrl) {
                    StructuredUrlInput(
                        title = "Remote / Tailscale Failover (optional)",
                        value = remoteStructured,
                        onValueChange = { remoteStructured = it },
                        hostPlaceholder = "100.x.y.z or jf.example.com",
                        isTv = isTv,
                    )
                } else {
                    OnAirFocusableButton(
                        label = "+ Add Tailscale / Remote Failover URL",
                        isTv = isTv,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { showFallbackUrl = true },
                    )
                }
            } else {
                StructuredUrlInput(
                    title = "Remote Server (Tailscale / Public)",
                    value = remoteStructured,
                    onValueChange = { remoteStructured = it },
                    hostPlaceholder = "100.x.y.z or jf.example.com",
                    isTv = isTv,
                )

                if (showFallbackUrl) {
                    StructuredUrlInput(
                        title = "Local LAN Fallback (optional)",
                        value = localStructured,
                        onValueChange = { localStructured = it },
                        hostPlaceholder = "192.168.1.50",
                        isTv = isTv,
                    )
                } else {
                    OnAirFocusableButton(
                        label = "+ Add Local LAN Fallback URL",
                        isTv = isTv,
                        modifier = Modifier.fillMaxWidth(),
                        onClick = { showFallbackUrl = true },
                    )
                }
            }

            // Quick Connect vs Password toggle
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
                            .padding(18.dp),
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
                OnAirFocusableTextField(
                    value = username,
                    onValueChange = { username = it },
                    label = "Username",
                    isTv = isTv,
                    modifier = Modifier.fillMaxWidth(),
                )
                OnAirFocusableTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = "Password",
                    keyboardType = KeyboardType.Password,
                    visualTransformation = PasswordVisualTransformation(),
                    isTv = isTv,
                    modifier = Modifier.fillMaxWidth(),
                )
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
                        .padding(10.dp),
                )
            }

            Spacer(Modifier.height(2.dp))
        }
    }
}
