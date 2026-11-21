import { describe, expect, it } from "vitest";
import { guessAction, parseAction, actionJsonSchema } from "../src/ai/action";
import { factsFor, momentFor } from "../src/engine/facts";
import { cardAnswer, factsAnswer, templateAnswer } from "../src/ai/guide";
import { position, riseSet, darkness } from "../src/engine/sky";

const riga = { lat: 56.9496, lon: 24.1052, elevationM: 10 };
const TZ = "Europe/Riga";
// 2026-11-20 18:00 UTC = 20:00 in Riga: dark, Saturn high in the south (JPL fixture: alt 32.7°, az 162.4°).
const evening = new Date("2026-11-20T18:00:00Z");

describe("reading questions without a model (fallback rules)", () => {
  const cases: [string, Partial<ReturnType<typeof guessAction>>][] = [
    ["Where is Saturn?", { intent: "where", target: "Saturn" }],
    ["Can I see Jupiter tonight?", { intent: "where", target: "Jupiter", when: "tonight" }],
    ["What's that bright thing near the Moon?", { intent: "identify", near: "Moon", target: "none" }],
    ["When does Mars rise tomorrow?", { intent: "rise_set", target: "Mars", when: "tomorrow" }],
    ["Take me to Mercury", { intent: "travel", target: "Mercury" }],
    ["What's the brightest thing in the sky right now?", { intent: "brightest" }],
    ["What can I see tonight?", { intent: "tonight", when: "tonight" }],
    ["What is that star in the south-west?", { intent: "identify", direction: "SW" }],
  ];
  for (const [q, expected] of cases) it(q, () => expect(guessAction(q)).toMatchObject(expected));
});

describe("model output is validated, never trusted blindly", () => {
  it("accepts a valid action, also inside a code fence", () => {
    expect(parseAction('```json\n{"intent":"where","target":"Saturn","near":"none","direction":"none","when":"now"}\n```')).toEqual({
      intent: "where", target: "Saturn", near: "none", direction: "none", when: "now",
    });
  });
  it("replaces unknown values with safe defaults", () => {
    expect(parseAction('{"intent":"teleport","target":"Pluto","when":"yesterday"}')).toEqual({
      intent: "other", target: "none", near: "none", direction: "none", when: "now",
    });
  });
  it("rejects text that isn't JSON", () => expect(parseAction("Saturn is in the south")).toBeNull());
  it("gives Chrome a plain JSON schema without SDK-only flags", () => {
    expect(JSON.stringify(actionJsonSchema)).not.toContain("nullable");
    expect(actionJsonSchema).toMatchObject({ type: "object", required: ["intent", "target", "near", "direction", "when"] });
  });
});

describe("facts", () => {
  it("knows it is dark in Riga at 20:00 in late November", () => expect(darkness(evening, riga).state).toBe("dark"));

  it("places Saturn where JPL does, and calls it visible", () => {
    const f = factsFor({ intent: "where", target: "Saturn", near: "none", direction: "none", when: "now" }, evening, riga, TZ);
    const body = f.body as { altitude_deg: number; direction: string };
    expect(body.altitude_deg).toBeCloseTo(32.7, 0);
    expect(body.direction).toBe("S");
    expect(f.visible_to_naked_eye_now).toBe(true);
    expect(f.sources[0]).toMatch(/JPL/);
  });

  it("explains why Jupiter can't be seen when it's below the horizon, and when it rises", () => {
    const f = factsFor({ intent: "where", target: "Jupiter", near: "none", direction: "none", when: "now" }, evening, riga, TZ);
    expect(f.visible_to_naked_eye_now).toBe(false);
    expect(f.why_not).toBe("below the horizon");
    expect(f.next_rise).toMatch(/^\d\d:\d\d$/);
    expect(templateAnswer({ intent: "where", target: "Jupiter", near: "none", direction: "none", when: "now" }, f)).toMatch(/below the horizon right now; it rises at \d\d:\d\d/);
  });

  it("finds rise and set times that bracket the highest point", () => {
    const rs = riseSet("Moon", new Date("2026-11-20T00:00:00Z"), riga);
    expect(rs.transitAlt).toBeGreaterThan(0);
    expect(position("Moon", rs.transit!, riga).alt).toBeCloseTo(rs.transitAlt!, 0);
  });

  it("'tonight' during the day means after nautical twilight", () => {
    const noon = new Date("2026-11-20T10:00:00Z");
    const m = momentFor("tonight", noon, riga);
    expect(m.getTime()).toBeGreaterThan(noon.getTime());
    expect(darkness(m, riga).sunAlt).toBeCloseTo(-12, 0);
  });

  it("lists only what is up and bright enough, brightest first", () => {
    const f = factsFor({ intent: "tonight", target: "none", near: "none", direction: "none", when: "now" }, evening, riga, TZ);
    const list = f.visible_now as { name: string; magnitude: number; altitude_deg: number }[];
    expect(list.length).toBeGreaterThan(0);
    for (const p of list) expect(p.altitude_deg).toBeGreaterThan(2);
    expect(list.map((p) => p.magnitude)).toEqual(list.map((p) => p.magnitude).slice().sort((a, b) => a - b));
  });
});

describe("card answers from the card's own facts", () => {
  const vega = { object: "Vega", kind: "star", magnitude: 0, distance_light_years: 25, light_left: "in 2001", surface_temperature_K: 10100, colour: "blue-white",
    luminosity_suns: 49.2, estimated_radius_suns: 2.3, now: "56.7° above W", rises_sets: "never sets here" };
  it("answers where it is", () => {
    expect(cardAnswer("About Vega: Where is Vega?", vega)).toBe("Vega is 56.7° above W right now.");
  });
  it("answers how far and how big", () => {
    expect(cardAnswer("How far away is it?", vega)).toMatch(/about 25 light-years away; the light you see left it in 2001/);
    expect(cardAnswer("How big is it compared to the Sun?", vega)).toMatch(/2.3 times as wide as the Sun/);
  });
  it("leaves what the facts don't cover to the model", () => {
    expect(cardAnswer("Will it ever explode?", vega)).toBeNull();
  });
  it("is used by the no-model answer in a card conversation", () => {
    const a = { intent: "other", target: "none", near: "none", direction: "none", when: "now" } as const;
    expect(templateAnswer(a, { looking_at: vega, sources: [] }, "About Vega: Where is Vega?")).toBe("Vega is 56.7° above W right now.");
    expect(factsAnswer(a, { looking_at: vega, sources: [] }, "About Vega: Will it ever explode?")).toBeNull();
  });
});
