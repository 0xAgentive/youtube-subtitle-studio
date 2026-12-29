import { spawn } from 'node:child_process';
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, statSync, writeFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');
const serveScript = join(__dirname, 'serve-web.mjs');
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 4173;
const appData = process.env.APPDATA || join(process.env.HOME || process.env.USERPROFILE || '', 'AppData', 'Roaming');
const userData = join(appData, 'youtube-subtitle-studio');
const logsDir = join(userData, 'logs');
const supervisorLogPath = join(logsDir, 'web-server.log');
const watcherPidPath = join(userData, 'web-watcher.pid');
const legacyPidPath = join(userData, 'web-supervisor.pid');

if (!existsSync(logsDir)) mkdirSync(logsDir, { recursive: true });
try {
  if (existsSync(legacyPidPath)) rmSync(legacyPidPath, { force: true });
} catch {}

const MAX_SERVER_LOG_BYTES = 512 * 1024; // 512 KB cap

// Rotate server log if > 512 KB and prune logs older than 7 days
function rotateServerLogIfNeeded() {
  try {
    if (existsSync(supervisorLogPath) && statSync(supervisorLogPath).size > MAX_SERVER_LOG_BYTES) {
      const prev = join(logsDir, 'web-server.prev.log');
      if (existsSync(prev)) rmSync(prev, { force: true });
      renameSync(supervisorLogPath, prev);
    }
  } catch {}
}

function pruneOldLogsOnStartup() {
  const maxAgeMs = 7 * 24 * 60 * 60 * 1000;
  const now = Date.now();
  try {
    for (const entry of readdirSync(logsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      if (entry.name === 'app.log' || entry.name === 'web-server.log') continue;
      const fullPath = join(logsDir, entry.name);
      try {
        if (now - statSync(fullPath).mtimeMs > maxAgeMs) {
          rmSync(fullPath, { force: true });
        }
      } catch {}
    }
  } catch {}
}

pruneOldLogsOnStartup();
rotateServerLogIfNeeded();

let logStream = createWriteStream(supervisorLogPath, { flags: 'a' });
let writesSinceRotateCheck = 0;
const writeLog = (msgOrBuffer) => {
  writesSinceRotateCheck++;
  if (writesSinceRotateCheck >= 50) {
    writesSinceRotateCheck = 0;
    try {
      if (existsSync(supervisorLogPath) && statSync(supervisorLogPath).size > MAX_SERVER_LOG_BYTES) {
        logStream.end();
        rotateServerLogIfNeeded();
        logStream = createWriteStream(supervisorLogPath, { flags: 'a' });
      }
    } catch {}
  }
  try {
    logStream.write(msgOrBuffer);
  } catch {}
};

const writeSupervisorEvent = (msg) => {
  writeLog(`[${new Date().toISOString()}] [WATCHER] ${msg}\n`);
};

try {
  writeFileSync(watcherPidPath, String(process.pid), 'utf8');
} catch {}

let shuttingDown = false;
let child = null;
const restartTimestamps = [];
const shouldOpenBrowser = process.argv.includes('--open');
let browserOpened = false;

async function waitForHealthAndOpen() {
  if (!shouldOpenBrowser || browserOpened) return;
  const deadline = Date.now() + 12000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (res.ok) {
        browserOpened = true;
        const url = `http://127.0.0.1:${PORT}/`;
        if (process.platform === 'win32') {
          spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
        } else if (process.platform === 'darwin') {
          spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
        } else {
          spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
        }
        return;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 300));
  }
}

function startChild() {
  if (shuttingDown) return;
  writeSupervisorEvent(`Starting serve-web.mjs on port ${PORT} (pid=${process.pid})...`);
  child = spawn(process.execPath, ['--experimental-strip-types', serveScript, '--service=server.js'], {
    cwd: rootDir,
    env: { ...process.env, PORT: String(PORT), SUBTITLE_STUDIO_SUPERVISED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });

  child.stdout?.on('data', (chunk) => writeLog(chunk));
  child.stderr?.on('data', (chunk) => writeLog(chunk));

  child.on('exit', (code, signal) => {
    writeSupervisorEvent(`serve-web.mjs exited (code=${code}, signal=${signal})`);
    child = null;
    if (shuttingDown) {
      cleanupAndExit(0);
      return;
    }
    if (code === 0 && !signal) {
      writeSupervisorEvent('serve-web.mjs exited cleanly (code=0). Stopping watcher.');
      cleanupAndExit(0);
      return;
    }
    const now = Date.now();
    restartTimestamps.push(now);
    while (restartTimestamps.length > 0 && now - restartTimestamps[0] > 60_000) {
      restartTimestamps.shift();
    }
    if (restartTimestamps.length > 5) {
      writeSupervisorEvent('Too many crashes in 60s (>5). Stopping watcher.');
      cleanupAndExit(1);
      return;
    }
    setTimeout(startChild, 1000);
  });

  if (shouldOpenBrowser && !browserOpened) {
    waitForHealthAndOpen();
  }
}

function cleanupAndExit(code = 0) {
  shuttingDown = true;
  writeSupervisorEvent(`Watcher stopping (exitCode=${code})`);
  try {
    if (existsSync(watcherPidPath)) rmSync(watcherPidPath, { force: true });
  } catch {}
  try {
    if (child && !child.killed) child.kill('SIGTERM');
  } catch {}
  try {
    logStream.end();
  } catch {}
  process.exit(code);
}

process.on('SIGINT', () => cleanupAndExit(0));
process.on('SIGTERM', () => cleanupAndExit(0));

startChild();
