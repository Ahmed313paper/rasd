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
  checkAppUpdates(currentVersion: string): Promise<ReleaseInfo>;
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

/**
 * Safe runtime check for Capacitor native Android shell without importing
 * uncompilable Android/Capacitor packages inside preview builds.
 */
export function detectNativePlatform(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; Plugins?: { RasidNative?: unknown } };
  };
  try {
    return Boolean(w.Capacitor?.isNativePlatform?.());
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

let bridgeSingleton: RasidNativePlugin | null = null;

export function getRasidBridge(): RasidNativePlugin {
  if (!bridgeSingleton) {
    // Future Phase 2 Capacitor wrap attaches window.Capacitor.Plugins.RasidNative
    // with the exact same interface contract. Fallback seamlessly to mock bridge.
    bridgeSingleton = createMockRasidBridge();
  }
  return bridgeSingleton;
}

export const rasidBridge = getRasidBridge();
