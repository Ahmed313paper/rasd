import { App } from '@capacitor/app';
import { Clipboard } from '@capacitor/clipboard';
import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import {
  APP_PACKAGE_ID,
  APP_VERSION,
  checkLatestGitHubRelease,
} from '../config/release';
import type {
  CookiePlatform,
  CookiesLoginResult,
  DownloadItem,
  DownloadRequest,
  EngineDiagnostics,
  InstalledAppInfo,
  MediaAnalysis,
  OpenLocalMediaRequest,
  OpenLocalMediaResult,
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
  isMadaInstalled(): Promise<boolean>;
  openLocalMedia(req: OpenLocalMediaRequest): Promise<OpenLocalMediaResult>;
  openInMada(filePath: string): Promise<boolean>;
  openCookiesLogin(platform: CookiePlatform): Promise<CookiesLoginResult>;
  clearCookies(platform: CookiePlatform): Promise<boolean>;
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
  analyzeUrl(options: { url: string; bypassCache?: boolean }): Promise<{
    sourceUrl: string;
    cleanUrl: string;
    videoId?: string;
    title?: string;
    channel?: string;
    durationSec?: number;
    thumbnail?: string;
    playerClient?: string;
    extractor?: string;
    mediaType?: MediaAnalysis['mediaType'];
    formats?: MediaAnalysis['formats'];
  }>;
  getNativeDownloads(): Promise<{ itemsJson: string }>;
  upsertNativeDownload(options: { itemJson: string }): Promise<{ ok: boolean }>;
  removeNativeDownloads(options: { ids: string[] }): Promise<{ ok: boolean }>;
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
  isMadaInstalled(): Promise<{ installed: boolean; packageName?: string }>;
  openLocalMedia(options: Record<string, unknown>): Promise<OpenLocalMediaResult>;
  openInMada(options: { filePath: string }): Promise<{ opened: boolean }>;
  openExternalUrl(options: { url: string }): Promise<{ opened: boolean }>;
  openCookiesLogin(options: { platform: CookiePlatform }): Promise<CookiesLoginResult>;
  clearCookies(options: { platform: CookiePlatform }): Promise<{ cleared: boolean; platform: string }>;
  consumePendingShareUrl(): Promise<{ url: string | null }>;
  markUiReady(): Promise<void>;
  setSystemBarsTheme(options: { theme: ThemeMode }): Promise<void>;
  triggerHaptic(options: { durationMs: number }): Promise<void>;
  exportJsonBackup(options: { filename: string; content: string }): Promise<{ exported: boolean }>;
  importJsonBackup(): Promise<{ content: string | null }>;
  readClipboardText(): Promise<{ text: string | null }>;
  writeClipboardText(options: { text: string }): Promise<{ copied: boolean }>;
  getDiagnostics(): Promise<EngineDiagnostics>;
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
      const nativeRes = await CapacitorRasidNative.readClipboardText();
      if (nativeRes?.text && nativeRes.text.trim()) {
        return nativeRes.text.trim();
      }
    } catch {
      // Fall back to @capacitor/clipboard
    }
    try {
      const res = await Clipboard.read();
      if (res?.value && res.value.trim()) {
        return res.value.trim();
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

export async function writeClipboardText(text: string): Promise<boolean> {
  if (detectNativePlatform()) {
    try {
      const res = await CapacitorRasidNative.writeClipboardText({ text });
      if (res?.copied) return true;
    } catch {
      // Fall back to @capacitor/clipboard
    }
    try {
      await Clipboard.write({ string: text });
      return true;
    } catch {
      // Fall back to browser API
    }
  }

  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export async function getEngineDiagnostics(): Promise<EngineDiagnostics> {
  if (detectNativePlatform()) {
    try {
      return await CapacitorRasidNative.getDiagnostics();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        ytDlpInitOk: false,
        ytDlpInitError: msg,
        ytDlpVersion: 'unknown',
        ffmpegInitOk: false,
        ffmpegInitError: msg,
        lastError: msg,
        lastOperation: 'getDiagnostics',
      };
    }
  }
  return {
    ytDlpInitOk: true,
    ytDlpInitError: null,
    ytDlpVersion: 'web-preview',
    ffmpegInitOk: true,
    ffmpegInitError: null,
    lastError: null,
    lastOperation: null,
  };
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
      const list = existingDownloads ?? downloads;
      const existing = list.find(
        (d) => d.videoId === sanitized.videoId && d.status === 'completed'
      );

      try {
        const res = await CapacitorRasidNative.analyzeUrl({ url: sanitized.cleanUrl || url });
        const realFormats = Array.isArray(res.formats) ? res.formats : [];
        return {
          id: `an_${Date.now()}`,
          videoId: res.videoId || sanitized.videoId || `url_${Date.now()}`,
          sourceUrl: sanitized.originalUrl,
          cleanUrl: res.cleanUrl || sanitized.cleanUrl,
          removedTrackers: sanitized.removedTrackers,
          platform: sanitized.platform,
          mediaType: res.mediaType ?? (sanitized.platform === 'instagram' ? 'reel' : 'video'),
          title: res.title || sanitized.cleanUrl,
          channel: res.channel || sanitized.platform.toUpperCase(),
          durationSec: res.durationSec ?? 0,
          thumbTheme: sanitized.platform === 'instagram' ? 'reel' : 'youtube',
          thumbnailUrl: res.thumbnail || undefined,
          playerClient: res.playerClient || undefined,
          extractor: res.extractor || undefined,
          formats: realFormats,
          subtitles: [],
          hasLyrics: false,
          duplicateOfId: existing?.id ?? null,
          duplicatePath: existing?.filePath ?? null,
          analysisError:
            realFormats.length === 0
              ? 'yt-dlp returned no downloadable formats for this link.'
              : null,
        };
      } catch (e) {
        const exactError = e instanceof Error ? e.message : String(e);
        return {
          id: `an_${Date.now()}`,
          videoId: sanitized.videoId ?? `url_${Date.now()}`,
          sourceUrl: sanitized.originalUrl,
          cleanUrl: sanitized.cleanUrl,
          removedTrackers: sanitized.removedTrackers,
          platform: sanitized.platform,
          mediaType: sanitized.platform === 'instagram' ? 'reel' : 'video',
          title: sanitized.cleanUrl,
          channel: sanitized.platform.toUpperCase(),
          durationSec: 0,
          thumbTheme: sanitized.platform === 'instagram' ? 'reel' : 'youtube',
          formats: [],
          subtitles: [],
          hasLyrics: false,
          duplicateOfId: existing?.id ?? null,
          duplicatePath: existing?.filePath ?? null,
          analysisError: exactError || 'Failed to analyze URL with yt-dlp.',
        };
      }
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
        thumbnailUrl: request.analysis.thumbnailUrl,
        hasSubtitles: Boolean(request.subtitleLang),
        subtitleFormat:
          request.mode === 'audio' && request.dualWriteLyrics
            ? 'LRC + USLT'
            : request.mode === 'subtitle' || Boolean(request.subtitleLang)
            ? 'SRT'
            : undefined,
        createdAt: Date.now(),
        editorSafe: request.editorSafe,
      };

      downloads = [item, ...downloads];
      persist();
      void CapacitorRasidNative.upsertNativeDownload({ itemJson: JSON.stringify(item) }).catch(() => {});

      await CapacitorRasidNative.startDownload({
        id,
        videoId: request.analysis.videoId,
        url: request.analysis.cleanUrl,
        mode: request.mode,
        formatId: request.formatId ?? chosenFormat?.id ?? '',
        extractor: request.analysis.extractor ?? 'ytdlp',
        directUrl: chosenFormat?.directUrl ?? '',
        audioUrl: chosenFormat?.audioUrl ?? '',
        editorSafe: request.editorSafe,
        dualWriteLyrics: request.dualWriteLyrics,
        targetDirectory: targetDir,
        filePath,
        title: item.title,
        thumbnailUrl: request.analysis.thumbnailUrl ?? '',
        playerClient: request.analysis.playerClient ?? '',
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
      void CapacitorRasidNative.removeNativeDownloads({ ids }).catch(() => {});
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
      try {
        const res = await CapacitorRasidNative.getNativeDownloads();
        if (res?.itemsJson) {
          const nativeItems = JSON.parse(res.itemsJson) as DownloadItem[];
          if (Array.isArray(nativeItems)) {
            const byId = new Map<string, DownloadItem>();
            for (const item of nativeItems) byId.set(item.id, item);
            for (const item of downloads) {
              if (!byId.has(item.id)) byId.set(item.id, item);
            }
            downloads = Array.from(byId.values()).sort((a, b) => b.createdAt - a.createdAt);
            persist();
          }
        }
      } catch {
        // Fallback to cached local list
      }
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

    async isMadaInstalled(): Promise<boolean> {
      try {
        const res = await CapacitorRasidNative.isMadaInstalled();
        return Boolean(res?.installed);
      } catch {
        return false;
      }
    },

    async openLocalMedia(req: OpenLocalMediaRequest): Promise<OpenLocalMediaResult> {
      if (!req.filePath || /^https?:\/\//i.test(req.filePath.trim())) {
        return { opened: false, missing: true, error: 'الملف غير موجود في التخزين' };
      }
      try {
        return await CapacitorRasidNative.openLocalMedia({
          filePath: req.filePath,
          target: req.target,
          title: req.title ?? '',
          channel: req.channel ?? '',
          durationSec: req.durationSec ?? 0,
          taskId: req.taskId ?? '',
        });
      } catch (e) {
        return { opened: false, error: e instanceof Error ? e.message : String(e) };
      }
    },

    async openInMada(filePath: string): Promise<boolean> {
      const res = await bridge.openLocalMedia({ filePath, target: 'mada' });
      return Boolean(res?.opened);
    },

    async openCookiesLogin(platform: CookiePlatform): Promise<CookiesLoginResult> {
      return CapacitorRasidNative.openCookiesLogin({ platform });
    },

    async clearCookies(platform: CookiePlatform): Promise<boolean> {
      const res = await CapacitorRasidNative.clearCookies({ platform });
      return Boolean(res?.cleared);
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
                  progress: p.progress >= 0 ? p.progress : item.progress,
                  downloadedBytes: p.downloadedBytes || item.downloadedBytes,
                  totalBytes: p.totalBytes || item.totalBytes,
                  speedBps: p.speedBps,
                  etaSec: p.etaSec,
                  completedAt: p.completedAt ?? item.completedAt,
                  justCompletedAt: p.justCompletedAt ?? item.justCompletedAt,
                  errorMessage: p.errorMessage,
                  filePath: p.filePath ?? item.filePath,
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
