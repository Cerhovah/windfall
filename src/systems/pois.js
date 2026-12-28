// 탐험 장소(정예 야영지·봉인 상자·유적·숨은 우두머리·전망 지점·도전 제단) 시스템. 표는 data/pois.js, 설계는 docs/OPEN_WORLD_CONTENT.md.
// - 구조물: 종류마다 InstancedMesh 1개(6) + 빛기둥 1 + 상자 몸통·뚜껑 2 + 고정물(이정표·길 표지석) 1 + 솟는 바람 1 + 시험 표시(고리·화로) 1 = 그리기 12회.
//   같은 종류라도 장소마다 크기(poiScale)와 색조(지역 색)가 다르다. 막는 덩어리·상호작용 거리·빛기둥 자리도 같은 크기로 늘린다.
// - 빛기둥: 색은 난이도를 말한다(제 색 = 할 만하다, 호박색 = 권장 레벨 +2~4, 붉은색 = +5 이상). 전망 지점은 멀리서도 보이고,
//   아직 모르는 다른 곳은 150 m 안에서만 흐리게 보인다. 끝낸 곳은 사라진다.
// - 솟는 바람(updrafts.js)은 여기서 품고 돌린다.
// - 적은 game.sys.enemies.spawn 으로 그때그때 낸다(쉼터에서 쉬거나 죽으면 enemies 가 모두 거두므로 'enemy:respawn' 에서 무리를 비운다).
// - 상태: state.pois[id] = { d: 발견, c: 끝냄, o: 물건 보상 받음, r: 끝낸 뒤 쉰 횟수, f: 다른 전망 지점에서 보기만 한 전망 지점 }  (없으면 아직 모르는 곳)
// - 이벤트: poi:discover {id, type, name}, poi:clear {id, type, name, first}, poi:trial {id, state:'start'|'wave'|'fail'|'done'}
// - 조회(지도·의뢰용): list(), typeInfo(type), regionSummary(regionId), get(id), state(id)
//   rewardInfo(id) → {text, tier, first}(무엇을 주는가), travelPoints() → 직접 찾아간 전망 지점 [{id, name, x, z}], vents() → 솟는 바람 자리
import * as THREE from 'three';
import { POIS, POI_BY_ID, POI_TYPES, POI_TYPE_ORDER, POI_RULES, REGION_LEVEL, SIGNPOSTS, WAYSTONES, poiPayout, glideChestCharm, poiScale, poiShardKinds, beamTier, BEAM_TINT } from '../data/pois.js';
import { AFFIXES, ENEMIES } from '../data/enemies.js';
import { WEAPONS } from '../data/weapons.js';
import { ARMOR, CHARMS, charmRankable, itemName } from '../data/items.js';
import { charmsFrom, SHARD_FULL } from '../data/loot.js';
import { REGIONS } from '../data/regions.js';
import { plain } from '../data/strings.js';
import { height } from '../world/heightfield.js';
import { patchRestore, patchLandmark } from '../world/restore.js';
import { mergeParts, xform } from '../player/avatar.js';
import { fx, COLORS } from './items.js';
import { updrafts } from './updrafts.js';

const R = POI_RULES;
const TAU = Math.PI * 2;
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const BEAM_H = { camp: 70, chest: 55, ruin: 70, boss: 95, vista: 60, shrine: 85 };
/** 빛기둥이 서는 자리(장소 기준 x, y, z): 종류마다 가장 높은 표식 꼭대기 바로 위. 구조물을 가리지 않는다. */
const BEAM_AT = { camp: [0, 13.6, -6.2], chest: [-2.4, 9.8, -1.2], ruin: [0, 10.2, 3.4], boss: [0, 13.4, -7.6], vista: [0, 12.8, 0], shrine: [0, 14.6, -5.2] };
/** 장소 안에서 상자(궤짝)가 놓이는 자리(장소 기준 x, y, z). 없는 종류는 상자가 없다. */
const CHEST_AT = { camp: [2.6, 0, 1.8], chest: [0, 0.55, 0], ruin: [0, 0.32, -2.2] };
/** 도전 제단의 화로 넷(장소 기준 x, y, z: 불꽃 높이) */
const BRAZIERS = [0, 1, 2, 3].map((i) => { const a = Math.PI / 4 + (i / 4) * TAU; return [Math.sin(a) * 6.9, 3.7, Math.cos(a) * 6.9]; });
const RARE_ITEMS = new Set(['coreStone', 'echoShard', 'flaskShard', 'essenceLumpBig']);
const MARK_MAX = 8;
const _z = new THREE.Vector3(0, 0, 1), _d = new THREE.Vector3();

function hash01(str) { let hsh = 2166136261; for (let i = 0; i < str.length; i++) { hsh ^= str.charCodeAt(i); hsh = Math.imul(hsh, 16777619); } return ((hsh >>> 0) % 10007) / 10007; }
function sfx(game, name, opts) { try { game?.audio?.sfx?.(name, opts); } catch (_) { /* optional sound */ } }

// ------------------------------------------------------------------ 구조물(로우폴리, 정점 색). 원점 = 터 한가운데 지면, +Y 위.
const C = {
  stone: '#6d685e', stoneDark: '#4e4b45', stonePale: '#8a8578', wood: '#52422f', woodDark: '#392e24', iron: '#45464a',
  cloth: '#7d3b2c', clothDark: '#4a3a32', hide: '#6a5a47', bone: '#b3aa94', ember: '#c8742a', ash: '#2b2927', pale: '#c9c2ae', rope: '#6b6253',
};
const cyl = (r0, r1, hgt, n = 6) => new THREE.CylinderGeometry(r0, r1, hgt, n);
const box = (w, hgt, d) => new THREE.BoxGeometry(w, hgt, d);
const cone = (r, hgt, n = 5) => new THREE.ConeGeometry(r, hgt, n);

function buildCamp() {
  const P = [];
  // 말뚝 울타리(앞쪽은 트여 있다)
  for (let i = 0; i < 16; i++) {
    const a = 0.9 + (i / 15) * (TAU - 1.8), r = 9.4 + (i % 3) * 0.25, hh = 2.4 + (i % 4) * 0.35;
    P.push({ geo: cyl(0.13, 0.2, hh + 1.5, 5), color: i % 2 ? C.wood : C.woodDark, m: xform([Math.sin(a) * r, hh / 2 - 0.75, Math.cos(a) * r], [0.06 * ((i % 3) - 1), 0, 0.07 * ((i % 2) - 0.5)]) });
    P.push({ geo: cone(0.16, 0.5, 5), color: C.woodDark, m: xform([Math.sin(a) * r, hh + 0.2, Math.cos(a) * r]) });
  }
  // 천막 둘
  P.push({ geo: cone(2.6, 2.9, 4), color: C.hide, m: xform([-4.2, 1.45, -3.2], [0, 0.6, 0]) });
  P.push({ geo: cone(2.1, 2.4, 4), color: C.clothDark, m: xform([4.4, 1.2, -4.0], [0, 0.2, 0]) });
  P.push({ geo: box(0.9, 1.3, 0.08), color: C.ash, m: xform([-3.3, 0.65, -1.75], [0.25, 0.6, 0]) });
  // 깃대와 깃발(멀리서 보이는 표식)
  P.push({ geo: cyl(0.1, 0.17, 13.5, 6), color: C.woodDark, m: xform([0, 6.0, -6.2]) });
  P.push({ geo: box(3.2, 0.12, 0.12), color: C.woodDark, m: xform([1.3, 12.2, -6.2]) });
  P.push({ geo: box(2.7, 2.1, 0.07), color: C.cloth, m: xform([1.5, 11.1, -6.2]) });
  P.push({ geo: box(2.7, 0.9, 0.07), color: '#5e2c22', m: xform([1.5, 9.7, -6.2], [0, 0, 0.06]) });
  P.push({ geo: box(0.9, 0.7, 0.08), color: C.cloth, m: xform([0.7, 8.9, -6.2], [0, 0, -0.1]) });
  // 모닥불 자리
  for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU; P.push({ geo: box(0.42, 0.3, 0.34), color: C.stoneDark, m: xform([Math.sin(a) * 1.1, 0.12, Math.cos(a) * 1.1 + 0.6], [0, a, 0]) }); }
  P.push({ geo: cone(0.6, 0.5, 5), color: C.ash, m: xform([0, 0.22, 0.6]) });
  P.push({ geo: cone(0.3, 0.45, 4), color: C.ember, m: xform([0, 0.4, 0.6]) });
  // 궤짝 더미·창꽂이
  P.push({ geo: box(1.1, 0.8, 0.9), color: C.wood, m: xform([-2.4, 0.4, 2.6], [0, 0.4, 0]) });
  P.push({ geo: box(0.8, 0.6, 0.8), color: C.woodDark, m: xform([-3.3, 0.3, 3.3], [0, -0.2, 0]) });
  for (let i = 0; i < 3; i++) P.push({ geo: cyl(0.04, 0.04, 2.6, 4), color: C.wood, m: xform([5.2 + i * 0.3, 1.2, 1.4 + i * 0.1], [0.12 * (i - 1), 0, 0.2]) });
  return P;
}

function buildSealed() {
  const P = [];
  P.push({ geo: cyl(1.9, 2.2, 0.7, 8), color: C.stone, m: xform([0, 0.1, 0]) });
  P.push({ geo: cyl(1.5, 1.6, 0.3, 8), color: C.stonePale, m: xform([0, 0.42, 0]) });
  // 사슬을 건 쇠기둥 넷
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * TAU, x = Math.sin(a) * 1.55, z = Math.cos(a) * 1.55;
    P.push({ geo: cyl(0.07, 0.09, 2.0, 5), color: C.iron, m: xform([x, 1.5, z], [0.1 * Math.cos(a), 0, -0.1 * Math.sin(a)]) });
    P.push({ geo: cone(0.12, 0.3, 4), color: C.iron, m: xform([x, 2.6, z]) });
    P.push({ geo: box(2.2, 0.06, 0.06), color: C.iron, m: xform([Math.sin(a + Math.PI / 4) * 1.1, 1.9 - (i % 2) * 0.5, Math.cos(a + Math.PI / 4) * 1.1], [0, a + Math.PI * 0.75, 0.12]) });
  }
  // 멀리서 보이는 표식: 긴 쇠꼬챙이와 고리, 누런 천
  P.push({ geo: cyl(0.06, 0.12, 9.5, 5), color: C.iron, m: xform([-2.3, 4.4, -1.2], [0, 0, 0.05]) });
  P.push({ geo: new THREE.TorusGeometry(0.5, 0.07, 4, 8), color: '#9a7b3a', m: xform([-2.5, 9.4, -1.2]) });
  P.push({ geo: box(0.9, 1.8, 0.05), color: '#8f7a45', m: xform([-1.95, 7.9, -1.2], [0, 0, -0.08]) });
  P.push({ geo: box(0.7, 0.5, 0.6), color: C.stoneDark, m: xform([2.2, 0.2, 1.6], [0.2, 0.5, 0.1]) });
  return P;
}

