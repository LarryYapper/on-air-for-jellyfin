import { el, ICONS } from '../ui/dom';
import { createUserAvatarElement } from './avatar';
import {
  authenticateByName,
  authenticateWithQuickConnect,
  fetchPublicUsers,
  initiateQuickConnect,
  pollQuickConnect,
  resolveBestServerUrl,
} from './connection';
import type {
  DiscoveredJellyfinServer,
  PublicJellyfinUser,
  SavedServerProfile,
  ServerProfileRole,
  StandaloneSession,
} from './types';
import { createServerUrlPicker } from './urlPicker';

export interface LoginAuthenticatedPayload {
  session: StandaloneSession;
  role: ServerProfileRole;
  label: string;
}

export interface LoginViewOptions {
  deviceId: string;
  initialLocalUrl?: string;
  initialTailscaleUrl?: string;
  initialRole?: ServerProfileRole;
  initialLabel?: string;
  mode?: 'signIn' | 'addUser' | 'addServer';
  savedServers?: SavedServerProfile[];
  allowCancel?: boolean;
  discoverServersOverride?: () => Promise<DiscoveredJellyfinServer[]>;
  fetchPublicUsersOverride?: (baseUrl: string) => Promise<PublicJellyfinUser[]>;
  onCancel?: () => void;
  onSelectSavedServer?: (profileId: string) => void;
  onAuthenticated: (payload: LoginAuthenticatedPayload) => void;
}

