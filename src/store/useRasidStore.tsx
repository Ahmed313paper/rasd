import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Keyboard } from '@capacitor/keyboard';
import { APP_PACKAGE_ID, APP_VERSION } from '../config/release';
import { getTranslations, type Translations } from '../i18n/translations';
import { useBackGuard } from '../hooks/useBackGuard';
import {
  detectNativePlatform,
  getEngineDiagnostics,
  getInstalledAppInfo,
  isStandalonePwa,
  openExternalUrl,
  rasidBridge,
} from '../native/rasidBridge';
import { DEFAULT_SETTINGS, buildDemoAnalysis, type DEMO_URLS } from '../native/sampleData';
import type {
  AppSettings,
  CookiePlatform,
  DownloadItem,
  DownloadRequest,
  EngineDiagnostics,
  InstalledAppInfo,
  MediaAnalysis,
  ReleaseInfo,
  RootTab,
  SettingsSubPage,
  StorageStats,
  ThemeMode,
  TrashItem,
} from '../types/rasid';
import { sanitizeLink } from '../utils/linkSanitizer';
import { resolvePlayerAction, validateLocalMediaPath } from '../utils/selectionLogic';
import { computeVersionCode } from '../utils/versionCompare';

const SETTINGS_STORAGE_KEY = 'rasid.v1.settings';
const DISMISSED_UPDATE_TAG_KEY = 'rasid.v1.dismissedUpdateTag';

export type ActiveDialog =
  | { type: 'apk' }
  | { type: 'cookies'; platform: CookiePlatform }
  | { type: 'dirPicker' }
  | { type: 'qr' }
  | { type: 'deleteConfirm'; ids: string[] }
  | null;

export interface ToastMessage {
  id: string;
  text: string;
  tone: 'neutral' | 'accent' | 'danger' | 'success';
}

interface RasidContextValue {
  settings: AppSettings;
  t: Translations;
  isRTL: boolean;
  isNative: boolean;
  isStandalone: boolean;
  updateSettings: (patch: Partial<AppSettings>) => void;
  cycleTheme: () => void;
  activeTab: RootTab;
  setActiveTab: (tab: RootTab) => void;
  settingsSubPage: SettingsSubPage;
  openSettingsSubPage: (page: Exclude<SettingsSubPage, null>) => void;
  closeSettingsSubPage: () => void;
  downloads: DownloadItem[];
  trash: TrashItem[];
  storageStats: StorageStats;
  refreshStorageStats: () => Promise<void>;
  activeAnalysis: MediaAnalysis | null;
  isAnalyzing: boolean;
  lastSanitizeInfo: { cleanUrl: string; removedCount: number; trackers: string[] } | null;
  analyzeAndOpenSheet: (rawUrl: string) => Promise<boolean>;
  openDemoSheet: (key: keyof typeof DEMO_URLS) => void;
  closeShareSheet: () => void;
  startDownload: (request: DownloadRequest, options?: { keepSheetOpen?: boolean }) => Promise<boolean>;
  pauseDownload: (id: string) => Promise<void>;
  resumeDownload: (id: string) => Promise<void>;
  cancelDownload: (id: string) => Promise<void>;
  batchPause: (ids: string[]) => Promise<void>;
  batchResume: (ids: string[]) => Promise<void>;
  deleteItems: (ids: string[], permanent: boolean) => Promise<void>;
  restoreItems: (ids: string[]) => Promise<void>;
  emptyTrash: () => Promise<void>;
  cleanTempParts: () => Promise<void>;
  updateYtDlpEngine: () => Promise<void>;
  openInMada: (filePath: string) => Promise<void>;
  openCompletedMedia: (item: DownloadItem) => Promise<void>;
  playerPromptItem: DownloadItem | null;
  madaInstalled: boolean;
  confirmPlayerChoice: (target: 'mada' | 'system', rememberAlways: boolean) => Promise<void>;
  closePlayerPrompt: () => void;
  connectCookies: (platform: CookiePlatform) => Promise<boolean>;
  clearCookies: (platform: CookiePlatform) => Promise<void>;
  selectedIds: Set<string>;
  isMultiSelect: boolean;
  toggleSelection: (id: string) => void;
  enterMultiSelect: (initialId: string) => void;
  exitMultiSelect: () => void;
  activeDialog: ActiveDialog;
  openDialog: (dialog: ActiveDialog) => void;
  closeDialog: () => void;
  toast: ToastMessage | null;
  showToast: (text: string, tone?: ToastMessage['tone']) => void;
  triggerBack: () => void;
  exportSettingsJson: () => void;
  importSettingsJson: (jsonText: string) => boolean;
  installedAppInfo: InstalledAppInfo;
  releaseInfo: ReleaseInfo | null;
  hasUpdate: boolean;
  isCheckingUpdates: boolean;
  checkForAppUpdates: (force?: boolean) => Promise<ReleaseInfo | null>;
  isUpdateBannerDismissed: boolean;
  dismissUpdateBanner: () => void;
  openUpdateDownload: () => Promise<void>;
  isKeyboardOpen: boolean;
  diagnostics: EngineDiagnostics | null;
  refreshDiagnostics: () => Promise<EngineDiagnostics>;
}

