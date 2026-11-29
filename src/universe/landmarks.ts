// What's out there: named peaks, towns and landmarks around you, each placed where it really is on your horizon and
// kept only if you could actually see it (terrain in the way hides it). From OpenStreetMap via OpenFreeMap's vector
// tiles: peaks (with heights) and towns from zoom-10 tiles out to 60 km, landmarks (churches, towers, castles,
// viewpoints…) from the zoom-14 tiles around you. These are the same tiles "Save this place" keeps, so it all works
// offline too. Google's tiles carry no names: they give the look, OpenStreetMap gives the names.
import Pbf from 'pbf';
import { VectorTile } from '@mapbox/vector-tile';
import { BUILD_KM, BUILD_Z, drop, ofmTemplate, tileToLonLat, toLocal, vectorTileUrls } from './osm-world';

export const PEAKS_Z = 10, PEAKS_KM = 60;
// zoom-10 tiles keep only each area's most prominent peaks; the nearer summits come from zoom 12
export const NEAR_PEAKS_Z = 12, NEAR_PEAKS_KM = 15;
const DEG = Math.PI / 180;

export type LandmarkKind = 'peak' | 'place' | 'landmark';
export type Landmark = {
  id: string; name: string; kind: LandmarkKind; sub: string;
  lat: number; lon: number; x: number; z: number;
  /** Height of its top above sea level (a peak's summit; ground plus a typical height for towns and buildings). */
  top: number; ground: number; elevation?: number;
  /** A building's own height (m, foot to roof), where its outline is known. */
  height?: number;
  distM: number; bearing: number; /** degrees above (or below) your horizon, Earth's curvature included */ alt: number;
  visible: boolean;
};

/** Which point-of-interest classes are landmarks you would pick out on a skyline. */
const LANDMARK = /place_of_worship|castle|monument|attraction|viewpoint|stadium|hospital|town_hall|museum|college|university|tower|mast|lighthouse|windmill|communications/;

/** Elevation angle (degrees) from an eye to a point at distance d (metres) and height top (both above sea level). */
export const angleTo = (eyeY: number, top: number, d: number) => Math.atan2(top - drop(d) - eyeY, d) / DEG;

/**
 * True when terrain rises above the straight line from the eye to the target (the target hidden behind it).
 * heightAt gives ground height above sea level (no curvature) in the horizon frame (x east, z south).
 */
export function lineOfSight(heightAt: (x: number, z: number) => number | null, eyeY: number, tx: number, tz: number, top: number): boolean {
  const D = Math.hypot(tx, tz); if (D < 50) return true;
  const end = top - drop(D);
  // samples bunched near the eye (where a small rise hides most) and stopping short of the target's own slope
  for (let i = 1; i < 60; i++) {
    const f = Math.pow(i / 60, 1.6) * 0.97, d = f * D;
    const h = heightAt(tx * f, tz * f); if (h === null) continue;
    const line = eyeY + (end - eyeY) * f;
    if (Math.max(h, 0) - drop(d) > line + 3) return false;
  }
  return true;
}

