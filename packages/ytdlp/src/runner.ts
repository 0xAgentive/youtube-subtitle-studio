import { spawn, ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { classifyYtDlpError, type ClassifiedError } from './errors.ts';

export interface SpawnRunnerOptions {
  cwd?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  onStdoutLine?: (line: string) => void;
  onStderrLine?: (line: string) => void;
  maxBufferBytes?: number;
}

export interface RunnerResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  error?: ClassifiedError;
  durationMs: number;
}

export function assertSafeArgs(args: string[]): void {
  if (args[0] !== '--no-config' || args[1] !== '--no-color') {
    throw new Error('args_must_start_with_no_config_and_no_color');
  }
  // Hard gate: no audio/video formats requested (REQ-010, AT-015)
  for (const arg of args) {
    if (arg === '-f' || arg.startsWith('--format') || arg === '-x' || arg.startsWith('--extract-audio')) {
      throw new Error('video_or_audio_download_forbidden');
    }
  }
}

export function killProcessTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    try {
      const killer = spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        shell: false,
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.on('error', () => {});
    } catch {}
  }
  try {
    child.kill();
  } catch {}
}

export async function runYtDlp(
  executablePath: string,
  args: string[],
  options: SpawnRunnerOptions = {}
): Promise<RunnerResult> {
  assertSafeArgs(args);

  const startTime = Date.now();
  const maxBytes = options.maxBufferBytes ?? 10 * 1024 * 1024; // 10MB default

  return new Promise<RunnerResult>((resolve, reject) => {
    let stdoutAcc = '';
    let stderrAcc = '';
    let stdoutBytes = 0;
    let stderrBytes = 0;

    // Minimal sanitized environment (REQ-040)
    const env: NodeJS.ProcessEnv = {
      SYSTEMROOT: process.env.SYSTEMROOT,
      PATH: process.env.PATH,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP,
      USERPROFILE: process.env.USERPROFILE,
      APPDATA: process.env.APPDATA,
      LOCALAPPDATA: process.env.LOCALAPPDATA,
    };

    const isNodeScript = executablePath.endsWith('.js') || executablePath.endsWith('.mjs');
    const spawnExe = isNodeScript ? process.execPath : executablePath;
    const spawnArgs = isNodeScript ? [executablePath, ...args] : args;

    let child: ChildProcess;
    try {
      child = spawn(spawnExe, spawnArgs, {
        cwd: options.cwd,
        env,
        shell: false, // Mandatory hard gate!
        windowsHide: true,
      });
    } catch (err) {
      const classified = classifyYtDlpError((err as Error).message);
      return resolve({
        exitCode: 1,
        stdout: '',
        stderr: (err as Error).message,
        error: classified,
        durationMs: Date.now() - startTime,
      });
    }

    let onAbort: (() => void) | undefined;
    let timer: NodeJS.Timeout | undefined;
    let timedOut = false;
    let settled = false;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      if (options.signal && onAbort) {
        options.signal.removeEventListener('abort', onAbort);
        onAbort = undefined;
      }
    };

    if (options.signal) {
      if (options.signal.aborted) {
        cleanup();
        killProcessTree(child);
        return resolve({
          exitCode: 1,
          stdout: '',
          stderr: 'Process aborted before start',
          error: { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' },
          durationMs: 0,
        });
      }
      onAbort = () => {
        killProcessTree(child);
      };
      options.signal.addEventListener('abort', onAbort);
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        timedOut = true;
        killProcessTree(child);
      }, options.timeoutMs);
    }

    if (child.stdout) {
      const rlOut = createInterface({ input: child.stdout, crlfDelay: Infinity });
      rlOut.on('line', (line) => {
        if (stdoutBytes < maxBytes) {
          stdoutAcc += line + '\n';
          stdoutBytes += Buffer.byteLength(line, 'utf8');
        }
        if (options.onStdoutLine) options.onStdoutLine(line);
      });
    }

    if (child.stderr) {
      const rlErr = createInterface({ input: child.stderr, crlfDelay: Infinity });
      rlErr.on('line', (line) => {
        if (stderrBytes < maxBytes) {
          stderrAcc += line + '\n';
          stderrBytes += Buffer.byteLength(line, 'utf8');
        }
        if (options.onStderrLine) options.onStderrLine(line);
      });
    }

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      const classified = classifyYtDlpError(err.message);
      resolve({
        exitCode: 1,
        stdout: stdoutAcc,
        stderr: stderrAcc + '\n' + err.message,
        error: classified,
        durationMs: Date.now() - startTime,
      });
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      const exitCode = code ?? (timedOut || options.signal?.aborted ? 1 : 0);
      let error: ClassifiedError | undefined;
      if (timedOut) {
        error = { code: 'TIMEOUT', retryable: true, userMessageKey: 'error.timeout' };
      } else if (options.signal?.aborted) {
        error = { code: 'CANCELLED', retryable: false, userMessageKey: 'error.cancelled' };
      } else if (exitCode !== 0) {
        error = classifyYtDlpError(stderrAcc || stdoutAcc);
      }
      resolve({
        exitCode,
        stdout: stdoutAcc,
        stderr: stderrAcc,
        error,
        durationMs: Date.now() - startTime,
      });
    });
  });
}
