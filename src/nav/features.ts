// Places on the map that have no name to list: the coast, the nearest beach, a lake's shore, a river. Asked for "the
// nearest coast" with only named peaks, towns and landmarks to choose from, the guide picked a mountain inland. These are
// worked out from the same OpenFreeMap tiles "Save this place" keeps (z12 within 15 km, z10 within 60 km), so they work
// offline: the nearest point of the sea's edge, of a lake's, of a river, and the nearest beach, each with how far and
// which way.
import Pbf from "pbf";
import { VectorTile } from "@mapbox/vector-tile";
import { ofmTemplate, tileToLonLat, toLocal, vectorTileUrls } from "../universe/osm-world";

export type GeoFeature = { name: string; kind: "coast" | "beach" | "lake" | "river"; lat: number; lon: number; distM: number; bearing: number };

type XY = { x: number; y: number };
const DEG = Math.PI / 180;

/** The nearest point of a segment to the origin (local metres). */
function nearestOnSeg(a: XY, b: XY): XY {
  const dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, -(a.x * dx + a.y * dy) / L2)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

type Best = { d: number; p: XY; name?: string };
const keep = (best: Best | null, p: XY, name?: string): Best | null => { const d = Math.hypot(p.x, p.y); return !best || d < best.d ? { d, p, name } : best; };

/** One tile's contribution: nearest coast, lake shore, river and beach to the origin (local metres; x east, y south). */
function scan(buf: ArrayBuffer, tx: number, ty: number, z: number, lat0: number, lon0: number, out: Record<string, Best | null>, names: { cls: string; name: string; p: XY }[]) {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
  const loc = (E: number) => (q: XY): XY => { const ll = tileToLonLat(tx + q.x / E, ty + q.y / E, z); const l = toLocal(lat0, lon0, ll.lat, ll.lon); return { x: l.x, y: l.z }; };
  // (a polygon's edge along the tile's border, or in its buffer, is where the tile cut it, not a shore)
  const onBorder = (a: XY, b: XY, E: number) => (a.x <= 0 && b.x <= 0) || (a.y <= 0 && b.y <= 0) || (a.x >= E && b.x >= E) || (a.y >= E && b.y >= E);
  const water = vt.layers.water;
  if (water) for (let i = 0; i < water.length; i++) {
    const f = water.feature(i); if (f.type !== 3) continue;
    const cls = String((f.properties as Record<string, unknown>).class ?? "");
    const key = /^(ocean|sea|bay)$/.test(cls) ? "coast" : cls === "lake" ? "lake" : null; if (!key) continue;
    const L = loc(water.extent);
    for (const ring of f.loadGeometry()) for (let k = 1; k < ring.length; k++) {
      if (onBorder(ring[k - 1], ring[k], water.extent)) continue;
      out[key] = keep(out[key], nearestOnSeg(L(ring[k - 1]), L(ring[k])));
    }
  }
  const ww = vt.layers.waterway;
  if (ww) for (let i = 0; i < ww.length; i++) {
    const f = ww.feature(i); if (f.type !== 2) continue;
    const p = f.properties as Record<string, unknown>; if (p.class !== "river") continue;
    const L = loc(ww.extent), name = String(p["name:latin"] ?? p.name ?? "").trim() || undefined;
    for (const line of f.loadGeometry()) for (let k = 1; k < line.length; k++) out.river = keep(out.river, nearestOnSeg(L(line[k - 1]), L(line[k])), name);
  }
  // beaches: OpenStreetMap's natural=beach (landcover sand/beach) and named beach points
  const lc = vt.layers.landcover;
  if (lc) for (let i = 0; i < lc.length; i++) {
    const f = lc.feature(i); const p = f.properties as Record<string, unknown>;
    if (p.subclass !== "beach") continue;
    const L = loc(lc.extent);
    for (const ring of f.loadGeometry()) for (const q of ring) out.beach = keep(out.beach, L(q));
  }
  const poi = vt.layers.poi;
  if (poi) for (let i = 0; i < poi.length; i++) {
    const f = poi.feature(i); const p = f.properties as Record<string, unknown>;
    if (!/beach/.test(`${p.class ?? ""} ${p.subclass ?? ""}`)) continue;
    const g = f.loadGeometry()[0]?.[0]; if (!g) continue;
    out.beach = keep(out.beach, loc(poi.extent)(g), String(p["name:latin"] ?? p.name ?? "").trim() || undefined);
  }
  const wn = vt.layers.water_name;
  if (wn) for (let i = 0; i < wn.length; i++) {
    const f = wn.feature(i); const p = f.properties as Record<string, unknown>;
    const name = String(p["name:latin"] ?? p.name ?? "").trim(); const g = f.loadGeometry()[0]?.[0]; if (!name || !g) continue;
    names.push({ cls: String(p.class ?? ""), name, p: loc(wn.extent)(g) });
  }
}

