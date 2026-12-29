/**
 * Bottom contours (concave, vee, channels...) in inches.
 * One implementation, shared by the 3D shape, the depth heatmap and exports.
 * Sign: positive = carved up into the foam, negative = belly / vee.
 */
import { DEFAULT_ZONES } from '../data/concavePresets.js';

const smooth = (t) => t * t * (3 - 2 * t);

export function zonesForType(boardType) {
  if (boardType === 'performanceShortboard') return DEFAULT_ZONES.performance;
  return DEFAULT_ZONES[boardType] || DEFAULT_ZONES.midLength;
}

/** Zones for a one-word contour (used when a contour is picked by name, e.g. by the AI chat). */
export function zonesForContour(contour) {
  if (contour === 'flat') return [{ id: 1, type: 'flat', start: 0, end: 100, depth: 0, width: 0.7 }];
  const depth = contour === 'vee' ? 0.1 : 0.12;
  return [
    { id: 1, type: 'flat', start: 0, end: 18, depth: 0, width: 0.7 },
    { id: 2, type: contour, start: 18, end: 90, depth, width: 0.8, blend: 15 },
    { id: 3, type: 'flat', start: 90, end: 100, depth: 0, width: 0.7, blend: 25 },
  ];
}

export function resolveZones(params) {
  return params.concaveZones?.length ? params.concaveZones : zonesForType(params.boardType);
}

function zoneDepth(zone, pct, v) {
  const w = Math.max(0.2, zone.width || 0.7);
  const d = zone.depth || 0;
  const n = Math.min(1, v / w);
  const channelPair = (spine, k) => {
    if (v < spine) return -d * k * (1 - v / spine);
    return Math.sin(Math.min(1, (v - spine) / (w - spine)) * Math.PI) * d;
  };
  switch (zone.type) {
    case 'singleConcave': return d * (1 - n * n) ** 2;
    case 'doubleConcave': return channelPair(0.15, 0.3);
    case 'vee':           return -d * (1 - n);
    case 'hull':          return -d * (1 - n * n);
    case 'channels': {
      const cw = w / 3;
      return v >= w ? 0 : d * Math.sin(((v % cw) / cw) * Math.PI);
    }
    case 'spiral': {
      const p = (pct - zone.start) / Math.max(1, zone.end - zone.start);
      const single = d * (1 - n * n) ** 2;
      const dbl = 0.8 * channelPair(0.12, 0.25);
      const vee = -d * 0.5 * (1 - n);
      const a = smooth(Math.min(1, Math.max(0, (p - 0.25) / 0.25)));
      const b = smooth(Math.min(1, Math.max(0, (p - 0.6) / 0.25)));
      return (single * (1 - a) + dbl * a) * (1 - b) + vee * b;
    }
    case 'triPlane': {
      const brk = Math.min(0.35, w * 0.5);
      return v < brk ? 0 : -d * 0.8 * Math.min(1, (v - brk) / (w - brk));
    }
    default: return 0;
  }
}

/** Contour depth (in) at pct of length (0 nose, 100 tail) and v = |z| / local half width. */
export function contourDepth(zones, pct, v) {
  let i = zones.findIndex(z => pct >= z.start && pct < z.end);
  if (i === -1) i = pct < zones[0].start ? 0 : zones.length - 1;
  const zone = zones[i];
  let depth = zoneDepth(zone, pct, v);
  if (i > 0) {
    // Never quicker than 8% of the length: a faster change would leave a step in the foam
    const span = Math.min(8 + (zone.blend ?? 5), zone.end - zone.start);
    const into = pct - zone.start;
    if (span > 0 && into < span) {
      const prev = zoneDepth(zones[i - 1], Math.min(pct, zones[i - 1].end), v);
      depth = prev + (depth - prev) * smooth(Math.max(0, into / span));
    }
  }
  return depth;
}
