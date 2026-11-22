// Ambience visuals: real Milky Way (NASA SVS Deep Star Maps 2020), volumetric-looking nebula smoke,
// near-field dust motes, horizon airglow and the lock-on shockwave.
import * as THREE from 'three';
import { DEG } from './astro.js';
import { DSOS } from './data.js';
import { R } from './sky.js';

const NOISE = /* glsl */ `
  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 6; k++){ s += a * vn(p); p = p * 2.03 + vec2(1.7, 9.2); a *= 0.5; } return s; }`;
// 3D value noise: seamless on the sky sphere
const NOISE3 = /* glsl */ `
  float h31(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float vn3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h31(i), h31(i + vec3(1,0,0)), f.x), mix(h31(i + vec3(0,1,0)), h31(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h31(i + vec3(0,0,1)), h31(i + vec3(1,0,1)), f.x), mix(h31(i + vec3(0,1,1)), h31(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm3(vec3 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 4; k++){ s += a * vn3(p); p = p * 2.07 + 3.1; a *= 0.5; } return s; }`;

// ---------------------------------------------------------------- Milky Way dome
export function milkyWay(tex: THREE.Texture) {
  tex.minFilter = THREE.LinearFilter; tex.generateMipmaps = false; // per-fragment UVs: avoid a mip seam at RA 0h
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: tex }, uGain: { value: 0.55 }, uHeadY: { value: 0 }, uTime: { value: 0 } },
    vertexShader: /* glsl */ `varying vec3 vDir; varying float vAlt; uniform float uHeadY;
      void main(){ vDir = normalize(position); vec4 wp = modelMatrix * vec4(position, 1.0); vAlt = (wp.y - uHeadY) / ${(R * 1.01).toFixed(1)};
        gl_Position = projectionMatrix * viewMatrix * wp; }`,
    fragmentShader: /* glsl */ `${NOISE3} uniform sampler2D uMap; uniform float uGain; uniform float uTime; varying vec3 vDir; varying float vAlt;
      void main(){
        // slow drifting gas: warp the lookup a hair and let wisps breathe, only where the survey says there is light
        vec3 q = vDir * 7.0 + vec3(uTime * 0.012, -uTime * 0.008, uTime * 0.01);
        float w = fbm3(q), w2 = fbm3(q * 2.3 + 11.0);
        vec3 d = normalize(vDir + (vec3(w, w2, fbm3(q + 5.0)) - 0.5) * 0.0045);
        float ra = atan(d.y, d.x); float dec = asin(clamp(d.z, -1.0, 1.0));
        vec2 uv = vec2(fract(0.5 - ra / 6.2831853), 0.5 + dec / 3.14159265);
        vec3 c = texture2D(uMap, uv).rgb;
        float lum = dot(c, vec3(0.3, 0.5, 0.2));
        float dens = smoothstep(0.04, 0.5, lum);
        vec3 tint = mix(vec3(0.55, 0.75, 1.0), vec3(1.0, 0.72, 0.5), smoothstep(0.35, 0.65, w2));
        c = c * (0.78 + 0.5 * w) + tint * dens * pow(w, 2.0) * 0.22;   // living luminance + coloured wisps
        float below = mix(0.12, 1.0, smoothstep(-0.04, 0.03, vAlt));
        float hz = mix(0.55, 1.0, smoothstep(0.0, 0.25, vAlt)); // atmospheric extinction near the horizon
        gl_FragColor = vec4(c * uGain * below * hz, 1.0); }`,
    side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(R * 1.01, 96, 48), mat);
  m.renderOrder = 0; m.frustumCulled = false;
  return { mesh: m, mat };
}

