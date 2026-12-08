import test from 'node:test';
import assert from 'node:assert/strict';
import { assertTransition, canTransition, isTerminal } from '../src/jobState.ts';

test('permits the happy path and retry from failed (AT-024, AT-025)', () => {
  assert.equal(canTransition('draft', 'discovering'), true);
  assert.equal(canTransition('discovering', 'ready'), true);
  assert.equal(canTransition('ready', 'queued'), true);
  assert.equal(canTransition('queued', 'running'), true);
  assert.equal(canTransition('running', 'normalizing'), true);
  assert.equal(canTransition('normalizing', 'exporting'), true);
  assert.equal(canTransition('exporting', 'completed'), true);
  assert.equal(canTransition('failed', 'queued'), true);
  assert.equal(canTransition('partial', 'queued'), true);
});

test('prevents terminal-state resurrection and invalid skips (AT-026, AT-062)', () => {
  assert.equal(canTransition('completed', 'running'), false);
  assert.equal(canTransition('cancelled', 'running'), false);
  assert.equal(isTerminal('completed'), true);
  assert.equal(isTerminal('cancelled'), true);
  assert.equal(isTerminal('running'), false);
  assert.equal(isTerminal('partial'), false);
  assert.throws(() => assertTransition('draft', 'completed'), /invalid_job_transition/u);
  assert.throws(() => assertTransition('completed', 'queued'), /invalid_job_transition/u);
});
