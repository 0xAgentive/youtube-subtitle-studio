import test from 'node:test';
import assert from 'node:assert/strict';
import { filterNewDiscoveredVideos } from '../src/playlistSync.ts';

test('filterNewDiscoveredVideos excludes unselected old videos in baselineVideoIds and returns only new uploads', () => {
  const result = filterNewDiscoveredVideos({
    candidates: [
      { videoId: 'new12345678', title: 'New Video', uploadDate: '2026-12-07' },
      { videoId: 'selected111', title: 'Already Downloaded', uploadDate: '2026-12-05' },
      { videoId: 'skipped2222', title: 'Old Unselected Video', uploadDate: '2026-11-20' },
    ],
    existingVideoIds: new Set(['selected111']),
    baselineVideoIds: ['selected111', 'skipped2222'],
    syncCutoffDate: '2026-12-05',
  });

  assert.deepEqual(
    result.newVideos.map((v) => v.videoId),
    ['new12345678']
  );
  assert.ok(result.updatedBaselineVideoIds.includes('new12345678'));
  assert.ok(result.updatedBaselineVideoIds.includes('skipped2222'));
  assert.equal(result.nextCutoffDate, '2026-12-07');
});

test('filterNewDiscoveredVideos uses fallbackJobDateIso for legacy jobs without baselineVideoIds', () => {
  const result = filterNewDiscoveredVideos({
    candidates: [
      { videoId: 'brandNew999', title: 'Brand New', uploadDate: '20261207' },
      { videoId: 'downloaded1', title: 'Done', uploadDate: '20261204' },
      { videoId: 'oldSkipped1', title: 'Old Unselected', uploadDate: '20261015' },
    ],
    existingVideoIds: new Set(['downloaded1']),
    baselineVideoIds: undefined,
    syncCutoffDate: null,
    fallbackJobDateIso: '2026-12-06T14:00:00.000Z',
  });

  assert.equal(result.cutoffDateUsed, '2026-12-06');
  assert.deepEqual(
    result.newVideos.map((v) => v.videoId),
    ['brandNew999']
  );
});
