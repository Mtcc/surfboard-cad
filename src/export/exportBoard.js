/**
 * Exports: STL, DXF, G-code, JSON. All are built from the same board model that
 * is drawn on screen. build* functions are pure so they can be tested.
 */
import { getBoard, openEdges } from '../geometry/boardModel.js';
import { checkDesign } from '../design/rules.js';
import { buildGCode } from './gcode.js';

const MM = 25.4;

export function fileBase(p) {
  const n = (v) => String(Math.round(v * 100) / 100).replace('.', '-');
  return `surfboard_${p.lengthFt}ft${n(p.lengthIn_extra || 0)}_${n(p.widthIn)}x${n(p.thicknessIn)}`;
}

/** Binary STL in mm, Z up, nose at X=0, resting on Z=0, normals outward. */
export function buildSTL(params) {
  const { mesh } = getBoard(params);
  if (openEdges(mesh)) throw new Error('The 3D shape is not closed, so the STL was not made.');
  const { positions: p, indices: t } = mesh;
  let low = Infinity;
  for (let i = 1; i < p.length; i += 3) low = Math.min(low, p[i]);
  // Model (x, height, z) -> file (x, -z, height) keeps the triangles facing out
  const at = (i) => [p[i * 3] * MM, -p[i * 3 + 2] * MM, (p[i * 3 + 1] - low) * MM];

  const tris = [];
  for (let i = 0; i < t.length; i += 3) {
    const a = at(t[i]), b = at(t[i + 1]), c = at(t[i + 2]);
    const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const len = Math.hypot(...n) || 1;
    tris.push([n.map(v => v / len), a, b, c]);
  }
  const buf = new ArrayBuffer(84 + tris.length * 50), view = new DataView(buf);
  const header = 'Surfboard CAD, units mm, Z up';
  for (let i = 0; i < header.length; i++) view.setUint8(i, header.charCodeAt(i));
  view.setUint32(80, tris.length, true);
  let o = 84;
  for (const tr of tris) {
    for (const v of tr) for (const k of v) { view.setFloat32(o, k, true); o += 4; }
    o += 2;
  }
  return buf;
}

/** Closed plan outline in inches, including the real tail cut-out. */
export function planOutline(params) {
  const b = getBoard(params), right = [];
  const N = 400;
  for (let i = 0; i <= N; i++) {
    const x = (b.L * (1 - Math.cos((Math.PI * i) / N))) / 2;
    right.push([x, b.halfWidth(x)]);
  }
  if (b.tipHalf > 0) for (let i = 39; i >= 0; i--) { const z = (b.tipHalf * i) / 40; right.push([b.edgeX(z), z]); }
  return [...right, ...right.slice(1, -1).reverse().map(([x, z]) => [x, -z])];
}

/** DXF R12 in inches: outline, side profile and three cross sections. */
export function buildDXF(params) {
  const b = getBoard(params), out = [];
  const g = (...a) => { for (let i = 0; i < a.length; i += 2) out.push(a[i], a[i + 1]); };
  const poly = (layer, pts, closed) => {
    g(0, 'POLYLINE', 8, layer, 66, 1, 10, '0.0', 20, '0.0', 30, '0.0', 70, closed ? 1 : 0);
    for (const [x, y] of pts) g(0, 'VERTEX', 8, layer, 10, x.toFixed(4), 20, y.toFixed(4), 30, '0.0');
    g(0, 'SEQEND', 8, layer);
  };
  const text = (x, y, s) => g(0, 'TEXT', 8, 'NOTES', 10, x.toFixed(2), 20, y.toFixed(2), 30, '0.0', 40, '0.8', 1, s);
  const xs = Array.from({ length: 201 }, (_, i) => (b.L * i) / 200);

  g(0, 'SECTION', 2, 'HEADER', 9, '$ACADVER', 1, 'AC1009', 0, 'ENDSEC');
  const layers = ['OUTLINE', 'STRINGER', 'PROFILE', 'SECTIONS', 'NOTES'];
  g(0, 'SECTION', 2, 'TABLES', 0, 'TABLE', 2, 'LAYER', 70, layers.length);
  layers.forEach((l, i) => g(0, 'LAYER', 2, l, 70, 0, 62, i + 1, 6, 'CONTINUOUS'));
  g(0, 'ENDTAB', 0, 'ENDSEC', 0, 'SECTION', 2, 'ENTITIES');

  poly('OUTLINE', planOutline(params), true);
  poly('STRINGER', [[0, 0], [b.edgeX(0), 0]], false);

  const below = -(params.widthIn / 2 + 12);
  const end = xs.filter(x => x <= b.edgeX(0));
  poly('PROFILE', [
    ...end.map(x => [x, below + b.rocker(x)]),
    ...[...end].reverse().map(x => [x, below + b.rocker(x) + b.thickness(x)]),
  ], true);

  const secY = below - 12;
  [[12, 'NOSE 12'], [b.L / 2, 'CENTER'], [b.L - 12, 'TAIL 12']].forEach(([x, name], i) => {
    const s = b.slice(x), cx = params.widthIn / 2 + i * (params.widthIn + 3);
    const vs = Array.from({ length: 81 }, (_, k) => Math.sin(((k - 40) / 40) * (Math.PI / 2)));
    const base = secY - s.rk;
    poly('SECTIONS', [
      ...vs.map(v => [cx + v * s.hw, base + b.bottomAt(s, Math.abs(v))]),
      ...vs.slice(1, -1).reverse().map(v => [cx + v * s.hw, base + b.deckAt(s, Math.abs(v))]),
    ], true);
    text(cx - 3, secY - 2.5, name);
  });
  text(0, params.widthIn / 2 + 3, `UNITS: INCHES   ${params.lengthFt}'${params.lengthIn_extra || 0} x ${params.widthIn} x ${params.thicknessIn}   ${b.volumeL.toFixed(1)} L`);
  g(0, 'ENDSEC', 0, 'EOF');
  return `${out.join('\n')}\n`;
}

export function buildJSON(params) {
  return JSON.stringify({ design: 'Surfboard CAD', version: '2.0', units: 'inches', params }, null, 2);
}

function download(data, filename, type) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Build and download. Returns details to show the user. */
export function exportBoard(params, format, options) {
  const base = fileBase(params);
  if (format === 'json') { download(buildJSON(params), `${base}.json`, 'application/json'); return {}; }

  const errors = checkDesign(params).filter(i => i.level === 'error');
  if (errors.length) throw new Error(`Fix this first: ${errors[0].title}`);

  if (format === 'stl') download(buildSTL(params), `${base}_mm.stl`, 'model/stl');
  else if (format === 'dxf') download(buildDXF(params), `${base}_inches.dxf`, 'application/dxf');
  else if (format === 'gcode-deck' || format === 'gcode-bottom') {
    const side = format.slice(6), { text, info } = buildGCode(params, side, options);
    download(text, `${base}_${side}_SIMULATE_FIRST.nc`, 'text/plain');
    return info;
  } else throw new Error(`Unknown format: ${format}`);
  return {};
}
