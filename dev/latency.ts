// Cloud latency per model: N short identical requests, ONLY_IN_CLOUD. Answers "is the 7 s wait model-specific?".
import { getGenerativeModel, InferenceMode, ThinkingLevel } from "firebase/ai";
import { ai } from "../src/firebase";

const MODELS = new URLSearchParams(location.search).get("models")?.split(",") ?? ["gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3-flash-preview"];
const N = 6;
const out: Record<string, unknown> = {};
for (const m of MODELS) {
  const model = getGenerativeModel(ai, { mode: InferenceMode.ONLY_IN_CLOUD, inCloudParams: { model: m, generationConfig: { maxOutputTokens: 60, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } } } });
  const times: number[] = [];
  let error = "";
  for (let i = 0; i < N; i++) {
    const t = performance.now();
    try { await model.generateContent("Reply with one short sentence about the Moon."); times.push(Math.round(performance.now() - t)); }
    catch (e) { error = (e as Error).message.slice(0, 160); break; }
  }
  out[m] = error ? { error } : { ms: times, median: times.slice().sort((a, b) => a - b)[Math.floor(times.length / 2)] };
  document.getElementById("out")!.textContent = JSON.stringify(out, null, 1);
}
(window as unknown as { __done: unknown }).__done = out;
