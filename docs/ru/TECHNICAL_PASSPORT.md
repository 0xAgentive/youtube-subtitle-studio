[🇬🇧 English](../TECHNICAL_PASSPORT.md) | **🇷🇺 Русский** | [← README.ru.md](../../README.ru.md)

# Технический паспорт — YouTube Subtitle Studio

Проверенная архитектура, модель данных, правила выбора дорожек, инварианты безопасности и покрытие тестами.

---

## 1. Стек и среда выполнения

| Слой | Технологии |
|---|---|
| Desktop-оболочка | Electron `44.2.0` (`nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`) |
| Web-режим | Node.js `>= 22.6.0` (`--experimental-strip-types`), `scripts/web-watcher.mjs` + `scripts/serve-web.mjs` (`127.0.0.1:4173`) |
| Интерфейс | React 19, TypeScript `5.9.3`, Vite `7.3.6`, локальные шрифты `@fontsource-variable/*` |
| Хранилище | SQLite (`better-sqlite3` `13.0.3`, `WAL`, `foreign_keys = ON`, `busy_timeout = 5000`, FTS5) |
| Движок извлечения | `yt-dlp` (закреплён SHA-256 в `resources/BINARY_LOCK.json`) + `deno` `2.9.6` |
| Тесты и гейты | `node:test`, Playwright `1.63.0`, `verify-privacy.mjs`, `verify-package.mjs` |

---

## 2. Правила выбора дорожек субтитров (`subtitleTrackSelector.ts`)

1. **Исключение `tlang=`:** URL с `/[?&]tlang=/i` (автоперевод YouTube, вызывающий мгновенный `HTTP 429`) отклоняются, если `translationFallback.enabled !== true`.
2. **Приоритет 1 — Ручные субтитры (`meta.subtitles`):** `live_chat` игнорируется; выбираются по `languagePriority` либо по языку видео / заголовка в режиме `all`.
3. **Приоритет 2 — Нативные автосубтитры (`meta.automatic_captions`):** `<lang>-orig` → точный `<lang>` без `tlang=` → совпадение по базовому коду языка (`*-orig` первым).
4. **Подсказка по заголовку (multi-audio, режим `all`):** при отсутствии дорожки под `meta.language` язык определяется по письменности `meta.title` (`ru/uk/be`, `ja/zh`, `ko`, `ar`, `en`).
5. **Проверка скрипта у `*-orig` с неверными метаданными:** при запросе конкретного языка скачивается нативная `*-orig` дорожка и проверяется `detectScriptLanguageMatch()` (для кириллицы `cyrillicRatio >= 0.15`, для латиницы `latinRatio >= 0.55 && cyrillicRatio < 0.15`). При несовпадении возвращается `NO_SUBTITLES` без запроса `tlang=`.
6. **Приоритет 3 — Перевод (`tlang=`):** только при явном включении; помечается `rateLimitScope: 'translation'`, не активирует Circuit Breaker.

---

## 3. Планировщик и жизненный цикл процессов

- **Поточность по умолчанию:** `1` (`DEFAULT_CONCURRENCY`), ограничивается `Math.min(spec.concurrency, defaultConcurrency)` и обновляется на лету через `updateConcurrency()`.
- **Безопасное завершение:** `runner.ts` требует `shell: false`, префикс `--no-config --no-color`, запрещает `-f/--format/-x/--extract-audio`, и завершает полное дерево дочерних процессов Windows через `taskkill /PID <pid> /T /F` по таймауту (`90 с` probe/fallback, `30 с` прямая загрузка) или отмене.
- **Шлюз охлаждения и Circuit Breaker:** паузы `20с → 60с → 150с`, автоснижение до `1` потока, отменяемый сон (мгновенное пробуждение при `pauseJob`/`resumeJob`/`cancelJob`), автопауза при серии `RATE_LIMITED`, поле `cooldownUntil` в `JobSummary`/`JobDetail`.
- **Пропуск проблемных элементов:** `job_items.state` поддерживает `skipped` с сохранением причины ошибки; при пропуске последних ошибочных элементов задача `partial`/`failed` переходит в `completed`.
- **Штатное завершение и автовыход при простое:** `JobScheduler.shutdownAll()` вызывает `abort('shutdown')`, чистит таймеры, возвращает `in-flight` элементы в `queued` и переводит задачи в `paused`. `jobWorker.ts` проверяет `isShutdownAbort()` (`signal.reason === 'shutdown'`), чтобы прерванные элементы не перезаписывались как `failed` (`CANCELLED`). В Web-режиме `scripts/serve-web.mjs` загружает `playwright` лениво (`getPlaywrightChromium()`), отслеживает вкладки через `POST /api/heartbeat` + `pagehide` `sendBeacon`, отдаёт `503` на `/api/health` и `/api/rpc` во время остановки, вызывает `server.closeIdleConnections?.()`, и проверяет простой каждые 30 с (`engine.idleShutdownMinutes`, по умолчанию `15`, учитывает `scheduler.hasActiveJobs()`, `jobsRepo.countActiveJobs()` и `playlistSyncMode !== 'auto'`). `scripts/web-watcher.mjs` завершается чисто при `code === 0 && !signal`.
- **IPC / RPC:** 34 канала (включая `app:shutdown`) и HTTP-эндпоинты `GET /api/health` (`idleShutdownMinutes`, `activeClients`, `activeJobs`), `POST /api/heartbeat`, `POST /api/rpc`.

---

## 4. Схема SQLite (`packages/persistence`)

| Таблица | Назначение | Ключевые ограничения |
|---|---|---|
| `jobs` | Задачи, ревизии, метаданные синхронизации | `PRIMARY KEY (id)` |
| `job_items` | Элементы очереди, попытки, хэши, причины ошибок | `UNIQUE(job_id, video_id)`, `ON DELETE CASCADE` |
| `transcripts` | Нормализованный текст, реплики JSON, пути и SHA-256 | `PRIMARY KEY (id)`, `UNIQUE(video_id, language_code, subtitle_kind)`; upsert с предварительным поиском предотвращает конфликт legacy `id` |
| `transcript_fts` | Полнотекстовый индекс FTS5 | `transcript_id`, `title`, `plain_text`, `channel` |
| `settings` | Версионированный снимок настроек (`SettingsV1`) | `PRIMARY KEY (key)` |
| `schema_migrations` | Применённые миграции (`v1`, `v2`) | `PRIMARY KEY (version)` |

---

## 5. Безопасность и гигиена

- Проверка источника IPC (`validateIpcSender`) и белый список внешних URL (YouTube, Notion).
- Строгий CSP без `unsafe-eval`, минимальное окружение для дочернего `yt-dlp`, редактирование токенов и путей в логах.
- Ротация логов (`512 KB` на файл, лимит `3 MB`, TTL `7` дней) и очистка `.temp/` старше `24 ч.`.
- Нулевая телеметрия; автоматическая проверка `scripts/verify-privacy.mjs` в CI на каждом коммите.
