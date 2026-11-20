// Close-up models for the inspect view: what the object actually looks like, not just a diagram.
//  · comet: a dark, lumpy nucleus inside a green coma (C2 gas glows green), a straight blue ion tail
//    blown exactly away from the Sun and a broad, curved, yellow-white dust tail lagging along its orbit
//  · asteroid: an elongated, cratered rubble pile, slowly tumbling
//  · earthLimb: the curve of the Earth under a spacecraft, day side, thin blue atmosphere at the edge
import * as THREE from 'three';

function hash3(x: number, y: number, z: number) { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); }
function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z), xf = x - xi, yf = y - yi, zf = z - zi;
  const s = (t: number) => t * t * (3 - 2 * t), u = s(xf), v = s(yf), w = s(zf);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (dx: number, dy: number, dz: number) => hash3(xi + dx, yi + dy, zi + dz);
  return L(L(L(c(0, 0, 0), c(1, 0, 0), u), L(c(0, 1, 0), c(1, 1, 0), u), v), L(L(c(0, 0, 1), c(1, 0, 1), u), L(c(0, 1, 1), c(1, 1, 1), u), v), w);
}
const fbm3 = (x: number, y: number, z: number) => { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 5; i++) { s += a * noise3(x * f, y * f, z * f); f *= 2.03; a *= 0.5; } return s; };

/** A rocky body like the ones spacecraft have photographed (Bennu, Ryugu, Itokawa): an irregular, angular rubble pile,
 *  grey regolith with darker and brighter patches, sharp-rimmed craters and scattered boulders, hard-lit. */
export function rock(radius: number, seed: number, shape: [number, number, number], craters = 22, color = 0x8c8a86) {
  const geo = new THREE.SphereGeometry(1, 220, 150), // indexed + fine: smooth shading between facets
    p = geo.attributes.position as THREE.BufferAttribute, v = new THREE.Vector3(), n0 = new THREE.Vector3();
  const cs = Array.from({ length: craters }, (_, k) => ({ c: new THREE.Vector3(hash3(seed, k, 1) - 0.5, hash3(seed, k, 2) - 0.5, hash3(seed, k, 3) - 0.5).normalize(), r: 0.08 + 0.3 * Math.pow(hash3(seed, k, 4), 2.2), d: 0.04 + 0.07 * hash3(seed, k, 5) }));
  const bould = Array.from({ length: 70 }, (_, k) => ({ c: new THREE.Vector3(hash3(seed, k, 11) - 0.5, hash3(seed, k, 12) - 0.5, hash3(seed, k, 13) - 0.5).normalize(), r: 0.025 + 0.05 * Math.pow(hash3(seed, k, 14), 3) }));
  const col = new Float32Array(p.count * 3), base = new THREE.Color(color);
  const ridge = (x: number, y: number, z: number) => 1 - Math.abs(2 * noise3(x, y, z) - 1); // sharp crests: angular, not blobby
  for (let i = 0; i < p.count; i++) {
    n0.fromBufferAttribute(p, i).normalize(); v.copy(n0);
    let r = 1 + 0.36 * (fbm3(v.x * 1.4 + seed, v.y * 1.4, v.z * 1.4) - 0.5)                  // overall lumpy, elongated shape
      + 0.06 * (ridge(v.x * 3.2 + seed, v.y * 3.2, v.z * 3.2) - 0.5) + 0.008 * (fbm3(v.x * 18, v.y * 18 + seed, v.z * 18) - 0.5); // ridges, fine grain
    let shade = 0.92 + 0.16 * (fbm3(v.x * 5 + seed, v.y * 5, v.z * 5) - 0.5);                       // regolith patches
    for (const k of cs) { const d = v.distanceTo(k.c) / k.r; if (d < 1.2) { if (d < 1) { r -= k.d * (1 - d * d); shade -= 0.08 * (1 - d); } else r += k.d * 0.7 * Math.sin((d - 1) / 0.2 * Math.PI); } } // bowl + sharp raised rim
    for (const k of bould) { const d = v.distanceTo(k.c) / k.r; if (d < 1) { r += k.r * 0.6 * Math.sqrt(1 - d * d); shade += 0.12 * (1 - d); } } // boulders, a little brighter
    shade *= 0.97 + 0.06 * hash3(i, seed, 7); // grain
    v.multiplyScalar(r).multiply(new THREE.Vector3(...shape)).multiplyScalar(radius);
    p.setXYZ(i, v.x, v.y, v.z);
    col[i * 3] = base.r * shade; col[i * 3 + 1] = base.g * shade; col[i * 3 + 2] = base.b * shade * 1.02;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0, flatShading: false });
  return new THREE.Mesh(geo, mat);
}

