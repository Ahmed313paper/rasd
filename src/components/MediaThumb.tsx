import React from 'react';
import { Film, Images, Music2, PlaySquare } from 'lucide-react';
import type { MediaAnalysis } from '../types/rasid';

interface MediaThumbProps {
  theme: MediaAnalysis['thumbTheme'] | 'sand';
  className?: string;
  compact?: boolean;
}

const THEME_STYLES: Record<
  MediaThumbProps['theme'],
  { bg: string; accent: string; Icon: React.FC<{ className?: string }> }
> = {
  youtube: {
    bg: 'linear-gradient(135deg, #2D2118 0%, #6D4B2B 55%, #B88246 100%)',
    accent: 'rgba(250,246,240,0.22)',
    Icon: PlaySquare,
  },
  reel: {
    bg: 'linear-gradient(155deg, #231914 0%, #8A5A32 62%, #E5BC8A 100%)',
    accent: 'rgba(250,246,240,0.25)',
    Icon: Film,
  },
  carousel: {
    bg: 'linear-gradient(135deg, #1E1915 0%, #4E3C2A 50%, #C68F50 100%)',
    accent: 'rgba(229,188,138,0.28)',
    Icon: Images,
  },
  music: {
    bg: 'linear-gradient(145deg, #191512 0%, #5B3E22 58%, #E5BC8A 100%)',
    accent: 'rgba(229,188,138,0.32)',
    Icon: Music2,
  },
  desert: {
    bg: 'linear-gradient(160deg, #3D2B1D 0%, #9C6B35 55%, #E5BC8A 100%)',
    accent: 'rgba(255,255,255,0.2)',
    Icon: Film,
  },
  studio: {
    bg: 'linear-gradient(135deg, #181412 0%, #3E3024 65%, #8F6840 100%)',
    accent: 'rgba(229,188,138,0.22)',
    Icon: PlaySquare,
  },
  architecture: {
    bg: 'linear-gradient(135deg, #2C241D 0%, #73573B 60%, #D9B07F 100%)',
    accent: 'rgba(255,255,255,0.24)',
    Icon: Images,
  },
  night: {
    bg: 'linear-gradient(135deg, #110F0D 0%, #2C231B 60%, #6A4D31 100%)',
    accent: 'rgba(229,188,138,0.2)',
    Icon: Film,
  },
  sand: {
    bg: 'linear-gradient(135deg, #8F6130 0%, #C68F50 55%, #E5BC8A 100%)',
    accent: 'rgba(26,20,15,0.18)',
    Icon: Images,
  },
};

export const MediaThumb: React.FC<MediaThumbProps> = ({
  theme,
  className = 'w-16 h-16',
  compact = false,
}) => {
  const cfg = THEME_STYLES[theme] ?? THEME_STYLES.youtube;
  const Icon = cfg.Icon;

  return (
    <div
      className={`relative overflow-hidden rounded-xl shrink-0 flex items-center justify-center ${className}`}
      style={{ background: cfg.bg }}
      aria-hidden="true"
    >
      {/* Subtle architectural diagonal lines */}
      <svg
        viewBox="0 0 80 80"
        className="absolute inset-0 w-full h-full opacity-35"
        preserveAspectRatio="xMidYMid slice"
      >
        <circle cx="62" cy="18" r="24" stroke={cfg.accent} strokeWidth="1" fill="none" />
        <circle cx="62" cy="18" r="14" stroke={cfg.accent} strokeWidth="1" fill="none" />
        <line x1="0" y1="64" x2="80" y2="24" stroke={cfg.accent} strokeWidth="0.9" />
      </svg>
      <Icon
        className={
          compact
            ? 'relative z-10 w-5 h-5 text-[#FAF6F0]/90'
            : 'relative z-10 w-6 h-6 text-[#FAF6F0]/92'
        }
      />
    </div>
  );
};
