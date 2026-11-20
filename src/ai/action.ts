// What a question asks for, as a small structured action. The on-device model (or the cloud, as fallback)
// turns free text into this; the sky engine then computes the facts. One schema serves both sides.
import { Schema } from "firebase/ai";
import { SOLAR_SYSTEM } from "../engine/sky";

export const INTENTS = ["where", "identify", "rise_set", "tonight", "brightest", "travel", "explain", "other"] as const;
export const TARGETS = [...SOLAR_SYSTEM, "none"] as const;
export const DIRECTIONS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW", "overhead", "none"] as const;
export const WHEN = ["now", "tonight", "tomorrow"] as const;

export type Intent = (typeof INTENTS)[number];
export type Target = (typeof TARGETS)[number];
export type Direction = (typeof DIRECTIONS)[number];
export type When = (typeof WHEN)[number];

export type Action = { intent: Intent; target: Target; near: Target; direction: Direction; when: When };

export const actionSchema = Schema.object({
  description: "What the stargazer is asking for.",
  properties: {
    intent: Schema.enumString({
      enum: [...INTENTS],
      description:
        "where: where is a body / can I see it. identify: what is a thing they see. rise_set: when it rises or sets. " +
        "tonight: what is worth seeing tonight. brightest: what is brightest now. travel: take me there. " +
        "explain: a question about a body. other: anything else.",
    }),
    target: Schema.enumString({ enum: [...TARGETS], description: "The body the question is about, or none." }),
    near: Schema.enumString({ enum: [...TARGETS], description: "A body the unknown thing is near, e.g. 'the bright dot near the Moon' → Moon." }),
    direction: Schema.enumString({ enum: [...DIRECTIONS], description: "A direction in the sky they mention, or none." }),
    when: Schema.enumString({ enum: [...WHEN], description: "When they mean. Default now." }),
  },
});

/** The same schema as plain JSON Schema for Chrome's Prompt API (responseConstraint), without SDK-only flags. */
export const actionJsonSchema: object = JSON.parse(JSON.stringify(actionSchema), (k, v) => (k === "nullable" ? undefined : v));

const pick = <T extends readonly string[]>(list: T, v: unknown, fallback: T[number]): T[number] =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T[number]) : fallback;

/** Parses and sanitises model output. Anything unknown falls back to a safe default instead of throwing. */
export function parseAction(text: string): Action | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ""));
  } catch {
    return null;
  }
  return {
    intent: pick(INTENTS, raw.intent, "other"),
    target: pick(TARGETS, raw.target, "none"),
    near: pick(TARGETS, raw.near, "none"),
    direction: pick(DIRECTIONS, raw.direction, "none"),
    when: pick(WHEN, raw.when, "now"),
  };
}

// ---------------------------------------------------------------- no-model fallback
// When no model can run (offline on a device without Gemini Nano), keyword matching still gets the common questions
// right, so the app keeps answering from the engine. It is also a cross-check in tests.
const NAMES: Record<string, Target> = {
  sun: "Sun", moon: "Moon", mercury: "Mercury", venus: "Venus", mars: "Mars", jupiter: "Jupiter",
  saturn: "Saturn", uranus: "Uranus", neptune: "Neptune",
};
export function guessAction(question: string): Action {
  const q = question.toLowerCase();
  const bodies = Object.keys(NAMES).filter((n) => new RegExp(`\\b${n}\\b`).test(q)).map((n) => NAMES[n]);
  const dir = (q.match(/\b(north|south|east|west)(?:[- ]?(east|west))?\b/) || []).slice(1).filter(Boolean).map((w) => w[0].toUpperCase()).join("");
  const when: When = /\btomorrow\b/.test(q) ? "tomorrow" : /\btonight\b/.test(q) ? "tonight" : "now";
  let intent: Intent = "other";
  if (/\b(take me|fly|go to|travel|land on)\b/.test(q)) intent = "travel";
  else if (/\b(rise|rises|set|sets|come up|go down)\b/.test(q)) intent = "rise_set";
  else if (/\b(brightest|brighter)\b/.test(q)) intent = "brightest";
  else if (/\b(what('s| is) (that|this)|which (star|planet|one)|identify)\b/.test(q)) intent = "identify";
  else if (/\b(where|see|visible|up)\b/.test(q) && bodies.length) intent = "where";
  else if (/\b(tonight|worth seeing|what can i see)\b/.test(q)) intent = "tonight";
  else if (bodies.length) intent = "explain";
  const nearMatch = q.match(/\b(?:near|next to|by|left of|right of|above|below) (?:the )?(\w+)/);
  const near = nearMatch && NAMES[nearMatch[1]] ? NAMES[nearMatch[1]] : "none";
  const target = bodies.find((b) => b !== near) ?? "none";
  return { intent, target, near, direction: pick(DIRECTIONS, dir || (/\boverhead\b/.test(q) ? "overhead" : ""), "none"), when };
}
