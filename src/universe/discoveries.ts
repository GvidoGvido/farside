// Detailed models of the six discoveries in the far reaches, after the real objects (and, for the fiction,
// after the original books and film). All procedural: geometry built here, textures drawn on canvases.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
let _env: THREE.Texture | null = null;
/** Clean reflections for polished metal: a soft studio gradient (no noise, so nothing blotchy on curved surfaces). */
function environment() {
  if (_env) return _env;
  _env = tex(1024, 512, (g) => {
    const gr = g.createLinearGradient(0, 0, 0, 512);
    gr.addColorStop(0, '#0b0e14'); gr.addColorStop(0.32, '#2a3442'); gr.addColorStop(0.47, '#d8dee8'); gr.addColorStop(0.53, '#9aa4b2'); gr.addColorStop(0.7, '#2c2620'); gr.addColorStop(1, '#14100c');
    g.fillStyle = gr; g.fillRect(0, 0, 1024, 512);
    const soft = (x: number, y: number, r: number, a: number) => { const q = g.createRadialGradient(x, y, 0, x, y, r); q.addColorStop(0, `rgba(255,248,236,${a})`); q.addColorStop(1, 'rgba(255,248,236,0)'); g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2); };
    soft(300, 150, 140, 0.9); soft(780, 190, 90, 0.5);
  });
  _env.mapping = THREE.EquirectangularReflectionMapping;
  return _env;
}

// ---------------------------------------------------------------- helpers
function tex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, color = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c); if (color) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
const rnd = (() => { let s = 12345; return () => { s = (s * 16807) % 2147483647; return s / 2147483647; }; })();
function std(o: THREE.MeshStandardMaterialParameters) { return new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2, ...o }); }
function phys(o: THREE.MeshPhysicalMaterialParameters) { return new THREE.MeshPhysicalMaterial({ roughness: 0.4, metalness: 0.2, ...o }); }
/** Lathe a profile. Points must run bottom→top for the faces to point outward, so top→bottom profiles are flipped here. */
function lathe(pts: [number, number][], mat: THREE.Material, seg = 64) { const q = pts[0][1] > pts[pts.length - 1][1] ? [...pts].reverse() : pts; return new THREE.Mesh(new THREE.LatheGeometry(q.map(([r, y]) => new THREE.Vector2(r, y)), seg), mat); }
/** Brushed metal: fine directional streaks, for roughness maps. */
function brushed(w: number, h: number, vertical = false) {
  return tex(w, h, (g) => { g.fillStyle = '#7a7a7a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2400; i++) { const v = 90 + rnd() * 90; g.fillStyle = `rgb(${v},${v},${v})`; if (vertical) g.fillRect(rnd() * w, 0, 1, h); else g.fillRect(0, rnd() * h, w, 1); } }, false);
}
/** A ring of rivets (instanced) around a cylinder or along a line. */
function rivets(points: THREE.Vector3[], normals: THREE.Vector3[], r: number, mat: THREE.Material) {
  const geo = new THREE.SphereGeometry(r, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2);
  const m = new THREE.InstancedMesh(geo, mat, points.length), o = new THREE.Object3D(), up = new THREE.Vector3(0, 1, 0);
  points.forEach((p, i) => { o.position.copy(p); o.quaternion.setFromUnitVectors(up, normals[i]); o.updateMatrix(); m.setMatrixAt(i, o.matrix); });
  return m;
}
function ringRivets(y: number, rad: number, n: number, r: number, mat: THREE.Material) {
  const P: THREE.Vector3[] = [], N: THREE.Vector3[] = [];
  for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; N.push(new THREE.Vector3(Math.sin(a), 0, Math.cos(a))); P.push(N[i].clone().multiplyScalar(rad).setY(y)); }
  return rivets(P, N, r, mat);
}
/** Engraved line work: a dark cut with a thin bright lip, like a burin line in gold or aluminium. */
function engrave(g: CanvasRenderingContext2D, path: () => void, w = 3) {
  g.save(); g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = 'rgba(255,240,200,0.55)'; g.lineWidth = w * 0.7; g.translate(1.2, 1.2); g.beginPath(); path(); g.stroke(); g.translate(-1.2, -1.2);
  g.strokeStyle = 'rgba(58,36,8,0.92)'; g.lineWidth = w; g.beginPath(); path(); g.stroke(); g.restore();
}
function goldBase(g: CanvasRenderingContext2D, w: number, h: number) {
  const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, '#e7c271'); gr.addColorStop(0.45, '#c99a3d'); gr.addColorStop(0.7, '#dcb560'); gr.addColorStop(1, '#b8892f');
  g.fillStyle = gr; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 1600; i++) { g.fillStyle = `rgba(${rnd() < 0.5 ? '255,235,180' : '90,60,15'},${0.04 + rnd() * 0.05})`; g.fillRect(0, rnd() * h, w, 1); }
}
/** The pulsar map (shared by the Pioneer plaque and the Golden Record cover): 14 pulsars, binary periods, the line to the galactic centre. */
function pulsarMap(g: CanvasRenderingContext2D, cx: number, cy: number, s: number, w = 3) {
  const lines = [[0.2, 0.62], [0.55, 0.85], [0.9, 0.5], [1.3, 0.72], [1.75, 0.45], [2.15, 0.9], [2.6, 0.58], [3.0, 0.4], [3.45, 0.8], [3.9, 0.66], [4.4, 0.52], [4.85, 0.95], [5.4, 0.6], [5.9, 0.75]];
  engrave(g, () => { g.moveTo(cx, cy); g.lineTo(cx + s * 1.55, cy + s * 0.04); }, w); // to the galactic centre
  for (const [a, L] of lines) {
    const ex = cx + Math.cos(a) * L * s, ey = cy + Math.sin(a) * L * s;
    engrave(g, () => { g.moveTo(cx, cy); g.lineTo(ex, ey); }, w);
    for (let k = 0; k < 11; k++) { const bit = Math.sin(a * 37 + k * 5.3) > 0.1, d = 0.45 + k * 0.045; if (d > L) break;
      const px = cx + Math.cos(a) * d * s, py = cy + Math.sin(a) * d * s, nx = -Math.sin(a), ny = Math.cos(a), len = bit ? 7 : 3;
      engrave(g, () => { g.moveTo(px - nx * len, py - ny * len); g.lineTo(px + nx * len, py + ny * len); }, w * 0.7); }
  }
}
function hydrogen(g: CanvasRenderingContext2D, x: number, y: number, r: number, w = 3) {
  for (const [dx, up] of [[0, 1], [r * 3.2, -1]] as [number, number][]) {
    engrave(g, () => { g.arc(x + dx, y, r, 0, Math.PI * 2); }, w);
    engrave(g, () => { g.arc(x + dx, y, r * 0.12, 0, Math.PI * 2); }, w);
    engrave(g, () => { g.moveTo(x + dx, y + up * r * 0.55); g.lineTo(x + dx, y - up * r * 0.55); g.moveTo(x + dx - r * 0.18, y - up * r * 0.35); g.lineTo(x + dx, y - up * r * 0.55); g.lineTo(x + dx + r * 0.18, y - up * r * 0.35); }, w * 0.8);
  }
  engrave(g, () => { g.moveTo(x + r * 1.2, y - r * 1.25); g.lineTo(x + r * 2.0, y - r * 1.25); }, w);
  engrave(g, () => { g.moveTo(x + r * 1.6, y + r * 1.4); g.lineTo(x + r * 1.6, y + r * 1.9); }, w);
}

