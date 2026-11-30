// Phone AR ("magic window"): rear camera behind the canvas, the phone's motion sensors drive the view,
// the compass aligns the sky to true north once. Tap = pinch, drag sideways = nudge north, two fingers = match zoom.
//
// Why it is built this way (the earlier version swam and drifted):
//  · Motion comes from the fused gyro+accelerometer quaternion (Android "game rotation vector", via the
//    Generic Sensor API). It has no magnetometer in it, so it does not wander when you hold still.
//  · The compass is only used to find north: averaged for a moment at the start, then held. It is corrected
//    later only if it is clearly, consistently off (indoors the compass jitters by several degrees).
//  · No heavy smoothing: any lag makes the overlay slide against the live camera image.
import * as THREE from 'three';

export const isPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && window.matchMedia('(pointer: coarse)').matches);

const DEGR = Math.PI / 180;
const toThree = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2); // Earth frame (z up) → three (y up)
const zAxis = new THREE.Vector3(0, 0, 1);
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

// device → Earth rotation (z up) from DeviceOrientation angles, including how the screen is turned
const eu = new THREE.Euler(), qs = new THREE.Quaternion();
function fromAngles(alpha: number, beta: number, gamma: number, out: THREE.Quaternion) {
  eu.set(beta * DEGR, gamma * DEGR, alpha * DEGR, 'ZXY'); out.setFromEuler(eu);
  const orient = ((screen.orientation?.angle as number) || 0) * DEGR;
  return out.multiply(qs.setFromAxisAngle(zAxis, -orient));
}
/** Yaw (degrees about up) of the rotation that takes `rel` onto `abs`. */
const qd = new THREE.Quaternion(), qi = new THREE.Quaternion(), vx = new THREE.Vector3();
function yawBetween(abs: THREE.Quaternion, rel: THREE.Quaternion) {
  qd.copy(abs).multiply(qi.copy(rel).invert()); vx.set(1, 0, 0).applyQuaternion(qd);
  return Math.atan2(vx.y, vx.x) / DEGR;
}
function circMean(xs: number[]) { let s = 0, c = 0; for (const x of xs) { s += Math.sin(x * DEGR); c += Math.cos(x * DEGR); } return { mean: Math.atan2(s, c) / DEGR, R: Math.hypot(s, c) / Math.max(1, xs.length) }; }

/** Heading estimator: locks north from a short average, then only fixes clear, sustained errors. */
function northKeeper(onLocked: () => void) {
  let offset: number | null = null, glideTo: number | null = null, badSince = -1, manual = 0;
  const win: { t: number; v: number }[] = [];
  return {
    get offset() { return (offset ?? 0) + manual; },
    get locked() { return offset != null; },
    nudge(deg: number) { manual = wrap(manual + deg); },
    sample(v: number) {
      const t = performance.now() / 1000;
      win.push({ t, v }); while (win.length && win[0].t < t - 1.5) win.shift();
      if (win.length < 12) return;
      const { mean, R } = circMean(win.map((w) => w.v));
      if (offset == null) { if (R > 0.97 && t - win[0].t > 0.6) { offset = mean; onLocked(); } return; }
      // already locked: is the compass steadily telling us something different?
      const err = wrap(mean - offset);
      if (R > 0.985 && Math.abs(err) > 7) { if (badSince < 0) badSince = t; if (t - badSince > 4) { glideTo = mean; badSince = -1; } } else badSince = -1;
    },
    step(dt: number) { if (glideTo == null || offset == null) return; const e = wrap(glideTo - offset), m = Math.min(Math.abs(e), 6 * dt); offset = wrap(offset + Math.sign(e) * m); if (Math.abs(e) < 0.2) glideTo = null; },
    force(v: number) { if (offset == null) offset = v; },
    /** the motion source changed (each has its own zero): start the estimate again */
    reset() { offset = null; glideTo = null; badSince = -1; win.length = 0; },
  };
}

type SensorLike = { quaternion?: number[] | null; start(): void; stop(): void; addEventListener(t: string, f: (e: Event) => void): void };
type SensorCtor = new (o: { frequency: number; referenceFrame: 'screen' | 'device' }) => SensorLike;

let api: { nudge(deg: number): void; zoom(k: number): void } | null = null;
/** Drag sideways on the sky: turns north under your finger, for when the compass is a little off. */
export const nudgeNorth = (deg: number) => api?.nudge(deg);
/** Two-finger pinch: match the overlay's zoom to your camera's (saved). */
export const zoomOverlay = (k: number) => api?.zoom(k);

let stopper: (() => void) | null = null;
/** Leaves the camera view: the camera off, the sensors no longer steer the view, the field of view as it was. */
export function stopPhoneAR() { stopper?.(); stopper = null; }

