// Weather for the sky above you: hourly cloud layers from Open-Meteo (free, no key) for 25 points around the observer
// (8 directions × 8, 25 and 60 km, plus overhead), so clouds can be drawn where they really are. Cloud heights come
// from the model's pressure levels and the dew point; the cloud type and what it may bring are classified from the
// layers, CAPE, precipitation and visibility. The last forecast is cached, so the sky keeps its clouds offline.

export const RINGS_KM = [0, 8, 25, 60] as const;
export const BEARINGS = [0, 45, 90, 135, 180, 225, 270, 315] as const;
const HOURLY = [
  "cloud_cover_low", "cloud_cover_mid", "cloud_cover_high", "precipitation_probability", "precipitation", "weather_code",
  "cape", "visibility", "temperature_2m", "dew_point_2m", "wind_speed_850hPa", "wind_direction_850hPa",
  "wind_speed_500hPa", "wind_direction_500hPa", "geopotential_height_700hPa", "geopotential_height_300hPa", "snow_depth",
] as const;

export type Point = { bearing: number; km: number; lat: number; lon: number };
export type Hour = {
  time: string; // local ISO (timezone auto)
  low: number; mid: number; high: number; // cover, %
  precipProb: number; precip: number; code: number; cape: number; visibilityM: number;
  t: number; td: number;
  wind850: { kmh: number; from: number }; wind500: { kmh: number; from: number };
  z700: number; z300: number; // m
  snowDepth?: number; // m
};
export type Forecast = { fetched: string; source: string; points: Point[]; hours: Hour[][]; timezone: string };

/** A point `km` away from (lat, lon) along `bearing` degrees (spherical Earth). */
export function offset(lat: number, lon: number, bearing: number, km: number): { lat: number; lon: number } {
  const R = 6371, d = km / R, b = (bearing * Math.PI) / 180, p1 = (lat * Math.PI) / 180, l1 = (lon * Math.PI) / 180;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(b));
  const l2 = l1 + Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return { lat: (p2 * 180) / Math.PI, lon: ((((l2 * 180) / Math.PI) + 540) % 360) - 180 };
}

export function gridPoints(lat: number, lon: number): Point[] {
  const pts: Point[] = [{ bearing: 0, km: 0, lat, lon }];
  for (const km of RINGS_KM.slice(1)) for (const bearing of BEARINGS) pts.push({ bearing, km, ...offset(lat, lon, bearing, km) });
  return pts;
}

const CACHE = "farside-weather-v2";

/** Fetches (or reuses a cached) forecast. Falls back to the cache when offline; null if there is neither. */
export async function getForecast(lat: number, lon: number, opts: { maxAgeMin?: number; fetchFn?: typeof fetch; hours?: number; noCache?: boolean; fallback?: () => Promise<Forecast | null> } = {}): Promise<Forecast | null> {
  const maxAge = (opts.maxAgeMin ?? 30) * 60000;
  let cached: Forecast | null = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE) || "null"); } catch { /* none */ }
  const near = cached && Math.abs(cached.points[0].lat - lat) < 0.05 && Math.abs(cached.points[0].lon - lon) < 0.05;
  if (!opts.noCache && cached && near && Date.now() - Date.parse(cached.fetched) < maxAge) return cached;
  const points = gridPoints(lat, lon);
  const q = new URLSearchParams({
    latitude: points.map((p) => p.lat.toFixed(4)).join(","),
    longitude: points.map((p) => p.lon.toFixed(4)).join(","),
    hourly: HOURLY.join(","), forecast_hours: String(opts.hours ?? 48), past_hours: "1", timezone: "auto",
  });
  try {
    const r = await (opts.fetchFn ?? fetch)(`https://api.open-meteo.com/v1/forecast?${q}`);
    if (!r.ok) throw new Error(`Open-Meteo ${r.status}`);
    const json = await r.json();
    const list = Array.isArray(json) ? json : [json];
    const f: Forecast = { fetched: new Date().toISOString(), source: "Open-Meteo (ECMWF, DWD ICON and others)", points, hours: list.map(toHours), timezone: list[0].timezone };
    if (!opts.noCache) try { localStorage.setItem(CACHE, JSON.stringify(f)); } catch { /* full or blocked */ }
    return f;
  } catch {
    // offline: the last forecast here, else one saved with the place (days ahead), else nothing
    if (cached && near) return cached;
    return opts.fallback ? opts.fallback().catch(() => null) : null;
  }
}

function toHours(j: { hourly: Record<string, (number | string | null)[]> }): Hour[] {
  const h = j.hourly, n = (k: string, i: number) => Number(h[k]?.[i] ?? 0) || 0;
  return (h.time as string[]).map((time, i) => ({
    time, low: n("cloud_cover_low", i), mid: n("cloud_cover_mid", i), high: n("cloud_cover_high", i),
    precipProb: n("precipitation_probability", i), precip: n("precipitation", i), code: n("weather_code", i), cape: n("cape", i),
    visibilityM: n("visibility", i) || 50000, t: n("temperature_2m", i), td: n("dew_point_2m", i),
    wind850: { kmh: n("wind_speed_850hPa", i), from: n("wind_direction_850hPa", i) },
    wind500: { kmh: n("wind_speed_500hPa", i), from: n("wind_direction_500hPa", i) },
    z700: n("geopotential_height_700hPa", i) || 3000, z300: n("geopotential_height_300hPa", i) || 9100,
    snowDepth: n("snow_depth", i),
  }));
}