// ---------------------------------------------------------------- 1 · Starman's Roadster
function roadster() {
  const g = new THREE.Group();
  const side = new THREE.Shape();
  side.moveTo(-1.95, 0.27);
  side.lineTo(-1.64, 0.27); side.absarc(-1.25, 0.3, 0.385, Math.PI, 0, true);
  side.lineTo(0.94, 0.27); side.absarc(1.32, 0.3, 0.385, Math.PI, 0, true);
  side.lineTo(1.9, 0.27); side.bezierCurveTo(2.04, 0.3, 2.05, 0.44, 1.98, 0.52);
  side.bezierCurveTo(1.75, 0.66, 1.3, 0.74, 0.95, 0.77);
  side.lineTo(0.5, 0.82); side.lineTo(0.38, 0.86);
  side.bezierCurveTo(0.1, 0.72, -0.45, 0.7, -0.72, 0.73);
  side.bezierCurveTo(-0.85, 0.86, -1.3, 0.92, -1.72, 0.86);
  side.bezierCurveTo(-1.95, 0.8, -2.03, 0.6, -2.0, 0.42); side.lineTo(-1.95, 0.27);
  let geo: THREE.BufferGeometry = new THREE.ExtrudeGeometry(side, { depth: 1.62, bevelEnabled: true, bevelSize: 0.13, bevelThickness: 0.16, bevelSegments: 10, curveSegments: 48, steps: 6 });
  geo.translate(0, 0, -0.81);
  geo.deleteAttribute('uv'); geo.deleteAttribute('normal'); geo = mergeVertices(geo, 1e-4);
  // shape it like a car: narrower toward the roofline (tumblehome) and rounded off at nose and tail in plan view
  const p = geo.attributes.position as THREE.BufferAttribute, ss = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const plan = 1 - 0.2 * Math.pow(x > 0 ? ss(1.1, 2.1, x) : ss(1.25, 2.1, -x), 1.6);
    const tumble = 1 - 0.16 * ss(0.52, 0.95, y), sill = 1 - 0.05 * ss(0.4, 0.27, y);
    p.setZ(i, z * plan * tumble * sill);
    if (y > 0.6) p.setY(i, y + 0.03 * (1 - Math.pow(z / 0.95, 2))); // a gentle crown across the bonnet and deck
    // the fenders rise over the wheels either side of a lower bonnet (as on the Lotus-based Roadster)
    const zf = ss(0.3, 0.62, Math.abs(z)), fender = Math.exp(-(((x - 1.32) / 0.55) ** 2)) + 0.8 * Math.exp(-(((x + 1.25) / 0.55) ** 2));
    if (y > 0.45) p.setY(i, p.getY(i) + 0.08 * fender * zf - (x > 0.6 ? 0.03 * (1 - zf) * ss(0.6, 1.0, x) : 0));
  }
  geo.computeVertexNormals();
  // colour: cherry red, with the carbon-fibre front panel between the fenders that shows in the launch footage
  const col = new Float32Array(p.count * 3), red = new THREE.Color(0x9a0d18), carbon = new THREE.Color(0x202226);
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = ss(0.66, 0.72, x) * (1 - ss(0.33, 0.355, Math.abs(z))) * ss(0.58, 0.61, y);
    const c2 = red.clone().lerp(carbon, k); col.set([c2.r, c2.g, c2.b], i * 3); }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const paint = phys({ color: 0x9a0d18, metalness: 0.35, roughness: 0.33, clearcoat: 1, clearcoatRoughness: 0.07 });
  paint.envMap = environment(); paint.envMapIntensity = 0.4;
  const body = new THREE.Mesh(geo, phys({ color: 0xffffff, vertexColors: true, metalness: 0.35, roughness: 0.33, clearcoat: 1, clearcoatRoughness: 0.07, envMap: environment(), envMapIntensity: 0.4 })); g.add(body);
  const black = std({ color: 0x0b0c0e, roughness: 0.55, metalness: 0.2 }), satin = std({ color: 0x1b1d21, roughness: 0.4, metalness: 0.6 });
  // sills, nose intake with its mesh, rear diffuser, the scoop behind the door
  for (const z of [-0.86, 0.86]) { const sl = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.08, 0.06), black); sl.position.set(-0.15, 0.31, z * 0.98); g.add(sl); }
  const intake = new THREE.Mesh(new THREE.CapsuleGeometry(0.1, 0.8, 6, 16), black); intake.rotation.x = Math.PI / 2; intake.position.set(1.93, 0.37, 0); intake.scale.set(1, 1, 0.55); g.add(intake);
  const mesh = tex(128, 64, (c) => { c.fillStyle = '#050506'; c.fillRect(0, 0, 128, 64); c.strokeStyle = '#3a3c40'; for (let k = 0; k < 128; k += 8) { c.beginPath(); c.moveTo(k, 0); c.lineTo(k + 32, 64); c.moveTo(k + 32, 0); c.lineTo(k, 64); c.stroke(); } });
  const grille = new THREE.Mesh(new THREE.PlaneGeometry(0.78, 0.13), std({ map: mesh, roughness: 0.6 })); grille.position.set(2.0, 0.37, 0); grille.rotation.y = Math.PI / 2; g.add(grille);
  const diff = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.12, 1.3), black); diff.position.set(-2.0, 0.33, 0); g.add(diff);
  for (const z of [-0.8, 0.8]) { const sc = new THREE.Mesh(new THREE.SphereGeometry(0.16, 20, 12, 0, Math.PI), black); sc.scale.set(1.7, 0.7, 0.35); sc.position.set(-0.95, 0.56, z); sc.rotation.y = z > 0 ? 0 : Math.PI; g.add(sc); }
  // door shut lines: thin dark seams just proud of the paint
  for (const z of [-1, 1]) for (const x of [0.42, -0.62]) { const seam = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.42, 0.01), black); seam.position.set(x, 0.53, z * 0.8); seam.rotation.z = x > 0 ? -0.08 : 0.12; g.add(seam); }
  // wheels: tyres, five-spoke rims, brake discs
  const tyre = std({ color: 0x121315, roughness: 0.9 }), rimM = std({ color: 0xc4c9d0, metalness: 0.95, roughness: 0.18 }), disc = std({ color: 0x5b5e63, metalness: 0.9, roughness: 0.45 });
  for (const [x, z] of [[-1.25, 0.84], [1.32, 0.84], [-1.25, -0.84], [1.32, -0.84]]) {
    const wg = new THREE.Group(); wg.position.set(x, 0.3, z); g.add(wg);
    wg.add(new THREE.Mesh(new THREE.TorusGeometry(0.255, 0.105, 20, 48), tyre));
    const dd = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.02, 32), disc); dd.rotation.x = Math.PI / 2; wg.add(dd);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.08, 16), rimM); hub.rotation.x = Math.PI / 2; hub.position.z = Math.sign(z) * 0.05; wg.add(hub);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.015, 8, 48), rimM); lip.position.z = Math.sign(z) * 0.05; wg.add(lip);
    for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.17, 0.025), rimM); sp.position.set(Math.sin(k * 1.2566) * 0.11, Math.cos(k * 1.2566) * 0.11, Math.sign(z) * 0.055); sp.rotation.z = -k * 1.2566; wg.add(sp); }
  }
  // windscreen, its frame and the two roll hoops; mirrors; lamps
  const glass = phys({ color: 0x9cc3da, transparent: true, opacity: 0.28, roughness: 0.02, metalness: 0, clearcoat: 1, side: THREE.DoubleSide });
  const wsg = new THREE.Group(); wsg.position.set(0.28, 1.02, 0); wsg.rotation.z = 0.62; g.add(wsg); // raked back like the posts
  const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.46), glass); ws.rotation.y = Math.PI / 2; wsg.add(ws);
  const frameTop = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 1.46, 10), satin); frameTop.rotation.x = Math.PI / 2; frameTop.position.set(0.15, 1.2, 0); g.add(frameTop);
  for (const z of [-0.72, 0.72]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.48, 10), satin); post.position.set(0.28, 1.01, z); post.rotation.z = 0.62; g.add(post);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.02), satin); arm.position.set(0.48, 0.92, z * 1.12); g.add(arm);
    const mir = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 10), paint); mir.scale.set(1.1, 0.75, 0.6); mir.position.set(0.5, 0.95, z * 1.22); g.add(mir);
    const hoop = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.025, 8, 24, Math.PI), satin); hoop.position.set(-0.72, 0.88, z * 0.5); hoop.rotation.y = Math.PI / 2; g.add(hoop);
  }
  const lens = phys({ color: 0xffffff, transparent: true, opacity: 0.35, roughness: 0.02, clearcoat: 1 }), refl = std({ color: 0xfff4dc, emissive: 0xfff0d0, emissiveIntensity: 1.1, metalness: 0.9, roughness: 0.2 });
  const tail = std({ color: 0xff2414, emissive: 0xff1a0a, emissiveIntensity: 1.3 });
  for (const z of [-0.58, 0.58]) {
    const r = new THREE.Mesh(new THREE.SphereGeometry(0.075, 16, 10), refl); r.scale.set(1.6, 0.6, 1.1); r.position.set(1.86, 0.55, z); g.add(r);
    const l = new THREE.Mesh(new THREE.SphereGeometry(0.1, 16, 10), lens); l.scale.set(1.7, 0.65, 1.2); l.position.set(1.87, 0.555, z); g.add(l);
    const t2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.18, 4, 8), tail); t2.rotation.x = Math.PI / 2; t2.position.set(-2.03, 0.66, z); g.add(t2);
  }
  // cockpit, after the launch footage: red-and-black seats, black dash, the wheel; Starman sits upright in the
  // driver's seat (left), head just clearing the windscreen frame, right hand on the wheel, left arm along the door
  const seat = std({ color: 0x5c1418, roughness: 0.75 }), seatEdge = std({ color: 0x141416, roughness: 0.8 });
  for (const z of [-0.36, 0.36]) {
    const back = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.5, 0.44), seat); back.position.set(-0.58, 1.02, z); back.rotation.z = 0.18; g.add(back);
    for (const s2 of [-1, 1]) { const bol = new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.42, 4, 10), seatEdge); bol.position.set(-0.56, 1.02, z + s2 * 0.22); bol.rotation.z = 0.18; g.add(bol); }
    const cush = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.1, 0.44), seat); cush.position.set(-0.33, 0.74, z); g.add(cush);
  }
  const dash = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.12, 1.4), black); dash.position.set(0.32, 0.86, 0); g.add(dash);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.1), std({ color: 0x0a1a12, emissive: 0x7dffb0, emissiveIntensity: 0.6 })); screen.position.set(0.17, 0.95, 0.05); screen.rotation.y = -Math.PI / 2; screen.rotation.x = -0.4; g.add(screen); // DON'T PANIC
  const Z = -0.36; // driver's seat (left-hand drive)
  const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.02, 10, 36), black); wheel.position.set(0.12, 0.98, Z); wheel.rotation.set(0, Math.PI / 2, 0.5); g.add(wheel);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.2, 10), black); column.position.set(0.2, 0.93, Z); column.rotation.z = 1.05; g.add(column);
  const suit = phys({ color: 0xf2f3f5, roughness: 0.55, sheen: 0.5, sheenColor: new THREE.Color(0xffffff) });
  const shell = phys({ color: 0xf6f7f8, roughness: 0.25, metalness: 0.05, clearcoat: 0.9, clearcoatRoughness: 0.1 });
  const panel = std({ color: 0x1a1b1f, roughness: 0.5, metalness: 0.1 }), grey = std({ color: 0x6d7076, roughness: 0.6 }), glove = std({ color: 0x1b1c20, roughness: 0.7 });
  const at = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  const seg = (a: THREE.Vector3, b: THREE.Vector3, r: number, mat: THREE.Material) => { const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, a.distanceTo(b), 8, 18), mat); m.position.copy(a).add(b).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()); g.add(m); return m; };
  const blob = (p: THREE.Vector3, sx: number, sy: number, sz: number, mat: THREE.Material) => { const m = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), mat); m.position.copy(p); m.scale.set(sx, sy, sz); g.add(m); return m; };
  /** a few grey ribs around a limb (the suit's flexible joints) */
  const ribs = (a: THREE.Vector3, b: THREE.Vector3, r: number) => { for (const t of [0.4, 0.5, 0.6]) { const m = new THREE.Mesh(new THREE.TorusGeometry(r, 0.008, 6, 20), grey); m.position.copy(a).lerp(b, t); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize()); g.add(m); } };
  // torso: upright, slightly reclined; black panels down the sides, a dark belt
  const tilt = 0.2;
  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.2, 8, 24), suit); torso.position.set(-0.4, 0.98, Z); torso.rotation.z = tilt; torso.scale.set(0.95, 1, 1.3); g.add(torso);
  for (const s2 of [-1, 1]) { const sp = new THREE.Mesh(new THREE.CapsuleGeometry(0.035, 0.2, 6, 12), panel); sp.position.set(-0.4, 0.98, Z + s2 * 0.158); sp.rotation.z = tilt; sp.scale.set(1.6, 1, 0.5); g.add(sp); }
  const belt = new THREE.Mesh(new THREE.TorusGeometry(0.15, 0.02, 8, 32), panel); belt.position.set(-0.37, 0.84, Z); belt.rotation.set(Math.PI / 2, 0, tilt); belt.scale.set(0.95, 1.3, 1); g.add(belt);
  // legs forward under the dash
  for (const s2 of [-1, 1]) { const h = at(-0.33, 0.8, Z + s2 * 0.09), k = at(0.1, 0.8, Z + s2 * 0.1), f = at(0.32, 0.56, Z + s2 * 0.1); seg(h, k, 0.072, suit); seg(k, f, 0.06, suit); ribs(h.clone().lerp(k, 0.7), k.clone().lerp(f, 0.3), 0.066); blob(f.clone().add(at(0.05, -0.02, 0)), 0.09, 0.05, 0.055, panel); }
  // neck ring and helmet: white shell, the wide black visor wrapping round the front, dark ear pieces
  const neckP = at(-0.43, 1.17, Z);
  const collar = new THREE.Mesh(new THREE.TorusGeometry(0.09, 0.028, 12, 32), panel); collar.position.copy(neckP); collar.rotation.set(Math.PI / 2, 0, tilt); g.add(collar);
  const head = at(-0.42, 1.3, Z);
  blob(head, 0.155, 0.168, 0.145, shell);
  const visor = new THREE.Mesh(new THREE.SphereGeometry(0.16, 48, 24, Math.PI - 1.15, 2.3, 0.6, 1.25), phys({ color: 0x020304, metalness: 1, roughness: 0.03, clearcoat: 1, clearcoatRoughness: 0.02 }));
  visor.position.copy(head).add(at(0.008, -0.005, 0)); visor.scale.set(1.0, 1.06, 0.95); g.add(visor);
  const visorRim = new THREE.Mesh(new THREE.SphereGeometry(0.161, 48, 4, Math.PI - 1.2, 2.4, 0.56, 0.05), grey); visorRim.position.copy(visor.position); visorRim.scale.copy(visor.scale); g.add(visorRim);
  // arms: shoulders, black upper-arm bands, grey ribbed elbows, black gloves
  const shL = at(-0.42, 1.08, Z - 0.19), shR = at(-0.42, 1.08, Z + 0.19);
  blob(shL, 0.07, 0.07, 0.07, suit); blob(shR, 0.07, 0.07, 0.07, suit);
  const elL = at(-0.28, 0.9, Z - 0.37), hL = at(0.1, 0.93, Z - 0.44);
  seg(shL, elL, 0.055, suit); seg(elL, hL, 0.05, suit); ribs(shL.clone().lerp(elL, 0.6), elL.clone().lerp(hL, 0.3), 0.058); blob(hL, 0.06, 0.04, 0.05, glove);
  const elR = at(-0.22, 0.92, Z + 0.17), hR = at(0.08, 1.0, Z + 0.06);
  seg(shR, elR, 0.055, suit); seg(elR, hR, 0.05, suit); ribs(shR.clone().lerp(elR, 0.6), elR.clone().lerp(hR, 0.3), 0.058); blob(hR, 0.058, 0.045, 0.05, glove);
  for (const [a, b] of [[shL, elL], [shR, elR]]) { const band = new THREE.Mesh(new THREE.TorusGeometry(0.058, 0.014, 6, 20), panel); band.position.copy(a).lerp(b, 0.25); band.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.clone().sub(a).normalize()); g.add(band); }
  g.scale.setScalar(0.55);
  return g;
}

