import { parseYouTubeSource } from './urlParser.ts';

/**
 * Notion Database Parser for public Notion pages.
 * Uses the unofficial Notion API (no API key required for public pages).
 *
 * Usage:
 *   const items = await fetchNotionDatabase('https://example.notion.site/0123456789abcdef0123456789abcdef?v=fedcba9876543210fedcba9876543210');
 */

export interface NotionVideoItem {
  title: string;
  date: string | null;
  description: string;
  youtubeUrl: string | null;
  tags: string[];
  format: string;
  contentType: string;
  host: string;
  notionId: string;
  videoId: string | null;
  invalidReason?: string | null;
}

export interface SchemaProperty {
  name: string;
  type: string;
  options?: Array<{ value: string; color: string }>;
}

export interface ParsedNotionUrl {
  siteBase: string;
  pageId: string;
  viewId: string | null;
}

export interface NotionFetchOptions {
  onProgress?: (loaded: number, total: number | null) => void;
}

export interface NotionDatabaseResult {
  items: NotionVideoItem[];
  allTags: string[];
  allFormats: string[];
  totalRows: number;
}

function formatUuid(rawId: string): string {
  if (/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(rawId)) {
    return rawId.toLowerCase();
  }
  return `${rawId.slice(0, 8)}-${rawId.slice(8, 12)}-${rawId.slice(12, 16)}-${rawId.slice(16, 20)}-${rawId.slice(20)}`.toLowerCase();
}

/**
 * Parse a Notion URL into site base, page ID and optional view ID.
 * Supports:
 *   https://xxx.notion.site/60e0004d40404f30812acabcae51ed44?v=...
 *   https://xxx.notion.site/Some-Title-60e0004d40404f30812acabcae51ed44?v=...
 *   https://www.notion.so/workspace/60e0004d40404f30812acabcae51ed44?v=...
 */
export function parseNotionUrl(url: string): ParsedNotionUrl {
  const u = new URL(url);
  const siteBase = `${u.protocol}//${u.host}`;
  const cleanPath = u.pathname.replace(/\/+$/u, '');
  // Extract the 32-hex-char page ID from the path
  const pathMatch = cleanPath.match(/([a-f0-9]{32})$/i);
  if (!pathMatch) throw new Error('Invalid Notion URL: cannot extract page ID');
  const pageId = formatUuid(pathMatch[1]);
  const rawViewId = u.searchParams.get('v');
  const formattedViewId = rawViewId && /^[a-f0-9-]{32,36}$/i.test(rawViewId)
    ? formatUuid(rawViewId)
    : null;
  return { siteBase, pageId, viewId: formattedViewId };
}

// ── Internal helpers ──────────────────────────────────────────────

type RichTextSegment = [string, Array<[string, Record<string, unknown> | string]>?];

function extractText(propValue: unknown): string {
  if (!propValue || !Array.isArray(propValue)) return '';
  return propValue
    .map((seg) => (Array.isArray(seg) ? String(seg[0] ?? '') : String(seg)))
    .join('');
}

function extractUrl(propValue: unknown): string | null {
  if (!propValue || !Array.isArray(propValue)) return null;
  for (const seg of propValue) {
    if (Array.isArray(seg) && seg.length > 1 && Array.isArray(seg[1])) {
      for (const dec of seg[1]) {
        if (Array.isArray(dec) && dec[0] === 'a' && typeof dec[1] === 'string') {
          const trimmed = dec[1].trim();
          if (trimmed) return trimmed;
        }
      }
    }
  }
  const text = extractText(propValue).trim();
  if (text.startsWith('http://') || text.startsWith('https://')) return text;
  return null;
}

function extractDate(propValue: unknown): string | null {
  if (!propValue || !Array.isArray(propValue)) return null;
  for (const seg of propValue) {
    if (Array.isArray(seg) && seg.length > 1 && Array.isArray(seg[1])) {
      for (const dec of seg[1]) {
        if (
          Array.isArray(dec) &&
          dec[0] === 'd' &&
          dec[1] &&
          typeof dec[1] === 'object' &&
          'start_date' in dec[1] &&
          typeof (dec[1] as { start_date?: unknown }).start_date === 'string'
        ) {
          return (dec[1] as { start_date: string }).start_date;
        }
      }
    }
  }
  return null;
}

