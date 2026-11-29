// The free world under the sky, for when Google's 3D tiles are unavailable (no key, credit used up, refused or slow).
// Everything here is free and needs no key:
//  · Ground and skyline: Mapzen terrain tiles (Terrarium PNG elevation, AWS Open Data), in three rings of detail out to
//    160 km, bent down with the Earth's curvature so distant mountains sit where they really are on the horizon.
//  · Buildings: OpenStreetMap footprints and heights from OpenFreeMap's vector tiles (OpenMapTiles schema), raised on
//    the terrain within a few km of you.
// Meshes are unlit albedo in the horizon frame (x east, y up, z south), like the Google tiles, so the backdrop's
// atmosphere, clouds, contact shadow and night lights work on them unchanged.
import * as THREE from 'three';
import Pbf from 'pbf';
import { overtureProps, overtureTile } from './overture';
import { VectorTile } from '@mapbox/vector-tile';

const R = 6371008.8, DEG = Math.PI / 180;
export const terrainUrl = (z: number, x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const OFM_INDEX = 'https://tiles.openfreemap.org/planet';
export const BUILD_Z = 14;
export const BUILD_KM = 2.5;
export const ATTRIBUTION = '© OpenStreetMap contributors · OpenFreeMap · terrain: Mapzen, AWS Open Data';

// ---------------------------------------------------------------- geometry helpers (pure, tested)

/** Height in metres from a Terrarium pixel. */
export const decodeTerrarium = (r: number, g: number, b: number) => r * 256 + g + b / 256 - 32768;

/** Fractional slippy-map tile coordinates of a point at zoom z. */
export function lonLatToTile(lon: number, lat: number, z: number) {
  const n = 2 ** z, s = Math.sin(lat * DEG);
  return { x: ((lon + 180) / 360) * n, y: (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n };
}
export function tileToLonLat(x: number, y: number, z: number) {
  const n = 2 ** z;
  return { lon: (x / n) * 360 - 180, lat: Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / DEG };
}

/** Horizon frame (x east, z south, metres) ↔ latitude/longitude; east–west scale taken at the point's own latitude. */
export function toLocal(lat0: number, lon0: number, lat: number, lon: number) {
  return { x: (lon - lon0) * DEG * R * Math.cos(lat * DEG), z: -(lat - lat0) * DEG * R };
}
export function toLatLon(lat0: number, lon0: number, x: number, z: number) {
  const lat = lat0 - z / R / DEG;
  return { lat, lon: lon0 + x / (R * Math.cos(lat * DEG)) / DEG };
}
/** How far the Earth's surface falls below the horizon plane at a distance d. */
export const drop = (d: number) => (d * d) / (2 * R);

/** Clips a ring to the square [0, s]² (Sutherland–Hodgman): vector tiles cut buildings at tile edges with a buffer. */
export function clipRing(ring: { x: number; y: number }[], s: number) {
  let out = ring;
  const edges: [(p: { x: number; y: number }) => boolean, (a: { x: number; y: number }, b: { x: number; y: number }) => { x: number; y: number }][] = [
    [(p) => p.x >= 0, (a, b) => ({ x: 0, y: a.y + ((b.y - a.y) * (0 - a.x)) / (b.x - a.x) })],
    [(p) => p.x <= s, (a, b) => ({ x: s, y: a.y + ((b.y - a.y) * (s - a.x)) / (b.x - a.x) })],
    [(p) => p.y >= 0, (a, b) => ({ x: a.x + ((b.x - a.x) * (0 - a.y)) / (b.y - a.y), y: 0 })],
    [(p) => p.y <= s, (a, b) => ({ x: a.x + ((b.x - a.x) * (s - a.y)) / (b.y - a.y), y: s })],
  ];
  for (const [inside, cut] of edges) {
    const src = out; out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      if (inside(b)) { if (!inside(a)) out.push(cut(a, b)); out.push(b); } else if (inside(a)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}

/** Signed area of a ring: exterior rings share the sign of a feature's first ring, holes have the other. */
export const ringArea = (r: { x: number; y: number }[]) => {
  let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x - r[i].x) * (r[j].y + r[i].y);
  return a / 2;
};

export type Building = { pts: { x: number; z: number }[]; base: number; top: number; roofC?: THREE.Color; wallC?: THREE.Color };

/**
 * The skyline from the eye: for each 1° of azimuth, the highest elevation angle (radians) of terrain or a building,
 * with the Earth's curvature; -1 where nothing rises above 2° below the horizon (as the tiles' skyline scan does).
 */
export function skylineFrom(heightAt: (x: number, z: number) => number | null, eyeY: number, buildings: Building[] = [], maxD = 150000, bins = 360, ox = 0, oz = 0) {
  const sky = new Float32Array(bins).fill(-Infinity);
  for (let b = 0; b < bins; b++) {
    const az = ((b + 0.5) / bins) * 2 * Math.PI, dx = Math.sin(az), dz = -Math.cos(az);
    let best = -Infinity;
    for (let d = 20; d < maxD; d += Math.max(10, d * 0.015)) {
      const h = heightAt(ox + dx * d, oz + dz * d); if (h === null) continue;
      const a = Math.atan2(Math.max(h, 0) - drop(d) - eyeY, d); if (a > best) best = a;
    }
    sky[b] = best;
  }
  const binOf = (x: number, z: number) => Math.floor(((((Math.atan2(x, -z) / DEG) + 360) % 360) / 360) * bins) % bins;
  for (const bl of buildings) {
    let prev = -1;
    for (const p of bl.pts) {
      const px = p.x - ox, pz = p.z - oz, d = Math.hypot(px, pz); if (d < 5) continue;
      const a = Math.atan2(bl.top - eyeY, d), k = binOf(px, pz);
      // fill the bins between this corner and the previous one (the wall between them), the short way round
      if (prev >= 0) {
        let span = (k - prev + bins) % bins, dir = 1; if (span > bins / 2) { span = bins - span; dir = -1; }
        if (span < bins / 4) for (let s = 0; s <= span; s++) { const i = (prev + dir * s + bins) % bins; if (a > sky[i]) sky[i] = a; }
      }
      if (a > sky[k]) sky[k] = a;
      prev = k;
    }
  }
  for (let b = 0; b < bins; b++) if (!(sky[b] > -2 * DEG)) sky[b] = -1;
  return sky;
}

/** Height of a building from its OpenMapTiles properties. */
export function buildingHeights(p: Record<string, unknown>) {
  const h = Number(p.render_height), m = Number(p.render_min_height);
  return { height: isFinite(h) && h > 0 ? h : 6, min: isFinite(m) && m > 0 ? m : 0 };
}

// ---------------------------------------------------------------- terrain

type Level = { z: number; half: number; step: number; n: number; h: Float32Array };
// rings of detail: each half-size is a whole number of the next ring's steps, so the hole cut for the inner ring fits it
const LEVELS = [
  { z: 13, half: 4000, step: 20 },
  { z: 11, half: 20000, step: 100 },
  { z: 8, half: 160000, step: 800 },
];

async function terrainTile(z: number, x: number, y: number, signal: AbortSignal): Promise<Float32Array | null> {
  try {
    const r = await fetch(terrainUrl(z, x, y), { signal }); if (!r.ok) return null;
    const bm = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(256, 256), g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bm, 0, 0); bm.close();
    const d = g.getImageData(0, 0, 256, 256).data, out = new Float32Array(256 * 256);
    for (let i = 0; i < out.length; i++) out[i] = decodeTerrarium(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    return out;
  } catch { return null; }
}

/** The tile range (inclusive) covering a square of half-size `half` metres around a point, at zoom z. */
export function tileRange(lat0: number, lon0: number, half: number, z: number) {
  const corners = [[-half, -half], [half, -half], [-half, half], [half, half]].map(([x, zz]) => { const p = toLatLon(lat0, lon0, x, zz); return lonLatToTile(p.lon, p.lat, z); });
  return {
    x0: Math.floor(Math.min(...corners.map((c) => c.x))), x1: Math.floor(Math.max(...corners.map((c) => c.x))),
    y0: Math.floor(Math.min(...corners.map((c) => c.y))), y1: Math.floor(Math.max(...corners.map((c) => c.y))),
  };
}
/** Every terrain tile the full free world loads around a point (for saving a place). */
export function terrainTileUrls(lat0: number, lon0: number) {
  const out: string[] = [];
  for (const L of LEVELS) { const r = tileRange(lat0, lon0, L.half, L.z); for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) out.push(terrainUrl(L.z, x, y)); }
  return out;
}
/** Every vector tile at zoom z within `half` metres (buildings at BUILD_Z; peaks and places at lower zooms). */
export function vectorTileUrls(template: string, lat0: number, lon0: number, half: number, z: number) {
  const out: string[] = [], r = tileRange(lat0, lon0, half, z);
  for (let y = r.y0; y <= r.y1; y++) for (let x = r.x0; x <= r.x1; x++) out.push(template.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)));
  return out;
}

