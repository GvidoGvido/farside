// Walking routes, offline: a graph of the streets and paths in the OpenMapTiles `transportation` layer (the z14 vector
// tiles "Save this place" keeps), A* over it with the time a walker really takes (Tobler's hiking function on the
// terrain's slopes), and what a guide needs to say about the result: distance, time, climb, the turns with the street
// you turn onto, and the landmarks you pass.
//
// Everything here is pure (no fetch, no DOM): positions are metres in the horizon frame of a place (x east, z south),
// heights come from a callback. tiles.ts turns vector tiles into the Way / NamedLine lists this file reads.

export type Pt = { x: number; z: number };
/** One line of the transportation layer, in local metres. */
export type Way = { cls: string; sub?: string; brunnel?: string; layer?: number; foot?: string; access?: string; pts: Pt[] };
/** One line of the transportation_name layer (street names), in local metres. */
export type NamedLine = { name: string; pts: Pt[] };
export type HeightAt = (x: number, z: number) => number | null;

const DEG = Math.PI / 180;
/** Vertices of different lines closer than this are the same junction (tile coordinates are quantized). */
export const SNAP_M = 1.5;

/** Whether a line of the transportation layer can be walked. */
export function walkable(w: Pick<Way, "cls" | "foot" | "access" | "sub">): boolean {
  const c = w.cls;
  if (!/^(primary|secondary|tertiary|minor|service|track|path|pier|living_street|pedestrian|footway|unclassified|residential)$/.test(c)) return false;
  if (w.foot === "no") return false;
  if (w.access === "no" && w.foot !== "yes" && w.foot !== "designated") return false;
  return true;
}

/** Cost weight of a road class for a walker (busy roads a little less pleasant; the reported time ignores this). */
const PREFER: Record<string, number> = { primary: 1.25, secondary: 1.12, tertiary: 1.05 };

// ---------------------------------------------------------------- the graph

export type Graph = {
  x: number[]; z: number[];
  /** Edge ids touching each node. */
  adj: number[][];
  ea: number[]; eb: number[]; len: number[]; cls: string[]; sub: (string | undefined)[]; name: (string | undefined)[];
};

/** Builds the walking graph: every segment of every walkable line is an edge; vertices within SNAP_M are one node
 *  (always for a line's ends; inside lines only on the same level, so a bridge doesn't join the street under it). */
export function buildGraph(ways: Way[], names: NamedLine[] = [], snap = SNAP_M): Graph {
  const g: Graph = { x: [], z: [], adj: [], ea: [], eb: [], len: [], cls: [], sub: [], name: [] };
  const level: string[] = [], end: boolean[] = [];
  const cell = new Map<string, number[]>();
  const key = (i: number, j: number) => `${i},${j}`;
  const node = (p: Pt, lv: string, isEnd: boolean) => {
    const ci = Math.floor(p.x / snap), cj = Math.floor(p.z / snap);
    let best = -1, bd = snap;
    for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
      for (const n of cell.get(key(ci + di, cj + dj)) ?? []) {
        if (!(isEnd || end[n] || level[n] === lv)) continue;
        const d = Math.hypot(g.x[n] - p.x, g.z[n] - p.z);
        if (d <= bd) { bd = d; best = n; }
      }
    }
    if (best >= 0) { if (isEnd) end[best] = true; return best; }
    const n = g.x.length;
    g.x.push(p.x); g.z.push(p.z); g.adj.push([]); level.push(lv); end.push(isEnd);
    const k = key(ci, cj); const c = cell.get(k); if (c) c.push(n); else cell.set(k, [n]);
    return n;
  };
  const seen = new Set<string>();
  for (const w of splitCrossings(ways.filter((w) => walkable(w) && w.pts.length >= 2), snap)) {
    const lv = levelOf(w);
    let prev = -1;
    for (let i = 0; i < w.pts.length; i++) {
      const n = node(w.pts[i], lv, i === 0 || i === w.pts.length - 1);
      if (prev >= 0 && n !== prev) {
        const k = prev < n ? `${prev},${n}` : `${n},${prev}`;
        if (!seen.has(k)) {
          seen.add(k);
          const e = g.ea.length;
          g.ea.push(prev); g.eb.push(n); g.len.push(Math.hypot(g.x[n] - g.x[prev], g.z[n] - g.z[prev]));
          g.cls.push(w.cls); g.sub.push(w.sub); g.name.push(undefined);
          g.adj[prev].push(e); g.adj[n].push(e);
        }
      }
      prev = n;
    }
  }
  if (names.length) nameEdges(g, names);
  return g;
}

