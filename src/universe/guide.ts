// Voice guide (Web Speech API) and the always-available help card.
import * as THREE from 'three';
import { COL, FONT, panel, tracked, wrap } from './text.js';
import { sfx } from './sfx.js';
import { CONST, STAR } from './facts.js';
import { historyEvent, yearLabel } from './data.js';
import type { StarRaw } from './inspect.js';
import { appLine } from './wording.js';

let on = true, voice: SpeechSynthesisVoice | null = null;
// pre-rendered neural narration (scripts/voice: Kokoro TTS) — played in preference to the browser's voice
let manifest: Record<string, string> = {};
let current: HTMLAudioElement | null = null, seq: string[] = [], pending: string | null = null;
const done = () => { current = null; sfx.duck(false); if (pending) { const p = pending; pending = null; setTimeout(() => { if (!current) narrator.play(p); }, 900); } };
fetch(`${import.meta.env.BASE_URL}voice/manifest.json`).then((r) => (r.ok ? r.json() : {})).then((m) => { manifest = m; }).catch(() => { /* none */ });
export const voiceId = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const synth = typeof speechSynthesis !== 'undefined' ? speechSynthesis : null;
function pickVoice() {
  if (!synth) return;
  const vs = synth.getVoices().filter((v) => /^en/i.test(v.lang));
  // prefer calm, natural voices when the platform has them
  voice = vs.find((v) => /Daniel|Serena|Google UK English Male|Samantha|Google US English/i.test(v.name)) || vs[0] || null;
}
if (synth) { pickVoice(); synth.addEventListener?.('voiceschanged', pickVoice); }
try { on = localStorage.getItem('px-voice') !== 'off'; } catch { /* storage blocked */ }

export const narrator = {
  get available() { return !!synth; },
  get on() { return on; },
  toggle() { on = !on; try { localStorage.setItem('px-voice', on ? 'on' : 'off'); } catch { /* ignore */ } if (!on) this.stop(); return on; },
  /** Play a recorded clip if we have one; otherwise fall back to the browser voice only when `fallback` is given. */
  play(id: string, fallback?: string) {
    if (!on) return;
    // in the app, a line about hands in a headset is replaced by its phone version, or left out
    const line = appLine(id, LINES, (i) => !!manifest[voiceId(i)]);
    if (!line) return;
    id = line;
    const file = manifest[voiceId(id)];
    this.stop();
    if (file) { const a = new Audio(`${import.meta.env.BASE_URL}voice/${file}`); a.volume = 0.95; sfx.route(a); current = a; sfx.duck(true); a.onended = () => { if (current === a) done(); }; a.onerror = () => { if (current === a) done(); }; a.play().catch(() => { if (current === a) done(); }); return; }
    if (fallback) this.say(fallback);
  },
  say(text: string, priority = false) {
    if (!synth || !on || !text) return;
    if (priority) synth.cancel();
    const u = new SpeechSynthesisUtterance(text.replace(/[◢·]/g, ',').replace(/≈/g, 'about ').replace(/×/g, ' times ').replace(/\bly\b/g, 'light-years').replace(/\bAU\b/g, 'astronomical units').replace(/°/g, ' degrees').replace(/′/g, ' arc-minutes').replace(/″/g, ' arc-seconds').replace(/\bmag\b/g, 'magnitude'));
    if (voice) u.voice = voice;
    u.rate = 0.96; u.pitch = 0.95; u.volume = 0.9;
    synth.speak(u);
  },
  /** Let the current reading fade out gently, then stop. */
  fade(ms = 1200) { const a = current; if (!a) return; const v0 = a.volume, t0 = performance.now(); const step = () => { if (current !== a) return; const k = Math.min(1, (performance.now() - t0) / ms); a.volume = v0 * (1 - k); if (k < 1) requestAnimationFrame(step); else this.stop(); }; step(); },
  /** Something is being read right now. */
  get busy() { return !!current; },
  /** A side remark: never cuts into a reading. Waits for it to finish (only the latest remark is kept). */
  hint(id: string) { if (!on) return; if (current) pending = id; else this.play(id); },
  stop() { seq = []; pending = null; synth?.cancel(); if (current) { current.pause(); current = null; sfx.duck(false); } },
  /** Several recorded pieces in a row (used to assemble sentences for thousands of planet-hosting stars). */
  playSeq(ids: string[]) {
    if (!on) return;
    this.stop();
    const files = ids.map((i) => manifest[voiceId(i)]).filter(Boolean);
    if (!files.length) return;
    seq = files.slice(1);
    const next = (file: string) => {
      const a = new Audio(`${import.meta.env.BASE_URL}voice/${file}`); a.volume = 0.95; sfx.route(a); current = a;
      a.onended = () => { if (current !== a) return; const f = seq.shift(); if (f) next(f); else done(); };
      a.onerror = () => { if (current === a) done(); }; a.play().catch(() => { if (current === a) a.onended?.(new Event('ended')); });
    };
    sfx.duck(true); next(files[0]);
  },
};

