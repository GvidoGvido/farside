// Google's photorealistic 3D world through the Maps JavaScript API's 3D Maps (Map3DElement), laid behind Farside's
// canvas. Used where Google's raw 3D tiles are refused (projects billed in the EEA get a 403 for Map Tiles 3D since
// July 2025; 3D Maps in the Maps JavaScript API is the route Google leaves open there).
// Farside drives its camera every frame: the eye's position (metres above sea level), heading, tilt and field of view.
// Farside's own canvas stays on top: the sky, stars, clouds and labels over it, and its free world drawn unseen as the
// mask of where the ground is (see backdrop.ts).
type LatLngAlt = { lat: number; lng: number; altitude: number };
type Map3D = HTMLElement & { cameraPosition: LatLngAlt; center: LatLngAlt; heading: number; tilt: number; roll: number; fov: number; range: number; mode: string; defaultUIHidden: boolean; flyCameraTo?: (o: { endCamera: object; durationMillis: number }) => void };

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
  /** Farside draws Google's frame itself: the viewer's own element still renders, unseen. */
  setVeiled(on: boolean): void;
  /** A walking route drawn by Google's viewer itself, clamped to its own ground (hidden behind its buildings and hills),
   *  with pins at the next turn and the destination; null clears it. */
  setRoute(r: { path: { lat: number; lng: number }[]; next?: { lat: number; lng: number; label: string } | null; dest: { lat: number; lng: number; label: string } } | null): void;
  /** Google's own drawn frame (its canvas, kept readable), to tell its sky from its buildings pixel by pixel; null if
   *  it couldn't be found. */
  readonly frame: HTMLCanvasElement | null;
  /** Removes the viewer (the phone's camera mode never shows it). */
  dispose(): void;
};

// Google's viewer draws into a canvas inside a closed shadow root. Farside finds it as it is created and asks for its
// drawing to be kept after each frame, so its pixels can be read: where Google shows its own sky, Farside's sky goes,
// and every building keeps its own outline (Farside's outline from open data never quite matched Google's: slabs and
// steps of the wrong sky around the towers).
const made: HTMLCanvasElement[] = [];
let hooked = false;
function hookCanvases() {
  if (hooked) return; hooked = true;
  const get = HTMLCanvasElement.prototype.getContext as (this: HTMLCanvasElement, t: string, o?: object) => RenderingContext | null;
  (HTMLCanvasElement.prototype as unknown as { getContext: typeof get }).getContext = function (this: HTMLCanvasElement, t: string, o?: object) {
    if (/webgl/.test(t) && this.getRootNode() !== document && !made.includes(this)) { made.push(this); o = { ...(o ?? {}), preserveDrawingBuffer: true }; }
    return get.call(this, t, o);
  };
}
function googleCanvas(): HTMLCanvasElement | null {
  let best: HTMLCanvasElement | null = null;
  for (const c of made) if (c.isConnected && c.getRootNode() !== document && c.width > 200 && (!best || c.width * c.height > best.width * best.height)) best = c;
  return best;
}

/** Metres from the eye to the orbit centre the viewer's camera is set by. About Google's own: the viewer loads detail for
 *  what it takes to be in focus, and with a centre 10 m off it was slow to sharpen the distance. */
