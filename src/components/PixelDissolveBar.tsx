import React, { useEffect, useState } from 'react';
import type { DownloadStatus } from '../types/rasid';

interface PixelDissolveBarProps {
  progress: number;
  status: DownloadStatus;
  justCompletedAt?: number;
}

const PIXELS = [
  { left: '94%', dx: '-10px', dy: '-14px', size: 4, delay: 0 },
  { left: '96%', dx: '6px', dy: '-18px', size: 3.5, delay: 40 },
  { left: '91%', dx: '-18px', dy: '-10px', size: 4.5, delay: 75 },
  { left: '98%', dx: '10px', dy: '-12px', size: 3, delay: 110 },
  { left: '88%', dx: '-14px', dy: '-16px', size: 3.5, delay: 140 },
  { left: '93%', dx: '4px', dy: '-11px', size: 4, delay: 170 },
];

/**
 * GPU-only progress bar (transform scaleX) with crisp Pixel Dissolve
 * micro-animation when a download transitions into completed.
 */
export const PixelDissolveBar: React.FC<PixelDissolveBarProps> = ({
  progress,
  status,
  justCompletedAt,
}) => {
  const [showDissolve, setShowDissolve] = useState(false);

  useEffect(() => {
    if (status === 'completed' && justCompletedAt && Date.now() - justCompletedAt < 1800) {
      setShowDissolve(true);
      const timer = window.setTimeout(() => setShowDissolve(false), 900);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [status, justCompletedAt]);

  const clamped = Math.max(0, Math.min(100, progress));
  const barColor =
    status === 'completed'
      ? 'var(--success)'
      : status === 'failed'
      ? 'var(--danger)'
      : status === 'paused'
      ? 'var(--text-muted)'
      : 'var(--accent)';

  return (
    <div className="relative w-full h-1.5" dir="ltr">
      <div
        className="w-full h-full rounded-full overflow-hidden"
        style={{ backgroundColor: 'var(--border)' }}
      >
        {status === 'muxing' ? (
          <div
            className="h-full w-1/2 rounded-full mux-bar-slide"
            style={{ backgroundColor: 'var(--accent-highlight)' }}
          />
        ) : (
          <div
            className="h-full w-full rounded-full origin-left transition-transform duration-300 ease-out"
            style={{
              backgroundColor: barColor,
              transform: `scaleX(${clamped / 100})`,
            }}
          />
        )}
      </div>

      {showDissolve && (
        <div className="pointer-events-none absolute inset-0" aria-hidden="true">
          {PIXELS.map((p, idx) => (
            <span
              key={idx}
              className="pixel-dissolve-dot absolute top-0 rounded-[1px]"
              style={
                {
                  left: p.left,
                  width: `${p.size}px`,
                  height: `${p.size}px`,
                  backgroundColor: 'var(--accent)',
                  animationDelay: `${p.delay}ms`,
                  '--px-dx': p.dx,
                  '--px-dy': p.dy,
                } as React.CSSProperties
              }
            />
          ))}
        </div>
      )}
    </div>
  );
};
