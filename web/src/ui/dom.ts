import { buildPosterUrl } from '../api/client';
import type { DayPart } from '../core/types';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function svgIcon(pathD: string, size = 16, viewBox = '0 0 24 24', fill = 'none'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', fill);
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', pathD);
  svg.appendChild(path);
  return svg;
}

export const ICONS = {
  calendarGrid: (size = 16) =>
    svgIcon('M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6zm0 4h18M9 4v17M15 4v17', size),
  film: (size = 16) =>
    svgIcon('M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm4 0v16m8-16v16M3 9h5m8 0h5M3 15h5m8 0h5', size),
  settings: () =>
    svgIcon('M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-1.6a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V20a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H4a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V4a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H20a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z', 16),
  sliders: (size = 16) =>
    svgIcon('M4 6h9m4 0h3M13 4v4M4 12h3m4 0h9M7 10v4M4 18h11m4 0h1M15 16v4', size),
  playFilled: () => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '20');
    svg.setAttribute('height', '20');
    svg.setAttribute('fill', 'currentColor');
    svg.setAttribute('aria-hidden', 'true');
    const poly = document.createElementNS(ns, 'polygon');
    poly.setAttribute('points', '7,5 19,12 7,19');
    svg.appendChild(poly);
    return svg;
  },
  check: () => svgIcon('M20 6L9 17l-5-5', 13),
  close: (size = 14) => svgIcon('M18 6L6 18M6 6l12 12', size),
  plus: (size = 12) => svgIcon('M12 5v14M5 12h14', size),
  minus: (size = 12) => svgIcon('M5 12h14', size),
  search: () => svgIcon('M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.35-4.35', 15),
  pause: () => svgIcon('M9 6v12M15 6v12', 11),
  tv: (size = 17) => svgIcon('M4 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm5-4 3 4 3-4', size),
  warn: () => svgIcon('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-13v5m0 3.5h.01', 11),
  eyeOff: () =>
    svgIcon('M17.94 17.94A10.9 10.9 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22', 13),
  morning: (size = 14) =>
    svgIcon('M12 3v3M4.93 10.93l1.41 1.41M19.07 10.93l-1.41 1.41M3 18h18M7 18a5 5 0 0 1 10 0', size),
  afternoon: (size = 14) =>
    svgIcon('M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41', size),
  evening: (size = 14) =>
    svgIcon('M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z', size),
  bookmark: (filled = false, size = 14) =>
    svgIcon('M6 4h12a1 1 0 0 1 1 1v16l-7-4-7 4V5a1 1 0 0 1 1-1z', size, '0 0 24 24', filled ? 'currentColor' : 'none'),
  chevronLeft: (size = 14) => svgIcon('M15 18l-6-6 6-6', size),
  chevronRight: (size = 14) => svgIcon('M9 18l6-6-6-6', size),
  inbox: (size = 13) =>
    svgIcon('M4 4h16l2 10v5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-5l2-10zm-2 10h6l2 3h4l2-3h6', size),
  reset: (size = 11) =>
    svgIcon('M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5', size),
  arrowLeft: (size = 13) => svgIcon('M19 12H5m6-6-6 6 6 6', size),
  externalLink: (size = 13) =>
    svgIcon('M14 4h6v6M10 14L20 4M18 13v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h6', size),
};

export function dayPartIcon(part: DayPart, size = 14): SVGSVGElement {
  if (part === 'morning') return ICONS.morning(size);
  if (part === 'afternoon') return ICONS.afternoon(size);
  return ICONS.evening(size);
}

export function createPosterElement(
  itemId: string | null | undefined,
  imageTag: string | null | undefined,
  title: string,
  className: string,
  fillWidth = 240,
  priority: 'high' | 'low' | 'auto' = 'auto',
  externalPosterUrl?: string | null,
): HTMLElement {
  const extUrl = (externalPosterUrl ?? '').trim();
  const url = extUrl || buildPosterUrl(itemId, imageTag, fillWidth);
  if (url) {
    const img = document.createElement('img');
    img.className = className;
    img.src = url;
    img.alt = title;
    img.decoding = 'async';
    img.loading = priority === 'high' ? 'eager' : 'lazy';
    if (priority !== 'auto') {
      img.setAttribute('fetchpriority', priority);
    }
    img.draggable = false;
    img.addEventListener('error', () => {
      const fallback = createPosterFallback(title, className);
      img.replaceWith(fallback);
    });
    return img;
  }
  return createPosterFallback(title, className);
}

