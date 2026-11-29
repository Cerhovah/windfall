// 길가의 작은 조우(자유 탐험 전용, docs/OPEN_WORLD.md "길"): 오픈월드 길을 따라 띄엄띄엄 선 2~3체짜리 순찰·매복.
// 길이 비어 있다는 평에 대한 답이다. 새 메시를 만들지 않는다(적 시스템의 인스턴스 풀을 그대로 쓰므로 드로콜이 늘지 않는다).
//
// - 자리는 길 모양에서 한 번 계산한다(결정적): 길 따라 SPACING m마다 하나, 길에서 옆으로 6~9 m. 쉼터·마을·보스 자리·탐험 장소·
//   가파른 땅·물가·서로 가까운 자리는 건너뛴다.
// - 낙과가 SPAWN_R 안으로 오면 세우고, 싸우지 않는 채로 DESPAWN_R 밖으로 나가면 거둔다. 한 번에 MAX_LIVE 무리까지.
// - 쓰러뜨린 무리는 쉼터에서 쉬거나 쓰러지기 전까지 다시 나오지 않는다(들판 적과 같은 규칙). 저장하지 않는다.
// - 적의 수치·경험치·전리품은 들판 적과 같다(enemies.spawn에 지역만 넘긴다).
// API (game.sys.roadside): points() → [{id, x, z, region, foes, cleared, live}], enabled()
import { owRoads, height, normal, regionAt } from '../world/heightfield.js';
import { ENEMIES, SPAWN_EXCLUDE, VILLAGE_FALLBACK, REST_FALLBACK } from '../data/enemies.js';
import { POIS } from '../data/pois.js';
import { BOSSES } from '../data/bosses.js';
import { isOpen } from './progress.js';

export const ROADSIDE = { spacing: 160, first: 110, side: [6, 9], spawnR: 85, despawnR: 150, maxLive: 2, restClear: 70, poiClear: 50, apart: 130, minSlopeY: 0.8 };
/** 지역별 무리(그 지역에 사는 종류만). 자리마다 하나를 고른다. */
const PACKS = [
  [[['chaff', 2]], [['chaff', 2], ['unripe', 1]], [['shell', 1], ['chaff', 1]]],
  [[['crab', 2]], [['chaff', 2], ['crab', 1]], [['shell', 2]]],
  [[['mole', 2]], [['shell', 2]], [['chaff', 3]]],
  [[['deer', 2]], [['pilgrim', 1], ['chaff', 2]], [['shell', 2]]],
  [[['wolf', 3]], [['shell', 2]], [['pilgrim', 2]]],
  [[['shell', 2], ['chaff', 1]], [['wolf', 2]], [['deer', 2]]],
];
const hash01 = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; };

/** 길 모양에서 조우 자리를 계산한다(순수 함수: tools/openworld.test.mjs가 그대로 부른다). */
export function roadsidePoints() {
  const R = ROADSIDE, out = [];
  const blocked = (x, z) => {
    for (const [sx, sz] of REST_FALLBACK) if (Math.hypot(x - sx, z - sz) < R.restClear) return true;
    for (const v of VILLAGE_FALLBACK) if (Math.hypot(x - v.x, z - v.z) < v.r + 20) return true;
    for (const e of SPAWN_EXCLUDE) if (Math.hypot(x - e.x, z - e.z) < e.r + 10) return true;
    for (const B of Object.values(BOSSES)) { const A = B.open?.arena || B.arena; if (A && !A.interior && Math.hypot(x - A.x, z - A.z) < A.r + 45) return true; }
    for (const P of POIS) if (Math.hypot(x - P.x, z - P.z) < R.poiClear) return true;
    for (const o of out) if (Math.hypot(x - o.x, z - o.z) < R.apart) return true;
    return false;
  };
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
        const x = rx + (-(b[1] - a[1]) / L) * side, z = rz + ((b[0] - a[0]) / L) * side;
        if (blocked(x, z)) continue;
        const y = height(x, z);
        if (y < 0.6 || normal(x, z, 2).y < R.minSlopeY) continue;
        const region = regionAt(x, z);
        const packs = (PACKS[region] || PACKS[0]).filter((pk) => pk.every(([kind]) => ENEMIES[kind] && (ENEMIES[kind].regions || []).includes(region)));
        const foes = packs.length ? packs[Math.floor(hash01(id + 'p') * packs.length) % packs.length] : [['chaff', 2]];
        out.push({ id, x, z, y, region, foes, road: S.name || S.id, yaw: Math.atan2(rx - x, rz - z) });
      }
      acc += L - t;
    }
  }
  return out;
}

