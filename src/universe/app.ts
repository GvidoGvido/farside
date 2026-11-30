// PARALLAX runtime: alignment, gaze targeting, contours, inspect, hands + desktop input.
import * as THREE from 'three';
import { Annotator, type AnnotationTarget } from './annotate.js';
import { darkness, nakedEyeLimit } from '../engine/sky';
import { groundPhoto } from './ground-photo.js';
import { backdrop, type Backdrop } from './backdrop.js';
import { weatherClouds } from './weather-clouds.js';
import { getForecast, classify, trend, hourAt, lowBaseKm, type Forecast } from '../engine/weather';
import { savedForecastNear } from '../app/offline';
import { findLandmarks, dirFor, landmarkPriority, fmtDist, angleTo, lineOfSight, type Landmark } from './landmarks.js';
import { position as enginePos } from '../engine/sky';
import { createSystem, VisibilityState, type World } from '@iwsdk/core';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { PC_TO_LY, DEG, altAz, compass, skyMatrix, bodyAt, ephemerisInRange, satTopo, loadSats, type Observer, type Sat } from './astro.js';
import { DSOS, type Data } from './data.js';
import { R, buildSky, depthOf, trueDepth, glowTexture, type Candidate, type Sky } from './sky.js';
import { buildHologram, buildPanel, infoFor, prettyBayer } from './inspect.js';
import { COL, FONT, label, mono, serif } from './text.js';
import { sfx } from './sfx.js';
import { milkyWay, milkyWayVolume, nebulae, dust, airglow, shockwave, deepField, gasClouds, cmbSky, cmbLayers, PHOTO_FOV } from './fx.js';
import { bvToTemp, EARTH_R_KM, satAltitudeKm } from './astro.js';
import { lightSecondsFromLy } from './beam.js';
import { buildSmall, smallEphemeris, smallMag, type Small } from './small.js';
import { AU_KM } from './astro.js';
import { haptics } from './haptics.js';
import { Hands as HandsFx } from './hands.js';
import { meteors } from './meteors.js';
import { isPhone, nudgeNorth, zoomOverlay } from './phone.js';
import { appWording, inputMode } from './wording.js';
import { nextPass, type Pass } from './passes.js';
import { setPlaceTz } from '../engine/place-tz.js';
import { buildTrails, LAPSE_HOURS, LAPSE_SECONDS } from './timelapse.js';
import { narrator, helpCard, recordedScript, LINES, EXO_COUNT, EXO_DIST, exoDistId, facilityWords, exoClips, exoPieces } from './guide.js';
import { STAR as STAR_FACTS } from './facts.js';
import { giantWorld, warp, travel, distanceShells, type Giant } from './epic.js';
import { installMotionBlur } from './motion-blur.js';
import { voyage, EGGS, type Voyage } from './voyage.js';
import { deepTime, poleDir } from './deeptime.js';
import { firebaseConfig } from '../firebase-config.js';

type Ctx = { world: World; data: Data; tex: Record<string, THREE.Texture>; obs: Observer; px: number };
let ctx: Ctx;
export function setContext(c: Ctx) { ctx = c; }

const KIND_LABEL: Record<Candidate['kind'], string> = { star: 'Star', planet: 'Planet', earth: 'Planet', moon: 'Moon', sun: 'Sun', probe: 'Spacecraft', satellite: 'Satellite', dso: 'Beyond the stars', exohost: 'Planetary system', comet: 'Comet', asteroid: 'Near-Earth asteroid', artifact: 'Discovery' };

const SGR_DIR = (() => { const o = DSOS.find((x) => x.id === 'SgrA')!; return new THREE.Vector3(Math.cos(o.dec * DEG) * Math.cos(o.ra * DEG), Math.cos(o.dec * DEG) * Math.sin(o.ra * DEG), Math.sin(o.dec * DEG)); })();
/** Width of the app's object panel on wide screens (src/app/app.css .card.obj). */
const PANEL_PX = 400;

export class ParallaxSystem extends createSystem({}) {
  private sky!: Sky;
  /** Farside: the photo-style label layer over the sky (screen space). */
  annot!: Annotator;
  private eyeLimit = 5; private eyeT = -99; private sunAltNow = -30;
  private land = groundPhoto();
  /** Google Photorealistic 3D Tiles of where you are (when there is a Maps key); the photo ground until they load. */
  private bd: Backdrop | null = null; private earthAt = ''; private visKm = 30; private ascentM = 0;
  /** Farside: forecast clouds where they really are (Open-Meteo, 25 points around you). */
  wx = weatherClouds(); wxOn = true; private wxT = -99; private wxFetchT = -9999; private wxPos = '';
  private sats: Sat[] = [];
  private yaw = 0;
  private aligned = false;
  private phase: 'align' | 'explore' = 'align';
  private deep = false;
  private timeOffset = 0; // ms
  /** Show stars and planets through the clouds (a Layers switch); off = clouds hide them, as in the real sky. */
  seeThrough = (() => { try { return localStorage.getItem('fs-through') === 'on'; } catch { return false; } })();
  toggleSeeThrough() { this.seeThrough = !this.seeThrough; try { localStorage.setItem('fs-through', this.seeThrough ? 'on' : 'off'); } catch { /* ignore */ } this.flash(this.seeThrough ? 'Stars shown through clouds' : 'Clouds hide the stars'); return this.seeThrough; }
  private skyM = new THREE.Matrix4();
  private skyInv = new THREE.Matrix4();
  private head = new THREE.Vector3();
  private fwd = new THREE.Vector3();
  private t = 0;
  // targeting
  private lock: Candidate | null = null;
  private lockSince = 0;
  private hover: Candidate | null = null;
  private hud = new THREE.Group();
  private brackets!: THREE.Group;
  private tag: THREE.Sprite | null = null;
  private contour: THREE.Object3D | null = null;
  private contourFor: Candidate | null = null;
  private contourMat: LineMaterial | null = null;
  private contourCount = 0;
  private reticle!: THREE.Mesh;
  // inspect
  /** An open object + card. `zoom` and `dist` are set by the two-hand gesture (or the wheel); `lift` eases it up out of
   *  the way while the tool panel is open. `anchor`/`dir`/`baseQ` are where it opened, so it always returns there. */
  private inspect: { cand: Candidate; root: THREE.Group; holo: ReturnType<typeof buildHologram>; panel: ReturnType<typeof buildPanel>; scale: number; lay: Layout;
    zoom: number; dist: number; dir: THREE.Vector3; anchor: THREE.Vector3; baseQ: THREE.Quaternion; lift: number; hint: ZoomHint | null; used: boolean } | null = null;
  /** both hands pinched on an open card: the first few cm decide between spreading (zoom) and pulling (bring closer) */
  private pinch2: { d0: number; s0: number; h0: number; dist0: number; mode: 'zoom' | 'pull' | null } | null = null;
  // prompt / dock
  private prompt: THREE.Sprite | null = null;
  private promptText = '';
  private alignTarget: Candidate | null = null;
  private dock = new THREE.Group();
  private dockButtons: { mesh: THREE.Mesh; id: string; label: THREE.Sprite; cool: number }[] = [];
  private toast: { s: THREE.Sprite; until: number } | null = null;
  // ambience
  private mw!: ReturnType<typeof milkyWay>;
  private neb!: ReturnType<typeof nebulae>;
  private dustFx!: ReturnType<typeof dust>;
  private field!: ReturnType<typeof deepField>;
  private mwVol!: ReturnType<typeof milkyWayVolume>;
  private meteors!: ReturnType<typeof meteors>;
  private showersSeen = new Set<string>();
  private lensK = 0; private blendCheck = 0;
  /** how much the real room is dimmed under the sky (mixed reality only): 0 = untouched, 0.9 = nearly night */
  private travelFx!: ReturnType<typeof travel>; private launchT = -99; private launchDir = new THREE.Vector3(0, 0, -1); private rest = new THREE.Vector3(); private fly: { d0: number; sep0: number; s0: number; mode: 'fly' | 'scale' | null } | null = null; private flyV = 0; private flyKey = false; private flyTold = false; private inspectT = -99; private rushPulse = 0;
  // headset quality ladder: 2 = everything, 1 = lighter, 0 = lightest (only ever steps down when frames actually drop)
  private qLevel = 2; private qApplied = -1; private dtAvg = 1 / 72; private qSince = 0; private xrSetup = false;
  private hl = new THREE.Vector3(); private hr = new THREE.Vector3(); private hSeen = false; private restSet = false; private lastHead = new THREE.Vector3(); private headVel = new THREE.Vector3(); private haveHead = false;
  private focus!: THREE.Mesh; private focusNow = 0; blurOn = true;
  private voy!: Voyage; private eggCands: Candidate[] = []; private edgeShown = false; private glide: { from: THREE.Vector3; delta: THREE.Vector3; t0: number; dur: number } | null = null; private glideVel = new THREE.Vector3(); private pendArt: { t0: number } | null = null; private farCenter = new THREE.Vector3();
  private ground!: THREE.Mesh; groundOn = false; private groundK = 0;
  roomDim = isPhone() ? 0.45 : 0.5; private veil!: THREE.Mesh; private veilNow = 0;
  private cmb!: ReturnType<typeof cmbSky>;
  private cmbOn = false; private cmbT0 = 0; private cmbLay: ReturnType<typeof cmbLayers> | null = null;
  private passes: Record<string, Pass | null> = {}; private passT = -99; private passLast: Record<string, number> = {};
  private idle = 0; private idleN = 0;
  private palm = { k: 0, held: 0, hinted: false, opened: 0, pos: new THREE.Vector3() };
  private passTrail: THREE.Group | null = null; private passKey = ''; private arrow!: THREE.Mesh;
  private small!: Small;
  private shells = distanceShells(trueDepth);
  private lapse: { t0: number; trails: ReturnType<typeof buildTrails>; base: number; space: boolean; rew?: number; rewFrom?: number; rewE?: number } | null = null;
  private help: ReturnType<typeof helpCard> | null = null;
  private welcomed = false; private tut = -1; private tutT = 0;
  private drag: { hand: 'left' | 'right' | 'mouse'; last: THREE.Vector3; moved: number; t0: number } | null = null;
  private spinV = new THREE.Vector2(); private mouseDown = false;
  private reduceMotion = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private giant: { g: Giant; cand: Candidate; to: THREE.Vector3; ang: number } | null = null;
  private warpFx: ReturnType<typeof warp> | null = null;
  private spaceUi = 1; private shellYaw = 0; private lastScale = 1; private holdContour = 0; private unfold = 0; private unfoldTo = 0; private uniScale = 1; private uniAnchor = new THREE.Vector3(); private pinchU: { d0: number; s0: number } | null = null;
  private clouds!: ReturnType<typeof gasClouds>;
  private anchor = new THREE.Vector3();
  private deskBase: THREE.Vector3 | null = null;
  private sway = 1;
  private lastToggle = -1;
  private glowFx!: ReturnType<typeof airglow>;
  private shock!: ReturnType<typeof shockwave>;
  private shockT = -9;
  private nextChime = 6;
  private glowMat: LineMaterial | null = null;
  private pulseMat: LineMaterial | null = null;
  private bloomMat: LineMaterial | null = null;
  // desktop
  private clickQueued = false;
  private longQueued = false;

