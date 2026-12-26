import { el } from '../ui/dom';
import {
  authenticateByName,
  authenticateWithQuickConnect,
  initiateQuickConnect,
  normalizeServerUrl,
  pollQuickConnect,
  resolveBestServerUrl,
} from './connection';
import type { StandaloneSession } from './types';

export interface LoginViewOptions {
  deviceId: string;
  initialLocalUrl?: string;
  initialTailscaleUrl?: string;
  onAuthenticated: (session: StandaloneSession) => void;
}

export function renderLoginView(container: HTMLElement, options: LoginViewOptions): () => void {
  container.replaceChildren();

  let authMode: 'password' | 'quickConnect' = 'password';
  let pollTimer: number | null = null;
  let activeSecret: string | null = null;
  let activeQcBaseUrl: string | null = null;

  const stopPolling = () => {
    if (pollTimer !== null) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
    activeSecret = null;
    activeQcBaseUrl = null;
  };

  const main = el('main', 'onair-login-page');
  const card = el('section', 'onair-login-card');

  const brand = el('div', 'onair-login-brand');
  const lamp = el('span', 'onair-lamp');
  lamp.setAttribute('aria-hidden', 'true');
  const heading = el('h1', 'onair-login-title');
  heading.append(lamp, el('span', 'onair-home-title-text', 'On Air'));
  brand.append(heading, el('p', 'onair-login-sub', 'Connect to your Jellyfin server over Local LAN or Tailscale.'));

  const form = document.createElement('form');
  form.className = 'onair-login-form';
  form.noValidate = false;

  // Server URLs (Local + optional Tailscale fallback)
  const localGroup = el('div', 'onair-field');
  const localLabel = document.createElement('label');
  localLabel.htmlFor = 'onair-local-url';
  localLabel.textContent = 'Local Jellyfin URL';
  const localInput = document.createElement('input');
  localInput.id = 'onair-local-url';
  localInput.name = 'localUrl';
  localInput.type = 'url';
  localInput.inputMode = 'url';
  localInput.spellcheck = false;
  localInput.placeholder = 'http://192.168.1.50:8096';
  localInput.value = options.initialLocalUrl ?? '';
  localInput.setAttribute('enterkeyhint', 'next');
  localGroup.append(localLabel, localInput);

  const tsGroup = el('div', 'onair-field');
  const tsLabel = document.createElement('label');
  tsLabel.htmlFor = 'onair-tailscale-url';
  tsLabel.textContent = 'Tailscale URL (optional remote fallback)';
  const tsHint = el('span', 'onair-field-hint', 'Used automatically when Local LAN is unreachable.');
  tsHint.id = 'onair-ts-hint';
  const tsInput = document.createElement('input');
  tsInput.id = 'onair-tailscale-url';
  tsInput.name = 'tailscaleUrl';
  tsInput.type = 'url';
  tsInput.inputMode = 'url';
  tsInput.spellcheck = false;
  tsInput.placeholder = 'http://100.x.y.z:8096';
  tsInput.value = options.initialTailscaleUrl ?? '';
  tsInput.setAttribute('aria-describedby', 'onair-ts-hint');
  tsInput.setAttribute('enterkeyhint', 'next');
  tsGroup.append(tsLabel, tsHint, tsInput);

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
    stopPolling();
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

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (authMode !== 'password') return;
    setError(null);
    const localUrl = normalizeServerUrl(localInput.value);
    const tailscaleUrl = normalizeServerUrl(tsInput.value);
    const username = userInput.value.trim();

    if (!localUrl && !tailscaleUrl) {
      setError('Enter your Local LAN or Tailscale Jellyfin server URL.');
      localInput.focus();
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
      options.onAuthenticated({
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
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Sign In';
    }
  });

  qcStartBtn.addEventListener('click', async () => {
    stopPolling();
    setError(null);
    const localUrl = normalizeServerUrl(localInput.value);
    const tailscaleUrl = normalizeServerUrl(tsInput.value);
    if (!localUrl && !tailscaleUrl) {
      setError('Enter your Local LAN or Tailscale Jellyfin server URL first.');
      localInput.focus();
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
      qcStatus.textContent = `Connected via ${resolved.kind === 'local' ? 'Local LAN' : 'Tailscale'} (${resolved.info.serverName}) · Waiting for approval…`;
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
            const auth = await authenticateWithQuickConnect(baseToExchange, secretToExchange, options.deviceId);
            options.onAuthenticated({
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

  form.append(localGroup, tsGroup, modeTabs, pwdSection, qcSection, errorBanner);
  card.append(brand, form);
  main.appendChild(card);
  container.appendChild(main);

  return stopPolling;
}
