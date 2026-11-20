// Adds what makes each planetary system different to public/data/exoplanets.json:
// its biggest planet's size, orbit and temperature, how it was found, and the host star's temperature.
// (Also run from build-data via `npm run data`.)
import { readFile, writeFile } from 'node:fs/promises';
const FILE = new URL('../public/data/exoplanets.json', import.meta.url);
const q = encodeURIComponent('select hostname,pl_rade,pl_orbper,pl_eqt,discoverymethod,st_teff from pscomppars');
const res = await fetch(`https://exoplanetarchive.ipac.caltech.edu/TAP/sync?query=${q}&format=json`);
if (!res.ok) throw new Error(`archive ${res.status}`);
const rows = await res.json();
const by = new Map();
for (const r of rows) { const a = by.get(r.hostname) || []; a.push(r); by.set(r.hostname, a); }
const data = JSON.parse(await readFile(FILE, 'utf8'));
let hit = 0;
for (const h of data.hosts) {
  const ps = by.get(h.h); if (!ps) continue; hit++;
  const big = ps.filter((p) => p.pl_rade > 0).sort((a, b) => b.pl_rade - a.pl_rade)[0] || ps[0];
  const methods = {}; for (const p of ps) methods[p.discoverymethod] = (methods[p.discoverymethod] || 0) + 1;
  h.rk = big.pl_rade ? +(+big.pl_rade).toFixed(2) : null;          // Earth radii
  h.per = big.pl_orbper ? +(+big.pl_orbper).toFixed(2) : null;     // days
  h.eqt = big.pl_eqt ? Math.round(big.pl_eqt) : null;              // K
  h.m = Object.entries(methods).sort((a, b) => b[1] - a[1])[0][0];
  h.teff = ps.find((p) => p.st_teff)?.st_teff ? Math.round(ps.find((p) => p.st_teff).st_teff) : null;
}
await writeFile(FILE, JSON.stringify(data));
console.log(`enriched ${hit}/${data.hosts.length} hosts`);
