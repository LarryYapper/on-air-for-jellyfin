import { pickPreferredAudioIndex, pickPreferredSubtitleIndex } from '../core/languagePrefs';
import type { DayPlanItem, DayPlanResponse } from '../core/types';
import { buildJellyfinAuthHeader } from './connection';
import type { StandaloneSession } from './types';

export const TICKS_PER_SECOND = 10_000_000;
export const PLAYBACK_PREFETCH_TTL_MS = 20_000;

/**
 * Pure 0ms optimistic update for marking a DayPlan item watched or unwatched.
 * Updates both Today and Tomorrow lists if the item appears, clearing resume ticks when marked watched.
 */
export function applyOptimisticWatchedToggle(
  plan: DayPlanResponse,
  itemId: string,
  played: boolean,
): DayPlanResponse {
  const patchList = (items: DayPlanItem[]): DayPlanItem[] =>
    items.map((item) =>
      item.itemId === itemId
        ? {
            ...item,
            isCompleted: played,
            playbackPositionTicks: played ? 0 : item.playbackPositionTicks,
            playbackProgressPercent: played ? 0 : item.playbackProgressPercent,
          }
        : item,
    );

  return {
    ...plan,
    today: {
      ...plan.today,
      items: patchList(plan.today.items),
    },
    tomorrow: {
      ...plan.tomorrow,
      items: patchList(plan.tomorrow.items),
    },
  };
}

export interface MediaTrackInfo {
  index: number;
  label: string;
  language: string;
  codec: string;
  isDefault: boolean;
  isExternal: boolean;
  vttUrl?: string;
}

export interface ResolvedPlaybackPlan {
  itemId: string;
  mediaSourceId: string;
  playSessionId: string;
  title: string;
  subtitle: string;
  overview: string;
  playMethod: 'DirectPlay' | 'DirectStream' | 'Transcode';
  isHls: boolean;
  streamUrl: string;
  directRawStreamUrl: string;
  startPositionTicks: number;
  runTimeTicks: number;
  audioTracks: MediaTrackInfo[];
  subtitleTracks: MediaTrackInfo[];
  selectedAudioIndex: number | null;
  selectedSubtitleIndex: number | null;
  backdropUrl: string | null;
  posterUrl: string | null;
  isPlayed: boolean;
}

interface RawMediaStream {
  Index?: number;
  Type?: string;
  Codec?: string;
  Language?: string;
  DisplayTitle?: string;
  Title?: string;
  IsDefault?: boolean;
  IsExternal?: boolean;
  IsTextSubtitleStream?: boolean;
  DeliveryUrl?: string;
}

interface RawMediaSource {
  Id?: string;
  Container?: string;
  SupportsDirectPlay?: boolean;
  SupportsDirectStream?: boolean;
  TranscodingUrl?: string;
  RunTimeTicks?: number;
  DefaultAudioStreamIndex?: number;
  DefaultSubtitleStreamIndex?: number;
  MediaStreams?: RawMediaStream[];
}

interface RawPlaybackInfoResponse {
  PlaySessionId?: string;
  MediaSources?: RawMediaSource[];
}

interface RawJellyfinItem {
  Id?: string;
  Name?: string;
  SeriesName?: string;
  SeriesId?: string;
  ParentIndexNumber?: number;
  IndexNumber?: number;
  ProductionYear?: number;
  Overview?: string;
  RunTimeTicks?: number;
  ImageTags?: { Primary?: string };
  BackdropImageTags?: string[];
  ParentBackdropItemId?: string;
  ParentBackdropImageTags?: string[];
  UserData?: {
    PlaybackPositionTicks?: number;
    Played?: boolean;
  };
}

const BROWSER_DIRECT_CONTAINERS = new Set(['mp4', 'm4v', 'webm', 'mov']);

interface PrefetchedPlanEntry {
  promise: Promise<ResolvedPlaybackPlan>;
  fetchedAt: number;
}

const prefetchedPlans = new Map<string, PrefetchedPlanEntry>();

function buildPrefetchKey(
  session: StandaloneSession,
  itemId: string,
  startPositionTicks?: number,
): string {
  return `${session.activeUrl}|${session.userId}|${itemId}|${startPositionTicks ?? 'auto'}`;
}