// ---------------------------------------------------------------- nebula / galaxy smoke
const STYLE: Record<string, { a: [number, number, number]; b: [number, number, number]; shape: number }> = {
  'Star-forming nebula': { a: [1.0, 0.32, 0.45], b: [0.35, 0.9, 0.95], shape: 0 },
  'Emission nebula': { a: [1.0, 0.28, 0.4], b: [0.95, 0.55, 0.7], shape: 0 },
  'Planetary nebula': { a: [0.35, 0.95, 0.9], b: [1.0, 0.35, 0.35], shape: 2 },
  'Supernova remnant': { a: [1.0, 0.55, 0.3], b: [0.45, 0.65, 1.0], shape: 3 },
  'Spiral galaxy': { a: [1.0, 0.9, 0.72], b: [0.6, 0.75, 1.0], shape: 1 },
  'Open star cluster': { a: [0.6, 0.78, 1.0], b: [0.85, 0.92, 1.0], shape: 4 },
  'Open star clusters': { a: [0.7, 0.82, 1.0], b: [1.0, 0.9, 0.75], shape: 4 },
  'Globular cluster': { a: [1.0, 0.92, 0.75], b: [1.0, 0.85, 0.6], shape: 5 },
  'Satellite galaxy': { a: [0.85, 0.8, 1.0], b: [1.0, 0.75, 0.9], shape: 4 },
};
const nebulaFrag = /* glsl */ `
  ${NOISE}
  uniform float uTime; uniform float uI; uniform vec3 uA; uniform vec3 uB; uniform float uShape; uniform float uSeed;
  varying vec2 vUv;
  void main(){
    vec2 p = vUv * 2.0 - 1.0; float r = length(p);
    float t = uTime * 0.025;
    vec2 q = vec2(fbm(p * 2.2 + uSeed + t), fbm(p * 2.2 - uSeed * 1.3 - t));
    float n = fbm(p * 3.0 + q * 1.6 + uSeed);
    float m;
    vec3 col;
    if (uShape < 0.5) {            // emission: billowing smoke, brighter core
      m = smoothstep(1.0, 0.15, r + (n - 0.5) * 0.7) * (0.45 + n);
      col = mix(uA, uB, smoothstep(0.55, 0.0, r) * n);
    } else if (uShape < 1.5) {     // spiral galaxy: bright bulge, two arms, dust
      float ang = atan(p.y, p.x * 2.6); float rr = length(vec2(p.x, p.y * 2.6));
      float arms = 0.5 + 0.5 * cos(2.0 * ang - log(max(rr, 0.02)) * 5.0 + uTime * 0.01);
      m = exp(-rr * rr * 5.0) * 1.4 + exp(-rr * 2.4) * arms * (0.5 + n) * 0.8;
      m *= smoothstep(1.0, 0.6, rr);
      col = mix(uB, uA, exp(-rr * 4.0));
      m *= 1.0 - 0.5 * smoothstep(0.55, 0.75, n) * smoothstep(0.1, 0.5, rr);
    } else if (uShape < 2.5) {     // planetary: glowing shell
      float shell = exp(-pow((r - 0.55 + (n - 0.5) * 0.12) / 0.16, 2.0));
      m = shell * 1.3 + exp(-r * r * 9.0) * 0.25;
      col = mix(uA, uB, smoothstep(0.45, 0.8, r));
    } else if (uShape < 3.5) {     // remnant: filaments
      float fil = pow(abs(sin((n + q.x) * 14.0)), 6.0);
      m = smoothstep(1.0, 0.3, r) * (0.25 + fil * 1.2) * (0.5 + n);
      col = mix(uB, uA, fil);
    } else if (uShape < 4.5) {     // cluster: reflection haze
      m = smoothstep(1.0, 0.0, r) * (0.25 + 0.6 * n) * 0.7;
      col = mix(uA, uB, n);
    } else {                       // globular: dense glowing ball
      m = exp(-r * r * 6.0) * 1.3 + exp(-r * 3.0) * 0.3 * n;
      col = uA;
    }
    float a = clamp(m, 0.0, 1.5) * uI * smoothstep(1.0, 0.85, r);
    if (a < 0.003) discard;
    gl_FragColor = vec4(col * a, 1.0);
  }`;
