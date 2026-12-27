// Vegetation & nature rendering toolkit (GDD 3, 28.2): one shared wind/glow/world-state shader for all nature
// props, procedural low-poly dark prop geometry (흰 재풀, 고사목, 갈대, 소금 결정, 곰팡이 버섯, 얼어붙은 낙과 조각상,
// 유품), cell-chunked InstancedMesh layers with distance culling, lazy near-field ground cover and ambient particles.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchRestore, restoreMask, charLight } from './restore.js';
import { height, normal, regionWeights, HALF } from './heightfield.js';
import { mulberry32, SimplexNoise, hashString } from '../core/noise.js';

export const CELL = 128;
export const CELLS = (2 * HALF) / CELL; // 16
export const cellOf = (v) => Math.max(0, Math.min(CELLS - 1, Math.floor((v + HALF) / CELL)));

// ------------------------------------------------------------------ small helpers
/** sRGB hex -> [r,g,b] 0..1 without color management (for raw shader colors). */
export function srgb(hex) {
  const c = typeof hex === 'string' ? parseInt(hex.replace('#', ''), 16) : hex;
  return [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
}

/** Position hash -> [-1, 1]. Same input position -> same value, so shared vertices stay welded. */
export function h3(x, y, z) {
  let h = Math.imul(Math.round(x * 53) | 0, 374761393) ^ Math.imul(Math.round(y * 53) | 0, 668265263) ^ Math.imul(Math.round(z * 53) | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return ((h >>> 0) / 4294967296) * 2 - 1;
}

const _c = new THREE.Color();
const _c2 = new THREE.Color();

/**
 * Turn a primitive into a mergeable nature part: non-indexed, attributes position/normal/color/aGlow.
 * o: { top: color at the part's top (gradient), jitter, jitterY, vary, glow, colorFn(x,y,z,t,color), glowFn(x,y,z,t) }
 */
export function part(geo, color, o = {}) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
  const pos = g.attributes.position;
  const n = pos.count;
  if (o.jitter) {
    const j = o.jitter, jy = o.jitterY ?? 1;
    for (let i = 0; i < n; i++) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      pos.setXYZ(i, x + h3(x, y, z) * j, y + h3(y + 3.1, z, x) * j * jy, z + h3(z - 1.7, x, y) * j);
    }
  }
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const span = Math.max(1e-4, bb.max.y - bb.min.y);
  const col = new Float32Array(n * 3);
  const glow = new Float32Array(n);
  const c0 = new THREE.Color(color);
  const c1 = o.top !== undefined ? new THREE.Color(o.top) : null;
  for (let i = 0; i < n; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const t = (y - bb.min.y) / span;
    _c.copy(c0);
    if (c1) _c.lerp(c1, t);
    if (o.colorFn) o.colorFn(x, y, z, t, _c);
    const v = 1 + (o.vary || 0) * h3(x * 1.31, y * 1.7, z * 1.13);
    col[i * 3] = _c.r * v; col[i * 3 + 1] = _c.g * v; col[i * 3 + 2] = _c.b * v;
    glow[i] = o.glowFn ? o.glowFn(x, y, z, t) : (o.glow || 0);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  g.computeVertexNormals();
  return g;
}

export function merge(parts) {
  const g = mergeGeometries(parts.filter(Boolean), false);
  g.computeBoundingSphere();
  g.computeBoundingBox();
  return g;
}

/**
 * Sweep a ring along a (planar) path. ref must be perpendicular to the path plane.
 * radii[i] per point; noise roughens the rings (rocky look).
 */
export function sweep(points, radii, segs, ref, noise = 0, seed = 0) {
  const n = points.length;
  const posArr = new Float32Array(n * segs * 3);
  const T = new THREE.Vector3(), N = new THREE.Vector3(), B = new THREE.Vector3(), P = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    T.subVectors(points[Math.min(i + 1, n - 1)], points[Math.max(i - 1, 0)]).normalize();
    N.crossVectors(ref, T).normalize();
    B.crossVectors(T, N).normalize();
    for (let j = 0; j < segs; j++) {
      const a = (j / segs) * Math.PI * 2;
      const nz = noise ? 1 + noise * h3(i * 1.7 + seed, j * 2.3, seed * 0.37) : 1;
      const r = radii[i] * nz;
      P.copy(points[i]).addScaledVector(N, Math.cos(a) * r).addScaledVector(B, Math.sin(a) * r);
      posArr.set([P.x, P.y, P.z], (i * segs + j) * 3);
    }
  }
  const idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < segs; j++) {
    const a = i * segs + j, b = i * segs + ((j + 1) % segs), c = a + segs, d = b + segs;
    idx.push(a, b, c, b, d, c); // outward-facing
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  g.setIndex(idx);
  return g;
}

/** Map local coords (x,y,z) of a geometry into a world basis: origin + X*x + Y*y + Z*z. */
export function frameMap(geo, origin, X, Y, Z) {
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    p.setXYZ(i,
      origin.x + X.x * x + Y.x * y + Z.x * z,
      origin.y + X.y * x + Y.y * y + Z.y * z,
      origin.z + X.z * x + Y.z * y + Z.z * z);
  }
  p.needsUpdate = true;
  return geo;
}

/** Append every triangle again with reversed winding (thin two-sided sheets on FrontSide materials). */
export function twoSided(arr) {
  const n = arr.length;
  for (let i = 0; i < n; i += 9) arr.push(arr[i], arr[i + 1], arr[i + 2], arr[i + 6], arr[i + 7], arr[i + 8], arr[i + 3], arr[i + 4], arr[i + 5]);
  return arr;
}

/** Build a triangle-soup geometry from flat [x,y,z,...] array. */
export function soup(arr) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(arr), 3));
  return g;
}

// ------------------------------------------------------------------ the shared nature shader
export const NATURE_UNIFORMS = {
  uTime: { value: 0 },
  uWind: { value: new THREE.Vector2(1, 0) },
  uGlow: { value: 0 }, // 0 day .. 1 night
};

/**
 * Lambert material with: vertex colors, per-vertex glow (aGlow, stronger at night), wind sway
 * (heavier where the ember channel has warmed the land), camera-distance fade (ground cover) and the
 * RGBA world-state patch (restore.js: harvest pastel / ember / blight).
 */