/** Fetches the tiles under one ring and samples them onto its grid. */
async function loadLevel(lat0: number, lon0: number, spec: (typeof LEVELS)[number], signal: AbortSignal, tick: (total: number, done: number) => void): Promise<Level> {
  const { z, half, step } = spec, n = Math.round((2 * half) / step) + 1;
  const { x0: tx0, x1: tx1, y0: ty0, y1: ty1 } = tileRange(lat0, lon0, half, z);
  const W = tx1 - tx0 + 1, H = ty1 - ty0 + 1;
  tick(W * H, 0);
  const tiles: (Float32Array | null)[] = await Promise.all(
    Array.from({ length: W * H }, (_, i) => terrainTile(z, tx0 + (i % W), ty0 + Math.floor(i / W), signal).then((t) => { tick(0, 1); return t; })),
  );
  const px = (gx: number, gy: number) => {
    const cx = Math.min(W * 256 - 1, Math.max(0, gx)), cy = Math.min(H * 256 - 1, Math.max(0, gy));
    const t = tiles[Math.floor(cy / 256) * W + Math.floor(cx / 256)];
    return t ? t[(cy % 256) * 256 + (cx % 256)] : 0;
  };
  const h = new Float32Array(n * n);
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const p = toLatLon(lat0, lon0, -half + i * step, -half + j * step), t = lonLatToTile(p.lon, p.lat, z);
    const fx = (t.x - tx0) * 256 - 0.5, fy = (t.y - ty0) * 256 - 0.5, x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0;
    h[j * n + i] = (px(x0, y0) * (1 - ax) + px(x0 + 1, y0) * ax) * (1 - ay) + (px(x0, y0 + 1) * (1 - ax) + px(x0 + 1, y0 + 1) * ax) * ay;
  }
  return { z, half, step, n, h };
}

