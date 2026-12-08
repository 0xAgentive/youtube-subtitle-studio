import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';

const execFileAsync = promisify(execFile);

export type EngineChannel = 'stable' | 'nightly';
export type EngineSource = 'bundled' | 'override';

export interface YtDlpReleaseInfo {
  channel: EngineChannel;
  version: string;
  publishedAt: string;
  releaseUrl: string;
  assetUrl: string;
  assetSizeBytes: number;
  sha256: string;
  commit?: string;
}

export interface EngineOverrideLock {
  schemaVersion: 1;
  id: 'yt-dlp';
  version: string;
  channel: EngineChannel;
  sha256: string;
  sizeBytes: number;
  assetUrl: string;
  updatedAt: string;
}

export interface EffectiveYtDlp {
  executablePath: string;
  source: EngineSource;
  version: string | null;
  sha256?: string;
  channel?: EngineChannel;
}

export interface UpgradeYtDlpOptions {
  overrideDir: string;
  channel: EngineChannel;
  targetVersion?: string;
  proxyUrl?: string;
  force?: boolean;
  currentVersion?: string | null;
  fetchImpl?: typeof fetch;
  versionProbeImpl?: (exePath: string) => Promise<string>;
}

export interface UpgradeYtDlpResult {
  upgraded: boolean;
  alreadyUpToDate: boolean;
  previousVersion: string | null;
  version: string;
  channel: EngineChannel;
  sha256: string;
  sizeBytes: number;
  executablePath: string;
  source: 'override';
}

export interface RollbackYtDlpResult {
  rolledBack: boolean;
  source: EngineSource;
  version: string | null;
  executablePath: string;
}

const RELEASE_REPOS: Record<EngineChannel, string> = {
  stable: 'yt-dlp/yt-dlp',
  nightly: 'yt-dlp/yt-dlp-nightly-builds',
};

const USER_AGENT = 'SubtitleStudio-EngineUpdater/1.0';
const versionCache = new Map<string, { mtimeMs: number; size: number; version: string }>();

export function clearYtDlpVersionCache(): void {
  versionCache.clear();
}

export function parseSha256Sums(sumsText: string, assetName = 'yt-dlp.exe'): string {
  const lines = sumsText.split(/\r?\n/u);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/u);
    if (!match) continue;
    const [, hash, name] = match;
    if (name.trim() === assetName) {
      return hash.toLowerCase();
    }
  }
  throw new Error(`sha256sums_missing_entry:${assetName}`);
}

