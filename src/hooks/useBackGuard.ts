import { useCallback, useEffect, useRef } from 'react';
import { rasidBridge } from '../native/rasidBridge';

export interface BackGuardHandlers {
  hasDialogOpen: boolean;
  closeTopDialog: () => void;
  hasMultiSelect: boolean;
  exitMultiSelect: () => void;
  hasSettingsSubPage: boolean;
  popSettingsSubPage: () => void;
  isOnNonRootTab: boolean;
  goToHomeTab: () => void;
  onExitHint: () => void;
  onExitConfirmed?: () => void;
}

/**
 * Centralized ref-based Back Guard state machine.
 * Never relies on stale React closures or window.history.back().
 * Priority order:
 *   1) Dialogs / Confirm / ShareSheet
 *   2) Multi-Select Mode
 *   3) Settings Sub-Page
 *   4) Non-root Tab -> Home
 *   5) Double-back exit hint (2000ms)
 */
export function useBackGuard(handlers: BackGuardHandlers): () => void {
  const handlersRef = useRef<BackGuardHandlers>(handlers);
  const lastBackTsRef = useRef<number>(0);

  useEffect(() => {
    handlersRef.current = handlers;
  }, [handlers]);

  const handleBack = useCallback(() => {
    const h = handlersRef.current;

    if (h.hasDialogOpen) {
      h.closeTopDialog();
      return;
    }

    if (h.hasMultiSelect) {
      h.exitMultiSelect();
      return;
    }

    if (h.hasSettingsSubPage) {
      h.popSettingsSubPage();
      return;
    }

    if (h.isOnNonRootTab) {
      h.goToHomeTab();
      return;
    }

    const now = Date.now();
    if (now - lastBackTsRef.current <= 2000) {
      lastBackTsRef.current = 0;
      h.onExitConfirmed?.();
    } else {
      lastBackTsRef.current = now;
      h.onExitHint();
    }
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const target = event.target as HTMLElement | null;
      // Allow clearing text inputs normally if they have focus and no overlay is open
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') &&
        !handlersRef.current.hasDialogOpen &&
        !handlersRef.current.hasMultiSelect &&
        !handlersRef.current.hasSettingsSubPage
      ) {
        target.blur();
        return;
      }
      event.preventDefault();
      handleBack();
    };

    window.addEventListener('keydown', onKeyDown);
    const unsubNative = rasidBridge.addListener('hardwareBackPressed', handleBack);

    return () => {
      window.removeEventListener('keydown', onKeyDown);
      unsubNative();
    };
  }, [handleBack]);

  return handleBack;
}
