// 길가의 작은 조우(자유 탐험 전용, docs/OPEN_WORLD.md "길"): 오픈월드 길과 샛길을 따라 띄엄띄엄 선 것들.
// 길이 비어 있다는 평에 대한 답이다. 적은 적 시스템의 인스턴스 풀을, 꾸러미는 전리품 풀을 그대로 쓴다. 채집 더미만 메시 하나(가까이 있을 때만 그린다).
//
// - 자리는 길 모양에서 한 번 계산한다(결정적). 쉼터·마을·보스 자리·탐험 장소·가파른 땅·물가·서로 apart m 안은 건너뛴다.
//     길: SPACING m마다 하나, 길에서 옆으로 6~9 m. 늘 2~3체짜리 순찰·매복.
//     샛길: 지역마다 장소·쉼터·마을을 가장 짧게 잇는 선(최소 신장 트리)을 따라 trail.first m부터 trail.spacing m마다. 길이 없는 지역도 채운다.
//           절반은 무리, 넷에 하나는 채집 더미, 넷에 하나는 꾸러미(MIX 순서 그대로).
// - 무리: 낙과가 SPAWN_R 안으로 오면 세우고, 싸우지 않는 채로 DESPAWN_R 밖으로 나가면 거둔다. 한 번에 MAX_LIVE 무리까지.
//   쓰러뜨린 무리는 쉼터에서 쉬거나 쓰러지기 전까지 다시 나오지 않는다(들판 적과 같은 규칙). 저장하지 않는다.
// - 채집 더미와 꾸러미: 무리 쪽 코드를 지나지 않는다. 가져간 날을 적어 두고(state.roadside.taken) back 일이 지나면 다시 놓인다.
// - 적의 수치·경험치·전리품은 들판 적과 같다(enemies.spawn에 지역만 넘긴다). 한 화면의 종류 수 상한(enemies.kindRoom)도 지킨다.
// - 처치·정예 의뢰를 받아 둔 지역에서는 무리가 찾는 적으로 바뀐다(수는 그대로, 정예 의뢰면 앞의 하나가 정예).
// API (game.sys.roadside): points() → [{id, x, z, region, what, foes, cleared, live}], huntPoints(region, kind), enabled()
import * as THREE from 'three';
import { owRoads, height, normal, regionAt } from '../world/heightfield.js';
import { ENEMIES, SPAWN_EXCLUDE, VILLAGE_FALLBACK, REST_FALLBACK } from '../data/enemies.js';
import { POIS, REGION_LEVEL } from '../data/pois.js';
import { BOSSES } from '../data/bosses.js';
import { GATHER_BY_KEY, MATERIAL_NAMES } from '../data/cargo.js';
import { itemName } from '../data/items.js';
import { isOpen } from './progress.js';

