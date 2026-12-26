import { generateDeviceId } from './connection';
import type { DesktopPlayerPreferences, StandaloneSession } from './types';

const STORAGE_KEY = 'onair_standalone_state_v1';

export interface PersistedStandaloneState {
  session: StandaloneSession | null;
  playerPrefs: DesktopPlayerPreferences;
  deviceId: string;
}

export function defaultPlayerPreferences(): DesktopPlayerPreferences {
  return {
    mode: 'integrated',
    externalPreset: 'mpv',
    externalExecutablePath: '',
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
      const deviceId = parsed.deviceId || parsed.session?.deviceId || generateDeviceId();
      return {
        session: parsed.session ?? null,
        playerPrefs: {
          ...defaultPlayerPreferences(),
          ...(parsed.playerPrefs ?? {}),
        },
        deviceId,
      };
    } catch {
      // Corrupt state falls back cleanly.
    }
  }

  return {
    session: null,
    playerPrefs: defaultPlayerPreferences(),
    deviceId: generateDeviceId(),
  };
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
