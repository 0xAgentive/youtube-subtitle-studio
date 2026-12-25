import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, JobsRepository, JobItemsRepository, TranscriptsRepository } from '@subtitle-studio/persistence';
import { JobScheduler } from '../../apps/desktop/src/main/jobScheduler.ts';
import { processJobItem } from '../../apps/desktop/src/main/jobWorker.ts';
import type { JobSpecV1 } from '@subtitle-studio/contracts';

test('export pipeline preserves raw files, normalizes UTF-8, builds combined document and export manifest (AT-017..AT-021)', async () => {
  const workDir = await mkdtemp(join(tmpdir(), 'sub-export-test-'));
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  // Sample raw VTT content with duplicate cues, sound cues, and utf-8 text
  const sampleVtt = `WEBVTT

00:00:01.000 --> 00:00:03.000
[Аплодисменты]

00:00:03.000 --> 00:00:05.000
Привет, мир!

00:00:05.000 --> 00:00:06.000
Привет, мир!

00:00:06.000 --> 00:00:08.000
Тестирование YouTube Subtitle Studio.
`;

  // Mock processor that writes sample VTT and runs normalizer/exporter
  const mockProcessor = async (params: any, items: JobItemsRepository, transcripts: TranscriptsRepository) => {
    const rawDir = join(params.spec.outputDirectory, 'raw');
    const { mkdir, writeFile } = await import('node:fs/promises');
    await mkdir(rawDir, { recursive: true });

    const rawFile = join(rawDir, `${params.videoId}.vtt`);
    await writeFile(rawFile, sampleVtt, 'utf8');

    // Run real normalization and export logic
    const { parseVtt, normalizeCues, generateItemExports, computeSha256 } = await import('@subtitle-studio/core');
    const parsed = parseVtt(sampleVtt);
    const normalized = normalizeCues(parsed, { preserveSoundCues: params.spec.preserveSoundCues });

    const baseName = params.title;
    const exports = generateItemExports(
      normalized,
      sampleVtt,
      'vtt',
      {
        videoId: params.videoId,
        title: params.title,
        channelTitle: params.channelTitle,
        sourceUrl: params.sourceUrl,
        languageCode: 'ru',
        captionKind: 'manual',
      },
      params.spec.formats,
      join(params.spec.outputDirectory, baseName),
      params.spec.includeTimestamps
    );

    for (const exp of exports) {
      await writeFile(exp.filename, exp.content, 'utf8');
    }

    const plainText = normalized.map((c) => c.text).join('\n');
    const rawSha256 = computeSha256(sampleVtt);
    const normSha256 = computeSha256(plainText);

    transcripts.upsertTranscript({
      id: `transcript_${params.videoId}_ru`,
      videoId: params.videoId,
      languageCode: 'ru',
      subtitleKind: 'manual',
      title: params.title,
      channel: params.channelTitle,
      sourceUrl: params.sourceUrl,
      cueCount: normalized.length,
      plainText,
      cueJson: JSON.stringify(normalized),
      rawFilePath: rawFile,
      rawSha256,
      normalizedFilePath: join(params.spec.outputDirectory, `${baseName}.txt`),
      normalizedSha256: normSha256,
    });

    items.updateItem(params.itemId, {
      state: 'completed',
      rawPath: rawFile,
      rawSha256,
      normalizedPath: join(params.spec.outputDirectory, `${baseName}.txt`),
      normalizedSha256: normSha256,
      languageSelected: 'ru',
      subtitleKind: 'manual',
    });

    return { success: true };
  };

  const scheduler = new JobScheduler(
    jobsRepo,
    itemsRepo,
    transcriptsRepo,
    { executablePath: 'yt-dlp-dummy' },
    mockProcessor
  );

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/watch?v=vid1'],
    selectedVideoIds: ['vid1', 'vid2'],
    selectionOrder: ['vid1', 'vid2'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt', 'md', 'json', 'srt'],
    combinedOutput: true,
    includeTimestamps: true,
    preserveSoundCues: false, // Strip sound cues
    outputDirectory: workDir,
    concurrency: 2,
    engineLockSha256: 'pinned-lock-sha-test',
  };

  const job = jobsRepo.createJob({
    id: 'export-job-1',
    spec,
    sourceUrls: spec.sourceUrls,
  });

  itemsRepo.insertJobItems([
    { id: 'it-vid1', jobId: 'export-job-1', videoId: 'vid1', sourceUrl: 'https://youtube.com/watch?v=vid1', title: 'Video One', languageRequested: ['ru'] },
    { id: 'it-vid2', jobId: 'export-job-1', videoId: 'vid2', sourceUrl: 'https://youtube.com/watch?v=vid2', title: 'Video Two', languageRequested: ['ru'] },
  ]);

  // Execute job and wait for completion
  const completionPromise = new Promise<void>((resolve) => {
    scheduler.on('job:finished', () => resolve());
  });

  await scheduler.startJobExecution('export-job-1');
  await completionPromise;

  // 1. Verify raw file preservation (AT-017)
  const rawVid1 = join(workDir, 'raw', 'vid1.vtt');
  const rawVid2 = join(workDir, 'raw', 'vid2.vtt');
  assert.ok(existsSync(rawVid1), 'raw/vid1.vtt must exist');
  assert.ok(existsSync(rawVid2), 'raw/vid2.vtt must exist');
  assert.equal(await readFile(rawVid1, 'utf8'), sampleVtt);

  // 2. Verify individual exported formats (AT-019)
  const txt1 = join(workDir, 'Video One.txt');
  const md1 = join(workDir, 'Video One.md');
  const json1 = join(workDir, 'Video One.json');
  const srt1 = join(workDir, 'Video One.srt');
  assert.ok(existsSync(txt1), 'Video One.txt must exist');
  assert.ok(existsSync(md1), 'Video One.md must exist');
  assert.ok(existsSync(json1), 'Video One.json must exist');
  assert.ok(existsSync(srt1), 'Video One.srt must exist');

  // Verify sound cues stripped per spec (preserveSoundCues: false)
  const txtContent = await readFile(txt1, 'utf8');
  assert.ok(!txtContent.includes('[Аплодисменты]'), 'Sound cues should be stripped');
  assert.ok(txtContent.includes('Привет, мир!'), 'Text cues preserved');

  // Verify adjacent duplicate removed: "Привет, мир!" was repeated consecutively in sampleVtt
  const occurrences = (txtContent.match(/Привет, мир!/g) || []).length;
  assert.equal(occurrences, 1, 'Adjacent duplicate must be deduplicated to exactly 1');

  // 3. Verify combined document generation (AT-020)
  const combinedTxt = join(workDir, 'combined-subtitles.txt');
  const combinedMd = join(workDir, 'combined-subtitles.md');
  assert.ok(existsSync(combinedTxt), 'combined-subtitles.txt must exist');
  assert.ok(existsSync(combinedMd), 'combined-subtitles.md must exist');

  const combinedContent = await readFile(combinedTxt, 'utf8');
  assert.ok(combinedContent.includes('[1/2] Video One'), 'Combined doc includes Video One header');
  assert.ok(combinedContent.includes('[2/2] Video Two'), 'Combined doc includes Video Two header');

  // 4. Verify subtitle-studio-manifest.json (AT-021)
  const manifestPath = join(workDir, 'subtitle-studio-manifest.json');
  assert.ok(existsSync(manifestPath), 'subtitle-studio-manifest.json must exist');

  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.appVersion, '1.1.0');
  assert.equal(manifest.engineLockSha256, 'pinned-lock-sha-test');
  assert.equal(manifest.jobId, 'export-job-1');
  assert.equal(manifest.items.length, 2);
  assert.equal(manifest.items[0].videoId, 'vid1');
  assert.equal(manifest.items[0].status, 'completed');
  assert.equal(manifest.items[0].rawArtifact?.path, 'raw/vid1.vtt');
  assert.equal(manifest.items[1].videoId, 'vid2');

  // 5. Verify FTS search index in TranscriptsRepository (AT-031)
  const ftsResults = transcriptsRepo.searchTranscripts('Привет');
  assert.equal(ftsResults.items.length, 2, 'FTS search matches both transcripts');
  const titles = ftsResults.items.map((i) => i.title);
  assert.ok(titles.includes('Video One'));
  assert.ok(titles.includes('Video Two'));

  db.close();
  await rm(workDir, { recursive: true, force: true }).catch(() => {});
});
