import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildJellyfinAuthHeader,
  CLIENT_VERSION,
  composeServerUrl,
  DEFAULT_HTTP_PORT,
  normalizeServerUrl,
  parseServerUrlParts,
  resolveBestServerUrl,
} from '../src/standalone/connection';
import { renderLoginView } from '../src/standalone/loginView';
import {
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
import { decideInitialPlayerSetup } from '../src/standalone/setupWizard';
import {
  createServerProfileId,
  defaultSubtitleStyle,
  findServerProfile,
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

  it('builds Jellyfin MediaBrowser authorization header with v2.2 version & optional token', () => {
    expect(CLIENT_VERSION).toBe('2.2.0');
    const anon = buildJellyfinAuthHeader('dev-1');
    expect(anon).toContain('Client="On Air Desktop"');
    expect(anon).toContain('DeviceId="dev-1"');
    expect(anon).toContain('Version="2.2.0"');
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

describe('multi-server profiles (Home + Remote) & setup wizard state persistence', () => {
  const homeSession: StandaloneSession = {
    localUrl: 'http://192.168.1.50:8096',
    tailscaleUrl: 'http://100.84.12.9:8096',
    activeUrl: 'http://192.168.1.50:8096',
    connectionKind: 'local',
    serverId: 'srv-home',
    serverName: 'Living Room NAS',
    userId: 'user-home',
    username: 'Filip',
    accessToken: 'tok-home',
    deviceId: 'dev-1',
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

  it('migrates legacy single-session state with subtitle border defaults & playerSetupCompleted=false', () => {
    const state = normalizePersistedState({
      session: homeSession,
      deviceId: 'dev-1',
    });

    expect(state.servers).toHaveLength(1);
    expect(state.servers[0].role).toBe('home');
    expect(state.servers[0].label).toBe('Living Room NAS');
    expect(state.activeServerId).toBe(state.servers[0].id);
    expect(state.session?.accessToken).toBe('tok-home');
    expect(state.subtitleStyle).toEqual(defaultSubtitleStyle());
    expect(state.subtitleStyle.borderStyle).toBe('medium');
    expect(state.subtitleStyle.borderColor).toBe('black');
    expect(state.playerSetupCompleted).toBe(false);
  });

  it('persists setup wizard completion and chosen external player preferences', () => {
    const initial = normalizePersistedState({ session: homeSession, deviceId: 'dev-1' });
    const completed = markPlayerSetupCompleted(initial, {
      mode: 'external',
      externalPreset: 'mpv',
      externalExecutablePath: 'C:\\Program Files\\mpv\\mpv.exe',
    });

    expect(completed.playerSetupCompleted).toBe(true);
    expect(completed.playerPrefs.mode).toBe('external');
    expect(completed.playerPrefs.externalPreset).toBe('mpv');

    // Round-trip through JSON + normalizePersistedState
    const reloaded = normalizePersistedState(JSON.parse(JSON.stringify(completed)));
    expect(reloaded.playerSetupCompleted).toBe(true);
    expect(reloaded.playerPrefs.externalExecutablePath).toBe('C:\\Program Files\\mpv\\mpv.exe');
    expect(formatActivePlayerSummary(reloaded.playerPrefs)).toBe('mpv (External)');
  });

  it('saves, updates, finds, and removes separate Home and Remote profiles independently', () => {
    const homeProfile: SavedServerProfile = {
      id: createServerProfileId(homeSession, 'home'),
      label: 'Home Server',
      role: 'home',
      session: homeSession,
    };
    const remoteProfile: SavedServerProfile = {
      id: createServerProfileId(remoteSession, 'remote'),
      label: 'Remote Server',
      role: 'remote',
      session: remoteSession,
    };

    let servers = upsertServerProfile([], homeProfile);
    servers = upsertServerProfile(servers, remoteProfile);
    expect(servers).toHaveLength(2);
    expect(findServerProfile(servers, remoteProfile.id)?.session.username).toBe('FilipRemote');

    const updatedRemote: SavedServerProfile = {
      ...remoteProfile,
      label: 'Cabin Remote',
      session: { ...remoteSession, accessToken: 'tok-remote-v2' },
    };
    servers = upsertServerProfile(servers, updatedRemote);
    expect(servers).toHaveLength(2);
    expect(findServerProfile(servers, remoteProfile.id)?.label).toBe('Cabin Remote');
    expect(findServerProfile(servers, remoteProfile.id)?.session.accessToken).toBe('tok-remote-v2');

    servers = removeServerProfile(servers, homeProfile.id);
    expect(servers).toHaveLength(1);
    expect(servers[0].id).toBe(remoteProfile.id);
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

  it('prioritizes mpv > PotPlayer > VLC > MPC-HC > Jellyfin Media Player', () => {
    const withMpv = [
      mkPlayer('vlc', 'VLC', true),
      mkPlayer('potplayer', 'PotPlayer', true),
      mkPlayer('mpv', 'mpv', true),
    ];
    expect(pickBestInstalledExternalPlayer(withMpv)?.preset).toBe('mpv');

    const withPotPlayer = [
      mkPlayer('vlc', 'VLC', true),
      mkPlayer('potplayer', 'PotPlayer', true),
      mkPlayer('mpchc', 'MPC-HC', true),
      mkPlayer('mpv', 'mpv', false),
    ];
    expect(pickBestInstalledExternalPlayer(withPotPlayer)?.preset).toBe('potplayer');

    const withVlc = [
      mkPlayer('mpchc', 'MPC-HC', true),
      mkPlayer('vlc', 'VLC', true),
      mkPlayer('jmp', 'Jellyfin Media Player', true),
    ];
    expect(pickBestInstalledExternalPlayer(withVlc)?.preset).toBe('vlc');

    const onlyMpchc = [mkPlayer('mpchc', 'MPC-HC', true), mkPlayer('jmp', 'JMP', true)];
    expect(pickBestInstalledExternalPlayer(onlyMpchc)?.preset).toBe('mpchc');

    const noneInstalled = [mkPlayer('mpv', 'mpv', false), mkPlayer('vlc', 'VLC', false)];
    expect(pickBestInstalledExternalPlayer(noneInstalled)).toBeNull();
    expect(mergeCatalogWithDetected(noneInstalled)).toHaveLength(5);
  });

  it('decides external mode with best player on native desktop, and built-in fallback otherwise', () => {
    const detected = [mkPlayer('potplayer', 'PotPlayer', true)];
    const nativeDecision = decideInitialPlayerSetup(detected, true);
    expect(nativeDecision.mode).toBe('external');
    expect(nativeDecision.best?.preset).toBe('potplayer');

    const browserDecision = decideInitialPlayerSetup(detected, false);
    expect(browserDecision.mode).toBe('integrated');
    expect(browserDecision.best).toBeNull();

    const emptyNativeDecision = decideInitialPlayerSetup([], true);
    expect(emptyNativeDecision.mode).toBe('integrated');
    expect(emptyNativeDecision.best).toBeNull();
  });
});

describe('semver update checker & Windows asset picker', () => {
  it('parses and compares semver strings including leading v and prereleases', () => {
    expect(parseSemver('v2.2.0')).toEqual({ major: 2, minor: 2, patch: 0, prerelease: '' });
    expect(compareSemver('v2.3.0', '2.2.0')).toBe(1);
    expect(compareSemver('2.2.0', 'v2.2.0')).toBe(0);
    expect(compareSemver('2.1.9', '2.2.0')).toBe(-1);
    expect(compareSemver('2.2.0', '2.2.0-beta.1')).toBe(1);
    expect(isNewerVersion('v2.2.1', '2.2.0')).toBe(true);
    expect(isNewerVersion('v2.2.0', '2.2.0')).toBe(false);
    expect(isNewerVersion('v2.1.5', '2.2.0')).toBe(false);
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

describe('structured URL picker & login LAN auto-discovery DOM behavior', () => {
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

  it('auto-discovers LAN servers on Login and fills Home URL without clearing Remote URL', async () => {
    const host = document.createElement('div');
    const cleanup = renderLoginView(host, {
      deviceId: 'dev-test',
      initialTailscaleUrl: 'https://jf.example.net',
      discoverServersOverride: async () => [
        { id: 'lan-1', name: 'Living Room NAS', address: 'http://192.168.1.77:8096' },
      ],
      onAuthenticated: vi.fn(),
    });

    // Wait a microtask tick for discovery promise to settle
    await new Promise((r) => setTimeout(r, 0));

    const discoveredBtn = host.querySelector<HTMLButtonElement>('.onair-discovery-item');
    expect(discoveredBtn).not.toBeNull();
    expect(discoveredBtn?.textContent).toContain('Living Room NAS');

    discoveredBtn?.click();

    const localHost = host.querySelector<HTMLInputElement>('#onair-local-host');
    const localPort = host.querySelector<HTMLInputElement>('#onair-local-port');
    const remoteHost = host.querySelector<HTMLInputElement>('#onair-remote-host');

    expect(localHost?.value).toBe('192.168.1.77');
    expect(localPort?.value).toBe('8096');
    // Remote URL on the exact same form stays preserved!
    expect(remoteHost?.value).toBe('jf.example.net');

    cleanup();
  });
});