function extractMultiSelect(propValue: unknown): string[] {
  if (!propValue) return [];
  const text = extractText(propValue);
  return text.split(',').map((t) => t.trim()).filter(Boolean);
}

function isYouTubeUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return (
      host === 'youtube.com' ||
      host.endsWith('.youtube.com') ||
      host === 'youtu.be' ||
      host === 'www.youtu.be'
    );
  } catch {
    return false;
  }
}

function extractYouTubeUrl(raw: unknown): string | null {
  if (!raw) return null;
  const url = extractUrl(raw);
  if (url && isYouTubeUrl(url)) return url;
  const text = extractText(raw);
  const match = text.match(/(https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)[^\s,]+)/i);
  return match ? match[1].trim() : null;
}

const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/u;

function extractVideoIdWithReason(url: string | null): { videoId: string | null; invalidReason: string | null } {
  if (!url) return { videoId: null, invalidReason: null };
  const parsed = parseYouTubeSource(url);
  if (parsed.videoId && YOUTUBE_VIDEO_ID_RE.test(parsed.videoId)) {
    return { videoId: parsed.videoId, invalidReason: null };
  }
  let candidate: string | null = null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    if (host === 'youtu.be' || host === 'www.youtu.be') {
      candidate = u.pathname.slice(1).split('/')[0] || null;
    } else {
      candidate = u.searchParams.get('v') || null;
    }
  } catch {
    return { videoId: null, invalidReason: 'invalid_url' };
  }
  if (!candidate) return { videoId: null, invalidReason: 'missing_video_id' };
  if (!YOUTUBE_VIDEO_ID_RE.test(candidate)) {
    return { videoId: null, invalidReason: 'truncated_video_id' };
  }
  return { videoId: candidate, invalidReason: null };
}

interface NotionRecordWrapper<T> {
  value?: T & { value?: T };
}

interface NotionCollectionRecord {
  schema?: Record<string, SchemaProperty>;
}

interface NotionBlockRecord {
  id?: string;
  properties?: Record<string, RichTextSegment[] | unknown>;
}

interface NotionLoadPageChunkResponse {
  recordMap?: {
    collection?: Record<string, NotionRecordWrapper<NotionCollectionRecord>>;
    collection_view?: Record<string, unknown>;
  };
}

interface NotionQueryCollectionResponse {
  result?: {
    reducerResults?: {
      collection_group_results?: {
        blockIds?: string[];
      };
    };
  };
  recordMap?: {
    block?: Record<string, NotionRecordWrapper<NotionBlockRecord>>;
  };
}

// ── Public API ────────────────────────────────────────────────────

/**
 * Fetch all items from a public Notion database.
 */
