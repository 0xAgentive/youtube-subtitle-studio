import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSourceId,
  computeJobSpecIdempotencyKey,
  canonicalJsonString,
  computeArtifactId,
} from '../src/idempotency.ts';

test('source ID is deterministic across URL case and whitespace (AT-060)', () => {
  const id1 = computeSourceId('video', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  const id2 = computeSourceId('VIDEO', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ   ');
  assert.equal(id1, id2);
});

test('jobSpec hash is stable regardless of key order and ignores ephemeral timestamps (AT-060)', () => {
  const specA = {
    outputDirectory: 'C:/Subtitles',
    formats: ['txt', 'json'],
    sourceUrls: ['https://www.youtube.com/watch?v=123'],
    createdAt: '2026-09-08T10:00:00Z',
  };

  const specB = {
    sourceUrls: ['https://www.youtube.com/watch?v=123'],
    formats: ['txt', 'json'],
    outputDirectory: 'C:/Subtitles',
    createdAt: '2026-09-08T18:30:00Z', // Different timestamp
  };

  assert.equal(computeJobSpecIdempotencyKey(specA), computeJobSpecIdempotencyKey(specB));
});

test('artifact ID hashes raw bytes accurately', () => {
  const hash = computeArtifactId('WEBVTT\n1\n00:00:00.000 --> 00:00:01.000\nHello');
  assert.match(hash, /^[a-f0-9]{64}$/u);
});
