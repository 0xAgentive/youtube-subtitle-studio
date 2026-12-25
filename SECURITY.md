# Security Policy

## Threat Model & Local-First Design

**YouTube Subtitle Studio** processes all YouTube/Notion subtitle data strictly on the user's machine:

- **Zero Telemetry:** No analytics, crash reporters, or external tracking endpoints.
- **Hardened Electron Shell:** `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, restrictive CSP (no `unsafe-eval`, no embeds), and sender-origin validation on every IPC handler.
- **Safe Subprocess Execution:** `yt-dlp` and `deno` are invoked with `shell: false`, strict `--no-config --no-color` prefixes, video/audio download flags forbidden (`-f`, `--format`, `-x`, `--extract-audio`), and minimal sanitized environment variables.
- **Pinned Binaries:** Bundled and upgraded `yt-dlp.exe` / `deno.exe` binaries are verified against SHA-256 checksums (`resources/BINARY_LOCK.json`).
- **Sensitive Data Redaction:** Cookies (`%APPDATA%\youtube-subtitle-studio\user_cookies\cookies.txt`), tokens, proxy passwords, and local paths are kept outside Git and redacted from logs and diagnostic exports.

## Supported Versions

| Version | Supported |
|---|---|
| `1.1.x` | ✅ Yes |
| `1.0.x` | ⚠️ Security fixes only — upgrade to `1.1.x` |

## Reporting a Vulnerability

Please **do not** open a public GitHub Issue for security vulnerabilities.

Instead, report privately through **GitHub Security Advisories**:
`https://github.com/0xAgentive/youtube-subtitle-studio/security/advisories/new`

Include:
1. A clear description of the issue and potential impact.
2. Steps to reproduce (using synthetic/redacted data — never include real cookies or tokens).
3. Affected version and OS.
