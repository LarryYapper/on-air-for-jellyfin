package dev.onair

import dev.onair.data.DiscoveredServer
import dev.onair.data.ServerDiscovery
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

class ServerDiscoveryTest {
    @Test
    fun parseDiscoveryResponse_parsesStandardJellyfinUdpPayload() {
        val raw = """{"Address":"http://192.168.1.50:8096/","Id":"srv-abc","Name":"Living Room Jellyfin","EndpointAddress":null}"""
        val parsed = ServerDiscovery.parseDiscoveryResponse(raw)
        assertNotNull(parsed)
        assertEquals("srv-abc", parsed!!.id)
        assertEquals("Living Room Jellyfin", parsed.name)
        assertEquals("http://192.168.1.50:8096", parsed.address)
    }

    @Test
    fun parseDiscoveryResponse_handlesDefaultsAndRejectsMalformedPayloads() {
        val minimal = ServerDiscovery.parseDiscoveryResponse("""{"Address":"http://10.0.0.5:8096"}""")
        assertNotNull(minimal)
        assertEquals("http://10.0.0.5:8096", minimal!!.id)
        assertEquals("Jellyfin", minimal.name)

        assertNull(ServerDiscovery.parseDiscoveryResponse("""{"Name":"No Address"}"""))
        assertNull(ServerDiscovery.parseDiscoveryResponse("not-json"))
        assertNull(ServerDiscovery.parseDiscoveryResponse(""))
    }

    @Test
    fun dedupe_removesDuplicateServerIdsCaseInsensitively() {
        val servers = listOf(
            DiscoveredServer("SRV-1", "Home", "http://192.168.1.50:8096"),
            DiscoveredServer("srv-1", "Home Dup", "http://192.168.1.50:8096"),
            DiscoveredServer("srv-2", "Office", "http://192.168.1.90:8096"),
        )
        val unique = ServerDiscovery.dedupe(servers)
        assertEquals(2, unique.size)
        assertEquals("Home", unique[0].name)
        assertEquals("Office", unique[1].name)
    }
}
