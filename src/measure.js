/**
 * Measurement helpers — sample the actual geometry engine at any station.
 * Shared by the Master Scale panel, station guidelines, and hover readout.
 * Values are never hardcoded; they come from generateOutline / rocker / thickness.
 */

import {
  generateOutline, generateRocker, generateThickness, inchesToMeters,
} from './geometry/surfboardGeometry';

// Fixed shaper stations (inches from an end) — Shape3D / AkuShaper inches mode
export const STATION_OFFSETS = [1, 3, 6, 12, 24];

export function boardLength(params) {
  return params.lengthIn || (params.lengthFt * 12 + (params.lengthIn_extra || 0));
}

/** Build a cheap sampler over the current params (call once per param change). */
export function sampleBoard(params) {
  const L = boardLength(params);
  const outline = generateOutline(params);
  const rocker = generateRocker(params);
  const thick = generateThickness(params);
  const Lm = inchesToMeters(L);

  const at = (arr, key, xIn) => {
    const idx = Math.max(0, Math.min(1, xIn / L)) * (arr.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(lo + 1, arr.length - 1);
    const f = idx - lo;
    return arr[lo][key] * (1 - f) + arr[hi][key] * f;
  };

  let minZ = Infinity, apexX = L / 2;
  for (const p of rocker) if (p.z < minZ) { minZ = p.z; apexX = p.x; }

  return {
    L, Lm, minZ, apexX,
    halfWidthAt: (xIn) => at(outline, 'halfWidth', xIn),
    widthAt:     (xIn) => at(outline, 'halfWidth', xIn) * 2,
    rockerAt:    (xIn) => at(rocker, 'z', xIn) - minZ, // height above flat reference
    rockerRawAt: (xIn) => at(rocker, 'z', xIn),
    thickAt:     (xIn) => at(thick, 'thickness', xIn),
  };
}

/** Ordered, de-duplicated station list (inches from nose): 1/3/6/12/24 from each end + center. */
export function stationList(L) {
  const raw = [
    ...STATION_OFFSETS,          // from nose
    L / 2,                       // center
    ...STATION_OFFSETS.map(s => L - s), // from tail
  ];
  const out = [];
  for (const x of raw.sort((a, b) => a - b)) {
    if (x <= 0.5 || x >= L - 0.5) continue;
    if (out.length && Math.abs(x - out[out.length - 1]) < 1.0) continue; // dedupe near-collisions
    out.push(x);
  }
  return out;
}

// ── formatters ────────────────────────────────────────────────────────────
export function fmtFtIn(L) {
  const ft = Math.floor(L / 12);
  const rem = Math.round((L - ft * 12) * 10) / 10;
  return `${ft}'${rem}"`;
}

/** Decimal inches, trailing zeros trimmed (14", 2.5"). */
export function fmtIn(v) {
  if (v == null || Number.isNaN(v)) return '';
  const r = Math.round(v * 100) / 100;
  return `${Number.isInteger(r) ? r : parseFloat(r.toFixed(2))}"`;
}

/** Fixed 2-decimal inches for the Master Scale (21.00", 2.50"). */
export function fmtIn2(v) {
  if (v == null || Number.isNaN(v)) return '';
  return `${v.toFixed(2)}"`;
}
