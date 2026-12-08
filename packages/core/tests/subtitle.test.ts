import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  normalizeCues,
  parseVtt,
  renderPlainText,
  renderVtt,
  renderSrt,
  formatTimestamp,
} from '../src/subtitle/vtt.ts';

test('parses VTT, removes only adjacent overlapping duplicates, and preserves later repetition (AT-017)', async () => {
  const text = await readFile(new URL('../fixtures/sample.vtt', import.meta.url), 'utf8');
  const parsed = parseVtt(text);
  assert.equal(parsed.length, 5);
  const normalized = normalizeCues(parsed);
  assert.equal(normalized.length, 4);
  assert.equal(normalized[0].text, 'Hello & welcome.');
  assert.equal(normalized.filter((cue) => cue.text === 'We repeat this later.').length, 2);
  assert.match(renderPlainText(normalized, true), /^\[00:00:00\] Hello & welcome\./u);
});

test('sound cues are removable only by explicit option (AT-018)', async () => {
  const text = await readFile(new URL('../fixtures/sample.vtt', import.meta.url), 'utf8');
  const parsed = parseVtt(text);
  assert.equal(normalizeCues(parsed, { preserveSoundCues: false }).some((cue) => cue.text === '[MUSIC]'), false);
  assert.equal(normalizeCues(parsed).some((cue) => cue.text === '[MUSIC]'), true);
});

test('renders VTT, SRT and PlainText consistently with accurate timestamp formatting (AT-019)', () => {
  const cues = [
    { startMs: 1500, endMs: 3800, text: 'First line' },
    { startMs: 4000, endMs: 7250, text: 'Вторая строка' },
  ];
  assert.equal(formatTimestamp(1500, 'vtt'), '00:00:01.500');
  assert.equal(formatTimestamp(1500, 'srt'), '00:00:01,500');
  assert.equal(formatTimestamp(1500, 'simple'), '00:00:01');

  const vttOutput = renderVtt(cues);
  assert.match(vttOutput, /WEBVTT/u);
  assert.match(vttOutput, /00:00:01\.500 --> 00:00:03\.800/u);

  const srtOutput = renderSrt(cues);
  assert.match(srtOutput, /00:00:01,500 --> 00:00:03,800/u);
  assert.match(srtOutput, /Вторая строка/u);
});
