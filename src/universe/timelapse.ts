// "A night in 20 seconds": the real sky wheels around the celestial pole while every bright star
// paints its trail — the long-exposure photograph, drawn live over your own horizon.
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { precessionMatrix, bvToTemp, tempToRgb } from './astro.js';

export const LAPSE_HOURS = 10, LAPSE_SECONDS = 20;
const SID = (2 * Math.PI) / 86164.0905; // Earth's rotation, rad per second

export function buildTrails(stars: Float32Array, starPos: THREE.Vector3[], starMag: Float32Array, d: Date) {
  // the ~450 brightest stars
  const idx = Array.from(starMag.keys()).filter((i) => starMag[i] < 3.9).slice(0, 450);
  const N = idx.length, SEG = 60, span = LAPSE_HOURS * 3600 * SID;
  const P = precessionMatrix(d), Pi = P.clone().invert();
  const pos = new Float32Array(SEG * N * 6), col = new Float32Array(SEG * N * 6);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), rz = new THREE.Matrix4();
  // normal (not additive) blending: overlapping segment caps don't stack into bright beads
  // segment j of every star is contiguous, so instanceCount reveals all trails together as time passes
  for (let j = 0; j < SEG; j++) {
    for (let k = 0; k < N; k++) {
      const i = idx[k], v = starPos[i];
      // a star's past position, in the sky's own (ICRF) frame: rotate about the true pole by the elapsed sidereal angle
      a.copy(v).applyMatrix4(P).applyMatrix4(rz.makeRotationZ((span * j) / SEG)).applyMatrix4(Pi);
      b.copy(v).applyMatrix4(P).applyMatrix4(rz.makeRotationZ((span * (j + 1)) / SEG)).applyMatrix4(Pi);
      const o = (j * N + k) * 6;
      pos.set([a.x, a.y, a.z, b.x, b.y, b.z], o);
      const [r, g, bb] = tempToRgb(bvToTemp(stars[i * 5 + 4]));
      const w = Math.min(1, Math.pow(10, -0.4 * (starMag[i] - 1.5))) * 0.9 + 0.1;
      col.set([r * w, g * w, bb * w, r * w, g * w, bb * w], o);
    }
  }
  const geo = new LineSegmentsGeometry(); geo.setPositions(pos); geo.setColors(col);
  const core = new LineMaterial({ vertexColors: true, linewidth: 1.4, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
  const glow = new LineMaterial({ vertexColors: true, linewidth: 6, transparent: true, opacity: 0, depthTest: false, depthWrite: false });
  const obj = new THREE.Group();
  const l1 = new LineSegments2(geo, glow), l2 = new LineSegments2(geo, core);
  for (const l of [l1, l2]) { l.frustumCulled = false; l.renderOrder = 3; obj.add(l); }
  geo.instanceCount = 0;
  return {
    obj,
    /** f: fraction of the lapse elapsed (0..1); fade: overall opacity */
    update(f: number, fade: number) {
      geo.instanceCount = N * Math.max(0, Math.min(SEG, Math.floor(f * SEG)));
      core.opacity = 0.75 * fade; glow.opacity = 0.16 * fade;
      core.resolution.set(innerWidth, innerHeight); glow.resolution.set(innerWidth, innerHeight);
    },
    dispose() { geo.dispose(); },
  };
}
