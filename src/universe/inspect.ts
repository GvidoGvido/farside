// Inspect mode: a hologram of the chosen object + a data panel, placed in front of the seated user.
import { cometModel, asteroidModel, earthLimb } from './models.js';
import { EGGS, eggModel } from './voyage.js';
import * as THREE from 'three';
import { AU_KM, LIGHT_KM_S, PC_TO_LY, bvToTemp, tempToRgb, spectralWord, illumination, moonPhaseName, satAltitudeKm, satSpeed, altAz, compass, type Observer, type Sat } from './astro.js';
import { DSOS, historyFor, yearLabel, type Data } from './data.js';
import { phaseMaterial, glowTexture, type Candidate, type Sky } from './sky.js';
import { smallEphemeris, smallMag } from './small.js';
import { PLANET, PROBE, DSO as DSO_FACTS, STAR, starLife } from './facts.js';
import { bodyAt, ephemerisInRange } from './astro.js';
import { COL, FONT, panel, tracked, wrap } from './text.js';
import { buildCraft } from './craft.js';
import { blackHole } from './blackhole.js';
import { nextPass } from './passes.js';
/** "Tonight 19:42 · WNW → ESE" for the next pass above 10° in the coming day. */
function passWords(s: Sat, d: Date, obs: Observer) {
  const p = nextPass(s, d, obs, 24 * 60); if (!p) return 'none in 24 h';
  if (p.rise <= d) return `now · ${p.riseDir} → ${p.setDir}`;
  const day = p.rise.getDate() === d.getDate() ? '' : 'tomorrow ';
  return `${day}${p.rise.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${p.riseDir} → ${p.setDir}${p.visible ? ' · visible' : ''}`;
}

const fmt = (n: number, d = 0) => n.toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d });
const lightTime = (km: number) => { const s = km / LIGHT_KM_S; if (s < 90) return `${s.toFixed(s < 10 ? 2 : 1)} light-seconds`; const m = s / 60; if (m < 90) return `${m.toFixed(1)} light-minutes`; const h = m / 60; if (h < 48) return `${Math.floor(h)} h ${Math.round(m % 60)} min of light-travel`; return `${(h / 24).toFixed(1)} light-days`; };

const GREEK: Record<string, string> = { Alp: 'α', Bet: 'β', Gam: 'γ', Del: 'δ', Eps: 'ε', Zet: 'ζ', Eta: 'η', The: 'θ', Iot: 'ι', Kap: 'κ', Lam: 'λ', Mu: 'μ', Nu: 'ν', Xi: 'ξ', Omi: 'ο', Pi: 'π', Rho: 'ρ', Sig: 'σ', Tau: 'τ', Ups: 'υ', Phi: 'φ', Chi: 'χ', Psi: 'ψ', Ome: 'ω' };
/** "3Alp Lyr" → "α Lyr", "58Alp Ori" → "α Ori", "Bet1Cyg" → "β¹ Cyg"; leaves proper names untouched. */
export function prettyBayer(s: string): string {
  const m = s.match(/^(\d+)?\s*([A-Z][a-z]{1,2})(\d)?\s*([A-Z][a-z]{2})$/);
  if (m && GREEK[m[2]]) return `${GREEK[m[2]]}${m[3] ? '¹²³⁴⁵⁶⁷⁸⁹'[+m[3] - 1] : ''} ${m[4]}`;
  const f = s.match(/^(\d+)\s*([A-Z][a-z]{2})$/); if (f) return `${f[1]} ${f[2]}`;
  return s;
}
type Info = { kicker: string; title: string; sub?: string; stats: [string, string][]; story?: string; facts?: string[]; foot: string; accent?: string; star?: StarRaw };
export type StarRaw = { n: string; bf: string; con: string; sp: string; ly: number; T: number; L: number; R: number; mag: number; left: number; planets: number; sunMag: number; fate: string };

function drawPanel(g: CanvasRenderingContext2D, W: number, H: number, info: Info) {
  g.clearRect(0, 0, W, H);
  // glass card
  const r = 34;
  g.fillStyle = 'rgba(6,8,12,0.93)'; // nearly opaque: bright sky behind must not bleed through the text
  g.beginPath(); g.roundRect(4, 4, W - 8, H - 8, r); g.fill();
  g.strokeStyle = 'rgba(244,241,234,0.22)'; g.lineWidth = 2; g.stroke();
  const acc = info.accent || COL.amber;
  g.fillStyle = acc; g.fillRect(44, 52, 46, 4);
  g.font = `500 22px ${FONT.mono}`; g.fillStyle = acc; g.textBaseline = 'top';
  tracked(g, info.kicker.toUpperCase(), 104, 42, 4);
  g.fillStyle = COL.white; g.font = `400 96px ${FONT.serif}`;
  let y = wrap(g, info.title, 44, 84, W - 88, 92);
  if (info.sub) { g.font = `italic 400 40px ${FONT.serif}`; g.fillStyle = COL.dim; y = wrap(g, info.sub, 44, y + 2, W - 88, 46); }
  y += 22;
  // stats grid
  const colW = (W - 88) / 2;
  info.stats.forEach(([k, v], i) => {
    const x = 44 + (i % 2) * colW, yy = y + Math.floor(i / 2) * 96;
    g.strokeStyle = 'rgba(244,241,234,0.14)'; g.beginPath(); g.moveTo(x, yy); g.lineTo(x + colW - 24, yy); g.stroke();
    g.font = `500 18px ${FONT.mono}`; g.fillStyle = COL.faint; tracked(g, k.toUpperCase(), x, yy + 14, 3);
    g.font = `500 ${v.length > 22 ? 24 : v.length > 16 ? 28 : 34}px ${FONT.mono}`; g.fillStyle = COL.white; g.fillText(v, x, yy + 44, colW - 30);
  });
  y += Math.ceil(info.stats.length / 2) * 96 + 16;
  if (info.story) { g.font = `italic 400 40px ${FONT.serif}`; g.fillStyle = '#f7e6c4'; y = wrap(g, info.story, 44, y, W - 88, 48) + 10; }
  if (info.facts?.length) {
    g.strokeStyle = 'rgba(244,241,234,0.14)'; g.beginPath(); g.moveTo(44, y); g.lineTo(W - 44, y); g.stroke(); y += 22;
    for (const f of info.facts) {
      if (y > H - 150) break;
      g.fillStyle = acc; g.beginPath(); g.arc(52, y + 18, 5, 0, Math.PI * 2); g.fill();
      g.font = `400 31px ${FONT.sans}`; g.fillStyle = 'rgba(244,241,234,0.86)'; y = wrap(g, f, 74, y, W - 118, 38) + 12;
    }
  }
  g.font = `500 17px ${FONT.mono}`; g.fillStyle = COL.faint;
  wrap(g, info.foot, 44, H - 76, W - 88, 24);
}

