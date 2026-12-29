/**
 * Board model: the single source of truth for a board's shape.
 *
 * Everything (3D view, on-screen measurements, volume, STL, DXF, G-code) reads
 * from here, so what is drawn is what is measured and what is exported.
 * Pure math, no three.js. All values are inches unless a name says otherwise.
 *
 * Measuring conventions match common shaping software:
 *   nose / tail width  measured 12" from each end
 *   thickness          measured on the stringer
 *   rocker             bottom at the stringer, above the level flat spot
 *
 * Axes: x = distance from nose, z = distance from stringer, y = height.
 */
import { contourDepth, resolveZones } from './bottomContour.js';

export const LITERS_PER_IN3 = 0.016387064;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const smooth = (t) => { const c = clamp(t, 0, 1); return c * c * (3 - 2 * c); };
const lerp = (a, b, t) => a + (b - a) * t;

// ── Curves ──────────────────────────────────────────────────────────────────

/** C2 cubic spline through every knot. Natural at the first knot, level at the last. */
function levelEndSpline(xs, ys) {
  const n = xs.length;
  const a = new Array(n).fill(0), b = new Array(n).fill(1), c = new Array(n).fill(0), d = new Array(n).fill(0);
  const h = (i) => xs[i + 1] - xs[i];
  for (let i = 1; i < n - 1; i++) {
    a[i] = h(i - 1); b[i] = 2 * (h(i - 1) + h(i)); c[i] = h(i);
    d[i] = 6 * ((ys[i + 1] - ys[i]) / h(i) - (ys[i] - ys[i - 1]) / h(i - 1));
  }
  a[n - 1] = h(n - 2); b[n - 1] = 2 * h(n - 2);
  d[n - 1] = -6 * (ys[n - 1] - ys[n - 2]) / h(n - 2);
  for (let i = 1; i < n; i++) {
    const m = a[i] / b[i - 1];
    b[i] -= m * c[i - 1]; d[i] -= m * d[i - 1];
  }
  const k = new Array(n);
  k[n - 1] = d[n - 1] / b[n - 1];
  for (let i = n - 2; i >= 0; i--) k[i] = (d[i] - c[i] * k[i + 1]) / b[i];
  return (x) => {
    let i = 0;
    while (i < n - 2 && x > xs[i + 1]) i++;
    const H = h(i), A = (xs[i + 1] - x) / H, B = 1 - A;
    return A * ys[i] + B * ys[i + 1] + ((A ** 3 - A) * k[i] + (B ** 3 - B) * k[i + 1]) * H * H / 6;
  };
}

/**
 * Curve from a tip (distance 0) to a level peak (distance span), exactly through
 * the knots. `q` sets the tip: 0.5 = fully round, 1 = straight-sided point.
 */
export function tipCurve(tip, knots, span, peak, q) {
  const f = levelEndSpline(
    [0, ...knots.map(k => (k.d / span) ** q), 1],
    [tip, ...knots.map(k => k.y), peak],
  );
  return (d) => f(clamp(d / span, 0, 1) ** q);
}

/** True when a tip curve climbs steadily to its peak: no hips, bumps or overshoot. */
export function isFair(tip, knots, span, peak, q) {
  const f = tipCurve(tip, knots, span, peak, q);
  let prev = -Infinity;
  for (let i = 0; i <= 80; i++) {
    const y = f((i / 80) * span);
    if (y < prev - 1e-3 || y > peak + 1e-3) return false;
    prev = y;
  }
  return true;
}

// ── Shape tables ────────────────────────────────────────────────────────────

export const NOSE_Q = { round: 0.5, pointedRound: 0.62, asymmetrical: 0.68, pointed: 0.75 };

/**
 * block  tail block width as a fraction of the 12" tail width (0 = comes to a tip)
 * corner corner radius in inches
 * q      tip roundness
 * edge   trailing edge: flat, V notch (swallow) or W (bat)
 */
