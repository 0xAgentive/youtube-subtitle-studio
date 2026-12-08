export interface DiscoveredVideo {
  videoId: string;
  title: string;
  channelTitle?: string;
  channelId?: string;
  durationSec?: number;
  uploadDate?: string; // YYYY-MM-DD or YYYYMMDD
  viewCount?: number;
  sourceIndex: number; // Discovery order
  isShort?: boolean | 'unknown';
  playlistTitle?: string;
  playlistId?: string;
  hasCaptions?: boolean | 'unknown';
  availableLanguages?: string[];
  thumbnailUrl?: string;
}

export interface SelectionFilter {
  searchQuery?: string;
  shortsFilter?: 'all' | 'exclude_shorts' | 'only_shorts';
  dateRange?: {
    from?: string; // YYYY-MM-DD
    to?: string;   // YYYY-MM-DD
  };
  durationRange?: {
    minSec?: number;
    maxSec?: number;
  };
  sortBy?:
    | 'source_order'
    | 'date_desc'
    | 'date_asc'
    | 'views_desc'
    | 'duration_desc'
    | 'duration_asc'
    | 'title_asc';
  limit?: number;
}

export function filterAndSortVideos(
  videos: DiscoveredVideo[],
  filter: SelectionFilter = {}
): DiscoveredVideo[] {
  let result = [...videos];

  // 1. Text search
  if (filter.searchQuery) {
    const q = filter.searchQuery.toLowerCase().trim();
    result = result.filter(
      (v) =>
        v.title.toLowerCase().includes(q) ||
        (v.channelTitle && v.channelTitle.toLowerCase().includes(q)) ||
        v.videoId.toLowerCase().includes(q)
    );
  }

  // 2. Shorts filter (REQ-007: Do not classify Shorts solely by duration!)
  if (filter.shortsFilter === 'exclude_shorts') {
    result = result.filter((v) => v.isShort !== true);
  } else if (filter.shortsFilter === 'only_shorts') {
    result = result.filter((v) => v.isShort === true);
  }

  // 3. Date range
  if (filter.dateRange) {
    const { from, to } = filter.dateRange;
    if (from) {
      const fromNorm = from.replace(/-/gu, '');
      result = result.filter((v) => !v.uploadDate || v.uploadDate.replace(/-/gu, '') >= fromNorm);
    }
    if (to) {
      const toNorm = to.replace(/-/gu, '');
      result = result.filter((v) => !v.uploadDate || v.uploadDate.replace(/-/gu, '') <= toNorm);
    }
  }

  // 4. Duration range
  if (filter.durationRange) {
    const { minSec, maxSec } = filter.durationRange;
    if (typeof minSec === 'number') {
      result = result.filter((v) => typeof v.durationSec === 'number' && v.durationSec >= minSec);
    }
    if (typeof maxSec === 'number') {
      result = result.filter((v) => typeof v.durationSec === 'number' && v.durationSec <= maxSec);
    }
  }

  // 5. Sorting (stable with videoId tie-breaker for deterministic output)
  const sortBy = filter.sortBy ?? 'source_order';
  result.sort((a, b) => {
    switch (sortBy) {
      case 'date_desc': {
        const da = a.uploadDate ?? '';
        const db = b.uploadDate ?? '';
        if (db !== da) return db.localeCompare(da);
        break;
      }
      case 'date_asc': {
        const da = a.uploadDate ?? '';
        const db = b.uploadDate ?? '';
        if (da !== db) return da.localeCompare(db);
        break;
      }
      case 'views_desc': {
        const va = a.viewCount ?? -1;
        const vb = b.viewCount ?? -1;
        if (vb !== va) return vb - va;
        break;
      }
      case 'duration_desc': {
        const dura = a.durationSec ?? -1;
        const durb = b.durationSec ?? -1;
        if (durb !== dura) return durb - dura;
        break;
      }
      case 'duration_asc': {
        const dura = a.durationSec ?? -1;
        const durb = b.durationSec ?? -1;
        if (dura !== durb) return dura - durb;
        break;
      }
      case 'title_asc': {
        const cmp = a.title.localeCompare(b.title, 'ru', { sensitivity: 'base' });
        if (cmp !== 0) return cmp;
        break;
      }
      case 'source_order':
      default:
        if (a.sourceIndex !== b.sourceIndex) return a.sourceIndex - b.sourceIndex;
        break;
    }
    return a.videoId.localeCompare(b.videoId);
  });

  // 6. Limit
  if (typeof filter.limit === 'number' && filter.limit > 0) {
    result = result.slice(0, filter.limit);
  }

  return result;
}
