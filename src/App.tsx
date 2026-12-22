import React from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { BottomTabBar } from './components/BottomTabBar';
import { Dialogs } from './components/Dialogs';
import { SelectionChrome } from './components/SelectionChrome';
import { ShareSheet } from './components/ShareSheet';
import { SplashScreen } from './components/SplashScreen';
import { TopBar } from './components/TopBar';
import { DownloadsScreen } from './screens/DownloadsScreen';
import { HomeScreen } from './screens/HomeScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SettingsSubPages } from './screens/SettingsSubPages';
import { RasidProvider, useRasidStore } from './store/useRasidStore';

const RasidShell: React.FC = () => {
  const { activeTab, isRTL, isMultiSelect, settingsSubPage, toast } = useRasidStore();

  const hasSettingsSubPage = activeTab === 'settings' && settingsSubPage !== null;
  const hideMainChrome = isMultiSelect || hasSettingsSubPage;
  const dirSign = isRTL ? -1 : 1;

  return (
    <div
      className="relative h-full w-full overflow-hidden"
      style={{ backgroundColor: 'var(--bg)', color: 'var(--text)' }}
    >
      {/* Main Fixed Top Bar & Bottom Tab Bar — smoothly slide out during Multi-Select or Settings Sub-Pages */}
      <TopBar hidden={hideMainChrome} />
      <BottomTabBar hidden={hideMainChrome} />

      {/* Root View Stack — gentle shift (-dirSign * 22%) and dim when a Settings Sub-Page is pushed */}
      <motion.main
        animate={{
          x: hasSettingsSubPage ? `${-dirSign * 22}%` : '0%',
        }}
        transition={{
          duration: hasSettingsSubPage ? 0.28 : 0.24,
          ease: [0.32, 0.72, 0, 1],
        }}
        className="relative h-full w-full overflow-hidden"
        style={{ willChange: hasSettingsSubPage ? 'transform' : 'auto' }}
      >
        {/* Root Tabs — Home & Downloads animate with subtle ±12px slide + fade; Settings stays mounted underneath sub-pages so scroll is preserved */}
        <div
          className={`h-full w-full overflow-y-auto no-scrollbar pt-topbar-safe pb-nav-safe ${
            activeTab === 'home' ? 'block' : 'hidden'
          }`}
        >
          <AnimatePresence mode="wait">
            {activeTab === 'home' && (
              <motion.div
                key="tab-home"
                initial={{ opacity: 0, x: dirSign * 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -dirSign * 12 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <HomeScreen />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div
          className={`h-full w-full overflow-y-auto no-scrollbar pt-topbar-safe pb-nav-safe ${
            activeTab === 'downloads' ? 'block' : 'hidden'
          }`}
        >
          <AnimatePresence mode="wait">
            {activeTab === 'downloads' && (
              <motion.div
                key="tab-downloads"
                initial={{ opacity: 0, x: dirSign * 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -dirSign * 12 }}
                transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
              >
                <DownloadsScreen />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div
          className={`h-full w-full overflow-y-auto no-scrollbar pt-topbar-safe pb-nav-safe ${
            activeTab === 'settings' ? 'block' : 'hidden'
          }`}
        >
          <motion.div
            initial={false}
            animate={{ opacity: activeTab === 'settings' ? 1 : 0 }}
            transition={{ duration: 0.18 }}
          >
            <SettingsScreen />
          </motion.div>
        </div>

        {/* Dim overlay over root screen when a Settings Sub-Page is open */}
        <AnimatePresence>
          {hasSettingsSubPage && (
            <motion.div
              key="subpage-root-dim"
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.32 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.24 }}
              className="pointer-events-none fixed inset-0 z-50 bg-black"
            />
          )}
        </AnimatePresence>
      </motion.main>

      {/* Stacked Full-Screen Settings Sub-Pages (z-60) */}
      <SettingsSubPages />

      {/* Multi-Select Top Bar, Bottom Toolbar & Delete Confirmation Sheet (z-110+) */}
      <SelectionChrome />

      {/* Floating Share Bottom Sheet (z-110, backdrop z-100) */}
      <ShareSheet />

      {/* Modals: Smart Web APK, Cookies, Directory Picker, QR */}
      <Dialogs />

      {/* Floating Toast (above bottom bars, respects safe-area) */}
      <AnimatePresence>
        {toast && (
          <motion.div
            key={toast.id}
            initial={{ opacity: 0, y: -14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none fixed top-[calc(4.15rem+env(safe-area-inset-top,0px))] inset-x-4 z-[140] flex justify-center"
            role="status"
            aria-live="polite"
          >
            <div
              className="max-w-md rounded-2xl px-4 py-2.5 text-[13px] font-semibold shadow-lg text-center"
              style={{
                backgroundColor:
                  toast.tone === 'accent'
                    ? '#E5BC8A'
                    : toast.tone === 'danger'
                    ? 'var(--danger)'
                    : 'var(--card-active)',
                color:
                  toast.tone === 'accent'
                    ? '#1A140F'
                    : toast.tone === 'danger'
                    ? '#FFFFFF'
                    : 'var(--text)',
                border:
                  toast.tone === 'neutral' ? '1px solid var(--border-strong)' : 'none',
              }}
            >
              {toast.text}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      {/* 1.5s Launch Splash Animation (z-[200], unmounts cleanly) */}
      <SplashScreen />
    </div>
  );
};

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <RasidProvider>
        <RasidShell />
      </RasidProvider>
    </MotionConfig>
  );
}
