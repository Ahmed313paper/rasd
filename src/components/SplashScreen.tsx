import React, { useEffect, useState } from 'react';
import { SplashScreen as CapacitorSplashScreen } from '@capacitor/splash-screen';
import { motion, useReducedMotion } from 'framer-motion';
import { detectNativePlatform, rasidBridge } from '../native/rasidBridge';
import { useRasidStore } from '../store/useRasidStore';

const DISSOLVE_PIXELS = [
  { x: 44, y: 79, dx: -12, dy: 9, size: 5.5, delay: 0.44 },
  { x: 37, y: 83, dx: -18, dy: 12, size: 5.0, delay: 0.46 },
  { x: 32, y: 90, dx: -22, dy: 18, size: 6.0, delay: 0.48 },
  { x: 42, y: 92, dx: -10, dy: 16, size: 4.5, delay: 0.50 },
  { x: 23, y: 87, dx: -26, dy: 10, size: 4.5, delay: 0.51 },
  { x: 25, y: 98, dx: -24, dy: 22, size: 5.2, delay: 0.53 },
  { x: 16, y: 102, dx: -30, dy: 26, size: 4.0, delay: 0.55 },
  { x: 48, y: 86, dx: -8, dy: 14, size: 4.0, delay: 0.49 },
];

function hasDirectShareIntent(): boolean {
  if (typeof window === 'undefined') return false;
  const params = new URLSearchParams(window.location.search);
  return Boolean(
    params.get('mode') === 'share' || params.get('share') || params.get('url')
  );
}

/**
 * 1.5-second (1500ms) native-feeling launch splash screen.
 * Choreography (GPU transform & opacity only):
 *   0.00s - 0.45s : Radar Lock-On (segmented arcs scale in + expanding pulse ring)
 *   0.18s - 0.65s : Kinetic Drop & Impact (arrow drops + 8 pixel dissolve squares detach)
 *   0.65s - 1.15s : Identity Reveal (wordmark slides up 8px -> 0 + secondary radar ring)
 *   1.15s - 1.50s : Seamless Exit (opacity 1 -> 0, scale 1 -> 1.04, then unmount)
 */
