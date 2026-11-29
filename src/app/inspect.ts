// Objects: tap anything in the sky (a star, planet, the Moon, a deep-sky object, a constellation, a cloud) and it
// opens as a specimen. Its facts branch off it in the sky on leader lines, like an annotated plate; a side panel
// holds its live data, an AI description written from that data, and a conversation about it: ask anything, and
// every answer goes through the same pipeline as the main ask bar (understood → computed by the sky engine →
// worded by the AI from those facts), with the object and the conversation so far as context.
// Every number on the card and on the branches comes from the sky engine or a catalogue; the AI only writes words.
import type { Data } from "../universe/data.js";
import type { AnnotationTarget, DsoEntry } from "../universe/annotate.js";
import { LATIN } from "../universe/annotate.js";
import { DSOS } from "../universe/data.js";
import { DSO as DSO_FACTS, STAR as STAR_FACTS } from "../universe/facts.js";
import { PLANET } from "../engine/reference";
import { altAzOfJ2000, compass, position, riseSet, riseSetJ2000, SOLAR_SYSTEM, type Observer, type SolarSystemBody } from "../engine/sky";
import type { Source, createGuide } from "../ai/guide";
import { lead, sameName, wikiFor } from "./wiki";
import { meansHere, travelRequest } from "./travel-intent";
import { bodyOnHorizon, skyOver } from "./horizon";
import type { Landmark } from "../universe/landmarks";
import { placeTz } from "../engine/place-tz";
import { loadSats, satTopo, satAltitudeKm, satSpeed, altAz, type Sat } from "../universe/astro.js";
import { nextPass } from "../universe/passes.js";
import { cardSheet, swipeToClose } from "./mobile";

type Guide = ReturnType<typeof createGuide>;
export type Anchor = { x: number; y: number; r: number; ring: number };
export type CardContext = {
  data: Data; observer: () => Observer; guide: Guide; tz: string;
  /** the app's clock (it can run ahead: a time-lapse, a jump to the next pass) */
  now?: () => Date;
  /** the named places on your horizon (peaks, towns, landmarks), for tying the sky to the map */
  landmarks?: () => Landmark[];
  /** extra facts for the AI (the weather) */
  context: () => Record<string, unknown> | undefined;
  /** where the object is on screen right now */
  anchor: (t: AnnotationTarget) => Anchor | null;
  show: (t: AnnotationTarget) => void;
  fly: (body: SolarSystemBody) => void;
  /** goes wherever a travel request names (a place on Earth, on your horizon, or in the sky); null when it can't be found */
  goTo: (dest: string) => Promise<string | null>;
  /** where this thing can take you: a place on Earth to land at, or a body to fly to in 3D space (null: nowhere) */
  travel: (t: AnnotationTarget) => { label: string; go: () => void } | null;
  close: () => void;
  /** every thing named in a text, and whether two things are the same (the annotator's index) */
  mentions: (text: string) => { target: AnnotationTarget; at: number; len: number; name: string }[];
  same: (a: AnnotationTarget, b: AnnotationTarget) => boolean;
  /** opens another thing (turns the view to it, opens its panel) */
  open: (t: AnnotationTarget) => void;
  /** turns the view to where a thing really is in the sky, leaving its panel open */
  point: (t: AnnotationTarget) => string | null;
};

// the conversation follows you from one thing to the next: what was said, and a question still to answer there
let carry: { nodes: Node[]; history: { q: string; a: string }[]; from: string } | null = null;
let pendingQ: string | null = null;
/** Questions that compare with another thing stay with this one (the other is context, not a destination). */
const COMPARE = /\b(compar\w*|than|versus|vs\.?|between|bigger|smaller|closer|farther|further|brighter|dimmer|hotter|colder|older|younger|heavier|near|next to|beside|left of|right of)\b/i;

const LY_PER_PC = 3.261563777;
const r1 = (n: number) => Math.round(n * 10) / 10;
const time = (d: Date | null, tz: string) => (d ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }) : "—");
const SOURCE_LABEL: Record<Source, string> = { on_device: "on-device", in_cloud: "in the cloud", rules: "instantly" };
const fmtMs = (ms: number) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);
function nice(n: number) { return n >= 1e9 ? `${r1(n / 1e9)} billion` : n >= 1e6 ? `${r1(n / 1e6)} million` : n >= 1e4 ? Math.round(n).toLocaleString("en-US") : `${r1(n)}`; }

const GREEK: Record<string, string> = { Alp: "α", Bet: "β", Gam: "γ", Del: "δ", Eps: "ε", Zet: "ζ", Eta: "η", The: "θ", Iot: "ι", Kap: "κ", Lam: "λ", Mu: "μ", Nu: "ν", Xi: "ξ", Omi: "ο", Pi: "π", Rho: "ρ", Sig: "σ", Tau: "τ", Ups: "υ", Phi: "φ", Chi: "χ", Psi: "ψ", Ome: "ω" };
/** HYG's packed designation ("50Alp UMa", "Gam Cas", "61 Cyg") → "α UMa · 50 UMa". */
function designation(bf: string): string {
  const m = bf.match(/^(\d+)?\s*([A-Z][a-z]{1,2})?(\d)?\s*([A-Z][A-Za-z]{2})$/);
  if (!m) return bf;
  const [, flam, greek, sup, con] = m;
  const bayer = greek && GREEK[greek] ? `${GREEK[greek]}${sup ? sup : ""} ${con}` : "";
  return [bayer, flam ? `${flam} ${con}` : ""].filter(Boolean).join(" · ") || bf;
}

