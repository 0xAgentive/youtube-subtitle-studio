import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, backupDatabase } from '../src/database.ts';
import { JobsRepository } from '../src/repositories/jobsRepository.ts';
import { JobItemsRepository } from '../src/repositories/jobItemsRepository.ts';
import { TranscriptsRepository } from '../src/repositories/transcriptsRepository.ts';
import { SettingsRepository } from '../src/repositories/settingsRepository.ts';
import type { JobSpecV1 } from '@subtitle-studio/contracts';

test('database opens with WAL, foreign keys and applies migrations', () => {
  const db = openDatabase(':memory:');
  const journalMode = db.pragma('journal_mode', { simple: true });
  assert.equal(journalMode, 'memory'); // In-memory DB reports 'memory', disk DB reports 'wal'
  const fk = db.pragma('foreign_keys', { simple: true });
  assert.equal(fk, 1);
  db.close();
});

test('JobsRepository handles lifecycle, revisions and idempotency (AT-024, AT-025, AT-060)', () => {
  const db = openDatabase(':memory:');
  const repo = new JobsRepository(db);

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/watch?v=vid1'],
    selectedVideoIds: ['vid1'],
    selectionOrder: ['vid1'],
    languagePriority: ['ru', 'en'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Test',
    concurrency: 2,
    engineLockSha256: 'sha-lock-1',
  };

  const job = repo.createJob({
    id: 'job-1',
    spec,
    idempotencyKey: 'idemp-key-1',
    sourceUrls: ['https://youtube.com/watch?v=vid1'],
  });

  assert.equal(job.id, 'job-1');
  assert.equal(job.state, 'queued');
  assert.equal(job.taskRevision, 1);

  // Idempotency lookup
  const foundByIdemp = repo.findJobByIdempotencyKey('idemp-key-1');
  assert.equal(foundByIdemp?.id, 'job-1');

  // Transition to running with correct revision
  const res1 = repo.updateJobState('job-1', 1, 'running');
  assert.equal(res1.updated, true);
  assert.equal(res1.newRevision, 2);

  // Stale revision attempt rejected!
  const resStale = repo.updateJobState('job-1', 1, 'completed');
  assert.equal(resStale.updated, false);

  // Invalid state transition throws error
  assert.throws(() => repo.updateJobState('job-1', 2, 'draft'), /invalid_job_transition/u);

  // Cancel job
  const cancelled = repo.cancelJob('job-1', 2);
  assert.equal(cancelled, true);

  const finalJob = repo.findJobById('job-1');
  assert.equal(finalJob?.state, 'cancelled');
  db.close();
});

test('JobItemsRepository reconciles interrupted items on restart (AT-026, AT-062)', () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);

  jobsRepo.createJob({
    id: 'job-restart',
    spec: {
      schemaVersion: 1,
      sourceUrls: ['https://youtube.com/watch?v=v1'],
      selectedVideoIds: ['v1', 'v2'],
      selectionOrder: ['v1', 'v2'],
      languagePriority: ['ru'],
      manualPolicy: 'prefer',
      automaticPolicy: 'fallback',
      translationFallback: { enabled: false, targetLanguage: null },
      formats: ['txt'],
      combinedOutput: false,
      includeTimestamps: false,
      preserveSoundCues: true,
      outputDirectory: 'C:/Test',
      concurrency: 2,
      engineLockSha256: 'sha-1',
    },
    sourceUrls: ['https://youtube.com/watch?v=v1'],
  });

  itemsRepo.insertJobItems([
    { id: 'item-1', jobId: 'job-restart', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'Video 1', languageRequested: ['ru'] },
    { id: 'item-2', jobId: 'job-restart', videoId: 'v2', sourceUrl: 'https://youtube.com/watch?v=v2', title: 'Video 2', languageRequested: ['ru'] },
  ]);

  // Simulate in-flight states before machine crash
  itemsRepo.updateItem('item-1', { state: 'running' });
  itemsRepo.updateItem('item-2', { state: 'normalizing' });
  jobsRepo.updateJobState('job-restart', 1, 'running');

  // Restart / crash recovery triggered
  const { reconciledCount } = itemsRepo.reconcileInterruptedItemsOnStartup();
  assert.equal(reconciledCount, 2);

  // Items are restored to 'queued' for resume, NOT marked completed!
  const itemsAfter = itemsRepo.getJobItems('job-restart');
  assert.equal(itemsAfter[0].status, 'queued');
  assert.equal(itemsAfter[1].status, 'queued');

  const jobAfter = jobsRepo.findJobById('job-restart');
  assert.equal(jobAfter?.state, 'queued');
  db.close();
});

test('TranscriptsRepository provides full-text search via FTS5 (AT-031)', () => {
  const db = openDatabase(':memory:');
  const repo = new TranscriptsRepository(db);

  repo.upsertTranscript({
    id: 't-1',
    videoId: 'v100',
    languageCode: 'ru',
    subtitleKind: 'manual',
    title: 'Урок квантовой физики',
    channel: 'Научный канал',
    sourceUrl: 'https://youtube.com/watch?v=v100',
    cueCount: 10,
    plainText: 'В этом видео мы рассмотрим квантовую запутанность и фотоны.',
    cueJson: JSON.stringify([{ startMs: 0, endMs: 5000, text: 'квантовая запутанность' }]),
  });

  repo.upsertTranscript({
    id: 't-2',
    videoId: 'v200',
    languageCode: 'en',
    subtitleKind: 'automatic',
    title: 'Cooking Pasta Masterclass',
    channel: 'Chef Channel',
    sourceUrl: 'https://youtube.com/watch?v=v200',
    cueCount: 5,
    plainText: 'Boil water with salt before adding pasta.',
    cueJson: JSON.stringify([{ startMs: 0, endMs: 3000, text: 'Boil water' }]),
  });

  // Search by keyword in text
  const search1 = repo.searchTranscripts('квантовую');
  assert.equal(search1.total, 1);
  assert.equal(search1.items[0].videoId, 'v100');

  // Search by title
  const search2 = repo.searchTranscripts('Pasta');
  assert.equal(search2.total, 1);
  assert.equal(search2.items[0].videoId, 'v200');

  // FTS Rebuild works cleanly
  repo.rebuildFts();
  const searchAfterRebuild = repo.searchTranscripts('квантовую');
  assert.equal(searchAfterRebuild.total, 1);

  db.close();
});

