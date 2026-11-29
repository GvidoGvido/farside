// The streets and paths around a place, from the same z14 OpenFreeMap vector tiles the free world's buildings and the
// map are drawn from (and "Save this place" keeps for offline use, under the same URLs): the `transportation` layer's
// lines for the walking graph and `transportation_name` for the street names, clipped to each tile's own square (tiles
// overlap by a buffer) and turned into metres in the place's horizon frame.
import Pbf from "pbf";
import { VectorTile } from "@mapbox/vector-tile";
import { BUILD_Z, lonLatToTile, ofmTemplate, tileToLonLat, toLatLon, toLocal } from "../universe/osm-world";
import type { NamedLine, Pt, Way } from "./route";

type XY = { x: number; y: number };

/** Clips a polyline to the square [0, s]²: the pieces inside, cut exactly at the edges (Liang–Barsky per segment), so
 *  the same street in the neighbouring tile ends at the same point on the shared edge. */
export function clipLine(line: XY[], s: number): XY[][] {
  const out: XY[][] = []; let cur: XY[] | null = null;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1], b = line[i], dx = b.x - a.x, dy = b.y - a.y;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, a.x], [dx, s - a.x], [-dy, a.y], [dy, s - a.y]] as [number, number][]) {
      if (p === 0) { if (q < 0) { ok = false; break; } continue; }
      const r = q / p;
      if (p < 0) { if (r > t1) { ok = false; break; } if (r > t0) t0 = r; } else { if (r < t0) { ok = false; break; } if (r < t1) t1 = r; }
    }
    if (!ok) { cur = null; continue; }
    const pa = { x: a.x + t0 * dx, y: a.y + t0 * dy }, pb = { x: a.x + t1 * dx, y: a.y + t1 * dy };
    if (!cur || t0 > 0) { cur = [pa]; out.push(cur); }
    cur.push(pb);
    if (t1 < 1) cur = null;
  }
  return out.filter((l) => l.length >= 2);
}

type TileData = { ways: { w: Omit<Way, "pts">; ll: { lat: number; lon: number }[] }[]; names: { name: string; ll: { lat: number; lon: number }[] }[] };
const decoded = new Map<string, Promise<TileData | null>>();

function decode(buf: ArrayBuffer, tx: number, ty: number, z: number): TileData {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
  const out: TileData = { ways: [], names: [] };
  const toLL = (E: number) => (p: XY) => tileToLonLat(tx + p.x / E, ty + p.y / E, z);
  const t = vt.layers.transportation;
  if (t) for (let i = 0; i < t.length; i++) {
    const f = t.feature(i); if (f.type !== 2) continue;
    const p = f.properties as Record<string, unknown>;
    const w = { cls: String(p.class ?? ""), sub: p.subclass ? String(p.subclass) : undefined, brunnel: p.brunnel ? String(p.brunnel) : undefined, layer: p.layer !== undefined ? Number(p.layer) : undefined, foot: p.foot ? String(p.foot) : undefined, access: p.access ? String(p.access) : undefined };
    if (/^(motorway|trunk|rail|transit|ferry|aerialway|raceway|busway|bridge)/.test(w.cls) || /construction/.test(w.cls)) continue;
    for (const line of f.loadGeometry()) for (const piece of clipLine(line, t.extent)) out.ways.push({ w, ll: piece.map(toLL(t.extent)) });
  }
  const n = vt.layers.transportation_name;
  if (n) for (let i = 0; i < n.length; i++) {
    const f = n.feature(i); if (f.type !== 2) continue;
    const p = f.properties as Record<string, unknown>;
    const name = String(p["name:latin"] ?? p.name ?? "").trim(); if (!name) continue;
    for (const line of f.loadGeometry()) for (const piece of clipLine(line, n.extent)) out.names.push({ name, ll: piece.map(toLL(n.extent)) });
  }
  return out;
}

function tile(tpl: string, x: number, y: number, signal?: AbortSignal, z = BUILD_Z): Promise<TileData | null> {
  const url = tpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
  let p = decoded.get(url);
  if (!p) {
    p = fetch(url, { signal }).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => (b ? decode(b, x, y, z) : null)).catch(() => null);
    p.then((d) => { if (!d) decoded.delete(url); }); // a failed tile is asked for again next time
    decoded.set(url, p);
    if (decoded.size > 60) decoded.delete(decoded.keys().next().value!);
  }
  return p;
}

export type Area = { ways: Way[]; names: NamedLine[]; tiles: number; loaded: number };

/** The tiles (z14, or z12 for long walks) covering a box (local metres around lat0/lon0, padded). */
export function areaTiles(lat0: number, lon0: number, box: { x0: number; z0: number; x1: number; z1: number }, z = BUILD_Z) {
  const a = toLatLon(lat0, lon0, box.x0, box.z1), b = toLatLon(lat0, lon0, box.x1, box.z0);
  const ta = lonLatToTile(a.lon, a.lat, z), tb = lonLatToTile(b.lon, b.lat, z);
  const list: { x: number; y: number }[] = [];
  for (let y = Math.floor(tb.y); y <= Math.floor(ta.y); y++) for (let x = Math.floor(ta.x); x <= Math.floor(tb.x); x++) list.push({ x, y });
  return list;
}

/** The walkable lines and street names within a box around two points (local metres, origin lat0/lon0). */
export async function loadArea(lat0: number, lon0: number, pts: Pt[], pad = 500, maxTiles = 30, signal?: AbortSignal, z = BUILD_Z): Promise<Area | null> {
  const tpl = await ofmTemplate(); if (!tpl) return null;
  const box = { x0: Math.min(...pts.map((p) => p.x)) - pad, x1: Math.max(...pts.map((p) => p.x)) + pad, z0: Math.min(...pts.map((p) => p.z)) - pad, z1: Math.max(...pts.map((p) => p.z)) + pad };
  const list = areaTiles(lat0, lon0, box, z);
  if (list.length > maxTiles) return { ways: [], names: [], tiles: list.length, loaded: 0 };
  const got = await Promise.all(list.map((t) => tile(tpl, t.x, t.y, signal, z)));
  const local = (ll: { lat: number; lon: number }) => toLocal(lat0, lon0, ll.lat, ll.lon);
  const ways: Way[] = [], names: NamedLine[] = [];
  for (const d of got) {
    if (!d) continue;
    for (const w of d.ways) ways.push({ ...w.w, pts: w.ll.map(local) });
    for (const n of d.names) names.push({ name: n.name, pts: n.ll.map(local) });
  }
  return { ways, names, tiles: list.length, loaded: got.filter(Boolean).length };
}
