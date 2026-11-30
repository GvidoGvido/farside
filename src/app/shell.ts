// Farside's app shell: Here · Space · Camera, the travel and layers sheets, the AI status, and the ask bar with an
// answer card that shows the real stages (understood → computed → answered) and moves the universe to the answer.
import { ai } from "../firebase";
import { createGuide, nanoAvailability, type Source } from "../ai/guide";
import { looksEnglish, pick, problems, standing, superlativeIn, unsupportedNumbers, type Place } from "../ai/verify";
import type { Facts } from "../engine/facts";
import type { Action } from "../ai/action";
import { dirFor, fmtDist, type Landmark } from "../universe/landmarks";
import { SOLAR_SYSTEM, compass, position, type SolarSystemBody } from "../engine/sky";
import { showCard, closeCard, askOnOpen, type Anchor } from "./inspect";
import { arrive } from "./veil";
import { cardSheet } from "./mobile";
/** A card opening as a bottom sheet (a phone): what it is about is turned to the upper part of the view, not under it. */
const lift = () => (cardSheet() ? 0.5 : 0);
import { createMap } from "./map";
import { nearbyFeatures } from "../nav/features";
import { createNav, wantsGentle, type Nav } from "../nav/nav";
import { routeTemplate } from "../nav/route";
import { meansHere, travelRequest } from "./travel-intent";
import { classify, hourAt, totalCover, trend, type Forecast } from "../engine/weather";
import type { AnnotationTarget } from "../universe/annotate.js";
import type { Data } from "../universe/data.js";

/** What the shell needs from Parallax's system (see the Farside app API in src/universe/app.ts). */
type Universe = {
  inSpace: boolean;
  clock(): Date;
  turnTo(name: string, dur?: number): boolean;
  openName(name: string): boolean;
  setSpace(on: boolean): void;
  pressDock(id: string): void;
  screenMode(): void;
  objectOnScreen(): Anchor | null;
  closeObject(): void;
  turnToDir(dir: unknown, dur?: number, above?: number): boolean;
  heading(): number | null;
  setFov(f: number): void;
  pick(t: AnnotationTarget): void;
  landmarks: Landmark[];
  annot: {
    screenOf(t: AnnotationTarget): { x: number; y: number } | null; dirOf(t: AnnotationTarget): unknown;
    mentions(text: string): { target: AnnotationTarget; at: number; len: number; name: string }[];
    same(a: AnnotationTarget, b: AnnotationTarget): boolean;
    altAz(t: AnnotationTarget): { alt: number; az: number } | null;
  };
};
type Obs = { lat: number; lon: number; label: string };
export type ShellOptions = { obs: Obs; phone: boolean; startAR: () => Promise<boolean>; stopAR: () => void; data: Data };

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const universe = () => (window as unknown as { __px?: Universe }).__px;
const guide = createGuide(ai);
let mode: "sky" | "space" | "ar" = "sky";
let forecast: Forecast | null = null;
addEventListener("farside:weather", (e) => { forecast = (e as CustomEvent<Forecast | null>).detail; });
const appNow = () => universe()?.clock() ?? new Date();
/** The weather the guide may use: clouds now, by layer, and the next hours (from the forecast, if there is one). */
function weatherFacts(): Record<string, unknown> | undefined {
  if (!forecast) return undefined;
  const now = appNow(), { i } = hourAt(forecast, now), tr = trend(forecast, now);
  return { weather: {
    sky_cover_now_percent: totalCover(forecast.hours[0][i]),
    clouds_now: classify(forecast.hours[0][i]).map((r) => ({ type: r.type, height_km: r.baseKm, cover_percent: Math.round(r.cover), may_bring: r.brings })),
    clears_at: tr.clearsAt, clouds_over_at: tr.cloudsAt,
    next_hours: tr.hours.slice(0, 10).map((h) => `${h.time} ${h.cover}%`).join(", "),
    source: "Open-Meteo forecast",
  } };
}

/** Travel on Earth: you land at a place, your surroundings are built there and the sky re-forms over it. */
let home: Obs | null = null;
let map: ReturnType<typeof createMap> | null = null;
let nav: Nav | null = null;
async function landAt(lat: number, lon: number, label: string) {
  const v = universe(), obs = shellObs!;
  map?.hide();
  if (!home) home = { lat: obs.lat, lon: obs.lon, label: obs.label };
  closeCard(); v?.closeObject(); if (v?.inSpace) v.setSpace(false);
  Object.assign(obs, { lat, lon, label, source: "travel" });
  homeBtn();
  await arrive(`Landing at ${label}`, "The ground in 3D, and the sky over it, re-formed for here", { minMs: 1200, at: { lat, lon } });
}
let shellObs: Obs | null = null;
/**
 * Goes wherever a travel request names: a place on your horizon or anywhere on Earth (you land there), or something in
 * the sky (you fly out into 3D space toward it). Resolves with what it is doing, or null when it can't find the place.
 */
