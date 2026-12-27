package dev.onair

import dev.onair.data.DayPlanResponse
import dev.onair.data.MoviesPlanResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelsSerializationTest {
    private val json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    }

    @Test
    fun dayPlanResponse_deserializesReadyWaitingShowsWithBothFieldConventions() {
        val raw = """
            {
              "activeDayPart": "evening",
              "waitingNewSeasonCount": 2,
              "readyWaitingShows": [
                {
                  "seriesId": "s-1",
                  "title": "Severance",
                  "hasNewSeasonAvailable": true,
                  "newEpisodeCode": "S03E01"
                },
                {
                  "seriesId": "s-2",
                  "title": "Slow Horses",
                  "hasNewSeasonAvailable": true,
                  "newSeasonEpisodeCode": "S05E01"
                }
              ]
            }
        """.trimIndent()

        val plan = json.decodeFromString(DayPlanResponse.serializer(), raw)
        assertEquals(2, plan.readyWaitingShows.size)
        assertEquals("Severance", plan.readyWaitingShows[0].title)
        assertEquals("S03E01", plan.readyWaitingShows[0].displayEpisodeCode)
        assertEquals("S05E01", plan.readyWaitingShows[1].displayEpisodeCode)
    }

    @Test
    fun moviesPlanResponse_aggregatesTonightTomorrowUpcomingAndWatchlist() {
        val raw = """
            {
              "todayDate": "2026-12-27",
              "tomorrowDate": "2026-12-28",
              "tonight": [
                {"movieId": "m-1", "date": "2026-12-27", "title": "Arrival", "runtimeMinutes": 116}
              ],
              "tomorrow": [
                {"movieId": "m-2", "date": "2026-12-28", "title": "Dune", "runtimeMinutes": 155}
              ],
              "upcoming": [
                {"movieId": "m-3", "date": "2026-12-31", "title": "Blade Runner 2049", "runtimeMinutes": 164}
              ],
              "watchlist": [
                {"movieId": "m-4", "title": "Interstellar", "productionYear": 2014, "runtimeMinutes": 169, "inWatchlist": true}
              ]
            }
        """.trimIndent()

        val plan = json.decodeFromString(MoviesPlanResponse.serializer(), raw)
        assertEquals(3, plan.allScheduledMovies.size)
        assertEquals("Arrival", plan.allScheduledMovies[0].title)
        assertEquals("Dune", plan.allScheduledMovies[1].title)
        assertEquals("Blade Runner 2049", plan.allScheduledMovies[2].title)
        assertEquals(1, plan.watchlist.size)
        assertTrue(plan.watchlist[0].inWatchlist)
    }
}
