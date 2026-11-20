// The live sky: 42,000 real stars, the Sun, Moon and planets where they are right now for the observer,
// a sky that brightens and darkens with the Sun's altitude, the horizon and compass. Drag to look, wheel to zoom.
//
// Frames: stars are unit vectors in EQJ (J2000 equatorial). Astronomy Engine's EQJ→HOR rotation (precession,
// nutation, Earth rotation) takes them to the horizon frame (x north, y west, z up); HOR_TO_SCENE maps that onto
// three.js (x east, y up, z south), so the camera looks along north at azimuth 0.
import * as THREE from "three";
import * as A from "astronomy-engine";
import { position, SOLAR_SYSTEM, darkness, nakedEyeLimit, type Observer, type SolarSystemBody, type Position } from "../engine/sky";

const DEG = Math.PI / 180;
const HOR_TO_SCENE = new THREE.Matrix3().set(0, -1, 0, 0, 0, 1, -1, 0, 0);

export type StarCatalog = { data: Float32Array; names: Record<string, { n: string; con: string; ly: number; sp: string }> };
export type LabelInfo = { id: string; text: string; kind: "planet" | "star" | "compass"; dir: THREE.Vector3; mag: number };

/** Unit vector in the scene for an azimuth/altitude (degrees). */
export function dirFromAltAz(alt: number, az: number, out = new THREE.Vector3()) {
  const a = alt * DEG, z = az * DEG;
  return out.set(Math.sin(z) * Math.cos(a), Math.sin(a), -Math.cos(z) * Math.cos(a));
}
export function altAzFromDir(v: THREE.Vector3) {
  return { alt: Math.asin(THREE.MathUtils.clamp(v.y, -1, 1)) / DEG, az: ((Math.atan2(v.x, -v.z) / DEG) + 360) % 360 };
}

// B−V colour index → approximate star colour (Ballesteros 2012 temperature, blackbody fit).
function bvToRgb(bv: number): [number, number, number] {
  const T = 4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62));
  const t = T / 100;
  const r = t <= 66 ? 255 : 329.7 * Math.pow(t - 60, -0.1332);
  const g = t <= 66 ? 99.47 * Math.log(t) - 161.12 : 288.12 * Math.pow(t - 60, -0.0755);
  const b = t >= 66 ? 255 : t <= 19 ? 0 : 138.52 * Math.log(t - 10) - 305.04;
  const c = (v: number) => THREE.MathUtils.clamp(v, 0, 255) / 255;
  // soften toward white: the eye sees star colours as pastel
  return [0.55 + 0.45 * c(r), 0.55 + 0.45 * c(g), 0.55 + 0.45 * c(b)];
}

const STAR_VERT = /* glsl */ `
  uniform mat3 eqjToScene;
  uniform float limitMag;
  uniform float pxPerRad;
  uniform float pixelRatio;
  attribute float mag;
  attribute vec3 color;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec3 d = eqjToScene * position;
    // below the horizon: hidden by the ground
    float above = smoothstep(-0.002, 0.004, d.y);
    // perceived brightness from flux relative to the visibility limit
    float flux = pow(10.0, -0.4 * (mag - limitMag));
    float zoom = clamp(pxPerRad / 900.0, 0.6, 4.0);
    float size = clamp(1.3 + 3.2 * pow(flux, 0.42) * zoom, 1.3, 22.0);
    vAlpha = clamp(0.25 + flux * 1.4, 0.0, 1.0) * clamp(flux * 6.0, 0.0, 1.0) * above;
    vColor = color;
    gl_Position = projectionMatrix * viewMatrix * vec4(d * 1000.0, 1.0);
    gl_PointSize = size * pixelRatio;
  }`;
