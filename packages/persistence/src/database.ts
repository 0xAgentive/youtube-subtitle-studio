import Database from 'better-sqlite3';
import { runMigrations } from './migrations.ts';

export function openDatabase(dbPath = ':memory:', options: Database.Options = {}): Database.Database {
  const db = new Database(dbPath, options);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  runMigrations(db);
  return db;
}

export async function backupDatabase(db: Database.Database, destinationPath: string): Promise<void> {
  await db.backup(destinationPath);
}