function buildRuin() {
  const P = [];
  // 바닥판은 걷는 높이에 맞춘다(제단과 같다). 그 위의 것들은 땅까지 내려 박는다
  P.push({ geo: box(12, 0.5, 10), color: C.stone, m: xform([0, -0.2, -0.5]) });
  P.push({ geo: box(9, 0.26, 6), color: C.stonePale, m: xform([0, -0.04, -1.6]) });
  // 문 아치(기둥 둘 + 깨진 상인방)
  for (const sx of [-2.6, 2.6]) {
    P.push({ geo: cyl(0.55, 0.65, 8.6, 6), color: C.stonePale, m: xform([sx, 4.5, 3.4]) });
    P.push({ geo: box(1.5, 0.8, 1.5), color: C.stone, m: xform([sx, 0.35, 3.4]) });
    P.push({ geo: box(1.4, 0.4, 1.4), color: C.stone, m: xform([sx, 8.9, 3.4]) });
  }
  P.push({ geo: box(4.4, 0.9, 1.3), color: C.stone, m: xform([-1.2, 9.5, 3.4], [0, 0, 0.04]) });
  P.push({ geo: box(1.6, 0.8, 1.2), color: C.stoneDark, m: xform([2.9, 9.4, 3.4], [0, 0, -0.2]) });
  // 무너진 기둥들과 뒷벽
  const cols = [[-4.6, -1.0, 5.2], [4.6, -1.2, 3.4], [-4.4, -4.6, 6.6], [4.5, -4.8, 2.2]];
  for (const [x, z, hh] of cols) { P.push({ geo: cyl(0.5, 0.6, hh, 6), color: C.stonePale, m: xform([x, hh / 2 + 0.2, z], [0, 0, x > 0 ? 0.03 : -0.02]) }); P.push({ geo: box(1.3, 0.65, 1.3), color: C.stone, m: xform([x, 0.275, z]) }); }
  P.push({ geo: box(6.2, 3.7, 0.9), color: C.stone, m: xform([-1.4, 1.75, -5.4]) });
  P.push({ geo: box(2.4, 5.9, 0.9), color: C.stoneDark, m: xform([-3.3, 2.85, -5.4]) });
  P.push({ geo: box(2.0, 1.9, 0.9), color: C.stoneDark, m: xform([3.2, 0.85, -5.4], [0, 0, 0.1]) });
  // 궤짝 받침과 부스러기
  P.push({ geo: box(2.4, 0.8, 1.6), color: C.stoneDark, m: xform([0, 0.35, -2.2]) });
  P.push({ geo: cyl(0.5, 0.5, 2.2, 6), color: C.stonePale, m: xform([1.9, 0.56, 1.2], [Math.PI / 2, 0.5, 0]) });
  P.push({ geo: box(0.9, 0.6, 0.8), color: C.stone, m: xform([-1.6, 0.38, 0.9], [0.2, 0.7, 0.1]) });
  P.push({ geo: box(0.6, 0.4, 0.7), color: C.stoneDark, m: xform([3.6, 0.28, 0.2], [0.1, 0.3, 0.3]) });
  return P;
}

function buildBoss() {
  const P = [];
  // 기울어진 선돌 고리
  for (let i = 0; i < 7; i++) {
    const a = 0.45 + (i / 7) * TAU, r = 12.6, hh = 5.5 + ((i * 37) % 5) * 0.9;
    if (i === 0) continue; // 들어가는 틈
    P.push({ geo: cyl(0.35, 1.05, hh + 1.6, 4), color: i % 2 ? C.ash : C.stoneDark, m: xform([Math.sin(a) * r, hh / 2 - 0.8, Math.cos(a) * r], [0.16 * Math.cos(a * 3), a, 0.14 * Math.sin(a * 2)]) });
  }
  // 가운데 장대: 뿔과 찢긴 붉은 천(멀리서 보이는 표식)
  P.push({ geo: cyl(0.14, 0.24, 12.5, 5), color: C.ash, m: xform([0, 5.6, -7.6]) });
  P.push({ geo: box(4.4, 0.16, 0.16), color: C.ash, m: xform([0, 10.6, -7.6]) });
  P.push({ geo: cone(0.3, 2.2, 4), color: C.bone, m: xform([-1.5, 12.3, -7.6], [0, 0, 0.6]) });
  P.push({ geo: cone(0.3, 2.2, 4), color: C.bone, m: xform([1.5, 12.3, -7.6], [0, 0, -0.6]) });
  P.push({ geo: box(0.8, 0.7, 0.7), color: C.bone, m: xform([0, 11.3, -7.6]) });
  P.push({ geo: box(1.1, 3.6, 0.06), color: '#7a2a24', m: xform([-1.5, 8.7, -7.6]) });
  P.push({ geo: box(1.1, 2.6, 0.06), color: '#5c201c', m: xform([1.5, 9.2, -7.6], [0, 0, 0.05]) });
  P.push({ geo: box(0.7, 1.4, 0.06), color: '#7a2a24', m: xform([0.2, 9.8, -7.6]) });
  // 뼈 무더기
  for (let i = 0; i < 6; i++) { const a = i * 1.7; P.push({ geo: cyl(0.07, 0.09, 1.3, 4), color: C.bone, m: xform([Math.sin(a) * 1.2, 0.18, -6.4 + Math.cos(a) * 0.9], [Math.PI / 2, a, 0.3]) }); }
  P.push({ geo: box(0.5, 0.45, 0.5), color: C.bone, m: xform([0.4, 0.3, -6.2], [0.3, 0.6, 0]) });
  return P;
}

function buildVista() {
  const P = [];
  // 돌무지
  const st = [[0, 0.3, 0, 1.6, 0.7, 1.4], [0.1, 0.9, 0, 1.2, 0.6, 1.1], [-0.05, 1.45, 0.05, 0.9, 0.5, 0.8], [0.05, 1.9, 0, 0.6, 0.45, 0.6]];
  for (const [x, y, z, w, hh, d] of st) P.push({ geo: box(w, hh, d), color: y > 1 ? C.stonePale : C.stone, m: xform([x - 2.2, y - 0.1, z + 1.2], [0, y * 0.9, 0.04]) });
  // 망루 삼각대와 발판
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.3, x = Math.sin(a) * 1.9, z = Math.cos(a) * 1.9;
    P.push({ geo: cyl(0.09, 0.14, 10.6, 5), color: C.wood, m: xform([x * 0.52, 4.6, z * 0.52], [Math.cos(a) * 0.185, 0, -Math.sin(a) * 0.185]) });
  }
  P.push({ geo: cyl(1.35, 1.35, 0.16, 6), color: C.woodDark, m: xform([0, 6.3, 0]) });
  P.push({ geo: cyl(0.06, 0.06, 4.6, 4), color: C.woodDark, m: xform([0, 10.4, 0]) });
  P.push({ geo: box(2.3, 1.1, 0.06), color: C.pale, m: xform([1.2, 12.0, 0]) });
  P.push({ geo: box(1.2, 0.7, 0.06), color: '#a39a84', m: xform([0.7, 11.0, 0], [0, 0, -0.08]) });
  // 화로(잿불)
  P.push({ geo: cyl(0.45, 0.3, 0.4, 6), color: C.iron, m: xform([0, 6.6, 0]) });
  P.push({ geo: cone(0.3, 0.5, 4), color: C.ember, m: xform([0, 6.95, 0]) });
  return P;
}

function buildShrine() {
  const P = [];
  // 바닥판: 걷는 높이(지면)에 맞춰 그린다. 높이가 따로 없어서 두껍게 쌓으면 발이 돌 속에 잠긴다
  P.push({ geo: cyl(8.2, 8.5, 0.6, 8), color: C.stoneDark, m: xform([0, -0.25, 0]) });
  P.push({ geo: cyl(6.2, 6.4, 0.6, 8), color: C.stone, m: xform([0, -0.21, 0]) });
  // 뒤쪽 제단 기둥(멀리서 보이는 표식)
  P.push({ geo: cyl(1.5, 1.8, 1.6, 4), color: C.stone, m: xform([0, 0.65, -5.2], [0, Math.PI / 4, 0]) });
  P.push({ geo: cyl(0.7, 1.15, 11.5, 4), color: C.stonePale, m: xform([0, 7.1, -5.2], [0, Math.PI / 4, 0]) });
  P.push({ geo: cone(0.95, 1.6, 4), color: C.stoneDark, m: xform([0, 13.6, -5.2], [0, Math.PI / 4, 0]) });
  P.push({ geo: box(1.9, 0.3, 0.3), color: C.ember, m: xform([0, 9.4, -4.55]) });
  P.push({ geo: box(0.3, 1.9, 0.3), color: C.ember, m: xform([0, 9.4, -4.55]) });
  // 손을 대는 제단
  P.push({ geo: box(1.6, 1.7, 1.0), color: C.stonePale, m: xform([0, 0.75, -3.0]) });
  P.push({ geo: box(1.9, 0.18, 1.3), color: C.stoneDark, m: xform([0, 1.68, -3.0]) });
  // 화로 기둥 넷
  for (let i = 0; i < 4; i++) {
    const a = Math.PI / 4 + (i / 4) * TAU, x = Math.sin(a) * 6.9, z = Math.cos(a) * 6.9;
    P.push({ geo: cyl(0.22, 0.32, 3.1, 5), color: C.stoneDark, m: xform([x, 1.45, z]) });
    P.push({ geo: cyl(0.5, 0.3, 0.4, 6), color: C.iron, m: xform([x, 3.2, z]) });
    P.push({ geo: cone(0.3, 0.55, 4), color: C.ember, m: xform([x, 3.6, z]) });
  }
  return P;
}

function buildChestBody() {
  return [
    { geo: box(1.2, 0.62, 0.78), color: C.wood, m: xform([0, 0.31, 0]) },
    { geo: box(1.26, 0.1, 0.84), color: C.iron, m: xform([0, 0.06, 0]) },
    { geo: box(0.12, 0.64, 0.82), color: C.iron, m: xform([-0.42, 0.31, 0]) },
    { geo: box(0.12, 0.64, 0.82), color: C.iron, m: xform([0.42, 0.31, 0]) },
    { geo: box(0.2, 0.22, 0.06), color: '#9a7b3a', m: xform([0, 0.5, 0.41]) },
  ];
}
/** 뚜껑: 원점이 뒤쪽 경첩이라 x축으로 돌리면 열린다. */
function buildChestLid() {
  return [
    { geo: box(1.24, 0.2, 0.82), color: C.woodDark, m: xform([0, 0.1, 0.41]) },
    { geo: box(0.12, 0.24, 0.86), color: C.iron, m: xform([-0.42, 0.11, 0.41]) },
    { geo: box(0.12, 0.24, 0.86), color: C.iron, m: xform([0.42, 0.11, 0.41]) },
    { geo: box(1.1, 0.1, 0.6), color: C.wood, m: xform([0, 0.24, 0.41]) },
  ];
}

