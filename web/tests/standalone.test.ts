import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  buildJellyfinAuthHeader,
  normalizeServerUrl,
  resolveBestServerUrl,
} from '../src/standalone/connection';
import {
  buildDesktopDeviceProfile,
  formatTimeClock,
  requestPlaybackPlan,
} from '../src/standalone/playback';
import type { StandaloneSession } from '../src/standalone/types';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('standalone connection & failover', () => {
  it('normalizes bare host/port and strips trailing slashes', () => {
    expect(normalizeServerUrl('192.168.1.50:8096/')).toBe('http://192.168.1.50:8096');
    expect(normalizeServerUrl('https://jellyfin.example.com///')).toBe('https://jellyfin.example.com');
    expect(normalizeServerUrl('   ')).toBe('');
  });

  it('builds Jellyfin MediaBrowser authorization header with optional token', () => {
    const anon = buildJellyfinAuthHeader('dev-1');
    expect(anon).toContain('Client="On Air Desktop"');
    expect(anon).toContain('DeviceId="dev-1"');
    expect(anon).not.toContain('Token=');

    const authed = buildJellyfinAuthHeader('dev-1', 'tok-xyz');
    expect(authed).toContain('Token="tok-xyz"');
  });

  it('prefers local LAN URL when reachable and falls back to Tailscale when LAN fails', async () => {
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

describe('standalone playback negotiation', () => {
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

  it('uses HLS TranscodingUrl for MKV sources and builds WebVTT subtitle URLs', async () => {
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

    const plan = await requestPlaybackPlan(session, 'ep-1');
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
