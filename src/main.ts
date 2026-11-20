// Farside: the live sky, the guide and the answer card, wired together.
import { ai } from "./firebase";
import { createGuide, type Source } from "./ai/guide";
import { SkyView, loadStars, type LabelInfo } from "./sky/view";
import type { Facts } from "./engine/facts";
import type { Action } from "./ai/action";
import type { Observer, SolarSystemBody } from "./engine/sky";
import { SOLAR_SYSTEM } from "./engine/sky";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const DEFAULT = { observer: { lat: 56.9496, lon: 24.1052, elevationM: 10 }, label: "Riga" };

// ---------------------------------------------------------------- location
let observer: Observer = DEFAULT.observer;
let placeLabel = DEFAULT.label + " (approximate)";
function showWhere() {
  const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  $("where").innerHTML = `<span class="dot"></span><span>${placeLabel} · ${t}</span>`;
}
navigator.geolocation?.getCurrentPosition(
  (p) => {
    observer = { lat: p.coords.latitude, lon: p.coords.longitude, elevationM: p.coords.altitude ?? 0 };
    placeLabel = `${Math.abs(p.coords.latitude).toFixed(1)}°${p.coords.latitude >= 0 ? "N" : "S"} ${Math.abs(p.coords.longitude).toFixed(1)}°${p.coords.longitude >= 0 ? "E" : "W"}`;
    sky.observer = observer;
    sky.update();
    showWhere();
  },
  () => showWhere(),
  { timeout: 8000, maximumAge: 600000 },
);

// ---------------------------------------------------------------- sky
const sky = new SkyView($<HTMLCanvasElement>("sky"), observer);
sky.update();
loadStars().then((cat) => sky.setStars(cat));
const labelsEl = $("labels");
const labelEls = new Map<string, HTMLDivElement>();
let focused: string | null = null;
sky.onLabels = (labels) => {
  const seen = new Set<string>();
  for (const l of labels) {
    if (!l.visible) continue;
    seen.add(l.id);
    let el = labelEls.get(l.id);
    if (!el) {
      el = document.createElement("div");
      el.className = "label " + l.kind;
      el.textContent = l.text;
      labelsEl.append(el);
      labelEls.set(l.id, el);
    }
    el.classList.toggle("target", l.id === focused);
    el.style.left = `${l.x}px`;
    el.style.top = `${l.y}px`;
    el.style.opacity = labelOpacity(l);
  }
  for (const [id, el] of labelEls) if (!seen.has(id)) el.style.opacity = "0";
};
const labelOpacity = (l: LabelInfo) => (l.kind === "planet" ? "1" : l.kind === "compass" ? "1" : "0.9");