const cache = new Map<string, Promise<GeoFeature[]>>();

/** The coast, the nearest beach, lake shore and river around a point (offline from the saved tiles), nearest first. */
export function nearbyFeatures(lat0: number, lon0: number): Promise<GeoFeature[]> {
  const key = `${lat0.toFixed(3)},${lon0.toFixed(3)}`;
  let p = cache.get(key);
  if (!p) { p = find(lat0, lon0).catch(() => []); cache.set(key, p); }
  return p;
}

async function find(lat0: number, lon0: number): Promise<GeoFeature[]> {
  const tpl = await ofmTemplate(); if (!tpl) return [];
  const out: Record<string, Best | null> = { coast: null, lake: null, river: null, beach: null };
  const names: { cls: string; name: string; p: XY }[] = [];
  const load = async (z: number, half: number) => {
    await Promise.all(vectorTileUrls(tpl, lat0, lon0, half, z).map(async (u) => {
      const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(u); if (!m) return;
      try { const r = await fetch(u); if (r.ok) scan(await r.arrayBuffer(), +m[2], +m[3], z, lat0, lon0, out, names); } catch { /* a missing tile: a gap */ }
    }));
  };
  await load(12, 15000);
  // no sea within 15 km: the coarser tiles further out
  if (!out.coast) await load(10, 60000);
  const res: GeoFeature[] = [];
  const add = (kind: GeoFeature["kind"], b: Best | null, label: (n?: string) => string) => {
    if (!b) return;
    const lat = lat0 - b.p.y / 111320, lon = lon0 + b.p.x / (111320 * Math.cos(lat0 * DEG));
    res.push({ name: label(b.name), kind, lat, lon, distM: b.d, bearing: ((Math.atan2(b.p.x, -b.p.y) / DEG) + 360) % 360 });
  };
  // the sea's name: the nearest sea, bay or strait name on the map, if any
  const sea = names.filter((n) => /^(ocean|sea|bay|strait|gulf)$/.test(n.cls)).sort((a, b) => Math.hypot(a.p.x, a.p.y) - Math.hypot(b.p.x, b.p.y))[0]?.name;
  const lake = names.filter((n) => n.cls === "lake").sort((a, b) => Math.hypot(a.p.x - (out.lake?.p.x ?? 0), a.p.y - (out.lake?.p.y ?? 0)) - Math.hypot(b.p.x - (out.lake?.p.x ?? 0), b.p.y - (out.lake?.p.y ?? 0)))[0]?.name;
  add("coast", out.coast, () => (sea ? `the coast (${sea})` : "the coast"));
  add("beach", out.beach, (n) => n ?? "the nearest beach");
  add("lake", out.lake, () => (lake ? `${lake} (shore)` : "the lake shore"));
  add("river", out.river, (n) => (n ? `${n} (river)` : "the river"));
  return res.sort((a, b) => a.distM - b.distM);
}