export const TAILS = {
  pin:            { block: 0,    q: 0.80 },
  roundPin:       { block: 0,    q: 0.62 },
  round:          { block: 0,    q: 0.50 },
  squash:         { block: 0.52, q: 0.95, corner: 1.0 },
  square:         { block: 0.56, q: 0.95, corner: 0.2 },
  roundedSquare:  { block: 0.54, q: 0.95, corner: 0.6 },
  swallow:        { block: 0.60, q: 0.95, corner: 0.4, edge: 'v' },
  fish:           { block: 0.68, q: 0.95, corner: 0.4, edge: 'v' },
  wingedSwallow:  { block: 0.58, q: 0.95, corner: 0.4, edge: 'v', wing: 0.45 },
  bat:            { block: 0.60, q: 0.95, corner: 0.3, edge: 'w' },
  diamond:        { block: 0.52, q: 0.95, corner: 0, point: 2.5 },
  roundedDiamond: { block: 0.52, q: 0.95, corner: 0, point: 2.5, soft: true },
  wingedSquash:   { block: 0.52, q: 0.95, corner: 0.8, wing: 0.45 },
  wingedRound:    { block: 0,    q: 0.50, wing: 0.45 },
};
export const isNotched = (tail) => TAILS[tail]?.edge === 'v';

// apex: rail apex height as a fraction of thickness. bot: how far the flat of
// the bottom runs before turning up (higher = harder edge). deck: rail fullness.
const RAILS = {
  soft:    { apex: 0.50, bot: 4.0,  deck: 0.2 },
  '50/50': { apex: 0.46, bot: 5.0,  deck: 0 },
  down:    { apex: 0.32, bot: 10.0, deck: 0.2 },
  pinched: { apex: 0.40, bot: 6.0,  deck: -0.3 },
  tucked:  { apex: 0.27, bot: 13.0, deck: 0 },
};
const APEX_SHIFT = { high: 0.07, medium: 0, low: -0.05 };
const DOME = { flat: 2.8, low: 2.5, medium: 2.25, high: 1.9 }; // higher = flatter deck

export const NOSE_STATIONS = [1, 3, 6, 9, 18, 24];
export const TAIL_STATIONS = [1, 3, 6, 9, 18, 24];
/** How far a single station may be pulled off the fair curve before it reads as a lump. */
export const STATION_LIMIT = 0.12;

const lengthOf = (p) => (p.lengthFt != null ? p.lengthFt * 12 + (p.lengthIn_extra || 0) : p.lengthIn);

// ── Outline ─────────────────────────────────────────────────────────────────

/** The spline inputs for each end of the outline, without per-station edits. */
export function outlineSpec(p) {
  const L = lengthOf(p), max = (p.widePointWidthIn ?? p.widthIn) / 2;
  const wp = clamp(p.widePointIn ?? L / 2, 14, L - 14);
  const tail = TAILS[p.tailShape] || TAILS.squash;
  const tailHalf = p.tailWidthIn / 2;
  return {
    L, max, wp, tail,
    nose: { tip: 0, y: p.noseWidthIn / 2, span: wp, q: NOSE_Q[p.noseShape] ?? NOSE_Q.round },
    back: { tip: tailHalf * tail.block, y: tailHalf, span: L - wp, q: tail.q },
  };
}

function buildOutline(p, withEdits) {
  const s = outlineSpec(p);
  const { L, max, wp, tail } = s;
  const end = (e, prefix, stations) => {
    const base = tipCurve(e.tip, [{ d: 12, y: e.y }], e.span, max, e.q);
    if (!withEdits) return base;
    const edits = stations.filter(d => p[`${prefix}${d}`] != null && d < e.span - 1);
    if (!edits.length) return base;
    // Edits scale the fair curve; the ratio is itself a smooth curve, so an edit
    // is hit exactly, blends out to its neighbours and never moves the 12" width.
    const kn = [{ d: 0, r: 1 }, { d: 12, r: 1 }, { d: e.span, r: 1 },
      ...edits.map(d => ({ d, r: p[`${prefix}${d}`] / 2 / Math.max(0.05, base(d)) }))]
      .sort((a, b) => a.d - b.d);
    return (d) => {
      let i = 0;
      while (i < kn.length - 2 && d > kn[i + 1].d) i++;
      const t = smooth((d - kn[i].d) / (kn[i + 1].d - kn[i].d));
      return Math.min(max, base(d) * lerp(kn[i].r, kn[i + 1].r, t));
    };
  };
  const front = end(s.nose, 'noseWidth', NOSE_STATIONS);
  const back = end(s.back, 'tailWidth', TAIL_STATIONS);
  const wingAt = 6, corner = Math.min(tail.corner || 0, s.back.tip * 0.6);

  return (x) => {
    if (x <= wp) return Math.max(0, front(Math.max(0, x)));
    const d = Math.max(0, L - x);
    let hw = back(d);
    if (tail.wing) {
      // the wing steps in behind it, and the step fades out toward a rounded tip
      const fade = tail.block ? 1 : smooth(d / 3);
      hw -= tail.wing * smooth((wingAt - d) / 0.6) * fade;
    }
    if (corner && d < corner) hw -= corner - Math.sqrt(corner ** 2 - (corner - d) ** 2);
    if (tail.point && d < tail.point) {
      const t = d / tail.point;
      hw = back(tail.point) * (tail.soft ? Math.sqrt(t * (2 - t)) * 0.45 + t * 0.55 : t);
    }
    return Math.max(0, hw);
  };
}

