export interface ExportManifestItem {
  index: number;
  videoId: string;
  title: string;
  sourceUrl: string;
  status: 'completed' | 'failed' | 'skipped';
  errorCode?: string | null;
  errorMessage?: string | null;
  requestedLanguage?: string | null;
  selectedLanguage?: string | null;
  captionKind?: 'manual' | 'automatic' | 'translated' | null;
  rawArtifact?: {
    path: string;
    sha256: string;
    sizeBytes: number;
  } | null;
  normalizedArtifacts?: Array<{
    format: string;
    path: string;
    sha256: string;
    sizeBytes: number;
  }>;
}

export interface ExportManifest {
  schemaVersion: 1;
  appVersion: string;
  engineLockSha256: string;
  jobId: string;
  jobSpecHash: string;
  generatedAt: string;
  stats: {
    totalItems: number;
    completedItems: number;
    failedItems: number;
    skippedItems: number;
  };
  items: ExportManifestItem[];
}

export function generateExportManifest(params: {
  appVersion: string;
  engineLockSha256: string;
  jobId: string;
  jobSpecHash: string;
  items: ExportManifestItem[];
  generatedAt?: string;
}): ExportManifest {
  const completedItems = params.items.filter((i) => i.status === 'completed').length;
  const failedItems = params.items.filter((i) => i.status === 'failed').length;
  const skippedItems = params.items.filter((i) => i.status === 'skipped').length;

  return {
    schemaVersion: 1,
    appVersion: params.appVersion,
    engineLockSha256: params.engineLockSha256,
    jobId: params.jobId,
    jobSpecHash: params.jobSpecHash,
    generatedAt: params.generatedAt ?? new Date().toISOString(),
    stats: {
      totalItems: params.items.length,
      completedItems,
      failedItems,
      skippedItems,
    },
    items: params.items,
  };
}
