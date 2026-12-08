export type ErrorCode =
  | 'AUTH_REQUIRED'
  | 'BOT_CHECK'
  | 'RATE_LIMITED'
  | 'GEO_RESTRICTED'
  | 'VIDEO_UNAVAILABLE'
  | 'NO_SUBTITLES'
  | 'NETWORK'
  | 'FILESYSTEM'
  | 'DEPENDENCY_MISSING'
  | 'INVALID_SOURCE'
  | 'TIMEOUT'
  | 'PARSE_FAILED'
  | 'CANCELLED'
  | 'UNKNOWN';

export interface ClassifiedError {
  code: ErrorCode;
  retryable: boolean;
  userMessageKey: string;
}

export function classifyYtDlpError(raw: string): ClassifiedError {
  const value = raw.toLocaleLowerCase('en-US');
  if (value.includes('login required') || value.includes('sign in to confirm your age') || value.includes('private video')) {
    return { code: 'AUTH_REQUIRED', retryable: false, userMessageKey: 'error.auth_required' };
  }
  if (value.includes('sign in to confirm') || value.includes('not a bot') || value.includes('bot check')) {
    return { code: 'BOT_CHECK', retryable: false, userMessageKey: 'error.bot_check' };
  }
  if (
    value.includes('too many requests') ||
    value.includes('http error 429') ||
    value.includes('http error 403')
  ) {
    return { code: 'RATE_LIMITED', retryable: true, userMessageKey: 'error.rate_limited' };
  }
  if (value.includes('available in your country') || value.includes('geo-restricted') || value.includes('blocked in your country') || value.includes('country restriction')) {
    return { code: 'GEO_RESTRICTED', retryable: false, userMessageKey: 'error.geo_restricted' };
  }
  if (
    value.includes('video unavailable') ||
    value.includes('has been removed') ||
    value.includes('account associated with this video has been terminated') ||
    value.includes('this video is private')
  ) {
    return { code: 'VIDEO_UNAVAILABLE', retryable: false, userMessageKey: 'error.video_unavailable' };
  }
  if (
    value.includes('no subtitles') ||
    value.includes('requested subtitles are not available') ||
    value.includes('there are no subtitles') ||
    value.includes('has no automatic captions')
  ) {
    return { code: 'NO_SUBTITLES', retryable: false, userMessageKey: 'error.no_subtitles' };
  }
  if (
    value.includes('unable to download webpage') ||
    value.includes('timed out') ||
    value.includes('temporary failure') ||
    value.includes('network is unreachable') ||
    value.includes('connection reset') ||
    value.includes('econnreset') ||
    value.includes('etimedout') ||
    value.includes('socket hang up') ||
    value.includes('ssl') ||
    value.includes('tls')
  ) {
    return { code: 'NETWORK', retryable: true, userMessageKey: 'error.network' };
  }
  if (value.includes('no such file or directory') && (value.includes('yt-dlp') || value.includes('deno'))) {
    return { code: 'DEPENDENCY_MISSING', retryable: false, userMessageKey: 'error.dependency_missing' };
  }
  if (value.includes('permission denied') || value.includes('disk full') || value.includes('no space left')) {
    return { code: 'FILESYSTEM', retryable: false, userMessageKey: 'error.filesystem' };
  }
  if (
    value.includes('unsupported url') ||
    value.includes('invalid url') ||
    value.includes('incomplete youtube id') ||
    value.includes('youtube:truncated_id') ||
    value.includes('looks truncated')
  ) {
    return { code: 'INVALID_SOURCE', retryable: false, userMessageKey: 'error.invalid_source' };
  }
  if (value.includes('cancelled') || value.includes('canceled') || value.includes('aborted')) {
    return { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' };
  }
  return { code: 'UNKNOWN', retryable: false, userMessageKey: 'error.unknown' };
}
