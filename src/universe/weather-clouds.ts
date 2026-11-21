// Clouds where the forecast says they are, as volumes. For every pixel the shader marches its line of sight through
// the low and mid cloud slabs (bases from the dew point and the 700 hPa height, depth from the instability), reading
// the forecast cover at each point from the 25-point grid around you (src/engine/weather.ts) and carving billowing
// cells out of a tiling Perlin-Worley noise volume, drifting with the real wind at that height. Each sample is lit by
// a short march toward the Sun or the Moon, so tops are bright and bases dark, with a silver lining against the light,
// sky light from above and the orange of town light on the bases at night. High ice cloud is a lit sheet; far away
// every layer becomes an even band to the horizon. A golden edge traces them as objects you can tap.
import * as THREE from 'three';
import { RINGS_KM, BEARINGS, hourAt, lowBaseKm, type Forecast } from '../engine/weather';

const R = 57; // inside the landscape band (61) and the compass (60)

const FRAG = /* glsl */ `
  uniform sampler2D uGrid;           // 9 × 4: bearings (+ wrap) × rings; R,G,B = low, mid, high cover (0..1)
  uniform highp sampler3D uNoise;    // 64³ tiling cloud noise: R = billows (Perlin-Worley), G = erosion detail
  uniform vec3 uH;                   // layer heights, km (low base, mid, high)
  uniform float uThick;              // low layer thickness, km (heaped cumulus are tall, stratus thin)
  uniform vec2 uWindLow, uWindHigh;  // drift, km/s (east, north)
  uniform float uTime, uSunAlt, uMoonLit, uGold, uOpacity, uGlow, uSteps;
  uniform vec3 uSunDir, uMoonDir;
  varying vec3 vDir;

  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 5; k++){ s += a * vn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }

  // forecast cover at a ground position (km east, km north)
  vec3 coverXY(vec2 q){
    float s = length(q), az = atan(q.x, q.y);
    float r = s <= 8.0 ? s / 8.0 : s <= 25.0 ? 1.0 + (s - 8.0) / 17.0 : s <= 60.0 ? 2.0 + (s - 25.0) / 35.0 : 3.0;
    float b = mod(az / 6.2831853 * 8.0, 8.0);
    return texture2D(uGrid, vec2((b + 0.5) / 9.0, (r + 0.5) / 4.0)).rgb;
  }

  // ---- the light: the Sun by day and at dusk, the Moon (by its phase) at night
  vec3 lightDir(){ return uSunAlt > -4.0 ? uSunDir : uMoonDir; }
  vec3 lightCol(){
    float sunUp = smoothstep(-4.0, 2.0, uSunAlt);
    vec3 sun = mix(vec3(1.0, 0.42, 0.16), vec3(1.0, 0.95, 0.88), smoothstep(0.0, 18.0, uSunAlt)) * 1.25;
    vec3 moon = vec3(0.42, 0.48, 0.6) * 0.42 * uMoonLit * smoothstep(-0.05, 0.15, uMoonDir.y);
    return mix(moon, sun, sunUp);
  }
  float hg(float c, float g){ float g2 = g * g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }

  // ---- low cloud as a volume: billowing cells with flat bases, eroded edges, coverage from the forecast
  // cloud fields: cells gather into clumps and streets with clear lanes between, at the scale of the weather
  float clump(vec2 q){ return smoothstep(0.28, 0.72, fbm(q / 11.0 + 3.7)); }
  float lowDensity(vec3 p, float cov, float lod){  // p in km: x east, y up, z north; lod 0 near → 1 far
    float hf = clamp((p.y - uH.x) / uThick, 0.0, 1.0);
    vec3 q = p - vec3(uWindLow.x, 0.0, uWindLow.y) * uTime;
    float c = cov * mix(0.55, 1.3, clump(q.xz));
    float prof = smoothstep(0.0, 0.1, hf) * smoothstep(1.0, 0.4 + 0.4 * c, hf);   // flat base, rounded tops
    float n = mix(texture(uNoise, vec3(q.x, q.y * 1.5, q.z) / 5.5 + vec3(0.0, 0.0, uTime * 0.001)).r, 0.55, lod * 0.85);
    float d = (n * prof - (1.0 - c * 0.9)) / max(c, 0.08);
    if (lod < 0.7) d -= texture(uNoise, q / 1.1 + vec3(0.3, uTime * 0.003, 0.0)).g * 0.3 * (1.0 - lod) * (1.0 - clamp(d * 3.0, 0.0, 1.0));
    return clamp(d, 0.0, 1.0);
  }
  float midDensity(vec3 p, float cov, float lod){   // altocumulus: a thin sheet of rounded cells in rafts
    float hf = clamp((p.y - uH.y) / 0.45, 0.0, 1.0);
    vec3 q = p - vec3(uWindHigh.x, 0.0, uWindHigh.y) * uTime;
    float c = cov * mix(0.4, 1.4, clump(q.xz * 0.7 + 9.0));
    float n = mix(texture(uNoise, vec3(q.x / 2.6, q.y * 1.5, q.z / 1.9)).r, 0.5, lod * 0.85);
    float d = (n * smoothstep(0.0, 0.3, hf) * smoothstep(1.0, 0.5, hf) - (1.0 - c * 0.85)) / max(c, 0.08);
    if (lod < 0.7) d -= texture(uNoise, q / 0.6).g * 0.28 * (1.0 - lod);
    return clamp(d, 0.0, 1.0);
  }

  // marches one slab; returns premultiplied colour and alpha, and how much of it is silhouette edge
  vec4 march(vec3 d, int kind, float jit, out float edge){
    edge = 0.0;
    float base = kind == 0 ? uH.x : uH.y, top = kind == 0 ? uH.x + uThick : uH.y + 0.45;
    float t0 = base / d.y, t1 = top / d.y;
    float maxT = (kind == 0 ? 55.0 : 40.0) / max(length(d.xz), 1e-3);
    t1 = min(t1, maxT); if (t0 >= t1) return vec4(0.0);
    int N = kind == 0 ? int(uSteps) : int(uSteps * 0.4);
    float dt = (t1 - t0) / float(N), t = t0 + dt * jit;
    vec3 L = lightDir(), lc = lightCol();
    float cosA = dot(d, L), phase = mix(hg(cosA, 0.55), hg(cosA, -0.2), 0.35) * 6.0 + 0.35;
    float day = smoothstep(-6.0, 6.0, uSunAlt);
    vec3 skyAmb = mix(vec3(0.03, 0.036, 0.05), vec3(0.52, 0.58, 0.68), day);
    vec3 town = vec3(0.12, 0.075, 0.04) * uGlow * (1.0 - day);   // sodium light from below, on the bases
    float sigma = kind == 0 ? 9.0 : 6.0;
    vec3 acc = vec3(0.0); float T = 1.0;
    vec3 dk = vec3(d.x, d.y, -d.z);                              // to km frame: z north
    vec3 Lk = vec3(L.x, L.y, -L.z);
    for (int i = 0; i < 48; i++){
      if (i >= N || T < 0.02) break;
      vec3 p = dk * t;
      vec3 cov3 = coverXY(p.xz);
      float cov = kind == 0 ? cov3.r : cov3.g;
      float lod = smoothstep(6.0, 34.0, length(p.xz));               // distant cells blur to their mean: no moiré
      float dens = cov < 0.03 ? 0.0 : kind == 0 ? lowDensity(p, cov, lod) : midDensity(p, cov, lod);
      if (dens > 0.004){
        // light: a short march toward the Sun or Moon (self-shadowing gives the clouds their volume)
        float od = 0.0;
        for (int j = 1; j <= 4; j++){ vec3 lp = p + Lk * (float(j * j) * 0.07); od += (kind == 0 ? lowDensity(lp, cov, lod) : midDensity(lp, cov, lod)) * float(j) * 0.07 * 2.0; }
        float tr = exp(-od * sigma * 0.55), powder = 1.0 - exp(-dens * sigma * 0.6);
        float hf = kind == 0 ? clamp((p.y - uH.x) / uThick, 0.0, 1.0) : 0.6;
        vec3 S = lc * tr * phase * mix(1.0, powder * 2.0, 0.5) + skyAmb * (0.35 + 0.65 * hf) + town * (1.0 - hf) * 1.6;
        float a = 1.0 - exp(-dens * sigma * dt);
        acc += T * a * S; T *= 1.0 - a;
      }
      t += dt;
    }
    float alpha = 1.0 - T;
    edge = smoothstep(0.06, 0.25, alpha) * (1.0 - smoothstep(0.35, 0.75, alpha));
    return vec4(acc, alpha);
  }

  // high ice cloud (and every layer at great distance): a lit texture on a plane
  float sheet(vec3 d, float alt, float h, int kind, vec2 wind){
    float s = h / max(tan(alt), 0.006);
    float az = atan(d.x, -d.z);
    vec2 g = vec2(sin(az), cos(az)) * s;
    vec3 c3 = coverXY(g);
    float cov = kind == 0 ? c3.r : kind == 1 ? c3.g : c3.b;
    vec2 p = vec2(sin(az), cos(az)) * min(s, 200.0) - wind * uTime;
    float n;
    if (kind == 2) { vec2 w = normalize(wind + 1e-4); vec2 q = vec2(dot(p, w) / 9.0, dot(p, vec2(-w.y, w.x)) / 0.9); n = fbm(q) * 0.8 + fbm(q * 3.1) * 0.2; }
    else n = fbm(p / 2.4);
    float th = 1.0 - cov;
    float dens = smoothstep(th - 0.06, th + 0.3, n) * smoothstep(0.02, 0.12, cov);
    dens = mix(dens, cov * 0.9, smoothstep(40.0, 140.0, s));
    return dens * (kind == 2 ? 0.5 : 1.0);
  }
  vec3 sheetShade(vec3 d, float dens){
    float day = smoothstep(-6.0, 6.0, uSunAlt), twi = smoothstep(-14.0, -2.0, uSunAlt) * (1.0 - smoothstep(-1.0, 12.0, uSunAlt));
    float toSun = max(dot(d, uSunDir), 0.0), toMoon = max(dot(d, uMoonDir), 0.0);
    vec3 night = vec3(0.045, 0.05, 0.065) + vec3(0.05, 0.032, 0.016) * uGlow + vec3(0.5, 0.55, 0.65) * uMoonLit * 0.35 * (0.3 + 0.7 * pow(toMoon, 4.0)) * step(0.0, uMoonDir.y);
    vec3 dayCol = vec3(0.92, 0.94, 0.98);
    vec3 dusk = mix(vec3(0.55, 0.34, 0.4), vec3(1.0, 0.62, 0.32), pow(toSun, 3.0));
    return mix(mix(night, dayCol, day), dusk, twi * 0.9);
  }

  void main(){
    vec3 d = normalize(vDir);
    float alt = asin(clamp(d.y, -1.0, 1.0));
    if (alt < 0.0) discard;
    float jit = h21(gl_FragCoord.xy);
    // back to front: high sheet, mid volume, low volume
    float dH = sheet(d, alt, uH.z, 2, uWindHigh);
    vec4 acc = vec4(sheetShade(d, dH) * dH, dH);
    float eM, eL;
    vec4 m = march(d, 1, jit, eM);
    acc = m + acc * (1.0 - m.a);
    vec4 l = march(d, 0, jit, eL);
    acc = l + acc * (1.0 - l.a);
    // beyond the marched range, the decks continue as an even band to the horizon
    float far = smoothstep(0.32, 0.06, alt);
    float bandL = sheet(d, alt, uH.x, 0, uWindLow) * far;
    vec3 bandCol = sheetShade(d, bandL) * 0.7;
    acc = acc + vec4(bandCol * bandL, bandL) * 0.6 * (1.0 - acc.a) * smoothstep(0.1, 0.02, alt);
    acc *= smoothstep(0.0, 0.025, alt);
    float edge = max(eL, eM * 0.7);
    vec3 gold = vec3(1.0, 0.72, 0.32) * edge * uGold * 0.22;
    vec3 rgb = acc.a > 1e-4 ? acc.rgb / acc.a : vec3(0.0);
    gl_FragColor = vec4(rgb + gold, clamp(acc.a + edge * uGold * 0.04, 0.0, 1.0) * uOpacity);
  }`;