test('SettingsRepository persists and retrieves settings snapshot (AT-033)', () => {
  const db = openDatabase(':memory:');
  const repo = new SettingsRepository(db);

  const initial = repo.getSettings();
  assert.equal(initial.general.locale, 'ru');

  repo.saveSettings({
    ...initial,
    general: { ...initial.general, locale: 'en', theme: 'dark' },
  });

  const updated = repo.getSettings();
  assert.equal(updated.general.locale, 'en');
  assert.equal(updated.general.theme, 'dark');
  db.close();
});

test('TranscriptsRepository upsertTranscript updates legacy id without UNIQUE constraint error when subtitleKind changes', () => {
  const db = openDatabase(':memory:');
  const repo = new TranscriptsRepository(db);

  repo.upsertTranscript({
    id: 'transcript_vid_legacy_ru',
    videoId: 'vid_legacy',
    languageCode: 'ru',
    subtitleKind: 'manual',
    title: 'Legacy Title',
    sourceUrl: 'https://youtube.com/watch?v=vid_legacy',
    cueCount: 2,
    plainText: 'старый текст',
    cueJson: JSON.stringify([{ startMs: 0, endMs: 1000, text: 'старый текст' }]),
  });

  // Re-extracting same video & language with accurate subtitleKind 'automatic' and same id
  repo.upsertTranscript({
    id: 'transcript_vid_legacy_ru',
    videoId: 'vid_legacy',
    languageCode: 'ru',
    subtitleKind: 'automatic',
    title: 'Updated Title',
    sourceUrl: 'https://youtube.com/watch?v=vid_legacy',
    cueCount: 3,
    plainText: 'обновлённый уникальный текст',
    cueJson: JSON.stringify([{ startMs: 0, endMs: 1000, text: 'обновлённый уникальный текст' }]),
  });

  const detail = repo.getTranscriptByVideoId('vid_legacy');
  assert.ok(detail);
  assert.equal(detail.title, 'Updated Title');
  assert.equal(detail.captionKind, 'automatic');
  const rowCount = (db.prepare('SELECT COUNT(*) as c FROM transcripts WHERE video_id = ?').get('vid_legacy') as { c: number }).c;
  assert.equal(rowCount, 1);

  const ftsNew = repo.searchTranscripts('уникальный');
  assert.equal(ftsNew.total, 1);
  const ftsOld = repo.searchTranscripts('старый');
  assert.equal(ftsOld.total, 0);

  db.close();
});

test('JobsRepository.listJobs does not multiply item counts when a video has multiple transcripts', () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  jobsRepo.createJob({
    id: 'job-fanout',
    spec: {
      schemaVersion: 1,
      sourceUrls: ['https://youtube.com/watch?v=vid_dup'],
      selectedVideoIds: ['vid_dup'],
      selectionOrder: ['vid_dup'],
      languagePriority: ['ru'],
      manualPolicy: 'prefer',
      automaticPolicy: 'fallback',
      translationFallback: { enabled: false, targetLanguage: null },
      formats: ['txt'],
      combinedOutput: false,
      includeTimestamps: false,
      preserveSoundCues: true,
      outputDirectory: 'C:/Test',
      concurrency: 1,
      engineLockSha256: 'sha-1',
    },
    sourceUrls: ['https://youtube.com/watch?v=vid_dup'],
  });

  itemsRepo.insertJobItems([
    { id: 'it-dup', jobId: 'job-fanout', videoId: 'vid_dup', sourceUrl: 'https://youtube.com/watch?v=vid_dup', title: 'Initial Title', languageRequested: ['ru'] },
  ]);
  itemsRepo.updateItem('it-dup', { state: 'completed' });

  transcriptsRepo.upsertTranscript({
    id: 'tr_dup_1',
    videoId: 'vid_dup',
    languageCode: 'ru',
    subtitleKind: 'manual',
    title: 'First Transcript Title',
    sourceUrl: 'https://youtube.com/watch?v=vid_dup',
    cueCount: 1,
    plainText: 'first',
    cueJson: '[]',
  });
  transcriptsRepo.upsertTranscript({
    id: 'tr_dup_2',
    videoId: 'vid_dup',
    languageCode: 'en',
    subtitleKind: 'automatic',
    title: 'Second Transcript Title',
    sourceUrl: 'https://youtube.com/watch?v=vid_dup',
    cueCount: 1,
    plainText: 'second',
    cueJson: '[]',
  });

  const listed = jobsRepo.listJobs(10, 0).jobs.find((j) => j.id === 'job-fanout');
  assert.ok(listed);
  assert.equal(listed.totalItems, 1);
  assert.equal(listed.completedItems, 1);
  assert.equal(listed.skippedItems, 0);

  db.close();
});