/** 고정물 한 덩어리: 길 표지석과 이정표(모두 자리 고정이라 미리 합친다). */
function buildStatics() {
  const P = [];
  for (let i = 0; i < WAYSTONES.length; i++) {
    const [x, z] = WAYSTONES[i], y = height(x, z), yaw = hash01('w' + i) * TAU, tall = 0.9 + hash01('h' + i) * 0.5;
    P.push({ geo: box(0.42, tall + 0.5, 0.32), color: i % 2 ? C.stone : C.stonePale, m: xform([x, y + tall / 2 - 0.25, z], [0.06, yaw, 0.08 * (hash01('t' + i) - 0.5)]) });
    P.push({ geo: box(0.5, 0.14, 0.4), color: C.pale, m: xform([x, y + tall + 0.02, z], [0.06, yaw, 0]) });
  }
  for (const S of SIGNPOSTS) {
    const y = height(S.x, S.z);
    P.push({ geo: cyl(0.08, 0.11, 3.4, 5), color: C.woodDark, m: xform([S.x, y + 1.4, S.z]) });
    P.push({ geo: box(1.5, 0.3, 0.07), color: C.wood, m: xform([S.x + Math.sin(S.yaw) * 0.55, y + 2.6, S.z + Math.cos(S.yaw) * 0.55], [0, S.yaw - Math.PI / 2, 0]) });
    P.push({ geo: cone(0.2, 0.4, 3), color: C.wood, m: xform([S.x + Math.sin(S.yaw) * 1.45, y + 2.6, S.z + Math.cos(S.yaw) * 1.45], [Math.PI / 2, 0, -S.yaw], [1, 1, 0.3]) });
    P.push({ geo: box(1.0, 0.24, 0.07), color: C.hide, m: xform([S.x - Math.sin(S.yaw) * 0.3, y + 2.15, S.z - Math.cos(S.yaw) * 0.3], [0, S.yaw + 0.5, 0]) });
    for (let i = 0; i < 4; i++) { const a = i * 1.6 + S.yaw; P.push({ geo: box(0.4, 0.3, 0.35), color: C.stoneDark, m: xform([S.x + Math.sin(a) * 0.3, y + 0.1, S.z + Math.cos(a) * 0.3], [0, a, 0]) }); }
  }
  return P;
}

const BUILDERS = { camp: buildCamp, chest: buildSealed, ruin: buildRuin, boss: buildBoss, vista: buildVista, shrine: buildShrine };
/** 통과하지 못하게 막는 큰 덩어리(장소 기준 x, z, 반지름, 높이) */
const SOLIDS = {
  camp: [[0, -6.2, 0.35, 3], [-4.2, -3.2, 1.6, 2.4], [4.4, -4.0, 1.3, 2]],
  chest: [[0, 0, 1.7, 0.9]],
  ruin: [[-2.6, 3.4, 0.8, 8], [2.6, 3.4, 0.8, 8], [-4.6, -1.0, 0.7, 5], [4.6, -1.2, 0.7, 3], [-4.4, -4.6, 0.7, 6], [4.5, -4.8, 0.7, 2], [0, -2.2, 1.2, 1.1]],
  boss: [[0, -7.6, 0.4, 3]],
  vista: [[-2.2, 1.2, 0.9, 2]],
  shrine: [[0, -5.2, 1.5, 6], [0, -3.0, 0.9, 1.8]],
};