export const roadsideSystem = {
  name: 'roadside',
  init(game) {
    this.game = game;
    this._pts = null; this._live = new Map(); this._cleared = new Set(); this._owner = new Map(); this._t = 0;
    const ev = game.events;
    ev.on('enemy:dead', (p) => this._onDead(p?.enemy));
    // 쉬거나 쓰러지면 적 시스템이 모든 적을 거두고 다시 세운다: 우리 기록도 비운다(쓰러뜨린 무리가 돌아온다)
    const reset = () => { this._live.clear(); this._owner.clear(); this._cleared.clear(); };
    ev.on('rest', reset); ev.on('player:revive', reset); ev.on('enemy:respawn', () => { this._live.clear(); this._owner.clear(); });
    ev.on('interior', () => { this._live.clear(); this._owner.clear(); });
  },
  onNewGame() { this._live.clear(); this._owner.clear(); this._cleared.clear(); },
  onLoad() { this._live.clear(); this._owner.clear(); this._cleared.clear(); },
  enabled() { return isOpen(this.game); },
  _points() { return this._pts || (this._pts = roadsidePoints()); },
  points() { return this._points().map((P) => ({ id: P.id, x: P.x, z: P.z, region: P.region, foes: P.foes, road: P.road, cleared: this._cleared.has(P.id), live: this._live.has(P.id) })); },

  _onDead(e) {
    if (!e) return;
    const G = this._owner.get(e.id);
    if (!G) return;
    this._owner.delete(e.id);
    G.left--;
    if (G.left <= 0) { this._live.delete(G.P.id); this._cleared.add(G.P.id); }
  },
  _spawn(P) {
    const g = this.game, E = g.sys.enemies;
    if (!E?.spawn) return;
    const G = { P, ents: [], left: 0 };
    let i = 0;
    const total = P.foes.reduce((a, f) => a + f[1], 0);
    for (const [kind, n] of P.foes) for (let k = 0; k < n; k++, i++) {
      const a = P.yaw + (total > 1 ? (i / (total - 1) - 0.5) * 1.8 : 0), r = 1.2 + hash01(P.id + i) * 2.4;
      let e = null;
      try { e = E.spawn(kind, P.x + Math.sin(a) * r, P.z + Math.cos(a) * r, { region: P.region, persistent: true, home: { x: P.x, z: P.z }, leash: 45, source: 'road', packId: 'road:' + P.id }); } catch (_) { e = null; }
      if (e) { G.ents.push({ e, id: e.id }); G.left++; this._owner.set(e.id, G); }
    }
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

  update(dt, game) {
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 0.5;
    if (game.mode !== 'play') return;
    const p = game.player;
    if (!this.enabled() || !p || game.interior || game.physics?.interior) { if (this._live.size) for (const G of [...this._live.values()]) this._drop(G); return; }
    const R = ROADSIDE;
    // 멀어진 무리는 거둔다(싸우는 중이면 둔다)
    for (const G of [...this._live.values()]) {
      const d = Math.hypot(G.P.x - p.pos.x, G.P.z - p.pos.z);
      if (d > R.despawnR && !G.ents.some((r) => r.e && r.e.inUse && r.e.id === r.id && r.e.aggro)) this._drop(G);
    }
    if (this._live.size >= R.maxLive || game.sys.bosses?.active || p.state === 'dead') return;
    let best = null, bd = R.spawnR;
    for (const P of this._points()) {
      if (this._live.has(P.id) || this._cleared.has(P.id)) continue;
      const d = Math.hypot(P.x - p.pos.x, P.z - p.pos.z);
      if (d < bd && d > 30 && Math.abs(P.y - p.pos.y) < 60) { bd = d; best = P; }
    }
    if (best) this._spawn(best);
  },
};
