package dev.onair.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class ConnectionKind {
    LOCAL,
    TAILSCALE,
}

@Serializable
enum class PlaybackMode {
    INTEGRATED,
    INTEGRATED_MPV,
    WHOLPHIN,
    JELLYFIN_CLIENT,
    EXTERNAL,
}

@Serializable
enum class ServerProfileSlot {
    HOME,
    REMOTE,
}

@Serializable
enum class SubtitleSizePreset(val label: String, val sizeSp: Float) {
    SMALL("Small", 16f),
    MEDIUM("Medium", 21f),
    LARGE("Large", 26f),
    XL("XL", 32f),
}

@Serializable
enum class SubtitleColorPreset(val label: String, val colorArgb: Int) {
    WHITE("White", 0xFFFFFFFF.toInt()),
    YELLOW("Yellow", 0xFFFFE066.toInt()),
    CREAM("Cream", 0xFFF4F0E6.toInt()),
}

@Serializable
enum class SubtitleBackgroundPreset(val label: String) {
    DROP_SHADOW("Drop Shadow"),
    TRANSLUCENT_BOX("Translucent Box"),
    SOLID_BOX("Solid Box"),
}

/**
 * Platform-neutral caption edge kind so border styling can be unit tested without Media3 classes.
 * PlayerActivity maps these to CaptionStyleCompat.EDGE_TYPE_* constants.
 */
enum class SubtitleEdgeKind { NONE, SHADOW, OUTLINE }

@Serializable
enum class SubtitleBorderStyle(val label: String, val edgeKind: SubtitleEdgeKind, val bold: Boolean) {
    NONE("None", SubtitleEdgeKind.NONE, false),
    THIN("Thin", SubtitleEdgeKind.SHADOW, false),
    MEDIUM("Medium", SubtitleEdgeKind.OUTLINE, false),
    THICK("Thick", SubtitleEdgeKind.OUTLINE, true),
}

@Serializable
data class SubtitleStylePrefs(
    val size: SubtitleSizePreset = SubtitleSizePreset.MEDIUM,
    val color: SubtitleColorPreset = SubtitleColorPreset.WHITE,
    val background: SubtitleBackgroundPreset = SubtitleBackgroundPreset.DROP_SHADOW,
    val border: SubtitleBorderStyle = SubtitleBorderStyle.NONE,
) {
    /**
     * Effective edge: an explicit font border wins; otherwise Drop Shadow backgrounds keep their classic shadow.
     */
    fun effectiveEdgeKind(): SubtitleEdgeKind = when {
        border != SubtitleBorderStyle.NONE -> border.edgeKind
        background == SubtitleBackgroundPreset.DROP_SHADOW -> SubtitleEdgeKind.SHADOW
        else -> SubtitleEdgeKind.NONE
    }
}

@Serializable
data class ServerProfile(
    val slot: ServerProfileSlot = ServerProfileSlot.HOME,
    val label: String = "Home Server",
    val localUrl: String = "",
    val remoteUrl: String = "",
    val activeUrl: String = "",
    val connectionKind: ConnectionKind = ConnectionKind.LOCAL,
    val serverId: String = "",
    val serverName: String = "",
    val userId: String = "",
    val username: String = "",
    val accessToken: String = "",
    val primaryImageTag: String? = null,
) {
    val isConfigured: Boolean
        get() = localUrl.isNotBlank() || remoteUrl.isNotBlank() || activeUrl.isNotBlank()

    val isAuthenticated: Boolean
        get() = accessToken.isNotBlank() && userId.isNotBlank() && isConfigured

    val profileKey: String
        get() = if (userId.isBlank()) "" else SavedUserProfile.buildKey(
            serverId = serverId,
            fallbackUrl = activeUrl.ifBlank { localUrl.ifBlank { remoteUrl } },
            userId = userId,
        )

    fun displayTitle(): String = serverName.ifBlank {
        when (slot) {
            ServerProfileSlot.HOME -> "Home Server (LAN)"
            ServerProfileSlot.REMOTE -> "Remote Server"
        }
    }

    fun primaryUrlForDisplay(): String = activeUrl.ifBlank {
        if (slot == ServerProfileSlot.HOME) {
            localUrl.ifBlank { remoteUrl }
        } else {
            remoteUrl.ifBlank { localUrl }
        }
    }
}

