// Your hands, drawn from the tracked joints. In passthrough you see your real hands, so these stay hidden; they fade in
// as the room dims (fully immersed, your hands would otherwise vanish) and in the desktop emulator.
// Look: the standard WebXR hand shape (generic-hand, posed bone by bone from the joints) as dark glass with a soft
// light rim, like the rest of the UI; thumb and index tips glow amber and flare when you pinch. Drawn last, so a
// hand is never hidden behind a card or a dial (it is always the nearest thing to you).
// If the hand model can't load, a light skeleton (bones + joints) stands in.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const FINGERS = ['thumb', 'index-finger', 'middle-finger', 'ring-finger', 'pinky-finger'] as const;
const JOINTS: string[] = ['wrist'];
const BONES: [number, number][] = [];
for (const f of FINGERS) {
  let prev = 0;
  for (const part of f === 'thumb' ? ['metacarpal', 'phalanx-proximal', 'phalanx-distal', 'tip'] : ['metacarpal', 'phalanx-proximal', 'phalanx-intermediate', 'phalanx-distal', 'tip']) {
    JOINTS.push(`${f}-${part}`); const i = JOINTS.length - 1; BONES.push([prev, i]); prev = i;
  }
}
const idx = (n: string) => JOINTS.indexOf(n);
for (const [a, b] of [['index-finger-phalanx-proximal', 'middle-finger-phalanx-proximal'], ['middle-finger-phalanx-proximal', 'ring-finger-phalanx-proximal'], ['ring-finger-phalanx-proximal', 'pinky-finger-phalanx-proximal']] as [string, string][]) BONES.push([idx(a), idx(b)]);
const THUMB_TIP = idx('thumb-tip'), INDEX_TIP = idx('index-finger-tip');
const ON_TOP = 1000;

