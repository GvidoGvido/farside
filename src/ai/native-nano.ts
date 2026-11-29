// Gemini Nano on Android phones. No phone browser offers Chrome's Prompt API (the LanguageModel global), so in the
// Android app (Capacitor) this stands in for it, backed by the native GeminiNano plugin (android/…/GeminiNanoPlugin.java),
// which runs Gemini Nano on the device through ML Kit's GenAI Prompt API (Android's AICore). Everything above it, the
// guide and Firebase AI Logic's on-device path, then works unchanged: answers are labelled on-device and need no
// connection once the model is on the phone.
//
// Imported first in the app's entry (src/universe/index.ts): Firebase looks for `LanguageModel` when the guide is made.
import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";

type Status = "available" | "downloadable" | "downloading" | "unavailable";
type NanoPlugin = {
  status(): Promise<{ status: Status }>;
  download(): Promise<void>;
  warmup(): Promise<void>;
  generate(o: { id: string; system: string; prompt: string; temperature?: number; topK?: number; maxOutputTokens?: number; stream: boolean }): Promise<{ text: string }>;
  cancel(o: { id: string }): Promise<void>;
  addListener(ev: "chunk", f: (e: { id: string; text: string }) => void): Promise<PluginListenerHandle>;
  addListener(ev: "download", f: (e: { bytes: number; total: number; done?: boolean; error?: string }) => void): Promise<PluginListenerHandle>;
};

type Msg = string | { role: string; content: string | { type: string; value: unknown }[] }[];
type CreateOpts = { initialPrompts?: { role: string; content: string }[]; temperature?: number; topK?: number; monitor?: (m: EventTarget) => void; signal?: AbortSignal };
type PromptOpts = { responseConstraint?: object; signal?: AbortSignal };

/** The text of a prompt as Chrome's API takes it (a string, or messages with text parts). */
function textOf(m: Msg): string {
  if (typeof m === "string") return m;
  return m.map((x) => (typeof x.content === "string" ? x.content : x.content.filter((c) => c.type === "text").map((c) => String(c.value)).join("\n"))).join("\n\n");
}
/** ML Kit's on-device model has no JSON-schema constraint (typed output needs generated classes): the schema goes into
 *  the instruction instead, and the reply is trimmed to its JSON. */
function withSchema(system: string, schema?: object) {
  return schema ? `${system}\n\nReply with only a JSON object that matches this JSON schema, nothing before or after it:\n${JSON.stringify(schema)}` : system;
}
function jsonOnly(t: string) {
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

let seq = 0;
export function installNativeNano() {
  const g = globalThis as unknown as { LanguageModel?: unknown };
  if (g.LanguageModel || !Capacitor.isNativePlatform() || Capacitor.getPlatform() !== "android" || !Capacitor.isPluginAvailable("GeminiNano")) return false;
  const nano = registerPlugin<NanoPlugin>("GeminiNano");
  const chunks = new Map<string, (t: string) => void>();
  void nano.addListener("chunk", (e) => chunks.get(e.id)?.(e.text));
  let downloading: Promise<void> | null = null;
  const progress = new Set<(bytes: number, total: number) => void>();
  void nano.addListener("download", (e) => { for (const f of progress) f(e.bytes, e.total); });
  // ML Kit reports bytes (and the size when the download starts), Chrome a fraction of 1
  const ABOUT = 3e9;
  async function ensureModel(monitor?: (m: EventTarget) => void) {
    const { status } = await nano.status();
    if (status === "available") return;
    if (status === "unavailable") throw new DOMException("Gemini Nano isn't available on this phone", "NotSupportedError");
    const target = new EventTarget(); monitor?.(target);
    const tell = (b: number, total: number) => { const e = new Event("downloadprogress") as Event & { loaded: number; total: number }; e.loaded = Math.min(0.99, b / (total > 0 ? total : ABOUT)); e.total = 1; target.dispatchEvent(e); };
    progress.add(tell);
    try { await (downloading ??= nano.download().finally(() => { downloading = null; })); } finally { progress.delete(tell); }
  }

  const LanguageModel = {
    async availability(): Promise<Status> { try { return (await nano.status()).status; } catch { return "unavailable"; } },
    async params() { return { defaultTopK: 3, maxTopK: 40, defaultTemperature: 1, maxTemperature: 2 }; },
    async create(o: CreateOpts = {}) {
      await ensureModel(o.monitor);
      const system = (o.initialPrompts ?? []).filter((p) => p.role === "system").map((p) => p.content).join("\n\n");
      const history = (o.initialPrompts ?? []).filter((p) => p.role !== "system").map((p) => `${p.role === "assistant" ? "Answer" : "Question"}: ${p.content}`).join("\n\n");
      const base = { temperature: o.temperature, topK: o.topK };
      const run = (m: Msg, p: PromptOpts, onChunk?: (t: string) => void) => {
        const id = `n${++seq}`;
        const prompt = (history ? history + "\n\n" : "") + textOf(m);
        // (whether ML Kit sends each new piece or the whole text so far, only the new part is passed on)
        let sofar = "";
        if (onChunk) chunks.set(id, (t) => { const d = t.startsWith(sofar) && sofar ? t.slice(sofar.length) : t; sofar = t.startsWith(sofar) && sofar ? t : sofar + t; if (d) onChunk(d); });
        const abort = () => void nano.cancel({ id });
        p.signal?.addEventListener("abort", abort, { once: true });
        return nano.generate({ id, system: withSchema(system, p.responseConstraint), prompt, ...base, maxOutputTokens: 1024, stream: !!onChunk })
          .then((r) => (p.responseConstraint ? jsonOnly(r.text) : r.text))
          .finally(() => { chunks.delete(id); p.signal?.removeEventListener("abort", abort); });
      };
      return {
        async prompt(m: Msg, p: PromptOpts = {}) { return run(m, p); },
        promptStreaming(m: Msg, p: PromptOpts = {}) {
          // structured replies come whole (trimmed to their JSON); plain text streams as it is written
          if (p.responseConstraint) return new ReadableStream<string>({ async start(c) { try { c.enqueue(await run(m, p)); c.close(); } catch (e) { c.error(e); } } });
          return new ReadableStream<string>({ start(c) { run(m, p, (t) => c.enqueue(t)).then(() => c.close(), (e) => c.error(e)); } });
        },
        async measureInputUsage(m: Msg) { return Math.ceil(textOf(m).length / 4); },
        inputQuota: 4000,
        destroy() { /* ML Kit keeps one model for the app */ },
        clone() { return this; },
      };
    },
  };
  g.LanguageModel = LanguageModel;
  // loaded into memory early so the first question isn't the slow one
  void nano.status().then((s) => { if (s.status === "available") void nano.warmup(); }).catch(() => {});
  return true;
}

installNativeNano();
