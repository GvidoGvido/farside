// The "bring it closer" moment: when you open a world, the real one in the sky swells into a giant,
// correctly lit globe hanging over your horizon — preceded by a warp of streaking starlight.
import * as THREE from 'three';
import { phaseMaterial } from './sky.js';
import { bvToTemp, tempToRgb } from './astro.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';

const ATM: Record<string, number> = { Moon: 0xdfe8ff, Mercury: 0xb8b0a8, Venus: 0xffd27a, Mars: 0xff8a5a, Jupiter: 0xffd9a8, Saturn: 0xffe2a8, Uranus: 0x9ff0ff, Neptune: 0x6f8dff, Pluto: 0xd8c4a8 };
const TILT: Record<string, number> = { Mars: 25, Jupiter: 3, Saturn: 27, Uranus: 98, Neptune: 28, Pluto: 57 };
const SPIN: Record<string, number> = { Mars: 0.03, Jupiter: 0.07, Saturn: 0.06, Uranus: 0.04, Neptune: 0.04, Venus: -0.005 };

const UP = new THREE.Vector3(0, 1, 0);
const rimVert = 'varying vec3 vN; varying vec3 vV; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }';
const rimFrag = 'uniform vec3 uCol; uniform float uI; varying vec3 vN; varying vec3 vV; void main(){ float f = 1.0 - abs(dot(vN, vV)); float a = pow(f, 3.0) * uI; gl_FragColor = vec4(uCol * a, 1.0); }';

/** Update a LineSegmentsGeometry's positions/colours in place (setPositions() allocates new GPU buffers every call). */
function refill(geo: LineSegmentsGeometry, pos: Float32Array, col: Float32Array) {
  const ps = (geo.attributes.instanceStart as THREE.InterleavedBufferAttribute).data, cs = (geo.attributes.instanceColorStart as THREE.InterleavedBufferAttribute).data;
  (ps.array as Float32Array).set(pos); ps.needsUpdate = true; (cs.array as Float32Array).set(col); cs.needsUpdate = true;
}

export function giantWorld(name: string, tex: Record<string, THREE.Texture>) {
  const key = name.toLowerCase();
  const map = tex[key] || tex.moon;
  const g = new THREE.Group(); g.name = 'giant-' + name;
  const grab = new THREE.Group(); g.add(grab); // your hands turn this
  const tilt = new THREE.Group(); tilt.rotation.z = (TILT[name] || 0) * Math.PI / 180; grab.add(tilt);
  const spin = new THREE.Group(); tilt.add(spin);
  const mat = phaseMaterial(map, name === 'Venus' ? 0.9 : 0.35, 0.02); mat.uniforms.uRim.value.setHex(ATM[name] || 0xdfe8ff);
  mat.depthTest = true; mat.depthWrite = true; mat.transparent = true; // transparent queue → drawn after the sky overlay, by renderOrder
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 64), mat); sphere.renderOrder = 57; spin.add(sphere); // after the focus dimmer (55): the planet stays bright
  // atmosphere halo
  const atm = new THREE.Mesh(new THREE.SphereGeometry(1.06, 96, 48), new THREE.ShaderMaterial({ uniforms: { uCol: { value: new THREE.Color(ATM[name] || 0xdfe8ff) }, uI: { value: 1.1 } }, vertexShader: rimVert, fragmentShader: rimFrag, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.BackSide }));
  atm.visible = !['Moon', 'Mercury', 'Pluto'].includes(name); // airless worlds have no glowing limb
  atm.renderOrder = 56; g.add(atm);
  if (name === 'Saturn' && tex.saturn_ring) {
    const r0 = 1.24, r1 = 2.3, rg = new THREE.RingGeometry(r0, r1, 256, 1);
    const uv = rg.attributes.uv as THREE.BufferAttribute, p = rg.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (Math.hypot(p.getX(i), p.getY(i)) - r0) / (r1 - r0), 0.5);
    const ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ map: tex.saturn_ring, transparent: true, side: THREE.DoubleSide, depthWrite: false, color: 0xd9ccb0 }));
    ring.rotation.x = -Math.PI / 2; ring.renderOrder = 58; tilt.add(ring);
  }
  let k = 0, target = 1;
  const v = new THREE.Vector3();
  return {
    group: g, grab,
    close() { target = 0; },
    get gone() { return target === 0 && k <= 0.001; },
    /** dir: unit vector from head to the object; sun: unit vector object→Sun, world space. */
    /** toDir / toAng: where the layout wants it (beside the card, never under it) and how big. */
    update(dt: number, head: THREE.Vector3, dir: THREE.Vector3, sun: THREE.Vector3, camera: THREE.Camera, trueAngRad: number, toDir?: THREE.Vector3, toAng = 10 * Math.PI / 180) {
      k += (target - k) * Math.min(1, dt * (target ? 1.1 : 3));
      const e = k * k * (3 - 2 * k);
      const D = 40, ang = THREE.MathUtils.lerp(Math.max(trueAngRad, 0.0004), toAng, e);
      // starts exactly on the real one, then glides to its place in the layout
      const d2 = toDir ? dir.clone().lerp(toDir, e).normalize() : dir.clone().addScaledVector(v.crossVectors(dir, UP).normalize(), Math.tan(9 * Math.PI / 180) * e).normalize();
      g.position.copy(head).addScaledVector(d2, D);
      g.scale.setScalar(Math.tan(ang) * D);
      spin.rotation.y += dt * (SPIN[name] ?? 0.01);
      g.visible = k > 0.002;
      mat.uniforms.uSun.value.copy(v.copy(sun).transformDirection(camera.matrixWorldInverse));
      mat.opacity = Math.min(1, e * 3);
    },
    dispose() { g.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.()); },
  };
}
export type Giant = ReturnType<typeof giantWorld>;

