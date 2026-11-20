// Comets and asteroids that matter *right now*, baked from NASA/JPL (no CORS at runtime).
//  - JPL SBDB Query API: comets with perihelion within ±150 days        -> the brightest few
//  - JPL CNEOS Close-Approach API: asteroids passing Earth within ±45 d   -> the biggest + the closest
//  - JPL Horizons: daily geocentric ICRF vectors for each (same frame and window as ephemeris.json)
import { writeFile, readFile } from 'node:fs/promises';

const OUT = new URL('../public/data/', import.meta.url);
const get = async (url) => {
  for (let i = 0; i < 3; i++) {
    const r = await fetch(url, { headers: { 'User-Agent': 'parallax-vr-databuild/1.0' } });
    if (r.ok) return r.json();
    await new Promise((s) => setTimeout(s, 1500 * (i + 1)));
  }
  throw new Error('fetch failed: ' + url);
};
const eph = JSON.parse(await readFile(new URL('ephemeris.json', OUT), 'utf8'));
const start = new Date(eph.start + 'T00:00:00Z'), days = eph.bodies[0].km.length - 1;
const stop = new Date(start.getTime() + days * 86400000);
const ymd = (d) => d.toISOString().slice(0, 10);
const jd = (d) => d.getTime() / 86400000 + 2440587.5;
const now = new Date();

async function vectors(command) {
  const url = `https://ssd.jpl.nasa.gov/api/horizons.api?format=json&COMMAND='${encodeURIComponent(command)}'&EPHEM_TYPE=VECTORS&CENTER='500@399'&REF_PLANE='FRAME'&START_TIME='${ymd(start)}'&STOP_TIME='${ymd(stop)}'&STEP_SIZE='1d'&VEC_TABLE=1&OUT_UNITS='KM-S'&CSV_FORMAT=YES`;
  const r = (await get(url)).result;
  if (!r.includes('$$SOE')) return null;
  const body = r.slice(r.indexOf('$$SOE') + 5, r.indexOf('$$EOE')).trim().split('\n');
  await new Promise((s) => setTimeout(s, 300));
  return body.map((l) => l.split(',').slice(2, 5).map((v) => Math.round(+v)));
}

// ---------------- comets
console.log('Comets (SBDB)…');
const cdata = encodeURIComponent(JSON.stringify({ AND: ['q|LT|3', `tp|RG|${jd(now) - 150}|${jd(now) + 150}`] }));
const cq = await get(`https://ssd-api.jpl.nasa.gov/sbdb_query.api?fields=full_name,pdes,q,tp,M1,K1&sb-kind=c&sb-cdata=${cdata}`);
const crow = cq.data.filter((r) => r[4]).map((r) => ({ name: r[0].trim(), des: r[1], q: +r[2], tp: +r[3], M1: +r[4], K1: +(r[5] || 10) }))
  .sort((a, b) => (a.M1 + a.K1 * Math.log10(a.q)) - (b.M1 + b.K1 * Math.log10(b.q))).slice(0, 8);
const comets = [];
for (const c of crow) {
  const km = await vectors(`DES=${c.des};CAP;NOFRAG;`);
  if (!km || km.length !== days + 1) { console.log('  skip', c.name); continue; }
  const perihelion = new Date((c.tp - 2440587.5) * 86400000).toISOString().slice(0, 10);
  comets.push({ name: c.name, des: c.des, q: c.q, perihelion, M1: c.M1, K1: c.K1, km });
  console.log(`  ${c.name}: perihelion ${perihelion}, q ${c.q} AU`);
}

// ---------------- asteroids
console.log('Asteroids (CNEOS)…');
const d0 = new Date(now.getTime() - 45 * 86400000), d1 = new Date(now.getTime() + 45 * 86400000);
const ca = await get(`https://ssd-api.jpl.nasa.gov/cad.api?date-min=${ymd(d0)}&date-max=${ymd(d1)}&dist-max=0.05&fullname=true`);
const f = Object.fromEntries(ca.fields.map((k, i) => [k, i]));
const rows = ca.data.map((r) => ({ des: r[f.des], name: (r[f.fullname] || r[f.des]).trim(), cd: r[f.cd], dist: +r[f.dist], v: +r[f.v_rel], H: +r[f.h] }));
const pick = [...rows].sort((a, b) => a.H - b.H).slice(0, 6);
for (const r of [...rows].sort((a, b) => a.dist - b.dist)) { if (pick.length >= 10) break; if (!pick.includes(r)) pick.push(r); }
const asteroids = [];
for (const a of pick) {
  const km = await vectors(/^\d+$/.test(a.des) ? `${a.des};` : `DES=${a.des};`);
  if (!km || km.length !== days + 1) { console.log('  skip', a.name); continue; }
  const diamM = Math.round(1329e3 / Math.sqrt(0.14) * Math.pow(10, -a.H / 5)); // assumes a typical albedo of 0.14
  asteroids.push({ name: a.name, des: a.des, H: a.H, closest: a.cd, closestAU: a.dist, vKmS: a.v, diamM, km });
  console.log(`  ${a.name}: ${a.cd}, ${(a.dist * 389.17).toFixed(1)} lunar distances, ~${diamM} m`);
}
await writeFile(new URL('smallbodies.json', OUT), JSON.stringify({ source: 'NASA/JPL SBDB + CNEOS + Horizons', fetched: now.toISOString(), start: eph.start, stepDays: 1, comets, asteroids }));
console.log('done');
