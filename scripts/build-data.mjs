// Bakes every real dataset PARALLAX uses into static files under public/data.
// Run: npm run data   (a GitHub Action re-runs this daily so the snapshot stays fresh)
//
// Sources
//  - HYG Database v4.1 (Hipparcos + Yale Bright Star + Gliese), astronexus  -> stars.bin, stars-meta.json
//  - Stellarium "modern" sky culture (IAU constellation figures)            -> constellations.json
//  - NASA Exoplanet Archive, Planetary Systems Composite (pscomppars)        -> exoplanets.json
//  - JPL Horizons (geocentric, ICRF equatorial vectors)                       -> ephemeris.json
//  - CelesTrak GP element sets (stations + brightest satellites)              -> tle.json
import { writeFile, mkdir } from 'node:fs/promises';

const OUT = new URL('../public/data/', import.meta.url);
await mkdir(OUT, { recursive: true });
const PC_TO_LY = 3.261563777;
const get = async (url, as = 'text') => {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'parallax-vr-databuild/1.0' } });
    if (r.ok) return as === 'json' ? r.json() : r.text();
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error('fetch failed: ' + url);
};
const csv = (text) => {
  const rows = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
    }
    out.push(cur); rows.push(out);
  }
  const [h, ...rest] = rows;
  return rest.map((r) => Object.fromEntries(h.map((k, i) => [k, r[i]])));
};
const stamp = new Date().toISOString();

// ---------------------------------------------------------------- stars
console.log('HYG…');
const hyg = csv(await get('https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv'));
const keep = hyg.filter((s) => {
  const d = +s.dist, m = +s.mag;
  if (!(d > 0) || d >= 100000 || s.id === '0') return false;
  return m <= 8.0 || d <= 25;
});
// brightest first, so the dome act can render a prefix of the buffer
keep.sort((a, b) => +a.mag - +b.mag);
const N = keep.length;
const buf = new Float32Array(N * 5);
const meta = { source: 'HYG Database v4.1 (astronexus) — Hipparcos/Yale/Gliese', fetched: stamp, count: N, units: 'x,y,z parsecs ICRF equatorial; mag apparent V; ci B-V', named: {} };
const hipIndex = new Map();
keep.forEach((s, i) => {
  buf.set([+s.x, +s.y, +s.z, +s.mag, s.ci === '' ? 0.65 : +s.ci], i * 5);
  if (s.hip) hipIndex.set(s.hip, i);
  const name = s.proper || '';
  const bf = s.bf ? s.bf.replace(/\s+/g, ' ').trim() : '';
  if (name || (bf && +s.mag < 4.5)) meta.named[i] = { n: name || bf, bf, con: s.con, sp: s.spect, ly: +(+s.dist * PC_TO_LY).toFixed(2) };
});
meta.nakedEye = keep.filter((s) => +s.mag <= 6.5).length;
await writeFile(new URL('stars.bin', OUT), Buffer.from(buf.buffer));
await writeFile(new URL('stars-meta.json', OUT), JSON.stringify(meta));
console.log(`  ${N} stars (${meta.nakedEye} naked-eye), ${Object.keys(meta.named).length} named`);

// ---------------------------------------------------------------- constellations
console.log('Constellations…');
const sc = await get('https://raw.githubusercontent.com/Stellarium/stellarium/master/skycultures/modern/index.json', 'json');
const cons = [];
for (const c of sc.constellations || []) {
  const segs = [];
  for (const line of c.lines || []) {
    for (let i = 0; i < line.length - 1; i++) {
      const a = hipIndex.get(String(line[i])), b = hipIndex.get(String(line[i + 1]));
      if (a != null && b != null) segs.push(a, b);
    }
  }
  if (segs.length) cons.push({ id: c.id.replace(/^CON modern /, ''), name: c.common_name?.english || c.common_name?.native || c.id, segs });
}
await writeFile(new URL('constellations.json', OUT), JSON.stringify({ source: 'Stellarium modern sky culture (IAU figures)', cons }));
console.log(`  ${cons.length} figures`);

