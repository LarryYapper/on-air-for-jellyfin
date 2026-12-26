package dev.onair.data

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

enum class ConnectionKind {
    LOCAL,
    TAILSCALE,
}

enum class PlaybackMode {
    INTEGRATED,
    WHOLPHIN,
    EXTERNAL,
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
    val deviceId: String = "",
    val playbackMode: PlaybackMode = PlaybackMode.INTEGRATED,
    val externalPlayerPackage: String = "",
) {
    val isAuthenticated: Boolean
        get() = accessToken.isNotBlank() && userId.isNotBlank() && (localUrl.isNotBlank() || tailscaleUrl.isNotBlank() || activeUrl.isNotBlank())
}

@Serializable
data class DayPlanResponse(
    val activeDayPart: String = "evening",
    val today: DaySchedule = DaySchedule(),
    val tomorrow: DaySchedule = DaySchedule(),
    val waitingNewSeasonCount: Int = 0,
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
)

@Serializable
data class WeekPlanResponse(
    val waitingShows: List<WaitingShowItem> = emptyList(),
)

@Serializable
data class WaitingShowItem(
    val seriesId: String = "",
    val title: String = "",
    val imageTag: String? = null,
    val hasNewSeasonAvailable: Boolean = false,
    val newSeasonEpisodeCode: String? = null,
    val nextAirDate: String? = null,
    val statusText: String? = null,
)

@Serializable
data class MoviesPlanResponse(
    val scheduledMovies: List<ScheduledMovieItem> = emptyList(),
    val watchlist: List<WatchlistMovieItem> = emptyList(),
)

@Serializable
data class ScheduledMovieItem(
    val movieId: String = "",
    val date: String = "",
    val title: String = "",
    val productionYear: Int? = null,
    val runtimeMinutes: Int = 0,
    val imageTag: String? = null,
    val isPlayed: Boolean = false,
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
