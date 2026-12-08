import { existsSync, readFileSync } from 'node:fs';

export interface CookieRecord {
  name: string;
  value: string;
  domain: string;
  path?: string;
  secure?: boolean;
  expires?: number;
  httpOnly?: boolean;
}

/**
 * Formats a list of cookies into the standard Netscape HTTP cookie file format
 * accepted by curl, wget, yt-dlp, and modern browsers.
 */
export function formatNetscapeCookies(cookies: CookieRecord[]): string {
  const lines = [
    '# Netscape HTTP Cookie File',
    '# https://curl.haxx.se/rfc/cookie_spec.html',
    '# Generated automatically by Subtitle Studio',
    '',
  ];

  for (const c of cookies) {
    if (!c.name || !c.domain) continue;
    let domain = c.domain;
    if (!domain.startsWith('.') && !domain.startsWith('127.') && !domain.startsWith('localhost')) {
      domain = '.' + domain;
    }
    const includeSubdomains = domain.startsWith('.') ? 'TRUE' : 'FALSE';
    const path = c.path || '/';
    const secure = c.secure ? 'TRUE' : 'FALSE';
    const expiry = c.expires && c.expires > 0 ? Math.floor(c.expires) : Math.floor(Date.now() / 1000) + 31536000;
    lines.push(`${domain}\t${includeSubdomains}\t${path}\t${secure}\t${expiry}\t${c.name}\t${c.value}`);
  }

  return lines.join('\n') + '\n';
}

/**
 * Checks whether the cookie set contains valid YouTube / Google authentication credentials.
 */
export function hasYouTubeAuthCookies(cookies: CookieRecord[]): boolean {
  const names = new Set(cookies.map((c) => c.name));
  if (names.has('LOGIN_INFO')) return true;
  if (names.has('SID') && names.has('HSID')) return true;
  if (names.has('SAPISID') || names.has('SSID')) return true;
  return false;
}

export interface CookieInspectionResult {
  configured: boolean;
  cookieFile: string | null;
  count: number;
  hasAuth: boolean;
}

/**
 * Inspects a Netscape cookies.txt file on disk without exposing cookie values.
 */
export function inspectNetscapeCookieFile(cookieFile?: string | null): CookieInspectionResult {
  if (!cookieFile || !existsSync(cookieFile)) {
    return { configured: false, cookieFile: null, count: 0, hasAuth: false };
  }
  try {
    const raw = readFileSync(cookieFile, 'utf8');
    const records: CookieRecord[] = [];
    for (const line of raw.split(/\r?\n/u)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const parts = trimmed.split('\t');
      if (parts.length >= 7) {
        records.push({
          domain: parts[0],
          path: parts[2],
          secure: parts[3] === 'TRUE',
          expires: Number(parts[4]) || 0,
          name: parts[5],
          value: parts[6],
        });
      }
    }
    const hasAuth = hasYouTubeAuthCookies(records);
    return {
      configured: records.length > 0 && hasAuth,
      cookieFile,
      count: records.length,
      hasAuth,
    };
  } catch {
    return { configured: false, cookieFile, count: 0, hasAuth: false };
  }
}
