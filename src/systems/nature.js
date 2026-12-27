// Nature & landmarks (GDD 3, 14.1–14.2, 28.2). The island's props after the fall:
// - scatter per region (InstancedMesh, 128 m cells, distance culled): 고사목, 재 덮인 죽은 소나무, 젖은 성소의 거목,
//   곰팡이 버섯, 녹슨 바위, 소금 결정, 얼어붙은 낙과 조각상
// - lazy near-field ground cover: 흰 재풀, 갈대, 재꽃, 곰팡이
// - 착지 자국: rim stones + keepsakes (유품) scattered in the 40 craters of the 낙과 들판 (positions exported)
// - landmarks: 장부의 문 (natural arch), 바늘바위, 수몰 왕버섯, 무명의 굴 mouth, 얼어붙은 낙과의 숲, 깊은목 rim cairns
//   and paper charms, 순례자 길 cairns, salt crystal ring around the 소금 갯벌
// - world state glue: blight (restore B) follows the 작황 시계, the sky reads the clock (blood moon), and
//   'interior' hides the outdoor world (terrain, sea, sky, props) for the 깊은목 floors.
// No updrafts here: the GDD only needs them in the abyss shafts and the whale blowhole (A9/A4).
import * as THREE from 'three';
import { height, normal, regionWeights, STAMPS, CRATERS, craterAt, gapAt } from '../world/heightfield.js';
import { mulberry32, SimplexNoise, hashString } from '../core/noise.js';
import {
  propLibrary, natureMaterial, PropLayer, GroundCover, SporeField, FogWisps, NATURE_UNIFORMS,
  part, merge, sweep, h3, mushroomParts, capProfile, keepsakeGeometry, KEEPSAKE_KINDS, KEEPSAKE_KO,
} from '../world/vegetation.js';
import * as LM from '../data/landmarks.js';

const PI = Math.PI;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// ====================================================================== blocking rules (pure)
/**
 * Placement filters. houses: [{x,z}], circles: [{x,z,r}] (village footprints etc.).
 * far(x,z,pad): trees/rocks/landmark spots. ground(x,z): ground cover (allowed on stamp edges).
 */
export function makeBlocker(houses = [], circles = [], extra = []) {
  const hb = new Map();
  const hk = (i, j) => (i + 200) * 1000 + (j + 200);
  for (const h of houses) {
    const k = hk(Math.floor(h.x / 32), Math.floor(h.z / 32));
    if (!hb.has(k)) hb.set(k, []);
    hb.get(k).push(h);
  }
  const nearHouse = (x, z, r) => {
    const i0 = Math.floor((x - r) / 32), i1 = Math.floor((x + r) / 32), j0 = Math.floor((z - r) / 32), j1 = Math.floor((z + r) / 32);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const arr = hb.get(hk(i, j));
      if (!arr) continue;
      for (const h of arr) { const dx = x - h.x, dz = z - h.z; if (dx * dx + dz * dz < r * r) return true; }
    }
    return false;
  };
  const inCircles = (list, x, z, pad) => {
    for (const K of list) { const dx = x - K.x, dz = z - K.z, r = K.r + pad; if (dx * dx + dz * dz < r * r) return true; }
    return false;
  };
  const keepFar = [...LM.KEEP_OUT, ...circles, ...extra];
  const groundKeep = [
    ...LM.REST_SITES.map((s) => ({ x: s.x, z: s.z, r: 3 })),
    { x: LM.KING.x, z: LM.KING.z, r: LM.KING.stemR + 3 },
    { x: LM.NEEDLE.x, z: LM.NEEDLE.z, r: 9 },
  ];
  return {
    extra,
    far(x, z, pad = 0) {
      for (const S of STAMPS) { if (S.keep || S.gap) continue; const dx = x - S.x, dz = z - S.z, r = S.r1 + pad; if (dx * dx + dz * dz < r * r) return true; }
      if (inCircles(keepFar, x, z, pad)) return true;
      return nearHouse(x, z, 10 + pad);
    },
    ground(x, z) {
      for (const S of STAMPS) { if (S.keep || S.rest || S.gap) continue; const dx = x - S.x, dz = z - S.z, r = S.r0 + 3; if (dx * dx + dz * dz < r * r) return true; }
      if (inCircles(groundKeep, x, z, 0)) return true;
      return nearHouse(x, z, 7.5);
    },
  };
}

// ====================================================================== planning (pure, Node-checkable)
const TINT_ROCK = [[1, 1, 0.98], [1.06, 1.05, 1.0], [1.12, 0.92, 0.82], [0.86, 0.9, 0.92], [1.05, 1.06, 1.1], [0.8, 0.78, 0.8]];

