// Loads the static, pre-baked datasets from public/data (see scripts/build-data.mjs).
export type StarMeta = { source: string; fetched: string; count: number; nakedEye: number; named: Record<string, { n: string; bf: string; con: string; sp: string; ly: number }> };
export type Constellations = { source: string; cons: { id: string; name: string; segs: number[] }[] };
export type ExoHost = { h: string; x: number; y: number; z: number; ly: number; n: number; pl: string[]; fac: string; yr: number; rk?: number | null; per?: number | null; eqt?: number | null; m?: string; teff?: number | null };
export type Exoplanets = { source: string; fetched: string; planets: number; hosts: ExoHost[]; keplerHosts: number };
export type Ephemeris = { source: string; fetched: string; start: string; stepDays: number; bodies: { id: string; name: string; kind: string; km: number[][] }[] };
export type Tle = { source: string; fetched: string; sats: { n: string; l1: string; l2: string }[] };

import type { SmallBodies } from './small.js';
export type Data = { stars: Float32Array; meta: StarMeta; cons: Constellations; exo: Exoplanets; eph: Ephemeris; tle: Tle; small: SmallBodies | null; vel: Float32Array | null };

const url = (p: string) => `${import.meta.env.BASE_URL}data/${p}`;
export async function loadData(onProgress?: (label: string) => void): Promise<Data> {
  const j = async <T>(p: string, label: string): Promise<T> => { const r = await fetch(url(p)); if (!r.ok) throw new Error(`${p}: ${r.status}`); onProgress?.(label); return r.json(); };
  const [bin, meta, cons, exo, eph, tle] = await Promise.all([
    fetch(url('stars.bin')).then((r) => { if (!r.ok) throw new Error('stars.bin'); onProgress?.('stars'); return r.arrayBuffer(); }),
    j<StarMeta>('stars-meta.json', 'names'),
    j<Constellations>('constellations.json', 'constellations'),
    j<Exoplanets>('exoplanets.json', 'exoplanets'),
    j<Ephemeris>('ephemeris.json', 'ephemeris'),
    j<Tle>('tle.json', 'satellites'),
  ]);
  // optional: comets & asteroids (older snapshots may not have it)
  const small = await fetch(url('smallbodies.json')).then((r) => (r.ok ? r.json() : null)).catch(() => null) as SmallBodies | null;
  // optional: each star's space velocity (pc/yr, ICRF), for Deep time (scripts/build-velocities.mjs)
  const vel = await fetch(url('stars-vel.bin')).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null);
  const stars = new Float32Array(bin), v = vel && vel.byteLength === (stars.length / 5) * 12 ? new Float32Array(vel) : null;
  return { stars, meta, cons, exo, eph, tle, small, vel: v };
}

