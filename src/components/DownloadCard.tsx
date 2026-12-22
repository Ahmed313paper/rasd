import React, { useCallback, useRef } from 'react';
import {
  Check,
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  X,
} from 'lucide-react';
import type { Translations } from '../i18n/translations';
import type { DownloadItem } from '../types/rasid';
import { formatBytes, formatEta, formatSpeed } from '../utils/selectionLogic';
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
  }) => {
    const timerRef = useRef<number | null>(null);
    const startPtRef = useRef<{ x: number; y: number } | null>(null);
    const longPressedRef = useRef(false);

    const clearPress = useCallback(() => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      startPtRef.current = null;
    }, []);

    const handlePointerDown = useCallback(
      (e: React.PointerEvent<HTMLElement>) => {
        // Ignore right-clicks or taps directly on nested action buttons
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
        }
      },
      [isMultiSelect, item.id, onToggleSelect]
    );

    const isMuxing = item.status === 'muxing';
    const isActive = item.status === 'downloading' || item.status === 'queued';
    const isCompleted = item.status === 'completed';
    const isPaused = item.status === 'paused';
    const isFailed = item.status === 'failed';

    const statusColor = isCompleted
      ? 'var(--success)'
      : isFailed
      ? 'var(--danger)'
      : isPaused
      ? 'var(--text-muted)'
      : 'var(--accent)';

    const statusLabel = t.downloads.status[item.status];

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
        className="relative rounded-2xl p-3.5 transition-colors duration-150 select-none"
        style={{
          backgroundColor: isSelected ? 'var(--accent-soft)' : 'var(--card)',
          border: `1px solid ${isSelected ? 'var(--accent)' : 'var(--border)'}`,
          boxShadow: 'var(--shadow-card)',
        }}
      >
        <div className="flex items-start gap-3">
          {/* Thumbnail with optional selection check overlay */}
          <div className="relative shrink-0">
            <MediaThumb theme={item.thumbTheme} className="w-[62px] h-[62px]" compact />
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

          {/* Info Column */}
          <div className="flex-1 min-w-0">
            <div className="flex items-start justify-between gap-2">
              <h3
                className="text-[14px] font-semibold leading-snug line-clamp-2"
                style={{ color: 'var(--text)' }}
              >
                {item.title}
              </h3>

              {/* Compact inline selection trigger when not in selection mode (accessible) */}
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

            {/* Clean unboxed metadata row */}
            <div
              className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <span className="capitalize">{item.platform}</span>
              <span aria-hidden="true">·</span>
              <span dir="ltr" className="tabular-nums font-mono-tech text-[11px]">
                {item.formatLabel}
              </span>
              {item.subtitleFormat && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    dir="ltr"
                    className="font-mono-tech text-[11px] font-medium"
                    style={{ color: 'var(--accent)' }}
                  >
                    {item.subtitleFormat}
                  </span>
                </>
              )}
            </div>

            {/* Status & Real-time telemetry row */}
            <div className="mt-2.5 flex items-center justify-between gap-2 text-[11.5px]">
              <span className="font-semibold" style={{ color: statusColor }}>
                {statusLabel}
              </span>

              <div
                dir="ltr"
                className="flex items-center gap-2 tabular-nums font-mono-tech text-[11px]"
                style={{ color: 'var(--text-muted)' }}
              >
                <span>
                  {item.totalBytes > 0
                    ? `${formatBytes(item.downloadedBytes)} / ${formatBytes(item.totalBytes)}`
                    : item.downloadedBytes > 0
                    ? formatBytes(item.downloadedBytes)
                    : '…'}
                </span>
                {item.status === 'downloading' && item.speedBps > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span style={{ color: 'var(--text-secondary)' }}>
                      {formatSpeed(item.speedBps)}
                    </span>
                    {item.etaSec > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatEta(item.etaSec)}</span>
                      </>
                    )}
                  </>
                )}
              </div>
            </div>

            {/* Progress Bar with Pixel Dissolve */}
            <div className="mt-2">
              <PixelDissolveBar
                progress={item.progress}
                status={item.status}
                justCompletedAt={item.justCompletedAt}
              />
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

            {/* Action Row (hidden during Multi-Select so taps exclusively toggle selection) */}
            {!isMultiSelect && (
              <div className="mt-2.5 flex items-center justify-between gap-2">
                <span
                  className="text-[11px] truncate"
                  style={{ color: 'var(--text-muted)' }}
                  dir="ltr"
                >
                  {isMuxing
                    ? t.downloads.muxingLockedHint
                    : item.errorMessage
                    ? item.errorMessage
                    : item.channel}
                </span>

                <div className="flex items-center gap-1.5 shrink-0">
                  {isCompleted && item.kind === 'audio' && (
                    <button
                      type="button"
                      onClick={() => onOpenMada(item.filePath)}
                      className="min-h-[36px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-semibold cursor-pointer transition-colors"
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
                      className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
                      style={{
                        backgroundColor: 'var(--card-hover)',
                        color: 'var(--text)',
                        border: '1px solid var(--border)',
                      }}
                      aria-label={`${t.downloads.pause}: ${item.title}`}
                      title={isMuxing ? t.downloads.muxingLockedHint : t.downloads.pause}
                    >
                      <Pause className="w-4 h-4" />
                    </button>
                  )}

                  {(isPaused || isFailed) && (
                    <button
                      type="button"
                      onClick={() => onResume(item.id)}
                      className="min-h-[36px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-semibold cursor-pointer transition-colors"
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
                      className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center transition-colors cursor-pointer"
                      style={{
                        backgroundColor: 'var(--danger-soft)',
                        color: 'var(--danger)',
                      }}
                      aria-label={`${t.downloads.cancel}: ${item.title}`}
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </article>
    );
  }
);

DownloadCard.displayName = 'DownloadCard';