// Real survey cutouts (DSS2 colour via the MAST HiPS mirror), north up / east left, field of view in degrees.
export const PHOTO_FOV: Record<string, number> = { M31: 3.6, M42: 1.6, M45: 2.4, M44: 2.0, M13: 0.45, M8: 1.7, M57: 0.12, M1: 0.22, M51: 0.3, M81: 0.6, NGC869: 1.5, NGC3372: 2.8 };
const photoFrag = /* glsl */ `
  ${NOISE}
  uniform sampler2D uMap; uniform float uI; uniform float uTime; uniform float uSeed; varying vec2 vUv;
  void main(){
    vec2 p = vUv - 0.5;
    float t = uTime * 0.02;
    vec2 flow = vec2(fbm(p * 5.0 + uSeed + t), fbm(p * 5.0 - uSeed - t)) - 0.5;
    vec3 c = texture2D(uMap, vUv + flow * 0.006).rgb;          // gas drifts very slightly
    c = max(c - 0.07, 0.0) * 1.15;                              // remove survey sky background
    float lum = dot(c, vec3(0.3, 0.5, 0.2));
    // the outline comes from the object's own light, frayed by smoke — no frame, no circle
    float n = fbm(p * 6.0 + uSeed * 1.7 + t * 0.5);
    float edge = smoothstep(0.98, 0.35, length(p) * 2.0 + (n - 0.5) * 0.55);
    float body = smoothstep(0.015, 0.25, lum + (n - 0.5) * 0.06);
    float a = edge * mix(0.35, 1.0, body);
    vec3 glow = c * (0.85 + 0.35 * n) + c * c * 0.6;
    gl_FragColor = vec4(glow * a * uI, 1.0);
    #ifdef LAYER
    // a nearer, fainter slice of the same cloud: only its bright core, so depth reads as thickness
    gl_FragColor.rgb *= LAYER * smoothstep(0.08, 0.4, lum);
    #endif
  }`;
export function nebulae(photos: Record<string, THREE.Texture> = {}) {
  const group = new THREE.Group();
  const items = DSOS.map((o, i) => {
    const s = STYLE[o.kind] || STYLE['Emission nebula'];
    const ra = o.ra * DEG, de = o.dec * DEG;
    const v = new THREE.Vector3(Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de));
    const east = new THREE.Vector3(-Math.sin(ra), Math.cos(ra), 0), north = new THREE.Vector3().crossVectors(v, east);
    // true angular extent (arcmin) with a floor so tiny objects stay findable
    const w = Math.max(o.w, 30) / 60 * DEG * R * 1.6, h = Math.max(o.h, 30) / 60 * DEG * R * 1.6;
    const photo = photos[o.id];
    const mat = new THREE.ShaderMaterial({
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: photo ? photoFrag : nebulaFrag, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uI: { value: 0.35 }, uA: { value: new THREE.Vector3(...s.a) }, uB: { value: new THREE.Vector3(...s.b) }, uShape: { value: s.shape }, uSeed: { value: i * 3.17 }, uMap: { value: photo || null } },
    });
    const side = photo ? (PHOTO_FOV[o.id] * DEG * R) : 0;
    const m = new THREE.Mesh(photo ? new THREE.PlaneGeometry(side, side) : new THREE.PlaneGeometry(w, h), mat);
    m.position.copy(v).multiplyScalar(R * 0.995);
    // orient: plane x → east rotated by position angle, plane normal → toward observer
    if (photo) {
      // seen from inside the sphere with north up, east is on the left: x = west, y = north, z = toward you
      m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(east.clone().negate(), north, v.clone().negate()));
    } else {
      const pa = o.pa * DEG, ex = east.clone().multiplyScalar(Math.cos(pa)).addScaledVector(north, -Math.sin(pa)), ny = new THREE.Vector3().crossVectors(v.clone().negate(), ex);
      m.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ex, ny.negate(), v.clone().negate()));
    }
    m.renderOrder = 1; m.frustumCulled = false;
    if (o.id === 'SgrA') m.visible = false;
    if (photo) for (const f of [0.62, 0.8]) {
      // two more slices in front: the same object at nearer depths, so it has parallax and thickness
      const lm = new THREE.ShaderMaterial({ vertexShader: mat.vertexShader, fragmentShader: mat.fragmentShader, uniforms: mat.uniforms, defines: { LAYER: f < 0.7 ? 0.22 : 0.32 }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
      const l = new THREE.Mesh(new THREE.PlaneGeometry(side * f * 0.92, side * f * 0.92), lm);
      l.position.copy(m.position).multiplyScalar(f); l.quaternion.copy(m.quaternion); l.renderOrder = 1; l.frustumCulled = false;
      m.add(l); l.position.sub(m.position); l.position.applyQuaternion(m.quaternion.clone().invert()); l.quaternion.identity();
    } // invisible to any eye: it shows itself by bending the starlight around it
    group.add(m);
    return { mesh: m, mat, target: 0.35, photo: !!photo };
  });
  return { group, items };
}

