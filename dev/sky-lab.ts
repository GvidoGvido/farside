// Sky lab: Takram's physically based atmosphere + volumetric clouds over a test ground, in Farside's local frame
// (+X east, +Y up, -Z north). Query: ?lat&lon&t=ISO&cov=0..1&yaw=deg(0=N,90=E)&pitch=deg&q=low|medium|high
import * as THREE from 'three';
import { Effect, BlendFunction, EffectComposer, EffectPass, RenderPass, NormalPass, ToneMappingEffect, ToneMappingMode, SMAAEffect } from 'postprocessing';
import { TilesRenderer } from '3d-tiles-renderer';
import { GoogleCloudAuthPlugin, TilesFadePlugin, GLTFExtensionsPlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import * as Astro from 'astronomy-engine';
import { firebaseConfig } from '../src/firebase-config.js';
import {
  AerialPerspectiveEffect, PrecomputedTexturesGenerator, SkyMaterial, StarsGeometry, StarsMaterial, SunDirectionalLight, SkyLightProbe,
  getSunDirectionECEF, getMoonDirectionECEF, getECIToECEFRotationMatrix,
} from '@takram/three-atmosphere';
import { CloudsEffect, CLOUD_SHAPE_TEXTURE_SIZE, CLOUD_SHAPE_DETAIL_TEXTURE_SIZE } from '@takram/three-clouds';
import { Ellipsoid, Geodetic, STBNLoader, DataTextureLoader, ArrayBufferLoader, radians } from '@takram/three-geospatial';
import { parseUint8Array } from '@takram/three-geospatial';

const Q = new URLSearchParams(location.search);
const lat = +(Q.get('lat') ?? 56.9496), lon = +(Q.get('lon') ?? 24.1052);
const useTiles = Q.get('tiles') !== '0';
let date = new Date(Q.get('t') ?? Date.now());
const cov = +(Q.get('cov') ?? 0.45);
let yaw = +(Q.get('yaw') ?? 200) * Math.PI / 180, pitch = +(Q.get('pitch') ?? 8) * Math.PI / 180;
const quality = (Q.get('q') ?? 'high') as 'low' | 'medium' | 'high';

const renderer = new THREE.WebGLRenderer({ antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.setSize(innerWidth, innerHeight);
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 1, 1e6);
camera.position.set(0, 1.7, 0);

// local frame on the ellipsoid
const ecef = new Geodetic(radians(lon), radians(lat), 0).toECEF();
const east = new THREE.Vector3(), north = new THREE.Vector3(), up = new THREE.Vector3();
Ellipsoid.WGS84.getEastNorthUpVectors(ecef, east, north, up);
const worldToECEF = new THREE.Matrix4().makeBasis(east, up, north.clone().negate()).setPosition(ecef);

// sky
const sky = new SkyMaterial();
const skyMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sky);
skyMesh.frustumCulled = false; scene.add(skyMesh);
sky.worldToECEFMatrix.copy(worldToECEF);

// stars (ECI, rotated into world)
const stars = new StarsMaterial({ background: true } as never);
stars.worldToECEFMatrix.copy(worldToECEF);
let starPoints: THREE.Points | null = null;
new ArrayBufferLoader().loadAsync('/atmo/stars.bin').then((buf) => {
  starPoints = new THREE.Points(new StarsGeometry(buf), stars); starPoints.frustumCulled = false; scene.add(starPoints);
});

// lights for the ground (light-source lighting)
const sunLight = new SunDirectionalLight({ distance: 300 } as never);
sunLight.worldToECEFMatrix.copy(worldToECEF); scene.add(sunLight, sunLight.target);
const skyLight = new SkyLightProbe(); skyLight.worldToECEFMatrix.copy(worldToECEF); skyLight.position.set(0, 2, 0); scene.add(skyLight);
const moonLight = new THREE.DirectionalLight(0x9db4ff, 0); scene.add(moonLight, moonLight.target);

// test ground: rolling fields with field-boundary tones, gently rising hills far off
function groundMesh() {
  const rings = 160, segs = 512, g = new THREE.BufferGeometry(), pos: number[] = [], col: number[] = [], idx: number[] = [];
  const h = (x: number, z: number) => {
    const d = Math.hypot(x, z);
    const n = Math.sin(x * 0.00031 + 1.3) * Math.cos(z * 0.00027 - 0.4) + 0.5 * Math.sin(x * 0.0011 - z * 0.0008) + 0.25 * Math.sin((x + z) * 0.0031);
    return n * 22 * THREE.MathUtils.smoothstep(d, 300, 6000) - 0.0;
  };
  const c = new THREE.Color();
  for (let r = 0; r <= rings; r++) {
    const rad = r === 0 ? 0 : 2 * Math.pow(30000 / 2, r / rings);
    for (let s = 0; s < segs; s++) {
      const a = (s / segs) * Math.PI * 2, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
      pos.push(x, h(x, z), z);
      const fx = Math.floor(x / 180 + 0.5 * Math.sin(z / 400)), fz = Math.floor(z / 140 + 0.5 * Math.sin(x / 350));
      const k = Math.abs(Math.sin(fx * 12.9898 + fz * 78.233) * 43758.5453) % 1;
      c.setHSL(0.17 + k * 0.1, 0.25 + k * 0.15, 0.08 + k * 0.07); col.push(c.r, c.g, c.b);
    }
  }
  for (let r = 0; r < rings; r++) for (let s = 0; s < segs; s++) {
    const a = r * segs + s, b = r * segs + ((s + 1) % segs), c2 = a + segs, d = b + segs;
    idx.push(a, c2, b, b, c2, d);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 }));
}
if (!useTiles) scene.add(groundMesh());

