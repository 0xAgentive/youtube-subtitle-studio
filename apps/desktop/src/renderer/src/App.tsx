import React, { useEffect } from 'react';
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
    checkServerHealth,
    setShowWelcome,
  } = useApp();

  const screenTitles: Record<ScreenName, string> = {
    new: t('nav.newJob'),
    queue: t('nav.queue'),
    library: t('nav.library'),
    settings: t('nav.settings'),
    diagnostics: t('nav.diagnostics'),
  };

  // Global hotkey 'N' for new job
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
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
  }, [setScreen]);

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