export const poisSystem = {
  name: 'pois',
  game: null,
  live: null,       // id → 지키는 적 무리 { P, ents:[{e, id, dead}], killed, spawned }
  trial: null,      // 진행 중인 도전 제단
  _owner: null,     // 적 id → 무리
  _scanT: 0, _hudT: 0, _markT: 0, _beamT: 0,
  _landDue: false,  // 실내에서 바깥 기록을 불러왔다: 나온 뒤 _landLoaded
  _bossGroup: null,
  updrafts,

  init(game) {
    this.game = game;
    this.live = new Map(); this._owner = new Map(); this.trial = null;
    this._yaw = {}; this._pos = {}; this._sc = {};
    for (const P of POIS) { this._yaw[P.id] = hash01(P.id) * TAU; this._sc[P.id] = poiScale(P); this._pos[P.id] = new THREE.Vector3(P.x, P.y, P.z); }
    updrafts.init(game);
    this._build(game);
    const ev = game.events;
    updrafts.listen(ev);
    ev.on('enemy:dead', (p) => this._onDead(p));
    ev.on('enemy:respawn', () => this._dropGroups());
    ev.on('rest', () => this._onRest());
    ev.on('player:hurt', (p) => {
      if (!this.trial || !(p?.dmg > 0)) return;
      if (this.trial.mode === 'nohit') this._failTrial('맞았다');
      else if (this.trial.goal === 'braziers') this._snuff();
    });
    ev.on('player:death', () => { if (this.trial) this._failTrial('쓰러졌다', true); });
    ev.on('interior', (p) => {
      if (p?.on) { this._landDue = false; if (this.trial) this._failTrial('자리를 떠났다', true); this._setVisible(false); return; }
      this._setVisible(this.enabled());
      if (this._landDue) { this._landDue = false; this._landLoaded(); }
    });
    this._interactables(game);
    this._syncMode();
  },

  // ---------------------------------------------------------------- 상태
  _all(st = this.game.state) { if (!st.pois || typeof st.pois !== 'object' || Array.isArray(st.pois)) st.pois = {}; return st.pois; },
  /** 저장된 상태(읽기 전용으로 쓴다. 없으면 빈 것). */
  state(id) { return this._all()[id] || EMPTY; },
  _w(id) { const A = this._all(); return A[id] || (A[id] = {}); },
  get(id) { return POI_BY_ID[id] || null; },
  /** 장소 기준 좌표(로컬 x, y, z) → 세계 좌표. 크기와 방향을 함께 쓴다. */
  _at(P, lx, ly, lz, out = new THREE.Vector3()) {
    const yaw = this._yaw[P.id], k = this._sc[P.id] || 1, cs = Math.cos(yaw), sn = Math.sin(yaw);
    return out.set(P.x + (lx * cs + lz * sn) * k, P.y + ly * k, P.z + (lz * cs - lx * sn) * k);
  },
  /** 지키는 적이 지금 있어야 하는가(처음이거나, 소탕한 뒤 충분히 쉬었거나). */
  armed(P) {
    const s = this.state(P.id);
    if (!s.c) return true;
    if (P.type === 'camp') return (s.r | 0) >= R.campRearmRests;
    if (P.type === 'boss') return (s.r | 0) >= R.bossRearmRests;
    if (P.type === 'shrine') return (s.r | 0) >= (R.shrineRearmRests ?? R.campRearmRests);
    return false;
  },
  /** 통과한 도전 제단을 다시 열기까지 남은 휴식 횟수(0이면 지금 도전할 수 있다). */
  trialRestsLeft(P) {
    const s = this.state(P.id);
    return s.c ? Math.max(0, (R.shrineRearmRests ?? R.campRearmRests) - (s.r | 0)) : 0;
  },
  onNewGame(state) { this._landDue = false; this._all(state); this._syncMode(); this._resetLive(); },
  onLoad(state) { this._all(state); this._syncMode(); this._resetLive(); this._landLoaded(); },
  /**
   * 활공하던 중에 저장된 기록: 그 높이에서 깨어나면 떨어져 죽으니 바로 아래 땅에 내려놓는다. 아래가 물이면 마지막으로 딛은 자리로. 두 모드 모두.
   * 이야기 모드는 첫 임무(M01)를 마친 뒤부터: 그 전에는 막차에서 떨어지는 장면이 제 높이에서 다시 시작한다.
   */
  _landLoaded() {
    const g = this.game, p = g?.player, ph = g?.physics, inside = !!(g.interior || ph?.interior);
    this._landDue = this.enabled() && inside; // 실내에서 불러왔다: 바깥으로 나온 뒤에 땅을 찾는다('interior')
    if (inside || !p?.teleport || !ph?.groundAt || (!this.enabled() && g.state?.flags?.['q.M01'] !== 'done')) return;
    const { x, y, z } = p.pos, at = ph.groundAt(x, z, y + 1), safe = p.safe?.clone?.();
    if (!(y - Math.max(at.y, 0) > 5)) return;
    if (at.platform || at.y > 0) p.teleport(x, at.y + 0.02, z);
    else if (safe) p.teleport(safe.x, safe.y + 0.02, safe.z);
    if (safe) p.safe.copy(safe);
  },
  /**
   * 탐험 장소 층은 자유 탐험(state.mode 'open')에서만 돈다. 이야기 모드에서는 구조물·빛기둥·상자·이정표를 숨기고,
   * 막는 덩어리(콜라이더)를 빼고, 상호작용·나침반 표식·지키는 적을 모두 끈다(이야기 기록에 덤 경험치·무기가 생기지 않게).
   */
  enabled() { return this.game?.state?.mode === 'open'; },
  _syncMode() {
    const on = this.enabled(), ph = this.game?.physics;
    if (on && !this._cols) {
      this._cols = [];
      for (const c of this._solidSpecs || []) { const col = ph?.addCollider?.({ ...c }); if (col) this._cols.push(col); }
    } else if (!on && this._cols) {
      for (const c of this._cols) ph?.removeCollider?.(c);
      this._cols = null;
    }
    updrafts.sync(on);
    this._setVisible(on && !ph?.interior);
    if (!on) { if (this.trial) this._failTrial('자리를 떠났다', true); if (this.live) for (const G of [...this.live.values()]) this._dropGroup(G, true); }
  },
  onSave(state) { this._all(state); },
  _resetLive() {
    this.live.clear(); this._owner.clear(); this.trial = null; this._bossGroup = null;
    updrafts.reset();
    this._refreshMarks(); this._trialMarker(null);
    this._scanT = 0; this._beamT = 0; this._markT = 0;
    this._markers(true);
    this._refreshChests();
    this._refreshBeams(true);
  },

  // ---------------------------------------------------------------- 조회(지도·의뢰)
  /** [{id, type, name, x, z, region, level, discovered, cleared, active, glide}] — active: 지키는 적이 지금 있다. */
  list() {
    return POIS.map((P) => { const s = this.state(P.id); return { id: P.id, type: P.type, name: P.name, x: P.x, z: P.z, region: P.region, level: P.level, discovered: !!s.d, cleared: !!s.c, active: this.armed(P) && P.type !== 'vista', glide: !!P.glide, guarded: !!P.guard?.length }; });
  },
  typeInfo(type) { const T = POI_TYPES[type]; return T ? { label: T.label, icon: T.icon, color: T.color, hint: T.hint } : null; },
  types() { return POI_TYPE_ORDER.slice(); },
  /** {found, total, cleared, bossDown, bossName, bossFound, level:[아래, 위]} */
  regionSummary(regionId) {
    let found = 0, total = 0, cleared = 0, bossDown = false, bossName = '', bossFound = false;
    for (const P of POIS) {
      if (P.region !== regionId) continue;
      const s = this.state(P.id);
      total++; if (s.d) found++; if (s.c) cleared++;
      if (P.type === 'boss') { bossName = P.boss.name; bossDown = !!s.c; bossFound = !!s.d; }
    }
    return { found, total, cleared, bossDown, bossName, bossFound, level: REGION_LEVEL[regionId] || [1, 1] };
  },
  /** 전체 진행: {found, total, cleared} */
  summary() { let found = 0, cleared = 0; for (const P of POIS) { const s = this.state(P.id); if (s.d) found++; if (s.c) cleared++; } return { found, total: POIS.length, cleared }; },

  /** 빠른 이동 자리: 직접 찾아간 전망 지점(다른 전망 지점에서 보기만 한 곳은 빼고) [{id, name, x, z}] */
  travelPoints() {
    return POIS.filter((P) => { if (P.type !== 'vista') return false; const s = this.state(P.id); return !!s.d && !s.f; }).map((P) => ({ id: P.id, name: P.name, x: P.x, z: P.z }));
  },
  /** 솟는 바람 자리(지도용) [{id, x, z, y, top, r, region}] */
  vents() { return updrafts.list(); },
  /**
   * 그곳이 무엇을 주는가: { text, tier:'common'|'rare'|'epic'|'legend', first }.
   * first: 첫 보상이 아직 남아 있다. 발견하기 전에는 종류만 말하고(무엇인지는 가 봐야 안다), 발견하면 이름까지 말한다.
   */
  rewardInfo(id) {
    const P = POI_BY_ID[id];
    if (!P) return null;
    const g = this.game, s = this.state(id), RW = P.reward || {}, chest = !!CHEST_AT[P.type];
    const first = P.type === 'camp' ? !(s.c && s.o) : chest ? !s.o : !s.c;
    const pay = (f) => { const p = poiPayout(P, g?.sys?.progress?.tier?.() || 1, f); return `경험치 +${p.xp}${p.coin ? ` · 은화 +${p.coin}` : ''}`; };
    if (!first) {
      const again = P.type === 'camp' || P.type === 'boss' || P.type === 'shrine';
      return { text: again ? `다시 ${P.type === 'shrine' ? '통과' : '처치'}하면 ${pay(false)}` : P.type === 'vista' ? '이미 둘러봤다' : '이미 비었다', tier: 'common', first: false };
    }
    if (P.type === 'vista') return { text: s.d ? `${pay(true)} · 주변 지도` : '주변 지도', tier: 'common', first: true };
    const charmId = RW.charm || glideChestCharm(P, g?.state?.gear?.owned?.charms || []), Cm = CHARMS[charmId];
    const items = RW.items || [], shard = !s.c && (P.type === 'camp' || P.type === 'shrine');
    const tier = RW.weapon || RW.armor ? 'epic' : Cm ? (['rare', 'epic', 'legend'].includes(Cm.tier) ? Cm.tier : 'rare') : shard || items.some(([k]) => RARE_ITEMS.has(k)) ? 'rare' : 'common';
    const out = [];
    if (s.d) {
      if (WEAPONS[RW.weapon]) out.push(`무기 ${WEAPONS[RW.weapon].name}`);
      if (ARMOR[RW.armor]) out.push(`방어구 ${ARMOR[RW.armor].name}`);
      if (Cm) out.push(`부적 ${Cm.name}`);
      for (const [k, n] of items) out.push(`${itemName(k)} ${n}`);
      if (shard) out.push('부적 조각 1');
    } else {
      if (RW.weapon || RW.armor) out.push('장비 하나');
      if (Cm) out.push(P.glide && !RW.charm ? '귀한 부적 하나' : '부적 하나');
      if (shard) out.push('부적 조각 하나');
      if (items.length) out.push('재료');
    }
    return { text: plain(g, out.join(' · ')) || pay(true), tier, first: true }; // 물건 이름은 알림·가방과 같은 낱말로
  },

  // ---------------------------------------------------------------- 구조물
  /** 지역 색조: 밝기는 그대로 두고 지역의 색을 조금 섞는다(같은 종류의 구조물이 지역마다 달라 보이게). */
  _tintOf(P, out) {
    const c = out.set(REGIONS[P.region]?.palette?.accent || '#ffffff'), l = Math.max(0.05, 0.299 * c.r + 0.587 * c.g + 0.114 * c.b);
    c.multiplyScalar(1 / l);
    const k = P.region === 5 ? 0.22 : 0.42, v = 0.92 + hash01('tint' + P.id) * 0.16; // 깊은목의 보라는 진해서 조금만
    c.r = Math.min(1.7, 1 + (c.r - 1) * k) * v; c.g = Math.min(1.7, 1 + (c.g - 1) * k) * v; c.b = Math.min(1.7, 1 + (c.b - 1) * k) * v;
    return c;
  },
  _build(game) {
    if (!game.scene) return;
    const mat = patchLandmark(patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }))); // night fill: ruins and shrines are not black silhouettes
    this.mat = mat;
    this.meshes = {};
    const add = (mesh, name) => { mesh.name = name; mesh.frustumCulled = false; mesh.castShadow = false; mesh.receiveShadow = true; game.scene.add(mesh); return mesh; };
    for (const type of POI_TYPE_ORDER) {
      const list = POIS.filter((P) => P.type === type);
      const { geometry } = mergeParts(BUILDERS[type]());
      const im = add(new THREE.InstancedMesh(geometry, mat, list.length), 'poi-' + type);
      list.forEach((P, i) => {
        const k = this._sc[P.id];
        _q.setFromEuler(_e.set(0, this._yaw[P.id], 0));
        im.setMatrixAt(i, _m.compose(_p.set(P.x, P.y, P.z), _q, _s.set(k, k, k)));
        im.setColorAt(i, this._tintOf(P, _c));
        // 막는 덩어리(자리만 적어 둔다. 실제 콜라이더는 자유 탐험일 때만 _syncMode가 넣는다)
        for (const [lx, lz, r, hh] of SOLIDS[type] || []) {
          const v = this._at(P, lx, 0, lz, _p);
          (this._solidSpecs || (this._solidSpecs = [])).push({ type: 'cyl', x: v.x, z: v.z, r: r * k, y0: P.y - 1, y1: P.y + hh * k, surface: 'rock', walkable: hh < 1.2, poi: P.id });
        }
      });
      im.instanceMatrix.needsUpdate = true;
      im.instanceColor.needsUpdate = true;
      this.meshes[type] = im;
    }
    // 빛기둥: 아래가 짙고 위로 갈수록 옅어진다. 낮에도 보이게 가산이 아니라 보통 혼합을 쓴다.
    const bg = new THREE.CylinderGeometry(0.55, 1.0, 1, 6, 8, true);
    bg.translate(0, 0.5, 0);
    const bp = bg.attributes.position, col = new Float32Array(bp.count * 4);
    for (let i = 0; i < bp.count; i++) { const k = Math.pow(1 - bp.getY(i), 1.6); col[i * 4] = col[i * 4 + 1] = col[i * 4 + 2] = 1; col[i * 4 + 3] = k; }
    bg.setAttribute('color', new THREE.BufferAttribute(col, 4));
    const bmat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide, forceSinglePass: true, fog: false, toneMapped: false }); // 앞뒤 색이 같아 한 번에 그려도 똑같다
    // 기둥마다 짙기가 다르다(멀거나 아직 모르는 곳은 흐리게): 인스턴스 속성 aK 를 투명도에 곱한다
    this._beamA = new THREE.InstancedBufferAttribute(new Float32Array(POIS.length), 1);
    this._beamA.setUsage(THREE.DynamicDrawUsage);
    bg.setAttribute('aK', this._beamA);
    bmat.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aK;\nvarying float vBeamK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvBeamK = aK;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBeamK;').replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vBeamK;');
    };
    bmat.customProgramCacheKey = () => 'poi-beam';
    this.beams = add(new THREE.InstancedMesh(bg, bmat, POIS.length), 'poi-beams');
    this.beams.receiveShadow = false; this.beams.renderOrder = 3;
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // 제 색: 붉은 기나 누런 기가 도는 종류(야영지·우두머리·상자·제단)는 흰빛을 더 섞는다. 짙은 호박색과 붉은색은 '아직 버겁다'는 뜻으로만 쓴다
    this._beamCol = POIS.map((P) => new THREE.Color(POI_TYPES[P.type].color).lerp(new THREE.Color('#ffffff'), P.type === 'ruin' || P.type === 'vista' ? 0.18 : 0.6));
    this._beamTint = BEAM_TINT.map((c) => (c ? new THREE.Color(c) : null));
    POIS.forEach((P, i) => { this.beams.setColorAt(i, this._beamCol[i]); this.beams.setMatrixAt(i, ZERO); });
    this._beamK = new Float32Array(POIS.length).fill(-1); this._beamW = new Float32Array(POIS.length).fill(1);
    this._beamG = new Int8Array(POIS.length); // 색 단계(0 제 색, 1 호박색, 2 붉은색)
    this._beamPos = POIS.map((P) => this._at(P, ...BEAM_AT[P.type]));
    // 상자(몸통·뚜껑)
    this.chestList = POIS.filter((P) => CHEST_AT[P.type]);
    this.chestBody = add(new THREE.InstancedMesh(mergeParts(buildChestBody()).geometry, mat, this.chestList.length), 'poi-chest');
    this.chestLid = add(new THREE.InstancedMesh(mergeParts(buildChestLid()).geometry, mat, this.chestList.length), 'poi-chest-lid');
    this.chestLid.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this._chestPos = {};
    this.chestList.forEach((P, i) => {
      const v = this._chestPos[P.id] = this._at(P, ...CHEST_AT[P.type]);
      _q.setFromEuler(_e.set(0, this._yaw[P.id], 0));
      this.chestBody.setMatrixAt(i, _m.compose(v, _q, _s.set(1, 1, 1)));
      this.chestBody.setColorAt(i, _c.set('#ffffff'));
      this.chestLid.setColorAt(i, _c.set('#ffffff'));
    });
    this.chestBody.instanceMatrix.needsUpdate = true;
    // 고정물
    this.statics = add(new THREE.Mesh(mergeParts(buildStatics()).geometry, mat), 'poi-statics');
    // 시험 표시: 고리 시험의 고리와 화로 시험의 불테. 시험 중에만 그린다.
    const mg = new THREE.TorusGeometry(1, 0.055, 6, 32);
    this.marks = add(new THREE.InstancedMesh(mg, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.92, depthWrite: false, fog: false, toneMapped: false }), MARK_MAX), 'poi-marks');
    this.marks.receiveShadow = false; this.marks.renderOrder = 4; this.marks.visible = false;
    for (let i = 0; i < MARK_MAX; i++) { this.marks.setMatrixAt(i, ZERO); this.marks.setColorAt(i, _c.set('#ffffff')); }
    updrafts.build(game.scene);
    this._refreshChests();
  },
  _setVisible(on) {
    for (const m of [...Object.values(this.meshes || {}), this.beams, this.chestBody, this.chestLid, this.statics]) if (m) m.visible = on;
    if (this.marks && !on) this.marks.visible = false;
    updrafts.setVisible(on);
  },
  /** 그리기 횟수(검사용): 장소 층이 쓰는 메시 수(시험 표시와 솟는 바람까지 모두 보일 때) */
  drawCalls() { return Object.keys(this.meshes || {}).length + (this.beams ? 1 : 0) + (this.chestBody ? 2 : 0) + (this.statics ? 1 : 0) + (this.marks ? 1 : 0) + updrafts.drawCalls(); },

  /** 상자 뚜껑과 색을 상태에 맞춘다(봉인: 어둡게 / 열 수 있음: 제 색 / 열었음: 뚜껑 젖힘). */
  _refreshChests() {
    if (!this.chestLid) return;
    this.chestList.forEach((P, i) => {
      const s = this.state(P.id), yaw = this._yaw[P.id], open = !!s.o, sealed = !open && this._sealed(P);
      const v = this._chestPos[P.id], cs = Math.cos(yaw), sn = Math.sin(yaw);
      _q.setFromEuler(_e.set(open ? -1.9 : 0, yaw, 0, 'YXZ'));
      this.chestLid.setMatrixAt(i, _m.compose(_p.set(v.x - 0.41 * sn, v.y + 0.62, v.z - 0.41 * cs), _q, _s.set(1, 1, 1)));
      _c.set(open ? '#8a857c' : sealed ? '#77736c' : '#ffffff');
      this.chestBody.setColorAt(i, _c); this.chestLid.setColorAt(i, _c);
    });
    this.chestLid.instanceMatrix.needsUpdate = true;
    if (this.chestBody.instanceColor) this.chestBody.instanceColor.needsUpdate = true;
    if (this.chestLid.instanceColor) this.chestLid.instanceColor.needsUpdate = true;
  },
  /** 상자가 아직 잠겨 있는가: 지키는 적이 남아 있다. */
  _sealed(P) {
    return !!(P.foes || P.guard) && !this.state(P.id).c;
  },

  /** 빛기둥 하나의 짙기 0..1 (0 = 보이지 않는다). 전망 지점과 발견한 곳은 멀리서도, 모르는 곳은 가까이에서만 흐리게. */
  _beamAlpha(P, s, d) {
    const todo = P.type === 'vista' ? !s.c : (P.type === 'camp' || P.type === 'boss') ? this.armed(P) : (CHEST_AT[P.type] ? !s.o : !s.c);
    if (!todo) return 0;
    if (s.d || P.type === 'vista') return d < R.beamShowR ? Math.min(1, (R.beamShowR - d) / 80) * (P.type === 'camp' && s.c ? 0.6 : 1) : 0;
    return d < R.beamNearR ? R.beamDim * Math.min(1, (R.beamNearR - d) / 25) : 0;
  },
  /** 빛기둥: 아직 할 일이 남은 곳만, 보이는 거리 안에서. 가까이 가면 가늘어진다. 색은 권장 레벨과 지금 레벨의 차이. */
  _refreshBeams(force) {
    if (!this.beams) return;
    const pl = this.game.player, px = pl?.pos.x ?? 0, pz = pl?.pos.z ?? 0, lv = this._level();
    let dirty = false, tinted = false, faded = false;
    for (let i = 0; i < POIS.length; i++) {
      const P = POIS[i], s = this.state(P.id), d = Math.hypot(P.x - px, P.z - pz);
      let k = this._beamAlpha(P, s, d);
      // 가까이서는 가늘게, 멀수록 굵게(멀리서도 몇 픽셀 폭으로 보이게)
      let w = k > 0 ? (d < 60 ? 0.3 + 0.7 * d / 60 : 1 + Math.min(3.5, (d - 60) / 100)) : 1;
      k = Math.fround(Math.round(k * 20) / 20); w = Math.round(w * 8) / 8; // fround: 저장한 값(Float32)과 그대로 견줄 수 있게
      // 색은 보이는 기둥만, 단계가 바뀌었을 때만 올린다
      const t = beamTier(P.level, lv);
      if (k > 0 && this._beamG[i] !== t) { this._beamG[i] = t; this.beams.setColorAt(i, this._beamTint[t] || this._beamCol[i]); tinted = true; }
      if (this._beamA.array[i] !== k) { this._beamA.array[i] = k; faded = true; }
      if (!force && this._beamK[i] === k && this._beamW[i] === w) continue;
      this._beamK[i] = k; this._beamW[i] = w; dirty = true;
      if (k <= 0) this.beams.setMatrixAt(i, ZERO);
      else this.beams.setMatrixAt(i, _m.compose(this._beamPos[i], _q.identity(), _s.set(this._beamW[i] * (0.4 + 0.6 * k), BEAM_H[P.type], this._beamW[i] * (0.4 + 0.6 * k))));
    }
    if (dirty) this.beams.instanceMatrix.needsUpdate = true;
    if (tinted) this.beams.instanceColor.needsUpdate = true;
    if (faded) this._beamA.needsUpdate = true;
  },
  /** 지금 레벨(빛기둥 색의 기준) */
  _level() { return Math.max(1, (this.game.sys?.progress?.level?.() ?? this.game.state?.ripen ?? 1) | 0); },
  /** 검사·지도용: 그 장소의 빛기둥 {k: 짙기, tint: 0 제 색 | 1 호박색 | 2 붉은색} */
  beamOf(id) {
    const P = POI_BY_ID[id], pl = this.game.player;
    if (!P || !this.enabled()) return { k: 0, tint: 0 };
    return { k: this._beamAlpha(P, this.state(id), Math.hypot(P.x - (pl?.pos.x ?? 0), P.z - (pl?.pos.z ?? 0))), tint: beamTier(P.level, this._level()) };
  },

  // ---------------------------------------------------------------- 상호작용
  _interactables(game) {
    if (!game.addInteractable) return;
    const free = () => game.mode === 'play' && !game.physics?.interior && !game.ui?.modalOpen && this.enabled();
    const gain = (P) => { const I = this.rewardInfo(P.id); return I?.first && I.text ? ` · ${I.text}` : ''; };
    for (const P of POIS) {
      const k = this._sc[P.id] || 1;
      if (CHEST_AT[P.type]) {
        game.addInteractable({
          pos: this._chestPos?.[P.id] || this._pos[P.id], radius: 2.6 * Math.max(1, k), priority: 1.2, // 곁에 쓰러진 적(시체 태우기)보다 상자가 먼저 잡힌다
          enabled: () => free() && !this.state(P.id).o,
          label: () => (this._sealed(P) ? '잠긴 상자 · 지키는 적을 모두 쓰러뜨린다' : P.type === 'ruin' ? '유적 궤짝을 연다' : '상자를 연다') + gain(P),
          onInteract: () => this._openChest(P),
        });
      } else if (P.type === 'vista') {
        game.addInteractable({
          pos: this._pos[P.id], radius: 4.5 * k, priority: 0.2,
          enabled: () => free() && !this.state(P.id).c,
          label: () => '둘러본다' + gain(P),
          onInteract: () => this._lookOut(P),
        });
      } else if (P.type === 'shrine') {
        const altar = this._at(P, 0, 0, -2.0);
        altar.y = P.y + 1;
        game.addInteractable({
          pos: altar, radius: 3.2 * k, priority: 0.3,
          enabled: () => free() && !this.trial,
          label: () => { const n = this.trialRestsLeft(P); return n > 0 ? `이미 통과함 · 쉼터에서 ${n}번 더 쉬면 다시 도전할 수 있다` : `시험을 시작한다 · ${this._trialLine(P)}${gain(P)}`; },
          onInteract: () => { if (this.trialRestsLeft(P) > 0) { sfx(game, 'uiDeny', { volume: 0.4 }); return; } this._startTrial(P); },
        });
        // 화로 시험: 시험 중에만 화로 넷에 손이 닿는다
        if (P.trial.goal === 'braziers') BRAZIERS.forEach((b, i) => {
          const at = this._at(P, b[0], 0, b[2]);
          at.y = P.y + 1;
          game.addInteractable({
            pos: at, radius: 2.6 * k, priority: 1,
            enabled: () => free() && this.trial?.P === P && this.trial.goal === 'braziers' && !this.trial.lit[i],
            label: () => `화로에 불을 붙인다 · ${this.trial ? this.trial.lit.filter(Boolean).length : 0} / 4`,
            onInteract: () => this._lightBrazier(i),
          });
        });
      }
    }
    for (const S of SIGNPOSTS) {
      game.addInteractable({
        pos: new THREE.Vector3(S.x, height(S.x, S.z) + 1, S.z), radius: 2.6, priority: -0.2,
        enabled: free,
        label: () => `이정표 · ${S.road} · ${S.to} 방향 ${S.dist} m${game.sys.screens?.map?.setWaypoint ? ' · 지도에 표시한다' : ''}`,
        onInteract: () => {
          const map = game.sys.screens?.map, on = Number.isFinite(S.tx) && !!map?.setWaypoint;
          if (on) map.setWaypoint(S.tx, S.tz);
          game.sys.hud?.cue?.(`${S.road}: ${S.to}까지 ${S.dist} m${on ? ' · 지도에 표시했다' : ''}`, { key: 'sign', sec: 4, pos: on ? { x: S.tx, z: S.tz } : undefined });
        },
      });
    }
  },
  _trialLine(P) {
    const T = P.trial, goal = this._goalOf(P);
    if (goal === 'rings') return `${T.time}초 안에 솟는 바람을 타고 고리 ${T.rings.length}개를 차례로 지난다`;
    if (goal === 'braziers') return `${T.time}초 안에 화로 넷을 밝히고 ${T.hold}초를 지킨다`;
    return T.mode === 'nohit' ? `한 대도 맞지 않고 물결 ${T.waves.length}개를 처치한다` : `${T.time}초 안에 물결 ${T.waves.length}개를 처치한다`;
  },

  // ---------------------------------------------------------------- 발견
  _discover(P, how = 'near') {
    const s = this._w(P.id), near = how === 'near';
    if (s.d && !(near && s.f)) return false;
    s.d = 1;
    // 다른 전망 지점에서 보기만 한 전망 지점은 아직 이동 자리가 아니다. 직접 가면 그때 찾은 것이 된다.
    if (P.type === 'vista' && !near) s.f = 1; else delete s.f;
    const g = this.game, T = POI_TYPES[P.type];
    if (near) {
      const I = this.rewardInfo(P.id), hub = P.type === 'vista' ? this._reveal(P) : 0;
      const sub = P.type === 'vista'
        ? `${T.label} · ${hub ? `주변 장소 ${hub}곳을 지도에 표시했다` : '주변 장소는 이미 알고 있다'}${g.sys.restSites?.fastTravelTo ? ' · 쉼터에서 이곳으로 이동할 수 있다' : ''}`
        : `${T.label} · 권장 레벨 ${P.level}${P.glide ? ' · 활공으로 닿는다' : ''}${I?.first ? ` · ${I.text}` : ''}`;
      g.sys.hud?.loot?.({ tier: 'rare', tag: '발견', text: P.name, sub });
      sfx(g, 'discover', { volume: 0.5 });
    }
    g.events.emit('poi:discover', { id: P.id, type: P.type, name: P.name, how });
    return true;
  },
  /** 전망 지점에서 보이는 곳(vistaRevealR 안)을 모두 지도에 올린다. 새로 드러난 수를 돌려준다(알림은 부르는 쪽이 한 번만 낸다). */
  _reveal(P) {
    let n = 0;
    for (const Q of POIS) if (Q !== P && Math.hypot(Q.x - P.x, Q.z - P.z) <= R.vistaRevealR && this._discover(Q, 'vista')) n++;
    if (n) { this._markT = 0; this._refreshBeams(false); }
    return n;
  },

  // ---------------------------------------------------------------- 지키는 적
  _spawnGroup(P) {
    const g = this.game, E = g.sys.enemies;
    if (!E?.spawn) return null;
    const G = { P, ents: [], killed: 0, spawned: true, boss: null };
    const yaw = this._yaw[P.id], sc = this._sc?.[P.id] || 1;
    const put = (kind, i, n, r0, r1, opts) => {
      // 앞쪽 반원에 벌려 세운다(뒤쪽은 구조물)
      const a = yaw + (n > 1 ? (i / (n - 1) - 0.5) * 2.6 : 0) + (hash01(P.id + kind + i) - 0.5) * 0.4, r = (r0 + hash01(kind + P.id + i) * (r1 - r0)) * sc;
      const x = P.x + Math.sin(a) * r, z = P.z + Math.cos(a) * r;
      let e = null;
      try { e = E.spawn(kind, x, z, { region: P.region, persistent: true, home: { x: P.x, z: P.z }, leash: 55, source: 'poi', affixes: false, ...opts }); } catch (_) { e = null; }
      if (e) { const rec = { e, id: e.id, dead: false }; G.ents.push(rec); this._owner.set(e.id, G); }
      return e;
    };
    const flat = [];
    for (const [kind, n] of (P.foes || P.guard || P.boss?.adds || [])) for (let i = 0; i < n; i++) flat.push(kind);
    const ring = P.type === 'camp' ? [3.5, 7.5] : P.type === 'boss' ? [5, 9] : [2.6, 4.5];
    // 야영지와 우두머리 곁의 적은 처음부터 서 있다(멀리서 수를 셀 수 있게). 상자·유적을 지키는 쭉정이는 땅속에서 기다린다.
    const stand = P.type === 'camp' || P.type === 'boss';
    // 야영지의 적은 체력만 더 준다(피해·경험치는 그대로): 권장 레벨에서 한 번의 싸움이 되도록
    const tough = (e, k) => { if (e && k > 1) { e.hpMax = Math.round(e.hpMax * k); e.hp = e.hpMax; } return e; };
    const campHp = P.type === 'camp' ? (POI_RULES.campHp || 1) : 1;
    // 정예가 먼저 자리를 얻는다: 무리와 같은 종류면(풀 하나를 나눠 쓴다) 들판의 적이 자리를 채웠을 때 정예가 빠지지 않고 무리에서 하나가 준다
    if (P.elite) tough(put(P.elite[0], 0, 1, 1.5, 2.5, { affixes: P.elite[1], levelMul: 1.25, leader: true }), campHp * (P.type === 'camp' ? (POI_RULES.campEliteHp || 1) : 1));
    flat.forEach((kind, i) => tough(put(kind, i, flat.length, ring[0], ring[1], { noBurrow: stand }), campHp));
    if (P.boss) {
      const B = P.boss;
      const e = put(B.kind, 0, 1, 0, 0.5, { affixes: B.affixes, levelMul: B.mul, scale: B.scale, leader: true, noBurrow: true, reserved: true, signature: P.id });
      if (e) {
        // 체력만 따로 더 키운다(levelMul 은 피해도 함께 올리므로 낮게 두고, 버티는 힘은 hp 배율로 준다)
        if (B.hp > 1) { e.hpMax = Math.round(e.hpMax * B.hp); e.hp = e.hpMax; e.poiseMax = Math.round(e.poiseMax * 1.25); }
        e.name = B.name; e.displayName = B.name; e.affixNames = `${B.name} · ${B.affixes.map((id) => AFFIXES[id]?.name || id).join('·')}`;
        e.poiBoss = P.id;
        try { const row = E._eliteRow?.(e.affixNames, POI_TYPES.boss.color); if (row !== undefined) e.eTagRow = row; } catch (_) { /* 이름표는 선택 */ }
        G.boss = e;
      } else {
        // 우두머리가 자리를 얻지 못했다(풀이 가득): 곁의 적만 세워 두지 않고 거둔 뒤 다음 틱에 다시 시도한다
        this._dropGroup(G, true);
        return null;
      }
    }
    if (!G.ents.length) return null;
    this.live.set(P.id, G);
    return G;
  },
  _valid(rec) { return rec.e && rec.e.inUse && rec.e.id === rec.id; },
  /** 아직 낙과를 알아채지 못한 지키는 적을 깨운다. */
  _rouse(G) {
    const E = this.game.sys.enemies, pos = this.game.player?.pos;
    if (!E?.alert || !pos) return;
    for (const rec of G.ents) if (!rec.dead && this._valid(rec) && rec.e.alive && !rec.e.aggro) { try { E.alert(rec.e, pos); } catch (_) { /* 깨우지 못해도 다음 주기에 다시 한다 */ } }
  },
  _dropGroup(G, despawn) {
    const E = this.game.sys.enemies;
    for (const rec of G.ents) {
      this._owner.delete(rec.id);
      if (despawn && this._valid(rec) && rec.e.alive) { try { E?.despawn?.(rec.e); } catch (_) { /* 이미 거둬졌다 */ } }
    }
    if (this._bossGroup === G) { this._bossGroup = null; if (!this.game.sys.bosses?.active) this.game.sys.hud?.setBoss?.(null); }
    this.live.delete(G.P.id);
  },
  _dropGroups() {
    for (const G of [...this.live.values()]) this._dropGroup(G, false);
    if (this.trial) this._failTrial('자리를 떠났다', true);
  },
  _onDead(p) {
    const e = p?.enemy;
    if (!e) return;
    const T = this.trial;
    if (T) { const rec = T.ents.find((r) => r.id === e.id); if (rec) { rec.dead = true; return; } }
    const G = this._owner.get(e.id);
    if (!G) return;
    this._owner.delete(e.id);
    const rec = G.ents.find((r) => r.id === e.id);
    if (rec && !rec.dead) { rec.dead = true; G.killed++; }
    if (G.ents.every((r) => r.dead)) this._groupCleared(G, e.pos);
  },
  _groupCleared(G, pos) {
    const P = G.P;
    this._dropGroup(G, false);
    this._clear(P, pos);
  },

  // ---------------------------------------------------------------- 끝냄·보상
  /** 장소를 끝낸다: 경험치·은화(처음이 아니면 조금), 숨은 우두머리는 고유 전리품까지. */
  _clear(P, pos) {
    const g = this.game, s = this._w(P.id), first = !s.c, T = POI_TYPES[P.type];
    s.d = 1; delete s.f;
    const pay = poiPayout(P, g.sys.progress?.tier?.() || 1, first);
    const info = first && !s.o ? this.rewardInfo(P.id) : null, chest = !!CHEST_AT[P.type]; // 끝낸 것으로 적기 전에 묻는다
    s.c = 1; s.r = 0;
    if (pay.xp > 0) g.sys.stats?.addEssence?.(pay.xp, 'poi');
    if (pay.coin > 0) g.sys.stats?.addSalt?.(pay.coin, 'poi');
    const isBoss = P.type === 'boss';
    const what = P.type === 'camp' ? (first ? '야영지 소탕 · 상자가 열렸다' : '야영지 다시 소탕') : isBoss ? `${P.boss.name} 처치` : P.type === 'shrine' ? '시험 통과' : P.type === 'vista' ? '둘러봤다' : P.guard ? '지키는 적 처치 · 상자가 열렸다' : '열었다';
    const snd = isBoss ? 'levelUp' : 'chime';
    g.sys.hud?.loot?.({ tier: isBoss ? 'epic' : 'rare', tag: T.label, text: `${P.name} · ${what}`, sub: `경험치 +${pay.xp}${pay.coin ? ` · 은화 +${pay.coin}` : ''}${info && P.type !== 'vista' ? ` · ${chest ? '상자: ' : ''}${info.text}` : ''}`, big: isBoss });
    sfx(g, snd, { volume: 0.6 });
    // 야영지 첫 소탕·도전 제단 첫 통과: 부적 조각 하나가 확정이다
    if (first && (P.type === 'camp' || P.type === 'shrine')) this._giveShard(P);
    // 상자가 없는 종류는 물건 보상도 여기서 준다
    if (first && !CHEST_AT[P.type]) { s.o = 1; this._giveGoods(P); }
    this._refreshChests(); this._refreshBeams(true);
    g.events.emit('poi:clear', { id: P.id, type: P.type, name: P.name, first, pos: pos || this._pos[P.id] });
    if (first) { try { g.save?.(); } catch (_) { /* 저장 실패는 놀이를 막지 않는다 */ } }
  },
  /** 확정 조각을 받을 부적 id: 그곳 적의 부적 가운데 아직 다 채우지 않은 것(가진 것 먼저). 없으면 null. */
  shardTarget(P) {
    const G = this.game.state.gear || {}, owned = G.owned?.charms || [], have = G.shards || {};
    const c = poiShardKinds(P).flatMap((k) => charmsFrom(k)).filter((id) => charmRankable(id) && (have[id] | 0) < SHARD_FULL);
    return c.find((id) => owned.includes(id)) || c[0] || null;
  },
  /** 부적 조각 하나. 넣을 부적이 없으면 같은 값의 은화. */
  _giveShard(P) {
    const g = this.game, hud = g.sys.hud, id = this.shardTarget(P);
    let r = null;
    if (id) { try { r = g.sys.items?.addCharmShard?.(id, 1); } catch (_) { r = null; } }
    if (r?.ok) {
      const name = plain(g, CHARMS[id].name);
      hud?.loot?.({ tier: r.up ? 'epic' : 'rare', tag: r.up ? `부적 ${r.rank}단계` : '부적 조각', text: `${name} ${r.up ? `· ${r.rank}단계` : '조각 +1'}`, sub: r.next ? `${r.rank + 1}단계까지 ${r.next.have} / ${r.next.need}` : '모두 채웠다' });
      return { id, n: 1 };
    }
    g.sys.stats?.addSalt?.(R.shardCoin, 'poi');
    hud?.loot?.({ tier: 'common', tag: '은화', text: '더 채울 부적이 없다', sub: `부적 조각 대신 은화 +${R.shardCoin}` });
    return { id: null, coin: R.shardCoin };
  },
  /** 물건·장비 보상(한 번뿐). */
  _giveGoods(P) {
    const g = this.game, I = g.sys.items, hud = g.sys.hud, RW = P.reward || {}, st = g.state;
    const extraCoin = (n, why) => { g.sys.stats?.addSalt?.(n, 'poi'); hud?.loot?.({ tier: 'common', tag: '은화', text: `${why} (이미 있다)`, sub: `은화 +${n}` }); };
    if (RW.weapon && WEAPONS[RW.weapon]) {
      const W = WEAPONS[RW.weapon], have = (st.gear?.weapons || []).some((w) => w.id === RW.weapon);
      if (have) extraCoin(60, W.name);
      else {
        if (I?.giveWeapon) I.giveWeapon(RW.weapon, { silent: true }); else st.gear.weapons.push({ id: RW.weapon, lv: 0 });
        const req = Object.entries(W.req || {}).map(([k, v]) => `${k === 'str' ? '근력' : '민첩'} ${v}`).join(' · ');
        hud?.loot?.({ tier: 'epic', tag: '무기', text: W.name, sub: `Tab 장비 화면에서 든다${req ? ` · 필요 ${req}` : ''}`, big: true });
        sfx(g, 'levelUp', { volume: 0.5 });
      }
    }
    if (RW.armor && ARMOR[RW.armor]) {
      const A = ARMOR[RW.armor], have = (st.gear?.owned?.armor || []).includes(RW.armor);
      if (have) extraCoin(60, A.name);
      else { I?.giveArmor?.(RW.armor); hud?.loot?.({ tier: 'epic', tag: '방어구', text: A.name, sub: `방어 ${A.head} / ${A.body} · Tab 장비 화면에서 입는다`, big: true }); }
    }
    // 활공으로만 닿는 상자: 희귀 이상 부적 하나가 반드시 들어 있다(data/pois.js GLIDE_CHEST_CHARMS)
    const charmId = RW.charm || glideChestCharm(P, st.gear?.owned?.charms || []);
    if (charmId && CHARMS[charmId]) {
      const Cm = CHARMS[charmId], have = (st.gear?.owned?.charms || []).includes(charmId);
      if (have) extraCoin(P.glide ? 120 : 30, Cm.name);
      else { if (I?.giveCharm) I.giveCharm(charmId); else st.gear.owned.charms.push(charmId); hud?.loot?.({ tier: !RW.charm && Cm.tier && Cm.tier !== 'common' ? Cm.tier : 'rare', tag: P.glide && !RW.charm ? '활공 상자의 부적' : '부적', text: plain(g, Cm.name), sub: `${plain(g, Cm.text)} · Tab 장비 화면에서 낀다`, big: !!P.glide && !RW.charm }); }
    }
    for (const [id, n] of RW.items || []) {
      let ok = true;
      try { ok = I?.addItem ? I.addItem(id, n, { src: 'poi' }) !== false : ((st.items[id] = (st.items[id] || 0) + n), true); } catch (_) { ok = false; }
      if (ok) hud?.loot?.({ tier: id === 'coreStone' || id === 'echoShard' || id === 'flaskShard' ? 'rare' : 'common', tag: '획득', text: `${itemName(id)} +${n}` });
      else extraCoin(8 * n, itemName(id));
    }
  },
  _openChest(P) {
    const g = this.game, s = this._w(P.id);
    if (s.o) return;
    if (this._sealed(P)) {
      const G = this.live.get(P.id);
      if (G) this._rouse(G);
      g.sys.hud?.cue?.('상자가 잠겨 있다. 지키는 적을 모두 쓰러뜨린다.', { key: 'sealed', sec: 3 });
      sfx(g, 'uiDeny', { volume: 0.4 });
      return;
    }
    s.o = 1; s.d = 1;
    sfx(g, 'pickup', { volume: 0.7 });
    // 지키는 적이 없는 상자·유적은 여는 것이 곧 끝내는 것이다
    if (!s.c) this._clear(P, this._chestPos[P.id]);
    this._giveGoods(P);
    this._refreshChests(); this._refreshBeams(true);
    g.events.emit('poi:chest', { id: P.id, type: P.type, name: P.name });
    try { g.save?.(); } catch (_) { /* 저장 실패는 놀이를 막지 않는다 */ }
  },
  _lookOut(P) {
    const g = this.game, n = this._reveal(P);
    this._clear(P);
    g.sys.hud?.loot?.({ tier: 'common', tag: '전망', text: n ? `주변 장소 ${n}곳을 지도에 표시했다` : '주변 지형을 지도에 그렸다' });
    this._markT = 0;
  },

  // ---------------------------------------------------------------- 도전 제단
  /** 이번 시험에서 겨루는 것: 'rings' | 'braziers' | null(적을 처치한다). 활공할 수 없거나 바람이 없으면 고리 대신 물결로 겨룬다. */
  _goalOf(P) {
    const T = P.trial;
    if (T.goal === 'rings') return this.game.player?.abilities?.cloak !== false && updrafts.on && updrafts.get(T.vent) ? 'rings' : null;
    return T.goal || null;
  },
  _startTrial(P) {
    if (this.trial) return false;
    if (!this.armed(P)) return false; // 이미 통과했고 아직 충분히 쉬지 않았다(곧바로 되풀이해 보상을 받지 못하게)
    const g = this.game, T = P.trial, goal = this._goalOf(P);
    this._discover(P, 'near');
    this.trial = { P, mode: T.mode, wave: -1, ents: [], t: T.time || 0, total: T.time || 0, gap: 0.8, done: false, kills: 0, need: T.waves.reduce((a, w) => a + w.reduce((b, k) => b + k[1], 0), 0), goal, ring: 0, lit: goal === 'braziers' ? [0, 0, 0, 0] : null, order: 0, hold: T.hold || 0, snuffT: 0, fxT: 0 };
    if (goal === 'rings') {
      const V = updrafts.get(T.vent);
      g.sys.hud?.cue?.(`시험 시작: ${T.time}초 안에 솟는 바람을 타고 고리 ${T.rings.length}개를 지난다`, { key: 'trial', sec: 6, pos: V });
    } else if (goal === 'braziers') g.sys.hud?.cue?.(`시험 시작: 화로 넷을 밝히고 ${T.hold}초를 지킨다. 맞으면 불이 하나 꺼진다.`, { key: 'trial', sec: 6 });
    else g.sys.hud?.cue?.(T.mode === 'nohit' ? '시험 시작: 한 대도 맞지 않고 모두 처치한다' : `시험 시작: ${T.time}초 안에 모두 처치한다`, { key: 'trial', sec: 4 });
    this._refreshMarks();
    sfx(g, 'bellN', { volume: 0.5 });
    g.events.emit('poi:trial', { id: P.id, state: 'start' });
  },
  _nextWave() {
    const T = this.trial, P = T.P, g = this.game, E = g.sys.enemies;
    T.wave++;
    const W = P.trial.waves[T.wave], flat = [];
    for (const [kind, n] of W) for (let i = 0; i < n; i++) flat.push(kind);
    const pl = g.player;
    flat.forEach((kind, i) => {
      const a = (i / flat.length) * TAU + T.wave * 0.9, r = 7.2 + (i % 2) * 1.6;
      let e = null;
      try { e = E?.spawn?.(kind, P.x + Math.sin(a) * r, P.z + Math.cos(a) * r, { region: P.region, persistent: true, home: { x: P.x, z: P.z }, leash: 60, source: 'poi', affixes: false, aggro: true, noBurrow: true, emerge: !!ENEMIES[kind]?.burrowStart, target: pl ? { x: pl.pos.x, z: pl.pos.z } : undefined }); } catch (_) { e = null; }
      if (e) T.ents.push({ e, id: e.id, dead: false });
    });
    if (!T.goal) g.sys.hud?.cue?.(`물결 ${T.wave + 1} / ${P.trial.waves.length}`, { key: 'wave' + T.wave, sec: 2.5 });
    g.events.emit('poi:trial', { id: P.id, state: 'wave', wave: T.wave });
  },
  _endTrialHud() { if (!this.game.sys.bosses?.active) this.game.sys.hud?.setBoss?.(null); this._refreshMarks(); this._trialMarker(null); },
  /** 시험 표시(고리와 화로 불테)를 상태에 맞춘다. 시험이 없으면 그리지 않는다. */
  _refreshMarks() {
    const M = this.marks, T = this.trial;
    if (!M) return;
    M.visible = !!T?.goal;
    if (!T?.goal) return;
    for (let i = 0; i < MARK_MAX; i++) {
      let on = false;
      if (T.goal === 'rings') {
        const L = T.P.trial.rings, q = L[i];
        if (q && i >= T.ring) {
          const a = i > 0 ? L[i - 1] : null; // 앞 고리에서 오는 쪽을 바라보게 세운다. 첫 고리는 바람 위에 눕힌다.
          _q.setFromUnitVectors(_z, a ? _d.set(q[0] - a[0], (q[1] - a[1]) * 0.3, q[2] - a[2]).normalize() : _d.set(0, 1, 0));
          const next = i === T.ring;
          M.setMatrixAt(i, _m.compose(_p.set(q[0], q[1], q[2]), _q, _s.setScalar(R.ringR * (next ? 1 : 0.8))));
          M.setColorAt(i, _c.set(next ? '#ffc45a' : '#8f8a80'));
          on = true;
        }
      } else if (T.lit && i < 4) {
        this._at(T.P, BRAZIERS[i][0], BRAZIERS[i][1], BRAZIERS[i][2], _p);
        M.setMatrixAt(i, _m.compose(_p, _q.setFromUnitVectors(_z, _d.set(0, 1, 0)), _s.setScalar(T.lit[i] ? 1.25 : 0.8)));
        M.setColorAt(i, _c.set(T.lit[i] ? '#ff9a3a' : '#8f8a80'));
        on = true;
      }
      if (!on) M.setMatrixAt(i, ZERO);
    }
    M.instanceMatrix.needsUpdate = true;
    if (M.instanceColor) M.instanceColor.needsUpdate = true;
  },
  /** 나침반에 다음에 갈 자리를 띄운다(고리 시험). q: 고리 [x, y, z], n: 몇 번째인가 */
  _trialMarker(q, n = 0) {
    const hud = this.game.sys?.hud;
    if (!hud?.setMarker || (this._tmk ?? null) === q) return;
    this._tmk = q;
    hud.setMarker('poiTrial', q ? { x: q[0], z: q[2], icon: '◎', color: '#ffc45a', label: `고리 ${n}` } : null);
  },
  /** 고리 시험: 다음 고리 가운데를 지나면 넘어간다. 땅에 내려도 시간이 남아 있으면 다시 떠오르면 된다. */
  _tickRings(T, pos) {
    const L = T.P.trial.rings, q = L[T.ring], a = T.last || (T.last = pos.clone());
    // 한 걸음 사이에 지나쳤을 수도 있으니 지난 자리와 지금 자리를 이은 선분으로 잰다
    const dx = pos.x - a.x, dy = pos.y - a.y, dz = pos.z - a.z, l2 = dx * dx + dy * dy + dz * dz;
    const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((q[0] - a.x) * dx + (q[1] - a.y) * dy + (q[2] - a.z) * dz) / l2)) : 1;
    const hit = l2 < 3600 && Math.hypot(a.x + dx * t - q[0], a.y + dy * t - q[1], a.z + dz * t - q[2]) <= R.ringHitR;
    a.copy(pos);
    if (hit) {
      T.ring++;
      sfx(this.game, 'chime', { volume: 0.55 });
      fx.emit(q[0], q[1], q[2], 26, COLORS.amber, { speed: 7, up: 2, life: 0.9, size: 0.3, grav: -1, spread: 8 });
      this.game.events.emit('poi:trial', { id: T.P.id, state: 'ring', n: T.ring });
      if (T.ring >= L.length) { this._winTrial(); return true; }
      this._refreshMarks();
      this._hudT = 0;
    }
    this._trialMarker(L[T.ring], T.ring + 1);
    return false;
  },
  /** 화로 시험: 넷이 모두 타는 동안 hold 초를 센다. */
  _tickBraziers(T, dt) {
    const n = T.lit.filter(Boolean).length;
    T.snuffT -= dt; T.fxT -= dt;
    if (T.fxT <= 0) {
      T.fxT = 0.12;
      for (let i = 0; i < 4; i++) if (T.lit[i]) { this._at(T.P, BRAZIERS[i][0], BRAZIERS[i][1] + 0.2, BRAZIERS[i][2], _p); fx.emit(_p.x, _p.y, _p.z, 2, COLORS.ember, { speed: 0.6, up: 2.6, life: 0.8, size: 0.34, grav: 0.6, spread: 0.5 }); }
    }
    if (n === 4) { T.hold -= dt; if (T.hold <= 0) { this._winTrial(); return true; } } else T.hold = T.P.trial.hold;
    return false;
  },
  _lightBrazier(i) {
    const T = this.trial;
    if (!T?.lit || T.lit[i]) return false;
    T.lit[i] = ++T.order; // 붙인 차례(맞으면 마지막에 붙인 것부터 꺼진다)
    sfx(this.game, 'lanternOn', { volume: 0.6 });
    this._at(T.P, BRAZIERS[i][0], BRAZIERS[i][1], BRAZIERS[i][2], _p);
    fx.emit(_p.x, _p.y, _p.z, 18, COLORS.ember, { speed: 1.8, up: 3, life: 0.8, size: 0.3, grav: -1 });
    if (T.lit.every(Boolean)) this.game.sys.hud?.cue?.(`네 화로가 모두 탄다. ${T.P.trial.hold}초를 지킨다.`, { key: 'brazierAll', sec: 3 });
    this._refreshMarks(); this._hudT = 0;
    return true;
  },
  /** 맞으면 마지막에 붙인 불이 꺼진다(한 번에 하나, 1초에 한 번까지). */
  _snuff() {
    const T = this.trial;
    if (!T?.lit || T.snuffT > 0) return;
    let k = -1;
    for (let i = 0; i < 4; i++) if (T.lit[i] && (k < 0 || T.lit[i] > T.lit[k])) k = i;
    if (k < 0) return;
    T.lit[k] = 0; T.snuffT = 1; T.hold = T.P.trial.hold;
    sfx(this.game, 'lanternOff', { volume: 0.6 });
    this.game.sys.hud?.cue?.('맞아서 화로 하나가 꺼졌다', { key: 'snuff', sec: 2.5, tone: 'warn', pos: this._at(T.P, BRAZIERS[k][0], 0, BRAZIERS[k][2]) });
    this._refreshMarks(); this._hudT = 0;
  },
  _failTrial(why, quiet) {
    const T = this.trial, g = this.game;
    if (!T) return;
    this.trial = null;
    const E = g.sys.enemies;
    for (const rec of T.ents) if (this._valid(rec) && rec.e.alive) { try { E?.dismiss?.(rec.e); } catch (_) { /* 이미 없다 */ } }
    this._endTrialHud();
    if (!quiet) {
      g.sys.hud?.cue?.(`시험 실패: ${why}. 제단에 다시 손을 대면 처음부터 시작한다.`, { key: 'trialFail', sec: 5, tone: 'warn' });
      sfx(g, 'uiDeny', { volume: 0.5 });
    }
    g.events.emit('poi:trial', { id: T.P.id, state: 'fail', why });
  },
  _winTrial() {
    const T = this.trial, E = this.game.sys.enemies;
    this.trial = null;
    // 화로 시험은 적이 남아 있어도 끝난다: 남은 적은 물러난다
    for (const rec of T.ents) if (!rec.dead && this._valid(rec) && rec.e.alive) { try { E?.dismiss?.(rec.e); } catch (_) { /* 이미 없다 */ } }
    this._endTrialHud();
    this.game.events.emit('poi:trial', { id: T.P.id, state: 'done' });
    this._clear(T.P);
  },
  _tickTrial(dt) {
    const T = this.trial, P = T.P, g = this.game, pl = g.player;
    if (pl && Math.hypot(pl.pos.x - P.x, pl.pos.z - P.z) > ((T.goal && P.trial.leaveR) || R.trialLeaveR)) { this._failTrial('제단에서 너무 멀어졌다'); return; }
    let alive = 0;
    for (const rec of T.ents) { if (!rec.dead && !this._valid(rec)) rec.dead = true; if (!rec.dead) alive++; }
    if ((T.wave >= 0 || T.goal) && T.mode === 'waves') { T.t -= dt; if (T.t <= 0) { this._failTrial('시간이 다 됐다'); return; } }
    if (T.goal === 'rings') { if (pl && this._tickRings(T, pl.pos)) return; }
    else if (T.goal === 'braziers') {
      // 방해하는 적: 처음 한 무리, 불을 둘 붙이거나 다 쓰러뜨리면 다음 무리. 다 쓰러뜨려도 화로를 밝혀야 끝난다.
      const more = T.wave < P.trial.waves.length - 1 && (T.wave < 0 || alive === 0 || T.lit.filter(Boolean).length >= 2);
      if (more) { T.gap -= dt; if (T.gap <= 0) { T.gap = 1.6; this._nextWave(); } }
      if (this._tickBraziers(T, dt)) return;
    } else if (alive === 0) {
      if (T.wave >= P.trial.waves.length - 1) { this._winTrial(); return; }
      T.gap -= dt;
      if (T.gap <= 0) { T.gap = 1.6; this._nextWave(); }
    }
    this._hudT -= dt;
    if (this._hudT <= 0 && !g.sys.bosses?.active) {
      this._hudT = 0.25;
      const waves = P.trial.waves.length, wv = Math.max(1, T.wave + 1);
      const left = `남은 시간 ${Math.ceil(Math.max(0, T.t))}초`;
      if (T.goal === 'rings') g.sys.hud?.setBoss?.(P.name, Math.max(0, T.t), T.total, `고리 ${T.ring + 1} / ${P.trial.rings.length} · ${left}`);
      else if (T.goal === 'braziers') { const n = T.lit.filter(Boolean).length; g.sys.hud?.setBoss?.(P.name, Math.max(0, T.t), T.total, n === 4 ? `화로를 지킨다 · ${Math.ceil(T.hold)}초` : `화로 ${n} / 4 · ${left}`); }
      else if (T.mode === 'waves') g.sys.hud?.setBoss?.(P.name, Math.max(0, T.t), T.total, `물결 ${wv} / ${waves} · ${left}`);
      else { const dead = T.ents.reduce((a, r) => a + (r.dead ? 1 : 0), 0); g.sys.hud?.setBoss?.(P.name, T.need - dead, T.need, `물결 ${wv} / ${waves} · 맞으면 실패`); }
    }
  },

  // ---------------------------------------------------------------- 쉼
  _onRest() {
    const A = this._all();
    for (const P of POIS) {
      if (P.type !== 'camp' && P.type !== 'boss' && P.type !== 'shrine') continue;
      const s = A[P.id];
      if (s && s.c) s.r = (s.r | 0) + 1;
    }
    this._refreshBeams(true);
  },

  // ---------------------------------------------------------------- 나침반 표식: 발견했지만 끝내지 않은 가까운 곳 셋
  _markers(clear) {
    const hud = this.game.sys?.hud;
    if (!hud?.setMarker) return;
    const pl = this.game.player;
    const best = this._best || (this._best = [null, null, null]), bd = this._bestD || (this._bestD = [0, 0, 0]);
    best[0] = best[1] = best[2] = null; bd[0] = bd[1] = bd[2] = Infinity;
    if (!clear && pl && !this.game.physics?.interior && this.enabled()) {
      for (const P of POIS) {
        const s = this.state(P.id);
        if (!s.d) continue;
        if (P.type === 'camp' || P.type === 'boss' ? !this.armed(P) : (CHEST_AT[P.type] ? s.o : s.c)) continue;
        const d = Math.hypot(P.x - pl.pos.x, P.z - pl.pos.z);
        if (d > 400 || d < 12) continue;
        for (let k = 0; k < 3; k++) if (d < bd[k]) { for (let j = 2; j > k; j--) { bd[j] = bd[j - 1]; best[j] = best[j - 1]; } bd[k] = d; best[k] = P; break; }
      }
    }
    const shown = this._shown || (this._shown = [null, null, null]);
    for (let k = 0; k < 3; k++) {
      const P = best[k];
      if (shown[k] === (P ? P.id : null)) continue;
      shown[k] = P ? P.id : null;
      hud.setMarker('poi' + k, P ? { x: P.x, z: P.z, icon: POI_TYPES[P.type].icon, color: POI_TYPES[P.type].color, label: `${P.name} · ${POI_TYPES[P.type].label}` } : null);
    }
  },

  // ---------------------------------------------------------------- 매 프레임
  fixed(dt, game) { updrafts.fixed(dt, game); },
  update(dt, game) {
    if (game.mode !== 'play' || !game.player) return;
    if (!this.enabled()) return; // 이야기 모드: 장소 층 전체가 꺼져 있다
    if (this.trial) this._tickTrial(dt);
    updrafts.update(dt, game);
    this._scanT -= dt;
    if (this._scanT <= 0) { this._scanT = 0.25; this._scan(game); }
    this._beamT -= dt;
    if (this._beamT <= 0) { this._beamT = 0.5; this._refreshBeams(false); }
    this._markT -= dt;
    if (this._markT <= 0) { this._markT = 1.2; this._markers(false); }
    // 숨은 우두머리 체력바
    const BG = this._bossGroup;
    if (BG && !this.trial) {
      this._hudT -= dt;
      if (this._hudT <= 0) {
        this._hudT = 0.12;
        const e = BG.boss, hud = game.sys.hud;
        if (!e || !e.inUse || !e.alive || game.sys.bosses?.active) { this._bossGroup = null; if (!game.sys.bosses?.active) hud?.setBoss?.(null); }
        else if (e.aggro) { BG.barOn = true; hud?.setBoss?.(BG.P.boss.name, e.hp, e.hpMax, BG.barSub || (BG.barSub = { sub: BG.P.boss.affixes.map((id) => AFFIXES[id]?.name || id).join(' · '), poise: 0, poiseMax: 0 })); }
        else if (BG.barOn) { BG.barOn = false; hud?.setBoss?.(null); }
      }
    }
  },
  _scan(game) {
    if (game.physics?.interior) return;
    const pl = game.player, px = pl.pos.x, pz = pl.pos.z;
    for (let i = 0; i < POIS.length; i++) {
      const P = POIS[i], dx = P.x - px, dz = P.z - pz, d2 = dx * dx + dz * dz;
      if (d2 > R.despawnR * R.despawnR) {
        const G = this.live.get(P.id);
        if (G) { let busy = false; for (const rec of G.ents) if (this._valid(rec) && rec.e.alive && rec.e.aggro) busy = true; if (!busy) this._dropGroup(G, true); }
        continue;
      }
      if (d2 < R.discoverR * R.discoverR && (!this.state(P.id).d || this.state(P.id).f)) this._discover(P, 'near');
      if (d2 < R.spawnR * R.spawnR && !this.live.has(P.id) && (P.foes || P.guard || P.boss) && this.armed(P)) {
        const G = this._spawnGroup(P);
        if (G && G.boss) { this._bossGroup = G; }
      }
      const G = this.live.get(P.id);
      if (G) {
        // 죽지 않고 사라진 적(다른 시스템이 거둔 것)은 없는 것으로 친다
        let left = 0;
        for (const rec of G.ents) { if (!rec.dead && !this._valid(rec)) { rec.dead = true; this._owner.delete(rec.id); } if (!rec.dead) left++; }
        if (left === 0) { if (G.killed > 0) this._groupCleared(G); else this._dropGroup(G, false); }
        else if (G.boss && !this._bossGroup) this._bossGroup = G;
        // 상자·궤짝 앞까지 오면 숨어 있던 것들이 모두 일어난다(땅속에 남아 상자가 잠긴 채로 있지 않게)
        else if (CHEST_AT[P.type] && d2 < 49 * this._sc[P.id] ** 2) this._rouse(G);
      }
    }
  },

  // ---------------------------------------------------------------- 개발·검사용
  /** 장소 앞으로 옮긴다(?dev=1 검사). */
  debugGoto(id, back = 14) {
    const P = POI_BY_ID[id], pl = this.game.player;
    if (!P || !pl) return false;
    const yaw = this._yaw[id], x = P.x + Math.sin(yaw) * back, z = P.z + Math.cos(yaw) * back;
    pl.teleport(x, height(x, z) + 0.2, z, yaw + Math.PI);
    return true;
  },
  /** 지금 나와 있는 지키는 적(또는 시험의 적)을 모두 쓰러뜨린다. 쓰러뜨린 수를 돌려준다. */
  debugKill(id) {
    const E = this.game.sys.enemies, list = this.trial && this.trial.P.id === id ? this.trial.ents : (this.live.get(id)?.ents || []);
    let n = 0;
    for (const rec of list.slice()) if (this._valid(rec) && rec.e.alive) { E.applyHit(rec.e, { dmg: 1e7, poiseDmg: 0, kind: 'heavy', source: 'player' }); n++; }
    return n;
  },
};

const EMPTY = Object.freeze({});
