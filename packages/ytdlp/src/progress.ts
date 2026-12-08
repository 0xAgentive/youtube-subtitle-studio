export interface ProbeItem {
  id: string;
  title: string;
  url: string;
  durationSeconds: number | null;
  viewCount: number | null;
  uploadDate: string | null;
  channel: string | null;
  thumbnailUrl: string | null;
  playlistTitle: string | null;
  playlistId: string | null;
  isShort: boolean;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.length ? value : null;
}

function normalizeIsoDate(rawDate: unknown, rawTimestamp: unknown): string | null {
  if (typeof rawDate === 'string' && rawDate.trim().length > 0) {
    const trimmed = rawDate.trim();
    if (/^\d{8}$/u.test(trimmed)) {
      return `${trimmed.slice(0, 4)}-${trimmed.slice(4, 6)}-${trimmed.slice(6, 8)}`;
    }
    if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) {
      return trimmed;
    }
  }
  const ts = numberOrNull(rawTimestamp);
  if (ts !== null && ts > 0) {
    const ms = ts > 1e12 ? ts : ts * 1000;
    const d = new Date(ms);
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString().slice(0, 10);
    }
  }
  return null;
}

const CHANNEL_TAB_TITLE_SUFFIX_RE = /\s+-\s+(?:Videos|Live|Streams|Shorts|Podcasts|Releases)$/iu;
const CHANNEL_PLAYLIST_ID_RE = /^UC[A-Za-z0-9_-]{20,}$/u;

function normalizePlaylistTitle(
  rawTitle: string | null,
  channelName: string | null,
  playlistId: string | null
): string | null {
  if (!rawTitle) return null;
  if (playlistId && CHANNEL_PLAYLIST_ID_RE.test(playlistId) && CHANNEL_TAB_TITLE_SUFFIX_RE.test(rawTitle)) {
    const stripped = rawTitle.replace(CHANNEL_TAB_TITLE_SUFFIX_RE, '').trim();
    if (channelName && stripped.toLowerCase() === channelName.toLowerCase()) {
      return channelName;
    }
    return stripped || channelName || rawTitle;
  }
  return rawTitle;
}

export function parseProbeJsonLine(line: string): ProbeItem {
  const raw = JSON.parse(line) as Record<string, unknown>;
  const id = stringOrNull(raw.id);
  if (!id) throw new Error('probe_item_missing_id');
  const webpageUrl = stringOrNull(raw.webpage_url) ?? stringOrNull(raw.url) ?? `https://www.youtube.com/watch?v=${id}`;
  const thumbnails = Array.isArray(raw.thumbnails) ? raw.thumbnails : [];
  const lastThumb = thumbnails.at(-1) as Record<string, unknown> | undefined;
  const duration = numberOrNull(raw.duration);
  const isShortUrl = webpageUrl.includes('/shorts/');
  const isShortFlag = raw.is_short === true;
  // Shorts are strictly <= 60s. Anything > 60s is NEVER a short.
  const isShort = isShortUrl || isShortFlag || (duration !== null && duration <= 60 && isShortUrl);

  const channel =
    stringOrNull(raw.channel) ??
    stringOrNull(raw.uploader) ??
    stringOrNull(raw.playlist_channel) ??
    stringOrNull(raw.playlist_uploader);
  const playlistId = stringOrNull(raw.playlist_id);
  const rawPlaylistTitle = stringOrNull(raw.playlist_title) ?? stringOrNull(raw.playlist);

  return {
    id,
    title: stringOrNull(raw.title) ?? id,
    url: webpageUrl,
    durationSeconds: duration,
    viewCount: numberOrNull(raw.view_count),
    uploadDate: normalizeIsoDate(raw.upload_date ?? raw.release_date, raw.timestamp ?? raw.release_timestamp),
    channel,
    thumbnailUrl: stringOrNull(raw.thumbnail) ?? (lastThumb ? stringOrNull(lastThumb.url) : null),
    playlistTitle: normalizePlaylistTitle(rawPlaylistTitle, channel, playlistId),
    playlistId,
    isShort: Boolean(isShort),
  };
}

