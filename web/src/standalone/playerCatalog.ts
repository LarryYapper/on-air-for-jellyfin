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
 * Priority order for automatic external player selection in the Windows Setup Wizard:
 * mpv (IPC resume sync) > PotPlayer > VLC > MPC-HC > Jellyfin Media Player.
 */
export const EXTERNAL_PLAYER_PRIORITY: readonly ExternalPlayerPreset[] = [
  'mpv',
  'potplayer',
  'vlc',
  'mpchc',
  'jmp',
];

export const RECOMMENDED_PLAYERS_CATALOG: ReadonlyArray<
  Omit<CatalogPlayerEntry, 'executablePath' | 'installed'>
> = [
  {
    preset: 'mpv',
    name: 'mpv',
    supportsIpcSync: true,
    downloadUrl: 'https://mpv.io/installation/',
    description:
      'Best overall external player — ultra-lightweight Direct Play for 4K/HDR/MKV with automatic Jellyfin watch-progress & resume sync via IPC.',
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
    preset: 'vlc',
    name: 'VLC Media Player',
    supportsIpcSync: false,
    downloadUrl: 'https://www.videolan.org/vlc/',
    description:
      'Popular universal media player supporting virtually every video, audio, and subtitle format out of the box.',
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
  {
    preset: 'jmp',
    name: 'Jellyfin Media Player',
    supportsIpcSync: false,
    downloadUrl: 'https://github.com/jellyfin/jellyfin-media-player/releases',
    description:
      'Official Jellyfin desktop client with built-in mpv playback and native Jellyfin sync. Opens directly into the Jellyfin app.',
    category: 'client',
  },
];

export function normalizePlayerPreset(raw: string): ExternalPlayerPreset {
  const lower = raw.trim().toLowerCase();
  if (lower === 'mpv') return 'mpv';
  if (lower === 'jmp' || lower === 'jellyfin' || lower === 'jellyfin-media-player') return 'jmp';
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
 * mpv > PotPlayer > VLC > MPC-HC > Jellyfin Media Player.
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
