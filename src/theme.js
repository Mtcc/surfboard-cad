/**
 * Design tokens — single source of truth for the UI chrome.
 * Dark, graphite, one restrained accent. Semantic status colors (positive/
 * warn/error) are reserved for the design-validation feedback only.
 */

export const T = {
  // Surfaces
  bg:            '#0a0c10',
  bgPanel:       'rgba(255,255,255,0.015)',
  surface:       'rgba(255,255,255,0.035)',
  surfaceHover:  'rgba(255,255,255,0.07)',
  surfaceActive: 'rgba(255,255,255,0.09)',

  // Hairlines
  border:        'rgba(255,255,255,0.08)',
  borderStrong:  'rgba(255,255,255,0.14)',

  // Text
  text:          'rgba(255,255,255,0.92)',
  textDim:       'rgba(255,255,255,0.55)',
  textFaint:     'rgba(255,255,255,0.34)',
  textMuted:     'rgba(255,255,255,0.20)',

  // Accent (interactive / active only)
  accent:        '#5a8dff',
  accentText:    '#8fb2ff',
  accentSurface: 'rgba(90,141,255,0.12)',
  accentBorder:  'rgba(90,141,255,0.32)',

  // Semantic status — design validation feedback
  positive:      '#39d3a0',
  warn:          '#f2c14e',
  error:         '#ff5f5f',

  // Radii
  rSm: 6,
  rMd: 8,
  rLg: 10,

  // Type
  mono: 'ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace',
  sans: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
};

// Uppercase micro-label used for section headers / eyebrow labels
export const microLabel = {
  fontSize: 10,
  fontWeight: 600,
  textTransform: 'uppercase',
  letterSpacing: '0.11em',
  color: T.textFaint,
};
