// The far reaches (3D space): what lies past the last measured star.
//  · beyond the catalogue, a statistically accurate field of the Milky Way's unmeasured stars (by spectral type)
//    streams past you, so space never empties out (and the card says honestly that it is statistical)
//  · the edge of the map: a quiet card, a golden beacon on the Sun, one pinch home
//  · six discoveries for those who keep going: real objects humanity sent out, and public-domain classics of space fiction
//  · fast travel: every discovered place becomes a waypoint you can glide back to
import * as THREE from 'three';
import { environment } from './craft.js';
import { discoveryModel } from './discoveries.js';

export const lyFromMap = (m: number) => Math.pow(Math.max(m, 0) / 1.2, 1 / 0.62); // inverse of sky.trueDepth (metres in the 3D map → light-years)

export type EggInfo = { kicker: string; title: string; sub: string; stats: [string, string][]; story: string; facts: string[]; foot: string; model: string };
export const EGGS: EggInfo[] = [
  { kicker: 'Home', title: 'The Sun', sub: 'Our star · where every journey here begins', model: 'sun',
    stats: [['Type', 'G2V yellow dwarf'], ['Age', '4.6 billion years'], ['Its light to Earth', '8.3 minutes'], ['Around the galaxy', 'once every 230 million years']],
    story: 'Every star on this map was measured from a planet circling this one.', facts: ['Look at it and pinch and hold to fly home.'], foot: 'Fast travel · pinch and hold on any beacon to glide there.' },
  { kicker: 'Discovery · real', title: 'Starman’s Roadster', sub: 'A red sports car with a mannequin at the wheel, orbiting the Sun since 2018', model: 'roadster',
    stats: [['Launched', '6 Feb 2018 · Falcon Heavy'], ['Orbit', '0.99 – 1.66 AU · ~557 days'], ['Driver', '“Starman”, in a SpaceX suit'], ['On the dashboard', '“DON’T PANIC!”']],
    story: 'The test payload of the first Falcon Heavy, sent past Mars’ orbit with Bowie on the stereo. It is still out there, circling the Sun.', facts: ['It crossed Mars’ orbit in late 2018.', 'Its real orbit is far inside this map: it is placed out here as a discovery.'], foot: 'Real object · position here is symbolic, not its true orbit.' },
  { kicker: 'Discovery · real', title: 'The Pioneer plaque', sub: 'Humanity’s first message to whoever finds it', model: 'plaque',
    stats: [['Carried by', 'Pioneer 10 (1972) and 11 (1973)'], ['Made of', 'gold-anodised aluminium'], ['Size', '229 × 152 mm'], ['Designed by', 'Carl Sagan, Frank Drake, Linda Salzman Sagan']],
    story: 'It shows two people, our solar system, and a map of fourteen pulsars that points to the Sun from anywhere in the galaxy.', facts: ['The hydrogen atom at top left sets the unit of length and time for everything else.', 'Pioneer 10 is drifting toward Aldebaran; it will pass it in about two million years.'], foot: 'Real object · bolted to Pioneer 10 and 11, both now silent. Spacecraft model: NASA 3D Resources.' },
  { kicker: 'Discovery · real', title: 'The Golden Record', sub: 'Sounds and images of Earth, aboard both Voyagers since 1977', model: 'record',
    stats: [['Carried by', 'Voyager 1 and 2'], ['On it', '115 images · greetings in 55 languages'], ['Music', 'from Bach to Chuck Berry'], ['Left the Sun’s bubble', '2012 and 2018']],
    story: 'A gold-plated copper record with a stylus and instructions on the cover, written in the language of physics, so whoever finds it can play it.', facts: ['A trace of uranium-238 on the cover works as a clock: it tells a finder how long ago it was made.', 'It also carries whale song, a kiss, and a baby’s first cry.'], foot: 'Real object · on Voyager 1 and 2. Spacecraft model: NASA 3D Resources. Don’t panic, and bring a towel. (42)' },
  { kicker: 'Discovery · fiction, 1902', title: 'Méliès’ moon rocket', sub: 'From A Trip to the Moon, the first science-fiction film', model: 'melies',
    stats: [['Film', 'Le Voyage dans la Lune · 1902'], ['By', 'Georges Méliès'], ['Launch', 'fired from a giant cannon'], ['Landing', 'in the eye of the Man in the Moon']],
    story: 'Six astronomers squeeze into a riveted bullet and are shot at the Moon. Méliès was a stage magician, and it shows: every effect is a trick of the camera.', facts: ['It drew on Jules Verne and H. G. Wells, both waiting further out.', 'The film is in the public domain.'], foot: 'Fiction · public domain.' },
  { kicker: 'Discovery · fiction, 1865', title: 'Verne’s projectile', sub: 'From the Earth to the Moon, by Jules Verne', model: 'verne',
    stats: [['Novel', '1865 · sequel 1870'], ['Launched from', 'a cannon dug into Florida'], ['Crew', 'three men, two dogs'], ['Speed Verne chose', '≈ 11 km/s · escape velocity']],
    story: 'An aluminium shell, fired from Florida with three men aboard, circling the Moon and splashing down in the Pacific: a century later, Apollo 8 did exactly that.', facts: ['Verne worked out a launch speed close to the real escape velocity.', 'The novels are in the public domain.'], foot: 'Fiction · public domain.' },
  { kicker: 'Discovery · fiction, 1898', title: 'The Martian cylinder', sub: 'From The War of the Worlds, by H. G. Wells', model: 'cylinder',
    stats: [['Novel', '1898'], ['Lands on', 'Horsell Common, near Woking'], ['Opens', 'its lid slowly unscrews'], ['Undone by', 'Earth’s bacteria']],
    story: 'The first of the cylinders, still hot from its fall, its lid unscrewing. The invaders who conquered everything were beaten by the smallest life on Earth.', facts: ['Orson Welles’ 1938 radio version convinced some listeners it was real.', 'The novel is in the public domain.'], foot: 'Fiction · public domain.' },
];

