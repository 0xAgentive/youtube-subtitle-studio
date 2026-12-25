import type Database from 'better-sqlite3';
import type { LibraryItemSummary, TranscriptDetail } from '@subtitle-studio/contracts';

export interface SaveTranscriptInput {
  id: string;
  videoId: string;
  languageCode: string;
  subtitleKind: 'manual' | 'automatic' | 'translated';
  title: string;
  channel?: string;
  playlistTitle?: string;
  playlistId?: string;
  sourceUrl: string;
  cueCount: number;
  durationMs?: number;
  plainText: string;
  cueJson: string;
  rawFilePath?: string;
  rawSha256?: string;
  normalizedFilePath?: string;
  normalizedSha256?: string;
}

export class TranscriptsRepository {
  private db: Database.Database;
  constructor(db: Database.Database) {
    this.db = db;
  }

  upsertTranscript(input: SaveTranscriptInput): void {
    const now = new Date().toISOString();
    const upsertTx = this.db.transaction(() => {
      const existingByNaturalKey = this.db.prepare(`
        SELECT id FROM transcripts
        WHERE video_id = ? AND language_code = ? AND subtitle_kind = ?
        LIMIT 1
      `).get(input.videoId, input.languageCode, input.subtitleKind) as { id: string } | undefined;

      const existing = existingByNaturalKey || (this.db.prepare(`
        SELECT id FROM transcripts WHERE id = ? LIMIT 1
      `).get(input.id) as { id: string } | undefined);

      let effectiveId = input.id;
      if (existing) {
        effectiveId = existing.id;
        this.db.prepare(`
          UPDATE transcripts SET
            subtitle_kind = ?,
            title = ?,
            channel = ?,
            playlist_title = COALESCE(?, playlist_title),
            playlist_id = COALESCE(?, playlist_id),
            source_url = ?,
            cue_count = ?,
            duration_ms = ?,
            plain_text = ?,
            cue_json = ?,
            raw_file_path = ?,
            raw_sha256 = ?,
            normalized_file_path = ?,
            normalized_sha256 = ?,
            created_at = ?
          WHERE id = ?
        `).run(
          input.subtitleKind,
          input.title,
          input.channel || null,
          input.playlistTitle || null,
          input.playlistId || null,
          input.sourceUrl,
          input.cueCount,
          input.durationMs || null,
          input.plainText,
          input.cueJson,
          input.rawFilePath || null,
          input.rawSha256 || null,
          input.normalizedFilePath || null,
          input.normalizedSha256 || null,
          now,
          effectiveId
        );
      } else {
        this.db.prepare(`
          INSERT INTO transcripts (
            id, video_id, language_code, subtitle_kind, title, channel,
            playlist_title, playlist_id,
            source_url, cue_count, duration_ms, plain_text, cue_json,
            raw_file_path, raw_sha256, normalized_file_path, normalized_sha256, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          input.id,
          input.videoId,
          input.languageCode,
          input.subtitleKind,
          input.title,
          input.channel || null,
          input.playlistTitle || null,
          input.playlistId || null,
          input.sourceUrl,
          input.cueCount,
          input.durationMs || null,
          input.plainText,
          input.cueJson,
          input.rawFilePath || null,
          input.rawSha256 || null,
          input.normalizedFilePath || null,
          input.normalizedSha256 || null,
          now
        );
      }

      // FTS5 update: remove any previous entry for effectiveId to prevent duplicates
      this.db.prepare('DELETE FROM transcript_fts WHERE transcript_id = ?').run(effectiveId);
      this.db.prepare(`
        INSERT INTO transcript_fts (transcript_id, title, plain_text, channel)
        VALUES (?, ?, ?, ?)
      `).run(
        effectiveId,
        input.title,
        input.plainText,
        input.channel || ''
      );
    });

    upsertTx();
  }

  getTranscriptByVideoId(videoId: string): TranscriptDetail | null {
    const row = this.db.prepare(`
      SELECT * FROM transcripts WHERE video_id = ? ORDER BY created_at DESC LIMIT 1
    `).get(videoId) as Record<string, unknown> | undefined;

    if (!row) return null;

    let cues = [];
    try {
      cues = JSON.parse(String(row.cue_json));
    } catch {
      cues = [];
    }

    return {
      videoId: String(row.video_id),
      title: String(row.title),
      channelTitle: row.channel ? String(row.channel) : '',
      playlistTitle: row.playlist_title ? String(row.playlist_title) : undefined,
      sourceUrl: String(row.source_url),
      languageCode: String(row.language_code),
      captionKind: row.subtitle_kind as any,
      extractedAt: String(row.created_at),
      rawArtifactSha256: String(row.raw_sha256 || ''),
      normalizedArtifactSha256: String(row.normalized_sha256 || ''),
      plainTextPreview: String(row.plain_text).slice(0, 200),
      rawArtifactPath: String(row.raw_file_path || ''),
      normalizedArtifactPath: String(row.normalized_file_path || ''),
      cues,
      plainText: String(row.plain_text),
    };
  }

  listPlaylists(): Array<{ title: string; count: number }> {
    try {
      const rows = this.db.prepare(`
        SELECT COALESCE(playlist_title, 'Без плейлиста') as title, COUNT(*) as count
        FROM transcripts
        GROUP BY COALESCE(playlist_title, 'Без плейлиста')
        ORDER BY count DESC
      `).all() as Array<{ title: string; count: number }>;
      return rows;
    } catch {
      return [];
    }
  }

  searchTranscripts(
    query?: string,
    filters: { language?: string; channel?: string; playlistTitle?: string; limit?: number; offset?: number } = {}
  ): { items: LibraryItemSummary[]; total: number; playlists?: Array<{ title: string; count: number }> } {
    const limit = filters.limit ?? 50;
    const offset = filters.offset ?? 0;

    let rows: Array<Record<string, unknown>> = [];
    let total = 0;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (filters.language) {
      conditions.push('t.language_code = ?');
      params.push(filters.language);
    }
    if (filters.channel) {
      conditions.push('t.channel = ?');
      params.push(filters.channel);
    }
    if (filters.playlistTitle) {
      if (filters.playlistTitle === 'Без плейлиста') {
        conditions.push('(t.playlist_title IS NULL OR t.playlist_title = "")');
      } else {
        conditions.push('t.playlist_title = ?');
        params.push(filters.playlistTitle);
      }
    }

    if (query && query.trim()) {
      const ftsTerm = query.trim().replace(/"/gu, '""');
      const whereClause = conditions.length > 0 ? `AND ${conditions.join(' AND ')}` : '';
      const countStmt = this.db.prepare(`
        SELECT COUNT(*) as count
        FROM transcript_fts f
        JOIN transcripts t ON f.transcript_id = t.id
        WHERE transcript_fts MATCH ? ${whereClause}
      `);
      total = (countStmt.get(ftsTerm, ...params) as { count: number }).count;

      rows = this.db.prepare(`
        SELECT t.*
        FROM transcript_fts f
        JOIN transcripts t ON f.transcript_id = t.id
        WHERE transcript_fts MATCH ? ${whereClause}
        ORDER BY rank
        LIMIT ? OFFSET ?
      `).all(ftsTerm, ...params, limit, offset) as Array<Record<string, unknown>>;
    } else {
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const countStmt = this.db.prepare(`SELECT COUNT(*) as count FROM transcripts t ${whereClause}`);
      total = (countStmt.get(...params) as { count: number }).count;

      rows = this.db.prepare(`
        SELECT t.* FROM transcripts t
        ${whereClause}
        ORDER BY t.created_at DESC
        LIMIT ? OFFSET ?
      `).all(...params, limit, offset) as Array<Record<string, unknown>>;
    }

    const items: LibraryItemSummary[] = rows.map((r) => ({
      videoId: String(r.video_id),
      title: String(r.title),
      channelTitle: r.channel ? String(r.channel) : '',
      playlistTitle: r.playlist_title ? String(r.playlist_title) : undefined,
      sourceUrl: String(r.source_url),
      languageCode: String(r.language_code),
      captionKind: r.subtitle_kind as any,
      extractedAt: String(r.created_at),
      rawArtifactSha256: String(r.raw_sha256 || ''),
      normalizedArtifactSha256: String(r.normalized_sha256 || ''),
      plainTextPreview: String(r.plain_text).slice(0, 200),
    }));

    return { items, total, playlists: this.listPlaylists() };
  }

  rebuildFts(): void {
    const rebuildTx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM transcript_fts").run();
      const allRows = this.db.prepare("SELECT * FROM transcripts").all() as Array<Record<string, unknown>>;
      const insert = this.db.prepare(`
        INSERT INTO transcript_fts (transcript_id, title, plain_text, channel)
        VALUES (?, ?, ?, ?)
      `);
      for (const r of allRows) {
        insert.run(r.id, r.title, r.plain_text, r.channel || '');
      }
    });
    rebuildTx();
  }
}