// ── Rocker ──────────────────────────────────────────────────────────────────

function buildRocker(p) {
  const L = lengthOf(p), mid = L / 2, staged = p.rockerType === 'staged';
  const flatTo = staged ? { flat: 0.55, moderate: 0.42, aggressive: 0.28 } : {};
  const exp = staged ? { flat: 2.4, moderate: 2.2, aggressive: 2.05 }
                     : { flat: 3.0, moderate: 2.5, aggressive: 2.1 };
  const side = (kind, rise) => {
    const s = flatTo[kind] ?? (staged ? 0.42 : 0), e = exp[kind] ?? exp.moderate;
    return (t) => (t <= s ? 0 : rise * ((t - s) / (1 - s)) ** e);
  };
  const nose = side(p.entryRocker, p.noseRockerIn), tail = side(p.exitRocker, p.tailRockerIn);
  return (x) => (x <= mid ? nose((mid - x) / mid) : tail((x - mid) / mid));
}

// ── Thickness ───────────────────────────────────────────────────────────────

export const TIP_THICKNESS = { nose: 0.45, tail: 0.5 };

export function thicknessSpec(p) {
  const L = lengthOf(p), at = clamp(p.widePointIn ?? L / 2, L * 0.4, L * 0.6);
  return {
    L, at, max: p.thicknessIn,
    nose: { tip: Math.min(TIP_THICKNESS.nose, p.noseThicknessIn * 0.6), y: p.noseThicknessIn, span: at, q: 0.55 },
    back: { tip: Math.min(TIP_THICKNESS.tail, p.tailThicknessIn * 0.6), y: p.tailThicknessIn, span: L - at, q: 0.55 },
  };
}

function buildThickness(p) {
  const s = thicknessSpec(p);
  const make = (e) => tipCurve(e.tip, [{ d: 12, y: e.y }], e.span, s.max, e.q);
  const front = make(s.nose), back = make(s.back);
  const pointed = !(TAILS[p.tailShape] || TAILS.squash).block || (TAILS[p.tailShape] || {}).point;
  const roundOff = (d) => (d >= 0.4 ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d / 0.4) ** 2)));
  return (x) => {
    const c = clamp(x, 0, s.L);
    return c <= s.at ? front(c) * roundOff(c) : back(s.L - c) * (pointed ? roundOff(s.L - c) : 1);
  };
}

// ── Assembled board ─────────────────────────────────────────────────────────

