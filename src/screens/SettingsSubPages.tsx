import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Download,
  FolderOpen,
  KeyRound,
  QrCode,
  RefreshCw,
  RotateCcw,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import { MediaThumb } from '../components/MediaThumb';
import { MirvaLeafMark, RasidLogoMark } from '../components/RasidIcons';
import { APP_BUILD_SHA } from '../config/release';
import { writeClipboardText } from '../native/rasidBridge';
import { useRasidStore } from '../store/useRasidStore';
import type { DefaultPlayerMode, DefaultResolution, LanguageMode, ThemeMode } from '../types/rasid';
import { formatBytes, formatTrashRemaining } from '../utils/selectionLogic';

const PRESET_PATHS = [
  '/storage/emulated/0/Download/RASID',
  '/storage/emulated/0/Movies/RASID',
  '/storage/emulated/0/Music/RASID',
];

const ToggleRow: React.FC<{
  title: string;
  subtitle?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ title, subtitle, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    aria-pressed={checked}
    className="w-full rounded-2xl p-4 flex items-center justify-between gap-3 text-start cursor-pointer transition-colors"
    style={{
      backgroundColor: 'var(--card)',
      border: '1px solid var(--border)',
    }}
  >
    <div className="min-w-0">
      <div className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
        {title}
      </div>
      {subtitle && (
        <div className="mt-0.5 text-[12px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
          {subtitle}
        </div>
      )}
    </div>
    <span
      className="w-12 h-7 rounded-full p-1 shrink-0 flex items-center transition-colors"
      style={{
        backgroundColor: checked ? 'var(--accent)' : 'var(--border-strong)',
        justifyContent: checked ? 'flex-end' : 'flex-start',
      }}
    >
      <span
        className="w-5 h-5 rounded-full shadow-sm"
        style={{ backgroundColor: checked ? 'var(--accent-ink)' : '#FAF6F0' }}
      />
    </span>
  </button>
);

