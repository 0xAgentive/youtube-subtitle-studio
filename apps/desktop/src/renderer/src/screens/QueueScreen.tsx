import React, { useState, useEffect, useCallback } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { JobSummary, JobDetail } from '@subtitle-studio/contracts';

function formatLanguagePriority(langs?: string[]): string {
  if (!langs || langs.length === 0) return 'RU';
  if (langs.length === 1) {
    if (langs[0] === 'all') return '🎯 Original';
    if (langs[0] === 'ru') return 'RU';
    if (langs[0] === 'en') return 'EN';
    return langs[0].toUpperCase();
  }
  if (langs[0] === 'ru' && langs[1] === 'en') return 'RU → EN';
  if (langs[0] === 'en' && langs[1] === 'ru') return 'EN → RU';
  return langs.map((l) => l.toUpperCase()).join(' + ');
}

function formatCompactDateTime(iso?: string | null): { date: string; time: string; full: string } {
  if (!iso) return { date: '—', time: '', full: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '', full: iso };
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return { date: `${dd}.${mm}`, time: `${hh}:${min}`, full: d.toLocaleString() };
}

function isCookieActionableError(
  errorCode?: string | null,
  errorMessage?: string | null,
  hasValidCookies = false,
  cookieRecoveryAttempts = 0
): boolean {
  if (cookieRecoveryAttempts >= 2) return false;
  const code = (errorCode || '').toUpperCase();
  if (code === 'INVALID_SOURCE' || code === 'VIDEO_UNAVAILABLE' || code === 'GEO_RESTRICTED' || code === 'PARSE_FAILED' || code === 'FILESYSTEM') {
    return false;
  }
  if (code === 'BOT_CHECK' || code === 'AUTH_REQUIRED') {
    return true;
  }
  const lower = `${errorCode || ''} ${errorMessage || ''}`.toLowerCase();
  if (lower.includes('not a bot') || lower.includes('sign in to confirm') || lower.includes('bot_check') || lower.includes('auth_required')) {
    return true;
  }
  if (code === 'NO_SUBTITLES' || lower.includes('no_subtitles')) {
    return !hasValidCookies;
  }
  return false;
}

