import { app } from 'electron';
import { join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';

export interface AppPaths {
  userData: string;
  databasePath: string;
  logsDir: string;
  cookiesDir: string;
  binDir: string;
  overrideBinDir: string;
  bundledYtDlpPath: string;
  ytDlpPath: string;
  denoPath: string;
  lockFilePath: string;
}

export function getAppPaths(): AppPaths {
  const isDev = !app.isPackaged;
  const userData = app.getPath('userData');
  const logsDir = join(userData, 'logs');
  const cookiesDir = join(userData, 'user_cookies');
  const databasePath = join(userData, 'subtitle-studio.db');

  if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
  if (!existsSync(cookiesDir)) mkdirSync(cookiesDir, { recursive: true });

  const root = isDev
    ? (existsSync(join(__dirname, '..', '..', 'resources'))
        ? join(__dirname, '..', '..')
        : join(__dirname, '..', '..', '..'))
    : process.resourcesPath;

  const binDir = join(root, 'resources', 'bin', 'win32-x64');
  const overrideBinDir = join(userData, 'bin', 'win32-x64');
  const lockFilePath = join(root, 'resources', 'BINARY_LOCK.json');
  const bundledYtDlpPath = join(binDir, 'yt-dlp.exe');
  const ytDlpPath = bundledYtDlpPath;
  const denoPath = join(binDir, 'deno.exe');

  return {
    userData,
    databasePath,
    logsDir,
    cookiesDir,
    binDir,
    overrideBinDir,
    bundledYtDlpPath,
    ytDlpPath,
    denoPath,
    lockFilePath,
  };
}

export function getEffectiveCookiesFile(customFile?: string | null, cookiesDir?: string): string | undefined {
  if (customFile && existsSync(customFile)) return customFile;
  if (cookiesDir) {
    const defaultFile = join(cookiesDir, 'cookies.txt');
    if (existsSync(defaultFile)) return defaultFile;
  }
  return undefined;
}

import { normalizeProxyUrl } from '@subtitle-studio/core';

export function getEffectiveProxy(customProxy?: string | null): string | undefined {
  if (customProxy && customProxy.trim()) {
    const normalized = normalizeProxyUrl(customProxy.trim());
    return normalized || undefined;
  }
  const envProxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
  if (envProxy && envProxy.trim()) {
    const normalized = normalizeProxyUrl(envProxy.trim());
    return normalized || undefined;
  }
  return undefined;
}
