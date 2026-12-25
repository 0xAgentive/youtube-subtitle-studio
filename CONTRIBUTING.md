# Contributing to YouTube Subtitle Studio

Thank you for helping improve **YouTube Subtitle Studio**!

## Prerequisites

- Node.js `>= 22.6.0`
- npm `>= 10`
- Git

## Workspace Map

- `apps/desktop/` — Electron 44 main/preload processes, IPC handlers, `JobScheduler`, `JobWorker`, and React 19 renderer UI.
- `packages/contracts/` — Shared TypeScript schemas, IPC channel definitions, fail-closed request validators.
- `packages/core/` — Subtitle track selector, script detector, URL/Notion parsers, VTT normalizer, retry policy, logger.
- `packages/persistence/` — SQLite WAL migrations, FTS5 search index, job/item/transcript/settings repositories.
- `packages/ytdlp/` — Shell-free `yt-dlp` subprocess runner, probe parser, error classifier, SHA-256 engine updater.
- `scripts/` — Web watcher/server, independent Windows launcher, binary verification, privacy & package gates.
- `tests/` — Integration, fault-tolerance, security, binary-lock, and Playwright E2E tests.

## Local Verification Commands

Before opening a pull request, run:

```bash
npm run typecheck
npm run build
npm test
npm run test:integration
npm run test:faults
npm run verify:privacy
npm run test:e2e
```

## Guidelines

1. **Conventional Commits:** Use `feat:`, `fix:`, `docs:`, `refactor:`, `test:`, or `chore:`.
2. **Bilingual UI & Docs Parity:** Update both Russian (`ru`) and English (`en`) entries in `apps/desktop/src/renderer/src/i18n/translations.ts` whenever adding or modifying UI strings.
3. **Zero PII / Zero Secrets:** Never commit personal paths, cookies, databases, logs, tokens, or real private playlist/Notion URLs. Use synthetic fixtures (`example.org`, `demo_user`) in all tests and docs.
4. **Safety Invariants:** Keep `shell: false` in subprocess runners, never weaken `assertSafeArgs` or `verify:privacy`, and preserve `raw/` originals untouched.

## Pull Request Checklist

- [ ] `npm run typecheck` and `npm run build` pass
- [ ] Unit, integration, and fault tests pass
- [ ] `npm run verify:privacy` reports zero violations
- [ ] Both `ru` and `en` UI strings updated (if UI changed)
- [ ] PR template filled out with verification notes
