// The annotation layer: the sky labelled the way an astrophotographer labels a photo. Planets, named stars,
// constellation names, deep-sky objects with a pointer, satellites. Screen-space DOM text over the 3D sky:
// crisp at any zoom, never overlapping (most important first), denser as you zoom in, and every label clickable.
import * as THREE from 'three';
import type { Data } from './data.js';
import type { Sky, Candidate } from './sky.js';
import type { CloudReport } from '../engine/weather';
import type { Landmark } from './landmarks.js';

export type DsoEntry = { id: string; cat: string; name: string; type: string; ra: number; dec: number; mag: number | null; size: number | null; minor: number | null; pa: number | null; con: string; messier: number | null };
export type AnnotationTarget =
  | { kind: 'candidate'; cand: Candidate }
  | { kind: 'dso'; dso: DsoEntry }
  | { kind: 'constellation'; id: string; name: string }
  | { kind: 'cloud'; report: CloudReport; clearsAt: string | null; cloudsAt: string | null; coverNow: number; forecastAt: string; source: string }
  | { kind: 'landmark'; lm: Landmark };

type Kind = 'planet' | 'moon' | 'sun' | 'star' | 'con' | 'dso' | 'sat' | 'cloud' | 'landmark';
type Item = { id: string; kind: Kind; text: string; dir: THREE.Vector3; prio: number; mag: number; target: AnnotationTarget; local?: boolean };

const DEG = Math.PI / 180;
/** IAU (Latin) constellation names, as on star charts and annotated astrophotos. The English name goes in the card. */
export const LATIN: Record<string, string> = {"And": "Andromeda", "Ant": "Antlia", "Aps": "Apus", "Aqr": "Aquarius", "Aql": "Aquila", "Ara": "Ara", "Ari": "Aries", "Aur": "Auriga", "Boo": "Boötes", "Cae": "Caelum", "Cam": "Camelopardalis", "Cnc": "Cancer", "CVn": "Canes Venatici", "CMa": "Canis Major", "CMi": "Canis Minor", "Cap": "Capricornus", "Car": "Carina", "Cas": "Cassiopeia", "Cen": "Centaurus", "Cep": "Cepheus", "Cet": "Cetus", "Cha": "Chamaeleon", "Cir": "Circinus", "Col": "Columba", "Com": "Coma Berenices", "CrA": "Corona Australis", "CrB": "Corona Borealis", "Crv": "Corvus", "Crt": "Crater", "Cru": "Crux", "Cyg": "Cygnus", "Del": "Delphinus", "Dor": "Dorado", "Dra": "Draco", "Equ": "Equuleus", "Eri": "Eridanus", "For": "Fornax", "Gem": "Gemini", "Gru": "Grus", "Her": "Hercules", "Hor": "Horologium", "Hya": "Hydra", "Hyi": "Hydrus", "Ind": "Indus", "Lac": "Lacerta", "Leo": "Leo", "LMi": "Leo Minor", "Lep": "Lepus", "Lib": "Libra", "Lup": "Lupus", "Lyn": "Lynx", "Lyr": "Lyra", "Men": "Mensa", "Mic": "Microscopium", "Mon": "Monoceros", "Mus": "Musca", "Nor": "Norma", "Oct": "Octans", "Oph": "Ophiuchus", "Ori": "Orion", "Pav": "Pavo", "Peg": "Pegasus", "Per": "Perseus", "Phe": "Phoenix", "Pic": "Pictor", "Psc": "Pisces", "PsA": "Piscis Austrinus", "Pup": "Puppis", "Pyx": "Pyxis", "Ret": "Reticulum", "Sge": "Sagitta", "Sgr": "Sagittarius", "Sco": "Scorpius", "Scl": "Sculptor", "Sct": "Scutum", "Ser": "Serpens", "Sex": "Sextans", "Tau": "Taurus", "Tel": "Telescopium", "Tri": "Triangulum", "TrA": "Triangulum Australe", "Tuc": "Tucana", "UMa": "Ursa Major", "UMi": "Ursa Minor", "Vel": "Vela", "Vir": "Virgo", "Vol": "Volans", "Vul": "Vulpecula"};

