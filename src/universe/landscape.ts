// The horizon: a quiet Nordic countryside at dusk, generated, not painted. A hazy far ridge, low mist over the fields,
// a pine treeline, power lines on lattice pylons, a lone barn with a warm window, and far off a tall radio mast with a
// slow red beacon. The silhouette takes its colour from the sky (near-black at night, dark green-grey by day), the mist
// from the horizon glow. Hidden in AR, where the real horizon is in the camera image.
import * as THREE from 'three';

const R = 62;            // radius of the band, just behind the compass ring (60)
const Y0 = -34, Y1 = 14; // band covers y in [Y0, Y1] (about −29° to +13° at this radius): the land runs to your feet
const W = 8192, H = 1400;
const PX = H / (Y1 - Y0); // canvas pixels per world unit

// small deterministic PRNG and value noise, so the landscape is the same every visit
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function noise1(seed: number) {
  const r = rng(seed), N = 512, v = Array.from({ length: N }, r);
  return (x: number) => { const i = Math.floor(x), f = x - i, a = v[((i % N) + N) % N], b = v[(((i + 1) % N) + N) % N], t = f * f * (3 - 2 * f); return a + (b - a) * t; };
}

export const MAST_U = 0.312; // where the radio mast stands (fraction of the way round)

function paint(): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const row = (y: number) => (Y1 - y) * PX;
  const n1 = noise1(7), n2 = noise1(19), n3 = noise1(31);
  // periodic sampling (u in 0..1 wraps): blend the two ends so there's no seam
  const per = (f: (x: number) => number, u: number, k: number) => f(u * k) * (1 - u) + f(u * k + k) * u;

  // 1. far ridge: soft hills ~1–2.5°, grey-green = "far" (G channel ~0.45), with a lighter haze along its crest
  g.fillStyle = 'rgb(0,115,0)';
  g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W; x += 4) { const u = x / W; const y = 0.9 + 1.6 * per(n1, u, 9) + 0.5 * per(n2, u, 37); g.lineTo(x, row(y)); }
  g.lineTo(W, H); g.closePath(); g.fill();

  // 2. low mist lying over the fields between ridge and treeline (white = mist, alpha = density)
  const mist = g.createLinearGradient(0, row(1.4), 0, row(-0.2));
  mist.addColorStop(0, 'rgba(255,255,255,0)'); mist.addColorStop(0.55, 'rgba(255,255,255,0.55)'); mist.addColorStop(1, 'rgba(255,255,255,0.15)');
  g.fillStyle = mist; g.fillRect(0, row(1.4), W, row(-0.2) - row(1.4));

  // 3. near ground + pine treeline (G ~0.03 = near, almost black)
  g.fillStyle = 'rgb(0,8,0)';
  const ground = (u: number) => -0.35 + 0.7 * per(n3, u, 14);
  g.beginPath(); g.moveTo(0, H);
  for (let x = 0; x <= W; x += 4) g.lineTo(x, row(ground(x / W)));
  g.lineTo(W, H); g.closePath(); g.fill();
  const r = rng(101);
  const forest = (u: number) => per(n2, u, 6) > 0.42; // stands of forest with open fields between
  for (let x = 0; x < W; x += 3 + r() * 9) {
    const u = x / W;
    if (!forest(u) || Math.abs(u - MAST_U) < 0.012) continue;
    const base = ground(u), h = (1.3 + r() * 2.4) * (0.75 + 0.5 * per(n1, u, 23)), w = h * (0.22 + r() * 0.08);
    // spruce: stacked tiers, narrowing upward
    const tiers = 6 + Math.floor(r() * 4);
    for (let k = 0; k < tiers; k++) {
      const t0 = k / tiers, t1 = (k + 1.6) / tiers, half = (w * PX) * (1 - t0) * 0.9;
      g.beginPath();
      g.moveTo(x - half, row(base + h * t0)); g.lineTo(x, row(base + Math.min(1, t1) * h)); g.lineTo(x + half, row(base + h * t0)); g.closePath(); g.fill();
    }
    g.fillRect(x - 1, row(base + h * 0.12), 2, row(base) - row(base + h * 0.12));
  }

  // 3b. fields at night: mist lying on them near the horizon, thinning toward your feet
  const fieldMist = g.createLinearGradient(0, row(-0.4), 0, row(-14));
  fieldMist.addColorStop(0, 'rgba(255,255,255,0.32)'); fieldMist.addColorStop(0.35, 'rgba(255,255,255,0.12)'); fieldMist.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = fieldMist; g.fillRect(0, row(-0.4), W, row(-14) - row(-0.4));
  // 3c. farm lights: a few warm points along the foot of the far ridge
  { const rl = rng(77); g.fillStyle = 'rgb(255,150,60)';
    for (let k = 0; k < 40; k++) { const u = rl(); if (forest(u)) continue; const x = u * W, y = row(0.45 + 0.4 * rl()); g.fillRect(x, y, 5 + rl() * 3, 4); } }

  // 4. power line: lattice pylons across an open stretch, sagging wires between their arms
  g.strokeStyle = 'rgb(0,10,0)'; g.lineWidth = 1.6;
  const tops: [number, number][] = [];
  for (let u = 0.52; u < 0.74; u += 0.031) {
    const x = u * W, base = ground(u), h = 3.6;
    const yb = row(base), yt = row(base + h), wb = 12, wt = 3;
    g.beginPath(); g.moveTo(x - wb, yb); g.lineTo(x - wt, yt); g.moveTo(x + wb, yb); g.lineTo(x + wt, yt);
    for (let k = 1; k < 6; k++) { const yy = yb + (yt - yb) * (k / 6), ww = wb + (wt - wb) * (k / 6); g.moveTo(x - ww, yy); g.lineTo(x + ww * 0.9, yy - (yt - yb) / 12); }
    g.moveTo(x - 16, row(base + h * 0.86)); g.lineTo(x + 16, row(base + h * 0.86)); g.stroke();
    tops.push([x, row(base + h * 0.86)]);
  }
  g.lineWidth = 1;
  for (let k = 0; k + 1 < tops.length; k++) for (const dx of [-15, 15]) {
    const [x0, y0] = tops[k], [x1, y1] = tops[k + 1];
    g.beginPath(); g.moveTo(x0 + dx, y0); g.quadraticCurveTo((x0 + x1) / 2 + dx, (y0 + y1) / 2 + 10, x1 + dx, y1); g.stroke();
  }

  // 5. the radio mast: tall, thin, guyed
  { const x = MAST_U * W, base = ground(MAST_U), h = 10.5, yb = row(base), yt = row(base + h);
    g.lineWidth = 2.2; g.beginPath(); g.moveTo(x, yb); g.lineTo(x, yt); g.stroke();
    g.lineWidth = 0.8; g.beginPath();
    for (let k = 1; k < 4; k++) { const yy = yb + (yt - yb) * (k / 4); g.moveTo(x, yy); g.lineTo(x - 70 * (k / 4) - 20, yb); g.moveTo(x, yy); g.lineTo(x + 70 * (k / 4) + 20, yb); }
    g.stroke(); }

  // 6. a lone barn on a rise, one warm window (warm = emissive in the shader)
  { const u = 0.87, x = u * W, base = ground(u) + 0.05, yb = row(base);
    g.fillStyle = 'rgb(0,8,0)';
    g.beginPath(); g.moveTo(x - 34, yb); g.lineTo(x - 34, row(base + 0.9)); g.lineTo(x, row(base + 1.55)); g.lineTo(x + 34, row(base + 0.9)); g.lineTo(x + 34, yb); g.closePath(); g.fill();
    g.fillStyle = 'rgb(255,150,60)'; g.fillRect(x + 10, row(base + 0.62), 8, 8); }
  return c;
}

