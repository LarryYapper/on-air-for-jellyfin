import type {
  ConnectionKind,
  PublicJellyfinUser,
  ServerProtocol,
  ServerUrlParts,
  StandaloneSession,
  UserProfileInfo,
} from './types';

export const CLIENT_NAME = 'On Air Desktop';
export const CLIENT_VERSION = '2.10.0';
/**
 * Minimum Jellyfin server plugin version required by this client build.
 * Only bump this when a release introduces server-side API/DTO/scheduling changes
 * so pure client updates never nag users to restart Jellyfin.
 */
export const MIN_REQUIRED_SERVER_PLUGIN_VERSION = '2.10.0';
export const DEVICE_NAME = 'Windows PC';
export const DEFAULT_HTTP_PORT = '8096';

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
  primaryImageTag: string | null;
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

/**
 * Parses a Jellyfin server URL into structured picker parts.
 * Empty input defaults to `http://` with Jellyfin's default port `8096`.
 */
export function parseServerUrlParts(rawUrl: string): ServerUrlParts {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      protocol: 'http',
      host: '',
      port: DEFAULT_HTTP_PORT,
    };
  }

  const hasExplicitScheme = /^https?:\/\//i.test(trimmed);
  const normalized = normalizeServerUrl(trimmed);

  try {
    const parsed = new URL(normalized);
    const protocol: ServerProtocol = parsed.protocol === 'https:' ? 'https' : 'http';
    const pathname = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname.replace(/\/+$/, '') : '';
    const hostname = parsed.hostname.includes(':') && !parsed.hostname.startsWith('[')
      ? `[${parsed.hostname}]`
      : parsed.hostname;
    const host = `${hostname}${pathname}`;
    const port = parsed.port || (!hasExplicitScheme && protocol === 'http' ? DEFAULT_HTTP_PORT : '');
    return { protocol, host, port };
  } catch {
    const schemeMatch = trimmed.match(/^(https?):\/\/(.*)$/i);
    const protocol: ServerProtocol =
      schemeMatch?.[1]?.toLowerCase() === 'https' ? 'https' : 'http';
    const rest = (schemeMatch ? schemeMatch[2] : trimmed).replace(/\/+$/, '');
    const slashIdx = rest.indexOf('/');
    const authority = slashIdx >= 0 ? rest.slice(0, slashIdx) : rest;
    const pathPart = slashIdx >= 0 ? rest.slice(slashIdx) : '';

    const portMatch = authority.match(/^(.*):(\d{1,5})$/);
    if (portMatch) {
      return {
        protocol,
        host: `${portMatch[1]}${pathPart}`,
        port: portMatch[2],
      };
    }

    return {
      protocol,
      host: rest,
      port: !hasExplicitScheme && protocol === 'http' ? DEFAULT_HTTP_PORT : '',
    };
  }
}

/**
 * Composes a normalized Jellyfin URL from structured picker fields.
 * - Defaults to port `8096` for `http` when `port` is omitted (`undefined`).
 * - Leaves port blank/optional for `https` when `port` is omitted or empty.
 * - Gracefully handles users pasting a full URL or `host:port` into the host field.
 */
export function composeServerUrl(
  protocol: ServerProtocol,
  hostRaw: string,
  portRaw?: string,
): string {
  const trimmedHost = hostRaw.trim();
  if (!trimmedHost) return '';

  let effectiveProtocol: ServerProtocol = protocol === 'https' ? 'https' : 'http';
  let working = trimmedHost;
  const schemeMatch = working.match(/^(https?):\/\/(.*)$/i);
  if (schemeMatch) {
    effectiveProtocol = schemeMatch[1].toLowerCase() === 'https' ? 'https' : 'http';
    working = schemeMatch[2];
  }

  working = working.replace(/\/+$/, '');
  if (!working) return '';

  const slashIdx = working.indexOf('/');
  let authority = slashIdx >= 0 ? working.slice(0, slashIdx) : working;
  const pathPart = slashIdx >= 0 ? working.slice(slashIdx) : '';

  let inlinePort = '';
  if (authority.startsWith('[')) {
    const bracketEnd = authority.indexOf(']');
    if (bracketEnd > 0) {
      const afterBracket = authority.slice(bracketEnd + 1);
      const pm = afterBracket.match(/^:(\d{1,5})$/);
      if (pm) {
        inlinePort = pm[1];
        authority = authority.slice(0, bracketEnd + 1);
      }
    }
  } else {
    const colonCount = (authority.match(/:/g) ?? []).length;
    if (colonCount === 1) {
      const pm = authority.match(/^(.+):(\d{1,5})$/);
      if (pm) {
        authority = pm[1];
        inlinePort = pm[2];
      }
    } else if (colonCount > 1) {
      authority = `[${authority}]`;
    }
  }

  const sanitizedExplicitPort =
    portRaw === undefined ? undefined : portRaw.trim().replace(/[^0-9]/g, '');

  let finalPort = '';
  if (sanitizedExplicitPort !== undefined) {
    finalPort = sanitizedExplicitPort || inlinePort;
  } else if (inlinePort) {
    finalPort = inlinePort;
  } else if (effectiveProtocol === 'http') {
    finalPort = DEFAULT_HTTP_PORT;
  }

  const portSuffix = finalPort ? `:${finalPort}` : '';
  return `${effectiveProtocol}://${authority}${portSuffix}${pathPart}`.replace(/\/+$/, '');
}

