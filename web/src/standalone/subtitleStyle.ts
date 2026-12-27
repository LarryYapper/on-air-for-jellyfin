import type {
  SubtitleBackground,
  SubtitleBorderColor,
  SubtitleBorderStyle,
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

export const SUBTITLE_BORDER_COLOR_CSS: Record<SubtitleBorderColor, string> = {
  black: '#000000',
  dark: '#221f1c',
  none: 'transparent',
};

export const SUBTITLE_OFFSET_PX: Record<SubtitleBottomOffset, { idle: number; withHud: number }> = {
  low: { idle: 24, withHud: 112 },
  medium: { idle: 54, withHud: 132 },
  high: { idle: 94, withHud: 158 },
};

export function getSubtitleBackgroundColor(bg: SubtitleBackground): string {
  switch (bg) {
    case 'solid':
      return 'rgba(10, 10, 9, 0.96)';
    case 'translucent':
      return 'rgba(14, 13, 11, 0.72)';
    case 'outline':
    default:
      return 'transparent';
  }
}

export function getSubtitleBorderRules(
  borderStyle: SubtitleBorderStyle,
  borderColor: SubtitleBorderColor,
  background: SubtitleBackground,
): {
  textShadow: string;
  webkitTextStroke: string;
} {
  if (borderStyle === 'none' || borderColor === 'none') {
    if (background === 'solid') {
      return { textShadow: 'none', webkitTextStroke: '0px transparent' };
    }
    if (background === 'translucent') {
      return {
        textShadow: '0 1px 2px rgba(0, 0, 0, 0.65)',
        webkitTextStroke: '0px transparent',
      };
    }
    return {
      textShadow: '0 2px 6px rgba(0, 0, 0, 0.72)',
      webkitTextStroke: '0px transparent',
    };
  }

  const c = SUBTITLE_BORDER_COLOR_CSS[borderColor] ?? SUBTITLE_BORDER_COLOR_CSS.black;

  switch (borderStyle) {
    case 'thin':
      return {
        webkitTextStroke: `0.6px ${c}`,
        textShadow: [
          `1px 0 0 ${c}`,
          `-1px 0 0 ${c}`,
          `0 1px 0 ${c}`,
          `0 -1px 0 ${c}`,
          '0 1px 3px rgba(0, 0, 0, 0.85)',
        ].join(', '),
      };
    case 'thick':
      return {
        webkitTextStroke: `2.1px ${c}`,
        textShadow: [
          `2.5px 0 0 ${c}`,
          `-2.5px 0 0 ${c}`,
          `0 2.5px 0 ${c}`,
          `0 -2.5px 0 ${c}`,
          `2px 2px 0 ${c}`,
          `-2px -2px 0 ${c}`,
          `2px -2px 0 ${c}`,
          `-2px 2px 0 ${c}`,
          `1px 1px 0 ${c}`,
          `-1px -1px 0 ${c}`,
          '0 3px 8px rgba(0, 0, 0, 0.96)',
        ].join(', '),
      };
    case 'medium':
    default:
      return {
        webkitTextStroke: `1.25px ${c}`,
        textShadow: [
          `1.5px 0 0 ${c}`,
          `-1.5px 0 0 ${c}`,
          `0 1.5px 0 ${c}`,
          `0 -1.5px 0 ${c}`,
          `1.2px 1.2px 0 ${c}`,
          `-1.2px -1.2px 0 ${c}`,
          `1.2px -1.2px 0 ${c}`,
          `-1.2px 1.2px 0 ${c}`,
          '0 2px 5px rgba(0, 0, 0, 0.92)',
        ].join(', '),
      };
  }
}

export function getSubtitleBackgroundRules(
  bg: SubtitleBackground,
  borderStyle: SubtitleBorderStyle = 'medium',
  borderColor: SubtitleBorderColor = 'black',
): {
  backgroundColor: string;
  textShadow: string;
  webkitTextStroke: string;
} {
  const border = getSubtitleBorderRules(borderStyle, borderColor, bg);
  return {
    backgroundColor: getSubtitleBackgroundColor(bg),
    textShadow: border.textShadow,
    webkitTextStroke: border.webkitTextStroke,
  };
}

/**
 * Generates live CSS rules targeting `video.onair-player-video::cue` and Chromium's
 * text-track container so subtitles follow user preferences (including crisp font borders
 * via layered text-shadow + -webkit-text-stroke) and always lift cleanly above the bottom HUD.
 */
export function buildSubtitleCueCss(style: SubtitleStylePreferences): string {
  const fontSize = SUBTITLE_SIZE_CSS[style.size] ?? SUBTITLE_SIZE_CSS.medium;
  const color = SUBTITLE_COLOR_CSS[style.color] ?? SUBTITLE_COLOR_CSS.white;
  const fontFamily = SUBTITLE_FONT_CSS[style.font] ?? SUBTITLE_FONT_CSS.sans;
  const borderStyle = style.borderStyle ?? 'medium';
  const borderColor = style.borderColor ?? 'black';
  const rules = getSubtitleBackgroundRules(style.background, borderStyle, borderColor);
  const offset = SUBTITLE_OFFSET_PX[style.bottomOffset] ?? SUBTITLE_OFFSET_PX.medium;

  return [
    'video.onair-player-video::cue {',
    `  font-size: ${fontSize};`,
    `  color: ${color};`,
    `  font-family: ${fontFamily};`,
    `  background-color: ${rules.backgroundColor};`,
    `  text-shadow: ${rules.textShadow};`,
    `  -webkit-text-stroke: ${rules.webkitTextStroke};`,
    '  paint-order: stroke fill;',
    '  line-height: 1.38;',
    '  font-weight: 600;',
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