const tailVert = /* glsl */ `
  uniform float uTime, uLen, uSpread, uCurve, uSpeed, uSize; uniform vec3 uAway, uLag;
  attribute float aT, aS; attribute vec2 aR; varying float vA;
  void main(){
    float t = fract(aT + uTime * uSpeed * (0.6 + 0.8 * aS));
    vec3 a = normalize(uAway), s1 = normalize(cross(a, vec3(0.0, 0.0, 1.0))), s2 = cross(a, s1);
    vec3 p = a * (t * uLen) + uLag * (t * t * uCurve) + (s1 * aR.x + s2 * aR.y) * uSpread * (0.12 + t);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vA = pow(1.0 - t, 1.6) * smoothstep(0.0, 0.06, t);
    gl_PointSize = uSize * (0.5 + 1.5 * t) * 300.0 / -mv.z; gl_Position = projectionMatrix * mv;
  }`;
const tailFrag = /* glsl */ `uniform vec3 uCol; uniform float uI; varying float vA;
  void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 3.5) * vA * uI; if (a < 0.004) discard; gl_FragColor = vec4(uCol * a, 1.0); }`;

function tail(n: number, o: { away: THREE.Vector3; lag: THREE.Vector3; len: number; spread: number; curve: number; speed: number; size: number; col: number; I: number }) {
  const aT = new Float32Array(n), aS = new Float32Array(n), aR = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) { aT[i] = Math.random(); aS[i] = Math.random(); const g = Math.sqrt(-2 * Math.log(Math.max(1e-4, Math.random()))), th = Math.random() * Math.PI * 2; aR[i * 2] = g * Math.cos(th) * 0.5; aR[i * 2 + 1] = g * Math.sin(th) * 0.5; }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  geo.setAttribute('aT', new THREE.BufferAttribute(aT, 1)); geo.setAttribute('aS', new THREE.BufferAttribute(aS, 1)); geo.setAttribute('aR', new THREE.BufferAttribute(aR, 2));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), o.len);
  const mat = new THREE.ShaderMaterial({
    vertexShader: tailVert, fragmentShader: tailFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uLen: { value: o.len }, uSpread: { value: o.spread }, uCurve: { value: o.curve }, uSpeed: { value: o.speed }, uSize: { value: o.size }, uAway: { value: o.away }, uLag: { value: o.lag }, uCol: { value: new THREE.Color(o.col) }, uI: { value: o.I } },
  });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.userData.noFit = true;
  return { pts, mat };
}

/** A comet, close up. `away`: unit vector pointing away from the Sun (model space); `lag`: backwards along its orbit. */
export function cometModel(glow: THREE.Texture, away = new THREE.Vector3(0.82, -0.3, -0.48).normalize(), lag = new THREE.Vector3(-0.2, -0.75, 0.3).normalize()) {
  const g = new THREE.Group();
  const sunDir = away.clone().negate();
  // nucleus: two lobes, very dark (blacker than coal), a few km across
  const nuc = new THREE.Group(); g.add(nuc);
  const a = rock(0.0052, 3.1, [1.25, 0.9, 0.85], 12, 0x3a3a3c), b = rock(0.0038, 7.7, [1.1, 0.9, 0.95], 8, 0x3a3a3c);
  b.position.set(0.0057, 0.0019, 0.001); nuc.add(a, b);
  const sun = new THREE.DirectionalLight(0xfff1dc, 3.2); sun.position.copy(sunDir).multiplyScalar(0.5); sun.target = nuc; g.add(sun);
  g.add(new THREE.AmbientLight(0x8fb4d8, 0.08));
  // coma: gas glowing green (diatomic carbon), brightest on the sunward side
  const sp = (size: number, col: number, op: number, off = 0) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: col, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending })); s.scale.setScalar(size); s.position.copy(sunDir).multiplyScalar(off); s.userData.noFit = true; g.add(s); return s; };
  const coma = sp(0.26, 0x7dffb6, 0.48, 0.006), core = sp(0.09, 0xeafff4, 0.85, 0.003); sp(0.55, 0x4fe0a0, 0.12); sp(0.035, 0xffffff, 0.55, 0.004);
  // jets of gas and dust boiling off the day side
  const jets = tail(380, { away: sunDir.clone().add(new THREE.Vector3(0.2, 0.35, 0)).normalize(), lag: new THREE.Vector3(), len: 0.035, spread: 0.008, curve: 0, speed: 0.6, size: 0.0035, col: 0xdaffee, I: 0.5 });
  // ion tail: straight, blue (CO+ ions), streaming fast and exactly away from the Sun
  const ion = tail(4200, { away, lag: new THREE.Vector3(), len: 0.46, spread: 0.014, curve: 0, speed: 0.22, size: 0.0045, col: 0x5ea8ff, I: 0.8 });
  // dust tail: broader, curved, sunlight reflected off dust, drifting slowly
  const dust = tail(6000, { away, lag, len: 0.32, spread: 0.06, curve: 0.11, speed: 0.05, size: 0.007, col: 0xfff0d0, I: 0.42 });
  g.add(jets.pts, ion.pts, dust.pts);
  // the comet sits a little toward the Sun so its tails fit beside the card
  g.position.copy(sunDir).multiplyScalar(0.06);
  return {
    obj: g,
    tick(t: number) {
      for (const m of [jets.mat, ion.mat, dust.mat]) m.uniforms.uTime.value = t;
      nuc.rotation.y = t * 0.25; nuc.rotation.x = 0.4;
      coma.material.opacity = 0.3 + 0.03 * Math.sin(t * 1.3); core.material.opacity = 0.5 + 0.06 * Math.sin(t * 2.1 + 1);
    },
  };
}

