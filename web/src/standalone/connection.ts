import type { ConnectionKind, StandaloneSession } from './types';

export const CLIENT_NAME = 'On Air Desktop';
export const CLIENT_VERSION = '2.0.0';
export const DEVICE_NAME = 'Windows PC';

export interface ServerPublicInfo {
  id: string;
  serverName: string;
  version: string;
}

export interface ResolvedServerEndpoint {
  activeUrl: string;
  kind: ConnectionKind;
  info: ServerPublicInfo;
}

export interface AuthResult {
  userId: string;
  username: string;
  accessToken: string;
  serverId: string;
}

export interface QuickConnectInitResult {
  secret: string;
  code: string;
}

export function normalizeServerUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

export function generateDeviceId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `onair-win-${crypto.randomUUID()}`;
  }
  return `onair-win-${Math.random().toString(36).slice(2)}-${Date.now().toString(36)}`;
}

export function buildJellyfinAuthHeader(deviceId: string, token?: string): string {
  const parts = [
    `Client="${CLIENT_NAME}"`,
    `Device="${DEVICE_NAME}"`,
    `DeviceId="${deviceId}"`,
    `Version="${CLIENT_VERSION}"`,
  ];
  if (token) {
    parts.push(`Token="${token}"`);
  }
  return `MediaBrowser ${parts.join(', ')}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function probeServerInfo(
  rawUrl: string,
  timeoutMs = 1800,
): Promise<{ ok: true; url: string; info: ServerPublicInfo } | { ok: false; error: string }> {
  const url = normalizeServerUrl(rawUrl);
  if (!url) {
    return { ok: false, error: 'Empty server URL.' };
  }

  try {
    const res = await fetchWithTimeout(
      `${url}/System/Info/Public`,
      { headers: { Accept: 'application/json' } },
      timeoutMs,
    );
    if (!res.ok) {
      return { ok: false, error: `Server responded with HTTP ${res.status}` };
    }
    const data = (await res.json()) as { Id?: string; ServerName?: string; Version?: string };
    return {
      ok: true,
      url,
      info: {
        id: data.Id ?? '',
        serverName: data.ServerName ?? 'Jellyfin Server',
        version: data.Version ?? '',
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Connection failed';
    return { ok: false, error: msg };
  }
}

export async function resolveBestServerUrl(
  localUrlRaw: string,
  tailscaleUrlRaw: string,
  localTimeoutMs = 1600,
  tailscaleTimeoutMs = 4500,
): Promise<ResolvedServerEndpoint> {
  const localUrl = normalizeServerUrl(localUrlRaw);
  const tailscaleUrl = normalizeServerUrl(tailscaleUrlRaw);

  if (!localUrl && !tailscaleUrl) {
    throw new Error('Enter at least a Local LAN or Tailscale Jellyfin server URL.');
  }

  let lastError = 'Could not reach Jellyfin server.';

  if (localUrl) {
    const localProbe = await probeServerInfo(localUrl, localTimeoutMs);
    if (localProbe.ok) {
      return {
        activeUrl: localProbe.url,
        kind: 'local',
        info: localProbe.info,
      };
    }
    lastError = `Local (${localUrl}): ${localProbe.error}`;
  }

  if (tailscaleUrl) {
    const tsProbe = await probeServerInfo(tailscaleUrl, tailscaleTimeoutMs);
    if (tsProbe.ok) {
      return {
        activeUrl: tsProbe.url,
        kind: 'tailscale',
        info: tsProbe.info,
      };
    }
    lastError = localUrl
      ? `Local unreachable and Tailscale (${tailscaleUrl}) failed: ${tsProbe.error}`
      : `Tailscale (${tailscaleUrl}): ${tsProbe.error}`;
  }

  throw new Error(lastError);
}

export async function authenticateByName(
  baseUrl: string,
  username: string,
  password: string,
  deviceId: string,
): Promise<AuthResult> {
  const url = normalizeServerUrl(baseUrl);
  const res = await fetch(`${url}/Users/AuthenticateByName`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: buildJellyfinAuthHeader(deviceId),
    },
    body: JSON.stringify({ Username: username, Pw: password }),
  });

  if (!res.ok) {
    throw new Error(res.status === 401 ? 'Invalid username or password.' : `Sign-in failed (HTTP ${res.status}).`);
  }

  const body = (await res.json()) as {
    AccessToken?: string;
    ServerId?: string;
    User?: { Id?: string; Name?: string };
  };

  if (!body.AccessToken || !body.User?.Id) {
    throw new Error('Unexpected authentication response from Jellyfin.');
  }

  return {
    userId: body.User.Id,
    username: body.User.Name ?? username,
    accessToken: body.AccessToken,
    serverId: body.ServerId ?? '',
  };
}

export async function initiateQuickConnect(
  baseUrl: string,
  deviceId: string,
): Promise<QuickConnectInitResult> {
  const url = normalizeServerUrl(baseUrl);
  const res = await fetch(`${url}/QuickConnect/Initiate`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      Authorization: buildJellyfinAuthHeader(deviceId),
    },
  });

  if (!res.ok) {
    throw new Error(
      res.status === 401 || res.status === 403
        ? 'Quick Connect is disabled on this Jellyfin server.'
        : `Quick Connect failed (HTTP ${res.status}).`,
    );
  }

  const body = (await res.json()) as { Secret?: string; Code?: string };
  if (!body.Secret || !body.Code) {
    throw new Error('Quick Connect did not return a pairing code.');
  }

  return { secret: body.Secret, code: body.Code };
}

export async function pollQuickConnect(
  baseUrl: string,
  secret: string,
  deviceId: string,
): Promise<{ authenticated: boolean }> {
  const url = normalizeServerUrl(baseUrl);
  const res = await fetch(`${url}/QuickConnect/Connect?secret=${encodeURIComponent(secret)}`, {
    headers: {
      Accept: 'application/json',
      Authorization: buildJellyfinAuthHeader(deviceId),
    },
  });
  if (!res.ok) {
    return { authenticated: false };
  }
  const body = (await res.json()) as { Authenticated?: boolean };
  return { authenticated: Boolean(body.Authenticated) };
}

export async function authenticateWithQuickConnect(
  baseUrl: string,
  secret: string,
  deviceId: string,
): Promise<AuthResult> {
  const url = normalizeServerUrl(baseUrl);
  const res = await fetch(`${url}/Users/AuthenticateWithQuickConnect`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: buildJellyfinAuthHeader(deviceId),
    },
    body: JSON.stringify({ Secret: secret }),
  });
  if (!res.ok) {
    throw new Error(`Quick Connect exchange failed (HTTP ${res.status}).`);
  }
  const body = (await res.json()) as {
    AccessToken?: string;
    ServerId?: string;
    User?: { Id?: string; Name?: string };
  };
  if (!body.AccessToken || !body.User?.Id) {
    throw new Error('Quick Connect completed without a valid token.');
  }
  return {
    userId: body.User.Id,
    username: body.User.Name ?? 'Jellyfin User',
    accessToken: body.AccessToken,
    serverId: body.ServerId ?? '',
  };
}

export function installWindowApiClient(session: StandaloneSession | null): void {
  if (!session) {
    window.ApiClient = undefined;
    return;
  }

  window.ApiClient = {
    serverAddress: () => session.activeUrl,
    accessToken: () => session.accessToken,
    getCurrentUserId: () => session.userId,
    serverId: () => session.serverId,
  };
}
