// Where you actually are: Google's Photorealistic 3D Tiles around your position (Map Tiles API), streamed with
// 3d-tiles-renderer. They are drawn into their own render target in metres (near 1 m, far 80 km) and composited into
// the sky stack exactly where the horizon belongs (renderOrder 10: over the stars and clouds, under labels and
// objects). The composite grades the photo-textured world for the real time of day (day for night, by the Sun and the
// Moon's phase), adds aerial perspective from the forecast visibility, and fills the far ground beyond the loaded tiles.
// The skyline (for hiding labels behind buildings and trees) is found with raycasts, a few per frame.
import * as THREE from 'three';
import { TilesRenderer } from '3d-tiles-renderer';
import { GoogleCloudAuthPlugin, ReorientationPlugin, TilesFadePlugin, GLTFExtensionsPlugin, UpdateOnChangePlugin } from '3d-tiles-renderer/plugins';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';

const DEG = Math.PI / 180;
const EYE = 1.7;
const BINS = 360;

const VERT = /* glsl */ `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const FRAG = /* glsl */ `
  uniform sampler2D uCol; uniform sampler2D uDepth;
  uniform mat4 uInvProj; uniform mat3 uRot;          // view space → local horizon frame (y up, -z north)
  uniform float uNear, uFar, uSunAlt, uMoonLit, uGlow, uVisKm, uK, uLoaded;
  uniform vec3 uSunDir, uMoonDir;
  varying vec2 vUv;
  float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  vec3 toSrgb(vec3 c){ return pow(max(c, 0.0), vec3(1.0 / 2.2)); }
  void main(){
    vec4 ndc = vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
    vec4 v = uInvProj * ndc; vec3 dir = normalize(uRot * normalize(v.xyz / v.w));
    vec4 tc = texture2D(uCol, vUv);
    float z = texture2D(uDepth, vUv).r * 2.0 - 1.0;
    float dist = (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
    float below = smoothstep(0.004, -0.02, dir.y);      // far ground beyond the loaded tiles
    if (tc.a < 0.01 && below < 0.01) discard;

    float day = smoothstep(-7.0, 3.0, uSunAlt), twi = smoothstep(-12.0, -1.0, uSunAlt) * (1.0 - smoothstep(-1.0, 10.0, uSunAlt));
    vec3 c = toSrgb(tc.rgb);
    // day for night: the photo's daylight becomes moonlight (blue, desaturated, dim) plus a warm bounce of town light
    float l = lum(c);
    vec3 night = mix(vec3(l), c, 0.22) * vec3(0.55, 0.68, 1.0) * (0.06 + 0.22 * uMoonLit * smoothstep(-0.05, 0.2, uMoonDir.y));
    night += vec3(0.075, 0.05, 0.028) * uGlow * (0.35 + l);
    vec3 dusk = c * mix(vec3(0.42, 0.36, 0.44), vec3(0.95, 0.66, 0.46), smoothstep(-6.0, 2.0, uSunAlt)) * 0.75;
    vec3 g = mix(night, c * 0.94, day); g = mix(g, dusk, twi * 0.7);
    // aerial perspective: the forecast visibility thins distant things into the sky colour at the horizon
    vec3 hazeDay = vec3(0.68, 0.74, 0.82), hazeNight = vec3(0.035, 0.04, 0.058) + vec3(0.07, 0.045, 0.025) * uGlow;
    vec3 haze = mix(hazeNight, hazeDay, day); haze = mix(haze, vec3(0.5, 0.36, 0.34), twi * 0.6);
    float vis = max(uVisKm, 2.0) * 1000.0;
    float f = tc.a > 0.01 ? 1.0 - exp(-dist / (vis * 0.45)) : 1.0;
    g = mix(g, haze, clamp(f, 0.0, 1.0) * 0.92);
    // where nothing has loaded (or beyond it) below the horizon: hazy far ground, darker downward
    vec3 farGround = mix(haze * 0.72, haze * 0.4, smoothstep(0.0, -0.25, dir.y));
    vec3 col = tc.a > 0.01 ? mix(farGround, g, tc.a) : farGround;
    float a = max(tc.a, below * uLoaded);
    gl_FragColor = vec4(col, a * uK);
  }`;

export type EarthTiles = ReturnType<typeof earthTiles>;

export function earthTiles(renderer: THREE.WebGLRenderer, apiKey: string, lat: number, lon: number) {
  const tiles = new TilesRenderer();
  tiles.registerPlugin(new GoogleCloudAuthPlugin({ apiToken: apiKey, autoRefreshToken: true }));
  const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`);
  tiles.registerPlugin(new GLTFExtensionsPlugin({ dracoLoader: draco }));
  tiles.registerPlugin(new TilesFadePlugin());
  tiles.registerPlugin(new UpdateOnChangePlugin());
  tiles.registerPlugin(new ReorientationPlugin({ lat: lat * DEG, lon: lon * DEG, height: 0 }));
  tiles.errorTarget = 6;
  // the plugin's frame has +X west, +Z north; ours has +X east, -Z north: a half turn about up
  const frame = new THREE.Group(); frame.rotation.y = Math.PI; frame.add(tiles.group);
  const scene = new THREE.Scene(); scene.add(frame);
  const cam = new THREE.PerspectiveCamera(60, 1, 1, 80000);
  scene.add(cam);

  const size = renderer.getDrawingBufferSize(new THREE.Vector2());
  const depthTexture = new THREE.DepthTexture(size.x, size.y); depthTexture.type = THREE.UnsignedIntType;
  const rt = new THREE.WebGLRenderTarget(size.x, size.y, { samples: 4, depthTexture, type: THREE.HalfFloatType });
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uCol: { value: rt.texture }, uDepth: { value: depthTexture }, uInvProj: { value: new THREE.Matrix4() }, uRot: { value: new THREE.Matrix3() },
      uNear: { value: cam.near }, uFar: { value: cam.far }, uSunAlt: { value: -30 }, uMoonLit: { value: 0.5 }, uGlow: { value: 0.6 }, uVisKm: { value: 30 },
      uK: { value: 0 }, uLoaded: { value: 0 }, uSunDir: { value: new THREE.Vector3(0, -1, 0) }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) },
    },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  quad.frustumCulled = false; quad.renderOrder = 10; quad.name = 'earth-tiles';

  // ground height under you (ellipsoid metres), from a ray straight down once tiles are in
  let ground: number | null = null, groundTries = 0;
  let up = 0; // metres above standing height (the ascent)
  const ray = new THREE.Raycaster(); (ray as unknown as { firstHitOnly: boolean }).firstHitOnly = true;
  const skyline = new Float32Array(BINS).fill(-1); // elevation (radians) of the top of things per azimuth degree
  let scanBin = 0, loadedK = 0, failed = false, ready = false;
  tiles.addEventListener('load-error', () => { if (!tiles.root) failed = true; });
  tiles.addEventListener('load-root-tileset', () => { ready = true; });

  const eye = () => new THREE.Vector3(0, (ground ?? 0) + EYE + up, 0);
  const localDir = new THREE.Vector3();
  function hitDist(dir: THREE.Vector3, max: number) {
    ray.set(eye(), dir); ray.far = max;
    const h = ray.intersectObject(tiles.group, true)[0];
    return h ? h.distance : Infinity;
  }
  const tmpQ = new THREE.Quaternion(), tmpM = new THREE.Matrix4();

  const credit = document.createElement('div'); credit.id = 'map-credit'; credit.hidden = true; document.body.append(credit);
  let creditT = 0;

  return {
    quad, tiles,
    get ready() { return ready && !failed; },
    get failed() { return failed; },
    get ground() { return ground; },
    setUp(m: number) { up = Math.max(0, m); },
    /** True when a direction in the horizon frame is hidden behind buildings, trees or hills. */
    occludes(d: THREE.Vector3) {
      if (loadedK < 0.5) return false;
      const az = ((Math.atan2(d.x, -d.z) / DEG) + 360) % 360, el = Math.asin(THREE.MathUtils.clamp(d.y, -1, 1));
      const s = skyline[Math.floor(az) % BINS];
      return s > 0 && el < s;
    },
    /**
     * Renders the tiles for this frame. `camLocal` is the camera's orientation in the horizon frame; the scene camera
     * gives the projection. Call before the main render.
     */
    update(sceneCam: THREE.PerspectiveCamera, camLocal: THREE.Quaternion, o: { visible: boolean; sunAlt: number; sunDir: THREE.Vector3; moonDir: THREE.Vector3; moonLit: number; glow: number; visKm: number }) {
      quad.visible = o.visible && !failed;
      if (!quad.visible) return;
      renderer.getDrawingBufferSize(size);
      if (rt.width !== size.x || rt.height !== size.y) rt.setSize(size.x, size.y);
      cam.fov = sceneCam.fov; cam.aspect = sceneCam.aspect; cam.zoom = sceneCam.zoom; cam.updateProjectionMatrix();
      cam.position.copy(eye()); cam.quaternion.copy(camLocal); cam.updateMatrixWorld();
      tiles.setCamera(cam); tiles.setResolutionFromRenderer(cam, renderer);
      tiles.update();
      // stand on the ground: a ray from 600 m above, the first thing it meets (a roof, if you are indoors)
      if (ground === null && tiles.root && ++groundTries % 20 === 0) {
        ray.set(new THREE.Vector3(0, 600, 0), new THREE.Vector3(0, -1, 0)); ray.far = 1200;
        const h = ray.intersectObject(tiles.group, true)[0];
        if (h) ground = h.point.y;
      }
      // the skyline, refined continuously as tiles sharpen: a binary search on elevation for two azimuths a frame
      if (ground !== null) for (let k = 0; k < 2; k++) {
        const b = scanBin++ % BINS, az = (b + 0.5) * DEG;
        let lo = 0, hi = 40 * DEG;
        if (hitDist(localDir.set(Math.sin(az) * Math.cos(lo), Math.sin(lo), -Math.cos(az) * Math.cos(lo)), 6000) === Infinity) { skyline[b] = -1; continue; }
        for (let i = 0; i < 6; i++) {
          const m = (lo + hi) / 2;
          if (hitDist(localDir.set(Math.sin(az) * Math.cos(m), Math.sin(m), -Math.cos(az) * Math.cos(m)), 6000) < Infinity) lo = m; else hi = m;
        }
        skyline[b] = lo;
      }
      loadedK += ((ground !== null ? 1 : 0) - loadedK) * 0.03;
      // render into the target
      const prevRT = renderer.getRenderTarget(), prevAlpha = renderer.getClearAlpha(), prevCol = renderer.getClearColor(new THREE.Color()), prevXr = renderer.xr.enabled;
      renderer.xr.enabled = false;
      renderer.setRenderTarget(rt); renderer.setClearColor(0x000000, 0); renderer.clear(true, true, false);
      renderer.render(scene, cam);
      renderer.setRenderTarget(prevRT); renderer.setClearColor(prevCol, prevAlpha); renderer.xr.enabled = prevXr;
      // composite uniforms
      const u = mat.uniforms;
      u.uInvProj.value.copy(cam.projectionMatrixInverse);
      tmpM.makeRotationFromQuaternion(tmpQ.copy(camLocal)); u.uRot.value.setFromMatrix4(tmpM);
      u.uSunAlt.value = o.sunAlt; u.uMoonLit.value = o.moonLit; u.uGlow.value = o.glow; u.uVisKm.value = o.visKm;
      u.uSunDir.value.copy(o.sunDir); u.uMoonDir.value.copy(o.moonDir);
      u.uK.value += ((ground !== null ? 1 : 0) - u.uK.value) * 0.05; u.uLoaded.value = loadedK;
      // Google's required attribution, kept current with what is on screen
      if (performance.now() - creditT > 1000) {
        creditT = performance.now();
        const list = (tiles.getAttributions?.() ?? []) as { type: string; value: string }[];
        const text = list.filter((a) => a.type === 'string').map((a) => a.value).join(' · ');
        credit.hidden = !ready; credit.innerHTML = `<b>Google</b>${text ? ` <span></span>` : ''}`;
        const sp = credit.querySelector('span'); if (sp) sp.textContent = text;
      }
    },
    hideCredit() { credit.hidden = true; },
  };
}
