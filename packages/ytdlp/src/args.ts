export interface ProbeRequest {
  sourceUrl: string;
  collection: boolean;
  cookiesFile?: string;
  cookiesFromBrowser?: string;
  proxyUrl?: string;
  jsRuntimePath?: string;
}

export interface SubtitleDownloadRequest {
  sourceUrl: string;
  outputDirectory: string;
  languages: string[];
  includeManual: boolean;
  includeAutomatic: boolean;
  subtitleFormat: 'vtt' | 'srt' | 'best';
  cookiesFile?: string;
  cookiesFromBrowser?: string;
  proxyUrl?: string;
  jsRuntimePath?: string;
}

function commonNetworkArgs(request: { cookiesFile?: string; cookiesFromBrowser?: string; proxyUrl?: string; jsRuntimePath?: string }): string[] {
  const args = ['--no-config', '--no-color'];
  if (request.cookiesFromBrowser) {
    args.push('--cookies-from-browser', request.cookiesFromBrowser);
  } else if (request.cookiesFile) {
    args.push('--cookies', request.cookiesFile);
  }
  if (request.proxyUrl) args.push('--proxy', request.proxyUrl);
  if (request.jsRuntimePath) args.push('--js-runtimes', `deno:${request.jsRuntimePath}`);
  return args;
}

export function buildProbeArgs(request: ProbeRequest): string[] {
  const args = [...commonNetworkArgs(request)];
  if (request.collection) {
    args.push('--flat-playlist', '--extractor-args', 'youtubetab:approximate_date', '--dump-json');
  } else {
    args.push('--no-playlist', '--dump-single-json');
  }
  args.push('--skip-download', request.sourceUrl);
  return args;
}

export function buildSubtitleArgs(request: SubtitleDownloadRequest): string[] {
  if (!request.includeManual && !request.includeAutomatic) {
    throw new Error('at_least_one_subtitle_source_required');
  }
  if (!request.languages.length) {
    throw new Error('at_least_one_language_required');
  }
  const args = [
    ...commonNetworkArgs(request),
    '--ignore-errors',
    '--skip-download',
    '--no-playlist',
    '--newline',
    '--sleep-requests',
    '1',
    '--sleep-subtitles',
    '2',
    '--sub-langs',
    request.languages.join(','),
    '--sub-format',
    request.subtitleFormat,
    '--paths',
    `home:${request.outputDirectory}`,
    '--output',
    '%(id)s.%(ext)s',
  ];
  if (request.includeManual) args.push('--write-subs');
  if (request.includeAutomatic) args.push('--write-auto-subs');
  args.push(request.sourceUrl);
  return args;
}
