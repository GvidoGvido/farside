// Spike: one request through the real Farside project in the cloud (App Check debug token), and the on-device state.
import { getGenerativeModel, InferenceMode } from "firebase/ai";
import { ai } from "../../src/firebase";

const out = document.getElementById("out")!;
const results: Record<string, unknown> = {};
(window as unknown as { __results: typeof results }).__results = results;

async function run(label: string, mode: InferenceMode) {
  const model = getGenerativeModel(ai, { mode });
  const t = performance.now();
  try {
    const r = await model.generateContent("In one short sentence: what is the Moon's far side?");
    results[label] = { ok: true, source: r.response.inferenceSource, ms: Math.round(performance.now() - t), text: r.response.text().trim() };
  } catch (e) {
    results[label] = { ok: false, ms: Math.round(performance.now() - t), error: (e as Error).message };
  }
  out.textContent = JSON.stringify(results, null, 2);
}
await run("cloud", InferenceMode.ONLY_IN_CLOUD);
await run("prefer_on_device", InferenceMode.PREFER_ON_DEVICE);
results.done = true;
out.textContent = JSON.stringify(results, null, 2);
