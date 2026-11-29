// Checks on what the on-device model wrote, against the facts it was given. Gemini Nano is small: now and then it puts
// a number in that isn't in the facts, or calls the nearest viewpoint "the furthest". The facts are worked out by code
// (distances, heights, the route), so the answer is held to them: a number not in the facts, or a superlative that the
// facts contradict, sends it back once with the correction, and failing that the guide says it from the facts itself.
// In every language the model writes (English, Spanish, Japanese, German, French).

/** Every number in a text, as a value: "2,6 km" and "2.6 km" are 2.6, "1.234 m" and "1,234 m" are 1234. */
export function numbersIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(/\d+(?:[.,  ]\d{3})+(?![\d.,]\d)|\d+(?:[.,]\d+)?/g)) {
    let s = m[0];
    if (/^\d{1,3}(?:[.,  ]\d{3})+$/.test(s) && !/^\d{1,3}[.,]\d{3}$/.test(s)) s = s.replace(/[.,  ]/g, ""); // 12.345.678, 1 234
    else if (/^\d{1,3}[.,]\d{3}$/.test(s)) s = s.replace(/[.,]/, ""); // 1.234 / 1,234: a thousands separator (no fact has 3 decimals)
    else s = s.replace(",", ".");
    const v = Number(s); if (isFinite(v)) out.push(v);
  }
  return out;
}

/** Numbers in the answer that the facts don't contain (0–2 are left alone: "one or two", "a couple"). */
export function unsupportedNumbers(answer: string, facts: unknown): number[] {
  const known = numbersIn(JSON.stringify(facts));
  const has = (v: number) => known.some((k) => Math.abs(k - v) < 1e-6 || Math.abs(k * 1000 - v) < 1e-6 || Math.abs(k / 1000 - v) < 1e-6 || (v >= 10 && Math.abs(k - v) / v < 0.02));
  return [...new Set(numbersIn(answer))].filter((v) => v > 2 && !has(v));
}

// superlatives, in the five languages Gemini Nano writes
const FAR = /\b(?:furthest|farthest|most distant)\b|am weitesten|weitesten?\b|entferntesten?\b|le plus (?:loin|éloigné)|la plus (?:loin|éloignée)|m[aá]s (?:lejan[oa]s?|lejos|distante)|最も遠い|一番遠い/iu;
const NEAR = /\b(?:nearest|closest)\b|am nächsten|nächstgelegene\w*|nächste[nrs]?\b|le plus proche|la plus proche|m[aá]s cercan[oa]s?|最も近い|一番近い/iu;
const HIGH = /\b(?:highest|tallest)\b|am höchsten|höchste[nrs]?\b|le plus haut|la plus haute|m[aá]s alt[oa]s?|最も高い|一番高い/iu;

export type Place = { name: string; kind: string; distM: number; heightM?: number };

/**
 * What's wrong with the superlative the answer uses about the place it names first, or null. Only checked against
 * places of the same kind (the nearest church, the highest peak).
 */
export function superlativeProblem(answer: string, named: string | undefined, places: Place[]): string | null {
  const p = named ? places.find((x) => x.name === named) : undefined;
  if (!p) return null;
  const same = places.filter((x) => x.kind === p.kind);
  const near = same.reduce((a, b) => (b.distM < a.distM ? b : a)), far = same.reduce((a, b) => (b.distM > a.distM ? b : a));
  const fmt = (x: Place) => `${x.name} (${x.distM < 1000 ? `${Math.round(x.distM / 10) * 10} m` : `${(x.distM / 1000).toFixed(1)} km`})`;
  if (FAR.test(answer) && same.length > 1 && far !== p) return `${p.name} is not the furthest ${p.kind}: the nearest is ${fmt(near)}, the furthest ${fmt(far)}.`;
  if (NEAR.test(answer) && near !== p) return `${p.name} is not the nearest ${p.kind}: the nearest is ${fmt(near)}.`;
  if (HIGH.test(answer) && p.heightM !== undefined) {
    const top = same.filter((x) => x.heightM !== undefined).reduce((a, b) => ((b.heightM ?? 0) > (a.heightM ?? 0) ? b : a));
    if (top !== p) return `${p.name} is not the highest ${p.kind}: the highest is ${top.name} (${top.heightM} m).`;
  }
  return null;
}

/** Everything wrong with an answer, for the model to correct (empty: fine). */
export function problems(answer: string, facts: unknown, named?: string, places?: Place[]): string[] {
  const out: string[] = [];
  const bad = unsupportedNumbers(answer, facts);
  if (bad.length) out.push(`these numbers are not in the facts: ${bad.join(", ")}; use only numbers written in the facts`);
  const sup = places ? superlativeProblem(answer, named, places) : null;
  if (sup) out.push(sup);
  return out;
}

/** The nearest, furthest or highest place of a kind. */
export function pick(sup: "far" | "near" | "high", kind: string, places: Place[]): Place | null {
  const same = places.filter((x) => x.kind === kind && (sup !== "high" || x.heightM !== undefined));
  if (!same.length) return null;
  return same.reduce((a, b) => (sup === "far" ? b.distM > a.distM : sup === "high" ? (b.heightM ?? 0) > (a.heightM ?? 0) : b.distM < a.distM) ? b : a);
}
/** What is true of a place among its kind: the nearest, the furthest, the highest, or none of those. */
export function standing(p: Place, places: Place[]): "near" | "far" | "high" | null {
  if (pick("near", p.kind, places) === p) return "near";
  if (p.heightM !== undefined && pick("high", p.kind, places) === p) return "high";
  if (places.filter((x) => x.kind === p.kind).length > 1 && pick("far", p.kind, places) === p) return "far";
  return null;
}

/** Which superlative an answer uses, if any. */
export function superlativeIn(answer: string): "far" | "near" | "high" | null {
  return FAR.test(answer) ? "far" : HIGH.test(answer) ? "high" : NEAR.test(answer) ? "near" : null;
}

/** True when a text reads as English (for a question in another language, the answer shouldn't). */
export function looksEnglish(text: string): boolean {
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  if (words.length < 6) return false;
  const en = words.filter((w) => /^(the|and|then|after|for|to|of|with|is|are|you|it|on|at|a|an|up|down|about|along|right|left|turn|walk|past)$/.test(w)).length;
  return en / words.length > 0.18;
}
