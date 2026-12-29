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

test('JobScheduler pauseJob immediately wakes sleeping cooldown and resets item to queued', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let called = 0;
  let notifyFirstCall: () => void;
  const firstCallPromise = new Promise<void>((resolve) => {
    notifyFirstCall = resolve;
  });

  const mockProcessor = async () => {
    called++;
    notifyFirstCall!();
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
      interItemDelayMs: 0,
      rateLimitCooldownFn: () => 60_000,
    },
    mockProcessor
  );

  const spec: JobSpecV1 = {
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
    outputDirectory: 'C:/Subtitles',
    concurrency: 1,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'job-pause-wake', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'pw-1', jobId: 'job-pause-wake', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'V1', languageRequested: ['ru'] },
  ]);

  await scheduler.startJobExecution('job-pause-wake');
  await firstCallPromise;
  await new Promise((r) => setTimeout(r, 30));

  const runtimeBefore = scheduler.getJobRuntimeStatus('job-pause-wake');
  assert.ok(runtimeBefore?.cooldownUntil, 'cooldownUntil must be set while sleeping');

  const startPause = Date.now();
  const jobNow = jobsRepo.findJobById('job-pause-wake')!;
  scheduler.pauseJob('job-pause-wake', jobNow.taskRevision);
  await scheduler.waitForJob('job-pause-wake');
  const elapsedMs = Date.now() - startPause;

  assert.ok(elapsedMs < 1500, `pauseJob should wake sleep immediately, took ${elapsedMs}ms`);
  assert.equal(called, 1);
  const itemAfter = itemsRepo.getJobItems('job-pause-wake')[0];
  assert.equal(itemAfter.status, 'queued');

  db.close();
});

test('JobScheduler startJobExecution on paused active job updates DB state to running and resets rate limits', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let attemptCount = 0;
  let notifyFirstCall: () => void;
  const firstCallPromise = new Promise<void>((resolve) => {
    notifyFirstCall = resolve;
  });

  const mockProcessor = async (params: any) => {
    attemptCount++;
    if (attemptCount === 1) {
      notifyFirstCall!();
      return {
        success: false,
        error: { code: 'RATE_LIMITED' as const, retryable: true, userMessageKey: 'error.rate_limited' },
      };
    }
    itemsRepo.updateItem(params.itemId, { state: 'completed' });
    return { success: true };
  };

  const scheduler = new JobScheduler(
    jobsRepo,
    itemsRepo,
    transcriptsRepo,
    {
      executablePath: 'yt-dlp-dummy',
      interItemDelayMs: 0,
      rateLimitCooldownFn: () => 60_000,
    },
    mockProcessor
  );

  const spec: JobSpecV1 = {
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
    outputDirectory: 'C:/Subtitles',
    concurrency: 1,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'job-restart-active', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'ra-1', jobId: 'job-restart-active', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'V1', languageRequested: ['ru'] },
  ]);

  await scheduler.startJobExecution('job-restart-active');
  await firstCallPromise;
  await new Promise((r) => setTimeout(r, 30));

  const pausedState = jobsRepo.findJobById('job-restart-active')!;
  scheduler.pauseJob('job-restart-active', pausedState.taskRevision);
  await scheduler.waitForJob('job-restart-active');
  assert.equal(jobsRepo.findJobById('job-restart-active')?.state, 'paused');

  const finishedPromise = new Promise<void>((resolve) => {
    scheduler.once('job:finished', () => resolve());
  });
  await scheduler.startJobExecution('job-restart-active');
  assert.equal(jobsRepo.findJobById('job-restart-active')?.state, 'running');
  assert.equal(scheduler.getJobRuntimeStatus('job-restart-active')?.consecutiveRateLimits, 0);
  await finishedPromise;
  assert.equal(jobsRepo.findJobById('job-restart-active')?.state, 'completed');

  db.close();
});