export const SplashScreen: React.FC = () => {
  const { settings, t, activeAnalysis } = useRasidStore();
  const prefersReducedMotion = useReducedMotion();

  const [mounted, setMounted] = useState<boolean>(() => !hasDirectShareIntent());
  const [exiting, setExiting] = useState(false);

  // Immediately skip splash if a Share Sheet intent arrives or is pending natively
  useEffect(() => {
    if (!mounted) return;
    if (activeAnalysis) {
      setMounted(false);
      return;
    }
    let active = true;
    rasidBridge.consumePendingShareUrl().then((url) => {
      if (active && url) {
        setMounted(false);
      }
    }).catch(() => {});
    return () => {
      active = false;
    };
  }, [activeAnalysis, mounted]);

  useEffect(() => {
    if (!mounted) {
      if (detectNativePlatform()) {
        void CapacitorSplashScreen.hide().catch(() => {});
      }
      return undefined;
    }

    let raf1 = 0;
    let raf2 = 0;
    let exitTimer = 0;
    let unmountTimer = 0;

    // Wait two animation frames so the dark RASID splash is truly painted before
    // dismissing the native Android splash and starting the 1500ms choreography timer.
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        if (detectNativePlatform()) {
          void CapacitorSplashScreen.hide().catch(() => {});
        }

        if (prefersReducedMotion) {
          exitTimer = window.setTimeout(() => setExiting(true), 60);
          unmountTimer = window.setTimeout(() => setMounted(false), 310);
          return;
        }

        // 0-450ms radar/arrow/pixels, 450-1250ms hold logo + wordmark, 1250-1600ms fade out
        exitTimer = window.setTimeout(() => setExiting(true), 1250);
        unmountTimer = window.setTimeout(() => setMounted(false), 1600);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
      window.cancelAnimationFrame(raf2);
      window.clearTimeout(exitTimer);
      window.clearTimeout(unmountTimer);
    };
  }, [mounted, prefersReducedMotion]);

  if (!mounted) return null;

  const accentColor = settings.theme === 'light' ? '#B88246' : '#E5BC8A';
  const secondaryRingColor =
    settings.theme === 'light' ? 'rgba(184, 130, 70, 0.35)' : 'rgba(229, 188, 138, 0.32)';
  const wordmark = settings.language === 'ar' ? t.appName : t.appNameEn;

  if (prefersReducedMotion) {
    return (
      <div
        className="fixed inset-0 z-[200] flex items-center justify-center rasid-grid-bg overflow-hidden transition-opacity duration-200 ease-out pointer-events-none"
        style={{
          backgroundColor: 'var(--bg)',
          opacity: exiting ? 0 : 1,
        }}
        data-testid="rasid-splash-screen"
        aria-hidden="true"
      >
        <div className="flex flex-col items-center gap-4">
          <svg viewBox="0 0 120 120" fill="none" className="w-24 h-24">
            <path
              d="M93.5 32.5C101 41.2 105.2 52.3 104.7 64.1C104 80.7 93.4 95 78.3 100.8"
              stroke={accentColor}
              strokeWidth="6"
            />
            <path
              d="M28.2 84.5C19.6 74.8 15.2 61.8 16.5 48.2C18.8 25.1 39.2 8.4 62.3 10.6C73 11.6 82.6 16.4 89.6 23.8"
              stroke={accentColor}
              strokeWidth="6"
            />
            <path d="M51 54L60 63.5V99L38 74H51V54Z" fill={accentColor} />
            <path d="M69 54L60 63.5V99L82 74H69V54Z" fill={accentColor} fillOpacity="0.86" />
          </svg>
          <span
            className="text-[28px] font-bold tracking-tight"
            style={{ color: 'var(--text)' }}
          >
            {wordmark}
          </span>
        </div>
      </div>
    );
  }

  return (
    <motion.div
      data-testid="rasid-splash-screen"
      initial={{ opacity: 1, scale: 1 }}
      animate={
        exiting
          ? { opacity: 0, scale: 1.04 }
          : { opacity: 1, scale: 1 }
      }
      transition={{ duration: 0.35, ease: [0.32, 0.72, 0, 1] }}
      className={`fixed inset-0 z-[200] flex flex-col items-center justify-center rasid-grid-bg overflow-hidden no-scrollbar ${
        exiting ? 'pointer-events-none' : ''
      }`}
      style={{
        backgroundColor: 'var(--bg)',
        willChange: 'transform, opacity',
      }}
      aria-hidden="true"
    >
      {/* Icon stage */}
      <div className="relative w-36 h-36 flex items-center justify-center">
        {/* 0.00s - 0.45s: Soft expanding primary radar pulse ring */}
        <motion.span
          initial={{ scale: 0.75, opacity: 0.45 }}
          animate={{ scale: 1.35, opacity: 0 }}
          transition={{ duration: 0.55, delay: 0.02, ease: [0.16, 1, 0.3, 1] }}
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            border: `1.5px solid ${accentColor}`,
            willChange: 'transform, opacity',
          }}
        />

        {/* 0.65s - 1.15s: Faint secondary radar pulse ring during Identity Reveal */}
        <motion.span
          initial={{ scale: 0.85, opacity: 0 }}
          animate={{ scale: [0.85, 1.48], opacity: [0, 0.28, 0] }}
          transition={{ duration: 0.6, delay: 0.65, ease: [0.22, 1, 0.36, 1] }}
          className="absolute inset-0 rounded-full pointer-events-none"
          style={{
            border: `1px solid ${secondaryRingColor}`,
            willChange: 'transform, opacity',
          }}
        />

        {/* Animated RASID emblem SVG */}
        <svg
          viewBox="0 0 120 120"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          className="relative z-10 w-28 h-28 overflow-visible"
        >
          {/* 0.00s - 0.45s: Segmented circular radar arcs lock on */}
          <motion.g
            style={{ originX: '60px', originY: '60px', willChange: 'transform, opacity' }}
            initial={{ scale: 0.72, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
          >
            <path
              d="M93.5 32.5C101 41.2 105.2 52.3 104.7 64.1C104 80.7 93.4 95 78.3 100.8"
              stroke={accentColor}
              strokeWidth="6"
              strokeLinecap="butt"
            />
            <path
              d="M28.2 84.5C19.6 74.8 15.2 61.8 16.5 48.2C18.8 25.1 39.2 8.4 62.3 10.6C73 11.6 82.6 16.4 89.6 23.8"
              stroke={accentColor}
              strokeWidth="6"
              strokeLinecap="butt"
            />
            <path
              d="M36.5 72.5C30.4 64.9 27.6 54.8 29.8 44.6C32.9 30.2 46.2 20.5 60.8 22.1C67.4 22.8 73.2 25.6 77.8 29.9"
              stroke={accentColor}
              strokeWidth="5.2"
              strokeOpacity="0.72"
            />
            <path
              d="M46.2 63.5C42.2 57.9 41.1 50.6 43.9 44C47.5 35.6 56.6 31.1 65.5 33.4"
              stroke={accentColor}
              strokeWidth="4.8"
              strokeOpacity="0.72"
            />
            <path
              d="M60.2 51L88 25.2"
              stroke={accentColor}
              strokeWidth="3.6"
              strokeLinecap="round"
              strokeOpacity="0.92"
            />
          </motion.g>

          {/* 0.18s - 0.65s: Kinetic Drop & Impact — faceted downward arrow */}
          <motion.g
            style={{ transformOrigin: '60px 76px', willChange: 'transform, opacity' }}
            initial={{ y: -32, scale: 0.94, opacity: 0 }}
            animate={{ y: 0, scale: 1, opacity: 1 }}
            transition={{
              duration: 0.44,
              delay: 0.18,
              ease: [0.16, 1, 0.3, 1],
            }}
          >
            <path d="M51 54L60 63.5V99L38 74H51V54Z" fill={accentColor} />
            <path d="M69 54L60 63.5V99L82 74H69V54Z" fill={accentColor} fillOpacity="0.86" />
          </motion.g>

          {/* Pixel Dissolve squares detaching right on impact (~0.44s - 0.85s) */}
          {DISSOLVE_PIXELS.map((p, idx) => (
            <motion.rect
              key={idx}
              x={p.x}
              y={p.y}
              width={p.size}
              height={p.size}
              fill={accentColor}
              style={{ originX: `${p.x + p.size / 2}px`, originY: `${p.y + p.size / 2}px`, willChange: 'transform, opacity' }}
              initial={{ x: 0, y: 0, scale: 1, opacity: 0 }}
              animate={{
                x: p.dx,
                y: p.dy,
                scale: [1, 0.85, 0.35],
                opacity: [0, 0.95, 0],
              }}
              transition={{
                duration: 0.44,
                delay: p.delay,
                ease: [0.16, 1, 0.3, 1],
              }}
            />
          ))}
        </svg>
      </div>

      {/* 0.65s - 1.15s: Identity Reveal */}
      <motion.div
        initial={{ y: 8, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        transition={{ duration: 0.46, delay: 0.65, ease: [0.16, 1, 0.3, 1] }}
        className="mt-4 text-center"
        style={{ willChange: 'transform, opacity' }}
      >
        <div
          className="text-[30px] font-bold tracking-tight leading-none"
          style={{ color: 'var(--text)' }}
        >
          {wordmark}
        </div>
      </motion.div>
    </motion.div>
  );
};
