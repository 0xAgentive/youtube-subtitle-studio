export interface SubtitleTrackFormat {
  ext?: string;
  url?: string;
  name?: string;
  protocol?: string;
}

export interface YtDlpSubtitleMetadata {
  language?: string | null;
  title?: string | null;
  subtitles?: Record<string, SubtitleTrackFormat[] | undefined>;
  automatic_captions?: Record<string, SubtitleTrackFormat[] | undefined>;
}

export interface SubtitleSelectionPolicy {
  languagePriority: string[];
  manualPolicy: 'prefer' | 'only' | 'include';
  automaticPolicy: 'fallback' | 'only' | 'include';
  translationFallback: {
    enabled: boolean;
    targetLanguage: string | null;
  };
}

export interface SelectedSubtitleTrack {
  trackKey: string;
  effectiveLanguage: string;
  ext: 'vtt' | 'srt';
  url: string;
  captionKind: 'manual' | 'automatic' | 'translated';
  isTranslatedFallback: boolean;
  needsLanguageContentCheck: boolean;
  targetLanguages?: string[];
}

export interface SubtitleSelectionResult {
  selected: SelectedSubtitleTrack | null;
  availableNativeLanguages: string[];
}

export interface ScriptLanguageMatch {
  matched: boolean;
  matchedLanguage: string | null;
  cyrillicRatio: number;
  latinRatio: number;
  totalLetters: number;
}

const TRANSLATED_URL_PATTERN = /[?&]tlang=/i;
const CYRILLIC_TARGETS = new Set(['ru', 'uk', 'be', 'bg', 'sr', 'kk', 'mk']);
const LATIN_TARGETS = new Set(['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'tr', 'cs', 'sv', 'vi', 'id']);
const CJK_TARGETS = new Set(['zh', 'ja']);

export function isTranslatedTrackUrl(url: string): boolean {
  return TRANSLATED_URL_PATTERN.test(url);
}

export function normalizeBaseLanguage(lang: string): string {
  return lang.replace(/-orig$/i, '').trim().toLowerCase().split(/[-_]/)[0] || '';
}

function stripOrigSuffix(trackKey: string): string {
  return trackKey.replace(/-orig$/i, '').trim() || trackKey;
}

function isLiveChatKey(key: string): boolean {
  return key.toLowerCase() === 'live_chat' || key.toLowerCase().startsWith('live_chat');
}

export function pickBestSubtitleFormat(
  entries: SubtitleTrackFormat[] | undefined,
  allowTranslated: boolean
): { ext: 'vtt' | 'srt'; url: string; translated: boolean } | null {
  if (!Array.isArray(entries) || entries.length === 0) return null;

  const candidates: Array<{ ext: 'vtt' | 'srt'; url: string; translated: boolean }> = [];
  for (const entry of entries) {
    if (!entry || typeof entry.url !== 'string' || entry.url.trim().length === 0) continue;
    const ext = typeof entry.ext === 'string' ? entry.ext.toLowerCase() : '';
    if (ext !== 'vtt' && ext !== 'srt') continue;
    const translated = isTranslatedTrackUrl(entry.url);
    if (translated && !allowTranslated) continue;
    candidates.push({ ext, url: entry.url, translated });
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.translated !== b.translated) return a.translated ? 1 : -1;
    if (a.ext !== b.ext) return a.ext === 'vtt' ? -1 : 1;
    return 0;
  });

  return candidates[0];
}

