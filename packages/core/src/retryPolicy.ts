export const MAX_ATTEMPTS = 4;
export const DEFAULT_CONCURRENCY = 1;
export const MIN_CONCURRENCY = 1;
export const MAX_CONCURRENCY = 4;
export const MAX_CONSECUTIVE_RATE_LIMITS = 4;
export const RATE_LIMIT_COOLDOWN_TIERS_MS = [20_000, 60_000, 150_000] as const;

export type ErrorClass =
  | 'transient_network'
  | 'rate_limit'
  | 'auth'
  | 'bot_check'
  | 'private_video'
  | 'geo_restricted'
  | 'age_restricted'
  | 'unavailable'
  | 'no_subtitles'
  | 'disk_or_permission'
  | 'schema_or_invalid_url'
  | 'cancelled'
  | 'permanent_error';

export function isRetryableError(errorClass: ErrorClass): boolean {
  switch (errorClass) {
    case 'transient_network':
    case 'rate_limit':
      return true;
    case 'auth':
    case 'bot_check':
    case 'private_video':
    case 'geo_restricted':
    case 'age_restricted':
    case 'unavailable':
    case 'no_subtitles':
    case 'disk_or_permission':
    case 'schema_or_invalid_url':
    case 'cancelled':
    case 'permanent_error':
    default:
      return false;
  }
}

export function shouldRetry(attempt: number, errorClass: ErrorClass): boolean {
  if (attempt >= MAX_ATTEMPTS) return false;
  return isRetryableError(errorClass);
}

export function computeFullJitterBackoff(
  attempt: number,
  baseMs = 1000,
  maxMs = 30000,
  randomFloat = Math.random()
): number {
  if (attempt <= 0) return 0;
  const expCap = Math.min(maxMs, baseMs * Math.pow(2, attempt - 1));
  const clampedRandom = Math.max(0, Math.min(1, randomFloat));
  return Math.round(clampedRandom * expCap);
}

export function computeRateLimitCooldown(
  consecutiveRateLimits: number,
  randomFloat = Math.random()
): number {
  const idx = Math.max(0, Math.min(RATE_LIMIT_COOLDOWN_TIERS_MS.length - 1, consecutiveRateLimits - 1));
  const floorMs = RATE_LIMIT_COOLDOWN_TIERS_MS[idx];
  const jitterMs = Math.round(Math.max(0, Math.min(1, randomFloat)) * Math.min(20_000, floorMs * 0.25));
  return floorMs + jitterMs;
}
