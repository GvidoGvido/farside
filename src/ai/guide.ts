// The guide: question → structured action (AI) → facts (sky engine) → answer (AI), each step labelled with where it ran.
//
// On-device only:
//  · Understanding and answering run ONLY_ON_DEVICE with Gemini Nano in Chrome: private, free and offline.
//    There is no cloud fallback, so nothing here ever costs money. Where Nano can't run, rules + the engine answer.
//  · On-device inference is single-turn and has no function calling, so the "tool use" happens here in code:
//    the model picks the action as structured JSON, the engine computes, the model words the result.
//  · Without a local model every cloud round trip costs seconds, so that path is a single pass: fast rules read the
//    question (the sky can point at the target immediately), and one cloud call answers from the facts plus a compact
//    snapshot of the whole sky, so it can still handle questions the rules misread.
//  · If no model can run at all (offline and no local model), rules + the engine still answer common questions.
import { getGenerativeModel, InferenceMode, Schema, ThinkingLevel, type AI, type GenerativeModel } from "firebase/ai";
import { actionJsonSchema, actionSchema, guessAction, parseAction, type Action } from "./action";
import { factsFor, skySnapshot, type Facts } from "../engine/facts";
import type { Observer } from "../engine/sky";
import { placeTz } from "../engine/place-tz";

export type Source = "on_device" | "in_cloud" | "rules";
export type Step = { source: Source; ms: number; error?: string };
/** two_step: understand → facts → answer (on-device, where calls are local and cheap).
 *  single_pass: rules point the sky at once, one cloud call answers from the facts plus a whole-sky snapshot. */
export type Path = "two_step" | "single_pass";
export type Answer = {
  question: string;
  path: Path;
  action: Action;
  understood: Step;
  facts: Facts;
  text: string;
  answered: Step;
  totalMs: number;
};

// the languages Gemini Nano in Chrome reads and writes; the cloud model takes any
const LANG = [{ type: "text", languages: ["en", "es", "ja", "de", "fr"] }];

const UNDERSTAND_SYSTEM =
  "You turn a stargazer's question into a JSON action. Only output JSON that matches the schema. " +
  "Use target for the body the question is about and near for a body the unknown thing is next to. " +
  "If the question is about a star or anything not in the list, use target none.";

// Gemini Nano opened nearly every reply with "Ah, …!" or "Hello there!" unless told not to
const PLAIN_START = "Begin directly with the answer, like a reference book: no interjection (Ah, Oh, Well), no greeting, no exclamation marks, and don't restate the question.";

const ANSWER_SYSTEM =
  "You are Farside, a calm, precise guide to the night sky. Answer the stargazer's question in at most three short sentences, written in the language the question itself is in (not the language of the facts). " +
  PLAIN_START + " " +
  "Every number, time, position, distance and brightness must come from the facts JSON; never invent or estimate one. " +
  "For why and how questions, explain with the reference facts and well-established science, without new numbers. " +
  "If the question asks for something the facts don't cover, say plainly that you can't tell. " +
  "Give directions as compass points and altitude in degrees above the horizon. Times are local. " +
  "When something is near something else, say how many degrees apart they are. " +
  "If the facts include the weather, take the clouds into account: say whether clouds will hide it and when the sky clears. " +
  "Plain words, no markdown, no lists.";

const CHAT_SYSTEM =
  "You are Farside, a knowledgeable guide. The person has picked one thing (looking_at in the facts): a star, planet, moon, " +
  "spacecraft, mountain, town, building or landmark, on Earth or in space. Answer their question in two to four short sentences, written in the language the question itself is in (not the language of the facts or of \"About …:\"); " +
  "'it' means that thing. " + PLAIN_START + " " +
  "Positions, times, distances, brightness and the weather must come from the facts JSON; never invent those. " +
  "When the facts include derived estimates (luminosity_suns, estimated_radius_suns, light_left and so on), use them and call " +
  "them estimates in plain words (never a field name); don't add estimates of your own. " +
  "For everything else (its history, who built or discovered it, what it is made of, how it formed, what it looks like, the " +
  "stories behind it) answer from what you know, keeping numbers to widely published values. If you are not sure, say so " +
  "rather than guess. Build on the earlier turns of the conversation if there are any. Plain words, no markdown, no lists.";