// ---------------------------------------------------------------- dust motes (near field, in your room)
export function dust(count = 520) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count), col = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const r = 0.6 + Math.pow(Math.random(), 0.7) * 4.5, a = Math.random() * Math.PI * 2, y = (Math.random() - 0.35) * 3.2;
    pos.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3); seed[i] = Math.random() * 100;
    col.set(Math.random() < 0.5 ? [1, 0.82, 0.6] : [0.65, 0.85, 1], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1)); g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uI: { value: 1 } },
    vertexShader: /* glsl */ `attribute float aSeed; attribute vec3 aColor; uniform float uTime; uniform float uPx; varying vec3 vC; varying float vA;
      void main(){ vec3 p = position;
        p += vec3(sin(uTime * 0.07 + aSeed) * 0.25, sin(uTime * 0.05 + aSeed * 1.7) * 0.18, cos(uTime * 0.06 + aSeed * 0.7) * 0.25);
        vec4 mv = modelViewMatrix * vec4(p, 1.0); float d = -mv.z;
        vA = (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * (0.6 + fract(aSeed) * 1.4) + aSeed))) * smoothstep(0.25, 0.8, d) * smoothstep(6.0, 2.0, d);
        vC = aColor; gl_PointSize = uPx * clamp(9.0 / d, 1.0, 14.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `uniform float uI; varying vec3 vC; varying float vA;
      void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 6.0) * vA * 0.32 * uI; if (a < 0.004) discard; gl_FragColor = vec4(vC, a); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 9;
  return { pts, mat };
}

// ---------------------------------------------------------------- airglow band above the horizon
export function airglow() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uI: { value: 1 }, uTime: { value: 0 } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `${NOISE} uniform float uI; uniform float uTime; varying vec3 vP;
      void main(){ float alt = vP.y; float az = atan(vP.x, vP.z);
        float band = exp(-pow((alt - 0.06) / 0.07, 2.0));
        float sodium = exp(-pow(alt / 0.025, 2.0));
        float wave = 0.75 + 0.5 * fbm(vec2(az * 3.0 + uTime * 0.01, alt * 18.0));
        vec3 c = vec3(0.32, 0.95, 0.62) * band * 0.10 * wave + vec3(1.0, 0.62, 0.28) * sodium * 0.10;
        gl_FragColor = vec4(c * uI, 1.0); }`,
    side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(70, 96, 24, 0, Math.PI * 2, Math.PI * 0.32, Math.PI * 0.2), mat);
  m.renderOrder = 1; m.frustumCulled = false;
  return { mesh: m, mat };
}

