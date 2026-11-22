// The overlay: every renderable that sits on the real sky.
import * as THREE from 'three';
import { poleDir } from './deeptime.js';
import { DEG, PC_TO_LY, bodyAt, gmst, observerIcrf, bvToTemp, tempToRgb, satTopo, type Observer, type Sat, type BodyState } from './astro.js';
import { DSOS, type Data } from './data.js';
import { COL, FONT, label, mono, serif } from './text.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

export const R = 600;
// objects that get a real survey image (see fx.ts PHOTO_FOV); their sketch outline is hidden
const HAS_PHOTO = new Set(['M31', 'M42', 'M45', 'M44', 'M13', 'M8', 'M57', 'M1', 'M51', 'M81', 'NGC869', 'NGC3372']); // sky sphere radius, metres (everything here is "at infinity")

const starVert = /* glsl */ `
  attribute float aMag; attribute vec3 aColor; attribute float aDist; attribute float aTrue; attribute vec3 aPc; attribute vec3 aVel;
  uniform float uYears;
  uniform float uPx; uniform float uLimit; uniform float uHeadY; uniform float uTime; uniform float uBoost; uniform float uUnfold; uniform float uScale;
  uniform vec3 uLens; uniform float uLensK; uniform float uLensE;
  varying vec3 vColor; varying float vAlpha; varying float vSpike; varying float vBright;
  void main() {
    // 3D space mode: each star slides out along its own line of sight, in true distance order (distances compressed to fit)
    vec3 dir = normalize(position); float dA = aDist, dT = aTrue, dm = 0.0;
    // Deep time: the star has moved along its measured space velocity; it sits in a new direction, at a new
    // distance, and is brighter or fainter for it (inverse-square: 5·log10 of the distance ratio)
    if (uYears != 0.0 && dot(aPc, aPc) > 0.0) {
      vec3 p = aPc + aVel * uYears; float pc = max(length(p), 1e-3), ly = pc * 3.261563777;
      dir = p / pc;
      dA = clamp(6.0 * pow(max(ly, 4.2) / 4.2, 0.6), 7.0, 560.0);
      dT = clamp(1.2 * pow(max(ly, 4.0), 0.62), 2.4, 900.0);
      dm = 5.0 * log(pc / length(aPc)) / log(10.0);
    }
    float r = mix(dA, dT * uScale, uUnfold);
    // gravitational lensing around a black hole: every star's image is pushed outward from it,
    // θ' = (θ + √(θ² + 4θE²)) / 2, so starlight piles up into an Einstein ring
    float lensMag = 1.0;
    if (uLensK > 0.001) {
      float th = acos(clamp(dot(dir, uLens), -1.0, 1.0));
      if (th < uLensE * 12.0 && th > 1e-5) {
        float th2 = 0.5 * (th + sqrt(th * th + 4.0 * uLensE * uLensE));
        vec3 tg = normalize(dir - uLens * cos(th));
        dir = normalize(mix(dir, uLens * cos(th2) + tg * sin(th2), uLensK));
        lensMag = 1.0 + uLensK * 1.5 * smoothstep(uLensE * 3.0, uLensE, th2);
      }
    }
    vec4 wp = modelMatrix * vec4(dir * r, 1.0);
    float alt = mix((wp.y - uHeadY) / r, 1.0, uUnfold);
    float m = aMag + dm - uBoost;
    float size = 3.0 + 40.0 * pow(10.0, -0.17 * (m + 1.5));
    float vis = smoothstep(uLimit + 0.4, uLimit - 1.2, aMag + dm);
    float below = mix(0.16, 1.0, smoothstep(-0.03, 0.02, alt));
    // scintillation: near the horizon you look through much more air, so stars shimmer harder,
    // and bright ones flash colours as the air splits their light (gone in 3D space: no air there)
    float low = (1.0 - smoothstep(0.02, 0.28, alt)) * (1.0 - uUnfold);
    float ph = uTime * (1.6 + fract(position.x * 13.7) * 2.2) + position.z * 7.0;
    float tw = 1.0 + (0.06 + 0.12 * low) * (0.6 * sin(ph) + 0.4 * sin(ph * 1.7 + 1.3)) * smoothstep(4.5, 1.0, aMag);
    vAlpha = vis * below * tw * lensMag;
    vSpike = smoothstep(1.6, -0.6, m) * below;
    vBright = smoothstep(2.2, -1.0, m);
    size *= 1.0 + vBright * 1.6;
    size *= mix(1.0, clamp(7.0 / r, 0.45, 3.2), uUnfold); // near stars loom large
    float cp = uTime * 0.9 + position.z * 7.0; // slow, faint colour shimmer, only for bright stars right on the horizon
    vColor = aColor * (1.0 + 0.1 * low * low * vBright * vec3(sin(cp), sin(cp + 2.1), sin(cp + 4.2)));
    gl_PointSize = size * uPx * (0.85 + 0.15 * tw);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }`;
const starFrag = /* glsl */ `
  varying vec3 vColor; varying float vAlpha; varying float vSpike; varying float vBright;
  void main() {
    vec2 p = gl_PointCoord - 0.5; float r = length(p) * 2.0;
    float core = exp(-r * r * mix(11.0, 34.0, vBright));
    float halo = exp(-r * mix(3.6, 2.6, vBright)) * mix(0.42, 0.5, vBright);
    float sx = exp(-abs(p.y) * 110.0) * exp(-abs(p.x) * mix(5.5, 3.6, vBright));
    float sy = exp(-abs(p.x) * 110.0) * exp(-abs(p.y) * mix(5.5, 3.6, vBright));
    float spikes = (sx + sy) * vSpike * 0.55;
    // round window: nothing reaches the edge of the point quad, so no square halos
    float win = 1.0 - smoothstep(0.45, 1.0, r);
    float a = (core + (halo + spikes) * win * win) * vAlpha;
    if (a < 0.004) discard;
    vec3 c = mix(vColor, vec3(1.0), core * 0.55);
    gl_FragColor = vec4(c, min(a, 1.0));
  }`;

function starMaterial(px: number) {
  return new THREE.ShaderMaterial({
    vertexShader: starVert, fragmentShader: starFrag, transparent: true, depthWrite: false, depthTest: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uYears: { value: 0 }, uPx: { value: px }, uLimit: { value: 5.6 }, uHeadY: { value: 0 }, uTime: { value: 0 }, uBoost: { value: 0 }, uUnfold: { value: 0 }, uScale: { value: 1 }, uLens: { value: new THREE.Vector3(1, 0, 0) }, uLensK: { value: 0 }, uLensE: { value: 0.03 } },
  });
}