/** Starlight streaming past for ~1.4 s: soft, blurred streaks that fade along their length (motion blur). */
export function warp(head: THREE.Vector3, fwd: THREE.Vector3) {
  const N = 160;
  const up = Math.abs(fwd.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(fwd, up).normalize(), u2 = new THREE.Vector3().crossVectors(right, fwd).normalize();
  const seeds = Array.from({ length: N }, () => ({ a: Math.random() * Math.PI * 2, t0: 0.05 + Math.random() * 0.55, sp: 0.35 + Math.random() * 0.7, c: Math.random() < 0.35 ? [0.62, 0.84, 1] : [1, 0.94, 0.84] }));
  const SEG = 1; // colour is interpolated along the segment: dark tail → bright head
  const pos = new Float32Array(N * SEG * 6), col = new Float32Array(N * SEG * 6);
  const geo = new LineSegmentsGeometry(); geo.setPositions(pos); geo.setColors(col);
  const core = new LineMaterial({ vertexColors: true, linewidth: 1.2, opacity: 0.55, transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const blur = new LineMaterial({ vertexColors: true, linewidth: 11, transparent: true, opacity: 0.3, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const obj = new THREE.Group();
  const a = new LineSegments2(geo, blur), b = new LineSegments2(geo, core);
  for (const l of [a, b]) { l.frustumCulled = false; l.renderOrder = 45; obj.add(l); }
  const h = head.clone(), f = fwd.clone();
  const dirAt = (ang: number, th: number, out: THREE.Vector3) => out.copy(f).multiplyScalar(Math.cos(th)).addScaledVector(right, Math.sin(th) * Math.cos(ang)).addScaledVector(u2, Math.sin(th) * Math.sin(ang));
  const p = new THREE.Vector3(), q = new THREE.Vector3();
  let t = 0; const T = 1.4;
  return {
    obj,
    update(dt: number) {
      t += dt; const k = Math.min(1, t / T);
      const env = Math.pow(Math.sin(Math.PI * k), 1.5);            // soft in, soft out
      const ease = k * k * (3 - 2 * k);
      seeds.forEach((s, i) => {
        const th = s.t0 + ease * s.sp, len = (0.03 + env * 0.22) * s.sp;
        for (let j = 0; j < SEG; j++) {
          const f0 = j / SEG, f1 = (j + 1) / SEG;
          dirAt(s.a, th + len * f0, p).multiplyScalar(30).add(h); dirAt(s.a, th + len * f1, q).multiplyScalar(30).add(h);
          const o = (i * SEG + j) * 6;
          pos[o] = p.x; pos[o + 1] = p.y; pos[o + 2] = p.z; pos[o + 3] = q.x; pos[o + 4] = q.y; pos[o + 5] = q.z;
          const b0 = env * 0.6 * Math.pow(f0, 2.2), b1 = env * 0.6 * Math.pow(f1, 2.2); // dark tail → bright head
          col[o] = s.c[0] * b0; col[o + 1] = s.c[1] * b0; col[o + 2] = s.c[2] * b0; col[o + 3] = s.c[0] * b1; col[o + 4] = s.c[1] * b1; col[o + 5] = s.c[2] * b1;
        }
      });
      geo.setPositions(pos); geo.setColors(col);
      core.resolution.set(innerWidth, innerHeight); blur.resolution.set(innerWidth, innerHeight);
      return t < T;
    },
    dispose() { geo.dispose(); },
  };
}

/** 3D-space mode: a faint radar plate below you with rings at true relative distances. */
export function distanceShells(trueDepth: (ly: number) => number) {
  const g = new THREE.Group(); g.name = 'shells';
  const items: { ring: THREE.LineLoop; ly: number; tag: THREE.Sprite }[] = [];
  const mk = (text: string) => { const c = document.createElement('canvas'); c.width = 512; c.height = 64; const x = c.getContext('2d')!; x.font = "500 30px 'JetBrains Mono', monospace"; x.fillStyle = 'rgba(255,181,71,0.85)'; x.textAlign = 'center'; x.fillText(text.toUpperCase(), 256, 42); const t = new THREE.CanvasTexture(c); return new THREE.Sprite(new THREE.SpriteMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false })); };
  for (const [ly, text] of [[10, '10 light-years'], [50, '50 light-years'], [100, '100 light-years'], [500, '500 light-years'], [1000, '1,000 light-years']] as [number, string][]) {
    const pts: THREE.Vector3[] = []; for (let k = 0; k < 256; k++) { const a = (k / 256) * Math.PI * 2; pts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a))); }
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xffb547, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending }));
    ring.renderOrder = 2; g.add(ring);
    const tag = mk(text); tag.renderOrder = 2; g.add(tag);
    items.push({ ring, ly, tag });
  }
  return {
    group: g,
    update(anchor: THREE.Vector3, u: number, scale: number, yaw: number) {
      g.visible = u > 0.01;
      g.position.set(anchor.x, anchor.y - 1.1, anchor.z);
      items.forEach((it, i) => {
        const r = trueDepth(it.ly) * scale, a = yaw + (i - 2) * 0.16; // labels fanned out, fixed in the room
        it.ring.scale.setScalar(r);
        (it.ring.material as THREE.LineBasicMaterial).opacity = u * 0.32;
        it.tag.position.set(Math.sin(a) * r, 0.02 * r, -Math.cos(a) * r);
        it.tag.scale.set(r * 0.16, r * 0.02, 1); it.tag.material.opacity = u * 0.8;
      });
    },
  };
}