async function goTo(dest: string): Promise<string | null> {
  const v = universe();
  const named = (v?.annot.mentions(dest) ?? []).filter((m) => m.target.kind !== "cloud" && m.len >= dest.length * 0.6);
  const lm = named.find((m) => m.target.kind === "landmark")?.target;
  if (lm?.kind === "landmark") { void landAt(lm.lm.lat, lm.lm.lon, lm.lm.name); return `Landing at ${lm.lm.name}…`; }
  const sky = named.find((m) => m.target.kind === "candidate")?.target;
  if (sky?.kind === "candidate" && v && mode !== "ar") {
    const n = sky.cand.name; closeCard(); v.closeObject(); $("cards").replaceChildren();
    setTimeout(() => v.pick(sky), 250);
    return `Going to ${n}…`;
  }
  const ask = ++placeAsk;
  const hit = await findPlace(dest); if (!hit) return null;
  if (hit === "unreachable") return "unreachable";
  // a newer search was made while this one was answered: that one decides where you go (a slow answer landed you in
  // Furnace Creek after you had asked for Lagos)
  if (ask !== placeAsk) return `Landing at ${hit.label}…`;
  void landAt(hit.lat, hit.lon, hit.label);
  return `Landing at ${hit.label}…`;
}
/** A place on Earth by name (Open-Meteo's free geocoder, from GeoNames). */
let placeAsk = 0;
async function findPlace(name: string): Promise<{ lat: number; lon: number; label: string } | "unreachable" | null> {
  // never left hanging on "Finding it…": a few seconds per try, and a second try (a busy connection, a dropped request)
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&name=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(6000) });
      const hit = (await r.json()).results?.[0];
      // not a town (a landmark, a street, an address: "Burj Khalifa", "Eiffel Tower"): OpenStreetMap's search instead
      if (!hit) return await anyPlace(name);
      const label = [hit.name, hit.admin1, hit.country_code].filter(Boolean).join(", ");
      // a town or city: land at its centre (GeoNames puts some far out: "Dubai" in the desert 20 km from downtown)
      const c = /^PPL/.test(hit.feature_code ?? "") && hit.feature_code !== "PPLX" ? await centreOf(hit.name, hit.latitude, hit.longitude) : null;
      return { lat: c?.lat ?? hit.latitude, lon: c?.lon ?? hit.longitude, label };
    } catch { /* timed out or failed: try once more */ }
  }
  return "unreachable"; // no answer at all: not the same as no such place
}
/** Any named thing on OpenStreetMap (Photon): landmarks, streets, addresses. */
async function anyPlace(name: string): Promise<{ lat: number; lon: number; label: string } | null> {
  try {
    const r = await fetch(`https://photon.komoot.io/api/?limit=1&lang=en&q=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(5000) });
    const f = ((await r.json()).features ?? [])[0] as { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> } | undefined;
    if (!f) return null;
    const p = f.properties, [lon, lat] = f.geometry.coordinates;
    return { lat, lon, label: [p.name ?? name, p.city ?? p.state, p.countrycode].filter(Boolean).join(", ") };
  } catch { return null; }
}
/** The centre of a named town near a point: OpenStreetMap's place node (Photon), if there is one within 30 km. */
async function centreOf(name: string, lat: number, lon: number): Promise<{ lat: number; lon: number } | null> {
  try {
    const r = await fetch(`https://photon.komoot.io/api/?limit=5&osm_tag=place&lat=${lat.toFixed(3)}&lon=${lon.toFixed(3)}&q=${encodeURIComponent(name)}`, { signal: AbortSignal.timeout(3000) });
    const fs = ((await r.json()).features ?? []) as { geometry: { coordinates: [number, number] }; properties: { osm_value?: string } }[];
    for (const f of fs) {
      if (!/^(city|town|village|hamlet|suburb|borough|quarter|neighbourhood)$/.test(f.properties.osm_value ?? "")) continue;
      const [x, y] = f.geometry.coordinates, km = Math.hypot(y - lat, (x - lon) * Math.cos((lat * Math.PI) / 180)) * 111;
      if (km < 30) return { lat: y, lon: x };
    }
  } catch { /* no answer: GeoNames' point will do */ }
  return null;
}
function homeBtn() {
  let b = document.getElementById("home-btn") as HTMLButtonElement | null;
  const away = !!home && (Math.abs(home.lat - shellObs!.lat) > 1e-4 || Math.abs(home.lon - shellObs!.lon) > 1e-4);
  if (!away) { b?.remove(); return; }
  if (!b) {
    b = document.createElement("button"); b.id = "home-btn"; b.className = "pill"; b.type = "button";
    b.onclick = () => { if (home) { const h = home; home = null; landAt(h.lat, h.lon, h.label).then(() => { home = null; homeBtn(); }); } };
    document.querySelector("#appbar .where")?.after(b); // beside where you are, clear of the mode switch
  }
  // (a town guessed from your internet connection isn't named: it may not be where you are, and it shouldn't be on screen)
  const guessed = /\((?:approx|from your (?:network|timezone))/i.test(home!.label);
  const nm = home!.label.replace(/\s*\(.*\)$/, "").split(",")[0].trim();
  b.textContent = guessed ? "← Back to start" : /^-?\d/.test(nm) ? "← Back home" : `← Back to ${nm}`;
}

export function initShell(opts: ShellOptions) {
  shellObs = opts.obs;
  // where you are, always: your coordinates (and the place's name when you travelled there)
  const where = $("where"), fmt = (v: number, p: string, n: string) => `${Math.abs(v).toFixed(4)}°${v >= 0 ? p : n}`;
  const showWhere = () => {
    const o = opts.obs, nm = (o as { source?: string }).source === "travel" ? o.label.split(",")[0] : "";
    where.replaceChildren(); if (nm) { const b = document.createElement("b"); b.textContent = nm; where.append(b); }
    where.append(`${fmt(o.lat, "N", "S")} ${fmt(o.lon, "E", "W")}`);
  };
  showWhere(); setInterval(showWhere, 1000);
  const { obs } = opts;

  // ---------------------------------------------------------------- the map (zoom out past the widest view, Map, or M)
  map = createMap({
    // (while walking: where the walk has taken you, not where the place was built)
    here: () => ({ ...(nav?.here() ?? { lat: obs.lat, lon: obs.lon }), label: obs.label }),
    overlay: (d) => nav?.drawMap(d),
    walk: (lat, lon, label) => void walkTo({ lat, lon, name: label }, `Walk to ${label}`),
    heading: () => (mapFrom ?? universe()?.heading() ?? null),
    landmarks: () => universe()?.landmarks ?? [],
    go: (lat, lon, label) => { mapFrom = null; void landAt(lat, lon, label); },
    look: (lm) => {
      const u = universe(); if (!u) return;
      closeCard(); u.closeObject(); $("cards").replaceChildren();
      u.pick({ kind: "landmark", lm } as AnnotationTarget);
      if (mode !== "ar") u.turnToDir(dirFor(lm.bearing, lm.alt), undefined, lift());
    },
    save: () => document.querySelector<HTMLButtonElement>('#tools [data-id="save"]')?.click(),
    // down from the map: looking out again the way you were facing
    back: () => { const u = universe(); if (u && mapFrom !== null) { u.setFov(60); u.turnToDir(dirFor(mapFrom, 6), 1.1); } mapFrom = null; },
  });
  nav = createNav({
    origin: () => ({ lat: obs.lat, lon: obs.lon }),
    setOrigin: (lat, lon) => { Object.assign(obs, { lat, lon }); },
    landmarks: () => universe()?.landmarks ?? [],
    map: () => map,
    jump: (lat, lon, label) => { mapFrom = null; void landAt(lat, lon, label); },
    onStart: () => { mapFrom = null; $("reply").replaceChildren(); document.body.classList.remove("asking"); closeCard(); universe()?.closeObject(); },
    phone: opts.phone,
  });
  // rising to the map: you look down at the ground where you stand, and the map takes over from there
  let mapFrom: number | null = null;
  const showMap = () => {
    const u = universe(); if (mode === "ar" || map!.open) return;
    closeCard(); u?.closeObject(); $("reply").replaceChildren(); document.body.classList.remove("asking");
    if (u?.inSpace) { u.setSpace(false); mode = "sky"; void map!.show(); return; }
    mapFrom = u?.heading() ?? null;
    if (u && mapFrom !== null && u.turnToDir(dirFor(mapFrom, -80), 0.7)) setTimeout(() => void map!.show(), 520);
    else void map!.show();
  };
  $("map-btn").onclick = () => (map!.open ? map!.close() : showMap());
  addEventListener("farside:map", showMap);
  addEventListener("keydown", (e) => {
    const t = e.target as HTMLElement | null;
    if (e.key !== "m" || e.metaKey || e.ctrlKey || e.altKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
    if (map!.open) map!.close(); else showMap();
  });
  if (!opts.phone) $("appbar").querySelector<HTMLButtonElement>('[data-mode="ar"]')!.hidden = true;
  if (!document.body.classList.contains("ar")) { const go = () => { const u = universe(); if (u) u.screenMode(); else setTimeout(go, 200); }; go(); }

  // ---------------------------------------------------------------- modes
  const setMode = async (m: typeof mode) => {
    if (m === "ar") {
      if (!(await opts.startAR())) return;
      document.body.classList.add("ar");
    } else if (mode === "ar") { opts.stopAR(); document.body.classList.remove("ar"); }
    map?.hide();
    universe()?.setSpace(m === "space");
    mode = m;
    $("appbar").querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === m)));
  };
  $("appbar").querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => (b.onclick = () => setMode(b.dataset.mode as typeof mode)));
  // entered over the camera (a phone's "Explore with camera"): the switch says so
  if (document.body.classList.contains("ar")) { mode = "ar"; $("appbar").querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === "ar"))); }
  // keep the switch honest when 3D space is opened or closed some other way (keyboard, flying)
  setInterval(() => {
    const u = universe(); if (!u || mode === "ar") return;
    const m = u.inSpace ? "space" : "sky";
    if (m !== mode) { mode = m; $("appbar").querySelectorAll<HTMLButtonElement>("[data-mode]").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.mode === m))); }
  }, 500);

  // ---------------------------------------------------------------- layers sheet
  const sheet = $("tools"), lb = $("layers-btn");
  const showSheet = (on: boolean) => { sheet.hidden = !on; lb.setAttribute("aria-expanded", String(on)); if (on) $("travel").hidden = true; };
  lb.onclick = () => showSheet(sheet.hidden);
  addEventListener("keydown", (e) => { if (e.key === "Escape") { showSheet(false); showTravel(false); } });

  // ---------------------------------------------------------------- where to go: part of the ask bar, the one place
  // for everything you say to Farside. Opened by focusing the bar while it is empty; typing a place name lands you there.
  const tsheet = $("travel"), tmsg = $("travel-msg"), qIn = $<HTMLInputElement>("q");
  function showTravel(on: boolean) {
    if (tsheet.hidden === !on) return;
    tsheet.hidden = !on;
    if (!on) { tmsg.textContent = ""; return; }
    sheet.hidden = true; lb.setAttribute("aria-expanded", "false");
    fillNear();
  }
  // (not over an answer you are reading: a follow-up question starts from the bar the same way)
  qIn.addEventListener("focus", () => { if (!qIn.value.trim() && !$("reply").childElementCount) showTravel(true); });
  qIn.addEventListener("input", () => { tmsg.textContent = ""; if (qIn.value.trim()) showTravel(false); else if (!$("reply").childElementCount) showTravel(true); });
  qIn.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== qIn && !tsheet.matches(":hover") && !tmsg.textContent) showTravel(false); }, 180));
  addEventListener("pointerdown", (e) => { if (!(e.target as HTMLElement).closest?.(".dock")) showTravel(false); }, true);
  /** Says how a trip is going, in the panel over the bar. */
  const travelSay = (m: string) => { tmsg.textContent = m; if (m) { tsheet.hidden = false; } };
  (window as unknown as { __travelSay: typeof travelSay }).__travelSay = travelSay;
  const dest = (title: string, sub: string, go: () => void) => {
    const b = document.createElement("button"); b.type = "button"; b.innerHTML = "<span></span><small></small>";
    b.querySelector("span")!.textContent = title; b.querySelector("small")!.textContent = sub;
    b.onclick = () => { showTravel(false); qIn.blur(); go(); }; return b;
  };
  function fillUp() {
    const o = { lat: shellObs!.lat, lon: shellObs!.lon, elevationM: 0 }, now = new Date();
    const up = (["Moon", "Venus", "Mars", "Jupiter", "Saturn", "Mercury", "Sun"] as SolarSystemBody[])
      .map((b) => ({ b, p: position(b, now, o) })).filter((x) => x.p.altApparent > 0).sort((a, b) => a.p.mag - b.p.mag);
    $("travel-up").replaceChildren(...(up.length ? up.map(({ b, p }) => dest(b === "Moon" || b === "Sun" ? `The ${b}` : b, `${compass(p.az)}, ${Math.round(p.altApparent)}° up`, () => { void goTo(b); }))
      : [Object.assign(document.createElement("span"), { className: "t-empty", textContent: "Nothing bright is up right now; type the Moon or a planet below" })]));
  }
  function fillNear() {
    fillUp();
    const L = universe()?.landmarks ?? [];
    const pick = [...L.filter((l) => l.kind === "peak" && l.elevation).sort((a, b) => (b.elevation ?? 0) - (a.elevation ?? 0)).slice(0, 4),
      ...L.filter((l) => l.kind === "place" && l.sub !== "village").sort((a, b) => a.distM - b.distM).slice(0, 3)];
    if (!pick.length) return;
    $("travel-near").replaceChildren(...pick.map((l) => dest(l.name, `${l.kind === "peak" ? `${Math.round(l.elevation!).toLocaleString("en-US")} m · ` : ""}${(l.distM / 1000).toFixed(l.distM < 10000 ? 1 : 0)} km`, () => landAt(l.lat, l.lon, l.name))));
  }
  sheet.querySelectorAll<HTMLButtonElement>("button").forEach((b) => b.addEventListener("click", () => { if (b.dataset.id === "help" || b.dataset.id === "align") showSheet(false); }));

  // ---------------------------------------------------------------- AI status
  const LM = (self as unknown as { LanguageModel?: { availability(o: unknown): Promise<string> } }).LanguageModel;
  let warmed = false;
  const showAi = async () => {
    const pill = $("ai");
    const a = LM ? await nanoAvailability(() => void showAi()) : "unavailable";
    if (a === "checking") { pill.className = "pill"; pill.innerHTML = `<span class="dot"></span><span class="ai-t">Checking AI…</span>`; return; }
    if (a === "available") {
      if (!warmed) { warmed = true; setTimeout(() => void guide.warm(), 3000); }
      pill.className = "pill device";
      pill.innerHTML = `<span class="dot"></span><span class="ai-t">On-device AI · works offline</span>`;
    } else if (a === "downloadable" || a === "downloading") {
      // (hybrid: meanwhile the cloud answers, while there's a connection)
      pill.className = navigator.onLine ? "pill cloud" : "pill";
      pill.innerHTML = `<span class="dot"></span><span class="ai-t">${navigator.onLine ? "Cloud AI" : "Map &amp; sky data"} · <button class="link" id="dl">${a === "downloading" ? "getting on-device AI…" : "get on-device AI"}</button></span>`;
      $("dl").onclick = () => {
        $("dl").textContent = "getting on-device AI…";
        guide.prepare((f) => { const b = document.getElementById("dl"); if (b) b.textContent = `on-device AI ${Math.round(f * 100)}%`; }).then(showAi, showAi);
      };
    } else {
      // hybrid: no Gemini Nano in this browser (no phone browser has it yet), so Gemini in the cloud answers while
      // there's a connection; with none, the sky and map data still do
      pill.className = navigator.onLine ? "pill cloud" : "pill";
      pill.innerHTML = `<span class="dot"></span><span class="ai-t">${navigator.onLine ? "Cloud AI · Gemini" : `Map &amp; sky data · offline AI ${opts.phone ? "on desktop Chrome" : "needs Chrome"}`}</span>`;
    }
  };
  showAi();
  addEventListener("online", showAi);
  addEventListener("offline", showAi);

  // ---------------------------------------------------------------- ask
  $("ask").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = $<HTMLInputElement>("q");
    void ask(q.value, obs);
    q.value = "";
  });
  for (const q of ["What can I see tonight?", "Will it be clear tonight?", "Where is Jupiter?", "Take me to Zermatt"]) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = q;
    b.onclick = () => ask(q, obs);
    $("chips").append(b);
  }
  (window as unknown as { __ask: (q: string) => Promise<void> }).__ask = (q) => ask(q, obs);

  // ---------------------------------------------------------------- object cards (tap any label)
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  addEventListener("farside:closed", () => closeCard(true));
  addEventListener("farside:inspect", (e) => {
    const t = (e as CustomEvent<AnnotationTarget>).detail, u = universe();
    if (!tsheet.hidden) showTravel(false); // the card takes over
    $("cards").replaceChildren(); // one panel on the left at a time
    // planets, stars and the Moon open in the universe (the object swells up beside the panel); everything else is
    // turned to where it really is in the sky, and its facts branch off it there
    if (t.kind !== "candidate" && u) { u.closeObject(); const d = u.annot.dirOf(t); if (d && mode !== "ar") u.turnToDir(d, undefined, lift()); }
    showCard(t, {
      data: opts.data, tz, guide, landmarks: () => universe()?.landmarks ?? [], now: () => universe()?.clock() ?? new Date(),
      observer: () => ({ lat: obs.lat, lon: obs.lon, elevationM: 0 }),
      context: weatherFacts,
      anchor: (tt) => {
        const v = universe(); if (!v) return null;
        const o = tt.kind === "candidate" ? v.objectOnScreen() : null;
        if (o) return o;
        // a planet or star below your horizon, seen from the ground: no facts branching from it (they pointed down into
        // the ground, at nothing, among the town names); the card says where it is and when it rises
        if (!v.inSpace && tt.kind !== "landmark") { const aa = v.annot.altAz(tt); if (aa && aa.alt < 0) return null; }
        const p = v.annot.screenOf(tt);
        return p ? { x: p.x, y: p.y, r: tt.kind === "constellation" ? 34 : 10, ring: 1 } : null;
      },
      show: (tt) => {
        const v = universe(); if (!v) return;
        closeCard(); v.closeObject();
        if (tt.kind === "candidate") setTimeout(() => v.turnTo(tt.cand.name), 50);
        else { const d = v.annot.dirOf(tt); if (d) v.turnToDir(d, undefined, lift()); }
      },
      goTo,
      fly: (body) => { const v = universe(); if (!v) return; closeCard(); v.closeObject(); v.setSpace(true); setTimeout(() => v.turnTo(body), 400); },
      travel: (tt) => {
        if (tt.kind === "landmark") return { label: `Travel to ${tt.lm.name}`, go: () => landAt(tt.lm.lat, tt.lm.lon, tt.lm.name) };
        if (tt.kind !== "candidate") return null;
        const n = tt.cand.name, v = universe();
        if (!v || mode === "ar") return null;
        const body = (SOLAR_SYSTEM as readonly string[]).includes(n);
        if (!body && tt.cand.kind !== "star") return null;
        return { label: `See ${n} in 3D space`, go: () => { v.closeObject(); v.setSpace(true); setTimeout(() => v.turnTo(n), 400); } };
      },
      close: () => universe()?.closeObject(),
      mentions: (text) => universe()?.annot.mentions(text) ?? [],
      same: (a, b) => universe()?.annot.same(a, b) ?? false,
      open: (tt) => universe()?.pick(tt),
      point: (tt) => {
        const v = universe(); if (!v) return null;
        const p = v.annot.altAz(tt); if (!p) return null;
        const name = tt.kind === "candidate" ? tt.cand.name : tt.kind === "dso" ? (tt.dso.name || tt.dso.id) : tt.kind === "constellation" ? tt.name : "it";
        if (p.alt < 0) return `${name} is below the horizon now, ${Math.round(-p.alt)}° under the ${compass(p.az)} horizon`;
        if (mode === "ar") return `↗ Turn toward ${compass(p.az)}, ${Math.round(p.alt)}° up`;
        if (tt.kind === "candidate") v.turnTo(tt.cand.name); else { const d = v.annot.dirOf(tt); if (d) v.turnToDir(d, undefined, lift()); }
        return `Turned to ${name}: ${Math.round(p.alt)}° up in the ${compass(p.az)}`;
      },
    });
  });
}