export function clearPrefetchedPlaybackPlans(): void {
  prefetchedPlans.clear();
}

/**
 * Warms Jellyfin's PlaybackInfo + item metadata while the user reads the ItemDetailModal
 * so clicking "Watch Now" starts streaming immediately without waiting on API round-trips.
 */
export function prefetchPlaybackPlan(
  session: StandaloneSession,
  itemId: string,
  options?: { startPositionTicks?: number },
): void {
  const key = buildPrefetchKey(session, itemId, options?.startPositionTicks);
  const existing = prefetchedPlans.get(key);
  if (existing && Date.now() - existing.fetchedAt < PLAYBACK_PREFETCH_TTL_MS) {
    return;
  }

  const promise = fetchPlaybackPlanDirect(session, itemId, {
    startPositionTicks: options?.startPositionTicks,
  }).catch((err) => {
    if (prefetchedPlans.get(key)?.promise === promise) {
      prefetchedPlans.delete(key);
    }
    throw err;
  });

  // Prevent unhandled rejection warnings when prefetch fails silently in background.
  promise.catch(() => {});

  prefetchedPlans.set(key, { promise, fetchedAt: Date.now() });

  // Keep map bounded.
  if (prefetchedPlans.size > 10) {
    const oldestKey = prefetchedPlans.keys().next().value;
    if (oldestKey !== undefined) prefetchedPlans.delete(oldestKey);
  }
}

/**
 * Probes whether the current WebView2/Chromium engine actually supports HEVC (H.265) decoding.
 * Without the Windows HEVC Video Extensions, claiming HEVC causes Jellyfin to stream-copy HEVC
 * into HLS MPEG-TS segments -> audio plays cleanly while video remains black (0x0).
 */
export function detectBrowserHevcSupport(): boolean {
  try {
    if (typeof MediaSource !== 'undefined' && typeof MediaSource.isTypeSupported === 'function') {
      if (
        MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"') ||
        MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"')
      ) {
        return true;
      }
    }
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const v = document.createElement('video');
      if (
        typeof v.canPlayType === 'function' &&
        (v.canPlayType('video/mp4; codecs="hvc1.1.6.L93.B0"') === 'probably' ||
          v.canPlayType('video/mp4; codecs="hev1.1.6.L93.B0"') === 'probably')
      ) {
        return true;
      }
    }
  } catch {
    // Non-browser environment (e.g. Node/Vitest)
  }
  return false;
}

export function buildDesktopDeviceProfile(options?: {
  forceH264Transcode?: boolean;
  supportsHevc?: boolean;
}): Record<string, unknown> {
  const forceH264 = Boolean(options?.forceH264Transcode);
  const supportsHevc = !forceH264 && (options?.supportsHevc ?? detectBrowserHevcSupport());
  const mp4VideoCodecs = forceH264
    ? 'h264'
    : supportsHevc
      ? 'h264,hevc,vp9,av1'
      : 'h264,vp9,av1';

  return {
    Name: 'On Air Desktop WebView2',
    MaxStreamingBitrate: 120_000_000,
    MaxStaticBitrate: 120_000_000,
    MusicStreamingTranscodingBitrate: 384_000,
    DirectPlayProfiles: forceH264
      ? [
          {
            Container: 'mp4,m4v',
            Type: 'Video',
            VideoCodec: 'h264',
            AudioCodec: 'aac,mp3',
          },
        ]
      : [
          {
            Container: 'mp4,m4v',
            Type: 'Video',
            VideoCodec: mp4VideoCodecs,
            AudioCodec: 'aac,mp3,opus,flac,alac',
          },
          {
            Container: 'webm',
            Type: 'Video',
            VideoCodec: 'vp8,vp9,av1',
            AudioCodec: 'vorbis,opus',
          },
        ],
    TranscodingProfiles: [
      {
        Container: 'ts',
        Type: 'Video',
        AudioCodec: 'aac,mp3',
        VideoCodec: 'h264',
        Context: 'Streaming',
        Protocol: 'hls',
        MaxAudioChannels: '2',
        MinSegments: '1',
        BreakOnNonKeyFrames: true,
        SegmentLength: 6,
      },
    ],
    CodecProfiles: [
      {
        Type: 'Video',
        Codec: 'h264',
        Conditions: [
          {
            Condition: 'LessThanEqual',
            Property: 'VideoBitDepth',
            Value: '8',
            IsRequired: false,
          },
        ],
      },
    ],
    SubtitleProfiles: [
      { Format: 'vtt', Method: 'External' },
      { Format: 'srt', Method: 'External' },
      { Format: 'ass', Method: 'External' },
      { Format: 'ssa', Method: 'External' },
      { Format: 'subrip', Method: 'External' },
    ],
  };
}