// skinned glass: dark body, light rim toward the edges (fresnel)
const VERT = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  varying vec3 vN; varying vec3 vV;
  void main() {
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    vec4 mv = modelViewMatrix * vec4(transformed, 1.0);
    vN = normalize(transformedNormal); vV = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }`;
const glassMat = new THREE.ShaderMaterial({
  vertexShader: VERT,
  fragmentShader: /* glsl */ `
    uniform vec3 uBase; uniform vec3 uRim; uniform float uOpacity; varying vec3 vN; varying vec3 vV;
    void main() {
      float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.4);
      gl_FragColor = vec4(mix(uBase, uRim, f), uOpacity * (0.34 + 0.66 * f));
    }`,
  uniforms: { uBase: { value: new THREE.Color(0x141a24) }, uRim: { value: new THREE.Color(0xd8f3ff) }, uOpacity: { value: 1 } },
  transparent: true, depthWrite: false, depthFunc: THREE.LessEqualDepth,
});
// depth-only pass first, so the glass shows its outer surface only (no fingers seen through the palm)
const depthMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: 'void main(){ gl_FragColor = vec4(0.0); }', colorWrite: false, depthWrite: true });

class OneHand {
  readonly group = new THREE.Group();
  private skel = new THREE.Group(); private bones: THREE.InstancedMesh; private joints: THREE.InstancedMesh; private tips: THREE.Sprite[];
  private P = JOINTS.map(() => new THREE.Vector3()); private Q = JOINTS.map(() => new THREE.Quaternion()); private ok = false;
  /** the posed hand model: lives in the XR reference space (its parent carries the player transform) */
  private space = new THREE.Group(); private meshBones: (THREE.Object3D | undefined)[] = []; private hasMesh = false;
  private refP = JOINTS.map(() => new THREE.Vector3()); private refQ = JOINTS.map(() => new THREE.Quaternion());
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private s = new THREE.Vector3(); private up = new THREE.Vector3(0, 1, 0);
  constructor(glow: THREE.Texture, handedness: 'left' | 'right') {
    // skeleton fallback
    const boneMat = new THREE.MeshBasicMaterial({ color: 0xf4f1ea, transparent: true, opacity: 0.55, depthWrite: false });
    this.bones = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 6, 1, true), boneMat, BONES.length);
    this.joints = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshBasicMaterial({ color: 0x8fe8ff, transparent: true, opacity: 0.7, depthWrite: false }), JOINTS.length);
    for (const o of [this.bones, this.joints]) { o.frustumCulled = false; o.renderOrder = ON_TOP + 2; this.skel.add(o); }
    this.tips = [THUMB_TIP, INDEX_TIP].map(() => new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xffb547, transparent: true, depthWrite: false, depthTest: false, blending: THREE.AdditiveBlending })));
    for (const t of this.tips) { t.renderOrder = ON_TOP + 3; this.group.add(t); }
    this.space.matrixAutoUpdate = false;
    this.group.add(this.skel, this.space); this.group.visible = false;
    new GLTFLoader().load(`models/hands/${handedness}.glb`, (gltf) => {
      const obj = gltf.scene.children[0]; this.space.add(obj);
      const mesh = obj.getObjectByProperty('type', 'SkinnedMesh') as THREE.SkinnedMesh | undefined;
      if (!mesh) return;
      mesh.frustumCulled = false; mesh.material = depthMat; mesh.renderOrder = ON_TOP;
      const skin = mesh.clone(); skin.material = glassMat; skin.renderOrder = ON_TOP + 1; mesh.parent!.add(skin);
      this.meshBones = JOINTS.map((n) => obj.getObjectByName(n));
      this.hasMesh = this.meshBones.every(Boolean);
      this.skel.visible = !this.hasMesh;
    }, undefined, () => { this.hasMesh = false; });
  }
  /** pose for each joint, in the XR reference space; `toWorld` maps reference space into the scene */
  set(get: (name: string) => { p: THREE.Vector3; q: THREE.Quaternion } | null, toWorld: THREE.Matrix4) {
    this.ok = true;
    for (let i = 0; i < JOINTS.length; i++) {
      const j = get(JOINTS[i]); if (!j) { this.ok = false; return; }
      this.refP[i].copy(j.p); this.refQ[i].copy(j.q); this.P[i].copy(j.p).applyMatrix4(toWorld);
    }
    this.space.matrix.copy(toWorld); this.space.matrixWorldNeedsUpdate = true;
  }
  lost() { this.ok = false; }
  /** where the index fingertip is right now (world), if tracked */
  indexTip() { return this.ok ? this.P[INDEX_TIP].clone() : null; }
  draw(opacity: number, pinch: number) {
    this.group.visible = this.ok && opacity > 0.01;
    if (!this.group.visible) return;
    if (this.hasMesh) {
      glassMat.uniforms.uOpacity.value = opacity;
      this.meshBones.forEach((b, k) => { b!.position.copy(this.refP[k]); b!.quaternion.copy(this.refQ[k]); });
    } else {
      (this.bones.material as THREE.MeshBasicMaterial).opacity = 0.55 * opacity;
      (this.joints.material as THREE.MeshBasicMaterial).opacity = 0.7 * opacity;
      BONES.forEach(([a, b], k) => {
        const A = this.P[a], B = this.P[b], len = A.distanceTo(B);
        this.q.setFromUnitVectors(this.up, this.s.subVectors(B, A).normalize());
        this.m.compose(A.clone().add(B).multiplyScalar(0.5), this.q, new THREE.Vector3(0.0028, len, 0.0028)); this.bones.setMatrixAt(k, this.m);
      });
      this.P.forEach((p, k) => { this.m.compose(p, this.q.identity(), this.s.setScalar(k === THUMB_TIP || k === INDEX_TIP ? 0.0055 : 0.0042)); this.joints.setMatrixAt(k, this.m); });
      this.bones.instanceMatrix.needsUpdate = true; this.joints.instanceMatrix.needsUpdate = true;
    }
    [THUMB_TIP, INDEX_TIP].forEach((j, k) => {
      const sp = this.tips[k]; sp.position.copy(this.P[j]); sp.scale.setScalar(0.022 + 0.022 * pinch);
      sp.material.opacity = opacity * (0.35 + 0.65 * pinch);
    });
  }
}

export class Hands {
  readonly group = new THREE.Group();
  private l: OneHand; private r: OneHand; private k = 0;
  constructor(glow: THREE.Texture) { this.l = new OneHand(glow, 'left'); this.r = new OneHand(glow, 'right'); this.group.add(this.l.group, this.r.group); }
  indexTip(side: 'left' | 'right') { return (side === 'left' ? this.l : this.r).indexTip(); }
  /** Call every frame. `want` 0..1: how visible the hands should be. `toWorld`: reference space → scene. */
  update(dt: number, session: XRSession | null, frame: XRFrame | undefined, ref: XRReferenceSpace | undefined, toWorld: THREE.Matrix4, want: number, pinchL: boolean, pinchR: boolean) {
    this.k += (want - this.k) * Math.min(1, dt * 4);
    this.l.lost(); this.r.lost();
    if (session && frame && ref && frame.getJointPose && this.k > 0.01) {
      for (const src of session.inputSources) {
        const hand = src.hand; if (!hand) continue;
        const target = src.handedness === 'left' ? this.l : src.handedness === 'right' ? this.r : null; if (!target) continue;
        target.set((n) => {
          const sp = hand.get(n as XRHandJoint); const pose = sp && frame.getJointPose!(sp, ref); if (!pose) return null;
          const t = pose.transform;
          return { p: new THREE.Vector3(t.position.x, t.position.y, t.position.z), q: new THREE.Quaternion(t.orientation.x, t.orientation.y, t.orientation.z, t.orientation.w) };
        }, toWorld);
      }
    }
    this.l.draw(this.k, pinchL ? 1 : 0); this.r.draw(this.k, pinchR ? 1 : 0);
  }
}
