<div align="center">

<img src="resources/icon.png" alt="YouTube Subtitle Studio Logo" width="96" height="96" />

# YouTube Subtitle Studio

### *Local-first Windows & Web application for batch-extracting, normalizing, and FTS5-searching YouTube & Notion subtitles — without HTTP 429 stalls or cloud telemetry.*

[![Release](https://img.shields.io/github/v/release/0xAgentive/youtube-subtitle-studio?style=flat-square&color=12b5cb)](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/0xAgentive/youtube-subtitle-studio/total?style=flat-square&color=0ea5e9)](https://github.com/0xAgentive/youtube-subtitle-studio/releases)
[![Stars](https://img.shields.io/github/stars/0xAgentive/youtube-subtitle-studio?style=flat-square&color=eab308)](https://github.com/0xAgentive/youtube-subtitle-studio/stargazers)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20x64%20%7C%20Web%20Mode-0ea5e9.svg?style=flat-square)](#-download-ready-to-use-apps)
[![Stack](https://img.shields.io/badge/stack-TypeScript%20%7C%20Electron%2044%20%7C%20React%2019%20%7C%20SQLite%20FTS5-3178c6.svg?style=flat-square)](#-repository-structure)
[![CI](https://img.shields.io/github/actions/workflow/status/0xAgentive/youtube-subtitle-studio/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/0xAgentive/youtube-subtitle-studio/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-green.svg?style=flat-square)](LICENSE)

<p align="center">
  <b><a href="README.md">🇬🇧 English</a></b> •
  <b><a href="README.ru.md">🇷🇺 Русский</a></b> •
  <b><a href="https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest">⬇️ Latest Release</a></b> •
  <b><a href="docs/QUICKSTART.md">🛠️ Quickstart</a></b> •
  <b><a href="docs/TECHNICAL_PASSPORT.md">📐 Technical Passport</a></b> •
  <b><a href="docs/USER_GUIDE_RU.md">📖 User Guide (RU)</a></b>
</p>

<p align="center">
  <img src="docs/screenshots/hero-queue-triage.png" alt="YouTube Subtitle Studio Queue screen showing expanded Error Triage Panel separating non-retryable subtitle errors with one-click skip actions on synthetic demo data" width="900" />
</p>

<sub><em>Synthetic demo dataset shown above. Error Triage separates permanent subtitle errors from retryable network/rate-limit failures so one dead video never stalls a batch.</em></sub>

---

</div>

**YouTube Subtitle Studio** is an open-source, local-first desktop (Electron, Windows x64) and supervised Web application for researchers, engineers, and AI knowledge-base builders who extract subtitles from YouTube videos, playlists, channel tabs (`/videos`, `/streams`, `/shorts`, `/podcasts`), and public Notion databases.

All extraction, Netscape cookie storage, SHA-256 pinned `yt-dlp` / `deno` binaries, SQLite WAL + FTS5 indexing, and file exports (`TXT`, `MD`, `JSON`, `SRT`, `VTT`) stay **100% local under `%APPDATA%\youtube-subtitle-studio`** with **zero analytics or cloud endpoints**.

---

## ⬇️ Download Ready-to-Use Apps

Download prebuilt Windows x64 binaries from the [latest GitHub Release](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest) and verify integrity against `SHA256SUMS.txt`:

| Platform | Package | Artifact | Notes |
|---|---|---|---|
| **Windows 10/11 x64** | NSIS Installer | `YouTube-Subtitle-Studio-1.2.0-windows-x64-setup.exe` | Per-user install, Desktop & Start Menu shortcuts, preserves `%APPDATA%` on uninstall |
| **Windows 10/11 x64** | Portable Executable | `YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe` | Zero installation; bundles verified `yt-dlp.exe` and `deno.exe` |
| **All platforms** | Checksums | `SHA256SUMS.txt` | Verify with `Get-FileHash -Algorithm SHA256` or `sha256sum -c` |

> **Tip:** Prefer running from source in a browser? See [Quick Start (Web Mode)](#-quick-start).

---

## ⚖️ Why YouTube Subtitle Studio vs Alternatives

| Capability | YouTube Subtitle Studio | Raw `yt-dlp` CLI | Online Caption Scrapers | Cloud Transcription APIs |
|---|---|---|---|---|
| **100% local processing & zero telemetry** | ✅ Yes (`%APPDATA%` only) | ✅ Yes | ❌ External servers | ❌ Uploads audio/links |
| **Skips `tlang=` auto-translated HTTP 429 traps** | ✅ Native URL selector | ⚠️ Manual flags (`skip=translated_subs` still lists `tlang=`) | Unknown | N/A |
| **Handles mislabeled language streams (`en-orig` w/ Cyrillic)** | ✅ Script verification | ❌ Manual inspection | Unknown | ✅ Audio-based |
| **Multi-audio title-script hint in Original mode** | ✅ Yes | ❌ Picks default/first | Unknown | N/A |
| **Global Rate-Limit Gate & Circuit Breaker** | ✅ Auto step-down + pause | ❌ Per-command only | Varies | Provider limits |
| **Error Triage & persistent 1-click skip** | ✅ Yes (`skipped` state) | ❌ Re-attempts on rerun | N/A | N/A |
| **Public Notion database link discovery** | ✅ Yes (strict 11-char ID) | ❌ No | ❌ No | ❌ No |
| **Built-in SQLite FTS5 transcript search** | ✅ Yes | ❌ No | ❌ No | Varies |
| **Price & License** | **Free / MIT** | Free / Unlicense | Usually ad-supported or capped | Usage-based billing |

*Comparison reflects documented product behavior as of December 2026; third-party web scrapers vary by provider.*

---

## ✨ Key Capabilities

- **Native Non-`tlang=` Track Engine:** Single-pass `--dump-single-json` metadata inspection strictly rejects YouTube `tlang=` auto-translation URLs (which trigger immediate `HTTP 429` errors) unless you explicitly enable translation fallback. Prefers manual tracks, then native `*-orig` / `lang=` tracks fetched directly with `yt-dlp` fallback by exact track key.
- **Mislabeled-Stream Script Check & Multi-Audio Hint:** Verifies Unicode script ratio (`cyrillicRatio >= 0.15` for Cyrillic targets) when a creator leaves YouTube metadata language set to `en` while speaking Russian. In `Original` mode across multi-audio dubbed videos, infers preferred language from the video title script instead of picking an alphabetical `*-orig` dub.
- **Error Triage & 1-Click Skip (`skipped` state):** Separates permanent failures (`NO_SUBTITLES`, `VIDEO_UNAVAILABLE`, `INVALID_SOURCE`, `GEO_RESTRICTED`, `PARSE_FAILED`) from retryable/auth failures (`RATE_LIMITED`, `NETWORK`, `TIMEOUT`, `BOT_CHECK`). Skipped videos preserve their reason, appear on a dual-tone progress bar, won't be retried blindly, and are excluded from future playlist syncs (restorable at any time).
- **Global Rate-Limit Gate & Circuit Breaker:** Polite default concurrency (`1` thread) with `--sleep-requests 1` and `--sleep-subtitles 2`, cancellable cooldown timers that wake immediately on Pause, adaptive step-down to `1` thread on `429/403`, and automatic job pause after consecutive rate limits. Translation-scoped `429` errors never pause the rest of the queue.
- **Smart Playlist & Notion Sync:** Preserves YouTube channel tabs (`/videos`, `/streams`, `/shorts`, `/podcasts`) separately, supports public Notion databases with strict 11-character YouTube ID validation, filters by release date (`7d`, `30d`, `90d`, `1y`, custom range), and checks only for newly uploaded videos since the cutoff date.
- **1-Click Cookies & Proxy Support:** Captures Netscape `cookies.txt` via CDP (or interactive sign-in) with up to 2 bounded auto-recovery attempts per job. Supports HTTP and SOCKS5 proxies with latency testing.
- **Independent Session-1 Web Mode, Graceful Quit & RAM Hygiene:** `scripts/launch-web.ps1` launches `web-watcher.mjs` out-of-process under `explorer.exe` (interactive Session 1) so the local Web UI survives IDE restarts. Built-in **Quit App** controls (sidebar footer & topbar power button with active-job warning), `npm run stop`, configurable **idle auto-shutdown** (default `15 min`), and lazy-loaded Playwright stop every background process cleanly with zero zombies. Logs rotate at `512 KB` (`3 MB` budget, `7d` TTL, `24h` orphan `.temp/` cleanup).

---

## 🖼️ Interface Preview (Synthetic Demo Data)

| New Export — Multi-Source & Date Discovery | Library — Instant SQLite FTS5 Search |
| :---: | :---: |
| <img src="docs/screenshots/desktop-new-export.png" alt="New Export screen showing YouTube channel tab URLs, a Notion database URL, language selector, format picker, and subtitle type controls" width="415" /> | <img src="docs/screenshots/desktop-library-fts.png" alt="Library screen displaying SQLite FTS5 search results highlighting the term orchestration with metadata inspector and raw VTT integrity note" width="415" /> |
| **Separate channel tabs & Notion links** — paste `/streams`, `/videos`, and Notion URLs together; processing stays local. | **Instant cross-playlist search** — highlighted snippets, playlist grouping, and untouched `raw/*.vtt` provenance. |

| Settings — Conservative Concurrency & Engine Updates | Diagnostics — SHA-256 Lock & Redacted Event Log |
| :---: | :---: |
| <img src="docs/screenshots/desktop-settings.png" alt="Settings Performance tab displaying default 1-thread concurrency recommendation, idle auto-shutdown segmented control, auto-update toggle, Stable/Nightly channel, and SHA-256 engine upgrade button alongside the sidebar Quit App button" width="415" /> | <img src="docs/screenshots/desktop-diagnostics.png" alt="Diagnostics screen showing 5 of 5 green health checks for storage, yt-dlp, deno, network, and binary SHA-256 lock above a redacted log console" width="415" /> |
| **Anti-429 defaults, idle shutdown & safe updates** — 1-thread default, `Off / 15 / 30 / 60 min` idle auto-shutdown, **Quit App**, and SHA-256 verified `yt-dlp` upgrades. | **5/5 verifiable health checks** — inspect engine versions, disk budget, and sanitized `app.log` entries locally. |

---

## 🗺️ System Architecture

```mermaid
flowchart TD
    UI["React 19 Renderer\n(New Export • Queue • Library • Settings • Diagnostics)"]
    Host["Desktop Shell (Electron 44 IPC)\nor Web Server (serve-web.mjs :4173)"]
    Sched["JobScheduler\n(Rate-Limit Gate • Circuit Breaker • Cancellable Sleep)"]
    Worker["JobWorker\n(Single-Pass Probe • Direct Fetch • Fallback)"]
    Selector["subtitleTrackSelector\n(Reject tlang= • Script Check • Title Hint)"]
    Ytdlp["yt-dlp 2026.12.x + deno 2.9.6\n(shell: false • SHA-256 Locked • taskkill /T /F)"]
    DB["SQLite WAL + FTS5\n(jobs • job_items • transcripts • settings)"]
    Disk["Local Export Folder\n(raw/*.vtt • TXT/MD/JSON/SRT/VTT • manifest.json)"]

    UI --> Host
    Host --> Sched
    Sched --> Worker
    Worker --> Selector
    Worker --> Ytdlp
    Worker --> Disk
    Sched --> DB
    Worker --> DB
    Host --> DB
```

---

## 🚀 Quick Start

### Option A — Prebuilt Windows x64 App (Fastest)
1. Download `YouTube-Subtitle-Studio-1.2.0-windows-x64-setup.exe` or `YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe` from [Latest Release](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest).
2. *(Optional)* Verify SHA-256 against `SHA256SUMS.txt`.
3. Run the app, pick your export folder in the Welcome screen, and optionally connect YouTube cookies in 1 click.

### Option B — Run from Source in Web Mode (Node.js >= 22.6)

```bash
git clone https://github.com/0xAgentive/youtube-subtitle-studio.git
cd youtube-subtitle-studio
npm install
node scripts/acquire-binaries.mjs
npm run build
npm run web
```

Opens `http://127.0.0.1:4173/` under `scripts/web-watcher.mjs`. On Windows, run `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-web.ps1` (or create a Desktop shortcut via `npm run shortcut:desktop`) for an independent Session-1 background launch. Stop anytime via the in-app **Quit App** button, `npm run stop`, or automatically after 15 minutes of idle time (configurable in **Settings → Performance**).

### Option C — Electron Desktop Dev Mode

```bash
npm run dev
```

See [docs/QUICKSTART.md](docs/QUICKSTART.md) for verification checks, packaging, and troubleshooting.

---

## ❓ FAQ

<details>
<summary><b>Does YouTube Subtitle Studio work 100% locally without sending data to the cloud?</b></summary>

Yes. All databases (`subtitle-studio.db`), Netscape `cookies.txt`, logs, and exported subtitle files live strictly under `%APPDATA%\youtube-subtitle-studio` and your chosen export folder. Network requests go only to YouTube, Notion (if you paste a Notion link), your optional proxy, or GitHub Releases (when you check for `yt-dlp` updates).
</details>

<details>
<summary><b>Why do I get HTTP 429 on some YouTube videos even with cookies?</b></summary>

YouTube's `/api/timedtext` endpoint aggressively rate-limits auto-translated caption URLs containing `tlang=`. Starting in `v1.1.0`, the track selector inspects every caption URL directly, refuses `tlang=` tracks unless translation fallback is explicitly enabled, verifies actual script content for mislabeled `*-orig` tracks, and isolates any remaining rate limits with adaptive cooldowns and a Circuit Breaker.
</details>

<details>
<summary><b>What happens when a video has no native subtitles or was deleted?</b></summary>

It is flagged as a non-retryable error (`NO_SUBTITLES` or `VIDEO_UNAVAILABLE`) inside the Queue's **Error Triage Panel**. Click **Skip unresolvable** to move it to `skipped` (preserving the original reason). Skipped items remain excluded from future playlist syncs and retries, though you can restore and retry any individual video later.
</details>

<details>
<summary><b>How do I verify tests and privacy checks locally?</b></summary>

```bash
npm run typecheck && npm run build
npm test && npm run test:integration && npm run test:faults
npm run verify:privacy
npm run test:e2e
```
</details>

---

## 📁 Repository Structure

```text
├── .github/                 # CI workflow (ubuntu-latest), Issue & PR templates
├── apps/desktop/            # Electron 44 main/preload, IPC, JobScheduler, JobWorker, React 19 UI
├── docs/                    # English docs, anonymized screenshots, Social Preview, RU mirror (docs/ru/)
├── packages/
│   ├── contracts/           # Shared TypeScript contracts, fail-closed validators, settings schema
│   ├── core/                # Track selector, script check, URL/Notion parsers, VTT normalizer, logger
│   ├── persistence/         # SQLite WAL migrations, FTS5 library, job & item repositories
│   └── ytdlp/               # Shell-free yt-dlp runner (taskkill /T /F), probe parser, SHA-256 updater
├── resources/               # App icon, BINARY_LOCK.json (binaries fetched by acquire-binaries.mjs)
├── scripts/                 # Web watcher/server, independent Session-1 launcher, privacy & package gates
└── tests/                   # Integration, fault-injection, security, binary-lock, Playwright E2E tests
```

---

## 🤝 Contributing, Security & License

- Contributions welcome — read [CONTRIBUTING.md](CONTRIBUTING.md) and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Report security issues privately via [SECURITY.md](SECURITY.md) (GitHub Security Advisories).
- Release history: [CHANGELOG.md](CHANGELOG.md).
- Licensed under the [MIT License](LICENSE). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for external component notices.

If **YouTube Subtitle Studio** saves you time, a **⭐ Star** helps others discover it.
