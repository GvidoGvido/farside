// Dev harness for the guide pipeline: shows each step and where it ran. Not the product UI.
import { ai } from "../src/firebase";
import { createGuide, type Answer } from "../src/ai/guide";

const guide = createGuide(ai);
const $ = (id: string) => document.getElementById(id)!;
let observer = { lat: 56.9496, lon: 24.1052, elevationM: 10 }; // Riga until the browser shares a location
let place = "Riga (default)";
navigator.geolocation?.getCurrentPosition((p) => { observer = { lat: p.coords.latitude, lon: p.coords.longitude, elevationM: p.coords.altitude ?? 0 }; place = `${p.coords.latitude.toFixed(2)}, ${p.coords.longitude.toFixed(2)}`; status(); }, () => {}, { timeout: 5000 });

const LM = (self as unknown as { LanguageModel?: { availability(o: unknown): Promise<string> } }).LanguageModel;
async function status() {
  const a = LM ? await LM.availability({ expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] }) : "not in this browser";
  $("status").innerHTML = `<span class="tag">Location: ${place}</span><span class="tag">On-device model: ${a}</span><span class="tag">${navigator.onLine ? "online" : "offline"}</span>`;
}
addEventListener("online", status); addEventListener("offline", status); status();

const label = (s: string) => (s === "on_device" ? "On-device" : s === "in_cloud" ? "Cloud" : "Rules (no model)");
function render(a: Answer) {
  const el = document.createElement("div");
  el.className = "card";
  el.innerHTML = `<div style="color:#9aa3b5;font-size:13px">${a.question}</div>
    <div class="answer"></div>
    <div class="tags">
      <span class="tag ${a.understood.source}">Understood · ${label(a.understood.source)} · ${a.understood.ms} ms</span>
      <span class="tag ${a.answered.source}">Answered · ${label(a.answered.source)} · ${a.answered.ms} ms</span>
      <span class="tag">${a.action.intent}${a.action.target !== "none" ? " · " + a.action.target : ""}${a.action.near !== "none" ? " · near " + a.action.near : ""}${a.action.when !== "now" ? " · " + a.action.when : ""}</span>
    </div>
    <details><summary class="tags">Facts and sources</summary><pre></pre></details>`;
  el.querySelector(".answer")!.textContent = a.text;
  el.querySelector("pre")!.textContent = JSON.stringify(a.facts, null, 2) + (a.understood.error || a.answered.error ? `\n\nerrors: ${a.understood.error ?? ""} ${a.answered.error ?? ""}` : "");
  $("out").prepend(el);
}

async function ask(q: string) {
  if (!q.trim()) return;
  const t = performance.now();
  let firstText = 0;
  const a = await guide.ask(q, observer, { on: { text: () => { if (!firstText) firstText = Math.round(performance.now() - t); } } });
  (a as unknown as { firstTextMs: number }).firstTextMs = firstText;
  render(a);
  (window as unknown as { __last: Answer }).__last = a;
}
$("f").addEventListener("submit", (e) => { e.preventDefault(); const q = ($("q") as HTMLInputElement).value; ($("q") as HTMLInputElement).value = ""; ask(q); });
for (const q of ["Where is Saturn?", "What's that bright thing near the Moon?", "When does Jupiter rise?", "What can I see tonight?", "Why does Saturn have rings?"]) {
  const b = document.createElement("button"); b.textContent = q; b.onclick = () => ask(q); $("chips").append(b);
}
(window as unknown as { __ask: typeof ask }).__ask = ask;