/** Random scatter per region. Returns {kind: [{x,y,z,yaw,s,sy,tint,collide}]} */
export function scatterProps(blk) {
  const rng = mulberry32(hashString('WINDFALL-flora'));
  const grove = new SimplexNoise(hashString('WINDFALL-grove'));
  const N = 256, STEP = 8;
  const occ = new Uint8Array(N * N);
  const oi = (v) => Math.max(0, Math.min(N - 1, Math.floor((v + 1024) / STEP)));
  const mark = (x, z, r) => {
    const k = Math.floor(r / STEP + 0.35);
    const i = oi(x), j = oi(z);
    for (let jj = j - k; jj <= j + k; jj++) for (let ii = i - k; ii <= i + k; ii++) if (ii >= 0 && jj >= 0 && ii < N && jj < N) occ[jj * N + ii] = 1;
  };
  const out = { deadTree: [], snagPine: [], mossyDead: [], giantMold: [], boulder: [], rock: [], saltCrystal: [], statueStand: [], statueKneel: [] };
  const vary = (a) => { const v = 0.9 + rng() * 0.2; return [a[0] * v, a[1] * v, a[2] * v]; };
  const A = LM.ABYSS;
  for (let gz = 0; gz < N; gz++) for (let gx = 0; gx < N; gx++) {
    if (occ[gz * N + gx]) continue;
    const x = -1024 + (gx + 0.15 + rng() * 0.7) * STEP, z = -1024 + (gz + 0.15 + rng() * 0.7) * STEP;
    if (x * x + z * z > 1010 * 1010) continue;
    const h = height(x, z);
    if (h < 1.2) continue;
    const roll = rng();
    if (roll > 0.3) continue;
    if (blk.far(x, z, 3)) continue;
    if (craterAt(x, z) > 0.05) continue;
    const w = regionWeights(x, z);
    let r = rng(), k = 0;
    for (; k < w.length - 1; k++) { r -= w[k]; if (r <= 0) break; }
    const g = grove.noise2D(x / 170, z / 170) + 0.35 * grove.noise2D(x / 47, z / 47);
    const ny = normal(x, z, 2).y;
    const rA = Math.hypot(x - A.x, z - A.z);
    const inBowl = rA < A.rimR - 4;
    const opts = [];
    if (inBowl) opts.push(['rock', 0.05, 0.5]);
    else switch (k) {
      case 0: opts.push(['deadTree', g > 0.3 ? 0.09 : 0.022, 0.86], ['rock', 0.014, 0.7]); break;
      case 1: if (h < 9) opts.push(['saltCrystal', 0.035, 0.8]); else opts.push(['deadTree', 0.012, 0.86]); opts.push(['rock', 0.012, 0.7]); break;
      case 2: opts.push(['boulder', 0.03, 0.75], ['deadTree', 0.006, 0.86], ['rock', 0.014, 0.7]); break;
      case 3: opts.push(['mossyDead', g > -0.1 ? 0.1 : 0.04, 0.86], ['giantMold', 0.045, 0.85], ['rock', 0.01, 0.7]); break;
      case 4: opts.push(['snagPine', g > 0 ? 0.14 : 0.03, 0.84], ['statueStand', 0.0025, 0.9], ['rock', 0.016, 0.7]); break;
      default: opts.push(['rock', 0.05, 0.65], ['deadTree', 0.012, 0.86]);
    }
    let acc = 0, pick = null;
    for (const o of opts) { acc += o[1]; if (roll < acc) { pick = o; break; } }
    if (!pick || ny < pick[2] || gapAt(x, z)) continue; // 틈의 비탈길 위는 비운다: 난수를 쓰기 전에 넘겨야 다른 것들의 자리가 그대로다
    const type = pick[0];
    const it = { x, z, y: h, yaw: rng() * PI * 2, s: 1, sy: 1, tint: [1, 1, 1], collide: false };
    switch (type) {
      case 'deadTree': it.s = 0.8 + rng() * 0.7; it.sy = 0.85 + rng() * 0.35; it.y = h - 0.2; it.tint = vary([1, 1, 1]); it.collide = true; mark(x, z, 3.5 * it.s); break;
      case 'snagPine': it.s = 0.8 + rng() * 0.7; it.sy = 0.9 + rng() * 0.3; it.y = h - 0.25; it.tint = vary([1, 1, 1.02]); it.collide = true; mark(x, z, 3.2 * it.s); break;
      case 'mossyDead': it.s = 0.8 + rng() * 0.6; it.y = h - 0.5; it.tint = vary([1, 1, 1]); it.collide = true; mark(x, z, 11 * it.s); break;
      case 'giantMold': it.s = 0.9 + rng() * 1.4; it.y = h - 0.2; it.tint = vary(rng() < 0.3 ? [0.9, 1.05, 1.0] : [1, 1, 1]); it.collide = true; mark(x, z, 6 * it.s); break;
      case 'boulder': it.s = 0.8 + rng() * 1.9; it.y = h - 0.5 * it.s; it.tint = vary([1, 1, 1]); it.collide = true; mark(x, z, 3 * it.s); break;
      case 'rock': it.s = 0.5 + rng() * 1.9; it.sy = 0.7 + rng() * 0.6; it.y = h - 0.25 * it.s; it.tint = vary(TINT_ROCK[k]); it.collide = it.s > 1.3; break;
      case 'saltCrystal': it.s = 0.6 + rng() * 1.1; it.y = h - 0.15; it.tint = vary([1, 1, 1]); it.collide = it.s > 1.1; break;
      case 'statueStand': it.s = 0.92 + rng() * 0.16; it.y = h - 0.1; it.yaw = Math.atan2(-x, -z) + (rng() - 0.5) * 0.4; it.collide = true; mark(x, z, 3); break;
      default: continue;
    }
    out[type].push(it);
  }
  return out;
}

/** 얼어붙은 낙과의 숲: frozen people, all turned toward the abyss, among ash-buried pines. */
function planFrozenForest(blk, scatter) {
  const F = LM.FROZEN_FOREST;
  const rng = mulberry32(hashString('WINDFALL-frozen'));
  const placed = [];
  let tries = 0;
  while (placed.length < F.statues && tries++ < 4000) {
    const a = rng() * PI * 2, r = 12 + Math.sqrt(rng()) * (F.r - 12);
    const x = F.x + Math.cos(a) * r, z = F.z + Math.sin(a) * r;
    if (normal(x, z, 1.5).y < 0.85 || height(x, z) < 2) continue;
    if (LM.keptOut(x, z, 2) || placed.some((p) => Math.hypot(p.x - x, p.z - z) < 4.2)) continue;
    if (Math.hypot(x - F.x, z - F.z) < 14) continue; // the abandoned hut stands in the middle
    const kneel = rng() < 0.35;
    const it = { x, z, y: height(x, z) - 0.08, yaw: Math.atan2(-x, -z) + (rng() - 0.5) * 0.5, s: 0.9 + rng() * 0.2, sy: 1, tint: [1, 1, 1], collide: true, kneel };
    placed.push(it);
    (kneel ? scatter.statueKneel : scatter.statueStand).push(it);
  }
  // denser dead pines between them
  for (let i = 0; i < 60; i++) {
    const a = rng() * PI * 2, r = 8 + Math.sqrt(rng()) * (F.r + 20);
    const x = F.x + Math.cos(a) * r, z = F.z + Math.sin(a) * r;
    if (Math.hypot(x - F.x, z - F.z) < 14 || normal(x, z, 2).y < 0.82 || LM.keptOut(x, z, 3)) continue;
    if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 4)) continue;
    scatter.snagPine.push({ x, z, y: height(x, z) - 0.25, yaw: rng() * PI * 2, s: 0.7 + rng() * 0.6, sy: 0.9 + rng() * 0.3, tint: [0.95, 0.97, 1.0], collide: true });
  }
  return placed;
}

