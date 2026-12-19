interface BrandMarkProps {
  size?: number;
}

export function BrandMark({ size = 24 }: BrandMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      role="img"
      aria-label="SideMemo logo"
    >
      <defs>
        <linearGradient
          id="sm-brand-bg"
          x1="12"
          y1="8"
          x2="116"
          y2="120"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#3B5BDB" />
          <stop offset="100%" stopColor="#1D39C4" />
        </linearGradient>
      </defs>
      <rect x="6" y="6" width="116" height="116" rx="28" fill="url(#sm-brand-bg)" />
      <rect
        x="20"
        y="24"
        width="88"
        height="80"
        rx="14"
        fill="#FFFFFF"
        fillOpacity="0.16"
        stroke="#FFFFFF"
        strokeOpacity="0.32"
        strokeWidth="3"
      />
      <rect x="62" y="24" width="46" height="80" rx="12" fill="#FFFFFF" />
      <rect x="72" y="42" width="26" height="7" rx="3.5" fill="#2F54EB" />
      <rect x="72" y="58" width="22" height="6" rx="3" fill="#8C9EFF" />
      <rect x="72" y="72" width="16" height="6" rx="3" fill="#BAC8FF" />
      <circle cx="38" cy="44" r="5" fill="#FFFFFF" fillOpacity="0.88" />
      <rect x="30" y="58" width="20" height="5" rx="2.5" fill="#FFFFFF" fillOpacity="0.55" />
      <rect x="30" y="70" width="14" height="5" rx="2.5" fill="#FFFFFF" fillOpacity="0.4" />
    </svg>
  );
}