export function infoFor(c: Candidate, data: Data, sky: Sky, d: Date, obs: Observer, sats: Sat[]): Info {
  if (c.kind === 'earth') return { kicker: 'Planet', title: 'Earth', sub: 'Home.', stats: [], foot: '' };
  if (c.kind === 'artifact') { const e = EGGS[c.index]; return { kicker: e.kicker, title: e.title, sub: e.sub, stats: e.stats, story: e.story, facts: e.facts, foot: e.foot }; }
  const year = d.getUTCFullYear() + d.getUTCMonth() / 12;
  const aa = altAz(c.dir, d, obs);
  const where = `${compass(aa.az)} · ${aa.alt.toFixed(0)}° up`;
  if (c.kind === 'star') {
    const i = c.index, m = data.meta.named[i] || { n: c.name, bf: '', con: '', sp: '', ly: 0 };
    const ly = m.ly, pc = ly / PC_TO_LY, mag = data.stars[i * 5 + 3], bv = data.stars[i * 5 + 4];
    const T = bvToTemp(bv), M = mag - 5 * Math.log10(pc / 10), L = Math.pow(10, 0.4 * (4.83 - M));
    const Rsun = Math.sqrt(L) / Math.pow(T / 5772, 2);
    const left = year - ly;
    const host = data.exo.hosts.find((h) => { const hd = Math.hypot(h.x, h.y, h.z); return Math.abs(hd * PC_TO_LY - ly) / ly < 0.08 && (h.x * sky.starDirs[i].x + h.y * sky.starDirs[i].y + h.z * sky.starDirs[i].z) / hd > 0.99999; });
    const life = starLife(m.sp || '', Rsun, L);
    const sunMag = 4.83 + 5 * Math.log10(pc / 10);
    return {
      facts: [...(STAR[m.n] || []), `Our Sun, seen from there, would be ${sunMag < 6 ? `a faint star (mag ${sunMag.toFixed(1)})` : `invisible to the naked eye (mag ${sunMag.toFixed(1)})`}.`],
      kicker: `Star · ${m.con || ''}`, title: prettyBayer(m.n), sub: m.bf && m.bf !== m.n ? `${prettyBayer(m.bf)} · ${spectralWord(m.sp, T)} star` : `${spectralWord(m.sp, T)} star`,
      stats: ([['Distance', `${fmt(ly, ly < 20 ? 1 : 0)} ly`], ['Surface', `${fmt(Math.round(T / 100) * 100)} K`], ['Brightness', `${fmt(L, L < 10 ? 1 : 0)}× Sun`], ['Size', `≈${fmt(Rsun, Rsun < 10 ? 1 : 0)}× Sun`], ['Type', m.sp || '—'], ['In your sky', where], ['Stage', life.stage], ['Fate', life.fate]] as [string, string][]).concat(host ? [['Known planets', `${host.n} · ${host.fac}`] as [string, string]] : []),
      story: ly < 1e5 ? `The light reaching your eye left in ${yearLabel(left)} — around when ${historyFor(left)}.` : undefined,
      star: { n: m.n, bf: m.bf || '', con: m.con || '', sp: m.sp || '', ly, T, L, R: Rsun, mag, left, planets: host?.n || 0, sunMag, fate: life.fate },
      foot: `${data.meta.source}. Size & luminosity estimated from V magnitude and colour (no bolometric correction).`,
    };
  }
  if (c.kind === 'planet' || c.kind === 'moon' || c.kind === 'sun') {
    const b = sky.bodies.find((x) => x.idx === c.index)!.state!, sun = sky.bodies.find((x) => x.name === 'Sun')!.state!;
    const radii: Record<string, number> = { Moon: 1737.4, Sun: 696000, Mercury: 2439.7, Venus: 6051.8, Mars: 3389.5, Jupiter: 69911, Saturn: 58232, Uranus: 25362, Neptune: 24622, Pluto: 1188 };
    const ang = (2 * (radii[c.name] || 1000) / b.distKm) / (Math.PI / 180) * 3600;
    const il = c.kind === 'sun' ? 1 : illumination(b.geo, sun.geo);
    const notes: Record<string, string> = {
      Moon: 'The only other world people have walked on.', Sun: 'Never look at the real Sun — the overlay is safe, the sky is not.',
      Mercury: 'A year here lasts 88 days.', Venus: 'Hotter than Mercury: its CO₂ atmosphere traps 465 °C.', Mars: 'Five rovers and landers are working on its surface.',
      Jupiter: 'More than twice the mass of all other planets combined.', Saturn: 'Its rings are mostly water ice, less than 1 km thick.', Uranus: 'Tipped on its side, it rolls around the Sun.', Neptune: 'Found in 1846 by calculation before anyone saw it.', Pluto: 'New Horizons flew past in 2015.',
    };
    const sizeE = (radii[c.name] || 1000) / 6371;
    const stats: [string, string][] = [['Size', sizeE >= 1.05 ? `${sizeE.toFixed(1)}× Earth` : `${Math.round(sizeE * 100)}% of Earth`], ['Distance', b.distKm < 1e6 ? `${fmt(b.distKm)} km` : `${fmt(b.distKm / AU_KM, 2)} AU`], ['Light-time', lightTime(b.distKm)], ['Apparent size', ang > 60 ? `${(ang / 60).toFixed(1)}′` : `${ang.toFixed(1)}″`], ['Lit', `${Math.round(il * 100)}%`], ['In your sky', where]];
    if (c.kind === 'moon') { const later = sky.bodies.find((x) => x.name === 'Moon'); void later; stats.push(['Phase', moonPhaseName(il, isWaxing(data, d))]); }
    const P = PLANET[c.name];
    if (P) stats.push(...P.stats);
    return { kicker: c.kind === 'sun' ? 'Star · our own' : c.kind === 'moon' ? 'Moon' : 'Planet', title: c.name, sub: notes[c.name], stats, facts: P?.facts, foot: `${data.eph.source}. Snapshot ${data.eph.fetched.slice(0, 10)}, interpolated to now. Topocentric for your position.` };
  }
  if (c.kind === 'probe') {
    const b = sky.bodies.find((x) => x.idx === c.index)!.state!, sun = sky.bodies.find((x) => x.name === 'Sun')!.state!;
    const helio = b.geo.clone().sub(sun.geo).length();
    const launches: Record<string, string> = { 'Voyager 1': 'Launched 1977. The farthest human-made object.', 'Voyager 2': 'Launched 1977. The only probe to visit Uranus and Neptune.', 'New Horizons': 'Launched 2006. Flew past Pluto in 2015 and Arrokoth in 2019.', 'James Webb Space Telescope': 'Parked 1.5 million km from Earth, looking back to the first galaxies.', 'Parker Solar Probe': 'The fastest object ever built; it skims through the Sun’s corona.' };
    return { kicker: 'Spacecraft', title: c.name, sub: launches[c.name], accent: COL.cyan,
      stats: [['From you', b.distKm > 1e8 ? `${fmt(b.distKm / AU_KM, 1)} AU` : `${fmt(b.distKm)} km`], ['From the Sun', `${fmt(helio / AU_KM, 2)} AU`], ['Signal delay', lightTime(b.distKm)], ['In your sky', where]],
      facts: PROBE[c.name],
      story: b.distKm > 1e9 ? `A radio command sent now arrives ${lightTime(b.distKm).replace(' of light-travel', '')} from now.` : undefined,
      foot: `${data.eph.source}. Too faint to see — the marker shows exactly where it is.` };
  }
  if (c.kind === 'satellite') {
    const s = sats[c.index], alt = satAltitudeKm(s, d) ?? 0, v = satSpeed(s, d) ?? 0;
    const kind = satKind(s.name), incl = (s.rec.inclo || 0) / DEGR, periodMin = (2 * Math.PI) / (s.rec.no || 0.06);
    const yy = +s.intl.slice(0, 2), year = yy ? (yy < 57 ? 2000 + yy : 1900 + yy) : 0;
    const age = year ? d.getUTCFullYear() - year : 0;
    const facts = [
      kind.story,
      `It circles Earth ${(1440 / periodMin).toFixed(1)} times a day, passing over everywhere between ${Math.round(Math.min(incl, 180 - incl))}° north and south.`,
      alt > 600 ? 'Up here the air is so thin it could stay in orbit for decades or centuries.' : 'Faint air drag slowly pulls it down; one day it will burn up as a shooting star.',
      'You see it because it is still in sunlight while you stand in darkness.',
    ];
    return { kicker: `${kind.word} · live`, title: c.name, sub: c.sub !== c.name ? c.sub : undefined, accent: '#bfffe6',
      stats: [['Altitude', `${fmt(alt)} km`], ['Speed', `${fmt(v * 3600)} km/h`], ['One orbit', `${fmt(periodMin, 0)} min`], ['Orbit tilt', `${incl.toFixed(1)}°`], ['Launched', year ? `${year}${age > 0 ? ` · ${age} yr ago` : ''}` : '—'], ['In your sky', where]].concat(/ISS \(ZARYA\)|TIANHE/.test(s.name) ? [['Next pass', passWords(s, d, obs)]] : []) as [string, string][],
      facts, foot: `${data.tle.source}, ${data.tle.fetched.slice(0, 10)}; SGP4 propagation in your headset.` };
  }
  if ((c.kind === 'comet' || c.kind === 'asteroid') && data.small) {
    const sb = data.small, eph = smallEphemeris(sb);
    const b = bodyAt(eph, c.index, d, obs), sun = sky.bodies.find((x) => x.name === 'Sun')!.state!;
    const rAU = b.geo.clone().sub(sun.geo).length() / AU_KM, dAU = b.distKm / AU_KM, m = smallMag(sb, c.index, rAU, dAU);
    const seeWith = m < 6 ? 'naked eye' : m < 9 ? 'binoculars' : m < 14 ? 'small telescope' : 'large telescope only';
    if (c.kind === 'comet') {
      const k = sb.comets[c.index];
      const days = Math.round((Date.parse(k.perihelion) - d.getTime()) / 86400000);
      return { kicker: 'Comet', title: k.name.replace(/\s*\(.*\)$/, ''), sub: k.name.match(/\((.*)\)/)?.[1] ? `discovered by ${k.name.match(/\((.*)\)/)![1]}` : undefined, accent: '#a8ffd8',
        stats: [['From Earth', `${fmt(dAU, 2)} AU`], ['From the Sun', `${fmt(rAU, 2)} AU`], ['Brightness', `mag ≈ ${m.toFixed(1)}`], ['To see it', seeWith], ['Closest to Sun', `${k.perihelion} (${days >= 0 ? 'in ' + days : -days + ' days ago'}${days >= 0 ? ' days' : ''})`], ['In your sky', where]],
        story: `Ice and dust left over from when the planets formed. Sunlight boils it off into a tail that always points away from the Sun.`,
        foot: `${sb.source}. Fetched ${sb.fetched.slice(0, 10)}. Comet brightness is notoriously unpredictable.` };
    }
    const a = sb.asteroids[c.index - sb.comets.length];
    const ld = a.closestAU * AU_KM / 384400;
    const sizeWord = a.diamM > 300 ? 'bigger than the Eiffel Tower is tall' : a.diamM > 100 ? 'about a stadium across' : a.diamM > 20 ? 'about a building across' : a.diamM > 5 ? 'about a bus long' : 'about a car';
    return { kicker: 'Near-Earth asteroid', title: a.name.replace(/^\(|\)$/g, ''), sub: `≈${fmt(a.diamM)} m wide — ${sizeWord}`,
      stats: [['Closest pass', a.closest.replace(/^(\d+)-(\w+)-(\d+).*/, '$3 $2 $1')], ['Miss distance', ld < 1 ? `${fmt(a.closestAU * AU_KM)} km` : `${ld.toFixed(1)} × Moon`], ['Speed vs Earth', `${a.vKmS.toFixed(1)} km/s`], ['Now', `${(b.distKm / 384400).toFixed(1)} × Moon away`], ['Brightness', `mag ≈ ${m.toFixed(0)}`], ['In your sky', where]],
      story: ld < 1 ? 'It passed inside the Moon’s orbit — closer than many satellites.' : 'Tracked nightly by NASA’s planetary-defence surveys. No risk from this pass.',
      foot: `${sb.source} (CNEOS close approaches). Size assumes a typical surface brightness.` };
  }
  if (c.kind === 'dso' && DSOS[c.index].id === 'SgrA') {
    const o = DSOS[c.index], left = year - o.ly;
    return { kicker: 'Black hole · centre of the Milky Way', title: o.name, sub: o.note, accent: COL.amber,
      stats: [['Mass', '4.3 million Suns'], ['Distance', `${fmt(o.ly)} ly`], ['Event horizon', '≈25 million km wide'], ['Would fit inside', 'Mercury’s orbit'], ['Imaged', 'EHT, May 2022'], ['In your sky', where]],
      story: `The whole galaxy turns around this point. The light from its neighbourhood set out ${yearLabel(left)}, when ${historyFor(left)}.`, facts: DSO_FACTS[o.id],
      foot: 'GRAVITY Collaboration / Event Horizon Telescope. In the sky, the bending of starlight around it is shown about a million times stronger than real, so you can see it.' };
  }
  if (c.kind === 'dso') {
    const o = DSOS[c.index], left = year - o.ly;
    return { kicker: o.kind, title: o.name, sub: o.note, stats: [['Catalogue', o.id], ['Distance', o.ly >= 1e6 ? `${(o.ly / 1e6).toFixed(1)} million ly` : `${fmt(o.ly)} ly`], ['Width on sky', `${o.w >= 60 ? (o.w / 60).toFixed(1) + '°' : o.w + '′'}`], ['In your sky', where]],
      story: `This light set out ${yearLabel(left)} — when ${historyFor(left)}.`, facts: DSO_FACTS[o.id], foot: 'Positions J2000; distances from NASA/ESA published values.' };
  }
  const h = data.exo.hosts[c.index];
  return { kicker: 'Planetary system', title: h.h, sub: `${h.n} known planet${h.n > 1 ? 's' : ''}: ${h.pl.join(', ')}`, accent: COL.amber,
    stats: ([['Distance', `${fmt(h.ly)} ly`], ['Found by', h.fac.replace(' Space Telescope', '')], ['First found', String(h.yr)], ['Method', h.m || '—']] as [string, string][]).concat(
      h.rk ? [[h.n > 1 ? 'Largest planet' : 'Planet size', h.rk < 15 ? `${h.rk.toFixed(h.rk < 3 ? 1 : 0)}× Earth` : `${(h.rk / 11.2).toFixed(1)}× Jupiter`] as [string, string]] : [],
      h.per ? [['Its year', h.per < 2 ? `${(h.per * 24).toFixed(0)} hours` : h.per < 800 ? `${fmt(h.per, h.per < 20 ? 1 : 0)} days` : `${(h.per / 365.25).toFixed(1)} years`] as [string, string]] : [],
      h.eqt ? [['Temperature', `≈${fmt(h.eqt - 273)} °C`] as [string, string]] : [],
      h.teff ? [['Star surface', `${fmt(Math.round(h.teff / 100) * 100)} K`] as [string, string]] : [],
      [['In your sky', where]]),
    foot: `${data.exo.source} — ${fmt(data.exo.planets)} confirmed planets, ${fmt(data.exo.hosts.length)} host stars.` };
}
function isWaxing(data: Data, d: Date) {
  const mi = data.eph.bodies.findIndex((b) => b.name === 'Moon'), si = data.eph.bodies.findIndex((b) => b.name === 'Sun');
  const t0 = Date.parse(data.eph.start + 'T00:00:00Z'), f = Math.max(0, Math.min(data.eph.bodies[mi].km.length - 2, Math.floor((d.getTime() - t0) / 86400000)));
  const il = (k: number) => { const m = new THREE.Vector3(...data.eph.bodies[mi].km[k]), s = new THREE.Vector3(...data.eph.bodies[si].km[k]); return illumination(m, s); };
  return il(f + 1) > il(f);
}

