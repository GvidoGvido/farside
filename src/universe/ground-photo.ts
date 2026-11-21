// The ground when Google's 3D tiles of your place are not available (no key, offline, or still loading): a real
// photograph, not a render. A CC0 panorama of a farm track in fog (Poly Haven, "Misty Farm Road" by Alexander
// Scholten), cropped to the band from 8° above the horizon down to your feet. The sky is keyed out of it by
// brightness against the fog in each column, so the misty treeline stands in our sky; then it is graded for the real
// time of day: daylight as photographed, dusk warm, and at night day-for-night: moonlit by the Moon's phase, with
// a warm bounce of town light. Labels hide behind the treeline using the same key.
import * as THREE from 'three';

const DEG = Math.PI / 180;
const TOP = 8;   // degrees above the horizon at the top of the image
const SPAN = 98; // degrees from top to bottom (+8° to -90°)
const OFF = 0.62; // which way the photo faces: the track runs off to the south-west and north-east

const FRAG = /* glsl */ `
  uniform sampler2D uMap; uniform float uTop, uSpan, uOff, uSunAlt, uMoonLit, uGlow, uFrost, uK;
  uniform vec3 uMoonDir, uSunDir;
  varying vec3 vDir;
  float lum(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
  void main(){
    vec3 d = normalize(vDir);
    float el = degrees(asin(clamp(d.y, -1.0, 1.0)));
    if (el > uTop) discard;
    float az = atan(d.x, -d.z);
    vec2 uv = vec2(fract(az / 6.2831853 + uOff), 1.0 - (uTop - el) / uSpan);
    vec3 c = texture2D(uMap, uv).rgb;
    // the sky key: the fog at the top of this column is the reference; things darker than it are land
    vec3 ref = texture2D(uMap, vec2(uv.x, 0.985)).rgb;
    float k = smoothstep(0.012, 0.11, lum(ref) - lum(c));
    float a = el < 0.0 ? 1.0 : max(k * smoothstep(uTop, uTop - 2.5, el), smoothstep(0.6, -0.1, el));
    // the mist above the fields stays as a soft veil (lets the sky colour come through)
    float mist = el > -0.5 ? smoothstep(-0.5, 1.2, el) * (1.0 - k) : 0.0;

    float day = smoothstep(-7.0, 3.0, uSunAlt), twi = smoothstep(-12.0, -1.0, uSunAlt) * (1.0 - smoothstep(-1.0, 10.0, uSunAlt));
    float l = lum(c);
    c = mix(c, vec3(l) * vec3(0.92, 0.96, 1.04) * 1.12, uFrost * smoothstep(0.0, -3.0, el));   // hoar frost on the fields
    vec3 night = mix(vec3(l), c, 0.2) * vec3(0.5, 0.64, 1.0) * (0.05 + 0.26 * uMoonLit * smoothstep(-0.05, 0.25, uMoonDir.y));
    night += vec3(0.07, 0.045, 0.024) * uGlow * (0.25 + l * 0.8) * smoothstep(-25.0, 2.0, el);    // town light on the mist
    vec3 dusk = c * mix(vec3(0.38, 0.33, 0.42), vec3(0.96, 0.67, 0.47), smoothstep(-6.0, 2.0, uSunAlt)) * 0.8;
    vec3 g = mix(night, c * 0.95, day); g = mix(g, dusk, twi * 0.75);
    // a touch of vignette downward: your feet are in shadow
    g *= mix(1.0, 0.72, smoothstep(-35.0, -80.0, el));
    gl_FragColor = vec4(g, a * (1.0 - mist * 0.55) * uK);
  }`;

export function groundPhoto() {
  const group = new THREE.Group(); group.name = 'ground-photo';
  const tex = new THREE.TextureLoader().load(`${import.meta.env.BASE_URL}tex/ground/misty-farm-road.jpg`, (t) => { buildSkyline(t.image as HTMLImageElement); loaded = true; });
  tex.colorSpace = THREE.NoColorSpace; tex.wrapS = THREE.RepeatWrapping; tex.anisotropy = 8; tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: tex }, uTop: { value: TOP }, uSpan: { value: SPAN }, uOff: { value: OFF }, uSunAlt: { value: -30 }, uMoonLit: { value: 0.5 },
      uGlow: { value: 0.6 }, uFrost: { value: 0 }, uK: { value: 0 }, uMoonDir: { value: new THREE.Vector3(0, 1, 0) }, uSunDir: { value: new THREE.Vector3(0, -1, 0) },
    },
    vertexShader: /* glsl */ `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: FRAG, transparent: true, depthTest: false, depthWrite: false, side: THREE.BackSide,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(61, 192, 64, 0, Math.PI * 2, (90 - TOP - 1) * DEG, (TOP + 91) * DEG), mat);
  mesh.renderOrder = 10; mesh.frustumCulled = false; group.add(mesh);

  // the skyline from the key: per degree of azimuth, the highest land (radians)
  let loaded = false, want = 1;
  const sky = new Float32Array(360).fill(0.4 * DEG);
  function buildSkyline(img: HTMLImageElement) {
    try {
      const W = 720, H = Math.round((img.height / img.width) * W * 4), cv = document.createElement('canvas'); cv.width = W; cv.height = H;
      const g = cv.getContext('2d', { willReadFrequently: true })!; g.drawImage(img, 0, 0, W, H);
      const px = g.getImageData(0, 0, W, H).data, L = (x: number, y: number) => { const o = (y * W + x) * 4; return 0.2126 * px[o] + 0.7152 * px[o + 1] + 0.0722 * px[o + 2]; };
      const hz = Math.round((TOP / SPAN) * H);
      for (let b = 0; b < 360; b++) {
        const x = Math.floor(((((b + 0.5) / 360 + OFF) % 1) * W)), ref = L(x, 1);
        let top = hz;
        for (let y = 1; y < hz; y++) if (ref - L(x, y) > 0.05 * 255) { top = y; break; }
        sky[b] = (TOP - (top / H) * SPAN) * DEG;
      }
    } catch { /* keep the flat default */ }
  }

  return {
    group, mat,
    occludes(d: THREE.Vector3) {
      const az = ((Math.atan2(d.x, -d.z) / DEG) + 360) % 360;
      return Math.asin(THREE.MathUtils.clamp(d.y, -1, 1)) < sky[Math.floor(az) % 360];
    },
    /** Fades the photo out (when the real surroundings have loaded) or back in. */
    show(on: boolean) { want = on ? 1 : 0; },
    setGround(snowDepthM: number, tempC: number) { mat.uniforms.uFrost.value = snowDepthM > 0.01 ? 1 : tempC < 1 ? 0.55 : 0; },
    update(sunAlt: number, _t: number, o: { sun: THREE.Vector3; moon: THREE.Vector3; moonLit: number; glow: number }) {
      const u = mat.uniforms;
      u.uK.value += ((loaded ? want : 0) - u.uK.value) * 0.04;
      u.uSunAlt.value = sunAlt; u.uMoonLit.value = o.moonLit; u.uGlow.value = o.glow;
      u.uSunDir.value.copy(o.sun); u.uMoonDir.value.copy(o.moon);
    },
  };
}
