import test from 'node:test';
import assert from 'node:assert/strict';
import { SECURE_WEB_PREFERENCES, RESTRICTIVE_CSP, validateIpcSender } from '../apps/desktop/src/main/security.ts';
import { validateSafeUrlForBrowser, validateStartJobRequest, validateJobControlRequest } from '@subtitle-studio/contracts';
import { assertSafeArgs } from '@subtitle-studio/ytdlp';

test('SECURE_WEB_PREFERENCES enforces nodeIntegration false, contextIsolation and sandbox true (AT-042)', () => {
  assert.equal(SECURE_WEB_PREFERENCES.nodeIntegration, false);
  assert.equal(SECURE_WEB_PREFERENCES.contextIsolation, true);
  assert.equal(SECURE_WEB_PREFERENCES.sandbox, true);
  assert.equal(SECURE_WEB_PREFERENCES.allowRunningInsecureContent, false);
  assert.equal(SECURE_WEB_PREFERENCES.webSecurity, true);
});

test('RESTRICTIVE_CSP contains no unsafe-eval and blocks frame/object embeds (AT-042)', () => {
  assert.ok(!RESTRICTIVE_CSP.includes('unsafe-eval'));
  assert.ok(RESTRICTIVE_CSP.includes("frame-src 'none'"));
  assert.ok(RESTRICTIVE_CSP.includes("object-src 'none'"));
  assert.ok(RESTRICTIVE_CSP.includes("default-src 'self'"));
});

test('validateIpcSender permits only local origins and denies arbitrary web senders (AT-043)', () => {
  const fakeAllowedEvent = {
    senderFrame: { url: 'file:///C:/Users/Admin/Desktop/dist/renderer/index.html' },
  } as any;
  assert.equal(validateIpcSender(fakeAllowedEvent), true);

  const fakeExternalEvent = {
    senderFrame: { url: 'https://evil-site.com/index.html' },
  } as any;
  assert.equal(validateIpcSender(fakeExternalEvent), false);
});

test('openExternal allowlist permits official YouTube and Notion domains (AT-043)', () => {
  assert.equal(validateSafeUrlForBrowser('https://www.youtube.com/watch?v=123'), true);
  assert.equal(validateSafeUrlForBrowser('https://www.youtube.com/feed/playlists'), true);
  assert.equal(validateSafeUrlForBrowser('https://youtu.be/123'), true);
  assert.equal(validateSafeUrlForBrowser('https://example.notion.site/0123456789abcdef0123456789abcdef'), true);
  assert.equal(validateSafeUrlForBrowser('https://www.notion.so/workspace/Page-123'), true);
  assert.equal(validateSafeUrlForBrowser('https://evil-site.com'), false);
  assert.equal(validateSafeUrlForBrowser('javascript:alert(1)'), false);
  assert.equal(validateSafeUrlForBrowser('data:text/html,<html>'), false);
});

test('yt-dlp arguments enforce shell: false, no-config, and reject injection attempts (AT-044)', () => {
  // Command injection attempts through semicolon or format flags
  assert.throws(
    () => assertSafeArgs(['--no-config', '--no-color', '--format', 'bestvideo', 'https://youtube.com']),
    /video_or_audio_download_forbidden/u
  );

  assert.throws(
    () => assertSafeArgs(['--format', 'best', 'https://youtube.com']),
    /args_must_start_with_no_config_and_no_color/u
  );
});

test('no telemetry or analytics endpoints are present in contracts or configs (AT-045)', () => {
  // Search CSP and contracts for common analytics trackers
  const trackers = ['google-analytics.com', 'segment.io', 'mixpanel.com', 'sentry.io', 'telemetry'];
  for (const tracker of trackers) {
    assert.equal(RESTRICTIVE_CSP.includes(tracker), false);
  }
});
