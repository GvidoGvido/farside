import { describe, expect, it } from "vitest";
import { numbersIn, problems, superlativeProblem, unsupportedNumbers, type Place } from "../src/ai/verify";

describe("numbersIn", () => {
  it("reads decimals and thousands the way each language writes them", () => {
    expect(numbersIn("2,6 km und 310 m")).toEqual([2.6, 310]);
    expect(numbersIn("2.6 km, 1,234 m, 1.234 m, 12 345 m")).toEqual([2.6, 1234, 1234, 12345]);
    expect(numbersIn("4478 m")).toEqual([4478]);
  });
});

describe("unsupportedNumbers", () => {
  const facts = { distance: "2.6 km", walking_time: "38 min", climb_up: "15 m", climb_down: "310 m", turns: ["sharp right after 670 m"] };
  it("passes numbers copied from the facts, in any notation", () => {
    expect(unsupportedNumbers("Die Route ist 2,6 km lang, 38 Minuten, 15 m Aufstieg, 310 m Abstieg, rechts nach 670 m.", facts)).toEqual([]);
    expect(unsupportedNumbers("About 2600 m and 38 min.", facts)).toEqual([]);
  });
  it("catches a number the model made up", () => {
    expect(unsupportedNumbers("About 45 min, 120 m up.", facts)).toEqual([45, 120]);
  });
  it("leaves small counting words alone", () => {
    expect(unsupportedNumbers("Two turns, 1 or 2 bends.", facts)).toEqual([]);
  });
});

describe("superlativeProblem", () => {
  const places: Place[] = [
    { name: "Old Town and Lokrum Viewpoint", kind: "viewpoint", distM: 660 },
    { name: "Utvrda Royal", kind: "viewpoint", distM: 1752 },
    { name: "Srđ", kind: "mountain peak", distM: 300, heightM: 415 },
    { name: "Žarkovica", kind: "mountain peak", distM: 3000, heightM: 324 },
  ];
  it("catches 'the furthest' said of the nearest (seen from Gemini Nano, in German)", () => {
    expect(superlativeProblem("Old Town and Lokrum Viewpoint ist am weitesten entfernt mit 660 Metern.", "Old Town and Lokrum Viewpoint", places)).toMatch(/not the furthest viewpoint/);
  });
  it("accepts a true superlative in any language", () => {
    expect(superlativeProblem("Old Town and Lokrum Viewpoint ist am nächsten.", "Old Town and Lokrum Viewpoint", places)).toBeNull();
    expect(superlativeProblem("El mirador más cercano es Old Town and Lokrum Viewpoint.", "Old Town and Lokrum Viewpoint", places)).toBeNull();
    expect(superlativeProblem("Srđ est le plus haut.", "Srđ", places)).toBeNull();
  });
  it("catches a wrong 'nearest' and a wrong 'highest'", () => {
    expect(superlativeProblem("The nearest viewpoint is Utvrda Royal.", "Utvrda Royal", places)).toMatch(/nearest is Old Town and Lokrum Viewpoint/);
    expect(superlativeProblem("Žarkovica ist der höchste Gipfel.", "Žarkovica", places)).toMatch(/highest is Srđ/);
  });
  it("problems() gathers both kinds", () => {
    expect(problems("Utvrda Royal is the nearest, 5 km away.", { d: "1.8 km" }, "Utvrda Royal", places)).toHaveLength(2);
  });
});

describe("pick / standing", () => {
  const places: Place[] = [
    { name: "A", kind: "viewpoint", distM: 660 }, { name: "B", kind: "viewpoint", distM: 1750 },
    { name: "Srđ", kind: "mountain peak", distM: 300, heightM: 415 }, { name: "Ž", kind: "mountain peak", distM: 3000, heightM: 324 },
  ];
  it("finds the nearest, furthest and highest of a kind", async () => {
    const { pick, standing } = await import("../src/ai/verify");
    expect(pick("near", "viewpoint", places)?.name).toBe("A");
    expect(pick("far", "viewpoint", places)?.name).toBe("B");
    expect(pick("high", "mountain peak", places)?.name).toBe("Srđ");
    expect(standing(places[0], places)).toBe("near");
    expect(standing(places[1], places)).toBe("far");
  });
});

describe("looksEnglish", () => {
  it("tells an English route description from a German or French one", async () => {
    const { looksEnglish } = await import("../src/ai/verify");
    expect(looksEnglish("About 38 min, 15 m up, 310 m down, then a footpath for 2.2 km, followed by Gornji kono for 290 m, making a sharp right after 670 m, then a left after 2.1 km.")).toBe(true);
    expect(looksEnglish("Die Route dauert 38 Minuten, 15 m bergauf und 310 m bergab, über einen Fußweg von 2,2 km, dann scharf rechts nach 670 m.")).toBe(false);
    expect(looksEnglish("Environ 5 min, 15 m de montée, puis une descente de 5 m vers Kirche St. Mauritius.")).toBe(false);
  });
});
