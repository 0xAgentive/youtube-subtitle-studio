import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyBinaries } from '../scripts/verify-binaries.mjs';
import { writeFile, unlink } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

test('verifies all bundled binaries against official lock (AT-037, AT-038)', async () => {
  const results = await verifyBinaries();
  assert.equal(results.length, 2);
  const ytDlp = results.find((r) => r.id === 'yt-dlp');
  const deno = results.find((r) => r.id === 'deno');
  assert.ok(ytDlp);
  assert.ok(deno);
  assert.equal(ytDlp?.status, 'verified');
  assert.equal(deno?.status, 'verified');
});

test('build/start fails on binary-lock hash mismatch and identifies exact file (AT-038)', async () => {
  const fakeLockPath = join(ROOT, 'resources', 'BINARY_LOCK.test_tampered.json');
  const tamperedLock = {
    schemaVersion: 1,
    status: 'verified',
    binaries: [
      {
        id: 'yt-dlp',
        version: '2026.08.19',
        sha256: '0000000000000000000000000000000000000000000000000000000000000000',
        sizeBytes: 12345,
      },
    ],
  };

  await writeFile(fakeLockPath, JSON.stringify(tamperedLock, null, 2), 'utf8');

  try {
    await assert.rejects(
      async () => {
        await verifyBinaries(fakeLockPath);
      },
      (err: Error) => {
        return err.message.includes('hash_mismatch: yt-dlp');
      }
    );
  } finally {
    await unlink(fakeLockPath);
  }
});