  init() {
    const { world, data, tex, px } = ctx;
    world.renderer.shadowMap.enabled = !isPhone(); world.renderer.shadowMap.type = THREE.PCFSoftShadowMap; // only the spacecraft models cast shadows
    this.sky = buildSky(data, tex, px);
    world.scene.add(this.sky.sky, this.sky.local, this.hud, this.dock, this.epoch.hud);
    // the whole view smears as it turns (planets, Sun, stars and ground together); the backdrop's own blur stays off
    // (only out in 3D space: on the ground the stars streaked across the sky whenever the view turned, as if jumping to warp)
    installMotionBlur(ctx.world.renderer, () => this.blurOn && !this.reduceMotion && !this.phone && !ctx.world.session && !this.bd?.photoReal && this.unfold > 0.5);
    this.annot = new Annotator(data, this.sky);
    this.annot.blocks = (w, m) => { if (!this.land.group.visible || !this.bd?.ready) return false; return this.bd.blocks(this.annotTmp.copy(w).transformDirection(this.annotInv), m); };
    this.annot.behindPhoto = (w) => { if (!this.land.group.visible || !this.bd?.ready) return false; return this.bd.behindPhoto(this.annotTmp.copy(w).transformDirection(this.annotInv)); };
    this.annot.occludes = (w) => { if (!this.land.group.visible) return false; const d = this.annotTmp.copy(w).transformDirection(this.annotInv); return this.bd?.ready && this.bd.ground !== null ? this.bd.occludes(d) : this.land.occludes(d); };
    this.annot.onPick = (t: AnnotationTarget) => this.pick(t);
    // ambience
    this.mw = milkyWay(ctx.tex.milkyway); this.sky.sky.add(this.mw.mesh);
    this.mwVol = isPhone() ? milkyWayVolume(ctx.tex.milkyway, 12000, 1800) : milkyWayVolume(ctx.tex.milkyway); this.sky.sky.add(this.mwVol.pts, this.mwVol.dust);
    this.neb = nebulae(Object.fromEntries(Object.entries(ctx.tex).filter(([k]) => k.startsWith('dso:')).map(([k, v]) => [k.slice(4), v]))); this.sky.sky.add(this.neb.group);
    this.dustFx = dust(); world.scene.add(this.dustFx.pts);
    this.clouds = gasClouds(); this.sky.sky.add(this.clouds.group);
    this.field = deepField(isPhone() ? 900 : 2600); this.sky.sky.add(this.field.pts);
    this.meteors = meteors(glowTexture()); this.sky.sky.add(this.meteors.group);
    this.cmb = cmbSky(); this.sky.sky.add(this.cmb.mesh);
    this.travelFx = travel(glowTexture(), this.sky, ctx.data.stars); world.scene.add(this.travelFx.obj);
    this.handsFx = new HandsFx(glowTexture()); world.scene.add(this.handsFx.group);
    // the room dimmer: a dark veil around you, drawn first, so stars shine against a darker real world
    this.veil = new THREE.Mesh(new THREE.SphereGeometry(30, 32, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false }));
    this.veil.renderOrder = -20; this.veil.frustumCulled = false; world.scene.add(this.veil);
    // focus: while a card is open, a soft dark backdrop behind it (3 m out) quiets the sky and the room, so card and object stand out
    this.focus = new THREE.Mesh(new THREE.SphereGeometry(3, 32, 16), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0, side: THREE.BackSide, depthTest: false, depthWrite: false }));
    this.focus.renderOrder = 55; this.focus.frustumCulled = false; world.scene.add(this.focus);
    try { this.blurOn = localStorage.getItem('px-blur') !== 'off'; } catch { /* storage blocked */ }
    // sky-only mode: everything below your real horizon is wiped out, so the floor you see stays clean
    // (in passthrough / on the camera it erases to the real world; on a desktop it draws dark ground)
    this.ground = new THREE.Mesh(new THREE.SphereGeometry(25, 48, 24), new THREE.ShaderMaterial({
      uniforms: { uK: { value: 0 }, uErase: { value: 1 } }, side: THREE.BackSide, transparent: true, depthTest: false, depthWrite: false,
      vertexShader: 'varying float vY; void main(){ vY = normalize(position).y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: 'uniform float uK; uniform float uErase; varying float vY; void main(){ float a = uK * smoothstep(0.035, -0.08, vY); gl_FragColor = vec4(mix(vec3(0.012, 0.016, 0.024), vec3(0.0), uErase), a); }',
    }));
    this.ground.renderOrder = 45; this.ground.frustumCulled = false; world.scene.add(this.ground);
    // Farside: solid ground by default; see-through Earth is a layer
    try { this.groundOn = localStorage.getItem('px-ground') !== 'off'; } catch { /* storage blocked */ }
    world.scene.add(this.shells.group);
    this.small = buildSmall(ctx.data.small); this.sky.sky.add(this.small.group); this.sky.cands.push(...this.small.cands);
    // the far reaches: where the measured stars run out (95% of the catalogue lies inside this, in the 3D map)
    { const depths = Array.from(ctx.data.stars.keys()).filter((i) => i % 5 === 0).map((i) => trueDepth(Math.hypot(ctx.data.stars[i], ctx.data.stars[i + 1], ctx.data.stars[i + 2]) * PC_TO_LY)).sort((a, b) => a - b);
      this.voy = voyage(this.sky.sky, depths[Math.floor(depths.length * 0.95)] || 90);
      this.voy.onNear = (o) => { const w = o.getWorldPosition(new THREE.Vector3()); sfx.note(this.head.clone().add(w.sub(this.head).normalize().multiplyScalar(6)), 1760, 0.06); setTimeout(() => sfx.note(this.head.clone().add(w.clone().normalize().multiplyScalar(6)), 2349, 0.045), 260); haptics.pulse(0.1, 30); };
      this.eggCands = EGGS.map((e, i) => ({ kind: 'artifact' as const, name: e.title, dir: new THREE.Vector3(0, 0, 1), weight: 3, index: i, visible: false }));
      this.sky.cands.push(...this.eggCands); }
    this.glowFx = airglow(); this.sky.local.add(this.glowFx.mesh);
    this.sky.local.add(this.land.group); // Farside: the countryside horizon (screen only; AR shows the real one)
    this.sky.local.add(this.wx.mesh);
    try { this.wxOn = localStorage.getItem('fs-clouds') !== 'off'; } catch { /* ignore */ }
    this.shock = shockwave(); this.hud.add(this.shock.mesh);
    this.sats = loadSats(data.tle);
    this.buildHud();
    this.buildDock();
    this.bindDesktop();
    this.cleanupFuncs.push(world.visibilityState.subscribe((v) => {
      if (v !== VisibilityState.NonImmersive && !this.aligned) this.startAlign();
      document.body.classList.toggle('immersive', v !== VisibilityState.NonImmersive);
    }));
    // Lining up with the real sky only means something in the headset (or on a phone, which calls phoneMode below).
    // The browser preview starts straight in explore mode, so travel blur, shooting stars etc. work from the start;
    // entering XR still runs the alignment, since `aligned` stays false.
    if (ctx.world.session) this.startAlign();
    else { if (!this.welcomed) { this.welcomed = true; narrator.play('line:welcome'); } this.phase = 'explore'; this.say(''); this.startTutorial(); }
    (window as unknown as { __px: unknown }).__px = this; // test hook (desktop preview)
    (window as unknown as { __pxCam: unknown }).__pxCam = ctx.world.camera;
    (window as unknown as { __narrator: unknown }).__narrator = narrator;
  }
  /** Desktop/test helper: point the preview camera at a named object. */
  lookAtName(name: string) {
    const c = this.sky.cands.find((x) => x.name === name); if (!c) return false;
    const dir = c.dir.clone().transformDirection(this.skyM);
    const cam = ctx.world.camera; cam.rotation.set(this.skyPitch(Math.asin(dir.y)), Math.atan2(-dir.x, -dir.z), 0, 'YXZ'); this.setView?.(cam.rotation.y, cam.rotation.x); return true;
  }
  /**
   * The view's pitch for something in the sky. Standing on the ground, a planet below the horizon (Mars before it rises)
   * is looked for just above the horizon in its direction: turned to where it really is, the view went down into the
   * ground, where over Google's 3D nothing of Farside's is drawn, and its facts hung over the terrain with no planet.
   */
  private skyPitch(alt: number) {
    const onGround = this.groundOn && this.unfold < 0.3 && !ctx.world.session;
    return onGround && alt < 0.02 ? 0.22 : alt;
  }

  // ---------------------------------------------------------------- Farside app API (used by src/app/shell.ts)
  /** Set by bindDesktop: the on-screen view (yaw, pitch in radians) the mouse and touch controls drive. */
  private setView?: (yaw: number, pitch: number) => void;
  private getView?: () => { yaw: number; pitch: number };
  private turn: { from: { yaw: number; pitch: number }; to: { yaw: number; pitch: number }; t0: number; dur: number } | null = null;
  /** Which way the on-screen view faces: degrees clockwise from north (null before the controls are bound). */
  heading(): number | null { const v = this.getView?.(); return v ? (((-v.yaw * 180) / Math.PI) % 360 + 360) % 360 : null; }
  /** True while 3D space is open (or opening). */
  get inSpace() { return this.unfoldTo === 1; }
  /** The direction a named object is in right now, in the scene (null if unknown). */
  dirOf(name: string): THREE.Vector3 | null {
    const c = this.sky.cands.find((x) => x.name === name); if (!c) return null;
    return c.dir.clone().transformDirection(this.skyM);
  }
  /** Turns the on-screen view smoothly to a named object, leaving it a little above centre (clear of the answer card). */
  turnTo(name: string, dur = 1.4) {
    const dir = this.dirOf(name); if (!dir || !this.getView || this.phone) return false;
    const from = this.getView();
    const pitch = THREE.MathUtils.clamp(this.skyPitch(Math.asin(dir.y)) - 0.12, -1.3, 1.45);
    let yaw = Math.atan2(-dir.x, -dir.z);
    yaw = from.yaw + ((((yaw - from.yaw) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    this.turn = { from, to: { yaw, pitch }, t0: this.t, dur };
    return true;
  }
  /** Where the open object is drawn on screen: centre and radius in CSS px (Saturn's rings reach `ring` × r). */
  /** Opens a thing as if its label were clicked: stars, planets, the Moon and satellites also open in the universe. */
  /** The sky object nearest a screen point (CSS px), within a degree or two, when the sky is visible there. */
  private candidateAt(x: number, y: number): AnnotationTarget | null {
    const cam = ctx.world.camera as THREE.PerspectiveCamera, camPos = cam.getWorldPosition(new THREE.Vector3());
    const w = new THREE.Vector3((x / innerWidth) * 2 - 1, -(y / innerHeight) * 2 + 1, 0.5).unproject(cam).sub(camPos).normalize();
    if (this.groundOn && (w.y < -0.005 || (w.y < 0.35 && this.annot.occludes?.(w)))) return null; // the ground is in front
    const v = w.clone().transformDirection(this.skyInv);
    let best: Candidate | null = null, bestScore = Infinity;
    for (const c of this.sky.cands) {
      if (!c.visible) continue;
      const ang = Math.acos(Math.min(1, c.dir.dot(v))) / DEG;
      if (ang > (c.kind === 'dso' ? 2 : 1.6)) continue;
      const score = ang / c.weight; if (score < bestScore) { bestScore = score; best = c; }
    }
    return best ? { kind: 'candidate', cand: best } : null;
  }
  private pickedFromApp = false;
  pick(t: AnnotationTarget) {
    // the app opens the card itself; the universe only swells the object up (and doesn't announce it a second time)
    if (t.kind === 'candidate') { this.pickedFromApp = this.openName(t.cand.name); setTimeout(() => { this.pickedFromApp = false; }, 1500); }
    window.dispatchEvent(new CustomEvent('farside:inspect', { detail: t }));
  }
  objectOnScreen(): { x: number; y: number; r: number; ring: number } | null {
    const ins = this.inspect; if (!ins) return null;
    const cam = ctx.world.camera as THREE.PerspectiveCamera, f = (innerHeight / 2) / Math.tan((cam.fov * DEG) / 2);
    const camPos = cam.getWorldPosition(new THREE.Vector3());
    let p: THREE.Vector3, rad: number;
    if (this.giant && this.giant.cand === ins.cand && this.giant.g.group.visible) {
      p = this.giant.g.group.getWorldPosition(new THREE.Vector3());
      rad = this.giant.g.group.scale.x / Math.max(1e-3, p.distanceTo(camPos));
    } else {
      p = ins.holo.root.getWorldPosition(new THREE.Vector3());
      rad = (ins.lay.fit * ins.root.scale.x) / Math.max(0.05, p.distanceTo(camPos));
    }
    const q = p.clone().project(cam); if (q.z > 1) return null;
    return { x: (q.x * 0.5 + 0.5) * innerWidth, y: (-q.y * 0.5 + 0.5) * innerHeight, r: rad * f, ring: ins.cand.name === 'Saturn' ? 2.3 : 1 };
  }
  /** Closes the open object (its card was closed in the app). */
  closeObject() { this.closeInspect(); }
  /** Turns the on-screen view smoothly to a direction in the scene (`above`: that far above the centre). */
  turnToDir(dir: THREE.Vector3, dur = 1.2, above = 0) {
    if (!this.getView || this.phone) return false;
    const from = this.getView();
    let yaw = Math.atan2(-dir.x, -dir.z);
    yaw = from.yaw + ((((yaw - from.yaw) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    // `above`: left that far up from the centre (a fraction of half the view's height), clear of a card below it
    const lift = above ? Math.atan(above * Math.tan(((ctx.world.camera as THREE.PerspectiveCamera).fov * DEG) / 2)) : 0;
    this.turn = { from, to: { yaw, pitch: THREE.MathUtils.clamp(Math.asin(dir.y) - lift, -1.3, 1.45) }, t0: this.t, dur };
    return true;
  }
  /** Opens the details of a named object (as if it had been clicked when locked on). */
  openName(name: string) {
    if (!this.lookAtName(name)) return false;
    this.clickQueued = true; return true;
  }
  /** On a screen there is no real sky to line up with: start exploring straight away (AR still aligns). */
  screenMode() {
    if (this.phone) return;
    this.aligned = true; this.phase = 'explore'; this.say('');
    if (!this.welcomed) { this.welcomed = true; narrator.play('line:welcome'); }
    this.startTutorial();
  }
  /** Forecast clouds: fetch (cached, refreshed every 30 min or when you move), follow the app's clock, light them. */
  private tickWeather(t: number, ar: boolean) {
    const pos = `${ctx.obs.lat.toFixed(2)},${ctx.obs.lon.toFixed(2)}`;
    // a new place is fetched at once (the last place's clouds were shown at the new one for up to 20 s), and an answer
    // that comes back after you have moved on is dropped
    if (pos !== this.wxPos || t - this.wxFetchT > 1800) {
      this.wxFetchT = t; this.wxPos = pos;
      const { lat, lon } = ctx.obs;
      getForecast(lat, lon, { fallback: () => savedForecastNear(lat, lon) }).then((f) => { if (`${ctx.obs.lat.toFixed(2)},${ctx.obs.lon.toFixed(2)}` === pos) this.useForecast(f); });
    }
    const show = this.wxOn && !!this.wx.forecast && this.unfold < 0.3 && this.epoch.years === 0;
    // (over a phone's camera the real clouds are in the picture: painted ones would only cover them; the label stays)
    this.wx.mesh.visible = show && !this.phone;
    if (!show) return;
    const d = this.now();
    if (t - this.wxT > (this.lapse ? 0.2 : 10)) { this.wxT = t; this.wx.setTime(d); this.labelClouds(this.wx.forecast!, d); this.bdWeather(d); }
    const sl = this.lightsLocal(t);
    this.wx.update(this.sunAltNow, sl.sun, sl.moon, this.moonLit, ar ? 0.75 : 1, THREE.MathUtils.clamp((6.5 - this.eyeLimit) / 2.5, 0.25, 1));
  }
  /** Named peaks, towns and landmarks around you (all of them, seen or not); the seen ones are labelled. */
  landmarks: Landmark[] = [];
  private lmKey = ''; private lmBusy = false; private photoWas = false; private lmEye = { x: 0, z: 0, y: NaN };
  private tickLandmarks() {
    const tr = this.bd?.terrain;
    // walking (navigation): the same landmarks, aimed again from where the eye now is once it has moved a few metres
    if (tr && this.bd?.walking && this.landmarks.length) { this.aimLandmarks(tr); return; }
    if (!tr || this.lmBusy || tr.key === this.lmKey) return;
    this.lmBusy = true; const key = tr.key, from = this.earthAt;
    findLandmarks(ctx.obs.lat, ctx.obs.lon, tr).then((list) => {
      // you travelled while they were being found: these belong to the place you left
      if (from !== this.earthAt) return;
      // a landmark that is a building (a tower, a cathedral, a stadium): its real height from the building data, so its
      // label sits up on it and the view turns to the tower, not to its foot
      for (const l of list) {
        if (l.kind !== 'landmark' || l.distM > 6000) continue;
        const h = this.bd?.buildingHeightAt(l.x, l.z) ?? null;
        if (h && h > 12) { l.height = Math.round(h); l.top = l.ground + h * (h > 60 ? 0.6 : 1); l.alt = angleTo(tr.eyeY, l.top, l.distM); }
      }
      this.lmKey = key; this.landmarks = list; this.lmEye = { x: 0, z: 0, y: tr.eyeY };
      this.labelLandmarks(list);
    }).catch(() => { /* no names this time */ }).finally(() => { this.lmBusy = false; });
  }
  /** Distance, bearing, angle and line of sight of every landmark again, from the eye where it stands now. */
  private aimLandmarks(tr: { heightAt: (x: number, z: number) => number | null; eyeY: number }) {
    const e = this.bd!.eyePos;
    if (Math.hypot(e.x - this.lmEye.x, e.z - this.lmEye.z) < 4 && Math.abs(tr.eyeY - this.lmEye.y) < 2) return;
    this.lmEye = { x: e.x, z: e.z, y: tr.eyeY };
    const h = (x: number, z: number) => tr.heightAt(x + e.x, z + e.z);
    for (const l of this.landmarks) {
      const dx = l.x - e.x, dz = l.z - e.z, d = Math.max(1, Math.hypot(dx, dz));
      l.distM = d; l.bearing = ((Math.atan2(dx, -dz) / DEG) + 360) % 360; l.alt = angleTo(tr.eyeY, l.top, d);
      l.visible = lineOfSight(h, tr.eyeY, dx, dz, l.top);
    }
    this.labelLandmarks(this.landmarks);
  }
  private labelLandmarks(list: Landmark[]) {
    {
      // label what you can see: every town and peak in view, landmarks only nearby, at most ~120 on the horizon
      // (a tall one, a dome or a tower over the roofs, further off too)
      const far = new Set(list.filter((l) => l.kind === 'landmark' && l.visible && l.distM >= 2500 && l.distM < 6000 && (l.height ?? 0) > 40).sort((a, b) => (b.height ?? 0) - (a.height ?? 0)).slice(0, 12));
      const shown = list.filter((l) => l.visible && (l.kind !== 'landmark' || l.distM < 2500 || far.has(l))).sort((a, b) => landmarkPriority(b) - landmarkPriority(a)).slice(0, 120);
      this.annot.setLandmarks(shown.map((l) => {
        const d = dirFor(l.bearing, l.alt);
        return { id: l.id, text: l.kind === 'peak' && l.elevation ? `${l.name} ${Math.round(l.elevation)}` : l.name, dir: new THREE.Vector3(d.x, d.y, d.z), prio: landmarkPriority(l), target: { kind: 'landmark' as const, lm: l } };
      }));
      (window as unknown as { __landmarks?: unknown }).__landmarks = { all: list.length, shown: shown.length, sample: shown.slice(0, 12).map((l) => `${l.kind}:${l.name} ${fmtDist(l.distM)} ${Math.round(l.bearing)}° alt ${l.alt.toFixed(1)}°`) };
    }
  }
  /** Where a direction in the horizon frame (x east, y up, z south) is on screen, in CSS px; behind = behind you. */
  screenOfLocal(d: { x: number; y: number; z: number }): { x: number; y: number; behind: boolean } | null {
    const cam = ctx.world.camera as THREE.PerspectiveCamera; if (!cam) return null;
    const w = new THREE.Vector3(d.x, d.y, d.z).normalize().transformDirection(this.sky.local.matrixWorld);
    const camPos = cam.getWorldPosition(new THREE.Vector3()), fwd = cam.getWorldDirection(new THREE.Vector3());
    const behind = w.dot(fwd) <= 0.02;
    const p = w.clone().multiplyScalar(500).add(camPos).project(cam);
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight, behind };
  }
  /** Your real surroundings (Google's 3D tiles, or OpenStreetMap when those can't be had): created for your position (again if you move), drawn each frame. */
  private tickEarth(_t: number) {
    if (ctx.world.session) { if (this.bd) this.bd.quad.visible = false; return; }
    if (!this.bd) {
      let key = firebaseConfig.apiKey; try { key = localStorage.getItem('fs-maps-key') || key; } catch { /* blocked */ }
      // default: OpenStreetMap near you, Google's tiles beyond · ?tiles=google / ?tiles=osm: that one only · ?tiles=0: sky only
      const q = new URLSearchParams(location.search).get('tiles');
      this.bd = backdrop(ctx.world.renderer, { mapsKey: key, phone: isPhone(), ar: () => this.phone || document.body.classList.contains('phone'), world: q === '0' ? 'none' : q === 'osm' ? 'osm' : q === 'google' ? 'google' : 'auto' });
      ctx.world.scene.add(this.bd.quad);
      (window as unknown as { __bd?: Backdrop }).__bd = this.bd;
      if (this.wx.forecast) this.useForecast(this.wx.forecast);
    }
    const at = `${ctx.obs.lat.toFixed(3)},${ctx.obs.lon.toFixed(3)}`;
    if (at !== this.earthAt) { this.earthAt = at; this.bd.place(ctx.obs.lat, ctx.obs.lon); this.annot.setLandmarks([]); this.landmarks = []; this.lmKey = ''; }
    this.tickLandmarks();
    const cam = ctx.world.camera as THREE.PerspectiveCamera;
    // (deep time keeps the ground: its star trails belong in the sky, behind the hills and buildings)
    const visible = !this.phone && this.groundOn && this.unfold < 0.3;
    const camLocal = this.sky.local.getWorldQuaternion(new THREE.Quaternion()).invert().multiply(cam.getWorldQuaternion(new THREE.Quaternion()));
    // Google's 3D Maps behind the canvas: no solid background in front of it
    // (only while the ground is shown: in 3D space the canvas is solid again, and Google's map stays hidden behind it)
    { const pr = this.bd.photoReal && this.bd.quad.visible; if (pr !== this.photoWas && !ctx.world.session && !this.phone) { this.photoWas = pr; ctx.world.scene.background = pr ? null : new THREE.Color(0x030406); } }
    this.bd.update({ blur: false, visible, camLocal, fov: cam.fov, aspect: cam.aspect, date: this.now(), moonLit: this.moonLit, glow: THREE.MathUtils.clamp((6.5 - this.eyeLimit) / 2.5, 0.25, 1), up: this.ascentM, timeScale: this.lapse ? (LAPSE_HOURS * 3600) / LAPSE_SECONDS : 1, seeThrough: this.seeThrough, clouds: this.wxOn });
    // arriving facing a wall: turned down the open street before the place is shown (not on a phone or in a headset,
    // where the view is where you really look)
    const openDir = this.bd.takeOpenDir(); if (openDir && !ctx.world.session && !this.phone) this.turnToDir(openDir, 0.01);
    // the backdrop replaces the photo ground, the old clouds and the airglow while it is on
    const on = this.bd.quad.visible;
    // the bright sky hides the stars: none by day, the brightest first through twilight
    { const a = this.sunAltNow; this.sky.setDayLimit(on ? (a >= -1 ? -2 : a > -6 ? -2 + (-1 - a) * 0.8 : a > -12 ? 2 + (-6 - a) * 0.45 : 9) : 9); }
    // the old photo countryside only when there is no 3D world to be had (not as a stand-in while it loads)
    this.land.show(!on && (!this.bd || this.bd.failed || this.bd.source === 'none'));
    if (on) { this.wx.mesh.visible = false; this.glowFx.mesh.visible = false; } else this.glowFx.mesh.visible = true;
  }
  /** The Sun and Moon in the horizon frame (turned by the alignment yaw), and the Moon's lit fraction. */
  private lightsLocal(t: number) {
    if (this.slT === t && this.sl) return this.sl;
    const toLocal = (name: string) => { const w = this.dirOf(name); return w ? w.applyAxisAngle(new THREE.Vector3(0, 1, 0), -this.yaw) : new THREE.Vector3(0, -1, 0); };
    if (t - this.moonLitT > 60) { this.moonLitT = t; this.moonLit = enginePos('Moon', this.now(), { lat: ctx.obs.lat, lon: ctx.obs.lon, elevationM: 0 }).phase; }
    this.slT = t; this.sl = { sun: toLocal('Sun'), moon: toLocal('Moon') };
    return this.sl;
  }
  private annotInv = new THREE.Matrix4(); private annotTmp = new THREE.Vector3();
  private sl: { sun: THREE.Vector3; moon: THREE.Vector3 } | null = null; private slT = -1;
  private moonLit = 0.5; private moonLitT = -99; private cloudHour = -1;
  /** One label per cloud layer, over where that layer is thickest (or overhead when it covers you). */
  private labelClouds(f: Forecast, d: Date) {
    const { i } = hourAt(f, d);
    if (i === this.cloudHour) return;
    this.cloudHour = i;
    const tr = trend(f, d);
    const reports = classify(f.hours[0][i]);
    // also report a layer that is only thick some way off (the overhead point may be clear)
    const layers = ['low', 'mid', 'high'] as const;
    for (const L of layers) if (!reports.some((r) => r.layer === L)) {
      let best = 0, k = 0; f.points.forEach((_, p) => { const v = f.hours[p][i][L]; if (v > best) { best = v; k = p; } });
      if (best >= 25) { const r = classify({ ...f.hours[k][i] }).find((x) => x.layer === L); if (r) reports.push(r); }
    }
    const list = reports.map((r) => {
      // thickest point of this layer among the rings, preferring the middle ring (it reads best in the sky)
      let best = -1, at = 0;
      f.points.forEach((p, k) => { if (p.km === 0) return; const v = f.hours[k][i][r.layer === 'low' ? 'low' : r.layer] * (p.km === 25 ? 1.15 : 1); if (v > best) { best = v; at = k; } });
      const p = f.points[at], overhead = f.hours[0][i][r.layer] >= 50;
      const alt = overhead ? 55 : Math.max(4, (Math.atan2(Math.max(r.baseKm, 0.3), p.km) * 180) / Math.PI);
      const az = (p.bearing * Math.PI) / 180, a = (alt * Math.PI) / 180;
      const dir = new THREE.Vector3(Math.sin(az) * Math.cos(a), Math.sin(a), -Math.cos(az) * Math.cos(a));
      return { id: 'w:' + r.layer, text: `${r.type} · ${r.baseKm} km`, dir,
        target: { kind: 'cloud' as const, report: r, clearsAt: tr.clearsAt, cloudsAt: tr.cloudsAt, coverNow: tr.now, forecastAt: f.fetched, source: f.source } };
    });
    this.annot.setClouds(list);
  }
  /** The forecast hour now (or at the time-lapse's moment) for the backdrop's clouds. */
  private bdWeather(d: Date) {
    const f = this.wx.forecast; if (!this.bd) return;
    if (!f) { this.bd.setWeather(null); return; }
    const h = f.hours[0][hourAt(f, d).i];
    this.bd.setWeather({ low: h.low, mid: h.mid, high: h.high, lowBaseKm: lowBaseKm(h), cape: h.cape, z700: h.z700, z300: h.z300, visibilityM: h.visibilityM, windKmh: h.wind850.kmh, windFrom: h.wind850.from });
  }
  /** Uses a forecast for the clouds, their labels and the guide (also a test hook). */
  useForecast(f: Forecast | null) {
    this.wx.setForecast(f, this.now()); this.cloudHour = -1; this.wxT = -99;
    if (f?.timezone && f.timezone !== 'GMT') setPlaceTz(f.timezone, ctx.obs.lat, ctx.obs.lon);
    if (f) { const h = f.hours[0][hourAt(f, this.now()).i]; this.land.setGround(h.snowDepth ?? 0, h.t); this.visKm = (h.visibilityM || 30000) / 1000;
      this.bdWeather(this.now()); }
    else this.bd?.setWeather(null);
    window.dispatchEvent(new CustomEvent('farside:weather', { detail: f }));
  }
  /** Switches the forecast clouds on or off (Layers). */
  toggleClouds() { this.wxOn = !this.wxOn; try { localStorage.setItem('fs-clouds', this.wxOn ? 'on' : 'off'); } catch { /* ignore */ } this.flash(this.wxOn ? 'Clouds from the forecast' : 'Clouds hidden'); return this.wxOn; }
  /** Switches 3D space on or off. */
  setSpace(on: boolean) { if (this.inSpace !== on) this.pressDock('space'); }
  private tickTurn() {
    const tw = this.turn; if (!tw || !this.setView) return;
    const k = Math.min(1, (this.t - tw.t0) / tw.dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
    this.setView(tw.from.yaw + (tw.to.yaw - tw.from.yaw) * e, tw.from.pitch + (tw.to.pitch - tw.from.pitch) * e);
    if (k >= 1) this.turn = null;
  }
  skip() { this.skipAlign(); }
  phone = false;
  /** Phone AR: the gyro drives the camera; with a compass the sky is already aligned. */
  phoneMode(absolute: boolean) {
    this.phone = true;
    if (absolute) { this.yaw = 0; this.aligned = true; this.phase = 'explore'; this.say(''); this.flash('Aligned by compass · tap anything you see'); }
    else this.startAlign();
  }
  /** Out of the camera view, back to the view on the screen (drag to look, the ground drawn again). */
  leavePhone() {
    if (!this.phone) return;
    this.phone = false; this.photoWas = !this.photoWas; // (the background is set again on the next frame)
    this.aligned = true; this.phase = 'explore'; this.say('');
  }
  setFov(f: number) { const cam = ctx.world.camera; cam.fov = f; cam.updateProjectionMatrix(); }

  // ------------------------------------------------------------ HUD pieces
  private buildHud() {
    // centre reticle: a fine ring + dot, head-locked at 2.5 m
    this.reticle = new THREE.Mesh(new THREE.RingGeometry(0.011, 0.013, 48), new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false }));
    this.reticle.renderOrder = 40; this.hud.add(this.reticle);
    // targeting brackets (unit size, scaled per target)
    this.brackets = new THREE.Group();
    const m = new THREE.LineBasicMaterial({ color: 0x8ab4f8, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false });
    const L = 0.32;
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const g = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(sx, sy - sy * L, 0), new THREE.Vector3(sx, sy, 0), new THREE.Vector3(sx - sx * L, sy, 0)]);
      const l = new THREE.Line(g, m); l.renderOrder = 41; this.brackets.add(l);
    }
    // rotating dashed scan ring
    const dash: THREE.Vector3[] = [];
    for (let k = 0; k < 48; k++) { const a0 = (k / 48) * Math.PI * 2, a1 = a0 + Math.PI / 48 * 0.9; dash.push(new THREE.Vector3(Math.cos(a0) * 1.45, Math.sin(a0) * 1.45, 0), new THREE.Vector3(Math.cos(a1) * 1.45, Math.sin(a1) * 1.45, 0)); }
    const ring = new THREE.LineSegments(new THREE.BufferGeometry().setFromPoints(dash), new THREE.LineBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: 0.45, depthTest: false, depthWrite: false }));
    ring.name = 'scan'; ring.renderOrder = 41; this.brackets.add(ring);
    this.brackets.visible = false; this.hud.add(this.brackets);
    // guide arrow: points to a space station passing overhead when it is out of view
    const ag = new THREE.ShapeGeometry(new THREE.Shape([new THREE.Vector2(0.05, 0), new THREE.Vector2(-0.02, 0.03), new THREE.Vector2(-0.005, 0), new THREE.Vector2(-0.02, -0.03)]));
    this.arrow = new THREE.Mesh(ag, new THREE.MeshBasicMaterial({ color: 0xbfffe6, transparent: true, opacity: 0, depthTest: false, depthWrite: false }));
    this.arrow.renderOrder = 42; this.hud.add(this.arrow);
  }

  private dockBack: THREE.Mesh[] = []; private hoverRing!: THREE.Mesh; private hoverTip: THREE.Sprite | null = null; private hoverTipKey = '';
  private buildDock() {
    // a solid glass plate behind the buttons, and a wide soft shadow around it, so the tools stay legible
    // however bright or busy the sky behind them is (3D space + First light + Deep sky + Deep time all at once)
    const plate = (w: number, h: number, draw: (g: CanvasRenderingContext2D, W: number, H: number) => void, order: number) => {
      const c = document.createElement('canvas'); c.width = 1024; c.height = Math.round(1024 * h / w); draw(c.getContext('2d')!, c.width, c.height);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false }));
      m.renderOrder = order; m.position.z = -0.002; this.dock.add(m); this.dockBack.push(m);
    };
    plate(0.9, 0.42, (g, W, H) => { const r = g.createRadialGradient(W / 2, H / 2, H * 0.1, W / 2, H / 2, W * 0.5); r.addColorStop(0, 'rgba(2,3,6,0.8)'); r.addColorStop(0.55, 'rgba(2,3,6,0.55)'); r.addColorStop(1, 'rgba(2,3,6,0)'); g.fillStyle = r; g.fillRect(0, 0, W, H); }, 78);
    plate(0.49, 0.2, (g, W, H) => { g.fillStyle = 'rgba(8,10,16,0.94)'; g.strokeStyle = 'rgba(244,241,234,0.22)'; g.lineWidth = 4; g.beginPath(); g.roundRect(4, 4, W - 8, H - 8, 60); g.fill(); g.stroke(); }, 79);
    // the "you are aiming at this" ring: bright, soft, pulsing, behind the hovered button
    { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!;
      const h = g.createRadialGradient(128, 128, 70, 128, 128, 126); h.addColorStop(0, 'rgba(143,232,255,0)'); h.addColorStop(0.35, 'rgba(143,232,255,0.55)'); h.addColorStop(1, 'rgba(143,232,255,0)'); g.fillStyle = h; g.fillRect(0, 0, 256, 256);
      g.strokeStyle = '#dff8ff'; g.lineWidth = 9; g.beginPath(); g.arc(128, 128, 98, 0, Math.PI * 2); g.stroke();
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
      this.hoverRing = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 0.075), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
      this.hoverRing.renderOrder = 81; this.hoverRing.visible = false; this.dock.add(this.hoverRing); }
    const items: [string, string][] = [['space', '3D space'], ['cmb', 'Big Bang glow'], ['time', 'Time-lapse'], ['epoch', 'Star drift'], ['deep', 'All the stars'], ['room', 'Dim room'], ['ground', 'Horizon'], ['blur', 'Motion blur'], ['voice', 'Voice'], ['align', 'Re-align'], ['now', 'Live'], ['sound', 'Sound'], ['help', 'Help'], ['close', 'Close']];
    items.forEach(([id, text], i) => {
      const c = document.createElement('canvas'); c.width = 256; c.height = 320;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.052, 0.065), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
      mesh.position.set(((i % 7) - 3) * 0.064, i < 7 ? 0.038 : -0.038, 0); mesh.renderOrder = 80;
      mesh.userData = { c, tex, text, on: null };
      this.dock.add(mesh); this.dockButtons.push({ mesh, id, label: null as unknown as THREE.Sprite, cool: 0 });
    });
  }
  /** Glass button with a line icon; amber when active. */
  private paintButton(b: { mesh: THREE.Mesh; id: string }, on: boolean) {
    const u = b.mesh.userData; if (u.on === on) return; u.on = on;
    const g = (u.c as HTMLCanvasElement).getContext('2d')!, acc = on ? '#8ab4f8' : '#f4f1ea';
    g.clearRect(0, 0, 256, 320);
    g.beginPath(); g.arc(128, 118, 104, 0, Math.PI * 2); g.fillStyle = on ? 'rgba(52,36,12,0.96)' : 'rgba(16,19,27,0.96)'; g.fill();
    g.lineWidth = 5; g.strokeStyle = on ? '#8ab4f8' : 'rgba(244,241,234,0.45)'; g.stroke();
    g.strokeStyle = acc; g.fillStyle = acc; g.lineWidth = 7; g.lineCap = 'round';
    const C = (x: number, y: number, r: number, fill = false) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); fill ? g.fill() : g.stroke(); };
    if (b.id === 'voice') { g.beginPath(); g.arc(112, 118, 26, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(72, 178); g.quadraticCurveTo(112, 140, 152, 178); g.stroke(); if (on) { g.beginPath(); g.arc(150, 112, 30, -0.8, 0.8); g.stroke(); g.beginPath(); g.arc(150, 112, 50, -0.8, 0.8); g.stroke(); } }
    if (b.id === 'blur') { for (const [y, w] of [[92, 1], [118, 0.7], [144, 0.45]] as [number, number][]) { g.globalAlpha = on ? w : w * 0.5; g.beginPath(); g.moveTo(70, y); g.lineTo(170, y); g.stroke(); } g.globalAlpha = 1; C(186, 118, 12, true); if (!on) { g.beginPath(); g.moveTo(70, 180); g.lineTo(186, 60); g.stroke(); } }
    if (b.id === 'ground') { g.beginPath(); g.moveTo(56, 128); g.lineTo(200, 128); g.stroke(); for (const [x, y, r] of [[92, 86, 6], [140, 70, 4], [170, 98, 5]]) C(x, y, r, true); g.globalAlpha = on ? 0.25 : 0.7; for (const [x, y] of [[100, 160], [150, 172]]) C(x, y, 4, true); g.globalAlpha = 1; }
    if (b.id === 'room') { g.beginPath(); g.arc(128, 118, 46, Math.PI * 0.5, Math.PI * 1.5); g.fill(); C(128, 118, 46); }
    if (b.id === 'cmb') { for (const [r, a] of [[22, 1], [40, 0.6], [58, 0.3]] as [number, number][]) { g.globalAlpha = a; C(128, 118, r); } g.globalAlpha = 1; C(128, 118, 6, true); }
    if (b.id === 'help') { g.font = `500 120px 'Google Sans Flex', sans-serif`; g.textAlign = 'center'; g.fillText('?', 128, 160); }
    if (b.id === 'space') { for (const [x, y, r] of [[78, 150, 16], [118, 112, 10], [150, 86, 6], [174, 68, 3.5]]) C(x, y, r, true); g.lineWidth = 3; g.globalAlpha = 0.5; g.beginPath(); g.moveTo(78, 150); g.lineTo(186, 58); g.stroke(); g.globalAlpha = 1; }
    if (b.id === 'deep') { for (const [x, y, r] of [[96, 92, 9], [150, 80, 6], [168, 132, 10], [110, 150, 6], [132, 116, 4], [80, 128, 4]]) C(x, y, r, true); }
    if (b.id === 'align') { C(128, 118, 40); for (const [x0, y0, x1, y1] of [[128, 50, 128, 86], [128, 150, 128, 186], [60, 118, 96, 118], [160, 118, 196, 118]]) { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); } C(128, 118, 7, true); }
    if (b.id === 'time') { C(128, 118, 50); g.beginPath(); g.moveTo(128, 84); g.lineTo(128, 118); g.lineTo(152, 132); g.stroke(); g.beginPath(); g.moveTo(178, 62); g.lineTo(178, 94); g.moveTo(162, 78); g.lineTo(194, 78); g.stroke(); }
    if (b.id === 'sound') { g.beginPath(); g.moveTo(70, 100); g.lineTo(96, 100); g.lineTo(126, 72); g.lineTo(126, 164); g.lineTo(96, 136); g.lineTo(70, 136); g.closePath(); g.stroke(); if (on) { g.beginPath(); g.arc(130, 118, 30, -0.7, 0.7); g.stroke(); g.beginPath(); g.arc(130, 118, 52, -0.7, 0.7); g.stroke(); } else { g.beginPath(); g.moveTo(150, 96); g.lineTo(190, 140); g.moveTo(190, 96); g.lineTo(150, 140); g.stroke(); } }
    if (b.id === 'close') { g.lineWidth = 9; g.beginPath(); g.moveTo(100, 90); g.lineTo(156, 146); g.moveTo(156, 90); g.lineTo(100, 146); g.stroke(); }
    if (b.id === 'epoch') { g.beginPath(); g.moveTo(92, 66); g.lineTo(164, 66); g.lineTo(128, 118); g.closePath(); g.stroke(); g.beginPath(); g.moveTo(92, 170); g.lineTo(164, 170); g.lineTo(128, 118); g.closePath(); g.stroke(); for (const [x, y] of [[128, 150], [116, 160], [140, 160], [128, 96]]) C(x, y, 4, true); }
    if (b.id === 'now') { C(128, 118, 12, true); g.lineWidth = 5; g.globalAlpha = 0.7; C(128, 118, 34); g.globalAlpha = 0.35; C(128, 118, 56); g.globalAlpha = 1; }
    g.font = `600 34px ui-monospace, monospace`; g.textAlign = 'center'; g.fillStyle = on ? '#8ab4f8' : 'rgba(244,241,234,0.92)';
    g.fillText(String(u.text).toUpperCase(), 128, 296);
    (u.tex as THREE.Texture).needsUpdate = true;
  }

  /** On a screen the guide speaks through the page (a pill above the ask bar, toasts under the mode switch), not in
   *  the middle of the view; in a headset it stays in 3D. */
  private domNote(id: 'guide-note' | 'toast-note', text: string, sub = '') {
    let el = document.getElementById(id);
    if (!el) {
      el = document.createElement('div'); el.id = id; el.setAttribute('aria-live', 'polite'); el.innerHTML = '<b></b><span></span>';
      // the tour's pill sits in the bottom column, above the suggestions (it can't overlap them); toasts float at the top
      const dock = id === 'guide-note' ? document.querySelector('main.dock') : null;
      if (dock) dock.prepend(el); else document.body.append(el);
    }
    // (on a touch screen the headset's words read as a phone's: "pinch" is a tap there)
    const w = (t: string) => (inputMode() === 'touch' ? appWording(t) : t);
    el.querySelector('b')!.textContent = w(text); el.querySelector('span')!.textContent = w(sub);
    el.classList.toggle('on', !!text);
    return el;
  }
  private say(text: string, sub = '') {
    if (this.promptText === text + sub) return;
    this.promptText = text + sub;
    if (this.prompt) { this.hud.remove(this.prompt); this.prompt.material.map?.dispose(); }
    if (!ctx.world.session) { this.prompt = null; this.domNote('guide-note', text, sub); return; }
    if (!text) { this.prompt = null; return; }
    this.prompt = label([serif(text, 36, COL.white, true), ...(sub ? [mono(sub, 13, COL.dim, 2)] : [])], 0.11, { align: 'center', glow: false, backdrop: true });
    this.prompt.renderOrder = 95; this.hud.add(this.prompt);
  }
  private toastTimer = 0;
  private flash(text: string, ms = 2600) {
    if (this.toast) { this.hud.remove(this.toast.s); this.toast = null; }
    if (!ctx.world.session) {
      const el = this.domNote('toast-note', text); clearTimeout(this.toastTimer);
      this.toastTimer = window.setTimeout(() => el.classList.remove('on'), ms); return;
    }
    const s = label([mono(text, 14, COL.amber, 2.5)], this.phone ? 0.052 : 0.034, { align: 'center', backdrop: true });
    s.renderOrder = 95; this.hud.add(s); this.toast = { s, until: this.t + ms / 1000 };
  }

  // ------------------------------------------------------------ alignment
  private startAlign() {
    if (!this.welcomed) { this.welcomed = true; narrator.play('line:welcome'); }
    const { data, obs } = ctx;
    this.phase = 'align'; this.closeInspect();
    const d = this.now();
    const sm = skyMatrix(d, obs, 0);
    const up = (v: THREE.Vector3) => v.clone().normalize().applyMatrix4(sm).y;
    const ranked: Candidate[] = [];
    const moon = this.sky.cands.find((c) => c.kind === 'moon')!, sun = this.sky.cands.find((c) => c.kind === 'sun')!;
    this.sky.update(d, obs, sm, 0, new THREE.Vector3(), ctx.world.camera, this.sats, false, 0);
    if (up(moon.dir) > 0.08) ranked.push(moon);
    for (const n of ['Venus', 'Jupiter', 'Mars', 'Saturn', 'Mercury']) { const c = this.sky.cands.find((x) => x.name === n && x.kind === 'planet'); if (c && up(c.dir) > 0.1) ranked.push(c); }
    for (const n of ['Sirius', 'Arcturus', 'Vega', 'Capella', 'Rigel', 'Procyon', 'Betelgeuse', 'Altair', 'Aldebaran', 'Antares', 'Spica', 'Pollux', 'Deneb', 'Regulus', 'Canopus', 'Rigil Kentaurus', 'Achernar', 'Fomalhaut']) {
      const c = this.sky.cands.find((x) => x.name === n && x.kind === 'star'); if (c && up(c.dir) > 0.15) ranked.push(c);
    }
    const sunUp = up(sun.dir) > 0;
    this.alignTarget = ranked[0] || null;
    if (!this.alignTarget) { this.phase = 'explore'; this.say(''); return; }
    const aa = altAz(this.alignTarget.dir, d, obs);
    const what = this.alignTarget.kind === 'moon' ? 'the Moon' : this.alignTarget.name;
    this.say(`Find ${what} in the real sky, look at it, and pinch.`, `${compass(aa.az)} · ${aa.alt.toFixed(0)}° above the horizon${sunUp && this.alignTarget.kind !== 'moon' ? ' · it is daytime: try the Moon or skip' : ''} · hold the pinch to skip`);
    void data;
  }
  private doAlign() {
    if (!this.alignTarget) return;
    // yaw so the target's computed azimuth equals the direction you're facing
    const d = this.now(), sm0 = skyMatrix(d, ctx.obs, 0);
    const tdir = this.alignTarget.dir.clone().normalize().applyMatrix4(sm0);
    const a0 = Math.atan2(tdir.x, -tdir.z), a1 = Math.atan2(this.fwd.x, -this.fwd.z);
    this.yaw = -(a1 - a0);
    this.aligned = true; this.phase = 'explore'; this.say('');
    this.startTutorial();
    sfx.lock(); this.flash(`Aligned on ${this.alignTarget.kind === 'moon' ? 'the Moon' : this.alignTarget.name} · ±1°`);
  }
  private skipAlign() { this.phase = 'explore'; this.say(''); this.flash('Free mode · not aligned to the real sky'); sfx.tick(); this.startTutorial(); }

  private now() { return new Date(Date.now() + this.timeOffset); }
  /** The app's clock: live, or wherever a time-lapse or a jump has taken it. */
  clock() { return this.now(); }

  // ------------------------------------------------------------ frame
  update(delta: number, time: number) {
    this.tickTurn();
    const { world, obs } = ctx;
    this.t = time;
    if ((this.blendCheck = (this.blendCheck + 1) % 30) === 0) {
      passthroughSafe(world.scene); sfx.resume();
      // no controller or hand models: you see your real hands in passthrough, and the unlit models showed up as black shapes
      (world as unknown as { player?: THREE.Object3D }).player?.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.visible) o.visible = false; });
    }
    haptics.attach(world.session ?? null);
    const cam = world.camera;
    const desk = !world.session && !this.phone;
    if (desk) {
      // the preview camera drifts like a seated head would, so near stars and gas slide against far ones
      if (!this.deskBase) this.deskBase = cam.position.clone();
      this.sway += ((this.inspect ? 0 : 1) - this.sway) * Math.min(1, delta * 2);
      // in 3D space mode the preview drifts further, like leaning around in your seat
      cam.position.copy(this.deskBase).add(new THREE.Vector3(Math.sin(time * 0.23) * 0.16, Math.sin(time * 0.17) * 0.05, Math.cos(time * 0.19) * 0.1).multiplyScalar(this.sway * (1 + this.unfold * 1.2)));
      cam.updateMatrixWorld();
    }
    cam.getWorldPosition(this.head);
    cam.getWorldDirection(this.fwd);
    // in the headset the sky is centred on your eyes (directions stay true for the overlay);
    // in the preview it stays put so the drifting camera reveals parallax
    if (desk && this.deskBase) this.anchor.copy(this.deskBase); else this.anchor.copy(this.head);
    // 3D space mode: the star map stays put in the room so leaning gives true parallax
    const prevU = this.unfold, prevS = this.lastScale; this.lastScale = this.uniScale;
    this.unfold += (this.unfoldTo - this.unfold) * Math.min(1, delta * 1.3);
    if (Math.abs(this.unfold - this.unfoldTo) < 0.002) this.unfold = this.unfoldTo;
    if (this.unfold > 0) this.anchor.lerp(this.uniAnchor, Math.min(1, this.unfold * 1.5));
    this.sky.setUnfold(this.unfold, this.uniScale);
    this.tickVoyage(delta, time);
    // while a panel is open, the 3D-space labels and rings step back so nothing floats over it
    this.spaceUi += ((this.inspect || this.voy.lyFromSun > 600 ? 0 : 1) - this.spaceUi) * Math.min(1, delta * 4); // distance rings belong to home
    this.shells.update(this.anchor, this.unfold * this.spaceUi, this.uniScale, this.shellYaw);
    this.sky.nearGroup.visible = this.unfold > 0.5 && !this.inspect && this.epoch.years === 0;
    if (prevU !== this.unfold || prevS !== this.uniScale) { this.holdContour = time + 0.35; if (this.contourFor?.kind === 'star') this.clearContour(); }
    const d = this.now();
    skyMatrix(d, obs, this.yaw, this.skyM);
    if (this.epoch.on) {
      if (this.epochKey) this.epoch.pushU(this.epochKey * 0.4 * delta);
      this.epoch.lift = !ctx.world.session && !this.phone ? 0.2 : 0; // browser preview: clear of the toolbar
      this.epoch.tick(delta, this.head, this.fwd, cam.getWorldQuaternion(new THREE.Quaternion()), this.nearPole());
    }
    this.sky.setYears(this.epoch.years);
    this.sky.update(d, obs, this.skyM, this.yaw, this.anchor, cam, this.sats, this.deep, time);
    {
      // Farside labels in the sky view; Parallax's own in 3D space and deep time
      const labelled = this.unfold < 0.05 && this.epoch.years === 0;
      for (const b of this.sky.bodies) b.tag.visible = !labelled;
      // how faint the eye can see right now (twilight, night), from Farside's sky engine; refreshed every few seconds
      if (this.t - this.eyeT > (this.lapse ? 0.1 : 3)) { this.eyeT = this.t; const dk = darkness(d, { lat: ctx.obs.lat, lon: ctx.obs.lon, elevationM: 0 }); this.eyeLimit = nakedEyeLimit(dk.state); this.sunAltNow = dk.sunAlt; }
      this.annotInv.copy(this.sky.local.matrixWorld).invert();
      this.annot.update(cam, this.skyM, labelled && !this.inspect, !this.groundOn, this.eyeLimit, this.sky.local.matrixWorld);
    }
    const sunNow = this.sky.bodies.find((b) => b.name === 'Sun')?.state; if (sunNow) this.small.update(d, obs, sunNow.geo, time, this.sky.place);
    if (this.epoch.years !== 0) this.small.group.visible = false; // comets, like planets, are for tonight
    this.sky.setPresent(this.epoch.years === 0);
    if (!this.epoch.on) this.tickPasses(d); this.tickIdle(delta);
    // moving through the room: starlight streams past (calmer while a card is open, off for reduced motion)
    if (this.haveHead && delta > 0) { const inst = this.head.clone().sub(this.lastHead).divideScalar(Math.max(delta, 1 / 120)); if (inst.length() < 8) this.headVel.lerp(inst, Math.min(1, delta * 8)); }
    this.lastHead.copy(this.head); this.haveHead = true;
    this.tickQuality(delta);
    { // four ways to move through the stars, whichever is strongest right now:
      const pick = (v: THREE.Vector3, best: THREE.Vector3) => (v.lengthSq() > best.lengthSq() ? best.copy(v) : best);
      const go = this.headVel.clone(); // 1 · really moving (walking; Shift+W in the emulator)
      // 2 · leaning in: measured at the neck (eyes sit ~10 cm in front of it, so merely turning your head moves them),
      //     against where it has been resting; only forward leans count (a 15 cm lean ≈ a brisk walk)
      const neck = this.head.clone().addScaledVector(this.fwd, -0.1);
      if (!this.restSet) { this.rest.copy(neck); this.restSet = true; }
      this.rest.lerp(neck, Math.min(1, delta * 0.4));
      const along = neck.sub(this.rest).dot(this.fwd);
      if (along > 0) pick(this.fwd.clone().multiplyScalar(Math.min(along, 0.2) * THREE.MathUtils.smoothstep(along, 0.06, 0.16) * 6), go); // a lean is a hint, not a launch
      // 3 · launching into 3D space (and falling back to the sky): ~3 s surge
      const lt = this.t - this.launchT; if (lt < 3.2) pick(this.launchDir.clone().multiplyScalar(2.2 * Math.sin(Math.PI * Math.min(1, lt / 3.2)) ** 0.7), go);
      // 4 · flying: both hands pinched and pulled toward you (or F held in the preview)
      pick(this.fwd.clone().multiplyScalar(this.flyV), go);
      pick(this.glideVel, go); // fast travel
      const tk = this.travelFx.update(delta, this.head, ctx.world.camera.getWorldQuaternion(new THREE.Quaternion()), go, this.fwd, this.reduceMotion || !this.blurOn || this.phase !== 'explore' || this.epoch.on ? 0 : this.inspect ? 0.25 : 1);
      sfx.rush(tk);
      if (tk > 0.06 && this.t - this.rushPulse > 0.12) { this.rushPulse = this.t; haptics.pulse(0.04 + 0.32 * tk, 40); } // feel the speed in your hands
    }
    this.skyInv.copy(this.skyM).invert();
    // Moon faces us (near side)
    const moon = this.sky.bodies.find((b) => b.name === 'Moon');
    if (moon?.mesh) { moon.mesh.lookAt(this.head); moon.mesh.rotateY(-Math.PI / 2); }

    // head-locked HUD bits (none over the start screen)
    this.hud.visible = document.body.classList.contains('preview');
    if (this.prompt) this.prompt.visible = !document.body.classList.contains('obj-open'); // a card open: the guide's prompt steps aside
    const q = cam.getWorldQuaternion(new THREE.Quaternion());
    this.ambience(time, q);
    this.reticle.position.copy(this.head).addScaledVector(this.fwd, 2.5); this.reticle.quaternion.copy(q);
    this.reticle.visible = !this.phone || !this.lock;
    if (this.prompt) { this.prompt.position.copy(this.head).addScaledVector(this.fwd, 1.6).add(new THREE.Vector3(0, this.inspect ? (this.phone ? -0.82 : -0.62) : -0.22, 0).applyQuaternion(q)); }
    if (this.toast) { this.toast.s.position.copy(this.head).addScaledVector(this.fwd, 1.5).add(new THREE.Vector3(0, this.inspect ? (this.phone ? 0.78 : 0.52) : 0.2, 0).applyQuaternion(q)); if (time > this.toast.until) { this.hud.remove(this.toast.s); this.toast = null; } }
    const hands = this.readHands();
    this.placeDock(delta, hands);
    this.drawHands(delta, hands);
    if (this.phase === 'align') {
      this.renderAlignHint(d);
      if (hands.longPinch || this.longQueued) this.skipAlign();
      else if (hands.pinchStart || this.clickQueued) this.doAlign();
      this.clickQueued = this.longQueued = false;
      return;
    }

    // dock poke / click
    if (this.pokeDock(hands)) { this.clickQueued = false; }

    // targeting
    const viewIcrf = this.fwd.clone().transformDirection(this.skyInv);
    this.target(viewIcrf, d);
    this.drawLock(d);
    // while a card is open, the sky marker for that object would sit right between the card and the model
    if (this.inspect) this.brackets.visible = false;
    if (this.tag) this.tag.visible = !this.inspect;
    if (this.prompt) this.prompt.visible = !this.inspect || this.tut === 2;

    // giant world + warp
    if (this.warpFx && !this.warpFx.update(delta)) { ctx.world.scene.remove(this.warpFx.obj); this.warpFx.dispose(); this.warpFx = null; }
    if (this.giant) {
      const c = this.giant.cand, st = this.sky.bodies.find((b) => b.idx === c.index)?.state, sun = this.sky.bodies.find((b) => b.name === 'Sun')?.state;
      if (st && sun) {
        const sunDir = sun.topo.clone().sub(st.topo).normalize().transformDirection(this.sky.sky.matrix);
        const R_KM: Record<string, number> = { Moon: 1737.4, Mercury: 2439.7, Venus: 6051.8, Mars: 3389.5, Jupiter: 69911, Saturn: 58232, Uranus: 25362, Neptune: 24622, Pluto: 1188 };
        if (this.inspect?.cand === c) { const r = this.inspect.root; this.giant.to.copy(this.inspect.lay.giant).multiplyScalar(r.scale.x).applyQuaternion(r.quaternion).add(r.position).sub(this.head).normalize(); } // follows the card (phone follow, zoom, pull, lift)
        this.giant.g.update(delta, this.head, this.worldDir(c), sunDir, cam, (R_KM[c.name] || 1000) / st.distKm, this.giant.to, Math.atan(Math.tan(this.giant.ang) * (this.inspect?.cand === c ? this.inspectView() : 1))); // zooming or pulling the card in resizes the planet too
      }
      if (this.giant.g.gone) { ctx.world.scene.remove(this.giant.g.group); this.giant.g.dispose(); this.giant = null; }
    }
    // inspect lifecycle
    // both hands pinched almost together = fly, not 'open the star the first hand happened to pinch'
    if (hands.both && this.inspect && !this.pinch2 && this.t - this.inspectT < 0.35 && this.unfold < 0.5) this.closeInspect();
    if (this.inspect) {
      this.inspect.holo.tick(time, cam, this.skyM);
      this.tickPalm(delta);
      if (this.phone) {
        // on a phone the card follows your view (lazily), so you never have to hunt for it while holding the phone up
        // ...but only once you have really turned away (~20°), then it glides back; small hand shake is ignored
        const r = this.inspect.root, toCard = r.position.clone().sub(this.head).normalize();
        if (toCard.angleTo(this.fwd) > 0.35) r.userData.follow = true;
        if (r.userData.follow) {
          const want = this.head.clone().addScaledVector(this.fwd, this.inspect.lay.dist);
          r.position.lerp(want, Math.min(1, delta * 2.5));
          const q0 = r.quaternion.clone(); r.lookAt(this.head); const q1 = r.quaternion.clone(); r.quaternion.copy(q0).slerp(q1, Math.min(1, delta * 2.5));
          if (r.position.distanceTo(want) < 0.03) r.userData.follow = false;
        }
      }
      if (hands.both) {
        // both hands: spread apart = zoom the object AND its card; pull toward you = bring them closer (push away = send back)
        const ins = this.inspect, mid = hands.l.clone().add(hands.r).multiplyScalar(0.5), hd = mid.distanceTo(this.head), dd = hands.l.distanceTo(hands.r);
        if (!this.pinch2) this.pinch2 = { d0: dd, s0: ins.zoom, h0: hd, dist0: ins.dist, mode: null };
        const p = this.pinch2, pull = p.h0 - hd, spread = dd - p.d0;
        if (!p.mode && (Math.abs(pull) > 0.03 || Math.abs(spread) > 0.03)) { p.mode = Math.abs(pull) > Math.abs(spread) ? 'pull' : 'zoom'; this.zoomUsed(); haptics.pulse(0.06, 16); }
        if (p.mode === 'zoom') ins.zoom = THREE.MathUtils.clamp(p.s0 * (dd / Math.max(p.d0, 0.02)), 0.5, 2.4);
        else if (p.mode === 'pull') ins.dist = THREE.MathUtils.clamp(p.dist0 - pull * 2.4, 0.45, 1.6);
      } else this.pinch2 = null;
      this.placeInspect(delta);
    } else if (hands.both) {
      // both hands pinched: pull them toward you = fly; move them apart / together (in 3D space) = resize the universe.
      // The first few centimetres of movement decide which.
      const mid = hands.l.clone().add(hands.r).multiplyScalar(0.5), d = mid.distanceTo(this.head), dd = hands.l.distanceTo(hands.r);
      if (!this.fly) { this.fly = { d0: d, sep0: dd, s0: this.uniScale, mode: null }; }
      const f = this.fly, pull = f.d0 - d, spread = Math.abs(dd - f.sep0);
      if (!f.mode && (pull > 0.035 || spread > 0.035)) f.mode = pull > spread || this.unfold < 0.5 ? 'fly' : 'scale';
      if (f.mode === 'fly') {
        if (!this.flyTold) { this.flyTold = true; this.flash('Flying · stars at their true distances · let go to drift to a stop', 3600); }
        const want = THREE.MathUtils.clamp(pull / 0.22, 0, 1) * 2.4;
        this.flyV += (want - this.flyV) * Math.min(1, delta * 3);
        if (want > 0.3) haptics.pulse(0.03 * want, 16);
      } else if (f.mode === 'scale') this.uniScale = THREE.MathUtils.clamp(f.s0 * Math.pow(dd / f.sep0, 1.6), 0.25, 8);
    } else this.pinchU = null;
    if (!hands.both) { this.fly = null; this.flyV += ((this.flyKey ? 2.2 : 0) - this.flyV) * Math.min(1, delta * (this.flyKey ? 1.5 : 0.8)); }
    // flying moves you through the real 3D star field: near stars swell, slide past and fall behind
    if (this.flyV > 0.25 && this.unfoldTo === 0 && !this.inspect && this.phase === 'explore') { this.unfoldTo = 1; this.uniScale = 1; this.uniAnchor.copy(this.anchor); this.shellYaw = Math.atan2(this.fwd.x, -this.fwd.z) + 0.5; }
    if (this.flyV > 0.01 && this.unfold > 0.3) this.uniAnchor.addScaledVector(this.fwd, -this.flyV * 1.5 * (1 + this.farCenter.length() / 35) * delta * this.uniScale); // ~3 m/s near the Sun, faster the further out you are (the map compresses distance)
    // help card: any pinch dismisses it
    if (this.help && (hands.pinchStart || this.clickQueued)) { this.toggleHelp(); hands.pinchStart = false; this.clickQueued = false; }
    if (this.epoch.on && !hands.both) {
      // Deep time: pinch and drag sideways to travel (a hand's sweep of 25 cm ≈ 100,000 years); let go and it coasts
      if (hands.pinchStart && !this.drag) { const hnd = hands.sr ? 'right' : 'left'; this.drag = { hand: hnd, last: (hnd === 'right' ? hands.r : hands.l).clone(), moved: 0, t0: this.t }; this.epochFling = 0; this.epoch.grabbed = true; haptics.pulse(0.06, 20); }
      if (this.drag && this.drag.hand !== 'mouse') {
        const held = this.drag.hand === 'right' ? hands.sr : hands.sl, pos = this.drag.hand === 'right' ? hands.r : hands.l;
        if (held) {
          const dv = pos.clone().sub(this.drag.last); this.drag.last.copy(pos);
          // the dial is ~1.2 m wide at 1.5 m: a hand sweep of ~45 cm runs from now to either end
          const du = dv.dot(new THREE.Vector3(1, 0, 0).applyQuaternion(cam.getWorldQuaternion(new THREE.Quaternion()))) / 0.45;
          this.epoch.pushU(du); this.epochFling += (du / Math.max(delta, 1 / 120) - this.epochFling) * 0.35;
          if (Math.abs(du) > 0.004) haptics.pulse(Math.min(0.05, Math.abs(du) * 4), 8);
        } else { this.epoch.flingU(this.epochFling * 0.6); this.epoch.grabbed = false; this.drag = null; }
      }
      hands.pinchStart = false; this.clickQueued = false;
    } else if (!this.inspect) {
      const art = this.lock?.kind === 'artifact';
      // discoveries and home: a quick pinch opens the card, pinch-and-hold glides you there (desktop: click / hold the button)
      if (art && hands.pinchStart && !this.pendArt) { this.pendArt = { t0: this.t }; hands.pinchStart = false; }
      if (this.pendArt) {
        const held = hands.sl || hands.sr, age = this.t - this.pendArt.t0;
        if (held && age > 0.7) { this.pendArt = null; this.travelToLock(); }
        else if (!held) { this.pendArt = null; if (age < 0.7 && this.lock) { this.lastToggle = this.t; this.openInspect(this.lock, d); } }
      }
      // a click goes to what is under the pointer (a building's label in front of a star wins), not to the reticle
      const at = this.clickQueued && this.clickAt && !art && this.unfold < 0.3 && !this.phone ? this.clickAt : null;
      this.clickAt = null;
      if (at) {
        this.clickQueued = false;
        const hit = this.annot.at(at.x, at.y) ?? this.candidateAt(at.x, at.y);
        if (hit && this.t - this.lastToggle > 0.4) { this.lastToggle = this.t; sfx.tick(); if (hit.kind === 'candidate' && this.lock === hit.cand) this.openInspect(this.lock, d); else this.pick(hit); }
        // a click on nothing (the open sky, the ground, no label): what was open folds away, its card and the facts
        // branching from it
        else if (!hit && this.t - this.lastToggle > 0.4) window.dispatchEvent(new CustomEvent('farside:closed'));
      }
      if (art && this.longQueued) { this.longQueued = false; this.travelToLock(); }
      else if ((hands.pinchStart || this.clickQueued) && this.lock && this.t - this.lastToggle > 0.4) { this.lastToggle = this.t; this.openInspect(this.lock, d); }
      else if (this.clickQueued && this.annot.aimed && this.unfold < 0.3 && this.t - this.lastToggle > 0.4) { this.lastToggle = this.t; sfx.tick(); window.dispatchEvent(new CustomEvent('farside:inspect', { detail: this.annot.aimed })); }
    } else {
      // pinch + drag spins the world/model; a quick pinch without moving closes (or opens what you now look at)
      if (hands.pinchStart && !hands.both && !this.drag) { const hnd = hands.sr ? 'right' : 'left'; this.drag = { hand: hnd, last: (hnd === 'right' ? hands.r : hands.l).clone(), moved: 0, t0: this.t }; }
      if (this.drag && this.drag.hand !== 'mouse') {
        const held = this.drag.hand === 'right' ? hands.sr : hands.sl, pos = this.drag.hand === 'right' ? hands.r : hands.l;
        if (held && !hands.both) {
          const dv = pos.clone().sub(this.drag.last); this.drag.last.copy(pos); this.drag.moved += dv.length();
          if (this.drag.moved > 0.012) {
            const q = cam.getWorldQuaternion(new THREE.Quaternion());
            const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q), up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
            this.spinInspect(dv.dot(right) * 9, -dv.dot(up) * 9);
            this.spinV.set(dv.dot(right) * 9 / Math.max(delta, 1 / 120), -dv.dot(up) * 9 / Math.max(delta, 1 / 120));
          }
        } else {
          if (this.drag.moved < 0.012 && this.t - this.drag.t0 < 0.6 && this.t - this.lastToggle > 0.4) this.tapInspect(d);
          this.drag = null;
        }
      }
      if (this.clickQueued && this.t - this.lastToggle > 0.4) this.tapInspect(d);
      // momentum
      if (!this.mouseDown && (!this.drag || this.drag.moved < 0.012)) { if (this.spinV.lengthSq() > 1e-4) { this.spinInspect(this.spinV.x * delta, this.spinV.y * delta); this.spinV.multiplyScalar(Math.pow(0.12, delta)); } }
    }
    this.tickLapse(time);
    this.tickTutorial();
    if (this.help) { this.help.mesh.position.copy(this.head).addScaledVector(this.fwd, 0.75); this.help.mesh.quaternion.copy(cam.getWorldQuaternion(new THREE.Quaternion())); }
    this.clickQueued = false; this.longQueued = false;
  }

  private renderAlignHint(d: Date) {
    // show where the target *would* be with the current guess, so the altitude cue is right
    if (!this.alignTarget) return;
    const dir = this.alignTarget.dir.clone().transformDirection(this.skyM);
    this.brackets.visible = true;
    this.brackets.position.copy(this.head).addScaledVector(dir, 8);
    this.brackets.lookAt(this.head); this.brackets.scale.setScalar(0.16 + 0.03 * Math.sin(this.t * 4));
    (this.brackets.getObjectByName('scan') as THREE.Object3D).rotation.z = this.t * 0.8;
    void d;
  }

  /** the brightest named star within 5° of the celestial pole, for the Deep time pole marker */
  private nearPole() {
    if (this.t - this.poleT < 0.3) return this.poleName;
    this.poleT = this.t;
    const named = ctx.data.meta.named;
    if (!this.brightNamed) this.brightNamed = Object.keys(named).map(Number).filter((i) => named[i].n && !/^[A-Z]?[a-z]{0,3}\s/.test(named[i].n) && ctx.data.stars[i * 5 + 3] < 3.8);
    let best = '', bestA = 5 * DEG; const p = poleDir(this.epoch.years);
    for (const i of this.brightNamed) { const a = this.sky.starDirs[i].angleTo(p); if (a < bestA) { bestA = a; best = named[i].n; } }
    return (this.poleName = best ? `${best}, ${(bestA / DEG).toFixed(1)}° from the pole` : '');
  }
  private target(view: THREE.Vector3, d: Date) {
    if (this.epoch.on) { if (this.lock) { this.lock = null; this.setTag(null, d); } return; }
    // aiming at a peak or a town on the horizon: that is what you are pointing at, not the star behind it
    if (this.annot.aimed && this.unfold < 0.3) { if (this.lock) { this.lock = null; this.setTag(null, d); } return; }
    let best: Candidate | null = null, bestScore = Infinity, curAngle = Infinity;
    for (const c of this.sky.cands) {
      if (!c.visible) continue;
      if (c.kind === 'star' && this.unfold < 0.01 && this.sky.starMag[c.index] > this.eyeLimit) continue; // stars you can't see now (by day: none)
      const cos = this.unfold > 0.01 ? this.worldDir(c).dot(this.fwd) : c.dir.dot(view);
      if (cos < 0.996) continue; // ~5°
      if (this.groundOn && this.unfold < 0.5 && this.worldDir(c).y < -0.02) continue; // sky-only: nothing to pick under the floor
      const ang = Math.acos(Math.min(1, cos)) / DEG;
      const lim = c.kind === 'exohost' ? 1.2 : c.kind === 'dso' ? 2.5 : 3.2;
      if (ang > lim) { if (c === this.lock) curAngle = ang; continue; }
      if (c === this.lock) curAngle = ang;
      const score = ang / c.weight;
      if (score < bestScore) { bestScore = score; best = c; }
    }
    // hysteresis: keep the current lock while within 4.5°
    if (this.lock && curAngle < 4.5 && best !== this.lock && best && (curAngle / this.lock.weight) < bestScore * 1.6) best = this.lock;
    if (best !== this.lock) {
      this.lock = best; this.lockSince = this.t;
      if (best) { sfx.tick(); haptics.lock(); this.setTag(best, d); this.shockT = this.t; } else this.setTag(null, d);
    }
  }

  private setTag(c: Candidate | null, d: Date) {
    if (this.tag) { this.hud.remove(this.tag); this.tag.material.map?.dispose(); this.tag = null; }
    if (!c) return;
    const sub = this.quickFact(c, d);
    this.tag = label([mono(KIND_LABEL[c.kind], 11, c.kind === 'probe' ? COL.cyan : COL.amber, 2.5), serif(prettyBayer(c.name), 34, COL.white), mono(sub, 11, COL.dim, 1.5)], 0.17, { backdrop: true });
    this.hud.add(this.tag);
  }
  private quickFact(c: Candidate, d: Date) {
    if (c.kind === 'artifact') { const ly = Math.round(this.voy.lyFromSun); return c.index === 0 ? `home · ${ly.toLocaleString('en-US')} light-years back · hold the pinch to fly there` : 'a discovery · pinch to read · hold to travel'; }
    const { data, obs } = ctx;
    if (c.kind === 'star') { const m = data.meta.named[c.index]; return `${m?.ly ? (m.ly < 100 ? m.ly.toFixed(1) : Math.round(m.ly).toLocaleString('en-US')) + ' light-years' : ''}${m?.sp ? ' · ' + m.sp.slice(0, 6) : ''}`; }
    if (c.kind === 'earth') return 'home';
    if (c.kind === 'planet' || c.kind === 'moon' || c.kind === 'sun' || c.kind === 'probe') { const b = bodyAt(data.eph, c.index, d, obs); const lt = b.distKm / 299792.458; return lt < 60 ? `${Math.round(b.distKm).toLocaleString('en-US')} km · ${lt.toFixed(2)} light-s` : lt < 3600 ? `${(lt / 60).toFixed(1)} light-minutes away` : `${(lt / 3600).toFixed(1)} light-hours away`; }
    if (c.kind === 'satellite') return 'live orbit · pinch for details';
    if ((c.kind === 'comet' || c.kind === 'asteroid') && data.small) {
      const b = bodyAt(smallEphemeris(data.small), c.index, d, obs), sun = bodyAt(data.eph, data.eph.bodies.findIndex((x) => x.name === 'Sun'), d, obs);
      const r = b.geo.clone().sub(sun.geo).length() / AU_KM, dd = b.distKm / AU_KM, m = smallMag(data.small, c.index, r, dd);
      return c.kind === 'comet' ? `about magnitude ${m.toFixed(0)} · ${m < 6 ? 'naked eye' : m < 9 ? 'binoculars' : 'telescope'}` : `${(b.distKm / 384400).toFixed(1)} Moon-distances away`;
    }
    if (c.kind === 'dso') { const o = DSOS[c.index]; return `${o.id} · ${o.ly >= 1e6 ? (o.ly / 1e6).toFixed(1) + 'M' : Math.round(o.ly).toLocaleString('en-US')} light-years`; }
    const h = data.exo.hosts[c.index]; return `${h.n} planet${h.n > 1 ? 's' : ''} · ${Math.round(h.ly).toLocaleString('en-US')} ly`;
  }

  private drawLock(d: Date) {
    const c = this.lock;
    if (!c) { this.brackets.visible = false; this.clearContour(); return; }
    const dir = this.worldDir(c);
    const age = this.t - this.lockSince;
    // bracket size ~ angular size of the object (min 1.2°), zooming in on acquisition
    let ang = 1.2;
    if (c.kind === 'moon' || c.kind === 'sun') { const b = this.sky.bodies.find((x) => x.idx === c.index)!.state!; ang = Math.max(ang, ((c.kind === 'moon' ? 1737 : 696000) / b.distKm) * 1.4 / DEG); }
    if (c.kind === 'dso') ang = Math.max(ang, PHOTO_FOV[DSOS[c.index].id] ? PHOTO_FOV[DSOS[c.index].id] * 0.45 : (DSOS[c.index].w / 60) * 0.6);
    const dist = 8, size = Math.tan(ang * DEG) * dist;
    const k = Math.min(1, age / 0.35), e = 1 - Math.pow(1 - k, 3);
    this.brackets.visible = true;
    this.brackets.position.copy(this.head).addScaledVector(dir, dist);
    this.brackets.lookAt(this.head);
    this.brackets.scale.setScalar(size * (2.4 - 1.4 * e));
    (this.brackets.getObjectByName('scan') as THREE.Object3D).rotation.z = this.t * 0.9;
    if (this.tag) {
      const right = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0)).normalize();
      this.tag.position.copy(this.head).addScaledVector(dir, 3).addScaledVector(right, Math.max(0.12, Math.tan(ang * DEG) * 3 * 1.5));
      this.tag.material.opacity = Math.min(1, age / 0.25);
    }
    // contour after a short dwell ("processing")
    if (age > 0.45 && this.contourFor !== c && this.t > this.holdContour) this.buildContour(c, d);
    if (this.contourMat) {
      const p = Math.min(1, (age - 0.45) / 1.1);
      this.contourMat.opacity = this.inspect ? 0.1 : 0.95;
      if (this.contour) this.contour.visible = !this.inspect; // recede while the hologram is open
      if (this.glowMat) { this.glowMat.opacity = this.contourMat.opacity * 0.32 * (0.85 + 0.15 * Math.sin(this.t * 2.2));
        if (this.bloomMat) { this.bloomMat.opacity = this.contourMat.opacity * 0.09; this.bloomMat.resolution.copy(this.contourMat.resolution); } this.glowMat.resolution.copy(this.contourMat.resolution); }
      if (this.pulseMat) { this.pulseMat.opacity = this.inspect ? 0 : 0.85 * p; this.pulseMat.dashOffset = -this.t * 38; this.pulseMat.resolution.copy(this.contourMat.resolution); }
      const geo = (this.contour as LineSegments2).geometry as LineSegmentsGeometry;
      geo.instanceCount = Math.max(1, Math.ceil(this.contourCount * p));
      this.contourMat.resolution.set(window.innerWidth, window.innerHeight);
    }
  }

  // ------------------------------------------------------------ spin, time-lapse, help, tutorial
  private spinInspect(dx: number, dy: number) {
    if (!this.inspect) return;
    const target = this.giant && this.giant.cand === this.inspect.cand ? this.giant.g.grab : this.inspect.holo.root;
    const cam = ctx.world.camera, q = cam.getWorldQuaternion(new THREE.Quaternion());
    const parentQ = target.parent ? target.parent.getWorldQuaternion(new THREE.Quaternion()).invert() : new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q).applyQuaternion(parentQ), right = new THREE.Vector3(1, 0, 0).applyQuaternion(q).applyQuaternion(parentQ);
    target.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(up, dx)).premultiply(new THREE.Quaternion().setFromAxisAngle(right, dy));
    if (this.tut === 2 && Math.abs(dx) + Math.abs(dy) > 0.02) this.setTut(3);
  }
  private tapInspect(d: Date) {
    this.lastToggle = this.t;
    if (this.lock && this.inspect && this.inspect.cand !== this.lock) this.openInspect(this.lock, d); else this.closeInspect();
  }
  private startLapse() {
    if (this.lapse) { this.windBack(); return; }
    // the time-lapse is the sky turning as seen from Earth, so 3D space folds away for it (and comes back after)
    const space = this.unfoldTo === 1; this.closeInspect(); this.unfoldTo = 0;
    const trails = buildTrails(ctx.data.stars, this.sky.starPos, this.sky.starMag, this.now());
    this.sky.sky.add(trails.obj);
    this.lapse = { t0: this.t, trails, base: this.timeOffset, space };
    sfx.swell(); haptics.swell();
    this.flash(`A night in ${LAPSE_SECONDS} seconds · ${LAPSE_HOURS} hours of real sky`, 4000);
    narrator.play('line:lapse');
  }
  /** Stop the time-lapse early without a jump: the night turns smoothly back to now. */
  windBack() {
    const L = this.lapse; if (!L || L.rew != null) return;
    const k = Math.min(1, (this.t - L.t0) / LAPSE_SECONDS);
    L.rew = this.t; L.rewFrom = this.timeOffset - L.base; L.rewE = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
    if (L.rewFrom > 0) { sfx.swell(); this.flash('Winding back to the live sky', 3000); }
  }
  /** Keep the headset smooth: watch frame time; thin the heaviest layers only if it can't keep up, restore when it can. */
  private tickQuality(dt: number) {
    const sess = ctx.world.session;
    if (!sess) { if (this.qApplied !== 2 && !this.phone) this.applyQuality(2); this.xrSetup = false; return; }
    if (!this.xrSetup) { // once per session: foveation, clear to transparent for passthrough, sound back on with the first touch
      this.xrSetup = true; this.qLevel = 2; this.qSince = this.t + 4; this.dtAvg = 1 / 72; // 4 s grace: shaders compile as the session starts
      try { ctx.world.renderer.xr.setFoveation(1); } catch { /* not supported */ }
      ctx.world.renderer.setClearColor(0x000000, 0);
      const wake = () => { sfx.unlock(); sfx.resume(); };
      sess.addEventListener('selectstart', wake); sess.addEventListener('squeezestart', wake); sess.addEventListener('visibilitychange', wake); wake();
    }
    if (dt <= 0 || dt > 0.25) return;
    this.dtAvg += (dt - this.dtAvg) * 0.05;
    const rate = (sess as unknown as { frameRate?: number }).frameRate || 72, target = 1 / rate;
    if (this.t - this.qSince > 1.5 && this.dtAvg > target * 1.18 && this.qLevel > 0) { this.qLevel--; this.qSince = this.t; this.dtAvg = target; }
    else if (this.t - this.qSince > 10 && this.dtAvg < target * 1.04 && this.qLevel < 2) { this.qLevel++; this.qSince = this.t; }
    if (this.qApplied !== this.qLevel) this.applyQuality(this.qLevel);
  }
  private applyQuality(level: number) {
    this.qApplied = level;
    const f = [0.32, 0.6, 1][level];
    const [mw, du] = this.mwVol.counts;
    this.mwVol.pts.geometry.setDrawRange(0, Math.floor(mw * f)); this.mwVol.dust.geometry.setDrawRange(0, Math.floor(du * f));
    const fc = (this.field.pts.geometry.attributes.position as THREE.BufferAttribute).count; this.field.pts.geometry.setDrawRange(0, Math.floor(fc * Math.max(0.35, f)));
    this.travelFx.budget([450, 800, 1400][level]);
    this.cmbLay?.budget([3, 4, 6][level]);
    this.voy?.budget(level);
  }
  /** 3D space, far out: infinite layers stay with you, the edge of the map, discoveries, fast travel */
  private tickVoyage(dt: number, time: number) {
    const v = this.voy, sky = this.sky.sky;
    sky.updateMatrixWorld();
    // the Milky Way panorama, the distant galaxies, the gas glow and the oldest light are effectively at infinity:
    // they stay centred on you however far you fly (only the measured stars move past)
    this.farCenter.copy(this.head); sky.worldToLocal(this.farCenter); if (this.unfold < 0.01) this.farCenter.set(0, 0, 0);
    for (const o of [this.mw.mesh, this.mwVol.pts, this.mwVol.dust, this.field.pts, this.clouds.group, this.cmb.mesh]) o.position.copy(this.farCenter);
    v.update(this.head, ctx.world.camera, time, this.unfold, this.phase === 'explore' ? 1 : 0, ctx.px);
    if (this.inspect?.cand.kind === 'artifact') { const m = v.items[this.inspect.cand.index].model; if (m) m.visible = false; } // its card shows the model; no double behind it
    // constellations only mean something seen from Earth: they fade as you leave home
    this.sky.setFarFade(1 - THREE.MathUtils.smoothstep(v.lyFromSun, 250, 900));
    for (const c of this.eggCands) { const it = v.items[c.index]; c.visible = it.holder.visible && (c.index === 0 ? v.far : it.found || it.holder.getWorldPosition(new THREE.Vector3()).distanceTo(this.head) < 38); }
    // crossing the edge of the measured map, once per trip
    if (v.far && !this.edgeShown && this.unfold > 0.9) {
      this.edgeShown = true;
      this.edgeCard(); narrator.hint('line:edge'); sfx.swell(); haptics.swell();
    }
    if (this.unfold < 0.5) this.edgeShown = false;
    // fast travel in progress
    this.glideVel.set(0, 0, 0);
    if (this.glide) {
      const g = this.glide, k = Math.min(1, (this.t - g.t0) / g.dur), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const kPrev = Math.max(0, Math.min(1, (this.t - dt - g.t0) / g.dur)), ePrev = kPrev < 0.5 ? 4 * kPrev ** 3 : 1 - Math.pow(-2 * kPrev + 2, 3) / 2;
      this.uniAnchor.copy(g.from).addScaledVector(g.delta, e);
      if (dt > 0) this.glideVel.copy(g.delta).multiplyScalar(-(e - ePrev) / dt).clampLength(0, 4);
      if (k >= 1) this.glide = null;
    }
  }
  /** Glide through the 3D map so that `target` (world point) ends up `stop` metres in front of you; home when target is the Sun. */
  private glideTo(target: THREE.Vector3, stop: number) {
    if (this.unfold < 0.5) return;
    const u = target.clone().sub(this.head), dist = u.length(); if (dist < 0.5) return; u.normalize();
    const delta = this.head.clone().addScaledVector(u, stop).sub(target);
    this.glide = { from: this.uniAnchor.clone(), delta, t0: this.t, dur: THREE.MathUtils.clamp(delta.length() / 22, 2.2, 7) };
    this.flyV = 0; sfx.swell(); haptics.swell();
  }
  private travelToLock() {
    const c = this.lock; if (!c || c.kind !== 'artifact') return;
    const w = this.voy.items[c.index].holder.getWorldPosition(new THREE.Vector3());
    this.glideTo(w, c.index === 0 ? 0 : 8); this.flash(c.index === 0 ? 'Gliding home' : `Travelling to ${c.name}`, 2200);
  }
  private edgeCard() {
    if (this.toast) { this.hud.remove(this.toast.s); this.toast = null; }
    const s = label([mono('EDGE OF THE MAP', 12, COL.amber, 3), serif('You have left every star we have measured.', 34, COL.white, true), serif('Beyond here the map is blank. The stars you see now are real in kind, not in place:', 22, '#cfe6f5', true), serif('a statistical field of the Milky Way’s unmeasured stars.', 22, '#cfe6f5', true), mono('The golden beacon is the Sun · pinch and hold it to glide home · six discoveries are hidden out here', 11, COL.dim, 2)], 0.3, { align: 'center', backdrop: true });
    s.renderOrder = 95; this.hud.add(s); this.toast = { s, until: this.t + 11 };
  }
  private endLapse(quiet = false) {
    if (!this.lapse) return;
    this.sky.sky.remove(this.lapse.trails.obj); this.lapse.trails.dispose();
    const space = this.lapse.space;
    this.timeOffset = this.lapse.base; this.lapse = null; if (!quiet) this.flash('Back to the live sky');
    // you were in 3D space before: unfold back into it (unless deep time or an open object has taken over meanwhile)
    if (space && this.unfoldTo === 0 && !this.epoch.on && !this.inspect && this.phase === 'explore') { this.unfoldTo = 1; this.uniAnchor.copy(this.anchor); this.shellYaw = Math.atan2(this.fwd.x, -this.fwd.z) + 0.5; }
  }
  private tickLapse(t: number) {
    if (!this.lapse) return;
    const k = (t - this.lapse.t0) / LAPSE_SECONDS;
    const run = Math.min(1, k), e = run < 0.5 ? 2 * run * run : 1 - Math.pow(-2 * run + 2, 2) / 2; // ease in-out
    this.timeOffset = this.lapse.base + e * LAPSE_HOURS * 3600e3;
    const fade = k < 1 ? Math.min(1, k * 8) : THREE.MathUtils.clamp(1 - (k - 1.2) / 0.3, 0, 1);
    this.lapse.trails.update(e, fade);
    // then the night winds smoothly back to now (no jump), and the trails are already gone
    if (this.lapse.rew != null) { // asked to stop early: fade the trails and wind back from right here
      const b = Math.min(1, (t - this.lapse.rew) / 3.5), eb = b < 0.5 ? 2 * b * b : 1 - Math.pow(-2 * b + 2, 2) / 2;
      this.lapse.trails.update(this.lapse.rewE ?? 1, Math.max(0, 1 - b * 3));
      this.timeOffset = this.lapse.base + (1 - eb) * (this.lapse.rewFrom ?? 0);
      if (b >= 1) this.endLapse(true);
      return;
    }
    const back = (t - this.lapse.t0 - 1.5 * LAPSE_SECONDS) / 4;
    if (back > 0) {
      if (this.lapse.trails.obj.parent) { this.sky.sky.remove(this.lapse.trails.obj); sfx.swell(); this.flash('Winding back to the live sky', 3000); }
      const b = Math.min(1, back), eb = b < 0.5 ? 2 * b * b : 1 - Math.pow(-2 * b + 2, 2) / 2;
      this.timeOffset = this.lapse.base + (1 - eb) * LAPSE_HOURS * 3600e3;
      if (b >= 1) this.endLapse(true);
    }
  }
  private toggleHelp() {
    if (this.help) { ctx.world.scene.remove(this.help.mesh); this.help.mesh.geometry.dispose(); this.help = null; return; }
    this.help = helpCard(this.phone); ctx.world.scene.add(this.help.mesh);
    narrator.play('line:help');
  }
  /** Everything the narrator can say, for pre-recording with a neural voice (scripts/voice). */
  narrationScript() {
    const { data, obs } = ctx, d = this.now(), out: { id: string; text: string }[] = [];
    for (const c of this.sky.cands) {
      if (c.kind === 'exohost') continue; // assembled from pieces below
      const id = `${c.kind}:${c.name}`;
      if (out.some((o) => o.id === id)) continue; // e.g. several "SL-16 R/B" rocket stages share one clip
      out.push({ id: `${c.kind}:${c.name}`, text: recordedScript(c.kind, infoFor(c, data, this.sky, d, obs, this.sats)) });
    }
    EXO_COUNT.forEach((t, n) => t && out.push({ id: `exo-n:${n}`, text: t }));
    EXO_DIST.forEach(([, t], i) => out.push({ id: `exo-dist:${i}`, text: t }));
    for (const f of new Set(data.exo.hosts.map((h) => h.fac))) out.push({ id: `exo-fac:${f}`, text: facilityWords(f) });
    out.push(...exoPieces(data.exo.hosts.map((h) => h.yr)));
    for (const [k, t] of Object.entries(LINES)) out.push({ id: `line:${k}`, text: t });
    return out;
  }
  /** First-run guide: each step waits until you have actually done it. */
  private setTut(n: number) {
    this.tut = n; this.tutT = this.t;
    // Farside is an app: the guide speaks about dragging, clicking and tapping (phone lines come from the recorded phone set)
    const touch = this.phone || inputMode() === 'touch', tap = touch ? 'Tap' : 'Click';
    const steps: [string, string, string][] = [
      [this.phone ? 'Point at a bright star or planet' : 'Drag a bright star or planet to the middle', 'it locks on by itself', 'Look at a bright star or a planet. It locks on by itself.'],
      [`${tap} to open it`, this.phone ? 'anywhere on the screen' : 'anywhere in the sky', touch ? 'Now tap to open it.' : ''],
      ['Drag to spin it', `${tap.toLowerCase()} again to close it`, touch ? 'Drag to spin it around. Tap to close it.' : ''],
      [`${tap} to close`, '', ''],
      ['Ask anything below', 'or open Layers for all the stars, star drift and the Big Bang glow', ''],
    ];
    if (n >= steps.length) { this.tut = -1; this.say(''); try { localStorage.setItem('px-tut', 'done'); } catch { /* blocked */ } return; } // the tour is over
    const [a, b, v] = steps[n]; this.say(a, b); if (v) narrator.hint(`line:tut-${n}${touch && n !== 0 ? '-phone' : ''}`); // waits for any reading to finish
  }
  private tickTutorial() {
    // the tutorial ends by unfolding the sky into 3D space: the first minute goes from "your sky tonight" to "how deep it really is"
    if (this.revealAt > 0 && this.t > this.revealAt) {
      if (this.inspect || this.epoch.on || this.lapse || this.phase !== 'explore') this.revealAt = this.t + 2;
      else { this.revealAt = -1; if (this.unfoldTo === 0) this.pressDock('space'); }
    }
    if (this.epoch.on) { this.say(""); return; } // Deep time has its own readout; the tutorial waits
    if (this.tut < 0) return;
    if (this.tut === 0 && this.lock && this.t - this.lockSince > 0.8 && this.hud.visible) this.setTut(1);
    if (this.tut === 4 && (this.dockShown > 0.5 || this.t - this.tutT > 9 || (!ctx.world.session && this.t - this.tutT > 6))) this.setTut(5);
  }
  private startTutorial() { let done = false; try { done = localStorage.getItem('px-tut') === 'done'; } catch { /* ignore */ } if (!done) this.setTut(0); }

  /** From your eyes to where the object is drawn (stars sit at their own depth). */
  private worldDir(c: Candidate) {
    if (c.kind === 'artifact') return this.voy.items[c.index].holder.getWorldPosition(new THREE.Vector3()).sub(this.head).normalize();
    // Sun, Moon, planets and probes: aim at where they are drawn (in 3D space they come in close around you)
    if (c.kind === 'earth') return this.sky.earth.getWorldPosition(new THREE.Vector3()).sub(this.head).normalize();
    if (c.kind === 'satellite') return this.sky.satLocal(c.index, new THREE.Vector3()).applyMatrix4(this.sky.sky.matrix).sub(this.head).normalize();
    if ((c.kind === 'comet' || c.kind === 'asteroid') && this.small.items[c.index]) return this.small.items[c.index].g.getWorldPosition(new THREE.Vector3()).sub(this.head).normalize();
    if (c.kind === 'planet' || c.kind === 'moon' || c.kind === 'sun' || c.kind === 'probe') { const b = this.sky.bodies.find((x) => x.idx === c.index); if (b) return b.group.getWorldPosition(new THREE.Vector3()).sub(this.head).normalize(); }
    const r = c.kind === 'star' ? this.sky.starPos[c.index].length() : c.kind === 'exohost' ? depthOf(ctx.data.exo.hosts[c.index].ly || 3000) : R * 0.99;
    return c.dir.clone().multiplyScalar(r).applyMatrix4(this.sky.sky.matrix).sub(this.head).normalize();
  }
  private clearContour() {
    if (this.contour) { this.sky.sky.remove(this.contour); (this.contour as THREE.Mesh).geometry?.dispose(); }
    this.glowMat = null; this.pulseMat = null;
    this.contour = null; this.contourFor = null; this.contourMat = null; this.contourCount = 0;
  }
  private buildContour(c: Candidate, d: Date) {
    this.clearContour();
    const { data, obs } = ctx;
    const pts: number[] = [];
    const marks: { v: THREE.Vector3; text: string }[] = [];
    const push = (a: THREE.Vector3, b: THREE.Vector3, r = R * 0.995) => pts.push(a.x * r, a.y * r, a.z * r, b.x * r, b.y * r, b.z * r);
    let color = 0x9fd8ff;
    if (c.kind === 'star') {
      const con = data.cons.cons.find((k) => k.segs.includes(c.index));
      if (con) for (let i = 0; i < con.segs.length; i += 2) { const a = this.sky.starPos[con.segs[i]], b = this.sky.starPos[con.segs[i + 1]]; pts.push(a.x, a.y, a.z, b.x, b.y, b.z); }
      if (con) this.flashCon(con.name);
    } else if (this.unfold < 0.5 && (c.kind === 'planet' || c.kind === 'moon' || ((c.kind === 'comet' || c.kind === 'asteroid') && data.small))) {
      // its real path across the stars, ±45 days (from the ephemeris); a sky-view idea, so not in 3D space where it sits up close
      color = 0x8ab4f8;
      let prev: THREE.Vector3 | null = null;
      const ephT = c.kind === 'comet' || c.kind === 'asteroid' ? smallEphemeris(data.small!) : data.eph;
      if (c.kind === 'comet') color = 0xa8ffd8;
      const span = c.kind === 'moon' ? 2 : c.kind === 'asteroid' ? 8 : c.kind === 'comet' ? 30 : 45;
      const step = c.kind === 'moon' ? 0.1 : c.kind === 'asteroid' ? 0.25 : 1;
      let last: Date | null = null;
      const fmtD = (x: Date) => x.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      for (let k = -span; k <= span; k += step) {
        const dd = new Date(d.getTime() + k * 86400000);
        if (!ephemerisInRange(ephT, dd)) continue; // only draw where we have real positions
        const b = bodyAt(ephT, c.index, dd, obs);
        const v = (c.kind === 'asteroid' ? b.topo : b.geo).clone().normalize(); // close flybys: as seen from where you sit
        if (prev && prev.distanceTo(v) < 0.5) push(prev, v);
        if (!marks.length) marks.push({ v, text: `was here ${fmtD(dd)}` });
        prev = v; last = dd;
      }
      if (prev && last) marks.push({ v: prev, text: `will be here ${fmtD(last)}` });
    } else if (c.kind === 'satellite' && this.unfold < 0.5) {
      // where it goes in the next 2 minutes (a sky-view idea, like the planets' paths: not in 3D space)
      color = 0xbfffe6;
      let prev: THREE.Vector3 | null = null;
      for (let s = 0; s <= 120; s += 4) {
        const v = satTopo(this.sats[c.index], new Date(d.getTime() + s * 1000), obs);
        if (!v) break; const n = v.normalize();
        if (prev) push(prev, n, R * 0.98);
        prev = n.clone();
      }
    } else if (c.kind === 'dso' && PHOTO_FOV[DSOS[c.index].id]) {
      color = 0x8ab4f8;
      const v = c.dir.clone().normalize(), e = new THREE.Vector3(0, 0, 1).cross(v).normalize(), n = new THREE.Vector3().crossVectors(v, e);
      const rad = Math.tan(PHOTO_FOV[DSOS[c.index].id] * 0.42 * DEG);
      for (let k = 0; k < 96; k++) { const a0 = (k / 96) * Math.PI * 2, a1 = ((k + 1) / 96) * Math.PI * 2; push(v.clone().addScaledVector(e, Math.cos(a0) * rad).addScaledVector(n, Math.sin(a0) * rad).normalize(), v.clone().addScaledVector(e, Math.cos(a1) * rad).addScaledVector(n, Math.sin(a1) * rad).normalize()); }
    } else if (c.kind === 'dso') {
      color = 0x8ab4f8;
      const line = this.sky.dsoGroup.children[c.index * 2] as THREE.Line;
      const p = line.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count - 1; i++) pts.push(p.getX(i), p.getY(i), p.getZ(i), p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1));
    } else if (c.kind === 'exohost' || c.kind === 'probe' || c.kind === 'sun') {
      color = c.kind === 'probe' ? 0x8fe8ff : 0x8ab4f8;
      const v = c.dir.clone().normalize(), e = new THREE.Vector3(0, 0, 1).cross(v).normalize(), n = new THREE.Vector3().crossVectors(v, e);
      const rad = c.kind === 'sun' ? 0.012 : 0.008;
      for (let k = 0; k < 64; k++) { const a0 = (k / 64) * Math.PI * 2, a1 = ((k + 1) / 64) * Math.PI * 2; push(v.clone().addScaledVector(e, Math.cos(a0) * rad).addScaledVector(n, Math.sin(a0) * rad).normalize(), v.clone().addScaledVector(e, Math.cos(a1) * rad).addScaledVector(n, Math.sin(a1) * rad).normalize()); }
    }
    if (!pts.length) { this.contourFor = c; return; }
    const geo = new LineSegmentsGeometry(); geo.setPositions(pts);
    // paths (planets, Moon, satellites) fade toward their ends: "where it was, where it will be"
    const isPath = c.kind === 'planet' || c.kind === 'moon' || c.kind === 'satellite' || c.kind === 'comet' || c.kind === 'asteroid';
    const nv = pts.length / 3, cols: number[] = [];
    for (let i = 0; i < nv; i++) { const f = isPath ? Math.pow(Math.sin(Math.PI * (Math.floor(i / 2) + (i % 2)) / (nv / 2)), 1.5) : 1; cols.push(f, f, f); }
    geo.setColors(cols);
    const star = c.kind === 'star';
    const mat = new LineMaterial({ vertexColors: true, color: new THREE.Color(color).lerp(new THREE.Color(0xffffff), 0.35), linewidth: star ? 2.4 : 1.8, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
    mat.resolution.set(window.innerWidth, window.innerHeight);
    const l = new LineSegments2(geo, mat); l.frustumCulled = false; l.renderOrder = 8;
    // soft glow pass: same geometry, wide and faint, additive
    const gm = new LineMaterial({ vertexColors: true, color, linewidth: star ? 9 : 5, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
    gm.resolution.set(window.innerWidth, window.innerHeight);
    const glow = new LineSegments2(geo, gm); glow.frustumCulled = false; glow.renderOrder = 7; l.add(glow);
    const bm = new LineMaterial({ vertexColors: true, color, linewidth: 22, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
    bm.resolution.set(window.innerWidth, window.innerHeight);
    const bloom = new LineSegments2(geo, bm); bloom.frustumCulled = false; bloom.renderOrder = 7; bloom.visible = star; l.add(bloom); this.bloomMat = bm;
    // energy pulses travelling along the figure
    const pm = new LineMaterial({ color: 0xffffff, linewidth: 3.2, dashed: true, dashSize: 7, gapSize: 46, transparent: true, opacity: 0, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending });
    pm.resolution.set(window.innerWidth, window.innerHeight);
    const pulse = new LineSegments2(geo, pm); pulse.computeLineDistances(); pulse.frustumCulled = false; pulse.renderOrder = 9; pulse.visible = star; l.add(pulse);
    // say what the trail is, right on it
    if (marks.length === 2 && marks[0].v.angleTo(marks[1].v) < 5 * DEG) {
      // short trail (slow, distant world): one caption instead of two overlapping ones
      const t = label([mono('the trail = its path among the stars', 12, COL.amber, 2), mono(marks[0].text.replace('was here ', '') + ' → ' + marks[1].text.replace('will be here ', ''), 11, COL.dim, 2)], R * 0.035, { backdrop: true, align: 'center', pad: 6 });
      t.position.copy(c.dir).multiplyScalar(R * 0.99); t.center.set(0.5, 1.6); t.renderOrder = 9; l.add(t);
    } else for (const m of marks) { const t = label([mono(m.text, 12, COL.amber, 2)], R * 0.022, { backdrop: true, align: 'center', pad: 6 }); t.position.copy(m.v).multiplyScalar(R * 0.99); t.center.set(0.5, -0.4); t.renderOrder = 9; l.add(t); }
    this.pulseMat = pm;
    this.sky.sky.add(l);
    this.contour = l; this.contourFor = c; this.contourMat = mat; this.glowMat = gm; this.contourCount = pts.length / 6;
    sfx.trace();
    this.voice(c, d);
  }
  private conTag: THREE.Sprite | null = null;
  private flashCon(name: string) {
    if (this.conTag) this.hud.remove(this.conTag);
    this.conTag = label([mono('constellation', 10, COL.cyan, 3), serif(name, 30, '#cfefff', true)], 0.095, { backdrop: true });
    this.hud.add(this.conTag);
    const s = this.conTag;
    const t0 = this.t;
    const follow = () => { if (this.conTag !== s) return; s.position.copy(this.tag?.position || this.head).add(new THREE.Vector3(0, -0.11, 0)); s.material.opacity = Math.max(0, 1 - Math.max(0, this.t - t0 - 2.5)); if (this.t - t0 < 3.6 && this.lock) requestAnimationFrame(follow); else { this.hud.remove(s); if (this.conTag === s) this.conTag = null; } };
    follow();
  }

  // ------------------------------------------------------------ ambience (visual + sound)
  private ambience(t: number, q: THREE.Quaternion) {
    const ar = !!ctx.world.session || this.phone;
    this.mw.mat.uniforms.uHeadY.value = this.head.y; this.mw.mat.uniforms.uTime.value = t;
    // under the real sky, daylight and twilight wash out the Milky Way, the deep field and the motes (3D space keeps them)
    // (the Milky Way only in a properly dark sky: it showed through civil twilight)
    const dark = ar || this.unfold > 0.3 ? 1 : THREE.MathUtils.smoothstep(-this.sunAltNow, 8, 18);
    const under = this.unfold > 0.3 ? 1 : 0.8; // from the ground a little softer than out in space (it burnt out to white)
    this.dustFx.pts.visible = this.unfold > 0.3 || ar;
    this.mw.mat.uniforms.uGain.value = (ar ? (this.deep ? 0.36 : 0.22) : (this.deep ? 0.78 : 0.56) * under) * (0.93 + 0.07 * Math.sin(t * 0.42)) * dark;
    for (const [i, m] of this.mwVol.mats.entries()) { m.uniforms.uPx.value = ctx.px; m.uniforms.uHeadY.value = this.head.y; m.uniforms.uI.value = (i === 0 ? (ar ? 0.55 : under) * (this.deep ? 1.3 : 1) : (ar ? 0 : 0.2)) * dark; } // no dark dust over a real room
    for (const [i, n] of this.neb.items.entries()) {
      const locked = this.lock?.kind === 'dso' && this.lock.index === i;
      const target = locked ? (this.inspect ? 0.6 : 1.1) : this.deep ? 0.7 : n.photo ? 0.42 : 0.32;
      n.mat.uniforms.uI.value += (target - n.mat.uniforms.uI.value) * 0.05;
      n.mat.uniforms.uTime.value = t;
    }
    this.dustFx.mat.uniforms.uTime.value = t; this.dustFx.mat.uniforms.uPx.value = ctx.px;
    this.field.mat.uniforms.uTime.value = t; this.field.mat.uniforms.uPx.value = ctx.px; this.field.mat.uniforms.uI.value = (ar ? 0.6 : 1) * dark;
    for (const m of this.clouds.mats) { m.uniforms.uTime.value = t; m.uniforms.uI.value = (ar ? 0.45 : 1) * (this.deep ? 1.4 : 1); }
    if (this.dustFx.pts.position.distanceTo(this.head) > 2.5) this.dustFx.pts.position.copy(this.head);
    this.glowFx.mat.uniforms.uTime.value = t; this.glowFx.mat.uniforms.uI.value = (ar ? 0.6 : this.groundOn ? 0.45 : 1) * (1 - this.unfold);
    this.sky.local.visible = this.unfold < 0.4; // in 3D space there is no horizon to stand on
    this.land.group.visible = !ar && this.groundOn && this.unfold < 0.3;
    this.tickWeather(t, ar);
    if (this.land.group.visible) {
      const sl = this.lightsLocal(t);
      this.land.update(this.sunAltNow, t, { sun: sl.sun, moon: sl.moon, moonLit: this.moonLit, glow: THREE.MathUtils.clamp((6.5 - this.eyeLimit) / 2.5, 0.25, 1) });
    }
    this.tickEarth(t);
    // with the countryside as the horizon, Parallax's horizon line would cut through the trees (its ticks stay)
    this.sky.setRing?.(!this.land.group.visible);
    // room dimmer (mixed reality and phone): deeper in 3D space, where you are meant to be out among the stars
    { const want = ctx.world.session ? Math.max(this.roomDim, 0.88 * this.unfold) : 0; // phones dim the camera image itself (index.ts)
      this.veilNow += (want - this.veilNow) * 0.06; const vm = this.veil.material as THREE.MeshBasicMaterial; vm.opacity = this.veilNow;
      this.veil.visible = this.veilNow > 0.005; this.veil.position.copy(this.head); }
    { const want = this.inspect ? 0.5 : 0; this.focusNow += (want - this.focusNow) * 0.08;
      (this.focus.material as THREE.MeshBasicMaterial).opacity = this.focusNow; this.focus.visible = this.focusNow > 0.005; this.focus.position.copy(this.head); }
    { const gm = this.ground.material as THREE.ShaderMaterial, erase = ctx.world.session || this.phone;
      this.groundK += ((this.groundOn ? 1 - this.unfold : 0) - this.groundK) * 0.05; gm.uniforms.uK.value = this.groundK;
      if (gm.uniforms.uErase.value !== (erase ? 1 : 0)) { gm.uniforms.uErase.value = erase ? 1 : 0; gm.blending = erase ? THREE.CustomBlending : THREE.NormalBlending; Object.assign(gm, { blendSrc: THREE.ZeroFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor }); gm.needsUpdate = true; }
      this.ground.visible = this.groundK > 0.003 && !this.land.group.visible; this.ground.position.copy(this.head); } // the countryside is the ground
    // the oldest light: sweeps in as a wave, then gently breathes
    { const u = this.cmb.mat.uniforms, want = this.cmbOn && this.cmb.ready ? (ar ? 0.22 : 0.28) : 0;
      u.uI.value += (want - u.uI.value) * 0.03; u.uK.value = Math.min(1, Math.max(0, (t - this.cmbT0) / 5)); u.uTime.value = t;
      // it starts as the plasma's own even orange glow, then the light cools and the measured pattern emerges
      const ph = THREE.MathUtils.smoothstep(t - this.cmbT0, 4.5, 8); u.uPh.value = ph;
      this.cmb.mesh.visible = u.uI.value > 0.003;
      // ...and the light itself, in layers all around you, drifting in from every direction (fixed in the room)
      if (!this.cmbLay && this.cmb.ready) { this.cmbLay = cmbLayers(u.uMap.value as THREE.Texture, this.phone ? 4 : 6); this.cmbLay.group.position.copy(this.head); ctx.world.scene.add(this.cmbLay.group); if (ctx.world.session) this.cmbLay.budget([3, 4, 6][this.qLevel]); }
      if (this.cmbLay) { this.cmbLay.group.quaternion.copy(this.sky.sky.getWorldQuaternion(new THREE.Quaternion())); this.cmbLay.tick(t, u.uI.value / 0.28, ph); }
    }
    // Sagittarius A*: look at it and the starlight around it bends into an Einstein ring
    const sgr = (c: Candidate | null | undefined) => c?.kind === 'dso' && DSOS[c.index].id === 'SgrA';
    this.lensK += ((sgr(this.lock) || sgr(this.inspect?.cand) ? 1 : 0) - this.lensK) * 0.02;
    this.sky.setLens(SGR_DIR, this.lensK * (1 - this.unfold), 0.05);
    // meteors: real showers out of their real radiants (none in 3D space: they burn up in our air)
    this.meteors.group.visible = this.unfold < 0.05;
    const born = this.meteors.update(t, this.sky.sky, this.phase === 'explore' && this.unfold < 0.05 && !this.epoch.on, this.inspect ? 0.35 : this.lapse ? 3 : 1);
    if (born?.shower && !this.inspect && !this.showersSeen.has(born.shower.name)) {
      this.showersSeen.add(born.shower.name);
      this.flash(`A ${born.shower.one} meteor · dust from ${born.shower.parent}, burning up 100 km above you`, 4200);
    } else if (born?.fireball && !born.shower && !this.inspect && !this.showersSeen.has('fireball')) {
      this.showersSeen.add('fireball'); this.flash('A fireball · a pebble from space, burning up 100 km above you', 3600);
    }
    if (born?.fireball) haptics.pulse(0.08, 30);
    if (born) sfx.note(this.head.clone().add(new THREE.Vector3(0, 6, -6)), born.fireball ? 1568 : 2093, born.fireball ? 0.035 : 0.02);
    // lock shockwave
    const k = (t - this.shockT) / 0.7;
    this.shock.mesh.visible = k >= 0 && k < 1 && !!this.lock;
    if (this.shock.mesh.visible && this.lock) {
      const dir = this.worldDir(this.lock);
      this.shock.mesh.position.copy(this.head).addScaledVector(dir, 7.9); this.shock.mesh.lookAt(this.head);
      this.shock.mesh.scale.setScalar(0.25 + k * 1.6); this.shock.mat.uniforms.uK.value = k;
      this.shock.mat.uniforms.uCol.value.setHex(this.lock.kind === 'probe' ? 0x8fe8ff : this.lock.kind === 'satellite' ? 0xbfffe6 : 0x8ab4f8);
    }
    // sound follows your head; now and then a real bright star above you rings from where it is
    sfx.listener(this.head, this.fwd, new THREE.Vector3(0, 1, 0).applyQuaternion(q));
    if (t > this.nextChime && this.phase === 'explore') {
      this.nextChime = t + 4 + Math.random() * 7;
      const pool = this.sky.cands.filter((c) => c.kind === 'star' && this.sky.starMag[c.index] < 2.2);
      for (let tries = 0; tries < 6; tries++) {
        const c = pool[Math.floor(Math.random() * pool.length)]; if (!c) break;
        const dir = c.dir.clone().transformDirection(this.skyM); if (dir.y < 0.1) continue;
        sfx.star(this.head.clone().addScaledVector(dir, 8), bvToTemp(ctx.data.stars[c.index * 5 + 4]), 0.05);
        break;
      }
    }
  }
  private lightSeconds(c: Candidate, d: Date): number {
    if (c.kind === 'artifact') return lightSecondsFromLy(Math.max(1, this.voy.lyFromSun));
    const { data, obs } = ctx;
    if (c.kind === 'star') return lightSecondsFromLy(data.meta.named[c.index]?.ly || 0);
    if (c.kind === 'dso') return lightSecondsFromLy(DSOS[c.index].ly);
    if (c.kind === 'exohost') return lightSecondsFromLy(data.exo.hosts[c.index].ly);
    if ((c.kind === 'comet' || c.kind === 'asteroid') && data.small) return bodyAt(smallEphemeris(data.small), c.index, d, obs).distKm / 299792.458;
    if (c.kind === 'satellite') { const v = satTopo(this.sats[c.index], d, obs); return v ? v.length() / 299792.458 : (satAltitudeKm(this.sats[c.index], d) ?? 400) / 299792.458; }
    return bodyAt(data.eph, c.index, d, obs).distKm / 299792.458;
  }
  private distanceWords(ls: number) {
    const y = ls / 31557600;
    if (y >= 1e6) return `${(y / 1e6).toFixed(1)} million light-years`;
    if (y >= 1) return `${y < 100 ? y.toFixed(1) : Math.round(y).toLocaleString('en-US')} light-years`;
    if (ls >= 86400) return `${(ls / 86400).toFixed(1)} light-days`;
    if (ls >= 3600) return `${(ls / 3600).toFixed(1)} light-hours`;
    if (ls >= 60) return `${(ls / 60).toFixed(1)} light-minutes`;
    return ls >= 0.01 ? `${ls.toFixed(2)} light-seconds` : `${Math.round(ls * 299792.458).toLocaleString('en-US')} km`;
  }

  /** Each object has a voice: stars by temperature, planets by their own note. */
  private voice(c: Candidate, d: Date) {
    void d;
    const pos = this.head.clone().addScaledVector(c.dir.clone().transformDirection(this.skyM), 6);
    if (c.kind === 'star') return sfx.star(pos, bvToTemp(ctx.data.stars[c.index * 5 + 4]), 0.12);
    const NOTE: Record<string, number> = { Moon: 392, Sun: 196, Mercury: 784, Venus: 659, Mars: 330, Jupiter: 147, Saturn: 165, Uranus: 523, Neptune: 494, Pluto: 880 };
    sfx.note(pos, NOTE[c.name] || (c.kind === 'probe' ? 1175 : c.kind === 'satellite' ? 1568 : c.kind === 'dso' ? 220 : 587), 0.1);
  }

  // ------------------------------------------------------------ inspect
  /** Where the object and its card go (root-local metres; +x is to your right, the root faces you).
   *  Card: 0.36 m wide. The object is fitted into a fixed box, so the gap between them is always the same. */
  private layout(): Layout {
    const V = (x: number, y: number, z = 0) => new THREE.Vector3(x, y, z);
    if (this.phone && innerHeight > innerWidth) // portrait phone: object above, card below, both centred
      return { scale: 1.25, dist: 1.5, holo: V(0, 0.24), panel: V(0, -0.27, 0.02), panelYaw: 0, fit: 0.15, giant: V(0, 0.25), giantAng: 6 * DEG };
    // headset, desktop, landscape phone: object right, card left, angled toward you
    let dist = this.phone ? 1.4 : 1.0, giantAng = 10 * DEG;
    if (!ctx.world.session && !this.phone) {
      // desktop browser preview: arm's length is sized for a headset's wide view; a window is narrower (and the wheel may have
      // zoomed the sky), so fit the pair to the window instead: card ≈ half its height, card + object ≤ 60% of its width
      const cam = ctx.world.camera as THREE.PerspectiveCamera, v = 2 * Math.tan((cam.fov * DEG) / 2), h = v * cam.aspect;
      dist = Math.max(1.0, 0.58 / (0.5 * v), 1.05 / (0.6 * h));
      giantAng = Math.atan(Math.tan(giantAng) / dist); // the real planet shrinks with the distance, so it still sits beside the card
    }
    if (!ctx.world.session) {
      // Farside: the object's card is the app's side panel (left on wide screens, a bottom sheet on narrow ones);
      // the object sits in the middle of the space left free, with room around it for its facts
      const cam = ctx.world.camera as THREE.PerspectiveCamera, f = (innerHeight / 2) / Math.tan((cam.fov * DEG) / 2);
      const wide = innerWidth >= 900, offX = wide ? ((PANEL_PX + 24) / 2 / f) * dist / 1.3 : 0, offY = wide ? 0.02 : (innerHeight * 0.2 / f) * dist / 1.3;
      return { scale: 1.3, dist, holo: V(offX, offY), panel: V(-0.22, 0, 0.03), panelYaw: 0.24, fit: 0.12, giant: V(offX, offY), giantAng: giantAng * 0.75 };
    }
    return { scale: 1.3, dist, holo: V(0.2, 0), panel: V(-0.22, 0, 0.03), panelYaw: 0.24, fit: 0.17, giant: V(0.235, 0), giantAng };
  }
  private openInspect(c: Candidate, d: Date) {
    this.closeInspect();
    const { data, tex, obs } = ctx;
    const root = new THREE.Group();
    // open where you're looking, ~1 m away; pitch clamped to a comfortable band for a seated neck
    const flat = new THREE.Vector3(this.fwd.x, 0, this.fwd.z).normalize();
    const look = Math.asin(THREE.MathUtils.clamp(this.fwd.y, -1, 1));
    // the browser preview has no neck to spare: open right where the view points, even straight overhead
    const preview = !ctx.world.session && !this.phone;
    const pitch = THREE.MathUtils.clamp(look, -0.6, preview ? Math.PI / 2 : 1.15);
    // looking steeply down (e.g. at the Magellanic Clouds below your horizon): bring your view up to the panel
    if (look < pitch - 0.05) {
      const cam = ctx.world.camera;
      if (!ctx.world.session && !this.phone) { cam.rotation.order = 'YXZ'; const from = cam.rotation.x, t0 = performance.now(); const ease = () => { const k = Math.min(1, (performance.now() - t0) / 600); cam.rotation.x = from + (pitch - from) * (1 - Math.pow(1 - k, 3)); if (k < 1) requestAnimationFrame(ease); }; ease(); }
      else this.flash('Look up a little · it opened just above', 2600);
    }
    const dir = preview && look >= -0.6 ? this.fwd.clone().normalize() : flat.clone().multiplyScalar(Math.cos(pitch)).add(new THREE.Vector3(0, Math.sin(pitch), 0));
    // face you; in the preview square to the screen (lookAt tips over when the view points near the zenith)
    const faceYou = () => { if (preview) root.quaternion.copy(ctx.world.camera.getWorldQuaternion(new THREE.Quaternion())); else root.lookAt(this.head); };
    const lay = this.layout();
    if (c.name === 'Saturn') { lay.giantAng *= 0.55; lay.giant.x *= 1.1; } // its rings reach 2.3× the planet's radius: keep them clear of the card
    root.position.copy(this.head).addScaledVector(this.phone ? this.fwd : dir, lay.dist);
    const holo = buildHologram(c, data, this.sky, tex, this.sats, d);
    fitHologram(holo.root, lay.fit);
    const info = infoFor(c, data, this.sky, d, obs, this.sats);
    const pnl = buildPanel(info);
    // one layout for everything: the object on one side, the card on the other, the same gap every time
    holo.root.position.copy(lay.holo);
    pnl.mesh.position.copy(lay.panel); pnl.mesh.rotation.y = lay.panelYaw;
    root.add(holo.root, pnl.mesh);
    // Farside shows the object's facts in its app card; in the app the 3D model stays, the floating text panel does not
    if (!ctx.world.session) pnl.mesh.visible = false;
    // planets and the Moon: the real one swells up in the sky, into the same place a model would sit
    // (not one below your horizon, seen from the ground: there the real one would swell up inside the ground, out of
    // sight, and its facts point down into the terrain; its model opens beside the card instead, in the sky)
    const belowHere = this.groundOn && this.unfold < 0.3 && !ctx.world.session && this.worldDir(c).y < 0;
    const big = (c.kind === 'planet' || c.kind === 'moon') && !belowHere;
    if (big) {
      if (this.giant) { ctx.world.scene.remove(this.giant.g.group); this.giant.g.dispose(); }
      const g = giantWorld(c.name, tex); ctx.world.scene.add(g.group);
      faceYou();
      const to = lay.giant.clone().multiplyScalar(lay.scale).applyQuaternion(root.quaternion).add(root.position).sub(this.head).normalize();
      this.giant = { g, cand: c, to, ang: Math.atan(Math.tan(lay.giantAng) * lay.scale) };
      holo.root.visible = false;
      sfx.swell(); haptics.swell();
    }
    if (this.warpFx) { ctx.world.scene.remove(this.warpFx.obj); this.warpFx.dispose(); this.warpFx = null; }
    if (!this.reduceMotion) { this.warpFx = warp(this.head, this.worldDir(c)); ctx.world.scene.add(this.warpFx.obj); }
    if (c.kind === 'exohost') narrator.playSeq(exoClips(data.exo.hosts[c.index]));
    else narrator.play(`${c.kind}:${c.name}`); // every object has its own recorded clip
    if (this.tut === 1) this.setTut(2);
    // draw after the sky overlay so lines never cut through the hologram
    root.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) { m.transparent = true; } o.renderOrder = o === pnl.mesh ? 70 : (o.userData.ro ?? 60); });
    faceYou(); // set once: the panel stays put in the room instead of swivelling after you
    root.scale.setScalar(0.001);
    ctx.world.scene.add(root);
    // a small animated cue in the object's corner: this can be zoomed and pulled in (not on phones: they pinch the screen)
    const hint = this.phone || !ctx.world.session ? null : new ZoomHint(true, this.zoomSeen >= 2);
    if (hint) { hint.sprite.position.copy(lay.holo).add(new THREE.Vector3(lay.fit * 1.05, lay.fit * 1.05, 0.03)); root.add(hint.sprite); }
    const anchor = this.head.clone(), toRoot = root.position.clone().sub(anchor);
    this.inspect = { cand: c, root, holo, panel: pnl, scale: 1, lay, zoom: 1, dist: toRoot.length(), dir: toRoot.normalize(), anchor, baseQ: root.quaternion.clone(), lift: 0, hint, used: false };
    // however it was opened (a click in the sky, a label, the chat), the app shows its card and its facts branch off it
    if (!this.pickedFromApp) window.dispatchEvent(new CustomEvent('farside:inspect', { detail: { kind: 'candidate', cand: c } }));
    this.pickedFromApp = false;
    this.inspectT = this.t; // placeInspect() grows it in from here
    this.palm.k = 0; this.palm.held = 0; if (!this.palm.opened) this.palm.opened = this.t;
    // a new object is where your attention went: the tools give way
    if (this.dockOpen) { this.dockOpen = false; this.dockAway = 0; }
    sfx.open(); haptics.open();
  }
  private closeInspect() {
    if (!this.inspect) return;
    ctx.world.scene.remove(this.inspect.root);
    this.inspect.root.traverse((o) => { const m = o as THREE.Mesh; m.geometry?.dispose?.(); });
    this.inspect.hint?.dispose();
    this.inspect = null; sfx.close(); narrator.stop(); this.drag = null; this.spinV.set(0, 0); this.pinch2 = null;
    window.dispatchEvent(new CustomEvent('farside:closed'));
    if (this.tut === 2 || this.tut === 3) this.setTut(4);
    this.giant?.g.close();
  }
  /** times the zoom / pull-in gesture has been used (after two, the corner cue only shows briefly) */
  private zoomSeen = (() => { try { return +(localStorage.getItem('px-zoom-seen') || 0); } catch { return 0; } })();
  private zoomUsed() {
    const ins = this.inspect; if (!ins || ins.used) return;
    ins.used = true; this.zoomSeen++;
    try { localStorage.setItem('px-zoom-seen', String(this.zoomSeen)); } catch { /* ignore */ }
  }
  /** how much bigger the open object looks than when it opened: zoom, pulled closer, minus the lift while the tools are up */
  private inspectView() {
    const ins = this.inspect; if (!ins) return 1;
    const e = ins.lift * ins.lift * (3 - 2 * ins.lift);
    return ins.zoom * (ins.lay.dist / Math.max(ins.dist, 0.1)) * (1 - 0.22 * e) / (1 + 0.15 * e);
  }
  /** Every frame while a card is open: grow in, follow the zoom / pull-in gesture, and give way to the tool panel.
   *  Precedence: whatever you are using now gets the space. While the tools are open the card and its object glide
   *  up (~24° around you), step back and shrink a little; when the tools close they settle back where they were. */
  private placeInspect(dt: number) {
    const ins = this.inspect; if (!ins) return;
    const r = ins.root;
    const g = Math.min(1, (this.t - this.inspectT) / 0.42), grow = 0.001 + (1 - Math.pow(1 - g, 3)) * 0.999;
    const wantLift = this.dockOpen && this.dockShown > 0.05 ? 1 : 0;
    ins.lift += (wantLift - ins.lift) * Math.min(1, dt * 6);
    const e = ins.lift * ins.lift * (3 - 2 * ins.lift);
    if (!this.phone) { // on a phone the card already follows your view
      const right = new THREE.Vector3().crossVectors(ins.dir, new THREE.Vector3(0, 1, 0));
      const q = right.lengthSq() > 1e-6 ? new THREE.Quaternion().setFromAxisAngle(right.normalize(), 0.42 * e) : new THREE.Quaternion();
      r.position.copy(ins.dir).applyQuaternion(q).multiplyScalar(ins.dist * (1 + 0.15 * e)).add(ins.anchor);
      r.quaternion.copy(q).multiply(ins.baseQ);
    }
    r.scale.setScalar(ins.lay.scale * ins.zoom * grow * (1 - 0.22 * e));
    if (ins.hint) {
      const age = this.t - this.inspectT, life = ins.hint.brief ? 4.5 : 10;
      const show = age > 0.8 && age < life && !ins.used && this.palm.k < 0.05 && ins.lift < 0.05;
      ins.hint.update(dt, show, this.t);
    }
  }

  // ------------------------------------------------------------ dock (poke with index finger, or click)
  /** Deep time: the stars on their real paths, ±200,000 years */
  // a milestone is announced once: scrubbing back and forth across it (or the dial easing past and settling back)
  // only ticks, it doesn't make the guide repeat itself within 20 s
  private epochSaid: Record<string, number> = {};
  epoch = deepTime((m) => {
    sfx.tick(); haptics.pulse(0.04, 20);
    const now = performance.now() / 1000;
    if (now - (this.epochSaid[m.id] ?? -99) > 20) { this.epochSaid[m.id] = now; narrator.hint(`line:epoch-${m.id}`); }
  });
  private epochFling = 0; private epochKey = 0; private poleT = 0; private poleName = '';
  private brightNamed: number[] | null = null;
  private dockPos = new THREE.Vector3(); private dockShown = 0;
  private revealAt = -1; private toolsCue: THREE.Sprite | null = null;
  private dockSeen = (() => { try { return localStorage.getItem('px-dock-seen') === '1'; } catch { return false; } })();
  /** keeps the tool ring away (used when filming objects that sit low in the sky) */
  dockOff = false;
  /** XR only: appears at lap height when you glance down, so it never sits on the sky. */
  /** The tools live behind a small handle at your lap: looking down only shows the handle (so exploring the sky below
   *  costs nothing); reaching toward it, or looking at it and pinching, pulls the panel open. */
  dockOpen = false; private handleShown = 0; private dockAway = 0; private dockHandle: THREE.Sprite | null = null; private handleArmed = false; private handleRing: THREE.Sprite | null = null; private handleGaze = 0;
  private placeDock(dt: number, hands: Hands) {
    // ~25° below the horizon; with a card open, a steeper ~40° glance, and the handle sits lower and nearer, under the card
    const lookingDown = this.fwd.y < (this.inspect ? -0.64 : -0.42);
    const can = !!ctx.world.session && this.phase === 'explore' && !this.dockOff;
    const handleWant = can && lookingDown && !this.dockOpen;
    if (can && lookingDown && this.handleShown === 0 && this.dockShown === 0) {
      const flat = new THREE.Vector3(this.fwd.x, 0, this.fwd.z).normalize();
      this.dockPos.copy(this.head).addScaledVector(flat, this.inspect ? 0.3 : 0.38).add(new THREE.Vector3(0, this.inspect ? -0.55 : -0.4, 0)); // pinned while visible, so it can be poked
    }
    this.handleShown = THREE.MathUtils.clamp(this.handleShown + (handleWant ? dt * 5 : -dt * 6), 0, 1);
    if (!this.dockHandle) { this.dockHandle = toolsBadge(); this.dockHandle.renderOrder = 83; this.hud.add(this.dockHandle); this.handleRing = badgeRing(); this.handleRing.renderOrder = 84; this.hud.add(this.handleRing); }
    // nearest fingertip (or hand) to the tools
    let reach = Infinity; for (const tp of hands.tips) reach = Math.min(reach, tp.distanceTo(this.dockPos));
    const gazeOn = new THREE.Ray(this.head.clone(), this.fwd.clone()).distanceToPoint(this.dockPos) < 0.075;
    this.dockHandle.visible = this.handleShown > 0.01;
    if (this.dockHandle.visible) {
      // a round badge in the tool-button style: breathes gently so it catches the eye, grows a little when aimed at
      const want = (gazeOn ? 1.12 : 1) * (1 + 0.035 * Math.sin(this.t * 3));
      this.dockHandle.position.copy(this.dockPos);
      this.dockHandle.scale.set(0.12 * want, 0.15 * want, 1);
      this.dockHandle.material.opacity = this.handleShown * (gazeOn ? 1 : 0.88 + 0.12 * Math.sin(this.t * 3));
    }
    // while you look at it: a light runs round its edge (it's live, pinch now), and your reticle stays on top of it
    this.handleGaze = THREE.MathUtils.clamp(this.handleGaze + (gazeOn && this.dockHandle.visible ? dt * 6 : -dt * 4), 0, 1);
    const ring = this.handleRing!; ring.visible = this.dockHandle.visible && this.handleGaze > 0.01;
    if (ring.visible) {
      const sc = this.dockHandle.scale.x / 0.12, up = new THREE.Vector3(0, 1, 0).applyQuaternion(ctx.world.camera.getWorldQuaternion(new THREE.Quaternion()));
      ring.position.copy(this.dockPos).addScaledVector(up, 0.0197 * sc); // centred on the badge's circle
      ring.scale.setScalar(0.124 * sc * (1 + 0.02 * Math.sin(this.t * 6)));
      ring.material.rotation = -this.t * 3.2; ring.material.opacity = this.handleGaze * this.handleShown;
    }
    this.reticle.renderOrder = this.handleGaze > 0.01 ? 85 : 40;
    // Opens only on purpose: look at it and pinch (or click), or bring a fingertip to it and touch it.
    // A finger that was already resting near the spot when the handle appeared doesn't count until it has moved away,
    // so glancing down with your hands in your lap no longer pops the panel open.
    if (this.handleShown === 0) this.handleArmed = false;
    if (this.handleShown > 0.5 && reach > 0.1) this.handleArmed = true;
    if (!this.dockOpen && this.handleShown > 0.5) {
      if ((this.handleArmed && reach < 0.06) || (gazeOn && (hands.pinchStart || this.clickQueued))) {
        this.dockOpen = true; this.dockAway = 0; sfx.tick(); haptics.pulse(0.12, 24);
        if (gazeOn) { hands.pinchStart = false; this.clickQueued = false; }
      }
    }
    // closes once you have looked up and your hands have left it (a short grace, so a glance away doesn't snap it shut)
    if (this.dockOpen) { this.dockAway = (!lookingDown && reach > 0.14) || !can ? this.dockAway + dt : 0; if (this.dockAway > 0.6) this.dockOpen = false; }
    const want = can && this.dockOpen;
    this.dockShown = THREE.MathUtils.clamp(this.dockShown + (want ? dt * 5 : -dt * 4), 0, 1);
    this.dock.visible = this.dockShown > 0.01;
    this.dock.position.copy(this.dockPos);
    this.dock.lookAt(this.head);
    this.dock.scale.setScalar((0.85 + 0.15 * this.dockShown) * 1.25);
    if (this.dockShown > 0.5 && !this.dockSeen) { this.dockSeen = true; try { localStorage.setItem('px-dock-seen', '1'); } catch { /* ignore */ } }
    // until the tools have been found once: a small cue at the bottom of the view
    const cue = !!ctx.world.session && !this.dockSeen && this.phase === "explore" && this.tut < 0 && !this.inspect && !this.help && !this.epoch.on && !lookingDown;
    if (cue && !this.toolsCue) { this.toolsCue = label([mono('Glance down, reach for your tools  ↓', 14, COL.amber, 3)], 0.07, { align: 'center', backdrop: true }); this.toolsCue.renderOrder = 94; this.hud.add(this.toolsCue); }
    if (this.toolsCue) {
      this.toolsCue.visible = cue;
      if (cue) { const q = ctx.world.camera.getWorldQuaternion(new THREE.Quaternion()); this.toolsCue.position.copy(this.head).addScaledVector(this.fwd, 1.2).add(new THREE.Vector3(0, -0.3, 0).applyQuaternion(q)); this.toolsCue.material.opacity = 0.8 + 0.2 * Math.sin(this.t * 2.4); }
    }
    for (const b of this.dockButtons) {
      const on = (b.id === 'voice' && narrator.on) || (b.id === 'help' && !!this.help) || (b.id === 'cmb' && this.cmbOn) || (b.id === 'room' && this.roomDim > 0.1) || (b.id === 'ground' && this.groundOn) || (b.id === 'blur' && this.blurOn) || (b.id === 'time' && !!this.lapse) || (b.id === 'epoch' && this.epoch.active) || (b.id === 'space' && this.unfoldTo === 1) || (b.id === 'deep' && this.deep) || (b.id === 'now' && this.timeOffset === 0) || (b.id === 'sound' && !sfx.muted);
      this.paintButton(b, on);
      (b.mesh.material as THREE.MeshBasicMaterial).opacity = this.dockShown;
      for (const m of this.dockBack) (m.material as THREE.MeshBasicMaterial).opacity = this.dockShown;
      b.cool = Math.max(0, b.cool - dt);
    }
    syncToolbar(this.deep, this.timeOffset === 0, this.unfoldTo === 1, !!this.lapse, narrator.on, !!this.help, this.cmbOn, this.groundOn, this.blurOn);
    document.querySelector('#tools [data-id=epoch]')?.classList.toggle('on', this.epoch.active);
  }
  /** Sitting still: now and then, one quiet fact about where you actually are. */
  private tickIdle(dt: number) {
    const busy = !!this.lock || !!this.inspect || !!this.lapse || this.phase !== 'explore' || !!this.help;
    this.idle = busy ? 0 : this.idle + dt;
    if (this.idle < 75) return;
    this.idle = 0;
    const spin = Math.round(1670 * Math.cos(ctx.obs.lat * DEG) / 10) * 10;
    const up = Math.round(ctx.data.meta.nakedEye / 2 / 100) * 100;
    const facts = [
      `Sitting still, you are moving at ${spin.toLocaleString('en-US')} km/h as Earth turns`,
      'Earth carries you around the Sun at 107,000 km/h · 30 km every second',
      'The Sun carries all of us around the galaxy at 828,000 km/h · one lap takes 230 million years',
      `About ${up.toLocaleString('en-US')} stars are above you right now that your eyes could see on a dark night`,
      'Every atom in you heavier than hydrogen was made inside a star',
      'The light from the farthest stars here left before anyone alive was born',
    ];
    this.flash(facts[this.idleN++ % facts.length], 6000);
  }
  /** Your hands, drawn: hidden in passthrough (you see your real ones), fading in as the room dims toward fully
   *  immersed, and always on in the desktop emulator. */
  private handsFx!: HandsFx;
  private drawHands(dt: number, hands: Hands) { // toWorld: XR reference space → scene (the player rig)
    const s = ctx.world.session, xr = ctx.world.renderer.xr;
    const emulator = !!(window as unknown as { IWER_DEVICE?: unknown }).IWER_DEVICE;
    const want = !s ? 0 : emulator ? 1 : THREE.MathUtils.smoothstep(this.roomDim, 0.6, 0.9);
    const origin = (ctx.world as unknown as { player: THREE.Object3D }).player.matrixWorld;
    this.handsFx.update(dt, s ?? null, xr.getFrame?.(), xr.getReferenceSpace?.() ?? undefined, origin, want, hands.sl, hands.sr);
  }
  /** Hands: turn a palm up while a panel is open, and the object floats down to rest above your hand. */
  private palmUp(): THREE.Vector3 | null {
    const s = ctx.world.session, xr = ctx.world.renderer.xr, frame = xr.getFrame?.(), ref = xr.getReferenceSpace?.();
    if (!s || !frame || !ref) return null;
    const origin = (ctx.world as unknown as { player: THREE.Object3D }).player.matrixWorld;
    let best: THREE.Vector3 | null = null, bestUp = 0.72;
    for (const src of s.inputSources) {
      const hand = src.hand; if (!hand || !frame.getJointPose) continue;
      const P = (n: XRHandJoint) => { const sp = hand.get(n); const p = sp && frame.getJointPose!(sp, ref); return p ? new THREE.Vector3(p.transform.position.x, p.transform.position.y, p.transform.position.z).applyMatrix4(origin) : null; };
      const w = P('wrist'), i = P('index-finger-metacarpal'), k = P('pinky-finger-metacarpal'), m = P('middle-finger-metacarpal');
      if (!w || !i || !k || !m) continue;
      // palm normal from the hand's own geometry (no reliance on joint axis conventions)
      const a = i.clone().sub(w), b = k.clone().sub(w);
      const n = (src.handedness === 'left' ? b.cross(a) : a.cross(b)).normalize();
      const centre = w.clone().lerp(m, 0.6);
      if (n.y > bestUp && centre.distanceTo(this.head) < 0.8) { bestUp = n.y; best = centre.addScaledVector(n, 0.11); }
    }
    return best;
  }
  private tickPalm(dt: number) {
    const ins = this.inspect; if (!ins) return;
    const p = this.palmUp();
    this.palm.held = p ? this.palm.held + dt : 0;
    if (p) this.palm.pos.lerp(p, this.palm.k > 0.05 ? 0.35 : 1);
    const want = this.palm.held > 0.3 ? 1 : 0, was = this.palm.k;
    this.palm.k += (want - this.palm.k) * Math.min(1, dt * 4);
    if (was < 0.5 && this.palm.k >= 0.5) { haptics.pulse(0.2, 30); sfx.tick(); }
    // first time with hands: a gentle hint after a few seconds
    if (ctx.world.session && this.hSeen && !narrator.busy && !this.palm.hinted && this.t - this.palm.opened > 6 && this.palm.opened > 0) { this.palm.hinted = true; this.flash('Tip · turn a hand palm-up and the object comes to rest above it', 4200); narrator.hint('line:palm'); }
    const h = ins.holo.root, k = this.palm.k;
    if (k < 0.002) { if (h.userData.palm) { h.position.copy(ins.lay.holo); h.scale.setScalar(ins.scale); h.userData.palm = false; h.visible = !(this.giant && this.giant.cand === ins.cand); } return; }
    h.userData.palm = true; h.visible = true;
    const local = ins.root.worldToLocal(this.palm.pos.clone());
    h.position.copy(ins.lay.holo).lerp(local, k);
    h.scale.setScalar(ins.scale * (1 - 0.45 * k)); // palm-sized
  }
  /** Live space-station passes: a heads-up before it rises, its path drawn across your sky, an arrow if you're looking away. */
  private tickPasses(d: Date) {
    const stations: [RegExp, string, string][] = [[/ISS \(ZARYA\)/, 'ISS', 'International Space Station'], [/CSS \(TIANHE\)|TIANHE/, 'CSS', 'Tiangong space station']];
    if (this.t - this.passT > 20) {
      this.passT = this.t;
      for (const [re, key] of stations) { const sat = this.sats.find((x) => re.test(x.name)); this.passes[key] = sat ? nextPass(sat, d, ctx.obs, 25) : null; }
    }
    if (this.phase !== 'explore' || this.lapse) { this.arrow.visible = false; return; }
    let active: { p: Pass; key: string; name: string } | null = null;
    for (const [, key, name] of stations) {
      const p = this.passes[key]; if (!p) continue;
      const now = d.getTime(), mins = Math.round((p.rise.getTime() - now) / 60e3);
      // one pass = one announcement (the prediction is re-run every 20 s and its rise time wobbles by seconds)
      const said = (tag: string) => Math.abs((this.passLast[key + tag] ?? -1e15) - p.peak.getTime()) < 8 * 60e3;
      const quiet = !!this.inspect; // never talk over a card you are reading: it waits until you close it
      if (now < p.rise.getTime() && mins <= 10 && !said('soon') && !quiet) {
        this.passLast[key + 'soon'] = p.peak.getTime();
        this.flash(`The ${name} rises in the ${p.riseDir} in ${Math.max(1, mins)} min · up to ${Math.round(p.maxAlt)}° · ${p.visible ? 'you can see it with your own eyes' : 'in Earth’s shadow or a bright sky, the marker shows it'}`, 5200);
        sfx.note(this.head.clone().add(new THREE.Vector3(0, 4, -4)), 1318, 0.04);
      }
      if (now >= p.rise.getTime() - 10 * 60e3 && now <= p.set.getTime()) active = active ?? { p, key, name };
      if (now >= p.rise.getTime() && now <= p.set.getTime() && !said('now') && !quiet) {
        this.passLast[key + 'now'] = this.passLast[key + 'soon'] = p.peak.getTime();
        this.flash(`The ${name} is passing over you right now · look ${p.peakDir}${p.visible ? ' · that moving star is it' : ''}`, 5200);
        narrator.hint(`line:${key.toLowerCase()}-now`); haptics.pulse(0.15, 40);
      }
    }
    // its whole path tonight, drawn once per pass
    const want = active ? `${active.key}@${active.p.rise.getTime()}` : '';
    if (want !== this.passKey) {
      if (this.passTrail) { this.sky.sky.remove(this.passTrail); this.passTrail.traverse((o) => (o as THREE.Mesh).geometry?.dispose?.()); this.passTrail = null; }
      this.passKey = want;
      if (active) {
        const g = new THREE.Group(), tr = active.p.track, pos: number[] = [], col: number[] = [];
        for (let i = 0; i + 1 < tr.length; i++) {
          const a = tr[i].clone().multiplyScalar(R * 0.975), b = tr[i + 1].clone().multiplyScalar(R * 0.975);
          pos.push(a.x, a.y, a.z, b.x, b.y, b.z);
          const f = (k: number) => Math.sin(Math.PI * k / (tr.length - 1)) * 0.75 + 0.1;
          col.push(0.75 * f(i), 1 * f(i), 0.9 * f(i), 0.75 * f(i + 1), 1 * f(i + 1), 0.9 * f(i + 1));
        }
        const geo = new LineSegmentsGeometry(); geo.setPositions(pos); geo.setColors(col);
        const line = new LineSegments2(geo, new LineMaterial({ vertexColors: true, linewidth: 2, transparent: true, opacity: 0.7, dashed: false, depthWrite: false, blending: THREE.AdditiveBlending }));
        line.frustumCulled = false; line.renderOrder = 8; g.add(line);
        const hm = (dd: Date) => dd.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        for (const [v, text] of [[tr[0], `${active.key} rises ${hm(active.p.rise)}`], [tr[tr.length - 1], `sets ${hm(active.p.set)}`]] as [THREE.Vector3, string][]) {
          const lb = label([mono(text, 12, '#bfffe6', 2)], R * 0.02, { backdrop: true, pad: 6 }); lb.position.copy(v).multiplyScalar(R * 0.97); lb.renderOrder = 9; g.add(lb);
        }
        this.sky.sky.add(g); this.passTrail = g;
      }
    }
    if (this.passTrail) for (const o of this.passTrail.children) { const m = (o as LineSegments2).material as LineMaterial; if (m?.isLineMaterial) m.resolution.set(innerWidth, innerHeight); }
    // arrow toward it while it is up and you are looking elsewhere
    let show = 0;
    if (active && d >= active.p.rise && d <= active.p.set && !this.inspect) {
      const sat = this.sats.find((x) => x.name === active!.p.sat.name)!, v = satTopo(sat, d, ctx.obs, new THREE.Vector3());
      if (v) {
        const w = v.normalize().transformDirection(this.sky.sky.matrixWorld), ang = w.angleTo(this.fwd);
        if (ang > 0.45) {
          const cq = ctx.world.camera.getWorldQuaternion(new THREE.Quaternion()), loc = w.clone().applyQuaternion(cq.clone().invert());
          const a = Math.atan2(loc.y, loc.x);
          this.arrow.position.copy(this.head).addScaledVector(this.fwd, 2.5).add(new THREE.Vector3(Math.cos(a) * 0.55, Math.sin(a) * 0.4, 0).applyQuaternion(cq));
          this.arrow.quaternion.copy(cq).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), a));
          show = 0.55 + 0.3 * Math.sin(this.t * 4);
        }
      }
    }
    const am = this.arrow.material as THREE.MeshBasicMaterial; am.opacity += (show - am.opacity) * 0.15; this.arrow.visible = am.opacity > 0.01;
  }
  /** Demo helper: jump the sky to a minute before the next space-station pass (it is the real sky at that moment). */
  jumpToPass() {
    const sat = this.sats.find((x) => /ISS \(ZARYA\)/.test(x.name)); if (!sat) return;
    let from = this.now();
    for (let k = 0; k < 48; k++) { const p = nextPass(sat, from, ctx.obs, 60); if (p && p.maxAlt > 25) { this.timeOffset += p.rise.getTime() - 60e3 - this.now().getTime(); this.passT = -99; this.flash(`Jumped to ${p.rise.toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })} · the next good ISS pass`, 4200); return; } from = new Date(from.getTime() + 60 * 60e3); }
    this.flash('No high ISS pass in the next two days');
  }
  pressDock(id: string) {
    sfx.tick(); haptics.press();
    if (id === 'deep') { this.deep = !this.deep; this.flash(this.deep ? `All the stars · ${ctx.data.meta.count.toLocaleString('en-US')} stars · ${ctx.data.exo.hosts.length.toLocaleString('en-US')} planet-hosting stars` : 'Naked-eye sky'); }
    if (id === 'align') this.startAlign();
    if (id === 'space') {
      this.unfoldTo = this.unfoldTo ? 0 : 1; this.uniAnchor.copy(this.anchor); this.shellYaw = Math.atan2(this.fwd.x, -this.fwd.z) + 0.5;
      if (this.unfoldTo) { this.uniScale = 1; sfx.swell(); }
      this.launchT = this.t; this.launchDir.copy(this.fwd).multiplyScalar(this.unfoldTo ? 1 : -1); // launch out among the stars (and fall back on the way home)
      if (this.unfoldTo) narrator.play('line:space');
      this.flash(this.unfoldTo ? '3D space · real directions, true distance order, distances compressed to fit · the planets, not to scale, sit close around you · lean to look around' : 'Back to the sky as you see it', 3600);
    }
    if (id === 'close') { this.dockOpen = false; this.dockAway = 0; return; }
    if (id === 'time') this.startLapse();
    if (id === 'epoch') {
      if (!ctx.data.vel) { this.flash('Star drift needs the star-motion data, which did not load'); return; }
      if (this.inspect) this.closeInspect();
      if (this.lapse) this.windBack();
      if (this.epoch.toggle()) { sfx.swell(); haptics.swell(); narrator.play('line:epoch'); this.flash(`Star drift · every star leaves a trail along its measured path · ${ctx.world.session || this.phone ? 'pinch and drag sideways' : 'drag the dial (or scroll)'}`, 5200); }
      else this.flash('Back to tonight', 2600);
    }
    if (id === 'room') { const steps = [0, 0.5, 0.85, 1]; const i = steps.findIndex((v) => v >= this.roomDim - 0.01); this.roomDim = steps[(i + 1) % steps.length]; this.flash(this.roomDim === 0 ? 'Room · fully visible' : this.roomDim < 0.6 ? 'Room · dimmed' : this.roomDim < 0.99 ? 'Room · nearly dark, stars at their best' : 'Fully immersed · your room is gone, only space'); }
    if (id === 'cmb') {
      this.cmbOn = !this.cmbOn; this.cmb.load(`${import.meta.env.BASE_URL}tex/cmb.jpg`);
      if (this.cmbOn) {
        // the wave of light starts where you are looking
        this.cmbT0 = this.t; this.cmbLay?.group.position.copy(this.head); this.cmb.mat.uniforms.uFrom.value.copy(this.fwd).transformDirection(this.sky.sky.matrixWorld.clone().invert());
        this.cmb.mat.uniforms.uK.value = 0; sfx.swell(); haptics.swell(); narrator.play('line:cmb');
        this.flash('The oldest light there is · 13.8 billion years old · from every direction at once', 5200);
      } else this.flash('Back to tonight’s sky');
    }
    if (id === 'blur') {
      this.blurOn = !this.blurOn; try { localStorage.setItem('px-blur', this.blurOn ? 'on' : 'off'); } catch { /* ignore */ }
      this.flash(this.blurOn ? 'Motion blur on' : 'Motion blur off · the stars stay sharp as you move', 2800); return;
    }
    if (id === 'ground') {
      this.groundOn = !this.groundOn; try { localStorage.setItem('px-ground', this.groundOn ? 'on' : 'off'); } catch { /* ignore */ }
      if (this.groundOn) this.flash('Sky only · nothing drawn below your horizon', 3200);
      else {
        const sun = this.sky.bodies.find((b) => b.name === 'Sun')?.state, alt = sun ? altAz(sun.topo.clone().normalize(), this.now(), ctx.obs).alt : 0;
        this.flash(alt < -6 ? `Full sky · the Earth turns see-through · the Sun is ${Math.round(-alt)}° beneath your feet` : 'Full sky · the Earth turns see-through beneath you', 4200);
      }
      return;
    }
    if (id === 'voice') { const on = narrator.toggle(); this.flash(on ? 'Voice guide on' : 'Voice guide off'); if (on) narrator.play('line:voice-on'); }
    if (id === 'help') this.toggleHelp();
    if (id === 'now') { this.timeOffset = 0; this.flash('Live sky'); }
    if (id === 'sound') { const on = sfx.toggle(); this.flash(on ? 'Sound on' : 'Sound off'); }
  }
  /** Three ways to press a tool: poke it with a fingertip, or aim at it (with your eyes, a hand or a controller) and pinch. */
  private dockHover: string | null = null;
  private pokeDock(hands: Hands): boolean {
    if (!this.dock.visible || this.dockShown < 0.5) { this.dockHover = null; if (this.hoverRing) this.hoverRing.visible = false; if (this.hoverTip) { this.dock.remove(this.hoverTip); this.hoverTip = null; this.hoverTipKey = ''; } return false; }
    const p = new THREE.Vector3();
    for (const tip of hands.tips) for (const b of this.dockButtons) {
      if (b.cool > 0) continue;
      b.mesh.getWorldPosition(p);
      if (p.distanceTo(tip) < 0.03) { b.cool = 0.8; this.pressDock(b.id); return true; }
    }
    // a fingertip coming close lights its button up before it touches
    let near: (typeof this.dockButtons)[number] | null = null, nearD = 0.07;
    for (const tip of hands.tips) for (const b of this.dockButtons) { b.mesh.getWorldPosition(p); const d = p.distanceTo(tip); if (d < nearD) { nearD = d; near = b; } }
    // aim: the closest button to any ray (gaze, then each hand/controller), within a button's radius
    // Your gaze (the reticle) decides: while you look at the panel, the button nearest to where you look is the one that
    // lights up, so there are no dead gaps between buttons. A small margin keeps the ring from flickering on a border.
    // Hand / controller rays only count when your gaze is off the panel.
    const nearestOn = (ray: THREE.Ray) => {
      let b0: (typeof this.dockButtons)[number] | null = null, d0 = Infinity, cur = Infinity;
      for (const b of this.dockButtons) {
        b.mesh.getWorldPosition(p);
        if (ray.direction.dot(p.clone().sub(ray.origin)) <= 0) continue;
        const d = ray.distanceToPoint(p);
        if (b.id === this.dockHover) cur = d;
        if (d < d0) { d0 = d; b0 = b; }
      }
      const reach = 0.052 * this.dock.scale.x / 1.25; // a little over half the button spacing
      if (!b0 || d0 > reach) return null;
      if (cur < reach && cur - d0 < 0.008) return this.dockButtons.find((b) => b.id === this.dockHover) ?? b0; // hysteresis
      return b0;
    };
    let best = nearestOn(new THREE.Ray(this.head.clone(), this.fwd.clone()));
    const rs = (ctx.world.player as unknown as { raySpaces?: { left: THREE.Object3D; right: THREE.Object3D } }).raySpaces;
    if (!best && ctx.world.session && rs) for (const o of [rs.left, rs.right]) {
      if (!o || best) continue; const q = o.getWorldQuaternion(new THREE.Quaternion());
      best = nearestOn(new THREE.Ray(o.getWorldPosition(new THREE.Vector3()), new THREE.Vector3(0, 0, -1).applyQuaternion(q)));
    }
    const hov = near ?? best;
    if (hov?.id !== this.dockHover) { this.dockHover = hov?.id ?? null; if (hov) { sfx.tick(); haptics.pulse(0.05, 10); } }
    for (const b of this.dockButtons) { const want = b.id === this.dockHover ? 1.22 : 1; b.mesh.scale.setScalar(b.mesh.scale.x + (want - b.mesh.scale.x) * 0.35); }
    // the ring and the tip line
    this.hoverRing.visible = !!hov;
    if (hov) { const k = hov.mesh.scale.x; this.hoverRing.position.set(hov.mesh.position.x, hov.mesh.position.y + 0.065 * (160 - 118) / 320 * k, 0.001); this.hoverRing.scale.setScalar(k * 0.86); this.hoverRing.scale.multiplyScalar(1 + 0.05 * Math.sin(this.t * 6)); (this.hoverRing.material as THREE.MeshBasicMaterial).opacity = this.dockShown; }
    const tipKey = hov ? `${hov.id}:${hov.mesh.userData.on}` : 'idle';
    if (tipKey !== this.hoverTipKey) {
      this.hoverTipKey = tipKey; if (this.hoverTip) { this.dock.remove(this.hoverTip); this.hoverTip.material.map?.dispose(); this.hoverTip = null; }
      if (!hov) {
        // nothing aimed at yet: say how the panel works, so it never looks inert
        const emu = !!(window as unknown as { IWER_DEVICE?: unknown }).IWER_DEVICE;
        this.hoverTip = label([mono(emu ? 'Look at a tool, then pinch (or click) to use it · or poke it' : 'Look at a tool, then pinch to use it · or poke it', 13, COL.dim, 2.5)], 0.03, { align: 'center', backdrop: true });
        this.hoverTip.position.set(0, -0.09, 0.002); this.hoverTip.renderOrder = 82; this.dock.add(this.hoverTip);
      } else {
        const act = hov.id === 'close' ? 'pinch to put the tools away (or just look up)' : ['align', 'help'].includes(hov.id) ? 'pinch to open' : hov.id === 'now' ? 'pinch to return to the live sky' : hov.id === 'room' ? 'pinch for the next step' : hov.mesh.userData.on ? 'pinch to turn off' : 'pinch to turn on';
        this.hoverTip = label([mono(`${hov.mesh.userData.text} · ${act}`, 13, COL.cyan, 2.5)], 0.03, { align: "center", backdrop: true });
        this.hoverTip.position.set(0, -0.09, 0.002); this.hoverTip.renderOrder = 82; this.dock.add(this.hoverTip);
      }
    }
    if (best && best.cool <= 0 && (hands.pinchStart || this.clickQueued)) { best.cool = 0.8; this.pressDock(best.id); hands.pinchStart = false; this.hoverTipKey = '-'; return true; }
    return false;
  }

  // ------------------------------------------------------------ input
  private pinchHeld = { left: 0, right: 0 };
  private readHands(): Hands {
    const xr = this.input.xr;
    const l = new THREE.Vector3(), r = new THREE.Vector3();
    const p = ctx.world.player;
    p.gripSpaces.left.getWorldPosition(l); p.gripSpaces.right.getWorldPosition(r);
    const gl = xr.gamepads.left, gr = xr.gamepads.right;
    const sl = !!gl?.getSelecting(), sr = !!gr?.getSelecting();
    const start = !!(gl?.getSelectStart() || gr?.getSelectStart());
    let long = false;
    for (const [k, on] of [['left', sl], ['right', sr]] as const) {
      if (on) { this.pinchHeld[k] += 1 / 72; if (this.pinchHeld[k] > 1.4 && this.pinchHeld[k] < 1.4 + 1 / 60) long = true; } else this.pinchHeld[k] = 0;
    }
    // real hand tracking jitters: smooth the positions two-hand gestures and dragging read (snap on a real jump)
    if (!this.hSeen || this.hl.distanceTo(l) > 0.25) this.hl.copy(l); else this.hl.lerp(l, 0.35);
    if (!this.hSeen || this.hr.distanceTo(r) > 0.25) this.hr.copy(r); else this.hr.lerp(r, 0.35);
    this.hSeen = true; l.copy(this.hl); r.copy(this.hr);
    const tips: THREE.Vector3[] = [];
    const ents = ctx.world.playerSpaceEntities.indexTipSpaces;
    for (const e of [ents.left, ents.right]) { const o = e?.object3D; if (o && ctx.world.session) tips.push(o.getWorldPosition(new THREE.Vector3())); }
    return { pinchStart: start && !(sl && sr), both: sl && sr, l, r, longPinch: long, tips, sl, sr };
  }

  private mouseNdc: THREE.Vector2 | null = null; private clickAt: { x: number; y: number } | null = null; private nudged = false; private nudgeTold = false;
  private bindDesktop() {
    const el = ctx.world.renderer.domElement;
    let down: { x: number; y: number; yaw: number; pitch: number; t: number } | null = null;
    // a landscape frame: the horizon in the lower third, sky above (Farside), rather than looking steeply up
    let yaw = 0, pitch = 0.2;
    const cam = ctx.world.camera;
    const apply = () => { if (ctx.world.session || this.phone) return; cam.rotation.set(pitch, yaw, 0, 'YXZ'); };
    apply();
    this.setView = (y, p) => { yaw = y; pitch = p; apply(); };
    this.getView = () => ({ yaw, pitch });
    // phone: two fingers = match the overlay's zoom to the camera image; one finger sideways = nudge north
    const touches = new Map<number, { x: number; y: number }>(); let spread = 0, multi = false, nx = 0, dialDrag = false;
    const gap = () => { const [a, b] = [...touches.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
    // a pinch on screen (k > 1: the fingers closing, zooming out): the object, 3D space or the view's field, as the wheel does
    let outPinch = 0;
    const pinchZoom = (k: number) => {
      if (this.inspect) { this.inspect.zoom = THREE.MathUtils.clamp(this.inspect.zoom / k, 0.5, 2.4); this.zoomUsed(); return; }
      if (this.unfold > 0.5) { this.uniScale = THREE.MathUtils.clamp(this.uniScale / k, 0.25, 8); return; }
      if (k > 1 && cam.fov >= 89.9 && !this.inSpace) { outPinch += k - 1; if (outPinch > 0.35) { outPinch = 0; window.dispatchEvent(new CustomEvent('farside:map')); } } else outPinch = 0;
      cam.fov = THREE.MathUtils.clamp(cam.fov * k, 12, 90); cam.updateProjectionMatrix();
    };
    el.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') { touches.set(e.pointerId, { x: e.clientX, y: e.clientY }); if (touches.size === 2) { spread = gap(); multi = true; } }
      if (touches.size > 1) return;
      multi = false; nx = e.clientX;
      this.mouseDown = true; this.turn = null; down = { x: e.clientX, y: e.clientY, yaw, pitch, t: performance.now() }; el.setPointerCapture(e.pointerId);
      // browser preview: press on the deep-time dial to grab it (the marker jumps to the cursor and follows it)
      if (!this.phone && this.epoch.on) { const u = this.epoch.uAt(e.clientX, e.clientY, cam, innerWidth, innerHeight, true); if (u != null) { dialDrag = true; this.epoch.grabbed = true; this.epoch.setU(u); el.style.cursor = 'grabbing'; } }
    });
    el.addEventListener('pointercancel', (e) => { touches.delete(e.pointerId); });
    // a finger that lands on a label (they cover much of a phone's view) still looks round when it moves: the view takes
    // the touch; a tap there still opens the label (the view's own tap goes to what is under the finger)
    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'touch' || ctx.world.session || this.phone || !(e.target as HTMLElement).closest?.('#annot')) return;
      el.dispatchEvent(new PointerEvent('pointerdown', e));
    });
    el.addEventListener('pointermove', (e) => {
      if (touches.has(e.pointerId)) touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      // two fingers: in the camera mode they match the overlay's zoom to the camera image; on screen they zoom like the wheel
      if (touches.size === 2) { const g = gap(); if (spread > 20 && g > 20) { if (this.phone) zoomOverlay(spread / g); else pinchZoom(spread / g); } spread = g; return; }
      if (multi) return;
      if (this.phone && down && this.epoch.on) { this.epoch.pushU((e.clientX - nx) / innerWidth * 1.6); nx = e.clientX; return; }
      if (this.phone && down && !this.inspect && Math.abs(e.clientX - down.x) > 18) {
        const degPerPx = 2 * Math.atan(Math.tan(cam.fov * DEG / 2) * cam.aspect) / DEG / innerWidth;
        nudgeNorth((e.clientX - nx) * degPerPx); nx = e.clientX; this.nudged = true; return;
      }
      nx = e.clientX;
      if (dialDrag) { const u = this.epoch.uAt(e.clientX, e.clientY, cam, innerWidth, innerHeight, false); if (u != null) this.epoch.setU(u); return; }
      if (!this.phone && !down) el.style.cursor = this.epoch.on && this.epoch.uAt(e.clientX, e.clientY, cam, innerWidth, innerHeight, true) != null ? 'grab' : '';
      this.mouseNdc = new THREE.Vector2((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      if (!down) return;
      if (this.inspect) {
        const lx = (down as { lx?: number }).lx ?? down.x, ly = (down as { ly?: number }).ly ?? down.y;
        this.spinInspect((e.clientX - lx) * 0.008, (e.clientY - ly) * 0.008); this.spinV.set((e.clientX - lx) * 0.4, (e.clientY - ly) * 0.4);
        Object.assign(down, { lx: e.clientX, ly: e.clientY, yaw, pitch, x: down.x, y: down.y }); return;
      }
      if (this.phone) return;
      yaw = down.yaw + (e.clientX - down.x) * 0.0032; pitch = THREE.MathUtils.clamp(down.pitch + (e.clientY - down.y) * 0.0032, -1.3, 1.45); apply();
    });
    el.addEventListener('pointerup', (e) => {
      touches.delete(e.pointerId);
      if (multi) { if (!touches.size) { multi = false; down = null; this.mouseDown = false; } return; }
      this.mouseDown = false;
      if (dialDrag) { dialDrag = false; this.epoch.grabbed = false; down = null; el.style.cursor = 'grab'; return; }
      if (this.nudged) { this.nudged = false; down = null; if (!this.nudgeTold) { this.nudgeTold = true; this.flash('North nudged · line a bright star or the Moon up with the real one', 3200); } return; }
      if (ctx.world.session) { down = null; return; }
      if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < (e.pointerType === 'touch' ? 18 : 5)) { if (performance.now() - down.t > 900) this.longQueued = true; else { this.clickQueued = true; this.clickAt = { x: e.clientX, y: e.clientY }; } }
      down = null;
    });
    // zooming out past the widest view rises up into the map (see src/app/map.ts)
    let outPush = 0;
    el.addEventListener('wheel', (e) => { if (this.epoch.active) { this.epoch.pushU(-e.deltaY * 0.00035); return; } if (!this.inspect && this.unfold > 0.5) { this.uniScale = THREE.MathUtils.clamp(this.uniScale * (e.deltaY < 0 ? 1.08 : 0.93), 0.25, 8); return; } if (this.inspect) { this.inspect.zoom = THREE.MathUtils.clamp(this.inspect.zoom * (e.deltaY < 0 ? 1.08 : 0.93), 0.5, 2.4); this.zoomUsed(); } else { if (e.deltaY > 0 && cam.fov >= 89.9 && !this.inSpace) { outPush += e.deltaY; if (outPush > 240) { outPush = 0; window.dispatchEvent(new CustomEvent('farside:map')); } } else outPush = 0; cam.fov = THREE.MathUtils.clamp(cam.fov * (e.deltaY < 0 ? 0.9 : 1.1), 12, 90); cam.updateProjectionMatrix(); } }, { passive: true });
    // shortcuts never fire while you are typing (the AI box, a place search, any field)
    const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement | null; return !!t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) || e.metaKey || e.ctrlKey || e.altKey; };
    window.addEventListener('keydown', (e) => {
      if (typing(e)) return;
      // in XR the emulator drives hands and head with W A S D R Q E X Z, arrows, / and Enter: only keys it leaves free work there
      if (ctx.world.session) { if (e.key === 'f') this.flyKey = true; if (e.key === ',') this.epochKey = -1; if (e.key === '.') this.epochKey = 1; return; }
      if (e.key === 'd') this.pressDock('deep'); if (e.key === 'z') this.pressDock('space'); if (e.key === 'a') this.pressDock('align'); if (e.key === 't') this.pressDock('time'); if (e.key === 'v') this.pressDock('voice'); if (e.key === 'h' || e.key === '?') this.pressDock('help'); if (e.key === 'n') this.pressDock('now'); if (e.key === 'Escape') this.closeInspect(); if (e.key === ' ') this.clickQueued = true; if (e.key === 'm') this.meteors.spawnNow(this.t, this.sky.sky); if (e.key === 'c') this.pressDock('cmb'); if (e.key === 'p') this.jumpToPass(); if (e.key === 'f') this.flyKey = true; if (e.key === 'y') this.pressDock('epoch'); if (e.key === ',') this.epochKey = -1; if (e.key === '.') this.epochKey = 1; });
    window.addEventListener('keyup', (e) => { if (typing(e)) return; if (e.key === 'f') this.flyKey = false; if (e.key === ',' || e.key === '.') this.epochKey = 0; });
  }
}
/**
 * Additive light must not make the frame opaque. Three's additive mode also adds to the alpha channel,
 * so a full-sky glow turned the canvas solid black over the camera (phone) and over passthrough (headset).
 * Here additive materials add colour only and leave alpha alone: pure light laid on top of the real world.
 */
