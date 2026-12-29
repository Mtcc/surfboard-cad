/**
 * Measurement helpers shared by the Master Scale panel, station guidelines and
 * hover readout. Values come straight from the board model that is drawn.
 */

import { getBoard } from './geometry/boardModel.js';

// Fixed shaper stations (inches from an end) — Shape3D / AkuShaper inches mode
export const STATION_OFFSETS = [1, 3, 6, 12, 24];

export function boardLength(params) {
  return params.lengthFt * 12 + (params.lengthIn_extra || 0);
}

/** Exact measurements at any distance from the nose (inches). */
export function sampleBoard(params) {
  const b = getBoard(params);
  return {
    L: b.L, Lm: b.L * 0.0254,
    halfWidthAt: b.halfWidth,
    widthAt: (xIn) => b.halfWidth(xIn) * 2,
    rockerAt: b.rocker,   // bottom at the stringer, above the level flat spot
    thickAt: b.thickness, // on the stringer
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
