package dev.onair.data

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import java.util.UUID

private val Context.onAirDataStore by preferencesDataStore(name = "onair_prefs")

class SessionStore(private val context: Context) {
    private object Keys {
        val LOCAL_URL = stringPreferencesKey("local_url")
        val TAILSCALE_URL = stringPreferencesKey("tailscale_url")
        val ACTIVE_URL = stringPreferencesKey("active_url")
        val CONNECTION_KIND = stringPreferencesKey("connection_kind")
        val SERVER_ID = stringPreferencesKey("server_id")
        val SERVER_NAME = stringPreferencesKey("server_name")
        val USER_ID = stringPreferencesKey("user_id")
        val USERNAME = stringPreferencesKey("username")
        val ACCESS_TOKEN = stringPreferencesKey("access_token")
        val DEVICE_ID = stringPreferencesKey("device_id")
        val PLAYBACK_MODE = stringPreferencesKey("playback_mode")
        val EXTERNAL_PACKAGE = stringPreferencesKey("external_package")
    }

    val stateFlow: Flow<SessionState> = context.onAirDataStore.data.map { p ->
        SessionState(
            localUrl = p[Keys.LOCAL_URL].orEmpty(),
            tailscaleUrl = p[Keys.TAILSCALE_URL].orEmpty(),
            activeUrl = p[Keys.ACTIVE_URL].orEmpty(),
            connectionKind = runCatching {
                ConnectionKind.valueOf(p[Keys.CONNECTION_KIND] ?: ConnectionKind.LOCAL.name)
            }.getOrDefault(ConnectionKind.LOCAL),
            serverId = p[Keys.SERVER_ID].orEmpty(),
            serverName = p[Keys.SERVER_NAME].orEmpty(),
            userId = p[Keys.USER_ID].orEmpty(),
            username = p[Keys.USERNAME].orEmpty(),
            accessToken = p[Keys.ACCESS_TOKEN].orEmpty(),
            deviceId = p[Keys.DEVICE_ID].orEmpty(),
            playbackMode = runCatching {
                PlaybackMode.valueOf(p[Keys.PLAYBACK_MODE] ?: PlaybackMode.INTEGRATED.name)
            }.getOrDefault(PlaybackMode.INTEGRATED),
            externalPlayerPackage = p[Keys.EXTERNAL_PACKAGE].orEmpty(),
        )
    }

    suspend fun loadOrInitDeviceId(): SessionState {
        val current = stateFlow.first()
        if (current.deviceId.isNotBlank()) return current
        val freshId = "onair-android-${UUID.randomUUID()}"
        val updated = current.copy(deviceId = freshId)
        save(updated)
        return updated
    }

    suspend fun save(state: SessionState) {
        context.onAirDataStore.edit { p ->
            p[Keys.LOCAL_URL] = state.localUrl
            p[Keys.TAILSCALE_URL] = state.tailscaleUrl
            p[Keys.ACTIVE_URL] = state.activeUrl
            p[Keys.CONNECTION_KIND] = state.connectionKind.name
            p[Keys.SERVER_ID] = state.serverId
            p[Keys.SERVER_NAME] = state.serverName
            p[Keys.USER_ID] = state.userId
            p[Keys.USERNAME] = state.username
            p[Keys.ACCESS_TOKEN] = state.accessToken
            p[Keys.DEVICE_ID] = state.deviceId.ifBlank { "onair-android-${UUID.randomUUID()}" }
            p[Keys.PLAYBACK_MODE] = state.playbackMode.name
            p[Keys.EXTERNAL_PACKAGE] = state.externalPlayerPackage
        }
    }

    suspend fun clearAuthPreservingServerUrls() {
        val current = stateFlow.first()
        save(
            current.copy(
                userId = "",
                username = "",
                accessToken = "",
            )
        )
    }
}