// ---------------------------------------------------------------- 2 · the Pioneer plaque
function plaqueTexture() {
  const W = 2048, H = 1360;
  return tex(W, H, (g) => {
    goldBase(g, W, H);
    const w = 4;
    hydrogen(g, 120, 160, 46, w);
    pulsarMap(g, 560, 640, 330, w);
    // the craft's antenna behind the people: dish outline and its body, at the same scale
    engrave(g, () => { g.ellipse(1480, 520, 330, 120, 0, Math.PI * 1.02, Math.PI * 1.98); }, w);
    engrave(g, () => { g.moveTo(1170, 520); g.lineTo(1790, 520); g.moveTo(1480, 520); g.lineTo(1480, 680); g.rect(1420, 680, 120, 80); g.moveTo(1480, 400); g.lineTo(1480, 330); }, w);
    // two people, in outline (after the plaque: the man raises a hand in greeting)
    const person = (x: number, top: number, h: number, wave: boolean, female: boolean) => {
      const head = h * 0.065, sh = h * 0.13, hip = h * (female ? 0.115 : 0.1), y0 = top;
      const neckY = y0 + head * 2.1, shY = neckY + h * 0.03, waistY = y0 + h * 0.42, hipY = y0 + h * 0.52, kneeY = y0 + h * 0.76, footY = y0 + h;
      engrave(g, () => { g.ellipse(x, y0 + head, head * 0.82, head, 0, 0, Math.PI * 2); }, w);
      engrave(g, () => {
        g.moveTo(x - head * 0.35, neckY - head * 0.2); g.lineTo(x - head * 0.4, shY - 2);
        g.quadraticCurveTo(x - sh, shY, x - sh, shY + h * 0.05);                              // left shoulder
        g.lineTo(x - sh * (female ? 0.72 : 0.82), waistY); g.quadraticCurveTo(x - hip * 1.05, hipY - h * 0.03, x - hip, hipY);
        g.quadraticCurveTo(x - hip * 0.8, kneeY, x - hip * 0.55, footY - h * 0.03); g.lineTo(x - hip * 0.95, footY); g.lineTo(x - hip * 0.2, footY);
        g.lineTo(x - hip * 0.18, kneeY); g.lineTo(x, hipY + h * 0.06);                         // inner left leg up to the crotch
        g.lineTo(x + hip * 0.18, kneeY); g.lineTo(x + hip * 0.2, footY); g.lineTo(x + hip * 0.95, footY); g.lineTo(x + hip * 0.55, footY - h * 0.03);
        g.quadraticCurveTo(x + hip * 0.8, kneeY, x + hip, hipY); g.quadraticCurveTo(x + hip * 1.05, hipY - h * 0.03, x + sh * (female ? 0.72 : 0.82), waistY);
        g.lineTo(x + sh, shY + h * 0.05); g.quadraticCurveTo(x + sh, shY, x + head * 0.4, shY - 2); g.lineTo(x + head * 0.35, neckY - head * 0.2);
      }, w);
      // arms
      engrave(g, () => { g.moveTo(x - sh, shY + h * 0.05); g.quadraticCurveTo(x - sh * 1.12, y0 + h * 0.36, x - sh * 1.02, y0 + h * 0.5); g.lineTo(x - sh * 0.9, y0 + h * 0.52); }, w);
      if (wave) engrave(g, () => { g.moveTo(x + sh, shY + h * 0.05); g.lineTo(x + sh * 1.35, y0 + h * 0.2); g.lineTo(x + sh * 1.55, y0 + h * 0.06); g.lineTo(x + sh * 1.62, y0 + h * 0.02); }, w);
      else engrave(g, () => { g.moveTo(x + sh, shY + h * 0.05); g.quadraticCurveTo(x + sh * 1.12, y0 + h * 0.36, x + sh * 1.02, y0 + h * 0.5); g.lineTo(x + sh * 0.9, y0 + h * 0.52); }, w);
    };
    person(1390, 330, 700, true, false); person(1600, 370, 650, false, true);
    // height bracket beside the woman: her height in units of the hydrogen wavelength (binary 8)
    engrave(g, () => { g.moveTo(1760, 370); g.lineTo(1800, 370); g.moveTo(1780, 370); g.lineTo(1780, 1020); g.moveTo(1760, 1020); g.lineTo(1800, 1020); g.moveTo(1830, 690); g.lineTo(1830, 720); g.moveTo(1850, 700); g.lineTo(1870, 700); g.moveTo(1890, 700); g.lineTo(1910, 700); g.moveTo(1930, 700); g.lineTo(1950, 700); }, w);
    // the solar system along the bottom; Saturn's ring; Pioneer leaving the third planet and swinging past Jupiter
    const xs = [150, 330, 420, 520, 620, 840, 1080, 1300, 1480, 1640], rs = [62, 9, 13, 14, 11, 44, 36, 22, 21, 7];
    xs.forEach((x, i) => { engrave(g, () => { g.arc(x, 1240, rs[i], 0, Math.PI * 2); }, w); if (i > 0) engrave(g, () => { g.moveTo(x - 10, 1170); g.lineTo(x + 10, 1170); }, w * 0.7); });
    engrave(g, () => { g.ellipse(1080, 1240, 64, 14, -0.25, 0, Math.PI * 2); }, w * 0.8);
    engrave(g, () => { g.moveTo(520, 1240); g.bezierCurveTo(600, 1110, 760, 1120, 840, 1195); g.bezierCurveTo(980, 1320, 1500, 1360, 1950, 1150); }, w);
    engrave(g, () => { g.moveTo(1950, 1150); g.lineTo(1910, 1150); g.moveTo(1950, 1150); g.lineTo(1925, 1180); }, w);
    engrave(g, () => { g.moveTo(1880, 1190); g.lineTo(1905, 1155); g.lineTo(1920, 1195); g.closePath(); }, w * 0.8);
  });
}
function plaque() {
  const g = new THREE.Group();
  const env = environment();
  const brushedR = brushed(512, 256);
  const goldM = std({ color: 0xd6aa52, metalness: 0.95, roughness: 0.32, roughnessMap: brushedR, envMap: env, envMapIntensity: 1.2 });
  const shape = new THREE.Shape(); const w = 1.145, h = 0.76, r = 0.05;
  shape.moveTo(-w + r, -h); shape.lineTo(w - r, -h); shape.quadraticCurveTo(w, -h, w, -h + r); shape.lineTo(w, h - r); shape.quadraticCurveTo(w, h, w - r, h); shape.lineTo(-w + r, h); shape.quadraticCurveTo(-w, h, -w, h - r); shape.lineTo(-w, -h + r); shape.quadraticCurveTo(-w, -h, -w + r, -h);
  for (const [hx, hy] of [[-1.07, 0], [1.07, 0]]) { const hole = new THREE.Path(); hole.absarc(hx, hy, 0.025, 0, Math.PI * 2, true); shape.holes.push(hole); }
  const slab = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.01, bevelSegments: 4, curveSegments: 16 }), goldM); slab.position.z = -0.02; g.add(slab);
  const t = plaqueTexture();
  const face = new THREE.Mesh(new THREE.PlaneGeometry(2.2, 1.46), std({ map: t, metalness: 0.8, roughness: 0.3, roughnessMap: brushedR, envMap: env, envMapIntensity: 1.1, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.18, polygonOffset: true, polygonOffsetFactor: -2 }));
  face.position.z = 0.0115; g.add(face);
  withCraft(g, 'pioneer10.glb', 4.6, new THREE.Vector3(1.5, -0.95, -2.4), new THREE.Euler(0, -0.5, 0)); // Pioneer 10, which carries it
  for (const hx of [-1.07, 1.07]) { const bolt = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 16), std({ color: 0x8a8f96, metalness: 0.9, roughness: 0.3, envMap: env })); bolt.rotation.x = Math.PI / 2; bolt.position.set(hx, 0, 0.0); g.add(bolt); }
  return g;
}

