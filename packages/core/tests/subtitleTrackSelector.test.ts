import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isTranslatedTrackUrl,
  pickBestSubtitleFormat,
  selectBestSubtitleTrack,
  detectScriptLanguageMatch,
  type YtDlpSubtitleMetadata,
  type SubtitleSelectionPolicy,
} from '../src/subtitleTrackSelector.ts';

const basePolicy: SubtitleSelectionPolicy = {
  languagePriority: ['ru'],
  manualPolicy: 'prefer',
  automaticPolicy: 'fallback',
  translationFallback: { enabled: false, targetLanguage: null },
};

test('isTranslatedTrackUrl detects tlang query parameter', () => {
  assert.equal(
    isTranslatedTrackUrl('https://www.youtube.com/api/timedtext?v=abc12345678&lang=en&tlang=ru&fmt=vtt'),
    true
  );
  assert.equal(
    isTranslatedTrackUrl('https://www.youtube.com/api/timedtext?v=abc12345678&lang=ru&fmt=vtt'),
    false
  );
  assert.equal(
    isTranslatedTrackUrl('https://www.youtube.com/api/timedtext?v=abc12345678&tlang=en&fmt=vtt'),
    true
  );
});

test('pickBestSubtitleFormat rejects translated URLs when allowTranslated is false', () => {
  const entries = [
    { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid1&lang=en&tlang=ru&fmt=vtt' },
    { ext: 'srt', url: 'https://www.youtube.com/api/timedtext?v=vid1&lang=ru&fmt=srt' },
  ];
  const nativeOnly = pickBestSubtitleFormat(entries, false);
  assert.equal(nativeOnly?.ext, 'srt');
  assert.equal(nativeOnly?.translated, false);

  const vttTranslatedOnly = [
    { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid1&lang=en&tlang=ru&fmt=vtt' },
  ];
  assert.equal(pickBestSubtitleFormat(vttTranslatedOnly, false), null);
  assert.equal(pickBestSubtitleFormat(vttTranslatedOnly, true)?.translated, true);
});

test('all mode picks ru-orig over dual ru entry with tlang=ru first', () => {
  const meta: YtDlpSubtitleMetadata = {
    language: 'ru',
    automatic_captions: {
      ru: [
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_dual_ru&lang=en&tlang=ru&fmt=vtt' },
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_dual_ru&lang=ru&fmt=vtt' },
      ],
      'ru-orig': [
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_dual_ru&lang=ru&variant=orig&fmt=vtt' },
      ],
    },
  };

  const result = selectBestSubtitleTrack(meta, {
    ...basePolicy,
    languagePriority: ['all'],
  });
  assert.ok(result.selected);
  assert.equal(result.selected.trackKey, 'ru-orig');
  assert.equal(result.selected.effectiveLanguage, 'ru');
  assert.equal(result.selected.isTranslatedFallback, false);
  assert.equal(result.selected.needsLanguageContentCheck, false);
  assert.equal(isTranslatedTrackUrl(result.selected.url), false);
});

test('explicit ru with mislabeled en-orig returns needsLanguageContentCheck and script check distinguishes RU vs EN', () => {
  const meta: YtDlpSubtitleMetadata = {
    language: 'en',
    automatic_captions: {
      ru: [
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_mislabeled&lang=en&tlang=ru&fmt=vtt' },
      ],
      'en-orig': [
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_mislabeled&lang=en&fmt=vtt' },
      ],
    },
  };

  const result = selectBestSubtitleTrack(meta, basePolicy);
  assert.ok(result.selected);
  assert.equal(result.selected.trackKey, 'en-orig');
  assert.equal(result.selected.needsLanguageContentCheck, true);
  assert.equal(result.selected.isTranslatedFallback, false);
  assert.deepEqual(result.selected.targetLanguages, ['ru']);

  const ruTechVtt = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:03.000
Добрый день всем зрителям подкаста. Сегодня обсудим AI LLM MCP SDK и API.
`;
  const ruCheck = detectScriptLanguageMatch(ruTechVtt, ['ru']);
  assert.equal(ruCheck.matched, true);
  assert.equal(ruCheck.matchedLanguage, 'ru');
  assert.ok(ruCheck.cyrillicRatio >= 0.15);

  const enVtt = `WEBVTT
Kind: captions
Language: en

00:00:00.000 --> 00:00:03.000
Research sites made simple. Welcome to the engineering overview episode.
`;
  const enCheck = detectScriptLanguageMatch(enVtt, ['ru']);
  assert.equal(enCheck.matched, false);
  assert.equal(enCheck.matchedLanguage, null);
});

test('explicit ru never selects tlang=ru when translationFallback is disabled', () => {
  const meta: YtDlpSubtitleMetadata = {
    language: 'en',
    automatic_captions: {
      ru: [
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_tlang_only&lang=en&tlang=ru&fmt=vtt' },
      ],
    },
  };

  const result = selectBestSubtitleTrack(meta, basePolicy);
  assert.equal(result.selected, null);
});

test('translationFallback enabled returns translated track marked isTranslatedFallback', () => {
  const meta: YtDlpSubtitleMetadata = {
    language: 'en',
    automatic_captions: {
      ru: [
        { ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_tlang_only&lang=en&tlang=ru&fmt=vtt' },
      ],
    },
  };

  const result = selectBestSubtitleTrack(meta, {
    ...basePolicy,
    translationFallback: { enabled: true, targetLanguage: 'ru' },
  });
  assert.ok(result.selected);
  assert.equal(result.selected.captionKind, 'translated');
  assert.equal(result.selected.isTranslatedFallback, true);
  assert.equal(result.selected.needsLanguageContentCheck, false);
});

test('manual subtitles are preferred over automatic captions when manualPolicy is prefer', () => {
  const meta: YtDlpSubtitleMetadata = {
    language: 'ru',
    subtitles: {
      live_chat: [{ ext: 'json', url: 'https://example.com/chat.json' }],
      ru: [{ ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_manual&lang=ru&fmt=vtt' }],
    },
    automatic_captions: {
      'ru-orig': [{ ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_manual&kind=asr&lang=ru&fmt=vtt' }],
    },
  };

  const result = selectBestSubtitleTrack(meta, basePolicy);
  assert.ok(result.selected);
  assert.equal(result.selected.captionKind, 'manual');
  assert.equal(result.selected.trackKey, 'ru');
  assert.deepEqual(result.availableNativeLanguages, ['ru']);
});

test('all mode prefers title-script language over alphabetical first dubbed *-orig track', () => {
  const meta: YtDlpSubtitleMetadata = {
    language: 'en-US',
    title: 'Самоулучшение систем искусственного интеллекта: свобода и границы',
    automatic_captions: {
      'ar-orig': [{ ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_dubbed&lang=ar&variant=orig&fmt=vtt' }],
      'de-DE-orig': [{ ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_dubbed&lang=de&variant=orig&fmt=vtt' }],
      'ru-orig': [{ ext: 'vtt', url: 'https://www.youtube.com/api/timedtext?v=vid_dubbed&lang=ru&variant=orig&fmt=vtt' }],
    },
  };

  const result = selectBestSubtitleTrack(meta, {
    ...basePolicy,
    languagePriority: ['all'],
  });
  assert.ok(result.selected);
  assert.equal(result.selected.trackKey, 'ru-orig');
  assert.equal(result.selected.effectiveLanguage, 'ru');
  assert.equal(result.selected.isTranslatedFallback, false);
});
