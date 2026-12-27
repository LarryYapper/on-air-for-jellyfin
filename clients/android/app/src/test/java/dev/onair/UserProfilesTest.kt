package dev.onair

import dev.onair.data.AuthResponse
import dev.onair.data.ConnectionKind
import dev.onair.data.JellyfinApiClient
import dev.onair.data.PublicUserDto
import dev.onair.data.SavedUserProfile
import dev.onair.data.ServerProfileSlot
import dev.onair.data.SessionState
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UserProfilesTest {
    private val json = Json { ignoreUnknownKeys = true; isLenient = true }

    @Test
    fun userAvatarUrl_formatsExactJellyfinPrimaryImageUrlOrNull() {
        assertEquals(
            "http://192.168.1.50:8096/Users/u-123/Images/Primary?tag=imgTag99&fillWidth=120&quality=90",
            JellyfinApiClient.userAvatarUrl("http://192.168.1.50:8096/", "u-123", "imgTag99"),
        )
        assertNull(JellyfinApiClient.userAvatarUrl("", "u-123", "imgTag99"))
        assertNull(JellyfinApiClient.userAvatarUrl("http://192.168.1.50:8096", "u-123", null))
        assertNull(JellyfinApiClient.userAvatarUrl("http://192.168.1.50:8096", "", "imgTag99"))
    }

    @Test
    fun multiUserProfiles_coexistOnSameServerAndDeduplicateOnUpdate() {
        val alice = SavedUserProfile(
            slot = ServerProfileSlot.HOME,
            serverId = "home-srv-1",
            serverName = "Living Room",
            localUrl = "http://192.168.1.50:8096",
            activeUrl = "http://192.168.1.50:8096",
            connectionKind = ConnectionKind.LOCAL,
            userId = "user-alice",
            username = "Alice",
            accessToken = "tok-alice",
            primaryImageTag = "tag-a1",
        )
        val bob = alice.copy(
            id = "",
            userId = "user-bob",
            username = "Bob",
            accessToken = "tok-bob",
            primaryImageTag = "tag-b1",
        )
        val guestRemote = SavedUserProfile(
            slot = ServerProfileSlot.REMOTE,
            serverId = "remote-srv-2",
            serverName = "Cabin Jellyfin",
            remoteUrl = "https://cabin.example.com",
            activeUrl = "https://cabin.example.com",
            connectionKind = ConnectionKind.TAILSCALE,
            userId = "user-guest",
            username = "Guest",
            accessToken = "tok-guest",
            primaryImageTag = null,
        )

        var session = SessionState()
            .upsertSavedUser(alice)
            .upsertSavedUser(bob)
            .upsertSavedUser(guestRemote)

        assertEquals(3, session.savedUsers.size)

        // Updating Alice's avatar tag deduplicates cleanly by `${serverId}:${userId}`
        session = session.upsertSavedUser(alice.copy(primaryImageTag = "tag-a2"))
        assertEquals(3, session.savedUsers.size)

        // Switch to Bob on the SAME Home server
        val bobKey = SavedUserProfile.buildKey("home-srv-1", "", "user-bob")
        session = session.switchToSavedUser(bobKey)
        assertEquals("user-bob", session.userId)
        assertEquals("Bob", session.username)
        assertEquals("tok-bob", session.accessToken)
        assertEquals("tag-b1", session.primaryImageTag)
        assertEquals(ServerProfileSlot.HOME, session.activeProfileSlot)
        assertEquals(3, session.savedUsers.size)

        // Syncing Bob's refreshed avatar tag updates active session + savedUsers
        session = session.withUpdatedPrimaryImageTag("tag-b2")
        assertEquals("tag-b2", session.primaryImageTag)
        assertEquals("tag-b2", session.savedUsers.first { it.userId == "user-bob" }.primaryImageTag)

        // Switch to Alice on the SAME Home server -> instant swap, Bob still preserved
        val aliceKey = SavedUserProfile.buildKey("home-srv-1", "", "user-alice")
        session = session.switchToSavedUser(aliceKey)
        assertEquals("user-alice", session.userId)
        assertEquals("tag-a2", session.primaryImageTag)
        assertTrue(session.savedUsers.any { it.userId == "user-bob" && it.primaryImageTag == "tag-b2" })

        // Removing active user (Alice) clears active auth while preserving Bob & Guest + server URL
        session = session.removeSavedUser(aliceKey)
        assertFalse(session.isAuthenticated)
        assertEquals("http://192.168.1.50:8096", session.localUrl)
        assertEquals(2, session.savedUsers.size)
        assertTrue(session.savedUsers.none { it.userId == "user-alice" })
    }

    @Test
    fun publicUserDtoAndAuthUser_deserializePrimaryImageTag() {
        val pub = json.decodeFromString(
            PublicUserDto.serializer(),
            """{"Id":"u-1","Name":"Filip","PrimaryImageTag":"abc123","HasPassword":true}""",
        )
        assertEquals("u-1", pub.id)
        assertEquals("Filip", pub.name)
        assertEquals("abc123", pub.primaryImageTag)
        assertTrue(pub.hasPassword)

        val auth = json.decodeFromString(
            AuthResponse.serializer(),
            """{"AccessToken":"tok","ServerId":"s-1","User":{"Id":"u-1","Name":"Filip","PrimaryImageTag":"abc123"}}""",
        )
        assertEquals("abc123", auth.user?.primaryImageTag)
    }
}