export function createPosterFallback(title: string, className: string): HTMLElement {
  const box = el('div', `${className} onair-poster-fallback`);
  const initials = title
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');
  box.textContent = initials || '?';
  return box;
}

export interface ModeSwitcherCallbacks {
  onSelectTv?: () => void;
  onSelectMovies?: () => void;
}

/**
 * Primary top-left mode switcher (TV Shows | Movies) placed identically right beside
 * the On Air brand in both the Weekly TV Planner and Evening Movies modals.
 */
export function createModeSwitcher(
  activeMode: 'tv' | 'movies',
  callbacks: ModeSwitcherCallbacks,
): HTMLElement {
  const nav = el('nav', 'onair-mode-switcher');
  nav.setAttribute('aria-label', 'Planner section');

  const tvBtn = el('button', 'onair-mode-switch-btn');
  tvBtn.type = 'button';
  tvBtn.classList.toggle('is-active', activeMode === 'tv');
  tvBtn.setAttribute('aria-pressed', String(activeMode === 'tv'));
  if (activeMode === 'tv') tvBtn.setAttribute('aria-current', 'page');
  tvBtn.append(ICONS.tv(13), el('span', '', 'TV Shows'));
  tvBtn.addEventListener('click', () => {
    callbacks.onSelectTv?.();
  });

  const moviesBtn = el('button', 'onair-mode-switch-btn');
  moviesBtn.type = 'button';
  moviesBtn.classList.toggle('is-active', activeMode === 'movies');
  moviesBtn.setAttribute('aria-pressed', String(activeMode === 'movies'));
  if (activeMode === 'movies') moviesBtn.setAttribute('aria-current', 'page');
  moviesBtn.append(ICONS.film(13), el('span', '', 'Movies'));
  moviesBtn.addEventListener('click', () => {
    callbacks.onSelectMovies?.();
  });

  nav.append(tvBtn, moviesBtn);
  return nav;
}

export interface ClearableSearchOptions {
  className?: string;
  placeholder: string;
  ariaLabel: string;
  value: string;
  onInput: (value: string) => void;
  onClear?: () => void;
  onFocus?: () => void;
}

/**
 * Semantic <search> pill input with a clean one-click clear button (x) that appears whenever non-empty.
 */
export function createClearableSearchBar(opts: ClearableSearchOptions): {
  root: HTMLElement;
  input: HTMLInputElement;
  clearBtn: HTMLButtonElement;
} {
  const root = document.createElement('search');
  root.className = `onair-header-search${opts.className ? ` ${opts.className}` : ''}`;
  root.appendChild(ICONS.search());

  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'onair-search-input';
  input.setAttribute('aria-label', opts.ariaLabel);
  input.setAttribute('autocorrect', 'off');
  input.setAttribute('autocapitalize', 'none');
  input.setAttribute('spellcheck', 'false');
  input.setAttribute('enterkeyhint', 'search');
  input.placeholder = opts.placeholder;
  input.value = opts.value;

  const clearBtn = el('button', 'onair-search-clear-btn');
  clearBtn.type = 'button';
  clearBtn.title = 'Clear search';
  clearBtn.setAttribute('aria-label', 'Clear search');
  clearBtn.appendChild(ICONS.close(11));

  const syncClearVis = () => {
    const hasVal = input.value.length > 0;
    clearBtn.hidden = !hasVal;
    root.classList.toggle('has-value', hasVal);
  };
  syncClearVis();

  if (opts.onFocus) {
    input.addEventListener('focus', () => opts.onFocus?.());
  }

  input.addEventListener('input', () => {
    syncClearVis();
    opts.onInput(input.value);
  });

  clearBtn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    input.value = '';
    syncClearVis();
    if (opts.onClear) {
      opts.onClear();
    } else {
      opts.onInput('');
    }
    input.focus();
  });

  root.append(input, clearBtn);
  return { root, input, clearBtn };
}

export interface NumberStepperOptions {
  id: string;
  ariaLabel: string;
  min: number;
  max: number;
  step: number;
  value: number | null;
  /**
   * Inherited or default baseline value shown as placeholder when value is null.
   * Clicking minus/ArrowDown on an empty field steps DOWN from this baseline (e.g. 120 -> 115) instead of jumping to min!
   */
  getBaseline: () => number;
  allowEmpty?: boolean;
  allowZero?: boolean;
  compact?: boolean;
  className?: string;
  onCommit: (next: number | null) => void;
}

