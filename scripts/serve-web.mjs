import http from 'node:http';
import { readFile, stat, mkdir, writeFile } from 'node:fs/promises';
import { existsSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { spawn, execFile, exec } from 'node:child_process';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

async function getPlaywrightChromium() {
  const pw = await import('playwright');
  return pw.chromium;
}

let activeCookieContext = null; // Guard against concurrent acquireYouTubeCookies calls
let activeFolderPickPromise = null; // Guard against concurrent chooseOutputDirectory calls

const QUIET_POLL_ACTIONS = new Set([
  'listJobs',
  'getJob',
  'getLogs',
  'getCookieStatus',
  'getDiagnostics',
  'getSettings',
  'searchLibrary',
  'getTranscript',
  'checkEngineUpdate',
  'discoverSources',
  'discoverNotionSources',
  'startJob',
  'syncJob',
  'deleteJob',
  'clearFinishedJobs',
  'acquireYouTubeCookies',
  'testProxy',
  'upgradeEngine',
  'rollbackEngine',
  'cleanupStorage',
]);

process.on('uncaughtException', (err) => {
  console.error('[WebDevServer FATAL uncaughtException]:', err);
  try {
    logger.error('SYSTEM', `FATAL uncaughtException: ${err?.stack || err?.message || String(err)}`);
  } catch {}
});
process.on('unhandledRejection', (reason) => {
  console.error('[WebDevServer FATAL unhandledRejection]:', reason);
  try {
    logger.error('SYSTEM', `FATAL unhandledRejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`);
  } catch {}
});
process.stdout?.on('error', (err) => {
  if (err?.code === 'EPIPE') return;
});
process.stderr?.on('error', (err) => {
  if (err?.code === 'EPIPE') return;
});

import {
  openDatabase,
  JobsRepository,
  JobItemsRepository,
  TranscriptsRepository,
  SettingsRepository,
} from '@subtitle-studio/persistence';
import {
  parseSourceList,
  normalizeProxyUrl,
  redactProxyUrl,
  logger,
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
import {
  validateDiscoverSourcesRequest,
  validateStartJobRequest,
  validateJobControlRequest,
  validateSafeUrlForBrowser,
  exportSettingsJson,
  importSettingsJson,
} from '@subtitle-studio/contracts';
import { JobScheduler } from '../apps/desktop/src/main/jobScheduler.ts';
function getEffectiveCookiesFile(customFile, cookiesDir) {
  if (customFile && existsSync(customFile)) return customFile;
  if (cookiesDir) {
    const defaultFile = join(cookiesDir, 'cookies.txt');
    if (existsSync(defaultFile)) return defaultFile;
  }
  return undefined;
}

function getEffectiveProxy(customProxy) {
  if (customProxy && customProxy.trim()) {
    const norm = normalizeProxyUrl(customProxy.trim());
    return norm || undefined;
  }
  const envProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
  if (envProxy && envProxy.trim()) {
    const norm = normalizeProxyUrl(envProxy.trim());
    return norm || undefined;
  }
  return undefined;
}

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');
const distDir = join(rootDir, 'dist', 'renderer');
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 4173;

// Resolve paths
const appData = process.env.APPDATA || (process.platform === 'darwin' ? process.env.HOME + '/Library/Application Support' : process.env.HOME + '/.config');
const userData = join(appData, 'youtube-subtitle-studio');
const cookiesDir = join(userData, 'user_cookies');
const logsDir = join(userData, 'logs');
const databasePath = join(userData, 'subtitle-studio.db');

if (!existsSync(userData)) mkdirSync(userData, { recursive: true });
if (!existsSync(cookiesDir)) mkdirSync(cookiesDir, { recursive: true });
if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
logger.init(logsDir);

async function runProxyTest(rawProxy) {
  if (!rawProxy || !rawProxy.trim()) {
    return { ok: false, error: 'Прокси не указан' };
  }
  const norm = normalizeProxyUrl(rawProxy.trim());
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
}

const binDir = join(rootDir, 'resources', 'bin', 'win32-x64');
const overrideBinDir = join(userData, 'bin', 'win32-x64');
const bundledYtDlpPath = join(binDir, 'yt-dlp.exe');
const effectiveEngineInit = await resolveEffectiveYtDlp({
  bundledPath: bundledYtDlpPath,
  overrideDir: overrideBinDir,
});
let ytDlpPath = effectiveEngineInit.executablePath;
const denoPath = join(binDir, 'deno.exe');

// Initialize database & repositories
const db = openDatabase(databasePath);
const jobsRepo = new JobsRepository(db);
const itemsRepo = new JobItemsRepository(db);
itemsRepo.reconcileInterruptedItemsOnStartup();
const transcriptsRepo = new TranscriptsRepository(db);
const settingsRepo = new SettingsRepository(db);

const currentSettings = settingsRepo.getSettings();
const effectiveCookies = getEffectiveCookiesFile(currentSettings.network.cookieFile, cookiesDir);
const effectiveProxy = getEffectiveProxy(currentSettings.network.proxyUrl);

// Clean orphaned .temp folders older than 24h from past runs
try {
  const knownDirs = [
    currentSettings.output?.defaultOutputDirectory,
    ...jobsRepo.listJobs(50, 0).jobs.map((j) => j.outputDirectory),
  ].filter(Boolean);
  cleanupOrphanedTempDirs(knownDirs, new Set(), 24);
} catch {}

async function trySilentCdpCookieRefresh() {
  let chromium;
  try {
    chromium = await getPlaywrightChromium();
  } catch (err) {
    logger.warn('AUTH', `Playwright недоступен для тихого обновления cookies: ${err?.message || String(err)}`);
    return { success: false };
  }
  for (const port of [9225, 9222]) {
    let testBrowser = null;
    try {
      testBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
      const contexts = testBrowser.contexts();
      for (const ctx of contexts) {
        const rawCookies = await ctx.cookies([
          'https://www.youtube.com',
          'https://youtube.com',
          'https://accounts.google.com',
          'https://google.com',
        ]);
        if (hasYouTubeAuthCookies(rawCookies)) {
          const netscapeContent = formatNetscapeCookies(rawCookies);
          const targetCookiePath = join(cookiesDir, 'cookies.txt');
          await writeFile(targetCookiePath, netscapeContent, 'utf-8');
          const cur = settingsRepo.getSettings();
          cur.network.cookieFile = targetCookiePath;
          settingsRepo.saveSettings(cur);
          logger.info('AUTH', `Тихое обновление cookies через CDP :${port} (${rawCookies.length} шт.)`);
          return { success: true, cookieFile: targetCookiePath };
        }
      }
    } catch {
      // Port not listening
    } finally {
      if (testBrowser) {
        await testBrowser.close().catch(() => {});
      }
    }
  }
  return { success: false };
}

const scheduler = new JobScheduler(jobsRepo, itemsRepo, transcriptsRepo, {
  executablePath: ytDlpPath,
  jsRuntimePath: denoPath,
  cookiesFile: effectiveCookies,
  cookiesFromBrowser: undefined,
  proxyUrl: effectiveProxy,
  defaultConcurrency: currentSettings.engine.concurrency || 1,
  onCookieRecovery: trySilentCdpCookieRefresh,
});

// Auto-resume active jobs if any were left running or queued
try {
  const activeJobs = jobsRepo.listJobs(10, 0).jobs.filter((j) => j.state === 'running' || j.state === 'queued');
  for (const aj of activeJobs) {
    scheduler.startJobExecution(aj.id).catch((err) => {
      console.error('Auto-resume failed for job ' + aj.id + ':', err);
    });
  }
} catch (err) {
  console.warn('Failed to auto-resume active jobs:', err);
}

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const WEB_BRIDGE_SCRIPT = `
(function() {
  async function callRpc(action, payload) {
    const res = await fetch('/api/rpc', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload })
    });
    const data = await res.json();
    if (!res.ok || data.error) {
      throw new Error(data.error || 'Server error');
    }
    return data.result;
  }

  window.__subtitleStudioWebMode = true;
  window.subtitleStudio = {
    discoverSources: (req) => callRpc('discoverSources', req),
    startJob: (req) => callRpc('startJob', req),
    pauseJob: (req) => callRpc('pauseJob', req),
    resumeJob: (req) => callRpc('resumeJob', req),
    cancelJob: (req) => callRpc('cancelJob', req),
    retryItems: (req) => callRpc('retryItems', req),
    skipItems: (req) => callRpc('skipItems', req),
    listJobs: (page, limit) => callRpc('listJobs', { page, limit }),
    getJob: (jobId) => callRpc('getJob', { jobId }),
    searchLibrary: (req) => callRpc('searchLibrary', req),
    getTranscript: (videoId) => callRpc('getTranscript', { videoId }),
    chooseOutputDirectory: () => callRpc('chooseOutputDirectory', {}),
    revealPath: (targetPath) => callRpc('revealPath', { targetPath }),
    openExternalYouTube: (url) => callRpc('openExternalYouTube', { url }),
    getSettings: () => callRpc('getSettings', {}),
    updateSettings: (settings) => callRpc('updateSettings', settings),
    importSettings: (rawJson) => callRpc('importSettings', { rawJson }),
    exportSettings: () => callRpc('exportSettings', {}),
    getDiagnostics: () => callRpc('getDiagnostics', {}),
    getLogs: (limit) => callRpc('getLogs', { limit }),
    clearLogs: () => callRpc('clearLogs', {}),
    testProxy: (proxyUrl) => callRpc('testProxy', { proxyUrl }),
    deleteJob: (jobId, deleteFiles) => callRpc('deleteJob', { jobId, deleteFiles }),
    acquireYouTubeCookies: () => callRpc('acquireYouTubeCookies', {}),
    syncJob: (jobId) => callRpc('syncJob', { jobId }),
    discoverNotionSources: (notionUrl) => callRpc('discoverNotionSources', { notionUrl }),
    checkEngineUpdate: () => callRpc('checkEngineUpdate', {}),
    upgradeEngine: (req) => callRpc('upgradeEngine', req || {}),
    rollbackEngine: () => callRpc('rollbackEngine', {}),
    clearFinishedJobs: () => callRpc('clearFinishedJobs', {}),
    getCookieStatus: () => callRpc('getCookieStatus', {}),
    createDesktopShortcut: () => callRpc('createDesktopShortcut', {}),
    cleanupStorage: () => callRpc('cleanupStorage', {}),
    shutdownApp: () => callRpc('shutdownApp', {}),
  };
  console.log('[SubtitleStudio] WebBridge active and connected to local API');
})();
`;

async function handleRpc(action, payload) {
  if (!QUIET_POLL_ACTIONS.has(action)) {
    logger.info('RPC', `Действие: ${action}`);
  }
  const currentSettings = settingsRepo.getSettings();
  const cookies = getEffectiveCookiesFile(currentSettings.network.cookieFile, cookiesDir);
  const cookiesFromBrowser = undefined;
  const proxy = getEffectiveProxy(currentSettings.network.proxyUrl);

  switch (action) {
    case 'discoverSources': {
      const req = validateDiscoverSourcesRequest(payload);
      const parsedSources = parseSourceList(req.rawInput);
      const items = [];
      const seenVideoIds = new Set();
      const warnings = [];

      for (const src of parsedSources) {
        if (!src.valid || !src.canonicalUrl) continue;
        if (src.kind === 'video' && src.videoId) {
          try {
            const probed = await probeYouTubeSource(src.canonicalUrl, false, {
              executablePath: ytDlpPath,
              jsRuntimePath: denoPath,
              cookiesFile: cookies,
              cookiesFromBrowser: undefined,
              proxyUrl: proxy,
            });
            if (probed.items.length > 0) {
              const item = probed.items[0];
              if (!seenVideoIds.has(item.videoId)) {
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
                  thumbnailUrl: item.thumbnailUrl,
                });
              }
            } else if (!seenVideoIds.has(src.videoId)) {
              seenVideoIds.add(src.videoId);
              items.push({
                videoId: src.videoId,
                title: 'Video ' + src.videoId,
                sourceIndex: items.length,
                isShort: 'unknown',
              });
            }
          } catch {
            if (!seenVideoIds.has(src.videoId)) {
              seenVideoIds.add(src.videoId);
              items.push({
                videoId: src.videoId,
                title: 'Video ' + src.videoId,
                sourceIndex: items.length,
                isShort: 'unknown',
              });
            }
          }
        } else if (src.kind === 'playlist' || src.kind === 'channel') {
          try {
            const probed = await probeYouTubeSource(src.canonicalUrl, true, {
              executablePath: ytDlpPath,
              jsRuntimePath: denoPath,
              cookiesFile: cookies,
              cookiesFromBrowser,
              proxyUrl: proxy,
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
            warnings.push('discovery_failed for ' + src.canonicalUrl + ': ' + err.message);
          }
        }
      }
      return { sources: parsedSources, items, warnings };
    }

    case 'discoverNotionSources': {
      const { notionUrl } = payload || {};
      if (!notionUrl) throw new Error('missing_notion_url');

      logger.info('NOTION', `Загрузка базы данных из Notion: ${notionUrl}`);
      const result = await fetchNotionDatabase(notionUrl, {
        onProgress: (loaded, total) => {
          logger.info('NOTION', `Загружено ${loaded}${total ? ` из ${total}` : ''} записей`);
        },
      });

      // Filter to items with valid 11-char YouTube IDs and collect diagnostics for broken links
      const items = [];
      const skipped = [];
      const invalidLinks = [];
      for (const item of result.items) {
        if (!item.youtubeUrl || !item.videoId) {
          skipped.push(item.title || '(без названия)');
          if (item.youtubeUrl && item.invalidReason) {
            invalidLinks.push({
              title: item.title || '(без названия)',
              url: item.youtubeUrl,
              reason: item.invalidReason,
            });
          }
          continue;
        }
        // Build display title: "Название — YYYY-MM-DD"
        const displayTitle = item.date
          ? `${item.title} — ${item.date}`
          : item.title;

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

      logger.info(
        'NOTION',
        `Найдено ${items.length} видео с валидными YouTube-ссылками (пропущено ${skipped.length}, битых ссылок: ${invalidLinks.length})`
      );

      return {
        items,
        allTags: result.allTags,
        allFormats: result.allFormats,
        totalRows: result.totalRows,
        skippedCount: skipped.length,
        invalidLinks,
      };
    }

    case 'startJob': {
      const req = validateStartJobRequest(payload);
      const jobId = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
      const summary = jobsRepo.createJob({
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
          concurrency: req.concurrency || currentSettings.engine.concurrency || 1,
          engineLockSha256: 'pinned',
          baselineVideoIds: req.baselineVideoIds,
          syncCutoffDate: req.syncCutoffDate,
        },
        sourceUrls: req.sourceUrls,
      });

      const metaMap = new Map();
      if (req.videoMetadata) {
        for (const m of req.videoMetadata) {
          metaMap.set(m.videoId, m);
        }
      }

      const itemInputs = req.selectedVideoIds.map((vid) => {
        const meta = metaMap.get(vid);
        const existingTranscript = transcriptsRepo.getTranscriptByVideoId(vid);
        const bestTitle = meta?.title && !meta.title.startsWith('Video ')
          ? meta.title
          : (existingTranscript?.title || meta?.title || ('Video ' + vid));

        return {
          id: 'item_' + jobId + '_' + vid,
          jobId,
          videoId: vid,
          sourceUrl: 'https://www.youtube.com/watch?v=' + vid,
          title: bestTitle,
          channel: meta?.channelTitle || existingTranscript?.channelTitle,
          playlistTitle: meta?.playlistTitle,
          playlistId: meta?.playlistId,
          languageRequested: req.languagePriority,
        };
      });
      itemsRepo.insertJobItems(itemInputs);

      scheduler.startJobExecution(jobId).catch((err) => {
        console.error('Error executing job ' + jobId + ':', err);
      });
      return summary;
    }

    case 'pauseJob': {
      const req = validateJobControlRequest(payload);
      let ok = scheduler.pauseJob(req.jobId, req.taskRevision);
      if (!ok) {
        const current = jobsRepo.findJobById(req.jobId);
        if (current) ok = scheduler.pauseJob(req.jobId, current.taskRevision);
      }
      return { success: ok, state: ok ? 'paused' : 'error' };
    }

    case 'resumeJob': {
      const req = validateJobControlRequest(payload);
      let ok = scheduler.resumeJob(req.jobId, req.taskRevision);
      if (!ok) {
        const current = jobsRepo.findJobById(req.jobId);
        if (current) ok = scheduler.resumeJob(req.jobId, current.taskRevision);
      }
      return { success: ok, state: ok ? 'running' : 'error' };
    }

    case 'cancelJob': {
      const req = validateJobControlRequest(payload);
      let ok = scheduler.cancelJob(req.jobId, req.taskRevision);
      if (!ok) {
        const current = jobsRepo.findJobById(req.jobId);
        if (current) ok = scheduler.cancelJob(req.jobId, current.taskRevision);
      }
      return { success: ok, state: ok ? 'cancelled' : 'error' };
    }

    case 'retryItems': {
      const { jobId, itemIds, videoIds } = payload || {};
      let count = 0;
      if (itemIds && Array.isArray(itemIds)) {
        for (const id of itemIds) {
          if (itemsRepo.markItemForRetry(id)) count++;
        }
      } else if (videoIds && Array.isArray(videoIds)) {
        const items = itemsRepo.getJobItems(jobId);
        for (const vid of videoIds) {
          const item = items.find((i) => i.videoId === vid);
          if (item && itemsRepo.markItemForRetry(item.id)) count++;
        }
      }
      if (count > 0) {
        scheduler.startJobExecution(jobId).catch((err) => {
          console.error('Error starting job execution on retry for ' + jobId + ':', err);
        });
      }
      return { retriedCount: count };
    }

    case 'skipItems': {
      const { jobId, itemIds, videoIds } = payload || {};
      if (!jobId) throw new Error('missing_job_id');
      let targetItemIds;
      if (Array.isArray(itemIds) && itemIds.length > 0) {
        targetItemIds = itemIds;
      } else if (Array.isArray(videoIds) && videoIds.length > 0) {
        const items = itemsRepo.getJobItems(jobId);
        targetItemIds = videoIds
          .map((vid) => items.find((i) => i.videoId === vid)?.id)
          .filter(Boolean);
        if (targetItemIds.length === 0) {
          const cur = jobsRepo.findJobById(jobId);
          return { skippedCount: 0, jobState: cur?.state || 'unknown' };
        }
      }
      const skippedCount = itemsRepo.markItemsSkipped(jobId, targetItemIds);
      const jobDetail = jobsRepo.findJobById(jobId);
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
          const res = jobsRepo.updateJobState(jobId, jobDetail.taskRevision, 'completed');
          if (res.updated) jobState = 'completed';
        }
      }
      logger.info('JOBS', `Пропущено проблемных видео в задаче ${jobId}: ${skippedCount} (статус: ${jobState})`);
      return { skippedCount, jobState };
    }

    case 'listJobs': {
      const { page = 1, limit = 50 } = payload || {};
      const offset = (page - 1) * limit;
      const listRes = jobsRepo.listJobs(limit, offset);
      return {
        ...listRes,
        jobs: listRes.jobs.map((j) => ({
          ...j,
          cooldownUntil: scheduler.getJobRuntimeStatus(j.id)?.cooldownUntil ?? null,
        })),
      };
    }

    case 'getJob': {
      const { jobId } = payload || {};
      const job = jobsRepo.findJobById(jobId);
      if (!job) return null;
      return {
        ...job,
        cooldownUntil: scheduler.getJobRuntimeStatus(job.id)?.cooldownUntil ?? null,
      };
    }

    case 'searchLibrary': {
      const { query, language, channel, playlistTitle, limit = 50, offset = 0 } = payload || {};
      return transcriptsRepo.searchTranscripts(query, { language, channel, playlistTitle, limit, offset });
    }

    case 'getTranscript': {
      const { videoId } = payload || {};
      return transcriptsRepo.getTranscriptByVideoId(videoId);
    }

    case 'chooseOutputDirectory': {
      if (process.platform === 'win32') {
        if (activeFolderPickPromise) {
          return await activeFolderPickPromise;
        }
        const pickerScript = join(__dirname, 'pick-folder.ps1');
        activeFolderPickPromise = new Promise((resolveDir) => {
          execFile(
            'powershell.exe',
            ['-NoProfile', '-STA', '-ExecutionPolicy', 'Bypass', '-File', pickerScript],
            {
              env: { ...process.env, SS_INITIAL_DIR: currentSettings.output?.defaultOutputDirectory || 'C:\\Subtitles' },
              windowsHide: true,
              timeout: 120000,
            },
            (err, stdout) => {
              if (err) {
                logger.warn('SHELL', `Диалог выбора папки отменён или недоступен: ${err.message}`);
                return resolveDir(null);
              }
              const picked = (stdout || '').trim();
              resolveDir(picked ? picked.replace(/\\/g, '/') : null);
            }
          );
        }).finally(() => {
          activeFolderPickPromise = null;
        });
        return await activeFolderPickPromise;
      }
      return currentSettings.output?.defaultOutputDirectory || 'C:/Subtitles';
    }

    case 'revealPath': {
      const { targetPath } = payload || {};
      if (!targetPath) return false;
      try {
        const norm = targetPath === '__logs__'
          ? logsDir
          : resolve(targetPath).replace(/\//g, '\\');
        logger.info('SHELL', 'Открытие папки в проводнике: ' + norm);
        if (process.platform === 'win32') {
          if (!existsSync(norm)) {
            mkdirSync(norm, { recursive: true });
          }
          const isDir = existsSync(norm) && statSync(norm).isDirectory();
          if (isDir) {
            return await new Promise((resolveReveal) => {
              execFile(
                'powershell.exe',
                [
                  '-NoProfile',
                  '-NonInteractive',
                  '-WindowStyle',
                  'Hidden',
                  '-Command',
                  '$sh = New-Object -ComObject Shell.Application; $sh.Explore($env:SS_REVEAL_PATH)',
                ],
                { env: { ...process.env, SS_REVEAL_PATH: norm }, windowsHide: true, timeout: 5000 },
                (err) => {
                  if (err) {
                    logger.warn('SHELL', `Shell.Application fallback to explorer.exe: ${err.message}`);
                    spawn('explorer.exe', [norm], { detached: true, stdio: 'ignore', windowsHide: false }).unref();
                  }
                  resolveReveal(true);
                }
              );
            });
          } else {
            spawn('explorer.exe', [`/select,"${norm}"`], {
              detached: true,
              stdio: 'ignore',
              windowsHide: false,
              windowsVerbatimArguments: true,
            }).unref();
          }
        } else if (process.platform === 'darwin') {
          spawn('open', [norm], { detached: true, stdio: 'ignore' }).unref();
        } else {
          spawn('xdg-open', [norm], { detached: true, stdio: 'ignore' }).unref();
        }
        return true;
      } catch (err) {
        logger.error('SHELL', 'Ошибка при открытии папки: ' + err.message);
        return false;
      }
    }

    case 'openExternalYouTube': {
      const { url } = payload || {};
      if (!url || !validateSafeUrlForBrowser(url)) return false;
      try {
        if (process.platform === 'win32') {
          spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
        } else if (process.platform === 'darwin') {
          spawn('open', [url], { detached: true, stdio: 'ignore' });
        } else {
          spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
        }
        return true;
      } catch {
        return false;
      }
    }

    case 'getSettings': {
      return settingsRepo.getSettings();
    }

    case 'updateSettings': {
      settingsRepo.saveSettings(payload);
      const updated = settingsRepo.getSettings();
      const updatedCookies = updated.network.cookieFile && existsSync(updated.network.cookieFile)
        ? updated.network.cookieFile
        : undefined;
      scheduler.updateNetworkOptions({
        cookiesFile: updatedCookies,
        cookiesFromBrowser: undefined,
        proxyUrl: getEffectiveProxy(updated.network.proxyUrl),
      });
      scheduler.updateConcurrency(updated.engine.concurrency || 1);
      return updated;
    }

    case 'importSettings': {
      const result = importSettingsJson(payload.rawJson);
      settingsRepo.saveSettings(result.settings);
      return result;
    }

    case 'exportSettings': {
      const s = settingsRepo.getSettings();
      return exportSettingsJson(s);
    }

    case 'getDiagnostics': {
      const effective = await resolveEffectiveYtDlp({
        bundledPath: bundledYtDlpPath,
        overrideDir: overrideBinDir,
      });
      ytDlpPath = effective.executablePath;
      const ytDlpVer = effective.version || (await getYtDlpVersion(ytDlpPath));
      const activeChannel = effective.channel || currentSettings.engine.channel || 'stable';
      const logStats = getLogsDirectoryStats(logsDir);

      return {
        generatedAt: new Date().toISOString(),
        versions: {
          appVersion: '1.2.0 (Web Mode)',
          electronVersion: 'Web Runtime (Node ' + process.version + ')',
          chromiumVersion: 'Browser Client',
          nodeVersion: process.version,
          ytDlpVersion: ytDlpVer,
          ytDlpSource: effective.source,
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
            message: `Каталог данных доступен: ${userData}`,
          },
          {
            name: 'yt-dlp',
            status: existsSync(ytDlpPath) ? 'ok' : 'failed',
            timestamp: new Date().toISOString(),
            message: existsSync(ytDlpPath)
              ? `Движок yt-dlp.exe готов (${ytDlpVer || 'unknown'}, ${effective.source === 'override' ? 'обновлённое ядро' : 'встроенное ядро'})`
              : 'yt-dlp.exe не найден',
          },
          {
            name: 'deno',
            status: existsSync(denoPath) ? 'ok' : 'failed',
            timestamp: new Date().toISOString(),
            message: existsSync(denoPath) ? `Рантайм deno.exe готов (${denoPath})` : 'deno.exe не найден',
          },
          {
            name: 'network',
            status: 'ok',
            timestamp: new Date().toISOString(),
            message: proxy ? `Прокси активен: ${redactProxyUrl(proxy)}` : 'Прямое подключение (TUN / без прокси)',
          },
          {
            name: 'binary-lock',
            status: existsSync(ytDlpPath) && existsSync(denoPath) ? 'ok' : 'degraded',
            timestamp: new Date().toISOString(),
            message: 'Исполняемые файлы зафиксированы в ресурсах приложения',
          },
        ],
        recentFailures: [],
        privacyDisclaimer: 'Отчет диагностики не содержит ключей, cookies, паролей и полных текстов субтитров.',
        logsDir,
        storageStats: {
          logsBytes: logStats.bytes,
          logsFilesCount: logStats.filesCount,
          logsCapBytes: logStats.capBytes,
        },
      };
    }

    case 'cleanupStorage': {
      const pruned = pruneLogsDirectory(logsDir, { maxAgeDays: 7, maxTotalBytes: 3 * 1024 * 1024 });
      const activeIds = new Set(
        jobsRepo.listJobs(100, 0).jobs.filter((j) => ['running', 'queued', 'paused'].includes(j.state)).map((j) => j.id)
      );
      const dirs = [
        currentSettings.output?.defaultOutputDirectory,
        ...jobsRepo.listJobs(100, 0).jobs.map((j) => j.outputDirectory),
      ].filter(Boolean);
      const cleanedTemp = cleanupOrphanedTempDirs(dirs, activeIds, 24);
      logger.info('SYSTEM', `Очистка диска: удалено старых логов ${pruned.removedFiles}, папок .temp ${cleanedTemp.removedDirs}`);
      return {
        removedLogFiles: pruned.removedFiles,
        removedTempDirs: cleanedTemp.removedDirs,
        freedBytes: pruned.freedBytes + cleanedTemp.freedBytes,
      };
    }

    case 'getCookieStatus': {
      const effectivePath = getEffectiveCookiesFile(currentSettings.network.cookieFile, cookiesDir);
      return inspectNetscapeCookieFile(effectivePath);
    }

    case 'clearFinishedJobs': {
      const deletedCount = jobsRepo.clearFinishedJobs();
      logger.info('JOBS', `Очищены завершенные/ошибочные задачи из очереди (${deletedCount} шт.)`);
      return { deletedCount };
    }

    case 'createDesktopShortcut': {
      if (process.platform !== 'win32') {
        return { success: false, error: 'Автоматический ярлык поддерживается только в Windows.' };
      }
      const shortcutScript = join(__dirname, 'create-desktop-shortcut.ps1');
      return await new Promise((resolveShortcut) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', shortcutScript],
          { windowsHide: true, timeout: 10000 },
          (err, stdout) => {
            if (err) {
              logger.error('SHELL', `Ошибка создания ярлыка: ${err.message}`);
              return resolveShortcut({ success: false, error: err.message });
            }
            const shortcutPath = (stdout || '').trim();
            logger.info('SHELL', `Создан ярлык на рабочем столе: ${shortcutPath}`);
            resolveShortcut({ success: true, shortcutPath });
          }
        );
      });
    }

    case 'getLogs': {
      const { limit = 200 } = payload || {};
      return logger.getRecentLogs(limit);
    }

    case 'clearLogs': {
      logger.clearLogs();
      return true;
    }

    case 'testProxy': {
      const { proxyUrl } = payload || {};
      return await runProxyTest(proxyUrl);
    }

    case 'deleteJob': {
      const { jobId, deleteFiles } = payload || {};
      if (!jobId) throw new Error('missing_job_id');

      // Сначала находим все конкретные файлы субтитров этой задачи
      const filesToDelete = [];
      const jobDetail = jobsRepo.findJobById(jobId);
      if (deleteFiles && jobDetail) {
        for (const it of jobDetail.items) {
          const t = transcriptsRepo.getTranscriptByVideoId(it.videoId);
          if (t?.rawArtifactPath && existsSync(t.rawArtifactPath)) {
            filesToDelete.push(t.rawArtifactPath);
          }
          if (t?.normalizedArtifactPath && existsSync(t.normalizedArtifactPath)) {
            filesToDelete.push(t.normalizedArtifactPath);
          }
        }
      }

      const res = jobsRepo.deleteJob(jobId);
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
            logger.warn('STORAGE', `Не удалось удалить файл ${file}: ${err.message}`);
          }
        }
        logger.info('STORAGE', `Удалено ${count} конкретных файлов задачи ${jobId} (общие папки сохранены)`);
      }
      return { success: true };
    }

    case 'acquireYouTubeCookies': {
      const chromium = await getPlaywrightChromium();
      // Step 0: Check if Edge/Chrome CDP is already open on standard ports (e.g. 9225 or 9222)
      for (const port of [9225, 9222]) {
        let testBrowser = null;
        try {
          testBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
          logger.info('AUTH', `Обнаружен запущенный браузер с CDP на порту ${port}! Получаем cookies без перезапуска...`);
          const contexts = testBrowser.contexts();
          for (const ctx of contexts) {
            const rawCookies = await ctx.cookies([
              'https://www.youtube.com',
              'https://youtube.com',
              'https://accounts.google.com',
              'https://google.com',
            ]);
            if (hasYouTubeAuthCookies(rawCookies)) {
              const netscapeContent = formatNetscapeCookies(rawCookies);
              const targetCookiePath = join(cookiesDir, 'cookies.txt');
              await writeFile(targetCookiePath, netscapeContent, 'utf-8');

              const cur = settingsRepo.getSettings();
              cur.network.cookieFile = targetCookiePath;
              settingsRepo.saveSettings(cur);

              scheduler.updateNetworkOptions({
                cookiesFile: targetCookiePath,
                cookiesFromBrowser: undefined,
                proxyUrl: getEffectiveProxy(cur.network.proxyUrl),
              });

              logger.info('AUTH', `✓ Cookies YouTube успешно получены из активного браузера на порту ${port} (${rawCookies.length} шт.)!`);
              return {
                success: true,
                count: rawCookies.length,
                cookieFile: targetCookiePath,
              };
            }
          }
        } catch {
          // Port not listening or connection refused, continue
        } finally {
          if (testBrowser) {
            await testBrowser.close().catch(() => {});
          }
        }
      }

      // Close any previously open auth browser
      if (activeCookieContext) {
        logger.warn('AUTH', 'Закрытие предыдущей сессии авторизации...');
        try {
          if (activeCookieContext.browser) await activeCookieContext.browser.close().catch(() => {});
          if (activeCookieContext.proc) activeCookieContext.proc.kill();
        } catch {}
        activeCookieContext = null;
        await new Promise((r) => setTimeout(r, 500));
      }

      logger.info('AUTH', 'Получение cookies из существующего профиля Edge...');

      // Find Edge executable
      const edgePaths = [
        'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
        'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      ];
      const chromePaths = [
        'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
        'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
      ];

      let browserExe = null;
      let isEdge = false;
      for (const p of edgePaths) {
        if (existsSync(p)) { browserExe = p; isEdge = true; break; }
      }
      if (!browserExe) {
        for (const p of chromePaths) {
          if (existsSync(p)) { browserExe = p; break; }
        }
      }

      if (!browserExe) {
        throw new Error('Не найден Edge или Chrome. Установите один из них для авторизации.');
      }

      // Determine the existing user data directory
      const localAppData = process.env.LOCALAPPDATA || join(process.env.USERPROFILE || '', 'AppData', 'Local');
      const existingUserDataDir = isEdge
        ? join(localAppData, 'Microsoft', 'Edge', 'User Data')
        : join(localAppData, 'Google', 'Chrome', 'User Data');

      if (!existsSync(existingUserDataDir)) {
        throw new Error(`Профиль браузера не найден: ${existingUserDataDir}`);
      }

      // Step 1: Close all Edge/Chrome instances so we can use the profile
      logger.info('AUTH', 'Закрытие браузера для использования существующего профиля...');
      const processName = isEdge ? 'msedge' : 'chrome';
      const { execSync } = await import('node:child_process');

      // Disable Edge startup boost to prevent auto-restart
      if (isEdge) {
        try {
          execSync('reg add "HKCU\\Software\\Microsoft\\Edge" /v StartupBoostEnabled /t REG_DWORD /d 0 /f', { stdio: 'ignore' });
        } catch {}
      }

      // Kill processes in a loop — Edge can auto-restart
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          execSync(`taskkill /IM ${processName}.exe /F`, { stdio: 'ignore' });
        } catch {}
        await new Promise((r) => setTimeout(r, 1500));
        // Check if any are still running
        try {
          const result = execSync(`tasklist /FI "IMAGENAME eq ${processName}.exe" /NH`, { encoding: 'utf-8' });
          if (!result.includes(processName)) break; // All killed
        } catch { break; }
      }
      // Final wait for lock files to release
      await new Promise((r) => setTimeout(r, 2000));

      // Step 2: Launch browser with the EXISTING user data dir + remote debugging
      const debugPort = 19222 + Math.floor(Math.random() * 1000);
      const launchArgs = [
        `--user-data-dir=${existingUserDataDir}`,
        `--remote-debugging-port=${debugPort}`,
        '--disable-blink-features=AutomationControlled',
        '--no-first-run',
        '--no-default-browser-check',
        'https://www.youtube.com',
      ];

      logger.info('AUTH', `Запуск ${isEdge ? 'Edge' : 'Chrome'} с существующим профилем, CDP порт: ${debugPort}`);

      const { spawn: spawnProc } = await import('node:child_process');
      const proc = spawnProc(browserExe, launchArgs, {
        detached: true,
        stdio: 'ignore',
      });
      proc.unref();
      activeCookieContext = { proc, profileDir: null, browser: null };

      // Step 3: Wait for CDP
      let browser = null;
      const cdpUrl = `http://127.0.0.1:${debugPort}`;
      const maxWait = 30000;
      const started = Date.now();

      while (Date.now() - started < maxWait) {
        await new Promise((r) => setTimeout(r, 800));
        try {
          browser = await chromium.connectOverCDP(cdpUrl);
          logger.info('AUTH', `CDP подключён к браузеру на порту ${debugPort}`);
          break;
        } catch {
          // Not ready yet
        }
      }

      if (!browser) {
        logger.warn('AUTH', 'Не удалось подключиться к CDP.');
        return {
          success: false,
          error: 'Не удалось подключиться к браузеру. Попробуйте ещё раз.',
        };
      }

      activeCookieContext.browser = browser;

      try {
        const contexts = browser.contexts();
        const context = contexts[0] || await browser.newContext();
        const pages = context.pages();
        let page = pages.find(p => p.url().includes('youtube.com'));
        if (!page) {
          page = pages[0] || await context.newPage();
          await page.goto('https://www.youtube.com', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
        }

        // Wait a moment for cookies to load
        await new Promise((r) => setTimeout(r, 3000));

        // Try to grab cookies immediately (user should already be logged in from existing profile)
        const pollStart = Date.now();
        const TIMEOUT_MS = 3 * 60 * 1000; // 3 minutes (for cases where login is needed)
        let authSuccess = false;
        let foundCookies = [];

        while (Date.now() - pollStart < TIMEOUT_MS) {
          if (!browser.isConnected()) break;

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

          // If not authenticated yet, wait and try again (user might be logging in)
          await new Promise((r) => setTimeout(r, 1500));
        }

        if (authSuccess) {
          const netscapeContent = formatNetscapeCookies(foundCookies);
          const targetCookiePath = join(cookiesDir, 'cookies.txt');
          await writeFile(targetCookiePath, netscapeContent, 'utf-8');

          const cur = settingsRepo.getSettings();
          cur.network.cookieFile = targetCookiePath;
          settingsRepo.saveSettings(cur);

          scheduler.updateNetworkOptions({
            cookiesFile: targetCookiePath,
            cookiesFromBrowser: undefined,
            proxyUrl: getEffectiveProxy(cur.network.proxyUrl),
          });

          logger.info('AUTH', `✓ Cookies YouTube успешно получены (${foundCookies.length} шт.) и сохранены в ${targetCookiePath}`);

          // Don't close the browser — let the user keep using it
          try { await browser.close(); } catch {}
          activeCookieContext = null;

          return {
            success: true,
            count: foundCookies.length,
            cookieFile: targetCookiePath,
          };
        } else {
          try { await browser.close(); } catch {}
          activeCookieContext = null;
          return {
            success: false,
            error: 'Авторизация Google не обнаружена в профиле браузера. Войдите в Google и попробуйте снова.',
          };
        }
      } catch (err) {
        try { if (browser) await browser.close(); } catch {}
        activeCookieContext = null;
        throw err;
      }
    }

    case 'syncJob': {
      const { jobId } = payload || {};
      if (!jobId) throw new Error('missing_job_id');
      return await executeJobSync(jobId);
    }

    case 'checkEngineUpdate': {
      const channel = currentSettings.engine.channel || 'stable';
      const effective = await resolveEffectiveYtDlp({
        bundledPath: bundledYtDlpPath,
        overrideDir: overrideBinDir,
      });
      ytDlpPath = effective.executablePath;
      const currentVersion = effective.version || (await getYtDlpVersion(ytDlpPath));
      const release = await fetchYtDlpReleaseInfo({ channel, proxyUrl: proxy });
      return {
        currentVersion,
        latestVersion: release.version,
        updateAvailable: currentVersion !== release.version,
        channel,
        source: effective.source,
        publishedAt: release.publishedAt,
        releaseUrl: release.releaseUrl,
      };
    }

    case 'upgradeEngine': {
      if (scheduler.hasActiveRunningItems()) {
        throw new Error('active_jobs_in_progress: Дождитесь завершения или приостановите активные задачи перед обновлением ядра.');
      }
      const channel = (payload && payload.channel) || currentSettings.engine.channel || 'stable';
      const effective = await resolveEffectiveYtDlp({
        bundledPath: bundledYtDlpPath,
        overrideDir: overrideBinDir,
      });
      logger.info('ENGINE', `Запуск обновления ядра yt-dlp (канал: ${channel}, текущая: ${effective.version || 'unknown'})...`);
      const result = await upgradeYtDlpEngine({
        overrideDir: overrideBinDir,
        channel,
        proxyUrl: proxy,
        force: Boolean(payload && payload.force),
        currentVersion: effective.version,
      });
      if (result.upgraded) {
        ytDlpPath = result.executablePath;
        scheduler.updateEngineExecutable(result.executablePath);
        logger.info('ENGINE', `✓ Ядро yt-dlp обновлено: ${result.previousVersion || 'unknown'} -> ${result.version}`);
      }
      return {
        upgraded: result.upgraded,
        alreadyUpToDate: result.alreadyUpToDate,
        previousVersion: result.previousVersion,
        version: result.version,
        channel: result.channel,
        source: result.source,
      };
    }

    case 'rollbackEngine': {
      if (scheduler.hasActiveRunningItems()) {
        throw new Error('active_jobs_in_progress: Дождитесь завершения или приостановите активные задачи перед откатом ядра.');
      }
      const res = await rollbackYtDlpEngine({
        overrideDir: overrideBinDir,
        bundledPath: bundledYtDlpPath,
      });
      ytDlpPath = res.executablePath;
      scheduler.updateEngineExecutable(res.executablePath);
      logger.info('ENGINE', `Выполнен откат ядра yt-dlp: ${res.version || 'unknown'} (${res.source})`);
      return {
        rolledBack: res.rolledBack,
        source: res.source,
        version: res.version,
      };
    }

    case 'shutdownApp': {
      const pausedJobs = performGracefulShutdown('user_request');
      return { ok: true, mode: 'web', pausedJobs };
    }

    default:
      throw new Error('unknown_action:' + action);
  }
}