const MAP_SYSTEM =
  "You are Farside, a guide reading a map with someone. The facts list the places around them (places_around): name, kind, " +
  "how far and which way from where they stand, and a peak's height. Reply in JSON. answer: one to three short sentences, " +
  "in the language of the question. " + PLAIN_START + " " +
  "Only name places from the list, spelled exactly as listed and never translated, and take distances and directions from it; never invent a place. " +
  "When they ask for a suggestion, recommend one place from the list and say why in a few words, using what you know about it. " +
  "If nothing on the list fits, say so. Plain words, no markdown, no lists. places: only the places your answer names, exactly as listed, the one you recommend first. " +
  "wants_to_go: true when they ask to be taken, brought, to go or to travel somewhere, in any language (take me, bring mich, emmène-moi, llévame, 連れて行って); otherwise false.";

/** For an answer the guide had to write from the facts itself: said in the language of the question, nothing added. */
const SAY_SYSTEM =
  "You put a short answer into the language of a question. Output only the answer, written in the language the question " +
  "is in, saying exactly what the given answer says: keep every name and every number exactly as written, add nothing, " +
  "leave nothing out. " + PLAIN_START;

const ROUTE_SYSTEM =
  "You are Farside, a calm walking guide. A walking route has been worked out and is given as facts (JSON): where to, " +
  "distance, walking_time, climb_up, climb_down, steepest grade, the turns at junctions in order, the main_stretches (the " +
  "longest parts: a street by name, or a footpath, steps or a road), zigzag_bends if a path zigzags, and the places_passed. " +
  "Describe the walk in at most two short sentences (about 35 words), like: About 12 min, 80 m up, past the monastery, then left onto the main street. " +
  PLAIN_START + " " +
  "Start with the walking time and the climb, then name one or two places passed or the main stretch, and at most one turn, copied as written. " +
  "Every number must be copied from the facts exactly as written; never invent a number, a street or a place, and never translate names. " +
  "Directions (left, right, sharp, footpath, steps) are words to translate into the question's language; only names stay as written. " +
  "Only if the question asks for a gentle, flat or not too steep walk, say how steep it gets. " +
  "Write in the language of the question (the same language as the guide's earlier answer, if given), never in English unless the question is English. Plain words, no markdown, no lists.";

/** What the map guide replies: the answer, the places it names, and where to go if they asked to be taken somewhere. */
export const mapReplySchema = Schema.object({
  properties: {
    wants_to_go: Schema.boolean({ description: "True if they ask to be taken or to go somewhere, in any language." }),
    answer: Schema.string({ description: "The answer, in the language of the question." }),
    places: Schema.array({ items: Schema.string(), description: "Only the places the answer names, exactly as in places_around, the recommended one first." }),
    kind: Schema.string({ description: "The kind of place the question asks for, copied exactly from a kind in places_around (viewpoint, church, mountain peak…), or empty if it asks for no particular kind." }),
    language: Schema.string({ description: "The language the question is written in, named in English: English, German, French, Spanish or Japanese." }),
  },
});
const mapReplyJson: object = JSON.parse(JSON.stringify(mapReplySchema), (k, v) => (k === "nullable" ? undefined : v));
export type MapReply = { answer: string; places: string[]; go: boolean; kind: string; language: string };
/** The answer so far, out of a JSON reply still being written. */
function partialAnswer(raw: string): string {
  const m = raw.match(/"answer"\s*:\s*"((?:[^"\\]|\\.)*)/); if (!m) return "";
  try { return JSON.parse(`"${m[1].replace(/\\$/, "")}"`); } catch { return m[1]; }
}

export type GuideOptions = { mode?: InferenceMode };

/**
 * Whether Gemini Nano is on this device: Chrome's own answer, but never waited on for long. With no connection Chrome's
 * availability() can hang (seen in Chrome 158: no answer at all while offline, though the model runs fine), so after
 * 1.5 s the last answer it gave on this device stands in for it.
 */
