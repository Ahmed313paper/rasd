import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Film,
  Images,
  Music2,
  PlaySquare,
  Search,
  Smartphone,
  X,
} from 'lucide-react';
import { MediaThumb } from '../components/MediaThumb';
import { RasidLogoMark } from '../components/RasidIcons';
import { UpdateBanner } from '../components/UpdateBanner';
import { readClipboardText } from '../native/rasidBridge';
import { useRasidStore } from '../store/useRasidStore';
import { extractUrlFromClipboardText } from '../utils/formatMetadata';
import { sanitizeLink } from '../utils/linkSanitizer';
import { formatBytes } from '../utils/selectionLogic';

export const HomeScreen: React.FC = () => {
  const {
    t,
    isRTL,
    isNative,
    isStandalone,
    isAnalyzing,
    analyzeAndOpenSheet,
    openDemoSheet,
    downloads,
    openCompletedMedia,
    setActiveTab,
    openDialog,
    showToast,
  } = useRasidStore();

  const [urlInput, setUrlInput] = useState('');
  const [detectedClipboardUrl, setDetectedClipboardUrl] = useState<string | null>(null);
  const lastSeenClipboardRef = useRef<string>('');

  // Subtle onResume clipboard URL detection chip
  useEffect(() => {
    let removeStateListener: (() => void) | null = null;

    const checkClipboard = async () => {
      try {
        const text = await readClipboardText();
        const extracted = extractUrlFromClipboardText(text);
        if (!extracted) return;
        const sanitized = sanitizeLink(extracted);
        if (
          sanitized.isValid &&
          sanitized.cleanUrl !== lastSeenClipboardRef.current &&
          sanitized.cleanUrl !== urlInput.trim()
        ) {
          lastSeenClipboardRef.current = sanitized.cleanUrl;
          setDetectedClipboardUrl(sanitized.cleanUrl);
        }
      } catch {
        // ignore clipboard permission errors
      }
    };

    if (isNative) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive) void checkClipboard();
      })
        .then((h) => {
          removeStateListener = () => void h.remove();
        })
        .catch(() => {});
    }

    return () => {
      removeStateListener?.();
    };
  }, [isNative, urlInput]);

  const liveSanitize = useMemo(() => {
    if (!urlInput.trim()) return null;
    return sanitizeLink(urlInput);
  }, [urlInput]);

  const lastCompleted = useMemo(
    () =>
      downloads
        .filter((d) => d.status === 'completed')
        .sort((a, b) => (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt))[0] ?? null,
    [downloads]
  );

  const handlePaste = async () => {
    try {
      const text = await readClipboardText();
      const extracted = extractUrlFromClipboardText(text) ?? text?.trim() ?? '';
      if (extracted) {
        const sanitized = sanitizeLink(extracted);
        setUrlInput(sanitized.isValid ? sanitized.cleanUrl : extracted);
        setDetectedClipboardUrl(null);
        showToast(t.toasts.pasted, 'neutral');
      } else {
        showToast(t.toasts.pasteFailed, 'danger');
      }
    } catch {
      showToast(t.toasts.pasteFailed, 'danger');
    }
  };

  const handleAnalyze = async () => {
    if (!urlInput.trim() || isAnalyzing) return;
    await analyzeAndOpenSheet(urlInput);
  };

  const ChevronIcon = isRTL ? ArrowLeft : ArrowRight;

  return (
    <div className="relative min-h-full rasid-grid-bg">
      <div className="mx-auto max-w-2xl px-4 pt-6 pb-8 space-y-6">
        {/* Top Dismissible Update Banner (when a newer GitHub Release exists) */}
        <UpdateBanner />

        {/* Compact Smart Web Download Banner (Web preview mode only) */}
        {!isNative && !isStandalone && (
          <button
            type="button"
            onClick={() => openDialog({ type: 'apk' })}
            className="w-full rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-start cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center gap-3 min-w-0">
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
              >
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[13px] font-semibold truncate" style={{ color: 'var(--text)' }}>
                  {t.home.webBannerTitle}
                </div>
                <div className="text-[11.5px] truncate" style={{ color: 'var(--text-muted)' }}>
                  {t.home.webBannerSub}
                </div>
              </div>
            </div>
            <span
              className="text-[12px] font-bold whitespace-nowrap shrink-0 flex items-center gap-1"
              style={{ color: 'var(--accent)' }}
            >
              <span dir="ltr" className="hidden sm:inline font-mono-tech">GitHub Releases</span>
              <span className="sm:hidden">{t.home.getApp}</span>
              <ChevronIcon className="w-3.5 h-3.5" />
            </span>
          </button>
        )}

        {/* Centerpiece Radar Icon & Hero Title */}
        <section className="pt-4 pb-1 flex flex-col items-center text-center">
          <div className="relative w-28 h-28 flex items-center justify-center mb-5">
            {/* Ambient static architectural radar rings */}
            <span
              className="absolute inset-0 rounded-full pointer-events-none"
              style={{ border: '1px solid var(--border)' }}
              aria-hidden="true"
            />
            <span
              className="absolute inset-3 rounded-full pointer-events-none"
              style={{ border: '1px solid var(--border-strong)' }}
              aria-hidden="true"
            />

            {/* Concentric pulsing rings active while analyzing */}
            {isAnalyzing && (
              <>
                <span
                  className="radar-ring absolute inset-2 rounded-full pointer-events-none"
                  style={{ border: '1.5px solid var(--accent)' }}
                  aria-hidden="true"
                />
                <span
                  className="radar-ring radar-ring-delayed-1 absolute inset-2 rounded-full pointer-events-none"
                  style={{ border: '1.5px solid var(--accent)' }}
                  aria-hidden="true"
                />
                <span
                  className="radar-ring radar-ring-delayed-2 absolute inset-2 rounded-full pointer-events-none"
                  style={{ border: '1px solid var(--accent-highlight)' }}
                  aria-hidden="true"
                />
              </>
            )}

            <div
              className="relative z-10 w-20 h-20 rounded-[24px] flex items-center justify-center"
              style={{
                backgroundColor: '#E5BC8A',
              }}
            >
              <RasidLogoMark className="w-13 h-13" color="#FFFFFF" accentOpacity={0.85} />
            </div>
          </div>

          <h1
            className="text-[26px] sm:text-[32px] font-bold tracking-tight leading-tight max-w-lg"
            style={{ color: 'var(--text)', textWrap: 'balance' }}
          >
            {t.home.heroTitle}
          </h1>
          <p
            className="mt-2.5 text-[14px] leading-relaxed max-w-md"
            style={{ color: 'var(--text-secondary)' }}
          >
            {t.home.heroSubtitle}
          </p>
        </section>

        {/* Smart Link Input (NO <form> tag — type="search" + autocomplete="off" + inputMode="url") */}
        <section className="space-y-3">
          <div
            className="rounded-2xl p-2 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
            style={{
              backgroundColor: 'var(--card)',
              border: '1px solid var(--border-strong)',
              boxShadow: 'var(--shadow-card)',
            }}
          >
            <div className="flex items-center gap-2 flex-1 min-w-0 px-2">
              <Search
                className="w-4 h-4 shrink-0"
                style={{ color: 'var(--text-muted)' }}
                aria-hidden="true"
              />
              <input
                type="search"
                dir={urlInput.trim() ? 'ltr' : isRTL ? 'rtl' : 'ltr'}
                inputMode="url"
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onContextMenu={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAnalyze();
                  }
                }}
                placeholder={t.home.inputPlaceholder}
                aria-label={t.home.inputPlaceholder}
                className="w-full min-h-[44px] bg-transparent text-[13.5px] text-start font-mono-tech outline-none placeholder:opacity-55 placeholder:font-sans"
                style={{ color: 'var(--text)' }}
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handlePaste}
                className="flex-1 sm:flex-none min-h-[44px] px-3.5 rounded-xl flex items-center justify-center gap-1.5 text-[13px] font-semibold cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--card-hover)',
                  color: 'var(--text)',
                  border: '1px solid var(--border)',
                }}
              >
                <ClipboardPaste className="w-4 h-4" />
                <span>{t.home.paste}</span>
              </button>

              <button
                type="button"
                onClick={handleAnalyze}
                disabled={!urlInput.trim() || isAnalyzing}
                className="flex-1 sm:flex-none min-h-[44px] px-5 rounded-xl flex items-center justify-center gap-1.5 text-[13.5px] font-bold transition-transform active:scale-[0.98] disabled:opacity-45 cursor-pointer"
                style={{
                  backgroundColor: '#E5BC8A',
                  color: '#1A140F',
                }}
              >
                <span>{isAnalyzing ? t.home.analyzing : t.home.analyze}</span>
              </button>
            </div>
          </div>

          {/* Subtle Clipboard Auto-Detected URL Chip */}
          {detectedClipboardUrl && (
            <div
              className="rounded-xl px-3 py-2 flex items-center justify-between gap-2 text-[12px]"
              style={{
                backgroundColor: 'var(--accent-soft)',
                border: '1px solid var(--accent)',
              }}
            >
              <button
                type="button"
                onClick={() => {
                  const target = detectedClipboardUrl;
                  setUrlInput(target);
                  setDetectedClipboardUrl(null);
                  void analyzeAndOpenSheet(target);
                }}
                className="flex-1 min-w-0 flex items-center gap-2 text-start cursor-pointer"
              >
                <ClipboardPaste className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="font-bold shrink-0" style={{ color: 'var(--accent)' }}>
                  {isRTL ? 'رصد الرابط المنسوخ؟' : 'Analyze copied link?'}
                </span>
                <span
                  dir="ltr"
                  className="font-mono-tech text-[11px] truncate"
                  style={{ color: 'var(--text-secondary)' }}
                >
                  {detectedClipboardUrl}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setDetectedClipboardUrl(null)}
                className="p-1 rounded-lg cursor-pointer"
                style={{ color: 'var(--text-muted)' }}
                aria-label={t.dialogs.close}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Automatic Link Sanitizer live feedback */}
          {liveSanitize && liveSanitize.isValid && (
            <div
              className="rounded-xl px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]"
              style={{
                backgroundColor: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              <div className="flex items-center gap-2 min-w-0">
                <CheckCircle2
                  className="w-4 h-4 shrink-0"
                  style={{ color: 'var(--success)' }}
                />
                <span className="font-semibold" style={{ color: 'var(--success)' }}>
                  {t.home.cleanedBadge}
                </span>
                {liveSanitize.removedTrackers.length > 0 && (
                  <span style={{ color: 'var(--text-secondary)' }}>
                    · {t.home.trackersRemoved(liveSanitize.removedTrackers.length)}
                  </span>
                )}
              </div>
              <span
                dir="ltr"
                className="text-[11px] font-mono-tech truncate max-w-[260px]"
                style={{ color: 'var(--text-muted)' }}
              >
                {liveSanitize.cleanUrl}
              </span>
            </div>
          )}

          {/* Format pills row */}
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {[
              { label: 'YouTube / Shorts', Icon: PlaySquare },
              { label: 'Reels', Icon: Film },
              { label: 'Carousel', Icon: Images },
            ].map(({ label, Icon }) => (
              <span
                key={label}
                dir="ltr"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[12px] font-medium"
                style={{
                  backgroundColor: 'var(--card)',
                  color: 'var(--text-secondary)',
                  border: '1px solid var(--border)',
                }}
              >
                <Icon className="w-3.5 h-3.5" style={{ color: 'var(--accent)' }} />
                <span>{label}</span>
              </span>
            ))}
          </div>
        </section>

        {/* Preview-Only Demo Bar (explicitly labeled for web preview testing) */}
        {!isNative && (
          <section
            className="rounded-3xl p-4 space-y-3"
            style={{
              backgroundColor: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className="px-2.5 py-0.5 rounded-full text-[11px] font-bold whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                >
                  {t.home.demoLabel}
                </span>
                <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                  {t.home.demoHint}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => openDemoSheet('youtube')}
                className="min-h-[48px] rounded-xl px-3.5 py-2.5 flex items-center gap-2.5 text-start cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                }}
              >
                <PlaySquare className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                <span dir="ltr" className="text-[13px] font-semibold truncate">
                  {t.home.demoYoutube}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openDemoSheet('reel')}
                className="min-h-[48px] rounded-xl px-3.5 py-2.5 flex items-center gap-2.5 text-start cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                }}
              >
                <Film className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                <span dir="ltr" className="text-[13px] font-semibold truncate">
                  {t.home.demoReel}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openDemoSheet('carousel')}
                className="min-h-[48px] rounded-xl px-3.5 py-2.5 flex items-center gap-2.5 text-start cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                }}
              >
                <Images className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="text-[13px] font-semibold truncate">
                  {t.home.demoCarousel}
                </span>
              </button>

              <button
                type="button"
                onClick={() => openDemoSheet('music')}
                className="min-h-[48px] rounded-xl px-3.5 py-2.5 flex items-center gap-2.5 text-start cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                }}
              >
                <Music2 className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
                <span className="text-[13px] font-semibold truncate">
                  {t.home.demoMusic}
                </span>
              </button>
            </div>
          </section>
        )}

        {/* Last Completed Compact Card */}
        {lastCompleted && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[12.5px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                {t.home.lastCompleted}
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('downloads')}
                className="text-[12px] font-semibold cursor-pointer"
                style={{ color: 'var(--accent)' }}
              >
                {t.home.viewAll}
              </button>
            </div>

            <div
              role="button"
              tabIndex={0}
              onClick={() => void openCompletedMedia(lastCompleted)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  void openCompletedMedia(lastCompleted);
                }
              }}
              className="rounded-2xl p-3.5 flex items-center gap-3 cursor-pointer active:opacity-90 transition-opacity"
              style={{
                backgroundColor: 'var(--card)',
                border: '1px solid var(--border)',
              }}
            >
              {lastCompleted.thumbnailUrl ? (
                <img
                  src={lastCompleted.thumbnailUrl}
                  alt={lastCompleted.title}
                  className="w-14 h-14 rounded-xl object-cover shrink-0"
                  style={{ border: '1px solid var(--border)' }}
                />
              ) : (
                <MediaThumb theme={lastCompleted.thumbTheme} className="w-14 h-14" compact />
              )}
              <div className="flex-1 min-w-0">
                <div
                  className="text-[13.5px] font-semibold truncate"
                  style={{ color: 'var(--text)' }}
                >
                  {lastCompleted.title}
                </div>
                <div
                  dir="ltr"
                  className="mt-1 flex items-center gap-1.5 text-[11px] font-mono-tech tabular-nums whitespace-nowrap overflow-hidden"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span className="shrink-0">{lastCompleted.formatLabel}</span>
                  <span className="shrink-0">·</span>
                  <span className="truncate">{formatBytes(lastCompleted.totalBytes)}</span>
                </div>
              </div>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void openCompletedMedia(lastCompleted);
                }}
                className="min-h-[40px] px-3 rounded-xl flex items-center gap-1.5 text-[12px] font-bold shrink-0 cursor-pointer"
                style={{
                  backgroundColor: 'var(--accent-soft)',
                  color: 'var(--accent)',
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t.home.openInMada}</span>
              </button>
            </div>
          </section>
        )}

      </div>
    </div>
  );
};