const RANGE = 1000;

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
  type Lib = { Map3DElement: new (o: object) => Map3D; Polyline3DElement?: new (o: object) => HTMLElement & Record<string, unknown>; Marker3DElement?: new (o: object) => HTMLElement & Record<string, unknown> };
  let api!: Google3D; // (assigned below, before the viewer can be ready)
  let lib: Lib | null = null, routeEls: HTMLElement[] = [], pending: Parameters<Google3D['setRoute']>[0] | undefined;
  let ok = false, failed = false, steady = false, el: Map3D | null = null, jumpAt = performance.now(), stillSince = performance.now();
  let last = { lat: NaN, lng: NaN, alt: NaN, heading: NaN, tilt: NaN, fov: NaN };
  hookCanvases();
  const box = document.createElement('div');
  box.id = 'g3d';
  box.style.cssText = 'position:fixed;inset:0;z-index:0;pointer-events:none;visibility:hidden;';
  document.body.prepend(box);
  (async () => {
    if (!navigator.onLine || !(await loadMaps(key))) { failed = true; return; }
    try {
      const g = (window as unknown as { google: { maps: { importLibrary(n: string): Promise<{ Map3DElement: new (o: object) => Map3D }> } } }).google;
      lib = (await g.maps.importLibrary('maps3d')) as unknown as Lib;
      const { Map3DElement } = lib;
      el = new Map3DElement({ mode: 'SATELLITE', defaultUIHidden: true });
      el.style.cssText = 'width:100%;height:100%;display:block;';
      el.addEventListener('gmp-steadychange', (e) => { steady = !!(e as unknown as { isSteady: boolean }).isSteady; (window as unknown as { __g3dSteady: boolean }).__g3dSteady = steady; if (steady) ok = true; });
      el.addEventListener('gmp-error', () => { failed = true; console.info('[farside] Google 3D Maps failed to start'); });
      box.append(el); (window as unknown as { __g3d: unknown }).__g3d = el;
      ok = true;
      if (pending !== undefined) { const r = pending; pending = undefined; api.setRoute(r); }
    } catch (e) { failed = true; console.info('[farside] Google 3D Maps unavailable', e); }
  })();
  // Google's auth failure (key not allowed for the Maps JavaScript API): no viewer
  (window as unknown as { gm_authFailure?: () => void }).gm_authFailure = () => { failed = true; console.info('[farside] Google 3D Maps: key refused'); };

  api = {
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
      // The viewer keeps its camera as an orbit: a centre, a range, a heading and a tilt. Setting cameraPosition and then
      // heading swung the eye round the old centre (~1 km off) and the view flicked between two cameras on alternate
      // frames. So: the centre a few metres in front of the eye, that range, heading, tilt. In any order they settle on
      // one eye. (flyCameraTo with no duration left it not drawing)
      const h = ((c.heading % 360) + 360) % 360, t = Math.max(0, Math.min(180, c.tilt)), R0 = (window as unknown as { __g3dRange?: number }).__g3dRange ?? RANGE;
      const hr = (h * Math.PI) / 180, tr = (t * Math.PI) / 180;
      // looking down: the centre no more than 150 m below the eye (not deep under the ground)
      const R = Math.cos(tr) > 0.15 ? Math.min(R0, 150 / Math.cos(tr)) : R0;
      const e = R * Math.sin(hr) * Math.sin(tr), n = R * Math.cos(hr) * Math.sin(tr), u = -R * Math.cos(tr);
      el.center = { lat: c.lat + n / 111320, lng: c.lng + e / (111320 * Math.cos((c.lat * Math.PI) / 180)), altitude: c.alt + u };
      el.range = R; el.heading = h; el.tilt = t; el.roll = 0;
      el.fov = Math.max(5, Math.min(80, c.fov));
    },
    get frame() { return el && ok && !failed ? googleCanvas() : null; },
    setRoute(r) {
      if (!el || !lib) { pending = r; return; }
      for (const e of routeEls) e.remove();
      routeEls = [];
      if (!r || r.path.length < 2 || !lib.Polyline3DElement) return;
      const path = r.path.map((p) => ({ lat: p.lat, lng: p.lng }));
      // the way: a bright cyan band with a dark edge, on the ground (that cyan is kept bright at night: see backdrop.ts);
      // where a building or a hill is in front, it's hidden
      const line = new lib.Polyline3DElement({ altitudeMode: 'CLAMP_TO_GROUND', strokeColor: '#00e5ff', strokeWidth: 9, outerColor: 'rgba(8, 20, 40, 0.85)', outerWidth: 0.3, drawsOccludedSegments: false, zIndex: 10 });
      // (the property was renamed from coordinates to path; set both)
      try { (line as unknown as { path: unknown }).path = path; } catch { /* older */ }
      try { (line as unknown as { coordinates: unknown }).coordinates = path; } catch { /* newer */ }
      el.append(line); routeEls.push(line);
      if (lib.Marker3DElement) {
        const pin = (p: { lat: number; lng: number; label: string }) => { const m = new lib!.Marker3DElement!({ position: { lat: p.lat, lng: p.lng }, altitudeMode: 'CLAMP_TO_GROUND', extruded: true, label: p.label }); el!.append(m); routeEls.push(m); };
        pin(r.dest);
        if (r.next) pin(r.next);
      }
    },
    setVeiled(on) { const o = on ? '0' : ''; if (box.style.opacity !== o) box.style.opacity = o; },
    setShown(on) { box.style.visibility = on ? 'visible' : 'hidden'; },
    setFilter(f) { if (box.style.filter !== f) box.style.filter = f; },
    dispose() { failed = true; el?.remove(); el = null; box.remove(); },
  };
  return api;
}
