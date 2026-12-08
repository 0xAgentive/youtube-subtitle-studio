export interface SubtitleCue {
  startMs: number;
  endMs: number;
  text: string;
  identifier?: string;
}

export function parseTimestamp(value: string): number {
  const parts = value.trim().replace(',', '.').split(':');
  if (parts.length < 2 || parts.length > 3) throw new Error(`invalid_timestamp:${value}`);
  const seconds = Number(parts.at(-1));
  const minutes = Number(parts.at(-2));
  const hours = parts.length === 3 ? Number(parts[0]) : 0;
  if (![hours, minutes, seconds].every(Number.isFinite)) throw new Error(`invalid_timestamp:${value}`);
  return Math.round(((hours * 60 + minutes) * 60 + seconds) * 1000);
}

export function formatTimestamp(ms: number, format: 'vtt' | 'srt' | 'simple' = 'simple'): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const millis = Math.max(0, ms % 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number, z = 2) => n.toString().padStart(z, '0');

  if (format === 'vtt') {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}.${pad(millis, 3)}`;
  }
  if (format === 'srt') {
    return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(millis, 3)}`;
  }
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

export function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gu, ' ')
    .replace(/&amp;/gu, '&')
    .replace(/&lt;/gu, '<')
    .replace(/&gt;/gu, '>')
    .replace(/&quot;/gu, '"')
    .replace(/&#39;/gu, "'");
}

export function cleanCueText(value: string): string {
  return decodeEntities(
    value
      .replace(/<\/?(?:c(?:\.[^>]*)?|v(?:\s+[^>]*)?|lang(?:\s+[^>]*)?|i|b|u|ruby|rt)[^>]*>/giu, '')
      .replace(/<[^>]+>/gu, '')
  )
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function parseVtt(input: string): SubtitleCue[] {
  const normalized = input.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
  const blocks = normalized.split(/\n{2,}/u);
  const cues: SubtitleCue[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (!lines.length || lines[0].startsWith('WEBVTT') || lines[0].startsWith('NOTE')) continue;
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex < 0) continue;
    const [rawStart, rawEndWithSettings] = lines[timingIndex].split('-->').map((part) => part.trim());
    const rawEnd = rawEndWithSettings.split(/\s+/u)[0];
    try {
      const text = cleanCueText(lines.slice(timingIndex + 1).join('\n'));
      if (!text) continue;
      cues.push({
        startMs: parseTimestamp(rawStart),
        endMs: parseTimestamp(rawEnd),
        text,
        identifier: timingIndex > 0 ? lines[0].trim() : undefined,
      });
    } catch {
      continue;
    }
  }
  return cues.filter((cue) => cue.endMs >= cue.startMs).sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
}

export interface NormalizeOptions {
  preserveSoundCues: boolean;
  overlapToleranceMs: number;
}

const DEFAULT_OPTIONS: NormalizeOptions = { preserveSoundCues: true, overlapToleranceMs: 350 };

function normalizedText(value: string): string {
  return value.normalize('NFKC').toLocaleLowerCase('en-US').replace(/\s+/gu, ' ').trim();
}

export function normalizeCues(cues: SubtitleCue[], options: Partial<NormalizeOptions> = {}): SubtitleCue[] {
  const config = { ...DEFAULT_OPTIONS, ...options };
  const output: SubtitleCue[] = [];

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const text = cue.text.trim();
    if (!text) continue;
    if (!config.preserveSoundCues && /^\s*[[\(].*[\])]\s*$/u.test(text)) continue;

    const previous = output.at(-1);

    // If cue is ultra-short (≤10ms flash cue) and temporally overlaps, check if it's redundant
    const isFlash = cue.endMs - cue.startMs <= 10;
    if (isFlash && previous && cue.startMs <= previous.endMs + config.overlapToleranceMs) {
      const prevNorm = normalizedText(previous.text);
      const curNorm = normalizedText(text);
      if (prevNorm === curNorm || prevNorm.endsWith(curNorm)) {
        previous.endMs = Math.max(previous.endMs, cue.endMs);
        continue;
      }
    }

    if (!previous) {
      output.push({ ...cue, text });
      continue;
    }

    const prevNorm = normalizedText(previous.text);
    const curNorm = normalizedText(text);

    // Only deduplicate if cues are temporally adjacent or overlapping
    const isTemporallyAdjacent = cue.startMs <= previous.endMs + config.overlapToleranceMs;

    if (isTemporallyAdjacent) {
      // 1. Exact duplicate during overlap
      if (prevNorm === curNorm) {
        previous.endMs = Math.max(previous.endMs, cue.endMs);
        continue;
      }

      // 2. Progressive: current starts with previous during overlap → replace previous text
      if (curNorm.startsWith(prevNorm)) {
        previous.text = text;
        previous.endMs = Math.max(previous.endMs, cue.endMs);
        continue;
      }

      // 3. Whole-word token overlap between suffix of previous and prefix of current
      const prevWords = previous.text.trim().split(/\s+/u);
      const curWords = text.trim().split(/\s+/u);
      const overlapWordCount = findWordOverlap(prevWords, curWords);

      if (overlapWordCount > 0) {
        const remainingWords = curWords.slice(overlapWordCount);
        if (remainingWords.length > 0) {
          const newPortion = remainingWords.join(' ');
          output.push({ ...cue, text: newPortion });
        } else {
          previous.endMs = Math.max(previous.endMs, cue.endMs);
        }
        continue;
      }
    }

    output.push({ ...cue, text });
  }

  return output;
}

/**
 * Find number of whole words at end of `prevWords` that match start of `curWords`.
 */
function findWordOverlap(prevWords: string[], curWords: string[]): number {
  const maxLen = Math.min(prevWords.length, curWords.length);
  let best = 0;
  for (let len = 1; len <= maxLen; len++) {
    const prevSlice = prevWords.slice(-len);
    const curSlice = curWords.slice(0, len);
    let match = true;
    for (let i = 0; i < len; i++) {
      if (normalizedText(prevSlice[i]) !== normalizedText(curSlice[i])) {
        match = false;
        break;
      }
    }
    if (match) {
      best = len;
    }
  }
  return best;
}

export function renderPlainText(cues: SubtitleCue[], includeTimestamps = false): string {
  return cues
    .map((cue) => (includeTimestamps ? `[${formatTimestamp(cue.startMs, 'simple')}] ${cue.text}` : cue.text))
    .join('\n')
    .trim();
}

export function renderVtt(cues: SubtitleCue[]): string {
  const lines = ['WEBVTT', ''];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    lines.push(
      `${i + 1}`,
      `${formatTimestamp(cue.startMs, 'vtt')} --> ${formatTimestamp(cue.endMs, 'vtt')}`,
      cue.text,
      ''
    );
  }
  return lines.join('\n');
}

export function renderSrt(cues: SubtitleCue[]): string {
  const lines: string[] = [];
  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    lines.push(
      `${i + 1}`,
      `${formatTimestamp(cue.startMs, 'srt')} --> ${formatTimestamp(cue.endMs, 'srt')}`,
      cue.text,
      ''
    );
  }
  return lines.join('\n');
}