export function natureMaterial(o = {}) {
  const mat = new THREE.MeshLambertMaterial({
    vertexColors: true, flatShading: o.flat ?? true, side: o.side ?? THREE.FrontSide,
    transparent: !!o.transparent, opacity: o.opacity ?? 1, depthWrite: o.depthWrite ?? true,
  });
  const local = {
    uSway: { value: o.sway || 0 },
    uSwayH: { value: o.swayH || 1 },
    uFade: { value: new THREE.Vector2(o.fadeNear ?? 1e7, o.fadeFar ?? 2e7) },
    uGlowBase: { value: o.glowBase || 0 },
    uGlowNight: { value: o.glowNight || 0 },
    // 보조광: 세로로 선 얇은 면(풀잎·마른 줄기)은 해를 거의 못 받아 검게 뭉친다. 인물과 같은 낮/밤 보조광(restore.js charLight)을 제 색에 비례해 더한다.
    uNFill: { value: o.fill || 0 },
    uCharFill: charLight.uPlantFill,
  };
  mat.userData.nature = local;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, NATURE_UNIFORMS, local);
    for (const k of ['uRestoreMask', 'uEmberGlobal', 'uWorldHalf']) shader.uniforms[k] = restoreMask.uniforms[k];
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aGlow;
varying float vNGlow;
uniform float uTime;
uniform vec2 uWind;
uniform float uSway;
uniform float uSwayH;
uniform vec2 uFade;
uniform sampler2D uRestoreMask;
uniform float uEmberGlobal;
uniform float uWorldHalf;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{
  vNGlow = aGlow;
  #ifdef USE_INSTANCING
    mat4 nInst = instanceMatrix;
  #else
    mat4 nInst = mat4(1.0);
  #endif
  vec3 nBase = (modelMatrix * nInst * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float nFade = 1.0 - smoothstep(uFade.x, uFade.y, distance(nBase, cameraPosition));
  if (uSway > 0.0) {
    float nG = max(texture2D(uRestoreMask, (nBase.xz + uWorldHalf) / (2.0 * uWorldHalf)).g, uEmberGlobal);
    float nK = clamp(position.y / uSwayH, 0.0, 1.0);
    nK *= nK;
    float nPh = dot(nBase.xz, vec2(0.37, 0.23));
    float nS = 0.55 + sin(uTime * 1.3 + nPh) * 0.45 + sin(uTime * 3.1 + nPh * 1.9) * 0.15;
    vec2 nOff = uWind * (nS * uSway * nK * (0.6 + 0.4 * nG));
    mat3 nR = mat3(modelMatrix) * mat3(nInst);
    float nSc2 = max(dot(nR[0], nR[0]), 1e-4);
    transformed += (transpose(nR) * vec3(nOff.x, 0.0, nOff.y)) / nSc2;
  }
  transformed *= nFade;
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
varying float vNGlow;
uniform float uGlow;
uniform float uGlowBase;
uniform float uGlowNight;
uniform float uNFill;
uniform float uCharFill;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  totalEmissiveRadiance += diffuseColor.rgb * (vNGlow * (uGlowBase + uGlow * uGlowNight) + uNFill * uCharFill);`);
  };
  patchRestore(mat);
  // all nature materials share one shader variant (uniforms differ), but must not share a program
  // with plain patched materials, whose onBeforeCompile differs.
  mat.customProgramCacheKey = () => 'nature-v4';
  return mat;
}

// ------------------------------------------------------------------ prop geometry library (GDD 28.2)
// 흰 재풀, 고사목, 갈대, 소금 결정, 곰팡이 버섯, 얼어붙은 낙과 조각상. Desaturated, ash-coated, still.
const PI = Math.PI;
const ico = (r, d = 0) => new THREE.IcosahedronGeometry(r, d);
const V3 = (x, y, z) => new THREE.Vector3(x, y, z);

/** A bent branch: tapered tube from a to b with a mid bend. */
function branch(ax, ay, az, bx, by, bz, r0, r1, bend, color, top) {
  const m = V3((ax + bx) / 2 + bend[0], (ay + by) / 2 + bend[1], (az + bz) / 2 + bend[2]);
  const pts = [V3(ax, ay, az), m, V3(bx, by, bz)];
  const ref = V3(-(bz - az), 0, bx - ax);
  if (ref.lengthSq() < 1e-6) ref.set(1, 0, 0);
  ref.normalize();
  return part(sweep(pts, [r0, (r0 + r1) / 2, r1], 5, ref), color, { top, jitter: r0 * 0.05 });
}

function deadTree() {
  const bark = '#6b6257', barkT = '#8c8375'; // 지역 색을 밝힌 뒤로 검은 실루엣이 되지 않게 올렸다
  const parts = [
    branch(0, -0.3, 0, 0.25, 5.6, 0.1, 0.38, 0.16, [0.3, 0, -0.2], bark, barkT),
    branch(0.1, 2.6, 0.05, 1.9, 4.6, 0.6, 0.16, 0.05, [0.2, 0.4, 0], bark, barkT),
    branch(0.15, 3.4, 0, -1.6, 5.4, -0.4, 0.14, 0.04, [-0.2, 0.3, 0.2], bark, barkT),
    branch(0.22, 4.4, 0.08, 0.9, 6.6, -1.2, 0.1, 0.03, [0.1, 0.2, -0.2], bark, barkT),
    branch(0.2, 5.0, 0.1, -0.6, 6.4, 1.1, 0.08, 0.02, [0, 0.2, 0.2], bark, barkT),
    part(ico(0.55, 0).scale(1.4, 0.4, 1.2).translate(0, 0.05, 0), '#5a5248', { jitter: 0.1 }),
  ];
  const far = merge([
    part(new THREE.CylinderGeometry(0.15, 0.38, 5.8, 4).translate(0, 2.8, 0), bark, { top: barkT }),
    part(new THREE.CylinderGeometry(0.03, 0.12, 2.6, 3).rotateZ(-0.9).translate(1.0, 4.2, 0), bark),
  ]);
  return { near: merge(parts), far, h: 6.8 };
}

function snagPine() {
  // a dead pine half-buried in 재눈: sparse drooping tiers, ash on every top surface
  const trunk = part(new THREE.CylinderGeometry(0.16, 0.36, 7.2, 5).translate(0, 3.5, 0), '#5f574e', { top: '#7c7468' });
  const tier = (r, h, y) => part(new THREE.ConeGeometry(r, h, 6, 1, true).translate(0, y + h / 2, 0), '#46524a', {
    jitter: 0.18, jitterY: 0.5,
    colorFn: (x, yy, z, t, c) => { if (t > 0.35 || h3(x * 3, yy, z * 3) > 0.2) c.lerp(_c2.set('#9a9b9e'), 0.75); },
  });
  const near = merge([trunk, tier(2.2, 2.4, 1.6), tier(1.6, 2.2, 3.4), tier(1.0, 1.8, 5.1),
    part(ico(1.6, 0).scale(1.6, 0.35, 1.6).translate(0, 0.1, 0), '#9a9b9e')]);
  const far = merge([
    part(new THREE.CylinderGeometry(0.2, 0.35, 7, 3).translate(0, 3.5, 0), '#5f574e'),
    part(new THREE.ConeGeometry(2.0, 5.6, 5).translate(0, 4.0, 0), '#5c6460', { top: '#9a9b9e' }),
  ]);
  return { near, far, h: 7.4 };
}

function mossyDead() {
  // 젖은 성소 숲 giant: drowned bark, black-green crowns, grey hanging moss
  const moss = new THREE.Color('#4f6e56');
  const trunk = part(new THREE.CylinderGeometry(1.8, 2.9, 22, 8, 3).translate(0, 11, 0), '#4a4138', {
    jitter: 0.35, top: '#5c5246',
    colorFn: (x, y, z, t, c) => { if (h3(x * 0.7, y * 0.3, z * 0.7) > 0.1) c.lerp(moss, 0.7); },
  });
  const roots = [];
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * PI * 2 + 0.4;
    const g = new THREE.ConeGeometry(1.4, 6.5, 5).rotateZ(PI / 2 - 0.55).translate(Math.cos(a) * 0.2, 1.2, 0);
    g.translate(2.6, 0, 0).rotateY(-a);
    roots.push(part(g, '#4a4138', { colorFn: (x, y, z, t, c) => { if (h3(x, y, z) > 0) c.lerp(moss, 0.75); } }));
  }
  const cr = [
    part(ico(7.0, 1).scale(1, 0.62, 1).translate(0, 25.5, 0), '#2f4a38', { top: '#4a6a50', jitter: 0.8, vary: 0.06 }),
    part(ico(5.0, 1).scale(1, 0.7, 1).translate(5.2, 22.2, 2.2), '#33503c', { top: '#507058', jitter: 0.5 }),
    part(ico(4.4, 0).translate(-4.6, 23.2, -3.0), '#2f4a38', { top: '#4a6a50', jitter: 0.4 }),
  ];
  const hang = [];
  for (let i = 0; i < 9; i++) {
    const a = i * 2.1, r = 3.8 + (i % 3) * 1.7;
    hang.push(part(new THREE.ConeGeometry(0.42, 4.2, 4).rotateX(PI).translate(Math.cos(a) * r, 20.0 - (i % 2), Math.sin(a) * r), '#6a7468', { glow: 0.05 }));
  }
  const near = merge([trunk, ...roots, ...cr, ...hang]);
  const far = merge([
    part(new THREE.CylinderGeometry(2.0, 2.9, 22, 5).translate(0, 11, 0), '#4a4138'),
    part(ico(7.6, 0).scale(1, 0.66, 1).translate(0, 25.5, 0), '#2f4a38', { top: '#4a6a50' }),
  ]);
  return { near, far, h: 31 };
}

/**
 * Giant mushroom cap profile (r, y), from the middle of the gills outward and up to the tip: LatheGeometry faces outward only when the
 * profile runs this way (the other way round one looks through the dark top onto the gills). The gills reach the axis, so there is no gap
 * around the stem.
 */
export function capProfile(R, top, under) {
  const k = top - under;
  return [
    [0.001, under + k * 0.1], [R * 0.75, under], [R * 0.97, under + k * 0.06], [R, top - k * 0.75],
    [R * 0.9, top - k * 0.48], [R * 0.72, top - k * 0.22], [R * 0.45, top - k * 0.05], [0.001, top],
  ].map(([r, y]) => new THREE.Vector2(r, y));
}

/** Mold mushroom parts: pale wet stem, bruised dark cap, faint sick-green gills (glow). */
function mushroomParts(stemR0, stemR1, stemH, capR, capTop, capUnder, segs = 9, spots = 6, seed = 1) {
  const parts = [];
  parts.push(part(new THREE.CylinderGeometry(stemR1, stemR0, stemH, segs, 3).translate(0, stemH / 2, 0), '#7a756a', { top: '#9a948a', jitter: stemR0 * 0.07, vary: 0.05 }));
  parts.push(part(ico(stemR0 * 1.35, 0).scale(1, 0.55, 1).translate(0, stemR0 * 0.3, 0), '#5a564e'));
  const under = capUnder + (capTop - capUnder) * 0.18;
  parts.push(part(new THREE.LatheGeometry(capProfile(capR, capTop, capUnder), segs + 3), '#34313b', {
    top: '#4a4652', vary: 0.06,
    colorFn: (x, y, z, t, c) => { if (y < under) c.set('#5d7a63'); },
    glowFn: (x, y) => (y < under ? 0.55 : 0.0),
  }));
  const rng = mulberry32(seed);
  for (let i = 0; i < spots; i++) {
    const a = rng() * PI * 2, rr = capR * (0.2 + rng() * 0.55);
    const yy = capTop - (capTop - capUnder) * (0.05 + 0.4 * (rr / capR) * (rr / capR));
    parts.push(part(ico(capR * (0.07 + rng() * 0.05), 0).scale(1, 0.45, 1).translate(Math.cos(a) * rr, yy, Math.sin(a) * rr), '#6a6a5e'));
  }
  return parts;
}

function giantMold() {
  const near = merge(mushroomParts(1.25, 0.85, 10, 5.4, 12.6, 9.7, 8, 4, 7));
  const far = merge([
    part(new THREE.CylinderGeometry(0.9, 1.2, 10, 4).translate(0, 5, 0), '#7a756a'),
    part(new THREE.ConeGeometry(5.4, 3.0, 7).translate(0, 11.1, 0), '#34313b', { top: '#4a4652' }),
  ]);
  return { near, far, h: 12.6, capR: 5.4, capUnder: 9.7, capTop: 12.6, stemR: 1.05 };
}

function moldShrooms() {
  const parts = [];
  const list = [[0, 0, 0.5, 0.26], [0.34, 0.2, 0.34, 0.2], [-0.26, 0.28, 0.28, 0.16], [0.1, -0.32, 0.22, 0.13]];
  for (const [x, z, hgt, r] of list) {
    parts.push(part(new THREE.CylinderGeometry(r * 0.25, r * 0.32, hgt, 5).translate(x, hgt / 2, z), '#8a847a'));
    parts.push(part(new THREE.SphereGeometry(r, 7, 3, 0, PI * 2, 0, PI / 2).scale(1, 0.7, 1).translate(x, hgt - r * 0.1, z), '#3e4a40', {
      top: '#5d7a63', glow: 0.35,
      colorFn: (xx, yy, zz, t, c) => { if (t > 0.55 && h3(xx * 9, yy * 9, zz * 9) > 0.5) c.set('#8a9a88'); },
    }));
  }
  return { near: merge(parts), h: 0.6 };
}

function boulder() {
  const bands = ['#3f302a', '#5e4a3e', '#4a3a32', '#6e4a36'].map((c) => new THREE.Color(c));
  return {
    near: merge([part(ico(2.2, 1).scale(1.25, 0.8, 1.05).translate(0, 1.15, 0), '#4a3a32', {
      jitter: 0.42,
      colorFn: (x, y, z, t, c) => { const b = Math.floor((y * 1.6 + h3(x, 0, z) * 0.3 + 10)) % 4; c.copy(bands[b]); },
    })]),
    h: 2.9,
  };
}

function rock() {
  return { near: merge([part(new THREE.DodecahedronGeometry(1.2, 0).scale(1, 0.72, 1).translate(0, 0.45, 0), '#4a4641', { top: '#6a665e', jitter: 0.22, vary: 0.08 })]), h: 1.3 };
}

function saltCrystal() {
  const rng = mulberry32(99);
  const parts = [];
  for (let i = 0; i < 6; i++) {
    const hgt = 0.8 + rng() * 1.9, r = 0.2 + rng() * 0.18;
    const g = new THREE.CylinderGeometry(r * 0.8, r * 1.1, hgt, 4).translate(0, hgt / 2, 0);
    const tip = new THREE.ConeGeometry(r * 0.8, r * 1.6, 4).translate(0, hgt + r * 0.8, 0);
    const ax = (rng() - 0.5) * 1.0, az = (rng() - 0.5) * 1.0, ox = (rng() - 0.5) * 0.8, oz = (rng() - 0.5) * 0.8;
    for (const gg of [g, tip]) gg.rotateX(ax).rotateZ(az).translate(ox, 0, oz);
    parts.push(part(g, '#a8a49a', { top: '#d2cec2', glow: 0.04 }));
    parts.push(part(tip, '#c9c6bb', { top: '#e2ded2', glow: 0.06 }));
  }
  parts.push(part(ico(1.0, 0).scale(1.3, 0.3, 1.1).translate(0, 0.05, 0), '#b9b5aa'));
  return { near: merge(parts), h: 2.8 };
}

/** 얼어붙은 낙과: a person frozen mid-step, one arm reaching toward the abyss, crusted in ash-ice. */
function statueStand() {
  const ice = '#9ea2a6', iceT = '#c4c8cc';
  const o = { top: iceT, jitter: 0.03, colorFn: (x, y, z, t, c) => { if (h3(x * 4, y * 4, z * 4) > 0.55) c.lerp(_c2.set('#6f7c8c'), 0.35); } };
  const parts = [
    part(new THREE.CylinderGeometry(0.13, 0.15, 0.9, 5).rotateX(0.18).translate(-0.13, 0.45, 0.05), ice, o),
    part(new THREE.CylinderGeometry(0.13, 0.15, 0.9, 5).rotateX(-0.3).translate(0.13, 0.45, -0.1), ice, o),
    part(new THREE.CylinderGeometry(0.24, 0.2, 0.75, 6).translate(0, 1.25, 0), ice, o),
    part(ico(0.16, 1).scale(1, 1.15, 1).translate(0, 1.82, 0.04), ice, o),
    part(new THREE.CylinderGeometry(0.06, 0.07, 0.7, 4).rotateX(-1.25).translate(0.18, 1.5, 0.36), ice, o), // reaching
    part(new THREE.CylinderGeometry(0.06, 0.07, 0.62, 4).rotateZ(0.22).translate(-0.3, 1.2, 0), ice, o),
    part(new THREE.CylinderGeometry(0.02, 0.02, 0.5, 3).translate(-0.12, 1.42, 0.2), '#6f7c8c'), // lanyard remnant
    part(ico(0.55, 0).scale(1.2, 0.35, 1.1).translate(0, 0.08, 0), '#a3a5a8', { jitter: 0.08 }),
  ];
  const far = merge([part(new THREE.CylinderGeometry(0.22, 0.28, 1.9, 4).translate(0, 0.95, 0), ice, { top: iceT })]);
  return { near: merge(parts), far, h: 2.0 };
}

function statueKneel() {
  const ice = '#9ea2a6', iceT = '#c4c8cc';
  const o = { top: iceT, jitter: 0.03 };
  const parts = [
    part(new THREE.CylinderGeometry(0.14, 0.16, 0.55, 5).rotateX(PI / 2).translate(0, 0.16, 0.15), ice, o),
    part(new THREE.CylinderGeometry(0.24, 0.22, 0.7, 6).rotateX(0.55).translate(0, 0.72, 0.1), ice, o),
    part(ico(0.16, 1).translate(0, 1.08, 0.36), ice, o),
    part(new THREE.CylinderGeometry(0.06, 0.07, 0.6, 4).rotateX(1.0).translate(0.22, 0.78, 0.38), ice, o),
    part(new THREE.CylinderGeometry(0.06, 0.07, 0.6, 4).rotateX(1.0).translate(-0.22, 0.78, 0.38), ice, o),
    part(ico(0.5, 0).scale(1.2, 0.3, 1.2).translate(0, 0.06, 0.1), '#a3a5a8', { jitter: 0.08 }),
  ];
  return { near: merge(parts), far: merge([part(ico(0.6, 0).scale(0.8, 1.0, 0.9).translate(0, 0.55, 0.1), ice, { top: iceT })]), h: 1.3 };
}

function ashGrass() {
  const a = [];
  const blades = 7;
  for (let b = 0; b < blades; b++) {
    const ang = (b / blades) * PI * 2 + (b % 2) * 0.4;
    const r = 0.05 + (b % 3) * 0.04;
    const cx = Math.cos(ang) * r, cz = Math.sin(ang) * r;
    const px = -Math.sin(ang) * 0.05, pz = Math.cos(ang) * 0.05;
    const hgt = 0.45 + ((b * 37) % 5) * 0.08;
    const lean = 0.2 + (b % 2) * 0.12;
    a.push(cx - px, 0, cz - pz, cx + px, 0, cz + pz, cx + Math.cos(ang) * lean, hgt, cz + Math.sin(ang) * lean);
  }
  return { near: merge([part(soup(twoSided(a)), '#7d7a5e', { top: '#dcd6b4' })]), h: 0.8 };
}

function reed() {
  const a = [];
  for (let b = 0; b < 5; b++) {
    const ang = b * 1.3, r = 0.08 + (b % 2) * 0.06;
    const cx = Math.cos(ang) * r, cz = Math.sin(ang) * r, px = -Math.sin(ang) * 0.025, pz = Math.cos(ang) * 0.025;
    const hgt = 1.4 + (b % 3) * 0.35;
    a.push(cx - px, 0, cz - pz, cx + px, 0, cz + pz, cx + Math.cos(ang) * 0.15, hgt, cz + Math.sin(ang) * 0.15);
  }
  return {
    near: merge([
      part(soup(twoSided(a)), '#757058', { top: '#b0a884' }),
      part(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 4).translate(0.15, 1.75, 0.02), '#5a4e3e'),
      part(new THREE.CylinderGeometry(0.035, 0.05, 0.26, 4).translate(-0.1, 1.55, 0.14), '#5a4e3e'),
    ]),
    h: 2.0,
  };
}

function deadFlower() {
  // 재꽃: a bleached stalk with its head hanging
  const stalk = soup(twoSided([-0.014, 0, 0, 0.014, 0, 0, 0.04, 0.42, 0]));
  return {
    near: merge([
      part(stalk, '#75715c', { top: '#8e8870' }),
      part(ico(0.06, 0).scale(1, 0.7, 1).translate(0.07, 0.38, 0), '#cfc8b8', { top: '#e2dccc' }),
    ]),
    h: 0.45,
  };
}

let _lib = null;
/** Shared prop geometries (built once). */
export function propLibrary() {
  if (_lib) return _lib;
  _lib = {
    deadTree: deadTree(), snagPine: snagPine(), mossyDead: mossyDead(), giantMold: giantMold(), moldShrooms: moldShrooms(),
    boulder: boulder(), rock: rock(), saltCrystal: saltCrystal(), statueStand: statueStand(), statueKneel: statueKneel(),
    grass: ashGrass(), reed: reed(), flower: deadFlower(),
  };
  return _lib;
}

// ------------------------------------------------------------------ keepsakes (유품) left around the landing craters
/** Small modern objects for crater scatter: geometry per kind, already colored (merge into one static mesh). */
export function keepsakeGeometry(kind) {
  switch (kind) {
    case 'phone': return merge([
      part(new THREE.BoxGeometry(0.075, 0.012, 0.15), '#1e2024'),
      part(new THREE.BoxGeometry(0.066, 0.004, 0.135).translate(0, 0.008, 0), '#26323e', { glow: 0.35 }),
    ]);
    case 'shoe': return merge([
      part(new THREE.BoxGeometry(0.11, 0.07, 0.27).translate(0, 0.035, 0), '#b8b2a4', { top: '#cfc8b8' }),
      part(new THREE.BoxGeometry(0.115, 0.025, 0.28).translate(0, 0.012, 0), '#4a4641'),
      part(new THREE.BoxGeometry(0.09, 0.05, 0.1).translate(0, 0.09, -0.07), '#9a948a'),
    ]);
    case 'umbrella': return merge([
      part(new THREE.ConeGeometry(0.5, 0.35, 8, 1, true).rotateZ(PI / 2 + 0.25).translate(0.1, 0.22, 0), '#22242a'),
      part(new THREE.CylinderGeometry(0.012, 0.012, 0.85, 4).rotateZ(PI / 2 + 0.25).translate(-0.3, 0.14, 0), '#5a5e63'),
    ]);
    case 'bag': return merge([
      part(new THREE.BoxGeometry(0.34, 0.42, 0.16).rotateX(-1.2).translate(0, 0.1, 0), '#3a4450', { top: '#4a5460', jitter: 0.01 }),
      part(new THREE.TorusGeometry(0.1, 0.018, 4, 8, PI).rotateX(-1.2).translate(0, 0.18, -0.12), '#2a2e34'),
    ]);
    case 'badge': return merge([
      part(new THREE.BoxGeometry(0.07, 0.004, 0.1), '#dcd8cc'),
      part(new THREE.BoxGeometry(0.05, 0.005, 0.02).translate(0, 0.002, 0.02), '#5a6a7a'),
      part(new THREE.TorusGeometry(0.16, 0.006, 3, 12).rotateX(PI / 2).translate(0, 0.004, -0.2), '#3e5a7a'),
    ]);
    case 'cup': return merge([
      part(new THREE.CylinderGeometry(0.045, 0.035, 0.12, 7).rotateZ(PI / 2).translate(0, 0.045, 0), '#d8d2c0', { top: '#e8e2d2' }),
      part(new THREE.CylinderGeometry(0.047, 0.047, 0.03, 7).rotateZ(PI / 2).translate(0.05, 0.045, 0), '#4a3a2e'),
    ]);
    case 'glasses': return merge([
      part(new THREE.TorusGeometry(0.03, 0.005, 3, 10).rotateX(PI / 2).translate(-0.04, 0.006, 0), '#1e1e20'),
      part(new THREE.TorusGeometry(0.03, 0.005, 3, 10).rotateX(PI / 2).translate(0.04, 0.006, 0), '#1e1e20'),
      part(new THREE.BoxGeometry(0.012, 0.004, 0.004).translate(0, 0.006, 0), '#1e1e20'),
    ]);
    default: return merge([part(new THREE.BoxGeometry(0.2, 0.1, 0.14).translate(0, 0.05, 0), '#5a564e')]); // 'box'
  }
}
export const KEEPSAKE_KINDS = ['phone', 'shoe', 'umbrella', 'bag', 'badge', 'cup', 'glasses', 'box'];
export const KEEPSAKE_KO = { phone: '깨진 휴대폰', shoe: '운동화 한 짝', umbrella: '접힌 우산', bag: '가방', badge: '사원증', cup: '종이컵', glasses: '안경', box: '도시락 통' };

export { mushroomParts };


// ------------------------------------------------------------------ chunked instanced layers
const _m4 = new THREE.Matrix4();

/** One prop kind: up to two InstancedMeshes (near/far LOD), instances bucketed in 128 m cells. */
export class PropLayer {
  constructor(scene, o) {
    this.scene = scene;
    this.name = o.name;
    this.o = o; // { near:{geo,mat}, far?:{geo,mat}, nearDist, farDist, castShadow }
    this.nearDist = o.nearDist;
    this.farDist = o.far ? o.farDist : o.nearDist;
    this._pending = [];
    this.count = 0;
    this.meshes = [];
  }

  /** Queue an instance: matrix elements (16), tint color (THREE.Color or [r,g,b]). */
  add(m, tint) {
    const e = m.elements;
    const t = Array.isArray(tint) ? tint : [tint.r, tint.g, tint.b];
    this._pending.push({ cell: cellOf(e[14]) * CELLS + cellOf(e[12]), e: Array.from(e), t, x: e[12], z: e[14] });
  }

  finalize() {
    const P = this._pending;
    P.sort((a, b) => a.cell - b.cell);
    const n = P.length;
    this.count = n;
    this.mats = new Float32Array(n * 16);
    this.cols = new Float32Array(n * 3);
    this.xs = new Float32Array(n);
    this.zs = new Float32Array(n);
    this.cellStart = new Int32Array(CELLS * CELLS + 1);
    let ci = 0;
    for (let i = 0; i < n; i++) {
      this.mats.set(P[i].e, i * 16);
      this.cols.set(P[i].t, i * 3);
      this.xs[i] = P[i].x; this.zs[i] = P[i].z;
      while (ci <= P[i].cell) this.cellStart[ci++] = i;
    }
    while (ci <= CELLS * CELLS) this.cellStart[ci++] = n;
    this._pending = null;
    const cap = Math.max(1, n);
    const mk = (spec) => {
      const mesh = new THREE.InstancedMesh(spec.geo, spec.mat, cap);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0;
      mesh.visible = false;
      mesh.frustumCulled = false;
      mesh.castShadow = !!spec.castShadow;
      mesh.receiveShadow = !!spec.receiveShadow;
      mesh.matrixAutoUpdate = false;
      mesh.name = 'nature-' + this.name;
      this.scene.add(mesh);
      this.meshes.push(mesh);
      return mesh;
    };
    this.nearMesh = mk({ ...this.o.near, castShadow: this.o.castShadow, receiveShadow: this.o.receiveShadow });
    this.farMesh = this.o.far ? mk({ ...this.o.far, castShadow: false }) : null;
  }

  /** Copy instances near the camera into the GPU buffers. */
  rebuild(cx, cz) {
    if (!this.count) return;
    const nd2 = this.nearDist * this.nearDist, fd2 = this.farDist * this.farDist;
    const near = this.nearMesh, far = this.farMesh;
    const nm = near.instanceMatrix.array, nc = near.instanceColor.array;
    const fm = far ? far.instanceMatrix.array : null, fc = far ? far.instanceColor.array : null;
    let nn = 0, nf = 0;
    const R = this.farDist;
    const i0 = cellOf(cx - R), i1 = cellOf(cx + R), j0 = cellOf(cz - R), j1 = cellOf(cz + R);
    for (let j = j0; j <= j1; j++) {
      const z0 = -HALF + j * CELL;
      const dz = Math.max(z0 - cz, 0, cz - (z0 + CELL));
      for (let i = i0; i <= i1; i++) {
        const x0 = -HALF + i * CELL;
        const dx = Math.max(x0 - cx, 0, cx - (x0 + CELL));
        if (dx * dx + dz * dz > fd2) continue;
        const c = j * CELLS + i;
        const s = this.cellStart[c], e = this.cellStart[c + 1];
        for (let k = s; k < e; k++) {
          const ddx = this.xs[k] - cx, ddz = this.zs[k] - cz;
          const d2 = ddx * ddx + ddz * ddz;
          const M = this.mats, C = this.cols, ks = k * 16, kc = k * 3;
          if (d2 < nd2) {
            const o = nn * 16, oc = nn * 3;
            for (let q = 0; q < 16; q++) nm[o + q] = M[ks + q];
            nc[oc] = C[kc]; nc[oc + 1] = C[kc + 1]; nc[oc + 2] = C[kc + 2];
            nn++;
          } else if (far && d2 < fd2) {
            const o = nf * 16, oc = nf * 3;
            for (let q = 0; q < 16; q++) fm[o + q] = M[ks + q];
            fc[oc] = C[kc]; fc[oc + 1] = C[kc + 1]; fc[oc + 2] = C[kc + 2];
            nf++;
          }
        }
      }
    }
    commit(near, nn);
    if (far) commit(far, nf);
  }
}

function commit(mesh, n) {
  mesh.count = n;
  mesh.visible = n > 0;
  if (!n) return;
  const im = mesh.instanceMatrix, ic = mesh.instanceColor;
  im.clearUpdateRanges(); im.addUpdateRange(0, n * 16); im.needsUpdate = true;
  ic.clearUpdateRanges(); ic.addUpdateRange(0, n * 3); ic.needsUpdate = true;
}

// ------------------------------------------------------------------ near-field ground cover (흰 재풀, 갈대, 재꽃, 곰팡이)
const SUB = 32; // sub-block size inside a 128 m cell
const SUBN = CELL / SUB; // 4
const COVER_STEP = 2.0; // one sample per 2 m
const COVER_ROWS = CELL / COVER_STEP; // 64
const ROWS_PER_FRAME = 8;
const COVER_AHEAD = 40; // cells are started this far before they can hold a visible plant (≈ 1.4 s at glide speed)
const gnoise = new SimplexNoise(hashString('WINDFALL-grass'));

/** Ash-grass tint per region (multiplies the tuft's dark→white gradient). */
const GRASS_TINT = [
  [1.0, 1.0, 0.84], // 낙과 들판: pale straw (지역 색 #8f8856 쪽으로)
  [1.0, 1.05, 0.98], // 소금무덤: salt-bleached, a little sea green
  [1.14, 0.86, 0.66], // 쇠울음골: rust-dusted
  [0.6, 0.92, 0.66], // 젖은 성소: wet green (was mold-dark)
  [1.12, 1.14, 1.2], // 재눈 고원: ash-snow
  [0.88, 0.8, 0.94], // 깊은목 flanks: ashen violet
];
const _gq = new THREE.Quaternion(), _gs = new THREE.Vector3(), _gp = new THREE.Vector3(), _gup = new THREE.Vector3(0, 1, 0);
const DENSITY = { grass: [0.8, 0.3, 0.1, 0.45, 0.06, 0.25], flower: [0.06, 0.02, 0.0, 0.0, 0.0, 0.015] };

/**
 * Lazily generated, cached ground cover around the camera. kinds: grass, flower, reed, mold.
 * rules: { blocked(x,z) -> bool, bare(x,z) -> bool (no plants, e.g. inside craters / the abyss bowl) }
 */
export class GroundCover {
  constructor(scene, kinds, rules) {
    this.scene = scene;
    this.rules = rules;
    this.kinds = kinds; // [{key, geo, mat, cap, dist}]
    this.cells = new Map();
    this.frame = 0;
    this.maxDist = Math.max(...kinds.map((k) => k.dist));
    for (const k of kinds) {
      const mesh = new THREE.InstancedMesh(k.geo, k.mat, k.cap);
      mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(k.cap * 3), 3);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0; mesh.visible = false; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
      mesh.receiveShadow = false; mesh.castShadow = false;
      mesh.name = 'nature-' + k.key;
      scene.add(mesh);
      k.mesh = mesh;
    }
    this._last = new THREE.Vector3(1e9, 0, 1e9);
    this._t = 0;
    this.dirty = true;
    this.hidden = false;
    this._job = null; // the cell being generated across frames
    this.rowsPerFrame = ROWS_PER_FRAME; // COVER_ROWS = a whole cell per frame (the old behaviour, tools/stream.sim.mjs)
    this.stats = { cells: 0, dropped: 0 };
  }

  // ---- a 128 m cell is generated as a resumable job: ROWS_PER_FRAME of its 64 sample rows per frame while the player
  // moves, everything at once after a teleport. The seeded random stream runs in the same order either way, so the
  // plants are identical.
  _begin(ci, cj) {
    const blocks = [];
    for (let b = 0; b < SUBN * SUBN; b++) {
      const o = { y: 0, ny: 0 };
      for (const k of this.kinds) o[k.key] = { m: [], c: [] };
      blocks.push(o);
    }
    return { ci, cj, key: cj * CELLS + ci, rng: mulberry32((ci * 7919 + cj * 104729 + 17) >>> 0), blocks, gz: 0, pack: 0, out: [] };
  }

  /** One row (2 m) of samples. */
  _row(J) {
    const { ci, cj, rng, blocks, gz } = J;
    const x0 = -HALF + ci * CELL, z0 = -HALF + cj * CELL;
    const step = COVER_STEP;
    const { blocked, bare } = this.rules;
    const put = (kind, blk, x, y, z, yaw, sc, tint) => {
      const B = blocks[blk][kind];
      if (!B) return;
      _gq.setFromAxisAngle(_gup, yaw);
      _gs.set(sc, sc * (0.85 + rng() * 0.35), sc);
      _gp.set(x, y, z);
      _m4.compose(_gp, _gq, _gs);
      for (let i = 0; i < 16; i++) B.m.push(_m4.elements[i]);
      B.c.push(tint[0], tint[1], tint[2]);
    };
    for (let gx = 0; gx < CELL / step; gx++) {
      const x = x0 + (gx + rng()) * step, z = z0 + (gz + rng()) * step;
      const h = height(x, z);
      if (h < 0.4) continue;
      if (blocked(x, z) || (bare && bare(x, z))) continue;
      const ny = normal(x, z, 1.2).y;
      if (ny < 0.74) continue;
      const w = regionWeights(x, z);
      let r = rng(), k = 0;
      for (; k < w.length - 1; k++) { r -= w[k]; if (r <= 0) break; }
      const blk = Math.min(SUBN - 1, Math.floor((z - z0) / SUB)) * SUBN + Math.min(SUBN - 1, Math.floor((x - x0) / SUB));
      blocks[blk].y += h; blocks[blk].ny++;
      const clump = gnoise.noise2D(x / 23, z / 23);
      const tint = GRASS_TINT[k];
      const tv = 0.88 + rng() * 0.24;
      // reeds: shore and wet forest hollows
      const wet = (k === 1 && h < 5) || (k === 3 && h < 50 && clump > 0.2) || (k === 0 && h < 3);
      if (wet && rng() < (k === 1 ? 0.32 : 0.12)) { put('reed', blk, x, h - 0.08, z, rng() * 6.28, 0.8 + rng() * 0.6, [tv, tv, tv * 0.96]); continue; }
      const pg = DENSITY.grass[k] * (0.6 + 0.4 * (clump + 1) * 0.5);
      if (rng() < pg) put('grass', blk, x, h - 0.06, z, rng() * 6.28, 0.8 + rng() * 0.7 + (k === 1 ? 0.3 : 0), [tint[0] * tv, tint[1] * tv, tint[2] * tv]);
      const pf = DENSITY.flower[k] * (clump > 0.1 ? 2.0 : 0.5);
      if (pf && rng() < pf) put('flower', blk, x + (rng() - 0.5), h - 0.03, z + (rng() - 0.5), rng() * 6.28, 0.9 + rng() * 0.6, [1, 1, 1]);
      if (k === 3 && rng() < (clump > 0.25 ? 0.06 : 0.012)) put('mold', blk, x, h - 0.04, z, rng() * 6.28, 0.8 + rng() * 1.1, rng() < 0.3 ? [0.8, 0.9, 0.85] : [1, 1, 1]);
    }
    J.gz++;
  }

  /** Pack one finished 32 m block into typed arrays. */
  _packBlock(J) {
    const b = J.pack++, B = J.blocks[b];
    const x0 = -HALF + J.ci * CELL, z0 = -HALF + J.cj * CELL;
    const bx = x0 + (b % SUBN) * SUB + SUB / 2, bz = z0 + Math.floor(b / SUBN) * SUB + SUB / 2;
    const by = B.ny ? B.y / B.ny : Math.max(0, height(bx, bz));
    const ob = { x: bx, y: by, z: bz };
    for (const k of this.kinds) ob[k.key] = { m: new Float32Array(B[k.key].m), c: new Float32Array(B[k.key].c) };
    J.out.push(ob);
    J.blocks[b] = null;
  }

  /** Advance a job by `rows` sample rows; the blocks are packed as soon as their rows are done. True when the cell is stored. */
  _advance(J, rows) {
    while (rows-- > 0 && J.gz < COVER_ROWS) {
      this._row(J);
      if (J.gz % (SUB / COVER_STEP) === 0) for (let i = 0; i < SUBN; i++) this._packBlock(J);
    }
    if (J.gz < COVER_ROWS) return false;
    this.cells.set(J.key, { blocks: J.out, used: this.frame });
    this.dirty = true;
    this.stats.cells++;
    return true;
  }

  ensure(ci, cj) {
    const key = cj * CELLS + ci;
    if (!this.cells.has(key)) {
      const J = this._job && this._job.key === key ? this._job : this._begin(ci, cj);
      if (J === this._job) this._job = null;
      this._advance(J, COVER_ROWS);
    }
    const c = this.cells.get(key);
    c.used = this.frame;
    return c;
  }

  /** Hide every ground-cover mesh (interiors) until shown again. */
  setHidden(v) {
    this.hidden = !!v;
    for (const k of this.kinds) k.mesh.visible = !v && k.mesh.count > 0;
    if (!v) this.dirty = true;
  }

  /** Per frame. force: generate every needed cell now (first load, teleports); otherwise ROWS_PER_FRAME rows of the nearest one. */
  update(dt, cam, force = false) {
    if (this.hidden) return false;
    this.frame++;
    this._t += dt;
    const R = this.maxDist + 24, RA = R + COVER_AHEAD; // RA: start early so a cell is complete before its first plant can show
    const i0 = cellOf(cam.x - R), i1 = cellOf(cam.x + R), j0 = cellOf(cam.z - R), j1 = cellOf(cam.z + R);
    let missing = false, bi = -1, bj = -1, bd = Infinity, keep = false;
    for (let j = cellOf(cam.z - RA), je = cellOf(cam.z + RA); j <= je; j++) for (let i = cellOf(cam.x - RA), ie = cellOf(cam.x + RA); i <= ie; i++) {
      const key = j * CELLS + i;
      const c = this.cells.get(key);
      if (c) { c.used = this.frame; continue; }
      const x0 = -HALF + i * CELL, z0 = -HALF + j * CELL;
      const dx = Math.max(x0 - cam.x, 0, cam.x - (x0 + CELL)), dz = Math.max(z0 - cam.z, 0, cam.z - (z0 + CELL));
      const d2 = dx * dx + dz * dz;
      if (d2 > RA * RA) continue;
      if (force && d2 <= R * R) { this.ensure(i, j); continue; }
      if (d2 <= R * R) missing = true;
      if (this._job && this._job.key === key) keep = true;
      if (d2 < bd) { bd = d2; bi = i; bj = j; }
    }
    if (this._job && !keep) { this._job = null; this.stats.dropped++; } // out of reach before it was finished
    if (bi >= 0 && !force) {
      if (!this._job) this._job = this._begin(bi, bj);
      if (this._advance(this._job, this.rowsPerFrame)) this._job = null;
    }
    if (this.cells.size > 36) {
      // evict least recently used
      const arr = [...this.cells.entries()].sort((a, b) => a[1].used - b[1].used);
      for (let k = 0; k < arr.length - 30; k++) this.cells.delete(arr[k][0]);
    }
    const moved = this._last.distanceToSquared(cam) > 100; // blocks keep a 24 m margin past the fade
    if (!(moved || this.dirty || this._t > 0.7)) return missing;
    this._t = 0; this.dirty = false; this._last.copy(cam);
    for (const k of this.kinds) {
      const mesh = k.mesh, ma = mesh.instanceMatrix.array, ca = mesh.instanceColor.array;
      const lim = (k.dist + 24) * (k.dist + 24);
      let n = 0;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const c = this.cells.get(j * CELLS + i);
        if (!c) continue;
        for (const b of c.blocks) {
          const dx = b.x - cam.x, dy = b.y - cam.y, dz = b.z - cam.z;
          if (dx * dx + dy * dy + dz * dz > lim) continue;
          const B = b[k.key];
          const cnt = Math.min(B.c.length / 3, k.cap - n);
          if (cnt <= 0) continue;
          ma.set(cnt * 16 === B.m.length ? B.m : B.m.subarray(0, cnt * 16), n * 16);
          ca.set(cnt * 3 === B.c.length ? B.c : B.c.subarray(0, cnt * 3), n * 3);
          n += cnt;
        }
      }
      commit(mesh, n);
    }
    return missing;
  }
}

// ------------------------------------------------------------------ particle cues

export class SporeField {
  constructor(scene, list) {
    // list: [{x,y,z, color, amp}]
    const n = list.length;
    const pos = new Float32Array(n * 3), aS = new Float32Array(n * 4), aC = new Float32Array(n * 3);
    const rng = mulberry32(777);
    list.forEach((s, i) => {
      pos.set([s.x, s.y, s.z], i * 3);
      aS.set([rng() * 100, 0.25 + rng() * 0.3, 0, s.amp ?? 3], i * 4);
      aC.set(srgb(s.color || '#b8ffe0'), i * 3);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aS', new THREE.BufferAttribute(aS, 4));
    geo.setAttribute('aC', new THREE.BufferAttribute(aC, 3));
    this.uniforms = { uTime: NATURE_UNIFORMS.uTime, uGlow: NATURE_UNIFORMS.uGlow, uScale: { value: 800 } };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
attribute vec4 aS; attribute vec3 aC;
uniform float uTime; uniform float uGlow; uniform float uScale;
varying vec3 vC; varying float vA;
void main() {
  float ph = aS.x;
  vec3 p = position + vec3(sin(uTime * 0.31 + ph * 6.0) * aS.w,
                           sin(uTime * 0.47 + ph * 9.0) * aS.w * 0.6 + sin(uTime * 0.13 + ph) * 1.4,
                           cos(uTime * 0.27 + ph * 7.0) * aS.w);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  float tw = 0.6 + 0.4 * sin(uTime * 2.3 + ph * 30.0);
  vA = (0.22 + 0.78 * uGlow) * tw * (1.0 - smoothstep(170.0, 260.0, d));
  vC = aC;
  gl_PointSize = vA > 0.01 ? clamp(aS.y * uScale / max(d, 1.0), 1.0, 22.0) : 0.0;
}`,
      fragmentShader: `
varying vec3 vC; varying float vA;
void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5) discard;
  float a = smoothstep(0.5, 0.0, r);
  gl_FragColor = vec4(vC * a * vA, 1.0);
}`,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    scene.add(this.points);
  }
}

