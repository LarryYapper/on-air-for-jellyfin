export const GITHUB_LATEST_RELEASE_URL =
  'https://api.github.com/repos/LarryYapper/on-air-for-jellyfin/releases/latest';
export const FALLBACK_APP_VERSION = '2.10.0';

export interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

interface GitHubReleaseResponse {
  tag_name?: string;
  name?: string;
  html_url?: string;
  body?: string;
  published_at?: string;
  assets?: GitHubReleaseAsset[];
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  hasUpdate: boolean;
  releaseUrl: string;
  releaseName: string;
  releaseNotes: string;
  publishedAt: string;
  downloadUrl: string | null;
  fileName: string | null;
  isInstallerExe: boolean;
  /** Minimum Jellyfin server plugin version declared by the release notes, if any. */
  minServerPluginVersion: string | null;
}

export interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string;
}

export function parseSemver(raw: string): ParsedSemver | null {
  const cleaned = raw.trim().replace(/^v/i, '');
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/);
  if (!match) return null;
  return {
    major: parseInt(match[1], 10),
    minor: match[2] ? parseInt(match[2], 10) : 0,
    patch: match[3] ? parseInt(match[3], 10) : 0,
    prerelease: match[4] ?? '',
  };
}

/**
 * Compares two semver strings (accepting optional leading `v`).
 * Returns `1` if `a > b`, `-1` if `a < b`, or `0` if equal.
 */
export function compareSemver(a: string, b: string): number {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  // Release without prerelease tag is newer than a prerelease of the same version.
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

export function isNewerVersion(latest: string, current: string): boolean {
  return compareSemver(latest, current) > 0;
}

/**
 * Extracts an optional minimum required Jellyfin server plugin version from GitHub release notes.
 * Supports either an HTML comment marker (`<!-- onair:min-server-plugin=2.8.0 -->`) or a plain
 * line (`Min-Server-Plugin: 2.8.0`). Returns null when a release is client-only.
 */
export function parseMinServerPluginVersion(releaseNotes: string): string | null {
  if (!releaseNotes) return null;
  const commentMatch = releaseNotes.match(
    /<!--\s*onair:min-server-plugin\s*=\s*v?(\d+\.\d+(?:\.\d+)?)\s*-->/i,
  );
  if (commentMatch?.[1]) return commentMatch[1];

  const plainMatch = releaseNotes.match(
    /min[- ]server[- ]plugin(?:\s+version)?\s*[:=]\s*v?(\d+\.\d+(?:\.\d+)?)/i,
  );
  return plainMatch?.[1] ?? null;
}

/**
 * Returns true ONLY when the installed Jellyfin server plugin is strictly older than
 * [requiredMinVersion]. Returns false when no minimum is specified or the server already meets it.
 */
export function needsServerPluginUpdate(
  requiredMinVersion: string | null | undefined,
  installedServerVersion: string | null | undefined,
): boolean {
  if (!requiredMinVersion || !installedServerVersion) return false;
  return compareSemver(requiredMinVersion, installedServerVersion) > 0;
}

export function selectWindowsUpdateAsset(
  assets: readonly GitHubReleaseAsset[],
): GitHubReleaseAsset | null {
  if (!assets.length) return null;

  const exactExe = assets.find((a) => /^OnAir-Setup-x64\.exe$/i.test(a.name));
  if (exactExe) return exactExe;

  const anySetupExe = assets.find((a) => /onair.*setup.*\.exe$/i.test(a.name));
  if (anySetupExe) return anySetupExe;

  const anyExe = assets.find((a) => /\.exe$/i.test(a.name));
  if (anyExe) return anyExe;

  const exactZip = assets.find((a) => /^OnAir-Windows-x64\.zip$/i.test(a.name));
  if (exactZip) return exactZip;

  const anyWinZip = assets.find((a) => /onair.*win.*\.zip$/i.test(a.name));
  if (anyWinZip) return anyWinZip;

  return null;
}

export async function getCurrentAppVersion(): Promise<string> {
  try {
    const res = await window.__onAirDesktop?.getAppVersion?.();
    if (res?.version && res.version.trim()) {
      return res.version.trim().replace(/^v/i, '');
    }
  } catch {
    // Fall back when running in a browser or older host.
  }
  return FALLBACK_APP_VERSION;
}

export async function checkForAppUpdate(
  currentVersionOverride?: string,
): Promise<UpdateCheckResult> {
  const currentVersion = (
    currentVersionOverride ?? (await getCurrentAppVersion())
  ).replace(/^v/i, '');

  const res = await fetch(GITHUB_LATEST_RELEASE_URL, {
    headers: {
      Accept: 'application/vnd.github+json',
    },
  });
  if (!res.ok) {
    throw new Error(`Update check failed (HTTP ${res.status}).`);
  }

  const data = (await res.json()) as GitHubReleaseResponse;
  const rawTag = (data.tag_name ?? '').trim();
  const latestVersion = rawTag.replace(/^v/i, '') || currentVersion;
  const asset = selectWindowsUpdateAsset(data.assets ?? []);

  const releaseNotes = (data.body ?? '').trim();

  return {
    currentVersion,
    latestVersion,
    hasUpdate: isNewerVersion(latestVersion, currentVersion),
    releaseUrl:
      data.html_url ||
      'https://github.com/LarryYapper/on-air-for-jellyfin/releases/latest',
    releaseName: data.name || `On Air v${latestVersion}`,
    releaseNotes,
    publishedAt: data.published_at ?? '',
    downloadUrl: asset?.browser_download_url ?? null,
    fileName: asset?.name ?? null,
    isInstallerExe: Boolean(asset?.name && /\.exe$/i.test(asset.name)),
    minServerPluginVersion: parseMinServerPluginVersion(releaseNotes),
  };
}

export async function openExternalLink(url: string): Promise<void> {
  if (!/^https?:\/\//i.test(url)) return;
  if (window.__onAirDesktop?.openExternalUrl) {
    try {
      await window.__onAirDesktop.openExternalUrl(url);
      return;
    } catch {
      // Fall back to window.open.
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}
