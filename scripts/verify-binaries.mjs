import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');
const RESOURCES = join(ROOT, 'resources');
const BIN_DIR = join(RESOURCES, 'bin', 'win32-x64');
const LOCK_FILE = join(RESOURCES, 'BINARY_LOCK.json');

async function sha256File(path) {
  const buf = await readFile(path);
  return createHash('sha256').update(buf).digest('hex');
}

export async function verifyBinaries(lockFilePath = LOCK_FILE, binDir = BIN_DIR) {
  const lockData = JSON.parse(await readFile(lockFilePath, 'utf8'));
  const results = [];

  for (const binary of lockData.binaries) {
    const filename = `${binary.id}.exe`;
    const fullPath = join(binDir, filename);

    try {
      const fileStat = await stat(fullPath);
      const actualHash = await sha256File(fullPath);

      if (actualHash.toLowerCase() !== binary.sha256.toLowerCase()) {
        throw new Error(
          `hash_mismatch: ${binary.id} expected=${binary.sha256} actual=${actualHash}`
        );
      }

      if (binary.sizeBytes && fileStat.size !== binary.sizeBytes) {
        throw new Error(
          `size_mismatch: ${binary.id} expected=${binary.sizeBytes} actual=${fileStat.size}`
        );
      }

      // Execute smoke test
      const { stdout } = await execFileAsync(fullPath, ['--version']);
      results.push({
        id: binary.id,
        version: stdout.trim(),
        sha256: actualHash,
        status: 'verified',
      });
    } catch (err) {
      throw new Error(`verification_failed for ${binary.id} at ${fullPath}: ${err.message}`);
    }
  }

  return results;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  verifyBinaries()
    .then((res) => {
      console.log('PASS: All bundled binaries match BINARY_LOCK.json:');
      for (const r of res) {
        console.log(` - ${r.id}: ${r.version} (${r.sha256.slice(0, 16)}...)`);
      }
    })
    .catch((err) => {
      console.error('FAIL:', err.message);
      process.exit(1);
    });
}
