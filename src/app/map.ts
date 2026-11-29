// The map: zoom out past the widest view (or press Map, or M) and you rise from where you stand to a map of the place
// around you, with where you are, which way you were facing, and the peaks, towns and landmarks Farside knows here.
// Tap one to travel there or to ask about it; tap anywhere else to drop a pin and go there. Ask the bar a question
// while the map is open ("the nearest viewpoint?", "somewhere high with a view?") and the guide answers from the
// places on it, on-device, and marks the ones it names.
//
// Everything is drawn from the files "Save this place" keeps (see offline.ts), under the same URLs, so the map works
// with no signal wherever you have saved: OpenFreeMap's vector tiles (OpenStreetMap: streets and buildings at zoom 14
// within a few km, roads, water and woods at 12 and 10 further out) and Mapzen's terrain tiles for the hill shading.
// Google's tiles are never used here (their terms don't allow keeping them).
import Pbf from "pbf";
import { VectorTile } from "@mapbox/vector-tile";
import { BUILD_KM, decodeTerrarium, lonLatToTile, ofmTemplate, terrainUrl, tileToLonLat } from "../universe/osm-world";
import { fmtDist, landmarkPriority, type Landmark, kindName } from "../universe/landmarks";
import { compass } from "../engine/sky";
import { savedAt } from "./offline";

export type MapCtx = {
  here(): { lat: number; lon: number; label: string };
  /** Which way the view faced, degrees clockwise from north (null if unknown). */
  heading(): number | null;
  landmarks(): Landmark[];
  /** Land there (the map closes first). */
  go(lat: number, lon: number, label: string): void;
  /** Back in the view, turned to it, its card open. */
  look(lm: Landmark): void;
  /** Saves the current place for offline use (the Layers button's job). */
  save(): void;
  /** Back in the view where you stand (not after travelling: the landing has its own arrival). */
  back?(): void;
  /** Walk there (a route on foot, see src/nav): offered beside "Go there" when set. */
  walk?(lat: number, lon: number, label: string): void;
  /** Draws over the map, under where you are (the walking route). */
  overlay?(d: MapOverlay): void;
};
export type MapOverlay = { g: CanvasRenderingContext2D; W: number; H: number; zoom: number; toScreen(lat: number, lon: number): { x: number; y: number } };

const DEG = Math.PI / 180;
const MIN_Z = 9, MAX_Z = 18;
const OPEN_Z = 14.6;

// ---------------------------------------------------------------- tiles

type Label = { name: string; cls: string; x: number; y: number; rank: number };
type VT = {
  ext: number;
  fills: { key: string; p: Path2D }[];
  lines: { key: string; p: Path2D }[];
  building: Path2D | null;
  labels: Label[];
};
type Entry<T> = { state: "loading" | "ok" | "none"; data?: T; used: number };

const FILL: Record<string, string> = {
  wood: "#16231a", grass: "#18241b", park: "#172a1d", farmland: "#1a1f19", wetland: "#15221f", sand: "#2a271f", ice: "#2b3340",
  rock: "#24252a", residential: "#1c1e23", industrial: "#1f1e22", water: "#0d2133", glacier: "#2b3340", aeroway: "#1e2024",
};
const LINE: Record<string, { c: string; w: number; minZ: number }> = {
  waterway: { c: "#12304a", w: 1.4, minZ: 10 },
  path: { c: "rgba(225,215,190,.32)", w: 0.9, minZ: 14.5 },
  minor: { c: "#3a3e46", w: 1.6, minZ: 13 },
  mid: { c: "#5b5f68", w: 2.2, minZ: 10.5 },
  major: { c: "#b48a4a", w: 2.8, minZ: 0 },
  rail: { c: "rgba(200,205,215,.35)", w: 1, minZ: 11 },
};
function roadKey(cls: string): string | null {
  if (/^(motorway|trunk|primary)$/.test(cls)) return "major";
  if (/^(secondary|tertiary)$/.test(cls)) return "mid";
  if (/^(minor|service|busway|raceway)$/.test(cls)) return "minor";
  if (/^(path|track|pier)$/.test(cls)) return "path";
  if (/^(rail|transit)$/.test(cls)) return "rail";
  return null;
}
function landKey(layer: string, p: Record<string, unknown>): string | null {
  const c = String(p.class ?? "");
  if (layer === "water") return "water";
  if (layer === "park") return "park";
  if (layer === "aeroway") return "aeroway";
  if (layer === "landcover") return c === "ice" || c === "glacier" ? "ice" : c in FILL ? c : null;
  if (layer === "landuse") return /^(residential|suburb|neighbourhood|quarter)$/.test(c) ? "residential" : /^(industrial|commercial|retail|railway)$/.test(c) ? "industrial" : null;
  return null;
}
function addGeom(p: Path2D, rings: { x: number; y: number }[][], close: boolean) {
  for (const r of rings) {
    if (!r.length) continue;
    p.moveTo(r[0].x, r[0].y);
    for (let i = 1; i < r.length; i++) p.lineTo(r[i].x, r[i].y);
    if (close) p.closePath();
  }
}
function decodeVT(buf: ArrayBuffer): VT {
  const vt = new VectorTile(new Pbf(new Uint8Array(buf)));
  const fills = new Map<string, Path2D>(), lines = new Map<string, Path2D>();
  let building: Path2D | null = null, ext = 4096;
  const labels: Label[] = [];
  const get = (m: Map<string, Path2D>, k: string) => { let p = m.get(k); if (!p) { p = new Path2D(); m.set(k, p); } return p; };
  for (const name of ["landcover", "landuse", "park", "aeroway", "water", "waterway", "transportation", "building", "place"]) {
    const l = vt.layers[name]; if (!l) continue;
    ext = l.extent;
    for (let i = 0; i < l.length; i++) {
      const f = l.feature(i), p = f.properties as Record<string, unknown>;
      if (name === "place") {
        const n = String(p["name:latin"] ?? p.name ?? "").trim(), c = String(p.class ?? "");
        const g = f.loadGeometry()[0]?.[0];
        if (n && g && /^(city|town|village|suburb|hamlet|quarter|neighbourhood)$/.test(c)) labels.push({ name: n, cls: c, x: g.x, y: g.y, rank: Number(p.rank) || 10 });
        continue;
      }
      if (name === "building") { if (f.type === 3) { building ??= new Path2D(); addGeom(building, f.loadGeometry(), true); } continue; }
      if (name === "waterway") { if (f.type === 2) addGeom(get(lines, "waterway"), f.loadGeometry(), false); continue; }
      if (name === "transportation") {
        const k = roadKey(String(p.class ?? "")); if (!k || f.type !== 2) continue;
        if (p.brunnel === "tunnel") continue;
        addGeom(get(lines, k), f.loadGeometry(), false); continue;
      }
      const k = landKey(name, p); if (!k || f.type !== 3) continue;
      addGeom(get(fills, k), f.loadGeometry(), true);
    }
  }
  const order = ["farmland", "grass", "wood", "wetland", "sand", "rock", "residential", "industrial", "aeroway", "park", "ice", "glacier", "water"];
  return {
    ext,
    fills: order.filter((k) => fills.has(k)).map((k) => ({ key: k, p: fills.get(k)! })),
    lines: ["waterway", "path", "rail", "minor", "mid", "major"].filter((k) => lines.has(k)).map((k) => ({ key: k, p: lines.get(k)! })),
    building, labels,
  };
}

