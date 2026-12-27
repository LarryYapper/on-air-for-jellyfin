package dev.onair

import dev.onair.data.ConnectionKind
import dev.onair.data.ServerConnectionResolver
import dev.onair.data.ServerProfile
import dev.onair.data.ServerProfileSlot
import dev.onair.data.SessionState
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    fun parseStructuredUrl_blankDefaultsToHttpAndPort8096() {
        val parsed = ServerConnectionResolver.parseStructuredUrl("")
        assertEquals("http", parsed.scheme)
        assertEquals("", parsed.host)
        assertEquals("8096", parsed.port)
    }

    @Test
    fun parseStructuredUrl_extractsSchemeHostPortAndPath() {
        val lan = ServerConnectionResolver.parseStructuredUrl("http://192.168.1.50:8096/")
        assertEquals("http", lan.scheme)
        assertEquals("192.168.1.50", lan.host)
        assertEquals("8096", lan.port)

        val httpsNoPort = ServerConnectionResolver.parseStructuredUrl("https://jellyfin.example.com")
        assertEquals("https", httpsNoPort.scheme)
        assertEquals("jellyfin.example.com", httpsNoPort.host)
        assertEquals("", httpsNoPort.port)

        val httpsCustomPortAndPath = ServerConnectionResolver.parseStructuredUrl("https://jf.example.com:8920/jellyfin/")
        assertEquals("https", httpsCustomPortAndPath.scheme)
        assertEquals("jf.example.com/jellyfin", httpsCustomPortAndPath.host)
        assertEquals("8920", httpsCustomPortAndPath.port)
    }

    @Test
    fun composeStructuredUrl_handlesDefaultsCustomPortsAndPastedUrls() {
        assertEquals("http://192.168.1.50:8096", ServerConnectionResolver.composeStructuredUrl("http", "192.168.1.50", "8096"))
        assertEquals("https://jf.example.com", ServerConnectionResolver.composeStructuredUrl("https", "jf.example.com", ""))
        assertEquals("https://jf.example.com:8920/media", ServerConnectionResolver.composeStructuredUrl("https", "jf.example.com/media", "8920"))
        assertEquals("https://remote.example.com:8443", ServerConnectionResolver.composeStructuredUrl("http", "https://remote.example.com:8443", "8096"))
        assertEquals("https://jf.example.com", ServerConnectionResolver.composeStructuredUrl("http", "https://jf.example.com", "8096"))
        assertEquals("", ServerConnectionResolver.composeStructuredUrl("http", "   ", "8096"))
        assertEquals("8096", ServerConnectionResolver.defaultPortForScheme("http"))
        assertEquals("", ServerConnectionResolver.defaultPortForScheme("https"))
    }

    @Test
    fun dualServerProfileSwitching_preservesDistinctCredentialsAndUrls() {
        val home = ServerProfile(
            slot = ServerProfileSlot.HOME,
            localUrl = "http://192.168.1.50:8096",
            remoteUrl = "http://100.64.0.10:8096",
            activeUrl = "http://192.168.1.50:8096",
            connectionKind = ConnectionKind.LOCAL,
            serverId = "home-srv",
            serverName = "Living Room Jellyfin",
            userId = "u-home",
            username = "filip",
            accessToken = "tok-home",
        )
        val remote = ServerProfile(
            slot = ServerProfileSlot.REMOTE,
            localUrl = "",
            remoteUrl = "https://friends.example.com",
            activeUrl = "https://friends.example.com",
            connectionKind = ConnectionKind.TAILSCALE,
            serverId = "remote-srv",
            serverName = "Remote Media Box",
            userId = "u-remote",
            username = "guest",
            accessToken = "tok-remote",
        )

        val initial = SessionState()
            .withUpdatedProfile(ServerProfileSlot.HOME, home)
            .withUpdatedProfile(ServerProfileSlot.REMOTE, remote)

        assertEquals(ServerProfileSlot.HOME, initial.activeProfileSlot)
        assertEquals("tok-home", initial.accessToken)
        assertEquals("Living Room Jellyfin", initial.serverName)
        assertTrue(initial.isAuthenticated)

        val onRemote = initial.switchToProfile(ServerProfileSlot.REMOTE)
        assertEquals(ServerProfileSlot.REMOTE, onRemote.activeProfileSlot)
        assertEquals("tok-remote", onRemote.accessToken)
        assertEquals("https://friends.example.com", onRemote.activeUrl)
        assertEquals("guest", onRemote.username)
        assertTrue(onRemote.homeProfile.isAuthenticated)

        val backHome = onRemote.switchToProfile(ServerProfileSlot.HOME)
        assertEquals(ServerProfileSlot.HOME, backHome.activeProfileSlot)
        assertEquals("tok-home", backHome.accessToken)
        assertEquals("http://192.168.1.50:8096", backHome.localUrl)
        assertEquals("http://100.64.0.10:8096", backHome.tailscaleUrl)
        assertFalse(backHome.remoteProfile.accessToken.isBlank())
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
