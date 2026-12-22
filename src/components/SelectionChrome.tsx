import React from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, ArrowRight, Pause, Play, Trash2 } from 'lucide-react';
import { useRasidStore } from '../store/useRasidStore';
import { computeSelectionActions } from '../utils/selectionLogic';

export const SelectionChrome: React.FC = () => {
  const {
    t,
    isRTL,
    downloads,
    selectedIds,
    isMultiSelect,
    exitMultiSelect,
    batchPause,
    batchResume,
    openDialog,
    activeDialog,
    closeDialog,
    deleteItems,
  } = useRasidStore();

  const actions = computeSelectionActions(downloads, selectedIds);
  const ExitIcon = isRTL ? ArrowLeft : ArrowRight;

  const isDeleteSheetOpen = activeDialog?.type === 'deleteConfirm';
  const deleteIds = isDeleteSheetOpen ? activeDialog.ids : [];

  return (
    <>
      {/* Selection Top Bar (z-110) — slides smoothly in when main TopBar slides out */}
      <AnimatePresence>
        {isMultiSelect && (
          <motion.div
            key="selection-top-bar"
            initial={{ y: '-100%', opacity: 0.9 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '-100%', opacity: 0.9 }}
            transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
            className="fixed top-0 inset-x-0 z-[110] pt-safe"
            style={{
              backgroundColor: 'var(--card)',
              borderBottom: '1px solid var(--border-strong)',
            }}
            role="toolbar"
            aria-label="Selection header"
          >
            <div className="mx-auto max-w-3xl h-14 px-4 flex items-center justify-between">
              {/* Right (start in RTL): Selected count */}
              <span
                className="text-[15px] font-bold tabular-nums"
                style={{ color: 'var(--text)' }}
              >
                {t.downloads.selectedCount(actions.count)}
              </span>

              {/* Left (end in RTL): Exit arrow button (min 44x44px) */}
              <button
                type="button"
                onClick={exitMultiSelect}
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center cursor-pointer transition-colors"
                style={{
                  color: 'var(--text)',
                  backgroundColor: 'var(--card-hover)',
                }}
                aria-label={t.downloads.exitSelection}
              >
                <ExitIcon className="w-5 h-5" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Selection Bottom Toolbar (z-110) — exactly 3 clear actions */}
      <AnimatePresence>
        {isMultiSelect && (
          <motion.div
            key="selection-bottom-bar"
            initial={{ y: '100%', opacity: 0.95 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0.95 }}
            transition={{ duration: 0.22, ease: [0.32, 0.72, 0, 1] }}
            className="fixed bottom-0 inset-x-0 z-[110] pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] pt-2.5"
            style={{
              backgroundColor: 'var(--card)',
              borderTop: '1px solid var(--border-strong)',
            }}
            role="toolbar"
            aria-label="Selection actions"
          >
            <div className="mx-auto max-w-3xl px-4 grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={!actions.canDelete}
                onClick={() => openDialog({ type: 'deleteConfirm', ids: Array.from(selectedIds) })}
                className="min-h-[48px] rounded-xl flex items-center justify-center gap-2 text-[13.5px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                style={{
                  backgroundColor: 'var(--danger-soft)',
                  color: 'var(--danger)',
                }}
              >
                <Trash2 className="w-4 h-4" />
                <span>{t.downloads.deleteAction}</span>
              </button>

              <button
                type="button"
                disabled={!actions.canPause}
                onClick={() => batchPause(Array.from(selectedIds))}
                className="min-h-[48px] rounded-xl flex items-center justify-center gap-2 text-[13.5px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                style={{
                  backgroundColor: 'var(--card-hover)',
                  color: 'var(--text)',
                  border: '1px solid var(--border)',
                }}
              >
                <Pause className="w-4 h-4" />
                <span>{t.downloads.pauseAction}</span>
              </button>

              <button
                type="button"
                disabled={!actions.canResume}
                onClick={() => batchResume(Array.from(selectedIds))}
                className="min-h-[48px] rounded-xl flex items-center justify-center gap-2 text-[13.5px] font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                style={{
                  backgroundColor: actions.canResume ? 'var(--accent)' : 'var(--card-hover)',
                  color: actions.canResume ? 'var(--accent-ink)' : 'var(--text)',
                  border: actions.canResume ? 'none' : '1px solid var(--border)',
                }}
              >
                <Play className="w-4 h-4" />
                <span>{t.downloads.resumeAction}</span>
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Compact Bottom Delete Confirmation Sheet */}
      <AnimatePresence>
        {isDeleteSheetOpen && (
          <>
            <motion.div
              key="del-backdrop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={closeDialog}
              className="fixed inset-0 z-[120]"
              style={{ backgroundColor: 'var(--scrim)' }}
            />
            <motion.div
              key="del-sheet"
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 400, damping: 36 }}
              className="fixed bottom-0 inset-x-0 z-[130] mx-auto max-w-xl rounded-t-3xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]"
              style={{
                backgroundColor: 'var(--card)',
                borderTop: '1px solid var(--border-strong)',
              }}
              role="dialog"
              aria-modal="true"
              aria-labelledby="delete-sheet-title"
            >
              <div
                className="w-10 h-1 rounded-full mx-auto mb-4"
                style={{ backgroundColor: 'var(--border-strong)' }}
              />
              <h2
                id="delete-sheet-title"
                className="text-[17px] font-bold"
                style={{ color: 'var(--text)' }}
              >
                {t.downloads.deleteSheetTitle(deleteIds.length)}
              </h2>
              <p
                className="mt-1 text-[13px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t.downloads.deleteSheetSub}
              </p>

              <div className="mt-4 space-y-2.5">
                <button
                  type="button"
                  onClick={() => deleteItems(deleteIds, false)}
                  className="w-full min-h-[58px] rounded-2xl px-4 py-3 text-start cursor-pointer transition-colors"
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--accent-ink)',
                  }}
                >
                  <div className="text-[14px] font-bold">{t.downloads.moveToTrash}</div>
                  <div className="text-[12px] opacity-80">{t.downloads.moveToTrashSub}</div>
                </button>

                <button
                  type="button"
                  onClick={() => deleteItems(deleteIds, true)}
                  className="w-full min-h-[58px] rounded-2xl px-4 py-3 text-start cursor-pointer transition-colors"
                  style={{
                    backgroundColor: 'var(--danger-soft)',
                    color: 'var(--danger)',
                    border: '1px solid rgba(226,109,90,0.28)',
                  }}
                >
                  <div className="text-[14px] font-bold">{t.downloads.deletePermanent}</div>
                  <div className="text-[12px] opacity-85">{t.downloads.deletePermanentSub}</div>
                </button>

                <button
                  type="button"
                  onClick={closeDialog}
                  className="w-full min-h-[46px] rounded-xl text-[13.5px] font-semibold cursor-pointer"
                  style={{
                    backgroundColor: 'var(--card-hover)',
                    color: 'var(--text-secondary)',
                  }}
                >
                  {t.dialogs.cancel}
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
};