// ---------------------------------------------------------------- answer card
const SOURCE_LABEL: Record<Source | "engine", string> = { on_device: "On-device", in_cloud: "Cloud", rules: "Instant", engine: "Sky engine" };
const fmtMs = (ms: number) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

function card(question: string) {
  const el = document.createElement("section");
  el.className = "card";
  el.innerHTML = `
    <button class="x" aria-label="Close">×</button>
    <div class="q"></div>
    <div class="steps">
      <div class="step active" data-s="understand"><span class="ind"></span><span class="what">Understanding the question</span><span class="tag"></span></div>
      <div class="step" data-s="compute"><span class="ind"></span><span class="what">Computing positions</span><span class="tag"></span></div>
      <div class="step" data-s="answer"><span class="ind"></span><span class="what">Writing the answer</span><span class="tag"></span></div>
    </div>
    <div class="answer"><span class="caret"></span></div>
    <div class="turn" hidden></div>
    <div class="actions" hidden></div>
    <div class="sources" hidden></div>`;
  el.querySelector(".q")!.textContent = question;
  el.querySelector<HTMLButtonElement>(".x")!.onclick = () => { el.remove(); document.body.classList.remove("asking"); };
  el.classList.add("reply");
  const step = (s: string) => el.querySelector<HTMLElement>(`[data-s="${s}"]`)!;
  const set = (s: string, state: "active" | "done", what?: string, tag?: { text: string; cls: string }) => {
    const n = step(s);
    n.className = "step " + state;
    if (what) n.querySelector(".what")!.textContent = what;
    if (tag) { const t = n.querySelector(".tag")!; t.textContent = tag.text; t.className = "tag " + tag.cls; }
  };
  return {
    el, set,
    answer: el.querySelector<HTMLElement>(".answer")!,
    turn: el.querySelector<HTMLElement>(".turn")!,
    actions: el.querySelector<HTMLElement>(".actions")!,
    sources: el.querySelector<HTMLElement>(".sources")!,
  };
}

