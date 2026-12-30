package dev.onair.data

import android.os.Build
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import java.net.URLEncoder
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import java.time.ZonedDateTime
import java.util.concurrent.TimeUnit

object JellyfinApiClient {
    const val TICKS_PER_SECOND = 10_000_000L
    private const val CLIENT_NAME = "On Air Android"
    private const val CLIENT_VERSION = "2.10.0"

    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    val httpClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    fun buildAuthHeader(deviceId: String, token: String? = null, deviceName: String = Build.MODEL ?: "Android"): String {
        val safeDevice = deviceName.replace("\"", "")
        val parts = mutableListOf(
            "Client=\"$CLIENT_NAME\"",
            "Device=\"$safeDevice\"",
            "DeviceId=\"$deviceId\"",
            "Version=\"$CLIENT_VERSION\"",
        )
        if (!token.isNullOrBlank()) {
            parts.add("Token=\"$token\"")
        }
        return "MediaBrowser ${parts.joinToString(", ")}"
    }

    fun posterUrl(
        baseUrl: String,
        itemId: String?,
        imageTag: String?,
        fillWidth: Int = 340,
        externalPosterUrl: String? = null,
    ): String? {
        if (!externalPosterUrl.isNullOrBlank()) return externalPosterUrl.trim()
        if (baseUrl.isBlank() || itemId.isNullOrBlank() || imageTag.isNullOrBlank()) return null
        return "${baseUrl.trimEnd('/')}/Items/${enc(itemId)}/Images/Primary?fillWidth=$fillWidth&quality=90&tag=${enc(imageTag)}"
    }

    fun backdropUrl(baseUrl: String, itemId: String?, imageTag: String?, fillWidth: Int = 1280): String? {
        if (baseUrl.isBlank() || itemId.isNullOrBlank() || imageTag.isNullOrBlank()) return null
        return "${baseUrl.trimEnd('/')}/Items/${enc(itemId)}/Images/Backdrop/0?fillWidth=$fillWidth&quality=85&tag=${enc(imageTag)}"
    }

    fun userAvatarUrl(baseUrl: String, userId: String?, imageTag: String?, fillWidth: Int = 120): String? {
        if (baseUrl.isBlank() || userId.isNullOrBlank() || imageTag.isNullOrBlank()) return null
        return "${baseUrl.trimEnd('/')}/Users/${enc(userId)}/Images/Primary?tag=${enc(imageTag)}&fillWidth=$fillWidth&quality=90"
    }