@Serializable
data class SavedUserProfile(
    val id: String = "",
    val slot: ServerProfileSlot = ServerProfileSlot.HOME,
    val serverId: String = "",
    val serverName: String = "",
    val localUrl: String = "",
    val remoteUrl: String = "",
    val activeUrl: String = "",
    val connectionKind: ConnectionKind = ConnectionKind.LOCAL,
    val userId: String = "",
    val username: String = "",
    val accessToken: String = "",
    val primaryImageTag: String? = null,
) {
    val isAuthenticated: Boolean
        get() = accessToken.isNotBlank() && userId.isNotBlank() && (localUrl.isNotBlank() || remoteUrl.isNotBlank() || activeUrl.isNotBlank())

    fun resolvedId(): String = id.ifBlank {
        buildKey(serverId, activeUrl.ifBlank { localUrl.ifBlank { remoteUrl } }, userId)
    }

    fun displayServerName(): String = serverName.ifBlank {
        if (slot == ServerProfileSlot.HOME) "Home Server" else "Remote Server"
    }

    fun primaryUrlForDisplay(): String = activeUrl.ifBlank { localUrl.ifBlank { remoteUrl } }

    companion object {
        fun buildKey(serverId: String, fallbackUrl: String, userId: String): String {
            val srv = serverId.trim().ifBlank { fallbackUrl.trim().trimEnd('/').lowercase() }
            return "$srv:${userId.trim()}"
        }
    }
}

