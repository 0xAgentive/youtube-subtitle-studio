import { parseYouTubeSource } from '@subtitle-studio/core';
import type { DiscoverSourcesRequest, StartJobRequest, JobControlRequest, VideoItemMetadata } from './ipc.ts';

const MAX_PAYLOAD_BYTES = 10 * 1024 * 1024; // 10MB limit

export class ValidationError extends Error {
  public readonly field?: string;
  constructor(message: string, field?: string) {
    super(field ? `validation_error[${field}]: ${message}` : `validation_error: ${message}`);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export function assertNoExtraKeys(
  obj: Record<string, unknown>,
  allowedKeys: ReadonlySet<string>,
  context: string
): void {
  for (const key of Object.keys(obj)) {
    if (!allowedKeys.has(key)) {
      throw new ValidationError(`unexpected_extra_key:${key} in ${context}`, key);
    }
  }
}

export function validateDiscoverSourcesRequest(payload: unknown): DiscoverSourcesRequest {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('payload_must_be_an_object', 'payload');
  }
  const obj = payload as Record<string, unknown>;
  assertNoExtraKeys(obj, new Set(['rawInput']), 'DiscoverSourcesRequest');

  if (typeof obj.rawInput !== 'string') {
    throw new ValidationError('rawInput_must_be_a_string', 'rawInput');
  }
  if (Buffer.byteLength(obj.rawInput, 'utf8') > MAX_PAYLOAD_BYTES) {
    throw new ValidationError('payload_exceeds_maximum_size', 'rawInput');
  }

  return {
    rawInput: obj.rawInput,
  };
}

const ALLOWED_FORMATS = new Set(['vtt', 'srt', 'txt', 'md', 'json']);
const ALLOWED_POLICIES = new Set(['prefer', 'only', 'include']);
const ALLOWED_AUTO_POLICIES = new Set(['fallback', 'only', 'include']);

export function validateStartJobRequest(payload: unknown): StartJobRequest {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('payload_must_be_an_object', 'payload');
  }
  const obj = payload as Record<string, unknown>;

  const allowedKeys = new Set([
    'sourceUrls',
    'selectedVideoIds',
    'selectionOrder',
    'languagePriority',
    'manualPolicy',
    'automaticPolicy',
    'translationFallback',
    'formats',
    'combinedOutput',
    'includeTimestamps',
    'preserveSoundCues',
    'outputDirectory',
    'concurrency',
    'videoMetadata',
    'baselineVideoIds',
    'syncCutoffDate',
  ]);
  assertNoExtraKeys(obj, allowedKeys, 'StartJobRequest');

  if (!Array.isArray(obj.sourceUrls) || obj.sourceUrls.length === 0) {
    throw new ValidationError('sourceUrls_must_be_non_empty_array', 'sourceUrls');
  }
  for (const url of obj.sourceUrls) {
    const isNotionUrl = typeof url === 'string' && /notion\.(site|so)/i.test(url);
    if (typeof url !== 'string' || (!isNotionUrl && !parseYouTubeSource(url).valid)) {
      throw new ValidationError(`invalid_source_url:${url}`, 'sourceUrls');
    }
  }

  if (!Array.isArray(obj.selectedVideoIds) || obj.selectedVideoIds.length === 0) {
    throw new ValidationError('selectedVideoIds_must_be_non_empty_array', 'selectedVideoIds');
  }

  if (!Array.isArray(obj.selectionOrder)) {
    throw new ValidationError('selectionOrder_must_be_an_array', 'selectionOrder');
  }

  if (!Array.isArray(obj.languagePriority) || obj.languagePriority.length === 0) {
    throw new ValidationError('languagePriority_must_be_non_empty_array', 'languagePriority');
  }

  if (typeof obj.manualPolicy !== 'string' || !ALLOWED_POLICIES.has(obj.manualPolicy)) {
    throw new ValidationError('invalid_manual_policy', 'manualPolicy');
  }

  if (typeof obj.automaticPolicy !== 'string' || !ALLOWED_AUTO_POLICIES.has(obj.automaticPolicy)) {
    throw new ValidationError('invalid_automatic_policy', 'automaticPolicy');
  }

  if (!obj.translationFallback || typeof obj.translationFallback !== 'object') {
    throw new ValidationError('translationFallback_must_be_an_object', 'translationFallback');
  }
  const tf = obj.translationFallback as Record<string, unknown>;
  assertNoExtraKeys(tf, new Set(['enabled', 'targetLanguage']), 'translationFallback');
  if (typeof tf.enabled !== 'boolean') {
    throw new ValidationError('translationFallback.enabled_must_be_boolean', 'translationFallback.enabled');
  }

  if (!Array.isArray(obj.formats) || obj.formats.length === 0) {
    throw new ValidationError('formats_must_be_non_empty_array', 'formats');
  }
  for (const f of obj.formats) {
    if (typeof f !== 'string' || !ALLOWED_FORMATS.has(f)) {
      throw new ValidationError(`invalid_format:${f}`, 'formats');
    }
  }

