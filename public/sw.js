// Farside's service worker: the app works with no connection.
//  · The app shell (every built file except the narrated voice) is cached on install from offline-manifest.json,
//    which the build writes. A new build gets a new manifest version and replaces the old shell cache.
//  · Map files saved with "Save this place" live in farside-places-v1 (written by the page) and are served from
//    there first. Terrain and OpenStreetMap tiles seen while browsing are also kept in a small rolling cache.
//  · Google's 3D tiles and Firebase are never cached (Google's terms don't allow it); the voice is online-only.
const VERSION = '__BUILD__'; // stamped by the build, so each new version installs (and re-caches) itself
const SHELL = `farside-shell-${VERSION}`;
const PLACES = 'farside-places-v1';
const RUNTIME = 'farside-runtime-v1';
const RUNTIME_MAX = 1500; // rolling cache of map tiles seen while browsing

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const r = await fetch('offline-manifest.json', { cache: 'no-store' });
    const m = await r.json();
    const cache = await caches.open(SHELL);
    // a few at a time, and one missing file must not abort the whole install
    const files = ['./', ...m.files];
    for (let i = 0; i < files.length; i += 20) await Promise.all(files.slice(i, i + 20).map((f) => cache.add(f).catch(() => {})));
    // the type: the first visit loads it before this worker is in control, so fetch the stylesheet and its fonts now
    try {
      const html = await (await fetch('./', { cache: 'no-store' })).text();
      const css = [...html.matchAll(/href="(https:\/\/fonts\.googleapis\.com\/[^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
      const rt = await caches.open(RUNTIME);
      for (const u of css) {
        const r = await fetch(u, { mode: 'cors' }); if (!r.ok) continue;
        const text = await r.clone().text(); await rt.put(u, r);
        await Promise.all([...text.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map((m) => fetch(m[1], { mode: 'cors' }).then((f) => f.ok && rt.put(m[1], f)).catch(() => {})));
      }
    } catch { /* offline type falls back to the system fonts */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('farside-shell-') && k !== SHELL) await caches.delete(k);
    await self.clients.claim();
  })());
});

const isMapTile = (u) => u.hostname === 's3.amazonaws.com' && u.pathname.startsWith('/elevation-tiles-prod/')
  || u.hostname === 'tiles.openfreemap.org';

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - RUNTIME_MAX; i++) await cache.delete(keys[i]);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);

  // map tiles: saved or seen before → from the device; else the network (and keep a copy)
  if (isMapTile(u)) {
    // the tile index names the current tile version: prefer the network for it, fall back to the saved one
    if (u.hostname === 'tiles.openfreemap.org' && u.pathname === '/planet') {
      e.respondWith(fetch(req).then((r) => { if (r.ok) caches.open(RUNTIME).then((c) => c.put(req, r.clone())); return r; })
        .catch(async () => (await caches.match(req, { ignoreVary: true })) || Response.error()));
      return;
    }
    e.respondWith((async () => {
      const hit = await caches.match(req, { ignoreVary: true }); if (hit) return hit;
      const r = await fetch(req);
      if (r.ok) { const c = await caches.open(RUNTIME); c.put(req, r.clone()).then(() => trim(c)); }
      return r;
    })());
    return;
  }

  // fonts: keep a copy so the type still looks right offline
  if (u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com') {
    e.respondWith((async () => {
      const hit = await caches.match(req, { ignoreVary: true }); if (hit) return hit;
      const r = await fetch(req); if (r.ok || r.type === 'opaque') (await caches.open(RUNTIME)).put(req, r.clone()); return r;
    })());
    return;
  }

  if (u.origin !== self.location.origin) return; // Google tiles, Firebase, weather, location: straight to the network
  if (u.pathname.includes('/voice/')) return; // narration is online-only

  // the page itself: the network when there is one (new versions), the cached shell when not
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).catch(async () => (await caches.match(req, { ignoreSearch: true, ignoreVary: true })) || (await caches.match('./')) || Response.error()));
    return;
  }
  // everything else of the app: cached first (built files are content-hashed), else the network
  e.respondWith((async () => (await caches.match(req, { ignoreSearch: true, ignoreVary: true })) || fetch(req))());
});
