import { arrive } from '../app/veil';
import { World } from '@iwsdk/core';
import projectOptions from 'virtual:iwsdk-project';
import * as THREE from 'three';
import { loadData } from './data.js';
import { fontsReady } from './text.js';
import { ParallaxSystem, setContext } from './app.js';
import { sfx } from './sfx.js';
import type { Observer } from './astro.js';
import { isPhone, startPhoneAR, stopPhoneAR } from './phone.js';
import { initShell } from '../app/shell.js';
import { initMobile } from '../app/mobile.js';
import { setInputMode } from './wording.js';
import { keepHome, lastSaved, registerOffline, wireOfflinePill, wireSaveButton } from '../app/offline.js';

// Timezone → approximate observer, used when GPS is declined or unavailable.
const TZ: Record<string, [number, number, string]> = {
  'Europe/Berlin': [52.52, 13.4, 'Berlin'], 'Europe/Riga': [56.95, 24.11, 'Riga'], 'Europe/London': [51.5, -0.12, 'London'], 'Europe/Paris': [48.86, 2.35, 'Paris'], 'Europe/Madrid': [40.42, -3.7, 'Madrid'], 'Europe/Rome': [41.9, 12.5, 'Rome'], 'Europe/Amsterdam': [52.37, 4.9, 'Amsterdam'], 'Europe/Stockholm': [59.33, 18.07, 'Stockholm'], 'Europe/Warsaw': [52.23, 21.01, 'Warsaw'], 'Europe/Vilnius': [54.69, 25.28, 'Vilnius'], 'Europe/Tallinn': [59.44, 24.75, 'Tallinn'], 'Europe/Helsinki': [60.17, 24.94, 'Helsinki'], 'Europe/Kyiv': [50.45, 30.52, 'Kyiv'], 'Europe/Istanbul': [41.01, 28.98, 'Istanbul'], 'Europe/Zurich': [47.37, 8.54, 'Zürich'], 'Europe/Vienna': [48.21, 16.37, 'Vienna'], 'Europe/Dublin': [53.35, -6.26, 'Dublin'], 'Europe/Lisbon': [38.72, -9.14, 'Lisbon'],
  'America/New_York': [40.71, -74.0, 'New York'], 'America/Chicago': [41.88, -87.63, 'Chicago'], 'America/Denver': [39.74, -104.99, 'Denver'], 'America/Los_Angeles': [34.05, -118.24, 'Los Angeles'], 'America/Phoenix': [33.45, -112.07, 'Phoenix'], 'America/Toronto': [43.65, -79.38, 'Toronto'], 'America/Vancouver': [49.28, -123.12, 'Vancouver'], 'America/Mexico_City': [19.43, -99.13, 'Mexico City'], 'America/Sao_Paulo': [-23.55, -46.63, 'São Paulo'], 'America/Argentina/Buenos_Aires': [-34.6, -58.38, 'Buenos Aires'], 'America/Santiago': [-33.45, -70.67, 'Santiago'],
  'Asia/Tokyo': [35.68, 139.69, 'Tokyo'], 'Asia/Seoul': [37.57, 126.98, 'Seoul'], 'Asia/Shanghai': [31.23, 121.47, 'Shanghai'], 'Asia/Singapore': [1.35, 103.82, 'Singapore'], 'Asia/Kolkata': [28.61, 77.21, 'Delhi'], 'Asia/Dubai': [25.2, 55.27, 'Dubai'], 'Asia/Jerusalem': [31.77, 35.21, 'Jerusalem'], 'Asia/Bangkok': [13.76, 100.5, 'Bangkok'],
  'Australia/Sydney': [-33.87, 151.21, 'Sydney'], 'Australia/Melbourne': [-37.81, 144.96, 'Melbourne'], 'Pacific/Auckland': [-36.85, 174.76, 'Auckland'], 'Africa/Johannesburg': [-26.2, 28.05, 'Johannesburg'], 'Africa/Cairo': [30.04, 31.24, 'Cairo'], 'Africa/Lagos': [6.52, 3.38, 'Lagos'],
};
function guessObserver(): Observer {
  try { const p = JSON.parse(localStorage.getItem('fs-place') || 'null'); if (p && isFinite(p.lat) && isFinite(p.lon)) return { lat: p.lat, lon: p.lon, label: p.label, source: 'saved' }; } catch { /* none */ }
  // no connection: start where you saved last (a GPS fix still replaces it, and GPS works offline on phones)
  const sv = navigator.onLine ? null : lastSaved();
  if (sv) return { lat: sv.lat, lon: sv.lon, label: `${sv.label} (saved, offline)`, source: 'offline' };
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const hit = TZ[tz];
  if (hit) return { lat: hit[0], lon: hit[1], label: `${hit[2]} (from your timezone)`, source: 'timezone' };
  const off = -new Date().getTimezoneOffset() / 60;
  return { lat: 45, lon: off * 15, label: `${off >= 0 ? 'UTC+' : 'UTC'}${off} longitude band`, source: 'default' };
}
function gps(): Promise<Observer | null> {
  return new Promise((res) => {
    if (!navigator.geolocation) return res(null);
    const t = setTimeout(() => res(null), 9500);
    navigator.geolocation.getCurrentPosition(
      (p) => { clearTimeout(t); res({ lat: p.coords.latitude, lon: p.coords.longitude, label: `${p.coords.latitude.toFixed(2)}°, ${p.coords.longitude.toFixed(2)}° (GPS)`, source: 'gps' }); },
      () => { clearTimeout(t); res(null); }, { enableHighAccuracy: true, maximumAge: 60e3, timeout: 9000 });
  });
}

