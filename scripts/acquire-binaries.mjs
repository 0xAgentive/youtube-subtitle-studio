import { createHash } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { execFile } from 'node:child_process';
import { promisify, parseArgs } from 'node:util';
import { fetchYtDlpReleaseInfo } from '../packages/ytdlp/src/engineUpdater.ts';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const RESOURCES = join(ROOT, 'resources');
const TARGET_DIR = join(RESOURCES, 'bin', 'win32-x64');
const STAGING_DIR = join(RESOURCES, '.staging');
const LOCK_FILE = join(RESOURCES, 'BINARY_LOCK.json');
const ROLLBACK_LOCK_FILE = join(RESOURCES, 'BINARY_LOCK.rollback.json');

const DEFAULT_YTDLP_CONFIG = {
  version: '2026.08.19',
  commit: '3a08bea',
  url: 'https://github.com/yt-dlp/yt-dlp/releases/download/2026.08.19/yt-dlp.exe',
  expectedSha256: '66674953fe251b89f4d08c5f0e35e0728679bd67ab3d7d05c0562af101dd3e7a',
};

const DENO_CONFIG = {
  version: '2.9.6',
  commit: 'e518fbd',
  url: 'https://github.com/denoland/deno/releases/download/v2.9.6/deno-x86_64-pc-windows-msvc.zip',
  expectedZipSha256: '15e5300b0ba3c3695a7621d90160a746ec9e710228cee639afa9d580f6e3cd11',
};

async function sha256File(path) {
  const buf = await readFile(path);
  return createHash('sha256').update(buf).digest('hex');
}

async function downloadFile(url, destPath) {
  console.log(`Downloading ${url}...`);
  const proxy = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
  if (proxy) {
    await execFileAsync('curl.exe', ['-fsSL', '--max-time', '120', '-A', 'SubtitleStudio-Acquisition/1.0', '-x', proxy, '-o', destPath, url], {
      windowsHide: true,
    });
    return;
  }
  const res = await fetch(url, { headers: { 'User-Agent': 'SubtitleStudio-Acquisition/1.0' } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  const fileStream = createWriteStream(destPath);
  await pipeline(res.body, fileStream);
}

async function main() {
  const { values } = parseArgs({
    options: {
      'ytdlp-latest': { type: 'boolean', default: false },
      'ytdlp-version': { type: 'string' },
      'ytdlp-only': { type: 'boolean', default: false },
      channel: { type: 'string', default: 'stable' },
    },
    strict: false,
  });

  await mkdir(TARGET_DIR, { recursive: true });
  await mkdir(STAGING_DIR, { recursive: true });

  // 1. Backup previous lock if present
  let existingLock = null;
  try {
    const currentLockRaw = await readFile(LOCK_FILE, 'utf8');
    existingLock = JSON.parse(currentLockRaw);
    await writeFile(ROLLBACK_LOCK_FILE, currentLockRaw, 'utf8');
  } catch {
    // No prior lock to backup
  }

  // 2. Resolve yt-dlp target release
  let ytdlpTarget = DEFAULT_YTDLP_CONFIG;
  if (values['ytdlp-latest'] || values['ytdlp-version']) {
    const channel = values.channel === 'nightly' ? 'nightly' : 'stable';
    const proxyUrl = process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.ALL_PROXY;
    console.log(`Fetching yt-dlp release info (channel: ${channel}, version: ${values['ytdlp-version'] || 'latest'})...`);
    const release = await fetchYtDlpReleaseInfo({
      channel,
      version: values['ytdlp-version'],
      proxyUrl,
    });
    ytdlpTarget = {
      version: release.version,
      commit: (release.commit || 'release').slice(0, 7),
      url: release.assetUrl,
      expectedSha256: release.sha256,
    };
    console.log(`Resolved yt-dlp ${ytdlpTarget.version} (SHA-256: ${ytdlpTarget.expectedSha256.slice(0, 16)}...)`);
  }

  // 3. Download and verify yt-dlp.exe
  const stagedYtDlp = join(STAGING_DIR, 'yt-dlp.exe');
  await downloadFile(ytdlpTarget.url, stagedYtDlp);
  const ytDlpHash = await sha256File(stagedYtDlp);
  if (ytDlpHash.toLowerCase() !== ytdlpTarget.expectedSha256.toLowerCase()) {
    throw new Error(`yt-dlp SHA-256 mismatch: got ${ytDlpHash}, expected ${ytdlpTarget.expectedSha256}`);
  }
  const ytDlpStat = await stat(stagedYtDlp);

  const finalYtDlp = join(TARGET_DIR, 'yt-dlp.exe');
  await rename(stagedYtDlp, finalYtDlp);

  const { stdout: ytDlpVer } = await execFileAsync(finalYtDlp, ['--version'], { windowsHide: true });
  console.log(`Verified yt-dlp version: ${ytDlpVer.trim()}`);

  const ytDlpEntry = {
    id: 'yt-dlp',
    version: ytDlpVer.trim() || ytdlpTarget.version,
    commit: ytdlpTarget.commit,
    platform: 'win32',
    arch: 'x64',
    assetUrl: ytdlpTarget.url,
    sha256: ytDlpHash,
    sizeBytes: ytDlpStat.size,
    licenseFiles: ['COPYING.txt', 'THIRD_PARTY_LICENSES.txt'],
  };

  // 4. Handle deno (unless --ytdlp-only and deno.exe + lock entry already exist)
  let denoEntry = existingLock?.binaries?.find((b) => b.id === 'deno') || null;
  const finalDeno = join(TARGET_DIR, 'deno.exe');

  if (!values['ytdlp-only'] || !existsSync(finalDeno) || !denoEntry) {
    const stagedDenoZip = join(STAGING_DIR, 'deno.zip');
    await downloadFile(DENO_CONFIG.url, stagedDenoZip);
    const denoZipHash = await sha256File(stagedDenoZip);
    if (denoZipHash.toLowerCase() !== DENO_CONFIG.expectedZipSha256.toLowerCase()) {
      throw new Error(`deno zip SHA-256 mismatch: got ${denoZipHash}, expected ${DENO_CONFIG.expectedZipSha256}`);
    }

    console.log('Extracting deno.exe from zip...');
    await execFileAsync('tar', ['-xf', stagedDenoZip, '-C', STAGING_DIR]);
    const stagedDeno = join(STAGING_DIR, 'deno.exe');
    const denoHash = await sha256File(stagedDeno);
    const denoStat = await stat(stagedDeno);

    await rename(stagedDeno, finalDeno);
    const { stdout: denoVer } = await execFileAsync(finalDeno, ['--version'], { windowsHide: true });
    console.log(`Verified deno version: ${denoVer.trim()}`);

    denoEntry = {
      id: 'deno',
      version: DENO_CONFIG.version,
      commit: DENO_CONFIG.commit,
      platform: 'win32',
      arch: 'x64',
      assetUrl: DENO_CONFIG.url,
      sha256: denoHash,
      sizeBytes: denoStat.size,
      licenseFiles: ['LICENSE.md'],
    };
  }

  // 5. Generate BINARY_LOCK.json
  const lock = {
    schemaVersion: 1,
    status: 'verified',
    generatedAt: new Date().toISOString(),
    binaries: [ytDlpEntry, denoEntry],
  };

  await writeFile(LOCK_FILE, JSON.stringify(lock, null, 2), 'utf8');
  console.log('Binary lock written to', LOCK_FILE);
}

main().catch((err) => {
  console.error('Acquisition failed:', err);
  process.exit(1);
});
