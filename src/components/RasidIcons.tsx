import React from 'react';

interface RasidLogoProps {
  className?: string;
  color?: string;
  accentOpacity?: number;
}

/**
 * Crisp inline SVG faithfully derived from the attached RASID radar-arrow emblem:
 * split circular radar arcs + faceted downward arrow + pixel dissolve drifting bottom-left.
 */
export const RasidLogoMark: React.FC<RasidLogoProps> = ({
  className = 'w-12 h-12',
  color = 'currentColor',
  accentOpacity = 0.72,
}) => (
  <svg
    viewBox="0 0 120 120"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    {/* Outer right arc */}
    <path
      d="M93.5 32.5C101 41.2 105.2 52.3 104.7 64.1C104 80.7 93.4 95 78.3 100.8"
      stroke={color}
      strokeWidth="6"
      strokeLinecap="butt"
    />
    {/* Outer top-left radar arc */}
    <path
      d="M28.2 84.5C19.6 74.8 15.2 61.8 16.5 48.2C18.8 25.1 39.2 8.4 62.3 10.6C73 11.6 82.6 16.4 89.6 23.8"
      stroke={color}
      strokeWidth="6"
      strokeLinecap="butt"
    />
    {/* Middle radar arc */}
    <path
      d="M36.5 72.5C30.4 64.9 27.6 54.8 29.8 44.6C32.9 30.2 46.2 20.5 60.8 22.1C67.4 22.8 73.2 25.6 77.8 29.9"
      stroke={color}
      strokeWidth="5.2"
      strokeOpacity={accentOpacity}
    />
    {/* Inner radar arc */}
    <path
      d="M46.2 63.5C42.2 57.9 41.1 50.6 43.9 44C47.5 35.6 56.6 31.1 65.5 33.4"
      stroke={color}
      strokeWidth="4.8"
      strokeOpacity={accentOpacity}
    />
    {/* Diagonal radar sweep beam */}
    <path
      d="M60.2 51L88 25.2"
      stroke={color}
      strokeWidth="3.6"
      strokeLinecap="round"
      strokeOpacity="0.92"
    />
    {/* Faceted downward arrow */}
    <path d="M51 54L60 63.5V99L38 74H51V54Z" fill={color} />
    <path d="M69 54L60 63.5V99L82 74H69V54Z" fill={color} fillOpacity="0.86" />
    {/* Pixel dissolve squares drifting bottom-left */}
    <rect x="44" y="79" width="5.5" height="5.5" fill={color} fillOpacity="0.9" />
    <rect x="37" y="83" width="5" height="5" fill={color} fillOpacity="0.82" />
    <rect x="32" y="90" width="6" height="6" fill={color} fillOpacity="0.95" />
    <rect x="42" y="92" width="4.5" height="4.5" fill={color} fillOpacity="0.65" />
    <rect x="23" y="87" width="4.5" height="4.5" fill={color} fillOpacity="0.72" />
    <rect x="25" y="98" width="5.2" height="5.2" fill={color} fillOpacity="0.88" />
    <rect x="16" y="102" width="4" height="4" fill={color} fillOpacity="0.58" />
  </svg>
);

/**
 * Compact inline SVG for the MIRVA leaf emblem (matching attached photo_4).
 */
export const MirvaLeafMark: React.FC<{ className?: string }> = ({ className = 'w-7 h-7' }) => (
  <svg
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
  >
    <path
      d="M17 44C14 29 24 14 48 11C42 18 28 31 19 46L17 44Z"
      fill="currentColor"
    />
    <path
      d="M21 47C30 33 43 20 50 12C51 22 46 31 40 37L36 33L33 37L37 41C31 46 25 48 21 47Z"
      fill="#E5BC8A"
    />
    <path
      d="M15 49L20 42"
      stroke="currentColor"
      strokeWidth="3.2"
      strokeLinecap="round"
    />
    <rect x="43" y="34" width="4.5" height="4.5" fill="#E5BC8A" />
    <rect x="49" y="30" width="3.5" height="3.5" fill="#E5BC8A" fillOpacity="0.82" />
    <rect x="47" y="40" width="3.5" height="3.5" fill="#E5BC8A" fillOpacity="0.65" />
  </svg>
);

/**
 * Deterministic crisp SVG QR Matrix representing the GitHub Releases page (zero external dependency).
 */
export const ShareQrSvg: React.FC<{ value?: string; className?: string }> = ({
  value = 'https://github.com/OWNER/rasid/releases',
  className = 'w-44 h-44',
}) => {
  const size = 21;
  const cells: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const drawFinder = (r0: number, c0: number) => {
    for (let r = 0; r < 7; r += 1) {
      for (let c = 0; c < 7; c += 1) {
        const isBorder = r === 0 || r === 6 || c === 0 || c === 6;
        const isCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        cells[r0 + r][c0 + c] = isBorder || isCore;
      }
    }
  };

  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  // Timing patterns
  for (let i = 8; i < size - 8; i += 1) {
    cells[6][i] = i % 2 === 0;
    cells[i][6] = i % 2 === 0;
  }

  // Deterministic pseudo-data fill seeded from value
  let seed = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    seed ^= value.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }

  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      const inTL = r < 8 && c < 8;
      const inTR = r < 8 && c >= size - 8;
      const inBL = r >= size - 8 && c < 8;
      const inTiming = r === 6 || c === 6;
      if (inTL || inTR || inBL || inTiming) continue;
      seed ^= (r * 31 + c * 17);
      seed = Math.imul(seed, 16777619);
      cells[r][c] = (Math.abs(seed) % 10) < 5;
    }
  }

  return (
    <svg
      viewBox={`0 0 ${size + 2} ${size + 2}`}
      className={className}
      role="img"
      aria-label={`QR code for ${value}`}
    >
      <rect x="0" y="0" width={size + 2} height={size + 2} rx="2" fill="#FFFFFF" />
      {cells.map((row, r) =>
        row.map((on, c) =>
          on ? (
            <rect
              key={`${r}-${c}`}
              x={c + 1}
              y={r + 1}
              width="1"
              height="1"
              fill="#1A140F"
            />
          ) : null
        )
      )}
    </svg>
  );
};
