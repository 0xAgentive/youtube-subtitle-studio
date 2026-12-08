import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  parseSha256Sums,
  resolveEffectiveYtDlp,
  upgradeYtDlpEngine,
  rollbackYtDlpEngine,
} from '../src/engineUpdater.ts';

function sha256Hex(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

test('parseSha256Sums extracts exact hash for yt-dlp.exe and fails closed when missing', () => {
  const sample = [
    'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  yt-dlp',
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *yt-dlp.exe',
  ].join('\n');

  assert.equal(
    parseSha256Sums(sample, 'yt-dlp.exe'),
    'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb'
  );

  assert.throws(() => parseSha256Sums(sample, 'missing.exe'), /sha256sums_missing_entry/);
});

test('resolveEffectiveYtDlp falls back to bundled when override is missing or tampered', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'yss-engine-test-'));
  try {
    const bundledPath = join(tmp, 'bundled-yt-dlp.mjs');
    const overrideDir = join(tmp, 'override');
    await writeFile(bundledPath, 'console.log("2026.08.19");\n', 'utf8');
    await mkdir(overrideDir, { recursive: true });

    // 1. No override -> bundled
    const res1 = await resolveEffectiveYtDlp({ bundledPath, overrideDir });
    assert.equal(res1.source, 'bundled');
    assert.equal(res1.executablePath, bundledPath);

    // 2. Tampered override -> falls back to bundled
    await writeFile(join(overrideDir, 'yt-dlp.exe'), 'tampered-binary', 'utf8');
    await writeFile(
      join(overrideDir, 'ENGINE_OVERRIDE.json'),
      JSON.stringify({
        schemaVersion: 1,
        id: 'yt-dlp',
        version: '2026.12.01',
        channel: 'stable',
        sha256: '0000000000000000000000000000000000000000000000000000000000000000',
        sizeBytes: 15,
      }),
      'utf8'
    );
    const res2 = await resolveEffectiveYtDlp({ bundledPath, overrideDir });
    assert.equal(res2.source, 'bundled');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('upgradeYtDlpEngine verifies SHA-256, rejects mismatch, upgrades, and rolls back', async () => {
  const tmp = await mkdtemp(join(tmpdir(), 'yss-upgrade-test-'));
  try {
    const bundledPath = join(tmp, 'bundled.mjs');
    const overrideDir = join(tmp, 'override');
    await writeFile(bundledPath, 'console.log("2026.08.19");\n', 'utf8');

    const payloadV1 = Buffer.from('fake-yt-dlp-v1-binary');
    const hashV1 = sha256Hex(payloadV1);

    const mockFetch = async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('api.github.com')) {
        return new Response(
          JSON.stringify({
            tag_name: '2026.12.01',
            published_at: '2026-12-01T00:00:00Z',
            html_url: 'https://github.com/yt-dlp/yt-dlp/releases/tag/2026.12.01',
            assets: [
              { name: 'yt-dlp.exe', browser_download_url: 'https://example.com/yt-dlp.exe', size: payloadV1.length },
              { name: 'SHA2-256SUMS', browser_download_url: 'https://example.com/SHA2-256SUMS', size: 120 },
            ],
          }),
          { status: 200 }
        );
      }
      if (u.includes('SHA2-256SUMS')) {
        return new Response(`${hashV1}  yt-dlp.exe\n`, { status: 200 });
      }
      return new Response(payloadV1, { status: 200 });
    };

    // 1. Upgrade succeeds
    const up = await upgradeYtDlpEngine({
      overrideDir,
      channel: 'stable',
      fetchImpl: mockFetch as typeof fetch,
      versionProbeImpl: async () => '2026.12.01',
    });
    assert.equal(up.upgraded, true);
    assert.equal(up.version, '2026.12.01');

    const eff = await resolveEffectiveYtDlp({ bundledPath, overrideDir });
    assert.equal(eff.source, 'override');
    assert.equal(eff.version, '2026.12.01');

    // 2. Tampered SHA-256 fails closed without overwriting existing override
    const badFetch = async (url: string | URL | Request) => {
      const u = String(url);
      if (u.includes('SHA2-256SUMS')) {
        return new Response(`${'f'.repeat(64)}  yt-dlp.exe\n`, { status: 200 });
      }
      return mockFetch(url);
    };
    await assert.rejects(
      () =>
        upgradeYtDlpEngine({
          overrideDir,
          channel: 'stable',
          force: true,
          fetchImpl: badFetch as typeof fetch,
          versionProbeImpl: async () => '2026.12.02',
        }),
      /sha256_mismatch/
    );

    // Existing override remains intact
    const lockAfterFail = JSON.parse(await readFile(join(overrideDir, 'ENGINE_OVERRIDE.json'), 'utf8'));
    assert.equal(lockAfterFail.version, '2026.12.01');

    // 3. Rollback reverts to bundled
    const rb = await rollbackYtDlpEngine({ overrideDir, bundledPath });
    assert.equal(rb.rolledBack, true);
    assert.equal(rb.source, 'bundled');
    assert.equal(rb.version, '2026.08.19');
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