export const SettingsSubPages: React.FC = () => {
  const {
    t,
    isRTL,
    settings,
    updateSettings,
    settingsSubPage,
    closeSettingsSubPage,
    trash,
    restoreItems,
    deleteItems,
    emptyTrash,
    storageStats,
    cleanTempParts,
    updateYtDlpEngine,
    openDialog,
    exportSettingsJson,
    importSettingsJson,
    showToast,
    connectCookies,
    clearCookies,
    installedAppInfo,
    releaseInfo,
    hasUpdate,
    isCheckingUpdates,
    checkForAppUpdates,
    openUpdateDownload,
    diagnostics,
    refreshDiagnostics,
  } = useRasidStore();

  const [checkingEngine, setCheckingEngine] = useState(false);
  const [loadingDiag, setLoadingDiag] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (settingsSubPage === 'about') {
      setLoadingDiag(true);
      void refreshDiagnostics().finally(() => setLoadingDiag(false));
    }
  }, [refreshDiagnostics, settingsSubPage]);

  const dirSign = isRTL ? -1 : 1;
  const ExitIcon = isRTL ? ArrowLeft : ArrowRight;

  const pageTitle =
    settingsSubPage === 'quality'
      ? t.settings.cards.quality.title
      : settingsSubPage === 'trash'
      ? t.settings.cards.trash.title
      : settingsSubPage === 'appearance'
      ? t.settings.cards.appearance.title
      : settingsSubPage === 'storage'
      ? t.settings.cards.storage.title
      : settingsSubPage === 'about'
      ? t.settings.cards.about.title
      : '';

  const handleEngineUpdate = async () => {
    setCheckingEngine(true);
    try {
      await updateYtDlpEngine();
    } finally {
      setCheckingEngine(false);
    }
  };

  const handleCheckAppUpdate = async () => {
    await checkForAppUpdates(true);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    importSettingsJson(text);
    e.target.value = '';
  };

  const trashTotalBytes = trash.reduce((acc, entry) => acc + entry.item.totalBytes, 0);

  return (
    <AnimatePresence>
      {settingsSubPage && (
        <motion.div
          key={`subpage-${settingsSubPage}`}
          initial={{ x: `${dirSign * 100}%` }}
          animate={{ x: 0 }}
          exit={{ x: `${dirSign * 100}%` }}
          transition={{ duration: 0.18, ease: [0.32, 0.72, 0, 1] }}
          className="fixed inset-0 z-[60] flex flex-col overflow-hidden"
          style={{
            backgroundColor: 'var(--bg)',
            willChange: 'transform',
          }}
          role="region"
          aria-label={pageTitle}
        >
          {/* Independent Sub-Page Top Bar (top safe-area protected) */}
          <header
            className="pt-safe shrink-0"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              borderBottom: '1px solid var(--border)',
            }}
          >
            <div className="mx-auto max-w-2xl h-14 px-4 flex items-center justify-between gap-3">
              {/* Right (start in RTL): Sub-page title */}
              <h1 className="text-[16px] font-bold truncate" style={{ color: 'var(--text)' }}>
                {pageTitle}
              </h1>

              {/* Left (end in RTL): Exit/back arrow button (min 44x44px) */}
              <button
                type="button"
                onClick={closeSettingsSubPage}
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer transition-colors"
                style={{
                  color: 'var(--text)',
                  backgroundColor: 'var(--card-hover)',
                }}
                aria-label={t.settings.back}
              >
                <ExitIcon className="w-5 h-5" />
              </button>
            </div>
          </header>

          {/* Sub-Page Body */}
          <div className="flex-1 overflow-y-auto no-scrollbar pb-[calc(2rem+env(safe-area-inset-bottom,0px))]">
            <div className="mx-auto max-w-2xl px-4 pt-5 space-y-4">
              {/* 1. QUALITY */}
              {settingsSubPage === 'quality' && (
                <>
                  <div
                    className="rounded-2xl p-4 space-y-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="text-[13px] font-bold" style={{ color: 'var(--text)' }}>
                      {t.settings.quality.resolutionTitle}
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      {(['4K', '1440p', '1080p', '720p'] as DefaultResolution[]).map((res) => {
                        const active = settings.defaultResolution === res;
                        return (
                          <button
                            key={res}
                            type="button"
                            dir="ltr"
                            onClick={() => updateSettings({ defaultResolution: res })}
                            className="min-h-[44px] rounded-xl text-[13px] font-bold tabular-nums cursor-pointer"
                            style={{
                              backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                              color: active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                              border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                            }}
                          >
                            {res}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <ToggleRow
                    title={t.settings.quality.oneTapTitle}
                    subtitle={t.settings.quality.oneTapSub}
                    checked={settings.oneTapPreset}
                    onChange={(v) => updateSettings({ oneTapPreset: v })}
                  />

                  <ToggleRow
                    title={t.settings.quality.editorSafeTitle}
                    subtitle={t.settings.quality.editorSafeSub}
                    checked={settings.editorSafeDefault}
                    onChange={(v) => updateSettings({ editorSafeDefault: v })}
                  />

                  {/* Default Media Player Selector (Ask / MADA Always / System) */}
                  <div
                    className="rounded-2xl p-4 space-y-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div>
                      <div className="text-[13px] font-bold" style={{ color: 'var(--text)' }}>
                        {isRTL ? 'المشغّل الافتراضي' : 'Default media player'}
                      </div>
                      <div className="mt-0.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                        {isRTL
                          ? 'التطبيق الذي يفتح التحميلات المكتملة عند النقر عليها'
                          : 'App used when tapping completed downloads'}
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'ask', ar: 'سؤال كل مرة', en: 'Ask every time' },
                          { id: 'mada', ar: 'مدى دائماً', en: 'MADA always' },
                          { id: 'system', ar: 'مشغّل النظام', en: 'System player' },
                        ] as Array<{ id: DefaultPlayerMode; ar: string; en: string }>
                      ).map((opt) => {
                        const active = (settings.defaultPlayer ?? 'ask') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => updateSettings({ defaultPlayer: opt.id })}
                            className="min-h-[42px] px-2 rounded-xl text-[12px] font-bold cursor-pointer transition-colors"
                            style={{
                              backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                              color: active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                              border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                            }}
                          >
                            {isRTL ? opt.ar : opt.en}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div
                    className="rounded-2xl p-4 space-y-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="text-[13px] font-bold" style={{ color: 'var(--text)' }}>
                      {t.settings.quality.subtitleLangTitle}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {(['ar', 'en', 'off'] as const).map((langOpt) => {
                        const active = settings.defaultSubtitleLang === langOpt;
                        return (
                          <button
                            key={langOpt}
                            type="button"
                            onClick={() => updateSettings({ defaultSubtitleLang: langOpt })}
                            className="min-h-[42px] rounded-xl text-[13px] font-semibold cursor-pointer"
                            style={{
                              backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                              color: active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                              border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                            }}
                          >
                            {t.settings.quality.subtitleLangs[langOpt]}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <ToggleRow
                    title={t.settings.quality.autoCaptionsTitle}
                    subtitle={t.settings.quality.autoCaptionsSub}
                    checked={settings.autoDownloadCaptions}
                    onChange={(v) => updateSettings({ autoDownloadCaptions: v })}
                  />

                  <ToggleRow
                    title={t.settings.quality.duplicateGuardTitle}
                    subtitle={t.settings.quality.duplicateGuardSub}
                    checked={settings.duplicateGuard}
                    onChange={(v) => updateSettings({ duplicateGuard: v })}
                  />

                  <div
                    className="rounded-2xl p-4 space-y-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center gap-2">
                      <KeyRound className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span className="text-[14px] font-bold" style={{ color: 'var(--text)' }}>
                        {t.settings.quality.cookiesSection}
                      </span>
                    </div>
                    <p className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                      {t.settings.quality.cookiesSub}
                    </p>
                    <div className="space-y-2">
                      {(['youtube', 'instagram', 'facebook'] as const).map((plat) => {
                        const connected = settings.cookiesConfigured[plat];
                        return (
                          <div
                            key={plat}
                            className="rounded-xl p-2.5 flex items-center justify-between gap-2"
                            style={{
                              backgroundColor: connected ? 'var(--success-soft)' : 'var(--bg-elevated)',
                              border: `1px solid ${connected ? 'var(--success)' : 'var(--border)'}`,
                            }}
                          >
                            <div className="flex items-center gap-2 min-w-0 px-1">
                              <span className="text-[13px] font-bold capitalize" style={{ color: 'var(--text)' }}>
                                {plat === 'youtube' ? 'YouTube' : plat === 'instagram' ? 'Instagram' : 'Facebook'}
                              </span>
                              {connected && (
                                <span className="text-[11px] font-semibold" style={{ color: 'var(--success)' }}>
                                  · {t.settings.quality.connectedBadge}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  void connectCookies(plat);
                                }}
                                className="min-h-[36px] px-3 rounded-lg text-[12px] font-bold cursor-pointer"
                                style={{
                                  backgroundColor: '#E5BC8A',
                                  color: '#1A140F',
                                }}
                              >
                                {connected
                                  ? isRTL
                                    ? 'إعادة تسجيل الدخول'
                                    : 'Re-login'
                                  : t.settings.quality.connectCookies}
                              </button>
                              {connected && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    void clearCookies(plat);
                                  }}
                                  className="min-h-[36px] px-2.5 rounded-lg text-[12px] font-semibold cursor-pointer"
                                  style={{
                                    backgroundColor: 'var(--danger-soft)',
                                    color: 'var(--danger)',
                                  }}
                                >
                                  {isRTL ? 'مسح الجلسة' : 'Clear'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </>
              )}

              {/* 2. TRASH */}
              {settingsSubPage === 'trash' && (
                <>
                  {trash.length > 0 && (
                    <div className="flex items-center justify-between gap-3">
                      <span
                        className="text-[13px] font-semibold tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {t.settings.trash.itemsSummary(trash.length, formatBytes(trashTotalBytes))}
                      </span>
                      <button
                        type="button"
                        onClick={emptyTrash}
                        className="min-h-[40px] px-3.5 rounded-xl flex items-center gap-1.5 text-[12.5px] font-bold cursor-pointer"
                        style={{
                          backgroundColor: 'var(--danger-soft)',
                          color: 'var(--danger)',
                        }}
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{t.settings.trash.emptyAll}</span>
                      </button>
                    </div>
                  )}

                  {trash.length === 0 ? (
                    <div
                      className="rounded-3xl py-16 px-6 text-center"
                      style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                    >
                      <Trash2
                        className="w-9 h-9 mx-auto mb-3 opacity-50"
                        style={{ color: 'var(--text-muted)' }}
                      />
                      <h2 className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>
                        {t.settings.trash.emptyTitle}
                      </h2>
                      <p className="mt-1 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                        {t.settings.trash.emptySub}
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      {trash.map(({ item, expiresAt }) => (
                        <div
                          key={item.id}
                          className="rounded-2xl p-3.5 flex items-start gap-3"
                          style={{
                            backgroundColor: 'var(--card)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <MediaThumb theme={item.thumbTheme} className="w-14 h-14" compact />
                          <div className="flex-1 min-w-0">
                            <div
                              className="text-[13.5px] font-semibold line-clamp-2"
                              style={{ color: 'var(--text)' }}
                            >
                              {item.title}
                            </div>
                            <div
                              className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px]"
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <span dir="ltr" className="font-mono-tech tabular-nums">
                                {formatBytes(item.totalBytes)}
                              </span>
                              <span>·</span>
                              <span style={{ color: 'var(--accent)' }}>
                                {formatTrashRemaining(expiresAt, Date.now(), settings.language)}
                              </span>
                            </div>

                            <div className="mt-3 flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => restoreItems([item.id])}
                                className="min-h-[38px] px-3 rounded-xl flex items-center gap-1.5 text-[12px] font-bold cursor-pointer"
                                style={{
                                  backgroundColor: 'var(--accent)',
                                  color: 'var(--accent-ink)',
                                }}
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>{t.settings.trash.restore}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteItems([item.id], true)}
                                className="min-h-[38px] px-3 rounded-xl flex items-center gap-1.5 text-[12px] font-semibold cursor-pointer"
                                style={{
                                  backgroundColor: 'var(--danger-soft)',
                                  color: 'var(--danger)',
                                }}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>{t.settings.trash.deleteForever}</span>
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* 3. APPEARANCE */}
              {settingsSubPage === 'appearance' && (
                <>
                  <div className="space-y-2.5">
                    <h2 className="text-[13px] font-bold px-1" style={{ color: 'var(--text-secondary)' }}>
                      {t.settings.appearance.themeTitle}
                    </h2>
                    {(['oled', 'dark', 'light'] as ThemeMode[]).map((mode) => {
                      const active = settings.theme === mode;
                      const swatch =
                        mode === 'oled' ? '#000000' : mode === 'dark' ? '#141210' : '#FAF6F0';
                      return (
                        <button
                          key={mode}
                          type="button"
                          onClick={() => updateSettings({ theme: mode })}
                          className="w-full rounded-2xl p-4 flex items-center justify-between gap-3 text-start cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--card)',
                            border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                          }}
                        >
                          <div className="flex items-center gap-3.5">
                            <span
                              className="w-10 h-10 rounded-xl shrink-0 border"
                              style={{
                                backgroundColor: swatch,
                                borderColor: 'rgba(229,188,138,0.4)',
                              }}
                            />
                            <div>
                              <div className="text-[14.5px] font-bold" style={{ color: 'var(--text)' }}>
                                {t.settings.appearance.themes[mode].label}
                              </div>
                              <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                                {t.settings.appearance.themes[mode].sub}
                              </div>
                            </div>
                          </div>
                          {active && <Check className="w-5 h-5" style={{ color: 'var(--accent)' }} />}
                        </button>
                      );
                    })}
                  </div>

                  <div className="space-y-2.5 pt-2">
                    <h2 className="text-[13px] font-bold px-1" style={{ color: 'var(--text-secondary)' }}>
                      {t.settings.appearance.languageTitle}
                    </h2>
                    {(['ar', 'en'] as LanguageMode[]).map((lang) => {
                      const active = settings.language === lang;
                      return (
                        <button
                          key={lang}
                          type="button"
                          onClick={() => updateSettings({ language: lang })}
                          className="w-full rounded-2xl p-4 flex items-center justify-between gap-3 text-start cursor-pointer"
                          style={{
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--card)',
                            border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                          }}
                        >
                          <div>
                            <div className="text-[14.5px] font-bold" style={{ color: 'var(--text)' }}>
                              {t.settings.appearance.langs[lang].label}
                            </div>
                            <div className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                              {t.settings.appearance.langs[lang].sub}
                            </div>
                          </div>
                          {active && <Check className="w-5 h-5" style={{ color: 'var(--accent)' }} />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {/* 4. STORAGE & PATH */}
              {settingsSubPage === 'storage' && (
                <>
                  <div
                    className="rounded-2xl p-4 space-y-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-bold" style={{ color: 'var(--text)' }}>
                        {t.settings.storage.pathTitle}
                      </span>
                      <span
                        dir="ltr"
                        className="text-[11.5px] font-mono-tech tabular-nums"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {t.settings.storage.freeSpaceLabel}: {formatBytes(storageStats.freeDeviceBytes, 1)}
                      </span>
                    </div>

                    <div
                      dir="ltr"
                      className="rounded-xl px-3.5 py-2.5 text-[12px] font-mono-tech truncate selectable-text"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--accent)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {settings.downloadPath}
                    </div>

                    <button
                      type="button"
                      onClick={() => openDialog({ type: 'dirPicker' })}
                      className="w-full min-h-[44px] rounded-xl flex items-center justify-center gap-2 text-[13px] font-bold cursor-pointer"
                      style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                    >
                      <FolderOpen className="w-4 h-4" />
                      <span>{t.settings.storage.changePath}</span>
                    </button>

                    <div className="pt-1 space-y-1.5">
                      <div className="text-[11.5px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                        {t.settings.storage.presetsTitle}
                      </div>
                      <div className="grid grid-cols-1 gap-1.5">
                        {PRESET_PATHS.map((preset) => {
                          const active = settings.downloadPath === preset;
                          return (
                            <button
                              key={preset}
                              type="button"
                              dir="ltr"
                              onClick={() => {
                                updateSettings({ downloadPath: preset });
                                showToast(t.toasts.dirUpdated, 'success');
                              }}
                              className="min-h-[40px] rounded-xl px-3 text-start font-mono-tech text-[11.5px] flex items-center justify-between gap-2 cursor-pointer"
                              style={{
                                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                color: active ? 'var(--accent)' : 'var(--text-secondary)',
                                border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                              }}
                            >
                              <span className="truncate">{preset}</span>
                              {active && <Check className="w-4 h-4 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <ToggleRow
                    title={t.settings.storage.subfoldersTitle}
                    subtitle={t.settings.storage.subfoldersSub}
                    checked={settings.autoSubfolders}
                    onChange={(v) => updateSettings({ autoSubfolders: v })}
                  />

                  {/* Cleanup .part temp files */}
                  <div
                    className="rounded-2xl p-4 flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div>
                      <div className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
                        {t.settings.storage.tempPartsTitle}
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 text-[12px] font-mono-tech tabular-nums"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {storageStats.tempPartsCount} files · {formatBytes(storageStats.tempPartsBytes)}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={storageStats.tempPartsCount === 0}
                      onClick={cleanTempParts}
                      className="min-h-[42px] px-4 rounded-xl text-[12.5px] font-bold disabled:opacity-40 cursor-pointer"
                      style={{
                        backgroundColor: 'var(--card-hover)',
                        color: 'var(--text)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {t.settings.storage.cleanNow}
                    </button>
                  </div>

                  {/* In-App yt-dlp Engine Update */}
                  <div
                    className="rounded-2xl p-4 flex items-center justify-between gap-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div>
                      <div className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
                        {t.settings.storage.engineTitle}
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 text-[12px] font-mono-tech tabular-nums"
                        style={{ color: 'var(--accent)' }}
                      >
                        v{settings.ytDlpVersion}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={checkingEngine}
                      onClick={handleEngineUpdate}
                      className="min-h-[42px] px-3.5 rounded-xl flex items-center gap-1.5 text-[12.5px] font-bold cursor-pointer disabled:opacity-60"
                      style={{
                        backgroundColor: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }}
                    >
                      <RefreshCw className={`w-4 h-4 ${checkingEngine ? 'animate-spin' : ''}`} />
                      <span>
                        {checkingEngine
                          ? t.settings.storage.checkingEngine
                          : t.settings.storage.updateEngine}
                      </span>
                    </button>
                  </div>

                  {/* Export / Import JSON Settings Backup */}
                  <div
                    className="rounded-2xl p-4 space-y-3"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="text-[14px] font-semibold" style={{ color: 'var(--text)' }}>
                      {t.settings.storage.backupTitle}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={exportSettingsJson}
                        className="min-h-[44px] rounded-xl flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <Download className="w-4 h-4" />
                        <span>{t.settings.storage.exportJson}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="min-h-[44px] rounded-xl flex items-center justify-center gap-2 text-[13px] font-semibold cursor-pointer"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <Upload className="w-4 h-4" />
                        <span>{t.settings.storage.importJson}</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="application/json,.json"
                        onChange={handleImportFile}
                        className="hidden"
                      />
                    </div>
                  </div>
                </>
              )}

              {/* 5. ABOUT & UPDATES */}
              {settingsSubPage === 'about' && (
                <>
                  {/* App Card */}
                  <div
                    className="rounded-3xl p-5 space-y-4"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center gap-3.5">
                      <div
                        className="w-14 h-14 rounded-2xl flex items-center justify-center shrink-0"
                        style={{ backgroundColor: '#E5BC8A' }}
                      >
                        <RasidLogoMark className="w-9 h-9" color="#FFFFFF" accentOpacity={0.85} />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-[19px] font-bold leading-tight" style={{ color: 'var(--text)' }}>
                          راصد · RASID
                        </h2>
                        <p
                          className="mt-1 text-[12.5px] font-medium"
                          style={{ color: 'var(--text-secondary)' }}
                        >
                          {isRTL
                            ? `تطبيق أندرويد أصلي · Capacitor APK v${installedAppInfo.versionName}`
                            : `Native Android App · Capacitor APK v${installedAppInfo.versionName}`}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={isCheckingUpdates}
                      onClick={handleCheckAppUpdate}
                      className="w-full min-h-[46px] rounded-xl flex items-center justify-center gap-2 text-[13.5px] font-bold cursor-pointer disabled:opacity-60 transition-transform active:scale-[0.98]"
                      style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                    >
                      <RefreshCw className={`w-4 h-4 ${isCheckingUpdates ? 'animate-spin' : ''}`} />
                      <span>
                        {isCheckingUpdates
                          ? t.settings.about.checking
                          : isRTL
                          ? 'فحص التحديثات الآن'
                          : 'Check for updates now'}
                      </span>
                    </button>

                    {releaseInfo && !hasUpdate && (
                      <div
                        className="rounded-xl px-3.5 py-2.5 text-[12.5px]"
                        style={{
                          backgroundColor: 'var(--bg-elevated)',
                          color: 'var(--text-secondary)',
                          border: '1px solid var(--border)',
                        }}
                      >
                        <span className="font-semibold" style={{ color: 'var(--success)' }}>
                          {t.settings.about.upToDate}
                        </span>
                        <span dir="ltr" className="ms-1.5 font-mono-tech text-[11.5px]" style={{ color: 'var(--text-muted)' }}>
                          (v{installedAppInfo.versionName})
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Update Available Card */}
                  {hasUpdate && releaseInfo && (
                    <div
                      className="rounded-2xl p-4 space-y-3"
                      style={{
                        backgroundColor: 'var(--card)',
                        border: '1.5px solid #E5BC8A',
                      }}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          dir="ltr"
                          className="px-2 py-0.5 rounded-full text-[10.5px] font-bold tracking-wide"
                          style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                        >
                          NEW
                        </span>
                        <span className="text-[14px] font-bold" style={{ color: 'var(--text)' }}>
                          {isRTL
                            ? `تحديث جديد متاح: ${releaseInfo.tagName}`
                            : `New update available: ${releaseInfo.tagName}`}
                        </span>
                      </div>

                      <p className="text-[12.5px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                        {isRTL ? releaseInfo.notesAr : releaseInfo.notesEn}
                      </p>

                      <button
                        type="button"
                        onClick={() => {
                          void openUpdateDownload();
                        }}
                        className="w-full min-h-[46px] rounded-xl flex items-center justify-center gap-2 text-[13.5px] font-bold cursor-pointer transition-transform active:scale-[0.98]"
                        style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                      >
                        <Download className="w-4 h-4" />
                        <span>
                          {isRTL
                            ? `تحديث التطبيق الآن (v${releaseInfo.latestVersion})`
                            : `Update App Now (v${releaseInfo.latestVersion})`}
                        </span>
                      </button>
                    </div>
                  )}

                  {/* Repository & QR Share */}
                  <div
                    className="rounded-2xl p-4 space-y-2.5"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="text-[12px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                      {t.settings.about.repoLabel}
                    </div>
                    <div
                      dir="ltr"
                      className="text-[11.5px] font-mono-tech truncate selectable-text"
                      style={{ color: 'var(--text-secondary)' }}
                    >
                      {settings.githubRepoUrl}
                    </div>
                    <button
                      type="button"
                      onClick={() => openDialog({ type: 'qr' })}
                      className="w-full min-h-[44px] rounded-xl flex items-center justify-center gap-2 text-[13px] font-bold cursor-pointer"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <QrCode className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                      <span>{t.settings.about.shareQr}</span>
                    </button>
                  </div>

                  {/* Copyable Engine Diagnostics Card (سجل التشخيص) */}
                  <div
                    className="rounded-2xl p-4 space-y-2.5"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Terminal className="w-4 h-4" style={{ color: 'var(--accent)' }} />
                        <span className="text-[13.5px] font-bold" style={{ color: 'var(--text)' }}>
                          {isRTL ? 'سجل التشخيص' : 'Engine Diagnostics'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={loadingDiag}
                          onClick={() => {
                            setLoadingDiag(true);
                            void refreshDiagnostics().finally(() => setLoadingDiag(false));
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-semibold cursor-pointer"
                          style={{
                            backgroundColor: 'var(--bg-elevated)',
                            color: 'var(--text-secondary)',
                            border: '1px solid var(--border)',
                          }}
                        >
                          <RefreshCw className={`w-3 h-3 ${loadingDiag ? 'animate-spin' : ''}`} />
                          <span>{isRTL ? 'تحديث' : 'Refresh'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const text = [
                              `App: ${installedAppInfo.packageId} v${installedAppInfo.versionName} (${installedAppInfo.versionCode})`,
                              `yt-dlp init: ${diagnostics?.ytDlpInitOk ? 'OK' : `FAIL (${diagnostics?.ytDlpInitError ?? 'unknown'})`}`,
                              `yt-dlp version: ${diagnostics?.ytDlpVersion ?? 'unknown'}`,
                              `FFmpeg init: ${diagnostics?.ffmpegInitOk ? 'OK' : `FAIL (${diagnostics?.ffmpegInitError ?? 'unknown'})`}`,
                              `Last op: ${diagnostics?.lastOperation ?? 'none'}`,
                              `Last error: ${diagnostics?.lastError ?? 'none'}`,
                            ].join('\n');
                            void writeClipboardText(text).then((ok) => {
                              showToast(
                                ok
                                  ? isRTL
                                    ? 'تم نسخ سجل التشخيص'
                                    : 'Diagnostics copied'
                                  : isRTL
                                  ? 'تعذّر النسخ'
                                  : 'Copy failed',
                                ok ? 'success' : 'danger'
                              );
                            });
                          }}
                          className="min-h-[32px] px-2.5 rounded-lg flex items-center gap-1 text-[11.5px] font-bold cursor-pointer"
                          style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                        >
                          <Copy className="w-3 h-3" />
                          <span>{isRTL ? 'نسخ' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    <div
                      dir="ltr"
                      className="rounded-xl p-3 text-[11px] font-mono-tech space-y-1 break-words selectable-text"
                      style={{
                        backgroundColor: 'var(--bg-elevated)',
                        color: 'var(--text-secondary)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      <div>
                        yt-dlp:{' '}
                        <span style={{ color: diagnostics?.ytDlpInitOk ? 'var(--success)' : 'var(--danger)' }}>
                          {diagnostics
                            ? diagnostics.ytDlpInitOk
                              ? `OK (${diagnostics.ytDlpVersion})`
                              : `ERROR: ${diagnostics.ytDlpInitError ?? 'failed'}`
                            : 'loading…'}
                        </span>
                      </div>
                      <div>
                        FFmpeg:{' '}
                        <span style={{ color: diagnostics?.ffmpegInitOk ? 'var(--success)' : 'var(--danger)' }}>
                          {diagnostics
                            ? diagnostics.ffmpegInitOk
                              ? 'OK'
                              : `ERROR: ${diagnostics.ffmpegInitError ?? 'failed'}`
                            : 'loading…'}
                        </span>
                      </div>
                      <div>
                        Last error:{' '}
                        <span style={{ color: diagnostics?.lastError ? 'var(--danger)' : 'var(--text-muted)' }}>
                          {diagnostics?.lastError
                            ? `[${diagnostics.lastOperation ?? 'op'}] ${diagnostics.lastError}`
                            : 'None'}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Ecosystem Footer Card */}
                  <div
                    className="rounded-2xl p-4 flex items-center gap-3.5"
                    style={{ backgroundColor: 'var(--card)', border: '1px solid var(--border)' }}
                  >
                    <div
                      className="w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
                      style={{ backgroundColor: 'var(--bg-elevated)' }}
                    >
                      <MirvaLeafMark className="w-7 h-7" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-[14px] font-bold" style={{ color: 'var(--text)' }}>
                        MIRVA ميرفا
                      </div>
                      <div
                        dir="ltr"
                        className="mt-0.5 text-[11.5px] font-mono-tech tabular-nums truncate"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {installedAppInfo.packageId} • v{installedAppInfo.versionName} ({installedAppInfo.versionCode}) · Build: {APP_BUILD_SHA}
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
