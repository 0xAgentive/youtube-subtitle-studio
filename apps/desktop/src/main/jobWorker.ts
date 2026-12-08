import { mkdir, readFile, rename, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { existsSync, readdirSync } from 'node:fs';
import {
  parseVtt,
  normalizeCues,
  generateItemExports,
  computeSha256,
  safeFilename,
  logger,
} from '@subtitle-studio/core';
import {
  buildSubtitleArgs,
  runYtDlp,
  classifyYtDlpError,
  type ClassifiedError,
} from '@subtitle-studio/ytdlp';
import type { JobSpecV1 } from '@subtitle-studio/contracts';
import { redactSensitiveText } from '@subtitle-studio/contracts';
import type { JobItemsRepository } from '@subtitle-studio/persistence';
import type { TranscriptsRepository } from '@subtitle-studio/persistence';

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

  // 2. Resolve actual languages for download
  let effectiveLanguages = spec.languagePriority;

  // If 'all' (original language mode), probe the video to find its original language
  if (effectiveLanguages.length === 1 && effectiveLanguages[0] === 'all') {
    logger.info('WORKER', `[${videoId}] Определение оригинального языка видео...`);
    try {
      const probeArgs = [
        '--no-config', '--no-color',
        '--skip-download', '--no-playlist',
        '--dump-single-json',
        ...(params.cookiesFromBrowser ? ['--cookies-from-browser', params.cookiesFromBrowser] : params.cookiesFile ? ['--cookies', params.cookiesFile] : []),
        ...(params.proxyUrl ? ['--proxy', params.proxyUrl] : []),
        sourceUrl,
      ];
      const probeResult = await runYtDlp(executablePath, probeArgs, {
        signal: params.signal,
      });
      if (probeResult.stdout) {
        try {
          const meta = JSON.parse(probeResult.stdout) as Record<string, unknown>;
          const videoLang = typeof meta.language === 'string' && meta.language.length > 0
            ? meta.language
            : null;
          // Also check which manual subtitles are available
          const subtitles = meta.subtitles as Record<string, unknown> | undefined;
          const availableManualLangs = subtitles ? Object.keys(subtitles) : [];

          if (videoLang && availableManualLangs.includes(videoLang)) {
            effectiveLanguages = [videoLang];
            logger.info('WORKER', `[${videoId}] Оригинальный язык: ${videoLang}`);
          } else if (availableManualLangs.length > 0) {
            // Fallback: use the first available manual subtitle language
            effectiveLanguages = [availableManualLangs[0]];
            logger.info('WORKER', `[${videoId}] Язык видео "${videoLang}" не найден в субтитрах, используем первый доступный: ${availableManualLangs[0]}`);
          } else {
            // No manual subs — try auto-generated
            const autoCaptions = meta.automatic_captions as Record<string, unknown> | undefined;
            const autoLangs = autoCaptions ? Object.keys(autoCaptions) : [];
            if (videoLang && autoLangs.includes(videoLang)) {
              effectiveLanguages = [videoLang];
              logger.info('WORKER', `[${videoId}] Оригинальный язык (авто): ${videoLang}`);
            } else if (videoLang) {
              effectiveLanguages = [videoLang];
              logger.info('WORKER', `[${videoId}] Используем язык видео: ${videoLang}`);
            } else {
              effectiveLanguages = ['en'];
              logger.warn('WORKER', `[${videoId}] Не удалось определить оригинальный язык, fallback: en`);
            }
          }
        } catch {
          logger.warn('WORKER', `[${videoId}] Не удалось распарсить метаданные, fallback: en`);
          effectiveLanguages = ['en'];
        }
      }
    } catch (err) {
      logger.warn('WORKER', `[${videoId}] Probe для языка не удался: ${(err as Error).message}, fallback: en`);
      effectiveLanguages = ['en'];
    }
  }

  // 3. Build subtitle args
  const includeManual = spec.automaticPolicy !== 'only';
  const includeAutomatic = spec.manualPolicy !== 'only';

  const captionKind: 'manual' | 'automatic' | 'translated' =
    !includeManual && includeAutomatic ? 'automatic' : 'manual';

  const args = buildSubtitleArgs({
    sourceUrl,
    outputDirectory: tempJobDir,
    languages: effectiveLanguages,
    includeManual,
    includeAutomatic,
    subtitleFormat: 'vtt',
    cookiesFile: params.cookiesFile,
    cookiesFromBrowser: params.cookiesFromBrowser,
    proxyUrl: params.proxyUrl,
    jsRuntimePath: params.jsRuntimePath,
  });

  // 3. Spawn child process
  const runResult = await runYtDlp(executablePath, args, {
    cwd: tempJobDir,
    signal: params.signal,
  });

  if (params.signal?.aborted) {
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: 'CANCELLED',
      errorMessageRedacted: 'Extraction cancelled by user',
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
    };
  }

  // Fail closed if yt-dlp returned a nonzero exit code (W01, W07)
  if (runResult.exitCode !== 0) {
    const combinedOutput = `${runResult.stderr || ''}\n${runResult.stdout || ''}`.trim();
    const classified = runResult.error || classifyYtDlpError(combinedOutput || 'process_failed');
    const detail = formatErrorDetailRedacted(classified.userMessageKey, combinedOutput);
    logger.warn('WORKER', `Сбой выгрузки [${videoId}] (exit ${runResult.exitCode}): ${detail}`);
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: classified.code,
      errorMessageRedacted: detail,
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: classified,
      errorMessage: combinedOutput || classified.userMessageKey,
    };
  }

  // 4. Find downloaded subtitle file in temp directory
  let foundFile: string | null = null;
  let detectedLang: string = spec.languagePriority[0] || 'ru';

  if (existsSync(tempJobDir)) {
    const files = readdirSync(tempJobDir);
    // Find best match according to languagePriority order
    for (const lang of spec.languagePriority) {
      const match = files.find((f) => f.includes(`.${lang}.`) && (f.endsWith('.vtt') || f.endsWith('.srt')));
      if (match) {
        foundFile = join(tempJobDir, match);
        detectedLang = lang;
        break;
      }
    }
    // Fallback to any downloaded subtitle file in temp
    if (!foundFile) {
      const anySub = files.find((f) => f.endsWith('.vtt') || f.endsWith('.srt'));
      if (anySub) {
        foundFile = join(tempJobDir, anySub);
        const langMatch = anySub.match(/\.([a-z]{2,3}(?:-[a-zA-Z0-9_-]+)?)\.(?:vtt|srt)$/i);
        if (langMatch) detectedLang = langMatch[1];
      }
    }
  }

  // If no subtitle file was downloaded, record error
  if (!foundFile) {
    const combinedOutput = `${runResult.stderr || ''}\n${runResult.stdout || ''}`.trim();
    const classified = classifyYtDlpError(combinedOutput || 'no_subtitles');
    const detail = formatErrorDetailRedacted(classified.userMessageKey, combinedOutput);
    logger.warn('WORKER', `Сбой выгрузки [${videoId}]: ${detail} (${classified.code})`);
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: classified.code,
      errorMessageRedacted: detail,
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: classified,
      errorMessage: combinedOutput || classified.userMessageKey,
    };
  }

  if (params.signal?.aborted) {
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: 'CANCELLED',
      errorMessageRedacted: 'Extraction cancelled by user',
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
    };
  }

  // 5. Normalizing state
  itemsRepo.updateItem(itemId, { state: 'normalizing' });

  // Check abort right after advancing to normalizing (W08)
  if (params.signal?.aborted) {
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: 'CANCELLED',
      errorMessageRedacted: 'Extraction cancelled by user',
    });
    await rm(tempJobDir, { recursive: true, force: true }).catch(() => {});
    return {
      success: false,
      error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
    };
  }

  const rawContent = await readFile(foundFile, 'utf8');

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
    itemsRepo.updateItem(itemId, {
      state: 'failed',
      errorCode: 'CANCELLED',
      errorMessageRedacted: 'Extraction cancelled by user',
    });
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
    const { writeFile } = await import('node:fs/promises');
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
