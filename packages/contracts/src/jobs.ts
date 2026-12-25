import type { JobState } from '@subtitle-studio/core';

export interface JobSpecV1 {
  schemaVersion: 1;
  sourceUrls: string[];
  selectedVideoIds: string[];
  selectionOrder: string[];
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
  concurrency: 1 | 2 | 3 | 4;
  engineLockSha256: string;
  baselineVideoIds?: string[];
  syncCutoffDate?: string | null;
  lastSyncedAt?: string | null;
  cookieRecoveryAttempts?: number;
}

export type ItemStatus =
  | 'queued'
  | 'running'
  | 'normalizing'
  | 'exporting'
  | 'completed'
  | 'failed'
  | 'skipped';

export interface JobItemSummary {
  id: string;
  jobId: string;
  videoId: string;
  title: string;
  channelTitle?: string;
  playlistTitle?: string;
  playlistId?: string;
  status: ItemStatus;
  attempt: number;
  selectedLanguage: string | null;
  captionKind: 'manual' | 'automatic' | 'translated' | null;
  rawArtifactSha256?: string | null;
  normalizedArtifactSha256?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface JobSummary {
  id: string;
  state: JobState;
  createdAt: string;
  updatedAt?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  skippedItems?: number;
  outputDirectory: string;
  taskRevision: number;
  playlistTitle?: string | null;
  firstItemTitle?: string | null;
  sourceUrl?: string | null;
  languages?: string[];
  formats?: string[];
  lastSyncedAt?: string | null;
  syncCutoffDate?: string | null;
  isCollectionSource?: boolean;
  cookieRecoveryAttempts?: number;
  lastErrorCode?: string | null;
  cooldownUntil?: string | null;
}

export interface JobDetail extends JobSummary {
  spec: JobSpecV1;
  items: JobItemSummary[];
}