const STAR_FRAG = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec2 p = gl_PointCoord * 2.0 - 1.0;
    float r2 = dot(p, p);
    if (r2 > 1.0) discard;
    float core = exp(-r2 * 5.0);
    gl_FragColor = vec4(vColor, vAlpha * core);
  }`;

// Sky dome: colour from the Sun's altitude and the angle to the Sun (a cheap, plausible twilight model).
const SKY_VERT = /* glsl */ `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`;
const SKY_FRAG = /* glsl */ `
  uniform vec3 sunDir;
  uniform float sunAlt; // degrees
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = d.y;
    float day = smoothstep(-6.0, 8.0, sunAlt);         // 0 at civil twilight end, 1 in daylight
    float twi = smoothstep(-18.0, -4.0, sunAlt) * (1.0 - smoothstep(-2.0, 10.0, sunAlt));
    float toSun = max(dot(d, sunDir), 0.0);
    vec3 night = vec3(0.010, 0.013, 0.025) + vec3(0.012, 0.016, 0.03) * (1.0 - clamp(h, 0.0, 1.0));
    vec3 dayTop = vec3(0.16, 0.36, 0.74), dayHorizon = vec3(0.62, 0.76, 0.92);
    vec3 daySky = mix(dayHorizon, dayTop, pow(clamp(h, 0.0, 1.0), 0.5));
    vec3 glow = vec3(0.95, 0.52, 0.25) * pow(toSun, 6.0) * (1.0 - clamp(h * 3.0, 0.0, 1.0));
    vec3 col = mix(night, daySky, day) + twi * (glow * 0.9 + vec3(0.10, 0.12, 0.22) * (1.0 - clamp(h * 2.0, 0.0, 1.0)));
    // ground
    if (h < 0.0) {
      float haze = exp(h * 40.0);
      vec3 ground = mix(vec3(0.012, 0.012, 0.016), vec3(0.03, 0.03, 0.035), day);
      col = mix(ground, col, haze * 0.6);
    }
    gl_FragColor = vec4(col, 1.0);
  }`;

function glowTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.12, "rgba(255,255,255,0.95)");
  grd.addColorStop(0.3, "rgba(255,255,255,0.25)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const PLANET_TINT: Record<SolarSystemBody, number> = {
  Sun: 0xfff4e0, Moon: 0xf2efe6, Mercury: 0xd9cbb8, Venus: 0xfff7e8, Mars: 0xffb08a, Jupiter: 0xf6e7cf,
  Saturn: 0xf2ddb0, Uranus: 0xcdeef2, Neptune: 0xb9c9ff,
};

type ViewState = { alt: number; az: number; fov: number };

export class SkyView {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private stars!: THREE.Points;
  private starMat!: THREE.ShaderMaterial;
  private skyMat: THREE.ShaderMaterial;
  private bodies = new Map<SolarSystemBody, { sprite: THREE.Sprite; pos: Position; dir: THREE.Vector3 }>();
  private highlight: THREE.Sprite;
  private highlightTarget: SolarSystemBody | null = null;
  private named: { i: number; n: string; mag: number }[] = [];
  private eqjToScene = new THREE.Matrix3();
  private view: ViewState = { alt: 25, az: 180, fov: 70 };
  private anim: { from: ViewState; to: ViewState; t0: number; dur: number } | null = null;
  private starData: Float32Array | null = null;
  observer: Observer;
  time = new Date();
  /** Called each frame with everything worth labelling, already projected to screen pixels. */
  onLabels?: (labels: (LabelInfo & { x: number; y: number; visible: boolean })[]) => void;

  constructor(private canvas: HTMLCanvasElement, observer: Observer) {
    this.observer = observer;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.camera = new THREE.PerspectiveCamera(this.view.fov, 1, 0.1, 5000);
    this.skyMat = new THREE.ShaderMaterial({ vertexShader: SKY_VERT, fragmentShader: SKY_FRAG, side: THREE.BackSide, depthWrite: false, uniforms: { sunDir: { value: new THREE.Vector3() }, sunAlt: { value: -30 } } });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2000, 64, 32), this.skyMat);
    dome.renderOrder = -2;
    this.scene.add(dome);
    const glow = glowTexture();
    for (const b of SOLAR_SYSTEM) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: PLANET_TINT[b], transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sprite.renderOrder = 2;
      this.scene.add(sprite);
      this.bodies.set(b, { sprite, pos: position(b, this.time, observer), dir: new THREE.Vector3() });
    }
    this.highlight = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTexture(), transparent: true, depthWrite: false, opacity: 0 }));
    this.highlight.renderOrder = 3;
    this.scene.add(this.highlight);
    this.bindControls();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  setStars(cat: StarCatalog) {
    const n = cat.data.length / 5;
    this.starData = cat.data;
    const pos = new Float32Array(n * 3), mag = new Float32Array(n), col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const x = cat.data[i * 5], y = cat.data[i * 5 + 1], z = cat.data[i * 5 + 2], len = Math.hypot(x, y, z) || 1;
      pos.set([x / len, y / len, z / len], i * 3);
      mag[i] = cat.data[i * 5 + 3];
      col.set(bvToRgb(cat.data[i * 5 + 4]), i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    g.setAttribute("mag", new THREE.BufferAttribute(mag, 1));
    g.setAttribute("color", new THREE.BufferAttribute(col, 3));
    this.starMat = new THREE.ShaderMaterial({
      vertexShader: STAR_VERT, fragmentShader: STAR_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      uniforms: { eqjToScene: { value: this.eqjToScene }, limitMag: { value: 6 }, pxPerRad: { value: 900 }, pixelRatio: { value: this.renderer.getPixelRatio() } },
    });
    this.stars = new THREE.Points(g, this.starMat);
    this.stars.frustumCulled = false;
    this.stars.renderOrder = 1;
    this.scene.add(this.stars);
    this.named = Object.entries(cat.names).map(([i, s]) => ({ i: +i, n: s.n, mag: cat.data[+i * 5 + 3] })).filter((s) => s.mag < 1.6 && /^[A-Z][a-z]/.test(s.n));
  }

  /** Recomputes every position for the current time and observer. Cheap: call a few times a second. */
  update() {
    const t = A.MakeTime(this.time);
    const obs = new A.Observer(this.observer.lat, this.observer.lon, this.observer.elevationM);
    const r = A.Rotation_EQJ_HOR(t, obs).rot;
    // RotateVector computes v'_i = Σ_j rot[j][i] v_j, so rot[j] is column j.
    const m = new THREE.Matrix3().set(r[0][0], r[1][0], r[2][0], r[0][1], r[1][1], r[2][1], r[0][2], r[1][2], r[2][2]);
    this.eqjToScene.multiplyMatrices(HOR_TO_SCENE, m);
    const sky = darkness(this.time, this.observer);
    const limit = nakedEyeLimit(sky.state);
    if (this.starMat) this.starMat.uniforms.limitMag.value = limit;
    for (const [b, entry] of this.bodies) {
      const p = position(b, this.time, this.observer);
      entry.pos = p;
      dirFromAltAz(p.altApparent, p.az, entry.dir);
      entry.sprite.position.copy(entry.dir).multiplyScalar(1000);
      const flux = Math.pow(10, -0.4 * (p.mag - limit));
      const deg = b === "Sun" ? 3 : b === "Moon" ? 2.2 : THREE.MathUtils.clamp(0.25 + 0.35 * Math.log10(1 + flux), 0.25, 1.4);
      entry.sprite.scale.setScalar(Math.tan((deg * DEG) / 2) * 2000);
      (entry.sprite.material as THREE.SpriteMaterial).opacity = p.altApparent < -0.5 ? 0 : b === "Sun" || b === "Moon" ? 1 : THREE.MathUtils.clamp(flux, 0.15, 1);
    }
    const sun = this.bodies.get("Sun")!;
    this.skyMat.uniforms.sunDir.value.copy(sun.dir);
    this.skyMat.uniforms.sunAlt.value = sky.sunAlt;
  }

  /** Turns the view smoothly to a body (or direction) and rings it. */
  focus(target: SolarSystemBody | { alt: number; az: number }, fov = 45) {
    let alt: number, az: number;
    if (typeof target === "string") {
      const p = this.bodies.get(target)!.pos;
      alt = p.altApparent; az = p.az;
      this.highlightTarget = target;
    } else ({ alt, az } = target);
    // keep something below the horizon in view, but look just above the horizon so the ground shows where it is
    // aim a little below the target so it sits in the upper third, clear of the answer card
    const lookAlt = THREE.MathUtils.clamp(alt - fov * 0.18, -8, 80);
    const daz = ((az - this.view.az + 540) % 360) - 180;
    this.anim = { from: { ...this.view }, to: { alt: lookAlt, az: this.view.az + daz, fov }, t0: performance.now(), dur: 1400 };
  }
  clearHighlight() { this.highlightTarget = null; }

  bodyPosition(b: SolarSystemBody) { return this.bodies.get(b)!.pos; }

  private bindControls() {
    let drag: { x: number; y: number; alt: number; az: number } | null = null;
    this.canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, alt: this.view.alt, az: this.view.az }; this.anim = null; this.canvas.setPointerCapture(e.pointerId); });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const radPerPx = (this.view.fov * DEG) / this.canvas.clientHeight;
      this.view.az = drag.az - ((e.clientX - drag.x) * radPerPx) / DEG;
      this.view.alt = THREE.MathUtils.clamp(drag.alt + ((e.clientY - drag.y) * radPerPx) / DEG, -30, 90);
    });
    const end = () => { drag = null; };
    this.canvas.addEventListener("pointerup", end);
    this.canvas.addEventListener("pointercancel", end);
    this.canvas.addEventListener("wheel", (e) => { e.preventDefault(); this.anim = null; this.view.fov = THREE.MathUtils.clamp(this.view.fov * Math.exp(e.deltaY * 0.0012), 8, 100); }, { passive: false });
  }

  private resize() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  render(now = performance.now()) {
    if (this.anim) {
      const k = Math.min(1, (now - this.anim.t0) / this.anim.dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      this.view.alt = this.anim.from.alt + (this.anim.to.alt - this.anim.from.alt) * e;
      this.view.az = this.anim.from.az + (this.anim.to.az - this.anim.from.az) * e;
      this.view.fov = this.anim.from.fov + (this.anim.to.fov - this.anim.from.fov) * e;
      if (k >= 1) this.anim = null;
    }
    this.camera.fov = this.view.fov;
    this.camera.updateProjectionMatrix();
    this.camera.lookAt(dirFromAltAz(this.view.alt, this.view.az));
    if (this.starMat) this.starMat.uniforms.pxPerRad.value = this.canvas.clientHeight / (this.view.fov * DEG);
    // highlight ring: pulses gently around the target
    const hm = this.highlight.material as THREE.SpriteMaterial;
    if (this.highlightTarget) {
      const e = this.bodies.get(this.highlightTarget)!;
      this.highlight.position.copy(e.dir).multiplyScalar(999);
      const s = Math.tan((this.view.fov * 0.06 * DEG) / 2) * 2000 * (1 + 0.06 * Math.sin(now / 300));
      this.highlight.scale.setScalar(s);
      hm.opacity = Math.min(1, hm.opacity + 0.06);
    } else hm.opacity = Math.max(0, hm.opacity - 0.06);
    this.renderer.render(this.scene, this.camera);
    this.emitLabels();
  }

  private v = new THREE.Vector3();
  private emitLabels() {
    if (!this.onLabels) return;
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    const out: (LabelInfo & { x: number; y: number; visible: boolean })[] = [];
    const project = (info: LabelInfo) => {
      this.v.copy(info.dir).multiplyScalar(1000).project(this.camera);
      const visible = this.v.z < 1 && Math.abs(this.v.x) < 1.1 && Math.abs(this.v.y) < 1.1;
      out.push({ ...info, x: (this.v.x * 0.5 + 0.5) * w, y: (-this.v.y * 0.5 + 0.5) * h, visible });
    };
    const limit = this.starMat ? (this.starMat.uniforms.limitMag.value as number) : 6;
    for (const [b, e] of this.bodies) {
      if (e.pos.altApparent > -0.5 && (e.pos.mag <= limit || b === this.highlightTarget)) project({ id: b, text: b, kind: "planet", dir: e.dir, mag: e.pos.mag });
    }
    if (this.starData) {
      for (const s of this.named) {
        const d = this.v.set(this.starData[s.i * 5], this.starData[s.i * 5 + 1], this.starData[s.i * 5 + 2]).normalize().applyMatrix3(this.eqjToScene).clone();
        if (d.y > 0.01) project({ id: "star:" + s.n, text: s.n, kind: "star", dir: d, mag: s.mag });
      }
    }
    for (const [t, az] of [["N", 0], ["NE", 45], ["E", 90], ["SE", 135], ["S", 180], ["SW", 225], ["W", 270], ["NW", 315]] as const) project({ id: "c:" + t, text: t, kind: "compass", dir: dirFromAltAz(0, az), mag: 0 });
    this.onLabels(out);
  }
}

function ringTexture(): THREE.Texture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  g.strokeStyle = "rgba(255, 214, 140, 0.95)";
  g.lineWidth = 3;
  g.beginPath();
  g.arc(64, 64, 52, 0, Math.PI * 2);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function loadStars(base = "/data/"): Promise<StarCatalog> {
  const [bin, meta] = await Promise.all([fetch(base + "stars.bin").then((r) => r.arrayBuffer()), fetch(base + "stars-meta.json").then((r) => r.json())]);
  return { data: new Float32Array(bin), names: meta.named };
}
