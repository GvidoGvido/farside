// Object cards: tap anything in the sky (a star, planet, the Moon, a deep-sky object, a constellation) and get a card
// with live data (where it is now, rise/set, brightness, distance, type), an AI-written description from those facts,
// and actions. Every number on the card comes from the sky engine or a catalogue; the AI only writes the words.
import type { Data } from "../universe/data.js";
import type { AnnotationTarget, DsoEntry } from "../universe/annotate.js";
import { LATIN } from "../universe/annotate.js";
import { DSOS } from "../universe/data.js";
import { PLANET } from "../engine/reference";
import { altAzOfJ2000, compass, position, riseSet, riseSetJ2000, SOLAR_SYSTEM, type Observer, type SolarSystemBody } from "../engine/sky";
import type { Source } from "../ai/guide";

type Guide = { describe(f: Record<string, unknown>, on?: (t: string, s: Source) => void): Promise<{ text: string | null; step: { source: Source; ms: number } }> };
export type CardContext = { data: Data; observer: () => Observer; guide: Guide; ask: (q: string) => void; centre: (name: string) => void; tz: string };

const LY_PER_PC = 3.261563777;
const r1 = (n: number) => Math.round(n * 10) / 10;
const time = (d: Date | null, tz: string) => (d ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }) : "—");
const SOURCE_LABEL: Record<Source, string> = { on_device: "On-device", in_cloud: "Cloud", rules: "" };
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

type Card = { kicker: string; title: string; subtitle?: string; stats: [string, string][]; facts: Record<string, unknown>; centre?: string; askAbout: string };

