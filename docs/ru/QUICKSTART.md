[🇬🇧 English](../QUICKSTART.md) | **🇷🇺 Русский** | [← README.ru.md](../../README.ru.md)

# Быстрый старт

Инструкция по запуску готовых сборок для Windows, работе в Web-режиме из исходников, проверке тестов и сборке установщика.

---

## Требования

| Режим | Требования |
|---|---|
| **Готовая сборка Windows** | Windows 10/11 x64 (Node.js не нужен; `yt-dlp.exe` и `deno.exe` уже внутри) |
| **Web-режим / из исходников** | Node.js `>= 22.6.0` (использует `--experimental-strip-types`), npm `>= 10` |
| **Сборка установщика** | Windows 10/11 x64, Node.js `>= 22.6.0`, доступ к сети для `acquire-binaries.mjs` |

---

## 1. Готовый релиз для Windows (рекомендуется)

1. Скачайте сборку из [последнего релиза](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest):
   - `YouTube-Subtitle-Studio-1.2.0-windows-x64-setup.exe` (установщик NSIS)
   - `YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe` (portable)
2. Проверьте хэш по `SHA256SUMS.txt`:
   ```powershell
   Get-FileHash ".\YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe" -Algorithm SHA256
   ```
3. Запустите **Subtitle Studio**, задайте папку сохранения на стартовом экране и при необходимости подключите cookies YouTube в 1 клик.

---

## 2. Запуск из исходников (Web-режим)

```bash
git clone https://github.com/0xAgentive/youtube-subtitle-studio.git
cd youtube-subtitle-studio
npm install
node scripts/acquire-binaries.mjs
npm run build
npm run web
```

- Интерфейс: `http://127.0.0.1:4173/`
- Проверка здоровья: `http://127.0.0.1:4173/api/health`
- Локальные данные: `%APPDATA%\youtube-subtitle-studio\` (`subtitle-studio.db`, `user_cookies/cookies.txt`, `logs/app.log`)

### Независимый запуск на Windows (не зависит от перезапусков IDE)

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-web.ps1 -Restart -NoOpen
```

Создание ярлыка на рабочем столе:

```bash
npm run shortcut:desktop
```

Штатная остановка фонового сервера: кнопка **«Завершить работу»** в интерфейсе, `npm run stop` или `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-web.ps1 -Stop`. По умолчанию Web-режим также сам завершается через `15` минут при закрытых вкладках, отсутствии активных задач и ручном режиме синхронизации (настраивается `Выкл / 15 / 30 / 60 мин` в **Настройки → Производительность**).

---

## 3. Electron Desktop: разработка и сборка

```bash
npm run dev
npm run build
npm run package:win
npm run verify:package
```

---

## 4. Чек-лист проверки

```bash
npm run typecheck            # Проверка типов TypeScript
npm test                     # Модульные тесты всех пакетов
npm run test:integration     # Тесты планировщика, Circuit Breaker, skip и экспорта
npm run test:faults          # Тесты восстановления после сбоев и конкурентности
npm run verify:privacy       # Проверка приватности и секретов
npm run test:e2e             # Playwright E2E (UI, a11y, i18n, адаптивность)
```
