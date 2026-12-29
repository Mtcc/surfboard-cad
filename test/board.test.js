import test from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES } from '../src/data/templates.js';
import { getBoard, openEdges, meshVolume, TAILS } from '../src/geometry/boardModel.js';
import { generateSurfboardGeometry, calculateVolume } from '../src/geometry/surfboardGeometry.js';
import { constrain, applyEdit, checkDesign, fixAll, sliderLimits } from '../src/design/rules.js';
import { buildSTL, buildDXF, buildJSON, planOutline } from '../src/export/exportBoard.js';
import { buildGCode, blockFor, checkCnc, DEFAULT_CNC } from '../src/export/gcode.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: got ${a}, want ${b}`);
const boards = Object.entries(TEMPLATES).map(([id, t]) => [id, constrain({ ...t.params, boardType: id }).params]);

test('templates load unchanged and pass their own checks', () => {
  for (const [id, t] of Object.entries(TEMPLATES)) {
    const { params, notes } = constrain({ ...t.params, boardType: id });
    assert.deepEqual(notes, [], id);
    for (const [k, v] of Object.entries(t.params)) assert.deepEqual(params[k], v, `${id}.${k}`);
    assert.deepEqual(checkDesign(params), [], id);
  }
});

test('the drawn mesh has the dimensions the user typed', () => {
  for (const [id, p] of boards) {
    const pos = generateSurfboardGeometry(p).attributes.position, L = p.lengthIn;
    let x0 = 9, x1 = -9, w = 0, n12 = 0, t12 = 0, lo = 9, hi = -9;
    const at = getBoard(p), centre = p.widePointIn;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i) / 0.0254 + L / 2, y = pos.getY(i) / 0.0254, z = pos.getZ(i) / 0.0254;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); w = Math.max(w, 2 * z);
      if (Math.abs(x - 12) < 1e-3) n12 = Math.max(n12, 2 * z);
      if (Math.abs(x - (L - 12)) < 1e-3) t12 = Math.max(t12, 2 * z);
      if (Math.abs(x - Math.min(L * 0.6, centre)) < 1e-3 && Math.abs(z) < 1e-3) { lo = Math.min(lo, y); hi = Math.max(hi, y); }
    }
    near(x1 - x0, L, 1e-3, `${id} length`);
    near(w, p.widthIn, 2e-3, `${id} width`);
    near(n12, p.noseWidthIn, 2e-3, `${id} nose width`);
    near(t12, p.tailWidthIn, 2e-3, `${id} tail width`);
    near(hi - lo, p.thicknessIn, 2e-3, `${id} thickness`);
    near(at.thickness(12), p.noseThicknessIn, 1e-6, `${id} nose thickness`);
    near(at.thickness(L - 12), p.tailThicknessIn, 1e-6, `${id} tail thickness`);
    near(at.rocker(0), p.noseRockerIn, 1e-6, `${id} nose rocker`);
    near(at.rocker(L), p.tailRockerIn, 1e-6, `${id} tail rocker`);
  }
});

test('shown volume equals an independent slice-by-slice integration', () => {
  for (const [id, p] of boards) {
    const b = getBoard(p), dx = 0.1, dz = 0.1;
    let v = 0;
    for (let x = dx / 2; x < b.L; x += dx) for (let z = dz / 2; z < p.widthIn / 2; z += dz) {
      const h = b.heightsAt(x, z);
      if (h) v += 2 * (h.deck - h.bottom) * dx * dz;
    }
    near(calculateVolume(p), v * 0.016387064, 0.15, `${id} litres`);
  }
});

test('volume is close to published production boards of the same size', () => {
  // Published: DHD Mini Twin 6'2" x 20.25 x 2.5625 = 33.7 L, CI Mid 7'2" x 21.25 x 2.812 = 47.3 L
  const at = (id, o) => calculateVolume(applyEdit(boards.find(b => b[0] === id)[1], { ...boards.find(b => b[0] === id)[1], ...o }).params);
  near(at('performanceShortboard', { widthIn: 20.25, thicknessIn: 2.5625 }), 33.7, 2, 'shortboard');
  near(at('midLength', { widthIn: 21.25, thicknessIn: 2.812 }), 47.3, 2.5, 'mid');
});