/** When the light reaching you now set off, put in human terms (dates from standard references, rounded). */
export function lightLeft(yearsAgo: number, now = new Date()): string {
  const y = Math.round(yearsAgo), year = now.getFullYear() - y;
  const yr = (n: number) => (n > 0 ? `${n}` : `${-n} BC`);
  if (y < 2000) return `in ${yr(year)}`;
  if (y < 5200) return `around ${yr(Math.round(year / 100) * 100)}${y > 4450 && y < 4700 ? ", as the Great Pyramid rose" : ""}`;
  const ago = `${nice(y)} years ago`;
  if (y < 11700) return `${ago}, before writing existed`;
  if (y < 115000) return `${ago}, in the last Ice Age`;
  if (y < 300000) return `${ago}, when the first modern humans lived`;
  if (y < 2.8e6) return `${ago}, before modern humans existed`;
  if (y < 66e6) return `${ago}, before the first humans`;
  if (y < 233e6) return `${ago}, when dinosaurs walked the Earth`;
  if (y < 539e6) return `${ago}, before the dinosaurs`;
  if (y < 4.54e9) return `${ago}, before complex life on Earth`;
  return `${ago}, before the Earth existed`;
}

/** A fact on a leader line around the object: a short label and value, or a sentence. */
/** A fact branching off the object; `lm`/`body` make it a way across, to that place on the horizon or that body in the sky. */
export type Branch = { k: string; v: string; long?: boolean; lm?: Landmark; body?: SolarSystemBody };
type Card = {
  kicker: string; title: string; subtitle?: string; stats: [string, string][]; facts: Record<string, unknown>;
  branches: Branch[]; suggest: string[]; body?: SolarSystemBody;
  /** a place on the map: look up its Wikipedia article (more branches, and the story for the AI) */
  wiki?: { name: string; lat: number; lon: number; big: boolean };
};

const starColour = (t: number) => t > 25000 ? "blue" : t > 10000 ? "blue-white" : t > 7500 ? "white" : t > 6000 ? "yellow-white" : t > 5200 ? "yellow" : t > 3700 ? "orange" : "red";