export const QueueScreen: React.FC = () => {
  const { screen, setScreen, showToast, t, locale, reportRpcError, openExternalUrl, refreshCookieStatus, cookieStatus } = useApp();
  const isActive = screen === 'queue';
  const [jobs, setJobs] = useState<JobSummary[]>([]);
  const [activeJobDetails, setActiveJobDetails] = useState<Record<string, JobDetail>>({});
  const [activeMenuJobId, setActiveMenuJobId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | 'running' | 'failed' | 'completed'>('all');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [acquiringCookiesJobId, setAcquiringCookiesJobId] = useState<string | null>(null);
  const [syncingJobId, setSyncingJobId] = useState<string | null>(null);

  const formatErrorMessage = useCallback(
    (errorCode?: string | null, errorMessage?: string | null, recoveryAttempts = 0): string => {
      const code = (errorCode || '').toUpperCase();
      const rawFull = errorMessage || '';
      const rawMsg = rawFull.toLowerCase();
      const detailPart = rawFull.includes(' | ') ? rawFull.split(' | ').slice(1).join(' | ').trim() : '';

      if (code === 'INVALID_SOURCE' || rawMsg.includes('invalid_source') || rawMsg.includes('truncated')) {
        return t('errors.invalidSource');
      }
      if (code === 'NO_SUBTITLES' || rawMsg.includes('no_subtitles') || rawMsg.includes('no subtitles')) {
        return cookieStatus?.hasAuth ? t('errors.noSubtitlesNoCookie') : t('errors.noSubtitles');
      }
      if (code === 'BOT_CHECK' || rawMsg.includes('bot_check') || rawMsg.includes('not a bot') || rawMsg.includes('sign in to confirm')) {
        return recoveryAttempts >= 2 ? t('errors.cookiesExhausted') : t('errors.botCheck');
      }
      if (code === 'AUTH_REQUIRED' || rawMsg.includes('auth_required') || rawMsg.includes('login required')) {
        return recoveryAttempts >= 2 ? t('errors.cookiesExhausted') : t('errors.authRequired');
      }
      if (code === 'RATE_LIMITED' || rawMsg.includes('rate_limited') || rawMsg.includes('429')) {
        return t('errors.rateLimited');
      }
      if (code === 'GEO_RESTRICTED' || rawMsg.includes('geo_restricted') || rawMsg.includes('not available in your country')) {
        return t('errors.geoRestricted');
      }
      if (code === 'VIDEO_UNAVAILABLE' || rawMsg.includes('video_unavailable') || rawMsg.includes('has been removed')) {
        return t('errors.videoUnavailable');
      }
      if (code === 'NETWORK' || code === 'TIMEOUT' || rawMsg.includes('network') || rawMsg.includes('timed out')) {
        return t('errors.networkError');
      }
      if (code === 'PARSE_FAILED' || rawMsg.includes('parse_failed')) {
        return t('errors.parseFailed');
      }
      if (code === 'UNKNOWN' || rawMsg === 'error.unknown' || rawMsg.startsWith('error.unknown')) {
        return detailPart ? `${t('errors.defaultExtractionError')} (${detailPart})` : t('errors.defaultExtractionError');
      }

      return detailPart || errorMessage || errorCode || t('errors.defaultExtractionError');
    },
    [t, cookieStatus]
  );

  const localizeJobState = (state: string) => {
    switch (state) {
      case 'completed':
        return t('queue.stateCompleted');
      case 'running':
        return t('queue.stateRunning');
      case 'paused':
        return t('queue.statePaused');
      case 'partial':
        return t('queue.statePartial');
      case 'failed':
        return t('queue.stateFailed');
      case 'cancelled':
        return t('queue.stateCancelled');
      default:
        return t('queue.stateQueued');
    }
  };

  const fetchJobs = useCallback(
    async (silent = false) => {
      try {
        if (window.subtitleStudio?.listJobs) {
          if (!silent) setRefreshing(true);
          const res = await window.subtitleStudio.listJobs(1, 100);
          if (res && Array.isArray(res.jobs)) {
            setJobs(res.jobs);

            const activeJobs = res.jobs.filter(
              (j) => ['running', 'paused', 'queued', 'failed', 'partial'].includes(j.state) || j.failedItems > 0
            );
            if (activeJobs.length > 0) {
              const results = await Promise.allSettled(
                activeJobs.map((j) => window.subtitleStudio.getJob(j.id))
              );
              setActiveJobDetails((prev) => {
                const next = { ...prev };
                results.forEach((r, idx) => {
                  if (r.status === 'fulfilled' && r.value) {
                    next[activeJobs[idx].id] = r.value;
                  }
                });
                return next;
              });
            }
          }
        }
      } catch (err) {
        reportRpcError(err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [reportRpcError]
  );

  const hasActiveJobs = jobs.some((j) => j.state === 'running' || j.state === 'queued');

  useEffect(() => {
    fetchJobs();
  }, [fetchJobs]);

  useEffect(() => {
    if (!isActive && !hasActiveJobs) return;
    const interval = setInterval(() => {
      fetchJobs(true);
    }, 3000);
    return () => clearInterval(interval);
  }, [isActive, hasActiveJobs, fetchJobs]);

  useEffect(() => {
    if (isActive) {
      fetchJobs();
    }
  }, [isActive, fetchJobs]);

  const handlePause = async (jobId: string, taskRevision: number) => {
    try {
      if (window.subtitleStudio?.pauseJob) {
        await window.subtitleStudio.pauseJob({ jobId, taskRevision });
        showToast(t('queue.statePaused'), locale === 'en' ? 'Task paused.' : 'Задача приостановлена.');
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleResume = async (jobId: string, taskRevision: number) => {
    try {
      if (window.subtitleStudio?.resumeJob) {
        await window.subtitleStudio.resumeJob({ jobId, taskRevision });
        showToast(t('queue.stateRunning'), locale === 'en' ? 'Task resumed.' : 'Задача продолжена.');
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleCancel = async (jobId: string, taskRevision: number) => {
    try {
      if (window.subtitleStudio?.cancelJob) {
        await window.subtitleStudio.cancelJob({ jobId, taskRevision });
        showToast(t('queue.stateCancelled'), locale === 'en' ? 'Task cancelled.' : 'Задача отменена.');
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleOpenFolder = async (path: string) => {
    try {
      if (window.subtitleStudio?.revealPath) {
        const ok = await window.subtitleStudio.revealPath(path);
        if (ok) {
          showToast(
            locale === 'en' ? 'Folder opened' : 'Папка открыта',
            `${path}`
          );
        } else {
          showToast(t('common.warning'), `${locale === 'en' ? 'Failed to open folder:' : 'Не удалось открыть папку:'} ${path}`, true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleRetryFailed = async (jobId: string, itemIds: string[]) => {
    try {
      if (window.subtitleStudio?.retryItems) {
        const res = await window.subtitleStudio.retryItems({ jobId, itemIds });
        showToast(
          locale === 'en' ? 'Retry started' : 'Повтор запущен',
          locale === 'en' ? `Retrying ${res.retriedCount} item(s).` : `Перезапущено ${res.retriedCount} элементов.`
        );
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleAcquireCookiesAndRetry = async (jobId: string, itemIds: string[]) => {
    setAcquiringCookiesJobId(jobId);
    showToast(
      locale === 'en' ? 'Launching browser' : 'Запуск браузера',
      locale === 'en' ? 'Opening Google / YouTube authorization...' : 'Открывается окно для авторизации в Google / YouTube...'
    );
    try {
      if (window.subtitleStudio?.acquireYouTubeCookies) {
        const res = await window.subtitleStudio.acquireYouTubeCookies();
        await refreshCookieStatus();
        if (res.success && res.cookieFile) {
          showToast(
            locale === 'en' ? 'Cookies acquired!' : 'Cookies получены!',
            locale === 'en' ? 'Authorization complete. Retrying failed items...' : 'Авторизация завершена. Перезапускаем загрузку...'
          );
          await handleRetryFailed(jobId, itemIds);
        } else {
          showToast(t('common.warning'), res.error || (locale === 'en' ? 'Cookies not acquired' : 'Cookies не были получены'), true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    } finally {
      setAcquiringCookiesJobId(null);
    }
  };

  const handleDeleteJob = async (jobId: string, deleteFiles = false) => {
    const confirmMsg = deleteFiles
      ? (locale === 'en'
          ? 'Delete task and permanently remove all saved subtitle files from disk?'
          : 'Удалить задачу и безвозвратно стереть все сохраненные файлы субтитров с диска?')
      : (locale === 'en'
          ? 'Remove task from queue? Saved files on disk will be preserved.'
          : 'Удалить задачу из очереди? Файлы на диске останутся сохранены.');
    if (!window.confirm(confirmMsg)) return;

    try {
      if (window.subtitleStudio?.deleteJob) {
        await window.subtitleStudio.deleteJob(jobId, deleteFiles);
        showToast(
          t('common.delete'),
          deleteFiles
            ? (locale === 'en' ? 'Task and files deleted.' : 'Задача и файлы с диска удалены.')
            : (locale === 'en' ? 'Task removed from queue.' : 'Задача удалена из очереди.')
        );
        setActiveMenuJobId(null);
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleClearFinished = async () => {
    const finishableCount = jobs.filter((j) =>
      ['completed', 'failed', 'cancelled', 'partial'].includes(j.state)
    ).length;
    if (finishableCount === 0) return;

    if (!window.confirm(t('queue.clearFinishedConfirm', { count: finishableCount }))) {
      return;
    }

    try {
      if (window.subtitleStudio?.clearFinishedJobs) {
        const res = await window.subtitleStudio.clearFinishedJobs();
        showToast(
          t('queue.title'),
          locale === 'en'
            ? `Cleared ${res.deletedCount} finished task(s).`
            : `Удалено задач из истории очереди: ${res.deletedCount}.`
        );
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    }
  };

  const handleSyncJob = async (jobId: string) => {
    setSyncingJobId(jobId);
    showToast(t('common.sync'), locale === 'en' ? 'Scanning source for new videos...' : 'Проверка источника на наличие новых видео...');
    try {
      if (window.subtitleStudio?.syncJob) {
        const res = await window.subtitleStudio.syncJob(jobId);
        showToast(t('common.sync'), res.message);
        fetchJobs();
      }
    } catch (err) {
      if (!reportRpcError(err)) showToast(t('common.error'), (err as Error).message, true);
    } finally {
      setSyncingJobId(null);
    }
  };

  // Stats calculation
  const runningCount = jobs.filter((j) => j.state === 'running').length;
  const queuedCount = jobs.filter((j) => j.state === 'queued' || j.state === 'paused').length;
  const failedCount = jobs.filter((j) => j.state === 'failed' || j.failedItems > 0).length;
  const completedCount = jobs.filter((j) => j.state === 'completed').length;
  const finishableCount = jobs.filter((j) => ['completed', 'failed', 'cancelled', 'partial'].includes(j.state)).length;

  const filteredJobs = jobs.filter((j) => {
    if (filter === 'running') return j.state === 'running';
    if (filter === 'failed') return j.state === 'failed' || j.failedItems > 0;
    if (filter === 'completed') return j.state === 'completed';
    return true;
  });

  return (
    <section className={`screen ${isActive ? 'active' : ''}`} data-screen-panel="queue" aria-labelledby="queue-title">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('queue.eyebrow')}</p>
          <h1 id="queue-title">{t('queue.title')}</h1>
          <p>{t('queue.subtitle')}</p>
        </div>
        <button className="primary-button" type="button" onClick={() => setScreen('new')}>
          {t('queue.newExportBtn')}
        </button>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <span>{t('queue.statRunning')}</span>
          <strong>{runningCount}</strong>
          <small>{t('queue.videosInProgress', { count: jobs.reduce((sum, j) => sum + (j.state === 'running' ? j.totalItems : 0), 0) })}</small>
        </div>
        <div className="stat-card">
          <span>{t('queue.statQueued')}</span>
          <strong>{queuedCount}</strong>
          <small>{t('queue.videosInQueue', { count: jobs.reduce((sum, j) => sum + (j.state === 'queued' ? j.totalItems : 0), 0) })}</small>
        </div>
        <div className="stat-card">
          <span>{t('queue.statAttention')}</span>
          <strong className={failedCount > 0 ? 'danger-text' : ''}>{failedCount}</strong>
          <small>{failedCount > 0 ? t('queue.errorsPresent') : t('queue.allTasksOk')}</small>
        </div>
        <div className="stat-card">
          <span>{t('queue.statCompleted')}</span>
          <strong>{completedCount}</strong>
          <small>{t('queue.videosSaved', { count: jobs.reduce((sum, j) => sum + j.completedItems, 0) })}</small>
        </div>
      </div>

      <div className="queue-toolbar">
        <div className="segmented" role="tablist">
          <button
            className={filter === 'all' ? 'selected' : ''}
            type="button"
            onClick={() => setFilter('all')}
          >
            {t('queue.filterAll')} <span>{jobs.length}</span>
          </button>
          <button
            className={filter === 'running' ? 'selected' : ''}
            type="button"
            onClick={() => setFilter('running')}
          >
            {t('queue.filterRunning')} <span>{runningCount}</span>
          </button>
          <button
            className={filter === 'failed' ? 'selected' : ''}
            type="button"
            onClick={() => setFilter('failed')}
          >
            {t('queue.filterFailed')} <span>{failedCount}</span>
          </button>
          <button
            className={filter === 'completed' ? 'selected' : ''}
            type="button"
            onClick={() => setFilter('completed')}
          >
            {t('queue.filterCompleted')} <span>{completedCount}</span>
          </button>
        </div>
        <div className="toolbar-actions" style={{ display: 'flex', gap: 8 }}>
          {window.subtitleStudio?.clearFinishedJobs && (
            <button
              className="secondary-button"
              id="clearQueueButton"
              type="button"
              disabled={finishableCount === 0}
              onClick={handleClearFinished}
            >
              {t('queue.clearFinished')}
            </button>
          )}
          <button
            className="secondary-button"
            type="button"
            disabled={refreshing}
            onClick={() => {
              fetchJobs();
              showToast(t('common.update'), locale === 'en' ? 'Queue updated.' : 'Список задач обновлен.');
            }}
          >
            {refreshing ? t('common.loading') : t('queue.refresh')}
          </button>
        </div>
      </div>

      {loading && jobs.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--muted)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--radius)' }}>
          <p style={{ fontSize: 16, margin: '0 0 12px' }}>{t('queue.loadingQueue')}</p>
        </div>
      ) : filteredJobs.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--muted)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--radius)' }}>
          <p style={{ fontSize: 16, margin: '0 0 12px' }}>
            {filter !== 'all' ? t('queue.emptyCategory', { filter }) : t('queue.emptyQueue')}
          </p>
          {filter !== 'all' ? (
            <button className="secondary-button" type="button" onClick={() => setFilter('all')}>
              {t('queue.showAll', { count: jobs.length })}
            </button>
          ) : (
            <button className="primary-button" type="button" onClick={() => setScreen('new')}>
              {t('queue.createNewJob')}
            </button>
          )}
        </div>
      ) : (
        <div className="job-list">
          {filteredJobs.map((job, idx) => {
            const detail = activeJobDetails[job.id];
            const currentItem = detail?.items.find((i) => ['running', 'normalizing', 'exporting'].includes(i.status));
            const failedItems = detail?.items.filter((i) => i.status === 'failed') || [];
            const percent = job.totalItems > 0 ? Math.round((job.completedItems / job.totalItems) * 100) : 0;

            const folderPath = job.outputDirectory || detail?.spec.outputDirectory;
            const rawTitle = job.firstItemTitle || detail?.items?.[0]?.title;
            const validItemTitle = rawTitle && !rawTitle.startsWith('Video ') && !rawTitle.startsWith('http')
              ? rawTitle
              : null;

            const titleDisplay = job.playlistTitle
              ? `📁 ${job.playlistTitle}`
              : (validItemTitle || (job.totalItems > 1 ? `${job.totalItems}` : (job.sourceUrl || `${job.id}`)));

            const targetLink = job.sourceUrl || detail?.spec.sourceUrls[0];
            const firstFailed = failedItems[0];
            const recoveryAttempts = job.cookieRecoveryAttempts ?? detail?.cookieRecoveryAttempts ?? 0;
            const canAcquireCookiesForError = firstFailed
              ? isCookieActionableError(
                  firstFailed.errorCode,
                  firstFailed.errorMessage,
                  Boolean(cookieStatus?.hasAuth),
                  recoveryAttempts
                )
              : false;

            const lastRunIso = job.completedAt || job.startedAt || job.updatedAt || job.createdAt;
            const lastRun = formatCompactDateTime(lastRunIso);
            const lastSync = formatCompactDateTime(job.lastSyncedAt || detail?.lastSyncedAt);
            const isCollection = Boolean(
              job.isCollectionSource ||
              job.playlistTitle ||
              (targetLink && /playlist\?list=|\/@|\/channel\/|\/c\/|\/user\/|notion\.(site|so)/i.test(targetLink))
            );

            return (
              <article
                key={job.id}
                className={`job-card ${job.state === 'running' ? 'active-job' : failedItems.length > 0 ? 'attention' : ''}`}
              >
                <div className="job-top">
                  <div className="job-source">
                    <div
                      className={`source-thumb small date-thumb ${idx % 2 === 0 ? 'gradient-two' : 'gradient-four'}`}
                      title={`${t('queue.lastRunTooltip')}: ${lastRun.full}${job.lastSyncedAt ? ` • ${t('queue.lastSyncedLabel')}: ${lastSync.full}` : ''}`}
                    >
                      <span className="thumb-date">{lastRun.date}</span>
                      {lastRun.time && <span className="thumb-time">{lastRun.time}</span>}
                    </div>
                    <div>
                      <div className="job-title-line">
                        <h3>{titleDisplay}</h3>
                        <span className={`state-chip ${job.state === 'completed' ? 'success' : job.state === 'running' ? 'running' : job.state === 'failed' ? 'failed' : job.state === 'partial' ? 'warning' : 'queued'}`}>
                          {localizeJobState(job.state)}
                        </span>
                      </div>
                      {targetLink && (
                        <div style={{ margin: '3px 0' }}>
                          <a
                            href={targetLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{
                              fontSize: 12,
                              color: 'var(--primary)',
                              textDecoration: 'underline',
                              wordBreak: 'break-all',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: 4,
                              fontWeight: 500,
                            }}
                            onClick={(e) => {
                              e.preventDefault();
                              openExternalUrl(targetLink);
                            }}
                          >
                            <span>🔗</span> {targetLink} ↗
                          </a>
                        </div>
                      )}
                      <p style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                        <span>{t('queue.videoCount', { count: job.totalItems })}</span>
                        <span>•</span>
                        <span
                          style={{
                            padding: '2px 8px',
                            borderRadius: 6,
                            background: 'var(--surface-2)',
                            border: '1px solid var(--line)',
                            fontWeight: 600,
                            fontSize: 11,
                            color: 'var(--text)',
                          }}
                        >
                          🗣 {t('queue.langLabel')}: {formatLanguagePriority(job.languages || detail?.spec.languagePriority)}
                        </span>
                        <span>•</span>
                        <span>{detail?.spec.formats?.join(', ').toUpperCase() || job.formats?.join(', ').toUpperCase() || 'TXT'}</span>
                        <span>•</span>
                        <span>{t('queue.folderLabel')}: {folderPath || t('queue.localFallback')}</span>
                        {(job.lastSyncedAt || detail?.lastSyncedAt) && (
                          <>
                            <span>•</span>
                            <span title={lastSync.full}>{t('queue.lastSyncedLabel')}: {lastSync.date} {lastSync.time}</span>
                          </>
                        )}
                      </p>
                    </div>
                  </div>
                  <div style={{ position: 'relative' }}>
                    <button
                      className="more-button"
                      type="button"
                      onClick={() => setActiveMenuJobId(activeMenuJobId === job.id ? null : job.id)}
                      title={t('common.settings')}
                    >
                      •••
                    </button>
                    {activeMenuJobId === job.id && (
                      <div
                        className="dropdown-menu-popover"
                        style={{
                          position: 'absolute',
                          right: 0,
                          top: '100%',
                          marginTop: 6,
                          background: 'var(--surface)',
                          border: '1px solid var(--line)',
                          borderRadius: 12,
                          boxShadow: 'var(--shadow)',
                          padding: 6,
                          zIndex: 60,
                          minWidth: 230,
                        }}
                      >
                        {isCollection && (
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={syncingJobId === job.id || job.state === 'running'}
                      onClick={() => handleSyncJob(job.id)}
                    >
                      {syncingJobId === job.id ? t('queue.syncingNewVideos') : t('queue.syncNewVideos')}
                    </button>
                  )}
                  {folderPath && (
                          <button
                            type="button"
                            onClick={() => {
                              handleOpenFolder(folderPath);
                              setActiveMenuJobId(null);
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '8px 12px',
                              border: 0,
                              background: 'transparent',
                              cursor: 'pointer',
                              borderRadius: 8,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: 12,
                              color: 'var(--text)',
                            }}
                          >
                            {t('queue.openFolderMenu')}
                          </button>
                        )}
                        {job.state === 'paused' && job.lastErrorCode === 'RATE_LIMITED' && (
                  <div className="inline-alert">
                    <span className="alert-icon">⏳</span>
                    <div style={{ flex: 1 }}>
                      <strong>{t('queue.autoPausedRateLimitTitle')}</strong>
                      <p>{t('queue.autoPausedRateLimitDesc')}</p>
                    </div>
                  </div>
                )}

                {failedItems.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              handleRetryFailed(job.id, failedItems.map((i) => i.id));
                              setActiveMenuJobId(null);
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '8px 12px',
                              border: 0,
                              background: 'transparent',
                              cursor: 'pointer',
                              borderRadius: 8,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: 12,
                              color: 'var(--text)',
                            }}
                          >
                            {t('queue.retryErrors', { count: failedItems.length })}
                          </button>
                        )}
                        {(job.sourceUrl || detail?.spec.sourceUrls?.length) && (
                          <button
                            type="button"
                            onClick={() => {
                              handleSyncJob(job.id);
                              setActiveMenuJobId(null);
                            }}
                            style={{
                              width: '100%',
                              textAlign: 'left',
                              padding: '8px 12px',
                              border: 0,
                              background: 'transparent',
                              cursor: 'pointer',
                              borderRadius: 8,
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: 12,
                              color: 'var(--text)',
                            }}
                          >
                            {t('queue.syncNewVideos')}
                          </button>
                        )}
                        <div style={{ height: 1, background: 'var(--line)', margin: '4px 0' }} />
                        <button
                          type="button"
                          onClick={() => handleDeleteJob(job.id, false)}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '8px 12px',
                            border: 0,
                            background: 'transparent',
                            cursor: 'pointer',
                            borderRadius: 8,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: 12,
                            color: 'var(--muted)',
                          }}
                        >
                          {t('queue.deleteFromQueue')}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteJob(job.id, true)}
                          style={{
                            width: '100%',
                            textAlign: 'left',
                            padding: '8px 12px',
                            border: 0,
                            background: 'transparent',
                            cursor: 'pointer',
                            borderRadius: 8,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: 12,
                            color: 'var(--danger)',
                          }}
                        >
                          {t('queue.deleteTaskAndFiles')}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="job-progress">
                  <div className="progress-track tall">
                    <span style={{ width: `${percent}%` }} />
                  </div>
                  <div className="progress-labels">
                    <span>{t('queue.progressSummary', { done: job.completedItems, total: job.totalItems })}</span>
                    <span>{percent}%</span>
                  </div>
                </div>

                {currentItem && (
                  <div className="current-item">
                    <span className="pulse-dot" />
                    <div>
                      <span className="muted">{t('queue.currentlyProcessing')}</span>
                      <strong>{currentItem.title}</strong>
                    </div>
                    <span className="speed">{currentItem.status}</span>
                  </div>
                )}

                {job.state === 'paused' && job.lastErrorCode === 'RATE_LIMITED' && (
                  <div className="inline-alert">
                    <span className="alert-icon">⏳</span>
                    <div style={{ flex: 1 }}>
                      <strong>{t('queue.autoPausedRateLimitTitle')}</strong>
                      <p>{t('queue.autoPausedRateLimitDesc')}</p>
                    </div>
                  </div>
                )}

                {failedItems.length > 0 && (
                  <div className="inline-alert">
                    <span className="alert-icon">!</span>
                    <div style={{ flex: 1 }}>
                      <strong>{t('queue.errorInVideos', { count: failedItems.length })}</strong>
                      <p>{formatErrorMessage(firstFailed.errorCode, firstFailed.errorMessage, recoveryAttempts)}</p>
                    </div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {canAcquireCookiesForError && (
                        <button
                          className="secondary-button"
                          type="button"
                          disabled={acquiringCookiesJobId === job.id}
                          onClick={() => handleAcquireCookiesAndRetry(job.id, failedItems.map((i) => i.id))}
                          style={{ display: 'flex', alignItems: 'center', gap: 6 }}
                        >
                          {acquiringCookiesJobId === job.id ? t('queue.acquiringInBrowser') : t('queue.acquireCookiesAndRetry')}
                        </button>
                      )}
                      <button
                        className="secondary-button"
                        type="button"
                        onClick={() => handleRetryFailed(job.id, failedItems.map((i) => i.id))}
                      >
                        {t('queue.retryCountBtn', { count: failedItems.length })}
                      </button>
                    </div>
                  </div>
                )}

                <div className="job-actions">
                  {job.state === 'running' && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => handlePause(job.id, detail?.taskRevision || 1)}
                    >
                      {t('queue.pause')}
                    </button>
                  )}
                  {job.state === 'paused' && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => handleResume(job.id, detail?.taskRevision || 1)}
                    >
                      {t('queue.resume')}
                    </button>
                  )}
                  {isCollection && (
                    <button
                      className="secondary-button"
                      type="button"
                      disabled={syncingJobId === job.id || job.state === 'running'}
                      onClick={() => handleSyncJob(job.id)}
                    >
                      {syncingJobId === job.id ? t('queue.syncingNewVideos') : t('queue.syncNewVideos')}
                    </button>
                  )}
                  {folderPath && (
                    <button
                      className="secondary-button"
                      type="button"
                      onClick={() => handleOpenFolder(folderPath)}
                    >
                      {t('queue.openFolderMenu')}
                    </button>
                  )}
                  {['running', 'paused', 'queued'].includes(job.state) && (
                    <button
                      className="danger-button"
                      type="button"
                      onClick={() => handleCancel(job.id, detail?.taskRevision || 1)}
                    >
                      {t('common.cancel')}
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