type Layout = { scale: number; dist: number; holo: THREE.Vector3; panel: THREE.Vector3; panelYaw: number; fit: number; giant: THREE.Vector3; giantAng: number };

/** The light that runs round the Tools badge's edge while you look at it: a bright head with a fading tail,
 *  over a faint full ring. Rotated by the caller (material.rotation). */
function badgeRing() {
  const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d')!;
  const cx = 256, r = 205; // matches the badge's circle (r 98 + halo, on a 256-unit-wide badge)
  g.lineCap = 'round';
  g.beginPath(); g.arc(cx, cx, r, 0, Math.PI * 2); g.strokeStyle = 'rgba(143,232,255,0.5)'; g.lineWidth = 9; g.stroke();
  const N = 60, span = Math.PI * 1.3;
  for (let i = 0; i < N; i++) {
    const k = i / N, a0 = -span * (1 - k), a1 = -span * (1 - (i + 1) / N);
    g.beginPath(); g.arc(cx, cx, r, a0, a1 + 0.01); g.strokeStyle = `rgba(143,232,255,${(k * k).toFixed(3)})`; g.lineWidth = 10 + 14 * k; g.stroke();
  }
  g.beginPath(); g.arc(cx + r, cx, 16, 0, Math.PI * 2); g.fillStyle = '#e8fbff'; g.shadowColor = '#8fe8ff'; g.shadowBlur = 36; g.fill();
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending }));
  s.visible = false; return s;
}

