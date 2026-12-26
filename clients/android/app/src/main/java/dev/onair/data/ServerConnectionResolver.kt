package dev.onair.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

data class ResolvedEndpoint(
    val activeUrl: String,
    val kind: ConnectionKind,
    val info: PublicServerInfo,
)

object ServerConnectionResolver {
    private val json = Json { ignoreUnknownKeys = true }

    fun normalizeUrl(raw: String): String {
        val trimmed = raw.trim()
        if (trimmed.isEmpty()) return ""
        val withScheme = if (trimmed.startsWith("http://", ignoreCase = true) ||
            trimmed.startsWith("https://", ignoreCase = true)
        ) {
            trimmed
        } else {
            "http://$trimmed"
        }
        return withScheme.trimEnd('/')
    }

    suspend fun probeServer(
        rawUrl: String,
        timeoutMs: Long = 1600L,
    ): Result<Pair<String, PublicServerInfo>> = withContext(Dispatchers.IO) {
        val url = normalizeUrl(rawUrl)
        if (url.isEmpty()) {
            return@withContext Result.failure(IllegalArgumentException("Empty server URL"))
        }

        val client = OkHttpClient.Builder()
            .connectTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
            .callTimeout(timeoutMs + 400L, TimeUnit.MILLISECONDS)
            .build()

        runCatching {
            val req = Request.Builder()
                .url("$url/System/Info/Public")
                .header("Accept", "application/json")
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    error("HTTP ${res.code}")
                }
                val body = res.body?.string().orEmpty()
                val info = json.decodeFromString(PublicServerInfo.serializer(), body)
                url to info
            }
        }
    }

    /**
     * Tries the Local LAN URL first with a crisp timeout, then seamlessly falls back to Tailscale.
     */
    suspend fun resolveBestEndpoint(
        localUrlRaw: String,
        tailscaleUrlRaw: String,
        localTimeoutMs: Long = 1600L,
        tailscaleTimeoutMs: Long = 4500L,
    ): Result<ResolvedEndpoint> {
        val localUrl = normalizeUrl(localUrlRaw)
        val tsUrl = normalizeUrl(tailscaleUrlRaw)

        if (localUrl.isEmpty() && tsUrl.isEmpty()) {
            return Result.failure(IllegalArgumentException("Enter a Local LAN or Tailscale Jellyfin URL."))
        }

        var lastError = "Could not reach Jellyfin server."

        if (localUrl.isNotEmpty()) {
            val localRes = probeServer(localUrl, localTimeoutMs)
            if (localRes.isSuccess) {
                val (url, info) = localRes.getOrThrow()
                return Result.success(ResolvedEndpoint(url, ConnectionKind.LOCAL, info))
            }
            lastError = "Local ($localUrl): ${localRes.exceptionOrNull()?.message ?: "unreachable"}"
        }

        if (tsUrl.isNotEmpty()) {
            val tsRes = probeServer(tsUrl, tailscaleTimeoutMs)
            if (tsRes.isSuccess) {
                val (url, info) = tsRes.getOrThrow()
                return Result.success(ResolvedEndpoint(url, ConnectionKind.TAILSCALE, info))
            }
            lastError = if (localUrl.isNotEmpty()) {
                "Local unreachable; Tailscale ($tsUrl): ${tsRes.exceptionOrNull()?.message ?: "failed"}"
            } else {
                "Tailscale ($tsUrl): ${tsRes.exceptionOrNull()?.message ?: "failed"}"
            }
        }

        return Result.failure(IllegalStateException(lastError))
    }
}
