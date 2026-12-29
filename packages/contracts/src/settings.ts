export interface SettingsV1 {
  schemaVersion: 1;
  general: {
    theme: 'system' | 'light' | 'dark';
    locale: 'ru' | 'en';
    autoRevealInFolder: boolean;
    notifications?: boolean;
    welcomeCompleted?: boolean;
  };
  languages: {
    defaultPriority: string[];
    defaultManualPolicy: 'prefer' | 'only' | 'include';
    defaultAutomaticPolicy: 'fallback' | 'only' | 'include';
    translationFallbackEnabled: boolean;
    targetTranslationLanguage: string;
  };
  output: {
    defaultFormats: Array<'vtt' | 'srt' | 'txt' | 'md' | 'json'>;
    combinedOutput: boolean;
    includeTimestamps: boolean;
    preserveSoundCues: boolean;
    defaultOutputDirectory: string;
  };
  engine: {
    channel: 'stable' | 'nightly';
    enableRemoteEjs: boolean;
    concurrency: 1 | 2 | 3 | 4;
    autoCheckUpdates?: boolean;
    playlistSyncMode?: 'manual' | 'auto';
    playlistSyncIntervalHours?: number;
    playlistSyncOnStartup?: boolean;
    idleShutdownMinutes?: number;
  };
  network: {
    proxyUrl: string | null;
    cookieFile: string | null;
  };
  extensions?: Record<string, unknown>;
}

export const DEFAULT_SETTINGS: SettingsV1 = {
  schemaVersion: 1,
  general: {
    theme: 'system',
    locale: 'ru',
    autoRevealInFolder: false,
    notifications: true,
    welcomeCompleted: false,
  },
  languages: {
    defaultPriority: ['ru', 'en'],
    defaultManualPolicy: 'prefer',
    defaultAutomaticPolicy: 'fallback',
    translationFallbackEnabled: false,
    targetTranslationLanguage: 'ru',
  },
  output: {
    defaultFormats: ['txt', 'md'],
    combinedOutput: false,
    includeTimestamps: false,
    preserveSoundCues: true,
    defaultOutputDirectory: '',
  },
  engine: {
    channel: 'stable',
    enableRemoteEjs: false,
    concurrency: 1,
    autoCheckUpdates: true,
    playlistSyncMode: 'manual',
    playlistSyncIntervalHours: 6,
    playlistSyncOnStartup: true,
    idleShutdownMinutes: 15,
  },
  network: {
    proxyUrl: null,
    cookieFile: null,
  },
  extensions: {},
};

export interface SettingsImportResult {
  settings: SettingsV1;
  ignoredFields: string[];
  preservedExtensions: string[];
}

export function exportSettingsJson(settings: SettingsV1): string {
  return JSON.stringify(settings, null, 2);
}