// treelines: dark ellipsoid clumps along a few field edges 0.3–6 km away
{
  const geo = new THREE.IcosahedronGeometry(1, 2), mat = new THREE.MeshStandardMaterial({ color: 0x1c2618, roughness: 1 });
  const N = 2600, m = new THREE.InstancedMesh(geo, mat, N), o = new THREE.Object3D();
  let i = 0, seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  while (i < N) {
    const a0 = rnd() * Math.PI * 2, d0 = 300 + rnd() * rnd() * 6000, len = 150 + rnd() * 900, dir = rnd() * Math.PI;
    for (let k = 0; k < len / 9 && i < N; k++, i++) {
      const x = Math.cos(a0) * d0 + Math.cos(dir) * k * 9 + (rnd() - 0.5) * 6, z = Math.sin(a0) * d0 + Math.sin(dir) * k * 9 + (rnd() - 0.5) * 6;
      const hh = 7 + rnd() * 12;
      o.position.set(x, hh * 0.75, z); o.scale.set(4 + rnd() * 4, hh, 4 + rnd() * 4); o.updateMatrix(); m.setMatrixAt(i, o.matrix);
    }
  }
  if (!useTiles) scene.add(m);
}

// Google Photorealistic 3D Tiles in ECEF, placed into the local frame
const tiles = new TilesRenderer();
const tilesFrame = new THREE.Matrix4().copy(worldToECEF).invert();
if (useTiles) {
  tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: Q.get('key') || firebaseConfig.apiKey, autoRefreshToken: true }));
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: new DRACOLoader().setDecoderPath('/draco/') }));
  tiles.registerPlugin(new TilesFadePlugin());
  tiles.errorTarget = 4;
  tiles.group.matrixAutoUpdate = false; tiles.group.matrix.copy(tilesFrame); tiles.group.matrixWorldNeedsUpdate = true;
  // photogrammetry meshes come without normals; lighting is done in post from albedo + normals
  tiles.addEventListener('load-model', (e: { scene: THREE.Object3D }) => e.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.computeVertexNormals(); } }));
  scene.add(tiles.group);
}

// clouds
const clouds = new CloudsEffect(camera);
clouds.worldToECEFMatrix.copy(worldToECEF);
clouds.qualityPreset = quality;
clouds.coverage = cov;
if (Q.get('ls') === '0') clouds.lightShafts = false;
if (Q.get('haze') === '0') clouds.haze = false;
if (Q.get('turb') === '0') clouds.turbulence = false;
const texLoader = new THREE.TextureLoader();
const tex2 = (url: string) => texLoader.load(url, (t) => { t.minFilter = THREE.LinearMipMapLinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; });
const tex3 = (url: string, n: number) => new DataTextureLoader(THREE.Data3DTexture, parseUint8Array, { width: n, height: n, depth: n, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, colorSpace: THREE.NoColorSpace } as never).load(url);
clouds.localWeatherTexture = tex2('/atmo/local_weather.png');
clouds.turbulenceTexture = tex2('/atmo/turbulence.png');
clouds.shapeTexture = tex3('/atmo/shape.bin', CLOUD_SHAPE_TEXTURE_SIZE) as THREE.Data3DTexture;
clouds.shapeDetailTexture = tex3('/atmo/shape_detail.bin', CLOUD_SHAPE_DETAIL_TEXTURE_SIZE) as THREE.Data3DTexture;
const stbn = new STBNLoader().load('/atmo/stbn.bin');
clouds.stbnTexture = stbn;

