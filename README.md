<p align="center">
  <img src="images/logo.png" alt="On Air Logo" width="120" />
</p>

<h1 align="center">On Air for Jellyfin</h1>

<p align="center">
  <strong>An intentional TV &amp; Movie watch-cadence planner for your own Jellyfin server.</strong><br/>
  Jellyfin Plugin (10.10 / 10.11 / 12) &nbsp;·&nbsp; Windows Desktop App &nbsp;·&nbsp; Android Phone &amp; Android TV App
</p>

<p align="center">
  <a href="https://github.com/LarryYapper/on-air-for-jellyfin/releases/latest">Latest Release</a> &nbsp;·&nbsp;
  <a href="#installation--setup">Installation &amp; Setup</a> &nbsp;·&nbsp;
  <a href="#players--playback">Players &amp; Playback</a> &nbsp;·&nbsp;
  <a href="#privacy-data--tmdb">Privacy &amp; Data</a> &nbsp;·&nbsp;
  <a href="#architecture--engineering">Architecture &amp; Tests</a>
</p>

---

## What On Air Is (and Is Not)

Most Jellyfin libraries are full of completed TV shows. Binge-watching them makes good shows blur together, while ongoing airing shows and planned movie nights get lost in generic "Continue Watching" rows.

**On Air** adds a calm, deliberate weekly broadcast schedule on top of Jellyfin: assign library shows to specific weekdays and parts of the day (**Morning / Afternoon / Evening**), track currently airing shows with automatic hiatus detection and release-day offsets, park caught-up shows in a **Waiting for Next Season** shelf, and plan movies ahead without clutter.

**What On Air is *not*:**
- **Not a replacement for Jellyfin.** Your Jellyfin server remains the single source of truth for media, libraries, users, watch history, resume state, and metadata. On Air is a focused companion layer that sits alongside Jellyfin Web and your existing Jellyfin clients.
- **Not a cloud service.** There is no backend hosted by us, no account system, no telemetry, no analytics, and no third-party database. Everything runs on your own server and your own devices.

---

## Installation & Setup

### Step 1 — Install the Jellyfin Server Plugin (Required)

The server plugin stores each user's schedule inside your Jellyfin server and powers both Jellyfin Web and the standalone Windows / Android apps.

**Option A — Plugin Repository (Recommended, automatic updates)**
1. Open Jellyfin **Dashboard → Plugins → Repositories → `+`**.
2. Add:
   - **Repository Name:** `On Air`
   - **Repository URL:**
     ```text
     https://raw.githubusercontent.com/LarryYapper/on-air-for-jellyfin/main/manifest.json
     ```
3. Go to **Catalog → On Air**, click **Install**, and **restart Jellyfin**.
   - Jellyfin automatically picks the build matching your server ABI: **12.x** (`.2`, .NET 10), **10.11.x** (`.1`, .NET 9), or **10.10.x** (`.0`, .NET 8).

