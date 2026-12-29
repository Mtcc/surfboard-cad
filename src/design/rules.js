/**
 * Design guardrails. Three layers:
 *   constrain()   repairs anything the geometry cannot build (bad files, bad AI
 *                 replies, extreme combinations). Always on.
 *   sliderLimits() keeps the controls inside the normal range for the board type.
 *                 Can be widened by the user.
 *   checkDesign() reviews the finished board and offers one-click fixes.
 *                 'error' blocks manufacturing exports, 'warn' asks for a confirm.
 */
import { BOARD_CONSTRAINTS } from '../data/constraints.js';
import { TEMPLATES } from '../data/templates.js';
import { CONCAVE_TYPES } from '../data/concavePresets.js';
import { zonesForContour } from '../geometry/bottomContour.js';
import {
  getBoard, isFair, isNotched, outlineSpec, thicknessSpec, TIP_THICKNESS,
  NOSE_Q, TAILS, NOSE_STATIONS, TAIL_STATIONS, STATION_LIMIT,
} from '../geometry/boardModel.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const round2 = (v) => Math.round(v * 100) / 100;

/** Outer limits: beyond these it is not a surfboard, whatever the type. */
export const HARD = {
  lengthIn: [54, 144], widthIn: [15, 28], thicknessIn: [1.75, 4.5],
  noseRockerIn: [0.5, 9], tailRockerIn: [0.25, 5], swallowDepthIn: [1, 6],
};

const CHOICES = {
  noseShape: Object.keys(NOSE_Q),
  tailShape: Object.keys(TAILS),
  rockerType: ['continuous', 'staged'],
  entryRocker: ['flat', 'moderate', 'aggressive'],
  exitRocker: ['flat', 'moderate', 'aggressive'],
  deckDome: ['flat', 'low', 'medium', 'high'],
  railType: ['soft', '50/50', 'down', 'pinched', 'tucked'],
  railApex: ['high', 'medium', 'low'],
  finConfig: ['single', 'twin', 'thruster', 'quad', '2+1', '5fin'],
};

export const LABELS = {
  lengthIn: 'Length', widthIn: 'Width', thicknessIn: 'Thickness', widePointIn: 'Wide point',
  noseWidthIn: 'Nose width', tailWidthIn: 'Tail width',
  noseThicknessIn: 'Nose thickness', tailThicknessIn: 'Tail thickness',
  noseRockerIn: 'Nose rocker', tailRockerIn: 'Tail rocker', swallowDepthIn: 'Swallow depth',
};

export const lengthOf = (p) => p.lengthFt * 12 + (p.lengthIn_extra || 0);

/** Range of 12" values that still gives one clean curve from tip to peak. */
function fairRange(end, peak) {
  const xi = (12 / end.span) ** end.q;
  const line = end.tip + (peak - end.tip) * xi;
  const ok = (y) => isFair(end.tip, [{ d: 12, y }], end.span, peak, end.q);
  let lo = line, hi = peak;
  if (!ok(hi)) {
    for (let i = 0; i < 16; i++) { const m = (lo + hi) / 2; if (ok(m)) lo = m; else hi = m; }
    hi = lo;
  }
  return [end.tip + (peak - end.tip) * xi * 0.85, hi];
}

/** Buildable range for each value that depends on the rest of the board. */
export function shapeLimits(p) {
  const L = lengthOf(p);
  // The tail block scales with the tail width, so solve that end with a fixed share
  const o = outlineSpec(p), t = thicknessSpec(p);
  const nose = fairRange(o.nose, o.max);
  const back = fairRange({ ...o.back, tip: 0.7 * o.max * o.tail.block }, o.max);
  const nt = fairRange({ ...t.nose, tip: TIP_THICKNESS.nose }, t.max), tt = fairRange({ ...t.back, tip: TIP_THICKNESS.tail }, t.max);
  const inset = (r, k) => [round2(r[0] * k + 0.005), round2(r[1] * k - 0.005)];
  return {
    widePointIn: [round2(L * 0.35), round2(L * 0.68)],
    noseWidthIn: inset(nose, 2),
    tailWidthIn: inset(back, 2),
    noseThicknessIn: [Math.max(0.9, inset(nt, 1)[0]), inset(nt, 1)[1]],
    tailThicknessIn: [Math.max(0.9, inset(tt, 1)[0]), inset(tt, 1)[1]],
  };
}

