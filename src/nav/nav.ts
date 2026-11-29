// Walking navigation: works out a route on foot (route.ts, from the saved vector tiles: offline), draws it on the map
// with a summary and a Start button, and once started guides you in the 3D view: a marker floating at the next turn
// where it really is, a bar with an arrow, "Turn left in 120 m" and what is left, and the eye walking along the street
// (the backdrop's walkTo moves it within the place; Google's 3D view follows) from GPS or from a simulated walk.
import "./nav.css";
import { toLatLon, toLocal } from "../universe/osm-world";
import { dirFor, type Landmark } from "../universe/landmarks";
import { bearingOf, buildGraph, findRoute, fmtWalkDist, fmtWalkTime, passedPlaces, pointAlong, projectOnLine, routeFacts, routeTemplate, turnPhrase, type Pt, type Route, type RouteFacts, type Turn } from "./route";
import { loadArea } from "./tiles";

type LL = { lat: number; lon: number };
/** What navigation needs of the backdrop (src/universe/backdrop.ts). */
type Bd = {
  eyePos: { x: number; z: number; y: number };
  walking: boolean;
  walkTo(x: number, z: number): boolean;
  walkOff(reset?: boolean): void;
  terrain: { heightAt(x: number, z: number): number | null; eyeY: number } | null;
  ready: boolean;
};
/** What navigation needs of the universe (src/universe/app.ts). */
type Px = {
  heading(): number | null;
  turnToDir(d: unknown, dur?: number): boolean;
  screenOfLocal(d: { x: number; y: number; z: number }): { x: number; y: number; behind: boolean } | null;
  inSpace: boolean;
};
const bd = () => (window as unknown as { __bd?: Bd }).__bd ?? null;
const px = () => (window as unknown as { __px?: Px }).__px ?? null;

export type NavCtx = {
  /** The place's origin (where the scene was built: ctx.obs). */
  origin(): LL;
  /** Builds the scene again at a new origin (only when walking far beyond the place). */
  setOrigin(lat: number, lon: number): void;
  landmarks(): Landmark[];
  /** The map, for framing the route and closing it on Start. */
  map(): { open: boolean; fit(pts: LL[], band?: { top: number; bottom: number }): void; close(then?: () => void): void } | null;
  /** The teleport (Farside's travel), offered as "Jump there". */
  jump(lat: number, lon: number, label: string): void;
  /** Navigation begins (the answer card makes way for the view). */
  onStart?(): void;
  phone: boolean;
};

export type Plan = { dest: LL & { name: string }; origin: LL; route: Route; ll: LL[]; facts: RouteFacts; passed: { name: string; along: number }[]; avoidSteep: boolean };
export type PlanResult = { ok: true; plan: Plan } | { ok: false; reason: "far" | "unsaved" | "unreachable" | "notready"; text: string };

/** A question asking for a gentle walk ("not too steep", "nicht so steil", "sin cuestas"). */
export const wantsGentle = (q: string) => /\b(steep|steil|empinad\w*|cuesta\w*|raide|pentu\w*|flat|flach|plano|plat|easy|leicht|fácil|facile|gentle|sanft)\b|急|坂/i.test(q);

/** Looking a little down the street ahead while guided (the eye stands well above the ground). */
const PITCH = -12;
/** How much faster than walking pace the Simulate control walks (a demo, not a stroll). */
const SIM_X = 3;
const REPLACE_M = 1500, SNAP_M = 25, OFF_M = 40, ARRIVE_M = 12;

