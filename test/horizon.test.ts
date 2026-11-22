import { describe, expect, it } from "vitest";
import { bearingGap, bodyOnHorizon, landmarkToward, skyOver } from "../src/app/horizon";
import { position } from "../src/engine/sky";
import type { Landmark } from "../src/universe/landmarks";

const lm = (name: string, bearing: number, o: Partial<Landmark> = {}): Landmark => ({ id: name, name, kind: "peak", sub: "peak", lat: 0, lon: 0, x: 0, z: 0, top: 2000, ground: 2000, elevation: 2000, distM: 8000, bearing, alt: 3, visible: true, ...o });
const obs = { lat: 47.26, lon: 11.39, elevationM: 0 };
const fmt = (d: Date) => d.toISOString().slice(11, 16);

describe("horizon", () => {
  it("measures bearings across north", () => { expect(bearingGap(355, 5)).toBe(10); expect(bearingGap(90, 270)).toBe(180); });
  it("names a direction by the visible peak standing that way, never a hidden one", () => {
    const list = [lm("Hidden", 100, { visible: false }), lm("Town", 104, { kind: "place", sub: "town", elevation: 500 }), lm("Peak", 105)];
    expect(landmarkToward(list, 101)?.name).toBe("Peak");
    expect(landmarkToward(list, 200)).toBeNull();
  });
  it("ties a low body to the peak under it, and the peak back to the body", () => {
    // find a moment with the Moon low in the sky, then put a peak right under it
    let d = new Date("2026-11-22T00:00:00Z");
    for (let i = 0; i < 96; i++, d = new Date(d.getTime() + 15 * 60000)) { const a = position("Moon", d, obs).altApparent; if (a > 5 && a < 20) break; }
    const p = position("Moon", d, obs), peak = lm("Under", p.az, { alt: 1 });
    expect(bodyOnHorizon("Moon", d, obs, [peak], fmt)[0]).toMatchObject({ k: "Over", v: "Under" });
    expect(skyOver(peak, d, obs, fmt).some((x) => x.body === "Moon" && x.k === "Over it now")).toBe(true);
  });
});
