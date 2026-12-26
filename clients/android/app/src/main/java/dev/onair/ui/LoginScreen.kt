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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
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
import dev.onair.ui.theme.OnAirBrandTitle
import dev.onair.ui.theme.OnAirColors

@Composable
fun LoginScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onSignInPassword: (localUrl: String, tailscaleUrl: String, user: String, pass: String) -> Unit,
    onStartQuickConnect: (localUrl: String, tailscaleUrl: String) -> Unit,
) {
    var localUrl by rememberSaveable { mutableStateOf(state.session.localUrl) }
    var tailscaleUrl by rememberSaveable { mutableStateOf(state.session.tailscaleUrl) }
    var username by rememberSaveable { mutableStateOf("") }
    var password by rememberSaveable { mutableStateOf("") }
    // Default to Quick Connect on Android TV (zero password typing with TV remote!)
    var useQuickConnect by rememberSaveable { mutableStateOf(isTv) }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = OnAirColors.Terracotta,
        unfocusedBorderColor = OnAirColors.Border,
        focusedTextColor = OnAirColors.Cream,
        unfocusedTextColor = OnAirColors.Cream,
        focusedLabelColor = OnAirColors.Terracotta,
        unfocusedLabelColor = OnAirColors.Muted,
        cursorColor = OnAirColors.Terracotta,
        focusedContainerColor = OnAirColors.Obsidian,
        unfocusedContainerColor = OnAirColors.Obsidian,
    )

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(OnAirColors.Obsidian)
            .padding(horizontal = if (isTv) 56.dp else 20.dp, vertical = 24.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            modifier = Modifier
                .widthIn(max = 460.dp)
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(14.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(14.dp))
                .verticalScroll(rememberScrollState())
                .padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            OnAirBrandTitle(fontSize = 28.sp)
            Text(
                text = "Connect to your Jellyfin server over Local LAN or Tailscale.",
                color = OnAirColors.Muted,
                fontSize = 13.sp,
            )

            OutlinedTextField(
                value = localUrl,
                onValueChange = { localUrl = it },
                label = { Text("Local LAN URL") },
                placeholder = { Text("http://192.168.1.50:8096", color = OnAirColors.Muted.copy(alpha = 0.6f)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                colors = fieldColors,
                modifier = Modifier.fillMaxWidth(),
            )

            OutlinedTextField(
                value = tailscaleUrl,
                onValueChange = { tailscaleUrl = it },
                label = { Text("Tailscale URL (optional fallback)") },
                placeholder = { Text("http://100.x.y.z:8096", color = OnAirColors.Muted.copy(alpha = 0.6f)) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
                colors = fieldColors,
                modifier = Modifier.fillMaxWidth(),
            )

            // Quick Connect vs Password toggle
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val qcBtnColors = if (useQuickConnect) {
                    ButtonDefaults.buttonColors(containerColor = OnAirColors.SurfaceElevated, contentColor = OnAirColors.Cream)
                } else {
                    ButtonDefaults.outlinedButtonColors(contentColor = OnAirColors.Muted)
                }
                val pwdBtnColors = if (!useQuickConnect) {
                    ButtonDefaults.buttonColors(containerColor = OnAirColors.SurfaceElevated, contentColor = OnAirColors.Cream)
                } else {
                    ButtonDefaults.outlinedButtonColors(contentColor = OnAirColors.Muted)
                }

                OutlinedButton(
                    onClick = { useQuickConnect = true },
                    colors = qcBtnColors,
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Quick Connect", fontSize = 12.sp)
                }
                OutlinedButton(
                    onClick = { useQuickConnect = false },
                    colors = pwdBtnColors,
                    modifier = Modifier.weight(1f),
                ) {
                    Text("Password", fontSize = 12.sp)
                }
            }

            if (useQuickConnect) {
                if (!state.quickConnectCode.isNullOrBlank()) {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(OnAirColors.Obsidian, RoundedCornerShape(10.dp))
                            .border(1.dp, OnAirColors.Terracotta.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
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
                        text = "Generates a 6-digit code to approve from Jellyfin → Profile → Quick Connect.",
                        color = OnAirColors.Muted,
                        fontSize = 12.sp,
                    )
                }

                Button(
                    onClick = { onStartQuickConnect(localUrl, tailscaleUrl) },
                    enabled = !state.isLoading,
                    colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                ) {
                    if (state.isLoading) {
                        CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp)
                    } else {
                        Text(
                            if (state.quickConnectCode.isNullOrBlank()) "Get Quick Connect Code" else "Generate New Code",
                            color = Color.White,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            } else {
                OutlinedTextField(
                    value = username,
                    onValueChange = { username = it },
                    label = { Text("Username") },
                    singleLine = true,
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth(),
                )
                OutlinedTextField(
                    value = password,
                    onValueChange = { password = it },
                    label = { Text("Password") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                    colors = fieldColors,
                    modifier = Modifier.fillMaxWidth(),
                )
                Button(
                    onClick = { onSignInPassword(localUrl, tailscaleUrl, username, password) },
                    enabled = !state.isLoading,
                    colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                    shape = RoundedCornerShape(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(46.dp),
                ) {
                    if (state.isLoading) {
                        CircularProgressIndicator(color = Color.White, strokeWidth = 2.dp)
                    } else {
                        Text("Sign In", color = Color.White, fontWeight = FontWeight.SemiBold)
                    }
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
