import React from 'react';
import { Download, X } from 'lucide-react';
import { useRasidStore } from '../store/useRasidStore';

export const UpdateBanner: React.FC = () => {
  const {
    isRTL,
    hasUpdate,
    releaseInfo,
    isUpdateBannerDismissed,
    dismissUpdateBanner,
    openUpdateDownload,
  } = useRasidStore();

  if (!hasUpdate || !releaseInfo || isUpdateBannerDismissed) {
    return null;
  }

  return (
    <div
      className="rounded-2xl p-3.5 space-y-2.5"
      style={{
        backgroundColor: 'var(--card)',
        border: '1px solid var(--accent)',
      }}
      role="region"
      aria-label={isRTL ? 'تحديث جديد متاح' : 'New update available'}
    >
      <div className="flex items-start justify-between gap-2.5">
        <div className="min-w-0">
          <div className="text-[13.5px] font-bold leading-snug" style={{ color: 'var(--text)' }}>
            {isRTL
              ? `يتوفر تحديث جديد (${releaseInfo.tagName})`
              : `New update available (${releaseInfo.tagName})`}
          </div>
          <div className="mt-0.5 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
            {isRTL ? 'جهازك الحالي: Android' : 'Current device: Android'}
          </div>
        </div>
        <button
          type="button"
          onClick={dismissUpdateBanner}
          className="min-w-[32px] min-h-[32px] rounded-lg flex items-center justify-center shrink-0 cursor-pointer"
          style={{ color: 'var(--text-muted)', backgroundColor: 'var(--bg-elevated)' }}
          aria-label={isRTL ? 'إخفاء التنبيه' : 'Dismiss update banner'}
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => {
          void openUpdateDownload();
        }}
        className="w-full min-h-[42px] px-4 rounded-xl flex items-center justify-center gap-2 text-[13px] font-bold cursor-pointer transition-transform active:scale-[0.98]"
        style={{ backgroundColor: '#E5BC8A', color: '#1A140F' }}
      >
        <Download className="w-4 h-4" />
        <span>{isRTL ? 'تحميل التحديث لأندرويد' : 'Download Android Update'}</span>
      </button>
    </div>
  );
};