const levelOf = (w: Way) => (w.brunnel === "bridge" || w.brunnel === "tunnel" ? `${w.brunnel}${w.layer ?? 1}` : "0");

/**
 * Vector tiles simplify lines, and the vertex two streets shared in OpenStreetMap is often gone: they cross between
 * vertices, or one ends a metre short of the other. Each crossing on the same level gets a vertex in both lines, and a
 * line ending within `reach` of another line is joined to it there (a T-junction).
 */
export function splitCrossings(ways: Way[], snap = SNAP_M, reach = 2.5): Way[] {
  type Seg = { w: number; i: number; a: Pt; b: Pt; lv: string };
  const C = 40, grid = new Map<string, Seg[]>(), segs: Seg[] = [];
  const lv = ways.map(levelOf);
  // copies: line ends are moved onto the line they meet
  const pts = ways.map((w) => w.pts.map((p) => ({ x: p.x, z: p.z })));
  ways.forEach((_, w) => { for (let i = 1; i < pts[w].length; i++) segs.push({ w, i: i - 1, a: pts[w][i - 1], b: pts[w][i], lv: lv[w] }); });
  for (const sg of segs) {
    const i0 = Math.floor((Math.min(sg.a.x, sg.b.x) - reach) / C), i1 = Math.floor((Math.max(sg.a.x, sg.b.x) + reach) / C);
    const j0 = Math.floor((Math.min(sg.a.z, sg.b.z) - reach) / C), j1 = Math.floor((Math.max(sg.a.z, sg.b.z) + reach) / C);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 2500) continue;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const k = `${i},${j}`; const c = grid.get(k); if (c) c.push(sg); else grid.set(k, [sg]); }
  }
  const cuts = new Map<Seg, { t: number; p: Pt }[]>();
  const cut = (sg: Seg, t: number, p: Pt) => { const l = cuts.get(sg); if (l) l.push({ t, p }); else cuts.set(sg, [{ t, p }]); };
  const E = 1e-6;
  // T-junctions first: a line's end near another line's middle is moved onto it
  ways.forEach((_, w) => {
    for (const end of [0, pts[w].length - 1]) {
      const p = pts[w][end];
      let best: { sg: Seg; t: number; x: number; z: number; d: number } | null = null;
      for (const sg of grid.get(`${Math.floor(p.x / C)},${Math.floor(p.z / C)}`) ?? []) {
        if (sg.w === w || sg.lv !== lv[w]) continue;
        const q = segProj(p.x, p.z, sg.a, sg.b);
        if (q.d > reach || q.d < 1e-3 && (q.t < E || q.t > 1 - E)) continue;
        // (near one of its vertices the snapping joins them anyway)
        if (Math.hypot(q.x - sg.a.x, q.z - sg.a.z) <= snap || Math.hypot(q.x - sg.b.x, q.z - sg.b.z) <= snap) continue;
        if (!best || q.d < best.d) best = { sg, ...q };
      }
      if (best) { p.x = best.x; p.z = best.z; cut(best.sg, best.t, { x: best.x, z: best.z }); }
    }
  });
  // crossings: each found once, in the cell its crossing point lies in
  for (const [k, list] of grid) {
    const [ci, cj] = k.split(",").map(Number);
    for (let m = 0; m < list.length; m++) for (let n = m + 1; n < list.length; n++) {
      const s1 = list[m], s2 = list[n];
      if (s1.lv !== s2.lv || (s1.w === s2.w && Math.abs(s1.i - s2.i) <= 1)) continue;
      const rx = s1.b.x - s1.a.x, rz = s1.b.z - s1.a.z, sx = s2.b.x - s2.a.x, sz = s2.b.z - s2.a.z;
      const den = rx * sz - rz * sx; if (Math.abs(den) < 1e-9) continue;
      const qx = s2.a.x - s1.a.x, qz = s2.a.z - s1.a.z;
      const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
      if (t <= E || t >= 1 - E || u <= E || u >= 1 - E) continue;
      const p = { x: s1.a.x + t * rx, z: s1.a.z + t * rz };
      if (Math.floor(p.x / C) !== ci || Math.floor(p.z / C) !== cj) continue;
      cut(s1, t, p); cut(s2, u, { ...p });
    }
  }
  if (!cuts.size) return ways.map((w, i) => ({ ...w, pts: pts[i] }));
  const bySeg = new Map<string, { t: number; p: Pt }[]>();
  for (const [sg, l] of cuts) bySeg.set(`${sg.w},${sg.i}`, l.sort((a, b) => a.t - b.t));
  return ways.map((w, wi) => {
    const out: Pt[] = [pts[wi][0]];
    for (let i = 1; i < pts[wi].length; i++) { for (const c of bySeg.get(`${wi},${i - 1}`) ?? []) out.push(c.p); out.push(pts[wi][i]); }
    return { ...w, pts: out };
  });
}

