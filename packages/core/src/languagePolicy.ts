export type CaptionKind = 'manual' | 'automatic' | 'translated';

export interface AvailableCaption {
  languageCode: string; // e.g. 'ru', 'en', 'es', 'ru-RU'
  isAuto: boolean;
  name?: string;
  ext?: string;
  url?: string;
}

export interface LanguagePolicyConfig {
  priority: string[]; // e.g. ['ru', 'en']
  manualPolicy: 'prefer' | 'only' | 'include';
  automaticPolicy: 'fallback' | 'only' | 'include';
  translationFallback: {
    enabled: boolean;
    targetLanguage: string | null;
  };
}

export interface ResolvedCaption {
  caption: AvailableCaption | null;
  kind: CaptionKind | 'none';
  selectedLanguage: string | null;
  isFallback: boolean;
  reason: string;
}

export const RUSSIAN_PRESET: LanguagePolicyConfig = {
  priority: ['ru', 'en'],
  manualPolicy: 'prefer',
  automaticPolicy: 'fallback',
  translationFallback: { enabled: false, targetLanguage: 'ru' },
};

export const ENGLISH_PRESET: LanguagePolicyConfig = {
  priority: ['en', 'ru'],
  manualPolicy: 'prefer',
  automaticPolicy: 'fallback',
  translationFallback: { enabled: false, targetLanguage: 'en' },
};

export function normalizeLangCode(code: string): string {
  return code.toLowerCase().trim().replace(/_/gu, '-').split('-')[0];
}

export function matchLanguage(availableCode: string, targetCode: string): boolean {
  const normAvail = availableCode.toLowerCase().trim().replace(/_/gu, '-');
  const normTarget = targetCode.toLowerCase().trim().replace(/_/gu, '-');
  if (normAvail === normTarget) return true;
  return normalizeLangCode(normAvail) === normalizeLangCode(normTarget);
}

export function resolveCaption(
  availableCaptions: AvailableCaption[],
  policy: LanguagePolicyConfig
): ResolvedCaption {
  if (!availableCaptions.length) {
    return {
      caption: null,
      kind: 'none',
      selectedLanguage: null,
      isFallback: false,
      reason: 'no_subtitles_available',
    };
  }

  const manualList = availableCaptions.filter((c) => !c.isAuto);
  const autoList = availableCaptions.filter((c) => c.isAuto);

  // 1. Check manual captions across priority list
  if (policy.automaticPolicy !== 'only') {
    if (policy.manualPolicy === 'prefer' || policy.manualPolicy === 'only' || policy.manualPolicy === 'include') {
      for (const targetLang of policy.priority) {
        const found = manualList.find((c) => matchLanguage(c.languageCode, targetLang));
        if (found) {
          return {
            caption: found,
            kind: 'manual',
            selectedLanguage: found.languageCode,
            isFallback: false,
            reason: `manual_match:${found.languageCode}`,
          };
        }
      }
    }
  }

  // 2. If manualOnly is active, do not fallback to automatic
  if (policy.manualPolicy === 'only') {
    return {
      caption: null,
      kind: 'none',
      selectedLanguage: null,
      isFallback: false,
      reason: 'no_matching_manual_subtitles',
    };
  }

  // 3. Fallback to automatic captions across priority list
  if (policy.automaticPolicy === 'fallback' || policy.automaticPolicy === 'include' || policy.automaticPolicy === 'only') {
    for (const targetLang of policy.priority) {
      const found = autoList.find((c) => matchLanguage(c.languageCode, targetLang));
      if (found) {
        return {
          caption: found,
          kind: 'automatic',
          selectedLanguage: found.languageCode,
          isFallback: true,
          reason: `automatic_fallback_match:${found.languageCode}`,
        };
      }
    }
  }

  // 4. Translation fallback if enabled
  if (policy.translationFallback.enabled) {
    const target = policy.translationFallback.targetLanguage || policy.priority[0] || 'en';
    // If any caption exists (manual or auto), we can request translation
    const sourceBase = manualList[0] || autoList[0];
    if (sourceBase) {
      return {
        caption: {
          languageCode: target,
          isAuto: true,
          name: `Translated to ${target}`,
          ext: sourceBase.ext,
          url: sourceBase.url,
        },
        kind: 'translated',
        selectedLanguage: target,
        isFallback: true,
        reason: `translated_fallback_to:${target}`,
      };
    }
  }

  return {
    caption: null,
    kind: 'none',
    selectedLanguage: null,
    isFallback: false,
    reason: 'no_matching_language_in_priority',
  };
}