function describeAction(a: Action): string {
  const t = a.target !== "none" ? a.target : null;
  switch (a.intent) {
    case "where": return t ? `Looking for ${t}` : "Looking for it";
    case "identify": return a.near !== "none" ? `Looking near the ${a.near}` : a.direction !== "none" ? `Looking ${a.direction === "overhead" ? "overhead" : "toward " + a.direction}` : "Identifying what you see";
    case "rise_set": return t ? `Rise and set times for ${t}` : "Rise and set times";
    case "tonight": return "What's worth seeing";
    case "brightest": return "Finding the brightest";
    case "travel": return t ? `Trip to ${t}` : "Planning a trip";
    case "explain": return t ? `About ${t}` : "Understanding the question";
    default: return "Understood";
  }
}

/** Which body the facts point at, so the universe can turn there while the answer is still being written. */
function focusTarget(f: Facts): SolarSystemBody | null {
  const name = (f.body as { name?: string } | undefined)?.name ?? (typeof f.body === "string" ? f.body : undefined)
    ?? (f.candidates as { name: string }[] | undefined)?.[0]?.name ?? (f.visible_now as { name: string }[] | undefined)?.[0]?.name;
  return name && (SOLAR_SYSTEM as readonly string[]).includes(name) ? (name as SolarSystemBody) : null;
}

