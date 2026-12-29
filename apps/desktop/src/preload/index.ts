import { contextBridge, ipcRenderer } from 'electron';
import {
  IPC_CHANNELS,
  type DiscoverSourcesRequest,
  type DiscoverSourcesResponse,
  type DiscoverNotionResponse,
  type StartJobRequest,
  type JobControlRequest,
  type RetryItemsRequest,
  type SkipItemsRequest,
  type SkipItemsResponse,
  type LibrarySearchRequest,
  type LibraryItemSummary,
  type TranscriptDetail,
  type TestProxyResponse,
  type CheckEngineUpdateResponse,
  type UpgradeEngineRequest,
  type UpgradeEngineResponse,
  type RollbackEngineResponse,
  type CookieStatusResponse,
  type ClearFinishedJobsResponse,
  type CreateShortcutResponse,
  type CleanupStorageResponse,
  type ShutdownAppResponse,
} from '../../../../packages/contracts/src/ipc.ts';
import type { JobSummary, JobDetail } from '../../../../packages/contracts/src/jobs.ts';
import type { SettingsV1, SettingsImportResult } from '../../../../packages/contracts/src/settings.ts';
import type { DiagnosticReport } from '../../../../packages/contracts/src/diagnostics.ts';

export interface SubtitleStudioBridge {
  discoverSources(req: DiscoverSourcesRequest): Promise<DiscoverSourcesResponse>;
  startJob(req: StartJobRequest): Promise<JobSummary>;
  pauseJob(req: JobControlRequest): Promise<{ success: boolean; state: string }>;
  resumeJob(req: JobControlRequest): Promise<{ success: boolean; state: string }>;
  cancelJob(req: JobControlRequest): Promise<{ success: boolean; state: string }>;
  retryItems(req: RetryItemsRequest): Promise<{ retriedCount: number }>;
  skipItems(req: SkipItemsRequest): Promise<SkipItemsResponse>;
  listJobs(page?: number, limit?: number): Promise<{ jobs: JobSummary[]; total: number }>;
  getJob(jobId: string): Promise<JobDetail | null>;
  searchLibrary(req: LibrarySearchRequest): Promise<{ items: LibraryItemSummary[]; total: number }>;
  getTranscript(videoId: string): Promise<TranscriptDetail | null>;
  chooseOutputDirectory(): Promise<string | null>;
  revealPath(targetPath: string): Promise<boolean>;
  openExternalYouTube(url: string): Promise<boolean>;
  getSettings(): Promise<SettingsV1>;
  updateSettings(settings: SettingsV1): Promise<SettingsV1>;
  importSettings(rawJson: string): Promise<SettingsImportResult>;
  exportSettings(): Promise<string>;
  getDiagnostics(): Promise<DiagnosticReport>;
  getLogs(limit?: number): Promise<string[]>;
  clearLogs(): Promise<boolean>;
  testProxy(proxyUrl: string): Promise<TestProxyResponse>;
  deleteJob(jobId: string, deleteFiles?: boolean): Promise<{ success: boolean; error?: string }>;
  acquireYouTubeCookies(): Promise<{ success: boolean; authenticated?: boolean; count?: number; cookieFile?: string; error?: string }>;
  syncJob(jobId: string): Promise<{ success: boolean; addedCount: number; message: string }>;
  discoverNotionSources(notionUrl: string): Promise<DiscoverNotionResponse>;
  checkEngineUpdate(): Promise<CheckEngineUpdateResponse>;
  upgradeEngine(req?: UpgradeEngineRequest): Promise<UpgradeEngineResponse>;
  rollbackEngine(): Promise<RollbackEngineResponse>;
  clearFinishedJobs?(): Promise<ClearFinishedJobsResponse>;
  getCookieStatus?(): Promise<CookieStatusResponse>;
  createDesktopShortcut?(): Promise<CreateShortcutResponse>;
  cleanupStorage?(): Promise<CleanupStorageResponse>;
  shutdownApp?(): Promise<ShutdownAppResponse>;
}