export function renderLoginView(container: HTMLElement, options: LoginViewOptions): () => void {
  container.replaceChildren();

  let authMode: 'password' | 'quickConnect' = 'password';
  let selectedRole: ServerProfileRole = options.initialRole ?? 'home';
  let pollTimer: number | null = null;
  let publicUsersDebounce: number | null = null;
  let activeSecret: string | null = null;
  let activeQcBaseUrl: string | null = null;
  let disposed = false;

  const stopPolling = () => {
    disposed = true;
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    if (publicUsersDebounce !== null) {
      window.clearTimeout(publicUsersDebounce);
      publicUsersDebounce = null;
    }
    activeSecret = null;
    activeQcBaseUrl = null;
  };

  const main = el('main', 'onair-login-page');
  const card = el('section', 'onair-login-card');

  if (options.allowCancel && options.onCancel) {
    const topActionRow = el('div', 'onair-login-back-row');
    const backBtn = el('button', 'onair-link-btn onair-login-back-btn');
    backBtn.type = 'button';
    backBtn.append(ICONS.arrowLeft(14), el('span', '', 'Back to On Air'));
    backBtn.addEventListener('click', () => {
      stopPolling();
      options.onCancel?.();
    });
    topActionRow.appendChild(backBtn);
    card.appendChild(topActionRow);
  }

  const brand = el('div', 'onair-login-brand');
  const lamp = el('span', 'onair-lamp');
  lamp.setAttribute('aria-hidden', 'true');
  const heading = el('h1', 'onair-login-title');
  heading.append(lamp, el('span', 'onair-home-title-text', 'On Air'));
  const subCopy =
    options.mode === 'addUser'
      ? 'Sign in with another Jellyfin user profile on this server (or pick one below).'
      : options.allowCancel
        ? 'Add a Home (Local LAN) or Remote (Tailscale / Public) Jellyfin server profile.'
        : 'Connect to your Jellyfin server over Local LAN, Tailscale, or public HTTPS.';
  brand.append(heading, el('p', 'onair-login-sub', subCopy));

  // Quick-switch existing saved user profiles with circular Jellyfin avatars
  if (options.savedServers && options.savedServers.length > 0 && options.onSelectSavedServer) {
    const savedBox = el('div', 'onair-login-saved-box');
    savedBox.appendChild(el('span', 'onair-field-hint', 'Saved profiles:'));
    const chips = el('div', 'onair-login-saved-chips');
    for (const srv of options.savedServers) {
      const chip = el('button', 'onair-login-saved-chip');
      chip.type = 'button';
      const avatar = createUserAvatarElement(
        srv.session.activeUrl,
        srv.session.userId,
        srv.session.username,
        srv.primaryImageTag ?? srv.session.primaryImageTag,
        'is-xs',
      );
      chip.append(avatar, el('span', '', `${srv.session.username} · ${srv.label}`));
      chip.addEventListener('click', () => {
        stopPolling();
        options.onSelectSavedServer?.(srv.id);
      });
      chips.appendChild(chip);
    }
    savedBox.appendChild(chips);
    card.appendChild(savedBox);
  }

  const form = document.createElement('form');
  form.className = 'onair-login-form';
  form.noValidate = false;

  // Profile type toggle + optional label
  const profileRow = el('div', 'onair-profile-header-row');
  const roleGroup = el('div', 'onair-role-toggle');
  roleGroup.setAttribute('role', 'group');
  roleGroup.setAttribute('aria-label', 'Server profile type');

  const homeRoleBtn = el('button', 'onair-role-btn', 'Home Server');
  homeRoleBtn.type = 'button';
  const remoteRoleBtn = el('button', 'onair-role-btn', 'Remote Server');
  remoteRoleBtn.type = 'button';
  roleGroup.append(homeRoleBtn, remoteRoleBtn);

  const labelWrap = el('div', 'onair-profile-label-wrap');
  const labelTitle = document.createElement('label');
  labelTitle.htmlFor = 'onair-server-label';
  labelTitle.className = 'onair-sr-only';
  labelTitle.textContent = 'Server profile name';
  const labelInput = document.createElement('input');
  labelInput.id = 'onair-server-label';
  labelInput.name = 'serverLabel';
  labelInput.type = 'text';
  labelInput.autocomplete = 'off';
  labelInput.placeholder = 'Profile name (optional)';
  if (options.initialLabel) {
    labelInput.value = options.initialLabel;
  }
  labelWrap.append(labelTitle, labelInput);

  profileRow.append(roleGroup, labelWrap);

  // Public Users avatar strip (populated from /Users/Public when server URL is set)
  const publicUsersBox = el('div', 'onair-public-users-box is-hidden');
  const publicUsersHeader = el('div', 'onair-public-users-header');
  publicUsersHeader.appendChild(el('span', 'onair-field-hint', 'Select a Jellyfin user:'));
  const publicUsersStrip = el('div', 'onair-public-users-strip');
  publicUsersBox.append(publicUsersHeader, publicUsersStrip);

  let lastPublicUsersBase = '';

  const loadPublicUsersFor = async (baseUrl: string) => {
    if (!baseUrl || baseUrl === lastPublicUsersBase) return;
    lastPublicUsersBase = baseUrl;
    const loader = options.fetchPublicUsersOverride ?? fetchPublicUsers;
    try {
      const users = await loader(baseUrl);
      if (disposed) return;
      publicUsersStrip.replaceChildren();
      if (!users || users.length === 0) {
        publicUsersBox.classList.add('is-hidden');
        return;
      }

      for (const user of users) {
        const cardBtn = el('button', 'onair-public-user-card');
        cardBtn.type = 'button';
        const avatar = createUserAvatarElement(baseUrl, user.id, user.name, user.primaryImageTag, 'is-md');
        cardBtn.append(avatar, el('span', 'onair-public-user-name', user.name));
        cardBtn.addEventListener('click', () => {
          setMode('password');
          userInput.value = user.name;
          publicUsersStrip
            .querySelectorAll('.onair-public-user-card')
            .forEach((n) => n.classList.remove('is-selected'));
          cardBtn.classList.add('is-selected');
          if (user.hasPassword) {
            passInput.focus();
          } else {
            passInput.value = '';
            submitBtn.focus();
          }
        });
        publicUsersStrip.appendChild(cardBtn);
      }
      publicUsersBox.classList.remove('is-hidden');
    } catch {
      if (!disposed) {
        publicUsersBox.classList.add('is-hidden');
      }
    }
  };

  const schedulePublicUsersLookup = () => {
    if (publicUsersDebounce !== null) {
      window.clearTimeout(publicUsersDebounce);
    }
    publicUsersDebounce = window.setTimeout(() => {
      const candidate = localPicker.getUrl() || remotePicker.getUrl();
      if (candidate) {
        void loadPublicUsersFor(candidate);
      }
    }, 550);
  };

  // Structured URL pickers: BOTH Home (Local LAN) and Remote (Tailscale / Public) stay preserved on the same form.
  const localPicker = createServerUrlPicker({
    idPrefix: 'onair-local',
    label: 'Home Server (Local LAN)',
    hint: 'Fast direct connection on your home network (default port 8096).',
    initialUrl: options.initialLocalUrl,
    hostPlaceholder: '192.168.1.50',
    defaultProtocol: 'http',
    onChange: () => schedulePublicUsersLookup(),
  });

  const remotePicker = createServerUrlPicker({
    idPrefix: 'onair-remote',
    label: 'Remote Server (Tailscale / Public)',
    hint: 'Auto-failover when away from home, or leave Home blank for a dedicated Remote profile.',
    initialUrl: options.initialTailscaleUrl,
    hostPlaceholder: '100.x.y.z or jf.example.com',
    defaultProtocol: 'http',
    onChange: () => schedulePublicUsersLookup(),
  });

  // Auto-Discovered Local Servers strip (Jellyfin UDP 7359 via Windows host bridge)
  const canDiscover = Boolean(
    options.discoverServersOverride || window.__onAirDesktop?.discoverLocalServers,
  );
  const discoveryBox = el('div', 'onair-discovery-box');
  if (!canDiscover || options.mode === 'addUser') {
    discoveryBox.classList.add('is-hidden');
  }

  const discoveryHeader = el('div', 'onair-discovery-header');
  const discoveryTitleWrap = el('div', 'onair-discovery-title-wrap');
  const discoveryDot = el('span', 'onair-discovery-dot');
  discoveryDot.setAttribute('aria-hidden', 'true');
  const discoveryStatus = el('span', 'onair-discovery-title', 'Auto-Discovered Local Servers');
  discoveryTitleWrap.append(discoveryDot, discoveryStatus);

  const scanAgainBtn = el('button', 'onair-link-btn onair-discovery-scan-btn', 'Scan again');
  scanAgainBtn.type = 'button';
  discoveryHeader.append(discoveryTitleWrap, scanAgainBtn);

  const discoveryBody = el('div', 'onair-discovery-list');
  discoveryBox.append(discoveryHeader, discoveryBody);

  const runDiscovery = async () => {
    const discoverFn =
      options.discoverServersOverride ?? window.__onAirDesktop?.discoverLocalServers;
    if (!discoverFn) return;

    scanAgainBtn.disabled = true;
    scanAgainBtn.textContent = 'Scanning…';
    discoveryBox.classList.add('is-scanning');
    discoveryBody.replaceChildren(
      el('span', 'onair-field-hint', 'Scanning local network for Jellyfin servers (UDP 7359)…'),
    );

    try {
      const found = await discoverFn();
      if (disposed) return;
      discoveryBody.replaceChildren();

      if (!found || found.length === 0) {
        discoveryBody.appendChild(
          el(
            'span',
            'onair-field-hint',
            'No Jellyfin servers responded on your LAN — enter your Home or Remote address below.',
          ),
        );
      } else {
        for (const srv of found) {
          const itemBtn = el('button', 'onair-discovery-item');
          itemBtn.type = 'button';
          const badge = el('span', 'onair-server-dot is-home');
          badge.setAttribute('aria-hidden', 'true');
          const textCol = el('span', 'onair-discovery-item-text');
          textCol.append(
            el('strong', '', srv.name || 'Jellyfin Server'),
            el('span', 'onair-discovery-item-addr', srv.address),
          );
          const useTag = el('span', 'onair-discovery-use-tag', 'Fill Home URL');
          itemBtn.append(badge, textCol, useTag);

          itemBtn.addEventListener('click', () => {
            localPicker.setUrl(srv.address);
            if (!labelInput.value.trim() && srv.name) {
              labelInput.value = srv.name;
            }
            selectedRole = 'home';
            syncRoleUi(false);
            discoveryBody
              .querySelectorAll('.onair-discovery-item')
              .forEach((n) => n.classList.remove('is-selected'));
            itemBtn.classList.add('is-selected');
            void loadPublicUsersFor(srv.address);
          });
          discoveryBody.appendChild(itemBtn);
        }
      }
    } catch {
      if (disposed) return;
      discoveryBody.replaceChildren(
        el('span', 'onair-field-hint', 'Could not scan LAN — enter your server address manually below.'),
      );
    } finally {
      if (!disposed) {
        discoveryBox.classList.remove('is-scanning');
        scanAgainBtn.disabled = false;
        scanAgainBtn.textContent = 'Scan again';
      }
    }
  };

  scanAgainBtn.addEventListener('click', () => {
    void runDiscovery();
  });

  const syncRoleUi = (focusRelevant = false) => {
    homeRoleBtn.classList.toggle('is-active', selectedRole === 'home');
    homeRoleBtn.setAttribute('aria-pressed', String(selectedRole === 'home'));
    remoteRoleBtn.classList.toggle('is-active', selectedRole === 'remote');
    remoteRoleBtn.setAttribute('aria-pressed', String(selectedRole === 'remote'));
    labelInput.placeholder =
      selectedRole === 'home' ? 'Label (e.g. Home Server)' : 'Label (e.g. Remote Server)';
    if (focusRelevant) {
      if (selectedRole === 'remote') {
        remotePicker.focusHost();
      } else {
        localPicker.focusHost();
      }
    }
  };

  homeRoleBtn.addEventListener('click', () => {
    selectedRole = 'home';
    syncRoleUi(true);
  });
  remoteRoleBtn.addEventListener('click', () => {
    selectedRole = 'remote';
    syncRoleUi(true);
  });
  syncRoleUi(false);

  // Mode switcher: Password vs Quick Connect
  const modeTabs = el('div', 'onair-login-tabs');
  modeTabs.setAttribute('role', 'tablist');
  const pwdTab = el('button', 'onair-login-tab is-active', 'Username & Password');
  pwdTab.type = 'button';
  pwdTab.setAttribute('role', 'tab');
  pwdTab.setAttribute('aria-selected', 'true');

  const qcTab = el('button', 'onair-login-tab', 'Quick Connect');
  qcTab.type = 'button';
  qcTab.setAttribute('role', 'tab');
  qcTab.setAttribute('aria-selected', 'false');

  modeTabs.append(pwdTab, qcTab);

  // Password section
  const pwdSection = el('div', 'onair-login-panel');
  const userGroup = el('div', 'onair-field');
  const userLabel = document.createElement('label');
  userLabel.htmlFor = 'onair-username';
  userLabel.textContent = 'Username';
  const userInput = document.createElement('input');
  userInput.id = 'onair-username';
  userInput.name = 'username';
  userInput.type = 'text';
  userInput.autocomplete = 'username';
  userInput.spellcheck = false;
  userInput.setAttribute('autocorrect', 'off');
  userInput.setAttribute('autocapitalize', 'none');
  userInput.required = true;
  userInput.setAttribute('enterkeyhint', 'next');
  userGroup.append(userLabel, userInput);

  const passGroup = el('div', 'onair-field');
  const passLabelRow = el('div', 'onair-field-label-row');
  const passLabel = document.createElement('label');
  passLabel.htmlFor = 'onair-password';
  passLabel.textContent = 'Password';
  const togglePassBtn = el('button', 'onair-link-btn', 'Show');
  togglePassBtn.type = 'button';
  togglePassBtn.setAttribute('aria-pressed', 'false');
  passLabelRow.append(passLabel, togglePassBtn);

  const passInput = document.createElement('input');
  passInput.id = 'onair-password';
  passInput.name = 'password';
  passInput.type = 'password';
  passInput.autocomplete = 'current-password';
  passInput.setAttribute('enterkeyhint', 'done');
  passGroup.append(passLabelRow, passInput);

  togglePassBtn.addEventListener('click', () => {
    const show = passInput.type === 'password';
    passInput.type = show ? 'text' : 'password';
    togglePassBtn.textContent = show ? 'Hide' : 'Show';
    togglePassBtn.setAttribute('aria-pressed', String(show));
  });

  const submitBtn = el('button', 'onair-btn-primary onair-login-submit', 'Sign In');
  submitBtn.type = 'submit';
  pwdSection.append(userGroup, passGroup, submitBtn);

  // Quick Connect section
  const qcSection = el('div', 'onair-login-panel is-hidden');
  const qcIntro = el(
    'p',
    'onair-field-hint',
    'Generate a 6-digit code, then authorize it in Jellyfin → Profile → Quick Connect.',
  );
  const qcCodeBox = el('div', 'onair-qc-code-box is-hidden');
  const qcCodeValue = el('div', 'onair-qc-code', '------');
  const qcStatus = el('div', 'onair-qc-status', 'Waiting for authorization…');
  qcCodeBox.append(qcCodeValue, qcStatus);

  const qcStartBtn = el('button', 'onair-btn-primary onair-login-submit', 'Get Quick Connect Code');
  qcStartBtn.type = 'button';
  qcSection.append(qcIntro, qcCodeBox, qcStartBtn);

  const errorBanner = el('div', 'onair-login-error is-hidden');
  errorBanner.setAttribute('role', 'alert');

  const setError = (msg: string | null) => {
    if (!msg) {
      errorBanner.textContent = '';
      errorBanner.classList.add('is-hidden');
    } else {
      errorBanner.textContent = msg;
      errorBanner.classList.remove('is-hidden');
    }
  };

  const setMode = (mode: 'password' | 'quickConnect') => {
    authMode = mode;
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    activeSecret = null;
    activeQcBaseUrl = null;
    setError(null);
    pwdTab.classList.toggle('is-active', mode === 'password');
    pwdTab.setAttribute('aria-selected', String(mode === 'password'));
    qcTab.classList.toggle('is-active', mode === 'quickConnect');
    qcTab.setAttribute('aria-selected', String(mode === 'quickConnect'));
    pwdSection.classList.toggle('is-hidden', mode !== 'password');
    qcSection.classList.toggle('is-hidden', mode !== 'quickConnect');
    userInput.required = mode === 'password';
  };

  pwdTab.addEventListener('click', () => setMode('password'));
  qcTab.addEventListener('click', () => setMode('quickConnect'));

  const resolveLabel = (serverName: string, localUrl: string, tailscaleUrl: string): string => {
    const typed = labelInput.value.trim();
    if (typed) return typed;
    if (serverName && serverName !== 'Jellyfin Server') return serverName;
    if (selectedRole === 'remote' || (!localUrl && tailscaleUrl)) return 'Remote Server';
    return 'Home Server';
  };

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (authMode !== 'password') return;
    setError(null);
    const localUrl = localPicker.getUrl();
    const tailscaleUrl = remotePicker.getUrl();
    const username = userInput.value.trim();

    if (!localUrl && !tailscaleUrl) {
      setError('Enter your Home (Local LAN) or Remote Jellyfin host.');
      if (selectedRole === 'remote') remotePicker.focusHost();
      else localPicker.focusHost();
      return;
    }
    if (!username) {
      setError('Enter your Jellyfin username.');
      userInput.focus();
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Connecting…';
    try {
      const resolved = await resolveBestServerUrl(localUrl, tailscaleUrl);
      const auth = await authenticateByName(resolved.activeUrl, username, passInput.value, options.deviceId);
      const effectiveRole: ServerProfileRole =
        !localUrl && tailscaleUrl ? 'remote' : selectedRole;
      options.onAuthenticated({
        role: effectiveRole,
        label: resolveLabel(resolved.info.serverName, localUrl, tailscaleUrl),
        session: {
          localUrl,
          tailscaleUrl,
          activeUrl: resolved.activeUrl,
          connectionKind: resolved.kind,
          serverId: auth.serverId || resolved.info.id,
          serverName: resolved.info.serverName,
          userId: auth.userId,
          username: auth.username,
          accessToken: auth.accessToken,
          deviceId: options.deviceId,
          primaryImageTag: auth.primaryImageTag,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  });

  qcStartBtn.addEventListener('click', async () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    activeSecret = null;
    activeQcBaseUrl = null;
    setError(null);
    const localUrl = localPicker.getUrl();
    const tailscaleUrl = remotePicker.getUrl();
    if (!localUrl && !tailscaleUrl) {
      setError('Enter your Home (Local LAN) or Remote Jellyfin host first.');
      if (selectedRole === 'remote') remotePicker.focusHost();
      else localPicker.focusHost();
      return;
    }

    qcStartBtn.disabled = true;
    qcStartBtn.textContent = 'Requesting code…';
    try {
      const resolved = await resolveBestServerUrl(localUrl, tailscaleUrl);
      const init = await initiateQuickConnect(resolved.activeUrl, options.deviceId);
      activeSecret = init.secret;
      activeQcBaseUrl = resolved.activeUrl;
      qcCodeValue.textContent = init.code;
      qcStatus.textContent = `Connected via ${resolved.kind === 'local' ? 'Local LAN' : 'Remote'} (${resolved.info.serverName}) · Waiting for approval…`;
      qcCodeBox.classList.remove('is-hidden');
      qcStartBtn.textContent = 'Generate New Code';
      qcStartBtn.disabled = false;

      pollTimer = window.setInterval(async () => {
        if (!activeSecret || !activeQcBaseUrl) return;
        try {
          const check = await pollQuickConnect(activeQcBaseUrl, activeSecret, options.deviceId);
          if (check.authenticated) {
            const secretToExchange = activeSecret;
            const baseToExchange = activeQcBaseUrl;
            stopPolling();
            qcStatus.textContent = 'Authorized! Signing in…';
            const auth = await authenticateWithQuickConnect(
              baseToExchange,
              secretToExchange,
              options.deviceId,
            );
            const effectiveRole: ServerProfileRole =
              !localUrl && tailscaleUrl ? 'remote' : selectedRole;
            options.onAuthenticated({
              role: effectiveRole,
              label: resolveLabel(resolved.info.serverName, localUrl, tailscaleUrl),
              session: {
                localUrl,
                tailscaleUrl,
                activeUrl: baseToExchange,
                connectionKind: resolved.kind,
                serverId: auth.serverId || resolved.info.id,
                serverName: resolved.info.serverName,
                userId: auth.userId,
                username: auth.username,
                accessToken: auth.accessToken,
                deviceId: options.deviceId,
                primaryImageTag: auth.primaryImageTag,
              },
            });
          }
        } catch {
          // Keep polling on transient blips.
        }
      }, 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Quick Connect failed.');
      qcStartBtn.disabled = false;
      qcStartBtn.textContent = 'Get Quick Connect Code';
    }
  });

  form.append(
    discoveryBox,
    profileRow,
    localPicker.root,
    remotePicker.root,
    publicUsersBox,
    modeTabs,
    pwdSection,
    qcSection,
    errorBanner,
  );
  card.append(brand, form);
  main.appendChild(card);
  container.appendChild(main);

  if (canDiscover && options.mode !== 'addUser') {
    void runDiscovery();
  }

  // Immediately fetch /Users/Public when server URLs are prefilled (e.g., "+ Add / Switch User").
  const initialCandidate = localPicker.getUrl() || remotePicker.getUrl();
  if (initialCandidate) {
    void loadPublicUsersFor(initialCandidate);
  }

  return stopPolling;
}
