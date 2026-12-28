// Black sea that follows the camera (GDD 3.1, 28.2): #1d2126 deep water, salt foam on the shores,
// weak sky reflection (0.25). World-state mask: harvested coast (R) turns Tailwind turquoise again,
// ember (G) warms it, blight (B) greys it.
// API: setSurge(x,z,r,h,{ease}) local water-level bump (늘봄 해일), clearSurge(), levelAt(x,z),
//      addPool(x,y,z,r,opts) small reflective basin planes (소금 대야 / 진짜 상태), removePool(mesh), setVisible(v).
import * as THREE from 'three';
import { macroData, height, HALF } from './heightfield.js';
import { restoreMask, openGrade, RESTORE_GLSL, GRADE_GLSL } from './restore.js';

const WAVE_GLSL = `
float seaWave(vec2 p, float t) {
  return sin(p.x * 0.05 + t * 0.8) * 0.3 + sin(p.y * 0.07 - t * 0.95) * 0.24 + sin((p.x + p.y) * 0.13 + t * 1.5) * 0.09;
}
float surgeAt(vec2 p) {
  if (uSurge.w == 0.0) return 0.0;
  float d = distance(p, uSurge.xy) / max(uSurge.z, 1.0);
  return uSurge.w * exp(-d * d * 2.2);
}`;

const VERT = `
uniform float uTime;
uniform vec4 uSurge;
varying vec3 vWorld;
varying float vSurge;
${WAVE_GLSL}
#include <fog_pars_vertex>
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  float s = surgeAt(wp.xz);
  wp.y += seaWave(wp.xz, uTime) * (1.0 + s * 0.15) + s;
  vSurge = s;
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = `
uniform float uTime; uniform sampler2D uDepth; uniform vec4 uSurge;
uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uFoam; uniform vec3 uSky; uniform vec3 uSunDir; uniform float uHalf; uniform float uNight;
uniform vec3 uHarvestDeep; uniform vec3 uHarvestShallow; uniform float uRefl; uniform vec3 uHero;
varying vec3 vWorld; varying float vSurge;
${RESTORE_GLSL}
${GRADE_GLSL}
float hsh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hsh(i), hsh(i + vec2(1, 0)), f.x), mix(hsh(i + vec2(0, 1)), hsh(i + vec2(1, 1)), f.x), f.y); }
#include <fog_pars_fragment>
void main() {
  vec2 uv = (vWorld.xz + uHalf) / (2.0 * uHalf);
  float depth = 30.0;
  if (uv.x > 0.0 && uv.x < 1.0 && uv.y > 0.0 && uv.y < 1.0) depth = texture2D(uDepth, uv).r * 30.0;
  depth += vSurge;
  float shallow = 1.0 - smoothstep(0.0, 12.0, depth);
  vec3 m = rsMask(vWorld.xz);
  vec3 deepC = mix(uDeep, uHarvestDeep, m.r);
  vec3 shalC = mix(uShallow, uHarvestShallow, m.r);
  vec3 col = rsGrade(mix(deepC, shalC, shallow), m.r, 1.0); // open-world grade: the water body only, not the sky, the glint or the foam
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(viewDir.y, 0.0), 3.0);
  col = mix(col, uSky, fres * uRefl);
  vec3 refl = reflect(-viewDir, vec3(0.0, 1.0, 0.0));
  float sun = pow(max(dot(refl, uSunDir), 0.0), 160.0);
  col += vec3(0.85, 0.82, 0.76) * sun * 0.6 * (1.0 - uNight) * (1.0 - m.b * 0.5);
  // salt foam: broken bands on the shore + drifting scum
  float n = vnoise(vWorld.xz * 0.18 + vec2(uTime * 0.05, -uTime * 0.03));
  float band = smoothstep(2.4, 0.0, depth) * (0.55 + 0.45 * sin(depth * 5.0 - uTime * 1.6 + n * 3.0));
  float scum = smoothstep(0.72, 0.9, vnoise(vWorld.xz * 0.05 + uTime * 0.01)) * shallow * 0.5;
  float surgeFoam = smoothstep(0.4, 2.0, vSurge) * (0.5 + 0.5 * n);
  col = mix(col, uFoam, clamp(band * (0.55 + 0.45 * n) + scum + surgeFoam, 0.0, 1.0) * 0.75);
  // ember warmth and blight greying (same rule as patchRestore, without the pastel step)
  col = mix(col, col * vec3(1.25, 0.95, 0.75) + 0.03, m.g * 0.6);
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(col, vec3(l) * vec3(0.95, 0.92, 1.0), m.b * 0.6);
  col *= 1.0 - uNight * 0.6;
  // deep water hides the straight edge where the seabed mesh ends; not right around the hero, or a crest covers the swimmer completely
  gl_FragColor = vec4(col, mix(0.94, 1.0, smoothstep(14.0, 24.0, depth) * smoothstep(9.0, 18.0, distance(uHero, vWorld))));
  #include <fog_fragment>
}`;

// Basin / puddle: still, mirror-like disc that can "reveal" (brighter, sharper reflection) on demand.
const POOL_VERT = `
varying vec3 vWorld; varying vec2 vLocal;
#include <fog_pars_vertex>
void main() {
  vLocal = position.xy;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vec4 mvPosition = viewMatrix * wp;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const POOL_FRAG = `
uniform float uTime; uniform vec3 uSky; uniform vec3 uTint; uniform float uReveal; uniform float uRipple; uniform float uNight; uniform float uR;
varying vec3 vWorld; varying vec2 vLocal;
#include <fog_pars_fragment>
void main() {
  float r = length(vLocal) / uR;
  float ring = sin(r * 38.0 - uTime * 3.0) * uRipple * (1.0 - r);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  float fres = pow(1.0 - max(viewDir.y, 0.0), 2.0);
  vec3 col = mix(uTint, uSky, clamp(fres * (0.35 + 0.5 * uReveal) + ring * 0.08, 0.0, 1.0));
  col += vec3(0.81, 0.89, 1.0) * uReveal * 0.18 * (1.0 - r); // 진짜 상태: cold clear light from below
  col *= 1.0 - uNight * 0.45 * (1.0 - uReveal);
  float edge = smoothstep(1.0, 0.92, r);
  gl_FragColor = vec4(col, edge * 0.92);
  #include <fog_fragment>
}`;

/**
 * The seabed beyond the world: the terrain mesh stops at HALF, and a swimmer near the edge saw through the clear water
 * around him the straight line where it ends (the sky behind it is brighter). A plain dark floor goes on from there.
 * It starts a little inside and below the edge, so no gap shows at any level of detail.
 */
function seabedApron() {
  const IN = HALF - 6, OUT = HALF + 1500, STEP = 32, v = [], idx = [];
  const side = (at) => {
    const n0 = v.length / 3, m = Math.round(2 * IN / STEP);
    for (let i = 0; i <= m; i++) {
      const t = -1 + 2 * i / m, [x, z] = at(t * IN, IN), [X, Z] = at(t * OUT, OUT), y = Math.min(-6, height(x, z) - 1.5);
      v.push(x, y, z, X, y, Z);
      if (i) { const k = n0 + i * 2; idx.push(k - 2, k - 1, k, k, k - 1, k + 1); }
    }
  };
  side((a, b) => [a, b]); side((a, b) => [-a, -b]); side((a, b) => [b, -a]); side((a, b) => [-b, a]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); g.setIndex(idx); g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: '#1f2427', side: THREE.DoubleSide }));
  m.name = 'water.apron'; m.visible = false; m.frustumCulled = false; m.matrixAutoUpdate = false;
  return m;
}

