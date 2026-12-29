export type ConnectionKind = 'local' | 'tailscale';

export type ServerProtocol = 'http' | 'https';

export interface ServerUrlParts {
  protocol: ServerProtocol;
  host: string;
  port: string;
}

export type ServerProfileRole = 'home' | 'remote' | 'custom';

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
  primaryImageTag?: string | null;
}

export interface SavedServerProfile {
  id: string;
  label: string;
  role: ServerProfileRole;
  primaryImageTag?: string | null;
  session: StandaloneSession;
}

export interface PublicJellyfinUser {
  id: string;
  name: string;
  primaryImageTag: string | null;
  hasPassword: boolean;
}

export interface UserProfileInfo {
  name: string;
  primaryImageTag: string | null;
}

export type DesktopPlayerMode = 'integrated' | 'external';
export type ExternalPlayerPreset =
  | 'mpv'
  | 'jmp'
  | 'jellyfin-media-player'
  | 'vlc'
  | 'potplayer'
  | 'mpchc'
  | 'custom';

export interface DetectedExternalPlayer {
  preset: ExternalPlayerPreset | string;
  name: string;
  executablePath: string;
  supportsIpcSync: boolean;
  installed?: boolean;
  downloadUrl?: string;
  description?: string;
  category?: 'client' | 'player';
}

export interface DesktopPlayerPreferences {
  mode: DesktopPlayerMode;
  externalPreset: ExternalPlayerPreset;
  externalExecutablePath: string;
}

export type SubtitleFontSize = 'small' | 'medium' | 'large' | 'xlarge';
export type SubtitleColor = 'white' | 'cream' | 'yellow';
export type SubtitleBackground = 'outline' | 'translucent' | 'solid';
export type SubtitleFontFamily = 'sans' | 'serif';
export type SubtitleBottomOffset = 'low' | 'medium' | 'high';
export type SubtitleBorderStyle = 'none' | 'thin' | 'medium' | 'thick';
export type SubtitleBorderColor = 'black' | 'dark' | 'none';

export interface SubtitleStylePreferences {
  size: SubtitleFontSize;
  color: SubtitleColor;
  background: SubtitleBackground;
  font: SubtitleFontFamily;
  bottomOffset: SubtitleBottomOffset;
  borderStyle: SubtitleBorderStyle;
  borderColor: SubtitleBorderColor;
}

export interface DiscoveredJellyfinServer {
  id: string;
  name: string;
  address: string;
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
  preferredAudioLanguage?: string;
  preferredSubtitleLanguage?: string;
}

export interface ExternalPlaybackStoppedEvent {
  itemId: string;
  positionSeconds: number;
  durationSeconds: number;
  completed: boolean;
  ipcTracked: boolean;
}

export interface UpdateDownloadRequest {
  downloadUrl: string;
  fileName: string;
  version: string;
}

export interface UpdateDownloadProgressEvent {
  percent: number;
  status: string;
}

export interface PictureInPictureResult {
  enabled: boolean;
  aspectRatio: number;
}

export interface DesktopHostBridge {
  readonly isNativeDesktop: boolean;
  loadState(): Promise<string | null>;
  saveState(json: string): Promise<void>;
  discoverLocalServers(): Promise<DiscoveredJellyfinServer[]>;
  detectExternalPlayers(): Promise<DetectedExternalPlayer[]>;
  browseForPlayerExecutable(): Promise<string | null>;
  launchExternalPlayer(
    request: ExternalLaunchRequest,
  ): Promise<{ started: boolean; error?: string; ipcTracked?: boolean }>;
  setFullscreen(fullscreen: boolean): Promise<{ fullscreen: boolean }>;
  setPictureInPicture(enabled: boolean, aspectRatio?: number): Promise<PictureInPictureResult>;
  startWindowDrag(): Promise<void>;
  getAppVersion(): Promise<{ version: string }>;
  openExternalUrl(url: string): Promise<void>;
  downloadAndInstallUpdate(
    req: UpdateDownloadRequest,
  ): Promise<{ started: boolean; error?: string }>;
  onExternalPlaybackStopped?(handler: (evt: ExternalPlaybackStoppedEvent) => void): () => void;
  onUpdateDownloadProgress?(handler: (evt: UpdateDownloadProgressEvent) => void): () => void;
  onFullscreenChanged?(handler: (evt: { fullscreen: boolean }) => void): () => void;
  onPipChanged?(handler: (evt: { enabled: boolean }) => void): () => void;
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
