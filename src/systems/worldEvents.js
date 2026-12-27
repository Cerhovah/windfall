// 들판의 사건(자유 탐험 전용, docs/OPEN_WORLD_CONTENT.md): 들판을 다니다 보면 이따금 길을 벗어날 까닭이 하나 생긴다.
//
// - 때: 들판에서 보낸 시간(실내·마을·보스전·메뉴는 세지 않는다)으로 6~9분마다 하나. 한 번에 하나만. 5분이 지나면 사라진다. 저장하지 않는다.
// - 벌어지지 않는 때: 레벨 3 전, 보스전, 실내, 마을, 싸우는 중이거나 시험 중, 매복이 나온 지 30초 안. 그때는 때를 미루고 다시 살핀다.
// - 자리: 지금 자리에서 150~350 m. 레벨이 버겁지 않은 지역, 길가 조우와 같은 금지 구역(쉼터·마을·보스 자리·장소 곁) 밖의 평평한 땅. 가는 길이 덜 험한 곳을 고른다.
// - 종류: 정예 사냥(hunt, 정예 하나와 졸개. 정예를 쓰러뜨리면 끝), 보급 꾸러미(supply, 하늘에서 떨어진 꾸러미를 지키는 무리. 꾸러미를 주우면 끝),
//   거둠이의 꾸러미(reaper, 밤에만. 거둠이가 지키는 꾸러미를 주우면 끝: 싸우든 몰래 집든 좋다).
// - 시작할 때 연출가를 30초 붙잡는다(director.hold): 사건과 매복이 겹치지 않는다.
//   그동안 쉬거나 쓰러져 적이 모두 거둬지면, 아직 쓰러뜨리지 않은 것만 다시 다가갈 때 선다.
// - 화면: 제 표식 하나와 한 줄 신호만 쓴다. '다음' 안내(progress.nextGoal)는 건드리지 않는다. 실내에서는 표식을 내린다.
//   빛기둥과 꾸러미는 메시 하나다(그리기 1회). 전리품 풀은 쓰지 않는다: 풀이 비어 있을 때 켜면 그리기가 셋 더 든다.
// - 이벤트: worldEvent:start {kind, x, z, region}, worldEvent:done {kind, region}, worldEvent:expire {kind}
// API (game.sys.worldEvents): current() → {kind, name, x, z, region, left} | null, start(kind?) (검사용: 조건을 따지지 않는다), enabled()
import * as THREE from 'three';
import { height, normal, regionAt } from '../world/heightfield.js';
import { ENEMIES, VILLAGE_FALLBACK, isNightHour } from '../data/enemies.js';
import { POI_RULES, REGION_LEVEL } from '../data/pois.js';
import { CHARMS, charmRankable, itemName } from '../data/items.js';
import { charmsFrom } from '../data/loot.js';
import { isOpen } from './progress.js';
import { placeBlocked, spawnPack, wakeDist } from './roadside.js';

export const WORLD_EVENTS = {
  every: [360, 540],     // 다음 사건까지 들판에서 보내는 시간(초)
  life: 300, grace: 60,  // 사라지기까지(초). 그 자리에서 싸우는 중이거나 이미 손을 댔으면 이만큼 더 기다린다
  dist: [150, 350], level: 3, ambushGap: 30, hold: 30,
  spawnR: 90, despawnR: 170, reach: 2.6, retry: 3, tries: 28, levelAhead: 2, roadGap: 60,
  fall: 7,               // 보급 꾸러미가 내려앉는 시간(초)
};
export const EVENT_KINDS = {
  hunt: { name: '정예 사냥', color: '#f0e6cf' }, // 호박색과 붉은색은 쓰지 않는다: 장소 빛기둥에서 '아직 버겁다'는 뜻이다(BEAM_TINT)
  supply: { name: '보급 꾸러미', color: '#8fd3c9' },
  reaper: { name: '거둠이가 지키는 꾸러미', color: '#c3a4e6', night: true },
};
/** 지역별 정예 사냥 [정예가 될 종류, 졸개]와 보급을 지키는 무리(그 지역에 사는 종류만) */
export const HUNTS = [
  [['shell', [['unripe', 1]]], ['unripe', [['shell', 1]]]],
  [['crab', [['crab', 1]]], ['shell', [['crab', 1]]]],
  [['hunter', [['mole', 1]]], ['shell', [['mole', 1]]]],
  [['deer', [['pilgrim', 1]]], ['pilgrim', [['pilgrim', 1]]]],
  [['wolf', [['wolf', 2]]], ['deer', [['wolf', 1]]]],
  [['hunter', [['shell', 1]]], ['shell', [['pilgrim', 1]]]],
];
export const GUARDS = [
  [['unripe', 1], ['shell', 1]], [['crab', 2]], [['mole', 1], ['shell', 1]], [['pilgrim', 2]], [['wolf', 3]], [['shell', 1], ['pilgrim', 1]],
];
/** 꾸러미 모양: 반지름, 떠 있는 높이, 떨어지기 시작하는 높이, 떨어지는 동안 커 보이는 배수(멀리서도 보이게), 곁의 가는 빛줄기 높이 */
const GEM = { r: 0.32, y: 0.75, lift: 70, big: 8, pole: 7 };
/** 꾸러미에 든 것 */
const PARCEL = { supply: [['tonic', 1], ['whetstone', 1]], reaper: [['iceShard', 2], ['scrap', 3], ['tonic', 1]] };

