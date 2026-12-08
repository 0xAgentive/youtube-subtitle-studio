/**
 * Normalizes proxy configuration strings into standard URLs for yt-dlp / HTTP clients.
 * Supports:
 * - ip:port:user:pass (very common CIS proxy format) -> http://user:pass@ip:port
 * - ip:port -> http://ip:port
 * - user:pass@ip:port -> http://user:pass@ip:port
 * - socks5://ip:port:user:pass -> socks5://user:pass@ip:port
 * - Standard http://, https://, socks5://, socks4:// URLs
 */
export function normalizeProxyUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Check if protocol is specified
  let scheme = 'http';
  let rest = trimmed;

  const protocolMatch = trimmed.match(/^([a-zA-Z0-9+.-]+):\/\/(.*)$/);
  if (protocolMatch) {
    scheme = protocolMatch[1].toLowerCase();
    rest = protocolMatch[2];
  }

  // Format: user:pass@host:port
  if (rest.includes('@')) {
    return `${scheme}://${rest}`;
  }

  // Split by colons: host:port:user:pass or host:port
  const parts = rest.split(':');
  if (parts.length === 4) {
    // host:port:user:pass -> scheme://user:pass@host:port
    const [host, port, user, pass] = parts;
    return `${scheme}://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${host}:${port}`;
  } else if (parts.length === 2) {
    // host:port -> scheme://host:port
    const [host, port] = parts;
    return `${scheme}://${host}:${port}`;
  }

  // Already a formatted URL or unhandled format, return with scheme
  if (!protocolMatch) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

export function redactProxyUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    if (parsed.password) parsed.password = '***';
    return parsed.toString();
  } catch {
    // If not a valid URL yet, mask after second colon if 4 parts
    const parts = url.split(':');
    if (parts.length === 4) {
      return `${parts[0]}:${parts[1]}:${parts[2]}:***`;
    }
    return url;
  }
}
