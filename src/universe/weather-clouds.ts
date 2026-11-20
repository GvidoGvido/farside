// Clouds where the forecast says they are. For every direction you look, and for each layer (low, mid, high), the
// shader finds the point at that cloud's height along your line of sight, reads the forecast cover there from the
// 25-point grid around you (src/engine/weather.ts), and draws cloud texture of the right kind at that density,
// drifting with the real wind at that height. Lit by the Sun (dusk colours) or the Moon (by its phase), with the
// faint orange of town light from below, and a golden edge that traces them as objects you can tap.
import * as THREE from 'three';
import { RINGS_KM, BEARINGS, hourAt, lowBaseKm, type Forecast } from '../engine/weather';

const R = 57; // inside the landscape band (62) and the compass (60)

const FRAG = /* glsl */ `
  uniform sampler2D uGrid;           // 9 × 4: bearings (+ wrap) × rings; R,G,B = low, mid, high cover (0..1)
  uniform vec3 uH;                   // layer heights, km (low, mid, high)
  uniform vec2 uWindLow, uWindHigh;  // drift, km/s (east, north)
  uniform float uTime, uSunAlt, uMoonLit, uGold, uOpacity;
  uniform vec3 uSunDir, uMoonDir;
  varying vec3 vDir;

  float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
  float fbm(vec2 p){ float a = 0.5, s = 0.0; for (int k = 0; k < 5; k++){ s += a * vn(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }

  // forecast cover for a layer at ground distance s (km) along azimuth az (radians, from north)
  vec3 coverAt(float s, float az){
    float r = s <= 8.0 ? s / 8.0 : s <= 25.0 ? 1.0 + (s - 8.0) / 17.0 : s <= 60.0 ? 2.0 + (s - 25.0) / 35.0 : 3.0;
    float b = mod(az / 6.2831853 * 8.0, 8.0);
    return texture2D(uGrid, vec2((b + 0.5) / 9.0, (r + 0.5) / 4.0)).rgb;
  }

  // one layer: density 0..1 at this direction
  float layer(vec3 d, float alt, float az, float h, int kind, vec2 wind, out float edge){
    float s = h / max(tan(alt), 0.006);      // ground distance to where this ray meets the layer
    float cov = kind == 0 ? coverAt(s, az).r : kind == 1 ? coverAt(s, az).g : coverAt(s, az).b;
    vec2 p = vec2(sin(az), cos(az)) * min(s, 200.0) - wind * uTime;
    float n;
    if (kind == 0) n = fbm(p / 2.4) * 0.75 + fbm(p / 0.7) * 0.25;                    // heaped
    else if (kind == 1) n = fbm(vec2(p.x / 1.1, p.y / 0.55)) * 0.7 + vn(p * 1.6) * 0.3; // rippled
    else { vec2 w = normalize(wind + 1e-4); vec2 q = vec2(dot(p, w) / 9.0, dot(p, vec2(-w.y, w.x)) / 0.9); n = fbm(q); } // streaks along the wind
    float far = smoothstep(18.0, 70.0, s);
    float th = 1.0 - cov;
    float dens = smoothstep(th - 0.06, th + 0.24, n) * smoothstep(0.02, 0.12, cov);
    dens = mix(dens, cov * 0.9, far);                        // distant cloud reads as an even band, not texture
    dens *= kind == 2 ? 0.55 : 1.0;                         // ice clouds are thin
    dens *= smoothstep(0.0, 0.035, alt);                    // fade into the horizon haze
    edge = smoothstep(0.1, 0.2, dens) * (1.0 - smoothstep(0.2, 0.36, dens)) * (1.0 - far);
    return dens;
  }

  vec3 shade(vec3 d, float dens, int kind){
    float day = smoothstep(-6.0, 6.0, uSunAlt), twi = smoothstep(-14.0, -2.0, uSunAlt) * (1.0 - smoothstep(-1.0, 12.0, uSunAlt));
    float toSun = max(dot(d, uSunDir), 0.0), toMoon = max(dot(d, uMoonDir), 0.0);
    vec3 nightBase = vec3(0.06, 0.066, 0.08) + vec3(0.04, 0.028, 0.014) * (kind == 0 ? 1.0 : 0.35); // town light from below
    vec3 moon = vec3(0.55, 0.6, 0.68) * uMoonLit * (0.25 + 0.75 * pow(toMoon, 3.0)) * (uMoonDir.y > 0.0 ? 1.0 : 0.0);
    vec3 dayCol = mix(vec3(0.62, 0.66, 0.72), vec3(0.96, 0.97, 1.0), 1.0 - dens * 0.6);
    vec3 dusk = mix(vec3(0.42, 0.3, 0.38), vec3(1.0, 0.56, 0.3), pow(toSun, 3.0)) * (kind == 2 ? 1.25 : 1.0);
    vec3 c = mix(nightBase + moon * 0.6, dayCol, day);
    c = mix(c, dusk, twi * 0.85);
    return c * (0.75 + 0.25 * (1.0 - dens));               // denser cores a little darker
  }

  void main(){
    vec3 d = normalize(vDir);
    float alt = asin(clamp(d.y, -1.0, 1.0));
    if (alt < 0.0) discard;
    float az = atan(d.x, -d.z);
    float eL, eM, eH;
    float dH = layer(d, alt, az, uH.z, 2, uWindHigh, eH);
    float dM = layer(d, alt, az, uH.y, 1, uWindHigh, eM);
    float dL = layer(d, alt, az, uH.x, 0, uWindLow, eL);
    // back to front: high, mid, low
    dL = min(1.0, dL * 1.35); dM = min(1.0, dM * 1.2);   // low and mid decks are opaque where thick
    vec4 acc = vec4(shade(d, dH, 2), dH);
    vec4 m = vec4(shade(d, dM, 1), dM); acc = vec4(mix(acc.rgb * acc.a, m.rgb, m.a) / max(acc.a + m.a * (1.0 - acc.a), 1e-4), acc.a + m.a * (1.0 - acc.a));
    vec4 l = vec4(shade(d, dL, 0), dL); acc = vec4(mix(acc.rgb * acc.a, l.rgb, l.a) / max(acc.a + l.a * (1.0 - acc.a), 1e-4), acc.a + l.a * (1.0 - acc.a));
    float edge = max(eL, max(eM * 0.8, eH * 0.6));
    vec3 gold = vec3(1.0, 0.72, 0.32) * edge * uGold;
    gl_FragColor = vec4(acc.rgb + gold, clamp(acc.a * 0.96 + edge * uGold * 0.25, 0.0, 1.0) * uOpacity);
  }`;

export function weatherClouds() {
  const data = new Uint8Array(9 * 4 * 4);
  const grid = new THREE.DataTexture(data, 9, 4, THREE.RGBAFormat);
  grid.magFilter = grid.minFilter = THREE.LinearFilter; grid.wrapS = THREE.ClampToEdgeWrapping; grid.needsUpdate = true;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uGrid: { value: grid }, uH: { value: new THREE.Vector3(1.2, 3.0, 9.0) },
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
    (mat.uniforms.uH.value as THREE.Vector3).set(lowBaseKm(h) + 0.4, h.z700 / 1000, h.z300 / 1000);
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
    update(sunAlt: number, sunDir: THREE.Vector3, moonDir: THREE.Vector3, moonLit: number, opacity = 1) {
      mat.uniforms.uTime.value = (performance.now() - t0) / 1000;
      mat.uniforms.uSunAlt.value = sunAlt; mat.uniforms.uMoonLit.value = moonLit; mat.uniforms.uOpacity.value = opacity;
      mat.uniforms.uSunDir.value.copy(sunDir); mat.uniforms.uMoonDir.value.copy(moonDir);
    },
  };
}
