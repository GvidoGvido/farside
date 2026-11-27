// Buildings drawn from OpenStreetMap (where Google has no 3D, or offline): walls with storeys and window bays laid out
// from each building's own height and wall direction, and roofs from Google's aerial photo of that very roof.
//  · The roof photo: Google's tiles rendered straight down around you into a texture (see backdrop.ts shootRoofs); a
//    roof shows the photo at its footprint, so every roof is the real one, its colour, its skylights, its solar panels.
//  · Facades: 3 m bays along each wall and 3.2 m storeys from the building's foot; glass a darker, cooler shade of the
//    wall; a plinth line at the ground floor. The same layout (FACADE_GLSL) lights a share of the windows at night in the
//    city-lights pass, so lit windows sit exactly in the drawn ones.
// The geometry carries uv = (base, top) per vertex: the building's foot and roof heights, in the mesh's own frame.
import * as THREE from 'three';

/** Window layout shared by the day material and the night lights: 1 inside a window pane, else 0; `cell` names it. */
export const FACADE_GLSL = /* glsl */ `
  float fsHash(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float facadeWin(vec3 w, vec3 n, float base, float top, out vec3 cell){
    // one way round for every wall: the building's material had the mesh's normal (outlines wound either way, so some
    // walls faced in) and the night lights the screen's (always toward you); a flipped normal mirrored the bay grid, and
    // lit panes sat half off the drawn windows
    vec2 nh = normalize(n.xz + 1e-5); if (nh.x < -1e-3 || (abs(nh.x) <= 1e-3 && nh.y < 0.0)) nh = -nh;
    n = vec3(nh.x, 0.0, nh.y);
    vec2 t = vec2(-n.z, n.x);
    float s = dot(w.xz, t) / 3.0, fl = (w.y - base) / 3.2;
    cell = vec3(floor(s), floor(fl), floor(dot(w.xz, normalize(n.xz + 1e-5)) * 0.5));
    vec2 f = vec2(fract(s), fract(fl));
    // towers (over 40 m) are curtain walls: glass nearly bay to bay, floor to floor
    float tall = step(40.0, top - base);
    float pane = step(mix(0.26, 0.05, tall), f.x) * step(f.x, mix(0.74, 0.95, tall)) * step(mix(0.3, 0.14, tall), f.y) * step(f.y, mix(0.8, 0.95, tall));
    // not in the parapet, and only on walls tall enough for a storey
    return pane * step(w.y, top - 0.9) * step(2.6, top - base) * step(0.0, fl);
  }`;

export function facadeMaterial(roof: { map: THREE.Texture | null; box: THREE.Vector3 }) {
  const m = new THREE.ShaderMaterial({
    uniforms: { uRoof: { value: roof.map }, uRoofOn: { value: roof.map ? 1 : 0 }, uBox: { value: roof.box }, uGrow: { value: 0 } },
    vertexColors: true, side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vW, vN, vC; varying vec2 vBT; uniform float uGrow;
      void main(){ vec3 p = position;
        // as the mask of Google's 3D Maps (uGrow 1): roofs raised 4 m (a taller rule left slabs of Google's sky over slim towers), so Google's own taller
        // buildings are never cut off by the sky drawn over them
        // (near: 4 m taller; far off, where Google's own view has simplified its buildings: a tenth lower, so its towers
        // are never cut by the sky and no pale blocks of its sky stand on the horizon)
        if (uGrow > 0.0 && p.y > uv.x + 0.5) { vec4 wp = modelMatrix * vec4(p, 1.0); p.y = length(wp.xz) < 700.0 ? p.y + 4.0 : uv.x + (uv.y - uv.x) * 0.9; }
        vec4 w = modelMatrix * vec4(p, 1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); vC = color;
        vBT = uv + vec2(modelMatrix[3][1]); gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uRoof; uniform float uRoofOn, uGrow; uniform vec3 uBox; varying vec3 vW, vN, vC; varying vec2 vBT;
      ${FACADE_GLSL}
      void main(){
        vec3 col = vC;
        if (abs(vN.y) > 0.5) {
          // the roof: Google's photo of it (uBox: the photo's centre x, z and half-width)
          vec2 ruv = vec2(vW.x - uBox.x + uBox.z, uBox.z - (vW.z - uBox.y)) / (2.0 * uBox.z);
          if (uRoofOn > 0.5 && ruv.x > 0.0 && ruv.x < 1.0 && ruv.y > 0.0 && ruv.y < 1.0) col = texture2D(uRoof, ruv).rgb * 0.95;
        } else {
          vec3 cell; float win = facadeWin(vW, vN, vBT.x, vBT.y, cell);
          float fl = (vW.y - vBT.x) / 3.2;
          // glass: dark and a little cool, each pane a touch different (reflections, blinds)
          vec3 glass = mix(vec3(0.045, 0.055, 0.07), vC * 0.45, 0.35) * (0.8 + 0.5 * fsHash(cell));
          // a tower's glass reflects the sky: blue-grey, brighter toward the top and on panes catching the light
          float tall = step(40.0, vBT.y - vBT.x), up = clamp((vW.y - vBT.x) / max(vBT.y - vBT.x, 1.0), 0.0, 1.0);
          glass = mix(glass, vec3(0.16, 0.22, 0.3) * (0.75 + 0.45 * up) * (0.85 + 0.3 * fsHash(cell + 9.0)), tall);
          col = mix(col, glass, win);
          col *= 1.0 - 0.1 * smoothstep(0.93, 1.0, fract(fl)) * step(1.0, fl);   // a line at each floor slab
          col *= mix(0.82, 1.0, step(1.0, fl));                                  // the ground floor in shade
          col *= 1.0 - 0.12 * smoothstep(vBT.y - 0.9, vBT.y - 0.6, vW.y) + 0.12 * step(vBT.y - 0.35, vW.y); // parapet
        }
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return m;
}