// ---------------------------------------------------------------- textures (engravings)
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')!); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
function plaqueTex() {
  return canvasTex(1200, 800, (g) => {
    const gr = g.createLinearGradient(0, 0, 1200, 800); gr.addColorStop(0, '#e3bd68'); gr.addColorStop(0.5, '#c99a3e'); gr.addColorStop(1, '#e8c77a'); g.fillStyle = gr; g.fillRect(0, 0, 1200, 800);
    g.strokeStyle = 'rgba(70,45,10,0.85)'; g.lineWidth = 3; g.lineCap = 'round';
    // hydrogen hyperfine transition (top left)
    for (const x of [90, 190]) { g.beginPath(); g.arc(x, 110, 36, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.arc(x, 110, 5, 0, Math.PI * 2); g.stroke(); }
    g.beginPath(); g.moveTo(126, 110); g.lineTo(154, 110); g.stroke(); g.beginPath(); g.moveTo(140, 160); g.lineTo(140, 176); g.stroke();
    // pulsar map: 14 lines from the Sun, binary tick marks along each
    const cx = 330, cy = 360;
    for (let i = 0; i < 14; i++) { const a = (i / 14) * Math.PI * 2 + 0.3 * Math.sin(i * 7.1), L = 120 + 170 * Math.abs(Math.sin(i * 2.3 + 1)); g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * L, cy + Math.sin(a) * L); g.stroke();
      for (let k = 0; k < 10; k++) if (Math.sin(i * 13 + k * 3.7) > 0) { const d = 40 + k * 9; const px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d; g.beginPath(); g.moveTo(px - Math.sin(a) * 5, py + Math.cos(a) * 5); g.lineTo(px + Math.sin(a) * 5, py - Math.cos(a) * 5); g.stroke(); } }
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + 380, cy + 20); g.stroke(); // to the galactic centre
    // two people (simple outlines, after the plaque), spacecraft silhouette behind
    const person = (x: number, h: number, wave: boolean) => { g.beginPath(); g.arc(x, 330 - h * 0.43, h * 0.07, 0, Math.PI * 2); g.stroke(); g.beginPath(); g.moveTo(x, 330 - h * 0.36); g.lineTo(x, 330 - h * 0.05); g.moveTo(x, 330 - h * 0.05); g.lineTo(x - h * 0.06, 330 + h * 0.4); g.moveTo(x, 330 - h * 0.05); g.lineTo(x + h * 0.06, 330 + h * 0.4); g.moveTo(x, 330 - h * 0.3); g.lineTo(x - h * 0.13, 330 - h * 0.02); g.moveTo(x, 330 - h * 0.3); if (wave) { g.lineTo(x + h * 0.14, 330 - h * 0.42); g.lineTo(x + h * 0.17, 330 - h * 0.56); } else g.lineTo(x + h * 0.13, 330 - h * 0.02); g.stroke(); };
    g.globalAlpha = 0.45; g.beginPath(); g.arc(940, 260, 170, Math.PI * 1.05, Math.PI * 1.95); g.stroke(); g.strokeRect(915, 240, 50, 40); g.globalAlpha = 1;
    person(870, 420, true); person(1010, 390, false);
    // the solar system along the bottom, the craft's path leaving the third planet
    const xs = [120, 210, 260, 310, 360, 470, 600, 720, 820, 900], rs = [40, 4, 6, 6, 5, 22, 18, 11, 11, 3];
    xs.forEach((x, i) => { g.beginPath(); g.arc(x, 720, rs[i], 0, Math.PI * 2); g.stroke(); });
    g.beginPath(); g.moveTo(310, 720); g.quadraticCurveTo(420, 650, 600, 690); g.quadraticCurveTo(900, 760, 1150, 660); g.stroke();
    g.beginPath(); g.moveTo(1150, 660); g.lineTo(1130, 652); g.lineTo(1136, 672); g.closePath(); g.stroke();
  });
}
function recordTex() {
  return canvasTex(1024, 1024, (g) => {
    const gr = g.createRadialGradient(512, 512, 40, 512, 512, 512); gr.addColorStop(0, '#f2d58c'); gr.addColorStop(0.6, '#c9a14a'); gr.addColorStop(1, '#9c7426'); g.fillStyle = gr; g.beginPath(); g.arc(512, 512, 512, 0, Math.PI * 2); g.fill();
    for (let r = 200; r < 500; r += 3) { g.strokeStyle = `rgba(80,55,15,${0.12 + 0.12 * Math.sin(r * 0.37)})`; g.lineWidth = 1.2; g.beginPath(); g.arc(512, 512, r, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = '#e8cf8f'; g.beginPath(); g.arc(512, 512, 190, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'rgba(70,45,10,0.9)'; g.textAlign = 'center'; g.font = '600 34px Georgia, serif'; g.fillText('THE SOUNDS OF EARTH', 512, 430);
    g.font = '400 26px Georgia, serif'; g.fillText('UNITED STATES OF AMERICA', 512, 600); g.fillText('PLANET EARTH', 512, 636);
    g.beginPath(); g.arc(512, 512, 14, 0, Math.PI * 2); g.fillStyle = '#3a2a10'; g.fill();
  });
}

// ---------------------------------------------------------------- models (lit by the distant Sun)
function std(o: THREE.MeshStandardMaterialParameters) { return new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2, ...o }); }
function lathe(pts: [number, number][], mat: THREE.Material, seg = 48) { if (pts[0][1] > pts[pts.length - 1][1]) pts = [...pts].reverse(); return new THREE.Mesh(new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg), mat); }
export function eggModel(kind: string): THREE.Object3D {
  const detailed = discoveryModel(kind); // the six discoveries: detailed models (discoveries.ts)
  if (detailed) { const w = new THREE.Group(); w.add(detailed); return w; }
  const g = new THREE.Group();
  if (kind === 'sun') {
    g.add(new THREE.Mesh(new THREE.SphereGeometry(0.5, 48, 24), new THREE.MeshBasicMaterial({ color: 0xffd38a })));
  } else if (kind === 'roadster') {
    // a 2008 Tesla Roadster, cherry red, roof off: rounded body with wheel arches, low nose, open cockpit, Starman driving
    const paint = new THREE.MeshPhysicalMaterial({ color: 0xa50f1b, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 });
    const side = new THREE.Shape();
    side.moveTo(-1.95, 0.28);
    side.lineTo(-1.62, 0.28); side.absarc(-1.25, 0.3, 0.37, Math.PI, 0, true);           // rear wheel arch
    side.lineTo(0.95, 0.28); side.absarc(1.32, 0.3, 0.37, Math.PI, 0, true);             // front wheel arch
    side.lineTo(1.9, 0.28); side.quadraticCurveTo(2.02, 0.36, 1.98, 0.5);                 // nose
    side.quadraticCurveTo(1.7, 0.66, 1.05, 0.74);                                          // bonnet
    side.lineTo(0.55, 0.8); side.lineTo(0.42, 0.84);                                       // scuttle, windscreen base
    side.quadraticCurveTo(0.0, 0.7, -0.75, 0.72);                                          // open cockpit
    side.lineTo(-0.95, 0.86); side.quadraticCurveTo(-1.6, 0.88, -1.9, 0.78);               // rear deck
    side.quadraticCurveTo(-2.02, 0.6, -1.95, 0.28);                                        // tail
    const body = new THREE.Mesh(new THREE.ExtrudeGeometry(side, { depth: 1.5, bevelEnabled: true, bevelSize: 0.16, bevelThickness: 0.16, bevelSegments: 10, curveSegments: 40 }), paint);
    body.position.z = -0.75; g.add(body);
    const black = std({ color: 0x0c0d0f, roughness: 0.6 }), tyre = std({ color: 0x141517, roughness: 0.92 }), rim = std({ color: 0xb8bec6, metalness: 0.95, roughness: 0.2 });
    for (const [x, z] of [[-1.25, 0.86], [1.32, 0.86], [-1.25, -0.86], [1.32, -0.86]]) {
      const w = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.1, 18, 40), tyre); w.position.set(x, 0.3, z); g.add(w);
      const r = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.06, 32), rim); r.rotation.x = Math.PI / 2; r.position.set(x, 0.3, z + Math.sign(z) * 0.04); g.add(r);
      for (let k = 0; k < 5; k++) { const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.17, 0.02), black); sp.position.set(x, 0.3, z + Math.sign(z) * 0.075); sp.rotation.z = k * Math.PI * 2 / 5; g.add(sp); }
    }
    // windscreen with its frame, mirrors, lights
    const glass = new THREE.MeshPhysicalMaterial({ color: 0x8fb4cc, transparent: true, opacity: 0.32, roughness: 0.02, metalness: 0, clearcoat: 1, side: THREE.DoubleSide });
    const ws = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.42), glass); ws.position.set(0.3, 1.0, 0); ws.rotation.set(0, Math.PI / 2, 0.62); g.add(ws);
    const frame = new THREE.Mesh(new THREE.TorusGeometry(0.01, 0.018, 6, 4), black); frame.visible = false; g.add(frame);
    for (const z of [-0.76, 0.76]) { const post = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.46, 8), black); post.position.set(0.3, 1.0, z); post.rotation.z = 0.62; g.add(post);
      const mir = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.07, 0.04), paint); mir.position.set(0.5, 0.92, z * 1.18); g.add(mir); }
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.52, 8), black); top.rotation.x = Math.PI / 2; top.position.set(0.17, 1.19, 0); g.add(top);
    const lampMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff2d0, emissiveIntensity: 1.2 }), tail = new THREE.MeshStandardMaterial({ color: 0xff2a1a, emissive: 0xff2010, emissiveIntensity: 1.4 });
    for (const z of [-0.6, 0.6]) { const h = new THREE.Mesh(new THREE.SphereGeometry(0.09, 16, 8), lampMat); h.scale.set(1.4, 0.6, 1); h.position.set(1.86, 0.55, z); g.add(h);
      const t2 = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.28), tail); t2.position.set(-2.06, 0.66, z); g.add(t2); }
    // cockpit: seats, wheel, and Starman (white suit, black-visored helmet, arm resting on the door)
    const seat = std({ color: 0x1b1b1d, roughness: 0.8 });
    for (const z of [-0.36, 0.36]) { const sb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.55, 0.5), seat); sb.position.set(-0.45, 0.98, z); sb.rotation.z = 0.18; g.add(sb); }
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.025, 8, 32), black); wheel.position.set(0.12, 1.0, 0.36); wheel.rotation.set(0, Math.PI / 2, 0.5); g.add(wheel);
    const suit = new THREE.MeshPhysicalMaterial({ color: 0xf1f2f4, roughness: 0.55, sheen: 0.6, sheenColor: new THREE.Color(0xdfe6f0) });
    const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.19, 0.38, 10, 20), suit); torso.position.set(-0.28, 1.2, 0.36); torso.rotation.z = 0.28; g.add(torso);
    const helm = new THREE.Mesh(new THREE.SphereGeometry(0.17, 40, 20), suit); helm.position.set(-0.18, 1.58, 0.36); g.add(helm);
    const visor = new THREE.Mesh(new THREE.SphereGeometry(0.155, 40, 20, -0.95, 1.9, 0.75, 1.25), new THREE.MeshPhysicalMaterial({ color: 0x050608, metalness: 1, roughness: 0.04, clearcoat: 1 }));
    visor.position.set(-0.13, 1.59, 0.36); visor.rotation.y = Math.PI / 2; g.add(visor);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.26, 6, 12), suit); upper.position.set(-0.2, 1.12, 0.66); upper.rotation.set(0.9, 0, -0.4); g.add(upper);
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.055, 0.26, 6, 12), suit); fore.position.set(0.0, 0.98, 0.82); fore.rotation.set(0, 0, -1.45); g.add(fore);
    const arm2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.06, 0.34, 6, 12), suit); arm2.position.set(-0.02, 1.08, 0.3); arm2.rotation.set(0, 0, -1.05); g.add(arm2);
    g.scale.setScalar(0.55);
  } else if (kind === 'plaque') {
    const t = plaqueTex(), mat = std({ map: t, metalness: 0.4, roughness: 0.36, color: 0xffffff, emissive: 0xffffff, emissiveMap: t, emissiveIntensity: 0.35 });
    const p = new THREE.Mesh(new THREE.BoxGeometry(2.29, 1.52, 0.03), [std({ color: 0xb08a3a, metalness: 0.9, roughness: 0.35 }), std({ color: 0xb08a3a, metalness: 0.9 }), std({ color: 0xb08a3a, metalness: 0.9 }), std({ color: 0xb08a3a, metalness: 0.9 }), mat, std({ color: 0xa58032, metalness: 0.9 })]);
    g.add(p);
  } else if (kind === 'record') {
    const t = recordTex(), face = std({ map: t, metalness: 0.55, roughness: 0.32, color: 0xffffff, emissive: 0x2a1c06, emissiveIntensity: 0.6 });
    const disc = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.2, 0.03, 96), [std({ color: 0xb8913f, metalness: 0.95, roughness: 0.3 }), face, face]); disc.rotation.x = Math.PI / 2; g.add(disc);
  } else if (kind === 'melies') {
    // a riveted bullet with a pointed nose and a porthole (after the 1902 film)
    const metal = std({ color: 0xa9adb3, metalness: 0.75, roughness: 0.35 });
    const b = lathe([[0, 2.2], [0.25, 2.0], [0.55, 1.5], [0.72, 0.9], [0.78, 0.3], [0.78, -1.0], [0.7, -1.1], [0, -1.1]], metal, 56); g.add(b);
    for (const y of [-0.8, -0.2, 0.4, 1.0]) { const r = new THREE.Mesh(new THREE.TorusGeometry(y > 0.8 ? 0.72 : 0.785, 0.025, 8, 64), std({ color: 0x6d7076, metalness: 0.8 })); r.rotation.x = Math.PI / 2; r.position.y = y; g.add(r); }
    const port = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.045, 10, 32), std({ color: 0x8a6a2c, metalness: 0.9, roughness: 0.3 })); port.position.set(0, -0.3, 0.78); g.add(port);
    const pg = new THREE.Mesh(new THREE.CircleGeometry(0.19, 32), new THREE.MeshPhysicalMaterial({ color: 0x1a2a3a, metalness: 0.2, roughness: 0.05, clearcoat: 1 })); pg.position.set(0, -0.3, 0.79); g.add(pg);
    g.rotation.z = -0.5;
  } else if (kind === 'verne') {
    // the aluminium shell: cylinder with a conical head, four glazed scuttles, a flat base
    const al = std({ color: 0xc9ced4, metalness: 0.85, roughness: 0.22 });
    g.add(lathe([[0, 1.9], [0.15, 1.82], [0.6, 1.0], [0.75, 0.6], [0.75, -0.9], [0.72, -1.0], [0, -1.0]], al, 64));
    for (let k = 0; k < 4; k++) { const a = k * Math.PI / 2; const sc = new THREE.Mesh(new THREE.CircleGeometry(0.16, 24), new THREE.MeshPhysicalMaterial({ color: 0xffe6a8, emissive: 0xffb860, emissiveIntensity: 0.6, roughness: 0.1 })); sc.position.set(Math.sin(a) * 0.752, 0.15, Math.cos(a) * 0.752); sc.rotation.y = a; g.add(sc); }
    for (let k = 0; k < 6; k++) { const a = k * Math.PI / 3; const n = lathe([[0.06, 0], [0.11, -0.22], [0, -0.22]], std({ color: 0x3a3d42, metalness: 0.7 }), 16); n.position.set(Math.sin(a) * 0.5, -1.0, Math.cos(a) * 0.5); g.add(n); }
    g.rotation.z = 0.35;
  } else if (kind === 'cylinder') {
    // charred, still-hot cylinder; the lid partly unscrewed, a thin glowing seam
    const char = std({ color: 0x3b3530, metalness: 0.6, roughness: 0.85 });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.4, 1.4, 3.6, 64, 1, false), char); body.rotation.z = Math.PI / 2; g.add(body);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(1.36, 1.36, 0.25, 64), std({ color: 0x5a524a, metalness: 0.7, roughness: 0.6 })); lid.rotation.z = Math.PI / 2; lid.position.x = 1.95; g.add(lid);
    const seam = new THREE.Mesh(new THREE.TorusGeometry(1.37, 0.04, 8, 64), new THREE.MeshBasicMaterial({ color: 0x9dff9a })); seam.rotation.y = Math.PI / 2; seam.position.x = 1.81; g.add(seam);
    for (let k = 0; k < 9; k++) { const ring = new THREE.Mesh(new THREE.TorusGeometry(1.41, 0.025, 6, 64), std({ color: 0x2a2622, roughness: 0.9 })); ring.rotation.y = Math.PI / 2; ring.position.x = -1.6 + k * 0.4; g.add(ring); }
    // the heat of the fall: the lid faintly glowing at its rim (emissive, so it looks the same at any scale)
    (lid.material as THREE.MeshStandardMaterial).emissive = new THREE.Color(0x2a3a1a); (lid.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6;
    g.scale.setScalar(0.75);
  }
  // metal needs something to reflect: the same studio environment as the spacecraft models
  const env = environment();
  g.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined; for (const x of Array.isArray(m) ? m : m ? [m] : []) if ((x as THREE.MeshStandardMaterial).isMeshStandardMaterial) { (x as THREE.MeshStandardMaterial).envMap = env; (x as THREE.MeshStandardMaterial).envMapIntensity = (x as THREE.MeshPhysicalMaterial).clearcoat ? 0.55 : 1.3; } });
  return g;
}

