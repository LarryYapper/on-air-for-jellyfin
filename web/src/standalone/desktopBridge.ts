import type {
  DesktopHostBridge,
  DetectedExternalPlayer,
  ExternalLaunchRequest,
  ExternalPlaybackStoppedEvent,
} from './types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (reason?: unknown) => void;
}

interface IncomingHostMessage {
  type?: string;
  requestId?: string;
  ok?: boolean;
  result?: unknown;
  error?: string;
  event?: string;
  payload?: unknown;
}

/**
 * Installs window.__onAirDesktop when running inside the native C# WebView2 host.
 * Safe no-op in plain browsers (falls back to localStorage + integrated player).
 */
export function initDesktopHostBridge(): DesktopHostBridge | null {
  if (window.__onAirDesktop) {
    return window.__onAirDesktop;
  }

  const webview = window.chrome?.webview;
  if (!webview) {
    return null;
  }

  let seq = 1;
  const pending = new Map<string, PendingCall>();
  const stoppedListeners = new Set<(evt: ExternalPlaybackStoppedEvent) => void>();

  webview.addEventListener('message', (ev) => {
    let msg: IncomingHostMessage;
    try {
      msg = typeof ev.data === 'string' ? (JSON.parse(ev.data) as IncomingHostMessage) : (ev.data as IncomingHostMessage);
    } catch {
      return;
    }

    if (msg.type === 'response' && msg.requestId) {
      const entry = pending.get(msg.requestId);
      if (!entry) return;
      pending.delete(msg.requestId);
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error || 'Desktop host call failed.'));
      }
      return;
    }

    if (msg.type === 'event' && msg.event === 'externalPlaybackStopped' && msg.payload) {
      const payload = msg.payload as ExternalPlaybackStoppedEvent;
      for (const listener of stoppedListeners) {
        try {
          listener(payload);
        } catch {
          // Isolate listener errors.
        }
      }
    }
  });

  function invoke<T>(action: string, payload?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const requestId = `req-${seq++}-${Date.now()}`;
      pending.set(requestId, {
        resolve: (v) => resolve(v as T),
        reject,
      });
      webview!.postMessage({ type: 'request', requestId, action, payload });
    });
  }

  const bridge: DesktopHostBridge = {
    isNativeDesktop: true,
    loadState: () => invoke<string | null>('loadState'),
    saveState: (json: string) => invoke<void>('saveState', { json }),
    detectExternalPlayers: () => invoke<DetectedExternalPlayer[]>('detectExternalPlayers'),
    browseForPlayerExecutable: () => invoke<string | null>('browseForPlayerExecutable'),
    launchExternalPlayer: (request: ExternalLaunchRequest) =>
      invoke<{ started: boolean; error?: string; ipcTracked?: boolean }>('launchExternalPlayer', request),
    onExternalPlaybackStopped: (handler) => {
      stoppedListeners.add(handler);
      return () => {
        stoppedListeners.delete(handler);
      };
    },
  };

  window.__onAirDesktop = bridge;
  return bridge;
}
