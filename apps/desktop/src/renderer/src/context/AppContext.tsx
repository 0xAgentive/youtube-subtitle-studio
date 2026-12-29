import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import type {
  SettingsV1,
  CookieStatusResponse,
  CheckEngineUpdateResponse,
} from '@subtitle-studio/contracts';
import { translate, type Locale } from '../i18n/translations.ts';

export type ScreenName = 'new' | 'queue' | 'library' | 'settings' | 'diagnostics';

export interface ToastMessage {
  id: string;
  title: string;
  text: string;
  isError?: boolean;
}

export interface EngineInfo {
  ytDlpVersion: string | null;
  ytDlpSource: 'bundled' | 'override';
  ytDlpChannel: 'stable' | 'nightly';
}

interface AppContextValue {
  screen: ScreenName;
  setScreen: (screen: ScreenName) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  locale: Locale;
  setLocale: (next: Locale) => Promise<void>;
  t: (path: string, vars?: Record<string, string | number>) => string;
  toast: ToastMessage | null;
  showToast: (title: string, text: string, isError?: boolean) => void;
  closeToast: () => void;
  settings: SettingsV1 | null;
  settingsError: string | null;
  refreshSettings: () => Promise<void>;
  updateSettings: (newSettings: SettingsV1) => Promise<void>;
  engineInfo: EngineInfo;
  refreshEngineInfo: () => Promise<void>;
  engineUpdate: CheckEngineUpdateResponse | null;
  setEngineUpdate: (info: CheckEngineUpdateResponse | null) => void;
  cookieStatus: CookieStatusResponse | null;
  refreshCookieStatus: () => Promise<void>;
  acquiringCookiesGlobal: boolean;
  acquireCookiesOneClick: () => Promise<boolean>;
  serverOffline: boolean;
  appStopped: boolean;
  shuttingDown: boolean;
  confirmShutdown: () => Promise<void>;
  checkReconnectAfterStop: () => Promise<boolean>;
  reportRpcError: (err: unknown) => boolean;
  checkServerHealth: () => Promise<boolean>;
  showWelcome: boolean;
  setShowWelcome: (v: boolean) => void;
  completeWelcome: () => Promise<void>;
  openExternalUrl: (url: string) => Promise<void>;
  createDesktopShortcut: () => Promise<void>;
  logsDir: string | null;
}

const AppContext = createContext<AppContextValue | null>(null);

