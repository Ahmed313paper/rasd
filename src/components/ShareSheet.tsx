import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, type PanInfo } from 'framer-motion';
import {
  AlertCircle,
  Check,
  CheckSquare,
  Download,
  Film,
  FolderOpen,
  Image as ImageIcon,
  RefreshCw,
  RotateCcw,
  Square,
  X,
} from 'lucide-react';
import { useRasidStore } from '../store/useRasidStore';
import { convertToCleanLrc, convertToCleanSrt } from '../utils/lyricsCleaner';
import { formatEstimatedSize } from '../utils/formatMetadata';
import { buildTargetPath, formatBytes, formatDuration } from '../utils/selectionLogic';
import { MediaThumb } from './MediaThumb';

type SheetMode = 'video' | 'audio' | 'subtitle' | 'carousel';

export const ShareSheet: React.FC = () => {
  const {
    t,
    isRTL,
    settings,
    activeAnalysis,
    isAnalyzing,
    analyzeAndOpenSheet,
    updateYtDlpEngine,
    closeShareSheet,
    startDownload,
    openDialog,
    showToast,
    setActiveTab,
  } = useRasidStore();

  const [updatingEngine, setUpdatingEngine] = useState(false);

  const [mode, setMode] = useState<SheetMode>('video');
  const [selectedFormatId, setSelectedFormatId] = useState<string>('');
  const [editorSafe, setEditorSafe] = useState<boolean>(settings.editorSafeDefault);
  const [dualWriteLyrics, setDualWriteLyrics] = useState<boolean>(settings.dualWriteLyricsDefault);
  const [sequentialNaming, setSequentialNaming] = useState<boolean>(settings.sequentialCarouselNaming);
  const [selectedSlideIds, setSelectedSlideIds] = useState<Set<string>>(() => new Set());
  const [selectedSubLang, setSelectedSubLang] = useState<string>('ar');

  useEffect(() => {
    if (!activeAnalysis) return;
    setEditorSafe(settings.editorSafeDefault);
    setDualWriteLyrics(settings.dualWriteLyricsDefault);
    setSequentialNaming(settings.sequentialCarouselNaming);

    if (activeAnalysis.mediaType === 'carousel' && activeAnalysis.slides?.length) {
      setMode('carousel');
      setSelectedSlideIds(new Set(activeAnalysis.slides.map((s) => s.id)));
    } else if (activeAnalysis.mediaType === 'music') {
      setMode('audio');
      const preferredAudio =
        activeAnalysis.formats.find((f) => f.kind === 'audio' && f.recommended) ??
        activeAnalysis.formats.find((f) => f.kind === 'audio');
      setSelectedFormatId(preferredAudio?.id ?? '');
    } else {
      setMode('video');
      const preferredVideo =
        activeAnalysis.formats.find((f) => f.kind === 'video' && f.recommended) ??
        activeAnalysis.formats.find((f) => f.kind === 'video');
      setSelectedFormatId(preferredVideo?.id ?? '');
    }

    const preferredSub =
      activeAnalysis.mediaType === 'music'
        ? activeAnalysis.subtitles[0]
        : activeAnalysis.subtitles.find((s) => s.lang === settings.defaultSubtitleLang) ??
          activeAnalysis.subtitles[0];
    setSelectedSubLang(preferredSub?.lang ?? 'en');
  }, [
    activeAnalysis,
    settings.defaultSubtitleLang,
    settings.dualWriteLyricsDefault,
    settings.editorSafeDefault,
    settings.sequentialCarouselNaming,
  ]);

  const videoFormats = useMemo(
    () => (activeAnalysis?.formats ?? []).filter((f) => f.kind === 'video'),
    [activeAnalysis]
  );

  const audioFormats = useMemo(
    () => (activeAnalysis?.formats ?? []).filter((f) => f.kind === 'audio'),
    [activeAnalysis]
  );

  const visibleFormats = mode === 'audio' ? audioFormats : videoFormats;

  const activeSubtitle = useMemo(() => {
    if (!activeAnalysis?.subtitles.length) return null;
    return (
      activeAnalysis.subtitles.find((s) => s.lang === selectedSubLang) ??
      activeAnalysis.subtitles[0]
    );
  }, [activeAnalysis, selectedSubLang]);

  const cleanedLrcPreview = useMemo(() => {
    if (!activeSubtitle || !activeAnalysis) return '';
    return convertToCleanLrc(activeSubtitle.rawVtt, {
      title: activeAnalysis.title,
      artist: activeAnalysis.channel,
    });
  }, [activeAnalysis, activeSubtitle]);

  const cleanedSrtPreview = useMemo(() => {
    if (!activeSubtitle) return '';
    return convertToCleanSrt(activeSubtitle.rawVtt);
  }, [activeSubtitle]);

  const isCarousel = Boolean(activeAnalysis?.mediaType === 'carousel' && activeAnalysis.slides?.length);

  const totalSelectedBytes = useMemo(() => {
    if (!activeAnalysis) return 0;
    if (mode === 'carousel' && activeAnalysis.slides) {
      return activeAnalysis.slides
        .filter((s) => selectedSlideIds.has(s.id))
        .reduce((acc, s) => acc + s.estimatedBytes, 0);
    }
    if (mode === 'subtitle') return 42 * 1024;
    const fmt = activeAnalysis.formats.find((f) => f.id === selectedFormatId) ?? visibleFormats[0];
    return fmt?.estimatedBytes ?? 0;
  }, [activeAnalysis, mode, selectedFormatId, selectedSlideIds, visibleFormats]);

  const targetDirPreview = useMemo(() => {
    if (!activeAnalysis) return settings.downloadPath;
    const kind =
      mode === 'carousel' ? 'carousel' : mode === 'audio' || mode === 'subtitle' ? 'audio' : 'video';
    return buildTargetPath(settings.downloadPath, kind, settings.autoSubfolders);
  }, [activeAnalysis, mode, settings.autoSubfolders, settings.downloadPath]);

  const handleDragEnd = (_event: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 110 || info.velocity.y > 500) {
      closeShareSheet();
    }
  };

  const handleSwitchMode = (next: SheetMode) => {
    setMode(next);
    if (next === 'video') {
      const f = videoFormats.find((v) => v.recommended) ?? videoFormats[0];
      if (f) setSelectedFormatId(f.id);
    } else if (next === 'audio') {
      const f = audioFormats.find((a) => a.recommended) ?? audioFormats[0];
      if (f) setSelectedFormatId(f.id);
    }
  };

  const toggleSlide = (id: string) => {
    setSelectedSlideIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleConfirmDownload = async () => {
    if (!activeAnalysis) return;
    if (mode === 'carousel' && selectedSlideIds.size === 0) return;

    await startDownload({
      analysis: activeAnalysis,
      mode,
      formatId: selectedFormatId || visibleFormats[0]?.id,
      selectedSlideIds: mode === 'carousel' ? Array.from(selectedSlideIds) : undefined,
      subtitleLang: activeSubtitle?.lang,
      editorSafe,
      dualWriteLyrics,
      sequentialNaming,
      targetDirectory: settings.downloadPath,
    });
  };

  return (
    <AnimatePresence>
      {activeAnalysis && (
        <>
          {/* Backdrop dim (z-100) */}
          <motion.div
            key="share-sheet-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={closeShareSheet}
            className="fixed inset-0 z-[100]"
            style={{ backgroundColor: 'var(--scrim)' }}
          />

          {/* Floating Share Sheet (z-110) */}
          <motion.div
            key="share-sheet-panel"
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', stiffness: 380, damping: 34 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.45 }}
            onDragEnd={handleDragEnd}
            className="fixed bottom-0 inset-x-0 z-[110] mx-auto max-w-2xl rounded-t-3xl max-h-[88vh] flex flex-col overflow-hidden"
            style={{
              backgroundColor: 'var(--card)',
              borderTop: '1px solid var(--border-strong)',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="share-sheet-title"
          >
            {/* Grab Handle */}
            <div className="pt-3 pb-1.5 flex items-center justify-center shrink-0 cursor-grab active:cursor-grabbing">
              <div
                className="w-11 h-1.5 rounded-full"
                style={{ backgroundColor: 'var(--border-strong)' }}
              />
            </div>

            {/* Header */}
            <div className="px-5 pb-3.5 flex items-start gap-3 shrink-0">
              {activeAnalysis.thumbnailUrl ? (
                <img
                  src={activeAnalysis.thumbnailUrl}
                  alt={activeAnalysis.title}
                  className="w-[70px] h-[70px] rounded-2xl object-cover shrink-0"
                  style={{ border: '1px solid var(--border)' }}
                />
              ) : (
                <MediaThumb theme={activeAnalysis.thumbTheme} className="w-[70px] h-[70px]" />
              )}
              <div className="flex-1 min-w-0">
                <h2
                  id="share-sheet-title"
                  className="text-[15px] font-bold leading-snug line-clamp-2"
                  style={{ color: 'var(--text)' }}
                >
                  {activeAnalysis.title}
                </h2>
                <div
                  className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  <span dir="ltr">{activeAnalysis.channel}</span>
                  {activeAnalysis.durationSec > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span dir="ltr" className="tabular-nums font-mono-tech">
                        {formatDuration(activeAnalysis.durationSec)}
                      </span>
                    </>
                  )}
                  {activeAnalysis.removedTrackers.length > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span
                        className="font-semibold"
                        style={{ color: 'var(--success)' }}
                      >
                        {t.home.cleanedBadge} ({activeAnalysis.removedTrackers.length})
                      </span>
                    </>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={closeShareSheet}
                className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center shrink-0 cursor-pointer"
                style={{
                  color: 'var(--text-secondary)',
                  backgroundColor: 'var(--card-hover)',
                }}
                aria-label={t.dialogs.close}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Phase 1 Instant Loading Skeleton State */}
            {activeAnalysis.isLoading && (
              <div
                className="mx-5 mb-3 rounded-2xl p-4 space-y-3 shrink-0"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center gap-2.5">
                  <RefreshCw className="w-4 h-4 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                  <span className="text-[13px] font-bold" style={{ color: 'var(--text)' }}>
                    {isRTL ? 'جارٍ فحص الجودات المتاحة…' : 'Scanning available qualities…'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div className="h-14 rounded-xl animate-pulse" style={{ backgroundColor: 'var(--card-hover)' }} />
                  <div className="h-14 rounded-xl animate-pulse" style={{ backgroundColor: 'var(--card-hover)' }} />
                </div>
              </div>
            )}

            {/* Real Runtime Error Card (Zero Silent Fallbacks) */}
            {activeAnalysis.analysisError && (
              <div
                className="mx-5 mb-3 rounded-2xl p-3.5 space-y-3 shrink-0"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  border: '1px solid var(--danger)',
                }}
              >
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--danger)' }} />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-[12.5px] font-bold" style={{ color: 'var(--danger)' }}>
                      {isRTL ? 'فشل استخراج بيانات الرابط' : 'Failed to extract media info'}
                    </div>
                    <div
                      dir="ltr"
                      className="text-[11px] font-mono-tech break-words selectable-text"
                      style={{ color: 'var(--text)' }}
                    >
                      {activeAnalysis.analysisError}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => {
                      void analyzeAndOpenSheet(activeAnalysis.sourceUrl);
                    }}
                    className="flex-1 min-h-[40px] px-3 rounded-xl flex items-center justify-center gap-1.5 text-[12.5px] font-bold cursor-pointer disabled:opacity-50"
                    style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                  >
                    <RotateCcw className={`w-3.5 h-3.5 ${isAnalyzing ? 'animate-spin' : ''}`} />
                    <span>{isRTL ? 'إعادة المحاولة' : 'Retry'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={updatingEngine}
                    onClick={() => {
                      setUpdatingEngine(true);
                      void updateYtDlpEngine().finally(() => setUpdatingEngine(false));
                    }}
                    className="flex-1 min-h-[40px] px-3 rounded-xl flex items-center justify-center gap-1.5 text-[12.5px] font-semibold cursor-pointer disabled:opacity-50"
                    style={{
                      backgroundColor: 'var(--card)',
                      color: 'var(--text)',
                      border: '1px solid var(--border-strong)',
                    }}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${updatingEngine ? 'animate-spin' : ''}`} />
                    <span>{isRTL ? 'تحديث yt-dlp' : 'Update yt-dlp'}</span>
                  </button>
                </div>
              </div>
            )}

            {/* Duplicate Guard Warning */}
            {activeAnalysis.duplicateOfId && (
              <div
                className="mx-5 mb-3 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2 shrink-0"
                style={{
                  backgroundColor: 'var(--warning-soft)',
                  border: '1px solid var(--border-strong)',
                }}
              >
                <div className="flex items-center gap-2 text-[12.5px] font-medium" style={{ color: 'var(--accent)' }}>
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{t.shareSheet.duplicateTitle}</span>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    closeShareSheet();
                    setActiveTab('downloads');
                    showToast(t.toasts.duplicateOpened, 'accent');
                  }}
                  className="text-[12px] font-bold underline whitespace-nowrap shrink-0 cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  {t.shareSheet.openExisting}
                </button>
              </div>
            )}

            {/* Mode Tabs */}
            <div className="px-5 pb-3 shrink-0">
              <div
                className="grid gap-1 p-1 rounded-xl"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  gridTemplateColumns: isCarousel ? '1fr' : 'repeat(3, 1fr)',
                }}
                role="tablist"
              >
                {isCarousel ? (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={mode === 'carousel'}
                    className="min-h-[40px] rounded-lg text-[13px] font-bold"
                    style={{
                      backgroundColor: 'var(--accent)',
                      color: 'var(--accent-ink)',
                    }}
                  >
                    {t.shareSheet.modes.carousel(activeAnalysis.slides?.length ?? 0)}
                  </button>
                ) : (
                  (['video', 'audio', 'subtitle'] as const).map((tabKey) => {
                    const active = mode === tabKey;
                    return (
                      <button
                        key={tabKey}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => handleSwitchMode(tabKey)}
                        className="min-h-[40px] rounded-lg text-[13px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        style={{
                          backgroundColor: active ? 'var(--accent)' : 'transparent',
                          color: active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                        }}
                      >
                        {t.shareSheet.modes[tabKey]}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 overflow-y-auto no-scrollbar px-5 pb-4 space-y-4">
              {/* CAROUSEL CHECKLIST */}
              {mode === 'carousel' && activeAnalysis.slides && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {selectedSlideIds.size} / {activeAnalysis.slides.length}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (selectedSlideIds.size === activeAnalysis.slides?.length) {
                          setSelectedSlideIds(new Set());
                        } else {
                          setSelectedSlideIds(new Set(activeAnalysis.slides?.map((s) => s.id) ?? []));
                        }
                      }}
                      className="text-[12.5px] font-semibold cursor-pointer"
                      style={{ color: 'var(--accent)' }}
                    >
                      {selectedSlideIds.size === activeAnalysis.slides.length
                        ? t.shareSheet.deselectAll
                        : t.shareSheet.selectAll}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {activeAnalysis.slides.map((slide) => {
                      const checked = selectedSlideIds.has(slide.id);
                      return (
                        <button
                          key={slide.id}
                          type="button"
                          onClick={() => toggleSlide(slide.id)}
                          className="relative rounded-2xl p-2 text-start transition-colors cursor-pointer"
                          style={{
                            backgroundColor: checked ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                            border: `1.5px solid ${checked ? 'var(--accent)' : 'var(--border)'}`,
                          }}
                        >
                          <div className="relative">
                            <MediaThumb theme={slide.thumbTheme} className="w-full h-24 rounded-xl" />
                            <span
                              dir="ltr"
                              className="absolute top-1.5 start-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono-tech"
                              style={{ backgroundColor: 'rgba(0,0,0,0.68)', color: '#FAF6F0' }}
                            >
                              {String(slide.index).padStart(2, '0')}
                            </span>
                            <span
                              className="absolute top-1.5 end-1.5 w-6 h-6 rounded-full flex items-center justify-center"
                              style={{
                                backgroundColor: checked ? 'var(--accent)' : 'rgba(0,0,0,0.55)',
                                color: checked ? 'var(--accent-ink)' : '#FAF6F0',
                              }}
                            >
                              {checked ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : null}
                            </span>
                          </div>
                          <div className="mt-2 flex items-center justify-between gap-1 text-[11px]">
                            <span
                              className="flex items-center gap-1 font-medium"
                              style={{ color: 'var(--text)' }}
                            >
                              {slide.kind === 'video' ? (
                                <Film className="w-3 h-3" />
                              ) : (
                                <ImageIcon className="w-3 h-3" />
                              )}
                              <span>
                                {slide.kind === 'video'
                                  ? t.shareSheet.videoBadge
                                  : t.shareSheet.photoBadge}
                              </span>
                            </span>
                            <span
                              dir="ltr"
                              className="tabular-nums font-mono-tech text-[10.5px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              {formatBytes(slide.estimatedBytes)}
                            </span>
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Sequential naming toggle */}
                  <button
                    type="button"
                    onClick={() => setSequentialNaming((v) => !v)}
                    className="w-full min-h-[48px] rounded-xl px-3.5 py-2.5 flex items-center gap-3 text-start cursor-pointer"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {sequentialNaming ? (
                      <CheckSquare className="w-5 h-5 shrink-0" style={{ color: 'var(--accent)' }} />
                    ) : (
                      <Square className="w-5 h-5 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    )}
                    <span className="text-[12.5px] font-medium flex flex-wrap items-center gap-1.5" style={{ color: 'var(--text)' }}>
                      <span>{t.shareSheet.sequentialNaming}</span>
                      <span
                        dir="ltr"
                        className="font-mono-tech text-[11.5px]"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        (01.jpg, 02.mp4)
                      </span>
                    </span>
                  </button>
                </div>
              )}

              {/* VIDEO / AUDIO FORMAT CHIPS */}
              {(mode === 'video' || mode === 'audio') && (
                <div className="space-y-3">
                  <div className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                    {t.shareSheet.selectQuality}
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {visibleFormats.map((fmt) => {
                      const active = selectedFormatId === fmt.id;
                      return (
                        <button
                          key={fmt.id}
                          type="button"
                          onClick={() => setSelectedFormatId(fmt.id)}
                          className="rounded-xl p-3 text-start transition-colors cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                            border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                          }}
                        >
                          <div
                            dir="ltr"
                            className="text-[13.5px] font-bold tabular-nums"
                            style={{ color: active ? 'var(--accent)' : 'var(--text)' }}
                          >
                            {fmt.label}
                          </div>
                          <div
                            dir="ltr"
                            className="mt-1 text-[11px] font-mono-tech tabular-nums"
                            style={{ color: 'var(--text-secondary)' }}
                          >
                            {fmt.codec}
                          </div>
                          <div
                            dir="ltr"
                            className="mt-0.5 text-[11px] font-mono-tech tabular-nums"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {formatEstimatedSize(
                              fmt.sizeUnknown ? null : fmt.estimatedBytes,
                              fmt.isApproximateSize,
                              settings.language
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>

                  {/* Editor-Safe H.264 + AAC toggle for video */}
                  {mode === 'video' && (
                    <button
                      type="button"
                      onClick={() => setEditorSafe((v) => !v)}
                      className="w-full rounded-xl p-3.5 flex items-center justify-between gap-3 text-start cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        border: '1px solid var(--border)',
                      }}
                      aria-pressed={editorSafe}
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-semibold" style={{ color: 'var(--text)' }}>
                          {t.shareSheet.editorSafeToggle}
                        </div>
                        <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                          {t.shareSheet.editorSafeHint}
                        </div>
                      </div>
                      <span
                        className="w-11 h-6 rounded-full p-0.5 shrink-0 flex items-center transition-colors"
                        style={{
                          backgroundColor: editorSafe ? 'var(--accent)' : 'var(--border-strong)',
                          justifyContent: editorSafe ? 'flex-end' : 'flex-start',
                        }}
                      >
                        <span
                          className="w-5 h-5 rounded-full"
                          style={{ backgroundColor: editorSafe ? 'var(--accent-ink)' : '#FAF6F0' }}
                        />
                      </span>
                    </button>
                  )}

                  {/* Dual-Write MADA lyrics toggle for audio / music */}
                  {mode === 'audio' && (
                    <button
                      type="button"
                      onClick={() => setDualWriteLyrics((v) => !v)}
                      className="w-full rounded-xl p-3.5 flex items-center justify-between gap-3 text-start cursor-pointer"
                      style={{
                        backgroundColor: 'var(--accent-soft)',
                        border: '1px solid var(--border-strong)',
                      }}
                      aria-pressed={dualWriteLyrics}
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-bold" style={{ color: 'var(--accent)' }}>
                          {t.shareSheet.dualWriteTitle}
                        </div>
                        <div className="text-[11.5px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                          {t.shareSheet.dualWriteSub}
                        </div>
                      </div>
                      <span
                        className="w-11 h-6 rounded-full p-0.5 shrink-0 flex items-center"
                        style={{
                          backgroundColor: dualWriteLyrics ? 'var(--accent)' : 'var(--border-strong)',
                          justifyContent: dualWriteLyrics ? 'flex-end' : 'flex-start',
                        }}
                      >
                        <span
                          className="w-5 h-5 rounded-full"
                          style={{ backgroundColor: dualWriteLyrics ? 'var(--accent-ink)' : '#FAF6F0' }}
                        />
                      </span>
                    </button>
                  )}
                </div>
              )}

              {/* SUBTITLES & LIVE CLEANED .LRC PREVIEW */}
              {mode === 'subtitle' && (
                <div className="space-y-3">
                  {activeAnalysis.subtitles.length === 0 ? (
                    <div
                      className="rounded-xl p-4 text-center text-[13px]"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-muted)',
                      }}
                    >
                      {t.shareSheet.noCaptions}
                    </div>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {activeAnalysis.subtitles.map((sub) => {
                          const active = activeSubtitle?.lang === sub.lang;
                          return (
                            <button
                              key={sub.lang}
                              type="button"
                              onClick={() => setSelectedSubLang(sub.lang)}
                              className="min-h-[38px] px-3.5 rounded-xl text-[12.5px] font-semibold cursor-pointer"
                              style={{
                                backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                                color: active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                                border: active ? 'none' : '1px solid var(--border)',
                              }}
                            >
                              {sub.label}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => setDualWriteLyrics((v) => !v)}
                        className="w-full rounded-xl p-3 flex items-center justify-between gap-3 text-start cursor-pointer"
                        style={{
                          backgroundColor: 'var(--accent-soft)',
                          border: '1px solid var(--border-strong)',
                        }}
                        aria-pressed={dualWriteLyrics}
                      >
                        <div>
                          <div className="text-[12.5px] font-bold" style={{ color: 'var(--accent)' }}>
                            {t.shareSheet.dualWriteTitle}
                          </div>
                          <div className="text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                            {t.shareSheet.dualWriteSub}
                          </div>
                        </div>
                        <span
                          className="w-10 h-5 rounded-full p-0.5 shrink-0 flex items-center"
                          style={{
                            backgroundColor: dualWriteLyrics ? 'var(--accent)' : 'var(--border-strong)',
                            justifyContent: dualWriteLyrics ? 'flex-end' : 'flex-start',
                          }}
                        >
                          <span
                            className="w-4 h-4 rounded-full"
                            style={{ backgroundColor: dualWriteLyrics ? 'var(--accent-ink)' : '#FAF6F0' }}
                          />
                        </span>
                      </button>

                      <div
                        className="rounded-xl p-3.5"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <div className="text-[12px] font-semibold mb-2" style={{ color: 'var(--text-secondary)' }}>
                          {dualWriteLyrics ? t.shareSheet.lrcPreviewTitle : t.shareSheet.srtPreviewTitle}
                        </div>
                        <pre
                          dir="ltr"
                          className="text-[11.5px] leading-relaxed font-mono-tech whitespace-pre-wrap selectable-text overflow-x-auto no-scrollbar max-h-40"
                          style={{ color: 'var(--text)' }}
                        >
                          {dualWriteLyrics ? cleanedLrcPreview : cleanedSrtPreview}
                        </pre>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Live LRC preview inside Music mode too */}
              {mode === 'audio' && activeAnalysis.hasLyrics && activeSubtitle && (
                <div
                  className="rounded-xl p-3.5"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <div className="flex items-center justify-between gap-2 mb-2">
                    <span className="text-[12px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                      {t.shareSheet.lrcPreviewTitle}
                    </span>
                    <span
                      dir="ltr"
                      className="text-[10.5px] font-mono-tech font-semibold"
                      style={{ color: 'var(--accent)' }}
                    >
                      LRC + USLT
                    </span>
                  </div>
                  <pre
                    dir="ltr"
                    className="text-[11px] leading-relaxed font-mono-tech whitespace-pre-wrap max-h-28 overflow-y-auto no-scrollbar"
                    style={{ color: 'var(--text)' }}
                  >
                    {cleanedLrcPreview}
                  </pre>
                </div>
              )}

              {/* Target Folder Preview */}
              <div
                className="rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                }}
              >
                <div className="flex items-center gap-2 min-w-0">
                  <FolderOpen className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                  <span
                    dir="ltr"
                    className="text-[11.5px] font-mono-tech truncate"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {targetDirPreview}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => openDialog({ type: 'dirPicker' })}
                  className="text-[12px] font-bold whitespace-nowrap shrink-0 cursor-pointer"
                  style={{ color: 'var(--accent)' }}
                >
                  [{t.shareSheet.changeFolder}]
                </button>
              </div>
            </div>

            {/* Pinned Primary CTA (#E5BC8A solid sand with #1A140F espresso ink) */}
            <div
              className="px-5 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] shrink-0"
              style={{
                borderTop: '1px solid var(--border)',
                backgroundColor: 'var(--card)',
              }}
            >
              <button
                type="button"
                disabled={
                  Boolean(activeAnalysis.isLoading) ||
                  Boolean(activeAnalysis.analysisError) ||
                  (mode === 'carousel'
                    ? selectedSlideIds.size === 0
                    : activeAnalysis.formats.length === 0)
                }
                onClick={handleConfirmDownload}
                className="w-full min-h-[52px] rounded-2xl px-4 flex items-center justify-center gap-2.5 text-[15px] font-bold transition-transform active:scale-[0.985] disabled:opacity-45 cursor-pointer"
                style={{
                  backgroundColor: '#E5BC8A',
                  color: '#1A140F',
                }}
              >
                <Download className="w-5 h-5" />
                <span>
                  {activeAnalysis.isLoading
                    ? isRTL
                      ? 'جارٍ التحضير…'
                      : 'Preparing…'
                    : mode === 'carousel'
                    ? t.shareSheet.downloadSlides(selectedSlideIds.size)
                    : t.shareSheet.downloadNow}
                </span>
                {!activeAnalysis.isLoading && !activeAnalysis.analysisError && (
                  <span dir="ltr" className="text-[12.5px] font-mono-tech tabular-nums opacity-80">
                    ·{' '}
                    {totalSelectedBytes > 0
                      ? formatEstimatedSize(
                          totalSelectedBytes,
                          activeAnalysis.formats.find((f) => f.id === selectedFormatId)?.isApproximateSize,
                          settings.language
                        )
                      : isRTL
                      ? 'يُحسب أثناء التحميل'
                      : 'Calculating'}
                  </span>
                )}
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