  if (typeof obj.combinedOutput !== 'boolean') {
    throw new ValidationError('combinedOutput_must_be_boolean', 'combinedOutput');
  }
  if (typeof obj.includeTimestamps !== 'boolean') {
    throw new ValidationError('includeTimestamps_must_be_boolean', 'includeTimestamps');
  }
  if (typeof obj.preserveSoundCues !== 'boolean') {
    throw new ValidationError('preserveSoundCues_must_be_boolean', 'preserveSoundCues');
  }

  if (typeof obj.outputDirectory !== 'string' || !obj.outputDirectory.trim()) {
    throw new ValidationError('outputDirectory_must_be_non_empty_string', 'outputDirectory');
  }
  // Check path traversal in outputDirectory
  if (obj.outputDirectory.includes('..') || /\0/u.test(obj.outputDirectory)) {
    throw new ValidationError('outputDirectory_contains_invalid_traversal', 'outputDirectory');
  }

  let concurrency: 1 | 2 | 3 | 4 = 1;
  if (obj.concurrency !== undefined) {
    if (![1, 2, 3, 4].includes(obj.concurrency as number)) {
      throw new ValidationError('concurrency_must_be_between_1_and_4', 'concurrency');
    }
    concurrency = obj.concurrency as 1 | 2 | 3 | 4;
  }

  let videoMetadata: VideoItemMetadata[] | undefined;
  if (obj.videoMetadata !== undefined) {
    if (!Array.isArray(obj.videoMetadata)) {
      throw new ValidationError('videoMetadata_must_be_an_array', 'videoMetadata');
    }
    videoMetadata = obj.videoMetadata.map((m, idx) => {
      if (!m || typeof m !== 'object') {
        throw new ValidationError(`invalid_video_metadata_item:${idx}`, 'videoMetadata');
      }
      const item = m as Record<string, unknown>;
      if (typeof item.videoId !== 'string' || !item.videoId) {
        throw new ValidationError(`videoMetadata_missing_videoId:${idx}`, 'videoMetadata');
      }
      return {
        videoId: item.videoId,
        title: typeof item.title === 'string' && item.title ? item.title : `Video ${item.videoId}`,
        channelTitle: typeof item.channelTitle === 'string' ? item.channelTitle : undefined,
        playlistTitle: typeof item.playlistTitle === 'string' ? item.playlistTitle : undefined,
        playlistId: typeof item.playlistId === 'string' ? item.playlistId : undefined,
      };
    });
  }

  const baselineVideoIds = Array.isArray(obj.baselineVideoIds)
    ? obj.baselineVideoIds.map(String).filter(Boolean)
    : undefined;
  const syncCutoffDate = typeof obj.syncCutoffDate === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(obj.syncCutoffDate)
    ? obj.syncCutoffDate
    : obj.syncCutoffDate === null
      ? null
      : undefined;

  return {
    sourceUrls: obj.sourceUrls.map(String),
    selectedVideoIds: obj.selectedVideoIds.map(String),
    selectionOrder: obj.selectionOrder.map(String),
    videoMetadata,
    baselineVideoIds,
    syncCutoffDate,
    languagePriority: obj.languagePriority.map(String),
    manualPolicy: obj.manualPolicy as 'prefer' | 'only' | 'include',
    automaticPolicy: obj.automaticPolicy as 'fallback' | 'only' | 'include',
    translationFallback: {
      enabled: Boolean(tf.enabled),
      targetLanguage: typeof tf.targetLanguage === 'string' ? tf.targetLanguage : null,
    },
    formats: obj.formats as Array<'vtt' | 'srt' | 'txt' | 'md' | 'json'>,
    combinedOutput: Boolean(obj.combinedOutput),
    includeTimestamps: Boolean(obj.includeTimestamps),
    preserveSoundCues: Boolean(obj.preserveSoundCues),
    outputDirectory: obj.outputDirectory.trim(),
    concurrency,
  };
}

export function validateJobControlRequest(payload: unknown): JobControlRequest {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ValidationError('payload_must_be_an_object', 'payload');
  }
  const obj = payload as Record<string, unknown>;
  assertNoExtraKeys(obj, new Set(['jobId', 'taskRevision']), 'JobControlRequest');

  if (typeof obj.jobId !== 'string' || !obj.jobId.trim()) {
    throw new ValidationError('jobId_must_be_non_empty_string', 'jobId');
  }
  if (typeof obj.taskRevision !== 'number' || obj.taskRevision < 0 || !Number.isInteger(obj.taskRevision)) {
    throw new ValidationError('taskRevision_must_be_non_negative_integer', 'taskRevision');
  }

  return {
    jobId: obj.jobId.trim(),
    taskRevision: obj.taskRevision,
  };
}

export function validateSafeUrlForBrowser(urlStr: string): boolean {
  try {
    const url = new URL(urlStr);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    const host = url.hostname.toLowerCase();
    const ALLOWED = [
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'youtu.be',
      'music.youtube.com',
      'notion.so',
      'www.notion.so',
      'notion.site',
      'www.notion.site',
    ];
    return ALLOWED.includes(host) || host.endsWith('.notion.site');
  } catch {
    return false;
  }
}