// ---------------------------------------------------------------- 3 · the Golden Record, sliding out of its engraved cover
function coverTexture() {
  const S = 1600;
  return tex(S, S, (g) => {
    goldBase(g, S, S);
    const w = 4;
    // record seen from above with the stylus on it, and the binary playing time around it
    engrave(g, () => { g.arc(380, 380, 230, 0, Math.PI * 2); }, w); engrave(g, () => { g.arc(380, 380, 60, 0, Math.PI * 2); }, w);
    engrave(g, () => { g.moveTo(380, 380); g.lineTo(560, 230); g.moveTo(560, 230); g.lineTo(640, 150); }, w);
    for (let k = 0; k < 22; k++) { const a = -0.9 + k * 0.08, on = Math.sin(k * 2.3) > 0; engrave(g, () => { const r0 = 260, r1 = on ? 290 : 272; g.moveTo(380 + Math.cos(a) * r0, 380 + Math.sin(a) * r0); g.lineTo(380 + Math.cos(a) * r1, 380 + Math.sin(a) * r1); }, w * 0.6); }
    // the record side-on with the stylus at its start
    engrave(g, () => { g.moveTo(900, 380); g.lineTo(1450, 380); g.moveTo(900, 400); g.lineTo(1450, 400); g.moveTo(1180, 380); g.lineTo(1250, 250); g.lineTo(1330, 250); }, w);
    // video signal: how to build an image (waveform, then the frame and a circle, the first picture)
    engrave(g, () => { g.moveTo(880, 640); for (let k = 0; k < 14; k++) { g.lineTo(880 + k * 38, 640 - (k % 2 ? 40 : 0)); g.lineTo(880 + (k + 0.5) * 38, 640 - (k % 2 ? 40 : 0)); } }, w);
    engrave(g, () => { g.rect(900, 760, 220, 300); g.rect(1200, 760, 220, 300); g.moveTo(1240, 800); g.lineTo(1380, 800); g.moveTo(1240, 840); g.lineTo(1380, 840); }, w);
    engrave(g, () => { g.rect(1100, 1130, 300, 300); g.moveTo(1400, 1280); g.arc(1250, 1280, 150, 0, Math.PI * 2); }, w);
    pulsarMap(g, 420, 1080, 240, w);
    hydrogen(g, 230, 1420, 40, w);
  });
}
function recordTexture() {
  const S = 1600;
  return tex(S, S, (g) => {
    const c = S / 2; g.fillStyle = '#c9a24a'; g.beginPath(); g.arc(c, c, c, 0, Math.PI * 2); g.fill();
    // grooves: fine rings, plus the light catching them in two broad fans (anisotropic sheen)
    for (let r = 230; r < c - 18; r += 1.6) { g.strokeStyle = `rgba(${r % 6 < 3 ? '110,78,22' : '245,220,150'},${0.16 + 0.08 * Math.sin(r * 0.21)})`; g.lineWidth = 0.9; g.beginPath(); g.arc(c, c, r, 0, Math.PI * 2); g.stroke(); }
    for (const a0 of [0.6, 0.6 + Math.PI]) { const gr = g.createConicGradient ? g.createConicGradient(a0, c, c) : null; if (!gr) break;
      gr.addColorStop(0, 'rgba(255,245,210,0)'); gr.addColorStop(0.04, 'rgba(255,245,210,0.38)'); gr.addColorStop(0.09, 'rgba(255,245,210,0)'); gr.addColorStop(1, 'rgba(255,245,210,0)');
      g.fillStyle = gr; g.beginPath(); g.arc(c, c, c - 18, 0, Math.PI * 2); g.arc(c, c, 230, 0, Math.PI * 2, true); g.fill(); }
    // run-out band and the label
    g.fillStyle = '#d9b562'; g.beginPath(); g.arc(c, c, 228, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#e8cf8f'; g.beginPath(); g.arc(c, c, 200, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(70,45,10,0.92)'; g.textAlign = 'center';
    g.font = "600 30px Georgia, serif"; g.fillText('THE SOUNDS OF EARTH', c, c - 110);
    g.font = "400 22px Georgia, serif"; g.fillText('UNITED STATES OF AMERICA', c, c + 110); g.fillText('PLANET EARTH', c, c + 140);
    g.font = "italic 20px Georgia, serif"; g.fillText('To the makers of music — all worlds, all times', c, c - 70);
    g.beginPath(); g.arc(c, c, 16, 0, Math.PI * 2); g.fillStyle = '#2a1d08'; g.fill();
  });
}
function record() {
  const g = new THREE.Group(), env = environment();
  const coverT = coverTexture(), brushedR = brushed(512, 512, true);
  const coverM = std({ map: coverT, metalness: 0.85, roughness: 0.3, roughnessMap: brushedR, envMap: env, envMapIntensity: 1.1, emissive: 0xffffff, emissiveMap: coverT, emissiveIntensity: 0.15 });
  const edge = std({ color: 0xb8913f, metalness: 0.95, roughness: 0.35, envMap: env });
  const cover = new THREE.Mesh(new THREE.BoxGeometry(1.36, 1.36, 0.035), [edge, edge, edge, edge, coverM, edge]); g.add(cover);
  const recT = recordTexture();
  const face = std({ map: recT, metalness: 0.9, roughness: 0.22, envMap: env, envMapIntensity: 1.0, emissive: 0xffffff, emissiveMap: recT, emissiveIntensity: 0.12 });
  withCraft(g, 'voyager.glb', 7.0, new THREE.Vector3(1.9, -0.55, -2.8), new THREE.Euler(0.15, 2.4, 0)); // Voyager, which carries it (its 13 m boom angled away)
  const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.012, 128), [edge, face, face]); disc.rotation.x = Math.PI / 2; disc.position.set(0.48, 0.02, 0.03); g.add(disc);
  return g;
}