export function importSettingsJson(rawJson: string): SettingsImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`invalid_json:${(err as Error).message}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('settings_must_be_an_object');
  }

  const obj = parsed as Record<string, unknown>;
  const schemaVersion = obj.schemaVersion;

  if (typeof schemaVersion !== 'number') {
    throw new Error('missing_schema_version');
  }

  if (schemaVersion > 1) {
    throw new Error(`incompatible_major_version:${schemaVersion} (current supported: 1)`);
  }

  const ignoredFields: string[] = [];
  const preservedExtensions: string[] = [];
  const extensions: Record<string, unknown> = {
    ...((obj.extensions as Record<string, unknown>) || {}),
  };

  // Inspect any unknown root keys and preserve them in extensions (AT-034)
  const knownRootKeys = new Set([
    'schemaVersion',
    'general',
    'languages',
    'output',
    'engine',
    'network',
    'extensions',
  ]);

  for (const [key, value] of Object.entries(obj)) {
    if (!knownRootKeys.has(key)) {
      extensions[key] = value;
      preservedExtensions.push(key);
      ignoredFields.push(key);
    }
  }

  // Merge known fields safely with DEFAULT_SETTINGS
  const general = (typeof obj.general === 'object' && obj.general !== null ? obj.general : {}) as Record<string, unknown>;
  const languages = (typeof obj.languages === 'object' && obj.languages !== null ? obj.languages : {}) as Record<string, unknown>;
  const output = (typeof obj.output === 'object' && obj.output !== null ? obj.output : {}) as Record<string, unknown>;
  const engine = (typeof obj.engine === 'object' && obj.engine !== null ? obj.engine : {}) as Record<string, unknown>;
  const network = (typeof obj.network === 'object' && obj.network !== null ? obj.network : {}) as Record<string, unknown>;

  const theme = ['system', 'light', 'dark'].includes(general.theme as string)
    ? (general.theme as 'system' | 'light' | 'dark')
    : DEFAULT_SETTINGS.general.theme;

  const locale = ['ru', 'en'].includes(general.locale as string)
    ? (general.locale as 'ru' | 'en')
    : DEFAULT_SETTINGS.general.locale;

  const concurrency = [1, 2, 3, 4].includes(engine.concurrency as number)
    ? (engine.concurrency as 1 | 2 | 3 | 4)
    : DEFAULT_SETTINGS.engine.concurrency;

  const merged: SettingsV1 = {
    schemaVersion: 1,
    general: {
      theme,
      locale,
      autoRevealInFolder: typeof general.autoRevealInFolder === 'boolean'
        ? general.autoRevealInFolder
        : DEFAULT_SETTINGS.general.autoRevealInFolder,
      notifications: typeof general.notifications === 'boolean'
        ? general.notifications
        : DEFAULT_SETTINGS.general.notifications,
      welcomeCompleted: typeof general.welcomeCompleted === 'boolean'
        ? general.welcomeCompleted
        : DEFAULT_SETTINGS.general.welcomeCompleted,
    },
    languages: {
      defaultPriority: Array.isArray(languages.defaultPriority)
        ? languages.defaultPriority.map(String)
        : DEFAULT_SETTINGS.languages.defaultPriority,
      defaultManualPolicy: ['prefer', 'only', 'include'].includes(languages.defaultManualPolicy as string)
        ? (languages.defaultManualPolicy as 'prefer' | 'only' | 'include')
        : DEFAULT_SETTINGS.languages.defaultManualPolicy,
      defaultAutomaticPolicy: ['fallback', 'only', 'include'].includes(languages.defaultAutomaticPolicy as string)
        ? (languages.defaultAutomaticPolicy as 'fallback' | 'only' | 'include')
        : DEFAULT_SETTINGS.languages.defaultAutomaticPolicy,
      translationFallbackEnabled: typeof languages.translationFallbackEnabled === 'boolean'
        ? languages.translationFallbackEnabled
        : DEFAULT_SETTINGS.languages.translationFallbackEnabled,
      targetTranslationLanguage: typeof languages.targetTranslationLanguage === 'string'
        ? languages.targetTranslationLanguage
        : DEFAULT_SETTINGS.languages.targetTranslationLanguage,
    },
    output: {
      defaultFormats: Array.isArray(output.defaultFormats)
        ? (output.defaultFormats.filter((f) => ['vtt', 'srt', 'txt', 'md', 'json'].includes(f as string)) as Array<'vtt' | 'srt' | 'txt' | 'md' | 'json'>)
        : DEFAULT_SETTINGS.output.defaultFormats,
      combinedOutput: typeof output.combinedOutput === 'boolean'
        ? output.combinedOutput
        : DEFAULT_SETTINGS.output.combinedOutput,
      includeTimestamps: typeof output.includeTimestamps === 'boolean'
        ? output.includeTimestamps
        : DEFAULT_SETTINGS.output.includeTimestamps,
      preserveSoundCues: typeof output.preserveSoundCues === 'boolean'
        ? output.preserveSoundCues
        : DEFAULT_SETTINGS.output.preserveSoundCues,
      defaultOutputDirectory: typeof output.defaultOutputDirectory === 'string'
        ? output.defaultOutputDirectory
        : DEFAULT_SETTINGS.output.defaultOutputDirectory,
    },
    engine: {
      channel: ['stable', 'nightly'].includes(engine.channel as string)
        ? (engine.channel as 'stable' | 'nightly')
        : DEFAULT_SETTINGS.engine.channel,
      enableRemoteEjs: typeof engine.enableRemoteEjs === 'boolean'
        ? engine.enableRemoteEjs
        : DEFAULT_SETTINGS.engine.enableRemoteEjs,
      concurrency,
      autoCheckUpdates: typeof engine.autoCheckUpdates === 'boolean'
        ? engine.autoCheckUpdates
        : DEFAULT_SETTINGS.engine.autoCheckUpdates,
      playlistSyncMode: engine.playlistSyncMode === 'auto' || engine.playlistSyncMode === 'manual'
        ? engine.playlistSyncMode
        : DEFAULT_SETTINGS.engine.playlistSyncMode,
      playlistSyncIntervalHours:
        typeof engine.playlistSyncIntervalHours === 'number' &&
        Number.isFinite(engine.playlistSyncIntervalHours) &&
        engine.playlistSyncIntervalHours >= 1 &&
        engine.playlistSyncIntervalHours <= 168
          ? Math.round(engine.playlistSyncIntervalHours)
          : DEFAULT_SETTINGS.engine.playlistSyncIntervalHours,
      playlistSyncOnStartup: typeof engine.playlistSyncOnStartup === 'boolean'
        ? engine.playlistSyncOnStartup
        : DEFAULT_SETTINGS.engine.playlistSyncOnStartup,
      idleShutdownMinutes:
        typeof engine.idleShutdownMinutes === 'number' &&
        Number.isFinite(engine.idleShutdownMinutes) &&
        engine.idleShutdownMinutes >= 0 &&
        engine.idleShutdownMinutes <= 1440
          ? Math.round(engine.idleShutdownMinutes)
          : DEFAULT_SETTINGS.engine.idleShutdownMinutes,
    },
    network: {
      proxyUrl: typeof network.proxyUrl === 'string' ? network.proxyUrl : null,
      cookieFile: typeof network.cookieFile === 'string' ? network.cookieFile : null,
    },
    extensions,
  };

  return {
    settings: merged,
    ignoredFields,
    preservedExtensions,
  };
}