/** Gives each edge the name of the street line lying along it (nearest within 12 m, running the same way). */
function nameEdges(g: Graph, names: NamedLine[]) {
  const C = 25, grid = new Map<string, { a: Pt; b: Pt; name: string }[]>();
  for (const nl of names) for (let i = 1; i < nl.pts.length; i++) {
    const a = nl.pts[i - 1], b = nl.pts[i], s = { a, b, name: nl.name };
    const i0 = Math.floor(Math.min(a.x, b.x) / C), i1 = Math.floor(Math.max(a.x, b.x) / C), j0 = Math.floor(Math.min(a.z, b.z) / C), j1 = Math.floor(Math.max(a.z, b.z) / C);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) continue;
    for (let ii = i0; ii <= i1; ii++) for (let jj = j0; jj <= j1; jj++) { const k = `${ii},${jj}`; const c = grid.get(k); if (c) c.push(s); else grid.set(k, [s]); }
  }
  for (let e = 0; e < g.ea.length; e++) {
    const ax = g.x[g.ea[e]], az = g.z[g.ea[e]], bx = g.x[g.eb[e]], bz = g.z[g.eb[e]];
    const mx = (ax + bx) / 2, mz = (az + bz) / 2, dir = Math.atan2(bx - ax, bz - az);
    let best: string | undefined, bd = 12;
    for (const s of grid.get(`${Math.floor(mx / C)},${Math.floor(mz / C)}`) ?? []) {
      const d = segDist(mx, mz, s.a, s.b); if (d >= bd) continue;
      const sd = Math.atan2(s.b.x - s.a.x, s.b.z - s.a.z);
      let da = Math.abs(dir - sd) % Math.PI; da = Math.min(da, Math.PI - da);
      if (g.len[e] > 3 && da > 35 * DEG) continue;
      bd = d; best = s.name;
    }
    g.name[e] = best;
  }
}

function segDist(x: number, z: number, a: Pt, b: Pt) {
  const dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz;
  const t = L ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L)) : 0;
  return Math.hypot(x - a.x - t * dx, z - a.z - t * dz);
}
function segProj(x: number, z: number, a: Pt, b: Pt) {
  const dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz;
  const t = L ? Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L)) : 0;
  return { t, x: a.x + t * dx, z: a.z + t * dz, d: Math.hypot(x - a.x - t * dx, z - a.z - t * dz) };
}

