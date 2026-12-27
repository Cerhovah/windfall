// 적 AI와 일반 적 (GDD §12). 엔티티 풀, 종류별 절차 로우폴리 모델(파츠별 InstancedMesh, 관절 행렬은 CPU),
// 공용 FSM(대기 → 순찰 → 경계 → 접근 → 측면 이동 → 공격권 → 예비동작 → 공격 → 후딜 → 재배치 → 경직/붕괴 → 사망),
// 스폰 지점(지역·시간·작황 시계·핏빛 달), 시체와 씨앗벌레, 잡기(연타 탈출), 보스 등록.
// 계약: ARCHITECTURE.md §5 enemies. 다른 시스템은 항상 방어 호출한다.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ENEMIES, AI, SENSE, SPAWN_ZONES, SPAWN_EXCLUDE, VILLAGE_FALLBACK, REST_FALLBACK, TAG_NAMES, HUNTER_TAG,
  FIRST_SIGHT, ELITE_NIGHT_LINES, BLOOD_MOON_LINES, UI_TEXT,
  scaleStats, senseCheck, pickAttack, AttackTokens, decayPoise, isNightHour, nightIndex, isBloodMoonNight,
  pickKind, groupSize, buildSpawnSites, mulberry, hashStr, resolveKind, zoneTable, openGroupCap, OPEN_MAX_KINDS,
  RANGED, REFLECT, SIGNATURES, SIG_PHASE,
  AFFIXES, ELITE, TACTICS, rollAffixes, eliteChance, affixCount, eliteEssence, eliteName,
  assignRoles, habitStyle, trickFamily, pickTrick, attackVariant, moraleRoll, staggerContact, tableRole, cycleMul,
} from '../data/enemies.js';
import { difficultyOf } from './director.js';
import { chapterEq, isOpen } from './progress.js';
import * as ST from './steer.js';
import { wallBetween } from './combat.js';
import { ShotPool } from './projectiles.js';
import { height as terrainHeight, normal as terrainNormal, regionAt } from '../world/heightfield.js';
import { patchCharacter } from '../world/restore.js';

const HAS_DOM = typeof document !== 'undefined';
const D2R = Math.PI / 180;
const TAU = Math.PI * 2;
const PLAYER_R = 0.4, PLAYER_H = 1.7;
const NEXT_CONE = 60 * D2R; // nextAttacker: 보는 방향에서 이 각도 안의 적으로만 조준을 옮긴다
/** 섬광 예고 → 예상 접촉까지의 고정 간격(초). 사람 반응(0.2~0.25초) 뒤에 구르기 입력과 무적 시작까지 들어가도록 0.40초. */
export const FLASH_LEAD = 0.40;
/** 이만큼(m) 이상 파고드는 공격은 접촉 시각을 매 프레임 다시 잰다(_retime). 그보다 짧은 발놀림은 예비동작을 시작할 때 한 번만 잰다. */
const LUNGE_DIST = 2.5;
/** 예상 접촉을 잴 때 믿는 플레이어 속도의 상한(전력 질주). 구르기는 잠깐이라 속도로 치지 않는다. */
const CLOSE_MAX = 6.8;
/** 닿을 길이 없는 상대(자유 탐험): 이만큼 나아가지 못하면(초) 물러나 r 거리에서 지켜본다. 플레이어가 moved(m)만큼 움직이거나 retry(초)가 지나면 다시 다가간다. back: 가장 가까웠던 때보다 이만큼(m) 멀어졌으면 거기서부터 새로 잰다. */
const NOWAY = { after: 4, r: [6, 8], moved: 2.5, retry: 14, again: 2, back: 3 };
/** 포물선으로 던진 것이 나는 시간의 범위(초). 가까워도 이보다 빨리 닿지 않는다. */
const ARC_T = [0.6, 1.25];
/** 투사체가 수평으로 나아가는 빠르기. dx: 손끝에서 상대까지의 수평 거리 */
const shotV = (P, dx) => { dx = Math.max(0.3, dx); return P.arc ? dx / clamp(dx / P.speed, ARC_T[0], ARC_T[1]) : P.speed; };
const MELEE_KINDS = new Set(['light', 'heavy', 'run', 'roll', 'plunge', 'counter', 'charge', 'melee']);

const _m = new THREE.Matrix4(), _ml = new THREE.Matrix4(), _q = new THREE.Quaternion(), _eu = new THREE.Euler();
const _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color(), _v = new THREE.Vector3(), _w = new THREE.Vector3();
const _des = new THREE.Vector3(), _sep = new THREE.Vector3();
const ROOT_M = new THREE.Matrix4();
const W = Array.from({ length: 10 }, () => new THREE.Matrix4());

const rnd = Math.random;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOut = (k) => 1 - (1 - k) * (1 - k);
const easeInOut = (k) => (k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k));
// Math.hypot allocates and is ~2x slower in V8; these run per entity per frame.
const hyp = (a, b) => Math.sqrt(a * a + b * b);
const hyp3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
/** _schedule order: aggro first, then nearest (hoisted so the sort allocates no closure per frame). */
const byWake = (a, b) => (a.aggro ? 0 : 1000) + a.dist - ((b.aggro ? 0 : 1000) + b.dist);
const NO_AFFIX = Object.freeze([]);
/** 접사 표식 색(가산 점 스프라이트용 RGB) */
const AFFIX_RGB = {};
for (const id in AFFIXES) { const c = new THREE.Color(AFFIXES[id].color); AFFIX_RGB[id] = [c.r, c.g, c.b]; }
const _tcs = [0, 0, 0, 0];
/** 변형 공격 첫 안내(한 줄). 처음 몇 번만 띄운다. */
const TRICK_HINT = {
  delay: '적이 구르기를 읽었다. 휘두름을 늦춘다. 섬광을 보고 구른다.',
  again: '적이 구르기 끝을 노려 한 번 더 휘두른다.',
  feint: '적이 튕겨내기를 읽었다. 속임 동작에는 섬광이 없다.',
  red: '붉은 결은 튕겨낼 수 없다. 구르거나 물러난다.',
};
const TRICK_RGB = [0.95, 0.9, 0.62];
const MARK_RGB = { call: [0.85, 0.81, 0.66], ambush: [0.66, 0.72, 0.52], reinforce: [0.66, 0.72, 0.52], peak: [0.9, 0.62, 0.42] };
const MARK_SFX = { ambush: 'scream', reinforce: 'thud', peak: 'roar' };

// ================================================================== geometry kit
class Kit {
  constructor(seed = 1) { this.list = []; this.rng = mulberry(seed); }
  _add(g, col, x, y, z, rx, ry, rz, sx = 1, sy = 1, sz = 1) {
    let geo = g;
    if (g.index) { geo = g.toNonIndexed(); g.dispose(); }
    if (geo.attributes.uv) geo.deleteAttribute('uv');
    _m.compose(_p.set(x, y, z), _q.setFromEuler(_eu.set(rx, ry, rz)), _s.set(sx, sy, sz));
    geo.applyMatrix4(_m);
    const n = geo.attributes.position.count;
    const arr = new Float32Array(n * 3);
    _c.set(col);
    for (let i = 0; i < n; i += 3) {
      const j = 0.92 + this.rng() * 0.14;
      for (let k = 0; k < 3 && i + k < n; k++) { const o = (i + k) * 3; arr[o] = _c.r * j; arr[o + 1] = _c.g * j; arr[o + 2] = _c.b * j; }
    }
    geo.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.list.push(geo);
    return this;
  }
  box(w, h, d, col, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return this._add(new THREE.BoxGeometry(w, h, d), col, x, y, z, rx, ry, rz); }
  cyl(rt, rb, h, seg, col, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return this._add(new THREE.CylinderGeometry(rt, rb, h, seg), col, x, y, z, rx, ry, rz); }
  cone(r, h, seg, col, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) { return this._add(new THREE.ConeGeometry(r, h, seg), col, x, y, z, rx, ry, rz); }
  ball(r, col, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, detail = 0) { return this._add(new THREE.IcosahedronGeometry(r, detail), col, x, y, z, 0, 0, 0, sx, sy, sz); }
  build() {
    const g = mergeGeometries(this.list, false);
    for (const x of this.list) x.dispose();
    this.list = [];
    g.computeBoundingSphere();
    return g;
  }
}

// ================================================================== models (+z 정면, 원점은 발밑)
// part: {name, parent, pivot:[x,y,z], geo}. idx: 이름 → 인덱스. tip: 무기 끝(흰 섬광 위치).
function model(parts, extra = {}) {
  const idx = {};
  parts.forEach((p, i) => { idx[p.name] = i; });
  for (const p of parts) p.parentIdx = p.parent ? idx[p.parent] : -1;
  return { parts, idx, ...extra };
}
const P = (name, parent, pivot, geo) => ({ name, parent, pivot, geo });

function buildChaff() {
  const straw = '#b5a56c', dark = '#6a5c44', bone = '#ddd2ac', claw = '#3d352c';
  const torso = new Kit(11).box(0.3, 0.16, 0.2, dark, 0, 0.02, 0).box(0.36, 0.46, 0.22, straw, 0, 0.3, 0, 0.08)
    .box(0.06, 0.4, 0.05, bone, 0, 0.3, -0.12).box(0.38, 0.04, 0.24, dark, 0, 0.22, 0).box(0.38, 0.04, 0.24, dark, 0, 0.36, 0)
    .box(0.1, 0.12, 0.12, straw, 0, 0.56, 0.02).build();
  const head = new Kit(12).ball(0.14, bone, 0, 0.12, 0.02, 0.9, 1.05, 1).box(0.12, 0.05, 0.08, dark, 0, 0.03, 0.09)
    .box(0.04, 0.03, 0.02, '#141210', 0.05, 0.14, 0.13).box(0.04, 0.03, 0.02, '#141210', -0.05, 0.14, 0.13)
    .cone(0.05, 0.22, 4, '#94803f', 0.06, 0.26, -0.02, -0.4, 0, -0.5).cone(0.05, 0.25, 4, '#94803f', -0.05, 0.27, -0.04, -0.6, 0, 0.4).build();
  const arm = (s) => new Kit(13 + s).box(0.07, 0.34, 0.07, straw, 0, -0.17, 0).box(0.06, 0.32, 0.06, dark, 0, -0.48, 0.02)
    .cone(0.025, 0.12, 3, claw, 0.03, -0.69, 0.03, Math.PI).cone(0.025, 0.13, 3, claw, -0.02, -0.7, 0.03, Math.PI).cone(0.025, 0.11, 3, claw, 0, -0.68, -0.02, Math.PI).build();
  const leg = (s) => new Kit(17 + s).box(0.09, 0.32, 0.09, straw, 0, -0.16, 0).box(0.07, 0.32, 0.07, dark, 0, -0.46, 0).box(0.09, 0.05, 0.16, dark, 0, -0.61, 0.04).build();
  return model([
    P('torso', null, [0, 0.62, 0], torso),
    P('head', 'torso', [0, 0.58, 0.04], head),
    P('armL', 'torso', [0.21, 0.48, 0], arm(0)),
    P('armR', 'torso', [-0.21, 0.48, 0], arm(1)),
    P('legL', null, [0.1, 0.62, 0], leg(0)),
    P('legR', null, [-0.1, 0.62, 0], leg(1)),
  ], { tip: { part: 3, off: [0, -0.7, 0.03] }, kind: 'crawler', headDown: 0.25 });
}

function buildUnripe() {
  const skin = '#8fa85e', lump = '#6d8a4a', pale = '#d2d79a', mouth = '#3a1f1c';
  const body = new Kit(21).ball(0.5, skin, 0, 0, 0, 1, 0.72, 1.2, 1).ball(0.2, lump, 0.28, 0.16, -0.2).ball(0.18, pale, -0.25, 0.2, 0.1)
    .ball(0.15, lump, 0.05, 0.3, -0.35).ball(0.16, lump, -0.3, -0.05, -0.38).build();
  const head = new Kit(22).ball(0.3, skin, 0, 0.05, 0.1, 1, 0.9, 1, 1).box(0.05, 0.26, 0.04, mouth, 0, 0.03, 0.38).ball(0.1, pale, 0.14, 0.2, 0.18).build();
  const arm = (s) => new Kit(23 + s).box(0.13, 0.42, 0.13, skin, 0, -0.21, 0).box(0.11, 0.38, 0.11, lump, 0, -0.58, 0.03).ball(0.1, pale, 0, -0.8, 0.05, 1.2, 0.7, 1.4).build();
  return model([
    P('body', null, [0, 0.42, 0], body),
    P('head', 'body', [0, 0.12, 0.5], head),
    P('armL', 'body', [0.42, 0.06, 0.28], arm(0)),
    P('armR', 'body', [-0.42, 0.06, 0.28], arm(1)),
  ], { tip: { part: 3, off: [0, -0.82, 0.05] }, kind: 'blob' });
}

function buildShell() {
  const plate = '#d3cdbf', plate2 = '#bdb7aa', seam = '#8f8a80', panel = '#e9e4d8', iron = '#8894a3', rim = '#4f6680';
  const hips = new Kit(31).box(0.38, 0.22, 0.26, plate2, 0, 0, 0).box(0.42, 0.06, 0.3, seam, 0, -0.08, 0).build();
  const torso = new Kit(32).box(0.48, 0.32, 0.3, plate, 0, 0.18, 0).box(0.52, 0.24, 0.32, plate2, 0, 0.42, 0.01, 0.05)
    .box(0.5, 0.04, 0.33, seam, 0, 0.3, 0.01).box(0.18, 0.12, 0.34, plate, 0.18, 0.56, 0, 0, 0, -0.25).box(0.18, 0.12, 0.34, plate, -0.18, 0.56, 0, 0, 0, 0.25)
    .box(0.03, 0.1, 0.02, '#3a3632', 0.1, 0.5, 0.165).build();
  const head = new Kit(33).box(0.26, 0.3, 0.26, plate, 0, 0.15, 0).box(0.2, 0.16, 0.02, panel, 0, 0.17, 0.135).box(0.28, 0.05, 0.28, seam, 0, 0.31, 0).build();
  const armL = new Kit(34).box(0.13, 0.32, 0.13, plate2, 0, -0.16, 0).box(0.12, 0.3, 0.12, plate, 0, -0.45, 0)
    .box(0.5, 0.72, 0.06, '#8499b0', 0.03, -0.42, 0.16).box(0.54, 0.04, 0.07, rim, 0.03, -0.06, 0.16).box(0.54, 0.04, 0.07, rim, 0.03, -0.78, 0.16).box(0.05, 0.6, 0.07, seam, 0.03, -0.42, 0.2).build();
  const armR = new Kit(35).box(0.13, 0.32, 0.13, plate2, 0, -0.16, 0).box(0.12, 0.3, 0.12, plate, 0, -0.45, 0)
    .box(0.05, 0.12, 0.05, '#3d3a36', 0, -0.62, 0).box(0.16, 0.03, 0.05, iron, 0, -0.68, 0).box(0.07, 0.72, 0.022, iron, 0, -1.04, 0).cone(0.035, 0.12, 4, iron, 0, -1.46, 0, Math.PI).build();
  const leg = (s) => new Kit(36 + s).box(0.15, 0.46, 0.17, plate2, 0, -0.23, 0).box(0.13, 0.44, 0.15, plate, 0, -0.68, 0).box(0.15, 0.06, 0.24, seam, 0, -0.92, 0.04).build();
  return model([
    P('hips', null, [0, 0.95, 0], hips),
    P('torso', 'hips', [0, 0.1, 0], torso),
    P('head', 'torso', [0, 0.62, 0], head),
    P('armL', 'torso', [0.31, 0.52, 0], armL),
    P('armR', 'torso', [-0.31, 0.52, 0], armR),
    P('legL', 'hips', [0.12, -0.02, 0], leg(0)),
    P('legR', 'hips', [-0.12, -0.02, 0], leg(1)),
  ], { tip: { part: 4, off: [0, -1.5, 0] }, tag: { part: 1, off: [0.12, 0.4, 0.168] }, kind: 'humanoid', headDown: 0.08 });
}

function buildCrab() {
  const shell = '#8f6a5a', salt = '#ebe6d6', front = '#c9b9a2', leg = '#70584c', claw = '#c0654a';
  const body = new Kit(41).ball(0.7, shell, 0, 0, 0, 1.15, 0.42, 0.85, 1).box(0.9, 0.36, 0.12, front, 0, 0.02, 0.55, -0.2).box(0.95, 0.06, 0.14, salt, 0, 0.2, 0.55)
    .box(0.18, 0.06, 0.2, salt, 0.2, 0.3, -0.1).box(0.22, 0.05, 0.16, salt, -0.25, 0.28, 0.12).box(0.14, 0.05, 0.14, salt, 0.05, 0.31, 0.25)
    .box(0.04, 0.12, 0.04, '#1e1c1a', 0.12, 0.25, 0.5).box(0.04, 0.12, 0.04, '#1e1c1a', -0.12, 0.25, 0.5).build();
  const legs = (s) => {
    const k = new Kit(42 + s); const sx = s ? -1 : 1;
    for (let i = 0; i < 3; i++) { const z = -0.3 + i * 0.28; k.box(0.42, 0.06, 0.06, leg, sx * 0.2, 0, z, 0, 0, sx * -0.35).box(0.06, 0.38, 0.06, leg, sx * 0.42, -0.2, z, 0, 0, sx * 0.25); }
    return k.build();
  };
  const clawG = (s) => { const sx = s ? -1 : 1; return new Kit(44 + s).box(0.12, 0.12, 0.36, claw, 0, 0, 0.18).box(0.2, 0.16, 0.24, claw, sx * 0.02, 0, 0.44).box(0.07, 0.08, 0.26, front, sx * 0.07, 0.04, 0.68).box(0.06, 0.07, 0.22, shell, sx * -0.05, -0.03, 0.64).build(); };
  return model([
    P('body', null, [0, 0.45, 0], body),
    P('legsL', 'body', [0.55, -0.08, 0], legs(0)),
    P('legsR', 'body', [-0.55, -0.08, 0], legs(1)),
    P('clawL', 'body', [0.42, -0.02, 0.42], clawG(0)),
    P('clawR', 'body', [-0.42, -0.02, 0.42], clawG(1)),
  ], { tip: { part: 4, off: [0, 0, 0.8] }, kind: 'crab' });
}

function buildDeer() {
  const hide = '#8f7556', bone = '#e6dab9', wet = '#51443a', antler = '#d6cba8', legC = '#77644e';
  const body = new Kit(51).box(0.46, 0.5, 1.2, hide, 0, 0, 0).box(0.48, 0.06, 0.06, bone, 0, 0.06, 0.2).box(0.48, 0.06, 0.06, bone, 0, 0.06, 0.0).box(0.48, 0.06, 0.06, bone, 0, 0.06, -0.2)
    .box(0.3, 0.2, 0.4, wet, 0.12, -0.12, -0.3).box(0.12, 0.08, 0.3, bone, 0, 0.27, -0.1).build();
  const head = new Kit(52).box(0.2, 0.2, 0.5, hide, 0, 0.2, 0.2, -0.75).box(0.22, 0.24, 0.42, hide, 0, 0.42, 0.52).box(0.14, 0.12, 0.16, wet, 0, 0.36, 0.78)
    .box(0.05, 0.05, 0.02, '#141210', 0.11, 0.48, 0.6).box(0.05, 0.05, 0.02, '#141210', -0.11, 0.48, 0.6);
  for (const s of [1, -1]) {
    head.box(0.04, 0.4, 0.04, antler, s * 0.1, 0.72, 0.42, -0.2, 0, s * -0.35).box(0.04, 0.26, 0.04, antler, s * 0.22, 0.88, 0.5, 0.4, 0, s * -0.7)
      .box(0.04, 0.24, 0.04, antler, s * 0.18, 0.95, 0.32, -0.6, 0, s * -0.2).box(0.03, 0.2, 0.03, antler, s * 0.3, 0.98, 0.62, 0.7, 0, s * -0.9);
  }
  const legG = (s) => new Kit(53 + s).box(0.11, 0.45, 0.12, legC, 0, -0.22, 0).box(0.08, 0.42, 0.08, wet, 0, -0.62, 0.02).box(0.09, 0.06, 0.1, '#1e1b18', 0, -0.84, 0.03).build();
  return model([
    P('body', null, [0, 1.0, 0], body),
    P('head', 'body', [0, 0.12, 0.52], head.build()),
    P('legFL', 'body', [0.16, -0.2, 0.46], legG(0)),
    P('legFR', 'body', [-0.16, -0.2, 0.46], legG(1)),
    P('legBL', 'body', [0.16, -0.2, -0.46], legG(2)),
    P('legBR', 'body', [-0.16, -0.2, -0.46], legG(3)),
  ], { tip: { part: 1, off: [0, 0.9, 0.5] }, kind: 'quad' });
}

function buildMole() {
  const rust = '#b59c7e', patch = '#d9c5a2', belly = '#7b5b45', clawC = '#f0e8d4';
  const body = new Kit(61).ball(0.45, rust, 0, 0, 0, 1, 0.8, 1.4, 1).ball(0.2, patch, 0.2, 0.2, -0.2).ball(0.18, patch, -0.15, 0.25, 0.15).ball(0.3, belly, 0, -0.2, 0, 1, 0.5, 1.2).build();
  const head = new Kit(62).cone(0.22, 0.45, 6, '#c4a88a', 0, 0, 0.18, Math.PI / 2).ball(0.06, '#2a1f1a', 0, 0, 0.42).build();
  const claw = (s) => { const sx = s ? -1 : 1; return new Kit(63 + s).box(0.26, 0.08, 0.3, belly, sx * 0.08, -0.04, 0.08).cone(0.03, 0.14, 3, clawC, sx * 0.14, -0.05, 0.27, Math.PI / 2).cone(0.03, 0.15, 3, clawC, sx * 0.05, -0.05, 0.28, Math.PI / 2).cone(0.03, 0.13, 3, clawC, sx * -0.04, -0.05, 0.27, Math.PI / 2).build(); };
  return model([
    P('body', null, [0, 0.45, 0], body),
    P('head', 'body', [0, 0.04, 0.55], head),
    P('clawL', 'body', [0.36, -0.18, 0.34], claw(0)),
    P('clawR', 'body', [-0.36, -0.18, 0.34], claw(1)),
  ], { tip: { part: 3, off: [-0.05, -0.05, 0.36] }, kind: 'mole' });
}

function buildPilgrim(alt = false) {
  const robe = alt ? '#70598e' : '#8d7c56', robe2 = alt ? '#574670' : '#706347', hood = alt ? '#403456' : '#5c4d38', cloth = '#f0e9d4', skin = '#b3a48c', metal = '#c0a955', wood = '#6a5a46';
  const body = new Kit(alt ? 79 : 71).cone(0.44, 1.45, 7, robe, 0, 0.72, 0).box(0.36, 0.48, 0.26, robe2, 0, 1.56, 0)
    .box(0.16, 0.18, 0.04, robe2, 0.2, 0.08, 0.3, 0.2).box(0.14, 0.22, 0.04, robe2, -0.25, 0.1, 0.26, 0.3, 0.4).box(0.12, 0.16, 0.04, robe2, 0.05, 0.08, -0.4, -0.2)
    .box(0.4, 0.05, 0.3, '#a8965c', 0, 1.3, 0).build();
  const head = new Kit(72).cone(0.21, 0.42, 6, hood, 0, 0.14, -0.02).ball(0.13, skin, 0, 0.05, 0.05, 0.9, 1, 0.9).box(0.24, 0.07, 0.04, cloth, 0, 0.08, 0.15).box(0.06, 0.18, 0.02, cloth, 0.05, -0.02, 0.15, 0, 0, 0.2);
  if (alt) head.box(0.2, 0.06, 0.03, '#141210', 0, -0.02, -0.15);
  const armL = new Kit(73).box(0.13, 0.62, 0.13, robe2, 0, -0.3, 0).box(0.08, 0.1, 0.08, skin, 0, -0.65, 0).build();
  const armR = new Kit(74).box(0.13, 0.62, 0.13, robe2, 0, -0.3, 0).box(0.08, 0.1, 0.08, skin, 0, -0.65, 0).cyl(0.025, 0.03, 2.1, 5, wood, 0, -0.55, 0.06)
    .cone(0.07, 0.12, 6, metal, 0, 0.55, 0.06).box(0.02, 0.06, 0.02, metal, 0, 0.47, 0.06).build();
  return model([
    P('torso', null, [0, 0, 0], body),
    P('head', 'torso', [0, 1.82, 0.02], head.build()),
    P('armL', 'torso', [0.24, 1.72, 0], armL),
    P('armR', 'torso', [-0.24, 1.72, 0], armR),
  ], { tip: { part: 3, off: [0, 0.5, 0.06] }, kind: 'robed', headDown: alt ? 0 : 0.21, headYaw: alt ? Math.PI : 0 });
}

function buildWolf() {
  const fur = '#9da0a6', ridge = '#5f646d', face = '#abaeb4', eye = '#f4ebb0', legC = '#7e8188';
  const body = new Kit(81).box(0.34, 0.36, 0.95, fur, 0, 0, 0).box(0.2, 0.12, 0.7, ridge, 0, 0.2, -0.02).box(0.38, 0.3, 0.3, fur, 0, 0.04, 0.3).build();
  const head = new Kit(82).box(0.24, 0.24, 0.28, face, 0, 0.02, 0.12).box(0.14, 0.13, 0.24, face, 0, -0.04, 0.34).box(0.08, 0.05, 0.05, '#1e1c1a', 0, -0.02, 0.47)
    .cone(0.05, 0.12, 3, ridge, 0.08, 0.18, 0.06).cone(0.05, 0.12, 3, ridge, -0.08, 0.18, 0.06)
    .box(0.05, 0.035, 0.02, eye, 0.07, 0.06, 0.265).box(0.05, 0.035, 0.02, eye, -0.07, 0.06, 0.265).build();
  const legG = (s) => new Kit(83 + s).box(0.09, 0.3, 0.1, legC, 0, -0.15, 0).box(0.07, 0.28, 0.07, ridge, 0, -0.42, 0.02).build();
  const tail = new Kit(88).box(0.08, 0.08, 0.45, ridge, 0, 0, -0.22).build();
  return model([
    P('body', null, [0, 0.62, 0], body),
    P('head', 'body', [0, 0.12, 0.48], head),
    P('legFL', 'body', [0.12, -0.14, 0.36], legG(0)),
    P('legFR', 'body', [-0.12, -0.14, 0.36], legG(1)),
    P('legBL', 'body', [0.12, -0.14, -0.36], legG(2)),
    P('legBR', 'body', [-0.12, -0.14, -0.36], legG(3)),
    P('tail', 'body', [0, 0.1, -0.48], tail),
  ], { tip: { part: 1, off: [0, -0.04, 0.46] }, kind: 'quad' });
}

function buildSeedbug() {
  const body = new Kit(91).ball(0.15, '#737038', 0, 0, 0, 1, 0.62, 1.3, 1).box(0.02, 0.05, 0.36, '#ddd38a', 0, 0.08, 0).ball(0.06, '#4c4636', 0, 0, 0.18).build();
  const legs = new Kit(92);
  for (const s of [1, -1]) for (let i = 0; i < 3; i++) legs.box(0.16, 0.02, 0.02, '#4c4636', s * 0.12, -0.04, -0.08 + i * 0.08, 0, 0, s * -0.4);
  return model([
    P('body', null, [0, 0.12, 0], body),
    P('legs', 'body', [0, 0, 0], legs.build()),
  ], { tip: { part: 0, off: [0, 0, 0.22] }, kind: 'bug' });
}

function buildReaper() {
  const cloak = '#4d5562', straw = '#ad9a5a', torsoC = '#5e5c62', cage = '#8d815c', inner = '#141210', panel = '#e9e4d8', arm = '#45424a', pole = '#6c5c46', iron = '#b0b6be';
  const body = new Kit(101).cone(0.58, 1.6, 8, cloak, 0, -0.3, 0).box(0.52, 0.62, 0.32, torsoC, 0, 0.62, 0).box(0.7, 0.1, 0.36, straw, 0, 0.92, 0)
    .box(0.12, 0.3, 0.04, straw, 0.25, 0.75, 0.17, 0.1).box(0.1, 0.34, 0.04, straw, -0.2, 0.72, 0.17, -0.1).box(0.1, 0.28, 0.04, straw, 0.0, 0.7, -0.18)
    .box(0.18, 0.2, 0.05, cloak, 0.3, -1.05, 0.3, 0.3).box(0.2, 0.22, 0.05, cloak, -0.32, -1.04, 0.2, 0.2, 0.5).build();
  const head = new Kit(102).ball(0.24, cage, 0, 0.18, 0, 1, 1.15, 1, 0).ball(0.18, inner, 0, 0.18, 0).box(0.17, 0.22, 0.02, panel, 0, 0.16, 0.21)
    .box(0.5, 0.04, 0.04, straw, 0, 0.4, 0, 0, 0, 0.15).build();
  const armL = new Kit(103).box(0.1, 0.82, 0.1, arm, 0, -0.41, 0).box(0.03, 0.18, 0.03, '#38342f', 0, -0.9, 0).box(0.2, 0.26, 0.2, '#38342f', 0, -1.1, 0).box(0.13, 0.17, 0.13, '#ecd89a', 0, -1.1, 0).build();
  const armR = new Kit(104).box(0.1, 0.82, 0.1, arm, 0, -0.41, 0).box(0.06, 1.7, 0.06, pole, 0, -0.75, 0.08)
    .box(0.06, 0.08, 0.4, iron, 0, -1.58, 0.3).box(0.05, 0.08, 0.3, iron, 0, -1.48, 0.58, -0.5).box(0.04, 0.07, 0.22, iron, 0, -1.3, 0.72, -1.0).build();
  const leg = (s) => new Kit(105 + s).box(0.12, 1.2, 0.12, '#3d3b40', 0, -0.6, 0).build();
  return model([
    P('torso', null, [0, 1.25, 0], body),
    P('head', 'torso', [0, 1.0, 0.04], head),
    P('armL', 'torso', [0.36, 0.86, 0], armL),
    P('armR', 'torso', [-0.36, 0.86, 0], armR),
    P('legL', null, [0.14, 1.25, 0], leg(0)),
    P('legR', null, [-0.14, 1.25, 0], leg(1)),
  ], { tip: { part: 3, off: [0, -1.32, 0.78] }, lantern: { part: 2, off: [0, -1.1, 0] }, kind: 'humanoid', headDown: 0.3, cloak: true });
}