/** Salt crystals ringing the 소금 갯벌 arena (outside its edge, so the fight floor stays clear). */
function planSaltRing(scatter) {
  const S = LM.SALT_FLAT;
  const rng = mulberry32(hashString('WINDFALL-salt'));
  for (let i = 0; i < 46; i++) {
    const a = rng() * PI * 2, r = S.r + 4 + rng() * 26;
    const x = S.x + Math.cos(a) * r, z = S.z + Math.sin(a) * r;
    const h = height(x, z);
    if (h < 0.3 || LM.keptOut(x, z, 1, LM.KEEP_OUT.filter((k) => k.tag === 'rest'))) continue;
    scatter.saltCrystal.push({ x, z, y: h - 0.12, yaw: rng() * PI * 2, s: 0.7 + rng() * 1.3, sy: 1, tint: [1, 1, 1], collide: false });
  }
}

/** Rim stones + keepsakes for every landing crater. */
function planCraters(scatter) {
  const rng = mulberry32(hashString('WINDFALL-keepsakes'));
  const keepsakes = [];
  const craters = CRATERS.map((C) => ({ id: C.id, x: C.x, z: C.z, r: C.r, depth: C.depth, y: height(C.x, C.z) }));
  for (const C of craters) {
    const nRim = 2 + Math.floor(rng() * 3);
    for (let i = 0; i < nRim; i++) {
      const a = rng() * PI * 2, r = C.r * (1.05 + rng() * 0.3);
      const x = C.x + Math.cos(a) * r, z = C.z + Math.sin(a) * r;
      scatter.rock.push({ x, z, y: height(x, z) - 0.15, yaw: rng() * PI * 2, s: 0.35 + rng() * 0.45, sy: 0.6 + rng() * 0.4, tint: [0.92, 0.9, 0.86], collide: false });
    }
    const nK = 2 + Math.floor(rng() * 2);
    for (let i = 0; i < nK; i++) {
      const a = rng() * PI * 2, r = C.r * (0.1 + rng() * 0.75);
      const x = C.x + Math.cos(a) * r, z = C.z + Math.sin(a) * r;
      const kind = KEEPSAKE_KINDS[Math.floor(rng() * KEEPSAKE_KINDS.length)];
      keepsakes.push({ id: `${C.id}-k${i + 1}`, crater: C.id, kind, name: KEEPSAKE_KO[kind], x, y: height(x, z), z, yaw: rng() * PI * 2 });
    }
  }
  return { craters, keepsakes };
}

/** Plan everything. Pure (terrain only) so tools/ can check it in Node. opts: {houses:[{x,z}], circles:[{x,z,r}]} */
export function planNature(opts = {}) {
  const houses = opts.houses || [];
  const circles = opts.circles || [];
  const extra = [
    { x: LM.FROZEN_FOREST.x, z: LM.FROZEN_FOREST.z, r: LM.FROZEN_FOREST.r * 0.5 },
    ...LM.PILGRIM_PATH.map(([x, z]) => ({ x, z, r: 6 })),
  ];
  const blk = makeBlocker(houses, circles, extra);
  const scatter = scatterProps(blk);
  const frozen = planFrozenForest(blk, scatter);
  planSaltRing(scatter);
  const { craters, keepsakes } = planCraters(scatter);
  // generic keep-out list mirroring the colliders added for scatter (for other systems' pickups)
  const keepOuts = [];
  const add = (it, r, top) => keepOuts.push({ x: it.x, z: it.z, r, y0: it.y - 1, y1: top });
  for (const it of scatter.deadTree) add(it, 0.4 * it.s, it.y + 5.6 * it.s * it.sy);
  for (const it of scatter.snagPine) add(it, 0.38 * it.s, it.y + 7 * it.s * it.sy);
  for (const it of scatter.mossyDead) add(it, 2.6 * it.s, it.y + 22 * it.s);
  for (const it of scatter.giantMold) keepOuts.push({ x: it.x, z: it.z, r: 1.05 * it.s, y0: it.y - 1, y1: it.y + 9.7 * it.s, cap: { r: 5.4 * it.s, y0: it.y + 9.7 * it.s, y1: it.y + 12.6 * it.s } });
  for (const it of scatter.boulder) add(it, 2.3 * it.s, it.y + 2.55 * it.s);
  for (const it of scatter.rock) if (it.collide) add(it, 1.0 * it.s, it.y + 1.05 * it.s * it.sy);
  for (const it of scatter.saltCrystal) if (it.collide) add(it, 0.7 * it.s, it.y + 2.4 * it.s);
  for (const it of [...scatter.statueStand, ...scatter.statueKneel]) add(it, 0.4 * it.s, it.y + 1.9 * it.s);
  return { scatter, frozen, craters, keepsakes, keepOuts, blk };
}

// ====================================================================== landmark geometry
function strataColor(bands) {
  const cols = bands.map((c) => new THREE.Color(c));
  return (x, y, z, t, c) => { const b = Math.floor(y * 0.55 + h3(x * 0.2, 0, z * 0.2) * 0.6 + 100) % cols.length; c.copy(cols[b]); };
}