    suspend fun getPublicUsers(
        baseUrl: String,
        deviceId: String = "onair-android",
    ): Result<List<PublicUserDto>> = withContext(Dispatchers.IO) {
        runCatching {
            val normalized = ServerConnectionResolver.normalizeUrl(baseUrl)
            if (normalized.isEmpty()) error("Empty server URL")
            val req = Request.Builder()
                .url("$normalized/Users/Public")
                .header("Accept", "application/json")
                .header("Authorization", buildAuthHeader(deviceId))
                .get()
                .build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Public users error (HTTP ${res.code})")
                json.decodeFromString(ListSerializer(PublicUserDto.serializer()), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun getCurrentUserInfo(session: SessionState): Result<PublicUserDto> = withContext(Dispatchers.IO) {
        runCatching {
            if (!session.isAuthenticated) error("Not authenticated")
            val req = authedRequest(session, "Users/${enc(session.userId)}").get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("User profile error (HTTP ${res.code})")
                json.decodeFromString(PublicUserDto.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun authenticateByName(
        baseUrl: String,
        username: String,
        password: String,
        deviceId: String,
    ): Result<AuthResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val body = buildJsonObject {
                put("Username", username)
                put("Pw", password)
            }.toString().toRequestBody(jsonType)

            val req = Request.Builder()
                .url("${baseUrl.trimEnd('/')}/Users/AuthenticateByName")
                .header("Accept", "application/json")
                .header("Authorization", buildAuthHeader(deviceId))
                .post(body)
                .build()

            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    error(if (res.code == 401) "Invalid username or password." else "Sign-in failed (HTTP ${res.code}).")
                }
                json.decodeFromString(AuthResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun initiateQuickConnect(baseUrl: String, deviceId: String): Result<QuickConnectResult> =
        withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder()
                    .url("${baseUrl.trimEnd('/')}/QuickConnect/Initiate")
                    .header("Accept", "application/json")
                    .header("Authorization", buildAuthHeader(deviceId))
                    .post("{}".toRequestBody(jsonType))
                    .build()

                httpClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) {
                        error(
                            if (res.code == 401 || res.code == 403) {
                                "Quick Connect is disabled on this Jellyfin server."
                            } else {
                                "Quick Connect failed (HTTP ${res.code})."
                            }
                        )
                    }
                    json.decodeFromString(QuickConnectResult.serializer(), res.body?.string().orEmpty())
                }
            }
        }

    suspend fun pollQuickConnect(baseUrl: String, secret: String, deviceId: String): Boolean =
        withContext(Dispatchers.IO) {
            runCatching {
                val req = Request.Builder()
                    .url("${baseUrl.trimEnd('/')}/QuickConnect/Connect?secret=${enc(secret)}")
                    .header("Accept", "application/json")
                    .header("Authorization", buildAuthHeader(deviceId))
                    .get()
                    .build()
                httpClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) return@use false
                    val parsed = json.decodeFromString(QuickConnectResult.serializer(), res.body?.string().orEmpty())
                    parsed.authenticated
                }
            }.getOrDefault(false)
        }

    suspend fun authenticateWithQuickConnect(
        baseUrl: String,
        secret: String,
        deviceId: String,
    ): Result<AuthResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val body = buildJsonObject { put("Secret", secret) }.toString().toRequestBody(jsonType)
            val req = Request.Builder()
                .url("${baseUrl.trimEnd('/')}/Users/AuthenticateWithQuickConnect")
                .header("Accept", "application/json")
                .header("Authorization", buildAuthHeader(deviceId))
                .post(body)
                .build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Quick Connect exchange failed (HTTP ${res.code}).")
                json.decodeFromString(AuthResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun getServerPluginVersion(session: SessionState): Result<String?> = withContext(Dispatchers.IO) {
        runCatching {
            if (!session.isAuthenticated) return@runCatching null
            val req = authedRequest(session, "OnAir/Status").get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@use null
                val raw = res.body?.string().orEmpty()
                if (raw.isBlank()) return@use null
                val obj = json.parseToJsonElement(raw).jsonObject
                (obj["version"] ?: obj["Version"])?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
            }
        }
    }

