import React, { useState, useEffect } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { DiscoveredItemSummary, JobSummary } from '@subtitle-studio/contracts';

type LanguagePreset = 'original' | 'ru_only' | 'en_only' | 'ru_first' | 'en_first' | 'both';

const LANGUAGE_PRESETS: Record<
  LanguagePreset,
  { label: { ru: string; en: string }; priority: string[]; desc: { ru: string; en: string }; icon: string }
> = {
  original: {
    label: { ru: 'Оригинальный язык', en: 'Original Language' },
    priority: ['all'],
    desc: { ru: 'Скачать субтитры на оригинальном языке видео (без перевода)', en: 'Download subtitles in the video original language' },
    icon: '🎯',
  },
  ru_only: {
    label: { ru: 'Только RU (Русский)', en: 'RU Only (Russian)' },
    priority: ['ru'],
    desc: { ru: 'Только русский язык (оригинал или авто-субтитры)', en: 'Russian track only (manual or auto-generated)' },
    icon: '🇷🇺',
  },
  en_only: {
    label: { ru: 'Только EN (English)', en: 'EN Only (English)' },
    priority: ['en'],
    desc: { ru: 'Только английский язык', en: 'English track only' },
    icon: '🇬🇧',
  },
  ru_first: {
    label: { ru: 'RU → EN (Сначала RU, иначе EN)', en: 'RU → EN (RU first, else EN)' },
    priority: ['ru', 'en'],
    desc: { ru: 'Приоритет русскому, при отсутствии — английский', en: 'Prefer Russian, fallback to English' },
    icon: '🇷🇺',
  },
  en_first: {
    label: { ru: 'EN → RU (Сначала EN, иначе RU)', en: 'EN → RU (EN first, else RU)' },
    priority: ['en', 'ru'],
    desc: { ru: 'Приоритет английскому, при отсутствии — русский', en: 'Prefer English, fallback to Russian' },
    icon: '🇬🇧',
  },
  both: {
    label: { ru: 'RU + EN (Оба языка)', en: 'RU + EN (Both)' },
    priority: ['ru', 'en'],
    desc: { ru: 'Скачивать и сохранять оба языка при наличии', en: 'Download both languages when available' },
    icon: '🌐',
  },
};

type FormatPreset = 'txt_only' | 'txt_vtt' | 'vtt_only' | 'all';

const FORMAT_PRESETS: Record<
  FormatPreset,
  { label: { ru: string; en: string }; formats: Array<'txt' | 'vtt' | 'srt' | 'md' | 'json'>; desc: { ru: string; en: string }; badge: string }
> = {
  txt_only: {
    label: { ru: 'Только TXT', en: 'TXT Only' },
    formats: ['txt'],
    desc: { ru: 'Чистый текст без таймкодов — идеально для чтения и LLM', en: 'Clean plain text without timestamps — ideal for reading & LLMs' },
    badge: 'TXT',
  },
  txt_vtt: {
    label: { ru: 'TXT + VTT', en: 'TXT + VTT' },
    formats: ['txt', 'vtt'],
    desc: { ru: 'Чистый текст + файл субтитров с таймкодами', en: 'Plain text + timed VTT subtitle file' },
    badge: 'TXT',
  },
  vtt_only: {
    label: { ru: 'Только VTT', en: 'VTT Only' },
    formats: ['vtt'],
    desc: { ru: 'Стандартный формат субтитров для видеоплееров', en: 'Standard WebVTT format for media players' },
    badge: 'VTT',
  },
  all: {
    label: { ru: 'Все форматы', en: 'All Formats' },
    formats: ['txt', 'vtt', 'srt', 'md', 'json'],
    desc: { ru: 'Полный комплект: TXT, VTT, SRT, Markdown, JSON', en: 'Full bundle: TXT, VTT, SRT, Markdown, JSON' },
    badge: 'ALL',
  },
};

function normalizeDateOnly(value?: string | null): string {
  if (!value) return '';
  const s = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/u.test(s)) return s.slice(0, 10);
  if (/^\d{8}$/u.test(s)) return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  return '';
}

function formatThumbDateTime(iso?: string | null): { date: string; time: string; full: string } {
  if (!iso) return { date: '—', time: '', full: '' };
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { date: '—', time: '', full: iso };
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return { date: `${dd}.${mm}`, time: `${hh}:${min}`, full: d.toLocaleString() };
}