const aerial = new AerialPerspectiveEffect(camera);
aerial.worldToECEFMatrix.copy(worldToECEF);
clouds.events.addEventListener('change', (e) => {
  if (e.property === 'atmosphereOverlay') aerial.overlay = clouds.atmosphereOverlay;
  if (e.property === 'atmosphereShadow') aerial.shadow = clouds.atmosphereShadow;
  if (e.property === 'atmosphereShadowLength') aerial.shadowLength = clouds.atmosphereShadowLength;
});
aerial.overlay = clouds.atmosphereOverlay; aerial.shadow = clouds.atmosphereShadow; aerial.shadowLength = clouds.atmosphereShadowLength;
(aerial as unknown as { stbnTexture: unknown }).stbnTexture = stbn;

const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
composer.addPass(new RenderPass(scene, camera));
const normalPass = new NormalPass(scene, camera);
composer.addPass(normalPass);
if (useTiles) { aerial.normalBuffer = normalPass.texture; aerial.sunLight = true; aerial.skyLight = true; }
composer.addPass(new EffectPass(camera, clouds, aerial));
const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
// night grade: the eye's scotopic shift (cool, desaturated) plus town light glowing on the low sky and cloud bases
class NightGrade extends Effect {
  constructor() {
    super('NightGrade', /* glsl */ `
      uniform float uNight, uGlow; uniform mat4 uInvProj, uCamWorld;
      void mainImage(const in vec4 c, const in vec2 uv, out vec4 o){
        vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
        float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 sc = mix(c.rgb, vec3(l) * vec3(0.62, 0.78, 1.08), 0.78);
        vec3 g = mix(c.rgb, sc, uNight);
        float h = exp(-abs(d.y - 0.01) * 14.0) * (d.y > -0.01 ? 1.0 : 0.35);
        g += uNight * uGlow * vec3(0.055, 0.028, 0.012) * h;
        o = vec4(g, c.a);
      }`, { blendFunction: BlendFunction.SET, uniforms: new Map<string, THREE.Uniform>([['uNight', new THREE.Uniform(0)], ['uGlow', new THREE.Uniform(1)], ['uInvProj', new THREE.Uniform(new THREE.Matrix4())], ['uCamWorld', new THREE.Uniform(new THREE.Matrix4())]]) });
  }
}
const grade = new NightGrade();
composer.addPass(new EffectPass(camera, grade, tone, new SMAAEffect()));

const gen = new PrecomputedTexturesGenerator(renderer);
gen.update().catch(console.error);
for (const m of [sky, aerial, clouds, stars] as unknown as Record<string, unknown>[]) Object.assign(m, gen.textures);
sunLight.transmittanceTexture = gen.textures.transmittanceTexture;
skyLight.irradianceTexture = gen.textures.irradianceTexture;

