package dev.onair.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import okhttp3.OkHttpClient
import okhttp3.Request
import java.util.concurrent.TimeUnit

data class StructuredServerUrl(
    val scheme: String = "http",
    val host: String = "",
    val port: String = "8096",
) {
    fun compose(): String = ServerConnectionResolver.composeStructuredUrl(scheme, host, port)
}

data class ResolvedEndpoint(
    val activeUrl: String,
    val kind: ConnectionKind,
    val info: PublicServerInfo,
)

object ServerConnectionResolver {
    private val json = Json { ignoreUnknownKeys = true }

    fun defaultPortForScheme(scheme: String): String =
        if (scheme.equals("https", ignoreCase = true)) "" else "8096"

    /**
     * Parses a raw URL (or host[:port][/path]) into a structured scheme / host / port triplet.
     * Blank input defaults to http:// + port 8096.
     */
    fun parseStructuredUrl(raw: String): StructuredServerUrl {
        val trimmed = raw.trim().trimEnd('/')
        if (trimmed.isEmpty()) {
            return StructuredServerUrl(scheme = "http", host = "", port = "8096")
        }

        val scheme: String
        val remainder: String
        when {
            trimmed.startsWith("https://", ignoreCase = true) -> {
                scheme = "https"
                remainder = trimmed.substring(8)
            }
            trimmed.startsWith("http://", ignoreCase = true) -> {
                scheme = "http"
                remainder = trimmed.substring(7)
            }
            else -> {
                scheme = "http"
                remainder = trimmed
            }
        }

        val slashIdx = remainder.indexOf('/')
        val authority = if (slashIdx >= 0) remainder.substring(0, slashIdx) else remainder
        val pathSuffix = if (slashIdx >= 0) remainder.substring(slashIdx).trimEnd('/') else ""

        // Handle IPv6 literal like [::1]:8096
        if (authority.startsWith("[")) {
            val closeIdx = authority.indexOf(']')
            if (closeIdx > 0) {
                val hostPart = authority.substring(0, closeIdx + 1) + pathSuffix
                val afterBracket = authority.substring(closeIdx + 1)
                val portPart = if (afterBracket.startsWith(":")) {
                    afterBracket.substring(1).filter { it.isDigit() }
                } else ""
                return StructuredServerUrl(scheme = scheme, host = hostPart, port = portPart)
            }
        }

        val colonIdx = authority.lastIndexOf(':')
        if (colonIdx > 0) {
            val candidatePort = authority.substring(colonIdx + 1)
            if (candidatePort.isNotEmpty() && candidatePort.all { it.isDigit() }) {
                val hostPart = authority.substring(0, colonIdx) + pathSuffix
                return StructuredServerUrl(scheme = scheme, host = hostPart, port = candidatePort)
            }
        }

        // No explicit port in the parsed URL -> leave port empty so https://domain.com stays clean
        // and explicit http://my-proxy doesn't silently force :8096.
        return StructuredServerUrl(
            scheme = scheme,
            host = (authority + pathSuffix).trim(),
            port = "",
        )
    }

