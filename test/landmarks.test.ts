import { describe, expect, it } from "vitest";
import { angleTo, dirFor, landmarkPriority, lineOfSight, type Landmark } from "../src/universe/landmarks";

describe("landmarks: what you can see", () => {
  it("puts a 3,000 m summit 40 km away a few degrees above an eye at 600 m", () => {
    const a = angleTo(600, 3000, 40000);
    expect(a).toBeGreaterThan(3); expect(a).toBeLessThan(3.6); // atan((2400 - 126) / 40000) ≈ 3.25°
  });
  it("sinks a distant town below the horizon with the Earth's curvature", () => {
    expect(angleTo(100, 100, 50000)).toBeLessThan(-0.2);
  });
  it("hides a peak behind a nearer, higher ridge, and shows it when the ridge is lower", () => {
    const ridge = (h: number) => (x: number) => (x > 9000 && x < 11000 ? h : 500);
    expect(lineOfSight((x) => ridge(2500)(x), 600, 30000, 0, 2000)).toBe(false);
    expect(lineOfSight((x) => ridge(800)(x), 600, 30000, 0, 2000)).toBe(true);
  });
  it("points directions the way the horizon frame does (north is -z, east +x)", () => {
    const n = dirFor(0, 0), e = dirFor(90, 0);
    expect(n.z).toBeCloseTo(-1); expect(e.x).toBeCloseTo(1); expect(dirFor(0, 90).y).toBeCloseTo(1);
  });
  it("ranks a city above a village, and a high near peak above a low far one", () => {
    const base = { id: "", name: "", lat: 0, lon: 0, x: 0, z: 0, top: 0, ground: 0, bearing: 0, alt: 1, visible: true } as const;
    const city: Landmark = { ...base, kind: "place", sub: "city", distM: 20000 }, village: Landmark = { ...base, kind: "place", sub: "village", distM: 2000 };
    expect(landmarkPriority(city)).toBeGreaterThan(landmarkPriority(village));
    const big: Landmark = { ...base, kind: "peak", sub: "peak", elevation: 3400, distM: 15000, alt: 8 }, small: Landmark = { ...base, kind: "peak", sub: "peak", elevation: 900, distM: 50000, alt: 0.2 };
    expect(landmarkPriority(big)).toBeGreaterThan(landmarkPriority(small));
  });
});
