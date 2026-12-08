import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { DiagnosticReport } from '@subtitle-studio/contracts';

const COMPONENT_NAMES: Record<string, { ru: string; en: string }> = {
  storage: { ru: 'Файловое хранилище и база данных', en: 'File storage & database' },
  'yt-dlp': { ru: 'Движок yt-dlp (выгрузка субтитров)', en: 'yt-dlp engine (subtitle extractor)' },
  deno: { ru: 'Рантайм Deno (JS-решатели YouTube)', en: 'Deno runtime (YouTube JS solvers)' },
  network: { ru: 'Сетевой стек и маршрутизация прокси', en: 'Network stack & proxy routing' },
  'binary-lock': { ru: 'Контрольные суммы бинарных файлов (SHA-256)', en: 'Binary checksums (SHA-256)' },
};

function formatBytesCompact(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const DiagnosticsScreen: React.FC = () => {
  const { screen, showToast, refreshEngineInfo, t, locale, reportRpcError, logsDir } = useApp();
  const isActive = screen === 'diagnostics';
  const [report, setReport] = useState<DiagnosticReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [upgradingEngine, setUpgradingEngine] = useState(false);
  const [logs, setLogs] = useState<string[]>([]);
  const [logFilter, setLogFilter] = useState<'ALL' | 'INFO' | 'WARN' | 'ERROR'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const logConsoleRef = useRef<HTMLDivElement>(null);

  const runDiagnostics = async () => {
    setLoading(true);
    try {
      if (window.subtitleStudio?.getDiagnostics) {
        const res = await window.subtitleStudio.getDiagnostics();
        setReport(res);
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    } finally {
      setLoading(false);
    }
  };

  const fetchLogs = async () => {
    try {
      if (window.subtitleStudio?.getLogs) {
        const lines = await window.subtitleStudio.getLogs(300);
        setLogs(lines || []);
      }
    } catch (err) {
      reportRpcError(err);
    }
  };

  useEffect(() => {
    if (!isActive) return;
    runDiagnostics();
    fetchLogs();
  }, [isActive]);

  useEffect(() => {
    if (!isActive || !autoRefresh) return;
    const timer = setInterval(() => {
      fetchLogs();
    }, 4000);
    return () => clearInterval(timer);
  }, [isActive, autoRefresh]);

  const handleClearLogs = async () => {
    try {
      if (window.subtitleStudio?.clearLogs) {
        await window.subtitleStudio.clearLogs();
        setLogs([]);
        showToast(
          locale === 'en' ? 'Logs cleared' : 'Логи очищены',
          locale === 'en' ? 'app.log and memory buffer cleared.' : 'Файл app.log и буфер в памяти очищены.'
        );
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  };

  const handleCopyLogs = async () => {
    try {
      await navigator.clipboard.writeText(logs.join('\n'));
      showToast(
        locale === 'en' ? 'Logs copied' : 'Логи скопированы',
        locale === 'en' ? `Copied ${logs.length} log lines.` : `Скопировано ${logs.length} строк журнала.`
      );
    } catch {
      showToast(t('common.error'), locale === 'en' ? 'Failed to copy logs.' : 'Не удалось скопировать логи.', true);
    }
  };

  const handleCleanupStorage = async () => {
    try {
      if (window.subtitleStudio?.cleanupStorage) {
        const res = await window.subtitleStudio.cleanupStorage();
        await runDiagnostics();
        await fetchLogs();
        showToast(
          locale === 'en' ? 'Disk cleaned' : 'Диск очищен',
          locale === 'en'
            ? `Removed ${res.removedLogFiles} old logs and ${res.removedTempDirs} temp dirs.`
            : `Удалено старых логов: ${res.removedLogFiles}, папок .temp: ${res.removedTempDirs}.`
        );
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  };

  const handleOpenLogsFolder = async () => {
    try {
      if (window.subtitleStudio?.revealPath) {
        const target = report?.logsDir || logsDir || '__logs__';
        const ok = await window.subtitleStudio.revealPath(target);
        if (ok) {
          showToast(
            locale === 'en' ? 'Logs folder' : 'Папка логов',
            locale === 'en' ? 'Opened logs folder in File Explorer.' : 'Открыт каталог логов в проводнике.'
          );
        } else {
          showToast(t('common.warning'), locale === 'en' ? 'Could not open logs folder.' : 'Не удалось открыть каталог логов.', true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  };

  const handleCopyReport = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      showToast(
        locale === 'en' ? 'Report copied' : 'Отчёт скопирован',
        locale === 'en' ? 'Safe JSON report copied without secrets.' : 'Безопасный отчёт без cookies и секретов скопирован.'
      );
    } catch {
      showToast(t('common.error'), locale === 'en' ? 'Failed to copy report.' : 'Не удалось скопировать отчёт.', true);
    }
  };

  const health = report?.health || [];
  const isPending = loading && !report;
  const allOk = health.length > 0 && health.every((h) => h.status === 'ok');

  const filteredLogs = logs.filter((line) => {
    if (logFilter !== 'ALL' && !line.includes(`[${logFilter}`)) {
      return false;
    }
    if (searchQuery.trim() && !line.toLowerCase().includes(searchQuery.toLowerCase())) {
      return false;
    }
    return true;
  });

  const componentTitle = (name: string) => {
    const entry = COMPONENT_NAMES[name];
    return entry ? entry[locale] : name;
  };

  return (
    <section className={`screen ${isActive ? 'active' : ''}`} data-screen-panel="diagnostics" aria-labelledby="diag-title">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('diagnostics.eyebrow')}</p>
          <h1 id="diag-title">{t('diagnostics.title')}</h1>
          <p>{t('diagnostics.subtitle')}</p>
        </div>
        <button
          className="primary-button"
          id="runDiagnostics"
          type="button"
          disabled={loading}
          onClick={() => {
            runDiagnostics();
            fetchLogs();
            showToast(
              locale === 'en' ? 'Diagnostics refreshed' : 'Диагностика обновлена',
              locale === 'en' ? 'System state and logs updated.' : 'Состояние системы и логи обновлены.'
            );
          }}
        >
          {loading ? t('common.loading') : t('diagnostics.refreshCheckBtn')}
        </button>
      </div>

      <div className={`diagnostic-summary ${isPending ? 'loading-panel' : allOk ? 'success-panel' : 'warning-panel'}`}>
        <div className={`summary-icon ${isPending ? 'spin' : allOk ? '' : 'warn'}`}>
          {isPending ? '↻' : allOk ? '✓' : '!'}
        </div>
        <div>
          <h2>
            {isPending
              ? t('diagnostics.checkingComponentsHeader')
              : allOk
              ? t('diagnostics.systemReadyHeader')
              : t('diagnostics.requiresAttentionHeader')}
          </h2>
          <p>
            {isPending
              ? (locale === 'en' ? 'Polling system modules, runtimes, and network...' : 'Выполняется опрос системных модулей, рантаймов и сетевого подключения...')
              : allOk
              ? (locale === 'en' ? `All ${health.length} required components verified and stable.` : `Все ${health.length} обязательных компонентов проверены и работают стабильно.`)
              : (locale === 'en' ? 'One or more components require attention.' : 'Один или несколько компонентов требуют настройки или перезапуска.')}
          </p>
        </div>
        <span className={`state-chip ${isPending ? 'queued' : allOk ? 'success' : 'warning'}`}>
          {isPending
            ? '…'
            : health.length > 0
            ? `${health.filter((c) => c.status === 'ok').length} / ${health.length}`
            : '…'}
        </span>
      </div>

      <div className="diagnostic-list">
        {isPending
          ? Object.keys(COMPONENT_NAMES).map((key) => (
              <div className="diagnostic-row" key={key}>
                <span className="diag-icon queued">●</span>
                <div>
                  <h3>{componentTitle(key)}</h3>
                  <p>{t('common.loading')}</p>
                </div>
                <code>…</code>
              </div>
            ))
          : health.map((check, idx) => (
              <div className="diagnostic-row" key={idx}>
                <span className={`diag-icon ${check.status === 'ok' ? 'ok' : 'fail'}`}>
                  {check.status === 'ok' ? '✓' : '✕'}
                </span>
                <div>
                  <h3>{componentTitle(check.name)}</h3>
                  <p>{check.message || check.status}</p>
                </div>
                <code>{check.status}</code>
                <button
                  className="text-button"
                  type="button"
                  onClick={() => showToast(componentTitle(check.name), check.message || check.status)}
                >
                  {t('common.info')}
                </button>
              </div>
            ))}
      </div>

      <div className="diagnostic-actions" style={{ marginBottom: 24, flexWrap: 'wrap', gap: 8 }}>
        <button className="secondary-button" type="button" onClick={handleCopyReport}>
          {t('diagnostics.copyReportBtn')}
        </button>
        {window.subtitleStudio?.upgradeEngine && (
          <button
            className="secondary-button"
            type="button"
            disabled={upgradingEngine}
            onClick={async () => {
              setUpgradingEngine(true);
              try {
                const res = await window.subtitleStudio!.upgradeEngine();
                await runDiagnostics();
                await refreshEngineInfo();
                showToast(
                  res.upgraded
                    ? (locale === 'en' ? 'yt-dlp upgraded' : 'Ядро yt-dlp обновлено')
                    : (locale === 'en' ? 'Engine up to date' : 'Ядро актуально'),
                  res.upgraded ? `${res.previousVersion || '—'} → ${res.version}` : `${res.version}`
                );
              } catch (err) {
                if (!reportRpcError(err)) {
                  showToast(t('common.error'), (err as Error).message, true);
                }
              } finally {
                setUpgradingEngine(false);
              }
            }}
          >
            {upgradingEngine ? t('common.loading') : t('diagnostics.upgradeEngineDiagBtn')}
          </button>
        )}
        <span>{t('diagnostics.privacyNote')}</span>
      </div>

      {/* Log Console Section */}
      <div className="log-viewer-panel">
        <div className="log-viewer-header">
          <div className="log-viewer-title">
            <span className="terminal-dot red" />
            <span className="terminal-dot yellow" />
            <span className="terminal-dot green" />
            <strong style={{ marginLeft: 8, fontSize: 13 }}>{t('diagnostics.logConsoleTitle')}</strong>
            <span className="badge-count" style={{ marginLeft: 6, fontSize: 11 }}>
              {t('diagnostics.linesBadge', { count: filteredLogs.length })}
            </span>
            {report?.storageStats && (
              <span className="badge-count" style={{ marginLeft: 6, fontSize: 11 }}>
                {t('diagnostics.storageHint', {
                  used: formatBytesCompact(report.storageStats.logsBytes),
                  cap: formatBytesCompact(report.storageStats.logsCapBytes),
                })}
              </span>
            )}
          </div>
          <div className="log-viewer-toolbar">
            <input
              type="text"
              placeholder={t('diagnostics.searchLogPlaceholder')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="log-search-input"
            />
            <div className="segmented compact">
              {(['ALL', 'INFO', 'WARN', 'ERROR'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  className={logFilter === lvl ? 'selected' : ''}
                  onClick={() => setLogFilter(lvl)}
                >
                  {lvl === 'ALL' ? (locale === 'en' ? 'All' : 'Все') : lvl}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={`chip-button ${autoRefresh ? 'active' : ''}`}
              onClick={() => setAutoRefresh(!autoRefresh)}
            >
              {autoRefresh ? t('diagnostics.autoRefresh') : t('diagnostics.pauseRefresh')}
            </button>
            <button type="button" className="secondary-button compact" onClick={fetchLogs} title={t('queue.refresh')}>
              ↻
            </button>
            <button type="button" className="secondary-button compact" onClick={handleCopyLogs} title={t('library.copyAllText')}>
              📋
            </button>
            <button type="button" className="secondary-button compact" onClick={handleClearLogs} title={t('common.clear')}>
              🗑
            </button>
            {window.subtitleStudio?.cleanupStorage && (
              <button type="button" className="secondary-button compact" onClick={handleCleanupStorage} title={t('diagnostics.cleanupStorageBtn')}>
                {t('diagnostics.cleanupStorageBtn')}
              </button>
            )}
            <button type="button" className="secondary-button compact" onClick={handleOpenLogsFolder}>
              {t('diagnostics.folderBtn')}
            </button>
          </div>
        </div>

        <div className="log-console" ref={logConsoleRef}>
          {filteredLogs.length === 0 ? (
            <div className="log-empty">
              <span>{t('diagnostics.emptyLog')}</span>
            </div>
          ) : (
            filteredLogs.map((line, i) => {
              const isErr = line.includes('[ERROR');
              const isWarn = line.includes('[WARN');
              const isInfo = line.includes('[INFO');
              return (
                <div key={i} className={`log-line ${isErr ? 'err' : isWarn ? 'warn' : isInfo ? 'info' : ''}`}>
                  <span className="log-num">{i + 1}</span>
                  <span className="log-text">{line}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
};