/** A near-Earth asteroid, close up: rubble-pile rock, slowly tumbling, lit by the Sun from one side. */
export function asteroidModel(seed: number) {
  const g = new THREE.Group();
  const body = rock(0.055, seed, [1.35, 0.85, 0.8], 28, 0x6e6a65); g.add(body);
  // boulders resting on it
  for (let k = 0; k < 0; k++) {
    const b = rock(0.0035 + 0.004 * hash3(seed, k, 9), seed + k * 3.3, [1.2, 0.9, 1], 0, 0x6e645b);
    const d = new THREE.Vector3(hash3(seed, k, 6) - 0.5, hash3(seed, k, 7) - 0.5, hash3(seed, k, 8) - 0.5).normalize();
    // drop onto the surface: march in from outside until we hit the body (cheap: use the stretched radius)
    b.position.copy(d).multiply(new THREE.Vector3(1.35, 0.85, 0.8)).multiplyScalar(0.055 * 1.03); body.add(b);
  }
  const sun = new THREE.DirectionalLight(0xfff6ea, 5.2); sun.position.set(-0.7, 0.4, 0.35); sun.target = body; g.add(sun); // low sun: long, hard shadows show the relief
  const fill = new THREE.DirectionalLight(0x7fa6d8, 0.18); fill.position.set(0.6, -0.3, 0.2); fill.target = body; g.add(fill);
  g.add(new THREE.AmbientLight(0x9fb8d0, 0.03));
  return { obj: g, tick(t: number) { body.rotation.set(0.35 + t * 0.05, t * 0.18, 0.2); } };
}

const limbVert = /* glsl */ `varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying vec3 vP;
  void main(){ vUv = uv; vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const limbFrag = /* glsl */ `uniform sampler2D uMap; uniform vec3 uSun; uniform float uFadeX; uniform float uScroll; varying vec3 vN; varying vec3 vV; varying vec2 vUv; varying vec3 vP;
  void main(){
    vec3 N = normalize(vN); float l = max(dot(N, normalize(uSun)), 0.0);
    vec3 day = texture2D(uMap, vec2(fract(vUv.x + uScroll), vUv.y)).rgb; day = pow(day, vec3(1.15));
    float rim = pow(1.0 - max(dot(N, normalize(vV)), 0.0), 2.6);
    vec3 col = day * (0.04 + 1.05 * l) + vec3(0.32, 0.6, 1.0) * rim * (0.25 + 0.9 * l);
    float fade = smoothstep(uFadeX, uFadeX * 0.45, abs(vP.x)) * smoothstep(0.5, 0.82, vP.y);
    gl_FragColor = vec4(col * fade, fade);
  }`;
/** The curve of the Earth beneath an orbiting spacecraft (radius in model units), lit from `sun` (model space). */
export function earthLimb(map: THREE.Texture, radius: number, sun: THREE.Vector3, fadeX = 0.55) {
  const mat = new THREE.ShaderMaterial({ vertexShader: limbVert, fragmentShader: limbFrag, transparent: true, depthWrite: false, uniforms: { uMap: { value: map }, uSun: { value: new THREE.Vector3() }, uFadeX: { value: fadeX }, uScroll: { value: 0 } } });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 64), mat); mesh.scale.setScalar(radius); mesh.userData.noFit = true;
  const sunL = sun.clone().normalize(), v = new THREE.Vector3();
  const air = new THREE.Mesh(new THREE.SphereGeometry(1.018, 96, 48), new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.BackSide, blending: THREE.AdditiveBlending, uniforms: { uFadeX: { value: fadeX } },
    vertexShader: 'varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ vP = position; vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }',
    fragmentShader: 'uniform float uFadeX; varying vec3 vN; varying vec3 vV; varying vec3 vP; void main(){ float r = 1.0 - abs(dot(normalize(vN), normalize(vV))); float a = pow(r, 6.0) * 1.4 * smoothstep(uFadeX, uFadeX * 0.45, abs(vP.x)) * smoothstep(0.5, 0.82, vP.y); gl_FragColor = vec4(vec3(0.35, 0.65, 1.0) * a, 1.0); }',
  }));
  air.userData.noFit = true; mesh.add(air);
  return {
    obj: mesh,
    tick(dt: number, camera: THREE.Camera) {
      mat.uniforms.uScroll.value += dt * 0.004; // the ground slides by beneath you (7.7 km/s)
      mesh.updateWorldMatrix(true, false);
      v.copy(sunL).transformDirection(mesh.parent!.matrixWorld).transformDirection(camera.matrixWorldInverse);
      mat.uniforms.uSun.value.copy(v);
    },
  };
}