/** The Tools handle at your lap, in the same language as the tool buttons: round dark badge with an amber ring,
 *  a small grid of tools, TOOLS in amber and how to open it. Drawn once at 2x; the caller animates scale/opacity. */
function toolsBadge() {
  const c = document.createElement('canvas'); c.width = 512; c.height = 640;
  const g = c.getContext('2d')!; g.setTransform(2, 0, 0, 2, 0, 0);
  const cx = 128, cy = 118;
  g.beginPath(); g.arc(cx, cy, 112, 0, Math.PI * 2); g.strokeStyle = 'rgba(255,181,71,0.28)'; g.lineWidth = 5; g.stroke(); // halo
  g.beginPath(); g.arc(cx, cy, 98, 0, Math.PI * 2); g.fillStyle = 'rgba(16,19,27,0.96)'; g.fill();
  g.lineWidth = 6; g.strokeStyle = COL.amber; g.stroke();
  // the panel in miniature: two rows of three tool buttons
  g.lineWidth = 5; g.strokeStyle = 'rgba(244,241,234,0.9)';
  for (const y of [-20, 20]) for (const x of [-34, 0, 34]) { g.beginPath(); g.arc(cx + x, cy + y, 11, 0, Math.PI * 2); g.stroke(); }
  g.fillStyle = COL.amber; g.beginPath(); g.arc(cx + 34, cy - 20, 6, 0, Math.PI * 2); g.fill();
  g.textAlign = 'center'; g.textBaseline = 'alphabetic';
  g.font = `600 36px ${FONT.mono}`; g.fillStyle = COL.amber; g.fillText('TOOLS', cx, 266);
  g.font = `500 20px ${FONT.mono}`; g.fillStyle = 'rgba(244,241,234,0.78)'; g.fillText('look + pinch, or touch', cx, 296);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, depthTest: false }));
  s.scale.set(0.092, 0.115, 1);
  return s;
}

