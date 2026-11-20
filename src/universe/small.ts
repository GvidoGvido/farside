// Comets and near-Earth asteroids from NASA/JPL (see scripts/build-smallbodies.mjs).
// Comets get a coma and a tail that really points away from the Sun; asteroids a small marker.
import * as THREE from 'three';
import { AU_KM, bodyAt, ephemerisInRange, type Observer, type BodyState } from './astro.js';
import type { Ephemeris } from './data.js';
import { R, glowTexture, type Candidate } from './sky.js';
import { COL, label, mono, serif } from './text.js';

export type Comet = { name: string; des: string; q: number; perihelion: string; M1: number; K1: number; km: number[][] };
export type Asteroid = { name: string; des: string; H: number; closest: string; closestAU: number; vKmS: number; diamM: number; km: number[][] };
export type SmallBodies = { source: string; fetched: string; start: string; stepDays: number; comets: Comet[]; asteroids: Asteroid[] };

const tailFrag = /* glsl */ `
  uniform float uTime; uniform float uI; uniform float uSeed; varying vec2 vUv;
  float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
  float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h(i), h(i + vec2(1,0)), f.x), mix(h(i + vec2(0,1)), h(i + vec2(1,1)), f.x), f.y); }
  void main(){
    float x = vUv.x, y = vUv.y * 2.0 - 1.0;
    // dust tail: broad, warm, curving slightly; ion tail: narrow, blue, streaky
    float wd = 0.08 + x * 0.55, wi = 0.03 + x * 0.12;
    float dust = exp(-pow((y - x * x * 0.25) / wd, 2.0)) * pow(1.0 - x, 1.6);
    float streak = 0.6 + 0.4 * n(vec2(y * 40.0, x * 3.0 - uTime * 0.4 + uSeed));
    float ion = exp(-pow(y / wi, 2.0)) * pow(1.0 - x, 1.1) * streak;
    float edge = smoothstep(0.0, 0.04, x) * (1.0 - smoothstep(0.85, 1.0, x));
    vec3 c = vec3(1.0, 0.9, 0.72) * dust * 0.55 + vec3(0.45, 0.75, 1.0) * ion * 0.8;
    gl_FragColor = vec4(c * edge * uI, 1.0);
  }`;

/** One ephemeris-shaped table (comets first, then asteroids) so the planet interpolation code works unchanged. */
let _eph: Ephemeris | null = null;
export function smallEphemeris(sb: SmallBodies): Ephemeris {
  return _eph ||= { source: sb.source, fetched: sb.fetched, start: sb.start, stepDays: sb.stepDays,
    bodies: [...sb.comets.map((c) => ({ id: c.des, name: c.name, kind: 'comet', km: c.km })), ...sb.asteroids.map((a) => ({ id: a.des, name: a.name, kind: 'asteroid', km: a.km }))] };
}
export function buildSmall(sb: SmallBodies | null) {
  const group = new THREE.Group(); group.name = 'small-bodies';
  const cands: Candidate[] = [];
  if (!sb) return { group, cands, eph: null as Ephemeris | null, update: () => {}, items: [] as Item[] };
  const eph = smallEphemeris(sb);
  const glow = glowTexture();
  const items: Item[] = eph.bodies.map((b, idx) => {
    const comet = b.kind === 'comet';
    const g = new THREE.Group(); group.add(g);
    const head = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: comet ? 0xa8ffd8 : 0xffc98a, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    head.scale.setScalar(comet ? 5 : 2.4); head.renderOrder = 5; g.add(head);
    let tail: THREE.Mesh | null = null, mat: THREE.ShaderMaterial | null = null;
    if (comet) {
      mat = new THREE.ShaderMaterial({ uniforms: { uTime: { value: 0 }, uI: { value: 1 }, uSeed: { value: idx * 3.7 } }, vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }', fragmentShader: tailFrag, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      tail = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), mat); tail.renderOrder = 4; tail.frustumCulled = false; group.add(tail);
    }
    const short = /^\(.*\)$/.test(b.name) ? b.name.slice(1, -1) : b.name;
    const tag = label([comet ? serif(short, 26, '#c8ffe6', true) : mono(short, 12, COL.amber, 2)], comet ? 6 : 3.6); tag.center.set(-0.15, 0.5); tag.material.opacity = 0.85; g.add(tag);
    const cand: Candidate = { kind: comet ? 'comet' : 'asteroid', name: short, dir: new THREE.Vector3(), weight: comet ? 2 : 1.4, index: idx, visible: false };
    cands.push(cand);
    return { g, tail, mat, cand, state: null as BodyState | null };
  });
  const tmp = new THREE.Vector3();
  /** place: the sky's layout for solar-system objects (see sky.ts); without it they sit on the dome */
  function update(d: Date, obs: Observer, sunGeo: THREE.Vector3, t: number, place?: (topo: THREE.Vector3, geo: THREE.Vector3, out: THREE.Vector3, dome?: number) => number) {
    const ok = ephemerisInRange(eph, d);
    group.visible = ok;
    items.forEach((it, i) => {
      it.cand.visible = ok; if (!ok) { if (it.tail) it.tail.visible = false; return; }
      it.state = bodyAt(eph, i, d, obs, it.state || undefined);
      const dir = tmp.copy(it.state.topo).normalize();
      it.cand.dir.copy(dir);
      const sc = place ? place(it.state.topo, it.state.geo, it.g.position, R * 0.985) : (it.g.position.copy(dir).multiplyScalar(R * 0.985), 1);
      it.g.scale.setScalar(sc);
      if (it.tail && it.mat) {
        // the tail streams directly away from the Sun; length grows as the comet nears it
        const helio = it.state.geo.clone().sub(sunGeo), rAU = helio.length() / AU_KM;
        const away = helio.normalize(), tang = away.clone().addScaledVector(dir, -away.dot(dir));
        const len = THREE.MathUtils.clamp(6 / Math.max(rAU, 0.3), 2, 14) * Math.PI / 180 * R * Math.min(1, tang.length() * 1.5 + 0.15);
        tang.normalize();
        const side = new THREE.Vector3().crossVectors(dir, tang).normalize();
        it.tail.visible = true;
        it.tail.position.copy(it.g.position);
        it.tail.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(tang, side, dir.clone().negate()));
        it.tail.scale.set(len * sc, len * 0.32 * sc, 1);
        it.mat.uniforms.uTime.value = t;
      }
    });
  }
  return { group, cands, eph, update, items };
}
type Item = { g: THREE.Group; tail: THREE.Mesh | null; mat: THREE.ShaderMaterial | null; cand: Candidate; state: BodyState | null };
export type Small = ReturnType<typeof buildSmall>;

/** Rough visual magnitude from distances (AU): comets use M1/K1, asteroids H. */
export function smallMag(sb: SmallBodies, idx: number, rAU: number, dAU: number) {
  const nc = sb.comets.length;
  if (idx < nc) { const c = sb.comets[idx]; return c.M1 + 5 * Math.log10(dAU) + c.K1 * Math.log10(rAU); }
  return sb.asteroids[idx - nc].H + 5 * Math.log10(rAU * dAU);
}
