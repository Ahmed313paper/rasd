import { App } from '@capacitor/app';
import { Clipboard } from '@capacitor/clipboard';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  APP_PACKAGE_ID,
  APP_VERSION,
  checkLatestGitHubRelease,
} from '../config/release';
import type {
  CookiesLoginResult,
  DownloadItem,
  DownloadRequest,
  InstalledAppInfo,
  MediaAnalysis,
  ProgressEventPayload,
  ReleaseInfo,
  StorageStats,
  ThemeMode,
  TrashItem,
} from '../types/rasid';
import { sanitizeLink } from '../utils/linkSanitizer';
import { buildTargetPath } from '../utils/selectionLogic';
import { computeVersionCode, normalizeVersionString } from '../utils/versionCompare';
import { createMockRasidBridge } from './mockRasidBridge';

export type BridgeUnsubscribe = () => void;

export interface RasidNativePlugin {
  readonly isNative: boolean;
  analyzeUrl(url: string, existingDownloads?: DownloadItem[]): Promise<MediaAnalysis>;
  startDownload(request: DownloadRequest): Promise<DownloadItem>;
  pauseDownload(id: string): Promise<void>;
  resumeDownload(id: string): Promise<void>;
  cancelDownload(id: string): Promise<void>;
  deleteFiles(ids: string[], permanent: boolean): Promise<{ downloads: DownloadItem[]; trash: TrashItem[] }>;
  restoreFiles(ids: string[]): Promise<{ downloads: DownloadItem[]; trash: TrashItem[] }>;
  emptyTrash(): Promise<{ downloads: DownloadItem[]; trash: TrashItem[] }>;
  getDownloads(): Promise<DownloadItem[]>;
  getTrash(): Promise<TrashItem[]>;
  pickDownloadDirectory(currentPath: string): Promise<string | null>;
  getStorageStats(engineVersion: string): Promise<StorageStats>;
  cleanTempParts(): Promise<{ removedCount: number; freedBytes: number }>;
  updateYtDlpEngine(currentVersion: string): Promise<{ version: string; updated: boolean }>;
  checkAppUpdates(currentVersion: string, force?: boolean): Promise<ReleaseInfo>;
  openInMada(filePath: string): Promise<boolean>;
  openCookiesLogin(platform: 'instagram' | 'facebook'): Promise<CookiesLoginResult>;
  consumePendingShareUrl(): Promise<string | null>;
  markUiReady(): void;
  setSystemBarsTheme(theme: ThemeMode): void;
  triggerHaptic(durationMs?: number): void;
  exportJsonBackup(filename: string, jsonContent: string): Promise<boolean>;
  importJsonBackup(): Promise<string | null>;
  addListener(
    eventName: 'downloadProgress',
    listener: (payload: ProgressEventPayload) => void
  ): BridgeUnsubscribe;
  addListener(
    eventName: 'shareUrlReceived',
    listener: (payload: { url: string }) => void
  ): BridgeUnsubscribe;
  addListener(
    eventName: 'hardwareBackPressed',
    listener: () => void
  ): BridgeUnsubscribe;
}

interface RawCapacitorRasidPlugin {
  analyzeUrl(options: { url: string }): Promise<{
    sourceUrl: string;
    cleanUrl: string;
    title?: string;
    channel?: string;
    durationSec?: number;
    mediaType?: MediaAnalysis['mediaType'];
    formats?: MediaAnalysis['formats'];
  }>;
  startDownload(options: Record<string, unknown>): Promise<{ started: boolean }>;
  pauseDownload(options: { id: string }): Promise<void>;
  resumeDownload(options: { id: string }): Promise<void>;
  cancelDownload(options: { id: string }): Promise<void>;
  deleteFiles(options: { paths: string[]; permanent: boolean }): Promise<{ ok: boolean }>;
  restoreFiles(options: { targetPath: string; fileName: string }): Promise<{ restored: boolean }>;
  pickDownloadDirectory(): Promise<{ path: string | null }>;
  getStorageStats(): Promise<{
    freeDeviceBytes: number;
    tempPartsCount: number;
    tempPartsBytes: number;
  }>;
  cleanTempParts(): Promise<{ removedCount: number; freedBytes: number }>;
  updateYtDlpEngine(): Promise<{ started: boolean; version?: string; updated?: boolean }>;
  openInMada(options: { filePath: string }): Promise<{ opened: boolean }>;
  openExternalUrl(options: { url: string }): Promise<{ opened: boolean }>;
  openCookiesLogin(options: { platform: 'instagram' | 'facebook' }): Promise<CookiesLoginResult>;
  consumePendingShareUrl(): Promise<{ url: string | null }>;
  markUiReady(): Promise<void>;
  setSystemBarsTheme(options: { theme: ThemeMode }): Promise<void>;
  triggerHaptic(options: { durationMs: number }): Promise<void>;
  exportJsonBackup(options: { filename: string; content: string }): Promise<{ exported: boolean }>;
  importJsonBackup(): Promise<{ content: string | null }>;
  readClipboardText(): Promise<{ text: string | null }>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (payload: ProgressEventPayload) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'shareUrlReceived',
    listenerFunc: (payload: { url: string }) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hardwareBackPressed',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
}