    suspend fun getDayPlan(session: SessionState): Result<DayPlanResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val query = localContextQuery()
            val req = authedRequest(session, "OnAir/Plan/Day?$query").get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("HTTP ${res.code}")
                json.decodeFromString(DayPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun getWeekPlan(session: SessionState): Result<WeekPlanResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val query = localContextQuery()
            val req = authedRequest(session, "OnAir/Plan/Week?$query").get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("HTTP ${res.code}")
                json.decodeFromString(WeekPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    /**
     * Restores a waiting show back to active status on the weekly schedule.
     * Uses PATCH OnAir/Shows/{seriesId}/Status (matching Jellyfin.Plugin.OnAir's [HttpPatch] route),
     * falling back to POST only if a server replies HTTP 405.
     */
    suspend fun setShowStatus(
        session: SessionState,
        seriesId: String,
        status: String = "active",
    ): Result<WeekPlanResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val query = localContextQuery()
            val path = "OnAir/Shows/${enc(seriesId)}/Status?$query"
            val payload = buildJsonObject { put("status", status) }.toString()

            val patchReq = authedRequest(session, path)
                .patch(payload.toRequestBody(jsonType))
                .build()

            httpClient.newCall(patchReq).execute().use { res ->
                if (res.isSuccessful) {
                    return@runCatching json.decodeFromString(WeekPlanResponse.serializer(), res.body?.string().orEmpty())
                }
                if (res.code != 405) {
                    error("Could not update show status (HTTP ${res.code})")
                }
            }

            val postReq = authedRequest(session, path)
                .post(payload.toRequestBody(jsonType))
                .build()
            httpClient.newCall(postReq).execute().use { res ->
                if (!res.isSuccessful) error("Could not update show status (HTTP ${res.code})")
                json.decodeFromString(WeekPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun getMoviesPlan(session: SessionState): Result<MoviesPlanResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val query = localContextQuery()
            val req = authedRequest(session, "OnAir/Movies?$query").get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("HTTP ${res.code}")
                json.decodeFromString(MoviesPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun getMoviesLibrary(
        session: SessionState,
        query: String = "",
        unwatchedOnly: Boolean = true,
        sortBy: String = "dateAdded",
        limit: Int = 40,
        excludePlanned: Boolean = shouldExcludePlanned(query, unwatchedOnly),
    ): Result<List<LibraryMovieItem>> = withContext(Dispatchers.IO) {
        runCatching {
            val params = buildString {
                append(localContextQuery())
                append("&query=").append(enc(query.trim()))
                append("&limit=").append(limit.coerceIn(1, 100))
                append("&unwatchedOnly=").append(if (unwatchedOnly) "true" else "false")
                append("&excludePlanned=").append(if (excludePlanned) "true" else "false")
                if (sortBy.isNotBlank()) {
                    append("&sortBy=").append(enc(sortBy))
                }
            }
            val req = authedRequest(session, "OnAir/Library/Movies?$params").get().build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Movie library error (HTTP ${res.code})")
                json.decodeFromString(ListSerializer(LibraryMovieItem.serializer()), res.body?.string().orEmpty())
            }
        }
    }

    /**
     * Browse Unwatched (no search text) hides movies that are already scheduled or on the watchlist;
     * explicitly searching by name still finds them.
     */
    fun shouldExcludePlanned(query: String, unwatchedOnly: Boolean): Boolean =
        unwatchedOnly && query.isBlank()

    suspend fun setMoviePlayed(
        session: SessionState,
        movieId: String,
        played: Boolean,
    ): Result<MoviesPlanResponse> = withContext(Dispatchers.IO) {
        val primary = runCatching {
            val query = localContextQuery()
            val payload = buildJsonObject { put("played", played) }.toString().toRequestBody(jsonType)
            val req = authedRequest(session, "OnAir/Movies/${enc(movieId)}/Played?$query")
                .post(payload)
                .build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Could not update watched state (HTTP ${res.code})")
                json.decodeFromString(MoviesPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
        if (primary.isSuccess) return@withContext primary

        // Fallback to Jellyfin's native PlayedItems API so marking watched works even on older plugin builds.
        val nativeRes = setItemPlayed(session, movieId, played)
        if (nativeRes.isFailure) return@withContext Result.failure(nativeRes.exceptionOrNull()!!)
        getMoviesPlan(session)
    }

    suspend fun addMovieToWatchlist(session: SessionState, movieId: String): Result<MoviesPlanResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val query = localContextQuery()
                val req = authedRequest(session, "OnAir/Movies/Watchlist/${enc(movieId)}?$query")
                    .put("{}".toRequestBody(jsonType))
                    .build()
                httpClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) error("Could not add to watchlist (HTTP ${res.code})")
                    json.decodeFromString(MoviesPlanResponse.serializer(), res.body?.string().orEmpty())
                }
            }
        }

    suspend fun removeMovieFromWatchlist(session: SessionState, movieId: String): Result<MoviesPlanResponse> =
        withContext(Dispatchers.IO) {
            runCatching {
                val query = localContextQuery()
                val req = authedRequest(session, "OnAir/Movies/Watchlist/${enc(movieId)}?$query")
                    .delete()
                    .build()
                httpClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) error("Could not remove from watchlist (HTTP ${res.code})")
                    json.decodeFromString(MoviesPlanResponse.serializer(), res.body?.string().orEmpty())
                }
            }
        }

