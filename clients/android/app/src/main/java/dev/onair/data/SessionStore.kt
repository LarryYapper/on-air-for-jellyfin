package dev.onair.data

import android.content.Context
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import java.util.UUID

private val Context.onAirDataStore by preferencesDataStore(name = "onair_prefs")

class SessionStore(private val context: Context) {
    private val json = Json {
        ignoreUnknownKeys = true
        encodeDefaults = true
    }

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
        val PLAYBACK_MODE_CONFIGURED = booleanPreferencesKey("playback_mode_configured")
        val PLAYER_SETUP_COMPLETED = booleanPreferencesKey("player_setup_completed")
        val PREFERRED_CLIENT_ID = stringPreferencesKey("preferred_client_id")
        val EXTERNAL_PACKAGE = stringPreferencesKey("external_package")
        val ACTIVE_PROFILE_SLOT = stringPreferencesKey("active_profile_slot")
        val HOME_PROFILE_JSON = stringPreferencesKey("home_profile_json")
        val REMOTE_PROFILE_JSON = stringPreferencesKey("remote_profile_json")
        val SAVED_USERS_JSON = stringPreferencesKey("saved_users_json")
        val SUBTITLE_STYLE_JSON = stringPreferencesKey("subtitle_style_json")
        val PREFERRED_AUDIO_LANG = stringPreferencesKey("preferred_audio_lang")
        val PREFERRED_SUBTITLE_LANG = stringPreferencesKey("preferred_subtitle_lang")
    }

    val stateFlow: Flow<SessionState> = context.onAirDataStore.data.map { p ->
        val legacyLocal = p[Keys.LOCAL_URL].orEmpty()
        val legacyRemote = p[Keys.TAILSCALE_URL].orEmpty()
        val legacyActive = p[Keys.ACTIVE_URL].orEmpty()
        val legacyKind = runCatching {
            ConnectionKind.valueOf(p[Keys.CONNECTION_KIND] ?: ConnectionKind.LOCAL.name)
        }.getOrDefault(ConnectionKind.LOCAL)
        val legacyServerId = p[Keys.SERVER_ID].orEmpty()
        val legacyServerName = p[Keys.SERVER_NAME].orEmpty()
        val legacyUserId = p[Keys.USER_ID].orEmpty()
        val legacyUsername = p[Keys.USERNAME].orEmpty()
        val legacyToken = p[Keys.ACCESS_TOKEN].orEmpty()

        val activeSlot = runCatching {
            ServerProfileSlot.valueOf(p[Keys.ACTIVE_PROFILE_SLOT] ?: ServerProfileSlot.HOME.name)
        }.getOrDefault(ServerProfileSlot.HOME)

        val homeProfile = p[Keys.HOME_PROFILE_JSON]?.let { raw ->
            runCatching { json.decodeFromString(ServerProfile.serializer(), raw) }.getOrNull()
        } ?: ServerProfile(
            slot = ServerProfileSlot.HOME,
            label = "Home Server",
            localUrl = legacyLocal,
            remoteUrl = legacyRemote,
            activeUrl = legacyActive,
            connectionKind = legacyKind,
            serverId = legacyServerId,
            serverName = legacyServerName,
            userId = legacyUserId,
            username = legacyUsername,
            accessToken = legacyToken,
        )

        val remoteProfile = p[Keys.REMOTE_PROFILE_JSON]?.let { raw ->
            runCatching { json.decodeFromString(ServerProfile.serializer(), raw) }.getOrNull()
        } ?: ServerProfile(
            slot = ServerProfileSlot.REMOTE,
            label = "Remote Server",
        )

        val activeProfile = if (activeSlot == ServerProfileSlot.HOME) homeProfile else remoteProfile

        val subtitleStyle = p[Keys.SUBTITLE_STYLE_JSON]?.let { raw ->
            runCatching { json.decodeFromString(SubtitleStylePrefs.serializer(), raw) }.getOrNull()
        } ?: SubtitleStylePrefs()

        val savedUsersRaw = p[Keys.SAVED_USERS_JSON]?.let { raw ->
            runCatching { json.decodeFromString(ListSerializer(SavedUserProfile.serializer()), raw) }.getOrNull()
        }

        // Migrate any pre-v2.3 authenticated home/remote profiles into savedUsers on first load.
        val initialSavedUsers = savedUsersRaw ?: buildList {
            listOf(homeProfile, remoteProfile).filter { it.isAuthenticated }.forEach { prof ->
                val key = SavedUserProfile.buildKey(
                    prof.serverId,
                    prof.activeUrl.ifBlank { prof.localUrl.ifBlank { prof.remoteUrl } },
                    prof.userId,
                )
                if (none { it.resolvedId().equals(key, ignoreCase = true) }) {
                    add(
                        SavedUserProfile(
                            id = key,
                            slot = prof.slot,
                            serverId = prof.serverId,
                            serverName = prof.serverName,
                            localUrl = prof.localUrl,
                            remoteUrl = prof.remoteUrl,
                            activeUrl = prof.activeUrl,
                            connectionKind = prof.connectionKind,
                            userId = prof.userId,
                            username = prof.username,
                            accessToken = prof.accessToken,
                            primaryImageTag = prof.primaryImageTag,
                        )
                    )
                }
            }
        }

        SessionState(
            localUrl = activeProfile.localUrl,
            tailscaleUrl = activeProfile.remoteUrl,
            activeUrl = activeProfile.activeUrl,
            connectionKind = activeProfile.connectionKind,
            serverId = activeProfile.serverId,
            serverName = activeProfile.serverName,
            userId = activeProfile.userId,
            username = activeProfile.username,
            accessToken = activeProfile.accessToken,
            primaryImageTag = activeProfile.primaryImageTag,
            deviceId = p[Keys.DEVICE_ID].orEmpty(),
            playbackMode = runCatching {
                PlaybackMode.valueOf(p[Keys.PLAYBACK_MODE] ?: PlaybackMode.INTEGRATED.name)
            }.getOrDefault(PlaybackMode.INTEGRATED),
            playbackModeConfigured = p[Keys.PLAYBACK_MODE_CONFIGURED] ?: (p[Keys.PLAYBACK_MODE] != null),
            playerSetupCompleted = p[Keys.PLAYER_SETUP_COMPLETED] ?: false,
            preferredClientId = p[Keys.PREFERRED_CLIENT_ID].orEmpty(),
            externalPlayerPackage = p[Keys.EXTERNAL_PACKAGE].orEmpty(),
            activeProfileSlot = activeSlot,
            homeProfile = homeProfile,
            remoteProfile = remoteProfile,
            savedUsers = initialSavedUsers,
            subtitleStyle = subtitleStyle,
            preferredAudioLanguage = LanguagePrefs.normalizeAudioCode(p[Keys.PREFERRED_AUDIO_LANG]),
            preferredSubtitleLanguage = LanguagePrefs.normalizeSubtitleCode(p[Keys.PREFERRED_SUBTITLE_LANG]),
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
        val synced = state.syncActiveIntoProfile()
        context.onAirDataStore.edit { p ->
            p[Keys.LOCAL_URL] = synced.localUrl
            p[Keys.TAILSCALE_URL] = synced.tailscaleUrl
            p[Keys.ACTIVE_URL] = synced.activeUrl
            p[Keys.CONNECTION_KIND] = synced.connectionKind.name
            p[Keys.SERVER_ID] = synced.serverId
            p[Keys.SERVER_NAME] = synced.serverName
            p[Keys.USER_ID] = synced.userId
            p[Keys.USERNAME] = synced.username
            p[Keys.ACCESS_TOKEN] = synced.accessToken
            p[Keys.DEVICE_ID] = synced.deviceId.ifBlank { "onair-android-${UUID.randomUUID()}" }
            p[Keys.PLAYBACK_MODE] = synced.playbackMode.name
            p[Keys.PLAYBACK_MODE_CONFIGURED] = synced.playbackModeConfigured
            p[Keys.PLAYER_SETUP_COMPLETED] = synced.playerSetupCompleted
            p[Keys.PREFERRED_CLIENT_ID] = synced.preferredClientId
            p[Keys.EXTERNAL_PACKAGE] = synced.externalPlayerPackage
            p[Keys.ACTIVE_PROFILE_SLOT] = synced.activeProfileSlot.name
            p[Keys.HOME_PROFILE_JSON] = json.encodeToString(ServerProfile.serializer(), synced.homeProfile)
            p[Keys.REMOTE_PROFILE_JSON] = json.encodeToString(ServerProfile.serializer(), synced.remoteProfile)
            p[Keys.SAVED_USERS_JSON] = json.encodeToString(ListSerializer(SavedUserProfile.serializer()), synced.savedUsers)
            p[Keys.SUBTITLE_STYLE_JSON] = json.encodeToString(SubtitleStylePrefs.serializer(), synced.subtitleStyle)
            p[Keys.PREFERRED_AUDIO_LANG] = LanguagePrefs.normalizeAudioCode(synced.preferredAudioLanguage)
            p[Keys.PREFERRED_SUBTITLE_LANG] = LanguagePrefs.normalizeSubtitleCode(synced.preferredSubtitleLanguage)
        }
    }

    suspend fun saveLanguagePrefs(preferredAudioLanguage: String, preferredSubtitleLanguage: String) {
        context.onAirDataStore.edit { p ->
            p[Keys.PREFERRED_AUDIO_LANG] = LanguagePrefs.normalizeAudioCode(preferredAudioLanguage)
            p[Keys.PREFERRED_SUBTITLE_LANG] = LanguagePrefs.normalizeSubtitleCode(preferredSubtitleLanguage)
        }
    }

    suspend fun saveSubtitleStyle(style: SubtitleStylePrefs) {
        context.onAirDataStore.edit { p ->
            p[Keys.SUBTITLE_STYLE_JSON] = json.encodeToString(SubtitleStylePrefs.serializer(), style)
        }
    }

    suspend fun clearAuthPreservingServerUrls() {
        val current = stateFlow.first()
        val activeKey = current.activeUserKey
        val withoutActive = if (activeKey.isNotBlank()) current.removeSavedUser(activeKey) else current
        val clearedProfile = withoutActive.activeProfile().copy(
            userId = "",
            username = "",
            accessToken = "",
            primaryImageTag = null,
        )
        save(withoutActive.withUpdatedProfile(withoutActive.activeProfileSlot, clearedProfile))
    }
}
