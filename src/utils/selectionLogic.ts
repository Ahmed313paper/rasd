import type { DefaultPlayerMode, DownloadItem, DownloadStatus, MediaKind } from '../types/rasid';

export interface SelectionActionState {
  count: number;
  canDelete: boolean;
  canPause: boolean;
  canResume: boolean;
}

const PAUSABLE_STATUSES: ReadonlySet<DownloadStatus> = new Set(['downloading', 'queued']);
const RESUMABLE_STATUSES: ReadonlySet<DownloadStatus> = new Set(['paused', 'failed']);

/**
 * Computes exact multi-select toolbar button gating:
 * - Pause enabled ONLY if at least 1 selected item is downloading or queued.
 * - Resume enabled ONLY if at least 1 selected item is paused or failed.
 * - Delete enabled when at least 1 item is selected.
 */
export function computeSelectionActions(
  items: ReadonlyArray<Pick<DownloadItem, 'id' | 'status'>>,
  selectedIds: ReadonlySet<string>
): SelectionActionState {
  let count = 0;
  let canPause = false;
  let canResume = false;

  for (const item of items) {
    if (!selectedIds.has(item.id)) continue;
    count += 1;
    if (PAUSABLE_STATUSES.has(item.status)) {
      canPause = true;
    }
    if (RESUMABLE_STATUSES.has(item.status)) {
      canResume = true;
    }
  }

  return {
    count,
    canDelete: count > 0,
    canPause,
    canResume,
  };
}

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const kb = 1024;
  const mb = kb * 1024;
  const gb = mb * 1024;

  if (bytes >= gb) return `${(bytes / gb).toFixed(decimals === 0 ? 1 : 2)} GB`;
  if (bytes >= mb) return `${(bytes / mb).toFixed(decimals)} MB`;
  if (bytes >= kb) return `${Math.round(bytes / kb)} KB`;
  return `${Math.round(bytes)} B`;
}

/**
 * Formats downloaded / total progress compactly:
 * - Same unit -> "8.1 / 120.7 MB" (avoids repeating unit twice)
 * - Different units -> "776 KB / 20.7 MB"
 * - Unknown total -> "8.1 MB" or "…"
 */
export function formatCompactProgress(downloadedBytes: number, totalBytes: number): string {
  const safeDl = Number.isFinite(downloadedBytes) && downloadedBytes > 0 ? downloadedBytes : 0;
  const safeTot = Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : 0;

  if (safeTot <= 0) {
    return safeDl > 0 ? formatBytes(safeDl) : '…';
  }
  if (safeDl <= 0) {
    return `0 / ${formatBytes(safeTot)}`;
  }

  const dlStr = formatBytes(safeDl);
  const totStr = formatBytes(safeTot);
  const dlParts = dlStr.split(' ');
  const totParts = totStr.split(' ');

  if (dlParts.length === 2 && totParts.length === 2 && dlParts[1] === totParts[1]) {
    return `${dlParts[0]} / ${totParts[0]} ${totParts[1]}`;
  }
  return `${dlStr} / ${totStr}`;
}

export interface CardMediaBadge {
  kind: MediaKind;
  shape: 'landscape' | 'square';
  pillText: string;
  accentTone: 'video' | 'audio' | 'image';
}

export function resolveCardMediaStyle(
  item: Pick<DownloadItem, 'kind' | 'resolution' | 'bitrate' | 'container' | 'formatLabel' | 'slideCount'>,
  lang: 'ar' | 'en' = 'ar'
): CardMediaBadge {
  if (item.kind === 'audio') {
    const ext = (item.container || 'm4a').toUpperCase();
    const rawRate = item.bitrate || item.formatLabel.match(/(\d+)\s*k(?:bps)?/i)?.[0] || '';
    const shortRate = rawRate ? rawRate.replace(/\s*kbps/i, 'k').replace(/\s+/g, '') : '';
    const detail = shortRate ? `${ext} ${shortRate}` : ext;
    return {
      kind: 'audio',
      shape: 'square',
      pillText: lang === 'ar' ? `صوت · ${detail}` : `Audio · ${detail}`,
      accentTone: 'audio',
    };
  }

  if (item.kind === 'image') {
    const isCarousel = (item.slideCount ?? 0) > 1;
    return {
      kind: 'image',
      shape: 'square',
      pillText:
        lang === 'ar'
          ? isCarousel
            ? `معرض (${item.slideCount})`
            : 'صورة'
          : isCarousel
          ? `Gallery (${item.slideCount})`
          : 'Photo',
      accentTone: 'image',
    };
  }

  const res = item.resolution || item.formatLabel.match(/(\d{3,4}p|4K)/i)?.[1] || (item.container || 'MP4').toUpperCase();
  return {
    kind: 'video',
    shape: 'landscape',
    pillText: lang === 'ar' ? `فيديو · ${res}` : `Video · ${res}`,
    accentTone: 'video',
  };
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return '0.0 MB/s';
  const mbPerSec = bytesPerSec / (1024 * 1024);
  if (mbPerSec >= 1) return `${mbPerSec.toFixed(1)} MB/s`;
  const kbPerSec = bytesPerSec / 1024;
  return `${Math.round(kbPerSec)} KB/s`;
}

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatEta(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '--:--';
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  return formatDuration(seconds);
}

export function buildTargetPath(
  basePath: string,
  kind: MediaKind | 'carousel',
  autoSubfolders: boolean
): string {
  const cleanBase = basePath.trim().replace(/\/+$/, '') || '/storage/emulated/0/Download/RASID';
  if (!autoSubfolders) return cleanBase;
  if (kind === 'audio') return `${cleanBase}/Audio`;
  if (kind === 'image' || kind === 'carousel') return `${cleanBase}/Carousel`;
  return `${cleanBase}/Videos`;
}

export function formatTrashRemaining(expiresAt: number, now = Date.now(), lang: 'ar' | 'en' = 'ar'): string {
  const diffMs = Math.max(0, expiresAt - now);
  const hours = Math.floor(diffMs / (1000 * 60 * 60));
  const minutes = Math.floor((diffMs % (1000 * 60 * 60)) / (1000 * 60));
  if (lang === 'ar') {
    if (hours > 0) return `متبقٍ ${hours}س ${minutes}د`;
    return `متبقٍ ${Math.max(1, minutes)}د`;
  }
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${Math.max(1, minutes)}m left`;
}

/**
 * Strictly validates that a completed download handoff path is a local file path
 * and NEVER a remote http:// or https:// URL.
 */
export function validateLocalMediaPath(
  filePath: string | null | undefined
): { ok: boolean; reason?: 'empty' | 'remote_url' } {
  const trimmed = (filePath ?? '').trim();
  if (!trimmed) return { ok: false, reason: 'empty' };
  if (/^https?:\/\//i.test(trimmed)) return { ok: false, reason: 'remote_url' };
  return { ok: true };
}

/**
 * Resolves whether tapping a completed media card should show the player picker
 * or launch MADA / system player immediately.
 */
export function resolvePlayerAction(
  defaultPlayer: DefaultPlayerMode,
  madaInstalled: boolean
): { action: 'prompt' | 'launch'; target?: 'mada' | 'system' } {
  if (defaultPlayer === 'mada') {
    return { action: 'launch', target: madaInstalled ? 'mada' : 'system' };
  }
  if (defaultPlayer === 'system') {
    return { action: 'launch', target: 'system' };
  }
  return { action: 'prompt' };
}
