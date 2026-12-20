interface DropboxIconProps {
  size?: number;
  className?: string;
}

/**
 * Inline Dropbox glyph (local SVG, zero external assets).
 */
export function DropboxIcon({ size = 18, className }: DropboxIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M7.2 2.5L1.5 6.2L7.2 9.9L12 6.8L7.2 2.5ZM16.8 2.5L12 6.8L16.8 9.9L22.5 6.2L16.8 2.5ZM1.5 13.6L7.2 17.3L12 13.6L7.2 9.9L1.5 13.6ZM16.8 9.9L12 13.6L16.8 17.3L22.5 13.6L16.8 9.9ZM7.2 18.7L12 21.8L16.8 18.7L12 15.6L7.2 18.7Z"
        fill="#0061FF"
      />
    </svg>
  );
}
