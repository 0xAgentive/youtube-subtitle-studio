import type Database from 'better-sqlite3';
import { DEFAULT_SETTINGS, type SettingsV1, importSettingsJson, exportSettingsJson } from '@subtitle-studio/contracts';

const SETTINGS_KEY = 'app_settings';

export class SettingsRepository {
  private db: Database.Database;
  constructor(db: Database.Database) {
    this.db = db;
  }

  getSettings(): SettingsV1 {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTINGS_KEY) as { value: string } | undefined;
    if (!row) {
      return DEFAULT_SETTINGS;
    }
    try {
      const { settings } = importSettingsJson(row.value);
      return settings;
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  saveSettings(settings: SettingsV1): void {
    const now = new Date().toISOString();
    const jsonStr = exportSettingsJson(settings);
    this.db.prepare(`
      INSERT INTO settings (key, value, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        value = excluded.value,
        updated_at = excluded.updated_at
    `).run(SETTINGS_KEY, jsonStr, now);
  }
}
