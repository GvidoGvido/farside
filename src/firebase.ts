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

export const app = initializeApp(firebaseConfig);

// App Check is required by Firebase AI Logic for every cloud request. On-device requests never touch the network.
export const appCheck = initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(recaptchaSiteKey),
  isTokenAutoRefreshEnabled: true,
});

// The cloud half of hybrid inference: Gemini through Vertex AI (the SDK calls it Agent Platform), billed per use to the project's Cloud billing (the Gemini
// Developer API's prepaid credits ran out); on-device answers (Gemini Nano) are unaffected and cost nothing.
export const ai = getAI(app, { backend: new AgentPlatformBackend("global") });
