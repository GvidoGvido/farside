// Farside's sky engine: where things are for an observer, and how bright they look.
// Built on Astronomy Engine (VSOP87 / ELP-based, checked against JPL Horizons in test/engine.test.ts).
// Everything here is pure and synchronous, works for any date and needs no network.
import * as A from "astronomy-engine";

export type Observer = { lat: number; lon: number; elevationM: number };

export const SOLAR_SYSTEM = ["Sun", "Moon", "Mercury", "Venus", "Mars", "Jupiter", "Saturn", "Uranus", "Neptune"] as const;
export type SolarSystemBody = (typeof SOLAR_SYSTEM)[number];

export type Position = {
  body: SolarSystemBody;
  /** Degrees above the horizon, geometric (no atmospheric refraction). */
  alt: number;
  /** Degrees above the horizon as seen through the atmosphere (standard refraction). Use this for "is it up?". */
  altApparent: number;
  /** Degrees from true north, clockwise (90 = east). */
  az: number;
  /** Apparent visual magnitude: smaller is brighter. */
  mag: number;
  /** Distance from the observer, km. */
  distanceKm: number;
  /** How long its light took to reach us, seconds. */
  lightTimeS: number;
  /** Fraction of the visible disc that is lit, 0..1. */
  phase: number;
};

const AU_KM = A.KM_PER_AU;
const LIGHT_KM_S = 299792.458;

const toObserver = (o: Observer) => new A.Observer(o.lat, o.lon, o.elevationM);

/** Position and brightness of a Solar System body for an observer at a moment in time. */
export function position(body: SolarSystemBody, date: Date, observer: Observer): Position {
  const obs = toObserver(observer);
  // Topocentric, equator of date, corrected for light-time and aberration: what you actually see.
  const eq = A.Equator(body as A.Body, date, obs, true, true);
  const geometric = A.Horizon(date, obs, eq.ra, eq.dec);
  const apparent = A.Horizon(date, obs, eq.ra, eq.dec, "normal");
  const illum = A.Illumination(body as A.Body, date);
  const distanceKm = eq.dist * AU_KM;
  return {
    body,
    alt: geometric.altitude,
    altApparent: apparent.altitude,
    az: geometric.azimuth,
    mag: illum.mag,
    distanceKm,
    lightTimeS: distanceKm / LIGHT_KM_S,
    phase: body === "Sun" ? 1 : illum.phase_fraction,
  };
}

/** Angular distance between two alt/az directions, degrees. */
export function separation(a: { alt: number; az: number }, b: { alt: number; az: number }): number {
  const r = Math.PI / 180;
  const cos = Math.sin(a.alt * r) * Math.sin(b.alt * r) + Math.cos(a.alt * r) * Math.cos(b.alt * r) * Math.cos((a.az - b.az) * r);
  return Math.acos(Math.min(1, Math.max(-1, cos))) / r;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"] as const;
/** Eight-point compass direction for an azimuth. */
export const compass = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8];

export type RiseSet = { rise: Date | null; transit: Date | null; set: Date | null; transitAlt: number | null };
/**
 * Next rise, highest point and set within a day after `date`, as seen through the atmosphere.
 * Null rise/set means it does not cross the horizon in that window (circumpolar or never up).
 */
export function riseSet(body: SolarSystemBody, date: Date, observer: Observer): RiseSet {
  const obs = toObserver(observer);
  const t = A.MakeTime(date);
  const rise = A.SearchRiseSet(body as A.Body, obs, +1, t, 1);
  const set = A.SearchRiseSet(body as A.Body, obs, -1, t, 1);
  const transit = A.SearchHourAngle(body as A.Body, obs, 0, t);
  return {
    rise: rise ? rise.date : null,
    set: set ? set.date : null,
    transit: transit.time.date.getTime() - date.getTime() < 86400000 ? transit.time.date : null,
    transitAlt: transit.hor.altitude,
  };
}

export type Darkness = "day" | "civil twilight" | "nautical twilight" | "astronomical twilight" | "dark";
/** How dark the sky is, from the Sun's altitude (standard twilight limits). */
export function darkness(date: Date, observer: Observer): { state: Darkness; sunAlt: number } {
  // Twilight limits are defined on the Sun's geometric altitude (no refraction).
  const sunAlt = position("Sun", date, observer).alt;
  const state: Darkness = sunAlt > -0.833 ? "day" : sunAlt > -6 ? "civil twilight" : sunAlt > -12 ? "nautical twilight" : sunAlt > -18 ? "astronomical twilight" : "dark";
  return { state, sunAlt };
}

/** Next time the Sun's altitude crosses `alt` going down (+1 = rising, -1 = setting), within `days`. */
export function nextSunAltitude(alt: number, direction: 1 | -1, date: Date, observer: Observer, days = 1): Date | null {
  const r = A.SearchAltitude(A.Body.Sun, toObserver(observer), direction, A.MakeTime(date), days, alt);
  return r ? r.date : null;
}

/**
 * Naked-eye magnitude limit for a body to count as "easy to see" given how dark it is.
 * Rough but honest: in daylight only the Sun, Moon and Venus; in twilight the bright planets; in the dark, all to mag 6.
 */
export function nakedEyeLimit(d: Darkness): number {
  return d === "day" ? -3.5 : d === "civil twilight" ? -1 : d === "nautical twilight" ? 1.5 : d === "astronomical twilight" ? 4.5 : 6;
}
