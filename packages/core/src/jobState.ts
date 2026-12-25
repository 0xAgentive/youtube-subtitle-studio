export type JobState =
  | 'draft'
  | 'discovering'
  | 'ready'
  | 'queued'
  | 'running'
  | 'normalizing'
  | 'exporting'
  | 'paused'
  | 'partial'
  | 'completed'
  | 'failed'
  | 'cancelled';

const TRANSITIONS: Record<JobState, ReadonlySet<JobState>> = {
  draft: new Set(['discovering', 'cancelled']),
  discovering: new Set(['ready', 'failed', 'cancelled']),
  ready: new Set(['queued', 'cancelled']),
  queued: new Set(['running', 'paused', 'cancelled']),
  running: new Set(['normalizing', 'exporting', 'completed', 'partial', 'failed', 'paused', 'cancelled']),
  normalizing: new Set(['exporting', 'partial', 'failed', 'cancelled']),
  exporting: new Set(['completed', 'partial', 'failed', 'cancelled']),
  paused: new Set(['queued', 'running', 'cancelled']),
  partial: new Set(['queued', 'completed', 'cancelled']),
  completed: new Set([]),
  failed: new Set(['queued', 'completed', 'cancelled']),
  cancelled: new Set([]),
};

export function canTransition(from: JobState, to: JobState): boolean {
  return TRANSITIONS[from]?.has(to) ?? false;
}

export function assertTransition(from: JobState, to: JobState): void {
  if (!canTransition(from, to)) throw new Error(`invalid_job_transition:${from}->${to}`);
}

export function isTerminal(state: JobState): boolean {
  return state === 'completed' || state === 'cancelled';
}