/** A 64³ tiling noise volume: R = Perlin-Worley billows, G = high-frequency Worley for eroding the edges. */
function cloudNoise(N = 64) {
  const data = new Uint8Array(N * N * N * 4);
  const rnd = (i: number) => { let x = Math.imul(i ^ 0x9e3779b9, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16; return (x >>> 0) / 4294967296; };
  // tiling Worley: feature points per cell on a periodic grid
  const worley = (cells: number, seed: number) => {
    const pts = new Float32Array(cells * cells * cells * 3);
    for (let i = 0; i < cells ** 3; i++) for (let k = 0; k < 3; k++) pts[i * 3 + k] = rnd(i * 3 + k + seed * 7919);
    return (x: number, y: number, z: number) => {
      const fx = x * cells, fy = y * cells, fz = z * cells, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      let best = 9;
      for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
        const cx = ix + a, cy = iy + b, cz = iz + c, w = (((cx % cells) + cells) % cells) + ((((cy % cells) + cells) % cells) + (((cz % cells) + cells) % cells) * cells) * cells;
        const dx = cx + pts[w * 3] - fx, dy = cy + pts[w * 3 + 1] - fy, dz = cz + pts[w * 3 + 2] - fz, dd = dx * dx + dy * dy + dz * dz;
        if (dd < best) best = dd;
      }
      return 1 - Math.min(1, Math.sqrt(best));
    };
  };
  // tiling value noise for the Perlin-ish part
  const lat = (p: number, seed: number) => { const v = new Float32Array(p ** 3); for (let i = 0; i < v.length; i++) v[i] = rnd(i + seed * 104729); return v; };
  const vnoise = (p: number, seed: number) => {
    const v = lat(p, seed), at = (x: number, y: number, z: number) => v[(((x % p) + p) % p) + ((((y % p) + p) % p) + (((z % p) + p) % p) * p) * p];
    return (x: number, y: number, z: number) => {
      const fx = x * p, fy = y * p, fz = z * p, ix = Math.floor(fx), iy = Math.floor(fy), iz = Math.floor(fz);
      const s = (t: number) => t * t * (3 - 2 * t), u = s(fx - ix), w = s(fy - iy), q = s(fz - iz);
      const l = (a: number, b: number, t: number) => a + (b - a) * t;
      return l(l(l(at(ix, iy, iz), at(ix + 1, iy, iz), u), l(at(ix, iy + 1, iz), at(ix + 1, iy + 1, iz), u), w),
        l(l(at(ix, iy, iz + 1), at(ix + 1, iy, iz + 1), u), l(at(ix, iy + 1, iz + 1), at(ix + 1, iy + 1, iz + 1), u), w), q);
    };
  };
  const w1 = worley(4, 1), w2 = worley(8, 2), w3 = worley(16, 3), d1 = worley(12, 4), d2 = worley(24, 5);
  const v1 = vnoise(4, 6), v2 = vnoise(8, 7), v3 = vnoise(16, 8);
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, w = z / N;
    const wf = w1(u, v, w) * 0.625 + w2(u, v, w) * 0.25 + w3(u, v, w) * 0.125;
    const pf = v1(u, v, w) * 0.55 + v2(u, v, w) * 0.3 + v3(u, v, w) * 0.15;
    const pw = Math.min(1, Math.max(0, (pf - (1 - wf)) / Math.max(1e-3, wf) * 0.5 + wf * 0.55)); // Perlin remapped by Worley
    const det = d1(u, v, w) * 0.65 + d2(u, v, w) * 0.35;
    const o = (x + (y + z * N) * N) * 4;
    data[o] = Math.round(pw * 255); data[o + 1] = Math.round(det * 255); data[o + 2] = 0; data[o + 3] = 255;
  }
  const tex = new THREE.Data3DTexture(data, N, N, N);
  tex.format = THREE.RGBAFormat; tex.wrapS = tex.wrapT = tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.unpackAlignment = 1; tex.needsUpdate = true;
  return tex;
}

