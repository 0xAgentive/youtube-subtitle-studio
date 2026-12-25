## Summary
Describe what changed and why.

## Affected Areas
- [ ] `packages/core` (track selector, parsers, normalizer, logger)
- [ ] `packages/contracts` (schemas, validators, IPC)
- [ ] `packages/persistence` (SQLite, migrations, FTS5)
- [ ] `packages/ytdlp` (runner, probe, updater)
- [ ] `apps/desktop` (Electron main/preload, React UI, i18n)
- [ ] `scripts` / CI / Docs

## Verification Checklist
- [ ] `npm run typecheck` passes
- [ ] `npm run build` passes
- [ ] `npm test`, `npm run test:integration`, and `npm run test:faults` pass
- [ ] `npm run verify:privacy` passes (zero secrets, personal paths, cookies, or junk)
- [ ] Both `ru` and `en` UI strings updated (if UI changed)