/** 장부의 문: a huge natural arch hung with the system's paper (마름 흔적). Returns {geo, colliders, info}. */
function buildLedgerGate() {
  const G = LM.LEDGER_GATE;
  const L = V(Math.cos(G.yaw), 0, -Math.sin(G.yaw)); // lateral
  const Nn = V(Math.sin(G.yaw), 0, Math.cos(G.yaw)); // through the gate
  const t = 3.2, a = G.span / 2 + t;
  const feet = [-1, 1].map((s) => { const x = G.x + L.x * s * a, z = G.z + L.z * s * a; return { x, z, g: height(x, z) }; });
  const y0 = Math.max(feet[0].g, feet[1].g) + 6;
  const b = G.height - 6 - t;
  const path = [], radii = [];
  const leg = (F, up) => {
    const ys = [];
    for (let y = F.g - 3; y < y0 - 0.01; y += 2.5) ys.push(y);
    if (!up) ys.reverse();
    for (const y of ys) { path.push(V(F.x, y, F.z)); radii.push(lerp(t * 1.45, t * 1.05, clamp((y - F.g + 3) / Math.max(1, y0 - F.g + 3), 0, 1))); }
  };
  leg(feet[0], true);
  const AS = 26;
  for (let k = 0; k <= AS; k++) {
    const th = PI * (1 - k / AS);
    path.push(V(G.x + L.x * Math.cos(th) * a, y0 + Math.sin(th) * b, G.z + L.z * Math.cos(th) * a));
    radii.push(t * (1.05 - 0.18 * Math.sin(th)));
  }
  leg(feet[1], false);
  const strata = strataColor(['#3f302a', '#5e4a3e', '#4a3a32', '#6e4a36', '#57453a']);
  const parts = [part(sweep(path, radii, 10, Nn, 0.16, 7), '#4a3a32', { colorFn: strata, vary: 0.05 })];
  // paper strips (마름 흔적) hanging from the soffit, pale and still
  const rng = mulberry32(4242);
  for (let i = 0; i < 26; i++) {
    const th = 0.25 + rng() * (PI - 0.5);
    const cx = G.x + L.x * Math.cos(th) * a, cz = G.z + L.z * Math.cos(th) * a, cy = y0 + Math.sin(th) * b - t * 0.9;
    const len = 1.2 + rng() * 2.6;
    const g = new THREE.PlaneGeometry(0.35, len).translate(0, -len / 2, 0).rotateY(G.yaw + (rng() - 0.5) * 0.6).translate(cx + (rng() - 0.5) * 2, cy, cz + (rng() - 0.5) * 2);
    parts.push(part(g, '#e9e4d8', { top: '#d8d2c0', glow: 0.02 }));
  }
  for (const F of feet) for (let k = 0; k < 3; k++) {
    const an = k * 2.1 + F.x, rr = t * (1.6 + k * 0.4);
    const x = F.x + Math.cos(an) * rr, z = F.z + Math.sin(an) * rr;
    parts.push(part(new THREE.IcosahedronGeometry(t * (0.5 + 0.15 * k), 0).scale(1.2, 0.7, 1).translate(x, height(x, z) - 0.2, z), '#4a3a32', { jitter: 0.3, colorFn: strata }));
  }
  const colliders = feet.map((F) => ({ type: 'cyl', x: F.x, z: F.z, r: t * 1.2, y0: F.g - 3, y1: y0, surface: 'rock' }));
  colliders.push({ type: 'box', x: G.x, y: y0 + b + 0.5, z: G.z, hx: a * 0.45, hy: t * 0.8, hz: t * 0.9, rotY: G.yaw, surface: 'rock' });
  return { geo: merge(parts), colliders, info: { pos: V(G.x, height(G.x, G.z), G.z), top: V(G.x, y0 + b + t, G.z), feet: feet.map((F) => V(F.x, F.g, F.z)) } };
}

/** 바늘바위: a salt-streaked sea spire on the seaward flank of the needle stamp. 봉화탑 2 stands on the flat crown in front of it (stairs on the landward side). */
function buildNeedle() {
  const Nd = { ...LM.NEEDLE, x: LM.NEEDLE.x + 6.8, z: LM.NEEDLE.z + 6.4 }; // 탑의 바로 뒤: 바위가 탑과 불 자리를 삼키지 않게
  const g0 = -4;
  const H = Nd.top - g0;
  const ys = [], A = 14;
  for (let y = 0; y <= H; y += 2.4) ys.push(y);
  ys[ys.length - 1] = H;
  const pos = [];
  ys.forEach((y, i) => {
    const t = y / H;
    const r = lerp(7.5, 2.6, Math.pow(t, 0.8));
    for (let j = 0; j < A; j++) {
      const a = (j / A) * PI * 2;
      const rr = r * (1 + 0.16 * h3(i * 1.3, j * 0.7, 5) * (i === ys.length - 1 ? 0.3 : 1));
      pos.push(Nd.x + Math.cos(a) * rr, g0 + y + 0.4 * h3(j, i, 2), Nd.z + Math.sin(a) * rr);
    }
  });
  const idx = [];
  for (let i = 0; i < ys.length - 1; i++) for (let j = 0; j < A; j++) {
    const a = i * A + j, b = i * A + ((j + 1) % A), c = a + A, d = b + A;
    idx.push(a, c, b, b, c, d);
  }
  const ci = pos.length / 3;
  pos.push(Nd.x, g0 + H + 0.2, Nd.z);
  const tr = (ys.length - 1) * A;
  for (let j = 0; j < A; j++) idx.push(tr + ((j + 1) % A), tr + j, ci);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  const bands = ['#46433f', '#575551', '#3f3d3a', '#8e8c84'].map((c) => new THREE.Color(c));
  const geo = merge([part(g, '#4a4743', {
    vary: 0.06,
    colorFn: (x, y, z, t, c) => {
      if (y < g0 + 4.5) c.set('#2a2826');
      else c.copy(bands[Math.floor(y * 0.4 + h3(x * 0.3, 0, z * 0.3) * 0.7 + 50) % 4]);
      if (h3(x * 2, y * 0.5, z * 2) > 0.6) c.lerp(_cS.set('#c9c6bb'), 0.5); // salt streaks
    },
  })]);
  const colliders = [];
  for (let k = 0; k < 4; k++) {
    const y0 = g0 + (H * k) / 4, y1 = g0 + (H * (k + 1)) / 4;
    colliders.push({ type: 'cyl', x: Nd.x, z: Nd.z, r: lerp(7.5, 2.6, Math.pow((k + 0.5) / 4, 0.8)) * 0.95, y0, y1, surface: 'rock' });
  }
  return { geo, colliders, info: { top: V(Nd.x, g0 + H, Nd.z) } };
}
const _cS = new THREE.Color();