function buildHunter() {
  const denim = '#50617f', jacket = '#6e7558', jacket2 = '#818869', skin = '#cbab8d', cap = '#40435a', band = '#a074d8', pipe = '#aaa59c', wire = '#d8d8d4';
  const hips = new Kit(111).box(0.32, 0.2, 0.2, denim, 0, 0, 0).build();
  const torso = new Kit(112).box(0.44, 0.24, 0.28, jacket, 0, 0.14, 0).box(0.46, 0.24, 0.3, jacket2, 0, 0.36, 0).box(0.47, 0.04, 0.31, jacket, 0, 0.25, 0)
    .box(0.2, 0.1, 0.3, jacket, 0, 0.5, 0).box(0.01, 0.3, 0.01, wire, 0.08, 0.38, 0.155).build();
  const head = new Kit(113).ball(0.13, skin, 0, 0.12, 0, 0.95, 1.1, 1).box(0.28, 0.07, 0.3, cap, 0, 0.22, 0.03).box(0.2, 0.025, 0.12, cap, 0, 0.19, 0.2)
    .box(0.03, 0.03, 0.03, wire, 0.12, 0.1, 0).build();
  const armL = new Kit(114).box(0.14, 0.3, 0.14, jacket2, 0, -0.15, 0).box(0.15, 0.08, 0.15, band, 0, -0.08, 0).box(0.12, 0.28, 0.12, jacket, 0, -0.42, 0).box(0.08, 0.09, 0.08, skin, 0, -0.6, 0).build();
  const armR = new Kit(115).box(0.14, 0.3, 0.14, jacket2, 0, -0.15, 0).box(0.12, 0.28, 0.12, jacket, 0, -0.42, 0).box(0.08, 0.09, 0.08, skin, 0, -0.6, 0)
    .cyl(0.032, 0.032, 1.15, 6, pipe, 0, -0.62, 0.42, Math.PI / 2 - 0.25).build();
  const leg = (s) => new Kit(116 + s).box(0.14, 0.44, 0.16, denim, 0, -0.22, 0).box(0.12, 0.42, 0.13, denim, 0, -0.64, 0).box(0.13, 0.07, 0.24, '#33343a', 0, -0.88, 0.04).build();
  return model([
    P('hips', null, [0, 0.92, 0], hips),
    P('torso', 'hips', [0, 0.1, 0], torso),
    P('head', 'torso', [0, 0.56, 0], head),
    P('armL', 'torso', [0.28, 0.46, 0], armL),
    P('armR', 'torso', [-0.28, 0.46, 0], armR),
    P('legL', 'hips', [0.1, -0.02, 0], leg(0)),
    P('legR', 'hips', [-0.1, -0.02, 0], leg(1)),
  ], { tip: { part: 4, off: [0, -0.48, 0.97] }, tag: { part: 1, off: [-0.13, 0.38, 0.158] }, kind: 'humanoid', headDown: 0.05 });
}

const MODEL_BUILDERS = { chaff: buildChaff, unripe: buildUnripe, shell: buildShell, crab: buildCrab, deer: buildDeer, mole: buildMole, pilgrim: () => buildPilgrim(false), backwalker: () => buildPilgrim(true), wolf: buildWolf, seedbug: buildSeedbug, reaper: buildReaper, hunter: buildHunter };

// ================================================================== shared material (적 텔레그래프: 붉은 결, 흰 섬광, 재 분해, 피격)
const U_TIME = { value: 0 };
function makeFxMaterial() {
  const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uFxTime = U_TIME;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec4 aFx;\nvarying vec4 vFx;\nvarying vec3 vFxP;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFx = aFx;\nvFxP = position;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uFxTime;
varying vec4 vFx;
varying vec3 vFxP;
float fxHash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }`)
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
float fxBurn = step(1.5, vFx.z);
float fxDis = vFx.z - 2.0 * fxBurn;
float fxN = fxHash(floor(vFxP * 11.0) + 0.37);
if (fxDis > 0.0 && fxN < fxDis) discard;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
{
  float g = fxHash(floor(vFxP * 18.0) + floor(uFxTime * 12.0));
  float redK = vFx.x * (0.35 + 0.65 * step(0.45, g));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.45, 0.06, 0.04), redK * 0.6);
  totalEmissiveRadiance += vec3(0.70, 0.15, 0.12) * redK * 0.55;
  totalEmissiveRadiance += vec3(0.91, 0.93, 0.97) * vFx.y * 1.4;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.80, 0.78, 0.74), (vFx.w - 2.0 * step(1.5, vFx.w)) * 0.45);
  float edge = fxDis > 0.0 ? smoothstep(fxDis + 0.14, fxDis, fxN) : 0.0;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.38, 0.35), edge);
  totalEmissiveRadiance += vec3(1.0, 0.48, 0.16) * edge * fxBurn * 1.2;
}`);
  };
  mat.customProgramCacheKey = () => 'enemyFx2';
  // 인물 보조광·테두리(world/restore.js). 정예는 aFx.w에 2를 더해 보내고, 테두리가 호박색으로 바뀐다.
  return patchCharacter(mat, { eliteExpr: 'step(1.5, vFx.w)' });
}

function makeTagAtlas() {
  if (!HAS_DOM) return null;
  const cv = document.createElement('canvas');
  cv.width = 128; cv.height = 512; // 16줄 × 32px
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 2;
  const atlas = { cv, ctx: cv.getContext('2d'), tex, rows: 16, used: new Map(), next: 0, fixed: 13 };
  atlas.draw = (row, text, kind) => {
    const c = atlas.ctx, y = (atlas.rows - 1 - row) * 32;
    c.clearRect(0, y, 128, 32);
    c.fillStyle = kind === 'gang' ? '#3d3846' : '#d9d4c6'; c.fillRect(1, y + 1, 126, 30);
    c.fillStyle = kind === 'gang' ? '#8d7fa6' : '#7d776b'; c.fillRect(1, y + 1, 126, 6);
    c.fillStyle = kind === 'gang' ? '#cfc8d8' : '#2a2622';
    c.font = 'bold 17px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.fillText(text, 64, y + 19, 118);
    tex.needsUpdate = true;
  };
  atlas.row = (text, kind = 'name') => {
    const key = kind + ':' + text;
    if (atlas.used.has(key)) return atlas.used.get(key);
    const row = atlas.next < atlas.rows ? atlas.next : atlas.fixed + ((atlas.next - atlas.rows) % (atlas.rows - atlas.fixed)); atlas.next++;
    for (const [k, r] of atlas.used) if (r === row) atlas.used.delete(k);
    atlas.used.set(key, row);
    atlas.draw(row, text, kind);
    return row;
  };
  return atlas;
}

