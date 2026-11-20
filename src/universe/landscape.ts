// The horizon: a quiet Nordic countryside at night, generated, not painted, and seen in real perspective.
//
// You stand on a gravel track between fields. Ploughed strips and stubble run off to a treeline; mist lies in the
// low ground; a line of pylons strides across the fields to the west, a guyed radio mast blinks red far to the
// east-southeast, and on the far ridge to the south-southwest two cooling towers breathe a slow plume of steam.
// Farm windows and the odd yard light glow warm; puddles in the ruts hold the sky.
//
// How it is drawn, cheaply and crisply at any zoom: four silhouette layers at fixed distances (160 m, 700 m,
// 2.6 km, 11 km) whose skyline heights are generated here once (8192 samples around the horizon, half-float);
// a flat ground in true perspective in front of them (each pixel finds where its ray meets the ground); and a few
// analytic objects (pylons and wires, the mast and its guy wires, the steam) placed in the same metric world.
// Distance haze, valley mist and moonlight come from the sky, the Moon and the Sun. Labels use the same skyline
// (`occludes`), so a star behind a tree is hidden like the star itself.
import * as THREE from 'three';

const EYE = 1.7; // m
export const LAYER_M = [160, 700, 2600, 11000] as const; // near → far
const N = 8192;
const R = 61; // drawn just inside the compass ring (60 is the ring; this sphere is centred on you so radius is cosmetic)
const DEG = Math.PI / 180;

// deterministic PRNG and periodic value noise, so the landscape is the same every visit and has no seam
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function noise1(seed: number) {
  const r = rng(seed), M = 1024, v = Array.from({ length: M }, r);
  return (x: number) => { const i = Math.floor(x), f = x - i, a = v[((i % M) + M) % M], b = v[(((i + 1) % M) + M) % M], t = f * f * (3 - 2 * f); return a + (b - a) * t; };
}
/** periodic in u ∈ [0,1): k features around the horizon */
const per = (f: (x: number) => number, u: number, k: number) => f(u * k) * (1 - u) + f(u * k + k) * u;
/** Height (m) of a spruce's outline at `dx` metres from its trunk: drooping tiers, ragged, narrowing to a spire. */
function spruce(dx: number, H: number, W: number, seed: number) {
  const tiers = Math.round(H / 1.6);
  for (let y = H; y > 0; y -= 0.05) {
    const t = (H - y) / H, tier = ((H - y) / (H / tiers)) % 1;
    const w = W * Math.pow(t, 0.85) * (0.62 + 0.38 * tier) * (0.85 + 0.3 * hash(Math.floor((H - y) / (H / tiers)) * 3.7 + seed));
    if (w >= dx || (dx < 0.18 && y < H * 0.97)) return y;
  }
  return 0;
}
/** Height (m) of a birch's outline: a thin trunk, then a loose, ragged crown of drooping twigs. */
function birch(dx: number, H: number, W: number, seed: number) {
  const c0 = H * 0.38;
  const rag = 0.78 + 0.22 * Math.sin(dx * 7.3 + seed) * Math.sin(dx * 2.9 + seed * 2.1);
  const k = dx / (W * rag);
  const crown = k < 1 ? c0 + (H - c0) * Math.pow(1 - k * k, 0.6) * (0.9 + 0.1 * Math.sin(dx * 13 + seed)) : 0;
  const trunk = dx < 0.16 ? c0 + 0.5 : 0;
  return Math.max(crown, trunk);
}
const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

/** Where things stand (azimuth, degrees from north through east). */
export const PLACES = { towers: 201, mast: 112, farm: 152, road: 196, loneTree: 214, birches: 88 } as const;
const MAST = { az: PLACES.mast, dist: 6200, h: 240 };
const PYLONS = { a: [-350, -760], b: [-860, 660], span: 265, h: 32 }; // east, north (m)

type Light = { az: number; elev: number; dist: number; kind: 0 | 1 | 2 | 3 }; // warm window · red beacon · cold yard light · sodium

