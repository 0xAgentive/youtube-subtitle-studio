export interface ComponentVersions {
  appVersion: string;
  electronVersion: string;
  chromiumVersion: string;
  nodeVersion: string;
  ytDlpVersion: string | null;
  ytDlpSource?: 'bundled' | 'override';
  ytDlpChannel?: 'stable' | 'nightly';
  denoVersion: string | null;
  platform: string;
  arch: string;
  osRelease: string;
}

export interface HealthCheckItem {
  name: 'storage' | 'yt-dlp' | 'deno' | 'network' | 'binary-lock';
  status: 'ok' | 'degraded' | 'failed' | 'not_checked';
  message?: string;
  timestamp: string;
}

export interface DiagnosticFailureItem {
  timestamp: string;
  code: string;
  message: string;
  category: string;
}

export interface StorageStats {
  logsBytes: number;
  logsFilesCount: number;
  logsCapBytes: number;
  tempDirsCount?: number;
}

export interface DiagnosticReport {
  generatedAt: string;
  versions: ComponentVersions;
  health: HealthCheckItem[];
  recentFailures: DiagnosticFailureItem[];
  privacyDisclaimer: string;
  logsDir?: string;
  storageStats?: StorageStats;
}

const SECRET_PATTERNS = [
  /AIza[0-9A-Za-z_-]{20,}/gu,
  /sk-[0-9A-Za-z]{16,}/gu,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/gu,
  /Authorization:\s*Bearer\s+[A-Za-z0-9._~-]+/giu,
  /(?:cookie|password|token|secret|key)=([^;&\s]+)/giu,
];

export function redactSensitiveText(input: string): string {
  let output = input;
  for (const pattern of SECRET_PATTERNS) {
    output = output.replace(pattern, '[REDACTED_SECRET]');
  }
  // Redact Windows user home directory e.g. C:\Users\Username
  output = output.replace(/[A-Za-z]:\\Users\\[^\s\\/]+/giu, 'C:\\Users\\[USER]');
  return output;
}
