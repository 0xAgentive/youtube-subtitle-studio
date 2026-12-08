import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { formatNetscapeCookies, hasYouTubeAuthCookies, inspectNetscapeCookieFile } from '../src/cookieAcquisition.ts';

test('formatNetscapeCookies formats cookies according to Netscape spec', () => {
  const cookies = [
    { name: 'LOGIN_INFO', value: 'secret_token_123', domain: '.youtube.com', path: '/', secure: true, expires: 1890000000 },
    { name: 'SID', value: 'sid_val', domain: 'google.com', path: '/', secure: false, expires: 1890000000 },
  ];

  const formatted = formatNetscapeCookies(cookies);
  assert.ok(formatted.startsWith('# Netscape HTTP Cookie File'));
  assert.ok(formatted.includes('.youtube.com\tTRUE\t/\tTRUE\t1890000000\tLOGIN_INFO\tsecret_token_123'));
  assert.ok(formatted.includes('.google.com\tTRUE\t/\tFALSE\t1890000000\tSID\tsid_val'));
});

test('hasYouTubeAuthCookies detects valid auth signatures', () => {
  assert.equal(hasYouTubeAuthCookies([{ name: 'LOGIN_INFO', domain: '.youtube.com', value: '1' }]), true);
  assert.equal(
    hasYouTubeAuthCookies([
      { name: 'SID', domain: '.google.com', value: '1' },
      { name: 'HSID', domain: '.google.com', value: '2' },
    ]),
    true
  );
  assert.equal(
    hasYouTubeAuthCookies([
      { name: 'VISITOR_INFO1_LIVE', domain: '.youtube.com', value: '1' },
      { name: 'PREF', domain: '.youtube.com', value: '2' },
    ]),
    false
  );
});

test('inspectNetscapeCookieFile inspects saved cookie file safely', () => {
  assert.equal(inspectNetscapeCookieFile(null).configured, false);
  const dir = mkdtempSync(join(tmpdir(), 'ss-cookies-'));
  try {
    const file = join(dir, 'cookies.txt');
    const content = formatNetscapeCookies([
      { name: 'LOGIN_INFO', value: 'token_value', domain: '.youtube.com', path: '/', secure: true, expires: 1890000000 },
    ]);
    writeFileSync(file, content, 'utf8');
    const info = inspectNetscapeCookieFile(file);
    assert.equal(info.configured, true);
    assert.equal(info.hasAuth, true);
    assert.equal(info.count, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
