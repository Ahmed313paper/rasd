import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ExternalLink, Play, Smartphone, X } from 'lucide-react';
import { useRasidStore } from '../store/useRasidStore';

/**
 * Sleek minimal default-player prompt modal (#0E0D0B / #E5BC8A) shown when
 * defaultPlayer === 'ask' and the user taps a completed video/audio/image card.
 */
export const PlayerPickerModal: React.FC = () => {
  const {
    isRTL,
    playerPromptItem,
    madaInstalled,
    closePlayerPrompt,
    confirmPlayerChoice,
  } = useRasidStore();

  const [selectedTarget, setSelectedTarget] = useState<'mada' | 'system'>('mada');

  useEffect(() => {
    if (playerPromptItem) {
      setSelectedTarget(madaInstalled ? 'mada' : 'system');
    }
  }, [playerPromptItem, madaInstalled]);

  return (
    <AnimatePresence>
      {playerPromptItem && (
        <>
          <motion.div
            key="player-picker-backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={closePlayerPrompt}
            className="fixed inset-0 z-[120]"
            style={{ backgroundColor: 'rgba(0, 0, 0, 0.72)' }}
          />

          <motion.div
            key="player-picker-sheet"
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-x-4 bottom-[calc(1.25rem+env(safe-area-inset-bottom,0px))] z-[130] mx-auto max-w-md rounded-3xl p-5 space-y-4"
            style={{
              backgroundColor: '#0E0D0B',
              border: '1px solid rgba(229, 188, 138, 0.24)',
              boxShadow: '0 20px 60px rgba(0,0,0,0.65)',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="player-picker-title"
          >
            {/* Header */}
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h2
                  id="player-picker-title"
                  className="text-[15.5px] font-bold"
                  style={{ color: '#FAF6F0' }}
                >
                  {isRTL ? 'اختيار مشغّل الوسائط' : 'Choose media player'}
                </h2>
                <p
                  className="mt-1 text-[12px] line-clamp-1"
                  style={{ color: '#A89F94' }}
                >
                  {playerPromptItem.title}
                </p>
              </div>
              <button
                type="button"
                onClick={closePlayerPrompt}
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 cursor-pointer"
                style={{
                  backgroundColor: 'rgba(255,255,255,0.06)',
                  color: '#FAF6F0',
                }}
                aria-label={isRTL ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Player Options */}
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={!madaInstalled}
                onClick={() => setSelectedTarget('mada')}
                className="w-full rounded-2xl p-3.5 flex items-center gap-3 text-start transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                style={{
                  backgroundColor:
                    selectedTarget === 'mada' && madaInstalled
                      ? 'rgba(229, 188, 138, 0.14)'
                      : 'rgba(255, 255, 255, 0.04)',
                  border: `1.5px solid ${
                    selectedTarget === 'mada' && madaInstalled
                      ? '#E5BC8A'
                      : 'rgba(255, 255, 255, 0.09)'
                  }`,
                }}
              >
                <span
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: '#E5BC8A',
                    color: '#1A140F',
                  }}
                >
                  <Play className="w-4 h-4 fill-current" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-bold" style={{ color: '#FAF6F0' }}>
                    {isRTL ? 'فتح في مدى (MADA)' : 'Open in MADA'}
                  </div>
                  <div className="text-[11.5px] mt-0.5" style={{ color: madaInstalled ? '#E5BC8A' : '#A89F94' }}>
                    {madaInstalled
                      ? isRTL
                        ? 'تشغيل فوري بدون نافذة اختيار · دعم الكلمات والترجمة'
                        : 'Instant playback · LRC & SRT support'
                      : isRTL
                      ? 'تطبيق مدى غير مثبّت على هذا الجهاز'
                      : 'MADA app is not installed'}
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSelectedTarget('system')}
                className="w-full rounded-2xl p-3.5 flex items-center gap-3 text-start transition-colors cursor-pointer"
                style={{
                  backgroundColor:
                    selectedTarget === 'system'
                      ? 'rgba(229, 188, 138, 0.14)'
                      : 'rgba(255, 255, 255, 0.04)',
                  border: `1.5px solid ${
                    selectedTarget === 'system'
                      ? '#E5BC8A'
                      : 'rgba(255, 255, 255, 0.09)'
                  }`,
                }}
              >
                <span
                  className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0"
                  style={{
                    backgroundColor: 'rgba(255, 255, 255, 0.08)',
                    color: '#FAF6F0',
                  }}
                >
                  <Smartphone className="w-4 h-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13.5px] font-bold" style={{ color: '#FAF6F0' }}>
                    {isRTL ? 'مشغّل آخر (النظام)' : 'Another player (System)'}
                  </div>
                  <div className="text-[11.5px] mt-0.5" style={{ color: '#A89F94' }}>
                    {isRTL ? 'اختيار أي مشغّل مثبّت عبر أندرويد' : 'Pick any installed Android player'}
                  </div>
                </div>
              </button>
            </div>

            {/* Two clean actions: Once vs Always */}
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => void confirmPlayerChoice(selectedTarget, false)}
                className="min-h-[44px] px-3 rounded-xl text-[13px] font-bold cursor-pointer transition-colors"
                style={{
                  backgroundColor: 'rgba(255, 255, 255, 0.08)',
                  color: '#FAF6F0',
                  border: '1px solid rgba(255, 255, 255, 0.12)',
                }}
              >
                {isRTL ? 'مرة واحدة' : 'Just once'}
              </button>
              <button
                type="button"
                onClick={() => void confirmPlayerChoice(selectedTarget, true)}
                className="min-h-[44px] px-3 rounded-xl text-[13px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                style={{
                  backgroundColor: '#E5BC8A',
                  color: '#1A140F',
                }}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{isRTL ? 'تثبيت كافتراضي دائماً' : 'Always use this'}</span>
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
};