/** The cue in an open object's corner: two fingertips spread apart, then corner brackets open up around a box.
 *  "Both hands: spread to zoom, pull to bring it closer" (desktop: "scroll to zoom"). Drawn on a small canvas,
 *  redrawn ~30×/s only while visible. */
class ZoomHint {
  readonly sprite: THREE.Sprite;
  private c = document.createElement('canvas'); private g: CanvasRenderingContext2D; private tex: THREE.CanvasTexture;
  private k = 0; private last = -1;
  constructor(private xr: boolean, readonly brief: boolean) {
    this.c.width = 512; this.c.height = 640; this.g = this.c.getContext('2d')!; // drawn at 2x for crisp edges
    this.tex = new THREE.CanvasTexture(this.c); this.tex.colorSpace = THREE.SRGBColorSpace; this.tex.anisotropy = 4;
    this.sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex, transparent: true, depthWrite: false, depthTest: false, opacity: 0 }));
    this.sprite.scale.set(0.108, 0.135, 1); this.sprite.renderOrder = 76; this.sprite.visible = false;
  }
  update(dt: number, show: boolean, t: number) {
    this.k = THREE.MathUtils.clamp(this.k + (show ? dt * 3 : -dt * 4), 0, 1);
    this.sprite.visible = this.k > 0.01;
    (this.sprite.material as THREE.SpriteMaterial).opacity = this.k;
    if (this.sprite.visible && t - this.last > 1 / 30) { this.last = t; this.draw(t); }
  }
  private draw(t: number) {
    // same language as the tool-panel buttons: round dark badge, thin ring, rounded strokes, mono caption
    const g = this.g, cx = 128, cy = 118, A = COL.amber;
    g.setTransform(2, 0, 0, 2, 0, 0); g.clearRect(0, 0, 256, 320);
    const P = 2.8, ph = (t % P) / P, ease = (x: number) => x * x * (3 - 2 * x);
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.2);
    g.beginPath(); g.arc(cx, cy, 112, 0, Math.PI * 2); g.strokeStyle = `rgba(255,181,71,${0.12 + 0.18 * pulse})`; g.lineWidth = 4; g.stroke(); // soft halo, breathing
    g.beginPath(); g.arc(cx, cy, 98, 0, Math.PI * 2); g.fillStyle = 'rgba(16,19,27,0.96)'; g.fill();
    g.lineWidth = 5; g.strokeStyle = 'rgba(244,241,234,0.45)'; g.stroke();
    // the object grows: corner brackets open out, then settle (first half), the pinch spreads with them
    const k = ph < 0.55 ? ease(ph / 0.55) : 1 - ease((ph - 0.55) / 0.45);
    const b = 30 + 18 * k, arm = 14;
    g.strokeStyle = 'rgba(244,241,234,0.85)'; g.lineWidth = 6; g.lineCap = 'round'; g.lineJoin = 'round';
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const x = cx + sx * b, y = cy + sy * b; g.beginPath(); g.moveTo(x, y - sy * arm); g.lineTo(x, y); g.lineTo(x - sx * arm, y); g.stroke(); }
    // two fingertips (amber), pinched together, spreading along the diagonal
    const sp = 6 + 22 * k, dx = sp * 0.7071;
    g.fillStyle = A;
    for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * dx, cy - s * dx, 8, 0, Math.PI * 2); g.fill(); }
    g.globalAlpha = 0.35 + 0.65 * k; g.strokeStyle = A; g.lineWidth = 4;
    g.beginPath(); g.moveTo(cx - dx + 3, cy + dx - 3); g.lineTo(cx + dx - 3, cy - dx + 3); g.stroke(); g.globalAlpha = 1;
    // caption, set like the button labels
    g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.font = `600 34px ${FONT.mono}`; g.fillStyle = A; g.fillText('ZOOM', cx, 268);
    g.font = `500 21px ${FONT.mono}`; g.fillStyle = 'rgba(244,241,234,0.7)'; g.fillText(this.xr ? 'both hands · spread' : 'scroll to zoom', cx, 298);
    this.tex.needsUpdate = true;
  }
  dispose() { this.tex.dispose(); (this.sprite.material as THREE.SpriteMaterial).dispose(); }
}
/** Shrinks a model that would spill out of its box (wide solar arrays, big clouds) so it never reaches the card. */
function fitHologram(root: THREE.Object3D, maxR: number) {
  root.updateMatrixWorld(true);
  const inv = root.matrixWorld.clone().invert(), box = new THREE.Box3(), b = new THREE.Box3();
  root.traverse((o) => {
    const g = (o as THREE.Mesh).geometry as THREE.BufferGeometry | undefined;
    if (!g || (o as THREE.Sprite).isSprite || !o.visible) return;
    for (let q: THREE.Object3D | null = o; q && q !== root; q = q.parent) if (q.userData.noFit) return;
    if (!g.boundingBox) g.computeBoundingBox();
    b.copy(g.boundingBox!).applyMatrix4(o.matrixWorld).applyMatrix4(inv); box.union(b);
  });
  if (box.isEmpty()) return;
  const r = Math.max(Math.abs(box.min.x), Math.abs(box.max.x), Math.abs(box.min.y) * 0.8, Math.abs(box.max.y));
  if (r <= maxR) return;
  const k = maxR / r;
  for (const ch of root.children) { ch.scale.multiplyScalar(k); ch.position.multiplyScalar(k); }
}
function passthroughSafe(scene: THREE.Object3D) {
  scene.traverse((o) => {
    const ms = (o as THREE.Mesh).material; if (!ms) return;
    for (const m of Array.isArray(ms) ? ms : [ms]) {
      if (m.blending !== THREE.AdditiveBlending || m.userData.lightOnly) continue;
      m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
      m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneFactor;
      m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
      m.userData.lightOnly = true; m.needsUpdate = true;
    }
  });
}
/** Desktop preview toolbar (HTML) mirrors the XR dock. */
function syncToolbar(deep: boolean, live: boolean, space = false, lapse = false, voice = false, help = false, cmb = false, ground = false, blur = true) {
  const el = document.getElementById('tools'); if (!el) return;
  el.querySelector('[data-id=blur]')?.classList.toggle('on', blur);
  el.querySelector('[data-id=ground]')?.classList.toggle('on', ground);
  el.querySelector('[data-id=cmb]')?.classList.toggle('on', cmb);
  el.querySelector('[data-id=time]')?.classList.toggle('on', lapse);
  el.querySelector('[data-id=voice]')?.classList.toggle('on', voice);
  el.querySelector('[data-id=help]')?.classList.toggle('on', help);
  el.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.classList.contains('on'))));
  el.querySelector('[data-id=deep]')?.classList.toggle('on', deep);
  el.querySelector('[data-id=space]')?.classList.toggle('on', space);
  el.querySelector('[data-id=now]')?.classList.toggle('on', live);
  el.querySelector('[data-id=sound]')?.classList.toggle('on', !sfx.muted);
}
type Hands = { pinchStart: boolean; both: boolean; l: THREE.Vector3; r: THREE.Vector3; longPinch: boolean; tips: THREE.Vector3[]; sl: boolean; sr: boolean };
