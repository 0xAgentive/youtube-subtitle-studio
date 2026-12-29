import React, { useEffect, useState, useCallback } from 'react';
import { useApp, type ScreenName } from './context/AppContext.tsx';
import { NewJobScreen } from './screens/NewJobScreen.tsx';
import { QueueScreen } from './screens/QueueScreen.tsx';
import { LibraryScreen } from './screens/LibraryScreen.tsx';
import { SettingsScreen } from './screens/SettingsScreen.tsx';
import { DiagnosticsScreen } from './screens/DiagnosticsScreen.tsx';
import { WelcomeModal } from './components/WelcomeModal.tsx';

export const App: React.FC = () => {
  const {
    screen,
    setScreen,
    theme,
    toggleTheme,
    locale,
    setLocale,
    t,
    toast,
    closeToast,
    settingsError,
    refreshSettings,
    engineInfo,
    engineUpdate,
    cookieStatus,
    acquiringCookiesGlobal,
    acquireCookiesOneClick,
    serverOffline,
    appStopped,
    shuttingDown,
    confirmShutdown,
    checkReconnectAfterStop,
    reportRpcError,
    checkServerHealth,
    setShowWelcome,
  } = useApp();

  const [showQuitModal, setShowQuitModal] = useState(false);
  const [activeJobsCountForQuit, setActiveJobsCountForQuit] = useState(0);
  const [checkingReconnect, setCheckingReconnect] = useState(false);
  const [stillStopped, setStillStopped] = useState(false);

  const openQuitModal = useCallback(async () => {
    setShowQuitModal(true);
    setActiveJobsCountForQuit(0);
    try {
      const isWebMode = Boolean((window as unknown as { __subtitleStudioWebMode?: boolean }).__subtitleStudioWebMode);
      if (isWebMode) {
        const res = await fetch('/api/health');
        if (res.ok) {
          const data = await res.json();
          if (typeof data?.activeJobs === 'number') {
            setActiveJobsCountForQuit(data.activeJobs);
            return;
          }
        }
      }
      if (window.subtitleStudio?.listJobs) {
        let count = 0;
        let fetched = 0;
        let total = Infinity;
        let page = 1;
        const pageSize = 100;
        while (fetched < total && fetched < 1000) {
          const res = await window.subtitleStudio.listJobs(page, pageSize);
          const jobs = Array.isArray(res?.jobs) ? res.jobs : [];
          total = typeof res?.total === 'number' ? res.total : jobs.length;
          if (jobs.length === 0) break;
          count += jobs.filter((j) => j.state === 'running' || j.state === 'queued').length;
          fetched += jobs.length;
          if (jobs.length < pageSize) break;
          page++;
        }
        setActiveJobsCountForQuit(count);
      }
    } catch (err) {
      reportRpcError(err);
    }
  }, [reportRpcError]);

  const screenTitles: Record<ScreenName, string> = {
    new: t('nav.newJob'),
    queue: t('nav.queue'),
    library: t('nav.library'),
    settings: t('nav.settings'),
    diagnostics: t('nav.diagnostics'),
  };

  // Global hotkey 'N' for new job and Escape to close Quit modal
  useEffect(() => {
    if (appStopped) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (showQuitModal) {
        if (e.key === 'Escape' && !shuttingDown) {
          e.preventDefault();
          setShowQuitModal(false);
        }
        return;
      }
      const target = e.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) {
        return;
      }
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setScreen('new');
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [setScreen, appStopped, showQuitModal, shuttingDown]);

  const handleReconnectClick = useCallback(async () => {
    setCheckingReconnect(true);
    setStillStopped(false);
    const ok = await checkReconnectAfterStop();
    if (!ok) {
      setStillStopped(true);
    }
    setCheckingReconnect(false);
  }, [checkReconnectAfterStop]);

  if (appStopped) {
    return (
      <div className="stopped-shell">
        <div className="stopped-card" role="status" aria-live="polite">
          <div className="stopped-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 2v10" />
              <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
            </svg>
          </div>
          <h1>{t('shutdown.stoppedTitle')}</h1>
          <p>{t('shutdown.stoppedDesc')}</p>
          <small>{t('shutdown.stoppedHint')}</small>
          <div className="stopped-actions">
            <button
              className="secondary-button"
              type="button"
              disabled={checkingReconnect}
              onClick={() => handleReconnectClick()}
            >
              {checkingReconnect ? t('shutdown.checkingBtn') : t('shutdown.reconnectBtn')}
            </button>
          </div>
          {stillStopped && (
            <small role="status" style={{ display: 'block', marginTop: 12, color: 'var(--warning)' }}>
              {t('shutdown.stillStoppedHint')}
            </small>
          )}
        </div>
      </div>
    );
  }

  return (
    <>
      <a className="skip-link" href="#main">
        {t('nav.skipToContent')}
      </a>
      <div className="app-shell">
        <aside className="sidebar" aria-label={t('nav.mainNavigation')}>
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              <svg viewBox="0 0 32 32" style={{ width: 22, height: 22 }}>
                <rect x="3" y="6" width="26" height="17" rx="4" fill="none" stroke="#F4F5F8" strokeWidth="2.4" />
                <path d="M9 23 L9 27 L14 23" fill="none" stroke="#F4F5F8" strokeWidth="2.4" strokeLinejoin="round" strokeLinecap="round" />
                <rect x="7" y="11" width="11" height="2.4" rx="1.2" fill="#12B5CB" />
                <rect x="20" y="11" width="5" height="2.4" rx="1.2" fill="#F4F5F8" fillOpacity="0.45" />
                <rect x="7" y="15.6" width="7" height="2.4" rx="1.2" fill="#F4F5F8" fillOpacity="0.45" />
                <rect x="16" y="15.6" width="9" height="2.4" rx="1.2" fill="#12B5CB" />
              </svg>
            </div>
            <div>
              <strong>Subtitle Studio</strong>
              <span>{t('nav.localSubtitles')}</span>
            </div>
          </div>

          <nav className="nav-list">
            <button
              className={`nav-item ${screen === 'new' ? 'active' : ''}`}
              data-screen="new"
              type="button"
              aria-current={screen === 'new' ? 'page' : undefined}
              onClick={() => setScreen('new')}
            >
              <span className="nav-icon">＋</span>
              <span>{t('nav.newJob')}</span>
              <kbd>N</kbd>
            </button>
            <button
              className={`nav-item ${screen === 'queue' ? 'active' : ''}`}
              data-screen="queue"
              type="button"
              aria-current={screen === 'queue' ? 'page' : undefined}
              onClick={() => setScreen('queue')}
            >
              <span className="nav-icon">⇅</span>
              <span>{t('nav.queue')}</span>
            </button>
            <button
              className={`nav-item ${screen === 'library' ? 'active' : ''}`}
              data-screen="library"
              type="button"
              aria-current={screen === 'library' ? 'page' : undefined}
              onClick={() => setScreen('library')}
            >
              <span className="nav-icon">▤</span>
              <span>{t('nav.library')}</span>
            </button>
          </nav>

          <div className="sidebar-section-label">{t('nav.system')}</div>
          <nav className="nav-list bottom">
            <button
              className={`nav-item ${screen === 'settings' ? 'active' : ''}`}
              data-screen="settings"
              type="button"
              aria-current={screen === 'settings' ? 'page' : undefined}
              onClick={() => setScreen('settings')}
            >
              <span className="nav-icon">⚙</span>
              <span>{t('nav.settings')}</span>
            </button>
            <button
              className={`nav-item ${screen === 'diagnostics' ? 'active' : ''}`}
              data-screen="diagnostics"
              type="button"
              aria-current={screen === 'diagnostics' ? 'page' : undefined}
              onClick={() => setScreen('diagnostics')}
            >
              <span className="nav-icon">◉</span>
              <span>{t('nav.diagnostics')}</span>
              <span className="status-dot ok" title={t('nav.systemReady')} />
            </button>
          </nav>

          {/* Compact RU / EN language switcher + 1-click cookies alert in sidebar */}
          <div className="sidebar-controls">
            <div className="sidebar-lang-row" aria-label={t('nav.languageSwitch')}>
              <span>{locale === 'en' ? 'Lang' : 'Язык'}</span>
              <div className="segmented compact sidebar-lang-seg">
                <button
                  type="button"
                  id="langToggleRu"
                  className={locale === 'ru' ? 'selected' : ''}
                  onClick={() => setLocale('ru')}
                >
                  RU
                </button>
                <button
                  type="button"
                  id="langToggleEn"
                  className={locale === 'en' ? 'selected' : ''}
                  onClick={() => setLocale('en')}
                >
                  EN
                </button>
              </div>
            </div>

            {cookieStatus && !cookieStatus.configured && (
              <div className="sidebar-cookie-card" role="region" aria-label={t('footer.cookiesMissingTitle')}>
                <div className="sidebar-cookie-head">
                  <span className="status-dot warn" />
                  <strong>{t('footer.cookiesMissingTitle')}</strong>
                </div>
                <p>{t('footer.cookiesMissingDesc')}</p>
                <button
                  type="button"
                  className="secondary-button compact full"
                  disabled={acquiringCookiesGlobal}
                  onClick={() => acquireCookiesOneClick()}
                >
                  🔑 {acquiringCookiesGlobal ? t('footer.connectingCookiesBtn') : t('footer.connectCookiesBtn')}
                </button>
              </div>
            )}
          </div>

          <div className="sidebar-footer">
            <div className="engine-row" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span className="status-dot ok" />
                <span style={{ fontFamily: 'var(--font-mono)', fontVariantNumeric: 'tabular-nums slashed-zero' }}>
                  yt-dlp {engineInfo.ytDlpVersion || '—'}
                </span>
              </div>
              {engineUpdate?.updateAvailable ? (
                <button
                  type="button"
                  className="engine-update-pill"
                  onClick={() => setScreen('settings')}
                  title={`${engineUpdate.currentVersion || '—'} → ${engineUpdate.latestVersion}`}
                >
                  ↑ {t('footer.updateAvailable')}
                </button>
              ) : engineInfo.ytDlpSource === 'override' ? (
                <span className="engine-custom-tag">{t('footer.customEngine')}</span>
              ) : null}
            </div>
            <div className="profile-button" style={{ cursor: 'default' }}>
              <span className="avatar" aria-hidden="true">
                <svg viewBox="0 0 20 20" style={{ width: 15, height: 15 }}>
                  <path d="M10 2.5L4.5 5v4.6c0 3.6 2.35 6.85 5.5 7.9 3.15-1.05 5.5-4.3 5.5-7.9V5L10 2.5z" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
                  <path d="M7.5 10.2l1.7 1.7 3.4-3.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </span>
              <span>
                <b>{t('footer.localMode')}</b>
                <small>{t('footer.dataNotSent')}</small>
              </span>
            </div>
            {window.subtitleStudio?.shutdownApp && (
              <button
                type="button"
                id="quitAppButton"
                className="quit-sidebar-button"
                aria-label={t('nav.quitAppTooltip')}
                title={t('nav.quitAppTooltip')}
                onClick={() => openQuitModal()}
              >
                <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 2.5v7" />
                  <path d="M15.1 5.1a7 7 0 1 1-10.2 0" />
                </svg>
                <span>{t('footer.quitApp')}</span>
              </button>
            )}
          </div>
        </aside>

        <div className="workspace">
          <header className="topbar">
            <div className="breadcrumb" id="breadcrumb">
              {screenTitles[screen]}
            </div>
            <div className="top-actions">
              <button
                className="icon-button"
                id="themeToggle"
                type="button"
                aria-label={t('nav.toggleTheme')}
                title={t('nav.toggleTheme')}
                onClick={toggleTheme}
              >
                {theme === 'dark' ? '☼' : '◐'}
              </button>
              <button
                className="help-button"
                type="button"
                title={t('nav.helpOnboarding')}
                aria-label={t('nav.helpOnboarding')}
                onClick={() => setShowWelcome(true)}
              >
                ?
              </button>
              {window.subtitleStudio?.shutdownApp && (
                <button
                  className="icon-button quit-icon-button"
                  id="topbarQuitButton"
                  type="button"
                  title={t('nav.quitAppTooltip')}
                  aria-label={t('nav.quitAppTooltip')}
                  onClick={() => openQuitModal()}
                >
                  <svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M10 2.5v7" />
                    <path d="M15.1 5.1a7 7 0 1 1-10.2 0" />
                  </svg>
                </button>
              )}
            </div>
          </header>

          <main id="main" tabIndex={-1}>
            {serverOffline && (
              <div className="offline-banner" role="alert">
                <div>
                  <strong>{t('banner.serverOfflineTitle')}</strong>
                  <p>{t('banner.serverOfflineDesc')}</p>
                </div>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => checkServerHealth()}
                >
                  {t('banner.reconnectNow')}
                </button>
              </div>
            )}
            {settingsError && (
              <div
                role="alert"
                style={{
                  margin: '16px 24px',
                  padding: '12px 18px',
                  borderRadius: 10,
                  background: 'var(--danger-soft)',
                  color: 'var(--danger)',
                  border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <span>{t('errors.settingsLoadFailed')}</span>
                <button
                  className="secondary-button"
                  type="button"
                  onClick={() => refreshSettings()}
                >
                  {t('common.repeat')}
                </button>
              </div>
            )}
            <NewJobScreen />
            <QueueScreen />
            <LibraryScreen />
            <SettingsScreen />
            <DiagnosticsScreen />
          </main>
        </div>
      </div>

      <WelcomeModal />

      {showQuitModal && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="quitModalTitle"
          onClick={() => {
            if (!shuttingDown) setShowQuitModal(false);
          }}
        >
          <div className="modal-window quit-modal" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2 id="quitModalTitle">{t('shutdown.modalTitle')}</h2>
              <button
                type="button"
                className="icon-button"
                aria-label={t('common.close')}
                disabled={shuttingDown}
                onClick={() => setShowQuitModal(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-body quit-modal-body">
              <p>
                {activeJobsCountForQuit > 0
                  ? t('shutdown.activeJobsWarning', { count: activeJobsCountForQuit })
                  : t('shutdown.idleDesc')}
              </p>
            </div>
            <div className="modal-footer">
              <button
                type="button"
                className="secondary-button"
                disabled={shuttingDown}
                onClick={() => setShowQuitModal(false)}
              >
                {t('common.cancel')}
              </button>
              <button
                type="button"
                id="confirmQuitAppButton"
                className="danger-button"
                disabled={shuttingDown}
                onClick={() => confirmShutdown()}
              >
                {shuttingDown
                  ? t('shutdown.stoppingBtn')
                  : activeJobsCountForQuit > 0
                    ? t('shutdown.confirmPauseBtn')
                    : t('shutdown.confirmBtn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div className="toast show" id="toast" role="status" aria-live="polite">
          <span className={`toast-icon ${toast.isError ? 'error' : ''}`}>
            {toast.isError ? '!' : '✓'}
          </span>
          <div>
            <strong id="toastTitle">{toast.title}</strong>
            <p id="toastText">{toast.text}</p>
          </div>
          <button aria-label={t('common.close')} id="closeToast" type="button" onClick={closeToast}>
            ×
          </button>
        </div>
      )}
    </>
  );
};