export const ROADSIDE = {
  spacing: 160, first: 110, side: [6, 9], spawnR: 85, despawnR: 150, maxLive: 2, restClear: 70, poiClear: 50, apart: 100, minSlopeY: 0.8,
  trail: { first: 70, spacing: 120, end: 50 },   // 샛길: 앞쪽 장소에서 first m, 그다음 spacing m마다, 다음 장소 end m 앞까지
  propIn: 90, propOut: 120, reach: 2.6,          // 채집 더미·꾸러미가 놓이는 거리, 치우는 거리, 꾸러미를 줍는 거리
  back: { gather: 1, loot: 3 },                  // 가져간 뒤 다시 놓이기까지(게임 날짜)
};
/** 샛길 자리의 내용 순서: 무리 50%, 채집 25%, 꾸러미 25% */
export const TRAIL_MIX = ['gather', 'loot', 'pack', 'pack'];
/** 지역별 무리(그 지역에 사는 종류만). 자리마다 하나를 고른다. */
const PACKS = [
  [[['chaff', 2]], [['chaff', 2], ['unripe', 1]], [['shell', 1], ['chaff', 1]]],
  [[['crab', 2]], [['chaff', 2], ['crab', 1]], [['shell', 2]]],
  [[['mole', 2]], [['shell', 2]], [['hunter', 1], ['chaff', 2]]],
  [[['deer', 2]], [['pilgrim', 1], ['chaff', 2]], [['shell', 2]]],
  [[['wolf', 3]], [['shell', 2]], [['pilgrim', 2]]],
  [[['shell', 2], ['chaff', 1]], [['wolf', 2]], [['deer', 2]]],
];
/** 샛길의 무리: 그 지역의 색이 짙은 종류. 쭉정이는 넣지 않는다(지역 0의 쭉정이 비율이 상한 65%에 붙어 있다). 자리 순서대로 돌아가며 쓴다. */
const TRAIL_PACKS = [
  [[['unripe', 2]], [['shell', 1], ['unripe', 1]]],
  [[['crab', 2]], [['crab', 1], ['unripe', 1]]],
  [[['mole', 2]], [['hunter', 1], ['mole', 1]], [['hunter', 1], ['shell', 1]]],
  [[['pilgrim', 2]], [['deer', 1], ['pilgrim', 1]]],
  [[['wolf', 2]], [['wolf', 1], ['deer', 1]]],
  [[['pilgrim', 2], ['wolf', 1]], [['hunter', 1], ['shell', 1]]],
];
/** 지역별 채집 더미(data/cargo.js의 채집점과 같은 것) */
const TRAIL_GATHER = ['scrap', 'herb', 'scrap', 'herb', 'ice', 'scrap'];
/** 지역별 꾸러미: 은화는 lootCoin(지역), 물건은 자리마다 하나 */
const TRAIL_LOOT = [['tonic', 'oilCan'], ['whetstone', 'tonic'], ['whetstone', 'oilCan'], ['tonic', 'saltPinch'], ['whetstone', 'tonic'], ['tonic', 'whetstone']];
export const lootCoin = (region) => 8 + 2 * (REGION_LEVEL[region]?.[0] || 1);
const hash01 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; };

/** 조우를 놓으면 안 되는 자리인가: 쉼터·마을·스폰 금지·보스 자리·탐험 장소 곁. world events도 같은 규칙을 쓴다. */
export function placeBlocked(x, z, R = ROADSIDE) {
  for (const [sx, sz] of REST_FALLBACK) if (Math.hypot(x - sx, z - sz) < R.restClear) return 'rest';
  for (const v of VILLAGE_FALLBACK) if (Math.hypot(x - v.x, z - v.z) < v.r + 20) return 'village';
  for (const e of SPAWN_EXCLUDE) if (Math.hypot(x - e.x, z - e.z) < e.r + 10) return 'exclude';
  for (const B of Object.values(BOSSES)) { const A = B.open?.arena || B.arena; if (A && !A.interior && Math.hypot(x - A.x, z - A.z) < A.r + 45) return 'arena'; }
  for (const P of POIS) if (Math.hypot(x - P.x, z - P.z) < R.poiClear) return 'poi';
  return null;
}
/** 무리가 서기 시작하는 거리. 쉼터에 서 있는 동안에는 곁의 무리를 세우지 않는다(쉬는 자리의 그리기 횟수가 늘지 않는다). */
export function wakeDist(x, z, R = ROADSIDE) {
  let d = R.spawnR;
  for (const [sx, sz] of REST_FALLBACK) d = Math.min(d, Math.hypot(x - sx, z - sz) - 5);
  return Math.max(R.restClear - 5, d);
}
/** 서 있을 만한 땅인가(물가·가파른 곳 제외) */
export const groundOk = (x, z, R = ROADSIDE) => height(x, z) >= 0.6 && normal(x, z, 2).y >= R.minSlopeY;

