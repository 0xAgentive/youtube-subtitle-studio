import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import {
  generateExportManifest,
  renderCombinedDocument,
  type ExportManifestItem,
  type VideoExportMetadata,
  type SubtitleCue,
  shouldRetry,
  computeFullJitterBackoff,
  computeRateLimitCooldown,
  MAX_CONSECUTIVE_RATE_LIMITS,
  type ErrorClass,
  logger,
} from '@subtitle-studio/core';
import type { JobSpecV1 } from '@subtitle-studio/contracts';
import type { JobsRepository, JobItemsRepository, TranscriptsRepository } from '@subtitle-studio/persistence';
import { processJobItem } from './jobWorker.ts';

export interface SchedulerOptions {
  executablePath: string;
  jsRuntimePath?: string;
  cookiesFile?: string;
  cookiesFromBrowser?: string;
  proxyUrl?: string;
  defaultConcurrency?: number;
  onCookieRecovery?: () => Promise<{ success: boolean; cookieFile?: string }>;
  interItemDelayMs?: number;
  rateLimitCooldownFn?: (consecutiveRateLimits: number) => number;
}

interface ActiveJobState {
  jobId: string;
  spec: JobSpecV1;
  abortController: AbortController;
  isPaused: boolean;
  activeItemCount: number;
  activeItemIds: Set<string>;
  runningPromises: Set<Promise<unknown>>;
  sleepWakers: Set<() => void>;
  effectiveConcurrency: number;
  consecutiveRateLimits: number;
  rateLimitUntilMs: number;
  cooldownTimer: ReturnType<typeof setTimeout> | null;
}

export type ItemProcessor = typeof processJobItem;

export class JobScheduler extends EventEmitter {
  private jobsRepo: JobsRepository;
  private itemsRepo: JobItemsRepository;
  private transcriptsRepo: TranscriptsRepository;
  private options: SchedulerOptions;
  private itemProcessor: ItemProcessor;
  private activeJobs: Map<string, ActiveJobState> = new Map();
  private cookieRecoveryInFlight: Promise<{ success: boolean; cookieFile?: string }> | null = null;
  private lastCookieRecoveryAt = 0;

  constructor(
    jobsRepo: JobsRepository,
    itemsRepo: JobItemsRepository,
    transcriptsRepo: TranscriptsRepository,
    options: SchedulerOptions,
    itemProcessor: ItemProcessor = processJobItem
  ) {
    super();
    this.jobsRepo = jobsRepo;
    this.itemsRepo = itemsRepo;
    this.transcriptsRepo = transcriptsRepo;
    this.options = options;
    this.itemProcessor = itemProcessor;
  }

  updateNetworkOptions(opts: { cookiesFile?: string; cookiesFromBrowser?: string; proxyUrl?: string }): void {
    if (opts.cookiesFile !== undefined) this.options.cookiesFile = opts.cookiesFile;
    if (opts.cookiesFromBrowser !== undefined) this.options.cookiesFromBrowser = opts.cookiesFromBrowser;
    if (opts.proxyUrl !== undefined) this.options.proxyUrl = opts.proxyUrl;
  }

  updateEngineExecutable(executablePath: string): void {
    this.options.executablePath = executablePath;
  }

  updateConcurrency(concurrency: number): void {
    const safe = Math.max(1, Math.min(4, Math.floor(concurrency || 1)));
    this.options.defaultConcurrency = safe;
    for (const active of this.activeJobs.values()) {
      const cap = Math.max(1, Math.min(active.spec.concurrency || 1, safe));
      if (active.effectiveConcurrency > cap || active.consecutiveRateLimits === 0) {
        active.effectiveConcurrency = cap;
      }
    }
  }

  getJobRuntimeStatus(jobId: string): {
    cooldownUntil: string | null;
    consecutiveRateLimits: number;
    effectiveConcurrency: number;
  } | null {
    const active = this.activeJobs.get(jobId);
    if (!active) return null;
    return {
      cooldownUntil: active.rateLimitUntilMs > Date.now() ? new Date(active.rateLimitUntilMs).toISOString() : null,
      consecutiveRateLimits: active.consecutiveRateLimits,
      effectiveConcurrency: active.effectiveConcurrency,
    };
  }