    /**
     * Composes a normalized server URL from structured scheme ("http"/"https"), host/IP (optionally with base path),
     * and optional port. Gracefully handles users pasting a full URL into the host field.
     */
    fun composeStructuredUrl(
        scheme: String,
        host: String,
        port: String,
    ): String {
        val rawHost = host.trim()
        if (rawHost.isEmpty()) return ""

        // If user pasted a full http(s):// URL into the host box, honor its scheme & embedded port directly.
        if (rawHost.startsWith("http://", ignoreCase = true) || rawHost.startsWith("https://", ignoreCase = true)) {
            val parsed = parseStructuredUrl(rawHost)
            return composeClean(parsed.scheme, parsed.host, parsed.port)
        }

        val cleanScheme = if (scheme.equals("https", ignoreCase = true)) "https" else "http"
        val cleanPort = port.trim().filter { it.isDigit() }

        // If host itself already includes an explicit :port (and isn't bare IPv6), keep embedded port if port arg is blank
        val slashIdx = rawHost.indexOf('/')
        val authority = if (slashIdx >= 0) rawHost.substring(0, slashIdx) else rawHost
        val pathSuffix = if (slashIdx >= 0) rawHost.substring(slashIdx).trimEnd('/') else ""
        if (!authority.startsWith("[")) {
            val colonIdx = authority.lastIndexOf(':')
            if (colonIdx > 0) {
                val embeddedPort = authority.substring(colonIdx + 1)
                if (embeddedPort.isNotEmpty() && embeddedPort.all { it.isDigit() }) {
                    val hostOnly = authority.substring(0, colonIdx) + pathSuffix
                    val finalPort = cleanPort.ifBlank { embeddedPort }
                    return composeClean(cleanScheme, hostOnly, finalPort)
                }
            }
        }

        return composeClean(cleanScheme, rawHost.trimEnd('/'), cleanPort)
    }

    private fun composeClean(scheme: String, hostWithOptionalPath: String, portDigits: String): String {
        val trimmed = hostWithOptionalPath.trim().trimEnd('/')
        if (trimmed.isEmpty()) return ""
        val slashIdx = trimmed.indexOf('/')
        val hostOnly = if (slashIdx >= 0) trimmed.substring(0, slashIdx) else trimmed
        val pathSuffix = if (slashIdx >= 0) trimmed.substring(slashIdx) else ""
        val portSegment = if (portDigits.isNotEmpty()) ":$portDigits" else ""
        return "$scheme://$hostOnly$portSegment$pathSuffix".trimEnd('/')
    }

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
     * Tries the Local LAN URL first with a crisp timeout, then seamlessly falls back to Remote / Tailscale.
     */
    suspend fun resolveBestEndpoint(
        localUrlRaw: String,
        tailscaleUrlRaw: String,
        localTimeoutMs: Long = 2500L,
        tailscaleTimeoutMs: Long = 4500L,
        preferRemoteFirst: Boolean = false,
    ): Result<ResolvedEndpoint> {
        val localUrl = normalizeUrl(localUrlRaw)
        val remoteUrl = normalizeUrl(tailscaleUrlRaw)

        if (localUrl.isEmpty() && remoteUrl.isEmpty()) {
            return Result.failure(IllegalArgumentException("Enter a Local LAN or Remote / Tailscale Jellyfin URL."))
        }

        val attempts = if (preferRemoteFirst) {
            listOf(
                Triple(remoteUrl, ConnectionKind.TAILSCALE, tailscaleTimeoutMs),
                Triple(localUrl, ConnectionKind.LOCAL, localTimeoutMs),
            )
        } else {
            listOf(
                Triple(localUrl, ConnectionKind.LOCAL, localTimeoutMs),
                Triple(remoteUrl, ConnectionKind.TAILSCALE, tailscaleTimeoutMs),
            )
        }

        val triedLocal = localUrl.isNotEmpty()
        val triedRemote = remoteUrl.isNotEmpty()
        for ((url, kind, timeout) in attempts) {
            if (url.isEmpty()) continue
            val res = probeServer(url, timeout)
            if (res.isSuccess) {
                val (resolvedUrl, info) = res.getOrThrow()
                return Result.success(ResolvedEndpoint(resolvedUrl, kind, info))
            }
        }

        val friendlyMessage = when {
            triedLocal && triedRemote ->
                "Can't reach your Jellyfin server right now. Check your Wi-Fi or Tailscale connection and make sure Jellyfin is running, then tap Refresh."
            triedLocal ->
                "Can't reach your Home Jellyfin server. Make sure you're on your home Wi-Fi and Jellyfin is running, then tap Refresh."
            else ->
                "Can't reach your Remote Jellyfin server. Check your internet or Tailscale connection and make sure Jellyfin is running, then tap Refresh."
        }
        return Result.failure(IllegalStateException(friendlyMessage))
    }
}