const sunDir = new THREE.Vector3(), moonDir = new THREE.Vector3(), eciToEcef = new THREE.Matrix4();
const ecefToWorld = worldToECEF.clone().invert(), rot = new THREE.Matrix4().extractRotation(ecefToWorld);
let first = true;
function frame() {
  getSunDirectionECEF(date, sunDir); getMoonDirectionECEF(date, moonDir); getECIToECEFRotationMatrix(date, eciToEcef);
  const sunAlt = Math.asin(sunDir.clone().applyMatrix4(rot).y) * 57.3, moonAlt = Math.asin(moonDir.clone().applyMatrix4(rot).y) * 57.3;
  const lit = Astro.Illumination(Astro.Body.Moon, date).phase_fraction;
  // key light: the Sun down to -7°, then the Moon (or, with no Moon up, a dim fixed key so the scene keeps shape)
  const night = sunAlt < -7;
  const key = night ? (moonAlt > 3 ? moonDir.clone() : new THREE.Vector3(0, Math.sin(0.5), -Math.cos(0.5)).applyMatrix4(worldToECEF.clone().setPosition(0, 0, 0))) : sunDir;
  for (const m of [sky, aerial, clouds, stars, sunLight, skyLight] as unknown as { sunDirection: THREE.Vector3 }[]) m.sunDirection.copy(key);
  sky.moonDirection.copy(moonDir);
  (sky as unknown as { sun: boolean }).sun = !night;
  // exposure: daylight 10; through twilight the eye opens ~0.33 decades per degree; at night a moonlit day-for-night,
  // brighter with a fuller Moon
  const moonGain = moonAlt > 3 ? 0.035 + 0.11 * lit : 0.012;
  const ev = night ? 10 * moonGain : 10 * Math.pow(10, THREE.MathUtils.clamp(-sunAlt, 0, 7) * 0.33);
  renderer.toneMappingExposure += (ev - renderer.toneMappingExposure) * (first ? 1 : 0.08); first = false;
  grade.uniforms.get('uNight')!.value = night ? 1 : THREE.MathUtils.smoothstep(-sunAlt, 2, 7) * 0.6;
  grade.uniforms.get('uInvProj')!.value.copy(camera.projectionMatrixInverse); grade.uniforms.get('uCamWorld')!.value.copy(camera.matrixWorld);
  if (starPoints) starPoints.matrix.copy(ecefToWorld).multiply(eciToEcef), starPoints.matrixAutoUpdate = false, starPoints.matrix.setPosition(0, 0, 0), starPoints.matrixWorldNeedsUpdate = true;
  const sunUp = sunDir.clone().applyMatrix4(rot).y, moonW = moonDir.clone().applyMatrix4(rot);
  moonLight.position.copy(moonW).multiplyScalar(100); moonLight.intensity = sunUp < 0 ? Math.max(0, moonW.y) * 0.02 : 0;
  sunLight.update(); skyLight.update();
  if (useTiles) { camera.updateMatrixWorld(); tiles.setCamera(camera); tiles.setResolutionFromRenderer(camera, renderer); tiles.update(); groundProbe(); }
  camera.quaternion.setFromEuler(new THREE.Euler(pitch, -yaw, 0, 'YXZ'));
  composer.render();
  (document.getElementById('hud')!).textContent = `${date.toISOString().slice(0, 16)}Z sun ${(Math.asin(sunUp) * 57.3).toFixed(1)}° exp ${renderer.toneMappingExposure.toFixed(1)} cov ${cov} ${quality} ground ${groundY?.toFixed(1)} tiles ${tiles.group.children.length}`;
  requestAnimationFrame(frame);
}
let groundY: number | null = null, probeN = 0;
const ray = new THREE.Raycaster();
function groundProbe() {
  if (probeN++ % 15) return;
  // lowest consistent surface under the observer (coarse tiles can report stray hits far above the ground)
  ray.set(new THREE.Vector3(0, 300, 0), new THREE.Vector3(0, -1, 0));
  const hits = ray.intersectObject(tiles.group, true).filter((h) => h.point.y < 250);
  const hit = hits[0];
  if (hit && (groundY === null || Math.abs(hit.point.y - groundY) < 40 || probeN < 200)) { groundY = hit.point.y; camera.position.y = groundY + +(Q.get('eye') ?? 32); }
}
requestAnimationFrame(frame);

addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
let drag: [number, number] | null = null;
addEventListener('pointerdown', (e) => (drag = [e.clientX, e.clientY]));
addEventListener('pointerup', () => (drag = null));
addEventListener('pointermove', (e) => { if (!drag) return; yaw -= (e.clientX - drag[0]) * 0.003; pitch = THREE.MathUtils.clamp(pitch + (e.clientY - drag[1]) * 0.003, -1.4, 1.5); drag = [e.clientX, e.clientY]; });
addEventListener('wheel', (e) => { date = new Date(date.getTime() + Math.sign(e.deltaY) * 6 * 60000); });
Object.assign(window, { __lab: { clouds, aerial, sky, tone, setDate: (d: string) => (date = new Date(d)) } });
