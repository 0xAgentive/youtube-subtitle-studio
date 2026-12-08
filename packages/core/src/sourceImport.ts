import { parseYouTubeSource, type SourceDescriptor } from './urlParser.ts';

export interface SourceImportDuplicate {
  lineNumber: number;
  raw: string;
  canonicalUrl: string;
}

export interface SourceImportInvalid {
  lineNumber: number;
  raw: string;
  reason: string;
}

export interface SourceImportResult {
  valid: SourceDescriptor[];
  duplicates: SourceImportDuplicate[];
  invalid: SourceImportInvalid[];
  totalLines: number;
}

export function importSourcesFromText(content: string): SourceImportResult {
  const normalized = content.replace(/^\uFEFF/u, '').replace(/\r\n?/gu, '\n');
  const lines = normalized.split('\n');

  const valid: SourceDescriptor[] = [];
  const duplicates: SourceImportDuplicate[] = [];
  const invalid: SourceImportInvalid[] = [];
  const seenCanonical = new Set<string>();

  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue; // empty or comment lines skipped without counting as invalid
    }

    // Support CSV/TSV: detect if line has comma/tab/semicolon and extract URL candidate
    let urlCandidate = trimmed;
    if (trimmed.includes(',') || trimmed.includes('\t') || trimmed.includes(';')) {
      const parts = trimmed.split(/[,;\t]/u).map((p) => p.replace(/^["']|["']$/gu, '').trim());
      const found = parts.find((part) => part.startsWith('http://') || part.startsWith('https://'));
      if (found) {
        urlCandidate = found;
      } else {
        urlCandidate = parts[0];
      }
    }

    const parsed = parseYouTubeSource(urlCandidate);
    if (!parsed.valid || !parsed.canonicalUrl) {
      invalid.push({
        lineNumber: idx + 1,
        raw: rawLine,
        reason: parsed.reason ?? 'invalid_source',
      });
      continue;
    }

    if (seenCanonical.has(parsed.canonicalUrl)) {
      duplicates.push({
        lineNumber: idx + 1,
        raw: rawLine,
        canonicalUrl: parsed.canonicalUrl,
      });
      continue;
    }

    seenCanonical.add(parsed.canonicalUrl);
    valid.push(parsed);
  }

  return {
    valid,
    duplicates,
    invalid,
    totalLines: lines.length,
  };
}
