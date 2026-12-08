export interface SyncCandidateVideo {
  videoId: string;
  title?: string;
  channelTitle?: string;
  playlistTitle?: string;
  playlistId?: string;
  uploadDate?: string | null;
}

export interface PlaylistSyncFilterInput {
  candidates: SyncCandidateVideo[];
  existingVideoIds: ReadonlySet<string>;
  baselineVideoIds?: readonly string[] | null;
  syncCutoffDate?: string | null;
  fallbackJobDateIso?: string | null;
}

export interface PlaylistSyncFilterResult {
  newVideos: SyncCandidateVideo[];
  updatedBaselineVideoIds: string[];
  cutoffDateUsed: string | null;
  nextCutoffDate: string | null;
}

export function normalizeIsoDateOnly(value?: string | null): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/u.test(trimmed)) {
    return trimmed.slice(0, 10);
  }
  if (/^\d{8}$/u.test(trimmed)) {
    return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.toISOString().slice(0, 10);
  }
  return null;
}

/**
 * Filters discovered playlist/channel/Notion videos so only genuinely new items
 * (relative to baselineVideoIds and the last download/sync cutoff date) are returned.
 * Old videos that were intentionally deselected at job creation are never re-queued.
 */
export function filterNewDiscoveredVideos(input: PlaylistSyncFilterInput): PlaylistSyncFilterResult {
  const baselineSet = new Set<string>(input.baselineVideoIds || []);
  const cutoffDateUsed =
    normalizeIsoDateOnly(input.syncCutoffDate) ||
    normalizeIsoDateOnly(input.fallbackJobDateIso);

  const seenInScan = new Set<string>();
  const newVideos: SyncCandidateVideo[] = [];
  let maxCandidateDate: string | null = cutoffDateUsed;

  for (const candidate of input.candidates) {
    if (!candidate.videoId || seenInScan.has(candidate.videoId)) continue;
    seenInScan.add(candidate.videoId);

    const itemDate = normalizeIsoDateOnly(candidate.uploadDate);
    if (itemDate && (!maxCandidateDate || itemDate > maxCandidateDate)) {
      maxCandidateDate = itemDate;
    }

    if (input.existingVideoIds.has(candidate.videoId)) {
      baselineSet.add(candidate.videoId);
      continue;
    }

    if (baselineSet.has(candidate.videoId)) {
      continue;
    }

    if (cutoffDateUsed && itemDate && itemDate < cutoffDateUsed) {
      baselineSet.add(candidate.videoId);
      continue;
    }

    baselineSet.add(candidate.videoId);
    newVideos.push(candidate);
  }

  // Keep baseline bounded to prevent unbounded options_json growth on huge channels
  const updatedBaselineVideoIds = Array.from(baselineSet).slice(-5000);

  return {
    newVideos,
    updatedBaselineVideoIds,
    cutoffDateUsed,
    nextCutoffDate: maxCandidateDate || new Date().toISOString().slice(0, 10),
  };
}
