import { describe, expect, it } from "vitest";
import { altAzOfJ2000, position } from "../src/engine/sky";

const riga = { lat: 56.9496, lon: 24.1052, elevationM: 10 };
describe("fixed objects from J2000 catalogue coordinates", () => {
  it("puts Polaris at the observer's latitude, due north", () => {
    // Polaris J2000: RA 37.95°, Dec +89.26°. Its altitude stays within ~0.75° of the latitude.
    const p = altAzOfJ2000(37.9546, 89.2641, new Date("2026-11-20T18:00:00Z"), riga);
    expect(Math.abs(p.alt - riga.lat)).toBeLessThan(0.8);
    expect(Math.min(p.az, 360 - p.az)).toBeLessThan(1.5);
  });
  it("agrees with the planet engine when given a planet's own J2000 position", async () => {
    const A = await import("astronomy-engine");
    const d = new Date("2026-11-20T18:00:00Z");
    const eq = A.Equator(A.Body.Saturn, d, new A.Observer(riga.lat, riga.lon, riga.elevationM), false, true); // J2000, apparent
    const fixed = altAzOfJ2000(eq.ra * 15, eq.dec, d, riga);
    const sat = position("Saturn", d, riga);
    expect(Math.abs(fixed.alt - sat.alt)).toBeLessThan(0.02);
    expect(Math.abs(fixed.az - sat.az)).toBeLessThan(0.05);
  });
});