// ---------------------------------------------------------------- 4 · Méliès' moon rocket (1902)
// From the film: a riveted steel shell with a pointed nose, raised bands, a side door with a round window,
// and a flat rear end with concentric rings (the end you see sticking out of the Moon's eye).
function melies() {
  const g = new THREE.Group(), env = environment();
  const grime = tex(512, 512, (c) => { c.fillStyle = '#8a8a8a'; c.fillRect(0, 0, 512, 512); for (let i = 0; i < 900; i++) { const v = 100 + rnd() * 80; c.fillStyle = `rgba(${v},${v},${v},0.5)`; c.beginPath(); c.arc(rnd() * 512, rnd() * 512, 2 + rnd() * 14, 0, Math.PI * 2); c.fill(); } }, false);
  const steel = std({ color: 0xa9adb3, metalness: 0.78, roughness: 0.42, roughnessMap: grime, envMap: env, envMapIntensity: 0.9 });
  const bandM = std({ color: 0x8c9096, metalness: 0.8, roughness: 0.38, envMap: env }), rivetM = std({ color: 0x9a9ea5, metalness: 0.9, roughness: 0.3, envMap: env });
  const R = 0.78, B = -1.05; // body radius, bottom of the cylinder
  const prof: [number, number][] = [[0, 2.3]]; for (let k = 1; k <= 28; k++) { const t = k / 28; prof.push([R * Math.pow(Math.sin(t * Math.PI / 2), 0.8), 2.3 - t * 1.4]); }
  prof.push([R, B], [R - 0.015, B - 0.03], [R - 0.05, B - 0.045], [0, B - 0.045]); // a plain flat base, slightly rounded at the edge
  g.add(lathe(prof, steel, 128));
  // raised bands (steel, as in the film), stopping either side of the door; a row of rivets along each edge
  const gap = 0.36, inGap = (a: number) => Math.abs(((a + Math.PI) % (Math.PI * 2)) - Math.PI) < gap;
  const rivRow = (y: number, skip: boolean) => { const P: THREE.Vector3[] = [], N: THREE.Vector3[] = []; for (let i = 0; i < 72; i++) { const a = (i / 72) * Math.PI * 2; if (skip && inGap(a)) continue; const n = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)); N.push(n); P.push(n.clone().multiplyScalar(R + 0.022).setY(y)); } return rivets(P, N, 0.011, rivetM); };
  for (const y of [-0.82, -0.3, 0.3, 0.82]) {
    const door = y > -0.5 && y < 0.4;
    const b = lathe([[R - 0.01, y - 0.05], [R + 0.02, y - 0.045], [R + 0.022, y + 0.045], [R - 0.01, y + 0.05]], bandM, 128);
    if (door) { b.geometry.dispose(); b.geometry = new THREE.LatheGeometry([[R - 0.01, y - 0.05], [R + 0.02, y - 0.045], [R + 0.022, y + 0.045], [R - 0.01, y + 0.05]].map(([r, yy]) => new THREE.Vector2(r, yy)), 128, gap, Math.PI * 2 - gap * 2); }
    g.add(b); for (const dy of [0.028, -0.028]) g.add(rivRow(y + dy, door));
  }
  // the rear: concentric rings and a central boss, like a shell's base
  const base = new THREE.Group(); base.position.y = B - 0.045; g.add(base);
  for (const [r, t] of [[0.66, 0.022], [0.48, 0.02], [0.3, 0.018]]) { const ring = new THREE.Mesh(new THREE.TorusGeometry(r, t, 10, 96), bandM); ring.rotation.x = Math.PI / 2; ring.scale.z = 0.6; base.add(ring); }
  const boss = lathe([[0.13, 0], [0.12, -0.03], [0.06, -0.045], [0, -0.045]], bandM, 48); base.add(boss);
  // the door: a curved riveted plate, two hinges, a handle, a round brass-framed window
  const doorM = std({ color: 0x9da2a8, metalness: 0.78, roughness: 0.45, envMap: env });
  const door = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.012, R + 0.012, 0.74, 48, 1, true, -0.3, 0.6), doorM); door.position.y = 0; g.add(door);
  const doorEdge = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.016, R + 0.016, 0.74, 48, 1, true, -0.31, 0.62), std({ color: 0x55595f, metalness: 0.7, roughness: 0.5, side: THREE.BackSide })); g.add(doorEdge);
  for (const y of [-0.22, 0.22]) { const hinge = new THREE.Mesh(new THREE.CylinderGeometry(0.026, 0.026, 0.12, 12), bandM); hinge.position.set(Math.sin(-0.31) * (R + 0.03), y, Math.cos(-0.31) * (R + 0.03)); g.add(hinge); }
  const brass = std({ color: 0xb08a3c, metalness: 0.95, roughness: 0.3, envMap: env });
  const win = new THREE.Group(); win.position.set(0, 0.08, R + 0.012); g.add(win);
  win.add(lathe([[0.1, 0.0], [0.1, 0.03], [0.13, 0.04], [0.15, 0.02], [0.15, -0.02]], brass, 48).rotateX(Math.PI / 2));
  const pane = new THREE.Mesh(new THREE.CircleGeometry(0.101, 40), phys({ color: 0x5d7488, metalness: 0.2, roughness: 0.04, clearcoat: 1, envMap: env, envMapIntensity: 1.2, emissive: 0x6a4a20, emissiveIntensity: 0.7 })); pane.position.z = 0.012; win.add(pane);
  const handle = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.12, 4, 10), brass); handle.position.set(Math.sin(0.2) * (R + 0.035), -0.22, Math.cos(0.2) * (R + 0.035)); g.add(handle);
  g.rotation.z = -0.45;
  return g;
}