/** 보상: 지역 권장 레벨 아래 값(L)에 비례한다. 전망 의뢰 하나보다 조금 적다. */
export function eventReward(kind, region) {
  const L = REGION_LEVEL[region]?.[0] || 1;
  return { xp: 30 + 10 * L, coin: (kind === 'hunt' ? 10 : 16) + 3 * L, items: PARCEL[kind] || [], shard: kind === 'hunt' };
}
const regionOf = (x, z) => (Math.hypot(x, z) < 215 ? 5 : regionAt(x, z));
const inVillage = (x, z, pad = 20) => VILLAGE_FALLBACK.some((v) => Math.hypot(x - v.x, z - v.z) < v.r + pad);
function sfx(game, name, opts) { try { game?.audio?.sfx?.(name, opts); } catch (_) { /* optional sound */ } }

/** 사건이 서도 되는 자리인가. 반환: 막힌 까닭 | null */
export function eventSpotFail(x, z, level) {
  if (Math.hypot(x, z) > 1100 || !(height(x, z) > 1.5)) return 'water';
  if ((REGION_LEVEL[regionOf(x, z)]?.[0] || 1) > level + WORLD_EVENTS.levelAhead) return 'level';
  const b = placeBlocked(x, z);
  if (b) return b;
  if (normal(x, z, 2).y < 0.84) return 'slope';
  const y = height(x, z); // 싸울 자리: 둘레 6 m가 고르다
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; if (Math.abs(height(x + Math.cos(a) * 6, z + Math.sin(a) * 6) - y) > 2.6) return 'rough'; }
  return null;
}
/** 곧장 가는 길의 험한 정도: 벼랑·물을 지나는 몫 */
function pathCost(ax, az, bx, bz) {
  const L = Math.hypot(bx - ax, bz - az), n = Math.max(4, Math.ceil(L / 14));
  let c = 0, h0 = height(ax, az);
  for (let i = 1; i <= n; i++) { const h = height(ax + (bx - ax) * i / n, az + (bz - az) * i / n), g = Math.abs(h - h0) / (L / n); if (g > 0.7) c += g; if (h < 0) c += 1; h0 = h; }
  return c;
}

