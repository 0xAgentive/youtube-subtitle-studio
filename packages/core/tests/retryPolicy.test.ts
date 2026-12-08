import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isRetryableError,
  shouldRetry,
  computeFullJitterBackoff,
  computeRateLimitCooldown,
  DEFAULT_CONCURRENCY,
  MAX_ATTEMPTS,
} from '../src/retryPolicy.ts';

test('enforces four total attempts maximum (AT-027)', () => {
  assert.equal(MAX_ATTEMPTS, 4);
  assert.equal(shouldRetry(1, 'transient_network'), true);
  assert.equal(shouldRetry(2, 'transient_network'), true);
  assert.equal(shouldRetry(3, 'transient_network'), true);
  assert.equal(shouldRetry(4, 'transient_network'), false); // 4th attempt already reached
  assert.equal(shouldRetry(5, 'transient_network'), false);
});

test('auth, schema, quota and permanent media errors do NOT auto-retry (AT-028)', () => {
  assert.equal(isRetryableError('auth'), false);
  assert.equal(isRetryableError('bot_check'), false);
  assert.equal(isRetryableError('private_video'), false);
  assert.equal(isRetryableError('geo_restricted'), false);
  assert.equal(isRetryableError('age_restricted'), false);
  assert.equal(isRetryableError('unavailable'), false);
  assert.equal(isRetryableError('no_subtitles'), false);
  assert.equal(isRetryableError('schema_or_invalid_url'), false);
  assert.equal(isRetryableError('cancelled'), false);
  assert.equal(isRetryableError('permanent_error'), false);

  // Transient network and rate limit ARE retryable
  assert.equal(isRetryableError('transient_network'), true);
  assert.equal(isRetryableError('rate_limit'), true);
});

test('transient delay honors bounded jitter backoff (AT-028)', () => {
  // Test with fixed random factor = 1.0 (maximum cap)
  const maxDelay1 = computeFullJitterBackoff(1, 1000, 30000, 1.0);
  assert.equal(maxDelay1, 1000);

  const maxDelay2 = computeFullJitterBackoff(2, 1000, 30000, 1.0);
  assert.equal(maxDelay2, 2000);

  const maxDelay3 = computeFullJitterBackoff(3, 1000, 30000, 1.0);
  assert.equal(maxDelay3, 4000);

  // Random factor 0.5
  const halfDelay = computeFullJitterBackoff(2, 1000, 30000, 0.5);
  assert.equal(halfDelay, 1000);
});

test('DEFAULT_CONCURRENCY is 1 and computeRateLimitCooldown scales progressively', () => {
  assert.equal(DEFAULT_CONCURRENCY, 1);
  assert.equal(computeRateLimitCooldown(1, 0), 20_000);
  assert.equal(computeRateLimitCooldown(2, 0), 60_000);
  assert.equal(computeRateLimitCooldown(3, 0), 150_000);
  assert.ok(computeRateLimitCooldown(3, 1) >= 150_000);
});
