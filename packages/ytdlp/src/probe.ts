import { buildProbeArgs, type ProbeRequest } from './args.ts';
import { runYtDlp } from './runner.ts';
import { parseProbeJsonLine } from './progress.ts';
import type { DiscoveredVideo } from '@subtitle-studio/core';

export interface ProbeOptions {
  executablePath: string;
  signal?: AbortSignal;
  onItemDiscovered?: (item: DiscoveredVideo) => void;
  jsRuntimePath?: string;
  cookiesFile?: string;
  cookiesFromBrowser?: string;
  proxyUrl?: string;
}

export async function probeYouTubeSource(
  sourceUrl: string,
  isCollection: boolean,
  options: ProbeOptions
): Promise<{ items: DiscoveredVideo[]; warnings: string[] }> {
  const req: ProbeRequest = {
    sourceUrl,
    collection: isCollection,
    cookiesFile: options.cookiesFile,
    cookiesFromBrowser: options.cookiesFromBrowser,
    proxyUrl: options.proxyUrl,
    jsRuntimePath: options.jsRuntimePath,
  };

  const args = buildProbeArgs(req);
  const items: DiscoveredVideo[] = [];
  const warnings: string[] = [];
  let sourceIndex = 0;

  const result = await runYtDlp(options.executablePath, args, {
    signal: options.signal,
    onStdoutLine: (line) => {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('{')) return;
      try {
        const probed = parseProbeJsonLine(trimmed);
        const item: DiscoveredVideo = {
          videoId: probed.id,
          title: probed.title,
          channelTitle: probed.channel || undefined,
          durationSec: probed.durationSeconds || undefined,
          uploadDate: probed.uploadDate || undefined,
          viewCount: probed.viewCount || undefined,
          sourceIndex: sourceIndex++,
          isShort: probed.isShort,
          playlistTitle: probed.playlistTitle || undefined,
          playlistId: probed.playlistId || undefined,
          thumbnailUrl: probed.thumbnailUrl || undefined,
        };
        items.push(item);
        if (options.onItemDiscovered) options.onItemDiscovered(item);
      } catch (err) {
        warnings.push(`failed_to_parse_probe_line: ${(err as Error).message}`);
      }
    },
    onStderrLine: (line) => {
      if (line.includes('WARNING:')) {
        warnings.push(line.trim());
      }
    },
  });

  if (result.exitCode !== 0 && items.length === 0) {
    throw new Error(result.error?.userMessageKey ?? (result.stderr || 'probe_failed'));
  }

  return { items, warnings };
}