/** Starts camera + orientation. Returns false if the user/device refuses. */
export async function startPhoneAR(camera: THREE.PerspectiveCamera, onHeading: (absolute: boolean) => void): Promise<{ ok: boolean; why?: string }> {
  // iOS needs an explicit grant; newer Chrome has the same call but may answer 'denied' without asking while sensors still work
  const DOE = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
  const ios = /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  if (DOE?.requestPermission) {
    let ok = false; try { ok = (await DOE.requestPermission()) === 'granted'; } catch { ok = false; }
    if (!ok && ios) return { ok: false, why: 'Motion access is needed: allow it and tap again.' };
  }
  let live = true; const fov0 = camera.fov, off: (() => void)[] = [];
  // camera feed
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 } }, audio: false });
    const v = document.createElement('video');
    v.id = 'phone-cam'; v.playsInline = true; v.muted = true; v.autoplay = true; v.srcObject = stream;
    v.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;object-fit:cover;z-index:-1;background:#000';
    document.body.prepend(v); await v.play().catch(() => {});
    off.push(() => { stream.getTracks().forEach((t) => t.stop()); v.remove(); });
  } catch { /* no camera: still works as a sensor-driven sky */ }

  let told = false, toldAbs = false;
  // compass found north: tell the app (even if it already gave up waiting and asked for a manual alignment)
  const north = northKeeper(() => { if (!toldAbs) { told = toldAbs = true; onHeading(true); } });
  const qRel = new THREE.Quaternion(), qAbs = new THREE.Quaternion();
  let haveRel = false, sensorRel = false;

  // 1 · motion: fused sensor quaternion when the browser has it (Chrome on Android)
  const W = window as unknown as { RelativeOrientationSensor?: SensorCtor; AbsoluteOrientationSensor?: SensorCtor };
  try {
    if (W.RelativeOrientationSensor && !ios) {
      const s = new W.RelativeOrientationSensor({ frequency: 60, referenceFrame: 'screen' });
      s.addEventListener('reading', () => { const q = s.quaternion; if (!q) return; if (!sensorRel) north.reset(); qRel.set(q[0], q[1], q[2], q[3]); haveRel = true; sensorRel = true; });
      s.addEventListener('error', () => { sensorRel = false; });
      s.start(); off.push(() => s.stop());
      if (W.AbsoluteOrientationSensor) {
        const a = new W.AbsoluteOrientationSensor({ frequency: 30, referenceFrame: 'screen' });
        a.addEventListener('reading', () => { const q = a.quaternion; if (!q || !sensorRel) return; qAbs.set(q[0], q[1], q[2], q[3]); north.sample(yawBetween(qAbs, qRel)); });
        a.start(); off.push(() => a.stop());
      }
    }
  } catch { sensorRel = false; }

  // 2 · fallback: DeviceOrientation events (iOS, other browsers); also feeds the compass on Android
  const qEv = new THREE.Quaternion(), qEvAbs = new THREE.Quaternion();
  let gotRelEvent = false, lastAbs: { a: number; b: number; g: number } | null = null;
  const onOri = ((e: DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number }) => {
    if (e.alpha == null || sensorRel) return;
    if (e.absolute && gotRelEvent) return;
    if (!e.absolute && !gotRelEvent) north.reset();
    gotRelEvent = !e.absolute;
    fromAngles(e.alpha, e.beta ?? 90, e.gamma ?? 0, qEv); qRel.copy(qEv); haveRel = true;
    if (typeof e.webkitCompassHeading === 'number' && e.webkitCompassAccuracy !== -1) north.sample(wrap((360 - e.webkitCompassHeading) - e.alpha));
    else if (lastAbs) north.sample(yawBetween(fromAngles(lastAbs.a, lastAbs.b, lastAbs.g, qEvAbs), qEv));
    else if (e.absolute) north.force(0);
  }) as EventListener;
  window.addEventListener('deviceorientation', onOri);
  const onAbs = ((e: DeviceOrientationEvent) => {
    if (e.alpha == null) return;
    lastAbs = { a: e.alpha, b: e.beta ?? 90, g: e.gamma ?? 0 };
    if (sensorRel && !W.AbsoluteOrientationSensor) north.sample(yawBetween(fromAngles(lastAbs.a, lastAbs.b, lastAbs.g, qEvAbs), qRel));
    if (!gotRelEvent && !sensorRel) { fromAngles(lastAbs.a, lastAbs.b, lastAbs.g, qRel); haveRel = true; north.sample(0); } // only the compass stream exists (so far)
  }) as EventListener;
  window.addEventListener('deviceorientationabsolute', onAbs);
  off.push(() => { removeEventListener('deviceorientation', onOri); removeEventListener('deviceorientationabsolute', onAbs); });
  setTimeout(() => { if (!told && live) { told = true; onHeading(false); } }, 4000);

  // phone rear cameras are ~63° vertical in portrait; the user can fine-tune it with two fingers (remembered)
  let fovK = 1; try { fovK = +(localStorage.getItem('px-fov') || 1) || 1; } catch { /* storage blocked */ }
  const fit = () => { const portrait = innerHeight > innerWidth; camera.fov = (portrait ? 63 : 40) * fovK; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  fit(); addEventListener('resize', fit); off.push(() => { removeEventListener('resize', fit); camera.fov = fov0; camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  api = {
    nudge: (deg) => north.nudge(deg),
    zoom: (k) => { fovK = THREE.MathUtils.clamp(fovK * k, 0.6, 1.6); fit(); try { localStorage.setItem('px-fov', String(fovK)); } catch { /* ignore */ } },
  };

  const want = new THREE.Quaternion(), qYaw = new THREE.Quaternion();
  let primed = false, last = performance.now();
  const tick = () => {
    if (!live) return;
    const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000); last = now;
    north.step(dt);
    if (haveRel) {
      qYaw.setFromAxisAngle(zAxis, north.offset * DEGR);
      want.copy(toThree).multiply(qYaw).multiply(qRel);
      if (!primed) { camera.quaternion.copy(want); primed = true; }
      // only shave off sensor fizz (under ~0.5°); real turns pass straight through so the sky stays glued to the image
      else { const ang = camera.quaternion.angleTo(want); camera.quaternion.slerp(want, ang > 0.009 ? 1 : 0.35); }
    }
    requestAnimationFrame(tick);
  };
  tick();
  document.body.classList.add('phone');
  stopper = () => { live = false; api = null; off.forEach((f) => f()); document.body.classList.remove('phone'); };
  return { ok: true };
}