// ---------------------------------------------------------------- holograms
const starSurfaceFrag = /* glsl */ `
  uniform vec3 uColor; uniform float uTime; uniform float uCell; uniform float uSpots; varying vec3 vN; varying vec3 vP;
  float h(vec3 p){ return fract(sin(dot(p, vec3(12.9898,78.233,37.719))) * 43758.5453); }
  float n3(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
    return mix(mix(mix(h(i),h(i+vec3(1,0,0)),f.x),mix(h(i+vec3(0,1,0)),h(i+vec3(1,1,0)),f.x),f.y),mix(mix(h(i+vec3(0,0,1)),h(i+vec3(1,0,1)),f.x),mix(h(i+vec3(0,1,1)),h(i+vec3(1,1,1)),f.x),f.y),f.z); }
  void main(){ float mu = max(dot(normalize(vN), vec3(0,0,1)), 0.0);
    float limb = 0.4 + 0.6 * pow(mu, 0.5);
    vec3 q = normalize(vP);
    float g = n3(q * uCell + uTime * 0.35) * 0.55 + n3(q * uCell * 2.6 - uTime * 0.6) * 0.45;
    float spot = smoothstep(0.6, 0.85, n3(q * 2.2 + 11.0 + uTime * 0.01)) * uSpots;   // cool stars: starspots
    vec3 c = uColor * limb * (0.82 + 0.36 * g) * (1.0 - 0.28 * spot);
    gl_FragColor = vec4(c * 1.35, 1.0); }`;