// ---------------------------------------------------------------- lock-on shockwave
export function shockwave() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uK: { value: 1 }, uCol: { value: new THREE.Color(0x46e3c8) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: /* glsl */ `uniform float uK; uniform vec3 uCol; varying vec2 vUv;
      void main(){ float r = length(vUv - 0.5) * 2.0; float ring = exp(-pow((r - uK * 0.8) / (0.04 + 0.08 * uK), 2.0)); float core = exp(-r * r * 30.0) * (1.0 - uK);
        float a = (ring * 0.9 + core * 0.8) * (1.0 - uK) * (1.0 - smoothstep(0.8, 1.0, r)); if (a < 0.004) discard; gl_FragColor = vec4(mix(uCol, vec3(1.0), core) * a, a); }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat); m.renderOrder = 42; m.visible = false;
  return { mesh: m, mat };
}

// ---------------------------------------------------------------- deep field: the volume between you and the stars
// Galactic north pole (ICRF): RA 192.86°, Dec +27.13°. Dust and gas hug the galactic plane.
const GNP = (() => { const ra = 192.86 * DEG, de = 27.13 * DEG; return new THREE.Vector3(Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de)); })();
function towardPlane(v: THREE.Vector3, squash: number) {
  const h = v.dot(GNP); return v.addScaledVector(GNP, -h * (1 - squash)).normalize();
}
/** Thousands of faint motes spread through 10–300 m, so stereo and head motion reveal real volume. */
export function deepField(count = 2600) {
  const pos = new Float32Array(count * 3), seed = new Float32Array(count), col = new Float32Array(count * 3);
  const v = new THREE.Vector3();
  const palette = [[0.55, 0.75, 1.0], [1.0, 0.78, 0.55], [0.9, 0.55, 0.85], [0.6, 1.0, 0.9]];
  for (let i = 0; i < count; i++) {
    v.randomDirection(); if (Math.random() < 0.65) towardPlane(v, 0.12 + Math.random() * 0.2);
    const r = 10 + Math.pow(Math.random(), 1.6) * 290;
    pos.set([v.x * r, v.y * r, v.z * r], i * 3); seed[i] = Math.random() * 100;
    col.set(palette[Math.floor(Math.random() * palette.length)], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1)); g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uPx: { value: 1 }, uI: { value: 1 } },
    vertexShader: /* glsl */ `attribute float aSeed; attribute vec3 aColor; uniform float uTime; uniform float uPx; varying vec3 vC; varying float vA;
      void main(){ vec3 p = position;
        float s = 0.6 + length(position) * 0.012;
        p += vec3(sin(uTime * 0.03 + aSeed), sin(uTime * 0.021 + aSeed * 1.3), cos(uTime * 0.027 + aSeed * 0.6)) * s;
        vec4 mv = modelViewMatrix * vec4(p, 1.0); float d = -mv.z;
        float breathe = 0.5 + 0.5 * sin(uTime * (0.15 + fract(aSeed) * 0.35) + aSeed * 6.0);
        vA = (0.25 + 0.75 * breathe) * smoothstep(4.0, 14.0, d);
        vC = aColor; gl_PointSize = uPx * clamp(70.0 / d, 1.2, 7.0); gl_Position = projectionMatrix * mv; }`,
    fragmentShader: /* glsl */ `uniform float uI; varying vec3 vC; varying float vA;
      void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 5.0) * (1.0 - smoothstep(0.7, 1.0, r)) * vA * 0.6 * uI; if (a < 0.003) discard; gl_FragColor = vec4(vC * a, 1.0); }`,
    transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
  });
  const pts = new THREE.Points(g, mat); pts.frustumCulled = false; pts.renderOrder = 1;
  return { pts, mat };
}

/** Big, faint, slowly turning clouds of gas at 50–260 m along the galactic plane: layered volume, not a backdrop. */
export function gasClouds(count = 22) {
  const group = new THREE.Group();
  const geo = new THREE.PlaneGeometry(1, 1);
  const mats: THREE.ShaderMaterial[] = [];
  const tints = [[0.35, 0.55, 1.0], [1.0, 0.45, 0.55], [0.45, 0.9, 0.85], [1.0, 0.72, 0.45], [0.7, 0.5, 1.0]];
  const v = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    v.randomDirection(); towardPlane(v, 0.25 + Math.random() * 0.3);
    const r = 50 + Math.random() * 210, size = r * (0.35 + Math.random() * 0.45);
    const t = tints[i % tints.length];
    const mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uI: { value: 1 }, uSeed: { value: i * 7.31 }, uTint: { value: new THREE.Vector3(...t) }, uSize: { value: size } },
      vertexShader: /* glsl */ `uniform float uSize; varying vec2 vUv;
        void main(){ vUv = uv; vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0); c.xy += position.xy * uSize; gl_Position = projectionMatrix * c; }`,
      fragmentShader: /* glsl */ `${NOISE} uniform float uTime; uniform float uI; uniform float uSeed; uniform vec3 uTint; varying vec2 vUv;
        void main(){ vec2 p = vUv * 2.0 - 1.0; float r = length(p);
          float ang = uTime * 0.004 + uSeed; mat2 rot = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)); vec2 q = rot * p;
          vec2 w = vec2(fbm(q * 1.6 + uSeed + uTime * 0.006), fbm(q * 1.6 - uSeed - uTime * 0.005));
          float n = fbm(q * 2.4 + w * 1.8 + uSeed);
          float m = pow(max(n - 0.32, 0.0) * 1.9, 1.8) * (1.0 - smoothstep(0.35, 1.0, r));
          vec3 c = mix(uTint, vec3(1.0, 0.95, 0.9), smoothstep(0.65, 0.95, n) * 0.4);
          float a = m * 0.12 * uI; if (a < 0.002) discard;
          gl_FragColor = vec4(c * a, 1.0); }`,
      transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
    });
    const m = new THREE.Mesh(geo, mat); m.position.copy(v).multiplyScalar(r); m.frustumCulled = false; m.renderOrder = 0;
    group.add(m); mats.push(mat);
  }
  return { group, mats };
}

// ---------------------------------------------------------------- the oldest light: Planck's map of the cosmic microwave background
// ESA/Planck Collaboration 2018 map (galactic coordinates, equirectangular, Milky Way removed), wrapped
// around you in its true orientation. It washes in from where you are looking, like a wave of light.
const cmbVert = /* glsl */ `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const cmbFrag = /* glsl */ `
  uniform sampler2D uMap; uniform float uK; uniform float uI; uniform vec3 uFrom; uniform float uTime; uniform mat3 uGal; uniform float uPh;
  varying vec3 vDir;
  void main(){
    vec3 d = normalize(vDir), g = uGal * d;                 // equatorial → galactic
    float l = atan(g.y, g.x), b = asin(clamp(g.z, -1.0, 1.0));
    vec2 uv = vec2(fract(0.5 - l / 6.2831853), 0.5 + b / 3.14159265);
    vec3 c = texture2D(uMap, uv).rgb;
    float ang = acos(clamp(dot(d, uFrom), -1.0, 1.0));
    float front = uK * 3.6;                                  // the wave sweeps around you and closes behind you
    float seen = smoothstep(front, front - 0.5, ang);
    float rim = exp(-pow((ang - front) / 0.06, 2.0)) * step(uK, 0.999) * 0.8;
    float breathe = 0.94 + 0.06 * sin(uTime * 0.5 + c.r * 3.0);
    // first the plasma as it was when the light set out (~3,000 K, an even orange glow), then the measured pattern
    vec3 plasma = vec3(1.0, 0.6, 0.3) * (0.82 + 0.18 * (c.r - c.b));
    vec3 col = mix(plasma, c, uPh); col = mix(col, vec3(dot(col, vec3(0.3, 0.5, 0.2))), 0.3); // a quieter backdrop: the model is the hero
    gl_FragColor = vec4(col * breathe * seen * uI + vec3(1.0, 0.85, 0.7) * rim * uI, seen * uI * 0.7 + rim * uI * 0.5);
  }`;