let isShuttingDown = false;
let lastActivityAt = Date.now();
const activeClients = new Map(); // clientId -> lastSeenMs
const CLIENT_TTL_MS = 90_000;

function pruneStaleClients(now = Date.now()) {
  for (const [cid, ts] of activeClients.entries()) {
    if (now - ts > CLIENT_TTL_MS) {
      activeClients.delete(cid);
    }
  }
}

function performGracefulShutdown(reason = 'user_request') {
  if (isShuttingDown) return 0;
  isShuttingDown = true;
  let pausedJobs = 0;
  try {
    pausedJobs = scheduler.shutdownAll();
  } catch (err) {
    logger.warn('SYSTEM', `Ошибка при остановке планировщика: ${err?.message || String(err)}`);
  }
  try {
    logger.info('SYSTEM', `Завершение работы веб-сервера (${reason}), приостановлено задач: ${pausedJobs}`);
  } catch (err) {
    console.warn('[WebDevServer] shutdown log error:', err?.message || String(err));
  }
  const forceExit = (code = 0) => {
    try {
      db.close();
    } catch (err) {
      console.warn('[WebDevServer] db.close error:', err?.message || String(err));
    }
    process.exit(code);
  };
  setTimeout(() => {
    try {
      server.closeIdleConnections?.();
      server.close(() => forceExit(0));
    } catch (err) {
      console.warn('[WebDevServer] server.close error:', err?.message || String(err));
      forceExit(0);
    }
    setTimeout(() => forceExit(0), 500).unref();
  }, 150).unref();
  return pausedJobs;
}

