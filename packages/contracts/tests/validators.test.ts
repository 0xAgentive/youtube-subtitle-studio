import test from 'node:test';
import assert from 'node:assert/strict';
import {
  validateDiscoverSourcesRequest,
  validateStartJobRequest,
  validateJobControlRequest,
  validateSafeUrlForBrowser,
  ValidationError,
} from '../src/validators.ts';

test('rejects missing keys, wrong types and extra keys (fail-closed) in DiscoverSourcesRequest', () => {
  // Missing rawInput
  assert.throws(() => validateDiscoverSourcesRequest({}), ValidationError);
  // Wrong type
  assert.throws(() => validateDiscoverSourcesRequest({ rawInput: 12345 }), ValidationError);
  // Extra key (fail-closed!)
  assert.throws(() => validateDiscoverSourcesRequest({ rawInput: 'test', extraKey: true }), /unexpected_extra_key/u);

  // Valid
  const valid = validateDiscoverSourcesRequest({ rawInput: 'https://youtube.com/watch?v=123' });
  assert.equal(valid.rawInput, 'https://youtube.com/watch?v=123');
});

test('rejects path traversal, empty video list, invalid enums and extra keys in StartJobRequest (AT-042..AT-044)', () => {
  const baseValid = {
    sourceUrls: ['https://www.youtube.com/watch?v=dQw4w9WgXcQ'],
    selectedVideoIds: ['dQw4w9WgXcQ'],
    selectionOrder: ['dQw4w9WgXcQ'],
    languagePriority: ['ru', 'en'],
    manualPolicy: 'prefer',
    automaticPolicy: 'fallback',
    translationFallback: { enabled: false, targetLanguage: null },
    formats: ['txt', 'md'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    outputDirectory: 'C:/Users/Admin/Documents/Subtitles',
  };

  // Valid pass
  const valid = validateStartJobRequest(baseValid);
  assert.equal(valid.selectedVideoIds[0], 'dQw4w9WgXcQ');

  // Valid pass with optional sync baseline
  const validWithBaseline = validateStartJobRequest({
    ...baseValid,
    baselineVideoIds: ['dQw4w9WgXcQ', 'oldVideo123'],
    syncCutoffDate: '2026-12-06',
  });
  assert.deepEqual(validWithBaseline.baselineVideoIds, ['dQw4w9WgXcQ', 'oldVideo123']);
  assert.equal(validWithBaseline.syncCutoffDate, '2026-12-06');

  // Extra key (fail-closed!)
  assert.throws(() => validateStartJobRequest({ ...baseValid, maliciousOption: true }), /unexpected_extra_key/u);

  // Path traversal in outputDirectory
  assert.throws(() => validateStartJobRequest({ ...baseValid, outputDirectory: '../../etc/passwd' }), /outputDirectory_contains_invalid_traversal/u);

  // Empty selectedVideoIds
  assert.throws(() => validateStartJobRequest({ ...baseValid, selectedVideoIds: [] }), /selectedVideoIds_must_be_non_empty_array/u);

  // Invalid enum in manualPolicy
  assert.throws(() => validateStartJobRequest({ ...baseValid, manualPolicy: 'invalid_policy' }), /invalid_manual_policy/u);

  // Invalid format
  assert.throws(() => validateStartJobRequest({ ...baseValid, formats: ['exe'] }), /invalid_format/u);
});

test('validates JobControlRequest revision and jobId', () => {
  assert.throws(() => validateJobControlRequest({ jobId: '', taskRevision: 0 }), /jobId_must_be_non_empty_string/u);
  assert.throws(() => validateJobControlRequest({ jobId: 'j1', taskRevision: -1 }), /taskRevision_must_be_non_negative_integer/u);
  assert.throws(() => validateJobControlRequest({ jobId: 'j1', taskRevision: 1, extra: 1 }), /unexpected_extra_key/u);

  const ok = validateJobControlRequest({ jobId: 'j1', taskRevision: 2 });
  assert.equal(ok.jobId, 'j1');
  assert.equal(ok.taskRevision, 2);
});

test('validates safe YouTube URL allowlist for external browser (AT-043)', () => {
  assert.equal(validateSafeUrlForBrowser('https://www.youtube.com/watch?v=123'), true);
  assert.equal(validateSafeUrlForBrowser('https://youtu.be/123'), true);
  assert.equal(validateSafeUrlForBrowser('https://malicious-site.com'), false);
  assert.equal(validateSafeUrlForBrowser('javascript:alert(1)'), false);
  assert.equal(validateSafeUrlForBrowser('file:///C:/Windows/System32/calc.exe'), false);
});