function inferPreferredLanguagesFromTitle(title: string | null | undefined): string[] {
  if (!title || typeof title !== 'string') return [];
  const cyrillic = (title.match(/\p{Script=Cyrillic}/gu) || []).length;
  const latin = (title.match(/\p{Script=Latin}/gu) || []).length;
  const cjk = (title.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
  const hangul = (title.match(/\p{Script=Hangul}/gu) || []).length;
  const arabic = (title.match(/\p{Script=Arabic}/gu) || []).length;

  if (cyrillic >= 3 && cyrillic >= latin * 0.4) return ['ru', 'uk', 'be'];
  if (cjk >= 2) return ['ja', 'zh'];
  if (hangul >= 2) return ['ko'];
  if (arabic >= 3) return ['ar'];
  if (latin >= 4) return ['en'];
  return [];
}

function findNativeTrackInDict(
  dict: Record<string, SubtitleTrackFormat[] | undefined> | undefined,
  requestedLang: string | null | undefined
): { trackKey: string; format: { ext: 'vtt' | 'srt'; url: string; translated: boolean } } | null {
  if (!dict || !requestedLang) return null;
  const reqTrimmed = requestedLang.trim();
  if (!reqTrimmed) return null;
  const reqLower = reqTrimmed.toLowerCase();
  const baseLang = normalizeBaseLanguage(reqTrimmed);

  const keys = Object.keys(dict).filter((k) => !isLiveChatKey(k));
  if (keys.length === 0) return null;

  // 1. Prefer <lang>-orig (explicit native original track)
  const origKey = keys.find((k) => k.toLowerCase() === `${reqLower}-orig`);
  if (origKey) {
    const fmt = pickBestSubtitleFormat(dict[origKey], false);
    if (fmt) return { trackKey: origKey, format: fmt };
  }

  // 2. Exact <lang> only if a non-tlang VTT/SRT format exists
  const exactKey = keys.find((k) => k.toLowerCase() === reqLower);
  if (exactKey) {
    const fmt = pickBestSubtitleFormat(dict[exactKey], false);
    if (fmt) return { trackKey: exactKey, format: fmt };
  }

  // 3. Base-language prefix match, preferring *-orig
  if (baseLang) {
    const prefixKeys = keys.filter((k) => normalizeBaseLanguage(k) === baseLang);
    prefixKeys.sort((a, b) => {
      const aOrig = a.toLowerCase().endsWith('-orig') ? 0 : 1;
      const bOrig = b.toLowerCase().endsWith('-orig') ? 0 : 1;
      return aOrig - bOrig;
    });
    for (const key of prefixKeys) {
      const fmt = pickBestSubtitleFormat(dict[key], false);
      if (fmt) return { trackKey: key, format: fmt };
    }
  }

  return null;
}

function collectAvailableNativeLanguages(meta: YtDlpSubtitleMetadata): string[] {
  const seen = new Set<string>();
  const addFromDict = (dict: Record<string, SubtitleTrackFormat[] | undefined> | undefined) => {
    if (!dict) return;
    for (const [key, entries] of Object.entries(dict)) {
      if (isLiveChatKey(key)) continue;
      if (pickBestSubtitleFormat(entries, false)) {
        seen.add(stripOrigSuffix(key));
      }
    }
  };
  addFromDict(meta.subtitles);
  addFromDict(meta.automatic_captions);
  return Array.from(seen);
}

function findFirstNativeTrack(
  dict: Record<string, SubtitleTrackFormat[] | undefined> | undefined,
  preferOrig: boolean
): { trackKey: string; format: { ext: 'vtt' | 'srt'; url: string; translated: boolean } } | null {
  if (!dict) return null;
  const keys = Object.keys(dict).filter((k) => !isLiveChatKey(k));
  if (preferOrig) {
    const origKeys = keys.filter((k) => k.toLowerCase().endsWith('-orig'));
    for (const key of origKeys) {
      const fmt = pickBestSubtitleFormat(dict[key], false);
      if (fmt) return { trackKey: key, format: fmt };
    }
  }
  for (const key of keys) {
    const fmt = pickBestSubtitleFormat(dict[key], false);
    if (fmt) return { trackKey: key, format: fmt };
  }
  return null;
}

export function selectTranslatedFallbackTrack(
  meta: YtDlpSubtitleMetadata,
  policy: SubtitleSelectionPolicy
): SelectedSubtitleTrack | null {
  if (!policy.translationFallback.enabled) return null;
  const includeAutomatic = policy.manualPolicy !== 'only';
  if (!includeAutomatic) return null;
  const targetLang = (policy.translationFallback.targetLanguage || policy.languagePriority[0] || '').trim();
  if (!targetLang || targetLang.toLowerCase() === 'all') return null;
  const autoDict = meta.automatic_captions;
  if (!autoDict) return null;

  const targetLower = targetLang.toLowerCase();
  const keys = Object.keys(autoDict).filter((k) => !isLiveChatKey(k));
  const candidateKey =
    keys.find((k) => k.toLowerCase() === targetLower) ||
    keys.find((k) => normalizeBaseLanguage(k) === normalizeBaseLanguage(targetLang));
  if (!candidateKey) return null;

  const fmt = pickBestSubtitleFormat(autoDict[candidateKey], true);
  if (!fmt) return null;

  return {
    trackKey: candidateKey,
    effectiveLanguage: stripOrigSuffix(candidateKey),
    ext: fmt.ext,
    url: fmt.url,
    captionKind: fmt.translated ? 'translated' : 'automatic',
    isTranslatedFallback: fmt.translated,
    needsLanguageContentCheck: false,
  };
}

export function selectBestSubtitleTrack(
  meta: YtDlpSubtitleMetadata,
  policy: SubtitleSelectionPolicy
): SubtitleSelectionResult {
  const availableNativeLanguages = collectAvailableNativeLanguages(meta);
  const includeManual = policy.automaticPolicy !== 'only';
  const includeAutomatic = policy.manualPolicy !== 'only';
  const isAllMode =
    policy.languagePriority.length === 0 ||
    (policy.languagePriority.length === 1 && policy.languagePriority[0].toLowerCase() === 'all');

  // Priority 1: Manual subtitles (never translated tlang=)
  if (includeManual && meta.subtitles) {
    if (isAllMode) {
      const byVideoLang = findNativeTrackInDict(meta.subtitles, meta.language);
      let byTitleLang: ReturnType<typeof findNativeTrackInDict> = null;
      if (!byVideoLang) {
        for (const hintLang of inferPreferredLanguagesFromTitle(meta.title)) {
          byTitleLang = findNativeTrackInDict(meta.subtitles, hintLang);
          if (byTitleLang) break;
        }
      }
      const picked = byVideoLang || byTitleLang || findFirstNativeTrack(meta.subtitles, false);
      if (picked) {
        return {
          selected: {
            trackKey: picked.trackKey,
            effectiveLanguage: stripOrigSuffix(picked.trackKey),
            ext: picked.format.ext,
            url: picked.format.url,
            captionKind: 'manual',
            isTranslatedFallback: false,
            needsLanguageContentCheck: false,
          },
          availableNativeLanguages,
        };
      }
    } else {
      for (const lang of policy.languagePriority) {
        const picked = findNativeTrackInDict(meta.subtitles, lang);
        if (picked) {
          return {
            selected: {
              trackKey: picked.trackKey,
              effectiveLanguage: stripOrigSuffix(picked.trackKey),
              ext: picked.format.ext,
              url: picked.format.url,
              captionKind: 'manual',
              isTranslatedFallback: false,
              needsLanguageContentCheck: false,
            },
            availableNativeLanguages,
          };
        }
      }
    }
  }

  // Priority 2: Native non-translated automatic captions
  if (includeAutomatic && meta.automatic_captions) {
    if (isAllMode) {
      const byVideoLang = findNativeTrackInDict(meta.automatic_captions, meta.language);
      let byTitleLang: ReturnType<typeof findNativeTrackInDict> = null;
      if (!byVideoLang) {
        for (const hintLang of inferPreferredLanguagesFromTitle(meta.title)) {
          byTitleLang = findNativeTrackInDict(meta.automatic_captions, hintLang);
          if (byTitleLang) break;
        }
      }
      const picked =
        byVideoLang ||
        byTitleLang ||
        findFirstNativeTrack(meta.automatic_captions, true) ||
        findFirstNativeTrack(meta.automatic_captions, false);
      if (picked) {
        return {
          selected: {
            trackKey: picked.trackKey,
            effectiveLanguage: stripOrigSuffix(picked.trackKey),
            ext: picked.format.ext,
            url: picked.format.url,
            captionKind: 'automatic',
            isTranslatedFallback: false,
            needsLanguageContentCheck: false,
          },
          availableNativeLanguages,
        };
      }
    } else {
      for (const lang of policy.languagePriority) {
        const picked = findNativeTrackInDict(meta.automatic_captions, lang);
        if (picked) {
          return {
            selected: {
              trackKey: picked.trackKey,
              effectiveLanguage: stripOrigSuffix(picked.trackKey),
              ext: picked.format.ext,
              url: picked.format.url,
              captionKind: 'automatic',
              isTranslatedFallback: false,
              needsLanguageContentCheck: false,
            },
            availableNativeLanguages,
          };
        }
      }

      // Mislabeled-stream native *-orig candidate (check actual transcript script after fast fetch)
      const origKeys = Object.keys(meta.automatic_captions).filter(
        (k) => !isLiveChatKey(k) && k.toLowerCase().endsWith('-orig')
      );
      for (const origKey of origKeys) {
        const fmt = pickBestSubtitleFormat(meta.automatic_captions[origKey], false);
        if (fmt) {
          return {
            selected: {
              trackKey: origKey,
              effectiveLanguage: stripOrigSuffix(origKey),
              ext: fmt.ext,
              url: fmt.url,
              captionKind: 'automatic',
              isTranslatedFallback: false,
              needsLanguageContentCheck: true,
              targetLanguages: [...policy.languagePriority],
            },
            availableNativeLanguages,
          };
        }
      }

      const videoLangNative = findNativeTrackInDict(meta.automatic_captions, meta.language);
      if (videoLangNative) {
        return {
          selected: {
            trackKey: videoLangNative.trackKey,
            effectiveLanguage: stripOrigSuffix(videoLangNative.trackKey),
            ext: videoLangNative.format.ext,
            url: videoLangNative.format.url,
            captionKind: 'automatic',
            isTranslatedFallback: false,
            needsLanguageContentCheck: true,
            targetLanguages: [...policy.languagePriority],
          },
          availableNativeLanguages,
        };
      }
    }
  }

  // Priority 3: Translated tlang= fallback ONLY when explicitly enabled
  const translated = selectTranslatedFallbackTrack(meta, policy);
  if (translated) {
    return { selected: translated, availableNativeLanguages };
  }

  return { selected: null, availableNativeLanguages };
}

export function detectScriptLanguageMatch(
  rawVttOrSrt: string,
  targetLanguages: string[]
): ScriptLanguageMatch {
  const lines = rawVttOrSrt.split(/\r?\n/u);
  const textParts: string[] = [];
  let skippingNoteBlock = false;

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      skippingNoteBlock = false;
      continue;
    }
    if (skippingNoteBlock) continue;
    if (/^NOTE\b/i.test(trimmed)) {
      skippingNoteBlock = true;
      continue;
    }
    if (/^(WEBVTT|Kind:|Language:|STYLE\b|REGION\b)/i.test(trimmed)) continue;
    if (trimmed.includes('-->')) continue;
    if (/^\d+$/.test(trimmed)) continue;
    textParts.push(trimmed.replace(/<[^>]*>/g, ' '));
  }

  const cleanText = textParts.join(' ');
  const totalLetters = (cleanText.match(/\p{Letter}/gu) || []).length;
  if (totalLetters < 10) {
    return {
      matched: false,
      matchedLanguage: null,
      cyrillicRatio: 0,
      latinRatio: 0,
      totalLetters,
    };
  }

  const cyrillicCount = (cleanText.match(/\p{Script=Cyrillic}/gu) || []).length;
  const latinCount = (cleanText.match(/\p{Script=Latin}/gu) || []).length;
  const cjkCount = (cleanText.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu) || []).length;
  const hangulCount = (cleanText.match(/\p{Script=Hangul}/gu) || []).length;
  const arabicCount = (cleanText.match(/\p{Script=Arabic}/gu) || []).length;

  const cyrillicRatio = cyrillicCount / totalLetters;
  const latinRatio = latinCount / totalLetters;
  const cjkRatio = cjkCount / totalLetters;
  const hangulRatio = hangulCount / totalLetters;
  const arabicRatio = arabicCount / totalLetters;

  for (const target of targetLanguages) {
    const base = normalizeBaseLanguage(target);
    if (!base) continue;
    if (CYRILLIC_TARGETS.has(base) && cyrillicRatio >= 0.15) {
      return { matched: true, matchedLanguage: base, cyrillicRatio, latinRatio, totalLetters };
    }
    if (LATIN_TARGETS.has(base) && latinRatio >= 0.55 && cyrillicRatio < 0.15) {
      return { matched: true, matchedLanguage: base, cyrillicRatio, latinRatio, totalLetters };
    }
    if (CJK_TARGETS.has(base) && cjkRatio >= 0.15) {
      return { matched: true, matchedLanguage: base, cyrillicRatio, latinRatio, totalLetters };
    }
    if (base === 'ko' && hangulRatio >= 0.15) {
      return { matched: true, matchedLanguage: base, cyrillicRatio, latinRatio, totalLetters };
    }
    if (base === 'ar' && arabicRatio >= 0.15) {
      return { matched: true, matchedLanguage: base, cyrillicRatio, latinRatio, totalLetters };
    }
  }

  return {
    matched: false,
    matchedLanguage: null,
    cyrillicRatio,
    latinRatio,
    totalLetters,
  };
}
