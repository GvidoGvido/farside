// Offline: Farside works with no connection once a place is saved.
//  · The app itself (code, star and planet data, textures) is kept by a service worker (public/sw.js) after the
//    first visit of a built version. The narrated voice stays online-only.
//  · "Save this place" downloads everything the free world needs around a point into the browser's Cache Storage,
//    under the exact URLs the app asks for, so the service worker serves them when there is no network:
//    terrain out to 160 km (the mountain skyline), OpenStreetMap buildings within a few km, wider vector tiles for
//    peaks and place names, a 7-day forecast and the tile index. Google's 3D tiles are never saved (their terms
//    don't allow it); offline, the free world shows everywhere.
//  · With no connection the app starts at your GPS fix if there is one, else at the place you saved last.
import { getForecast, type Forecast } from "../engine/weather";
import { BUILD_KM, BUILD_Z, OFM_INDEX, ofmTemplate, terrainTileUrls, vectorTileUrls } from "../universe/osm-world";
import { NEAR_PEAKS_KM, NEAR_PEAKS_Z, PEAKS_KM, PEAKS_Z } from "../universe/landmarks";

export const PLACES_CACHE = "farside-places-v1";
const REGISTRY = "fs-saved-places";
const forecastKey = (id: string) => `https://farside.invalid/forecast/${id}`;

export type SavedPlace = { id: string; label: string; lat: number; lon: number; savedAt: string; bytes: number; files: number; urls: string[] };

