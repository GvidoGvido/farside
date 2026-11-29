// The real world under Farside's sky: a physically based atmosphere and volumetric clouds (Takram's three-geospatial,
// MIT) over Google's Photorealistic 3D Tiles of where you are. It renders in its own pass, in your horizon frame, and
// is laid into the main scene as a backdrop. When Google's tiles are unavailable (no key, credit used up, refused, or
// no answer in time) the same scene is built from free sources instead: OpenStreetMap buildings on open terrain
// (osm-world.ts). It the sky's light and the clouds add over Farside's stars, clouds and
// buildings hide them (the stars show through by the transmittance written in alpha).
// Cloud layers follow the live forecast. After dusk the Moon becomes the key light (day-for-night), graded to the
// eye's cool, desaturated night vision, with town light on the horizon.
import * as THREE from 'three';
import { Effect, EffectAttribute, BlendFunction, EffectComposer, EffectPass, RenderPass, NormalPass, CopyPass, SSAOEffect, ToneMappingEffect, ToneMappingMode, SMAAEffect } from 'postprocessing';
import {
  AerialPerspectiveEffect, PrecomputedTexturesGenerator, SkyMaterial, getSunDirectionECEF, getMoonDirectionECEF,
} from '@takram/three-atmosphere';
import { CloudsEffect, CLOUD_SHAPE_TEXTURE_SIZE, CLOUD_SHAPE_DETAIL_TEXTURE_SIZE } from '@takram/three-clouds';
import { Ellipsoid, Geodetic, STBNLoader, DataTextureLoader, parseUint8Array, radians } from '@takram/three-geospatial';
import { TilesRenderer } from '3d-tiles-renderer';
import { GoogleCloudAuthPlugin, GLTFExtensionsPlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { buildingMesh, drop, osmWorld, skylineFrom, type Building, type OsmWorld } from './osm-world';
import { FACADE_GLSL, facadeMaterial } from './facade';
import { loadTrees, treeMeshes } from './trees';
import { google3d, type Google3D } from './google3d';

const DEG = Math.PI / 180, BINS = 360;
const base = (p: string) => `${import.meta.env.BASE_URL}${p}`;

export type Weather = { low: number; mid: number; high: number; lowBaseKm: number; cape: number; z700: number; z300: number; visibilityM: number; windKmh: number; windFrom: number };

/** The renderer's one coverage setting while there is any cloud; each layer's share is set by its weather exponent. */
const COVER_BASE = 0.3;
/**
 * Measured: the share of the sky (seen looking up) each layer covers for a weather exponent, with COVER_BASE coverage.
 * Inverted to give the exponent for the forecast's cover, so 30 % low cloud looks like 30 % of the sky, not 70 %.
 */
const EXP_CURVE: [number, number][][] = [
  [[0.03, 0.93], [0.1, 0.91], [0.25, 0.9], [0.5, 0.68], [0.8, 0.41], [1.2, 0.19], [1.8, 0.03], [2.5, 0]], // low (stratocumulus, cumulus)
  [[0.03, 0.59], [0.1, 0.51], [0.25, 0.32], [0.5, 0.15], [0.8, 0.05], [1.2, 0]], // mid (alto-): past 59 % see MID_WIDTH
  [[0.03, 1], [0.1, 0.99], [0.25, 0.73], [0.5, 0.29], [0.8, 0.07], [1.2, 0]], // high (cirrus)
];
/** Mid cloud past what the exponent alone can cover: its coverage filter widened (measured, at the lowest exponent). */
const MID_WIDTH: [number, number][] = [[0.6, 0.59], [0.8, 0.6], [0.85, 0.72], [0.9, 0.86], [0.95, 0.94]];
export function midWidth(coverPct: number) {
  const f = THREE.MathUtils.clamp(coverPct / 100, 0, 1);
  if (f <= MID_WIDTH[1][1]) return 0.6;
  for (let i = 2; i < MID_WIDTH.length; i++) { const [w0, f0] = MID_WIDTH[i - 1], [w1, f1] = MID_WIDTH[i]; if (f <= f1) return w0 + ((f - f0) / (f1 - f0)) * (w1 - w0); }
  return 0.95;
}
export function expFor(layer: number, coverPct: number) {
  const c = EXP_CURVE[layer], f = THREE.MathUtils.clamp(coverPct / 100, 0, 1);
  if (f >= c[0][1]) return c[0][0];
  for (let i = 1; i < c.length; i++) {
    const [e0, f0] = c[i - 1], [e1, f1] = c[i];
    if (f >= f1) { const k = (f0 - f) / Math.max(1e-6, f0 - f1); return Math.exp(Math.log(e0) + k * (Math.log(e1) - Math.log(e0))); }
  }
  return c[c.length - 1][0];
}

/** Final pass: night grade, town glow, and the transmittance (how much of Farside's sky shows through) in alpha. */
class Composite extends Effect {
  constructor() {
    super('FarsideComposite', /* glsl */ `
      uniform float uNight, uGlow, uLights, uGroundY, uGroundK, uSkyK; uniform mat4 uInvProj, uCamWorld; uniform sampler2D uOverlay, uAlbedo, uNormal, uCity; uniform float uHasOverlay, uThrough, uTwi, uPhoto, uSkyOpaque, uHazeK, uVisM; uniform vec3 uSun;

      void mainImage(const in vec4 c, const in vec2 uv, const in float depth, out vec4 o){
        vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vec3 d = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
        float ground = depth < 0.99999 ? 1.0 : 0.0;
        float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        vec3 g = mix(c.rgb, mix(c.rgb, vec3(l) * vec3(0.62, 0.78, 1.08), 0.78), uNight);
        // how much light there is: the photographed ground and the physical sky each dimmed for the hour
        g *= ground > 0.5 ? uGroundK : uSkyK;
        // twilight: the sky turns the clear blue of dusk, warm only towards the Sun low over the horizon (an overcast
        // deck or a sky exposed up through twilight otherwise went mauve, maroon and brown)
        if (ground < 0.5 && uTwi > 0.001) {
          vec2 hz = normalize(d.xz + vec2(1e-5)), sz = normalize(uSun.xz + vec2(1e-5));
          float toSun = pow(max(dot(hz, sz), 0.0), 3.0) * exp(-max(d.y, 0.0) * 7.0);
          float up = clamp(d.y, 0.0, 1.0);
          vec3 cool = mix(vec3(0.62, 0.74, 1.0), vec3(0.42, 0.55, 1.0), up) * l * 1.25;
          vec3 warm = vec3(1.0, 0.66, 0.42) * l * 1.3;
          g = mix(g, mix(cool, warm, toSun * 0.85), uTwi * 0.9);
        }
        // town light on the horizon: a pale, neutral haze (an orange-brown band read as a fault, not as light)
        float h = exp(-abs(d.y - 0.01) * 14.0) * (d.y > -0.01 ? 1.0 : 0.35);
        g += uNight * uGlow * vec3(0.022, 0.024, 0.03) * h;
        if (ground > 0.5 && uLights > 0.01) g += texture2D(uCity, uv).rgb * uLights;
        float cloud = uHasOverlay > 0.5 ? texture2D(uOverlay, uv).a : 0.0;
        // at night the clouds lit from below by the towns' glow (and the Moon): soft grey shapes over the stars, not
        // invisible black ones
        if (ground < 0.5) g += cloud * uNight * vec3(0.05, 0.048, 0.046) * (0.35 + 0.65 * uGlow);
        // see-through: the clouds thin to a veil and the stars behind them shine at full strength
        g = mix(g, g * 0.4, cloud * uThrough);
        // how much of Farside's sky (the stars) shows through: hidden behind thick cloud, a faint glint through thin
        float cover = smoothstep(0.03, 0.4, cloud);
        o = vec4(g, (1.0 - ground) * (1.0 - cover * (1.0 - uThrough)));
        // Google's 3D Maps behind the canvas: the ground here is only the mask of where it shows through (and the lights
        // Farside adds at night); the sky is never fully transparent, so it stays apart from the ground in the mask
        // By day Google's own sky shows and only Farside's clouds lie over it (as much as the forecast's cover); toward
        // night Farside's whole sky takes over (premultiplied: the colour scaled by how much of it covers Google's)
        if (uPhoto > 0.5) {
          if (ground > 0.5) {
            // haze over Google's world with distance, in the colour of Farside's sky just above (on a grey day the land
            // fades into the sky; it also covers the slivers where Farside's outline of the land is only close to Google's)
            vec4 vp = uInvProj * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0); float dist = length(vp.xyz / vp.w);
            float haze = uHazeK * clamp(1.0 - exp(-dist / uVisM), 0.0, 0.92);
            vec3 hc = vec3(0.0); float found = 0.0;
            for (int k = 1; k <= 16; k++) {
              vec2 q = uv + vec2(0.0, float(k) * 10.0 * texelSize.y);
              if (found < 0.5 && q.y < 1.0 && readDepth(q) >= 0.99999) { hc = texture2D(inputBuffer, q).rgb * uSkyK; found = 1.0; }
            }
            haze *= found;
            vec3 lights = uLights > 0.01 ? texture2D(uCity, uv).rgb * uLights : vec3(0.0);
            o = vec4(lights + hc * haze, -haze); // (alpha < 0: ground, covered by this much haze)
          } else o = vec4(o.rgb, max(o.a, 0.004));
        }
      }`, {
      blendFunction: BlendFunction.SET, attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, THREE.Uniform>([['uNight', new THREE.Uniform(0)], ['uGlow', new THREE.Uniform(1)], ['uInvProj', new THREE.Uniform(new THREE.Matrix4())],
        ['uCamWorld', new THREE.Uniform(new THREE.Matrix4())], ['uOverlay', new THREE.Uniform(null)], ['uHasOverlay', new THREE.Uniform(0)],
        ['uLights', new THREE.Uniform(0)], ['uGroundY', new THREE.Uniform(0)], ['uAlbedo', new THREE.Uniform(null)], ['uNormal', new THREE.Uniform(null)], ['uCity', new THREE.Uniform(null)], ['uThrough', new THREE.Uniform(0)], ['uGroundK', new THREE.Uniform(1)], ['uSkyK', new THREE.Uniform(1)], ['uTwi', new THREE.Uniform(0)], ['uPhoto', new THREE.Uniform(0)], ['uSkyOpaque', new THREE.Uniform(1)], ['uHazeK', new THREE.Uniform(0)], ['uVisM', new THREE.Uniform(30000)], ['uSun', new THREE.Uniform(new THREE.Vector3(0, 1, 0))]]),
    });
  }
}

/** Contrast-adaptive sharpening of the photographed world (not the sky): Google's meshes are textured from aerial photos
 *  that turn soft up close; this restores edge contrast where there is little, and leaves strong edges alone (no halos). */
class Sharpen extends Effect {
  constructor(amount = 0.2) {
    super('FarsideSharpen', /* glsl */ `
      uniform float uAmount;
      void mainImage(const in vec4 c, const in vec2 uv, const in float depth, out vec4 o){
        if (depth >= 0.99999) { o = c; return; }
        vec3 a = texture2D(inputBuffer, uv + vec2(0.0, -texelSize.y)).rgb, b = texture2D(inputBuffer, uv + vec2(-texelSize.x, 0.0)).rgb;
        vec3 d = texture2D(inputBuffer, uv + vec2(texelSize.x, 0.0)).rgb, e = texture2D(inputBuffer, uv + vec2(0.0, texelSize.y)).rgb;
        vec3 mn = min(c.rgb, min(min(a, b), min(d, e))), mx = max(c.rgb, max(max(a, b), max(d, e)));
        vec3 amp = sqrt(clamp(min(mn, 1.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
        vec3 w = -amp * uAmount;
        o = vec4(max((c.rgb + (a + b + d + e) * w) / (1.0 + 4.0 * w), 0.0), c.a);
      }`, { blendFunction: BlendFunction.SET, attributes: EffectAttribute.DEPTH, uniforms: new Map([['uAmount', new THREE.Uniform(amount)]]) });
  }
}

/** Before tone mapping: the ground (a daylight photograph) gets its own exposure, so the sky can be exposed for dusk
 *  without the ground going white. */
const GROUND_EXPOSURE = 2.6;
class GroundGain extends Effect {
  constructor() {
    super('FarsideGroundGain', /* glsl */ `
      uniform float uGain;
      void mainImage(const in vec4 c, const in vec2 uv, const in float depth, out vec4 o){
        if (depth >= 0.99999) { o = c; return; }
        // the photos' own shadows (the hour they were taken, not this one) softened: the darkest tones lifted, the rest
        // left as they are, so a baked shadow reads as shade rather than paint
        float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
        float lift = l < 1e-4 ? 1.0 : mix(pow(l, 0.85) / l, 1.0, smoothstep(0.04, 0.22, l));
        // and a touch more colour: the aerial photos come out greyed by haze (the old-console washed look)
        vec3 g = mix(vec3(l), c.rgb, 1.1);
        o = vec4(max(g, 0.0) * lift * uGain, c.a);
      }`,
    { blendFunction: BlendFunction.SET, attributes: EffectAttribute.DEPTH, uniforms: new Map([['uGain', new THREE.Uniform(1)]]) });
  }
}

/**
 * world: 'auto' = hybrid (Google's tiles shown, OpenStreetMap's terrain measured underneath), with fallbacks: Google unavailable →
 * OpenStreetMap everywhere; OpenStreetMap unavailable → Google everywhere; both → sky only.
 * 'google' / 'osm' = that one only (still falling back to the other); 'none' = sky only.
 */
export function backdrop(renderer: THREE.WebGLRenderer, opts: { mapsKey: string; phone: boolean; world?: 'auto' | 'google' | 'osm' | 'none'; ar?: () => boolean }) {
  // `phone` keeps the quality presets low (GPU, memory); `ar` is the camera mode, where the camera image is the ground
  // and Google's viewer is never shown. A phone exploring on screen gets the same photo-real ground as a desktop.
  const arNow = () => !!opts.ar?.();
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
  // the free fallback, and which world is showing
  let osm: OsmWorld | null = null, source: 'google' | 'osm' | 'hybrid' | 'none' = 'none';
  // The hybrid: Google's tiles are what you see, everywhere (photographs, trees and all); OpenStreetMap's terrain
  // works underneath, unseen: the far mountain skyline, the heights the peak labels are placed by, and the fallback.
  // (Its plain ground used to replace Google's within this radius, and showed as a flat green patch around you.)
  const NEAR_M = 600;
  let nearOffset = 0; // Google's heights are above the ellipsoid, the terrain's above sea level: the difference here
  const oSky = new Float32Array(BINS).fill(-1); // the free world's part of the skyline (near buildings in the hybrid)
  const tSky = new Float32Array(BINS).fill(-1); // the bare terrain's skyline (no buildings): what Google's is held against
  // where the free world's skyline was worked out from: again once the eye has walked 25 m from there
  const skyAt = new THREE.Vector2();
  const skyMoved = () => Math.hypot(eyeXZ.x - skyAt.x, eyeXZ.y - skyAt.y) >= 25;
  let at = { lat: 0, lon: 0 }, googleTimer = 0, skyEye = NaN, skyVer = -1;
  const GOOGLE_WAIT_MS = 20000;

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
  composer.addPass(new EffectPass(camera, new Sharpen(opts.phone ? 0.12 : 0.2)));
  const normalPass = new NormalPass(scene, camera); composer.addPass(normalPass);
  aerial.normalBuffer = normalPass.texture;
  // no re-lighting: Google's tiles are photographs with daylight shading already in them, and lighting them again by
  // their normals turned every face turned from the light black (trees and roofs became black rubble at night). The
  // free world's meshes carry their own shading instead (osm-world.ts). The atmosphere, night grade and lights stay.
  aerial.sunLight = false; aerial.skyLight = false;
  // contact shadow between buildings, in the albedo, so the light has form to work on
  const ssao = new SSAOEffect(camera, normalPass.texture, { worldDistanceThreshold: 3000, worldDistanceFalloff: 1500, worldProximityThreshold: 6, worldProximityFalloff: 3, radius: 0.06, intensity: 2.2, luminanceInfluence: 0, samples: opts.phone ? 9 : 16, rings: 4, bias: 0.02, fade: 0.02, resolutionScale: 0.5 } as never);
  if (!opts.phone) composer.addPass(new EffectPass(camera, ssao));
  const albedoRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  composer.addPass(new CopyPass(albedoRT, true));
  composer.addPass(new EffectPass(camera, clouds, aerial));
  const gain = new GroundGain(); composer.addPass(new EffectPass(camera, gain));
  const comp = new Composite(); comp.uniforms.get('uAlbedo')!.value = albedoRT.texture; comp.uniforms.get('uNormal')!.value = normalPass.texture;
  const tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  composer.addPass(new EffectPass(camera, tone, new SMAAEffect()));
  composer.addPass(new EffectPass(camera, comp)); // after tone mapping, so the alpha is left alone
  const out = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const copy = new CopyPass(out); composer.addPass(copy);

  const gen = new PrecomputedTexturesGenerator(renderer);
  // the atmosphere's tables take a moment to compute: the arrival screen waits for them (no sky popping in late)
  let atmoReady = false;
  gen.update().then(() => { atmoReady = true; }).catch((e) => { atmoReady = true; console.error(e); });
  for (const m of [sky, aerial, clouds] as unknown as Record<string, unknown>[]) Object.assign(m, gen.textures);

  // the backdrop in the main scene: rgb added, Farside's sky kept by alpha (transmittance)
  const quadMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: out.texture }, uK: { value: 0 }, uBlur: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // motion blur as the view turns: the frame smeared along how far the world moved across the screen this frame
    fragmentShader: `uniform sampler2D uMap; uniform float uK; uniform vec2 uBlur; varying vec2 vUv;
      void main(){
        vec4 c = texture2D(uMap, vUv);
        if (dot(uBlur, uBlur) > 1e-7) { c = vec4(0.0); for (int i = 0; i < 9; i++) c += texture2D(uMap, vUv + uBlur * (float(i) / 8.0 - 0.5)); c /= 9.0; }
        gl_FragColor = vec4(c.rgb * uK, mix(1.0, c.a, uK));
        #include <colorspace_fragment>
      }`,
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.SrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), quadMat); quad.frustumCulled = false; quad.renderOrder = 11; quad.name = 'backdrop';
  // With Google's 3D Maps behind the canvas: the canvas's alpha, clear where the ground is (Google's world shows), opaque
  // over the sky (Farside's sky, stars and clouds cover Google's own); colour left as drawn
  const alphaMat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: out.texture }, uK: { value: 0 }, uSkyOpaque: { value: 1 }, uPx: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, uG: { value: null as THREE.Texture | null }, uKey: { value: 0 }, uGPx: { value: new THREE.Vector2(1 / 1280, 1 / 720) }, uLut: { value: null as THREE.Texture | null }, uLutOn: { value: 0 }, uF: { value: new THREE.Vector4(1, 1, 0, 1) }, uInvProj: { value: comp.uniforms.get('uInvProj')!.value }, uCamWorld: { value: comp.uniforms.get('uCamWorld')!.value } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `uniform sampler2D uMap, uG, uLut; uniform float uK, uSkyOpaque, uKey, uLutOn; uniform vec2 uPx, uGPx; uniform mat4 uInvProj, uCamWorld; varying vec2 vUv;
      // Google's own sky in its drawn frame: a smooth gradient of clear blue (darker overhead, paler to the horizon; never
      // a cloud), so a pixel is its sky where the colour is that blue and doesn't change from the pixels beside it (along
      // at least one way: an edge of a roof is still smooth along the roof). Teal glass and the sea are greener; walls,
      // windows and trees are textured.
      float gSky(vec2 uv){
        vec3 c = texture2D(uG, uv).rgb;
        vec3 u = texture2D(uG, uv + vec2(0.0, uGPx.y)).rgb, d = texture2D(uG, uv - vec2(0.0, uGPx.y)).rgb;
        vec3 l = texture2D(uG, uv - vec2(uGPx.x, 0.0)).rgb, r = texture2D(uG, uv + vec2(uGPx.x, 0.0)).rgb;
        vec3 dv = abs(u - c) + abs(d - c), dh = abs(l - c) + abs(r - c);
        float rough = min(max(dv.r, max(dv.g, dv.b)), max(dh.r, max(dh.g, dh.b)));
        float blue = smoothstep(0.18, 0.26, c.b - c.r) * smoothstep(0.32, 0.24, c.g - c.r) * smoothstep(0.12, 0.17, c.r) * step(c.g, c.b);
        float k = blue * (1.0 - smoothstep(0.02, 0.045, rough));
        // and the colour of Google's sky at this height above the horizon, as measured in this very frame (glass
        // mirroring the sky is a paler or deeper blue than the sky beside it)
        if (uLutOn > 0.5) {
          vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, 1.0, 1.0); vec3 dir = normalize((uCamWorld * vec4(v.xyz / v.w, 0.0)).xyz);
          vec3 ref = texture2D(uLut, vec2((degrees(asin(clamp(dir.y, -1.0, 1.0))) + 20.0) / 110.0, 0.5)).rgb;
          vec3 e = abs(c - ref); k *= 1.0 - smoothstep(0.035, 0.07, max(e.r, max(e.g, e.b)));
        }
        return k;
      }
      // the hour's grade of Google's daylight photograph, as the CSS filter did on its own element: brightness, saturate,
      // hue-rotate, contrast (in that order, on display values)
      uniform vec4 uF;
      vec3 gFilter(vec3 c){
        c = clamp(c * uF.x, 0.0, 1.0);
        float s = uF.y; c = clamp(mat3(0.213 + 0.787 * s, 0.213 - 0.213 * s, 0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.715 + 0.285 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s, 0.072 - 0.072 * s, 0.072 + 0.928 * s) * c, 0.0, 1.0);
        float h = uF.z, co = cos(h), si = sin(h);
        mat3 hr = mat3(0.213 + co * 0.787 - si * 0.213, 0.213 - co * 0.213 + si * 0.143, 0.213 - co * 0.213 - si * 0.787,
                       0.715 - co * 0.715 - si * 0.715, 0.715 + co * 0.285 + si * 0.140, 0.715 - co * 0.715 + si * 0.715,
                       0.072 - co * 0.072 + si * 0.928, 0.072 - co * 0.072 - si * 0.283, 0.072 + co * 0.928 + si * 0.072);
        c = clamp(hr * c, 0.0, 1.0);
        return clamp((c - 0.5) * uF.w + 0.5, 0.0, 1.0);
      }
      void main(){
        float T = texture2D(uMap, vUv).a, sky = smoothstep(0.0005, 0.003, T);
        if (uKey > 0.5) {
          // Farside's sky drawn down to the land (its buildings left out), Google's buildings cut from it by Google's own
          // pixels: each tower keeps its exact outline, the sky and the clouds meet it without a margin
          float S = sky * gSky(vUv);
          float cov = mix(clamp(1.0 - T, 0.0, 1.0), 1.0, uSkyOpaque) * S, haze = clamp(-T, 0.0, 1.0);
          // drawn here (not shown through from behind): its frame and the outline cut from it are always the same frame
          // (shown behind, the cut lagged a frame and Google's own sky flashed down one side of every tower as you turned)
          float A = mix(1.0, cov + (1.0 - sky) * haze, uK), m = mix(1.0, mix(1.0, cov, sky), uK);
          // (the walking route Google draws, in a cyan nothing else in its photographs has, kept as bright as it is: graded
          // for the night with the ground, it went dark and the way was lost)
          vec3 raw = texture2D(uG, vUv).rgb;
          float route = smoothstep(0.32, 0.2, raw.r) * smoothstep(0.62, 0.78, raw.g) * smoothstep(0.72, 0.86, raw.b) * step(raw.b - raw.g, 0.3);
          vec3 own = mix(gFilter(raw), raw, route) * (1.0 - A);
          // Google's sky below Farside's outline of the land (a far shore or ridge a little lower in Google's world): the
          // sky just above it continued down, so no strip of Google's own sky shows along the horizon
          float S2 = 0.0; vec3 above = vec3(0.0);
          if (sky < 0.5) {
            float gs = gSky(vUv);
            // (as far as ~430 px: turning fast, Google's frame trails the view and the strip of its own sky between its
            // horizon and Farside's grew past the 36 px this used to reach, flashing blue along the skyline)
            if (gs > 0.01) for (int k = 1; k <= 30; k++) {
              float fk = float(k); vec2 q = vUv + vec2(0.0, (4.0 * fk + 0.35 * fk * fk) * uPx.y); // finer near the horizon, out to ~430 px
              vec4 t = texture2D(uMap, q);
              if (S2 < 0.001 && t.a > 0.003) {
                float sq = gSky(q), cq = mix(clamp(1.0 - t.a, 0.0, 1.0), 1.0, uSkyOpaque) * sq;
                above = gFilter(texture2D(uG, q).rgb) * (1.0 - mix(1.0, cq, uK)) + t.rgb * uK * mix(1.0, cq, uK);
                S2 = gs * sq;
              }
            }
          }
          gl_FragColor = vec4(mix(own, above, S2), m * (1.0 - S2));
          return;
        }
        // by day the clouds only, fading out toward any building or hill (cut hard at an outline only close to Google's,
        // they read as grey slabs between the towers); at night the whole sky
        // (only just above a roofline, where a taller tower of Google's could rise into them, and fading with height: a
        // margin all round left blobs of Google's own blue sky around every skyline under cloud or at dusk)
        float open = 1.0;
        for (int k = 1; k <= 3; k++) for (int j = -1; j <= 1; j++) {
          float s = smoothstep(0.0005, 0.003, texture2D(uMap, vUv + vec2(float(j) * 5.0, -float(k) * 5.0) * uPx).a);
          open = min(open, mix(1.0, s, 1.0 - float(k - 1) * 0.35));
        }
        float cov = mix(clamp(1.0 - T, 0.0, 1.0) * open, 1.0, uSkyOpaque), haze = clamp(-T, 0.0, 1.0);
        // the sky's colour scaled by how much of it covers Google's (premultiplied); over the ground, its haze and lights
        gl_FragColor = vec4(vec3(mix(1.0, mix(1.0, cov, sky), uK)), mix(1.0, sky * cov + (1.0 - sky) * haze, uK));
      }`,
    transparent: true, depthTest: false, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor,
  });
  const alphaQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), alphaMat); alphaQuad.frustumCulled = false; alphaQuad.renderOrder = 12; alphaQuad.visible = false;
  quad.add(alphaQuad);
  // drawing Google's frame itself, the canvas is opaque: its alpha set to 1 after (the colour left as it is)
  const opaqueQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: 'void main(){ gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); }',
    transparent: true, depthTest: false, depthWrite: false, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.ZeroFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.ZeroFactor,
  }));
  opaqueQuad.frustumCulled = false; opaqueQuad.renderOrder = 13; opaqueQuad.visible = false; quad.add(opaqueQuad);

  // the city at night, drawn a second time with exact positions: sodium light pooled on streets and squares, and a
  // scatter of lit windows on walls; added in the final pass
  const cityRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const cityMat = new THREE.ShaderMaterial({
    uniforms: { map: { value: null as THREE.Texture | null }, uGroundY: { value: 0 }, uDark: { value: 0 }, uCam: { value: new THREE.Vector3() }, uFacade: { value: 0 }, uModelY: { value: 0 }, uNoWin: { value: 0 } },
    // (trees are instanced: each drawn where it stands, not all at the mesh's origin)
    vertexShader: 'varying vec3 vW; varying vec2 vUv;\nvoid main(){ vUv = uv; vec4 p = vec4(position, 1.0);\n#ifdef USE_INSTANCING\np = instanceMatrix * p;\n#endif\nvec4 w = modelMatrix * p; vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: /* glsl */ `
      uniform sampler2D map; uniform float uGroundY, uDark, uFacade, uModelY, uNoWin; uniform vec3 uCam; varying vec3 vW; varying vec2 vUv;
      ${FACADE_GLSL}
      float hash3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      void main(){
        if (uDark > 0.5) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; } // bare ground: hides lights behind it, adds none
        vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (dot(n, uCam - vW) < 0.0) n = -n;
        vec3 alb = texture2D(map, vUv).rgb;
        float hgt = vW.y - uGroundY, dist = length(uCam - vW);
        float street = exp(-max(hgt - 1.0, 0.0) / 3.0) * smoothstep(0.6, 0.92, n.y);
        float wall = 1.0 - smoothstep(0.3, 0.55, abs(n.y));
        // windows: small panes on a storey grid, about one in eight lit; not on trees (green, rough albedo)
        vec3 cell = vW / vec3(3.0, 3.0, 3.0); vec3 f = fract(cell);
        float inWin = step(0.38, f.y) * step(f.y, 0.72) * step(0.35, max(f.x, f.z)) * step(min(f.x, f.z), 0.65);
        float veg = smoothstep(0.0, 0.05, alb.g - max(alb.r, alb.b)) + smoothstep(0.12, 0.05, dot(alb, vec3(0.33)));
        float lit = step(0.87, hash3(floor(cell))) * inWin * wall * step(2.5, hgt) * step(hgt, 80.0) * (1.0 - clamp(veg, 0.0, 1.0));
        // the drawn buildings: their own window layout, about one in four lit (tall towers too)
        // (towers lit in runs of four bays along a floor, an office at a time, and fewer of them: one by one, a speckle)
        if (uFacade > 0.5) {
          vec3 fc; float fw = facadeWin(vW, n, vUv.x + uModelY, vUv.y + uModelY, fc), tall = step(40.0, vUv.y - vUv.x);
          vec3 run = vec3(floor(fc.x / mix(1.0, 4.0, tall)), fc.y, fc.z);
          lit = step(mix(0.74, 0.85, tall), fsHash(run + 3.0)) * fw * wall; cell = fc;
        }
        // street light falls in pools under lamps about 30 m apart, on paving (grey, not green), not over the whole ground
        // (lighting every level surface relit the entire ground pale at dusk and night)
        vec2 lc = floor(vW.xz / 30.0); float pool = 0.0;
        for (int i = -1; i <= 1; i++) for (int j = -1; j <= 1; j++) {
          vec2 c = lc + vec2(float(i), float(j)); vec2 lamp = (c + 0.25 + 0.5 * vec2(hash3(vec3(c, 1.0)), hash3(vec3(c, 2.0)))) * 30.0;
          pool = max(pool, exp(-pow(length(vW.xz - lamp) / 9.0, 2.0)));
        }
        float sat = max(alb.r, max(alb.g, alb.b)) - min(alb.r, min(alb.g, alb.b));
        float paved = smoothstep(0.16, 0.06, sat) * (1.0 - clamp(veg, 0.0, 1.0));
        vec3 sodium = vec3(1.0, 0.6, 0.28) * street * paved * pool * (0.03 + dot(alb, vec3(0.33)) * 0.55);
        // each lit window its own: warm or (now and then) cool, brighter or dimmer, a little brighter at its middle
        if (uNoWin > 0.5) lit = 0.0; // over Google's 3D Maps: its facades aren't ours, drawn windows would float on them
        float wl = 0.22 + 0.28 * hash3(floor(cell) + 13.0);
        vec3 win = mix(vec3(1.0, 0.72, 0.4), vec3(0.78, 0.86, 1.0), step(0.85, hash3(floor(cell) + 7.0))) * lit * wl;
        gl_FragColor = vec4((sodium + win) * exp(-dist / 7000.0), 1.0);
      }`,
  });
  cityMat.extensions = { derivatives: true } as never;
  comp.uniforms.get('uCity')!.value = cityRT.texture;
  const bindMap = (o: THREE.Object3D) => o.traverse((m) => {
    const mesh = m as THREE.Mesh; if (!mesh.isMesh) return;
    mesh.onBeforeRender = (_r, _s, _c, _g, mat) => {
      if (mat !== cityMat) return;
      cityMat.uniforms.map.value = (mesh.userData.cityMap as THREE.Texture | undefined) ?? (mesh.material as THREE.MeshBasicMaterial).map ?? null;
      cityMat.uniforms.uDark.value = mesh.userData.dark ? 1 : 0; cityMat.uniforms.uFacade.value = mesh.userData.facade ? 1 : 0;
      cityMat.uniforms.uModelY.value = mesh.matrixWorld.elements[13]; cityMat.uniformsNeedUpdate = true;
    };
  });

  /** What a ray meets in the world you see: Google's tiles and the buildings drawn where Google has none (you stand
   *  beside those, look past them, and their roofs count as what is under you, just as Google's own). */
  function hitAll(r: THREE.Raycaster) { return fillMesh ? r.intersectObjects([tiles!.group, fillMesh], true) : r.intersectObject(tiles!.group, true); }
  // Roofs from Google's photo: its tiles rendered straight down over the buildings around you (1.2 km square, ~0.6 m a
  // pixel), the drawn buildings and the sky hidden; the facade material shows each roof's own patch of it.
  const ROOF_R = 600, roofBox = new THREE.Vector3(0, 0, ROOF_R);
  const roofRT = new THREE.WebGLRenderTarget(2048, 2048, { generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  roofRT.texture.colorSpace = THREE.SRGBColorSpace;
  const roofCam = new THREE.OrthographicCamera(-ROOF_R, ROOF_R, ROOF_R, -ROOF_R, 1, 30000); roofCam.up.set(0, 0, -1);
  const fillMat = facadeMaterial({ map: roofRT.texture, box: roofBox }), osmMat = facadeMaterial({ map: null, box: roofBox });
  let roofShotAt = 0, roofShots = 0;
  function shootRoofs() {
    if (!tiles || !fillMesh) return;
    roofShotAt = performance.now(); roofShots++;
    const g = ground ?? 0;
    roofCam.position.set(roofBox.x, g + 8000, roofBox.y); roofCam.lookAt(roofBox.x, g, roofBox.y); roofCam.updateMatrixWorld(); roofCam.updateProjectionMatrix();
    const vis = [skyMesh.visible, fillMesh.visible, osm?.group.visible ?? false, treeGrp?.visible ?? false];
    skyMesh.visible = false; fillMesh.visible = false; if (osm) osm.group.visible = false; if (treeGrp) treeGrp.visible = false;
    const prev = { t: renderer.getRenderTarget(), tm: renderer.toneMapping, c: renderer.getClearColor(new THREE.Color()), a: renderer.getClearAlpha(), xr: renderer.xr.enabled };
    renderer.xr.enabled = false; renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(roofRT); renderer.setClearColor(0x6e6c68, 1); renderer.clear(); renderer.render(scene, roofCam);
    renderer.setRenderTarget(prev.t); renderer.toneMapping = prev.tm; renderer.setClearColor(prev.c, prev.a); renderer.xr.enabled = prev.xr;
    skyMesh.visible = vis[0]; fillMesh.visible = vis[1]; if (osm) osm.group.visible = vis[2]; if (treeGrp) treeGrp.visible = vis[3];
  }
  // Trees where Farside draws the buildings (Google's 3D has its own): planted once per place, within 500 m
  let treeGrp: THREE.Group | null = null, treesFor = '';
  function plantTrees() {
    const key = `${at.lat},${at.lon}`, o = osm; if (treesFor === key || !o) return; treesFor = key;
    loadTrees(at.lat, at.lon, 500).then((list) => {
      if (osm !== o || !list.length) return;
      const g = treeMeshes(list, (x, z) => { const h = o.heightAt(x, z); return h === null ? null : h - drop(Math.hypot(x, z)); });
      g.position.y = source === 'hybrid' ? nearOffset : 0; bindMap(g); scene.add(g); treeGrp = g;
      console.info(`[farside] ${list.length} trees planted from OpenStreetMap (via Overture)`);
    });
  }
  function dropTrees() { if (treeGrp) { scene.remove(treeGrp); treeGrp.traverse((m) => (m as THREE.Mesh).geometry?.dispose()); treeGrp = null; } treesFor = ''; }
  let spotVer = -1, spotAt = 0;
  /** The nearest point within 90 m that is at least 12 m from every building (or the roomiest one there is). */
  function osmSpot(o: OsmWorld) {
    const near = o.buildings.filter((b) => b.pts.some((p) => Math.hypot(p.x, p.z) < 160));
    if (!near.length) { eyeXZ.set(0, 0); return; }
    const inside = (ring: { x: number; z: number }[], x: number, z: number) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const a = ring[i], b = ring[j]; if ((a.z > z) !== (b.z > z) && x < ((b.x - a.x) * (z - a.z)) / (b.z - a.z) + a.x) c = !c; } return c; };
    const segD = (x: number, z: number, a: { x: number; z: number }, b: { x: number; z: number }) => { const dx = b.x - a.x, dz = b.z - a.z, L = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / L)); return Math.hypot(x - a.x - t * dx, z - a.z - t * dz); };
    const room = (x: number, z: number) => {
      let m = 40;
      for (const b of near) {
        if (inside(b.pts, x, z)) return -1;
        for (let i = 0; i < b.pts.length; i++) m = Math.min(m, segD(x, z, b.pts[i], b.pts[(i + 1) % b.pts.length]));
      }
      return m;
    };
    const h0 = o.heightAt(0, 0);
    let best = { x: 0, z: 0, r: room(0, 0) };
    if (best.r >= 12) { eyeXZ.set(0, 0); return; }
    for (let r = 6; r <= 90 && best.r < 12; r += 6) for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r, h = o.heightAt(x, z);
      if (h !== null && h < -1) continue; // not out on the water
      if (h !== null && h0 !== null && Math.abs(h - h0) > 15) continue; // not up the hillside (the view went into the slope)
      const m = room(x, z); if (m > best.r) best = { x, z, r: m };
    }
    eyeXZ.set(best.x, best.z);
  }
  /** The free world's own buildings (offline, or where Google can't be had): the same facades, roofs from their colours. */
  const osmMesh = (m: THREE.Mesh) => { if (m.name === 'osm-buildings') { m.material = osmMat; m.userData.facade = true; } bindMap(m); };

  // ground and skyline
  let ground: number | null = null, steadyN = 0, probeN = 0, eyeUp = 0, eyeLift = 0, datum: number | null = null, datumN = 0;
  const pickedXZ = new THREE.Vector2(), settledFor = new THREE.Vector2(NaN, NaN), settledXZ = new THREE.Vector2(NaN, NaN); let pushN = 0, settledG = NaN;
  const eyeXZ = new THREE.Vector2(); // where you stand, if the exact point is inside a building (beside it, in the open)
  const ray = new THREE.Raycaster();
  // a second, unseen camera looking straight down from the eye: tiles load for what is in view, and the street under
  // you is out of view when you look at the horizon. Without it the first coarse tile can be taken for the ground,
  // which lifts the eye, which keeps the street out of view for good (seen in Riga: stuck 95 m up).
  const downCam = new THREE.PerspectiveCamera(120, 1, 1, 1e5); downCam.up.set(0, 0, -1); let downResNow = 384;
  const skyline = new Float32Array(BINS).fill(-1); let scanBin = 0; // Google's part of the skyline
  const camAt = new THREE.Vector3();
  const eye = () => new THREE.Vector3(eyeXZ.x, (ground ?? 0) + eyeUp + eyeLift, eyeXZ.y);
  // Walking (navigation): the eye moves within the place instead of the place being built again. The ground follows the
  // terrain from where the walk began (Google's ground there, plus how much the terrain rises or falls since), and the
  // ground probe no longer picks a spot near the place's centre.
  let walk: { g0: number; h0: number } | null = null;
  const terrainH = (x: number, z: number) => (osm?.ready ? osm.heightAt(x, z) : null);
  function walkGround() {
    if (!walk) return;
    const h = terrainH(eyeXZ.x, eyeXZ.y);
    if (h !== null) ground = walk.g0 + (Math.max(h, 0) - walk.h0);
    eyeLift = 0;
  }
  // the street, not the roof or spire you might be standing next to (and on a summit, the summit)
  function probeGround() {
    if (!tiles || probeN++ % 20 || walk) return;
    // 24 probes on rings out to 150 m, cast from above the highest mountains (a probe starting inside a summit
    // found the mountain's underside)
    const pts: { x: number; z: number; y: number; top: number }[] = [];
    for (let i = 0; i < 25; i++) {
      const r = i === 0 ? 0 : [40, 90, 150][(i - 1) % 3], a = (i / 24) * Math.PI * 2 * 2.618;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      ray.set(new THREE.Vector3(x, 9500, z), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
      const hs = hitAll(ray);
      if (hs.length) pts.push({ x, z, y: hs[hs.length - 1].point.y, top: hs[0].point.y });
    }
    if (pts.length < 5) return;
    let low: number;
    const terr = osm?.terrainDone ? osm : null, t0 = terr?.heightAt(0, 0);
    if (terr && t0 != null) {
      // with the terrain known: Google's surface minus the terrain is the datum offset plus whatever stands on the
      // ground (roofs, trees). A low percentile of that is the datum, so your ground is the terrain under you plus
      // it: the street in an old town, and the top on a summit (a ring's lowest point would be down its slopes)
      const res = pts.map((p) => { const h = terr.heightAt(p.x, p.z); return h == null ? NaN : p.y - h; }).filter(isFinite).sort((x, y) => x - y);
      if (res.length < 5) return;
      // Google's ellipsoid heights sit within ~110 m of sea level, so a residual beyond that is a coarse first tile, not
      // the ground (Hallstatt read 1,415 m for five seconds over a lake shore at 511 m, and tiles loaded for that view)
      low = t0 + Math.min(res[Math.floor(res.length * 0.15)], 120);
    } else {
      const hs2 = pts.map((p) => p.y).sort((x, y) => x - y);
      low = hs2[Math.floor(hs2.length * 0.15)]; // a low percentile: streets, not a hole or the river
    }
    // the datum (Google's heights minus sea level, ~the geoid) varies slowly: measured 1.5 and 3 km out, where the
    // smoothed terrain is accurate, not where you stand (on a spike like Corcovado it was off by a hundred metres and
    // more, and every label's angle with it)
    if (terr && datumN++ % 10 === 0) {
      const d: number[] = [];
      for (let i = 0; i < 16; i++) {
        const r = i % 2 ? 3000 : 1500, a = (i / 16) * Math.PI * 2 + 0.2, x = Math.cos(a) * r, z = Math.sin(a) * r;
        ray.set(new THREE.Vector3(x, 9500, z), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
        const h = ray.intersectObject(tiles.group, true)[0], tg = terr.heightAt(x, z);
        if (h && tg != null) d.push(h.point.y - Math.max(tg, 0));
      }
      if (d.length >= 6) { d.sort((x, y) => x - y); datum = d[Math.floor(d.length * 0.25)]; }
    }
    // never below the real surface right around you: on a pinnacle (Corcovado) the smoothed terrain stays high toward
    // the cliffs, the datum came out hundreds of metres low and the eye sat inside the mountain
    const inner = pts.filter((p) => Math.hypot(p.x, p.z) <= 45).map((p) => p.top);
    // (a pinnacle stands at most a few hundred metres above the smoothed terrain: beyond that it is a coarse first tile)
    if (inner.length >= 3) low = Math.max(low, Math.min(Math.min(...inner) - 2, t0 != null ? t0 + 270 : Infinity));
    // detail refines over time: always take the latest
    // while the place is being built (unseen) take each new measure as it comes: the first tiles are coarse (Hallstatt's
    // ground came out 2.8 km up) and easing down from there loaded tiles for an eye in the air for ten seconds. Once
    // you are in, refine gently.
    steadyN = ground !== null && Math.abs(low - ground) < 2 ? steadyN + 1 : 0;
    ground = ground === null || !shownHere ? low : ground + (low - ground) * 0.5;
    // The exact point is inside or under something (the Opera House, a museum's petals, a statue's plinth): stand
    // beside it, at the nearest open ground (nothing over the surface there), the way a person would. Only if there is
    // none, the eye goes on top of what is there instead of looking out from inside the model.
    const open = (p: { top: number; y: number }) => p.top - p.y < 2.5 && p.top < ground! + 5;
    let here = pts.find((p) => p.x === eyeXZ.x && p.z === eyeXZ.y);
    if (!here && (eyeXZ.x || eyeXZ.y)) { // a spot further out, chosen earlier: still open?
      ray.set(new THREE.Vector3(eyeXZ.x, 9500, eyeXZ.y), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
      const hs = hitAll(ray);
      if (hs.length) here = { x: eyeXZ.x, z: eyeXZ.y, y: hs[hs.length - 1].point.y, top: hs[0].point.y };
    }
    // chosen again now and then while the place is built (a tower that loaded later is seen then); once you are in, only
    // when where you stand turns out to be inside something (re-choosing moved the view 300 m after landing in Madona)
    // only once the ground has stopped changing: picked on coarse first tiles the spot moved again and again as detail came
    // in, every move a new view to load (Hallstatt fell from 92% loaded back to 65%)
    if (steadyN < 3 && !shownHere) { /* keep the spot until the ground is known */ }
    else if (!here || !open(here) || (!shownHere && probeN % 400 === 1)) {
      // the nearest open spot, preferring one without a tower right beside it (a facade filling the view)
      let all = pts;
      // a tower within 80 m of a spot (looked for with its own rays: the sample points are too sparse to find one)
      const tallMemo = new Map<string, boolean>();
      const tallBeside = (c: { x: number; z: number }) => {
        const key = `${c.x},${c.z}`; if (tallMemo.has(key)) return tallMemo.get(key)!;
        let tall = false;
        for (let i = 0; i < 12 && !tall; i++) {
          const r = i % 2 ? 80 : 45, a = (i / 12) * Math.PI * 2;
          ray.set(new THREE.Vector3(c.x + Math.cos(a) * r, 9500, c.z + Math.sin(a) * r), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
          const h = hitAll(ray)[0]; if (h && h.point.y > ground! + 25) tall = true;
        }
        tallMemo.set(key, tall); return tall;
      };
      // the nearest open spot without a tower beside it (checked nearest first, only until one is found)
      // how far you could see from a spot before a wall: the first ring (8, 16, 28 m) where something tall stands
      const clearance = (c: { x: number; z: number }) => {
        for (const r of [8, 16, 28]) for (let i = 0; i < 8; i++) {
          const a = (i / 8) * Math.PI * 2;
          ray.set(new THREE.Vector3(c.x + Math.cos(a) * r, 9500, c.z + Math.sin(a) * r), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
          const h = hitAll(ray)[0]; if (h && h.point.y > ground! + 15) return r;
        }
        return 40;
      };
      const pick = () => {
        const open1 = all.filter(open).sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
        const clear = open1.find((p) => !tallBeside(p));
        if (clear) return clear;
        // towers everywhere (Midtown): the middle of the street or square, not against a facade that fills the view
        let best = open1[0], bs = -Infinity;
        for (const p of open1.slice(0, 12)) { const sc = clearance(p) - Math.hypot(p.x, p.z) / 40; if (sc > bs) { bs = sc; best = p; } }
        return best;
      };
      let c = pick();
      // every open spot nearby is beside a tower (Marina Bay Sands): look further out, to 300 m, for open ground
      if (!c || tallBeside(c)) {
        const far: typeof pts = [];
        for (let i = 0; i < 24; i++) {
          const r = i % 2 ? 300 : 220, a = (i / 24) * Math.PI * 2, x = Math.cos(a) * r, z = Math.sin(a) * r;
          ray.set(new THREE.Vector3(x, 9500, z), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
          const hs = hitAll(ray);
          if (hs.length) far.push({ x, z, y: hs[hs.length - 1].point.y, top: hs[0].point.y });
        }
        all = [...pts, ...far]; c = pick();
      }
      if (c) { eyeXZ.set(c.x, c.z); pickedXZ.set(c.x, c.z); }
    }
    // a facade a few metres away fills half the view, and any photo smears that close: before arrival, the eye takes the
    // point within 15 m of the chosen spot with the most room around it at eye height (the middle of the street), looked
    // for in one go whenever the spot is chosen anew (eased toward bit by bit, it was still beside the wall on arrival)
    if (!shownHere && steadyN >= 3 && (pickedXZ.x !== settledFor.x || pickedXZ.y !== settledFor.y || eyeXZ.x !== settledXZ.x || eyeXZ.y !== settledXZ.y || Math.abs(ground - settledG) > 3)) {
      settledFor.copy(pickedXZ); settledG = ground; pushN++;
      const room = (x: number, z: number) => {
        const e = new THREE.Vector3(x, ground! + eyeUp, z); let m = 30;
        for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; ray.set(e, new THREE.Vector3(Math.sin(a), 0, -Math.cos(a))); ray.near = 0; ray.far = 30; const h = hitAll(ray)[0]; if (h) m = Math.min(m, h.distance); }
        ray.far = Infinity; return m;
      };
      let bx = pickedXZ.x, bz = pickedXZ.y, br = room(bx, bz);
      if (br < 20) for (let dx = -15; dx <= 15; dx += 5) for (let dz = -15; dz <= 15; dz += 5) {
        if (Math.hypot(dx, dz) > 15.5 || (!dx && !dz)) continue;
        const x = pickedXZ.x + dx, z = pickedXZ.y + dz;
        ray.set(new THREE.Vector3(x, 9500, z), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
        const t2 = hitAll(ray)[0]?.point.y; if (t2 !== undefined && t2 > ground + 5) continue; // not on a roof
        const r = room(x, z) - Math.hypot(dx, dz) * 0.05; if (r > br + 1) { br = r; bx = x; bz = z; }
      }
      eyeXZ.set(bx, bz); settledXZ.set(bx, bz);
    }
    ray.set(new THREE.Vector3(eyeXZ.x, 9500, eyeXZ.y), new THREE.Vector3(0, -1, 0)); ray.near = 0; ray.far = 11000;
    const top = hitAll(ray)[0]?.point.y;
    const eyeY = ground + eyeUp;
    eyeLift = top !== undefined && top > eyeY - 1 ? top + 3 - eyeY : 0;
  }
  // Arriving facing a wall (north from a street canyon in Midtown): while the place is still unseen, once where you stand
  // is settled, the view is turned down the longest clear line of sight, so you arrive looking along the street, and
  // the tiles that load are the ones you will see. Only when straight ahead is blocked close by.
  let facedAt = 0, openWant: THREE.Vector3 | null = null;
  const fwdV = new THREE.Vector3();
  function lookOpen(camQ: THREE.Quaternion) {
    // looked at again every second while the place loads (the tower ahead may not have loaded at the first look), never
    // once the view is complete: a turn then would reveal tiles that had not loaded
    if (shownHere || wholeHere || steadyN < 3 || ground === null || !tiles || performance.now() - facedAt < 1000) return;
    facedAt = performance.now();
    const e = eye();
    const free = (d: THREE.Vector3) => { ray.set(e, d); ray.near = 0; ray.far = 400; const h = hitAll(ray)[0]; return h ? h.distance : 400; };
    fwdV.set(0, 0, -1).applyQuaternion(camQ); fwdV.y = 0; if (fwdV.lengthSq() < 1e-6) return; fwdV.normalize();
    const ahead = free(fwdV);
    if (ahead >= 120) return;
    // the longest clear line with room either side of it too (straight down a street along one wall left that wall,
    // seen at a slant from a few metres, filling half the view)
    const F = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return free(new THREE.Vector3(Math.sin(a), 0, -Math.cos(a))); });
    let best: THREE.Vector3 | null = null, bestD = 0, bestS = 0;
    for (let i = 0; i < 24; i++) {
      const sc = F[i] + 0.6 * Math.min(F[(i + 1) % 24], F[(i + 23) % 24]);
      if (sc > bestS) { bestS = sc; bestD = F[i]; const a = (i / 24) * Math.PI * 2; best = new THREE.Vector3(Math.sin(a), 0, -Math.cos(a)); }
    }
    if (best && bestD > ahead * 1.5) openWant = best.setY(0.04).normalize();
  }

  function scanSkyline() {
    if (!tiles || ground === null) return;
    for (let n = 0; n < 2; n++) {
      const b = scanBin = (scanBin + 7) % BINS, az = (b + 0.5) * DEG;
      let lo = -2 * DEG, hi = 40 * DEG;
      // in the hybrid Google's near tiles are hidden, so they don't count: only what lies beyond the near radius
      const hits = (el: number) => { const d = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)); ray.set(eye(), d); ray.near = nearShown() ? NEAR_M : 0; ray.far = 6000; const h = hitAll(ray).length > 0; ray.near = 0; return h; };
      if (!hits(lo)) { skyline[b] = -1; continue; }
      for (let i = 0; i < 9; i++) { const m = (lo + hi) / 2; if (hits(m)) lo = m; else hi = m; }
      skyline[b] = lo;
    }
  }

  const credit = document.createElement('div'); credit.id = 'map-credit'; credit.hidden = true; document.body.append(credit);
  let creditT = 0;

  /** In the hybrid: the free near world is placed and showing (so Google's near tiles are hidden). */
  const nearShown = () => false; // Google's own ground near you is shown (see NEAR_M)
  const sph = new THREE.Box3(), sphS = new THREE.Sphere();
  /** Hides Google's tiles that lie within the near radius (they stay loaded: the ground is still measured on them). */
  function cutNear() {
    if (!tiles) return;
    const on = nearShown();
    for (const c of tiles.group.children) {
      if (!on) { c.visible = true; continue; }
      let s = c.userData.bound as THREE.Sphere | undefined;
      if (!s) { c.updateWorldMatrix(true, true); sph.setFromObject(c); if (sph.isEmpty()) continue; s = c.userData.bound = sph.getBoundingSphere(sphS).clone(); }
      c.visible = Math.hypot(s.center.x, s.center.z) + s.radius > NEAR_M + 60;
    }
  }
  // the route's band on the free world's terrain (see setRoute)
  let routeWant: { local: { x: number; z: number }[] } | null = null, routeMesh: THREE.Mesh | null = null;
  function buildRouteMesh() {
    if (routeMesh) { scene.remove(routeMesh); routeMesh.geometry.dispose(); (routeMesh.material as THREE.Material).dispose(); routeMesh = null; }
    const pts = routeWant?.local; if (!pts || pts.length < 2 || !osm?.terrainDone) return;
    // a point every 3 m, so the band follows the ground between the route's corners
    const dense: { x: number; z: number }[] = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 3));
      for (let k = 0; k < n; k++) dense.push({ x: a.x + ((b.x - a.x) * k) / n, z: a.z + ((b.z - a.z) * k) / n });
    }
    dense.push(pts[pts.length - 1]);
    const half = 1.6, pos = new Float32Array(dense.length * 6), idx: number[] = [];
    for (let i = 0; i < dense.length; i++) {
      const p = dense[i], q = dense[Math.min(dense.length - 1, i + 1)], o = dense[Math.max(0, i - 1)];
      let dx = q.x - o.x, dz = q.z - o.z; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L;
      // (the free world's ground is bent down with the Earth's curvature: the band too)
      const y = Math.max(osm.heightAt(p.x, p.z) ?? 0, 0) - drop(Math.hypot(p.x, p.z)) + 0.7;
      pos.set([p.x - dz * half, y, p.z + dx * half, p.x + dz * half, y, p.z - dx * half], i * 6);
      if (i) { const a = (i - 1) * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
    const m = new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(0.22, 0.45, 0.98, THREE.SRGBColorSpace), transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    routeMesh = new THREE.Mesh(g, m); routeMesh.name = 'walk-route'; routeMesh.frustumCulled = false; routeMesh.renderOrder = 5;
    scene.add(routeMesh);
  }
  function dropOsm() { dropTrees(); if (osm) { scene.remove(osm.group); osm.dispose(); osm = null; } oSky.fill(-1); tSky.fill(-1); skyEye = NaN; skyVer = -1; dropFill(); }
  // Where Google has no 3D model (most small towns: satellite imagery draped on the terrain, buildings melted flat), the
  // OpenStreetMap buildings stand on Google's ground instead. Decided building by building: a free building is drawn
  // only where Google's own surface is flat at its footprint. (Decided once for the whole place, a misjudged sample
  // filled grey blocks in among Google's own towers at Times Square.) Where most buildings already stand in Google's
  // world, none are added: it has the place in 3D, and the odd flat spot is a park or a tile still refining.
  let fill: { state: 'unknown' | 'covered' | 'filled'; t: number; why?: string } = { state: 'unknown', t: 0 };
  let lowSince = 0, roofs: Record<number, THREE.Color | null> = {}, riseK: number[] = [], chk: { flat: boolean | null; t: number }[] = [], order: number[] = [], orderN = -1, fillMesh: THREE.Group | null = null, fillKey = '';
  function dropFill() {
    if (fillMesh) { scene.remove(fillMesh); fillMesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); fillMesh = null; }
    chk = []; riseK = []; roofs = {}; lowSince = 0; order = []; orderN = -1; fillKey = ''; fill = { state: 'unknown', t: 0 };
  }
  const dropCheckCam = () => { /* the cameras all round load every way now (roundAbout) */ };
  const down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3();
  /**
   * How far Google's surface inside a footprint rises above Google's own ground just outside it (the lowest of a ring of
   * points around it: a street or a yard). Against the free terrain instead, a few metres' difference between the two
   * datums made every building "stand", Madona's flat imagery included. Null until the tiles there are in.
   */
  const surfAt = (x: number, z: number) => { ray.set(from.set(x, 9500, z), down); ray.near = 0; ray.far = 11000; const h = ray.intersectObject(tiles!.group, true)[0]; ray.far = Infinity; return h ? h.point.y : null; };
  // the aerial photo's colour at a point of Google's surface (each texture read once, shrunk to 32 px)
  const texPix = new WeakMap<object, Uint8ClampedArray | null>();
  const pixCv = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(32, 32) : null, pixG = pixCv?.getContext('2d', { willReadFrequently: true }) ?? null;
  function photoAt(x: number, z: number): THREE.Color | null {
    ray.set(from.set(x, 9500, z), down); ray.near = 0; ray.far = 11000;
    const h = ray.intersectObject(tiles!.group, true)[0]; ray.far = Infinity;
    const map = ((h?.object as THREE.Mesh | undefined)?.material as THREE.MeshBasicMaterial | undefined)?.map, img = map?.image as CanvasImageSource | undefined;
    if (!h?.uv || !map || !img || !pixG) return null;
    let px = texPix.get(img as object);
    if (px === undefined) { try { pixG.clearRect(0, 0, 32, 32); pixG.drawImage(img, 0, 0, 32, 32); px = pixG.getImageData(0, 0, 32, 32).data; } catch { px = null; } texPix.set(img as object, px); }
    if (!px) return null;
    const u = THREE.MathUtils.clamp(Math.floor(h.uv.x * 32), 0, 31), v = THREE.MathUtils.clamp(Math.floor((map.flipY ? 1 - h.uv.y : h.uv.y) * 32), 0, 31), k = (v * 32 + u) * 4;
    return new THREE.Color().setRGB(px[k] / 255, px[k + 1] / 255, px[k + 2] / 255, THREE.SRGBColorSpace);
  }
  function googleRise(b: { pts: { x: number; z: number }[] }): number | null {
    let cx = 0, cz = 0; for (const p of b.pts) { cx += p.x; cz += p.z; } cx /= b.pts.length; cz /= b.pts.length;
    let rad = 0; for (const p of b.pts) rad = Math.max(rad, Math.hypot(p.x - cx, p.z - cz));
    const n = b.pts.length;
    let top: number | null = null;
    for (const [x, z] of [[cx, cz], ...[0, Math.floor(n / 3), Math.floor((2 * n) / 3)].map((i) => [(cx + b.pts[i].x) / 2, (cz + b.pts[i].z) / 2])]) {
      const y = surfAt(x, z); if (y !== null && (top === null || y > top)) top = y;
    }
    if (top === null) return null;
    let gnd: number | null = null; const R = rad + 7;
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2, y = surfAt(cx + Math.cos(a) * R, cz + Math.sin(a) * R); if (y !== null && (gnd === null || y < gnd)) gnd = y; }
    return gnd === null ? null : top - gnd;
  }
  function checkFill() {
    if (!tiles || !osm || source !== 'hybrid' || ground === null) return;
    const now = performance.now();
    // at arrival detail or finer (a dense city's coarse first view melts real towers flat): decided once that is in
    if (!wholeHere || now - wholeAt < 600) return;
    // decided before you arrive, or not at all: measured after arrival, while the detail is still streaming in, Google's
    // towers are flat for a moment and Times Square was covered in drawn glass blocks. Undecided by then: Google's own.
    // undecided at arrival: only a clear, settled "no 3D here" may still fill in (a town left bare is worse than its
    // buildings arriving a moment late); anything less stays Google's own (a misread once covered Midtown in glass)
    const late = shownHere && fill.state === 'unknown';
    if ((tiles as unknown as { errorTarget: number }).errorTarget >= 18) { fill.why = 'coarse view'; return; }
    // only on settled tiles: mid-download, Google's towers are coarse stand-ins and the whole of Midtown measured flat
    { const st = (tiles as unknown as { stats: Record<string, number> }).stats, pend = (st.queued ?? 0) + (st.downloading ?? 0) + (st.parsing ?? 0), done = st.loaded ?? 0;
      if (done < 50 || pend > done * 0.25) { fill.why = `loading ${pend}/${done}`; return; } }
    const B = osm.buildings;
    while (chk.length < B.length) chk.push({ flat: null, t: 0 });
    if (orderN !== B.length) { // the buildings within 450 m, nearest first
      orderN = B.length;
      order = B.map((b, i) => ({ i, d: Math.hypot(b.pts[0].x, b.pts[0].z), h: b.top - b.base })).filter((o) => o.d < 450 && o.h >= 3).sort((p, q) => p.d - q.d).map((o) => o.i);
    }
    if (!order.length) { fill.why = 'no buildings near (yet)'; return; } // open country, or not loaded: the arrival doesn't wait for long
    let budget = 8; // each is ten ray casts into the tiles: a few per frame
    for (const i of order) {
      const c = chk[i];
      // before arrival every one once; after it, a look again now and then as the detail refines (removals only:
      // nothing rises out of the ground once you are there)
      if (c.flat !== null && (fill.state !== 'unknown' ? !c.flat || now - c.t < 5000 : now - c.t < 1500)) continue;
      if (budget-- <= 0) break;
      const b = B[i], r = googleRise(b); c.t = now;
      if (r === null) continue; // not loaded there yet
      // a building Google has stands most of its height above the street; draped imagery rises a metre or two
      const flatNow = r < Math.max(3, (b.top - b.base) * 0.5);
      riseK[i] = Math.min(1, Math.max(0, r) / Math.max(3, b.top - b.base));
      // until the decision is made (before arrival, or just after it where a dense city's coarse first view delayed it)
      // each answer stands; after it, only removals
      if (fill.state === 'unknown') c.flat = flatNow; else if (c.flat === null) c.flat = false; else if (!flatNow) c.flat = false;
    }
    let decided = 0, stand = 0, rk = 0;
    for (const i of order) { const f = chk[i].flat; if (f !== null) { decided++; if (!f) stand++; rk += riseK[i] ?? 0; } }
    // how much of their height the buildings stand in Google's world, on average: ~0.9 where Google has the town in 3D,
    // ~0.2 on draped imagery (a coarse terrain bump lifts some of them a few metres by chance)
    const has3d = rk / Math.max(1, decided);
    fill.why = `${decided}/${order.length} checked, ${stand} stand, rise ${has3d.toFixed(2)}`;
    // decided once the answer is plain (a clear sample of the nearest buildings), or once most have been checked
    // "no 3D here" must hold twice, seconds apart (Google's 3D is certain once seen; its absence, only when it stays)
    const lowNow = has3d < 0.4 && decided >= Math.min(60, order.length);
    if (lowNow && !lowSince) lowSince = now; else if (!lowNow) lowSince = 0;
    const trustLow = has3d >= 0.4 || (lowSince > 0 && now - lowSince > 3000);
    const plain = decided >= Math.min(60, order.length) && (has3d > 0.7 || (has3d < 0.3 && trustLow));
    if (late && !(has3d < 0.25 && trustLow && decided >= Math.min(60, order.length))) {
      if (now - shownAt > 20000) { fill.state = 'covered'; fill.why = 'undecided after arrival: Google only'; }
      return;
    }
    if (fill.state === 'unknown' && (plain || (trustLow && (decided >= order.length * 0.9 || (decided >= order.length * 0.5 && now - wholeAt > 5000))))) fill.state = 'covered';
    if (fill.state === 'unknown') return;
    // Google has the place in 3D: add nothing
    // Google has the town in 3D: add nothing; Google has none: every building (the noise would leave gaps); mixed (a
    // 3D centre, flat outskirts): building by building
    const show = has3d > 0.6 ? [] : has3d < 0.4 ? order.filter((i) => fill.state === 'unknown' || chk[i].flat !== null) : order.filter((i) => chk[i].flat === true);
    fill.state = show.length ? 'filled' : 'covered';
    if (has3d < 0.4 && show.length) plantTrees();
    const key = show.join(',');
    if (key === fillKey) return;
    fillKey = key;
    if (fillMesh) { scene.remove(fillMesh); fillMesh.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); fillMesh = null; }
    if (!show.length) return;
    // in 120 m blocks: a ray tests only the blocks it passes (one mesh of thousands of buildings cost every ground probe)
    const cells = new Map<string, typeof B>();
    for (const i of show) {
      const b = B[i]; let cx = 0, cz = 0; for (const p of b.pts) { cx += p.x / b.pts.length; cz += p.z / b.pts.length; }
      if (!(i in roofs)) roofs[i] = photoAt(cx, cz);
      const key = `${Math.floor(cx / 120)},${Math.floor(cz / 120)}`;
      if (!cells.has(key)) cells.set(key, []);
      cells.get(key)!.push({ ...b, roof: roofs[i] } as (typeof B)[number]);
    }
    const fm = new THREE.Group(); fm.name = 'fill-buildings'; fm.position.y = nearOffset;
    for (const list of cells.values()) {
      const m = buildingMesh(list) as unknown as THREE.Mesh; (m.material as THREE.Material).dispose(); m.material = fillMat; m.userData.facade = true;
      m.frustumCulled = true; m.geometry.computeBoundingSphere(); fm.add(m);
    }
    bindMap(fm); scene.add(fm); fillMesh = fm;
    fm.updateMatrixWorld(); shootRoofs();
    console.info(`[farside] ${show.length} OpenStreetMap buildings where Google's ground is flat (${stand} of ${decided} stand in Google's world)`);
  }
  function dropGoogle() {
    clearTimeout(googleTimer);
    if (tiles) { scene.remove(tiles.group); tiles.dispose(); tiles = null; }
  }
  function useOsm() {
    dropOsm();
    source = 'osm'; failed = false; ready = false; loadedK = 0; ground = null; skyline.fill(-1); nearOffset = 0;
    osm = osmWorld(at.lat, at.lon, { onMesh: osmMesh });
    scene.add(osm.group);
  }
  /** Google's tiles can't be had (refused, out of credit, or no answer in time): the free world everywhere instead. */
  // Google's raw tiles refused (an EEA-billed project): its 3D Maps viewer instead, for the rest of the session; the free
  // world is drawn unseen as the mask of where the ground is (and is what you see if the viewer can't be had either)
  // Is a sight line blocked by one of the free world's buildings? Walked along the line over a grid of their outlines
  // (casting rays at every triangle of the town's meshes, three times a frame for the labels, took 85% of the time)
  let bGrid: { n: number; cells: Map<number, Building[]> } | null = null;
  const CELL = 40, cellKey = (i: number, j: number) => i * 100003 + j;
  const toB = new THREE.Matrix4(), bo = new THREE.Vector3(), bd = new THREE.Vector3();
  function blockedByBuilding(origin: THREE.Vector3, dir: THREE.Vector3, far: number) {
    if (!osm) return false;
    const list = osm.buildings;
    if (!bGrid || bGrid.n !== list.length) {
      const cells = new Map<number, Building[]>();
      for (const b of list) {
        let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (const q of b.pts) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); z0 = Math.min(z0, q.z); z1 = Math.max(z1, q.z); }
        for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
          const k = cellKey(i, j); let c = cells.get(k); if (!c) cells.set(k, (c = [])); c.push(b);
        }
      }
      bGrid = { n: list.length, cells };
    }
    // into the buildings' own frame (the meshes' vertices are their outlines and heights)
    let mesh: THREE.Object3D | null = null; osm.group.traverse((o) => { if (!mesh && o.name === 'osm-buildings') mesh = o; });
    if (!mesh) return false;
    toB.copy((mesh as THREE.Object3D).matrixWorld).invert();
    bo.copy(origin).applyMatrix4(toB); bd.copy(dir).transformDirection(toB);
    // (not the landmark's own building: a basilica 200 m long stands in front of its own middle)
    const inB = (b: Building, x: number, z: number) => { const P = b.pts; let r = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) { const a = P[i], e = P[j]; if ((a.z > z) !== (e.z > z) && x < ((e.x - a.x) * (z - a.z)) / (e.z - a.z) + a.x) r = !r; } return r; };
    const ex = bo.x + bd.x * (far + 60), ez = bo.z + bd.z * (far + 60);
    const step = 6, n = Math.min(Math.ceil(Math.min(far, 4000) / step), 700);
    for (let s = 1; s <= n; s++) {
      const t = s * step, x = bo.x + bd.x * t, y = bo.y + bd.y * t, z = bo.z + bd.z * t;
      const c = bGrid.cells.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL))); if (!c) continue;
      for (const b of c) {
        if (y > b.top || y < b.base) continue;
        if (inB(b, x, z) && !inB(b, ex, ez)) return true;
      }
    }
    return false;
  }
  let gTex: THREE.Texture | null = null;
  // Google's sky colour by height above the horizon (-20° to 90°, a bin a degree), measured from a small copy of its
  // frame every few frames: the median of the smooth, sky-blue samples at each height
  const LUT_N = 110, lutData = new Uint8Array(LUT_N * 4), lut = new THREE.DataTexture(lutData, LUT_N, 1);
  lut.magFilter = lut.minFilter = THREE.LinearFilter; alphaMat.uniforms.uLut.value = lut;
  const skyCv = document.createElement('canvas'); skyCv.width = 128; skyCv.height = 72;
  const skyG = skyCv.getContext('2d', { willReadFrequently: true })!;
  let lutN = 0, lutOk = false; const lutV = new THREE.Vector3();
  /** Google's skyline by direction (radians above the horizon; -9 = not seen yet), measured from its frame. */
  let nightLight = (() => { try { return localStorage.getItem('fs-nightlight') === 'on'; } catch { return false; } })(); // see nightLight in the API
  const gSky = new Float32Array(BINS).fill(-9);
  (window as unknown as { __gSky?: Float32Array; __tSky?: Float32Array }).__gSky = gSky; // test hooks
  (window as unknown as { __tSky?: Float32Array }).__tSky = tSky;
  const gSkyAt = new THREE.Vector2();
  const lutQ = new THREE.Quaternion();
  function measureSky(gf: HTMLCanvasElement) {
    const W = skyCv.width, H = skyCv.height;
    try { skyG.drawImage(gf, 0, 0, W, H); } catch { lutOk = false; return; }
    const d = skyG.getImageData(0, 0, W, H).data, bins: number[][][] = Array.from({ length: LUT_N }, () => []);
    camera.updateMatrixWorld();
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = (y * W + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
      if (!(b - r > 50 && g - r < 75 && r > 35 && g <= b)) continue;
      let rough = 0;
      for (const j of [i - 4, i + 4, i - W * 4, i + W * 4]) rough = Math.max(rough, Math.abs(d[j] - r), Math.abs(d[j + 1] - g), Math.abs(d[j + 2] - b));
      if (rough > 10) continue;
      lutV.set(((x + 0.5) / W) * 2 - 1, 1 - ((y + 0.5) / H) * 2, 1).applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
      const bin = Math.round(THREE.MathUtils.radToDeg(Math.asin(THREE.MathUtils.clamp(lutV.y, -1, 1))) + 20);
      if (bin >= 0 && bin < LUT_N) bins[bin].push([r, g, b]);
    }
    const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
    const got: (number[] | null)[] = bins.map((b) => (b.length >= 3 ? [0, 1, 2].map((c) => med(b.map((p) => p[c]))) : null));
    const idx = got.map((g, i) => (g ? i : -1)).filter((i) => i >= 0);
    lutOk = idx.length > 0; if (!lutOk) return;
    for (let i = 0; i < LUT_N; i++) {
      // heights with no sky in view: the nearest measured one (the gradient flattens toward the horizon and overhead)
      let g = got[i]; if (!g) { let n = idx[0]; for (const j of idx) if (Math.abs(j - i) < Math.abs(n - i)) n = j; g = got[n]!; }
      lutData.set([g[0], g[1], g[2], 255], i * 4);
    }
    lut.needsUpdate = true;
    // Google's own skyline, from the same small copy of its frame: in each column, down from the top while it is still
    // sky (its blue, or the sky colour just measured for that height); the first pixel that isn't is the top of
    // whatever stands there (a building, trees, a hill), kept by direction (labels behind it are hidden: see behindPhoto)
    const isSky = (i: number, elBin: number) => {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      if (b - r > 50 && g - r < 75 && r > 35 && g <= b) return true;
      const k = Math.max(0, Math.min(LUT_N - 1, elBin)) * 4;
      return Math.abs(r - lutData[k]) < 16 && Math.abs(g - lutData[k + 1]) < 16 && Math.abs(b - lutData[k + 2]) < 16;
    };
    for (let x = 0; x < W; x++) {
      let top = -1;
      for (let y = 0; y < H; y++) {
        lutV.set(((x + 0.5) / W) * 2 - 1, 1 - ((y + 0.5) / H) * 2, 1).applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
        const el = Math.asin(THREE.MathUtils.clamp(lutV.y, -1, 1));
        if (!isSky((y * W + x) * 4, Math.round(THREE.MathUtils.radToDeg(el)) + 20)) { top = y; break; }
      }
      if (top <= 0) continue; // no sky at the top of this column (looking down), or all sky: nothing learnt
      lutV.set(((x + 0.5) / W) * 2 - 1, 1 - ((top + 0.5) / H) * 2, 1).applyMatrix4(camera.projectionMatrixInverse).transformDirection(camera.matrixWorld);
      const el = Math.asin(THREE.MathUtils.clamp(lutV.y, -1, 1)), az = ((Math.atan2(lutV.x, -lutV.z) / DEG) + 360) % 360;
      // (a column is about a degree wide: the bins it covers)
      for (let k = -1; k <= 1; k++) gSky[(Math.floor(az) + k + BINS) % BINS] = el;
    }
  }
  let g3d: Google3D | null = null, tilesRefused = false, g3dBlur = 0, sweepI = -1, sweepAt = 0, sweepH0 = 0, sweepDone = 0;
  const SWEEP_N = 8;
  const photo = () => !!g3d && g3d.ok && source === 'osm' && !arNow();
  function fallBack(why: string) {
    if (source !== 'google' && source !== 'hybrid') return;
    if (/refused/.test(why)) { tilesRefused = true; if (!arNow() && opts.mapsKey) g3d ??= google3d(opts.mapsKey); }
    console.info(`[farside] Google 3D tiles unavailable (${why}); ${g3d && !g3d.failed ? "Google's 3D Maps viewer over" : 'showing'} OpenStreetMap instead`);
    dropGoogle(); useOsm();
    // the free world gets its own time to be built before you arrive
    if (!shownHere) { placedAt = performance.now(); wholeHere = false; }
  }

  let placedAt = 0, weatherIn = false, wantShown = true, wholeHere = false, wholeAt = 0, shownHere = false, shownAt = 0;
  function groundProgress(): number {
      // (with Google's 3D Maps: also its own view drawn, at the place, and a moment to settle)
      if (source === 'osm' && osm) {
        if (g3d && !g3d.failed && !arNow()) return Math.min(osm.progress, !g3d.ok ? 0.4 : sweepI < SWEEP_N ? 0.5 + 0.4 * Math.max(0, sweepI) / SWEEP_N : g3d.steady && performance.now() - sweepDone > 1500 ? 1 : 0.92); // (and your own view redrawn after the look-round)
        return osm.progress;
      }
      if (source === 'none' || failed) return 1;
      if (!tiles || !ready) return 0.05;
      const nearP = source === 'hybrid' && osm ? osm.progress : 1;
      const st = (tiles as unknown as { stats: Record<string, number> }).stats;
      const pending = (st.queued ?? 0) + (st.downloading ?? 0) + (st.parsing ?? 0);
      const done = st.loaded ?? 0;
      const k = done / Math.max(1, done + pending);
      return Math.min(ground === null ? 0.6 : 1, nearP, 0.1 + 0.9 * (pending === 0 && done > 50 ? 1 : k));
    }

  /**
   * Tiles that failed to download are tried again. The library's own resetFailedTiles walks into child tiles that are not
   * set up yet and throws, which left the renderer wedged: nothing more loaded and the place never appeared (Hallstatt).
   */
  function retryFailed(t: TilesRenderer) {
    const tr = t as unknown as { stats: { failed: number }; root: unknown; traverse(cb: (tile: { internal?: { loadingState: number } }) => boolean | void, after: null, full: boolean): void };
    if (!tr.root || !tr.stats.failed) return;
    try {
      tr.traverse((tile) => { if (tile.internal && tile.internal.loadingState === -1) tile.internal.loadingState = 0; }, null, false); // FAILED → UNLOADED
      tr.stats.failed = 0;
    } catch (e) { console.warn('[farside] retrying failed tiles', e); }
  }
  /** A fill-in decision is still to come: Google's world with free buildings to compare against, around you. */
  function fillPending() {
    if (!tiles || !osm || source !== 'hybrid' || fill.state !== 'unknown') return false;
    return osm.buildings.some((b) => { const p = b.pts[0]; return p && Math.hypot(p.x, p.z) < 450; });
  }
  /** The request's own signal (the tile was dropped) or a time limit, whichever comes first. */
  function withTimeout(signal: AbortSignal | undefined, ms: number) {
    const c = new AbortController(), t = setTimeout(() => c.abort(new DOMException('timed out', 'TimeoutError')), ms);
    if (signal) { if (signal.aborted) c.abort(signal.reason); else signal.addEventListener('abort', () => c.abort(signal.reason), { once: true }); }
    return { signal: c.signal, done: () => clearTimeout(t) };
  }
  /** Many tiles wanted for one view (a city of towers): more than can load in reasonable time at full detail. */
  function denseCity() {
    const st = (tiles as unknown as { stats: Record<string, number> } | null)?.stats; if (!st) return false;
    return (st.loaded ?? 0) + (st.queued ?? 0) + (st.downloading ?? 0) + (st.parsing ?? 0) > 1600; // all four ways round
  }
  // Unseen cameras facing the other three ways (right, behind, left): the tiles all around you load before you arrive,
  // so turning round right after landing shows the place finished, not coarse shards sharpening. Kept a while after
  // arrival (at lower detail) while the view ahead refines.
  const roundCams = [1, 2, 3].map(() => new THREE.PerspectiveCamera(60, 1, 1, 1e5));
  let roundOn: TilesRenderer | null = null, roundYaw = NaN, roundRes = 0;
  type MultiCam = { setCamera(c: THREE.Camera): boolean; deleteCamera(c: THREE.Camera): boolean; setResolution(c: THREE.Camera, w: number, h: number): void };
  function roundAbout(camQ: THREE.Quaternion) {
    const want = !!tiles && !opts.phone && (!shownHere || performance.now() - shownAt < 30000);
    if (roundOn && (!want || roundOn !== tiles)) { if (roundOn === tiles) for (const c of roundCams) (roundOn as unknown as MultiCam).deleteCamera(c); roundOn = null; }
    if (!want || !tiles) return;
    const mt = tiles as unknown as MultiCam;
    if (!roundOn) { for (const c of roundCams) mt.setCamera(c); roundOn = tiles; roundRes = 0; }
    if (Number.isNaN(roundYaw)) { fwdV.set(0, 0, -1).applyQuaternion(camQ); roundYaw = Math.atan2(-fwdV.x, -fwdV.z); }
    renderer.getDrawingBufferSize(size);
    const k = shownHere || (tiles as unknown as { errorTarget: number }).errorTarget >= 18 ? 0.5 : 1, w = Math.max(64, Math.round(size.x * k)), h = Math.max(64, Math.round(size.y * k));
    roundCams.forEach((c, i) => {
      c.fov = camera.fov; c.aspect = camera.aspect; c.near = camera.near; c.far = camera.far; c.updateProjectionMatrix();
      c.position.copy(camAt); c.rotation.set(0, roundYaw + (i + 1) * Math.PI / 2, 0, 'YXZ'); c.updateMatrixWorld();
      if (roundRes !== w) mt.setResolution(c, w, h);
    });
    roundRes = w;
  }
  function place(lat: number, lon: number) {
    walk = null; skyAt.set(0, 0);
    gSky.fill(-9);
    placedAt = performance.now(); roundYaw = NaN; sweepI = -1; weatherIn = false; datum = null; datumN = 0; wholeHere = false; shownHere = false; eyeLift = 0; eyeXZ.set(0, 0); pickedXZ.set(0, 0); spotVer = -1; settledFor.set(NaN, NaN);
    const ecef = new Geodetic(radians(lon), radians(lat), 0).toECEF();
    const e = new THREE.Vector3(), n = new THREE.Vector3(), u = new THREE.Vector3();
    Ellipsoid.WGS84.getEastNorthUpVectors(ecef, e, n, u);
    worldToECEF.makeBasis(e, u, n.negate()).setPosition(ecef); ecefToWorld.copy(worldToECEF).invert();
    for (const m of [sky, aerial, clouds] as unknown as { worldToECEFMatrix: THREE.Matrix4 }[]) m.worldToECEFMatrix.copy(worldToECEF);
    dropGoogle(); dropOsm();
    ground = null; steadyN = 0; probeN = 0; skyline.fill(-1); ready = false; failed = false; loadedK = 0; source = 'none'; nearOffset = 0;
    at = { lat, lon };
    const world = opts.world ?? 'auto';
    if (world === 'none') return;
    // no key, or no connection (Google's tiles can't be saved): the free world, from what was saved for this place
    if (world === 'osm' || !opts.mapsKey || !navigator.onLine || (tilesRefused && (arNow() || (g3d && !g3d.failed)))) { useOsm(); return; }
    source = world === 'google' ? 'google' : 'hybrid';
    if (source === 'hybrid') {
      osm = osmWorld(lat, lon, { nearOnly: NEAR_M, onMesh: osmMesh });
      osm.group.visible = false; // never drawn in the hybrid: its terrain is only measured
    }
    const t = new TilesRenderer(); let retries = 0, retryT = 0;
    const auth = new GoogleCloudAuthPlugin({ apiToken: opts.mapsKey, autoRefreshToken: true });
    // A download that never answers holds one of the per-server slots forever; once all of them hang nothing else loads
    // (Venice, Hallstatt: 48 downloads "in progress" for good, the place never finished). Each gives up after 45 s, fails,
    // and is tried again; not sooner, since on a slow connection a large tile honestly takes a while, and cutting it off
    // only downloads it again.
    const a = auth as unknown as { fetchData(url: string, o?: RequestInit): Promise<Response> };
    const fetchData = a.fetchData.bind(auth);
    // the body is read here, inside the download slot: the queue frees a slot once headers arrive, so bodies piled up
    // beyond the limit (80+ at once) and shared a slow connection so thinly that the nearest tiles took longest
    a.fetchData = async (url, o = {}) => {
      const lim = withTimeout(o.signal ?? undefined, 45000);
      try {
        const r = await fetchData(url, { ...o, signal: lim.signal });
        if (!r.ok) return r;
        return new Response(await r.arrayBuffer(), { status: r.status, statusText: r.statusText, headers: r.headers });
      } finally { lim.done(); }
    };
    t.registerPlugin(auth);
    t.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
    // no TilesFadePlugin: it keeps the coarse parent tiles in the scene while children fade in, and the normal and
    // lights passes (which override materials) would draw those flat parents over the buildings
    // detail where you are first: full detail near, less toward the horizon (which is all grazing angles), and more
    // tiles decoded at once
    // (measured in a German town: a target of 5 needed ~1,800 tiles and 90 s to finish, and looked worse while it
    // got there; 10 finishes in ~20 s with ~850 tiles, and from street height the photos look the same)
    t.errorTarget = opts.phone ? 14 : 10;
    // arriving: only the tiles in view (not their off-screen siblings too, which roughly doubled what a city needed
    // before you could enter); switched back on once you're in, so turning never shows a gap
    (t as unknown as { loadSiblings: boolean }).loadSiblings = false;
    t.errorFalloff = opts.phone ? 26 : 20; t.errorFalloffDensity = 3e-4;
    t.loadSiblings = false;
    // the default budget (~0.4 GB) fills before the street around you reaches full detail, and a full cache stops
    // refining without a word; desktop GPUs can hold more
    t.lruCache.maxBytesSize = opts.phone ? 0.5e9 : 1.5e9; t.lruCache.minBytesSize = opts.phone ? 0.35e9 : 1.1e9;
    t.lruCache.maxSize = 20000; t.lruCache.minSize = 15000;
    t.parseQueue.maxJobs = opts.phone ? 6 : 14;
    // downloads at once: enough to keep a fast connection busy; on a slow one (2 MB/s) 48 at once shared it so thinly
    // that every tile took 15 s or more, the nearest ones included
    (t.downloadQueue as unknown as { maxJobsPerOrigin: number }).maxJobsPerOrigin = 24;
    t.group.matrixAutoUpdate = false; t.group.matrix.copy(ecefToWorld); t.group.updateMatrixWorld(true);
    // the photos sharp at a slant: without anisotropic filtering the ground and walls seen obliquely fell to blurred
    // low mip levels (smeared streets, melted facades: the look of an old console game)
    const aniso = renderer.capabilities.getMaxAnisotropy();
    t.addEventListener('load-model', (ev: { scene: THREE.Object3D }) => { ev.scene.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; if (!m.geometry.attributes.normal) m.geometry.computeVertexNormals(); const map = (m.material as THREE.MeshBasicMaterial).map; if (map && map.anisotropy !== aniso) { map.anisotropy = aniso; map.needsUpdate = true; } }); bindMap(ev.scene); });
    t.addEventListener('load-root-tileset', () => { ready = true; clearTimeout(googleTimer); });
    let errN = 0, refusedN = 0;
    t.addEventListener('load-error', (ev: { error?: Error }) => {
      if (tiles !== t) return;
      const msg = String(ev.error?.message ?? ev.error);
      if (errN++ < 3) console.info(`[farside] tile failed: ${msg.slice(0, 140)}`);
      if (!t.root) { fallBack('refused'); return; }
      // Google turning tiles away (out of quota, key refused): holes would stay holes, so the free world takes over
      if (/\b(401|403|429)\b/.test(msg) && ++refusedN >= 6) { fallBack(`tiles refused (${msg.slice(0, 40)})`); return; }
      // every retry used and tiles still failing: the same
      if (retries >= 30 && (t as unknown as { stats: { failed: number } }).stats.failed > 10) { fallBack('tiles keep failing'); return; }
      // a tile that failed to download (a dropped connection) would stay a black hole: try the failed ones again
      if (retries < 30) { clearTimeout(retryT); retryT = window.setTimeout(() => { if (tiles === t) { retries++; retryFailed(t); } }, 2000); }
    });
    googleTimer = window.setTimeout(() => { if (tiles === t && !ready) fallBack('no answer'); }, GOOGLE_WAIT_MS);
    t.setCamera(downCam); t.setResolution(downCam, 384, 384); downResNow = 384;
    scene.add(t.group); tiles = t;
  }

  const wind = new THREE.Vector2(); let wantCov = 0, weatherEased = false, skyCover = 0; const shapeWind = new THREE.Vector3();
  const sunE = new THREE.Vector3(), moonE = new THREE.Vector3(), rot = new THREE.Matrix4(), tmp = new THREE.Vector3();
  let exposure = 10, first = true, wasNight = false, k = 0;
  const prevQ = new THREE.Quaternion(), qInv = new THREE.Quaternion(), blurV = new THREE.Vector3();
  const size = new THREE.Vector2();

  // The forecast's cloud base is a height above the ground (the condensation level), the cloud renderer's heights are
  // above the ellipsoid: the layers are laid over the ground where you stand. Laid at sea level, the deck sat in the
  // ground anywhere a few hundred metres up, and you landed inside it (Hallstatt: a grey void; Zermatt: grey shards).
  const CALM: Weather = { low: 30, mid: 20, high: 20, lowBaseKm: 1, cape: 0, z700: 3000, z300: 9100, visibilityM: 30000, windKmh: 0, windFrom: 0 };
  let wx: Weather | null = CALM, layAt = NaN;
  const wantExp = [1, 1, 1]; let wantFw = 0.6;
  function layClouds() {
    if (!wx) return;
    const w = wx, L = clouds.cloudLayers;
    const g = ground ?? 0, sea = datum ?? nearOffset; // the ground and sea level on the tiles' (ellipsoid) scale
    const eyeY = g + eyeUp + eyeLift;
    layAt = g;
    // low cloud: its base above the ground here, and never down around your eye (seen from below, as from the street)
    L[0].altitude = Math.max(g + w.lowBaseKm * 1000, eyeY + 150); L[0].height = w.low < 5 ? 0 : THREE.MathUtils.clamp(950 + w.cape * 1.4, 950, 3600); L[0].densityScale = 0.22; L[0].shapeAlteringBias = w.cape > 100 ? 0.2 : 0.35;
    // mid and high cloud: pressure-level heights are above sea level; above the low deck and your eye either way
    L[1].altitude = Math.max(sea + Math.max(2200, w.z700 * 0.85), L[0].altitude + L[0].height + 200, eyeY + 600); L[1].height = w.mid < 5 ? 0 : 1100; L[1].densityScale = 0.12;
    L[2].altitude = Math.max(sea + Math.max(6000, w.z300 * 0.85), L[1].altitude + 1500); L[2].height = w.high < 5 ? 0 : 500; L[2].densityScale = 0.003;
    // how much of the sky each layer covers, as forecast (calibrated against what is drawn: see expFor)
    wantExp[0] = expFor(0, w.low); wantExp[1] = expFor(1, w.mid); wantExp[2] = expFor(2, w.high); wantFw = midWidth(w.mid);
    // fog lies on the ground, wherever the ground is
    L[3].altitude = g - 40; L[3].height = w.visibilityM < 1500 ? 290 : 0; L[3].densityScale = 0.05;
  }

  return {
    quad, credit,
    get ready() { return ready && !failed; },
    get failed() { return failed; },
    /** Which world is showing: Google's 3D tiles, the free OpenStreetMap world, or none. */
    get source() { return source; },
    nearRadius: NEAR_M,
    /** Terrain heights (above sea level, horizon frame) and your eye on the same scale, once all of it is in. */
    get terrain() { return osm?.terrainDone && osm.ground !== null ? { heightAt: osm.heightAt, eyeY: walk && ground !== null ? ground + eyeUp + eyeLift - (datum ?? nearOffset) : datum !== null && ground !== null ? ground + eyeUp + eyeLift - datum : osm.ground + eyeUp + eyeLift, get key() { return `${at.lat},${at.lon},${Math.round(this.eyeY / 10)}`; } } : null; },
    get ground() { return ground; },
    place,
    /** Where your eye is (metres from the place's origin: x east, z south; y above the tiles' sea level). */
    get eyePos() { return { x: eyeXZ.x, z: eyeXZ.y, y: (ground ?? 0) + eyeUp + eyeLift }; },
    /** True while walking (the eye follows walkTo, not the ground probe). */
    get walking() { return !!walk; },
    /** Moves the eye to a point of the current place (metres from its origin), on the ground there, without building
     *  the place again. Google's view follows (it is driven from the eye). */
    walkTo(x: number, z: number) {
      if (!walk) {
        const h0 = terrainH(eyeXZ.x, eyeXZ.y);
        if (h0 === null) { eyeXZ.set(x, z); return false; }
        // (no ground measured, as on a phone, where the camera is the view: the terrain's own height stands in)
        walk = { g0: ground ?? Math.max(h0, 0), h0: Math.max(h0, 0) };
      }
      // (Google's skyline was measured from where you were: measured afresh every few metres)
      if (Math.hypot(x - gSkyAt.x, z - gSkyAt.y) > 5) { gSky.fill(-9); gSkyAt.set(x, z); }
      eyeXZ.set(x, z); walkGround(); return true;
    },
    /** Stops following a walk; the eye stays where it is (reset: back to the spot the place opened at). */
    walkOff(reset = false) { walk = null; if (reset) { eyeXZ.set(pickedXZ.x, pickedXZ.y); } },
    /**
     * A walking route laid on the ground. Over Google's 3D view Google draws it (clamped to its own surface, hidden behind
     * its buildings and hills); in the free world it is a band on the terrain in this scene, depth-tested the same way.
     * (Drawn over the view from estimated heights, it slid about on the surface as you moved.) null clears it.
     */
    setRoute(r: { ll: { lat: number; lon: number }[]; local: { x: number; z: number }[]; next?: { lat: number; lon: number; label: string } | null; dest: { lat: number; lon: number; label: string } } | null) {
      routeWant = r;
      g3d?.setRoute(r ? { path: r.ll.map((p) => ({ lat: p.lat, lng: p.lon })), next: r.next ? { lat: r.next.lat, lng: r.next.lon, label: r.next.label } : null, dest: { lat: r.dest.lat, lng: r.dest.lon, label: r.dest.label } } : null);
      buildRouteMesh();
    },
    /** At night, the ground lit up enough to see where you are (Layers: "Light up the ground"). */
    get nightLight() { return nightLight; },
    set nightLight(on: boolean) { nightLight = on; },
    /** True when the route is drawn by Google's viewer (its own pins too). */
    get routeByGoogle() { return photo(); },
    /** Google's 3D Maps is the ground (behind the canvas): the canvas must stay clear where it shows. */
    get photoReal() { return photo(); },
    get osmBuildings() { return osm?.buildings.length ?? 0; },
    /** Test hook: the fill check's numbers for the nearest buildings. */
    fillProbe(n = 8) { if (!tiles || !osm) return null; return order.slice(0, n).map((i) => { const b = osm!.buildings[i]; let cx = 0, cz = 0; for (const p of b.pts) { cx += p.x / b.pts.length; cz += p.z / b.pts.length; } return { i, at: [Math.round(cx), Math.round(cz)], h: Math.round(b.top - b.base), rise: googleRise(b), top: surfAt(cx, cz), flat: chk[i]?.flat }; }); },
    /** True when something of Google's world stands between your eye and a point `distM` away (horizon frame). */
    blocks(d: THREE.Vector3, distM: number) {
      if (ground === null || loadedK < 0.5 || distM < 80) return false;
      ray.set(eye(), d); ray.near = 0; ray.far = distM - 60;
      // Google's tiles, or (under Google's 3D Maps, or in the free world) the free world's buildings, which stand where
      // Google's do: a town's name floated on a Midtown tower
      const h = tiles ? hitAll(ray).length > 0 : !!osm && blockedByBuilding(ray.ray.origin, d, distM - 60);
      ray.far = Infinity; return h;
    },
    /**
     * True when, over Google's 3D view, something near (a building, trees) stands in front of a direction: Google's own
     * skyline there rises clearly above the terrain's, and the direction is under it. (Labels of distant hills were set
     * over the nearer buildings: the free world's buildings, which the other checks use, aren't Google's.)
     */
    behindPhoto(d: THREE.Vector3) {
      if (!photo()) return false;
      const az = ((Math.atan2(d.x, -d.z) / DEG) + 360) % 360, el = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      const i = Math.floor(az) % BINS, g = gSky[i];
      if (g < -1) return false;
      // (against the bare terrain: a town below a mountain ridge is in front of it, not behind; and a thin hazy band
      // at the horizon, which isn't read as sky, rises less than a degree)
      const ground = Math.max(tSky[i], -0.05);
      return g > ground + 1.0 * DEG && el < g - 0.3 * DEG;
    },
    /** True when a direction in the horizon frame is behind buildings, trees or hills. */
    occludes(d: THREE.Vector3) {
      if (loadedK < 0.5) return false;
      const az = ((Math.atan2(d.x, -d.z) / DEG) + 360) % 360, el = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      const i = Math.floor(az) % BINS, s = Math.max(skyline[i], oSky[i]);
      return s > -1 && el < s;
    },
    setWeather(w: Weather | null) {
      // no forecast: a light, ordinary sky, laid over the ground all the same (the renderer's defaults are at sea level)
      // no forecast (offline with nothing saved, or the service down): no clouds rather than made-up ones
      if (!w) { wantCov = 0; skyCover = 0; wx = CALM; layAt = NaN; layClouds(); return; }
      skyCover = 1 - (1 - w.low / 100) * (1 - w.mid / 100) * (1 - 0.6 * w.high / 100);
      // one coverage for the renderer (it has only the one); each layer's own share comes from its weather exponent
      wantCov = Math.max(w.low, w.mid, w.high) >= 5 ? COVER_BASE : 0;
      if (!weatherIn) { weatherIn = true; clouds.coverage = wantCov; weatherEased = false; } // the first forecast: clouds as they are, not drifting in
      // real depth: stratocumulus about a kilometre thick, cumulus towering with the instability (CAPE)
      wx = w; layAt = NaN; layClouds();
      const a = (w.windFrom + 180) * DEG, v = (w.windKmh / 3.6) / 1e5; // towards; texture units per second (rough)
      wind.set(Math.sin(a) * v, Math.cos(a) * v);
      // the clouds also boil and change shape as they drift
      clouds.shapeVelocity.set(0, 0, 0); shapeWind.set(Math.sin(a), 0.15, Math.cos(a)).multiplyScalar((w.windKmh / 3.6) * 3e-4 * 0.6);
    },
    /** Renders the backdrop for this frame (call before the main render). */
    update(o: { blur?: boolean; visible: boolean; camLocal: THREE.Quaternion; fov: number; aspect: number; date: Date; moonLit: number; glow: number; up: number; timeScale: number; seeThrough: boolean; clouds: boolean }) {
      // the camera mode took over (the camera image is the ground): Google's viewer goes, and its memory with it
      if (g3d && arNow()) { g3d.dispose(); g3d = null; }
      // nothing of the world is shown until it is whole: before the street is found the eye sits at sea level, inside
      // the terrain, and the first coarse tiles are shards (the start screen showed all of it, flashing)
      // Shown once whole, and from then on stays shown at this place: turning the view only refines it (fading it out
      // whenever new tiles loaded made the map vanish as you looked around). Whole: everything in view loaded, or
      // nearly everything after a while (a big city's tiles never stop streaming in).
      wantShown = o.visible;
      // a dense city still far from loaded after 10 s (Tokyo: ~900 tiles for one view): arrive on a coarser first view,
      // which needs a fraction of that; the full detail streams in once you are in. Only there: in a mountain village
      // the coarse view is shards (Zermatt), and there are few enough tiles to wait for the real one.
      if (!shownHere && tiles && !opts.phone && performance.now() - placedAt > 10000 && groundProgress() < 0.85 && denseCity() && (tiles as unknown as { errorTarget: number }).errorTarget < 18)
        (tiles as unknown as { errorTarget: number }).errorTarget = 18;
      // Google answering but far too slowly to build the place (a throttled key, a congested route): the free world
      // instead, while there is still time to build it before you arrive
      if (!shownHere && (source === 'google' || source === 'hybrid') && performance.now() - placedAt > 24000 && groundProgress() < 0.2)
        fallBack(`too slow: ${Math.round(groundProgress() * 100)}% after 24 s`);
      if (!shownHere && ground !== null && !wholeHere) {
        const gp = groundProgress(), el = performance.now() - placedAt;
        // whole: everything in view loaded, or nearly so after a while; and never longer than 36 s, whatever has come by
        // then (on a slow connection the arrival screen lifted onto an empty, black world)
        if (gp >= 0.97 || (gp >= 0.93 && el > 18000) || (gp >= 0.85 && el > 28000) || el > 36000) { wholeHere = true; wholeAt = performance.now(); }
      }
      // shown once whole and, in a town Google has no 3D of, once its buildings are filled in (they rose out of the flat
      // ground seconds after you arrived): the check runs while the place is still unseen, for up to 6 s
      const showable = wholeHere && (fill.state !== 'unknown' || !fillPending() || performance.now() - wholeAt > Math.min(9000, Math.max(0, 40000 - (wholeAt - placedAt))));
      k += ((o.visible && showable ? 1 : 0) - k) * (showable ? 0.04 : 0.2);
      if (showable && k > 0.97 && !shownHere) {
        shownHere = true; shownAt = performance.now();
        // arrived: the close-up detail streams in (coarser first, so arriving stays quick)
        if (tiles) (tiles as unknown as { loadSiblings: boolean }).loadSiblings = true;
        // (finer than the arrival's; 4 asked for thousands of tiles in Midtown, more than the cache holds, and what was on
        // screen was evicted: the city vanished)
        if (tiles && !opts.phone) (tiles as unknown as { errorTarget: number }).errorTarget = 6;
      }
      quad.visible = k > 0.003;
      // still hidden while it loads: keep loading (tiles, the ground probe) but don't show it; off on purpose: stop here
      if (!quad.visible) { credit.hidden = true; if (!o.visible) return; }
      renderer.getDrawingBufferSize(size);
      if (out.width !== size.x || out.height !== size.y) { composer.setSize(size.x / renderer.getPixelRatio(), size.y / renderer.getPixelRatio(), false); out.setSize(size.x, size.y); }
      const cu = comp.uniforms;
      eyeUp = 32 + o.up;
      if (wx && ground !== null && !(Math.abs(ground - layAt) < 5)) layClouds();
      clouds.coverage += ((o.clouds ? wantCov : 0) - clouds.coverage) * 0.05;
      { const ff = (window as unknown as { __bdForce?: { exp?: number[]; fw?: number[] } }).__bdForce, fe = ff?.exp, L = clouds.cloudLayers;
        if (ff?.fw) for (let i = 0; i < 3; i++) L[i].coverageFilterWidth = ff.fw[i];
        else L[1].coverageFilterWidth += (wantFw - L[1].coverageFilterWidth) * (weatherEased ? 0.04 : 1);
        for (let i = 0; i < 3; i++) { const e = fe?.[i] ?? wantExp[i]; L[i].weatherExponent = !weatherEased ? e : L[i].weatherExponent * Math.pow(e / L[i].weatherExponent, 0.04); }
        weatherEased = true; }
      clouds.localWeatherVelocity.copy(wind).multiplyScalar(Math.min(o.timeScale, 600));
      clouds.shapeVelocity.copy(shapeWind).multiplyScalar(Math.min(o.timeScale, 600));

      camera.fov = o.fov; camera.aspect = o.aspect; camera.updateProjectionMatrix();
      // once you are there, a change of where you stand (a spot found inside a tower as detail came in) glides over
      // instead of jumping; while unseen, straight there
      walkGround();
      const eyeNow = eye();
      if (!shownHere || camAt.distanceTo(eyeNow) > 600) camAt.copy(eyeNow); else camAt.lerp(eyeNow, 0.06);
      camera.position.copy(camAt); camera.quaternion.copy(o.camLocal); camera.updateMatrixWorld();

      getSunDirectionECEF(o.date, sunE); getMoonDirectionECEF(o.date, moonE);
      rot.extractRotation(ecefToWorld);
      const sunAlt = Math.asin(tmp.copy(sunE).applyMatrix4(rot).y) / DEG, moonAlt = Math.asin(tmp.copy(moonE).applyMatrix4(rot).y) / DEG;
      // the Moon takes over as the light only once the sky has faded out (at -7° the switch showed as a jump)
      const night = sunAlt < -10;
      const key = night ? (moonAlt > 3 ? moonE : tmp.set(0, Math.sin(0.5), -Math.cos(0.5)).applyMatrix4(new THREE.Matrix4().extractRotation(worldToECEF))) : sunE;
      for (const m of [sky, aerial, clouds] as unknown as { sunDirection: THREE.Vector3 }[]) m.sunDirection.copy(key);
      // Light for the hour, the sky and the ground each exposed for it. The physical sky is exposed up through twilight
      // (it gets dark long before the eye stops seeing it). Google's ground is a daylight photograph, not re-lit: it gets
      // its own exposure before tone mapping, dimming from day through dusk to moonlight and never brightened with the
      // sky (that blew it out white at dusk); without the sky's boost the dusk sky went black with blood-red clouds.
      // At night the physical sky is drawn with the Moon as its light: it fades out so the real night sky shows clean.
      const moonGain = moonAlt > 3 ? 0.035 + 0.11 * o.moonLit : 0.012;
      const ev = night ? 10 * moonGain : 10 * Math.pow(10, THREE.MathUtils.clamp(-sunAlt, 0, 7) * 0.3);
      // eased in stops (linear easing took seconds to come down from twilight's exposure to the Moon's: a pale flash),
      // and straight to it when the light changes from the Sun to the Moon
      if (first || night !== wasNight) exposure = ev; else exposure *= Math.pow(ev / exposure, 0.08);
      first = false; wasNight = night;
      // the ground loses its light quickly once the Sun is down: most of it gone 4° below the horizon
      const day = THREE.MathUtils.smoothstep(sunAlt, -9, 3);
      const groundNight = moonAlt > 3 ? 0.025 + 0.05 * o.moonLit : 0.018;
      const groundK = groundNight + (1 - groundNight) * Math.pow(day, 1.6);
      const skyK = night ? 0.03 * THREE.MathUtils.smoothstep(-sunAlt, 10, 14) : 1 - 0.97 * THREE.MathUtils.smoothstep(-sunAlt, 3, 10); // the moonlit sky comes up from black, not in one step
      { const f = (window as unknown as { __bdForce?: { groundK?: number; skyK?: number } }).__bdForce;
        // the photo at ~2.6× sits in the tone curve's middle (at 10× it was in the shoulder: pale, washed, and it
        // hardly darkened when dimmed)
        gain.uniforms.get('uGain')!.value = (GROUND_EXPOSURE * (f?.groundK ?? groundK)) / exposure;
        cu.get('uGroundK')!.value = 1; cu.get('uSkyK')!.value = f?.skyK ?? skyK; }
      cu.get('uNight')!.value = THREE.MathUtils.smoothstep(-sunAlt, 2, 10); cu.get('uGlow')!.value = o.glow;
      cu.get('uTwi')!.value = 1 - THREE.MathUtils.smoothstep(sunAlt, -1, 5); (cu.get('uSun')!.value as THREE.Vector3).copy(sunE).applyMatrix4(rot);
      // the stars show through cloud at night by default (thinned to a veil; the see-through switch clears it entirely)
      cu.get('uThrough')!.value = o.seeThrough ? 1 : 0.12 * THREE.MathUtils.smoothstep(-sunAlt, 6, 12); // the gaps show the stars; cloud covers them, a faint glint through
      cu.get('uLights')!.value = THREE.MathUtils.smoothstep(-sunAlt, -1, 6) * (0.6 + 0.4 * o.glow); cu.get('uGroundY')!.value = ground ?? 0;
      // Google's 3D Maps behind the canvas: its camera on Farside's eye (position above sea level, heading, tilt, field of
      // view), exposed for the hour like the photographed ground was (it is a daylight photograph too)
      { const ph = photo(); cu.get('uPhoto')!.value = ph ? 1 : 0; alphaQuad.visible = ph;
        osmMat.uniforms.uGrow.value = ph ? 1 : 0; cityMat.uniforms.uNoWin.value = ph ? 1 : 0;
        // Farside's whole sky over Google's from dusk on (Google's is always day); by day only the clouds
        // (and under an overcast forecast by day too: a strip of Google's clear blue under a grey deck read as two skies)
        // (by day always Google's own sky, overcast too: our sky beside it where our outline of the ground is only close to
        // Google's left blocks of one sky inside the other; our clouds lie over it instead, thinning near any outline)
        const overcast = o.clouds ? THREE.MathUtils.smoothstep(skyCover, 0.55, 0.85) : 0;
        const so = Math.max(1 - THREE.MathUtils.smoothstep(sunAlt, -3, 4), overcast);
        cu.get('uSkyOpaque')!.value = so; alphaMat.uniforms.uSkyOpaque.value = so;
        // haze: a grey day's (with the forecast's cover) and the forecast's visibility; at night the land fades into the dark
        cu.get('uHazeK')!.value = 0; // (sampled from the sky above it came out too bright: off for now)
        cu.get('uVisM')!.value = THREE.MathUtils.clamp((wx?.visibilityM ?? 30000) * 0.35, 2500, 14000);
        // (only while the ground is shown: in 3D space it is gone, and the space around you no longer drew over a map)
        if (g3d) g3d.setShown(ph && k > 0.01);
        if (routeMesh) routeMesh.visible = !ph && !!osm && osm.group.visible;
        if (g3d && ph) {
          const cosL = Math.cos((at.lat * Math.PI) / 180), f = fwdV.set(0, 0, -1).applyQuaternion(camera.quaternion);
          let heading = (Math.atan2(f.x, -f.z) * 180) / Math.PI, tilt = 90 + (Math.asin(THREE.MathUtils.clamp(f.y, -1, 1)) * 180) / Math.PI;
          // Before you arrive, Google's camera looks all round (eight ways, at the horizon and down at the streets), waiting
          // each time until it has drawn: turning after landing then shows detail already loaded, not coarse blocks and
          // shards sharpening (Google's viewer loads only what it is looking at)
          if (!shownHere && wholeHere === false && osm?.ready) {
            const now = performance.now();
            if (sweepI < 0) { sweepI = 0; sweepAt = now; sweepH0 = heading; }
            if (sweepI < SWEEP_N) {
              heading = sweepH0 + (Math.floor(sweepI / 2) + 1) * (360 / (SWEEP_N / 2)); tilt = sweepI % 2 ? 68 : 92;
              if ((g3d.steady && now - sweepAt > 1200) || now - sweepAt > 4000) { sweepI++; sweepAt = now; if (sweepI >= SWEEP_N) sweepDone = now; }
            }
          }
          g3d.setCamera({ lat: at.lat - camera.position.z / 111320, lng: at.lon + camera.position.x / (111320 * cosL), alt: camera.position.y, heading, tilt, fov: camera.fov });
          // at night still a moonlit view of where you are (darkened to the photo's black, nothing could be seen): a floor
          // of light, brighter with the Moon up, cool and greyed the way the eye sees by moonlight
          // ("Light up the ground" in Layers: a brighter floor, less grey, to see where you are at night)
          const nightK = cu.get('uNight')!.value as number, floor = nightLight ? 0.42 : 0.17 + (moonAlt > 3 ? 0.12 * o.moonLit : 0);
          const gk = Math.max(Math.pow(groundK, 0.8), floor * nightK + Math.pow(groundK, 0.8) * (1 - nightK));
          // an overcast day flattens and greys the light: Google's picture (taken in sunshine) too, and its blue sky in any
          // sliver where Farside's outline of the land is only close to Google's then reads as the same grey sky
          const ov = THREE.MathUtils.smoothstep(skyCover, 0.55, 0.85) * (1 - nightK);
          (alphaMat.uniforms.uF.value as THREE.Vector4).set(gk * (1 - 0.08 * ov), (1 - (nightLight ? 0.25 : 0.6) * nightK) * (1 - 0.6 * ov), (-12 * nightK * Math.PI) / 180, 1 + 0.12 * nightK - 0.12 * ov);
          g3d.setFilter(`${g3dBlur > 0.3 ? `blur(${g3dBlur.toFixed(1)}px) ` : ''}brightness(${(gk * (1 - 0.08 * ov)).toFixed(3)}) saturate(${((1 - (nightLight ? 0.25 : 0.6) * nightK) * (1 - 0.6 * ov)).toFixed(2)}) hue-rotate(${(-12 * nightK).toFixed(1)}deg) contrast(${(1 + 0.12 * nightK - 0.12 * ov).toFixed(2)})`);
        } }
      cu.get('uInvProj')!.value.copy(camera.projectionMatrixInverse); cu.get('uCamWorld')!.value.copy(camera.matrixWorld);
      const ov = clouds.atmosphereOverlay; cu.get('uOverlay')!.value = ov?.map ?? null; cu.get('uHasOverlay')!.value = ov ? 1 : 0;

      // the hybrid's near world: dropped (Google everywhere) if it can't be had, else laid level with Google's ground
      if (source === 'hybrid' && osm?.failed) { console.info('[farside] OpenStreetMap unavailable; Google tiles near you too'); dropOsm(); source = 'google'; }
      if (source === 'hybrid' && osm) {
        const g0 = osm.ground;
        if (osm.ready && ground !== null && g0 !== null) {
          if (!walk || datum !== null) nearOffset = datum ?? ground - g0;
          const ey = ground + eyeUp + eyeLift - nearOffset;
          if (Math.abs(ey - skyEye) > 2 || osm.version !== skyVer || skyMoved()) { skyAt.copy(eyeXZ); oSky.set(osm.skyline(ey, eyeXZ.x, eyeXZ.y)); tSky.set(skylineFrom(osm.heightAt, ey, [], 60000, BINS, eyeXZ.x, eyeXZ.y)); skyEye = ey; skyVer = osm.version; }
        }
      }
      if (tiles) {
        // looking down from no higher than the real ground can be: a first coarse tile taken for the ground put this camera
        // up in the air, from where that coarse tile looked detailed enough and was never refined (Hallstatt: stuck 900 m
        // up for seconds). The terrain under you plus the largest sea-level offset bounds it.
        const t0 = osm?.terrainDone ? osm.heightAt(0, 0) : null;
        downCam.position.copy(camera.position); if (t0 != null) downCam.position.y = Math.min(downCam.position.y, Math.max(t0, 0) + 150);
        downCam.lookAt(downCam.position.x, downCam.position.y - 1, downCam.position.z); downCam.updateMatrixWorld();
        // once the street under you is known it only needs to stay roughly right: full detail of everything below (every
        // tower top around Times Square) cost a large share of a slow connection before you could arrive
        const downRes = steadyN >= 3 ? 160 : 384;
        if (downRes !== downResNow) { downResNow = downRes; (tiles as unknown as { setResolution(c: THREE.Camera, w: number, h: number): void }).setResolution(downCam, downRes, downRes); }
        tiles.setCamera(camera); tiles.setResolutionFromRenderer(camera, renderer); roundAbout(o.camLocal); tiles.update();
        probeGround(); lookOpen(o.camLocal); scanSkyline(); cutNear(); checkFill();
        if (fillMesh) fillMesh.position.y = nearOffset;
        if (treeGrp) treeGrp.position.y = nearOffset;
        // the roof photo again as the detail comes in (every few seconds for half a minute after arriving)
        if (fillMesh && performance.now() - roofShotAt > 4000 && (!shownHere || performance.now() - shownAt < 30000 || roofShots < 3)) shootRoofs();
        if (ready && ground !== null) loadedK = Math.min(1, loadedK + 0.02);
        if (performance.now() - creditT > 1000) {
          creditT = performance.now();
          const text = [...new Set(tiles.getAttributions().map((a) => String(a.value)))].join('; ');
          const both = source === 'hybrid' && !!osm;
          credit.hidden = !ready; credit.innerHTML = `<b>Google</b>${text ? ' <span class="g"></span>' : ''}${both ? ' · <b>OpenStreetMap</b> <span class="o"></span>' : ''}`;
          const sp = credit.querySelector('span.g'); if (sp) sp.textContent = text;
          const so = credit.querySelector('span.o'); if (so && osm) so.textContent = osm.attribution.replace('© OpenStreetMap contributors · ', '© contributors · ');
        }
      } else if (osm) {
        if (osm.failed) failed = true;
        if (osm.ready) {
          if (!g3d || g3d.failed) plantTrees(); // Google's 3D Maps has the real trees
          // where you stand in the free world: open ground near the point, clear of the buildings (it stood you inside
          // a Midtown tower, and on a roof in Venice); looked for again as more buildings arrive, until you are there
          if (!shownHere && !walk && osm.version !== spotVer && (performance.now() - spotAt > 1500 || osm.progress >= 1)) { spotVer = osm.version; spotAt = performance.now(); osmSpot(osm); }
          if (!walk) { const gh = osm.heightAt(eyeXZ.x, eyeXZ.y); ground = gh === null ? osm.ground : Math.max(gh, 0); }
          ready = true;
          // the skyline is worked out from the terrain and buildings directly (no ray casts), again when the eye
          // moves or new buildings arrive
          const ey = (ground ?? 0) + eyeUp;
          if (Math.abs(ey - skyEye) > 2 || osm.version !== skyVer || skyMoved()) { skyAt.copy(eyeXZ); oSky.set(osm.skyline(ey, eyeXZ.x, eyeXZ.y)); tSky.set(skylineFrom(osm.heightAt, ey, [], 60000, BINS, eyeXZ.x, eyeXZ.y)); skyEye = ey; skyVer = osm.version; }
          loadedK = Math.min(1, loadedK + 0.02);
        }
        if (performance.now() - creditT > 1000) {
          creditT = performance.now();
          credit.hidden = !osm.ready; credit.innerHTML = photo() ? '<b>Google</b> · <b>OpenStreetMap</b> <span></span>' : '<b>OpenStreetMap</b> <span></span>';
          credit.querySelector('span')!.textContent = osm.attribution.replace('© OpenStreetMap contributors · ', '© contributors · ');
        }
      }

      // render with our own exposure and state, then put the renderer back as we found it
      const prevClear = renderer.getClearColor(new THREE.Color()), prevAlpha = renderer.getClearAlpha();
      const prev = { exp: renderer.toneMappingExposure, tm: renderer.toneMapping, target: renderer.getRenderTarget(), auto: renderer.autoClear, xr: renderer.xr.enabled, sm: renderer.shadowMap.autoUpdate };
      renderer.toneMappingExposure = exposure; renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false;
      if ((tiles || osm?.ready) && cu.get('uLights')!.value > 0.01) {
        if (cityRT.width !== size.x || cityRT.height !== size.y) cityRT.setSize(size.x, size.y);
        cityMat.uniforms.uGroundY.value = ground ?? 0; cityMat.uniforms.uCam.value.copy(camera.position);
        skyMesh.visible = false; scene.overrideMaterial = cityMat;
        renderer.setRenderTarget(cityRT); renderer.setClearColor(0x000000, 1); renderer.clear(); renderer.render(scene, camera);
        scene.overrideMaterial = null; skyMesh.visible = true;
      }
      // Google's own frame, to cut its buildings out of Farside's sky by its pixels (see alphaMat): Farside's buildings
      // then left out of the sky's render, so the sky and clouds reach down to the land behind every tower
      const gf = photo() && !(window as unknown as { __noKey?: boolean }).__noKey ? g3d!.frame : null, keyed = !!gf && !!osm;
      if (gf) {
        if (!gTex || gTex.image !== gf) { gTex?.dispose(); gTex = new THREE.Texture(gf); gTex.minFilter = gTex.magFilter = THREE.LinearFilter; gTex.generateMipmaps = false; }
        gTex.needsUpdate = true; alphaMat.uniforms.uG.value = gTex; (alphaMat.uniforms.uGPx.value as THREE.Vector2).set(1 / Math.max(1, gf.width), 1 / Math.max(1, gf.height));
      }
      alphaMat.uniforms.uKey.value = keyed ? 1 : 0; opaqueQuad.visible = keyed && alphaQuad.visible;
      alphaMat.blendSrc = keyed ? THREE.OneFactor : THREE.ZeroFactor; alphaMat.blendDst = keyed ? THREE.SrcAlphaFactor : THREE.SrcColorFactor;
      g3d?.setVeiled(keyed);
      // (and at once whenever the view has turned a few degrees: Google's pale sky at the horizon is told from its
      // buildings by the sky's colour at each height, and a table measured before a turn didn't know the heights now in
      // view: strips of Google's own sky popped up along the skyline as you looked around)
      if (keyed && (++lutN % 10 === 1 || lutQ.angleTo(camera.quaternion) > 0.05)) { measureSky(gf!); lutQ.copy(camera.quaternion); }
      alphaMat.uniforms.uLutOn.value = keyed && lutOk ? 1 : 0;
      const hid: THREE.Object3D[] = [];
      if (keyed) osm!.group.traverse((m) => { if (m.name === 'osm-buildings' && m.visible) { m.visible = false; hid.push(m); } });
      composer.render();
      for (const m of hid) m.visible = true;
      renderer.toneMappingExposure = prev.exp; renderer.toneMapping = prev.tm; renderer.autoClear = prev.auto; renderer.xr.enabled = prev.xr; renderer.shadowMap.autoUpdate = prev.sm;
      renderer.setRenderTarget(prev.target); renderer.setClearColor(prevClear, prevAlpha);
      quadMat.uniforms.uK.value = k; alphaMat.uniforms.uK.value = k; (alphaMat.uniforms.uPx.value as THREE.Vector2).set(1 / Math.max(1, size.x), 1 / Math.max(1, size.y));
      // how far the world slid across the screen since the last frame (half a frame's shutter), as a blur vector
      {
        const v = blurV.set(0, 0, -1).applyQuaternion(prevQ).applyQuaternion(qInv.copy(o.camLocal).invert());
        const t = Math.tan((o.fov * DEG) / 2), want = new THREE.Vector2(v.z < 0 ? (v.x / -v.z) / (t * o.aspect) * 0.5 : 0, v.z < 0 ? (v.y / -v.z) / t * 0.5 : 0).multiplyScalar(0.6);
        // Google's 3D Maps can't be smeared along the motion (its drawing is sealed): softened evenly while turning fast
        g3dBlur += (Math.min(4, Math.max(0, want.length() * size.x / Math.max(1, renderer.getPixelRatio()) - 6) * 0.08) - g3dBlur) * 0.35; // only a quick turn
        if (!o.blur || want.length() < 0.0015) want.set(0, 0); else if (want.length() > 0.06) want.setLength(0.06);
        (quadMat.uniforms.uBlur.value as THREE.Vector2).lerp(want, 0.5);
        prevQ.copy(o.camLocal);
      }
    },
    hideCredit() { credit.hidden = true; },
    /** The height (m, foot to roof) of the building at a point in the local frame (x east, z south): the one whose
     *  outline holds it, else the nearest within 25 m; null if none is known there. */
    buildingHeightAt(x: number, z: number): number | null {
      if (!osm) return null;
      let best: number | null = null, bestD = 25;
      for (const b of osm.buildings) {
        const P = b.pts; let inside = false, x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
        for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
          const a = P[i], c = P[j];
          if ((a.z > z) !== (c.z > z) && x < ((c.x - a.x) * (z - a.z)) / (c.z - a.z) + a.x) inside = !inside;
          x0 = Math.min(x0, a.x); x1 = Math.max(x1, a.x); z0 = Math.min(z0, a.z); z1 = Math.max(z1, a.z);
        }
        const h = b.top - b.base;
        if (inside) { if (best === null || bestD > 0 || h > best) { best = h; bestD = 0; } continue; }
        const d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
        if (d < bestD) { bestD = d; best = h; }
      }
      return best;
    },
    /** A direction to face on arrival (straight ahead was a wall close by), once; null otherwise. */
    takeOpenDir() { const d = openWant; openWant = null; return d; },
    get tiles() { return tiles; }, cityMat,
    /** 0..1: how complete the view of your surroundings is (tiles in view loaded, the street found). */
    get progress() {
      const sky = (atmoReady ? 1 : 0.5) * (weatherIn || performance.now() - placedAt > 8000 ? 1 : 0.9);
      if (shownHere || (!wantShown && wholeHere)) return sky; // the world is up: what still streams in only sharpens it
      return Math.min(sky, 0.98, groundProgress());
    },
    /** Where the world was last placed (travel waits for the new place, not the old one, to finish). */
    get placedFor() { return { lat: at.lat, lon: at.lon, t: placedAt }; },
    get groundProgress() { return groundProgress(); },
    /** Diagnostics: every surface a straight-down ray at (x, z) meets, with what it hit. */
    probe(x = 0, z = 0) {
      if (!tiles) return [];
      ray.set(new THREE.Vector3(x, 1500, z), new THREE.Vector3(0, -1, 0)); ray.far = 4000;
      return ray.intersectObject(tiles.group, true).map((h) => ({ y: Math.round(h.point.y), visible: (() => { let o: THREE.Object3D | null = h.object; while (o) { if (!o.visible) return false; o = o.parent; } return true; })(), name: h.object.name }));
    },
    debug() {
      const L = clouds.cloudLayers;
      return { fillPend: fillPending(), whole: wholeHere, shown: shownHere, nb: osm?.buildings.length ?? -1, pushN, picked: [Math.round(pickedXZ.x), Math.round(pickedXZ.y)], wx: wx && { low: wx.low, mid: wx.mid, high: wx.high, base: wx.lowBaseKm, vis: wx.visibilityM }, eyeXZ: [Math.round(eyeXZ.x), Math.round(eyeXZ.y)], eyeLift: Math.round(eyeLift), fill: `${fill.state} ${fill.why ?? ''}`, groundK: gain.uniforms.get('uGain')!.value * exposure / GROUND_EXPOSURE, skyK: comp.uniforms.get('uSkyK')!.value, night: comp.uniforms.get('uNight')!.value, source, at, nearOffset, hiddenNear: tiles ? tiles.group.children.filter((c) => !c.visible).length : 0, coverage: clouds.coverage, wantCov, layers: [0, 1, 2, 3].map((i) => ({ alt: L[i].altitude, h: L[i].height })), exposure, ground, tiles: tiles?.group.children.length ?? 0,
        stats: tiles ? { ...(tiles as unknown as { stats: Record<string, number> }).stats } : null, visible: (tiles as unknown as { visibleTiles?: Set<unknown> })?.visibleTiles?.size };
    },
  };
}
export type Backdrop = ReturnType<typeof backdrop>;
