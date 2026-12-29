import { app, BrowserWindow, dialog } from 'electron';
import { join, dirname } from 'node:path';
import { existsSync, appendFileSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { getAppPaths, getEffectiveCookiesFile, getEffectiveProxy } from './paths.ts';
import { resolveEffectiveYtDlp } from '@subtitle-studio/ytdlp';
import { logger, cleanupOrphanedTempDirs } from '@subtitle-studio/core';

export function logStartup(msg: string): void {
  try {
    const p = join(app.getPath('userData'), 'logs', 'startup.log');
    const d = dirname(p);
    if (!existsSync(d)) mkdirSync(d, { recursive: true });
    if (existsSync(p) && statSync(p).size > 256 * 1024) {
      const prev = join(d, 'startup.prev.log');
      if (existsSync(prev)) rmSync(prev, { force: true });
      renameSync(p, prev);
    }
    appendFileSync(p, `[${new Date().toISOString()}] ${msg}\n`);
  } catch {}
}
import { applySecurityRestrictions, SECURE_WEB_PREFERENCES, setupSecurityHeaders } from './security.ts';
import { registerCustomProtocol } from './protocol.ts';
import { registerIpcHandlers } from './ipc.ts';
import {
  openDatabase,
  JobsRepository,
  JobItemsRepository,
  TranscriptsRepository,
  SettingsRepository,
} from '@subtitle-studio/persistence';
import { JobScheduler } from './jobScheduler.ts';
import { reconcileOnStartup } from './reconciler.ts';

let mainWindow: BrowserWindow | null = null;
let activeScheduler: JobScheduler | null = null;
let activeDb: ReturnType<typeof openDatabase> | null = null;

async function createWindow(): Promise<BrowserWindow> {
  logStartup(`1. createWindow started. userData: ${app.getPath('userData')}`);
  const paths = getAppPaths();
  logger.init(paths.logsDir);
  logStartup('2. getAppPaths ok');
  const db = openDatabase(paths.databasePath);
  activeDb = db;
  logStartup('3. openDatabase ok');

  const jobsRepo = new JobsRepository(db);
  const itemsRepo = new JobItemsRepository(db);
  const transcriptsRepo = new TranscriptsRepository(db);
  const settingsRepo = new SettingsRepository(db);

  // Crash / startup reconciliation (AT-026)
  reconcileOnStartup(itemsRepo, jobsRepo);

  const initialSettings = settingsRepo.getSettings();
  const knownOutputDirs = [
    initialSettings.output.defaultOutputDirectory,
    ...jobsRepo.listJobs(50, 0).jobs.map((j) => j.outputDirectory),
  ].filter(Boolean);
  cleanupOrphanedTempDirs(knownOutputDirs, new Set(), 24);
  const effectiveEngine = await resolveEffectiveYtDlp({
    bundledPath: paths.bundledYtDlpPath,
    overrideDir: paths.overrideBinDir,
  });
  paths.ytDlpPath = effectiveEngine.executablePath;

  const scheduler = new JobScheduler(jobsRepo, itemsRepo, transcriptsRepo, {
    executablePath: effectiveEngine.executablePath,
    jsRuntimePath: paths.denoPath,
    cookiesFile: getEffectiveCookiesFile(initialSettings.network.cookieFile, paths.cookiesDir),
    proxyUrl: getEffectiveProxy(initialSettings.network.proxyUrl),
    defaultConcurrency: initialSettings.engine.concurrency || 1,
  });
  activeScheduler = scheduler;

  const preloadPath = [
    join(__dirname, '../preload/index.cjs'),
    join(__dirname, '../preload/index.js'),
  ].find((p) => existsSync(p)) || join(__dirname, '../preload/index.cjs');
  logStartup('4. Preload path: ' + preloadPath);

  const iconCandidate = [
    join(paths.binDir, '../../icon.ico'),
    join(paths.binDir, '../../icon.png'),
    join(__dirname, '../../resources/icon.ico'),
    join(__dirname, '../renderer/assets/icon.ico'),
    join(process.resourcesPath, 'icon.ico'),
  ].find((p) => existsSync(p));

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1280,
    minHeight: 720,
    icon: iconCandidate,
    webPreferences: {
      ...SECURE_WEB_PREFERENCES,
      preload: preloadPath,
    },
    show: false,
    title: 'Subtitle Studio',
    autoHideMenuBar: true,
  });
  logStartup('5. BrowserWindow created');

  applySecurityRestrictions(win);
  setupSecurityHeaders(win.webContents.session);

  registerIpcHandlers(
    win,
    paths,
    { jobs: jobsRepo, items: itemsRepo, transcripts: transcriptsRepo, settings: settingsRepo },
    scheduler
  );
  logStartup('6. IPC handlers registered');

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    logStartup(`did-fail-load: ${errorCode} ${errorDescription} url: ${validatedURL}`);
    console.error(`Failed to load ${validatedURL}: ${errorCode} ${errorDescription}`);
    dialog.showErrorBox('Ошибка загрузки интерфейса', `Не удалось загрузить ${validatedURL}\nКод: ${errorCode} (${errorDescription})`);
  });

  win.webContents.on('did-finish-load', () => {
    logStartup('did-finish-load ok');
  });

  win.once('ready-to-show', () => {
    logStartup('ready-to-show fired -> calling win.show()');
    win.show();
  });

  setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) {
      logStartup('Timeout fallback -> calling win.show()');
      win.show();
    }
  }, 1000);

  if (process.env.VITE_DEV_SERVER_URL) {
    logStartup('Loading dev server URL');
    await win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    logStartup('Registering custom protocol and loading app://studio/index.html');
    registerCustomProtocol(join(__dirname, '../renderer'));
    await win.loadURL('app://studio/index.html');
    logStartup('loadURL finished ok');
  }

  return win;
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err);
  dialog.showErrorBox('Ошибка приложения', `Неперехваченная ошибка: ${err.message}\n${err.stack || ''}`);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Rejection:', reason);
  const err = reason instanceof Error ? reason : new Error(String(reason));
  dialog.showErrorBox('Ошибка запуска', `Сбой при инициализации: ${err.message}\n${err.stack || ''}`);
});

app.whenReady().then(async () => {
  try {
    mainWindow = await createWindow();
  } catch (err) {
    console.error('Failed to create window:', err);
    dialog.showErrorBox('Ошибка запуска окна', `${(err as Error).message}\n${(err as Error).stack || ''}`);
  }

  app.on('activate', async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      try {
        mainWindow = await createWindow();
      } catch (err) {
        console.error('Failed to recreate window:', err);
      }
    }
  });
});

app.on('before-quit', () => {
  try {
    activeScheduler?.shutdownAll();
  } catch (err) {
    console.warn('before-quit scheduler shutdown warning:', err);
  }
  try {
    activeDb?.close();
    activeDb = null;
  } catch (err) {
    console.warn('before-quit db close warning:', err);
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