/** The point of the network nearest a position: the edge, how far along it (0..1), the point and its distance. */
export function nearestOnGraph(g: Graph, p: Pt) {
  let best = { e: -1, t: 0, x: 0, z: 0, d: Infinity };
  for (let e = 0; e < g.ea.length; e++) {
    const a = g.ea[e], b = g.eb[e];
    // (cheap reject on the bounding box)
    if (Math.min(g.x[a], g.x[b]) - best.d > p.x || Math.max(g.x[a], g.x[b]) + best.d < p.x || Math.min(g.z[a], g.z[b]) - best.d > p.z || Math.max(g.z[a], g.z[b]) + best.d < p.z) continue;
    const q = segProj(p.x, p.z, { x: g.x[a], z: g.z[a] }, { x: g.x[b], z: g.z[b] });
    if (q.d < best.d) best = { e, t: q.t, x: q.x, z: q.z, d: q.d };
  }
  return best.e >= 0 ? best : null;
}

// ---------------------------------------------------------------- walking time

/** Tobler's hiking function: walking speed in km/h on a slope (rise over run; negative is downhill). 5 km/h on the flat. */
export const tobler = (slope: number) => 6 * Math.exp(-3.5 * Math.abs(Math.max(-1.5, Math.min(1.5, slope)) + 0.05));
const MAX_MS = 6 / 3.6; // Tobler's fastest (a gentle descent), for the A* estimate

export type Leg = { time: number; up: number; down: number };
/** Time (s) and climb (m) walking from p to q, the terrain sampled every 20 m. */
export function legCost(p: Pt, q: Pt, heightAt?: HeightAt): Leg {
  const L = Math.hypot(q.x - p.x, q.z - p.z);
  if (!heightAt || L < 0.01) return { time: L / (tobler(0) / 3.6), up: 0, down: 0 };
  const n = Math.max(1, Math.ceil(L / 20)), step = L / n;
  let time = 0, up = 0, down = 0, h0 = heightAt(p.x, p.z);
  for (let i = 1; i <= n; i++) {
    const k = i / n, h1 = heightAt(p.x + (q.x - p.x) * k, p.z + (q.z - p.z) * k);
    const dh = h0 !== null && h1 !== null ? h1 - h0 : 0;
    time += step / (tobler(dh / step) / 3.6);
    if (dh > 0) up += dh; else down -= dh;
    h0 = h1;
  }
  return { time, up, down };
}

// ---------------------------------------------------------------- A*

/** A small binary heap of (node, priority). */
class Heap {
  n: number[] = []; p: number[] = [];
  get size() { return this.n.length; }
  push(n: number, p: number) {
    const N = this.n, P = this.p; let i = N.length; N.push(n); P.push(p);
    while (i > 0) { const j = (i - 1) >> 1; if (P[j] <= p) break; N[i] = N[j]; P[i] = P[j]; i = j; }
    N[i] = n; P[i] = p;
  }
  pop(): number {
    const N = this.n, P = this.p, top = N[0], ln = N.pop()!, lp = P.pop()!;
    if (N.length) {
      let i = 0; const L = N.length;
      for (;;) {
        let c = 2 * i + 1; if (c >= L) break;
        if (c + 1 < L && P[c + 1] < P[c]) c++;
        if (P[c] >= lp) break;
        N[i] = N[c]; P[i] = P[c]; i = c;
      }
      N[i] = ln; P[i] = lp;
    }
    return top;
  }
}

export type RouteOpts = {
  heightAt?: HeightAt;
  /** Prefer gentler slopes (time weighted up on grades over 8%). */
  avoidSteep?: boolean;
  /** How far from the network the start or end may be and still be joined to it (m). */
  maxOff?: number;
};

export type Turn = {
  /** index of the route point where it happens */
  i: number; x: number; z: number;
  /** metres from the start of the route */
  along: number;
  /** signed degrees, right positive */
  angle: number;
  dir: TurnDir;
  /** the street you turn onto, if it has a name */
  onto?: string;
  /** at a junction (else a bend in a single path: a switchback) */
  junction: boolean;
};
export type Step = { name?: string; cls: string; sub?: string; dist: number; from: number; to: number };
export type Route = {
  pts: Pt[];
  /** distance along the route at each point */
  cum: number[];
  /** ground height at each point (null where the terrain isn't known) */
  h: (number | null)[];
  distance: number; time: number; up: number; down: number; maxGrade: number;
  steps: Step[];
  turns: Turn[];
  /** how far the start and end were from the nearest street or path (walked straight) */
  offStart: number; offEnd: number;
};