const ringFrag = /* glsl */ `
  varying vec3 vColor; varying float vAlpha; varying float vSpike;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float a = smoothstep(0.62, 0.7, r) * smoothstep(0.98, 0.86, r) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(vColor, a);
  }`;

const phaseVert = /* glsl */ `
  varying vec3 vN; varying vec2 vUv;
  void main() { vUv = uv; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const phaseFrag = /* glsl */ `
  uniform sampler2D uMap; uniform vec3 uSun; uniform float uGlow; uniform float uAmb; uniform vec3 uRim; uniform vec3 uTint;
  varying vec3 vN; varying vec2 vUv;
  void main() {
    vec3 n = normalize(vN);
    float l = max(dot(n, normalize(uSun)), 0.0);
    float lit = smoothstep(0.0, 0.18, l) * (0.35 + 0.65 * l);
    vec3 tex = texture2D(uMap, vUv).rgb * uTint;
    float rim = pow(1.0 - max(n.z, 0.0), 3.0);
    vec3 c = tex * (lit * 1.25 + uAmb) + uRim * rim * uGlow * (0.3 + lit);
    gl_FragColor = vec4(c, 1.0);
  }`;
export function phaseMaterial(map: THREE.Texture, glow = 0.25, amb = 0.035) {
  return new THREE.ShaderMaterial({ vertexShader: phaseVert, fragmentShader: phaseFrag, uniforms: { uMap: { value: map }, uSun: { value: new THREE.Vector3(1, 0, 0) }, uGlow: { value: glow }, uAmb: { value: amb }, uRim: { value: new THREE.Color(0x8cbfff) }, uTint: { value: new THREE.Color(1, 1, 1) } } });
}

export type Candidate = {
  kind: 'star' | 'planet' | 'earth' | 'moon' | 'sun' | 'probe' | 'satellite' | 'dso' | 'exohost' | 'comet' | 'asteroid' | 'artifact';
  name: string; sub?: string; dir: THREE.Vector3; weight: number; index: number; visible: boolean;
};

export function glowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,240,210,0.6)'); gr.addColorStop(0.5, 'rgba(255,200,140,0.12)'); gr.addColorStop(1, 'rgba(255,200,140,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** metres from your eyes for a star `ly` light-years away: Sirius ≈ 9 m, Vega ≈ 17 m, Deneb ≈ 280 m */
/** 3D-space mode: metres for a star `ly` away (Alpha Centauri ≈ 3 m, Sirius ≈ 4.6 m, Vega ≈ 9 m, 1,000 ly ≈ 87 m). */
export const trueDepth = (ly: number) => THREE.MathUtils.clamp(1.2 * Math.pow(Math.max(ly, 4), 0.62), 2.4, 900);
export const depthOf = (ly: number) => THREE.MathUtils.clamp(6 * Math.pow(Math.max(ly, 4.2) / 4.2, 0.6), 7, 560);
const PLANET_MAG: Record<string, number> = { Mercury: 0, Venus: -4.2, Mars: 0.6, Jupiter: -2.4, Saturn: 0.7, Uranus: 5.7, Neptune: 7.8, Pluto: 14.4 };

export function buildSky(data: Data, tex: Record<string, THREE.Texture>, px: number) {
  const sky = new THREE.Group(); sky.matrixAutoUpdate = false; sky.name = 'sky';
  const local = new THREE.Group(); local.name = 'horizon-frame'; // head-centred, yaw-rotated horizon frame

  // ---------------- stars
  const N = data.stars.length / 5;
  const pos = new Float32Array(N * 3), mag = new Float32Array(N), col = new Float32Array(N * 3);
  const dirs: THREE.Vector3[] = new Array(N), spos: THREE.Vector3[] = new Array(N), dist = new Float32Array(N), tru = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const x = data.stars[i * 5], y = data.stars[i * 5 + 1], z = data.stars[i * 5 + 2];
    const d = Math.hypot(x, y, z) || 1;
    dirs[i] = new THREE.Vector3(x / d, y / d, z / d);
    // true depth: each star sits at a distance that grows with how far away it really is,
    // so in the headset (stereo) Sirius floats in front of Deneb. Direction is unchanged.
    const r = depthOf(d * PC_TO_LY);
    dist[i] = r; spos[i] = dirs[i].clone().multiplyScalar(r); tru[i] = trueDepth(d * PC_TO_LY);
    pos.set([spos[i].x, spos[i].y, spos[i].z], i * 3);
    mag[i] = data.stars[i * 5 + 3];
    col.set(tempToRgb(bvToTemp(data.stars[i * 5 + 4])), i * 3);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); sg.setAttribute('aMag', new THREE.BufferAttribute(mag, 1)); sg.setAttribute('aColor', new THREE.BufferAttribute(col, 3)); sg.setAttribute('aDist', new THREE.BufferAttribute(dist, 1)); sg.setAttribute('aTrue', new THREE.BufferAttribute(tru, 1));
  // positions (pc) and space velocities (pc/yr) for Deep time; zero velocity where none is known
  const pc0 = new Float32Array(N * 3); for (let i = 0; i < N; i++) pc0.set([data.stars[i * 5], data.stars[i * 5 + 1], data.stars[i * 5 + 2]], i * 3);
  const vel = data.vel ?? new Float32Array(N * 3);
  sg.setAttribute('aPc', new THREE.BufferAttribute(pc0, 3)); sg.setAttribute('aVel', new THREE.BufferAttribute(vel, 3));
  const dirs0 = dirs.map((v) => v.clone());

  // ---------------- Deep time layer: each star's path as a trail; tonight's figures as a ghost; the pole's circle
  const deepG = new THREE.Group(); deepG.visible = false; sky.add(deepG);
  // trails: thick, glowing comet-tails, fading in from tonight's position to the star's position at the chosen year.
  // Only the stars the eye uses (brighter than ~4.6) and the fast near neighbours, so it reads as motion, not noise.
  const TSEG = 4, pick: number[] = [];
  for (let i = 0; i < N; i++) { const ly = Math.hypot(pc0[i * 3], pc0[i * 3 + 1], pc0[i * 3 + 2]) * PC_TO_LY; if (mag[i] < 4.6 || (ly < 25 && mag[i] < 10)) pick.push(i); }
  const nSeg = pick.length * TSEG, tPos = new Float32Array(nSeg * 6), tCol = new Float32Array(nSeg * 6);
  const tg = new LineSegmentsGeometry(); tg.setPositions(tPos); tg.setColors(tCol);
  const trailMat = new LineMaterial({ vertexColors: true, linewidth: 2.4, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const trailGlow = new LineMaterial({ vertexColors: true, linewidth: 9, transparent: true, opacity: 0.22, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const trails = new LineSegments2(tg, trailMat); trails.frustumCulled = false; trails.renderOrder = 1; deepG.add(trails);
  const trailsG = new LineSegments2(tg, trailGlow); trailsG.frustumCulled = false; trailsG.renderOrder = 1; deepG.add(trailsG);
  // per-star colour: motion along the line of sight (blue toward us, amber away, pale when only sideways motion is known), brightness by magnitude
  const tRgb = pick.map((i) => {
    const x = pc0[i * 3], y = pc0[i * 3 + 1], z = pc0[i * 3 + 2], d = Math.hypot(x, y, z) || 1;
    const rv = ((x * vel[i * 3] + y * vel[i * 3 + 1] + z * vel[i * 3 + 2]) / d) * 977792;
    const c = rv < -2 ? new THREE.Color(0.85, 0.93, 1).lerp(new THREE.Color(0.3, 0.72, 1), Math.min(1, -rv / 35)) : rv > 2 ? new THREE.Color(1, 0.95, 0.88).lerp(new THREE.Color(1, 0.6, 0.22), Math.min(1, rv / 35)) : new THREE.Color(0.82, 0.86, 0.94);
    return c.multiplyScalar(0.25 + 0.75 * THREE.MathUtils.smoothstep(4.8 - mag[i], 0, 5));
  });
  let trailSign = 0;
  const tp = new THREE.Vector3(), tq = new THREE.Vector3();
  function trailPoint(i: number, yrs: number, out: THREE.Vector3) {
    const x = pc0[i * 3] + vel[i * 3] * yrs, y = pc0[i * 3 + 1] + vel[i * 3 + 1] * yrs, z = pc0[i * 3 + 2] + vel[i * 3 + 2] * yrs;
    const pc = Math.max(Math.hypot(x, y, z), 1e-3), ly = pc * PC_TO_LY;
    return out.set(x / pc, y / pc, z / pc).multiplyScalar(THREE.MathUtils.lerp(depthOf(ly), trueDepth(ly) * scale, unfold));
  }
  function updateTrails() {
    const st = (tg.attributes.instanceStart as THREE.InterleavedBufferAttribute).data, arr = st.array as Float32Array;
    let o = 0;
    for (const i of pick) { trailPoint(i, 0, tp); for (let k = 1; k <= TSEG; k++) { trailPoint(i, (years * k) / TSEG, tq); arr[o++] = tp.x; arr[o++] = tp.y; arr[o++] = tp.z; arr[o++] = tq.x; arr[o++] = tq.y; arr[o++] = tq.z; tp.copy(tq); } }
    st.needsUpdate = true;
    const sg2 = Math.sign(years);
    if (sg2 !== trailSign) { // colours: a gradient from nothing (tonight) to full (now-in-time); flips direction sense when going back
      trailSign = sg2; const cd = (tg.attributes.instanceColorStart as THREE.InterleavedBufferAttribute).data, ca = cd.array as Float32Array; let c = 0;
      pick.forEach((_, n) => { const col = tRgb[n]; for (let k = 0; k < TSEG; k++) { const a = Math.pow(k / TSEG, 1.4), b = Math.pow((k + 1) / TSEG, 1.4); ca[c++] = col.r * a; ca[c++] = col.g * a; ca[c++] = col.b * a; ca[c++] = col.r * b; ca[c++] = col.g * b; ca[c++] = col.b * b; } });
      cd.needsUpdate = true;
    }
  }
  // tonight's constellations, faint amber, so the new shapes read against the old
  const ghostGeo = new LineSegmentsGeometry();
  const ghostMat = new LineMaterial({ color: 0x46e3c8, linewidth: 1.3, dashed: true, dashSize: 1.2, gapSize: 0.9, transparent: true, opacity: 0, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const ghost = new LineSegments2(ghostGeo, ghostMat); ghost.frustumCulled = false; ghost.renderOrder = 1; deepG.add(ghost);
  // the pole's 25,800-year circle among the stars, with the pole stars of other ages marked on it
  const PR = R * 0.97, circ: THREE.Vector3[] = [];
  for (let k = 0; k <= 256; k++) circ.push(poleDir((k / 256) * 25772).multiplyScalar(PR));
  const circle = new THREE.Line(new THREE.BufferGeometry().setFromPoints(circ), new THREE.LineDashedMaterial({ color: 0x46e3c8, transparent: true, opacity: 0.45, dashSize: 6, gapSize: 5, depthTest: false, depthWrite: false }));
  circle.computeLineDistances(); circle.renderOrder = 1; deepG.add(circle);
  for (const [y, n, when] of [[0, 'Polaris', 'today'], [-4800, 'Thuban', '2800 BC'], [2000, 'Errai', 'AD 4000'], [12000, 'Vega', 'AD 14,000']] as [number, string, string][]) {
    const t = label([serif(n, 22, COL.white, true), mono(when, 11, COL.amber, 2)], 24, { backdrop: true }); t.position.copy(poleDir(y)).multiplyScalar(PR); t.center.set(-0.12, 0.5); t.renderOrder = 61; deepG.add(t);
  }
  const ringC = document.createElement('canvas'); ringC.width = ringC.height = 128;
  { const g = ringC.getContext('2d')!; g.strokeStyle = '#46e3c8'; g.lineWidth = 6; g.beginPath(); g.arc(64, 64, 44, 0, Math.PI * 2); g.stroke(); g.lineWidth = 4; for (let a = 0; a < 4; a++) { const r = a * Math.PI / 2; g.beginPath(); g.moveTo(64 + Math.cos(r) * 50, 64 + Math.sin(r) * 50); g.lineTo(64 + Math.cos(r) * 62, 64 + Math.sin(r) * 62); g.stroke(); } }
  const ringT = new THREE.CanvasTexture(ringC); ringT.colorSpace = THREE.SRGBColorSpace;
  const poleMark = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringT, transparent: true, depthTest: false, depthWrite: false })); poleMark.scale.setScalar(40); poleMark.renderOrder = 62; deepG.add(poleMark);
  const poleTag = label([mono('Earth’s pole', 11, COL.amber, 3)], 14, { backdrop: true }); poleTag.center.set(-0.25, 2.2); poleTag.renderOrder = 62; poleMark.add(poleTag); poleTag.scale.multiplyScalar(1 / 40);
  sg.boundingSphere = new THREE.Sphere(new THREE.Vector3(), R * 2);
  const starMat = starMaterial(px);
  const stars = new THREE.Points(sg, starMat); stars.frustumCulled = false; stars.renderOrder = 2;
  sky.add(stars);

  // ---------------- constellation figures (faint, always)
  const lp: number[] = [];
  for (const c of data.cons.cons) for (const i of c.segs) lp.push(spos[i].x, spos[i].y, spos[i].z);
  // figures: a hairline core plus a wide, faint additive glow
  const lg = new LineSegmentsGeometry(); lg.setPositions(lp);
  const lineMat = new LineMaterial({ color: 0x9fd8ff, linewidth: 1.1, transparent: true, opacity: 0.2, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const lineGlow = new LineMaterial({ color: 0x6fb8ff, linewidth: 5.5, transparent: true, opacity: 0.05, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const figures = new LineSegments2(lg, lineMat); figures.frustumCulled = false; figures.renderOrder = 1;
  const figGlow = new LineSegments2(lg, lineGlow); figGlow.frustumCulled = false; figGlow.renderOrder = 1; figures.add(figGlow);
  sky.add(figures);

  // ---------------- exoplanet host rings (deep mode)
  const ex = data.exo.hosts;
  const ed = new Float32Array(ex.length), ep = new Float32Array(ex.length * 3), em = new Float32Array(ex.length), ec = new Float32Array(ex.length * 3);
  const exDirs = ex.map((h, i) => { const d = Math.hypot(h.x, h.y, h.z) || 1; const v = new THREE.Vector3(h.x / d, h.y / d, h.z / d); const r = depthOf(h.ly || 3000); ed[i] = r; ep.set([v.x * r, v.y * r, v.z * r], i * 3); em[i] = 3.2; ec.set(/Kepler|K2/.test(h.fac) ? [1, 0.71, 0.28] : [0.56, 0.91, 1], i * 3); return v; });
  const eg = new THREE.BufferGeometry(); eg.setAttribute('position', new THREE.BufferAttribute(ep, 3)); eg.setAttribute('aMag', new THREE.BufferAttribute(em, 1)); eg.setAttribute('aColor', new THREE.BufferAttribute(ec, 3)); eg.setAttribute('aDist', new THREE.BufferAttribute(ed, 1)); eg.setAttribute('aTrue', new THREE.BufferAttribute(ed, 1));
  const exMat = starMaterial(px); exMat.fragmentShader = ringFrag; exMat.uniforms.uLimit.value = -9;
  const exo = new THREE.Points(eg, exMat); exo.frustumCulled = false; exo.renderOrder = 3; sky.add(exo);

  // ---------------- solar system bodies
  const glow = glowTexture();
  const bodies = data.eph.bodies.map((b, idx) => {
    const g = new THREE.Group(); g.name = b.name;
    let mesh: THREE.Mesh | null = null, halo: THREE.Sprite | null = null;
    if (b.name === 'Moon' || b.name === 'Sun') {
      const t = b.name === 'Moon' ? tex.moon : tex.sun;
      const mat = b.name === 'Moon' ? phaseMaterial(t, 0.12, 0.05) : new THREE.MeshBasicMaterial({ map: t, color: 0xfff1d8 });
      mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat); mesh.renderOrder = 4;
      (mesh.material as THREE.Material).depthTest = false;
      g.add(mesh);
      halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: b.name === 'Sun' ? 0xffd9a0 : 0xdfe8ff, transparent: true, opacity: b.name === 'Sun' ? 0.9 : 0.35, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      halo.renderOrder = 3; g.add(halo);
    }
    const tag = b.kind === 'probe'
      ? label([mono(b.name, 15, COL.cyan, 2)], 4.6, {})
      : b.kind === 'planet' || b.kind === 'dwarf' ? label([serif(b.name, 30, COL.white, true)], 7.5, {}) : label([serif(b.name, 30, COL.white, true)], 9, {});
    tag.material.opacity = b.kind === 'probe' ? 0.85 : 0.9;
    g.add(tag);
    sky.add(g);
    return { idx, name: b.name, kind: b.kind, group: g, mesh, halo, tag, state: null as BodyState | null };
  });
  // planets + probes as star-like points
  const bp = new Float32Array(bodies.length * 3), bm = new Float32Array(bodies.length), bc = new Float32Array(bodies.length * 3);
  bodies.forEach((b, i) => { bm[i] = b.kind === 'probe' ? 99 : PLANET_MAG[b.name] ?? 99; bc.set(b.name === 'Mars' ? [1, 0.62, 0.42] : b.name === 'Venus' ? [1, 0.97, 0.88] : b.name === 'Jupiter' ? [1, 0.93, 0.8] : b.name === 'Saturn' ? [1, 0.9, 0.7] : [0.85, 0.93, 1], i * 3); });
  const bg = new THREE.BufferGeometry(); bg.setAttribute('position', new THREE.BufferAttribute(bp, 3)); bg.setAttribute('aMag', new THREE.BufferAttribute(bm, 1)); bg.setAttribute('aColor', new THREE.BufferAttribute(bc, 3)); const bd = new Float32Array(bm.length).fill(R * 0.99); bg.setAttribute('aDist', new THREE.BufferAttribute(bd, 1)); // drawn exactly where the body sits (bodyMat keeps uUnfold 0) bg.setAttribute('aTrue', new THREE.BufferAttribute(new Float32Array(bm.length).fill(R * 0.99), 1));
  const bodyMat = starMaterial(px); bodyMat.uniforms.uLimit.value = 9;
  const bm0 = bm.slice(); // how bright each looks from Earth; seen from outside they all get one modest brightness
  const bodyPts = new THREE.Points(bg, bodyMat); bodyPts.frustumCulled = false; bodyPts.renderOrder = 5; sky.add(bodyPts);
  // probes: cyan diamonds
  const diamond = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; g.strokeStyle = COL.cyan; g.lineWidth = 4; g.beginPath(); g.moveTo(32, 6); g.lineTo(58, 32); g.lineTo(32, 58); g.lineTo(6, 32); g.closePath(); g.stroke(); g.fillStyle = COL.cyan; g.fillRect(29, 29, 6, 6); const t = new THREE.CanvasTexture(c); return t; })();
  for (const b of bodies) if (b.kind === 'probe') { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: diamond, transparent: true, depthTest: false, depthWrite: false, opacity: 0.9 })); s.scale.setScalar(5); s.renderOrder = 6; b.group.add(s); }

  // ---------------- Earth: in 3D space the solar system sits around where you started, so that spot is home.
  // Step away (lean, walk, or fly) and you see it: lit by the real Sun, turned to the real time of day.
  const earthG = new THREE.Group(); earthG.name = 'Earth'; earthG.visible = false;
  const earthSpin = new THREE.Group(); earthG.add(earthSpin);
  const earthMat = phaseMaterial(tex.earth, 0.6, 0.06); earthMat.uniforms.uRim.value.setHex(0x7fb8ff); earthMat.depthTest = false;
  const earthMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), earthMat); earthMesh.renderOrder = 4; earthSpin.add(earthMesh);
  const earthHalo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0x8fc4ff, transparent: true, opacity: 0.45, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending })); earthHalo.renderOrder = 3; earthHalo.scale.setScalar(3.2); earthG.add(earthHalo);
  const earthTag = label([serif('Earth', 30, COL.white, true), mono('home', 11, COL.amber, 2)], 1, {}); earthTag.material.opacity = 0.9;
  const earthTagAspect = earthTag.scale.x / earthTag.scale.y; earthTag.renderOrder = 6; earthG.add(earthTag);
  sky.add(earthG);
  const earthCand: Candidate = { kind: 'earth', name: 'Earth', dir: new THREE.Vector3(), weight: 3, index: 0, visible: false };

  // ---------------- satellites
  const sats = data.tle.sats;
  const sp = new Float32Array(sats.length * 3), sm = new Float32Array(sats.length), scol = new Float32Array(sats.length * 3);
  for (let i = 0; i < sats.length; i++) scol.set([0.75, 1, 0.9], i * 3);
  const satG = new THREE.BufferGeometry(); satG.setAttribute('position', new THREE.BufferAttribute(sp, 3)); satG.setAttribute('aMag', new THREE.BufferAttribute(sm, 1)); satG.setAttribute('aColor', new THREE.BufferAttribute(scol, 3)); const sd = new Float32Array(sm.length).fill(R * 0.98), satKm = new Float32Array(sats.length * 3); satG.setAttribute('aDist', new THREE.BufferAttribute(sd, 1)); satG.setAttribute('aTrue', new THREE.BufferAttribute(new Float32Array(sm.length).fill(R * 0.98), 1));
  const satMat = starMaterial(px); satMat.uniforms.uLimit.value = 9;
  const satPts = new THREE.Points(satG, satMat); satPts.frustumCulled = false; satPts.renderOrder = 6; sky.add(satPts);
  const issIdx = sats.findIndex((s) => /ISS \(ZARYA\)/.test(s.n));
  const issTag = label([mono('ISS', 14, '#bfffe6', 2)], 4.4); sky.add(issTag); const issBase = issTag.scale.clone();

  // ---------------- deep-sky contours
  const dsoGroup = new THREE.Group(); sky.add(dsoGroup);
  const dsoDirs = DSOS.map((o) => {
    const ra = o.ra * DEG, de = o.dec * DEG;
    const v = new THREE.Vector3(Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de));
    // ellipse on the sky: build tangent basis (east, north)
    const east = new THREE.Vector3(-Math.sin(ra), Math.cos(ra), 0), north = new THREE.Vector3().crossVectors(v, east);
    const a = Math.max(o.w, 18) / 120 * DEG, b = Math.max(o.h, 12) / 120 * DEG, pa = o.pa * DEG;
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 72; k++) {
      const t = (k / 72) * Math.PI * 2, x = Math.cos(t) * a, y = Math.sin(t) * b;
      const e = x * Math.cos(pa) + y * Math.sin(pa), n = -x * Math.sin(pa) + y * Math.cos(pa);
      pts.push(v.clone().addScaledVector(east, e).addScaledVector(north, n).normalize().multiplyScalar(R * 0.996));
    }
    const l = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x46e3c8, transparent: true, opacity: 0.1, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    l.renderOrder = 3; l.visible = !HAS_PHOTO.has(o.id); dsoGroup.add(l);
    const t = label([mono(o.id, 11, COL.amber, 2)], 3.2); t.position.copy(v.clone().addScaledVector(north, b * 1.15).normalize().multiplyScalar(R * 0.996)); t.center.set(0.5, 0); t.material.opacity = 0.7; dsoGroup.add(t);
    return v;
  });

  // ---------------- horizon & compass (head-centred, yaw-rotated)
  const ringPts: THREE.Vector3[] = [];
  for (let k = 0; k <= 360; k++) ringPts.push(new THREE.Vector3(Math.sin(k * DEG) * 60, 0, -Math.cos(k * DEG) * 60));
  const ring = new THREE.Line(new THREE.BufferGeometry().setFromPoints(ringPts), new THREE.LineBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.22, depthTest: false, depthWrite: false }));
  ring.renderOrder = 7; local.add(ring);
  const tickPos: number[] = [];
  for (let a = 0; a < 360; a += 5) { const h = a % 30 === 0 ? 1.4 : a % 15 === 0 ? 0.8 : 0.4; const x = Math.sin(a * DEG) * 60, z = -Math.cos(a * DEG) * 60; tickPos.push(x, 0, z, x, h, z); }
  const ticks = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(tickPos, 3)), new THREE.LineBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false }));
  ticks.renderOrder = 7; local.add(ticks);
  const cardinals: [string, number][] = [['N', 0], ['NE', 45], ['E', 90], ['SE', 135], ['S', 180], ['SW', 225], ['W', 270], ['NW', 315]];
  for (const [n, a] of cardinals) {
    const big = n.length === 1;
    const t = label(big ? [serif(n, 46, n === 'N' ? COL.amber : COL.white), mono(`${a}°`, 11, COL.faint, 2)] : [mono(n, 13, COL.dim, 3)], big ? 6.2 : 2.2, { align: 'center' });
    t.position.set(Math.sin(a * DEG) * 60, big ? 4.2 : 1.8, -Math.cos(a * DEG) * 60); t.center.set(0.5, 0.5);
    local.add(t);
  }

  // ---------------- candidates for targeting
  const cands: Candidate[] = [];
  const named = data.meta.named;
  for (const k of Object.keys(named)) { const i = +k; cands.push({ kind: 'star', name: named[k].n, sub: named[k].bf, dir: dirs[i], weight: 1 + Math.max(0, 3 - mag[i]) * 0.5, index: i, visible: true }); }
  bodies.forEach((b) => cands.push({ kind: b.kind === 'probe' ? 'probe' : b.name === 'Moon' ? 'moon' : b.name === 'Sun' ? 'sun' : 'planet', name: b.name, dir: new THREE.Vector3(), weight: b.kind === 'probe' ? 1.6 : 3, index: b.idx, visible: true }));
  cands.push(earthCand);
  DSOS.forEach((o, i) => cands.push({ kind: 'dso', name: o.name, sub: o.id, dir: dsoDirs[i], weight: 1.8, index: i, visible: true }));
  const satCands = sats.map((s, i) => { const c: Candidate = { kind: 'satellite', name: s.n.replace(/\s+\(.*\)$/, '') || s.n, sub: s.n, dir: new THREE.Vector3(), weight: i === issIdx ? 2.2 : 1.1, index: i, visible: false }; cands.push(c); return c; });
  const exoCands = ex.map((h, i) => { const c: Candidate = { kind: 'exohost', name: h.h, dir: exDirs[i], weight: 0.9, index: i, visible: false }; cands.push(c); return c; });

  // ---------------- orbits, for the view of the solar system from outside (3D space, away from home)
  const orbits = new THREE.Group(); orbits.visible = false; sky.add(orbits);
  const orbitCircle = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 160 }, (_, k) => new THREE.Vector3(Math.cos((k / 160) * Math.PI * 2), Math.sin((k / 160) * Math.PI * 2), 0)));
  const orbitRings = [...bodies.map((b, i) => ({ b, i })).filter(({ b }) => b.kind === 'planet' || b.kind === 'dwarf').map(({ i }) => ({ i, earth: false })), { i: -1, earth: true }].map((o) => {
    const line = new THREE.LineLoop(orbitCircle, new THREE.LineBasicMaterial({ color: o.earth ? 0x8fc4ff : 0x46e3c8, transparent: true, opacity: 0, depthWrite: false, depthTest: false }));
    line.renderOrder = 2; orbits.add(line);
    return { ...o, line, n: new THREE.Vector3(0, 0, 1), km: 1.496e8 };
  });
  let orbitT = -1, helio = 0, fU = 0;
  const fLean = new THREE.Vector3(), fCam = new THREE.Vector3(), fEarth = new THREE.Vector3(), fSun = new THREE.Vector3(), fObs = new THREE.Vector3(), pg = new THREE.Vector3(), ph = new THREE.Vector3();
  const hv = new THREE.Vector3(), pv = new THREE.Vector3(), zAxis = new THREE.Vector3(0, 0, 1);
  const hR = (km: number) => Math.min(2.6, 0.25 + 0.45 * Math.log(1 + km / 1.496e8)) * scale; // Mercury 0.4 m … Neptune 1.8 m
  /** Where anything in the solar system is drawn (sky-local), from its position seen from you (topo, km) and from
   *  Earth's centre (geo, km). Returns its scale, so it keeps the size on screen it has on the dome.
   *  · the sky: on the dome, in its true direction (nothing else changes there)
   *  · 3D space, home: in close, true direction, true order of distance (satellites 0.4 m, Moon 0.6 m, … probes 2.45 m)
   *  · 3D space, from outside: around the Sun where it really is on its orbit; satellites and the Moon hug Earth */
  function placeSolar(topo: THREE.Vector3, geo: THREE.Vector3, out: THREE.Vector3, dome = R * 0.99) {
    const km = topo.length();
    const near = (km < 384400 ? 0.4 + 0.2 * (km / 384400) : Math.min(2.45, 0.6 + 0.5 * Math.log(1 + km / 1.496e8))) * scale;
    const rr = dome * Math.pow(near / dome, fU); // eased in log space: a 600 m to 1 m move settles cleanly
    // centred on your eyes (within leaning range), so leaning can't shift them against the stars: they're that far away
    out.copy(topo).normalize().multiplyScalar(rr).addScaledVector(fLean, fU);
    if (helio > 0.001) {
      const g = geo.length();
      if (g < 1.5e6) ph.copy(geo).normalize().multiplyScalar((0.03 + 0.04 * Math.min(1, g / 384400)) * scale).add(fEarth);
      else { ph.copy(geo).sub(fSun); const r = ph.length(); ph.normalize().multiplyScalar(hR(r)); }
      out.lerp(ph, helio);
    }
    return Math.max(out.distanceTo(fCam), 0.05 * scale) / dome;
  }

  // ---------------- per-frame update
  const tmp = new THREE.Vector3(), up = new THREE.Vector3(), headInv = new THREE.Matrix4();
  let satT = 0, dayLimit = 9; // faintest star the sky's brightness allows (daylight and twilight hide them)
  function update(d: Date, obs: Observer, skyM: THREE.Matrix4, yaw: number, head: THREE.Vector3, camera: THREE.Camera, satRecs: Sat[], deep: boolean, t: number) {
    sky.matrix.copy(skyM).premultiply(new THREE.Matrix4().makeTranslation(head.x, head.y, head.z));
    sky.matrixWorldNeedsUpdate = true;
    local.position.copy(head); local.rotation.set(0, yaw, 0);
    for (const m of [starMat, bodyMat, satMat, exMat]) { m.uniforms.uHeadY.value = head.y; m.uniforms.uTime.value = t; }
    starMat.uniforms.uLimit.value = deep ? 8.0 : Math.min(5.6, dayLimit);
    exMat.uniforms.uLimit.value = deep ? 9 : -9;
    for (const c of exoCands) c.visible = deep;
    lineMat.opacity = ((deep ? 0.1 : 0.06) + unfold * 0.14) * farFade * (years !== 0 ? 2.6 : 1) * (deep ? 1 : THREE.MathUtils.clamp((dayLimit + 1) / 4, 0, 1)); lineGlow.opacity = 0; // faint guide only; the glow belongs to the traced figure
    lineMat.resolution.set(innerWidth, innerHeight); lineGlow.resolution.set(innerWidth, innerHeight); ghostMat.resolution.set(innerWidth, innerHeight); trailMat.resolution.set(innerWidth, innerHeight); trailGlow.resolution.set(innerWidth, innerHeight);

    // bodies
    const camLocal = camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(sky.matrix.clone().invert());
    const lean = camLocal.clone().clampLength(0, 0.8 * scale);
    const sun = bodies.find((b) => b.name === 'Sun')!;
    const u = Math.max(0, Math.min(1, unfold)); fU = u; fLean.copy(lean); fCam.copy(camLocal); observerIcrf(d, obs, fObs);
    // Step well away from where you started (walk, or fly) and the solar system rearranges itself around the Sun:
    // each planet where it really is on its orbit right now, distances compressed. Near home it stays as seen from
    // Earth, because only that view lines up with your real sky.
    helio = u * THREE.MathUtils.smoothstep(camLocal.length(), 1.2 * scale, 3.5 * scale);
    sun.state = bodyAt(data.eph, sun.idx, d, obs, sun.state || undefined);
    const sunGeo = fSun.copy(sun.state.geo);
    const earthHP = fEarth.copy(sunGeo).negate().normalize().multiplyScalar(hR(sunGeo.length()));
    const far = R * 0.99;
    bodies.forEach((b, i) => {
      b.state = bodyAt(data.eph, b.idx, d, obs, b.state || undefined);
      const dir = tmp.copy(b.state.topo).normalize();
      const cand = cands.find((c) => c.index === b.idx && c.kind !== 'star' && c.kind !== 'dso' && c.kind !== 'satellite' && c.kind !== 'exohost')!;
      cand.dir.copy(dir);
      // On the sky they sit on the dome with everything else (only direction matters there). In 3D space the stars take
      // their true relative distances, so the solar system comes in close: the nearest star is ~9,000x farther than
      // Neptune, so at true scale it would all sit within a quarter of a millimetre of your eyes. Not to scale, but in
      // the right order (Moon, inner planets, Sun, outer planets, probes) and always inside the nearest star (~2.9 m).
      const sc = placeSolar(b.state.topo, b.state.geo, pv);
      b.group.position.copy(pv); b.group.scale.setScalar(sc); // same size on screen, wherever it sits
      bp.set([pv.x, pv.y, pv.z], i * 3); bd[i] = pv.length(); // the dot sits on the label, not off on the dome
      if (b.mesh) {
        const radiusKm = b.name === 'Moon' ? 1737.4 : 696000;
        const rr = (R * 0.99 * radiusKm) / b.state.distKm;
        b.mesh.scale.setScalar(rr);
        b.halo!.scale.setScalar(rr * (b.name === 'Sun' ? 14 : 7));
        b.tag.position.set(0, 0, 0); b.tag.center.set(-0.25, 1.6);
      } else { b.tag.center.set(-0.18, 0.5); }
    });
    bg.attributes.position.needsUpdate = true; bg.attributes.aDist.needsUpdate = true;
    for (let i = 0; i < bm.length; i++) bm[i] = bm0[i] > 50 ? bm0[i] : bm0[i] + (1.4 - bm0[i]) * helio;
    bg.attributes.aMag.needsUpdate = true;
    // orbit rings, only in the view from outside: each a circle through the planet, in its real orbital plane
    orbits.visible = present && helio > 0.01;
    if (orbits.visible) {
      if (t - orbitT > 3 || orbitT < 0) {
        orbitT = t;
        const later = new Date(d.getTime() + 20 * 86400000), sunL = bodyAt(data.eph, sun.idx, later, obs).geo;
        for (const o of orbitRings) {
          const now = o.earth ? hv.copy(sunGeo).negate() : hv.copy(bodies[o.i].state!.geo).sub(sunGeo);
          const then = o.earth ? sunL.clone().negate() : bodyAt(data.eph, bodies[o.i].idx, later, obs).geo.clone().sub(sunL);
          const n = now.clone().cross(then); if (n.lengthSq() > 0) o.n.copy(n.normalize());
          o.km = now.length();
        }
      }
      for (const o of orbitRings) {
        o.line.quaternion.setFromUnitVectors(zAxis, o.n); o.line.scale.setScalar(hR(o.km));
        (o.line.material as THREE.LineBasicMaterial).opacity = (o.earth ? 0.5 : 0.28) * helio;
      }
    }
    {
      // Earth sits at the centre of the close-in solar system (or on its own orbit, seen from outside);
      // it only shows once you've stepped away from it
      const ex = lean.x * u, ey = lean.y * u, ez = lean.z * u;
      earthG.position.set(ex, ey, ez).lerp(earthHP, helio);
      const away = camLocal.distanceTo(earthG.position);
      const k = u * THREE.MathUtils.smoothstep(away, 0.25 * scale, 0.6 * scale);
      earthG.visible = present && k > 0.01; earthCand.visible = earthG.visible && k > 0.5;
      // 3 cm across up close; from far off it keeps a small but visible size, and the label stays readable
      const rad = Math.max(0.03 * scale, away * 0.006) * k;
      earthMesh.scale.setScalar(rad); earthHalo.scale.setScalar(rad * 3.2);
      const th = away * 0.022; earthTag.scale.set(th * earthTagAspect, th, 1);
      earthTag.center.set(0.5, 1 + (rad * 1.25) / th); // just under the globe
      earthTag.material.opacity = 0.9 * k;
      // pole along the celestial pole, Greenwich turned by sidereal time (the texture's u = 0.5 is longitude 0)
      const g0 = gmst(d), cg = Math.cos(g0), sg = Math.sin(g0);
      earthSpin.matrix.set(cg, 0, sg, 0, sg, 0, -cg, 0, 0, 1, 0, 0, 0, 0, 0, 1); earthSpin.matrixAutoUpdate = false; earthSpin.matrixWorldNeedsUpdate = true;
      earthMat.uniforms.uSun.value.copy(sunGeo).normalize().transformDirection(sky.matrix).transformDirection(camera.matrixWorldInverse);
    }
    const moon = bodies.find((b) => b.name === 'Moon')!;
    if (moon.mesh && sun.state && moon.state) {
      // sun direction in view space for the phase shader
      const sunDirWorld = sun.state.topo.clone().sub(moon.state.topo).normalize().transformDirection(sky.matrix);
      const mvm = camera.matrixWorldInverse;
      (moon.mesh.material as THREE.ShaderMaterial).uniforms.uSun.value.copy(sunDirWorld).transformDirection(mvm);
    }

    // satellites (8 Hz is plenty)
    if (t - satT > 0.12) {
      satT = t;
      headInv.copy(sky.matrix);
      for (let i = 0; i < satRecs.length; i++) {
        const v = satTopo(satRecs[i], d, obs, tmp);
        if (!v) { sm[i] = 99; satCands[i].visible = false; continue; }
        satKm.set([v.x, v.y, v.z], i * 3);
        const dir = v.normalize();
        up.copy(dir).transformDirection(sky.matrix);
        const above = up.y > 0.02;
        sm[i] = above ? (i === issIdx ? -1.8 : 2.6) : 99;
        satCands[i].visible = above; satCands[i].dir.copy(dir);
        if (i === issIdx) issTag.visible = above && present;
      }
      satG.attributes.aMag.needsUpdate = true;
    }
    // placed every frame (they follow the same layout as the planets: see placeSolar())
    for (let i = 0; i < satRecs.length; i++) {
      if (sm[i] > 50) continue;
      tmp.set(satKm[i * 3], satKm[i * 3 + 1], satKm[i * 3 + 2]);
      const sc = placeSolar(tmp, up.copy(tmp).add(fObs), pv, R * 0.98);
      sp.set([pv.x, pv.y, pv.z], i * 3); sd[i] = pv.length();
      if (i === issIdx) { issTag.position.copy(pv); issTag.scale.copy(issBase).multiplyScalar(sc); issTag.center.set(-0.3, 0.5); }
    }
    satG.attributes.position.needsUpdate = true; satG.attributes.aDist.needsUpdate = true;
  }

  // labels for the nearest named stars, shown only in 3D space mode
  const near = Object.keys(named).map(Number).filter((i) => named[i].ly && named[i].ly < 60).sort((a, b) => named[a].ly - named[b].ly).slice(0, 26);
  const nearGroup = new THREE.Group(); nearGroup.visible = false; sky.add(nearGroup);
  const nearTags = near.map((i) => { const t = label([serif(named[i].n, 26, COL.white, true), mono(`${named[i].ly.toFixed(1)} ly`, 11, COL.amber, 2)], 1, { backdrop: true }); t.center.set(-0.12, 0.5); nearGroup.add(t); return { i, t }; });
  let unfold = 0, scale = 1;
  /** bend the starlight around a point (equatorial unit vector); k 0..1 */
  function setLens(dirEq: THREE.Vector3, k: number, einsteinRad = 0.03) {
    starMat.uniforms.uLens.value.copy(dirEq); starMat.uniforms.uLensK.value = k; starMat.uniforms.uLensE.value = einsteinRad;
  }
  let years = 0;
  /** where every star is drawn, for the CPU side (constellation lines, labels, targeting): matches the shader */
  function place() {
    for (let i = 0; i < N; i++) {
      if (years === 0) { dirs[i].copy(dirs0[i]); spos[i].copy(dirs[i]).multiplyScalar(THREE.MathUtils.lerp(dist[i], tru[i] * scale, unfold)); continue; }
      const x = pc0[i * 3] + vel[i * 3] * years, y = pc0[i * 3 + 1] + vel[i * 3 + 1] * years, z = pc0[i * 3 + 2] + vel[i * 3 + 2] * years;
      const pc = Math.max(Math.hypot(x, y, z), 1e-3), ly = pc * PC_TO_LY;
      dirs[i].set(x / pc, y / pc, z / pc);
      spos[i].copy(dirs[i]).multiplyScalar(THREE.MathUtils.lerp(depthOf(ly), trueDepth(ly) * scale, unfold));
    }
  }
  /** Deep time: move every star along its real space velocity, `y` years from now */
  function setYears(y: number) {
    if (y === years) return;
    years = y; starMat.uniforms.uYears.value = y;
    const f = Math.min(1, Math.abs(y) / 1500); trailMat.opacity = f; trailGlow.opacity = 0.22 * f; ghostMat.opacity = 0.22 * f; deepG.visible = y !== 0;
    poleMark.position.copy(poleDir(y)).multiplyScalar(PR);
    unfold = -1; setUnfold(lastU, lastS); // re-place everything
  }
  let lastU = 0, lastS = 1;
  function setUnfold(u: number, sc: number) {
    lastU = u; lastS = sc;
    if (u === unfold && sc === scale) return;
    unfold = u; scale = sc;
    for (const m of [starMat, exMat]) { m.uniforms.uUnfold.value = u; m.uniforms.uScale.value = sc; }
    place();
    if (years !== 0) updateTrails();
    { const gp: number[] = [], v = new THREE.Vector3(); for (const c of data.cons.cons) for (const i of c.segs) { v.copy(dirs0[i]).multiplyScalar(THREE.MathUtils.lerp(dist[i], tru[i] * sc, u)); gp.push(v.x, v.y, v.z); } ghostGeo.setPositions(gp); ghost.computeLineDistances(); }
    // figures are today's patterns: a line whose stars have scattered (stretched past twice its length) folds away
    const fp: number[] = [];
    for (const c of data.cons.cons) for (let k = 0; k + 1 < c.segs.length; k += 2) {
      const a = c.segs[k], b = c.segs[k + 1];
      let A = spos[a], B = spos[b];
      if (years !== 0) { const now = dirs0[a].angleTo(dirs0[b]), then = dirs[a].angleTo(dirs[b]); if (then > now * 2 + 0.02) { const m = A.clone().lerp(B, 0.5); A = m; B = m; } }
      fp.push(A.x, A.y, A.z, B.x, B.y, B.z);
    }
    lg.setPositions(fp);
    nearGroup.visible = u > 0.5 && years === 0; // their distance labels are for today
    for (const { i, t } of nearTags) { const r = spos[i].length(); t.position.copy(spos[i]); t.scale.set((t.scale.x / t.scale.y) * r * 0.035, r * 0.035, 1); t.material.opacity = THREE.MathUtils.clamp((u - 0.5) * 2, 0, 1); }
  }
  let present = true;
  /** planets, the Sun and Moon, and satellites belong to tonight: hidden while travelling in deep time */
  function setPresent(p: boolean) {
    if (p === present) return; present = p;
    bodyPts.visible = satPts.visible = p; for (const b of bodies) b.group.visible = p; if (!p) { earthG.visible = false; earthCand.visible = false; orbits.visible = false; } if (!p) issTag.visible = false;
  }
  let farFade = 1;
  /** Farside: show or hide the horizon line (the countryside draws the horizon on screen). */
  const setRing = (on: boolean) => { ring.visible = on; ticks.visible = on; };
  return { sky, local, setRing, update, setDayLimit(m: number) { dayLimit = m; }, setUnfold, setYears, setPresent, get years() { return years; }, setLens, setFarFade(f: number) { farFade = f; figures.visible = f > 0.01; }, nearGroup, cands, earth: earthG, get helio() { return helio; }, place: placeSolar, satLocal: (i: number, out: THREE.Vector3) => out.set(sp[i * 3], sp[i * 3 + 1], sp[i * 3 + 2]), starDirs: dirs, starPos: spos, starMag: mag, bodies, starMat, figures, exo, dsoGroup, satPts };
}
export type Sky = ReturnType<typeof buildSky>;
export const lyOf = (data: Data, i: number) => Math.hypot(data.stars[i * 5], data.stars[i * 5 + 1], data.stars[i * 5 + 2]) * PC_TO_LY;
export { FONT };
