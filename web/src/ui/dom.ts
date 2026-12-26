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

export function svgIcon(pathD: string, size = 16, viewBox = '0 0 24 24'): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'none');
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
  calendarGrid: () =>
    svgIcon('M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6zm0 4h18M9 4v17M15 4v17', 16),
  film: () =>
    svgIcon('M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm4 0v16m8-16v16M3 9h5m8 0h5M3 15h5m8 0h5', 16),
  settings: () =>
    svgIcon('M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zm7.4-1.6a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V20a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H4a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3h.1a1.7 1.7 0 0 0 1-1.5V4a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8v.1a1.7 1.7 0 0 0 1.5 1H20a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z', 16),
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
  close: () => svgIcon('M18 6L6 18M6 6l12 12', 14),
  plus: () => svgIcon('M12 5v14M5 12h14', 12),
  search: () => svgIcon('M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zm10 2-4.35-4.35', 15),
  pause: () => svgIcon('M9 6v12M15 6v12', 11),
  tv: () => svgIcon('M4 7h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2zm5-4 3 4 3-4', 17),
  warn: () => svgIcon('M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zm0-13v5m0 3.5h.01', 11),
  eyeOff: () =>
    svgIcon('M17.94 17.94A10.9 10.9 0 0 1 12 20c-7 0-11-8-11-8a18.5 18.5 0 0 1 5.06-5.94M9.9 4.24A9.1 9.1 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19M1 1l22 22', 13),
  morning: (size = 14) =>
    svgIcon('M12 3v3M4.93 10.93l1.41 1.41M19.07 10.93l-1.41 1.41M3 18h18M7 18a5 5 0 0 1 10 0', size),
  afternoon: (size = 14) =>
    svgIcon('M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41', size),
  evening: (size = 14) =>
    svgIcon('M20 14.5A8.5 8.5 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z', size),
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
): HTMLElement {
  const url = buildPosterUrl(itemId, imageTag, fillWidth);
  if (url) {
    const img = document.createElement('img');
    img.className = className;
    img.src = url;
    img.alt = title;
    img.loading = 'lazy';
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
