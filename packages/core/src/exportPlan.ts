import { type SubtitleCue, renderPlainText, renderVtt, renderSrt, formatTimestamp } from './subtitle/vtt.ts';

export interface VideoExportMetadata {
  videoId: string;
  title: string;
  channelTitle?: string;
  sourceUrl: string;
  languageCode: string;
  captionKind: 'manual' | 'automatic' | 'translated';
  durationSec?: number;
  extractedAt?: string;
}

export interface ExportFileResult {
  format: 'txt' | 'md' | 'json' | 'vtt' | 'srt';
  filename: string;
  content: string;
}

export function renderMarkdown(
  cues: SubtitleCue[],
  metadata: VideoExportMetadata,
  includeTimestamps = false
): string {
  const lines: string[] = [
    `# ${metadata.title}`,
    '',
    `- **Video ID:** ${metadata.videoId}`,
    `- **Channel:** ${metadata.channelTitle ?? 'Unknown'}`,
    `- **Source:** ${metadata.sourceUrl}`,
    `- **Language:** ${metadata.languageCode} (${metadata.captionKind})`,
  ];
  if (metadata.extractedAt) {
    lines.push(`- **Extracted:** ${metadata.extractedAt}`);
  }
  lines.push('', '---', '');

  if (includeTimestamps) {
    for (const cue of cues) {
      lines.push(`**[${formatTimestamp(cue.startMs, 'simple')}]** ${cue.text}`);
    }
  } else {
    for (const cue of cues) {
      lines.push(cue.text);
    }
  }

  return lines.join('\n');
}

export function renderJson(
  cues: SubtitleCue[],
  metadata: VideoExportMetadata,
  includeTimestamps = true
): string {
  const payload = {
    schemaVersion: 1,
    metadata: {
      videoId: metadata.videoId,
      title: metadata.title,
      channel: metadata.channelTitle ?? null,
      sourceUrl: metadata.sourceUrl,
      language: metadata.languageCode,
      captionKind: metadata.captionKind,
      durationSec: metadata.durationSec ?? null,
      extractedAt: metadata.extractedAt ?? new Date().toISOString(),
    },
    cues: cues.map((c) => ({
      startMs: c.startMs,
      endMs: c.endMs,
      timestamp: formatTimestamp(c.startMs, 'simple'),
      text: c.text,
    })),
    plainText: renderPlainText(cues, includeTimestamps),
  };
  return JSON.stringify(payload, null, 2);
}

export function renderCombinedDocument(
  items: Array<{ cues: SubtitleCue[]; metadata: VideoExportMetadata }>,
  format: 'txt' | 'md' | 'json',
  includeTimestamps = false
): string {
  if (format === 'json') {
    const payload = {
      schemaVersion: 1,
      type: 'combined_subtitles',
      generatedAt: new Date().toISOString(),
      itemCount: items.length,
      items: items.map((item) => ({
        metadata: item.metadata,
        cueCount: item.cues.length,
        plainText: renderPlainText(item.cues, includeTimestamps),
        cues: item.cues.map((c) => ({
          startMs: c.startMs,
          endMs: c.endMs,
          timestamp: formatTimestamp(c.startMs, 'simple'),
          text: c.text,
        })),
      })),
    };
    return JSON.stringify(payload, null, 2);
  }

  if (format === 'md') {
    const sections: string[] = [
      '# Сборник субтитров (Combined Subtitles)',
      '',
      `> Сгенерировано: ${new Date().toISOString()}; Всего видео: ${items.length}`,
      '',
      '---',
      '',
    ];
    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      sections.push(
        `## [${idx + 1}] ${item.metadata.title}`,
        '',
        `- **Source:** ${item.metadata.sourceUrl}`,
        `- **Channel:** ${item.metadata.channelTitle ?? 'Unknown'}`,
        `- **Language:** ${item.metadata.languageCode} (${item.metadata.captionKind})`,
        '',
        renderPlainText(item.cues, includeTimestamps),
        '',
        '---',
        ''
      );
    }
    return sections.join('\n');
  }

  // format === 'txt'
  const sections: string[] = [
    '================================================================================',
    `СБОРНИК СУБТИТРОВ / COMBINED SUBTITLES (Всего видео: ${items.length})`,
    '================================================================================',
    '',
  ];
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    sections.push(
      `--- [${idx + 1}/${items.length}] ${item.metadata.title} ---`,
      `Source: ${item.metadata.sourceUrl} | Channel: ${item.metadata.channelTitle ?? 'Unknown'} | Lang: ${item.metadata.languageCode}`,
      '',
      renderPlainText(item.cues, includeTimestamps),
      '',
      ''
    );
  }
  return sections.join('\n');
}

export function generateItemExports(
  cues: SubtitleCue[],
  rawSubtitleContent: string,
  rawExt: 'vtt' | 'srt',
  metadata: VideoExportMetadata,
  formats: Array<'vtt' | 'srt' | 'txt' | 'md' | 'json'>,
  baseFilename: string,
  includeTimestamps = false
): ExportFileResult[] {
  const results: ExportFileResult[] = [];

  for (const fmt of formats) {
    switch (fmt) {
      case 'txt':
        results.push({
          format: 'txt',
          filename: `${baseFilename}.txt`,
          content: renderPlainText(cues, includeTimestamps),
        });
        break;
      case 'md':
        results.push({
          format: 'md',
          filename: `${baseFilename}.md`,
          content: renderMarkdown(cues, metadata, includeTimestamps),
        });
        break;
      case 'json':
        results.push({
          format: 'json',
          filename: `${baseFilename}.json`,
          content: renderJson(cues, metadata, includeTimestamps),
        });
        break;
      case 'vtt':
        results.push({
          format: 'vtt',
          filename: `${baseFilename}.vtt`,
          content: rawExt === 'vtt' ? rawSubtitleContent : renderVtt(cues),
        });
        break;
      case 'srt':
        results.push({
          format: 'srt',
          filename: `${baseFilename}.srt`,
          content: rawExt === 'srt' ? rawSubtitleContent : renderSrt(cues),
        });
        break;
    }
  }

  return results;
}