export function buildUserAvatarUrl(
  baseUrl: string,
  userId: string,
  primaryImageTag?: string | null,
  fillWidth = 120,
): string | null {
  const tag = primaryImageTag?.trim();
  const uid = userId.trim();
  if (!tag || !uid) return null;
  // Allow inline data-URIs in offline preview mode.
  if (tag.startsWith('data:image/')) {
    return tag;
  }
  const url = normalizeServerUrl(baseUrl);
  if (!url) return null;
  return `${url}/Users/${encodeURIComponent(uid)}/Images/Primary?tag=${encodeURIComponent(tag)}&fillWidth=${fillWidth}&quality=90`;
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

export async function fetchUserProfileInfo(
  baseUrl: string,
  userId: string,
  token: string,
  deviceId: string,
  timeoutMs = 3500,
): Promise<UserProfileInfo> {
  const url = normalizeServerUrl(baseUrl);
  if (!url || !userId) {
    throw new Error('Missing server URL or user ID.');
  }

  const res = await fetchWithTimeout(
    `${url}/Users/${encodeURIComponent(userId)}`,
    {
      headers: {
        Accept: 'application/json',
        Authorization: buildJellyfinAuthHeader(deviceId, token),
        'X-Emby-Token': token,
      },
    },
    timeoutMs,
  );
  if (!res.ok) {
    throw new Error(`Could not fetch user profile (HTTP ${res.status}).`);
  }
  const data = (await res.json()) as { Name?: string; PrimaryImageTag?: string | null };
  return {
    name: data.Name ?? '',
    primaryImageTag: data.PrimaryImageTag ?? null,
  };
}

export async function fetchPublicUsers(
  baseUrl: string,
  timeoutMs = 3000,
): Promise<PublicJellyfinUser[]> {
  const url = normalizeServerUrl(baseUrl);
  if (!url) return [];

  try {
    const res = await fetchWithTimeout(
      `${url}/Users/Public`,
      { headers: { Accept: 'application/json' } },
      timeoutMs,
    );
    if (!res.ok) return [];
    const data = (await res.json()) as Array<{
      Id?: string;
      Name?: string;
      PrimaryImageTag?: string | null;
      HasPassword?: boolean;
    }>;
    if (!Array.isArray(data)) return [];
    return data
      .filter((u) => Boolean(u?.Id && u?.Name))
      .map((u) => ({
        id: u.Id!,
        name: u.Name!,
        primaryImageTag: u.PrimaryImageTag ?? null,
        hasPassword: Boolean(u.HasPassword),
      }));
  } catch {
    return [];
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
  localTimeoutMs = 2400,
  tailscaleTimeoutMs = 4500,
): Promise<ResolvedServerEndpoint> {
  const localUrl = normalizeServerUrl(localUrlRaw);
  const tailscaleUrl = normalizeServerUrl(tailscaleUrlRaw);

  if (!localUrl && !tailscaleUrl) {
    throw new Error('Enter at least a Home (Local LAN) or Remote (Tailscale / Public) Jellyfin server URL.');
  }

  if (localUrl) {
    const localProbe = await probeServerInfo(localUrl, localTimeoutMs);
    if (localProbe.ok) {
      return {
        activeUrl: localProbe.url,
        kind: 'local',
        info: localProbe.info,
      };
    }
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
  }

  const friendlyMessage =
    localUrl && tailscaleUrl
      ? "Can't reach your Jellyfin server right now. Check your Wi-Fi or Tailscale connection and make sure Jellyfin is running."
      : localUrl
        ? "Can't reach your Home Jellyfin server. Make sure you're on your home network and Jellyfin is running."
        : "Can't reach your Remote Jellyfin server. Check your internet or Tailscale connection and make sure Jellyfin is running.";
  throw new Error(friendlyMessage);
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
    User?: { Id?: string; Name?: string; PrimaryImageTag?: string | null };
  };

  if (!body.AccessToken || !body.User?.Id) {
    throw new Error('Unexpected authentication response from Jellyfin.');
  }

  return {
    userId: body.User.Id,
    username: body.User.Name ?? username,
    accessToken: body.AccessToken,
    serverId: body.ServerId ?? '',
    primaryImageTag: body.User.PrimaryImageTag ?? null,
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
    User?: { Id?: string; Name?: string; PrimaryImageTag?: string | null };
  };
  if (!body.AccessToken || !body.User?.Id) {
    throw new Error('Quick Connect completed without a valid token.');
  }
  return {
    userId: body.User.Id,
    username: body.User.Name ?? 'Jellyfin User',
    accessToken: body.AccessToken,
    serverId: body.ServerId ?? '',
    primaryImageTag: body.User.PrimaryImageTag ?? null,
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
