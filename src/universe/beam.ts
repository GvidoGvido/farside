// The depth beam: a filament of light from just in front of you toward the locked object,
// with light-travel milestones (1 light-second … 1 million light-years) receding along it.
// Spacing is exponential so the marks read as equal steps in perspective: you feel the scale.
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { COL, label, mono, serif } from './text.js';
import { glowTexture } from './sky.js';

const YEAR_S = 31557600;
const MARKS: [number, string][] = [
  [1, '1 light-second'], [60, '1 light-minute'], [3600, '1 light-hour'], [86400, '1 light-day'], [YEAR_S, '1 light-year'],
  [10 * YEAR_S, '10 ly'], [100 * YEAR_S, '100 ly'], [1e3 * YEAR_S, '1,000 ly'], [1e4 * YEAR_S, '10,000 ly'], [1e5 * YEAR_S, '100,000 ly'], [1e6 * YEAR_S, '1 million ly'],
];
const Z0 = 0.45, L = 42;
// even spacing on screen: a mark at fraction f sits where its angle below your gaze shrinks linearly
const H = 0.2, TH0 = Math.atan(H / Z0), TH1 = Math.atan(H / L);
const zOf = (f: number) => H / Math.tan(TH0 + (TH1 - TH0) * f);

export function buildBeam(lightSeconds: number, endText: string, color = 0x8ab4f8) {
  const g = new THREE.Group(); g.name = 'beam';
  const D = Math.max(lightSeconds, 2);
  const zAt = (ls: number) => zOf(Math.log(Math.max(ls, 1)) / Math.log(D));
  // filament: many short segments so colour and brightness can fade along it
  const N = 64, pos: number[] = [], col: number[] = [];
  const a = new THREE.Color(color), b = new THREE.Color(0x8fe8ff);
  for (let i = 0; i < N; i++) {
    const z0 = zOf(i / N), z1 = zOf((i + 1) / N);
    pos.push(0, 0, z0, 0, 0, z1);
    const t0 = i / N, t1 = (i + 1) / N;
    const f = (t: number) => Math.min(1, t * 6) * (0.35 + 0.65 * (1 - t));
    const c0 = a.clone().lerp(b, t0).multiplyScalar(f(t0)), c1 = a.clone().lerp(b, t1).multiplyScalar(f(t1));
    col.push(c0.r, c0.g, c0.b, c1.r, c1.g, c1.b);
  }
  const geo = new LineSegmentsGeometry(); geo.setPositions(pos); geo.setColors(col);
  const core = new LineMaterial({ vertexColors: true, linewidth: 1.6, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const glow = new LineMaterial({ vertexColors: true, linewidth: 7, transparent: true, opacity: 0.18, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const line = new LineSegments2(geo, core), halo = new LineSegments2(geo, glow);
  line.renderOrder = halo.renderOrder = 35; line.frustumCulled = halo.frustumCulled = false;
  g.add(halo, line);
  // milestones
  const ticks: { obj: THREE.Object3D; z: number }[] = [];
  for (const [ls, text] of MARKS) {
    if (ls > D * 0.5) break;
    const z = zAt(ls);
    const s = Math.max(0.018, z * 0.03);
    const bar = new THREE.Mesh(new THREE.PlaneGeometry(s * 2.2, s * 0.08), new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.6, depthTest: false, depthWrite: false }));
    bar.position.set(0, 0, z); bar.renderOrder = 36;
    const tag = label([mono(text, 12, COL.dim, 2)], s * 0.9); tag.position.set(s * 1.3, 0, z); tag.renderOrder = 36;
    const tg = new THREE.Group(); tg.add(bar, tag); g.add(tg); ticks.push({ obj: tg, z });
  }
  // terminus
  const tip = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
  tip.position.set(0, 0, L); tip.scale.setScalar(1.6); tip.renderOrder = 36; g.add(tip);
  const endTag = label([serif(endText, 34, '#f7e6c4', true)], 1.1, { backdrop: true }); endTag.position.set(1.2, 0.6, L); endTag.renderOrder = 37; g.add(endTag);

  let t0 = -1;
  return {
    group: g,
    /** anchor just below your line of sight, aim along the object's direction */
    update(t: number, head: THREE.Vector3, dir: THREE.Vector3, up: THREE.Vector3, camQ: THREE.Quaternion) {
      if (t0 < 0) t0 = t;
      const p = Math.min(1, (t - t0) / 1.5), e = 1 - Math.pow(1 - p, 3);
      const right = new THREE.Vector3().crossVectors(dir, up).normalize();
      g.position.copy(head).addScaledVector(up, -H).addScaledVector(right, 0.12);
      // aim so the far end converges on the object itself
      g.lookAt(head.clone().addScaledVector(dir, L));
      geo.instanceCount = Math.max(1, Math.floor(N * e));
      const reach = zOf(e);
      for (const k of ticks) k.obj.visible = k.z <= reach;
      tip.visible = endTag.visible = p >= 1;
      tip.scale.setScalar(1.4 + Math.sin(t * 3) * 0.2);
      core.resolution.set(innerWidth, innerHeight); glow.resolution.set(innerWidth, innerHeight);
      // ticks face you
      for (const k of ticks) k.obj.quaternion.copy(g.quaternion).invert().multiply(camQ);
    },
    dispose() { g.traverse((o) => { (o as THREE.Mesh).geometry?.dispose?.(); }); },
  };
}
export const lightSecondsFromLy = (ly: number) => ly * YEAR_S;