// Curated deep-sky objects (positions J2000; sizes in arcminutes; distances from NASA/ESA/SIMBAD summaries).
export type Dso = { id: string; name: string; ra: number; dec: number; w: number; h: number; pa: number; ly: number; kind: string; note: string };
export const DSOS: Dso[] = [
  { id: 'M31', name: 'Andromeda Galaxy', ra: 10.6847, dec: 41.2690, w: 190, h: 60, pa: 35, ly: 2.5e6, kind: 'Spiral galaxy', note: 'About a trillion stars. The farthest thing most people can see without a telescope.' },
  { id: 'M42', name: 'Orion Nebula', ra: 83.8221, dec: -5.3911, w: 85, h: 60, pa: 0, ly: 1344, kind: 'Star-forming nebula', note: 'A stellar nursery lit by the young Trapezium stars at its heart.' },
  { id: 'M45', name: 'Pleiades', ra: 56.75, dec: 24.1167, w: 110, h: 110, pa: 0, ly: 444, kind: 'Open star cluster', note: 'About 100 million years old; its brightest members are hot blue B-type stars.' },
  { id: 'M44', name: 'Beehive Cluster', ra: 130.1, dec: 19.67, w: 95, h: 95, pa: 0, ly: 577, kind: 'Open star cluster', note: 'Around 1,000 stars; known to Ptolemy as a "nebulous mass".' },
  { id: 'M13', name: 'Hercules Globular Cluster', ra: 250.4235, dec: 36.4613, w: 20, h: 20, pa: 0, ly: 22200, kind: 'Globular cluster', note: 'Several hundred thousand stars packed into a sphere ~145 light-years wide.' },
  { id: 'M8', name: 'Lagoon Nebula', ra: 270.9042, dec: -24.3867, w: 90, h: 40, pa: 0, ly: 4100, kind: 'Emission nebula', note: 'A cloud of glowing hydrogen where new stars are forming.' },
  { id: 'M57', name: 'Ring Nebula', ra: 283.3963, dec: 33.0292, w: 1.4, h: 1, pa: 60, ly: 2570, kind: 'Planetary nebula', note: 'The shell of gas thrown off by a dying Sun-like star.' },
  { id: 'M1', name: 'Crab Nebula', ra: 83.6331, dec: 22.0145, w: 7, h: 5, pa: 45, ly: 6500, kind: 'Supernova remnant', note: 'Debris of a star whose explosion was recorded by astronomers in 1054.' },
  { id: 'M51', name: 'Whirlpool Galaxy', ra: 202.4696, dec: 47.1952, w: 11, h: 7, pa: 0, ly: 23e6, kind: 'Spiral galaxy', note: 'A face-on spiral interacting with a smaller companion galaxy.' },
  { id: 'M81', name: "Bode's Galaxy", ra: 148.8882, dec: 69.0653, w: 27, h: 14, pa: 157, ly: 11.8e6, kind: 'Spiral galaxy', note: 'One of the brightest galaxies in the northern sky.' },
  { id: 'NGC869', name: 'Double Cluster', ra: 34.75, dec: 57.13, w: 60, h: 30, pa: 90, ly: 7500, kind: 'Open star clusters', note: 'Two young clusters side by side in Perseus.' },
  { id: 'LMC', name: 'Large Magellanic Cloud', ra: 80.8938, dec: -69.7561, w: 645, h: 550, pa: 170, ly: 163000, kind: 'Satellite galaxy', note: 'A companion galaxy of the Milky Way, visible from the southern hemisphere.' },
  { id: 'SMC', name: 'Small Magellanic Cloud', ra: 13.1867, dec: -72.8286, w: 320, h: 185, pa: 45, ly: 200000, kind: 'Satellite galaxy', note: 'A dwarf galaxy orbiting the Milky Way.' },
  { id: 'NGC3372', name: 'Carina Nebula', ra: 161.265, dec: -59.867, w: 120, h: 120, pa: 0, ly: 8500, kind: 'Emission nebula', note: 'Home of Eta Carinae, one of the most massive stars known.' },
  { id: 'SgrA', name: 'Sagittarius A*', ra: 266.4168, dec: -29.0078, w: 60, h: 60, pa: 0, ly: 26670, kind: 'Supermassive black hole', note: 'The black hole at the heart of our galaxy, 4 million times the mass of the Sun.' },
];

