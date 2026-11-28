// What a place on the map is: its Wikipedia article, found by where it is and what it's called. Free, no key.
// The map gives the name, the position and the height; this gives the story (a one-line description, the opening
// of the article, a picture). Online only: offline, the card keeps the map's own facts.

export type WikiPlace = { title: string; description?: string; extract: string; url: string; lang: string; thumb?: string };

/** Article languages to look in: English, the browser's own, and the big European ones (most peaks are local). */
function langs() {
  const own = (navigator.language || "en").slice(0, 2).toLowerCase();
  return [...new Set(["en", own, "de", "fr", "it", "es", "nl", "pl"])];
}

const fold = (s: string) => s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s*\(.*?\)\s*/g, " ").replace(/[^a-z0-9]+/g, " ").trim();
/** An article title names the same thing ("Hafelekarspitze", "Monte Mario (Rome)", "Santa Maria (Venezia)"). */
export function sameName(name: string, title: string) {
  const a = fold(name), b = fold(title);
  if (!a || !b) return false;
  return a === b || (b.startsWith(a) && a.length >= 5) || (a.startsWith(b) && b.length >= 5);
}

const cache = new Map<string, Promise<WikiPlace | null>>();

async function lookIn(lang: string, name: string, lat: number, lon: number, radiusM: number, signal?: AbortSignal): Promise<WikiPlace | null> {
  const api = `https://${lang}.wikipedia.org/w/api.php?origin=*&format=json`;
  const geo = await (await fetch(`${api}&action=query&list=geosearch&gscoord=${lat.toFixed(5)}|${lon.toFixed(5)}&gsradius=${Math.round(radiusM)}&gslimit=30`, { signal })).json();
  const hit = (geo?.query?.geosearch ?? []).find((g: { title: string }) => sameName(name, g.title));
  if (!hit) return null;
  const s = await (await fetch(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(hit.title.replace(/ /g, "_"))}`, { signal })).json();
  if (!s?.extract) return null;
  return { title: s.title, description: s.description, extract: s.extract, url: s.content_urls?.desktop?.page ?? `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(hit.title)}`, lang, thumb: s.thumbnail?.source };
}

/** The Wikipedia article for a named place near a point (towns get a wider search radius), or null. */
export function wikiFor(name: string, lat: number, lon: number, big = false): Promise<WikiPlace | null> {
  const key = `${name}@${lat.toFixed(3)},${lon.toFixed(3)}`;
  let p = cache.get(key);
  if (!p) {
    p = (async () => {
      if (!navigator.onLine) return null;
      const r = big ? 10000 : 1500;
      const found = await Promise.all(langs().map((l) => lookIn(l, name, lat, lon, r).catch(() => null)));
      return found.find(Boolean) ?? null; // in language order: English first, then the browser's, then local ones
    })();
    cache.set(key, p);
    p.then((v) => { if (!v) cache.delete(key); });
  }
  return p;
}

/** The first sentence or two of an article, short enough for a branch. */
export function lead(extract: string, max = 170) {
  // sentences end at . ! ? followed by a space and a capital (not inside "829.8 m" or "St. Peter's"... mostly)
  const parts = extract.replace(/\s+/g, " ").trim().split(/(?<=[.!?])\s+(?=[A-Z"“‘(\d])/).map((p) => p + " ");
  let out = "";
  for (const s of parts) { if ((out + s).length > max && out) break; out += s; }
  return out.trim().length > max + 60 ? `${out.slice(0, max).replace(/\s+\S*$/, "")}…` : out.trim();
}
