import type {
  DesktopPlayerPreferences,
  DetectedExternalPlayer,
  ExternalPlayerPreset,
} from './types';

export interface CatalogPlayerEntry {
  preset: ExternalPlayerPreset;
  name: string;
  executablePath: string;
  supportsIpcSync: boolean;
  installed: boolean;
  downloadUrl: string;
  description: string;
  category: 'client' | 'player';
}

/**
 * Recommended Windows external player order:
 * 1. Jellyfin Desktop / Media Player > 2. VLC > 3. PotPlayer > 4. mpv > 5. MPC-HC (last).
 */
export const EXTERNAL_PLAYER_PRIORITY: readonly ExternalPlayerPreset[] = [
  'jmp',
  'vlc',
  'potplayer',
  'mpv',
  'mpchc',
];

export const RECOMMENDED_PLAYERS_CATALOG: ReadonlyArray<
  Omit<CatalogPlayerEntry, 'executablePath' | 'installed'>
> = [
  {
    preset: 'jmp',
    name: 'Jellyfin Desktop',
    supportsIpcSync: false,
    downloadUrl: 'https://github.com/jellyfin/jellyfin-desktop/releases',
    description:
      'Official Jellyfin desktop client (Jellyfin Desktop / Media Player) with built-in mpv playback and native Jellyfin sync.',
    category: 'client',
  },
  {
    preset: 'vlc',
    name: 'VLC Media Player',
    supportsIpcSync: false,
    downloadUrl: 'https://www.videolan.org/vlc/',
    description:
      'Popular universal media player supporting virtually every video, audio, and subtitle format out of the box.',
    category: 'player',
  },
  {
    preset: 'potplayer',
    name: 'PotPlayer',
    supportsIpcSync: false,
    downloadUrl: 'https://potplayer.daum.net/',
    description:
      'Hardware-accelerated Windows video player with crisp HDR tone-mapping, direct MKV playback, and rich subtitle controls.',
    category: 'player',
  },
  {
    preset: 'mpv',
    name: 'mpv',
    supportsIpcSync: true,
    downloadUrl: 'https://mpv.io/installation/',
    description:
      'Lightweight direct-play player for 4K/HDR/MKV with automatic Jellyfin watch-progress & resume sync via IPC.',
    category: 'player',
  },
  {
    preset: 'mpchc',
    name: 'MPC-HC',
    supportsIpcSync: false,
    downloadUrl: 'https://github.com/clsid2/mpc-hc/releases',
    description:
      'Fast, classic open-source Windows player (maintained clsid2 fork) with minimal resource usage.',
    category: 'player',
  },
];

export function normalizePlayerPreset(raw: string): ExternalPlayerPreset {
  const lower = raw.trim().toLowerCase();
  if (lower === 'mpv') return 'mpv';
  if (
    lower === 'jmp' ||
    lower === 'jellyfin' ||
    lower === 'jellyfin-media-player' ||
    lower === 'jellyfin-desktop'
  ) {
    return 'jmp';
  }
  if (lower === 'vlc') return 'vlc';
  if (lower === 'potplayer') return 'potplayer';
  if (lower === 'mpchc' || lower === 'mpc-hc') return 'mpchc';
  return 'custom';
}

export function formatExternalPlayerName(
  preset: ExternalPlayerPreset | string,
  executablePath?: string,
): string {
  const norm = normalizePlayerPreset(preset);
  const found = RECOMMENDED_PLAYERS_CATALOG.find((c) => c.preset === norm);
  if (found) return found.name;
  if (executablePath) {
    const fileName = executablePath.split(/[\\/]/).pop()?.replace(/\.exe$/i, '');
    if (fileName) return fileName;
  }
  return 'External Player';
}

export function formatActivePlayerSummary(prefs: DesktopPlayerPreferences): string {
  if (prefs.mode !== 'external') {
    return 'Built-in Seamless Player';
  }
  const name = formatExternalPlayerName(prefs.externalPreset, prefs.externalExecutablePath);
  return `${name} (External)`;
}

export function mergeCatalogWithDetected(
  detected: readonly DetectedExternalPlayer[],
): CatalogPlayerEntry[] {
  const byPreset = new Map<string, DetectedExternalPlayer>();
  for (const item of detected) {
    byPreset.set(normalizePlayerPreset(item.preset), item);
  }

  return RECOMMENDED_PLAYERS_CATALOG.map((base) => {
    const hit = byPreset.get(base.preset);
    const installed = hit
      ? hit.installed !== undefined
        ? Boolean(hit.installed)
        : Boolean(hit.executablePath)
      : false;

    return {
      preset: base.preset,
      name: hit?.name || base.name,
      executablePath: hit?.executablePath || '',
      supportsIpcSync: hit?.supportsIpcSync ?? base.supportsIpcSync,
      installed,
      downloadUrl: hit?.downloadUrl || base.downloadUrl,
      description: hit?.description || base.description,
      category: hit?.category || base.category,
    };
  });
}

/**
 * Selects the highest-priority installed external player according to:
 * Jellyfin Desktop > VLC > PotPlayer > mpv > MPC-HC.
 */
export function pickBestInstalledExternalPlayer(
  detectedOrCatalog: readonly (DetectedExternalPlayer | CatalogPlayerEntry)[],
): CatalogPlayerEntry | null {
  const merged = mergeCatalogWithDetected(detectedOrCatalog);
  const installedByPreset = new Map<ExternalPlayerPreset, CatalogPlayerEntry>();

  for (const entry of merged) {
    if (entry.installed && entry.executablePath) {
      installedByPreset.set(entry.preset, entry);
    }
  }

  for (const preset of EXTERNAL_PLAYER_PRIORITY) {
    const hit = installedByPreset.get(preset);
    if (hit) return hit;
  }

  return null;
}
