import { createHash } from 'node:crypto';

export function computeSha256(data: string | Uint8Array | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export function computeSourceId(kind: string, canonicalUrl: string): string {
  const payload = `${kind.toLowerCase()}:${canonicalUrl.trim()}`;
  return computeSha256(payload);
}

export function canonicalJsonString(obj: unknown): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj);
  }
  if (Array.isArray(obj)) {
    return `[${obj.map((item) => canonicalJsonString(item)).join(',')}]`;
  }
  const keys = Object.keys(obj as Record<string, unknown>).sort();
  const pairs = keys.map((key) => {
    const val = (obj as Record<string, unknown>)[key];
    return `${JSON.stringify(key)}:${canonicalJsonString(val)}`;
  });
  return `{${pairs.join(',')}}`;
}

export function computeJobSpecIdempotencyKey(spec: Record<string, unknown>): string {
  // Exclude non-deterministic or ephemeral fields such as createdAt, jobId, or UI timestamps
  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(spec)) {
    if (['jobId', 'createdAt', 'startedAt', 'idempotencyKey'].includes(key)) {
      continue;
    }
    normalized[key] = value;
  }
  return computeSha256(canonicalJsonString(normalized));
}

export function computeArtifactId(content: string | Uint8Array | Buffer): string {
  return computeSha256(content);
}