const srgb = (r: number, g: number, b: number) => new THREE.Color().setRGB(r, g, b, THREE.SRGBColorSpace);
const GRASS = srgb(0.25, 0.3, 0.18), FOREST = srgb(0.16, 0.21, 0.13), ROCK = srgb(0.42, 0.4, 0.37), SNOW = srgb(0.88, 0.9, 0.94), WATER = srgb(0.08, 0.12, 0.15);
// light baked into the free world's colours (the backdrop doesn't re-light: Google's photos carry their own):
// a soft key from the south-west, high, and sky light from above
const KEY = new THREE.Vector3(-0.45, 0.75, 0.48).normalize();
const shade = (nx: number, ny: number, nz: number) => 0.55 + 0.3 * Math.max(0, nx * KEY.x + ny * KEY.y + nz * KEY.z) + 0.15 * Math.max(0, ny);
const hash = (x: number, y: number) => { const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return s - Math.floor(s); };

function levelMesh(L: Level, inner: Level | null, clip = 0) {
  const { n, step, half, h } = L;
  const pos = new Float32Array(n * n * 3), col = new Float32Array(n * n * 3), c = new THREE.Color();
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i, x = -half + i * step, z = -half + j * step, hv = h[k];
    pos[k * 3] = x; pos[k * 3 + 1] = Math.max(hv, 0) - drop(Math.hypot(x, z)); pos[k * 3 + 2] = z;
    const gx = h[j * n + Math.min(n - 1, i + 1)] - h[j * n + Math.max(0, i - 1)], gz = h[Math.min(n - 1, j + 1) * n + i] - h[Math.max(0, j - 1) * n + i];
    const slope = Math.hypot(gx, gz) / (2 * step);
    if (hv <= 0.5) c.copy(WATER);
    else {
      c.copy(GRASS).lerp(FOREST, hash(Math.floor(x / 300), Math.floor(z / 300)) * 0.8);
      c.lerp(ROCK, THREE.MathUtils.smoothstep(slope, 0.35, 0.8));
      if (hv > 2400) c.lerp(SNOW, THREE.MathUtils.smoothstep(hv, 2400, 3000) * (1 - THREE.MathUtils.smoothstep(slope, 0.6, 1.0)));
      c.multiplyScalar(0.85 + 0.3 * hash(i, j));
    }
    { const nx = -gx / (2 * step), nz = -gz / (2 * step), l = Math.hypot(nx, 1, nz); c.multiplyScalar(shade(nx / l, 1 / l, nz / l)); }
    col[k * 3] = c.r; col[k * 3 + 1] = c.g; col[k * 3 + 2] = c.b;
  }
  const idx: number[] = [], hole = inner ? inner.half : -1;
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const x = -half + i * step, z = -half + j * step;
    if (hole > 0 && x >= -hole && x + step <= hole && z >= -hole && z + step <= hole) continue; // the inner ring draws this
    if (clip > 0 && Math.hypot(x + step / 2, z + step / 2) > clip) continue; // near-only: Google draws beyond
    const a = j * n + i, b = a + 1, d = a + n, e = d + 1;
    idx.push(a, d, b, b, d, e);
  }
  // a skirt hanging under the edge of the ring, so the seam with the coarser ring outside can't open a crack to the sky
  const skirt = clip > 0 ? 0 : step * 12, edge: number[] = [];
  for (let i = 0; i < n - 1; i++) edge.push(i);
  for (let j = 0; j < n - 1; j++) edge.push(j * n + n - 1);
  for (let i = n - 1; i > 0; i--) edge.push((n - 1) * n + i);
  for (let j = n - 1; j > 0; j--) edge.push(j * n);
  const P = Array.from(pos), C = Array.from(col), base = n * n;
  if (skirt > 0) edge.forEach((k) => { P.push(pos[k * 3], pos[k * 3 + 1] - skirt, pos[k * 3 + 2]); C.push(col[k * 3], col[k * 3 + 1], col[k * 3 + 2]); });
  for (let e = 0; skirt > 0 && e < edge.length; e++) {
    const a = edge[e], b = edge[(e + 1) % edge.length], a2 = base + e, b2 = base + ((e + 1) % edge.length);
    idx.push(a, b, a2, b, b2, a2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.userData.dark = true; // no street lights or windows on bare ground
  m.frustumCulled = false; m.name = `terrain-z${L.z}`;
  return m;
}

// ---------------------------------------------------------------- buildings

const WALLS = [srgb(0.55, 0.51, 0.46), srgb(0.47, 0.45, 0.43), srgb(0.6, 0.55, 0.48), srgb(0.46, 0.39, 0.34), srgb(0.52, 0.47, 0.42)]; // plaster, render and brick, a shade under the photo ground so they sit in it
const ROOFS = [srgb(0.36, 0.34, 0.33), srgb(0.5, 0.27, 0.2), srgb(0.3, 0.3, 0.32)];
const PLASTER = srgb(0.62, 0.6, 0.56), wallFrom = new THREE.Color();
const WHITE = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); WHITE.needsUpdate = true;

