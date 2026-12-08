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

  hasActiveRunningItems(): boolean {
    for (const active of this.activeJobs.values()) {
      if (active.activeItemCount > 0) return true;
    }
    return false;
  }

  async startJobExecution(jobId: string): Promise<void> {
    const jobDetail = this.jobsRepo.findJobById(jobId);
    if (!jobDetail) throw new Error(`job_not_found:${jobId}`);

    const existingActive = this.activeJobs.get(jobId);
    if (existingActive) {
      existingActive.isPaused = false;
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
      effectiveConcurrency: jobDetail.spec.concurrency || 1,
      consecutiveRateLimits: 0,
      rateLimitUntilMs: 0,
      cooldownTimer: null,
    };
    this.activeJobs.set(jobId, activeState);

    if (jobDetail.state !== 'running') {
      if (jobDetail.state === 'partial' || jobDetail.state === 'failed' || jobDetail.state === 'ready') {
        const qRes = this.jobsRepo.updateJobState(jobId, jobDetail.taskRevision, 'queued');
        jobDetail.taskRevision = qRes.newRevision;
        jobDetail.state = 'queued';
      }
      if (jobDetail.state === 'queued' || jobDetail.state === 'paused') {
        const rRes = this.jobsRepo.updateJobState(jobId, jobDetail.taskRevision, 'running');
        jobDetail.taskRevision = rRes.newRevision;
        jobDetail.state = 'running';
      }
    }
    logger.info('SCHEDULER', `Запуск выполнения задачи ${jobId}`);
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
    active.isPaused = false;
    active.consecutiveRateLimits = 0;
    active.rateLimitUntilMs = 0;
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
      active.abortController.abort();
      this.activeJobs.delete(jobId);
    }
    const cancelled = this.jobsRepo.cancelJob(jobId, taskRevision);
    logger.warn('SCHEDULER', `Задача ${jobId} отменена пользователем`);
    this.emit('job:cancelled', { jobId });
    return cancelled;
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
      try {
        if (active.abortController.signal.aborted || active.isPaused) return;
        // Polite pacing delay to prevent YouTube HTTP 429 rate limiting on batch extraction
        const basePacing = this.options.interItemDelayMs ?? (2000 + Math.floor(Math.random() * 2000));
        if (basePacing > 0) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, basePacing);
            active.abortController.signal.addEventListener('abort', () => {
              clearTimeout(t);
              resolve();
            }, { once: true });
          });
        }
        if (active.abortController.signal.aborted || active.isPaused) return;

        let attempt = 1;
        while (!active.abortController.signal.aborted && !active.isPaused) {
          const gateWaitMs = active.rateLimitUntilMs - Date.now();
          if (gateWaitMs > 0) {
            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, gateWaitMs);
              active.abortController.signal.addEventListener('abort', () => {
                clearTimeout(t);
                resolve();
              }, { once: true });
            });
          }
          if (active.abortController.signal.aborted || active.isPaused) return;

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

            await new Promise<void>((resolve) => {
              const t = setTimeout(resolve, waitMs);
              active.abortController.signal.addEventListener('abort', () => {
                clearTimeout(t);
                resolve();
              }, { once: true });
            });
            if (active.abortController.signal.aborted || active.isPaused) return;
            attempt++;
            continue;
          }

          if (!shouldRetry(attempt, retryClass)) {
            break;
          }

          const delayMs = Math.max(800, computeFullJitterBackoff(attempt, 1500, 20000));
          logger.warn('SCHEDULER', `Временный сбой [${videoId}] (${errCode}), автоповтор ${attempt}/3 через ${delayMs} мс`);
          this.itemsRepo.updateItem(itemId, { state: 'running', attempts: attempt + 1 });

          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, delayMs);
            active.abortController.signal.addEventListener('abort', () => {
              clearTimeout(t);
              resolve();
            }, { once: true });
          });
          if (active.abortController.signal.aborted) break;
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
          status: it.status === 'completed' ? 'completed' : 'failed',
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
          appVersion: '1.0.0',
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