// ---------------------------------------------------------------- 5 · Verne's projectile (1865)
// After Henri de Montaut's engravings for the novel: a tall, smooth aluminium bullet with a long rounded nose and
// a thick flat base. Verne gives it four thick lenticular scuttles (two in the wall, one at the top, one in the base)
// and braking rockets set into the base plate (in the sequel).
function verne() {
  const g = new THREE.Group(), env = environment();
  const brushT = brushed(512, 512, true); brushT.wrapS = brushT.wrapT = THREE.RepeatWrapping;
  const al = std({ color: 0xd2d6db, metalness: 0.85, roughness: 0.3, roughnessMap: brushT, envMap: env, envMapIntensity: 1.0 });
  const R = 0.75, B = -1.0, J = 0.05, H = 1.95; // radius, base, top of the cylinder, nose length
  const prof: [number, number][] = [[0, J + H]]; for (let k = 1; k <= 40; k++) { const t = 1 - k / 40; prof.push([R * Math.pow(1 - Math.pow(t, 2.1), 0.6), J + t * H]); }
  prof.push([R, B + 0.06], [R - 0.012, B + 0.015], [R - 0.04, B], [0, B]);
  g.add(lathe(prof, al, 128));
  const brass = std({ color: 0xb58d3f, metalness: 0.95, roughness: 0.28, envMap: env });
  const dark = std({ color: 0x3a3e44, metalness: 0.7, roughness: 0.45, envMap: env });
  const seam = lathe([[R + 0.004, J - 0.008], [R + 0.004, J + 0.008]], dark, 128); g.add(seam); // the joint between skirt and nose
  // a scuttle: a brass frame set into the wall and a thick lens, lit warm from inside
  const glassM = phys({ color: 0xffe2a8, emissive: 0xffa94a, emissiveIntensity: 0.9, roughness: 0.04, clearcoat: 1 });
  const scuttle = (pos: THREE.Vector3, n: THREE.Vector3, s = 1) => {
    const q = new THREE.Group(); q.position.copy(pos); q.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), n); q.scale.setScalar(s); g.add(q);
    q.add(lathe([[0.115, -0.05], [0.115, 0.03], [0.14, 0.04], [0.17, 0.025], [0.175, -0.05]], brass, 48));
    const lens = new THREE.Mesh(new THREE.SphereGeometry(0.2, 32, 12, 0, Math.PI * 2, 0, Math.asin(0.116 / 0.2)), glassM); lens.position.y = 0.045 - 0.2; q.add(lens);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4, bolt = new THREE.Mesh(new THREE.SphereGeometry(0.012, 8, 6), brass); bolt.position.set(Math.sin(a) * 0.155, 0.035, Math.cos(a) * 0.155); q.add(bolt); }
  };
  for (const a of [0.5, 0.5 + Math.PI]) { const n = new THREE.Vector3(Math.sin(a), 0, Math.cos(a)); scuttle(n.clone().multiplyScalar(R - 0.005).setY(-0.42), n); }
  scuttle(new THREE.Vector3(0, J + H - 0.012, 0), new THREE.Vector3(0, 1, 0), 0.55); // the top one, at the tip
  scuttle(new THREE.Vector3(0, B + 0.005, 0), new THREE.Vector3(0, -1, 0), 0.9); // the bottom one
  // braking rockets: six bores in the base plate, each with a dark mouth and a brass collar (flush, not hanging)
  for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3 + 0.3, x = Math.sin(a) * 0.5, z = Math.cos(a) * 0.5;
    const col = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.012, 8, 28), brass); col.rotation.x = Math.PI / 2; col.position.set(x, B - 0.004, z); g.add(col);
    const mouth = new THREE.Mesh(new THREE.CircleGeometry(0.052, 24), std({ color: 0x0a0a0b, roughness: 0.9 })); mouth.rotation.x = Math.PI / 2; mouth.position.set(x, B - 0.003, z); g.add(mouth); }
  g.rotation.z = 0.35;
  return g;
}