/** Builds a card's content (shown immediately), its branches, and the facts the AI will use. */
export function cardFor(t: AnnotationTarget, ctx: Pick<CardContext, "data" | "observer" | "tz" | "landmarks" | "now">): Card | null {
  const obs = ctx.observer(), now = ctx.now?.() ?? new Date(), tz = placeTz(obs.lat, obs.lon), lms = ctx.landmarks?.() ?? [], hm = (d: Date) => time(d, tz);
  const where = (alt: number, az: number) => (alt > 0 ? `${r1(alt)}° above ${compass(az)}` : `below the horizon (${compass(az)})`);

  if (t.kind === "candidate" && (SOLAR_SYSTEM as readonly string[]).includes(t.cand.name)) {
    const b = t.cand.name as SolarSystemBody;
    const p = position(b, now, obs), rs = riseSet(b, now, obs), ref = PLANET[b];
    const kind = b === "Sun" ? "Star" : b === "Moon" ? "Moon" : "Planet";
    const dist = p.distanceKm > 1e7 ? `${r1(p.distanceKm / 149597870.7)} AU` : `${Math.round(p.distanceKm).toLocaleString("en-US")} km`;
    const light = p.lightTimeS < 120 ? `${r1(p.lightTimeS)} seconds` : `${Math.round(p.lightTimeS / 60)} minutes`;
    const stats: [string, string][] = [
      ["Now", where(p.altApparent, p.az)],
      ["Brightness", `magnitude ${r1(p.mag)}`],
      ["Distance", dist],
      ["Rises · sets", `${time(rs.rise, tz)} · ${time(rs.set, tz)}`],
      ...(b !== "Sun" ? ([["Lit", `${Math.round(p.phase * 100)}%`]] as [string, string][]) : []),
    ];
    const refStats = (ref?.stats ?? []) as [string, string][];
    // where it is against your own horizon: the peak it's over, the one it rises or sets behind
    const horizon = bodyOnHorizon(b, now, obs, lms, hm);
    if (horizon[0]) stats.splice(1, 0, [horizon[0].k, horizon[0].v]);
    const branches: Branch[] = [
      ...horizon,
      { k: "Its light left", v: `${light} ago` },
      { k: "Distance now", v: dist },
      ...refStats.slice(0, 3).map(([k, v]) => ({ k, v })),
      ...(ref?.facts ?? []).slice(0, 2).map((v) => ({ k: "Did you know", v, long: true })),
    ];
    const suggest = b === "Sun" ? ["When does it set today?", "When does it rise tomorrow?", "Why is it that colour at sunset?"]
      : b === "Moon" ? ["Why does it look like this tonight?", "When does it set?", "What are the dark patches?", "Take me there"]
      : ["When is it best tonight?", "Could I see its moons from here?", "What's it made of?", `Take me to ${b}`];
    return { kicker: kind, title: b, stats, branches, suggest, body: b,
      facts: { object: b, kind, now: stats[0][1], on_your_horizon: horizon.map((h) => `${h.k} ${h.v}`), magnitude: r1(p.mag), distance: dist, light_travel_time: light, rises: time(rs.rise, tz), sets: time(rs.set, tz), reference: ref } };
  }

  if (t.kind === "candidate" && t.cand.kind === "star") {
    const i = t.cand.index, named = ctx.data.meta.named[String(i)];
    const x = ctx.data.stars[i * 5], y = ctx.data.stars[i * 5 + 1], z = ctx.data.stars[i * 5 + 2], mag = ctx.data.stars[i * 5 + 3], bv = ctx.data.stars[i * 5 + 4];
    const pc = Math.hypot(x, y, z), ra = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, dec = (Math.asin(z / pc) * 180) / Math.PI;
    const a = altAzOfJ2000(ra, dec, now, obs), rs = riseSetJ2000(ra, dec, now, obs);
    const temp = Math.round(4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)) / 100) * 100;
    const ly = pc * LY_PER_PC;
    // how bright it really is (absolute magnitude → luminosity), and so roughly how big (Stefan–Boltzmann)
    const M = mag - 5 * (Math.log10(Math.max(pc, 1.3)) - 1), L = Math.pow(10, (4.83 - M) / 2.5), Rsun = Math.sqrt(L) * Math.pow(5772 / temp, 2);
    const lum = L >= 1.5 ? `${nice(Math.round(L))}× the Sun` : L > 0.67 ? "about the Sun's light" : `${r1(L * 100)}% of the Sun's light`;
    const stats: [string, string][] = [
      ["Now", where(a.altApparent, a.az)],
      ["Brightness", `magnitude ${r1(mag)}`],
      ["Distance", `${nice(ly)} light-years`],
      ["Surface", `about ${temp.toLocaleString("en-US")} K (from its colour)`],
      ["Rises · sets", rs.rise || rs.set ? `${time(rs.rise, tz)} · ${time(rs.set, tz)}` : a.altApparent > 0 ? "never sets here" : "never rises here"],
    ];
    const con = named?.con ? LATIN[named.con] ?? named.con : "";
    const branches: Branch[] = [
      { k: "Its light left", v: lightLeft(ly) },
      { k: "Distance", v: `${nice(ly)} light-years` },
      { k: "Shines with", v: lum },
      { k: "Colour", v: `${starColour(temp)} · ${temp.toLocaleString("en-US")} K` },
      ...(Rsun > 3 || Rsun < 0.5 ? [{ k: "Size, roughly", v: Rsun > 3 ? `${nice(Math.round(Rsun))}× the Sun's width` : `${r1(Rsun)}× the Sun's width` }] : []),
      ...(STAR_FACTS[t.cand.name] ?? []).slice(0, 2).map((v) => ({ k: "Did you know", v, long: true })),
    ];
    return { kicker: `Star${con ? ` · ${con}` : ""}`, title: t.cand.name, subtitle: named?.bf && named.bf !== t.cand.name ? designation(named.bf) : undefined, stats, branches: branches.slice(0, 7),
      suggest: ["How big is it compared to the Sun?", "Will it ever explode?", "When is it highest tonight?", "Could it have planets?"],
      facts: { object: t.cand.name, kind: "star", constellation: con, magnitude: r1(mag), distance_light_years: Math.round(ly), light_left: lightLeft(ly), surface_temperature_K: temp, colour: starColour(temp),
        luminosity_suns: Math.round(L * 10) / 10, estimated_radius_suns: Math.round(Rsun * 10) / 10, now: stats[0][1], rises_sets: stats[4][1], notes: STAR_FACTS[t.cand.name] } };
  }

  if (t.kind === "dso") {
    const o: DsoEntry = t.dso;
    const a = altAzOfJ2000(o.ra, o.dec, now, obs), rs = riseSetJ2000(o.ra, o.dec, now, obs);
    const known = DSOS.find((d) => d.id === o.id || d.id === o.cat.replace(" ", ""));
    const notes = (known && DSO_FACTS[known.id]) || [];
    const eye = o.mag === null ? null : o.mag <= 6 ? "naked eye" : o.mag <= 9 ? "binoculars" : "a telescope";
    const size = o.size ? (o.size >= 30 ? `${r1(o.size / 60)}°` : `${r1(o.size)}′`) : null;
    const stats: [string, string][] = [
      ["Now", where(a.altApparent, a.az)],
      ...(o.mag !== null ? ([["Brightness", `magnitude ${r1(o.mag)} · ${eye}`]] as [string, string][]) : []),
      ...(size ? ([["Size on the sky", size]] as [string, string][]) : []),
      ...(known ? ([["Distance", `${nice(known.ly)} light-years`]] as [string, string][]) : []),
      ["Catalogue", [o.messier ? `Messier ${o.messier}` : "", o.cat].filter(Boolean).join(" · ")],
      ["Rises · sets", rs.rise || rs.set ? `${time(rs.rise, tz)} · ${time(rs.set, tz)}` : a.altApparent > 0 ? "never sets here" : "never rises here"],
    ];
    const con = LATIN[o.con] ?? o.con;
    const branches: Branch[] = [
      { k: "Now", v: stats[0][1] },
      ...(known ? [{ k: "Its light left", v: lightLeft(known.ly) }, { k: "Distance", v: `${nice(known.ly)} light-years` }] : []),
      ...(o.size && o.size >= 10 ? [{ k: "On the sky", v: o.size >= 30 ? `${r1(o.size / 30)}× the full Moon's width` : `${Math.round((o.size / 30) * 100)}% of the full Moon's width` }] : []),
      ...(eye ? [{ k: "To see it", v: eye === "naked eye" ? "naked eye, from a dark site" : eye }] : []),
      { k: "In", v: con },
      ...[...(known?.note ? [known.note] : []), ...notes].slice(0, 2).map((v) => ({ k: "Did you know", v, long: true })),
    ];
    return { kicker: `${o.type} · ${con}`, title: o.name || o.id, subtitle: o.name ? o.id : undefined, stats, branches: branches.slice(0, 7),
      suggest: ["What would I see in binoculars?", "How far away is that, really?", "When is it best placed tonight?"],
      facts: { object: o.name || o.id, catalogue: o.id, kind: o.type, constellation: con, magnitude: o.mag, size_arcmin: o.size, ...(known ? { distance_light_years: known.ly, light_left: lightLeft(known.ly), note: known.note } : {}), notes, now: stats[0][1] } };
  }

  if (t.kind === "constellation") {
    const con = ctx.data.cons.cons.find((c) => c.id === t.id);
    const stars = [...new Set(con?.segs ?? [])].map((i) => ({ i, mag: ctx.data.stars[i * 5 + 3], name: ctx.data.meta.named[String(i)]?.n })).sort((a, b) => a.mag - b.mag);
    const brightest = stars.filter((s) => s.name && /^[A-Z][a-z]/.test(s.name)).slice(0, 3).map((s) => s.name!);
    let sx = 0, sy = 0, sz = 0;
    for (const s of stars) { const x = ctx.data.stars[s.i * 5], y = ctx.data.stars[s.i * 5 + 1], z = ctx.data.stars[s.i * 5 + 2], d = Math.hypot(x, y, z); sx += x / d; sy += y / d; sz += z / d; }
    const ra = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360, dec = (Math.asin(sz / Math.hypot(sx, sy, sz)) * 180) / Math.PI;
    const a = altAzOfJ2000(ra, dec, now, obs), rs = riseSetJ2000(ra, dec, now, obs);
    const dists = stars.map((s) => Math.hypot(ctx.data.stars[s.i * 5], ctx.data.stars[s.i * 5 + 1], ctx.data.stars[s.i * 5 + 2]) * LY_PER_PC).sort((x, y) => x - y);
    const stats: [string, string][] = [
      ["Now", where(a.altApparent, a.az)],
      ["Highest next", rs.transit ? `${time(rs.transit, tz)} · ${Math.round(rs.transitAlt)}° up` : `now · ${Math.round(rs.transitAlt)}° up`],
      ["Brightest stars", brightest.join(", ") || "—"],
      ["Stars in the figure", `${stars.length}`],
    ];
    const branches: Branch[] = [
      ...(con?.name && con.name !== t.name ? [{ k: "Means", v: `the ${con.name}` }] : []),
      { k: "Brightest", v: brightest[0] ?? "—" },
      ...(dists.length > 1 ? [{ k: "Its stars lie", v: `${nice(Math.round(dists[0]))} to ${nice(Math.round(dists[dists.length - 1]))} light-years away` }, { k: "Not a group", v: "Its stars only line up from here; seen from elsewhere the figure falls apart.", long: true }] : []),
      { k: "Highest", v: stats[1][1] },
    ];
    return { kicker: "Constellation", title: t.name, subtitle: con?.name && con.name !== t.name ? `the ${con.name}` : undefined, stats, branches,
      suggest: ["What's the story behind it?", "How do I find it?", "What's worth seeing in it?"],
      facts: { object: t.name, kind: "constellation", english_name: con?.name, brightest_stars: brightest, star_distances_light_years: dists.length ? [Math.round(dists[0]), Math.round(dists[dists.length - 1])] : null, now: stats[0][1], highest_next: stats[1][1] } };
  }

  if (t.kind === "cloud") {
    const r = t.report;
    const LAYER = { low: "Low cloud", mid: "Mid-level cloud", high: "High cloud" } as const;
    const outlook = t.clearsAt ? `clearing around ${t.clearsAt}` : t.cloudsAt ? `clouding over around ${t.cloudsAt}` : t.coverNow >= 60 ? "staying cloudy" : "staying mostly clear";
    const stats: [string, string][] = [
      ["Height", r.baseKm > 0 ? `about ${r.baseKm} km` : "at the ground"],
      ["Cover here", `${Math.round(r.cover)}%`],
      ["Moving", `toward ${r.movingTo} at ${r.speedKmh} km/h`],
      ["Your sky", `${t.coverNow}% covered now, ${outlook}`],
      ["Forecast", `${t.source.split(" (")[0]} · ${new Date(t.forecastAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz })}`],
    ];
    const branches: Branch[] = [
      { k: "Height", v: r.baseKm > 0 ? `${r.baseKm} km up` : "at the ground" },
      { k: "Made of", v: r.layer === "high" ? "ice crystals" : r.layer === "mid" ? "water droplets, some ice" : "water droplets" },
      { k: "Moving", v: `toward ${r.movingTo}, ${r.speedKmh} km/h` },
      { k: "May bring", v: r.brings, long: true },
      { k: "Your sky", v: outlook },
    ];
    return { kicker: `${LAYER[r.layer]} · forecast`, title: r.type, stats, branches,
      suggest: ["Will it clear tonight?", "Is rain coming?", "Why does it form at that height?"],
      facts: { object: r.type, kind: "cloud", height_km: r.baseKm, cover_percent: Math.round(r.cover), moving_toward: r.movingTo, speed_kmh: r.speedKmh, may_bring: r.brings, sky_cover_now_percent: t.coverNow, outlook } };
  }

  if (t.kind === "landmark") {
    const l = t.lm, km = l.distM / 1000;
    const dist = km < 1 ? `${Math.round(l.distM / 10) * 10} m` : km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km)} km`;
    const KIND: Record<string, string> = { peak: "Peak", volcano: "Volcano", city: "City", town: "Town", village: "Village", place_of_worship: "Church", castle: "Castle", viewpoint: "Viewpoint", monument: "Monument", tower: "Tower", attraction: "Landmark", hospital: "Hospital", stadium: "Stadium", museum: "Museum" };
    const kind = KIND[l.sub] ?? (l.kind === "landmark" ? "Landmark" : l.sub);
    const dir = `${compass(l.bearing)} (${Math.round(l.bearing)}°)`, angle = `${r1(l.alt)}° ${l.alt >= 0 ? "above" : "below"} your horizon`;
    const stats: [string, string][] = [
      ["Direction", dir], ["Distance", dist], ["Angle", angle],
      ...(l.elevation ? ([["Height", `${Math.round(l.elevation).toLocaleString("en-US")} m above sea level`]] as [string, string][]) : []),
      ["From here", l.visible ? "in view (nothing higher in between)" : "hidden behind higher ground"],
    ];
    // the sky over it: what stands above it now, what rises or sets behind it
    const above = skyOver(l, now, obs, hm);
    if (above.length) stats.push(["Sky over it", above.map((a) => (a.k === "Over it now" ? `${a.v} now` : `${a.k.replace(" behind it", "")} ${a.v}`)).join(" · ")]);
    return { kicker: `${kind} · OpenStreetMap`, title: l.name, stats,
      branches: [{ k: "Distance", v: dist }, { k: "Direction", v: compass(l.bearing) }, ...(l.elevation ? [{ k: "Height", v: `${Math.round(l.elevation)} m` }] : []), ...above],
      suggest: l.kind === "peak" ? ["How high is it?", "Could I see it in the dark?", "Take me there"] : ["What is it?", "How far away is it?", "Take me there"],
      wiki: { name: l.name, lat: l.lat, lon: l.lon, big: l.kind === "place" },
      facts: { object: l.name, kind: kind.toLowerCase(), elevation_m: l.elevation ? Math.round(l.elevation) : undefined, distance: dist, direction: dir, now: `${dir}, ${angle}`, visible_from_here: l.visible, sky_over_it: above.map((a) => `${a.k}: ${a.v}`), source: "OpenStreetMap" } };
  }

  if (t.kind === "candidate" && t.cand.kind === "satellite") {
    const c = satCard(t.cand.name, t.cand.index, ctx.data, now, obs, hm, where);
    if (c) return c;
  }
  if (t.kind === "candidate") {
    return { kicker: t.cand.kind === "satellite" ? "Satellite" : t.cand.kind, title: t.cand.name, subtitle: t.cand.sub, stats: [], branches: [],
      suggest: ["When does it pass over next?", "How fast is it going?"], facts: { object: t.cand.name, kind: t.cand.kind } };
  }
  return null;
}

// ---------------------------------------------------------------- satellites
const STATION: Record<string, string> = { ISS: "International Space Station", CSS: "Tiangong space station" };
let satList: Sat[] | null = null;
/** A satellite's card from its orbit (two-line elements): where it is now, its height and speed, the next pass. */
function satCard(name: string, index: number, data: Data, now: Date, obs: Observer, hm: (d: Date) => string, where: (alt: number, az: number) => string): Card | null {
  satList ??= loadSats(data.tle);
  const s = satList[index]; if (!s) return null;
  const o = { lat: obs.lat, lon: obs.lon, label: '', source: 'default' as const };
  const v = satTopo(s, now, o), h = satAltitudeKm(s, now), sp = satSpeed(s, now);
  if (!v || h === null || sp === null) return null;
  const aa = altAz(v.clone().normalize(), now, o), km = Math.round(v.length());
  const p = nextPass(s, now, o, 24 * 60);
  const pass = !p ? "none above 10° in the next day" : p.rise <= now ? `now: ${p.riseDir} to ${p.setDir}, ${Math.round(p.maxAlt)}° up at most` : `${hm(p.rise)}, ${p.riseDir} to ${p.setDir}, ${Math.round(p.maxAlt)}° up at most${p.visible ? ", sunlit against a dark sky" : ""}`;
  const kmh = Math.round((sp * 3600) / 100) * 100, lap = Math.round((2 * Math.PI * (6371 + h)) / sp / 60);
  const full = STATION[name] ?? name;
  const stats: [string, string][] = [["Now", where(aa.alt, aa.az)], ["Distance", `${km.toLocaleString("en-US")} km`], ["Height", `${Math.round(h)} km above the ground`], ["Speed", `${kmh.toLocaleString("en-US")} km/h`], ["Once round", `${lap} min`], ["Next pass", pass]];
  return { kicker: "Satellite · live orbit", title: full, subtitle: full === name ? undefined : name, stats,
    branches: [{ k: "Height", v: `${Math.round(h)} km` }, { k: "Speed", v: `${kmh.toLocaleString("en-US")} km/h` }, { k: "Once round the Earth", v: `${lap} min` }],
    suggest: ["When does it pass over next?", "How fast is it going?", "How high is it?"],
    facts: { object: full, kind: "satellite", now: where(aa.alt, aa.az), distance: `${km} km`, height_km: Math.round(h), speed_kmh: kmh, minutes_per_orbit: lap, next_pass: pass, source: "live orbital elements (CelesTrak)" } };
}

// ---------------------------------------------------------------- the branches (leader lines in the sky)
const NS = "http://www.w3.org/2000/svg";
/** Draws the facts around the object, following it as the view moves. Returns a function that removes them. */
function branchesOverlay(list: Branch[], anchor: () => Anchor | null, onPick: (b: Branch) => void): () => void {
  if (!list.length) return () => {};
  const root = document.createElement("div"); root.id = "branches";
  const svg = document.createElementNS(NS, "svg"); root.append(svg);
  const items = list.map((b, i) => {
    const el = document.createElement("button"); el.type = "button";
    el.className = "br" + (b.long ? " long" : "") + (b.lm || b.body ? " across" : "");
    el.innerHTML = `<span class="k"></span><span class="v"></span>`;
    el.querySelector(".k")!.textContent = b.k; el.querySelector(".v")!.textContent = b.v;
    el.style.transitionDelay = `${220 + i * 80}ms`;
    el.onclick = () => onPick(b);
    const path = document.createElementNS(NS, "path"); path.setAttribute("class", "ln"); path.setAttribute("pathLength", "1"); path.style.transitionDelay = `${i * 80}ms`;
    const dot = document.createElementNS(NS, "circle"); dot.setAttribute("r", "2.4"); dot.setAttribute("class", "dt"); dot.style.transitionDelay = `${i * 80}ms`;
    svg.append(path, dot); root.append(el);
    return { b, el, path, dot, slot: -1, w: 0, h: 0 };
  });
  document.body.append(root);
  // two columns beside the object, each stacked by the chips' real heights and centred on it
  let raf = 0, laidFor = "", alive = true, shown = false, settle = 0;
  const blocked = () => [...document.querySelectorAll<HTMLElement>("#appbar > *, .dock > *, #obj-panel")].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0);
  const lay = new Map<(typeof items)[number], { side: number; dy: number }>();
  const frame = () => {
    if (!alive) return;
    raf = requestAnimationFrame(frame);
    const a = anchor();
    root.style.opacity = a ? "" : "0";
    if (!a) return;
    const rx = Math.max(10, a.r * a.ring), ry = Math.max(10, a.r * (a.ring > 1 ? 1.15 : 1));
    // lay out once the object has settled (it grows in), and again if the window or its size changes
    const key = `${innerWidth}x${innerHeight}:${Math.round(a.r / 12)}`;
    if (key !== laidFor && ++settle > 8) {
      laidFor = key; settle = 0; lay.clear();
      const rects = blocked();
      for (const it of items) { it.w = it.el.offsetWidth; it.h = it.el.offsetHeight; }
      const colX = (side: number, w: number) => (side > 0 ? a.x + rx + 64 : a.x - rx - 64 - w);
      const fits = (side: number, w: number) => { const l = colX(side, w), r = l + w; return l >= 8 && r <= innerWidth - 8 && !rects.some((q) => l < q.right && r > q.left && a.y > q.top && a.y < q.bottom); };
      const cols: Record<number, typeof items> = { 1: [], [-1]: [] };
      let next = 1;
      for (const it of items) {
        const order = [next, -next].filter((sd) => fits(sd, it.w));
        if (!order.length) continue;
        cols[order[0]].push(it); next = -order[0];
      }
      for (const side of [1, -1]) {
        const col = cols[side], gap = 14;
        const total = col.reduce((t, it) => t + it.h, 0) + gap * Math.max(0, col.length - 1);
        let y = Math.max(72 - a.y, Math.min(innerHeight - 12 - a.y - total, -total / 2));
        for (const it of col) {
          const dy = y + it.h / 2, l = colX(side, it.w), top = a.y + y;
          const hit = rects.some((q) => l < q.right && l + it.w > q.left && top < q.bottom && top + it.h > q.top);
          if (!hit) lay.set(it, { side, dy });
          y += it.h + gap;
        }
      }
    }
    if (!laidFor) return;
    for (const it of items) {
      const L = lay.get(it), on = !!L;
      it.el.style.display = on ? "" : "none"; it.path.style.display = it.dot.style.display = on ? "" : "none";
      if (!L) continue;
      const side = L.side, y = a.y + L.dy;
      const ex = a.x + side * (rx + 30), endX = a.x + side * (rx + 58);
      const ang = Math.atan2(y - a.y, ex - a.x), sx = a.x + Math.cos(ang) * (rx + 6), sy = a.y + Math.sin(ang) * (ry + 6);
      it.path.setAttribute("d", `M${sx.toFixed(1)},${sy.toFixed(1)} L${ex.toFixed(1)},${y.toFixed(1)} L${endX.toFixed(1)},${y.toFixed(1)}`);
      it.dot.setAttribute("cx", sx.toFixed(1)); it.dot.setAttribute("cy", sy.toFixed(1));
      const x0 = side > 0 ? endX + 6 : endX - 6 - it.w;
      it.el.style.transform = `translate3d(${x0.toFixed(1)}px, ${(y - it.h / 2).toFixed(1)}px, 0)`;
      it.el.classList.toggle("left", side < 0);
    }
    if (!shown) { shown = true; requestAnimationFrame(() => root.classList.add("in")); }
  };
  raf = requestAnimationFrame(frame);
  return () => { alive = false; cancelAnimationFrame(raf); root.classList.remove("in"); root.classList.add("out"); setTimeout(() => root.remove(), 260); };
}

// ---------------------------------------------------------------- the panel and the conversation
let closeCurrent: ((fromUniverse?: boolean) => void) | null = null;
let openedAt = 0;
/** Closes the open object panel (also when the universe closes the object, e.g. a click on empty sky). */
export function closeCard(fromUniverse = false) {
  if (fromUniverse && performance.now() - openedAt < 1200) return; // the universe closing the previous object as this one opens
  closeCurrent?.(fromUniverse);
}

/** Queues a question to be asked in the next object panel that opens (the dock's questions about one thing). */
export function askOnOpen(q: string) { pendingQ = q; }

/** Opens the object: branches in the sky, the panel with its data, description and conversation. */
export function showCard(t: AnnotationTarget, ctx: CardContext) {
  const card = cardFor(t, ctx);
  if (!card) return;
  const c = card;
  closeCurrent?.(true);
  openedAt = performance.now();
  const el = document.createElement("section");
  el.className = "card obj"; el.id = "obj-panel";
  el.setAttribute("aria-label", c.title);
  el.innerHTML = `
    <header><button class="x" aria-label="Close">×</button><div class="kicker"></div><h2></h2><div class="sub"></div><div class="go"></div></header>
    <div class="scroll">
      <p class="desc"><span class="caret"></span></p>
      <div class="desc-src"></div>
      <dl class="stats"></dl>
      <div class="thread" aria-live="polite"></div>
    </div>
    <div class="suggest"></div>
    <form class="talk"><input autocomplete="off" /><button>Ask</button></form>`;
  el.querySelector(".kicker")!.textContent = c.kicker;
  el.querySelector("h2")!.textContent = c.title;
  const sub = el.querySelector<HTMLElement>(".sub")!;
  if (c.subtitle) sub.textContent = c.subtitle; else sub.remove();
  const dl = el.querySelector(".stats")!;
  for (const [k, v] of c.stats) { const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; dl.append(dt, dd); }
  const input = el.querySelector<HTMLInputElement>(".talk input")!;
  input.placeholder = `Ask about ${c.title}…`; input.setAttribute("aria-label", `Ask about ${c.title}`);
  const thread = el.querySelector<HTMLElement>(".thread")!, scroll = el.querySelector<HTMLElement>(".scroll")!, suggest = el.querySelector<HTMLElement>(".suggest")!;
  document.body.append(el);
  document.body.classList.add("obj-open");

  const across = (b: Branch): AnnotationTarget | null => b.lm ? { kind: "landmark", lm: b.lm } : b.body ? ctx.mentions(b.body).find((m) => m.target.kind === "candidate")?.target ?? null : null;
  const pickBranch = (b: Branch) => { const to = across(b); if (to) { hop(to, null); return; } converse(b.long ? `Tell me more: ${b.v}` : `Tell me more about its ${b.k.toLowerCase()}: ${b.v}`); };
  let removeBranches = branchesOverlay(c.branches, () => ctx.anchor(t), pickBranch);
  let alive = true;
  // travel: land at a place on Earth (the sky re-forms over it), or fly to a body in 3D space
  const trip = ctx.travel(t), goEl = el.querySelector<HTMLElement>(".go")!;
  if (trip) {
    const b = document.createElement("button"); b.type = "button"; b.className = "travel";
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h15M13 6l6 6-6 6"/></svg><span></span>`;
    b.querySelector("span")!.textContent = trip.label; b.onclick = () => { close(); trip.go(); };
    goEl.append(b);
  } else goEl.remove();
  const descAbort = new AbortController();
  const close = (fromUniverse = false) => {
    if (!alive) return; alive = false; descAbort.abort();
    removeBranches(); el.classList.add("out"); setTimeout(() => el.remove(), 220);
    if (closeCurrent === close) { closeCurrent = null; document.body.classList.remove("obj-open"); }
    if (!fromUniverse) ctx.close();
  };
  closeCurrent = close;
  el.querySelector<HTMLButtonElement>(".x")!.onclick = () => close();
  // a phone: the card is a bottom sheet, swiped down to close
  swipeToClose(el, () => close(), () => el, cardSheet);

  // the conversation: each turn is a full guide answer with this object (and the turns so far) as context
  const history: { q: string; a: string }[] = [];
  let busy = false;
  const setSuggest = (list: string[]) => {
    suggest.replaceChildren(...list.slice(0, 3).map((q) => { const b = document.createElement("button"); b.type = "button"; b.textContent = q; b.onclick = () => converse(q); return b; }));
  };
  setSuggest(c.suggest);
  /** Goes to another thing, taking the conversation along (and asking `q` there, if given). */
  function hop(to: AnnotationTarget, q: string | null) {
    carry = { nodes: Array.from(thread.childNodes), history: history.slice(), from: c.title };
    pendingQ = q;
    ctx.open(to);
  }
  /** Writes text with every named thing in it as a link that opens it. */
  function linkify(into: HTMLElement, text: string) {
    into.replaceChildren();
    let i = 0;
    for (const m of ctx.mentions(text)) {
      if (m.target.kind === "cloud" || ctx.same(m.target, t)) continue;
      into.append(text.slice(i, m.at));
      const b = document.createElement("button"); b.type = "button"; b.className = "ref"; b.textContent = text.slice(m.at, m.at + m.len);
      b.onclick = () => hop(m.target, null);
      into.append(b); i = m.at + m.len;
    }
    into.append(text.slice(i));
  }
  async function converse(q: string, stay = false) {
    q = q.trim(); if (!q || busy || !alive) return;
    // "take me there", "can you take me to Zermatt?": go, rather than talk about going
    const dest = travelRequest(q);
    if (dest) {
      const here = meansHere(dest) || sameName(dest, c.title);
      if (!here || trip) {
        busy = true; input.value = "";
        const turn = document.createElement("div"); turn.className = "msg";
        turn.innerHTML = `<div class="you"></div><div class="acts"></div>`;
        turn.querySelector(".you")!.textContent = q; thread.append(turn);
        const say = (text: string) => { const n = document.createElement("div"); n.className = "did"; n.textContent = text; turn.querySelector(".acts")!.append(n); scroll.scrollTop = scroll.scrollHeight; };
        if (here && trip) { say(`${trip.label}…`); setTimeout(() => { if (alive) { close(); trip.go(); } }, 700); busy = false; return; }
        say(`Finding ${dest}…`);
        const did = await ctx.goTo(dest);
        busy = false;
        if (alive) say(did === "unreachable" ? "The place search isn't answering right now. Try again in a moment." : did ?? `I couldn't find ${dest} on the map or in the sky. Try a town or a peak's full name.`);
        return;
      }
    }
    // another thing named: the guide goes there (turns the view, opens it) and answers there, unless it is a comparison
    const other = stay ? null : ctx.mentions(q).map((m) => m.target).find((x) => x.kind !== "cloud" && !ctx.same(x, t));
    if (other && !COMPARE.test(q)) { hop(other, q); return; }
    busy = true; input.value = ""; suggest.replaceChildren();
    // the on-device model does one thing at a time: a question comes before the description
    descAbort.abort();
    const turn = document.createElement("div"); turn.className = "msg";
    turn.innerHTML = `<div class="you"></div><div class="stage"><span class="ind"></span><span>Understanding</span></div><p class="said"></p><div class="meta"></div><div class="acts"></div>`;
    turn.querySelector(".you")!.textContent = q;
    thread.append(turn); scroll.scrollTop = scroll.scrollHeight;
    const stage = turn.querySelector<HTMLElement>(".stage span:last-child")!, said = turn.querySelector<HTMLElement>(".said")!, meta = turn.querySelector<HTMLElement>(".meta")!, acts = turn.querySelector<HTMLElement>(".acts")!;
    const t0 = performance.now();
    const a = await ctx.guide.ask(`About ${c.title}: ${q}`, ctx.observer(), {
      chat: true, now: ctx.now?.(),
      // (the weather only for things in the sky: a bridge isn't hidden by stratus)
      context: { looking_at: c.facts, ...(history.length ? { earlier_in_this_conversation: history.slice(-3) } : {}), ...(c.wiki ? {} : ctx.context() ?? {}) },
      on: {
        understood: () => { stage.textContent = "Computing with the sky engine"; },
        facts: () => { stage.textContent = "Writing"; },
        text: (soFar) => { turn.querySelector(".stage")?.remove(); said.textContent = soFar; const k = document.createElement("span"); k.className = "caret"; said.append(k); scroll.scrollTop = scroll.scrollHeight; },
      },
    });
    if (!alive) return;
    turn.querySelector(".stage")?.remove();
    linkify(said, a.text);
    meta.textContent = `Answered ${SOURCE_LABEL[a.answered.source]} · ${fmtMs(performance.now() - t0)}`;
    history.push({ q, a: a.text });
    busy = false;
    // the answer moves you: to the thing it found, to where this one is in the sky, or off into space
    const intent = a.action.intent, target = a.action.target !== "none" ? a.action.target : c.body;
    const f = a.facts as { candidates?: { name: string }[]; visible_now?: { name: string }[] };
    const found = intent === "identify" ? f.candidates?.[0]?.name : intent === "brightest" ? f.visible_now?.[0]?.name : undefined;
    const foundT = found ? ctx.mentions(found)[0]?.target : undefined;
    const note = (text: string) => { const n = document.createElement("div"); n.className = "did"; n.textContent = text; acts.append(n); scroll.scrollTop = scroll.scrollHeight; };
    if (intent === "travel" && trip && (!a.action.target || a.action.target === "none" || a.action.target === c.body)) { note(`${trip.label}…`); setTimeout(() => { if (alive) { close(); trip.go(); } }, 900); }
    else if (intent === "travel" && target) { note(`Flying to ${target}…`); setTimeout(() => alive && ctx.fly(target as SolarSystemBody), 900); }
    else if (foundT && !ctx.same(foundT, t)) { note(`Opening ${found}…`); setTimeout(() => alive && hop(foundT, null), 700); }
    else if (intent === "where" || intent === "rise_set" || intent === "identify") { const w = ctx.point(t); if (w) note(w); }
    scroll.scrollTop = scroll.scrollHeight;
    setSuggest(c.suggest.filter((s) => !history.some((h) => h.q === s)));
  }
  el.querySelector<HTMLFormElement>(".talk")!.addEventListener("submit", (e) => { e.preventDefault(); converse(input.value); });
  (window as unknown as { __converse?: (q: string) => Promise<void> }).__converse = converse; // test hook
  // arriving from another thing: the conversation so far comes along, and a question asked there is answered here
  if (carry) {
    const k = carry; carry = null;
    thread.append(...k.nodes); history.push(...k.history);
    const hopEl = document.createElement("div"); hopEl.className = "hop"; hopEl.textContent = `${k.from} → ${c.title}`; thread.append(hopEl);
    requestAnimationFrame(() => { scroll.scrollTop = scroll.scrollHeight; });
  }
  if (pendingQ) { const q = pendingQ; pendingQ = null; setTimeout(() => converse(q, true), 450); }

  // a place on the map: its Wikipedia article adds the story (branches, a line under the name, facts for the AI)
  if (c.wiki) {
    const w = c.wiki;
    wikiFor(w.name, w.lat, w.lon, w.big).then((a) => {
      if (!a || !alive) return;
      c.facts = { ...c.facts, wikipedia: { title: a.title, description: a.description, summary: a.extract.slice(0, 900) } };
      if (a.description && !c.subtitle) { const s2 = document.createElement("div"); s2.className = "sub"; s2.textContent = a.description; el.querySelector("h2")!.after(s2); }
      const more: Branch[] = [
        ...(a.description ? [{ k: "What it is", v: a.description }] : []),
        { k: "Did you know", v: lead(a.extract), long: true },
      ];
      removeBranches(); removeBranches = branchesOverlay([...more, ...c.branches], () => ctx.anchor(t), pickBranch);
      const src2 = document.createElement("a"); src2.className = "wiki"; src2.href = a.url; src2.target = "_blank"; src2.rel = "noopener";
      src2.textContent = `Read more on Wikipedia${a.lang !== "en" ? ` (${a.lang})` : ""}`;
      el.querySelector(".stats")!.after(src2);
    });
  }

  // the description, written from the facts
  const desc = el.querySelector<HTMLElement>(".desc")!, src = el.querySelector<HTMLElement>(".desc-src")!;
  ctx.guide.describe(c.facts, (soFar) => { if (alive) desc.textContent = soFar; }, descAbort.signal).then((r) => {
    if (!alive) return;
    if (descAbort.signal.aborted) { if (!r.text && !desc.textContent?.trim()) { desc.remove(); src.remove(); } return; }
    if (r.text) { desc.textContent = r.text; src.textContent = `Written ${SOURCE_LABEL[r.step.source]} from the data below · ${fmtMs(r.step.ms)}`; }
    else { desc.remove(); src.remove(); }
  });
}

function btn(text: string, onclick: () => void) {
  const b = document.createElement("button"); b.type = "button"; b.textContent = text; b.onclick = onclick; return b;
}