/** 한 지역의 장소·쉼터·마을을 가장 짧게 잇는 선분들 [[ax, az], [bx, bz], 길이] (프림, 결정적) */
export function trailEdges(region) {
  const N = [
    ...POIS.filter((P) => P.region === region).map((P) => [P.x, P.z]),
    ...REST_FALLBACK.filter(([x, z]) => regionAt(x, z) === region).map(([x, z]) => [x, z]),
    ...VILLAGE_FALLBACK.filter((v) => regionAt(v.x, v.z) === region).map((v) => [v.x, v.z]),
  ];
  const E = [];
  if (N.length < 2) return E;
  const D = N.map((q) => Math.hypot(q[0] - N[0][0], q[1] - N[0][1])), from = N.map(() => 0), done = N.map((_, i) => i === 0);
  for (let n = 1; n < N.length; n++) {
    let j = -1;
    for (let i = 0; i < N.length; i++) if (!done[i] && (j < 0 || D[i] < D[j])) j = i;
    done[j] = true;
    E.push([N[from[j]], N[j], D[j]]);
    for (let i = 0; i < N.length; i++) { const d = Math.hypot(N[i][0] - N[j][0], N[i][1] - N[j][1]); if (!done[i] && d < D[i]) { D[i] = d; from[i] = j; } }
  }
  return E;
}

/** 길과 샛길 모양에서 조우 자리를 계산한다(순수 함수: tools/openworld.test.mjs가 그대로 부른다). */
export function roadsidePoints() {
  const R = ROADSIDE, out = [];
  const blocked = (x, z) => !!placeBlocked(x, z, R) || out.some((o) => Math.hypot(x - o.x, z - o.z) < R.apart);
  for (const S of owRoads()) {
    const path = S.path || S.pts || [];
    let acc = R.spacing - R.first, n = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 1e-6) continue;
      let t = 0;
      while (acc + (L - t) >= R.spacing) {
        t += R.spacing - acc; acc = 0;
        const k = t / L, rx = a[0] + (b[0] - a[0]) * k, rz = a[1] + (b[1] - a[1]) * k;
        const id = `${S.id}:${n++}`;
        const side = (hash01(id) < 0.5 ? -1 : 1) * (R.side[0] + hash01(id + 's') * (R.side[1] - R.side[0]));
        const nx = -(b[1] - a[1]) / L, nz = (b[0] - a[0]) / L;
        let x = rx + nx * side, z = rz + nz * side;
        // 양옆이 다 벼랑인 협곡·고갯길에서는 길 한가운데를 막고 선다(길바닥은 늘 평평하다)
        if (!groundOk(x, z, R) && !groundOk(rx - nx * side, rz - nz * side, R)) { x = rx; z = rz; }
        if (blocked(x, z) || !groundOk(x, z, R)) continue;
        const region = regionAt(x, z);
        const packs = (PACKS[region] || PACKS[0]).filter((pk) => pk.every(([kind]) => ENEMIES[kind] && (ENEMIES[kind].regions || []).includes(region)));
        const foes = packs.length ? packs[Math.floor(hash01(id + 'p') * packs.length) % packs.length] : [['chaff', 2]];
        out.push({ id, x, z, y: height(x, z), region, what: 'pack', foes, road: S.name || S.id, yaw: Math.atan2(rx - x, rz - z) });
      }
      acc += L - t;
    }
  }
  // 샛길. 내용은 전체 순서대로 돌아가고(비율이 정확하다), 무리와 물건은 지역 안에서 돌아간다.
  let k = 0;
  for (let region = 0; region < 6; region++) {
    const np = { pack: 0, gather: 0, loot: 0 };
    let n = 0;
    for (const [a, b, L] of trailEdges(region)) {
      for (let t = R.trail.first; t < L - R.trail.end; t += R.trail.spacing) {
        const x = a[0] + (b[0] - a[0]) * t / L, z = a[1] + (b[1] - a[1]) * t / L;
        if (blocked(x, z) || !groundOk(x, z, R) || regionAt(x, z) !== region) continue;
        const what = TRAIL_MIX[k++ % TRAIL_MIX.length], i = np[what]++;
        const P = { id: `trail${region}:${n++}`, x, z, y: height(x, z), region, what, foes: [], road: '샛길', yaw: Math.atan2(a[0] - x, a[1] - z) };
        if (what === 'pack') P.foes = TRAIL_PACKS[region][i % TRAIL_PACKS[region].length];
        else if (what === 'gather') P.gather = TRAIL_GATHER[region];
        else P.loot = TRAIL_LOOT[region][i % TRAIL_LOOT[region].length];
        out.push(P);
      }
    }
  }
  return out;
}