function cleanZones(zones) {
  if (!Array.isArray(zones) || !zones.length) return undefined;
  const list = zones.filter(z => z && Number.isFinite(+z.start) && Number.isFinite(+z.end))
    .sort((a, b) => a.start - b.start).slice(0, 12);
  if (!list.length) return undefined;
  let at = 0;
  return list.map((z, i) => {
    const start = at;
    const end = i === list.length - 1 ? 100 : clamp(+z.end, start + 3, 100 - 3 * (list.length - 1 - i));
    at = end;
    const type = CONCAVE_TYPES[z.type] ? z.type : 'flat';
    return {
      ...z, id: z.id ?? i + 1, type, start, end,
      depth: type === 'flat' ? 0 : clamp(+z.depth || 0, 0, type === 'vee' ? 0.15 : 0.25),
      width: clamp(+z.width || 0.7, 0.3, 1),
    };
  });
}

/**
 * Make any set of params buildable. Returns the repaired params and a plain
 * list of what had to change, so nothing is altered silently.
 */
export function constrain(input) {
  const notes = [];
  const boardType = BOARD_CONSTRAINTS[input.boardType] ? input.boardType : 'midLength';
  const base = TEMPLATES[boardType].params;
  const p = { ...base, ...input, boardType };
  const fix = (key, lo, hi) => {
    const want = p[key] == null || p[key] === '' ? NaN : Number(p[key]);
    const v = Number.isFinite(want) ? clamp(want, lo, hi) : clamp(base[key], lo, hi);
    if (!Number.isFinite(want) || Math.abs(v - want) > 0.011) {
      notes.push(`${LABELS[key] || key} set to ${round2(v)}"`);
    }
    p[key] = v;
  };

  const ft = Number(p.lengthFt), inch = Number(p.lengthIn_extra || 0);
  const wantL = Number.isFinite(ft) && Number.isFinite(inch) ? ft * 12 + inch : lengthOf(base);
  const L = clamp(wantL, ...HARD.lengthIn);
  if (L !== wantL || !Number.isFinite(ft)) notes.push(`Length set to ${Math.floor(L / 12)}'${round2(L % 12)}"`);
  p.lengthFt = Math.floor(L / 12);
  p.lengthIn_extra = round2(L - p.lengthFt * 12);
  p.lengthIn = L;

  if (p.widthIn == null) p.widthIn = p.widePointWidthIn;
  fix('widthIn', ...HARD.widthIn);
  p.widePointWidthIn = p.widthIn;
  fix('thicknessIn', ...HARD.thicknessIn);
  p.centerThicknessIn = p.thicknessIn;
  fix('noseRockerIn', ...HARD.noseRockerIn);
  fix('tailRockerIn', ...HARD.tailRockerIn);

  for (const [key, allowed] of Object.entries(CHOICES)) {
    if (!allowed.includes(p[key])) {
      if (input[key] != null) notes.push(`Unknown ${key} "${input[key]}" replaced`);
      p[key] = allowed.includes(base[key]) ? base[key] : allowed[0];
    }
  }
  if (p.noseWidth12 != null) { p.noseWidthIn = p.noseWidth12; delete p.noseWidth12; }

  fix('widePointIn', ...shapeLimits(p).widePointIn);
  const lim = shapeLimits(p);
  for (const k of ['noseWidthIn', 'tailWidthIn', 'noseThicknessIn', 'tailThicknessIn']) fix(k, ...lim[k]);

  if (isNotched(p.tailShape)) {
    if (!p.swallowDepthIn) p.swallowDepthIn = 3;
    fix('swallowDepthIn', ...HARD.swallowDepthIn);
  }

  if (p.concaveZones !== undefined) p.concaveZones = cleanZones(p.concaveZones);
  if (p.concaveZones === undefined) delete p.concaveZones;

  // Single-station outline edits stay close to the fair curve
  const edits = [...NOSE_STATIONS.map(s => ['noseWidth', s]), ...TAIL_STATIONS.map(s => ['tailWidth', s])]
    .filter(([k, s]) => p[k + s] != null);
  if (edits.length) {
    const plain = { ...p };
    edits.forEach(([k, s]) => delete plain[k + s]);
    const b = getBoard(plain);
    for (const [k, s] of edits) {
      const w = 2 * b.fairHalfWidth(k === 'noseWidth' ? s : b.L - s), want = Number(p[k + s]);
      if (!Number.isFinite(want)) { delete p[k + s]; continue; }
      const v = clamp(want, w * (1 - STATION_LIMIT), Math.min(p.widthIn, w * (1 + STATION_LIMIT)));
      if (Math.abs(v - want) > 0.02) notes.push(`${k === 'noseWidth' ? 'Nose' : 'Tail'} ${s}" width held at ${round2(v)}" to keep the outline smooth`);
      p[k + s] = v;
    }
  }
  return { params: p, notes };
}

