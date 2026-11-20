// Spike: does Firebase AI Logic answer ON_DEVICE with no network?
// Uses a placeholder Firebase config on purpose: the on-device path must need neither a real project, App Check nor the network.
import { initializeApp } from "firebase/app";
import { getAI, getGenerativeModel, GoogleAIBackend, InferenceMode } from "firebase/ai";

const $ = (id: string) => document.getElementById(id)!;
const out = $("out");
const log = (s: string) => { out.textContent = s + "\n" + out.textContent; };
const io = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };

const app = initializeApp({ apiKey: "placeholder", projectId: "placeholder", appId: "1:0:web:0" });
const ai = getAI(app, { backend: new GoogleAIBackend() });
const model = getGenerativeModel(ai, { mode: InferenceMode.ONLY_ON_DEVICE, onDeviceParams: { createOptions: io as never } });

const LM = (self as unknown as { LanguageModel?: { availability(o: unknown): Promise<string> } }).LanguageModel;
async function refresh() {
  const a = LM ? await LM.availability(io) : "no LanguageModel API in this browser";
  const el = $("avail"); el.textContent = a; el.className = "pill " + (a === "available" ? "ok" : a === "unavailable" || !LM ? "bad" : "");
  const n = $("net"); n.textContent = navigator.onLine ? "online" : "offline"; n.className = "pill " + (navigator.onLine ? "" : "ok");
  return a;
}
addEventListener("online", refresh); addEventListener("offline", refresh);
setInterval(refresh, 3000); refresh();

$("dl").onclick = async () => {
  const prog = $("prog") as HTMLProgressElement; prog.hidden = false;
  try {
    await model.initializeDeviceModel((p: number) => { prog.value = p; $("pct").textContent = Math.round(p * 100) + "%"; });
    log("Model ready.");
  } catch (e) { log("Download error: " + (e as Error).message); }
  refresh();
};

const QUESTIONS = [
  "In one sentence: why does Saturn look like a bright star to the naked eye?",
  "In one sentence: what is the brightest star in the night sky?",
  "In one sentence: why can the ISS be seen only shortly after sunset or before sunrise?",
];
let qi = 0;
$("ask").onclick = async () => {
  const q = QUESTIONS[qi++ % QUESTIONS.length];
  const t = performance.now();
  log(`… ${navigator.onLine ? "online" : "OFFLINE"} · asking: ${q}`);
  try {
    const r = await model.generateContent(q);
    log(`✓ ${navigator.onLine ? "online" : "OFFLINE"} · ${r.response.inferenceSource} · ${Math.round(performance.now() - t)} ms\n  ${r.response.text().trim()}\n`);
  } catch (e) { log(`✗ ${navigator.onLine ? "online" : "OFFLINE"} · error: ${(e as Error).message}\n`); }
};