export const NewJobScreen: React.FC = () => {
  const {
    screen,
    setScreen,
    showToast,
    settings,
    t,
    locale,
    cookieStatus,
    acquiringCookiesGlobal,
    acquireCookiesOneClick,
    openExternalUrl,
    reportRpcError,
  } = useApp();
  const isActive = screen === 'new';
  const [urlText, setUrlText] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [discoveredVideos, setDiscoveredVideos] = useState<DiscoveredItemSummary[]>([]);
  const [invalidLinksCount, setInvalidLinksCount] = useState(0);
  const [showProbeModal, setShowProbeModal] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filterQuery, setFilterQuery] = useState('');
  const [excludeShorts, setExcludeShorts] = useState(false);

  // Notion source state
  const [isNotionSource, setIsNotionSource] = useState(false);
  const [allTags, setAllTags] = useState<string[]>([]);
  const [selectedTags, setSelectedTags] = useState<Set<string>>(new Set());
  const [showTagFilter, setShowTagFilter] = useState(false);
  const [subfolderName, setSubfolderName] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [dateSort, setDateSort] = useState<'default' | 'newest' | 'oldest'>('default');

  const applyDatePreset = (days: number | null) => {
    if (days === null) {
      setDateFrom('');
      setDateTo('');
      return;
    }
    const end = new Date();
    const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
    setDateFrom(start.toISOString().slice(0, 10));
    setDateTo(end.toISOString().slice(0, 10));
  };

  // Settings for this extraction
  const [langPreset, setLangPreset] = useState<LanguagePreset>('ru_only');
  const [formatPreset, setFormatPreset] = useState<FormatPreset>('txt_only');
  const [showLangMenu, setShowLangMenu] = useState(false);
  const [showFormatMenu, setShowFormatMenu] = useState(false);
  const [showFolderMenu, setShowFolderMenu] = useState(false);
  const [usePlaylistSubdir, setUsePlaylistSubdir] = useState(true);

  const [languages, setLanguages] = useState<string[]>(['ru']);
  const [manualPolicy, setManualPolicy] = useState<'prefer' | 'only' | 'include'>('prefer');
  const [automaticPolicy, setAutomaticPolicy] = useState<'fallback' | 'only' | 'include'>('fallback');
  const [includeManual, setIncludeManual] = useState(true);
  const [includeAuto, setIncludeAuto] = useState(true);

  const handleManualChange = (val: boolean) => {
    if (!val && !includeAuto) {
      showToast(
        t('common.warning'),
        locale === 'en' ? 'At least one subtitle type (manual or automatic) must be selected.' : 'Должен быть выбран хотя бы один тип субтитров: авторские или автоматические.',
        true
      );
      return;
    }
    setIncludeManual(val);
    if (val && includeAuto) {
      setManualPolicy('prefer');
      setAutomaticPolicy('fallback');
    } else if (val && !includeAuto) {
      setManualPolicy('only');
      setAutomaticPolicy('fallback');
    } else if (!val && includeAuto) {
      setManualPolicy('prefer');
      setAutomaticPolicy('only');
    }
  };

  const handleAutoChange = (val: boolean) => {
    if (!val && !includeManual) {
      showToast(
        t('common.warning'),
        locale === 'en' ? 'At least one subtitle type (manual or automatic) must be selected.' : 'Должен быть выбран хотя бы один тип субтитров: авторские или автоматические.',
        true
      );
      return;
    }
    setIncludeAuto(val);
    if (includeManual && val) {
      setManualPolicy('prefer');
      setAutomaticPolicy('fallback');
    } else if (includeManual && !val) {
      setManualPolicy('only');
      setAutomaticPolicy('fallback');
    } else if (!includeManual && val) {
      setManualPolicy('prefer');
      setAutomaticPolicy('only');
    }
  };

  const [formats, setFormats] = useState<Array<'txt' | 'md' | 'json' | 'srt' | 'vtt'>>(['txt']);
  const [outputDir, setOutputDir] = useState(settings?.output?.defaultOutputDirectory || 'C:/Subtitles');
  const [combinedOutput, setCombinedOutput] = useState(true);
  const [includeTimestamps, setIncludeTimestamps] = useState(false);
  const [preserveSoundCues, setPreserveSoundCues] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [recentJobs, setRecentJobs] = useState<JobSummary[]>([]);

  useEffect(() => {
    if (settings?.output?.defaultOutputDirectory) {
      setOutputDir(settings.output.defaultOutputDirectory);
    }
  }, [settings]);

  // Load recent jobs
  useEffect(() => {
    const loadRecent = async () => {
      try {
        if (window.subtitleStudio?.listJobs) {
          const res = await window.subtitleStudio.listJobs(1, 5);
          setRecentJobs(res.jobs);
        }
      } catch (err) {
        reportRpcError(err);
      }
    };
    loadRecent();
  }, [reportRpcError]);

  const urls = urlText
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setUrlText((prev) => (prev ? `${prev}\n${text}` : text));
        showToast(
          locale === 'en' ? 'Pasted from clipboard' : 'Вставлено из буфера',
          locale === 'en' ? 'Links added successfully.' : 'Ссылки успешно добавлены.'
        );
      }
    } catch {
      showToast(
        t('common.warning'),
        locale === 'en' ? 'Could not read clipboard.' : 'Не удалось прочитать буфер обмена.',
        true
      );
    }
  };

  const handleSelectFolder = async () => {
    try {
      if (window.subtitleStudio?.chooseOutputDirectory) {
        const dir = await window.subtitleStudio.chooseOutputDirectory();
        if (dir) {
          setOutputDir(dir);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  };

  const handleAnalyze = async () => {
    if (urls.length === 0) return;
    setAnalyzing(true);
    setInvalidLinksCount(0);
    try {
      const notionUrl = urls.find((u) => /notion\.(site|so)/i.test(u));

      if (notionUrl && window.subtitleStudio?.discoverNotionSources) {
        const res = await window.subtitleStudio.discoverNotionSources(notionUrl);
        const badCount = res.invalidLinks?.length || 0;
        setInvalidLinksCount(badCount);
        if (res.items.length === 0) {
          showToast(
            locale === 'en' ? 'No videos found' : 'Видео не найдены',
            locale === 'en'
              ? `No valid YouTube links found in Notion DB (skipped ${res.skippedCount}).`
              : `В Notion-базе не обнаружено валидных YouTube-ссылок (пропущено ${res.skippedCount}).`,
            true
          );
        } else {
          setIsNotionSource(true);
          setAllTags(res.allTags);
          setSelectedTags(new Set(res.allTags));
          setDiscoveredVideos(res.items);
          setSelectedIds(new Set(res.items.map((v: DiscoveredItemSummary) => v.videoId)));
          setShowProbeModal(true);
          showToast(
            locale === 'en' ? 'Notion DB loaded' : 'Notion-база загружена',
            locale === 'en'
              ? `Found ${res.items.length} videos (${res.totalRows} rows${badCount ? `, skipped ${badCount} truncated links` : ''}).`
              : `Найдено ${res.items.length} видео из ${res.totalRows} записей${badCount ? ` (битых ссылок: ${badCount})` : ''}.`
          );
        }
      } else if (window.subtitleStudio?.discoverSources) {
        setIsNotionSource(false);
        setAllTags([]);
        const res = await window.subtitleStudio.discoverSources({ rawInput: urls.join('\n') });
        if (res.items.length === 0) {
          const detail = res.warnings && res.warnings.length > 0 ? ` (${res.warnings[0]})` : '';
          showToast(
            locale === 'en' ? 'Sources not found' : 'Источники не найдены',
            locale === 'en' ? `No available videos found${detail}.` : `По указанным ссылкам не обнаружено доступных видео${detail}.`,
            true
          );
        } else {
          setDiscoveredVideos(res.items);
          setSelectedIds(new Set(res.items.map((v: DiscoveredItemSummary) => v.videoId)));
          setShowProbeModal(true);
          showToast(
            locale === 'en' ? 'Sources found' : 'Источники обнаружены',
            locale === 'en' ? `Found ${res.items.length} videos.` : `Найдено ${res.items.length} видео.`
          );
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(locale === 'en' ? 'Analysis failed' : 'Ошибка анализа', (err as Error).message, true);
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const handleStartExtraction = async () => {
    try {
      if (!includeManual && !includeAuto) {
        showToast(
          t('common.warning'),
          locale === 'en' ? 'Select at least one subtitle type.' : 'Выберите хотя бы один тип субтитров: авторские или автоматические.',
          true
        );
        return;
      }

      const selectedList = Array.from(effectiveSelectedIds);
      if (selectedList.length === 0) {
        showToast(
          locale === 'en' ? 'Nothing selected' : 'Ничего не выбрано',
          locale === 'en' ? 'Select at least one video.' : 'Выберите хотя бы одно видео для выгрузки.',
          true
        );
        return;
      }

      if (window.subtitleStudio?.startJob) {
        const meta = discoveredVideos
          .filter((v) => effectiveSelectedIds.has(v.videoId))
          .map((v) => ({
            videoId: v.videoId,
            title: v.title,
            channelTitle: v.channelTitle,
            playlistTitle: v.playlistTitle,
            playlistId: v.playlistId,
          }));

        const playlistTitle = discoveredVideos.find((v) => v.playlistTitle)?.playlistTitle;
        let jobOutputDir = outputDir;
        if (usePlaylistSubdir && playlistTitle) {
          const safePlaylist = playlistTitle.replace(/[\/\\?%*:|"<>]+/g, '_').trim();
          if (safePlaylist) {
            jobOutputDir = `${outputDir.replace(/[\\/]+$/, '')}/${safePlaylist}`;
          }
        }
        if (subfolderName.trim()) {
          const safeName = subfolderName.trim().replace(/[\/\\?%*:|"<>]+/g, '_').trim();
          if (safeName) {
            jobOutputDir = `${outputDir.replace(/[\\/]+$/, '')}/${safeName}`;
          }
        }

        const baselineVideoIds = discoveredVideos.map((v) => v.videoId);
        const maxDiscoveredDate = discoveredVideos
          .map((v) => normalizeDateOnly(v.uploadDate))
          .filter(Boolean)
          .sort()
          .at(-1);
        const syncCutoffDate = maxDiscoveredDate || new Date().toISOString().slice(0, 10);

        await window.subtitleStudio.startJob({
          sourceUrls: urls,
          selectedVideoIds: selectedList,
          selectionOrder: selectedList,
          videoMetadata: meta,
          baselineVideoIds,
          syncCutoffDate,
          languagePriority: languages,
          manualPolicy,
          automaticPolicy,
          translationFallback: { enabled: false, targetLanguage: null },
          formats,
          combinedOutput,
          includeTimestamps,
          preserveSoundCues,
          outputDirectory: jobOutputDir,
          concurrency: settings?.engine?.concurrency || 1,
        });

        setShowProbeModal(false);
        showToast(
          locale === 'en' ? 'Task started' : 'Задача запущена',
          locale === 'en' ? 'Subtitle export added to queue.' : 'Выгрузка субтитров добавлена в очередь.'
        );
        setScreen('queue');
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  };

  // Filtered and sorted videos in probe modal
  const filteredVideos = discoveredVideos.filter((v) => {
    if (excludeShorts && v.isShort === true) return false;
    if (isNotionSource && selectedTags.size < allTags.length && selectedTags.size > 0) {
      const itemTags = v.tags || [];
      if (itemTags.length === 0 || !itemTags.some((tag) => selectedTags.has(tag))) return false;
    }
    if (dateFrom || dateTo) {
      const itemDate = normalizeDateOnly(v.uploadDate);
      if (!itemDate) return false;
      if (dateFrom && itemDate < dateFrom) return false;
      if (dateTo && itemDate > dateTo) return false;
    }
    if (!filterQuery) return true;
    const q = filterQuery.toLowerCase();
    return v.title.toLowerCase().includes(q) || (v.channelTitle && v.channelTitle.toLowerCase().includes(q));
  });

  const displayedVideos = dateSort === 'default'
    ? filteredVideos
    : [...filteredVideos].sort((a, b) => {
        const da = normalizeDateOnly(a.uploadDate);
        const db = normalizeDateOnly(b.uploadDate);
        if (!da && !db) return 0;
        if (!da) return 1;
        if (!db) return -1;
        return dateSort === 'newest' ? db.localeCompare(da) : da.localeCompare(db);
      });

  const effectiveSelectedIds = new Set(
    displayedVideos.filter((v) => selectedIds.has(v.videoId)).map((v) => v.videoId)
  );

  const localizeJobState = (st: string) => {
    switch (st) {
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

  return (
    <section className={`screen ${isActive ? 'active' : ''}`} data-screen-panel="new" aria-labelledby="new-title">
      <div className="hero-copy">
        <p className="eyebrow">{t('newJob.eyebrow')}</p>
        <h1 id="new-title">{t('newJob.title')}</h1>
        <p>{t('newJob.subtitle')}</p>
      </div>

      {cookieStatus && !cookieStatus.configured && (
        <div className="inline-cookies-banner" role="region" aria-label={t('footer.cookiesMissingTitle')}>
          <div>
            <strong>🔑 {t('footer.cookiesMissingTitle')}</strong>
            <p>{t('newJob.cookiesBannerText')}</p>
          </div>
          <button
            className="secondary-button"
            type="button"
            disabled={acquiringCookiesGlobal}
            onClick={() => acquireCookiesOneClick()}
          >
            {acquiringCookiesGlobal ? t('footer.connectingCookiesBtn') : t('footer.connectCookiesBtn')}
          </button>
        </div>
      )}

      <div className="input-card focus-card">
        <div className="input-card-header">
          <label htmlFor="urlInput">{t('newJob.youtubeLinks')}</label>
          <span className="privacy-chip"><span>●</span> {t('newJob.processedLocally')}</span>
        </div>
        <textarea
          id="urlInput"
          rows={5}
          spellCheck={false}
          value={urlText}
          onChange={(e) => setUrlText(e.target.value)}
          placeholder={t('newJob.urlPlaceholder')}
        />
        <div className="input-actions">
          <div className="left-actions">
            <button className="secondary-button" id="pasteDemo" type="button" onClick={handlePaste}>
              <span>▣</span> {t('newJob.pasteFromClipboard')}
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={() => {
                setUrlText('https://www.youtube.com/@agenticdev\nhttps://www.youtube.com/playlist?list=PL_example');
              }}
            >
              <span>⇧</span> {t('newJob.demoLinks')}
            </button>
            <button
              className="secondary-button"
              id="myPlaylistsButton"
              type="button"
              onClick={() => openExternalUrl('https://www.youtube.com/feed/playlists')}
              title={t('newJob.myPlaylistsTitle')}
            >
              <span>📺</span> {t('newJob.myPlaylists')}
            </button>
          </div>
          <div className="input-hint">
            <kbd>Ctrl</kbd><span>+</span><kbd>V</kbd><span>{t('newJob.keyboardShortcutHint')}</span>
          </div>
        </div>
      </div>

      <div className="quick-settings-grid">
        {/* Language selector card */}
        <div className="setting-card" style={{ position: 'relative' }}>
          <div className="setting-icon language">{LANGUAGE_PRESETS[langPreset].icon}</div>
          <div className="setting-content">
            <span className="setting-label">{t('newJob.subtitleLanguage')}</span>
            <button
              className="setting-value"
              type="button"
              onClick={() => {
                setShowLangMenu(!showLangMenu);
                setShowFormatMenu(false);
                setShowFolderMenu(false);
              }}
            >
              {LANGUAGE_PRESETS[langPreset].label[locale]} <span>⌄</span>
            </button>
            <small>{LANGUAGE_PRESETS[langPreset].desc[locale]}</small>
          </div>

          {showLangMenu && (
            <div
              className="dropdown-menu-popover"
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 50,
                marginTop: 4,
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                borderRadius: 12,
                boxShadow: 'var(--shadow)',
                padding: 6,
              }}
            >
              {(Object.keys(LANGUAGE_PRESETS) as LanguagePreset[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setLangPreset(k);
                    setLanguages(LANGUAGE_PRESETS[k].priority);
                    setShowLangMenu(false);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: 0,
                    background: langPreset === k ? 'var(--primary-soft)' : 'transparent',
                    color: langPreset === k ? 'var(--primary)' : 'var(--text)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    marginBottom: 2,
                  }}
                >
                  <strong style={{ fontSize: 12 }}>
                    {LANGUAGE_PRESETS[k].icon} {LANGUAGE_PRESETS[k].label[locale]}
                  </strong>
                  <span style={{ fontSize: 10, color: 'var(--muted)' }}>{LANGUAGE_PRESETS[k].desc[locale]}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Format selector card */}
        <div className="setting-card" style={{ position: 'relative' }}>
          <div className="setting-icon format">{FORMAT_PRESETS[formatPreset].badge}</div>
          <div className="setting-content">
            <span className="setting-label">{t('newJob.saveFormat')}</span>
            <button
              className="setting-value"
              type="button"
              onClick={() => {
                setShowFormatMenu(!showFormatMenu);
                setShowLangMenu(false);
                setShowFolderMenu(false);
              }}
            >
              {FORMAT_PRESETS[formatPreset].label[locale]} <span>⌄</span>
            </button>
            <small>{FORMAT_PRESETS[formatPreset].desc[locale]}</small>
          </div>

          {showFormatMenu && (
            <div
              className="dropdown-menu-popover"
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                right: 0,
                zIndex: 50,
                marginTop: 4,
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                borderRadius: 12,
                boxShadow: 'var(--shadow)',
                padding: 6,
              }}
            >
              {(Object.keys(FORMAT_PRESETS) as FormatPreset[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setFormatPreset(k);
                    setFormats(FORMAT_PRESETS[k].formats);
                    setShowFormatMenu(false);
                  }}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 8,
                    border: 0,
                    background: formatPreset === k ? 'var(--primary-soft)' : 'transparent',
                    color: formatPreset === k ? 'var(--primary)' : 'var(--text)',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    marginBottom: 2,
                  }}
                >
                  <strong style={{ fontSize: 12 }}>{FORMAT_PRESETS[k].label[locale]}</strong>
                  <span style={{ fontSize: 10, color: 'var(--muted)' }}>{FORMAT_PRESETS[k].desc[locale]}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Folder selector card */}
        <div className="setting-card" style={{ position: 'relative' }}>
          <div className="setting-icon folder">⌂</div>
          <div className="setting-content">
            <span className="setting-label">{t('newJob.saveFolder')}</span>
            <button
              className="setting-value"
              type="button"
              onClick={() => {
                setShowFolderMenu(!showFolderMenu);
                setShowLangMenu(false);
                setShowFormatMenu(false);
              }}
            >
              {outputDir.split(/[\/\\]/).pop() || outputDir} <span>⌄</span>
            </button>
            <small title={outputDir}>
              {usePlaylistSubdir ? `${outputDir}/[Playlist]` : outputDir}
            </small>
          </div>

          {showFolderMenu && (
            <div
              className="dropdown-menu-popover"
              style={{
                position: 'absolute',
                top: '100%',
                right: 0,
                width: 320,
                zIndex: 60,
                marginTop: 4,
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                borderRadius: 12,
                boxShadow: 'var(--shadow)',
                padding: 14,
              }}
            >
              <div style={{ marginBottom: 12 }}>
                <label style={{ fontSize: 11, fontWeight: 700, display: 'block', marginBottom: 6, color: 'var(--text)' }}>
                  {t('newJob.baseSaveFolder')}
                </label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    type="text"
                    value={outputDir}
                    onChange={(e) => setOutputDir(e.target.value)}
                    placeholder="C:/Subtitles"
                    style={{
                      flex: 1,
                      padding: '6px 10px',
                      borderRadius: 8,
                      border: '1px solid var(--line)',
                      background: 'var(--surface-2)',
                      fontSize: 12,
                    }}
                  />
                  <button
                    className="secondary-button"
                    type="button"
                    onClick={handleSelectFolder}
                    title={t('newJob.selectFolderDisk')}
                    style={{ padding: '6px 10px', fontSize: 12 }}
                  >
                    📁
                  </button>
                </div>
                <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                  {['C:/Subtitles', 'D:/Subtitles'].map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setOutputDir(preset)}
                      style={{
                        padding: '3px 8px',
                        borderRadius: 6,
                        border: '1px solid var(--line)',
                        background: outputDir === preset ? 'var(--primary-soft)' : 'transparent',
                        color: outputDir === preset ? 'var(--primary)' : 'var(--muted)',
                        fontSize: 10,
                        cursor: 'pointer',
                      }}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div style={{ borderTop: '1px solid var(--line)', paddingTop: 10 }}>
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: 8,
                    cursor: 'pointer',
                    fontSize: 12,
                    lineHeight: 1.4,
                    color: 'var(--text)',
                  }}
                >
                  <input
                    type="checkbox"
                    checked={usePlaylistSubdir}
                    onChange={(e) => setUsePlaylistSubdir(e.target.checked)}
                    style={{ marginTop: 2 }}
                  />
                  <div>
                    <strong>{t('newJob.createPlaylistSubdir')}</strong>
                    <p style={{ margin: '2px 0 0', fontSize: 11, color: 'var(--muted)' }}>
                      {usePlaylistSubdir
                        ? t('newJob.playlistSubdirHint', { path: outputDir })
                        : t('newJob.rootFolderHint', { path: outputDir })}
                    </p>
                  </div>
                </label>
              </div>

              <div style={{ marginTop: 12, textAlign: 'right' }}>
                <button
                  className="primary-button"
                  type="button"
                  onClick={() => setShowFolderMenu(false)}
                  style={{ padding: '4px 14px', fontSize: 12 }}
                >
                  {t('common.done')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Subtitle source type selection */}
      <div
        className="subtitle-type-panel"
        style={{
          maxWidth: 980,
          margin: '14px auto 0',
          background: 'var(--surface)',
          border: '1px solid var(--line)',
          borderRadius: 'var(--radius)',
          padding: '14px 18px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 12,
        }}
      >
        <div style={{ flex: '1 1 300px' }}>
          <div style={{ fontWeight: 700, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text)' }}>
            <span>📑</span>
            <span>{t('newJob.subtitleTypesTitle')}</span>
          </div>
          <p style={{ margin: '3px 0 0', fontSize: 11, color: 'var(--muted)' }}>
            {includeManual && includeAuto
              ? t('newJob.subtitleTypesDesc')
              : includeManual
              ? t('newJob.manualOnlyDesc')
              : t('newJob.autoOnlyDesc')}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
              padding: '6px 14px',
              borderRadius: 8,
              background: includeManual ? 'var(--primary-soft)' : 'var(--surface-2)',
              border: `1px solid ${includeManual ? 'var(--primary)' : 'var(--line)'}`,
              color: includeManual ? 'var(--primary)' : 'var(--text)',
              transition: 'all 0.15s ease',
            }}
          >
            <input
              type="checkbox"
              checked={includeManual}
              onChange={(e) => handleManualChange(e.target.checked)}
            />
            <span>{t('newJob.manualType')}</span>
          </label>
          <label
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              cursor: 'pointer',
              fontSize: 13,
              fontWeight: 600,
              padding: '6px 14px',
              borderRadius: 8,
              background: includeAuto ? 'var(--primary-soft)' : 'var(--surface-2)',
              border: `1px solid ${includeAuto ? 'var(--primary)' : 'var(--line)'}`,
              color: includeAuto ? 'var(--primary)' : 'var(--text)',
              transition: 'all 0.15s ease',
            }}
          >
            <input
              type="checkbox"
              checked={includeAuto}
              onChange={(e) => handleAutoChange(e.target.checked)}
            />
            <span>{t('newJob.autoType')}</span>
          </label>
        </div>
      </div>

      <div className="advanced-row">
        <button
          className="text-button"
          type="button"
          onClick={() => setShowAdvanced(!showAdvanced)}
        >
          {t('newJob.advancedSettings')} <span>{showAdvanced ? '▴' : '⌄'}</span>
        </button>
        <div className="primary-group">
          <span className="selection-summary" id="selectionSummary">
            {urls.length ? t('newJob.sourcesReady', { count: urls.length }) : t('newJob.addLinksToContinue')}
          </span>
          <button
            className="primary-button"
            id="analyzeButton"
            type="button"
            disabled={urls.length === 0 || analyzing}
            onClick={handleAnalyze}
          >
            {analyzing ? t('newJob.checking') : t('newJob.checkSources')} <span>→</span>
          </button>
        </div>
      </div>

      {showAdvanced && (
        <div style={{ maxWidth: 980, margin: '14px auto 0', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--radius)', padding: '16px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16 }}>
            <div>
              <label style={{ fontWeight: 700, fontSize: 11, display: 'block', marginBottom: 6 }}>{t('newJob.combinedOutput')}</label>
              <button
                className={`switch ${combinedOutput ? 'on' : ''}`}
                type="button"
                role="switch"
                aria-checked={combinedOutput}
                onClick={() => setCombinedOutput(!combinedOutput)}
              >
                <span />
              </button>
            </div>
            <div>
              <label style={{ fontWeight: 700, fontSize: 11, display: 'block', marginBottom: 6 }}>{t('newJob.includeTimestamps')}</label>
              <button
                className={`switch ${includeTimestamps ? 'on' : ''}`}
                type="button"
                role="switch"
                aria-checked={includeTimestamps}
                onClick={() => setIncludeTimestamps(!includeTimestamps)}
              >
                <span />
              </button>
            </div>
            <div>
              <label style={{ fontWeight: 700, fontSize: 11, display: 'block', marginBottom: 6 }}>{t('newJob.soundCues')}</label>
              <button
                className={`switch ${preserveSoundCues ? 'on' : ''}`}
                type="button"
                role="switch"
                aria-checked={preserveSoundCues}
                onClick={() => setPreserveSoundCues(!preserveSoundCues)}
              >
                <span />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Discovered videos modal */}
      {showProbeModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="probe-modal-title">
          <div className="modal-window">
            <div className="modal-header">
              <h2 id="probe-modal-title">
                {t('probeModal.title', {
                  n: displayedVideos.filter((v) => selectedIds.has(v.videoId)).length,
                  total: displayedVideos.length,
                })}
              </h2>
              <button className="icon-button" type="button" onClick={() => setShowProbeModal(false)}>✕</button>
            </div>
            {invalidLinksCount > 0 && (
              <div style={{ padding: '8px 24px', background: 'var(--warning-soft)', borderBottom: '1px solid var(--warning-border)', fontSize: 12, color: 'var(--warning)' }}>
                ⚠ {t('probeModal.invalidLinksSkipped', { count: invalidLinksCount })}
              </div>
            )}
            <div style={{ padding: '12px 24px', display: 'flex', gap: 12, alignItems: 'center', background: 'var(--surface-2)', borderBottom: '1px solid var(--line)' }}>
              <input
                type="text"
                placeholder={t('probeModal.searchPlaceholder')}
                value={filterQuery}
                onChange={(e) => setFilterQuery(e.target.value)}
                style={{ flex: 1, padding: '6px 12px', border: '1px solid var(--line)', borderRadius: 8, background: 'var(--surface)' }}
              />
              <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={excludeShorts}
                  onChange={(e) => setExcludeShorts(e.target.checked)}
                />
                {t('probeModal.excludeShorts')}
              </label>
              <button
                className="secondary-button"
                type="button"
                onClick={() => {
                  const displayedSelected = displayedVideos.filter((v) => selectedIds.has(v.videoId)).length;
                  if (displayedSelected === displayedVideos.length) {
                    const next = new Set(selectedIds);
                    for (const v of displayedVideos) next.delete(v.videoId);
                    setSelectedIds(next);
                  } else {
                    const next = new Set(selectedIds);
                    for (const v of displayedVideos) next.add(v.videoId);
                    setSelectedIds(next);
                  }
                }}
              >
                {displayedVideos.filter((v) => selectedIds.has(v.videoId)).length === displayedVideos.length
                  ? t('probeModal.deselectAll')
                  : t('probeModal.selectAll')}
              </button>
            </div>
            {isNotionSource && allTags.length > 0 && (
              <div style={{ borderBottom: '1px solid var(--line)', background: 'var(--surface-2)' }}>
                <div
                  style={{ padding: '8px 24px', display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}
                  onClick={() => setShowTagFilter(!showTagFilter)}
                >
                  <span style={{ fontSize: 14 }}>{showTagFilter ? '▾' : '▸'}</span>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{t('probeModal.tagFilter')}</span>
                  <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                    ({selectedTags.size} / {allTags.length})
                  </span>
                  <div style={{ flex: 1 }} />
                  <button
                    className="text-button"
                    type="button"
                    style={{ fontSize: 11 }}
                    onClick={(e) => { e.stopPropagation(); setSelectedTags(new Set(allTags)); }}
                  >
                    {t('probeModal.allTags')}
                  </button>
                  <button
                    className="text-button"
                    type="button"
                    style={{ fontSize: 11 }}
                    onClick={(e) => { e.stopPropagation(); setSelectedTags(new Set()); }}
                  >
                    {t('probeModal.reset')}
                  </button>
                </div>
                {showTagFilter && (
                  <div style={{ padding: '4px 24px 12px', display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {allTags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          const next = new Set(selectedTags);
                          if (next.has(tag)) next.delete(tag); else next.add(tag);
                          setSelectedTags(next);
                        }}
                        style={{
                          padding: '3px 10px',
                          borderRadius: 12,
                          border: selectedTags.has(tag) ? '1px solid var(--primary)' : '1px solid var(--line)',
                          background: selectedTags.has(tag) ? 'var(--primary)' : 'transparent',
                          color: selectedTags.has(tag) ? 'var(--bg)' : 'var(--text)',
                          fontSize: 11,
                          cursor: 'pointer',
                          transition: 'all 0.15s',
                        }}
                      >
                        {tag}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {discoveredVideos.some((v) => v.playlistTitle) && (
              <div
                style={{
                  padding: '10px 24px',
                  background: 'var(--surface-3)',
                  borderBottom: '1px solid var(--line)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 16 }}>📁</span>
                  <div>
                    <strong>{t('probeModal.packInPlaylist')}</strong>
                    <span style={{ color: 'var(--primary)', fontWeight: 600 }}>
                      {discoveredVideos.find((v) => v.playlistTitle)?.playlistTitle}
                    </span>
                  </div>
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', fontSize: 12 }}>
                  <input
                    type="checkbox"
                    checked={usePlaylistSubdir}
                    onChange={(e) => setUsePlaylistSubdir(e.target.checked)}
                  />
                  {t('probeModal.createSubfolder')}
                </label>
              </div>
            )}
            <div
              style={{
                padding: '10px 24px',
                background: 'var(--surface-3)',
                borderBottom: '1px solid var(--line)',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                fontSize: 12,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span>{t('probeModal.periodLabel')}</span>
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label="Date from"
                  style={{ padding: '4px 8px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12 }}
                />
                <span>—</span>
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label="Date to"
                  style={{ padding: '4px 8px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12 }}
                />
                {(dateFrom || dateTo) && (
                  <button
                    className="secondary-button"
                    type="button"
                    style={{ padding: '2px 8px', minHeight: 26, fontSize: 11 }}
                    onClick={() => applyDatePreset(null)}
                  >
                    ✕
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                {[
                  { label: t('probeModal.presetAll'), days: null },
                  { label: t('probeModal.preset7d'), days: 7 },
                  { label: t('probeModal.preset30d'), days: 30 },
                  { label: t('probeModal.preset90d'), days: 90 },
                  { label: t('probeModal.preset365d'), days: 365 },
                ].map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    className={`filter-chip ${preset.days === null && !dateFrom && !dateTo ? 'active' : ''}`}
                    onClick={() => applyDatePreset(preset.days)}
                  >
                    {preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  className={`filter-chip ${dateSort !== 'default' ? 'active' : ''}`}
                  onClick={() => setDateSort((prev) => (prev === 'default' ? 'newest' : prev === 'newest' ? 'oldest' : 'default'))}
                >
                  {dateSort === 'newest'
                    ? t('probeModal.sortNewest')
                    : dateSort === 'oldest'
                    ? t('probeModal.sortOldest')
                    : t('probeModal.sortDefault')}
                </button>
              </div>
              {isNotionSource && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginLeft: 'auto' }}>
                  <span>{t('probeModal.subfolderLabel')}</span>
                  <input
                    type="text"
                    value={subfolderName}
                    onChange={(e) => setSubfolderName(e.target.value)}
                    placeholder={t('probeModal.optionalPlaceholder')}
                    style={{ padding: '4px 8px', border: '1px solid var(--line)', borderRadius: 6, background: 'var(--surface)', fontSize: 12, width: 160 }}
                  />
                </div>
              )}
            </div>
            <div className="modal-body">
              <table className="probe-table">
                <thead>
                  <tr>
                    <th style={{ width: 32 }}></th>
                    <th>{t('probeModal.colTitle')}</th>
                    <th style={{ whiteSpace: 'nowrap' }}>{t('probeModal.colDate')}</th>
                    <th>{t('probeModal.colChannel')}</th>
                    <th>{t('probeModal.colType')}</th>
                  </tr>
                </thead>
                <tbody>
                  {displayedVideos.map((v, idx) => (
                    <tr key={`${v.videoId}_${idx}`}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(v.videoId)}
                          onChange={(e) => {
                            const next = new Set(selectedIds);
                            if (e.target.checked) next.add(v.videoId);
                            else next.delete(v.videoId);
                            setSelectedIds(next);
                          }}
                        />
                      </td>
                      <td style={{ fontWeight: 600 }}>{v.title}</td>
                      <td className="tabular-nums" style={{ color: 'var(--muted)', whiteSpace: 'nowrap', fontFamily: 'var(--font-mono)', fontSize: 11.5 }}>
                        {normalizeDateOnly(v.uploadDate) || '—'}
                      </td>
                      <td style={{ color: 'var(--muted)' }}>
                        {v.channelTitle || 'YouTube'}
                      </td>
                      <td>
                        {v.isShort === true ? (
                          <span className="state-chip warning">Shorts</span>
                        ) : (
                          <span className="state-chip queued">{t('probeModal.typeVideo')}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="modal-footer" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ fontSize: 12, color: 'var(--muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>{t('probeModal.savingTo')}</span>
                <strong style={{ color: 'var(--text)' }}>
                  {(() => {
                    const base = outputDir.replace(/[\\/]+$/, '');
                    if (subfolderName.trim()) {
                      const safeName = subfolderName.trim().replace(/[\/\\?%*:|"<>]+/g, '_').trim();
                      return `${base}/${safeName}`;
                    }
                    const pl = discoveredVideos.find((v) => v.playlistTitle)?.playlistTitle;
                    if (usePlaylistSubdir && pl) {
                      const safe = pl.replace(/[\/\\?%*:|"<>]+/g, '_').trim();
                      return `${base}/${safe}`;
                    }
                    return outputDir;
                  })()}
                </strong>
              </div>
              <div style={{ display: 'flex', gap: 10 }}>
                <button className="secondary-button" type="button" onClick={() => setShowProbeModal(false)}>
                  {t('common.cancel')}
                </button>
                <button
                  className="primary-button"
                  type="button"
                  disabled={effectiveSelectedIds.size === 0}
                  onClick={handleStartExtraction}
                >
                  {t('probeModal.startExport', { count: effectiveSelectedIds.size })} <span>→</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {recentJobs.length > 0 && (
        <div className="recent-section">
          <div className="section-heading">
            <div>
              <h2>{t('newJob.recentExports')}</h2>
              <p>{t('newJob.recentSubtitle')}</p>
            </div>
            <button className="text-button" type="button" onClick={() => setScreen('queue')}>
              {t('newJob.showAllLink')}
            </button>
          </div>
          <div className="recent-list">
            {recentJobs.slice(0, 3).map((job, idx) => {
              const dt = formatThumbDateTime(job.completedAt || job.startedAt || job.updatedAt || job.createdAt);
              return (
              <article className="recent-item" key={job.id}>
                <div className={`source-thumb date-thumb ${idx % 2 === 0 ? 'gradient-one' : 'gradient-two'}`} title={dt.full}>
                  <span className="thumb-date">{dt.date}</span>
                  {dt.time && <span className="thumb-time">{dt.time}</span>}
                </div>
                <div className="recent-meta">
                  <h3>📁 {job.playlistTitle || job.outputDirectory?.split(/[\/\\]/).pop() || `${job.id}`}</h3>
                  <p>
                    {t('queue.progressSummary', { done: job.completedItems, total: job.totalItems })} • {localizeJobState(job.state)}
                    {job.languages && job.languages.length > 0 && ` • ${job.languages.join(', ').toUpperCase()}`}
                    {job.formats && job.formats.length > 0 && ` • ${job.formats.join(', ').toUpperCase()}`}
                  </p>
                  <div className="progress-track">
                    <span style={{ width: `${job.totalItems ? Math.round((job.completedItems / job.totalItems) * 100) : 0}%` }} />
                  </div>
                </div>
                <span className={`state-chip ${job.state === 'completed' ? 'success' : job.state === 'running' ? 'running' : job.state === 'failed' ? 'failed' : job.state === 'partial' ? 'warning' : 'queued'}`}>
                  {localizeJobState(job.state)}
                </span>
                <button className="more-button" type="button" onClick={() => setScreen('queue')}>•••</button>
              </article>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
};