// When the light you see left: a handful of anchors for the look-back panel.
export const HISTORY: [number, string][] = [
  [2025, 'last year'], [2020, 'the year the world went into lockdown'], [2012, 'Curiosity landed on Mars'], [2007, 'the first iPhone went on sale'],
  [2001, 'Wikipedia launched'], [1997, 'Pathfinder put the first rover on Mars'], [1990, 'Hubble was launched'], [1989, 'the Berlin Wall fell'],
  [1977, 'both Voyager probes were launched'], [1969, 'Apollo 11 landed on the Moon'], [1961, 'Yuri Gagarin became the first human in space'],
  [1957, 'Sputnik became the first artificial satellite'], [1945, 'the Second World War ended'], [1927, 'Lindbergh flew solo across the Atlantic'],
  [1915, 'Einstein published general relativity'], [1903, 'the Wright brothers first flew'], [1889, 'the Eiffel Tower opened'],
  [1876, 'the telephone was patented'], [1859, 'Darwin published On the Origin of Species'], [1846, 'Neptune was discovered by calculation'],
  [1815, 'the Battle of Waterloo was fought'], [1804, 'Beethoven was writing his Eroica symphony'], [1789, 'the French Revolution began'],
  [1781, 'William Herschel discovered Uranus'], [1776, 'the US Declaration of Independence was signed'], [1759, "Halley's comet returned as predicted"],
  [1735, 'Linnaeus published his system for naming life'], [1705, 'Halley predicted the return of his comet'], [1687, 'Newton published the Principia'],
  [1665, 'the Great Plague swept London'], [1643, 'Louis XIV became king of France'], [1632, 'Galileo published his Dialogue'],
  [1610, 'Galileo first turned a telescope on Jupiter'], [1605, 'Don Quixote was published'], [1600, 'Shakespeare was writing Hamlet'],
  [1572, "Tycho Brahe saw a 'new star' in Cassiopeia"], [1543, 'Copernicus put the Sun at the centre'], [1519, "Magellan's fleet set out to circle the globe"],
  [1503, 'Leonardo began the Mona Lisa'], [1492, 'Columbus crossed the Atlantic'], [1455, 'Gutenberg printed his Bible'],
  [1431, 'Joan of Arc was tried'], [1420, 'the Forbidden City was completed'], [1400, 'Chaucer died, leaving The Canterbury Tales unfinished'],
  [1347, 'the Black Death reached Europe'], [1300, 'Dante was writing the Divine Comedy'], [1271, 'Marco Polo set out for China'],
  [1215, 'Magna Carta was sealed'], [1163, 'building began on Notre-Dame de Paris'], [1096, 'the First Crusade set out'],
  [1066, 'the Normans invaded England'], [1054, 'astronomers recorded the supernova that made the Crab Nebula'], [1000, 'Norse sailors reached North America'],
  [868, 'the oldest dated printed book was made'], [800, 'Charlemagne was crowned emperor'], [711, 'the Moors crossed into Spain'],
  [622, 'the Islamic calendar began'], [537, 'the Hagia Sophia was completed'], [476, 'the Western Roman Empire fell'], [400, 'the Roman Empire was splitting'],
  [300, 'the Maya were building their great cities'], [125, 'the Pantheon in Rome was finished'], [79, 'Vesuvius buried Pompeii'], [1, 'the calendar year 1 began'],
  [-221, 'the first emperor unified China'], [-331, 'Alexander founded Alexandria'], [-480, 'the Battle of Thermopylae was fought'],
  [-776, 'the first recorded Olympic Games were held'], [-1200, 'the Bronze Age was ending'], [-1550, 'the New Kingdom began in Egypt'],
  [-2560, 'the Great Pyramid of Giza was being built'], [-3000, 'Stonehenge was begun'], [-3200, 'writing was being invented in Mesopotamia'],
  [-10000, 'people were starting to farm'], [-40000, 'humans were painting the first cave art'], [-300000, 'the earliest Homo sapiens were alive'],
  [-2.5e6, 'the first stone tools were being made'], [-6e6, 'our ancestors split from chimpanzees'], [-66e6, 'the dinosaurs were still alive'],
];
export function historyEvent(yearLeft: number): [number, string] {
  for (const h of HISTORY) if (h[0] <= yearLeft) return h;
  return HISTORY[HISTORY.length - 1];
}
export function historyFor(yearLeft: number): string {
  let best = HISTORY[HISTORY.length - 1];
  for (const h of HISTORY) if (h[0] <= yearLeft) { best = h; break; }
  return best[1];
}
export const yearLabel = (y: number) => (y < -9999 ? `${(-y / 1e6 >= 1 ? (-y / 1e6).toFixed(1) + ' million' : Math.round(-y).toLocaleString('en-US'))} years ago` : y <= 0 ? `${-y + 1} BC` : `${Math.round(y)}`);