export function weatherClouds() {
  const data = new Uint8Array(9 * 4 * 4);
  const grid = new THREE.DataTexture(data, 9, 4, THREE.RGBAFormat);
  grid.magFilter = grid.minFilter = THREE.LinearFilter; grid.wrapS = THREE.ClampToEdgeWrapping; grid.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uGrid: { value: grid }, uNoise: { value: cloudNoise() }, uH: { value: new THREE.Vector3(1.2, 3.0, 9.0) }, uThick: { value: 0.9 }, uGlow: { value: 0.6 }, uSteps: { value: /Android|iPhone|iPad/i.test(navigator.userAgent) ? 22 : 40 },
      uWindLow: { value: new THREE.Vector2() }, uWindHigh: { value: new THREE.Vector2() },
      uTime: { value: 0 }, uSunAlt: { value: -30 }, uMoonLit: { value: 0.5 }, uGold: { value: 0.4 }, uOpacity: { value: 1 },
      uSunDir: { value: new THREE.Vector3(0, -1, 0) }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    },
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: false, side: THREE.BackSide,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(R, 96, 48, 0, Math.PI * 2, 0, Math.PI / 2 + 0.05), mat);
  mesh.renderOrder = 5; mesh.frustumCulled = false; mesh.name = 'weather-clouds';
  let fc: Forecast | null = null;
  const t0 = performance.now();

  /** Blends the forecast grid for this moment into the texture, and sets heights and winds. */
  function setTime(date: Date) {
    if (!fc) return;
    const { i, k } = hourAt(fc, date);
    const at = (p: number) => { const a = fc!.hours[p][i], b = fc!.hours[p][Math.min(i + 1, fc!.hours[p].length - 1)]; return { low: a.low + (b.low - a.low) * k, mid: a.mid + (b.mid - a.mid) * k, high: a.high + (b.high - a.high) * k }; };
    const centre = at(0);
    for (let ring = 0; ring < RINGS_KM.length; ring++) for (let col = 0; col < 9; col++) {
      const b = col % 8, p = ring === 0 ? 0 : 1 + (ring - 1) * BEARINGS.length + b;
      const c = ring === 0 ? centre : at(p), o = (ring * 9 + col) * 4;
      data[o] = Math.round(c.low * 2.55); data[o + 1] = Math.round(c.mid * 2.55); data[o + 2] = Math.round(c.high * 2.55); data[o + 3] = 255;
    }
    grid.needsUpdate = true;
    const h = fc.hours[0][i];
    (mat.uniforms.uH.value as THREE.Vector3).set(lowBaseKm(h) + 0.2, h.z700 / 1000, h.z300 / 1000);
    // how tall the low clouds grow: heaped cumulus with instability, thin decks of stratus when it is stable
    mat.uniforms.uThick.value = THREE.MathUtils.clamp(0.45 + h.cape / 900, 0.45, 2.2) * (h.low >= 80 ? 0.7 : 1);
    // wind "from" direction → drift toward the opposite way, east/north components in km/s
    const drift = (w: { kmh: number; from: number }) => { const to = ((w.from + 180) * Math.PI) / 180, v = w.kmh / 3600; return new THREE.Vector2(Math.sin(to) * v, Math.cos(to) * v); };
    mat.uniforms.uWindLow.value.copy(drift(h.wind850));
    mat.uniforms.uWindHigh.value.copy(drift(h.wind500));
  }

  return {
    mesh, mat,
    get forecast() { return fc; },
    setForecast(f: Forecast | null, date: Date) { fc = f; mesh.visible = !!f; setTime(date); },
    setTime,
    /** sunAlt in degrees; sun/moon directions in this group's (horizon) frame; moonLit = lit fraction 0..1 */
    update(sunAlt: number, sunDir: THREE.Vector3, moonDir: THREE.Vector3, moonLit: number, opacity = 1, glow = 0.6) {
      mat.uniforms.uGlow.value = glow;
      mat.uniforms.uTime.value = (performance.now() - t0) / 1000;
      mat.uniforms.uSunAlt.value = sunAlt; mat.uniforms.uMoonLit.value = moonLit; mat.uniforms.uOpacity.value = opacity;
      mat.uniforms.uSunDir.value.copy(sunDir); mat.uniforms.uMoonDir.value.copy(moonDir);
    },
  };
}