export function cmbSky() {
  // ICRS → galactic rotation (IAU); three.js Matrix3.set takes rows
  const gal = new THREE.Matrix3().set(-0.0548755604, -0.8734370902, -0.4838350155, 0.4941094279, -0.4448296300, 0.7469822445, -0.8676661490, -0.1980763734, 0.4559837762);
  const mat = new THREE.ShaderMaterial({
    vertexShader: cmbVert, fragmentShader: cmbFrag, transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
    uniforms: { uMap: { value: null }, uK: { value: 0 }, uI: { value: 0 }, uFrom: { value: new THREE.Vector3(1, 0, 0) }, uTime: { value: 0 }, uGal: { value: gal }, uPh: { value: 1 } },
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(950, 96, 48), mat);
  mesh.renderOrder = -5; mesh.frustumCulled = false; mesh.visible = false;
  let loading = false;
  return {
    mesh, mat,
    load(url: string) {
      if (loading || mat.uniforms.uMap.value) return; loading = true;
      new THREE.TextureLoader().load(url, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.wrapS = THREE.RepeatWrapping; mat.uniforms.uMap.value = t; });
    },
    get ready() { return !!mat.uniforms.uMap.value; },
  };
}

// ---------------------------------------------------------------- the oldest light, all around you
// Nested, wispy shells of glowing plasma carrying the real Planck pattern, from ~260 m in to ~12 m. Each drifts slowly
// inward and dissolves as it reaches you while new ones form far out: the light arriving from every direction at once.
// Fixed in the room (not to your head), so near and far layers slide past each other as you move.
const layerVert = /* glsl */ `varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const layerFrag = /* glsl */ `uniform sampler2D uMap; uniform mat3 uGal; uniform float uI, uPh, uEnv, uSeed, uTime; varying vec3 vP;
  float h(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
  float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(h(i), h(i + vec3(1,0,0)), f.x), mix(h(i + vec3(0,1,0)), h(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(h(i + vec3(0,0,1)), h(i + vec3(1,0,1)), f.x), mix(h(i + vec3(0,1,1)), h(i + vec3(1,1,1)), f.x), f.y), f.z); }
  float fbm(vec3 p){ float s = 0.0, a = 0.5; for (int i = 0; i < 5; i++){ s += a * n3(p); p *= 2.07; a *= 0.5; } return s; }
  void main(){
    vec3 d = normalize(vP), g = uGal * d;
    float l = atan(g.y, g.x), b = asin(clamp(g.z, -1.0, 1.0));
    vec3 c = texture2D(uMap, vec2(fract(0.5 - l / 6.2831853), 0.5 + b / 3.14159265)).rgb;
    vec3 plasma = vec3(1.0, 0.6, 0.3) * (0.82 + 0.18 * (c.r - c.b));
    vec3 col = mix(plasma, c, uPh);
    float wisp = smoothstep(0.47, 0.82, fbm(d * 4.2 + uSeed * 13.1 + vec3(0.0, uTime * 0.012, 0.0)));   // torn, see-through veils with clear gaps
    float a = wisp * uEnv * uI;
    gl_FragColor = vec4(col * a, 1.0);
  }`;
export function cmbLayers(map: THREE.Texture, n = 6) {
  const gal = new THREE.Matrix3().set(-0.0548755604, -0.8734370902, -0.4838350155, 0.4941094279, -0.4448296300, 0.7469822445, -0.8676661490, -0.1980763734, 0.4559837762);
  const group = new THREE.Group(); group.name = 'cmb-layers';
  const geo = new THREE.SphereGeometry(1, 96, 48);
  const layers = Array.from({ length: n }, (_, i) => {
    const mat = new THREE.ShaderMaterial({ vertexShader: layerVert, fragmentShader: layerFrag, side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending,
      uniforms: { uMap: { value: map }, uGal: { value: gal }, uI: { value: 0 }, uPh: { value: 0 }, uEnv: { value: 0 }, uSeed: { value: i * 1.618 }, uTime: { value: 0 } } });
    const m = new THREE.Mesh(geo, mat); m.renderOrder = -4 + i * 0.01; m.frustumCulled = false; group.add(m);
    return { m, mat, phase: i / n };
  });
  const R0 = 260, R1 = 12; let active = n;
  return {
    group,
    /** fewer veils on a struggling headset (the rest keep their spacing) */
    budget(k: number) { active = Math.max(2, Math.min(n, k)); layers.forEach((L, i) => { L.m.visible = i < active; }); },
    /** I: overall strength, ph: 0 = the plasma glow → 1 = the Planck pattern */
    tick(t: number, I: number, ph: number) {
      group.visible = I > 0.003; if (!group.visible) return;
      for (const L of layers) {
        const f = (L.phase * n / active + t * 0.018) % 1;                          // 0 = far out … 1 = reaching you
        const r = R0 * Math.pow(R1 / R0, f);                          // even steps in depth (log), so near layers move faster
        L.m.scale.setScalar(r);
        L.mat.uniforms.uEnv.value = Math.sin(Math.PI * f) ** 1.5 * 0.3; // forms far out, dissolves as it reaches you
        L.mat.uniforms.uI.value = I; L.mat.uniforms.uPh.value = ph; L.mat.uniforms.uTime.value = t;
      }
    },
  };
}

// ---------------------------------------------------------------- the Milky Way in depth
// The survey panorama, turned into tens of thousands of points of light spread through 45–520 m,
// with dark dust lanes floating in front of the star clouds, so stereo and head motion show layers.
const mwvVert = /* glsl */ `attribute vec3 aColor; attribute float aSize; uniform float uPx; uniform float uHeadY; uniform float uI; varying vec3 vC; varying float vA;
  void main(){ vec4 wp = modelMatrix * vec4(position, 1.0); float alt = (wp.y - uHeadY) / length(position);
    vA = uI * mix(0.1, 1.0, smoothstep(-0.04, 0.04, alt)) * mix(0.5, 1.0, smoothstep(0.0, 0.25, alt)); vC = aColor;
    gl_PointSize = aSize * uPx; gl_Position = projectionMatrix * viewMatrix * wp; }`;
const mwvFrag = /* glsl */ `varying vec3 vC; varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 3.5) * (1.0 - smoothstep(0.8, 1.0, r)) * vA; if (a < 0.003) discard; gl_FragColor = vec4(vC * a, 1.0); }`;
const dustFrag = /* glsl */ `varying vec3 vC; varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 2.2) * (1.0 - smoothstep(0.75, 1.0, r)) * vA; if (a < 0.003) discard; gl_FragColor = vec4(0.0, 0.0, 0.0, a); }`;
export function milkyWayVolume(tex: THREE.Texture, count = 36000, dustCount = 5200) {
  const W = 1024, H = 512, c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(tex.image as CanvasImageSource, 0, 0, W, H);
  const px = g.getImageData(0, 0, W, H).data;
  const sc = document.createElement('canvas'); sc.width = 64; sc.height = 32; const sg = sc.getContext('2d', { willReadFrequently: true })!;
  sg.filter = 'blur(2px)'; sg.drawImage(c, 0, 0, 64, 32); const blur = sg.getImageData(0, 0, 64, 32).data;
  const at = (v: THREE.Vector3) => {
    const ra = Math.atan2(v.y, v.x), dec = Math.asin(Math.max(-1, Math.min(1, v.z)));
    const u = ((0.5 - ra / (Math.PI * 2)) % 1 + 1) % 1, w = 1 - (0.5 + dec / Math.PI);
    const i = (Math.min(H - 1, Math.floor(w * H)) * W + Math.min(W - 1, Math.floor(u * W))) * 4;
    const j = (Math.min(31, Math.floor(w * 32)) * 64 + Math.min(63, Math.floor(u * 64))) * 4;
    return { r: px[i] / 255, g: px[i + 1] / 255, b: px[i + 2] / 255, l: (px[i] * 0.3 + px[i + 1] * 0.5 + px[i + 2] * 0.2) / 255, m: (blur[j] * 0.3 + blur[j + 1] * 0.5 + blur[j + 2] * 0.2) / 255 };
  };
  const pos: number[] = [], col: number[] = [], size: number[] = [], v = new THREE.Vector3();
  for (let tries = 0; pos.length / 3 < count && tries < count * 40; tries++) {
    v.randomDirection(); towardPlane(v, 0.08 + Math.random() * 0.5);
    const s = at(v); if (Math.random() > Math.pow(Math.max(0, s.l - 0.05) * 1.6, 1.4)) continue;
    const r = 45 + 475 * Math.pow(Math.random(), 0.75);
    pos.push(v.x * r, v.y * r, v.z * r);
    const k = 0.32 + Math.random() * 0.25;
    col.push(Math.min(1, s.r * 1.15) * k, Math.min(1, s.g * 1.1) * k, Math.min(1, s.b * 1.05) * k);
    size.push(1.6 + Math.pow(Math.random(), 6) * 4.5);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3)); geo.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: mwvVert, fragmentShader: mwvFrag, uniforms: { uPx: { value: 1 }, uHeadY: { value: 0 }, uI: { value: 1 } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(geo, mat); pts.renderOrder = 0.5; pts.frustumCulled = false;
  // dust: dark where the survey is dark but its surroundings are bright (the lanes splitting the band)
  const dp: number[] = [], dc: number[] = [], ds: number[] = [];
  for (let tries = 0; dp.length / 3 < dustCount && tries < dustCount * 200; tries++) {
    v.randomDirection(); towardPlane(v, 0.06 + Math.random() * 0.2);
    const s = at(v); if (s.m < 0.16 || s.l > s.m * 0.7) continue;
    const r = 70 + Math.random() * 260; dp.push(v.x * r, v.y * r, v.z * r); dc.push(0, 0, 0);
    ds.push((9 + Math.random() * 16) * (130 / r));
  }
  const dg = new THREE.BufferGeometry();
  dg.setAttribute('position', new THREE.Float32BufferAttribute(dp, 3)); dg.setAttribute('aColor', new THREE.Float32BufferAttribute(dc, 3)); dg.setAttribute('aSize', new THREE.Float32BufferAttribute(ds, 1));
  const dmat = new THREE.ShaderMaterial({ vertexShader: mwvVert, fragmentShader: dustFrag, uniforms: { uPx: { value: 1 }, uHeadY: { value: 0 }, uI: { value: 0.3 } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.NormalBlending });
  const dust = new THREE.Points(dg, dmat); dust.renderOrder = 0.6; dust.frustumCulled = false;
  return { pts, dust, mats: [mat, dmat], counts: [pos.length / 3, dp.length / 3] };
}
