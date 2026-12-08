import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndSortVideos, type DiscoveredVideo } from '../src/selection.ts';

test('search/filter/sort/range/limit selection yields deterministic ordered IDs (AT-008)', () => {
  const videos: DiscoveredVideo[] = [
    { videoId: 'vid1', title: 'JavaScript Tutorial', sourceIndex: 0, viewCount: 1000, durationSec: 300, uploadDate: '2025-01-01' },
    { videoId: 'vid2', title: 'Python Basics', sourceIndex: 1, viewCount: 5000, durationSec: 600, uploadDate: '2025-02-01' },
    { videoId: 'vid3', title: 'TypeScript Advanced', sourceIndex: 2, viewCount: 2000, durationSec: 900, uploadDate: '2025-03-01' },
    { videoId: 'vid4', title: 'Go Concurrency', sourceIndex: 3, viewCount: 8000, durationSec: 120, uploadDate: '2025-04-01' },
  ];

  // Search filter
  const searchRes = filterAndSortVideos(videos, { searchQuery: 'script' });
  assert.deepEqual(searchRes.map((v) => v.videoId), ['vid1', 'vid3']);

  // Sort by views desc
  const viewsRes = filterAndSortVideos(videos, { sortBy: 'views_desc' });
  assert.deepEqual(viewsRes.map((v) => v.videoId), ['vid4', 'vid2', 'vid3', 'vid1']);

  // Limit
  const limitRes = filterAndSortVideos(videos, { sortBy: 'views_desc', limit: 2 });
  assert.deepEqual(limitRes.map((v) => v.videoId), ['vid4', 'vid2']);
});

test('a <=60s non-Short is not automatically excluded (AT-010)', () => {
  const videos: DiscoveredVideo[] = [
    { videoId: 'short_clip', title: 'Real Short', sourceIndex: 0, durationSec: 45, isShort: true },
    { videoId: 'regular_short_vid', title: 'Regular Video 45s', sourceIndex: 1, durationSec: 45, isShort: false },
    { videoId: 'uncertain_vid', title: 'Uncertain Video', sourceIndex: 2, durationSec: 30, isShort: 'unknown' },
  ];

  // Default 'all' does not exclude any
  const all = filterAndSortVideos(videos, { shortsFilter: 'all' });
  assert.equal(all.length, 3);

  // 'exclude_shorts' only excludes explicitly verified isShort === true!
  // It MUST NOT exclude regular_short_vid or uncertain_vid
  const exclude = filterAndSortVideos(videos, { shortsFilter: 'exclude_shorts' });
  assert.deepEqual(exclude.map((v) => v.videoId), ['regular_short_vid', 'uncertain_vid']);
});
