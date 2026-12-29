import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import {
  parseVtt,
  normalizeCues,
  generateItemExports,
  computeSha256,
  safeFilename,
  selectBestSubtitleTrack,
  selectTranslatedFallbackTrack,
  detectScriptLanguageMatch,
  type YtDlpSubtitleMetadata,
  type SelectedSubtitleTrack,
  logger,
} from '@subtitle-studio/core';
import {
  buildProbeArgs,
  buildSubtitleArgs,
  runYtDlp,
  classifyYtDlpError,
  type ClassifiedError,
} from '@subtitle-studio/ytdlp';
import type { JobSpecV1 } from '@subtitle-studio/contracts';
import { redactSensitiveText } from '@subtitle-studio/contracts';
import type { JobItemsRepository, TranscriptsRepository } from '@subtitle-studio/persistence';

function formatErrorDetailRedacted(userMessageKey: string, combinedOutput: string): string {
  const lines = combinedOutput
    .split(/\r?\n/u)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('[download]') && !l.startsWith('[info]'));
  const relevant =
    lines.find((l) => /^ERROR:/i.test(l)) ||
    lines.find((l) => /^WARNING:/i.test(l) && !/ffmpeg not found/i.test(l)) ||
    lines.find((l) => /^WARNING:/i.test(l)) ||
    lines.at(-1) ||
    '';
  if (!relevant) return userMessageKey;
  const clean = redactSensitiveText(relevant).replace(/\s+/gu, ' ').slice(0, 180);
  if (!clean || clean.toLowerCase() === userMessageKey.toLowerCase()) return userMessageKey;
  return `${userMessageKey} | ${clean}`;
}
export interface ProcessItemParams {
  jobId: string;
  itemId: string;
  videoId: string;
  sourceUrl: string;
  title: string;
  channelTitle?: string;
  playlistTitle?: string;
  playlistId?: string;
  spec: JobSpecV1;
  executablePath: string;
  jsRuntimePath?: string;
  cookiesFile?: string;
  cookiesFromBrowser?: string;
  proxyUrl?: string;
  signal?: AbortSignal;
}

export interface ProcessItemResult {
  success: boolean;
  rawPath?: string;
  rawSha256?: string;
  normalizedSha256?: string;
  selectedLanguage?: string;
  captionKind?: 'manual' | 'automatic' | 'translated';
  error?: ClassifiedError;
  errorMessage?: string;
  rateLimitScope?: 'global' | 'translation';
}

interface DirectSubtitleDownloadResult {
  ok: boolean;
  statusCode: number;
  content: string;
  errorMessage?: string;
}

const DEFAULT_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function downloadSubtitleUrl(
  url: string,
  options: { proxyUrl?: string; signal?: AbortSignal; timeoutMs?: number }
): Promise<DirectSubtitleDownloadResult> {
  const timeoutMs = options.timeoutMs ?? 30_000;
  if (options.signal?.aborted) {
    return { ok: false, statusCode: 0, content: '', errorMessage: 'aborted' };
  }

  if (options.proxyUrl) {
    const maxSec = String(Math.max(5, Math.ceil(timeoutMs / 1000)));
    return new Promise<DirectSubtitleDownloadResult>((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const proc = spawn(
        'curl.exe',
        ['-sSL', '--max-time', maxSec, '-A', DEFAULT_USER_AGENT, '-w', '\n__HTTP_STATUS__:%{http_code}', '-x', options.proxyUrl!, url],
        { shell: false, windowsHide: true }
      );

      const finish = (res: DirectSubtitleDownloadResult) => {
        if (settled) return;
        settled = true;
        if (options.signal && onAbort) {
          options.signal.removeEventListener('abort', onAbort);
        }
        resolve(res);
      };

      const onAbort = () => {
        try {
          proc.kill();
        } catch {}
        finish({ ok: false, statusCode: 0, content: '', errorMessage: 'aborted' });
      };

      if (options.signal) {
        options.signal.addEventListener('abort', onAbort, { once: true });
      }

      proc.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });
      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      proc.on('error', (err) => {
        finish({ ok: false, statusCode: 0, content: '', errorMessage: err.message });
      });
      proc.on('close', (code) => {
        const marker = '\n__HTTP_STATUS__:';
        const idx = stdout.lastIndexOf(marker);
        let statusCode = 0;
        let body = stdout;
        if (idx >= 0) {
          statusCode = parseInt(stdout.slice(idx + marker.length).trim(), 10) || 0;
          body = stdout.slice(0, idx);
        }
        if (code === 0 && statusCode >= 200 && statusCode < 300) {
          finish({ ok: true, statusCode, content: body });
        } else {
          finish({
            ok: false,
            statusCode,
            content: body,
            errorMessage: stderr.trim() || `HTTP Error ${statusCode || code}`,
          });
        }
      });
    });
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  const onParentAbort = () => controller.abort(new Error('aborted'));
  if (options.signal) {
    options.signal.addEventListener('abort', onParentAbort, { once: true });
  }
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': DEFAULT_USER_AGENT },
      signal: controller.signal,
    });
    const text = await response.text();
    if (!response.ok) {
      return {
        ok: false,
        statusCode: response.status,
        content: text,
        errorMessage: `HTTP Error ${response.status}: ${response.statusText}`,
      };
    }
    return { ok: true, statusCode: response.status, content: text };
  } catch (err) {
    return {
      ok: false,
      statusCode: 0,
      content: '',
      errorMessage: (err as Error).message || 'fetch_failed',
    };
  } finally {
    clearTimeout(timeoutId);
    if (options.signal) {
      options.signal.removeEventListener('abort', onParentAbort);
    }
  }
}

