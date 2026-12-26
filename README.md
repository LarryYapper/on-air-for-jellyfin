<p align="center">
  <img src="images/logo.png" alt="On Air Logo" width="128" />
</p>

# On Air — Jellyfin Watch Planner

**On Air** is a Jellyfin plugin supporting **Jellyfin 12.x (.NET 10)**, **Jellyfin 10.11.x (.NET 9)**, and **Jellyfin 10.10.x (.NET 8)** that adds an intentional **TV Shows & Movies Watch Planner** directly to the Jellyfin Home screen.

Instead of binge-watching already-completed library shows until they blur together, **On Air** lets each Jellyfin user schedule library shows on a deliberate weekly cadence (**Mon–Sun × Morning / Afternoon / Evening**) alongside currently **airing** shows and pinned **evening movies** — with clean poster cards, automatic Next Up episode resolution, and zero clutter.

---

## Features

### 1. Native Jellyfin Home Screen Row ("On Air")
- **Today | Tomorrow** quick segmented switcher — no clunky date pickers.
- Cards ordered strictly **Morning → Afternoon → Evening → Movies**, subtly highlighting the current local time window.
- Automatically resolves each TV show's **Next Up** unwatched episode (`S02E05 · 44m`, Jellyfin poster art).
- **Slot-anchored anti-binge behavior**: finishing today's planned episode dims it as completed for the rest of the day rather than immediately pushing the next episode. Multi-slot days (e.g., *Mon Morning + Mon Evening*) dim the first slot and preview `Next Up + 1` in the second slot.
- Native Jellyfin card interaction: clicking a poster opens the Episode/Movie detail page; clicking the hover **Play** button starts immediate playback.
- Collapses cleanly to an ultra-slim header strip when a day is empty (or hides completely when both days are empty, with a subtle top-bar icon always 1 click away).

### 2. Two TV Modes + Waiting for Next Season
- **Library Mode (Anti-Binge Cadence)**: Assign shows to any combination of weekdays (`Mon–Sun`) and parts of day (`Morning`, `Afternoon`, `Evening`) per weekday.
- **Airing Mode (Ongoing / Returning Shows)**:
  - **Immediate**: automatically lands on `airDate + offset` (`+0d`, `+1d`, `+2d`, `+3d`) in your preferred time slot.
  - **Constrained Weekdays**: pick preferred weekdays (or drag the tile onto a day) to queue new releases onto the first chosen weekday on or after `airDate + offset`.
  - **Hiatus Detection**: detects when no new episode drops in the current week, renders the tile muted/dashed with a next-air-date tooltip, excludes it from cell budgets, and offers a **Hide hiatus** toggle.
- **Waiting for Next Season**: 1-click moves caught-up shows off the grid and Home screen while preserving all saved weekdays & slots. Automatically checks Jellyfin episodes (plus optional server-side TMDB metadata) and bubbles shows with a newly arrived season to the top with a green **"New season available!"** indicator and 1-click **Restore to schedule**.

### 3. Visual 7×3 Weekly TV Planner Modal
- Compact **7×3 Poster Matrix** (`Mon–Sun` × `Morning | Afternoon | Evening`) tuned to fit comfortably on a `1033×635` laptop viewport.
- Per-cell runtime readout (top-right, excluding hiatus) and proportional **segmented micro-bar** (bottom edge, transitioning through normal → warning → over-budget colors).
- **Drag-and-Drop**:
  - Drag from the top Jellyfin Library Search bar directly onto any cell.
  - Drag existing tiles across days/slots to move that single slot.
  - Hover/select any tile to reveal **`×`** (removes only that single slot) and **`+` drag handle** (drag onto any cell to duplicate — no modifier key needed; `Alt`/`Ctrl`+drag also works).
- **Quiet Docked Right Inspector (276px)**: draggable poster (with `+` duplicate badge), `Library | Airing` toggle, runtime override, `+0d..+3d` + `Immediate` controls, all scheduled days shown simultaneously with the clicked day highlighted, 7-day toggle strip, and **Waiting for season** / **Remove** footer.
- **3 Clean Tabs**: `Week`, `List` (alphabetical with newly added shows pinned to top), and `Waiting (N)` (with green dot when a new season is ready).

### 4. Evening Movie Picker & Watchlist
- Instant Jellyfin Movie library search with poster, year, runtime, and watched status.
- Personal Watchlist + indefinite movie planning ahead: 1-click **Tonight** / **Tomorrow**, smart **Next [Weekday]** and **Closest free [Weekday]** scheduling, or any custom future date.
- **TV Clash Handling**: Global setting (`Pause evening Library TV on Movie Nights` vs `Coexist`) with a 1-click per-movie override, plus subtle ochre movie tiles on the 7×3 Weekly Planner for movies scheduled in the current week.

