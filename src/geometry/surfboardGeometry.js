/**
 * three.js adapter over the board model.
 *
 * Scene axes (metres, Y up, board lying flat, centred on its length):
 *   X = length (nose -L/2, tail +L/2), Y = height, Z = width (stringer at 0)
 */
import * as THREE from 'three';
import { getBoard } from './boardModel.js';

export function inchesToMeters(i) { return i * 0.0254; }

const SAMPLES = 200;
const sample = (L, fn) => Array.from({ length: SAMPLES + 1 }, (_, i) => fn((i / SAMPLES) * L));

export function generateOutline(params) {
  const b = getBoard(params);
  return sample(b.L, x => ({ x, halfWidth: b.halfWidth(x) }));
}
export function generateRocker(params) {
  const b = getBoard(params);
  return sample(b.L, x => ({ x, z: b.rocker(x) }));
}
export function generateThickness(params) {
  const b = getBoard(params);
  return sample(b.L, x => ({ x, thickness: b.thickness(x) }));
}

/** Volume in litres, measured from the same closed mesh that is drawn and exported. */
export function calculateVolume(params) { return getBoard(params).volumeL; }

export function generateSurfboardGeometry(params) {
  const { mesh, L } = getBoard(params);
  const p = new Float32Array(mesh.positions.length);
  for (let i = 0; i < p.length; i += 3) {
    p[i]     = inchesToMeters(mesh.positions[i] - L / 2);
    p[i + 1] = inchesToMeters(mesh.positions[i + 1]);
    p[i + 2] = inchesToMeters(mesh.positions[i + 2]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  g.setIndex(mesh.indices);
  g.computeVertexNormals();
  return g;
}