data class SessionState(
    val localUrl: String = "",
    val tailscaleUrl: String = "",
    val activeUrl: String = "",
    val connectionKind: ConnectionKind = ConnectionKind.LOCAL,
    val serverId: String = "",
    val serverName: String = "",
    val userId: String = "",
    val username: String = "",
    val accessToken: String = "",
    val primaryImageTag: String? = null,
    val deviceId: String = "",
    val playbackMode: PlaybackMode = PlaybackMode.INTEGRATED,
    val playbackModeConfigured: Boolean = false,
    val playerSetupCompleted: Boolean = false,
    val preferredClientId: String = "",
    val externalPlayerPackage: String = "",
    val activeProfileSlot: ServerProfileSlot = ServerProfileSlot.HOME,
    val homeProfile: ServerProfile = ServerProfile(slot = ServerProfileSlot.HOME, label = "Home Server"),
    val remoteProfile: ServerProfile = ServerProfile(slot = ServerProfileSlot.REMOTE, label = "Remote Server"),
    val savedUsers: List<SavedUserProfile> = emptyList(),
    val subtitleStyle: SubtitleStylePrefs = SubtitleStylePrefs(),
    val preferredAudioLanguage: String = LanguagePrefs.AUDIO_ORIGINAL,
    val preferredSubtitleLanguage: String = LanguagePrefs.SUBTITLE_OFF,
) {
    val isAuthenticated: Boolean
        get() = accessToken.isNotBlank() && userId.isNotBlank() && (localUrl.isNotBlank() || tailscaleUrl.isNotBlank() || activeUrl.isNotBlank())

    val activeUserKey: String
        get() = if (userId.isBlank()) "" else SavedUserProfile.buildKey(
            serverId = serverId,
            fallbackUrl = activeUrl.ifBlank { localUrl.ifBlank { tailscaleUrl } },
            userId = userId,
        )

    /** Aliases for ergonomic profile switching across UI callers. */
    val activeProfileKey: String get() = activeUserKey
    val savedProfiles: List<SavedUserProfile> get() = savedUsers

    fun switchToUserProfile(profileKey: String): SessionState = switchToSavedUser(profileKey)
    fun removeUserProfile(profileKey: String): SessionState = removeSavedUser(profileKey)
    fun upsertUserProfile(profile: ServerProfile): SessionState =
        if (profile.isAuthenticated) upsertSavedUser(profile.toSavedUserProfile()) else this

    fun profileFor(slot: ServerProfileSlot): ServerProfile = when (slot) {
        ServerProfileSlot.HOME -> homeProfile
        ServerProfileSlot.REMOTE -> remoteProfile
    }

    fun activeProfile(): ServerProfile = profileFor(activeProfileSlot)

    fun otherSlot(): ServerProfileSlot = if (activeProfileSlot == ServerProfileSlot.HOME) {
        ServerProfileSlot.REMOTE
    } else {
        ServerProfileSlot.HOME
    }

    /**
     * Updates one profile slot and, if that slot is active, mirrors its fields onto the top-level SessionState
     * and upserts the authenticated user into [savedUsers].
     */
    fun withUpdatedProfile(slot: ServerProfileSlot, profile: ServerProfile): SessionState {
        val normalized = profile.copy(
            slot = slot,
            label = if (slot == ServerProfileSlot.HOME) "Home Server" else "Remote Server",
        )
        val withProfiles = when (slot) {
            ServerProfileSlot.HOME -> copy(homeProfile = normalized)
            ServerProfileSlot.REMOTE -> copy(remoteProfile = normalized)
        }
        val mirrored = if (activeProfileSlot == slot) {
            withProfiles.mirrorProfile(normalized)
        } else {
            withProfiles
        }
        return if (normalized.isAuthenticated) {
            mirrored.upsertSavedUser(normalized.toSavedUserProfile())
        } else {
            mirrored
        }
    }

    /**
     * Inserts or updates a saved user profile keyed by `${serverId}:${userId}` so multiple users
     * on the same Jellyfin server (and across different servers) coexist cleanly.
     */
    fun upsertSavedUser(profile: SavedUserProfile): SessionState {
        if (!profile.isAuthenticated) return this
        val key = profile.resolvedId()
        val normalized = profile.copy(id = key)
        val existingIdx = savedUsers.indexOfFirst { it.resolvedId().equals(key, ignoreCase = true) }
        val nextList = if (existingIdx >= 0) {
            savedUsers.toMutableList().apply { set(existingIdx, normalized) }
        } else {
            savedUsers + normalized
        }
        return copy(savedUsers = nextList)
    }

    /**
     * Switches to any saved user profile (same server or different server) in 1 tap without losing other users.
     */
    fun switchToSavedUser(profileKey: String): SessionState {
        val synced = syncActiveIntoProfile()
        val target = synced.savedUsers.firstOrNull { it.resolvedId().equals(profileKey, ignoreCase = true) }
            ?: return synced
        val asServerProfile = ServerProfile(
            slot = target.slot,
            label = if (target.slot == ServerProfileSlot.HOME) "Home Server" else "Remote Server",
            localUrl = target.localUrl,
            remoteUrl = target.remoteUrl,
            activeUrl = target.activeUrl,
            connectionKind = target.connectionKind,
            serverId = target.serverId,
            serverName = target.serverName,
            userId = target.userId,
            username = target.username,
            accessToken = target.accessToken,
            primaryImageTag = target.primaryImageTag,
        )
        return synced
            .copy(activeProfileSlot = target.slot)
            .withUpdatedProfile(target.slot, asServerProfile)
    }

    /**
     * Removes a saved user profile; if it was the currently active user, clears active auth while preserving server URLs.
     */
    fun removeSavedUser(profileKey: String): SessionState {
        val nextList = savedUsers.filterNot { it.resolvedId().equals(profileKey, ignoreCase = true) }
        val base = copy(savedUsers = nextList)
        return if (activeUserKey.equals(profileKey, ignoreCase = true)) {
            val cleared = base.activeProfile().copy(
                userId = "",
                username = "",
                accessToken = "",
                primaryImageTag = null,
            )
            base.withUpdatedProfile(base.activeProfileSlot, cleared)
        } else {
            base
        }
    }

    /**
     * Updates the active user's synced Jellyfin avatar tag across top-level state, active slot, and [savedUsers].
     */
    fun withUpdatedPrimaryImageTag(tag: String?): SessionState {
        val updatedProfile = activeProfile().copy(primaryImageTag = tag)
        return withUpdatedProfile(activeProfileSlot, updatedProfile)
    }

    /**
     * Switches the active server profile slot (Home <-> Remote) without losing the other profile's URLs or credentials.
     */
    fun switchToProfile(slot: ServerProfileSlot): SessionState {
        val syncedCurrent = syncActiveIntoProfile()
        val target = syncedCurrent.profileFor(slot)
        return syncedCurrent
            .copy(activeProfileSlot = slot)
            .mirrorProfile(target)
    }

    fun syncActiveIntoProfile(): SessionState {
        val currentProfile = ServerProfile(
            slot = activeProfileSlot,
            label = if (activeProfileSlot == ServerProfileSlot.HOME) "Home Server" else "Remote Server",
            localUrl = localUrl,
            remoteUrl = tailscaleUrl,
            activeUrl = activeUrl,
            connectionKind = connectionKind,
            serverId = serverId,
            serverName = serverName,
            userId = userId,
            username = username,
            accessToken = accessToken,
            primaryImageTag = primaryImageTag,
        )
        val updatedSlots = when (activeProfileSlot) {
            ServerProfileSlot.HOME -> copy(homeProfile = currentProfile)
            ServerProfileSlot.REMOTE -> copy(remoteProfile = currentProfile)
        }
        return if (currentProfile.isAuthenticated) {
            updatedSlots.upsertSavedUser(currentProfile.toSavedUserProfile())
        } else {
            updatedSlots
        }
    }

    private fun mirrorProfile(profile: ServerProfile): SessionState = copy(
        localUrl = profile.localUrl,
        tailscaleUrl = profile.remoteUrl,
        activeUrl = profile.activeUrl,
        connectionKind = profile.connectionKind,
        serverId = profile.serverId,
        serverName = profile.serverName,
        userId = profile.userId,
        username = profile.username,
        accessToken = profile.accessToken,
        primaryImageTag = profile.primaryImageTag,
    )

    private fun ServerProfile.toSavedUserProfile(): SavedUserProfile = SavedUserProfile(
        id = SavedUserProfile.buildKey(serverId, activeUrl.ifBlank { localUrl.ifBlank { remoteUrl } }, userId),
        slot = slot,
        serverId = serverId,
        serverName = serverName,
        localUrl = localUrl,
        remoteUrl = remoteUrl,
        activeUrl = activeUrl,
        connectionKind = connectionKind,
        userId = userId,
        username = username,
        accessToken = accessToken,
        primaryImageTag = primaryImageTag,
    )
}