/** 들판에서 늘 혼자 나오는 센 종류가 한 길목에 서는 수: 사냥꾼 셋이면 체력만 1,200이 넘는다(그 지역의 다른 무리는 400~500) */
const HUNT_MAX = { hunter: 1, deer: 2 };
/**
 * 의뢰가 찾는 적에 맞춘 무리(systems/bounties.js wants). 수는 그대로 두고 종류만 바꾼다. 찾는 것이 없거나 그 지역에 살지 않으면 null.
 * HUNT_MAX가 있는 종류는 거기까지만 서고 나머지 자리는 본래 무리가 채운다.
 * 쭉정이는 들판 어디에나 있으므로 바꾸지 않는다. 거꾸로 걷는 것은 길목에 서지 않는다(regions가 비어 있다).
 */
export function huntFoes(P, want) {
  if (P.what !== 'pack' || !want?.enemy || want.enemy === 'chaff' || !(ENEMIES[want.enemy]?.regions || []).includes(P.region)) return null;
  const all = P.foes.reduce((a, f) => a + f[1], 0), n = Math.min(all, HUNT_MAX[want.enemy] ?? all), out = [[want.enemy, n]];
  let rest = all - n;
  for (const [kind, c] of P.foes) { const m = kind === want.enemy ? 0 : Math.min(c, rest); if (m > 0) { out.push([kind, m]); rest -= m; } }
  return out;
}

/**
 * 무리 하나를 세운다. foes: [[종류, 수]…], P: {id, x, z, region, yaw}. 한 화면의 종류 수 상한에 걸린 종류는 이미 나온 종류로 바꾼다.
 * o: enemies.spawn에 더 넘길 것(함수면 (종류, 순번) → 객체). 반환: 실제로 선 적들
 */
export function spawnPack(game, foes, P, o = {}) {
  const E = game.sys.enemies, out = [];
  if (!E?.spawn) return out;
  const flat = [];
  for (const [kind, n] of foes) for (let k = 0; k < n; k++) flat.push(kind);
  let last = null;
  flat.forEach((want, i) => {
    const kind = E.kindRoom?.(want) === false ? last : want;
    if (!kind) return;
    const a = (P.yaw || 0) + (flat.length > 1 ? (i / (flat.length - 1) - 0.5) * 1.8 : 0), r = 1.2 + hash01(P.id + i) * 2.4;
    let e = null;
    try { e = E.spawn(kind, P.x + Math.sin(a) * r, P.z + Math.cos(a) * r, { region: P.region, persistent: true, home: { x: P.x, z: P.z }, leash: 45, source: 'road', packId: 'road:' + P.id, ...(typeof o === 'function' ? o(kind, i) : o) }); } catch (_) { e = null; }
    if (e) { last = kind; out.push(e); }
  });
  return out;
}

