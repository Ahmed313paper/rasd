import React from 'react';
import { Smartphone } from 'lucide-react';
import { useRasidStore } from '../store/useRasidStore';
import { RasidLogoMark } from './RasidIcons';

interface TopBarProps {
  hidden: boolean;
}

export const TopBar: React.FC<TopBarProps> = ({ hidden }) => {
  const { t, isNative, isStandalone, openDialog } = useRasidStore();

  return (
    <header
      className={`fixed top-0 inset-x-0 z-40 transition-transform duration-250 ease-out pt-safe ${
        hidden ? '-translate-y-full pointer-events-none' : 'translate-y-0'
      }`}
      style={{
        backgroundColor: 'var(--surface-glass)',
        borderBottom: '1px solid var(--border)',
        backdropFilter: 'blur(16px)',
        WebkitBackdropFilter: 'blur(16px)',
      }}
      aria-hidden={hidden}
    >
      <div className="mx-auto max-w-3xl h-14 px-4 flex items-center justify-between gap-3">
        {/* Start side: Brand wordmark */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div
            className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
            style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
          >
            <RasidLogoMark className="w-5 h-5" color="#1A140F" accentOpacity={0.8} />
          </div>
          <span
            className="text-[15px] font-bold tracking-tight whitespace-nowrap shrink-0"
            style={{ color: 'var(--text)' }}
          >
            {t.brandPair}
          </span>
        </div>

        {/* End side: Optional Web APK button (auto-hidden when native/PWA) */}
        {!isNative && !isStandalone && (
          <button
            type="button"
            onClick={() => openDialog({ type: 'apk' })}
            className="min-h-[38px] px-3 rounded-lg flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            style={{
              backgroundColor: 'var(--accent-soft)',
              color: 'var(--accent)',
              border: '1px solid var(--border)',
            }}
            aria-label={t.home.getApp}
          >
            <Smartphone className="w-3.5 h-3.5" />
            <span>{t.home.getApp}</span>
          </button>
        )}
      </div>
    </header>
  );
};