@Serializable
data class UserPreferencesSummary(
    val preferredAudioLanguage: String = LanguagePrefs.AUDIO_ORIGINAL,
    val preferredSubtitleLanguage: String = LanguagePrefs.SUBTITLE_OFF,
)

@Serializable
data class DayPlanResponse(
    val activeDayPart: String = "evening",
    val today: DaySchedule = DaySchedule(),
    val tomorrow: DaySchedule = DaySchedule(),
    val preferences: UserPreferencesSummary? = null,
    val waitingNewSeasonCount: Int = 0,
    val readyWaitingShows: List<WaitingShowItem> = emptyList(),
    val hasAnyTrackedContent: Boolean = false,
    val needsSetup: Boolean = false,
)

@Serializable
data class DaySchedule(
    val date: String = "",
    val isoWeekday: Int = 1,
    val items: List<DayPlanItem> = emptyList(),
)

@Serializable
data class DayPlanItem(
    val kind: String = "episode",
    val dayPart: String = "evening",
    val itemId: String = "",
    val seriesId: String? = null,
    val episodeId: String? = null,
    val title: String = "",
    val subtitle: String? = null,
    val episodeCode: String? = null,
    val runtimeMinutes: Int? = null,
    val imageItemId: String? = null,
    val imageTag: String? = null,
    val backdropItemId: String? = null,
    val backdropImageTag: String? = null,
    val overview: String? = null,
    val playbackPositionTicks: Long = 0L,
    val playbackProgressPercent: Int? = null,
    val showMode: String? = null,
    val isCompleted: Boolean = false,
    val isAvailableInLibrary: Boolean = true,
    val airDateLabel: String? = null,
    val isExternal: Boolean = false,
    val externalService: String? = null,
    val externalUrl: String? = null,
    val externalPosterUrl: String? = null,
)

