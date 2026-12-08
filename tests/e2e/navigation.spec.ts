import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  // Inject mock subtitleStudio API before navigation if running in browser test environment
  await page.addInitScript(() => {
    window.subtitleStudio = {
      discoverSources: async (req) => ({
        sources: req.urls.map((u) => ({ id: 'src_1', canonicalUrl: u, kind: 'video', parsedId: 'vid1' })),
        videos: [
          { videoId: 'vid1', title: 'Test Video 1', channelTitle: 'Test Channel', isShort: false, durationSeconds: 120 },
        ],
        unresolvedUrls: [],
      }),
      startJob: async (req) => ({
        id: 'mock-job-1',
        state: 'running',
        totalItems: req.selectedVideoIds.length,
        completedCount: 0,
        failedCount: 0,
        createdAt: new Date().toISOString(),
        sourceUrls: req.sourceUrls,
      }),
      pauseJob: async () => ({ success: true, state: 'paused' }),
      resumeJob: async () => ({ success: true, state: 'running' }),
      cancelJob: async () => ({ success: true, state: 'cancelled' }),
      retryItems: async () => ({ retriedCount: 1 }),
      listJobs: async () => ({
        jobs: [
          {
            id: 'mock-job-1',
            state: 'running',
            totalItems: 5,
            completedCount: 2,
            failedCount: 0,
            createdAt: new Date().toISOString(),
            sourceUrls: ['https://youtube.com/watch?v=vid1'],
          },
        ],
        total: 1,
      }),
      getJob: async (jobId) => ({
        id: jobId,
        taskRevision: 1,
        state: 'running',
        spec: {
          schemaVersion: 1,
          sourceUrls: ['https://youtube.com/watch?v=vid1'],
          selectedVideoIds: ['vid1'],
          selectionOrder: ['vid1'],
          languagePriority: ['ru'],
          manualPolicy: 'prefer',
          automaticPolicy: 'fallback',
          translationFallback: { enabled: false, targetLanguage: null },
          formats: ['txt'],
          combinedOutput: true,
          includeTimestamps: false,
          preserveSoundCues: true,
          outputDirectory: 'C:/Subtitles',
          concurrency: 2,
          engineLockSha256: 'pinned',
        },
        items: [
          {
            id: 'item-1',
            jobId,
            videoId: 'vid1',
            title: 'Test Video 1',
            channelTitle: 'Test Channel',
            status: 'running',
            attempt: 1,
            selectedLanguage: 'ru',
            captionKind: 'manual',
            rawArtifactSha256: null,
            normalizedArtifactSha256: null,
            errorCode: null,
            errorMessage: null,
          },
        ],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }),
      searchLibrary: async (req) => ({
        items: [
          {
            videoId: 'vid1',
            title: 'Context Engineering: from prompts to systems',
            channelTitle: 'Agentic Coding',
            sourceUrl: 'https://youtube.com/watch?v=vid1',
            languageCode: 'en',
            captionKind: 'automatic',
            extractedAt: new Date().toISOString(),
            rawArtifactSha256: 'sha-mock',
            normalizedArtifactSha256: 'sha-norm-mock',
            plainTextPreview: 'Agent orchestration is less about adding more agents...',
          },
        ],
        total: 1,
      }),
      getTranscript: async (videoId) => ({
        videoId,
        title: 'Context Engineering: from prompts to systems',
        channelTitle: 'Agentic Coding',
        sourceUrl: `https://youtube.com/watch?v=${videoId}`,
        languageCode: 'en',
        captionKind: 'automatic',
        extractedAt: new Date().toISOString(),
        rawArtifactSha256: 'sha-mock',
        normalizedArtifactSha256: 'sha-norm-mock',
        plainTextPreview: 'Agent orchestration is less about adding more agents...',
        rawArtifactPath: 'C:/Subtitles/raw/vid1.vtt',
        normalizedArtifactPath: 'C:/Subtitles/vid1.txt',
        cues: [{ startMs: 0, endMs: 2000, text: 'Agent orchestration' }],
        plainText: 'Agent orchestration is less about adding more agents...',
      }),
      chooseOutputDirectory: async () => 'C:/CustomSubtitles',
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
      exportSettings: async () => JSON.stringify({ schemaVersion: 1 }),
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

test('Navigation transitions between screens and updates breadcrumbs', async ({ page }) => {
  await page.goto('/');

  // Initial screen should be "new"
  await expect(page.locator('#breadcrumb')).toHaveText('Новая выгрузка');
  await expect(page.locator('button[data-screen="new"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('section[data-screen-panel="new"]')).toBeVisible();

  // Navigate to Queue
  await page.click('button[data-screen="queue"]');
  await expect(page.locator('#breadcrumb')).toHaveText('Очередь');
  await expect(page.locator('button[data-screen="queue"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('section[data-screen-panel="queue"]')).toBeVisible();
  await expect(page.locator('section[data-screen-panel="new"]')).not.toBeVisible();

  // Navigate to Library
  await page.click('button[data-screen="library"]');
  await expect(page.locator('#breadcrumb')).toHaveText('Библиотека');
  await expect(page.locator('button[data-screen="library"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('section[data-screen-panel="library"]')).toBeVisible();

  // Navigate to Settings
  await page.click('button[data-screen="settings"]');
  await expect(page.locator('#breadcrumb')).toHaveText('Настройки');
  await expect(page.locator('button[data-screen="settings"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('section[data-screen-panel="settings"]')).toBeVisible();

  // Navigate to Diagnostics
  await page.click('button[data-screen="diagnostics"]');
  await expect(page.locator('#breadcrumb')).toHaveText('Диагностика');
  await expect(page.locator('button[data-screen="diagnostics"]')).toHaveAttribute('aria-current', 'page');
  await expect(page.locator('section[data-screen-panel="diagnostics"]')).toBeVisible();
});

test('Theme toggle flips between dark and light themes', async ({ page }) => {
  await page.goto('/');

  const html = page.locator('html');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).toHaveAttribute('data-mantine-color-scheme', 'dark');

  // Click theme toggle -> switches to light
  await page.click('#themeToggle');
  await expect(html).toHaveAttribute('data-theme', 'light');
  await expect(html).toHaveAttribute('data-mantine-color-scheme', 'light');

  // Click again -> switches back to dark
  await page.click('#themeToggle');
  await expect(html).toHaveAttribute('data-theme', 'dark');
  await expect(html).toHaveAttribute('data-mantine-color-scheme', 'dark');
});

test('Analyze button enables on URL input and keyboard shortcut N works', async ({ page }) => {
  await page.goto('/');

  // On new screen, button is initially disabled
  const analyzeBtn = page.locator('#analyzeButton');
  await expect(analyzeBtn).toBeDisabled();

  // Type URL
  await page.fill('#urlInput', 'https://www.youtube.com/watch?v=vid1');
  await expect(analyzeBtn).toBeEnabled();

  // Switch screen to queue
  await page.click('button[data-screen="queue"]');
  await expect(page.locator('#breadcrumb')).toHaveText('Очередь');

  // Click outside inputs and press 'n'
  await page.locator('body').click();
  await page.keyboard.press('n');
  await expect(page.locator('#breadcrumb')).toHaveText('Новая выгрузка');
});

test('RU/EN language switcher translates navigation and screens cleanly', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#breadcrumb')).toHaveText('Новая выгрузка');

  await page.click('#langToggleEn');
  await expect(page.locator('#breadcrumb')).toHaveText('New Export');
  await expect(page.locator('button[data-screen="queue"]')).toContainText('Queue');

  await page.click('button[data-screen="settings"]');
  await expect(page.locator('#breadcrumb')).toHaveText('Settings');

  await page.click('#langToggleRu');
  await expect(page.locator('#breadcrumb')).toHaveText('Настройки');
});

test('My Playlists button opens external tab and Clear Queue works', async ({ page }) => {
  let cleared = false;
  await page.addInitScript(() => {
    (window as any).__cleared = false;
    const orig = (window as any).subtitleStudio;
    (window as any).subtitleStudio = {
      ...orig,
      listJobs: async () => ({
        total: 1,
        jobs: [
          {
            id: 'done-1',
            state: 'completed',
            totalItems: 2,
            completedItems: 2,
            failedItems: 0,
            createdAt: new Date().toISOString(),
            outputDirectory: 'C:/Subtitles',
          },
        ],
      }),
      clearFinishedJobs: async () => {
        (window as any).__cleared = true;
        return { deletedCount: 1 };
      },
    };
  });

  await page.goto('/');
  const popupPromise = page.waitForEvent('popup');
  await page.click('#myPlaylistsButton');
  const popup = await popupPromise;
  expect(decodeURIComponent(popup.url())).toContain('youtube.com/feed/playlists');
  await popup.close();

  await page.click('button[data-screen="queue"]');
  page.on('dialog', (d) => d.accept());
  await expect(page.locator('#clearQueueButton')).toBeEnabled();
  await page.click('#clearQueueButton');
  cleared = await page.evaluate(() => (window as any).__cleared);
  expect(cleared).toBe(true);
});
