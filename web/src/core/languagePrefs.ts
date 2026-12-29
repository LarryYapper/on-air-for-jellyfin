export interface LanguageOption {
  value: string;
  label: string;
}

export const AUDIO_LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: 'original', label: 'Original audio track (Default)' },
  { value: 'eng', label: 'English' },
  { value: 'ces', label: 'Czech (Čeština)' },
  { value: 'slk', label: 'Slovak (Slovenčina)' },
  { value: 'deu', label: 'German (Deutsch)' },
  { value: 'fra', label: 'French (Français)' },
  { value: 'spa', label: 'Spanish (Español)' },
  { value: 'pol', label: 'Polish (Polski)' },
  { value: 'ita', label: 'Italian (Italiano)' },
  { value: 'jpn', label: 'Japanese (日本語)' },
  { value: 'kor', label: 'Korean (한국어)' },
];

export const SUBTITLE_LANGUAGE_OPTIONS: readonly LanguageOption[] = [
  { value: 'off', label: 'Off (No auto subtitles)' },
  { value: 'eng', label: 'English' },
  { value: 'ces', label: 'Czech (Čeština)' },
  { value: 'slk', label: 'Slovak (Slovenčina)' },
  { value: 'deu', label: 'German (Deutsch)' },
  { value: 'fra', label: 'French (Français)' },
  { value: 'spa', label: 'Spanish (Español)' },
  { value: 'pol', label: 'Polish (Polski)' },
  { value: 'ita', label: 'Italian (Italiano)' },
  { value: 'jpn', label: 'Japanese (日本語)' },
  { value: 'kor', label: 'Korean (한국어)' },
];

const LANGUAGE_ALIASES: Record<string, readonly string[]> = {
  eng: ['eng', 'en', 'english'],
  ces: ['ces', 'cze', 'cs', 'czech', 'čeština', 'cestina'],
  slk: ['slk', 'slo', 'sk', 'slovak', 'slovenčina', 'slovencina'],
  deu: ['deu', 'ger', 'de', 'german', 'deutsch'],
  fra: ['fra', 'fre', 'fr', 'french', 'français', 'francais'],
  spa: ['spa', 'es', 'spanish', 'español', 'espanol'],
  pol: ['pol', 'pl', 'polish', 'polski'],
  ita: ['ita', 'it', 'italian', 'italiano'],
  jpn: ['jpn', 'ja', 'japanese'],
  kor: ['kor', 'ko', 'korean'],
};

export function matchesLanguageCode(
  trackLanguage: string | null | undefined,
  preferredCode: string | null | undefined,
  trackLabel?: string | null,
): boolean {
  const pref = (preferredCode ?? '').trim().toLowerCase();
  if (!pref || pref === 'original' || pref === 'off') return false;
  const aliases = LANGUAGE_ALIASES[pref] ?? [pref];
  const lang = (trackLanguage ?? '').trim().toLowerCase();
  if (lang && aliases.some((a) => lang === a || lang.startsWith(`${a}-`) || lang.startsWith(`${a}_`))) {
    return true;
  }
  const label = (trackLabel ?? '').trim().toLowerCase();
  if (label && aliases.some((a) => a.length >= 4 && label.includes(a))) {
    return true;
  }
  return false;
}

export function pickPreferredAudioIndex<T extends { index: number; language?: string; label?: string; isDefault?: boolean }>(
  tracks: readonly T[],
  preferredLanguage: string | null | undefined,
  serverDefaultIndex: number | null | undefined,
): number | null {
  if (tracks.length === 0) return serverDefaultIndex ?? null;
  const pref = (preferredLanguage ?? 'original').trim().toLowerCase();
  if (pref && pref !== 'original') {
    const matched = tracks.find((t) => matchesLanguageCode(t.language, pref, t.label));
    if (matched) return matched.index;
  }
  return serverDefaultIndex ?? tracks.find((t) => t.isDefault)?.index ?? tracks[0]?.index ?? null;
}

export function pickPreferredSubtitleIndex<T extends { index: number; language?: string; label?: string; vttUrl?: string }>(
  tracks: readonly T[],
  preferredLanguage: string | null | undefined,
  serverDefaultIndex: number | null | undefined,
): number | null {
  const pref = (preferredLanguage ?? 'off').trim().toLowerCase();
  if (!pref || pref === 'off') {
    return null;
  }
  const matchedWithVtt = tracks.find((t) => Boolean(t.vttUrl) && matchesLanguageCode(t.language, pref, t.label));
  if (matchedWithVtt) return matchedWithVtt.index;
  const matchedAny = tracks.find((t) => matchesLanguageCode(t.language, pref, t.label));
  if (matchedAny) return matchedAny.index;
  return serverDefaultIndex ?? null;
}
