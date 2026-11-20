// Spacecraft models for the inspect view: procedural, but built from the real layouts
// (ISS truss + 8 array wings, Tiangong's T, Hubble's tube and door, a Starlink flat-pack…),
// with real surface materials — solar cells, crinkled gold/silver insulation foil, beta cloth,
// see-through trusses — lit by the Sun and reflecting a sunlit Earth below.
import * as THREE from 'three';

export type CraftShape = 'iss' | 'tiangong' | 'hubble' | 'starlink' | 'crew' | 'dragon' | 'cargo' | 'rb' | 'deb' | 'sat';

// ---------------------------------------------------------------- textures (made once)
function hash(n: number) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; return t;
}
const memo = new Map<string, THREE.Texture>();
const once = (k: string, f: () => THREE.Texture) => { let t = memo.get(k); if (!t) { t = f(); memo.set(k, t); } return t; };

/** What a spacecraft "sees" around it: black sky, a blazing Sun, the blue Earth below with a bright limb. */
export function environment() {
  return once('env', () => {
    const t = canvasTex(1024, 512, (g) => {
      g.fillStyle = '#000'; g.fillRect(0, 0, 1024, 512);
      const hz = 290;
      const e = g.createLinearGradient(0, hz, 0, 512); e.addColorStop(0, '#5fa8ff'); e.addColorStop(0.06, '#2a6fc0'); e.addColorStop(0.4, '#14457f'); e.addColorStop(1, '#0a2547');
      g.fillStyle = e; g.fillRect(0, hz, 1024, 512 - hz);
      for (let i = 0; i < 260; i++) { // cloud decks
        const x = hash(i) * 1024, y = hz + 8 + hash(i + 9) * 210, rx = 20 + hash(i + 3) * 90;
        g.fillStyle = `rgba(255,255,255,${0.08 + hash(i + 5) * 0.22})`; g.beginPath(); g.ellipse(x, y, rx, rx * (0.12 + hash(i + 7) * 0.2), 0, 0, Math.PI * 2); g.fill();
      }
      const limb = g.createLinearGradient(0, hz - 14, 0, hz + 6); limb.addColorStop(0, 'rgba(120,190,255,0)'); limb.addColorStop(0.7, 'rgba(160,215,255,0.9)'); limb.addColorStop(1, 'rgba(120,190,255,0)');
      g.fillStyle = limb; g.fillRect(0, hz - 14, 1024, 20);
      const sx = 180, sy = 150, s = g.createRadialGradient(sx, sy, 0, sx, sy, 90); s.addColorStop(0, '#ffffff'); s.addColorStop(0.08, '#fffbe8'); s.addColorStop(0.25, 'rgba(255,240,200,0.35)'); s.addColorStop(1, 'rgba(255,230,190,0)');
      g.fillStyle = s; g.fillRect(sx - 90, sy - 90, 180, 180);
    });
    t.mapping = THREE.EquirectangularReflectionMapping; return t;
  });
}
/** Solar-cell blanket: dark cells in a silver frame, each cell a slightly different shade. */
function cells(tint: string, cols: number, rows: number) {
  return once(`cells${tint}${cols}x${rows}`, () => canvasTex(cols * 32, rows * 32, (g) => {
    g.fillStyle = '#5f6670'; g.fillRect(0, 0, cols * 32, rows * 32);
    const c = new THREE.Color(tint);
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const k = 0.85 + hash(i * 31 + j * 7) * 0.3, x = i * 32 + 1, y = j * 32 + 1;
      // silicon cells have clipped corners: the little light diamonds between them are a real array's signature
      g.fillStyle = `rgb(${c.r * 255 * k | 0},${c.g * 255 * k | 0},${c.b * 255 * k | 0})`; const q = 5; g.beginPath(); g.moveTo(x + q, y); g.lineTo(x + 30 - q, y); g.lineTo(x + 30, y + q); g.lineTo(x + 30, y + 30 - q); g.lineTo(x + 30 - q, y + 30); g.lineTo(x + q, y + 30); g.lineTo(x, y + 30 - q); g.lineTo(x, y + q); g.closePath(); g.fill();
      g.fillStyle = 'rgba(200,210,230,0.18)'; for (let f = 6; f < 29; f += 7) g.fillRect(x, y + f, 29, 0.8); // contact fingers
      g.fillStyle = 'rgba(255,255,255,0.05)'; g.fillRect(x, y, 29, 10);
    }
  }));
}
/** Crinkled multi-layer insulation foil. */
function foil(base: string) {
  return once(`foil${base}`, () => canvasTex(512, 512, (g) => {
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 900; i++) {
      const x = hash(i) * 512, y = hash(i + 0.3) * 512, r = 6 + hash(i + 0.6) * 34, l = hash(i + 0.9);
      g.fillStyle = l > 0.5 ? `rgba(255,255,235,${(l - 0.5) * 0.35})` : `rgba(40,25,0,${(0.5 - l) * 0.4})`;
      g.beginPath(); g.moveTo(x, y);
      for (let k = 1; k < 5; k++) { const a = k * 1.6 + hash(i + k) * 1.2; g.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r); }
      g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(30,20,0,0.25)'; g.lineWidth = 1;
    for (let i = 0; i < 70; i++) { g.beginPath(); let x = hash(i + 50) * 512, y = hash(i + 60) * 512; g.moveTo(x, y); for (let k = 0; k < 5; k++) { x += (hash(i * 9 + k) - 0.5) * 80; y += (hash(i * 7 + k) - 0.5) * 80; g.lineTo(x, y); } g.stroke(); }
    g.strokeStyle = 'rgba(0,0,0,0.35)'; g.lineWidth = 2; for (let k = 0; k <= 512; k += 128) { g.beginPath(); g.moveTo(k, 0); g.lineTo(k, 512); g.stroke(); } // blanket seams
  }));
}
/** Beta-cloth module covering: off-white, quilted, with handrails and patches. */
function cloth() {
  return once('cloth', () => canvasTex(512, 256, (g) => {
    g.fillStyle = '#e4e1d8'; g.fillRect(0, 0, 512, 256);
    for (let i = 0; i < 16; i++) for (let j = 0; j < 4; j++) { const k = hash(i * 13 + j); g.fillStyle = `rgba(${k > 0.5 ? '255,255,255' : '90,85,70'},${Math.abs(k - 0.5) * 0.16})`; g.fillRect(i * 32 + 1, j * 64 + 1, 30, 62); }
    g.strokeStyle = 'rgba(80,75,60,0.35)'; g.lineWidth = 1.5; for (let i = 0; i <= 16; i++) { g.beginPath(); g.moveTo(i * 32, 0); g.lineTo(i * 32, 256); g.stroke(); }
    g.strokeStyle = 'rgba(80,75,60,0.5)'; for (let j = 0; j <= 4; j++) { g.beginPath(); g.moveTo(0, j * 64); g.lineTo(512, j * 64); g.stroke(); }
    g.fillStyle = '#d6a43a'; for (let i = 0; i < 6; i++) g.fillRect(hash(i + 20) * 480, 20 + hash(i + 30) * 200, 6, 26); // handrails
    g.fillStyle = 'rgba(60,60,60,0.6)'; for (let i = 0; i < 5; i++) g.fillRect(hash(i + 40) * 480, hash(i + 45) * 230, 18, 12);
  }));
}
/** Open lattice for trusses (alpha-tested, so you can see through it). */
function lattice() {
  return once('lattice', () => {
    const t = canvasTex(512, 64, (g) => {
      g.clearRect(0, 0, 512, 64); g.strokeStyle = '#c7cbd1'; g.lineWidth = 5;
      g.strokeRect(2.5, 2.5, 507, 59);
      for (let b = 0; b < 8; b++) { const x = b * 64; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 64); g.moveTo(x, 0); g.lineTo(x + 64, 64); g.moveTo(x + 64, 0); g.lineTo(x, 64); g.stroke(); }
    });
    return t;
  });
}
function radiator() {
  return once('rad', () => canvasTex(64, 256, (g) => {
    g.fillStyle = '#f2f2ee'; g.fillRect(0, 0, 64, 256);
    g.fillStyle = 'rgba(120,120,120,0.35)'; for (let y = 0; y < 256; y += 32) g.fillRect(0, y, 64, 2);
    g.fillStyle = 'rgba(160,160,160,0.25)'; for (let x = 4; x < 64; x += 8) g.fillRect(x, 0, 1, 256);
  }));
}
function paint() {
  return once('paint', () => canvasTex(256, 512, (g) => {
    g.fillStyle = '#e9e7e2'; g.fillRect(0, 0, 256, 512);
    for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(90,80,60,${hash(i) * 0.07})`; g.fillRect(hash(i + 1) * 256, hash(i + 2) * 512, 6 + hash(i + 3) * 30, 2 + hash(i + 4) * 8); }
    g.fillStyle = '#3a3d42'; g.fillRect(0, 60, 256, 26); g.fillRect(0, 400, 256, 10);
    g.fillStyle = 'rgba(0,0,0,0.3)'; for (const y of [140, 230, 320]) g.fillRect(0, y, 256, 2);
    for (let x = 0; x < 256; x += 32) g.fillRect(x, 0, 1.2, 512);
    g.fillStyle = '#b4472b'; g.fillRect(20, 110, 18, 90);
  }));
}

// ---------------------------------------------------------------- materials
function materials() {
  const env = environment(), envMapIntensity = 1.25;
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ envMap: env, envMapIntensity, ...o });
  const g = foil('#c9952f'), s = foil('#b9bec6');
  return {
    matte: std({ color: 0xdedbd4, metalness: 0.1, roughness: 0.55, side: THREE.DoubleSide }),
    metal: std({ color: 0xbfc3c8, metalness: 0.95, roughness: 0.3 }),
    dark: std({ color: 0x23262b, metalness: 0.5, roughness: 0.5 }),
    gold: std({ map: g, bumpMap: g, roughnessMap: g, bumpScale: 0.9, metalness: 1, roughness: 0.34, color: 0xffe2a8 }),
    silver: std({ map: s, bumpMap: s, roughnessMap: s, bumpScale: 0.7, metalness: 0.75, roughness: 0.3, color: 0xe8ecf2 }),
    cloth: std({ map: cloth(), metalness: 0, roughness: 0.85 }),
    white: std({ map: radiator(), metalness: 0.05, roughness: 0.6, side: THREE.DoubleSide }),
    paint: std({ map: paint(), metalness: 0.2, roughness: 0.55 }),
    truss: std({ map: lattice(), alphaTest: 0.4, transparent: false, side: THREE.DoubleSide, metalness: 0.9, roughness: 0.35 }),
    // cells under cover glass: a sharp clear-coat glint and the faint blue-violet interference sheen real arrays show
    array: (tint: string, _cols?: number, _rows?: number, metalness = 0.2) => new THREE.MeshPhysicalMaterial({ envMap: env, envMapIntensity: 1.6, map: cells(tint, 8, 8), emissiveMap: cells(tint, 8, 8), emissive: 0xffffff, emissiveIntensity: 0.18, metalness, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.08, iridescence: 0.55, iridescenceIOR: 1.35, iridescenceThicknessRange: [180, 420], side: THREE.DoubleSide }),
  };
}

// ---------------------------------------------------------------- building blocks
type M = ReturnType<typeof materials>;
const CELL = 0.0042; // world size of one solar cell
function kit(root: THREE.Group, m: M) {
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, parent: THREE.Object3D = root) => {
    const o = new THREE.Mesh(geo, mat); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); parent.add(o); return o;
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) => add(new THREE.BoxGeometry(w, h, d), mat, x, y, z);
  /** Cylinder along an axis: 'x' | 'y' | 'z'. */
  const tube = (r0: number, r1: number, len: number, mat: THREE.Material, axis: 'x' | 'y' | 'z', x = 0, y = 0, z = 0, seg = 40) =>
    add(new THREE.CylinderGeometry(r1, r0, len, seg, 1), mat, x, y, z, axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? -Math.PI / 2 : 0);
  /** A flat solar blanket of world size w × l, cells mapped so they stay square. */
  const blanket = (w: number, l: number, mat: THREE.MeshStandardMaterial, x: number, y: number, z: number, ry = 0, rx = 0, parent: THREE.Object3D = root) => {
    const geo = new THREE.PlaneGeometry(w, l); const uv = geo.attributes.uv as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / (8 * CELL), uv.getY(i) * l / (8 * CELL));
    return add(geo, mat, x, y, z, rx, ry, 0, parent);
  };
  const dish = (r: number, mat: THREE.Material, x: number, y: number, z: number, rx: number, rz = 0) => {
    const pts = Array.from({ length: 12 }, (_, i) => new THREE.Vector2(r * i / 11, r * 0.45 * (i / 11) ** 2));
    const d = add(new THREE.LatheGeometry(pts, 40), mat, x, y, z, rx, 0, rz);
    add(new THREE.CylinderGeometry(0.0008, 0.0008, r * 0.9, 6), m.metal, 0, r * 0.45, 0, 0, 0, 0, d);
    return d;
  };
  const bell = (r0: number, r1: number, len: number, x: number, y: number, z: number, rx = 0, rz = 0) => {
    const pts = Array.from({ length: 14 }, (_, i) => { const t = i / 13; return new THREE.Vector2(r0 + (r1 - r0) * Math.pow(t, 1.6), -t * len); });
    const g = new THREE.LatheGeometry(pts, 40), o = add(g, new THREE.MeshStandardMaterial({ color: 0x2a2724, metalness: 0.85, roughness: 0.45, side: THREE.DoubleSide, envMap: environment() }), x, y, z, rx, 0, rz);
    return o;
  };
  return { add, box, tube, blanket, dish, bell };
}

// ---------------------------------------------------------------- the craft
export function buildCraft(shape: CraftShape) {
  const root = new THREE.Group(), obj = new THREE.Group(), m = materials(), k = kit(obj, m);
  root.add(obj);
  // the Sun: fixed while the craft turns, so glints and shadows sweep across it; it casts real shadows
  const sun = new THREE.DirectionalLight(0xfff3df, 3.6); sun.position.set(0.55, 0.42, 0.5); sun.target = obj; root.add(sun);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.002;
  Object.assign(sun.shadow.camera, { left: -0.25, right: 0.25, top: 0.25, bottom: -0.25, near: 0.05, far: 2 });
  root.add(new THREE.HemisphereLight(0x07080b, 0x3b74b8, 0.7)); // black sky above, blue earthshine from below
  const rim = new THREE.DirectionalLight(0x9cc4ff, 0.5); rim.position.set(-0.6, -0.5, -0.4); rim.target = obj; root.add(rim);
  const parts: { o: THREE.Object3D; f: (t: number) => void }[] = [];

  if (shape === 'iss') {
    // Axes: x = along the truss (port −, starboard +), y = zenith (up), z = flight direction (forward +).
    // The truss sits on top of the US lab (Destiny); the pressurised modules run fore–aft beneath it.
    const TY = 0.016, MY = -0.012; // truss height · module axis height
    // ---- integrated truss, 109 m: lattice segments with darker joints, four corner rails, the arm's rail car
    k.box(0.36, 0.014, 0.014, m.truss, 0, TY, 0);
    for (const [y, z] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) k.box(0.36, 0.0014, 0.0014, m.metal, 0, TY + y * 0.0065, z * 0.0065);
    for (const x of [-0.105, -0.06, -0.022, 0.022, 0.06, 0.105]) k.box(0.003, 0.0152, 0.0152, m.dark, x, TY, 0); // segment joints
    k.box(0.016, 0.004, 0.012, m.metal, 0.03, TY + 0.009, 0); // mobile base on its rail
    for (const x of [-0.145, 0.145]) { k.tube(0.0068, 0.0068, 0.012, m.metal, 'x', x, TY, 0); k.tube(0.0072, 0.0072, 0.002, m.dark, 'x', x - 0.004, TY, 0); } // solar alpha joints (rotate the wings)
    // ---- eight solar wings (P4 P6 S4 S6, up and down): two blankets on a mast, canisters at both ends
    const amber = m.array('#9c7434', 4, 20, 0.15), rosa = m.array('#24305c', 4, 12, 0.25);
    for (const x of [-0.165, -0.125, 0.125, 0.165]) for (const sgn of [1, -1]) {
      const y0 = TY + sgn * (0.012 + 0.075);
      k.blanket(0.017, 0.15, amber, x - 0.0105, y0, 0); k.blanket(0.017, 0.15, amber, x + 0.0105, y0, 0);
      k.tube(0.0009, 0.0009, 0.15, m.metal, 'y', x, y0, 0, 8);
      k.box(0.044, 0.004, 0.005, m.gold, x, TY + sgn * 0.0105, 0); // blanket box at the root
      k.box(0.044, 0.0025, 0.004, m.metal, x, TY + sgn * (0.012 + 0.151), 0); // tip bar
      k.box(0.006, 0.006, 0.006, m.dark, x, TY + sgn * 0.0085, 0); // beta gimbal
      // iROSA: the newer roll-out arrays, mounted in front at a slight angle over half the wing
      if (!(x === -0.165 && sgn === -1) && !(x === 0.165 && sgn === 1)) {
        const r = k.blanket(0.016, 0.085, rosa, x, TY + sgn * (0.02 + 0.0425), 0.007); r.rotation.y = 0.12;
        k.tube(0.0007, 0.0007, 0.085, m.metal, 'y', x - 0.0085, TY + sgn * (0.02 + 0.0425), 0.007, 6); k.tube(0.0007, 0.0007, 0.085, m.metal, 'y', x + 0.0085, TY + sgn * (0.02 + 0.0425), 0.007, 6);
      }
    }
    // ---- radiators: the big heat rejectors on S1/P1 (three panels end to end on a boom, hanging aft),
    //      and the small photovoltaic radiators next to each array pair
    for (const x of [-0.045, 0.045]) {
      k.tube(0.0012, 0.0012, 0.012, m.metal, 'z', x, TY, -0.013, 6);
      for (let r = 0; r < 3; r++) { const pnl = k.blanket(0.024, 0.026, m.white as THREE.MeshStandardMaterial, x, TY, -0.021 - r * 0.027); pnl.rotation.set(-Math.PI / 2, 0, 0); k.box(0.025, 0.0012, 0.0012, m.metal, x, TY, -0.0075 - r * 0.027 - 0.0005); }
    }
    for (const x of [-0.145, 0.145]) for (let r = 0; r < 3; r++) { const pnl = k.blanket(0.012, 0.014, m.white as THREE.MeshStandardMaterial, x, TY + 0.0005, -0.016 - r * 0.0145); pnl.rotation.set(-Math.PI / 2, 0, 0); }
    // ---- the US lab sits right under the truss (S0 mounts on it)
    k.box(0.016, TY - MY - 0.008, 0.012, m.metal, 0, (TY + MY) / 2, 0.012);
    // pressurised modules, fore → aft: (Dragon) · Harmony · Destiny · Unity · Zarya · Zvezda · (Progress)
    const mods: [number, number, number][] = [[0.068, 0.0105, 0.028], [0.022, 0.0105, 0.044], [-0.016, 0.011, 0.022], [-0.058, 0.0098, 0.056], [-0.114, 0.0112, 0.05]];
    for (const [z, r, l] of mods) {
      k.tube(r, r, l, m.cloth, 'z', 0, MY, z);
      for (const e of [-1, 1]) k.tube(r * 1.035, r * 1.035, 0.0018, m.metal, 'z', 0, MY, z + e * l / 2); // berthing rings
      for (let i = 0; i < 4; i++) { const a = i * Math.PI / 2 + 0.4; k.box(0.0007, 0.0007, l * 0.8, m.gold, Math.cos(a) * r * 1.03, MY + Math.sin(a) * r * 1.03, z); } // handrails
    }
    k.tube(0.0115, 0.0085, 0.012, m.cloth, 'z', 0, MY, -0.145); // Zvezda's aft end
    // Columbus (starboard of Harmony) and Kibo (port) with its exposed platform and little arm
    k.tube(0.0098, 0.0098, 0.032, m.cloth, 'x', 0.026, MY, 0.068);
    k.tube(0.011, 0.011, 0.046, m.cloth, 'x', -0.034, MY, 0.068);
    k.box(0.028, 0.004, 0.02, m.metal, -0.072, MY, 0.068); k.box(0.012, 0.009, 0.009, m.cloth, -0.034, MY + 0.016, 0.068); // JEM-EF · logistics module
    k.tube(0.0008, 0.0008, 0.024, m.matte, 'x', -0.07, MY + 0.007, 0.075, 6);
    // Tranquility (Node 3) on Unity's port side, with the Cupola looking down at Earth, PMM and BEAM
    k.tube(0.0102, 0.0102, 0.034, m.cloth, 'x', -0.03, MY, -0.016);
    const cup = k.add(new THREE.CylinderGeometry(0.0055, 0.0078, 0.006, 7), m.metal, -0.03, MY - 0.013, -0.016); void cup;
    k.add(new THREE.CircleGeometry(0.0042, 7), new THREE.MeshPhysicalMaterial({ color: 0x0b1726, metalness: 0.2, roughness: 0.05, clearcoat: 1, envMap: environment() }), -0.03, MY - 0.0161, -0.016, Math.PI / 2, 0, 0);
    k.tube(0.0095, 0.0095, 0.03, m.cloth, 'z', -0.05, MY, -0.016); // PMM
    k.add(new THREE.SphereGeometry(0.0065, 24, 12), m.cloth, -0.03, MY, -0.004).scale.set(1, 1, 1.4); // BEAM
    // Russian segment: Zarya's and Zvezda's own wings, Nauka hanging below Zvezda, Poisk above, Rassvet below Zarya
    const blue = m.array('#1c2b57', 10, 3);
    for (const sgn of [1, -1]) { k.blanket(0.055, 0.016, blue, sgn * 0.042, MY, -0.122, 0, -Math.PI / 2); k.tube(0.0007, 0.0007, 0.03, m.metal, 'x', sgn * 0.018, MY, -0.122, 6); }
    for (const sgn of [1, -1]) k.blanket(0.04, 0.014, blue, sgn * 0.032, MY, -0.06, 0, -Math.PI / 2);
    k.tube(0.0105, 0.0105, 0.036, m.cloth, 'y', 0, MY - 0.029, -0.102); // Nauka
    k.tube(0.0007, 0.0007, 0.03, m.matte, 'y', 0.012, MY - 0.03, -0.102, 6); k.tube(0.0007, 0.0007, 0.024, m.matte, 'z', 0.012, MY - 0.045, -0.09, 6); // its ERA arm
    k.tube(0.0065, 0.0065, 0.012, m.cloth, 'y', 0, MY + 0.017, -0.11); // Poisk
    k.tube(0.0065, 0.0065, 0.016, m.cloth, 'y', 0, MY - 0.018, -0.05); // Rassvet
    // docked spacecraft: a Soyuz under Rassvet, a Progress at Zvezda's aft port, a Crew Dragon at Harmony's nose
    const soyuz = (x: number, y: number, z: number, axis: 'y' | 'z', dirn: number) => {
      const o = new THREE.Group(); o.position.set(x, y, z); if (axis === 'y') o.rotation.x = dirn * Math.PI / 2; else if (dirn < 0) o.rotation.y = Math.PI; obj.add(o);
      k.add(new THREE.SphereGeometry(0.0055, 20, 12), m.cloth, 0, 0, 0.004, 0, 0, 0, o);
      k.add(new THREE.CylinderGeometry(0.0068, 0.0045, 0.008, 24), m.cloth, 0, 0, 0.013, Math.PI / 2, 0, 0, o);
      k.add(new THREE.CylinderGeometry(0.0072, 0.0072, 0.013, 24), m.gold, 0, 0, 0.0235, Math.PI / 2, 0, 0, o);
      for (const s2 of [1, -1]) k.blanket(0.03, 0.0075, blue, s2 * 0.022, 0, 0.024, 0, -Math.PI / 2, o);
    };
    soyuz(0, MY - 0.026, -0.05, 'y', 1); soyuz(0, MY, -0.151, 'z', -1);
    // Crew Dragon docks nose-first: capsule nose against Harmony, heat shield and trunk pointing forward
    const dragon = new THREE.Group(); dragon.position.set(0, MY, 0.083); obj.add(dragon);
    const dp = [new THREE.Vector2(0.0, 0.0), new THREE.Vector2(0.0035, 0.0), new THREE.Vector2(0.0085, -0.011), new THREE.Vector2(0.0095, -0.014), new THREE.Vector2(0, -0.0145)];
    k.add(new THREE.LatheGeometry(dp, 32), m.paint, 0, 0, 0, -Math.PI / 2, 0, 0, dragon);
    k.add(new THREE.CylinderGeometry(0.0095, 0.0095, 0.012, 32), m.dark, 0, 0, 0.0205, Math.PI / 2, 0, 0, dragon);
    k.add(new THREE.CylinderGeometry(0.0097, 0.0097, 0.006, 32, 1, true), m.array('#121a36', 8, 2), 0, 0, 0.022, Math.PI / 2, 0, 0, dragon);
    // Canadarm2: shoulder on the mobile base, two 8 m booms meeting at the elbow, wrist and grapple
    const rod = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => {
      const o = k.add(new THREE.CylinderGeometry(r, r, a.distanceTo(b), 10), mat); o.position.copy(a).add(b).multiplyScalar(0.5);
      o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); return o;
    };
    const sh = new THREE.Vector3(0.03, TY + 0.011, 0.002), el = new THREE.Vector3(0.012, TY + 0.052, 0.03), wr = new THREE.Vector3(-0.016, TY + 0.03, 0.058);
    rod(sh, el, 0.0014, m.matte); rod(el, wr, 0.0014, m.matte);
    for (const j of [sh, el, wr]) k.add(new THREE.SphereGeometry(0.0026, 12, 8), m.metal, j.x, j.y, j.z);
    rod(wr, wr.clone().add(new THREE.Vector3(-0.004, -0.006, 0.004)), 0.0022, m.dark);
  } else if (shape === 'tiangong') {
    k.tube(0.0165, 0.0135, 0.11, m.cloth, 'z', 0, 0, -0.02); k.add(new THREE.SphereGeometry(0.016, 40, 20), m.cloth, 0, 0, 0.045);
    const blue = m.array('#17254d', 6, 24);
    for (const s of [1, -1]) {
      k.tube(0.015, 0.015, 0.1, m.cloth, 'x', s * 0.067, 0, 0.045); k.tube(0.0155, 0.0155, 0.003, m.metal, 'x', s * 0.118, 0, 0.045);
      for (const u of [1, -1]) { const y0 = u * 0.085; k.blanket(0.028, 0.15, blue, s * 0.1, y0, 0.045); k.tube(0.0008, 0.0008, 0.15, m.metal, 'y', s * 0.1, y0, 0.045, 6); }
      k.blanket(0.05, 0.02, blue, s * 0.04, 0, -0.05, 0, -Math.PI / 2);
    }
    k.tube(0.009, 0.009, 0.03, m.cloth, 'z', 0, 0, 0.078); k.tube(0.01, 0.007, 0.012, m.dark, 'z', 0, 0, 0.098); // Shenzhou
    k.tube(0.012, 0.012, 0.04, m.cloth, 'z', 0, 0, -0.096); // Tianzhou
  } else if (shape === 'hubble') {
    k.tube(0.027, 0.027, 0.12, m.silver, 'x', 0.01, 0, 0); k.tube(0.031, 0.031, 0.05, m.silver, 'x', -0.07, 0, 0);
    k.tube(0.0275, 0.0275, 0.004, m.dark, 'x', 0.071, 0, 0);
    const door = k.add(new THREE.CylinderGeometry(0.027, 0.027, 0.003, 40), m.silver, 0.073, 0.027, 0, 0, 0, 0); door.rotation.z = -0.25; door.position.set(0.085, 0.034, 0);
    const inside = k.add(new THREE.CircleGeometry(0.026, 40), new THREE.MeshBasicMaterial({ color: 0x050505 }), 0.0705, 0, 0, 0, Math.PI / 2, 0);
    void inside;
    const arr = m.array('#2a2c55', 12, 4);
    for (const s of [1, -1]) { k.tube(0.0012, 0.0012, 0.06, m.metal, 'z', -0.03, 0, s * 0.045, 6); k.blanket(0.11, 0.034, arr, -0.03, 0, s * 0.095, 0, -Math.PI / 2 + 0.05); }
    for (const s of [1, -1]) { k.tube(0.001, 0.001, 0.05, m.metal, 'y', -0.04, s * 0.05, 0, 6); k.dish(0.012, m.matte, -0.04, s * 0.077, 0, s > 0 ? 0 : Math.PI); }
  } else if (shape === 'starlink') {
    k.box(0.1, 0.008, 0.055, m.dark); k.box(0.098, 0.001, 0.052, m.silver, 0, 0.0045, 0);
    for (let i = 0; i < 4; i++) k.box(0.014, 0.0015, 0.014, m.white, -0.03 + i * 0.02, -0.0048, 0.01); // phased-array antennas
    k.tube(0.0012, 0.0012, 0.04, m.metal, 'x', 0.07, 0, 0, 6);
    k.blanket(0.3, 0.052, m.array('#141d40', 40, 7), 0.24, 0, 0, 0, -Math.PI / 2);
  } else if (shape === 'crew' || shape === 'cargo') {
    // Soyuz / Shenzhou / Progress layout: orbital module, capsule, service module with two wings
    const skin = shape === 'crew' ? m.cloth : m.gold;
    k.add(new THREE.SphereGeometry(0.017, 40, 24), skin, 0.055, 0, 0).scale.set(1.15, 1, 1);
    const cap = k.bell(0.012, 0.021, 0.026, 0.035, 0, 0, 0, -Math.PI / 2); (cap.material as THREE.MeshStandardMaterial).color.set(0x6b5a44);
    k.tube(0.021, 0.021, 0.045, m.cloth, 'x', -0.014, 0, 0); k.tube(0.024, 0.024, 0.006, m.dark, 'x', -0.04, 0, 0);
    k.bell(0.004, 0.009, 0.012, -0.043, 0, 0, 0, -Math.PI / 2);
    const arr = m.array('#1d2a52', 14, 4);
    for (const s of [1, -1]) k.blanket(0.085, 0.022, arr, -0.014, 0, s * 0.066, 0, -Math.PI / 2);
    k.dish(0.007, m.matte, 0.07, 0.018, 0, 0);
  } else if (shape === 'dragon') {
    const pts = [new THREE.Vector2(0, 0.045), new THREE.Vector2(0.011, 0.043), new THREE.Vector2(0.026, 0.012), new THREE.Vector2(0.03, 0), new THREE.Vector2(0.03, -0.004), new THREE.Vector2(0, -0.006)];
    k.add(new THREE.LatheGeometry(pts, 48), m.paint, 0, 0.03, 0);
    k.tube(0.03, 0.03, 0.06, m.dark, 'y', 0, -0.006, 0);
    const sol = m.array('#121a36', 24, 4); const half = new THREE.CylinderGeometry(0.0305, 0.0305, 0.05, 48, 1, true, 0, Math.PI);
    const uv = half.attributes.uv as THREE.BufferAttribute; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 4, uv.getY(i) * 2);
    k.add(half, sol, 0, -0.008, 0);
    for (let i = 0; i < 4; i++) k.box(0.002, 0.03, 0.012, m.dark, Math.cos(i * Math.PI / 2) * 0.034, -0.025, Math.sin(i * Math.PI / 2) * 0.034).rotation.y = -i * Math.PI / 2;
  } else if (shape === 'rb') {
    // spent upper stage: painted tank with ribs, a dome, an engine bell and its thrusters
    k.tube(0.032, 0.032, 0.17, m.paint, 'y');
    k.add(new THREE.SphereGeometry(0.032, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.matte, 0, 0.085, 0).scale.set(1, 0.45, 1);
    for (const y of [-0.06, 0.02, 0.07]) k.tube(0.0328, 0.0328, 0.003, m.metal, 'y', 0, y, 0);
    k.tube(0.03, 0.018, 0.018, m.dark, 'y', 0, -0.094, 0);
    k.bell(0.007, 0.022, 0.05, 0, -0.102, 0);
    for (let i = 0; i < 4; i++) k.bell(0.002, 0.005, 0.012, Math.cos(i * Math.PI / 2 + 0.7) * 0.026, -0.1, Math.sin(i * Math.PI / 2 + 0.7) * 0.026);
    k.box(0.005, 0.12, 0.004, m.gold, 0.033, 0.005, 0); // cable tunnel
  } else if (shape === 'deb') {
    // a torn, crumpled blanket of foil and a bent strut
    const geo = new THREE.PlaneGeometry(0.11, 0.075, 28, 20), p = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i); p.setZ(i, Math.sin(x * 90 + y * 40) * 0.004 + Math.sin(x * 210 - y * 170) * 0.0025 + (hash(i) - 0.5) * 0.003 + x * x * 3); }
    geo.computeVertexNormals();
    const torn = canvasTex(256, 192, (g) => { g.fillStyle = '#000'; g.fillRect(0, 0, 256, 192); g.fillStyle = '#fff'; g.beginPath(); for (let i = 0; i < 28; i++) { const a = (i / 28) * Math.PI * 2, r = 0.62 + hash(i + 2) * 0.38; g.lineTo(128 + Math.cos(a) * 126 * r, 96 + Math.sin(a) * 94 * r); } g.closePath(); g.fill(); }, false);
    const f = m.gold.clone(); f.alphaMap = torn; f.alphaTest = 0.5; f.side = THREE.DoubleSide;
    k.add(geo, f);
    const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(-0.06, -0.02, 0.01), new THREE.Vector3(-0.01, -0.012, -0.004), new THREE.Vector3(0.03, 0.004, 0.012), new THREE.Vector3(0.07, 0.03, 0.004)]);
    k.add(new THREE.TubeGeometry(curve, 40, 0.0022, 8), m.metal);
    k.box(0.018, 0.012, 0.0015, m.array('#1d2a52', 3, 2), 0.072, 0.034, 0.004).rotation.z = 0.5;
  } else {
    // a typical satellite: gold-foiled bus, two three-panel wings on yokes, dish, antennas, thrusters
    k.box(0.05, 0.05, 0.06, m.gold); k.box(0.051, 0.012, 0.061, m.white, 0, 0.026, 0);
    const arr = m.array('#1b2a55', 6, 5);
    for (const s of [1, -1]) {
      k.tube(0.0012, 0.0012, 0.03, m.metal, 'x', s * 0.04, 0, 0, 6);
      for (let p = 0; p < 3; p++) k.blanket(0.042, 0.04, arr, s * (0.078 + p * 0.044), 0, 0, 0, -Math.PI / 2);
    }
    k.dish(0.026, m.matte, 0, 0.026, 0.035, -Math.PI / 2 + 0.4);
    k.tube(0.0008, 0.0008, 0.05, m.metal, 'y', 0.018, 0.05, -0.02, 6); k.tube(0.0008, 0.0008, 0.035, m.metal, 'y', -0.02, 0.043, -0.024, 6);
    for (const [x, z] of [[0.02, 0.026], [-0.02, 0.026], [0.02, -0.026], [-0.02, -0.026]]) k.bell(0.0015, 0.004, 0.008, x, -0.025, z);
    // finer detail: star trackers, sun sensors, wing yokes and hinges, radiator strip, a launch-adapter ring
    for (const s2 of [1, -1]) { k.tube(0.003, 0.0035, 0.008, m.dark, 'y', s2 * 0.015, 0.03, -0.024); k.box(0.004, 0.002, 0.004, m.matte, s2 * 0.022, 0.0275, 0.02); }
    for (const s2 of [1, -1]) for (let p = 0; p < 3; p++) k.box(0.002, 0.003, 0.04, m.metal, s2 * (0.056 + p * 0.044), 0, 0);
    k.box(0.051, 0.03, 0.0008, m.white, 0, 0, 0.0305); k.tube(0.02, 0.02, 0.004, m.metal, 'y', 0, -0.027, 0);
  }
  const tumble = shape === 'rb' || shape === 'deb';
  obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  return {
    obj: root, parts,
    tick: (t: number) => { if (tumble) obj.rotation.set(t * 0.31, t * 0.47, t * 0.13); else obj.rotation.set(0.35 + Math.sin(t * 0.2) * 0.1, t * 0.15, 0.1); },
  };
}
export const THREE_NS = THREE; // test hook: lets the model viewer share this three.js instance
