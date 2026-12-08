import test from 'node:test';
import assert from 'node:assert/strict';
import { safeFilename, uniqueFilename } from '../src/filename.ts';

test('sanitizes cross-platform reserved and illegal names (AT-022)', () => {
  assert.equal(safeFilename('CON'), '_CON');
  assert.equal(safeFilename('PRN'), '_PRN');
  assert.equal(safeFilename('AUX'), '_AUX');
  assert.equal(safeFilename('NUL'), '_NUL');
  assert.equal(safeFilename('COM1'), '_COM1');
  assert.equal(safeFilename('LPT9'), '_LPT9');
  assert.equal(safeFilename('  title: part / one?  '), 'title part one');
  assert.equal(safeFilename('...'), 'untitled');
});

test('bounds filenames and creates deterministic collision suffixes (AT-022)', () => {
  const longName = 'x'.repeat(400);
  const bounded = safeFilename(longName, 80);
  assert.ok(bounded.length <= 80);
  // Same long string yields identical hash suffix
  assert.equal(bounded, safeFilename(longName, 80));

  const used = new Set(['title.txt', 'title (2).txt']);
  assert.equal(uniqueFilename('Title', used), 'Title (3).txt');
});

test('handles Unicode filenames and special characters cleanly (AT-022)', () => {
  const ruTitle = 'Русские субтитры & спецсимволы <тест> * ?';
  const sanitized = safeFilename(ruTitle);
  assert.equal(sanitized, 'Русские субтитры & спецсимволы тест');
});