export function formatTimeClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export async function requestPlaybackPlan(
  session: StandaloneSession,
  itemId: string,
  options?: {
    startPositionTicks?: number;
    audioStreamIndex?: number | null;
    subtitleStreamIndex?: number | null;
    forceTranscode?: boolean;
    preferredAudioLanguage?: string | null;
    preferredSubtitleLanguage?: string | null;
  },
): Promise<ResolvedPlaybackPlan> {
  const isDefaultNegotiation =
    options?.audioStreamIndex === undefined &&
    options?.subtitleStreamIndex === undefined &&
    !options?.forceTranscode;

  if (isDefaultNegotiation) {
    const key = buildPrefetchKey(session, itemId, options?.startPositionTicks);
    const cached = prefetchedPlans.get(key);
    if (cached && Date.now() - cached.fetchedAt < PLAYBACK_PREFETCH_TTL_MS) {
      prefetchedPlans.delete(key);
      return cached.promise;
    }
  }

  return fetchPlaybackPlanDirect(session, itemId, options);
}

async function fetchPlaybackPlanDirect(
  session: StandaloneSession,
  itemId: string,
  options?: {
    startPositionTicks?: number;
    audioStreamIndex?: number | null;
    subtitleStreamIndex?: number | null;
    forceTranscode?: boolean;
    preferredAudioLanguage?: string | null;
    preferredSubtitleLanguage?: string | null;
  },
): Promise<ResolvedPlaybackPlan> {
  const base = session.activeUrl;
  const authHeader = buildJellyfinAuthHeader(session.deviceId, session.accessToken);
  const commonHeaders = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: authHeader,
    'X-Emby-Token': session.accessToken,
  };

  const [itemRes, playbackRes] = await Promise.all([
    fetch(`${base}/Users/${encodeURIComponent(session.userId)}/Items/${encodeURIComponent(itemId)}`, {
      headers: commonHeaders,
    }),
    fetch(
      `${base}/Items/${encodeURIComponent(itemId)}/PlaybackInfo?UserId=${encodeURIComponent(session.userId)}&AutoOpenLiveStream=true`,
      {
        method: 'POST',
        headers: commonHeaders,
        body: JSON.stringify({
          UserId: session.userId,
          StartTimeTicks: options?.startPositionTicks ?? 0,
          AudioStreamIndex: options?.audioStreamIndex ?? undefined,
          SubtitleStreamIndex: options?.subtitleStreamIndex ?? undefined,
          EnableDirectPlay: !options?.forceTranscode,
          EnableDirectStream: !options?.forceTranscode,
          EnableTranscoding: true,
          AllowVideoStreamCopy: !options?.forceTranscode && detectBrowserHevcSupport(),
          AllowAudioStreamCopy: true,
          DeviceProfile: buildDesktopDeviceProfile({
            forceH264Transcode: Boolean(options?.forceTranscode),
          }),
        }),
      },
    ),
  ]);

  if (!playbackRes.ok) {
    throw new Error(`PlaybackInfo failed (HTTP ${playbackRes.status}).`);
  }

  const playbackData = (await playbackRes.json()) as RawPlaybackInfoResponse;
  const itemData: RawJellyfinItem = itemRes.ok ? ((await itemRes.json()) as RawJellyfinItem) : {};

  const source = playbackData.MediaSources?.[0];
  if (!source?.Id) {
    throw new Error('No playable media source returned by Jellyfin.');
  }

  const playSessionId = playbackData.PlaySessionId ?? `onair-${Date.now()}`;
  const mediaSourceId = source.Id;
  const streams = source.MediaStreams ?? [];

  const audioTracks: MediaTrackInfo[] = streams
    .filter((s) => s.Type === 'Audio' && typeof s.Index === 'number')
    .map((s) => ({
      index: s.Index!,
      label: s.DisplayTitle || s.Title || `${(s.Language || 'Audio').toUpperCase()} (${s.Codec ?? ''})`,
      language: s.Language ?? '',
      codec: s.Codec ?? '',
      isDefault: Boolean(s.IsDefault),
      isExternal: Boolean(s.IsExternal),
    }));

  const subtitleTracks: MediaTrackInfo[] = streams
    .filter((s) => s.Type === 'Subtitle' && typeof s.Index === 'number')
    .map((s) => {
      const idx = s.Index!;
      const canServeVtt = s.IsTextSubtitleStream !== false;
      const vttUrl = canServeVtt
        ? `${base}/Videos/${encodeURIComponent(itemId)}/${encodeURIComponent(mediaSourceId)}/Subtitles/${idx}/0/Stream.vtt?api_key=${encodeURIComponent(session.accessToken)}`
        : undefined;
      return {
        index: idx,
        label: s.DisplayTitle || s.Title || (s.Language ? s.Language.toUpperCase() : `Subtitle #${idx}`),
        language: s.Language ?? '',
        codec: s.Codec ?? '',
        isDefault: Boolean(s.IsDefault),
        isExternal: Boolean(s.IsExternal),
        vttUrl,
      };
    });

  const selectedAudioIndex =
    options?.audioStreamIndex !== undefined
      ? options.audioStreamIndex
      : pickPreferredAudioIndex(
          audioTracks,
          options?.preferredAudioLanguage,
          source.DefaultAudioStreamIndex,
        );

  const selectedSubtitleIndex =
    options?.subtitleStreamIndex !== undefined
      ? options.subtitleStreamIndex
      : pickPreferredSubtitleIndex(
          subtitleTracks,
          options?.preferredSubtitleLanguage,
          source.DefaultSubtitleStreamIndex,
        );

  const containerLower = (source.Container ?? '').toLowerCase();
  const directRawStreamUrl = `${base}/Videos/${encodeURIComponent(itemId)}/stream?static=true&MediaSourceId=${encodeURIComponent(mediaSourceId)}&PlaySessionId=${encodeURIComponent(playSessionId)}&api_key=${encodeURIComponent(session.accessToken)}`;

  const canDirectPlayBrowser =
    !options?.forceTranscode &&
    Boolean(source.SupportsDirectPlay) &&
    BROWSER_DIRECT_CONTAINERS.has(containerLower) &&
    (options?.audioStreamIndex == null || options.audioStreamIndex === source.DefaultAudioStreamIndex);

  let streamUrl = directRawStreamUrl;
  let isHls = false;
  let playMethod: 'DirectPlay' | 'DirectStream' | 'Transcode' = 'DirectPlay';

  if (!canDirectPlayBrowser && source.TranscodingUrl) {
    const rawTranscode = source.TranscodingUrl.startsWith('http')
      ? source.TranscodingUrl
      : `${base}${source.TranscodingUrl.startsWith('/') ? '' : '/'}${source.TranscodingUrl}`;
    const sep = rawTranscode.includes('?') ? '&' : '?';
    streamUrl = rawTranscode.includes('api_key=')
      ? rawTranscode
      : `${rawTranscode}${sep}api_key=${encodeURIComponent(session.accessToken)}`;
    isHls = streamUrl.includes('.m3u8');
    playMethod = source.SupportsDirectStream ? 'DirectStream' : 'Transcode';
  }

  const epCode =
    typeof itemData.ParentIndexNumber === 'number' && typeof itemData.IndexNumber === 'number'
      ? `S${String(itemData.ParentIndexNumber).padStart(2, '0')}E${String(itemData.IndexNumber).padStart(2, '0')}`
      : '';

  const title = itemData.SeriesName || itemData.Name || 'Now Playing';
  const subtitle = itemData.SeriesName
    ? [epCode, itemData.Name].filter(Boolean).join(' · ')
    : (itemData.ProductionYear ? String(itemData.ProductionYear) : '');

  const backdropItemId = itemData.BackdropImageTags?.length
    ? itemData.Id
    : itemData.ParentBackdropItemId;
  const backdropTag = itemData.BackdropImageTags?.[0] ?? itemData.ParentBackdropImageTags?.[0];
  const backdropUrl =
    backdropItemId && backdropTag
      ? `${base}/Items/${encodeURIComponent(backdropItemId)}/Images/Backdrop/0?fillWidth=1280&quality=85&tag=${encodeURIComponent(backdropTag)}`
      : null;

  const posterItemId = itemData.SeriesId || itemData.Id;
  const posterTag = itemData.ImageTags?.Primary;
  const posterUrl =
    posterItemId && posterTag
      ? `${base}/Items/${encodeURIComponent(posterItemId)}/Images/Primary?fillWidth=320&quality=90&tag=${encodeURIComponent(posterTag)}`
      : null;

  const startPositionTicks =
    options?.startPositionTicks !== undefined
      ? options.startPositionTicks
      : (itemData.UserData?.Played ? 0 : (itemData.UserData?.PlaybackPositionTicks ?? 0));

  return {
    itemId,
    mediaSourceId,
    playSessionId,
    title,
    subtitle,
    overview: itemData.Overview ?? '',
    playMethod,
    isHls,
    streamUrl,
    directRawStreamUrl,
    startPositionTicks,
    runTimeTicks: source.RunTimeTicks ?? itemData.RunTimeTicks ?? 0,
    audioTracks,
    subtitleTracks,
    selectedAudioIndex,
    selectedSubtitleIndex,
    backdropUrl,
    posterUrl,
    isPlayed: Boolean(itemData.UserData?.Played),
  };
}

