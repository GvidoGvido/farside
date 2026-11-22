// Canvas-rendered typography for labels and panels (crisp, cheap, works in XR).
import * as THREE from 'three';
import { appWording } from './wording.js';

export const FONT = {
  mono: "ui-monospace, 'SF Mono', Menlo, monospace",
  // names: the same face as the app (the name 'serif' is historical)
  serif: "'Google Sans Flex', 'Helvetica Neue', Arial, sans-serif",
  sans: "'Google Sans Flex', 'Helvetica Neue', Arial, sans-serif",
};
export const COL = { white: '#eaf3f3', dim: 'rgba(234,243,243,0.58)', faint: 'rgba(234,243,243,0.34)', amber: '#8ab4f8', cyan: '#8fe8ff', red: '#ff6a4d' };

export async function fontsReady() {
  try {
    await Promise.all([
      document.fonts.load(`500 40px ${FONT.mono}`), document.fonts.load(`500 40px ${FONT.serif}`), document.fonts.load(`600 40px ${FONT.serif}`),
      document.fonts.load(`600 40px ${FONT.sans}`),
    ]);
  } catch { /* fall back to system fonts */ }
}

type Run = { text: string; font: string; color: string; size: number; gap?: number; track?: number; upper?: boolean };
/** A sprite label made of stacked text runs. `height` is world height of the whole label. */
export function label(runs: Run[], height: number, opts: { align?: 'left' | 'center'; pad?: number; glow?: boolean; backdrop?: boolean } = {}): THREE.Sprite {
  const scale = 2, pad = (opts.pad ?? (opts.backdrop ? 30 : 8)) * scale;
  const c = document.createElement('canvas'), g = c.getContext('2d')!;
  const set = (r: Run) => { g.font = `${r.font.replace('{s}', String(r.size * scale))}`; };
  let w = 0, h = pad * 2;
  const lines = runs.map((r) => { const t = r.upper ? appWording(r.text).toUpperCase() : appWording(r.text); set(r); const m = g.measureText(t).width + (r.track || 0) * scale * t.length; w = Math.max(w, m); h += r.size * scale * 1.18 + (r.gap || 0) * scale; return t; });
  c.width = Math.ceil(w + pad * 2); c.height = Math.ceil(h);
  if (opts.backdrop) {
    // a clean rounded glass panel behind the text: readable over any sky
    const i = pad * 0.45;
    g.fillStyle = 'rgba(20,22,26,0.7)'; g.beginPath(); g.roundRect(i, i, c.width - i * 2, c.height - i * 2, Math.min((c.height - i * 2) / 2, 22 * scale)); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.09)'; g.lineWidth = scale; g.stroke();
  }
  let y = pad;
  runs.forEach((r, i) => {
    set(r); g.fillStyle = r.color; g.textBaseline = 'top';
    if (opts.glow) { g.shadowColor = r.color; g.shadowBlur = 10 * scale; }
    const t = lines[i];
    const tw = g.measureText(t).width + (r.track || 0) * scale * t.length;
    let x = opts.align === 'center' ? (c.width - tw) / 2 : pad;
    if (r.track) { for (const ch of t) { g.fillText(ch, x, y); x += g.measureText(ch).width + r.track * scale; } }
    else g.fillText(t, x, y);
    y += r.size * scale * 1.18 + (r.gap || 0) * scale;
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false });
  const s = new THREE.Sprite(mat);
  s.scale.set((height * c.width) / c.height, height, 1);
  s.center.set(opts.align === 'center' ? 0.5 : 0, 0.5);
  s.renderOrder = 20;
  return s;
}
// small print on 3D labels: the app's own face, sentence case (the name 'mono' is historical)
export const mono = (text: string, size: number, color = COL.white, _track = 1.5): Run => ({ text, font: `450 {s}px ${FONT.sans}`, color, size: size * 1.12, upper: false });
export const serif = (text: string, size: number, color = COL.white, italic = false): Run => ({ text, font: `500 {s}px ${FONT.serif}`, color, size: size * 0.84 });

/** A flat panel drawn with a callback on a canvas, returned as a mesh of world width `w`. */
export function panel(wPx: number, hPx: number, wWorld: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, ss = 1) {
  // ss: supersampling, so text stays crisp on a headset (drawn at ss× the pixels, same layout)
  const c = document.createElement('canvas'); c.width = Math.round(wPx * ss); c.height = Math.round(hPx * ss);
  const g = c.getContext('2d')!; g.scale(ss, ss);
  draw(g, wPx, hPx);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(wWorld, (wWorld * hPx) / wPx), mat);
  m.renderOrder = 30;
  return { mesh: m, redraw: () => { g.clearRect(0, 0, wPx, hPx); draw(g, wPx, hPx); tex.needsUpdate = true; } };
}
/** Word-wrap helper: draws text inside width, returns the y after the last line. */
export function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number) {
  text = appWording(text);
  const words = text.split(' '); let line = '';
  for (const w of words) {
    const t = line ? line + ' ' + w : w;
    if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y); y += lh; line = w; } else line = t;
  }
  if (line) { g.fillText(line, x, y); y += lh; }
  return y;
}
export function tracked(g: CanvasRenderingContext2D, text: string, x: number, y: number, track: number) {
  text = appWording(text);
  for (const ch of text) { g.fillText(ch, x, y); x += g.measureText(ch).width + track; }
  return x;
}
