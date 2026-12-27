package dev.onair.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.InetAddress
import java.net.SocketTimeoutException

data class DiscoveredServer(
    val id: String,
    val name: String,
    val address: String,
)

@Serializable
private data class DiscoveryResponseDto(
    @SerialName("Address") val address: String? = null,
    @SerialName("Id") val id: String? = null,
    @SerialName("Name") val name: String? = null,
)

/**
 * Jellyfin official LAN auto-discovery: UDP broadcast "who is JellyfinServer?" to port 7359.
 * Each server replies with JSON `{ "Address": "http://192.168.1.50:8096", "Id": "...", "Name": "..." }`.
 */
object ServerDiscovery {
    const val DISCOVERY_PORT = 7359
    const val DISCOVERY_MESSAGE = "who is JellyfinServer?"

    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    /** Pure parser (unit-tested): returns null for malformed / address-less datagrams. */
    fun parseDiscoveryResponse(raw: String): DiscoveredServer? {
        val dto = runCatching { json.decodeFromString(DiscoveryResponseDto.serializer(), raw.trim()) }.getOrNull()
            ?: return null
        val address = dto.address?.trim()?.trimEnd('/').orEmpty()
        if (address.isEmpty()) return null
        return DiscoveredServer(
            id = dto.id.orEmpty().ifBlank { address },
            name = dto.name.orEmpty().ifBlank { "Jellyfin" },
            address = address,
        )
    }

    /** Deduplicates by server Id (falling back to Address), keeping the first reply seen. */
    fun dedupe(servers: List<DiscoveredServer>): List<DiscoveredServer> {
        val seen = HashSet<String>()
        return servers.filter { seen.add(it.id.ifBlank { it.address }.lowercase()) }
    }

    suspend fun discoverLocalServers(timeoutMs: Long = 1600L): List<DiscoveredServer> =
        withContext(Dispatchers.IO) {
            val found = ArrayList<DiscoveredServer>()
            var socket: DatagramSocket? = null
            try {
                socket = DatagramSocket().apply {
                    broadcast = true
                    soTimeout = 400
                }
                val payload = DISCOVERY_MESSAGE.toByteArray(Charsets.UTF_8)
                socket.send(
                    DatagramPacket(
                        payload,
                        payload.size,
                        InetAddress.getByName("255.255.255.255"),
                        DISCOVERY_PORT,
                    )
                )

                val deadline = System.currentTimeMillis() + timeoutMs
                val buffer = ByteArray(2048)
                while (System.currentTimeMillis() < deadline) {
                    val packet = DatagramPacket(buffer, buffer.size)
                    try {
                        socket.receive(packet)
                    } catch (_: SocketTimeoutException) {
                        continue
                    }
                    val text = String(packet.data, 0, packet.length, Charsets.UTF_8)
                    parseDiscoveryResponse(text)?.let { found.add(it) }
                }
            } catch (_: SecurityException) {
                // Missing permission / restricted network - treat as "nothing discovered".
            } catch (_: java.io.IOException) {
                // No broadcast route (e.g. mobile data / VPN-only) - ignore.
            } finally {
                runCatching { socket?.close() }
            }
            dedupe(found)
        }
}