test('JobScheduler defaultConcurrency caps stale spec concurrency', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let inFlight = 0;
  let maxInFlight = 0;
  const mockProcessor = async (params: any) => {
    inFlight++;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await new Promise((r) => setTimeout(r, 40));
    inFlight--;
    itemsRepo.updateItem(params.itemId, { state: 'completed' });
    return { success: true };
  };

  const scheduler = new JobScheduler(
    jobsRepo,
    itemsRepo,
    transcriptsRepo,
    {
      executablePath: 'yt-dlp-dummy',
      defaultConcurrency: 1,
      interItemDelayMs: 0,
    },
    mockProcessor
  );

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/playlist?list=PL_cap'],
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
    concurrency: 4,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'job-cap', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'cap-1', jobId: 'job-cap', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'V1', languageRequested: ['ru'] },
    { id: 'cap-2', jobId: 'job-cap', videoId: 'v2', sourceUrl: 'https://youtube.com/watch?v=v2', title: 'V2', languageRequested: ['ru'] },
    { id: 'cap-3', jobId: 'job-cap', videoId: 'v3', sourceUrl: 'https://youtube.com/watch?v=v3', title: 'V3', languageRequested: ['ru'] },
  ]);

  const finished = new Promise<void>((resolve) => {
    scheduler.once('job:finished', () => resolve());
  });
  await scheduler.startJobExecution('job-cap');
  await finished;

  assert.equal(maxInFlight, 1, 'defaultConcurrency: 1 must cap spec.concurrency: 4');
  db.close();
});

test('JobScheduler ignores translation-scoped RATE_LIMITED for Circuit Breaker', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  const mockProcessor = async (params: any) => {
    if (params.videoId === 'v1') {
      itemsRepo.updateItem(params.itemId, {
        state: 'failed',
        errorCode: 'RATE_LIMITED',
        errorMessageRedacted: 'tlang 429',
      });
      return {
        success: false,
        rateLimitScope: 'translation' as const,
        error: { code: 'RATE_LIMITED' as const, retryable: true, userMessageKey: 'error.rate_limited' },
      };
    }
    itemsRepo.updateItem(params.itemId, { state: 'completed' });
    return { success: true };
  };

  const scheduler = new JobScheduler(
    jobsRepo,
    itemsRepo,
    transcriptsRepo,
    {
      executablePath: 'yt-dlp-dummy',
      defaultConcurrency: 1,
      interItemDelayMs: 0,
    },
    mockProcessor
  );

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/playlist?list=PL_tlang'],
    selectedVideoIds: ['v1', 'v2'],
    selectionOrder: ['v1', 'v2'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: true, targetLanguage: 'ru' },
    formats: ['txt'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Subtitles',
    concurrency: 1,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'job-tlang-scope', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'tl-1', jobId: 'job-tlang-scope', videoId: 'v1', sourceUrl: 'https://youtube.com/watch?v=v1', title: 'V1', languageRequested: ['ru'] },
    { id: 'tl-2', jobId: 'job-tlang-scope', videoId: 'v2', sourceUrl: 'https://youtube.com/watch?v=v2', title: 'V2', languageRequested: ['ru'] },
  ]);

  const finished = new Promise<void>((resolve) => {
    scheduler.once('job:finished', () => resolve());
  });
  await scheduler.startJobExecution('job-tlang-scope');
  await finished;

  const jobAfter = jobsRepo.findJobById('job-tlang-scope')!;
  assert.equal(jobAfter.state, 'partial');
  const itemsAfter = itemsRepo.getJobItems('job-tlang-scope');
  assert.equal(itemsAfter.find((i) => i.videoId === 'v1')?.status, 'failed');
  assert.equal(itemsAfter.find((i) => i.videoId === 'v2')?.status, 'completed');

  db.close();
});