@Serializable
data class WeekPlanResponse(
    val localDate: String = "",
    val weekStartDate: String = "",
    val weekEndDate: String = "",
    val currentIsoWeekday: Int = 1,
    val cells: List<WeekCellItem> = emptyList(),
    val daySummaries: List<WeekDaySummaryItem> = emptyList(),
    val activeShows: List<TrackedShowItem> = emptyList(),
    val waitingShows: List<WaitingShowItem> = emptyList(),
    val hasWaitingNewSeason: Boolean = false,
) {
    /** Alias matching the v2.2 UI contract (`shows`): all actively tracked shows on the weekly schedule. */
    val shows: List<TrackedShowItem> get() = activeShows

    fun cellsForWeekday(isoWeekday: Int): List<WeekCellItem> =
        cells.filter { it.weekday == isoWeekday }.sortedBy { dayPartOrder(it.dayPart) }

    fun summaryForWeekday(isoWeekday: Int): WeekDaySummaryItem? =
        daySummaries.firstOrNull { it.weekday == isoWeekday }

    companion object {
        fun dayPartOrder(dayPart: String): Int = when (dayPart.lowercase()) {
            "morning" -> 0
            "afternoon" -> 1
            else -> 2
        }
    }
}

@Serializable
data class WeekCellItem(
    val weekday: Int = 1,
    val dayPart: String = "evening",
    val totalRuntimeMinutes: Int = 0,
    val budgetMinutes: Int = 0,
    val entries: List<WeekGridEntryItem> = emptyList(),
    val scheduledMovies: List<WeekMovieEntryItem> = emptyList(),
    val hasMoviePause: Boolean = false,
)

@Serializable
data class WeekGridEntryItem(
    val seriesId: String = "",
    val title: String = "",
    val imageTag: String? = null,
    val mode: String = "library",
    val weekday: Int = 1,
    val dayPart: String = "evening",
    val effectiveRuntimeMinutes: Int = 0,
    val isHiatus: Boolean = false,
    val nextAirDate: String? = null,
    val episodeCode: String? = null,
    val airDate: String? = null,
    val isExternal: Boolean = false,
    val externalService: String? = null,
    val externalUrl: String? = null,
    val externalPosterUrl: String? = null,
)

@Serializable
data class WeekMovieEntryItem(
    val movieId: String = "",
    val date: String = "",
    val title: String = "",
    val productionYear: Int? = null,
    val runtimeMinutes: Int = 0,
    val imageTag: String? = null,
    val isPlayed: Boolean = false,
    val effectivePauseEveningTv: Boolean = true,
)

@Serializable
data class WeekDaySummaryItem(
    val weekday: Int = 1,
    val totalRuntimeMinutes: Int = 0,
    val dailyBudgetMinutes: Int = 0,
    val isOverBudget: Boolean = false,
)

@Serializable
data class TrackedShowItem(
    val seriesId: String = "",
    val title: String = "",
    val name: String = "",
    val productionYear: Int? = null,
    val imageTag: String? = null,
    val mode: String = "library",
    val status: String = "active",
    val weekdays: List<Int> = emptyList(),
    val preferredTimeOfDay: String = "evening",
    val effectiveRuntimeMinutes: Int = 0,
    val isEnded: Boolean = false,
    val isHiatus: Boolean = false,
    val nextAirDate: String? = null,
    val nextEpisodeCode: String? = null,
    val hasNewSeasonAvailable: Boolean = false,
    val newEpisodeCode: String? = null,
    val waitingReason: String? = null,
    val isExternal: Boolean = false,
    val externalService: String? = null,
    val externalUrl: String? = null,
    val externalPosterUrl: String? = null,
) {
    val displayTitle: String get() = title.ifBlank { name }
}

