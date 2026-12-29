import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  exportSettingsJson,
  importSettingsJson,
  type SettingsV1,
} from '../src/settings.ts';

test('Settings v1 export/import same-version round-trip is lossless for known and extension fields (AT-033)', () => {
  const original: SettingsV1 = {
    ...DEFAULT_SETTINGS,
    general: {
      theme: 'dark',
      locale: 'en',
      autoRevealInFolder: true,
    },
    output: {
      ...DEFAULT_SETTINGS.output,
      defaultFormats: ['vtt', 'txt', 'json'],
      combinedOutput: true,
      defaultOutputDirectory: 'D:/CustomSubtitles',
    },
    extensions: {
      customPluginConfig: { enabled: true, priority: 10 },
      futureFlag: 'active',
    },
  };

  const exported = exportSettingsJson(original);
  const { settings: imported } = importSettingsJson(exported);

  assert.equal(imported.general.theme, 'dark');
  assert.equal(imported.general.locale, 'en');
  assert.equal(imported.general.autoRevealInFolder, true);
  assert.deepEqual(imported.output.defaultFormats, ['vtt', 'txt', 'json']);
  assert.equal(imported.output.combinedOutput, true);
  assert.equal(imported.output.defaultOutputDirectory, 'D:/CustomSubtitles');
  assert.deepEqual(imported.extensions?.customPluginConfig, { enabled: true, priority: 10 });
  assert.equal(imported.extensions?.futureFlag, 'active');
});

test('newer additive settings import preserves unknown extensions; incompatible major version blocks clearly (AT-034)', () => {
  // Newer JSON with future root field 'aiPostProcessing' and 'experimentalVoice'
  const futureJson = JSON.stringify({
    schemaVersion: 1,
    general: { theme: 'light', locale: 'ru', autoRevealInFolder: false },
    aiPostProcessing: { model: 'gemini', temperature: 0.2 },
    experimentalVoice: true,
  });

  const { settings, preservedExtensions } = importSettingsJson(futureJson);
  assert.ok(preservedExtensions.includes('aiPostProcessing'));
  assert.ok(preservedExtensions.includes('experimentalVoice'));
  assert.deepEqual(settings.extensions?.aiPostProcessing, { model: 'gemini', temperature: 0.2 });
  assert.equal(settings.extensions?.experimentalVoice, true);

  // Incompatible major version (schemaVersion: 2) must throw error and block
  const v2Json = JSON.stringify({ schemaVersion: 2 });
  assert.throws(() => importSettingsJson(v2Json), /incompatible_major_version:2/u);
});

test('playlist sync settings default and round-trip cleanly', () => {
  const raw = JSON.stringify({
    schemaVersion: 1,
    engine: {
      channel: 'stable',
      concurrency: 2,
      playlistSyncMode: 'auto',
      playlistSyncIntervalHours: 12,
      playlistSyncOnStartup: false,
    },
  });
  const { settings } = importSettingsJson(raw);
  assert.equal(settings.engine.playlistSyncMode, 'auto');
  assert.equal(settings.engine.playlistSyncIntervalHours, 12);
  assert.equal(settings.engine.playlistSyncOnStartup, false);
});

test('idleShutdownMinutes defaults to 15 and validates bounds on import', () => {
  assert.equal(DEFAULT_SETTINGS.engine.idleShutdownMinutes, 15);

  const offRes = importSettingsJson(JSON.stringify({
    schemaVersion: 1,
    engine: { idleShutdownMinutes: 0 },
  }));
  assert.equal(offRes.settings.engine.idleShutdownMinutes, 0);

  const customRes = importSettingsJson(JSON.stringify({
    schemaVersion: 1,
    engine: { idleShutdownMinutes: 30 },
  }));
  assert.equal(customRes.settings.engine.idleShutdownMinutes, 30);

  const invalidRes = importSettingsJson(JSON.stringify({
    schemaVersion: 1,
    engine: { idleShutdownMinutes: -5 },
  }));
  assert.equal(invalidRes.settings.engine.idleShutdownMinutes, 15);

  const overRes = importSettingsJson(JSON.stringify({
    schemaVersion: 1,
    engine: { idleShutdownMinutes: 9999 },
  }));
  assert.equal(overRes.settings.engine.idleShutdownMinutes, 15);
});