export async function fetchNotionDatabase(
  notionUrl: string,
  opts: NotionFetchOptions = {}
): Promise<NotionDatabaseResult> {
  const { siteBase, pageId, viewId } = parseNotionUrl(notionUrl);

  // Step 1: loadPageChunk to discover collection ID + schema
  const pageRes = await fetch(`${siteBase}/api/v3/loadPageChunk`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      page: { id: pageId },
      limit: 30,
      cursor: { stack: [] },
      chunkNumber: 0,
      verticalColumns: false,
    }),
  });
  if (!pageRes.ok) throw new Error(`Notion loadPageChunk: ${pageRes.status}`);
  const pageData = (await pageRes.json()) as NotionLoadPageChunkResponse;

  // Find collection ID
  const collections = pageData.recordMap?.collection || {};
  const collectionId = Object.keys(collections)[0];
  if (!collectionId) throw new Error('Не удалось найти базу данных на этой Notion-странице');

  // Find view ID (use provided or first available)
  let effectiveViewId = viewId;
  if (!effectiveViewId) {
    const views = pageData.recordMap?.collection_view || {};
    effectiveViewId = Object.keys(views)[0] || null;
  }
  if (!effectiveViewId) throw new Error('Не найден вид (view) базы данных');

  // Extract schema
  const colRecord = collections[collectionId];
  const schema: Record<string, SchemaProperty> =
    colRecord?.value?.value?.schema || colRecord?.value?.schema || {};

  // Build property name → ID map
  const propMap: Record<string, string> = {};
  const tagOptions: string[] = [];
  const formatOptions: string[] = [];
  for (const [propId, prop] of Object.entries(schema)) {
    propMap[prop.name] = propId;
    if (prop.name === 'Теги' && prop.options) {
      tagOptions.push(...prop.options.map((o) => o.value));
    }
    if (prop.name === 'Формат' && prop.options) {
      formatOptions.push(...prop.options.map((o) => o.value));
    }
  }

  // Step 2: Fetch rows via queryCollection
  // Notion public API caps at ~1000 rows per request.
  // Workaround: fetch twice with opposite sort order, merge by block ID (~97% coverage).
  const BATCH_LIMIT = 10000;

  const datePropertyId = Object.entries(schema).find(([, p]) => p.type === 'date')?.[0];

  async function fetchBatch(sort?: { property: string; direction: string }): Promise<NotionQueryCollectionResponse> {
    const body: Record<string, unknown> = {
      collection: { id: collectionId },
      collectionView: { id: effectiveViewId },
      loader: {
        type: 'reducer',
        reducers: {
          collection_group_results: { type: 'results', limit: BATCH_LIMIT },
        },
        ...(sort ? { sort: [sort] } : {}),
        searchQuery: '',
        userTimeZone: 'Europe/Moscow',
      },
    };
    const qRes = await fetch(`${siteBase}/api/v3/queryCollection`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!qRes.ok) throw new Error(`Notion queryCollection: ${qRes.status}`);
    return (await qRes.json()) as NotionQueryCollectionResponse;
  }

  function parseBlocks(qData: NotionQueryCollectionResponse, seenIds: Set<string>): NotionVideoItem[] {
    const results = qData?.result?.reducerResults?.collection_group_results;
    const blockIds: string[] = results?.blockIds || [];
    const blocks = qData?.recordMap?.block || {};
    const items: NotionVideoItem[] = [];

    for (const blockId of blockIds) {
      if (seenIds.has(blockId)) continue;
      seenIds.add(blockId);

      const rawBlock = blocks[blockId];
      const block = rawBlock?.value?.value || rawBlock?.value;
      if (!block?.properties) continue;

      const props = block.properties;
      const title = extractText(props[propMap['Название'] || 'title'] ?? props.title);
      const youtubeUrl = extractYouTubeUrl(props[propMap['Запись']]);
      const date = extractDate(props[propMap['Дата']]);
      const tags = extractMultiSelect(props[propMap['Теги']]);
      const format = extractText(props[propMap['Формат']]);
      const contentType = extractText(props[propMap['Контент']]);
      const description = extractText(props[propMap['Описание']]);
      const host = extractText(props[propMap['Ведущий']]);

      const extracted = extractVideoIdWithReason(youtubeUrl);
      items.push({
        title,
        date,
        description,
        youtubeUrl,
        tags,
        format,
        contentType,
        host,
        notionId: block.id || blockId,
        videoId: extracted.videoId,
        invalidReason: extracted.invalidReason,
      });
    }
    return items;
  }

  const seenIds = new Set<string>();
  const allItems: NotionVideoItem[] = [];

  // Pass 1: newest first (descending)
  const data1 = await fetchBatch(
    datePropertyId ? { property: datePropertyId, direction: 'descending' } : undefined
  );
  const batch1 = parseBlocks(data1, seenIds);
  allItems.push(...batch1);
  if (opts.onProgress) opts.onProgress(allItems.length, null);

  // Pass 2: oldest first (ascending) — only if we hit the cap (~1000)
  if (batch1.length >= 999 && datePropertyId) {
    const data2 = await fetchBatch({ property: datePropertyId, direction: 'ascending' });
    const batch2 = parseBlocks(data2, seenIds);
    allItems.push(...batch2);
    if (opts.onProgress) opts.onProgress(allItems.length, null);
  }

  // Sort by date descending for display (newest first)
  allItems.sort((a, b) => {
    if (!a.date && !b.date) return 0;
    if (!a.date) return 1;
    if (!b.date) return -1;
    return b.date.localeCompare(a.date);
  });

  return {
    items: allItems,
    allTags: tagOptions,
    allFormats: formatOptions,
    totalRows: allItems.length,
  };
}