/** 수몰 왕버섯: the drowned king mushroom over the 젖은 성소 (B5 arena below it is 2nd build). */
function buildKing() {
  const K = LM.KING;
  const ground = height(K.x, K.z);
  const capUnder = K.capTop - 9;
  const parts = [];
  const pts = [], radii = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    pts.push(V(K.x + 2.8 * Math.sin(PI * t), lerp(ground - 5, capUnder + 1.6, t), K.z));
    radii.push(K.stemR + 4.6 * Math.exp(-t * 14) + 0.4 * Math.sin(t * PI) + 1.2 * THREE.MathUtils.smoothstep(t, 0.86, 1));
  }
  parts.push(part(sweep(pts, radii, 14, V(0, 0, 1), 0.04, 3), '#5e5a50', { top: '#7a756a', vary: 0.05 }));
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * PI * 2 + 0.3;
    const g = new THREE.ConeGeometry(3.0, 16, 6).rotateZ(PI / 2 - 0.36).translate(8.2, 2.2, 0).rotateY(-a).translate(K.x, ground, K.z);
    parts.push(part(g, '#4e4a42', { jitter: 0.25, colorFn: (x, y, z, t, c) => { if (h3(x * 0.5, y * 0.5, z * 0.5) > 0.3) c.set('#3e5244'); } }));
  }
  const prof = capProfile(K.capR, K.capTop, capUnder);
  parts.push(part(new THREE.LatheGeometry(prof, 36).translate(K.x, 0, K.z), '#2e2b33', {
    top: '#3d3a46', vary: 0.04,
    colorFn: (x, y, z, t, c) => { if (y < capUnder + 1.4) c.set('#4d6a55'); },
    glowFn: (x, y) => (y < capUnder + 1.4 ? 0.6 : 0.0),
  }));
  // inside the closed cap, never seen: throws the shadow on the top of the stem (the gills touch it, closer than the shadow bias)
  parts.push(part(new THREE.CircleGeometry(K.capR * 0.7, 16).rotateX(PI / 2).translate(K.x, capUnder + 3, K.z), '#2e2b33'));
  // drowned stumps and small mold at the foot
  const rng = mulberry32(1313), T4 = LM.BEACONS.find((b) => b.n === 4), inTower = (x, z) => Math.hypot(x - T4.x, z - T4.z) < 13;
  const lib = propLibrary();
  for (let i = 0; i < 24; i++) {
    const a = rng() * PI * 2, r = 12 + rng() * 18;
    const x = K.x + Math.cos(a) * r, z = K.z + Math.sin(a) * r;
    const s = 1.4 + rng() * 1.4, yaw = rng() * 6;
    if (inTower(x, z)) continue;                         // 봉화탑 4가 선 자리(난수는 그대로 쓴다)
    const g = lib.moldShrooms.near.clone();
    g.scale(s, s, s).rotateY(yaw).translate(x, height(x, z) - 0.05, z);
    parts.push(g);
  }
  const colliders = [
    { type: 'cyl', x: K.x, z: K.z, r: K.stemR + 0.4, y0: ground - 5, y1: capUnder, surface: 'wood' },
    { type: 'cyl', x: K.x, z: K.z, r: K.capR * 0.72, y0: capUnder, y1: K.capTop - 1.2, surface: 'wood' },
    // flat steps under the vaulted middle: feet stay on the drawn surface instead of 1.2 m inside it
    ...[[0.57, 0.8], [0.47, 0.36], [0.25, 0.12]].map(([r, d]) => ({ type: 'cyl', x: K.x, z: K.z, r: K.capR * r, y0: K.capTop - 2, y1: K.capTop - d, surface: 'wood' })),
  ];
  return { geo: merge(parts), colliders, info: { capTop: V(K.x, K.capTop, K.z), ground: V(K.x, ground, K.z) } };
}

/** 무명의 굴: a dark mouth in the plateau under icicles (the cave itself is A7/A9's space). */
function buildCave() {
  const C = LM.NAMELESS_CAVE;
  const fw = V(Math.sin(C.faceYaw), 0, Math.cos(C.faceYaw)), lat = V(fw.z, 0, -fw.x);
  const g = height(C.x, C.z);
  const parts = [], colliders = [];
  const rng = mulberry32(919);
  for (let i = 0; i < 13; i++) {
    const a = PI * (i / 12);
    const r = 5.2 + rng() * 0.8;
    const lx = Math.cos(a) * r, ly = Math.sin(a) * r * 1.1;
    const x = C.x + lat.x * lx - fw.x * 1.5, z = C.z + lat.z * lx - fw.z * 1.5;
    const s = 2.2 + rng() * 1.4;
    parts.push(part(new THREE.IcosahedronGeometry(s, 1).scale(1.1, 1, 1.3).translate(x, g + ly, z), '#5c6068', { top: '#8d8f93', jitter: 0.4, vary: 0.06 }));
    if (i < 3 || i > 9) colliders.push({ type: 'cyl', x, z, r: s * 0.9, y0: g - 1, y1: g + ly + s * 0.6, surface: 'rock' });
  }
  for (let i = 0; i < 6; i++) {
    const x = C.x - fw.x * (4 + i * 1.6), z = C.z - fw.z * (4 + i * 1.6);
    parts.push(part(new THREE.IcosahedronGeometry(6.5, 1).scale(1.5, 1, 1.2).translate(x, g + 4 + i * 0.6, z), '#4a4c50', { top: '#9a9b9e', jitter: 0.6 }));
  }
  // black throat of the cave + icicles + 재눈 on the brow
  const back = new THREE.PlaneGeometry(8.5, 6.5).rotateY(C.faceYaw).translate(C.x - fw.x * 1.2, g + 3.0, C.z - fw.z * 1.2);
  parts.push(part(back, '#050506'));
  for (let i = 0; i < 12; i++) {
    const lx = -3.6 + i * 0.65, len = 0.6 + rng() * 1.4;
    const x = C.x + lat.x * lx + fw.x * 0.2, z = C.z + lat.z * lx + fw.z * 0.2;
    parts.push(part(new THREE.ConeGeometry(0.12, len, 4).rotateX(PI).translate(x, g + 5.9 - len / 2 - Math.abs(lx) * 0.25, z), '#b9bcc0', { top: '#d8dbe0', glow: 0.04 }));
  }
  colliders.push({ type: 'box', x: C.x - fw.x * 9, y: g + 6, z: C.z - fw.z * 9, hx: 6, hy: 6, hz: 6, rotY: C.faceYaw, surface: 'rock' });
  return { geo: merge(parts), colliders, info: { mouth: V(C.x + fw.x * 2, g, C.z + fw.z * 2), inside: V(C.x - fw.x * 2, g, C.z - fw.z * 2) } };
}

