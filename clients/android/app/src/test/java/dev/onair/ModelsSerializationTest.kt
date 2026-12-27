package dev.onair

import dev.onair.data.DayPlanResponse
import dev.onair.data.JellyfinApiClient
import dev.onair.data.MoviesPlanResponse
import dev.onair.data.SubtitleBackgroundPreset
import dev.onair.data.SubtitleBorderStyle
import dev.onair.data.SubtitleEdgeKind
import dev.onair.data.SubtitleStylePrefs
import dev.onair.data.WeekPlanResponse
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    fun weekPlanResponse_deserializesFullGridCellsSummariesAndActiveShows() {
        val raw = """
            {
              "localDate": "2026-12-27",
              "weekStartDate": "2026-12-21",
              "weekEndDate": "2026-12-27",
              "currentIsoWeekday": 7,
              "hasWaitingNewSeason": true,
              "cells": [
                {
                  "weekday": 7,
                  "dayPart": "evening",
                  "totalRuntimeMinutes": 160,
                  "budgetMinutes": 180,
                  "hasMoviePause": true,
                  "entries": [
                    {
                      "seriesId": "ser-1",
                      "title": "SNL UK",
                      "mode": "airing",
                      "weekday": 7,
                      "dayPart": "evening",
                      "effectiveRuntimeMinutes": 60,
                      "isHiatus": true,
                      "nextAirDate": "2027-01-10",
                      "episodeCode": "S01E05"
                    }
                  ],
                  "scheduledMovies": [
                    {
                      "movieId": "mv-1",
                      "date": "2026-12-27",
                      "title": "Arrival",
                      "productionYear": 2016,
                      "runtimeMinutes": 116,
                      "isPlayed": false,
                      "effectivePauseEveningTv": true
                    }
                  ]
                }
              ],
              "daySummaries": [
                {
                  "weekday": 7,
                  "totalRuntimeMinutes": 160,
                  "dailyBudgetMinutes": 180,
                  "isOverBudget": false
                }
              ],
              "activeShows": [
                {
                  "seriesId": "ser-1",
                  "title": "SNL UK",
                  "mode": "airing",
                  "status": "active",
                  "weekdays": [],
                  "preferredTimeOfDay": "evening",
                  "effectiveRuntimeMinutes": 60,
                  "isHiatus": true
                }
              ],
              "waitingShows": [
                {
                  "seriesId": "ser-2",
                  "title": "Severance",
                  "hasNewSeasonAvailable": true,
                  "newEpisodeCode": "S03E01"
                }
              ]
            }
        """.trimIndent()

        val week = json.decodeFromString(WeekPlanResponse.serializer(), raw)
        assertEquals(7, week.currentIsoWeekday)
        assertEquals(1, week.cells.size)
        assertEquals(1, week.cells[0].entries.size)
        assertEquals("SNL UK", week.cells[0].entries[0].title)
        assertTrue(week.cells[0].entries[0].isHiatus)
        assertEquals(1, week.cells[0].scheduledMovies.size)
        assertEquals("Arrival", week.cells[0].scheduledMovies[0].title)
        assertEquals(1, week.daySummaries.size)
        assertEquals(160, week.summaryForWeekday(7)?.totalRuntimeMinutes)
        assertEquals(1, week.shows.size)
        assertEquals("SNL UK", week.shows[0].displayTitle)
        assertEquals(1, week.waitingShows.size)
    }

    @Test
    fun subtitleBorderStyle_resolvesEffectiveEdgeAndBackwardCompatibility() {
        // Legacy JSON without "border" field defaults safely to NONE
        val legacy = json.decodeFromString(
            SubtitleStylePrefs.serializer(),
            """{"size":"LARGE","color":"YELLOW","background":"DROP_SHADOW"}""",
        )
        assertEquals(SubtitleBorderStyle.NONE, legacy.border)
        assertEquals(SubtitleEdgeKind.SHADOW, legacy.effectiveEdgeKind())

        val boxedNoBorder = SubtitleStylePrefs(
            background = SubtitleBackgroundPreset.SOLID_BOX,
            border = SubtitleBorderStyle.NONE,
        )
        assertEquals(SubtitleEdgeKind.NONE, boxedNoBorder.effectiveEdgeKind())

        val mediumOutline = SubtitleStylePrefs(
            background = SubtitleBackgroundPreset.TRANSLUCENT_BOX,
            border = SubtitleBorderStyle.MEDIUM,
        )
        assertEquals(SubtitleEdgeKind.OUTLINE, mediumOutline.effectiveEdgeKind())
        assertFalse(mediumOutline.border.bold)

        val thickOutline = SubtitleStylePrefs(border = SubtitleBorderStyle.THICK)
        assertEquals(SubtitleEdgeKind.OUTLINE, thickOutline.effectiveEdgeKind())
        assertTrue(thickOutline.border.bold)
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

        assertTrue(JellyfinApiClient.shouldExcludePlanned("", unwatchedOnly = true))
        assertFalse(JellyfinApiClient.shouldExcludePlanned("Arrival", unwatchedOnly = true))
        assertFalse(JellyfinApiClient.shouldExcludePlanned("", unwatchedOnly = false))
    }
}
