/**
 * 3-axis foam milling: one program for the deck, one for the bottom.
 *
 * Units are mm and mm/min throughout. Tool paths are computed for a ball-nose
 * cutter, so its curved tip touches the surface instead of cutting into it.
 * Each side stops WEB mm short of the rail apex; the thin skin left between the
 * two sides holds the board in the block and is trimmed by hand.
 *
 * This output has only been checked in software. It must be simulated first.
 */
import { getBoard } from '../geometry/boardModel.js';

const MM = 25.4;
const WEB = 1.5;
const MARGIN = 5;       // foam above and below the board in the block
const ALLOWANCE = 1.5;  // left by roughing for the finishing pass

export const DEFAULT_CNC = {
  cutterDia: 12.7, stepover: 4, depthPerPass: 20, feed: 2500, plunge: 800, rpm: 16000, safeZ: 15,
};
export const CNC_LIMITS = {
  cutterDia: [6, 40], stepover: [1, 12], depthPerPass: [2, 60],
  feed: [200, 10000], plunge: [50, 4000], rpm: [3000, 24000], safeZ: [5, 60],
};

export function checkCnc(o) {
  const names = { cutterDia: 'Cutter diameter', stepover: 'Stepover', depthPerPass: 'Depth per pass', feed: 'Cutting speed', plunge: 'Plunge speed', rpm: 'Spindle speed', safeZ: 'Safe height' };
  const bad = [];
  for (const [k, [lo, hi]] of Object.entries(CNC_LIMITS)) {
    if (!Number.isFinite(o[k]) || o[k] < lo || o[k] > hi) bad.push(`${names[k]} must be ${lo} to ${hi}.`);
  }
  if (o.stepover > o.cutterDia / 2) bad.push('Stepover must be no more than half the cutter diameter.');
  if (o.plunge > o.feed) bad.push('Plunge speed must not exceed cutting speed.');
  return bad;
}

/** Block size and placement (mm). Z is measured up from the block's underside. */
export function blockFor(params) {
  const b = getBoard(params), p = b.mesh.positions;
  let lo = Infinity, hi = -Infinity;
  for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); }
  const lift = MARGIN - lo * MM;
  return { b, lift, height: Math.ceil(hi * MM + lift + MARGIN) };
}

/** Height field for one side: z(x, y) in mm relative to the top of the block. */
function sideSurface({ b, lift, height }, side) {
  const L = b.L * MM, sign = side === 'deck' ? 1 : -1;
  const toTop = (inch) => (side === 'deck' ? inch * MM + lift - height : -(inch * MM + lift));
  const slices = new Map();
  const slice = (x) => {
    const k = Math.round(x * 1000);
    let s = slices.get(k);
    if (!s) { s = b.slice(Math.min(b.L, Math.max(0, x / MM))); slices.set(k, s); }
    return s;
  };
  const y = side === 'deck' ? b.deckAt : b.bottomAt;
  const floor = (x) => toTop(slice(x).apexY) + WEB;
  const z = (x, yy) => {
    const f = floor(x), zi = Math.abs(yy) / MM;
    if (x < 0 || x > L || x / MM > b.edgeX(zi)) return f;
    const s = slice(x);
    return zi >= s.hw ? f : Math.max(f, toTop(y(s, zi / s.hw)));
  };

  // Steep or sharp places where sampling under the cutter could miss a high spot:
  // the rails and the trailing edge are added as explicit points.
  const CELL = 8, cells = new Map();
  const add = (x, yy, zz) => {
    const k = `${Math.floor(x / CELL)},${Math.floor(yy / CELL)}`;
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push([x, yy, zz]);
  };
  // Finer steps, and the full width, near the ends where the shape turns fastest
  const tailZone = L - b.notch * MM - 12;
  for (let x = 0; x <= L; x += x < 12 || x > tailZone ? 0.5 : 1.5) {
    const s = b.slice(x / MM), full = x < 12 || x > tailZone;
    for (let i = 0; i <= 56; i++) {
      const v = 1 - (full ? 1 : 0.35) * (1 - i / 56) ** 1.6, zi = v * s.hw;
      if (x / MM > b.edgeX(zi)) continue;
      const h = Math.max(toTop(s.apexY) + WEB, toTop(y(s, v)));
      add(x, zi * MM, h); add(x, -zi * MM, h);
    }
  }
  for (let zi = 0; zi <= b.tipHalf; zi += 0.04) {
    const x = b.edgeX(zi), s = b.slice(x), v = Math.min(1, zi / (s.hw || 1));
    const h = Math.max(toTop(s.apexY) + WEB, toTop(y(s, v)));
    add(x * MM, zi * MM, h); add(x * MM, -zi * MM, h);
  }
  const near = (x, yy, r, fn) => {
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((yy - r) / CELL); j <= Math.floor((yy + r) / CELL); j++)
        for (const q of cells.get(`${i},${j}`) || []) fn(q);
  };
  return { z, near, L, sign };
}