export function landscape() {
  const tex = new THREE.CanvasTexture(paint());
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8; tex.wrapS = THREE.RepeatWrapping;
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: tex }, uDay: { value: 0 }, uHaze: { value: new THREE.Color(0.05, 0.07, 0.1) } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `uniform sampler2D uMap; uniform float uDay; uniform vec3 uHaze; varying vec2 vUv;
      void main(){
        vec4 t = texture2D(uMap, vUv);
        if (t.a < 0.01) discard;
        vec3 night = vec3(0.010, 0.013, 0.019), day = vec3(0.07, 0.09, 0.085);
        vec3 sil = mix(night, day, uDay);
        bool mist = t.r > 0.8 && t.g > 0.8 && t.b > 0.8;
        bool warm = t.r > 0.7 && t.b < 0.4 && !mist;
        vec3 col;
        float a = t.a;
        if (warm) { col = vec3(1.0, 0.62, 0.28) * (1.4 - uDay); }
        else if (mist) { col = uHaze * 1.6 + vec3(0.03, 0.035, 0.045); a *= 0.7; }
        else { float far = smoothstep(0.05, 0.45, t.g); col = mix(sil, uHaze * 0.9 + sil * 0.4, far * 0.85); }
        gl_FragColor = vec4(col, a);
      }`,
    transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
  });
  const geo = new THREE.CylinderGeometry(R, R, Y1 - Y0, 256, 1, true);
  const band = new THREE.Mesh(geo, mat);
  band.position.y = (Y1 + Y0) / 2; band.renderOrder = 6; band.frustumCulled = false;
  // the mast's beacon: a slow red pulse, the way aircraft warning lights breathe
  const glow = document.createElement('canvas'); glow.width = glow.height = 64;
  { const g = glow.getContext('2d')!, gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,90,70,1)'); gr.addColorStop(0.25, 'rgba(255,60,40,0.6)'); gr.addColorStop(1, 'rgba(255,40,30,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); }
  const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(glow), transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
  const th = MAST_U * Math.PI * 2;
  beacon.position.set(R * Math.sin(th) * 0.999, 0, R * Math.cos(th) * 0.999);
  beacon.scale.setScalar(1.6); beacon.renderOrder = 7;
  const group = new THREE.Group(); group.add(band, beacon); group.name = 'landscape';
  return {
    group,
    /** sunAlt in degrees; haze = the sky colour near the horizon; t = seconds */
    update(sunAlt: number, t: number, haze?: THREE.Color) {
      const day = THREE.MathUtils.smoothstep(sunAlt, -10, 4);
      mat.uniforms.uDay.value = day;
      if (haze) mat.uniforms.uHaze.value.copy(haze);
      // even at night the horizon glows a little (airglow, distant towns): enough to separate the far ridge and the mist
      else mat.uniforms.uHaze.value.setRGB(0.075 + 0.48 * day, 0.095 + 0.53 * day, 0.125 + 0.55 * day);
      // mast top height on the band: base ~0 + 10.5 units; band is centred at (Y1+Y0)/2
      beacon.position.y = 10.4;
      const p = (Math.sin(t * 2.1) * 0.5 + 0.5) ** 3;
      (beacon.material as THREE.SpriteMaterial).opacity = (0.15 + 0.85 * p) * (1 - day * 0.7);
    },
  };
}
