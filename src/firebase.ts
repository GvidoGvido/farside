// Firebase setup shared by the whole app: one app, App Check, and the AI Logic service.
import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, AgentPlatformBackend } from "firebase/ai";
import { firebaseConfig, recaptchaSiteKey } from "./firebase-config";

// Local development only: a registered App Check debug token from .env.local (never committed).
// The branch is compiled out of production builds, so the token can't leak into the hosted app.
if (import.meta.env.DEV && import.meta.env.VITE_APPCHECK_DEBUG_TOKEN) {
  (self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN: string }).FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN;
}

// Chrome's LanguageModel.availability() can go silent: with no connection, or in a fresh profile before its first
// check. Firebase AI Logic waits on it before choosing between Gemini Nano and the cloud, so a silent Chrome held up the
// cloud answer too. Capped here, before any model is made: Chrome's answer if it comes within 2.5 s, else the last one
// it gave on this device, else "unavailable" (then the cloud answers).
{
  const LM = (globalThis as unknown as { LanguageModel?: { availability(o?: unknown): Promise<string>; __capped?: boolean } }).LanguageModel;
  if (LM?.availability && !LM.__capped) {
    const asked = LM.availability.bind(LM);
    LM.availability = (o?: unknown) => {
      const real = asked(o).then((a) => { try { localStorage.setItem("fs-nano", a); } catch { /* blocked */ } return a; }, () => "unavailable");
      const fallback = new Promise<string>((r) => setTimeout(() => { let last: string | null = null; try { last = localStorage.getItem("fs-nano"); } catch { /* blocked */ } r(last ?? "unavailable"); }, 2500));
      return Promise.race([real, fallback]);
    };
    LM.__capped = true;
  }
}

export const app = initializeApp(firebaseConfig);

// App Check is required by Firebase AI Logic for every cloud request. On-device requests never touch the network.
export const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
  isTokenAutoRefreshEnabled: true,
});

// The cloud half of hybrid inference: Gemini through Vertex AI (the SDK calls it Agent Platform), billed per use to the project's Cloud billing (the Gemini
// Developer API's prepaid credits ran out); on-device answers (Gemini Nano) are unaffected and cost nothing.
export const ai = getAI(app, { backend: new AgentPlatformBackend("global") });
