import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Images,
  Music2,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type { Translations } from '../i18n/translations';
import type { DownloadItem } from '../types/rasid';
import {
  formatCompactProgress,
  formatEta,
  formatSpeed,
  resolveCardMediaStyle,
} from '../utils/selectionLogic';
import { MediaThumb } from './MediaThumb';
import { PixelDissolveBar } from './PixelDissolveBar';

interface DownloadCardProps {
  item: DownloadItem;
  t: Translations;
  isSelected: boolean;
  isMultiSelect: boolean;
  onEnterMultiSelect: (id: string) => void;
  onToggleSelect: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onCancel: (id: string) => void;
  onOpenMada: (path: string) => void;
  onOpenItem?: (item: DownloadItem) => void;
}

const LONG_PRESS_MS = 420;
const MOVE_CANCEL_PX = 10;

export const DownloadCard = React.memo<DownloadCardProps>(
  ({
    item,
    t,
    isSelected,
    isMultiSelect,
    onEnterMultiSelect,
    onToggleSelect,
    onPause,
    onResume,
    onCancel,
    onOpenMada,
    onOpenItem,
  }) => {
    const timerRef = useRef<number | null>(null);
    const startPtRef = useRef<{ x: number; y: number } | null>(null);
    const longPressedRef = useRef(false);
    const [imgError, setImgError] = useState(false);

    useEffect(() => {
      setImgError(false);
    }, [item.thumbnailUrl]);

    const clearPress = useCallback(() => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      startPtRef.current = null;
    }, []);

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLElement>) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;

        longPressedRef.current = false;
        if (isMultiSelect) return;

        startPtRef.current = { x: e.clientX, y: e.clientY };
        timerRef.current = window.setTimeout(() => {
          longPressedRef.current = true;
          onEnterMultiSelect(item.id);
          clearPress();
        }, LONG_PRESS_MS);
      },
      [clearPress, isMultiSelect, item.id, onEnterMultiSelect]
    );

    const handlePointerMove = useCallback(
      (e: React.PointerEvent<HTMLElement>) => {
        if (!startPtRef.current) return;
        const dx = Math.abs(e.clientX - startPtRef.current.x);
        const dy = Math.abs(e.clientY - startPtRef.current.y);
        if (dx > MOVE_CANCEL_PX || dy > MOVE_CANCEL_PX) {
          clearPress();
        }
      },
      [clearPress]
    );

    const handleClick = useCallback(
      (e: React.MouseEvent<HTMLElement>) => {
        const target = e.target as HTMLElement;
        if (target.closest('button')) return;

        if (longPressedRef.current) {
          longPressedRef.current = false;
          return;
        }
        if (isMultiSelect) {
          onToggleSelect(item.id);
        } else if (item.status === 'completed') {
          if (onOpenItem) {
            onOpenItem(item);
          } else {
            onOpenMada(item.filePath);
          }
        }
      },
      [isMultiSelect, item, onOpenItem, onOpenMada, onToggleSelect]
    );

    const isMuxing = item.status === 'muxing';
    const isActive = item.status === 'downloading' || item.status === 'queued';
    const isCompleted = item.status === 'completed';
    const isPaused = item.status === 'paused';
    const isFailed = item.status === 'failed';

    const lang: 'ar' | 'en' = t.appName === 'راصد' ? 'ar' : 'en';
    const mediaStyle = resolveCardMediaStyle(item, lang);
    const hasRealThumb = Boolean(item.thumbnailUrl && !imgError);

    const statusColor = isCompleted
      ? 'var(--success)'
      : isFailed
      ? 'var(--danger)'
      : isPaused
      ? 'var(--text-muted)'
      : 'var(--accent)';

    const statusLabel = t.downloads.status[item.status];
    const pctInt = Math.max(0, Math.min(100, Math.round(item.progress)));
    const statusWithPct =
      item.status === 'downloading' || item.status === 'muxing'
        ? `${statusLabel} · ${pctInt}%`
        : statusLabel;

    const cleanChannel =
      item.channel && item.channel.trim().toLowerCase() !== item.platform.toLowerCase()
        ? item.channel.trim()
        : item.platform;

    const pillStyle: React.CSSProperties =
      mediaStyle.accentTone === 'audio'
        ? {
            backgroundColor: 'rgba(94, 178, 166, 0.14)',
            color: '#7DD3C6',
            border: '1px solid rgba(94, 178, 166, 0.34)',
          }
        : mediaStyle.accentTone === 'image'
        ? {
            backgroundColor: 'rgba(180, 152, 226, 0.14)',
            color: '#D4BFFF',
            border: '1px solid rgba(180, 152, 226, 0.32)',
          }
        : {
            backgroundColor: 'var(--accent-soft)',
            color: 'var(--accent)',
            border: '1px solid rgba(229, 188, 138, 0.34)',
          };

    const thumbBoxClass =
      mediaStyle.shape === 'landscape'
        ? 'w-[84px] h-[50px] rounded-xl'
        : 'w-[56px] h-[56px] rounded-xl';

    const fallbackTheme =
      item.kind === 'audio'
        ? 'music'
        : item.kind === 'image'
        ? 'carousel'
        : item.thumbTheme;

    const progressSummary = formatCompactProgress(item.downloadedBytes, item.totalBytes);
    const showSpeed = item.status === 'downloading' && item.speedBps > 0;
    const speedEtaText = showSpeed
      ? item.etaSec > 0
        ? `${formatSpeed(item.speedBps)} · ${formatEta(item.etaSec)}`
        : formatSpeed(item.speedBps)
      : null;

    return (
      <article
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={clearPress}
        onPointerCancel={clearPress}
        onPointerLeave={clearPress}
        onContextMenu={(e) => {
          e.preventDefault();
          if (!isMultiSelect) onEnterMultiSelect(item.id);
        }}
        onClick={handleClick}
        data-testid={`download-card-${item.id}`}
        data-status={item.status}
        data-selected={isSelected ? 'true' : 'false'}
        className={`relative rounded-2xl p-3.5 transition-colors duration-150 select-none ${
          isCompleted && !isMultiSelect ? 'cursor-pointer active:opacity-90' : ''
        }`}
        style={{
          backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--card)',
          border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
          boxShadow: 'var(--shadow-card)',
        }}
      >
        {/* Header: Thumbnail + Title + Single concise subtitle row */}
        <div className="flex items-start gap-3">
          <div className="relative shrink-0">
            {hasRealThumb ? (
              <div
                className={`relative overflow-hidden ${thumbBoxClass}`}
                style={{
                  backgroundColor: 'var(--bg-elevated)',
                  border: '1px solid var(--border)',
                }}
              >
                <img
                  src={item.thumbnailUrl}
                  alt={item.title}
                  loading="lazy"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover"
                />
                {/* Subtle corner kind badge over real artwork */}
                <span
                  className="absolute bottom-1 end-1 w-5 h-5 rounded-md flex items-center justify-center"
                  style={{
                    backgroundColor: 'rgba(14, 13, 11, 0.78)',
                    color: mediaStyle.accentTone === 'audio' ? '#7DD3C6' : '#E5BC8A',
                  }}
                  aria-hidden="true"
                >
                  {item.kind === 'audio' ? (
                    <Music2 className="w-3 h-3" />
                  ) : item.kind === 'image' ? (
                    <Images className="w-3 h-3" />
                  ) : (
                    <Play className="w-2.5 h-2.5 fill-current" />
                  )}
                </span>
              </div>
            ) : (
              <MediaThumb theme={fallbackTheme} className={thumbBoxClass} compact />
            )}

            {isMultiSelect && (
              <span
                className="absolute -top-1.5 -end-1.5 w-6 h-6 rounded-full flex items-center justify-center border-2"
                style={{
                  backgroundColor: isSelected ? 'var(--accent)' : 'var(--card)',
                  borderColor: isSelected ? 'var(--accent)' : 'var(--border-strong)',
                  color: 'var(--accent-ink)',
                }}
                aria-hidden="true"
              >
                {isSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
              </span>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <h3
                className="text-[13.5px] font-semibold leading-snug line-clamp-2 text-start"
                style={{ color: 'var(--text)' }}
              >
                {item.title}
              </h3>

              {!isMultiSelect && (
                <button
                  type="button"
                  onClick={() => onEnterMultiSelect(item.id)}
                  className="sr-only focus:not-sr-only px-2 py-1 text-[11px] rounded-md"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-ink)' }}
                >
                  Select {item.title}
                </button>
              )}
            </div>

            {/* Single concise subtitle row: [Kind/Quality pill] · [Channel] */}
            <div className="mt-1.5 flex items-center gap-1.5 min-w-0">
              <span
                className="px-2 py-0.5 rounded-md text-[10.5px] font-bold whitespace-nowrap shrink-0 leading-tight"
                style={pillStyle}
              >
                {mediaStyle.pillText}
              </span>
              {item.subtitleFormat && (
                <span
                  dir="ltr"
                  className="px-1.5 py-0.5 rounded-md text-[10px] font-mono-tech font-semibold whitespace-nowrap shrink-0"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--accent)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {item.subtitleFormat}
                </span>
              )}
              <span aria-hidden="true" className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                ·
              </span>
              <span
                className="text-[11.5px] truncate min-w-0"
                style={{ color: 'var(--text-secondary)' }}
              >
                {cleanChannel}
              </span>
            </div>
          </div>
        </div>

        {/* Sleek Progress Bar */}
        <div className="mt-2.5">
          <PixelDissolveBar
            progress={item.progress}
            status={item.status}
            justCompletedAt={item.justCompletedAt}
          />
        </div>

        {/* Telemetry Row: single-line, zero wrapping */}
        <div className="mt-2 flex items-center justify-between gap-2 text-[11px] font-mono-tech tabular-nums">
          <span
            dir="ltr"
            className="whitespace-nowrap shrink-0"
            style={{ color: 'var(--text-secondary)' }}
          >
            {progressSummary}
          </span>

          {speedEtaText ? (
            <span
              dir="ltr"
              className="whitespace-nowrap shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              {speedEtaText}
            </span>
          ) : isMuxing ? (
            <span
              className="text-[11px] whitespace-nowrap shrink-0"
              style={{ color: 'var(--text-muted)' }}
            >
              {t.downloads.muxingLockedHint}
            </span>
          ) : null}
        </div>

        {/* Explicit error box when download fails */}
        {isFailed && item.errorMessage && (
          <div
            dir="ltr"
            className="mt-2 rounded-xl px-2.5 py-2 text-[11px] font-mono-tech break-words selectable-text"
            style={{
              backgroundColor: 'var(--danger-soft)',
              color: 'var(--danger)',
              border: '1px solid var(--danger)',
            }}
          >
            {item.errorMessage}
          </div>
        )}

        {/* Footer / Controls Row */}
        {!isMultiSelect && (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <span
              className="text-[11.5px] font-semibold whitespace-nowrap shrink-0 tabular-nums"
              style={{ color: statusColor }}
            >
              {statusWithPct}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {isCompleted && item.kind === 'audio' && (
                <button
                  type="button"
                  onClick={() => onOpenMada(item.filePath)}
                  className="min-h-[34px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--accent-soft)',
                    color: 'var(--accent)',
                  }}
                  aria-label={`${t.home.openInMada}: ${item.title}`}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{t.downloads.openMada}</span>
                </button>
              )}

              {(isActive || isMuxing) && (
                <button
                  type="button"
                  onClick={() => onPause(item.id)}
                  disabled={isMuxing}
                  className="min-h-[34px] px-2.5 rounded-lg flex items-center gap-1.5 text-[11.5px] font-semibold transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--card-hover)',
                    color: 'var(--text)',
                    border: '1px solid var(--border)',
                  }}
                  aria-label={`${t.downloads.pause}: ${item.title}`}
                  title={isMuxing ? t.downloads.muxingLockedHint : t.downloads.pause}
                >
                  <Pause className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'إيقاف مؤقت' : t.downloads.pause}</span>
                </button>
              )}

              {(isPaused || isFailed) && (
                <button
                  type="button"
                  onClick={() => onResume(item.id)}
                  className="min-h-[34px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-semibold cursor-pointer transition-colors whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-ink)',
                  }}
                  aria-label={`${isFailed ? t.downloads.retry : t.downloads.resume}: ${item.title}`}
                >
                  {isFailed ? (
                    <RotateCcw className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5 fill-current" />
                  )}
                  <span>{isFailed ? t.downloads.retry : t.downloads.resume}</span>
                </button>
              )}

              {!isCompleted && (
                <button
                  type="button"
                  onClick={() => onCancel(item.id)}
                  className="min-h-[34px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--danger-soft)',
                    color: 'var(--danger)',
                  }}
                  aria-label={`${t.downloads.cancel}: ${item.title}`}
                >
                  <X className="w-3.5 h-3.5" />
                  <span>{t.downloads.cancel}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  }
);

DownloadCard.displayName = 'DownloadCard';