/** Approximate place from your network (city level), when the browser gives no GPS. */
async function ipPlace(): Promise<Observer | null> {
  try {
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 5000);
    const j = await (await fetch('https://get.geojs.io/v1/ip/geo.json', { signal: ctl.signal })).json();
    const lat = +j.latitude, lon = +j.longitude; if (!isFinite(lat) || !isFinite(lon)) return null;
    return { lat, lon, label: `${j.city || j.region || 'near you'} (approx., from your network)`, source: 'default' };
  } catch { return null; }
}
/** Lets you name your town (Open-Meteo geocoding: only what you type is sent); remembered. */
export function placeSearch(into: HTMLElement, obs: Observer, after?: (label: string) => void) {
  if (into.querySelector('input')) return;
  const prev = into.textContent || '';
  const inp = document.createElement('input'); inp.placeholder = 'Your town or city'; inp.className = 'obs-input'; into.textContent = ''; into.append(inp); inp.focus();
  const done = (label: string) => { into.textContent = label; after?.(label); };
  inp.addEventListener('keydown', async (k) => {
    k.stopPropagation();
    if (k.key === 'Escape') return done(prev);
    if (k.key !== 'Enter' || !inp.value.trim()) return;
    try {
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&format=json&name=${encodeURIComponent(inp.value.trim())}`);
      const hit = (await r.json()).results?.[0];
      if (!hit) { inp.value = ''; inp.placeholder = 'Not found, try again'; return; }
      const label = [hit.name, hit.admin1, hit.country_code].filter(Boolean).join(', ');
      Object.assign(obs, { lat: hit.latitude, lon: hit.longitude, label, source: 'saved' });
      try { localStorage.setItem('fs-place', JSON.stringify({ lat: hit.latitude, lon: hit.longitude, label })); } catch { /* blocked */ }
      done(label);
    } catch { inp.placeholder = 'Offline, try later'; }
  });
  inp.addEventListener('blur', () => setTimeout(() => { if (into.contains(inp)) done(prev); }, 200));
}

const $ = (id: string) => document.getElementById(id)!;
registerOffline();
initMobile({ phone: isPhone() });
let ctxObs: Observer;
const container = $('scene-container') as HTMLDivElement;
const meta = $('meta');
// surface any failure on the landing screen instead of freezing on "locating…"
const fail = (m: string) => { meta.innerHTML = `<span style="color:#ff6a4d">Could not start: ${m}</span><br>Try a hard refresh (Cmd+Shift+R).`; };
// only our own scripts count: browser extensions also throw into this page, and those are not our failures
const ours = (file?: string) => !file || file.startsWith(location.origin);
// a stale page after an update asks for code files that no longer exist: reload once to pick up the new version
const staleBuild = (m: string) => /dynamically imported module|Importing a module script failed|error loading dynamically/i.test(m);
const reloadOnce = () => { try { if (sessionStorage.getItem('px-reloaded')) return false; sessionStorage.setItem('px-reloaded', '1'); } catch { return false; } location.reload(); return true; };
setTimeout(() => { try { sessionStorage.removeItem('px-reloaded'); } catch { /* ignore */ } }, 15000);
window.addEventListener('vite:preloadError', (e) => { e.preventDefault(); reloadOnce(); });
window.addEventListener('error', (e) => { if (staleBuild(e.message || '') && reloadOnce()) return; if (ours(e.filename)) fail(`${e.message} (${(e.filename || '').replace(location.origin, '')}:${e.lineno})`); else console.warn('ignored external error', e.message, e.filename); });
window.addEventListener('unhandledrejection', (e) => { const r = (e as PromiseRejectionEvent).reason; const st = String(r?.stack || ''); if (/chrome-extension:|moz-extension:|safari-web-extension:/.test(st)) return; if (staleBuild(String(r?.message || '')) && reloadOnce()) return; fail(String(r?.message || r)); });
($('preview') as HTMLButtonElement).disabled = true;

// the music starts on the start screen: browsers only allow sound after your first touch, click or key press
{ const go = () => { sfx.unlock(); const h = document.getElementById('soundhint'); if (h) { h.style.opacity = '0'; setTimeout(() => h.remove(), 1300); } for (const e of ['pointerdown', 'keydown', 'touchstart']) removeEventListener(e, go, true); };
  for (const e of ['pointerdown', 'keydown', 'touchstart']) addEventListener(e, go, true);
  (window as unknown as { __sfx: unknown }).__sfx = sfx; } // test hook

(async () => {
  // start immediately from the timezone; upgrade to GPS in the background if the user allows it
  const obs: Observer = guessObserver();
  meta.innerHTML = `observer <b id="obs" title="Change place">${obs.label}</b> · loading…`;
  // where you really are: a GPS fix (your coordinates) replaces any guess, a town you once typed included
  // You land where the device says you are (a valley or a mountain hut included): Explore waits a few seconds for the
  // fix; one that comes in later still moves you there, unless you have travelled somewhere since.
  let entered = false, fixed = false;
  const gpsP = gps().then((g) => {
    fixed = true; if (!g) return;
    const far = Math.hypot(g.lat - obs.lat, (g.lon - obs.lon) * Math.cos(g.lat * Math.PI / 180)) > 0.01; // ~1 km
    if (entered && (obs.source === 'travel' || !far)) return;
    Object.assign(obs, g); const o = document.getElementById('obs'); if (o) o.textContent = g.label;
    if (entered && far && !document.body.classList.contains('ar')) void arrive('Moving to where you are', 'Your position came in from the device: building your surroundings there', { minMs: 1200, at: { lat: g.lat, lon: g.lon } });
  });
  // GPS if the browser allows it; otherwise your network's city; the timezone guess only as a last resort
  if ((obs as { source?: string }).source !== 'saved') ipPlace().then((g) => { if (g && obs.source === 'timezone' && !entered) { Object.assign(obs, g); const o = document.getElementById('obs'); if (o) o.textContent = g.label; } });
  document.addEventListener('click', (e) => { const el = (e.target as HTMLElement).closest('#obs') as HTMLElement | null; if (el) placeSearch(el, obs); });
  const tl = new THREE.TextureLoader();
  const T = (f: string) => new Promise<THREE.Texture>((res) => tl.load(`${import.meta.env.BASE_URL}tex/${f}`, (t) => { t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; res(t); }, undefined, () => res(new THREE.Texture())));
  const [data, , tex] = await Promise.all([
    loadData((l) => { meta.innerHTML = `observer <b id="obs" title="Change place">${obs.label}</b><br>loading ${l}…`; }),
    fontsReady(),
    Promise.all(['moon', 'sun', 'mercury', 'venus_atmosphere', 'mars', 'jupiter', 'saturn', 'saturn_ring_alpha', 'uranus', 'neptune', 'earth_daymap'].map((n) => T(`2k_${n}.${n === 'saturn_ring_alpha' ? 'png' : 'jpg'}`)).concat([T('milkyway.jpg')]))
      .then(([moon, sun, mercury, venus, mars, jupiter, saturn, saturn_ring, uranus, neptune, earth, milkyway]) => ({ moon, sun, mercury, venus, mars, jupiter, saturn, saturn_ring, uranus, neptune, earth, milkyway })),
  ]);
  for (const id of ['M31', 'M42', 'M45', 'M44', 'M13', 'M8', 'M57', 'M1', 'M51', 'M81', 'NGC869', 'NGC3372']) (tex as Record<string, THREE.Texture>)['dso:' + id] = await new Promise<THREE.Texture>((res) => tl.load(`${import.meta.env.BASE_URL}dso/${id}.jpg`, (t) => { t.colorSpace = THREE.SRGBColorSpace; res(t); }, undefined, () => res(new THREE.Texture())));
  const world = await World.create(container, projectOptions);
  if (isPhone()) world.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.25)); // phones: fewer pixels, smooth frame rate
  world.renderer.setClearColor(0x000000, 0);
  if (!world.session) world.scene.background = new THREE.Color(0x030406);
  const px = Math.max(1, world.renderer.getPixelRatio());
  setContext({ world, data, tex, obs, px }); ctxObs = obs;
  world.registerSystem(ParallaxSystem);
  world.visibilityState.subscribe((v) => { world.scene.background = v === 'non-immersive' ? new THREE.Color(0x030406) : null; });

  meta.innerHTML = `observer <b id="obs" title="Change place">${obs.label}</b> <button type="button" class="obs-change" onclick="document.getElementById('obs').click()">not here? change</button><br><b>${data.meta.count.toLocaleString('en-US')}</b> stars · <b>${data.exo.planets.toLocaleString('en-US')}</b> exoplanets · <b>${data.tle.sats.length}</b> satellites · ephemeris ${data.eph.fetched.slice(0, 10)}<br>HYG v4.1 · NASA Exoplanet Archive · JPL Horizons · CelesTrak · CMB map ESA/Planck Collaboration · ground photo Poly Haven (CC0)`;
  // the position readout on the start screen, like an instrument's
  const fmtC = (v: number, p: string, n: string) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? p : n}`;
  const showCoord = () => { const c = document.getElementById('coord'); if (c) c.textContent = `${fmtC(obs.lat, 'N', 'S')} ${fmtC(obs.lon, 'E', 'W')}`; };
  showCoord(); setInterval(showCoord, 2000);
  const enter = $('enter') as HTMLButtonElement;
  enter.disabled = false;
  ($('preview') as HTMLButtonElement).disabled = false;
  // Farside is an app: on a laptop the sky opens on screen; on a phone it opens over the camera (AR), or on screen.
  const phone = isPhone();
  setInputMode(phone ? 'touch' : 'mouse');
  let arOn = false;
  const startAR = async () => {
    if (arOn) return true;
    const res = await startPhoneAR(world.camera, (absolute) => (window as unknown as { __px: { phoneMode(a: boolean): void } }).__px.phoneMode(absolute));
    if (!res.ok) { meta.innerHTML = `<span style="color:#ff6a4d">${res.why}</span>`; return false; }
    world.scene.background = null; world.renderer.setClearColor(0x000000, 0); setRd(+rd.value);
    arOn = true; return true;
  };
  const stopAR = () => {
    if (!arOn) return; arOn = false; stopPhoneAR();
    (window as unknown as { __px?: { leavePhone(): void } }).__px?.leavePhone();
  };
  let shellReady = false;
  const tIntro = $('travel-intro') as HTMLButtonElement;
  const open = async (ar: boolean) => {
    sfx.unlock();
    if (!fixed) { // the position first: building the wrong town and then moving is slower than a moment's wait
      for (const b of [enter, tIntro]) { b.disabled = true; } enter.textContent = 'Finding your position…';
      await Promise.race([gpsP, new Promise((r) => setTimeout(r, 7000))]);
      for (const b of [enter, tIntro]) { b.disabled = false; } enter.textContent = phone ? 'Explore with camera' : 'Explore here';
    }
    entered = true;
    if (ar && !(await startAR())) return;
    // on screen: wait for your surroundings to be built (tiles in view, the street found) before handing over
    if (!ar) await arrive('Building your surroundings', `${obs.label.replace(/\s*\(.*\)$/, '')} in 3D, with the sky and clouds over it`);
    document.body.classList.add('preview');
    if (ar) document.body.classList.add('ar');
    if (!shellReady) { shellReady = true; initShell({ obs, phone, startAR, stopAR, data }); keepHome({ ...obs }); }
  };
  enter.textContent = phone ? 'Explore with camera' : 'Explore here';
  // Travel: straight in, with the destinations open (on a phone, on screen rather than over the camera)
  tIntro.disabled = false;
  tIntro.onclick = async () => { await open(false); setTimeout(() => document.getElementById('q')?.focus(), 300); /* where to go opens over the ask bar */ };
  ($('preview') as HTMLButtonElement).hidden = !phone;
  enter.onclick = () => open(phone);
  // phone: how strongly the sky is laid over the camera image (remembered)
  const ov = $('overlay') as HTMLInputElement, canvasEl = world.renderer.domElement;
  const setOv = (v: number) => { canvasEl.style.opacity = String(v / 100); try { localStorage.setItem('px-overlay', String(v)); } catch { /* private mode */ } };
  try { const v = +(localStorage.getItem('px-overlay') || 100); ov.value = String(v); setOv(v); } catch { /* ignore */ }
  ov.oninput = () => setOv(+ov.value);
  const rd = $('roomdim') as HTMLInputElement;
  const setRd = (v: number) => { const px = (window as unknown as { __px?: { roomDim: number } }).__px; if (px) px.roomDim = v / 100; const cam = document.getElementById('phone-cam'); if (cam) cam.style.filter = `brightness(${(1 - v / 100).toFixed(2)})`; try { localStorage.setItem('px-room', String(v)); } catch { /* ignore */ } };
  try { const v = localStorage.getItem('px-room'); if (v != null) rd.value = v; } catch { /* ignore */ }
  rd.oninput = () => setRd(+rd.value); setTimeout(() => setRd(+rd.value), 500);
  $('preview').onclick = () => open(false);
  setTimeout(() => { const px = (window as unknown as { __px?: { seeThrough: boolean } }).__px; document.querySelector('#tools [data-id="through"]')?.classList.toggle('on', !!px?.seeThrough); }, 1500);
  try { document.querySelector('#tools [data-id="nightlight"]')?.classList.toggle('on', localStorage.getItem('fs-nightlight') === 'on'); } catch { /* blocked */ }
  const saveBtn = document.querySelector<HTMLButtonElement>('#tools [data-id="save"]');
  document.querySelectorAll<HTMLButtonElement>('#tools button').forEach((b) => (b.onclick = () => {
    const px = (window as unknown as { __px: { pressDock(id: string): void; toggleClouds(): boolean; toggleSeeThrough(): boolean; seeThrough: boolean } }).__px;
    if (b.dataset.id === 'clouds') { b.classList.toggle('on', px.toggleClouds()); return; } // Farside layers
    if (b.dataset.id === 'place') { const sm = b.querySelector('small') as HTMLElement; placeSearch(sm, ctxObs); return; }
    if (b.dataset.id === 'through') { b.classList.toggle('on', px.toggleSeeThrough()); return; }
    if (b.dataset.id === 'nightlight') { const bd = (window as unknown as { __bd?: { nightLight: boolean } }).__bd; if (bd) { bd.nightLight = !bd.nightLight; b.classList.toggle('on', bd.nightLight); try { localStorage.setItem('fs-nightlight', bd.nightLight ? 'on' : 'off'); } catch { /* blocked */ } } return; }
    if (b.dataset.id === 'save') return; // wired by wireSaveButton
    px.pressDock(b.dataset.id!);
  }));
  if (saveBtn) { const refresh = wireSaveButton(saveBtn, () => ctxObs); document.getElementById('layers-btn')?.addEventListener('click', refresh); }
  const offBtn = document.querySelector<HTMLButtonElement>('#off-btn');
  if (offBtn) wireOfflinePill(offBtn, () => ctxObs);
})().catch((e) => { console.error(e); fail(e?.message || String(e)); });