/**
 * Custom accessible numeric stepper (- [ value ] +) that respects inherited baseline values
 * when stepping up/down from an empty override field, avoiding browser native spinbox bugs.
 */
export function createNumberStepper(opts: NumberStepperOptions): {
  root: HTMLElement;
  input: HTMLInputElement;
  syncPlaceholder: () => void;
} {
  const root = el(
    'div',
    `onair-stepper${opts.compact ? ' is-compact' : ''}${opts.className ? ` ${opts.className}` : ''}`,
  );

  const decBtn = el('button', 'onair-stepper-btn');
  decBtn.type = 'button';
  decBtn.tabIndex = -1;
  decBtn.title = `Decrease by ${opts.step}`;
  decBtn.setAttribute('aria-label', `Decrease ${opts.ariaLabel}`);
  decBtn.appendChild(ICONS.minus(11));

  const input = document.createElement('input');
  input.id = opts.id;
  input.type = 'text';
  input.inputMode = 'numeric';
  input.autocomplete = 'off';
  input.className = 'onair-stepper-input';
  input.setAttribute('aria-label', opts.ariaLabel);
  input.value = opts.value !== null && opts.value !== undefined ? String(opts.value) : '';

  const incBtn = el('button', 'onair-stepper-btn');
  incBtn.type = 'button';
  incBtn.tabIndex = -1;
  incBtn.title = `Increase by ${opts.step}`;
  incBtn.setAttribute('aria-label', `Increase ${opts.ariaLabel}`);
  incBtn.appendChild(ICONS.plus(11));

  const clampVal = (v: number): number => {
    if (opts.allowZero && v <= 0) return 0;
    return Math.max(opts.min, Math.min(opts.max, Math.round(v)));
  };

  const syncPlaceholder = () => {
    const base = opts.getBaseline();
    input.placeholder = base > 0 ? String(base) : '∞';
    root.classList.toggle('is-inherited', opts.allowEmpty === true && input.value.trim() === '');
  };
  syncPlaceholder();

  const applyStep = (dir: -1 | 1, shift: boolean) => {
    const delta = opts.step * (shift ? 3 : 1) * dir;
    const trimmed = input.value.trim();
    const parsed = trimmed === '' ? Number.NaN : parseInt(trimmed, 10);
    const startVal = Number.isNaN(parsed)
      ? Math.max(opts.min, opts.getBaseline() || opts.min)
      : parsed;

    let next: number;
    if (opts.allowZero && dir === -1 && startVal <= opts.min && startVal > 0) {
      next = 0;
    } else if (opts.allowZero && dir === 1 && startVal === 0) {
      next = opts.min;
    } else {
      next = clampVal(startVal + delta);
    }

    input.value = String(next);
    syncPlaceholder();
    opts.onCommit(next);
  };

  const commitTyped = () => {
    const trimmed = input.value.trim();
    if (trimmed === '') {
      if (opts.allowEmpty) {
        syncPlaceholder();
        opts.onCommit(null);
        return;
      }
      const fallback = clampVal(opts.getBaseline());
      input.value = String(fallback);
      syncPlaceholder();
      opts.onCommit(fallback);
      return;
    }

    const parsed = parseInt(trimmed, 10);
    if (Number.isNaN(parsed)) {
      if (opts.allowEmpty) {
        input.value = '';
        syncPlaceholder();
        opts.onCommit(null);
      } else {
        const fallback = clampVal(opts.getBaseline());
        input.value = String(fallback);
        syncPlaceholder();
        opts.onCommit(fallback);
      }
      return;
    }

    if (opts.allowEmpty && parsed <= 0) {
      input.value = '';
      syncPlaceholder();
      opts.onCommit(null);
      return;
    }

    const clamped = clampVal(parsed);
    input.value = String(clamped);
    syncPlaceholder();
    opts.onCommit(clamped);
  };

  decBtn.addEventListener('click', (e) => applyStep(-1, e.shiftKey));
  incBtn.addEventListener('click', (e) => applyStep(1, e.shiftKey));

  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      applyStep(-1, e.shiftKey);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      applyStep(1, e.shiftKey);
    } else if (e.key === 'Enter') {
      commitTyped();
    }
  });
  input.addEventListener('change', commitTyped);
  input.addEventListener('blur', commitTyped);

  root.append(decBtn, input, incBtn);
  return { root, input, syncPlaceholder };
}
