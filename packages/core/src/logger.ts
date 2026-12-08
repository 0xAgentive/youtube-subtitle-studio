import {
  appendFileSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  category: string;
  message: string;
  meta?: Record<string, unknown>;
}

const DEFAULT_MAX_LOG_BYTES = 512 * 1024; // 512 KB cap per active log file
const DEFAULT_MAX_LOGS_TOTAL_BYTES = 3 * 1024 * 1024; // 3 MB cap across logs directory
const DEFAULT_MAX_LOG_AGE_DAYS = 7;
const TAIL_READ_BYTES = 96 * 1024; // Only load last 96 KB into memory

export interface PruneLogsResult {
  removedFiles: number;
  freedBytes: number;
  remainingBytes: number;
}

export function getLogsDirectoryStats(logsDir: string): { bytes: number; filesCount: number; capBytes: number } {
  try {
    if (!existsSync(logsDir)) return { bytes: 0, filesCount: 0, capBytes: DEFAULT_MAX_LOGS_TOTAL_BYTES };
    const entries = readdirSync(logsDir, { withFileTypes: true });
    let bytes = 0;
    let filesCount = 0;
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      try {
        bytes += statSync(join(logsDir, entry.name)).size;
        filesCount++;
      } catch {}
    }
    return { bytes, filesCount, capBytes: DEFAULT_MAX_LOGS_TOTAL_BYTES };
  } catch {
    return { bytes: 0, filesCount: 0, capBytes: DEFAULT_MAX_LOGS_TOTAL_BYTES };
  }
}

export function pruneLogsDirectory(
  logsDir: string,
  options?: { maxAgeDays?: number; maxTotalBytes?: number; nowMs?: number }
): PruneLogsResult {
  const maxAgeDays = options?.maxAgeDays ?? DEFAULT_MAX_LOG_AGE_DAYS;
  const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_LOGS_TOTAL_BYTES;
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = maxAgeDays * 24 * 60 * 60 * 1000;
  const activeNames = new Set(['app.log', 'web-server.log']);

  let removedFiles = 0;
  let freedBytes = 0;

  try {
    if (!existsSync(logsDir)) return { removedFiles: 0, freedBytes: 0, remainingBytes: 0 };
    const files: Array<{ name: string; fullPath: string; size: number; mtimeMs: number; isActive: boolean }> = [];
    for (const entry of readdirSync(logsDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const fullPath = join(logsDir, entry.name);
      try {
        const st = statSync(fullPath);
        files.push({
          name: entry.name,
          fullPath,
          size: st.size,
          mtimeMs: st.mtimeMs,
          isActive: activeNames.has(entry.name),
        });
      } catch {}
    }

    // 1. Delete non-active log files older than maxAgeDays
    const kept: typeof files = [];
    for (const f of files) {
      if (!f.isActive && nowMs - f.mtimeMs > maxAgeMs) {
        try {
          rmSync(f.fullPath, { force: true });
          removedFiles++;
          freedBytes += f.size;
          continue;
        } catch {}
      }
      kept.push(f);
    }

    // 2. Enforce total directory byte cap (delete oldest non-active files first)
    let totalBytes = kept.reduce((sum, f) => sum + f.size, 0);
    if (totalBytes > maxTotalBytes) {
      const candidates = kept.filter((f) => !f.isActive).sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const f of candidates) {
        if (totalBytes <= maxTotalBytes) break;
        try {
          rmSync(f.fullPath, { force: true });
          removedFiles++;
          freedBytes += f.size;
          totalBytes -= f.size;
        } catch {}
      }
    }

    return { removedFiles, freedBytes, remainingBytes: Math.max(0, totalBytes) };
  } catch {
    return { removedFiles, freedBytes, remainingBytes: 0 };
  }
}