function buildBoard(p) {
  const L = lengthOf(p);
  const halfWidth = buildOutline(p, true);
  const fairHalfWidth = buildOutline(p, false);
  const rocker = buildRocker(p);
  const thickness = buildThickness(p);
  const zones = resolveZones(p);
  const tail = TAILS[p.tailShape] || TAILS.squash;
  const rail = RAILS[p.railType] || RAILS['50/50'];
  const domeExp = DOME[p.deckDome] ?? DOME.low;
  const apexBody = rail.apex + (APEX_SHIFT[p.railApex] ?? 0);

  // Trailing edge: where the board ends at a given distance from the stringer
  const tipHalf = halfWidth(L);
  const notch = tail.edge === 'v' ? clamp(p.swallowDepthIn || 3, 0.5, 6) : tail.edge === 'w' ? 1.25 : 0;
  const edgeX = (z) => {
    if (!notch || tipHalf <= 0) return L;
    const r = clamp(Math.abs(z) / tipHalf, 0, 1);
    return tail.edge === 'v' ? L - notch * (1 - r ** 1.15) : L - notch * (1 - Math.abs(2 * r - 1));
  };

  /** Everything about the slice at x that does not depend on z. */
  function slice(x) {
    const t = x / L, hw = halfWidth(x), T = thickness(x), rk = rocker(x);
    const toNose = 1 - smooth(t / 0.22), toTail = smooth((t - 0.68) / 0.32);
    const apexFrac = lerp(lerp(apexBody, 0.5, toNose * 0.7), Math.min(apexBody, 0.3), toTail);
    const bot = lerp(lerp(rail.bot, 4, toNose), Math.max(rail.bot, 14), toTail);
    const deck = domeExp + rail.deck;
    const fade = Math.min(1, hw / 3.5);
    const cap = 0.25 * T;
    const contour = (v) => clamp(contourDepth(zones, t * 100, v) * fade, -cap, cap);
    const c0 = contour(0), base1 = contour(1) - c0;
    const apexY = rk + Math.max(apexFrac * T + base1, base1 + 0.12 * T);
    return { x, hw, T, rk, bot, deck, contour, c0, base1, apexY };
  }
  const deckAt = (s, v) => s.apexY + (s.rk + s.T - s.apexY) * Math.sqrt(Math.max(0, 1 - v ** s.deck));
  const bottomAt = (s, v) => {
    const base = s.contour(v) - s.c0;
    return s.rk + base + (s.apexY - s.rk - s.base1) * (1 - Math.sqrt(Math.max(0, 1 - v ** s.bot)));
  };

  const board = {
    params: p, L, zones, tail, notch, tipHalf,
    halfWidth, fairHalfWidth, rocker, thickness, edgeX, slice, deckAt, bottomAt,
    /** {deck, bottom} heights at a plan position, or null when off the board. */
    heightsAt(x, z) {
      if (x < 0 || x > L || x > edgeX(z)) return null;
      const s = slice(x), v = Math.abs(z) / (s.hw || 1e-9);
      return v > 1 ? null : { deck: deckAt(s, v), bottom: bottomAt(s, v), apex: s.apexY };
    },
  };
  board.mesh = buildMesh(board);
  board.volumeL = meshVolume(board.mesh) * LITERS_PER_IN3;
  return board;
}

// ── Mesh ────────────────────────────────────────────────────────────────────

/**
 * Closed triangle mesh (inches). Vertices lie on the exact surface; there is no
 * control-point approximation. Rows run nose to tail, columns rail to rail.
 * wall = the squared-off tail face, with its own vertices so it shades crisply.
 */
