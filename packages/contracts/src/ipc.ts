import type { SourceDescriptor } from '@subtitle-studio/core';
import type { JobSpecV1, JobSummary, JobDetail } from './jobs.ts';
import type { SettingsV1, SettingsImportResult } from './settings.ts';
import type { DiagnosticReport } from './diagnostics.ts';

export const IPC_CHANNELS = {
  discoverSources: 'sources:discover',
  startJob: 'jobs:start',
  pauseJob: 'jobs:pause',
  resumeJob: 'jobs:resume',
  cancelJob: 'jobs:cancel',
  retryItems: 'jobs:retry-items',
  skipItems: 'jobs:skip-items',
  listJobs: 'jobs:list',
  getJob: 'jobs:get',
  searchLibrary: 'library:search',
  getTranscript: 'library:get-transcript',
  chooseOutputDirectory: 'dialog:choose-output-directory',
  revealPath: 'shell:reveal-path',
  openExternalYouTube: 'shell:open-youtube',
  getSettings: 'settings:get',
  updateSettings: 'settings:update',
  importSettings: 'settings:import',
  exportSettings: 'settings:export',
  getDiagnostics: 'diagnostics:report',
  getLogs: 'diagnostics:get-logs',
  clearLogs: 'diagnostics:clear-logs',
  testProxy: 'network:test-proxy',
  deleteJob: 'jobs:delete',
  acquireYouTubeCookies: 'auth:acquire-cookies',
  syncJob: 'jobs:sync',
  discoverNotionSources: 'sources:discover-notion',
  checkEngineUpdate: 'engine:check-update',
  upgradeEngine: 'engine:upgrade',
  rollbackEngine: 'engine:rollback',
  clearFinishedJobs: 'jobs:clear-finished',
  getCookieStatus: 'auth:cookie-status',
  createDesktopShortcut: 'shell:create-desktop-shortcut',
  cleanupStorage: 'diagnostics:cleanup-storage',
  shutdownApp: 'app:shutdown',
} as const;

export interface ShutdownAppResponse {
  ok: boolean;
  mode: 'web' | 'desktop';
  pausedJobs: number;
}

export interface CleanupStorageResponse {
  removedLogFiles: number;
  removedTempDirs: number;
  freedBytes: number;
}

export interface SyncJobRequest {
  jobId: string;
}

export interface SyncJobResponse {
  success: boolean;
  addedCount: number;
  message: string;
}

export interface DiscoverSourcesRequest {
  rawInput: string;
}

export interface DiscoveredItemSummary {
  videoId: string;
  title: string;
  channelTitle?: string;
  durationSec?: number;
  uploadDate?: string;
  viewCount?: number;
  sourceIndex: number;
  isShort?: boolean | 'unknown';
  playlistTitle?: string;
  playlistId?: string;
  availableLanguages?: string[];
  tags?: string[];
  format?: string;
  contentType?: string;
  notionTitle?: string;
  notionDate?: string | null;
}

export interface DiscoverSourcesResponse {
  sources: SourceDescriptor[];
  items: DiscoveredItemSummary[];
  warnings: string[];
}

export interface DiscoverNotionResponse {
  items: DiscoveredItemSummary[];
  allTags: string[];
  allFormats: string[];
  totalRows: number;
  skippedCount: number;
  invalidLinks?: Array<{ title: string; url: string; reason: string }>;
}

export interface CookieStatusResponse {
  configured: boolean;
  cookieFile: string | null;
  count: number;
  hasAuth: boolean;
}

export interface ClearFinishedJobsResponse {
  deletedCount: number;
}

export interface CreateShortcutResponse {
  success: boolean;
  shortcutPath?: string;
  error?: string;
}

export interface VideoItemMetadata {
  videoId: string;
  title: string;
  channelTitle?: string;
  playlistTitle?: string;
  playlistId?: string;
}

export interface StartJobRequest {
  sourceUrls: string[];
  selectedVideoIds: string[];
  selectionOrder: string[];
  videoMetadata?: VideoItemMetadata[];
  languagePriority: string[];
  manualPolicy: 'prefer' | 'only' | 'include';
  automaticPolicy: 'fallback' | 'only' | 'include';
  translationFallback: {
    enabled: boolean;
    targetLanguage: string | null;
  };
  formats: Array<'vtt' | 'srt' | 'txt' | 'md' | 'json'>;
  combinedOutput: boolean;
  includeTimestamps: boolean;
  preserveSoundCues: boolean;
  outputDirectory: string;
  concurrency?: 1 | 2 | 3 | 4;
  baselineVideoIds?: string[];
  syncCutoffDate?: string | null;
}

export interface JobControlRequest {
  jobId: string;
  taskRevision: number;
}

export interface RetryItemsRequest {
  jobId: string;
  videoIds?: string[];
  itemIds?: string[];
}

export interface SkipItemsRequest {
  jobId: string;
  videoIds?: string[];
  itemIds?: string[];
}

export interface SkipItemsResponse {
  skippedCount: number;
  jobState: string;
}

export interface TestProxyRequest {
  proxyUrl: string;
}

export interface TestProxyResponse {
  ok: boolean;
  ip?: string;
  latencyMs?: number;
  message?: string;
  error?: string;
}

export interface DeleteJobRequest {
  jobId: string;
  deleteFiles?: boolean;
}

export interface LibrarySearchRequest {
  query?: string;
  language?: string;
  channel?: string;
  playlistTitle?: string;
  limit?: number;
  offset?: number;
}

export interface LibraryItemSummary {
  videoId: string;
  title: string;
  channelTitle: string;
  playlistTitle?: string;
  sourceUrl: string;
  languageCode: string;
  captionKind: 'manual' | 'automatic' | 'translated';
  extractedAt: string;
  rawArtifactSha256: string;
  normalizedArtifactSha256: string;
  plainTextPreview: string;
}

export interface TranscriptDetail extends LibraryItemSummary {
  rawArtifactPath: string;
  normalizedArtifactPath: string;
  cues: Array<{
    startMs: number;
    endMs: number;
    timestamp: string;
    text: string;
  }>;
  plainText: string;
}

export interface AcquireCookiesResult {
  success: boolean;
  cookieFile?: string;
  count?: number;
  error?: string;
}

export interface CheckEngineUpdateResponse {
  currentVersion: string | null;
  latestVersion: string;
  updateAvailable: boolean;
  channel: 'stable' | 'nightly';
  source: 'bundled' | 'override';
  publishedAt: string;
  releaseUrl: string;
}

export interface UpgradeEngineRequest {
  channel?: 'stable' | 'nightly';
  force?: boolean;
}

export interface UpgradeEngineResponse {
  upgraded: boolean;
  alreadyUpToDate: boolean;
  previousVersion: string | null;
  version: string;
  channel: 'stable' | 'nightly';
  source: 'override';
}

export interface RollbackEngineResponse {
  rolledBack: boolean;
  source: 'bundled' | 'override';
  version: string | null;
}
