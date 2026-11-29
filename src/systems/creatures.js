// 생물 (GDD §12.1, §28.4): 까마귀 떼, 등불에 끌리는 재나방, 반딧불 이끼.
//   • 까마귀: 섬 곳곳의 앉을 자리마다 한 무리. 다가가거나 싸우는 소리가 나면 울며 날아올라 boids로 맴돌다
//     다른 자리에 내려앉는다. 근처에서 적이 죽으면 시체 위를 돌다 그 곁에 앉는다. 날아오를 때 'creature:scatter'.
//   • 재나방: 어두울 때 켜진 등불(그리고 가까운 화덕·흰 등) 둘레를 불규칙하게 맴돈다. 불이 꺼지면 흩어진다.
//   • 반딧불 이끼: 젖은 성소 숲 바닥의 희미한 빛 티끌. 밤·짙은 안개·어둠에서만 보인다.
// 그리기: 까마귀(나는 모양, 앉은 모양) InstancedMesh 2개 + 재나방 InstancedMesh 1개 + 이끼 Points 1개 = 드로콜 4.
// 공개: visibleCreatures(camera) (사진 도감), dexList(), boids {step, make, mothStep}, crowsNear(pos, r)
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { height, raycastTerrain } from '../world/heightfield.js';
import { patchRestore } from '../world/restore.js';
import { mulberry32 } from '../core/noise.js';
import { REGIONS } from '../data/regions.js';
import { DEX, DEX_ORDER, CROW, MOTH, MOSS, computeLayout, stepBoids, makeFlock, mothStep, darkness } from '../data/creatures.js';

// ================================================================== 공용 헬퍼
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const _c = new THREE.Color();
// Math.hypot allocates and is ~2x slower in V8; these run per entity per frame.
const hyp = (a, b) => Math.sqrt(a * a + b * b);
const hyp3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);

export const G = {
  ball: (r, d = 1) => new THREE.IcosahedronGeometry(r, d),
  box: (w, h, d) => new THREE.BoxGeometry(w, h, d),
  cyl: (rt, rb, h, s = 6) => new THREE.CylinderGeometry(rt, rb, h, s),
  cone: (r, h, s = 5) => new THREE.ConeGeometry(r, h, s),
};

/**
 * 기본 도형 여러 개를 정점색 비색인 지오메트리 하나로 합친다.
 * parts: [{geo, color, pos:[x,y,z], rot:[x,y,z], scale:number|[x,y,z], jitter?}]
 */
