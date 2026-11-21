// The real world under Farside's sky: a physically based atmosphere and volumetric clouds (Takram's three-geospatial,
// MIT) over Google's Photorealistic 3D Tiles of where you are. It renders in its own pass, in your horizon frame, and
// is laid into the main scene as a backdrop: the sky's light and the clouds add over Farside's stars, clouds and
// buildings hide them (the stars show through by the transmittance written in alpha).
// Cloud layers follow the live forecast. After dusk the Moon becomes the key light (day-for-night), graded to the
// eye's cool, desaturated night vision, with town light on the horizon.
import * as THREE from 'three';
import { Effect, EffectAttribute, BlendFunction, EffectComposer, EffectPass, RenderPass, NormalPass, CopyPass, ToneMappingEffect, ToneMappingMode, SMAAEffect } from 'postprocessing';
import {
  AerialPerspectiveEffect, PrecomputedTexturesGenerator, SkyMaterial, getSunDirectionECEF, getMoonDirectionECEF,
} from '@takram/three-atmosphere';
import { CloudsEffect, CLOUD_SHAPE_TEXTURE_SIZE, CLOUD_SHAPE_DETAIL_TEXTURE_SIZE } from '@takram/three-clouds';
import { Ellipsoid, Geodetic, STBNLoader, DataTextureLoader, parseUint8Array, radians } from '@takram/three-geospatial';
import { TilesRenderer } from '3d-tiles-renderer';
import { GoogleCloudAuthPlugin, TilesFadePlugin, GLTFExtensionsPlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

const DEG = Math.PI / 180, BINS = 360;
const base = (p: string) => `${import.meta.env.BASE_URL}${p}`;

export type Weather = { low: number; mid: number; high: number; lowBaseKm: number; cape: number; z700: number; z300: number; visibilityM: number; windKmh: number; windFrom: number };

/** Final pass: night grade, town glow, and the transmittance (how much of Farside's sky shows through) in alpha. */
class Composite extends Effect {
  constructor() {
    super('FarsideComposite', /* glsl */ `
      uniform float uNight, uGlow; uniform mat4 uInvProj, uCamWorld; uniform sampler2D uOverlay; uniform float uHasOverlay;
      void mainImage(const in vec4 c, const in vec2 uv, const in float depth, out vec4 o){
        vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
        float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 g = mix(c.rgb, mix(c.rgb, vec3(l) * vec3(0.62, 0.78, 1.08), 0.78), uNight);
        float h = exp(-abs(d.y - 0.01) * 14.0) * (d.y > -0.01 ? 1.0 : 0.35);
        g += uNight * uGlow * vec3(0.055, 0.028, 0.012) * h;
        float ground = depth < 0.99999 ? 1.0 : 0.0;
        float cloud = uHasOverlay > 0.5 ? texture2D(uOverlay, uv).a : 0.0;
        o = vec4(g, (1.0 - ground) * (1.0 - cloud));
      }`, {
      blendFunction: BlendFunction.SET, attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([['uNight', new THREE.Uniform(0)], ['uGlow', new THREE.Uniform(1)], ['uInvProj', new THREE.Uniform(new THREE.Matrix4())],
        ['uCamWorld', new THREE.Uniform(new THREE.Matrix4())], ['uOverlay', new THREE.Uniform(null)], ['uHasOverlay', new THREE.Uniform(0)]]),
    });
  }
}

export function backdrop(renderer: THREE.WebGLRenderer, opts: { mapsKey: string; phone: boolean }) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 1, 2e6);
  const worldToECEF = new THREE.Matrix4(), ecefToWorld = new THREE.Matrix4();

  const sky = new SkyMaterial();
  const skyMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sky); skyMesh.frustumCulled = false; scene.add(skyMesh);
  (sky as unknown as { sun: boolean }).sun = false; // Farside draws the Sun and Moon itself
  (sky as unknown as { moon: boolean }).moon = false;

  // tiles
  let tiles: TilesRenderer | null = null;
  const draco = new DRACOLoader().setDecoderPath(base('draco/'));
  let failed = false, ready = false, loadedK = 0;

  // clouds
  const clouds = new CloudsEffect(camera);
  clouds.qualityPreset = opts.phone ? 'low' : 'high';
  const texLoader = new THREE.TextureLoader();
  const tex2 = (url: string) => texLoader.load(url, (t) => { t.minFilter = THREE.LinearMipMapLinearFilter; t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true; });
  const tex3 = (url: string, n: number) => new DataTextureLoader(THREE.Data3DTexture, parseUint8Array, { width: n, height: n, depth: n, format: THREE.RedFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, wrapR: THREE.RepeatWrapping, colorSpace: THREE.NoColorSpace } as never).load(url) as THREE.Data3DTexture;
  clouds.localWeatherTexture = tex2(base('atmo/local_weather.png'));
  clouds.turbulenceTexture = tex2(base('atmo/turbulence.png'));
  clouds.shapeTexture = tex3(base('atmo/shape.bin'), CLOUD_SHAPE_TEXTURE_SIZE);
  clouds.shapeDetailTexture = tex3(base('atmo/shape_detail.bin'), CLOUD_SHAPE_DETAIL_TEXTURE_SIZE);
  const stbn = new STBNLoader().load(base('atmo/stbn.bin'));
  clouds.stbnTexture = stbn;

  const aerial = new AerialPerspectiveEffect(camera);
  const sync = () => { aerial.overlay = clouds.atmosphereOverlay; aerial.shadow = clouds.atmosphereShadow; aerial.shadowLength = clouds.atmosphereShadowLength; };
  clouds.events.addEventListener('change', sync); sync();
  (aerial as unknown as { stbnTexture: unknown }).stbnTexture = stbn;

  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.autoRenderToScreen = false;
  composer.addPass(new RenderPass(scene, camera));
  const normalPass = new NormalPass(scene, camera); composer.addPass(normalPass);
  aerial.normalBuffer = normalPass.texture; aerial.sunLight = true; aerial.skyLight = true;
  composer.addPass(new EffectPass(camera, clouds, aerial));
  const comp = new Composite(), tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  composer.addPass(new EffectPass(camera, tone, new SMAAEffect()));
  composer.addPass(new EffectPass(camera, comp)); // after tone mapping, so the alpha is left alone
  const out = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const copy = new CopyPass(out); composer.addPass(copy);

  const gen = new PrecomputedTexturesGenerator(renderer);
  gen.update().catch(console.error);
  for (const m of [sky, aerial, clouds] as unknown as Record<string, unknown>[]) Object.assign(m, gen.textures);

  // the backdrop in the main scene: rgb added, Farside's sky kept by alpha (transmittance)
  const quadMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: out.texture }, uK: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: 'uniform sampler2D uMap; uniform float uK; varying vec2 vUv; void main(){ vec4 c = texture2D(uMap, vUv); gl_FragColor = vec4(c.rgb * uK, mix(1.0, c.a, uK));\n#include <colorspace_fragment>\n}',
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat); quad.frustumCulled = false; quad.renderOrder = 11; quad.name = 'backdrop';

  // ground and skyline
  let ground: number | null = null, probeN = 0, eyeUp = 0;
  const ray = new THREE.Raycaster();
  const skyline = new Float32Array(BINS).fill(-1); let scanBin = 0;
  const eye = () => new THREE.Vector3(0, (ground ?? 0) + eyeUp, 0);
  // the street, not the roof or spire you might be standing next to: the lowest of a ring of probes around you
  function probeGround() {
    if (!tiles || probeN++ % 20) return;
    let low = Infinity;
    for (let i = 0; i < 9; i++) {
      const r = i === 0 ? 0 : 25, a = (i / 8) * Math.PI * 2;
      ray.set(new THREE.Vector3(Math.cos(a) * r, (ground ?? 0) + 400, Math.sin(a) * r), new THREE.Vector3(0, -1, 0)); ray.far = 3000;
      const hs = ray.intersectObject(tiles.group, true);
      if (hs.length) low = Math.min(low, hs[hs.length - 1].point.y);
    }
    if (isFinite(low) && (ground === null || Math.abs(low - ground) < 60 || probeN < 400)) ground = low;
  }
  function scanSkyline() {
    if (!tiles || ground === null) return;
    for (let n = 0; n < 2; n++) {
      const b = scanBin = (scanBin + 7) % BINS, az = (b + 0.5) * DEG;
      let lo = -2 * DEG, hi = 40 * DEG;
      const hits = (el: number) => { const d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); ray.set(eye(), d); ray.far = 6000; return ray.intersectObject(tiles!.group, true).length > 0; };
      if (!hits(lo)) { skyline[b] = -1; continue; }
      for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (hits(m)) lo = m; else hi = m; }
      skyline[b] = lo;
    }
  }

  const credit = document.createElement('div'); credit.id = 'map-credit'; credit.hidden = true; document.body.append(credit);
  let creditT = 0;

  function place(lat: number, lon: number) {
    const ecef = new Geodetic(radians(lon), radians(lat), 0).toECEF();
    const e = new THREE.Vector3(), n = new THREE.Vector3(), u = new THREE.Vector3();
    Ellipsoid.WGS84.getEastNorthUpVectors(ecef, e, n, u);
    worldToECEF.makeBasis(e, u, n.negate()).setPosition(ecef); ecefToWorld.copy(worldToECEF).invert();
    for (const m of [sky, aerial, clouds] as unknown as { worldToECEFMatrix: THREE.Matrix4 }[]) m.worldToECEFMatrix.copy(worldToECEF);
    if (tiles) { scene.remove(tiles.group); tiles.dispose(); tiles = null; }
    ground = null; probeN = 0; skyline.fill(-1); ready = false; failed = false; loadedK = 0;
    if (!opts.mapsKey) return;
    const t = new TilesRenderer();
    t.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: opts.mapsKey, autoRefreshToken: true }));
    t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    t.registerPlugin(new TilesFadePlugin());
    t.errorTarget = opts.phone ? 12 : 6;
    t.group.matrixAutoUpdate = false; t.group.matrix.copy(ecefToWorld); t.group.updateMatrixWorld(true);
    t.addEventListener('load-model', (ev: { scene: THREE.Object3D }) => ev.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.geometry.attributes.normal) m.geometry.computeVertexNormals(); }));
    t.addEventListener('load-root-tileset', () => { ready = true; });
    t.addEventListener('load-error', () => { if (!t.root) failed = true; });
    scene.add(t.group); tiles = t;
  }

  const sunE = new THREE.Vector3(), moonE = new THREE.Vector3(), rot = new THREE.Matrix4(), tmp = new THREE.Vector3();
  let exposure = 10, first = true, k = 0;
  const size = new THREE.Vector2();

  return {
    quad, credit,
    get ready() { return ready && !failed; },
    get failed() { return failed; },
    get ground() { return ground; },
    place,
    /** True when a direction in the horizon frame is behind buildings, trees or hills. */
    occludes(d: THREE.Vector3) {
      if (loadedK < 0.5) return false;
      const az = ((Math.atan2(d.x, -d.z) / DEG) + 360) % 360, el = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      const s = skyline[Math.floor(az) % BINS];
      return s > -1 && el < s;
    },
    setWeather(w: Weather | null) {
      const L = clouds.cloudLayers;
      if (!w) { clouds.coverage = 0.3; return; }
      const tot = 1 - (1 - w.low / 100) * (1 - w.mid / 100) * (1 - 0.6 * w.high / 100);
      clouds.coverage = THREE.MathUtils.clamp(0.18 + 0.62 * tot, 0, 0.85);
      L[0].altitude = w.lowBaseKm * 1000; L[0].height = w.low < 8 ? 0 : THREE.MathUtils.clamp(450 + w.cape * 0.9, 450, 2600); L[0].densityScale = 0.2;
      L[1].altitude = Math.max(2200, w.z700 * 0.85); L[1].height = w.mid < 8 ? 0 : 900; L[1].densityScale = 0.12;
      L[2].altitude = Math.max(6000, w.z300 * 0.85); L[2].height = w.high < 8 ? 0 : 500; L[2].densityScale = 0.003;
      L[3].altitude = 0; L[3].height = w.visibilityM < 1500 ? 250 : 0; L[3].densityScale = 0.05;
      const a = (w.windFrom + 180) * DEG, v = (w.windKmh / 3.6) / 1e5; // towards; texture units per second (rough)
      clouds.localWeatherVelocity.set(Math.sin(a) * v, Math.cos(a) * v);
    },
    /** Renders the backdrop for this frame (call before the main render). */
    update(o: { visible: boolean; camLocal: THREE.Quaternion; fov: number; aspect: number; date: Date; moonLit: number; glow: number; up: number }) {
      k += ((o.visible ? 1 : 0) - k) * 0.05;
      quad.visible = k > 0.003;
      if (!quad.visible) { credit.hidden = true; return; }
      renderer.getDrawingBufferSize(size);
      if (out.width !== size.x || out.height !== size.y) { composer.setSize(size.x / renderer.getPixelRatio(), size.y / renderer.getPixelRatio(), false); out.setSize(size.x, size.y); }
      eyeUp = 32 + o.up;
      camera.fov = o.fov; camera.aspect = o.aspect; camera.updateProjectionMatrix();
      camera.position.copy(eye()); camera.quaternion.copy(o.camLocal); camera.updateMatrixWorld();

      getSunDirectionECEF(o.date, sunE); getMoonDirectionECEF(o.date, moonE);
      rot.extractRotation(ecefToWorld);
      const sunAlt = Math.asin(tmp.copy(sunE).applyMatrix4(rot).y) / DEG, moonAlt = Math.asin(tmp.copy(moonE).applyMatrix4(rot).y) / DEG;
      const night = sunAlt < -7;
      const key = night ? (moonAlt > 3 ? moonE : tmp.set(0, Math.sin(0.5), -Math.cos(0.5)).applyMatrix4(new THREE.Matrix4().extractRotation(worldToECEF))) : sunE;
      for (const m of [sky, aerial, clouds] as unknown as { sunDirection: THREE.Vector3 }[]) m.sunDirection.copy(key);
      const moonGain = moonAlt > 3 ? 0.035 + 0.11 * o.moonLit : 0.012;
      const ev = night ? 10 * moonGain : 10 * Math.pow(10, THREE.MathUtils.clamp(-sunAlt, 0, 7) * 0.33);
      exposure += (ev - exposure) * (first ? 1 : 0.05); first = false;
      const cu = comp.uniforms;
      cu.get('uNight')!.value = night ? 1 : THREE.MathUtils.smoothstep(-sunAlt, 2, 7) * 0.6; cu.get('uGlow')!.value = o.glow;
      cu.get('uInvProj')!.value.copy(camera.projectionMatrixInverse); cu.get('uCamWorld')!.value.copy(camera.matrixWorld);
      const ov = clouds.atmosphereOverlay; cu.get('uOverlay')!.value = ov?.map ?? null; cu.get('uHasOverlay')!.value = ov ? 1 : 0;

      if (tiles) {
        tiles.setCamera(camera); tiles.setResolutionFromRenderer(camera, renderer); tiles.update();
        probeGround(); scanSkyline();
        if (ready && ground !== null) loadedK = Math.min(1, loadedK + 0.02);
        if (performance.now() - creditT > 1000) {
          creditT = performance.now();
          const text = [...new Set(tiles.getAttributions().map((a) => String(a.value)))].join('; ');
          credit.hidden = !ready; credit.innerHTML = `<b>Google</b>${text ? ' <span></span>' : ''}`;
          const sp = credit.querySelector('span'); if (sp) sp.textContent = text;
        }
      }

      // render with our own exposure and state, then put the renderer back as we found it
      const prev = { exp: renderer.toneMappingExposure, tm: renderer.toneMapping, target: renderer.getRenderTarget(), auto: renderer.autoClear, xr: renderer.xr.enabled, sm: renderer.shadowMap.autoUpdate };
      renderer.toneMappingExposure = exposure; renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false;
      composer.render();
      renderer.toneMappingExposure = prev.exp; renderer.toneMapping = prev.tm; renderer.autoClear = prev.auto; renderer.xr.enabled = prev.xr; renderer.shadowMap.autoUpdate = prev.sm;
      renderer.setRenderTarget(prev.target);
      quadMat.uniforms.uK.value = k;
    },
    hideCredit() { credit.hidden = true; },
  };
}
export type Backdrop = ReturnType<typeof backdrop>;
