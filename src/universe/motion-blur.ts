// Motion blur for the whole view as it turns: the planets, the Sun, the stars and the ground smear together, the way a
// camera would. Only while the view is turning: then the frame is drawn off screen and laid onto the screen smeared
// along how far everything slid across it this frame. Still, the frame is drawn straight to the screen as before.
import * as THREE from 'three';

export function installMotionBlur(renderer: THREE.WebGLRenderer, enabled: () => boolean) {
  const orig = renderer.render.bind(renderer);
  const rt = new THREE.WebGLRenderTarget(1, 1, { samples: 4, type: THREE.HalfFloatType });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uMap: { value: rt.texture }, uBlur: { value: new THREE.Vector2() } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform vec2 uBlur; varying vec2 vUv;
      void main(){
        vec4 c = vec4(0.0);
        for (int i = 0; i < 12; i++) c += texture2D(uMap, vUv + uBlur * (float(i) / 11.0 - 0.5));
        gl_FragColor = c / 12.0;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
    depthTest: false, depthWrite: false,
  });
  const quadScene = new THREE.Scene(), quadCam = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; quadScene.add(quad);
  const prevQ = new THREE.Quaternion(), q = new THREE.Quaternion(), inv = new THREE.Quaternion(), v = new THREE.Vector3();
  const blur = new THREE.Vector2(), want = new THREE.Vector2(), size = new THREE.Vector2();
  let have = false;

  renderer.render = (scene: THREE.Object3D, camera: THREE.Camera) => {
    // only the frame for the screen (off-screen passes, headsets and this pass itself go straight through)
    if (renderer.getRenderTarget() !== null || renderer.xr.isPresenting || scene === quadScene) return orig(scene, camera);
    // how far the world slid across the screen since the last frame (a half-frame shutter)
    camera.getWorldQuaternion(q);
    want.set(0, 0);
    const cam = camera as THREE.PerspectiveCamera;
    if (have && cam.isPerspectiveCamera) {
      v.set(0, 0, -1).applyQuaternion(prevQ).applyQuaternion(inv.copy(q).invert());
      const t = Math.tan((cam.fov * Math.PI) / 360);
      if (v.z < 0) want.set((v.x / -v.z) / (t * cam.aspect) * 0.5, (v.y / -v.z) / t * 0.5).multiplyScalar(0.6);
    }
    prevQ.copy(q); have = true;
    if (!enabled() || want.length() < 0.0015) want.set(0, 0); else if (want.length() > 0.06) want.setLength(0.06);
    blur.lerp(want, 0.5);
    if (blur.length() < 0.001) return orig(scene, camera);
    renderer.getDrawingBufferSize(size);
    if (rt.width !== size.x || rt.height !== size.y) rt.setSize(size.x, size.y);
    renderer.setRenderTarget(rt); renderer.clear(); orig(scene, camera); renderer.setRenderTarget(null);
    (mat.uniforms.uBlur.value as THREE.Vector2).copy(blur);
    const ac = renderer.autoClear; renderer.autoClear = false; orig(quadScene, quadCam); renderer.autoClear = ac;
  };
}
