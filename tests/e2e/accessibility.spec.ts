import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.subtitleStudio = {
      discoverSources: async () => ({ sources: [], videos: [], unresolvedUrls: [] }),
      startJob: async () => ({ id: 'mock-1', state: 'running', totalItems: 1, completedCount: 0, failedCount: 0, createdAt: '', sourceUrls: [] }),
      pauseJob: async () => ({ success: true, state: 'paused' }),
      resumeJob: async () => ({ success: true, state: 'running' }),
      cancelJob: async () => ({ success: true, state: 'cancelled' }),
      retryItems: async () => ({ retriedCount: 0 }),
      listJobs: async () => ({ jobs: [], total: 0 }),
      getJob: async () => null,
      searchLibrary: async () => ({ items: [], total: 0 }),
      getTranscript: async () => null,
      chooseOutputDirectory: async () => null,
      revealPath: async () => true,
      openExternalYouTube: async () => true,
      getSettings: async () => ({
        schemaVersion: 1,
        general: {
          theme: 'system',
          locale: 'ru',
          autoRevealInFolder: false,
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
          defaultOutputDirectory: 'C:/Subtitles',
        },
        engine: {
          channel: 'stable',
          enableRemoteEjs: false,
          concurrency: 2,
        },
        network: {
          proxyUrl: null,
          cookieFile: null,
        },
      }),
      updateSettings: async (s) => s,
      importSettings: async () => ({ settings: {} as any, ignoredFields: [], preservedExtensions: [] }),
      exportSettings: async () => '{}',
      getDiagnostics: async () => ({
        generatedAt: new Date().toISOString(),
        versions: {
          appVersion: '1.0.0',
          electronVersion: '39.0.0',
          chromiumVersion: '134.0.0',
          nodeVersion: '24.0.0',
          ytDlpVersion: '2026.08.19',
          denoVersion: '2.9.6',
          platform: 'win32',
          arch: 'x64',
          osRelease: '10.0.22631',
        },
        health: [
          { name: 'yt-dlp', status: 'ok', message: 'stable@2026.08.19', timestamp: new Date().toISOString() },
          { name: 'deno', status: 'ok', message: 'Deno 2.9.6', timestamp: new Date().toISOString() },
          { name: 'storage', status: 'ok', message: 'Доступна для записи', timestamp: new Date().toISOString() },
          { name: 'binary-lock', status: 'ok', message: 'SHA-256 ok', timestamp: new Date().toISOString() },
          { name: 'network', status: 'ok', message: 'Доступен', timestamp: new Date().toISOString() },
        ],
        recentFailures: [],
        privacyDisclaimer: 'No credentials stored',
      }),
    };
  });
});

test('Zero horizontal overflow at 1280x720 and 1440x900', async ({ page }) => {
  // Test 1280x720
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');

  const screens = ['new', 'queue', 'library', 'settings', 'diagnostics'];
  for (const screen of screens) {
    await page.click(`button[data-screen="${screen}"]`);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  }

  // Test 1440x900
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const screen of screens) {
    await page.click(`button[data-screen="${screen}"]`);
    const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    const clientWidth = await page.evaluate(() => document.documentElement.clientWidth);
    expect(scrollWidth).toBeLessThanOrEqual(clientWidth);
  }
});

test('No duplicate DOM IDs exist', async ({ page }) => {
  await page.goto('/');

  const duplicates = await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
    const seen = new Set<string>();
    const dupes: string[] = [];
    for (const id of ids) {
      if (seen.has(id)) dupes.push(id);
      seen.add(id);
    }
    return dupes;
  });

  expect(duplicates).toEqual([]);
});

test('Skip link targets main landmark', async ({ page }) => {
  await page.goto('/');

  const skipLink = page.locator('.skip-link');
  await expect(skipLink).toBeAttached();
  await expect(skipLink).toHaveAttribute('href', '#main');

  const main = page.locator('#main');
  await expect(main).toBeAttached();
  await expect(main).toHaveAttribute('tabindex', '-1');
});

test('Interactive controls have accessible names', async ({ page }) => {
  await page.goto('/');

  const unnamedButtons = await page.evaluate(() => {
    const buttons = Array.from(document.querySelectorAll('button'));
    const invalid: string[] = [];
    for (const btn of buttons) {
      const text = btn.innerText?.trim();
      const label = btn.getAttribute('aria-label') || btn.getAttribute('title');
      if (!text && !label) {
        invalid.push(btn.outerHTML.slice(0, 50));
      }
    }
    return invalid;
  });

  expect(unnamedButtons).toEqual([]);
});