export async function nanoAvailability(onLate?: (a: string) => void): Promise<string> {
  const LM = (globalThis as unknown as { LanguageModel?: { availability(o: unknown): Promise<string> } }).LanguageModel;
  if (!LM) return "unavailable";
  let last: string | null = null; try { last = localStorage.getItem("fs-nano"); } catch { /* blocked */ }
  let settled = false;
  const asked = LM.availability({ expectedInputs: LANG, expectedOutputs: LANG }).then((a) => { try { localStorage.setItem("fs-nano", a); } catch { /* blocked */ } return a; }, () => "unavailable");
  // (Chrome's answer arriving after the wait still counts: it is passed on, and remembered for next time)
  void asked.then((a) => { if (settled) onLate?.(a); });
  const r = await Promise.race([asked, new Promise<string>((res) => setTimeout(() => res(last ?? "checking"), 1500))]);
  settled = true;
  return r;
}

export function createGuide(ai: AI, opts: GuideOptions = {}) {
  const mode = opts.mode ?? InferenceMode.ONLY_ON_DEVICE;
  const understand: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: UNDERSTAND_SYSTEM }] } as never,
      promptOptions: { responseConstraint: actionJsonSchema },
    },
    inCloudParams: {
      model: "gemini-3.5-flash-lite",
      systemInstruction: UNDERSTAND_SYSTEM,
      generationConfig: { responseMimeType: "application/json", responseSchema: actionSchema, temperature: 0, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    },
  });
  const answer: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: ANSWER_SYSTEM }] } as never,
    },
    inCloudParams: {
      model: "gemini-3.5-flash-lite",
      systemInstruction: ANSWER_SYSTEM,
      generationConfig: { temperature: 0.3, maxOutputTokens: 220, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    },
  });

  const chat: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: CHAT_SYSTEM }] } as never,
    },
    inCloudParams: {
      model: "gemini-3.5-flash-lite",
      systemInstruction: CHAT_SYSTEM,
      generationConfig: { temperature: 0.4, maxOutputTokens: 300, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    },
  });
  const describer: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: CARD_SYSTEM }] } as never,
    },
    inCloudParams: {
      model: "gemini-3.5-flash-lite",
      systemInstruction: CARD_SYSTEM,
      generationConfig: { temperature: 0.4, maxOutputTokens: 160, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    },
  });

  const mapGuide: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: MAP_SYSTEM }] } as never,
      promptOptions: { responseConstraint: mapReplyJson },
    },
    inCloudParams: {
      model: "gemini-3.5-flash-lite",
      systemInstruction: MAP_SYSTEM,
      generationConfig: { responseMimeType: "application/json", responseSchema: mapReplySchema, temperature: 0.3, maxOutputTokens: 300, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    },
  });

  const sayer: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: { createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: SAY_SYSTEM }] } as never },
    inCloudParams: { model: "gemini-3.5-flash-lite", systemInstruction: SAY_SYSTEM, generationConfig: { temperature: 0, maxOutputTokens: 200, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } },
  });
  const router: GenerativeModel = getGenerativeModel(ai, {
    mode,
    onDeviceParams: {
      createOptions: { expectedInputs: LANG, expectedOutputs: LANG, initialPrompts: [{ role: "system", content: ROUTE_SYSTEM }] } as never,
    },
    inCloudParams: {
      model: "gemini-3.5-flash-lite",
      systemInstruction: ROUTE_SYSTEM,
      generationConfig: { temperature: 0.3, maxOutputTokens: 160, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
    },
  });

  const LM = (globalThis as unknown as { LanguageModel?: { availability(o: unknown): Promise<string> } }).LanguageModel;
  /** True when Gemini Nano can answer right now (downloaded, supported browser) and the mode allows it. */
  async function localReady(): Promise<boolean> {
    if (mode === InferenceMode.ONLY_IN_CLOUD || mode === InferenceMode.PREFER_IN_CLOUD || !LM) return false;
    // (not known yet: Chrome is slow to say on a first visit; wait for it rather than answer without the model)
    let a = await nanoAvailability();
    if (a === "checking") a = await new Promise<string>((r) => { void nanoAvailability(r).then((x) => { if (x !== "checking") r(x); }); setTimeout(() => r("unavailable"), 20000); });
    return a === "available";
  }

  async function run<T>(fn: () => Promise<{ value: T; source: Source }>, fallback: () => T): Promise<{ value: T; step: Step }> {
    const t = performance.now();
    try {
      const { value, source } = await fn();
      return { value, step: { source, ms: Math.round(performance.now() - t) } };
    } catch (e) {
      return { value: fallback(), step: { source: "rules", ms: Math.round(performance.now() - t), error: (e as Error).message } };
    }
  }

  return {
    /** Loads Gemini Nano in the background so the first real question doesn't wait for it (the first call is slow). */
    async warm() {
      if (!(await localReady()) || !LM) return;
      try {
        const lm = LM as unknown as { create(o: unknown): Promise<{ prompt(t: string): Promise<string>; destroy(): void }> };
        const s = await lm.create({ expectedInputs: LANG, expectedOutputs: LANG });
        await s.prompt("Reply with OK."); s.destroy();
      } catch { /* the first question will load it instead */ }
    },

    /** Starts the one-time Gemini Nano download; must be called from a user gesture. */
    prepare: (onProgress?: (fraction: number) => void) => understand.initializeDeviceModel(onProgress),

    /** Writes the description for an object card from its facts, streamed; falls back to null when no model runs. */
    async describe(facts: Record<string, unknown>, onText?: (soFar: string, source: Source) => void, signal?: AbortSignal): Promise<{ text: string | null; step: Step }> {
      const t = performance.now();
      if (mode === InferenceMode.ONLY_ON_DEVICE && !(await localReady())) return { text: null, step: { source: "rules", ms: 0 } };
      try {
        const r = await describer.generateContentStream(`Facts (JSON): ${JSON.stringify(facts)}`, { signal });
        let text = "", source: Source = "in_cloud";
        for await (const chunk of r.stream) { source = chunk.inferenceSource as Source; text += chunk.text(); onText?.(text, source); }
        return { text: text.trim(), step: { source, ms: Math.round(performance.now() - t) } };
      } catch (e) {
        return { text: null, step: { source: "rules", ms: Math.round(performance.now() - t), error: (e as Error).message } };
      }
    },

    /** Answers a question asked on the map, in its own language, from the places around you: what to say, the places
     *  it names and, if they asked to be taken somewhere, where to go. Null when no model can run. */
    async aboutMap(question: string, facts: Record<string, unknown>, onText?: (soFar: string, source: Source) => void, signal?: AbortSignal): Promise<{ reply: MapReply | null; step: Step }> {
      const t = performance.now();
      if (mode === InferenceMode.ONLY_ON_DEVICE && !(await localReady())) return { reply: null, step: { source: "rules", ms: 0 } };
      try {
        const r = await mapGuide.generateContentStream(`Question: ${question}\nFacts (JSON): ${JSON.stringify(facts)}`, { signal });
        let raw = "", source: Source = "in_cloud";
        for await (const chunk of r.stream) { source = chunk.inferenceSource as Source; raw += chunk.text(); const a = partialAnswer(raw); if (a.length > 12) onText?.(plainStart(a), source); }
        const j = JSON.parse(raw) as Partial<MapReply>;
        const reply: MapReply = { answer: plainStart(String(j.answer ?? "")), places: Array.isArray(j.places) ? j.places.map(String) : [], go: (j as { wants_to_go?: unknown }).wants_to_go === true, kind: String((j as { kind?: unknown }).kind ?? "").trim(), language: String((j as { language?: unknown }).language ?? "").trim() };
        if (!reply.answer) throw new Error("empty answer");
        onText?.(reply.answer, source);
        return { reply, step: { source, ms: Math.round(performance.now() - t) } };
      } catch (e) {
        return { reply: null, step: { source: "rules", ms: Math.round(performance.now() - t), error: (e as Error).message } };
      }
    },

    /** Words a worked-out walking route ("About 12 min, 80 m up, past the Franciscan monastery, left at the walls"), in
     *  the language of the question, numbers only from the facts. Null when no model can run (the caller has a template). */
    /** An answer worked out by code (English), said in the language of the question; the English as it is if no model runs. */
    async say(question: string, answer: string, signal?: AbortSignal): Promise<string> {
      if (!(await localReady()) && mode === InferenceMode.ONLY_ON_DEVICE) return answer;
      try {
        const r = await sayer.generateContent(`Question: ${question}\nAnswer: ${answer}`, { signal });
        const t = plainStart(r.response.text());
        return t || answer;
      } catch { return answer; }
    },

    async explainRoute(question: string, facts: Record<string, unknown>, onText?: (soFar: string, source: Source) => void, signal?: AbortSignal, said?: string, language?: string): Promise<{ text: string | null; step: Step }> {
      const t = performance.now();
      if (mode === InferenceMode.ONLY_ON_DEVICE && !(await localReady())) return { text: null, step: { source: "rules", ms: 0 } };
      try {
        // (the language asked for last, where a small model heeds it: the facts' English names pulled answers into English)
        const prompt = `Route facts (JSON): ${JSON.stringify(facts)}\n${said ? `The guide's earlier answer: ${said}\n` : ""}Question: ${question}\nDescribe the walk in ${language && !/^english$/i.test(language) ? `${language} (the language of the question; not English)` : "the language of the question"}.`;
        const r = await router.generateContentStream(prompt, { signal });
        let text = "", source: Source = "in_cloud";
        for await (const chunk of r.stream) { source = chunk.inferenceSource as Source; text += chunk.text(); if (text.length > 12) onText?.(plainStart(text), source); }
        text = plainStart(text);
        if (!text) throw new Error("empty answer");
        onText?.(text, source);
        return { text, step: { source, ms: Math.round(performance.now() - t) } };
      } catch (e) {
        return { text: null, step: { source: "rules", ms: Math.round(performance.now() - t), error: (e as Error).message } };
      }
    },

    /**
     * Answers a question, reporting each stage as it happens so the UI can show real progress:
     * understood (the action, ~instant on-device) → facts (the engine, milliseconds) → text (streamed) → done.
     */
    async ask(
      question: string,
      observer: Observer,
      opts: { now?: Date; tz?: string; on?: GuideEvents; signal?: AbortSignal; context?: Record<string, unknown>; chat?: boolean } = {},
    ): Promise<Answer> {
      const { now = new Date(), tz = placeTz(observer.lat, observer.lon), on = {} } = opts;
      const t0 = performance.now();
      const local = await localReady();
      const path: Path = local ? "two_step" : "single_pass";
      const rules = guessAction(question);
      // Nano takes seconds per call, so it only reads the question when the rules can't: in a card the object is
      // already known, and a named body or a clear intent is enough
      const understood = !local || opts.chat || rules.intent !== "other"
        ? { value: rules, step: { source: "rules" as Source, ms: 0 } }
        : await run(
        async () => {
          const r = await understand.generateContent(`Question: ${question}`, { signal: opts.signal });
          const action = parseAction(r.response.text());
          if (!action) throw new Error("model returned no valid action");
          return { value: action, source: r.response.inferenceSource as Source };
        },
        () => rules,
      );
      on.understood?.(understood.value, understood.step);
      const facts: Facts = factsFor(understood.value, now, observer, tz);
      if (path === "single_pass" && !opts.chat) facts.whole_sky = skySnapshot(now, observer, tz);
      if (opts.context) Object.assign(facts, opts.context);
      on.facts?.(facts);
      // an answer straight from the facts at once, so there is never a blank wait; the model's wording replaces it
      const instant = factsAnswer(understood.value, facts, question);
      if (local && instant) on.text?.(instant, "rules");
      const answered = await run(
        async () => {
          if (path === "single_pass" && mode === InferenceMode.ONLY_ON_DEVICE) throw new Error("no on-device model in this browser");
          const model = opts.chat ? chat : answer, prompt = `Question: ${question}\nFacts (JSON): ${JSON.stringify(facts)}`;
          let text = "";
          let source: Source = "in_cloud";
          try {
            const r = await model.generateContentStream(prompt, { signal: opts.signal });
            for await (const chunk of r.stream) {
              source = chunk.inferenceSource as Source;
              text += chunk.text();
              // (held back until the first words are in, so an "Ah" never flashes up before it is trimmed)
              if (text.length > 12) on.text?.(plainStart(text), source);
            }
          } catch (e) {
            // a broken stream (seen now and then from the cloud) gets one plain retry before the no-model fallback
            if (opts.signal?.aborted) throw e;
            const r = await model.generateContent(prompt, { signal: opts.signal });
            source = r.response.inferenceSource as Source; text = r.response.text();
          }
          text = plainStart(text);
          if (!text) throw new Error("empty answer");
          on.text?.(text, source);
          return { value: text, source };
        },
        () => {
          const text = templateAnswer(understood.value, facts, question);
          on.text?.(text, "rules");
          return text;
        },
      );
      const result: Answer = { question, path, action: understood.value, understood: understood.step, facts, text: answered.value, answered: answered.step, totalMs: Math.round(performance.now() - t0) };
      on.done?.(result);
      return result;
    },
  };
}

