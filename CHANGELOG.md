# Changelog

All notable changes to **YouTube Subtitle Studio** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.0] - 2026-12-25

### Added
- **Native Non-`tlang=` Subtitle Track Selector (`packages/core/src/subtitleTrackSelector.ts`):** inspects `meta.subtitles` and `meta.automatic_captions` URLs directly, rejects YouTube auto-translated `tlang=` endpoints (which trigger immediate `HTTP 429`) unless `translationFallback.enabled` is true, and prefers manual tracks followed by native `*-orig` / `lang=` tracks.
- **Mislabeled-Stream Script Verification:** `detectScriptLanguageMatch()` checks Unicode script distribution (e.g., `cyrillicRatio >= 0.15` for Cyrillic targets) on native `*-orig` tracks when creators leave YouTube metadata language set to `en` while speaking another language.
- **Multi-Audio Title-Script Hint:** `inferPreferredLanguagesFromTitle()` resolves the native dubbed `*-orig` track matching the video title script in `Original` (`all`) mode instead of picking the alphabetically first dub.
- **Error Triage Panel & Persistent Skip (`skipped` state):** end-to-end `jobs:skip-items` RPC/IPC, `markItemsSkipped()` persistence method, dual-tone progress bar (`completed` + `skipped`), disposition badges (`Non-retryable`, `Auth needed`, `Retryable`), expandable per-video problem drawer with external links, 1-click **Skip unresolvable**, and **Restore & Retry**.
- **Cooldown Visibility & Live Concurrency Sync:** `cooldownUntil` surfaced in `JobSummary`/`JobDetail` with inline Queue alert banner; `JobScheduler.updateConcurrency()` syncs running limits with Settings.
- **Independent Session-1 Web Launcher (`scripts/launch-web.ps1`):** `-NoOpen` and `-Restart` flags, `Test-IsIdeHostedProcess()` auto-takeover, and `ShellWindows` COM launch under `explorer.exe` so the local Web UI survives IDE restarts.
- **Flagship Bilingual Docs & Community Health Files:** EN default `README.md`, RU mirror `README.ru.md`, `docs/QUICKSTART.md`, `docs/TECHNICAL_PASSPORT.md` (+ `docs/ru/`), `CHANGELOG.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CODE_OF_CONDUCT.md`, Issue/PR templates, synthetic demo screenshots, and custom `1280×640` Social Preview.

### Changed
- `jobWorker.ts` switched to single-pass `--dump-single-json` probe (`90s` timeout) + direct signed VTT/SRT download (`fetch` / `curl.exe` for proxy, `30s` timeout) with fallback to `yt-dlp` on the exact resolved `trackKey`.
- `electron-builder.yml` produces clean space-free Windows x64 artifact names (`YouTube-Subtitle-Studio-1.1.0-windows-x64-setup.exe` and `YouTube-Subtitle-Studio-1.1.0-windows-x64-portable.exe`).
- `jobState.ts` permits `failed -> completed` transition when the last failed item in a job is explicitly skipped.
- CI workflow (`ubuntu-latest`) now verifies production `npm run build` in addition to `typecheck`, unit, integration, fault, and privacy checks.

### Fixed
- **`UNIQUE constraint failed: transcripts.id`:** `TranscriptsRepository.upsertTranscript()` performs lookup-first update by natural key or `id` so re-extracting legacy rows with updated `subtitle_kind` updates both SQLite and FTS5 cleanly.
- **SQL Fan-Out in `JobsRepository.listJobs()`:** replaced `LEFT JOIN transcripts` with a scalar subquery so videos with multiple transcript rows no longer inflate `totalItems` / `completedItems`.
- **Windows Child Process Leaks & Stuck Cooldowns:** `runner.ts` terminates full child trees via `taskkill /PID <pid> /T /F` on abort/timeout; `JobScheduler` replaces raw `setTimeout` sleeps with `cancellableSleep()` woken immediately on pause/resume/cancel and transitions DB state back to `running` when restarting a paused active job.
- Removed `cookiesFromBrowser: 'edge'` fallback in `serve-web.mjs` `updateSettings` and cleaned duplicate UI elements inside the Queue card dropdown menu.

## [1.0.0] - 2026-12-08

### Added
- Initial public release of **YouTube Subtitle Studio** (Electron 44 Desktop + supervised Web Mode on `127.0.0.1:4173`).
- Multi-source discovery for YouTube videos, playlists, separated channel tabs (`/videos`, `/streams`, `/shorts`, `/podcasts`), and public Notion databases with strict 11-char ID validation.
- Polite `1`-thread default concurrency, Global Rate-Limit Gate (`20s -> 60s -> 150s`), and Circuit Breaker auto-pause.
- 1-click Netscape `cookies.txt` capture via CDP with bounded recovery, HTTP/SOCKS5 proxy testing, and SHA-256 pinned `yt-dlp` / `deno` updater with rollback.
- Lossless `raw/*.vtt` preservation, multi-format export (`TXT`, `MD`, `JSON`, `SRT`, `VTT`), combined documents, `subtitle-studio-manifest.json`, and SQLite FTS5 full-text library.
- RU/EN localization, dark/light themes, log rotation (`512 KB` / `3 MB` cap / `7d` TTL), and automated `verify:privacy` hygiene gate.