/** Skyline elevations (radians) for the four layers, and the lights that sit on them. */
function generate() {
  const prof = new Float32Array(N * 4);
  const lights: Light[] = [];
  const n1 = noise1(7), n2 = noise1(19), n3 = noise1(31), n4 = noise1(43), n5 = noise1(59), n6 = noise1(71), n7 = noise1(83);
  const azOf = (i: number) => (i / N) * 360;
  const angDist = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
  const set = (L: number, i: number, hM: number) => { const e = Math.atan2(hM - EYE, LAYER_M[L]); if (e > prof[i * 4 + L]) prof[i * 4 + L] = e; };
  for (let i = 0; i < N; i++) for (let L = 0; L < 4; L++) prof[i * 4 + L] = Math.atan2(-EYE, LAYER_M[L]) - 1e-4;

  // metres along the arc at a layer, for tree spacing
  const along = (L: number, i: number) => (i / N) * 2 * Math.PI * LAYER_M[L];
  /** a stand of trees: spruce cones (and some rounded birch crowns), spacing `sp` m, heights around `h` m */
  const trees = (L: number, i: number, ground: number, h: number, sp: number, birch = 0) => {
    const x = along(L, i) / sp, k = Math.floor(x), f = x - k;
    for (const kk of [k - 1, k, k + 1]) {
      const c = kk + 0.5 + (hash(kk * 3.1 + L) - 0.5) * 0.6, th = h * (0.62 + 0.6 * hash(kk * 7.7 + L * 13));
      const w = (hash(kk * 1.3 + L) < birch ? 1.3 : 0.62) * (th / sp) * 0.22; // half-width in spacing units
      const dx = Math.abs(x - c);
      if (dx > w) continue;
      const isBirch = hash(kk * 1.3 + L) < birch;
      const shape = isBirch ? Math.sqrt(Math.max(0, 1 - (dx / w) ** 2)) * 0.45 + 0.55 * (1 - dx / w) : 1 - dx / w;
      // spruce: little branch steps along the flanks
      const jag = isBirch ? 0 : 0.07 * Math.sin((x - c) * 40) * (dx / w);
      set(L, i, ground + th * Math.max(0, shape + jag) * (isBirch ? 0.85 : 1));
    }
    void f;
  };

  for (let i = 0; i < N; i++) {
    const u = i / N, az = azOf(i);
    // L3 · 160 m: a lone spruce, a pair of birches, a hedge, round bales
    for (const [a, th, w, seed] of [[PLACES.loneTree, 21, 4.6, 1], [PLACES.loneTree + 3.1, 13, 3.2, 2], [PLACES.loneTree - 2.4, 9, 2.4, 3]] as const) {
      const dx = angDist(az, a) * DEG * 160; if (dx < w) set(0, i, spruce(dx, th, w, seed));
    }
    for (const [a, th, w, seed] of [[PLACES.birches, 15, 3.6, 4], [PLACES.birches + 1.9, 11, 2.7, 5], [PLACES.birches + 3.1, 8, 2.0, 6]] as const) {
      const dx = angDist(az, a) * DEG * 160; if (dx < w * 1.2) set(0, i, birch(dx, th, w, seed));
    }
    if (az > 318 && az < 346) set(0, i, 1.1 + 0.9 * per(n7, u, 2200) * (az > 322 && az < 342 ? 1 : 0.3));

    // L2 · 700 m: forest stands with clearings, a farm. Kept open to the west so the pylons stand against fields.
    {
      const ground = 3 * per(n1, u, 13);
      const openWest = az > 232 && az < 304;
      const forest = per(n6, u, 9) + 0.25 * per(n2, u, 31);
      if (!openWest && forest > 0.62 && angDist(az, PLACES.farm) > 5) trees(1, i, ground, 21, 5.5, 0.25);
      else if (!openWest && forest > 0.55) trees(1, i, ground, 12, 9, 0.6); // ragged edge: scattered trees
      // the farm: house, barn, silo
      const x = (((az - PLACES.farm + 540) % 360) - 180) * DEG * 700; // metres east of the farm centre along the arc
      if (Math.abs(x + 22) < 8) set(1, i, ground + 5.5 + (1 - Math.abs(x + 22) / 8) * 3.5);   // house, pitched roof
      if (Math.abs(x - 6) < 13) set(1, i, ground + 6.5 + (1 - Math.abs(x - 6) / 13) * 5.5);   // barn
      if (Math.abs(x - 27) < 2.2) set(1, i, ground + 16 + Math.sqrt(Math.max(0, 1 - (Math.abs(x - 27) / 2.2) ** 2)) * 1.8); // silo
      if (Math.abs(x + 40) < 4) trees(1, i, ground, 15, 6, 1); // yard trees
    }

    // L1 · 2.6 km: low hills, mostly wooded
    {
      const hill = 6 + 34 * Math.pow(per(n4, u, 11), 1.6) + 8 * per(n2, u, 41);
      set(2, i, hill);
      if (per(n5, u, 17) > 0.42) trees(2, i, hill, 22, 7, 0.15);
    }

    // L0 · 11 km: the far ridge, a fine forest fuzz on its crest, and two cooling towers
    {
      const ridge = 45 + 120 * Math.pow(per(n1, u, 6), 1.3) + 40 * per(n3, u, 23);
      set(3, i, ridge + 7 * per(n7, u, 3100) + (per(n6, u, 29) > 0.5 ? 10 : 0));
      for (const [a, s] of [[PLACES.towers, 1], [PLACES.towers + 2.6, 0.86]] as const) {
        const x = Math.abs((((az - a + 540) % 360) - 180) * DEG * 11000), H = 230 * s, top = 55 * s, base = 82 * s, waist = 47 * s;
        if (x < top) set(3, i, ridge * 0.5 + H);
        else if (x < base) { const y = 0.78 * H - (0.78 * H) * Math.sqrt(Math.max(0, ((x - waist) / (base - waist)))); set(3, i, ridge * 0.5 + Math.max(y, 0)); }
      }
    }
  }

  // lights, kept only where no nearer layer hides them
  const prof3 = (L: number, az: number) => prof[(Math.round((((az % 360) + 360) % 360) / 360 * N) % N) * 4 + L];
  const add = (L: number, az: number, hM: number, kind: Light["kind"], dist: number = LAYER_M[L]) => {
    const elev = Math.atan2(hM - EYE, dist);
    for (let k = 0; k < 4; k++) if (LAYER_M[k] < dist * 0.97 && prof3(k, az) > elev) return;
    lights.push({ az, elev, dist, kind });
  };
  // the farm: two windows, a yard light
  add(1, PLACES.farm - 1.55, 3.2, 0); add(1, PLACES.farm - 2.05, 3.0, 0); add(1, PLACES.farm + 0.35, 5.5, 2);
  // scattered farms along the foot of the hills, sodium glow of a village
  const r = rng(77);
  for (let k = 0; k < 26; k++) { const az = r() * 360; add(2, az, 3 + r() * 6, r() < 0.2 ? 2 : 0, 2400 + r() * 300); }
  for (let k = 0; k < 14; k++) add(3, 150 + r() * 120, 30 + r() * 25, 3, 10500);
  // the mast's beacons; the cooling towers' rim lights
  add(3, MAST.az, MAST.h, 1, MAST.dist); add(3, MAST.az, MAST.h * 0.62, 1, MAST.dist); add(3, MAST.az, MAST.h * 0.3, 1, MAST.dist);
  add(3, PLACES.towers, 230 * 1 + 70, 1); add(3, PLACES.towers + 2.6, 230 * 0.86 + 70, 1);
  return { prof, lights: lights.slice(0, 48) };
}

