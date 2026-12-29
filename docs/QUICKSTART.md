**🇬🇧 English** | [🇷🇺 Русский](ru/QUICKSTART.md) | [← README.md](../README.md)

# Quick Start Guide

This guide covers installing prebuilt Windows binaries, running Web Mode from source, verifying checks, and building installers.

---

## Prerequisites

| Mode | Requirements |
|---|---|
| **Prebuilt Windows App** | Windows 10/11 x64 (no Node.js required; `yt-dlp.exe` and `deno.exe` are bundled) |
| **Web Mode / Source Build** | Node.js `>= 22.6.0` (uses native `--experimental-strip-types`), npm `>= 10` |
| **Packaging Windows Installers** | Windows 10/11 x64, Node.js `>= 22.6.0`, internet access for first `acquire-binaries.mjs` run |

---

## 1. Prebuilt Windows Release (Recommended)

1. Download either artifact from [Latest Release](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest):
   - `YouTube-Subtitle-Studio-1.2.0-windows-x64-setup.exe` (NSIS installer)
   - `YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe` (portable)
2. Verify checksum against `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash ".\YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe" -Algorithm SHA256
   ```
3. Launch **Subtitle Studio**, choose your default export directory, and optionally connect YouTube cookies in 1 click from the Welcome screen or **Settings → Sources & Cookies**.

---

## 2. Run from Source (Web Mode)

```bash
git clone https://github.com/0xAgentive/youtube-subtitle-studio.git
cd youtube-subtitle-studio
npm install
node scripts/acquire-binaries.mjs
npm run build
npm run web
```

- Web UI URL: `http://127.0.0.1:4173/`
- Health check: `http://127.0.0.1:4173/api/health`
- Local data directory: `%APPDATA%\youtube-subtitle-studio\` (`subtitle-studio.db`, `user_cookies/cookies.txt`, `logs/app.log`)

### Independent Windows Background Launch (Survives IDE Restarts)

To start or reclaim the Web server independently in interactive Session 1 under `explorer.exe`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-web.ps1 -Restart -NoOpen
```

Create a Desktop shortcut anytime with:

```bash
npm run shortcut:desktop
```

Stop the background server cleanly anytime via the in-app **Quit App** button, `npm run stop`, or `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-web.ps1 -Stop`. By default, Web Mode also auto-shuts down after `15` minutes with no open tabs, no active jobs, and manual playlist sync (configurable to `Off / 15 / 30 / 60 min` under **Settings → Performance**).

---

## 3. Electron Desktop Development & Packaging

```bash
# Development mode
npm run dev

# Production build + Windows x64 NSIS/Portable installers
npm run build
npm run package:win
npm run verify:package
```

---

## 4. Verification Checklist

```bash
npm run typecheck            # Strict TypeScript check
npm test                     # Package unit tests
npm run test:integration     # Scheduler, Circuit Breaker, Skip & export pipeline
npm run test:faults          # Crash reconciliation & concurrency stress tests
npm run verify:privacy       # Privacy, secret & hygiene scan
npm run test:e2e             # Playwright UI, a11y, i18n & viewport invariants
```