/** Index of the forecast hour at (or just before) `date`, and how far into it we are (0..1). */
export function hourAt(f: Forecast, date: Date): { i: number; k: number } {
  const times = f.hours[0].map((h) => Date.parse(h.time + (f.timezone === "GMT" ? "Z" : "")));
  // Open-Meteo gives local wall-clock times with timezone=auto; compare in the same frame
  const local = localWallClock(date, f.timezone);
  let i = 0;
  while (i + 1 < times.length && times[i + 1] <= local) i++;
  const k = i + 1 < times.length ? Math.min(1, Math.max(0, (local - times[i]) / (times[i + 1] - times[i]))) : 0;
  return { i, k };
}
/** Wall-clock time in a timezone, as if it were UTC (to compare with Open-Meteo's local timestamps). */
export function localWallClock(date: Date, tz: string): number {
  const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).formatToParts(date);
  const g = (t: string) => Number(p.find((x) => x.type === t)?.value);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute"), g("second"));
}

// ---------------------------------------------------------------- cloud types
export type Layer = "low" | "mid" | "high";
export type CloudReport = {
  layer: Layer; type: string; latin: string; baseKm: number; cover: number;
  movingTo: string; speedKmh: number; brings: string;
};
const compass8 = (deg: number) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round((((deg % 360) + 360) % 360) / 45) % 8];

/** Cloud base of low cloud from the temperature–dew point spread (lifted condensation level, ~125 m per °C). */
export const lowBaseKm = (h: Hour) => Math.max(0.15, Math.min(2.5, (125 * Math.max(0, h.t - h.td)) / 1000 + 0.2));

/** What kind of cloud each layer most likely is, its height, motion, and what it may bring. */
export function classify(h: Hour): CloudReport[] {
  const out: CloudReport[] = [];
  const drift = (w: { kmh: number; from: number }) => ({ movingTo: compass8(w.from + 180), speedKmh: Math.round(w.kmh) });
  const wet = h.precipProb >= 50 || h.precip >= 0.2;
  const storm = h.code >= 95 || h.cape >= 1000;
  const fog = h.visibilityM < 1000 || h.code === 45 || h.code === 48;
  if (fog) out.push({ layer: "low", type: "Fog", latin: "Fog", baseKm: 0, cover: 100, ...drift(h.wind850), brings: "Visibility under a kilometre; the sky is hidden until it lifts." });
  if (h.low >= 15 && !fog) {
    const base = lowBaseKm(h);
    const r = storm
      ? { type: "Cumulonimbus", latin: "Cumulonimbus", brings: "Thunderstorms possible: lightning, heavy showers, gusts." }
      : wet && h.low >= 70 ? { type: "Nimbostratus", latin: "Nimbostratus", brings: `Steady rain likely (${h.precipProb}% chance), covering the sky.` }
      : h.low >= 80 ? { type: "Stratus", latin: "Stratus", brings: "A grey, even layer; drizzle at most. Stars hidden." }
      : h.cape >= 100 ? { type: "Cumulus", latin: "Cumulus", brings: "Heaped, fair-weather clouds with gaps; they usually fade after sunset." }
      : { type: "Stratocumulus", latin: "Stratocumulus", brings: "Lumpy low clouds with breaks between them; dry." };
    out.push({ layer: "low", ...r, baseKm: Math.round(base * 10) / 10, cover: h.low, ...drift(h.wind850) });
  }
  if (h.mid >= 15) {
    const r = wet && h.mid >= 70
      ? { type: "Altostratus", latin: "Altostratus", brings: "A thickening grey veil: rain often follows within hours." }
      : h.mid >= 70 ? { type: "Altostratus", latin: "Altostratus", brings: "A grey-blue veil; the Moon shows as if through frosted glass." }
      : { type: "Altocumulus", latin: "Altocumulus", brings: "Rippled patches; stars between them. Fine for now." };
    out.push({ layer: "mid", ...r, baseKm: Math.round((h.z700 / 1000) * 10) / 10, cover: h.mid, ...drift(h.wind500) });
  }
  if (h.high >= 15) {
    const r = h.high >= 70
      ? { type: "Cirrostratus", latin: "Cirrostratus", brings: "A thin milky sheet: halos around the Moon, and often weather within a day." }
      : { type: "Cirrus", latin: "Cirrus", brings: "Thin ice wisps; bright stars still shine through." };
    out.push({ layer: "high", ...r, baseKm: Math.round((h.z300 / 1000) * 10) / 10, cover: h.high, ...drift(h.wind500) });
  }
  return out;
}

/** Total sky obscured, combining layers as overlapping random sheets. */
export const totalCover = (h: Hour) => Math.round(100 * (1 - (1 - h.low / 100) * (1 - h.mid / 100) * (1 - (h.high / 100) * 0.6)));

/** When the sky clears (total < 30%) or clouds over (≥ 60%) next, from the overhead forecast. */
export function trend(f: Forecast, date: Date): { now: number; clearsAt: string | null; cloudsAt: string | null; hours: { time: string; cover: number }[] } {
  const { i } = hourAt(f, date);
  const series = f.hours[0].slice(i, i + 24).map((h) => ({ time: h.time.slice(11, 16), cover: totalCover(h) }));
  const now = series[0]?.cover ?? 0;
  const clearsAt = now >= 30 ? series.find((s) => s.cover < 30)?.time ?? null : null;
  const cloudsAt = now < 60 ? series.find((s) => s.cover >= 60)?.time ?? null : null;
  return { now, clearsAt, cloudsAt, hours: series };
}
