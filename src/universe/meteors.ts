// Meteors from the real shower calendar. Each shower streams out of its true radiant
// (the point in the sky where Earth's orbit crosses the dust trail of its parent comet),
// with its real entry speed setting how fast and how colourful the streak is.
// Plus the sporadic background that falls on any night. Rates are condensed for a
// ten-minute visit; directions, speeds and showers are real.
import * as THREE from 'three';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { DEG } from './astro.js';

type Shower = { name: string; one: string; peak: [number, number]; from: [number, number]; to: [number, number]; ra: number; dec: number; zhr: number; v: number; parent: string };
// IMO working list: peak (month, day), activity window, radiant at peak, ZHR, geocentric speed km/s
export const SHOWERS: Shower[] = [
  { name: 'Quadrantids', one: 'Quadrantid', peak: [1, 4], from: [12, 28], to: [1, 12], ra: 230, dec: 49, zhr: 110, v: 41, parent: 'asteroid 2003 EH1' },
  { name: 'Lyrids', one: 'Lyrid', peak: [4, 22], from: [4, 14], to: [4, 30], ra: 271, dec: 34, zhr: 18, v: 49, parent: 'comet Thatcher' },
  { name: 'Eta Aquariids', one: 'Eta Aquariid', peak: [5, 6], from: [4, 19], to: [5, 28], ra: 338, dec: -1, zhr: 50, v: 66, parent: 'Halley’s Comet' },
  { name: 'Southern Delta Aquariids', one: 'Delta Aquariid', peak: [7, 30], from: [7, 12], to: [8, 23], ra: 340, dec: -16, zhr: 25, v: 41, parent: 'comet 96P/Machholz' },
  { name: 'Perseids', one: 'Perseid', peak: [8, 12], from: [7, 17], to: [8, 24], ra: 48, dec: 58, zhr: 100, v: 59, parent: 'comet Swift–Tuttle' },
  { name: 'Draconids', one: 'Draconid', peak: [10, 8], from: [10, 6], to: [10, 10], ra: 262, dec: 54, zhr: 10, v: 20, parent: 'comet Giacobini–Zinner' },
  { name: 'Orionids', one: 'Orionid', peak: [10, 21], from: [10, 2], to: [11, 7], ra: 95, dec: 16, zhr: 20, v: 66, parent: 'Halley’s Comet' },
  { name: 'Southern Taurids', one: 'Taurid', peak: [10, 10], from: [9, 10], to: [11, 20], ra: 32, dec: 9, zhr: 5, v: 27, parent: 'comet Encke' },
  { name: 'Northern Taurids', one: 'Taurid', peak: [11, 12], from: [10, 20], to: [12, 10], ra: 58, dec: 22, zhr: 5, v: 29, parent: 'comet Encke' },
  { name: 'Leonids', one: 'Leonid', peak: [11, 17], from: [11, 6], to: [11, 30], ra: 152, dec: 22, zhr: 15, v: 71, parent: 'comet Tempel–Tuttle' },
  { name: 'Geminids', one: 'Geminid', peak: [12, 14], from: [12, 4], to: [12, 20], ra: 112, dec: 33, zhr: 150, v: 35, parent: 'asteroid 3200 Phaethon' },
  { name: 'Ursids', one: 'Ursid', peak: [12, 22], from: [12, 17], to: [12, 26], ra: 217, dec: 76, zhr: 10, v: 33, parent: 'comet Tuttle' },
];
const dayOfYear = (m: number, d: number) => Math.round((Date.UTC(2001, m - 1, d) - Date.UTC(2001, 0, 1)) / 864e5);
const wrapDays = (a: number) => ((a % 365) + 365 + 182) % 365 - 182;
/** Showers active on this date, with today's rate relative to their peak. */
export function activeShowers(date: Date) {
  const doy = (Date.UTC(2001, date.getUTCMonth(), date.getUTCDate()) - Date.UTC(2001, 0, 1)) / 864e5 + date.getUTCHours() / 24;
  return SHOWERS.map((s) => {
    const dp = wrapDays(doy - dayOfYear(...s.peak));
    const before = wrapDays(dayOfYear(...s.peak) - dayOfYear(...s.from)), after = wrapDays(dayOfYear(...s.to) - dayOfYear(...s.peak));
    const inside = dp >= -before && dp <= after;
    const width = Math.max(1, (dp < 0 ? before : after) / 3);
    return { s, rate: inside ? s.zhr * Math.exp(-Math.abs(dp) / width) : 0, daysToPeak: -dp };
  }).filter((x) => x.rate > 0.5).sort((a, b) => b.rate - a.rate);
}
const eq = (ra: number, dec: number) => new THREE.Vector3(Math.cos(dec * DEG) * Math.cos(ra * DEG), Math.cos(dec * DEG) * Math.sin(ra * DEG), Math.sin(dec * DEG));

