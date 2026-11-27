// Trees where Farside draws its own buildings (no Google 3D there, or the free world): OpenStreetMap's mapped trees,
// tree rows and woods, from Overture's base tiles (z13). Instanced low-poly trees: a trunk and a crown, each a little
// different in size and green, planted on the terrain. Online only, like Overture's buildings.
import * as THREE from 'three';
import { PMTiles } from 'pmtiles';
import { VectorTile } from '@mapbox/vector-tile';
import Pbf from 'pbf';
import { tileRange, tileToLonLat, toLocal } from './osm-world';

const BASE = 'https://overturemaps-extras-us-west-2.s3.us-west-2.amazonaws.com/tiles/2026-11-18.0/base.pmtiles';
const Z = 13, MAX = 12000;
let archive: PMTiles | null = null;

export type Tree = { x: number; z: number; s: number };

const hash = (x: number, z: number) => { const v = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453; return v - Math.floor(v); };

/** Trees within `half` metres of a point: single trees, rows (one every 8 m) and woods (scattered, ~one per 60 m²). */
export async function loadTrees(lat0: number, lon0: number, half: number, signal?: AbortSignal): Promise<Tree[]> {
  if (!navigator.onLine) return [];
  archive ??= new PMTiles(BASE);
  const r = tileRange(lat0, lon0, half, Z), out: Tree[] = [];
  const add = (x: number, z: number, s = 1) => { if (out.length < MAX && Math.abs(x) < half && Math.abs(z) < half) out.push({ x, z, s: s * (0.75 + 0.5 * hash(x, z)) }); };
  const jobs: Promise<void>[] = [];
  for (let tx = r.x0; tx <= r.x1; tx++) for (let ty = r.y0; ty <= r.y1; ty++) jobs.push((async () => {
    try {
      const t = await archive!.getZxy(Z, tx, ty, signal); if (!t?.data) return;
      const L = new VectorTile(new Pbf(new Uint8Array(t.data))).layers.land; if (!L) return;
      const E = L.extent, loc = (p: { x: number; y: number }) => { const ll = tileToLonLat(tx + p.x / E, ty + p.y / E, Z); return toLocal(lat0, lon0, ll.lat, ll.lon); };
      for (let i = 0; i < L.length; i++) {
        const f = L.feature(i), c = String(f.properties.class ?? '');
        if (f.type === 1 && c === 'tree') for (const ring of f.loadGeometry()) for (const p of ring) { const q = loc(p); add(q.x, q.z); }
        else if (f.type === 2 && c === 'tree_row') for (const line of f.loadGeometry()) {
          for (let k = 1; k < line.length; k++) {
            const a = loc(line[k - 1]), b = loc(line[k]), d = Math.hypot(b.x - a.x, b.z - a.z);
            for (let u = 0; u < d; u += 8) add(a.x + ((b.x - a.x) * u) / d, a.z + ((b.z - a.z) * u) / d, 0.9);
          }
        } else if (f.type === 3 && (c === 'wood' || c === 'forest')) {
          const ring = f.loadGeometry()[0]?.map(loc); if (!ring || ring.length < 3) continue;
          let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
          for (const p of ring) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
          x0 = Math.max(x0, -half); x1 = Math.min(x1, half); z0 = Math.max(z0, -half); z1 = Math.min(z1, half);
          for (let x = x0; x < x1; x += 11) for (let z = z0; z < z1; z += 11) {
            const jx = x + (hash(x, z) - 0.5) * 6, jz = z + (hash(z, x) - 0.5) * 6;
            if (inside(ring, jx, jz)) add(jx, jz, 1.15);
          }
        }
      }
    } catch { /* a missing tile: fewer trees */ }
  })());
  await Promise.all(jobs);
  return out;
}

function inside(ring: { x: number; z: number }[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c;
  }
  return c;
}

/** The trees as two instanced meshes (trunks, crowns), standing on `groundAt` (heights in the mesh's frame). */
export function treeMeshes(list: Tree[], groundAt: (x: number, z: number) => number | null) {
  const trunkG = new THREE.CylinderGeometry(0.18, 0.28, 1, 6).translate(0, 0.5, 0);
  const crownG = new THREE.IcosahedronGeometry(1, 1);
  // shading baked into the crown (lit from above, darker underneath), tinted per tree by its instance colour
  const pos = crownG.attributes.position, col: number[] = [];
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); const k = 0.55 + 0.45 * (y + 1) / 2; col.push(k, k, k); }
  crownG.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const trunks = new THREE.InstancedMesh(trunkG, new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.2, 0.15, 0.11, THREE.SRGBColorSpace) }), list.length);
  const crowns = new THREE.InstancedMesh(crownG, new THREE.MeshBasicMaterial({ vertexColors: true }), list.length);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  let n = 0;
  for (const t of list) {
    const g = groundAt(t.x, t.z); if (g === null) continue;
    const h = 7 * t.s, trunkH = h * 0.42, cr = h * 0.27;
    m.compose(new THREE.Vector3(t.x, g, t.z), q, new THREE.Vector3(1, trunkH, 1).multiply(new THREE.Vector3(t.s, 1, t.s))); trunks.setMatrixAt(n, m);
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(t.x, t.z) * 6.28);
    m.compose(new THREE.Vector3(t.x, g + trunkH + cr * 0.75, t.z), q, new THREE.Vector3(cr, cr * 1.15, cr)); crowns.setMatrixAt(n, m);
    q.identity();
    const v = hash(t.z, t.x);
    crowns.setColorAt(n, c.setRGB(0.16 + 0.08 * v, 0.24 + 0.1 * v, 0.12 + 0.04 * v, THREE.SRGBColorSpace));
    n++;
  }
  trunks.count = crowns.count = n;
  for (const im of [trunks, crowns]) { im.instanceMatrix.needsUpdate = true; im.computeBoundingSphere(); im.userData.dark = true; }
  if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
  const grp = new THREE.Group(); grp.name = 'trees'; grp.add(trunks, crowns);
  return grp;
}