const api: SubtitleStudioBridge = {
  discoverSources: (req) => ipcRenderer.invoke(IPC_CHANNELS.discoverSources, req),
  startJob: (req) => ipcRenderer.invoke(IPC_CHANNELS.startJob, req),
  pauseJob: (req) => ipcRenderer.invoke(IPC_CHANNELS.pauseJob, req),
  resumeJob: (req) => ipcRenderer.invoke(IPC_CHANNELS.resumeJob, req),
  cancelJob: (req) => ipcRenderer.invoke(IPC_CHANNELS.cancelJob, req),
  retryItems: (req) => ipcRenderer.invoke(IPC_CHANNELS.retryItems, req),
  skipItems: (req) => ipcRenderer.invoke(IPC_CHANNELS.skipItems, req),
  listJobs: (page, limit) => ipcRenderer.invoke(IPC_CHANNELS.listJobs, { page, limit }),
  getJob: (jobId) => ipcRenderer.invoke(IPC_CHANNELS.getJob, { jobId }),
  searchLibrary: (req) => ipcRenderer.invoke(IPC_CHANNELS.searchLibrary, req),
  getTranscript: (videoId) => ipcRenderer.invoke(IPC_CHANNELS.getTranscript, { videoId }),
  chooseOutputDirectory: () => ipcRenderer.invoke(IPC_CHANNELS.chooseOutputDirectory),
  revealPath: (targetPath) => ipcRenderer.invoke(IPC_CHANNELS.revealPath, { targetPath }),
  openExternalYouTube: (url) => ipcRenderer.invoke(IPC_CHANNELS.openExternalYouTube, { url }),
  getSettings: () => ipcRenderer.invoke(IPC_CHANNELS.getSettings),
  updateSettings: (settings) => ipcRenderer.invoke(IPC_CHANNELS.updateSettings, settings),
  importSettings: (rawJson) => ipcRenderer.invoke(IPC_CHANNELS.importSettings, { rawJson }),
  exportSettings: () => ipcRenderer.invoke(IPC_CHANNELS.exportSettings),
  getDiagnostics: () => ipcRenderer.invoke(IPC_CHANNELS.getDiagnostics),
  getLogs: (limit) => ipcRenderer.invoke(IPC_CHANNELS.getLogs, { limit }),
  clearLogs: () => ipcRenderer.invoke(IPC_CHANNELS.clearLogs),
  testProxy: (proxyUrl) => ipcRenderer.invoke(IPC_CHANNELS.testProxy, { proxyUrl }),
  deleteJob: (jobId, deleteFiles) => ipcRenderer.invoke(IPC_CHANNELS.deleteJob, { jobId, deleteFiles }),
  acquireYouTubeCookies: () => ipcRenderer.invoke(IPC_CHANNELS.acquireYouTubeCookies),
  syncJob: (jobId: string) => ipcRenderer.invoke(IPC_CHANNELS.syncJob, { jobId }),
  discoverNotionSources: (notionUrl: string) => ipcRenderer.invoke(IPC_CHANNELS.discoverNotionSources, { notionUrl }),
  checkEngineUpdate: () => ipcRenderer.invoke(IPC_CHANNELS.checkEngineUpdate),
  upgradeEngine: (req) => ipcRenderer.invoke(IPC_CHANNELS.upgradeEngine, req || {}),
  rollbackEngine: () => ipcRenderer.invoke(IPC_CHANNELS.rollbackEngine),
  clearFinishedJobs: () => ipcRenderer.invoke(IPC_CHANNELS.clearFinishedJobs),
  getCookieStatus: () => ipcRenderer.invoke(IPC_CHANNELS.getCookieStatus),
  createDesktopShortcut: () => ipcRenderer.invoke(IPC_CHANNELS.createDesktopShortcut),
  cleanupStorage: () => ipcRenderer.invoke(IPC_CHANNELS.cleanupStorage),
  shutdownApp: () => ipcRenderer.invoke(IPC_CHANNELS.shutdownApp),
};

contextBridge.exposeInMainWorld('subtitleStudio', api);
