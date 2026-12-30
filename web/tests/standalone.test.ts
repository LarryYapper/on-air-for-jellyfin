import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DayPlanResponse } from '../src/core/types';
import {
  buildJellyfinAuthHeader,
  buildUserAvatarUrl,
  CLIENT_VERSION,
  composeServerUrl,
  DEFAULT_HTTP_PORT,
  fetchPublicUsers,
  fetchUserProfileInfo,
  normalizeServerUrl,
  parseServerUrlParts,
  resolveBestServerUrl,
} from '../src/standalone/connection';
import { renderLoginView } from '../src/standalone/loginView';
import {
  applyOptimisticWatchedToggle,
  buildDesktopDeviceProfile,
  clearPrefetchedPlaybackPlans,
  formatTimeClock,
  prefetchPlaybackPlan,
  requestPlaybackPlan,
} from '../src/standalone/playback';
import {
  formatActivePlayerSummary,
  mergeCatalogWithDetected,
  pickBestInstalledExternalPlayer,
} from '../src/standalone/playerCatalog';
import { computeVideoAspectRatio } from '../src/standalone/playerModal';
import { decideInitialPlayerSetup } from '../src/standalone/setupWizard';
import {
  createServerProfileId,
  defaultSubtitleStyle,
  findServerProfile,
  getUserInitials,
  markPlayerSetupCompleted,
  normalizePersistedState,
  removeServerProfile,
  upsertServerProfile,
} from '../src/standalone/storage';
import { buildSubtitleCueCss } from '../src/standalone/subtitleStyle';
import type {
  DetectedExternalPlayer,
  SavedServerProfile,
  StandaloneSession,
} from '../src/standalone/types';
import {
  compareSemver,
  isNewerVersion,
  parseSemver,
  selectWindowsUpdateAsset,
} from '../src/standalone/updater';
import { createServerUrlPicker } from '../src/standalone/urlPicker';

afterEach(() => {
  clearPrefetchedPlaybackPlans();
  vi.restoreAllMocks();
});

