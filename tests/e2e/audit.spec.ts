import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).subtitleStudio = {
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
      updateSettings: async (s: any) => s,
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

for (const width of [390, 768, 1280, 1440]) {
  test(`UI invariants at ${width}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => {
      if (['error', 'warning'].includes(m.type())) errors.push(m.text());
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    for (const screen of ['new', 'queue', 'library', 'settings', 'diagnostics']) {
      await page.locator(`button[data-screen="${screen}"]`).click();
      await expect(page.locator('#main')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
      expect(await page.locator('body').innerText()).not.toMatch(/\{\{[^}]+\}\}/);
      // overflow:hidden must not conceal actionable controls outside the viewport.
      for (const button of await page.locator('#main button:visible').all()) {
        const b = await button.boundingBox();
        if (b) {
          expect(b.x).toBeGreaterThanOrEqual(0);
          expect(b.x + b.width).toBeLessThanOrEqual(width + 1);
        }
      }
    }
    expect(errors).toEqual([]);
  });
}

test('settings load failure is recoverable and does not leak to console', async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).subtitleStudio.getSettings = async () => {
      throw new Error('SYNTH_NETWORK_FAILURE');
    };
  });
  const errors: string[] = [];
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type())) errors.push(m.text());
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('button', { name: /Повторить/i })).toBeVisible();
  expect(errors).toEqual([]);
});