async function postSessionEvent(
  session: StandaloneSession,
  endpoint: string,
  payload: Record<string, unknown>,
): Promise<void> {
  try {
    await fetch(`${session.activeUrl}/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: buildJellyfinAuthHeader(session.deviceId, session.accessToken),
        'X-Emby-Token': session.accessToken,
      },
      body: JSON.stringify(payload),
    });
  } catch {
    // Non-fatal: playback continues smoothly if a heartbeat drops transiently.
  }
}

export async function reportPlaybackStart(
  session: StandaloneSession,
  plan: ResolvedPlaybackPlan,
  positionTicks: number,
): Promise<void> {
  await postSessionEvent(session, 'Sessions/Playing', {
    ItemId: plan.itemId,
    MediaSourceId: plan.mediaSourceId,
    PlaySessionId: plan.playSessionId,
    PlayMethod: plan.playMethod,
    PositionTicks: Math.max(0, Math.floor(positionTicks)),
    CanSeek: true,
    IsPaused: false,
    AudioStreamIndex: plan.selectedAudioIndex,
    SubtitleStreamIndex: plan.selectedSubtitleIndex,
  });
}

export async function reportPlaybackProgress(
  session: StandaloneSession,
  plan: ResolvedPlaybackPlan,
  positionTicks: number,
  isPaused: boolean,
): Promise<void> {
  await postSessionEvent(session, 'Sessions/Playing/Progress', {
    ItemId: plan.itemId,
    MediaSourceId: plan.mediaSourceId,
    PlaySessionId: plan.playSessionId,
    PlayMethod: plan.playMethod,
    PositionTicks: Math.max(0, Math.floor(positionTicks)),
    CanSeek: true,
    IsPaused: isPaused,
    AudioStreamIndex: plan.selectedAudioIndex,
    SubtitleStreamIndex: plan.selectedSubtitleIndex,
  });
}

export async function reportPlaybackStopped(
  session: StandaloneSession,
  plan: ResolvedPlaybackPlan,
  positionTicks: number,
): Promise<void> {
  await postSessionEvent(session, 'Sessions/Playing/Stopped', {
    ItemId: plan.itemId,
    MediaSourceId: plan.mediaSourceId,
    PlaySessionId: plan.playSessionId,
    PositionTicks: Math.max(0, Math.floor(positionTicks)),
  });
}

export async function setItemPlayedStatus(
  session: StandaloneSession,
  itemId: string,
  played: boolean,
): Promise<void> {
  const res = await fetch(
    `${session.activeUrl}/Users/${encodeURIComponent(session.userId)}/PlayedItems/${encodeURIComponent(itemId)}`,
    {
      method: played ? 'POST' : 'DELETE',
      headers: {
        Authorization: buildJellyfinAuthHeader(session.deviceId, session.accessToken),
        'X-Emby-Token': session.accessToken,
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Could not update watched status (HTTP ${res.status}).`);
  }
}