describe('standalone connection, structured URL picker & failover', () => {
  it('normalizes bare host/port and strips trailing slashes', () => {
    expect(normalizeServerUrl('192.168.1.50:8096/')).toBe('http://192.168.1.50:8096');
    expect(normalizeServerUrl('https://jellyfin.example.com///')).toBe('https://jellyfin.example.com');
    expect(normalizeServerUrl('   ')).toBe('');
  });

  it('composes URLs with http:// + :8096 default and blank/optional port for https://', () => {
    expect(DEFAULT_HTTP_PORT).toBe('8096');
    expect(composeServerUrl('http', '192.168.1.50')).toBe('http://192.168.1.50:8096');
    expect(composeServerUrl('http', '192.168.1.50', '8096')).toBe('http://192.168.1.50:8096');
    expect(composeServerUrl('http', '192.168.1.50', '')).toBe('http://192.168.1.50');
    expect(composeServerUrl('https', 'jellyfin.example.com')).toBe('https://jellyfin.example.com');
    expect(composeServerUrl('https', 'jellyfin.example.com', '')).toBe('https://jellyfin.example.com');
    expect(composeServerUrl('https', 'jellyfin.example.com', '8920')).toBe('https://jellyfin.example.com:8920');
    expect(composeServerUrl('http', '192.168.1.50/jellyfin', '8096')).toBe('http://192.168.1.50:8096/jellyfin');
    expect(composeServerUrl('http', 'https://tv.home.arpa:8443/', '')).toBe('https://tv.home.arpa:8443');
    expect(composeServerUrl('http', '   ', '8096')).toBe('');
  });

  it('parses server URLs into structured picker parts with http:// + 8096 default on empty', () => {
    expect(parseServerUrlParts('')).toEqual({ protocol: 'http', host: '', port: '8096' });
    expect(parseServerUrlParts('http://192.168.1.50:8096')).toEqual({
      protocol: 'http',
      host: '192.168.1.50',
      port: '8096',
    });
    expect(parseServerUrlParts('https://media.example.com')).toEqual({
      protocol: 'https',
      host: 'media.example.com',
      port: '',
    });
    expect(parseServerUrlParts('https://media.example.com:8920/jf/')).toEqual({
      protocol: 'https',
      host: 'media.example.com/jf',
      port: '8920',
    });
    expect(parseServerUrlParts('192.168.1.99')).toEqual({
      protocol: 'http',
      host: '192.168.1.99',
      port: '8096',
    });
  });

  it('builds Jellyfin MediaBrowser authorization header with v2.6 version & optional token', () => {
    expect(CLIENT_VERSION).toBe('2.10.0');
    const anon = buildJellyfinAuthHeader('dev-1');
    expect(anon).toContain('Client="On Air Desktop"');
    expect(anon).toContain('DeviceId="dev-1"');
    expect(anon).toContain(`Version="${CLIENT_VERSION}"`);
    expect(anon).not.toContain('Token=');

    const authed = buildJellyfinAuthHeader('dev-1', 'tok-xyz');
    expect(authed).toContain('Token="tok-xyz"');
  });

  it('prefers local LAN URL when reachable and falls back to Remote when LAN fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('http://192.168.1.50:8096')) {
        throw new Error('ECONNREFUSED');
      }
      return new Response(
        JSON.stringify({ Id: 'srv-1', ServerName: 'Home Jellyfin', Version: '12.0.0' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const resolved = await resolveBestServerUrl(
      '192.168.1.50:8096',
      'http://100.84.12.9:8096',
      200,
      500,
    );
    expect(resolved.kind).toBe('tailscale');
    expect(resolved.activeUrl).toBe('http://100.84.12.9:8096');
    expect(resolved.info.serverName).toBe('Home Jellyfin');
  });
});

describe('multi-user profiles, Jellyfin avatars & setup wizard persistence', () => {
  const homeSession: StandaloneSession = {
    localUrl: 'http://192.168.1.50:8096',
    tailscaleUrl: 'http://100.84.12.9:8096',
    activeUrl: 'http://192.168.1.50:8096',
    connectionKind: 'local',
    serverId: 'srv-home',
    serverName: 'Living Room NAS',
    userId: 'user-filip',
    username: 'Filip',
    accessToken: 'tok-filip',
    deviceId: 'dev-1',
    primaryImageTag: 'img-filip-1',
  };

  const secondUserSameServer: StandaloneSession = {
    ...homeSession,
    userId: 'user-alex',
    username: 'Alex',
    accessToken: 'tok-alex',
    primaryImageTag: 'img-alex-1',
  };

  const remoteSession: StandaloneSession = {
    localUrl: '',
    tailscaleUrl: 'https://remote.example.com',
    activeUrl: 'https://remote.example.com',
    connectionKind: 'tailscale',
    serverId: 'srv-remote',
    serverName: 'Friend Remote Jellyfin',
    userId: 'user-remote',
    username: 'FilipRemote',
    accessToken: 'tok-remote',
    deviceId: 'dev-1',
  };

  it('builds Jellyfin user avatar URLs and user initials cleanly', () => {
    expect(buildUserAvatarUrl('http://192.168.1.50:8096/', 'u-1', 'tag-abc')).toBe(
      'http://192.168.1.50:8096/Users/u-1/Images/Primary?tag=tag-abc&fillWidth=120&quality=90',
    );
    expect(buildUserAvatarUrl('http://192.168.1.50:8096', 'u-1', null)).toBeNull();
    expect(buildUserAvatarUrl('', 'u-1', 'tag-abc')).toBeNull();

    expect(getUserInitials('Filip')).toBe('FI');
    expect(getUserInitials('Alex Rivera')).toBe('AR');
    expect(getUserInitials('   ')).toBe('?');
  });

  it('fetches public users and current user profile image tag from Jellyfin API', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/Users/Public')) {
        return new Response(
          JSON.stringify([
            { Id: 'u-1', Name: 'Filip', PrimaryImageTag: 'tag-1', HasPassword: true },
            { Id: 'u-2', Name: 'Guest', PrimaryImageTag: null, HasPassword: false },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({ Name: 'Filip', PrimaryImageTag: 'tag-fresh' }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const publicUsers = await fetchPublicUsers('http://192.168.1.50:8096');
    expect(publicUsers).toEqual([
      { id: 'u-1', name: 'Filip', primaryImageTag: 'tag-1', hasPassword: true },
      { id: 'u-2', name: 'Guest', primaryImageTag: null, hasPassword: false },
    ]);

    const me = await fetchUserProfileInfo('http://192.168.1.50:8096', 'u-1', 'tok-1', 'dev-1');
    expect(me).toEqual({ name: 'Filip', primaryImageTag: 'tag-fresh' });
  });

  it('migrates legacy single-session state with subtitle border defaults & playerSetupCompleted=false', () => {
    const state = normalizePersistedState({
      session: homeSession,
      deviceId: 'dev-1',
    });

    expect(state.servers).toHaveLength(1);
    expect(state.servers[0].id).toBe('srv-home:user-filip');
    expect(state.servers[0].role).toBe('home');
    expect(state.servers[0].primaryImageTag).toBe('img-filip-1');
    expect(state.activeServerId).toBe(state.servers[0].id);
    expect(state.subtitleStyle).toEqual(defaultSubtitleStyle());
    expect(state.playerSetupCompleted).toBe(false);
  });

  it('stores multiple Jellyfin users on the SAME server independently alongside Remote servers', () => {
    const filipProfile: SavedServerProfile = {
      id: createServerProfileId(homeSession, 'home'),
      label: 'Home Server',
      role: 'home',
      primaryImageTag: homeSession.primaryImageTag,
      session: homeSession,
    };
    const alexProfile: SavedServerProfile = {
      id: createServerProfileId(secondUserSameServer, 'home'),
      label: 'Home Server',
      role: 'home',
      primaryImageTag: secondUserSameServer.primaryImageTag,
      session: secondUserSameServer,
    };
    const remoteProfile: SavedServerProfile = {
      id: createServerProfileId(remoteSession, 'remote'),
      label: 'Remote Server',
      role: 'remote',
      session: remoteSession,
    };

    expect(filipProfile.id).toBe('srv-home:user-filip');
    expect(alexProfile.id).toBe('srv-home:user-alex');

    let profiles = upsertServerProfile([], filipProfile);
    profiles = upsertServerProfile(profiles, alexProfile);
    profiles = upsertServerProfile(profiles, remoteProfile);
    expect(profiles).toHaveLength(3);
    expect(findServerProfile(profiles, alexProfile.id)?.primaryImageTag).toBe('img-alex-1');

    // Re-upserting Filip updates avatar & token in place without duplicating
    profiles = upsertServerProfile(profiles, {
      ...filipProfile,
      primaryImageTag: 'img-filip-v2',
      session: { ...homeSession, accessToken: 'tok-filip-v2', primaryImageTag: 'img-filip-v2' },
    });
    expect(profiles).toHaveLength(3);
    expect(findServerProfile(profiles, filipProfile.id)?.primaryImageTag).toBe('img-filip-v2');

    profiles = removeServerProfile(profiles, filipProfile.id);
    expect(profiles).toHaveLength(2);
    expect(findServerProfile(profiles, alexProfile.id)?.session.username).toBe('Alex');
  });

  it('persists setup wizard completion and chosen external player preferences', () => {
    const initial = normalizePersistedState({ session: homeSession, deviceId: 'dev-1' });
    const completed = markPlayerSetupCompleted(initial, {
      mode: 'external',
      externalPreset: 'mpv',
      externalExecutablePath: 'C:\\Program Files\\mpv\\mpv.exe',
    });

    expect(completed.playerSetupCompleted).toBe(true);
    const reloaded = normalizePersistedState(JSON.parse(JSON.stringify(completed)));
    expect(reloaded.playerSetupCompleted).toBe(true);
    expect(reloaded.playerPrefs.externalExecutablePath).toBe('C:\\Program Files\\mpv\\mpv.exe');
    expect(formatActivePlayerSummary(reloaded.playerPrefs)).toBe('mpv (External)');
  });
});

describe('PiP aspect ratio & 0ms optimistic watched toggle', () => {
  it('calculates clamped Picture-in-Picture aspect ratios with 16:9 fallback', () => {
    expect(computeVideoAspectRatio(1920, 1080)).toBeCloseTo(16 / 9, 4);
    expect(computeVideoAspectRatio(2560, 1072)).toBeCloseTo(2.388, 2);
    expect(computeVideoAspectRatio(1440, 1080)).toBeCloseTo(4 / 3, 4);
    expect(computeVideoAspectRatio(100, 1000)).toBe(0.5);
    expect(computeVideoAspectRatio(4000, 500)).toBe(3.0);
    expect(computeVideoAspectRatio(0, 0)).toBeCloseTo(16 / 9, 4);
    expect(computeVideoAspectRatio(Number.NaN, 1080)).toBeCloseTo(16 / 9, 4);
  });

  it('toggles watched status optimistically in 0ms and clears progress ticks when marked watched', () => {
    const plan = {
      activeDayPart: 'evening',
      waitingNewSeasonCount: 0,
      hasAnyTrackedContent: true,
      preferences: {} as DayPlanResponse['preferences'],
      today: {
        date: '2026-12-27',
        isoWeekday: 7,
        items: [
          {
            kind: 'episode',
            dayPart: 'evening',
            itemId: 'ep-1',
            title: 'Severance',
            isCompleted: false,
            isAvailableInLibrary: true,
            playbackPositionTicks: 9_000_000_000,
            playbackProgressPercent: 42,
          },
          {
            kind: 'movie',
            dayPart: 'evening',
            itemId: 'mov-1',
            title: 'Arrival',
            isCompleted: false,
            isAvailableInLibrary: true,
            playbackPositionTicks: 0,
            playbackProgressPercent: 0,
          },
        ],
      },
      tomorrow: {
        date: '2026-12-28',
        isoWeekday: 1,
        items: [],
      },
    } as DayPlanResponse;

    const watched = applyOptimisticWatchedToggle(plan, 'ep-1', true);
    expect(watched.today.items[0].isCompleted).toBe(true);
    expect(watched.today.items[0].playbackPositionTicks).toBe(0);
    expect(watched.today.items[0].playbackProgressPercent).toBe(0);
    // Unrelated items remain untouched
    expect(watched.today.items[1].isCompleted).toBe(false);

    const unwatched = applyOptimisticWatchedToggle(watched, 'ep-1', false);
    expect(unwatched.today.items[0].isCompleted).toBe(false);
  });
});

describe('subtitle CSS & font border/outline generation', () => {
  it('generates crisp layered text-shadow + -webkit-text-stroke + paint-order for font borders', () => {
    const thickCss = buildSubtitleCueCss({
      size: 'large',
      color: 'yellow',
      background: 'outline',
      font: 'serif',
      bottomOffset: 'high',
      borderStyle: 'thick',
      borderColor: 'black',
    });

    expect(thickCss).toContain('video.onair-player-video::cue');
    expect(thickCss).toContain('color: #ffe45e;');
    expect(thickCss).toContain('Georgia');
    expect(thickCss).toContain('-webkit-text-stroke: 2.1px #000000;');
    expect(thickCss).toContain('paint-order: stroke fill;');
    expect(thickCss).toContain('2.5px 0 0 #000000');
    expect(thickCss).toContain('translateY(-94px)');
    expect(thickCss).toContain('translateY(-158px)');

    const thinDarkCss = buildSubtitleCueCss({
      ...defaultSubtitleStyle(),
      borderStyle: 'thin',
      borderColor: 'dark',
    });
    expect(thinDarkCss).toContain('-webkit-text-stroke: 0.6px #221f1c;');
    expect(thinDarkCss).toContain('1px 0 0 #221f1c');
  });

  it('removes stroke when borderStyle is none or borderColor is none', () => {
    const noBorderSolid = buildSubtitleCueCss({
      ...defaultSubtitleStyle(),
      background: 'solid',
      borderStyle: 'none',
      borderColor: 'black',
    });
    expect(noBorderSolid).toContain('background-color: rgba(10, 10, 9, 0.96);');
    expect(noBorderSolid).toContain('-webkit-text-stroke: 0px transparent;');
    expect(noBorderSolid).toContain('text-shadow: none;');

    const noneColorCss = buildSubtitleCueCss({
      ...defaultSubtitleStyle(),
      borderStyle: 'thick',
      borderColor: 'none',
    });
    expect(noneColorCss).toContain('-webkit-text-stroke: 0px transparent;');
  });

  it('uses crisp medium black border with transparent background by default', () => {
    const css = buildSubtitleCueCss(defaultSubtitleStyle());
    expect(css).toContain('background-color: transparent;');
    expect(css).toContain('-webkit-text-stroke: 1.25px #000000;');
    expect(css).toContain('text-shadow:');
    expect(css).toContain('color: #ffffff;');
  });
});

describe('best external player auto-selection & setup wizard decision', () => {
  const mkPlayer = (
    preset: string,
    name: string,
    installed: boolean,
  ): DetectedExternalPlayer => ({
    preset,
    name,
    executablePath: installed ? `C:\\Apps\\${preset}.exe` : '',
    supportsIpcSync: preset === 'mpv',
    installed,
  });

  it('prioritizes Jellyfin Desktop > VLC > PotPlayer > mpv > MPC-HC', () => {
    const withJmp = [
      mkPlayer('vlc', 'VLC', true),
      mkPlayer('potplayer', 'PotPlayer', true),
      mkPlayer('mpv', 'mpv', true),
      mkPlayer('jmp', 'Jellyfin Desktop', true),
    ];
    expect(pickBestInstalledExternalPlayer(withJmp)?.preset).toBe('jmp');

    const withVlc = [
      mkPlayer('mpchc', 'MPC-HC', true),
      mkPlayer('potplayer', 'PotPlayer', true),
      mkPlayer('vlc', 'VLC', true),
      mkPlayer('mpv', 'mpv', true),
    ];
    expect(pickBestInstalledExternalPlayer(withVlc)?.preset).toBe('vlc');

    const withPotPlayer = [
      mkPlayer('potplayer', 'PotPlayer', true),
      mkPlayer('mpv', 'mpv', true),
      mkPlayer('mpchc', 'MPC-HC', true),
    ];
    expect(pickBestInstalledExternalPlayer(withPotPlayer)?.preset).toBe('potplayer');

    const withMpv = [mkPlayer('mpchc', 'MPC-HC', true), mkPlayer('mpv', 'mpv', true)];
    expect(pickBestInstalledExternalPlayer(withMpv)?.preset).toBe('mpv');

    const onlyMpchc = [mkPlayer('mpchc', 'MPC-HC', true)];
    expect(pickBestInstalledExternalPlayer(onlyMpchc)?.preset).toBe('mpchc');

    const noneInstalled = [mkPlayer('mpv', 'mpv', false), mkPlayer('vlc', 'VLC', false)];
    expect(pickBestInstalledExternalPlayer(noneInstalled)).toBeNull();
    expect(mergeCatalogWithDetected(noneInstalled)).toHaveLength(5);
  });

  it('defaults to built-in seamless player on Windows while exposing best installed external player', () => {
    const detected = [mkPlayer('potplayer', 'PotPlayer', true)];
    const nativeDecision = decideInitialPlayerSetup(detected, true);
    expect(nativeDecision.mode).toBe('integrated');
    expect(nativeDecision.best?.preset).toBe('potplayer');

    const browserDecision = decideInitialPlayerSetup(detected, false);
    expect(browserDecision.mode).toBe('integrated');
    expect(browserDecision.best).toBeNull();
  });
});

describe('semver update checker & Windows asset picker', () => {
  it('parses and compares semver strings including leading v and prereleases', () => {
    expect(parseSemver('v2.3.0')).toEqual({ major: 2, minor: 3, patch: 0, prerelease: '' });
    expect(compareSemver('v2.4.0', '2.3.0')).toBe(1);
    expect(compareSemver('2.3.0', 'v2.3.0')).toBe(0);
    expect(compareSemver('2.2.9', '2.3.0')).toBe(-1);
    expect(compareSemver('2.3.0', '2.3.0-beta.1')).toBe(1);
    expect(isNewerVersion('v2.3.1', '2.3.0')).toBe(true);
    expect(isNewerVersion('v2.3.0', '2.3.0')).toBe(false);
  });

  it('prefers OnAir-Setup-x64.exe over portable zip and falls back to zip when exe absent', () => {
    const assets = [
      { name: 'OnAir-Windows-x64.zip', browser_download_url: 'https://github.com/x/OnAir-Windows-x64.zip' },
      { name: 'OnAir-Setup-x64.exe', browser_download_url: 'https://github.com/x/OnAir-Setup-x64.exe' },
      { name: 'OnAir-Android.apk', browser_download_url: 'https://github.com/x/OnAir-Android.apk' },
    ];
    expect(selectWindowsUpdateAsset(assets)?.name).toBe('OnAir-Setup-x64.exe');

    const zipOnly = assets.filter((a) => !a.name.endsWith('.exe'));
    expect(selectWindowsUpdateAsset(zipOnly)?.name).toBe('OnAir-Windows-x64.zip');
  });
});

describe('standalone playback negotiation & prefetch cache', () => {
  const session: StandaloneSession = {
    localUrl: 'http://192.168.1.50:8096',
    tailscaleUrl: '',
    activeUrl: 'http://192.168.1.50:8096',
    connectionKind: 'local',
    serverId: 'srv-1',
    serverName: 'Home',
    userId: 'user-1',
    username: 'Filip',
    accessToken: 'tok-123',
    deviceId: 'dev-1',
  };

  it('formats playback clock values cleanly', () => {
    expect(formatTimeClock(0)).toBe('0:00');
    expect(formatTimeClock(65)).toBe('1:05');
    expect(formatTimeClock(3723)).toBe('1:02:03');
  });

  it('uses HLS TranscodingUrl for MKV sources, builds WebVTT subtitle URLs, and reuses prefetched plan', async () => {
    const profile = buildDesktopDeviceProfile();
    expect(profile).toHaveProperty('TranscodingProfiles');

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/PlaybackInfo')) {
        return new Response(
          JSON.stringify({
            PlaySessionId: 'ps-42',
            MediaSources: [
              {
                Id: 'ms-99',
                Container: 'mkv',
                SupportsDirectPlay: true,
                SupportsDirectStream: true,
                TranscodingUrl: '/Videos/ep-1/master.m3u8?MediaSourceId=ms-99',
                RunTimeTicks: 24_000_000_000,
                DefaultAudioStreamIndex: 1,
                MediaStreams: [
                  { Index: 1, Type: 'Audio', Language: 'eng', Codec: 'eac3', IsDefault: true, DisplayTitle: 'English 5.1' },
                  { Index: 2, Type: 'Subtitle', Language: 'eng', Codec: 'subrip', IsTextSubtitleStream: true, DisplayTitle: 'English' },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          Id: 'ep-1',
          Name: 'Fishes',
          SeriesName: 'The Bear',
          ParentIndexNumber: 2,
          IndexNumber: 6,
          UserData: { PlaybackPositionTicks: 600_000_000, Played: false },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    prefetchPlaybackPlan(session, 'ep-1', { startPositionTicks: 600_000_000 });
    const plan = await requestPlaybackPlan(session, 'ep-1', { startPositionTicks: 600_000_000 });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(plan.isHls).toBe(true);
    expect(plan.playMethod).toBe('DirectStream');
    expect(plan.streamUrl).toContain('/Videos/ep-1/master.m3u8');
    expect(plan.streamUrl).toContain('api_key=tok-123');
    expect(plan.directRawStreamUrl).toContain('/Videos/ep-1/stream?static=true');
    expect(plan.subtitleTracks[0]?.vttUrl).toContain('/Subtitles/2/0/Stream.vtt');
    expect(plan.subtitle).toBe('S02E06 · Fishes');
    expect(plan.startPositionTicks).toBe(600_000_000);
  });
});

describe('structured URL picker & login LAN discovery + public users DOM behavior', () => {
  it('defaults to http:// + 8096, clears default port on https:// toggle, and splits pasted full URLs', () => {
    const picker = createServerUrlPicker({
      idPrefix: 'test-srv',
      label: 'Home Server',
    });

    expect(picker.portInput.value).toBe('8096');
    expect(picker.getUrl()).toBe('');

    picker.hostInput.value = '192.168.1.50';
    picker.hostInput.dispatchEvent(new Event('input'));
    expect(picker.getUrl()).toBe('http://192.168.1.50:8096');

    const buttons = picker.root.querySelectorAll<HTMLButtonElement>('.onair-proto-btn');
    const httpBtn = buttons[0];
    const httpsBtn = buttons[1];

    httpsBtn.click();
    expect(picker.portInput.value).toBe('');
    expect(picker.getUrl()).toBe('https://192.168.1.50');

    httpBtn.click();
    expect(picker.portInput.value).toBe('8096');
    expect(picker.getUrl()).toBe('http://192.168.1.50:8096');

    picker.hostInput.value = 'https://media.example.net:8920';
    picker.hostInput.dispatchEvent(new Event('input'));
    expect(picker.hostInput.value).toBe('media.example.net');
    expect(picker.portInput.value).toBe('8920');
    expect(picker.getUrl()).toBe('https://media.example.net:8920');
  });

  it('auto-discovers LAN servers, loads public user avatars, and preserves Remote URL', async () => {
    const host = document.createElement('div');
    const cleanup = renderLoginView(host, {
      deviceId: 'dev-test',
      initialTailscaleUrl: 'https://jf.example.net',
      discoverServersOverride: async () => [
        { id: 'lan-1', name: 'Living Room NAS', address: 'http://192.168.1.77:8096' },
      ],
      fetchPublicUsersOverride: async () => [
        { id: 'u-1', name: 'Filip', primaryImageTag: 'tag-f', hasPassword: true },
        { id: 'u-2', name: 'Alex', primaryImageTag: null, hasPassword: false },
      ],
      onAuthenticated: vi.fn(),
    });

    await new Promise((r) => setTimeout(r, 0));

    const discoveredBtn = host.querySelector<HTMLButtonElement>('.onair-discovery-item');
    expect(discoveredBtn).not.toBeNull();
    discoveredBtn?.click();

    await new Promise((r) => setTimeout(r, 0));

    const localHost = host.querySelector<HTMLInputElement>('#onair-local-host');
    const localPort = host.querySelector<HTMLInputElement>('#onair-local-port');
    const remoteHost = host.querySelector<HTMLInputElement>('#onair-remote-host');
    expect(localHost?.value).toBe('192.168.1.77');
    expect(localPort?.value).toBe('8096');
    expect(remoteHost?.value).toBe('jf.example.net');

    const userCards = host.querySelectorAll<HTMLButtonElement>('.onair-public-user-card');
    expect(userCards.length).toBe(2);
    userCards[1].click();

    const usernameInput = host.querySelector<HTMLInputElement>('#onair-username');
    expect(usernameInput?.value).toBe('Alex');

    cleanup();
  });
});