/** The quickest walk from a to b over the graph (null when they aren't connected, or too far from any street). */
export function findRoute(g: Graph, a: Pt, b: Pt, opts: RouteOpts = {}): Route | null {
  const maxOff = opts.maxOff ?? 250, H = opts.heightAt;
  const sa = nearestOnGraph(g, a), sb = nearestOnGraph(g, b);
  if (!sa || !sb || sa.d > maxOff || sb.d > maxOff) return null;
  const N = g.x.length, S = N, T = N + 1;
  const px = (n: number) => (n === S ? sa.x : n === T ? sb.x : g.x[n]), pz = (n: number) => (n === S ? sa.z : n === T ? sb.z : g.z[n]);
  const pt = (n: number) => ({ x: px(n), z: pz(n) });
  const weight = (e: number) => PREFER[g.cls[e]] ?? 1;
  // cost of an edge in each direction (cached): seconds, weighted
  const cf = new Map<number, number>();
  const steepK = (leg: Leg, L: number) => (opts.avoidSteep && L > 0 ? 1 + 6 * Math.max(0, Math.max(leg.up, leg.down) / L - 0.08) : 1);
  const cost = (from: number, to: number, e: number) => {
    const k = e * 2 + (from === g.ea[e] ? 0 : 1);
    let c = cf.get(k);
    if (c === undefined) { const leg = legCost(pt(from), pt(to), H); c = leg.time * weight(e) * steepK(leg, g.len[e]); cf.set(k, c); }
    return c;
  };
  // the virtual start and end on their edges
  const links = new Map<number, { to: number; e: number }[]>();
  const link = (u: number, v: number, e: number) => { const l = links.get(u); if (l) l.push({ to: v, e }); else links.set(u, [{ to: v, e }]); };
  link(S, g.ea[sa.e], sa.e); link(S, g.eb[sa.e], sa.e);
  link(g.ea[sb.e], T, sb.e); link(g.eb[sb.e], T, sb.e);
  if (sa.e === sb.e) link(S, T, sa.e);
  const partial = (u: number, v: number, e: number) => { const leg = legCost(pt(u), pt(v), H); return leg.time * weight(e) * steepK(leg, Math.hypot(px(v) - px(u), pz(v) - pz(u))); };

  const gs = new Float64Array(N + 2).fill(Infinity), prev = new Int32Array(N + 2).fill(-1), done = new Uint8Array(N + 2);
  const hEst = (n: number) => Math.hypot(px(n) - sb.x, pz(n) - sb.z) / MAX_MS;
  const heap = new Heap();
  gs[S] = 0; heap.push(S, hEst(S));
  while (heap.size) {
    const u = heap.pop();
    if (done[u]) continue; done[u] = 1;
    if (u === T) break;
    const relax = (v: number, c: number) => { const ng = gs[u] + c; if (ng < gs[v]) { gs[v] = ng; prev[v] = u; heap.push(v, ng + hEst(v)); } };
    if (u < N) for (const e of g.adj[u]) { const v = g.ea[e] === u ? g.eb[e] : g.ea[e]; if (!done[v]) relax(v, cost(u, v, e)); }
    for (const l of links.get(u) ?? []) if (!done[l.to]) relax(l.to, partial(u, l.to, l.e));
  }
  if (!isFinite(gs[T])) return null;
  const nodes: number[] = []; for (let n = T; n >= 0; n = prev[n]) nodes.push(n); nodes.reverse();
  // the walk: from where you are to the network, along it, and on to the end
  const pts: Pt[] = [{ x: a.x, z: a.z }];
  const push = (p: Pt) => { const l = pts[pts.length - 1]; if (Math.hypot(l.x - p.x, l.z - p.z) > 0.3) pts.push(p); };
  for (const n of nodes) push(pt(n));
  push({ x: b.x, z: b.z });
  // how many ways meet at each junction on the way (where a turn can be told)
  const deg = new Map<string, number>();
  for (const n of nodes) if (n < N) deg.set(`${g.x[n]},${g.z[n]}`, g.adj[n].length);
  // which edge each piece of the route runs on (for street names and classes)
  const edgeOf: number[] = [];
  for (let i = 1; i < nodes.length; i++) {
    const u = nodes[i - 1], v = nodes[i];
    let e = -1;
    if (u === S || v === T) e = u === S ? sa.e : sb.e;
    else for (const k of g.adj[u]) if ((g.ea[k] === u && g.eb[k] === v) || (g.eb[k] === u && g.ea[k] === v)) { e = k; break; }
    edgeOf.push(e);
  }
  return describe(pts, H, (p, q) => {
    // the edge a piece lies on: matched by its middle against the node path
    const mx = (p.x + q.x) / 2, mz = (p.z + q.z) / 2;
    let best = -1, bd = 2;
    for (let i = 1; i < nodes.length; i++) { const d = segDist(mx, mz, pt(nodes[i - 1]), pt(nodes[i])); if (d < bd) { bd = d; best = edgeOf[i - 1]; } }
    return best >= 0 ? { cls: g.cls[best], sub: g.sub[best], name: g.name[best] } : { cls: "off" };
  }, (p) => deg.get(`${p.x},${p.z}`) ?? 2, sa.d, sb.d);
}

