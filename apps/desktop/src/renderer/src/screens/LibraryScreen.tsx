import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext.tsx';
import type { LibraryItemSummary, TranscriptDetail } from '@subtitle-studio/contracts';

export const LibraryScreen: React.FC = () => {
  const { screen, setScreen, showToast, t, locale, reportRpcError, openExternalUrl } = useApp();
  const isActive = screen === 'library';
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<LibraryItemSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedVideoId, setSelectedVideoId] = useState<string | null>(null);
  const [selectedTranscript, setSelectedTranscript] = useState<TranscriptDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [langFilter, setLangFilter] = useState<string | null>(null);
  const [playlists, setPlaylists] = useState<Array<{ title: string; count: number }>>([]);
  const [selectedPlaylist, setSelectedPlaylist] = useState<string | null>(null);
  const [groupByPlaylist, setGroupByPlaylist] = useState<boolean>(true);
  const [inspectorMenuOpen, setInspectorMenuOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Global Ctrl+K shortcut to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const search = async () => {
    setLoading(true);
    try {
      if (window.subtitleStudio?.searchLibrary) {
        const res = await window.subtitleStudio.searchLibrary({
          query: query.trim() || undefined,
          language: langFilter || undefined,
          playlistTitle: selectedPlaylist || undefined,
          limit: 100,
          offset: 0,
        });
        setItems(res.items);
        setTotal(res.total);
        if ((res as any).playlists) {
          setPlaylists((res as any).playlists);
        }
        if (res.items.length > 0 && !selectedVideoId) {
          setSelectedVideoId(res.items[0].videoId);
        }
      }
    } catch (err) {
      reportRpcError(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    search();
  }, [langFilter, selectedPlaylist]);

  // Load detail when selectedVideoId changes
  useEffect(() => {
    const loadDetail = async () => {
      setInspectorMenuOpen(false);
      if (!selectedVideoId) {
        setSelectedTranscript(null);
        return;
      }
      try {
        if (window.subtitleStudio?.getTranscript) {
          const detail = await window.subtitleStudio.getTranscript(selectedVideoId);
          setSelectedTranscript(detail);
        }
      } catch (err) {
        reportRpcError(err);
      }
    };
    loadDetail();
  }, [selectedVideoId]);

  const handleCopyText = async () => {
    if (!selectedTranscript?.plainText) return;
    try {
      await navigator.clipboard.writeText(selectedTranscript.plainText);
      showToast(
        locale === 'en' ? 'Text copied' : 'Текст скопирован',
        locale === 'en' ? 'Full transcript copied to clipboard.' : 'Полная расшифровка сохранена в буфер обмена.'
      );
    } catch {
      showToast(t('common.error'), locale === 'en' ? 'Failed to copy text.' : 'Не удалось скопировать текст.', true);
    }
  };

  const handleReveal = async () => {
    const targetPath = selectedTranscript?.normalizedArtifactPath || selectedTranscript?.rawArtifactPath;
    if (!targetPath) return;
    try {
      if (window.subtitleStudio?.revealPath) {
        const ok = await window.subtitleStudio.revealPath(targetPath);
        if (!ok) {
          showToast(t('common.warning'), `${targetPath}`, true);
        }
      }
    } catch (err) {
      if (!reportRpcError(err)) {
        showToast(t('common.error'), (err as Error).message, true);
      }
    }
  };

  const renderSnippet = (text: string, term: string) => {
    if (!term || !term.trim()) return text.slice(0, 200) + '...';
    const regex = new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    const parts = text.slice(0, 300).split(regex);
    return parts.map((part, i) =>
      regex.test(part) ? <mark key={i}>{part}</mark> : <span key={i}>{part}</span>
    );
  };

  return (
    <section className={`screen ${isActive ? 'active' : ''}`} data-screen-panel="library" aria-labelledby="library-title">
      <div className="page-header">
        <div>
          <p className="eyebrow">{t('library.eyebrow')}</p>
          <h1 id="library-title">{t('library.title')}</h1>
          <p>{t('library.subtitle')}</p>
        </div>
        <div className="page-actions">
          <button className="primary-button" type="button" onClick={() => setScreen('new')}>
            {t('queue.newExportBtn')}
          </button>
        </div>
      </div>

      <div className="search-box large">
        <span>⌕</span>
        <input
          ref={searchInputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') search();
          }}
          placeholder={t('library.searchPlaceholder')}
          aria-label={t('library.searchPlaceholder')}
        />
        <kbd>Ctrl K</kbd>
      </div>

      <div className="library-layout">
        <div className="library-results">
          <div className="result-toolbar" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span>
              <b>{t('library.matchesCount', { count: total })}</b>
            </span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {playlists.length > 0 && (
                <select
                  className="filter-chip"
                  style={{
                    background: 'var(--surface)',
                    color: 'var(--text)',
                    border: '1px solid var(--line)',
                    padding: '4px 10px',
                    borderRadius: 'var(--radius)',
                    cursor: 'pointer',
                  }}
                  value={selectedPlaylist || ''}
                  onChange={(e) => setSelectedPlaylist(e.target.value || null)}
                >
                  <option value="">{t('library.allPlaylists', { count: total })}</option>
                  {playlists.map((pl) => (
                    <option key={pl.title} value={pl.title}>
                      📁 {pl.title} ({pl.count})
                    </option>
                  ))}
                </select>
              )}

              <button
                className={`filter-chip ${groupByPlaylist ? 'active' : ''}`}
                type="button"
                onClick={() => setGroupByPlaylist(!groupByPlaylist)}
                title={t('library.groupByPlaylist')}
              >
                {t('library.groupByPlaylist')}
              </button>

              <button
                className={`filter-chip ${langFilter === null ? 'active' : ''}`}
                type="button"
                onClick={() => setLangFilter(null)}
              >
                {t('library.allLanguages')}
              </button>
              <button
                className={`filter-chip ${langFilter === 'ru' ? 'active' : ''}`}
                type="button"
                onClick={() => setLangFilter(langFilter === 'ru' ? null : 'ru')}
              >
                {t('library.russian')}
              </button>
              <button
                className={`filter-chip ${langFilter === 'en' ? 'active' : ''}`}
                type="button"
                onClick={() => setLangFilter(langFilter === 'en' ? null : 'en')}
              >
                {t('library.english')}
              </button>
            </div>
          </div>

          {items.length === 0 ? (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--muted)', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: 'var(--radius)' }}>
              <p style={{ margin: '0 0 8px', fontSize: 15 }}>{t('library.noSubtitlesFound')}</p>
              <small>{t('library.noSubtitlesHint')}</small>
            </div>
          ) : groupByPlaylist ? (
            Array.from(
              items.reduce((map, item) => {
                const groupKey = item.playlistTitle || t('library.noPlaylistGroup');
                if (!map.has(groupKey)) map.set(groupKey, []);
                map.get(groupKey)!.push(item);
                return map;
              }, new Map<string, LibraryItemSummary[]>())
            ).map(([groupName, groupItems]) => (
              <div key={groupName} className="playlist-group" style={{ marginBottom: 24 }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    marginBottom: 10,
                    background: 'var(--surface)',
                    borderRadius: 8,
                    border: '1px solid var(--line)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 16 }}>📁</span>
                    <span style={{ fontWeight: 600, fontSize: 14 }}>{groupName}</span>
                  </div>
                  <span className="state-chip" style={{ fontSize: 12 }}>
                    {t('queue.videoCount', { count: groupItems.length })}
                  </span>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {groupItems.map((item) => (
                    <article
                      key={item.videoId}
                      className={`transcript-result ${selectedVideoId === item.videoId ? 'selected' : ''}`}
                      onClick={() => setSelectedVideoId(item.videoId)}
                    >
                      <div className="result-top">
                        <div className="source-thumb gradient-two tiny">
                          <span>{item.languageCode.toUpperCase()}</span>
                        </div>
                        <div>
                          <h3>{item.title}</h3>
                          <p>
                            {item.channelTitle || 'YouTube'} • {new Date(item.extractedAt).toLocaleDateString()} • {item.languageCode} ({item.captionKind})
                          </p>
                        </div>
                        <span className="match-count">{t('library.fragment')}</span>
                      </div>
                      <blockquote>{renderSnippet(item.plainTextPreview, query)}</blockquote>
                      <div className="result-footer">
                        <button className="timestamp" type="button" onClick={() => setSelectedVideoId(item.videoId)}>
                          00:00
                        </button>
                        <span>{item.captionKind === 'manual' ? t('library.manualSubtitles') : t('library.autoSubtitles')}</span>
                        <button className="text-button" type="button" onClick={() => setSelectedVideoId(item.videoId)}>
                          {t('library.view')}
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            ))
          ) : (
            items.map((item) => (
              <article
                key={item.videoId}
                className={`transcript-result ${selectedVideoId === item.videoId ? 'selected' : ''}`}
                onClick={() => setSelectedVideoId(item.videoId)}
              >
                <div className="result-top">
                  <div className="source-thumb gradient-two tiny">
                    <span>{item.languageCode.toUpperCase()}</span>
                  </div>
                  <div>
                    <h3>{item.title}</h3>
                    <p>
                      {item.channelTitle || 'YouTube'} • {new Date(item.extractedAt).toLocaleDateString()} • {item.languageCode} ({item.captionKind})
                    </p>
                  </div>
                  <span className="match-count">{t('library.fragment')}</span>
                </div>
                <blockquote>{renderSnippet(item.plainTextPreview, query)}</blockquote>
                <div className="result-footer">
                  <button className="timestamp" type="button" onClick={() => setSelectedVideoId(item.videoId)}>
                    00:00
                  </button>
                  <span>{item.captionKind === 'manual' ? t('library.manualSubtitles') : t('library.autoSubtitles')}</span>
                  <button className="text-button" type="button" onClick={() => setSelectedVideoId(item.videoId)}>
                    {t('library.view')}
                  </button>
                </div>
              </article>
            ))
          )}
        </div>

        {selectedTranscript && (
          <aside className="library-inspector">
            <div className="inspector-head">
              <div>
                <span className="muted">{t('library.inspectorSelected')}</span>
                <h3>{selectedTranscript.title}</h3>
              </div>
              <div style={{ position: 'relative' }}>
                <button
                  className="more-button"
                  type="button"
                  aria-label="More actions"
                  aria-expanded={inspectorMenuOpen}
                  onClick={() => setInspectorMenuOpen((prev) => !prev)}
                >
                  •••
                </button>
                {inspectorMenuOpen && (
                  <div className="dropdown-menu-popover inspector-popover">
                    <button
                      type="button"
                      onClick={() => {
                        handleCopyText();
                        setInspectorMenuOpen(false);
                      }}
                    >
                      📋 {t('library.copyAllText')}
                    </button>
                    {selectedTranscript.sourceUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          openExternalUrl(selectedTranscript.sourceUrl);
                          setInspectorMenuOpen(false);
                        }}
                      >
                        🔗 {t('library.openOnYouTube')}
                      </button>
                    )}
                    {(selectedTranscript.normalizedArtifactPath || selectedTranscript.rawArtifactPath) && (
                      <button
                        type="button"
                        onClick={() => {
                          handleReveal();
                          setInspectorMenuOpen(false);
                        }}
                      >
                        📁 {t('library.revealFileFolder')}
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
            <div className="video-placeholder gradient-two">
              <span>▶</span>
              <small>{t('library.cuesCount', { count: selectedTranscript.cues?.length ?? 0 })}</small>
            </div>
            <dl>
              <div>
                <dt>{t('library.source')}</dt>
                <dd>{selectedTranscript.channelTitle || 'YouTube'}</dd>
              </div>
              <div>
                <dt>{t('library.language')}</dt>
                <dd>{selectedTranscript.languageCode} ({selectedTranscript.captionKind})</dd>
              </div>
              <div>
                <dt>{t('library.linesCount')}</dt>
                <dd>{selectedTranscript.cues?.length ?? 0}</dd>
              </div>
              <div>
                <dt>{t('library.savedAt')}</dt>
                <dd>{new Date(selectedTranscript.extractedAt).toLocaleDateString()}</dd>
              </div>
            </dl>
            <div className="inspector-actions">
              <button className="primary-button full" type="button" onClick={handleCopyText}>
                {t('library.copyAllText')}
              </button>
              {selectedTranscript.normalizedArtifactPath && (
                <button className="secondary-button full" type="button" onClick={handleReveal}>
                  {t('library.revealFileFolder')}
                </button>
              )}
            </div>
            <div className="integrity-note">
              <span>✓</span>
              <p>
                <b>{t('library.originalTrackSaved')}</b><br />
                {t('library.normalizationNote')}
              </p>
            </div>
          </aside>
        )}
      </div>
    </section>
  );
};
