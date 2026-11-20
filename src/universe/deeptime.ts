// Deep time: travel ±200,000 years. Two real motions, both from measurement:
//  · every star moves along its own space velocity (HYG v4.1: Hipparcos proper motions + measured radial
//    velocities where they exist). Each star draws its path as a trail, coloured by its motion along the line
//    of sight (blue: coming toward us, amber: moving away); tonight's constellations stay as a faint ghost.
//  · Earth's axis precesses, 50.29″ a year around the pole of the ecliptic (one turn in ~25,800 years).
//    The sky is held still and the pole walks its circle among the stars: Thuban for the pyramid builders,
//    Polaris now, Vega in 12,000 years.
// Straight-line motion is a good approximation over this span (the Sun takes ~230 million years to orbit
// the galaxy); beyond it, curvature and measurement errors would take over, so the slider stops there.
import * as THREE from 'three';
import { COL, label, mono, serif } from './text.js';

export const YEAR_NOW = new Date().getUTCFullYear();
export const SPAN = 200000;
const EPS = 23.439 * Math.PI / 180;
export const PRECESSION_RATE = (50.29 / 3600) * Math.PI / 180; // general precession, rad/yr
export const ECL_POLE = new THREE.Vector3(0, -Math.sin(EPS), Math.cos(EPS)); // in ICRF equatorial coordinates
/** Where Earth's north pole points among the stars (ICRF unit vector), `years` from now. */
export const poleDir = (years: number, out = new THREE.Vector3()) => out.set(0, 0, 1).applyAxisAngle(ECL_POLE, -PRECESSION_RATE * years);

/** Moments along the way. Star encounters are computed from the same catalogue the app draws. */
export const MILESTONES: { y: number; id: string; title: string; sub: string }[] = [
  { y: -100000, id: 'plough-past', title: 'The Plough, 100,000 years ago', sub: 'Five of its stars travel together; the two at its ends do not' },
  { y: -13800, id: 'vega-past', title: 'Vega is the pole star', sub: 'The last Ice Age is ending' },
  { y: -4800, id: 'thuban', title: 'Thuban, in Draco, is the pole star', sub: 'Egypt’s first pyramids are about to rise' },
  { y: 2000, id: 'errai', title: 'Errai, in Cepheus, becomes the pole star', sub: 'Polaris has drifted away from the pole' },
  { y: 10000, id: 'barnard', title: 'Barnard’s Star at its closest', sub: '3.7 light-years from the Sun, down from 6' },
  { y: 12000, id: 'vega', title: 'Vega is the pole star', sub: 'Earth’s axis has swung halfway round' },
  { y: 27600, id: 'alphacen', title: 'Alpha Centauri at its closest', sub: '2.9 light-years away, and brighter than it is now' },
  { y: 65700, id: 'sirius', title: 'Sirius at its closest', sub: '7.5 light-years away, the brightest it will ever be' },
  { y: 100000, id: 'plough', title: 'The Plough has lost its shape', sub: 'Its end stars are leaving the group' },
];
const fmt = (n: number) => Math.round(n).toLocaleString('en-US');
export function calendar(y: number) { const yr = Math.round(YEAR_NOW + y); return yr > 0 ? `AD ${fmt(yr)}` : `${fmt(1 - yr)} BC`; }

/** The dial's scale: stretched near the present (fine control for the pole stars), faster toward ±200,000 years. */
const toU = (y: number) => Math.sign(y) * Math.sqrt(Math.min(1, Math.abs(y) / SPAN));
const fromU = (u: number) => Math.sign(u) * u * u * SPAN;