function buildMesh(b) {
  const { L } = b, HALF = 36, COLS = 2 * HALF + 1;
  const vs = Array.from({ length: COLS }, (_, i) => Math.sin(((i - HALF) / HALF) * Math.PI / 2));
  vs[HALF] = 0; vs[0] = -1; vs[COLS - 1] = 1;

  // Row stations: dense at the tips, and exactly on the stations people measure
  const xs = [];
  for (let i = 1; i <= 54; i++) xs.push(14 * (i / 54) ** 2.4);
  const bodyEnd = L - 12;
  const n = Math.ceil((bodyEnd - 14) / 0.5);
  for (let i = 1; i < n; i++) xs.push(14 + (i / n) * (bodyEnd - 14));
  for (const s of [12, bodyEnd, L / 2, clamp(b.params.widePointIn ?? L / 2, 14, L - 14), thicknessSpec(b.params).at]) xs.push(s);
  xs.sort((a, c) => a - c);
  const rows = xs.filter((x, i) => i === 0 || x - xs[i - 1] > 1e-4);
  const body = rows.length, TAIL = 76;

  // In the tail the rows bend to meet the trailing edge, which is what forms a
  // swallow or bat tail directly, with no boolean cutting.
  const endX = vs.map((v) => {
    if (!b.notch) return L;
    let lo = L - b.notch - 0.01, hi = L;
    for (let i = 0; i < 48; i++) {
      const m = (lo + hi) / 2;
      if (m < b.edgeX(v * b.halfWidth(m))) lo = m; else hi = m;
    }
    return hi;
  });
  const pointed = b.halfWidth(L) < 1e-6;
  const pos = [], idx = [];
  const push = (x, y, z) => { pos.push(x, y, z); return pos.length / 3 - 1; };

  const tip = push(0, b.rocker(0), 0);
  const deck = [], bottom = [];
  const addRow = (xAt) => {
    const d = [], u = [];
    let cachedX = null, s = null;
    for (let c = 0; c < COLS; c++) {
      const x = xAt(c);
      if (x !== cachedX) { s = b.slice(x); cachedX = x; }
      const v = Math.abs(vs[c]), z = vs[c] * s.hw;
      if (v === 1) { const i = push(x, s.apexY, z); d.push(i); u.push(i); }
      else { d.push(push(x, b.deckAt(s, v), z)); u.push(push(x, b.bottomAt(s, v), z)); }
    }
    deck.push(d); bottom.push(u);
  };
  for (const x of rows) addRow(() => x);
  const from = rows[body - 1];
  const lastRow = pointed ? TAIL - 1 : TAIL;
  for (let i = 1; i <= lastRow; i++) {
    const s = 1 - (1 - i / TAIL) ** 2.4;
    addRow((c) => (i === TAIL ? endX[c] : from + (endX[c] - from) * s));
  }

  const tri = (a, c, d) => { if (a !== c && c !== d && a !== d) idx.push(a, d, c); };
  const R = deck.length;
  for (let c = 0; c < COLS - 1; c++) {
    tri(tip, deck[0][c], deck[0][c + 1]);
    tri(tip, bottom[0][c + 1], bottom[0][c]);
    for (let r = 0; r < R - 1; r++) {
      tri(deck[r][c], deck[r + 1][c], deck[r + 1][c + 1]);
      tri(deck[r][c], deck[r + 1][c + 1], deck[r][c + 1]);
      tri(bottom[r][c], bottom[r + 1][c + 1], bottom[r + 1][c]);
      tri(bottom[r][c], bottom[r][c + 1], bottom[r + 1][c + 1]);
    }
  }
  const D = deck[R - 1], U = bottom[R - 1];
  if (pointed) {
    const end = push(L, b.rocker(L), 0);
    for (let c = 0; c < COLS - 1; c++) { tri(D[c], end, D[c + 1]); tri(U[c], U[c + 1], end); }
  } else {
    const copy = (i) => push(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
    const D2 = D.map(copy), U2 = U.map((i, c) => (i === D[c] ? D2[c] : copy(i)));
    for (let c = 0; c < COLS - 1; c++) { tri(D2[c], U2[c], U2[c + 1]); tri(D2[c], U2[c + 1], D2[c + 1]); }
  }
  return { positions: pos, indices: idx };
}

export function meshVolume({ positions: p, indices: t }) {
  let v = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
       - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
       + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return v / 6;
}

/** Counts edges not shared by exactly two opposite-facing triangles (0 = watertight). */
export function openEdges({ positions: p, indices: t }) {
  const ids = new Map(), id = [];
  for (let i = 0; i < p.length; i += 3) {
    const k = `${p[i].toFixed(6)},${p[i + 1].toFixed(6)},${p[i + 2].toFixed(6)}`;
    if (!ids.has(k)) ids.set(k, ids.size);
    id.push(ids.get(k));
  }
  const edges = new Map();
  for (let i = 0; i < t.length; i += 3) {
    const f = [id[t[i]], id[t[i + 1]], id[t[i + 2]]];
    if (f[0] === f[1] || f[1] === f[2] || f[0] === f[2]) continue;
    for (let e = 0; e < 3; e++) {
      const k = `${f[e]}>${f[(e + 1) % 3]}`;
      edges.set(k, (edges.get(k) || 0) + 1);
    }
  }
  let bad = 0;
  for (const [k, n] of edges) {
    const [a, b] = k.split('>');
    if (n !== 1 || edges.get(`${b}>${a}`) !== 1) bad++;
  }
  return bad;
}

// ── Cache ───────────────────────────────────────────────────────────────────
// Several panels ask about the same board on each render; build it once.
const cache = new Map();
export function getBoard(params) {
  const key = JSON.stringify(params);
  let b = cache.get(key);
  if (!b) {
    b = buildBoard(params);
    cache.set(key, b);
    if (cache.size > 6) cache.delete(cache.keys().next().value);
  }
  return b;
}