/** Bearing (degrees clockwise from north) from a to b in the horizon frame. */
export const bearingOf = (a: Pt, b: Pt) => ((Math.atan2(b.x - a.x, -(b.z - a.z)) / DEG) + 360) % 360;

export type TurnDir = "straight" | "slight left" | "slight right" | "left" | "right" | "sharp left" | "sharp right" | "u-turn";
/** A change of heading (degrees, right positive) in words. */
export function classifyTurn(angle: number): TurnDir {
  const a = ((angle + 540) % 360) - 180, m = Math.abs(a), side = a > 0 ? "right" : "left";
  if (m < 25) return "straight";
  if (m < 50) return `slight ${side}` as TurnDir;
  if (m < 120) return side as TurnDir;
  if (m < 170) return `sharp ${side}` as TurnDir;
  return "u-turn";
}

/** The point at distance s along a polyline (cum = distances along it). */
export function pointAlong(pts: Pt[], cum: number[], s: number): Pt & { i: number } {
  if (s <= 0) return { ...pts[0], i: 0 };
  const L = cum[cum.length - 1]; if (s >= L) return { ...pts[pts.length - 1], i: pts.length - 2 };
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= s) lo = m; else hi = m; }
  const k = (s - cum[lo]) / Math.max(1e-9, cum[hi] - cum[lo]);
  return { x: pts[lo].x + (pts[hi].x - pts[lo].x) * k, z: pts[lo].z + (pts[hi].z - pts[lo].z) * k, i: lo };
}

/** The nearest point of a polyline to p: its distance along and from the line. */
export function projectOnLine(pts: Pt[], cum: number[], p: Pt, from = 0, to = Infinity) {
  let best = { along: 0, d: Infinity, x: pts[0].x, z: pts[0].z, i: 0 };
  for (let i = 1; i < pts.length; i++) {
    if (cum[i] < from || cum[i - 1] > to) continue;
    const q = segProj(p.x, p.z, pts[i - 1], pts[i]);
    if (q.d < best.d) best = { along: cum[i - 1] + q.t * (cum[i] - cum[i - 1]), d: q.d, x: q.x, z: q.z, i: i - 1 };
  }
  return best;
}