export const roadsideSystem = {
  name: 'roadside',
  init(game) {
    this.game = game;
    this._pts = null; this._live = new Map(); this._cleared = new Set(); this._owner = new Map(); this._t = 0;
    this._wake = {}; this._props = new Map(); this._pickPos = new THREE.Vector3(0, -9999, 0);
    const ev = game.events;
    ev.on('enemy:dead', (p) => this._onDead(p?.enemy));
    // 쉬거나 쓰러지면 적 시스템이 모든 적을 거두고 다시 세운다: 우리 기록도 비운다(쓰러뜨린 무리가 돌아온다)
    const reset = () => { this._live.clear(); this._owner.clear(); this._cleared.clear(); };
    ev.on('rest', reset); ev.on('player:revive', reset); ev.on('enemy:respawn', () => { this._live.clear(); this._owner.clear(); });
    ev.on('interior', () => { this._live.clear(); this._owner.clear(); this._clearProps(); });
    // 의뢰를 받으면 저만치 서 있던 무리를 거둔다: 다시 다가갈 때 찾는 적으로 선다
    ev.on('bounty:take', () => { const p = game.player; if (p) for (const G of [...this._live.values()]) if (Math.hypot(G.P.x - p.pos.x, G.P.z - p.pos.z) > 40 && !G.ents.some((r) => r.e?.aggro)) this._drop(G); });
    game.addInteractable?.({
      pos: () => this._pickPos, radius: 3, priority: 0.2,
      enabled: () => !!this._pile, label: () => (this._pile ? `채집 · ${GATHER_BY_KEY[this._pile.P.gather].name} 더미` : ''),
      onInteract: () => { if (this._pile) this._gather(this._pile); },
    });
  },
  onNewGame(state) { this._reset(state); },
  onLoad(state) { this._reset(state); },
  _reset(state) {
    this._live.clear(); this._owner.clear(); this._cleared.clear(); this._clearProps();
    if (isOpen(this.game)) this._taken(state);
  },
  /** 가져간 채집 더미·꾸러미 {자리 id: 가져간 날}. 옛 저장에는 없다. */
  _taken(st = this.game.state) {
    let S = st.roadside;
    if (!S || typeof S !== 'object' || Array.isArray(S)) S = st.roadside = {};
    if (!S.taken || typeof S.taken !== 'object' || Array.isArray(S.taken)) S.taken = {};
    return S.taken;
  },
  _day() { return this.game.sky?.day ?? this.game.state?.day ?? 1; },
  /** 이 채집 더미·꾸러미가 지금 놓여 있을 때인가 */
  ready(P) { const d = this._taken()[P.id]; return d == null || this._day() >= d + ROADSIDE.back[P.what]; },
  enabled() { return isOpen(this.game); },
  _points() { return this._pts || (this._pts = roadsidePoints()); },
  points() { return this._points().map((P) => ({ id: P.id, x: P.x, z: P.z, region: P.region, what: P.what, foes: P.foes, road: P.road, cleared: P.what === 'pack' ? this._cleared.has(P.id) : !this.ready(P), live: this._live.has(P.id) || this._props.has(P.id) })); },

  /** 이 종류(없으면 아무 적)가 나올, 아직 비우지 않은 길목 */
  huntPoints(region, kind) {
    return this._points().filter((P) => P.what === 'pack' && P.region === region && !this._cleared.has(P.id) && (!kind || P.foes.some((f) => f[0] === kind) || !!huntFoes(P, { enemy: kind })));
  },

  _onDead(e) {
    if (!e) return;
    const G = this._owner.get(e.id);
    if (!G) return;
    this._owner.delete(e.id);
    G.left--;
    if (G.left <= 0) { this._live.delete(G.P.id); this._cleared.add(G.P.id); }
  },
  _spawn(P) {
    const G = { P, ents: [], left: 0 };
    // 이 지역의 처치·정예 의뢰를 받아 두었으면 찾는 적이 길목에 서 있다
    const want = this.game.sys.bounties?.wants?.(P.region) || null;
    for (const e of spawnPack(this.game, huntFoes(P, want) || P.foes, P, want?.elite ? (kind, i) => (i === 0 ? { elite: true, leader: true } : {}) : undefined)) { G.ents.push({ e, id: e.id }); G.left++; this._owner.set(e.id, G); }
    if (G.left > 0) this._live.set(P.id, G);
  },
  _drop(G) {
    const E = this.game.sys.enemies;
    for (const r of G.ents) {
      this._owner.delete(r.id);
      if (r.e && r.e.inUse && r.e.id === r.id && r.e.alive) { try { E?.despawn?.(r.e); } catch (_) { /* 이미 거둬졌다 */ } }
    }
    this._live.delete(G.P.id);
  },

  // ---------------------------------------------------------------- 채집 더미·꾸러미
  _clearProps() { if (this._props) for (const Q of [...this._props.values()]) this._hide(Q); this._pile = null; },
  _show(P) {
    const g = this.game, Q = { P, drop: null };
    if (P.what === 'loot') {
      // 전리품 풀의 빛 조각 하나(새 메시 없음). 꾸러미 표시(cache)를 달아 두면 멀어져도 저절로 주워지지 않고 저장되지도 않는다.
      Q.key = 'road:' + P.id;
      try { Q.drop = g.sys.loot?._spawn?.({ kind: 'cache', id: P.id, n: 1, tier: 'rare', cache: Q.key }, P.x, P.y + 0.7, P.z, true) || null; } catch (_) { Q.drop = null; }
      if (!Q.drop) return;
    }
    this._props.set(P.id, Q);
    if (P.what === 'gather') this._drawPiles();
  },
  _hide(Q) {
    this._props.delete(Q.P.id);
    if (Q.drop && Q.drop.on && Q.drop.cache === Q.key) { Q.drop.on = false; Q.drop.cache = null; }
    if (this._pile === Q) this._pile = null;
    if (Q.P.what === 'gather') this._drawPiles();
  },
  /** 가까운 채집 더미 하나를 그린다: collect의 채집점 모양과 재질을 그대로 빌린 인스턴스 메시 하나(그리기 1회, 그림자 없음). */
  _drawPiles() {
    let near = null, bd = Infinity;
    const p = this.game.player;
    for (const Q of this._props.values()) if (Q.P.what === 'gather' && p) { const d = Math.hypot(Q.P.x - p.pos.x, Q.P.z - p.pos.z); if (d < bd) { bd = d; near = Q; } }
    const C = this.game.sys.collect, src = near ? C?.nodeMeshes?.[near.P.gather] : null;
    if (!src) { if (this.mesh) this.mesh.visible = false; this._drawn = null; return; }
    if (this._drawn === near.P.id && this.mesh?.visible) return;
    if (!this.mesh) {
      this.mesh = new THREE.InstancedMesh(src.geometry, src.material, 4);
      this.mesh.name = 'collect.roadside'; // 바깥 전용(game.js OUTDOOR_ONLY): 실내용 셰이더를 따로 엮지 않는다
      this.mesh.castShadow = false; this.mesh.receiveShadow = true;
      this.game.scene?.add?.(this.mesh);
    }
    this.mesh.geometry = src.geometry; this.mesh.visible = true; this._drawn = near.P.id;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i < 4; i++) {
      const a = i * 1.75 + hash01(near.P.id) * 6.28, r = i ? 0.75 + hash01(near.P.id + i) * 0.5 : 0, x = near.P.x + Math.cos(a) * r, z = near.P.z + Math.sin(a) * r, s = (i ? 0.95 : 1.35) + hash01(near.P.id + 's' + i) * 0.3;
      this.mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, height(x, z) - 0.03, z), q.setFromAxisAngle(up, a * 1.7), new THREE.Vector3(s, s, s)));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.computeBoundingSphere();
  },
  _gather(Q) {
    const g = this.game, P = Q.P, T = GATHER_BY_KEY[P.gather], n = 2 + T.amount[1]; // 채집점 두 곳쯤의 몫
    if (!this.ready(P)) return;
    this._taken()[P.id] = this._day();
    this._hide(Q);
    if (g.sys.items?.addItem) g.sys.items.addItem(T.item, n, { src: 'gather' }); else g.state.items[T.item] = (g.state.items[T.item] || 0) + n;
    g.ui?.toast?.(`${MATERIAL_NAMES[T.item] || T.name} +${n}`, '', 2200);
    try { g.audio?.sfx?.(P.gather === 'scrap' ? 'mine' : P.gather === 'herb' ? 'chop' : 'pickup', { volume: 0.55 }); } catch (_) { /* optional sound */ }
    g.events.emit('collect:gather', { id: P.id, item: T.item, n, region: P.region, type: P.gather, credited: true });
  },
  _takeLoot(Q) {
    const g = this.game, P = Q.P, coin = lootCoin(P.region);
    this._taken()[P.id] = this._day();
    this._hide(Q);
    g.sys.stats?.addSalt?.(coin, 'road');
    let ok = false;
    try { ok = g.sys.items?.addItem?.(P.loot, 1, { src: 'road' }) !== false; } catch (_) { ok = false; }
    g.sys.hud?.loot?.({ tier: 'rare', tag: '길가의 꾸러미', text: ok ? `${itemName(P.loot)} +1` : `${itemName(P.loot)} (가득 참)`, sub: `은화 +${coin}` });
    try { g.audio?.sfx?.('pickup', { volume: 0.7 }); } catch (_) { /* optional sound */ }
    g.events.emit('road:loot', { id: P.id, item: P.loot, coin });
  },
  /** 매 프레임: 꾸러미 줍기(전리품 풀이 먼저 거뒀어도 곁에 있었으면 주운 것이다), 손이 닿는 채집 더미 고르기 */
  _touch(p) {
    this._pile = null;
    if (!this._props.size || p.state === 'dead') return;
    for (const Q of [...this._props.values()]) {
      const P = Q.P, d = Math.hypot(P.x - p.pos.x, P.z - p.pos.z), dy = Math.abs(P.y - p.pos.y);
      if (P.what === 'gather') { if (d < 3 && dy < 3) { this._pile = Q; this._pickPos.set(P.x, P.y + 0.4, P.z); } continue; }
      const gone = !Q.drop.on || Q.drop.cache !== Q.key;
      if (dy < 3 && d < (gone ? ROADSIDE.reach + 1.4 : ROADSIDE.reach)) this._takeLoot(Q);
      else if (gone) { Q.drop = null; this._hide(Q); } // 다른 이유로 치워졌다(실내에 들어감, 풀이 비워짐): 다음에 다시 놓는다
    }
  },

  update(dt, game) {
    if (this._props.size && game.mode === 'play' && game.player && this.enabled()) this._touch(game.player);
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 0.5;
    if (game.mode !== 'play') return;
    const p = game.player;
    if (!this.enabled() || !p || game.interior || game.physics?.interior) { if (this._live.size) for (const G of [...this._live.values()]) this._drop(G); if (this._props.size) this._clearProps(); return; }
    const R = ROADSIDE;
    for (const P of this._points()) {
      if (P.what === 'pack') continue;
      const d = Math.hypot(P.x - p.pos.x, P.z - p.pos.z), Q = this._props.get(P.id);
      if (Q ? d > R.propOut : false) this._hide(Q);
      else if (!Q && d < R.propIn && this.ready(P)) this._show(P);
    }
    // 멀어진 무리는 거둔다(싸우는 중이면 둔다)
    for (const G of [...this._live.values()]) {
      const d = Math.hypot(G.P.x - p.pos.x, G.P.z - p.pos.z);
      if (d > R.despawnR && !G.ents.some((r) => r.e && r.e.inUse && r.e.id === r.id && r.e.aggro)) this._drop(G);
    }
    if (this._live.size >= R.maxLive || game.sys.bosses?.active || p.state === 'dead') return;
    let best = null, bd = Infinity;
    for (const P of this._points()) {
      if (P.what !== 'pack' || this._live.has(P.id) || this._cleared.has(P.id)) continue;
      const d = Math.hypot(P.x - p.pos.x, P.z - p.pos.z);
      if (d < bd && d < (this._wake[P.id] ?? (this._wake[P.id] = wakeDist(P.x, P.z))) && d > 30 && Math.abs(P.y - p.pos.y) < 60) { bd = d; best = P; }
    }
    if (best) this._spawn(best);
  },
};
