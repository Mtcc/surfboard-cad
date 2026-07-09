/**
 * Icon — minimal 1.5px stroke icon set, inherits currentColor.
 * Keeps the chrome consistent and emoji-free.
 */

const PATHS = {
  // Surfboard mark (pointed outline + stringer) — used in the wordmark
  board: <>
    <path d="M12 2c3.2 3.6 4.8 6.6 4.8 10S15.2 20.4 12 22c-3.2-1.6-4.8-6.6-4.8-10S8.8 5.6 12 2Z" />
    <path d="M12 3.5v17" />
  </>,
  chat: <>
    <path d="M4 5.5h16v10H9l-4 3.5v-3.5H4z" />
  </>,
  templates: <>
    <rect x="3.5" y="3.5" width="7" height="7" rx="1.2" />
    <rect x="13.5" y="3.5" width="7" height="7" rx="1.2" />
    <rect x="3.5" y="13.5" width="7" height="7" rx="1.2" />
    <rect x="13.5" y="13.5" width="7" height="7" rx="1.2" />
  </>,
  specs: <>
    <rect x="3" y="7" width="18" height="10" rx="1.5" />
    <path d="M7 7v3M11 7v4M15 7v3M19 7v4" />
  </>,
  download: <>
    <path d="M12 3.5v11" />
    <path d="M7.5 10.5 12 15l4.5-4.5" />
    <path d="M4.5 19.5h15" />
  </>,
  cube: <>
    <path d="M12 3 20 7.5v9L12 21 4 16.5v-9L12 3Z" />
    <path d="M4 7.5 12 12l8-4.5M12 12v9" />
  </>,
  vector: <>
    <path d="M5 19 12 5l7 14z" />
    <circle cx="5" cy="19" r="1.4" />
    <circle cx="19" cy="19" r="1.4" />
    <circle cx="12" cy="5" r="1.4" />
  </>,
  cpu: <>
    <rect x="6.5" y="6.5" width="11" height="11" rx="1.5" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="0.8" />
    <path d="M9 3.5v3M15 3.5v3M9 17.5v3M15 17.5v3M3.5 9h3M3.5 15h3M17.5 9h3M17.5 15h3" />
  </>,
  layers: <>
    <path d="M12 3.5 21 8l-9 4.5L3 8l9-4.5Z" />
    <path d="M3 12.5 12 17l9-4.5M3 16.5 12 21l9-4.5" />
  </>,
  arrowUp: <>
    <path d="M12 19V5" />
    <path d="M6 11l6-6 6 6" />
  </>,
  chevronDown: <path d="M6 9l6 6 6-6" />,
  chevronRight: <path d="M9 6l6 6-6 6" />,
  save: <>
    <path d="M5 4.5h11l3 3V19.5H5z" />
    <path d="M8 4.5v5h6v-5M8 19.5v-6h8v6" />
  </>,
};

export function Icon({ name, size = 16, strokeWidth = 1.5, style }) {
  const d = PATHS[name];
  if (!d) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ display: 'block', flexShrink: 0, ...style }}
      aria-hidden="true"
    >
      {d}
    </svg>
  );
}