const CapacitorRasidNative = registerPlugin<RawCapacitorRasidPlugin>('RasidNative');

const NATIVE_DOWNLOADS_KEY = 'rasid.native.v1.downloads';
const NATIVE_TRASH_KEY = 'rasid.native.v1.trash';

export function detectNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    nav.standalone === true
  );
}

export async function getInstalledAppInfo(): Promise<InstalledAppInfo> {
  if (detectNativePlatform()) {
    try {
      const info = await App.getInfo();
      const versionName = normalizeVersionString(info.version, APP_VERSION);
      const parsedBuild = Number.parseInt(String(info.build ?? ''), 10);
      const versionCode =
        Number.isFinite(parsedBuild) && parsedBuild > 0
          ? parsedBuild
          : computeVersionCode(versionName);
      return {
        versionName,
        versionCode,
        packageId: info.id || APP_PACKAGE_ID,
      };
    } catch {
      // Fallback below
    }
  }
  const versionName = normalizeVersionString(APP_VERSION, '1.0.0');
  return {
    versionName,
    versionCode: computeVersionCode(versionName),
    packageId: APP_PACKAGE_ID,
  };
}

export async function readClipboardText(): Promise<string | null> {
  if (detectNativePlatform()) {
    try {
      const res = await Clipboard.read();
      if (res?.value && res.value.trim()) {
        return res.value.trim();
      }
    } catch {
      // Fall back to Kotlin ClipboardManager
    }
    try {
      const nativeRes = await CapacitorRasidNative.readClipboardText();
      if (nativeRes?.text && nativeRes.text.trim()) {
        return nativeRes.text.trim();
      }
    } catch {
      // Fall back to browser API
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.readText) {
    try {
      const text = await navigator.clipboard.readText();
      return text?.trim() || null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!url) return;
  if (detectNativePlatform()) {
    try {
      await CapacitorRasidNative.openExternalUrl({ url });
      return;
    } catch {
      // Fallback to window.open
    }
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

function readLocalList<T>(key: string): T[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

function writeLocalList<T>(key: string, list: T[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(list));
  } catch {
    // ignore storage errors
  }
}

/**
 * Real Capacitor Android bridge. Never seeds mock sample items — fresh installs
 * always begin completely empty (0 active, 0 completed, 0 trash, 0 MB).
 */
function createCapacitorRasidBridge(): RasidNativePlugin {
  let downloads: DownloadItem[] = readLocalList<DownloadItem>(NATIVE_DOWNLOADS_KEY);
  let trash: TrashItem[] = readLocalList<TrashItem>(NATIVE_TRASH_KEY);

  const persist = () => {
    writeLocalList(NATIVE_DOWNLOADS_KEY, downloads);
    writeLocalList(NATIVE_TRASH_KEY, trash);
  };

  const bridge: RasidNativePlugin = {
    isNative: true,

    async analyzeUrl(url: string, existingDownloads?: DownloadItem[]): Promise<MediaAnalysis> {
      const sanitized = sanitizeLink(url);
      let nativeMeta: Partial<MediaAnalysis> = {};
      try {
        const res = await CapacitorRasidNative.analyzeUrl({ url: sanitized.cleanUrl || url });
        nativeMeta = {
          title: res.title,
          channel: res.channel,
          durationSec: res.durationSec,
          mediaType: res.mediaType,
          formats: res.formats,
        };
      } catch {
        // Keep clean sanitized metadata if extractor returned partial result
      }

      const list = existingDownloads ?? downloads;
      const existing = list.find(
        (d) => d.videoId === sanitized.videoId && d.status === 'completed'
      );

      const defaultFormats: MediaAnalysis['formats'] = [
        {
          id: 'best-1080p-h264',
          label: '1080p MP4 (H.264 + AAC)',
          badge: 'Editor-Safe',
          kind: 'video',
          resolution: '1080p',
          fps: 30,
          codec: 'H.264 + AAC',
          container: 'mp4',
          estimatedBytes: 0,
          recommended: true,
          editorSafeCompatible: true,
        },
        {
          id: 'best-720p-h264',
          label: '720p MP4 (H.264 + AAC)',
          kind: 'video',
          resolution: '720p',
          fps: 30,
          codec: 'H.264 + AAC',
          container: 'mp4',
          estimatedBytes: 0,
          editorSafeCompatible: true,
        },
        {
          id: 'best-audio-m4a',
          label: 'Audio M4A (Best)',
          kind: 'audio',
          bitrate: '128–256 kbps',
          codec: 'AAC',
          container: 'm4a',
          estimatedBytes: 0,
          recommended: true,
        },
      ];

      return {
        id: `an_${Date.now()}`,
        videoId: sanitized.videoId ?? `url_${Date.now()}`,
        sourceUrl: sanitized.originalUrl,
        cleanUrl: sanitized.cleanUrl,
        removedTrackers: sanitized.removedTrackers,
        platform: sanitized.platform,
        mediaType: nativeMeta.mediaType ?? (sanitized.platform === 'instagram' ? 'reel' : 'video'),
        title: nativeMeta.title || sanitized.cleanUrl,
        channel: nativeMeta.channel || sanitized.platform.toUpperCase(),
        durationSec: nativeMeta.durationSec ?? 0,
        thumbTheme: sanitized.platform === 'instagram' ? 'reel' : 'youtube',
        formats: nativeMeta.formats && nativeMeta.formats.length > 0 ? nativeMeta.formats : defaultFormats,
        subtitles: [],
        hasLyrics: false,
        duplicateOfId: existing?.id ?? null,
        duplicatePath: existing?.filePath ?? null,
      };
    },

    async startDownload(request: DownloadRequest): Promise<DownloadItem> {
      const id = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const chosenFormat =
        request.analysis.formats.find((f) => f.id === request.formatId) ??
        request.analysis.formats[0];
      const kind: DownloadItem['kind'] =
        request.mode === 'audio' ? 'audio' : request.mode === 'carousel' ? 'image' : 'video';
      const targetDir = buildTargetPath(
        request.targetDirectory,
        request.mode === 'carousel' ? 'carousel' : kind,
        true
      );
      const ext = chosenFormat?.container ?? (kind === 'audio' ? 'm4a' : 'mp4');
      const safeTitle = request.analysis.title
        .replace(/[\\/:*?"<>|]+/g, '_')
        .slice(0, 64)
        .trim() || id;
      const filePath = `${targetDir}/${safeTitle}.${ext}`;

      const item: DownloadItem = {
        id,
        videoId: request.analysis.videoId,
        title: request.analysis.title,
        channel: request.analysis.channel,
        platform: request.analysis.platform,
        kind,
        formatLabel: chosenFormat?.label ?? request.mode.toUpperCase(),
        codec: chosenFormat?.codec ?? 'H.264 + AAC',
        container: ext,
        resolution: chosenFormat?.resolution,
        bitrate: chosenFormat?.bitrate,
        status: 'queued',
        progress: 0,
        downloadedBytes: 0,
        totalBytes: chosenFormat?.estimatedBytes ?? 0,
        speedBps: 0,
        etaSec: 0,
        filePath,
        sourceUrl: request.analysis.cleanUrl,
        durationSec: request.analysis.durationSec,
        thumbTheme: request.analysis.thumbTheme,
        hasSubtitles: Boolean(request.subtitleLang),
        subtitleFormat: request.dualWriteLyrics ? 'LRC + USLT' : undefined,
        createdAt: Date.now(),
        editorSafe: request.editorSafe,
      };

      downloads = [item, ...downloads];
      persist();

      await CapacitorRasidNative.startDownload({
        id,
        url: request.analysis.cleanUrl,
        mode: request.mode,
        formatId: request.formatId ?? chosenFormat?.id ?? '',
        editorSafe: request.editorSafe,
        dualWriteLyrics: request.dualWriteLyrics,
        targetDirectory: targetDir,
        filePath,
        title: item.title,
      });

      return item;
    },

    async pauseDownload(id: string): Promise<void> {
      await CapacitorRasidNative.pauseDownload({ id });
    },

    async resumeDownload(id: string): Promise<void> {
      await CapacitorRasidNative.resumeDownload({ id });
    },

    async cancelDownload(id: string): Promise<void> {
      await CapacitorRasidNative.cancelDownload({ id });
      downloads = downloads.filter((d) => d.id !== id);
      persist();
    },

    async deleteFiles(ids: string[], permanent: boolean) {
      const idSet = new Set(ids);
      const targets = downloads.filter((d) => idSet.has(d.id));
      const paths = targets.map((t) => t.filePath).filter(Boolean);
      if (paths.length > 0) {
        try {
          await CapacitorRasidNative.deleteFiles({ paths, permanent });
        } catch {
          // Proceed updating local index even if file was already removed externally
        }
      }
      const now = Date.now();
      if (!permanent) {
        const moved: TrashItem[] = targets.map((item) => ({
          item,
          deletedAt: now,
          expiresAt: now + 24 * 60 * 60 * 1000,
        }));
        trash = [...moved, ...trash];
      }
      downloads = downloads.filter((d) => !idSet.has(d.id));
      persist();
      return { downloads: [...downloads], trash: [...trash] };
    },

    async restoreFiles(ids: string[]) {
      const idSet = new Set(ids);
      const toRestore = trash.filter((t) => idSet.has(t.item.id));
      for (const entry of toRestore) {
        const fileName = entry.item.filePath.split('/').pop() ?? '';
        if (fileName) {
          try {
            await CapacitorRasidNative.restoreFiles({
              targetPath: entry.item.filePath,
              fileName,
            });
          } catch {
            // ignore missing file
          }
        }
      }
      downloads = [...toRestore.map((t) => t.item), ...downloads];
      trash = trash.filter((t) => !idSet.has(t.item.id));
      persist();
      return { downloads: [...downloads], trash: [...trash] };
    },

    async emptyTrash() {
      const paths = trash.map((t) => t.item.filePath).filter(Boolean);
      if (paths.length > 0) {
        try {
          await CapacitorRasidNative.deleteFiles({ paths, permanent: true });
        } catch {
          // ignore
        }
      }
      trash = [];
      persist();
      return { downloads: [...downloads], trash: [] };
    },

    async getDownloads(): Promise<DownloadItem[]> {
      return [...downloads];
    },

    async getTrash(): Promise<TrashItem[]> {
      const now = Date.now();
      const valid = trash.filter((t) => t.expiresAt > now);
      if (valid.length !== trash.length) {
        trash = valid;
        persist();
      }
      return [...trash];
    },

    async pickDownloadDirectory(_currentPath: string): Promise<string | null> {
      try {
        const res = await CapacitorRasidNative.pickDownloadDirectory();
        return res?.path ?? null;
      } catch {
        return null;
      }
    },

    async getStorageStats(engineVersion: string): Promise<StorageStats> {
      const completed = downloads.filter((d) => d.status === 'completed');
      let freeDeviceBytes = 0;
      let tempPartsCount = 0;
      let tempPartsBytes = 0;
      try {
        const nativeStats = await CapacitorRasidNative.getStorageStats();
        freeDeviceBytes = nativeStats.freeDeviceBytes ?? 0;
        tempPartsCount = nativeStats.tempPartsCount ?? 0;
        tempPartsBytes = nativeStats.tempPartsBytes ?? 0;
      } catch {
        // ignore
      }
      return {
        totalDownloadedFiles: completed.length,
        totalDownloadedBytes: completed.reduce((sum, item) => sum + (item.totalBytes || 0), 0),
        tempPartsBytes,
        tempPartsCount,
        freeDeviceBytes,
        engineVersion,
      };
    },

    async cleanTempParts() {
      try {
        return await CapacitorRasidNative.cleanTempParts();
      } catch {
        return { removedCount: 0, freedBytes: 0 };
      }
    },

    async updateYtDlpEngine(currentVersion: string) {
      try {
        const res = await CapacitorRasidNative.updateYtDlpEngine();
        return {
          version: res.version || currentVersion,
          updated: Boolean(res.updated ?? res.started),
        };
      } catch {
        return { version: currentVersion, updated: false };
      }
    },

    async checkAppUpdates(currentVersion: string, force = false): Promise<ReleaseInfo> {
      return checkLatestGitHubRelease({ currentVersion, force });
    },

    async openInMada(filePath: string): Promise<boolean> {
      const res = await CapacitorRasidNative.openInMada({ filePath });
      return Boolean(res?.opened);
    },

    async openCookiesLogin(platform: 'instagram' | 'facebook'): Promise<CookiesLoginResult> {
      return CapacitorRasidNative.openCookiesLogin({ platform });
    },

    async consumePendingShareUrl(): Promise<string | null> {
      try {
        const res = await CapacitorRasidNative.consumePendingShareUrl();
        return res?.url ?? null;
      } catch {
        return null;
      }
    },

    markUiReady(): void {
      void CapacitorRasidNative.markUiReady().catch(() => {});
    },

    setSystemBarsTheme(theme: ThemeMode): void {
      void CapacitorRasidNative.setSystemBarsTheme({ theme }).catch(() => {});
    },

    triggerHaptic(durationMs = 18): void {
      void CapacitorRasidNative.triggerHaptic({ durationMs }).catch(() => {});
    },

    async exportJsonBackup(filename: string, jsonContent: string): Promise<boolean> {
      try {
        const res = await CapacitorRasidNative.exportJsonBackup({
          filename,
          content: jsonContent,
        });
        return Boolean(res?.exported);
      } catch {
        return false;
      }
    },

    async importJsonBackup(): Promise<string | null> {
      try {
        const res = await CapacitorRasidNative.importJsonBackup();
        return res?.content ?? null;
      } catch {
        return null;
      }
    },

    addListener(eventName: string, listener: (payload: never) => void): BridgeUnsubscribe {
      let handle: PluginListenerHandle | null = null;
      let removed = false;
      void (CapacitorRasidNative.addListener as (
        ev: string,
        fn: (payload: never) => void
      ) => Promise<PluginListenerHandle>)(eventName, (payload: never) => {
        if (eventName === 'downloadProgress') {
          const p = payload as unknown as ProgressEventPayload;
          downloads = downloads.map((item) =>
            item.id === p.id
              ? {
                  ...item,
                  status: p.status,
                  progress: p.progress,
                  downloadedBytes: p.downloadedBytes,
                  totalBytes: p.totalBytes,
                  speedBps: p.speedBps,
                  etaSec: p.etaSec,
                  completedAt: p.completedAt ?? item.completedAt,
                  justCompletedAt: p.justCompletedAt ?? item.justCompletedAt,
                  errorMessage: p.errorMessage,
                }
              : item
          );
          persist();
        }
        listener(payload);
      }).then((h) => {
        if (removed) {
          void h.remove();
        } else {
          handle = h;
        }
      }).catch(() => {});

      return () => {
        removed = true;
        if (handle) {
          void handle.remove();
        }
      };
    },
  };

  return bridge;
}

let bridgeSingleton: RasidNativePlugin | null = null;

export function getRasidBridge(): RasidNativePlugin {
  if (!bridgeSingleton) {
    // Strictly use real Capacitor native bridge on Android — NEVER fall back to mock data.
    bridgeSingleton = detectNativePlatform()
      ? createCapacitorRasidBridge()
      : createMockRasidBridge();
  }
  return bridgeSingleton;
}

export const rasidBridge = getRasidBridge();
