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
import {
  buildDesktopDeviceProfile,
  clearPrefetchedPlaybackPlans,
  formatTimeClock,
  prefetchPlaybackPlan,
  requestPlaybackPlan,
} from '../src/standalone/playback';
import {
  createServerProfileId,
  defaultSubtitleStyle,
  findServerProfile,
  normalizePersistedState,
  removeServerProfile,
  upsertServerProfile,
} from '../src/standalone/storage';
import { buildSubtitleCueCss } from '../src/standalone/subtitleStyle';
import type { SavedServerProfile, StandaloneSession } from '../src/standalone/types';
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

  it('builds Jellyfin MediaBrowser authorization header with v2.1 version & optional token', () => {
    expect(CLIENT_VERSION).toBe('2.1.0');
    const anon = buildJellyfinAuthHeader('dev-1');
    expect(anon).toContain('Client="On Air Desktop"');
    expect(anon).toContain('DeviceId="dev-1"');
    expect(anon).toContain('Version="2.1.0"');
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

describe('multi-server profiles (Home + Remote) & state migration', () => {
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

  it('migrates legacy single-session state into saved servers array with subtitle defaults', () => {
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

    // Updating the Remote server profile replaces in-place without duplicating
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

describe('subtitle CSS generation', () => {
  it('generates live ::cue rules for size, color, font, background, and HUD lift offset', () => {
    const css = buildSubtitleCueCss({
      size: 'large',
      color: 'yellow',
      background: 'solid',
      font: 'serif',
      bottomOffset: 'high',
    });

    expect(css).toContain('video.onair-player-video::cue');
    expect(css).toContain('color: #ffe45e;');
    expect(css).toContain('Georgia');
    expect(css).toContain('background-color: rgba(10, 10, 9, 0.96);');
    expect(css).toContain('video.onair-player-video::-webkit-media-text-track-container');
    expect(css).toContain('translateY(-94px)');
    expect(css).toContain('.onair-player-stage.is-hud-visible video.onair-player-video::-webkit-media-text-track-container');
    expect(css).toContain('translateY(-158px)');
  });

  it('uses outline text-shadow with transparent background for default outline style', () => {
    const css = buildSubtitleCueCss(defaultSubtitleStyle());
    expect(css).toContain('background-color: transparent;');
    expect(css).toContain('text-shadow:');
    expect(css).toContain('color: #ffffff;');
  });
});

describe('semver update checker & Windows asset picker', () => {
  it('parses and compares semver strings including leading v and prereleases', () => {
    expect(parseSemver('v2.1.0')).toEqual({ major: 2, minor: 1, patch: 0, prerelease: '' });
    expect(compareSemver('v2.2.0', '2.1.0')).toBe(1);
    expect(compareSemver('2.1.0', 'v2.1.0')).toBe(0);
    expect(compareSemver('2.0.9', '2.1.0')).toBe(-1);
    expect(compareSemver('2.2.0', '2.2.0-beta.1')).toBe(1);
    expect(isNewerVersion('v2.1.1', '2.1.0')).toBe(true);
    expect(isNewerVersion('v2.1.0', '2.1.0')).toBe(false);
    expect(isNewerVersion('v2.0.5', '2.1.0')).toBe(false);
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

    // Prefetch while viewing ItemDetailModal, then immediately consume via requestPlaybackPlan
    prefetchPlaybackPlan(session, 'ep-1', { startPositionTicks: 600_000_000 });
    const plan = await requestPlaybackPlan(session, 'ep-1', { startPositionTicks: 600_000_000 });

    // Only 2 fetches total (Item + PlaybackInfo) — zero duplicate round-trips!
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

describe('structured URL picker DOM behavior', () => {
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

    // Typing/pasting a full https URL splits protocol, host, and custom port cleanly
    picker.hostInput.value = 'https://media.example.net:8920';
    picker.hostInput.dispatchEvent(new Event('input'));
    expect(picker.hostInput.value).toBe('media.example.net');
    expect(picker.portInput.value).toBe('8920');
    expect(picker.getUrl()).toBe('https://media.example.net:8920');
  });
});
