import { useId, type ReactElement } from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
  /** 'color' (default) for the navy mark on light backgrounds, 'mono' for a white/grey mark on dark backgrounds (e.g. the masthead). */
  tone?: 'color' | 'mono';
}

const OUTER_HEX = '32,3 58,17.5 58,46.5 32,61 6,46.5 6,17.5';
const APERTURE_HEX = '37.7,26.3 39.7,34.1 34.1,39.7 26.3,37.7 24.3,29.9 29.9,24.3';
const BLADE_TOP = '32,3 58,17.5 39.7,34.1 37.7,26.3';
const BLADE_RIGHT = '58,17.5 58,46.5 34.1,39.7 39.7,34.1';
const BLADE_BOTTOM = '32,61 6,46.5 24.3,29.9 26.3,37.7';
const BLADE_LEFT = '6,46.5 6,17.5 29.9,24.3 24.3,29.9';

// Market Facets mark: four pivoting shutter blades, one per in-scope market (France, Argentina, Uruguay, Paraguay).
export function BrandMark({ size = 28, className, tone = 'color' }: BrandMarkProps): ReactElement {
  const gradientId = `brandMarkNavy-${useId()}`;
  const isMono = tone === 'mono';
  const outerFill = isMono ? 'rgba(255, 255, 255, 0.12)' : `url(#${gradientId})`;
  const bladeStroke = isMono ? '#94A0B4' : '#081040';
  const outlineStroke = isMono ? 'rgba(255, 255, 255, 0.85)' : 'rgba(125, 211, 252, 0.7)';
  const bladeFills = isMono
    ? ['rgba(255, 255, 255, 0.85)', 'rgba(255, 255, 255, 0.55)', 'rgba(255, 255, 255, 0.55)', 'rgba(255, 255, 255, 0.30)']
    : ['rgba(125, 211, 252, 0.55)', 'rgba(125, 211, 252, 0.30)', 'rgba(125, 211, 252, 0.30)', 'rgba(125, 211, 252, 0.15)'];

  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label="CoS AI"
    >
      {!isMono ? (
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#0D1B6F" />
            <stop offset="100%" stopColor="#081040" />
          </linearGradient>
        </defs>
      ) : null}
      {/* outer hexagon with the aperture hexagon cut out as a true hole (evenodd), so the page background shows through */}
      <path
        d={`M${OUTER_HEX.split(' ').join('L')}Z M${APERTURE_HEX.split(' ').join('L')}Z`}
        fill={outerFill}
        fillRule="evenodd"
      />
      <polygon points={BLADE_TOP} fill={bladeFills[0]} stroke={bladeStroke} strokeWidth="0.75" strokeLinejoin="round" />
      <polygon points={BLADE_RIGHT} fill={bladeFills[1]} stroke={bladeStroke} strokeWidth="0.75" strokeLinejoin="round" />
      <polygon points={BLADE_BOTTOM} fill={bladeFills[2]} stroke={bladeStroke} strokeWidth="0.75" strokeLinejoin="round" />
      <polygon points={BLADE_LEFT} fill={bladeFills[3]} stroke={bladeStroke} strokeWidth="0.75" strokeLinejoin="round" />
      <polygon points={OUTER_HEX} fill="none" stroke={outlineStroke} strokeWidth="0.75" />
    </svg>
  );
}
