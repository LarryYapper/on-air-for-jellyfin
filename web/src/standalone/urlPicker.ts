import { el } from '../ui/dom';
import {
  composeServerUrl,
  DEFAULT_HTTP_PORT,
  parseServerUrlParts,
} from './connection';
import type { ServerProtocol } from './types';

export interface ServerUrlPickerOptions {
  idPrefix: string;
  label: string;
  hint?: string;
  initialUrl?: string;
  hostPlaceholder?: string;
  defaultProtocol?: ServerProtocol;
  onChange?: (composedUrl: string) => void;
}

export interface ServerUrlPickerControl {
  root: HTMLElement;
  hostInput: HTMLInputElement;
  portInput: HTMLInputElement;
  getUrl: () => string;
  setUrl: (url: string) => void;
  focusHost: () => void;
}

/**
 * Structured Jellyfin server URL picker:
 * [ http:// | https:// ]  [ Host / IP ]  :  [ Port (8096 default for http) ]
 * Automatically parses pasted full URLs into protocol, host, and port.
 */
export function createServerUrlPicker(options: ServerUrlPickerOptions): ServerUrlPickerControl {
  const initialParts = options.initialUrl
    ? parseServerUrlParts(options.initialUrl)
    : {
        protocol: options.defaultProtocol ?? 'http',
        host: '',
        port: (options.defaultProtocol ?? 'http') === 'http' ? DEFAULT_HTTP_PORT : '',
      };

  let protocol: ServerProtocol = initialParts.protocol;
  let portTouchedByUser = Boolean(options.initialUrl);

  const fieldset = document.createElement('fieldset');
  fieldset.className = 'onair-url-picker';

  const legend = document.createElement('legend');
  legend.className = 'onair-url-picker-legend';
  legend.textContent = options.label;
  fieldset.appendChild(legend);

  let hintId: string | undefined;
  if (options.hint) {
    hintId = `${options.idPrefix}-hint`;
    const hint = el('p', 'onair-field-hint', options.hint);
    hint.id = hintId;
    fieldset.appendChild(hint);
  }

  const row = el('div', 'onair-url-picker-row');

  // Protocol segmented toggle (http:// | https://)
  const protoGroup = el('div', 'onair-proto-toggle');
  protoGroup.setAttribute('role', 'group');
  protoGroup.setAttribute('aria-label', `${options.label} protocol`);

  const httpBtn = el('button', 'onair-proto-btn', 'http://');
  httpBtn.type = 'button';
  const httpsBtn = el('button', 'onair-proto-btn', 'https://');
  httpsBtn.type = 'button';
  protoGroup.append(httpBtn, httpsBtn);

  // Host input
  const hostWrap = el('div', 'onair-url-host-wrap');
  const hostLabel = document.createElement('label');
  hostLabel.htmlFor = `${options.idPrefix}-host`;
  hostLabel.className = 'onair-sr-only';
  hostLabel.textContent = `${options.label} host or IP address`;

  const hostInput = document.createElement('input');
  hostInput.id = `${options.idPrefix}-host`;
  hostInput.name = `${options.idPrefix}Host`;
  hostInput.type = 'text';
  hostInput.inputMode = 'url';
  hostInput.autocomplete = 'off';
  hostInput.spellcheck = false;
  hostInput.setAttribute('autocorrect', 'off');
  hostInput.setAttribute('autocapitalize', 'none');
  hostInput.setAttribute('enterkeyhint', 'next');
  hostInput.placeholder = options.hostPlaceholder ?? '192.168.1.50';
  hostInput.value = initialParts.host;
  if (hintId) {
    hostInput.setAttribute('aria-describedby', hintId);
  }
  hostWrap.append(hostLabel, hostInput);

  // Port separator + numeric input
  const colon = el('span', 'onair-url-colon', ':');
  colon.setAttribute('aria-hidden', 'true');

  const portWrap = el('div', 'onair-url-port-wrap');
  const portLabel = document.createElement('label');
  portLabel.htmlFor = `${options.idPrefix}-port`;
  portLabel.className = 'onair-sr-only';
  portLabel.textContent = `${options.label} port`;

  const portInput = document.createElement('input');
  portInput.id = `${options.idPrefix}-port`;
  portInput.name = `${options.idPrefix}Port`;
  portInput.type = 'text';
  portInput.inputMode = 'numeric';
  portInput.autocomplete = 'off';
  portInput.spellcheck = false;
  portInput.maxLength = 5;
  portInput.setAttribute('enterkeyhint', 'next');
  portInput.value = initialParts.port;
  portWrap.append(portLabel, portInput);

  row.append(protoGroup, hostWrap, colon, portWrap);

  const preview = el('div', 'onair-url-preview');

  const getUrl = (): string => {
    const hostVal = hostInput.value.trim();
    if (!hostVal) return '';
    return composeServerUrl(protocol, hostVal, portInput.value.trim());
  };

  const syncUi = (notify = false) => {
    httpBtn.classList.toggle('is-active', protocol === 'http');
    httpBtn.setAttribute('aria-pressed', String(protocol === 'http'));
    httpsBtn.classList.toggle('is-active', protocol === 'https');
    httpsBtn.setAttribute('aria-pressed', String(protocol === 'https'));
    portInput.placeholder = protocol === 'http' ? DEFAULT_HTTP_PORT : 'optional';

    const composed = getUrl();
    preview.textContent = composed ? composed : '';
    preview.classList.toggle('is-hidden', !composed);

    if (notify) {
      options.onChange?.(composed);
    }
  };

  const setProtocol = (next: ServerProtocol) => {
    if (protocol === next) return;
    const prev = protocol;
    protocol = next;
    const curPort = portInput.value.trim();
    if (next === 'https' && prev === 'http' && (curPort === DEFAULT_HTTP_PORT || !portTouchedByUser)) {
      portInput.value = '';
    } else if (next === 'http' && prev === 'https' && !curPort) {
      portInput.value = DEFAULT_HTTP_PORT;
    }
    syncUi(true);
  };

  httpBtn.addEventListener('click', () => setProtocol('http'));
  httpsBtn.addEventListener('click', () => setProtocol('https'));

  // Smart full-URL or host:port paste splitting
  const absorbFullUrlIfPresent = () => {
    const raw = hostInput.value.trim();
    if (!raw) return;
    if (/^https?:\/\//i.test(raw)) {
      const parsed = parseServerUrlParts(raw);
      protocol = parsed.protocol;
      hostInput.value = parsed.host;
      portInput.value = parsed.port;
      portTouchedByUser = true;
      return;
    }
    const bareHostPort = raw.match(/^([^/:\s]+):(\d{1,5})(\/.*)?$/);
    if (bareHostPort) {
      hostInput.value = `${bareHostPort[1]}${bareHostPort[3] ?? ''}`;
      portInput.value = bareHostPort[2];
      portTouchedByUser = true;
    }
  };

  hostInput.addEventListener('paste', () => {
    window.setTimeout(() => {
      absorbFullUrlIfPresent();
      syncUi(true);
    }, 0);
  });

  hostInput.addEventListener('input', () => {
    if (/^https?:\/\//i.test(hostInput.value.trim())) {
      absorbFullUrlIfPresent();
    }
    syncUi(true);
  });

  portInput.addEventListener('input', () => {
    portTouchedByUser = true;
    const digitsOnly = portInput.value.replace(/[^0-9]/g, '');
    if (digitsOnly !== portInput.value) {
      portInput.value = digitsOnly;
    }
    syncUi(true);
  });

  fieldset.append(row, preview);
  syncUi(false);

  return {
    root: fieldset,
    hostInput,
    portInput,
    getUrl,
    setUrl: (url: string) => {
      const parsed = parseServerUrlParts(url);
      protocol = parsed.protocol;
      hostInput.value = parsed.host;
      portInput.value = parsed.port;
      portTouchedByUser = Boolean(url.trim());
      syncUi(false);
    },
    focusHost: () => {
      hostInput.focus();
    },
  };
}