// ---------------------------------------------------------------- exoplanets
console.log('Exoplanets…');
const q = encodeURIComponent('select pl_name,hostname,ra,dec,sy_dist,disc_year,disc_facility,discoverymethod,pl_rade from pscomppars');
const planets = csv(await get(`https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${q}&format=csv`));
const hosts = new Map();
for (const p of planets) {
  const d = +p.sy_dist; if (!(d > 0)) continue;
  const h = hosts.get(p.hostname) || { h: p.hostname, ra: +p.ra, dec: +p.dec, pc: d, n: 0, pl: [], fac: {} };
  h.n++; if (h.pl.length < 8) h.pl.push(p.pl_name.replace(p.hostname, '').trim() || p.pl_name);
  h.fac[p.disc_facility] = (h.fac[p.disc_facility] || 0) + 1; h.yr = Math.min(h.yr || 9999, +p.disc_year || 9999);
  hosts.set(p.hostname, h);
}
const hostList = [...hosts.values()].map((h) => {
  const ra = (h.ra * Math.PI) / 180, de = (h.dec * Math.PI) / 180;
  const fac = Object.entries(h.fac).sort((a, b) => b[1] - a[1])[0][0];
  return { h: h.h, x: +(h.pc * Math.cos(de) * Math.cos(ra)).toFixed(3), y: +(h.pc * Math.cos(de) * Math.sin(ra)).toFixed(3), z: +(h.pc * Math.sin(de)).toFixed(3), ly: +(h.pc * PC_TO_LY).toFixed(1), n: h.n, pl: h.pl, fac, yr: h.yr };
});
const kepler = hostList.filter((h) => /Kepler/.test(h.fac)).length;
await writeFile(new URL('exoplanets.json', OUT), JSON.stringify({ source: 'NASA Exoplanet Archive — Planetary Systems Composite Parameters', fetched: stamp, planets: planets.length, hosts: hostList, keplerHosts: kepler }));
console.log(`  ${planets.length} planets around ${hostList.length} stars (${kepler} found by Kepler)`);

// ---------------------------------------------------------------- ephemeris (JPL Horizons)
console.log('Horizons…');
const BODIES = [
  ['10', 'Sun', 'star'], ['301', 'Moon', 'moon'], ['199', 'Mercury', 'planet'], ['299', 'Venus', 'planet'], ['499', 'Mars', 'planet'],
  ['599', 'Jupiter', 'planet'], ['699', 'Saturn', 'planet'], ['799', 'Uranus', 'planet'], ['899', 'Neptune', 'planet'], ['999', 'Pluto', 'dwarf'],
  ['-31', 'Voyager 1', 'probe'], ['-32', 'Voyager 2', 'probe'], ['-98', 'New Horizons', 'probe'], ['-170', 'James Webb Space Telescope', 'probe'], ['-96', 'Parker Solar Probe', 'probe'],
];
const start = new Date(); start.setUTCDate(start.getUTCDate() - 50); // room for "where it was" trails
const stop = new Date(start); stop.setUTCDate(stop.getUTCDate() + 170);
const ymd = (d) => d.toISOString().slice(0, 10);
const eph = { source: 'NASA/JPL Horizons — geocentric, ICRF equatorial, km', fetched: stamp, start: ymd(start), stepDays: 1, bodies: [] };
for (const [id, name, kind] of BODIES) {
  const url = `https://ssd.jpl.nasa.gov/api/horizons.api?format=json&COMMAND='${id}'&EPHEM_TYPE=VECTORS&CENTER='500@399'&REF_PLANE='FRAME'&START_TIME='${ymd(start)}'&STOP_TIME='${ymd(stop)}'&STEP_SIZE='1d'&VEC_TABLE=1&OUT_UNITS='KM-S'&CSV_FORMAT=YES`;
  const r = (await get(url, 'json')).result;
  const body = r.slice(r.indexOf('$$SOE') + 5, r.indexOf('$$EOE')).trim().split('\n');
  const pts = body.map((l) => l.split(',').slice(2, 5).map((v) => Math.round(+v)));
  eph.bodies.push({ id, name, kind, km: pts });
  console.log(`  ${name}: ${pts.length} days`);
  await new Promise((s) => setTimeout(s, 300));
}
await writeFile(new URL('ephemeris.json', OUT), JSON.stringify(eph));

// ---------------------------------------------------------------- satellites
console.log('CelesTrak…');
const tle = [];
for (const g of ['stations', 'visual']) {
  const lines = (await get(`https://celestrak.org/NORAD/elements/gp.php?GROUP=${g}&FORMAT=tle`)).split(/\r?\n/).map((s) => s.trimEnd()).filter(Boolean);
  for (let i = 0; i + 2 < lines.length + 1; i += 3) if (lines[i + 2] && !tle.some((t) => t.l1 === lines[i + 1])) tle.push({ n: lines[i].trim(), l1: lines[i + 1], l2: lines[i + 2] });
}
await writeFile(new URL('tle.json', OUT), JSON.stringify({ source: 'CelesTrak GP element sets', fetched: stamp, sats: tle }));
console.log(`  ${tle.length} satellites`);
console.log('done', stamp);
