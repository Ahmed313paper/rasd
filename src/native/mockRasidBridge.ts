import type {
  CookiesLoginResult,
  DownloadItem,
  DownloadRequest,
  MediaAnalysis,
  ProgressEventPayload,
  ReleaseInfo,
  StorageStats,
  ThemeMode,
  TrashItem,
} from '../types/rasid';
import {
  APP_VERSION,
  GITHUB_RELEASES_API,
  GITHUB_RELEASES_PAGE,
  IS_REPO_CONFIGURED,
} from '../config/release';
import { sanitizeLink } from '../utils/linkSanitizer';
import { buildTargetPath } from '../utils/selectionLogic';
import type { BridgeUnsubscribe, RasidNativePlugin } from './rasidBridge';
import {
  buildDemoAnalysis,
  createSeedDownloads,
  createSeedTrash,
} from './sampleData';

const STORAGE_DOWNLOADS_KEY = 'rasid.v1.downloads';
const STORAGE_TRASH_KEY = 'rasid.v1.trash';
const STORAGE_TEMP_PARTS_KEY = 'rasid.v1.tempParts';
const DAY_MS = 24 * 60 * 60 * 1000;

function safeReadJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors in restricted webviews
  }
}

export function createMockRasidBridge(): RasidNativePlugin {
  let downloads: DownloadItem[] =
    typeof window !== 'undefined'
      ? safeReadJson<DownloadItem[]>(STORAGE_DOWNLOADS_KEY, createSeedDownloads())
      : createSeedDownloads();

  let trash: TrashItem[] =
    typeof window !== 'undefined'
      ? safeReadJson<TrashItem[]>(STORAGE_TRASH_KEY, createSeedTrash()).filter(
          (entry) => entry.expiresAt > Date.now()
        )
      : createSeedTrash();

  let tempPartsState =
    typeof window !== 'undefined'
      ? safeReadJson<{ count: number; bytes: number }>(STORAGE_TEMP_PARTS_KEY, {
          count: 3,
          bytes: 47.2 * 1024 * 1024,
        })
      : { count: 3, bytes: 47.2 * 1024 * 1024 };

  const progressListeners = new Set<(payload: ProgressEventPayload) => void>();
  const shareListeners = new Set<(payload: { url: string }) => void>();
  const backListeners = new Set<() => void>();

  let tickHandle: number | null = null;
  let lastEmitTs = 0;

  function persist() {
    if (typeof window === 'undefined') return;
    safeWriteJson(STORAGE_DOWNLOADS_KEY, downloads);
    safeWriteJson(STORAGE_TRASH_KEY, trash);
    safeWriteJson(STORAGE_TEMP_PARTS_KEY, tempPartsState);
  }

  function emitProgress(payload: ProgressEventPayload) {
    for (const cb of progressListeners) {
      cb(payload);
    }
  }

  function ensureTicker() {
    if (typeof window === 'undefined' || tickHandle !== null) return;
    tickHandle = window.setInterval(() => {
      const now = Date.now();
      // Throttle progress broadcasts to >= 300ms
      if (now - lastEmitTs < 300) return;

      let hasActive = false;
      let dirty = false;

      for (let i = 0; i < downloads.length; i += 1) {
        const item = downloads[i];
        if (item.status === 'queued') {
          hasActive = true;
          dirty = true;
          const updated: DownloadItem = {
            ...item,
            status: 'downloading',
            speedBps: (2.8 + Math.random() * 2.8) * 1024 * 1024,
          };
          downloads[i] = updated;
          emitProgress({
            id: updated.id,
            status: updated.status,
            progress: updated.progress,
            downloadedBytes: updated.downloadedBytes,
            totalBytes: updated.totalBytes,
            speedBps: updated.speedBps,
            etaSec: Math.max(1, Math.round((updated.totalBytes - updated.downloadedBytes) / updated.speedBps)),
          });
        } else if (item.status === 'downloading') {
          hasActive = true;
          dirty = true;
          const speed = (3.4 + Math.random() * 3.2) * 1024 * 1024;
          const increment = Math.max(item.totalBytes * 0.045, 2.2 * 1024 * 1024);
          const nextDownloaded = Math.min(item.totalBytes, item.downloadedBytes + increment);
          const nextProgress = Math.min(95, Math.round((nextDownloaded / item.totalBytes) * 100));
          const isReadyToMux = nextDownloaded >= item.totalBytes * 0.95;

          const updated: DownloadItem = isReadyToMux
            ? {
                ...item,
                status: 'muxing',
                progress: 96,
                downloadedBytes: Math.round(item.totalBytes * 0.96),
                speedBps: 0,
                etaSec: 2,
              }
            : {
                ...item,
                progress: nextProgress,
                downloadedBytes: Math.round(nextDownloaded),
                speedBps: speed,
                etaSec: Math.max(1, Math.round((item.totalBytes - nextDownloaded) / speed)),
              };

          downloads[i] = updated;
          emitProgress({
            id: updated.id,
            status: updated.status,
            progress: updated.progress,
            downloadedBytes: updated.downloadedBytes,
            totalBytes: updated.totalBytes,
            speedBps: updated.speedBps,
            etaSec: updated.etaSec,
          });
        } else if (item.status === 'muxing') {
          hasActive = true;
          dirty = true;
          const nextProgress = Math.min(100, item.progress + 2);
          if (nextProgress >= 100) {
            const completedAt = Date.now();
            const updated: DownloadItem = {
              ...item,
              status: 'completed',
              progress: 100,
              downloadedBytes: item.totalBytes,
              speedBps: 0,
              etaSec: 0,
              completedAt,
              justCompletedAt: completedAt,
            };
            downloads[i] = updated;
            emitProgress({
              id: updated.id,
              status: 'completed',
              progress: 100,
              downloadedBytes: updated.totalBytes,
              totalBytes: updated.totalBytes,
              speedBps: 0,
              etaSec: 0,
              completedAt,
              justCompletedAt: completedAt,
            });
          } else {
            const updated: DownloadItem = {
              ...item,
              progress: nextProgress,
              etaSec: 1,
            };
            downloads[i] = updated;
            emitProgress({
              id: updated.id,
              status: 'muxing',
              progress: nextProgress,
              downloadedBytes: updated.downloadedBytes,
              totalBytes: updated.totalBytes,
              speedBps: 0,
              etaSec: 1,
            });
          }
        }
      }

      if (dirty) {
        lastEmitTs = now;
        persist();
      }
      if (!hasActive && tickHandle !== null) {
        window.clearInterval(tickHandle);
        tickHandle = null;
      }
    }, 650);
  }

  ensureTicker();

  return {
    isNative: false,

    async analyzeUrl(rawUrl: string, existingDownloads = downloads): Promise<MediaAnalysis> {
      const sanitized = sanitizeLink(rawUrl);
      await new Promise((resolve) => setTimeout(resolve, 680));

      let base: MediaAnalysis;
      if (sanitized.cleanUrl.includes('DMirvaGrid05') || (sanitized.platform === 'instagram' && sanitized.cleanUrl.includes('/p/'))) {
        base = buildDemoAnalysis('carousel', rawUrl);
      } else if (sanitized.cleanUrl.includes('mirvaSong01') || rawUrl.toLowerCase().includes('music') || rawUrl.toLowerCase().includes('audio')) {
        base = buildDemoAnalysis('music', rawUrl);
      } else if (sanitized.platform === 'instagram' || sanitized.cleanUrl.includes('reel')) {
        base = buildDemoAnalysis('reel', rawUrl);
      } else {
        base = buildDemoAnalysis('youtube', rawUrl);
      }

      const finalVideoId = sanitized.videoId ?? base.videoId;
      const existing = existingDownloads.find(
        (d) => d.videoId === finalVideoId && d.status === 'completed'
      );

      return {
        ...base,
        videoId: finalVideoId,
        sourceUrl: sanitized.originalUrl,
        cleanUrl: sanitized.isValid ? sanitized.cleanUrl : base.cleanUrl,
        removedTrackers:
          sanitized.removedTrackers.length > 0 ? sanitized.removedTrackers : base.removedTrackers,
        platform: sanitized.platform !== 'other' ? sanitized.platform : base.platform,
        duplicateOfId: existing?.id ?? null,
        duplicatePath: existing?.filePath ?? null,
      };
    },

    async startDownload(request: DownloadRequest): Promise<DownloadItem> {
      const { analysis, mode, formatId, selectedSlideIds, editorSafe, dualWriteLyrics, targetDirectory } =
        request;
      const now = Date.now();
      const chosenFormat =
        analysis.formats.find((f) => f.id === formatId) ?? analysis.formats[0];

      const isCarousel = mode === 'carousel' && Boolean(analysis.slides?.length);
      const selectedSlides = isCarousel
        ? (analysis.slides ?? []).filter((s) =>
            selectedSlideIds ? selectedSlideIds.includes(s.id) : true
          )
        : [];

      const totalBytes = isCarousel
        ? selectedSlides.reduce((acc, s) => acc + s.estimatedBytes, 0)
        : chosenFormat?.estimatedBytes ?? 18 * 1024 * 1024;

      const kind = isCarousel
        ? 'image'
        : mode === 'audio'
        ? 'audio'
        : mode === 'subtitle'
        ? 'audio'
        : 'video';

      const safeTitleSlug = analysis.videoId.replace(/[^a-z0-9_-]/gi, '_');
      const folder = buildTargetPath(targetDirectory, isCarousel ? 'carousel' : kind, true);
      const ext =
        mode === 'subtitle'
          ? dualWriteLyrics
            ? 'lrc'
            : 'srt'
          : editorSafe && kind === 'video'
          ? 'mp4'
          : chosenFormat?.container ?? 'mp4';

      const newItem: DownloadItem = {
        id: `dl_${now}_${Math.random().toString(36).slice(2, 6)}`,
        videoId: analysis.videoId,
        title: analysis.title,
        channel: analysis.channel,
        platform: analysis.platform,
        kind,
        formatLabel: isCarousel
          ? `Carousel · ${selectedSlides.length}`
          : mode === 'subtitle'
          ? dualWriteLyrics
            ? 'LRC + SRT'
            : 'SRT'
          : chosenFormat?.label ?? '1080p ★',
        codec:
          editorSafe && kind === 'video'
            ? 'H.264 + AAC'
            : chosenFormat?.codec ?? 'H.264 + AAC',
        container: ext,
        resolution: chosenFormat?.resolution,
        bitrate: chosenFormat?.bitrate,
        status: 'queued',
        progress: 2,
        downloadedBytes: Math.round(totalBytes * 0.02),
        totalBytes: Math.max(256 * 1024, Math.round(totalBytes)),
        speedBps: 0,
        etaSec: 12,
        filePath: isCarousel
          ? `${folder}/${safeTitleSlug}/`
          : `${folder}/${safeTitleSlug}.${ext}`,
        sourceUrl: analysis.cleanUrl,
        durationSec: analysis.durationSec,
        thumbTheme: analysis.thumbTheme,
        hasSubtitles: mode === 'subtitle' || analysis.subtitles.length > 0 || dualWriteLyrics,
        subtitleFormat: dualWriteLyrics && (kind === 'audio' || mode === 'subtitle')
          ? 'LRC + USLT'
          : analysis.subtitles.length > 0
          ? 'SRT'
          : undefined,
        slideCount: isCarousel ? selectedSlides.length : undefined,
        createdAt: now,
        editorSafe: editorSafe && kind === 'video',
      };

      downloads = [newItem, ...downloads];
      persist();
      ensureTicker();
      return newItem;
    },

    async pauseDownload(id: string): Promise<void> {
      downloads = downloads.map((item) => {
        if (item.id !== id) return item;
        if (item.status === 'muxing' || item.status === 'completed') return item;
        return { ...item, status: 'paused', speedBps: 0, etaSec: 0 };
      });
      persist();
    },

    async resumeDownload(id: string): Promise<void> {
      downloads = downloads.map((item) => {
        if (item.id !== id) return item;
        if (item.status !== 'paused' && item.status !== 'failed') return item;
        return {
          ...item,
          status: 'queued',
          errorMessage: undefined,
          speedBps: 0,
        };
      });
      persist();
      ensureTicker();
    },

    async cancelDownload(id: string): Promise<void> {
      downloads = downloads.filter((item) => item.id !== id);
      persist();
    },

    async deleteFiles(ids: string[], permanent: boolean) {
      const idSet = new Set(ids);
      const removed = downloads.filter((item) => idSet.has(item.id));
      downloads = downloads.filter((item) => !idSet.has(item.id));

      if (!permanent && removed.length > 0) {
        const now = Date.now();
        const wrapped: TrashItem[] = removed.map((item) => ({
          item,
          deletedAt: now,
          expiresAt: now + DAY_MS,
        }));
        trash = [...wrapped, ...trash];
      }
      persist();
      return { downloads: [...downloads], trash: [...trash] };
    },

    async restoreFiles(ids: string[]) {
      const idSet = new Set(ids);
      const restoring = trash.filter((entry) => idSet.has(entry.item.id));
      trash = trash.filter((entry) => !idSet.has(entry.item.id));
      downloads = [...restoring.map((e) => e.item), ...downloads];
      persist();
      return { downloads: [...downloads], trash: [...trash] };
    },

    async emptyTrash() {
      trash = [];
      persist();
      return { downloads: [...downloads], trash: [] };
    },

    async getDownloads(): Promise<DownloadItem[]> {
      return [...downloads];
    },

    async getTrash(): Promise<TrashItem[]> {
      trash = trash.filter((entry) => entry.expiresAt > Date.now());
      persist();
      return [...trash];
    },

    async pickDownloadDirectory(currentPath: string): Promise<string | null> {
      return currentPath;
    },

    async getStorageStats(engineVersion: string): Promise<StorageStats> {
      const completed = downloads.filter((d) => d.status === 'completed');
      const totalDownloadedBytes = completed.reduce((acc, d) => acc + d.totalBytes, 0);
      return {
        totalDownloadedFiles: completed.length,
        totalDownloadedBytes,
        tempPartsBytes: tempPartsState.bytes,
        tempPartsCount: tempPartsState.count,
        freeDeviceBytes: 42.8 * 1024 * 1024 * 1024,
        engineVersion,
      };
    },

    async cleanTempParts(): Promise<{ removedCount: number; freedBytes: number }> {
      const res = {
        removedCount: tempPartsState.count,
        freedBytes: tempPartsState.bytes,
      };
      tempPartsState = { count: 0, bytes: 0 };
      persist();
      return res;
    },

    async updateYtDlpEngine(currentVersion: string) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      const latest = '2026.12.22';
      return {
        version: latest,
        updated: currentVersion !== latest,
      };
    },

    async checkAppUpdates(currentVersion: string): Promise<ReleaseInfo> {
      if (IS_REPO_CONFIGURED && typeof fetch === 'function') {
        try {
          const res = await fetch(GITHUB_RELEASES_API, {
            headers: { Accept: 'application/vnd.github+json' },
          });
          if (res.ok) {
            const data = (await res.json()) as {
              tag_name?: string;
              published_at?: string;
              body?: string;
              html_url?: string;
            };
            const latest = data.tag_name ?? currentVersion;
            return {
              currentVersion,
              latestVersion: latest,
              hasUpdate: latest !== currentVersion,
              publishedAt: (data.published_at ?? '').slice(0, 10) || '2026-12-22',
              notesAr: data.body?.trim() || 'يتوفر إصدار جديد من راصد عبر GitHub Releases.',
              notesEn: data.body?.trim() || 'A new release of RASID is available on GitHub Releases.',
              downloadUrl: data.html_url ?? GITHUB_RELEASES_PAGE,
            };
          }
        } catch {
          // Graceful fallback in offline or preview environments
        }
      }

      await new Promise((resolve) => setTimeout(resolve, 600));
      return {
        currentVersion,
        latestVersion: APP_VERSION,
        hasUpdate: false,
        publishedAt: '2026-12-22',
        notesAr: 'الإصدار الأول المستقر من راصد — توزيع مباشر عبر GitHub Releases بدون إعلانات أو تتبّع.',
        notesEn: 'Initial stable release of RASID — direct APK distribution via GitHub Releases, zero ads.',
        downloadUrl: GITHUB_RELEASES_PAGE,
      };
    },

    async openInMada(_filePath: string): Promise<boolean> {
      return true;
    },

    async openCookiesLogin(platform: 'instagram' | 'facebook'): Promise<CookiesLoginResult> {
      await new Promise((resolve) => setTimeout(resolve, 500));
      return {
        platform,
        connected: true,
        username: platform === 'instagram' ? '@local_session' : 'Local FB Session',
      };
    },

    async consumePendingShareUrl(): Promise<string | null> {
      if (typeof window === 'undefined') return null;
      const params = new URLSearchParams(window.location.search);
      const shared = params.get('share') ?? params.get('url');
      return shared ? shared : null;
    },

    markUiReady(): void {
      // No-op in web preview; native Android releases buffered share intents here.
    },

    setSystemBarsTheme(_theme: ThemeMode): void {
      // Handled via <meta name="theme-color"> in web preview; native Android updates WindowInsetsControllerCompat.
    },

    triggerHaptic(durationMs = 18): void {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(durationMs);
        } catch {
          // ignored when blocked
        }
      }
    },

    async exportJsonBackup(filename: string, jsonContent: string): Promise<boolean> {
      if (typeof window === 'undefined') return false;
      try {
        const blob = new Blob([jsonContent], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
        return true;
      } catch {
        return false;
      }
    },

    async importJsonBackup(): Promise<string | null> {
      // Web preview uses the hidden <input type="file"> picker in SettingsSubPages.
      return null;
    },

    addListener: ((eventName: string, listener: (...args: any[]) => void): BridgeUnsubscribe => {
      if (eventName === 'downloadProgress') {
        const typed = listener as (payload: ProgressEventPayload) => void;
        progressListeners.add(typed);
        return () => {
          progressListeners.delete(typed);
        };
      }
      if (eventName === 'shareUrlReceived') {
        const typed = listener as (payload: { url: string }) => void;
        shareListeners.add(typed);
        return () => {
          shareListeners.delete(typed);
        };
      }
      if (eventName === 'hardwareBackPressed') {
        const typed = listener as () => void;
        backListeners.add(typed);
        return () => {
          backListeners.delete(typed);
        };
      }
      return () => {};
    }) as RasidNativePlugin['addListener'],
  };
}
