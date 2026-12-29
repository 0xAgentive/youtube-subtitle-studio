<div align="center">

<img src="resources/icon.png" alt="Логотип YouTube Subtitle Studio" width="96" height="96" />

# YouTube Subtitle Studio

### *Локальное приложение для Windows и Web-режима для пакетной выгрузки, нормализации и полнотекстового поиска (FTS5) субтитров из YouTube и Notion — без зависаний на HTTP 429 и без телеметрии.*

[![Release](https://img.shields.io/github/v/release/0xAgentive/youtube-subtitle-studio?style=flat-square&color=12b5cb)](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/0xAgentive/youtube-subtitle-studio/total?style=flat-square&color=0ea5e9)](https://github.com/0xAgentive/youtube-subtitle-studio/releases)
[![Stars](https://img.shields.io/github/stars/0xAgentive/youtube-subtitle-studio?style=flat-square&color=eab308)](https://github.com/0xAgentive/youtube-subtitle-studio/stargazers)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20x64%20%7C%20Web%20Mode-0ea5e9.svg?style=flat-square)](#-скачать-готовые-приложения)
[![Stack](https://img.shields.io/badge/stack-TypeScript%20%7C%20Electron%2044%20%7C%20React%2019%20%7C%20SQLite%20FTS5-3178c6.svg?style=flat-square)](#-структура-репозитория)
[![CI](https://img.shields.io/github/actions/workflow/status/0xAgentive/youtube-subtitle-studio/ci.yml?branch=main&style=flat-square&label=CI)](https://github.com/0xAgentive/youtube-subtitle-studio/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT-green.svg?style=flat-square)](LICENSE)

<p align="center">
  <b><a href="README.md">🇬🇧 English</a></b> •
  <b><a href="README.ru.md">🇷🇺 Русский</a></b> •
  <b><a href="https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest">⬇️ Последний релиз</a></b> •
  <b><a href="docs/ru/QUICKSTART.md">🛠️ Быстрый старт</a></b> •
  <b><a href="docs/ru/TECHNICAL_PASSPORT.md">📐 Техпаспорт</a></b> •
  <b><a href="docs/USER_GUIDE_RU.md">📖 Руководство</a></b>
</p>

<p align="center">
  <img src="docs/screenshots/hero-queue-triage.png" alt="Экран Очередь YouTube Subtitle Studio с раскрытой панелью разбора ошибок, разделяющей неповторяемые ошибки субтитров с кнопкой пропуска в 1 клик (синтетические демо-данные)" width="900" />
</p>

<sub><em>Выше показаны синтетические демо-данные. Панель разбора ошибок отделяет постоянные проблемы субтитров от временных сетевых сбоев, чтобы один недоступный ролик не останавливал весь плейлист.</em></sub>

---

</div>

**YouTube Subtitle Studio** — открытое local-first приложение (Desktop на Electron для Windows x64 и управляемый Web-режим) для исследователей, инженеров и создателей баз знаний ИИ. Позволяет пакетно выгружать, нормализовать и искать по полному тексту субтитры из видео, плейлистов, отдельных вкладок каналов YouTube (`/videos`, `/streams`, `/shorts`, `/podcasts`) и публичных баз Notion.

База данных SQLite WAL + FTS5, файлы `cookies.txt` (Netscape), бинарники `yt-dlp` / `deno` с проверкой SHA-256 и экспортируемые файлы (`TXT`, `MD`, `JSON`, `SRT`, `VTT`) хранятся **100% локально в `%APPDATA%\youtube-subtitle-studio`** с **нулевой телеметрией**.

---

## ⬇️ Скачать готовые приложения

Скачайте готовые сборки для Windows x64 из [последнего релиза на GitHub](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest) и сверьте контрольные суммы по `SHA256SUMS.txt`:

| Платформа | Тип | Файл | Примечание |
|---|---|---|---|
| **Windows 10/11 x64** | Установщик NSIS | `YouTube-Subtitle-Studio-1.2.0-windows-x64-setup.exe` | Установка для пользователя, ярлыки, сохраняет `%APPDATA%` при удалении |
| **Windows 10/11 x64** | Portable | `YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe` | Работает без установки; включает проверенные `yt-dlp.exe` и `deno.exe` |
| **Все платформы** | Контрольные суммы | `SHA256SUMS.txt` | Проверка через `Get-FileHash -Algorithm SHA256` или `sha256sum -c` |

> **Совет:** нужен запуск из исходников в браузере? См. [Быстрый старт (Web-режим)](#-быстрый-старт).

---

## ⚖️ Сравнение с альтернативами

| Возможность | YouTube Subtitle Studio | Чистый `yt-dlp` CLI | Онлайн-сайты выгрузки | Облачная транскрибация |
|---|---|---|---|---|
| **100% локальная работа и 0 телеметрии** | ✅ Да (`%APPDATA%`) | ✅ Да | ❌ Внешние серверы | ❌ Загрузка аудио/ссылок |
| **Обход ловушек `tlang=` (HTTP 429)** | ✅ Селектор URL | ⚠️ Ручные флаги (`skip=translated_subs` не скрывает `tlang=`) | Неизвестно | N/A |
| **Ошибочный язык стрима (`en-orig` с кириллицей)** | ✅ Проверка скрипта | ❌ Ручная проверка | Неизвестно | ✅ По аудио |
| **Подсказка языка по заголовку (multi-audio дубляж)** | ✅ Да | ❌ Берёт первую дорожку | Неизвестно | N/A |
| **Общий шлюз охлаждения и Circuit Breaker** | ✅ Автоснижение до 1 потока + пауза | ❌ Только на команду | Зависит от сервиса | Лимиты провайдера |
| **Разбор ошибок и пропуск в 1 клик (`skipped`)** | ✅ Да | ❌ Повтор при перезапуске | N/A | N/A |
| **Загрузка ссылок из баз Notion** | ✅ Да (проверка 11-симв. ID) | ❌ Нет | ❌ Нет | ❌ Нет |
| **Полнотекстовый поиск SQLite FTS5** | ✅ Да | ❌ Нет | ❌ Нет | Зависит от сервиса |
| **Цена и лицензия** | **Бесплатно / MIT** | Бесплатно / Unlicense | Лимиты / реклама | Оплата за минуты |

*Сравнение отражает проверенное поведение на декабрь 2026 года.*

---

## ✨ Ключевые возможности

- **Селектор нативных дорожек без `tlang=`:** однопроходный разбор `--dump-single-json` отсекает URL с параметром `tlang=` (автоперевод YouTube, вызывающий мгновенный `HTTP 429`), пока вы сами не включите fallback перевода. Сначала выбираются авторские субтитры, затем нативные `*-orig` / `lang=` (прямая загрузка с fallback на `yt-dlp` по точному ключу).
- **Проверка скрипта и multi-audio подсказка:** если автор забыл сменить язык стрима (`en` при русской речи), проверяется доля кириллицы (`cyrillicRatio >= 0.15`) в содержимом `*-orig`. В режиме `Original` для дублированных роликов с множеством `*-orig` дорожек приоритет определяется по письменности заголовка.
- **Панель разбора ошибок и пропуск (`skipped`):** разделяет постоянные (`NO_SUBTITLES`, `VIDEO_UNAVAILABLE`, `INVALID_SOURCE`, `GEO_RESTRICTED`, `PARSE_FAILED`) и временные/авторизационные сбои (`RATE_LIMITED`, `NETWORK`, `TIMEOUT`, `BOT_CHECK`). Пропущенные видео хранят причину ошибки, отображаются на двойном прогресс-баре, не повторяются и не добавляются повторно при синхронизации плейлиста (при желании любое видео можно вернуть).
- **Global Rate-Limit Gate и Circuit Breaker:** бережная поточность по умолчанию (`1`), паузы `--sleep-requests 1` / `--sleep-subtitles 2`, отменяемые таймеры ожидания (мгновенно просыпаются на паузе), снижение до `1` потока при `429/403` и автопауза при серии ошибок. Лимиты на автопереводе (`tlang=`) не останавливают остальную очередь.
- **Умная синхронизация плейлистов и Notion:** вкладки каналов (`/videos`, `/streams`, `/shorts`, `/podcasts`) не смешиваются; поддерживаются публичные базы Notion со строгой валидацией 11-символьного ID, фильтр по дате выхода и проверка только новых видео после прошлой выгрузки.
- **Cookies в 1 клик и прокси:** захват Netscape `cookies.txt` через CDP или браузерный вход (до 2 автопопыток восстановления на задачу), поддержка HTTP и SOCKS5 прокси с тестом задержки.
- **Независимый Web-режим (Session 1), штатный выход и экономия памяти:** `scripts/launch-web.ps1` запускает `web-watcher.mjs` от имени `explorer.exe` вне дерева процессов IDE. Встроены кнопки **«Завершить работу»** (в сайдбаре и топбаре с предупреждением об активных задачах), `npm run stop`, настраиваемое **автозавершение при простое** (по умолчанию `15 мин`) и ленивая загрузка Playwright (0 зомби-процессов).

---

## 🖼️ Обзор интерфейса (синтетические демо-данные)

| Новая выгрузка — несколько источников и вкладки | Библиотека — мгновенный поиск SQLite FTS5 |
| :---: | :---: |
| <img src="docs/screenshots/desktop-new-export.png" alt="Экран Новая выгрузка с URL вкладок YouTube-каналов, ссылкой Notion и выбором языка/формата" width="415" /> | <img src="docs/screenshots/desktop-library-fts.png" alt="Экран Библиотека с результатами поиска SQLite FTS5 по слову orchestration, инспектором и отметкой сохранности исходного VTT" width="415" /> |
| **Раздельные вкладки и Notion** — вставляйте `/streams`, `/videos` и ссылки Notion вместе; обработка полностью локальна. | **Поиск по всем плейлистам** — подсветка фрагментов, группировка и нетронутый оригинал `raw/*.vtt`. |

| Настройки — поточность и безопасные обновления | Диагностика — проверка SHA-256 и журнал событий |
| :---: | :---: |
| <img src="docs/screenshots/desktop-settings.png" alt="Вкладка Производительность настроек с рекомендацией 1 потока, автозавершением при простое, автопроверкой обновлений, каналом Stable/Nightly и кнопкой обновления yt-dlp по SHA-256 рядом с кнопкой Quit App в сайдбаре" width="415" /> | <img src="docs/screenshots/desktop-diagnostics.png" alt="Экран Диагностика с 5 из 5 зелёных проверок хранилища, yt-dlp, deno, сети и SHA-256 хэшей над очищенной консолью журнала" width="415" /> |
| **Безопасные значения, автовыход и обновления** — 1 поток, автозавершение `Выкл / 15 / 30 / 60 мин`, кнопка **«Завершить работу»** и обновление `yt-dlp` с откатом. | **5/5 проверяемых компонентов** — версии движков, лимит диска и очищенный от секретов `app.log`. |

---

## 🗺️ Архитектура системы

```mermaid
flowchart TD
    UI["React 19 Интерфейс\n(Новая выгрузка • Очередь • Библиотека • Настройки • Диагностика)"]
    Host["Desktop (Electron 44 IPC)\nили Web-сервер (serve-web.mjs :4173)"]
    Sched["JobScheduler\n(Шлюз охлаждения • Circuit Breaker • Cancellable Sleep)"]
    Worker["JobWorker\n(1-проходный Probe • Прямая загрузка • Fallback)"]
    Selector["subtitleTrackSelector\n(Фильтр tlang= • Проверка скрипта • Подсказка заголовка)"]
    Ytdlp["yt-dlp 2026.12.x + deno 2.9.6\n(shell: false • SHA-256 Lock • taskkill /T /F)"]
    DB["SQLite WAL + FTS5\n(jobs • job_items • transcripts • settings)"]
    Disk["Локальная папка экспорта\n(raw/*.vtt • TXT/MD/JSON/SRT/VTT • manifest.json)"]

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

## 🚀 Быстрый старт

### Вариант A — Готовая сборка Windows x64
1. Скачайте `YouTube-Subtitle-Studio-1.2.0-windows-x64-setup.exe` или `YouTube-Subtitle-Studio-1.2.0-windows-x64-portable.exe` из [последнего релиза](https://github.com/0xAgentive/youtube-subtitle-studio/releases/latest).
2. *(Опционально)* Сверьте SHA-256 по `SHA256SUMS.txt`.
3. Запустите приложение, выберите папку сохранения и при необходимости подключите cookies YouTube в 1 клик.

### Вариант B — Запуск из исходников в Web-режиме (Node.js >= 22.6)

```bash
git clone https://github.com/0xAgentive/youtube-subtitle-studio.git
cd youtube-subtitle-studio
npm install
node scripts/acquire-binaries.mjs
npm run build
npm run web
```

Откроет `http://127.0.0.1:4173/` под наблюдением `scripts/web-watcher.mjs`. На Windows используйте `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch-web.ps1` (или ярлык на рабочем столе `npm run shortcut:desktop`) для полностью независимого запуска в `Session 1`. Остановить сервер можно кнопкой **«Завершить работу»** в интерфейсе, командой `npm run stop` или автоматически через 15 минут простоя (настраивается в **Настройки → Производительность**).

### Вариант C — Режим разработки Electron Desktop

```bash
npm run dev
```

Подробности — в [docs/ru/QUICKSTART.md](docs/ru/QUICKSTART.md) и [docs/USER_GUIDE_RU.md](docs/USER_GUIDE_RU.md).

---

## ❓ Частые вопросы (FAQ)

<details>
<summary><b>Уходят ли мои данные или cookies в облако?</b></summary>

Нет. База `subtitle-studio.db`, `cookies.txt`, журналы и экспортированные файлы хранятся локально в `%APPDATA%\youtube-subtitle-studio` и выбранной вами папке. Запросы идут только к YouTube, Notion (по указанной ссылке), вашему прокси или GitHub Releases при ручной/плановой проверке обновлений `yt-dlp`.
</details>

<details>
<summary><b>Почему раньше возникал HTTP 429 даже с активными cookies?</b></summary>

Эндпоинт `/api/timedtext` на YouTube сразу возвращает `HTTP 429` на URL с параметром `tlang=` (автоперевод). Начиная с `v1.1.0`, селектор проверяет URL дорожек напрямую, не запрашивает `tlang=` без явного разрешения, проверяет реальную письменность текста у `*-orig` дорожек и изолирует лимиты от всей очереди.
</details>

<details>
<summary><b>Что делать с видео без подходящих субтитров или удалёнными роликами?</b></summary>

Они автоматически выделяются как **«Не решается повтором»** в панели разбора ошибок. Кнопка **«Пропустить нерешаемые»** переводит их в статус `skipped` с сохранением причины — они не будут повторяться и не появятся снова при проверке обновлений плейлиста.
</details>

---

## 📁 Структура репозитория

```text
├── .github/                 # CI (ubuntu-latest), шаблоны Issues и PR
├── apps/desktop/            # Electron 44 main/preload, IPC, JobScheduler, JobWorker, React 19 UI
├── docs/                    # Документация EN, скриншоты, Social Preview, зеркало RU (docs/ru/)
├── packages/
│   ├── contracts/           # Контракты TypeScript, валидаторы запросов, схема настроек
│   ├── core/                # Селектор дорожек, проверка скрипта, парсеры URL/Notion, VTT, логгер
│   ├── persistence/         # Миграции SQLite WAL, библиотека FTS5, репозитории задач и элементов
│   └── ytdlp/               # Безопасный запуск yt-dlp (taskkill /T /F), парсер, SHA-256 апдейтер
├── resources/               # Иконка и BINARY_LOCK.json (бинарники качаются acquire-binaries.mjs)
├── scripts/                 # Web watcher/server, независимый лаунчер Session 1, проверки приватности
└── tests/                   # Интеграционные, fault-тесты, security, binary-lock и Playwright E2E
```

---

## 🤝 Участие, безопасность и лицензия

- Правила участия: [CONTRIBUTING.md](CONTRIBUTING.md) и [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- Уязвимости сообщайте приватно через [SECURITY.md](SECURITY.md) (GitHub Security Advisories).
- История изменений: [CHANGELOG.md](CHANGELOG.md).
- Лицензия: [MIT License](LICENSE). Сторонние компоненты: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Если **YouTube Subtitle Studio** экономит вам время — поставьте **⭐ Star**, это помогает проекту расти.