/** `roof`: the roof's colour where it is known (sampled from the aerial photo under it); walls are drawn from it too. */
export function buildingMesh(list: { pts: { x: number; z: number }[]; base: number; top: number; roof?: THREE.Color | null; roofC?: THREE.Color; wallC?: THREE.Color }[]) {
  const pos: number[] = [], col: number[] = [], bt: number[] = [];
  let curB = 0, curT = 0; // uv = (foot, roof) heights: the facade shader lays storeys and the parapet from them
  const push = (x: number, y: number, z: number, c: THREE.Color) => { pos.push(x, y, z); col.push(c.r, c.g, c.b); bt.push(curB, curT); };
  const w = new THREE.Color(), rf = new THREE.Color();
  list.forEach((bl, bi) => {
    const p = bl.pts; curB = bl.base; curT = bl.top;
    // from the photo: the roof as seen from above, the walls a paler, greyer render of it (facades are rarely the roof's
    // colour, but a wall in the same family sits in the picture instead of standing out as a beige box)
    // (a pale concrete roof lit by the photo's sun read as a white box: roofs capped a little under white, walls in shade)
    // (the photo first; then the colours mapped for it, where someone recorded them; then a plausible plaster)
    const known = bl.roof ?? bl.roofC ?? null;
    const lum = known ? 0.2126 * known.r + 0.7152 * known.g + 0.0722 * known.b : 0;
    const top = known ? rf.copy(known).multiplyScalar(lum > 0.3 ? 0.3 / lum : 1) : rf.copy(ROOFS[(bi * 7) % ROOFS.length]);
    const wall = bl.wallC ? wallFrom.copy(bl.wallC).multiplyScalar(0.85) : known ? wallFrom.copy(top).lerp(PLASTER, 0.35).multiplyScalar(0.78) : WALLS[bi % WALLS.length];
    const roof = top.multiplyScalar(shade(0, 1, 0));
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      // each wall shaded by the way it faces (either side: rings may wind either way)
      const ex = b.x - a.x, ez = b.z - a.z, el = Math.hypot(ex, ez) || 1;
      const wl = w.copy(wall).multiplyScalar(Math.max(shade(ez / el, 0, -ex / el), shade(-ez / el, 0, ex / el)) * 0.9);
      push(a.x, bl.base, a.z, wl); push(b.x, bl.base, b.z, wl); push(b.x, bl.top, b.z, wl);
      push(a.x, bl.base, a.z, wl); push(b.x, bl.top, b.z, wl); push(a.x, bl.top, a.z, wl);
    }
    const tri = THREE.ShapeUtils.triangulateShape(p.map((q) => new THREE.Vector2(q.x, q.z)), []);
    for (const t of tri) for (const k of t) push(p[k].x, bl.top, p[k].z, roof);
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(bt, 2));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  m.userData.cityMap = WHITE; m.frustumCulled = false; m.name = 'osm-buildings';
  return m;
}