/** A short name rather than a question or a request ("Zermatt", "Mount Fuji", "Times Square, New York"). */
function bareName(q: string): boolean {
  const w = q.trim().split(/\s+/);
  if (w.length > 5 || /[?]/.test(q)) return false;
  return !/^(what|where|when|why|how|is|are|was|can|could|will|would|show|tell|which|who|does|do|did|explain|find|point|look|see|name|list|give|i|my|it|this|that|tonight|today|now|hi|hello|hey|thanks|thank)\b/i.test(q.trim())
    && !/\b(tonight|visible|rise|rises|set|sets|brightest|planet|star|stars|constellation|galaxy|nebula|cloud|clouds|weather|clear|aurora|meteor|meteors|comet|iss|satellite)\b/i.test(q);
}

let busy = false;
async function ask(question: string, obs: Obs) {
  question = question.trim();
  if (!question || busy) return;
  // a question about one thing ("where is Vega?", "tell me about the Pleiades", "take me to Mars" asked on screen):
  // the guide turns to it, opens it, and the answer continues in its panel, where you can keep talking about it
  const u0 = universe();
  // (a sky name inside a place's name doesn't count: "Furnace Creek" is not the constellation Furnace)
  const bare = bareName(question);
  const named = (u0?.annot.mentions(question).filter((m) => m.target.kind !== "cloud") ?? []).filter((m) => !bare || m.len >= question.length * 0.6);
  // "take me to Zermatt", "can you fly me to Mars?": go there (a place on Earth, on your horizon, or in the sky)
  // or just a place's name ("Zermatt", "Mount Fuji", "Times Square"): the bar is also where you travel from
  const dest = travelRequest(question) ?? (bare && !named.length ? question.replace(/[.!]+$/, "") : null);
  const say = (window as unknown as { __travelSay?: (m: string) => void }).__travelSay;
  // on the map: the guide answers from the places on it and marks the ones it names ("take me to the nearest
  // viewpoint" picks one and goes); a place named outright, or one not on the map, is still found and landed at
  // on the map, the guide reads every question in whatever language it comes (where to go, what's near, what to see),
  // answers from the places on it and marks the ones it names; only a place named outright and not on the map (another
  // town, another country) is still searched for and landed at
  if (map?.open) {
    const name = dest?.toLowerCase().replace(/^(?:the|a|an)\s+/, "");
    const onMap = !!name && (u0?.landmarks ?? []).some((l) => l.name.toLowerCase() === name);
    // (a kind of place, "a viewpoint, but not too steep", "the nearest church", is chosen from the map, not searched for)
    const elsewhere = !!dest && !onMap && !!travelRequest(question) && !/\b(nearest|closest|best|good|nice|highest|somewhere|something|view)\b/i.test(dest)
      && !/^(?:a|an|some)\s/i.test(dest) && !KINDS.some(([k]) => k.test(dest));
    if (!elsewhere) {
      // (the English phrasings only matter with no model: the model itself says whether they want to go)
      const goWords = !!travelRequest(question) || /^(?:(?:can|could|would)\s+you\s+)?(?:please\s+)?(?:take|bring|fly|send|get|lead)\s+(?:me|us)\b|\blet'?s\s+go\b|\bi\s+(?:want|wanna|'d like)\s+to\s+go\b/i.test(question);
      await askMap(question, goWords); return;
    }
  }
  if (dest && !meansHere(dest)) {
    $("reply").replaceChildren(); say?.(`Finding ${dest}…`);
    const did = await goTo(dest.replace(/^(?:the|a|an)\s+/i, ""));
    if (did && did !== "unreachable") { say?.(""); $("travel").hidden = true; $("cards").replaceChildren(); document.body.classList.remove("asking"); return; }
    if (did === "unreachable") { say?.(navigator.onLine ? "The place search isn't answering. Try again in a moment" : "Searching for places needs a connection"); return; }
    say?.("");
    // not a place after all ("Andromeda", "aurora"): the guide takes it as a question
    if (!travelRequest(question)) { /* fall through */ } else { say?.(`Couldn't find “${dest}”`); return; }
  }
  // a landmark around you named in the question but not labelled right now (too many names on a skyline): found anyway
  if (u0 && !named.length && !dest && !(mode === "space")) {
    const ql = question.toLowerCase().replace(/[’]/g, "'");
    const lm = u0.landmarks.filter((l) => l.name.length >= 5 && new RegExp(`(^|[^a-z0-9])${l.name.toLowerCase().replace(/[’]/g, "'").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).test(ql))
      .sort((a, b) => b.name.length - a.name.length || Number(b.visible) - Number(a.visible) || a.distM - b.distM)[0];
    if (lm) {
      $("cards").replaceChildren(); document.body.classList.remove("asking");
      askOnOpen(question); u0.pick({ kind: "landmark", lm } as AnnotationTarget);
      if (mode !== "ar") u0.turnToDir(dirFor(lm.bearing, lm.alt), undefined, lift());
      return;
    }
  }
  const nearRef = /\b(near|next to|beside|by|left of|right of|above|below)\b/i.test(question);
  if (u0 && named.length === 1 && !nearRef && !(mode === "space" && /\b(take me|fly|go to|travel|land)\b/i.test(question))) {
    $("cards").replaceChildren(); document.body.classList.remove("asking");
    askOnOpen(question); u0.pick(named[0].target);
    return;
  }
  busy = true;
  $<HTMLButtonElement>("go").disabled = true;
  document.body.classList.add("asking");
  const c = card(question);
  closeCard(); universe()?.closeObject(); // one panel on the left at a time
  $("reply").replaceChildren(c.el); $("travel").hidden = true;
  const observer = { lat: obs.lat, lon: obs.lon, elevationM: 0 };
  const t0 = performance.now();
  let tUnderstood = t0, tFacts = t0, target: SolarSystemBody | null = null, action: Action | null = null;
  await guide.ask(question, observer, {
    now: appNow(), // the time the app shows (moved by the time-lapse or a jump in time), not the wall clock
    context: weatherFacts(),
    on: {
      understood: (a, s) => {
        tUnderstood = performance.now();
        action = a;
        c.set("understand", "done", describeAction(a), { text: `${SOURCE_LABEL[s.source]} · ${fmtMs(s.ms)}`, cls: s.source });
        c.set("compute", "active");
      },
      facts: (f) => {
        tFacts = performance.now();
        target = focusTarget(f);
        const u = universe();
        if (target) {
          const p = position(target, appNow(), observer);
          const where = p.altApparent > 0 ? `${p.altApparent.toFixed(1)}° above ${compass(p.az)} · mag ${p.mag.toFixed(1)}` : `below the horizon (${compass(p.az)})`;
          c.set("compute", "done", `${target} · ${where}`, { text: `${SOURCE_LABEL.engine} · ${fmtMs(tFacts - tUnderstood)}`, cls: "engine" });
          if (action?.intent === "travel") u?.setSpace(true);
          // on screen the universe turns there; in AR the phone is the camera, so say which way to turn
          if (mode === "ar") { c.turn.hidden = false; c.turn.textContent = p.altApparent > 0 ? `↗ Turn toward ${compass(p.az)}, ${Math.round(p.altApparent)}° up` : `${target} is below the horizon`; }
          else u?.turnTo(target);
        } else c.set("compute", "done", f.sky ? `Sky: ${f.sky}` : "Computed", { text: `${SOURCE_LABEL.engine} · ${fmtMs(tFacts - tUnderstood)}`, cls: "engine" });
        c.set("answer", "active");
      },
      text: (soFar) => {
        c.answer.textContent = soFar;
        const caret = document.createElement("span");
        caret.className = "caret";
        c.answer.append(caret);
      },
      done: (a) => {
        // every thing named in the answer is a link that opens it
        const u = universe();
        c.answer.replaceChildren();
        { let i = 0; for (const m of u?.annot.mentions(a.text) ?? []) { if (m.target.kind === "cloud") continue; c.answer.append(a.text.slice(i, m.at)); const b = document.createElement("button"); b.type = "button"; b.className = "ref"; b.textContent = a.text.slice(m.at, m.at + m.len); const tt = m.target; b.onclick = () => universe()?.pick(tt); c.answer.append(b); i = m.at + m.len; } c.answer.append(a.text.slice(i)); }
        // "what's that bright one…": the guide opens what it found
        const f = a.facts as { candidates?: { name: string }[]; visible_now?: { name: string }[] };
        const found = a.action.intent === "identify" ? f.candidates?.[0]?.name : a.action.intent === "brightest" ? f.visible_now?.[0]?.name : undefined;
        const ft = found ? u?.annot.mentions(found)[0]?.target : undefined;
        if (ft && mode !== "ar") setTimeout(() => universe()?.pick(ft), 1400);
        c.set("answer", "done", "Answer", { text: `${SOURCE_LABEL[a.answered.source]} · ${fmtMs(performance.now() - tFacts)}`, cls: a.answered.source });
        c.sources.hidden = false;
        c.sources.textContent = "Based on: " + (a.facts.sources as string[]).join(" · ") + (a.facts.weather ? " · Weather: Open-Meteo forecast" : "");
        if (target) {
          const t = target;
          c.actions.hidden = false;
          c.actions.replaceChildren(
            btn(`Open ${t}`, () => universe()?.openName(t)),
            btn(mode === "space" ? "Back to the sky" : "See it in 3D space", () => { const u = universe(); if (!u) return; u.setSpace(!u.inSpace); setTimeout(() => u.turnTo(t), 400); }),
          );
        }
      },
    },
  });
  busy = false;
  $<HTMLButtonElement>("go").disabled = false;
}

/** Places the map's own words name ("viewpoint", "castle", "peak"), for answering with no model. */
const KINDS: [RegExp, RegExp][] = [
  [/\bview(point)?s?\b|\blookout\b|\bpanorama\b/i, /viewpoint/], [/\bchurch(es)?\b|\bcathedral\b|\bbasilica\b|\bworship\b/i, /place_of_worship|church|cathedral|christian/],
  [/\bcastles?\b|\bfort(ress)?\b/i, /castle|fort/], [/\bmuseums?\b/i, /museum/], [/\btowers?\b/i, /tower|mast/], [/\bmonuments?\b|\bmemorial\b/i, /monument|memorial/],
  [/\bpeaks?\b|\bmountains?\b|\bsummits?\b|\bhigh\b|\bclimb\b/i, /^peak$/], [/\btowns?\b|\bvillages?\b|\bcit(y|ies)\b/i, /^(city|town|village)$/],
];
/** A question asked on the map: answered from the places around you (on-device when it can), the ones named marked on it. */
async function askMap(question: string, goWords = false) {
  if (!map) return;
  busy = true; $<HTMLButtonElement>("go").disabled = true;
  document.body.classList.add("asking");
  const c = card(question);
  $("reply").replaceChildren(c.el);
  // the named places, and what has no name to list: the coast, the nearest beach, a lake's shore, a river (worked out
  // from the saved map: asked for "the nearest coast" with only peaks and towns to choose from, it picked a mountain)
  const feats = await nearbyFeatures(shellObs!.lat, shellObs!.lon);
  const places = [...feats.map((f) => ({ name: f.name, kind: f.kind, distance: fmtDist(f.distM), direction: compass(f.bearing) } as ReturnType<NonNullable<typeof map>["places"]>[number])), ...map.places(question)];
  const L = universe()?.landmarks ?? [];
  c.set("understand", "done", "Reading the map", { text: `${places.length} places around you`, cls: "engine" });
  const here = (shellObs as Obs & { source?: string }).source === "travel" ? shellObs!.label.split(",")[0] : "where you stand";
  c.set("compute", "done", `Around ${here}`, { text: "OpenStreetMap", cls: "engine" });
  c.set("answer", "active");
  const t0 = performance.now();
  // the superlatives worked out here: a small model reading 30 heights picks the wrong one
  const peaks = places.filter((p) => p.height_m), byH = peaks.slice().sort((a, b) => (b.height_m ?? 0) - (a.height_m ?? 0));
  const summary = peaks.length ? { highest_peak_on_map: `${byH[0].name} (${byH[0].height_m} m)`, nearest_peak: peaks[0].name, nearest_place: places[0]?.name } : { nearest_place: places[0]?.name };
  // the nearest of each kind (the list comes nearest first), so "the nearest viewpoint" is read off, not worked out
  const nearestOfKind: Record<string, string> = {};
  for (const p of places) if (!(p.kind in nearestOfKind)) nearestOfKind[p.kind] = `${p.name} (${p.distance} ${p.direction})`;
  const furthestOfKind: Record<string, string> = {};
  for (const p of places) furthestOfKind[p.kind] = `${p.name} (${p.distance} ${p.direction})`;
  const facts = { here, ...summary, nearest_of_each_kind: nearestOfKind, furthest_of_each_kind: furthestOfKind, places_around: places };
  // the same places as numbers, to hold the answer to them
  const P: Place[] = places.map((p) => ({ name: p.name, kind: p.kind, distM: L.find((x) => x.name === p.name)?.distM ?? feats.find((f) => f.name === p.name)?.distM ?? Infinity, heightM: p.height_m }));
  const esc = (n: string) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), word = (n: string) => `(?<![\\p{L}\\p{N}])${esc(n)}(?![\\p{L}\\p{N}])`;
  const firstIn = (t: string) => places.map((p) => ({ n: p.name, at: t.search(new RegExp(word(p.name), "iu")) })).filter((x) => x.at >= 0).sort((a, b) => a.at - b.at || b.n.length - a.n.length)[0]?.n;
  const onText = (soFar: string) => { c.answer.textContent = soFar; const k = document.createElement("span"); k.className = "caret"; c.answer.append(k); };
  let r = await guide.aboutMap(question, facts, onText);
  // held to the facts: a number that isn't in them, or "the furthest" said of the nearest, goes back once with the
  // correction; if it's still wrong, the guide says the true answer itself (in the question's language)
  let checked = "";
  if (r.reply) {
    const first = r.reply;
    // the kind the question asks for (the model reads it in any language), held to too: a peak is not a viewpoint
    const kinds = new Set(P.map((p) => p.kind)), askedKind = kinds.has(first.kind) ? first.kind : undefined;
    const check = (t: string) => {
      const named = firstIn(t), out = problems(t, facts, named, P), np = P.find((p) => p.name === named);
      if (askedKind && np && np.kind !== askedKind) out.push(`${np.name} is a ${np.kind}, not a ${askedKind}; the nearest ${askedKind} is ${pick("near", askedKind, P)?.name}`);
      return out;
    };
    const bad = check(first.answer);
    if (bad.length) {
      c.set("answer", "active", "Checking it against the map");
      const r2 = await guide.aboutMap(`${question}\n(Correct your answer: ${bad.join(" ")})`, facts, onText);
      if (r2.reply && !check(r2.reply.answer).length) { r = { ...r2, reply: { ...r2.reply, go: r2.reply.go || first.go } }; checked = " · corrected"; }
      else {
        // the place it chose stays, said truthfully ("the nearest", not "the furthest"); only a question that itself asks
        // for the nearest / furthest / highest gets the true one instead
        const named = P.find((p) => p.name === (firstIn(first.answer) ?? first.places[0]));
        const chose = askedKind && (!named || named.kind !== askedKind) ? pick("near", askedKind, P) ?? named : named;
        const asked = superlativeIn(question);
        const right = chose ? (asked ? pick(asked, askedKind ?? chose.kind, P) ?? chose : chose) : null;
        const pl = right ? places.find((p) => p.name === right.name) : undefined;
        if (pl && right) {
          const st = standing(right, P), what = st === "far" ? `the furthest ${pl.kind}` : st === "high" ? `the highest ${pl.kind}` : st === "near" ? `the nearest ${pl.kind}` : `a ${pl.kind}`;
          const said = await guide.say(question, `${pl.name} is ${what}, ${pl.distance} to the ${pl.direction}.`);
          r = { ...r, reply: { ...first, answer: said, places: [pl.name] } }; checked = " · from the map";
        }
      }
      (window as unknown as { __mapCheck?: unknown }).__mapCheck = { bad, first: first.answer, final: r.reply?.answer };
    }
  }
  let text = r.reply?.answer ?? null, wantsGo = r.reply?.go ?? false;
  if (!text) {
    // no model: a place the question names ("route to the Pantheon"), else the nearest place of the kind asked about
    // (typed apostrophes are straight, the map's are curly: Castel Sant’Angelo)
    const flat = (t: string) => t.replace(/[’‘`´ʼ]/g, "'"), q = flat(question), has = (n: string) => new RegExp(word(flat(n)), "iu").test(q);
    let np = places.filter((p) => has(p.name)).sort((a, b) => b.name.length - a.name.length)[0];
    if (!np) { // every named place around, not only the ones listed: the longest name the question contains
      const l = L.filter((x) => x.distM > 60 && has(x.name)).sort((a, b) => b.name.length - a.name.length)[0];
      if (l) { np = { name: l.name, kind: l.kind, distance: fmtDist(l.distM), direction: compass(l.bearing) } as typeof places[number]; places.push(np); }
    }
    if (np) {
      wantsGo = goWords || /\b(?:route|directions?|walk|way|navigate|get to|weg|route|ruta|camino|itin[ée]raire|chemin)\b|ルート|道/iu.test(question);
      text = `${np.name} is ${np.distance} to the ${np.direction}.`;
    }
  }
  if (!text) {
    const k = KINDS.find(([q]) => q.test(question));
    const hit = k ? L.filter((l) => k[1].test(l.kind === "peak" ? "peak" : l.sub)).sort((a, b) => a.distM - b.distM)[0] : undefined;
    wantsGo = !!hit && goWords;
    text = hit ? `The nearest is ${hit.name}, ${hit.distM < 1000 ? `${Math.round(hit.distM / 10) * 10} m` : `${(hit.distM / 1000).toFixed(1)} km`} ${compass(hit.bearing)}.` : "I can't tell from the map without the on-device AI. Tap a place on the map to go there.";
  }
  // the places it named, in the order it named them (and any it listed, if they're on the map)
  // (whole words only: "Sion" is not in "Suspension")
  const listed = new Set((r.reply?.places ?? []).map((p) => p.toLowerCase()));
  const named = places.map((p) => ({ n: p.name, at: text!.search(new RegExp(word(p.name), "iu")) })).filter((x) => x.at >= 0 || listed.has(x.n.toLowerCase())).sort((a, b) => (a.at < 0 ? 1e9 : a.at) - (b.at < 0 ? 1e9 : b.at)).map((x) => x.n)
    .filter((n, i, a) => !a.some((m, j) => j !== i && m.length > n.length && m.includes(n)));
  // where to go, if they asked: the place it recommends (listed first), else the first its answer names
  const first = r.reply?.places.map((n) => places.find((p) => p.name.toLowerCase() === n.toLowerCase())?.name).find(Boolean);
  const dest = wantsGo ? first ?? named[0] : undefined;
  (window as unknown as { __mapReply?: unknown }).__mapReply = { reply: r.reply, dest };
  if (dest && !named.includes(dest)) named.unshift(dest); else if (dest) named.splice(0, 0, ...named.splice(named.indexOf(dest), 1));
  c.answer.replaceChildren();
  { let i = 0; const re = named.length ? new RegExp(named.map(word).join("|"), "giu") : null;
    for (const m of re ? text.matchAll(re) : []) { c.answer.append(text.slice(i, m.index)); const b = document.createElement("button"); b.type = "button"; b.className = "ref"; b.textContent = m[0]; const n = named.find((x) => x.toLowerCase() === m[0].toLowerCase())!; b.onclick = () => map?.mark([n]); c.answer.append(b); i = m.index! + m[0].length; }
    c.answer.append(text.slice(i)); }
  c.set("answer", "done", "Answer", { text: `${SOURCE_LABEL[r.step.source]} · ${fmtMs(performance.now() - t0)}${checked}`, cls: r.step.source });
  const found = dest ? [] : map.mark(named);
  if (found.length) {
    c.actions.hidden = false;
    const goL = (l: Landmark) => { $("reply").replaceChildren(); document.body.classList.remove("asking"); void landAt(l.lat, l.lon, l.name); };
    c.actions.replaceChildren(...found.slice(0, 2).map((l) => btn(`Go to ${l.name}`, () => goL(l))));
  }
  c.sources.hidden = false; c.sources.textContent = "Based on: OpenStreetMap places around you" + (r.reply ? "" : " (no AI: nearest match)");
  // "take me to…" (in any language: the model says so): a walk to the one it chose, worked out and explained
  if (dest) { const l = L.find((x) => x.name === dest) ?? feats.find((f) => f.name === dest); if (l) await walkTo(l, question, c, r.reply?.answer, r.reply?.language); else map.mark(named); }
  busy = false; $<HTMLButtonElement>("go").disabled = false;
}