const FRAG = /* glsl */ `
  precision highp float;
  uniform sampler2D uProf;
  uniform float uDay, uTime, uMoonLit, uGlow, uFog, uSnow, uFrost;
  uniform vec3 uHaze, uMoonDir, uSunDir;
  uniform vec4 uLights[48];
  uniform int uNL;
  uniform vec4 uMast;   // az (rad), distance, height, unused
  uniform vec4 uPylon;  // A.east, A.north, B.east, B.north
  uniform vec2 uPylon2; // span, height
  uniform vec2 uTowers; // az (rad) of the two towers
  varying vec3 vDir;
  const float EYE = ${EYE.toFixed(2)};
  const vec4 DL = vec4(${LAYER_M.map((d) => d.toFixed(1)).join(', ')});
  const float PI = 3.14159265, TAU = 6.2831853;

  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 4; k++){ s += a * vn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
  float wrapA(float a){ return mod(a + PI, TAU) - PI; }

  vec3 silColour(){ return mix(vec3(0.016, 0.02, 0.028), vec3(0.11, 0.13, 0.11), uDay) + vec3(0.012, 0.015, 0.02) * uMoonLit * step(0.0, uMoonDir.y) * (1.0 - uDay); }
  float fogK(){ return mix(8000.0, 16000.0, uDay) / uFog; }

  // a silhouette at distance dist, with haze and the mist that pools at the foot of trees and hills
  vec3 layerColour(float dist, float alt, float mistAmt){
    float hg = EYE + dist * tan(alt);
    vec3 c = mix(silColour(), uHaze, 1.0 - exp(-dist / fogK()));
    float mist = exp(-max(hg, 0.0) / 11.0) * mistAmt * (1.0 - 0.6 * uDay);
    return mix(c, uHaze * 1.22 + 0.008, mist);
  }

  vec3 groundColour(vec2 p, float s, float m, vec3 d){
    // fields: a rotated patchwork of ploughed strips, stubble and pasture
    vec2 q = mat2(0.94, -0.34, 0.34, 0.94) * p;
    vec2 sz = vec2(230.0, 150.0);
    vec2 cell = floor(q / sz), inC = fract(q / sz);
    float hc = h21(cell);
    vec3 alb = hc < 0.38 ? vec3(0.17, 0.13, 0.10) : hc < 0.7 ? vec3(0.56, 0.49, 0.35) : vec3(0.25, 0.32, 0.19);
    float along = h21(cell + 3.1) > 0.5 ? q.x : q.y;
    float detail = 1.0 - smoothstep(0.25, 0.9, m / 1.7);
    float fur = 0.5 + 0.5 * sin(along * TAU / 1.7);
    alb *= mix(1.0, 0.72 + 0.56 * fur, detail * (hc < 0.7 ? 1.0 : 0.25));
    vec2 e = min(inC, 1.0 - inC) * sz;
    alb *= mix(0.5, 1.0, smoothstep(0.0, 3.0 + m, min(e.x, e.y)));          // ditches and field edges
    alb *= 0.78 + 0.44 * fbm(p / 95.0);
    // close by: tussocky grass
    float nearK = 1.0 - smoothstep(25.0, 140.0, s);
    float gk = 1.0 - smoothstep(0.05, 0.6, m);
    float gk3 = 1.0 - smoothstep(0.004, 0.05, m);
    // late-autumn grass: olive, straw and dead brown in clumps, blades close by
    vec3 grass = mix(vec3(0.2, 0.22, 0.14), vec3(0.34, 0.31, 0.2), smoothstep(0.35, 0.75, fbm(p / 3.5)));
    grass *= 0.62 + 0.45 * mix(0.5, vn(p * 2.3), gk) + 0.35 * mix(0.5, vn(p * 11.0), gk * gk) + 0.4 * mix(0.0, vn(p * 45.0) - 0.5, gk3);
    alb = mix(alb, grass, nearK * 0.85);
    // the gravel track you stand on, curving off to the south-southwest, two ruts with puddles in them
    vec2 rd = vec2(sin(${(PLACES.road * DEG).toFixed(4)}), cos(${(PLACES.road * DEG).toFixed(4)})), rp = vec2(rd.y, -rd.x);
    float ra = dot(p, rd), rc = dot(p, rp) + 2.6 - 26.0 * sin(ra / 320.0) * smoothstep(0.0, 260.0, ra);
    float road = (1.0 - smoothstep(1.6, 1.6 + m, abs(rc))) * smoothstep(-90.0, -60.0, ra);
    float rut = 1.0 - smoothstep(0.0, 0.22 + m, abs(abs(rc) - 0.8));
    float gk2 = 1.0 - smoothstep(0.01, 0.12, m);
    vec3 grav = vec3(0.36, 0.34, 0.31) * (0.8 + 0.22 * mix(0.5, vn(p * 4.0), detail) + 0.3 * mix(0.0, vn(p * 40.0) - 0.5, gk2)) * (1.0 - 0.32 * rut);
    // a grass strip down the middle of the track
    grav = mix(grav, vec3(0.2, 0.21, 0.15), (1.0 - smoothstep(0.18, 0.3 + m, abs(rc))) * 0.7);
    alb = mix(alb, grav, road);
    // frost greys the grass and stubble; snow covers the fields (ploughed ridges and the track show through thin snow)
    alb = mix(alb, vec3(0.5, 0.53, 0.56) * (0.85 + 0.15 * fur), uFrost * 0.45 * (1.0 - road));
    float snowK = uSnow * mix(1.0, smoothstep(0.35, 0.7, fur + 0.25 * fbm(p / 4.0)), (1.0 - uSnow) * detail);
    alb = mix(alb, vec3(0.86, 0.9, 0.95) * (0.9 + 0.1 * vn(p * 3.0)), snowK * (1.0 - 0.55 * road));
    // light: sky ambient, moonlight, daylight
    vec3 amb = mix(vec3(0.34, 0.40, 0.53), vec3(0.78, 0.82, 0.86), uDay);
    float moonUp = smoothstep(-0.02, 0.2, uMoonDir.y);
    amb += vec3(0.30, 0.34, 0.42) * uMoonLit * moonUp * (1.0 - uDay);
    vec3 c = alb * amb;
    // puddles: mirrors of the sky, and of the Moon
    float pud = smoothstep(0.58, 0.66, fbm(vec2(ra / 2.5, rc * 0.9))) * rut * road * (1.0 - smoothstep(60.0, 400.0, s));
    vec3 rd3 = vec3(d.x, -d.y, d.z);
    vec3 refl = uHaze * 1.35 + vec3(0.9, 0.92, 1.0) * pow(max(dot(rd3, uMoonDir), 0.0), 900.0) * uMoonLit * 2.0;
    c = mix(c, refl, pud * 0.85);
    // haze with distance, and mist lying on the fields
    c = mix(c, uHaze, 1.0 - exp(-s / fogK()));
    c = mix(c, uHaze * 1.22 + 0.008, smoothstep(180.0, 1800.0, s) * 0.42 * (1.0 - 0.6 * uDay));
    return c;
  }

  void main(){
    vec3 d = normalize(vDir);
    float pa = max(length(fwidth(d)), 1e-5);             // radians per pixel
    float alt = asin(clamp(d.y, -1.0, 1.0));
    float az = atan(d.x, -d.z);                          // 0 = north, east = +90°
    vec4 P = texture2D(uProf, vec2(fract(az / TAU), 0.5));
    float altC = alt - 0.5 * pa;                          // classify half a pixel low, then cover the skyline edge
    float s = EYE / tan(max(-altC, 1e-6));
    vec2 hor = vec2(sin(az), cos(az));                     // east, north
    vec2 gp = hor * min(s, 30000.0);
    vec2 fw = fwidth(gp); float m = max(fw.x, fw.y);       // metres per pixel on the ground

    // what this ray meets first: a layer, the ground, or nothing (sky)
    float hd = 1e7; vec3 col = vec3(0.0); float cov = 0.0;
    if (DL.x < s && altC < P.x) { hd = DL.x; col = layerColour(DL.x, alt, 0.15); }
    else if (DL.y < s && altC < P.y) { hd = DL.y; col = layerColour(DL.y, alt, 0.6); }
    else if (DL.z < s && altC < P.z) { hd = DL.z; col = layerColour(DL.z, alt, 0.75); }
    else if (DL.w < s && altC < P.w) { hd = DL.w; col = layerColour(DL.w, alt, 0.3); }
    else if (altC < 0.0) { hd = s; col = groundColour(gp, s, m, d); }
    if (hd < 1e6) cov = clamp((max(max(P.x, P.y), max(P.z, P.w)) - alt) / pa + 0.5, 0.0, 1.0);
    if (alt < 0.0) cov = 1.0;

    // pylons: lattice towers and sagging wires along a line across the western fields
    {
      vec2 A = uPylon.xy, B = uPylon.zw, AB = B - A;
      float den = hor.x * AB.y - hor.y * AB.x;
      if (abs(den) > 1e-4) {
        float t = (A.x * AB.y - A.y * AB.x) / den;          // horizontal distance along the ray to the line
        float v = (A.x * hor.y - A.y * hor.x) / den;        // where on the line (0..1)
        if (t > 0.0 && t < hd && v > -0.02 && v < 1.02) {
          float L = length(AB), uu = v * L, span = uPylon2.x, H = uPylon2.y;
          float y = EYE + t * tan(alt), mp = t * pa;          // height at the line; metres per pixel there
          float k = floor(uu / span + 0.5), dx = abs(uu - k * span);
          float a = 0.0;
          if (y > 0.0 && y < H) {
            float hw = mix(4.2, 0.7, y / H);
            float body = 1.0 - smoothstep(hw - mp, hw + mp, dx);
            float lat = max(1.0 - smoothstep(0.0, 0.12 + mp, abs(fract((y + dx) / 3.2) - 0.5) * 3.2 - 1.45),
                            1.0 - smoothstep(0.0, 0.12 + mp, abs(fract((y - dx) / 3.2) - 0.5) * 3.2 - 1.45));
            float rim = 1.0 - smoothstep(0.0, 0.18 + mp, abs(dx - hw));
            a = body * mix(max(lat, rim), 0.6, smoothstep(0.15, 0.5, mp));
          }
          for (int w = 0; w < 2; w++) {                       // crossarms
            float ay = H * (w == 0 ? 0.8 : 0.64);
            if (abs(y - ay) < 0.45 + mp && dx < 7.5 - float(w) * 1.2) a = max(a, 1.0);
          }
          float f = fract(uu / span + 0.5);
          if (v > 0.0 && v < 1.0) for (int w = 0; w < 2; w++) {  // wires, sagging between the arms
            float wy = H * (w == 0 ? 0.8 : 0.64) - 0.45 - 7.0 * 4.0 * f * (1.0 - f);
            a = max(a, 0.85 * (1.0 - smoothstep(0.0, 0.03 + mp * 0.9, abs(y - wy))));
          }
          if (a > 0.0) { col = mix(col, layerColour(t, alt, 0.0), a); cov = max(cov, a); hd = min(hd, t); }
        }
      }
    }
    // the radio mast and its guy wires
    {
      float dist = uMast.y, H = uMast.z;
      float x = wrapA(az - uMast.x) * cos(alt);
      float top = atan((H - EYE) / dist), base = atan(-EYE / dist);
      if (hd > dist && alt < top + 2.0 * pa && alt > base - pa && abs(x) < 0.05) {
        float hw = max(1.4 / dist, 0.45 * pa);
        float a = (1.0 - smoothstep(hw - 0.5 * pa, hw + 0.5 * pa, abs(x))) * step(alt, top);
        for (int g = 1; g <= 3; g++) {
          float gy = atan((H * float(g) / 3.2 - EYE) / dist), gx = (60.0 + 55.0 * float(g)) / dist;
          for (int sgn = -1; sgn <= 1; sgn += 2) {
            vec2 pA = vec2(0.0, gy), pB = vec2(gx * float(sgn), base), pp = vec2(x, alt);
            vec2 ba = pB - pA; float hh = clamp(dot(pp - pA, ba) / dot(ba, ba), 0.0, 1.0);
            a = max(a, 0.45 * (1.0 - smoothstep(0.0, pa, length(pp - pA - ba * hh))));
          }
        }
        if (a > 0.0) { col = mix(col, layerColour(dist, alt, 0.0), a); cov = max(cov, a); }
      }
    }

    // light pollution low over the horizon, warm; a little airglow
    vec3 add = vec3(0.0);
    if (hd > 1e6) add += (vec3(0.11, 0.075, 0.045) * uGlow * exp(-max(alt, 0.0) / 0.055)) * (1.0 - uDay);

    // steam from the cooling towers, drifting, lit from below by the plant
    if (hd > DL.w * 0.99 && alt > 0.0 && alt < 0.2) {
      for (int k = 0; k < 2; k++) {
        float ta = k == 0 ? uTowers.x : uTowers.y;
        float X = wrapA(az - ta) * cos(alt) * DL.w, Y = tan(alt) * DL.w;
        float y0 = (k == 0 ? 230.0 : 198.0) + 70.0;
        if (Y < y0 - 10.0) continue;
        float yy = Y - y0, xc = yy * 0.42, w = 38.0 + yy * 0.38;
        float n = fbm(vec2((X - xc) / 70.0 + float(k) * 9.0, yy / 85.0 - uTime * 0.06));
        float dens = smoothstep(0.3, 0.75, n) * exp(-pow((X - xc) / w, 2.0)) * smoothstep(-10.0, 60.0, yy) * (1.0 - smoothstep(350.0, 1100.0, yy));
        vec3 sc = uHaze * 1.5 + vec3(0.05, 0.03, 0.012) * (1.0 - smoothstep(0.0, 300.0, yy)) * (1.0 - uDay);
        col = mix(col, sc, dens * 0.6 * (1.0 - cov)); cov = max(cov, dens * 0.6);
      }
    }

    // lights: a sharp core where nothing nearer hides it, and a soft halo
    for (int k = 0; k < 48; k++) {
      if (k >= uNL) break;
      vec4 Lt = uLights[k];
      vec3 ld = vec3(cos(Lt.y) * sin(Lt.x), sin(Lt.y), -cos(Lt.y) * cos(Lt.x));
      float c = dot(d, ld); if (c < 0.99) continue;
      float ang = length(cross(d, ld));
      float kind = Lt.w;
      vec3 lc = kind < 0.5 ? vec3(1.0, 0.64, 0.3) : kind < 1.5 ? vec3(1.0, 0.14, 0.08) : kind < 2.5 ? vec3(0.85, 0.9, 1.0) : vec3(1.0, 0.66, 0.32);
      float I = kind > 0.5 && kind < 1.5 ? 0.12 + 0.88 * pow(0.5 + 0.5 * sin(uTime * 1.9 + Lt.x * 5.0), 4.0) : 1.0;
      I *= 1.0 - 0.85 * uDay;
      float vis = hd >= Lt.z * 0.97 ? 1.0 : 0.0;
      float core = (1.0 - smoothstep(0.35 * pa, 1.3 * pa, ang)) * vis;
      float halo = (exp(-ang / (4.0 * pa)) * 0.18 + exp(-ang / (22.0 * pa)) * 0.04) * (kind > 2.5 ? 1.6 : 1.0);
      add += lc * I * (core * 1.1 + halo);
    }
    // premultiplied: the scene covers what's behind it; glow and lights add on top
    gl_FragColor = vec4(col * cov + add, cov);
  }`;

