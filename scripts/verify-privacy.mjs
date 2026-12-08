import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const rootDir = resolve(__dirname, '..');

function getCandidateFiles() {
  const tracked = execSync('git ls-files', { cwd: rootDir, encoding: 'utf8' })
    .split(/\r?\n/u)
    .filter(Boolean);
  const untracked = execSync('git ls-files --others --exclude-standard', { cwd: rootDir, encoding: 'utf8' })
    .split(/\r?\n/u)
    .filter(Boolean);
  return [...new Set([...tracked, ...untracked])];
}

const BINARY_EXT_RE = /\.(db|db-wal|db-shm|sqlite|sqlite3|exe|dll|zip|png|ico|woff|woff2)$/iu;
const FORBIDDEN_FILE_RE = /(?:cookies\.txt|subtitle-studio\.db|app\.log|web-server\.log|\.env(?:\.|$))/iu;

const FORBIDDEN_CONTENT_RULES = [
  { name: 'Personal Windows username path', regex: /C:[\\/]Users[\\/](?!Admin\b|Username\b)[^\s\\/'"]+/iu, allowIn: [] },
  { name: 'Personal Notion URL', regex: /guidedao\.notion\.site/iu, allowIn: [] },
  { name: 'Personal channel or proxy reference', regex: /(?:TellMeAboutTech|nekobox|144\.31\.140\.110)/iu, allowIn: [] },
  { name: 'Leaked API key or token', regex: /(?:ghp_[0-9A-Za-z]{20,}|gho_[0-9A-Za-z]{20,}|sk-[0-9A-Za-z]{20,}|AIza[0-9A-Za-z_-]{20,}|sb_secret_[A-Za-z0-9_-]+)/u, allowIn: ['packages/contracts/src/diagnostics.ts', 'scripts/verify-package.mjs'] },
  { name: 'Private cryptographic key', regex: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u, allowIn: ['packages/contracts/src/diagnostics.ts'] },
  { name: 'Real YouTube SAPISID / LOGIN_INFO cookie value', regex: /\t(?:LOGIN_INFO|SAPISID|__Secure-3PSID)\t[A-Za-z0-9_/-]{12,}/u, allowIn: ['packages/core/tests/cookieAcquisition.test.ts'] },
  { name: 'Noxport / PRO branding remnant', regex: /(?:noxport|corpus pipelines|\bdiv ii\b|activate pro)/iu, allowIn: [] },
];

const files = getCandidateFiles();
const violations = [];

for (const rel of files) {
  const normalizedRel = rel.replace(/\\/g, '/');
  if (FORBIDDEN_FILE_RE.test(normalizedRel) || normalizedRel.endsWith('.db') || normalizedRel.endsWith('.exe')) {
    violations.push({ file: normalizedRel, rule: 'Forbidden personal/binary file in Git candidate set' });
    continue;
  }
  if (BINARY_EXT_RE.test(normalizedRel)) continue;

  const fullPath = join(rootDir, rel);
  if (!existsSync(fullPath)) continue;
  const content = readFileSync(fullPath, 'utf8');

  for (const rule of FORBIDDEN_CONTENT_RULES) {
    if (rule.allowIn.includes(normalizedRel)) continue;
    if (normalizedRel === 'scripts/verify-privacy.mjs') continue;
    if (rule.regex.test(content)) {
      violations.push({ file: normalizedRel, rule: rule.name });
    }
  }
}

if (violations.length > 0) {
  console.error('❌ Privacy & GitHub Hygiene Check FAILED:');
  for (const v of violations) {
    console.error(`  - [${v.rule}] ${v.file}`);
  }
  process.exit(1);
}

console.log(`✓ Privacy & GitHub Hygiene Check PASSED (${files.length} tracked/untracked candidate files clean).`);
