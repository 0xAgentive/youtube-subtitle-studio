**🇬🇧 English** | [🇷🇺 Русский](ru/TECHNICAL_PASSPORT.md) | [← README.md](../README.md)

# Technical Passport — YouTube Subtitle Studio

Evidence-verified architecture, data model, extraction rules, security invariants, and test coverage.

---

## 1. Runtime & Stack

| Layer | Technology |
|---|---|
| Desktop Shell | Electron `44.2.0` (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`) |
| Web Mode Runtime | Node.js `>= 22.6.0` (`--experimental-strip-types`), `scripts/web-watcher.mjs` + `scripts/serve-web.mjs` (`127.0.0.1:4173`) |
| Renderer UI | React 19, TypeScript `5.9.3`, Vite `7.3.6`, bundled `@fontsource-variable/*` fonts |
| Persistence | SQLite via `better-sqlite3` `13.0.3` (`journal_mode = WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, FTS5) |
| Extraction Engine | `yt-dlp` (SHA-256 pinned in `resources/BINARY_LOCK.json`) + `deno` `2.9.6` JS runtime |
| Tests & Gates | Node native test runner (`node:test`), Playwright `1.63.0`, `verify-privacy.mjs`, `verify-package.mjs` |

---

## 2. Subtitle Track Selection Rules (`packages/core/src/subtitleTrackSelector.ts`)

1. **Reject `tlang=` URLs:** `/[?&]tlang=/i` marks YouTube auto-translation endpoints that return immediate `HTTP 429`. Excluded unless `translationFallback.enabled === true`.
2. **Priority 1 — Manual subtitles (`meta.subtitles`):** ignores `live_chat`; matches requested priority list or video language / title-script hint in `all` mode.
3. **Priority 2 — Native automatic captions (`meta.automatic_captions`):** prefers `<lang>-orig`, then exact non-`tlang=` `<lang>`, then base-language prefix (`*-orig` first).
4. **Multi-audio title-script hint (`all` mode):** if `meta.language` has no native track, infers preferred language from Unicode script of `meta.title` (`ru/uk/be`, `ja/zh`, `ko`, `ar`, `en`) before falling back to the first native track.
5. **Mislabeled-stream script check:** when explicit language priority finds no native match but a native `*-orig` track exists, downloads it and runs `detectScriptLanguageMatch()` (e.g. `cyrillicRatio >= 0.15` for Cyrillic targets, `latinRatio >= 0.55 && cyrillicRatio < 0.15` for Latin targets). Mismatch yields clean `NO_SUBTITLES` without hitting `tlang=`.
6. **Priority 3 — Translation fallback (`tlang=`):** only when explicitly enabled; tagged `rateLimitScope: 'translation'` so a 429 on it never trips the global Circuit Breaker.

---

## 3. Scheduler & Process Lifecycle (`jobScheduler.ts`, `jobWorker.ts`, `runner.ts`)

- **Default concurrency:** `1` (`DEFAULT_CONCURRENCY`), capped by `Math.min(spec.concurrency, defaultConcurrency)` and updated dynamically via `updateConcurrency()` on settings change.
- **Process termination:** `runner.ts` enforces `shell: false`, args starting with `--no-config --no-color`, forbids `-f/--format/-x/--extract-audio`, and kills full Windows child trees via `taskkill /PID <pid> /T /F` on abort or timeout (`90_000 ms` probe/fallback, `30_000 ms` direct fetch).
- **Rate-Limit Gate & Circuit Breaker:** progressive cooldowns (`20s -> 60s -> 150s`), adaptive step-down to `1` thread, cancellable sleep timers woken immediately on `pauseJob`/`resumeJob`/`cancelJob`, auto-pause after consecutive `RATE_LIMITED` failures, and `cooldownUntil` surfaced in `JobSummary`/`JobDetail`.
- **Job & Item States:** `job_items.state` includes `queued | running | normalizing | exporting | completed | failed | skipped`. `jobs.state` permits `failed -> completed` and `partial -> completed` when all failed items are explicitly skipped via `jobs:skip-items`.
- **Graceful Shutdown & Idle Auto-Shutdown:** `JobScheduler.shutdownAll()` aborts workers with reason `'shutdown'`, clears timers, wakes sleepers, restores non-terminal in-flight items to `'queued'`, and pauses running jobs. `jobWorker.ts` checks `isShutdownAbort()` (`signal.reason === 'shutdown'`) so interrupted items are never overwritten as `'failed'` (`CANCELLED`). In Web Mode, `scripts/serve-web.mjs` lazy-loads `playwright` on demand (`getPlaywrightChromium()`), tracks open tabs via `POST /api/heartbeat` + `pagehide` `sendBeacon`, returns `503` on `/api/health` and `/api/rpc` while shutting down, calls `server.closeIdleConnections?.()`, and runs a 30s idle monitor (`engine.idleShutdownMinutes`, default `15`, guarded by `scheduler.hasActiveJobs()`, `jobsRepo.countActiveJobs()`, and `playlistSyncMode !== 'auto'`). `scripts/web-watcher.mjs` exits cleanly with code `0` on intentional worker exit (`code === 0 && !signal`).

---

## 4. SQLite Schema & Migrations (`packages/persistence`)

| Table | Purpose | Key Constraints |
|---|---|---|
| `jobs` | Job specs, revisions, sync metadata, error summary | `PRIMARY KEY (id)`, `cancellation_requested IN (0,1)` |
| `job_items` | Per-video state, attempts, hashes, error reason | `UNIQUE(job_id, video_id)`, `ON DELETE CASCADE` |
| `transcripts` | Normalized text, cues JSON, raw/export paths & SHA-256 | `PRIMARY KEY (id)`, `UNIQUE(video_id, language_code, subtitle_kind)`; safe lookup-first upsert avoids legacy `id` collisions |
| `transcript_fts` | Full-text search index (FTS5) | Columns: `transcript_id`, `title`, `plain_text`, `channel` |
| `settings` | Versioned JSON settings snapshot (`SettingsV1`) | `PRIMARY KEY (key)` |
| `schema_migrations` | Applied migration versions (`v1`, `v2`) | `PRIMARY KEY (version)` |

---

## 5. IPC / Web RPC Surface (`packages/contracts/src/ipc.ts`)

34 channels covering `sources:discover`, `sources:discover-notion`, `jobs:start`, `jobs:pause`, `jobs:resume`, `jobs:cancel`, `jobs:retry-items`, `jobs:skip-items`, `jobs:sync`, `jobs:list`, `jobs:get`, `jobs:delete`, `jobs:clear-finished`, `library:search`, `library:get-transcript`, `settings:*`, `diagnostics:*`, `network:test-proxy`, `auth:acquire-cookies`, `auth:cookie-status`, `engine:*`, `dialog:choose-output-directory`, `shell:reveal-path`, `shell:open-youtube`, `shell:create-desktop-shortcut`, `app:shutdown`.

Web Mode HTTP endpoints: `GET /api/health` (`ok`, `pid`, `uptimeSec`, `idleShutdownMinutes`, `activeClients`, `activeJobs`; `503` during shutdown), `POST /api/heartbeat` (`{ clientId, leaving? }`), and `POST /api/rpc` (`503` during shutdown).

---

## 6. Security & Hygiene Invariants

- Electron sender origin allowlist (`validateIpcSender`) & external URL allowlist (YouTube + Notion).
- Restrictive CSP with no `unsafe-eval`, frame/object embeds blocked.
- Minimal sanitized subprocess environment in `runYtDlp` + credential/path redaction in logs & diagnostics.
- Log rotation (`512 KB` per file, `3 MB` budget, `7d` TTL) and orphan `.temp/` cleanup (`24h` TTL).
- Zero telemetry endpoints; `scripts/verify-privacy.mjs` runs in CI on every push/PR.