// ---------------------------------------------------------------- 6 · the Martian cylinder (1898)
function cylinder() {
  const g = new THREE.Group(), env = environment();
  // "a thick scaly dun-coloured incrustation": scaly crust in colour, bump and roughness
  const scales = (bump: boolean) => tex(1024, 512, (c) => {
    c.fillStyle = bump ? '#808080' : '#76664f'; c.fillRect(0, 0, 1024, 512);
    for (let i = 0; i < 2600; i++) { const x = rnd() * 1024, y = rnd() * 512, r = 6 + rnd() * 18;
      if (bump) { const gr = c.createRadialGradient(x, y - r * 0.3, 1, x, y, r); gr.addColorStop(0, '#d0d0d0'); gr.addColorStop(1, '#3a3a3a'); c.fillStyle = gr; }
      else { const v = 0.82 + rnd() * 0.3; c.fillStyle = `rgba(${Math.round(126 * v)},${Math.round(110 * v)},${Math.round(86 * v)},0.55)`; } // an even dun; the scales show mostly in relief
      c.beginPath(); c.ellipse(x, y, r, r * 0.65, rnd() * 3, 0, Math.PI * 2); c.fill(); }
    if (!bump) { c.strokeStyle = 'rgba(40,30,20,0.35)'; c.lineWidth = 1.2; for (let i = 0; i < 90; i++) { c.beginPath(); let x = rnd() * 1024, y = rnd() * 512; c.moveTo(x, y); for (let k = 0; k < 6; k++) { x += (rnd() - 0.5) * 40; y += (rnd() - 0.5) * 40; c.lineTo(x, y); } c.stroke(); } }
  }, !bump);
  const colT = scales(false), bumpT = scales(true); colT.wrapS = bumpT.wrapS = THREE.RepeatWrapping; colT.repeat.set(2, 1); bumpT.repeat.set(2, 1);
  const crust = std({ map: colT, bumpMap: bumpT, bumpScale: 5, roughness: 0.92, metalness: 0.05 });
  const body = new THREE.Mesh(new THREE.CylinderGeometry(1.35, 1.35, 3.4, 128, 12, true), crust); body.rotation.z = Math.PI / 2; g.add(body);
  const endM = crust;
  const endCap = new THREE.Mesh(new THREE.CircleGeometry(1.35, 96), endM); endCap.position.x = -1.7; endCap.rotation.y = -Math.PI / 2; g.add(endCap);
  // the lid, unscrewing: a gap with a thread of bright metal, the rim glowing dull orange with the heat of the fall
  const bright = std({ color: 0xd7dbe0, metalness: 1, roughness: 0.15, envMap: env, envMapIntensity: 1.4 });
  const pts: THREE.Vector3[] = []; for (let k = 0; k <= 240; k++) { const a = k / 240 * Math.PI * 2 * 3; pts.push(new THREE.Vector3(1.7 + k / 240 * 0.16, Math.sin(a) * 1.3, Math.cos(a) * 1.3)); }
  g.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 480, 0.035, 8, false), bright));
  const core = new THREE.Mesh(new THREE.CylinderGeometry(1.28, 1.28, 0.2, 96), bright); core.rotation.z = Math.PI / 2; core.position.x = 1.78; g.add(core);
  const heat = std({ color: 0x3a1a08, emissive: 0xff6a1a, emissiveIntensity: 1.1, roughness: 0.6 });
  const glowRing = new THREE.Mesh(new THREE.TorusGeometry(1.33, 0.03, 10, 96), heat); glowRing.rotation.y = Math.PI / 2; glowRing.position.x = 1.71; g.add(glowRing);
  const lid = new THREE.Group(); lid.position.x = 1.98; lid.rotation.x = 0.35; g.add(lid);
  const lidBody = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.36, 0.22, 96), crust); lidBody.rotation.z = Math.PI / 2; lid.add(lidBody);
  const lidFace = new THREE.Mesh(new THREE.CircleGeometry(1.36, 96), endM); lidFace.position.x = 0.111; lidFace.rotation.y = Math.PI / 2; lid.add(lidFace);
  const lidRim = new THREE.Mesh(new THREE.TorusGeometry(1.36, 0.035, 8, 96), bright); lidRim.rotation.y = Math.PI / 2; lidRim.position.x = -0.11; lid.add(lidRim);
  const lidHeat = new THREE.Mesh(new THREE.TorusGeometry(1.34, 0.022, 8, 96), heat); lidHeat.rotation.y = Math.PI / 2; lidHeat.position.x = -0.125; lid.add(lidHeat);
  g.scale.setScalar(0.72);
  return g;
}

