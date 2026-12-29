import type Database from 'better-sqlite3';
import { assertTransition, type JobState } from '@subtitle-studio/core';
import type { JobSpecV1, JobSummary, JobDetail, JobItemSummary } from '@subtitle-studio/contracts';

export interface CreateJobInput {
  id: string;
  spec: JobSpecV1;
  idempotencyKey?: string;
  sourceUrls: string[];
}

export class JobsRepository {
  private db: Database.Database;
  constructor(db: Database.Database) {
    this.db = db;
  }

  createJob(input: CreateJobInput): JobSummary {
    const now = new Date().toISOString();
    const stmt = this.db.prepare(`
      INSERT INTO jobs (
        id, state, task_revision, idempotency_key, source_json, options_json,
        output_directory, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      input.id,
      'queued',
      1,
      input.idempotencyKey || null,
      JSON.stringify(input.sourceUrls),
      JSON.stringify(input.spec),
      input.spec.outputDirectory,
      now,
      now
    );

    return {
      id: input.id,
      state: 'queued',
      createdAt: now,
      totalItems: input.spec.selectedVideoIds.length,
      completedItems: 0,
      failedItems: 0,
      outputDirectory: input.spec.outputDirectory,
      taskRevision: 1,
      languages: input.spec.languagePriority,
      formats: input.spec.formats,
    };
  }

  findJobById(id: string): JobDetail | null {
    const jobRow = this.db.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!jobRow) return null;

    const itemRows = this.db.prepare(`
      SELECT * FROM job_items WHERE job_id = ? ORDER BY created_at ASC
    `).all(id) as Array<Record<string, unknown>>;

    const items: JobItemSummary[] = itemRows.map((r) => ({
      id: String(r.id),
      jobId: String(r.job_id),
      videoId: String(r.video_id),
      title: String(r.title),
      channelTitle: r.channel ? String(r.channel) : undefined,
      playlistTitle: r.playlist_title ? String(r.playlist_title) : undefined,
      playlistId: r.playlist_id ? String(r.playlist_id) : undefined,
      status: r.state as any,
      attempt: Number(r.attempts),
      selectedLanguage: r.language_selected ? String(r.language_selected) : null,
      captionKind: r.subtitle_kind ? (r.subtitle_kind as any) : null,
      rawArtifactSha256: r.raw_sha256 ? String(r.raw_sha256) : null,
      normalizedArtifactSha256: r.normalized_sha256 ? String(r.normalized_sha256) : null,
      errorCode: r.error_code ? String(r.error_code) : null,
      errorMessage: r.error_message_redacted ? String(r.error_message_redacted) : null,
    }));

    const completedItems = items.filter((i) => i.status === 'completed').length;
    const failedItems = items.filter((i) => i.status === 'failed').length;
    const skippedItems = items.filter((i) => i.status === 'skipped').length;

    let spec: JobSpecV1;
    try {
      spec = JSON.parse(String(jobRow.options_json));
    } catch {
      spec = {} as any;
    }

    let sourceUrls: string[] = [];
    try {
      const s = JSON.parse(String(jobRow.source_json || '[]'));
      if (Array.isArray(s)) sourceUrls = s.map(String);
    } catch {}
    const isCollectionSource =
      items.some((i) => Boolean(i.playlistTitle || i.playlistId)) ||
      sourceUrls.some((u) => /playlist\?list=|\/@|\/channel\/|\/c\/|\/user\/|notion\.(site|so)/i.test(u));

    return {
      id: String(jobRow.id),
      state: jobRow.state as JobState,
      createdAt: String(jobRow.created_at),
      updatedAt: String(jobRow.updated_at || jobRow.created_at),
      startedAt: jobRow.started_at ? String(jobRow.started_at) : null,
      completedAt: jobRow.completed_at ? String(jobRow.completed_at) : null,
      totalItems: items.length,
      completedItems,
      failedItems,
      skippedItems,
      outputDirectory: String(jobRow.output_directory),
      taskRevision: Number(jobRow.task_revision),
      lastSyncedAt: spec.lastSyncedAt ?? null,
      syncCutoffDate: spec.syncCutoffDate ?? null,
      isCollectionSource,
      cookieRecoveryAttempts: spec.cookieRecoveryAttempts ?? 0,
      lastErrorCode: jobRow.last_error_code ? String(jobRow.last_error_code) : null,
      spec,
      items,
    };
  }

  findJobByIdempotencyKey(key: string): JobSummary | null {
    const row = this.db.prepare('SELECT id FROM jobs WHERE idempotency_key = ? ORDER BY created_at DESC LIMIT 1').get(key) as { id: string } | undefined;
    if (!row) return null;
    return this.findJobById(row.id);
  }

  listJobs(limit = 50, offset = 0): { jobs: JobSummary[]; total: number } {
    const totalRow = this.db.prepare('SELECT COUNT(*) as count FROM jobs').get() as { count: number };
    const rows = this.db.prepare(`
      SELECT j.*,
        COUNT(i.id) as total_items,
        SUM(CASE WHEN i.state = 'completed' THEN 1 ELSE 0 END) as completed_items,
        SUM(CASE WHEN i.state = 'failed' THEN 1 ELSE 0 END) as failed_items,
        SUM(CASE WHEN i.state = 'skipped' THEN 1 ELSE 0 END) as skipped_items,
        MAX(i.playlist_title) as playlist_title,
        COALESCE(
          NULLIF(
            (SELECT t.title
             FROM transcripts t
             JOIN job_items i2 ON i2.video_id = t.video_id
             WHERE i2.job_id = j.id AND t.title IS NOT NULL AND t.title != ''
             ORDER BY t.created_at DESC
             LIMIT 1),
            ''
          ),
          NULLIF(MAX(i.title), '')
        ) as first_item_title
      FROM jobs j
      LEFT JOIN job_items i ON j.id = i.job_id
      GROUP BY j.id
      ORDER BY j.created_at DESC
      LIMIT ? OFFSET ?
    `).all(limit, offset) as Array<Record<string, unknown>>;

    const jobs: JobSummary[] = rows.map((r) => {
      let sourceUrl: string | null = null;
      let sourceUrls: string[] = [];
      try {
        const s = JSON.parse(String(r.source_json || '[]'));
        if (Array.isArray(s) && s.length > 0) {
          sourceUrls = s.map(String);
          sourceUrl = sourceUrls[0];
        }
      } catch {}

      let languages: string[] | undefined = undefined;
      let formats: string[] | undefined = undefined;
      let lastSyncedAt: string | null = null;
      let syncCutoffDate: string | null = null;
      let cookieRecoveryAttempts = 0;
      try {
        const opt = JSON.parse(String(r.options_json || '{}'));
        if (Array.isArray(opt.languagePriority)) languages = opt.languagePriority;
        if (Array.isArray(opt.formats)) formats = opt.formats;
        if (typeof opt.lastSyncedAt === 'string') lastSyncedAt = opt.lastSyncedAt;
        if (typeof opt.syncCutoffDate === 'string') syncCutoffDate = opt.syncCutoffDate;
        if (typeof opt.cookieRecoveryAttempts === 'number') cookieRecoveryAttempts = opt.cookieRecoveryAttempts;
      } catch {}

      const isCollectionSource =
        Boolean(r.playlist_title) ||
        sourceUrls.some((u) => /playlist\?list=|\/@|\/channel\/|\/c\/|\/user\/|notion\.(site|so)/i.test(u));

      return {
        id: String(r.id),
        state: r.state as JobState,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at || r.created_at),
        startedAt: r.started_at ? String(r.started_at) : null,
        completedAt: r.completed_at ? String(r.completed_at) : null,
        totalItems: Number(r.total_items || 0),
        completedItems: Number(r.completed_items || 0),
        failedItems: Number(r.failed_items || 0),
        skippedItems: Number(r.skipped_items || 0),
        outputDirectory: String(r.output_directory),
        taskRevision: Number(r.task_revision),
        playlistTitle: r.playlist_title ? String(r.playlist_title) : null,
        firstItemTitle: r.first_item_title ? String(r.first_item_title) : null,
        sourceUrl,
        languages,
        formats,
        lastSyncedAt,
        syncCutoffDate,
        isCollectionSource,
        cookieRecoveryAttempts,
        lastErrorCode: r.last_error_code ? String(r.last_error_code) : null,
      };
    });

    return { jobs, total: totalRow.count };
  }

  deleteJob(id: string): { deleted: boolean; outputDirectory?: string } {
    const job = this.db.prepare('SELECT output_directory FROM jobs WHERE id = ?').get(id) as { output_directory: string } | undefined;
    if (!job) return { deleted: false };
    this.db.prepare('DELETE FROM jobs WHERE id = ?').run(id);
    return { deleted: true, outputDirectory: job.output_directory };
  }

  countActiveJobs(): number {
    const row = this.db
      .prepare(`SELECT COUNT(*) as count FROM jobs WHERE state IN ('running', 'queued')`)
      .get() as { count: number } | undefined;
    return Number(row?.count || 0);
  }

  clearFinishedJobs(): number {
    const info = this.db
      .prepare(`DELETE FROM jobs WHERE state IN ('completed', 'failed', 'cancelled', 'partial')`)
      .run();
    return Number(info.changes || 0);
  }

  updateJobState(
    id: string,
    expectedRevision: number,
    nextState: JobState,
    errorInfo?: { code?: string; message?: string }
  ): { updated: boolean; newRevision: number } {
    const current = this.db.prepare('SELECT state, task_revision FROM jobs WHERE id = ?').get(id) as { state: JobState; task_revision: number } | undefined;
    if (!current) return { updated: false, newRevision: 0 };

    if (current.task_revision !== expectedRevision) {
      return { updated: false, newRevision: current.task_revision };
    }

    if (current.state === nextState) {
      return { updated: true, newRevision: current.task_revision };
    }

    assertTransition(current.state, nextState);
    const newRevision = current.task_revision + 1;
    const now = new Date().toISOString();

    const isCompleted = nextState === 'completed';
    const isStarted = nextState === 'running';

    this.db.prepare(`
      UPDATE jobs SET
        state = ?,
        task_revision = ?,
        updated_at = ?,
        started_at = CASE WHEN ? AND started_at IS NULL THEN ? ELSE started_at END,
        completed_at = CASE WHEN ? THEN ? ELSE completed_at END,
        last_error_code = ?,
        last_error_message_redacted = ?
      WHERE id = ? AND task_revision = ?
    `).run(
      nextState,
      newRevision,
      now,
      isStarted ? 1 : 0,
      now,
      isCompleted ? 1 : 0,
      now,
      errorInfo?.code || null,
      errorInfo?.message || null,
      id,
      expectedRevision
    );

    return { updated: true, newRevision };
  }

  cancelJob(id: string, expectedRevision: number): boolean {
    const res = this.updateJobState(id, expectedRevision, 'cancelled');
    if (res.updated) {
      this.db.prepare('UPDATE jobs SET cancellation_requested = 1 WHERE id = ?').run(id);
    }
    return res.updated;
  }

  resetJobForSync(id: string, expectedRevision: number): { updated: boolean; newRevision: number } {
    const newRevision = expectedRevision + 1;
    const now = new Date().toISOString();
    this.db.prepare(`
      UPDATE jobs SET
        state = 'queued',
        task_revision = ?,
        updated_at = ?,
        cancellation_requested = 0,
        completed_at = NULL,
        last_error_code = NULL,
        last_error_message_redacted = NULL
      WHERE id = ?
    `).run(newRevision, now, id);
    return { updated: true, newRevision };
  }

  updateJobOptionsMetadata(
    id: string,
    patch: Partial<Pick<JobSpecV1, 'baselineVideoIds' | 'syncCutoffDate' | 'lastSyncedAt' | 'cookieRecoveryAttempts'>>
  ): void {
    const row = this.db.prepare('SELECT options_json FROM jobs WHERE id = ?').get(id) as { options_json?: string } | undefined;
    if (!row) return;
    let spec: Record<string, unknown> = {};
    try {
      spec = JSON.parse(String(row.options_json || '{}'));
    } catch {}
    const merged = { ...spec, ...patch };
    this.db
      .prepare('UPDATE jobs SET options_json = ? WHERE id = ?')
      .run(JSON.stringify(merged), id);
  }
}