export function mergeParts(parts, jitter = 0.035, seed = 7) {
  const rnd = mulberry32(seed);
  const geos = parts.map((p) => {
    const g = p.geo.index ? p.geo.toNonIndexed() : p.geo.clone();
    p.geo.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    const r = p.rot || [0, 0, 0];
    _q.setFromEuler(_e.set(r[0], r[1], r[2]));
    if (typeof p.scale === 'number') _s.setScalar(p.scale); else if (p.scale) _s.set(p.scale[0], p.scale[1], p.scale[2]); else _s.set(1, 1, 1);
    const ps = p.pos || [0, 0, 0];
    _m4.compose(_p.set(ps[0], ps[1], ps[2]), _q, _s);
    g.applyMatrix4(_m4);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    _c.set(p.color);
    const jj = p.jitter ?? jitter;
    for (let i = 0; i < n; i += 3) {
      const k = 1 + (rnd() - 0.5) * 2 * jj;
      for (let v = 0; v < 3 && i + v < n; v++) {
        col[(i + v) * 3] = _c.r * k; col[(i + v) * 3 + 1] = _c.g * k; col[(i + v) * 3 + 2] = _c.b * k;
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return g;
  });
  const out = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  out.computeBoundingSphere();
  return out;
}

/** 정점 애니메이션 공용 시계. */
export const animUniforms = { uTime: { value: 0 } };

/** 'flap': |x| > half 인 정점이 aAnim=(위상, 진폭)으로 위아래로 움직인다 (날개). */
function patchAnim(mat, o) {
  const f = (v) => Number(v).toFixed(4);
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = animUniforms.uTime;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aAnim;\nuniform float uTime;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
      {
        float ww = max(abs(position.x) - ${f(o.half)}, 0.0);
        transformed.y += sin(uTime * ${f(o.rate)} + aAnim.x) * ww * aAnim.y;
      }`);
  };
}

/** 정점색 플랫 Lambert. restore:false가 아니면 복원 마스크 패치. */
export function creatureMat({ anim = null, restore = true, side = THREE.FrontSide, emissive = null } = {}) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side });
  if (emissive) m.emissive = new THREE.Color(emissive);
  if (anim) patchAnim(m, anim);
  if (restore) patchRestore(m);
  if (anim) {
    const base = m.customProgramCacheKey.bind(m);
    const tag = `|flap${anim.half}${anim.rate}`;
    m.customProgramCacheKey = () => base() + tag;
  }
  return m;
}

/** 부드러운 원형 빛 텍스처 (공용). */
export const glowTexture = (() => {
  let tex = null;
  return () => {
    if (tex) return tex;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 64;
    const g = cv.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.25, 'rgba(255,255,255,0.7)'); grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd; g.fillRect(0, 0, 64, 64);
    tex = new THREE.CanvasTexture(cv);
    return tex;
  };
})();

function setInst(mesh, i, x, y, z, yaw, pitch, roll, sc) {
  _q.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ'));
  _m4.compose(_p.set(x, y, z), _q, _s.set(sc, sc, sc));
  mesh.setMatrixAt(i, _m4);
}

function makeIM(geo, mat, max, anim = false) {
  if (anim) {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(max * 2), 2);
    a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('aAnim', a);
  }
  const m = new THREE.InstancedMesh(geo, mat, max);
  m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  m.count = 0;
  m.frustumCulled = false;
  m.castShadow = false;
  m.receiveShadow = false;
  return m;
}

function finishIM(m, n) {
  m.count = n;
  m.visible = n > 0;
  if (n > 0) {
    m.instanceMatrix.needsUpdate = true;
    const a = m.geometry.attributes.aAnim;
    if (a) a.needsUpdate = true;
  }
}

const angLerp = (a, b, t) => { let d = b - a; while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return a + d * t; };
const rr = (rnd, a) => a[0] + rnd() * (a[1] - a[0]);

// ================================================================== 지오메트리
const CROW_BODY = '#1c1b1e', CROW_WING = '#242327', CROW_BEAK = '#2f2d2b', CROW_EYE = '#4a4640';

function crowFlyGeo() {
  return mergeParts([
    { geo: G.ball(0.11), color: CROW_BODY, scale: [0.9, 0.8, 2.1] },
    { geo: G.ball(0.08), color: CROW_BODY, pos: [0, 0.04, 0.24] },
    { geo: G.cone(0.03, 0.12, 4), color: CROW_BEAK, pos: [0, 0.03, 0.35], rot: [Math.PI / 2, 0, 0] },
    { geo: G.box(0.17, 0.02, 0.22), color: '#18171a', pos: [0, 0.01, -0.3] },
    { geo: G.box(1.02, 0.016, 0.22), color: CROW_WING, pos: [0, 0.03, 0.01] },
    { geo: G.box(0.3, 0.014, 0.16), color: '#1a191c', pos: [0.62, 0.03, -0.03] },
    { geo: G.box(0.3, 0.014, 0.16), color: '#1a191c', pos: [-0.62, 0.03, -0.03] },
  ], 0.05, 31);
}

function crowPerchGeo() {
  return mergeParts([
    { geo: G.ball(0.11), color: CROW_BODY, pos: [0, 0.24, 0], scale: [0.9, 0.85, 1.9], rot: [-0.35, 0, 0] },
    { geo: G.ball(0.08), color: CROW_BODY, pos: [0, 0.34, 0.17] },
    { geo: G.cone(0.03, 0.12, 4), color: CROW_BEAK, pos: [0, 0.33, 0.28], rot: [Math.PI / 2 + 0.2, 0, 0] },
    { geo: G.ball(0.012, 0), color: CROW_EYE, pos: [0.05, 0.36, 0.21] }, { geo: G.ball(0.012, 0), color: CROW_EYE, pos: [-0.05, 0.36, 0.21] },
    { geo: G.box(0.05, 0.1, 0.3), color: CROW_WING, pos: [0.09, 0.25, -0.04], rot: [-0.3, 0, 0] },
    { geo: G.box(0.05, 0.1, 0.3), color: CROW_WING, pos: [-0.09, 0.25, -0.04], rot: [-0.3, 0, 0] },
    { geo: G.box(0.13, 0.02, 0.22), color: '#18171a', pos: [0, 0.17, -0.25], rot: [0.5, 0, 0] },
    { geo: G.cyl(0.008, 0.008, 0.16, 3), color: '#2b2826', pos: [0.04, 0.08, 0.01] },
    { geo: G.cyl(0.008, 0.008, 0.16, 3), color: '#2b2826', pos: [-0.04, 0.08, 0.01] },
  ], 0.05, 37);
}

function mothGeo() {
  const wing = (sx) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0.035, sx * 0.075, 0, 0.01, 0, 0, -0.03, 0, 0, -0.03, sx * 0.075, 0, 0.01, sx * 0.05, 0, -0.045]), 3));
    g.computeVertexNormals();
    return g;
  };
  return mergeParts([
    { geo: G.box(0.012, 0.012, 0.05), color: '#5e574e' },
    { geo: wing(1), color: '#b3aca0', jitter: 0.1 },
    { geo: wing(-1), color: '#b3aca0', jitter: 0.1 },
  ], 0.08, 41);
}

// ================================================================== 이끼 빛 셰이더
const MOSS_VERT = `
attribute float aPhase;
uniform float uTime; uniform float uScale; uniform float uVis; uniform float uFar;
varying float vA;
void main() {
  vec3 p = position;
  p.y += sin(uTime * 0.7 + aPhase * 6.2831) * 0.22;
  p.x += sin(uTime * 0.31 + aPhase * 17.0) * 0.3;
  p.z += cos(uTime * 0.27 + aPhase * 11.0) * 0.3;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  float d = -mv.z;
  float tw = 0.55 + 0.45 * sin(uTime * (1.3 + aPhase) + aPhase * 40.0);
  vA = uVis * tw * (1.0 - smoothstep(uFar * 0.6, uFar, d)) * smoothstep(0.5, 2.0, d);
  gl_PointSize = clamp(0.09 * uScale / max(d, 0.1), 1.0, 14.0) * (0.7 + 0.3 * tw);
  gl_Position = projectionMatrix * mv;
}`;
const MOSS_FRAG = `
uniform vec3 uColor;
varying float vA;
void main() {
  vec2 q = gl_PointCoord - 0.5;
  float a = (1.0 - smoothstep(0.0, 0.5, length(q))) * vA;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor * a, a);
}`;

// ================================================================== 시스템
const MAX_CROWS = 64;
// per-frame scratch (no allocation in update): boid parameters and the update context
const _boid = { cx: 0, cy: 0, cz: 0, orbitR: 0, orbitSign: 1, minSpeed: 0, maxSpeed: 0, sepR: 1.4, floor: height, floorGap: 4 };
const _ctx = { game: null, focus: null, interior: false, playing: false, dark: 0, fogK: 0, blood: false };
const _v1 = new THREE.Vector3();
const _src = [{ x: 0, y: 0, z: 0, n: 0, on: false, kind: 'lantern' }, { x: 0, y: 0, z: 0, n: 0, on: false, kind: 'site' }, { x: 0, y: 0, z: 0, n: 0, on: false, kind: 'site' }];

export const creaturesSystem = {
  name: 'creatures',
  boids: { step: stepBoids, make: makeFlock, mothStep },

  init(game) {
    this.game = game;
    this.root = new THREE.Group();
    this.root.name = 'creatures';
    game.scene.add(this.root);
    this.rnd = mulberry32(4242);
    this.layout = computeLayout();
    this.corpses = [];
    this._initCrows();
    this._initMoths();
    this._initMoss();
    const ev = game.events;
    ev.on('enemy:dead', (e) => {
      const p = e?.enemy?.pos || e?.pos;
      if (p && Number.isFinite(p.x)) this._addCorpse(p.x, p.z);
    });
    ev.on('combat:hit', (e) => { const p = e?.dst?.pos || e?.src?.pos; if (p) this._loud(p.x, p.z, 26); });
    ev.on('player:death', () => { const p = game.player?.pos; if (p) this._addCorpse(p.x, p.z); });
    ev.on('weather:gust', (e) => { const p = game.player?.pos; if (p && (e?.strength ?? 0) > 11) this._loud(p.x, p.z, 30); });
  },

  onNewGame() { this._reset(); },
  onLoad() { this._reset(); },

  _reset() {
    this.corpses.length = 0;
    for (const F of this.flocks) this._perchAll(F, F.home);
    for (const m of this.moths) m.active = false;
  },

  // ---------------------------------------------------------------- 까마귀
  _initCrows() {
    const rnd = this.rnd;
    this.flocks = [];
    let total = 0;
    for (const [i, P] of this.layout.crowPerches.entries()) {
      const n = Math.min(CROW.flockMax, CROW.flockMin + Math.floor(rnd() * (CROW.flockMax - CROW.flockMin + 1)));
      if (total + n > MAX_CROWS * 4) break;
      total += n;
      const F = {
        id: i, home: P, perch: { x: P.x, y: P.y, z: P.z }, state: 'perch', t: 0,
        nextMove: rr(rnd, CROW.perchTime), airDur: 0, cx: P.x, cy: P.y + 15, cz: P.z, r: 12, sign: rnd() < 0.5 ? 1 : -1,
        birds: [], dist: 1e9, cawT: rnd() * 10, corpse: null,
      };
      for (let k = 0; k < n; k++) {
        const a = rnd() * Math.PI * 2, r = 0.6 + Math.sqrt(rnd()) * 3.2;
        F.birds.push({ x: P.x, y: P.y, z: P.z, vx: 0, vy: 0, vz: 0, ox: Math.cos(a) * r, oz: Math.sin(a) * r, perched: true, yaw: rnd() * Math.PI * 2, peckT: rnd() * 3, peck: 0, hop: 0, ph: rnd() * 6.28 });
      }
      this._perchAll(F, P);
      this.flocks.push(F);
    }
    this.crowFly = makeIM(crowFlyGeo(), creatureMat({ anim: { half: 0.09, rate: 11 } }), MAX_CROWS, true);
    this.crowPerch = makeIM(crowPerchGeo(), creatureMat(), MAX_CROWS);
    this.crowFly.name = 'creatures.crowFly'; this.crowPerch.name = 'creatures.crowPerch';
    this.root.add(this.crowFly, this.crowPerch);
  },

  _perchAll(F, P) {
    F.perch.x = P.x; F.perch.z = P.z; F.perch.y = P.y;
    F.state = 'perch'; F.t = 0;
    for (const b of F.birds) {
      b.x = P.x + b.ox; b.z = P.z + b.oz;
      let gy = P.y;
      try { gy = Math.max(0.2, height(b.x, b.z)); } catch (_) { /* */ }
      b.y = gy; b.vx = b.vy = b.vz = 0; b.perched = true;
    }
  },

  _addCorpse(x, z) {
    this.corpses.push({ x, z, t: this.game.time });
    if (this.corpses.length > 4) this.corpses.shift();
  },

  /** 큰 소리(타격 등): 반경 안의 앉은 무리를 날린다. */
  _loud(x, z, r) {
    for (const F of this.flocks) {
      if (F.state === 'air') continue;
      const d = Math.hypot(F.perch.x - x, F.perch.z - z);
      if (d < r) this._takeOff(F, x, z, true);
    }
  },

  _takeOff(F, fromX, fromZ, loud) {
    const rnd = this.rnd, g = this.game;
    F.state = 'air'; F.t = 0;
    F.airDur = rr(rnd, CROW.airTime);
    F.r = rr(rnd, CROW.circleR);
    F.sign = rnd() < 0.5 ? 1 : -1;
    const tgt = F.corpse || F.perch;
    F.cx = tgt.x; F.cz = tgt.z;
    let gy = F.perch.y;
    try { gy = Math.max(0, height(F.cx, F.cz)); } catch (_) { /* */ }
    F.cy = gy + rr(rnd, CROW.circleY);
    for (const b of F.birds) {
      const dx = b.x - fromX, dz = b.z - fromZ, l = Math.hypot(dx, dz) || 1;
      b.vx = (dx / l) * 3 + (rnd() - 0.5) * 2;
      b.vz = (dz / l) * 3 + (rnd() - 0.5) * 2;
      b.vy = 4 + rnd() * 2.5;
      b.y += 0.3;
      b.perched = false;
    }
    if (F.dist < 70) {
      g.audio?.sfx?.('crowCaw', { pos: F.perch, n: loud ? 3 : 2, volume: 0.9, maxDist: 90 });
      g.audio?.sfx?.('flap', { pos: F.perch, volume: 0.5, pitch: 0.8, maxDist: 30 });
    }
    g.events.emit('creature:scatter', { kind: 'crow', pos: { x: F.perch.x, y: F.perch.y, z: F.perch.z }, count: F.birds.length, loud: !!loud });
  },

  _pickLanding(F, focus) {
    if (F.corpse) {
      const a = this.rnd() * Math.PI * 2;
      const x = F.corpse.x + Math.cos(a) * 3, z = F.corpse.z + Math.sin(a) * 3;
      let y = 0;
      try { y = height(x, z); } catch (_) { /* */ }
      if (y > 0.2) return { x, y, z };
    }
    const pd = Math.hypot(F.perch.x - focus.x, F.perch.z - focus.z);
    if (pd > 30) return F.home.x === F.perch.x && F.home.z === F.perch.z ? F.perch : F.home;
    // 낙과가 아직 가까우면 가장 가까운 다른 자리로
    let best = null, bd = 260;
    for (const P of this.layout.crowPerches) {
      if (P === F.home) continue;
      const d = Math.hypot(P.x - F.perch.x, P.z - F.perch.z);
      if (d < bd && Math.hypot(P.x - focus.x, P.z - focus.z) > 40) { bd = d; best = P; }
    }
    return best || F.home;
  },

  _updateCrows(dt, ctx) {
    const { game, focus, interior } = ctx;
    const p = game.player;
    const t = game.time;
    // 오래된 시체
    for (let i = this.corpses.length - 1; i >= 0; i--) if (t - this.corpses[i].t > CROW.corpseTime) this.corpses.splice(i, 1);
    let nf = 0, np = 0;
    const fly = this.crowFly, per = this.crowPerch;
    const flyA = fly.geometry.attributes.aAnim.array;
    const noisy = (p?.noise ?? 0) >= 8;
    for (const F of this.flocks) {
      F.dist = hyp(F.perch.x - focus.x, F.perch.z - focus.z);
      if (interior) continue;
      const active = F.dist < CROW.simR;
      if (!active) { if (F.state !== 'perch') this._perchAll(F, F.home); continue; }
      F.t += dt;
      // 시체 냄새
      if (!F.corpse && this.corpses.length) {
        for (const c of this.corpses) if (hyp(c.x - F.perch.x, c.z - F.perch.z) < CROW.corpseR) { F.corpse = c; break; }
        if (F.corpse && F.state !== 'air') this._takeOff(F, F.perch.x, F.perch.z - 1, false);
      }
      if (F.corpse && t - F.corpse.t > CROW.corpseTime) F.corpse = null;
      if (F.state === 'perch') {
        const scareR = noisy ? CROW.scareRunR : CROW.scareR;
        if (ctx.playing && F.dist < scareR) this._takeOff(F, focus.x, focus.z, noisy);
        else if (F.t > F.nextMove) { F.nextMove = rr(this.rnd, CROW.perchTime); if (F.dist > 35) this._takeOff(F, F.perch.x + 1, F.perch.z, false); else F.t = 0; }
      } else if (F.state === 'air') {
        const B = _boid; B.cx = F.cx; B.cy = F.cy; B.cz = F.cz; B.orbitR = F.r; B.orbitSign = F.sign; B.minSpeed = CROW.minSpeed; B.maxSpeed = CROW.maxSpeed;
        stepBoids(F.birds, B, dt);
        if (F.t > F.airDur) {
          const L = this._pickLanding(F, focus);
          F.perch.x = L.x; F.perch.y = L.y; F.perch.z = L.z;
          F.state = 'landing'; F.t = 0;
        }
      } else if (F.state === 'landing') {
        let all = true;
        for (const b of F.birds) {
          if (b.perched) continue;
          all = false;
          const tx = F.perch.x + b.ox, tz = F.perch.z + b.oz;
          let ty = F.perch.y;
          try { ty = Math.max(0.2, height(tx, tz)); } catch (_) { /* */ }
          const dx = tx - b.x, dy = ty - b.y, dz = tz - b.z;
          const d = hyp3(dx, dy, dz);
          if (d < 0.35) { b.x = tx; b.y = ty; b.z = tz; b.vx = b.vy = b.vz = 0; b.perched = true; continue; }
          const sp = Math.min(CROW.maxSpeed, 1.5 + d * 0.9);
          const k = Math.min(1, dt * 3);
          b.vx += ((dx / d) * sp - b.vx) * k; b.vy += ((dy / d) * sp - b.vy) * k; b.vz += ((dz / d) * sp - b.vz) * k;
          b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
        }
        if (all) { F.state = 'perch'; F.t = 0; F.nextMove = rr(this.rnd, CROW.perchTime); }
        else if (ctx.playing && F.dist < CROW.scareR * 0.8) this._takeOff(F, focus.x, focus.z, false);
      }
      // 울음
      F.cawT -= dt;
      if (F.cawT <= 0) {
        F.cawT = F.state === 'perch' ? 8 + this.rnd() * 18 : 2.5 + this.rnd() * 4;
        if (F.dist < 80) game.audio?.sfx?.('crowCaw', { pos: F.state === 'perch' ? F.perch : F.birds[0], n: 1 + Math.floor(this.rnd() * 2), volume: 0.7, maxDist: 90 });
      }
      // 그리기
      if (F.dist > CROW.drawR) continue;
      for (const b of F.birds) {
        if (b.perched) {
          if (np >= MAX_CROWS) continue;
          b.peckT -= dt;
          if (b.peckT <= 0) {
            b.peckT = 1 + this.rnd() * 3.5;
            if (this.rnd() < 0.35) { b.hop = 1; b.yaw += (this.rnd() - 0.5) * 1.6; } else b.peck = 1;
          }
          b.peck = Math.max(0, b.peck - dt * 3);
          b.hop = Math.max(0, b.hop - dt * 4);
          const pitch = Math.sin(b.peck * Math.PI) * 0.7;
          setInst(per, np++, b.x, b.y + Math.sin(b.hop * Math.PI) * 0.12, b.z, b.yaw, pitch, 0, 1.15);
        } else {
          if (nf >= MAX_CROWS) continue;
          const sp = hyp(b.vx, b.vz);
          const yaw = Math.atan2(b.vx, b.vz);
          b.yaw = angLerp(b.yaw, yaw, Math.min(1, dt * 6));
          const pitch = -Math.atan2(b.vy, Math.max(0.1, sp)) * 0.7;
          const bank = F.state === 'air' ? -F.sign * 0.35 : 0;
          setInst(fly, nf, b.x, b.y, b.z, b.yaw, pitch, bank, 1.15);
          flyA[nf * 2] = b.ph; flyA[nf * 2 + 1] = b.vy > 0.5 || F.state === 'landing' ? 1.4 : 0.6 + 0.4 * Math.sin(t * 0.7 + b.ph);
          nf++;
        }
      }
    }
    finishIM(fly, nf);
    finishIM(per, np);
  },

  /** 반경 안의 까마귀 수 (다른 시스템용). */
  crowsNear(pos, r) {
    let n = 0;
    for (const F of this.flocks) if (Math.hypot(F.perch.x - pos.x, F.perch.z - pos.z) < r) n += F.birds.length;
    return n;
  },

  // ---------------------------------------------------------------- 재나방
  _initMoths() {
    this.moths = [];
    for (let i = 0; i < MOTH.max; i++) this.moths.push({ active: false, src: 0, leaving: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ph1: this.rnd(), ph2: this.rnd(), r: 0.5, life: 0, scale: 0 });
    this.mothMesh = makeIM(mothGeo(), creatureMat({ anim: { half: 0.004, rate: 42 }, side: THREE.DoubleSide, emissive: '#2c2822', restore: false }), MOTH.max, true);
    this.mothMesh.name = 'creatures.moths';
    this.root.add(this.mothMesh);
    this._flutterT = 3;
  },

  _lightSources(game, ctx) {
    const p = game.player;
    const dark = ctx.dark;
    for (const s of _src) { s.on = false; s.n = 0; }
    // 낙과의 등불
    if (p && p.lantern && (dark > 0.3 || ctx.interior || ctx.fogK > 0.6)) {
      const L = game.sys.lantern?.light;
      const s = _src[0];
      if (L && L.getWorldPosition) { L.getWorldPosition(_v1); s.x = _v1.x; s.y = _v1.y; s.z = _v1.z; }
      else {
        const yaw = p.yaw || 0;
        s.x = p.pos.x + Math.cos(yaw) * 0.3; s.y = p.pos.y + 1.15; s.z = p.pos.z - Math.sin(yaw) * 0.3;
      }
      s.on = true;
      s.n = ctx.blood ? MOTH.lanternBlood : MOTH.lantern;
    }
    // 가까운 화덕·흰 등 (밤에만)
    if (dark > 0.5) {
      let list = game.sys.restSites?.sites;
      if (list && !Array.isArray(list)) list = Object.values(list);
      if (list && list.length) {
        let k = 1;
        for (const site of list) {
          if (k > 2) break;
          const sp = site?.pos ?? site?.position ?? site;
          const x = sp?.x ?? (Array.isArray(sp) ? sp[0] : undefined), z = sp?.z ?? (Array.isArray(sp) ? sp[sp.length - 1] : undefined);
          if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
          if (hyp(x - ctx.focus.x, z - ctx.focus.z) > MOTH.siteR) continue;
          let y = sp?.y;
          if (!Number.isFinite(y) || Array.isArray(sp)) { try { y = height(x, z); } catch (_) { y = ctx.focus.y; } }
          const s = _src[k++];
          s.x = x; s.y = y + 1.3; s.z = z; s.on = true; s.n = MOTH.site;
        }
      }
    }
  },

  _updateMoths(dt, ctx) {
    const game = this.game;
    this._lightSources(game, ctx);
    const t = game.time;
    const have = [0, 0, 0];
    for (const m of this.moths) if (m.active && !m.leaving) have[m.src]++;
    // 빛을 잃은 나방은 떠난다, 넘치면 떠난다
    for (const m of this.moths) {
      if (!m.active || m.leaving) continue;
      const s = _src[m.src];
      if (!s.on || have[m.src] > s.n) { m.leaving = true; have[m.src]--; }
    }
    // 모자라면 어둠 속에서 날아든다 (프레임당 하나씩)
    for (let k = 0; k < _src.length; k++) {
      const s = _src[k];
      if (!s.on || have[k] >= s.n) continue;
      if (this.rnd() > dt * 6) continue;
      const m = this.moths.find((q) => !q.active);
      if (!m) break;
      const a = this.rnd() * Math.PI * 2, r = rr(this.rnd, MOTH.spawnR);
      m.active = true; m.leaving = false; m.src = k;
      m.x = s.x + Math.cos(a) * r; m.y = s.y + (this.rnd() - 0.3) * 2; m.z = s.z + Math.sin(a) * r;
      m.vx = m.vy = m.vz = 0; m.r = rr(this.rnd, MOTH.orbit); m.scale = 0;
      have[k]++;
    }
    const mesh = this.mothMesh, A = mesh.geometry.attributes.aAnim.array;
    let n = 0, nearLantern = 0;
    for (const m of this.moths) {
      if (!m.active) continue;
      const s = _src[m.src];
      mothStep(m, s.on ? s : null, t, dt, m.leaving);
      m.scale = m.leaving ? Math.max(0, m.scale - dt * 0.6) : Math.min(1, m.scale + dt * 1.5);
      if (m.leaving && (m.scale <= 0 || hyp(m.x - s.x, m.z - s.z) > MOTH.leaveR)) { m.active = false; continue; }
      if (m.src === 0 && !m.leaving) nearLantern++;
      const yaw = Math.atan2(m.vx, m.vz);
      setInst(mesh, n, m.x, m.y, m.z, yaw, -0.4, 0, m.scale * 1.3);
      A[n * 2] = m.ph1 * 30; A[n * 2 + 1] = 9;
      n++;
    }
    finishIM(mesh, n);
    this._lanternMoths = nearLantern;
    this._flutterT -= dt;
    if (this._flutterT <= 0) {
      this._flutterT = 3 + this.rnd() * 4;
      if (nearLantern >= 6) game.audio?.sfx?.('mothFlutter', { volume: Math.min(1, nearLantern / 14) });
    }
  },

  // ---------------------------------------------------------------- 반딧불 이끼
  _initMoss() {
    const patches = this.layout.mossPatches;
    const N = patches.length * MOSS.perPatch;
    const pos = new Float32Array(Math.max(1, N) * 3), ph = new Float32Array(Math.max(1, N));
    const rnd = mulberry32(777);
    let i = 0;
    for (const P of patches) {
      for (let k = 0; k < MOSS.perPatch; k++) {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * MOSS.patchR;
        const x = P.x + Math.cos(a) * r, z = P.z + Math.sin(a) * r;
        let y = P.y;
        try { y = height(x, z); } catch (_) { /* */ }
        pos[i * 3] = x; pos[i * 3 + 1] = y + 0.15 + rnd() * rnd() * 1.6; pos[i * 3 + 2] = z;
        ph[i] = rnd();
        i++;
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    g.setDrawRange(0, N);
    g.computeBoundingSphere();
    this.mossU = { uTime: animUniforms.uTime, uScale: { value: 500 }, uVis: { value: 0 }, uFar: { value: MOSS.drawR }, uColor: { value: new THREE.Color('#9fb8a0') } };
    this.moss = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: this.mossU, vertexShader: MOSS_VERT, fragmentShader: MOSS_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.moss.frustumCulled = false;
    this.moss.name = 'creatures.moss';
    this.moss.renderOrder = 4;
    this.mossN = N;
    this.root.add(this.moss);
  },

  _updateMoss(dt, ctx) {
    const game = this.game;
    let near = false;
    const fx = ctx.focus.x, fz = ctx.focus.z, R = MOSS.drawR + MOSS.patchR + 40;
    for (const P of this.layout.mossPatches) if ((P.x - fx) ** 2 + (P.z - fz) ** 2 < R * R) { near = true; break; }
    const vis = ctx.interior ? 0 : Math.min(1, 0.12 + ctx.dark * 0.88 + ctx.fogK * 0.5);
    this.moss.visible = near && vis > 0.02 && this.mossN > 0;
    if (!this.moss.visible) return;
    this.mossU.uVis.value = vis;
    const h = game.renderer?.domElement?.height || 900;
    this.mossU.uScale.value = h * 0.5 / Math.tan(((game.camera.fov || 60) * Math.PI) / 360);
    const ff = game.scene?.fog?.far;
    this.mossU.uFar.value = Math.min(MOSS.drawR, Number.isFinite(ff) ? Math.max(25, ff * 0.9) : MOSS.drawR);
  },

  // ---------------------------------------------------------------- 프레임
  update(dt, game) {
    if (!this.crowFly) return;
    const show = game.mode !== 'loading';
    this.root.visible = show;
    if (!show) return;
    animUniforms.uTime.value += dt;
    const step = Math.min(dt, 0.1);
    const title = game.mode === 'title';
    const focus = title || !game.player ? game.camera.position : game.player.pos;
    const hours = game.sky?.hours ?? 12;
    const interior = !!(game.physics?.interior || game.interior);
    const ctx = _ctx;
    ctx.game = game; ctx.focus = focus; ctx.interior = interior; ctx.playing = game.mode === 'play';
    ctx.dark = Math.max(darkness(hours), interior ? 1 : 0, game.sky?.nightness ?? 0);
    ctx.fogK = game.sys.weather?.fogK ?? 0;
    ctx.blood = !!game.sys.weather?.bloodMoon;
    this.crowFly.visible = this.crowPerch.visible = !interior;
    if (step > 0) {
      try { this._updateCrows(step, ctx); } catch (e) { this._err('crows', e); }
      try { this._updateMoths(step, ctx); } catch (e) { this._err('moths', e); }
    }
    try { this._updateMoss(step, ctx); } catch (e) { this._err('moss', e); }
  },

  _err(k, e) {
    this._errs = this._errs || {};
    if (!this._errs[k]) { this._errs[k] = true; console.error('[creatures]', k, e); }
  },

  // ---------------------------------------------------------------- 사진 도감
  /**
   * 카메라 시야 안, 지형에 가리지 않고 알아볼 만큼 가까운 생물.
   * → [{kind, rare, pos, dist, screen, name, size}] 가까운 순 (screen ≈ 화면 높이 대비 크기)
   */
  visibleCreatures(camera = this.game?.camera) {
    if (!camera || !this.flocks) return [];
    const game = this.game;
    camera.updateMatrixWorld();
    const proj = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(proj);
    const cam = camera.getWorldPosition(new THREE.Vector3());
    const tanH = Math.tan(THREE.MathUtils.degToRad((camera.fov || 60) / 2));
    const cand = [];
    const add = (kind, x, y, z, rare) => {
      const dex = DEX[kind];
      const pos = new THREE.Vector3(x, y, z);
      const dist = pos.distanceTo(cam);
      if (dist > dex.maxDist || dist < 0.3) return;
      if (!frustum.containsPoint(pos)) return;
      cand.push({ kind, rare: !!rare, pos, dist, screen: dex.size / (2 * dist * tanH), name: dex.name, size: dex.size });
    };
    const blood = !!game.sys.weather?.bloodMoon;
    const interior = !!(game.physics?.interior || game.interior);
    if (!interior) {
      for (const F of this.flocks) {
        if (F.dist > CROW.drawR) continue;
        const rare = blood && F.state === 'air' && F.birds.length >= 6;
        for (const b of F.birds) add('crow', b.x, b.y + (b.perched ? 0.25 : 0), b.z, rare);
      }
    }
    const lm = this._lanternMoths || 0;
    for (const m of this.moths) if (m.active && !m.leaving && m.scale > 0.5) add('ashMoth', m.x, m.y, m.z, m.src === 0 && lm >= 10);
    if (this.moss.visible) {
      const vis = this.mossU.uVis.value;
      for (const P of this.layout.mossPatches) add('mossGlow', P.x, P.y + 0.6, P.z, P.region === 3 && vis > 0.6);
    }
    cand.sort((a, b) => a.dist - b.dist);
    const out = [];
    for (const c of cand) {
      if (out.length >= 30) break;
      if (!interior) {
        const dx = c.pos.x - cam.x, dy = c.pos.y - cam.y, dz = c.pos.z - cam.z;
        const l = c.dist;
        const hit = raycastTerrain(cam.x, cam.y, cam.z, dx / l, dy / l, dz / l, l, Math.max(1, l / 40));
        if (hit >= 0 && hit < l - 1.5) continue;
      }
      out.push(c);
    }
    return out;
  },

  /** 도감 목록: [{id, kind, name, region, rareText, seen, rare}] (state.collect.dex 기준) */
  dexList() {
    const dex = this.game?.state?.collect?.dex || {};
    return DEX_ORDER.map((id) => {
      const d = DEX[id], rec = dex[id];
      // place: 화면에 쓰는 사는 곳 이름. region은 지역 번호(-1 = 어디에나)라 그대로 보이면 안 된다.
      return { id, kind: id, name: d.name, region: d.region, place: REGIONS[d.region]?.name || '곳곳', rareText: d.rare, seen: !!rec, rare: !!(rec && (rec.rare || rec === 2)) };
    });
  },
};