// ---------------------------------------------------------------- NASA's own spacecraft models (NASA 3D Resources, free to use)
const nasaCache: Record<string, Promise<THREE.Object3D>> = {};
let _gltf: GLTFLoader | null = null;
function loader() { if (_gltf) return _gltf; const draco = new DRACOLoader(); draco.setDecoderPath(`${import.meta.env.BASE_URL}draco/`); _gltf = new GLTFLoader(); _gltf.setDRACOLoader(draco); return _gltf; } // the NASA files are Draco-compressed; decoder served locally
function nasaModel(file: string) {
  return (nasaCache[file] ||= new Promise((ok, fail) => loader().load(`${import.meta.env.BASE_URL}models/${file}`, (gl) => {
    const env = environment();
    gl.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined; if (m && m.isMeshStandardMaterial) { m.envMap = env; m.envMapIntensity = 0.8; } });
    ok(gl.scene);
  }, undefined, fail)));
}
/** Add a NASA spacecraft behind an artifact, once loaded: sized by its longest side (excluding nothing), centred at `at`. */
function withCraft(g: THREE.Group, file: string, size: number, at: THREE.Vector3, rot: THREE.Euler) {
  const holder = new THREE.Group(); holder.position.copy(at); holder.rotation.copy(rot); holder.userData.noFit = true; g.add(holder);
  setTimeout(() => nasaModel(file).then((src) => {
    const m = src.clone(true), box = new THREE.Box3().setFromObject(m), c = box.getCenter(new THREE.Vector3()), dim = box.getSize(new THREE.Vector3());
    const k = size / Math.max(dim.x, dim.y, dim.z); m.scale.multiplyScalar(k); m.position.copy(c).multiplyScalar(-k);
    m.traverse((o) => { o.userData.noFit = true; const me = o as THREE.Mesh; if (me.isMesh && g.userData.solid) { me.renderOrder = 53; for (const mt of Array.isArray(me.material) ? me.material : [me.material]) { mt.transparent = true; mt.depthWrite = true; } } });
    holder.add(m);
  }).catch((e) => { console.warn("NASA model failed", file, e); }), 0);
}

export function discoveryModel(kind: string): THREE.Object3D | null {
  switch (kind) {
    case 'roadster': return roadster();
    case 'plaque': return plaque();
    case 'record': return record();
    case 'melies': return melies();
    case 'verne': return verne();
    case 'cylinder': return cylinder();
  }
  return null;
}