/** Distance, time, climb, turns and named steps of a walk along points. */
export function describe(pts: Pt[], H: HeightAt | undefined, pieceInfo: (p: Pt, q: Pt) => { cls: string; sub?: string; name?: string }, degree: (p: Pt) => number = () => 3, offStart = 0, offEnd = 0): Route {
  const cum = [0], h: (number | null)[] = [H ? H(pts[0].x, pts[0].z) : null];
  let time = 0, up = 0, down = 0, maxGrade = 0;
  const info: { cls: string; sub?: string; name?: string }[] = [];
  for (let i = 1; i < pts.length; i++) {
    const L = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z);
    cum.push(cum[i - 1] + L);
    const leg = legCost(pts[i - 1], pts[i], H);
    time += leg.time; up += leg.up; down += leg.down;
    if (L > 15) maxGrade = Math.max(maxGrade, Math.max(leg.up, leg.down) / L);
    h.push(H ? H(pts[i].x, pts[i].z) : null);
    info.push(pieceInfo(pts[i - 1], pts[i]));
  }
  const distance = cum[cum.length - 1];
  // steps: runs along the same street
  const steps: Step[] = [];
  for (let i = 0; i < info.length; i++) {
    const L = cum[i + 1] - cum[i], s = steps[steps.length - 1];
    if (s && (s.name ?? "") === (info[i].name ?? "")) { s.dist += L; s.to = i + 1; }
    else steps.push({ name: info[i].name, cls: info[i].cls, sub: info[i].sub, dist: L, from: i, to: i + 1 });
  }
  // turns: the heading 12 m before and after each junction (so a kink in the drawing isn't a turn)
  const headingAt = (s0: number, s1: number) => bearingOf(pointAlong(pts, cum, s0), pointAlong(pts, cum, s1));
  const turns: Turn[] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const s = cum[i];
    if (s < 3 || distance - s < 3) continue;
    const back = Math.min(12, s), fwd = Math.min(12, distance - s);
    let angle = headingAt(s, s + fwd) - headingAt(s - back, s);
    angle = ((angle + 540) % 360) - 180;
    const dir = classifyTurn(angle), deg = degree(pts[i]);
    const nameIn = info[i - 1]?.name, nameOut = info[i]?.name;
    const renamed = !!nameOut && nameOut !== nameIn;
    // at a junction: any real turn, or carrying on into another street; along a single path: only a clear bend
    if (deg >= 3 ? dir !== "straight" || renamed : Math.abs(angle) >= 60) {
      turns.push({ i, x: pts[i].x, z: pts[i].z, along: s, angle, dir, onto: nameOut, junction: deg >= 3 });
    }
  }
  // turns a few metres apart are one (a dog-leg across a junction): the bigger one, the street the later one names
  const merged: Turn[] = [];
  for (const t of turns) {
    const l = merged[merged.length - 1];
    if (l && t.along - l.along < 10) {
      const a = l.angle + t.angle;
      Object.assign(l, Math.abs(t.angle) > Math.abs(l.angle) ? { i: t.i, x: t.x, z: t.z, along: t.along } : {}, { angle: a, dir: classifyTurn(a), onto: t.onto ?? l.onto, junction: l.junction || t.junction });
      if (l.dir === "straight" && !l.onto) merged.pop();
    } else merged.push({ ...t });
  }
  return { pts, cum, h, distance, time, up, down, maxGrade, steps, turns: merged, offStart, offEnd };
}

/** The landmarks within `within` metres of the route, in the order you pass them. */
export function passedPlaces<T extends Pt & { name: string }>(r: Pick<Route, "pts" | "cum">, places: T[], within = 40): (T & { along: number; off: number })[] {
  const out: (T & { along: number; off: number })[] = [];
  const x0 = Math.min(...r.pts.map((p) => p.x)) - within, x1 = Math.max(...r.pts.map((p) => p.x)) + within;
  const z0 = Math.min(...r.pts.map((p) => p.z)) - within, z1 = Math.max(...r.pts.map((p) => p.z)) + within;
  for (const p of places) {
    if (p.x < x0 || p.x > x1 || p.z < z0 || p.z > z1) continue;
    const q = projectOnLine(r.pts, r.cum, p);
    if (q.d <= within) out.push({ ...p, along: q.along, off: q.d });
  }
  return out.sort((a, b) => a.along - b.along);
}

// ---------------------------------------------------------------- words

export const fmtWalkDist = (m: number) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(m < 9950 ? 1 : 0)} km`);
export const fmtWalkTime = (s: number) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min`; };