async function fetchSelectedTrackToTemp(
  selected: SelectedSubtitleTrack,
  params: ProcessItemParams,
  tempJobDir: string
): Promise<
  | { ok: true; filePath: string }
  | {
      ok: false;
      error: ClassifiedError;
      combinedOutput: string;
      rateLimitScope?: 'global' | 'translation';
    }
> {
  const { videoId, sourceUrl, executablePath } = params;
  const directTarget = join(tempJobDir, `${videoId}.${selected.effectiveLanguage}.${selected.ext}`);

  const direct = await downloadSubtitleUrl(selected.url, {
    proxyUrl: params.proxyUrl,
    signal: params.signal,
    timeoutMs: 30_000,
  });

  if (params.signal?.aborted) {
    return {
      ok: false,
      error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
      combinedOutput: 'Extraction cancelled by user',
    };
  }

  if (direct.ok && (direct.content.includes('WEBVTT') || direct.content.includes('-->'))) {
    await writeFile(directTarget, direct.content, 'utf8');
    return { ok: true, filePath: directTarget };
  }

  if (direct.statusCode === 429) {
    const scope: 'global' | 'translation' = selected.isTranslatedFallback ? 'translation' : 'global';
    return {
      ok: false,
      error: { code: 'RATE_LIMITED', retryable: true, userMessageKey: 'error.rate_limited' },
      combinedOutput: `HTTP Error 429: Too Many Requests (${selected.trackKey})`,
      rateLimitScope: scope,
    };
  }

  logger.warn(
    'WORKER',
    `[${videoId}] Прямая загрузка дорожки ${selected.trackKey} не удалась (${direct.errorMessage || `status ${direct.statusCode}`}), fallback через yt-dlp...`
  );

  const fallbackArgs = buildSubtitleArgs({
    sourceUrl,
    outputDirectory: tempJobDir,
    languages: [selected.trackKey],
    includeManual: selected.captionKind === 'manual',
    includeAutomatic: selected.captionKind !== 'manual',
    subtitleFormat: selected.ext,
    cookiesFile: params.cookiesFile,
    cookiesFromBrowser: params.cookiesFromBrowser,
    proxyUrl: params.proxyUrl,
    jsRuntimePath: params.jsRuntimePath,
  });

  const runResult = await runYtDlp(executablePath, fallbackArgs, {
    cwd: tempJobDir,
    signal: params.signal,
    timeoutMs: 90_000,
  });

  if (params.signal?.aborted) {
    return {
      ok: false,
      error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
      combinedOutput: 'Extraction cancelled by user',
    };
  }

  if (runResult.exitCode !== 0) {
    const combinedOutput = `${runResult.stderr || ''}\n${runResult.stdout || ''}`.trim();
    const classified = runResult.error || classifyYtDlpError(combinedOutput || 'process_failed');
    return {
      ok: false,
      error: classified,
      combinedOutput,
      rateLimitScope:
        classified.code === 'RATE_LIMITED'
          ? (selected.isTranslatedFallback ? 'translation' : 'global')
          : undefined,
    };
  }

  if (existsSync(tempJobDir)) {
    const files = readdirSync(tempJobDir);
    const exactMatch = files.find(
      (f) => f.includes(`.${selected.trackKey}.`) && (f.endsWith('.vtt') || f.endsWith('.srt'))
    );
    const anySub = exactMatch || files.find((f) => f.endsWith('.vtt') || f.endsWith('.srt'));
    if (anySub) {
      return { ok: true, filePath: join(tempJobDir, anySub) };
    }
  }

  const combinedOutput = `${runResult.stderr || ''}\n${runResult.stdout || ''}`.trim();
  const classified = classifyYtDlpError(combinedOutput || 'no_subtitles');
  return {
    ok: false,
    error: classified,
    combinedOutput,
    rateLimitScope:
      classified.code === 'RATE_LIMITED'
        ? (selected.isTranslatedFallback ? 'translation' : 'global')
        : undefined,
  };
}

