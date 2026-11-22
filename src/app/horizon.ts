// Where the sky meets the map: each object in the sky named against the real horizon around you, and each place on
// that horizon told what's over it. Jupiter is "over the Hafelekarspitze"; the Moon "rises behind the Patscherkofel
// at 22:10"; the Patscherkofel card says the same thing the other way round. Pure geometry: your landmarks (bearing and
// angle from where you stand) against the Sun, Moon and planets' positions.
import { position, riseSet, type Observer, type SolarSystemBody } from "../engine/sky";
import type { Landmark } from "../universe/landmarks";

/** Smallest difference between two compass bearings, in degrees. */
export const bearingGap = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);

/** Things on your horizon worth naming a direction by: the peaks and towns you can see (a building next door is no skyline). */
function namers(list: Landmark[]) {
  return list.filter((l) => l.visible && l.kind !== "landmark");
}

/** The landmark you would point at to show someone a compass direction (null when nothing stands that way). */
export function landmarkToward(list: Landmark[], az: number, tol = 10): Landmark | null {
  let best: Landmark | null = null, bs = Infinity;
  for (const l of namers(list)) {
    const gap = bearingGap(l.bearing, az); if (gap > tol) continue;
    const s = gap + (l.kind === "peak" ? 0 : l.kind === "place" ? 2 : 4) - Math.min(3, (l.elevation ?? 0) / 1000);
    if (s < bs) { bs = s; best = l; }
  }
  return best;
}

export type HorizonLink = { k: string; v: string; lm?: Landmark; body?: SolarSystemBody };
type Fmt = (d: Date) => string;

/** For a body in the sky: which landmark it's over now (when low enough for that to mean something), and which one it rises or sets behind. */
export function bodyOnHorizon(b: SolarSystemBody, now: Date, obs: Observer, list: Landmark[], fmt: Fmt): HorizonLink[] {
  if (!list.length) return [];
  const out: HorizonLink[] = [];
  const p = position(b, now, obs), rs = riseSet(b, now, obs);
  if (p.altApparent > 0 && p.altApparent < 30) {
    const l = landmarkToward(list, p.az, 12);
    if (l) out.push({ k: "Over", v: l.name, lm: l });
  }
  const at = (d: Date | null, word: string) => {
    if (!d) return;
    const l = landmarkToward(list, position(b, d, obs).az, 8);
    if (l) out.push({ k: `${word} at ${fmt(d)} behind`, v: l.name, lm: l });
  };
  if (p.altApparent <= 0) at(rs.rise, "Rises"); else at(rs.set, "Sets");
  return out;
}

const SKY: SolarSystemBody[] = ["Sun", "Moon", "Venus", "Mars", "Jupiter", "Saturn"];
const THE = (b: SolarSystemBody) => (b === "Sun" || b === "Moon" ? `The ${b}` : b);

/** For a place on your horizon: what's over it now, and what rises or sets behind it in the next day. */
export function skyOver(l: Landmark, now: Date, obs: Observer, fmt: Fmt): HorizonLink[] {
  const out: HorizonLink[] = [];
  for (const b of SKY) {
    const p = position(b, now, obs);
    if (p.altApparent > Math.max(0, l.alt) && p.altApparent < Math.max(0, l.alt) + 30 && bearingGap(p.az, l.bearing) < 12)
      out.push({ k: "Over it now", v: THE(b), body: b });
  }
  for (const b of SKY) {
    const rs = riseSet(b, now, obs);
    for (const [d, word] of [[rs.rise, "rises"], [rs.set, "sets"]] as const) {
      if (d && bearingGap(position(b, d, obs).az, l.bearing) < 8) out.push({ k: `${THE(b)} ${word} behind it`, v: fmt(d), body: b });
    }
  }
  // nothing lined up exactly: when does something pass low over it in the next twelve hours (it can be watched there)
  if (!out.length) {
    const passes: { d: Date; b: SolarSystemBody }[] = [];
    for (const b of SKY) {
      if (b === "Sun") continue;
      for (let m = 15; m <= 720; m += 15) {
        const d = new Date(now.getTime() + m * 60000), p = position(b, d, obs);
        if (p.altApparent > Math.max(0, l.alt) + 1 && p.altApparent < 75 && bearingGap(p.az, l.bearing) < 5) {
          passes.push({ d, b }); break;
        }
      }
    }
    passes.sort((x, y) => +x.d - +y.d);
    out.push(...passes.map(({ d, b }) => ({ k: `${THE(b)} passes over it`, v: fmt(d), body: b })));
  }
  // the Sun and Moon first, then the brighter planets; at most three
  return out.slice(0, 3);
}