export class Annotator {
  readonly el: HTMLDivElement;
  private items: Item[] = [];
  private pool = new Map<string, { el: HTMLDivElement; w: number; h: number }>();
  private v = new THREE.Vector3(); private v2 = new THREE.Vector3();
  private dso: DsoEntry[] = [];
  enabled = true;
  private frame = 0;
  private blocked: { x0: number; y0: number; x1: number; y1: number }[] = [];
  /** True if a scene direction is hidden behind the land (trees, hills); labels behind it are not shown. */
  occludes?: (worldDir: THREE.Vector3) => boolean;
  /** Behind something near over Google's 3D view (its own skyline, measured from its frame). */
  behindPhoto?: (worldDir: THREE.Vector3) => boolean;
  /** True if a place on the ground `distM` away (horizon-frame direction) is hidden behind nearer buildings. */
  blocks?: (worldDir: THREE.Vector3, distM: number) => boolean;
  private seen = new Map<string, { t: number; hid: boolean }>();
  /** Called when a label is clicked. */
  onPick?: (t: AnnotationTarget) => void;

  constructor(private data: Data, private sky: Sky) {
    this.el = document.createElement('div');
    this.el.id = 'annot';
    document.body.appendChild(this.el);
    this.el.addEventListener('click', (e) => {
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-aid]')?.dataset.aid;
      const it = id ? this.items.find((x) => x.id === id) : null;
      if (it) { e.stopPropagation(); this.onPick?.(it.target); }
    });
    this.buildStatic();
    fetch(`${import.meta.env.BASE_URL}data/dso-catalog.json`).then((r) => (r.ok ? r.json() : null)).then((j) => { if (j) { this.dso = j.objects; this.buildDso(); } }).catch(() => { /* optional */ });
    // Parallax's in-scene labels for bodies and deep-sky objects would double up with these
    for (const b of sky.bodies) b.tag.visible = false;
    sky.dsoGroup.children.forEach((c) => { if ((c as THREE.Sprite).isSprite) c.visible = false; });
  }

  private buildStatic() {
    const { sky, data } = this;
    // named stars: brightest first (the star buffer is sorted by magnitude)
    for (const c of sky.cands) {
      if (c.kind === 'star') {
        const mag = sky.starMag[c.index];
        if (mag > 7 || !/^[A-Z][a-z]/.test(c.name)) continue; // proper names only (Bayer-only stars get labels via their constellation)
        this.items.push({ id: 's:' + c.index, kind: 'star', text: c.name, dir: c.dir, prio: 600 - mag * 60, mag, target: { kind: 'candidate', cand: c } });
      } else if (c.kind === 'planet' || c.kind === 'moon' || c.kind === 'sun') {
        // Uranus and Neptune are not naked-eye objects: they get a label once you zoom in far enough to see them
        const faint: Record<string, number> = { Uranus: 5.7, Neptune: 7.8, Pluto: 14 };
        this.items.push({ id: 'b:' + c.name, kind: c.kind === 'planet' ? 'planet' : c.kind, text: c.name, dir: c.dir, prio: c.kind === 'planet' ? 980 : 1000, mag: faint[c.name] ?? -5, target: { kind: 'candidate', cand: c } });
      } else if (c.kind === 'satellite' && /^ISS|TIANGONG|CSS/i.test(c.sub || c.name)) {
        this.items.push({ id: 'sat:' + c.index, kind: 'sat', text: /^ISS/i.test(c.sub || '') ? 'ISS' : c.name, dir: c.dir, prio: 990, mag: -2, target: { kind: 'candidate', cand: c } });
      }
    }
    // constellation names, at the middle of their figure
    for (const con of data.cons.cons) {
      const idx = new Set(con.segs);
      if (!idx.size) continue;
      const m = new THREE.Vector3();
      for (const i of idx) m.add(sky.starDirs[i]);
      m.normalize();
      this.items.push({ id: 'c:' + con.id, kind: 'con', text: LATIN[con.id] ?? con.name, dir: m, prio: 500, mag: 0, target: { kind: 'constellation', id: con.id, name: LATIN[con.id] ?? con.name } });
    }
  }

  private buildDso() {
    for (const o of this.dso) {
      const ra = o.ra * DEG, de = o.dec * DEG;
      const dir = new THREE.Vector3(Math.cos(de) * Math.cos(ra), Math.cos(de) * Math.sin(ra), Math.sin(de));
      const label = o.messier ? (o.name ? `${o.id} ${o.name}` : o.id) : o.name || o.id;
      const mag = o.mag ?? 9;
      this.items.push({ id: 'd:' + o.cat, kind: 'dso', text: label, dir, prio: (o.messier ? 420 : 300) - mag * 20, mag, target: { kind: 'dso', dso: o } });
    }
    this.items.sort((a, b) => b.prio - a.prio);
  }

  // ---------------------------------------------------------------- names → things (for the guide to act on)
  private names: { key: string; re: RegExp; it: Item; strict: boolean }[] | null = null;
  private nameIndex() {
    if (this.names && this.names.length >= this.items.length) return this.names;
    const out: { key: string; re: RegExp; it: Item; strict: boolean }[] = [];
    const esc = (k: string) => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const add = (key: string, it: Item, strict = false) => { key = key.trim().toLowerCase(); if (key.length >= 3) out.push({ key, re: new RegExp(`(^|[^a-z0-9])${esc(key)}(?![a-z0-9])`, 'i'), it, strict }); };
    const byId = (id: string) => this.items.find((x) => x.id === id);
    for (const it of this.items) {
      if (it.kind === 'cloud') continue;
      const t = it.target;
      if (t.kind === 'constellation') { const w = /^(crater|lynx|phoenix|ara|pyxis|lupus|norma|musca|volans|pictor)$/i; add(t.name, it, w.test(t.name)); const en = this.data.cons.cons.find((c) => c.id === t.id)?.name; if (en && en !== t.name) add(en, it, true); }
      else if (t.kind === 'dso') {
        const o = t.dso; if (o.name) add(o.name, it, !o.messier); add(o.id, it);
        if (o.messier) add(`m ${o.messier}`, it), add(`messier ${o.messier}`, it);
        if (/ (galaxy|nebula|cluster)$/i.test(o.name || '')) add(o.name.replace(/ (galaxy|nebula|cluster)$/i, '') + (/galaxy/i.test(o.name) ? ' galaxy' : ''), it);
      } else if (it.kind === 'star') add(it.text, it, it.mag > 2.2); // faint stars with word-like names only when capitalised
      else if (t.kind === 'landmark') add(t.lm.name, it); // by its name alone ("Matterhorn", not "Matterhorn 4478")
      else add(it.text, it);
    }
    // what people call things
    const alias: [string, string][] = [['big dipper', 'c:UMa'], ['plough', 'c:UMa'], ['great bear', 'c:UMa'], ['little dipper', 'c:UMi'], ['orion\'s belt', 'c:Ori'],
      ['north star', 'Polaris'], ['pole star', 'Polaris'], ['seven sisters', 'M45'], ['the iss', 'ISS'], ['space station', 'ISS'], ['dog star', 'Sirius'],
      ['southern cross', 'c:Cru'], ['summer triangle', 'Vega'], ['w in the sky', 'c:Cas']];
    for (const [k, v] of alias) { const it = byId(v) ?? this.items.find((x) => x.text === v || (x.target.kind === 'dso' && x.target.dso.id === v)); if (it) add(k, it); }
    out.sort((a, b) => b.key.length - a.key.length);
    this.names = out;
    return out;
  }
  /** Every thing named in a piece of text (longest names first, no overlaps), with where the name is. */
  mentions(text: string): { target: AnnotationTarget; at: number; len: number; name: string }[] {
    const found: { target: AnnotationTarget; at: number; len: number; name: string }[] = [];
    const lower = text.toLowerCase().replace(/[’]/g, "'");
    for (const n of this.nameIndex()) {
      const m = n.re.exec(lower); if (!m) continue;
      const at = m.index + m[1].length, len = n.key.length;
      if (n.strict && !/^[A-Z]/.test(text.slice(at, at + 1))) continue;
      if (found.some((f) => at < f.at + f.len && f.at < at + len)) continue;
      if (found.some((f) => same(f.target, n.it.target))) continue;
      found.push({ target: n.it.target, at, len, name: text.slice(at, at + len) });
    }
    return found.sort((a, b) => a.at - b.at);
  }
  /** The first thing named in a question, if any (skipping `except`). */
  find(text: string, except?: AnnotationTarget | null): AnnotationTarget | null {
    return this.mentions(text).find((m) => !except || !same(m.target, except))?.target ?? null;
  }
  /** Where a target is above your horizon right now: altitude and azimuth (degrees from north), or null. */
  altAz(t: AnnotationTarget): { alt: number; az: number } | null {
    const L = this.last, it = this.items.find((x) => same(x.target, t));
    if (!L || !it) return null;
    const w = it.dir.clone().transformDirection(it.local ? (L.localM ?? L.skyM) : L.skyM);
    if (L.localM) w.transformDirection(new THREE.Matrix4().copy(L.localM).invert());
    return { alt: Math.asin(THREE.MathUtils.clamp(w.y, -1, 1)) / DEG, az: ((Math.atan2(w.x, -w.z) / DEG) + 360) % 360 };
  }
  /** Whether two targets are the same thing. */
  same(a: AnnotationTarget, b: AnnotationTarget) { return same(a, b); }

  /** Cloud labels (directions in the horizon frame), replaced whenever the forecast hour changes. */
  setClouds(list: { id: string; text: string; dir: THREE.Vector3; target: AnnotationTarget }[]) {
    this.items = this.items.filter((x) => x.kind !== 'cloud');
    for (const c of list) this.items.push({ ...c, kind: 'cloud', prio: 700, mag: 0, local: true });
    this.items.sort((a, b) => b.prio - a.prio);
    for (const [id, n] of this.pool) if (id.startsWith('w:') && !list.some((c) => c.id === id)) { n.el.remove(); this.pool.delete(id); }
  }

  /** Peaks, towns and landmarks on your horizon (directions in the horizon frame), replaced when you move. */
  setLandmarks(list: { id: string; text: string; dir: THREE.Vector3; prio: number; target: AnnotationTarget }[]) {
    this.items = this.items.filter((x) => x.kind !== 'landmark'); this.seen.clear();
    for (const l of list) this.items.push({ ...l, prio: l.prio + 1000, kind: 'landmark', mag: 0, local: true });
    this.items.sort((a, b) => b.prio - a.prio);
    this.names = null;
    const keep = new Set(list.map((l) => l.id));
    for (const [id, n] of this.pool) if (id.startsWith('lm:') && !keep.has(id)) { n.el.remove(); this.pool.delete(id); }
  }

  private node(it: Item) {
    let n = this.pool.get(it.id);
    if (!n) {
      const el = document.createElement('div');
      el.className = 'a a-' + it.kind + ' hid'; el.style.display = 'none';
      el.dataset.aid = it.id;
      el.textContent = it.kind === 'dso' ? `‹ ${it.text}` : it.kind === 'cloud' ? `☁ ${it.text}` : it.text;
      if (it.target.kind === 'landmark') el.classList.add('lm-' + it.target.lm.kind);
      this.el.appendChild(el);
      n = { el, w: el.offsetWidth || it.text.length * 7 + 14, h: el.offsetHeight || 16 };
      this.pool.set(it.id, n);
    }
    return n;
  }

  /**
   * Places the labels for this frame. `skyM` takes sky (ICRF) directions to the scene; `fov` is the vertical field
   * of view in degrees; `show` is false in 3D space or deep time, where Parallax's own labels apply.
   */
  private last: { cam: THREE.PerspectiveCamera; skyM: THREE.Matrix4; localM?: THREE.Matrix4 } | null = null;
  private aimId: string | null = null;
  /** The place on your horizon the aim is on (it wins over the stars behind it), or null. */
  private spots: { it: Item; x: number; y: number; x0: number; y0: number; x1: number; y1: number }[] = [];
  /**
   * What a click or tap at a screen point (CSS px) is on: a place on the ground first (its label, stem or the point
   * itself; it stands in front of the sky), then a labelled thing in the sky, nearest first. Null when nothing is there.
   */
  at(px: number, py: number): AnnotationTarget | null {
    let best: { t: AnnotationTarget; score: number } | null = null;
    for (const s of this.spots) {
      const lm = s.it.kind === 'landmark';
      const onLabel = px > s.x0 - 4 && px < s.x1 + 4 && py > s.y0 - 4 && py < s.y1 + 4;
      const onStem = lm && Math.abs(px - s.x) < 8 && py > s.y1 - 2 && py < s.y + 8;
      const d = Math.hypot(px - s.x, py - s.y);
      if (!onLabel && !onStem && d > (lm ? 26 : 16)) continue;
      // the ground before the sky; within each, what the pointer is right on before what is merely near
      const score = (lm ? 0 : 1000) + (onLabel || onStem ? 0 : 100) + d;
      if (!best || score < best.score) best = { t: s.it.target, score };
    }
    return best?.t ?? null;
  }
  aimed: AnnotationTarget | null = null;
  /** Where a target is on screen right now (CSS px), or null when it is behind you or off screen. */
  screenOf(t: AnnotationTarget): { x: number; y: number } | null {
    const L = this.last; if (!L) return null;
    const it = this.items.find((x) => same(x.target, t));
    if (!it) return null;
    const d = this.v.copy(it.dir).transformDirection(it.local ? (L.localM ?? L.skyM) : L.skyM);
    const p = d.clone().multiplyScalar(500).add(L.cam.getWorldPosition(new THREE.Vector3())).project(L.cam);
    if (p.z > 1 || Math.abs(p.x) > 1.2 || Math.abs(p.y) > 1.2) return null;
    return { x: (p.x * 0.5 + 0.5) * innerWidth, y: (-p.y * 0.5 + 0.5) * innerHeight };
  }
  /** The scene direction of a target (for turning the view to it). */
  dirOf(t: AnnotationTarget): THREE.Vector3 | null {
    const L = this.last, it = this.items.find((x) => same(x.target, t));
    return L && it ? it.dir.clone().transformDirection(it.local ? (L.localM ?? L.skyM) : L.skyM) : null;
  }

  update(cam: THREE.PerspectiveCamera, skyM: THREE.Matrix4, show: boolean, belowHorizon = false, eyeLimit = 5, localM?: THREE.Matrix4) {
    this.last = { cam, skyM, localM };
    if (!this.enabled || !show) { this.el.style.display = 'none'; return; }
    this.el.style.display = '';
    if (this.items.length && this.items[0].prio < this.items[this.items.length - 1].prio) this.items.sort((a, b) => b.prio - a.prio);
    const W = innerWidth, H = innerHeight, fov = cam.fov;
    // density: how faint a star or object still gets a label at this zoom
    // everything the naked eye can see right now is named straight away; zooming in (or travelling) reveals what's
    // fainter and farther. `eyeLimit` is the faintest magnitude visible tonight (it drops in twilight and moonlight).
    const zoomGain = Math.max(0, Math.log2(70 / fov)) * 1.6;
    // at the opening zoom only the stars people know by name (to about magnitude 2.5: Dubhe, Vega, Polaris), not every
    // named star the eye could find (Xuange, Taiyangshou and the like crowded the sky); zooming in names the rest
    // in daylight no star is named (Antares and Capella were labelled on a blue sky); in twilight the first ones come
    const starLimit = eyeLimit < 0.5 ? -9 : THREE.MathUtils.clamp(Math.min(eyeLimit, 2.4) + Math.max(0, zoomGain - 0.8) * 1.5, 1.2, 7); // the opening zoom gains nothing
    const dsoLimit = eyeLimit < 3 ? -9 : THREE.MathUtils.clamp(Math.min(eyeLimit, 3.6) + 0.5 + Math.max(0, zoomGain - 0.8) * 1.8, 2, 11); // the showpieces first (M31, M42, M45)
    const showCon = fov > 12 && eyeLimit >= 0.5; // no constellation names on a daylight sky
    // the app's own controls (app bar, answer card, ask bar, layers) count as occupied: no label goes under them
    if (++this.frame % 20 === 1) {
      this.blocked = [...document.querySelectorAll<HTMLElement>('#appbar > *, .dock > *, #tools:not([hidden]), #overlay-ctl, #obj-panel, #branches .br')]
        .map((e) => e.getBoundingClientRect()).filter((r) => r.width > 0)
        .map((r) => ({ x0: r.left - 6, y0: r.top - 6, x1: r.right + 6, y1: r.bottom + 6 }));
    }
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [...this.blocked];
    const hit = (x0: number, y0: number, x1: number, y1: number) => placed.some((r) => x0 < r.x1 && x1 > r.x0 && y0 < r.y1 && y1 > r.y0);
    const camPos = cam.getWorldPosition(new THREE.Vector3());
    const shown = new Set<string>();
    const spots: { it: Item; x: number; y: number; x0: number; y0: number; x1: number; y1: number }[] = [];
    // the place your aim (the reticle, at the centre) is on: its label, its stem or the point itself
    let aim: { it: Item; d: number } | null = null, checks = 0;
    for (const it of this.items) {
      if ((it.kind === 'star' || it.kind === 'planet') && it.mag > starLimit) continue;
      if (it.kind === 'dso' && it.mag > dsoLimit) continue;
      if (it.kind === 'con' && !showCon) continue;
      if ((it.kind === 'planet' || it.kind === 'sat' || it.kind === 'moon' || it.kind === 'sun') && 'cand' in it.target && !it.target.cand.visible) continue;
      const d = this.v.copy(it.dir).transformDirection(it.local ? (localM ?? skyM) : skyM);
      const lm = it.kind === 'landmark';
      if (!belowHorizon && d.y < (lm ? -0.35 : -0.005)) continue; // towns in the valley below you are still there
      if (!belowHorizon && !it.local && d.y < 0.35 && this.occludes?.(d)) continue;
      // far things (the sky, hills, towns: not a building nearby, whose label sits on Google's building itself) behind
      // something near in Google's view: a hill's name was set over the nearer roofs
      const far = !lm || (it.target.kind === 'landmark' && it.target.lm.kind !== 'landmark' && it.target.lm.distM > 400);
      if (!belowHorizon && far && d.y < 0.35 && this.behindPhoto?.(d)) continue;
      // a name only where the thing can be seen (towns and hills behind Manhattan's towers were labelled on them): a church behind the block across the street went
      // unlabelled on screen but its name floated on that block (checked a few at a time, remembered for a while)
      if (lm && it.target.kind === 'landmark' && this.blocks) {
        const lmk = it.target.lm, c = this.seen.get(it.id), now = performance.now();
        if ((!c || now - c.t > 4000) && checks < 3) { checks++; const up = d.clone(); up.y += lmk.kind === 'landmark' ? 0.004 : 0.01; /* a summit's tagged height against coarse far tiles: some slack */ this.seen.set(it.id, { t: now, hid: this.blocks(up.normalize(), lmk.distM) }); }
        const r = this.seen.get(it.id); if (!r || r.hid) continue; // not yet checked: not yet shown
      }
      const p = d.clone().multiplyScalar(500).add(camPos).project(cam);
      if (p.z > 1 || p.x < -1.05 || p.x > 1.05 || p.y < -1.05 || p.y > 1.05) continue;
      const x = (p.x * 0.5 + 0.5) * W, y = (-p.y * 0.5 + 0.5) * H;
      const n = this.node(it);
      // label sits to the right of the object (centred on constellations)
      // label sits to the right of the object (centred on constellations; above a peak or landmark, on a short stem)
      const ox = it.kind === 'con' || lm ? -n.w / 2 : 9, oy = lm ? -n.h - 10 : -n.h / 2;
      const x0 = x + ox - 2, y0 = y + oy - 1, x1 = x0 + n.w + 4, y1 = y0 + n.h + 2;
      // wholly on screen (a label cut by the edge read as a wrong name: "nberg 69"), and never over another label:
      // the places on the ground are laid first (they stand in front of the sky), then the sky by importance
      if (x0 < 2 || x1 > W - 2 || y0 < 2 || y1 > H - 2) continue;
      if (hit(x0, y0, x1, y1)) continue;
      // and not laid over something nearer: a hill's name, centred over its summit beside St Peter's, covered the dome
      // (the label's lower edge, sampled across, held against Google's own skyline)
      if (lm && far && this.behindPhoto && d.y < 0.35) {
        let over = false;
        for (const sx of [x0 + 3, (x0 + x1) / 2, x1 - 3]) {
          const w = this.v2.set((sx / W) * 2 - 1, -(y1 / H) * 2 + 1, 0.5).unproject(cam).sub(camPos).normalize();
          if (this.behindPhoto(w)) { over = true; break; }
        }
        if (over) continue;
      }
      placed.push({ x0, y0, x1, y1 });
      n.el.style.transform = `translate3d(${(x + ox).toFixed(1)}px, ${(y + oy).toFixed(1)}px, 0)`;
      // fade labels out near the horizon, where they'd sit on the ground
      n.el.style.opacity = lm ? '1' : String(THREE.MathUtils.clamp((d.y + 0.01) * 18, 0.25, 1));
      shown.add(it.id); spots.push({ it, x, y, x0, y0, x1, y1 });
      if (lm) {
        const cx = W / 2, cy = H / 2;
        const onLabel = cx > x0 - 10 && cx < x1 + 10 && cy > y0 - 8 && cy < y + 10, dp = Math.hypot(cx - x, cy - y);
        if ((onLabel || dp < 28) && (!aim || dp < aim.d)) aim = { it, d: dp };
      }
    }
    this.spots = spots;
    // shown and hidden with a short fade (switched on and off they popped as you turned, and as places loaded); a new
    // label starts faded and comes up from the next frame
    for (const [id, n] of this.pool) {
      const on = shown.has(id), el = n.el;
      if (on) { if (el.style.display === 'none') { el.style.display = ''; el.classList.add('hid'); } else if (el.classList.contains('hid')) el.classList.remove('hid'); }
      else if (!el.classList.contains('hid')) { el.classList.add('hid'); (n as { offAt?: number }).offAt = performance.now(); }
      else if (el.style.display !== 'none' && performance.now() - ((n as { offAt?: number }).offAt ?? 0) > 400) el.style.display = 'none';
    }
    const aimId = aim?.it.id ?? null;
    if (aimId !== this.aimId) {
      if (this.aimId) this.pool.get(this.aimId)?.el.classList.remove('aim');
      if (aimId) this.pool.get(aimId)?.el.classList.add('aim');
      this.aimId = aimId; this.aimed = aim?.it.target ?? null;
    }
  }
}

function same(a: AnnotationTarget, b: AnnotationTarget): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'candidate' && b.kind === 'candidate') return a.cand === b.cand || (a.cand.kind === b.cand.kind && a.cand.name === b.cand.name);
  if (a.kind === 'dso' && b.kind === 'dso') return a.dso.cat === b.dso.cat;
  if (a.kind === 'constellation' && b.kind === 'constellation') return a.id === b.id;
  if (a.kind === 'cloud' && b.kind === 'cloud') return a.report.layer === b.report.layer;
  if (a.kind === 'landmark' && b.kind === 'landmark') return a.lm.id === b.lm.id;
  return false;
}
