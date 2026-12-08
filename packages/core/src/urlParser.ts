export type SourceKind = 'video' | 'playlist' | 'channel' | 'unknown';

export interface SourceDescriptor {
  input: string;
  kind: SourceKind;
  canonicalUrl: string | null;
  videoId: string | null;
  playlistId: string | null;
  channelRef: string | null;
  valid: boolean;
  reason: string | null;
}

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'youtu.be',
  'www.youtu.be',
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,80}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{20,30}$/;

export function cleanInput(value: string): string {
  return value.trim().replace(/[)>\],.;]+$/u, '');
}

function invalid(input: string, reason: string): SourceDescriptor {
  return {
    input,
    kind: 'unknown',
    canonicalUrl: null,
    videoId: null,
    playlistId: null,
    channelRef: null,
    valid: false,
    reason,
  };
}

export function parseYouTubeSource(raw: string): SourceDescriptor {
  const input = cleanInput(raw);
  if (!input) return invalid(raw, 'empty_input');

  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return invalid(input, 'invalid_url');
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return invalid(input, 'unsupported_protocol');
  }
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return invalid(input, 'unsupported_host');

  const playlistId = url.searchParams.get('list');
  const path = url.pathname.replace(/\/+$/u, '');
  let videoId: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = path.slice(1).split('/')[0] || null;
  } else if (path === '/watch') {
    videoId = url.searchParams.get('v');
  } else {
    const videoMatch = path.match(/^\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/u);
    if (videoMatch) videoId = videoMatch[1];
  }

  if (playlistId && PLAYLIST_ID.test(playlistId)) {
    return {
      input,
      kind: 'playlist',
      canonicalUrl: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
      videoId: videoId && VIDEO_ID.test(videoId) ? videoId : null,
      playlistId,
      channelRef: null,
      valid: true,
      reason: null,
    };
  }

  if (videoId && VIDEO_ID.test(videoId)) {
    return {
      input,
      kind: 'video',
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      videoId,
      playlistId: null,
      channelRef: null,
      valid: true,
      reason: null,
    };
  }

  const CHANNEL_TABS = new Set(['videos', 'streams', 'shorts', 'podcasts', 'releases', 'playlists']);
  const channelMatch = path.match(/^\/(?:channel\/([^/]+)|@([^/]+)|c\/([^/]+)|user\/([^/]+))(?:\/([^/]+))?(?:\/.*)?$/u);
  if (channelMatch) {
    const ref = channelMatch.slice(1, 5).find(Boolean) ?? '';
    const rawTab = channelMatch[5]?.toLowerCase() ?? '';
    const prefix = path.startsWith('/@') ? '@' : path.split('/')[1];
    if (prefix === 'channel' && !CHANNEL_ID.test(ref)) return invalid(input, 'invalid_channel_id');
    const basePath = prefix === '@' ? `/@${ref}` : `/${prefix}/${ref}`;
    const tabSuffix = CHANNEL_TABS.has(rawTab) ? `/${rawTab}` : '';
    return {
      input,
      kind: 'channel',
      canonicalUrl: `https://www.youtube.com${basePath}${tabSuffix}`,
      videoId: null,
      playlistId: null,
      channelRef: ref,
      valid: true,
      reason: null,
    };
  }

  return invalid(input, 'unrecognized_youtube_url');
}

export function parseSourceList(text: string): SourceDescriptor[] {
  const candidates = text
    .split(/\r?\n|\s+(?=https?:\/\/)/u)
    .map(cleanInput)
    .filter(Boolean);
  const seen = new Set<string>();
  const result: SourceDescriptor[] = [];
  for (const candidate of candidates) {
    const parsed = parseYouTubeSource(candidate);
    const key = parsed.canonicalUrl ?? `invalid:${parsed.input}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(parsed);
  }
  return result;
}