process.on('SIGINT', () => performGracefulShutdown('SIGINT'));
process.on('SIGTERM', () => performGracefulShutdown('SIGTERM'));

const server = http.createServer(async (req, res) => {
  // Enable CORS
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url || '/', 'http://localhost:' + PORT);

  // Health check endpoint for supervisor & UI reconnect probe
  if (req.method === 'GET' && url.pathname === '/api/health') {
    if (isShuttingDown) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, shuttingDown: true }));
      return;
    }
    pruneStaleClients();
    const s = settingsRepo.getSettings();
    const idleShutdownMinutes = typeof s.engine?.idleShutdownMinutes === 'number' ? s.engine.idleShutdownMinutes : 15;
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      ok: true,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      idleShutdownMinutes,
      activeClients: activeClients.size,
      activeJobs: jobsRepo.countActiveJobs(),
    }));
    return;
  }

  // Heartbeat endpoint for idle auto-shutdown tracking
  if (req.method === 'POST' && url.pathname === '/api/heartbeat') {
    let hbBody = '';
    req.on('data', (chunk) => { hbBody += chunk; });
    req.on('end', () => {
      try {
        const parsed = JSON.parse(hbBody || '{}');
        const cid = typeof parsed?.clientId === 'string' && parsed.clientId.length > 0
          ? parsed.clientId.slice(0, 64)
          : null;
        if (cid) {
          if (parsed.leaving) {
            activeClients.delete(cid);
          } else {
            activeClients.set(cid, Date.now());
            lastActivityAt = Date.now();
          }
        }
      } catch {
        // Ignore malformed heartbeat payload
      }
      res.writeHead(204);
      res.end();
    });
    return;
  }

  // Handle WebBridge script
  if (url.pathname === '/web-bridge.js') {
    res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    res.end(WEB_BRIDGE_SCRIPT);
    return;
  }

  // Handle API RPC
  if (req.method === 'POST' && url.pathname === '/api/rpc') {
    if (isShuttingDown) {
      res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'server_shutting_down' }));
      return;
    }
    lastActivityAt = Date.now();
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', async () => {
      try {
        const { action, payload } = JSON.parse(body || '{}');
        const result = await handleRpc(action, payload);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ result }));
      } catch (err) {
        console.error('RPC Error:', err);
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: err.message }));
      }
    });
    return;
  }

  // Static files
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/' || !pathname) {
    pathname = '/index.html';
    lastActivityAt = Date.now();
  }

  let filePath = join(distDir, pathname.replace(/^\/+/u, ''));
  try {
    const s = await stat(filePath);
    if (s.isDirectory()) {
      filePath = join(filePath, 'index.html');
    }
  } catch {
    filePath = join(distDir, 'index.html');
  }

  try {
    let content = await readFile(filePath);
    const ext = extname(filePath);
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';

    // Inject web bridge script into index.html
    if (ext === '.html') {
      let html = content.toString('utf8');
      if (!html.includes('/web-bridge.js')) {
        html = html.replace('</head>', '<script src="/web-bridge.js"></script></head>');
      }
      content = Buffer.from(html, 'utf8');
    }

    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-cache, no-store, must-revalidate',
      'Pragma': 'no-cache',
      'Expires': '0',
    });
    res.end(content);
  } catch (err) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  }
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.warn(`[WebDevServer] Port ${PORT} is busy, retrying in 2s...`);
    setTimeout(() => {
      server.close();
      server.listen(PORT, '127.0.0.1');
    }, 2000);
  } else {
    console.error('[WebDevServer Server Error]:', err);
  }
});