/** The answer without an opening "Ah, Saturn!" / "Hello there!" the model may still add. */
export function plainStart(t: string): string {
  t = t.trim();
  const m = t.match(/^(?:(?:ah|oh|ooh|well|hello there|hi there|hello|great question|good question)\b(?:[^.!?\n]{0,60}!|[,.!])\s*)+/i);
  if (m && t.length > m[0].length) { t = t.slice(m[0].length); t = t[0].toUpperCase() + t.slice(1); }
  return t;
}

export const CARD_SYSTEM =
  "You write the description on an object card in a stargazing app. Two short sentences: what it is, then the one fact " +
  "that makes it worth looking at. Use only the facts given in JSON; never add numbers that are not in them. " +
  "Plain words, no markdown, no lists, no greeting.";

export type GuideEvents = {
  understood?: (action: Action, step: Step) => void;
  facts?: (facts: Facts) => void;
  text?: (soFar: string, source: Source) => void;
  done?: (answer: Answer) => void;
};

/** Answers a question on an object's card from the card's own facts, or null when they don't cover it. */
export function cardAnswer(question: string, o: Record<string, unknown>): string | null {
  const name = String(o.object ?? "It"), s = question.toLowerCase().replace(/^about [^:]*:\s*/, "");
  const has = (k: string) => o[k] !== undefined && o[k] !== null && o[k] !== "";
  const out: string[] = [];
  if (/\b(where|see|find|visible|up|now|look|spot)\b/.test(s) && has("now")) out.push(`${name} is ${o.now} right now.`);
  if (/\b(rise|rises|set|sets|highest|best|when|tonight)\b/.test(s)) {
    if (has("rises_sets")) out.push(`Rises · sets: ${o.rises_sets}.`);
    else if (has("rises") || has("sets")) out.push(`It rises at ${o.rises ?? "—"} and sets at ${o.sets ?? "—"}.`);
    if (has("highest_next")) out.push(`Highest next: ${o.highest_next}.`);
  }
  if (/\b(far|distance|away|light.?years?|close|near)\b/.test(s)) {
    if (has("distance_light_years")) out.push(`${name} is about ${o.distance_light_years} light-years away${has("light_left") ? `; the light you see left it ${o.light_left}` : ""}.`);
    else if (has("distance")) out.push(`${name} is ${o.distance} away${has("light_travel_time") ? `; its light takes ${o.light_travel_time} to reach you` : ""}.`);
  }
  if (/\b(pass|passes|over|overhead|next)\b/.test(s) && has("next_pass")) out.push(`Next pass: ${o.next_pass}.`);
  if (/\b(fast|speed|quick)\b/.test(s) && has("speed_kmh")) out.push(`${name} is doing ${Number(o.speed_kmh).toLocaleString("en-US")} km/h: once round the Earth every ${o.minutes_per_orbit} minutes.`);
  if (/\b(high|height|altitude)\b/.test(s) && has("height_km")) out.push(`It orbits ${o.height_km} km above the ground.`);
  if (/\b(big|size|large|huge|radius|wide|compared?)\b/.test(s) && has("estimated_radius_suns"))
    out.push(`It is roughly ${o.estimated_radius_suns} times as wide as the Sun and gives off about ${o.luminosity_suns} times its light (estimates from its brightness and colour).`);
  if (/\b(hot|temperature|colou?r|blue|red|white)\b/.test(s) && has("surface_temperature_K")) out.push(`Its surface is about ${o.surface_temperature_K} K, which is why it looks ${o.colour}.`);
  if (/\b(bright|brightness|magnitude)\b/.test(s) && has("magnitude")) out.push(`It shines at magnitude ${o.magnitude}.`);
  if (/\b(high|tall|height|elevation|altitude)\b/.test(s) && has("elevation_m")) out.push(`${name} rises to ${o.elevation_m} m above sea level.`);
  if (/\b(high|tall|height|big)\b/.test(s) && !has("elevation_m")) {
    // a building's height, as its article gives it
    const w = (o.wikipedia as { summary?: string } | undefined)?.summary ?? "";
    const m = w.match(/\b((?:total|roof|architectural|pinnacle)\s+)?height of ([\d,]+(?:\.\d+)?)\s?(?:m|metres|meters)\b/i) ?? w.match(/\b([\d,]+(?:\.\d+)?)\s?(?:m|metres|meters)\s*(?:\([^)]*\)\s*)?(?:tall|high)\b/i);
    // (only as published: the building data's outlines stop at the roof, below domes and spires)
    if (m) out.push(`${name} stands ${m[m.length - 1]} m tall.`);
  }
  if (/\b(which way|direction|where)\b/.test(s) && has("direction") && !out.some((x) => x.includes(String(o.now)))) out.push(`It lies to the ${o.direction}.`);
  return out.length ? out.join(" ") : null;
}

