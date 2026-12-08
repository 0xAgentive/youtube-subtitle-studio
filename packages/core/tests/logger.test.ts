import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, writeFileSync, rmSync, statSync, mkdirSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logger, pruneLogsDirectory, cleanupOrphanedTempDirs } from '../src/logger.ts';

test('logger rotates oversized app.log on init and reads bounded tail', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-logger-'));
  try {
    const logFile = join(dir, 'app.log');
    // Seed an oversized 5 KB log file above a custom 2 KB limit
    const bigLine = '[2026-12-06T00:00:00.000Z] [INFO ] [TEST] ' + 'x'.repeat(120) + '\n';
    writeFileSync(logFile, bigLine.repeat(40), 'utf8');

    logger.init(dir, { maxFileBytes: 2048 });
    assert.equal(existsSync(join(dir, 'app.prev.log')), true);
    assert.ok(statSync(logFile).size < 2048);

    const recent = logger.getRecentLogs(10);
    assert.ok(recent.some((l) => l.includes('Logger initialized')));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('pruneLogsDirectory removes files older than maxAgeDays and enforces total byte cap', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-prune-'));
  try {
    const activeLog = join(dir, 'app.log');
    const oldPrev = join(dir, 'app.prev.log');
    const veryOldFile = join(dir, 'legacy.log');
    writeFileSync(activeLog, 'active\n', 'utf8');
    writeFileSync(oldPrev, 'x'.repeat(2000), 'utf8');
    writeFileSync(veryOldFile, 'y'.repeat(1000), 'utf8');

    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    utimesSync(veryOldFile, tenDaysAgo, tenDaysAgo);

    const res = pruneLogsDirectory(dir, { maxAgeDays: 7, maxTotalBytes: 1500 });
    assert.equal(existsSync(veryOldFile), false);
    assert.equal(existsSync(oldPrev), false);
    assert.equal(existsSync(activeLog), true);
    assert.equal(res.removedFiles, 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('cleanupOrphanedTempDirs deletes stale temp dirs and preserves active jobs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ss-temp-clean-'));
  try {
    const tempRoot = join(dir, '.temp');
    const staleJobDir = join(tempRoot, 'job_old_vid1');
    const activeJobDir = join(tempRoot, 'job_active_vid2');
    mkdirSync(staleJobDir, { recursive: true });
    mkdirSync(activeJobDir, { recursive: true });
    writeFileSync(join(staleJobDir, 'part.vtt'), 'WEBVTT', 'utf8');
    writeFileSync(join(activeJobDir, 'part.vtt'), 'WEBVTT', 'utf8');

    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
    utimesSync(staleJobDir, twoDaysAgo, twoDaysAgo);

    const res = cleanupOrphanedTempDirs([dir], new Set(['job_active']), 24);
    assert.equal(res.removedDirs, 1);
    assert.equal(existsSync(staleJobDir), false);
    assert.equal(existsSync(activeJobDir), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
