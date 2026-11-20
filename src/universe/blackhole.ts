// Sagittarius A*: a model of the black hole at the centre of the galaxy.
// A shadow (where no light escapes), the thin photon ring around it, a hot accretion disk whose
// approaching side is brighter (Doppler beaming), and the far side of the disk bent up and over
// the shadow by gravity, the shape made famous by simulations and the EHT image.
import * as THREE from 'three';

const diskFrag = /* glsl */ `
  uniform float uTime; uniform float uLensed; varying vec2 vUv; varying vec3 vP;
  float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f); return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
  void main(){
    float r = length(vP.xy), a = atan(vP.y, vP.x);
    float t = (r - 0.052) / (0.15 - 0.052);              // 0 at the inner edge, 1 at the outer
    if (t < 0.0 || t > 1.0) discard;
    float swirl = a + uTime * (0.9 / (0.3 + t)) + t * 5.0; // inner gas orbits faster
    float turb = n(vec2(swirl * 3.0, t * 9.0)) * 0.6 + n(vec2(swirl * 9.0, t * 24.0)) * 0.4;
    float heat = pow(1.0 - t, 1.6);
    vec3 col = mix(vec3(0.9, 0.25, 0.05), vec3(1.0, 0.85, 0.6), heat) + vec3(0.25, 0.3, 0.4) * pow(heat, 4.0);
    float beam = 1.0 + 0.75 * sin(a);                     // the side coming toward you is brighter
    float edge = smoothstep(0.0, 0.08, t) * smoothstep(1.0, 0.55, t);
    float I = (0.35 + turb * 0.9) * heat * beam * edge * (uLensed > 0.5 ? 0.75 : 1.0);
    gl_FragColor = vec4(col * I * 1.6, 1.0);
  }`;
const diskVert = /* glsl */ `varying vec2 vUv; varying vec3 vP; void main(){ vUv = uv; vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

export function blackHole() {
  const obj = new THREE.Group();
  const mk = (lensed: number) => new THREE.ShaderMaterial({ vertexShader: diskVert, fragmentShader: diskFrag, uniforms: { uTime: { value: 0 }, uLensed: { value: lensed } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  // the disk, seen nearly edge-on
  const tilt = new THREE.Group(); tilt.rotation.x = -1.38; obj.add(tilt);
  const diskMat = mk(0), disk = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.15, 160, 8), diskMat); tilt.add(disk);
  // its far side, lifted over the top and under the bottom of the shadow by the bending of light
  const halo = new THREE.Group(); obj.add(halo);
  const lensMat = mk(1), up = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.1, 160, 4, 0, Math.PI), lensMat), down = new THREE.Mesh(new THREE.RingGeometry(0.052, 0.075, 160, 4, Math.PI, Math.PI), lensMat);
  halo.add(up, down);
  // the shadow: nothing comes back out
  const shadow = new THREE.Mesh(new THREE.SphereGeometry(0.046, 64, 32), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  shadow.userData.ro = 59; obj.add(shadow); // drawn first so it hides the far half of the disk
  // the photon ring: light orbiting at 1.5× the horizon, a razor-thin bright circle
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffe2b8, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.0485, 0.0505, 160), ringMat); halo.add(ring);
  const glowMat = new THREE.MeshBasicMaterial({ color: 0xff9a4a, transparent: true, opacity: 0.18, blending: THREE.AdditiveBlending, depthWrite: false });
  halo.add(new THREE.Mesh(new THREE.RingGeometry(0.05, 0.062, 160), glowMat));
  const q = new THREE.Quaternion(), cq = new THREE.Quaternion();
  return {
    obj,
    /** the lensed halo always faces you: you see it bent toward your eye from wherever you look */
    tick(t: number, camera: THREE.Camera) {
      diskMat.uniforms.uTime.value = lensMat.uniforms.uTime.value = t;
      obj.getWorldQuaternion(q); camera.getWorldQuaternion(cq);
      halo.quaternion.copy(q.invert().multiply(cq));
      ringMat.opacity = 0.8 + 0.15 * Math.sin(t * 2.3);
    },
  };
}