/** "Turn left onto Stradun", "Bear right", "Continue onto Od Puča". */
export function turnPhrase(t: Pick<Turn, "dir" | "onto">): string {
  const v = t.dir === "straight" ? "Continue" : t.dir === "u-turn" ? "Turn back" : t.dir.startsWith("slight") ? `Bear ${t.dir.slice(7)}` : t.dir.startsWith("sharp") ? `Sharp ${t.dir.slice(6)}` : `Turn ${t.dir}`;
  return t.onto ? `${v} onto ${t.onto}` : v;
}

/** What the guide gets to word a route: only numbers it may say, already rounded and formatted. */
export function routeFacts(r: Route, dest: string, passed: { name: string; along: number }[], from = "where you stand") {
  // the turns worth telling: at junctions (a zigzag path's bends are told as the path itself)
  // (two at most: Gemini Nano read out every turn it was given, and a two-sentence answer became a paragraph)
  const major = r.turns.filter((t) => t.junction && t.along > 30 && (t.dir !== "straight" || t.onto)).slice(0, 2);
  const bends = r.turns.filter((t) => !t.junction).length;
  // the longest stretches: "the footpath, 2.2 km", "Zagrebačka ulica, 300 m"
  const kind = (s: Step) => s.name ?? (s.sub === "steps" ? "steps" : s.cls === "path" || s.cls === "track" ? (s.sub === "footway" ? "footway" : "footpath") : "road");
  const ways = new Map<string, number>();
  for (const s of r.steps) ways.set(kind(s), (ways.get(kind(s)) ?? 0) + s.dist);
  const main = [...ways].filter(([, d]) => d > 60).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([w, d]) => ({ along: w, length: fmtWalkDist(d) }));
  return {
    from, to: dest,
    distance: fmtWalkDist(r.distance),
    walking_time: fmtWalkTime(r.time),
    climb_up: `${Math.round(r.up / 5) * 5} m`,
    climb_down: `${Math.round(r.down / 5) * 5} m`,
    steepest: r.maxGrade >= 0.04 ? `${Math.round(r.maxGrade * 100)}%` : "flat",
    // (each turn as one phrase: given as separate fields, the model put one turn's street on another)
    turns: major.map((t) => `${t.dir === "straight" ? "carry on" : t.dir}${t.onto ? ` onto ${t.onto}` : ""} after ${fmtWalkDist(t.along)}`),
    main_stretches: main,
    ...(bends >= 6 ? { zigzag_bends: bends } : {}),
    streets: [...new Set(r.steps.filter((s) => s.name && s.dist > 40).map((s) => s.name!))].slice(0, 3),
    places_passed: passed.map((p) => p.name).filter((n, i, a) => a.indexOf(n) === i).slice(0, 2),
    ...(r.offEnd > 40 ? { last_part_off_path: fmtWalkDist(r.offEnd) } : {}),
  };
}
export type RouteFacts = ReturnType<typeof routeFacts>;

/** The route in plain words without a model (English). */
export function routeTemplate(f: RouteFacts): string {
  const up = parseInt(f.climb_up) >= 10, down = parseInt(f.climb_down) >= 10;
  const climb = up && down ? `, ${f.climb_up} up and ${f.climb_down} down` : up ? `, ${f.climb_up} up` : down ? `, ${f.climb_down} down` : ", on the level";
  const bits = [`About ${f.walking_time} on foot to ${f.to} (${f.distance}${climb}).`];
  const m = f.main_stretches[0];
  if (m && f.main_stretches.length) bits.push(`Mostly ${/^(footpath|footway|steps|road)$/.test(m.along) ? `on the ${m.along}${f.zigzag_bends ? " (it zigzags)" : ""}` : `along ${m.along}`}, ${m.length}.`);
  if (f.places_passed.length) bits.push(`You pass ${f.places_passed.slice(0, 2).join(" and ")}.`);
  const t = f.turns.find((x) => !x.startsWith("carry on"));
  if (t) bits.push(`Then ${t}.`);
  if (f.last_part_off_path) bits.push(`The last ${f.last_part_off_path} is off the mapped paths.`);
  return bits.join(" ");
}
