import React from 'react';
import { motion } from 'framer-motion';
import { Download, Home, Settings } from 'lucide-react';
import { useRasidStore } from '../store/useRasidStore';
import type { RootTab } from '../types/rasid';

interface BottomTabBarProps {
  hidden: boolean;
}

export const BottomTabBar: React.FC<BottomTabBarProps> = ({ hidden }) => {
  const { activeTab, setActiveTab, t, downloads, hasUpdate } = useRasidStore();

  const activeCount = downloads.filter(
    (d) => d.status === 'downloading' || d.status === 'queued' || d.status === 'muxing'
  ).length;

  // Order inside flex row respects document dir:
  // In RTL (Arabic): Right = الرئيسية (home), Center = التحميلات (downloads), Left = الإعدادات (settings)
  // In LTR (English): Left = Home, Center = Downloads, Right = Settings
  const tabs: Array<{
    id: RootTab;
    label: string;
    Icon: React.FC<{ className?: string }>;
    badge?: number;
  }> = [
    { id: 'home', label: t.tabs.home, Icon: Home },
    { id: 'downloads', label: t.tabs.downloads, Icon: Download, badge: activeCount },
    { id: 'settings', label: t.tabs.settings, Icon: Settings },
  ];

  return (
    <nav
      className={`fixed bottom-0 inset-x-0 z-40 transition-transform duration-150 ease-out pb-safe ${
        hidden ? 'translate-y-full pointer-events-none' : 'translate-y-0'
      }`}
      style={{
        backgroundColor: 'var(--bg-elevated)',
        borderTop: '1px solid var(--border)',
      }}
      aria-label="Primary navigation"
      aria-hidden={hidden}
    >
      <div className="mx-auto max-w-3xl h-[64px] px-3 grid grid-cols-3 items-center gap-1">
        {tabs.map(({ id, label, Icon, badge }) => {
          const isActive = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setActiveTab(id)}
              className="relative min-h-[48px] rounded-2xl flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors"
              style={{
                color: isActive ? '#1A140F' : 'var(--text-secondary)',
              }}
              aria-current={isActive ? 'page' : undefined}
            >
              {isActive && (
                <motion.span
                  layoutId="rasid-bottom-tab-pill"
                  transition={{ type: 'spring', stiffness: 460, damping: 36 }}
                  className="absolute inset-x-2 inset-y-1.5 rounded-xl"
                  style={{ backgroundColor: '#E5BC8A' }}
                />
              )}
              <span className="relative z-10 flex items-center justify-center">
                <Icon className="w-5 h-5" />
                {id === 'settings' && hasUpdate && (
                  <span
                    className="absolute -top-0.5 -end-1.5 w-2 h-2 rounded-full"
                    style={{
                      backgroundColor: isActive ? '#1A140F' : '#E5BC8A',
                    }}
                    aria-label="Update available"
                  />
                )}
                {badge !== undefined && badge > 0 && (
                  <span
                    className="absolute -top-1.5 -end-3 min-w-[16px] h-[16px] px-1 rounded-full flex items-center justify-center text-[9.5px] font-bold leading-none tabular-nums"
                    dir="ltr"
                    style={{
                      backgroundColor: isActive ? '#1A140F' : '#E5BC8A',
                      color: isActive ? '#E5BC8A' : '#1A140F',
                      boxShadow: isActive ? '0 0 0 1.5px #E5BC8A' : '0 0 0 1.5px var(--bg-elevated)',
                    }}
                  >
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </span>
              <span className="relative z-10 text-[11px] font-semibold leading-none whitespace-nowrap">
                {label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
