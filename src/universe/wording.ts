// Farside is an app (laptop and phone, with AR over the camera), not a headset experience. Parallax's universe was
// written for hands in XR, so its words say "pinch", "glance down", "reach". This turns them into app words at the
// one place text is drawn, and decides which recorded narration lines still make sense in the app.
export type InputMode = 'xr' | 'touch' | 'mouse';

let mode: InputMode = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse';
export const inputMode = () => mode;
export const setInputMode = (m: InputMode) => { mode = m; };

const keepCase = (src: string, word: string) =>
  src === src.toUpperCase() && /[A-Z]{2}/.test(src) ? word.toUpperCase() : src[0] === src[0].toUpperCase() ? word[0].toUpperCase() + word.slice(1) : word;

/** App wording for a piece of UI text. In an XR session (not offered by Farside) it is left as written. */
export function appWording(text: string): string {
  if (mode === 'xr' || !text) return text;
  const tap = mode === 'touch' ? 'tap' : 'click';
  const hold = mode === 'touch' ? 'press and hold' : 'click and hold';
  const rules: [RegExp, string][] = [
    [/pinch,? (?:and|\+) drag sideways/gi, 'drag sideways'],
    [/pinch,? (?:and|\+) drag/gi, 'drag'],
    [/pinch with both hands and pull them toward you/gi, 'scroll to fly'],
    [/pinch and hold/gi, hold],
    [/hold (?:the|a) pinch/gi, hold],
    [/a quick pinch(?: again)?/gi, `a ${tap}`],
    [/pinch your thumb and finger together/gi, tap],
    [/look at it and pinch/gi, tap + ' it'],
    [/or look at the handle and pinch/gi, ''],
    [/thumb and index finger, anywhere/gi, `${tap} anywhere`],
    [/pinch/gi, tap],
    [/glance down for your tools/gi, 'your tools are at the bottom'],
    [/look down: /gi, ''],
  ];
  let out = text;
  for (const [re, word] of rules) out = out.replace(re, (m) => (word ? keepCase(m, word) : word));
  return out.replace(/\s{2,}/g, ' ').replace(/ ·\s*·/g, ' ·').trim();
}

/** Narration lines that only make sense with hands in a headset. */
const XR_ONLY = /pinch|glance down|reach for|palm|hands|lean,? and look/i;

/**
 * Which recorded line to play in the app: the phone variant when one exists, the line itself when its words fit
 * an app, or nothing when it only makes sense in a headset.
 */
export function appLine(id: string, lines: Record<string, string>, has: (id: string) => boolean): string | null {
  if (mode === 'xr' || !id.startsWith('line:')) return id;
  const key = id.slice(5);
  if (has(`line:${key}-phone`)) return `line:${key}-phone`;
  const text = lines[key];
  return text && XR_ONLY.test(text) ? null : id;
}