test('every tail on every template is watertight and faces outward', () => {
  for (const [id, p] of boards) for (const tailShape of Object.keys(TAILS)) {
    const { mesh } = getBoard(applyEdit(p, { ...p, tailShape }).params);
    assert.equal(openEdges(mesh), 0, `${id} ${tailShape}`);
    assert.ok(meshVolume(mesh) > 0, `${id} ${tailShape} is inside out`);
  }
});

test('outlines have one clean curve: no hips from nose to the tail corner', () => {
  for (const [id, p] of boards) {
    const b = getBoard(p);
    for (let x = 0.5; x < b.L - 0.5; x += 0.5) {
      const step = b.halfWidth(x + 0.5) - b.halfWidth(x);
      if (x + 0.5 <= p.widePointIn) assert.ok(step >= -1e-6, `${id} dips at ${x}`);
      if (x >= p.widePointIn) assert.ok(step <= 1e-6, `${id} bulges at ${x}`);
    }
  }
});

test('bottom contours leave no steps along the board', () => {
  for (const [id, p] of boards) {
    const b = getBoard(p);
    for (const v of [0.3, 0.6, 1]) {
      const y = (x) => b.bottomAt(b.slice(x), v) - b.rocker(x);
      for (let x = 14; x < b.L - 14; x += 0.5) assert.ok(Math.abs(y(x + 0.5) - y(x)) < 0.05, `${id} step at ${x}, v ${v}`);
    }
  }
});

test('station edits are hit exactly, stay smooth and do not move the 12" width', () => {
  const p = boards[0][1], w = 2 * getBoard(p).halfWidth(6);
  const e = applyEdit(p, { ...p, noseWidth6: w * 1.05 }).params;
  near(2 * getBoard(e).halfWidth(6), w * 1.05, 1e-6, 'nose 6');
  near(2 * getBoard(e).halfWidth(12), p.noseWidthIn, 1e-6, 'nose 12');
  const wild = applyEdit(p, { ...p, noseWidth6: 19 });
  assert.ok(wild.params.noseWidth6 < w * 1.13 && wild.notes.length);
});

test('dome, rail apex and bottom contour change the real shape', () => {
  const p = boards.find(b => b[0] === 'midLength')[1];
  const probe = (q) => [0, 0.4, 0.8, 0.95].flatMap(v => { const b = getBoard(q), s = b.slice(q.lengthIn * 0.55); return [b.deckAt(s, v), b.bottomAt(s, v), s.apexY]; });
  const v0 = probe(p);
  for (const o of [{ deckDome: 'high' }, { railApex: 'low' }, { railType: 'tucked' }, { bottomContour: 'vee' }]) {
    const v = probe(applyEdit(p, { ...p, ...o }).params);
    assert.ok(Math.max(...v.map((h, i) => Math.abs(h - v0[i]))) > 0.03, JSON.stringify(o));
  }
});

test('loading a template then editing keeps linked values correct', () => {
  const p = boards.find(b => b[0] === 'fish')[1];
  const wider = applyEdit(p, { ...p, widthIn: 22 }).params;
  near(wider.noseWidthIn / 22, p.noseWidthIn / 21, 2e-3, 'nose follows width');
  assert.equal(wider.widePointWidthIn, 22);
  const both = applyEdit(p, { ...p, widthIn: 22, noseWidthIn: 14.5 }).params;
  assert.equal(both.noseWidthIn, 14.5, 'an explicit nose width wins');
  assert.equal(applyEdit(p, { ...p, tailWidthIn: 15 }).params.widePointIn, p.widePointIn);
});

