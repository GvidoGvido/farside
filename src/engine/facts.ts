// Turns an action into the facts an answer may use. The AI words these; it never invents numbers.
// Facts are plain data with units in the field names, so they read the same to a person, a model and a test.
import type { Action } from "../ai/action";
import { PLANET } from "./reference";
import {
  compass, darkness, nakedEyeLimit, nextSunAltitude, position, riseSet, separation, SOLAR_SYSTEM,
  type Observer, type Position, type SolarSystemBody,
} from "./sky";

export type Facts = Record<string, unknown> & { sources: string[] };

const round = (n: number, d = 1) => Math.round(n * 10 ** d) / 10 ** d;
const fmtTime = (d: Date | null, tz: string) =>
  d ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: tz }) : null;
const AU = 149597870.7;

function describe(p: Position) {
  return {
    name: p.body,
    altitude_deg: round(p.altApparent),
    direction: compass(p.az),
    azimuth_deg: round(p.az),
    above_horizon: p.altApparent > 0,
    magnitude: round(p.mag),
    distance_km: Math.round(p.distanceKm),
    distance_au: round(p.distanceKm / AU, 3),
    light_travel_time_min: round(p.lightTimeS / 60, 1),
    ...(p.body !== "Sun" ? { lit_fraction: round(p.phase, 2) } : {}),
  };
}

/** The moment a question is about: now, tonight (the next time it is properly dark) or tomorrow night. */
export function momentFor(when: Action["when"], now: Date, observer: Observer): Date {
  if (when === "now") return now;
  const base = when === "tomorrow" ? new Date(now.getTime() + 86400000) : now;
  const { state } = darkness(base, observer);
  if (when === "tonight" && state === "dark") return now;
  return nextSunAltitude(-12, -1, base, observer) ?? base; // end of nautical twilight: dark enough for planets and bright stars
}

export function factsFor(action: Action, now: Date, observer: Observer, tz: string): Facts {
  const at = momentFor(action.when, now, observer);
  const sky = darkness(at, observer);
  const limit = nakedEyeLimit(sky.state);
  const all = SOLAR_SYSTEM.map((b) => position(b, at, observer));
  const visible = all.filter((p) => p.body !== "Sun" && p.altApparent > 2 && p.mag <= limit);
  const base: Facts = {
    time: fmtTime(at, tz),
    sky: sky.state,
    sun_altitude_deg: round(sky.sunAlt),
    sources: ["Sky engine (Astronomy Engine), positions checked against NASA JPL Horizons to within 15″", "Reference facts: NASA fact sheets, ESA, IAU"],
  };
  const byName = (b: string) => all.find((p) => p.body === b);
  const target = action.target !== "none" ? byName(action.target) : undefined;

  switch (action.intent) {
    case "where":
    case "explain":
    case "travel": {
      if (!target) return { ...base, note: "No specific body recognised." };
      const rs = riseSet(target.body, at, observer);
      const easy = target.altApparent > 2 && target.mag <= limit;
      return {
        ...base,
        body: describe(target),
        visible_to_naked_eye_now: easy,
        why_not:
          target.altApparent <= 0 ? "below the horizon" : target.altApparent <= 2 ? "too close to the horizon" : !easy ? `the sky is too bright (${sky.state})` : null,
        next_rise: fmtTime(rs.rise, tz),
        next_set: fmtTime(rs.set, tz),
        highest_at: fmtTime(rs.transit, tz),
        highest_altitude_deg: rs.transitAlt === null ? null : round(rs.transitAlt),
        ...(PLANET[target.body] ? { reference: { stats: Object.fromEntries(PLANET[target.body].stats), facts: PLANET[target.body].facts } } : {}),
      };
    }
    case "rise_set": {
      if (!target) return { ...base, note: "No specific body recognised." };
      const rs = riseSet(target.body, at, observer);
      return { ...base, body: target.body, next_rise: fmtTime(rs.rise, tz), next_set: fmtTime(rs.set, tz), highest_at: fmtTime(rs.transit, tz), highest_altitude_deg: rs.transitAlt === null ? null : round(rs.transitAlt) };
    }
    case "identify": {
      const ref = action.near !== "none" ? byName(action.near) : undefined;
      let candidates = visible;
      if (ref) candidates = candidates.filter((p) => p.body !== ref.body).sort((a, b) => separation(a, ref) - separation(b, ref));
      else if (action.direction !== "none" && action.direction !== "overhead") candidates = candidates.filter((p) => compass(p.az) === action.direction || compass(p.az).includes(action.direction));
      else if (action.direction === "overhead") candidates = candidates.filter((p) => p.altApparent > 60);
      candidates = candidates.slice().sort((a, b) => (ref ? separation(a, ref) - separation(b, ref) : a.mag - b.mag)).slice(0, 3);
      return {
        ...base,
        looking: ref ? `near the ${ref.body}` : action.direction !== "none" ? `toward ${action.direction}` : "anywhere",
        ...(ref ? { reference: describe(ref) } : {}),
        candidates: candidates.map((p) => ({ ...describe(p), ...(ref ? { degrees_from_reference: round(separation(p, ref)) } : {}) })),
        note: "Bright stars are not in this list yet; only Solar System bodies.",
      };
    }
    case "brightest":
    case "tonight": {
      return {
        ...base,
        visible_now: visible.slice().sort((a, b) => a.mag - b.mag).map(describe),
        below_horizon_or_too_faint: all.filter((p) => p.body !== "Sun" && !visible.includes(p)).map((p) => p.body),
      };
    }
    default:
      return { ...base, ...(target ? { body: describe(target) } : {}) };
  }
}

export type { SolarSystemBody };

/**
 * A compact picture of the whole Solar System sky at one moment: enough for a model to answer most questions
 * in a single pass (used on the cloud path, where every round trip costs seconds).
 */
export function skySnapshot(now: Date, observer: Observer, tz: string) {
  const sky = darkness(now, observer);
  const limit = nakedEyeLimit(sky.state);
  return {
    time: fmtTime(now, tz),
    sky: sky.state,
    bodies: SOLAR_SYSTEM.filter((b) => b !== "Sun").map((b) => {
      const p = position(b, now, observer);
      const rs = riseSet(b, now, observer);
      return {
        name: b, altitude_deg: round(p.altApparent), direction: compass(p.az), magnitude: round(p.mag),
        visible: p.altApparent > 2 && p.mag <= limit, rises: fmtTime(rs.rise, tz), sets: fmtTime(rs.set, tz),
      };
    }),
  };
}
