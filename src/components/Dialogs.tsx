import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, FolderOpen, KeyRound, Smartphone, X } from 'lucide-react';
import { GITHUB_RELEASES_PAGE, GITHUB_REPO } from '../config/release';
import { useRasidStore } from '../store/useRasidStore';
import { RasidLogoMark, ShareQrSvg } from './RasidIcons';

const PRESET_DIRS = [
  '/storage/emulated/0/Download/RASID',
  '/storage/emulated/0/Movies/RASID',
  '/storage/emulated/0/Music/RASID',
];

export const Dialogs: React.FC = () => {
  const {
    activeDialog,
    closeDialog,
    t,
    settings,
    updateSettings,
    connectCookies,
    showToast,
  } = useRasidStore();

  const [customPath, setCustomPath] = useState(settings.downloadPath);

  useEffect(() => {
    if (activeDialog?.type === 'dirPicker') {
      setCustomPath(settings.downloadPath);
    }
  }, [activeDialog, settings.downloadPath]);

  const isVisible = activeDialog !== null && activeDialog.type !== 'deleteConfirm';

  return (
    <AnimatePresence>
      {isVisible && (
        <>
          <motion.div
            key="modal-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={closeDialog}
            className="fixed inset-0 z-[120]"
            style={{ backgroundColor: 'var(--scrim)' }}
          />

          <motion.div
            key="modal-card"
            initial={{ opacity: 0, scale: 0.94, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-x-4 top-1/2 -translate-y-1/2 z-[130] mx-auto max-w-md rounded-3xl p-5"
            style={{
              backgroundColor: 'var(--card)',
              border: '1px solid var(--border-strong)',
              boxShadow: '0 24px 64px rgba(0,0,0,0.45)',
            }}
            role="dialog"
            aria-modal="true"
          >
            <button
              type="button"
              onClick={closeDialog}
              className="absolute top-4 end-4 min-w-[36px] min-h-[36px] rounded-xl flex items-center justify-center cursor-pointer"
              style={{ backgroundColor: 'var(--card-hover)', color: 'var(--text-secondary)' }}
              aria-label={t.dialogs.close}
            >
              <X className="w-4 h-4" />
            </button>

            {/* Smart Web APK Modal */}
            {activeDialog?.type === 'apk' && (
              <div>
                <div className="flex items-center gap-3 pe-10">
                  <div
                    className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: '#E5BC8A' }}
                  >
                    <RasidLogoMark className="w-8 h-8" color="#1A140F" accentOpacity={0.78} />
                  </div>
                  <div>
                    <h2 className="text-[17px] font-bold" style={{ color: 'var(--text)' }}>
                      {t.dialogs.apkTitle}
                    </h2>
                    <p className="text-[12px] mt-0.5" style={{ color: 'var(--text-secondary)' }}>
                      {t.dialogs.apkSub}
                    </p>
                  </div>
                </div>

                <ul className="mt-4 space-y-2.5 text-[13px]" style={{ color: 'var(--text-secondary)' }}>
                  {t.dialogs.apkFeatures.map((feat, i) => (
                    <li key={i} className="flex items-start gap-2.5">
                      <Check
                        className="w-4 h-4 mt-0.5 shrink-0"
                        style={{ color: 'var(--accent)' }}
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>

                <button
                  type="button"
                  onClick={() => {
                    closeDialog();
                    showToast(`${t.toasts.apkSimulated} · ${GITHUB_REPO}`, 'accent');
                  }}
                  className="mt-5 w-full min-h-[48px] rounded-2xl flex items-center justify-center gap-2 text-[14px] font-bold cursor-pointer"
                  style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                >
                  <Smartphone className="w-4 h-4" />
                  <span>{t.dialogs.apkDownloadBtn}</span>
                </button>
              </div>
            )}

            {/* Cookies Local Session Dialog */}
            {activeDialog?.type === 'cookies' && (
              <div>
                <div className="flex items-center gap-3 pe-10">
                  <div
                    className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <KeyRound className="w-5 h-5" />
                  </div>
                  <h2 className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>
                    {t.dialogs.cookiesTitle(
                      activeDialog.platform === 'instagram' ? 'Instagram' : 'Facebook'
                    )}
                  </h2>
                </div>

                <p className="mt-3 text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                  {t.dialogs.cookiesDesc}
                </p>
                <p
                  className="mt-2.5 text-[12px] rounded-xl p-3"
                  style={{
                    backgroundColor: 'var(--bg-elevated)',
                    color: 'var(--text-muted)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {t.dialogs.cookiesNote}
                </p>

                <div className="mt-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => connectCookies(activeDialog.platform)}
                    className="flex-1 min-h-[46px] rounded-xl text-[13.5px] font-bold cursor-pointer"
                    style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                  >
                    {t.dialogs.connectConfirm}
                  </button>
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="min-h-[46px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--card-hover)', color: 'var(--text-secondary)' }}
                  >
                    {t.dialogs.cancel}
                  </button>
                </div>
              </div>
            )}

            {/* Custom Directory Picker Dialog */}
            {activeDialog?.type === 'dirPicker' && (
              <div>
                <div className="flex items-center gap-3 pe-10">
                  <div
                    className="w-11 h-11 rounded-2xl flex items-center justify-center shrink-0"
                    style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                  >
                    <FolderOpen className="w-5 h-5" />
                  </div>
                  <h2 className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>
                    {t.dialogs.dirPickerTitle}
                  </h2>
                </div>

                <div className="mt-4">
                  <input
                    type="search"
                    dir="ltr"
                    autoComplete="off"
                    value={customPath}
                    onChange={(e) => setCustomPath(e.target.value)}
                    placeholder={t.dialogs.dirCustomPlaceholder}
                    className="w-full min-h-[46px] rounded-xl px-3.5 text-[12.5px] font-mono-tech"
                    style={{
                      backgroundColor: 'var(--bg-elevated)',
                      color: 'var(--text)',
                      border: '1px solid var(--border-strong)',
                    }}
                  />
                </div>

                <div className="mt-3 space-y-2">
                  {PRESET_DIRS.map((dir) => (
                    <button
                      key={dir}
                      type="button"
                      onClick={() => setCustomPath(dir)}
                      className="w-full min-h-[42px] rounded-xl px-3 text-start font-mono-tech text-[11.5px] flex items-center justify-between gap-2 cursor-pointer"
                      dir="ltr"
                      style={{
                        backgroundColor:
                          customPath === dir ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                        color: customPath === dir ? 'var(--accent)' : 'var(--text-secondary)',
                        border: `1px solid ${
                          customPath === dir ? 'var(--accent)' : 'var(--border)'
                        }`,
                      }}
                    >
                      <span className="truncate">{dir}</span>
                      {customPath === dir && <Check className="w-4 h-4 shrink-0" />}
                    </button>
                  ))}
                </div>

                <div className="mt-5 flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      const next = customPath.trim() || PRESET_DIRS[0];
                      updateSettings({ downloadPath: next });
                      closeDialog();
                      showToast(t.toasts.dirUpdated, 'success');
                    }}
                    className="flex-1 min-h-[46px] rounded-xl text-[13.5px] font-bold cursor-pointer"
                    style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
                  >
                    {t.dialogs.save}
                  </button>
                  <button
                    type="button"
                    onClick={closeDialog}
                    className="min-h-[46px] px-4 rounded-xl text-[13px] font-semibold cursor-pointer"
                    style={{ backgroundColor: 'var(--card-hover)', color: 'var(--text-secondary)' }}
                  >
                    {t.dialogs.cancel}
                  </button>
                </div>
              </div>
            )}

            {/* Share QR Dialog */}
            {activeDialog?.type === 'qr' && (
              <div className="text-center">
                <h2 className="text-[17px] font-bold pe-8" style={{ color: 'var(--text)' }}>
                  {t.dialogs.qrTitle}
                </h2>
                <p className="mt-1 text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                  {t.dialogs.qrSub}
                </p>

                <div className="mt-5 flex justify-center">
                  <div className="p-3 rounded-2xl bg-white inline-block">
                    <ShareQrSvg value={GITHUB_RELEASES_PAGE} className="w-44 h-44" />
                  </div>
                </div>

                <p
                  dir="ltr"
                  className="mt-3 text-[12px] font-mono-tech font-medium"
                  style={{ color: 'var(--accent)' }}
                >
                  github.com/{GITHUB_REPO}/releases
                </p>
              </div>
            )}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
