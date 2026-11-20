// Holds Farside's sky engine to NASA JPL Horizons (fixtures from tools/fetch-jpl-fixtures.mjs).
// 3 observers × 9 bodies × 5 moments, spread from Nov 2026 to Aug 2027.
import { describe, expect, it } from "vitest";
import fixtures from "./fixtures/jpl-horizons.json";
import { position, separation, SOLAR_SYSTEM } from "../src/engine/sky";

// Accuracy budget. Measured worst case is 15″ (Neptune); the Moon is about 1800″ across.
// 30″ leaves headroom while still catching any real regression.
const MAX_ERROR_DEG = 30 / 3600;
// Astronomy Engine uses older planet magnitude models than JPL (Mallama & Hilton 2018): Neptune differs by a constant
// 0.13 mag, Saturn and Mercury by up to 0.13. That is below what the eye can tell apart, so 0.15 mag is the budget.
const MAX_MAG_ERROR = 0.15;

type Row = { az: number; alt: number; mag: number | null };
const values = fixtures.values as Record<string, Record<string, Row[]>>;
const errors: { body: string; site: string; time: string; deg: number; mag: number | null }[] = [];

describe("sky engine vs NASA JPL Horizons", () => {
  for (const site of fixtures.sites) {
    const observer = { lat: site.lat, lon: site.lon, elevationM: site.elevKm * 1000 };
    for (const body of SOLAR_SYSTEM) {
      fixtures.times.forEach((time, i) => {
        const ref = values[site.id][body][i];
        it(`${body} from ${site.id} at ${time}`, () => {
          const p = position(body, new Date(time), observer);
          const deg = separation(p, ref);
          const mag = ref.mag === null ? null : Math.abs(p.mag - ref.mag);
          errors.push({ body, site: site.id, time, deg, mag });
          expect(deg, `position error ${(deg * 3600).toFixed(1)}″`).toBeLessThan(MAX_ERROR_DEG);
          if (mag !== null && body !== "Sun") expect(mag, "magnitude error").toBeLessThan(MAX_MAG_ERROR);
        });
      });
    }
  }

  it("reports the accuracy it achieved", () => {
    const worst = (b: string) => Math.max(...errors.filter((e) => e.body === b).map((e) => e.deg)) * 3600;
    const table = SOLAR_SYSTEM.map((b) => `${b.padEnd(8)} worst ${worst(b).toFixed(1).padStart(5)}″`).join("\n");
    console.log(`Sky engine vs JPL Horizons, ${errors.length} checks:\n${table}`);
    expect(errors.length).toBe(fixtures.sites.length * SOLAR_SYSTEM.length * fixtures.times.length);
  });
});
