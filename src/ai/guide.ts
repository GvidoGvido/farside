// The guide: question → structured action (AI) → facts (sky engine) → answer (AI), each step labelled with where it ran.
//
// Hybrid by design:
//  · Understanding and answering run PREFER_ON_DEVICE: private, free and offline with Gemini Nano in desktop Chrome,
//    and Firebase AI Logic falls back to Gemini in the cloud where there is no local model (phones, other browsers).
//  · On-device inference is single-turn and has no function calling, so the "tool use" happens here in code:
//    the model picks the action as structured JSON, the engine computes, the model words the result.
//  · If no model can run at all (offline and no local model), rules + the engine still answer common questions.
import { getGenerativeModel, InferenceMode, ThinkingLevel, type AI, type GenerativeModel } from "firebase/ai";
import { actionJsonSchema, actionSchema, guessAction, parseAction, type Action } from "./action";
import { factsFor, type Facts } from "../engine/facts";
import type { Observer } from "../engine/sky";

export type Source = "on_device" | "in_cloud" | "rules";
export type Step = { source: Source; ms: number; error?: string };
export type Answer = {
  question: string;
  action: Action;
  understood: Step;
  facts: Facts;
  text: string;
  answered: Step;
  totalMs: number;
};

const LANG = [{ type: "text", languages: ["en"] }];

const UNDERSTAND_SYSTEM =
  "You turn a stargazer's question into a JSON action. Only output JSON that matches the schema. " +
  "Use target for the body the question is about and near for a body the unknown thing is next to. " +
  "If the question is about a star or anything not in the list, use target none.";

const ANSWER_SYSTEM =
  "You are Farside, a calm, precise guide to the night sky. Answer the stargazer's question in at most three short sentences. " +
  "Every number, time, position, distance and brightness must come from the facts JSON; never invent or estimate one. " +
  "For why and how questions, explain with the reference facts and well-established science, without new numbers. " +
  "If the question asks for something the facts don't cover, say plainly that you can't tell. " +
  "Give directions as compass points and altitude in degrees above the horizon. Times are local. " +
  "When something is near something else, say how many degrees apart they are. Plain words, no markdown, no lists.";

export type GuideOptions = { mode?: InferenceMode };

export function createGuide(ai: AI, opts: GuideOptions = {}) {
  const mode = opts.mode ?? InferenceMode.PREFER_ON_DEVICE;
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
    /** Starts the one-time Gemini Nano download; must be called from a user gesture. */
    prepare: (onProgress?: (fraction: number) => void) => understand.initializeDeviceModel(onProgress),

    async ask(question: string, observer: Observer, now = new Date(), tz = Intl.DateTimeFormat().resolvedOptions().timeZone): Promise<Answer> {
      const t0 = performance.now();
      const understood = await run(
        async () => {
          const r = await understand.generateContent(`Question: ${question}`);
          const action = parseAction(r.response.text());
          if (!action) throw new Error("model returned no valid action");
          return { value: action, source: r.response.inferenceSource as Source };
        },
        () => guessAction(question),
      );
      const facts = factsFor(understood.value, now, observer, tz);
      const answered = await run(
        async () => {
          const r = await answer.generateContent(`Question: ${question}\nFacts (JSON): ${JSON.stringify(facts)}`);
          return { value: r.response.text().trim(), source: r.response.inferenceSource as Source };
        },
        () => templateAnswer(understood.value, facts),
      );
      return { question, action: understood.value, understood: understood.step, facts, text: answered.value, answered: answered.step, totalMs: Math.round(performance.now() - t0) };
    },
  };
}

/** A plain-words answer straight from the facts, for when no model is available. */
export function templateAnswer(action: Action, f: Facts): string {
  const body = f.body as { name: string; altitude_deg: number; direction: string; above_horizon: boolean; magnitude: number } | undefined;
  if (body && (action.intent === "where" || action.intent === "explain" || action.intent === "travel")) {
    if (!body.above_horizon) return `${body.name} is below the horizon right now${f.next_rise ? `; it rises at ${f.next_rise}` : ""}.`;
    return `${body.name} is ${body.altitude_deg}° above the ${body.direction} horizon${f.visible_to_naked_eye_now ? ", easy to see with the naked eye" : `, but ${f.why_not}`}.`;
  }
  if (action.intent === "rise_set" && typeof f.body === "string") return `${f.body} rises at ${f.next_rise ?? "—"} and sets at ${f.next_set ?? "—"}.`;
  const list = (f.visible_now || f.candidates) as { name: string; direction: string; altitude_deg: number }[] | undefined;
  if (list?.length) return "Visible now: " + list.map((p) => `${p.name} (${p.direction}, ${p.altitude_deg}°)`).join(", ") + ".";
  if (list) return "Nothing from the Solar System is easy to see right now.";
  return "I can't answer that one without the AI model. Try asking where a planet is, or what's visible now.";
}