let tileTemplate: Promise<string | null> | null = null;
export const ofmTemplate = () => (tileTemplate ??= fetch(OFM_INDEX).then((r) => r.json()).then((j: { tiles?: string[] }) => j.tiles?.[0] ?? null).catch(() => { tileTemplate = null; return null; }));

// ---------------------------------------------------------------- the world

/** nearOnly (metres): only the ground and buildings within this radius, for laying under Google's tiles beyond it. */
export function osmWorld(lat0: number, lon0: number, opts: { buildingsKm?: number; nearOnly?: number; onMesh?: (m: THREE.Mesh) => void } = {}) {
  const near = opts.nearOnly ?? 0;
  const group = new THREE.Group(); group.name = 'osm-world';
  const ac = new AbortController();
  const levels: Level[] = [];
  const buildings: Building[] = [];
  const sources = new Set<string>();
  let ready = false, failed = false, version = 0, total = 0, done = 0, disposed = false, terrainDone = false;
  const tick = (t: number, d: number) => { total += t; done += d; };
  const add = (m: THREE.Mesh) => { if (disposed) return; group.add(m); opts.onMesh?.(m); version++; };

  /** Ground height (metres above sea level, no curvature) from the finest ring that covers the point. */
  function heightAt(x: number, z: number): number | null {
    for (const L of levels) {
      if (Math.abs(x) > L.half || Math.abs(z) > L.half) continue;
      const fx = (x + L.half) / L.step, fz = (z + L.half) / L.step, i = Math.min(L.n - 2, Math.floor(fx)), j = Math.min(L.n - 2, Math.floor(fz));
      const ax = fx - i, az = fz - j, h = L.h, n = L.n;
      return (h[j * n + i] * (1 - ax) + h[j * n + i + 1] * ax) * (1 - az) + (h[(j + 1) * n + i] * (1 - ax) + h[(j + 1) * n + i + 1] * ax) * az;
    }
    return null;
  }

  async function loadBuildings() {
    const tpl = await ofmTemplate(); if (!tpl || disposed) return;
    const halfM = near > 0 ? near + 100 : (opts.buildingsKm ?? BUILD_KM) * 1000;
    const r = tileRange(lat0, lon0, halfM, BUILD_Z);
    const xs: number[] = [], ys: number[] = [];
    for (let x = r.x0; x <= r.x1; x++) xs.push(x);
    for (let y = r.y0; y <= r.y1; y++) ys.push(y);
    // nearest tiles first, so the buildings around you appear before the outskirts
    const c = lonLatToTile(lon0, lat0, BUILD_Z);
    const list = xs.flatMap((x) => ys.map((y) => ({ x, y }))).sort((p, q) => Math.hypot(p.x + 0.5 - c.x, p.y + 0.5 - c.y) - Math.hypot(q.x + 0.5 - c.x, q.y + 0.5 - c.y));
    tick(list.length, 0);
    let next = 0;
    const worker = async () => {
      while (next < list.length && !disposed) {
        const { x, y } = list[next++];
        try {
          // Overture's merged buildings first (more of them, and better heights); OpenStreetMap's own when it can't be had
          const ov = await overtureTile(x, y, BUILD_Z, ac.signal);
          if (ov) { addTile(x, y, ov, true); sources.add('overture'); }
          else {
            const r = await fetch(tpl.replace('{z}', String(BUILD_Z)).replace('{x}', String(x)).replace('{y}', String(y)), { signal: ac.signal });
            if (r.ok) addTile(x, y, new VectorTile(new Pbf(new Uint8Array(await r.arrayBuffer()))));
          }
        } catch { /* a missing tile leaves a gap */ }
        tick(0, 1);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  }

  function addTile(tx: number, ty: number, vt: VectorTile, overture = false) {
    // Overture: whole buildings, except those drawn as their parts (a tower's setbacks), and the parts themselves
    const feats: { f: ReturnType<VectorTile['layers'][string]['feature']>; E: number }[] = [];
    for (const name of overture ? ['building', 'building_part'] : ['building']) {
      const L = vt.layers[name]; if (!L) continue;
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i), p = f.properties;
        if (f.type !== 3 || p.hide_3d || p.is_underground === true || (name === 'building' && p.has_parts === true)) continue;
        feats.push({ f, E: L.extent });
      }
    }
    if (!feats.length) return;
    const out: Building[] = [];
    for (const { f, E } of feats) {
      const ov = overture ? overtureProps(f.properties) : null;
      const { height, min } = ov ?? buildingHeights(f.properties);
      const roofC = ov?.roof ? new THREE.Color(ov.roof) : undefined, wallC = ov?.wall ? new THREE.Color(ov.wall) : undefined;
      const rings = f.loadGeometry(), outer = Math.sign(ringArea(rings[0] ?? []));
      for (const ring of rings) {
        if (Math.sign(ringArea(ring)) !== outer) continue; // holes (courtyards) are filled in: only exterior rings
        let r = clipRing(ring.map((p) => ({ x: p.x, y: p.y })), E);
        if (r.length > 1 && r[0].x === r[r.length - 1].x && r[0].y === r[r.length - 1].y) r = r.slice(0, -1);
        if (r.length < 3) continue;
        const pts = r.map((p) => { const ll = tileToLonLat(tx + p.x / E, ty + p.y / E, BUILD_Z); return toLocal(lat0, lon0, ll.lat, ll.lon); });
        let cx = 0, cz = 0, lo = Infinity;
        for (const p of pts) { cx += p.x / pts.length; cz += p.z / pts.length; const g = heightAt(p.x, p.z); if (g !== null && g < lo) lo = g; }
        if (near > 0 && Math.hypot(cx, cz) > near) continue;
        const g0 = heightAt(cx, cz); if (g0 === null) continue;
        const fall = drop(Math.hypot(cx, cz));
        const base = (min > 0 ? g0 + min : Math.min(lo, g0) - 1) - fall, top = g0 + height - fall;
        if (top <= base) continue;
        out.push({ pts, base, top, roofC, wallC });
        buildings.push({ pts, base, top, roofC, wallC });
      }
    }
    if (out.length) add(buildingMesh(out));
  }

  (async () => {
    // the finest ring first: it is what you see around you and what the ground and buildings stand on
    // near-only (under Google's tiles) still loads the outer rings' heights, without drawing them: they tell what
    // a distant peak is hidden behind
    for (let k = 0; k < LEVELS.length && !disposed; k++) {
      const L = await loadLevel(lat0, lon0, LEVELS[k], ac.signal, tick);
      if (disposed) return;
      levels.push(L);
      if (near === 0 || k === 0) add(levelMesh(L, k > 0 ? levels[k - 1] : null, near));
      if (k === 0) { ready = true; void loadBuildings(); }
    }
    terrainDone = true;
  })().catch(() => { failed = !ready; });

  return {
    group,
    get attribution() { return sources.has('overture') ? `${ATTRIBUTION} · buildings: Overture Maps` : ATTRIBUTION; },
    get ready() { return ready; },
    /** Every ring of terrain heights is in (out to 160 km). */
    get terrainDone() { return terrainDone; },
    get failed() { return failed; },
    /** Changes whenever new meshes arrive (the skyline should be worked out again). */
    get version() { return version; },
    get progress() { return failed ? 1 : total ? Math.min(1, 0.05 + 0.95 * (done / total)) : 0.05; },
    /** Street level under you, in the horizon frame. */
    get ground() { return ready ? Math.max(heightAt(0, 0) ?? 0, 0) : null; },
    heightAt,
    /** Building footprints and roof heights (above sea level) loaded so far. */
    get buildings() { return buildings; },
    /** The skyline from an eye at height eyeY, standing at (ox, oz) (metres from the origin). */
    skyline: (eyeY: number, ox = 0, oz = 0) => skylineFrom(heightAt, eyeY, buildings, near > 0 ? near : undefined, 360, ox, oz),
    dispose() {
      disposed = true; ac.abort();
      group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
      group.clear();
    },
  };
}
export type OsmWorld = ReturnType<typeof osmWorld>;