/** Apply an edit: linked values follow, unless the same edit set them explicitly. */
export function applyEdit(prev, next) {
  const u = { ...next };
  const changed = (k) => next[k] !== undefined && next[k] !== prev[k];
  const scale = (keys, f) => keys.forEach((k) => {
    if (u[k] != null && !changed(k)) u[k] = round2(u[k] * f);
  });

  const width = changed('widthIn') ? next.widthIn : changed('widePointWidthIn') ? next.widePointWidthIn : prev.widthIn;
  u.widthIn = u.widePointWidthIn = width;
  if (width > 0 && width !== prev.widthIn) {
    scale(['noseWidthIn', 'tailWidthIn', ...NOSE_STATIONS.map(s => `noseWidth${s}`), ...TAIL_STATIONS.map(s => `tailWidth${s}`)], width / prev.widthIn);
  }
  const thick = changed('thicknessIn') ? next.thicknessIn : changed('centerThicknessIn') ? next.centerThicknessIn : prev.thicknessIn;
  u.thicknessIn = u.centerThicknessIn = thick;
  if (thick > 0 && thick !== prev.thicknessIn) scale(['noseThicknessIn', 'tailThicknessIn'], thick / prev.thicknessIn);

  if (lengthOf(next) !== lengthOf(prev)) scale(['widePointIn'], lengthOf(next) / lengthOf(prev));
  if (changed('bottomContour') && !changed('concaveZones')) u.concaveZones = zonesForContour(next.bottomContour);
  return constrain(u);
}

/** Slider ranges. With the guard on, they stop at what is normal for the board type. */
export function sliderLimits(p, guard) {
  const C = BOARD_CONSTRAINTS[p.boardType], L = lengthOf(p), shape = shapeLimits(p);
  const usual = {
    lengthIn: [C.lengthIn.min, C.lengthIn.max],
    widthIn: [C.widthIn.min, C.widthIn.max],
    thicknessIn: [C.thicknessIn.min, C.thicknessIn.max],
    noseRockerIn: [C.noseRockerIn.min, C.noseRockerIn.max],
    tailRockerIn: [C.tailRockerIn.min, C.tailRockerIn.max],
    widePointIn: [C.widePointPct.min * L, C.widePointPct.max * L],
    noseWidthIn: [C.noseWidthRatio.min * p.widthIn, C.noseWidthRatio.max * p.widthIn],
    tailWidthIn: [C.tailWidthRatio.min * p.widthIn, C.tailWidthRatio.max * p.widthIn],
  };
  const out = {};
  for (const key of Object.keys(LABELS)) {
    const outer = shape[key] || HARD[key];
    let [lo, hi] = outer;
    if (guard && usual[key]) {
      const a = Math.max(lo, usual[key][0]), b = Math.min(hi, usual[key][1]);
      if (a < b) [lo, hi] = [a, b];
    }
    // Never strand the current value outside its own slider
    out[key] = { min: round2(Math.min(lo, p[key] ?? lo)), max: round2(Math.max(hi, p[key] ?? hi)) };
  }
  return out;
}

