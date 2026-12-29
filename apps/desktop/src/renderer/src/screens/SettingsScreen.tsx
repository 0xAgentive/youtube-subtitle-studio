import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { SettingsV1 } from '@subtitle-studio/contracts';

export const SettingsScreen: React.FC = () => {
  const {
    screen,
    settings,
    updateSettings,
    refreshSettings,
    showToast,
    theme,
    toggleTheme,
    locale,
    setLocale,
    t,
    engineInfo,
    refreshEngineInfo,
    engineUpdate,
    setEngineUpdate,
    refreshCookieStatus,
    reportRpcError,
    createDesktopShortcut,
    setShowWelcome,
  } = useApp();
  const isActive = screen === 'settings';
  const [activeTab, setActiveTab] = useState<'general' | 'cookies' | 'performance'>('general');

  // Form state
  const [outputDir, setOutputDir] = useState(settings?.output?.defaultOutputDirectory || 'C:/Subtitles');
  const [openFolder, setOpenFolder] = useState(settings?.general?.autoRevealInFolder ?? false);
  const [notifications, setNotifications] = useState(settings?.general?.notifications ?? true);
  const [cookiesFile, setCookiesFile] = useState(settings?.network?.cookieFile || '');
  const [proxyUrl, setProxyUrl] = useState(settings?.network?.proxyUrl || '');
  const [concurrency, setConcurrency] = useState<1 | 2 | 3 | 4>(settings?.engine?.concurrency || 1);
  const [testingProxy, setTestingProxy] = useState(false);
  const [proxyTestResult, setProxyTestResult] = useState<{ ok: boolean; ip?: string; latencyMs?: number; message?: string; error?: string } | null>(null);
  const [acquiringCookies, setAcquiringCookies] = useState(false);
  const [cookieAcquireResult, setCookieAcquireResult] = useState<{ success: boolean; message: string } | null>(null);
  const [engineChannel, setEngineChannel] = useState<'stable' | 'nightly'>(settings?.engine?.channel || 'stable');
  const [autoCheckUpdates, setAutoCheckUpdates] = useState<boolean>(settings?.engine?.autoCheckUpdates ?? true);
  const [playlistSyncMode, setPlaylistSyncMode] = useState<'manual' | 'auto'>(settings?.engine?.playlistSyncMode || 'manual');
  const [playlistSyncIntervalHours, setPlaylistSyncIntervalHours] = useState<number>(settings?.engine?.playlistSyncIntervalHours || 6);
  const [playlistSyncOnStartup, setPlaylistSyncOnStartup] = useState<boolean>(settings?.engine?.playlistSyncOnStartup ?? true);
  const [idleShutdownMinutes, setIdleShutdownMinutes] = useState<number>(settings?.engine?.idleShutdownMinutes ?? 15);
  const [checkingEngine, setCheckingEngine] = useState(false);
  const [upgradingEngine, setUpgradingEngine] = useState(false);

  useEffect(() => {
    if (settings) {
      if (settings.output?.defaultOutputDirectory) setOutputDir(settings.output.defaultOutputDirectory);
      if (typeof settings.general?.autoRevealInFolder === 'boolean') setOpenFolder(settings.general.autoRevealInFolder);
      if (typeof settings.general?.notifications === 'boolean') setNotifications(settings.general.notifications);
      if (settings.network?.cookieFile) setCookiesFile(settings.network.cookieFile);
      if (settings.network?.proxyUrl) setProxyUrl(settings.network.proxyUrl);
      if (settings.engine?.concurrency) setConcurrency(settings.engine.concurrency);
      if (settings.engine?.channel) setEngineChannel(settings.engine.channel);
      if (typeof settings.engine?.autoCheckUpdates === 'boolean') setAutoCheckUpdates(settings.engine.autoCheckUpdates);
      if (settings.engine?.playlistSyncMode) setPlaylistSyncMode(settings.engine.playlistSyncMode);
      if (typeof settings.engine?.playlistSyncIntervalHours === 'number') setPlaylistSyncIntervalHours(settings.engine.playlistSyncIntervalHours);
      if (typeof settings.engine?.playlistSyncOnStartup === 'boolean') setPlaylistSyncOnStartup(settings.engine.playlistSyncOnStartup);
      if (typeof settings.engine?.idleShutdownMinutes === 'number') setIdleShutdownMinutes(settings.engine.idleShutdownMinutes);
    }
  }, [settings]);

  const handleCheckEngineUpdate = async () => {
    if (!window.subtitleStudio?.checkEngineUpdate) return;
    setCheckingEngine(true);
    try {
      const res = await window.subtitleStudio.checkEngineUpdate();
      setEngineUpdate(res);
      localStorage.setItem('subtitle_studio_last_update_check', String(Date.now()));
      if (res.updateAvailable) {
        showToast(
          locale === 'en' ? 'yt-dlp update available' : 'Доступно обновление yt-dlp',
          `${res.currentVersion || '—'} → ${res.latestVersion}`
        );
      } else {
        showToast(
          locale === 'en' ? 'Engine up to date' : 'Ядро актуально',
          `${res.latestVersion}`
        );
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    } finally {
      setCheckingEngine(false);
    }
  };

  const handleUpgradeEngine = async () => {
    if (!window.subtitleStudio?.upgradeEngine) return;
    setUpgradingEngine(true);
    try {
      const res = await window.subtitleStudio.upgradeEngine({ channel: engineChannel });
      await refreshEngineInfo();
      setEngineUpdate(null);
      if (res.upgraded) {
        showToast(
          locale === 'en' ? 'yt-dlp upgraded' : 'Ядро yt-dlp обновлено',
          `${res.previousVersion || '—'} → ${res.version}`
        );
      } else {
        showToast(locale === 'en' ? 'Engine up to date' : 'Ядро актуально', `${res.version}`);
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    } finally {
      setUpgradingEngine(false);
    }
  };

  const handleRollbackEngine = async () => {
    if (!window.subtitleStudio?.rollbackEngine) return;
    setUpgradingEngine(true);
    try {
      const res = await window.subtitleStudio.rollbackEngine();
      await refreshEngineInfo();
      setEngineUpdate(null);
      showToast(
        locale === 'en' ? 'Engine rolled back' : 'Выполнен откат ядра',
        `${res.version || 'bundled'}`
      );
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    } finally {
      setUpgradingEngine(false);
    }
  };

  const handleSelectFolder = async () => {
    try {
      if (window.subtitleStudio?.chooseOutputDirectory) {
        const dir = await window.subtitleStudio.chooseOutputDirectory();
        if (dir) {
          setOutputDir(dir);
          save({ output: { defaultOutputDirectory: dir } });
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const save = async (changes: {
    general?: Partial<SettingsV1['general']>;
    output?: Partial<SettingsV1['output']>;
    network?: Partial<SettingsV1['network']>;
    engine?: Partial<SettingsV1['engine']>;
    languages?: Partial<SettingsV1['languages']>;
  }) => {
    if (!settings) return;
    const updated: SettingsV1 = {
      ...settings,
      general: { ...settings.general, ...(changes.general || {}) },
      output: { ...settings.output, ...(changes.output || {}) },
      network: { ...settings.network, ...(changes.network || {}) },
      engine: { ...settings.engine, ...(changes.engine || {}) },
      languages: { ...settings.languages, ...(changes.languages || {}) },
    };
    await updateSettings(updated);
  };

  const handleExportSettings = async () => {
    try {
      if (window.subtitleStudio?.exportSettings) {
        const rawJson = await window.subtitleStudio.exportSettings();
        await navigator.clipboard.writeText(rawJson);
        showToast(
          locale === 'en' ? 'Settings exported' : 'Экспорт выполнен',
          locale === 'en' ? 'JSON configuration copied to clipboard.' : 'Конфигурация скопирована в буфер обмена.'
        );
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleImportSettings = async () => {
    const raw = prompt(locale === 'en' ? 'Paste settings JSON:' : 'Вставьте JSON настроек:');
    if (!raw) return;
    try {
      if (window.subtitleStudio?.importSettings) {
        const res = await window.subtitleStudio.importSettings(raw);
        await refreshSettings();
        showToast(
          locale === 'en' ? 'Settings imported' : 'Настройки импортированы',
          res.ignoredFields.length > 0
            ? `${locale === 'en' ? 'Preserved extensions:' : 'Сохранены расширения:'} ${res.ignoredFields.join(', ')}`
            : (locale === 'en' ? 'Preferences updated.' : 'Параметры успешно обновлены.')
        );
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleTestProxy = async () => {
    if (!proxyUrl || !proxyUrl.trim()) {
      showToast(t('common.warning'), 'ip:port:user:pass', true);
      return;
    }
    setTestingProxy(true);
    setProxyTestResult(null);
    try {
      if (window.subtitleStudio?.testProxy) {
        const res = await window.subtitleStudio.testProxy(proxyUrl);
        setProxyTestResult(res);
        if (res.ok) {
          showToast(t('common.success'), `IP: ${res.ip || 'OK'} (${res.latencyMs || 0} ms)`);
        } else {
          showToast(t('common.error'), res.error || 'Proxy error', true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        const msg = (err as Error).message;
        setProxyTestResult({ ok: false, error: msg });
        showToast(t('common.error'), msg, true);
      }
    } finally {
      setTestingProxy(false);
    }
  };

  const handleAcquireCookies = async () => {
    setAcquiringCookies(true);
    setCookieAcquireResult(null);
    showToast(
      locale === 'en' ? 'Browser launch' : 'Запуск браузера',
      locale === 'en' ? 'Opening browser for Google / YouTube authorization...' : 'Открывается окно для авторизации в Google / YouTube...'
    );
    try {
      if (window.subtitleStudio?.acquireYouTubeCookies) {
        const res = await window.subtitleStudio.acquireYouTubeCookies();
        await refreshCookieStatus();
        if (res.success && res.cookieFile) {
          setCookiesFile(res.cookieFile);
          await save({ network: { cookieFile: res.cookieFile } });
          setCookieAcquireResult({
            success: true,
            message: `${res.cookieFile} (${res.count || 'OK'})`,
          });
          showToast(t('footer.cookiesReadyBadge'), `${res.count || 0} cookies`);
        } else {
          setCookieAcquireResult({
            success: false,
            message: res.error || (locale === 'en' ? 'Authorization cancelled.' : 'Авторизация была отменена или прервана.'),
          });
          showToast(t('common.warning'), res.error || 'Cookies not captured', true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        const msg = (err as Error).message;
        setCookieAcquireResult({ success: false, message: msg });
        showToast(t('common.error'), msg, true);
      }
    } finally {
      setAcquiringCookies(false);
    }
  };

  return (
    <section className={`screen ${isActive ? 'active' : ''}`} data-screen-panel="settings" aria-labelledby="settings-title">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('settings.eyebrow')}</p>
          <h1 id="settings-title">{t('settings.title')}</h1>
          <p>{t('settings.subtitle')}</p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="secondary-button" type="button" onClick={handleExportSettings}>
            {t('settings.exportSettings')}
          </button>
          <button className="secondary-button" type="button" onClick={handleImportSettings}>
            {t('settings.importSettings')}
          </button>
        </div>
      </div>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label={t('settings.title')}>
          <button
            className={activeTab === 'general' ? 'selected' : ''}
            type="button"
            onClick={() => setActiveTab('general')}
          >
            {t('settings.tabGeneral')}
          </button>
          <button
            className={activeTab === 'cookies' ? 'selected' : ''}
            type="button"
            onClick={() => setActiveTab('cookies')}
          >
            {t('settings.tabCookies')}
          </button>
          <button
            className={activeTab === 'performance' ? 'selected' : ''}
            type="button"
            onClick={() => setActiveTab('performance')}
          >
            {t('settings.tabPerformance')}
          </button>
        </nav>

        <div className="settings-content">
          {activeTab === 'general' && (
            <>
              <section className="settings-section">
                <div className="settings-section-title">
                  <h2>{t('settings.generalHeading')}</h2>
                  <p>{t('settings.generalSub')}</p>
                </div>
                <div className="settings-row">
                  <div>
                    <label>{t('settings.outputDirectory')}</label>
                    <p style={{ fontFamily: 'var(--font-mono)' }}>{outputDir}</p>
                  </div>
                  <button className="secondary-button" type="button" onClick={handleSelectFolder}>
                    {t('settings.change')}
                  </button>
                </div>
                <div className="settings-row">
                  <div>
                    <label>{t('settings.uiLanguage')}</label>
                    <p>Русский / English</p>
                  </div>
                  <button
                    className="select-button"
                    type="button"
                    onClick={() => setLocale(locale === 'ru' ? 'en' : 'ru')}
                  >
                    {locale === 'ru' ? 'Русский' : 'English'} <span>⌄</span>
                  </button>
                </div>
                <div className="settings-row">
                  <div>
                    <label>{t('settings.themeLabel')}</label>
                    <p>{t('settings.themeDesc')}</p>
                  </div>
                  <div className="segmented compact">
                    <button
                      className={theme === 'light' ? 'selected' : ''}
                      type="button"
                      onClick={() => {
                        if (theme !== 'light') toggleTheme();
                        save({ general: { theme: 'light' } });
                      }}
                    >
                      {t('settings.lightTheme')}
                    </button>
                    <button
                      className={theme === 'dark' ? 'selected' : ''}
                      type="button"
                      onClick={() => {
                        if (theme !== 'dark') toggleTheme();
                        save({ general: { theme: 'dark' } });
                      }}
                    >
                      {t('settings.darkTheme')}
                    </button>
                  </div>
                </div>
                {window.subtitleStudio?.createDesktopShortcut && (
                  <div className="settings-row">
                    <div>
                      <label>{t('settings.desktopShortcutLabel')}</label>
                      <p>{t('settings.desktopShortcutDesc')}</p>
                    </div>
                    <button
                      className="secondary-button"
                      id="createShortcutBtn"
                      type="button"
                      onClick={() => createDesktopShortcut()}
                    >
                      🖥 {t('settings.createShortcutBtn')}
                    </button>
                  </div>
                )}
                <div className="settings-row">
                  <div>
                    <label>{t('settings.reopenWelcomeLabel')}</label>
                    <p>{t('settings.reopenWelcomeDesc')}</p>
                  </div>
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={() => setShowWelcome(true)}
                  >
                    {t('settings.reopenWelcomeBtn')}
                  </button>
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-section-title">
                  <h2>{t('settings.completionSection')}</h2>
                </div>
                <div className="toggle-row">
                  <div>
                    <label>{t('settings.autoRevealFolder')}</label>
                    <p>{t('settings.autoRevealDesc')}</p>
                  </div>
                  <button
                    className={`switch ${openFolder ? 'on' : ''}`}
                    type="button"
                    role="switch"
                    aria-checked={openFolder}
                    aria-label={t('settings.autoRevealFolder')}
                    onClick={() => {
                      const next = !openFolder;
                      setOpenFolder(next);
                      save({ general: { autoRevealInFolder: next } });
                    }}
                  >
                    <span />
                  </button>
                </div>
                <div className="toggle-row">
                  <div>
                    <label>{t('settings.notifications')}</label>
                    <p>{t('settings.notificationsDesc')}</p>
                  </div>
                  <button
                    className={`switch ${notifications ? 'on' : ''}`}
                    type="button"
                    role="switch"
                    aria-checked={notifications}
                    aria-label={t('settings.notifications')}
                    onClick={() => {
                      const next = !notifications;
                      setNotifications(next);
                      save({ general: { notifications: next } });
                    }}
                  >
                    <span />
                  </button>
                </div>
              </section>

              <section className="settings-section">
                <div className="settings-section-title">
                  <h2>{t('settings.playlistSyncSection')}</h2>
                </div>
                <div className="settings-row">
                  <div>
                    <label>{t('settings.playlistSyncModeLabel')}</label>
                    <p>{t('settings.playlistSyncModeDesc')}</p>
                  </div>
                  <div className="segmented compact">
                    <button
                      className={playlistSyncMode === 'manual' ? 'selected' : ''}
                      type="button"
                      onClick={() => {
                        setPlaylistSyncMode('manual');
                        save({ engine: { playlistSyncMode: 'manual' } });
                      }}
                    >
                      {t('settings.playlistSyncManual')}
                    </button>
                    <button
                      className={playlistSyncMode === 'auto' ? 'selected' : ''}
                      type="button"
                      onClick={() => {
                        setPlaylistSyncMode('auto');
                        save({ engine: { playlistSyncMode: 'auto' } });
                      }}
                    >
                      {t('settings.playlistSyncAuto')}
                    </button>
                  </div>
                </div>
                {playlistSyncMode === 'auto' && (
                  <>
                    <div className="toggle-row">
                      <div>
                        <label>{t('settings.playlistSyncOnStartupLabel')}</label>
                        <p>{t('settings.playlistSyncOnStartupDesc')}</p>
                      </div>
                      <button
                        className={`switch ${playlistSyncOnStartup ? 'on' : ''}`}
                        type="button"
                        role="switch"
                        aria-checked={playlistSyncOnStartup}
                        aria-label={t('settings.playlistSyncOnStartupLabel')}
                        onClick={() => {
                          const next = !playlistSyncOnStartup;
                          setPlaylistSyncOnStartup(next);
                          save({ engine: { playlistSyncOnStartup: next } });
                        }}
                      >
                        <span />
                      </button>
                    </div>
                    <div className="settings-row">
                      <div>
                        <label>{t('settings.playlistSyncIntervalLabel')}</label>
                        <p>{t('settings.playlistSyncIntervalDesc')}</p>
                      </div>
                      <div className="segmented compact">
                        {[1, 3, 6, 12, 24].map((hrs) => (
                          <button
                            key={hrs}
                            className={playlistSyncIntervalHours === hrs ? 'selected' : ''}
                            type="button"
                            onClick={() => {
                              setPlaylistSyncIntervalHours(hrs);
                              save({ engine: { playlistSyncIntervalHours: hrs } });
                            }}
                          >
                            {hrs} {t('settings.hoursSuffix')}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}
              </section>
            </>
          )}

          {activeTab === 'cookies' && (
            <section className="settings-section">
              <div className="settings-section-title">
                <h2>{t('settings.cookiesSectionTitle')}</h2>
                <p>{t('settings.cookiesSectionDesc')}</p>
              </div>

              <div
                style={{
                  padding: '16px 20px',
                  background: 'var(--surface-2)',
                  borderRadius: 12,
                  border: '1px solid var(--line)',
                  marginBottom: 20,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                  <div style={{ flex: '1 1 280px' }}>
                    <h3 style={{ margin: 0, fontSize: 15, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span>🔑</span> {t('settings.autoCookiesTitle')}
                    </h3>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--muted)', lineHeight: 1.4 }}>
                      {t('settings.autoCookiesDesc')}
                    </p>
                  </div>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={acquiringCookies}
                    onClick={handleAcquireCookies}
                    style={{ whiteSpace: 'nowrap', padding: '10px 18px', flexShrink: 0 }}
                  >
                    {acquiringCookies ? t('footer.connectingCookiesBtn') : t('settings.autoCookiesBtn')}
                  </button>
                </div>

                {acquiringCookies && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 8,
                      background: 'var(--cobalt-soft)',
                      color: 'var(--cobalt)',
                      fontSize: 12,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                    }}
                  >
                    <span className="pulse-dot" />
                    <span>{t('footer.connectingCookiesBtn')}</span>
                  </div>
                )}

                {cookieAcquireResult && (
                  <div
                    style={{
                      padding: '10px 14px',
                      borderRadius: 8,
                      fontSize: 12,
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      background: cookieAcquireResult.success ? 'var(--success-soft)' : 'var(--danger-soft)',
                      color: cookieAcquireResult.success ? 'var(--success)' : 'var(--danger)',
                      border: `1px solid ${
                        cookieAcquireResult.success
                          ? 'color-mix(in srgb, var(--success) 30%, transparent)'
                          : 'color-mix(in srgb, var(--danger) 30%, transparent)'
                      }`,
                    }}
                  >
                    <span>{cookieAcquireResult.success ? '✓' : '✕'}</span>
                    <strong>{cookieAcquireResult.message}</strong>
                  </div>
                )}

                {cookiesFile && (
                  <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ color: 'var(--success)', fontSize: 14 }}>●</span>
                    <span><code style={{ color: 'var(--text)' }}>{cookiesFile}</code></span>
                  </div>
                )}
              </div>

              <div className="settings-row">
                <div style={{ width: '70%' }}>
                  <label>{t('settings.manualCookiesFile')}</label>
                  <p>{t('settings.manualCookiesDesc')}</p>
                  <input
                    type="text"
                    value={cookiesFile}
                    onChange={(e) => setCookiesFile(e.target.value)}
                    onBlur={() => save({ network: { cookieFile: cookiesFile || null } })}
                    placeholder="C:\path\to\cookies.txt"
                    style={{ width: '100%', padding: '6px 10px', marginTop: 6, border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface-2)' }}
                  />
                </div>
              </div>
              <div className="settings-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ width: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                    <div>
                      <label>{t('settings.proxyServer')}</label>
                      <p>{t('settings.proxyDesc')}</p>
                    </div>
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={testingProxy || !proxyUrl}
                      onClick={handleTestProxy}
                    >
                      {testingProxy ? t('common.loading') : t('settings.testProxyBtn')}
                    </button>
                  </div>

                  <input
                    type="text"
                    value={proxyUrl}
                    onChange={(e) => {
                      setProxyUrl(e.target.value);
                      setProxyTestResult(null);
                    }}
                    onBlur={() => save({ network: { proxyUrl: proxyUrl || null } })}
                    placeholder="ip:port:user:pass | http://user:pass@ip:port"
                    style={{
                      width: '100%',
                      padding: '8px 12px',
                      marginTop: 8,
                      border: '1px solid var(--line)',
                      borderRadius: 8,
                      background: 'var(--surface-2)',
                      fontFamily: 'var(--font-mono)',
                      fontSize: 12,
                    }}
                  />

                  {proxyTestResult && (
                    <div
                      style={{
                        marginTop: 8,
                        padding: '8px 12px',
                        borderRadius: 8,
                        fontSize: 12,
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        background: proxyTestResult.ok ? 'var(--success-soft)' : 'var(--danger-soft)',
                        color: proxyTestResult.ok ? 'var(--success)' : 'var(--danger)',
                        border: `1px solid ${
                          proxyTestResult.ok
                            ? 'color-mix(in srgb, var(--success) 30%, transparent)'
                            : 'color-mix(in srgb, var(--danger) 30%, transparent)'
                        }`,
                      }}
                    >
                      <span>{proxyTestResult.ok ? '✓' : '✕'}</span>
                      <strong>
                        {proxyTestResult.ok
                          ? `OK: ${proxyTestResult.ip || 'Connected'} (${proxyTestResult.latencyMs} ms)`
                          : `Error: ${proxyTestResult.error || 'Connection failed'}`}
                      </strong>
                    </div>
                  )}
                </div>
              </div>
            </section>
          )}

          {activeTab === 'performance' && (
            <section className="settings-section">
              <div className="settings-section-title">
                <h2>{t('settings.perfTitle')}</h2>
                <p>{t('settings.perfSub')}</p>
              </div>
              <div className="settings-row">
                <div>
                  <label>{t('settings.concurrencyWorkers')}</label>
                  <p>{t('settings.concurrencyDesc')}</p>
                </div>
                  <div className="segmented compact">
                    {[1, 2, 3, 4].map((n) => (
                      <button
                        key={n}
                        className={concurrency === n ? 'selected' : ''}
                        type="button"
                        onClick={() => {
                          const count = n as 1 | 2 | 3 | 4;
                          setConcurrency(count);
                          save({ engine: { concurrency: count } });
                        }}
                      >
                        {n}
                      </button>
                    ))}
                  </div>
                </div>
              <div className="settings-row">
                <div>
                  <label>{t('settings.idleShutdownLabel')}</label>
                  <p>
                    {t('settings.idleShutdownDesc')}
                    {playlistSyncMode === 'auto' ? ` ${t('settings.idleAutoSyncNote')}` : ''}
                  </p>
                </div>
                <div className="segmented compact">
                  {[0, 15, 30, 60].map((mins) => (
                    <button
                      key={mins}
                      className={idleShutdownMinutes === mins ? 'selected' : ''}
                      type="button"
                      onClick={() => {
                        setIdleShutdownMinutes(mins);
                        save({ engine: { idleShutdownMinutes: mins } });
                      }}
                    >
                      {mins === 0 ? t('settings.idleOff') : `${mins} ${t('settings.minutesSuffix')}`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-section-title" style={{ marginTop: 24 }}>
                <h2>{t('settings.engineSectionTitle')}</h2>
                <p>
                  <code>{engineInfo.ytDlpVersion || '—'}</code> ({engineInfo.ytDlpSource})
                </p>
              </div>
              <div className="toggle-row">
                <div>
                  <label>{t('settings.autoUpdateCheckLabel')}</label>
                  <p>{t('settings.autoUpdateCheckDesc')}</p>
                </div>
                <button
                  className={`switch ${autoCheckUpdates ? 'on' : ''}`}
                  type="button"
                  role="switch"
                  aria-checked={autoCheckUpdates}
                  aria-label={t('settings.autoUpdateCheckLabel')}
                  onClick={() => {
                    const next = !autoCheckUpdates;
                    setAutoCheckUpdates(next);
                    save({ engine: { autoCheckUpdates: next } });
                  }}
                >
                  <span />
                </button>
              </div>
              <div className="settings-row">
                <div>
                  <label>{t('settings.updateChannel')}</label>
                  <p>{t('settings.updateChannelDesc')}</p>
                </div>
                <div className="segmented compact">
                  {(['stable', 'nightly'] as const).map((ch) => (
                    <button
                      key={ch}
                      className={engineChannel === ch ? 'selected' : ''}
                      type="button"
                      onClick={() => {
                        setEngineChannel(ch);
                        setEngineUpdate(null);
                        save({ engine: { channel: ch } });
                      }}
                    >
                      {ch === 'stable' ? 'Stable' : 'Nightly'}
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-row" style={{ flexWrap: 'wrap', gap: 10 }}>
                <div>
                  <label>{t('settings.githubReleasesUpdate')}</label>
                  <p>
                    {engineUpdate
                      ? engineUpdate.updateAvailable
                        ? `${engineUpdate.currentVersion || '—'} → ${engineUpdate.latestVersion}`
                        : `OK (${engineUpdate.latestVersion})`
                      : 'SHA2-256SUMS verified'}
                  </p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    className="secondary-button"
                    type="button"
                    disabled={checkingEngine || upgradingEngine}
                    onClick={handleCheckEngineUpdate}
                  >
                    {checkingEngine ? t('common.loading') : t('settings.checkUpdateBtn')}
                  </button>
                  <button
                    className="primary-button"
                    type="button"
                    disabled={upgradingEngine || checkingEngine}
                    onClick={handleUpgradeEngine}
                  >
                    {upgradingEngine ? t('common.loading') : t('settings.upgradeEngineBtn')}
                  </button>
                  {engineInfo.ytDlpSource === 'override' && (
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={upgradingEngine || checkingEngine}
                      onClick={handleRollbackEngine}
                    >
                      {t('settings.rollbackEngineBtn')}
                    </button>
                  )}
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </section>
  );
};