export const worldEventsSystem = {
  name: 'worldEvents',
  game: null, rng: Math.random,
  ev: null,       // 지금 벌어지는 사건
  wait: 0,        // 다음 사건까지 남은 들판 시간
  _t: 0, _seq: 0, _stray: null, // _stray: 끝난 사건에서 살아남은 적. 멀어지면 거둔다

  init(game) {
    this.game = game;
    this._reset();
    const ev = game.events;
    ev.on('enemy:dead', (p) => this._onDead(p?.enemy));
    ev.on('player:revive', () => { this._dropFoes(); this._sweep(null, true); });
    ev.on('interior', (p) => { if (p?.on) { this._dropFoes(); this._sweep(null, true); } });
    ev.on('title:enter', () => this._reset()); // 타이틀 뒤의 들판에 빛기둥이 남지 않게
  },
  enabled() { return isOpen(this.game); },
  onNewGame() { this._reset(); },
  onLoad() { this._reset(); },
  _reset() { if (this.ev) this._close(); this._sweep(null, true); this.ev = null; this._last = null; this.wait = this._roll(); this._t = 0; },
  _roll() { const [a, b] = WORLD_EVENTS.every; return a + this.rng() * (b - a); },
  _level() { return this.game.state?.ripen || 1; },

  current() {
    const E = this.ev;
    return E ? { kind: E.kind, name: EVENT_KINDS[E.kind].name, x: E.x, z: E.z, region: E.region, left: Math.max(0, E.left) } : null;
  },

  // ---------------------------------------------------------------- 때와 조건
  /** 들판에 나와 있는가: 이때만 시간이 흐른다 */
  _afield() {
    const g = this.game, p = g.player;
    if (!p || g.mode !== 'play' || g.interior || g.physics?.interior || g.ui?.modalOpen || g.cutsceneDepth > 0) return false;
    if (p.state === 'dead' || p.state === 'locked' || g.sys.bosses?.active) return false;
    return !inVillage(p.pos.x, p.pos.z);
  },
  /** 지금 시작해도 되는가(들판에 있다는 것은 이미 확인했다). 반환: 막힌 까닭 | null */
  _blocked() {
    const g = this.game, W = WORLD_EVENTS;
    if (this._level() < W.level) return 'level';
    if ((g.sys.enemies?.aggroCount | 0) > 0) return 'fight';
    if (g.sys.pois?.trial) return 'trial';
    if ((g.time ?? 0) - (g.sys.director?.lastAmbushAt ?? -Infinity) < W.ambushGap) return 'ambush';
    if (g.flag?.('enemies.off')) return 'off';
    return null;
  },
  /** 지금 고를 수 있는 종류. 바로 앞의 것은 되풀이하지 않는다. */
  _pick() {
    const g = this.game, night = isNightHour(g.sky?.hours ?? 12) && !g.flag?.('enemies.noElite');
    const L = ['hunt', 'supply', ...(night ? ['reaper'] : [])], out = L.filter((k) => k !== this._last);
    return out[Math.floor(this.rng() * out.length) % out.length];
  },
  _spot() {
    const p = this.game.player.pos, W = WORLD_EVENTS, lv = this._level();
    const road = this.game.sys.roadside?.points?.() || [];
    let best = null, bc = Infinity;
    for (let i = 0; i < W.tries; i++) {
      const a = this.rng() * Math.PI * 2, d = W.dist[0] + this.rng() * (W.dist[1] - W.dist[0]);
      const x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
      if (eventSpotFail(x, z, lv) || road.some((q) => Math.hypot(q.x - x, q.z - z) < W.roadGap)) continue;
      const c = pathCost(p.x, p.z, x, z) + d / 400;
      if (c < bc) { bc = c; best = { x, z }; }
    }
    return best;
  },

  // ---------------------------------------------------------------- 시작과 끝
  /** 사건 하나를 연다. kind와 at은 검사용(없으면 알아서 고른다). 반환: 사건 | null */
  start(kind = null, at = null) {
    const g = this.game;
    if (this.ev || !this.enabled() || !g.player) return null;
    const S = at || this._spot();
    if (!S) return null;
    const k = EVENT_KINDS[kind] ? kind : this._pick(), region = regionOf(S.x, S.z), n = ++this._seq;
    const E = this.ev = {
      id: `we${n}`, kind: k, x: S.x, z: S.z, y: height(S.x, S.z), region, yaw: this.rng() * 6.28, left: WORLD_EVENTS.life, wake: Math.min(WORLD_EVENTS.spawnR, wakeDist(S.x, S.z)), // 쉼터에 서 있는 동안에는 곁에 적을 세우지 않는다
      hunt: HUNTS[region][Math.floor(this.rng() * HUNTS[region].length) % HUNTS[region].length], down: {}, foes: null, fall: k === 'supply' ? WORLD_EVENTS.fall : 0, h: k === 'supply' ? GEM.lift : 0, min: -1,
    };
    this._last = k;
    g.sys.director?.hold?.(WORLD_EVENTS.hold);
    this._beam(E);
    this._mark(E);
    const d = Math.round(Math.hypot(S.x - g.player.pos.x, S.z - g.player.pos.z) / 10) * 10;
    g.sys.hud?.cue?.(`들판의 사건 · ${EVENT_KINDS[k].name} · ${d} m`, { pos: S, sec: 5, key: 'worldEvent' });
    sfx(g, 'quest', { volume: 0.4 });
    g.events.emit('worldEvent:start', { kind: k, x: S.x, z: S.z, region });
    return E;
  },
  _close() {
    const E = this.ev;
    if (!E) return;
    this._dropFoes();
    this.ev = null;
    if (this.beam) this.beam.visible = false;
    this.game.sys.hud?.setMarker?.('worldEvent', null);
  },
  _done() {
    const E = this.ev, g = this.game;
    if (!E) return;
    const R = eventReward(E.kind, E.region), k = 1 + POI_RULES.tierMul * ((g.sys.progress?.tier?.() || 1) - 1);
    const xp = Math.round(R.xp * k), coin = Math.round(R.coin * k), got = [];
    // 정예는 이미 쓰러졌고 남은 졸개는 들판의 적으로 둔다. 꾸러미를 지키던 무리도 그대로 덤빈다.
    this._stray = (this._stray || []).concat(E.foes || []);
    E.foes = null;
    this._close();
    g.sys.stats?.addEssence?.(xp, 'worldEvent');
    g.sys.stats?.addSalt?.(coin, 'worldEvent');
    for (const [id, n] of R.items) { let ok = false; try { ok = g.sys.items?.addItem?.(id, n, { src: 'worldEvent' }) !== false; } catch (_) { ok = false; } if (ok) got.push(`${itemName(id)} +${n}`); }
    if (R.shard) {
      const id = charmsFrom(E.hunt[0]).find((c) => charmRankable(c));
      let r = null;
      try { r = id ? g.sys.items?.addCharmShard?.(id, 1) : null; } catch (_) { r = null; }
      if (r?.ok) got.push(`${CHARMS[id].name} 조각 +1`);
    }
    g.sys.hud?.loot?.({ tier: 'rare', tag: '들판의 사건', text: got.join(' · ') || EVENT_KINDS[E.kind].name, sub: `경험치 +${xp} · 은화 +${coin}` });
    sfx(g, 'quest', { volume: 0.6 });
    g.events.emit('worldEvent:done', { kind: E.kind, region: E.region });
  },
  _expire() {
    const E = this.ev, g = this.game;
    this._close();
    if (!this._inside()) g.sys.hud?.cue?.(`${EVENT_KINDS[E.kind].name}: 때를 놓쳤다`, { sec: 2.6, key: 'worldEvent.end' });
    g.events.emit('worldEvent:expire', { kind: E.kind });
  },

  // ---------------------------------------------------------------- 적
  _onDead(e) {
    const E = this.ev;
    if (!E || !e || !E.foes) return;
    const i = E.foes.findIndex((r) => r.id === e.id);
    if (i < 0) return;
    const r = E.foes.splice(i, 1)[0];
    E.down[r.slot] = true;
    if (E.kind === 'hunt' && r.slot === 0) this._done();
  },
  /** 아직 남은 적의 목록 [[종류, 칸]…]. 0번이 정예(또는 거둠이)다. */
  _roster(E) {
    const L = E.kind === 'reaper' ? [['reaper', 1]] : E.kind === 'hunt' ? [[E.hunt[0], 1], ...E.hunt[1]] : GUARDS[E.region];
    const out = [];
    for (const [kind, n] of L) for (let i = 0; i < n; i++) out.push(kind);
    return out.map((kind, slot) => ({ kind, slot })).filter((q) => !E.down[q.slot]);
  },
  _spawnFoes(E) {
    const g = this.game, En = g.sys.enemies, L = this._roster(E), out = [];
    if (!En?.spawn || !L.length) return;
    // 사냥감은 다른 종류로 바꿀 수 없다: 한 화면의 종류 수가 꽉 찼으면 자리가 날 때까지 기다린다
    if (L[0].slot === 0 && En.kindRoom?.(L[0].kind) === false) return;
    for (const q of L) {
      const lead = E.kind === 'hunt' && q.slot === 0;
      const e = spawnPack(g, [[q.kind, 1]], { id: `${E.id}.${q.slot}`, x: E.x + Math.cos(E.yaw + q.slot * 2.1) * 1.6, z: E.z + Math.sin(E.yaw + q.slot * 2.1) * 1.6, region: E.region, yaw: E.yaw + q.slot * 2.1 }, {
        home: { x: E.x, z: E.z }, packId: E.id, source: 'event', ...(lead ? { elite: true, leader: true } : {}),
      })[0];
      if (e) out.push({ e, id: e.id, slot: q.slot });
      else if (lead) break;
    }
    if (out.length) E.foes = out;
  },
  _dropFoes() {
    const E = this.ev, En = this.game?.sys?.enemies;
    if (!E?.foes) return;
    for (const r of E.foes) if (r.e && r.e.inUse && r.e.id === r.id && r.e.alive) { try { En?.despawn?.(r.e); } catch (_) { /* 이미 거둬졌다 */ } }
    E.foes = null;
  },
  /** 끝난 사건의 남은 적: 들판의 적처럼 멀어지면 거둔다 */
  _sweep(p, all) {
    if (!this._stray?.length) return;
    const En = this.game.sys.enemies;
    this._stray = this._stray.filter((r) => {
      const e = r.e;
      if (!e || !e.inUse || e.id !== r.id || !e.alive) return false;
      if (!all && (e.aggro || !p || Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) < 100)) return true;
      try { En?.despawn?.(e); } catch (_) { /* 이미 거둬졌다 */ }
      return false;
    });
  },
  _fighting(E) { return !!E.foes?.some((r) => r.e && r.e.inUse && r.e.id === r.id && r.e.alive && r.e.aggro); },
  /**
   * 우리가 거두지 않았는데 없어진 적을 목록에서 뺀다(쉬기, 층 이동, 연출이 적을 모두 거둔 경우). 남은 것이 없거나 사냥감이 없어졌으면 처음부터 다시 세운다.
   * 이것이 없으면 쉬고 돌아온 자리에 적이 없고, 정예 사냥은 끝낼 수가 없다.
   */
  _recount(E) {
    if (!E.foes?.length) return;
    const L = E.foes.filter((r) => r.e && r.e.inUse && r.e.id === r.id && r.e.alive);
    if (L.length === E.foes.length) return;
    E.foes = L;
    if (!L.length || (E.kind === 'hunt' && !L.some((r) => r.slot === 0))) { this._dropFoes(); E.foes = null; }
  },
  _inside() { const g = this.game; return !!(g.interior || g.physics?.interior); },

  // ---------------------------------------------------------------- 꾸러미·빛기둥·표식
  /**
   * 빛기둥, 꾸러미, 꾸러미 곁의 가는 빛줄기를 한 메시로 만든다: 장소 빛기둥(pois)의 재질을 빌리므로 새로 엮는 셰이더가 없고 그리기는 1회다.
   * aK(짙기)는 pois에서는 인스턴스마다, 여기서는 꼭짓점마다 다르다. 그래서 빛기둥만 흐려지고 꾸러미는 또렷하다.
   */
  _build() {
    const src = this.game.sys.pois?.beams, A = src?.geometry?.attributes;
    if (this.beam || !A?.aK || !A.color || !this.game.scene) return;
    const n = A.position.count, gem = new THREE.OctahedronGeometry(GEM.r, 0).attributes.position, m = gem.count, N = n * 2 + m;
    const P = new Float32Array(N * 3), C = new Float32Array(N * 4).fill(1), K = new Float32Array(N).fill(1 / (src.material.opacity || 1));
    const part = [], I = src.geometry.index ? Array.from(src.geometry.index.array) : Array.from({ length: n }, (_, i) => i);
    for (let i = 0; i < n; i++) {
      const x = A.position.getX(i), y = A.position.getY(i), z = A.position.getZ(i);
      P[i * 3] = x * 1.5; P[i * 3 + 1] = y * 46 - 1; P[i * 3 + 2] = z * 1.5;
      part.push([x * 0.06, y * GEM.pole, z * 0.06]);
      C[i * 4 + 3] = C[(n + i) * 4 + 3] = A.color.getW(i);
    }
    for (let i = 0; i < m; i++) part.push([gem.getX(i), gem.getY(i) * 1.25, gem.getZ(i)]);
    const G = new THREE.BufferGeometry();
    G.setAttribute('position', new THREE.BufferAttribute(P, 3)); G.setAttribute('color', new THREE.BufferAttribute(C, 4)); G.setAttribute('aK', new THREE.BufferAttribute(K, 1));
    G.setIndex([...I, ...I.map((i) => i + n), ...Array.from({ length: m }, (_, i) => n * 2 + i)]);
    this._part = { n, list: part };
    const M = this.beam = new THREE.InstancedMesh(G, src.material, 1);
    M.name = 'poi-worldEvent'; // 바깥 전용 이름(game.js OUTDOOR_ONLY)
    M.castShadow = M.receiveShadow = false; M.renderOrder = 3; M.visible = false;
    M.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 32, 0), 52); // 떨어지는 꾸러미까지 담는다
    M.setMatrixAt(0, new THREE.Matrix4()); M.setColorAt(0, new THREE.Color('#ffffff'));
    this.game.scene.add(M);
  },
  /** 꾸러미를 땅 위 h에 k배 크기로 놓는다(k = 0이면 접어 둔다) */
  _parcel(h, k) {
    const B = this.beam;
    if (!B) return;
    const { n, list } = this._part, A = B.geometry.attributes.position;
    list.forEach((q, i) => A.setXYZ(n + i, q[0] * k, h + (i < n ? q[1] * Math.min(k, 1) : q[1] * k), q[2] * k));
    A.needsUpdate = true;
  },
  _beam(E) {
    this._build();
    const B = this.beam;
    if (!B) return;
    B.position.set(E.x, E.y, E.z); B.rotation.y = 0;
    B.setColorAt(0, new THREE.Color(EVENT_KINDS[E.kind].color)); B.instanceColor.needsUpdate = true;
    this._parcel(GEM.y + E.h, E.kind === 'hunt' ? 0 : E.fall > 0 ? GEM.big : 1);
    this._fade(1);
    B.visible = !this._inside();
  },
  /** 빛기둥의 짙기. 꾸러미와 그 빛줄기는 그대로다. */
  _fade(k) {
    const A = this.beam.geometry.attributes.aK;
    if (Math.abs(A.array[0] - k) <= 0.02) return;
    A.array.fill(k, 0, this._part.n); A.needsUpdate = true;
  },
  _mark(E) {
    const m = Math.max(1, Math.ceil(E.left / 60));
    if (m === E.min) return;
    E.min = m;
    const K = EVENT_KINDS[E.kind];
    this.game.sys.hud?.setMarker?.('worldEvent', { x: E.x, z: E.z, icon: '✦', color: K.color, label: `${K.name} · ${m}분 남음` });
  },

  update(dt, game) {
    if (game.mode !== 'play' || !(dt > 0)) return;
    if (!this.enabled()) { if (this.ev) this._close(); return; }
    const E = this.ev, p = game.player, W = WORLD_EVENTS;
    if (this._stray?.length && (this._strayT = (this._strayT || 0) - dt) <= 0) { this._strayT = 1; this._sweep(p, false); }
    if (!E) {
      if (!this._afield()) return;
      this.wait -= dt;
      if (this.wait > 0) return;
      if (this._blocked()) { this.wait = W.retry; return; }
      // 다음 사건까지의 때는 이 사건이 시작된 순간부터 잰다. 마땅한 자리가 없으면 조금 뒤에 다시 찾는다
      this.wait = this.start() ? this._roll() : W.retry;
      return;
    }
    // ---- 벌어지는 중: 다음 사건의 때도 함께 흐른다
    if (this.wait > W.retry && this._afield()) this.wait -= dt;
    E.left -= dt;
    const inside = this._inside();
    const d = p ? Math.hypot(E.x - p.pos.x, E.z - p.pos.z) : Infinity;
    if (E.fall > 0) { // 보급은 하늘에서 내려앉는다
      E.fall = Math.max(0, E.fall - dt);
      const u = E.fall / W.fall;
      E.h = GEM.lift * u * u;
      this._parcel(GEM.y + E.h, 1 + (GEM.big - 1) * u);
      if (E.fall <= 0 && d < 60 && !inside) sfx(game, 'groundSlam', { volume: 0.35 });
    }
    if (this.beam) {
      this.beam.visible = !inside;
      if (E.kind !== 'hunt') this.beam.rotation.y += dt * 1.9; // 꾸러미가 천천히 돈다(빛기둥은 돌아도 티가 나지 않는다)
      this._fade(0.12 + 0.88 * Math.min(1, Math.max(0, (d - 15) / 45))); // 가까이서는 옅게: 싸우는 적을 가리지 않는다
    }
    if (E.kind !== 'hunt' && E.fall <= 0 && p && p.state !== 'dead' && !inside && d < W.reach && Math.abs(p.pos.y - E.y) < 3) {
      sfx(game, 'pickup', { volume: 0.7 });
      this._done();
      return;
    }
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 0.5;
    if (E.left <= 0) {
      const busy = d < 60 && !inside && (this._fighting(E) || Object.keys(E.down).length > 0); // 지키던 것을 쓰러뜨리고 꾸러미로 가는 중일 수도 있다
      if (!busy || E.left <= -W.grace) { this._expire(); return; }
    } else if (!inside) this._mark(E);
    if (inside && E.min >= 0) { E.min = -1; game.sys.hud?.setMarker?.('worldEvent', null); } // 나오면 다시 세운다
    if (inside || !p) return;
    this._recount(E);
    if (E.foes) { if (d > W.despawnR && !this._fighting(E)) this._dropFoes(); }
    else if (d < E.wake && d > 12 && p.state !== 'dead' && !game.sys.bosses?.active) this._spawnFoes(E);
  },
};