/** Lowest safe height for the cutter tip at (x, y): the classic drop-cutter. */
function dropCutter(surf, R) {
  const ring = [[0, 0, 0]];
  for (const f of [0.2, 0.4, 0.6, 0.8, 0.95]) {
    for (let a = 0; a < 12; a++) {
      const t = (a / 12) * 2 * Math.PI;
      ring.push([f * R * Math.cos(t), f * R * Math.sin(t), Math.sqrt(1 - f * f) * R - R]);
    }
  }
  return (x, y) => {
    let top = -Infinity;
    for (const [dx, dy, dz] of ring) top = Math.max(top, surf.z(x + dx, y + dy) + dz);
    surf.near(x, y, R, ([qx, qy, qz]) => {
      const d2 = (qx - x) ** 2 + (qy - y) ** 2;
      if (d2 < R * R) top = Math.max(top, qz + Math.sqrt(R * R - d2) - R);
    });
    return top;
  };
}

/** Drop points that lie on a straight line within tol. */
function simplify(pts, tol = 0.01) {
  if (pts.length < 3) return pts;
  const out = [pts[0]];
  let a = 0;
  for (let i = 2; i < pts.length; i++) {
    const [x0, z0] = pts[a], [x1, z1] = pts[i];
    for (let j = a + 1; j < i; j++) {
      const f = (pts[j][0] - x0) / (x1 - x0 || 1);
      if (Math.abs(z0 + f * (z1 - z0) - pts[j][1]) > tol) { out.push(pts[i - 1]); a = i - 1; break; }
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function buildGCode(params, side, options = {}) {
  const o = { ...DEFAULT_CNC, ...options };
  const problems = checkCnc(o);
  if (problems.length) throw new Error(problems.join(' '));

  const block = blockFor(params), { b, height } = block;
  const surf = sideSurface(block, side), R = o.cutterDia / 2, drop = dropCutter(surf, R);
  const L = surf.L, clear = o.cutterDia * 1.25, DX = 2;

  // Rows run nose to tail. Each covers only the board plus a cutter-wide channel.
  // Points are closer together at the tips, where a straight move would cut a corner.
  const reach = [];
  const nearEnd = (x) => Math.abs(x) < 10 || (x > L - b.notch * MM - 10 && x < L + 10);
  for (let x = -clear; x <= L + clear; x += nearEnd(x) ? 0.75 : DX) {
    let w = 0;
    for (let q = Math.max(0, x - clear); q <= Math.min(L, x + clear); q += 6) {
      w = Math.max(w, b.halfWidth(q / MM) * MM + Math.sqrt(Math.max(0, clear ** 2 - (q - x) ** 2)));
    }
    reach.push([x, w]);
  }
  const maxY = Math.max(...reach.map(r => r[1]));
  const rowsFor = (step) => {
    const n = Math.ceil(maxY / step), rows = [];
    for (let i = -n; i <= n; i++) {
      const y = i * (maxY / n);
      const pts = reach.filter(r => r[1] >= Math.abs(y) - 1e-6).map(([x]) => [x, drop(x, y)]);
      if (pts.length > 1) rows.push({ y, pts });
    }
    return rows;
  };

  const out = [];
  let mm = 0, minutes = 0, deepest = 0;
  const n2 = (v) => (Math.abs(v) < 0.005 ? 0 : v).toFixed(2);
  // `cleared` is the height foam has already been cut down to at the start point.
  // The cutter goes to just above it at cutting speed, then plunges slowly.
  const cut = (y, pts, cleared) => {
    const path = simplify(pts), from = Math.min(o.safeZ, cleared + 3);
    out.push(`G0 X${n2(path[0][0])} Y${n2(y)}`, `G1 Z${n2(from)} F${o.feed}`, `G1 Z${n2(path[0][1])} F${o.plunge}`);
    minutes += (o.safeZ - from) / o.feed + (from - path[0][1]) / o.plunge;
    path.slice(1).forEach(([x, z], i) => {
      out.push(`G1 X${n2(x)} Z${n2(z)}${i === 0 ? ` F${o.feed}` : ''}`);
      const d = Math.hypot(x - path[i][0], z - path[i][1]);
      mm += d; minutes += d / o.feed;
    });
    for (const q of path) deepest = Math.min(deepest, q[1]);
    out.push(`G0 Z${n2(o.safeZ)}`);
  };

  const rough = rowsFor(o.cutterDia * 0.6), finish = rowsFor(o.stepover);
  const floor = Math.min(...rough.map(r => Math.min(...r.pts.map(q => q[1])))) + ALLOWANCE;
  let flip = false;
  for (let level = -o.depthPerPass, prev = 0, pass = 1; prev > floor; prev = level, level -= o.depthPerPass, pass++) {
    out.push(`(Roughing pass ${pass}, down to Z${n2(Math.max(level, floor))})`);
    for (const row of rough) {
      const segs = [];
      let seg = null;
      for (const [x, z] of row.pts) {
        if (z + ALLOWANCE < prev - 0.01) { if (!seg) segs.push(seg = []); seg.push([x, Math.max(level, z + ALLOWANCE)]); }
        else seg = null;
      }
      for (const s of flip ? segs.reverse() : segs) if (s.length > 1) cut(row.y, flip ? s.reverse() : s, prev);
      flip = !flip;
    }
  }
  out.push('(Finishing pass)');
  for (const row of finish) { 
    const pts = flip ? [...row.pts].reverse() : row.pts;
    cut(row.y, pts, pts[0][1] + ALLOWANCE);
    flip = !flip;
  }

  const blockL = Math.ceil(L + 2 * clear + 2 * R), blockW = Math.ceil(2 * (maxY + R));
  const reachNeeded = Math.ceil(-deepest);
  const size = `${params.lengthFt} ft ${params.lengthIn_extra || 0} in x ${params.widthIn} x ${params.thicknessIn} in`;
  const head = [
    `(SURFBOARD CAD - ${side.toUpperCase()} SIDE)`,
    '(STOP. SIMULATE THIS FILE BEFORE CUTTING. It has not been proven on any machine.)',
    '(Do an air cut above the foam first. Keep a hand on the emergency stop.)',
    `(Board ${size}, ${b.volumeL.toFixed(1)} L)`,
    `(Cutter: ball nose ${o.cutterDia} mm. It must reach ${reachNeeded} mm below the block top without the holder touching.)`,
    `(Foam block at least ${blockL} x ${blockW} x exactly ${height} mm thick)`,
    '(Zero: X = nose tip, Y = centre line, Z = top of the block. X runs toward the tail.)',
    side === 'deck'
      ? '(Run this side first. Drill two locating holes on the centre line outside the board before flipping.)'
      : '(Run after the deck. Flip the block side to side about its long centre line. X zero stays at the nose. Support the hollow under the deck.)',
    `(A skin about ${WEB * 2} mm thick is left around the rail. Trim it by hand.)`,
    `(Estimated cutting time ${Math.round(minutes)} min, not counting rapid moves)`,
    'G21 (millimetres)', 'G90 (absolute)', 'G94 (feed per minute)', 'G17', 'G40 G49 G80',
    `G0 Z${n2(o.safeZ)}`, `M3 S${o.rpm}`, 'G4 P3',
  ];
  const text = [...head, ...out, `G0 Z${n2(o.safeZ)}`, 'M5', 'G0 X0 Y0', 'M30', ''].join('\n');
  return { text, info: { blockL, blockW, blockH: height, reach: reachNeeded, minutes, metres: mm / 1000 } };
}