const starSurfaceVert = /* glsl */ `varying vec3 vN; varying vec3 vP; void main(){ vP = position; vN = normalize(normalMatrix * normal); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;

const DEGR = Math.PI / 180;
const RADII: Record<string, number> = { Moon: 1737.4, Sun: 696000, Mercury: 2439.7, Venus: 6051.8, Mars: 3389.5, Jupiter: 69911, Saturn: 58232, Uranus: 25362, Neptune: 24622, Pluto: 1188 };
const LOOK: Record<string, { tilt: number; spin: number; atm: number; glow: number; tint?: number }> = {
  Moon: { tilt: 0, spin: 0, atm: 0xdfe8ff, glow: 0.04 }, Earth: { tilt: 23.4, spin: 0.25, atm: 0x7fb8ff, glow: 0.6 }, Mercury: { tilt: 0.03, spin: 0.03, atm: 0xb8b0a8, glow: 0.05 },
  Venus: { tilt: 2.6, spin: -0.02, atm: 0xffd27a, glow: 0.95 }, Mars: { tilt: 25.2, spin: 0.22, atm: 0xff8a5a, glow: 0.4 },
  Jupiter: { tilt: 3.1, spin: 0.55, atm: 0xffd9a8, glow: 0.35 }, Saturn: { tilt: 26.7, spin: 0.5, atm: 0xffe2a8, glow: 0.3 },
  Uranus: { tilt: 97.8, spin: 0.3, atm: 0x9ff0ff, glow: 0.75 }, Neptune: { tilt: 28.3, spin: 0.32, atm: 0x6f8dff, glow: 0.7 },
  Pluto: { tilt: 57, spin: 0.05, atm: 0xd8c4a8, glow: 0.1, tint: 0xd8bfa0 },
};
function capTag(t: string) { const c = document.createElement('canvas'); c.width = 1024; c.height = 128; const g = c.getContext('2d')!; let fs = 40; g.font = `500 ${fs}px ${FONT.mono}`; while (fs > 22 && g.measureText(t.toUpperCase()).width > 980) { fs -= 2; g.font = `500 ${fs}px ${FONT.mono}`; } g.fillStyle = 'rgba(143,232,255,0.8)'; g.textAlign = 'center'; g.fillText(t.toUpperCase(), 512, 80); return new THREE.CanvasTexture(c); }
let _earthTag: THREE.Texture | null = null;
function earthTag() { if (_earthTag) return _earthTag; const c = document.createElement('canvas'); c.width = 256; c.height = 64; const g = c.getContext('2d')!; g.font = `500 30px ${FONT.mono}`; g.fillStyle = 'rgba(244,241,234,0.7)'; g.textAlign = 'center'; g.fillText('EARTH', 128, 42); _earthTag = new THREE.CanvasTexture(c); return _earthTag; }

export function buildHologram(c: Candidate, data: Data, sky: Sky, tex: Record<string, THREE.Texture>, sats: Sat[], d: Date) {
  const root = new THREE.Group(); root.name = 'hologram';
  const spin = new THREE.Group(); root.add(spin);
  let tick: (t: number, camera: THREE.Camera, skyMatrix: THREE.Matrix4) => void = () => {};
  const glow = glowTexture();
  const addGlow = (size: number, color: number, op = 0.6) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, transparent: true, opacity: op, depthWrite: false, blending: THREE.AdditiveBlending })); s.scale.setScalar(size); root.add(s); return s; };

  if (c.kind === 'artifact') {
    // a discovery out past the measured stars: its model, lit as if by a distant Sun
    const m = eggModel(EGGS[c.index].model); spin.add(m);
    const sun = new THREE.DirectionalLight(0xfff3df, 3); sun.position.set(0.55, 0.45, 0.6); sun.target = spin; root.add(sun); root.add(new THREE.AmbientLight(0x9fb4d0, 0.4));
    m.traverse((o) => { const mesh = o as THREE.Mesh; if (mesh.isMesh) { mesh.geometry.computeBoundingSphere(); } });
    const box = new THREE.Box3().setFromObject(m), sz = box.getSize(new THREE.Vector3()).length(); m.scale.multiplyScalar(0.3 / Math.max(sz, 0.01)); // fit the box
    m.position.sub(box.getCenter(new THREE.Vector3()).multiplyScalar(0.3 / Math.max(sz, 0.01)));
    if (c.index === 0) addGlow(0.6, 0xffc27a, 0.85);
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag(EGGS[c.index].kicker), transparent: true, depthWrite: false })); cap.scale.set(0.22, 0.0275, 1); cap.position.set(0, -0.2, 0); root.add(cap);
    const flat = ['plaque', 'record'].includes(EGGS[c.index].model); // flat objects face you; the rest turn in three-quarter view
    tick = (t) => { spin.rotation.y = flat ? -0.18 + Math.sin(t * 0.35) * 0.14 : -0.45 + Math.sin(t * 0.35) * 0.45; spin.rotation.x = flat ? 0.05 : 0.12 + Math.sin(t * 0.27) * 0.06; };
    return { root, tick };
  }
  if (c.kind === 'earth') {
    // home, turning slowly, lit from the side
    const L = LOOK.Earth, mat = phaseMaterial(tex.earth, L.glow, 0.05); mat.uniforms.uRim.value.setHex(L.atm); mat.uniforms.uSun.value.set(0.6, 0.25, 0.75);
    const tilt = new THREE.Group(); tilt.rotation.z = L.tilt * DEGR; root.add(tilt); tilt.add(spin);
    spin.add(new THREE.Mesh(new THREE.SphereGeometry(0.11, 96, 48), mat)); addGlow(0.42, L.atm, L.glow * 0.4);
    tick = (t) => { spin.rotation.y = t * L.spin; };
  } else if (c.kind === 'planet' || c.kind === 'moon' || c.kind === 'sun') {
    const key = c.name.toLowerCase();
    const map = tex[key === 'venus' ? 'venus' : key] || tex.moon;
    const RAD = 0.11;
    if (c.kind === 'sun') {
      const m = new THREE.Mesh(new THREE.SphereGeometry(RAD, 96, 48), new THREE.MeshBasicMaterial({ map, color: 0xffe7c2 })); spin.add(m); addGlow(0.75, 0xffc27a, 0.85);
      tick = (t) => { spin.rotation.y = t * 0.03; };
    } else {
      // per-world look: axial tilt, spin speed, atmosphere colour
      const L = LOOK[c.name] || LOOK.Moon;
      const mat = phaseMaterial(map, L.glow, 0.03); mat.uniforms.uRim.value.setHex(L.atm);
      if (L.tint) mat.uniforms.uTint.value.setHex(L.tint);
      const tilt = new THREE.Group(); tilt.rotation.z = L.tilt * DEGR; root.add(tilt); tilt.add(spin);
      const m = new THREE.Mesh(new THREE.SphereGeometry(RAD, 96, 48), mat); spin.add(m);
      if (c.name === 'Saturn' && tex.saturn_ring) {
        const rg = new THREE.RingGeometry(RAD * 1.24, RAD * 2.3, 160, 1);
        const uv = rg.attributes.uv as THREE.BufferAttribute, p = rg.attributes.position as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) { const r = Math.hypot(p.getX(i), p.getY(i)); uv.setXY(i, (r - RAD * 1.24) / (RAD * 1.06), 0.5); }
        const ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ map: tex.saturn_ring, transparent: true, side: THREE.DoubleSide, opacity: 0.95, depthWrite: false, color: 0xd9ccb0 }));
        ring.rotation.x = -Math.PI / 2 + 0.38; tilt.add(ring);
      }
      if (c.name === 'Uranus') { const ring = new THREE.Mesh(new THREE.TorusGeometry(RAD * 1.9, 0.0008, 6, 128), new THREE.MeshBasicMaterial({ color: 0xbfefff, transparent: true, opacity: 0.35 })); ring.rotation.x = Math.PI / 2; tilt.add(ring); }
      // Jupiter's four Galilean moons, real relative orbit sizes (compressed) and periods
      const moons: { s: THREE.Sprite; r: number; p: number; a0: number }[] = [];
      if (c.name === 'Jupiter') {
        [['Io', 1.77, 5.9], ['Europa', 3.55, 9.4], ['Ganymede', 7.15, 15], ['Callisto', 16.7, 26.3]].forEach(([n, per, rj], k) => {
          const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xfff0d8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); s.scale.setScalar(0.022);
          const r = RAD * (1.3 + Math.sqrt(+rj) * 0.38); tilt.add(s); moons.push({ s, r, p: +per, a0: k * 1.7 });
          const o = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0005, 6, 128), new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.14 })); o.rotation.x = Math.PI / 2; tilt.add(o); void n;
        });
      }
      // Earth for scale, when the world is bigger than Earth
      const rKm = RADII[c.name] || 1000;
      if (rKm > 6371 * 1.05) {
        const e = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.0035, RAD * 6371 / rKm), 32, 16), phaseMaterial(tex.earth, 0.6, 0.25));
        (e.material as THREE.ShaderMaterial).uniforms.uSun.value.set(0.5, 0.3, 1); e.position.set(-RAD * 1.5, -RAD * 1.25, 0); root.add(e);
        const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: earthTag(), transparent: true, depthWrite: false })); tag.scale.set(0.05, 0.0125, 1); tag.position.set(-RAD * 1.5, -RAD * 1.25 - 0.018, 0); root.add(tag);
      }
      addGlow(0.42, L.atm, L.glow * 0.4);
      const body = sky.bodies.find((x) => x.idx === c.index)!, sun = sky.bodies.find((x) => x.name === 'Sun')!;
      tick = (t, camera, skyM) => {
        spin.rotation.y = c.name === 'Moon' ? -Math.PI / 2 : t * L.spin;
        for (const mo of moons) { const a = mo.a0 + (t * 2 * Math.PI) / (mo.p * 2.2); mo.s.position.set(Math.cos(a) * mo.r, 0, Math.sin(a) * mo.r); }
        if (!body.state || !sun.state) return;
        // same Sun angle as the real object you're looking at → the hologram shows the real phase
        const toSun = sun.state.topo.clone().sub(body.state.topo).normalize();
        const fromViewer = body.state.topo.clone().normalize();
        const fwdW = fromViewer.transformDirection(skyM), sunW = toSun.transformDirection(skyM);
        const q = new THREE.Quaternion().setFromUnitVectors(fwdW, new THREE.Vector3().subVectors(root.getWorldPosition(new THREE.Vector3()), camera.getWorldPosition(new THREE.Vector3())).normalize());
        const sv = sunW.applyQuaternion(q).transformDirection(camera.matrixWorldInverse);
        mat.uniforms.uSun.value.copy(sv);
      };
    }
  } else if (c.kind === 'star') {
    const i = c.index, T = bvToTemp(data.stars[i * 5 + 4]), [r, g, b] = tempToRgb(T);
    // no star but the Sun is close enough to see its surface: this is a model built from the
    // star's measured colour (→ temperature) and brightness + distance (→ true size), next to our Sun
    const ly = data.meta.named[i]?.ly || 100, pc = ly / PC_TO_LY, M = data.stars[i * 5 + 3] - 5 * Math.log10(pc / 10);
    const Rsun = Math.sqrt(Math.pow(10, 0.4 * (4.83 - M))) / Math.pow(T / 5772, 2);
    const SUN_R = 0.007, rad = THREE.MathUtils.clamp(SUN_R * Math.pow(Math.max(Rsun, 0.2), 0.55), 0.004, 0.075);
    const giant = Rsun > 8;
    const mat = new THREE.ShaderMaterial({ vertexShader: starSurfaceVert, fragmentShader: starSurfaceFrag, uniforms: { uColor: { value: new THREE.Color(r, g, b) }, uTime: { value: 0 }, uCell: { value: giant ? 3.5 : Rsun > 2 ? 9 : 16 }, uSpots: { value: T < 4300 ? 1 : 0 } } });
    const s = new THREE.Mesh(new THREE.SphereGeometry(rad, 64, 32), mat); s.position.set(0.12, 0.17, 0); root.add(s);
    const gl = addGlow(rad * (T > 10000 ? 9 : 6), new THREE.Color(r, g, b).getHex(), T > 10000 ? 0.85 : 0.6); gl.position.copy(s.position);
    const sunM = new THREE.Mesh(new THREE.SphereGeometry(SUN_R, 32, 16), new THREE.ShaderMaterial({ vertexShader: starSurfaceVert, fragmentShader: starSurfaceFrag, uniforms: { uColor: { value: new THREE.Color(...tempToRgb(5772)) }, uTime: { value: 0 }, uCell: { value: 16 }, uSpots: { value: 0 } } }));
    sunM.position.set(0.12 - rad - 0.03, 0.17 - rad + SUN_R, 0); root.add(sunM);
    const sunCap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag('Sun'), transparent: true, depthWrite: false })); sunCap.scale.set(0.08, 0.01, 1); sunCap.position.copy(sunM.position).add(new THREE.Vector3(0, -0.018, 0)); root.add(sunCap);
    const sizeCap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag(`model · ${Rsun >= 1.5 ? Math.round(Rsun) + '× wider than the Sun' : Rsun < 0.7 ? 'smaller than the Sun' : 'about the Sun\'s size'} · ${Math.round(T / 100) * 100} K`), transparent: true, depthWrite: false })); sizeCap.scale.set(0.2, 0.025, 1); sizeCap.position.set(0.1, 0.17 + rad + 0.022, 0); root.add(sizeCap);
    // the constellation, rebuilt at true distances: "pull the sky apart"
    const con = data.cons.cons.find((k) => k.segs.includes(i));
    const members = con ? [...new Set(con.segs)] : [i];
    const P = (k: number) => new THREE.Vector3(data.stars[k * 5], data.stars[k * 5 + 1], data.stars[k * 5 + 2]);
    const centroid = members.reduce((a, k) => a.add(P(k)), new THREE.Vector3()).multiplyScalar(1 / members.length);
    const maxD = Math.max(...members.map((k) => P(k).distanceTo(centroid)), 1);
    const sc = 0.15 / maxD;
    const model = new THREE.Group(); model.position.set(0, -0.03, 0); spin.add(model);
    // view direction: from Earth toward the centroid → put Earth's line of sight along +z of the model so it starts looking "as seen"
    const look = centroid.clone().normalize();
    const qa = new THREE.Quaternion().setFromUnitVectors(look, new THREE.Vector3(0, 0, -1));
    const pts = new Float32Array(members.length * 3), mags = new Float32Array(members.length), cols = new Float32Array(members.length * 3);
    members.forEach((k, j) => { const v = P(k).sub(centroid).applyQuaternion(qa).multiplyScalar(sc); pts.set([v.x, v.y, v.z], j * 3); mags[j] = data.stars[k * 5 + 3]; cols.set(tempToRgb(bvToTemp(data.stars[k * 5 + 4])), j * 3); });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    const sizes = Array.from(mags, (m) => 0.012 + 0.03 * Math.pow(10, -0.12 * (m + 1)));
    members.forEach((k, j) => {
      const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: new THREE.Color(cols[j * 3], cols[j * 3 + 1], cols[j * 3 + 2]), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
      sp.position.set(pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]); sp.scale.setScalar(sizes[j] * (k === i ? 2.4 : 1.6)); model.add(sp);
      // depth stalk to the sight-line plane makes distance legible
      const stalk = new THREE.Line(new THREE.BufferGeometry().setFromPoints([sp.position.clone(), new THREE.Vector3(sp.position.x, sp.position.y, 0)]), new THREE.LineBasicMaterial({ color: k === i ? 0x8ab4f8 : 0x8fe8ff, transparent: true, opacity: 0.35 }));
      model.add(stalk);
    });
    if (con) {
      const lp: number[] = []; for (const k of con.segs) { const j = members.indexOf(k); lp.push(pts[j * 3], pts[j * 3 + 1], pts[j * 3 + 2]); }
      model.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)), new THREE.LineBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.6 })));
    }
    const plane = new THREE.Mesh(new THREE.RingGeometry(0.175, 0.177, 96), new THREE.MeshBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: 0.25, side: THREE.DoubleSide, depthWrite: false }));
    model.add(plane);
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag(con ? con.name + ' · true depth' : 'true depth'), transparent: true, depthWrite: false })); cap.scale.set(0.2, 0.025, 1); cap.position.set(0, -0.21, 0); root.add(cap);
    tick = (t) => { mat.uniforms.uTime.value = t; model.rotation.y = Math.sin(t * 0.25) * 1.25; };
  } else if (c.kind === 'satellite') {
    const m = buildCraft(satKind(sats[c.index].name).shape); spin.add(m.obj);
    addGlow(0.5, 0xbfffe6, 0.12);
    // the Earth's curve beneath it, lit by the same Sun as the model
    const earth = earthLimb(tex.earth, 0.5, new THREE.Vector3(0.55, 0.42, 0.5)); earth.obj.position.set(0, -0.66, -0.22); earth.obj.rotation.set(-0.55, 0, 0.12); root.add(earth.obj);
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag(satKind(sats[c.index].name).cap), transparent: true, depthWrite: false })); cap.scale.set(0.22, 0.0275, 1); cap.position.set(0, -0.215, 0.02); root.add(cap);
    let last = 0;
    tick = (t, camera) => { m.tick(t); earth.tick(last ? t - last : 0, camera); last = t; };
  } else if (c.kind === 'probe') {
    // log-scale map of the solar system with the probe's real heliocentric distance
    const sunS = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffc27a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); sunS.scale.setScalar(0.08); spin.add(sunS);
    const logR = (au: number) => 0.03 + 0.085 * Math.log10(1 + au * 3);
    for (const [n, au] of [['Earth', 1], ['Jupiter', 5.2], ['Saturn', 9.5], ['Uranus', 19.2], ['Neptune', 30.1]] as [string, number][]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(logR(au), 0.0007, 6, 128), new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: n === 'Earth' ? 0.6 : 0.25 })); ring.rotation.x = Math.PI / 2; spin.add(ring);
    }
    const b = sky.bodies.find((x) => x.idx === c.index)!.state!, sun = sky.bodies.find((x) => x.name === 'Sun')!.state!;
    const au = b.geo.clone().sub(sun.geo).length() / AU_KM;
    const pr = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0x8fe8ff, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); pr.scale.setScalar(0.05); pr.position.set(logR(au), 0, 0); spin.add(pr);
    spin.rotation.x = 0.5;
    tick = (t) => { spin.rotation.y = t * 0.15; };
  } else if ((c.kind === 'comet' || c.kind === 'asteroid') && data.small) {
    // the real trajectory from the JPL ephemeris, in 3D
    const eph = smallEphemeris(data.small), sunI = data.eph.bodies.findIndex((x) => x.name === 'Sun');
    const comet = c.kind === 'comet';
    const pts: THREE.Vector3[] = [];
    const days = eph.bodies[c.index].km.length;
    for (let k = 0; k < days; k++) {
      const v = new THREE.Vector3(...eph.bodies[c.index].km[k]);
      if (comet) v.sub(new THREE.Vector3(...data.eph.bodies[sunI].km[k])); // around the Sun
      pts.push(v);
    }
    const minD = Math.min(...pts.map((p) => p.length())), lim = Math.max(384400 * 1.5, minD * 3);
    const scale = comet ? 0.16 / Math.max(...pts.map((p) => p.length()), AU_KM) : 0.16 / lim;
    const model = new THREE.Group(); spin.add(model);
    const toM = (p: THREE.Vector3) => new THREE.Vector3(p.x, p.z, -p.y).multiplyScalar(scale); // ecliptic-ish: equator plane horizontal
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.filter((p) => comet || p.length() < lim * 1.15).map(toM)), new THREE.LineBasicMaterial({ color: comet ? 0xa8ffd8 : 0x8ab4f8, transparent: true, opacity: 0.8 }));
    model.add(line);
    const ring = (r: number, op: number, col = 0xf4f1ea) => { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0006, 6, 128), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op })); m.rotation.x = Math.PI / 2; model.add(m); return m; };
    const now = (() => { const t0 = Date.parse(eph.start + 'T00:00:00Z'); const f = (d.getTime() - t0) / 86400000; const i = Math.max(0, Math.min(days - 2, Math.floor(f))); return pts[i].clone().lerp(pts[i + 1], f - i); })();
    const dot = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: comet ? 0xa8ffd8 : 0xffc98a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); dot.scale.setScalar(0.04); dot.position.copy(toM(now)); model.add(dot);
    if (comet) {
      const sunS = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffc27a, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); sunS.scale.setScalar(0.06); model.add(sunS);
      ring(AU_KM * scale, 0.45);
      // tail on the model: away from the Sun
      const away = toM(now).normalize();
      const tl = new THREE.Line(new THREE.BufferGeometry().setFromPoints([toM(now), toM(now).addScaledVector(away, 0.06)]), new THREE.LineBasicMaterial({ color: 0x8fd0ff, transparent: true, opacity: 0.7 })); model.add(tl);
    } else {
      const e = new THREE.Mesh(new THREE.SphereGeometry(Math.max(0.006, 6371 * scale), 32, 16), phaseMaterial(tex.earth, 0.6, 0.25)); model.add(e);
      (e.material as THREE.ShaderMaterial).uniforms.uSun.value.set(0.4, 0.3, 1);
      ring(384400 * scale, 0.35); // the Moon's orbit, for scale
    }
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag(comet ? 'model · below: its real path, ring = Earth orbit' : 'model · below: its real flyby, ring = Moon orbit'), transparent: true, depthWrite: false })); cap.scale.set(0.24, 0.03, 1); cap.position.set(0, -0.215, 0); root.add(cap);
    model.rotation.x = 0.35;
    // the real trajectory becomes a small map underneath; above it, the object itself, close up
    const inset = new THREE.Group(); inset.add(model); inset.scale.setScalar(0.42); inset.position.set(0, -0.135, 0); root.add(inset); spin.remove(model);
    const body = comet ? cometModel(glow) : asteroidModel(c.index * 1.37 + 2.1);
    body.obj.position.y += comet ? 0.05 : 0.055; spin.add(body.obj);
    tick = (t) => { model.rotation.y = t * 0.12; dot.scale.setScalar(0.035 + Math.sin(t * 3) * 0.006); body.tick(t); };
    void ephemerisInRange;
  } else if (c.kind === 'dso' && DSOS[c.index].id === 'SgrA') {
    const bh = blackHole(); spin.add(bh.obj); spin.scale.setScalar(1.15);
    addGlow(0.6, 0xff9a4a, 0.1);
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag('Sgr A* · model · its shadow was imaged by the EHT in 2022'), transparent: true, depthWrite: false })); cap.scale.set(0.26, 0.0325, 1); cap.position.set(0, -0.21, 0); root.add(cap);
    tick = (t, camera) => bh.tick(t, camera);
  } else if (c.kind === 'dso' && tex['dso:' + DSOS[c.index].id]) {
    // the real survey image, floating at arm's length, with a faint glow behind it
    const o = DSOS[c.index];
    // the real survey photo, lifted into 3D: every bright pixel becomes a point of light at a plausible depth
    const cloud = photoCloud(tex['dso:' + o.id], o.kind, 0.36);
    spin.add(cloud.obj);
    addGlow(0.5, 0xffd9b0, 0.08);
    const cap = new THREE.Sprite(new THREE.SpriteMaterial({ map: capTag(`${o.id} · modelled on the real survey photo`), transparent: true, depthWrite: false })); cap.scale.set(0.24, 0.03, 1); cap.position.set(0, -0.21, 0); root.add(cap);
    tick = (t) => { cloud.tick(t); spin.position.y = Math.sin(t * 0.6) * 0.004; };
  } else {
    // DSO / exoplanet host: a stylised glow at the object's colour with a measuring ring
    const col = c.kind === 'exohost' ? 0x8ab4f8 : 0xbfd0ff;
    addGlow(0.5, col, 0.7);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.16, 0.001, 6, 128), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.5 })); spin.add(ring);
    if (c.kind === 'exohost') {
      const h = data.exo.hosts[c.index];
      for (let k = 0; k < Math.min(h.n, 8); k++) {
        const r0 = 0.05 + k * 0.025;
        const o = new THREE.Mesh(new THREE.TorusGeometry(r0, 0.0007, 6, 96), new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.35 })); o.rotation.x = Math.PI / 2; spin.add(o);
        const p = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffe2b0, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })); p.scale.setScalar(0.025); p.userData = { r0, w: 1.2 / Math.pow(r0 * 20, 1.5) }; spin.add(p);
      }
      spin.rotation.x = 0.45;
      tick = (t) => { spin.children.forEach((ch) => { if ((ch as THREE.Sprite).isSprite && ch.userData.r0) ch.position.set(Math.cos(t * ch.userData.w) * ch.userData.r0, 0, Math.sin(t * ch.userData.w) * ch.userData.r0); }); };
    } else tick = (t) => { ring.rotation.z = t * 0.2; };
  }
  return { root, tick };
}

export function buildPanel(info: Info) {
  const bare = !info.stats.length && !info.facts?.length && !info.story && !info.star; // e.g. Earth: just a name and a word
  return panel(1000, bare ? 300 : 1240, 0.36, (g, w, h) => drawPanel(g, w, h, info), 1.6);
}
export type { Info };

// ---------------------------------------------------------------- satellites: what the object actually is
function satKind(name: string) {
  if (/ISS|ZARYA/.test(name)) return { word: 'Space station', shape: 'iss' as const, cap: 'model · International Space Station', story: 'People live aboard right now; it is the largest thing humans have built in space, as long as a football pitch.' };
  if (/TIANGONG|CSS|TIANHE/.test(name)) return { word: 'Space station', shape: 'tiangong' as const, cap: 'model · Tiangong space station', story: 'China’s space station; astronauts are usually on board.' };
  if (/DRAGON/.test(name)) return { word: /CRS/.test(name) ? 'Cargo ship' : 'Crewed spacecraft', shape: 'dragon' as const, cap: 'model · SpaceX Dragon', story: /CRS/.test(name) ? 'A robotic Dragon capsule bringing supplies to the space station.' : 'A SpaceX Dragon capsule that flew astronauts up to the station.' };
  if (/PROGRESS|TIANZHOU|CYGNUS|HTV/.test(name)) return { word: 'Cargo ship', shape: 'cargo' as const, cap: 'model · robotic cargo spacecraft', story: 'A robotic cargo ship carrying food, water and fuel up to a space station.' };
  if (/SHENZHOU|SOYUZ|STARLINER/.test(name)) return { word: 'Crewed spacecraft', shape: 'crew' as const, cap: 'model · crewed spacecraft', story: 'The capsule that carried astronauts up; it stays docked as their lifeboat home.' };
  if (/POISK|MODULE|ZARYA|NAUKA|WENTIAN|MENGTIAN/.test(name)) return { word: 'Station module', shape: /WENTIAN|MENGTIAN|TIANHE/.test(name) ? 'tiangong' as const : 'iss' as const, cap: 'model · space station module', story: 'Part of a space station, tracked separately from the main structure.' };
  if (/R\/B/.test(name)) return { word: 'Spent rocket stage', shape: 'rb' as const, cap: 'model · spent upper stage, tumbling', story: 'The empty upper stage of the rocket that launched a satellite, left in orbit and slowly tumbling — that is why it flickers.' };
  if (/DEB/.test(name)) return { word: 'Debris', shape: 'deb' as const, cap: 'model · orbital debris fragment', story: 'A fragment of a broken-up spacecraft or rocket; tens of thousands are tracked.' };
  if (/STARLINK/.test(name)) return { word: 'Internet satellite', shape: 'starlink' as const, cap: 'model · Starlink satellite', story: 'One of thousands of SpaceX Starlink satellites: a flat-packed body with a single long solar wing, beaming internet to the ground.' };
  if (/HST|HUBBLE/.test(name)) return { word: 'Telescope', shape: 'hubble' as const, cap: 'model · Hubble Space Telescope', story: 'Hubble has looked out from up here since 1990.' };
  return { word: 'Satellite', shape: 'sat' as const, cap: 'model · satellite with solar arrays', story: 'A working or retired satellite, bright enough to see with your eyes.' };
}
// ---------------------------------------------------------------- photo → 3D point cloud
const cloudVert = /* glsl */ `attribute vec3 aCol; attribute float aSize; uniform float uTime, uFocal; varying vec3 vC;
  void main(){ vec3 p = position; p.z += sin(uTime * 0.4 + position.x * 40.0) * 0.0012;
    vec4 mv = modelViewMatrix * vec4(p, 1.0); vC = aCol;
    gl_PointSize = aSize * 0.385 * uFocal / -mv.z; gl_Position = projectionMatrix * mv; }`; // true size in space: same look at any resolution (desktop, phone, headset)
const cloudFrag = /* glsl */ `varying vec3 vC; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 4.0) * (1.0 - smoothstep(0.7, 1.0, r)); if (a < 0.01) discard; gl_FragColor = vec4(vC * a, 1.0); }`;
function hash(n: number) { const x = Math.sin(n * 127.1) * 43758.5453; return x - Math.floor(x); }
function gauss(n: number) { return Math.sqrt(-2 * Math.log(Math.max(1e-6, hash(n)))) * Math.cos(2 * Math.PI * hash(n + 0.5)); }
function vnoise(x: number, y: number) { const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi; const h = (a: number, b: number) => hash(a * 57 + b * 131); const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf); return (h(xi, yi) * (1 - u) + h(xi + 1, yi) * u) * (1 - v) + (h(xi, yi + 1) * (1 - u) + h(xi + 1, yi + 1) * u) * v; }
function fbm2(x: number, y: number) { let s = 0, a = 0.5, f = 1; for (let i = 0; i < 4; i++) { s += a * vnoise(x * f, y * f); f *= 2; a *= 0.5; } return s; }

/** Turns a survey cutout into ~40k points. Galaxies are de-projected onto their tilted disk (axis and tilt measured
 *  from the image itself), nebulae get billowing thickness, planetary nebulae a hollow shell, clusters a ball. */
export function photoCloud(texture: THREE.Texture, kind: string, size: number) {
  const N = 200, c = document.createElement('canvas'); c.width = c.height = N;
  const g = c.getContext('2d')!; g.drawImage(texture.image as CanvasImageSource, 0, 0, N, N);
  const px = g.getImageData(0, 0, N, N).data;
  const lumAt = (i: number) => Math.max(0, (px[i * 4] * 0.3 + px[i * 4 + 1] * 0.5 + px[i * 4 + 2] * 0.2) / 255 - 0.07);
  // image moments of the bright light → major axis angle and axis ratio
  let m = 0, mx = 0, my = 0;
  for (let i = 0; i < N * N; i++) { const L = lumAt(i) ** 2; m += L; mx += L * (i % N); my += L * Math.floor(i / N); }
  mx /= m || 1; my /= m || 1;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < N * N; i++) { const L = lumAt(i) ** 2, dx = i % N - mx, dy = Math.floor(i / N) - my; sxx += L * dx * dx; syy += L * dy * dy; sxy += L * dx * dy; }
  const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const tr = sxx + syy, det = sxx * syy - sxy * sxy, l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const ratio = Math.sqrt(Math.max(0.05, l2 / (l1 || 1)));
  const incl = Math.acos(THREE.MathUtils.clamp(ratio, 0.12, 1)); // tilt of the disk to your line of sight
  const galaxy = /galaxy/i.test(kind), planetary = /planetary/i.test(kind), cluster = /cluster/i.test(kind), remnant = /remnant/i.test(kind);
  const pos: number[] = [], col: number[] = [], sz: number[] = [];
  const ca = Math.cos(theta), sa = Math.sin(theta);
  let k = 0;
  for (let i = 0; i < N * N; i++) {
    // soft, ragged round edge: light fades out before the square border of the photo
    const ex = (i % N) / N - 0.5, ey = Math.floor(i / N) / N - 0.5;
    const edge = 1 - THREE.MathUtils.smoothstep(Math.hypot(ex, ey) + (fbm2(ex * 7 + 5.3, ey * 7 - 2.1) - 0.5) * 0.14, 0.3, 0.48);
    const L = lumAt(i) * edge; if (L < 0.025 || hash(i * 0.37) > edge * 1.15) continue;
    const reps = Math.min(3, 1 + Math.floor(L * 4));
    for (let r = 0; r < reps; r++, k++) {
      const x = (i % N + hash(k) - 0.5) / N - 0.5, y = -((Math.floor(i / N) + hash(k + 9.1) - 0.5) / N - 0.5);
      let z = 0;
      const rr = Math.hypot(x, y);
      if (galaxy) {
        // coordinates along/across the major axis; the minor-axis offset came from the disk tilting away from us
        const u = x * ca - y * sa, v = x * sa + y * ca;
        void u;
        z = v * Math.tan(incl) * (hash(i) < 0.5 ? 1 : 1) + gauss(k) * 0.006;           // the disk
        const bulge = Math.exp(-(rr * rr) / 0.004);
        z += gauss(k + 3.3) * 0.03 * bulge;                                              // a round core
      } else if (planetary) {
        const R = 0.22; z = (hash(k + 1.7) < 0.5 ? -1 : 1) * Math.sqrt(Math.max(0, R * R - rr * rr)) + gauss(k) * 0.01;
      } else if (cluster) {
        z = gauss(k) * 0.09 * (L > 0.3 ? 1 : 0.6);
      } else {
        // emission nebulae and remnants: thick, billowing gas; bright cores sit forward
        z = (fbm2(x * 6 + 3.1, y * 6 - 1.7) - 0.5) * (remnant ? 0.18 : 0.26) + gauss(k) * 0.02 * (1 - L) + L * 0.04;
      }
      pos.push(x * size, y * size, z * size);
      const b = (0.1 + L * 1.0) / reps;           // many points overlap additively: keep each one faint
      col.push((px[i * 4] / 255) * b, (px[i * 4 + 1] / 255) * b, (px[i * 4 + 2] / 255) * b);
      sz.push(0.0045 + L * 0.011);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3)); geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sz, 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: cloudVert, fragmentShader: cloudFrag, uniforms: { uTime: { value: 0 }, uFocal: { value: 780 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const obj = new THREE.Points(geo, mat); obj.frustumCulled = false;
  const vp = new THREE.Vector4();
  obj.onBeforeRender = (renderer, _s, camera) => { renderer.getCurrentViewport(vp); mat.uniforms.uFocal.value = camera.projectionMatrix.elements[5] * vp.w * 0.5; }; // focal length in pixels, per eye
  return { obj, tick: (t: number) => { mat.uniforms.uTime.value = t; } };
}