**Option B — Manual ZIP Install**
1. Download the matching ZIP from [GitHub Releases](https://github.com/LarryYapper/on-air-for-jellyfin/releases/latest):
   - `on-air_*_jf12.zip` for Jellyfin 12.x
   - `on-air_*_jf10.11.zip` for Jellyfin 10.11.x
   - `on-air_*_jf10.10.zip` for Jellyfin 10.10.x
2. Extract `Jellyfin.Plugin.OnAir.dll` into your Jellyfin plugins folder (`/config/plugins/OnAir/` on Docker/Linux or `%ProgramData%\Jellyfin\Server\plugins\OnAir\` on Windows) and restart Jellyfin.

### Step 2 — Enable Jellyfin Web Home Row (Optional, for Browser Users)

Stock `jellyfin-web` does not expose a native C# hook for custom Home rows, so On Air supports three non-destructive options (check status under **Dashboard → Plugins → On Air**):

1. **File Transformation plugin (Recommended):** Install the community `File Transformation` plugin and restart Jellyfin. On Air registers itself via reflection automatically — zero files modified on disk, survives container upgrades.
2. **Opt-in `index.html` patch:** Toggle on in **Dashboard → Plugins → On Air** if your `jellyfin-web` directory is writable. Unchecking removes the delimited block cleanly.
3. **JavaScript Injector / Reverse Proxy:** Copy the snippet from the plugin settings page into the JavaScript Injector plugin or your reverse proxy.

### Step 3 — First-Run Setup Wizard & Optional TMDB Key

1. Open Jellyfin Home (or the Windows app). The **On Air Setup Wizard** automatically detects your active **Continue Watching** and **Next Up** shows so you can assign weekdays, mark airing shows, or skip them in one pass.
2. *(Optional)* Add your own free **TMDB API key** (v3 key or v4 Bearer token) in **Dashboard → Plugins → On Air** or during the Setup Wizard.
   - Without TMDB: On Air works 100% locally using your Jellyfin metadata and episodes.
   - With TMDB: On Air can also show upcoming air dates for hiatus shows and alert you when a show on your **Waiting** shelf has a new season airing before episodes exist in Jellyfin.

### Step 4 — Standalone Companion Apps (Optional)

Download from [GitHub Releases](https://github.com/LarryYapper/on-air-for-jellyfin/releases/latest):

| Platform | Download | What it does |
|---|---|---|
| **Windows (x64)** | `OnAir-Setup-x64.exe` *(installer)* or `OnAir-Windows-x64.zip` *(portable)* | Full 7×3 Drag-and-Drop Weekly Planner, Movies planner, multi-user profile switcher, Home LAN → Remote/Tailscale auto-failover, PiP mode, built-in & external playback |
| **Android Phone & Android TV** | `OnAir-Android.apk` *(universal APK)* | Adaptive touch Phone UI + 10-foot D-pad Android TV UI, Android TV / Projectivy Home Channel row, Quick Connect & LAN auto-discovery, Home LAN + Remote failover, embedded `libmpv` + ExoPlayer + external client handoff |

#### Installing `OnAir-Android.apk` on Android TV (via Send Files to TV)

1. Download **`OnAir-Android.apk`** from [GitHub Releases](https://github.com/LarryYapper/on-air-for-jellyfin/releases/latest) onto your Windows PC (or Android phone).
2. Install **Send Files to TV** on both your **Android TV** (from Google Play Store) and your **Windows PC** (or Android phone), making sure both devices are on the same local Wi-Fi/LAN.
3. On your Android TV, open **Send Files to TV** and select **Receive**.
4. On your Windows PC, open **Send Files to TV**, click **Send**, pick `OnAir-Android.apk`, and select your TV.
5. Once transferred, open the APK from **Send Files to TV** (or a TV file manager like **Cx File Explorer** / **X-plore**) and allow **"Install unknown apps"** when prompted.
6. After initial installation, future updates can be downloaded and installed directly from **Settings → App Updates** inside On Air.

---

## Players & Playback

On Air never locks you into a single player. Both standalone apps auto-detect installed players on your device and let you switch at any time in **Settings → Playback**:

### Windows Desktop
- **Built-in Seamless Player (Default):** Embedded WebView2 player with `hls.js` + Direct Play/HLS, audio & subtitle track pickers, live subtitle styling (size, color, background, outline/border), Picture-in-Picture (fixed-aspect always-on-top window), and automatic Jellyfin resume sync.
- **External Players / Clients:**
  - **mpv** *(Direct Play + live Named-Pipe IPC progress & resume sync back to Jellyfin)*
  - **Jellyfin Media Player / Jellyfin Desktop**
  - **VLC Media Player**
  - **PotPlayer**
  - **MPC-HC**

### Android Phone & Android TV
- **Built-in MPV Player (`libmpv` — Recommended for Direct Play):** Embedded native `dev.jdtech.mpv:libmpv` engine rendered inside On Air with hardware decoding (`mediacodec-copy`), Direct Play of MKV / 10-bit HEVC / HDR / DTS / ASS / PGS without Jellyfin transcoding, Compose cinema HUD, audio/subtitle pickers, subtitle styling, and 10-second Jellyfin progress/stop sync.
- **Built-in ExoPlayer (AndroidX Media3):** Lightweight Media3/HLS player with 8-bit H.264 codec profile constraints and an automatic 0×0 video watchdog fallback.
- **External Clients & Video Players:**
  - **Android TV:** **Wholphin** (`wholphin://play`), **Moonfin**, **Official Jellyfin for Android TV**, **VLC**, **mpv-android**, **Nova Video Player**.
  - **Android Phone:** **Findroid**, **Streamyfin**, **Official Jellyfin**, **VLC**, **mpv-android**, **Nova**, **Just Player**, **MX Player**.

---

## Privacy, Data & TMDB

- **Zero hosted infrastructure:** On Air has no servers of its own. All requests go directly from your devices to your Jellyfin server.
- **Plain, inspectable local storage:** Each user's watch plan is saved on your Jellyfin server as a single atomic JSON file at `<PluginConfigurationsPath>/OnAir/users/{userId}.json` (protected by per-user `SemaphoreSlim` locks and temp-file atomic replace with automatic corrupt-file backup).
- **Local credentials only:** Desktop credentials are encrypted with Windows DPAPI; Android credentials use `EncryptedSharedPreferences`.
- **TMDB is strictly opt-in and server-side:** If you configure your own TMDB API key in Jellyfin Admin settings, it is stored only in Jellyfin's plugin config, cached server-side, and never exposed to browsers or client apps.
- **Update checks:** Standalone apps optionally check the public GitHub Releases API for newer versions; downloads come directly from this repository's GitHub Releases.

---

## Architecture & Engineering

This repository is structured as a disciplined, testable multi-target codebase rather than a throwaway prototype:

| Component | Stack | Design Notes |
|---|---|---|
| **Server Scheduling Core** (`src/Jellyfin.Plugin.OnAir/Scheduling/`) | C# / .NET 8, .NET 9 & .NET 10 | Pure, deterministic resolvers (`DayPlanResolver`, `WeekGridResolver`, `AiringScheduleHelper`, `MovieScheduleHelper`, `WaitingShelfResolver`, `AutoWaitingEvaluator`) with **zero Jellyfin runtime dependencies**, unit-tested directly. |
| **Server Plugin & REST API** (`src/Jellyfin.Plugin.OnAir/`) | ASP.NET Core `[Authorize]` API + Atomic JSON Store | Per-user isolated state, reflection-based File Transformation hook, bounded server-side TMDB cache, multi-targeted for Jellyfin 10.10, 10.11, and 12 from one codebase. |
| **Web UI & Standalone Bundle** (`web/src/`) | Strict TypeScript + Vite (zero React/Angular/Vue runtime bloat) | Pure scheduling/optimistic modules in `web/src/core/` separated from DOM views in `web/src/ui/`. Compiles to embedded `Web/client.js` + `Web/client.css` for Jellyfin Web and a standalone bundle for Windows. |
| **Windows Desktop Host** (`clients/windows/OnAir.Desktop/`) | C# / .NET 8 WinForms + WebView2 + Inno Setup | Native Win32 PiP aspect-lock, single-instance activation, DPAPI secret storage, registry/PATH player discovery, and mpv Named-Pipe IPC progress sync. |
| **Android Phone & TV App** (`clients/android/`) | Kotlin + Jetpack Compose + Media3 + `libmpv` | Single universal APK with adaptive TV/Phone layouts, Android TV Home Channel provider (works with Projectivy Launcher), UDP LAN server discovery, and persistent signed releases. |

### Automated Verification & CI

Every push and release tag runs three parallel GitHub Actions jobs (`.github/workflows/ci.yml` and `.github/workflows/release.yml`):

- **Server Plugin:** `56` xUnit tests executed against **both `.NET 8` and `.NET 10`** (scheduling, airing offsets, hiatus detection, auto-waiting, movie deduplication, and multi-day progression).
- **Windows Desktop Host:** `85` xUnit tests covering external player detection, mpv IPC sync, DPAPI storage, installer version parity, and update logic.
- **Web Frontend:** Strict `tsc --noEmit` + `79` Vitest unit & DOM tests covering the 7×3 matrix, drag-and-drop, optimistic state, movie calendar, and standalone client logic.
- **Android Client:** Gradle unit tests + universal signed APK assembly.

---

## Building from Source

### Prerequisites
- **.NET 10 SDK** (plus **.NET 8 Runtime** to run `net8.0` tests locally)
- **Node.js 20+** and `npm`
- *(Optional, for Android)* JDK 17 + Android SDK (API 35)

### Run Tests & Build Locally
```powershell
# 1. Web typecheck, unit tests, Jellyfin plugin bundle, and standalone bundle
npm --prefix web install
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build
npm --prefix web run build:standalone

# 2. Jellyfin server plugin tests (.NET 8 & .NET 10)
dotnet test tests/Jellyfin.Plugin.OnAir.Tests/Jellyfin.Plugin.OnAir.Tests.csproj

# 3. Windows desktop host tests
dotnet test clients/windows/OnAir.Desktop.Tests/OnAir.Desktop.Tests.csproj

# 4. Optional: interactive browser preview with mocked Jellyfin library (no server needed)
npm --prefix web run preview:mock
```

### Package All Jellyfin Plugin Targets
```powershell
.\scripts\package.ps1 -Version 2.6.2
```

---

## REST API Overview (`/OnAir/...`)

All data endpoints require a valid Jellyfin user token (`[Authorize]`):

- `GET /OnAir/Plan/Day` — Today & Tomorrow lineup (ordered Morning → Afternoon → Evening, with configured Movie slot)
- `GET /OnAir/Plan/Week` — 7×3 Weekly Planner grid, List, Browse, and Waiting shelf
- `PUT /OnAir/Shows/{seriesId}` / `PATCH /OnAir/Shows/{seriesId}/Status` / `DELETE /OnAir/Shows/{seriesId}` — Manage tracked shows & Waiting shelf
- `GET /OnAir/Library/Shows` & `GET /OnAir/Library/Movies` & `GET /OnAir/Library/Views` — Library search, browse, and permanent library exclusions
- `GET /OnAir/Movies` / `PUT|DELETE /OnAir/Movies/Watchlist/{movieId}` / `PUT|DELETE /OnAir/Movies/Schedule` — Watchlist & single-entry movie scheduling
- `PUT /OnAir/Preferences` — Per-user budgets, time windows, movie time slot, and display settings
- `GET /OnAir/Status` — Plugin version, TMDB status, and injection status