  private getEffectiveCap(specConcurrency?: number): number {
    const specVal = specConcurrency || 1;
    const defaultVal = this.options.defaultConcurrency ?? specVal;
    return Math.max(1, Math.min(specVal, defaultVal));
  }

  private wakeSleepers(active: ActiveJobState): void {
    const wakers = Array.from(active.sleepWakers);
    active.sleepWakers.clear();
    for (const wake of wakers) {
      wake();
    }
  }

  private cancellableSleep(active: ActiveJobState, ms: number): Promise<void> {
    if (ms <= 0 || active.abortController.signal.aborted || active.isPaused) {
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (timer) {
          clearTimeout(timer);
          timer = undefined;
        }
        active.sleepWakers.delete(finish);
        active.abortController.signal.removeEventListener('abort', finish);
        resolve();
      };
      timer = setTimeout(finish, ms);
      active.sleepWakers.add(finish);
      active.abortController.signal.addEventListener('abort', finish, { once: true });
    });
  }

  private recoverOrphanedRunningItems(jobId: string, activeItemIds: Set<string>): void {
    const items = this.itemsRepo.getJobItems(jobId);
    for (const item of items) {
      if (['running', 'normalizing', 'exporting'].includes(item.status) && !activeItemIds.has(item.id)) {
        this.itemsRepo.updateItem(item.id, { state: 'queued' });
      }
    }
  }

  private transitionJobToRunning(jobDetail: { id: string; state: string; taskRevision: number }): void {
    if (jobDetail.state === 'running') return;
    let rev = jobDetail.taskRevision;
    let state = jobDetail.state;
    if (state === 'partial' || state === 'failed' || state === 'ready') {
      const qRes = this.jobsRepo.updateJobState(jobDetail.id, rev, 'queued');
      rev = qRes.newRevision;
      state = 'queued';
    }
    if (state === 'queued' || state === 'paused') {
      const rRes = this.jobsRepo.updateJobState(jobDetail.id, rev, 'running');
      jobDetail.taskRevision = rRes.newRevision;
      jobDetail.state = 'running';
    }
  }

  hasActiveRunningItems(): boolean {
    for (const active of this.activeJobs.values()) {
      if (active.activeItemCount > 0) return true;
    }
    return false;
  }

  hasActiveJobs(): boolean {
    for (const active of this.activeJobs.values()) {
      if (!active.isPaused) return true;
    }
    return false;
  }

  async startJobExecution(jobId: string): Promise<void> {
    const jobDetail = this.jobsRepo.findJobById(jobId);
    if (!jobDetail) throw new Error(`job_not_found:${jobId}`);

    const effectiveCap = this.getEffectiveCap(jobDetail.spec.concurrency);
    const existingActive = this.activeJobs.get(jobId);
    if (existingActive) {
      if (existingActive.cooldownTimer) {
        clearTimeout(existingActive.cooldownTimer);
        existingActive.cooldownTimer = null;
      }
      existingActive.spec = jobDetail.spec;
      existingActive.isPaused = false;
      existingActive.consecutiveRateLimits = 0;
      existingActive.rateLimitUntilMs = 0;
      existingActive.effectiveConcurrency = effectiveCap;
      this.wakeSleepers(existingActive);
      this.recoverOrphanedRunningItems(jobId, existingActive.activeItemIds);
      this.transitionJobToRunning(jobDetail);
      this.drainQueue(jobId);
      return;
    }

    const activeState: ActiveJobState = {
      jobId,
      spec: jobDetail.spec,
      abortController: new AbortController(),
      isPaused: false,
      activeItemCount: 0,
      activeItemIds: new Set(),
      runningPromises: new Set(),
      sleepWakers: new Set(),
      effectiveConcurrency: effectiveCap,
      consecutiveRateLimits: 0,
      rateLimitUntilMs: 0,
      cooldownTimer: null,
    };
    this.activeJobs.set(jobId, activeState);

    this.recoverOrphanedRunningItems(jobId, activeState.activeItemIds);
    this.transitionJobToRunning(jobDetail);
    logger.info('SCHEDULER', `Запуск выполнения задачи ${jobId} (поточность: ${effectiveCap})`);
    this.emit('job:started', { jobId });

    this.drainQueue(jobId);
  }

  pauseJob(jobId: string, taskRevision: number, reason?: { code?: string; message?: string }): boolean {
    const active = this.activeJobs.get(jobId);
    if (!active) return false;
    active.isPaused = true;
    if (active.cooldownTimer) {
      clearTimeout(active.cooldownTimer);
      active.cooldownTimer = null;
    }
    this.wakeSleepers(active);
    const res = this.jobsRepo.updateJobState(jobId, taskRevision, 'paused', reason);
    logger.info('SCHEDULER', `Задача ${jobId} приостановлена${reason?.code ? ` (${reason.code})` : ''}`);
    this.emit('job:paused', { jobId, reason });
    return res.updated;
  }

  resumeJob(jobId: string, taskRevision: number): boolean {
    const active = this.activeJobs.get(jobId);
    if (!active) {
      this.startJobExecution(jobId);
      return true;
    }
    if (active.cooldownTimer) {
      clearTimeout(active.cooldownTimer);
      active.cooldownTimer = null;
    }
    active.isPaused = false;
    active.consecutiveRateLimits = 0;
    active.rateLimitUntilMs = 0;
    active.effectiveConcurrency = this.getEffectiveCap(active.spec.concurrency);
    this.wakeSleepers(active);
    this.recoverOrphanedRunningItems(jobId, active.activeItemIds);
    const res = this.jobsRepo.updateJobState(jobId, taskRevision, 'running');
    logger.info('SCHEDULER', `Задача ${jobId} возобновлена`);
    this.emit('job:resumed', { jobId });
    this.drainQueue(jobId);
    return res.updated;
  }

  cancelJob(jobId: string, taskRevision: number): boolean {
    const active = this.activeJobs.get(jobId);
    if (active) {
      if (active.cooldownTimer) {
        clearTimeout(active.cooldownTimer);
        active.cooldownTimer = null;
      }
      this.wakeSleepers(active);
      active.abortController.abort();
      this.activeJobs.delete(jobId);
    }
    const cancelled = this.jobsRepo.cancelJob(jobId, taskRevision);
    logger.warn('SCHEDULER', `Задача ${jobId} отменена пользователем`);
    this.emit('job:cancelled', { jobId });
    return cancelled;
  }

  shutdownAll(): number {
    let pausedJobs = 0;
    const entries = Array.from(this.activeJobs.entries());
    for (const [jobId, active] of entries) {
      active.isPaused = true;
      if (active.cooldownTimer) {
        clearTimeout(active.cooldownTimer);
        active.cooldownTimer = null;
      }
      this.wakeSleepers(active);
      active.abortController.abort('shutdown');

      // Restore non-terminal in-flight items back to 'queued' so next launch resumes cleanly
      const items = this.itemsRepo.getJobItems(jobId);
      for (const item of items) {
        if (['running', 'normalizing', 'exporting'].includes(item.status)) {
          this.itemsRepo.updateItem(item.id, { state: 'queued' });
        }
      }

      const latest = this.jobsRepo.findJobById(jobId);
      if (latest && latest.state === 'running') {
        const res = this.jobsRepo.updateJobState(jobId, latest.taskRevision, 'paused');
        if (res.updated) pausedJobs++;
      }
    }
    this.activeJobs.clear();
    logger.info('SCHEDULER', `Остановка планировщика: безопасно приостановлено задач — ${pausedJobs}`);
    return pausedJobs;
  }

  async waitForJob(jobId: string): Promise<void> {
    const active = this.activeJobs.get(jobId);
    if (!active) return;
    while (active.runningPromises.size > 0) {
      await Promise.allSettled(Array.from(active.runningPromises));
    }
  }

  private async drainQueue(jobId: string): Promise<void> {
    const active = this.activeJobs.get(jobId);
    if (!active || active.isPaused || active.abortController.signal.aborted) {
      return;
    }

    const items = this.itemsRepo.getJobItems(jobId);
    const queuedItems = items.filter((i) => i.status === 'queued' && !active.activeItemIds.has(i.id));

    if (queuedItems.length === 0 && active.activeItemCount === 0) {
      // All items completed or terminal -> finalize job!
      await this.finalizeJob(jobId);
      return;
    }

    // Global Rate-Limit Gate: do not launch new items while cooldown is active
    const remainingCooldownMs = active.rateLimitUntilMs - Date.now();
    if (remainingCooldownMs > 0) {
      if (!active.cooldownTimer) {
        active.cooldownTimer = setTimeout(() => {
          active.cooldownTimer = null;
          this.drainQueue(jobId);
        }, remainingCooldownMs + 50);
      }
      return;
    }

    const maxConcurrency = active.effectiveConcurrency || 1;
    while (active.activeItemCount < maxConcurrency && queuedItems.length > 0) {
      const nextItem = queuedItems.shift();
      if (!nextItem) break;

      active.activeItemCount++;
      active.activeItemIds.add(nextItem.id);
      this.itemsRepo.updateItem(nextItem.id, { state: 'running' });
      this.runItem(
        active,
        nextItem.id,
        nextItem.videoId,
        nextItem.title,
        nextItem.channelTitle,
        nextItem.playlistTitle,
        nextItem.playlistId
      );
    }
  }

  private runItem(
    active: ActiveJobState,
    itemId: string,
    videoId: string,
    title: string,
    channelTitle?: string,
    playlistTitle?: string,
    playlistId?: string
  ): void {
    const p = (async () => {
      const resetItemIfPaused = () => {
        if (active.isPaused && !active.abortController.signal.aborted) {
          const cur = this.itemsRepo.getJobItems(active.jobId).find((i) => i.id === itemId);
          if (cur && cur.status !== 'completed' && cur.status !== 'failed') {
            this.itemsRepo.updateItem(itemId, { state: 'queued' });
          }
        }
      };
      try {
        if (active.abortController.signal.aborted || active.isPaused) {
          resetItemIfPaused();
          return;
        }
        // Polite pacing delay to prevent YouTube HTTP 429 rate limiting on batch extraction
        const basePacing = this.options.interItemDelayMs ?? (2000 + Math.floor(Math.random() * 2000));
        if (basePacing > 0) {
          await this.cancellableSleep(active, basePacing);
        }
        if (active.abortController.signal.aborted || active.isPaused) {
          resetItemIfPaused();
          return;
        }

        let attempt = 1;
        while (!active.abortController.signal.aborted && !active.isPaused) {
          const gateWaitMs = active.rateLimitUntilMs - Date.now();
          if (gateWaitMs > 0) {
            await this.cancellableSleep(active, gateWaitMs);
          }
          if (active.abortController.signal.aborted || active.isPaused) {
            resetItemIfPaused();
            return;
          }

          const result = await this.itemProcessor(
            {
              jobId: active.jobId,
              itemId,
              videoId,
              sourceUrl: `https://www.youtube.com/watch?v=${videoId}`,
              title,
              channelTitle,
              playlistTitle,
              playlistId,
              spec: active.spec,
              executablePath: this.options.executablePath,
              jsRuntimePath: this.options.jsRuntimePath,
              cookiesFile: this.options.cookiesFile,
              cookiesFromBrowser: this.options.cookiesFromBrowser,
              proxyUrl: this.options.proxyUrl,
              signal: active.abortController.signal,
            },
            this.itemsRepo,
            this.transcriptsRepo
          );
          if (result && result.success) {
            active.consecutiveRateLimits = 0;
            break;
          }

          const errCode = result?.error?.code;

          // Automatic bounded cookie recovery (max 2 attempts per job, never infinite-loop)
          const isCookieRecoverableError =
            errCode === 'BOT_CHECK' ||
            errCode === 'AUTH_REQUIRED' ||
            (errCode === 'NO_SUBTITLES' && !this.options.cookiesFile);

          if (isCookieRecoverableError && this.options.onCookieRecovery && !active.abortController.signal.aborted) {
            const currentAttempts = this.jobsRepo.findJobById(active.jobId)?.cookieRecoveryAttempts ?? 0;
            if (currentAttempts < 2 && Date.now() - this.lastCookieRecoveryAt > 15_000) {
              this.lastCookieRecoveryAt = Date.now();
              const nextAttempt = currentAttempts + 1;
              this.jobsRepo.updateJobOptionsMetadata(active.jobId, { cookieRecoveryAttempts: nextAttempt });
              logger.info('AUTH', `Автопопытка обновления cookies (${nextAttempt}/2) для задачи ${active.jobId} после ${errCode}`);

              if (!this.cookieRecoveryInFlight) {
                this.cookieRecoveryInFlight = this.options.onCookieRecovery().finally(() => {
                  this.cookieRecoveryInFlight = null;
                });
              }
              const rec = await this.cookieRecoveryInFlight.catch((): { success: boolean; cookieFile?: string } => ({ success: false }));
              if (rec.success && rec.cookieFile) {
                this.options.cookiesFile = rec.cookieFile;
                this.itemsRepo.updateItem(itemId, { state: 'running', attempts: attempt + 1 });
                attempt++;
                continue;
              }
            }
          }

          if (errCode === 'RATE_LIMITED' && result?.rateLimitScope === 'translation') {
            logger.warn(
              'SCHEDULER',
              `Лимит YouTube на автопереводе [${videoId}] (tlang=) — не останавливаем общую очередь.`
            );
            break;
          }

          const retryClass: ErrorClass | null =
            errCode === 'RATE_LIMITED'
              ? 'rate_limit'
              : (errCode === 'NETWORK' || errCode === 'TIMEOUT')
                ? 'transient_network'
                : null;

          if (!retryClass || active.abortController.signal.aborted || active.isPaused) {
            break;
          }

          if (retryClass === 'rate_limit') {
            active.consecutiveRateLimits++;
            active.effectiveConcurrency = 1; // Adaptive Concurrency De-escalation

            if (active.consecutiveRateLimits >= MAX_CONSECUTIVE_RATE_LIMITS) {
              // Circuit Breaker: put item back in queued and auto-pause job to avoid IP/session ban snowball
              this.itemsRepo.updateItem(itemId, {
                state: 'queued',
                errorCode: null,
                errorMessageRedacted: null,
              });
              const latestJob = this.jobsRepo.findJobById(active.jobId);
              if (latestJob && latestJob.state === 'running') {
                logger.warn(
                  'SCHEDULER',
                  `Circuit Breaker: ${active.consecutiveRateLimits} ошибок RATE_LIMITED подряд — задача ${active.jobId} переведена на автопаузу для защиты от блокировки YouTube.`
                );
                this.pauseJob(active.jobId, latestJob.taskRevision, {
                  code: 'RATE_LIMITED',
                  message: 'Автопауза для защиты от лимита YouTube (HTTP 429/403)',
                });
              }
              return;
            }

            const cooldownMs = this.options.rateLimitCooldownFn
              ? this.options.rateLimitCooldownFn(active.consecutiveRateLimits)
              : computeRateLimitCooldown(active.consecutiveRateLimits);
            active.rateLimitUntilMs = Math.max(active.rateLimitUntilMs, Date.now() + cooldownMs);
            const waitMs = Math.max(200, active.rateLimitUntilMs - Date.now());
            logger.warn(
              'SCHEDULER',
              `Лимит YouTube [${videoId}] (RATE_LIMITED #${active.consecutiveRateLimits}/3): общее охлаждение ${Math.round(waitMs / 1000)} с, поточность снижена до 1`
            );
            this.itemsRepo.updateItem(itemId, { state: 'running', attempts: attempt + 1 });

            await this.cancellableSleep(active, waitMs);
            if (active.abortController.signal.aborted) return;
            if (active.isPaused) {
              resetItemIfPaused();
              return;
            }
            attempt++;
            continue;
          }

          if (!shouldRetry(attempt, retryClass)) {
            break;
          }

          const delayMs = Math.max(800, computeFullJitterBackoff(attempt, 1500, 20000));
          logger.warn('SCHEDULER', `Временный сбой [${videoId}] (${errCode}), автоповтор ${attempt}/3 через ${delayMs} мс`);
          this.itemsRepo.updateItem(itemId, { state: 'running', attempts: attempt + 1 });

          await this.cancellableSleep(active, delayMs);
          if (active.abortController.signal.aborted) break;
          if (active.isPaused) {
            resetItemIfPaused();
            return;
          }
          attempt++;
        }
      } catch (err) {
        if (!active.abortController.signal.aborted) {
          this.itemsRepo.updateItem(itemId, {
            state: 'failed',
            errorCode: 'UNKNOWN',
            errorMessageRedacted: (err as Error).message,
          });
        }
      } finally {
        active.activeItemCount--;
        active.activeItemIds.delete(itemId);
        if (!active.abortController.signal.aborted && !active.isPaused && this.activeJobs.has(active.jobId)) {
          this.emit('item:progress', { jobId: active.jobId, itemId });
          this.drainQueue(active.jobId);
        }
      }
    })();

    active.runningPromises.add(p);
    p.finally(() => {
      active.runningPromises.delete(p);
    });
  }

  private async finalizeJob(jobId: string): Promise<void> {
    const active = this.activeJobs.get(jobId);
    if (!active || active.abortController.signal.aborted) return;

    const jobDetail = this.jobsRepo.findJobById(jobId);
    if (!jobDetail || jobDetail.state === 'cancelled') return;

    const items = jobDetail.items;
    const completedItems = items.filter((i) => i.status === 'completed');
    const failedItems = items.filter((i) => i.status === 'failed');

    // Generate combined document if requested
    if (jobDetail.spec.combinedOutput && completedItems.length > 0 && !active.abortController.signal.aborted) {
      try {
        const combinedCues: Array<{ cues: SubtitleCue[]; metadata: VideoExportMetadata }> = [];
        for (const it of completedItems) {
          const t = this.transcriptsRepo.getTranscriptByVideoId(it.videoId);
          if (t) {
            combinedCues.push({
              cues: t.cues.map((c) => ({ startMs: c.startMs, endMs: c.endMs, text: c.text })),
              metadata: {
                videoId: t.videoId,
                title: t.title,
                channelTitle: t.channelTitle,
                sourceUrl: t.sourceUrl,
                languageCode: t.languageCode,
                captionKind: t.captionKind,
              },
            });
          }
        }

        const combinedText = renderCombinedDocument(combinedCues, 'txt', jobDetail.spec.includeTimestamps);
        const combinedMd = renderCombinedDocument(combinedCues, 'md', jobDetail.spec.includeTimestamps);
        await writeFile(join(jobDetail.spec.outputDirectory, 'combined-subtitles.txt'), combinedText, 'utf8');
        await writeFile(join(jobDetail.spec.outputDirectory, 'combined-subtitles.md'), combinedMd, 'utf8');
      } catch (err) {
        console.error('Failed to generate combined export:', err);
      }
    }

    // Generate subtitle-studio-manifest.json
    if (!active.abortController.signal.aborted) {
      try {
        const manifestItems: ExportManifestItem[] = items.map((it, idx) => ({
          index: idx + 1,
          videoId: it.videoId,
          title: it.title,
          sourceUrl: `https://www.youtube.com/watch?v=${it.videoId}`,
          status: it.status === 'completed' ? 'completed' : it.status === 'skipped' ? 'skipped' : 'failed',
          errorCode: it.errorCode,
          errorMessage: it.errorMessage,
          selectedLanguage: it.selectedLanguage,
          captionKind: it.captionKind,
          rawArtifact: it.rawArtifactSha256
            ? {
                path: `raw/${it.videoId}.vtt`,
                sha256: it.rawArtifactSha256,
                sizeBytes: 0,
              }
            : null,
        }));

        const manifest = generateExportManifest({
          appVersion: '1.2.0',
          engineLockSha256: jobDetail.spec.engineLockSha256,
          jobId: jobDetail.id,
          jobSpecHash: jobDetail.id,
          items: manifestItems,
        });

        await writeFile(
          join(jobDetail.spec.outputDirectory, 'subtitle-studio-manifest.json'),
          JSON.stringify(manifest, null, 2),
          'utf8'
        );
      } catch (err) {
        console.error('Failed to generate export manifest:', err);
      }
    }

    if (!this.activeJobs.has(jobId) || active.abortController.signal.aborted) {
      return;
    }

    // Determine final job state
    let finalState: 'completed' | 'partial' | 'failed' = 'completed';
    if (completedItems.length === 0 && failedItems.length > 0) {
      finalState = 'failed';
    } else if (failedItems.length > 0) {
      finalState = 'partial'; // REQ-038: partial is distinct from completed!
    }

    this.jobsRepo.updateJobState(jobId, jobDetail.taskRevision, finalState);
    this.activeJobs.delete(jobId);
    logger.info('SCHEDULER', `Задача ${jobId} завершена со статусом: ${finalState} (готово: ${completedItems.length}, сбоев: ${failedItems.length})`);
    this.emit('job:finished', { jobId, state: finalState });
  }
}
