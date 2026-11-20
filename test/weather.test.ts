import { describe, expect, it } from "vitest";
import { classify, gridPoints, offset, totalCover, lowBaseKm, type Hour } from "../src/engine/weather";

const base: Hour = { time: "2026-11-20T21:00", low: 0, mid: 0, high: 0, precipProb: 0, precip: 0, code: 0, cape: 0, visibilityM: 40000, t: 5, td: 1,
  wind850: { kmh: 40, from: 260 }, wind500: { kmh: 80, from: 220 }, z700: 2950, z300: 9150 };
const h = (o: Partial<Hour>): Hour => ({ ...base, ...o });

describe("forecast grid", () => {
  it("places points at the right distance and bearing", () => {
    const p = offset(56.95, 24.11, 90, 25);
    expect(p.lat).toBeCloseTo(56.95, 1);
    expect((p.lon - 24.11) * 111.32 * Math.cos((56.95 * Math.PI) / 180)).toBeCloseTo(25, 0);
    expect(gridPoints(56.95, 24.11)).toHaveLength(25);
  });
});

describe("cloud types", () => {
  it("clear sky has no layers", () => expect(classify(h({}))).toEqual([]));
  it("fair-weather cumulus with some convection", () => expect(classify(h({ low: 40, cape: 300 }))[0]).toMatchObject({ type: "Cumulus", layer: "low" }));
  it("thunderstorms from CAPE or the weather code", () => {
    expect(classify(h({ low: 60, cape: 1500 }))[0].type).toBe("Cumulonimbus");
    expect(classify(h({ low: 60, code: 95 }))[0].type).toBe("Cumulonimbus");
  });
  it("rain under a thick low layer is nimbostratus", () => expect(classify(h({ low: 90, precipProb: 80 }))[0].type).toBe("Nimbostratus"));
  it("fog when visibility drops under a kilometre", () => expect(classify(h({ visibilityM: 400 }))[0]).toMatchObject({ type: "Fog", baseKm: 0 }));
  it("mid and high layers at the model's heights, moving downwind", () => {
    const r = classify(h({ mid: 40, high: 80 }));
    expect(r.map((x) => x.type)).toEqual(["Altocumulus", "Cirrostratus"]);
    expect(r[0].baseKm).toBeCloseTo(3.0, 1);
    expect(r[1].baseKm).toBeCloseTo(9.2, 1);
    expect(r[0].movingTo).toBe("NE"); // wind from 220° (SW) carries clouds toward NE
  });
  it("low cloud base from the dew point spread", () => expect(lowBaseKm(h({ t: 10, td: 2 }))).toBeCloseTo(1.2, 1));
  it("total cover combines layers without exceeding 100%", () => {
    expect(totalCover(h({ low: 100 }))).toBe(100);
    expect(totalCover(h({ low: 50, mid: 50 }))).toBe(75);
  });
});