/** An answer straight from the facts, or null when they don't cover the question. */
export function factsAnswer(action: Action, f: Facts, question = ""): string | null {
  const la = f.looking_at as Record<string, unknown> | undefined;
  if (la && question) return cardAnswer(question, la);
  const t = templateAnswer(action, f, question);
  return t.startsWith("I can't answer") ? null : t;
}

/** A plain-words answer straight from the facts, for when no model is available. */
export function templateAnswer(action: Action, f: Facts, question = ""): string {
  const la = f.looking_at as Record<string, unknown> | undefined;
  if (la && question) { const a = cardAnswer(question, la); if (a) return a; }
  const body = f.body as { name: string; altitude_deg: number; direction: string; above_horizon: boolean; magnitude: number } | undefined;
  if (body && (action.intent === "where" || action.intent === "explain" || action.intent === "travel")) {
    if (!body.above_horizon) return `${body.name} is below the horizon right now${f.next_rise ? `; it rises at ${f.next_rise}` : ""}.`;
    return `${body.name} is ${body.altitude_deg}° above the ${body.direction} horizon${f.visible_to_naked_eye_now ? ", easy to see with the naked eye" : `, but ${f.why_not}`}.`;
  }
  if (action.intent === "rise_set" && typeof f.body === "string") return `${f.body} rises at ${f.next_rise ?? "—"} and sets at ${f.next_set ?? "—"}.`;
  const list = (f.visible_now || f.candidates) as { name: string; direction: string; altitude_deg: number }[] | undefined;
  // the facts are for the moment asked about ("tonight" = once it's dark): say which moment, not "now"
  const later = action.when === "tonight" || action.when === "tomorrow";
  const when = later && typeof f.time === "string" ? `At ${f.time}${action.when === "tomorrow" ? " tomorrow" : ""}` : "Visible now";
  if (list?.length) return `${when}: ` + list.map((p) => `${p.name} (${p.direction}, ${p.altitude_deg}°)`).join(", ") + ".";
  if (list) return later ? "Nothing from the Solar System will be easy to see then." : "Nothing from the Solar System is easy to see right now.";
  // a question on an object's card: answer from the card's own facts
  const o = f as { object?: string; now?: string; magnitude?: number; distance?: string; rises?: string; sets?: string; kind?: string };
  if (typeof o.object === "string") {
    const bits = [o.now ? `${o.object} is ${o.now} right now` : o.object, o.distance ? `${o.distance} away` : "", typeof o.magnitude === "number" ? `magnitude ${o.magnitude}` : ""].filter(Boolean);
    const rs = o.rises || o.sets ? ` It rises at ${o.rises ?? "—"} and sets at ${o.sets ?? "—"}.` : "";
    return bits.join(", ") + "." + rs + " (Straight from the sky data: on-device AI isn't available in this browser.)";
  }
  return "I can't answer that one without on-device AI (Gemini Nano in Chrome). Try asking where a planet is, or what's visible now.";
}