/**
 * Moving through the room (lean in, step, or Shift+W in the emulator): starlight streams past you.
 *  · it builds up: as you start moving, faint points appear and slowly stretch into streaks
 *  · each streak is drawn three times: a fine bright core, a soft glow and a wide haze (the motion blur)
 *  · a soft bloom of light with slow rays where you are heading, a faint red glow behind you, and
 *    streaks blue-shifted ahead / red-shifted behind, like the real aberration of starlight at speed
 */
function rayTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!;
  g.translate(256, 256); g.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 64; i++) {
    const a = (i / 64) * Math.PI * 2 + Math.random() * 0.05, L = 120 + Math.random() * 130, w = 1 + Math.random() * 3;
    const gr = g.createLinearGradient(0, 0, Math.cos(a) * L, Math.sin(a) * L); gr.addColorStop(0, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.strokeStyle = gr; g.lineWidth = w; g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(a) * L, Math.sin(a) * L); g.stroke();
  }
  const rg = g.createRadialGradient(0, 0, 0, 0, 0, 256); rg.addColorStop(0, 'rgba(255,255,255,0.9)'); rg.addColorStop(0.08, 'rgba(255,255,255,0.35)'); rg.addColorStop(0.35, 'rgba(255,255,255,0.06)'); rg.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = rg; g.fillRect(-256, -256, 512, 512);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
/**
 * Motion blur made from the real stars, so it can never drift away from them:
 *  · turning your head: each bright star smears along the exact arc it just swept across your view (a short, quiet blur)
 *  · moving strongly forward: the stars stretch away from where you are heading, with thick soft trails (zoom blur),
 *    and a soft light gathers ahead. Trails start on the star itself and fade behind it.
 */
