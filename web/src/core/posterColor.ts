/**
 * Lightweight, cached dominant-color extractor for poster artwork so watch-progress
 * bars subtly match each show/movie's palette while remaining clearly visible on dark UI.
 */

const colorCache = new Map<string, string | null>();
const inflight = new Map<string, Promise<string | null>>();

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h / 6, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const hue2rgb = (p: number, q: number, t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [
    Math.round(hue2rgb(p, q, h + 1 / 3) * 255),
    Math.round(hue2rgb(p, q, h) * 255),
    Math.round(hue2rgb(p, q, h - 1 / 3) * 255),
  ];
}

export function extractDominantColorFromPixels(data: Uint8ClampedArray): string | null {
  // 24 hue buckets + fallback average for monochrome posters
  const buckets = Array.from({ length: 24 }, () => ({ weight: 0, r: 0, g: 0, b: 0 }));
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;
  let totalW = 0;

  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 180) continue;
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);
    if (l < 0.08 || l > 0.94) continue;

    totalR += r;
    totalG += g;
    totalB += b;
    totalW += 1;

    if (s < 0.14) continue;
    const idx = Math.min(23, Math.floor(h * 24));
    const w = (0.35 + s * 1.4) * (1 - Math.abs(l - 0.52));
    buckets[idx].weight += w;
    buckets[idx].r += r * w;
    buckets[idx].g += g * w;
    buckets[idx].b += b * w;
  }

  let best = buckets[0];
  for (const b of buckets) {
    if (b.weight > best.weight) best = b;
  }

  let r: number;
  let g: number;
  let b: number;
  if (best.weight > 0) {
    r = best.r / best.weight;
    g = best.g / best.weight;
    b = best.b / best.weight;
  } else if (totalW > 0) {
    r = totalR / totalW;
    g = totalG / totalW;
    b = totalB / totalW;
  } else {
    return null;
  }

  // Lift lightness so the progress line is always clearly legible along dark poster bottoms.
  const [h, s, l] = rgbToHsl(r, g, b);
  const tunedS = s > 0.08 ? Math.max(0.42, Math.min(0.88, s)) : s;
  const tunedL = Math.max(0.52, Math.min(0.72, l));
  const [fr, fg, fb] = hslToRgb(h, tunedS, tunedL);
  return `rgb(${fr}, ${fg}, ${fb})`;
}

export function extractDominantColorFromUrl(url: string | null | undefined): Promise<string | null> {
  if (!url || typeof document === 'undefined') return Promise.resolve(null);
  if (colorCache.has(url)) return Promise.resolve(colorCache.get(url) ?? null);
  const existing = inflight.get(url);
  if (existing) return existing;

  const task = new Promise<string | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 16;
        canvas.height = 24;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          colorCache.set(url, null);
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 16, 24);
        const pixels = ctx.getImageData(0, 0, 16, 24).data;
        const color = extractDominantColorFromPixels(pixels);
        colorCache.set(url, color);
        resolve(color);
      } catch {
        colorCache.set(url, null);
        resolve(null);
      } finally {
        inflight.delete(url);
      }
    };
    img.onerror = () => {
      colorCache.set(url, null);
      inflight.delete(url);
      resolve(null);
    };
    img.src = url;
  });

  inflight.set(url, task);
  return task;
}
