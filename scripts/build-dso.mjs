// Builds public/data/dso-catalog.json: every Messier object plus the brightest NGC/IC objects and anything with a
// common name, from OpenNGC (https://github.com/mattiaverga/OpenNGC, CC BY-SA 4.0; the output keeps that licence).
//   node scripts/build-dso.mjs
import { writeFile } from "node:fs/promises";

const BASE = "https://raw.githubusercontent.com/mattiaverga/OpenNGC/master/database_files/";
const MAG_LIMIT = 9.0; // NGC/IC objects brighter than this are worth a label; all Messier objects are kept regardless

const TYPES = {
  G: "Galaxy", GPair: "Galaxy pair", GTrpl: "Galaxy triplet", GGroup: "Galaxy group", OCl: "Open cluster", GCl: "Globular cluster",
  "Cl+N": "Cluster with nebula", Neb: "Nebula", HII: "Emission nebula", PN: "Planetary nebula", RfN: "Reflection nebula",
  EmN: "Emission nebula", SNR: "Supernova remnant", DrkN: "Dark nebula", "*Ass": "Star association", "**": "Double star", "*": "Star",
  Nova: "Nova", Other: "Other",
};

const fetchCsv = async (f) => {
  const r = await fetch(BASE + f, { headers: { "User-Agent": "farside-databuild/1.0" } });
  if (!r.ok) throw new Error(`${f}: ${r.status}`);
  const [head, ...rows] = (await r.text()).trim().split("\n").map((l) => l.split(";"));
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
};
const hms = (s) => { const [h, m, sec] = s.split(":").map(Number); return (h + m / 60 + sec / 3600) * 15; };
const dms = (s) => { const sign = s.trim().startsWith("-") ? -1 : 1; const [d, m, sec] = s.replace(/^[+-]/, "").split(":").map(Number); return sign * (d + m / 60 + sec / 3600); };
const num = (s) => (s === "" || s == null ? null : Number(s));
const pretty = (name) => name.replace(/^(NGC|IC)0*(\d+)(.*)$/, (_, cat, n, rest) => `${cat} ${n}${rest}`);

const rows = [...(await fetchCsv("NGC.csv")), ...(await fetchCsv("addendum.csv"))];
const out = [];
for (const r of rows) {
  if (!r.RA || !r.Dec || r.Type === "Dup" || r.Type === "NonEx") continue;
  // M102's identity is disputed; it is usually taken to be NGC 5866, the Spindle Galaxy
  const messier = r.M ? Number(r.M) : r.Name === "NGC5866" ? 102 : null;
  const mag = num(r["V-Mag"]) ?? num(r["B-Mag"]);
  const common = r["Common names"] ? r["Common names"].split(",")[0].trim() : "";
  if (!messier && !(mag !== null && mag <= MAG_LIMIT) && !common) continue;
  if (["*", "**", "Nova", "Other"].includes(r.Type) && !messier) continue; // single and double stars come from the star catalogue
  out.push({
    id: messier ? `M${messier}` : pretty(r.Name),
    cat: pretty(r.Name),
    name: common,
    type: TYPES[r.Type] || r.Type,
    ra: +hms(r.RA).toFixed(4),
    dec: +dms(r.Dec).toFixed(4),
    mag,
    size: num(r.MajAx), // arcmin
    minor: num(r.MinAx),
    pa: num(r.PosAng),
    con: r.Const,
    messier,
  });
}
// Messier objects first (in order), then by brightness
out.sort((a, b) => (a.messier ?? 999) - (b.messier ?? 999) || (a.mag ?? 99) - (b.mag ?? 99));
const messierCount = new Set(out.filter((o) => o.messier).map((o) => o.messier)).size;
await writeFile(new URL("../public/data/dso-catalog.json", import.meta.url), JSON.stringify({
  source: "OpenNGC (Mattia Verga et al.), CC BY-SA 4.0, https://github.com/mattiaverga/OpenNGC",
  fetched: new Date().toISOString(), count: out.length, messier: messierCount, objects: out,
}));
console.log(`${out.length} objects, ${messierCount} Messier`);