// ---------------------------------------------------------------- the unmeasured stars (statistical), streaming past
const fieldVert = /* glsl */ `attribute vec3 aCol; attribute float aB; uniform vec3 uHead; uniform float uI, uPx, uSize; varying vec3 vC; varying float vA;
  void main(){
    vec3 rel = mod(position - uHead + uSize * 0.5, uSize) - uSize * 0.5;      // an endless field: wraps around you
    vec4 mv = modelViewMatrix * vec4(uHead + rel, 1.0); float d = length(rel);
    vA = uI * aB * (1.0 - smoothstep(uSize * 0.32, uSize * 0.5, d)) * smoothstep(0.5, 3.0, d); vC = aCol;
    gl_PointSize = clamp((1.2 + 2.6 * aB) * uPx * 14.0 / max(d, 1.0), 1.0, 8.0) * (0.8 + 0.2 * uPx);
    gl_Position = projectionMatrix * mv; }`;
const fieldFrag = /* glsl */ `varying vec3 vC; varying float vA; void main(){ float r = length(gl_PointCoord - 0.5) * 2.0; float a = exp(-r * r * 4.0) * vA; if (a < 0.004) discard; gl_FragColor = vec4(vC * a, 1.0); }`;
function unmeasuredStars(count: number) {
  // by number, the Milky Way's stars are mostly red dwarfs (Harvard classes; main-sequence fractions)
  const classes: [number, number[], number][] = [[0.7645, [1.0, 0.62, 0.42], 0.25], [0.121, [1.0, 0.82, 0.62], 0.45], [0.076, [1.0, 0.95, 0.85], 0.6], [0.03, [0.98, 0.98, 1.0], 0.75], [0.006, [0.82, 0.88, 1.0], 0.9], [0.0013, [0.68, 0.78, 1.0], 1.0], [0.0002, [0.6, 0.72, 1.0], 1.0]];
  const pos = new Float32Array(count * 3), col = new Float32Array(count * 3), br = new Float32Array(count), S = 140;
  for (let i = 0; i < count; i++) {
    pos.set([(Math.random() - 0.5) * S, (Math.random() - 0.5) * S, (Math.random() - 0.5) * S], i * 3);
    let u = Math.random(), k = 0; while (k < classes.length - 1 && u > classes[k][0]) { u -= classes[k][0]; k++; }
    col.set(classes[k][1], i * 3); br[i] = classes[k][2] * (0.6 + 0.4 * Math.random());
  }
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aCol', new THREE.BufferAttribute(col, 3)); geo.setAttribute('aB', new THREE.BufferAttribute(br, 1));
  const mat = new THREE.ShaderMaterial({ vertexShader: fieldVert, fragmentShader: fieldFrag, uniforms: { uHead: { value: new THREE.Vector3() }, uI: { value: 0 }, uPx: { value: 1 }, uSize: { value: S } }, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending });
  const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; pts.renderOrder = 2;
  return { pts, mat };
}