@Serializable
data class WaitingShowItem(
    val seriesId: String = "",
    val title: String = "",
    val imageTag: String? = null,
    val hasNewSeasonAvailable: Boolean = false,
    val newEpisodeCode: String? = null,
    val newSeasonEpisodeCode: String? = null,
    val nextEpisodeCode: String? = null,
    val nextAirDate: String? = null,
    val waitingReason: String? = null,
    val statusText: String? = null,
    val isExternal: Boolean = false,
    val externalService: String? = null,
    val externalUrl: String? = null,
    val externalPosterUrl: String? = null,
) {
    val displayEpisodeCode: String?
        get() = newEpisodeCode?.takeIf { it.isNotBlank() }
            ?: newSeasonEpisodeCode?.takeIf { it.isNotBlank() }
            ?: nextEpisodeCode?.takeIf { it.isNotBlank() }

    val displayStatusText: String?
        get() = waitingReason?.takeIf { it.isNotBlank() }
            ?: statusText?.takeIf { it.isNotBlank() }
}

@Serializable
data class LibraryMovieItem(
    val movieId: String = "",
    val title: String = "",
    val name: String = "",
    val originalTitle: String? = null,
    val productionYear: Int? = null,
    val runtimeMinutes: Int = 0,
    val imageTag: String? = null,
    val isPlayed: Boolean = false,
    val dateCreatedUtc: String? = null,
    val inWatchlist: Boolean = false,
    val scheduledDates: List<String> = emptyList(),
) {
    val displayTitle: String
        get() = title.ifBlank { name }
}

@Serializable
data class WeekdayTvEveningLoad(
    val weekday: Int = 1,
    val libraryShowCount: Int = 0,
    val airingShowCount: Int = 0,
    val totalRuntimeMinutes: Int = 0,
    val showTitles: List<String> = emptyList(),
)

@Serializable
data class MoviesPlanResponse(
    val todayDate: String = "",
    val tomorrowDate: String = "",
    val weekdayTvEveningLoads: List<WeekdayTvEveningLoad> = emptyList(),
    val tonight: List<ScheduledMovieItem> = emptyList(),
    val tomorrow: List<ScheduledMovieItem> = emptyList(),
    val upcoming: List<ScheduledMovieItem> = emptyList(),
    val scheduledMovies: List<ScheduledMovieItem> = emptyList(),
    val watchlist: List<LibraryMovieItem> = emptyList(),
) {
    val allScheduledMovies: List<ScheduledMovieItem>
        get() = (tonight + tomorrow + upcoming + scheduledMovies)
            .distinctBy { "${it.movieId}|${it.date}" }
            .sortedBy { it.date }
}

@Serializable
data class ScheduledMovieItem(
    val movieId: String = "",
    val date: String = "",
    val title: String = "",
    val productionYear: Int? = null,
    val runtimeMinutes: Int = 0,
    val imageTag: String? = null,
    val isPlayed: Boolean = false,
    val effectivePauseEveningTv: Boolean = true,
    val eveningTvShowCount: Int = 0,
    val eveningTvShowTitles: List<String> = emptyList(),
)

@Serializable
data class WatchlistMovieItem(
    val movieId: String = "",
    val title: String = "",
    val productionYear: Int? = null,
    val runtimeMinutes: Int = 0,
    val imageTag: String? = null,
    val isPlayed: Boolean = false,
)

@Serializable
data class PublicServerInfo(
    @SerialName("Id") val id: String = "",
    @SerialName("ServerName") val serverName: String = "Jellyfin",
    @SerialName("Version") val version: String = "",
)

@Serializable
data class AuthResponse(
    @SerialName("AccessToken") val accessToken: String = "",
    @SerialName("ServerId") val serverId: String = "",
    @SerialName("User") val user: AuthUser? = null,
)