test('markItemsSkipped preserves error reason and allows partial job to complete cleanly', () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/playlist?list=PL_skip'],
    selectedVideoIds: ['s1', 's2', 's3'],
    selectionOrder: ['s1', 's2', 's3'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Subtitles',
    concurrency: 1,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'job-skip', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'sk-1', jobId: 'job-skip', videoId: 's1', sourceUrl: 'https://youtube.com/watch?v=s1', title: 'OK Video', languageRequested: ['ru'] },
    { id: 'sk-2', jobId: 'job-skip', videoId: 's2', sourceUrl: 'https://youtube.com/watch?v=s2', title: 'No Subs A', languageRequested: ['ru'] },
    { id: 'sk-3', jobId: 'job-skip', videoId: 's3', sourceUrl: 'https://youtube.com/watch?v=s3', title: 'No Subs B', languageRequested: ['ru'] },
  ]);

  itemsRepo.updateItem('sk-1', { state: 'completed' });
  itemsRepo.updateItem('sk-2', { state: 'failed', errorCode: 'NO_SUBTITLES', errorMessageRedacted: 'error.no_subtitles | lang en != ru' });
  itemsRepo.updateItem('sk-3', { state: 'failed', errorCode: 'VIDEO_UNAVAILABLE', errorMessageRedacted: 'error.video_unavailable' });
  jobsRepo.updateJobState('job-skip', 1, 'running');
  jobsRepo.updateJobState('job-skip', 2, 'partial');

  const skippedCount = itemsRepo.markItemsSkipped('job-skip', ['sk-2', 'sk-3']);
  assert.equal(skippedCount, 2);

  const detail = jobsRepo.findJobById('job-skip')!;
  assert.equal(detail.failedItems, 0);
  assert.equal(detail.skippedItems, 2);
  assert.equal(detail.items.find((i) => i.id === 'sk-2')?.errorCode, 'NO_SUBTITLES');
  assert.equal(detail.items.find((i) => i.id === 'sk-2')?.status, 'skipped');
  assert.equal(detail.items.find((i) => i.id === 'sk-2')?.videoId, 's2');

  const res = jobsRepo.updateJobState('job-skip', detail.taskRevision, 'completed');
  assert.equal(res.updated, true);
  assert.equal(jobsRepo.findJobById('job-skip')?.state, 'completed');

  // Power-user restore & retry still works on skipped items
  const restored = itemsRepo.markItemForRetry('sk-2');
  assert.equal(restored, true);
  assert.equal(itemsRepo.getJobItems('job-skip').find((i) => i.id === 'sk-2')?.status, 'queued');

  db.close();
});

test('JobScheduler shutdownAll aborts active work, resets in-flight items to queued, and pauses job', async () => {
  const db = openDatabase(':memory:');
  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);

  let started = false;
  let abortedObserved = false;
  let abortReason: unknown = null;
  let notifyStart: () => void;
  const startedPromise = new Promise<void>((resolve) => {
    notifyStart = resolve;
  });

  const mockProcessor = async (params: any) => {
    started = true;
    notifyStart!();
    await new Promise<void>((resolve) => {
      if (params.signal?.aborted) {
        abortedObserved = true;
        abortReason = params.signal.reason;
        resolve();
        return;
      }
      params.signal?.addEventListener('abort', () => {
        abortedObserved = true;
        abortReason = params.signal.reason;
        resolve();
      }, { once: true });
    });
    // Mirror real processJobItem: only non-shutdown aborts mark item failed
    await new Promise((r) => setTimeout(r, 15));
    if (params.signal?.aborted && params.signal.reason !== 'shutdown') {
      itemsRepo.updateItem(params.itemId, { state: 'failed', errorCode: 'CANCELLED' });
    }
    return { success: false, error: { code: 'CANCELLED' as const, retryable: false, userMessageKey: 'error.cancelled' } };
  };

  const scheduler = new JobScheduler(
    jobsRepo,
    itemsRepo,
    transcriptsRepo,
    { executablePath: 'yt-dlp-dummy', interItemDelayMs: 0 },
    mockProcessor
  );

  const spec: JobSpecV1 = {
    schemaVersion: 1,
    sourceUrls: ['https://youtube.com/watch?v=sd1'],
    selectedVideoIds: ['sd1'],
    selectionOrder: ['sd1'],
    languagePriority: ['ru'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Subtitles',
    concurrency: 1,
    engineLockSha256: 'pinned',
  };

  jobsRepo.createJob({ id: 'job-shutdown', spec, sourceUrls: spec.sourceUrls });
  itemsRepo.insertJobItems([
    { id: 'sd-item-1', jobId: 'job-shutdown', videoId: 'sd1', sourceUrl: 'https://youtube.com/watch?v=sd1', title: 'SD1', languageRequested: ['ru'] },
  ]);

  await scheduler.startJobExecution('job-shutdown');
  await startedPromise;
  assert.equal(started, true);
  assert.equal(scheduler.hasActiveJobs(), true);

  const pausedCount = scheduler.shutdownAll();
  assert.equal(pausedCount, 1);
  assert.equal(abortedObserved, true);
  assert.equal(abortReason, 'shutdown');
  assert.equal(scheduler.hasActiveRunningItems(), false);
  assert.equal(scheduler.hasActiveJobs(), false);

  // Wait for aborted worker promise to finish settling so we prove it does not overwrite 'queued'
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(jobsRepo.findJobById('job-shutdown')?.state, 'paused');
  assert.equal(itemsRepo.getJobItems('job-shutdown')[0].status, 'queued');
  assert.equal(jobsRepo.countActiveJobs(), 0);

  db.close();
});