let lastUpdate = 0;
function frame(now: number) {
  if (now - lastUpdate > 1000) {
    sky.time = new Date();
    sky.update();
    lastUpdate = now;
  }
  sky.render(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(showWhere, 30000);
showWhere();

// ---------------------------------------------------------------- AI status
const guide = createGuide(ai);
const LANG = [{ type: "text", languages: ["en"] }];
const LM = (self as unknown as { LanguageModel?: { availability(o: unknown): Promise<string> } }).LanguageModel;
async function showAi() {
  const pill = $("ai");
  const a = LM ? await LM.availability({ expectedInputs: LANG, expectedOutputs: LANG }).catch(() => "unavailable") : "unavailable";
  if (a === "available") {
    pill.className = "pill device";
    pill.innerHTML = `<span class="dot"></span><span>On-device AI · works offline</span>`;
  } else if (a === "downloadable" || a === "downloading") {
    pill.className = "pill";
    pill.innerHTML = `<span class="dot"></span><span>Cloud AI ·</span><button id="dl">${a === "downloading" ? "downloading on-device AI…" : "get on-device AI"}</button>`;
    $("dl").onclick = () => {
      $("dl").textContent = "downloading on-device AI…";
      guide.prepare((f) => { const b = document.getElementById("dl"); if (b) b.textContent = `downloading on-device AI… ${Math.round(f * 100)}%`; }).then(showAi, showAi);
    };
  } else {
    pill.className = "pill cloud";
    pill.innerHTML = `<span class="dot"></span><span>${navigator.onLine ? "Cloud AI" : "Offline · sky only"}</span>`;
  }
}
showAi();
addEventListener("online", showAi);
addEventListener("offline", showAi);

// ---------------------------------------------------------------- answer card
const SOURCE_LABEL: Record<Source | "engine", string> = { on_device: "On-device", in_cloud: "Cloud", rules: "Instant", engine: "Sky engine" };
const fmtMs = (ms: number) => (ms < 1000 ? `${Math.max(1, Math.round(ms))} ms` : `${(ms / 1000).toFixed(1)} s`);

function card(question: string) {
  const el = document.createElement("section");
  el.className = "card";
  el.innerHTML = `
    <div class="q"></div>
    <div class="steps">
      <div class="step active" data-s="understand"><span class="ind"></span><span class="what">Understanding the question</span><span class="tag"></span></div>
      <div class="step" data-s="compute"><span class="ind"></span><span class="what">Computing positions</span><span class="tag"></span></div>
      <div class="step" data-s="answer"><span class="ind"></span><span class="what">Writing the answer</span><span class="tag"></span></div>
    </div>
    <div class="answer"><span class="caret"></span></div>
    <div class="sources" hidden></div>`;
  el.querySelector(".q")!.textContent = question;
  const step = (s: string) => el.querySelector<HTMLElement>(`[data-s="${s}"]`)!;
  const set = (s: string, state: "active" | "done", what?: string, tag?: { text: string; cls: string }) => {
    const n = step(s);
    n.className = "step " + state;
    if (what) n.querySelector(".what")!.textContent = what;
    if (tag) { const t = n.querySelector(".tag")!; t.textContent = tag.text; t.className = "tag " + tag.cls; }
  };
  return { el, set, answer: el.querySelector<HTMLElement>(".answer")!, sources: el.querySelector<HTMLElement>(".sources")! };
}

function describeAction(a: Action): string {
  const t = a.target !== "none" ? a.target : null;
  switch (a.intent) {
    case "where": return t ? `Looking for ${t}` : "Looking for it";
    case "identify": return a.near !== "none" ? `Looking near the ${a.near}` : a.direction !== "none" ? `Looking ${a.direction === "overhead" ? "overhead" : "toward " + a.direction}` : "Identifying what you see";
    case "rise_set": return t ? `Rise and set times for ${t}` : "Rise and set times";
    case "tonight": return "What's worth seeing";
    case "brightest": return "Finding the brightest";
    case "travel": return t ? `Trip to ${t}` : "Planning a trip";
    case "explain": return t ? `About ${t}` : "Understanding the question";
    default: return "Understood";
  }
}

/** Which body the facts point at, so the sky can turn there while the answer is still being written. */
function focusTarget(f: Facts): SolarSystemBody | null {
  const name = (f.body as { name?: string } | undefined)?.name ?? (typeof f.body === "string" ? f.body : undefined)
    ?? (f.candidates as { name: string }[] | undefined)?.[0]?.name ?? (f.visible_now as { name: string }[] | undefined)?.[0]?.name;
  return name && (SOLAR_SYSTEM as readonly string[]).includes(name) ? (name as SolarSystemBody) : null;
}
function summarize(f: Facts, target: SolarSystemBody | null): string {
  if (!target) return f.sky ? `Sky: ${f.sky}` : "Computed";
  const p = sky.bodyPosition(target);
  const dir = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(((p.az % 360) + 360) % 360 / 45) % 8];
  return p.altApparent > 0 ? `${target} · ${p.altApparent.toFixed(1)}° above ${dir} · mag ${p.mag.toFixed(1)}` : `${target} · below the horizon (${dir})`;
}

let busy = false;
async function ask(question: string) {
  question = question.trim();
  if (!question || busy) return;
  busy = true;
  $<HTMLButtonElement>("go").disabled = true;
  const c = card(question);
  const cards = $("cards");
  cards.replaceChildren(c.el);
  const t0 = performance.now();
  let tUnderstood = t0, tFacts = t0;
  await guide.ask(question, observer, {
    on: {
      understood: (action, s) => {
        tUnderstood = performance.now();
        c.set("understand", "done", describeAction(action), { text: `${SOURCE_LABEL[s.source]} · ${fmtMs(s.ms)}`, cls: s.source });
        c.set("compute", "active");
      },
      facts: (f) => {
        tFacts = performance.now();
        const target = focusTarget(f);
        if (target) { focused = target; sky.focus(target); } else { focused = null; sky.clearHighlight(); }
        c.set("compute", "done", summarize(f, target), { text: `${SOURCE_LABEL.engine} · ${fmtMs(tFacts - tUnderstood)}`, cls: "engine" });
        c.set("answer", "active");
      },
      text: (soFar) => {
        c.answer.textContent = soFar;
        const caret = document.createElement("span");
        caret.className = "caret";
        c.answer.append(caret);
      },
      done: (a) => {
        c.answer.textContent = a.text;
        c.set("answer", "done", "Answer", { text: `${SOURCE_LABEL[a.answered.source]} · ${fmtMs(performance.now() - tFacts)}`, cls: a.answered.source });
        c.sources.hidden = false;
        c.sources.textContent = "Based on: " + (a.facts.sources as string[]).join(" · ");
      },
    },
  });
  busy = false;
  $<HTMLButtonElement>("go").disabled = false;
}

$("ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const q = $<HTMLInputElement>("q");
  ask(q.value);
  q.value = "";
});
for (const q of ["What can I see tonight?", "Where is Saturn?", "What's the bright one near the Moon?", "When does Jupiter rise?"]) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = q;
  b.onclick = () => ask(q);
  $("chips").append(b);
}
(window as unknown as { __ask: typeof ask }).__ask = ask;