const R = 150; // meteors sit nearest of everything (they burn up 100 km over your head)
type Live = { core: LineSegments2; glow: LineSegments2; train: LineSegments2 | null; P: THREE.Vector3; axis: THREE.Vector3; len: number; t0: number; dur: number; trainT: number; bright: number; col: THREE.Color; head: THREE.Sprite; shower: Shower | null };
const seg = (w: number, opacity: number) => {
  const geo = new LineSegmentsGeometry(); geo.setPositions([0, 0, 0, 0, 0, 1]); geo.setColors([0, 0, 0, 0, 0, 0]);
  const l = new LineSegments2(geo, new LineMaterial({ vertexColors: true, linewidth: w, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending }));
  l.frustumCulled = false; l.renderOrder = 6; return l;
};

export function meteors(glowTex: THREE.Texture) {
  const group = new THREE.Group(); group.name = 'meteors';
  const live: Live[] = [];
  let next = 6 + Math.random() * 6, showers: ReturnType<typeof activeShowers> = [], checked = -1;

  function spawn(t: number, sky: THREE.Object3D, forceFireball = false): Live | null {
    if (checked < 0 || t - checked > 60) { showers = activeShowers(new Date()); checked = t; }
    const toWorld = (v: THREE.Vector3) => v.clone().transformDirection(sky.matrixWorld);
    // pick: a shower in proportion to its rate (if its radiant is up), or a sporadic
    const up = showers.filter((x) => toWorld(eq(x.s.ra, x.s.dec)).y > 0.05);
    const total = up.reduce((a, x) => a + x.rate, 0) + 10; // ~10/h sporadic background
    let r = Math.random() * total, sh: Shower | null = null;
    for (const x of up) { if ((r -= x.rate) < 0) { sh = x.s; break; } }
    const rad = sh ? eq(sh.ra, sh.dec) : new THREE.Vector3().randomDirection();
    // a start point 15–65° from the radiant, well above your horizon
    let P: THREE.Vector3 | null = null;
    for (let i = 0; i < 60 && !P; i++) {
      const q = new THREE.Vector3().randomDirection(), ang = rad.angleTo(q);
      if (ang < 15 * DEG || ang > 65 * DEG) continue;
      if (toWorld(q).y > 0.22) P = q;
    }
    if (!P) return null;
    const v = sh?.v ?? 20 + Math.random() * 45;
    const away = P.clone().sub(rad.clone().multiplyScalar(P.dot(rad))).normalize();
    const len = (7 + Math.random() * 16) * DEG * (sh ? 0.6 + 0.8 * P.angleTo(rad) / (65 * DEG) : 1); // shorter near the radiant
    const axis = new THREE.Vector3().crossVectors(P, away).normalize(); // rotating P about this carries it away from the radiant
    const fire = forceFireball || Math.random() < 0.12;
    // fast meteors burn hot (blue-green: magnesium, oxygen); slow ones glow yellow-orange (sodium, iron)
    const col = new THREE.Color().setHSL(v > 55 ? 0.42 - Math.random() * 0.06 : v > 35 ? 0.14 : 0.09, v > 55 ? 0.45 : 0.6, 0.72);
    const core = seg(fire ? 2.2 : 1.4, 1), glow = seg(fire ? 9 : 5, fire ? 0.28 : 0.16), train = fire ? seg(3, 0.5) : null;
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: col.clone().lerp(new THREE.Color(1, 1, 1), 0.65), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    head.renderOrder = 7; head.scale.setScalar(0);
    group.add(glow, core, head); if (train) group.add(train);
    const m: Live = { core, glow, train, P, axis, len, t0: t, dur: Math.min(1.7, (fire ? 1.5 : 0.95) * (len / (12 * DEG)) * Math.pow(40 / v, 0.7) + 0.2), trainT: fire ? 4 : 0, bright: fire ? 1.7 : 0.55 + Math.random() * 0.5, col, head, shower: sh };
    live.push(m);
    return m;
  }
  const at = (m: Live, u: number) => m.P.clone().applyAxisAngle(m.axis, m.len * u).multiplyScalar(R);
  const setSeg = (l: LineSegments2, a: THREE.Vector3, b: THREE.Vector3, ca: THREE.Color, cb: THREE.Color) => {
    const g = l.geometry as LineSegmentsGeometry; g.setPositions([a.x, a.y, a.z, b.x, b.y, b.z]); g.setColors([ca.r, ca.g, ca.b, cb.r, cb.g, cb.b]);
    (l.material as LineMaterial).resolution.set(innerWidth, innerHeight);
  };
  const black = new THREE.Color(0, 0, 0);

  return {
    group,
    /** a new meteor this frame (its shower, if any), or null */
    update(t: number, sky: THREE.Object3D, on: boolean, rateBoost = 1): { shower: Shower | null; fireball: boolean } | null {
      let born: { shower: Shower | null; fireball: boolean } | null = null;
      if (on && t > next) {
        const m = spawn(t, sky);
        if (m) born = { shower: m.shower, fireball: m.bright > 1.5 };
        const peak = showers[0]?.rate ?? 0;
        next = t + (8 + Math.random() * 22) / Math.min(3, (1 + peak / 40) * rateBoost);
      }
      for (let i = live.length - 1; i >= 0; i--) {
        const m = live[i], age = t - m.t0, p = age / m.dur;
        if (age > m.dur + Math.max(2.2, m.trainT) + 0.1) {
          for (const l of [m.core, m.glow, m.train]) if (l) { group.remove(l); l.geometry.dispose(); (l.material as LineMaterial).dispose(); }
          group.remove(m.head); m.head.material.dispose(); live.splice(i, 1); continue;
        }
        // ease in, burn, and fade out smoothly; the streak lingers as a faint afterglow that dies away
        const hp = Math.min(1, p), ss = (a: number, b: number, x: number) => { const k = Math.min(1, Math.max(0, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
        const env = ss(0, 0.22, hp) * Math.pow(1 - ss(0.5, 1, hp), 0.8);
        const after = p < 1 ? 0.28 * ss(0.25, 0.85, hp) : 0.28 * Math.exp(-(age - m.dur) / 0.45);
        const I = Math.max(env, after) * m.bright;
        const tail = p < 1 ? Math.max(0, hp - 0.38) : Math.min(0.97, 0.62 + (age - m.dur) * 0.25), H = at(m, hp), T = at(m, tail);
        const hc = m.col.clone().multiplyScalar(I);
        setSeg(m.core, T, H, black, hc); setSeg(m.glow, T, H, black, hc.clone().multiplyScalar(p < 1 ? 1 : 0.6));
        m.core.visible = m.glow.visible = I > 0.004;
        m.head.position.copy(H); m.head.scale.setScalar(env * (m.bright > 1.5 ? 6.5 : 2.6));
        // a fireball leaves a glowing train of ionised air that lingers and fades
        if (m.train) {
          const k = p < 1 ? hp * 0.5 : Math.exp(-(age - m.dur) / (m.trainT * 0.4));
          const tc = m.col.clone().lerp(new THREE.Color(0.55, 0.9, 0.75), 0.5).multiplyScalar(0.35 * k);
          setSeg(m.train, at(m, Math.min(0.1, hp)), at(m, hp * 0.97), tc.clone().multiplyScalar(0.3), tc);
        }
      }
      return born;
    },
    /** fire one now (for the demo and tests) */
    spawnNow(t: number, sky: THREE.Object3D, fireball = true) { return spawn(t, sky, fireball)?.shower ?? null; },
    clear() { for (const m of live) { group.remove(m.core, m.glow, m.head); if (m.train) group.remove(m.train); } live.length = 0; },
  };
}