/** Builds a card's content (shown immediately) and the facts the AI will describe. */
export function cardFor(t: AnnotationTarget, ctx: CardContext): Card | null {
  const obs = ctx.observer(), now = new Date(), tz = ctx.tz;
  const where = (alt: number, az: number) => (alt > 0 ? `${r1(alt)}° above ${compass(az)}` : `below the horizon (${compass(az)})`);

  if (t.kind === "candidate" && (SOLAR_SYSTEM as readonly string[]).includes(t.cand.name)) {
    const b = t.cand.name as SolarSystemBody;
    const p = position(b, now, obs), rs = riseSet(b, now, obs), ref = PLANET[b];
    const kind = b === "Sun" ? "Star" : b === "Moon" ? "Moon" : "Planet";
    const stats: [string, string][] = [
      ["Now", where(p.altApparent, p.az)],
      ["Brightness", `magnitude ${r1(p.mag)}`],
      ["Distance", p.distanceKm > 1e7 ? `${r1(p.distanceKm / 149597870.7)} AU` : `${Math.round(p.distanceKm).toLocaleString("en-US")} km`],
      ["Light takes", p.lightTimeS < 120 ? `${r1(p.lightTimeS)} s` : `${r1(p.lightTimeS / 60)} min`],
      ["Rises · sets", `${time(rs.rise, tz)} · ${time(rs.set, tz)}`],
      ...(b !== "Sun" ? ([["Lit", `${Math.round(p.phase * 100)}%`]] as [string, string][]) : []),
      ...((ref?.stats ?? []).slice(0, 2) as [string, string][]),
    ];
    return { kicker: kind, title: b, stats, centre: b, askAbout: `Tell me about ${b}`, facts: { object: b, kind, now: stats[0][1], magnitude: r1(p.mag), distance: stats[2][1], reference: ref } };
  }

  if (t.kind === "candidate" && t.cand.kind === "star") {
    const i = t.cand.index, named = ctx.data.meta.named[String(i)];
    const x = ctx.data.stars[i * 5], y = ctx.data.stars[i * 5 + 1], z = ctx.data.stars[i * 5 + 2], mag = ctx.data.stars[i * 5 + 3], bv = ctx.data.stars[i * 5 + 4];
    const pc = Math.hypot(x, y, z), ra = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, dec = (Math.asin(z / pc) * 180) / Math.PI;
    const a = altAzOfJ2000(ra, dec, now, obs), rs = riseSetJ2000(ra, dec, now, obs);
    const temp = Math.round(4600 * (1 / (0.92 * bv + 1.7) + 1 / (0.92 * bv + 0.62)) / 100) * 100;
    const ly = pc * LY_PER_PC;
    const stats: [string, string][] = [
      ["Now", where(a.altApparent, a.az)],
      ["Brightness", `magnitude ${r1(mag)}`],
      ["Distance", `${nice(ly)} light-years`],
      ["Its light left in", `${Math.round(new Date().getFullYear() - ly)}`],
      ["Surface", `about ${temp.toLocaleString("en-US")} K (from its colour)`],
      ["Rises · sets", rs.rise || rs.set ? `${time(rs.rise, tz)} · ${time(rs.set, tz)}` : a.altApparent > 0 ? "never sets here" : "never rises here"],
    ];
    const con = named?.con ? LATIN[named.con] ?? named.con : "";
    return { kicker: `Star${con ? ` · ${con}` : ""}`, title: t.cand.name, subtitle: named?.bf && named.bf !== t.cand.name ? designation(named.bf) : undefined, stats, centre: t.cand.name, askAbout: `Tell me about the star ${t.cand.name}`,
      facts: { object: t.cand.name, kind: "star", constellation: con, magnitude: r1(mag), distance_light_years: Math.round(ly), surface_temperature_K: temp, now: stats[0][1] } };
  }

  if (t.kind === "dso") {
    const o: DsoEntry = t.dso;
    const a = altAzOfJ2000(o.ra, o.dec, now, obs), rs = riseSetJ2000(o.ra, o.dec, now, obs);
    const known = DSOS.find((d) => d.id === o.id || d.id === o.cat.replace(" ", ""));
    const stats: [string, string][] = [
      ["Now", where(a.altApparent, a.az)],
      ...(o.mag !== null ? ([["Brightness", `magnitude ${r1(o.mag)}${o.mag <= 6 ? " · naked eye" : o.mag <= 9 ? " · binoculars" : " · telescope"}`]] as [string, string][]) : []),
      ...(o.size ? ([["Size on the sky", o.size >= 30 ? `${r1(o.size / 60)}°${o.size > 30 ? ` (the Moon is 0.5°)` : ""}` : `${r1(o.size)}′`]] as [string, string][]) : []),
      ...(known ? ([["Distance", `${nice(known.ly)} light-years`]] as [string, string][]) : []),
      ["Catalogue", [o.messier ? `Messier ${o.messier}` : "", o.cat].filter(Boolean).join(" · ")],
      ["Rises · sets", rs.rise || rs.set ? `${time(rs.rise, tz)} · ${time(rs.set, tz)}` : a.altApparent > 0 ? "never sets here" : "never rises here"],
    ];
    const con = LATIN[o.con] ?? o.con;
    return { kicker: `${o.type} · ${con}`, title: o.name || o.id, subtitle: o.name ? o.id : undefined, stats, askAbout: `Tell me about ${o.name || o.id}`,
      facts: { object: o.name || o.id, catalogue: o.id, kind: o.type, constellation: con, magnitude: o.mag, size_arcmin: o.size, ...(known ? { distance_light_years: known.ly, note: known.note } : {}), now: stats[0][1] } };
  }

  if (t.kind === "constellation") {
    const con = ctx.data.cons.cons.find((c) => c.id === t.id);
    const stars = [...new Set(con?.segs ?? [])].map((i) => ({ i, mag: ctx.data.stars[i * 5 + 3], name: ctx.data.meta.named[String(i)]?.n })).sort((a, b) => a.mag - b.mag);
    const brightest = stars.filter((s) => s.name && /^[A-Z][a-z]/.test(s.name)).slice(0, 3).map((s) => s.name!);
    // centre of the figure, for where and when
    let sx = 0, sy = 0, sz = 0;
    for (const s of stars) { const x = ctx.data.stars[s.i * 5], y = ctx.data.stars[s.i * 5 + 1], z = ctx.data.stars[s.i * 5 + 2], d = Math.hypot(x, y, z); sx += x / d; sy += y / d; sz += z / d; }
    const ra = ((Math.atan2(sy, sx) * 180) / Math.PI + 360) % 360, dec = (Math.asin(sz / Math.hypot(sx, sy, sz)) * 180) / Math.PI;
    const a = altAzOfJ2000(ra, dec, now, obs), rs = riseSetJ2000(ra, dec, now, obs);
    const stats: [string, string][] = [
      ["Now", where(a.altApparent, a.az)],
      ["Highest next", rs.transit ? `${time(rs.transit, tz)} · ${Math.round(rs.transitAlt)}° up` : `now · ${Math.round(rs.transitAlt)}° up`],
      ["Brightest stars", brightest.join(", ") || "—"],
      ["Stars in the figure", `${stars.length}`],
    ];
    return { kicker: "Constellation", title: t.name, subtitle: con?.name && con.name !== t.name ? `the ${con.name}` : undefined, stats, askAbout: `Tell me about the constellation ${t.name}`,
      facts: { object: t.name, kind: "constellation", english_name: con?.name, brightest_stars: brightest, now: stats[0][1], highest_next: stats[1][1] } };
  }

  if (t.kind === "cloud") {
    const r = t.report;
    const LAYER = { low: "Low cloud", mid: "Mid-level cloud", high: "High cloud" } as const;
    const outlook = t.clearsAt ? `clearing around ${t.clearsAt}` : t.cloudsAt ? `clouding over around ${t.cloudsAt}` : t.coverNow >= 60 ? "staying cloudy" : "staying mostly clear";
    const stats: [string, string][] = [
      ["Height", r.baseKm > 0 ? `about ${r.baseKm} km` : "at the ground"],
      ["Cover here", `${Math.round(r.cover)}%`],
      ["Moving", `toward ${r.movingTo} at ${r.speedKmh} km/h`],
      ["May bring", r.brings],
      ["Your sky", `${t.coverNow}% covered now, ${outlook}`],
      ["Forecast", `${t.source.split(" (")[0]} · ${new Date(t.forecastAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz })}`],
    ];
    return { kicker: `${LAYER[r.layer]} · forecast`, title: r.type, stats, askAbout: `Will the ${r.type.toLowerCase()} spoil tonight's stargazing?`,
      facts: { object: r.type, kind: "cloud", height_km: r.baseKm, cover_percent: Math.round(r.cover), moving_toward: r.movingTo, speed_kmh: r.speedKmh, may_bring: r.brings, sky_cover_now_percent: t.coverNow, outlook } };
  }

  if (t.kind === "candidate") {
    return { kicker: t.cand.kind === "satellite" ? "Satellite" : t.cand.kind, title: t.cand.name, subtitle: t.cand.sub, stats: [], centre: t.cand.name, askAbout: `Tell me about ${t.cand.name}`, facts: { object: t.cand.name, kind: t.cand.kind } };
  }
  return null;
}