/** Hill shading for one terrain tile: lit slopes lighter, shaded ones darker (a 256 px canvas). */
function shadeTile(h: Float32Array, z: number, y: number): HTMLCanvasElement {
  const lat = tileToLonLat(0, y + 0.5, z).lat;
  const px = (40075016 * Math.cos(lat * DEG)) / (256 * 2 ** z);
  const c = document.createElement("canvas"); c.width = c.height = 256;
  const g = c.getContext("2d")!, img = g.createImageData(256, 256), d = img.data;
  // light from the north-west, 40° up (the way maps are always lit)
  const lx = -0.54, ly = -0.54, lz = 0.64, ex = z >= 12 ? 1.6 : 2.2;
  for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
    const k = j * 256 + i;
    // (one-sided at the tile's edges, so no seam where tiles meet)
    const i0 = Math.max(0, i - 1), i1 = Math.min(255, i + 1), j0 = Math.max(0, j - 1), j1 = Math.min(255, j + 1);
    const dx = ((h[j * 256 + i1] - h[j * 256 + i0]) / ((i1 - i0) * px)) * ex;
    const dy = ((h[j1 * 256 + i] - h[j0 * 256 + i]) / ((j1 - j0) * px)) * ex;
    const n = 1 / Math.hypot(dx, dy, 1);
    const lit = (-dx * lx - dy * ly + lz) * n - lz; // 0 on flat ground
    // high ground a little paler (snow and bare rock), eased in so there's no line at any one height
    const hi = Math.min(1, Math.max(0, (h[k] - 2500) / 1400)) * 0.1;
    const a = lit > 0 ? lit * 0.26 + hi : hi, b = lit < 0 ? -lit * 0.55 : 0;
    // light over dark in one pixel: white at a, then black at b on top
    const out = a + b - a * b;
    const v = out > 0 ? (255 * a * (1 - b)) / out : 0;
    d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = v; d[k * 4 + 3] = Math.min(255, out * 255);
  }
  g.putImageData(img, 0, 0);
  return c;
}

// ---------------------------------------------------------------- the map

