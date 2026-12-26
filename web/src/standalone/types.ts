export type ConnectionKind = 'local' | 'tailscale';

export interface StandaloneSession {
  localUrl: string;
  tailscaleUrl: string;
  activeUrl: string;
  connectionKind: ConnectionKind;
  serverId: string;
  serverName: string;
  userId: string;
  username: string;
  accessToken: string;
  deviceId: string;
}

export type DesktopPlayerMode = 'integrated' | 'external';
export type ExternalPlayerPreset = 'mpv' | 'vlc' | 'potplayer' | 'mpchc' | 'custom';

export interface DetectedExternalPlayer {
  preset: ExternalPlayerPreset;
  name: string;
  executablePath: string;
  supportsIpcSync: boolean;
}

export interface DesktopPlayerPreferences {
  mode: DesktopPlayerMode;
  externalPreset: ExternalPlayerPreset;
  externalExecutablePath: string;
}

export interface ExternalLaunchRequest {
  itemId: string;
  title: string;
  streamUrl: string;
  startPositionSeconds: number;
  durationSeconds: number;
  preset: ExternalPlayerPreset;
  executablePath: string;
  subtitleUrls: Array<{ label: string; language: string; url: string }>;
}

export interface ExternalPlaybackStoppedEvent {
  itemId: string;
  positionSeconds: number;
  durationSeconds: number;
  completed: boolean;
  ipcTracked: boolean;
}

export interface DesktopHostBridge {
  readonly isNativeDesktop: boolean;
  loadState(): Promise<string | null>;
  saveState(json: string): Promise<void>;
  detectExternalPlayers(): Promise<DetectedExternalPlayer[]>;
  browseForPlayerExecutable(): Promise<string | null>;
  launchExternalPlayer(request: ExternalLaunchRequest): Promise<{ started: boolean; error?: string; ipcTracked?: boolean }>;
  onExternalPlaybackStopped?(handler: (evt: ExternalPlaybackStoppedEvent) => void): () => void;
}

declare global {
  interface Window {
    __onAirDesktop?: DesktopHostBridge;
    chrome?: {
      webview?: {
        postMessage: (message: unknown) => void;
        addEventListener: (type: 'message', listener: (ev: { data: unknown }) => void) => void;
        removeEventListener: (type: 'message', listener: (ev: { data: unknown }) => void) => void;
      };
    };
  }
}