/** Shows the card in the dock, then streams the AI description into it. */
export function showCard(t: AnnotationTarget, ctx: CardContext) {
  const c = cardFor(t, ctx);
  if (!c) return;
  const el = document.createElement("section");
  el.className = "card obj";
  el.innerHTML = `
    <button class="x" aria-label="Close">×</button>
    <div class="kicker"></div>
    <h2></h2>
    <div class="sub"></div>
    <dl class="stats"></dl>
    <p class="desc"><span class="caret"></span></p>
    <div class="desc-src"></div>
    <div class="actions"></div>`;
  el.querySelector(".kicker")!.textContent = c.kicker;
  el.querySelector("h2")!.textContent = c.title;
  const sub = el.querySelector<HTMLElement>(".sub")!;
  if (c.subtitle) sub.textContent = c.subtitle; else sub.remove();
  const dl = el.querySelector(".stats")!;
  for (const [k, v] of c.stats) { const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; dl.append(dt, dd); }
  const actions = el.querySelector(".actions")!;
  const btn = (label: string, fn: () => void) => { const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.onclick = fn; actions.append(b); };
  btn("Ask about it", () => ctx.ask(c.askAbout));
  if (c.centre) btn("Centre it", () => ctx.centre(c.centre!));
  el.querySelector<HTMLButtonElement>(".x")!.onclick = () => el.remove();
  document.getElementById("cards")!.replaceChildren(el);
  const desc = el.querySelector<HTMLElement>(".desc")!, src = el.querySelector<HTMLElement>(".desc-src")!;
  ctx.guide.describe(c.facts, (soFar) => { desc.textContent = soFar; }).then((r) => {
    if (!el.isConnected) return;
    if (r.text) { desc.textContent = r.text; src.textContent = `Written ${SOURCE_LABEL[r.step.source] ? SOURCE_LABEL[r.step.source].toLowerCase() + " " : ""}from the data above · ${r.step.ms < 1000 ? r.step.ms + " ms" : (r.step.ms / 1000).toFixed(1) + " s"}`; }
    else { desc.remove(); src.remove(); }
  });
}