export function isNetworkFetchError(err: unknown): boolean {
  const msg = String((err as Error)?.message || err || '').toLowerCase();
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('err_connection_refused')
  );
}

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [screen, setScreenState] = useState<ScreenName>(() => {
    const hash = window.location.hash.replace('#', '') as ScreenName;
    return ['new', 'queue', 'library', 'settings', 'diagnostics'].includes(hash) ? hash : 'new';
  });
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = localStorage.getItem('subtitle_studio_theme');
    return (saved === 'light' || saved === 'dark') ? saved : 'dark';
  });
  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = localStorage.getItem('subtitle_studio_locale');
    return saved === 'en' || saved === 'ru' ? saved : 'ru';
  });
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [settings, setSettings] = useState<SettingsV1 | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [engineInfo, setEngineInfo] = useState<EngineInfo>({
    ytDlpVersion: null,
    ytDlpSource: 'bundled',
    ytDlpChannel: 'stable',
  });
  const [engineUpdate, setEngineUpdate] = useState<CheckEngineUpdateResponse | null>(null);
  const [cookieStatus, setCookieStatus] = useState<CookieStatusResponse | null>(null);
  const [acquiringCookiesGlobal, setAcquiringCookiesGlobal] = useState(false);
  const [serverOffline, setServerOffline] = useState(false);
  const [appStopped, setAppStopped] = useState(false);
  const [shuttingDown, setShuttingDown] = useState(false);
  const [logsDir, setLogsDir] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState<boolean>(false);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoCheckedRef = useRef(false);
  const clientIdRef = useRef<string>('');

  const t = useCallback(
    (path: string, vars?: Record<string, string | number>) => translate(locale, path, vars),
    [locale]
  );

  const setScreen = useCallback((newScreen: ScreenName) => {
    setScreenState(newScreen);
    window.location.hash = `#${newScreen}`;
    const mainEl = document.getElementById('main');
    if (mainEl) mainEl.scrollTop = 0;
  }, []);

  useEffect(() => {
    const handleHash = () => {
      const hash = window.location.hash.replace('#', '') as ScreenName;
      if (['new', 'queue', 'library', 'settings', 'diagnostics'].includes(hash)) {
        setScreenState(hash);
      }
    };
    window.addEventListener('hashchange', handleHash);
    return () => window.removeEventListener('hashchange', handleHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem('subtitle_studio_theme', theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = locale;
    localStorage.setItem('subtitle_studio_locale', locale);
  }, [locale]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const showToast = useCallback((title: string, text: string, isError = false) => {
    const id = String(Date.now());
    setToast({ id, title, text, isError });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => {
      setToast(null);
    }, 4500);
  }, []);

  const closeToast = useCallback(() => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast(null);
  }, []);

  const reportRpcError = useCallback((err: unknown): boolean => {
    if (appStopped) return true;
    if (isNetworkFetchError(err)) {
      setServerOffline(true);
      return true;
    }
    return false;
  }, [appStopped]);

  const checkServerHealth = useCallback(async (): Promise<boolean> => {
    try {
      const res = await fetch('/api/health');
      if (res.ok) {
        setServerOffline(false);
        return true;
      }
    } catch {
      // still offline
    }
    return false;
  }, []);

  const confirmShutdown = useCallback(async (): Promise<void> => {
    setShuttingDown(true);
    try {
      if (window.subtitleStudio?.shutdownApp) {
        await window.subtitleStudio.shutdownApp();
      }
      setAppStopped(true);
      setServerOffline(false);
      try {
        window.close();
      } catch (err) {
        void err;
      }
    } catch (err) {
      if (isNetworkFetchError(err)) {
        setAppStopped(true);
        setServerOffline(false);
      } else {
        showToast(t('common.error'), (err as Error).message, true);
      }
    } finally {
      setShuttingDown(false);
    }
  }, [showToast, t]);

  const checkReconnectAfterStop = useCallback(async (): Promise<boolean> => {
    const ok = await checkServerHealth();
    if (ok) {
      setAppStopped(false);
      window.location.reload();
    }
    return ok;
  }, [checkServerHealth]);

  useEffect(() => {
    if (!serverOffline || appStopped) return;
    const timer = setInterval(async () => {
      const ok = await checkServerHealth();
      if (ok) {
        showToast(
          locale === 'en' ? 'Connection restored' : 'Связь восстановлена',
          locale === 'en' ? 'Local server is back online.' : 'Локальный сервер снова на связи.'
        );
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [serverOffline, appStopped, checkServerHealth, showToast, locale]);

  // Web Mode heartbeat so idle auto-shutdown only fires when all tabs are closed
  useEffect(() => {
    if (appStopped) return;
    const isWebMode = Boolean((window as unknown as { __subtitleStudioWebMode?: boolean }).__subtitleStudioWebMode);
    if (!isWebMode) return;
    if (!clientIdRef.current) {
      clientIdRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `tab_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    const clientId = clientIdRef.current;

    const sendBeat = () => {
      fetch('/api/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId }),
      }).catch((err) => {
        void err;
      });
    };

    const sendLeaving = () => {
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          navigator.sendBeacon('/api/heartbeat', JSON.stringify({ clientId, leaving: true }));
        }
      } catch (err) {
        void err;
      }
    };

    sendBeat();
    const timer = setInterval(sendBeat, 30_000);
    window.addEventListener('pagehide', sendLeaving);
    return () => {
      clearInterval(timer);
      window.removeEventListener('pagehide', sendLeaving);
      sendLeaving();
    };
  }, [appStopped]);

  const refreshCookieStatus = useCallback(async () => {
    try {
      if (window.subtitleStudio?.getCookieStatus) {
        const status = await window.subtitleStudio.getCookieStatus();
        setCookieStatus(status);
        setServerOffline(false);
      }
    } catch (err) {
      reportRpcError(err);
    }
  }, [reportRpcError]);

  const refreshSettings = useCallback(async () => {
    try {
      if (window.subtitleStudio?.getSettings) {
        const s = await window.subtitleStudio.getSettings();
        setSettings(s);
        setSettingsError(null);
        setServerOffline(false);
        if (s?.general?.locale === 'en' || s?.general?.locale === 'ru') {
          setLocaleState(s.general.locale);
        }
        if (s?.general?.welcomeCompleted === true) {
          localStorage.setItem('subtitle_studio_welcome_done', '1');
          setShowWelcome(false);
        } else if (s?.general?.welcomeCompleted === false && localStorage.getItem('subtitle_studio_welcome_done') !== '1') {
          setShowWelcome(true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        setSettingsError((err as Error).message || 'Failed to load settings');
      }
    }
  }, [reportRpcError]);

  const updateSettings = useCallback(
    async (newSettings: SettingsV1) => {
      try {
        if (window.subtitleStudio?.updateSettings) {
          const updated = await window.subtitleStudio.updateSettings(newSettings);
          setSettings(updated);
          if (updated?.general?.locale === 'en' || updated?.general?.locale === 'ru') {
            setLocaleState(updated.general.locale);
          }
          showToast(
            locale === 'en' ? 'Settings saved' : 'Настройки сохранены',
            locale === 'en' ? 'Preferences updated successfully.' : 'Параметры успешно обновлены.'
          );
        }
      } catch (err) {
        if (!reportRpcError(err)) {
          showToast(t('common.error'), (err as Error).message, true);
        }
      }
    },
    [locale, reportRpcError, showToast, t]
  );

  const setLocale = useCallback(
    async (next: Locale) => {
      setLocaleState(next);
      localStorage.setItem('subtitle_studio_locale', next);
      if (settings && window.subtitleStudio?.updateSettings) {
        try {
          const updated = await window.subtitleStudio.updateSettings({
            ...settings,
            general: { ...settings.general, locale: next },
          });
          setSettings(updated);
        } catch (err) {
          reportRpcError(err);
        }
      }
    },
    [settings, reportRpcError]
  );

  const refreshEngineInfo = useCallback(async () => {
    try {
      if (window.subtitleStudio?.getDiagnostics) {
        const diag = await window.subtitleStudio.getDiagnostics();
        setEngineInfo({
          ytDlpVersion: diag?.versions?.ytDlpVersion || null,
          ytDlpSource: diag?.versions?.ytDlpSource || 'bundled',
          ytDlpChannel: diag?.versions?.ytDlpChannel || 'stable',
        });
        if (diag?.logsDir) setLogsDir(diag.logsDir);
      }
    } catch {
      // Non-fatal
    }
  }, []);

  const acquireCookiesOneClick = useCallback(async (): Promise<boolean> => {
    if (!window.subtitleStudio?.acquireYouTubeCookies) return false;
    setAcquiringCookiesGlobal(true);
    showToast(
      locale === 'en' ? 'Browser authorization' : 'Запуск браузера',
      locale === 'en' ? 'Acquiring Google / YouTube cookies...' : 'Получение cookies из Google / YouTube...'
    );
    try {
      const res = await window.subtitleStudio.acquireYouTubeCookies();
      await refreshCookieStatus();
      if (res.success && res.cookieFile) {
        showToast(
          locale === 'en' ? 'Cookies connected!' : 'Cookies подключены!',
          locale === 'en'
            ? `Authorization active (${res.count || 0} cookies).`
            : `Авторизация активна (${res.count || 0} cookies).`
        );
        return true;
      }
      showToast(t('common.warning'), res.error || (locale === 'en' ? 'No cookies captured' : 'Cookies не были получены'), true);
      return false;
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
      return false;
    } finally {
      setAcquiringCookiesGlobal(false);
    }
  }, [locale, refreshCookieStatus, reportRpcError, showToast, t]);

  const completeWelcome = useCallback(async () => {
    localStorage.setItem('subtitle_studio_welcome_done', '1');
    setShowWelcome(false);
    if (settings && window.subtitleStudio?.updateSettings && !settings.general?.welcomeCompleted) {
      try {
        const updated = await window.subtitleStudio.updateSettings({
          ...settings,
          general: { ...settings.general, welcomeCompleted: true },
        });
        setSettings(updated);
      } catch {}
    }
  }, [settings]);

  const openExternalUrl = useCallback(
    async (url: string) => {
      if (!url) return;
      const isElectron = typeof navigator !== 'undefined' && navigator.userAgent.includes('Electron');
      if (!isElectron) {
        const win = window.open(url, '_blank', 'noopener,noreferrer');
        if (win) return;
      }
      if (window.subtitleStudio?.openExternalYouTube) {
        try {
          const ok = await window.subtitleStudio.openExternalYouTube(url);
          if (ok) return;
        } catch (err) {
          if (reportRpcError(err)) return;
        }
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [reportRpcError]
  );

  const createDesktopShortcut = useCallback(async () => {
    if (!window.subtitleStudio?.createDesktopShortcut) return;
    try {
      const res = await window.subtitleStudio.createDesktopShortcut();
      if (res.success) {
        showToast(
          locale === 'en' ? 'Shortcut created' : 'Ярлык создан',
          res.shortcutPath || (locale === 'en' ? 'Desktop shortcut ready.' : 'Ярлык добавлен на рабочий стол.')
        );
      } else {
        showToast(t('common.error'), res.error || 'Shortcut failed', true);
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  }, [locale, reportRpcError, showToast, t]);

  useEffect(() => {
    refreshSettings();
    refreshEngineInfo();
    refreshCookieStatus();
  }, [refreshSettings, refreshEngineInfo, refreshCookieStatus]);

  // Automatic background stable update check (respects settings.engine.autoCheckUpdates, max once per 12h)
  useEffect(() => {
    if (!settings || autoCheckedRef.current) return;
    if (settings.engine?.autoCheckUpdates === false) return;
    if (!window.subtitleStudio?.checkEngineUpdate) return;
    autoCheckedRef.current = true;

    const lastCheckRaw = localStorage.getItem('subtitle_studio_last_update_check');
    const lastCheck = lastCheckRaw ? Number(lastCheckRaw) : 0;
    const twelveHoursMs = 12 * 60 * 60 * 1000;
    if (lastCheck && Date.now() - lastCheck < twelveHoursMs) {
      return;
    }

    (async () => {
      try {
        const res = await window.subtitleStudio.checkEngineUpdate();
        localStorage.setItem('subtitle_studio_last_update_check', String(Date.now()));
        if (res?.updateAvailable) {
          setEngineUpdate(res);
          showToast(
            locale === 'en' ? 'yt-dlp update available' : 'Доступно обновление yt-dlp',
            `${res.currentVersion || '—'} → ${res.latestVersion}`
          );
        }
      } catch {
        // Silent in background if offline
      }
    })();
  }, [settings, showToast, locale]);

  return (
    <AppContext.Provider
      value={{
        screen,
        setScreen,
        theme,
        toggleTheme,
        locale,
        setLocale,
        t,
        toast,
        showToast,
        closeToast,
        settings,
        settingsError,
        refreshSettings,
        updateSettings,
        engineInfo,
        refreshEngineInfo,
        engineUpdate,
        setEngineUpdate,
        cookieStatus,
        refreshCookieStatus,
        acquiringCookiesGlobal,
        acquireCookiesOneClick,
        serverOffline,
        appStopped,
        shuttingDown,
        confirmShutdown,
        checkReconnectAfterStop,
        reportRpcError,
        checkServerHealth,
        showWelcome,
        setShowWelcome,
        completeWelcome,
        openExternalUrl,
        createDesktopShortcut,
        logsDir,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used within AppProvider');
  return ctx;
}