// ---------------------------------------------------------------- the voyage
function beaconTex(gold: boolean) { return canvasTex(128, 128, (g) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, gold ? 'rgba(255,230,170,1)' : 'rgba(200,240,255,1)'); r.addColorStop(0.15, gold ? 'rgba(255,190,90,0.6)' : 'rgba(140,220,255,0.55)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); g.strokeStyle = gold ? 'rgba(255,210,140,0.9)' : 'rgba(170,235,255,0.9)'; g.lineWidth = 3; g.beginPath(); g.arc(64, 64, 30, 0, Math.PI * 2); g.stroke(); }); }
function tagTex(text: string, sub: string) { return canvasTex(768, 128, (g) => { g.textAlign = 'center'; g.fillStyle = 'rgba(244,241,234,0.95)'; g.font = "italic 400 52px 'Instrument Serif', Georgia, serif"; g.fillText(text, 384, 62); g.fillStyle = 'rgba(255,181,71,0.9)'; g.font = "500 22px 'JetBrains Mono', monospace"; g.fillText(sub.toUpperCase(), 384, 108); }); }

export function voyage(sky: THREE.Object3D, measuredEdge: number) {
  // everything here lives in the star map's own frame (child of the sky), so it stays put as you fly through it
  const group = new THREE.Group(); group.name = 'voyage'; sky.add(group);
  const field = unmeasuredStars(7000); group.add(field.pts);
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.6), amb = new THREE.AmbientLight(0x8fa6c8, 0.35); group.add(sun, amb, sun.target); // the eggs are lit from home
  const items = EGGS.map((e, i) => {
    const holder = new THREE.Group(); group.add(holder);
    const model = i === 0 ? null : eggModel(e.model); if (model) { holder.add(model); model.traverse((o) => { o.userData.solidParent = true; }); (model.children[0] as THREE.Object3D | undefined)?.userData && ((model.children[0] as THREE.Object3D).userData.solid = true); }
    // solid objects in space: drawn after the sky's glowing layers (which skip depth), so nothing shows through them
    model?.traverse((o) => { const me = o as THREE.Mesh; if (!me.isMesh) return; me.renderOrder = 53; for (const m of Array.isArray(me.material) ? me.material : [me.material]) { m.transparent = true; m.depthWrite = true; } });
    const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: beaconTex(i === 0), transparent: true, depthTest: false, depthWrite: false, blending: THREE.AdditiveBlending })); beacon.renderOrder = 7; holder.add(beacon);
    const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: tagTex(e.title, i === 0 ? 'home' : 'discovery'), transparent: true, depthTest: false, depthWrite: false })); tag.renderOrder = 8; holder.add(tag);
    holder.visible = false;
    return { e, holder, model, beacon, tag, placed: i === 0, found: i === 0 };
  });
  const local = new THREE.Vector3(), tmp = new THREE.Vector3(), m4 = new THREE.Matrix4();
  // scattered through the space beyond the edge: random directions, 1.15–2.1× the measured radius from the Sun
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  items.forEach((it, i) => { if (i === 0) return;
    const z = rnd() * 2 - 1, a = rnd() * Math.PI * 2, s2 = Math.sqrt(1 - z * z), r = measuredEdge * (1.15 + 0.95 * rnd());
    it.holder.position.set(s2 * Math.cos(a) * r, s2 * Math.sin(a) * r, z * r); it.placed = true; });
  const chimed = new Set<number>();
  return {
    group, items,
    /** something undiscovered is close: the app plays a soft chime from its direction */
    onNear: null as ((o: THREE.Object3D) => void) | null,
    /** where you are, in light-years from the Sun (only meaningful in 3D space) */
    lyFromSun: 0,
    get far() { return this.lyFromSun > lyFromMap(measuredEdge); },
    /** place the six discoveries ahead of you along your path, once you first cross the edge */
    /** (kept for reference: discoveries used to be placed along your path; now they are scattered) */
    spawnAhead(head: THREE.Vector3, fwd: THREE.Vector3) {
      if (items.length) return;
      m4.copy(sky.matrixWorld).invert();
      const side = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0)).normalize(), up = new THREE.Vector3().crossVectors(side, fwd).normalize();
      items.forEach((it, i) => { if (i === 0) return;
        const d = 22 + (i - 1) * 26, off = (i % 2 ? 1 : -1) * (3 + (i % 3) * 1.5);
        it.holder.position.copy(head).addScaledVector(fwd, d).addScaledVector(side, off).addScaledVector(up, ((i * 37) % 5 - 2) * 1.2).applyMatrix4(m4);
        it.placed = true; });
    },
    update(head: THREE.Vector3, camera: THREE.Camera, t: number, unfold: number, level: number, px: number) {
      m4.copy(sky.matrixWorld).invert(); local.copy(head).applyMatrix4(m4);
      const toSun = local.length(); this.lyFromSun = unfold > 0.5 ? lyFromMap(toSun) : 0;
      const on = unfold > 0.5;
      group.visible = on;
      // the unmeasured stars fade in where the measured ones run out
      field.mat.uniforms.uHead.value.copy(local); field.mat.uniforms.uPx.value = px;
      field.mat.uniforms.uI.value = on ? THREE.MathUtils.smoothstep(toSun, measuredEdge * 0.65, measuredEdge * 1.05) * level : 0;
      sun.position.set(0, 0, 0); sun.target.position.copy(local); // light comes from home
      for (const [i, it] of items.entries()) {
        it.holder.visible = on && it.placed;
        if (!it.holder.visible) continue;
        const d = tmp.copy(it.holder.position).sub(local).length();
        if (i > 0 && d < 9) it.found = true;
        // beacons stay visible from anywhere (waypoints) once found; undiscovered ones glint only when near
        const vis = i === 0 ? THREE.MathUtils.smoothstep(toSun, measuredEdge * 0.5, measuredEdge * 0.9) : it.found ? 1 : Math.max(1 - THREE.MathUtils.smoothstep(d, 22, 38), 0.16 * (1 - THREE.MathUtils.smoothstep(d, 90, 130)) * (0.6 + 0.4 * Math.sin(t * 3.1 + i * 2))); // a faint twinkle from afar for the observant
        if (i > 0 && !it.found && d < 55 && !chimed.has(i)) { chimed.add(i); this.onNear?.(it.holder); } else if (d > 80) chimed.delete(i);
        // constant apparent size at any distance; up close the beacon steps aside for the object itself
        const near = i === 0 ? 1 : THREE.MathUtils.smoothstep(d, 5, 14), s = Math.max(0.08, d * 0.03);
        it.beacon.material.opacity = vis * near * (0.75 + 0.25 * Math.sin(t * 2 + i));
        it.beacon.scale.setScalar(s);
        it.tag.material.opacity = vis * (i === 0 || it.found ? 1 : THREE.MathUtils.smoothstep(30, 14, d)) * (0.35 + 0.65 * near);
        it.tag.scale.set(s * 4.2, s * 0.7, 1); it.tag.position.set(0, i === 0 ? s * 0.8 : Math.max(s * 0.8, 1.6), 0);
        if (it.model) { it.holder.lookAt(head); it.model.rotation.y = Math.PI * 0.5 + 0.6 + Math.sin(t * 0.18 + i) * 0.5; it.model.visible = d < 120; } // upright, facing you in three-quarter view
        it.beacon.quaternion.copy(camera.quaternion);
      }
    },
    budget(level: number) { field.pts.geometry.setDrawRange(0, [2500, 4500, 7000][level]); },
  };
}
export type Voyage = ReturnType<typeof voyage>;
