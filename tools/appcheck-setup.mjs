// Sets up Firebase App Check for the Farside web app through Google's APIs, using the Firebase CLI login
// (npx firebase-tools login). Idempotent: safe to re-run, it only adds what's missing.
//
//   node tools/appcheck-setup.mjs            debug token + reCAPTCHA Enterprise key + App Check provider
//   node tools/appcheck-setup.mjs --status   only show the current state
//   DOMAINS=localhost,farside.app node tools/appcheck-setup.mjs   also update the key's allowed domains
//
// reCAPTCHA v3 is no longer accepted for new App Check setups, so this uses reCAPTCHA Enterprise
// (Google Cloud Fraud Defense). The debug token comes from .env.local (git-ignored) and is for local development only.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const auth = require("firebase-tools/lib/auth");
const scopes = require("firebase-tools/lib/scopes");

const PROJECT = "farside-c6165";
const APP = "1:768495015480:web:446114a0012e26e30ff8cd";
const APPCHECK = `https://firebaseappcheck.googleapis.com/v1/projects/${PROJECT}/apps/${APP}`;
const RECAPTCHA = `https://recaptchaenterprise.googleapis.com/v1/projects/${PROJECT}`;
const KEY_NAME = "farside-web";
const domains = (process.env.DOMAINS || "localhost").split(",").map((d) => d.trim()).filter(Boolean);

const account = auth.getGlobalDefaultAccount();
if (!account) throw new Error("Not logged in. Run: npx firebase-tools login");
const { access_token: token } = await auth.getAccessToken(account.tokens.refresh_token, [scopes.CLOUD_PLATFORM, scopes.FIREBASE_PLATFORM]);

async function api(method, url, body) {
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "x-goog-user-project": PROJECT },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  const json = text ? JSON.parse(text) : {};
  if (!r.ok) throw new Error(`${method} ${url.split("?")[0].split("/").slice(-2).join("/")} → ${r.status} ${json.error?.status || ""}: ${json.error?.message || text}`);
  return json;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function status() {
  const tokens = await api("GET", `${APPCHECK}/debugTokens`).catch((e) => ({ error: e.message }));
  const ent = await api("GET", `${APPCHECK}/recaptchaEnterpriseConfig`).catch((e) => ({ error: e.message }));
  console.log("State:", JSON.stringify({ debugTokens: (tokens.debugTokens || []).map((t) => t.displayName), recaptchaEnterpriseSiteKey: ent.siteKey || ent.error || null }));
  return ent.siteKey;
}

console.log(`Account: ${account.user.email} · project ${PROJECT}`);
if (process.argv.includes("--status")) { await status(); process.exit(0); }

// 1. Debug token for local development
const env = readFileSync(new URL("../.env.local", import.meta.url), "utf8");
const debug = env.match(/^VITE_APPCHECK_DEBUG_TOKEN=(.+)$/m)?.[1].trim();
if (!debug) throw new Error("No VITE_APPCHECK_DEBUG_TOKEN in .env.local");
const existing = (await api("GET", `${APPCHECK}/debugTokens`)).debugTokens || [];
if (existing.some((t) => t.displayName === "gvido-mac-dev")) console.log("1. Debug token: already there");
else { await api("POST", `${APPCHECK}/debugTokens`, { displayName: "gvido-mac-dev", token: debug }); console.log("1. Debug token: added"); }

// 2. reCAPTCHA Enterprise API on the project
const svc = `https://serviceusage.googleapis.com/v1/projects/${PROJECT}/services/recaptchaenterprise.googleapis.com`;
if ((await api("GET", svc)).state !== "ENABLED") {
  let op = await api("POST", `${svc}:enable`, {});
  while (op.name && !op.done) { await sleep(3000); op = await api("GET", `https://serviceusage.googleapis.com/v1/${op.name}`); }
  if (op.error) throw new Error("Enabling reCAPTCHA Enterprise failed: " + op.error.message);
  console.log("2. reCAPTCHA Enterprise API: enabled");
} else console.log("2. reCAPTCHA Enterprise API: already enabled");

// 3. A score-based web key for Farside's domains
const keys = (await api("GET", `${RECAPTCHA}/keys`)).keys || [];
let key = keys.find((k) => k.displayName === KEY_NAME);
if (!key) {
  key = await api("POST", `${RECAPTCHA}/keys`, { displayName: KEY_NAME, webSettings: { integrationType: "SCORE", allowedDomains: domains } });
  console.log("3. reCAPTCHA Enterprise key: created for", domains.join(", "));
} else if (process.env.DOMAINS) {
  key = await api("PATCH", `https://recaptchaenterprise.googleapis.com/v1/${key.name}?updateMask=webSettings.allowedDomains`, { webSettings: { ...key.webSettings, allowedDomains: domains } });
  console.log("3. reCAPTCHA Enterprise key: domains set to", domains.join(", "));
} else console.log("3. reCAPTCHA Enterprise key: already there, domains", (key.webSettings?.allowedDomains || []).join(", "));
const siteKey = key.name.split("/").pop();

// 4. Register it as the App Check provider for the web app
await api("PATCH", `${APPCHECK}/recaptchaEnterpriseConfig?updateMask=siteKey`, { siteKey });
console.log("4. App Check provider: reCAPTCHA Enterprise, site key", siteKey);
await status();
