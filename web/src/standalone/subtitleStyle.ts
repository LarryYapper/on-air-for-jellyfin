import type {
  SubtitleBackground,
  SubtitleBottomOffset,
  SubtitleColor,
  SubtitleFontFamily,
  SubtitleFontSize,
  SubtitleStylePreferences,
} from './types';

const STYLE_ELEMENT_ID = 'onair-subtitle-cue-style';

export const SUBTITLE_SIZE_CSS: Record<SubtitleFontSize, string> = {
  small: 'clamp(15px, 2.1vh, 21px)',
  medium: 'clamp(19px, 2.8vh, 27px)',
  large: 'clamp(24px, 3.6vh, 35px)',
  xlarge: 'clamp(30px, 4.5vh, 45px)',
};

export const SUBTITLE_COLOR_CSS: Record<SubtitleColor, string> = {
  white: '#ffffff',
  cream: '#f4f0e6',
  yellow: '#ffe45e',
};

export const SUBTITLE_FONT_CSS: Record<SubtitleFontFamily, string> = {
  sans: '"Segoe UI", system-ui, -apple-system, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
};

export const SUBTITLE_OFFSET_PX: Record<SubtitleBottomOffset, { idle: number; withHud: number }> = {
  low: { idle: 24, withHud: 112 },
  medium: { idle: 54, withHud: 132 },
  high: { idle: 94, withHud: 158 },
};

export function getSubtitleBackgroundRules(bg: SubtitleBackground): {
  backgroundColor: string;
  textShadow: string;
} {
  switch (bg) {
    case 'solid':
      return {
        backgroundColor: 'rgba(10, 10, 9, 0.96)',
        textShadow: 'none',
      };
    case 'translucent':
      return {
        backgroundColor: 'rgba(14, 13, 11, 0.72)',
        textShadow: '0 1px 3px rgba(0, 0, 0, 0.85)',
      };
    case 'outline':
    default:
      return {
        backgroundColor: 'transparent',
        textShadow:
          '0 2px 5px rgba(0, 0, 0, 0.95), 0 0 2px #000000, 1px 1px 0 #000000, -1px -1px 0 #000000, 1px -1px 0 #000000, -1px 1px 0 #000000',
      };
  }
}

/**
 * Generates live CSS rules targeting `video.onair-player-video::cue` and Chromium's
 * text-track container so subtitles follow user preferences and always lift cleanly
 * above the bottom player HUD.
 */
export function buildSubtitleCueCss(style: SubtitleStylePreferences): string {
  const fontSize = SUBTITLE_SIZE_CSS[style.size] ?? SUBTITLE_SIZE_CSS.medium;
  const color = SUBTITLE_COLOR_CSS[style.color] ?? SUBTITLE_COLOR_CSS.white;
  const fontFamily = SUBTITLE_FONT_CSS[style.font] ?? SUBTITLE_FONT_CSS.sans;
  const bg = getSubtitleBackgroundRules(style.background);
  const offset = SUBTITLE_OFFSET_PX[style.bottomOffset] ?? SUBTITLE_OFFSET_PX.medium;

  return [
    'video.onair-player-video::cue {',
    `  font-size: ${fontSize};`,
    `  color: ${color};`,
    `  font-family: ${fontFamily};`,
    `  background-color: ${bg.backgroundColor};`,
    `  text-shadow: ${bg.textShadow};`,
    '  line-height: 1.38;',
    '  font-weight: 500;',
    '}',
    'video.onair-player-video::-webkit-media-text-track-container {',
    `  transform: translateY(-${offset.idle}px);`,
    '  transition: transform 180ms ease;',
    '}',
    '.onair-player-stage.is-hud-visible video.onair-player-video::-webkit-media-text-track-container {',
    `  transform: translateY(-${offset.withHud}px);`,
    '}',
  ].join('\n');
}

export function applySubtitleStyleToDocument(style: SubtitleStylePreferences): void {
  if (typeof document === 'undefined') return;
  let styleEl = document.getElementById(STYLE_ELEMENT_ID) as HTMLStyleElement | null;
  if (!styleEl) {
    styleEl = document.createElement('style');
    styleEl.id = STYLE_ELEMENT_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = buildSubtitleCueCss(style);
}

export function removeSubtitleStyleFromDocument(): void {
  if (typeof document === 'undefined') return;
  document.getElementById(STYLE_ELEMENT_ID)?.remove();
}