/** The timeless part of a panel, for pre-recording: no numbers that drift (planet distances etc.). */
export function recordedScript(kind: string, info: { title: string; sub?: string; stats: [string, string][]; story?: string; facts?: string[]; star?: StarRaw }) {
  const pick = (k: string) => info.stats.find(([a]) => a.toLowerCase().startsWith(k))?.[1];
  const clean = (t: string) => t.replace(/ °C/g, ' degrees Celsius').replace(/CO₂/g, 'carbon dioxide').replace(/\b1 km\b/g, '1 kilometre').replace(/(\d) km\b/g, '$1 kilometres').replace(/(\d) m\b/g, '$1 metres').replace(/(\d) cm\b/g, '$1 centimetres').replace(/\s+/g, ' ').replace(/\s*\(mag ([\d.]+)\)/g, ', magnitude $1').replace(/\b1 metres/g, '1 metre').replace(/R\/B\b/g, 'rocket body').replace(/≈/g, 'about ').replace(/×/g, ' times ').replace(/\bly\b/g, 'light-years').replace(/°/g, ' degrees').replace(/ · /g, ', ');
  const parts: string[] = [];
  if (kind === 'star' && info.star) return clean(starScript(info.star));
  if (kind === 'artifact') return clean([`${info.title}.`, info.sub ? `${info.sub}.` : '', info.story || '', ...(info.facts || [])].filter(Boolean).join(' '));
  // the black hole gets a short, curated reading: the card holds the rest
  if (kind === 'dso' && info.title === 'Sagittarius A*') return 'Sagittarius A*. The black hole at the heart of our galaxy, four million times the mass of the Sun. Dust hides it from your eyes, but in 2022, radio telescopes on four continents, working together, photographed its shadow.';
  if (kind === 'star') {
    const what = (info.sub || '').split(' · ').pop() || 'star', d = pick('distance');
    parts.push(`${info.title}: ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}${d ? `, ${d} away` : ''}.`);
    const lum = pick('brightness')?.replace('× Sun', '').trim();
    if (lum) parts.push(+lum.replace(/,/g, '') >= 1.5 ? `It shines about ${lum} times brighter than the Sun.` : +lum.replace(/,/g, '') < 0.7 ? 'It is dimmer than our Sun.' : 'It is about as bright as our Sun.');
  } else if (kind === 'satellite') {
    const launched = pick('launched')?.split(' · ')[0];
    const spoken = info.title === 'ISS' ? 'The International Space Station' : info.title === 'CSS' ? 'China’s Tiangong space station' : info.title.replace(/\b([A-Z])([A-Z]{3,})\b/g, (_m, x: string, y: string) => x + y.toLowerCase());
    parts.push(`${spoken}.`, info.facts?.[0] || '', launched && launched !== '—' ? `Launched in ${launched}.` : '', info.facts?.[1] || '');
    return clean(parts.filter(Boolean).join(' '));
  } else if (kind === 'comet') {
    const per = pick('closest to sun')?.split(' (')[0];
    const when = per ? new Date(per + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '';
    parts.push(`Comet ${info.title}${info.sub ? `, ${info.sub}` : ''}.`, when ? `It swings closest to the Sun on ${when}.` : '', info.story || '');
    return clean(parts.filter(Boolean).join(' '));
  } else if (kind === 'asteroid') {
    const miss = (pick('miss distance') || '').replace(/(\S+) × Moon/, '$1 times the distance to the Moon');
    const cp = pick('closest pass'), close = cp ? new Date(cp).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : '', v = pick('speed vs earth');
    parts.push(`Asteroid ${info.title}: ${(info.sub || '').replace('≈', 'about ')}.`, close ? `Its closest pass to Earth: ${close}, at ${miss}.` : '', v ? `It moves at ${v.replace('km/s', 'kilometres a second')} relative to us.` : '', info.story || '');
    return clean(parts.filter(Boolean).join(' '));
  } else parts.push(`${kind === 'sun' || kind === 'moon' ? 'The ' : ''}${info.title}.`, info.sub ? `${info.sub}.` : '');
  if (kind === 'dso') { const d = pick('distance'); if (d) parts.push(`About ${d} away.`); }
  // facts that repeat the subtitle are dropped; probe stories carry live numbers, so they are not recorded
  const words = (t: string) => new Set(t.toLowerCase().match(/[a-z]{4,}/g) || []);
  const sw = words(info.sub || '');
  const fresh = (info.facts || []).filter((f) => [...words(f)].filter((w) => sw.has(w)).length < 3);
  if (info.story && (kind === 'satellite' || kind === 'comet')) parts.push(info.story);
  parts.push(...fresh.slice(0, 2));
  return clean(parts.filter(Boolean).join(' ').replace(/\.\./g, '.'));
}
// ---------------------------------------------------------------- star narration, written from each star's own numbers
const GREEK_WORD: Record<string, string> = { Alp: 'Alpha', Bet: 'Beta', Gam: 'Gamma', Del: 'Delta', Eps: 'Epsilon', Zet: 'Zeta', Eta: 'Eta', The: 'Theta', Iot: 'Iota', Kap: 'Kappa', Lam: 'Lambda', Mu: 'Mu', Nu: 'Nu', Xi: 'Xi', Omi: 'Omicron', Pi: 'Pi', Rho: 'Rho', Sig: 'Sigma', Tau: 'Tau', Ups: 'Upsilon', Phi: 'Phi', Chi: 'Chi', Psi: 'Psi', Ome: 'Omega' };
/** "28Eta Ori" → "Eta Orionis", "Del2Lyr" → "Delta-2 Lyrae", "61 Cyg" → "61 Cygni". */
export function spokenDesignation(s: string): string | null {
  const b = s.match(/^(\d+)?\s*([A-Z][a-z]{1,2})(\d)?\s*([A-Z][A-Za-z]{2})$/);
  if (b && GREEK_WORD[b[2]] && CONST[b[4]]) return `${GREEK_WORD[b[2]]}${b[3] ? '-' + b[3] : ''} ${CONST[b[4]][1]}`;
  const f = s.match(/^(\d+)\s*([A-Z][A-Za-z]{2})$/); if (f && CONST[f[2]]) return `${f[1]} ${CONST[f[2]][1]}`;
  return null;
}
const hashStr = (s: string) => { let h = 2166136261; for (const ch of s) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
const num = (n: number) => (n >= 100 ? Math.round(n / (n >= 1000 ? 100 : 10)) * (n >= 1000 ? 100 : 10) : n >= 10 ? Math.round(n) : Math.round(n * 10) / 10).toLocaleString('en-US');
const ORBITS: [number, string][] = [[9.5, 'beyond the orbit of Saturn'], [5.2, 'out past Jupiter'], [2.8, 'into the asteroid belt'], [1.52, 'past the orbit of Mars'], [1, 'past the Earth'], [0.72, 'past Venus'], [0.39, 'past Mercury']];

export function starScript(r: StarRaw): string {
  const h = hashStr(r.n), pick = <T,>(a: T[], k = 0) => a[(h >>> (k * 3)) % a.length];
  const des = spokenDesignation(r.bf || r.n) || spokenDesignation(r.n);
  const proper = !/^\d|^[A-Z][a-z]{1,2}\d?\s?[A-Z][a-z]{2}$/.test(r.n) && !spokenDesignation(r.n);
  const con = CONST[r.con]?.[0];
  const name = proper ? r.n : des || r.n;
  const out: string[] = [];
  // 1 · who, and where
  if (proper && des) out.push(pick([`${name}, also called ${des}.`, `This is ${name}, in ${con || 'this part of the sky'}.`, `${name}. Astronomers call it ${des}.`]));
  else out.push(con ? pick([`${name}, a star in ${con}.`, `This is ${name}, in the constellation ${con}.`]) : `${name}.`);
  // 2 · what kind of star, from its class and its numbers
  const cls = r.sp.match(/(Ia|Ib|III|II|IV|V|I)/)?.[1] || (r.R > 60 ? 'I' : r.R > 6 ? 'III' : 'V');
  const T = Math.round(r.T / 100) * 100, hot = r.T / 5772, wide = num(r.R), letter = (r.sp.trim()[0] || '').toUpperCase();
  const reach = ORBITS.find(([au]) => r.R * 0.00465 > au)?.[1];
  if (/^I[ab]?$/.test(cls)) {
    out.push(pick([`A supergiant, roughly ${wide} times as wide as the Sun.`, `A supergiant: one of the biggest kinds of star there is, roughly ${wide} times the Sun's width.`], 1));
    if (reach && !/orbit|swallow/.test((STAR[r.n] || []).join(' '))) out.push(`Put it where our Sun is, and it would reach ${reach}.`);
  } else if (cls === 'II' || cls === 'III') {
    out.push(pick([`An ageing giant, swollen to roughly ${wide} times the Sun's width.`, `A giant star late in its life, about ${wide} times wider than the Sun.`, `It has run low on fuel and swollen into a giant, about ${wide} times the size of the Sun.`], 1));
    if (reach && !/orbit|swallow/.test((STAR[r.n] || []).join(' '))) out.push(`In place of the Sun, it would reach ${reach}.`);
  } else if (cls === 'IV') {
    out.push(pick([`A subgiant: it has used up the hydrogen in its core, and is starting to swell.`, `It is just leaving the prime of its life, beginning to swell into a giant.`], 1));
  } else if (letter === 'O' || letter === 'B' || r.T > 10500) {
    out.push(pick([`A hot, young star. Its surface burns at about ${num(T)} degrees, ${num(hot)} times hotter than the Sun's.`, `Blue-white and fierce: about ${num(T)} degrees at the surface. Stars this hot burn out in a few hundred million years.`], 1));
  } else if (letter === 'A' || r.T > 7400) {
    out.push(pick([`A white star, a little bigger and hotter than the Sun, at about ${num(T)} degrees.`, `Its white light comes from a surface at about ${num(T)} degrees, hotter than our Sun's.`], 1));
  } else if (letter === 'F' || r.T > 6000) {
    out.push(pick([`A yellow-white star, slightly hotter than the Sun.`, `Slightly bigger and hotter than our Sun, it shines a yellow-white.`], 1));
  } else if (letter === 'G' || r.T > 5200) {
    out.push(pick([`A yellow star much like our own Sun.`, `In size and colour, it is very close to a twin of our Sun.`], 1));
  } else if (letter === 'K' || r.T > 3800) {
    out.push(pick([`An orange dwarf, smaller and cooler than the Sun. Stars like this outlive the Sun by tens of billions of years.`, `A small orange star. It burns its fuel so slowly that it will still shine long after our Sun has died.`], 1));
  } else {
    out.push(pick([`A red dwarf, the most common kind of star in the galaxy. It will keep shining for trillions of years.`, `A small, cool red dwarf: barely ${num(r.R * 100)} percent of the Sun's width, and it will outlive every other kind of star.`], 1));
  }
  // 3 · how bright, in words that mean something
  if (r.L >= 2) out.push(pick([`It gives off as much light as ${num(r.L)} Suns.`, `It shines about ${num(r.L)} times brighter than the Sun.`, `${num(r.L)} Suns' worth of light.`], 2));
  else if (r.L < 0.05) out.push(`It gives off less than ${r.L < 0.01 ? 'a hundredth' : 'a twentieth'} of the Sun's light.`);
  // 4 · the look-back: the line that is different for every star
  const [ey, ev] = historyEvent(r.left), y = yearLabel(r.left), gap = Math.round(r.left - ey);
  const close = gap <= Math.max(2, (2026 - r.left) * 0.04), ongoing = /\b(were|was being|was writing|were building|was splitting|was ending|were starting)\b/.test(ev);
  if (r.ly < 1e5 && ev !== 'last year') {
    if (close || ongoing) out.push(pick([`The light entering your eyes left it in ${y}, around when ${ev}.`, `This light set out in ${y}. Around then, ${ev}.`, `It has been travelling to you since ${y}, when ${ev}.`], 3));
    else if (r.ly < 60) out.push(pick([`The light you are seeing left it ${Math.round(r.ly)} years ago, in ${y}.`, `This light set out ${Math.round(r.ly)} years ago, in ${y}.`], 3));
    else out.push(pick([`The light entering your eyes left it in ${y}, ${num(gap)} years after ${ev}.`, `This light set out in ${y}: ${num(gap)} years after ${ev}.`], 3));
  }
  // 5 · its own story, if it is a famous one
  out.push(...(STAR[r.n] || []).slice(0, 2));
  if (r.planets) out.push(r.planets === 1 ? 'It has a planet of its own.' : `It has ${r.planets} known planets.`);
  // 6 · the end, said only where it is the interesting part
  if (r.fate === 'Supernova' && !/supernova/i.test(out.join(' '))) out.push(pick([`One day, it will explode as a supernova.`, `It will end its life in a supernova.`], 4));
  else if ((cls === 'III' || cls === 'II') && h % 3 === 0) out.push(`It will shed its outer layers, and end as a white dwarf.`);
  // 7 · what you are actually seeing
  if (r.mag > 6.2) out.push(pick([`It is too faint for your eyes alone. The marker shows exactly where it is.`, `Your eyes cannot pick it out; it is there, all the same.`], 5));
  else if (r.mag < 1.3) out.push(pick([`One of the brightest stars in your sky.`, `Few stars in the night sky outshine it.`], 5));
  if (r.ly < 25) out.push(`From there, our Sun would be just ${r.sunMag < 2.2 ? 'one more bright' : r.sunMag < 4 ? 'an ordinary' : 'a faint'} star in its sky.`);
  return out.join(' ').replace(/ °/g, ' degrees');
}
export const GENERIC: Record<string, string> = {
  satellite: 'A satellite, or something left behind by one. You can see it only because it is still in sunlight, high above you, while you stand in the dark.',
  comet: 'A comet: a mountain of ice and dust from the edge of the solar system. As it nears the Sun, sunlight boils it into a tail that always points away from the Sun.',
  asteroid: 'A near-Earth asteroid, tracked every night by NASA’s planetary-defence surveys. It is passing us safely.',
  exohost: 'A star with planets of its own, found by watching its light dim or wobble as they pass.',
};
/** Spoken pieces for the ~4,800 planet-hosting stars: count + discoverer + distance, assembled at runtime. */
export const EXO_COUNT = ['', 'A star with one known planet.', 'A star with two known planets.', 'A star with three known planets.', 'A star with four known planets.', 'A star with five known planets.', 'A star with six known planets.', 'A star with seven known planets.', 'A star with eight known planets — the most of any system we know, apart from our own.'];
export const EXO_DIST: [number, string][] = [[30, 'It is one of our close neighbours, less than thirty light-years away.'], [100, 'It lies less than a hundred light-years away.'], [500, 'It lies a few hundred light-years away.'], [2000, 'It lies more than five hundred light-years away.'], [8000, 'It lies thousands of light-years away.'], [1e9, 'It lies so far away that its light set out before history began.']];
export const exoDistId = (ly: number) => `exo-dist:${EXO_DIST.findIndex(([l]) => ly < l)}`;
// ---------------------------------------------------------------- planetary systems: each one described from its own planets
const KINDS = ['a rocky world about the size of Earth', 'a super-Earth: rocky, but bigger than ours', 'a mini-Neptune, wrapped in thick gas', 'about the size of Neptune', 'a gas giant, like Jupiter', 'a giant even bigger than Jupiter'];
const EXO_ORBITS = ['racing around its star in less than a day', 'with a year that lasts just a few days', 'circling its star in a few weeks', 'with a year roughly as long as ours', 'far out, taking many years for one orbit', ''];
export const EXO_STAR = ['It orbits a small, cool red dwarf.', 'Its star is an orange dwarf, a little smaller and cooler than the Sun.', 'Its star is much like our own Sun.', 'Its star is a little hotter and brighter than the Sun.', 'Its star is a hot, white star, far brighter than the Sun.'];
export const EXO_HEAT = ['It is colder than anywhere on Earth.', 'Its temperature is in the range where liquid water could exist.', 'It is hotter than boiling water.', 'It is far hotter than any oven.', 'It is hot enough to melt rock.'];
export const EXO_METHOD: Record<string, string> = {
  Transit: 'It was found from the tiny dip in starlight, each time the planet crossed in front of its star.',
  'Radial Velocity': 'It was found from its star’s tiny wobble, tugged back and forth by the planet.',
  Microlensing: 'It was found when its star briefly magnified the light of a star far behind it, like a lens.',
  Imaging: 'It is one of the rare planets ever photographed directly.',
  Astrometry: 'It was found by measuring the tiny sideways wobble of its star.',
  timing: 'It was found from tiny shifts in the timing of its star’s signals.',
  other: 'It was found from subtle changes in its star’s light.',
};
export function exoKindText(k: number, o: number, many: boolean) {
  return `${many ? 'Its largest planet' : 'Its planet'} is ${KINDS[k]}${EXO_ORBITS[o] ? `, ${EXO_ORBITS[o]}` : ''}.`;
}
const kindOf = (rk?: number | null) => (rk == null ? -1 : rk < 1.25 ? 0 : rk < 2 ? 1 : rk < 4 ? 2 : rk < 8 ? 3 : rk < 15 ? 4 : 5);
const orbitOf = (per?: number | null) => (per == null ? 5 : per < 1 ? 0 : per < 10 ? 1 : per < 100 ? 2 : per < 700 ? 3 : 4);
const starOf = (t?: number | null) => (t == null ? -1 : t < 3900 ? 0 : t < 5300 ? 1 : t < 6000 ? 2 : t < 7500 ? 3 : 4);
const heatOf = (t?: number | null) => (t == null ? -1 : t < 150 ? 0 : t <= 320 && t >= 180 ? 1 : t < 180 ? -1 : t < 600 ? 2 : t < 1300 ? 3 : 4);
export const methodKey = (m?: string) => (!m ? 'other' : EXO_METHOD[m] ? m : /Timing|Pulsar/i.test(m) ? 'timing' : 'other');
/** The clip ids that make up one system's narration, in order. */
export function exoClips(h: { n: number; rk?: number | null; per?: number | null; eqt?: number | null; m?: string; teff?: number | null; fac: string; yr: number; ly: number }) {
  const ids = [`exo-n:${Math.min(8, h.n)}`];
  const k = kindOf(h.rk); if (k >= 0) ids.push(`exo-kind:${k}-${orbitOf(h.per)}-${h.n > 1 ? 'm' : 's'}`);
  const heat = heatOf(h.eqt); if (heat >= 0) ids.push(`exo-heat:${heat}`);
  const st = starOf(h.teff); if (st >= 0) ids.push(`exo-star:${st}`);
  ids.push(`exo-method:${methodKey(h.m)}`, `exo-fac:${h.fac}`, `exo-yr:${h.yr}`, exoDistId(h.ly));
  return ids;
}
/** Every piece, for the recording script. */
export function exoPieces(years: number[]) {
  const out: { id: string; text: string }[] = [];
  KINDS.forEach((_, k) => EXO_ORBITS.forEach((_, o) => { for (const m of ['s', 'm']) out.push({ id: `exo-kind:${k}-${o}-${m}`, text: exoKindText(k, o, m === 'm') }); }));
  EXO_STAR.forEach((t, i) => out.push({ id: `exo-star:${i}`, text: t }));
  EXO_HEAT.forEach((t, i) => out.push({ id: `exo-heat:${i}`, text: t }));
  for (const [k, t] of Object.entries(EXO_METHOD)) out.push({ id: `exo-method:${k}`, text: t });
  for (const y of new Set(years)) out.push({ id: `exo-yr:${y}`, text: `That was in ${y}.` });
  return out;
}
export function facilityWords(f: string) {
  const short: Record<string, string> = { 'Transiting Exoplanet Survey Satellite (TESS)': 'NASA’s TESS satellite', Kepler: 'NASA’s Kepler space telescope', K2: 'Kepler’s second mission, K2', 'Multiple Observatories': 'several observatories working together', 'Multiple Facilities': 'several observatories working together', 'European Space Agency (ESA) Gaia Satellite': 'the European Gaia satellite', KMTNet: 'the Korean Microlensing Telescope Network', OGLE: 'the OGLE survey', MOA: 'the MOA survey', CoRoT: 'the French CoRoT satellite', 'Next-Generation Transit Survey (NGTS)': 'the Next-Generation Transit Survey' };
  return `The discovery was made by ${short[f] || f.replace(/\(.*\)/, '').trim()}.`;
}

export const LINES: Record<string, string> = {
  'tut-0': 'Look at a bright star, or a planet. It locks on by itself.',
  'tut-1': 'Now pinch your thumb and finger together, to open it.',
  'tut-1-phone': 'Now tap, to open it.',
  'tut-2': 'Pinch, and drag, to spin it around. A quick pinch closes it.',
  'tut-2-phone': 'Drag to spin it around. Tap to close it.',
  'tut-4': 'Glance down, and reach for the tools at your lap. Try Star drift.',
  'tut-4-phone': 'Your tools are at the bottom of the screen. Try the time-lapse.',
  help: 'Drag to look around. Click anything, a star, a planet, a peak or a town, to open it, and ask about it. Every card can take you there. Travel, at the top, goes anywhere on Earth, or out to the planets.',
  lapse: 'Watch the next ten hours of sky. The stars are fixed. It is the Earth that turns.',
  space: 'This is space, to scale in direction and distance. Every star sits where it really is. Scroll to fly, and drag to look around.',
  'voice-on': 'Voice guide on.',
  edge: 'You have left every star we have measured. Beyond here, the map is blank. The stars around you now are real in kind, but not in place. The beacon behind you is the Sun. Click and hold it, and you will glide home. Somewhere out here, six discoveries are waiting.',
  cmb: 'This is the oldest light in the universe. It set out thirteen point eight billion years ago, just three hundred and eighty thousand years after the Big Bang, when space first became clear enough for light to cross it. It reaches you from every direction at once. Those faint ripples, warmer and cooler by a hundred-thousandth of a degree, are the seeds of every galaxy, every star, and of you.',

  palm: 'Tip: turn a hand palm up, and the object will float down to rest above it.',
  'iss-now': 'The International Space Station is passing over you right now.',
  'css-now': 'China\'s Tiangong space station is passing over you right now.',
  welcome: 'Welcome to Farside. This is where you are, all the way out. The ground around you, every peak and town named, and the real sky above it. Ask about anything you see, and go there.',
  epoch: 'Star drift. Every star you see is moving, and so is the axis of the Earth. Drag sideways to travel up to two hundred thousand years, into the past, or the future.',
  'epoch-thuban': 'Five thousand years ago, the pole star was Thuban, in the constellation of Draco.',
  'epoch-vega-past': 'At the end of the last Ice Age, the bright star Vega marked the north.',
  'epoch-errai': 'In two thousand years, Polaris hands the pole to Errai, in Cepheus.',
  'epoch-barnard': 'In ten thousand years, Barnard\'s Star makes its closest pass, less than four light-years from the Sun.',
  'epoch-vega': 'In twelve thousand years, Vega becomes the pole star.',
  'epoch-alphacen': 'In about twenty-eight thousand years, Alpha Centauri comes closest, under three light-years away.',
  'epoch-sirius': 'In sixty-five thousand years, Sirius comes closest, and shines its brightest.',
  'epoch-plough': 'The Plough is coming apart. Its middle five stars travel together. The two at its ends do not.',
  'epoch-plough-past': 'A hundred thousand years ago, the Plough looked like this. Its middle five stars travel together. The two at its ends do not.',
};

/** What the narrator reads for a panel: the essentials, not every number. */
export function narration(info: { kicker: string; title: string; sub?: string; stats: [string, string][]; story?: string; facts?: string[]; star?: StarRaw }) {
  const pick = (k: string) => info.stats.find(([a]) => a.toLowerCase().startsWith(k))?.[1];
  const dist = pick('distance') || pick('from earth') || pick('from you') || pick('now');
  const parts = [`${info.title}.`, info.sub ? `${info.sub}.` : '', dist ? `Distance: ${dist}.` : '', info.story || '', info.facts?.[0] || ''];
  return parts.filter(Boolean).join(' ');
}

export function helpCard(phone: boolean) {
  const rows: [string, string][] = phone
    ? [['Point', 'Hold the phone up to the sky; it follows the real one.'], ['Aim', 'Put something in the centre ring — it locks on by itself.'], ['Tap', 'Open it. Drag to spin it. Tap again to close.'], ['Line up', 'Off a little? Drag sideways on the sky to turn north. Two fingers match the zoom.'], ['Toolbar', '3D space · horizon · time-lapse · voice · help, at the bottom.']]
    : [['Look', 'Drag to look around; scroll to zoom. What sits in the middle locks on by itself.'], ['Open', 'Click anything: a star, planet, peak, town or landmark. Its facts branch off it, and you can ask about it.'], ['Travel', 'Every card can take you there. Or use Travel at the top: any place on Earth by name, or out to the planets.'], ['Here · Space', 'Here is where you stand. Space is the universe to scale: scroll to fly, drag to steer.'], ['Ask', 'The bar at the bottom: what you can see, the weather, or “take me to Zermatt”.'], ['Layers', 'All the stars, clouds, star drift, a time-lapse, and Save this place for use with no signal.']];
  // lay out once on a scratch canvas to find the height the text needs, then draw at exactly that size (nothing cut off)
  const W0 = 1000;
  const layout = (g: CanvasRenderingContext2D, W: number, draw: boolean) => {
    let y = 210;
    for (const [k, v] of rows) {
      if (draw) { g.strokeStyle = 'rgba(244,241,234,0.14)'; g.lineWidth = 2; g.beginPath(); g.moveTo(44, y); g.lineTo(W - 44, y); g.stroke(); g.font = `500 26px ${FONT.mono}`; g.fillStyle = COL.amber; tracked(g, k.toUpperCase(), 44, y + 22, 3); }
      g.font = `400 34px ${FONT.sans}`; g.fillStyle = draw ? 'rgba(244,241,234,0.9)' : 'rgba(0,0,0,0)';
      y = Math.max(y + 96, wrap(g, v, 330, y + 18, W - 380, 42) + 22);
    }
    g.font = `italic 400 34px ${FONT.serif}`; g.fillStyle = draw ? '#f7e6c4' : 'rgba(0,0,0,0)';
    y = wrap(g, 'Answers come from the real sky and the real map, worded by AI on your device. The voice guide reads aloud; mute it in Layers.', 44, y + 16, W - 88, 42);
    if (draw) { g.font = `500 22px ${FONT.mono}`; g.fillStyle = 'rgba(244,241,234,0.5)'; tracked(g, 'CLICK ANYWHERE TO CLOSE', 44, y + 34, 3); }
    return y + 100;
  };
  const scratch = document.createElement('canvas').getContext('2d')!;
  const H0 = Math.ceil(layout(scratch, W0, false));
  const p = panel(W0, H0, 0.42, (g, W, H) => {
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(6,8,12,0.9)'; g.beginPath(); g.roundRect(4, 4, W - 8, H - 8, 34); g.fill();
    g.strokeStyle = 'rgba(244,241,234,0.22)'; g.lineWidth = 2; g.stroke();
    g.fillStyle = COL.amber; g.fillRect(44, 52, 46, 4); g.font = `500 22px ${FONT.mono}`; g.textBaseline = 'top'; tracked(g, 'HOW TO', 104, 42, 4);
    g.fillStyle = COL.white; g.font = `400 84px ${FONT.serif}`; g.fillText('Using Parallax', 44, 84);
    // close button, top right
    const cx = W - 84, cy = 84; g.fillStyle = 'rgba(244,241,234,0.1)'; g.beginPath(); g.arc(cx, cy, 40, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(244,241,234,0.75)'; g.lineWidth = 3; g.stroke();
    g.lineWidth = 6; g.lineCap = 'round'; g.beginPath(); g.moveTo(cx - 15, cy - 15); g.lineTo(cx + 15, cy + 15); g.moveTo(cx + 15, cy - 15); g.lineTo(cx - 15, cy + 15); g.stroke();
    g.font = `500 18px ${FONT.mono}`; g.fillStyle = 'rgba(244,241,234,0.6)'; g.textAlign = 'center'; g.fillText('CLOSE', cx, cy + 50); g.textAlign = 'left';
    layout(g, W, true);
  }, 1.6);
  p.mesh.renderOrder = 90; (p.mesh.material as THREE.Material).depthTest = false;
  return p;
}
