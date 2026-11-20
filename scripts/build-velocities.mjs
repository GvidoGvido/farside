// Space velocities for Deep time: one (vx, vy, vz) per star in stars.bin, in parsecs per year (ICRF equatorial),
// from the same HYG v4.1 catalogue. Matched to stars.bin by position, so stars.bin itself never changes.
// Stars with no measured radial velocity only move across the sky (HYG then has rv = 0).
// Run: node scripts/build-velocities.mjs [path/to/hygdata_v41.csv]
import { readFile, writeFile } from 'node:fs/promises';

const DATA = new URL('../public/data/', import.meta.url);
const src = process.argv[2]
  ? await readFile(process.argv[2], 'utf8')
  : await (await fetch('https://raw.githubusercontent.com/astronexus/HYG-Database/main/hyg/CURRENT/hygdata_v41.csv', { headers: { 'User-Agent': 'parallax-vr-databuild/1.0' } })).text();

const lines = src.split(/\r?\n/);
const head = lines[0].split(',').map((h) => h.replace(/"/g, ''));
const col = (k) => head.indexOf(k);
const [ix, iy, iz, ivx, ivy, ivz, irv] = ['x', 'y', 'z', 'vx', 'vy', 'vz', 'rv'].map(col);
// split a CSV line (quoted fields may contain commas)
const split = (line) => { const out = []; let cur = '', q = false; for (const c of line) { if (c === '"') q = !q; else if (c === ',' && !q) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
const key = (x, y, z) => `${Math.fround(x)},${Math.fround(y)},${Math.fround(z)}`;
const vel = new Map();
for (let i = 1; i < lines.length; i++) {
  if (!lines[i]) continue;
  const r = split(lines[i]);
  vel.set(key(+r[ix], +r[iy], +r[iz]), [+r[ivx], +r[ivy], +r[ivz], +r[irv] !== 0]);
}

const stars = new Float32Array((await readFile(new URL('stars.bin', DATA))).buffer.slice(0));
const N = stars.length / 5, out = new Float32Array(N * 3);
const MAX = 0.0012; // pc/yr ≈ 1,170 km/s: anything faster is a catalogue error, so it stays put
let matched = 0, withRv = 0, clipped = 0;
for (let i = 0; i < N; i++) {
  const v = vel.get(key(stars[i * 5], stars[i * 5 + 1], stars[i * 5 + 2]));
  if (!v) continue;
  matched++; if (v[3]) withRv++;
  if (Math.hypot(v[0], v[1], v[2]) > MAX || !v.slice(0, 3).every(Number.isFinite)) { clipped++; continue; }
  out.set(v.slice(0, 3), i * 3);
}
await writeFile(new URL('stars-vel.bin', DATA), Buffer.from(out.buffer));
console.log(`stars ${N} · matched ${matched} · with radial velocity ${withRv} · dropped as implausible ${clipped}`);