export function deepTime(onMilestone: (m: (typeof MILESTONES)[number]) => void) {
  let on = false, homing = false, years = 0, vel = 0, glide: { from: number; to: number; t0: number; dur: number; then?: () => void } | null = null;
  let readout: THREE.Sprite | null = null, readKey = '', note: { m: (typeof MILESTONES)[number]; until: number } | null = null, t = 0;
  const hud = new THREE.Group(); hud.visible = false;
  // the time dial: a ruler from the past to the future with a bright cursor; it follows your hand
  const DW = 1400, DH = 190, dc = document.createElement('canvas'); dc.width = DW; dc.height = DH;
  const dt2 = new THREE.CanvasTexture(dc); dt2.colorSpace = THREE.SRGBColorSpace; dt2.anisotropy = 8;
  const dial = new THREE.Sprite(new THREE.SpriteMaterial({ map: dt2, transparent: true, depthTest: false, depthWrite: false }));
  dial.renderOrder = 97; dial.scale.set(1.2, 1.2 * DH / DW, 1); hud.add(dial);
  let drawnX = -1, grabbed = false;
  let lift = 0; // raises the dial and its readout (the browser preview has a toolbar along the bottom)
  function drawDial() {
    const g = dc.getContext('2d')!, L = 70, Rr = DW - 70, cy = 92, X = (u: number) => L + (u + 1) / 2 * (Rr - L), x = X(toU(years));
    if (Math.abs(x - drawnX) < 0.5 && !grabbed) return; drawnX = x;
    g.clearRect(0, 0, DW, DH);
    g.fillStyle = 'rgba(6,8,12,0.9)'; g.beginPath(); g.roundRect(8, 18, DW - 16, DH - 30, 40); g.fill(); g.strokeStyle = 'rgba(244,241,234,0.18)'; g.lineWidth = 3; g.stroke();
    g.strokeStyle = 'rgba(244,241,234,0.28)'; g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(L, cy); g.lineTo(Rr, cy); g.stroke();
    g.strokeStyle = 'rgba(255,181,71,0.85)'; g.beginPath(); g.moveTo(X(0), cy); g.lineTo(x, cy); g.stroke(); // travelled
    g.textAlign = 'center'; g.font = `600 26px 'JetBrains Mono', monospace`;
    for (const t of [-200000, -100000, -50000, -10000, -1000, 0, 1000, 10000, 50000, 100000, 200000]) {
      const tx = X(toU(t)), big = t === 0; g.fillStyle = big ? '#ffb547' : 'rgba(244,241,234,0.6)';
      g.fillRect(tx - (big ? 2.5 : 1.5), cy - (big ? 26 : 16), big ? 5 : 3, big ? 52 : 32);
      g.fillText(t === 0 ? 'NOW' : `${t > 0 ? '+' : '−'}${Math.abs(t) >= 1000 ? Math.abs(t) / 1000 + 'K' : Math.abs(t)}`, tx, cy + 54);
    }
    g.fillStyle = 'rgba(244,241,234,0.45)'; g.font = `500 18px 'JetBrains Mono', monospace`; g.textAlign = 'left'; g.fillText('◂ PAST', L - 10, 44); g.textAlign = 'right'; g.fillText('FUTURE ▸', Rr + 10, 44);
    for (const m of MILESTONES) { g.fillStyle = 'rgba(143,232,255,0.9)'; g.beginPath(); g.arc(X(toU(m.y)), cy, 7, 0, Math.PI * 2); g.fill(); }
    // cursor: a bright knob with a halo
    const halo = g.createRadialGradient(x, cy, 0, x, cy, 44); halo.addColorStop(0, 'rgba(255,200,110,0.65)'); halo.addColorStop(1, 'rgba(255,181,71,0)');
    g.fillStyle = halo; g.beginPath(); g.arc(x, cy, 44, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#fff6e4'; g.beginPath(); g.arc(x, cy, grabbed ? 19 : 15, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#ffb547'; g.lineWidth = 5; g.stroke();
    dt2.needsUpdate = true;
  }

  function setReadout(head: THREE.Vector3, fwd: THREE.Vector3, camQ: THREE.Quaternion, pole: string) {
    const r100 = Math.round(years / 100) * 100;
    const big = Math.abs(years) < 50 ? 'Tonight' : `${years > 0 ? '+' : '−'}${fmt(Math.abs(r100))} years`;
    const when = Math.abs(years) < 50 ? 'pinch and drag sideways to travel in time' : calendar(r100);
    const key = big + when + (note?.m.id ?? '') + pole;
    if (key !== readKey) {
      readKey = key; if (readout) { hud.remove(readout); readout.material.map?.dispose(); readout.material.dispose(); }
      readout = label([
        mono('Deep time', 12, COL.amber, 4), serif(big, 46, COL.white), mono(when, 12, COL.dim, 2),
        ...(note ? [serif(note.m.title, 24, COL.amber, true), serif(note.m.sub, 18, COL.dim, true)] : pole ? [serif(`Pole star: ${pole}`, 20, COL.dim, true)] : []),
        mono('trails: each star’s path · blue coming closer · amber moving away', 9, COL.faint, 1.5),
      ], 0.25, { align: 'center', backdrop: true });
      readout.renderOrder = 96; hud.add(readout);
    }
    readout!.position.copy(head).addScaledVector(fwd, 1.5).add(new THREE.Vector3(0, -0.24 + lift, 0).applyQuaternion(camQ));
    dial.position.copy(head).addScaledVector(fwd, 1.5).add(new THREE.Vector3(0, -0.55 + lift, 0).applyQuaternion(camQ));
    drawDial();
  }

  return {
    hud,
    get on() { return on; },
    /** on, and not on its way back to tonight (what the buttons show) */
    get active() { return on && !homing; },
    get years() { return years; },
    /** start at now (the dial waits for your pinch-drag; pass `to` to glide out on its own), or end (glides home, then off) */
    toggle(to = 0, dur = 14) {
      // pressed again while gliding home: stay on, from wherever the stars are now
      if (!on || homing) { on = true; homing = false; hud.visible = true; vel = 0; glide = null; if (to !== 0) this.goTo(to, dur); return true; }
      homing = true; note = null;
      // off right away: the dial goes now, the stars glide back to tonight on their own
      hud.visible = false; grabbed = false;
      this.goTo(0, Math.min(2.5, 1 + Math.abs(years) / 80000), () => { on = false; homing = false; });
      return false;
    },
    /** eased glide to a year (scripted moves, and the intro) */
    goTo(to: number, dur: number, then?: () => void) { glide = { from: years, to: THREE.MathUtils.clamp(to, -SPAN, SPAN), t0: t, dur, then }; vel = 0; },
    /** move the dial by `du` (the full dial is 2 units wide): hands, mouse wheel, keys, touch. Cancels any glide. */
    pushU(du: number) { if (!on || homing) return; glide = null; vel = 0; years = fromU(THREE.MathUtils.clamp(toU(years) + du, -1, 1)); },
    /** set the dial to `u` (-1 past end … 0 now … 1 future end): grabbing it with the mouse */
    setU(u: number) { if (!on || homing) return; glide = null; vel = 0; years = fromU(THREE.MathUtils.clamp(u, -1, 1)); },
    /** where screen point (x, y) falls along the dial's track, as u (-1…1). With `strict`, null unless the point is on the dial. */
    uAt(x: number, y: number, cam: THREE.Camera, W: number, H: number, strict: boolean): number | null {
      if (!on || !hud.visible) return null;
      const q = cam.getWorldQuaternion(new THREE.Quaternion()), p = dial.getWorldPosition(new THREE.Vector3()), s = dial.getWorldScale(new THREE.Vector3());
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const scr = (w: THREE.Vector3) => { const c = w.project(cam); return [(c.x + 1) / 2 * W, (1 - c.y) / 2 * H]; };
      const half = s.x * (DW - 140) / DW / 2; // the track runs from x=70 to DW-70 on the dial canvas
      const [lx] = scr(p.clone().addScaledVector(right, -half)), [rx] = scr(p.clone().addScaledVector(right, half));
      const [, ty] = scr(p.clone().addScaledVector(up, s.y / 2)), [, by] = scr(p.clone().addScaledVector(up, -s.y / 2));
      if (strict && (y < Math.min(ty, by) - 8 || y > Math.max(ty, by) + 8 || x < Math.min(lx, rx) - 30 || x > Math.max(lx, rx) + 30)) return null;
      return THREE.MathUtils.clamp((x - lx) / (rx - lx) * 2 - 1, -1, 1);
    },
    /** let go with some speed (dial units per second): it coasts and slows */
    flingU(v: number) { if (!homing) vel = v; },
    set grabbed(b: boolean) { grabbed = b; },
    set lift(m: number) { lift = m; },
    tick(dt: number, head: THREE.Vector3, fwd: THREE.Vector3, camQ: THREE.Quaternion, pole: string) {
      t += dt; const prev = years;
      if (glide) {
        const k = Math.min(1, (t - glide.t0) / glide.dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        years = glide.from + (glide.to - glide.from) * e;
        if (k >= 1) { const g = glide; glide = null; years = g.to; g.then?.(); }
      } else if (Math.abs(vel) > 0.002) { years = fromU(THREE.MathUtils.clamp(toU(years) + vel * dt, -1, 1)); vel *= Math.pow(0.15, dt); }
      // passing a milestone: show it (and let the guide say it)
      for (const m of MILESTONES) if (on && !homing && (prev - m.y) * (years - m.y) <= 0 && prev !== years) { note = { m, until: t + 7 }; onMilestone(m); }
      if (note && (t > note.until || Math.abs(years - note.m.y) > Math.max(4000, Math.abs(note.m.y) * 0.25))) note = null;
      if (on) setReadout(head, fwd, camQ, pole);
    },
  };
}
export type DeepTime = ReturnType<typeof deepTime>;
