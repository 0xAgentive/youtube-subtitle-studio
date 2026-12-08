import type Database from 'better-sqlite3';

export interface Migration {
  version: number;
  name: string;
  up: (db: Database.Database) => void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up: (db: Database.Database) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          state TEXT NOT NULL,
          task_revision INTEGER NOT NULL DEFAULT 1,
          idempotency_key TEXT,
          source_json TEXT NOT NULL,
          options_json TEXT NOT NULL,
          output_directory TEXT NOT NULL,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          started_at TEXT,
          completed_at TEXT,
          cancellation_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancellation_requested IN (0,1)),
          last_error_code TEXT,
          last_error_message_redacted TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_jobs_idempotency ON jobs(idempotency_key);
        CREATE INDEX IF NOT EXISTS idx_jobs_state ON jobs(state);

        CREATE TABLE IF NOT EXISTS job_items (
          id TEXT PRIMARY KEY,
          job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
          video_id TEXT NOT NULL,
          source_url TEXT NOT NULL,
          title TEXT NOT NULL,
          channel TEXT,
          language_requested_json TEXT NOT NULL,
          language_selected TEXT,
          subtitle_kind TEXT CHECK (subtitle_kind IN ('manual','automatic','translated') OR subtitle_kind IS NULL),
          state TEXT NOT NULL,
          attempts INTEGER NOT NULL DEFAULT 0,
          raw_path TEXT,
          raw_sha256 TEXT,
          normalized_path TEXT,
          normalized_sha256 TEXT,
          error_code TEXT,
          error_message_redacted TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          UNIQUE(job_id, video_id)
        );

        CREATE INDEX IF NOT EXISTS idx_job_items_job_state ON job_items(job_id, state);
        CREATE INDEX IF NOT EXISTS idx_job_items_video_id ON job_items(video_id);

        CREATE TABLE IF NOT EXISTS transcripts (
          id TEXT PRIMARY KEY,
          video_id TEXT NOT NULL,
          language_code TEXT NOT NULL,
          subtitle_kind TEXT NOT NULL,
          title TEXT NOT NULL,
          channel TEXT,
          source_url TEXT NOT NULL,
          cue_count INTEGER NOT NULL,
          duration_ms INTEGER,
          plain_text TEXT NOT NULL,
          cue_json TEXT NOT NULL,
          raw_file_path TEXT,
          raw_sha256 TEXT,
          normalized_file_path TEXT,
          normalized_sha256 TEXT,
          created_at TEXT NOT NULL,
          UNIQUE(video_id, language_code, subtitle_kind)
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS transcript_fts USING fts5(
          transcript_id,
          title,
          plain_text,
          channel
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL,
          updated_at TEXT NOT NULL
        );
      `);
    },
  },
  {
    version: 2,
    name: 'add_playlist_fields',
    up: (db: Database.Database) => {
      try {
        db.exec('ALTER TABLE job_items ADD COLUMN playlist_title TEXT');
      } catch {}
      try {
        db.exec('ALTER TABLE job_items ADD COLUMN playlist_id TEXT');
      } catch {}
      try {
        db.exec('ALTER TABLE transcripts ADD COLUMN playlist_title TEXT');
      } catch {}
      try {
        db.exec('ALTER TABLE transcripts ADD COLUMN playlist_id TEXT');
      } catch {}
      db.exec('CREATE INDEX IF NOT EXISTS idx_transcripts_playlist ON transcripts(playlist_title)');
    },
  },
];

export function runMigrations(db: Database.Database): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare('SELECT version FROM schema_migrations ORDER BY version ASC').all() as Array<{ version: number }>;
  const appliedVersions = new Set(appliedRows.map((r) => r.version));

  let appliedCount = 0;
  for (const migration of MIGRATIONS) {
    if (!appliedVersions.has(migration.version)) {
      const applyTx = db.transaction(() => {
        migration.up(db);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
          migration.version,
          migration.name,
          new Date().toISOString()
        );
      });
      applyTx();
      appliedCount++;
    }
  }

  return appliedCount;
}