/** 깊은목 rim: cairns, paper charms on ropes, and system paper caught on the bowl's rocks. */
function buildRim() {
  const A = LM.ABYSS;
  const parts = [], colliders = [];
  const rng = mulberry32(5150);
  const cairns = [];
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * PI * 2 + 0.11;
    const r = A.rimR + A.rimBand - 1.5;
    const x = A.x + Math.cos(a) * r, z = A.z + Math.sin(a) * r;
    if (LM.keptOut(x, z, 1)) continue;
    const g = height(x, z);
    let y = g;
    for (let k = 0; k < 4; k++) {
      const s = 0.55 - k * 0.1;
      parts.push(part(new THREE.IcosahedronGeometry(s, 0).scale(1.2, 0.6, 1.1).translate(x + (rng() - 0.5) * 0.1, y + s * 0.5, z), '#3b3633', { top: '#4a4440', jitter: 0.06 }));
      y += s * 0.85;
    }
    cairns.push(V(x, y, z));
    colliders.push({ type: 'cyl', x, z, r: 0.6, y0: g, y1: y, surface: 'rock' });
  }
  // paper charms on ropes between neighbouring cairns
  for (let i = 0; i < cairns.length - 1; i += 2) {
    const p = cairns[i], q = cairns[i + 1];
    if (p.distanceTo(q) > 80) continue;
    const n = 8;
    for (let k = 1; k < n; k++) {
      const t = k / n;
      const x = lerp(p.x, q.x, t), z = lerp(p.z, q.z, t), y = lerp(p.y, q.y, t) - Math.sin(t * PI) * 1.6;
      parts.push(part(new THREE.PlaneGeometry(0.14, 0.45).translate(0, -0.22, 0).rotateY(Math.atan2(q.x - p.x, q.z - p.z) + PI / 2).translate(x, y, z), '#e9e4d8', { top: '#d8d2c0' }));
    }
    const rope = sweep([p.clone(), V((p.x + q.x) / 2, (p.y + q.y) / 2 - 1.6, (p.z + q.z) / 2), q.clone()], [0.03, 0.03, 0.03], 3, UP.clone().cross(V(q.x - p.x, 0, q.z - p.z).normalize()).normalize());
    parts.push(part(rope, '#7a7568'));
  }
  // system paper caught in the bowl
  for (let i = 0; i < 70; i++) {
    const a = rng() * PI * 2, r = A.bowlR + 8 + rng() * (A.rimR - A.bowlR - 20);
    const x = A.x + Math.cos(a) * r, z = A.z + Math.sin(a) * r;
    const y = height(x, z) + 0.05;
    parts.push(part(new THREE.PlaneGeometry(0.5, 0.7).rotateX(-PI / 2 + (rng() - 0.5) * 0.8).rotateY(rng() * 6).translate(x, y + 0.1, z), '#e9e4d8', { top: '#cfcabd' }));
  }
  return { geo: merge(parts), colliders, info: { cairns } };
}

/** 순례자 길: cairns and dead stone lanterns leading into the wet forest. */
function buildPilgrimPath() {
  const parts = [], colliders = [];
  LM.PILGRIM_PATH.forEach(([x0, z0], i) => {
    const side = i % 2 ? 1 : -1;
    const x = x0 + side * 3.2, z = z0 + 2.2;
    const g = height(x, z);
    parts.push(part(new THREE.CylinderGeometry(0.32, 0.45, 1.3, 6).translate(x, g + 0.65, z), '#3a3842', { top: '#4a4652' }));
    parts.push(part(new THREE.BoxGeometry(0.8, 0.6, 0.8).translate(x, g + 1.6, z), '#34313b'));
    parts.push(part(new THREE.ConeGeometry(0.7, 0.5, 4).rotateY(PI / 4).translate(x, g + 2.15, z), '#2e2b33', { top: '#3e5244' }));
    colliders.push({ type: 'cyl', x, z, r: 0.5, y0: g, y1: g + 2.2, surface: 'rock' });
  });
  return { geo: merge(parts), colliders };
}

function buildKeepsakes(list) {
  const parts = [];
  const cache = {};
  for (const k of list) {
    const base = cache[k.kind] || (cache[k.kind] = keepsakeGeometry(k.kind));
    parts.push(base.clone().rotateY(k.yaw).translate(k.x, k.y + 0.02, k.z));
  }
  return parts.length ? merge(parts) : null;
}

// ====================================================================== the system
const LAYER_SPEC = {
  deadTree: { nearDist: 260, farDist: 560, shadow: true },
  snagPine: { nearDist: 260, farDist: 560, shadow: true },
  mossyDead: { nearDist: 320, farDist: 700, shadow: true },
  giantMold: { nearDist: 260, farDist: 560, shadow: true },
  statueStand: { nearDist: 160, farDist: 320, shadow: true },
  statueKneel: { nearDist: 160, farDist: 320, shadow: true },
  boulder: { nearDist: 360, shadow: true },
  rock: { nearDist: 240, shadow: false },
  saltCrystal: { nearDist: 240, shadow: false },
};

