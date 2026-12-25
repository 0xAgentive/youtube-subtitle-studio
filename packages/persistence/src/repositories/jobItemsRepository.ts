import type Database from 'better-sqlite3';
import type { ItemStatus, JobItemSummary } from '@subtitle-studio/contracts';

export interface CreateJobItemInput {
  id: string;
  jobId: string;
  videoId: string;
  sourceUrl: string;
  title: string;
  channel?: string;
  playlistTitle?: string;
  playlistId?: string;
  languageRequested: string[];
}

export interface JobItemUpdate {
  state: ItemStatus;
  attempts?: number;
  languageSelected?: string | null;
  subtitleKind?: 'manual' | 'automatic' | 'translated' | null;
  rawPath?: string | null;
  rawSha256?: string | null;
  normalizedPath?: string | null;
  normalizedSha256?: string | null;
  errorCode?: string | null;
  errorMessageRedacted?: string | null;
}

export class JobItemsRepository {
  private db: Database.Database;
  constructor(db: Database.Database) {
    this.db = db;
  }

  insertJobItems(items: CreateJobItemInput[]): void {
    const now = new Date().toISOString();
    const insert = this.db.prepare(`
      INSERT INTO job_items (
        id, job_id, video_id, source_url, title, channel,
        playlist_title, playlist_id,
        language_requested_json, state, attempts, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)
    `);

    const insertMany = this.db.transaction((itemsToInsert: CreateJobItemInput[]) => {
      for (const item of itemsToInsert) {
        insert.run(
          item.id,
          item.jobId,
          item.videoId,
          item.sourceUrl,
          item.title,
          item.channel || null,
          item.playlistTitle || null,
          item.playlistId || null,
          JSON.stringify(item.languageRequested),
          now,
          now
        );
      }
    });

    insertMany(items);
  }

  getJobItems(jobId: string): JobItemSummary[] {
    const rows = this.db.prepare(`
      SELECT * FROM job_items WHERE job_id = ? ORDER BY created_at ASC
    `).all(jobId) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      jobId: String(r.job_id),
      videoId: String(r.video_id),
      title: String(r.title),
      channelTitle: r.channel ? String(r.channel) : undefined,
      playlistTitle: r.playlist_title ? String(r.playlist_title) : undefined,
      playlistId: r.playlist_id ? String(r.playlist_id) : undefined,
      status: r.state as ItemStatus,
      attempt: Number(r.attempts),
      selectedLanguage: r.language_selected ? String(r.language_selected) : null,
      captionKind: r.subtitle_kind ? (r.subtitle_kind as any) : null,
      rawArtifactSha256: r.raw_sha256 ? String(r.raw_sha256) : null,
      normalizedArtifactSha256: r.normalized_sha256 ? String(r.normalized_sha256) : null,
      errorCode: r.error_code ? String(r.error_code) : null,
      errorMessage: r.error_message_redacted ? String(r.error_message_redacted) : null,
    }));
  }

  updateItem(itemId: string, updates: Partial<JobItemUpdate>): void {
    const now = new Date().toISOString();
    const fields: string[] = ['updated_at = ?'];
    const values: unknown[] = [now];

    if (updates.state !== undefined) {
      fields.push('state = ?');
      values.push(updates.state);
    }
    if (updates.attempts !== undefined) {
      fields.push('attempts = ?');
      values.push(updates.attempts);
    }
    if (updates.languageSelected !== undefined) {
      fields.push('language_selected = ?');
      values.push(updates.languageSelected);
    }
    if (updates.subtitleKind !== undefined) {
      fields.push('subtitle_kind = ?');
      values.push(updates.subtitleKind);
    }
    if (updates.rawPath !== undefined) {
      fields.push('raw_path = ?');
      values.push(updates.rawPath);
    }
    if (updates.rawSha256 !== undefined) {
      fields.push('raw_sha256 = ?');
      values.push(updates.rawSha256);
    }
    if (updates.normalizedPath !== undefined) {
      fields.push('normalized_path = ?');
      values.push(updates.normalizedPath);
    }
    if (updates.normalizedSha256 !== undefined) {
      fields.push('normalized_sha256 = ?');
      values.push(updates.normalizedSha256);
    }
    if (updates.errorCode !== undefined) {
      fields.push('error_code = ?');
      values.push(updates.errorCode);
    }
    if (updates.errorMessageRedacted !== undefined) {
      fields.push('error_message_redacted = ?');
      values.push(updates.errorMessageRedacted);
    }

    values.push(itemId);
    this.db.prepare(`UPDATE job_items SET ${fields.join(', ')} WHERE id = ?`).run(...values);
  }

  reconcileInterruptedItemsOnStartup(): { reconciledCount: number } {
    // AT-026: Restart during nonterminal stage yields resumable/interrupted state, never false completed.
    // In-flight items (running, normalizing, exporting) that crashed or were killed before completing
    // are reset to 'queued' so they can resume cleanly.
    const result = this.db.prepare(`
      UPDATE job_items
      SET state = 'queued',
          updated_at = ?
      WHERE state IN ('running', 'normalizing', 'exporting')
    `).run(new Date().toISOString());

    // Also update parent jobs that were left running
    this.db.prepare(`
      UPDATE jobs
      SET state = 'queued',
          task_revision = task_revision + 1,
          updated_at = ?
      WHERE state IN ('running', 'normalizing', 'exporting')
    `).run(new Date().toISOString());

    return { reconciledCount: result.changes };
  }

  markItemForRetry(itemId: string): boolean {
    const res = this.db.prepare(`
      UPDATE job_items
      SET state = 'queued',
          error_code = NULL,
          error_message_redacted = NULL,
          updated_at = ?
      WHERE id = ? AND state IN ('failed', 'skipped')
    `).run(new Date().toISOString(), itemId);
    return res.changes > 0;
  }

  markItemsSkipped(jobId: string, itemIds?: string[]): number {
    const now = new Date().toISOString();
    if (Array.isArray(itemIds) && itemIds.length > 0) {
      const placeholders = itemIds.map(() => '?').join(', ');
      const res = this.db.prepare(`
        UPDATE job_items
        SET state = 'skipped',
            updated_at = ?
        WHERE job_id = ? AND state = 'failed' AND id IN (${placeholders})
      `).run(now, jobId, ...itemIds);
      return Number(res.changes || 0);
    }
    const res = this.db.prepare(`
      UPDATE job_items
      SET state = 'skipped',
          updated_at = ?
      WHERE job_id = ? AND state = 'failed'
    `).run(now, jobId);
    return Number(res.changes || 0);
  }

  retryFailedItems(jobId: string): number {
    const res = this.db.prepare(`
      UPDATE job_items
      SET state = 'queued',
          error_code = NULL,
          error_message_redacted = NULL,
          updated_at = ?
      WHERE job_id = ? AND state = 'failed'
    `).run(new Date().toISOString(), jobId);
    return res.changes;
  }
}