/**
 * A walk to a place: the route worked out from the saved streets (offline), drawn on the map, then worded by the guide
 * on-device from the route's own facts ("About 12 minutes, 80 m up, past the Franciscan monastery…"), in the language
 * of the question. Beyond the saved area or with no way on foot: said so, and the jump (Farside's travel) offered.
 */
async function walkTo(to: { lat: number; lon: number; name: string }, question: string, c?: ReturnType<typeof card>, said?: string, language?: string) {
  if (!nav || !map) return;
  const own = !c;
  if (!c) { c = card(question); c.set("understand", "done", `Walk to ${to.name}`, { text: "Map", cls: "engine" }); c.answer.hidden = true; $("reply").replaceChildren(c.el); document.body.classList.add("asking"); }
  const box = document.createElement("div"); box.className = "route-say"; box.textContent = "Working out the walk…";
  c.answer.after(box);
  const jump = () => { nav?.clear(); $("reply").replaceChildren(); document.body.classList.remove("asking"); void landAt(to.lat, to.lon, to.name); };
  const t0 = performance.now();
  const res = await nav.planTo(to, { avoidSteep: wantsGentle(question) });
  c.set("compute", "done", res.ok ? `Walking route · ${fmtMs(performance.now() - t0)}` : "No walking route", { text: "OpenStreetMap · offline", cls: "engine" });
  c.actions.hidden = false;
  if (!res.ok) {
    box.textContent = res.text;
    if (own) c.set("answer", "done", "No walk", { text: "OpenStreetMap", cls: "engine" });
    c.actions.replaceChildren(btn(`Jump to ${to.name}`, jump));
    (window as unknown as { __walk?: unknown }).__walk = { ok: false, reason: res.reason, text: res.text };
    map.mark([to.name]);
    return;
  }
  const plan = res.plan;
  nav.show(plan);
  const startB = btn("Start", () => { $("reply").replaceChildren(); document.body.classList.remove("asking"); nav?.start(); });
  startB.className = "primary";
  c.actions.replaceChildren(startB, btn("Jump there", jump));
  box.textContent = "";
  const tag = document.createElement("span"); tag.className = "tag";
  const text = document.createElement("span"); box.append(text);
  const t1 = performance.now();
  const onWords = (soFar: string) => { text.textContent = soFar; };
  let r = await guide.explainRoute(question, plan.facts, onWords, undefined, said, language);
  // held to the route: every number in it must be one the route facts (or the guide's earlier, checked answer) give;
  // otherwise once more with the correction, then the route's own description, said in the question's language
  let words = r.text, checked = "";
  if (words) {
    const known = { facts: plan.facts, said };
    const bad = unsupportedNumbers(words, known);
    if (bad.length) {
      text.textContent = "Checking it against the route…";
      const r2 = await guide.explainRoute(`${question}\n(Use only numbers written in the route facts; these are not in them: ${bad.join(", ")})`, plan.facts, onWords, undefined, said, language);
      if (r2.text && !unsupportedNumbers(r2.text, known).length) { r = r2; words = r2.text; checked = " · corrected"; }
      else { words = await guide.say(question, routeTemplate(plan.facts)); checked = " · from the route"; }
      (window as unknown as { __routeCheck?: unknown }).__routeCheck = { bad, first: r.text, final: words };
    }
  }
  // and in the question's language: a German question answered in English goes back once, then is translated
  const foreign = !!language && !/^english$/i.test(language);
  if (words && foreign && looksEnglish(words)) {
    text.textContent = "Checking it against the route…";
    const r3 = await guide.explainRoute(question, plan.facts, onWords, undefined, said, language);
    if (r3.text && !looksEnglish(r3.text) && !unsupportedNumbers(r3.text, { facts: plan.facts, said }).length) { r = r3; words = r3.text; checked = " · corrected"; }
    else { words = await guide.say(question, words); checked = " · translated"; }
    (window as unknown as { __langCheck?: unknown }).__langCheck = { language, final: words };
  }
  if (!words) words = foreign ? await guide.say(question, routeTemplate(plan.facts)) : routeTemplate(plan.facts);
  text.textContent = words;
  tag.textContent = `${SOURCE_LABEL[r.step.source]} · ${fmtMs(performance.now() - t1)}${checked}`; tag.classList.add(r.step.source); box.append(" ", tag);
  if (own) c.set("answer", "done", "The walk", { text: `${SOURCE_LABEL[r.step.source]} · ${fmtMs(performance.now() - t1)}`, cls: r.step.source });
  nav.refit();
  (window as unknown as { __walk?: unknown }).__walk = { ok: true, facts: plan.facts, text: words, source: r.step.source, ms: r.step.ms, error: r.step.error };
}

function btn(text: string, onclick: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = text;
  b.onclick = onclick;
  return b;
}
