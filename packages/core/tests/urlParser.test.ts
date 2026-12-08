import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSourceList, parseYouTubeSource } from '../src/urlParser.ts';

test('parses standard and short video URLs to one canonical video (AT-002)', () => {
  for (const url of [
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=3',
    'https://youtu.be/dQw4w9WgXcQ?si=x',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ',
    'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/embed/dQw4w9WgXcQ',
    'https://www.youtube.com/live/dQw4w9WgXcQ',
  ]) {
    const result = parseYouTubeSource(url);
    assert.equal(result.valid, true);
    assert.equal(result.kind, 'video');
    assert.equal(result.videoId, 'dQw4w9WgXcQ');
    assert.equal(result.canonicalUrl, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  }
});

test('prefers playlist identity when a watch URL includes a list (AT-002, AT-003)', () => {
  const result = parseYouTubeSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1234567890ABCDE');
  assert.equal(result.kind, 'playlist');
  assert.equal(result.videoId, 'dQw4w9WgXcQ');
  assert.equal(result.playlistId, 'PL1234567890ABCDE');
});

test('parses handle, channel ID, custom and user channel forms (AT-003)', () => {
  const urls = [
    'https://www.youtube.com/@OpenAI/videos',
    'https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw',
    'https://www.youtube.com/c/Example/videos',
    'https://www.youtube.com/user/Example',
  ];
  for (const url of urls) {
    const res = parseYouTubeSource(url);
    assert.equal(res.kind, 'channel');
    assert.equal(res.valid, true);
  }
});

test('rejects lookalike hosts and deduplicates canonical inputs (AT-002)', () => {
  assert.equal(parseYouTubeSource('https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ').valid, false);
  assert.equal(parseYouTubeSource('https://attacker-youtube.com/watch?v=dQw4w9WgXcQ').valid, false);
  assert.equal(parseYouTubeSource('javascript:alert(1)').valid, false);

  const items = parseSourceList('https://youtu.be/dQw4w9WgXcQ\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(items.length, 1);
});

test('preserves channel tabs (/streams, /videos, /shorts, /podcasts) and does not merge them into one source', () => {
  const streams = parseYouTubeSource('https://www.youtube.com/@examplechannel/streams');
  const videos = parseYouTubeSource('https://www.youtube.com/@examplechannel/videos');
  const featured = parseYouTubeSource('https://www.youtube.com/@examplechannel/featured');

  assert.equal(streams.canonicalUrl, 'https://www.youtube.com/@examplechannel/streams');
  assert.equal(videos.canonicalUrl, 'https://www.youtube.com/@examplechannel/videos');
  assert.equal(featured.canonicalUrl, 'https://www.youtube.com/@examplechannel');

  const combined = parseSourceList(
    'https://www.youtube.com/@examplechannel/streams\nhttps://www.youtube.com/@examplechannel/videos'
  );
  assert.equal(combined.length, 2);
});