### 5. Per-User Preferences & Admin Settings
- **Per-user** (stored atomically per `UserId` at `<PluginConfigurationsPath>/OnAir/users/{userId}.json`): Slot Budgets, Local Time Windows, Localized vs. Original titles, Hide Hiatus, and Home Screen position.
- **Admin** (`Dashboard → Plugins → On Air`): optional server-side **TMDB API key** (v3 key or v4 Bearer token, cached server-side, never sent to browsers), Web Injection controls, and default slot budgets.

### 6. Standalone Client Apps (Windows, Android TV & Android Phone)
Download ready-to-run standalone apps directly from **GitHub Releases** alongside the Jellyfin server plugin (which acts as the multi-device sync brain):
- **Windows Desktop (`OnAir-Windows-x64.zip` — `clients/windows/`):** Native `.NET 8` + WebView2 app featuring the full 7×3 Drag-and-Drop Weekly Planner, Evening Movies Calendar, Local LAN → Tailscale auto-failover, Quick Connect login, a **built-in seamless video player** (`hls.js` + Direct Play/HLS + audio/subtitles + live Jellyfin resume sync), plus optional external player handoff (`mpv` with Named-Pipe IPC progress sync, `VLC`, `PotPlayer`, `MPC-HC`).
- **Android TV & Android Phone (`OnAir-Android.apk` — `clients/android/`):** Single universal Kotlin + Jetpack Compose APK (watch-only, zero scheduling clutter) with adaptive 10-foot D-pad TV UI + touch Phone UI, Quick Connect login, Local LAN → Tailscale HTTP auto-failover, **built-in AndroidX Media3 / ExoPlayer**, plus optional **Wholphin (`wholphin://play`)** handoff on Android TV and external video player handoff (`mpv-android`, `VLC`, `Nova`, `Just Player`, `MX Player`) on Android Phone.

---

## Architecture Overview

| Layer | Location | Responsibility |
|---|---|---|
| **Pure C# Scheduling Engine** | `src/Jellyfin.Plugin.OnAir/Scheduling/` | Zero Jellyfin runtime dependencies: `DayPlanResolver`, `WeekGridResolver`, `WaitingShelfResolver`, `AiringScheduleHelper`, `TimeSlot` |
| **Per-User Atomic JSON Store** | `src/Jellyfin.Plugin.OnAir/Storage/UserWatchPlanStore.cs` | Per-user `SemaphoreSlim` + write-temp/atomic-move persistence with corrupt-file backup recovery |
| **Jellyfin Services & API** | `src/Jellyfin.Plugin.OnAir/Services/` & `Api/` | `ILibraryManager`, `ITVSeriesManager`, `IUserDataManager` adapter, cached optional TMDB client, `[Authorize]` `/OnAir/...` REST endpoints |
| **Triple-Compatible Injection** | `src/Jellyfin.Plugin.OnAir/Services/WebInjectionService.cs` | Reflection hook for `File Transformation`, opt-in `index.html` patch fallback, copyable JS Injector snippet |
| **Pure TS Core + Web UI** | `web/src/core/` & `web/src/ui/` | Zero-framework TypeScript bundled via Vite into embedded `Web/client.js` & `Web/client.css` |

---

## Building & Testing from Source

### Prerequisites
- **.NET 10 SDK** (`10.0.x`) — compiles all targets (`net8.0`, `net9.0`, `net10.0`); install **.NET 8 SDK/Runtime** as well to execute `net8.0` unit tests locally
- **Node.js 20+** and `npm`

### 1. Build & Test All Jellyfin Targets (One Command on Windows/PowerShell)
```powershell
.\scripts\package.ps1 -Version 1.0.0
```
This runs TypeScript typechecking, Vitest frontend tests, Vite production bundling into `src/Jellyfin.Plugin.OnAir/Web/`, C# xUnit tests on both `net8.0` and `net10.0`, publishes Release DLLs for **Jellyfin 10.10 (`dist/jf10.10/`)**, **Jellyfin 10.11 (`dist/jf10.11/`)**, and **Jellyfin 12 (`dist/jf12/`)**, packages matching `.zip` archives with MD5 checksums, and updates `manifest.json` with all three `targetAbi` entries.

### 2. Running Steps Individually
```powershell
# Frontend typecheck, unit tests, and bundle
npm --prefix web install
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build

# Backend build and xUnit tests
dotnet restore Jellyfin.Plugin.OnAir.sln
dotnet test Jellyfin.Plugin.OnAir.sln
dotnet build src\Jellyfin.Plugin.OnAir\Jellyfin.Plugin.OnAir.csproj -c Release

# Optional: Interactive browser preview with mocked Jellyfin library (no Jellyfin server required)
npm --prefix web run preview:mock
```