    suspend fun scheduleMovie(
        session: SessionState,
        movieId: String,
        isoDate: String,
    ): Result<MoviesPlanResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val query = localContextQuery()
            val payload = buildJsonObject {
                put("movieId", movieId)
                put("date", isoDate)
            }.toString().toRequestBody(jsonType)
            val req = authedRequest(session, "OnAir/Movies/Schedule?$query")
                .put(payload)
                .build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Could not schedule movie (HTTP ${res.code})")
                json.decodeFromString(MoviesPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun unscheduleMovie(
        session: SessionState,
        movieId: String,
        isoDate: String,
    ): Result<MoviesPlanResponse> = withContext(Dispatchers.IO) {
        runCatching {
            val query = "${localContextQuery()}&date=${enc(isoDate)}"
            val req = authedRequest(session, "OnAir/Movies/Schedule/${enc(movieId)}?$query")
                .delete()
                .build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Could not unschedule movie (HTTP ${res.code})")
                json.decodeFromString(MoviesPlanResponse.serializer(), res.body?.string().orEmpty())
            }
        }
    }

    suspend fun dismissWaitingAlert(
        session: SessionState,
        seriesId: String,
        episodeCode: String?,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val payload = buildJsonObject {
                if (!episodeCode.isNullOrBlank()) {
                    put("episodeCode", episodeCode)
                }
            }.toString().toRequestBody(jsonType)
            val req = authedRequest(session, "OnAir/Waiting/${enc(seriesId)}/DismissAlert")
                .post(payload)
                .build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("Could not dismiss alert (HTTP ${res.code})")
            }
        }
    }

    suspend fun updateLanguagePreferences(
        session: SessionState,
        preferredAudioLanguage: String,
        preferredSubtitleLanguage: String,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val today = LocalDate.now().toString()
            val query = "date=${enc(today)}&hour=${LocalTime.now().hour}"
            val dayReq = authedRequest(session, "OnAir/Plan/Day?$query").get().build()
            val existingPrefsObj = httpClient.newCall(dayReq).execute().use { res ->
                if (!res.isSuccessful) error("HTTP ${res.code}")
                val raw = res.body?.string().orEmpty()
                val root = json.parseToJsonElement(raw).jsonObject
                root["preferences"]?.jsonObject ?: buildJsonObject {}
            }

            val merged = buildJsonObject {
                existingPrefsObj.forEach { (k, v) -> put(k, v) }
                put("preferredAudioLanguage", LanguagePrefs.normalizeAudioCode(preferredAudioLanguage))
                put("preferredSubtitleLanguage", LanguagePrefs.normalizeSubtitleCode(preferredSubtitleLanguage))
            }.toString().toRequestBody(jsonType)

            val putReq = authedRequest(session, "OnAir/Preferences").put(merged).build()
            httpClient.newCall(putReq).execute().use { res ->
                if (!res.isSuccessful) error("HTTP ${res.code}")
            }
        }
    }

    suspend fun requestPlaybackPlan(
        session: SessionState,
        itemId: String,
        startPositionTicks: Long? = null,
        audioStreamIndex: Int? = null,
        subtitleStreamIndex: Int? = null,
        preferredAudioLanguage: String? = null,
        preferredSubtitleLanguage: String? = null,
        forceH264Transcode: Boolean = false,
    ): Result<ResolvedAndroidPlayback> = withContext(Dispatchers.IO) {
        runCatching {
            val base = session.activeUrl.trimEnd('/')

            // Fetch item detail (best-effort) + PlaybackInfo
            val itemDetail = runCatching {
                val itemReq = authedRequest(session, "Users/${enc(session.userId)}/Items/${enc(itemId)}").get().build()
                httpClient.newCall(itemReq).execute().use { res ->
                    if (res.isSuccessful) {
                        json.decodeFromString(JellyfinItemDetailDto.serializer(), res.body?.string().orEmpty())
                    } else null
                }
            }.getOrNull()

            val payload = buildJsonObject {
                put("UserId", session.userId)
                put("StartTimeTicks", startPositionTicks ?: 0L)
                if (audioStreamIndex != null) put("AudioStreamIndex", audioStreamIndex)
                if (subtitleStreamIndex != null) put("SubtitleStreamIndex", subtitleStreamIndex)
                put("EnableDirectPlay", !forceH264Transcode)
                put("EnableDirectStream", !forceH264Transcode)
                put("EnableTranscoding", true)
                // Never stream-copy potentially incompatible video (e.g. Dolby Vision / 10-bit HEVC) into MPEG-TS HLS segments,
                // which causes audio-only black-screen playback in ExoPlayer when audio is transcoded.
                put("AllowVideoStreamCopy", false)
                put("AllowAudioStreamCopy", true)
                put("DeviceProfile", buildAndroidDeviceProfile(forceH264Transcode))
            }.toString().toRequestBody(jsonType)

            val pbReq = authedRequest(
                session,
                "Items/${enc(itemId)}/PlaybackInfo?UserId=${enc(session.userId)}&AutoOpenLiveStream=true",
            ).post(payload).build()

            val playbackInfo = httpClient.newCall(pbReq).execute().use { res ->
                if (!res.isSuccessful) error("PlaybackInfo failed (HTTP ${res.code}).")
                json.decodeFromString(PlaybackInfoResponse.serializer(), res.body?.string().orEmpty())
            }

            val source = playbackInfo.mediaSources.firstOrNull()
                ?: error("Jellyfin returned no playable media source.")

            val playSessionId = playbackInfo.playSessionId ?: "onair-${System.currentTimeMillis()}"
            val directRawUrl = "$base/Videos/${enc(itemId)}/stream?static=true&MediaSourceId=${enc(source.id)}&PlaySessionId=${enc(playSessionId)}&api_key=${enc(session.accessToken)}"

            val audioTracks = source.mediaStreams
                .filter { it.type.equals("Audio", ignoreCase = true) && it.index >= 0 }
                .map { s ->
                    MediaTrackOption(
                        index = s.index,
                        label = s.displayTitle ?: s.title ?: "${(s.language ?: "Audio").uppercase()} (${s.codec.orEmpty()})",
                        language = s.language.orEmpty(),
                        codec = s.codec.orEmpty(),
                    )
                }

            val subtitleTracks = source.mediaStreams
                .filter { it.type.equals("Subtitle", ignoreCase = true) && it.index >= 0 }
                .map { s ->
                    val vtt = if (s.isTextSubtitleStream) {
                        "$base/Videos/${enc(itemId)}/${enc(source.id)}/Subtitles/${s.index}/0/Stream.vtt?api_key=${enc(session.accessToken)}"
                    } else null
                    MediaTrackOption(
                        index = s.index,
                        label = s.displayTitle ?: s.title ?: (s.language?.uppercase() ?: "Subtitle #${s.index}"),
                        language = s.language.orEmpty(),
                        codec = s.codec.orEmpty(),
                        vttUrl = vtt,
                    )
                }

            val useDirectPlay = !forceH264Transcode && source.supportsDirectPlay && audioStreamIndex == null
            val streamUrl: String
            val isHls: Boolean
            val playMethod: String

            if (!useDirectPlay && !source.transcodingUrl.isNullOrBlank()) {
                val rawT = source.transcodingUrl
                val abs = if (rawT.startsWith("http")) rawT else "$base/${rawT.trimStart('/')}"
                streamUrl = if (abs.contains("api_key=")) abs else "$abs${if (abs.contains('?')) '&' else '?'}api_key=${enc(session.accessToken)}"
                isHls = streamUrl.contains(".m3u8")
                playMethod = if (source.supportsDirectStream) "DirectStream" else "Transcode"
            } else {
                streamUrl = directRawUrl
                isHls = false
                playMethod = "DirectPlay"
            }

            val epCode = if (itemDetail?.parentIndexNumber != null && itemDetail.indexNumber != null) {
                "S%02dE%02d".format(itemDetail.parentIndexNumber, itemDetail.indexNumber)
            } else ""

            val title = itemDetail?.seriesName ?: itemDetail?.name ?: "Now Playing"
            val subtitle = if (!itemDetail?.seriesName.isNullOrBlank()) {
                listOf(epCode, itemDetail?.name.orEmpty()).filter { it.isNotBlank() }.joinToString(" · ")
            } else {
                itemDetail?.productionYear?.toString().orEmpty()
            }

            val resolvedStartTicks = startPositionTicks
                ?: if (itemDetail?.userData?.played == true) 0L else (itemDetail?.userData?.playbackPositionTicks ?: 0L)

            val resolvedAudioIndex = audioStreamIndex ?: LanguagePrefs.pickPreferredAudioIndex(
                tracks = audioTracks,
                preferredLanguage = preferredAudioLanguage ?: session.preferredAudioLanguage,
                serverDefaultIndex = source.defaultAudioStreamIndex,
            )
            val resolvedSubtitleIndex = subtitleStreamIndex ?: LanguagePrefs.pickPreferredSubtitleIndex(
                tracks = subtitleTracks,
                preferredLanguage = preferredSubtitleLanguage ?: session.preferredSubtitleLanguage,
                serverDefaultIndex = source.defaultSubtitleStreamIndex,
            )

            ResolvedAndroidPlayback(
                itemId = itemId,
                mediaSourceId = source.id,
                playSessionId = playSessionId,
                title = title,
                subtitle = subtitle,
                playMethod = playMethod,
                isHls = isHls,
                streamUrl = streamUrl,
                directRawStreamUrl = directRawUrl,
                startPositionTicks = resolvedStartTicks,
                runTimeTicks = source.runTimeTicks ?: itemDetail?.runTimeTicks ?: 0L,
                audioTracks = audioTracks,
                subtitleTracks = subtitleTracks,
                selectedAudioIndex = resolvedAudioIndex,
                selectedSubtitleIndex = resolvedSubtitleIndex,
            )
        }
    }

    suspend fun reportPlaybackEvent(
        session: SessionState,
        endpoint: String,
        itemId: String,
        mediaSourceId: String,
        playSessionId: String,
        playMethod: String,
        positionTicks: Long,
        isPaused: Boolean = false,
    ) = withContext(Dispatchers.IO) {
        runCatching {
            val payload = buildJsonObject {
                put("ItemId", itemId)
                put("MediaSourceId", mediaSourceId)
                put("PlaySessionId", playSessionId)
                put("PlayMethod", playMethod)
                put("PositionTicks", positionTicks.coerceAtLeast(0L))
                put("CanSeek", true)
                put("IsPaused", isPaused)
            }.toString().toRequestBody(jsonType)

            val req = authedRequest(session, endpoint).post(payload).build()
            httpClient.newCall(req).execute().close()
        }
    }

    suspend fun setExternalShowWatched(
        session: SessionState,
        seriesId: String,
        watched: Boolean,
    ): Result<Unit> = withContext(Dispatchers.IO) {
        runCatching {
            val today = LocalDate.now().toString()
            val req = authedRequest(
                session,
                "OnAir/External/Shows/${enc(seriesId)}/Watched?watched=$watched&date=${enc(today)}",
            ).post("{}".toRequestBody(jsonType)).build()
            httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) error("HTTP ${res.code}")
            }
        }
    }

    suspend fun setItemPlayed(session: SessionState, itemId: String, played: Boolean): Result<Unit> =
        withContext(Dispatchers.IO) {
            runCatching {
                val builder = authedRequest(session, "Users/${enc(session.userId)}/PlayedItems/${enc(itemId)}")
                val req = if (played) builder.post("{}".toRequestBody(jsonType)).build() else builder.delete().build()
                httpClient.newCall(req).execute().use { res ->
                    if (!res.isSuccessful) error("HTTP ${res.code}")
                }
            }
        }

    private fun buildAndroidDeviceProfile(forceH264Transcode: Boolean = false): JsonObject = buildJsonObject {
        put("Name", "On Air Android Media3")
        put("MaxStreamingBitrate", 120_000_000)
        put("MaxStaticBitrate", 120_000_000)
        put(
            "DirectPlayProfiles",
            buildJsonArray {
                if (forceH264Transcode) {
                    add(
                        buildJsonObject {
                            put("Container", "mp4,m4v")
                            put("Type", "Video")
                            put("VideoCodec", "h264")
                            put("AudioCodec", "aac,mp3")
                        }
                    )
                } else {
                    add(
                        buildJsonObject {
                            put("Container", "mkv,mp4,m4v,webm,ts")
                            put("Type", "Video")
                            put("VideoCodec", "h264,hevc,vp8,vp9,av1")
                            put("AudioCodec", "aac,mp3,opus,vorbis,flac,ac3,eac3")
                        }
                    )
                }
            }
        )
        put(
            "TranscodingProfiles",
            buildJsonArray {
                add(
                    buildJsonObject {
                        put("Container", "ts")
                        put("Type", "Video")
                        put("VideoCodec", "h264")
                        put("AudioCodec", "aac,mp3")
                        put("Context", "Streaming")
                        put("Protocol", "hls")
                        put("MaxAudioChannels", "2")
                        put("MinSegments", "1")
                        put("BreakOnNonKeyFrames", true)
                        put("SegmentLength", 6)
                    }
                )
            }
        )
        put(
            "CodecProfiles",
            buildJsonArray {
                add(
                    buildJsonObject {
                        put("Type", "Video")
                        put("Codec", "h264")
                        put(
                            "Conditions",
                            buildJsonArray {
                                add(
                                    buildJsonObject {
                                        put("Condition", "LessThanEqual")
                                        put("Property", "VideoBitDepth")
                                        put("Value", "8")
                                        put("IsRequired", false)
                                    }
                                )
                            }
                        )
                    }
                )
            }
        )
        put(
            "SubtitleProfiles",
            buildJsonArray {
                add(buildJsonObject { put("Format", "vtt"); put("Method", "External") })
                add(buildJsonObject { put("Format", "srt"); put("Method", "External") })
                add(buildJsonObject { put("Format", "subrip"); put("Method", "External") })
                add(buildJsonObject { put("Format", "ass"); put("Method", "External") })
                add(buildJsonObject { put("Format", "ssa"); put("Method", "External") })
            }
        )
    }

    private fun authedRequest(session: SessionState, relativePath: String): Request.Builder {
        return Request.Builder()
            .url("${session.activeUrl.trimEnd('/')}/${relativePath.trimStart('/')}")
            .header("Accept", "application/json")
            .header("Authorization", buildAuthHeader(session.deviceId, session.accessToken))
            .header("X-Emby-Token", session.accessToken)
    }

    private fun localContextQuery(): String {
        val nowDate = LocalDate.now().toString()
        val nowHour = LocalTime.now().hour
        val offsetMinutes = ZonedDateTime.now(ZoneId.systemDefault()).offset.totalSeconds / 60
        return "localDate=${enc(nowDate)}&localHour=$nowHour&tzOffsetMinutes=$offsetMinutes"
    }

    private fun enc(value: String): String = URLEncoder.encode(value, "UTF-8")
}