export async function processJobItem(
  params: ProcessItemParams,
  itemsRepo: JobItemsRepository,
  transcriptsRepo: TranscriptsRepository
): Promise<ProcessItemResult> {
  const { jobId, itemId, videoId, sourceUrl, title, channelTitle, playlistTitle, playlistId, spec, executablePath } = params;

  // 1. Advance state to 'running'
  itemsRepo.updateItem(itemId, { state: 'running', attempts: 1 });
  logger.debug('WORKER', `Начата обработка [${videoId}]: ${title}`);

  const tempJobDir = join(spec.outputDirectory, '.temp', `${jobId}_${videoId}`);
  const rawTargetDir = join(spec.outputDirectory, 'raw');
  await mkdir(tempJobDir, { recursive: true });
  await mkdir(rawTargetDir, { recursive: true });

  const baseName = safeFilename(title || videoId);

  const isShutdownAbort = () => Boolean(params.signal?.aborted && params.signal.reason === 'shutdown');

  const failItem = async (
    classified: ClassifiedError,
    detailRaw: string,
    rateLimitScope?: 'global' | 'translation'
  ): Promise<ProcessItemResult> => {
    if (isShutdownAbort()) {
      logger.info('WORKER', `Выгрузка [${videoId}] прервана при завершении работы — элемент остаётся в очереди.`);
      await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
      return {
        success: false,
        error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
        errorMessage: 'shutdown',
      };
    }
    const detail = formatErrorDetailRedacted(classified.userMessageKey, detailRaw);
    logger.warn('WORKER', `Сбой выгрузки [${videoId}] (${classified.code}): ${detail}`);
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: classified.code,
      errorMessageRedacted: detail,
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: classified,
      errorMessage: detailRaw || classified.userMessageKey,
      rateLimitScope,
    };
  };

  // 2. Single-pass metadata extraction to inspect native vs tlang= URLs deterministically
  const probeArgs = buildProbeArgs({
    sourceUrl,
    collection: false,
    cookiesFile: params.cookiesFile,
    cookiesFromBrowser: params.cookiesFromBrowser,
    proxyUrl: params.proxyUrl,
    jsRuntimePath: params.jsRuntimePath,
  });

  const probeResult = await runYtDlp(executablePath, probeArgs, {
    signal: params.signal,
    timeoutMs: 90_000,
  });

  if (params.signal?.aborted) {
    return failItem({ code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' }, 'Extraction cancelled by user');
  }

  if (probeResult.exitCode !== 0) {
    const combinedOutput = `${probeResult.stderr || ''}\n${probeResult.stdout || ''}`.trim();
    const classified = probeResult.error || classifyYtDlpError(combinedOutput || 'probe_failed');
    return failItem(classified, combinedOutput || classified.userMessageKey);
  }

  let meta: YtDlpSubtitleMetadata;
  try {
    const jsonLine = probeResult.stdout.trim();
    if (!jsonLine) throw new Error('empty_metadata_json');
    const parsed = JSON.parse(jsonLine) as YtDlpSubtitleMetadata;
    meta = { ...parsed, title: parsed.title || title };
  } catch (err) {
    const combinedOutput = `${probeResult.stderr || ''}\n${(err as Error).message}`.trim();
    return failItem(
      { code: 'PARSE_FAILED', retryable: false, userMessageKey: 'error.parse_failed' },
      combinedOutput
    );
  }

  // 3. Select best native (non-tlang=) track
  const selection = selectBestSubtitleTrack(meta, {
    languagePriority: spec.languagePriority,
    manualPolicy: spec.manualPolicy,
    automaticPolicy: spec.automaticPolicy,
    translationFallback: spec.translationFallback,
  });

  if (!selection.selected) {
    const availText = selection.availableNativeLanguages.length > 0
      ? selection.availableNativeLanguages.join(', ')
      : 'none';
    const detail = `Доступны только языки: ${availText} (нет нативных субтитров для: ${spec.languagePriority.join(', ')})`;
    return failItem({ code: 'NO_SUBTITLES', retryable: false, userMessageKey: 'error.no_subtitles' }, detail);
  }

  let activeTrack: SelectedSubtitleTrack = selection.selected;
  let fetchResult = await fetchSelectedTrackToTemp(activeTrack, params, tempJobDir);
  if (!fetchResult.ok) {
    return failItem(fetchResult.error, fetchResult.combinedOutput, fetchResult.rateLimitScope);
  }

  let foundFile = fetchResult.filePath;
  let detectedLang = activeTrack.effectiveLanguage;
  let captionKind: 'manual' | 'automatic' | 'translated' = activeTrack.captionKind;

  if (params.signal?.aborted) {
    return failItem({ code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' }, 'Extraction cancelled by user');
  }

  // 4. Normalizing state & optional script verification for mislabeled *-orig tracks
  itemsRepo.updateItem(itemId, { state: 'normalizing' });

  if (params.signal?.aborted) {
    return failItem({ code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' }, 'Extraction cancelled by user');
  }

  let rawContent = await readFile(foundFile, 'utf8');

  if (activeTrack.needsLanguageContentCheck) {
    const targetLanguages = activeTrack.targetLanguages || spec.languagePriority;
    const scriptMatch = detectScriptLanguageMatch(rawContent, targetLanguages);
    if (scriptMatch.matched) {
      detectedLang = scriptMatch.matchedLanguage || activeTrack.effectiveLanguage;
      logger.info(
        'WORKER',
        `[${videoId}] Подтверждён язык текста "${detectedLang}" в дорожке ${activeTrack.trackKey} (cyr=${(scriptMatch.cyrillicRatio * 100).toFixed(0)}%, lat=${(scriptMatch.latinRatio * 100).toFixed(0)}%)`
      );
    } else if (spec.translationFallback.enabled) {
      const translatedTrack = selectTranslatedFallbackTrack(meta, {
        languagePriority: spec.languagePriority,
        manualPolicy: spec.manualPolicy,
        automaticPolicy: spec.automaticPolicy,
        translationFallback: spec.translationFallback,
      });
      if (!translatedTrack) {
        const detail = `Субтитры видео на языке "${activeTrack.effectiveLanguage}", а не "${spec.languagePriority.join(', ')}"`;
        return failItem({ code: 'NO_SUBTITLES', retryable: false, userMessageKey: 'error.no_subtitles' }, detail);
      }
      await rm(foundFile, { force: true }).catch(() => {});
      activeTrack = translatedTrack;
      fetchResult = await fetchSelectedTrackToTemp(activeTrack, params, tempJobDir);
      if (!fetchResult.ok) {
        return failItem(
          fetchResult.error,
          fetchResult.combinedOutput,
          fetchResult.error.code === 'RATE_LIMITED' ? 'translation' : fetchResult.rateLimitScope
        );
      }
      foundFile = fetchResult.filePath;
      detectedLang = activeTrack.effectiveLanguage;
      captionKind = activeTrack.captionKind;
      rawContent = await readFile(foundFile, 'utf8');
    } else {
      const detail = `Субтитры видео на языке "${activeTrack.effectiveLanguage}", а не "${spec.languagePriority.join(', ')}"`;
      return failItem({ code: 'NO_SUBTITLES', retryable: false, userMessageKey: 'error.no_subtitles' }, detail);
    }
  }

  // Parse and validate cues — MUST fail closed if 0 valid cues (W02)
  const parsedCues = parseVtt(rawContent);
  if (!parsedCues.length) {
    logger.warn('WORKER', `В файле субтитров [${videoId}] не найдено валидных cues (парсинг вернул 0)`);
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: 'PARSE_FAILED',
      errorMessageRedacted: 'No valid subtitle cues found',
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: { code: 'PARSE_FAILED', retryable: false, userMessageKey: 'error.parse_failed' },
      errorMessage: 'No valid subtitle cues found',
    };
  }

  const rawSha256 = computeSha256(rawContent);
  const ext = foundFile.endsWith('.srt') ? 'srt' : 'vtt';

  // Distinct raw path per video identity to prevent overwriting same-title videos (W05)
  const finalRawPath = join(rawTargetDir, `${baseName}_${videoId}.${ext}`);

  // Atomically move raw subtitle file
  await rename(foundFile, finalRawPath);

  const normalizedCues = normalizeCues(parsedCues, {
    preserveSoundCues: spec.preserveSoundCues,
  });

  if (params.signal?.aborted) {
    if (!isShutdownAbort()) {
      itemsRepo.updateItem(itemId, {
        state: 'failed',
        errorCode: 'CANCELLED',
        errorMessageRedacted: 'Extraction cancelled by user',
      });
    }
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
    };
  }

  // 6. Exporting state
  itemsRepo.updateItem(itemId, { state: 'exporting' });

  // Handle name collisions for same-title videos (W05)
  let exportBaseName = baseName;
  const collision = spec.formats.some((fmt) => existsSync(join(spec.outputDirectory, `${exportBaseName}.${fmt}`)));
  if (collision) {
    exportBaseName = `${baseName} [${videoId}]`;
  }

  const exportFiles = generateItemExports(
    normalizedCues,
    rawContent,
    ext,
    {
      videoId,
      title,
      channelTitle,
      sourceUrl,
      languageCode: detectedLang,
      captionKind,
    },
    spec.formats,
    join(spec.outputDirectory, exportBaseName),
    spec.includeTimestamps
  );

  for (const exp of exportFiles) {
    const targetFile = exp.filename;
    const tempTarget = `${targetFile}.tmp`;
    await writeFile(tempTarget, exp.content, 'utf8');
    await rename(tempTarget, targetFile);
  }

  const plainText = normalizedCues.map((c) => c.text).join('\n');
  const normalizedSha256 = computeSha256(plainText);

  // Determine existing primary normalized file path (W06)
  const primaryExportPath = exportFiles.find((e) => e.format === 'txt')?.filename
    || exportFiles.find((e) => e.format === 'md')?.filename
    || exportFiles.find((e) => e.format === 'json')?.filename
    || exportFiles[0]?.filename
    || join(spec.outputDirectory, `${exportBaseName}.txt`);

  // Save to persistence / FTS library
  transcriptsRepo.upsertTranscript({
    id: `transcript_${videoId}_${detectedLang}`,
    videoId,
    languageCode: detectedLang,
    subtitleKind: captionKind,
    title,
    channel: channelTitle,
    playlistTitle,
    playlistId,
    sourceUrl,
    cueCount: normalizedCues.length,
    plainText,
    cueJson: JSON.stringify(normalizedCues),
    rawFilePath: finalRawPath,
    rawSha256,
    normalizedFilePath: primaryExportPath,
    normalizedSha256,
  });

  // 7. Completed item state
  itemsRepo.updateItem(itemId, {
    state: 'completed',
    rawPath: finalRawPath,
    rawSha256,
    normalizedPath: primaryExportPath,
    normalizedSha256,
    languageSelected: detectedLang,
    subtitleKind: captionKind,
  });
  logger.info('WORKER', `Готово [${videoId}]: сохранено в ${spec.formats.join(', ').toUpperCase()} (${detectedLang})`);

  // Clean temp
  await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});

  return {
    success: true,
    rawPath: finalRawPath,
    rawSha256,
    normalizedSha256,
    selectedLanguage: detectedLang,
    captionKind,
  };
}
