# YouTube Subtitle Studio

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >=22.6](https://img.shields.io/badge/Node.js-%3E%3D22.6.0-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Electron](https://img.shields.io/badge/Electron-44-47848F?logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Privacy](https://img.shields.io/badge/Telemetry-Zero-success)](#privacy--security)

**YouTube Subtitle Studio** is a local-first desktop and web application for discovering, batch-extracting, normalizing, and full-text searching subtitles from YouTube videos, playlists, channel tabs (`/videos`, `/streams`, `/shorts`, `/podcasts`), and public Notion databases.

All extraction, SQLite FTS5 indexing, cookie storage, and file exports happen **100% locally on your machine** with zero cloud telemetry.

> [Руководство пользователя на русском (USER_GUIDE_RU.md)](docs/USER_GUIDE_RU.md)

---

## Key Features

- **Multi-Source Discovery:**
  - Supports individual YouTube videos, playlists (`PL...`), channels, and dedicated channel tabs (`/videos`, `/streams`, `/shorts`, `/podcasts`, `/releases`) without mixing tabs.
  - Supports public **Notion databases** containing YouTube links, tags, and dates, with strict 11-character YouTube ID validation.
  - Built-in **Release Date column**, date-range picker (`dateFrom` — `dateTo`), quick presets (`7d`, `30d`, `90d`, `1y`), Shorts exclusion, and sorting.
- **Resilient Queue & Anti-Rate-Limit Protection:**
  - Polite default concurrency (`1` thread) with built-in `yt-dlp` request pacing (`--sleep-requests`, `--sleep-subtitles`).
  - **Global Rate-Limit Gate & Circuit Breaker:** on `HTTP 429 / 403`, steps concurrency down to `1`, applies progressive cooldowns (`20s -> 60s -> 150s`), and auto-pauses the job before triggering prolonged IP/session bans.
  - **Smart Playlist Sync:** checks only for new uploads since the last download cutoff date without re-queuing previously deselected old videos (`Manual` or `Auto` with configurable interval and startup toggle).
- **1-Click Cookies & Proxy Support:**
  - Captures Netscape `cookies.txt` via CDP from an active Edge/Chrome session or interactive sign-in, with bounded auto-recovery (up to 2 attempts) and honest error diagnostics.
  - Supports HTTP and SOCKS5 proxies (`ip:port:user:pass`, `socks5://...`) with live connection latency testing.
- **Lossless Normalization & Multi-Format Export:**
  - Preserves raw `.vtt` tracks under `raw/` while exporting clean `TXT`, `Markdown`, `JSON`, `SRT`, and `VTT` plus optional combined playlist documents (`combined-subtitles.txt/.md`) and `subtitle-studio-manifest.json`.
  - Built-in **SQLite FTS5 Library** for instant full-text search across all extracted transcripts with RU/EN UI localization and dark/light themes.
- **Web Mode & Desktop Mode:**
  - Supervised local Web UI (`http://127.0.0.1:4173`) with automatic log rotation (`512 KB` cap, `3 MB` total logs budget, `7d` TTL pruning, orphaned `.temp/` cleanup) and Electron Desktop packaging for Windows x64.

---

## Privacy & Security

- **Local-First Architecture:** Database (`subtitle-studio.db`), Netscape `cookies.txt`, and logs live strictly inside `%APPDATA%\youtube-subtitle-studio` — outside the repository.
- **No Telemetry:** Zero analytics, tracking pixels, or third-party reporting endpoints.
- **Pinned Binaries:** `yt-dlp.exe` and `deno.exe` are verified against SHA-256 checksums (`resources/BINARY_LOCK.json`), with safe rollback support for engine updates.
- **Automated Hygiene Gate:** `npm run verify:privacy` scans all tracked and untracked candidate files to prevent accidental leaks of personal paths, tokens, cookies, or databases.

---

## Quick Start

### Prerequisites

- **Node.js** `>= 22.6.0` (uses native `--experimental-strip-types`)
- **npm** `>= 10`
- Windows 10/11 x64 (for packaged Electron build and native Windows folder picker / CDP helpers)

### 1. Install dependencies & fetch pinned binaries

```bash
npm install
node scripts/acquire-binaries.mjs
```

### 2. Build & run in Web Mode (recommended)

```bash
npm run build
npm run web
```

This builds the renderer/main bundles and opens `http://127.0.0.1:4173/` in your browser via `scripts/web-watcher.mjs`.

### 3. Run in Electron Desktop Mode

```bash
npm run dev
```

To build Windows NSIS / Portable installers:

```bash
npm run package:win
```

---

## Monorepo Architecture

```text
├── apps/
│   └── desktop/             # Electron main process, IPC, JobScheduler, JobWorker, React 19 UI
├── packages/
│   ├── contracts/           # Shared TypeScript contracts, fail-closed request validators, settings
│   ├── core/                # URL parser, Notion parser, playlist sync, VTT normalizer, retry policy, logger
│   ├── persistence/         # SQLite (better-sqlite3) schema, migrations, FTS5 & job repositories
│   └── ytdlp/               # Shell-free yt-dlp runner, probe parser, error classifier, SHA-256 updater
├── scripts/                 # Web watcher/server, binary verification, privacy gate, Windows helpers
└── tests/                   # Integration, fault-injection, security, binary-lock, and Playwright E2E tests
```

---

## Verification & Testing

```bash
npm run typecheck            # TypeScript strict check
npm test                     # Unit tests across all packages
npm run test:integration     # Scheduler, Circuit Breaker & export pipeline tests
npm run test:faults          # Crash reconciliation & concurrency stress tests
npm run verify:privacy       # Secret, personal path & binary leak check
npm run test:e2e             # Playwright UI, a11y, i18n & viewport audit
```

---

## License

Licensed under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for bundled/external component notices.
