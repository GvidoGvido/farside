import { describe, expect, it } from "vitest";
import { buildingHeights, clipRing, decodeTerrarium, drop, lonLatToTile, ringArea, skylineFrom, tileToLonLat, toLatLon, toLocal } from "../src/universe/osm-world";

const DEG = Math.PI / 180;

describe("osm world: geometry", () => {
  it("decodes Terrarium elevation pixels", () => {
    expect(decodeTerrarium(128, 0, 0)).toBe(0); // sea level
    expect(decodeTerrarium(128, 100, 128)).toBeCloseTo(100.5);
    expect(decodeTerrarium(127, 0, 0)).toBe(-256);
  });

  it("round-trips slippy tile coordinates", () => {
    const t = lonLatToTile(24.1052, 56.9496, 14);
    expect(Math.floor(t.x)).toBe(9289); expect(Math.floor(t.y)).toBe(5023); // central Riga
    const p = tileToLonLat(t.x, t.y, 14);
    expect(p.lon).toBeCloseTo(24.1052, 6); expect(p.lat).toBeCloseTo(56.9496, 6);
  });

  it("round-trips the horizon frame, with east on +x and north on -z", () => {
    const p = toLatLon(56.95, 24.1, 12000, -80000);
    expect(p.lat).toBeGreaterThan(56.95); expect(p.lon).toBeGreaterThan(24.1);
    const q = toLocal(56.95, 24.1, p.lat, p.lon);
    expect(q.x).toBeCloseTo(12000, 3); expect(q.z).toBeCloseTo(-80000, 3);
  });

  it("drops the far ground with the Earth's curvature", () => {
    expect(drop(100000)).toBeGreaterThan(780); expect(drop(100000)).toBeLessThan(790);
  });

  it("clips building rings to the tile square", () => {
    const r = clipRing([{ x: -10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 40 }, { x: -10, y: 40 }], 4096);
    expect(Math.min(...r.map((p) => p.x))).toBe(0);
    expect(Math.abs(ringArea(r))).toBe(50 * 30);
    expect(clipRing([{ x: -9, y: -9 }, { x: -5, y: -9 }, { x: -5, y: -5 }], 4096)).toEqual([]);
  });

  it("reads building heights, with a default when none is tagged", () => {
    expect(buildingHeights({ render_height: 22, render_min_height: 3 })).toEqual({ height: 22, min: 3 });
    expect(buildingHeights({})).toEqual({ height: 6, min: 0 });
  });
});

describe("osm world: skyline", () => {
  it("finds a ridge to the east, and flat ground just under the horizon elsewhere", () => {
    const ridge = (x: number) => (x > 5000 && x < 6000 ? 600 : 0);
    const sky = skylineFrom((x) => ridge(x), 10, [], 20000);
    const east = sky[90], west = sky[270];
    const expected = Math.atan2(600 - drop(5000) - 10, 5000);
    expect(east).toBeGreaterThan(expected - 0.5 * DEG); expect(east).toBeLessThan(expected + 0.5 * DEG);
    expect(west).toBeLessThan(0); expect(west).toBeGreaterThan(-1 * DEG);
  });

  it("leaves the skyline open (-1) where nothing is in the way, not even ground", () => {
    expect(skylineFrom(() => null, 10)[45]).toBe(-1);
  });

  it("raises the skyline behind a building, across the bins its walls span", () => {
    const flat = () => 0;
    // a 40 m tall block 100 m to the north, 60 m wide
    const sky = skylineFrom(flat, 2, [{ pts: [{ x: -30, z: -100 }, { x: 30, z: -100 }, { x: 30, z: -110 }, { x: -30, z: -110 }], base: 0, top: 40 }], 1000);
    expect(sky[0]).toBeGreaterThan(18 * DEG); expect(sky[359]).toBeGreaterThan(18 * DEG); expect(sky[10]).toBeGreaterThan(18 * DEG);
    expect(sky[180]).toBeLessThan(0);
  });
});