const fmtLen = (L) => `${Math.floor(L / 12)}'${round2(L % 12)}"`;

/** Review a finished board. Each issue: { level, title, detail, patch? } */
export function checkDesign(p) {
  const issues = [];
  const add = (level, title, detail, patch) => issues.push({ level, title, detail, patch });
  let b;
  try { b = getBoard(p); } catch (e) { b = null; add('error', 'Shape cannot be built', e.message); }
  if (!b) return issues;

  const C = BOARD_CONSTRAINTS[p.boardType], L = b.L;
  if (!(b.volumeL > 5)) {
    add('error', 'The 3D shape is broken', 'Undo the last change or load a template.');
  }

  const typical = [
    ['lengthIn', L, C.lengthIn, 1], ['widthIn', p.widthIn, C.widthIn, 1],
    ['thicknessIn', p.thicknessIn, C.thicknessIn, 1],
    ['widePointIn', p.widePointIn, C.widePointPct, L],
    ['noseWidthIn', p.noseWidthIn, C.noseWidthRatio, p.widthIn],
    ['tailWidthIn', p.tailWidthIn, C.tailWidthRatio, p.widthIn],
    ['noseRockerIn', p.noseRockerIn, C.noseRockerIn, 1],
    ['tailRockerIn', p.tailRockerIn, C.tailRockerIn, 1],
  ];
  if (isNotched(p.tailShape) && C.swallowDepthIn) typical.push(['swallowDepthIn', p.swallowDepthIn, C.swallowDepthIn, 1]);
  for (const [key, val, r, k] of typical) {
    const lo = r.min * k, hi = r.max * k;
    if (val >= lo - 0.01 && val <= hi + 0.01) continue;
    const to = val < lo ? r.ideal[0] * k : r.ideal[1] * k;
    const show = key === 'lengthIn' ? fmtLen : (v) => `${round2(v)}"`;
    add('warn', `${LABELS[key]} ${show(val)} is unusual for a ${C.label}`, `Normal range is ${show(lo)} to ${show(hi)}.`,
      key === 'lengthIn' ? { lengthFt: Math.floor(to / 12), lengthIn_extra: to % 12 } : { [key]: round2(to) });
  }

  if (b.volumeL < C.volumeL.min || b.volumeL > C.volumeL.max) {
    const low = b.volumeL < C.volumeL.min;
    add('warn', `${b.volumeL.toFixed(1)} L is ${low ? 'low' : 'high'} for a ${C.label}`,
      `Normal range is ${C.volumeL.min} to ${C.volumeL.max} L. Adjust thickness or width.`);
  }

  // Foam left between deck and the deepest part of the bottom
  let thin = Infinity, thinAt = 0;
  for (let x = 12; x <= L - 12; x += 2) {
    const s = b.slice(x);
    for (const v of [0, 0.25, 0.5]) {
      const t = b.deckAt(s, v) - b.bottomAt(s, v);
      if (t < thin) { thin = t; thinAt = x; }
    }
  }
  if (thin < 0.9) {
    add('error', `Only ${thin.toFixed(2)}" of foam ${Math.round(thinAt)}" from the nose`, 'Too thin to hold together. Add nose or tail thickness, or reduce the concave.');
  } else if (thin < 1.1) {
    add('warn', `Thin spot: ${thin.toFixed(2)}" of foam ${Math.round(thinAt)}" from the nose`, 'Easy to snap. Add nose or tail thickness, or reduce the concave.');
  }

  // A swallow cut must stop behind the fins
  if (isNotched(p.tailShape) && p.swallowDepthIn > 5.5) {
    add('warn', 'Swallow cut is close to the fins', 'Twin and keel fins often sit about 6" up from the tail.', { swallowDepthIn: 5 });
  }
  return issues;
}

/** Apply every available one-click fix. */
export function fixAll(p) {
  let cur = p;
  for (let i = 0; i < 3; i++) {
    const patch = Object.assign({}, ...checkDesign(cur).map(x => x.patch || {}));
    if (!Object.keys(patch).length) break;
    cur = applyEdit(cur, { ...cur, ...patch }).params;
  }
  return cur;
}
