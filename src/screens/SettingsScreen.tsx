import React from 'react';
import {
  ChevronLeft,
  ChevronRight,
  FolderCog,
  Info,
  Palette,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { MirvaLeafMark, RasidLogoMark } from '../components/RasidIcons';
import { UpdateBanner } from '../components/UpdateBanner';
import { useRasidStore } from '../store/useRasidStore';
import type { SettingsSubPage } from '../types/rasid';
import { formatBytes } from '../utils/selectionLogic';

export const SettingsScreen: React.FC = () => {
  const {
    t,
    isRTL,
    trash,
    storageStats,
    openSettingsSubPage,
    installedAppInfo,
    hasUpdate,
    releaseInfo,
  } = useRasidStore();

  const Chevron = isRTL ? ChevronLeft : ChevronRight;
  const trashTotalBytes = trash.reduce((acc, entry) => acc + entry.item.totalBytes, 0);
  const installedVer = `v${installedAppInfo.versionName}`;
  const latestVer = releaseInfo ? `v${releaseInfo.latestVersion}` : '';

  const cards: Array<{
    id: Exclude<SettingsSubPage, null>;
    title: string;
    subtitle: string;
    Icon: React.FC<{ className?: string }>;
    badge?: string;
    showUpdateDot?: boolean;
  }> = [
    {
      id: 'quality',
      title: t.settings.cards.quality.title,
      subtitle: t.settings.cards.quality.subtitle,
      Icon: SlidersHorizontal,
    },
    {
      id: 'trash',
      title: t.settings.cards.trash.title,
      subtitle: t.settings.cards.trash.subtitle,
      Icon: Trash2,
      badge: trash.length > 0 ? `${trash.length} · ${formatBytes(trashTotalBytes, 0)}` : undefined,
    },
    {
      id: 'appearance',
      title: t.settings.cards.appearance.title,
      subtitle: t.settings.cards.appearance.subtitle,
      Icon: Palette,
    },
    {
      id: 'storage',
      title: t.settings.cards.storage.title,
      subtitle: t.settings.cards.storage.subtitle,
      Icon: FolderCog,
    },
    {
      id: 'about',
      title: t.settings.cards.about.title,
      subtitle: hasUpdate && latestVer
        ? isRTL
          ? `تحديث جديد ${latestVer} متاح للتثبيت`
          : `New update ${latestVer} available to install`
        : isRTL
        ? `الإصدار ${installedVer}، فحص GitHub Releases ومشاركة QR`
        : `Version ${installedVer}, GitHub Releases checker & share QR`,
      Icon: Info,
      badge: hasUpdate && latestVer ? (isRTL ? `تحديث ${latestVer}` : `Update ${latestVer}`) : undefined,
      showUpdateDot: hasUpdate,
    },
  ];

  return (
    <div className="mx-auto max-w-2xl px-4 pt-5 pb-8 space-y-5">
      <UpdateBanner />

      {/* Bronze-Sand Hero Card matching MADA screenshot */}
      <section className="relative overflow-hidden rounded-[28px] p-5 text-white rasid-hero-gradient">
        {/* Subtle architectural grid inside hero */}
        <div
          className="pointer-events-none absolute inset-0 opacity-[0.12]"
          style={{
            backgroundImage:
              'linear-gradient(to right, #FFFFFF 1px, transparent 1px), linear-gradient(to bottom, #FFFFFF 1px, transparent 1px)',
            backgroundSize: '26px 26px',
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-white/95 flex items-center justify-center shrink-0">
            <RasidLogoMark className="w-11 h-11" color="#9C6B35" accentOpacity={0.78} />
          </div>
          <div className="min-w-0">
            <h1 className="text-[22px] font-bold leading-tight tracking-tight text-white">
              راصد — RASID
            </h1>
            <p className="mt-1 text-[13px] font-medium text-white/88">
              {isRTL
                ? `الإصدار ${installedVer} · منظومة MIRVA`
                : `Version ${installedVer} · MIRVA Ecosystem`}
            </p>
          </div>
        </div>

        {/* Inner stats pill */}
        <div
          className="relative z-10 mt-5 rounded-2xl px-4 py-2.5 text-[12px] font-semibold text-white/95 tabular-nums"
          style={{
            backgroundColor: 'rgba(255, 255, 255, 0.16)',
            border: '1px solid rgba(255, 255, 255, 0.24)',
          }}
        >
          {t.settings.heroStats(
            storageStats.totalDownloadedFiles,
            formatBytes(storageStats.totalDownloadedBytes, 0)
          )}
        </div>
      </section>

      {/* Five Rounded Navigation Cards */}
      <div className="space-y-2.5">
        {cards.map(({ id, title, subtitle, Icon, badge, showUpdateDot }) => (
          <button
            key={id}
            type="button"
            onClick={() => openSettingsSubPage(id)}
            className="w-full rounded-2xl p-4 flex items-center gap-3.5 text-start cursor-pointer transition-colors"
            style={{
              backgroundColor: 'var(--card)',
              border: '1px solid var(--border)',
            }}
          >
            <div
              className="relative w-11 h-11 rounded-xl flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--accent-soft)',
                color: 'var(--accent)',
              }}
            >
              <Icon className="w-5 h-5" />
              {showUpdateDot && (
                <span
                  className="absolute -top-1 -left-1 w-2.5 h-2.5 rounded-full"
                  style={{
                    backgroundColor: '#E5BC8A',
                    border: '2px solid var(--card)',
                  }}
                  aria-label="Update available"
                />
              )}
            </div>

            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[15px] font-bold truncate" style={{ color: 'var(--text)' }}>
                  {title}
                </span>
                {badge && (
                  <span
                    className="px-2.5 py-0.5 rounded-full text-[11px] font-bold tabular-nums shrink-0"
                    style={{
                      backgroundColor: showUpdateDot ? '#E5BC8A' : 'var(--accent-soft)',
                      color: showUpdateDot ? '#1A140F' : 'var(--accent)',
                    }}
                  >
                    {badge}
                  </span>
                )}
              </div>
              <p
                className="mt-0.5 text-[12.5px] leading-snug line-clamp-2"
                style={{ color: 'var(--text-secondary)' }}
              >
                {subtitle}
              </p>
            </div>

            <Chevron
              className="w-5 h-5 shrink-0"
              style={{ color: 'var(--text-muted)' }}
              aria-hidden="true"
            />
          </button>
        ))}
      </div>

      {/* Subtle MIRVA footer */}
      <div className="pt-3 flex items-center justify-center gap-2 opacity-65">
        <MirvaLeafMark className="w-5 h-5" />
        <span className="text-[11.5px] font-medium" style={{ color: 'var(--text-muted)' }}>
          {t.ecosystemFull} · {installedVer}
        </span>
      </div>
    </div>
  );
};