test('junk and extreme input always yields a sound board', () => {
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  for (let i = 0; i < 80; i++) {
    const raw = {
      boardType: pick([...Object.keys(TEMPLATES), 'boat']), lengthFt: pick([0, 4, 6, 8, 99, 'x', null]), lengthIn_extra: rnd() * 12,
      widthIn: rnd() * 40, thicknessIn: rnd() * 6, widePointIn: rnd() * 120, noseWidthIn: rnd() * 40, tailWidthIn: rnd() * 40,
      noseThicknessIn: rnd() * 5, tailThicknessIn: rnd() * 5, noseRockerIn: rnd() * 20, tailRockerIn: -rnd(), swallowDepthIn: rnd() * 12,
      tailShape: pick([...Object.keys(TAILS), 'nope']), deckDome: pick(['high', 'flat', 3]), railType: pick(['soft', 'tucked', null]),
      noseWidth3: rnd() * 30, tailWidth6: rnd() * 30,
      concaveZones: pick([undefined, [], 'x', [{ type: 'vee', start: 50, end: 20, depth: 9, width: -1 }, { type: '?', start: 0, end: 200 }]]),
    };
    const { params } = constrain(raw), b = getBoard(params);
    assert.equal(openEdges(b.mesh), 0, JSON.stringify(raw));
    assert.ok(b.volumeL > 5 && b.mesh.positions.every(Number.isFinite), JSON.stringify(raw));
    for (let x = 0; x < b.L; x += 1) assert.ok(b.halfWidth(x) <= params.widthIn / 2 + 0.002, `overshoot ${JSON.stringify(raw)}`);
    assert.deepEqual(constrain(params).notes, [], 'repair is stable');
  }
});

test('guarded sliders cannot leave the normal range, at any end stop', () => {
  for (const [id, p] of boards) {
    const lim = sliderLimits(p, true);
    for (const [k, r] of Object.entries(lim)) for (const v of [r.min, r.max]) {
      const next = k === 'lengthIn' ? { lengthFt: Math.floor(v / 12), lengthIn_extra: v % 12 } : { [k]: v };
      const q = applyEdit(p, { ...p, ...next }).params;
      assert.ok(checkDesign(q).every(i => i.level !== 'error'), `${id} ${k}=${v}: ${JSON.stringify(checkDesign(q))}`);
    }
  }
});

test('problems are reported and Fix all resolves the fixable ones', () => {
  const p = boards[0][1];
  const bad = applyEdit(p, { ...p, widthIn: 24, noseRockerIn: 8.5, thicknessIn: 3.6 }).params;
  assert.ok(checkDesign(bad).length >= 3);
  assert.deepEqual(checkDesign(fixAll(bad)).filter(i => i.patch), []);
});

test('STL is mm, sized right, outward, resting on zero', () => {
  for (const [id, p] of boards) {
    const buf = buildSTL(p), v = new DataView(buf), n = v.getUint32(80, true);
    assert.equal(buf.byteLength, 84 + n * 50);
    const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
    let vol = 0;
    for (let t = 0; t < n; t++) {
      const q = [];
      for (let k = 0; k < 9; k++) q.push(v.getFloat32(84 + t * 50 + 12 + k * 4, true));
      for (let k = 0; k < 9; k++) { lo[k % 3] = Math.min(lo[k % 3], q[k]); hi[k % 3] = Math.max(hi[k % 3], q[k]); }
      vol += (q[0] * (q[4] * q[8] - q[5] * q[7]) - q[1] * (q[3] * q[8] - q[5] * q[6]) + q[2] * (q[3] * q[7] - q[4] * q[6])) / 6;
    }
    near(hi[0] - lo[0], p.lengthIn * 25.4, 0.01, `${id} length mm`);
    near(hi[1] - lo[1], p.widthIn * 25.4, 0.05, `${id} width mm`);
    near(lo[2], 0, 1e-4, `${id} base`);
    near(vol / 1e6, calculateVolume(p), 0.01, `${id} litres`);
  }
});

test('DXF outline is closed, full size and includes the swallow', () => {
  const p = boards.find(b => b[0] === 'fish')[1], pts = planOutline(p);
  near(Math.max(...pts.map(q => q[0])), p.lengthIn, 1e-6, 'length');
  near(Math.max(...pts.map(q => q[1])) * 2, p.widthIn, 2e-3, 'width');
  assert.ok(pts.some(([x, z]) => Math.abs(z) < 1e-9 && Math.abs(x - (p.lengthIn - p.swallowDepthIn)) < 1e-6), 'crotch');
  const dxf = buildDXF(p);
  assert.ok(dxf.includes('UNITS: INCHES') && dxf.endsWith('EOF\n') && !/NaN|undefined/.test(dxf));
});