export function cleanupOrphanedTempDirs(
  outputDirectories: readonly string[],
  activeJobIds: ReadonlySet<string> = new Set(),
  maxAgeHours = 24,
  nowMs = Date.now()
): { removedDirs: number; freedBytes: number } {
  const maxAgeMs = maxAgeHours * 60 * 60 * 1000;
  const seenTempRoots = new Set<string>();
  let removedDirs = 0;
  let freedBytes = 0;

  for (const dir of outputDirectories) {
    if (!dir) continue;
    const tempRoot = join(dir, '.temp');
    if (seenTempRoots.has(tempRoot) || !existsSync(tempRoot)) continue;
    seenTempRoots.add(tempRoot);

    try {
      for (const entry of readdirSync(tempRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const entryPath = join(tempRoot, entry.name);
        const matchedActive = Array.from(activeJobIds).some((jid) => entry.name.startsWith(`${jid}_`));
        if (matchedActive) continue;
        try {
          const st = statSync(entryPath);
          if (nowMs - st.mtimeMs >= maxAgeMs || activeJobIds.size === 0) {
            let dirBytes = 0;
            try {
              for (const inner of readdirSync(entryPath, { withFileTypes: true })) {
                if (inner.isFile()) {
                  dirBytes += statSync(join(entryPath, inner.name)).size;
                }
              }
            } catch {}
            rmSync(entryPath, { recursive: true, force: true });
            removedDirs++;
            freedBytes += dirBytes;
          }
        } catch {}
      }
      // Remove empty .temp root if nothing left
      try {
        if (readdirSync(tempRoot).length === 0) {
          rmSync(tempRoot, { recursive: true, force: true });
        }
      } catch {}
    } catch {}
  }

  return { removedDirs, freedBytes };
}

function readLogTailLines(filePath: string, maxLines: number): string[] {
  try {
    if (!existsSync(filePath)) return [];
    const size = statSync(filePath).size;
    if (size === 0) return [];
    const bytesToRead = Math.min(size, TAIL_READ_BYTES);
    const startOffset = size - bytesToRead;
    const buffer = Buffer.alloc(bytesToRead);
    const fd = openSync(filePath, 'r');
    try {
      readSync(fd, buffer, 0, bytesToRead, startOffset);
    } finally {
      closeSync(fd);
    }
    const text = buffer.toString('utf8');
    const lines = text.split(/\r?\n/u).filter(Boolean);
    if (startOffset > 0 && lines.length > 1) {
      lines.shift();
    }
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}

class AppLogger {
  private logFilePath: string | null = null;
  private logsDir: string | null = null;
  private memoryBuffer: string[] = [];
  private maxBufferLines = 300;
  private maxFileBytes = DEFAULT_MAX_LOG_BYTES;
  private appendCount = 0;
  private lastPruneMs = 0;

  init(logsDir: string, options?: { maxFileBytes?: number }): void {
    try {
      this.logsDir = logsDir;
      if (options?.maxFileBytes && options.maxFileBytes > 0) {
        this.maxFileBytes = options.maxFileBytes;
      }
      if (!existsSync(logsDir)) {
        mkdirSync(logsDir, { recursive: true });
      }
      this.logFilePath = join(logsDir, 'app.log');
      this.rotateIfNeeded(true);
      pruneLogsDirectory(logsDir);
      this.lastPruneMs = Date.now();
      this.memoryBuffer = readLogTailLines(this.logFilePath, this.maxBufferLines);
      this.info('SYSTEM', 'Logger initialized. Log file: ' + this.logFilePath);
    } catch (err) {
      console.error('Failed to initialize file logger:', err);
    }
  }

  private rotateIfNeeded(forceCheck = false): void {
    if (!this.logFilePath) return;
    if (!forceCheck) {
      this.appendCount++;
      if (this.appendCount < 100) return;
    }
    this.appendCount = 0;
    try {
      if (!existsSync(this.logFilePath)) return;
      const size = statSync(this.logFilePath).size;
      if (size > this.maxFileBytes) {
        const prevPath = join(this.logFilePath, '..', 'app.prev.log');
        if (existsSync(prevPath)) rmSync(prevPath, { force: true });
        renameSync(this.logFilePath, prevPath);
        if (this.logsDir && Date.now() - this.lastPruneMs > 60 * 60 * 1000) {
          pruneLogsDirectory(this.logsDir);
          this.lastPruneMs = Date.now();
        }
      }
    } catch {
      // Ignore rotation failures (e.g. concurrent lock)
    }
  }

  private sanitizeString(text: string): string {
    return text
      .replace(/:\/\/(.*?):(.*?)@/gu, '://$1:***@')
      .replace(/(Authorization\s*:\s*)(?:Bearer\s+)?[^\r\n]+/giu, '$1Bearer ***')
      .replace(/(Cookie\s*:\s*)[^\r\n]+/giu, '$1***')
      .replace(/(\b(?:password|secret|token|cookie|apiKey|api_key|authorization|bearer)\b\s*[:=]\s*)(["']?)[^"'\s&,;\r\n]+\2/giu, '$1***')
      .replace(/"(token|cookie|cookies|apiKey|api_key|authorization|password|secret|bearer)"\s*:\s*"[^"]*"/giu, '"$1":"***"');
  }

  private sanitizeObject(val: unknown, depth = 0, seen = new WeakSet()): unknown {
    if (depth > 8) return '[MaxDepth]';
    if (val === null || val === undefined) return val;
    if (typeof val === 'string') return this.sanitizeString(val);
    if (typeof val !== 'object') return val;

    if (seen.has(val as object)) return '[Circular]';
    seen.add(val as object);

    if (Array.isArray(val)) {
      return val.map((item) => this.sanitizeObject(item, depth + 1, seen));
    }

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val)) {
      if (/^(token|cookie|cookies|apiKey|api_key|authorization|password|secret|bearer|session)$/i.test(k)) {
        out[k] = '***';
      } else {
        out[k] = this.sanitizeObject(v, depth + 1, seen);
      }
    }
    return out;
  }

  private sanitize(text: string): string {
    return this.sanitizeString(text);
  }

  log(level: LogLevel, category: string, message: string, meta?: Record<string, unknown>): void {
    const timestamp = new Date().toISOString();
    const sanitizedMsg = this.sanitize(message);
    const sanitizedMeta = meta ? this.sanitizeObject(meta) : undefined;
    const metaStr = sanitizedMeta ? ' ' + this.sanitize(JSON.stringify(sanitizedMeta)) : '';
    const line = `[${timestamp}] [${level.padEnd(5)}] [${category}] ${sanitizedMsg}${metaStr}`;

    // Memory buffer for UI
    this.memoryBuffer.push(line);
    if (this.memoryBuffer.length > this.maxBufferLines) {
      this.memoryBuffer.shift();
    }

    // Console output (avoid duplicating INFO/DEBUG into web-server.log when supervised)
    const supervisedWithFile = Boolean(this.logFilePath && process.env.SUBTITLE_STUDIO_SUPERVISED === '1');
    if (level === 'ERROR') {
      console.error(line);
    } else if (level === 'WARN') {
      console.warn(line);
    } else if (!supervisedWithFile) {
      console.log(line);
    }

    // File output with bounded 1 MB rotation
    if (this.logFilePath) {
      this.rotateIfNeeded(false);
      try {
        appendFileSync(this.logFilePath, line + '\n', 'utf8');
      } catch (err) {
        console.error('Failed to append to log file:', err);
      }
    }
  }

  info(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('INFO', category, message, meta);
  }

  warn(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('WARN', category, message, meta);
  }

  error(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('ERROR', category, message, meta);
  }

  debug(category: string, message: string, meta?: Record<string, unknown>): void {
    this.log('DEBUG', category, message, meta);
  }

  getRecentLogs(limit = 200): string[] {
    if (this.memoryBuffer.length === 0 && this.logFilePath && existsSync(this.logFilePath)) {
      this.memoryBuffer = readLogTailLines(this.logFilePath, this.maxBufferLines);
    }
    return this.memoryBuffer.slice(-limit);
  }

  clearLogs(): void {
    this.memoryBuffer = [];
    if (this.logFilePath && existsSync(this.logFilePath)) {
      try {
        writeFileSync(this.logFilePath, '', 'utf8');
        this.info('SYSTEM', 'Logs cleared by user.');
      } catch (err) {
        console.error('Failed to clear log file:', err);
      }
    }
  }

  getLogFilePath(): string | null {
    return this.logFilePath;
  }
}

export const logger = new AppLogger();
