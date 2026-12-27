import { generateDeviceId } from './connection';
import type {
  DesktopPlayerPreferences,
  SavedServerProfile,
  ServerProfileRole,
  StandaloneSession,
  SubtitleStylePreferences,
} from './types';

const STORAGE_KEY = 'onair_standalone_state_v1';

export interface PersistedStandaloneState {
  session: StandaloneSession | null;
  activeServerId: string | null;
  servers: SavedServerProfile[];
  playerPrefs: DesktopPlayerPreferences;
  subtitleStyle: SubtitleStylePreferences;
  playerSetupCompleted: boolean;
  deviceId: string;
}

export function defaultPlayerPreferences(): DesktopPlayerPreferences {
  return {
    mode: 'integrated',
    externalPreset: 'jmp',
    externalExecutablePath: '',
  };
}

export function defaultSubtitleStyle(): SubtitleStylePreferences {
  return {
    size: 'medium',
    color: 'white',
    background: 'outline',
    font: 'sans',
    bottomOffset: 'medium',
    borderStyle: 'medium',
    borderColor: 'black',
  };
}

export function getUserInitials(username: string): string {
  const parts = username
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

export function markPlayerSetupCompleted(
  state: PersistedStandaloneState,
  playerPrefs?: DesktopPlayerPreferences,
): PersistedStandaloneState {
  return {
    ...state,
    playerPrefs: playerPrefs ? { ...playerPrefs } : state.playerPrefs,
    playerSetupCompleted: true,
  };
}

/**
 * Generates a stable profile key (`${serverId}:${userId}` when available) so multiple
 * Jellyfin users on the SAME server AND users across different servers can all be saved
 * and switched independently.
 */
export function createServerProfileId(session: StandaloneSession, role: ServerProfileRole): string {
  const hostSlug = (session.localUrl || session.tailscaleUrl || session.activeUrl || 'server')
    .replace(/^https?:\/\//i, '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 32);
  const srv = (session.serverId || `${role}-${hostSlug}` || 'srv').trim();
  const usr = (session.userId || session.username || 'usr').trim();
  return `${srv}:${usr}`;
}

export function upsertServerProfile(
  servers: readonly SavedServerProfile[],
  profile: SavedServerProfile,
): SavedServerProfile[] {
  const normalizedTag = profile.primaryImageTag ?? profile.session.primaryImageTag ?? null;
  const normalizedProfile: SavedServerProfile = {
    ...profile,
    primaryImageTag: normalizedTag,
    session: {
      ...profile.session,
      primaryImageTag: normalizedTag,
    },
  };

  const existingIdx = servers.findIndex(
    (s) =>
      s.id === normalizedProfile.id ||
      (Boolean(s.session.serverId) &&
        Boolean(normalizedProfile.session.serverId) &&
        s.session.serverId === normalizedProfile.session.serverId &&
        s.session.userId === normalizedProfile.session.userId),
  );
  if (existingIdx >= 0) {
    const next = [...servers];
    next[existingIdx] = { ...normalizedProfile, id: servers[existingIdx].id };
    return next;
  }
  return [...servers, normalizedProfile];
}

export function removeServerProfile(
  servers: readonly SavedServerProfile[],
  profileId: string,
): SavedServerProfile[] {
  return servers.filter((s) => s.id !== profileId);
}

export function findServerProfile(
  servers: readonly SavedServerProfile[],
  profileId: string | null | undefined,
): SavedServerProfile | null {
  if (!profileId) return null;
  return servers.find((s) => s.id === profileId) ?? null;
}

export function normalizePersistedState(
  parsed: Partial<PersistedStandaloneState> | null | undefined,
): PersistedStandaloneState {
  const deviceId =
    parsed?.deviceId ||
    parsed?.session?.deviceId ||
    parsed?.servers?.[0]?.session?.deviceId ||
    generateDeviceId();

  let servers: SavedServerProfile[] = Array.isArray(parsed?.servers)
    ? parsed!.servers
        .filter((s): s is SavedServerProfile => Boolean(s && s.id && s.session))
        .map((s) => {
          const tag = s.primaryImageTag ?? s.session.primaryImageTag ?? null;
          return {
            ...s,
            primaryImageTag: tag,
            session: {
              ...s.session,
              primaryImageTag: tag,
            },
          };
        })
    : [];

  let activeServerId: string | null = parsed?.activeServerId ?? null;
  let session: StandaloneSession | null = parsed?.session ?? null;

  // Migrate legacy single-session storage seamlessly into a SavedServerProfile.
  if (session && servers.length === 0) {
    const role: ServerProfileRole = session.localUrl ? 'home' : 'remote';
    const migrated: SavedServerProfile = {
      id: createServerProfileId(session, role),
      label: session.serverName || (role === 'home' ? 'Home Server' : 'Remote Server'),
      role,
      primaryImageTag: session.primaryImageTag ?? null,
      session,
    };
    servers = [migrated];
    activeServerId = migrated.id;
  }

  // Ensure activeServerId and session stay synchronized.
  if (activeServerId) {
    const match = findServerProfile(servers, activeServerId);
    if (match) {
      session = match.session;
    } else if (servers.length > 0) {
      activeServerId = servers[0].id;
      session = servers[0].session;
    } else {
      activeServerId = null;
    }
  } else if (session && servers.length > 0) {
    const bySession = servers.find(
      (s) =>
        s.session.activeUrl === session!.activeUrl &&
        s.session.userId === session!.userId,
    );
    activeServerId = (bySession ?? servers[0]).id;
  }

  return {
    session,
    activeServerId,
    servers,
    playerPrefs: {
      ...defaultPlayerPreferences(),
      ...(parsed?.playerPrefs ?? {}),
    },
    subtitleStyle: {
      ...defaultSubtitleStyle(),
      ...(parsed?.subtitleStyle ?? {}),
    },
    playerSetupCompleted: Boolean(parsed?.playerSetupCompleted),
    deviceId,
  };
}

export async function loadPersistedState(): Promise<PersistedStandaloneState> {
  let raw: string | null = null;
  try {
    if (window.__onAirDesktop?.loadState) {
      raw = await window.__onAirDesktop.loadState();
    }
  } catch {
    // Fall back to localStorage.
  }

  if (!raw) {
    try {
      raw = window.localStorage.getItem(STORAGE_KEY);
    } catch {
      raw = null;
    }
  }

  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<PersistedStandaloneState>;
      return normalizePersistedState(parsed);
    } catch {
      // Corrupt state falls back cleanly.
    }
  }

  return normalizePersistedState(null);
}

export async function savePersistedState(state: PersistedStandaloneState): Promise<void> {
  const json = JSON.stringify(state);
  try {
    window.localStorage.setItem(STORAGE_KEY, json);
  } catch {
    // Ignore storage quota issues.
  }

  try {
    if (window.__onAirDesktop?.saveState) {
      await window.__onAirDesktop.saveState(json);
    }
  } catch {
    // Non-fatal fallback to localStorage.
  }
}