const RasidContext = createContext<RasidContextValue | null>(null);

function loadInitialSettings(): AppSettings {
  if (typeof window === 'undefined') return DEFAULT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      cookiesConfigured: {
        ...DEFAULT_SETTINGS.cookiesConfigured,
        ...(parsed.cookiesConfigured ?? {}),
      },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const THEME_META_COLOR: Record<ThemeMode, string> = {
  oled: '#000000',
  dark: '#141210',
  light: '#FAF6F0',
};

export const RasidProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<AppSettings>(loadInitialSettings);
  const [activeTab, setActiveTabState] = useState<RootTab>('home');
  const [settingsSubPage, setSettingsSubPage] = useState<SettingsSubPage>(null);
  const [downloads, setDownloads] = useState<DownloadItem[]>([]);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [storageStats, setStorageStats] = useState<StorageStats>({
    totalDownloadedFiles: 0,
    totalDownloadedBytes: 0,
    tempPartsBytes: 0,
    tempPartsCount: 0,
    freeDeviceBytes: 0,
    engineVersion: DEFAULT_SETTINGS.ytDlpVersion,
  });
  const [installedAppInfo, setInstalledAppInfo] = useState<InstalledAppInfo>({
    versionName: APP_VERSION,
    versionCode: computeVersionCode(APP_VERSION),
    packageId: APP_PACKAGE_ID,
  });
  const [releaseInfo, setReleaseInfo] = useState<ReleaseInfo | null>(null);
  const [isCheckingUpdates, setIsCheckingUpdates] = useState(false);
  const [dismissedUpdateTag, setDismissedUpdateTag] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage.getItem(DISMISSED_UPDATE_TAG_KEY);
    } catch {
      return null;
    }
  });
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<EngineDiagnostics | null>(null);

  const [activeAnalysis, setActiveAnalysis] = useState<MediaAnalysis | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [lastSanitizeInfo, setLastSanitizeInfo] = useState<{
    cleanUrl: string;
    removedCount: number;
    trackers: string[];
  } | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [activeDialog, setActiveDialog] = useState<ActiveDialog>(null);
  const [playerPromptItem, setPlayerPromptItem] = useState<DownloadItem | null>(null);
  const [madaInstalled, setMadaInstalled] = useState<boolean>(true);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const isNative = useMemo(() => detectNativePlatform(), []);
  const isStandalone = useMemo(() => isStandalonePwa(), []);
  const t = useMemo(() => getTranslations(settings.language), [settings.language]);
  const isRTL = settings.language === 'ar';

  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'neutral') => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ id: `${Date.now()}`, text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  // Sync theme, RTL/LTR direction, and meta theme-color
  useEffect(() => {
    const html = document.documentElement;
    html.setAttribute('data-theme', settings.theme);
    html.setAttribute('lang', settings.language);
    html.setAttribute('dir', settings.language === 'ar' ? 'rtl' : 'ltr');
    if (settings.theme === 'light') {
      html.classList.remove('dark');
    } else {
      html.classList.add('dark');
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', THEME_META_COLOR[settings.theme]);
    }
    rasidBridge.setSystemBarsTheme(settings.theme);
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);

  const refreshStorageStats = useCallback(async () => {
    const stats = await rasidBridge.getStorageStats(settings.ytDlpVersion);
    setStorageStats(stats);
  }, [settings.ytDlpVersion]);

  // Initial data load & throttled progress listener
  useEffect(() => {
    let mounted = true;
    (async () => {
      const [dl, tr] = await Promise.all([
        rasidBridge.getDownloads(),
        rasidBridge.getTrash(),
      ]);
      if (!mounted) return;
      setDownloads(dl);
      setTrash(tr);
      const stats = await rasidBridge.getStorageStats(settings.ytDlpVersion);
      if (mounted) setStorageStats(stats);

      rasidBridge.markUiReady();
      const pendingShare = await rasidBridge.consumePendingShareUrl();
      if (pendingShare && mounted) {
        const analysis = await rasidBridge.analyzeUrl(pendingShare, dl);
        if (mounted) setActiveAnalysis(analysis);
      }
    })();

    const unsubProgress = rasidBridge.addListener('downloadProgress', (payload) => {
      setDownloads((prev) =>
        prev.map((item) => {
          if (item.id !== payload.id) return item;
          if (payload.status === 'completed' && item.status !== 'completed') {
            showToast(tRef.current.toasts.downloadCompleted(item.title), 'success');
          }
          return {
            ...item,
            status: payload.status,
            progress: payload.progress >= 0 ? payload.progress : item.progress,
            downloadedBytes: payload.downloadedBytes || item.downloadedBytes,
            totalBytes: payload.totalBytes || item.totalBytes,
            speedBps: payload.speedBps,
            etaSec: payload.etaSec,
            completedAt: payload.completedAt ?? item.completedAt,
            justCompletedAt: payload.justCompletedAt ?? item.justCompletedAt,
            errorMessage: payload.errorMessage,
            filePath: payload.filePath ?? item.filePath,
            thumbnailUrl: payload.thumbnailUrl || item.thumbnailUrl,
          };
        })
      );
    });

    const unsubShare = rasidBridge.addListener('shareUrlReceived', async ({ url }) => {
      const analysis = await rasidBridge.analyzeUrl(url);
      setActiveAnalysis(analysis);
    });

    // Re-sync native queue whenever user returns to MainActivity from ShareReceiverActivity
    let removeAppState: (() => void) | null = null;
    if (isNative) {
      void CapacitorApp.addListener('appStateChange', ({ isActive }) => {
        if (isActive && mounted) {
          void rasidBridge.getDownloads().then((list) => {
            if (mounted) setDownloads(list);
          });
        }
      }).then((h) => {
        removeAppState = () => void h.remove();
      }).catch(() => {});
    }

    return () => {
      mounted = false;
      unsubProgress();
      unsubShare();
      removeAppState?.();
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, [isNative, settings.ytDlpVersion, showToast]);

  // Keep storage stats accurate whenever downloads change count/completed status
  const completedCount = useMemo(
    () => downloads.filter((d) => d.status === 'completed').length,
    [downloads]
  );
  useEffect(() => {
    refreshStorageStats();
  }, [completedCount, refreshStorageStats]);

  const updateSettings = useCallback((patch: Partial<AppSettings>) => {
    setSettings((prev) => ({
      ...prev,
      ...patch,
      cookiesConfigured: patch.cookiesConfigured
        ? { ...prev.cookiesConfigured, ...patch.cookiesConfigured }
        : prev.cookiesConfigured,
    }));
  }, []);

  const cycleTheme = useCallback(() => {
    setSettings((prev) => {
      const order: ThemeMode[] = ['oled', 'dark', 'light'];
      const next = order[(order.indexOf(prev.theme) + 1) % order.length];
      return { ...prev, theme: next };
    });
  }, []);

  const exitMultiSelect = useCallback(() => {
    setSelectedIds(new Set());
  }, []);

  const enterMultiSelect = useCallback((initialId: string) => {
    rasidBridge.triggerHaptic(18);
    setSelectedIds(new Set([initialId]));
  }, []);

  const toggleSelection = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const setActiveTab = useCallback((tab: RootTab) => {
    setSelectedIds(new Set());
    if (tab !== 'settings') {
      setSettingsSubPage(null);
    }
    setActiveTabState(tab);
  }, []);

  const openSettingsSubPage = useCallback((page: Exclude<SettingsSubPage, null>) => {
    setSettingsSubPage(page);
  }, []);

  const closeSettingsSubPage = useCallback(() => {
    setSettingsSubPage(null);
  }, []);

  const closeShareSheet = useCallback(() => {
    setActiveAnalysis(null);
  }, []);

  const closeDialog = useCallback(() => {
    setActiveDialog(null);
  }, []);

  const openDialog = useCallback((dialog: ActiveDialog) => {
    setActiveDialog(dialog);
  }, []);

  const analyzeAndOpenSheet = useCallback(
    async (rawUrl: string): Promise<boolean> => {
      const sanitized = sanitizeLink(rawUrl);
      if (!sanitized.isValid) {
        showToast(tRef.current.home.invalidUrl, 'danger');
        return false;
      }

      setLastSanitizeInfo({
        cleanUrl: sanitized.cleanUrl,
        removedCount: sanitized.removedTrackers.length,
        trackers: sanitized.removedTrackers,
      });

      // Immediately show loading skeleton sheet at 0ms
      setActiveAnalysis({
        id: `loading_${Date.now()}`,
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
        isLoading: true,
      });

      setIsAnalyzing(true);
      try {
        const analysis = await rasidBridge.analyzeUrl(sanitized.originalUrl, downloads);
        setActiveAnalysis(analysis);
        return true;
      } finally {
        setIsAnalyzing(false);
      }
    },
    [downloads, showToast]
  );

  const openDemoSheet = useCallback(
    (key: keyof typeof DEMO_URLS) => {
      const base = buildDemoAnalysis(key);
      const existing = settings.duplicateGuard
        ? downloads.find((d) => d.videoId === base.videoId && d.status === 'completed')
        : undefined;
      setLastSanitizeInfo({
        cleanUrl: base.cleanUrl,
        removedCount: base.removedTrackers.length,
        trackers: base.removedTrackers,
      });
      setActiveAnalysis({
        ...base,
        duplicateOfId: existing?.id ?? null,
        duplicatePath: existing?.filePath ?? null,
      });
    },
    [downloads, settings.duplicateGuard]
  );

  const refreshDiagnostics = useCallback(async () => {
    const diag = await getEngineDiagnostics();
    setDiagnostics(diag);
    return diag;
  }, []);

  const startDownload = useCallback(
    async (request: DownloadRequest, options?: { keepSheetOpen?: boolean }): Promise<boolean> => {
      try {
        const created = await rasidBridge.startDownload(request);
        setDownloads((prev) => [created, ...prev]);
        if (!options?.keepSheetOpen) {
          setActiveAnalysis(null);
          setActiveTabState('downloads');
        }
        const chosen =
          request.analysis.formats.find((f) => f.id === request.formatId) ??
          request.analysis.formats[0];
        const qualityShort = chosen?.resolution || chosen?.bitrate || chosen?.label || '';
        showToast(
          qualityShort
            ? `${tRef.current.toasts.downloadStarted} · ${qualityShort}`
            : tRef.current.toasts.downloadStarted,
          'accent'
        );
        return true;
      } catch (e) {
        const errMsg = e instanceof Error ? e.message : String(e);
        showToast(errMsg || 'Download failed to start', 'danger');
        void refreshDiagnostics();
        return false;
      }
    },
    [refreshDiagnostics, showToast]
  );

  const pauseDownload = useCallback(async (id: string) => {
    await rasidBridge.pauseDownload(id);
    setDownloads((prev) =>
      prev.map((d) =>
        d.id === id && d.status !== 'muxing' && d.status !== 'completed'
          ? { ...d, status: 'paused', speedBps: 0, etaSec: 0 }
          : d
      )
    );
  }, []);

  const resumeDownload = useCallback(async (id: string) => {
    await rasidBridge.resumeDownload(id);
    setDownloads((prev) =>
      prev.map((d) =>
        d.id === id && (d.status === 'paused' || d.status === 'failed')
          ? { ...d, status: 'queued', errorMessage: undefined }
          : d
      )
    );
  }, []);

  const cancelDownload = useCallback(async (id: string) => {
    await rasidBridge.cancelDownload(id);
    setDownloads((prev) => prev.filter((d) => d.id !== id));
    setSelectedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const batchPause = useCallback(async (ids: string[]) => {
    for (const id of ids) {
      await rasidBridge.pauseDownload(id);
    }
    const set = new Set(ids);
    setDownloads((prev) =>
      prev.map((d) =>
        set.has(d.id) && (d.status === 'downloading' || d.status === 'queued')
          ? { ...d, status: 'paused', speedBps: 0, etaSec: 0 }
          : d
      )
    );
  }, []);

  const batchResume = useCallback(async (ids: string[]) => {
    for (const id of ids) {
      await rasidBridge.resumeDownload(id);
    }
    const set = new Set(ids);
    setDownloads((prev) =>
      prev.map((d) =>
        set.has(d.id) && (d.status === 'paused' || d.status === 'failed')
          ? { ...d, status: 'queued', errorMessage: undefined }
          : d
      )
    );
  }, []);

  const deleteItems = useCallback(
    async (ids: string[], permanent: boolean) => {
      const res = await rasidBridge.deleteFiles(ids, permanent);
      setDownloads(res.downloads);
      setTrash(res.trash);
      setSelectedIds(new Set());
      setActiveDialog(null);
      showToast(
        permanent
          ? tRef.current.toasts.deletedForever(ids.length)
          : tRef.current.toasts.movedToTrash(ids.length),
        permanent ? 'danger' : 'neutral'
      );
      refreshStorageStats();
    },
    [refreshStorageStats, showToast]
  );

  const restoreItems = useCallback(
    async (ids: string[]) => {
      const res = await rasidBridge.restoreFiles(ids);
      setDownloads(res.downloads);
      setTrash(res.trash);
      showToast(tRef.current.toasts.restored(ids.length), 'success');
      refreshStorageStats();
    },
    [refreshStorageStats, showToast]
  );

  const emptyTrash = useCallback(async () => {
    const res = await rasidBridge.emptyTrash();
    setDownloads(res.downloads);
    setTrash(res.trash);
    showToast(tRef.current.settings.trash.confirmEmpty, 'neutral');
  }, [showToast]);

  const cleanTempParts = useCallback(async () => {
    const res = await rasidBridge.cleanTempParts();
    await refreshStorageStats();
    showToast(tRef.current.toasts.cleanedParts(res.removedCount), 'success');
  }, [refreshStorageStats, showToast]);

  const updateYtDlpEngine = useCallback(async () => {
    const res = await rasidBridge.updateYtDlpEngine(settings.ytDlpVersion);
    updateSettings({ ytDlpVersion: res.version, lastEngineCheckAt: Date.now() });
    await refreshStorageStats();
    showToast(tRef.current.toasts.engineUpdated(res.version), 'success');
  }, [refreshStorageStats, settings.ytDlpVersion, showToast, updateSettings]);

  const checkForAppUpdates = useCallback(
    async (force = false): Promise<ReleaseInfo | null> => {
      setIsCheckingUpdates(true);
      try {
        const appInfo = await getInstalledAppInfo();
        setInstalledAppInfo(appInfo);
        const info = await rasidBridge.checkAppUpdates(appInfo.versionName, force);
        setReleaseInfo(info);
        if (force) {
          showToast(
            info.hasUpdate
              ? tRef.current.settings.about.updateAvailable
              : tRef.current.settings.about.upToDate,
            info.hasUpdate ? 'accent' : 'neutral'
          );
        }
        return info;
      } catch {
        return null;
      } finally {
        setIsCheckingUpdates(false);
      }
    },
    [showToast]
  );

  const dismissUpdateBanner = useCallback(() => {
    if (!releaseInfo?.tagName) return;
    setDismissedUpdateTag(releaseInfo.tagName);
    try {
      window.localStorage.setItem(DISMISSED_UPDATE_TAG_KEY, releaseInfo.tagName);
    } catch {
      // ignore storage errors
    }
  }, [releaseInfo?.tagName]);

  const openUpdateDownload = useCallback(async () => {
    if (!releaseInfo?.downloadUrl) return;
    await openExternalUrl(releaseInfo.downloadUrl);
  }, [releaseInfo?.downloadUrl]);

  // Read real installed version + throttled startup background update check
  useEffect(() => {
    let active = true;
    void (async () => {
      const info = await getInstalledAppInfo();
      if (!active) return;
      setInstalledAppInfo(info);
      const release = await rasidBridge.checkAppUpdates(info.versionName, false).catch(() => null);
      if (active && release) {
        setReleaseInfo(release);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  // Soft keyboard detection: @capacitor/keyboard + visualViewport height drop > 150px
  useEffect(() => {
    let removeShow: (() => void) | null = null;
    let removeHide: (() => void) | null = null;
    const baseHeight = typeof window !== 'undefined' ? window.innerHeight : 0;

    if (isNative) {
      void Keyboard.addListener('keyboardWillShow', () => setIsKeyboardOpen(true))
        .then((h) => {
          removeShow = () => void h.remove();
        })
        .catch(() => {});
      void Keyboard.addListener('keyboardDidShow', () => setIsKeyboardOpen(true)).catch(() => {});
      void Keyboard.addListener('keyboardWillHide', () => setIsKeyboardOpen(false))
        .then((h) => {
          removeHide = () => void h.remove();
        })
        .catch(() => {});
      void Keyboard.addListener('keyboardDidHide', () => setIsKeyboardOpen(false)).catch(() => {});
    }

    const handleViewportResize = () => {
      const vv = window.visualViewport;
      if (!vv) return;
      const drop = Math.max(baseHeight, window.innerHeight) - vv.height;
      setIsKeyboardOpen(drop > 150);
    };

    const handleFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        if (window.visualViewport) {
          const drop = Math.max(baseHeight, window.innerHeight) - window.visualViewport.height;
          if (drop > 150) setIsKeyboardOpen(true);
        }
      }
    };

    const handleFocusOut = () => {
      window.setTimeout(() => {
        const active = document.activeElement;
        if (!active || (active.tagName !== 'INPUT' && active.tagName !== 'TEXTAREA')) {
          setIsKeyboardOpen(false);
        }
      }, 80);
    };

    window.visualViewport?.addEventListener('resize', handleViewportResize);
    window.addEventListener('focusin', handleFocusIn);
    window.addEventListener('focusout', handleFocusOut);

    return () => {
      removeShow?.();
      removeHide?.();
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
      window.removeEventListener('focusin', handleFocusIn);
      window.removeEventListener('focusout', handleFocusOut);
    };
  }, [isNative]);

  const launchLocalPlayer = useCallback(
    async (item: Pick<DownloadItem, 'filePath' | 'title' | 'channel' | 'durationSec' | 'id'>, target: 'mada' | 'system') => {
      const check = validateLocalMediaPath(item.filePath);
      if (!check.ok) {
        showToast(
          settings.language === 'ar'
            ? 'الملف غير موجود في التخزين'
            : 'File not found in storage',
          'danger'
        );
        return;
      }
      try {
        const res = await rasidBridge.openLocalMedia({
          filePath: item.filePath,
          target,
          title: item.title,
          channel: item.channel,
          durationSec: item.durationSec,
          taskId: item.id,
        });
        if (res.opened) {
          if (res.usedMada) {
            showToast(tRef.current.toasts.openedInMada, 'accent');
          }
        } else {
          showToast(
            res.error ||
              (settings.language === 'ar'
                ? 'الملف غير موجود في التخزين'
                : 'File not found in storage'),
            'danger'
          );
        }
      } catch {
        showToast(
          settings.language === 'ar'
            ? 'الملف غير موجود في التخزين'
            : 'File not found in storage',
          'danger'
        );
      }
    },
    [settings.language, showToast]
  );

  const openCompletedMedia = useCallback(
    async (item: DownloadItem) => {
      const check = validateLocalMediaPath(item.filePath);
      if (!check.ok) {
        showToast(
          settings.language === 'ar'
            ? 'الملف غير موجود في التخزين'
            : 'File not found in storage',
          'danger'
        );
        return;
      }
      const installed = await rasidBridge.isMadaInstalled();
      setMadaInstalled(installed);
      const decision = resolvePlayerAction(settings.defaultPlayer ?? 'ask', installed);
      if (decision.action === 'prompt') {
        setPlayerPromptItem(item);
        return;
      }
      await launchLocalPlayer(item, decision.target ?? 'system');
    },
    [launchLocalPlayer, settings.defaultPlayer, settings.language, showToast]
  );

  const confirmPlayerChoice = useCallback(
    async (target: 'mada' | 'system', rememberAlways: boolean) => {
      const item = playerPromptItem;
      setPlayerPromptItem(null);
      if (rememberAlways) {
        updateSettings({ defaultPlayer: target });
      }
      if (item) {
        await launchLocalPlayer(item, target);
      }
    },
    [launchLocalPlayer, playerPromptItem, updateSettings]
  );

  const closePlayerPrompt = useCallback(() => {
    setPlayerPromptItem(null);
  }, []);

  const openInMada = useCallback(
    async (filePath: string) => {
      const existing = downloads.find((d) => d.filePath === filePath);
      if (existing) {
        await openCompletedMedia(existing);
        return;
      }
      await launchLocalPlayer(
        { id: '', filePath, title: '', channel: '', durationSec: 0 },
        'mada'
      );
    },
    [downloads, launchLocalPlayer, openCompletedMedia]
  );

  const connectCookies = useCallback(
    async (platform: CookiePlatform): Promise<boolean> => {
      const res = await rasidBridge.openCookiesLogin(platform);
      if (res.connected) {
        updateSettings({
          cookiesConfigured: {
            ...settings.cookiesConfigured,
            [platform]: true,
          },
        });
        setActiveDialog(null);
        const label =
          platform === 'youtube' ? 'YouTube' : platform === 'instagram' ? 'Instagram' : 'Facebook';
        showToast(tRef.current.toasts.cookiesConnected(label), 'success');
        return true;
      }
      return false;
    },
    [settings.cookiesConfigured, showToast, updateSettings]
  );

  const clearCookies = useCallback(
    async (platform: CookiePlatform) => {
      await rasidBridge.clearCookies(platform);
      updateSettings({
        cookiesConfigured: {
          ...settings.cookiesConfigured,
          [platform]: false,
        },
      });
      showToast(
        settings.language === 'ar' ? 'تم مسح الجلسة المحلية' : 'Local session cleared',
        'neutral'
      );
    },
    [settings.cookiesConfigured, settings.language, showToast, updateSettings]
  );

  const exportSettingsJson = useCallback(() => {
    const payload = {
      app: 'RASID',
      ecosystem: 'MIRVA',
      version: '1.0.0',
      exportedAt: new Date().toISOString(),
      settings,
    };
    const jsonText = JSON.stringify(payload, null, 2);
    void rasidBridge.exportJsonBackup('rasid-settings-v1.json', jsonText).then((ok) => {
      if (ok) {
        showToast(tRef.current.toasts.exportedJson, 'success');
      }
    });
  }, [settings, showToast]);

  const importSettingsJson = useCallback(
    (jsonText: string): boolean => {
      try {
        const parsed = JSON.parse(jsonText) as { settings?: Partial<AppSettings> } & Partial<AppSettings>;
        const incoming = parsed.settings ?? parsed;
        if (typeof incoming !== 'object' || incoming === null) {
          throw new Error('Invalid');
        }
        updateSettings({
          ...(incoming.theme ? { theme: incoming.theme } : {}),
          ...(incoming.language ? { language: incoming.language } : {}),
          ...(incoming.defaultResolution ? { defaultResolution: incoming.defaultResolution } : {}),
          ...(typeof incoming.oneTapPreset === 'boolean' ? { oneTapPreset: incoming.oneTapPreset } : {}),
          ...(typeof incoming.editorSafeDefault === 'boolean'
            ? { editorSafeDefault: incoming.editorSafeDefault }
            : {}),
          ...(incoming.defaultSubtitleLang ? { defaultSubtitleLang: incoming.defaultSubtitleLang } : {}),
          ...(typeof incoming.autoDownloadCaptions === 'boolean'
            ? { autoDownloadCaptions: incoming.autoDownloadCaptions }
            : {}),
          ...(typeof incoming.duplicateGuard === 'boolean'
            ? { duplicateGuard: incoming.duplicateGuard }
            : {}),
          ...(typeof incoming.dualWriteLyricsDefault === 'boolean'
            ? { dualWriteLyricsDefault: incoming.dualWriteLyricsDefault }
            : {}),
          ...(typeof incoming.downloadPath === 'string' && incoming.downloadPath.trim()
            ? { downloadPath: incoming.downloadPath.trim() }
            : {}),
          ...(typeof incoming.autoSubfolders === 'boolean'
            ? { autoSubfolders: incoming.autoSubfolders }
            : {}),
          ...(typeof incoming.sequentialCarouselNaming === 'boolean'
            ? { sequentialCarouselNaming: incoming.sequentialCarouselNaming }
            : {}),
        });
        showToast(tRef.current.toasts.importedJson, 'success');
        return true;
      } catch {
        showToast(tRef.current.toasts.importError, 'danger');
        return false;
      }
    },
    [showToast, updateSettings]
  );

  // Back guard: strictly ignore back while ShareSheet (activeAnalysis) is open — ONLY × closes it
  const triggerBack = useBackGuard({
    hasDialogOpen: activeDialog !== null || activeAnalysis !== null,
    closeTopDialog: () => {
      if (activeDialog !== null) {
        setActiveDialog(null);
      }
      // Intentionally do NOT close activeAnalysis on back press; only the × button closes ShareSheet
    },
    hasMultiSelect: selectedIds.size > 0,
    exitMultiSelect,
    hasSettingsSubPage: activeTab === 'settings' && settingsSubPage !== null,
    popSettingsSubPage: closeSettingsSubPage,
    isOnNonRootTab: activeTab !== 'home',
    goToHomeTab: () => setActiveTabState('home'),
    onExitHint: () => showToast(tRef.current.toasts.exitHint, 'neutral'),
  });

  const hasUpdate = Boolean(releaseInfo?.hasUpdate);
  const isUpdateBannerDismissed = Boolean(
    releaseInfo?.tagName && dismissedUpdateTag === releaseInfo.tagName
  );

  const value = useMemo<RasidContextValue>(
    () => ({
      settings,
      t,
      isRTL,
      isNative,
      isStandalone,
      updateSettings,
      cycleTheme,
      activeTab,
      setActiveTab,
      settingsSubPage,
      openSettingsSubPage,
      closeSettingsSubPage,
      downloads,
      trash,
      storageStats,
      refreshStorageStats,
      activeAnalysis,
      isAnalyzing,
      lastSanitizeInfo,
      analyzeAndOpenSheet,
      openDemoSheet,
      closeShareSheet,
      startDownload,
      pauseDownload,
      resumeDownload,
      cancelDownload,
      batchPause,
      batchResume,
      deleteItems,
      restoreItems,
      emptyTrash,
      cleanTempParts,
      updateYtDlpEngine,
      openInMada,
      openCompletedMedia,
      playerPromptItem,
      madaInstalled,
      confirmPlayerChoice,
      closePlayerPrompt,
      connectCookies,
      clearCookies,
      selectedIds,
      isMultiSelect: selectedIds.size > 0,
      toggleSelection,
      enterMultiSelect,
      exitMultiSelect,
      activeDialog,
      openDialog,
      closeDialog,
      toast,
      showToast,
      triggerBack,
      exportSettingsJson,
      importSettingsJson,
      installedAppInfo,
      releaseInfo,
      hasUpdate,
      isCheckingUpdates,
      checkForAppUpdates,
      isUpdateBannerDismissed,
      dismissUpdateBanner,
      openUpdateDownload,
      isKeyboardOpen,
      diagnostics,
      refreshDiagnostics,
    }),
    [
      activeAnalysis,
      activeDialog,
      activeTab,
      analyzeAndOpenSheet,
      batchPause,
      batchResume,
      cancelDownload,
      checkForAppUpdates,
      cleanTempParts,
      clearCookies,
      closeDialog,
      closePlayerPrompt,
      closeSettingsSubPage,
      closeShareSheet,
      confirmPlayerChoice,
      connectCookies,
      cycleTheme,
      deleteItems,
      diagnostics,
      dismissUpdateBanner,
      downloads,
      emptyTrash,
      enterMultiSelect,
      exitMultiSelect,
      exportSettingsJson,
      hasUpdate,
      importSettingsJson,
      installedAppInfo,
      isAnalyzing,
      isCheckingUpdates,
      isKeyboardOpen,
      isNative,
      isRTL,
      isStandalone,
      isUpdateBannerDismissed,
      lastSanitizeInfo,
      madaInstalled,
      openCompletedMedia,
      openDemoSheet,
      openDialog,
      openInMada,
      openSettingsSubPage,
      openUpdateDownload,
      pauseDownload,
      playerPromptItem,
      refreshDiagnostics,
      refreshStorageStats,
      releaseInfo,
      restoreItems,
      resumeDownload,
      selectedIds,
      setActiveTab,
      settings,
      settingsSubPage,
      showToast,
      startDownload,
      storageStats,
      t,
      toast,
      toggleSelection,
      trash,
      triggerBack,
      updateSettings,
      updateYtDlpEngine,
    ]
  );

  return <RasidContext.Provider value={value}>{children}</RasidContext.Provider>;
};

export function useRasidStore(): RasidContextValue {
  const ctx = useContext(RasidContext);
  if (!ctx) throw new Error('useRasidStore must be used inside RasidProvider');
  return ctx;
}