async function executeJobSync(jobId) {
  const jobDetail = jobsRepo.findJobById(jobId);
  if (!jobDetail) throw new Error('Задача не найдена: ' + jobId);

  const sourceUrls = jobDetail.spec.sourceUrls || [];
  if (sourceUrls.length === 0) throw new Error('Задача не содержит URL источника для синхронизации.');

  const existingItems = itemsRepo.getJobItems(jobId);
  const existingVideoIds = new Set(existingItems.map((i) => i.videoId));

  const s = settingsRepo.getSettings();
  const cookies = getEffectiveCookiesFile(s.network.cookieFile, cookiesDir);
  const proxy = getEffectiveProxy(s.network.proxyUrl);

  logger.info('SYNC', `Синхронизация задачи ${jobId}: проверка новых видео относительно даты загрузки...`);

  const allCandidates = [];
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
          executablePath: ytDlpPath,
          jsRuntimePath: denoPath,
          cookiesFile: cookies,
          cookiesFromBrowser: undefined,
          proxyUrl: proxy,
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
      logger.warn('SYNC', `Ошибка при сканировании источника ${srcUrl}: ${err.message}`);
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
  jobsRepo.updateJobOptionsMetadata(jobId, {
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
    id: 'item_' + jobId + '_' + item.videoId,
    jobId,
    videoId: item.videoId,
    sourceUrl: 'https://www.youtube.com/watch?v=' + item.videoId,
    title: item.title || ('Video ' + item.videoId),
    channel: item.channelTitle,
    playlistTitle: item.playlistTitle,
    playlistId: item.playlistId,
    languageRequested: jobDetail.spec.languagePriority,
  }));

  itemsRepo.insertJobItems(newItems);
  const currentJob = jobsRepo.findJobById(jobId);
  const rev = currentJob?.taskRevision || 1;
  jobsRepo.resetJobForSync(jobId, rev);

  logger.info('SYNC', `Синхронизация задачи ${jobId}: добавлено ${newItems.length} новых видео.`);
  scheduler.startJobExecution(jobId).catch((err) => {
    logger.error('SYNC', `Ошибка запуска задачи после синхронизации: ${err.message}`);
  });

  return {
    success: true,
    addedCount: newItems.length,
    message: `Добавлено ${newItems.length} новых видео. Выгрузка запущена.`,
  };
}

