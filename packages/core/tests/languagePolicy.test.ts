import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCaption, type AvailableCaption, RUSSIAN_PRESET, ENGLISH_PRESET } from '../src/languagePolicy.ts';

test('manual preferred then automatic fallback chooses correct caption (AT-011)', () => {
  const captions: AvailableCaption[] = [
    { languageCode: 'ru', isAuto: true },
    { languageCode: 'en', isAuto: false },
    { languageCode: 'es', isAuto: false },
  ];

  // Under Russian preset: priority ['ru', 'en']. 'ru' is only auto, 'en' is manual.
  // Manual is preferred: so manual 'en' matches before auto 'ru'
  const result1 = resolveCaption(captions, RUSSIAN_PRESET);
  assert.equal(result1.kind, 'manual');
  assert.equal(result1.selectedLanguage, 'en');

  // If manual 'ru' is available, it is chosen first
  const captionsWithRuManual: AvailableCaption[] = [
    { languageCode: 'ru', isAuto: false },
    { languageCode: 'en', isAuto: false },
  ];
  const result2 = resolveCaption(captionsWithRuManual, RUSSIAN_PRESET);
  assert.equal(result2.kind, 'manual');
  assert.equal(result2.selectedLanguage, 'ru');

  // If only auto captions exist, fallback to auto
  const onlyAuto: AvailableCaption[] = [
    { languageCode: 'ru', isAuto: true },
    { languageCode: 'de', isAuto: true },
  ];
  const result3 = resolveCaption(onlyAuto, RUSSIAN_PRESET);
  assert.equal(result3.kind, 'automatic');
  assert.equal(result3.selectedLanguage, 'ru');
  assert.equal(result3.isFallback, true);
});

test('translation fallback occurs only when enabled and is labeled translated (AT-012)', () => {
  const onlyFr: AvailableCaption[] = [
    { languageCode: 'fr', isAuto: false, ext: 'vtt' },
  ];

  // Translation disabled: no match found
  const noTrans = resolveCaption(onlyFr, {
    ...RUSSIAN_PRESET,
    translationFallback: { enabled: false, targetLanguage: 'ru' },
  });
  assert.equal(noTrans.kind, 'none');

  // Translation enabled: fallback to translated
  const withTrans = resolveCaption(onlyFr, {
    ...RUSSIAN_PRESET,
    translationFallback: { enabled: true, targetLanguage: 'ru' },
  });
  assert.equal(withTrans.kind, 'translated');
  assert.equal(withTrans.selectedLanguage, 'ru');
  assert.equal(withTrans.isFallback, true);
});

test('manual only and automatic only policies filter strictly (AT-011-EXT)', () => {
  const captions: AvailableCaption[] = [
    { languageCode: 'ru', isAuto: true },
    { languageCode: 'en', isAuto: false },
  ];

  // Manual only: ignores auto 'ru', picks manual 'en'
  const manualOnly = resolveCaption(captions, {
    priority: ['ru', 'en'],
    manualPolicy: 'only',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
  });
  assert.equal(manualOnly.kind, 'manual');
  assert.equal(manualOnly.selectedLanguage, 'en');

  // Manual only with no manual match: returns 'none'
  const manualOnlyNoMatch = resolveCaption([{ languageCode: 'ru', isAuto: true }], {
    priority: ['ru'],
    manualPolicy: 'only',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
  });
  assert.equal(manualOnlyNoMatch.kind, 'none');

  // Automatic only: skips manual 'en', picks auto 'ru'
  const autoOnly = resolveCaption(captions, {
    priority: ['ru', 'en'],
    manualPolicy: 'prefer',
    automaticPolicy: 'only',
    translationFallback: { enabled: false, targetLanguage: null },
  });
  assert.equal(autoOnly.kind, 'automatic');
  assert.equal(autoOnly.selectedLanguage, 'ru');
});