/** Gathers the named things around a point and works out where each one is and whether you can see it. */
export async function findLandmarks(lat0: number, lon0: number, terrain: { heightAt: (x: number, z: number) => number | null; eyeY: number }, signal?: AbortSignal): Promise<Landmark[]> {
  const tpl = await ofmTemplate(); if (!tpl) return [];
  const urls = [
    ...vectorTileUrls(tpl, lat0, lon0, PEAKS_KM * 1000, PEAKS_Z).map((u) => ({ u, z: PEAKS_Z })),
    ...vectorTileUrls(tpl, lat0, lon0, NEAR_PEAKS_KM * 1000, NEAR_PEAKS_Z).map((u) => ({ u, z: NEAR_PEAKS_Z })),
    ...vectorTileUrls(tpl, lat0, lon0, BUILD_KM * 1000, BUILD_Z).map((u) => ({ u, z: BUILD_Z })),
  ];
  const found = new Map<string, Omit<Landmark, 'x' | 'z' | 'top' | 'ground' | 'distM' | 'bearing' | 'alt' | 'visible'>>();
  await Promise.all(urls.map(async ({ u, z }) => {
    try {
      const r = await fetch(u, { signal }); if (!r.ok) return;
      const vt = new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer())));
      const m = /\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(u); if (!m) return;
      const tx = +m[2], ty = +m[3];
      const read = (layer: string, kind: LandmarkKind, keep: (p: Record<string, unknown>) => string | null) => {
        const l = vt.layers[layer]; if (!l) return;
        for (let i = 0; i < l.length; i++) {
          const f = l.feature(i), p = f.properties as Record<string, unknown>;
          const name = String(p['name:latin'] ?? p.name ?? '').trim(); if (!name) continue;
          const sub = keep(p); if (sub === null) continue;
          const g = f.loadGeometry()[0]?.[0]; if (!g) continue;
          const ll = tileToLonLat(tx + g.x / l.extent, ty + g.y / l.extent, z);
          const key = `${kind}:${name}`;
          if (!found.has(key)) found.set(key, { id: `lm:${key}:${ll.lat.toFixed(3)},${ll.lon.toFixed(3)}`, name, kind, sub, lat: ll.lat, lon: ll.lon, elevation: Number(p.ele) || undefined });
        }
      };
      if (z === PEAKS_Z || z === NEAR_PEAKS_Z) {
        read('mountain_peak', 'peak', (p) => (p.class === 'peak' || p.class === 'volcano' ? String(p.class) : null));
        read('place', 'place', (p) => (/^(city|town|village)$/.test(String(p.class)) ? String(p.class) : null));
      } else {
        read('poi', 'landmark', (p) => { const c = `${p.class ?? ''}/${p.subclass ?? ''}`; return LANDMARK.test(c) ? String(p.subclass || p.class) : null; });
      }
    } catch { /* a missing tile leaves gaps, nothing more */ }
  }));

  const out: Landmark[] = [];
  for (const f of found.values()) {
    const { x, z } = toLocal(lat0, lon0, f.lat, f.lon), d = Math.hypot(x, z);
    if (d < 30 || d > PEAKS_KM * 1000) continue;
    const ground = Math.max(terrain.heightAt(x, z) ?? 0, 0);
    // a peak's summit from its tagged height (the terrain grid smooths summits); towns and buildings stand on the ground
    const top = f.kind === 'peak' ? Math.max(f.elevation ?? ground, ground) : ground + (f.kind === 'place' ? 10 : /tower|mast|communications|church|place_of_worship|cathedral/.test(f.sub) ? 30 : 15);
    const visible = lineOfSight(terrain.heightAt, terrain.eyeY, x, z, top);
    out.push({ ...f, x, z, top, ground, distM: d, bearing: ((Math.atan2(x, -z) / DEG) + 360) % 360, alt: angleTo(terrain.eyeY, top, d), visible });
  }
  return out;
}

/** A direction in the horizon frame (x east, y up, z south) for a bearing and elevation angle in degrees. */
export function dirFor(bearing: number, alt: number) {
  const a = bearing * DEG, e = alt * DEG;
  return { x: Math.sin(a) * Math.cos(e), y: Math.sin(e), z: -Math.cos(a) * Math.cos(e) };
}

/** What a landmark is, in plain words: OpenStreetMap files places of worship under their religion ("christian"). */
export function kindName(sub: string) {
  const r: Record<string, string> = { christian: "church", muslim: "mosque", jewish: "synagogue", buddhist: "temple", hindu: "temple", sikh: "gurdwara", shinto: "shrine", place_of_worship: "place of worship" };
  return r[sub] ?? sub.replace(/_/g, " ");
}

/** How much a label is worth showing when labels compete for space (bigger wins). */
export function landmarkPriority(l: Landmark) {
  const near = Math.max(0, 1 - l.distM / 60000);
  if (l.kind === 'peak') return 600 + Math.min(60, (l.elevation ?? 0) / 60) + near * 30 + Math.max(0, l.alt) * 4;
  if (l.kind === 'place') return l.sub === 'city' ? 670 : l.sub === 'town' ? 630 : 585 + near * 20;
  // a tall building (a dome, a tower, a castle over the roofs) is what you'd point out on a city's skyline
  return 560 + near * 60 + ((l.height ?? 0) > 40 ? 120 : 0);
}

export const fmtDist = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : m < 10000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m / 1000)} km`);