export function travel(glow: THREE.Texture, sky: { sky: THREE.Object3D; starPos: THREE.Vector3[]; starMag: Float32Array }, stars: Float32Array) {
  // the brightest ~1400 stars carry the blur
  const idx = Array.from(sky.starMag.keys()).sort((a, b) => sky.starMag[a] - sky.starMag[b]).slice(0, 1400);
  const N = idx.length;
  const base = idx.map((i) => { const [r, g, b] = tempToRgb(bvToTemp(stars[i * 5 + 4])); const w = THREE.MathUtils.clamp(Math.pow(10, -0.4 * (sky.starMag[i] - 1.2)), 0.07, 1); return [r * w, g * w, b * w]; });
  const pos = new Float32Array(N * 6), col = new Float32Array(N * 6);
  const geo = new LineSegmentsGeometry(); geo.setPositions(pos); geo.setColors(col);
  const L = (w: number, op: number) => new LineMaterial({ vertexColors: true, linewidth: w, transparent: true, opacity: op, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
  const haze = L(16, 0), glowM = L(6, 0), core = L(1.6, 0); // thick soft light → fine bright core
  const obj = new THREE.Group(); obj.name = 'motion-blur';
  for (const m of [haze, glowM, core]) { const l = new LineSegments2(geo, m); l.frustumCulled = false; l.renderOrder = 6; obj.add(l); }
  const mk = (map: THREE.Texture, c: number) => { const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, color: c, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending })); sp.renderOrder = 5; obj.add(sp); return sp; };
  void glow; void mk;
  const qLag = new THREE.Quaternion(), dq = new THREE.Quaternion(), axis = new THREE.Vector3(0, 0, -1), w = new THREE.Vector3(), d = new THREE.Vector3(), e = new THREE.Vector3(), ax = new THREE.Vector3(), m4 = new THREE.Matrix4();
  let primed = false, k = 0, spin = 0, t = 0;
  return {
    obj,
    /** how many of the brightest stars carry the blur (quality ladder on the headset) */
    budget(n: number) { geo.instanceCount = Math.min(N, Math.max(100, Math.floor(n))); },
    /** cam: the head camera; fwdVel: forward travel strength input in m/s; returns the travel strength 0..1 */
    update(dt: number, head: THREE.Vector3, camQ: THREE.Quaternion, vel: THREE.Vector3, fwd: THREE.Vector3, level: number) {
      t += dt;
      if (!primed) { qLag.copy(camQ); primed = true; }
      // exposure: where the head was pointing ~70 ms ago
      qLag.slerp(camQ, 1 - Math.exp(-dt / 0.07));
      dq.copy(camQ).multiply(qLag.clone().invert());
      const turn = 2 * Math.acos(Math.min(1, Math.abs(dq.w))); // radians of smear
      spin += ((level > 0 ? THREE.MathUtils.smoothstep(turn, 0.006, 0.05) : 0) - spin) * Math.min(1, dt * 12);
      // strong forward movement only (walking briskly, flying, the 3D-space launch)
      const ahead = vel.dot(fwd), sp = vel.length();
      const want = THREE.MathUtils.smoothstep(Math.max(ahead, sp * 0.7), 0.7, 1.9) * level;
      k += (want - k) * Math.min(1, dt * (want > k ? 1.6 : 1.2));
      if (sp > 0.2) axis.lerp(w.copy(vel).normalize(), Math.min(1, dt * 6)).normalize();
      obj.visible = spin > 0.01 || k > 0.01;
      if (!obj.visible) return k;
      const kk = k * k * (3 - 2 * k), zoom = kk * (0.035 + 0.025 * Math.min(1.5, sp / 2)); // light: the real movement carries the sense of speed // radians of zoom smear at 90° from the heading
      m4.copy(sky.sky.matrixWorld);
      for (let n = 0; n < N; n++) {
        const i = idx[n], o = n * 6;
        w.copy(sky.starPos[i]).applyMatrix4(m4); // the star, where it really is
        const dist = d.subVectors(w, head).length(); d.divideScalar(dist);
        e.copy(d).applyQuaternion(dq); // where it was in your view a moment ago
        if (zoom > 0.0005) { // ... and further back toward where you are heading
          const th = e.angleTo(axis); ax.crossVectors(e, axis); const l = ax.length();
          if (l > 1e-5) e.applyAxisAngle(ax.divideScalar(l), Math.min(th, zoom * Math.sin(th) * (1 + 0.6 * Math.sin(n * 12.9898) ** 2)));
        }
        const tail = e.multiplyScalar(dist).add(head);
        pos[o] = w.x; pos[o + 1] = w.y; pos[o + 2] = w.z; pos[o + 3] = tail.x; pos[o + 4] = tail.y; pos[o + 5] = tail.z;
        const c = base[n];
        col[o] = c[0]; col[o + 1] = c[1]; col[o + 2] = c[2]; col[o + 3] = c[0] * 0.04; col[o + 4] = c[1] * 0.04; col[o + 5] = c[2] * 0.06;
      }
      refill(geo, pos, col); geo.computeBoundingSphere();
      // turning: a quiet thin smear · travelling: thick, soft, bright trails
      core.opacity = Math.min(1, 0.45 * spin + 0.95 * kk); glowM.opacity = 0.1 * spin + 0.32 * kk; haze.opacity = 0.03 * spin + 0.14 * kk;
      core.linewidth = 1.4 + 1.2 * kk; glowM.linewidth = 4 + 6 * kk; haze.linewidth = 10 + 18 * kk;
      for (const m of [haze, glowM, core]) m.resolution.set(innerWidth, innerHeight);
      return k;
    },
  };
}