test('saved JSON reloads to the same board', () => {
  for (const [, p] of boards) assert.deepEqual(constrain(JSON.parse(buildJSON(p)).params).params, p);
});

// Replays the program on virtual foam, independent of the code that made it.
function simulate(text, R, block) {
  const G = 2, W = block.blockW, X0 = -60, nx = Math.ceil((block.blockL + 60) / G), ny = Math.ceil(W / G);
  const foam = new Float32Array(nx * ny).fill(0);
  let x = 0, y = 0, z = 99, rapidHit = 0, badFeed = 0;
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\(.*?\)/g, '').trim();
    if (!/^G[01] /.test(line)) continue;
    const w = Object.fromEntries([...line.matchAll(/([A-Z])(-?[\d.]+)/g)].map(m => [m[1], +m[2]]));
    const nX = w.X ?? x, nY = w.Y ?? y, nZ = w.Z ?? z;
    if (w.G === 0) { if ((nX !== x || nY !== y) && z < 1) rapidHit++; } else {
      if (w.F !== undefined && (w.F < 50 || w.F > 10000)) badFeed++;
      const steps = Math.max(1, Math.ceil(Math.hypot(nX - x, nY - y) / 1.5));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps, cx = x + f * (nX - x), cy = y + f * (nY - y), cz = z + f * (nZ - z);
        for (let i = Math.max(0, Math.ceil((cx - R - X0) / G)); i <= Math.min(nx - 1, (cx + R - X0) / G); i++)
          for (let j = Math.max(0, Math.ceil((cy - R + W / 2) / G)); j <= Math.min(ny - 1, (cy + R + W / 2) / G); j++) {
            const d2 = (X0 + i * G - cx) ** 2 + (j * G - W / 2 - cy) ** 2;
            if (d2 < R * R) { const h = cz + R - Math.sqrt(R * R - d2), k = i * ny + j; if (h < foam[k]) foam[k] = h; }
          }
      }
    }
    x = nX; y = nY; z = nZ;
  }
  return { rapidHit, badFeed, endZ: z, at: (fn) => { for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) fn(X0 + i * G, j * G - W / 2, foam[i * ny + j]); } };
}

test('G-code cut in simulation matches the board without gouging', () => {
  for (const [id, p] of boards) {
    const { b, lift, height } = blockFor(p);
    for (const side of ['deck', 'bottom']) {
      const { text, info } = buildGCode(p, side), sim = simulate(text, DEFAULT_CNC.cutterDia / 2, info);
      assert.equal(sim.rapidHit, 0, 'no fast moves through foam');
      assert.equal(sim.badFeed, 0);
      assert.ok(/SIMULATE/.test(text) && /G21/.test(text) && !/NaN|Infinity/.test(text));
      let where, gouge = 0, sum = 0, n = 0;
      sim.at((x, y, z) => {
        const h = b.heightsAt(x / 25.4, Math.abs(y) / 25.4);
        if (!h) return;
        const want = side === 'deck' ? h.deck * 25.4 + lift - height : -(h.bottom * 25.4 + lift);
        if (want - z > gouge) { gouge = want - z; where = [x, y]; }
        if (Math.abs(y) / 25.4 < b.halfWidth(x / 25.4) * 0.7) { sum += z - want; n++; }
      });
      assert.ok(gouge < 0.2, `${id} ${side} gouge ${gouge} mm at ${where}, L ${p.lengthIn * 25.4}`);
      assert.ok(sum / n < 0.6, `${id} ${side} leaves ${sum / n} mm`);
      console.log(`   ${id} ${side}: deepest gouge ${gouge.toFixed(3)} mm, mean leftover ${(sum / n).toFixed(2)} mm, ${text.split('\n').length} lines, ${Math.round(info.minutes)} min, block ${info.blockL}x${info.blockW}x${info.blockH}, reach ${info.reach}`);
    }
  }
});

test('unsafe machine settings are refused', () => {
  assert.deepEqual(checkCnc(DEFAULT_CNC), []);
  assert.ok(checkCnc({ ...DEFAULT_CNC, stepover: 9 }).length);
  assert.throws(() => buildGCode(boards[0][1], 'deck', { feed: NaN }));
});