---

## Installing on Jellyfin (12.x, 10.11.x, or 10.10.x)

### Option A: Plugin Repository (`manifest.json`) — Recommended for Seamless Updates
1. In Jellyfin Dashboard → **Plugins → Repositories → +**, add:
   - **Repository Name**: `On Air`
   - **Repository URL**: `https://raw.githubusercontent.com/LarryYapper/on-air-for-jellyfin/main/manifest.json`
2. Open the **Catalog** tab, install **On Air** — Jellyfin automatically selects the build matching your server's `targetAbi` (`12.0.0.0`, `10.11.0.0`, or `10.10.0.0`) — and restart Jellyfin.
3. Future updates appear automatically inside Jellyfin whenever a new `v*` release tag is published.

### Option B: Manual Installation
1. Build the plugin (`.\scripts\package.ps1`) and pick the DLL matching your server version:
   - **Jellyfin 12.x**: `dist/jf12/Jellyfin.Plugin.OnAir.dll` (or `dist/on-air_1.0.0.2_jf12.zip`)
   - **Jellyfin 10.11.x**: `dist/jf10.11/Jellyfin.Plugin.OnAir.dll` (or `dist/on-air_1.0.0.1_jf10.11.zip`)
   - **Jellyfin 10.10.x**: `dist/jf10.10/Jellyfin.Plugin.OnAir.dll` (or `dist/on-air_1.0.0.0_jf10.10.zip`)
2. Copy `Jellyfin.Plugin.OnAir.dll` into your Jellyfin server's plugins folder:
   - Linux / Docker: `/config/plugins/OnAir/Jellyfin.Plugin.OnAir.dll`
   - Windows: `%ProgramData%\Jellyfin\Server\plugins\OnAir\Jellyfin.Plugin.OnAir.dll`
3. Restart Jellyfin.

### Enabling Jellyfin Web Home Screen Injection
Stock `jellyfin-web` does not provide a native C# hook for arbitrary custom Home rows, so **On Air** supports three clean injection options (visible under **Dashboard → Plugins → On Air**):

1. **File Transformation Plugin (Recommended — Zero Disk Writes)**:
   Install the community **File Transformation** plugin (`Jellyfin.Plugin.FileTransformation`) and restart Jellyfin. On Air automatically detects and registers itself via reflection on startup — no files on disk are touched, and it survives Docker container updates.
2. **Direct `index.html` Patch Fallback**:
   If you run Jellyfin with a writable `jellyfin-web` directory and don't use File Transformation, enable **"Fallback: patch Jellyfin Web index.html on disk"** in Dashboard → Plugins → On Air. Unchecking it removes the delimited injection block cleanly.
3. **JavaScript Injector Plugin / Reverse Proxy**:
   Copy the ready-made loader snippet displayed on the **Dashboard → Plugins → On Air** config page into the **JavaScript Injector** plugin (or inject `<link rel="stylesheet" href="/OnAir/client.css">` and `<script defer src="/OnAir/client.js"></script>` via Nginx/Caddy).

---

## REST API Summary (`/OnAir/...`)

All data endpoints require Jellyfin authentication (`[Authorize]`) and resolve the user strictly from the authenticated request token:

- `GET /OnAir/Plan/Day?localDate=YYYY-MM-DD&localHour=H&tzOffsetMinutes=M` — Today & Tomorrow Home plan
- `GET /OnAir/Plan/Week?localDate=YYYY-MM-DD&tzOffsetMinutes=M` — Full 7×3 Weekly Planner, List, and Waiting shelf
- `PUT /OnAir/Shows/{seriesId}` — Add or update show schedule/mode/slots
- `PATCH /OnAir/Shows/{seriesId}/Status` — 1-click transition between `active` and `waiting`
- `DELETE /OnAir/Shows/{seriesId}` — Remove show from planner
- `GET /OnAir/Library/Shows?query=...` — Search user's Jellyfin TV library
- `GET /OnAir/Library/Movies?query=...` — Search user's Jellyfin Movie library
- `GET /OnAir/Movies` / `PUT|DELETE /OnAir/Movies/Watchlist/{movieId}` / `PUT|DELETE /OnAir/Movies/Schedule` — Evening Movie Watchlist & pinning
- `PUT /OnAir/Preferences` — Save per-user preferences
- `GET /OnAir/Status` — Plugin version, TMDB status, and injection status
- `GET /OnAir/client.js` & `GET /OnAir/client.css` — Embedded frontend assets