export function createMap(ctx: MapCtx) {
  const root = document.createElement("div");
  root.id = "map"; root.hidden = true;
  root.innerHTML = `
    <canvas></canvas>
    <div class="m-top">
      <button class="pill m-back" type="button">← Back to the view</button>
      <span class="pill m-off"></span>
    </div>
    <div class="m-side">
      <button class="m-btn m-me" type="button" title="Where you are" aria-label="Centre on where you are"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3.2" fill="currentColor"/><circle cx="12" cy="12" r="7.5"/><path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3"/></svg></button>
      <button class="m-btn m-in" type="button" aria-label="Zoom in">+</button>
      <button class="m-btn m-out" type="button" aria-label="Zoom out">−</button>
    </div>
    <div class="m-pop" hidden></div>
    <div class="m-scale"><i></i><span></span></div>
    <div class="m-credit">© OpenStreetMap contributors · OpenFreeMap · terrain: Mapzen</div>`;
  document.body.append(root);
  const cv = root.querySelector("canvas")!, g = cv.getContext("2d")!;
  const pop = root.querySelector<HTMLElement>(".m-pop")!, off = root.querySelector<HTMLElement>(".m-off")!;

  // view: centre in zoom-0 world units (0..256), fractional zoom
  let cx = 128, cy = 128, zoom = OPEN_Z, W = 0, H = 0, dpr = 1, open = false, dirty = true, raf = 0;
  let anim: { from: { cx: number; cy: number; z: number }; to: { cx: number; cy: number; z: number }; t0: number; dur: number; done?: () => void } | null = null;
  let tpl: string | null = null, risingUntil = 0;
  const vts = new Map<string, Entry<VT>>(), shades = new Map<string, Entry<HTMLCanvasElement>>();
  let picked: { kind: "lm"; lm: Landmark } | { kind: "pin"; lat: number; lon: number } | null = null;
  let marked = new Set<string>(); // names the guide's answer pointed at
  let hits: { x: number; y: number; r: number; lm: Landmark }[] = [];

  const world = (lat: number, lon: number) => { const t = lonLatToTile(lon, lat, 0); return { x: t.x * 256, y: t.y * 256 }; };
  const toScreen = (wx: number, wy: number) => ({ x: (wx - cx) * 2 ** zoom + W / 2, y: (wy - cy) * 2 ** zoom + H / 2 });
  const fromScreen = (sx: number, sy: number) => { const wx = cx + (sx - W / 2) / 2 ** zoom, wy = cy + (sy - H / 2) / 2 ** zoom; return tileToLonLat(wx / 256, wy / 256, 0); };
  const metresPerPx = () => (40075016 * Math.cos(fromScreen(W / 2, H / 2).lat * DEG)) / (256 * 2 ** zoom);

  function resize() {
    dpr = Math.min(2, devicePixelRatio || 1); W = innerWidth; H = innerHeight;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); dirty = true;
  }
  addEventListener("resize", () => { if (open) resize(); });

  function lru<T>(m: Map<string, Entry<T>>, max: number) {
    if (m.size <= max) return;
    const old = [...m.entries()].filter(([, e]) => e.state !== "loading").sort((a, b) => a[1].used - b[1].used);
    for (let i = 0; i < m.size - max && i < old.length; i++) m.delete(old[i][0]);
  }
  function vt(z: number, x: number, y: number): VT | null {
    const k = `${z}/${x}/${y}`, e = vts.get(k);
    if (e) { e.used = performance.now(); return e.data ?? null; }
    if (!tpl) return null;
    const ent: Entry<VT> = { state: "loading", used: performance.now() }; vts.set(k, ent);
    const url = tpl.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
    fetch(url).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => { if (b) { ent.data = decodeVT(b); ent.state = "ok"; } else ent.state = "none"; dirty = true; })
      .catch(() => { ent.state = "none"; });
    lru(vts, 260);
    return null;
  }
  function shade(z: number, x: number, y: number): HTMLCanvasElement | null {
    const k = `${z}/${x}/${y}`, e = shades.get(k);
    if (e) { e.used = performance.now(); return e.data ?? null; }
    const ent: Entry<HTMLCanvasElement> = { state: "loading", used: performance.now() }; shades.set(k, ent);
    fetch(terrainUrl(z, x, y)).then((r) => (r.ok ? r.blob() : null)).then(async (b) => {
      if (!b) { ent.state = "none"; return; }
      const bm = await createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
      const c = new OffscreenCanvas(256, 256), cg = c.getContext("2d", { willReadFrequently: true })!; cg.drawImage(bm, 0, 0); bm.close();
      const d = cg.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
      for (let i = 0; i < h.length; i++) h[i] = decodeTerrarium(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
      ent.data = shadeTile(h, z, y); ent.state = "ok"; dirty = true;
    }).catch(() => { ent.state = "none"; });
    lru(shades, 120);
    return null;
  }
  /** The tiles at zoom z on screen. */
  function visible(z: number) {
    const tw = 256 / 2 ** z; // a tile's size in zoom-0 world units
    const x0 = Math.floor((cx - W / 2 / 2 ** zoom) / tw), x1 = Math.floor((cx + W / 2 / 2 ** zoom) / tw);
    const y0 = Math.max(0, Math.floor((cy - H / 2 / 2 ** zoom) / tw)), y1 = Math.min(2 ** z - 1, Math.floor((cy + H / 2 / 2 ** zoom) / tw));
    const out: { x: number; y: number; sx: number; sy: number; size: number }[] = [];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const p = toScreen(x * tw, y * tw);
      out.push({ x: ((x % 2 ** z) + 2 ** z) % 2 ** z, y, sx: p.x, sy: p.y, size: tw * 2 ** zoom });
    }
    return out;
  }

  function drawVT(t: VT, sx: number, sy: number, size: number, z: number, pass: "fill" | "lines") {
    const k = size / t.ext;
    g.setTransform(dpr * k, 0, 0, dpr * k, dpr * sx, dpr * sy);
    if (pass === "fill") { for (const f of t.fills) { g.fillStyle = FILL[f.key]; g.fill(f.p, "evenodd"); } g.setTransform(1, 0, 0, 1, 0, 0); return; }
    g.lineCap = "round"; g.lineJoin = "round";
    for (const l of t.lines) {
      const st = LINE[l.key]; if (zoom < st.minZ) continue;
      const grow = Math.max(0.6, Math.min(3, 2 ** ((zoom - 14) * 0.5)));
      g.strokeStyle = st.c; g.lineWidth = (st.w * grow) / k;
      if (l.key === "rail") g.setLineDash([4 / k, 4 / k]);
      g.stroke(l.p); g.setLineDash([]);
    }
    if (t.building && z >= 14) {
      g.globalAlpha = Math.min(1, (zoom - 14) / 0.8);
      g.fillStyle = "#2c3038"; g.fill(t.building, "nonzero");
      g.strokeStyle = "#3a3f49"; g.lineWidth = 0.8 / k; g.stroke(t.building);
      g.globalAlpha = 1;
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
  }

  function draw() {
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = "#15171c"; g.fillRect(0, 0, cv.width, cv.height);
    // vector tiles: the coarse level underneath (so nothing is ever blank), the right one on top; land first, then the
    // hill shading over it, then water courses, roads and buildings
    const want = zoom >= 13 ? 14 : zoom >= 10.5 ? 12 : 10;
    const levels = (want === 14 ? [10, 12, 14] : want === 12 ? [10, 12] : [10]).filter((z) => !(z === 10 && zoom > 14.5));
    const tiles: { t: VT; sx: number; sy: number; size: number; z: number }[] = [];
    for (const z of levels) for (const t of visible(z)) { const d = vt(z, t.x, t.y); if (d) tiles.push({ t: d, sx: t.sx, sy: t.sy, size: t.size, z }); }
    for (const t of tiles) drawVT(t.t, t.sx, t.sy, t.size, t.z, "fill");
    // hill shading (terrain at the zooms the free world loads, so it is saved offline too)
    const tz = zoom >= 12.5 ? 13 : zoom >= 9.6 ? 11 : 8;
    g.imageSmoothingEnabled = true;
    for (const t of visible(tz)) {
      const c = shade(tz, t.x, t.y);
      if (c) g.drawImage(c, dpr * t.sx, dpr * t.sy, dpr * t.size + 0.5, dpr * t.size + 0.5);
    }
    for (const t of tiles) drawVT(t.t, t.sx, t.sy, t.size, t.z, "lines");
    const labelTiles = tiles.filter((t) => t.z === want);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    // (never under the controls: the bar, the back button, the zoom buttons, the ask bar)
    const taken: { x0: number; y0: number; x1: number; y1: number }[] = [
      { x0: 0, y0: 0, x1: W, y1: 58 }, { x0: 0, y0: 58, x1: 540, y1: 112 }, { x0: W - 70, y0: H / 2 - 90, x1: W, y1: H / 2 + 90 },
      { x0: W / 2 - 330, y0: H - 90, x1: W / 2 + 330, y1: H },
    ];
    const free = (r: { x0: number; y0: number; x1: number; y1: number }) => !taken.some((q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0);
    hits = [];

    // the saved area: streets and buildings are there with no signal
    const here = ctx.here(), s = savedAt(here.lat, here.lon, 60), me = world(here.lat, here.lon), mp = toScreen(me.x, me.y);
    if (s) {
      const c = world(s.lat, s.lon), p = toScreen(c.x, c.y), r = (BUILD_KM * 1000) / metresPerPx();
      if (r > 30 && r < 4 * Math.max(W, H)) {
        g.setLineDash([6, 6]); g.strokeStyle = "rgba(159,230,160,.55)"; g.lineWidth = 1.5;
        g.beginPath(); g.arc(p.x, p.y, r, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
        g.font = "500 11px var(--sans), system-ui"; g.fillStyle = "rgba(159,230,160,.85)"; g.textAlign = "center";
        g.fillText("STREETS SAVED FOR OFFLINE", p.x, p.y - r - 8);
      }
    }

    // places, landmarks and peaks Farside knows here: pins you can travel to
    const lms = ctx.landmarks().slice().sort((a, b) => Number(marked.has(b.name)) - Number(marked.has(a.name)) || landmarkPriority(b) - landmarkPriority(a));
    const names = new Set<string>();
    for (const lm of lms) {
      const w = world(lm.lat, lm.lon), p = toScreen(w.x, w.y);
      if (p.x < -40 || p.y < -40 || p.x > W + 40 || p.y > H + 40) continue;
      const hot = marked.has(lm.name) || (picked?.kind === "lm" && picked.lm === lm);
      if (lm.kind === "landmark" && (zoom < 13.4 || /hospital|clinic|doctor/.test(lm.sub)) && !hot) continue;
      if (lm.kind === "place" && lm.sub === "village" && zoom < 11.5 && !hot) continue;
      const label = lm.kind === "peak" && lm.elevation ? `${lm.name}  ${Math.round(lm.elevation).toLocaleString("en-US")} m` : lm.name;
      g.font = `${lm.kind === "place" ? 600 : 500} ${lm.kind === "place" && lm.sub !== "village" ? 14 : 12}px var(--sans), system-ui`;
      const tw = g.measureText(label).width;
      const box = { x0: p.x - 9, y0: p.y - 9, x1: p.x + 14 + tw, y1: p.y + 9 };
      if (!hot && !free(box)) continue;
      taken.push(box); names.add(lm.name.toLowerCase());
      // the mark
      g.beginPath();
      if (lm.kind === "peak") { g.moveTo(p.x, p.y - 6); g.lineTo(p.x + 6, p.y + 4.5); g.lineTo(p.x - 6, p.y + 4.5); g.closePath(); g.fillStyle = hot ? "#ffb547" : "#e9e2d3"; }
      else if (lm.kind === "place") { g.arc(p.x, p.y, 3.5, 0, Math.PI * 2); g.fillStyle = hot ? "#ffb547" : "#f2f4f7"; }
      else { g.arc(p.x, p.y, 5, 0, Math.PI * 2); g.fillStyle = hot ? "#ffb547" : "#8ab4f8"; }
      g.fill(); g.lineWidth = 1.5; g.strokeStyle = "rgba(10,12,16,.8)"; g.stroke();
      if (hot) { g.beginPath(); g.arc(p.x, p.y, 13, 0, Math.PI * 2); g.strokeStyle = "rgba(255,181,71,.7)"; g.lineWidth = 2; g.stroke(); }
      // the name
      g.textAlign = "left"; g.textBaseline = "middle";
      g.lineWidth = 3.5; g.strokeStyle = "rgba(12,14,18,.85)"; g.strokeText(label, p.x + 11, p.y);
      g.fillStyle = hot ? "#ffd08a" : lm.kind === "landmark" ? "#c9dcfb" : "#f2f4f7"; g.fillText(label, p.x + 11, p.y);
      hits.push({ x: p.x, y: p.y, r: 16, lm });
    }
    // other place names on the map (suburbs, quarters): not destinations, just to read the map by
    for (const { t, sx, sy, size } of labelTiles) for (const l of t.labels) {
      if (names.has(l.name.toLowerCase())) continue;
      if (/^(suburb|quarter|neighbourhood|hamlet)$/.test(l.cls) && zoom < 13) continue;
      const x = sx + (l.x / t.ext) * size, y = sy + (l.y / t.ext) * size;
      g.font = `500 ${l.cls === "city" ? 15 : l.cls === "town" ? 13 : 11}px var(--sans), system-ui`;
      const label = /^(suburb|quarter|neighbourhood)$/.test(l.cls) ? l.name.toUpperCase() : l.name;
      const tw = g.measureText(label).width, box = { x0: x - tw / 2 - 4, y0: y - 9, x1: x + tw / 2 + 4, y1: y + 9 };
      if (!free(box)) continue; taken.push(box); names.add(l.name.toLowerCase());
      g.textAlign = "center"; g.textBaseline = "middle";
      g.lineWidth = 3; g.strokeStyle = "rgba(12,14,18,.8)"; g.strokeText(label, x, y);
      g.fillStyle = "rgba(242,244,247,.62)"; g.fillText(label, x, y);
    }

    // a dropped pin
    if (picked?.kind === "pin") {
      const w = world(picked.lat, picked.lon), p = toScreen(w.x, w.y);
      g.beginPath(); g.moveTo(p.x, p.y); g.bezierCurveTo(p.x - 9, p.y - 12, p.x - 9, p.y - 24, p.x, p.y - 24); g.bezierCurveTo(p.x + 9, p.y - 24, p.x + 9, p.y - 12, p.x, p.y);
      g.fillStyle = "#ffb547"; g.fill(); g.beginPath(); g.arc(p.x, p.y - 17, 3, 0, Math.PI * 2); g.fillStyle = "#121317"; g.fill();
    }

    if (ctx.overlay) { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.save(); ctx.overlay({ g, W, H, zoom, toScreen: (la, lo) => { const w = world(la, lo); return toScreen(w.x, w.y); } }); g.restore(); }

    // you: a dot, and a cone the way you were looking
    const hd = ctx.heading();
    if (hd !== null) {
      const a = (hd - 90) * DEG, spread = 32 * DEG, R = 62;
      const gr = g.createRadialGradient(mp.x, mp.y, 0, mp.x, mp.y, R);
      gr.addColorStop(0, "rgba(138,180,248,.55)"); gr.addColorStop(1, "rgba(138,180,248,0)");
      g.beginPath(); g.moveTo(mp.x, mp.y); g.arc(mp.x, mp.y, R, a - spread, a + spread); g.closePath(); g.fillStyle = gr; g.fill();
    }
    const pulse = (performance.now() % 2200) / 2200;
    g.beginPath(); g.arc(mp.x, mp.y, 8 + pulse * 18, 0, Math.PI * 2); g.fillStyle = `rgba(138,180,248,${0.35 * (1 - pulse)})`; g.fill();
    g.beginPath(); g.arc(mp.x, mp.y, 8, 0, Math.PI * 2); g.fillStyle = "#f2f4f7"; g.fill();
    g.beginPath(); g.arc(mp.x, mp.y, 5.5, 0, Math.PI * 2); g.fillStyle = "#4c8df6"; g.fill();

    // scale bar
    const mpp = metresPerPx(), nice = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000].find((m) => m / mpp > 70) ?? 50000;
    const sb = root.querySelector<HTMLElement>(".m-scale")!;
    sb.querySelector("i")!.style.width = `${Math.round(nice / mpp)}px`; sb.querySelector("span")!.textContent = nice >= 1000 ? `${nice / 1000} km` : `${nice} m`;
    placePop();
  }

  function frame() {
    raf = 0; if (!open) return;
    if (anim) {
      const k = Math.min(1, (performance.now() - anim.t0) / anim.dur), e = k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2;
      // zoom eases in log space; the centre so the motion reads as one glide
      zoom = anim.from.z + (anim.to.z - anim.from.z) * e;
      cx = anim.from.cx + (anim.to.cx - anim.from.cx) * e; cy = anim.from.cy + (anim.to.cy - anim.from.cy) * e;
      dirty = true;
      if (k >= 1) { const d = anim.done; anim = null; d?.(); }
    }
    draw(); dirty = false;
    raf = requestAnimationFrame(frame); // the you-are-here pulse keeps it drawing; it's cheap
  }
  const kick = () => { if (!raf && open) raf = requestAnimationFrame(frame); };
  const flyTo = (to: { cx: number; cy: number; z: number }, dur: number, done?: () => void) => { anim = { from: { cx, cy, z: zoom }, to, t0: performance.now(), dur, done }; kick(); };

  // ---------------------------------------------------------------- the card for a pin
  function placePop() {
    if (!picked) { pop.hidden = true; return; }
    const ll = picked.kind === "lm" ? picked.lm : picked, w = world(ll.lat, ll.lon), p = toScreen(w.x, w.y);
    pop.hidden = false;
    const pw = pop.offsetWidth, ph = pop.offsetHeight;
    let x = p.x - pw / 2, y = p.y - ph - 30;
    if (y < 70) y = p.y + 24;
    x = Math.max(12, Math.min(W - pw - 12, x));
    pop.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
  }
  const KIND: Record<string, string> = { peak: "Peak", place: "Town", landmark: "Landmark" };
  function where(lat: number, lon: number) {
    const h = ctx.here(), a = world(h.lat, h.lon), b = world(lat, lon);
    const m = Math.hypot(b.x - a.x, b.y - a.y) * (40075016 * Math.cos(h.lat * DEG)) / 256;
    const brg = ((Math.atan2(b.x - a.x, -(b.y - a.y)) / DEG) + 360) % 360;
    return `${fmtDist(m)} ${compass(brg)}`;
  }
  function showPop() {
    if (!picked) { pop.hidden = true; return; }
    pop.replaceChildren();
    const h = document.createElement("div"); h.className = "m-pop-t";
    const sm = document.createElement("small");
    const acts = document.createElement("div"); acts.className = "m-pop-a";
    const btn = (t: string, primary: boolean, f: () => void) => { const b = document.createElement("button"); b.type = "button"; b.textContent = t; if (primary) b.className = "primary"; b.onclick = f; acts.append(b); };
    if (picked.kind === "lm") {
      const lm = picked.lm, sub = lm.kind === "landmark" ? kindName(lm.sub) : KIND[lm.kind];
      h.textContent = lm.name;
      sm.textContent = [sub, lm.kind === "peak" && lm.elevation ? `${Math.round(lm.elevation).toLocaleString("en-US")} m` : "", where(lm.lat, lm.lon)].filter(Boolean).join(" · ");
      if (ctx.walk) btn("Walk there", true, () => { picked = null; pop.hidden = true; ctx.walk!(lm.lat, lm.lon, lm.name); });
      btn(ctx.walk ? "Jump there" : "Go there", !ctx.walk, () => go(lm.lat, lm.lon, lm.name));
      btn("Ask about it", false, () => { const l = lm; close(() => ctx.look(l)); });
    } else {
      const p = picked;
      h.textContent = "Dropped pin";
      sm.textContent = `${Math.abs(p.lat).toFixed(4)}°${p.lat >= 0 ? "N" : "S"} ${Math.abs(p.lon).toFixed(4)}°${p.lon >= 0 ? "E" : "W"} · ${where(p.lat, p.lon)}`;
      if (ctx.walk) btn("Walk here", true, () => { picked = null; pop.hidden = true; ctx.walk!(p.lat, p.lon, nearestName(p.lat, p.lon)); });
      btn(ctx.walk ? "Jump here" : "Go here", !ctx.walk, () => go(p.lat, p.lon, nearestName(p.lat, p.lon)));
    }
    pop.append(h, sm, acts);
    placePop();
  }
  function nearestName(lat: number, lon: number) {
    let best = "", bd = Infinity; const a = world(lat, lon);
    for (const l of ctx.landmarks()) { if (l.kind === "landmark") continue; const b = world(l.lat, l.lon), d = Math.hypot(b.x - a.x, b.y - a.y); if (d < bd) { bd = d; best = l.name; } }
    const km = (bd * 40075016 * Math.cos(lat * DEG)) / 256 / 1000;
    return best && km < 3 ? `near ${best}` : `${lat.toFixed(4)}, ${lon.toFixed(4)}`;
  }
  function go(lat: number, lon: number, label: string) {
    const w = world(lat, lon);
    picked = null; pop.hidden = true;
    // down toward it, then the landing takes over
    flyTo({ cx: w.x, cy: w.y, z: Math.min(MAX_Z, Math.max(zoom, 15) + 2.2) }, 700, () => { hide(); ctx.go(lat, lon, label); });
  }

  // ---------------------------------------------------------------- input
  let drag: { x: number; y: number; cx: number; cy: number; moved: boolean } | null = null;
  const pts = new Map<number, { x: number; y: number }>();
  let pinch: { d: number; z: number } | null = null;
  cv.addEventListener("pointerdown", (e) => {
    cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); anim = null;
    if (pts.size === 1) drag = { x: e.clientX, y: e.clientY, cx, cy, moved: false };
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom }; }
  });
  cv.addEventListener("pointermove", (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pinch && pts.size === 2) { const [a, b] = [...pts.values()]; zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, pinch.z + Math.log2(Math.hypot(a.x - b.x, a.y - b.y) / Math.max(pinch.d, 1)) - zoom); if (drag) drag.moved = true; return; }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 5) drag.moved = true;
    if (drag.moved) { cx = drag.cx - dx / 2 ** zoom; cy = drag.cy - dy / 2 ** zoom; dirty = true; cv.style.cursor = "grabbing"; }
  });
  const up = (e: PointerEvent) => {
    pts.delete(e.pointerId); if (pts.size < 2) pinch = null;
    cv.style.cursor = "";
    if (drag && !drag.moved && pts.size === 0) tap(e.clientX, e.clientY);
    if (pts.size === 0) drag = null;
  };
  cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
  function tap(x: number, y: number) {
    let best: (typeof hits)[number] | null = null, bd = Infinity;
    for (const h of hits) { const d = Math.hypot(h.x - x, h.y - y); if (d < h.r && d < bd) { bd = d; best = h; } }
    if (best) picked = { kind: "lm", lm: best.lm };
    else if (picked) picked = null;
    else { const ll = fromScreen(x, y); picked = { kind: "pin", lat: ll.lat, lon: ll.lon }; }
    showPop(); dirty = true;
  }
  function zoomAt(sx: number, sy: number, dz: number) {
    const nz = Math.max(MIN_Z, Math.min(MAX_Z, zoom + dz)), k = 2 ** zoom, nk = 2 ** nz;
    const wx = cx + (sx - W / 2) / k, wy = cy + (sy - H / 2) / k;
    cx = wx - (sx - W / 2) / nk; cy = wy - (sy - H / 2) / nk; zoom = nz; dirty = true;
  }
  let inPush = 0;
  cv.addEventListener("wheel", (e) => {
    e.preventDefault();
    if (performance.now() < risingUntil) return; // the scroll that opened the map doesn't cut the rise short
    anim = null;
    // zooming in past the closest view, over where you stand, takes you back down into it
    if (e.deltaY < 0 && zoom >= MAX_Z - 0.01) { inPush -= e.deltaY; if (inPush > 240) { inPush = 0; close(); } return; }
    inPush = 0;
    zoomAt(e.clientX, e.clientY, -e.deltaY * (e.ctrlKey ? 0.01 : 0.0025));
  }, { passive: false });
  root.querySelector<HTMLButtonElement>(".m-in")!.onclick = () => flyTo({ cx, cy, z: Math.min(MAX_Z, zoom + 1) }, 350);
  root.querySelector<HTMLButtonElement>(".m-out")!.onclick = () => flyTo({ cx, cy, z: Math.max(MIN_Z, zoom - 1) }, 350);
  root.querySelector<HTMLButtonElement>(".m-me")!.onclick = () => { const h = ctx.here(), w = world(h.lat, h.lon); flyTo({ cx: w.x, cy: w.y, z: Math.max(zoom, OPEN_Z) }, 600); };
  root.querySelector<HTMLButtonElement>(".m-back")!.onclick = () => close();

  function status() {
    const h = ctx.here(), s = savedAt(h.lat, h.lon);
    off.className = `pill m-off ${s ? "device" : ""}`;
    off.replaceChildren();
    const dot = document.createElement("span"); dot.className = "dot"; off.append(dot);
    if (s) off.append(navigator.onLine ? "Saved for offline · works with no signal" : "Offline · from the saved map");
    else if (!navigator.onLine) off.append("Offline · only saved areas show");
    else {
      off.append("Not saved for offline ·");
      const b = document.createElement("button"); b.className = "link"; b.type = "button"; b.textContent = "save this place";
      b.onclick = () => { ctx.save(); b.textContent = "saving…"; const t = setInterval(() => { if (savedAt(h.lat, h.lon)) { clearInterval(t); status(); dirty = true; } }, 1000); setTimeout(() => clearInterval(t), 120000); };
      off.append(b);
    }
  }
  addEventListener("online", () => open && status()); addEventListener("offline", () => open && status());

  // ---------------------------------------------------------------- open / close
  function hide() {
    open = false; root.hidden = true; root.classList.remove("on"); document.body.classList.remove("mapping");
    if (raf) cancelAnimationFrame(raf); raf = 0; marked = new Set(); picked = null; pop.hidden = true;
  }
  /** Rises from where you stand to the map. */
  async function show() {
    if (open) return;
    open = true; root.hidden = false; document.body.classList.add("mapping"); resize(); status();
    tpl ??= await ofmTemplate();
    const h = ctx.here(), w = world(h.lat, h.lon);
    cx = w.x; cy = w.y; zoom = MAX_Z;
    requestAnimationFrame(() => root.classList.add("on"));
    flyTo({ cx: w.x, cy: w.y, z: OPEN_Z }, 1300); risingUntil = performance.now() + 1500;
  }
  /** Back down into the view where you stand. */
  function close(then?: () => void) {
    if (!open) { then?.(); return; }
    const h = ctx.here(), w = world(h.lat, h.lon);
    picked = null; pop.hidden = true; root.classList.remove("on");
    flyTo({ cx: w.x, cy: w.y, z: MAX_Z }, 650, () => { hide(); if (then) then(); else ctx.back?.(); });
  }
  addEventListener("keydown", (e) => { if (open && e.key === "Escape") close(); });

  return {
    get open() { return open; },
    show, close, hide,
    toggle() { if (open) close(); else void show(); },
    /** Frames a set of points (a route) in the upper part of the screen, clear of the answer card under it. */
    fit(pts: { lat: number; lon: number }[], band?: { top: number; bottom: number }) {
      if (!pts.length || !open) return;
      const ws = pts.map((p) => world(p.lat, p.lon));
      const x0 = Math.min(...ws.map((p) => p.x)), x1 = Math.max(...ws.map((p) => p.x)), y0 = Math.min(...ws.map((p) => p.y)), y1 = Math.max(...ws.map((p) => p.y));
      // between what covers the map above and below (a summary on top, the answer card under it), if that leaves room
      let top = band?.top ?? H * 0.18, bottom = band?.bottom ?? H * 0.54;
      if (bottom - top < 100) bottom = top + 100; // (a tall answer card: the route small, but above it)
      const z = Math.min(17.5, Math.max(MIN_Z, Math.log2(Math.min((W - 80) / Math.max(x1 - x0, 1e-9), (bottom - top - 30) / Math.max(y1 - y0, 1e-9)))));
      picked = null; pop.hidden = true;
      flyTo({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + (H * 0.5 - (top + bottom) / 2) / 2 ** z, z }, 900);
    },
    /** Marks the places an answer named and frames them; returns those it found. */
    mark(names: string[]) {
      const L = ctx.landmarks(), found = names.map((n) => L.find((l) => l.name === n)).filter((l): l is Landmark => !!l);
      marked = new Set(found.map((l) => l.name)); dirty = true;
      if (found.length) {
        const h = ctx.here(), ws = [world(h.lat, h.lon), ...found.map((l) => world(l.lat, l.lon))];
        const x0 = Math.min(...ws.map((p) => p.x)), x1 = Math.max(...ws.map((p) => p.x)), y0 = Math.min(...ws.map((p) => p.y)), y1 = Math.max(...ws.map((p) => p.y));
        const z = Math.min(16, Math.max(MIN_Z, Math.log2(Math.min((W * 0.6) / Math.max(x1 - x0, 1e-9), (H * 0.36) / Math.max(y1 - y0, 1e-9)))));
        // (framed in the upper part of the screen, clear of the answer under it)
        flyTo({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 + (H * 0.5 - H * 0.3) / 2 ** z, z }, 900);
        if (found.length === 1) { picked = { kind: "lm", lm: found[0] }; setTimeout(showPop, 950); }
      }
      return found;
    },
    /** The places on the map, for the guide: landmarks near you, the towns, the highest and nearest peaks, and every
     *  place of the kind the question names ("a church", "viewpoints"), each with how far and which way. */
    places(question = "") {
      const L = ctx.landmarks().filter((l) => !/hospital|clinic|doctor/.test(l.sub));
      const near = (a: Landmark, b: Landmark) => a.distM - b.distM;
      const pick = new Set<Landmark>([
        ...L.filter((l) => l.kind === "landmark").sort(near).slice(0, 12),
        ...L.filter((l) => l.kind === "place").sort((a, b) => landmarkPriority(b) - landmarkPriority(a)).slice(0, 6),
        ...L.filter((l) => l.kind === "peak").sort((a, b) => (b.elevation ?? 0) - (a.elevation ?? 0)).slice(0, 6),
        ...L.filter((l) => l.kind === "peak").sort(near).slice(0, 4),
      ]);
      const words = question.toLowerCase().match(/[a-z]{4,}/g) ?? [];
      for (const l of L.sort(near)) if (pick.size < 36 && words.some((w) => `${l.sub} ${kindName(l.sub)}`.toLowerCase().includes(w.replace(/e?s$/, "")) || l.name.toLowerCase().includes(w))) pick.add(l);
      return [...pick].sort(near).map((l) => ({
        name: l.name, kind: l.kind === "landmark" ? kindName(l.sub) : l.kind === "place" ? l.sub : "mountain peak",
        distance: fmtDist(l.distM), direction: compass(l.bearing),
        ...(l.kind === "peak" && l.elevation ? { height_m: Math.round(l.elevation) } : {}),
      }));
    },
  };
}
