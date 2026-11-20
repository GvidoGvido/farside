// Fetches reference values from NASA JPL Horizons (observer tables) and stores them as test fixtures,
// so Farside's sky engine can be checked against JPL in CI without network access.
//
//   node tools/fetch-jpl-fixtures.mjs        → test/fixtures/jpl-horizons.json
//
// Quantities: 4 = apparent azimuth & elevation (airless, i.e. no refraction), 9 = visual magnitude.
// Docs: https://ssd-api.jpl.nasa.gov/doc/horizons.html
import { writeFile, mkdir } from "node:fs/promises";

const SITES = [
  { id: "riga", label: "Riga, Latvia", lat: 56.9496, lon: 24.1052, elevKm: 0.01 },
  { id: "atacama", label: "Cerro Paranal, Chile (dark site)", lat: -24.6272, lon: -70.4045, elevKm: 2.635 },
  { id: "sydney", label: "Sydney, Australia", lat: -33.8688, lon: 151.2093, elevKm: 0.05 },
];
const BODIES = [
  ["Sun", "10"], ["Moon", "301"], ["Mercury", "199"], ["Venus", "299"], ["Mars", "499"],
  ["Jupiter", "599"], ["Saturn", "699"], ["Uranus", "799"], ["Neptune", "899"],
];
// Spread over the hackathon window and beyond, at different times of day, so the engine is checked
// across the Moon's motion and Earth's rotation, not at one convenient moment.
const TIMES = ["2026-11-20T18:00:00Z", "2026-11-25T03:30:00Z", "2026-11-30T21:15:00Z", "2027-03-14T12:00:00Z", "2027-08-02T23:45:00Z"];
const jd = (iso) => Date.parse(iso) / 86400000 + 2440587.5;

async function horizons(cmd, site) {
  const q = new URLSearchParams({
    format: "json", COMMAND: `'${cmd}'`, EPHEM_TYPE: "OBSERVER", CENTER: "'coord@399'", COORD_TYPE: "GEODETIC",
    SITE_COORD: `'${site.lon},${site.lat},${site.elevKm}'`, TLIST: `'${TIMES.map((t) => jd(t).toFixed(6)).join(" ")}'`,
    TLIST_TYPE: "JD", TIME_TYPE: "UT", QUANTITIES: "'4,9'", ANG_FORMAT: "DEG", APPARENT: "AIRLESS",
    EXTRA_PREC: "YES", CSV_FORMAT: "YES", OBJ_DATA: "NO",
  });
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(`https://ssd.jpl.nasa.gov/api/horizons.api?${q}`, { headers: { "User-Agent": "farside-fixtures/1.0" } });
    if (r.ok) return (await r.json()).result;
    await new Promise((s) => setTimeout(s, 2000 * (attempt + 1)));
  }
  throw new Error(`Horizons failed for ${cmd} at ${site.id}`);
}

function parse(result) {
  const body = result.split("$$SOE")[1]?.split("$$EOE")[0];
  if (!body) throw new Error("No ephemeris block in Horizons result:\n" + result.slice(0, 600));
  const header = result.split("$$SOE")[0].trim().split("\n").filter((l) => l.includes(",")).pop().split(",").map((s) => s.trim());
  const col = (name) => header.findIndex((h) => h.startsWith(name));
  const iAz = col("Azi"), iEl = col("Elev"), iMag = col("APmag");
  if (iAz < 0 || iEl < 0) throw new Error("Unexpected Horizons columns: " + header.join("|"));
  return body.trim().split("\n").map((line) => {
    const c = line.split(",").map((s) => s.trim());
    const mag = iMag >= 0 ? Number(c[iMag]) : NaN;
    return { az: Number(c[iAz]), alt: Number(c[iEl]), mag: Number.isFinite(mag) ? mag : null };
  });
}

const out = { source: "NASA/JPL Horizons API, observer tables (QUANTITIES 4,9, APPARENT=AIRLESS)", fetched: new Date().toISOString(), times: TIMES, sites: SITES, values: {} };
for (const site of SITES) {
  out.values[site.id] = {};
  for (const [name, cmd] of BODIES) {
    const rows = parse(await horizons(cmd, site));
    if (rows.length !== TIMES.length) throw new Error(`${name}@${site.id}: expected ${TIMES.length} rows, got ${rows.length}`);
    out.values[site.id][name] = rows;
    process.stdout.write(`${site.id}/${name} `);
    await new Promise((s) => setTimeout(s, 400));
  }
}
await mkdir(new URL("../test/fixtures/", import.meta.url), { recursive: true });
await writeFile(new URL("../test/fixtures/jpl-horizons.json", import.meta.url), JSON.stringify(out, null, 1));
console.log("\nwrote test/fixtures/jpl-horizons.json");
