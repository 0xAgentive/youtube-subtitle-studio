import React from 'react';
import { useApp } from '../context/AppContext.tsx';

export const WelcomeModal: React.FC = () => {
  const {
    showWelcome,
    completeWelcome,
    locale,
    setLocale,
    t,
    settings,
    updateSettings,
    cookieStatus,
    acquiringCookiesGlobal,
    acquireCookiesOneClick,
    createDesktopShortcut,
    showToast,
  } = useApp();

  if (!showWelcome) return null;

  const currentOutputDir = settings?.output?.defaultOutputDirectory || 'C:/Subtitles';

  const handlePickFolder = async () => {
    try {
      if (window.subtitleStudio?.chooseOutputDirectory) {
        const picked = await window.subtitleStudio.chooseOutputDirectory();
        if (picked && settings) {
          await updateSettings({
            ...settings,
            output: { ...settings.output, defaultOutputDirectory: picked },
          });
        }
      }
    } catch (err) {
      showToast(t('common.error'), (err as Error).message, true);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="welcome-modal-title">
      <div className="modal-window welcome-modal-window" style={{ maxWidth: 640 }}>
        <div className="modal-header">
          <div>
            <p className="eyebrow" style={{ marginBottom: 4 }}>{t('welcome.eyebrow')}</p>
            <h2 id="welcome-modal-title" style={{ margin: 0 }}>{t('welcome.title')}</h2>
          </div>
          <button
            className="icon-button"
            type="button"
            aria-label={t('common.close')}
            onClick={() => completeWelcome()}
          >
            ✕
          </button>
        </div>

        <div className="modal-body" style={{ padding: '20px 24px', display: 'grid', gap: 14 }}>
          <p style={{ margin: 0, color: 'var(--ink-secondary)', fontSize: 13.5 }}>
            {t('welcome.subtitle')}
          </p>

          <div className="welcome-step-card">
            <div className="welcome-step-meta">
              <strong>{t('welcome.stepLangTitle')}</strong>
            </div>
            <div className="segmented compact">
              <button
                type="button"
                className={locale === 'ru' ? 'selected' : ''}
                onClick={() => setLocale('ru')}
              >
                Русский
              </button>
              <button
                type="button"
                className={locale === 'en' ? 'selected' : ''}
                onClick={() => setLocale('en')}
              >
                English
              </button>
            </div>
          </div>

          <div className="welcome-step-card">
            <div className="welcome-step-meta">
              <strong>{t('welcome.stepFolderTitle')}</strong>
              <small style={{ fontFamily: 'var(--font-mono)' }}>{currentOutputDir}</small>
            </div>
            <button className="secondary-button" type="button" onClick={handlePickFolder}>
              📁 {t('settings.change')}
            </button>
          </div>

          <div className="welcome-step-card">
            <div className="welcome-step-meta">
              <strong>{t('welcome.stepCookiesTitle')}</strong>
              <small>
                {cookieStatus?.configured
                  ? t('welcome.stepCookiesConnected', { count: cookieStatus.count })
                  : t('welcome.stepCookiesMissing')}
              </small>
            </div>
            {cookieStatus?.configured ? (
              <span className="state-chip success">{t('footer.cookiesReadyBadge')}</span>
            ) : (
              <button
                className="secondary-button"
                type="button"
                disabled={acquiringCookiesGlobal}
                onClick={() => acquireCookiesOneClick()}
              >
                🔑 {acquiringCookiesGlobal ? t('footer.connectingCookiesBtn') : t('footer.connectCookiesBtn')}
              </button>
            )}
          </div>

          <div className="welcome-step-card">
            <div className="welcome-step-meta">
              <strong>{t('welcome.stepShortcutTitle')}</strong>
              <small>{t('welcome.stepShortcutDesc')}</small>
            </div>
            <button
              className="secondary-button"
              type="button"
              onClick={() => createDesktopShortcut()}
            >
              🖥 {t('welcome.createShortcutBtn')}
            </button>
          </div>
        </div>

        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
          <button
            className="primary-button"
            type="button"
            onClick={() => completeWelcome()}
          >
            {t('welcome.startWorkBtn')}
          </button>
        </div>
      </div>
    </div>
  );
};