function starTexture(soft) {
  if (!HAS_DOM) return null;
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const c = cv.getContext('2d');
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(soft ? 0.5 : 0.18, 'rgba(255,255,255,0.35)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  if (!soft) { c.fillStyle = 'rgba(255,255,255,0.9)'; c.fillRect(30, 4, 4, 56); c.fillRect(4, 30, 56, 4); }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ================================================================== Enemy entity
let NEXT_ID = 1;
class Enemy {
  constructor() {
    this.id = 'e' + (NEXT_ID++);
    this.uid = NEXT_ID;
    this.pos = new THREE.Vector3(); this.vel = new THREE.Vector3(); this.home = new THREE.Vector3();
    this.lastSeen = new THREE.Vector3(); this.atkOrigin = new THREE.Vector3(); this.goal = new THREE.Vector3();
    this.tipPos = new THREE.Vector3(); this.lanternPos = new THREE.Vector3();
    this.cooldowns = {};
    this.fx = { red: 0, flash: 0, dis: 0, hit: 0, burn: false };
    this.J = [];
    this.isBoss = false;
    this.alive = false;
    this.inUse = false;
  }
  get forwardX() { return Math.sin(this.yaw); }
  get forwardZ() { return Math.cos(this.yaw); }
  // 이야기 연출용(순례자 구간 등): 잠든 적을 깨우고, 소리 난 곳으로 경계시킨다.
  wake() { SYS?.wake?.(this); }
  alert(pos) { SYS?.alert?.(this, pos); }
  stun(sec = 2) { SYS?.stun?.(this, sec); }
}
let SYS = null;

// ================================================================== system
export const enemiesSystem = {
  name: 'enemies',
  ENEMIES,

  init(game) {
    this.game = game;
    SYS = this;
    this.ents = [];         // 사용 중인 일반 적(시체 포함)
    this.freeEnts = [];
    this.bosses = [];
    this.sites = [];
    this.siteById = new Map();
    this.tokens = new AttackTokens(AI.tokens);
    this.corpses = [];
    this.burnPrompt = true;
    this.spawning = true;
    this.grabber = null;
    this.seen = {};
    this._hitList = [];
    this._awake = [];
    this._siteT = 0;
    this.frame = 0;
    // 무리 전술 · 습관 대응(docs/FUN_AI.md)
    this.rng = rnd; // 전술 판정용 난수(검사에서 바꿔 끼운다)
    this.time = 0; this.aggroCount = 0; this.threat = 0; this._aggroN = 0;
    this._aggr = 1; this._diff = 0; this._roleT = 0; this._fightT = 0; this._calmT = 99;
    this.habit = { dodge: 0, parry: 0, block: 0, style: null };
    this._punishCd = 0; this._trickCd = 0; this._whiff = null; this._parryFrame = -1; this._moraleAt = -99;
    this._caller = null; this._called = false;
    this._gapT = 0;                 // 연출가가 정한 공격 사이 틈(이 동안 새 공격권을 내주지 않는다)
    this._trickT = 0; this._trickStyle = null; // 습관 대응 간격 시계
    this.trickSeen = {};            // 변형별로 안내를 띄운 횟수
    this.marks = [0, 1, 2].map(() => ({ t: 0, dur: 0, x: 0, y: 0, z: 0, rgb: MARK_RGB.call, type: null, n: 0, kind: null }));
    this._markEnt = { pos: new THREE.Vector3(), kind: null };
    // 투사체(자유 탐험): 규칙과 피해는 여기, 비행과 그리기는 projectiles.js
    this._open = false; this.pull = null;
    this._groundFn = (x, z) => game.physics?.groundAt?.(x, z, (game.player?.pos.y ?? 0) + 4, 0.5).y ?? terrainHeight(x, z);
    this._shotCb = { hit: (it) => this._shotHit(it), wall: (it) => this._shotWall(it), owner: (it, e) => this._shotBack(it, e), flash: (it) => this._snd('tellFlash', it, 0.8) };
    this._pendingSave = null;
    this._nightAnnounced = -1;
    this._bloodAnnounced = -1;
    this.ready = false;
    this._buildRigs(game);
    this._buildUI(game);
    this._burnPos = new THREE.Vector3(0, -9999, 0);
    if (game.addInteractable) {
      this._burnIt = game.addInteractable({
        pos: () => this._burnPos, radius: 2.0, priority: -0.2, low: true, // 상자·제단·게시판·쉼터·사람이 손 닿는 곳에 있으면 그쪽이 먼저다
        label: () => this._burnLabel(),
        // 자유 탐험: 태울 불(불씨 단지, 또는 켜 둔 등불의 기름)이 있을 때만 뜬다. 처음 하는 사람에게 할 수 없는 일을 적마다 권하지 않는다
        enabled: () => this.burnPrompt && !!this._burnTarget && !game.player?.lockReason && (!isOpen(game) || !!this._canBurn()),
        onInteract: () => this._interactBurn(),
      });
    }
    const ev = game.events;
    ev.on('rest', () => this.respawnAll());
    ev.on('player:revive', () => this.respawnAll());
    ev.on('player:death', () => { this._releaseGrab(false); this.tokens.clear(); for (const e of this.ents) if (e.alive && e.aggro) this._toReturn(e); });
    ev.on('player:execute', (p) => this._onExecute(p?.target));
    ev.on('interior', () => this.despawnAll());
    // 소리 단서: 큰 소음(연출 'player:noise' level 60+)은 잠든 적도 깨우고, 까마귀가 흩어지면 근처 적이 그쪽을 본다.
    ev.on('player:noise', (n) => this._onNoise(n?.pos || this.game.player?.pos, +n?.level || 0, false));
    ev.on('creature:scatter', (c) => this._onNoise(c?.pos, c?.loud ? 30 : 18, true));
    ev.on('player:dodge', () => this._onHabit('dodge', 1));
    ev.on('combat:justdodge', () => this._onHabit('dodge', 0.5));
    const onParry = () => { if (this._parryFrame === this.frame) return; this._parryFrame = this.frame; this._onHabit('parry', 1); };
    ev.on('player:parry', onParry);
    ev.on('combat:parry', onParry);
    ev.on('combat:perfectparry', () => this._onHabit('parry', 0.5));
    ev.on('player:block', () => this._onHabit('block', 1));
    ev.on('player:flask', () => this._punish('flask'));
    // 맞은 직후의 틈: 연출가가 길이를 정한다(몰린 플레이어일수록 길다)
    ev.on('player:hurt', (d) => { if (d && d.dmg > 0) { const gp = this.game.sys?.director?.hitGap?.() || 0; if (gp > this._gapT) this._gapT = gp; } });
    // 증원 호출·매복·증원 알림: 소리 하나와 잠깐 서는 표식(HUD 한 줄은 hud 쪽이 같은 이벤트로 띄운다)
    ev.on('enemy:call', (d) => this._mark('call', d));
    ev.on('director:ambush', (d) => this._mark('ambush', d));
    ev.on('director:reinforce', (d) => this._mark(d?.why === 'peak' ? 'peak' : 'reinforce', d));
    ev.on('game:ready', () => this._ensureSites());
    ev.on('game:play', () => this._ensureSites());
  },

  // ---------------------------------------------------------------- build meshes
  _buildRigs(game) {
    this.mat = makeFxMaterial();
    this.rigs = {};
    for (const def of Object.values(ENEMIES)) {
      const M = MODEL_BUILDERS[def.model]();
      const pool = def.pool || 6;
      const meshes = [], fxAttrs = [];
      for (const part of M.parts) {
        const fx = new THREE.InstancedBufferAttribute(new Float32Array(pool * 4), 4);
        fx.setUsage(THREE.DynamicDrawUsage);
        part.geo.setAttribute('aFx', fx);
        const im = new THREE.InstancedMesh(part.geo, this.mat, pool);
        im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        im.count = 0; im.visible = false; im.frustumCulled = false;
        im.castShadow = def.id !== 'seedbug'; im.receiveShadow = false;
        im.name = `enemy.${def.id}.${part.name}`;
        game.scene?.add(im);
        meshes.push(im); fxAttrs.push(fx);
      }
      this.rigs[def.id] = { def, M, pool, meshes, fxAttrs, n: 0, live: 0 };
    }
    // 이름표
    this.atlas = makeTagAtlas();
    if (this.atlas) {
      const g = new THREE.PlaneGeometry(0.24, 0.07);
      this.tagAttr = new THREE.InstancedBufferAttribute(new Float32Array(16), 1);
      this.tagAttr.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('aTag', this.tagAttr);
      const tm = new THREE.MeshLambertMaterial({ map: this.atlas.tex, transparent: false });
      tm.onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTag;')
          .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv.y = (vMapUv.y + aTag) / 16.0;\n#endif');
      };
      tm.customProgramCacheKey = () => 'enemyTag1';
      this.tagMesh = new THREE.InstancedMesh(g, tm, 16);
      this.tagMesh.count = 0; this.tagMesh.visible = false; this.tagMesh.frustumCulled = false;
      game.scene?.add(this.tagMesh);
      for (let i = 0; i < TAG_NAMES.length; i++) this.atlas.row(TAG_NAMES[i], 'name');
      this.atlas.row(HUNTER_TAG, 'gang');
    }
    // 두더지 균열 · 흙 무더기
    const crack = new Kit(201);
    for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + 0.3; const l = 0.5 + (i % 3) * 0.25; crack.box(0.07, 0.03, l, '#1c1512', Math.sin(a) * l * 0.5, 0.02, Math.cos(a) * l * 0.5, 0, a, 0); }
    crack.ball(0.28, '#2a201a', 0, 0, 0, 1, 0.12, 1);
    const cg = crack.build();
    this.crackFx = new THREE.InstancedBufferAttribute(new Float32Array(4 * 4), 4); this.crackFx.setUsage(THREE.DynamicDrawUsage);
    cg.setAttribute('aFx', this.crackFx);
    this.crackMesh = new THREE.InstancedMesh(cg, this.mat, 4);
    this.crackMesh.count = 0; this.crackMesh.visible = false; this.crackMesh.frustumCulled = false;
    game.scene?.add(this.crackMesh);
    const mound = new Kit(202).ball(0.5, '#4a3d33', 0, 0, 0, 1, 0.35, 1.1).ball(0.18, '#3a2f27', 0.25, 0.08, 0.2).ball(0.15, '#5a4a3c', -0.2, 0.06, -0.25).build();
    this.moundFx = new THREE.InstancedBufferAttribute(new Float32Array(24 * 4), 4);
    mound.setAttribute('aFx', this.moundFx);
    this.moundMesh = new THREE.InstancedMesh(mound, this.mat, 24);
    this.moundMesh.count = 0; this.moundMesh.visible = false; this.moundMesh.frustumCulled = false; this.moundMesh.receiveShadow = true;
    game.scene?.add(this.moundMesh);
    // 흰 섬광(무기 끝)과 등불 빛: 가산 점 스프라이트
    const mkPoints = (n, size, soft) => {
      const g = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3), col = new Float32Array(n * 3);
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setDrawRange(0, 0);
      const m = new THREE.PointsMaterial({ size, map: starTexture(soft), vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, fog: true });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false; pts.visible = false; pts.renderOrder = 5;
      game.scene?.add(pts);
      return { pts, pos, col, g, n: 0, max: n };
    };
    this.glints = mkPoints(8, 0.85, false);
    this.glows = mkPoints(4, 1.6, true);
    // 정예 접사 표식(머리 위 점, 드로콜 1)과 정예 이름표(인스턴스 6, 드로콜 1)
    this.auras = mkPoints(32, 0.7, true);
    // 호출·매복·증원 표식(세로로 선 점 기둥, 드로콜 1)
    this.markPts = mkPoints(15, 1.0, true);
    // 투사체 · 사슬 고리 · 바닥 고리(인스턴스 24, 드로콜 1)
    this.shots = new ShotPool(game.scene, this.mat);
    this._buildEliteTags(game);
  },

  _buildEliteTags(game) {
    this.eTag = null;
    if (!HAS_DOM) return;
    const cv = document.createElement('canvas');
    cv.width = 512; cv.height = 512; // 8줄 × 64px
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    const g = new THREE.PlaneGeometry(2.8, 0.35);
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(6), 1);
    attr.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aTag', attr);
    const m = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, fog: false });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aTag;')
        .replace('#include <uv_vertex>', '#include <uv_vertex>\n#ifdef USE_MAP\nvMapUv.y = (vMapUv.y + aTag) / 8.0;\n#endif');
    };
    m.customProgramCacheKey = () => 'enemyEliteTag2';
    const mesh = new THREE.InstancedMesh(g, m, 6);
    mesh.count = 0; mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 6;
    mesh.name = 'enemy.eliteTag';
    game.scene?.add(mesh);
    this.eTag = { cv, ctx: cv.getContext('2d'), tex, mesh, attr, rows: new Map(), next: 0 };
  },
  /** 정예 이름표 줄(같은 글은 한 번만 그린다) */
  _eliteRow(text, color) {
    const T = this.eTag;
    if (!T) return -1;
    if (T.rows.has(text)) return T.rows.get(text);
    const row = T.next++ % 8;
    for (const [k, r] of T.rows) if (r === row) T.rows.delete(k);
    T.rows.set(text, row);
    // 밝은 글자 + 어두운 외곽선(멀리서도 읽힌다). 양 끝에 접사 색 띠.
    const c = T.ctx, y = (7 - row) * 64;
    c.clearRect(0, y, 512, 64);
    c.fillStyle = 'rgba(12,10,9,0.42)'; c.fillRect(0, y + 6, 512, 52);
    c.fillStyle = color; c.fillRect(0, y + 6, 10, 52); c.fillRect(502, y + 6, 10, 52);
    c.font = 'bold 38px sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.lineJoin = 'round'; c.lineWidth = 8; c.strokeStyle = 'rgba(8,6,5,0.95)';
    c.strokeText(text, 256, y + 34, 472);
    c.fillStyle = '#f7f2e6';
    c.fillText(text, 256, y + 34, 472);
    T.tex.needsUpdate = true;
    return row;
  },

  _buildUI(game) {
    if (!HAS_DOM) return;
    const host = game.ui?.root || document.body;
    const mash = document.createElement('div');
    mash.style.cssText = 'position:absolute;left:50%;bottom:26%;transform:translateX(-50%);display:none;flex-direction:column;align-items:center;gap:8px;pointer-events:none;z-index:6;font-size:calc(var(--fs,18px)*0.95);color:#e8e2d4;text-shadow:0 1px 3px #000;letter-spacing:0.02em;';
    mash.innerHTML = `<div class="en-grab-t"></div><div style="width:220px;height:6px;background:rgba(20,16,14,0.7);border:1px solid #6b625a"><div class="en-grab-b" style="height:100%;width:0;background:#cfc7b6"></div></div>`;
    mash.querySelector('.en-grab-t').textContent = UI_TEXT.grab;
    host.appendChild(mash);
    const blind = document.createElement('div');
    blind.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:5;background:#ece6d6;opacity:0;';
    host.appendChild(blind);
    this.ui = { mash, bar: mash.querySelector('.en-grab-b'), blind, blindT: 0 };
  },

  // ---------------------------------------------------------------- spawn sites
  _restSitesXZ() {
    const out = [];
    const rs = this.game.sys?.restSites?.sites;
    if (Array.isArray(rs) && rs.length) {
      for (const s of rs) {
        const x = s?.pos?.x ?? s?.x, z = s?.pos?.z ?? s?.z;
        if (Number.isFinite(x) && Number.isFinite(z)) out.push([x, z]);
      }
    }
    for (const r of REST_FALLBACK) out.push(r);
    return out;
  },

  _ensureSites() {
    if (this.sites.length) return;
    const game = this.game;
    const V = game.sys?.villages;
    const isBlocked = (x, z, pad) => {
      if (V?.isBlocked && V.blockers?.length) { try { if (V.isBlocked(x, z, pad)) return true; } catch (_) { /* ignore */ } }
      for (const v of VILLAGE_FALLBACK) if ((x - v.x) ** 2 + (z - v.z) ** 2 < v.r * v.r) return true;
      return false;
    };
    this.sites = buildSpawnSites(SPAWN_ZONES, {
      height: terrainHeight, slopeY: (x, z) => terrainNormal(x, z, 2).y, regionAt,
      isBlocked, rests: this._restSitesXZ(), exclude: SPAWN_EXCLUDE,
    });
    this.siteById.clear();
    for (const s of this.sites) {
      s.dead = false; s.alive = null; s.members = []; s.realized = false; s.gen = 0; s.killNight = -99; s.kind = null; s.n = 0;
      this.siteById.set(s.id, s);
    }
    if (this._pendingSave) { this._applySave(this._pendingSave); this._pendingSave = null; }
    this.ready = true;
  },

  _isNight() { return isNightHour(this.game.sky?.hours ?? 12); },
  _nightIdx() { return nightIndex(this.game.sky?.day ?? 1, this.game.sky?.hours ?? 12); },
  /** 핏빛 달: sky/weather가 알려 주면 그 값을, 없으면 §3.3 규칙으로 계산 */
  bloodMoon() {
    const g = this.game;
    if (!this._isNight()) return false;
    const v = g.sky?.bloodMoon ?? g.sys?.weather?.bloodMoon ?? (g.state?.flags ? g.state.flags.bloodMoon : undefined);
    if (typeof v === 'function') { try { return !!v.call(g.sky); } catch (_) { return false; } }
    if (v !== undefined) return !!v;
    return isBloodMoonNight(this._nightIdx(), g.state?.ledger?.clock || 0);
  },

  _manageSites() {
    const g = this.game, p = g.player;
    if (!p || !this.ready) return;
    const interior = !!g.physics?.interior;
    const night = this._isNight(), nIdx = this._nightIdx(), blood = this.bloodMoon(), open = isOpen(g);
    let elites = 0;
    for (const e of this.ents) if (e.alive && e.isElite) elites++;
    for (const s of this.sites) {
      const d = Math.hypot(p.pos.x - s.x, p.pos.z - s.z);
      const timeOk = !s.elite || (night && s.killNight < nIdx && (blood || !s.bloodOnly));
      // 지점은 한 번만 만들고 모드는 바뀔 수 있다: 자유 탐험 전용 지점은 여기서 막는다.
      const eligible = !(s.openOnly && !open) && !interior && this.spawning && !g.flag?.('enemies.off') && (s.elite ? timeOk && !g.flag?.('enemies.noElite') : !s.dead);
      if (!s.realized && eligible && d < AI.realizeDist) {
        if (s.elite && elites >= AI.maxElites) continue;
        this._realize(s, night);
        if (s.elite && s.realized) {
          elites++;
          if (this._nightAnnounced !== nIdx && g.mode === 'play') { this._nightAnnounced = nIdx; g.maleum?.stack?.(ELITE_NIGHT_LINES); }
          if (blood && this._bloodAnnounced !== nIdx && g.mode === 'play') { this._bloodAnnounced = nIdx; g.maleum?.stack?.(BLOOD_MOON_LINES); }
        }
      } else if (s.realized) {
        const anyAggro = s.members.some((e) => e.alive && e.aggro);
        if ((d > AI.unrealizeDist || interior) && !anyAggro) this._unrealize(s, false);
        else if (s.elite && !timeOk && !anyAggro) this._unrealize(s, true);
      }
    }
  },

  /** 지금 몸이 있는 적의 종류 수(시체 포함: 그려지는 것은 모두 드로콜을 쓴다). kind를 주면 그 종류가 있을 때 -1. */
  _kindsLive(kind) {
    let n = 0;
    for (const k in this.rigs) {
      let has = false;
      for (const e of this.ents) if (e.kind === k) { has = true; break; }
      if (has) { if (k === kind) return -1; n++; }
    }
    return n;
  },
  /** 이 종류를 하나 더 내보내도 한 화면의 종류 수 상한을 넘지 않는가(자유 탐험만. 이야기는 늘 true). */
  kindRoom(kind) { return !isOpen(this.game) || this._kindsLive(kind) < OPEN_MAX_KINDS; },

  _realize(s, night) {
    const g = this.game;
    if (s.elite && (s.alive ?? 1) <= 0) { s.alive = null; s.kind = null; s.dead = false; s.gen++; }
    const rng = mulberry(hashStr(s.id + ':' + s.gen));
    const open = isOpen(g), table = zoneTable(s, open);
    if (open && s.kind && !this.kindRoom(s.kind)) { if (s.alive !== s.n || s.eliteDead) return; s.kind = null; s.eliteGen = undefined; } // 손대지 않은 무리만 종류를 다시 고른다. 접사는 종류를 가리므로(affixAllowed) 다시 굴린다
    if (!s.kind) {
      let k = pickKind(table, night, rng);
      if (open && !this.kindRoom(k)) {
        // 종류가 꽉 찼다: 이미 나와 있는 종류 가운데 이 구역 표에서 가장 흔한 것. 없으면 자리가 날 때까지 기다린다.
        let bw = 0; k = null;
        for (const t of table) { const w = night ? t[2] : t[1]; if (w > bw && this.kindRoom(t[0])) { bw = w; k = t[0]; } }
        if (!k) return;
      }
      s.kind = k;
      s.n = groupSize(ENEMIES[k], night, rng);
      if (open) s.n = openGroupCap(k, s.region, s.n);
      s.alive = s.n;
    }
    const def = ENEMIES[s.kind];
    const n = s.alive ?? s.n;
    if (n <= 0) { s.dead = true; return; }
    s.members.length = 0;
    const gy = terrainHeight(s.x, s.z);
    const region = regionAt(s.x, s.z);
    // 정예: 무리의 첫째가 접사를 달고 나온다(지점·세대별로 한 번 굴려 고정)
    if (!s.elite && s.eliteGen !== s.gen) {
      s.eliteGen = s.gen; s.eliteAfx = null; s.eliteDead = false;
      const er = mulberry(hashStr(s.id + ':elite:' + s.gen));
      const chapter = chapterEq(g); // 이야기: 화 번호, 자유 탐험: 진행 단계에서 환산(systems/progress.js)
      const pE = eliteChance({ chapter, region: s.region ?? region, clock: g.state?.ledger?.clock || 0, night, blood: this.bloodMoon(), bonus: g.sys?.director?.eliteBonus?.() ?? 1 });
      if (s.kind !== 'seedbug' && er() < pE) s.eliteAfx = rollAffixes(def, affixCount({ chapter }, er), er, n < 2);
    }
    s.evicted = 0;
    const role = tableRole(table, s.kind);
    const eliteAfx = !s.elite && !s.eliteDead && s.eliteAfx?.length ? s.eliteAfx : null;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rng() * 0.8, r = n > 1 ? 1.5 + rng() * (def.pack ? 2.5 : 3.5) : 0;
      const x = s.x + Math.cos(a) * r, z = s.z + Math.sin(a) * r;
      const e = this.spawn(s.kind, x, z, {
        site: s, region: s.region ?? region, y: gy, yaw: rng() * TAU, leader: (def.pack || n >= 3 || !!eliteAfx) && i === 0,
        affixes: s.elite ? undefined : (i === 0 && eliteAfx ? eliteAfx : false),
        tagName: def.nameTag && s.kind === 'shell' ? TAG_NAMES[Math.floor(rng() * TAG_NAMES.length)] : undefined,
        silent: true, skirmish: role === 'skirmish',
      });
      if (e) s.members.push(e);
    }
    s.realized = s.members.length > 0;
  },

  _unrealize(s, retreat) {
    let alive = 0;
    const list = s.members.slice();
    for (const e of list) {
      if (!e.inUse || e.site !== s) continue;
      if (e.alive) {
        alive++;
        if (retreat) { this._fadeOut(e); } else this._free(e);
      }
    }
    // 풀 자리를 내주느라 밀려난 개체(evicted)는 죽은 것이 아니다: 다음 실체화 때 다시 나온다
    s.alive = alive + (s.evicted || 0);
    s.evicted = 0;
    s.members.length = 0;
    s.realized = false;
  },

  // ---------------------------------------------------------------- spawn / pool
  /**
   * 적 하나를 만든다. opts: {y, yaw, region, aggro, emerge, home:{x,z}, leash, passive, onTouch(e), tagName, noCorpse,
   *   persistent, scale, essence, levelMul(추가 레벨 배율), drop(낙하 높이), site, leader, packId, noBurrow, silent}
   */
  spawn(kind0, x, z, opts = {}) {
    const kind = resolveKind(kind0);
    const def = kind ? ENEMIES[kind] : null;
    if (!def || !Number.isFinite(x) || !Number.isFinite(z)) return null;
    opts = opts || {};
    const rig = this.rigs[kind];
    let used = 0;
    for (const e of this.ents) if (e.kind === kind) used++;
    // def.reserve: 풀의 끝자리 몇 개는 opts.reserved 스폰(탐험 장소의 숨은 우두머리)만 쓴다.
    const cap = rig.pool - (opts.reserved ? 0 : Math.min(rig.pool - 1, def.reserve | 0));
    if (used >= cap) {
      // 가장 오래된 시체를 먼저 비우고, 그래도 없으면 실패
      // (opts.keep: 지금 쓰러지는 중인 부모 — 분열체가 부모 자리를 가로채지 않게 남겨 둔다. 폭발을 기다리는 몸도 건드리지 않는다.)
      let old = null;
      for (const e of this.ents) if (e.kind === kind && !e.alive && e !== opts.keep && e.state !== 'volatile' && (!old || e.corpseT > old.corpseT)) old = e;
      // 교전용 스폰(어그로·증원·분열)은 보이지 않는 곳에서 잠든 스폰 지점 개체 하나를 밀어내고 자리를 얻는다.
      // 밀려난 개체는 죽은 것으로 치지 않는다(지점의 evicted로 세어 두었다가 다시 실체화한다).
      if (!old && (opts.aggro || opts.source || opts.split)) {
        for (const e of this.ents) if (e.kind === kind && e.alive && !e.aggro && e.site && !e.persistent && this._unseen(e) && (!old || e.dist > old.dist)) old = e;
        if (old) old.site.evicted = (old.site.evicted || 0) + 1;
      }
      if (old) this._free(old); else return null;
    }
    const e = this.freeEnts.pop() || new Enemy();
    const g = this.game;
    const clock = g.state?.ledger?.clock || 0;
    const region = opts.region ?? (g.physics?.interior ? 5 : regionAt(x, z));
    // 정예 접사: 지정(opts.affixes 배열) > 자동(밤 엘리트·opts.elite, 3화 이후). affixes:false 면 붙이지 않는다.
    let afx = Array.isArray(opts.affixes) ? opts.affixes.filter((id) => AFFIXES[id]) : null;
    if (!afx && opts.affixes !== false && !opts.boss && !opts.tutorial && !opts.split && (def.elite || opts.elite) && chapterEq(g) >= ELITE.minChapter) {
      const blood = this.bloodMoon();
      afx = rollAffixes(def, affixCount({ chapter: chapterEq(g), blood, defElite: !!def.elite }, rnd), rnd);
    }
    if (afx && !afx.length) afx = null;
    // 다음 회차: 체력·피해·붕괴 ×1.4^회차. 스폰 때 한 번 정해지므로 출혈·계약·아이템·동료 피해에도 똑같이 버틴다.
    const st = scaleStats(def, region, clock, (opts.levelMul || opts.hpMul || 1) * ((opts.elite || afx) && !def.elite ? ELITE.hpMul : 1), opts.tutorial ? 1 : cycleMul(g.state?.loot?.cycle), isOpen(g));
    e.id = 'e' + (NEXT_ID++); // 풀 재사용 시에도 새 id(전투 hitIds·기시감이 이전 개체와 섞이지 않게)
    e.inUse = true; e.def = def; e.kind = kind; e.rig = rig; e.M = rig.M;
    e.name = def.name; e.displayName = def.name;
    e.isElite = !!(def.elite || opts.elite || afx); e.isBoss = false; e.alive = true;
    // 전투(A2)가 읽는 표식: 종이 계열(마름) 파편, 금속 타격음, 세력
    e.maleum = !!def.maleum;
    e.faction = opts.faction ?? (def.maleum ? 'maleum' : null);
    e.armored = !!(def.armored || def.shield || def.frontShield || kind === 'shell' || kind === 'crab');
    e.shell = kind === 'shell' || kind === 'crab';
    // summoned: 진액 없이 불려 나온 것(보스 소환 등). split: 분열체. 둘 다 전리품 쪽에서 온전한 처치로 세지 않는다(enemy:dead에 실린다).
    e.source = opts.source || null; e.summoned = !!(opts.summoned || opts.essence === 0) && !opts.split; e.tutorial = !!opts.tutorial;
    e.standInFor = opts.boss ?? null; // 보스 대역(연출 fallback)일 때 그 보스 id
    e.dormant = !!(opts.dormant || opts.sleep);
    e.hpMax = st.hpMax; e.hp = e.hpMax; e.poiseMax = st.poiseMax; e.poise = 0; e.broken = false;
    e.dmgMul = st.dmgMul * (opts.tutorial ? 0.8 : 1); e.essence = opts.essence ?? st.essence; e.region = region;
    e.radius = def.radius; e.height = def.height;
    e.hitRadius = def.hit?.r ?? null; e.hitHeight = def.hit?.h ?? null; // 낙과의 무기가 닿는 판정(작은 적은 몸보다 크다). combat.fixed가 읽는다
    e.scale = opts.scale ?? (opts.leader ? 1.18 : 0.94 + rnd() * 0.12);
    if (afx && opts.scale === undefined) e.scale = Math.max(1, e.scale) * ELITE.scale;
    e.scale0 = e.scale;
    e.radius *= e.scale; e.height *= e.scale;
    let y = opts.y;
    if (y === undefined) y = terrainHeight(x, z);
    // drop:true + y → 그 높이에서 떨어진다(abyss 껍데기 낙하). drop:숫자 → 지면 위 그만큼에서.
    const dropFromY = opts.drop === true && opts.y !== undefined;
    let gr = g.physics?.groundAt ? g.physics.groundAt(x, z, dropFromY ? y : y + 1.5, 1.5).y : y;
    if (!(gr > -1000)) gr = dropFromY ? y - 16 : y;
    if (dropFromY && gr > y) gr = y;
    const sy = dropFromY ? Math.max(y, gr) : (typeof opts.drop === 'number' ? gr + opts.drop : opts.drop ? gr + 1 : gr);
    e.pos.set(x, sy, z);
    e.vel.set(0, 0, 0); e.vy = 0;
    const hx = opts.home?.x ?? opts.target?.x ?? x, hz = opts.home?.z ?? opts.target?.z ?? z;
    e.home.set(hx, gr, hz);
    e.lastSeen.copy(e.pos); e.goal.copy(e.pos);
    e.yaw = opts.yaw ?? rnd() * TAU;
    e.leash = opts.leash ?? def.leash;
    e.site = opts.site || null; e.packId = opts.packId ?? (opts.site ? opts.site.id : null);
    e.leader = !!opts.leader; e.role = null; e.roleT = 0; e.flankSide = 1;
    e.caller = false; e.callT = 0; e.wantIn = false; e.skirmish = !!opts.skirmish; e.fled = false; e.split = !!opts.split;
    e.trick = null; e.trickCd = 0; e.again = 0; e.feintWait = 0; e.feinted = false; e.rushT = 0; e.contactAt = 0;
    e.affixes = NO_AFFIX; e.moveMul = 1; e.cdMul = 1; e.noLightStagger = false; e.leech = 0; e.volatile = false; e.splits = false;
    e.shieldUp = false; e.command = false; e.cmdT = 0; e.eTagRow = -1;
    e.bond = false; e.bondMate = null; e.bondOf = null; e.bondT = 0; e.bondDone = false; e.plate = false; e.openT = 0; e.cueT2 = 0;
    e.passive = !!opts.passive; e.onTouch = opts.onTouch || null; e.touchT = 0;
    e.noCorpse = !!(opts.noCorpse || def.noCorpse);
    e.persistent = !!opts.persistent;
    e.attack = null; e.atkPhase = null; e.atkT = 0; e.atkK = 0; e.atkHit = false; e.atkCd = 0.6 + rnd(); e.mirror = false;
    for (const k in e.cooldowns) e.cooldowns[k] = 0;
    e.token = false; e.aggro = false; e.target = null; e.awareT = 99; e.alertT = 0;
    e.strafeR = AI.strafeMin + rnd() * (AI.strafeMax - AI.strafeMin); e.strafeSign = rnd() < 0.5 ? 1 : -1; e.strafeT = 1 + rnd() * 2;
    e.decideT = 0.3; e.senseT = rnd() * 0.2; e.cueT = 3 + rnd() * 6;
    e.lastHitT = 99; e.stunT = 0; e.brokenT = 0; e.executing = 0; e.flipped = false;
    e.shieldK = 0; e.shieldT = 0; e.iframe = 0; e.dodgeCd = 0; e.lastPlayerAtk = null;
    e.flasks = def.flasks || 0; e.age = 0; e.corpseT = 0; e.underT = 0; e.surfaceT = 0;
    // 고유 공격(숨은 우두머리): 자유 탐험에서 종류가 맞을 때만. 아니면 종의 목록을 그대로 쓴다.
    const sig = opts.signature && isOpen(g) ? SIGNATURES[opts.signature] : null;
    e.sig = sig && sig.kind === kind ? sig : null; e.phase2 = false;
    e.attacks = e.sig ? e.sig.list : def.attacks; e.attackById = e.sig ? e.sig.byId : def.attackById;
    e.shotCd = 0; e.shooter = false; e.warned = false; e.landed = false;
    e.wayT = 0; e.wayBest = Infinity; e.wayX = 0; e.wayZ = 0; e.holdR = NOWAY.r[0];
    e.pending = null; e.grab = null; e.died = false; e._execFallback = 0; e.searchT = 0; e.idleT = undefined; e.feintT = undefined; e.fleeT = 0; e.repT = 0; e.farT = 0; e.patience = 0;
    e.walkPh = rnd() * TAU; e.moveK = 0; e.yOff = 0; e.rPitch = 0; e.rRoll = 0; e.deathSide = rnd() < 0.5 ? 1 : -1;
    e.fx.red = 0; e.fx.flash = 0; e.fx.dis = 0; e.fx.hit = 0; e.fx.burn = false;
    e.hidden = false; e.active = true; e.awake = false; e.sleepAcc = 0; e.dist = 0;
    e.avoidSide = 1; e.grounded = !dropFromY; e.dropSpawn = dropFromY;
    e.tagRow = -1; e.tagName = null;
    const tagOpt = opts.tagName || (typeof opts.nameTag === 'string' ? opts.nameTag : null);
    if (def.nameTag && this.atlas) {
      if (kind === 'hunter') { e.tagName = HUNTER_TAG; e.tagRow = this.atlas.row(HUNTER_TAG, 'gang'); }
      else { e.tagName = tagOpt || TAG_NAMES[(e.uid * 7) % TAG_NAMES.length]; e.tagRow = this.atlas.row(e.tagName, 'name'); }
      e.displayName = kind === 'shell' ? `${def.name} · ${e.tagName}` : def.name;
    } else if (def.nameTag) { e.tagName = kind === 'hunter' ? HUNTER_TAG : (tagOpt || TAG_NAMES[(e.uid * 7) % TAG_NAMES.length]); }
    if (afx) this._applyAffixes(e, afx);
    // 파츠 관절
    const np = rig.M.parts.length;
    while (e.J.length < np) e.J.push({ rx: 0, ry: 0, rz: 0, ox: 0, oy: 0, oz: 0 });
    e.J.length = np;
    // 시작 상태
    if (def.burrowStart && !opts.aggro && !opts.noBurrow) { this._go(e, 'buried'); e.hidden = true; }
    else if (def.burrows) { this._go(e, 'under'); e.hidden = true; }
    else this._go(e, 'idle');
    if (opts.emerge) this._emerge(e);
    this.ents.push(e);
    if (opts.aggro) this._aggro(e, true);
    if (!opts.silent) g.events?.emit('enemy:spawn', { enemy: e, kind });
    return e;
  },

  /** 정예 접사를 붙인다. 체력·피해 배율은 스폰 때 한 번 정해지고 싸우는 동안 바뀌지 않는다. */
  _applyAffixes(e, ids) {
    e.affixes = ids.slice(0, 2);
    e.isElite = true;
    for (const id of e.affixes) {
      const A = AFFIXES[id];
      if (id === 'swift') { e.moveMul *= A.moveMul; e.cdMul *= A.cdMul; }
      else if (id === 'sturdy') { e.poiseMax = Math.round(e.poiseMax * A.poiseMul); e.noLightStagger = true; }
      else if (id === 'leech') e.leech = A.healFrac;
      else if (id === 'volatile') e.volatile = true;
      else if (id === 'split') e.splits = true;
      else if (id === 'shield') e.shieldUp = true;
      else if (id === 'command') e.command = true;
      else if (id === 'bond') e.bond = true;
      else if (id === 'plate') e.plate = true;
    }
    e.essence = eliteEssence(e.essence, e.affixes.length);
    e.displayName = eliteName(e.def, e.affixes);
    e.affixNames = e.displayName;
    e.eTagRow = this._eliteRow(e.displayName, AFFIXES[e.affixes[0]].color);
  },
  /** 접사 목록(이름·설명). 다른 시스템·화면용. */
  affixInfo(e) { return (e?.affixes || NO_AFFIX).map((id) => AFFIXES[id]); },

  _breakShield(e) {
    if (!e.shieldUp) return;
    e.shieldUp = false;
    const g = this.game;
    g.events?.emit('enemy:shieldbreak', { enemy: e });
    this._snd('glassCrack', e);
    g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z), 16, AFFIXES.shield.color, 3, 2.4, 0.5);
  },

  /** 결속을 푼다(어느 한쪽이 쓰러지거나 사라질 때). 정예 쪽은 다시 짝을 찾지 않는다. */
  _unbond(e) {
    const m = e.bondMate, c = e.bondOf;
    if (m) { if (m.bondOf === e) m.bondOf = null; e.bondMate = null; e.bondDone = true; }
    if (c) { if (c.bondMate === e) { c.bondMate = null; c.bondDone = true; } e.bondOf = null; }
  },
  /** 호출 담당에서 내린다(주춤·후퇴·호출 불가) */
  _dropCaller(e) { e.caller = false; if (this._caller === e) this._caller = null; },
  /** 낙과에게 보이지 않는가: 70 m 밖이거나, 40 m 밖에서 땅속이거나 화면 뒤쪽 */
  _unseen(e) {
    if (!e.active) return true;
    if (e.dist <= AI.sleepDist) return false;
    if (e.hidden) return true;
    const g = this.game, p = g.player;
    if (!p) return true;
    const yaw = g.rig?.viewYaw?.() ?? p.yaw;
    return (e.pos.x - p.pos.x) * Math.sin(yaw) + (e.pos.z - p.pos.z) * Math.cos(yaw) < 0;
  },
  /** 호출·매복·증원 표식: 그 자리에 잠깐 서는 점 기둥 + 소리 하나. type: 'call'|'ambush'|'reinforce'|'peak' */
  _mark(type, d) {
    const pos = d?.pos;
    if (!pos || !this.marks) return;
    let m = this.marks[0];
    for (let i = 0; i < this.marks.length; i++) { const x = this.marks[i]; if (x.t <= 0) { m = x; break; } if (x.t < m.t) m = x; }
    m.type = type; m.x = pos.x; m.z = pos.z; m.y = Number.isFinite(pos.y) ? pos.y : terrainHeight(pos.x, pos.z);
    m.dur = type === 'call' ? (d.duration || TACTICS.callTime) + 0.6 : 3.5; m.t = m.dur;
    m.rgb = MARK_RGB[type] || MARK_RGB.call; m.n = d.n | 0; m.kind = d.kind || d.enemy?.kind || null;
    const sfx = MARK_SFX[type];
    if (sfx) { this._markEnt.pos.set(m.x, m.y, m.z); this._markEnt.kind = m.kind; this._snd(sfx, this._markEnt, 1); }
  },
  /** 지금 서 있는 표식(HUD용). 없으면 null. {type, x, y, z, t, dur, n, kind} */
  activeMark() {
    let best = null;
    for (let i = 0; i < this.marks.length; i++) { const x = this.marks[i]; if (x.t > 0 && (!best || x.t > best.t)) best = x; }
    return best;
  },

  _free(e) {
    if (!e.inUse) return;
    if (this.grabber === e) this._releaseGrab(false);
    this.tokens.release(e); e.token = false;
    if (this._caller === e) this._caller = null;
    this._unbond(e);
    e.inUse = false; e.alive = false; e.attack = null;
    if (this.game.player?.lockTarget === e) this.game.player.lockTarget = null;
    const i = this.ents.indexOf(e);
    if (i >= 0) this.ents.splice(i, 1);
    const ci = this.corpses.indexOf(e);
    if (ci >= 0) this.corpses.splice(ci, 1);
    if (e.site) { const mi = e.site.members.indexOf(e); if (mi >= 0) e.site.members.splice(mi, 1); }
    e.site = null; e.onTouch = null;
    this.freeEnts.push(e);
  },

  _fadeOut(e) {
    // 새벽에 물러나는 엘리트: 진액 없이 재로 흩어진다
    if (!e.alive) return;
    e.alive = false; e.noCorpse = true;
    this.tokens.release(e);
    if (e.site) e.site.alive = (e.site.alive ?? 1);
    this._go(e, 'ash');
  },

  despawnAll() {
    this._releaseGrab(false);
    for (let i = this.ents.length - 1; i >= 0; i--) this._free(this.ents[i]);
    for (const s of this.sites) { s.realized = false; s.members.length = 0; }
    this.tokens.clear();
    this.corpses.length = 0;
    this.pull = null; this.shots?.clear();
  },

  respawnAll() {
    // 'player:revive' 구독과 regression의 직접 호출이 같은 프레임에 겹쳐도 한 번만
    if (this._respawnFrame === this.frame && this.frame > 0) return;
    this._respawnFrame = this.frame;
    const nIdx = this._nightIdx();
    this.despawnAll();
    for (const s of this.sites) {
      if (s.elite) { if (s.killNight >= nIdx) continue; }
      s.dead = false; s.alive = null; s.kind = null; s.gen++;
    }
    this._endFight();
    this._siteT = 0;
    this.game.events?.emit('enemy:respawn', {});
  },

  /** 스폰 지점 실체화 켜기/끄기(연출·첫 전투용). 이미 나온 적은 그대로 둔다. */
  setSpawning(on) { this.spawning = !!on; },

  register(entity) { if (entity && !this.bosses.includes(entity)) { entity.isBoss = entity.isBoss ?? true; this.bosses.push(entity); } },
  unregister(entity) { const i = this.bosses.indexOf(entity); if (i >= 0) this.bosses.splice(i, 1); if (this.game.player?.lockTarget === entity && !entity.alive) this.game.player.lockTarget = null; },

  // ---------------------------------------------------------------- queries
  _hittable(e) { return e.alive && !e.hidden && e.active && e.state !== 'buried' && e.state !== 'under'; },

  hittables() {
    const out = this._hitList;
    out.length = 0;
    for (const e of this.ents) if (this._hittable(e)) out.push(e);
    for (const b of this.bosses) if (b.alive !== false && !b.hidden) out.push(b);
    return out;
  },

  nearby(pos, r) {
    const out = [];
    const r2 = r * r;
    for (const e of this.ents) if (this._hittable(e) && (e.pos.x - pos.x) ** 2 + (e.pos.z - pos.z) ** 2 <= r2) out.push(e);
    for (const b of this.bosses) if (b.alive !== false && b.pos && (b.pos.x - pos.x) ** 2 + (b.pos.z - pos.z) ** 2 <= (r + (b.radius || 0)) ** 2) out.push(b);
    return out;
  },

  get list() { return this.ents; },
  get count() { let n = 0; for (const e of this.ents) if (e.alive) n++; return n; },

  findLockTarget(pos, dir, range = 22, coneDeg = 60) {
    const dl = Math.hypot(dir?.x || 0, dir?.z || 0);
    const dx0 = dl > 1e-4 ? dir.x / dl : Math.sin(this.game.player?.yaw || 0), dz0 = dl > 1e-4 ? dir.z / dl : Math.cos(this.game.player?.yaw || 0);
    const half = (coneDeg / 2) * D2R;
    let best = null, bestS = Infinity, near = null, nearD = Infinity;
    const consider = (e) => {
      const dx = e.pos.x - pos.x, dz = e.pos.z - pos.z;
      const d = Math.hypot(dx, dz);
      if (d > range + (e.radius || 0) || d < 1e-3) return;
      if (Math.abs(e.pos.y - pos.y) > 12) return;
      const cosA = (dx * dx0 + dz * dz0) / d;
      const ang = Math.acos(clamp(cosA, -1, 1));
      if (ang <= half) { const s = (ang / half) * 0.6 + (d / range) * 0.4; if (s < bestS) { bestS = s; best = e; } }
      if (d < nearD && d < 9) { nearD = d; near = e; }
    };
    for (const e of this.ents) if (this._hittable(e)) consider(e);
    for (const b of this.bosses) if (b.alive !== false && b.pos && !b.hidden) consider(b);
    return best || near;
  },

  /** sign > 0: 화면 오른쪽, < 0: 왼쪽에서 가장 가까운 대상 */
  nextLockTarget(cur, sign, pos, dir) {
    if (!cur) return this.findLockTarget(pos, dir);
    const base = Math.atan2(dir?.x || 0, dir?.z || 1);
    const rel = (e) => ST.angDiff(base, Math.atan2(e.pos.x - pos.x, e.pos.z - pos.z));
    const curA = rel(cur);
    let best = null, bestD = Infinity;
    const consider = (e) => {
      if (e === cur) return;
      if (e.pos.distanceTo(pos) > 26) return;
      const d = (curA - rel(e)) * (sign > 0 ? 1 : -1); // 오른쪽 = 방위각 감소
      if (d > 0.02 && d < bestD) { bestD = d; best = e; }
    };
    for (const e of this.ents) if (this._hittable(e)) consider(e);
    for (const b of this.bosses) if (b.alive !== false && b.pos && !b.hidden) consider(b);
    return best;
  },

  /**
   * 조준하던 적(cur)이 쓰러지거나 땅속으로 들어갔을 때 이어서 조준할 적(자유 탐험, player/walker.js _lockStep): 가까이에서 지금 덤비고 있고,
   * 화면 안에 있고, 사이가 막히지 않은 가장 가까운 것. 보스는 조금 더 멀어도 된다. 없으면 null(조준이 풀린다).
   * dir: 지금 보는 방향. 그 앞 NEXT_CONE 안의 적으로만 옮긴다(옆이나 뒤의 적으로 옮기면 화면이 저절로 크게 돈다).
   */
  nextAttacker(cur, pos, range = 9, dir = null) {
    let best = null, bestD = Infinity;
    const yaw = dir && hyp(dir.x, dir.z) > 0.05 ? Math.atan2(dir.x, dir.z) : null;
    const consider = (e, far) => {
      if (e === cur || Math.abs(e.pos.y - pos.y) > 4) return;
      if (yaw !== null && Math.abs(ST.angDiff(yaw, Math.atan2(e.pos.x - pos.x, e.pos.z - pos.z))) > NEXT_CONE) return;
      const d = hyp(e.pos.x - pos.x, e.pos.z - pos.z) - (e.radius || 0);
      if (d > far || d >= bestD || !this._onScreen(e)) return;
      if (!ST.lineOfSight(pos.x, pos.y + 1.3, pos.z, e.pos.x, e.pos.y + (e.height || 1) * 0.7, e.pos.z, this.game.physics)) return;
      bestD = d; best = e;
    };
    for (const e of this.ents) if (this._hittable(e) && e.aggro && !e.passive && e.state !== 'return' && e.state !== 'flee' && e.state !== 'dig') consider(e, range);
    for (const b of this.bosses) if (b.pos && !b.isPart && b.alive !== false && !b.hidden && b.fighting !== false) consider(b, range * 1.6);
    return best;
  },

  findExecutable(pos, yaw, range = 2.4) {
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    let best = null, bestD = Infinity;
    const consider = (e) => {
      if (!e.broken || e.alive === false || e.executing > 0) return;
      const dx = e.pos.x - pos.x, dz = e.pos.z - pos.z;
      const d = Math.hypot(dx, dz) - (e.radius || 0.5);
      if (d > range) return;
      if (d > 0.4 && (dx * fx + dz * fz) / Math.hypot(dx, dz) < Math.cos(80 * D2R)) return;
      if (Math.abs(e.pos.y - pos.y) > 2.5) return;
      if (d < bestD) { bestD = d; best = e; }
    };
    for (const e of this.ents) if (this._hittable(e)) consider(e);
    for (const b of this.bosses) if (b.pos) consider(b);
    return best;
  },

  // ---------------------------------------------------------------- hits from the player side
  applyHit(e, hit = {}) {
    if (!e) return { killed: false, broke: false };
    hit = hit || {};
    // 보스·부위·동료 엔티티는 자기 applyHit에 맡긴다(체력은 건드리지 않는다, A4 요청).
    if (typeof e.applyHit === 'function') return e.applyHit(hit) || { killed: false, broke: false };
    if (!e.inUse && (e.isBoss || this.bosses.includes(e))) {
      // applyHit 없는 등록 엔티티: 체력만 깎는다. 진액·enemy:dead 없음(보스는 자기 보상을 준다).
      if (typeof e.hp !== 'number' || e.alive === false) return { killed: false, broke: false, ignored: true };
      e.hp -= Math.max(0, hit.dmg || 0);
      const killed = e.hp <= 0;
      if (killed) e.alive = false;
      return { killed, broke: false };
    }
    return this._hit(e, hit);
  },

  _frontness(e, fromX, fromZ) {
    const dx = fromX - e.pos.x, dz = fromZ - e.pos.z;
    const l = Math.hypot(dx, dz) || 1;
    return (dx * Math.sin(e.yaw) + dz * Math.cos(e.yaw)) / l; // 1 정면, −1 등
  },

  _hit(e, hit) {
    const res = { killed: false, broke: false };
    if (!e.alive || !e.inUse || e.hidden || e.state === 'buried' || e.state === 'under') { res.ignored = true; return res; }
    if (e.iframe > 0) { res.ignored = true; res.dodged = true; return res; }
    const g = this.game, p = g.player, def = e.def;
    const src = hit.attacker?.pos || p?.pos;
    const front = src ? this._frontness(e, src.x, src.z) : 1;
    const back = hit.back ?? front < -0.35;
    let dmg = Math.max(0, hit.dmg || 0), pd = Math.max(0, hit.poiseDmg || 0);
    const isExec = hit.kind === 'execute';
    // 지속 피해(불길·약점 표식 dot)와 비근접 출처(계약·아이템·동료)는 튕겨내기·방패·경직 판정을 하지 않는다.
    const dot = !!hit.dot;
    const melee = !dot && (hit.source === undefined || hit.source === 'player') && (hit.kind === undefined || MELEE_KINDS.has(hit.kind));
    if (hit.kind === 'salt' && e.kind === 'seedbug') e.noCorpse = true;
    // 보호막(정예 접사): 강공격·낙하·반격(hit.counter)으로 깨기 전에는 피해가 거의 들어가지 않는다
    if (e.shieldUp && !dot && !isExec) {
      if (hit.kind === 'heavy' || hit.kind === 'plunge' || hit.counter || hit.kind === 'explosion') this._breakShield(e);
      else { dmg *= 1 - AFFIXES.shield.absorb; pd = 0; res.blocked = true; res.shielded = true; this._snd('shieldHit', e); g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z), 5, AFFIXES.shield.color, 2, 1.4, 0.3); }
    }
    // 철갑(정예 접사): 정면에서 치면 피해 −70%. 등 뒤·옆, 튕겨낸 직후(openT), 붕괴·처형에는 그대로 들어간다.
    if (e.plate && !dot && !isExec && !e.broken && e.openT <= 0 && front > AFFIXES.plate.frontCos) {
      dmg *= AFFIXES.plate.front; pd *= 0.5; res.blocked = true; res.plated = true;
      this._snd('shieldHit', e); g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z), 5, AFFIXES.plate.color, 2, 1.4, 0.3);
    }
    // 결속(정예 접사): 짝과 6 m 안에 붙어 있는 동안 둘 다 피해를 절반만 받는다
    if (e.bondT > 0 && !isExec) { dmg *= 1 - AFFIXES.bond.absorb; res.bonded = true; }
    // 작황표 사냥꾼: 튕겨내기(25%) — 낙과 본인의 근접 공격만
    if (melee && def.parry && !isExec && !e.broken && front > 0.3 && !e.attack && (e.state === 'strafe' || e.state === 'engage' || e.state === 'reposition' || e.state === 'chase') && rnd() < def.parry && e.stunT <= 0) {
      this._enemyParry(e);
      res.parried = true;
      return res;
    }
    // 방패
    if (!dot && def.shield && e.shieldK > 0.5 && front > 0.35 && !e.broken) { dmg *= def.shield.front; pd *= def.shield.poise; res.blocked = true; g.events?.emit('enemy:block', { enemy: e }); this._snd('shieldHit', e); g.fx?.emit?.(this._tipOr(e), 6, '#e8eef8', 2.5, 1.5, 0.35); }
    if (!dot && def.frontShield && !e.flipped && !e.broken && front > 0.3) {
      const axe = (p?.weapon?.kind === 'heavy') || p?.weaponId === 'axe';
      if (axe) pd *= def.frontShield.axePoise; else { dmg *= def.frontShield.dmg; pd *= def.frontShield.poise; res.blocked = true; this._snd('shieldHit', e); }
    }
    // 등 뒤 ×1.5: combat(A2)은 hit.back을 넘기며 강인도에 이미 반영한다. back을 안 넘긴 출처만 여기서 곱한다.
    if (back && hit.back === undefined && !hit.backApplied) pd *= 1.5;
    e.hp -= dmg;
    e.lastHitT = 0;
    e.fx.hit = dot ? Math.max(e.fx.hit, 0.35) : 1;
    if (!e.aggro && e.alive) this._aggro(e);
    else e.awareT = 0;
    if (src) e.lastSeen.set(src.x, src.y ?? e.pos.y, src.z);
    if (e.hp <= 0) {
      this._kill(e, hit);
      res.killed = true;
      return res;
    }
    // 소금 한 줌 등: 지정 경직(items.saltPinch → stun:2)
    if (hit.stun > 0 && !e.broken) { this.stun(e, hit.stun); return res; }
    // 처형 뒤
    if (isExec) {
      e.broken = false; e.poise = 0; e.executing = 0; e.flipped = false;
      this._interrupt(e); e.stunT = 1.2; this._go(e, 'stagger');
      return res;
    }
    // 게딱지 뒤집기
    if (def.flips && !e.broken && (hit.kind === 'heavy' || pd >= 25) && (back || e.atkPhase === 'recovery' || e.state === 'stagger')) {
      this._break(e, true);
      res.broke = true;
      return res;
    }
    if (e.state === 'rage') return res; // 포효하는 동안에는 피해만 들어가고 흔들리지 않는다
    if (!e.broken) {
      e.poise += pd;
      if (e.poise >= e.poiseMax) { this._break(e, false); res.broke = true; return res; }
      const attacking = e.attack && (e.atkPhase === 'windup' || e.atkPhase === 'active');
      const armor = attacking ? Math.max(def.armor, e.attack.armor || 0) : def.armor * 0.5;
      if (e.state === 'grab' && pd < armor * 2) return res;
      if (pd >= Math.max(AI.minStaggerPoise, armor) && !(e.noLightStagger && hit.kind === 'light')) {
        this._interrupt(e);
        e.stunT = AI.staggerTime + (pd > armor * 2.5 ? 0.25 : 0);
        if (hit.dir) { e.vel.x += hit.dir.x * 1.6; e.vel.z += hit.dir.z * 1.6; }
        this._go(e, 'stagger');
        g.events?.emit('enemy:stagger', { enemy: e });
      }
    }
    return res;
  },

  onParried(e) {
    if (!e) return;
    if (e.isBoss || this.bosses.includes(e)) { e.onParried?.(); return; }
    if (!e.alive || !e.inUse) return;
    this._interrupt(e);
    if (e.shieldUp) this._breakShield(e);
    if (e.plate) e.openT = AFFIXES.plate.openTime; // 철갑: 튕겨낸 직후에는 정면도 열린다
    if (e.def.flips) { this._break(e, true); return; }
    e.poise += AI.parryPoise;
    e.lastHitT = 0;
    if (e.poise >= e.poiseMax) { this._break(e, false); return; }
    e.stunT = AI.parriedTime;
    this._go(e, 'stagger');
    this.game.events?.emit('enemy:stagger', { enemy: e, parried: true });
  },

  _break(e, flipped) {
    this._interrupt(e);
    e.broken = true; e.flipped = !!flipped; e.poise = e.poiseMax; e.brokenT = AI.brokenTime;
    this._go(e, 'broken');
    this.game.events?.emit('enemy:broken', { enemy: e, flipped: !!flipped });
    this._snd(flipped ? 'crabFlip' : 'enemyBreak', e);
  },

  _interrupt(e) {
    if (this.grabber === e) this._releaseGrab(false);
    if (e.attack) { e.attack = null; e.atkPhase = null; }
    e.fx.red = 0;
    this.tokens.release(e); e.token = false;
    e.shieldT = 0; e.again = 0; e.feintWait = 0; e.feinted = false; e.rushT = 0;
  },

  _kill(e, hit) {
    const g = this.game;
    this._interrupt(e);
    e.alive = false; e.hp = 0; e.broken = false; e.died = true;
    if (e.site) {
      e.site.alive = Math.max(0, (e.site.alive ?? 1) - 1);
      if (e.site.alive <= 0) { e.site.dead = true; if (e.site.elite) e.site.killNight = this._nightIdx(); }
    }
    // 진액은 여기서 한 번만 준다(stats.addEssence). enemy:dead 에는 granted:true 를 붙여 stats가 다시 주지 않게 한다.
    // 핏빛 달 ×1.5와 칭호·특성 배율은 stats.addEssence가 처치 출처('kill'|'execute'|'elite')에 적용한다.
    const exec = hit?.kind === 'execute';
    let ess = e.essence * (exec ? AI.executeEssence : 1);
    ess = Math.round(ess);
    const S = g.sys?.stats;
    let granted = ess;
    if (ess <= 0) granted = 0;
    else if (S?.addEssence) {
      const r = S.addEssence(ess, exec ? 'execute' : e.isElite ? 'elite' : 'kill');
      if (Number.isFinite(r)) granted = r;
    } else if (g.state) {
      granted = Math.round(ess * (this.bloodMoon() ? AI.bloodMoonEssence : 1));
      g.state.essence = (g.state.essence || 0) + granted;
      g.events?.emit('essence', { v: g.state.essence, delta: granted });
    }
    if (exec && rnd() < AI.flaskShardChance) {
      const I = g.sys?.items;
      if (I?.addFlaskShard) I.addFlaskShard(1);
      else if (g.state?.items) { g.state.items.flaskShards = (g.state.items.flaskShards || 0) + 1; g.events?.emit('item', { id: 'flaskShard', n: 1 }); }
    }
    // 상태를 먼저 'dying'으로: enemy:dead 구독자(계약 불길 등)가 곧바로 burnCorpse(e)를 부를 수 있게.
    this._go(e, 'dying');
    if (e.site && e.affixes.length && !e.def.elite) e.site.eliteDead = true;
    if (this._caller === e) this._caller = null;
    this._unbond(e);
    // split(분열체)·summoned(진액 없이 불려 나온 것)는 전리품 쪽이 온전한 처치로 세지 않는다
    // reinforce: 연출가가 보낸 매복·증원·호출 증원. 진짜 싸움이라 전리품도 처치 수도 그대로다(표식일 뿐, summoned가 아니다).
    g.events?.emit('enemy:dead', { enemy: e, kind: e.kind, essence: granted, granted: true, execute: exec, executed: exec, elite: e.isElite, affixes: e.affixes, split: e.split, summoned: e.summoned, reinforce: e.source === 'director', pos: e.pos, source: hit?.source, by: hit?.kind });
    // 사기: 우두머리·정예가 쓰러지거나 꺾기를 보면 약한 적이 주춤한다(달아나지 않는다)
    if (e.leader || e.isElite) this._morale(e, e.isElite ? 'elite' : 'leader');
    else if (exec) this._morale(e, 'execute');
    // 정예 접사: 분열(작은 둘) — 사기 판정 뒤에 낸다(갓 나온 분열체가 같이 주춤하지 않게). 폭발(붉은 결 예고 뒤 터진다).
    if (e.splits) this._split(e);
    if (e.volatile && hit?.kind !== 'fall') {
      e.noCorpse = true;
      this._go(e, 'volatile');
      this._snd('tellDrum', e, 1);
    }
    if (g.player?.lockTarget === e) { /* walker drops dead targets on its own */ }
    const ash = e.def.maleum ? '#e9e4d8' : '#6b625a';
    g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z), 14, ash, 2.2, 1.6, 0.9);
    g.fx?.emit?.(_v, 8, '#1a1410', 2.0, 1.2, 0.6);
    this._snd('enemyDeath', e);
  },

  _enemyParry(e) {
    const g = this.game, p = g.player;
    g.events?.emit('enemy:parry', { enemy: e });
    this._snd('enemyParry', e);
    g.fx?.emit?.(this._tipOr(e), 12, '#e8eef8', 3, 2, 0.4);
    g.hitstop?.(70);
    g.rig?.shake?.(0.1, 0.15);
    if (p && p.state !== 'dead' && p.state !== 'locked') {
      p.attack = null; if (p.weaponSeg) p.weaponSeg.active = false;
      // 경직은 반격이 닿기 전에 풀린다(보스 결투자와 같은 원칙: 예고 없이 맞는 공격은 없다)
      p.stunT = 0.45;
      p.setState?.('hitstun');
    }
    e.yaw = ST.yawTo(e.pos, p.pos.x, p.pos.z);
    e.pending = null;
    if (this.tokens.request(e)) {
      e.token = true;
      // 반격 준비(0.39×1.6≈0.62초) > 경직(0.45초): 섬광을 보고 구르기·튕겨내기할 틈이 남는다
      this._startAttack(e, e.attackById.h_light1 || e.attacks[0], 1.6);
      e.noChain = true; // 튕겨내기 반격은 한 번만(연타로 잇지 않음)
    } else {
      // 공격 토큰(동시 2명) 초과: 경직만 주고 물러난다
      e.token = false;
      this._go(e, 'reposition');
      e.repT = 0.4;
      e.repSide = rnd() < 0.5 ? 1 : -1;
    }
  },

  _onExecute(t) {
    if (!t || !this.ents.includes(t)) return;
    t.executing = 1.1;
    if (!this.game.sys?.combat?.execute) {
      // 전투 시스템이 없을 때의 대체: 0.35초 뒤 3배 피해
      t._execFallback = 0.35;
    }
  },

  // ---------------------------------------------------------------- corpses
  /**
   * 시체 하나를 태운다. opts.by: 'player'|'hime'(계약 불길)|'emberPot'|... 이벤트 'corpse:burn'{enemy, kind, pos, by}
   * (M07 퀘스트·신뢰가 센다)와 이전 이름 'enemy:corpseBurned'를 함께 낸다. 성공하면 true.
   */
  burnCorpse(c, opts = {}) {
    const e = c?.entity || c?.enemy || c;
    if (!e || !e.inUse || e.alive || e.isBoss) return false;
    if (e.state !== 'corpse' && e.state !== 'dying') return false;
    e.fx.burn = true;
    this._go(e, 'burning');
    const ci = this.corpses.indexOf(e); if (ci >= 0) this.corpses.splice(ci, 1);
    if (this._burnTarget === e) this._burnTarget = null;
    const g = this.game;
    g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 0.3, e.pos.z), 18, '#c8662a', 1.6, 2.6, 1.0);
    g.fx?.emit?.(_v, 10, '#6b625a', 1.2, 2.0, 1.4);
    this._snd('corpseBurn', e);
    const by = (opts && opts.by) || 'player';
    const pos = e.pos.clone();
    g.events?.emit('corpse:burn', { enemy: e, kind: e.kind, pos, by, source: by });
    g.events?.emit('enemy:corpseBurned', { kind: e.kind, pos, by });
    return true;
  },

  /** 반경 안의 시체를 모두 태운다(계약 불길·불씨 단지). 태운 수를 반환. */
  burnNear(pos, r = 3, opts = {}) {
    if (!pos) return 0;
    let n = 0;
    for (const e of this.corpses.slice()) if ((e.pos.x - pos.x) ** 2 + (e.pos.z - pos.z) ** 2 <= r * r && this.burnCorpse(e, opts)) n++;
    // 아직 쓰러지는 중인 시체도 포함
    for (const e of this.ents) if (e.inUse && !e.alive && e.state === 'dying' && (e.pos.x - pos.x) ** 2 + (e.pos.z - pos.z) ** 2 <= r * r && this.burnCorpse(e, opts)) n++;
    return n;
  },
  burnCorpsesNear(pos, r = 3, opts = {}) { return this.burnNear(pos, r, opts); },

  /** 적 하나를 즉시 없앤다(진액·이벤트 없음). 보스 소환 정리용(A4). 등록 엔티티면 등록 해제. */
  despawn(e) {
    if (!e) return false;
    if (this.bosses.includes(e)) { this.unregister(e); return true; }
    if (!e.inUse || !this.ents.includes(e)) return false;
    this._free(e);
    return true;
  },

  /** 적 하나를 재로 흩어 거둔다(진액·시체·enemy:dead 없음). 연출가가 닿지 못한 증원을 물릴 때 쓴다. */
  dismiss(e) {
    if (!e || !e.inUse || !this.ents.includes(e)) return false;
    if (!e.alive) return true;
    this._interrupt(e);
    this._dropCaller(e); this._unbond(e);
    e.aggro = false;
    this._fadeOut(e);
    return true;
  },

  /** sec초 경직(소금 한 줌 등). 처형 가능한 붕괴는 아니다. */
  stun(e, sec = 2) {
    if (!e || !e.inUse || !e.alive || e.broken) return false;
    this._interrupt(e);
    e.stunT = Math.max(e.stunT || 0, sec);
    e.lastHitT = 0;
    this._go(e, 'stagger');
    this.game.events?.emit('enemy:stagger', { enemy: e, stun: sec });
    return true;
  },

  /** 잠든 적(dormant/sleep)을 깨운다. */
  wake(e) {
    if (!e || !e.inUse || !e.alive) return;
    e.dormant = false;
    e.awareT = 0;
  },

  /** pos 쪽에서 소리가 났다: 깨우고 경계 상태로 그쪽을 살핀다(바로 추격하지는 않는다). */
  alert(e, pos) {
    if (!e || !e.inUse || !e.alive) return;
    e.dormant = false;
    if (e.aggro) return;
    const q = pos || this.game.player?.pos;
    if (q) e.lastSeen.set(q.x, q.y ?? e.pos.y, q.z);
    if (e.state === 'buried' || e.state === 'under') { this._aggro(e); return; }
    if (e.state !== 'alert' && e.state !== 'flee') { this._go(e, 'alert'); e.alertT = 0.01; }
  },

  _onNoise(pos, level, external) {
    if (!pos || !(level > 0) || !this.ents?.length) return;
    // 걸음 소리(level 4~18)는 walker.noise로 이미 듣는다. 여기서는 큰 소리만: 연출 소음, 까마귀 떼.
    if (!external && level < 30) return;
    const r = external ? level : level * 0.35;
    const r2 = r * r;
    for (const e of this.ents) {
      if (!e.inUse || !e.alive || e.aggro || e.passive) continue;
      if ((e.pos.x - pos.x) ** 2 + (e.pos.z - pos.z) ** 2 > r2) continue;
      if (e.dormant && !external && level < 60) continue;
      this.alert(e, pos);
    }
  },

  /** 등불을 든 동료(또는 무게가 큰 대상)가 시야에 들어오면 그쪽으로 경계. 실제 표적은 낙과(공격은 동료도 맞힌다). */
  _companionPull(e) {
    const C = this.game.sys?.companions;
    if (!C?.aggroTargets || !e.def.sense?.sight || e.def.sense.soundOnly) return;
    let list;
    try { list = C.aggroTargets(); } catch (_) { return; }
    if (!list || !list.length) return;
    const night = this._night;
    for (const t of list) {
      const q = t?.pos;
      if (!q) continue;
      const w = (t.weight ?? 0.3) * (t.lantern && night ? 1.8 : 1);
      if (w < 0.6) continue;
      const d = Math.hypot(q.x - e.pos.x, q.z - e.pos.z);
      if (d > e.def.sense.sight * w) continue;
      this.alert(e, q);
      return;
    }
  },

  /** 소금 한 줌(§11.4): 씨앗벌레 소멸, 쭉정이 2초 경직 */
  saltBurst(pos, r = 4) {
    let n = 0;
    for (const e of this.ents.slice()) {
      if (!this._hittable(e) || (e.pos.x - pos.x) ** 2 + (e.pos.z - pos.z) ** 2 > r * r) continue;
      if (e.kind === 'seedbug') { e.noCorpse = true; this._kill(e, { kind: 'salt' }); n++; }
      else if (e.kind === 'chaff') { this._interrupt(e); e.stunT = 2; this._go(e, 'stagger'); this.game.events?.emit('enemy:stagger', { enemy: e, salt: true }); n++; }
    }
    return n;
  },

  _canBurn() {
    const g = this.game, it = g.state?.items;
    if (!it) return null;
    if ((it.emberPot || 0) > 0) return 'ember';
    if (g.player?.lantern && (it.oil || 0) >= 8) return 'oil';
    return null;
  },
  _burnLabel() {
    const how = this._canBurn();
    if (how === 'ember') return `${UI_TEXT.burn} (불씨 단지 1)`;
    if (how === 'oil') return `${UI_TEXT.burn} (등불 기름 8)`;
    return `${UI_TEXT.burn} — ${UI_TEXT.burnNeed}`;
  },
  _interactBurn() {
    const g = this.game, e = this._burnTarget;
    if (!e) return;
    const how = this._canBurn();
    if (!how) { g.ui?.toast?.(UI_TEXT.burnNeed); return; }
    const it = g.state.items, I = g.sys?.items, L = g.sys?.lantern;
    if (how === 'ember') {
      if (I?.takeItem) I.takeItem('emberPot', 1); else if (I?.take) I.take('emberPot', 1); else it.emberPot = Math.max(0, (it.emberPot || 0) - 1);
    } else if (L?.spendOil) L.spendOil(8);
    else if (L && 'oil' in L) L.oil = Math.max(0, (L.oil || 0) - 8); // lantern.oil 세터(state.items.oil)
    else it.oil = Math.max(0, (it.oil || 0) - 8);
    this.burnCorpse(e, { by: 'player' });
  },

  _hatch(e) {
    const g = this.game;
    const n = 1 + Math.floor(rnd() * 3);
    const near = g.player ? e.pos.distanceTo(g.player.pos) < 16 : false;
    for (let i = 0; i < n; i++) {
      const a = rnd() * TAU;
      this.spawn('seedbug', e.pos.x + Math.cos(a) * 0.6, e.pos.z + Math.sin(a) * 0.6, { y: e.pos.y, region: e.region, aggro: near, emerge: true, silent: true, yaw: a });
    }
    g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 0.2, e.pos.z), 12, '#3e3a2f', 1.5, 1.6, 0.8);
    this._snd('seedHatch', e);
    g.events?.emit('enemy:hatch', { pos: e.pos.clone(), n, kind: e.kind });
  },

  // ---------------------------------------------------------------- AI helpers
  _go(e, s) { e.state = s; e.stateT = 0; },

  _aggro(e, silent = false) {
    if (!e.alive) return;
    const g = this.game;
    const was = e.aggro;
    e.dormant = false;
    if (!was && this._open && RANGED[e.kind]) e.shotCd = 0.8 + rnd() * 1.4; // 보자마자 던지지는 않는다
    e.aggro = true; e.target = g.player; e.awareT = 0; e.alertT = 0;
    if (g.player) e.lastSeen.copy(g.player.pos);
    if (e.state === 'buried') this._emerge(e);
    else if (e.state === 'idle' || e.state === 'patrol' || e.state === 'alert' || e.state === 'search' || e.state === 'return') this._go(e, 'chase');
    if (!was) {
      g.events?.emit('enemy:aggro', { enemy: e });
      if (!silent && !e.passive && !this.seen[e.kind] && e.kind !== 'chaff' && e.kind !== 'seedbug' && g.mode === 'play') {
        this.seen[e.kind] = true;
        g.maleum?.stack?.(FIRST_SIGHT(e.def));
      } else this.seen[e.kind] = true;
      if (e.def.pack && e.leader) this._snd('wolfHowl', e);
      // 무리 전파
      for (const o of this.ents) {
        if (o === e || !o.alive || o.aggro) continue;
        const share = (e.packId && o.packId === e.packId) || (o.kind === e.kind && o.pos.distanceToSquared(e.pos) < SENSE.alertShare * SENSE.alertShare);
        if (share) this._aggro(o, true);
      }
    }
  },

  _emerge(e) {
    e.hidden = false;
    e.yOff = -1.1;
    this._go(e, 'emerge');
    this._snd('enemyEmerge', e);
    this.game.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 0.1, e.pos.z), 10, '#5a4a3c', 1.6, 1.8, 0.8);
  },

  _toReturn(e) {
    e.aggro = false; e.target = null; e.shooter = false;
    this._interrupt(e);
    if (e.def.burrows) { this._go(e, 'dig'); return; }
    this._go(e, 'return');
  },

  _startAttack(e, a, windupMul = 1) {
    e.patience = 0;
    e.attack = a; e.atkPhase = 'windup'; e.atkT = 0; e.atkK = 0; e.atkHit = false; e.atkHitC = false;
    // 섬광을 다는 공격의 예비동작은 섬광 간격보다 짧을 수 없다(연타 뒷단 0.30초 → 0.40초): 모든 흰 섬광이 접촉 0.40초 전에 켜진다
    e.windup = a.windup * windupMul;
    if (a.tells.flash && e.windup < FLASH_LEAD) e.windup = FLASH_LEAD;
    e.mirror = !!a.mirror;
    e.flashDone = false; e.warned = false; e.landed = false;
    e.noChain = false;
    // 섬광 예고(§3.1)는 '예상 접촉' FLASH_LEAD초 전에 켠다. 돌진형은 이동 거리만큼 접촉이 늦어진다.
    const contactDelay = this._contactDelay(e, a);
    e.contactDelay = contactDelay;
    // 공격권 넘기기: 다른 적의 공격과 접촉 시각이 겹치면 이쪽 예비동작을 늘려 차례로 닿게 한다(섬광 간격은 그대로)
    let tc = this.time + e.windup + contactDelay;
    if (!a.feint) {
      let n = 0;
      const aw = this._awake;
      for (let i = 0; i < aw.length && n < 4; i++) { const o = aw[i]; if (o !== e && o.attack && !o.attack.feint && (o.atkPhase === 'windup' || o.atkPhase === 'active') && o.contactAt > this.time - 0.1) _tcs[n++] = o.contactAt; }
      if (n) { const t2 = staggerContact(tc, _tcs, n); if (t2 > tc) { e.windup += t2 - tc; tc = t2; } }
    }
    e.contactAt = tc;
    e.flashAt = Math.max(0, e.windup + contactDelay - FLASH_LEAD);
    if (a.tags.includes('aoe') && this.game.player) e.atkOrigin.copy(this.game.player.pos);
    else e.atkOrigin.copy(e.pos);
    this._go(e, 'attack');
    this.game.events?.emit('enemy:windup', { enemy: e, attackId: a.id, duration: e.windup, attack: a, contactDelay, flashAt: e.flashAt, variant: a.variant || null, feint: !!a.feint, unparryable: !!a.unparryable });
    if (a.tells.redGrain) this._snd('tellDrum', e, 1);
    if (a.howl) this._snd(a.howl, e, 1);
  },

  /** 활성 시작부터 플레이어에 닿기까지의 예상 시간(초). 제자리 공격(이동 ≤1.2)은 0. */
  _contactDelay(e, a) {
    const p = this.game.player;
    if (p && a.proj) { const dx = hyp(p.pos.x - e.pos.x, p.pos.z - e.pos.z) - e.radius - 0.2; return Math.max(0, dx - a.proj.r - PLAYER_R) / shotV(a.proj, dx); } // 날아가는 시간(손끝에서 몸까지)
    if (!p || !a.move || !(a.move.dist > 1.2) || a.tags.includes('aoe')) return 0;
    const mt = a.move.t || a.active;
    const v = a.move.dist / Math.max(1e-3, mt);
    const reach = (a.tags.includes('charge') ? e.radius + 0.5 : a.range * e.scale) + PLAYER_R;
    const d = Math.hypot(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
    return clamp((d - reach) / v, 0, mt);
  },

  /**
   * 파고드는 공격의 예상 접촉을 지금 거리와 플레이어 속도로 다시 잰다. 예비동작을 시작할 때 한 번만 재면,
   * 플레이어가 마주 달려올 때 섬광과 접촉이 거의 붙는다(전력 질주 앞에서 돌격은 0.00초였다).
   * - 섬광은 앞당기기만 하고 늦추지 않는다.
   * - 접촉까지 FLASH_LEAD가 남지 않으면 예비동작을 늘려 간격을 지킨다. 섬광 뒤에도 예비동작 안에서는 같은 약속을 지킨다.
   * - contactAt·contactDelay·flashAt은 늘 함께 바뀐다.
   */
  _retime(e, a, p) {
    const active = e.atkPhase === 'active';
    const reach = (a.proj ? a.proj.r + e.radius + 0.2 : a.tags.includes('charge') ? e.radius + 0.5 : a.range * e.scale) + PLAYER_R;
    const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = hyp(dx, dz), gap = d - reach;
    const mt = a.proj ? 9 : a.move.t || a.active, v = a.proj ? shotV(a.proj, d - e.radius - 0.2) : a.move.dist / Math.max(1e-3, mt);
    const c = p.vel && p.state !== 'dodge' && d > 1e-3 ? clamp((p.vel.x * dx + p.vel.z * dz) / d, -CLOSE_MAX, CLOSE_MAX) : 0; // 다가오는 속도(+)
    const left = active ? 0 : Math.max(0, e.windup - e.atkT), rel = Math.max(0.5, v + c);
    let t = left + clamp((gap - c * left) / rel, 0, active ? Math.max(0, mt - e.atkT) : mt);
    if (!active && a.tells.flash) {
      const need = e.flashDone ? FLASH_LEAD - (e.atkT - e.flashAt) : FLASH_LEAD;
      if (t < need) {
        const l2 = gap - c * need <= 0 ? need : Math.min(need, (need * rel - gap) / Math.max(0.5, rel - c));
        if (l2 > left) { e.windup = e.atkT + l2; t = need; }
      }
    }
    const now = active ? e.windup + e.atkT : e.atkT;
    e.contactAt = this.time + t;
    e.contactDelay = Math.max(0, now + t - e.windup);
    if (!e.flashDone) e.flashAt = Math.max(0, Math.min(e.flashAt, now + t - FLASH_LEAD));
  },

  _endAttack(e) {
    const a = e.attack;
    e.cooldowns[a.id] = (a.cooldown || 0) * (e.phase2 ? SIG_PHASE.cdMul : 1);
    e.attack = null; e.atkPhase = null; e.fx.red = 0; e.again = 0; e.wantIn = false;
    this.tokens.release(e); e.token = false;
    // 공격 사이 틈(연출가): 몰린 플레이어·이완 단계에서는 다음 공격권을 잠깐 내주지 않는다
    const gp = this.game.sys?.director?.attackGap?.() || 0;
    if (gp > this._gapT) this._gapT = gp;
    e.atkCd = 0.7 + rnd() * 1.1;
    if (e.def.burrows && e.state === 'attack') { this._go(e, 'surface'); e.surfaceT = a.id === 'erupt' ? e.def.surfaceTime : Math.max(e.surfaceT, 0.9); return; }
    this._go(e, 'reposition');
    e.repT = 0.5 + rnd() * 0.6;
    e.repSide = rnd() < 0.5 ? 1 : -1;
  },

  _snd(name, e, vol = 1) {
    const g = this.game;
    g.events?.emit('enemy:sfx', { name, pos: e?.pos, enemy: e, kind: e?.kind });
    const A = g.audio;
    if (A?.hasSfx && A.hasSfx(name)) {
      let pan = 0, v = vol;
      if (e && g.player) {
        const d = e.pos.distanceTo(g.player.pos);
        v *= clamp(1 - d / 40, 0, 1);
        const yaw = g.rig?.viewYaw?.() ?? g.player.yaw;
        const dx = e.pos.x - g.player.pos.x, dz = e.pos.z - g.player.pos.z;
        pan = clamp(-(dx * Math.cos(yaw) - dz * Math.sin(yaw)) / (d || 1), -1, 1);
      }
      if (v > 0.02) A.sfx(name, { volume: v, pan, kind: e?.kind });
    }
  },

  _tipOr(e) { return e.tipPos.lengthSq() > 0 ? e.tipPos : _w.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z); },

  // ---------------------------------------------------------------- per-frame
  update(dt, game) {
    if (!this.rigs) return;
    const mode = game.mode;
    if (mode === 'loading' || mode === 'title') { this._hideAll(); return; }
    if (!this.ready) this._ensureSites();
    U_TIME.value += dt;
    this.frame++;
    const p = game.player;
    if (!p) return;
    const frozen = mode === 'paused' || !!game.ui?.modalOpen;
    const playing = mode === 'play' && p.state !== 'dead' && !(p.lockReason && p.lockReason !== 'grab');
    this._playing = playing;
    this._night = this._isNight();
    this._open = isOpen(game);
    this._siteT -= dt;
    if (this._siteT <= 0) { this._siteT = 0.5; this._manageSites(); }
    this._schedule(p, dt);
    if (!frozen) this._tactics(dt, p, playing, game);
    // 엔티티
    for (let i = frozen ? -1 : this.ents.length - 1; i >= 0; i--) {
      const e = this.ents[i];
      if (!e) continue;
      this._timers(e, dt);
      if (!e.inUse) continue;
      if (!e.active && e.alive) continue;
      if (!e.alive || e.awake) this._think(e, dt, p, playing);
      else {
        e.sleepAcc += dt;
        if ((this.frame + e.uid) % 8 === 0) { this._think(e, Math.min(0.25, e.sleepAcc), p, playing); e.sleepAcc = 0; }
      }
    }
    if (this.grabber && !frozen) this._grabUpdate(dt, p);
    if (!frozen) {
      if (this.pull) this._pullUpdate(dt, p);
      this.shots.update(dt, game.physics, p, playing, FLASH_LEAD, this._shotCb);
    }
    this._uiUpdate(dt);
    this._render();
    this._updateBurnTarget(p);
  },

  _hideAll() {
    for (const k in this.rigs) for (const m of this.rigs[k].meshes) { m.visible = false; m.count = 0; }
    if (this.tagMesh) this.tagMesh.visible = false;
    this.crackMesh.visible = false; this.moundMesh.visible = false;
    this.glints.pts.visible = false; this.glows.pts.visible = false;
    this.auras.pts.visible = false; this.markPts.pts.visible = false;
    if (this.eTag) this.eTag.mesh.visible = false;
    this.shots.hide();
  },

  /**
   * 첫 만남에서 멈칫하지 않게, 적의 모든 메시를 한 번 그릴 수 있는 상태로 만든다(셰이더·지오메트리·텍스처 올리기). 돌려받은 함수로 되돌린다.
   * 쓰지 않던 메시는 크기 0인 인스턴스 하나, 점은 검은색 하나라 화면에는 아무것도 보이지 않는다. 이미 그려지던 것은 건드리지 않는다.
   * 적·상태·사건·저장은 바꾸지 않는다. 되돌리기 전에 다시 부르면 같은 함수를 준다. 두 모드 공용.
   */
  prewarm() {
    if (!this.rigs) return null;
    if (this._prewarmed) return this._prewarmed;
    const undo = [];
    const mesh = (m) => {
      if (!m || (m.visible && m.count > 0)) return;
      const a = m.instanceMatrix.array, old = a.slice(0, 16), count = m.count, visible = m.visible;
      a.fill(0, 0, 16); m.count = 1; m.visible = true; m.instanceMatrix.needsUpdate = true;
      undo.push(() => { a.set(old, 0); m.count = count; m.visible = visible; m.instanceMatrix.needsUpdate = true; });
    };
    const points = (P) => {
      if (P.pts.visible) return;
      const old = P.col.slice(0, 3), n = P.g.drawRange.count;
      P.col.fill(0, 0, 3); P.g.setDrawRange(0, 1); P.pts.visible = true; P.g.attributes.color.needsUpdate = true;
      undo.push(() => { P.col.set(old, 0); P.g.setDrawRange(0, n); P.pts.visible = false; P.g.attributes.color.needsUpdate = true; });
    };
    for (const k in this.rigs) this.rigs[k].meshes.forEach(mesh);
    for (const m of [this.tagMesh, this.crackMesh, this.moundMesh, this.eTag?.mesh, this.shots.mesh]) mesh(m);
    for (const P of [this.glints, this.glows, this.auras, this.markPts]) points(P);
    return (this._prewarmed = () => { this._prewarmed = null; while (undo.length) undo.pop()(); });
  },

  _schedule(p, dt) {
    const aw = this._awake;
    aw.length = 0;
    for (const e of this.ents) {
      const dx = e.pos.x - p.pos.x, dy = e.pos.y - p.pos.y, dz = e.pos.z - p.pos.z;
      e.dist = Math.sqrt(dx * dx + dz * dz + dy * dy * 0.25);
      e.active = e.dist <= AI.inactiveDist || this.grabber === e;
      e.awake = false;
      if (e.alive && e.active && (e.dist <= AI.sleepDist || e.aggro)) aw.push(e);
    }
    aw.sort(byWake);
    const n = Math.min(AI.maxActive, aw.length);
    for (let i = 0; i < n; i++) aw[i].awake = true;
    // 떠도는 비영속 적 정리(150 m 밖 60초)
    for (let i = this.ents.length - 1; i >= 0; i--) {
      const e = this.ents[i];
      if (!e.site && !e.persistent && e.dist > 150) { e.farT = (e.farT || 0) + dt; if (e.farT > 60) this._free(e); } else e.farT = 0;
    }
  },

  _timers(e, dt) {
    if (e.fx.hit > 0) e.fx.hit = Math.max(0, e.fx.hit - dt * 7);
    if (e.fx.flash > 0) e.fx.flash = Math.max(0, e.fx.flash - dt * 10);
    if (e.alive) {
      if (e.kind === 'seedbug' && e.def.grows) {
        e.age += dt;
        if (e.age >= AI.seedGrow && !e.aggro) {
          const x = e.pos.x, z = e.pos.z, y = e.pos.y, reg = e.region;
          this._free(e);
          this.spawn('chaff', x, z, { y, region: reg, emerge: true, silent: true });
          return;
        }
      }
      if (e._execFallback > 0) {
        e._execFallback -= dt;
        if (e._execFallback <= 0) { e._execFallback = 0; this._hit(e, { dmg: Math.max(40, e.hpMax * 0.45), poiseDmg: 0, kind: 'execute' }); }
      }
    } else if (e.state === 'corpse') {
      e.corpseT += dt;
      if (e.corpseT >= AI.corpseHatch) {
        const ci = this.corpses.indexOf(e); if (ci >= 0) this.corpses.splice(ci, 1);
        this._hatch(e);
        this._go(e, 'ash');
      }
    }
  },

  _sense(e, p) {
    const g = this.game;
    const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z, dy = p.pos.y - e.pos.y;
    const dist = hyp3(dx, dz, dy * 0.6);
    if (dist > 60) return null;
    const angleDeg = ST.angDiff(e.yaw, Math.atan2(dx, dz)) / D2R;
    const def = e.def;
    let los = true;
    if (def.sense.sight && !def.sense.soundOnly && dist < (def.sense.sight * SENSE.lanternMul + 1)) {
      los = ST.lineOfSight(e.pos.x, e.pos.y + e.height * 0.85, e.pos.z, p.pos.x, p.pos.y + 1.3, p.pos.z, g.physics);
    }
    let smellMul = 1;
    if (e.kind === 'reaper') {
      const st = g.state;
      if (st?.flags?.['job.chaff'] || st?.origin?.job === 'chaff') smellMul *= 0.3;
      smellMul *= g.sys?.stats?.derived?.reaperDetectMul ?? 1;
    }
    const r = senseCheck(def, {
      dist, angleDeg, los, lantern: !!p.lantern, night: this._night, noise: p.noise || 0,
      sugar: g.state?.sugar || 0, smellMul,
    });
    if (e.kind === 'reaper' && smellMul < 1 && r.seen && dist > def.sense.sight * smellMul) r.seen = false;
    r.any = r.seen || r.heard || r.smelled || r.felt;
    r.dist = dist;
    return r;
  },

  _think(e, dt, p, playing) {
    e.stateT += dt;
    for (const k in e.cooldowns) if (e.cooldowns[k] > 0) e.cooldowns[k] -= dt;
    // 공격 간격: 연출가 배율(압박) × 지휘 받는 중 × 신속. 피해·체력은 건드리지 않는다.
    if (e.atkCd > 0) e.atkCd -= dt * this._aggr * (e.cmdT > 0 ? 1.43 : 1) * (e.bondT > 0 ? AFFIXES.bond.cdRate : 1) / e.cdMul;
    if (e.cmdT > 0) e.cmdT -= dt;
    if (e.bondT > 0) e.bondT -= dt;
    if (e.openT > 0) e.openT -= dt;
    if (e.cueT2 > 0) e.cueT2 -= dt;
    if (e.trickCd > 0) e.trickCd -= dt;
    if (e.iframe > 0) e.iframe -= dt;
    if (e.dodgeCd > 0) e.dodgeCd -= dt;
    if (e.executing > 0) e.executing -= dt;
    e.lastHitT += dt;
    if (e.alive && !e.broken) e.poise = decayPoise(e.poise, e.lastHitT, dt);
    const def = e.def;
    const pdx = p.pos.x - e.pos.x, pdz = p.pos.z - e.pos.z;
    const pd = hyp(pdx, pdz);
    const toP = Math.atan2(pdx, pdz);
    _des.set(0, 0, 0);
    let speed = 0, face = null, turn = def.turn, opts = null;

    // 감각(0.2초 주기)
    if (e.alive) {
      e.senseT -= dt;
      if (e.senseT <= 0) {
        e.senseT = 0.2;
        const r = playing && !e.dormant ? this._sense(e, p) : null;
        // 동료(A11 aggroTargets): 등불을 든 동료는 밤에 주의를 끈다 → 그쪽으로 경계하다가 낙과를 찾는다.
        if (playing && !e.dormant && !e.aggro && !(r && r.any) && (this.frame + e.uid) % 3 === 0) this._companionPull(e);
        if (r && r.any) {
          e.awareT = 0;
          if (!def.blind || r.heard) e.lastSeen.copy(p.pos);
          if (!e.aggro && e.state !== 'flee' && !(e.state === 'return' && e.stateT < 2)) {
            if (r.seen || e.alertT > 0.5 || r.smelled) this._aggro(e);
            else if (e.state !== 'alert' && e.state !== 'buried' && e.state !== 'under') { this._go(e, 'alert'); e.alertT = 0.01; }
            else if (e.state === 'buried' || e.state === 'under') this._aggro(e);
          }
        } else e.awareT += 0.2;
      }
      if (e.state === 'alert') e.alertT += dt;
      // 대상이 사라졌을 때
      if (e.aggro && !playing && e.state !== 'grab') { this._toReturn(e); }
    }

    if (e.shotCd > 0) e.shotCd -= dt * this._aggr;
    // 숨은 우두머리: 체력이 절반이 되면 한 번 포효하고 공격 목록이 바뀐다. 휘두르는 도중에는 그 동작이 끝난 뒤에 한다.
    if (e.sig && !e.phase2 && e.alive && e.aggro && e.hp <= e.hpMax * SIG_PHASE.at && !e.broken && e.executing <= 0 && e.state !== 'grab' && e.atkPhase !== 'windup' && e.atkPhase !== 'active') this._enrage(e);

    switch (e.state) {
      // ------------------------------------------------ passive / patrol
      case 'idle': {
        e.idleT = (e.idleT ?? 3 + rnd() * 4) - dt;
        if (e.idleT <= 0 && !def.burrowStart) {
          e.idleT = undefined;
          const a = rnd() * TAU, r = 2 + rnd() * 6;
          e.goal.set(e.home.x + Math.cos(a) * r, e.home.y, e.home.z + Math.sin(a) * r);
          this._go(e, 'patrol');
        }
        this._cue(e, dt, p);
        break;
      }
      case 'patrol': {
        ST.arrive(e, e.goal.x, e.goal.z, def.walk, 1.5, _des, 0.4);
        speed = def.walk;
        if (hyp(e.goal.x - e.pos.x, e.goal.z - e.pos.z) < 0.6 || e.stateT > 12) this._go(e, 'idle');
        this._cue(e, dt, p);
        break;
      }
      case 'alert': {
        face = Math.atan2(e.lastSeen.x - e.pos.x, e.lastSeen.z - e.pos.z);
        if (e.stateT > 0.5) ST.arrive(e, e.lastSeen.x, e.lastSeen.z, def.walk, 2, _des, 1);
        if (e.stateT > 4) { e.alertT = 0; this._go(e, 'search'); }
        break;
      }
      case 'buried': { this._cue(e, dt, p); break; }
      case 'emerge': {
        const k = clamp(e.stateT / 1.2, 0, 1);
        e.yOff = lerp(-1.1, 0, easeOut(k));
        face = toP;
        if (k >= 1) { e.yOff = 0; this._go(e, e.aggro ? 'chase' : 'idle'); }
        break;
      }
      // ------------------------------------------------ combat movement
      case 'chase': {
        if (e.passive) { this._passiveMove(e, p, pd, dt); break; }
        const tx = def.blind ? e.lastSeen.x : p.pos.x, tz = def.blind ? e.lastSeen.z : p.pos.z;
        const td = hyp(tx - e.pos.x, tz - e.pos.z);
        if (e.pos.distanceTo(e.home) > e.leash && pd > 6) { this._toReturn(e); break; }
        if (e.awareT > SENSE.loseTime && pd > 5) { this._go(e, 'search'); break; }
        if (def.blind && td < 1.2 && e.awareT > 0.6) { this._go(e, 'search'); break; }
        if (this._open && this._noWay(e, p, pd, dt)) break;
        const run = def.blind ? (e.awareT < 1 ? def.speed : def.walk) : def.speed;
        ST.seek(e, tx, tz, run, _des);
        speed = run;
        face = def.backward ? Math.atan2(tx - e.pos.x, tz - e.pos.z) + Math.PI : Math.atan2(tx - e.pos.x, tz - e.pos.z);
        if (!def.blind && pd <= e.strafeR + 0.8) this._go(e, 'strafe');
        else if (def.blind && pd <= e.strafeR + 0.5 && e.awareT < 0.5) this._go(e, 'strafe');
        if ((def.charge || e.sig) && pd > 5 && pd < 13) this._tryAttack(e, p, pd, toP);
        if (this._open && e.state === 'chase') this._tryShot(e, p, pd);
        break;
      }
      case 'strafe': {
        if (e.passive) { this._passiveMove(e, p, pd, dt); break; }
        if (pd > e.strafeR + 3.5) { this._go(e, 'chase'); break; }
        if (e.pos.distanceTo(e.home) > e.leash + 8) { this._toReturn(e); break; }
        if (def.blind && e.awareT > 2.5) { this._go(e, 'search'); break; }
        if (this._open && this._noWay(e, p, pd, dt)) break;
        // 겁 많은 종류: 체력이 바닥나면 한 번 주춤했다가(달아나지 않는다) 거리를 두고 틈을 노린다
        if (def.coward > 0 && !e.fled && !e.isElite && e.hp < e.hpMax * def.coward && this._aggroN > 1) {
          e.fled = true; this.tokens.release(e); e.token = false; e.skirmish = true; e.patience = 0;
          this._dropCaller(e);
          this._waver(e, 1.2 + rnd() * 0.6);
          break;
        }
        if (e.caller && this._callStep(e, dt, pd)) break;
        e.strafeT -= dt;
        if (e.strafeT <= 0) { e.strafeT = 2 + rnd() * 2.5; if (rnd() < 0.55) e.strafeSign *= -1; }
        speed = def.walk * 1.15;
        // 공격할 차례에 파고들 때는 걸음을 재촉한다(연출가 압박 배율 반영)
        if (e.wantIn && e.atkCd <= 0.4 && pd > def.pressR + 0.3) speed = Math.min(def.speed, speed + (def.speed - def.walk) * 0.5) * clamp(this._aggr, 0.8, 1.25);
        if (def.pack) this._packMove(e, p, pd, dt);
        else if (def.sidestep) {
          // 게: 몸은 대상을 향한 채 옆으로
          const rx = -Math.cos(toP), rz = Math.sin(toP);
          const radial = clamp((pd - this._pressOr(e, e.strafeR)) * 0.8, -1, 1);
          _des.set(rx * e.strafeSign * speed + Math.sin(toP) * radial * speed, 0, rz * e.strafeSign * speed + Math.cos(toP) * radial * speed);
        } else this._roleMove(e, p, speed);
        face = def.backward ? toP + Math.PI : toP;
        this._special(e, p, pd, dt);
        if (e.state !== 'strafe') break;
        e.decideT -= dt;
        if (e.decideT <= 0) {
          e.decideT = 0.25;
          e.wantIn = !def.pack && this._roleReady(e, p, pd);
          if (def.pack || e.wantIn) this._tryAttack(e, p, pd, toP);
          if (this._open && e.state === 'strafe') this._tryShot(e, p, pd);
        }
        break;
      }
      case 'engage': {
        const a = e.pending;
        if (!a || e.stateT > 2.6 || pd > a.reach + 6) { this.tokens.release(e); e.token = false; e.pending = null; this._go(e, 'strafe'); break; }
        if (this._open && this._noWay(e, p, pd, dt)) break;
        const startD = a.proj || a.drawR ? a.reach : a.move.dist > 1.2 ? a.reach * 0.85 : a.range * 0.85 + PLAYER_R + e.radius * 0.3;
        face = toP;
        if (e.feintWait > 0) { e.feintWait -= dt; break; } // 속임 동작을 푼 직후의 짧은 틈
        if (pd <= startD && Math.abs(ST.angDiff(e.yaw, toP)) < 0.6) { e.pending = null; this._beginAttack(e, a); break; }
        if (e.rushT > 0) e.rushT -= dt;
        if (pd > startD) { const sp = def.speed * (e.rushT > 0 ? 1.3 : 1); ST.seek(e, p.pos.x, p.pos.z, sp, _des); speed = sp; }
        turn = def.turn * 1.4;
        this._special(e, p, pd, dt);
        break;
      }
      case 'hold': {
        // 닿을 길이 없는 상대: 벽을 밀지 않고 물러나 지켜본다
        if (e.pos.distanceTo(e.home) > e.leash + 8) { this._toReturn(e); break; }
        if (e.awareT > SENSE.loseTime) { this._go(e, 'search'); break; }
        const far = hyp(p.pos.x - e.wayX, p.pos.z - e.wayZ) > NOWAY.moved;
        if (far || e.stateT > NOWAY.retry) { e.wayT = far ? 0 : NOWAY.after - NOWAY.again; e.wayBest = pd; e.wayX = p.pos.x; e.wayZ = p.pos.z; this._go(e, 'chase'); break; }
        face = def.backward ? toP + Math.PI : toP;
        if (pd < e.holdR && e.stateT < 8) { speed = def.walk * 1.4; ST.flee(e, p.pos.x, p.pos.z, speed, _des); }
        this._cue(e, dt, p);
        this._tryShot(e, p, pd);
        break;
      }
      case 'rage': {
        face = toP;
        e.fx.hit = Math.max(e.fx.hit, 0.35 + Math.sin(e.stateT * 40) * 0.3);
        if (e.stateT >= SIG_PHASE.roar) { e.atkCd = 0.2; this._go(e, e.aggro ? 'strafe' : 'idle'); }
        break;
      }
      case 'attack': { const r = this._attackStep(e, p, dt, pd, toP); face = r.face; turn = r.turn; speed = r.speed; opts = r.opts; break; }
      case 'reposition': {
        e.repT -= dt * this._aggr;
        face = toP;
        const bx = -Math.sin(toP), bz = -Math.cos(toP), sx = -Math.cos(toP) * e.repSide, sz = Math.sin(toP) * e.repSide;
        const back = pd < e.strafeR ? 1 : 0.2;
        _des.set((bx * back + sx * 0.7) * def.walk * 1.2, 0, (bz * back + sz * 0.7) * def.walk * 1.2);
        speed = def.walk;
        this._special(e, p, pd, dt);
        if (e.state === 'reposition' && e.repT <= 0) this._go(e, 'strafe');
        break;
      }
      case 'stagger': {
        e.stunT -= dt;
        e.vel.multiplyScalar(Math.exp(-6 * dt));
        _des.set(0, 0, 0);
        if (e.stunT <= 0) this._go(e, e.aggro ? 'strafe' : 'idle');
        break;
      }
      case 'stunned': {
        e.stunT -= dt;
        if (e.stunT <= 0) this._go(e, e.aggro ? 'strafe' : 'idle');
        break;
      }
      case 'broken': {
        if (e.executing <= 0) e.brokenT -= dt;
        if (e.brokenT <= 0) { e.broken = false; e.flipped = false; e.poise = 0; this._go(e, e.aggro ? 'strafe' : 'idle'); }
        break;
      }
      case 'grab': { face = toP; break; }
      case 'dodge': {
        const k = e.stateT / e.dodgeDur;
        const v = (e.dodgeDist / e.dodgeDur) * 1.6 * Math.max(0, 1 - k) ** 0.6;
        _des.set(e.dodgeX * v, 0, e.dodgeZ * v);
        opts = MOVE_FAST;
        face = toP;
        if (k >= 1) this._go(e, 'strafe');
        break;
      }
      case 'drink': {
        face = toP;
        ST.flee(e, p.pos.x, p.pos.z, def.walk * 0.6, _des);
        if (e.stateT >= 1.2) { e.hp = Math.min(e.hpMax, e.hp + e.hpMax * 0.4); e.flasks--; this.game.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 1.2, e.pos.z), 8, '#c9c6bb', 0.8, 1.2, 0.6); this._go(e, 'strafe'); }
        break;
      }
      case 'call': {
        // 증원 호출: 서서 운다. 그 전에 쓰러뜨리거나 경직시키면 아무도 오지 않는다.
        face = toP;
        if (e.stateT >= TACTICS.callTime) {
          this._called = true; e.caller = false; this._caller = null;
          this.game.events?.emit('enemy:called', { enemy: e, pos: e.pos });
          this._go(e, 'strafe');
        }
        break;
      }
      case 'waver': {
        // 사기가 꺾여 주춤한다: 뒷걸음질만 하고 공격하지 않는다
        e.fleeT -= dt;
        face = toP;
        _des.set(-Math.sin(toP) * def.walk * 0.5, 0, -Math.cos(toP) * def.walk * 0.5);
        speed = def.walk;
        if (e.fleeT <= 0) this._go(e, e.aggro ? 'strafe' : 'idle');
        break;
      }
      case 'regroup': {
        e.fleeT -= dt;
        ST.flee(e, p.pos.x, p.pos.z, def.speed * 0.9, _des); speed = def.speed;
        face = Math.atan2(_des.x, _des.z);
        if (e.fleeT <= 0 || pd > 11) { e.skirmish = true; e.role = 'skirmish'; e.patience = 0; this._go(e, 'strafe'); }
        break;
      }
      case 'flee': {
        e.fleeT -= dt;
        ST.flee(e, p.pos.x, p.pos.z, def.speed * 0.8, _des); speed = def.speed;
        face = Math.atan2(_des.x, _des.z);
        if (e.fleeT <= 0) this._go(e, 'return');
        break;
      }
      case 'search': {
        const gx = e.lastSeen.x, gz = e.lastSeen.z;
        const gdist = hyp(gx - e.pos.x, gz - e.pos.z);
        if (gdist > 1.2 && e.stateT < 8) { ST.arrive(e, gx, gz, def.walk * 1.3, 2, _des); speed = def.walk; face = Math.atan2(gx - e.pos.x, gz - e.pos.z); }
        else { face = e.yaw + Math.sin(e.stateT * 1.3) * 0.08; e.searchT = (e.searchT || 0) + dt; }
        if ((e.searchT || 0) > SENSE.searchTime) { e.searchT = 0; e.aggro = false; this._go(e, 'return'); }
        if (e.awareT < 0.25 && e.stateT > 0.3) { e.searchT = 0; this._aggro(e); this._go(e, 'chase'); }
        break;
      }
      case 'return': {
        e.aggro = false;
        ST.arrive(e, e.home.x, e.home.z, def.walk * 1.4, 2, _des, 0.6);
        speed = def.walk;
        e.hp = Math.min(e.hpMax, e.hp + e.hpMax * SENSE.regenPerSec * dt);
        e.poise = 0;
        if (hyp(e.home.x - e.pos.x, e.home.z - e.pos.z) < 1.5 || e.stateT > 30) {
          if (def.burrowStart) { this._go(e, 'buried'); e.hidden = true; e.hp = e.hpMax; }
          else this._go(e, 'idle');
        }
        break;
      }
      // ------------------------------------------------ mole
      case 'under': {
        e.hidden = true;
        if (e.aggro) {
          if (e.pos.distanceTo(e.home) > e.leash && pd > 6) { e.aggro = false; e.goal.copy(e.home); }
          const tx = e.lastSeen.x, tz = e.lastSeen.z;
          const td = hyp(tx - e.pos.x, tz - e.pos.z);
          ST.seek(e, tx, tz, def.under, _des); speed = def.under;
          face = Math.atan2(tx - e.pos.x, tz - e.pos.z);
          opts = MOVE_UNDER;
          e.underT += dt;
          if ((td < 1.2 || e.underT > 4.5) && e.atkCd <= 0 && playing) {
            if (this.tokens.request(e)) { e.token = true; e.underT = 0; this._startAttack(e, e.attackById.erupt); }
          }
          if (e.awareT > SENSE.loseTime + 3) { e.aggro = false; }
        } else {
          ST.arrive(e, e.home.x, e.home.z, def.walk, 2, _des, 0.8); speed = def.walk; opts = MOVE_UNDER;
          this._cue(e, dt, p);
        }
        break;
      }
      case 'surface': {
        e.surfaceT -= dt;
        face = toP;
        if (e.surfaceT <= 0 || !e.aggro) { this._go(e, 'dig'); break; }
        if (pd < 3 && e.atkCd <= 0) this._tryAttack(e, p, pd, toP);
        break;
      }
      case 'dig': {
        const k = clamp(e.stateT / 0.7, 0, 1);
        e.yOff = -k * 1.0;
        if (k >= 0.4) e.hidden = true;
        if (k >= 1) { e.yOff = 0; e.underT = 0; this._go(e, 'under'); this._snd('enemyBurrow', e); }
        break;
      }
      // ------------------------------------------------ death
      case 'volatile': {
        // 폭발 접사: 쓰러진 몸이 붉은 결로 부풀다가 터진다(튕겨내기 불가 = 붉은 결, 범위는 바닥 균열로 보인다)
        const A = AFFIXES.volatile;
        const k = clamp(e.stateT / A.fuse, 0, 1);
        this._deathPose(e, easeInOut(Math.min(1, k * 2)));
        e.fx.red = Math.min(1, 0.3 + k);
        e.scale = e.scale0 * (1 + 0.3 * k * k);
        e.atkK = k;
        if (k >= 1) { e.fx.red = 0; this._explode(e); this._go(e, 'ash'); }
        return this._finishMotion(e, dt, 0, null, 0);
      }
      case 'dying': {
        const k = clamp(e.stateT / 0.9, 0, 1);
        this._deathPose(e, easeInOut(k));
        if (k >= 1) {
          if (e.noCorpse) this._go(e, 'ash');
          else { this._go(e, 'corpse'); e.corpseT = 0; this.corpses.push(e); }
        }
        return this._finishMotion(e, dt, 0, null, 0);
      }
      case 'corpse': this._deathPose(e, 1); return;
      case 'burning': case 'ash': {
        const dur = e.state === 'burning' ? 1.4 : 1.2;
        const k = clamp(e.stateT / dur, 0, 1);
        e.fx.dis = k;
        if (e.state === 'burning' && rnd() < dt * 18) this.game.fx?.emit?.(_v.set(e.pos.x + (rnd() - 0.5) * 0.8, e.pos.y + 0.3, e.pos.z + (rnd() - 0.5) * 0.8), 2, rnd() < 0.6 ? '#ff7a2a' : '#6b625a', 0.6, 2.2, 0.9);
        if (k >= 1) this._free(e);
        return;
      }
    }
    if (!e.alive || !e.inUse) return;
    // 행동 전이 직후 상태가 바뀌었으면 이번 프레임 이동은 그대로 적용
    this._finishMotion(e, dt, speed, face, turn, opts, p, pd);
  },

  // ---------------------------------------------------------------- 무리 전술 · 습관 대응 (docs/FUN_AI.md)
  /** 프레임마다: 연출가 값 반영, 교전 시간, 습관 기억 감쇠, 역할 배정, 호출 담당, 헛친 강공격 감지 */
  _tactics(dt, p, playing, game) {
    this.time += dt;
    const D = game.sys?.director;
    this.tokens.max = D?.tokens ? D.tokens() : AI.tokens;
    // 공격 사이 틈: 남은 동안에는 새 공격권을 내주지 않는다(이미 시작한 공격은 그대로 끝난다)
    if (this._gapT > 0) { this._gapT -= dt; if (this.tokens.max > this.tokens.count) this.tokens.max = this.tokens.count; }
    this._aggr = D?.aggression ? D.aggression() : 1;
    for (let i = 0; i < this.marks.length; i++) if (this.marks[i].t > 0) this.marks[i].t -= dt;
    const aw = this._awake;
    let n = 0, thr = 0;
    for (let i = 0; i < aw.length; i++) { const e = aw[i]; if (e.aggro && !e.passive) { n++; thr += e.isElite ? 2 : e.def.hp >= 100 ? 1 : 0.6; } }
    this.aggroCount = n; this._aggroN = n; this.threat = thr;
    if (n > 0) { this._fightT += dt; this._calmT = 0; }
    else { this._calmT += dt; if (this._fightT > 0 && this._calmT > TACTICS.fightReset) this._endFight(); }
    const h = this.habit, k = 1 - dt * 0.6931 / TACTICS.habitHalfLife;
    h.dodge *= k; h.parry *= k; h.block *= k;
    if (h.style && n > 0) this._trickT += dt; // 한 가지 방어만 쓰는 동안 습관 대응 시계가 찬다
    if (this._punishCd > 0) this._punishCd -= dt;
    if (this._trickCd > 0) this._trickCd -= dt;
    // 헛친 강공격: 후딜에 들어갔는데 아무도 안 맞았다
    const pa = p.attack;
    if (pa && pa !== this._whiff && pa.kind === 'heavy' && pa.phase === 'recovery') { this._whiff = pa; if (!pa.hitIds || pa.hitIds.size === 0) this._punish('whiff'); }
    this._roleT -= dt;
    if (this._roleT > 0 || n === 0 || !playing) return;
    this._roleT = TACTICS.roleEvery;
    this._diff = D?.difficulty ?? difficultyOf(chapterEq(game), game.physics?.interior ? 5 : regionAt(p.pos.x, p.pos.z), game.state?.ledger?.clock || 0);
    h.style = habitStyle(h);
    if (h.style !== this._trickStyle) { this._trickStyle = h.style; this._trickT = h.style ? this._trickEvery() * TACTICS.trickFirst : 0; }
    assignRoles(aw, aw.length, p.lockTarget);
    // 증원 호출 담당: 무리가 3체 이상이고 연출가가 허락할 때, 가장 뒤에 있는 하나
    if (!this._caller && !this._called && n >= TACTICS.callGroup && this._fightT > 1.5 && D?.allowCall?.()) {
      let best = null;
      for (let i = 0; i < aw.length; i++) { const e = aw[i]; if (e.aggro && e.def.caller && !e.isElite && !e.leader && !e.tutorial && !e.split && e.role !== 'front' && (e.state === 'strafe' || e.state === 'chase') && (!best || e.dist > best.dist)) best = e; }
      if (best) { this._caller = best; best.caller = true; best.role = 'caller'; best.callT = lerp(TACTICS.callDelayMax, TACTICS.callDelayMin, this._diff); }
    }
    // 지휘 접사: 주변 적을 재촉한다(지휘자가 쓰러지면 0.8초 안에 풀린다)
    for (let i = 0; i < aw.length; i++) {
      const c = aw[i];
      if (!c.command || !c.alive) continue;
      const r2 = AFFIXES.command.radius * AFFIXES.command.radius;
      for (let j = 0; j < aw.length; j++) { const o = aw[j]; if (o !== c && o.alive && (o.pos.x - c.pos.x) ** 2 + (o.pos.z - c.pos.z) ** 2 < r2) o.cmdT = 0.8; }
    }
    // 결속 접사: 곁의 적 하나와 짝을 맺고, 6 m 안에 붙어 있는 동안 둘 다 단단해지고 빨라진다. 짝이 쓰러지면 끊긴다.
    for (let i = 0; i < aw.length; i++) {
      const c = aw[i];
      if (!c.bond || !c.alive || c.bondDone) continue;
      let m = c.bondMate;
      if (m && (!m.alive || !m.inUse || m.bondOf !== c)) { this._unbond(c); c.bondDone = true; continue; }
      if (!m) {
        const B = AFFIXES.bond;
        let bs = B.seek * B.seek;
        for (let j = 0; j < aw.length; j++) {
          const o = aw[j];
          if (o === c || !o.alive || o.isElite || o.passive || o.bondOf || o.def.burrows) continue;
          const d2 = (o.pos.x - c.pos.x) ** 2 + (o.pos.z - c.pos.z) ** 2 - (c.packId && o.packId === c.packId ? 36 : 0);
          if (d2 < bs) { bs = d2; m = o; }
        }
        if (!m) continue;
        c.bondMate = m; m.bondOf = c;
        game.events?.emit('enemy:bond', { enemy: c, mate: m });
      }
      const r2 = AFFIXES.bond.radius * AFFIXES.bond.radius;
      if ((m.pos.x - c.pos.x) ** 2 + (m.pos.z - c.pos.z) ** 2 < r2) { c.bondT = 0.8; m.bondT = 0.8; }
    }
  },
  _trickEvery() { return lerp(TACTICS.trickEvery[0], TACTICS.trickEvery[1], this._diff); },

  _endFight() {
    const h = this.habit;
    h.dodge = 0; h.parry = 0; h.block = 0; h.style = null;
    this._fightT = 0; this._called = false;
    this._trickT = 0; this._trickStyle = null;
    if (this._caller) { this._caller.caller = false; this._caller = null; }
    if (this.ents) for (const e of this.ents) e.trick = null;
  },
  /** 새 게임·불러오기: 교전 기억(습관·호출·응징 간격·공격권·틈·표식)을 모두 지운다 */
  _resetFight() {
    this._endFight();
    this._releaseGrab(false);
    this.tokens.clear();
    this._punishCd = 0; this._trickCd = 0; this._gapT = 0; this._whiff = null; this._moraleAt = -99;
    this.pull = null; this.shots?.clear();
    this._calmT = 99; this._roleT = 0; this.aggroCount = 0; this._aggroN = 0; this.threat = 0;
    if (this.marks) for (let i = 0; i < this.marks.length; i++) this.marks[i].t = 0;
  },

  /** 방어 습관 기록(교전 중에만). kind: 'dodge'|'parry'|'block' */
  _onHabit(kind, w) { if (this._aggroN > 0) this.habit[kind] += w; },
  /** 현재 습관 요약(디버그·검사용) */
  habitInfo() { const h = this.habit; return { dodge: +h.dodge.toFixed(2), parry: +h.parry.toFixed(2), block: +h.block.toFixed(2), style: h.style }; },

  /** 병을 마시거나 강공격을 헛쳤다: 가까운 공격권 보유자(없으면 가장 가까운 적)가 달려든다. 공격 자체는 예고를 그대로 거친다. */
  _punish(why) {
    if (!this._playing || this._punishCd > 0 || this._aggroN <= 0) return null;
    // 이완 단계와 몰린 플레이어에게는 달려들지 않는다
    const D = this.game.sys?.director;
    if (D && (D.phase === 'relief' || D.struggling || this._gapT > 0)) return null;
    this._punishCd = 1.5;
    if (this.rng() > lerp(TACTICS.punishChance[0], TACTICS.punishChance[1], this._diff)) return null;
    const aw = this._awake;
    let best = null, bs = Infinity;
    for (let i = 0; i < aw.length; i++) {
      const e = aw[i];
      if (!e.aggro || e.passive || e.attack || e.def.burrows || e.dist > TACTICS.punishRange) continue;
      if (e.state !== 'strafe' && e.state !== 'reposition' && e.state !== 'engage') continue;
      const sc = e.dist - (e.token ? 3 : 0);
      if (sc < bs) { bs = sc; best = e; }
    }
    if (!best) return null;
    if (!best.token) { if (!this.tokens.request(best)) return null; best.token = true; }
    let a = best.pending || pickAttack(best, { dist: best.dist, behind: false, cooldowns: best.cooldowns });
    if (!a) { for (const x of best.attacks) if (!x.followOnly && x.weight > 0 && !x.tags.includes('behind') && (!a || x.reach > a.reach)) a = x; }
    if (!a) { this.tokens.release(best); best.token = false; return null; }
    best.pending = a; best.atkCd = 0; best.rushT = 1.5;
    this._go(best, 'engage');
    this._punishCd = TACTICS.punishCd / this._aggr;
    this.game.events?.emit('enemy:punish', { enemy: best, why });
    this._snd('growl', best, 0.7);
    return best;
  },

  /** 역할별 측면 이동. front·support: 원 궤도, flank: 플레이어 등 뒤 호로, skirmish·caller: 바깥 궤도 */
  _roleMove(e, p, speed) {
    const role = e.role;
    if (role === 'flank') {
      const back = p.yaw + Math.PI + e.flankSide * 0.7;
      const cur = Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
      const diff = ST.angDiff(cur, back);
      if (Math.abs(diff) > 0.3 && !e.wantIn) ST.circle(e, p.pos.x, p.pos.z, e.strafeR, diff > 0 ? -1 : 1, Math.min(e.def.speed * 0.85, e.def.walk * 2.2), _des);
      else ST.circle(e, p.pos.x, p.pos.z, this._pressOr(e, e.strafeR - 0.4), e.strafeSign, e.wantIn ? speed : speed * 0.4, _des);
    } else if (role === 'skirmish' || role === 'caller') ST.circle(e, p.pos.x, p.pos.z, this._pressOr(e, e.strafeR + (role === 'caller' ? 3 : 2.2)), e.strafeSign, speed, _des);
    else ST.circle(e, p.pos.x, p.pos.z, this._pressOr(e, e.strafeR + (role === 'support' ? 0.8 : 0)), e.strafeSign, speed, _des);
  },
  /** 공격할 차례(역할이 허락하고, 간격이 찼고, 공격권이 남았으면)에는 파고드는 거리, 아니면 r */
  _pressOr(e, r) {
    if (e.sig) { // 우두머리: 고유 공격이 돌아왔으면 그 거리에 머문다(붙어 버리면 쓸 자리가 없다)
      const m = e.attackById[e.sig.main];
      if (m.minRange > 2 && !(e.cooldowns[m.id] > 0)) return Math.max(r, m.minRange + 1);
    }
    return e.wantIn && e.atkCd <= 0.4 && (e.token || this.tokens.count < this.tokens.max) ? Math.min(r, e.def.pressR) : r;
  },

  /** 플레이어가 다른 데 묶여 있는가(다른 적을 치는 중, 병, 경직) */
  _playerCommitted(p, e) {
    const st = p.state;
    if (st === 'flask' || st === 'hitstun' || st === 'knockdown') return true;
    const a = p.attack;
    if (!a) return false;
    if (p.lockTarget) return p.lockTarget !== e;
    return Math.abs(ST.angDiff(p.yaw, Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z))) > 60 * D2R;
  },

  /** 역할이 지금 공격을 걸어도 되는가(0.25초마다). front·support는 늘 가능, flank·skirmish는 빈틈이나 인내심. */
  _roleReady(e, p, pd) {
    const role = e.role;
    if (!role || role === 'front' || role === 'support') return true;
    e.patience += 0.25;
    if (role === 'caller') return pd < 2.6;
    const committed = this._playerCommitted(p, e);
    if (role === 'flank') {
      if (committed) return true;
      const off = Math.abs(ST.angDiff(p.yaw, Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z)));
      return (off > 115 * D2R && pd < e.strafeR + 1) || e.patience > TACTICS.flankPatience / this._aggr;
    }
    return committed || pd < 2 || e.patience > TACTICS.skirmishPatience / this._aggr;
  },

  /** 호출 담당: 때가 되면 멈춰 서서 운다(enemy:call). 끝까지 울면 enemy:called → 연출가가 증원을 판단한다. */
  _callStep(e, dt, pd) {
    if (this._called || this._caller !== e) { e.caller = false; return false; }
    e.callT -= dt;
    if (e.callT > 0 || pd < 2.4) return false;
    // 울기 직전에 한 번 더 묻는다: 지금 아무도 올 수 없으면(이완·몰림·예산·장소) 울지 않고 담당에서 내린다
    const D = this.game.sys?.director;
    if (D?.allowCall && !D.allowCall()) { this._dropCaller(e); return false; }
    e.callT = 4; // 끊기면 4초 뒤 다시 시도
    this.tokens.release(e); e.token = false;
    this._go(e, 'call');
    this.game.events?.emit('enemy:call', { enemy: e, pos: e.pos, duration: TACTICS.callTime, n: D?.callCount?.() ?? 1, kind: e.kind });
    const howl = e.def.pack;
    this._snd(howl ? 'wolfHowl' : 'enemyScreech', e);
    return true;
  },

  /** 접근이 끝나 공격을 시작한다. 플레이어의 방어 습관에 따라 변형을 고른다(예고 규칙은 변형마다 그대로). */
  _beginAttack(e, a) {
    if (e.feinted) { e.feinted = false; this._startAttack(e, a); return; }
    const t = this._chooseTrick(e, a);
    if (t === 'again') { this._startAttack(e, a); e.again = 1; return; }
    this._startAttack(e, t ? attackVariant(a, t) : a);
  },
  _chooseTrick(e, a) {
    if (e.tutorial || e.trickCd > 0 || this._trickCd > 0) return null;
    // 한 가지 방어만 쓰는 플레이어에게는 일정한 간격(18~28초)으로 변형 하나가 나온다. 확률 굴림이 아니라 시계라서 배울 수 있다.
    if (!this.habit.style || this._trickT < this._trickEvery()) return null;
    const t = pickTrick(e.def.tricks, this.habit.style, this._diff, this.rng, a, e.trick, true);
    if (!t) return null;
    this._trickT = 0;
    e.trick = trickFamily(t); e.trickCd = TACTICS.trickCd; this._trickCd = TACTICS.trickGlobalCd;
    // 처음 몇 번은 읽을 수 있게: 머리 위 표식 + 한 줄 안내 + 짧은 소리
    const seen = this.trickSeen[t] | 0, cue = seen < TACTICS.trickCueTimes, g = this.game;
    if (cue) {
      this.trickSeen[t] = seen + 1; e.cueT2 = 2.4;
      this._snd('windup', e, 0.9);
      if (g.mode === 'play') g.ui?.toast?.(TRICK_HINT[t], '', 3600);
    }
    g.events?.emit('enemy:trick', { enemy: e, trick: t, style: this.habit.style, cue, hint: TRICK_HINT[t] });
    return t;
  },
  /** 속임 동작을 푼다: 섬광 없이 멈칫(몸이 허옇게 번쩍, 짧은 소리) → 잠깐 뒤 진짜 공격을 정식 예고와 함께 시작 */
  _cancelFeint(e, a) {
    e.attack = null; e.atkPhase = null; e.fx.red = 0;
    e.fx.hit = Math.max(e.fx.hit, 0.9);
    e.pending = a.base; e.feinted = true; e.feintWait = TACTICS.feintWait;
    this._go(e, 'engage');
    this.game.events?.emit('enemy:feint', { enemy: e, attackId: a.id });
    this._snd('comboTick', e, 0.9);
  },

  /** 사기 붕괴: src가 쓰러진 자리 주변(같은 무리·14 m)의 약한 적이 주춤한다(뒷걸음질, 공격 없음, 쉽게 무너진다). 달아나지 않는다. 정예는 흔들리지 않는다. */
  _morale(src, cause) {
    if (cause === 'execute' && this.time - this._moraleAt < 6) return 0;
    const r2 = TACTICS.moraleRange * TACTICS.moraleRange;
    let remaining = 0;
    for (const o of this.ents) if (o !== src && o.alive && o.aggro && !o.isElite && ((src.packId && o.packId === src.packId) || (o.pos.x - src.pos.x) ** 2 + (o.pos.z - src.pos.z) ** 2 < r2)) remaining++;
    if (!remaining) return 0;
    let n = 0, fled = 0;
    for (const o of this.ents) {
      if (o === src || !o.alive || !o.aggro || o.isElite || o.passive || o.state === 'grab' || o.broken) continue;
      if (!((src.packId && o.packId === src.packId) || (o.pos.x - src.pos.x) ** 2 + (o.pos.z - src.pos.z) ** 2 < r2)) continue;
      if (o.attack && o.atkPhase === 'active') continue;
      const r = moraleRoll(o.def, cause, remaining, o.hp / o.hpMax, this.rng);
      if (!r) continue;
      this._interrupt(o);
      this._dropCaller(o);
      this._waver(o, lerp(TACTICS.waverTime[0], TACTICS.waverTime[1], rnd()));
      n++;
    }
    if (n) { this._moraleAt = this.time; this.game.events?.emit('enemy:morale', { cause, n, fled, pos: src.pos }); }
    return n;
  },

  /** 주춤하게 한다: sec초 동안 뒷걸음질만 하고, 붕괴 게이지가 절반까지 차서 쉽게 무너진다 */
  _waver(o, sec) {
    o.fleeT = sec;
    if (!o.broken) { o.poise = Math.max(o.poise, o.poiseMax * TACTICS.waverPoise); o.lastHitT = 0; }
    this._go(o, 'waver');
  },

  /** 분열 접사: 작은 둘(체력·피해 절반, 진액 없음, 접사 없음) */
  _split(e) {
    const A = AFFIXES.split;
    for (let i = 0; i < A.n; i++) {
      const a = e.yaw + (i ? 1 : -1) * 1.57;
      this.spawn(e.kind, e.pos.x + Math.sin(a) * 0.8, e.pos.z + Math.cos(a) * 0.8, {
        y: e.pos.y, region: e.region, aggro: true, silent: true, noBurrow: true, noCorpse: true, scale: e.scale0 / ELITE.scale * A.scale,
        levelMul: A.levelMul, essence: 0, split: true, affixes: false, packId: e.packId, yaw: e.yaw, tagName: e.tagName || undefined, keep: e,
      });
    }
    this.game.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.5, e.pos.z), 12, A.color, 2.4, 2, 0.6);
  },

  /** 폭발 접사: 반경 안의 낙과(튕겨내기 불가, 구르기 무적으로 피할 수 있다)와 다른 적을 휩쓴다 */
  _explode(e) {
    const g = this.game, p = g.player, A = AFFIXES.volatile;
    const dmg = e.def.atk * A.dmgMul * e.dmgMul;
    g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 0.6, e.pos.z), 26, '#6b625a', 6, 4, 0.8);
    g.fx?.emit?.(_v, 14, '#1a1410', 5, 3, 0.6);
    g.rig?.shake?.(0.16, 0.3);
    this._snd('groundSlam', e);
    g.events?.emit('enemy:explode', { enemy: e, pos: e.pos, radius: A.radius });
    if (p && this._playing && p.state !== 'dead') {
      const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z, r = A.radius + PLAYER_R;
      if (dx * dx + dz * dz <= r * r && Math.abs(p.pos.y - e.pos.y) < 2.5) {
        const atk = { id: 'volatile', attackId: 'volatile', dmg, poiseDmg: 30, unparryable: true, knockdown: false, heavy: true, kind: 'explosion', enemyKind: e.kind };
        const C = g.sys?.combat;
        if (C?.hitPlayer) C.hitPlayer(e, atk);
        else { const l = hyp(dx, dz) || 1; p.receiveHit?.({ ...atk, attacker: e, dir: _w.set(dx / l, 0, dz / l) }); }
      }
    }
    const r2 = A.radius * A.radius;
    for (let i = this.ents.length - 1; i >= 0; i--) {
      const o = this.ents[i];
      if (o !== e && o.alive && (o.pos.x - e.pos.x) ** 2 + (o.pos.z - e.pos.z) ** 2 < r2) this._hit(o, { dmg: dmg * 0.8, poiseDmg: 30, kind: 'explosion', source: 'enemy' });
    }
  },

  _cue(e, dt, p) {
    // 안개 속 소리 단서: 긁는 소리, 숨소리 (§6)
    e.cueT -= dt;
    if (e.cueT > 0) return;
    e.cueT = 4 + rnd() * 6;
    if (e.dist < 32) this._snd(CUES[e.kind] || 'breath', e, 0.6);
  },

  /**
   * 자유 탐험: 다가가려 하는데 닿을 길이 없는가(벽 너머, 바위 위, 벼랑 위). 플레이어가 한자리에 있는데 NOWAY.after초 동안
   * 거리가 줄지 않으면 공격권을 놓고 'hold'로 물러난다. true면 이미 물러나기 시작했다.
   */
  _noWay(e, p, pd, dt) {
    if (e.passive || e.def.burrows || e.standInFor) return false;
    const mx = p.pos.x - e.wayX, mz = p.pos.z - e.wayZ;
    if (mx * mx + mz * mz > NOWAY.moved * NOWAY.moved) { e.wayX = p.pos.x; e.wayZ = p.pos.z; e.wayBest = pd; e.wayT = 0; return false; }
    // 비탈에서 마주 선 것과 바위·벼랑 위아래를 가른다: 떨어진 만큼 높이 차를 봐준다(42° 비탈)
    const dy = p.pos.y - e.pos.y, lim = 0.5 + Math.max(0, pd - 1) * 0.9;
    const perch = !this.game.physics?.interior && p.pos.y - terrainHeight(p.pos.x, p.pos.z) > 1; // 바위·지붕처럼 지면이 아닌 곳에 서 있다
    const high = pd < e.strafeR + 1 && (dy > e.height + (perch ? 0.5 : lim) || dy < -0.9 - lim);
    if (!high && pd < e.wayBest - 0.5) { e.wayBest = pd; e.wayT = 0; return false; }
    if (pd > e.wayBest + NOWAY.back) e.wayBest = pd; // 제자리로 돌아갔다가 다시 온 것, 멀리 밀려난 것: 예전에 붙었던 거리와 견주면 멀쩡히 걸어오는 중에도 '나아가지 못한다'가 된다
    if (high || e.state === 'chase') e.wayT += dt;
    else if ((e.state === 'engage' || e.wantIn) && !ST.segClear(this.game.physics, e.pos.x, e.pos.y + 0.7, e.pos.z, p.pos.x, p.pos.y + 0.7, p.pos.z)) e.wayT += dt;
    else e.wayT = Math.max(0, e.wayT - dt * 0.25);
    if (e.wayT < NOWAY.after) return false;
    this.tokens.release(e); e.token = false; e.pending = null; e.wantIn = false; e.rushT = 0;
    this._dropCaller(e);
    e.holdR = lerp(NOWAY.r[0], NOWAY.r[1], rnd());
    this._go(e, 'hold');
    return true;
  },

  _passiveMove(e, p, pd, dt) {
    ST.seek(e, p.pos.x, p.pos.z, e.def.walk, _des);
    if (pd < e.radius + PLAYER_R + 0.3) {
      e.touchT -= dt;
      if (e.touchT <= 0 && e.onTouch) { e.touchT = 1; try { e.onTouch(e); } catch (err) { console.error('[enemy onTouch]', err); } }
    }
  },

  _tryAttack(e, p, pd, toP) {
    if (e.passive || e.atkCd > 0 || !this._playing) return false;
    const behind = Math.abs(ST.angDiff(e.yaw, toP)) > 120 * D2R;
    const a = pickAttack(e, { dist: pd, behind, cooldowns: e.cooldowns });
    if (!a) return false;
    if (!this.tokens.request(e)) return false;
    e.token = true;
    if (a.tags.includes('behind')) { this._startAttack(e, a); return true; }
    e.pending = a;
    this._go(e, 'engage');
    return true;
  },

  /** 종류별 특수 행동(방패, 회피, 병 마시기) */
  _special(e, p, pd, dt) {
    const def = e.def;
    const pa = p.attack;
    if (def.shield) {
      if (pa && pa.phase !== 'recovery' && pd < 4.5 && this._frontness(e, p.pos.x, p.pos.z) > 0.5) e.shieldT = def.shield.raise;
      if (e.shieldT > 0) e.shieldT -= dt;
    }
    if (def.dodge && pa && pa !== e.lastPlayerAtk && pa.phase === 'windup' && pd < 3.8) {
      e.lastPlayerAtk = pa;
      if (e.dodgeCd <= 0 && rnd() < def.dodge.chance) {
        this.tokens.release(e); e.token = false; e.pending = null;
        const toP = Math.atan2(p.pos.x - e.pos.x, p.pos.z - e.pos.z);
        const side = rnd() < 0.5 ? 1 : -1;
        const ang = toP + Math.PI + side * (0.9 + rnd() * 0.6);
        e.dodgeX = Math.sin(ang); e.dodgeZ = Math.cos(ang);
        e.dodgeDur = def.dodge.dur; e.dodgeDist = def.dodge.dist;
        e.iframe = def.dodge.dur * 0.75; e.dodgeCd = def.dodge.cooldown;
        this._go(e, 'dodge');
        this._snd('enemyDodge', e);
        return;
      }
    }
    if (def.flasks && e.flasks > 0 && e.hp < e.hpMax * 0.35 && pd > 3.5 && e.state === 'strafe') {
      this.tokens.release(e); e.token = false;
      this._go(e, 'drink');
      this._snd('enemyDrink', e);
    }
  },

  /** 재눈 늑대: 1마리가 정면 견제, 나머지는 측후방 */
  _packMove(e, p, pd, dt) {
    e.roleT -= dt;
    if (e.roleT <= 0 || !e.role) {
      e.roleT = 3;
      const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
      let front = null, bestF = -2;
      for (const o of this.ents) {
        if (!o.alive || o.packId !== e.packId || !o.aggro) continue;
        const dx = o.pos.x - p.pos.x, dz = o.pos.z - p.pos.z, l = Math.hypot(dx, dz) || 1;
        const f = (dx * fx + dz * fz) / l;
        if (f > bestF) { bestF = f; front = o; }
      }
      let k = 0;
      for (const o of this.ents) {
        if (!o.alive || o.packId !== e.packId) continue;
        if (o === front) o.role = 'front';
        else { o.role = 'flank'; o.flankSide = k++ % 2 ? 1 : -1; }
        o.roleT = 3;
      }
    }
    const py = p.yaw;
    let ang, rad;
    if (e.role === 'front') { ang = py; rad = 4.2; }
    else { ang = py + Math.PI + e.flankSide * 0.95; rad = 3.4; }
    const tx = p.pos.x + Math.sin(ang) * rad, tz = p.pos.z + Math.cos(ang) * rad;
    ST.arrive(e, tx, tz, e.def.speed * 0.8, 3, _des, 0.4);
    if (e.role === 'front') {
      e.feintT = (e.feintT ?? 2) - dt;
      if (e.feintT <= 0 && pd < 4.8 && e.atkCd <= 0 && this.tokens.request(e)) { e.token = true; e.feintT = 2.2 + rnd() * 1.5; e.pending = e.attackById.snap; this._go(e, 'engage'); }
      e.decideT = e.sig ? Math.min(e.decideT, 0.25) : 99; // 우두머리 늑대는 정면에서도 제 공격을 고른다
    } else {
      const toE = Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
      const off = Math.abs(ST.angDiff(py, toE));
      e.patience += dt;
      e.decideT = off > 100 * D2R || e.patience > 4.5 ? Math.min(e.decideT, 0.1) : 99;
    }
  },

  _attackStep(e, p, dt, pd, toP) {
    const a = e.attack, def = e.def;
    const out = _ar;
    out.face = null; out.turn = def.turn; out.speed = 0; out.opts = null;
    if (!a) { this._go(e, 'strafe'); return out; }
    e.atkT += dt;
    if ((a.move.dist >= LUNGE_DIST || a.live || a.proj) && !a.feint && p && (e.atkPhase === 'windup' || (e.atkPhase === 'active' && !e.flashDone && !e.atkHit))) this._retime(e, a, p);
    const wu = e.windup;
    if (e.atkPhase === 'windup') {
      e.atkK = Math.max(e.atkK, clamp(e.atkT / wu, 0, 1)); // 예비동작이 늘어나도 자세가 되감기지 않는다
      const late = e.atkT > wu - 0.25;
      out.face = a.tags.includes('aoe') ? null : a.tags.includes('behind') ? toP + Math.PI : toP; // 뒷발질은 등을 상대에게 돌린다
      out.turn = def.backward ? 9 : def.turn * (late ? 0.25 : 0.7);
      if (a.tags.includes('aoe')) {
        // 두더지: 땅속에서 균열 아래로
        e.hidden = true;
        _des.set(e.atkOrigin.x - e.pos.x, 0, e.atkOrigin.z - e.pos.z).multiplyScalar(4);
        out.opts = MOVE_UNDER; out.speed = 1;
      } else _des.set(0, 0, 0);
      if (a.feint && e.atkT >= wu * TACTICS.feintAt) { this._cancelFeint(e, a); return out; }
      if (a.tells.redGrain) e.fx.red = Math.min(1, e.atkK * 1.6);
      if (a.tells.flash && !e.flashDone && e.atkT >= (e.flashAt ?? wu - FLASH_LEAD)) { e.flashDone = true; e.flashAt = e.atkT; e.fx.flash = 1; this._snd('tellFlash', e, 0.8); }
      if (a.proj && !e.warned && e.atkT >= wu - 0.4) { e.warned = true; this._snd(a.proj.warn, e, this._onScreen(e) ? 0.6 : 1); } // 쏘기 0.4초 전의 소리: 화면 밖에서도 알 수 있게. 섬광 소리('접촉 0.40초 전')와는 다른 소리여야 한다
      if (e.atkT >= wu) {
        e.atkPhase = 'active'; e.atkT = 0; e.atkK = 0;
        if (a.proj) this._shoot(e, a, p);
        if (a.tags.includes('emerge')) { e.hidden = false; e.pos.x = e.atkOrigin.x; e.pos.z = e.atkOrigin.z; e.yOff = -0.9; this.game.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 0.2, e.pos.z), 16, '#5a3e2c', 3, 4, 0.9); this.game.rig?.shake?.(0.08, 0.2); }
        this.game.events?.emit('enemy:attack', { enemy: e, attackId: a.id, attack: a });
        this._snd('enemySwing', e);
        if (a.tags.includes('blind')) this._lanternBurst(e, p);
      }
      return out;
    }
    if (e.atkPhase === 'active') {
      e.atkK = clamp(e.atkT / a.active, 0, 1);
      if (a.tags.includes('emerge')) e.yOff = lerp(-0.9, 0, easeOut(e.atkK));
      e.fx.red *= Math.exp(-dt * 4);
      // 돌진형: 접촉이 활성 구간 안에서 늦게 오면 섬광도 활성 구간에서 켠다
      if (a.tells.flash && !e.flashDone && !a.proj && wu + e.atkT >= (e.flashAt ?? wu)) { e.flashDone = true; e.fx.flash = 1; this._snd('tellFlash', e, 0.8); }
      // 동작 이동
      const mt = a.move.t || a.active;
      if (a.move.dist > 0 && e.atkT <= mt + 1e-4) {
        const v = a.move.dist / mt;
        _des.set(Math.sin(e.yaw) * v, 0, Math.cos(e.yaw) * v);
        out.opts = a.tags.includes('charge') && (e.kind === 'deer' || a.crash) ? MOVE_CHARGE : MOVE_FAST; out.speed = v;
      } else _des.set(0, 0, 0);
      if (a.tags.includes('charge')) { out.face = toP; out.turn = 0.6; }
      if (!a.proj && (!e.atkHit || !e.atkHitC) && this._playing) this._attackHit(e, a, p);
      if (e.state !== 'attack') return out; // 잡기 시작 등
      if (e.atkT >= a.active) { e.atkPhase = 'recovery'; e.atkT = 0; e.atkK = 0; }
      return out;
    }
    // recovery
    e.atkK = clamp(e.atkT / a.recovery, 0, 1);
    e.fx.red = 0;
    _des.set(0, 0, 0);
    if (e.atkT >= a.recovery) {
      const next = e.attackById[a.needHit && !e.landed ? a.missNext : a.next];
      if (next && !e.noChain && pd < next.reach + 1.2 && rnd() < (a.nextChance ?? 1) && this._playing) this._startAttack(e, next);
      else if (e.again > 0 && !e.noChain && pd < a.reach + 1.5 && this._playing) { e.again = 0; this._startAttack(e, attackVariant(a.base || a, 'again')); } // 구르기 잡기: 한 번 더(예고 포함)
      else this._endAttack(e);
    }
    return out;
  },

  /** 공격 판정 범위 안인가(플레이어·동료 공용, 반경 tr) */
  _inAttack(e, a, q, tr) {
    const dy = q.y - e.pos.y;
    if (dy < -1.4 || dy > e.height + 0.5) return false;
    if (a.tags.includes('ring')) {
      // 발구름: 그려진 고리 안의 땅에 발을 댄 사람만. 고리 밖이거나 뛰어올라 있으면 맞지 않는다
      return (q.x - e.pos.x) ** 2 + (q.z - e.pos.z) ** 2 <= a.aoeR * a.aoeR && q.y - (this.game.physics?.groundAt?.(q.x, q.z, q.y + 0.3, 0.3).y ?? q.y) < 0.6;
    }
    if (a.tags.includes('aoe')) {
      const r = (a.aoeR ?? a.range) + tr;
      return (q.x - e.atkOrigin.x) ** 2 + (q.z - e.atkOrigin.z) ** 2 <= r * r;
    }
    const dx = q.x - e.pos.x, dz = q.z - e.pos.z;
    const d = hyp(dx, dz);
    if (a.drawR) return d <= a.drawR && ST.segClear(this.game.physics, e.pos.x, e.pos.y + 1, e.pos.z, q.x, q.y + 1, q.z);
    const reach = (a.tags.includes('charge') ? e.radius + 0.5 : a.range * e.scale) + tr;
    if (d > reach) return false;
    if (a.arc >= 360 || d < 0.3) return true;
    const ang = Math.abs(ST.angDiff(a.tags.includes('behind') ? e.yaw + Math.PI : e.yaw, Math.atan2(dx, dz))); // 뒷발질('behind')은 등 쪽을 친다
    return ang <= (a.arc / 2) * D2R + Math.atan2(tr, Math.max(0.3, d));
  },

  /** 벽 너머로는 닿지 않는다(combat.wallBetween). 땅을 타고 오는 것(두더지의 솟구침, 발구름 고리)과 제 검사를 하는 것(drawR)은 빼고. */
  _walled(e, a, q) { return !a.drawR && !a.tags.includes('aoe') && !a.tags.includes('ring') && wallBetween(this.game.physics, e.pos, q); },

  _attackHit(e, a, p) {
    if (!e.atkHit && p.state !== 'dead' && this._inAttack(e, a, p.pos, PLAYER_R) && !this._walled(e, a, p.pos)) {
      e.atkHit = true;
      this._hitPlayer(e, a, p);
    }
    // 동료(A11): 같은 휘두름에 한 번. entity.receiveHit(atk) 또는 companions.hitCompanion(id, atk).
    if (!e.atkHitC && !a.grab && e.state === 'attack') {
      const C = this.game.sys?.companions;
      let list = null;
      if (C?.aggroTargets) { try { list = C.aggroTargets(); } catch (_) { list = null; } }
      if (list && list.length) {
        for (const t of list) {
          const q = t?.pos || t?.entity?.pos;
          if (!q || t.entity?.downed) continue;
          if (!this._inAttack(e, a, q, t.entity?.radius || 0.4) || this._walled(e, a, q)) continue;
          e.atkHitC = true;
          const atk = { id: a.id, dmg: a.dmg * e.dmgMul, poiseDmg: a.poiseDmg, unparryable: !!a.unparryable, knockdown: !!a.knockdown, kind: 'melee', attacker: e, enemyKind: e.kind };
          try {
            if (typeof t.entity?.receiveHit === 'function') t.entity.receiveHit(atk);
            else C.hitCompanion?.(t.id, atk);
          } catch (_) { /* 동료 시스템 오류는 무시 */ }
          break;
        }
      }
    }
  },

  _hitPlayer(e, a, p) {
    const g = this.game;
    const atk = { id: a.id, attackId: a.id, dmg: a.dmg * e.dmgMul, poiseDmg: a.poiseDmg, unparryable: !!a.unparryable, knockdown: !!a.knockdown, heavy: !!(a.knockdown || a.tags.includes('heavy') || a.poiseDmg >= 30), kind: a.grab ? 'grab' : (a.tags.includes('charge') ? 'charge' : 'melee'), grab: !!a.grab, attack: a, enemyKind: e.kind };
    let res;
    const C = g.sys?.combat;
    if (C?.hitPlayer) res = C.hitPlayer(e, atk);
    else {
      const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z, l = Math.hypot(dx, dz) || 1;
      res = p.receiveHit?.({ ...atk, attacker: e, dir: _w.set(dx / l, 0, dz / l) });
      const rr = typeof res === 'string' ? res : res?.result;
      if (rr === 'parry') this.onParried(e);
      else if (rr === 'hit' || rr === 'knockdown') { g.hitstop?.(70); g.rig?.shake?.(0.15, 0.2); g.fx?.emit?.(_v.set(p.pos.x, p.pos.y + 1.1, p.pos.z), 8, '#1a1410', 2, 1.5, 0.5); }
      else if (rr === 'block') g.rig?.shake?.(0.06, 0.1);
    }
    const r = typeof res === 'string' ? res : res?.result;
    if (e.leech > 0 && e.alive && (r === 'hit' || r === 'knockdown')) {
      e.hp = Math.min(e.hpMax, e.hp + e.hpMax * e.leech);
      g.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.7, e.pos.z), 8, AFFIXES.leech.color, 1.2, 1.6, 0.6);
      g.events?.emit('enemy:leech', { enemy: e });
    }
    if (a.grab && (r === 'hit' || r === 'knockdown') && p.state !== 'dead' && !this.grabber) this._startGrab(e, a, p);
    if (r === 'hit') { e.landed = true; if (a.pull) this._startPull(e, a); } // landed: 끌어당기지 못했으면 이어지는 공격도 없다(needHit)
  },

  // ---------------------------------------------------------------- 투사체 · 끌어당기기 · 포효 (자유 탐험)
  /** 카메라에 잡히는가. 카메라가 없으면(검사) 시선 방향으로 어림한다. */
  _onScreen(e) {
    const g = this.game, cam = g.camera;
    if (cam?.projectionMatrix) { _v.set(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z).project(cam); return _v.z < 1 && Math.abs(_v.x) < 0.95 && Math.abs(_v.y) < 0.95; }
    const p = g.player, yaw = g.rig?.viewYaw?.() ?? p?.yaw ?? 0;
    return !!p && Math.abs(ST.angDiff(yaw, Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z))) < 0.75;
  },
  /** 같은 무리(없으면 14 m 안)에 이미 쏘는 이가 따로 있는가 */
  _otherShooter(e) {
    for (const o of this.ents) if (o !== e && o.shooter && o.alive && o.aggro && ((e.packId && o.packId === e.packId) || (o.pos.x - e.pos.x) ** 2 + (o.pos.z - e.pos.z) ** 2 < 196)) return true;
    return false;
  },
  /** 원거리 공격을 걸어 본다. 규칙은 data/enemies.js RANGED 참고. */
  _tryShot(e, p, pd) {
    const a = RANGED[e.kind];
    if (!a || !this._open || !this._playing || e.passive || e.tutorial || e.attack || e.shotCd > 0 || e.atkCd > 0 || pd < a.minRange || pd > a.reach) return false;
    const D = this.game.sys?.director;
    if (D && (D.struggling || D.phase === 'relief')) return false;
    if (Math.abs(p.pos.y - e.pos.y) > 9 || this.shots.live > 0 || this._otherShooter(e)) return false;
    for (const o of this.ents) if (o.attack?.proj) return false; // 한 번에 하나씩 날아온다
    if (!ST.segClear(this.game.physics, e.pos.x, e.pos.y + e.height * 0.8, e.pos.z, p.pos.x, p.pos.y + 1.1, p.pos.z)) { e.shotCd = 0.5; return false; }
    if (!this.tokens.request(e)) return false;
    e.token = true; e.shooter = true; e.pending = null; e.wantIn = false;
    e.shotCd = a.cooldown * (0.85 + rnd() * 0.4);
    this._startAttack(e, a);
    return true;
  },
  _shoot(e, a, p) {
    const P = a.proj, fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
    const x = e.pos.x + fx * (e.radius + 0.2), y = e.pos.y + e.height * 0.8, z = e.pos.z + fz * (e.radius + 0.2);
    const v = p.vel, lead = v && p.state !== 'dodge' ? P.lead : 0;
    let dx = p.pos.x - x, dz = p.pos.z - z;
    const ty = p.pos.y + 1.05 - y;
    let T = Math.max(0.05, hyp(dx, dz) / P.speed);
    if (P.arc) T = clamp(T, ARC_T[0], ARC_T[1]);
    if (lead) { dx += clamp(v.x, -CLOSE_MAX, CLOSE_MAX) * lead * T; dz += clamp(v.z, -CLOSE_MAX, CLOSE_MAX) * lead * T; }
    let vx, vy, vz;
    if (P.arc) { vx = dx / T; vz = dz / T; vy = ty / T + 0.5 * P.arc * T; }
    else { const l = hyp3(dx, ty, dz) || 1; vx = dx / l * P.speed; vy = ty / l * P.speed; vz = dz / l * P.speed; }
    const it = this.shots.spawn({ owner: e, a, dmg: a.dmg * e.dmgMul, x, y, z, vx, vy, vz, g: P.arc || 0, r: P.r, life: P.life, look: P.look, flashed: e.flashDone });
    e.flashDone = true; // 이제부터 번쩍이는 것은 투사체다
    if (it) this.game.events?.emit('enemy:shot', { enemy: e, id: a.id, pos: it.p, eta: this.shots.eta(it, p) });
  },
  /** 투사체가 플레이어에게 닿았다. 반환: combat.hitPlayer의 결과 */
  _shotHit(it) {
    const g = this.game, p = g.player, e = this.shots.ownerOf(it), a = it.a;
    const from = e || { pos: it.p, kind: it.kind, name: it.name, alive: false, def: ENEMIES[it.kind] };
    const atk = { id: a.id, attackId: a.id, dmg: it.dmg, poiseDmg: a.poiseDmg, unparryable: false, knockdown: false, heavy: false, kind: 'projectile', attack: a, enemyKind: it.kind, proj: true, projPos: { x: it.p.x, y: it.p.y, z: it.p.z } };
    const C = g.sys?.combat;
    let res;
    if (C?.hitPlayer) res = C.hitPlayer(from, atk);
    else { const l = it.v.length() || 1; res = p.receiveHit?.({ ...atk, attacker: from, facingSrc: { pos: it.p }, dir: _w.set(it.v.x / l, 0, it.v.z / l) }); }
    const r = typeof res === 'string' ? res : res?.result;
    if (r === 'parry') {
      g.events?.emit('enemy:shotback', { enemy: e, id: a.id });
      if (a.pull && e) this.onParried(e); // 사슬을 쳐 내면 던진 이가 휘청한다
    } else if (r === 'hit' && a.pull && e && e.attack === a) { e.landed = true; this._startPull(e, a); }
    return r;
  },
  _shotWall(it) {
    const wet = it.look === 'brine';
    this.game.fx?.emit?.(_v.copy(it.p), wet ? 10 : 6, wet ? '#cfd6c8' : '#8d8577', 1.8, 1.2, 0.4);
    this._snd(wet ? 'wetDrag' : 'thud', it, 0.5);
  },
  /** 튕겨낸 투사체가 쏜 적에게 돌아왔다 */
  _shotBack(it, e) {
    const p = this.game.player, l = it.v.length() || 1;
    this.game.fx?.emit?.(_v.copy(it.p), 14, '#e8eef8', 3, 2, 0.45);
    this._snd('hitMetal', e, 0.9);
    this._hit(e, { dmg: it.dmg * REFLECT.dmgMul, poiseDmg: REFLECT.poiseDmg, kind: 'reflect', source: 'reflect', back: true, attacker: p, dir: { x: it.v.x / l, z: it.v.z / l } });
  },

  /** 플레이어를 e 쪽으로 끌어온다(사슬, 등불). 벽·높은 턱·낭떠러지에서는 멈춘다. 구르거나 뛰면 풀린다. */
  _startPull(e, a) {
    const p = this.game.player, d = hyp(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
    if (d <= a.pull.to + 0.2) return;
    this.pull = { e, id: e.id, to: a.pull.to, t: a.pull.t, v: (d - a.pull.to) / a.pull.t, far: d + 2, chain: !!a.proj };
    this.game.events?.emit('enemy:pull', { enemy: e, id: a.id, t: a.pull.t });
  },
  _pullUpdate(dt, p) {
    const q = this.pull, e = q.e, ph = this.game.physics;
    q.t -= dt;
    if (!e.inUse || !e.alive || e.id !== q.id || q.t < -0.05 || p.state === 'dead' || p.state === 'dodge' || p.state === 'air' || (p.lockReason && p.lockReason !== 'grab') || !this._playing) { this.pull = null; return; }
    const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = hyp(dx, dz), s = Math.min(d - q.to, q.v * dt);
    if (!(s > 0) || d > q.far) { this.pull = null; return; } // 다 왔거나, 그 사이 다른 곳으로 옮겨졌다(빠른 이동)
    const x = p.pos.x + dx / d * s, z = p.pos.z + dz / d * s;
    const y = ph?.groundAt ? ph.groundAt(x, z, p.pos.y + 0.6, 0.6).y : p.pos.y;
    if (y - p.pos.y > 0.6 || p.pos.y - y > 1.2 || !ST.segClear(ph, p.pos.x, p.pos.y + 0.9, p.pos.z, x, y + 0.9, z, PLAYER_R)) { this.pull = null; return; }
    p.pos.set(x, y, z);
    if (p.vel) { p.vel.x = 0; p.vel.z = 0; }
  },

  /** 숨은 우두머리의 두 번째 국면(한 번): 1초 동안 흔들리지 않고 포효한 뒤 고유 공격을 더 자주, 더 길게 잇는다. */
  _enrage(e) {
    this._interrupt(e);
    e.phase2 = true; e.attacks = e.sig.list2; e.attackById = e.sig.byId2; e.pending = null;
    e.poise = 0; e.cooldowns[e.sig.main] = 0;
    this._go(e, 'rage');
    this._snd(e.def.pack ? 'wolfHowl' : 'roar', e, 1);
    this.game.rig?.shake?.(0.12, 0.4);
    this.game.fx?.emit?.(_v.set(e.pos.x, e.pos.y + e.height * 0.7, e.pos.z), 20, '#c9584a', 3.4, 2.4, 0.7);
    this.game.events?.emit('enemy:phase', { enemy: e, phase: 2, signature: e.sig.main });
  },

  _lanternBurst(e, p) {
    const g = this.game;
    g.fx?.emit?.(_v.copy(e.lanternPos.lengthSq() ? e.lanternPos : e.pos), 22, '#ece6d6', 4, 3, 0.5);
    const d = e.pos.distanceTo(p.pos);
    if (d > (e.attack?.blindR || 7)) return;
    const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z;
    const yaw = g.rig?.viewYaw?.() ?? p.yaw;
    const facing = (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / (Math.hypot(dx, dz) || 1);
    if (facing < 0.1) return;
    g.events?.emit('player:blind', { t: 1.0, source: e });
    this._snd('enemyBlind', e);
    if (this.ui) this.ui.blindT = 1.0;
  },

  // ---------------------------------------------------------------- grab
  _startGrab(e, a, p) {
    this.grabber = e;
    e.grab = { atk: a, t: 0, presses: 0, need: a.grab.mash, tick: 0 };
    this._go(e, 'grab');
    p.lock?.('grab');
    this.game.events?.emit('enemy:grab', { enemy: e, on: true });
    this._snd('enemyGrab', e);
    if (this.ui) { this.ui.mash.style.display = 'flex'; this.ui.bar.style.width = '0%'; }
  },

  _grabUpdate(dt, p) {
    const e = this.grabber;
    if (!e || !e.alive || e.state !== 'grab' || p.state === 'dead') { this._releaseGrab(false); return; }
    const G = e.grab, a = G.atk;
    G.t += dt;
    // 붙잡힌 위치
    const hold = e.radius + 0.42;
    p.pos.x = e.pos.x + Math.sin(e.yaw) * hold;
    p.pos.z = e.pos.z + Math.cos(e.yaw) * hold;
    p.pos.y = Math.max(p.pos.y - dt * 2, e.pos.y);
    p.yaw = e.yaw + Math.PI;
    const inp = this.game.input;
    if (inp && dt > 0) {
      const pr = (k) => { try { return inp.pressed(k); } catch (_) { return false; } };
      if (pr('interact') || pr('attackL') || pr('attackH') || pr('dodge')) { G.presses++; e.fx.hit = 0.6; }
    }
    G.tick += dt;
    if (G.tick >= 0.5) {
      G.tick -= 0.5;
      let dmg = a.grab.dps * 0.5 * e.dmgMul;
      const C = this.game.sys?.combat;
      if (C?.mitigate) dmg = C.mitigate(dmg);
      else if (C?.playerMitigation) dmg *= 1 - clamp(+C.playerMitigation() || 0, 0, 0.95);
      else { const def = this.game.sys?.stats?.derived?.defense || 0; dmg *= 1 - Math.min(0.7, def / (def + 60)); }
      p.applyDamage?.(dmg, { kind: 'grab', attacker: e });
      this.game.fx?.emit?.(_v.set(p.pos.x, p.pos.y + 1.1, p.pos.z), 5, '#1a1410', 1.5, 1, 0.5);
      if (p.state === 'dead') { this._releaseGrab(false); return; }
    }
    if (this.ui) this.ui.bar.style.width = `${Math.min(100, (G.presses / G.need) * 100).toFixed(0)}%`;
    if (G.presses >= G.need) { this._releaseGrab(true); return; }
    if (G.t >= a.grab.dur) {
      const thr = a.grab.throw;
      this._releaseGrab(false, true);
      if (thr) {
        const atk = { id: a.id + '_throw', dmg: a.dmg * 1.5 * e.dmgMul, poiseDmg: 999, unparryable: true, knockdown: true, kind: 'throw' };
        const C = this.game.sys?.combat;
        if (C?.hitPlayer) C.hitPlayer(e, atk);
        else p.receiveHit?.({ ...atk, attacker: e, dir: _w.set(Math.sin(e.yaw), 0, Math.cos(e.yaw)) });
      }
    }
  },

  _releaseGrab(escaped, finished = false) {
    const e = this.grabber;
    if (!e) return;
    this.grabber = null;
    const p = this.game.player;
    if (p && p.lockReason === 'grab') p.unlock?.();
    if (this.ui) this.ui.mash.style.display = 'none';
    this.game.events?.emit('enemy:grab', { enemy: e, on: false, escaped });
    if (!e.alive || !e.inUse) return;
    if (escaped) {
      if (p) { p.iframe = Math.max(p.iframe || 0, 0.6); }
      this._interrupt(e);
      e.stunT = 1.2; this._go(e, 'stagger');
      this.game.events?.emit('enemy:stagger', { enemy: e, escaped: true });
      this._snd('grabEscape', e);
    } else if (e.state === 'grab') {
      if (finished && e.attack) { e.atkPhase = 'recovery'; e.atkT = 0; this._go(e, 'attack'); }
      else { this._interrupt(e); this._go(e, e.aggro ? 'reposition' : 'idle'); e.repT = 0.6; e.repSide = 1; }
    }
  },

  // ---------------------------------------------------------------- motion
  _finishMotion(e, dt, speed, face, turn, opts, p, pd) {
    if (dt <= 0) return;
    const def = e.def;
    // 무리 분리(boids) + 대상과 겹침 방지
    if (e.alive && e.state !== 'grab' && e.state !== 'under' && e.state !== 'buried') {
      _sep.set(0, 0, 0);
      const aw = this._awake;
      ST.separation(e, aw, aw.length, (e.radius + 0.5) * 2, def.swarm || def.pack ? 2.2 : 1.6, _sep);
      if (def.swarm && e.aggro) ST.cohesion(e, aw, aw.length, 6, 0.05, _sep);
      _des.x += _sep.x; _des.z += _sep.z;
    }
    const st = e.state;
    const pinned = st === 'broken' || st === 'stunned' || st === 'grab' || st === 'emerge' || st === 'dig' || st === 'dying' || st === 'surface' || st === 'call' || st === 'volatile' || st === 'rage';
    if (pinned) _des.set(0, 0, 0);
    else if (st !== 'attack' && st !== 'dodge') {
      // 신속 · 지휘: 이동만 빨라진다(공격 동작의 이동 거리·예고 간격은 그대로)
      const mm = e.moveMul * (e.cmdT > 0 ? AFFIXES.command.moveMul : 1);
      if (mm !== 1) { _des.x *= mm; _des.z *= mm; }
    }
    const mo = opts || MOVE_DEFAULT;
    if (mo.avoid !== false && (_des.x !== 0 || _des.z !== 0)) ST.avoid(e, this.game.physics, _des, mo);
    const res = ST.move(e, _des, dt, this.game.physics, mo);
    // 사슴 돌진이 벽에 부딪히면 자체 경직 2초
    if (st === 'attack' && e.attack?.tags.includes('charge') && e.atkPhase === 'active' && res.blocked && e.kind === 'deer') {
      this._interrupt(e);
      e.stunT = 2.0; e.poise = Math.min(e.poiseMax - 1, e.poise + e.poiseMax * 0.3); e.lastHitT = 0;
      this._go(e, 'stunned');
      this.game.rig?.shake?.(0.06, 0.15);
      this._snd('deerCrash', e);
      this.game.fx?.emit?.(_v.set(e.pos.x, e.pos.y + 1, e.pos.z), 10, '#6b625a', 2, 2, 0.6);
    } else if (st === 'attack' && e.attack?.crash && e.atkPhase === 'active' && res.wall) {
      // 큰집게의 돌진: 벽에 부딪히면 뒤집힌다
      this._break(e, true);
      this.game.rig?.shake?.(0.08, 0.2);
      this._snd('deerCrash', e);
    }
    if (res.fell > 0 && e.dropSpawn) e.dropSpawn = false; // 낙하 등장은 첫 착지 피해 없음
    else if (res.fell > 9 && e.alive) { e.hp -= (res.fell - 9) * 6; if (e.hp <= 0) this._kill(e, { kind: 'fall' }); }
    // 낙과 본인과 겹침 해소(적만 밀린다)
    if (p && e.alive && !e.hidden && st !== 'grab') {
      const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = hyp(dx, dz), min = e.radius + PLAYER_R;
      if (d < min && d > 1e-4 && Math.abs(e.pos.y - p.pos.y) < 1.6) { e.pos.x += (dx / d) * (min - d); e.pos.z += (dz / d) * (min - d); }
    }
    if (face != null) ST.faceToward(e, face, turn, dt);
    else { const hs = hyp(e.vel.x, e.vel.z); if (hs > 0.5 && st !== 'attack') ST.faceToward(e, Math.atan2(e.vel.x, e.vel.z), def.turn, dt); }
    // 걸음 위상
    const hs = hyp(e.vel.x, e.vel.z);
    const ref = Math.max(def.walk, 1);
    e.moveK += (clamp(hs / Math.max(def.speed, 1), 0, 1) - e.moveK) * Math.min(1, dt * 8);
    e.walkPh += dt * hs / Math.max(0.35, ref * 0.32 * e.scale) * (def.backward ? -1 : 1);
    if (e.fx.red > 0 && !(e.attack?.tells.redGrain)) e.fx.red = Math.max(0, e.fx.red - dt * 4);
    e.shieldK += ((e.shieldT > 0 ? 1 : 0) - e.shieldK) * Math.min(1, dt * 10);
  },

  _deathPose(e, k) {
    const kind = e.M.kind;
    if (kind === 'humanoid' || kind === 'robed' || kind === 'crawler') { e.rPitch = k * 1.45; e.rRoll = 0; e.yOff = k * 0.12; }
    else if (kind === 'crab') { e.rRoll = k * Math.PI; e.yOff = k * 0.8; e.rPitch = 0; }
    else if (kind === 'bug') { e.rRoll = k * Math.PI; e.yOff = k * 0.2; }
    else { e.rRoll = k * 1.5 * e.deathSide; e.yOff = k * 0.18; e.rPitch = 0; }
  },

  // ---------------------------------------------------------------- render
  _render() {
    const rigs = this.rigs;
    for (const k in rigs) rigs[k].n = 0;
    let tagN = 0, glintN = 0, glowN = 0, crackN = 0, moundN = 0, auraN = 0, eTagN = 0, markN = 0;
    const gl = this.glints, gw = this.glows, au = this.auras, eT = this.eTag, mk = this.markPts;
    // 호출·매복·증원 표식: 세로로 선 점 다섯 개가 솟으며 사라진다
    for (let i = 0; i < this.marks.length; i++) {
      const m = this.marks[i];
      if (m.t <= 0) continue;
      const k = 1 - m.t / m.dur, fade = Math.min(1, m.t * 1.5) * Math.min(1, k * 8);
      for (let j = 0; j < 5 && markN < mk.max; j++) {
        const b = fade * (0.55 + 0.45 * Math.sin(U_TIME.value * 9 - j * 0.9));
        mk.pos[markN * 3] = m.x; mk.pos[markN * 3 + 1] = m.y + 0.5 + j * 0.75 + k * 0.6; mk.pos[markN * 3 + 2] = m.z;
        mk.col[markN * 3] = m.rgb[0] * b; mk.col[markN * 3 + 1] = m.rgb[1] * b; mk.col[markN * 3 + 2] = m.rgb[2] * b;
        markN++;
      }
    }
    const camQ = eT ? this.game.camera?.quaternion : null;
    const sh = this.shots;
    sh.begin();
    for (const it of sh.items) {
      if (!it.alive) continue;
      if (it.flash > 0.02 && glintN < gl.max) {
        gl.pos[glintN * 3] = it.p.x; gl.pos[glintN * 3 + 1] = it.p.y; gl.pos[glintN * 3 + 2] = it.p.z;
        gl.col[glintN * 3] = 0.91 * it.flash; gl.col[glintN * 3 + 1] = 0.93 * it.flash; gl.col[glintN * 3 + 2] = 0.97 * it.flash;
        glintN++;
      }
      if (it.look === 'chain' && !it.back) { const o = sh.ownerOf(it); if (o) { const t = this._tipOr(o); sh.chain(t.x, t.y, t.z, it.p.x, it.p.y, it.p.z); } }
    }
    if (this.pull?.chain && this.pull.e.alive) { const t = this._tipOr(this.pull.e), P = this.game.player.pos; sh.chain(t.x, t.y, t.z, P.x, P.y + 1.1, P.z, 10); }
    for (const e of this.ents) {
      if (!e.active) continue;
      // 흙 무더기(땅속)
      if ((e.state === 'buried' || e.state === 'under' || (e.state === 'attack' && e.hidden)) && moundN < 24) {
        const sc = e.kind === 'mole' ? 0.75 : 0.5;
        const wob = e.state === 'under' && e.aggro ? 1 + Math.sin(U_TIME.value * 14 + e.uid) * 0.08 : 1;
        _m.compose(_p.set(e.pos.x, e.pos.y - 0.05, e.pos.z), _q.setFromEuler(_eu.set(0, e.yaw, 0)), _s.set(sc * wob, sc * (e.state === 'buried' ? 0.6 : 1), sc * wob));
        this.moundMesh.setMatrixAt(moundN, _m);
        this.moundFx.setXYZW(moundN, e.fx.red * 0.5, 0, 0, 0);
        moundN++;
      }
      // 균열 예고(두더지 솟아오르기)
      if (e.state === 'attack' && e.attack?.tags.includes('aoe') && e.atkPhase === 'windup' && crackN < 4) {
        const s = 0.4 + e.atkK * 0.9;
        _m.compose(_p.set(e.atkOrigin.x, terrainHeight(e.atkOrigin.x, e.atkOrigin.z) + 0.03, e.atkOrigin.z), _q.setFromEuler(_eu.set(0, e.uid, 0)), _s.set(s, 1, s));
        this.crackMesh.setMatrixAt(crackN, _m);
        this.crackFx.setXYZW(crackN, Math.min(1, e.atkK * 1.4), 0, 0, 0);
        crackN++;
      }
      // 폭발 접사 범위 예고(바닥 균열, 반경만큼 벌어진다)
      if (e.state === 'volatile' && crackN < 4) {
        const s = AFFIXES.volatile.radius / 0.85 * (0.5 + 0.5 * e.atkK);
        _m.compose(_p.set(e.pos.x, e.pos.y + 0.04, e.pos.z), _q.setFromEuler(_eu.set(0, e.uid, 0)), _s.set(s, 1, s));
        this.crackMesh.setMatrixAt(crackN, _m);
        this.crackFx.setXYZW(crackN, 1, 0, 0, 0);
        crackN++;
      }
      // 발구름·등불 끌어당기기의 범위: 바닥 고리. 발구름은 그 자리에 처음부터, 끌어당기기는 바깥에서 안으로 조여 온다
      if (e.attack && (e.attack.drawR || e.attack.tags.includes('ring')) && e.atkPhase === 'windup') {
        const a = e.attack, r = a.drawR ? lerp(a.drawR, a.pull.to, e.atkK * e.atkK) : a.aoeR;
        sh.ring(e.pos.x, e.pos.z, r, Math.min(1, e.atkK * 1.3), this._groundFn);
      }
      if (e.hidden) continue;
      const rig = e.rig, M = rig.M, i = rig.n;
      if (i >= rig.pool) continue;
      rig.n++;
      // 자세
      this._animate(e, M);
      // 루트 행렬
      _p.set(e.pos.x, e.pos.y + e.yOff, e.pos.z);
      _q.setFromEuler(_eu.set(e.rPitch, e.yaw, e.rRoll, 'YXZ'));
      _s.setScalar(e.scale);
      ROOT_M.compose(_p, _q, _s);
      const parts = M.parts;
      const dis = e.fx.dis > 0 ? (e.fx.burn ? 2 + e.fx.dis : e.fx.dis) : 0;
      // 보호막이 살아 있는 동안 몸이 허옇게 맥동한다
      const wash = e.shieldUp ? Math.max(e.fx.hit, 0.55 + Math.sin(U_TIME.value * 5 + e.uid) * 0.2) : e.fx.hit;
      for (let j = 0; j < parts.length; j++) {
        const pt = parts[j], J = e.J[j];
        _p.set(pt.pivot[0] + J.ox, pt.pivot[1] + J.oy, pt.pivot[2] + J.oz);
        _q.setFromEuler(_eu.set(J.rx, J.ry, J.rz, 'YXZ'));
        _ml.compose(_p, _q, _s.set(1, 1, 1));
        W[j].multiplyMatrices(pt.parentIdx < 0 ? ROOT_M : W[pt.parentIdx], _ml);
        rig.meshes[j].setMatrixAt(i, W[j]);
        rig.fxAttrs[j].setXYZW(i, e.fx.red, j === M.tip.part ? e.fx.flash : 0, dis, e.isElite ? wash + 2 : wash);
      }
      // 무기 끝
      const t = M.tip;
      e.tipPos.set(t.off[0], t.off[1], t.off[2]).applyMatrix4(W[t.part]);
      if (e.fx.flash > 0.02 && glintN < gl.max) {
        gl.pos[glintN * 3] = e.tipPos.x; gl.pos[glintN * 3 + 1] = e.tipPos.y; gl.pos[glintN * 3 + 2] = e.tipPos.z;
        const b = e.fx.flash; gl.col[glintN * 3] = 0.91 * b; gl.col[glintN * 3 + 1] = 0.93 * b; gl.col[glintN * 3 + 2] = 0.97 * b;
        glintN++;
      }
      if (M.lantern && e.alive && glowN < gw.max) {
        e.lanternPos.set(M.lantern.off[0], M.lantern.off[1], M.lantern.off[2]).applyMatrix4(W[M.lantern.part]);
        gw.pos[glowN * 3] = e.lanternPos.x; gw.pos[glowN * 3 + 1] = e.lanternPos.y; gw.pos[glowN * 3 + 2] = e.lanternPos.z;
        const fl = 0.55 + Math.sin(U_TIME.value * 9 + e.uid) * 0.08 + (e.attack?.tags.includes('blind') && e.atkPhase !== 'recovery' ? e.atkK * 0.6 : 0);
        gw.col[glowN * 3] = 0.85 * fl; gw.col[glowN * 3 + 1] = 0.82 * fl; gw.col[glowN * 3 + 2] = 0.66 * fl;
        glowN++;
      }
      // 정예 접사 표식(머리 위 색 점) · 지휘 받는 적 · 증원 호출 중
      if (e.alive && auraN < au.max) {
        const hy = e.pos.y + e.yOff + e.height + 0.32;
        if (e.affixes.length) {
          for (let k = 0; k < e.affixes.length && auraN < au.max; k++) {
            const id = e.affixes[k];
            if ((id === 'shield' && !e.shieldUp) || (id === 'bond' && e.bondDone)) continue;
            const c = AFFIX_RGB[id], b = 0.8 + Math.sin(U_TIME.value * 4 + e.uid + k) * 0.2;
            au.pos[auraN * 3] = e.pos.x; au.pos[auraN * 3 + 1] = hy + k * 0.3; au.pos[auraN * 3 + 2] = e.pos.z;
            au.col[auraN * 3] = c[0] * b; au.col[auraN * 3 + 1] = c[1] * b; au.col[auraN * 3 + 2] = c[2] * b;
            auraN++;
          }
        } else if (e.state === 'call' || e.cmdT > 0 || e.bondOf) {
          const bonded = !!e.bondOf && e.state !== 'call';
          const c = bonded ? AFFIX_RGB.bond : AFFIX_RGB.command, b = e.state === 'call' ? 0.7 + Math.sin(U_TIME.value * 18) * 0.3 : bonded ? (e.bondT > 0 ? 0.8 : 0.3) : 0.3;
          au.pos[auraN * 3] = e.pos.x; au.pos[auraN * 3 + 1] = hy; au.pos[auraN * 3 + 2] = e.pos.z;
          au.col[auraN * 3] = c[0] * b; au.col[auraN * 3 + 1] = c[1] * b; au.col[auraN * 3 + 2] = c[2] * b;
          auraN++;
        }
        // 결속: 짝과 이어진 점 사슬(붙어 있으면 밝고, 떨어지면 흐리다)
        const mate = e.bondMate;
        if (mate && mate.alive && !mate.hidden) {
          const c = AFFIX_RGB.bond, b = e.bondT > 0 ? 0.75 + Math.sin(U_TIME.value * 6) * 0.2 : 0.22;
          for (let k = 1; k <= 4 && auraN < au.max; k++) {
            const u = k / 5;
            au.pos[auraN * 3] = lerp(e.pos.x, mate.pos.x, u); au.pos[auraN * 3 + 1] = lerp(e.pos.y + e.height * 0.6, mate.pos.y + mate.height * 0.6, u); au.pos[auraN * 3 + 2] = lerp(e.pos.z, mate.pos.z, u);
            au.col[auraN * 3] = c[0] * b; au.col[auraN * 3 + 1] = c[1] * b; au.col[auraN * 3 + 2] = c[2] * b;
            auraN++;
          }
        }
        // 습관 대응 변형의 첫 안내: 머리 위에서 빠르게 깜빡이는 표식
        if (e.cueT2 > 0 && auraN < au.max) {
          const b = 0.6 + Math.sin(U_TIME.value * 22) * 0.4;
          au.pos[auraN * 3] = e.pos.x; au.pos[auraN * 3 + 1] = hy + 0.45; au.pos[auraN * 3 + 2] = e.pos.z;
          au.col[auraN * 3] = TRICK_RGB[0] * b; au.col[auraN * 3 + 1] = TRICK_RGB[1] * b; au.col[auraN * 3 + 2] = TRICK_RGB[2] * b;
          auraN++;
        }
      }
      // 정예 이름표(카메라를 향하는 판)
      // 거리에 맞춰 키운다: 7 m 밖부터 20 m까지 화면에서 같은 크기로 보인다(그 뒤로는 34 m까지 작아진다)
      if (eT && camQ && e.alive && e.eTagRow >= 0 && eTagN < 6 && e.dist < 34) {
        // 카메라에 가까운 이름표는 줄인다(카메라 11.5 m 안에서는 화면 크기를 7 m 때와 같게): 코앞의 정예 이름표가 화면 가운데(연속 타격 수·나침반)를 덮지 않게
        const cp = this.game.camera.position, dCam = Math.sqrt((e.pos.x - cp.x) ** 2 + (e.pos.y + e.height - cp.y) ** 2 + (e.pos.z - cp.z) ** 2);
        const ts = clamp(e.dist / 7, 1, 2.86) * clamp(dCam / 11.5, 0.4, 1);
        _m.compose(_p.set(e.pos.x, e.pos.y + e.yOff + e.height + 0.5 + 0.28 * ts + (e.affixes.length > 1 ? 0.3 : 0), e.pos.z), camQ, _s.set(ts, ts, ts));
        eT.mesh.setMatrixAt(eTagN, _m);
        eT.attr.setX(eTagN, e.eTagRow);
        eTagN++;
      }
      // 이름표
      if (this.tagMesh && M.tag && e.tagRow >= 0 && tagN < 16 && e.dist < 30 && e.fx.dis < 0.5) {
        _m.makeTranslation(M.tag.off[0], M.tag.off[1], M.tag.off[2]);
        _ml.multiplyMatrices(W[M.tag.part], _m);
        this.tagMesh.setMatrixAt(tagN, _ml);
        this.tagAttr.setX(tagN, e.tagRow);
        tagN++;
      }
    }
    for (const k in rigs) {
      const rig = rigs[k];
      const vis = rig.n > 0;
      for (let j = 0; j < rig.meshes.length; j++) {
        const m = rig.meshes[j];
        m.count = rig.n; m.visible = vis;
        if (vis) { m.instanceMatrix.needsUpdate = true; rig.fxAttrs[j].needsUpdate = true; }
      }
    }
    if (this.tagMesh) { this.tagMesh.count = tagN; this.tagMesh.visible = tagN > 0; if (tagN) { this.tagMesh.instanceMatrix.needsUpdate = true; this.tagAttr.needsUpdate = true; } }
    sh.end();
    this.crackMesh.count = crackN; this.crackMesh.visible = crackN > 0; if (crackN) { this.crackMesh.instanceMatrix.needsUpdate = true; this.crackFx.needsUpdate = true; }
    this.moundMesh.count = moundN; this.moundMesh.visible = moundN > 0; if (moundN) { this.moundMesh.instanceMatrix.needsUpdate = true; this.moundFx.needsUpdate = true; }
    if (eT) { eT.mesh.count = eTagN; eT.mesh.visible = eTagN > 0; if (eTagN) { eT.mesh.instanceMatrix.needsUpdate = true; eT.attr.needsUpdate = true; } }
    for (let k = 0; k < 4; k++) {
      const P2 = k === 3 ? mk : k === 2 ? au : k ? gw : gl, n = k === 3 ? markN : k === 2 ? auraN : k ? glowN : glintN;
      P2.g.setDrawRange(0, n); P2.pts.visible = n > 0;
      if (n) { P2.g.attributes.position.needsUpdate = true; P2.g.attributes.color.needsUpdate = true; }
    }
  },

  _animate(e, M) {
    const J = e.J;
    for (let j = 0; j < J.length; j++) { const o = J[j]; o.rx = o.ry = o.rz = o.ox = o.oy = o.oz = 0; }
    if (e.alive) { e.rPitch = 0; e.rRoll = 0; if (e.state !== 'emerge' && e.state !== 'dig' && !(e.attack?.tags.includes('emerge'))) e.yOff = 0; }
    const A = ANIM[M.kind];
    if (A) A(e, J, M, U_TIME.value);
    if (e.alive && e.flipped) { e.rRoll = Math.PI; e.yOff = 0.75; }
  },

  _updateBurnTarget(p) {
    let best = null, bd = 2.6 * 2.6;
    for (const e of this.corpses) {
      const d = (e.pos.x - p.pos.x) ** 2 + (e.pos.z - p.pos.z) ** 2;
      if (d < bd) { bd = d; best = e; }
    }
    this._burnTarget = best;
    if (best) this._burnPos.set(best.pos.x, best.pos.y, best.pos.z); else this._burnPos.set(0, -9999, 0);
  },

  _uiUpdate(dt) {
    const u = this.ui;
    if (!u) return;
    if (u.blindT > 0 || u._bv > 0) {
      u.blindT = Math.max(0, u.blindT - dt);
      const v = u.blindT > 0 ? Math.min(1, u.blindT * 1.6) * 0.92 : 0;
      if (v !== u._bv) { u.blind.style.opacity = v.toFixed(3); u._bv = v; }
    }
  },

  // ---------------------------------------------------------------- save
  onNewGame(state) {
    this.despawnAll();
    for (const s of this.sites) { s.dead = false; s.alive = null; s.kind = null; s.gen = 0; s.killNight = -99; s.eliteGen = undefined; s.eliteAfx = null; s.eliteDead = false; s.evicted = 0; }
    this.seen = {}; this.trickSeen = {};
    this._resetFight();
    this._pendingSave = null;
    state.enemies = { dead: [], partial: {}, elite: {}, seen: {}, tricks: {}, gen: 0 };
  },
  onLoad(state) {
    this.despawnAll();
    this._resetFight();
    const data = state.enemies || null;
    if (!this.sites.length) { this._pendingSave = data; return; }
    this._applySave(data);
  },
  _applySave(data) {
    // 정예 굴림(eliteGen·eliteAfx·eliteDead)도 저장 칸마다 따로다: 앞 칸의 값이 남지 않게 모두 지운다
    for (const s of this.sites) { s.dead = false; s.alive = null; s.kind = null; s.killNight = -99; s.gen = 0; s.eliteGen = undefined; s.eliteAfx = null; s.eliteDead = false; s.evicted = 0; }
    this.seen = {}; this.trickSeen = {};
    if (!data) return;
    for (const s of this.sites) s.gen = data.gen || 0;
    for (const id of data.dead || []) { const s = this.siteById.get(id); if (s) s.dead = true; }
    for (const [id, v] of Object.entries(data.partial || {})) {
      const s = this.siteById.get(id);
      if (!s || !v || !v.kind || !ENEMIES[v.kind]) continue;
      s.kind = v.kind; s.n = v.n; s.alive = v.alive;
      // 쓰러뜨린 정예는 불러온 뒤에도 돌아오지 않는다(이 세대의 굴림을 '이미 했고, 죽었다'로 고정)
      if (v.eliteDead) { s.eliteDead = true; s.eliteAfx = null; s.eliteGen = s.gen; }
    }
    for (const [id, n] of Object.entries(data.elite || {})) { const s = this.siteById.get(id); if (s) s.killNight = n; }
    Object.assign(this.seen, data.seen || {});
    Object.assign(this.trickSeen, data.tricks || {});
  },
  onSave(state) {
    const dead = [], partial = {}, elite = {};
    let gen = 0;
    for (const s of this.sites) {
      gen = Math.max(gen, s.gen);
      if (s.dead) dead.push(s.id);
      else if (s.kind) {
        let alive = s.alive ?? s.n;
        if (s.realized) alive = s.members.filter((e) => e.alive).length + (s.evicted || 0);
        if (alive < s.n || s.eliteDead) { partial[s.id] = { kind: s.kind, n: s.n, alive }; if (s.eliteDead) partial[s.id].eliteDead = true; }
      }
      if (s.elite && s.killNight > -99) elite[s.id] = s.killNight;
    }
    state.enemies = { dead, partial, elite, seen: { ...this.seen }, tricks: { ...this.trickSeen }, gen };
  },
};

const MOVE_DEFAULT = { accel: 9 };
const MOVE_FAST = { accel: 30, probe: 0.8 };
const MOVE_CHARGE = { accel: 30, avoid: false };
const MOVE_UNDER = { accel: 12, avoid: false, noResolve: true, gravity: false };
const _ar = { face: null, turn: 1, speed: 0, opts: null };
const CUES = { chaff: 'scrape', unripe: 'wetDrag', shell: 'plateCreak', crab: 'clickClack', deer: 'breath', mole: 'digging', pilgrim: 'pilgrimBell', wolf: 'pant', seedbug: 'tick', reaper: 'lanternCreak', hunter: 'footstep', backwalker: 'scrape' };

// ================================================================== procedural animation
function atkCurve(e) {
  if (!e.attack) return 0;
  const k = e.atkK;
  if (e.atkPhase === 'windup') return -easeOut(k);
  if (e.atkPhase === 'active') return -1 + 2 * easeOut(k);
  if (e.atkPhase === 'recovery') return 1 - easeInOut(k);
  return 0;
}
function J0(J, i) { return i === undefined || i < 0 ? DUMMY : J[i]; }
const DUMMY = { rx: 0, ry: 0, rz: 0, ox: 0, oy: 0, oz: 0 };

const _limp = { slump: 0, recoil: 0 };
function commonLimp(e) {
  // 0 = 정상, 1 = 무너짐(붕괴), 경직 반동
  let slump = 0, recoil = 0;
  if (e.state === 'broken') slump = Math.min(1, e.stateT * 4);
  if (e.state === 'stagger') recoil = Math.max(0, 1 - e.stateT / Math.max(0.2, e.stunT + e.stateT)) * (e.stateT < 0.12 ? e.stateT / 0.12 : 1);
  if (e.state === 'stunned') slump = 0.6;
  if (!e.alive) slump = 0.4;
  _limp.slump = slump; _limp.recoil = recoil;
  return _limp;
}

const ANIM = {
  humanoid(e, J, M, t) {
    const I = M.idx;
    const s = Math.sin(e.walkPh), c = Math.cos(e.walkPh), mk = e.moveK;
    const sw = 0.5 * Math.min(1, mk * 1.6);
    const hips = J0(J, I.hips), torso = J0(J, I.torso), head = J0(J, I.head), aL = J0(J, I.armL), aR = J0(J, I.armR), lL = J0(J, I.legL), lR = J0(J, I.legR);
    lL.rx = -s * sw * 1.1; lR.rx = s * sw * 1.1;
    aL.rx = s * sw * 0.55; aR.rx = -s * sw * 0.55;
    hips.oy = Math.abs(c) * 0.035 * mk;
    torso.rx = 0.04 * Math.sin(t * 1.6 + e.uid) + mk * 0.08;
    head.rx = M.headDown || 0;
    if (M.cloak) { torso.rz = Math.sin(e.walkPh * 0.5) * 0.04; lL.rx *= 0.6; lR.rx *= 0.6; }
    if (e.kind === 'hunter' && e.state === 'drink') { aL.rx = -2.3; aL.rz = -0.4; head.rx = -0.4; }
    if (e.state === 'dodge') { hips.oy = -0.35; torso.rx = 0.9; lL.rx = -1.2; lR.rx = -0.6; }
    if (e.state === 'call' || e.state === 'rage') { aL.rx = aR.rx = -2.7; aL.rz = 0.35; aR.rz = -0.35; torso.rx = -0.3; head.rx = -0.55; }
    if (e.state === 'waver') { torso.rx = -0.18; aL.rx = aR.rx = -0.5; }
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose) {
      if (pose === 'sweep') {
        aR.rz = -1.45; aR.ry = e.mirror ? lerp(1.3, -1.0, u) : lerp(-1.0, 1.3, u); aR.rx = -0.15;
        torso.ry = (e.mirror ? -a : a) * 0.38; aL.rx = -0.3;
      } else if (pose === 'overhead') {
        aR.rx = lerp(-2.9, -0.45, u); aL.rx = lerp(-2.6, -0.6, u); aL.rz = -0.25;
        torso.rx += a * 0.22;
        hips.oy -= Math.max(0, a) * 0.08;
      } else if (pose === 'thrust') {
        aR.rx = -1.5; aR.oz = a * 0.25; torso.rx += a * 0.15; torso.ry = -a * 0.15;
      } else if (pose === 'grab') {
        aL.rx = aR.rx = -1.35 - u * 0.15; const spread = (1 - u) * 0.65; aL.rz = spread; aR.rz = -spread; torso.rx += 0.2 * u;
      } else if (pose === 'throw') {
        aR.rx = lerp(-2.75, -0.75, u); aR.rz = -0.35 * (1 - u); aL.rx = lerp(-1.35, -0.2, u); torso.ry = -a * 0.4; torso.rx += a * 0.16;
      } else if (pose === 'lantern') {
        aL.rz = 1.45; aL.ry = lerp(1.0, -1.3, u); aL.rx = -0.1; torso.ry = -a * 0.3;
      }
    }
    if (e.state === 'grab') { aL.rx = aR.rx = -1.2; aL.rz = 0.15; aR.rz = -0.15; torso.rx = 0.25; }
    if (e.shieldK > 0.01 && e.def.shield) { aL.rx = lerp(aL.rx, -1.25, e.shieldK); aL.rz = lerp(aL.rz, -0.45, e.shieldK); aL.ry = lerp(aL.ry, -0.3, e.shieldK); }
    const { slump, recoil } = commonLimp(e);
    if (slump) { hips.oy -= 0.32 * slump; lL.rx = lerp(lL.rx, -1.3, slump); lR.rx = lerp(lR.rx, 0.4, slump); torso.rx += 0.55 * slump; head.rx += 0.35 * slump; aL.rx *= 1 - slump; aR.rx *= 1 - slump; }
    if (recoil) { torso.rx -= 0.38 * recoil; head.rx -= 0.3 * recoil; aL.rz += 0.3 * recoil; aR.rz -= 0.3 * recoil; }
    if (e.kind === 'hunter' && !pose && e.state !== 'drink') { aR.rx = -0.35; }
  },

  robed(e, J, M, t) {
    const I = M.idx;
    const s = Math.sin(e.walkPh), mk = e.moveK;
    const torso = J0(J, I.torso), head = J0(J, I.head), aL = J0(J, I.armL), aR = J0(J, I.armR);
    torso.rz = s * 0.05 * mk; torso.oy = Math.abs(Math.cos(e.walkPh)) * 0.04 * mk; torso.rx = mk * 0.12;
    head.rx = M.headDown || 0; head.ry = M.headYaw || 0;
    aL.rx = s * 0.3 * mk; aR.rx = -0.25;
    // 귀 기울이기
    if (e.state === 'search' || e.state === 'alert') { head.rz = Math.sin(t * 1.2 + e.uid) * 0.35; head.rx = (M.headDown || 0) - 0.1; }
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose === 'sweep') { aR.rz = -1.4; aR.ry = lerp(-1.1, 1.3, u); torso.ry = a * 0.4; }
    else if (pose === 'thrust') { aR.rx = lerp(-0.6, -1.6, u); aR.oz = a * 0.3; torso.rx += 0.3 * u; aL.rx = -0.8; }
    if (e.def.backward && e.attack) { torso.ry += (1 - Math.min(1, e.atkT / Math.max(0.1, e.windup))) * (e.atkPhase === 'windup' ? 1.2 : 0); }
    const { slump, recoil } = commonLimp(e);
    if (slump) { torso.oy -= 0.4 * slump; torso.rx += 0.4 * slump; head.rx += 0.4 * slump; }
    if (recoil) { torso.rx -= 0.3 * recoil; head.rx -= 0.25 * recoil; }
  },

  crawler(e, J, M, t) {
    // 쭉정이: 상체를 숙이고 네 발로 긴다
    const I = M.idx;
    const s = Math.sin(e.walkPh), c = Math.cos(e.walkPh), mk = e.moveK;
    const torso = J0(J, I.torso), head = J0(J, I.head), aL = J0(J, I.armL), aR = J0(J, I.armR), lL = J0(J, I.legL), lR = J0(J, I.legR);
    const lean = e.aggro || mk > 0.3 ? 1.05 : 0.55;
    torso.rx = lean + Math.sin(t * 2.1 + e.uid) * 0.04;
    torso.oy = -0.12 * lean + Math.abs(c) * 0.04 * mk;
    head.rx = -lean * 0.8 + (M.headDown || 0);
    aL.rx = -lean * 0.9 + s * 0.6 * mk; aR.rx = -lean * 0.9 - s * 0.6 * mk;
    lL.rx = 0.35 * lean - s * 0.55 * mk; lR.rx = 0.35 * lean + s * 0.55 * mk;
    // 긁는 손짓(대기)
    if (!e.aggro && mk < 0.1) { aR.rx += Math.max(0, Math.sin(t * 3 + e.uid)) * 0.35; }
    if (e.state === 'call') { torso.rx = 0.1; head.rx = -0.9; aL.rx = aR.rx = -2.9 + Math.sin(t * 16) * 0.12; }
    if (e.state === 'waver') { torso.rx = lean * 0.5; head.rx = -0.2; }
    if (e.state === 'emerge') {
      const k = clamp(e.stateT / 1.2, 0, 1);
      torso.rx = lerp(1.4, lean, k); aL.rx = -2.6 + k * 1.2 + Math.sin(t * 9) * 0.25; aR.rx = -2.5 + k * 1.1 - Math.sin(t * 9) * 0.25;
    }
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose === 'clawR') { aR.rx = lerp(-2.8, -0.4, u) - lean * 0.3; torso.ry = a * 0.2; }
    else if (pose === 'clawL') { aL.rx = lerp(-2.8, -0.4, u) - lean * 0.3; torso.ry = -a * 0.2; }
    else if (pose === 'pounce') { torso.rx = lean + 0.3 * u - 0.3 * (1 - u); aL.rx = aR.rx = lerp(-1.0, -2.0, u); lL.rx = lR.rx = 0.9 * (1 - u); torso.oy -= 0.15 * (1 - u); }
    const { slump, recoil } = commonLimp(e);
    if (slump) { torso.oy -= 0.3 * slump; torso.rx += 0.3 * slump; lL.rx = lerp(lL.rx, 1.2, slump); lR.rx = lerp(lR.rx, 1.1, slump); }
    if (recoil) { torso.rx -= 0.5 * recoil; head.rx -= 0.3 * recoil; }
  },

  blob(e, J, M, t) {
    const I = M.idx;
    const s = Math.sin(e.walkPh), mk = e.moveK;
    const body = J0(J, I.body), head = J0(J, I.head), aL = J0(J, I.armL), aR = J0(J, I.armR);
    body.rz = Math.sin(t * 1.3 + e.uid) * 0.05; body.oy = Math.sin(t * 2.2 + e.uid) * 0.03;
    head.ry = Math.sin(t * 0.7 + e.uid) * 0.3; head.rx = 0.1;
    aL.rx = -0.9 + s * 0.8 * Math.max(0.3, mk); aR.rx = -0.9 - s * 0.8 * Math.max(0.3, mk);
    aL.rz = 0.25; aR.rz = -0.25;
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose === 'sweep') { aR.rx = -0.8; aR.rz = -1.2; aR.ry = lerp(-1.0, 1.2, u); }
    else if (pose === 'grab') { aL.rx = aR.rx = lerp(-1.9, -1.2, u); const sp = (1 - u) * 0.8; aL.rz = 0.25 + sp; aR.rz = -0.25 - sp; body.rx = 0.2 * u; head.rx = -0.3 * (1 - u); }
    if (e.state === 'grab') { aL.rx = aR.rx = -1.1; aL.rz = -0.2; aR.rz = 0.2; body.oy += Math.sin(t * 8) * 0.03; }
    const { slump, recoil } = commonLimp(e);
    if (slump) { body.oy -= 0.15 * slump; aL.rx = aR.rx = -0.2; }
    if (recoil) { body.rx -= 0.3 * recoil; }
  },

  crab(e, J, M, t) {
    const I = M.idx;
    const s = Math.sin(e.walkPh * 1.5), mk = e.moveK;
    const body = J0(J, I.body), lL = J0(J, I.legsL), lR = J0(J, I.legsR), cL = J0(J, I.clawL), cR = J0(J, I.clawR);
    lL.rz = s * 0.25 * Math.max(0.15, mk); lR.rz = s * 0.25 * Math.max(0.15, mk);
    body.oy = Math.abs(s) * 0.03 * mk; body.rz = s * 0.04 * mk;
    cL.ry = -0.25 + Math.sin(t * 1.7 + e.uid) * 0.08; cR.ry = 0.25 - Math.sin(t * 1.9 + e.uid) * 0.08; cL.rx = cR.rx = -0.15;
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose === 'thrust') { cR.oz = a * 0.35; cR.rx = -0.35 * u; cR.ry = 0.1; body.ry = -a * 0.1; }
    else if (pose === 'sweep') { cL.ry = lerp(-1.0, 0.4, u); cR.ry = lerp(1.0, -0.4, u); body.rx = -0.1 * (1 - u); }
    else if (pose === 'spit') { body.rx = lerp(-0.42, 0.12, u); body.oy += 0.08 * (1 - u); cL.rx = cR.rx = lerp(-0.9, -0.1, u); }
    else if (pose === 'rush') { body.ry = 1.15 * (e.atkPhase === 'recovery' ? 1 - e.atkK : Math.min(1, e.atkPhase === 'windup' ? e.atkK * 1.6 : 1)); cL.ry = -0.9; cR.ry = 0.9; body.rz += e.atkPhase === 'active' ? Math.sin(t * 30) * 0.06 : 0; body.oy -= e.atkPhase === 'windup' ? 0.06 * e.atkK : 0; }
    if (e.state === 'rage') { body.rx = -0.3; cL.rx = cR.rx = -1.0 + Math.sin(t * 22) * 0.2; }
    if (e.fx.red > 0.1) body.oy -= 0.05;
  },

  quad(e, J, M, t) {
    const I = M.idx;
    const mk = e.moveK, ph = e.walkPh;
    const amp = 0.25 + 0.55 * mk;
    const body = J0(J, I.body), head = J0(J, I.head), FL = J0(J, I.legFL), FR = J0(J, I.legFR), BL = J0(J, I.legBL), BR = J0(J, I.legBR), tail = J0(J, I.tail);
    const s = Math.sin(ph), s2 = Math.sin(ph + Math.PI);
    const moving = mk > 0.05 ? 1 : 0;
    FL.rx = -s * amp * moving; BR.rx = -s * amp * moving; FR.rx = -s2 * amp * moving; BL.rx = -s2 * amp * moving;
    body.oy = Math.abs(Math.cos(ph)) * 0.05 * mk;
    body.rx = Math.sin(ph * 2) * 0.03 * mk;
    head.rx = 0.12 + Math.sin(t * 1.4 + e.uid) * 0.05 - mk * 0.1;
    tail.rx = 0.5 + Math.sin(t * 3 + e.uid) * 0.15; tail.ry = Math.sin(t * 2.3 + e.uid) * 0.25;
    if (e.kind === 'wolf' && e.aggro && e.state === 'strafe') { head.rx = 0.35; body.oy -= 0.08; tail.rx = 0.1; }
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose === 'bite') { head.oz = Math.max(0, a) * 0.18; head.rx = lerp(-0.25, 0.3, u); body.rx += 0.08 * u; }
    else if (pose === 'pounce') { body.rx = lerp(0.25, -0.35, u); FL.rx = FR.rx = -1.1 * u; BL.rx = BR.rx = 0.9 * u; head.rx = 0.1; body.oy += Math.sin(u * Math.PI) * 0.35 * (e.atkPhase === 'active' ? 1 : 0); }
    else if (pose === 'charge') { head.rx = 0.75; if (e.atkPhase === 'windup') { FL.rx = Math.sin(t * 14) * 0.5 * e.atkK; body.oy -= 0.1 * e.atkK; } }
    else if (pose === 'kick') { BL.rx = BR.rx = 1.35 * Math.max(0, u) ; body.rx = 0.28 * u; FL.rx = FR.rx = -0.2 * u; head.rx = 0.4; }
    else if (pose === 'gore') { head.rx = lerp(0.8, -0.55, u); body.rx = -0.12 * u; }
    else if (pose === 'stomp') { const up = e.atkPhase === 'recovery' ? 0 : 1 - u; body.rx = -0.62 * up; body.oy += 0.28 * up; FL.rx = FR.rx = -1.25 * up; BL.rx = BR.rx = 0.55 * up; head.rx = -0.25 * up + 0.35 * u; }
    else if (pose === 'howl') {
      if (e.atkPhase === 'windup' && e.atkK < 0.62) { head.rx = -0.95; body.rx = -0.12; tail.rx = 0.05; } // 울부짖음
      else { const q = e.atkPhase === 'windup' ? 0 : u; body.rx = lerp(0.25, -0.35, q); FL.rx = FR.rx = -1.1 * q; BL.rx = BR.rx = 0.9 * q; head.rx = 0.1; body.oy += e.atkPhase === 'active' ? Math.sin(q * Math.PI) * 0.35 : 0; }
    }
    if (e.state === 'rage') { head.rx = -0.95; body.rx = -0.15; }
    const { slump, recoil } = commonLimp(e);
    if (slump) { body.oy -= 0.3 * slump; FL.rx = FR.rx = lerp(FL.rx, -1.0, slump); BL.rx = BR.rx = lerp(BL.rx, 1.0, slump); head.rx += 0.6 * slump; }
    if (recoil) { body.rx -= 0.2 * recoil; head.rx -= 0.4 * recoil; }
  },

  mole(e, J, M, t) {
    const I = M.idx;
    const body = J0(J, I.body), head = J0(J, I.head), cL = J0(J, I.clawL), cR = J0(J, I.clawR);
    const s = Math.sin(e.walkPh * 1.3), mk = e.moveK;
    cL.rx = -0.3 + s * 0.6 * mk; cR.rx = -0.3 - s * 0.6 * mk;
    cL.ry = 0.3; cR.ry = -0.3;
    head.ry = Math.sin(t * 2.5 + e.uid) * 0.25; head.rx = -0.1 + Math.sin(t * 5 + e.uid) * 0.05;
    body.oy = Math.sin(t * 2 + e.uid) * 0.02;
    if (e.state === 'dig') { const k = clamp(e.stateT / 0.7, 0, 1); cL.rx = cR.rx = -1.2 + Math.sin(t * 18) * 0.6; body.rx = 0.6 * k; head.rx = 0.6 * k; }
    const a = atkCurve(e), u = (a + 1) / 2, pose = e.attack?.pose;
    if (pose === 'erupt') { body.rx = -0.5 * (1 - u); cL.rx = cR.rx = -1.6 * (1 - u) - 0.2; cL.rz = 0.5 * (1 - u); cR.rz = -0.5 * (1 - u); head.rx = -0.4 * (1 - u); }
    else if (pose === 'clawR') { cR.rx = lerp(-1.8, 0.4, u); body.ry = a * 0.2; }
    const { slump } = commonLimp(e);
    if (slump) { body.oy -= 0.15 * slump; head.rx += 0.4 * slump; }
  },

  bug(e, J, M, t) {
    const I = M.idx;
    const body = J0(J, I.body), legs = J0(J, I.legs);
    legs.rz = Math.sin(e.walkPh * 3) * 0.2 * Math.max(0.2, e.moveK);
    body.oy = Math.abs(Math.sin(e.walkPh * 3)) * 0.015;
    const a = atkCurve(e);
    if (e.attack) { body.rx = -0.4 * Math.max(0, -a) + 0.2 * Math.max(0, a); body.oz = Math.max(0, a) * 0.08; }
  },
};
