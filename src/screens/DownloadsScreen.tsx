import React, { useMemo, useState } from 'react';
import { DownloadCloud } from 'lucide-react';
import { DownloadCard } from '../components/DownloadCard';
import { useRasidStore } from '../store/useRasidStore';
import type { DownloadFilter } from '../types/rasid';

export const DownloadsScreen: React.FC = () => {
  const {
    t,
    downloads,
    selectedIds,
    isMultiSelect,
    enterMultiSelect,
    toggleSelection,
    pauseDownload,
    resumeDownload,
    cancelDownload,
    openInMada,
    openCompletedMedia,
  } = useRasidStore();

  const [filter, setFilter] = useState<DownloadFilter>('all');

  const filtered = useMemo(() => {
    if (filter === 'all') return downloads;
    return downloads.filter((d) => d.kind === filter);
  }, [downloads, filter]);

  const activeItems = useMemo(
    () => filtered.filter((d) => d.status !== 'completed'),
    [filtered]
  );

  const completedItems = useMemo(
    () => filtered.filter((d) => d.status === 'completed'),
    [filtered]
  );

  const filters: Array<{ id: DownloadFilter; label: string }> = [
    { id: 'all', label: t.downloads.filters.all },
    { id: 'video', label: t.downloads.filters.video },
    { id: 'audio', label: t.downloads.filters.audio },
    { id: 'image', label: t.downloads.filters.image },
  ];

  return (
    <div className="mx-auto max-w-2xl px-4 pt-5 pb-8 space-y-5">
      {/* Header + hint */}
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold" style={{ color: 'var(--text)' }}>
            {t.downloads.title}
          </h1>
          <p className="mt-0.5 text-[12px]" style={{ color: 'var(--text-muted)' }}>
            {t.downloads.selectionHint}
          </p>
        </div>
        <span
          dir="ltr"
          className="text-[12px] font-mono-tech tabular-nums"
          style={{ color: 'var(--text-secondary)' }}
        >
          {filtered.length}
        </span>
      </div>

      {/* Filter Chips */}
      <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5">
        {filters.map((chip) => {
          const active = filter === chip.id;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => setFilter(chip.id)}
              className="min-h-[40px] px-4 rounded-xl text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              style={{
                backgroundColor: active ? 'var(--accent)' : 'var(--card)',
                color: active ? 'var(--accent-ink)' : 'var(--text-secondary)',
                border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
              }}
              aria-pressed={active}
            >
              {chip.label}
            </button>
          );
        })}
      </div>

      {/* Empty State */}
      {filtered.length === 0 && (
        <div
          className="rounded-3xl py-16 px-6 text-center"
          style={{
            backgroundColor: 'var(--card)',
            border: '1px solid var(--border)',
          }}
        >
          <div
            className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center mb-4"
            style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
          >
            <DownloadCloud className="w-7 h-7" />
          </div>
          <h2 className="text-[16px] font-bold" style={{ color: 'var(--text)' }}>
            {t.downloads.emptyTitle}
          </h2>
          <p className="mt-1.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>
            {t.downloads.emptySub}
          </p>
        </div>
      )}

      {/* Active Queue Section */}
      {activeItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2
              className="text-[12.5px] font-bold"
              style={{ color: 'var(--text-secondary)' }}
            >
              {t.downloads.activeSection}
            </h2>
            <span
              dir="ltr"
              className="text-[11.5px] font-mono-tech tabular-nums"
              style={{ color: 'var(--accent)' }}
            >
              {activeItems.length}
            </span>
          </div>
          <div className="space-y-2.5">
            {activeItems.map((item) => (
              <DownloadCard
                key={item.id}
                item={item}
                t={t}
                isSelected={selectedIds.has(item.id)}
                isMultiSelect={isMultiSelect}
                onEnterMultiSelect={enterMultiSelect}
                onToggleSelect={toggleSelection}
                onPause={pauseDownload}
                onResume={resumeDownload}
                onCancel={cancelDownload}
                onOpenMada={openInMada}
                onOpenItem={openCompletedMedia}
              />
            ))}
          </div>
        </section>
      )}

      {/* Completed Section */}
      {completedItems.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2
              className="text-[12.5px] font-bold"
              style={{ color: 'var(--text-secondary)' }}
            >
              {t.downloads.completedSection}
            </h2>
            <span
              dir="ltr"
              className="text-[11.5px] font-mono-tech tabular-nums"
              style={{ color: 'var(--text-muted)' }}
            >
              {completedItems.length}
            </span>
          </div>
          <div className="space-y-2.5">
            {completedItems.map((item) => (
              <DownloadCard
                key={item.id}
                item={item}
                t={t}
                isSelected={selectedIds.has(item.id)}
                isMultiSelect={isMultiSelect}
                onEnterMultiSelect={enterMultiSelect}
                onToggleSelect={toggleSelection}
                onPause={pauseDownload}
                onResume={resumeDownload}
                onCancel={cancelDownload}
                onOpenMada={openInMada}
                onOpenItem={openCompletedMedia}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
