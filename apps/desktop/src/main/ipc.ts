import { app, ipcMain, dialog, shell, type BrowserWindow } from 'electron';
import {
  IPC_CHANNELS,
  validateDiscoverSourcesRequest,
  validateStartJobRequest,
  validateJobControlRequest,
  validateSafeUrlForBrowser,
  type DiscoveredItemSummary,
  type SettingsV1,
} from '@subtitle-studio/contracts';
import { existsSync, rmSync, mkdirSync, statSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import {
  parseSourceList,
  logger,
  normalizeProxyUrl,
  redactProxyUrl,
  formatNetscapeCookies,
  hasYouTubeAuthCookies,
  inspectNetscapeCookieFile,
  fetchNotionDatabase,
  filterNewDiscoveredVideos,
  getLogsDirectoryStats,
  pruneLogsDirectory,
  cleanupOrphanedTempDirs,
} from '@subtitle-studio/core';
import {
  probeYouTubeSource,
  resolveEffectiveYtDlp,
  getYtDlpVersion,
  fetchYtDlpReleaseInfo,
  upgradeYtDlpEngine,
  rollbackYtDlpEngine,
} from '@subtitle-studio/ytdlp';
import type { JobsRepository, JobItemsRepository, TranscriptsRepository, SettingsRepository } from '@subtitle-studio/persistence';
import type { JobScheduler } from './jobScheduler.ts';
import { getEffectiveCookiesFile, getEffectiveProxy, type AppPaths } from './paths.ts';
import { validateIpcSender } from './security.ts';
// @ts-expect-error verify-binaries is a standalone mjs script
import { verifyBinaries } from '../../../../scripts/verify-binaries.mjs';

export function registerIpcHandlers(
  win: BrowserWindow,
  paths: AppPaths,
  repos: {
    jobs: JobsRepository;
    items: JobItemsRepository;
    transcripts: TranscriptsRepository;
    settings: SettingsRepository;
  },
  scheduler: JobScheduler
): void {
  // 1. sources:discover
  ipcMain.handle(IPC_CHANNELS.discoverSources, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const req = validateDiscoverSourcesRequest(payload);
    const parsedSources = parseSourceList(req.rawInput);

    const items = [];
    const seenVideoIds = new Set<string>();
    const warnings: string[] = [];

    const currentSettings = repos.settings.getSettings();
    const effectiveCookies = getEffectiveCookiesFile(currentSettings.network.cookieFile, paths.cookiesDir);
    const effectiveProxy = getEffectiveProxy(currentSettings.network.proxyUrl);

    for (const src of parsedSources) {
      if (!src.valid || !src.canonicalUrl) continue;
      if (src.kind === 'video' && src.videoId) {
        if (!seenVideoIds.has(src.videoId)) {
          seenVideoIds.add(src.videoId);
          items.push({
            videoId: src.videoId,
            title: `Video ${src.videoId}`,
            sourceIndex: items.length,
            isShort: 'unknown' as const,
          });
        }
      } else if (src.kind === 'playlist' || src.kind === 'channel') {
        try {
          const probed = await probeYouTubeSource(src.canonicalUrl, true, {
            executablePath: paths.ytDlpPath,
            jsRuntimePath: paths.denoPath,
            cookiesFile: effectiveCookies,
            proxyUrl: effectiveProxy,
          });
          for (const item of probed.items) {
            if (seenVideoIds.has(item.videoId)) continue;
            seenVideoIds.add(item.videoId);
            items.push({
              videoId: item.videoId,
              title: item.title,
              channelTitle: item.channelTitle,
              durationSec: item.durationSec,
              uploadDate: item.uploadDate,
              viewCount: item.viewCount,
              sourceIndex: items.length,
              isShort: item.isShort,
              playlistTitle: item.playlistTitle,
              playlistId: item.playlistId,
              thumbnailUrl: item.thumbnailUrl,
            });
          }
          warnings.push(...probed.warnings);
        } catch (err) {
          warnings.push(`discovery_failed for ${src.canonicalUrl}: ${(err as Error).message}`);
        }
      }
    }

    return { sources: parsedSources, items, warnings };
  });

  // 2. jobs:start
  ipcMain.handle(IPC_CHANNELS.startJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const req = validateStartJobRequest(payload);
    const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    const summary = repos.jobs.createJob({
      id: jobId,
      spec: {
        schemaVersion: 1,
        sourceUrls: req.sourceUrls,
        selectedVideoIds: req.selectedVideoIds,
        selectionOrder: req.selectionOrder,
        languagePriority: req.languagePriority,
        manualPolicy: req.manualPolicy,
        automaticPolicy: req.automaticPolicy,
        translationFallback: req.translationFallback,
        formats: req.formats,
        combinedOutput: req.combinedOutput,
        includeTimestamps: req.includeTimestamps,
        preserveSoundCues: req.preserveSoundCues,
        outputDirectory: req.outputDirectory,
        concurrency: req.concurrency || repos.settings.getSettings().engine.concurrency || 1,
        engineLockSha256: 'pinned',
        baselineVideoIds: req.baselineVideoIds,
        syncCutoffDate: req.syncCutoffDate,
      },
      sourceUrls: req.sourceUrls,
    });

    const metaMap = new Map<string, { title: string; channelTitle?: string; playlistTitle?: string; playlistId?: string }>();
    if (req.videoMetadata) {
      for (const m of req.videoMetadata) {
        metaMap.set(m.videoId, m);
      }
    }

    const itemInputs = req.selectedVideoIds.map((vid) => {
      const meta = metaMap.get(vid);
      const existingTranscript = repos.transcripts.getTranscriptByVideoId(vid);
      const bestTitle = meta?.title && !meta.title.startsWith('Video ')
        ? meta.title
        : (existingTranscript?.title || meta?.title || `Video ${vid}`);
      return {
        id: `item_${jobId}_${vid}`,
        jobId,
        videoId: vid,
        sourceUrl: `https://www.youtube.com/watch?v=${vid}`,
        title: bestTitle,
        channel: meta?.channelTitle || existingTranscript?.channelTitle,
        playlistTitle: meta?.playlistTitle,
        playlistId: meta?.playlistId,
        languageRequested: req.languagePriority,
      };
    });
    repos.items.insertJobItems(itemInputs);

    // Launch execution via scheduler
    scheduler.startJobExecution(jobId).catch((err) => {
      console.error(`Error executing job ${jobId}:`, err);
    });

    return summary;
  });

  // 3. jobs:pause, resume, cancel
  ipcMain.handle(IPC_CHANNELS.pauseJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const req = validateJobControlRequest(payload);
    const success = scheduler.pauseJob(req.jobId, req.taskRevision);
    return { success, state: 'paused' };
  });

  ipcMain.handle(IPC_CHANNELS.resumeJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const req = validateJobControlRequest(payload);
    const success = scheduler.resumeJob(req.jobId, req.taskRevision);
    return { success, state: 'running' };
  });

  ipcMain.handle(IPC_CHANNELS.cancelJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const req = validateJobControlRequest(payload);
    const success = scheduler.cancelJob(req.jobId, req.taskRevision);
    return { success, state: 'cancelled' };
  });

  // 4. jobs:retry-items
  ipcMain.handle(IPC_CHANNELS.retryItems, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { jobId, itemIds, videoIds } = payload as { jobId: string; itemIds?: string[]; videoIds?: string[] };
    let count = 0;
    if (itemIds && Array.isArray(itemIds)) {
      for (const id of itemIds) {
        if (repos.items.markItemForRetry(id)) count++;
      }
    } else if (videoIds && Array.isArray(videoIds)) {
      const items = repos.items.getJobItems(jobId);
      for (const vid of videoIds) {
        const item = items.find((i) => i.videoId === vid);
        if (item && repos.items.markItemForRetry(item.id)) count++;
      }
    }
    const job = repos.jobs.findJobById(jobId);
    if (job && count > 0) {
      scheduler.startJobExecution(jobId).catch(() => {});
    }
    return { retriedCount: count };
  });

  // 4b. jobs:skip-items
  ipcMain.handle(IPC_CHANNELS.skipItems, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { jobId, itemIds, videoIds } = (payload as { jobId: string; itemIds?: string[]; videoIds?: string[] }) || {};
    if (!jobId) throw new Error('missing_job_id');
    let targetItemIds: string[] | undefined;
    if (Array.isArray(itemIds) && itemIds.length > 0) {
      targetItemIds = itemIds;
    } else if (Array.isArray(videoIds) && videoIds.length > 0) {
      const items = repos.items.getJobItems(jobId);
      targetItemIds = videoIds
        .map((vid) => items.find((i) => i.videoId === vid)?.id)
        .filter((id): id is string => Boolean(id));
      if (targetItemIds.length === 0) {
        const cur = repos.jobs.findJobById(jobId);
        return { skippedCount: 0, jobState: cur?.state || 'unknown' };
      }
    }
    const skippedCount = repos.items.markItemsSkipped(jobId, targetItemIds);
    const jobDetail = repos.jobs.findJobById(jobId);
    let jobState = jobDetail?.state || 'unknown';
    if (jobDetail) {
      const hasPending = jobDetail.items.some((i) =>
        ['queued', 'running', 'normalizing', 'exporting'].includes(i.status)
      );
      if (
        jobDetail.failedItems === 0 &&
        !hasPending &&
        (jobDetail.state === 'partial' || jobDetail.state === 'failed')
      ) {
        const res = repos.jobs.updateJobState(jobId, jobDetail.taskRevision, 'completed');
        if (res.updated) jobState = 'completed';
      }
    }
    logger.info('JOBS', `Пропущено проблемных видео в задаче ${jobId}: ${skippedCount} (статус: ${jobState})`);
    return { skippedCount, jobState };
  });

  // 5. jobs:list, get
  ipcMain.handle(IPC_CHANNELS.listJobs, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { page = 1, limit = 50 } = (payload as { page?: number; limit?: number }) || {};
    const offset = (page - 1) * limit;
    const listRes = repos.jobs.listJobs(limit, offset);
    return {
      ...listRes,
      jobs: listRes.jobs.map((j) => ({
        ...j,
        cooldownUntil: scheduler.getJobRuntimeStatus(j.id)?.cooldownUntil ?? null,
      })),
    };
  });

  ipcMain.handle(IPC_CHANNELS.getJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { jobId } = payload as { jobId: string };
    const job = repos.jobs.findJobById(jobId);
    if (!job) return null;
    return {
      ...job,
      cooldownUntil: scheduler.getJobRuntimeStatus(job.id)?.cooldownUntil ?? null,
    };
  });

  // 6. library:search, getTranscript
  ipcMain.handle(IPC_CHANNELS.searchLibrary, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { query, language, channel, playlistTitle, limit, offset } = payload || {};
    return repos.transcripts.searchTranscripts(query, { language, channel, playlistTitle, limit, offset });
  });

  ipcMain.handle(IPC_CHANNELS.getTranscript, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { videoId } = payload as { videoId: string };
    return repos.transcripts.getTranscriptByVideoId(videoId);
  });

  // 7. dialog:chooseOutputDirectory
  ipcMain.handle(IPC_CHANNELS.chooseOutputDirectory, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const result = await dialog.showOpenDialog(win, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Выберите папку для сохранения субтитров',
    });
    if (result.canceled || !result.filePaths.length) return null;
    return result.filePaths[0];
  });

  // 8. shell:revealPath, openExternalYouTube, createDesktopShortcut
  ipcMain.handle(IPC_CHANNELS.revealPath, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { targetPath } = payload as { targetPath: string };
    if (!targetPath) return false;
    const resolved = targetPath === '__logs__' ? paths.logsDir : targetPath;
    try {
      if (existsSync(resolved) && statSync(resolved).isDirectory()) {
        await shell.openPath(resolved);
      } else {
        shell.showItemInFolder(resolved);
      }
      return true;
    } catch {
      return false;
    }
  });

  ipcMain.handle(IPC_CHANNELS.createDesktopShortcut, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    return { success: false, error: 'desktop_shortcut_web_only_or_nsis' };
  });

  ipcMain.handle(IPC_CHANNELS.openExternalYouTube, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { url } = payload as { url: string };
    if (!validateSafeUrlForBrowser(url)) {
      throw new Error('forbidden_external_url');
    }
    await shell.openExternal(url);
    return true;
  });

  // 9. settings
  ipcMain.handle(IPC_CHANNELS.getSettings, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    return repos.settings.getSettings();
  });

  ipcMain.handle(IPC_CHANNELS.updateSettings, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    repos.settings.saveSettings(payload as SettingsV1);
    const updated = repos.settings.getSettings();
    const effectiveCookies = getEffectiveCookiesFile(updated.network.cookieFile, paths.cookiesDir);
    const effectiveProxy = getEffectiveProxy(updated.network.proxyUrl);
    scheduler.updateNetworkOptions({
      cookiesFile: effectiveCookies,
      proxyUrl: effectiveProxy,
    });
    scheduler.updateConcurrency(updated.engine.concurrency || 1);
    return updated;
  });

  // 10. diagnostics:report
  ipcMain.handle(IPC_CHANNELS.getDiagnostics, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    let binaryStatus = false;
    try {
      const v = await verifyBinaries(paths.lockFilePath, paths.binDir);
      binaryStatus = v.length === 2;
    } catch {
      binaryStatus = false;
    }

    const effectiveEngine = await resolveEffectiveYtDlp({
      bundledPath: paths.bundledYtDlpPath,
      overrideDir: paths.overrideBinDir,
    });
    paths.ytDlpPath = effectiveEngine.executablePath;
    const ytDlpVer = effectiveEngine.version || (await getYtDlpVersion(effectiveEngine.executablePath));
    const currentSettings = repos.settings.getSettings();
    const activeChannel = effectiveEngine.channel || currentSettings.engine.channel || 'stable';
    const logStats = getLogsDirectoryStats(paths.logsDir);

    return {
      generatedAt: new Date().toISOString(),
      versions: {
        appVersion: '1.2.0',
        electronVersion: process.versions.electron || '44.2.0',
        chromiumVersion: process.versions.chrome || '152.0',
        nodeVersion: process.versions.node || '24.16.0',
        ytDlpVersion: ytDlpVer,
        ytDlpSource: effectiveEngine.source,
        ytDlpChannel: activeChannel,
        denoVersion: '2.9.6',
        platform: process.platform,
        arch: process.arch,
        osRelease: process.release?.name || 'Windows NT 10.0',
      },
      health: [
        {
          name: 'storage',
          status: 'ok',
          timestamp: new Date().toISOString(),
          message: `Каталог данных: ${paths.userData}`,
        },
        {
          name: 'yt-dlp',
          status: existsSync(effectiveEngine.executablePath) ? 'ok' : 'failed',
          timestamp: new Date().toISOString(),
          message: existsSync(effectiveEngine.executablePath)
            ? `Движок готов (${ytDlpVer || 'unknown'}, ${effectiveEngine.source === 'override' ? 'обновлённое ядро' : 'встроенное ядро'})`
            : 'yt-dlp.exe не найден',
        },
        {
          name: 'deno',
          status: existsSync(paths.denoPath) ? 'ok' : 'failed',
          timestamp: new Date().toISOString(),
          message: existsSync(paths.denoPath) ? `Рантайм готов (${paths.denoPath})` : 'deno.exe не найден',
        },
        {
          name: 'network',
          status: 'ok',
          timestamp: new Date().toISOString(),
          message: repos.settings.getSettings().network.proxyUrl
            ? `Прокси активен: ${redactProxyUrl(repos.settings.getSettings().network.proxyUrl || '')}`
            : 'Прямое подключение (без прокси)',
        },
        {
          name: 'binary-lock',
          status: binaryStatus ? 'ok' : 'failed',
          timestamp: new Date().toISOString(),
          message: binaryStatus ? 'Хэши исполняемых файлов проверены' : 'Проверка хэшей не пройдена',
        },
      ],
      recentFailures: [],
      privacyDisclaimer: 'Отчет диагностики не содержит персональных данных, cookies, токенов или паролей.',
      logsDir: paths.logsDir,
      storageStats: {
        logsBytes: logStats.bytes,
        logsFilesCount: logStats.filesCount,
        logsCapBytes: logStats.capBytes,
      },
    };
  });

  ipcMain.handle(IPC_CHANNELS.cleanupStorage, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const pruned = pruneLogsDirectory(paths.logsDir, { maxAgeDays: 7, maxTotalBytes: 3 * 1024 * 1024 });
    const s = repos.settings.getSettings();
    const activeIds = new Set(
      repos.jobs.listJobs(100, 0).jobs.filter((j) => ['running', 'queued', 'paused'].includes(j.state)).map((j) => j.id)
    );
    const dirs = [s.output.defaultOutputDirectory, ...repos.jobs.listJobs(100, 0).jobs.map((j) => j.outputDirectory)].filter(Boolean);
    const cleanedTemp = cleanupOrphanedTempDirs(dirs, activeIds, 24);
    logger.info('SYSTEM', `Очистка диска: удалено архивов логов ${pruned.removedFiles}, папок .temp ${cleanedTemp.removedDirs}`);
    return {
      removedLogFiles: pruned.removedFiles,
      removedTempDirs: cleanedTemp.removedDirs,
      freedBytes: pruned.freedBytes + cleanedTemp.freedBytes,
    };
  });

  ipcMain.handle(IPC_CHANNELS.clearFinishedJobs, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const deletedCount = repos.jobs.clearFinishedJobs();
    logger.info('JOBS', `Очищены завершенные/ошибочные задачи (${deletedCount} шт.)`);
    return { deletedCount };
  });

  ipcMain.handle(IPC_CHANNELS.getCookieStatus, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const currentSettings = repos.settings.getSettings();
    const effective = getEffectiveCookiesFile(currentSettings.network.cookieFile, paths.cookiesDir);
    return inspectNetscapeCookieFile(effective);
  });

  // 11. diagnostics:getLogs
  ipcMain.handle(IPC_CHANNELS.getLogs, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { limit = 200 } = (payload as { limit?: number }) || {};
    return logger.getRecentLogs(limit);
  });

  // 12. diagnostics:clearLogs
  ipcMain.handle(IPC_CHANNELS.clearLogs, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    logger.clearLogs();
    return true;
  });

  // 13. network:testProxy
  ipcMain.handle(IPC_CHANNELS.testProxy, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { proxyUrl } = payload as { proxyUrl: string };
    if (!proxyUrl || !proxyUrl.trim()) {
      return { ok: false, error: 'Прокси не указан' };
    }
    const norm = normalizeProxyUrl(proxyUrl.trim());
    if (!norm) {
      return { ok: false, error: 'Неверный формат прокси. Используйте ip:port или ip:port:user:pass' };
    }

    const start = Date.now();
    logger.info('NETWORK', `Тестирование подключения через прокси: ${redactProxyUrl(norm)}`);

    return new Promise((resolve) => {
      const proc = spawn('curl.exe', ['-s', '--max-time', '7', '-x', norm, 'https://api.ipify.org?format=json']);
      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', (d) => { stdout += d; });
      proc.stderr.on('data', (d) => { stderr += d; });

      proc.on('close', (code) => {
        const latencyMs = Date.now() - start;
        if (code === 0 && stdout.trim()) {
          try {
            const parsed = JSON.parse(stdout.trim());
            logger.info('NETWORK', `Тест прокси успешен! Внешний IP: ${parsed.ip} (${latencyMs} ms)`);
            return resolve({ ok: true, ip: parsed.ip, latencyMs });
          } catch {
            const ip = stdout.trim();
            logger.info('NETWORK', `Тест прокси успешен! Внешний IP: ${ip} (${latencyMs} ms)`);
            return resolve({ ok: true, ip, latencyMs });
          }
        }

        // Try youtube.com
        const ytProc = spawn('curl.exe', ['-s', '-I', '--max-time', '7', '-x', norm, 'https://www.youtube.com/generate_204']);
        let ytOut = '';
        ytProc.stdout.on('data', (d) => { ytOut += d; });
        ytProc.on('close', (ytCode) => {
          const ytLatency = Date.now() - start;
          if (ytCode === 0 && (ytOut.includes('204') || ytOut.includes('200') || ytOut.includes('HTTP/'))) {
            logger.info('NETWORK', `Тест прокси успешен: YouTube ответил (${ytLatency} ms)`);
            return resolve({ ok: true, message: 'YouTube доступен через прокси', latencyMs: ytLatency });
          }
          const errMsg = stderr.trim() || 'Таймаут или ошибка подключения к прокси';
          logger.warn('NETWORK', `Тест прокси завершился с ошибкой: ${errMsg}`);
          return resolve({ ok: false, error: errMsg });
        });
      });

      proc.on('error', (err) => {
        logger.warn('NETWORK', `curl.exe ошибка: ${err.message}`);
        resolve({ ok: false, error: 'curl.exe недоступен: ' + err.message });
      });
    });
  });

  // 14. jobs:delete
  ipcMain.handle(IPC_CHANNELS.deleteJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { jobId, deleteFiles } = payload as { jobId: string; deleteFiles?: boolean };
    if (!jobId) throw new Error('missing_job_id');

    const filesToDelete: string[] = [];
    const jobDetail = repos.jobs.findJobById(jobId);
    if (deleteFiles && jobDetail) {
      for (const it of jobDetail.items) {
        const t = repos.transcripts.getTranscriptByVideoId(it.videoId);
        if (t?.rawArtifactPath && existsSync(t.rawArtifactPath)) {
          filesToDelete.push(t.rawArtifactPath);
        }
        if (t?.normalizedArtifactPath && existsSync(t.normalizedArtifactPath)) {
          filesToDelete.push(t.normalizedArtifactPath);
        }
      }
    }

    const res = repos.jobs.deleteJob(jobId);
    logger.info('JOBS', `Удалена задача ${jobId} из базы данных`);

    if (deleteFiles && filesToDelete.length > 0) {
      let count = 0;
      for (const file of filesToDelete) {
        try {
          if (existsSync(file)) {
            rmSync(file, { force: true });
            count++;
          }
        } catch (err) {
          logger.warn('STORAGE', `Не удалось удалить файл ${file}: ${(err as Error).message}`);
        }
      }
      logger.info('STORAGE', `Удалено ${count} конкретных файлов задачи ${jobId} (общие папки сохранены)`);
    }
    return { success: true };
  });

  // 15. auth:acquire-cookies
  ipcMain.handle(IPC_CHANNELS.acquireYouTubeCookies, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const authProfileDir = join(paths.userData, 'auth_profile');
    if (!existsSync(authProfileDir)) mkdirSync(authProfileDir, { recursive: true });

    logger.info('AUTH', 'Запуск системного браузера для авторизации в Google / YouTube...');
    const { chromium } = await import('playwright');
    let context = null;
    const launchArgs = [
      '--disable-blink-features=AutomationControlled',
      '--no-sandbox',
    ];
    const ignoreDefault = ['--enable-automation'];

    for (const channel of ['msedge', 'chrome', undefined]) {
      try {
        context = await chromium.launchPersistentContext(authProfileDir, {
          channel,
          headless: false,
          viewport: { width: 880, height: 750 },
          args: launchArgs,
          ignoreDefaultArgs: ignoreDefault,
        });
        logger.info('AUTH', `Браузер успешно запущен (канал: ${channel || 'bundled'})`);
        break;
      } catch (err) {
        logger.warn('AUTH', `Не удалось запустить браузер с channel=${channel}: ${(err as Error).message}`);
      }
    }

    if (!context) {
      throw new Error('Не удалось запустить системный браузер (Edge или Chrome) для авторизации.');
    }

    try {
      const page = context.pages()[0] || (await context.newPage());
      await page
        .goto('https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com', {
          waitUntil: 'domcontentloaded',
          timeout: 45000,
        })
        .catch((err: Error) => {
          logger.warn('AUTH', 'Переход на страницу входа Google: ' + err.message);
        });

      const pollStart = Date.now();
      const TIMEOUT_MS = 5 * 60 * 1000;
      let authSuccess = false;
      let foundCookies: Array<{
        name: string;
        value: string;
        domain: string;
        path?: string;
        secure?: boolean;
        expires?: number;
        httpOnly?: boolean;
      }> = [];

      while (Date.now() - pollStart < TIMEOUT_MS) {
        if (!context.pages() || context.pages().length === 0) {
          break;
        }

        try {
          const rawCookies = await context.cookies([
            'https://www.youtube.com',
            'https://youtube.com',
            'https://accounts.google.com',
            'https://google.com',
          ]);

          if (hasYouTubeAuthCookies(rawCookies)) {
            authSuccess = true;
            foundCookies = rawCookies;
            break;
          }
        } catch {
          break;
        }

        await new Promise((r) => setTimeout(r, 1500));
      }

      if (authSuccess) {
        const netscapeContent = formatNetscapeCookies(foundCookies);
        const targetCookiePath = join(paths.cookiesDir, 'cookies.txt');
        await writeFile(targetCookiePath, netscapeContent, 'utf-8');

        const cur = repos.settings.getSettings();
        cur.network.cookieFile = targetCookiePath;
        repos.settings.saveSettings(cur);

        scheduler.updateNetworkOptions({
          cookiesFile: targetCookiePath,
          proxyUrl: getEffectiveProxy(cur.network.proxyUrl),
        });

        logger.info(
          'AUTH',
          `✓ Cookies YouTube успешно получены (${foundCookies.length} шт.) и сохранены в ${targetCookiePath}`
        );

        await new Promise((r) => setTimeout(r, 1200));
        try {
          await context.close();
        } catch {}

        return {
          success: true,
          count: foundCookies.length,
          cookieFile: targetCookiePath,
        };
      } else {
        try {
          await context.close();
        } catch {}
        return {
          success: false,
          error: 'Авторизация не была завершена или окно браузера было закрыто пользователем.',
        };
      }
    } catch (err) {
      try {
        await context.close();
      } catch {}
      throw err;
    }
  });

  // 16. sources:discover-notion
  ipcMain.handle(IPC_CHANNELS.discoverNotionSources, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { notionUrl } = (payload as { notionUrl?: string }) || {};
    if (!notionUrl) throw new Error('missing_notion_url');

    logger.info('NOTION', `Загрузка базы данных из Notion: ${notionUrl}`);
    const result = await fetchNotionDatabase(notionUrl, {
      onProgress: (loaded, total) => {
        logger.info('NOTION', `Загружено ${loaded}${total ? ` из ${total}` : ''} записей`);
      },
    });

    const items: DiscoveredItemSummary[] = [];
    let skippedCount = 0;
    const invalidLinks: Array<{ title: string; url: string; reason: string }> = [];
    for (const item of result.items) {
      if (!item.youtubeUrl || !item.videoId) {
        skippedCount++;
        if (item.youtubeUrl && item.invalidReason) {
          invalidLinks.push({
            title: item.title || '(без названия)',
            url: item.youtubeUrl,
            reason: item.invalidReason,
          });
        }
        continue;
      }
      const displayTitle = item.date ? `${item.title} — ${item.date}` : item.title;
      items.push({
        videoId: item.videoId,
        title: displayTitle,
        channelTitle: item.host || undefined,
        uploadDate: item.date || undefined,
        sourceIndex: items.length,
        isShort: false,
        tags: item.tags,
        format: item.format,
        contentType: item.contentType,
        notionTitle: item.title,
        notionDate: item.date,
      });
    }

    logger.info('NOTION', `Найдено ${items.length} видео с валидными YouTube-ссылками (пропущено ${skippedCount}, битых ссылок: ${invalidLinks.length})`);
    return {
      items,
      allTags: result.allTags,
      allFormats: result.allFormats,
      totalRows: result.totalRows,
      skippedCount,
      invalidLinks,
    };
  });

  // 17. jobs:sync
  ipcMain.handle(IPC_CHANNELS.syncJob, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const { jobId } = (payload as { jobId?: string }) || {};
    if (!jobId) throw new Error('missing_job_id');

    const jobDetail = repos.jobs.findJobById(jobId);
    if (!jobDetail) throw new Error('Задача не найдена: ' + jobId);

    const sourceUrls = jobDetail.spec.sourceUrls || [];
    if (sourceUrls.length === 0) throw new Error('Задача не содержит URL источника для синхронизации.');

    const existingItems = repos.items.getJobItems(jobId);
    const existingVideoIds = new Set(existingItems.map((i) => i.videoId));

    const currentSettings = repos.settings.getSettings();
    const cookiesFile = getEffectiveCookiesFile(currentSettings.network.cookieFile, paths.cookiesDir);
    const proxyUrl = getEffectiveProxy(currentSettings.network.proxyUrl);

    logger.info('SYNC', `Синхронизация задачи ${jobId}: проверка новых видео относительно даты загрузки...`);

    const allCandidates: Array<{
      videoId: string;
      title?: string;
      channelTitle?: string;
      playlistTitle?: string;
      playlistId?: string;
      uploadDate?: string | null;
    }> = [];

    for (const srcUrl of sourceUrls) {
      try {
        if (/notion\.(site|so)/i.test(srcUrl)) {
          const notionRes = await fetchNotionDatabase(srcUrl);
          for (const item of notionRes.items) {
            if (!item.youtubeUrl || !item.videoId) continue;
            allCandidates.push({
              videoId: item.videoId,
              title: item.date ? `${item.title} — ${item.date}` : item.title,
              channelTitle: item.host || undefined,
              uploadDate: item.date || null,
            });
          }
        } else {
          const probed = await probeYouTubeSource(srcUrl, true, {
            executablePath: paths.ytDlpPath,
            jsRuntimePath: paths.denoPath,
            cookiesFile,
            proxyUrl,
          });
          for (const item of probed.items) {
            allCandidates.push({
              videoId: item.videoId,
              title: item.title,
              channelTitle: item.channelTitle,
              playlistTitle: item.playlistTitle,
              playlistId: item.playlistId,
              uploadDate: item.uploadDate || null,
            });
          }
        }
      } catch (err) {
        logger.warn('SYNC', `Ошибка при сканировании источника ${srcUrl}: ${(err as Error).message}`);
      }
    }

    const filtered = filterNewDiscoveredVideos({
      candidates: allCandidates,
      existingVideoIds,
      baselineVideoIds: jobDetail.spec.baselineVideoIds,
      syncCutoffDate: jobDetail.spec.syncCutoffDate,
      fallbackJobDateIso: jobDetail.completedAt || jobDetail.startedAt || jobDetail.updatedAt || jobDetail.createdAt,
    });

    const nowIso = new Date().toISOString();
    repos.jobs.updateJobOptionsMetadata(jobId, {
      baselineVideoIds: filtered.updatedBaselineVideoIds,
      syncCutoffDate: filtered.nextCutoffDate,
      lastSyncedAt: nowIso,
    });

    if (filtered.newVideos.length === 0) {
      logger.info('SYNC', `Синхронизация задачи ${jobId}: новых видео с ${filtered.cutoffDateUsed || 'даты загрузки'} не найдено.`);
      return {
        success: true,
        addedCount: 0,
        message: filtered.cutoffDateUsed
          ? `Новых видео с ${filtered.cutoffDateUsed} не найдено.`
          : 'Новых видео не найдено.',
      };
    }

    const newItems = filtered.newVideos.map((item) => ({
      id: `item_${jobId}_${item.videoId}`,
      jobId,
      videoId: item.videoId,
      sourceUrl: `https://www.youtube.com/watch?v=${item.videoId}`,
      title: item.title || `Video ${item.videoId}`,
      channel: item.channelTitle,
      playlistTitle: item.playlistTitle,
      playlistId: item.playlistId,
      languageRequested: jobDetail.spec.languagePriority,
    }));

    repos.items.insertJobItems(newItems);
    const rev = jobDetail.taskRevision || 1;
    repos.jobs.resetJobForSync(jobId, rev);

    logger.info('SYNC', `Синхронизация задачи ${jobId}: добавлено ${newItems.length} новых видео.`);
    scheduler.startJobExecution(jobId).catch((err) => {
      logger.error('SYNC', `Ошибка запуска задачи после синхронизации: ${(err as Error).message}`);
    });

    return {
      success: true,
      addedCount: newItems.length,
      message: `Добавлено ${newItems.length} новых видео. Выгрузка запущена.`,
    };
  });

  // 18. engine:check-update, upgrade, rollback
  ipcMain.handle(IPC_CHANNELS.checkEngineUpdate, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const currentSettings = repos.settings.getSettings();
    const channel = currentSettings.engine.channel || 'stable';
    const proxyUrl = getEffectiveProxy(currentSettings.network.proxyUrl);
    const effective = await resolveEffectiveYtDlp({
      bundledPath: paths.bundledYtDlpPath,
      overrideDir: paths.overrideBinDir,
    });
    const currentVersion = effective.version || (await getYtDlpVersion(effective.executablePath));
    const release = await fetchYtDlpReleaseInfo({ channel, proxyUrl });
    return {
      currentVersion,
      latestVersion: release.version,
      updateAvailable: currentVersion !== release.version,
      channel,
      source: effective.source,
      publishedAt: release.publishedAt,
      releaseUrl: release.releaseUrl,
    };
  });

  ipcMain.handle(IPC_CHANNELS.upgradeEngine, async (event, payload) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    if (scheduler.hasActiveRunningItems()) {
      throw new Error('active_jobs_in_progress: Дождитесь завершения или приостановите активные задачи перед обновлением ядра.');
    }
    const req = (payload as { channel?: 'stable' | 'nightly'; force?: boolean }) || {};
    const currentSettings = repos.settings.getSettings();
    const channel = req.channel || currentSettings.engine.channel || 'stable';
    const proxyUrl = getEffectiveProxy(currentSettings.network.proxyUrl);
    const effective = await resolveEffectiveYtDlp({
      bundledPath: paths.bundledYtDlpPath,
      overrideDir: paths.overrideBinDir,
    });

    logger.info('ENGINE', `Запуск обновления ядра yt-dlp (канал: ${channel}, текущая версия: ${effective.version || 'unknown'})...`);
    const result = await upgradeYtDlpEngine({
      overrideDir: paths.overrideBinDir,
      channel,
      proxyUrl,
      force: req.force,
      currentVersion: effective.version,
    });

    if (result.upgraded) {
      paths.ytDlpPath = result.executablePath;
      scheduler.updateEngineExecutable(result.executablePath);
      logger.info('ENGINE', `✓ Ядро yt-dlp обновлено: ${result.previousVersion || 'unknown'} -> ${result.version}`);
    } else {
      logger.info('ENGINE', `Ядро yt-dlp уже актуально (${result.version}).`);
    }

    return {
      upgraded: result.upgraded,
      alreadyUpToDate: result.alreadyUpToDate,
      previousVersion: result.previousVersion,
      version: result.version,
      channel: result.channel,
      source: result.source,
    };
  });

  ipcMain.handle(IPC_CHANNELS.rollbackEngine, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    if (scheduler.hasActiveRunningItems()) {
      throw new Error('active_jobs_in_progress: Дождитесь завершения или приостановите активные задачи перед откатом ядра.');
    }
    const res = await rollbackYtDlpEngine({
      overrideDir: paths.overrideBinDir,
      bundledPath: paths.bundledYtDlpPath,
    });
    paths.ytDlpPath = res.executablePath;
    scheduler.updateEngineExecutable(res.executablePath);
    logger.info('ENGINE', `Выполнен откат ядра yt-dlp: ${res.version || 'unknown'} (${res.source})`);
    return {
      rolledBack: res.rolledBack,
      source: res.source,
      version: res.version,
    };
  });

  // 19. app:shutdown
  ipcMain.handle(IPC_CHANNELS.shutdownApp, async (event) => {
    if (!validateIpcSender(event)) throw new Error('unauthorized_ipc_sender');
    const pausedJobs = scheduler.shutdownAll();
    logger.info('SYSTEM', `Завершение работы Desktop-приложения пользователем, приостановлено задач: ${pausedJobs}`);
    setTimeout(() => {
      app.quit();
    }, 120);
    return { ok: true, mode: 'desktop' as const, pausedJobs };
  });
}