export function createNav(ctx: NavCtx) {
  let plan: Plan | null = null;
  let active = false, sim: { speed: number; along: number; t: number; raf: number; turnT: number } | null = null;
  let watch: number | null = null, gpsFar = false;
  let pos: Pt | null = null, along = 0, offN = 0, lastReroute = 0, rerouting = false;
  let say = "";

  // ---------------------------------------------------------------- DOM
  const sheet = document.createElement("div"); sheet.id = "nav-sheet"; sheet.hidden = true;
  sheet.innerHTML = `
    <div class="nv-sum"><b class="nv-dist"></b><span class="nv-time"></span><span class="nv-climb"></span><button class="nv-x" type="button" aria-label="Clear the route">×</button></div>
    <div class="nv-next"><span class="nv-arrow sm"><svg viewBox="0 0 24 24"><path d="M12 3l7 9h-4.5v9h-5v-9H5z"/></svg></span><span class="nv-next-t"></span></div>
    <div class="nv-say"></div>
    <div class="nv-acts"><button class="primary nv-start" type="button">Start</button><button class="nv-sim" type="button">Simulate walk</button><button class="nv-jump" type="button">Jump there</button></div>`;
  const bar = document.createElement("div"); bar.id = "nav-bar"; bar.hidden = true;
  bar.innerHTML = `
    <span class="nv-arrow"><svg viewBox="0 0 24 24"><path d="M12 3l7 9h-4.5v9h-5v-9H5z"/></svg></span>
    <div class="nv-main"><b class="nv-t"></b><small class="nv-s"></small></div>
    <div class="nv-left"><b class="nv-ld"></b><small class="nv-lt"></small></div>
    <button class="nv-simb" type="button" title="Simulate the walk">▶</button>
    <button class="nv-end" type="button">End</button>
    <div class="nv-note" hidden></div>`;
  const mark = document.createElement("div"); mark.id = "nav-mark"; mark.hidden = true;
  mark.innerHTML = `<div class="nv-pin"><span></span></div><small></small>`;
  const edge = document.createElement("div"); edge.id = "nav-edge"; edge.hidden = true;
  edge.innerHTML = `<svg viewBox="0 0 24 24"><path d="M12 3l7 9h-4.5v9h-5v-9H5z"/></svg>`;
  // the route ahead drawn over the 3D view, and the destination where it really is
  const line = document.createElement("canvas"); line.id = "nav-line";
  const lg = line.getContext("2d")!;
  const goal = document.createElement("div"); goal.id = "nav-goal"; goal.hidden = true;
  goal.innerHTML = `<div class="ng-flag"><svg viewBox="0 0 24 24"><path d="M6 21V4h11l-2 4 2 4H8v9z"/></svg></div><b></b><small></small>`;
  document.body.append(line, goal, sheet, bar, mark, edge);
  const $s = <T extends HTMLElement>(sel: string, root: HTMLElement = sheet) => root.querySelector<T>(sel)!;
  /** Just under the app bar (and the map's own top row), however many rows they wrap to on a narrow screen. */
  function placeTop(el: HTMLElement) {
    let top = 0;
    for (const sel of ["#appbar", "#map:not([hidden]) .m-top"]) {
      const e = document.querySelector<HTMLElement>(sel); if (!e) continue;
      // (not while it steps aside for the keyboard on a phone)
      if (getComputedStyle(e).visibility === "hidden" || getComputedStyle(e).display === "none") continue;
      for (const c of Array.from(e.children) as HTMLElement[]) { const r = c.getBoundingClientRect(); if (r.height && r.bottom < innerHeight / 2 && getComputedStyle(c).display !== "none") top = Math.max(top, r.bottom); }
    }
    el.style.top = `${Math.round(Math.max(top, 0) + 10)}px`;
  }

  // ---------------------------------------------------------------- planning
  /** Where you are now, in the place's frame: the walker if walking, else the eye. */
  function here(): Pt {
    if (pos) return pos;
    const e = bd()?.eyePos; return e ? { x: e.x, z: e.z } : { x: 0, z: 0 };
  }
  async function planTo(dest: LL & { name: string }, opts: { avoidSteep?: boolean; from?: Pt } = {}): Promise<PlanResult> {
    const o = ctx.origin(), a = opts.from ?? here(), b = toLocal(o.lat, o.lon, dest.lat, dest.lon);
    const straight = Math.hypot(b.x - a.x, b.z - a.z);
    if (straight > 8000) return { ok: false, reason: "far", text: `${dest.name} is ${fmtWalkDist(straight)} away as the crow flies: too far to walk from here.` };
    const area = await loadArea(o.lat, o.lon, [a, b], 450, 36);
    if (!area) return { ok: false, reason: "unsaved", text: "The streets around here aren't saved for offline use, and there's no connection to load them." };
    if (!area.loaded) return { ok: false, reason: area.tiles > 36 ? "far" : "unsaved", text: area.tiles > 36 ? `${dest.name} is too far to work out a walk to.` : `The streets toward ${dest.name} are beyond the area saved for offline use.` };
    const g = buildGraph(area.ways, area.names);
    const t = bd()?.terrain, heightAt = t ? (x: number, z: number) => t.heightAt(x, z) : undefined;
    const avoidSteep = !!opts.avoidSteep;
    const route = findRoute(g, a, b, { heightAt, avoidSteep, maxOff: 300 });
    if (!route) {
      const partial = area.loaded < area.tiles;
      return { ok: false, reason: partial ? "unsaved" : "unreachable", text: partial ? `The streets toward ${dest.name} are beyond the area saved for offline use.` : `I can't find a way on foot to ${dest.name} on the mapped streets and paths.` };
    }
    const L = ctx.landmarks().filter((l) => l.name !== dest.name && (l.kind === "landmark" || l.kind === "peak") && !/hospital|clinic|doctor/.test(l.sub));
    const passed = passedPlaces(route, L.map((l) => ({ name: l.name, x: l.x, z: l.z })), 40).filter((p) => p.along > 30 && route.distance - p.along > 30);
    const facts = routeFacts(route, dest.name, passed);
    const ll = route.pts.map((p) => toLatLon(o.lat, o.lon, p.x, p.z));
    return { ok: true, plan: { dest, origin: o, route, ll, facts, passed, avoidSteep } };
  }

  // ---------------------------------------------------------------- showing a plan
  function show(p: Plan, text?: string) {
    plan = p; along = 0; offN = 0;
    if (text !== undefined) say = text;
    renderSheet();
    refit();
  }
  /** Frames the route in the map's free band: under the summary, over the answer card (or the ask bar). */
  function refit() {
    if (!plan) return;
    const sb = sheet.hidden ? null : sheet.getBoundingClientRect();
    const reply = document.getElementById("reply"), dock = reply?.closest<HTMLElement>(".dock") ?? null;
    const lower = reply && reply.childElementCount ? reply.getBoundingClientRect().top : dock ? dock.getBoundingClientRect().top : innerHeight - 90;
    ctx.map()?.fit(plan.ll, { top: (sb ? sb.bottom : 60) + 12, bottom: lower - 12 });
  }
  function clear() {
    stop(); plan = null; sheet.hidden = true; say = ""; document.body.classList.remove("routing");
  }
  const climbText = (r: Route) => `↑ ${Math.round(r.up / 5) * 5} m  ↓ ${Math.round(r.down / 5) * 5} m`;
  function nextTurn(): { t: Turn | null; d: number } {
    if (!plan) return { t: null, d: 0 };
    const t = plan.route.turns.find((x) => x.along > along + 3) ?? null;
    return { t, d: (t ? t.along : plan.route.distance) - along };
  }
  function renderSheet() {
    document.body.classList.toggle("routing", !!plan && !active);
    if (!plan) { sheet.hidden = true; return; }
    const r = plan.route, left = Math.max(0, r.distance - along), k = r.distance ? left / r.distance : 0;
    sheet.hidden = false; placeTop(sheet);
    $s(".nv-dist").textContent = fmtWalkDist(left);
    $s(".nv-time").textContent = fmtWalkTime(r.time * k);
    $s(".nv-climb").textContent = climbText(r);
    const { t, d } = nextTurn();
    $s(".nv-next-t").textContent = t ? `${turnPhrase(t)} in ${fmtWalkDist(d)}` : `${plan.dest.name} in ${fmtWalkDist(d)}`;
    $s(".nv-arrow").style.transform = `rotate(${t ? Math.max(-150, Math.min(150, t.angle)) : 0}deg)`;
    $s(".nv-say").textContent = say; $s(".nv-say").hidden = !say;
    $s<HTMLButtonElement>(".nv-start").textContent = active ? "Back to the view" : "Start";
    $s<HTMLButtonElement>(".nv-sim").textContent = sim ? "Stop simulating" : "Simulate walk";
    $s(".nv-jump").textContent = "Jump there";
  }
  $s<HTMLButtonElement>(".nv-x").onclick = () => clear();
  $s<HTMLButtonElement>(".nv-start").onclick = () => start();
  $s<HTMLButtonElement>(".nv-sim").onclick = () => { if (sim) stopSim(); else start(SIM_X); };
  $s<HTMLButtonElement>(".nv-jump").onclick = () => { if (!plan) return; const d = plan.dest; clear(); ctx.jump(d.lat, d.lon, d.name); };

  // ---------------------------------------------------------------- navigating
  function start(simSpeed?: number) {
    if (!plan) return;
    const m = ctx.map();
    active = true; document.body.classList.add("navigating"); ctx.onStart?.();
    if (simSpeed) startSim(simSpeed);
    else if (watch === null && "geolocation" in navigator) {
      gpsFar = false;
      watch = navigator.geolocation.watchPosition((p) => { if (!sim) onFix(p.coords.latitude, p.coords.longitude, p.coords.accuracy, "gps"); }, () => { note("No GPS fix · ▶ simulates the walk"); }, { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 });
    }
    const go = () => {
      bar.hidden = false; render();
      // looking down the route
      const p = plan; if (!p) return;
      const a = pointAlong(p.route.pts, p.route.cum, along), b = pointAlong(p.route.pts, p.route.cum, along + 25);
      px()?.turnToDir(dirFor(bearingOf(a, b), PITCH), 1.0);
    };
    if (m?.open) m.close(go); else go();
    renderSheet();
  }
  function stop() {
    stopSim();
    if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
    active = false; document.body.classList.remove("navigating");
    bar.hidden = true; mark.hidden = true; edge.hidden = true; pos = null;
    // (the eye stays where the walk took it: the backdrop keeps following it until you travel somewhere else)
  }
  function note(t: string) { const n = $s(".nv-note", bar); n.textContent = t; n.hidden = !t; }
  $s<HTMLButtonElement>(".nv-end", bar).onclick = () => { stop(); renderSheet(); };
  $s<HTMLButtonElement>(".nv-simb", bar).onclick = () => { if (sim) stopSim(); else startSim(SIM_X); render(); };

  /** A position fix (GPS, or the simulated walk: the same path). */
  function onFix(lat: number, lon: number, acc: number, src: "gps" | "sim") {
    if (!plan || !active) return;
    const o = ctx.origin(), p = toLocal(o.lat, o.lon, lat, lon), r = plan.route;
    const q0 = projectOnLine(r.pts, r.cum, p);
    if (src === "gps" && !pos && q0.d > 300) {
      // GPS puts you somewhere else (at home, exploring Dubrovnik on a screen): not followed
      gpsFar = true; note(`GPS puts you ${fmtWalkDist(q0.d)} from this route · ▶ simulates the walk`); return;
    }
    if (src === "gps" && gpsFar) { gpsFar = false; note(""); }
    // jitter smoothed (a fix is trusted more the better its accuracy)
    const k = src === "sim" ? 1 : Math.max(0.2, Math.min(0.85, 8 / (acc + 8)));
    pos = pos ? { x: pos.x + (p.x - pos.x) * k, z: pos.z + (p.z - pos.z) * k } : p;
    // on the route: snapped to it, looking for where you are near where you were (a route may pass the same spot twice)
    let q = projectOnLine(r.pts, r.cum, pos, along - 60, along + 250);
    if (!isFinite(q.d)) q = projectOnLine(r.pts, r.cum, pos);
    const on = q.d <= SNAP_M;
    if (on) { along = q.along; offN = 0; }
    else if (q.d > OFF_M) offN++;
    const at = on ? { x: q.x, z: q.z } : pos;
    bd()?.walkTo(at.x, at.z);
    if (on) pos = { x: pos.x + (q.x - pos.x) * 0.5, z: pos.z + (q.z - pos.z) * 0.5 };
    if (offN >= 3 && !rerouting && performance.now() - lastReroute > 10000) void reroute();
    // far beyond the place: built again around where you are (the only time the scene is rebuilt)
    if (Math.hypot(at.x, at.z) > REPLACE_M) rebase(toLatLon(o.lat, o.lon, at.x, at.z));
    if (r.distance - along < ARRIVE_M) arrive();
    render();
  }
  async function reroute() {
    if (!plan || !pos) return;
    rerouting = true; lastReroute = performance.now(); note("Off the route · finding a new way…");
    const res = await planTo(plan.dest, { avoidSteep: plan.avoidSteep, from: pos });
    rerouting = false;
    if (res.ok && active) { const s = say; plan = res.plan; along = 0; offN = 0; say = s; note(""); renderSheet(); }
    else note(res.ok ? "" : "Off the route");
  }
  function rebase(o: LL) {
    if (!plan) return;
    const keep = plan.ll, was = plan.origin, posLL = pos ? toLatLon(was.lat, was.lon, pos.x, pos.z) : null;
    ctx.setOrigin(o.lat, o.lon); bd()?.walkOff();
    plan.origin = o;
    plan.route.pts.splice(0, plan.route.pts.length, ...keep.map((l) => toLocal(o.lat, o.lon, l.lat, l.lon)));
    for (const t of plan.route.turns) { const p = plan.route.pts[t.i]; t.x = p.x; t.z = p.z; }
    if (posLL) pos = toLocal(o.lat, o.lon, posLL.lat, posLL.lon);
  }
  function arrive() {
    if (!plan) return;
    const name = plan.dest.name;
    stopSim(); note(""); along = plan.route.distance; render();
    $s(".nv-t", bar).textContent = `You have arrived at ${name}`; $s(".nv-s", bar).textContent = "";
    mark.hidden = true; edge.hidden = true;
    setTimeout(() => { if (active && plan && plan.route.distance - along < ARRIVE_M) { stop(); plan = null; sheet.hidden = true; } }, 6000);
  }

  // ---------------------------------------------------------------- simulated walk (desktop, demos): same path as GPS
  function startSim(speed = 1) {
    if (!plan) return;
    if (!active) { start(speed); return; }
    stopSim();
    note("");
    sim = { speed, along, t: performance.now(), raf: 0, turnT: 0 };
    const step = () => {
      if (!sim || !plan) return;
      const now = performance.now(), dt = Math.min(0.25, (now - sim.t) / 1000); sim.t = now;
      sim.along = Math.min(plan.route.distance, sim.along + 1.4 * sim.speed * dt);
      const p = pointAlong(plan.route.pts, plan.route.cum, sim.along), o = ctx.origin(), ll = toLatLon(o.lat, o.lon, p.x, p.z);
      onFix(ll.lat, ll.lon, 3, "sim");
      if (!sim) return;
      // the view turned down the street ahead (on a screen; on a phone you look where you look)
      if (!ctx.phone && now - sim.turnT > 1200 && !px()?.inSpace) {
        const b = pointAlong(plan.route.pts, plan.route.cum, sim.along + 30), want = bearingOf(p, b), h = px()?.heading();
        if (h != null && Math.abs(((want - h + 540) % 360) - 180) > 12) { sim.turnT = now; px()?.turnToDir(dirFor(want, PITCH), 1.1); }
      }
      sim.raf = requestAnimationFrame(step);
    };
    sim.raf = requestAnimationFrame(step);
    renderSheet();
  }
  function stopSim() { if (sim) { cancelAnimationFrame(sim.raf); sim = null; renderSheet(); } }

  // ---------------------------------------------------------------- the guidance bar and the marker
  function render() {
    if (!plan) return;
    renderSheet();
    if (!active) return;
    placeTop(bar);
    const r = plan.route, left = Math.max(0, r.distance - along), { t, d } = nextTurn();
    $s(".nv-t", bar).textContent = t ? `${t.dir === "straight" ? "Continue" : turnPhrase({ dir: t.dir })} in ${fmtWalkDist(d)}` : `${plan.dest.name} in ${fmtWalkDist(d)}`;
    $s(".nv-s", bar).textContent = t?.onto ? `onto ${t.onto}` : t ? "" : "the end of the walk";
    $s(".nv-ld", bar).textContent = fmtWalkDist(left);
    $s(".nv-lt", bar).textContent = fmtWalkTime(r.time * (r.distance ? left / r.distance : 0));
    $s(".nv-simb", bar).textContent = sim ? "❚❚" : "▶";
  }
  /** The view's direction to a point of the route (its ground, a little above it), on screen. */
  function toScreen(P: NonNullable<ReturnType<typeof px>>, e: { x: number; z: number }, x: number, z: number, h: number | null, lift: number) {
    const eyeY = bd()?.terrain?.eyeY ?? null;
    const dy = h !== null && eyeY !== null ? h + lift - eyeY : -30;
    const dx = x - e.x, dz = z - e.z, L = Math.hypot(dx, dy, dz) || 1;
    const s = P.screenOfLocal({ x: dx / L, y: dy / L, z: dz / L });
    return s ? { ...s, dist: Math.hypot(dx, dz) } : null;
  }
  let lineDrawn = false;
  function clearLine() { if (lineDrawn) { lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, line.width, line.height); lineDrawn = false; } }
  /**
   * The rest of the walk as a line laid on the ground, from where you are to the destination: wide and bright close by,
   * thinner and fainter far off, with a chevron every few dozen metres pointing the way. (Drawn over the 3D view, it
   * isn't hidden behind buildings or hills: faint where far, so it reads as the way to go, not a wall.)
   */
  function drawLine(r: Route, e: { x: number; z: number }, P: NonNullable<ReturnType<typeof px>>) {
    const dpr = Math.min(2, devicePixelRatio || 1), W = innerWidth, H = innerHeight;
    if (line.width !== Math.round(W * dpr) || line.height !== Math.round(H * dpr)) { line.width = Math.round(W * dpr); line.height = Math.round(H * dpr); }
    lg.setTransform(1, 0, 0, 1, 0, 0); lg.clearRect(0, 0, line.width, line.height); lg.setTransform(dpr, 0, 0, dpr, 0, 0);
    lineDrawn = true;
    const tr = bd()?.terrain, end = r.cum[r.cum.length - 1];
    // the route ahead, a point every 6 m near you and every 15 m further on (as far as 2 km)
    const pts: { x: number; y: number; dist: number; behind: boolean; a: number }[] = [];
    for (let a = along; a <= Math.min(end, along + 2000); a += a - along < 300 ? 6 : 15) {
      const p = pointAlong(r.pts, r.cum, a);
      const i = Math.max(0, r.cum.findIndex((c) => c >= a));
      const h = r.h[i] ?? tr?.heightAt(p.x, p.z) ?? null;
      const s = toScreen(P, e, p.x, p.z, h, 1.5); if (!s) continue;
      pts.push({ x: s.x, y: s.y, dist: s.dist, behind: s.behind, a });
    }
    { const p = r.pts[r.pts.length - 1], h = r.h[r.h.length - 1] ?? tr?.heightAt(p.x, p.z) ?? null; const s = toScreen(P, e, p.x, p.z, h, 1.5); if (s) pts.push({ x: s.x, y: s.y, dist: s.dist, behind: s.behind, a: end }); }
    lg.lineCap = "round"; lg.lineJoin = "round";
    for (const pass of [0, 1]) {
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i];
        if (a.behind || b.behind || a.dist < 4) continue;
        if (Math.abs(a.x - b.x) > W || Math.abs(a.y - b.y) > H) continue; // a jump across the view: not a segment to draw
        // (slim: seen from above the path, the stretch at your feet was a wide band across the view)
        const d = (a.dist + b.dist) / 2, k = Math.max(0.25, Math.min(0.9, 260 / Math.max(d, 1)));
        const w = Math.max(2, Math.min(7, 700 / Math.max(d, 1)));
        lg.beginPath(); lg.moveTo(a.x, a.y); lg.lineTo(b.x, b.y);
        if (pass === 0) { lg.strokeStyle = `rgba(10, 20, 45, ${0.35 * k})`; lg.lineWidth = w + 3; }
        else { lg.strokeStyle = `rgba(150, 190, 255, ${k})`; lg.lineWidth = w; }
        lg.stroke();
      }
    }
    // chevrons along it, pointing the way
    lg.fillStyle = "rgba(255,255,255,0.9)";
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      if (a.behind || b.behind || b.dist > 400 || a.dist < 8) continue;
      if (Math.floor(a.a / 40) === Math.floor(b.a / 40)) continue;
      const ang = Math.atan2(b.y - a.y, b.x - a.x), sz = Math.max(2.5, Math.min(6, 500 / Math.max(b.dist, 1)));
      lg.save(); lg.translate(b.x, b.y); lg.rotate(ang);
      lg.beginPath(); lg.moveTo(sz, 0); lg.lineTo(-sz * 0.7, -sz * 0.8); lg.lineTo(-sz * 0.2, 0); lg.lineTo(-sz * 0.7, sz * 0.8); lg.closePath(); lg.fill();
      lg.restore();
    }
    // the destination: a flag where it is, with its name and how far is left
    const last = pts[pts.length - 1], M = 30;
    const show = !!last && !last.behind && last.x > M && last.x < W - M && last.y > M && last.y < H - M;
    goal.hidden = !show;
    if (show && plan) {
      goal.style.transform = `translate(${Math.round(last.x)}px, ${Math.round(last.y)}px)`;
      $s("b", goal).textContent = plan.dest.name;
      $s("small", goal).textContent = fmtWalkDist(Math.max(0, end - along));
    }
  }
  /** Each frame: the arrow turned to the way ahead, the marker on the next turn where it really is. */
  function frame() {
    requestAnimationFrame(frame);
    if (!active || !plan || document.body.classList.contains("mapping")) { mark.hidden = true; edge.hidden = true; goal.hidden = true; clearLine(); return; }
    const r = plan.route, e = bd()?.eyePos, P = px();
    if (!e || !P) return;
    drawLine(r, e, P);
    const cur = pointAlong(r.pts, r.cum, along), ahead = pointAlong(r.pts, r.cum, along + 20);
    const h = P.heading() ?? 0;
    $s(".nv-arrow", bar).style.transform = `rotate(${(bearingOf(cur, ahead) - h + 540) % 360 - 180}deg)`;
    // the marker: the next turn (or the end), a few metres over the ground there
    const { t, d } = nextTurn();
    const tp = t ? { x: t.x, z: t.z } : r.pts[r.pts.length - 1];
    const ti = t ? t.i : r.pts.length - 1;
    const tr = bd()?.terrain, gh = r.h[ti] ?? tr?.heightAt(tp.x, tp.z) ?? null;
    const eyeY = tr?.eyeY ?? null;
    const dy = gh !== null && eyeY !== null ? gh + 4 - eyeY : -30;
    const dx = tp.x - e.x, dz = tp.z - e.z, L = Math.hypot(dx, dy, dz) || 1;
    const s = P.screenOfLocal({ x: dx / L, y: dy / L, z: dz / L });
    if (!s) return;
    const M = 36, inView = !s.behind && s.x > M && s.x < innerWidth - M && s.y > M && s.y < innerHeight - M;
    mark.hidden = !inView; edge.hidden = inView;
    if (inView) {
      mark.style.transform = `translate(${Math.round(s.x)}px, ${Math.round(s.y)}px)`;
      $s("small", mark).textContent = fmtWalkDist(d);
    } else {
      // off screen or behind you: an arrow at the edge, pointing the way to turn
      const cx = innerWidth / 2, cy = innerHeight / 2;
      let vx = s.x - cx, vy = s.y - cy; if (s.behind) { vx = -vx; vy = -vy; }
      if (Math.abs(vx) < 1 && Math.abs(vy) < 1) vy = 1;
      const k = Math.min((cx - 40) / Math.max(1e-6, Math.abs(vx)), (cy - 90) / Math.max(1e-6, Math.abs(vy)));
      edge.style.transform = `translate(${Math.round(cx + vx * k)}px, ${Math.round(cy + vy * k)}px) rotate(${Math.atan2(vx, -vy)}rad)`;
    }
  }
  requestAnimationFrame(frame);
  // the app bar wraps, steps aside for the keyboard, comes back: kept clear of it
  const replace = () => { if (!sheet.hidden) placeTop(sheet); if (!bar.hidden) placeTop(bar); };
  addEventListener("resize", replace); window.visualViewport?.addEventListener("resize", () => setTimeout(replace, 60));

  // ---------------------------------------------------------------- on the map
  function drawMap(d: { g: CanvasRenderingContext2D; toScreen(lat: number, lon: number): { x: number; y: number } }) {
    if (!plan) return;
    const { g } = d, o = ctx.origin(), r = plan.route;
    const S = r.pts.map((p) => { const ll = toLatLon(o.lat, o.lon, p.x, p.z); return d.toScreen(ll.lat, ll.lon); });
    const path = (from: number, to: number) => {
      g.beginPath();
      for (let i = from; i <= to && i < S.length; i++) i === from ? g.moveTo(S[i].x, S[i].y) : g.lineTo(S[i].x, S[i].y);
    };
    g.lineCap = "round"; g.lineJoin = "round";
    path(0, S.length - 1); g.strokeStyle = "rgba(10,12,16,.85)"; g.lineWidth = 9; g.stroke();
    // walked part paler; the rest in the AI's blue
    const cur = pointAlong(r.pts, r.cum, along), ci = cur.i;
    const cs = (() => { const ll = toLatLon(o.lat, o.lon, cur.x, cur.z); return d.toScreen(ll.lat, ll.lon); })();
    if (along > 0) { path(0, ci); g.lineTo(cs.x, cs.y); g.strokeStyle = "rgba(138,180,248,.38)"; g.lineWidth = 5; g.stroke(); }
    g.beginPath(); g.moveTo(cs.x, cs.y); for (let i = ci + 1; i < S.length; i++) g.lineTo(S[i].x, S[i].y);
    g.strokeStyle = "#8ab4f8"; g.lineWidth = 5; g.stroke();
    // the turns, the next one larger
    const nt = nextTurn().t;
    for (const t of r.turns) {
      if (t.along < along) continue;
      const p = S[t.i]; if (!p) continue;
      g.beginPath(); g.arc(p.x, p.y, t === nt ? 6 : 3.5, 0, Math.PI * 2);
      g.fillStyle = t === nt ? "#f2f4f7" : "rgba(242,244,247,.85)"; g.fill(); g.lineWidth = 1.5; g.strokeStyle = "#1b4d9b"; g.stroke();
    }
    // the end: a flag
    const e = S[S.length - 1];
    g.beginPath(); g.moveTo(e.x, e.y); g.lineTo(e.x, e.y - 22); g.strokeStyle = "#f2f4f7"; g.lineWidth = 2; g.stroke();
    g.beginPath(); g.moveTo(e.x, e.y - 22); g.lineTo(e.x + 13, e.y - 17); g.lineTo(e.x, e.y - 12); g.closePath(); g.fillStyle = "#ffb547"; g.fill();
    g.beginPath(); g.arc(e.x, e.y, 3, 0, Math.PI * 2); g.fillStyle = "#ffb547"; g.fill();
  }

  // ---------------------------------------------------------------- test and demo hooks
  const api = {
    planTo, show, clear, start, stop, drawMap, refit,
    get plan() { return plan; },
    get active() { return active; },
    get along() { return along; },
    /** Where you are while walking (or after a walk: where it left you), as latitude/longitude; null if you haven't walked. */
    here(): LL | null {
      const b = bd(); if (!b?.walking && !pos) return null;
      const o = ctx.origin(), p = pos ?? (b ? { x: b.eyePos.x, z: b.eyePos.z } : null); if (!p) return null;
      return toLatLon(o.lat, o.lon, p.x, p.z);
    },
    say(t: string) { say = t; renderSheet(); },
    sim: (speed = 1) => { if (!speed) { stopSim(); render(); return; } if (!active) start(speed); else startSim(speed); },
    template: routeTemplate,
  };
  (window as unknown as { __navSim: (s?: number) => void; __nav: typeof api }).__navSim = api.sim;
  (window as unknown as { __nav: typeof api }).__nav = api;
  return api;
}
export type Nav = ReturnType<typeof createNav>;