export async function computeFileSha256(filePath: string): Promise<string> {
  const buf = await readFile(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

export async function getYtDlpVersion(executablePath: string): Promise<string | null> {
  if (!existsSync(executablePath)) return null;
  try {
    const st = await stat(executablePath);
    const cached = versionCache.get(executablePath);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.version;
    }

    const isNodeScript = executablePath.endsWith('.js') || executablePath.endsWith('.mjs');
    const exe = isNodeScript ? process.execPath : executablePath;
    const args = isNodeScript ? [executablePath, '--version'] : ['--version'];
    const { stdout } = await execFileAsync(exe, args, {
      windowsHide: true,
      timeout: 6000,
    });
    const version = stdout.trim();
    if (!version) return null;
    versionCache.set(executablePath, { mtimeMs: st.mtimeMs, size: st.size, version });
    return version;
  } catch {
    return null;
  }
}

async function fetchTextWithOptionalProxy(
  url: string,
  proxyUrl?: string,
  fetchImpl?: typeof fetch
): Promise<string> {
  if (proxyUrl && !fetchImpl) {
    const { stdout } = await execFileAsync(
      'curl.exe',
      ['-fsSL', '--max-time', '20', '-A', USER_AGENT, '-x', proxyUrl, url],
      { windowsHide: true, timeout: 25000, maxBuffer: 5 * 1024 * 1024 }
    );
    return stdout;
  }
  const doFetch = fetchImpl || fetch;
  const res = await doFetch(url, {
    headers: {
      'User-Agent': USER_AGENT,
      Accept: 'application/vnd.github+json',
    },
  });
  if (!res.ok) {
    throw new Error(`http_${res.status}:${url}`);
  }
  return await res.text();
}

async function downloadBinaryWithOptionalProxy(
  url: string,
  destPath: string,
  proxyUrl?: string,
  fetchImpl?: typeof fetch
): Promise<void> {
  if (proxyUrl && !fetchImpl) {
    await execFileAsync(
      'curl.exe',
      ['-fsSL', '--max-time', '120', '-A', USER_AGENT, '-x', proxyUrl, '-o', destPath, url],
      { windowsHide: true, timeout: 130000 }
    );
    return;
  }
  const doFetch = fetchImpl || fetch;
  const res = await doFetch(url, {
    headers: { 'User-Agent': USER_AGENT },
  });
  if (!res.ok || !res.body) {
    throw new Error(`download_failed_http_${res.status}:${url}`);
  }
  const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  await pipeline(nodeStream, createWriteStream(destPath));
}

export async function fetchYtDlpReleaseInfo(opts: {
  channel: EngineChannel;
  version?: string;
  proxyUrl?: string;
  fetchImpl?: typeof fetch;
}): Promise<YtDlpReleaseInfo> {
  const repo = RELEASE_REPOS[opts.channel] || RELEASE_REPOS.stable;
  const apiUrl = opts.version
    ? `https://api.github.com/repos/${repo}/releases/tags/${encodeURIComponent(opts.version)}`
    : `https://api.github.com/repos/${repo}/releases/latest`;

  const rawJson = await fetchTextWithOptionalProxy(apiUrl, opts.proxyUrl, opts.fetchImpl);
  const release = JSON.parse(rawJson) as {
    tag_name?: string;
    published_at?: string;
    html_url?: string;
    target_commitish?: string;
    assets?: Array<{ name: string; browser_download_url: string; size: number }>;
  };

  const version = (release.tag_name || '').trim();
  if (!version) throw new Error('release_missing_tag_name');

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const exeAsset = assets.find((a) => a.name === 'yt-dlp.exe');
  const sumsAsset = assets.find((a) => a.name === 'SHA2-256SUMS');

  if (!exeAsset?.browser_download_url) {
    throw new Error(`release_missing_asset:yt-dlp.exe:${version}`);
  }
  if (!sumsAsset?.browser_download_url) {
    throw new Error(`release_missing_asset:SHA2-256SUMS:${version}`);
  }

  const sumsText = await fetchTextWithOptionalProxy(
    sumsAsset.browser_download_url,
    opts.proxyUrl,
    opts.fetchImpl
  );
  const sha256 = parseSha256Sums(sumsText, 'yt-dlp.exe');

  return {
    channel: opts.channel,
    version,
    publishedAt: release.published_at || new Date().toISOString(),
    releaseUrl: release.html_url || `https://github.com/${repo}/releases/tag/${version}`,
    assetUrl: exeAsset.browser_download_url,
    assetSizeBytes: exeAsset.size || 0,
    sha256,
    commit: release.target_commitish,
  };
}

export async function resolveEffectiveYtDlp(opts: {
  bundledPath: string;
  overrideDir: string;
}): Promise<EffectiveYtDlp> {
  const overrideLockPath = join(opts.overrideDir, 'ENGINE_OVERRIDE.json');
  const overrideExePath = join(opts.overrideDir, 'yt-dlp.exe');

  if (existsSync(overrideLockPath) && existsSync(overrideExePath)) {
    try {
      const lock = JSON.parse(await readFile(overrideLockPath, 'utf8')) as EngineOverrideLock;
      const st = await stat(overrideExePath);
      const actualHash = await computeFileSha256(overrideExePath);
      if (
        lock.id === 'yt-dlp' &&
        lock.sha256 &&
        actualHash.toLowerCase() === lock.sha256.toLowerCase() &&
        (!lock.sizeBytes || st.size === lock.sizeBytes)
      ) {
        return {
          executablePath: overrideExePath,
          source: 'override',
          version: lock.version,
          sha256: actualHash,
          channel: lock.channel,
        };
      }
    } catch {
      // Fall through to bundled binary if override lock or file is corrupt
    }
  }

  const bundledVersion = await getYtDlpVersion(opts.bundledPath);
  return {
    executablePath: opts.bundledPath,
    source: 'bundled',
    version: bundledVersion,
  };
}

export async function upgradeYtDlpEngine(opts: UpgradeYtDlpOptions): Promise<UpgradeYtDlpResult> {
  const release = await fetchYtDlpReleaseInfo({
    channel: opts.channel,
    version: opts.targetVersion,
    proxyUrl: opts.proxyUrl,
    fetchImpl: opts.fetchImpl,
  });

  if (!opts.force && opts.currentVersion && opts.currentVersion === release.version) {
    const existingExe = join(opts.overrideDir, 'yt-dlp.exe');
    return {
      upgraded: false,
      alreadyUpToDate: true,
      previousVersion: opts.currentVersion,
      version: release.version,
      channel: opts.channel,
      sha256: release.sha256,
      sizeBytes: release.assetSizeBytes,
      executablePath: existingExe,
      source: 'override',
    };
  }

  const stagingDir = join(opts.overrideDir, '.staging');
  await mkdir(opts.overrideDir, { recursive: true });
  await mkdir(stagingDir, { recursive: true });

  const stagedExe = join(stagingDir, 'yt-dlp.exe');
  try {
    await downloadBinaryWithOptionalProxy(
      release.assetUrl,
      stagedExe,
      opts.proxyUrl,
      opts.fetchImpl
    );

    const actualSha = await computeFileSha256(stagedExe);
    if (actualSha.toLowerCase() !== release.sha256.toLowerCase()) {
      throw new Error(`sha256_mismatch:expected=${release.sha256}:actual=${actualSha}`);
    }

    const probeFn = opts.versionProbeImpl || getYtDlpVersion;
    const probedVersion = await probeFn(stagedExe);
    if (!probedVersion) {
      throw new Error('smoke_test_failed:yt_dlp_version_empty');
    }

    const stagedStat = await stat(stagedExe);
    const finalExe = join(opts.overrideDir, 'yt-dlp.exe');
    const backupExe = join(opts.overrideDir, 'yt-dlp.exe.bak');
    const lockPath = join(opts.overrideDir, 'ENGINE_OVERRIDE.json');
    const rollbackLockPath = join(opts.overrideDir, 'ENGINE_OVERRIDE.rollback.json');

    if (existsSync(finalExe)) {
      await copyFile(finalExe, backupExe);
    }
    if (existsSync(lockPath)) {
      await copyFile(lockPath, rollbackLockPath);
    }

    await rename(stagedExe, finalExe);
    clearYtDlpVersionCache();

    const newLock: EngineOverrideLock = {
      schemaVersion: 1,
      id: 'yt-dlp',
      version: probedVersion || release.version,
      channel: opts.channel,
      sha256: actualSha,
      sizeBytes: stagedStat.size,
      assetUrl: release.assetUrl,
      updatedAt: new Date().toISOString(),
    };
    await writeFile(lockPath, JSON.stringify(newLock, null, 2), 'utf8');

    return {
      upgraded: true,
      alreadyUpToDate: false,
      previousVersion: opts.currentVersion ?? null,
      version: newLock.version,
      channel: opts.channel,
      sha256: actualSha,
      sizeBytes: stagedStat.size,
      executablePath: finalExe,
      source: 'override',
    };
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function rollbackYtDlpEngine(opts: {
  overrideDir: string;
  bundledPath: string;
}): Promise<RollbackYtDlpResult> {
  const finalExe = join(opts.overrideDir, 'yt-dlp.exe');
  const backupExe = join(opts.overrideDir, 'yt-dlp.exe.bak');
  const lockPath = join(opts.overrideDir, 'ENGINE_OVERRIDE.json');
  const rollbackLockPath = join(opts.overrideDir, 'ENGINE_OVERRIDE.rollback.json');

  clearYtDlpVersionCache();

  if (existsSync(backupExe) && existsSync(rollbackLockPath)) {
    const prevLock = JSON.parse(await readFile(rollbackLockPath, 'utf8')) as EngineOverrideLock;
    const backupHash = await computeFileSha256(backupExe);
    if (backupHash.toLowerCase() === prevLock.sha256.toLowerCase()) {
      await rename(backupExe, finalExe);
      await rename(rollbackLockPath, lockPath);
      return {
        rolledBack: true,
        source: 'override',
        version: prevLock.version,
        executablePath: finalExe,
      };
    }
  }

  // Revert to bundled binary by removing override
  await rm(finalExe, { force: true }).catch(() => {});
  await rm(lockPath, { force: true }).catch(() => {});
  await rm(backupExe, { force: true }).catch(() => {});
  await rm(rollbackLockPath, { force: true }).catch(() => {});

  const bundledVersion = await getYtDlpVersion(opts.bundledPath);
  return {
    rolledBack: true,
    source: 'bundled',
    version: bundledVersion,
    executablePath: opts.bundledPath,
  };
}