@Serializable
data class AuthUser(
    @SerialName("Id") val id: String = "",
    @SerialName("Name") val name: String = "",
    @SerialName("PrimaryImageTag") val primaryImageTag: String? = null,
)

@Serializable
data class PublicUserDto(
    @SerialName("Id") val id: String = "",
    @SerialName("Name") val name: String = "",
    @SerialName("PrimaryImageTag") val primaryImageTag: String? = null,
    @SerialName("HasPassword") val hasPassword: Boolean = true,
)

@Serializable
data class QuickConnectResult(
    @SerialName("Secret") val secret: String = "",
    @SerialName("Code") val code: String = "",
    @SerialName("Authenticated") val authenticated: Boolean = false,
)

@Serializable
data class PlaybackInfoResponse(
    @SerialName("PlaySessionId") val playSessionId: String? = null,
    @SerialName("MediaSources") val mediaSources: List<MediaSourceDto> = emptyList(),
)

@Serializable
data class MediaSourceDto(
    @SerialName("Id") val id: String = "",
    @SerialName("Container") val container: String? = null,
    @SerialName("SupportsDirectPlay") val supportsDirectPlay: Boolean = false,
    @SerialName("SupportsDirectStream") val supportsDirectStream: Boolean = false,
    @SerialName("TranscodingUrl") val transcodingUrl: String? = null,
    @SerialName("RunTimeTicks") val runTimeTicks: Long? = null,
    @SerialName("DefaultAudioStreamIndex") val defaultAudioStreamIndex: Int? = null,
    @SerialName("DefaultSubtitleStreamIndex") val defaultSubtitleStreamIndex: Int? = null,
    @SerialName("MediaStreams") val mediaStreams: List<MediaStreamDto> = emptyList(),
)

@Serializable
data class MediaStreamDto(
    @SerialName("Index") val index: Int = -1,
    @SerialName("Type") val type: String = "",
    @SerialName("Codec") val codec: String? = null,
    @SerialName("Language") val language: String? = null,
    @SerialName("DisplayTitle") val displayTitle: String? = null,
    @SerialName("Title") val title: String? = null,
    @SerialName("IsDefault") val isDefault: Boolean = false,
    @SerialName("IsExternal") val isExternal: Boolean = false,
    @SerialName("IsTextSubtitleStream") val isTextSubtitleStream: Boolean = true,
)

@Serializable
data class JellyfinItemDetailDto(
    @SerialName("Id") val id: String = "",
    @SerialName("Name") val name: String = "",
    @SerialName("SeriesName") val seriesName: String? = null,
    @SerialName("ParentIndexNumber") val parentIndexNumber: Int? = null,
    @SerialName("IndexNumber") val indexNumber: Int? = null,
    @SerialName("ProductionYear") val productionYear: Int? = null,
    @SerialName("Overview") val overview: String? = null,
    @SerialName("RunTimeTicks") val runTimeTicks: Long? = null,
    @SerialName("UserData") val userData: JellyfinUserDataDto? = null,
)

@Serializable
data class JellyfinUserDataDto(
    @SerialName("PlaybackPositionTicks") val playbackPositionTicks: Long = 0L,
    @SerialName("Played") val played: Boolean = false,
)

data class MediaTrackOption(
    val index: Int,
    val label: String,
    val language: String,
    val codec: String,
    val vttUrl: String? = null,
)

data class ResolvedAndroidPlayback(
    val itemId: String,
    val mediaSourceId: String,
    val playSessionId: String,
    val title: String,
    val subtitle: String,
    val playMethod: String,
    val isHls: Boolean,
    val streamUrl: String,
    val directRawStreamUrl: String,
    val startPositionTicks: Long,
    val runTimeTicks: Long,
    val audioTracks: List<MediaTrackOption>,
    val subtitleTracks: List<MediaTrackOption>,
    val selectedAudioIndex: Int?,
    val selectedSubtitleIndex: Int?,
)