export class Water {
  constructor(scene) {
    this.scene = scene;
    const { data, N } = macroData();
    const R = 512;
    const tex = new Uint8Array(R * R * 4);
    for (let j = 0; j < R; j++) for (let i = 0; i < R; i++) {
      const si = Math.floor(i / (R - 1) * (N - 1)), sj = Math.floor(j / (R - 1) * (N - 1));
      const h = data[sj * N + si];
      const d = Math.max(0, Math.min(30, -h));
      const o = (j * R + i) * 4;
      tex[o] = Math.round(d / 30 * 255); tex[o + 1] = 0; tex[o + 2] = 0; tex[o + 3] = 255;
    }
    const depthTex = new THREE.DataTexture(tex, R, R, THREE.RGBAFormat);
    depthTex.magFilter = THREE.LinearFilter; depthTex.minFilter = THREE.LinearFilter;
    depthTex.needsUpdate = true;
    this.uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uDepth: { value: depthTex },
      uDeep: { value: new THREE.Color('#1d2126') }, uShallow: { value: new THREE.Color('#353b3d') },
      uFoam: { value: new THREE.Color('#c9c6bb') },
      uHarvestDeep: { value: new THREE.Color('#2f7fa8') }, uHarvestShallow: { value: new THREE.Color('#6fe0d6') },
      uSky: { value: new THREE.Color('#9a978d') }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uHalf: { value: HALF }, uNight: { value: 0 }, uRefl: { value: 0.25 },
      uSurge: { value: new THREE.Vector4(0, 0, 1, 0) }, uHero: { value: new THREE.Vector3(0, 9999, 0) },
    }]);
    for (const k of ['uRestoreMask', 'uHarvestGlobal', 'uEmberGlobal', 'uBlightGlobal', 'uWorldHalf']) this.uniforms[k] = restoreMask.uniforms[k];
    this.uniforms.uGrade = openGrade.uGrade; this.uniforms.uGradeLift = openGrade.uGradeLift; // shared: the sky writes them
    const mat = new THREE.ShaderMaterial({ uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, fog: true, depthWrite: true });
    // concentric grid: dense near center
    const geo = new THREE.PlaneGeometry(6000, 6000, 160, 160);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const r = Math.hypot(x, z) / 3000;
      const k = Math.pow(r, 1.8) / Math.max(r, 1e-4);
      pos.setX(i, x * k); pos.setZ(i, z * k);
    }
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'water.sea';
    scene.add(this.mesh);
    this.apron = seabedApron();
    scene.add(this.apron);
    this.pools = [];
    this._surge = { x: 0, z: 0, r: 1, h: 0, target: 0, ease: 0 };
    this._visible = true;
  }

  update(dt, camera, sky, hero = null) {
    if (hero) {
      this.uniforms.uHero.value.copy(hero);
      this.apron.visible = this.mesh.visible && HALF - Math.max(Math.abs(hero.x), Math.abs(hero.z)) < 420; // one draw call, only where it can be seen
    }
    this.uniforms.uTime.value += dt;
    this.mesh.position.set(Math.round(camera.position.x / 20) * 20, 0, Math.round(camera.position.z / 20) * 20);
    this.uniforms.uSky.value.copy(sky.colors.bottom).lerp(sky.colors.top, 0.3);
    this.uniforms.uSunDir.value.copy(sky.sunDir);
    const night = sky.uniforms.uNight.value;
    this.uniforms.uNight.value = night;
    // surge easing
    const S = this._surge;
    if (S.ease > 0 && S.h !== S.target) {
      const k = Math.min(1, dt / S.ease);
      S.h += (S.target - S.h) * k;
      if (Math.abs(S.target - S.h) < 0.01) S.h = S.target;
    }
    this.uniforms.uSurge.value.set(S.x, S.z, S.r, S.h);
    for (const p of this.pools) {
      const u = p.userData.pool.uniforms;
      u.uTime.value = this.uniforms.uTime.value;
      u.uSky.value.copy(this.uniforms.uSky.value);
      u.uNight.value = night;
      u.uRipple.value *= Math.max(0, 1 - dt * 0.8);
    }
  }

  /**
   * Local water-level bump (늘봄 해일): height h (m) at (x,z), Gaussian falloff with radius r.
   * opts.ease: seconds to approach h (0 = instant). h = 0 clears.
   */
  setSurge(x, z, r, h, opts = {}) {
    const S = this._surge;
    S.x = x; S.z = z; S.r = Math.max(1, r);
    S.target = h;
    S.ease = opts.ease || 0;
    if (!S.ease) S.h = h;
  }
  clearSurge(ease = 0) { this.setSurge(this._surge.x, this._surge.z, this._surge.r, 0, { ease }); }

  /** Visual wave height (approx) at a point, for floating things. */
  waveAt(x, z) {
    const t = this.uniforms.uTime.value;
    return Math.sin(x * 0.05 + t * 0.8) * 0.3 + Math.sin(z * 0.07 - t * 0.95) * 0.24 + Math.sin((x + z) * 0.13 + t * 1.5) * 0.09;
  }

  /** Water surface height at (x,z) including the surge (physics/bosses can test the player against it). */
  levelAt(x, z) {
    const S = this._surge;
    let s = 0;
    if (S.h !== 0) { const d = Math.hypot(x - S.x, z - S.z) / S.r; s = S.h * Math.exp(-d * d * 2.2); }
    return s + this.waveAt(x, z) * (1 + s * 0.15);
  }

  /**
   * Small still reflective basin (소금 대야, puddles). Returns the mesh; mesh.userData.pool has
   * { uniforms, setReveal(v 0..1), ripple(strength), setTint(hex) }.
   */
  addPool(x, y, z, r, opts = {}) {
    const uniforms = THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uSky: { value: new THREE.Color('#9a978d') }, uTint: { value: new THREE.Color(opts.tint || '#1d2126') },
      uReveal: { value: opts.reveal || 0 }, uRipple: { value: 0 }, uNight: { value: 0 }, uR: { value: r },
    }]);
    const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: POOL_VERT, fragmentShader: POOL_FRAG, transparent: true, fog: true, depthWrite: false });
    const geo = new THREE.CircleGeometry(r, Math.max(16, Math.min(48, Math.round(r * 10))));
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    mesh.renderOrder = 2;
    mesh.name = 'water.pool';
    mesh.userData.pool = {
      uniforms,
      setReveal: (v) => { uniforms.uReveal.value = Math.max(0, Math.min(1, v)); },
      ripple: (s = 1) => { uniforms.uRipple.value = Math.min(2, uniforms.uRipple.value + s); },
      setTint: (hex) => { uniforms.uTint.value.set(hex); },
    };
    mesh.visible = this._visible || !!opts.interior;
    mesh.userData.interiorPool = !!opts.interior;
    (opts.parent || this.scene).add(mesh);
    this.pools.push(mesh);
    return mesh;
  }

  removePool(mesh) {
    const i = this.pools.indexOf(mesh);
    if (i >= 0) this.pools.splice(i, 1);
    if (mesh?.parent) mesh.parent.remove(mesh);
    mesh?.geometry?.dispose?.(); mesh?.material?.dispose?.();
  }

  /** Hide/show the sea (interiors). Pools created with {interior:true} stay visible. */
  setVisible(v) {
    this._visible = !!v;
    this.mesh.visible = !!v; if (!v) this.apron.visible = false;
    for (const p of this.pools) if (!p.userData.interiorPool) p.visible = !!v;
  }
}
