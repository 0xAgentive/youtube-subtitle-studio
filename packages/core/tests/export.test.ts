import test from 'node:test';
import assert from 'node:assert/strict';
import {
  renderMarkdown,
  renderJson,
  renderCombinedDocument,
  generateItemExports,
  type VideoExportMetadata,
} from '../src/exportPlan.ts';
import { generateExportManifest, type ExportManifestItem } from '../src/exportManifest.ts';
import type { SubtitleCue } from '../src/subtitle/vtt.ts';

test('TXT/MD/JSON encodings are stable UTF-8 and semantically consistent (AT-019)', () => {
  const cues: SubtitleCue[] = [
    { startMs: 1000, endMs: 3000, text: 'Привет, мир!' },
    { startMs: 3500, endMs: 5000, text: 'Вторая строка субтитров.' },
  ];
  const meta: VideoExportMetadata = {
    videoId: 'test_vid_1',
    title: 'Тестовое видео',
    channelTitle: 'Тестовый канал',
    sourceUrl: 'https://www.youtube.com/watch?v=test_vid_1',
    languageCode: 'ru',
    captionKind: 'manual',
    extractedAt: '2026-09-08T12:00:00Z',
  };

  const md = renderMarkdown(cues, meta, true);
  assert.match(md, /# Тестовое видео/u);
  assert.match(md, /\*\*\[00:00:01\]\*\* Привет, мир!/u);

  const jsonStr = renderJson(cues, meta, true);
  const parsed = JSON.parse(jsonStr);
  assert.equal(parsed.metadata.videoId, 'test_vid_1');
  assert.equal(parsed.cues.length, 2);
  assert.equal(parsed.cues[0].text, 'Привет, мир!');

  const exports = generateItemExports(
    cues,
    'WEBVTT\n...',
    'vtt',
    meta,
    ['txt', 'md', 'json', 'vtt'],
    'test_output'
  );
  assert.equal(exports.length, 4);
  assert.ok(exports.find((e) => e.format === 'txt')?.content.includes('Привет, мир!'));
});

test('combined document follows frozen selection order with stable headings (AT-020)', () => {
  const item1 = {
    cues: [{ startMs: 0, endMs: 1000, text: 'Text 1' }],
    metadata: {
      videoId: 'v1',
      title: 'First Video',
      sourceUrl: 'https://youtube.com/watch?v=v1',
      languageCode: 'en',
      captionKind: 'manual' as const,
    },
  };
  const item2 = {
    cues: [{ startMs: 0, endMs: 2000, text: 'Text 2' }],
    metadata: {
      videoId: 'v2',
      title: 'Second Video',
      sourceUrl: 'https://youtube.com/watch?v=v2',
      languageCode: 'ru',
      captionKind: 'automatic' as const,
    },
  };

  const combinedMd = renderCombinedDocument([item1, item2], 'md');
  assert.ok(combinedMd.indexOf('First Video') < combinedMd.indexOf('Second Video'));
  assert.match(combinedMd, /## \[1\] First Video/u);
  assert.match(combinedMd, /## \[2\] Second Video/u);

  const combinedTxt = renderCombinedDocument([item1, item2], 'txt');
  assert.ok(combinedTxt.indexOf('First Video') < combinedTxt.indexOf('Second Video'));
  assert.match(combinedTxt, /--- \[1\/2\] First Video ---/u);
});

test('export manifest contains success/failure/provenance and stats (AT-021)', () => {
  const items: ExportManifestItem[] = [
    {
      index: 1,
      videoId: 'v1',
      title: 'Video 1',
      sourceUrl: 'https://youtube.com/watch?v=v1',
      status: 'completed',
      selectedLanguage: 'ru',
      captionKind: 'manual',
      rawArtifact: { path: 'raw/v1.vtt', sha256: 'abc1', sizeBytes: 123 },
    },
    {
      index: 2,
      videoId: 'v2',
      title: 'Video 2',
      sourceUrl: 'https://youtube.com/watch?v=v2',
      status: 'failed',
      errorCode: 'no_subtitles',
      errorMessage: 'No subtitles found for requested languages',
    },
  ];

  const manifest = generateExportManifest({
    appVersion: '1.0.0',
    engineLockSha256: 'deadbeef123',
    jobId: 'job-xyz',
    jobSpecHash: 'spec-hash-456',
    items,
  });

  assert.equal(manifest.stats.totalItems, 2);
  assert.equal(manifest.stats.completedItems, 1);
  assert.equal(manifest.stats.failedItems, 1);
  assert.equal(manifest.items[1].status, 'failed');
  assert.equal(manifest.items[1].errorCode, 'no_subtitles');
});