export const natureSystem = {
  name: 'nature',
  plan: null,
  craters: [],
  keepsakes: [],
  landmarks: {},
  updrafts: [],
  anchors: [],
  keepOut: LM.KEEP_OUT,
  layers: {},
  _t: 0,

  /** Updrafts are not part of the 낙과 surface world; kept for old callers. */
  nearestUpdraft() { return null; },
  /** True if (x,z) is reserved (landmark, rest site, arena, village) for scatter. */
  isBlocked(x, z, pad = 0) { return this.plan ? this.plan.blk.far(x, z, pad) : LM.keptOut(x, z, pad); },
  /** Nearest landing crater to (x,z) within maxDist (or null). */
  nearestCrater(x, z, maxDist = 30) {
    let best = null, bd = maxDist;
    for (const c of this.craters) { const d = Math.hypot(c.x - x, c.z - z) - c.r; if (d < bd) { bd = d; best = c; } }
    return best;
  },

  init(game) {
    this.game = game;
    const vs = game.sys?.villages;
    const houses = (vs?.houses || []).map((h) => ({ x: h.pos?.x ?? h.x, z: h.pos?.z ?? h.z }));
    const circles = (vs?.blockers || []).map((b) => ({ x: b.x, z: b.z, r: b.r }));
    const plan = planNature({ houses, circles });
    this.plan = plan;
    this.craters = plan.craters.map((c) => ({ ...c, pos: V(c.x, c.y, c.z) }));
    this.keepsakes = plan.keepsakes.map((k) => ({ ...k, decor: true, pos: V(k.x, k.y, k.z) }));
    const scene = game.scene;
    const lib = propLibrary();

    // ---- instanced scatter layers
    const mat = (o = {}) => natureMaterial(o);
    const treeMat = mat({ sway: 0.12, swayH: 7, fill: 0.6 });
    const stillMat = mat({});
    const moldMat = mat({ glowBase: 0.1, glowNight: 0.9 });
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = V(), p = V();
    for (const [kind, spec] of Object.entries(LAYER_SPEC)) {
      const L = lib[kind];
      const m = kind === 'giantMold' ? moldMat : (kind === 'deadTree' || kind === 'snagPine' || kind === 'mossyDead') ? treeMat : stillMat;
      const layer = new PropLayer(scene, {
        name: kind, near: { geo: L.near, mat: m }, far: L.far && spec.farDist ? { geo: L.far, mat: m } : null,
        nearDist: spec.nearDist, farDist: spec.farDist || spec.nearDist, castShadow: spec.shadow, receiveShadow: false,
      });
      for (const it of plan.scatter[kind]) {
        q.setFromAxisAngle(UP, it.yaw);
        s.set(it.s, it.s * (it.sy || 1), it.s);
        m4.compose(p.set(it.x, it.y, it.z), q, s);
        layer.add(m4, it.tint);
      }
      layer.finalize();
      this.layers[kind] = layer;
    }

    // ---- colliders for solid props
    const ph = game.physics;
    const col = (c) => ph?.addCollider?.(c);
    for (const it of plan.scatter.deadTree) col({ type: 'cyl', x: it.x, z: it.z, r: 0.4 * it.s, y0: it.y - 1, y1: it.y + 5.6 * it.s * it.sy, surface: 'wood' });
    for (const it of plan.scatter.snagPine) col({ type: 'cyl', x: it.x, z: it.z, r: 0.38 * it.s, y0: it.y - 1, y1: it.y + 7 * it.s * it.sy, surface: 'wood' });
    for (const it of plan.scatter.mossyDead) col({ type: 'cyl', x: it.x, z: it.z, r: 2.6 * it.s, y0: it.y - 1, y1: it.y + 22 * it.s, surface: 'wood' });
    for (const it of plan.scatter.giantMold) {
      col({ type: 'cyl', x: it.x, z: it.z, r: 1.05 * it.s, y0: it.y - 1, y1: it.y + 9.7 * it.s, surface: 'wood' });
      col({ type: 'cyl', x: it.x, z: it.z, r: 5.4 * it.s * 0.8, y0: it.y + 9.7 * it.s, y1: it.y + 12.4 * it.s, surface: 'wood' });
      col({ type: 'cyl', x: it.x, z: it.z, r: 5.4 * it.s * 0.4, y0: it.y + 11 * it.s, y1: it.y + 12.52 * it.s, surface: 'wood' }); // the vaulted middle: feet on the drawn cap, not shin-deep in it
    }
    for (const it of plan.scatter.boulder) col({ type: 'cyl', x: it.x, z: it.z, r: 2.3 * it.s, y0: it.y - 1, y1: it.y + 2.55 * it.s, surface: 'rock' });
    for (const it of plan.scatter.rock) if (it.collide) col({ type: 'cyl', x: it.x, z: it.z, r: 1.0 * it.s, y0: it.y - 1, y1: it.y + 1.05 * it.s * it.sy, surface: 'rock' });
    for (const it of plan.scatter.saltCrystal) if (it.collide) col({ type: 'cyl', x: it.x, z: it.z, r: 0.7 * it.s, y0: it.y - 1, y1: it.y + 2.4 * it.s, surface: 'salt' });
    for (const it of [...plan.scatter.statueStand, ...plan.scatter.statueKneel]) col({ type: 'cyl', x: it.x, z: it.z, r: 0.4 * it.s, y0: it.y - 0.5, y1: it.y + (it.kneel ? 1.2 : 1.9) * it.s, surface: 'ice' });

    // ---- ground cover
    const coverMat = mat({ sway: 0.1, swayH: 0.8, fadeNear: 70, fadeFar: 95, fill: 0.9 });
    const reedMat = mat({ sway: 0.16, swayH: 2, fadeNear: 80, fadeFar: 105, fill: 0.9 });
    const moldSmall = mat({ glowBase: 0.15, glowNight: 1.0, fadeNear: 60, fadeFar: 80 });
    const A = LM.ABYSS;
    this.cover = new GroundCover(scene, [
      { key: 'grass', geo: lib.grass.near, mat: coverMat, cap: 14000, dist: 90 },
      { key: 'flower', geo: lib.flower.near, mat: coverMat, cap: 2500, dist: 80 },
      { key: 'reed', geo: lib.reed.near, mat: reedMat, cap: 3500, dist: 100 },
      { key: 'mold', geo: lib.moldShrooms.near, mat: moldSmall, cap: 1500, dist: 75 },
    ], {
      blocked: (x, z) => plan.blk.ground(x, z),
      bare: (x, z) => craterAt(x, z) > 0.3 || Math.hypot(x - A.x, z - A.z) < A.rimR - 4,
    });

    // ---- landmarks (merged static meshes, culled by distance)
    const lmMat = mat({ glowBase: 0.05, glowNight: 0.6 });
    const paperMat = mat({ side: THREE.DoubleSide });
    this.landmarkMeshes = [];
    const addLM = (key, built, material = lmMat, cull = 1500) => {
      if (!built?.geo) return;
      const mesh = new THREE.Mesh(built.geo, material);
      mesh.name = 'nature.' + key;
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      scene.add(mesh);
      const bs = built.geo.boundingSphere;
      this.landmarkMeshes.push({ key, mesh, center: bs.center.clone(), cull: cull + bs.radius });
      for (const c of built.colliders || []) col(c);
      if (built.info) this.landmarks[key] = built.info;
    };
    addLM('ledgerGate', buildLedgerGate(), paperMat);
    addLM('needle', buildNeedle());
    addLM('king', buildKing(), lmMat, 1600);
    addLM('namelessCave', buildCave());
    addLM('abyssRim', buildRim(), paperMat, 1200);
    addLM('pilgrimPath', buildPilgrimPath(), lmMat, 900);
    const ks = buildKeepsakes(plan.keepsakes);
    // crater debris only: the interactive 유품 (pickups) belong to collect.js, so these never glow like a pickup
    if (ks) addLM('keepsakes', { geo: ks, colliders: [] }, mat({}), 420);
    this.landmarks.frozenForest = { center: V(LM.FROZEN_FOREST.x, height(LM.FROZEN_FOREST.x, LM.FROZEN_FOREST.z), LM.FROZEN_FOREST.z), statues: plan.frozen.map((f) => V(f.x, f.y, f.z)) };
    this.landmarks.saltFlat = { center: V(LM.SALT_FLAT.x, height(LM.SALT_FLAT.x, LM.SALT_FLAT.z), LM.SALT_FLAT.z), r: LM.SALT_FLAT.r };
    this.landmarks.craterField = { craters: this.craters.map((c) => c.pos) };
    // the drowned sanctuary floods at the king mushroom's feet (still mirror water)
    try {
      const K = LM.KING;
      this.kingPool = game.water?.addPool?.(K.x + 6, height(K.x + 6, K.z + 4) + 0.06, K.z + 4, 24, { tint: '#151a1c' }) || null;
    } catch (_) { this.kingPool = null; }

    // ---- ambient particles: pale spores in the wet forest, low fog in the forest and the abyss bowl
    const rng = mulberry32(hashString('WINDFALL-motes'));
    const spores = [];
    for (let i = 0; i < 260; i++) {
      const a = rng() * PI * 2, r = Math.sqrt(rng()) * 300;
      const x = -600 + Math.cos(a) * r, z = -300 + Math.sin(a) * r;
      if (regionWeights(x, z)[3] < 0.5) continue;
      spores.push({ x, y: height(x, z) + 1 + rng() * 6, z, color: rng() < 0.7 ? '#7a9a80' : '#9aa89a', amp: 2 + rng() * 3 });
    }
    this.spores = new SporeField(scene, spores);
    this.spores.points.name = 'nature.spores';
    const wisps = [];
    for (let i = 0; i < 90; i++) {
      const a = rng() * PI * 2, r = Math.sqrt(rng()) * 280;
      const x = -600 + Math.cos(a) * r, z = -320 + Math.sin(a) * r;
      if (regionWeights(x, z)[3] < 0.45) continue;
      wisps.push({ x, z, y: height(x, z) + 2 + rng() * 6, size: 16 + rng() * 16 });
    }
    for (let i = 0; i < 40; i++) {
      const a = rng() * PI * 2, r = A.bowlR + rng() * (A.rimR - A.bowlR - 10);
      const x = A.x + Math.cos(a) * r, z = A.z + Math.sin(a) * r;
      wisps.push({ x, z, y: height(x, z) + 3 + rng() * 10, size: 22 + rng() * 20 });
    }
    this.wisps = new FogWisps(scene, wisps);
    this.wisps.mesh.name = 'nature.wisps';
    this.wisps.uniforms.uColor.value.set(0.42, 0.42, 0.44);
    this.wisps.uniforms.uOpacity.value = 0.26;

    this.meshes = [...Object.values(this.layers).flatMap((l) => l.meshes), ...this.landmarkMeshes.map((l) => l.mesh), this.spores.points, this.wisps.mesh];
    this._last = V(1e9, 0, 1e9);
    this._prevCam = V(1e9, 0, 1e9); // last frame's camera: a big jump is a teleport
    this._interior = false;
    this._blight = 0;
    game.sky?.bindGame?.(game);
    game.events?.on?.('interior', (e) => this._setInterior(game, !!e?.on));
    const snap = () => { this._last.set(1e9, 0, 1e9); this._snap = true; };
    game.events?.on?.('game:loaded', snap);
    game.events?.on?.('game:new', snap);
    game.events?.on?.('player:revive', snap);
    this._rebuild(game.camera.position);
  },

  // the world-state mask starts clean for every game (runs before bosses, regression and bells paint theirs). A story save
  // keeps the harvested regions of this session: nothing would paint them again.
  onNewGame(state, game) { game.restore?.resetRun?.(true); },
  onLoad(state, game) { game.restore?.resetRun?.(state?.mode === 'open'); },

  _rebuild(cam) {
    for (const k in this.layers) this.layers[k].rebuild(cam.x, cam.z);
    this._last.copy(cam);
  },

  _setInterior(game, on) {
    this._interior = on;
    for (const m of this.meshes || []) m.visible = !on && !m.isInstancedMesh ? true : !on && m.count > 0;
    this.cover?.setHidden(on);
    game.terrain?.setVisible?.(!on);
    game.water?.setVisible?.(!on);
    game.sky?.setInterior?.(on);
    if (!on) this._last.set(1e9, 0, 1e9);
  },

  update(dt, game) {
    this._t += dt;
    // world-state glue: crop clock → blight (restore B) and the sky's blood-moon schedule
    const clock = game.state?.ledger?.clock || 0;
    if (game.sky) game.sky.cropClock = clock;
    const target = clamp((clock - 1) / 9, 0, 1) * 0.8;
    this._blight += (target - this._blight) * Math.min(1, dt * 0.25);
    const U = game.restore?.uniforms;
    if (U?.uBlightGlobal) U.uBlightGlobal.value = this._blight;
    if (this._interior) return;

    NATURE_UNIFORMS.uTime.value += dt;
    const w = game.physics?.globalWind;
    if (w) {
      const l = Math.hypot(w.x, w.z) || 1, k = Math.min(1.6, l / 4) / l;
      NATURE_UNIFORMS.uWind.value.set(w.x * k, w.z * k);
    }
    const night = game.sky?.uniforms?.uNight?.value ?? 0;
    NATURE_UNIFORMS.uGlow.value = night;

    const cam = game.camera.position;
    // a camera jump (fast travel, respawn, photo spot) needs every ground-cover cell at once; walking and gliding get them in slices
    if (this._prevCam.distanceToSquared(cam) > 60 * 60) this._snap = true;
    this._prevCam.copy(cam);
    if (this._snap || this._last.distanceToSquared(cam) > 30 * 30) { this._rebuild(cam); this.cover.update(dt, cam, !!this._snap); this._snap = false; }
    else this.cover.update(dt, cam, false);
    for (const L of this.landmarkMeshes) L.mesh.visible = L.center.distanceToSquared(cam) < L.cull * L.cull;
    const fogNear = Math.min(1, Math.hypot(cam.x + 600, cam.z + 300) / 520);
    this.wisps.mesh.visible = fogNear < 1 || Math.hypot(cam.x, cam.z) < 420;
  },

  stats() {
    let draws = 0, inst = 0;
    for (const L of Object.values(this.layers)) for (const m of L.meshes) if (m.visible) { draws++; inst += m.count; }
    for (const k of this.cover.kinds) if (k.mesh.visible) { draws++; inst += k.mesh.count; }
    const lm = this.landmarkMeshes.filter((l) => l.mesh.visible).length;
    return { draws: draws + lm + 2, instances: inst, landmarks: lm, craters: this.craters.length, keepsakes: this.keepsakes.length };
  },
};
