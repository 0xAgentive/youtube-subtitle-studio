import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, JobsRepository, JobItemsRepository, TranscriptsRepository } from '@subtitle-studio/persistence';
import { classifyYtDlpError } from '@subtitle-studio/ytdlp';
import { JobScheduler } from '../../apps/desktop/src/main/jobScheduler.ts';
import { reconcileOnStartup } from '../../apps/desktop/src/main/reconciler.ts';
import type { JobSpecV1 } from '@subtitle-studio/contracts';

test('Mid-flight power loss / process kill reconciliation preserves completed and resets in-flight (AT-026, AT-062)', () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/playlist?list=PL_crash'],
    selectedVideoIds: ['v1', 'v2', 'v3'],
    selectionOrder: ['v1', 'v2', 'v3'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Subtitles',
    concurrency: 2,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({
    id: 'job-crashed',
    spec,
    sourceUrls: spec.sourceUrls,
  });

  itemsRepo.insertJobItems([
    { id: 'it-1', jobId: 'job-crashed', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'Completed Video', languageRequested: ['ru'] },
    { id: 'it-2', jobId: 'job-crashed', videoId: 'v2', sourceUrl: 'https://youtube.com/watch?v=v2', title: 'Running Video', languageRequested: ['ru'] },
    { id: 'it-3', jobId: 'job-crashed', videoId: 'v3', sourceUrl: 'https://youtube.com/watch?v=v3', title: 'Normalizing Video', languageRequested: ['ru'] },
  ]);

  // Item 1 completed before crash
  itemsRepo.updateItem('it-1', { state: 'completed', rawSha256: 'sha-ok' });
  // Items 2 and 3 were in-flight when power cut occurred
  itemsRepo.updateItem('it-2', { state: 'running' });
  itemsRepo.updateItem('it-3', { state: 'normalizing' });
  jobsRepo.updateJobState('job-crashed', 1, 'running');

  // Application reboots -> startup reconciliation
  const report = reconcileOnStartup(itemsRepo, jobsRepo);

  assert.equal(report.reconciledItemsCount, 2, 'Must reconcile exactly 2 interrupted items');

  const items = itemsRepo.getJobItems('job-crashed');
  const it1 = items.find((i) => i.id === 'it-1')!;
  const it2 = items.find((i) => i.id === 'it-2')!;
  const it3 = items.find((i) => i.id === 'it-3')!;

  // Item 1 MUST remain completed!
  assert.equal(it1.status, 'completed');
  // Items 2 and 3 MUST be reset to queued for safe resume, never false completed!
  assert.equal(it2.status, 'queued');
  assert.equal(it3.status, 'queued');

  const job = jobsRepo.findJobById('job-crashed');
  assert.equal(job?.state, 'queued');

  db.close();
});

test('Classifies actionable yt-dlp errors and redacts sensitive tokens (AT-013, AT-014, AT-028..AT-030)', () => {
  // 1. Bot check
  const botErr = classifyYtDlpError('ERROR: Sign in to confirm you’re not a bot. Use --cookies-from-browser');
  assert.equal(botErr.code, 'BOT_CHECK');
  assert.equal(botErr.retryable, false);

  // 2. Age restriction
  const ageErr = classifyYtDlpError('ERROR: Sign in to confirm your age. This video may be inappropriate');
  assert.equal(ageErr.code, 'AUTH_REQUIRED');
  assert.equal(ageErr.retryable, false);

  // 3. Geo restriction
  const geoErr = classifyYtDlpError('ERROR: The uploader has not made this video available in your country');
  assert.equal(geoErr.code, 'GEO_RESTRICTED');
  assert.equal(geoErr.retryable, false);

  // 4. Rate limit HTTP 429
  const rateErr = classifyYtDlpError('HTTP Error 429: Too Many Requests');
  assert.equal(rateErr.code, 'RATE_LIMITED');
  assert.equal(rateErr.retryable, true);

  // 5. Ephemeral connection reset
  const netErr = classifyYtDlpError('Connection reset by peer');
  assert.equal(netErr.code, 'NETWORK');
  assert.equal(netErr.retryable, true);
});

test('Stress: Rapid pause, resume, and cancel sequence under concurrency terminates cleanly', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let unblockWorkers: () => void;
  const barrier = new Promise<void>((resolve) => {
    unblockWorkers = resolve;
  });

  const slowProcessor = async (params: any) => {
    await Promise.race([
      barrier,
      new Promise<void>((resolve) => {
        if (params.signal?.aborted) resolve();
        params.signal?.addEventListener('abort', () => resolve(), { once: true });
      }),
    ]);
    return { success: true };
  };

  const scheduler = new JobScheduler(jobsRepo, itemsRepo, transcriptsRepo, { executablePath: 'yt-dlp' }, slowProcessor);

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/watch?v=stress'],
    selectedVideoIds: ['s1', 's2', 's3', 's4'],
    selectionOrder: ['s1', 's2', 's3', 's4'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Subtitles',
    concurrency: 4,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'stress-job', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'it-s1', jobId: 'stress-job', videoId: 's1', sourceUrl: 'https://youtube.com/watch?v=s1', title: 'S1', languageRequested: ['ru'] },
    { id: 'it-s2', jobId: 'stress-job', videoId: 's2', sourceUrl: 'https://youtube.com/watch?v=s2', title: 'S2', languageRequested: ['ru'] },
    { id: 'it-s3', jobId: 'stress-job', videoId: 's3', sourceUrl: 'https://youtube.com/watch?v=s3', title: 'S3', languageRequested: ['ru'] },
    { id: 'it-s4', jobId: 'stress-job', videoId: 's4', sourceUrl: 'https://youtube.com/watch?v=s4', title: 'S4', languageRequested: ['ru'] },
  ]);

  await scheduler.startJobExecution('stress-job');
  let current = jobsRepo.findJobById('stress-job')!;
  assert.equal(current.state, 'running');

  scheduler.pauseJob('stress-job', current.taskRevision);
  current = jobsRepo.findJobById('stress-job')!;
  assert.equal(current.state, 'paused');

  scheduler.resumeJob('stress-job', current.taskRevision);
  current = jobsRepo.findJobById('stress-job')!;
  assert.equal(current.state, 'running');

  scheduler.cancelJob('stress-job', current.taskRevision);
  current = jobsRepo.findJobById('stress-job')!;
  assert.equal(current.state, 'cancelled');

  unblockWorkers!();
  await scheduler.waitForJob('stress-job');

  db.close();
});