export function landscape() {
  const { prof, lights } = generate();
  const half = new Uint16Array(prof.length);
  for (let i = 0; i < prof.length; i++) half[i] = THREE.DataUtils.toHalfFloat(prof[i]);
  const tex = new THREE.DataTexture(half, N, 1, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.magFilter = tex.minFilter = THREE.LinearFilter; tex.wrapS = THREE.RepeatWrapping; tex.needsUpdate = true;
  const L = lights.map((l) => new THREE.Vector4(l.az * DEG, l.elev, l.dist, l.kind));
  while (L.length < 48) L.push(new THREE.Vector4());
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uProf: { value: tex }, uDay: { value: 0 }, uTime: { value: 0 }, uMoonLit: { value: 0.5 }, uGlow: { value: 0.6 }, uFog: { value: 1 }, uSnow: { value: 0 }, uFrost: { value: 0 },
      uHaze: { value: new THREE.Color(0.08, 0.1, 0.13) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) }, uSunDir: { value: new THREE.Vector3(0, -1, 0) },
      uLights: { value: L }, uNL: { value: lights.length },
      uMast: { value: new THREE.Vector4(MAST.az * DEG, MAST.dist, MAST.h, 0) },
      uPylon: { value: new THREE.Vector4(PYLONS.a[0], PYLONS.a[1], PYLONS.b[0], PYLONS.b[1]) }, uPylon2: { value: new THREE.Vector2(PYLONS.span, PYLONS.h) },
      uTowers: { value: new THREE.Vector2(PLACES.towers * DEG, (PLACES.towers + 2.6) * DEG) },
    },
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: FRAG, transparent: true, premultipliedAlpha: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
  });
  // from 20° above the horizon (steam, skyline, glow) down to your feet
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 256, 96, 0, Math.PI * 2, Math.PI / 2 - 0.36, Math.PI / 2 + 0.36), mat);
  mesh.renderOrder = 10; // over the sky and the constellation figures (8–9): what's below the land is hidden mesh.frustumCulled = false;
  const group = new THREE.Group(); group.add(mesh); group.name = 'landscape';

  /** The skyline (radians above the horizon) at an azimuth (radians from north through east). */
  const skyline = (az: number) => {
    const i = Math.round((((az / (2 * Math.PI)) % 1) + 1) % 1 * N) % N;
    return Math.max(prof[i * 4], prof[i * 4 + 1], prof[i * 4 + 2], prof[i * 4 + 3]);
  };
  return {
    group,
    skyline,
    /** True if a direction in the horizon frame (y up, north −z) is behind the land. */
    occludes(d: THREE.Vector3) { return Math.asin(Math.max(-1, Math.min(1, d.y))) < skyline(Math.atan2(d.x, -d.z)); },
    /** sunAlt in degrees; sun and moon directions in the horizon frame; moonLit 0..1; glow = light pollution 0..1 */
    /** Ground from the weather: snow depth (m) and air temperature (°C). */
    setGround(snowDepthM: number, tempC: number) {
      mat.uniforms.uSnow.value = THREE.MathUtils.clamp(snowDepthM / 0.08, 0, 1);
      mat.uniforms.uFrost.value = THREE.MathUtils.clamp((1.5 - tempC) / 3, 0, 1);
    },
    update(sunAlt: number, t: number, o: { sun?: THREE.Vector3; moon?: THREE.Vector3; moonLit?: number; glow?: number } = {}) {
      const day = THREE.MathUtils.smoothstep(sunAlt, -10, 4), twi = THREE.MathUtils.smoothstep(sunAlt, -16, -4) * (1 - day);
      const u = mat.uniforms;
      u.uDay.value = day; u.uTime.value = t;
      if (o.sun) u.uSunDir.value.copy(o.sun);
      if (o.moon) u.uMoonDir.value.copy(o.moon);
      if (o.moonLit !== undefined) u.uMoonLit.value = o.moonLit;
      if (o.glow !== undefined) u.uGlow.value = o.glow;
      // the haze takes the colour of the sky near the horizon: deep blue-grey at night (brighter under a Moon),
      // dusky violet-amber in twilight, pale blue by day
      const moonUp = o.moon && o.moon.y > 0 ? (u.uMoonLit.value as number) * Math.min(1, o.moon.y * 4) : 0;
      const night = new THREE.Color(0.07 + 0.03 * moonUp, 0.085 + 0.04 * moonUp, 0.115 + 0.055 * moonUp);
      const dusk = new THREE.Color(0.26, 0.2, 0.22), noon = new THREE.Color(0.62, 0.69, 0.76);
      (u.uHaze.value as THREE.Color).copy(night).lerp(dusk, twi).lerp(noon, day);
    },
  };
}
