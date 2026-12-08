import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase, JobsRepository, JobItemsRepository, TranscriptsRepository } from '@subtitle-studio/persistence';
import { JobScheduler } from '../../apps/desktop/src/main/jobScheduler.ts';
import { reconcileOnStartup } from '../../apps/desktop/src/main/reconciler.ts';
import type { JobSpecV1 } from '@subtitle-studio/contracts';


test('JobScheduler enforces state transitions, pause, resume, and cancellation (AT-023..AT-025)', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let unblock: () => void;
  const blockPromise = new Promise<void>((resolve) => {
    unblock = resolve;
  });

  const mockProcessor = async (params: any) => {
    await Promise.race([
      blockPromise,
      new Promise<void>((resolve) => {
        if (params.signal?.aborted) resolve();
        params.signal?.addEventListener('abort', () => resolve(), { once: true });
      }),
    ]);
    if (params.signal?.aborted) {
      return { success: false };
    }
    itemsRepo.updateItem(params.itemId, { state: 'completed' });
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
    sourceUrls: ['https://youtube.com/watch?v=v1'],
    selectedVideoIds: ['v1', 'v2'],
    selectionOrder: ['v1', 'v2'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt'],
    combinedOutput: true,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Subtitles',
    concurrency: 2,
    engineLockSha256: 'pinned',
  };

  const job = jobsRepo.createJob({
    id: 'test-job-sched',
    spec,
    sourceUrls: spec.sourceUrls,
  });

  itemsRepo.insertJobItems([
    { id: 'it-1', jobId: 'test-job-sched', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'Video 1', languageRequested: ['ru'] },
    { id: 'it-2', jobId: 'test-job-sched', videoId: 'v2', sourceUrl: 'https://youtube.com/watch?v=v2', title: 'Video 2', languageRequested: ['ru'] },
  ]);

  // Pause
  const paused = scheduler.pauseJob('test-job-sched', 1);
  assert.equal(paused, false); // Not started yet, activeJobs map doesn't have it

  // Start execution transitions job to running
  await scheduler.startJobExecution('test-job-sched');
  const runningJob = jobsRepo.findJobById('test-job-sched');
  assert.equal(runningJob?.state, 'running');

  // Pause while active
  const pausedActive = scheduler.pauseJob('test-job-sched', runningJob!.taskRevision);
  assert.equal(pausedActive, true);
  const pausedJob = jobsRepo.findJobById('test-job-sched');
  assert.equal(pausedJob?.state, 'paused');

  // Resume
  const resumed = scheduler.resumeJob('test-job-sched', pausedJob!.taskRevision);
  assert.equal(resumed, true);
  const resumedJob = jobsRepo.findJobById('test-job-sched');
  assert.equal(resumedJob?.state, 'running');

  // Cancel
  const cancelled = scheduler.cancelJob('test-job-sched', resumedJob!.taskRevision);
  assert.equal(cancelled, true);
  const cancelledJob = jobsRepo.findJobById('test-job-sched');
  assert.equal(cancelledJob?.state, 'cancelled');

  unblock!();
  await scheduler.waitForJob('test-job-sched');

  db.close();
});

test('reconcileOnStartup restores interrupted nonterminal jobs and items to queued (AT-026)', () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);

  jobsRepo.createJob({
    id: 'crashed-job',
    spec: {
      schemaVersion: 1,
      sourceUrls: ['https://youtube.com/watch?v=v1'],
      selectedVideoIds: ['v1'],
      selectionOrder: ['v1'],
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
      engineLockSha256: 'pinned',
    },
    sourceUrls: ['https://youtube.com/watch?v=v1'],
  });

  itemsRepo.insertJobItems([
    { id: 'it-crash', jobId: 'crashed-job', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'Crashed Item', languageRequested: ['ru'] },
  ]);

  // Simulate in-flight state during sudden power loss
  jobsRepo.updateJobState('crashed-job', 1, 'running');
  itemsRepo.updateItem('it-crash', { state: 'normalizing' });

  // Startup reconciliation executes
  const report = reconcileOnStartup(itemsRepo, jobsRepo);
  assert.equal(report.reconciledItemsCount, 1);

  // Both job and item are safely restored to 'queued', not false completed!
  const restoredJob = jobsRepo.findJobById('crashed-job');
  assert.equal(restoredJob?.state, 'queued');

  const restoredItem = itemsRepo.getJobItems('crashed-job')[0];
  assert.equal(restoredItem.status, 'queued');

  db.close();
});

test('JobScheduler Circuit Breaker auto-pauses job on consecutive RATE_LIMITED without failing remaining items', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let processorCalls = 0;
  const mockRateLimitedProcessor = async () => {
    processorCalls++;
    return {
      success: false,
      error: { code: 'RATE_LIMITED' as const, retryable: true, userMessageKey: 'error.rate_limited' },
    };
  };

  const scheduler = new JobScheduler(
    jobsRepo,
    itemsRepo,
    transcriptsRepo,
    {
      executablePath: 'yt-dlp-dummy',
      interItemDelayMs: 5,
      rateLimitCooldownFn: () => 20,
    },
    mockRateLimitedProcessor
  );

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/playlist?list=PL123'],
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

  jobsRepo.createJob({ id: 'job-cb', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'cb-1', jobId: 'job-cb', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'V1', languageRequested: ['ru'] },
    { id: 'cb-2', jobId: 'job-cb', videoId: 'v2', sourceUrl: 'https://youtube.com/watch?v=v2', title: 'V2', languageRequested: ['ru'] },
    { id: 'cb-3', jobId: 'job-cb', videoId: 'v3', sourceUrl: 'https://youtube.com/watch?v=v3', title: 'V3', languageRequested: ['ru'] },
  ]);

  const pausedPromise = new Promise<void>((resolve) => {
    scheduler.once('job:paused', () => resolve());
  });

  await scheduler.startJobExecution('job-cb');
  await pausedPromise;
  await scheduler.waitForJob('job-cb');

  const jobAfter = jobsRepo.findJobById('job-cb');
  assert.equal(jobAfter?.state, 'paused');
  assert.equal(jobAfter?.lastErrorCode, 'RATE_LIMITED');
  const itemsAfter = itemsRepo.getJobItems('job-cb');
  assert.equal(itemsAfter.filter((i) => i.status === 'failed').length, 0);
  assert.ok(processorCalls <= 6);

  db.close();
});
