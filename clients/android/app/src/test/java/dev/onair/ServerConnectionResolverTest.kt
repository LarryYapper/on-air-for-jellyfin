package dev.onair

import dev.onair.data.ConnectionKind
import dev.onair.data.ServerConnectionResolver
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ServerConnectionResolverTest {
    @Test
    fun normalizeUrl_addsHttpSchemeAndStripsTrailingSlashes() {
        assertEquals("http://192.168.1.50:8096", ServerConnectionResolver.normalizeUrl("192.168.1.50:8096/"))
        assertEquals("https://jf.example.com", ServerConnectionResolver.normalizeUrl("https://jf.example.com///"))
        assertEquals("", ServerConnectionResolver.normalizeUrl("   "))
    }

    @Test
    fun resolveBestEndpoint_fallsBackToTailscaleWhenLocalUnreachable() = runTest {
        val tailscaleServer = MockWebServer()
        tailscaleServer.enqueue(
            MockResponse()
                .setResponseCode(200)
                .setBody("""{"Id":"srv-42","ServerName":"Living Room Jellyfin","Version":"12.0.0"}""")
        )
        tailscaleServer.start()
        try {
            val result = ServerConnectionResolver.resolveBestEndpoint(
                localUrlRaw = "http://127.0.0.1:1",
                tailscaleUrlRaw = tailscaleServer.url("/").toString(),
                localTimeoutMs = 300L,
                tailscaleTimeoutMs = 2000L,
            )
            assertTrue(result.isSuccess)
            val ep = result.getOrThrow()
            assertEquals(ConnectionKind.TAILSCALE, ep.kind)
            assertEquals("Living Room Jellyfin", ep.info.serverName)
            assertEquals("srv-42", ep.info.id)
        } finally {
            tailscaleServer.shutdown()
        }
    }
}