/** Soft camera-facing fog wisps drifting low (fog maze). */
export class FogWisps {
  constructor(scene, list) {
    // list: [{x,y,z,size}]
    const geo = new THREE.PlaneGeometry(1, 1);
    this.uniforms = { uTime: NATURE_UNIFORMS.uTime, uOpacity: { value: 0.32 }, uColor: { value: new THREE.Vector3(0.9, 0.9, 0.95) } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false,
      vertexShader: `
uniform float uTime; uniform float uOpacity;
varying vec2 vUv; varying float vA;
void main() {
  vec3 c = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  float s = length(instanceMatrix[0].xyz);
  float ph = c.x * 0.013 + c.z * 0.017;
  c.x += sin(uTime * 0.06 + ph) * 5.0;
  c.z += cos(uTime * 0.05 + ph * 1.3) * 5.0;
  c.y += sin(uTime * 0.11 + ph) * 0.8;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 wp = c + (right * position.x + up * position.y * 0.5) * s;
  vec4 mv = viewMatrix * vec4(wp, 1.0);
  gl_Position = projectionMatrix * mv;
  float d = -mv.z;
  vA = uOpacity * smoothstep(2.0, 16.0, d) * (1.0 - smoothstep(240.0, 400.0, d));
  vUv = uv;
}`,
      fragmentShader: `
uniform float uTime; uniform vec3 uColor;
varying vec2 vUv; varying float vA;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float n = 0.78 + 0.22 * sin(vUv.x * 9.0 + uTime * 0.2) * sin(vUv.y * 7.0 - uTime * 0.15);
  float a = (1.0 - smoothstep(0.15, 1.0, r)) * n * vA;
  if (a < 0.004) discard;
  gl_FragColor = vec4(uColor, a);
}`,
    });
    const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    const q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    list.forEach((w, i) => { p.set(w.x, w.y, w.z); s.setScalar(w.size); _m4.compose(p, q, s); mesh.setMatrixAt(i, _m4); });
    mesh.count = list.length;
    mesh.frustumCulled = false;
    mesh.renderOrder = 4;
    this.mesh = mesh;
    scene.add(mesh);
  }
}
