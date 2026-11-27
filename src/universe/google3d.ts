// Google's photorealistic 3D world through the Maps JavaScript API's 3D Maps (Map3DElement), laid behind Farside's
// canvas. Used where Google's raw 3D tiles are refused (projects billed in the EEA get a 403 for Map Tiles 3D since
// July 2025; 3D Maps in the Maps JavaScript API is the route Google leaves open there).
// Farside drives its camera every frame: the eye's position (metres above sea level), heading, tilt and field of view.
// Farside's own canvas stays on top: the sky, stars, clouds and labels over it, and its free world drawn unseen as the
// mask of where the ground is (see backdrop.ts).
type LatLngAlt = { lat: number; lng: number; altitude: number };
type Map3D = HTMLElement & { cameraPosition: LatLngAlt; heading: number; tilt: number; roll: number; fov: number; range: number; mode: string; defaultUIHidden: boolean; flyCameraTo?: (o: { endCamera: object; durationMillis: number }) => void };

export type Google3D = {
  /** True once the viewer has loaded and drawn without an error. */
  readonly ok: boolean;
  readonly failed: boolean;
  /** All drawing for the current view is done (Google's own signal), or the camera has been still for a while. */
  readonly steady: boolean;
  /** When the camera was last moved a long way (a new place): how long the view has had to load. */
  readonly sinceJump: number;
  setCamera(c: { lat: number; lng: number; alt: number; heading: number; tilt: number; fov: number }): void;
  setShown(on: boolean): void;
  /** CSS filter for the hour (Farside's canvas darkens it further at night with its own layer). */
  setFilter(f: string): void;
};

let loader: Promise<boolean> | null = null;
function loadMaps(key: string): Promise<boolean> {
  if (loader) return loader;
  loader = new Promise<boolean>((res) => {
    const w = window as unknown as { google?: { maps?: { importLibrary?: unknown } }; __farsideMaps?: () => void };
    if (w.google?.maps?.importLibrary) { res(true); return; }
    w.__farsideMaps = () => res(true);
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=beta&libraries=maps3d&callback=__farsideMaps&loading=async`;
    s.async = true; s.onerror = () => res(false);
    document.head.append(s);
    setTimeout(() => res(false), 20000);
  });
  return loader;
}

export function google3d(key: string): Google3D {
  let ok = false, failed = false, steady = false, el: Map3D | null = null, jumpAt = performance.now(), stillSince = performance.now();
  let last = { lat: NaN, lng: NaN, alt: NaN, heading: NaN, tilt: NaN, fov: NaN };
  const box = document.createElement('div');
  box.id = 'g3d';
  box.style.cssText = 'position:fixed;inset:0;z-index:0;pointer-events:none;visibility:hidden;';
  document.body.prepend(box);
  (async () => {
    if (!navigator.onLine || !(await loadMaps(key))) { failed = true; return; }
    try {
      const g = (window as unknown as { google: { maps: { importLibrary(n: string): Promise<{ Map3DElement: new (o: object) => Map3D }> } } }).google;
      const { Map3DElement } = await g.maps.importLibrary('maps3d');
      el = new Map3DElement({ mode: 'SATELLITE', defaultUIHidden: true });
      el.style.cssText = 'width:100%;height:100%;display:block;';
      el.addEventListener('gmp-steadychange', (e) => { steady = !!(e as unknown as { isSteady: boolean }).isSteady; (window as unknown as { __g3dSteady: boolean }).__g3dSteady = steady; if (steady) ok = true; });
      el.addEventListener('gmp-error', () => { failed = true; console.info('[farside] Google 3D Maps failed to start'); });
      box.append(el); (window as unknown as { __g3d: unknown }).__g3d = el;
      ok = true;
    } catch (e) { failed = true; console.info('[farside] Google 3D Maps unavailable', e); }
  })();
  // Google's auth failure (key not allowed for the Maps JavaScript API): no viewer
  (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => { failed = true; console.info('[farside] Google 3D Maps: key refused'); };

  return {
    get ok() { return ok && !failed; },
    get failed() { return failed; },
    // Google's own signal that the view is fully drawn; only if it never comes, a generous limit (a still camera for a
    // few seconds wasn't enough: you arrived on coarse, half-loaded mountains)
    get steady() { return steady || performance.now() - jumpAt > 25000; },
    get sinceJump() { return performance.now() - jumpAt; },
    setCamera(c) {
      if (!el) return;
      const far = !Number.isFinite(last.lat) || Math.hypot(c.lat - last.lat, (c.lng - last.lng) * Math.cos((c.lat * Math.PI) / 180)) * 111320 > 2000;
      if (far) { jumpAt = performance.now(); steady = false; }
      const moved = !(Math.abs(c.lat - last.lat) < 1e-7 && Math.abs(c.lng - last.lng) < 1e-7 && Math.abs(c.alt - last.alt) < 0.05 && Math.abs(c.heading - last.heading) < 0.01 && Math.abs(c.tilt - last.tilt) < 0.01 && Math.abs(c.fov - last.fov) < 0.01);
      if (!moved) return;
      stillSince = performance.now();
      last = { lat: c.lat, lng: c.lng, alt: c.alt, heading: c.heading, tilt: c.tilt, fov: c.fov };
      // all of the camera in one step: set one property at a time, Google drew frames in between with a half-moved camera
      // (its buildings twitched against Farside's sky and labels)
      const cam = { cameraPosition: { lat: c.lat, lng: c.lng, altitude: c.alt }, heading: ((c.heading % 360) + 360) % 360, tilt: Math.max(0, Math.min(180, c.tilt)), roll: 0, fov: Math.max(5, Math.min(80, c.fov)) };
      if (typeof el.flyCameraTo === 'function') el.flyCameraTo({ endCamera: cam, durationMillis: 0 });
      else { el.cameraPosition = cam.cameraPosition; el.heading = cam.heading; el.tilt = cam.tilt; el.roll = 0; el.fov = cam.fov; }
    },
    setShown(on) { box.style.visibility = on ? 'visible' : 'hidden'; },
    setFilter(f) { if (box.style.filter !== f) box.style.filter = f; },
  };
}