export function savedPlaces(): SavedPlace[] {
  try { const v = JSON.parse(localStorage.getItem(REGISTRY) || "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}
function writeRegistry(list: SavedPlace[]) { try { localStorage.setItem(REGISTRY, JSON.stringify(list)); } catch { /* full or blocked */ } }

const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180, x = (b.lon - a.lon) * r * Math.cos(((a.lat + b.lat) / 2) * r), y = (b.lat - a.lat) * r;
  return Math.hypot(x, y) * 6371;
};
/** The saved place covering a point (within the saved buildings radius), or null. */
export function savedAt(lat: number, lon: number, withinKm = BUILD_KM): SavedPlace | null {
  let best: SavedPlace | null = null, bd = Infinity;
  for (const p of savedPlaces()) { const d = km(p, { lat, lon }); if (d < bd) { bd = d; best = p; } }
  return best && bd <= withinKm ? best : null;
}
/** The most recently saved place. */
export function lastSaved(): SavedPlace | null {
  const l = savedPlaces(); return l.length ? l.reduce((a, b) => (a.savedAt > b.savedAt ? a : b)) : null;
}

/** The forecast saved with the nearest saved place within 30 km (for when the live one can't be fetched). */
export async function savedForecastNear(lat: number, lon: number): Promise<Forecast | null> {
  const p = savedAt(lat, lon, 30); if (!p || !("caches" in self)) return null;
  const r = await (await caches.open(PLACES_CACHE)).match(forecastKey(p.id));
  return r ? ((await r.json()) as Forecast) : null;
}

export type SaveProgress = { done: number; total: number; bytes: number };

/** Downloads everything for offline use around a point. Resolves with the saved place. */
export async function savePlace(lat: number, lon: number, label: string, onProgress?: (p: SaveProgress) => void): Promise<SavedPlace> {
  if (!("caches" in self)) throw new Error("This browser can't store data for offline use.");
  const tpl = await ofmTemplate();
  if (!tpl) throw new Error("Can't reach the map server right now; try again with a connection.");
  const urls = [
    OFM_INDEX,
    ...terrainTileUrls(lat, lon),
    ...vectorTileUrls(tpl, lat, lon, BUILD_KM * 1000, BUILD_Z),
    ...vectorTileUrls(tpl, lat, lon, PEAKS_KM * 1000, PEAKS_Z),
    ...vectorTileUrls(tpl, lat, lon, NEAR_PEAKS_KM * 1000, NEAR_PEAKS_Z),
  ];
  const unique = [...new Set(urls)];
  const cache = await caches.open(PLACES_CACHE);
  const p: SaveProgress = { done: 0, total: unique.length + 1, bytes: 0 };
  let next = 0, failed = 0;
  const worker = async () => {
    while (next < unique.length) {
      const u = unique[next++];
      try {
        const r = await fetch(u, { mode: "cors" });
        if (r.ok) { const b = await r.clone().arrayBuffer(); p.bytes += b.byteLength; await cache.put(u, r); } else failed++;
      } catch { failed++; }
      p.done++; onProgress?.({ ...p });
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  if (failed > unique.length * 0.1) throw new Error(`${failed} of ${unique.length} map files failed; try again with a better connection.`);
  const id = `${lat.toFixed(3)},${lon.toFixed(3)}`;
  // a week of weather, so the clouds and the AI's "will it be clear?" still work out there
  const f = await getForecast(lat, lon, { hours: 168, noCache: true });
  if (f) { const body = JSON.stringify(f); p.bytes += body.length; await cache.put(forecastKey(id), new Response(body, { headers: { "content-type": "application/json" } })); }
  p.done++; onProgress?.({ ...p });
  const place: SavedPlace = { id, label, lat, lon, savedAt: new Date().toISOString(), bytes: p.bytes, files: unique.length, urls: unique };
  writeRegistry([...savedPlaces().filter((x) => x.id !== id), place]);
  // ask the browser to keep this data even when space runs low
  try { await navigator.storage?.persist?.(); } catch { /* not offered */ }
  return place;
}

/** Removes a saved place; files still used by another saved place stay. */
export async function removePlace(id: string) {
  const list = savedPlaces(), gone = list.find((p) => p.id === id); if (!gone) return;
  const rest = list.filter((p) => p.id !== id), keep = new Set(rest.flatMap((p) => p.urls));
  if ("caches" in self) {
    const cache = await caches.open(PLACES_CACHE);
    await Promise.all(gone.urls.filter((u) => !keep.has(u)).map((u) => cache.delete(u)));
    await cache.delete(forecastKey(id));
  }
  writeRegistry(rest);
}

export const fmtMB = (b: number) => (b < 1e6 ? `${Math.max(1, Math.round(b / 1e3))} kB` : `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0)} MB`);

/** Registers the service worker that keeps the app usable offline (built versions only; dev serves live modules). */
export function registerOffline() {
  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  addEventListener("load", () => { navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn("[farside] offline support unavailable:", e)); });
}

// ---------------------------------------------------------------- the save, and the two places it shows
// The Layers button and the "Offline" pill in the top bar save the same way and show the same state: one save at a time,
// with its progress, and a note when it's done, so it's plain that the place now works with no signal.
let saving: { pct: number } | null = null;
const changed = () => dispatchEvent(new CustomEvent("farside:offline"));
const cleanLabel = (l: string) => l.replace(/\s*\((GPS|from your timezone|approx\., from your network|saved, offline)\)$/, "");

let noteTimer = 0;
/** A short note under the mode switch (the same place the guide's own toasts show). */
export function notify(text: string, sub = "", ms = 6000) {
  let el = document.getElementById("toast-note");
  if (!el) { el = document.createElement("div"); el.id = "toast-note"; el.setAttribute("aria-live", "polite"); el.innerHTML = "<b></b><span></span>"; document.body.append(el); }
  el.querySelector("b")!.textContent = text; el.querySelector("span")!.textContent = sub;
  el.classList.add("on"); clearTimeout(noteTimer);
  noteTimer = window.setTimeout(() => el!.classList.remove("on"), ms);
}

/** Saves the place for offline use, with the progress shown wherever it's asked for. */
export async function saveHere(here: { lat: number; lon: number; label: string }, auto = false): Promise<SavedPlace | null> {
  if (saving) return null;
  if (!navigator.onLine) { if (!auto) notify("Needs a connection to save", "Save a place while you have signal; it then works with none."); return null; }
  saving = { pct: 0 }; changed();
  try {
    const p = await savePlace(here.lat, here.lon, cleanLabel(here.label), (q) => { if (saving) { saving.pct = Math.round((q.done / q.total) * 100); changed(); } });
    saving = null; changed();
    if (auto) notify(`Your area is saved for offline use`, `Farside works around ${p.label} with no signal · ${fmtMB(p.bytes)}`);
    else notify(`Saved for offline: ${p.label}`, `The ground, streets, names, routes and a week of weather now work here with no signal · ${fmtMB(p.bytes)}`);
    return p;
  } catch (e) {
    saving = null; changed();
    if (!auto) notify("Couldn't save this place", (e as Error).message);
    throw e;
  }
}

/** The "Save for offline" button in Layers: shows whether the current place is saved, saves it, or removes it. */
export function wireSaveButton(b: HTMLButtonElement, place: () => { lat: number; lon: number; label: string }) {
  const small = b.querySelector("small")!, title = b.querySelector("span")!;
  const show = () => {
    if (saving) { title.textContent = "Saving…"; small.textContent = `${saving.pct}%`; return; }
    const { lat, lon } = place(), s = savedAt(lat, lon);
    b.classList.toggle("on", !!s);
    title.textContent = s ? "Saved for offline" : "Save for offline";
    small.textContent = s ? `${fmtMB(s.bytes)} · ${new Date(s.savedAt).toLocaleDateString()} · tap to remove` : navigator.onLine ? "this place then works with no signal" : "needs a connection to save";
  };
  b.onclick = async () => {
    if (saving) return;
    const here = place(), s = savedAt(here.lat, here.lon);
    if (s) { if (confirm(`Remove the offline data for ${s.label}?`)) { await removePlace(s.id); changed(); } return; }
    await saveHere(here).catch(() => {});
  };
  show();
  addEventListener("farside:offline", show); addEventListener("online", show); addEventListener("offline", show);
  return show;
}

/**
 * The pill in the top bar: "Save offline" until the place is saved, then "Offline ready". Always in sight, so the
 * offline side of Farside isn't hidden in a menu.
 */
export function wireOfflinePill(b: HTMLButtonElement, place: () => { lat: number; lon: number; label: string }) {
  const t = b.querySelector<HTMLElement>(".off-t")!;
  const show = () => {
    const { lat, lon } = place(), s = savedAt(lat, lon);
    b.classList.toggle("device", !!s); b.classList.toggle("busy", !!saving);
    if (saving) { t.textContent = `Saving offline ${saving.pct}%`; b.title = "Saving this place for use with no signal"; return; }
    if (s) { t.textContent = navigator.onLine ? "Offline ready" : "Offline · saved"; b.title = `${s.label} is saved for offline use (${fmtMB(s.bytes)})`; }
    else { t.textContent = navigator.onLine ? "Save offline" : "Offline · not saved"; b.title = "Save this place: the ground, streets, names, routes and weather then work with no signal"; }
  };
  b.onclick = async () => {
    if (saving) return;
    const here = place(), s = savedAt(here.lat, here.lon);
    if (s) { notify(`Saved for offline: ${s.label}`, `Works here with no signal · ${fmtMB(s.bytes)} · saved ${new Date(s.savedAt).toLocaleDateString()} · remove it in Layers`); return; }
    await saveHere(here).catch(() => {});
  };
  show();
  addEventListener("farside:offline", show); addEventListener("online", show); addEventListener("offline", show);
  setInterval(show, 4000); // (the place changes when you travel)
  return show;
}

/**
 * Your own area, kept for offline use without asking (about 10 MB, once): out of signal, in the mountains, Farside still
 * opens on your surroundings rather than an empty plain. Only on a connection that isn't metered or slow, and only where
 * nothing is saved yet. A note says when it's done.
 */
export function keepHome(here: { lat: number; lon: number; label: string; source?: string }) {
  if (!navigator.onLine || !import.meta.env.PROD || here.source === "travel") return;
  const c = (navigator as unknown as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (c?.saveData || (c?.effectiveType && c.effectiveType !== "4g")) return;
  if (savedAt(here.lat, here.lon)) return;
  setTimeout(() => {
    if (!navigator.onLine || savedAt(here.lat, here.lon)) return;
    saveHere(here, true).catch((e) => console.info("[farside] couldn't keep your area for offline use:", e?.message ?? e));
  }, 30000); // after you have arrived and the view has loaded
}