let autoPlaylistSyncRunning = false;
async function runAutoPlaylistSyncPass() {
  if (autoPlaylistSyncRunning) return;
  const s = settingsRepo.getSettings();
  if (s.engine?.playlistSyncMode !== 'auto') return;
  autoPlaylistSyncRunning = true;
  try {
    const intervalMs = Math.max(1, s.engine?.playlistSyncIntervalHours || 6) * 60 * 60 * 1000;
    const now = Date.now();
    const candidates = jobsRepo.listJobs(50, 0).jobs.filter(
      (j) =>
        j.isCollectionSource &&
        ['completed', 'partial', 'failed'].includes(j.state) &&
        (!j.lastSyncedAt || now - new Date(j.lastSyncedAt).getTime() >= intervalMs)
    );
    for (const job of candidates) {
      await executeJobSync(job.id).catch((err) => {
        logger.warn('SYNC', `Автопроверка плейлиста ${job.id} не удалась: ${err.message}`);
      });
    }
  } finally {
    autoPlaylistSyncRunning = false;
  }
}

server.listen(PORT, '127.0.0.1', () => {
  console.log('=== Subtitle Studio Web Dev Server Running ===');
  console.log('Local URL: http://127.0.0.1:' + PORT);
  console.log('Effective Proxy: ' + (effectiveProxy || 'None (direct / system routing)'));
  console.log('Effective Cookies: ' + (effectiveCookies || 'None'));

  const s = settingsRepo.getSettings();
  if (s.engine?.playlistSyncMode === 'auto' && s.engine?.playlistSyncOnStartup !== false) {
    setTimeout(() => {
      runAutoPlaylistSyncPass().catch(() => {});
    }, 20_000).unref();
  }
  setInterval(() => {
    const cur = settingsRepo.getSettings();
    if (cur.engine?.playlistSyncMode === 'auto') {
      runAutoPlaylistSyncPass().catch(() => {});
    }
  }, 15 * 60 * 1000).unref();

  // Idle auto-shutdown monitor: stops server + watcher when no tabs, jobs, or auto-sync are active
  setInterval(() => {
    if (isShuttingDown) return;
    const now = Date.now();
    pruneStaleClients(now);
    const cur = settingsRepo.getSettings();
    const idleMin = typeof cur.engine?.idleShutdownMinutes === 'number' ? cur.engine.idleShutdownMinutes : 15;
    if (idleMin <= 0) return;
    if (cur.engine?.playlistSyncMode === 'auto') return;
    if (activeClients.size > 0) return;
    if (scheduler.hasActiveJobs()) return;
    if (jobsRepo.countActiveJobs() > 0) return;
    if (now - lastActivityAt >= idleMin * 60 * 1000) {
      performGracefulShutdown(`idle_${idleMin}m`);
    }
  }, 30_000).unref();
});
