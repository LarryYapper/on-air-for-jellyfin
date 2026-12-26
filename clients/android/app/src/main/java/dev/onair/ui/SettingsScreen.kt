package dev.onair.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import dev.onair.data.ConnectionKind
import dev.onair.data.PlaybackMode
import dev.onair.ui.theme.OnAirColors

@Composable
fun SettingsScreen(
    isTv: Boolean,
    state: OnAirUiState,
    onUpdatePlayback: (PlaybackMode, String) -> Unit,
    onUpdateServerUrls: (String, String) -> Unit,
    onSignOut: () -> Unit,
) {
    var localUrl by rememberSaveable(state.session.localUrl) { mutableStateOf(state.session.localUrl) }
    var tsUrl by rememberSaveable(state.session.tailscaleUrl) { mutableStateOf(state.session.tailscaleUrl) }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = OnAirColors.Terracotta,
        unfocusedBorderColor = OnAirColors.Border,
        focusedTextColor = OnAirColors.Cream,
        unfocusedTextColor = OnAirColors.Cream,
        focusedLabelColor = OnAirColors.Terracotta,
        unfocusedLabelColor = OnAirColors.Muted,
        focusedContainerColor = OnAirColors.Obsidian,
        unfocusedContainerColor = OnAirColors.Obsidian,
    )

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = if (isTv) 48.dp else 18.dp, vertical = 16.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp),
    ) {
        Text("Playback Engine", color = OnAirColors.Muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)

        ModeOptionCard(
            title = "Built-in Seamless Player (ExoPlayer)",
            subtitle = "Plays directly inside On Air with MKV/MP4 Direct Play, HLS fallback, audio & subtitle selector, and live Jellyfin resume sync.",
            selected = state.session.playbackMode == PlaybackMode.INTEGRATED,
            onClick = { onUpdatePlayback(PlaybackMode.INTEGRATED, "") },
        )

        if (isTv || state.wholphinInstalled) {
            ModeOptionCard(
                title = if (state.wholphinInstalled) "Wholphin (Installed)" else "Wholphin (Not detected)",
                subtitle = "Hands episodes & movies straight to Wholphin via wholphin://play — Wholphin handles HDR/MPV playback and Jellyfin sync.",
                selected = state.session.playbackMode == PlaybackMode.WHOLPHIN,
                onClick = { onUpdatePlayback(PlaybackMode.WHOLPHIN, "") },
            )
        }

        ModeOptionCard(
            title = "External Video Player",
            subtitle = "Sends the direct Jellyfin stream to mpv-android, VLC, Nova, Just Player, or Android chooser with resume sync on return.",
            selected = state.session.playbackMode == PlaybackMode.EXTERNAL,
            onClick = {
                val defaultPkg = state.session.externalPlayerPackage
                    .ifBlank { state.installedPlayers.firstOrNull()?.packageName.orEmpty() }
                onUpdatePlayback(PlaybackMode.EXTERNAL, defaultPkg)
            },
        )

        if (state.session.playbackMode == PlaybackMode.EXTERNAL) {
            Column(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(OnAirColors.Surface, RoundedCornerShape(10.dp))
                    .border(1.dp, OnAirColors.Border, RoundedCornerShape(10.dp))
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text("Preferred external app", color = OnAirColors.Muted, fontSize = 12.sp)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    val chosen = state.session.externalPlayerPackage
                    OutlinedButton(
                        onClick = { onUpdatePlayback(PlaybackMode.EXTERNAL, "") },
                        colors = ButtonDefaults.outlinedButtonColors(
                            containerColor = if (chosen.isBlank()) OnAirColors.Terracotta.copy(alpha = 0.2f) else Color.Transparent,
                            contentColor = OnAirColors.Cream,
                        ),
                    ) {
                        Text("System Chooser", fontSize = 12.sp)
                    }
                    state.installedPlayers.forEach { opt ->
                        OutlinedButton(
                            onClick = { onUpdatePlayback(PlaybackMode.EXTERNAL, opt.packageName) },
                            colors = ButtonDefaults.outlinedButtonColors(
                                containerColor = if (chosen == opt.packageName) OnAirColors.Terracotta.copy(alpha = 0.2f) else Color.Transparent,
                                contentColor = OnAirColors.Cream,
                            ),
                        ) {
                            Text(opt.displayName, fontSize = 12.sp)
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(4.dp))
        Text("Jellyfin Server (Local LAN + Tailscale)", color = OnAirColors.Muted, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)

        Column(
            modifier = Modifier
                .fillMaxWidth()
                .background(OnAirColors.Surface, RoundedCornerShape(12.dp))
                .border(1.dp, OnAirColors.Border, RoundedCornerShape(12.dp))
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            val connText = if (state.session.connectionKind == ConnectionKind.LOCAL) "Local LAN" else "Tailscale"
            Text(
                text = "Active: $connText · ${state.session.activeUrl}",
                color = OnAirColors.Cream.copy(alpha = 0.8f),
                fontSize = 12.sp,
            )

            OutlinedTextField(
                value = localUrl,
                onValueChange = { localUrl = it },
                label = { Text("Local LAN URL") },
                singleLine = true,
                colors = fieldColors,
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = tsUrl,
                onValueChange = { tsUrl = it },
                label = { Text("Tailscale Fallback URL") },
                singleLine = true,
                colors = fieldColors,
                modifier = Modifier.fillMaxWidth(),
            )

            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = { onUpdateServerUrls(localUrl, tsUrl) },
                    colors = ButtonDefaults.buttonColors(containerColor = OnAirColors.Terracotta),
                ) {
                    Text("Test & Save URLs", color = Color.White)
                }
                OutlinedButton(onClick = onSignOut) {
                    Text("Sign Out (${state.session.username})", color = Color(0xFFFFB8AD))
                }
            }
        }

        Text(
            text = "Tip: Weekly TV scheduling and Evening Movie calendar planning live in the On Air Windows app or Jellyfin Web.",
            color = OnAirColors.Muted,
            fontSize = 12.sp,
        )
        Spacer(Modifier.height(24.dp))
    }
}

@Composable
private fun ModeOptionCard(
    title: String,
    subtitle: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val bg = if (selected) OnAirColors.Terracotta.copy(alpha = 0.14f) else OnAirColors.Surface
    val borderColor = if (selected) OnAirColors.Terracotta else OnAirColors.Border

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(bg, RoundedCornerShape(12.dp))
            .border(if (selected) 1.5.dp else 1.dp, borderColor, RoundedCornerShape(12.dp))
            .clickable(onClick = onClick)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Text(
            text = if (selected) "●  $title" else title,
            color = OnAirColors.Cream,
            fontSize = 15.sp,
            fontWeight = FontWeight.SemiBold,
        )
        Text(text = subtitle, color = OnAirColors.Muted, fontSize = 12.sp, lineHeight = 17.sp)
    }
}
