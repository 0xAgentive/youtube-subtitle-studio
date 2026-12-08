import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProbeArgs, buildSubtitleArgs } from '../src/args.ts';
import { classifyYtDlpError } from '../src/errors.ts';
import { parseProbeJsonLine } from '../src/progress.ts';
import { assertSafeArgs } from '../src/runner.ts';

test('builds deterministic argument arrays without a shell (AT-015, AT-044)', () => {
  const args = buildSubtitleArgs({
    sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    outputDirectory: 'C:/out',
    languages: ['ru', 'en'],
    includeManual: true,
    includeAutomatic: true,
    subtitleFormat: 'vtt',
  });
  assert.deepEqual(args.slice(0, 2), ['--no-config', '--no-color']);
  assert.ok(args.includes('--write-subs'));
  assert.ok(args.includes('--write-auto-subs'));
  assert.ok(args.includes('--skip-download'));
  assert.ok(args.includes('--sleep-requests'));
  assert.ok(args.includes('--sleep-subtitles'));
  assert.equal(args.at(-1), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(args.some((value) => value.includes(';')), false);
  assertSafeArgs(args);
});

test('probe collection uses flat JSON lines while direct video uses single JSON (AT-005, AT-006)', () => {
  const playlistArgs = buildProbeArgs({ sourceUrl: 'https://www.youtube.com/playlist?list=PL123', collection: true });
  assert.ok(playlistArgs.includes('--flat-playlist'));
  assert.ok(playlistArgs.includes('youtubetab:approximate_date'));
  assert.ok(playlistArgs.includes('--dump-json'));
  assert.ok(playlistArgs.includes('--skip-download'));
  assertSafeArgs(playlistArgs);

  const videoArgs = buildProbeArgs({ sourceUrl: 'https://youtu.be/dQw4w9WgXcQ', collection: false });
  assert.ok(videoArgs.includes('--dump-single-json'));
  assert.ok(videoArgs.includes('--no-playlist'));
  assertSafeArgs(videoArgs);
});

test('classifies actionable errors and retryability (AT-013, AT-014, AT-028..AT-030)', () => {
  assert.deepEqual(classifyYtDlpError('ERROR: HTTP Error 429: Too Many Requests').code, 'RATE_LIMITED');
  assert.equal(classifyYtDlpError('ERROR: HTTP Error 429: Too Many Requests').retryable, true);

  assert.deepEqual(classifyYtDlpError('Sign in to confirm you are not a bot').code, 'BOT_CHECK');
  assert.equal(classifyYtDlpError('Sign in to confirm you are not a bot').retryable, false);

  assert.deepEqual(classifyYtDlpError('Sign in to confirm your age').code, 'AUTH_REQUIRED');
  assert.equal(classifyYtDlpError('Sign in to confirm your age').retryable, false);

  assert.deepEqual(classifyYtDlpError('This video is not available in your country').code, 'GEO_RESTRICTED');
  assert.equal(classifyYtDlpError('This video is not available in your country').retryable, false);

  assert.deepEqual(classifyYtDlpError('Video unavailable. This video has been removed').code, 'VIDEO_UNAVAILABLE');
  assert.equal(classifyYtDlpError('Video unavailable. This video has been removed').retryable, false);

  assert.deepEqual(classifyYtDlpError('There are no subtitles for requested language').code, 'NO_SUBTITLES');
  assert.equal(classifyYtDlpError('There are no subtitles for requested language').retryable, false);

  assert.deepEqual(classifyYtDlpError('Unable to download webpage: timed out').code, 'NETWORK');
  assert.equal(classifyYtDlpError('Unable to download webpage: timed out').retryable, true);

  const truncated = classifyYtDlpError('ERROR: [youtube:truncated_id] ZEWd2YV4Q: Incomplete YouTube ID ZEWd2YV4Q. URL https://www.youtube.com/watch?v=ZEWd2YV4Q looks truncated.');
  assert.equal(truncated.code, 'INVALID_SOURCE');
  assert.equal(truncated.retryable, false);
  assert.equal(truncated.userMessageKey, 'error.invalid_source');
});

test('parses a probe JSON line into a narrow domain object (AT-005)', () => {
  const item = parseProbeJsonLine('{"id":"dQw4w9WgXcQ","title":"Example","duration":120,"view_count":5000,"upload_date":"20261205","playlist_channel":"FallbackChannel","playlist_id":"UCR8cNE9Qyz2ZgpfFQrKZ8UQ","playlist_title":"FallbackChannel - Live"}');
  assert.equal(item.id, 'dQw4w9WgXcQ');
  assert.equal(item.title, 'Example');
  assert.equal(item.durationSeconds, 120);
  assert.equal(item.viewCount, 5000);
  assert.equal(item.uploadDate, '2026-12-05');
  assert.equal(item.channel, 'FallbackChannel');
  assert.equal(item.playlistTitle, 'FallbackChannel');

  const realPlaylist = parseProbeJsonLine('{"id":"abc12345678","title":"Ep1","playlist_id":"PL1234567890ABCDE","playlist_title":"My Course - Videos"}');
  assert.equal(realPlaylist.playlistTitle, 'My Course - Videos');
});

test('assertSafeArgs prevents video or audio downloads (AT-010, AT-015)', () => {
  assert.throws(() => assertSafeArgs(['--no-config', '--no-color', '-f', 'bestvideo']), /video_or_audio_download_forbidden/u);
  assert.throws(() => assertSafeArgs(['--no-config', '--no-color', '--extract-audio']), /video_or_audio_download_forbidden/u);
  assert.throws(() => assertSafeArgs(['--format', 'mp4']), /args_must_start_with_no_config/u);
});
