// 전리품(드롭·등급·보상 연출) 시스템. 'enemy:dead' / 'boss:dead' 이벤트를 듣고 보상을 굴린다(docs/FUN_REWARDS.md).
// - 굴림 표와 확률은 data/loot.js(순수 함수). 여기서는 이벤트 → 굴림 → 월드 표시(작은 빛 조각 + 희귀 이상 빛기둥) → 줍기 → HUD 알림.
// - 적 코드에는 손대지 않는다. enemy:dead {enemy, kind, essence, execute, elite, pos, affixes?, split?, summoned?} 만 읽는다.
//   갈라져 나온 것(split)과 불려 나온 것(summoned)은 전리품·처치 수·빈손 보호·확정 보상에서 뺀다(한 마리가 세 번 세어지지 않게).
// - 연속 타격 수는 combat:combo {count} 하나만 본다(items.combo()). 다음 회차의 적 배율은 적 쪽이 스폰할 때 state.loot.cycle을 읽는다.
// - 월드 표시는 InstancedMesh 2개(조각·빛기둥, 드로콜 2). 2 m 안에 들어오면 자동으로 줍는다.
// - 첫 처치 보상·솜씨 보상(진액), 처치 기록(사냥 기록), 숨은 꾸러미, 보스 첫 처치 보상, 다음 회차도 여기서 맡는다.
// state.loot = { roll:{dry, charmDry}, kills:{kind:n}, first:{kind:true}, bossFirst:{id:true}, caches:[id], ground:[...], cycle:n }
import * as THREE from 'three';
import {
  RARITY, TIER_ORDER, tierRank, rollDrops, rollBoss, newRollState, firstKillEssence, styleBonus, STYLE, CACHES, cycleEnemyMul, CYCLE,
  dropHints, DROP_RATES, charmsFrom, affixCharms, eliteShardN,
} from '../data/loot.js';
import { CHARMS, CONSUMABLES, FLASK_MAX, itemName, charmLine, charmRankOf, charmRankable, shardProgress } from '../data/items.js';
import { ENEMIES } from '../data/enemies.js';
import { fx } from './items.js';

const MAX_DROPS = 40;
const PICK_R = 2.0, MAGNET_R = 4.5, PICK_DELAY = 0.55, TTL = 300, FAR = 150;
const CACHE_IN = 140, CACHE_OUT = 180;
const PILLAR_H = { common: 0, rare: 3.2, epic: 5.5, legend: 9 };
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler();
const TIER_COLOR = Object.fromEntries(TIER_ORDER.map((t) => [t, new THREE.Color(RARITY[t].color)]));

function sfx(game, name, opts) { try { game?.audio?.sfx?.(name, opts); } catch (_) { /* optional sound */ } }

export const lootSystem = {
  name: 'loot',
  game: null,
  drops: [],          // 풀: {on, x, y, z, sx, sy, sz, tx, ty, tz, t, tier, kind, id, n, note, cache, spin}
  _lastHurt: -999,
  _clock: 0,
  _cacheT: 0,
  _queue: [],         // 지연 지급(보스 보상): {t, drop}
  rng: Math.random,

  init(game) {
    this.game = game;
    this.drops = []; this._queue = [];
    for (let i = 0; i < MAX_DROPS; i++) this.drops.push({ on: false, x: 0, y: 0, z: 0, sx: 0, sy: 0, sz: 0, tx: 0, ty: 0, tz: 0, t: 0, tier: 'common', kind: 'item', id: '', n: 1, note: '', cache: null, spin: 0 });
    this._buildMeshes(game);
    const ev = game.events;
    ev.on('enemy:dead', (p) => this._onDead(p));
    ev.on('boss:dead', (p) => this._onBoss(p));
    ev.on('player:hurt', (p) => { if (p && p.dmg > 0) this._lastHurt = this._clock; });
    ev.on('interior', () => this._collectAll('far'));
  },

  // ---------------------------------------------------------------- state
  _ensure(st = this.game.state) {
    const L = st.loot && typeof st.loot === 'object' ? st.loot : (st.loot = {});
    if (!L.roll || typeof L.roll !== 'object') L.roll = newRollState();
    if (typeof L.roll.dry !== 'number') L.roll.dry = 0;
    if (!L.roll.charmDry || typeof L.roll.charmDry !== 'object') L.roll.charmDry = {};
    for (const k of ['kills', 'first', 'bossFirst']) if (!L[k] || typeof L[k] !== 'object') L[k] = {};
    if (!Array.isArray(L.caches)) L.caches = [];
    if (!Array.isArray(L.ground)) L.ground = [];
    if (typeof L.cycle !== 'number') L.cycle = 0;
    return L;
  },
  cycle() { return this.game?.state?.loot?.cycle | 0; },
  onNewGame(state) { this._ensure(state); this._reset(); },
  onLoad(state) {
    const L = this._ensure(state);
    this._reset();
    // 줍지 못하고 저장된 것은 그 자리에 다시 놓는다
    for (const d of L.ground) if (d && typeof d.x === 'number') this._spawn(d, d.x, d.y, d.z, true);
  },
  onSave(state) {
    const L = this._ensure(state);
    L.ground = this.drops.filter((d) => d.on && !d.cache).map((d) => ({ kind: d.kind, id: d.id, n: d.n, tier: d.tier, note: d.note || '', x: +d.tx.toFixed(2), y: +d.ty.toFixed(2), z: +d.tz.toFixed(2) }));
    for (const q of this._queue) L.ground.push({ ...q.drop, x: 0, y: 0, z: 0, direct: true });
  },
  _reset() {
    for (const d of this.drops) { d.on = false; d.cache = null; }
    this._queue.length = 0;
    this._lastHurt = -999; this._cacheT = 0;
    this._writeMeshes();
  },

  // ---------------------------------------------------------------- 굴림
  _ctx(p, kind, L) {
    const g = this.game, I = g.sys.items, e = p.enemy || {};
    const aff = p.affixes ?? e.affixes ?? null;
    let combo = 0;
    try { combo = I?.combo?.() || 0; } catch (_) { combo = 0; }
    return {
      elite: !!(p.elite ?? e.isElite), execute: !!(p.execute || p.executed), combo, affixes: Array.isArray(aff) ? aff : (aff | 0),
      cycle: L.cycle | 0, flaskMaxed: (g.state.items?.flaskMax || 0) >= FLASK_MAX, kills: L.kills[kind] | 0, owned: this._ownedCharms(), shards: this._shardCounts(),
    };
  },

  /** 가진 부적 + 아직 줍지 않고 바닥에 놓인 부적(같은 부적이 또 떨어지지 않게) */
  _ownedCharms() {
    const out = new Set(this.game.state.gear?.owned?.charms || []);
    for (const d of this.drops) if (d.on && d.kind === 'charm') out.add(d.id);
    for (const q of this._queue) if (q.drop.kind === 'charm') out.add(q.drop.id);
    return out;
  },

  /** 가진 조각 + 아직 줍지 않은 조각(3단계를 넘겨 떨어지지 않게) */
  _shardCounts() {
    const out = { ...(this.game.state.gear?.shards || {}) };
    for (const d of this.drops) if (d.on && d.kind === 'shard') out[d.id] = (out[d.id] | 0) + d.n;
    for (const q of this._queue) if (q.drop.kind === 'shard') out[q.drop.id] = (out[q.drop.id] | 0) + q.drop.n;
    return out;
  },

  _onDead(p) {
    const g = this.game, st = g.state;
    if (!p || !st) return;
    const e = p.enemy || {};
    if (e.isBoss) return;
    // 갈라져 나온 것·불려 나온 것은 세지 않는다: 전리품·처치 수·빈손 보호·확정 보상·첫 처치 모두 없음
    if (p.split || p.summoned || e.split || e.summoned) return;
    const kind = String(p.kind || e.kind || '');
    if (!kind) return;
    const L = this._ensure(st);
    L.kills[kind] = (L.kills[kind] | 0) + 1;
    const ctx = this._ctx(p, kind, L);
    const hud = g.sys.hud, S = g.sys.stats;
    // 첫 처치 보상: 사냥 기록 등록 + 진액(한 번만)
    if (!L.first[kind]) {
      L.first[kind] = true;
      const bonus = firstKillEssence(kind);
      if (bonus > 0) S?.addEssence?.(bonus, 'loot:first');
      const name = ENEMIES[kind]?.name || kind;
      hud?.loot?.({ tier: 'rare', tag: '첫 처치 보상', text: `${name} · 사냥 기록 등록`, sub: bonus > 0 ? `진액 +${bonus}` : '' });
      sfx(g, 'discover', { volume: 0.5 });
      g.events.emit('loot:first', { kind, essence: bonus });
    }
    // 솜씨 보상: 연속 타격·무피격 처치에 진액 덤
    const clean = kind !== 'seedbug' && this._clock - this._lastHurt >= STYLE.cleanSec;
    const sb = styleBonus(p.essence || 0, { combo: ctx.combo, clean });
    if (sb.extra > 0) {
      S?.addEssence?.(sb.extra, 'loot:style');
      hud?.loot?.({ tier: 'common', tag: '솜씨 보상', text: ctx.combo >= 5 ? (clean ? `연속 타격 ${ctx.combo} · 무피격` : `연속 타격 ${ctx.combo}`) : '무피격', sub: `진액 +${sb.extra}`, quiet: true });
      g.events.emit('loot:style', { kind, extra: sb.extra, combo: ctx.combo, clean });
    }
    // 전리품
    const drops = rollDrops(kind, ctx, this.rng, L.roll);
    const pos = p.pos || e.pos || g.player?.pos;
    if (!pos) return;
    for (const d of drops) {
      if (d.milestone) d.note = `${ENEMIES[kind]?.name || kind} ${L.kills[kind]}회 처치 확정 보상`;
      else if (d.elite) d.note = '정예 처치 확정';
      else if (d.affix) d.note = '정예 특성 전리품';
      else if (d.pity) d.note = '빈손 보호';
      this._spawn(d, pos.x, pos.y, pos.z, false);
    }
    if (drops.length) g.events.emit('loot:drop', { kind, drops, pos });
  },

  _onBoss(p) {
    const g = this.game, st = g.state;
    if (!p?.id || !st) return;
    const L = this._ensure(st);
    const first = !L.bossFirst[p.id];
    L.bossFirst[p.id] = true;
    const drops = rollBoss(p.id, first, { owned: this._ownedCharms(), shards: this._shardCounts(), cycle: L.cycle | 0, flaskMaxed: (st.items?.flaskMax || 0) >= FLASK_MAX }, this.rng);
    // 보스 보상은 바닥에 떨어뜨리지 않고 곧바로 준다(처치 뒤 컷신·이동으로 놓치지 않게). 알림이 겹치지 않게 조금씩 늦춘다.
    let t = 1.4;
    for (const d of drops) {
      d.note = first ? (L.cycle > 0 ? `${L.cycle + 1}회차 보스 첫 처치 보상` : '보스 첫 처치 보상') : '보스 재처치 보상';
      this._queue.push({ t, drop: d });
      t += 0.9;
    }
    g.events.emit('loot:boss', { id: p.id, first, drops });
  },

  // ---------------------------------------------------------------- 월드 표시
  _buildMeshes(game) {
    if (!game.scene || typeof document === 'undefined') return;
    const gem = new THREE.OctahedronGeometry(0.17, 0);
    const gmat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
    this.gems = new THREE.InstancedMesh(gem, gmat, MAX_DROPS);
    // 빛기둥: 아래가 밝고 위로 갈수록 꺼지는 가는 원통(가산 혼합이라 검정 = 투명)
    const pg = new THREE.CylinderGeometry(0.012, 0.045, 1, 6, 6, true);
    pg.translate(0, 0.5, 0);
    const pos = pg.attributes.position, col = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) { const k = Math.pow(1 - pos.getY(i), 2.2); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = k; }
    pg.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const pmat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false });
    this.pillars = new THREE.InstancedMesh(pg, pmat, MAX_DROPS);
    for (const m of [this.gems, this.pillars]) {
      m.frustumCulled = false; m.count = 0; m.castShadow = false; m.receiveShadow = false;
      m.setColorAt(0, TIER_COLOR.common); // instanceColor 버퍼를 미리 만든다
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      game.scene.add(m);
    }
    this.pillars.renderOrder = 4;
  },

  _free() {
    for (const d of this.drops) if (!d.on) return d;
    // 풀이 가득: 등급이 가장 낮고 오래된 것을 곧바로 지급하고 그 칸을 쓴다(잃어버리지 않는다)
    let best = null;
    for (const d of this.drops) { if (d.cache) continue; if (!best || tierRank(d.tier) < tierRank(best.tier) || (d.tier === best.tier && d.t > best.t)) best = d; }
    if (best) { this._grant(best); best.on = false; }
    return best || this.drops[0];
  },

  /** 전리품 하나를 (x,y,z)에서 튀어나오게 한다. settled: 이미 놓인 자리(불러오기·꾸러미). */
  _spawn(desc, x, y, z, settled) {
    if (desc.direct) { this._queue.push({ t: 0.5, drop: desc }); return null; }
    const d = this._free();
    d.on = true; d.t = settled ? PICK_DELAY : 0; d.spin = Math.random() * 6.28;
    d.kind = desc.kind; d.id = desc.id; d.n = desc.n || 1; d.tier = RARITY[desc.tier] ? desc.tier : 'common'; d.note = desc.note || ''; d.cache = desc.cache || null;
    if (settled) { d.sx = d.tx = x; d.sy = d.ty = y; d.sz = d.tz = z; }
    else {
      const a = Math.random() * Math.PI * 2, r = 0.7 + Math.random() * 0.8;
      d.sx = x; d.sy = y + 0.9; d.sz = z;
      d.tx = x + Math.cos(a) * r; d.tz = z + Math.sin(a) * r;
      let gy = y;
      try { const G = this.game.physics?.groundAt?.(d.tx, d.tz, y + 1.5); if (G && Number.isFinite(G.y) && G.y > -9000 && Math.abs(G.y - y) < 4) gy = G.y; } catch (_) { gy = y; }
      d.ty = gy + 0.55;
      // 떨어지는 순간: 등급 색 불티 + 희귀 이상은 소리로 먼저 알린다
      const c = TIER_COLOR[d.tier], rk = tierRank(d.tier);
      fx.emit(x, y + 1.0, z, 5 + rk * 5, c, { speed: 1.4 + rk * 0.5, up: 2.2, life: 0.6, size: 0.1 + rk * 0.02, grav: -5 });
      if (rk >= 1) sfx(this.game, rk >= 3 ? 'bellN' : rk === 2 ? 'chime' : 'notify', { volume: 0.4 + rk * 0.12, pitch: 1 + rk * 0.08, pos: { x, y, z }, maxDist: 60 });
    }
    d.x = d.sx; d.y = d.sy; d.z = d.sz;
    return d;
  },

  update(dt, game) {
    if (!game.state || !(dt > 0)) return;
    this._clock += dt;
    const pl = game.player;
    // 지연 지급(보스 보상)
    if (this._queue.length && game.mode === 'play') {
      for (let i = this._queue.length - 1; i >= 0; i--) {
        const q = this._queue[i];
        q.t -= dt;
        if (q.t <= 0) { this._queue.splice(i, 1); this._grant(q.drop); }
      }
    }
    if (game.mode === 'play') { this._cacheT -= dt; if (this._cacheT <= 0) { this._cacheT = 1; this._updateCaches(game); } }
    let any = false;
    const mag = MAGNET_R * (1 + (game.sys.stats?.perkFx?.('magnetAdd') || 0)); // 특기 '전리품 끌어오기'
    for (const d of this.drops) {
      if (!d.on) continue;
      any = true;
      d.t += dt; d.spin += dt * (1.6 + tierRank(d.tier) * 0.5);
      if (d.t < 0.45) {
        // 튀어나오는 포물선
        const k = d.t / 0.45;
        d.x = d.sx + (d.tx - d.sx) * k; d.z = d.sz + (d.tz - d.sz) * k;
        d.y = d.sy + (d.ty - d.sy) * k + Math.sin(k * Math.PI) * 0.9;
        continue;
      }
      d.y = d.ty + Math.sin(d.t * 2.2 + d.spin) * 0.07;
      if (!pl || game.mode !== 'play' || pl.state === 'dead') continue;
      const dx = pl.pos.x - d.x, dz = pl.pos.z - d.z, dy = pl.pos.y + 0.9 - d.y;
      const d2 = dx * dx + dz * dz;
      if (d.t >= PICK_DELAY && Math.abs(dy) < 3.2) {
        if (d2 < PICK_R * PICK_R) { this._grant(d); d.on = false; continue; }
        if (d2 < mag * mag && !d.cache) {
          // 가까이 오면 끌려온다
          const dist = Math.sqrt(d2) || 1, v = Math.min(dist, (5 + (mag - dist) * 3) * dt);
          d.x += (dx / dist) * v; d.z += (dz / dist) * v; d.tx = d.x; d.tz = d.z; d.ty += Math.sign(dy) * Math.min(Math.abs(dy), 2 * dt);
        }
      }
      if (!d.cache && (d.t > TTL || d2 > FAR * FAR)) { this._grant(d, true); d.on = false; continue; }
      // 희귀 이상은 가끔 불티가 오른다
      if (tierRank(d.tier) >= 1 && Math.random() < dt * (1.5 + tierRank(d.tier))) fx.emit(d.x, d.y + 0.1, d.z, 1, TIER_COLOR[d.tier], { speed: 0.25, up: 1.1, life: 0.9, size: 0.07, grav: 0.6, drag: 1 });
    }
    if (any || this._meshOn) this._writeMeshes();
  },

  _writeMeshes() {
    if (!this.gems) return;
    let n = 0, np = 0;
    for (const d of this.drops) {
      if (!d.on) continue;
      const rk = tierRank(d.tier), sc = (d.cache ? 1.5 : 1) * (0.85 + rk * 0.16);
      _e.set(0, d.spin, 0.5); _q.setFromEuler(_e);
      _m.compose(_p.set(d.x, d.y, d.z), _q, _s.set(sc, sc * 1.25, sc));
      this.gems.setMatrixAt(n, _m); this.gems.setColorAt(n, TIER_COLOR[d.tier]); n++;
      if (rk >= 1 && d.t >= 0.4) {
        const grow = Math.min(1, (d.t - 0.4) / 0.5), hgt = PILLAR_H[d.tier] * (d.cache ? 2.4 : 1) * grow, w = (1 + rk * 0.3) * (d.cache ? 1.5 : 1);
        _q.identity();
        _m.compose(_p.set(d.x, d.y - 0.3, d.z), _q, _s.set(w, Math.max(0.01, hgt), w));
        this.pillars.setMatrixAt(np, _m); this.pillars.setColorAt(np, TIER_COLOR[d.tier]); np++;
      }
    }
    this.gems.count = n; this.pillars.count = np;
    this.gems.instanceMatrix.needsUpdate = true; this.pillars.instanceMatrix.needsUpdate = true;
    if (this.gems.instanceColor) this.gems.instanceColor.needsUpdate = true;
    if (this.pillars.instanceColor) this.pillars.instanceColor.needsUpdate = true;
    this._meshOn = n > 0;
  },

  /** 지금 바닥에 놓인 전리품(확인·디버그용) */
  ground() { return this.drops.filter((d) => d.on).map((d) => ({ kind: d.kind, id: d.id, n: d.n, tier: d.tier, x: d.x, y: d.y, z: d.z, cache: d.cache })); },
  _collectAll(reason) { for (const d of this.drops) if (d.on && !d.cache) { this._grant(d, reason === 'far'); d.on = false; } else if (d.on && d.cache) d.on = false; this._writeMeshes(); },

  // ---------------------------------------------------------------- 줍기
  /** 전리품 지급 + 알림 + 소리. auto: 멀어지거나 오래돼 대신 주워 준 경우. */
  _grant(d, auto = false) {
    const g = this.game, st = g.state, I = g.sys.items, S = g.sys.stats, hud = g.sys.hud;
    if (!st) return;
    if (d.cache) return this._grantCache(d);
    const R = RARITY[d.tier] || RARITY.common;
    let text = '', sub = d.note || '', tag = R.label, tier = d.tier;
    let shard = d.kind === 'shard' ? d.n : 0;
    if (d.kind === 'charm') {
      const C = CHARMS[d.id];
      if (!C) return;
      const owned = st.gear?.owned?.charms || [];
      if (owned.includes(d.id)) {
        // 이미 가진 부적은 조각 하나가 된다(단계가 없는 부적만 소금으로 바뀐다)
        if (charmRankable(d.id) && I?.addCharmShard) shard = 1;
        else { const salt = 10 + tierRank(d.tier) * 10; S?.addSalt?.(salt, 'loot'); text = `${C.name} (이미 있다)`; sub = `소금 +${salt}`; }
      } else {
        if (I?.giveCharm) I.giveCharm(d.id); else owned.push(d.id);
        // 대가가 없는 부적만 빈 칸에 바로 낀다. 대가가 있는 것은 고르는 것이므로 장비 화면에 맡긴다.
        const slot = (st.gear?.charms || []).indexOf(null);
        let worn = false;
        if (!C.cost && slot >= 0 && I?.equipCharm) worn = !!I.equipCharm(slot, d.id);
        const rank = I?.charmRank?.(d.id) || 1;
        text = `부적 · ${C.name}${rank > 1 ? ` ${rank}단계` : ''}`;
        sub = `${charmLine(d.id, rank)}${worn ? ' · 빈 칸에 끼웠다' : ' · Tab 장비 화면에서 낀다'}${d.note ? ` · ${d.note}` : ''}`;
      }
    }
    if (shard > 0) {
      const C = CHARMS[d.id];
      if (!C) return;
      const r = I?.addCharmShard ? I.addCharmShard(d.id, shard) : { ok: false };
      if (!r.ok) { const salt = 8 * shard; S?.addSalt?.(salt, 'loot'); text = `${C.name} 조각`; sub = `소금 +${salt}`; }
      else if (r.up) {
        // 단계가 올랐다: 전설처럼 크게 알린다. 3단계는 새 규칙이 붙는다.
        tier = r.rank >= 3 ? 'legend' : 'epic'; tag = `부적 ${r.rank}단계`;
        text = `${C.name} · ${r.rank}단계`;
        sub = r.rank >= 3 ? `새 규칙: ${C.r3}` : (C.t2 || C.text);
        if (!(st.gear?.owned?.charms || []).includes(d.id)) sub += ' · 부적을 얻으면 이 단계로 시작한다';
        sfx(g, 'levelUp', { volume: 0.55 });
        g.events.emit('loot:rankup', { id: d.id, rank: r.rank });
      } else {
        tag = '부적 조각';
        text = `${C.name} 조각 +${shard}`;
        sub = `${r.next ? `${r.rank + 1}단계까지 ${r.next.have} / ${r.next.need}` : '3단계'}${d.note ? ` · ${d.note}` : ''}`;
      }
    } else if (d.kind === 'charm' || d.kind === 'shard') {
      // 위에서 처리했다
    } else if (d.kind === 'salt') {
      S?.addSalt?.(d.n, 'loot');
      text = `소금 +${d.n}`;
    } else {
      const before = st.items?.[d.id] || 0;
      let ok = true;
      if (I?.addItem) ok = I.addItem(d.id, d.n, { src: 'loot' }) !== false;
      else st.items[d.id] = before + d.n;
      const max = CONSUMABLES[d.id]?.max;
      if (!ok || (max != null && d.id !== 'flaskShard' && before >= max)) {
        // 더 들 수 없으면 소금으로 바뀐다
        const salt = 3 * d.n * (1 + tierRank(d.tier));
        S?.addSalt?.(salt, 'loot');
        text = `${itemName(d.id)} (가득 참)`; sub = `소금 +${salt}`;
      } else text = `${itemName(d.id)} +${d.n}`;
    }
    hud?.loot?.({ tier, tag, text, sub, big: tierRank(tier) >= 2 });
    const rk = tierRank(tier);
    sfx(g, R.sfx, { volume: 0.55 + rk * 0.12, pitch: rk === 0 ? 1.05 + Math.random() * 0.1 : 1 });
    if (rk >= 3) sfx(g, 'levelUp', { volume: 0.5, delay: 0.25 });
    const pl = g.player;
    if (pl && !auto) fx.emit(pl.pos.x, pl.pos.y + 1.1, pl.pos.z, 6 + rk * 6, TIER_COLOR[tier], { speed: 1.2, up: 1.6, life: 0.5, size: 0.1, grav: 1 });
    g.events.emit('loot:pickup', { kind: d.kind, id: d.id, n: d.n, tier, auto });
  },

  // ---------------------------------------------------------------- 숨은 꾸러미
  _updateCaches(game) {
    const st = game.state, pl = game.player;
    if (!pl || game.physics?.interior) return;
    const L = this._ensure(st);
    for (const C of CACHES) {
      if (L.caches.includes(C.id)) continue;
      const dx = pl.pos.x - C.x, dz = pl.pos.z - C.z, d2 = dx * dx + dz * dz;
      const live = this.drops.find((d) => d.on && d.cache === C.id);
      if (!live && d2 < CACHE_IN * CACHE_IN) {
        let y = 0;
        try { const G = game.physics?.groundAt?.(C.x, C.z, Infinity); y = G && Number.isFinite(G.y) ? G.y : 0; } catch (_) { y = 0; }
        this._spawn({ kind: 'cache', id: C.id, n: 1, tier: C.tier, cache: C.id }, C.x, Math.max(y, 0.2) + 0.7, C.z, true);
      } else if (live && d2 > CACHE_OUT * CACHE_OUT) live.on = false;
    }
  },
  _grantCache(d) {
    const g = this.game, L = this._ensure();
    const C = CACHES.find((c) => c.id === d.cache);
    d.cache = null;
    if (!C || L.caches.includes(C.id)) return;
    L.caches.push(C.id);
    g.sys.hud?.loot?.({ tier: C.tier, tag: '숨은 꾸러미', text: C.name, sub: `${L.caches.length} / ${CACHES.length}`, big: true });
    sfx(g, 'discover', { volume: 0.7 });
    let t = 0.5;
    for (const [id, n] of C.items) { this._queue.push({ t, drop: { kind: id === 'salt' ? 'salt' : 'item', id, n, tier: id === 'coreStone' || id === 'echoShard' ? 'epic' : 'rare' } }); t += 0.45; }
    g.events.emit('loot:cache', { id: C.id });
  },

  // ---------------------------------------------------------------- 사냥 기록(화면용)
  /** [{kind, name, grade, seen, kills, milestone, charms:[{id,name,tier,owned,line,rank,next}], core}] — 한 번이라도 처치한 적과 아직 못 만난 적(이름 가림) */
  bestiary() {
    const st = this.game.state, L = this._ensure(st);
    const owned = st.gear?.owned?.charms || [], sh = st.gear?.shards || {};
    const info = (id, known) => {
      const has = owned.includes(id), rank = charmRankable(id) ? charmRankOf(sh[id]) : 1;
      return { id, tier: CHARMS[id].tier, owned: has, rank, rankable: charmRankable(id), shards: sh[id] | 0, next: charmRankable(id) ? shardProgress(sh[id]) : null,
        name: has || known ? CHARMS[id].name : '알 수 없는 부적', line: has ? charmLine(id, rank) : '' };
    };
    const out = [];
    for (const kind of Object.keys(DROP_RATES)) {
      const E = ENEMIES[kind];
      if (!E || (E.second && !L.kills[kind])) continue;
      const H = dropHints(kind), seen = !!L.first[kind];
      const ids = H.charms.concat(H.common ? [H.common] : []);
      out.push({ kind, name: seen ? E.name : '아직 만나지 못한 것', grade: seen ? E.grade : '', seen, kills: L.kills[kind] | 0, milestone: H.milestone, core: H.core, charms: ids.map((id) => info(id, seen)) });
    }
    // 정예 특성 전용 부적: 그 특성을 단 정예에게서만 나온다
    for (const A of affixCharms()) {
      const has = owned.includes(A.charm);
      out.push({ kind: 'affix:' + A.affix, name: `정예 특성 · ${A.name}`, grade: '', seen: true, affix: true, kills: -1, milestone: 0, core: null, charms: [info(A.charm, has)] });
    }
    return out;
  },
  /** 빈손 보호까지 남은 정도(0..1). 화면 표시용. */
  pity() { const L = this._ensure(); return Math.min(1, (L.roll.dry || 0) / 16); },
  bossCharm(id) { return charmsFrom('boss:' + id)[0] || null; },

  // ---------------------------------------------------------------- 다음 회차
  canNextCycle() { const st = this.game.state; return !!(st && st.ending && this.cycle() < CYCLE.max); },
  /**
   * 다음 회차: 이야기와 성장(숙성·스탯·특기·기억·무기·재료)은 처음으로, 부적(가진 것·단계·칸 수)·사냥 기록·특성·칭호·수확 실적·고른 무기 기술은 그대로.
   * 적 체력·공격 ×1.4(적이 스폰할 때 state.loot.cycle을 읽는다), 희귀 이상 확률 +50%, 조각 +1, 보스마다 새 전설 부적(또는 전설의 다음 단계).
   * 프롤로그와 전투 연습은 건너뛰고 첫 쉼터에서 시작한다. 성공하면 true.
   */
  startNextCycle() {
    const g = this.game, old = g.state;
    if (!this.canNextCycle()) return false;
    const L = this._ensure(old);
    const keep = {
      charmsOwned: (old.gear?.owned?.charms || []).slice(), charmSlots: (old.gear?.charms || []).slice(), shards: { ...(old.gear?.shards || {}) }, skillPick: { ...(old.skillPick || {}) },
      traits: JSON.parse(JSON.stringify(old.traits || { owned: [], equipped: [] })),
      loot: { kills: { ...L.kills }, first: { ...L.first }, bossFirst: {}, caches: [], ground: [], roll: newRollState(), cycle: (L.cycle | 0) + 1 },
      origin: old.origin ? { job: old.origin.job, age: old.origin.age, face: old.origin.face } : null,
      achieve: { ...(old.sys?.achieve || {}) }, title: old.sys?.title || null, cosmetic: old.player?.cosmetic || null,
      name: old.origin?.name || old.name, playTime: old.playTime || 0, settings: old.settings || {},
    };
    g.newGame(g.slot, keep.name);
    const st = g.state;
    st.loot = keep.loot;
    st.playTime = keep.playTime; st.settings = keep.settings;
    if (keep.origin) Object.assign(st.origin, keep.origin);
    if (keep.cosmetic) st.player.cosmetic = keep.cosmetic;
    st.gear.owned.charms = keep.charmsOwned;
    st.gear.shards = keep.shards;
    st.skillPick = keep.skillPick;
    st.gear.charms = keep.charmSlots.length >= 2 ? keep.charmSlots : [null, null];
    st.traits = keep.traits;
    st.sys.achieve = keep.achieve; if (keep.title) st.sys.title = keep.title;
    st.flags['cycle.' + st.loot.cycle] = true;
    if (st.gear.charms.length >= 4) st.flags['charm.slot4'] = true; else if (st.gear.charms.length >= 3) st.flags['charm.slot3'] = true;
    // 바뀐 state를 성장·장비 시스템이 다시 읽게 한다(낙과 등록 화면과 같은 순서: 출신 적용 → 시작)
    try { g.sys.stats?.applyOrigin?.(st.origin.job, true); } catch (e) { console.error('[loot] next cycle origin', e); }
    try { g.sys.items?.onLoad?.(st, g); } catch (e) { console.error('[loot] next cycle items', e); }
    this._reset();
    this._skipPrologue();
    g.save();
    g.startPlay?.();
    g.events.emit('loot:cycle', { cycle: st.loot.cycle });
    g.sys.hud?.loot?.({ tier: 'legend', tag: `${st.loot.cycle + 1}회차`, text: '다음 회차를 시작한다', sub: `적 체력·공격 ×${cycleEnemyMul(st.loot.cycle).toFixed(2)} · 희귀 이상 확률 +${Math.round(50 * st.loot.cycle)}% · 정예 조각 ${eliteShardN(st.loot.cycle)}개 · 보스마다 새 전설`, big: true });
    return true;
  },
  /**
   * 다음 회차는 프롤로그(막차·낙하)와 전투 연습을 다시 하지 않는다: 1화를 끝난 것으로 적고 2화 첫 의뢰부터, 첫 쉼터 앞에서 시작한다.
   * quests.debugJumpChapter(2)를 쓴다(1화 의뢰를 끝난 것으로 적고 다음 주 의뢰를 연다). 없으면 그대로 프롤로그부터 시작한다.
   */
  _skipPrologue() {
    const g = this.game, st = g.state, Q = g.sys.quests, R = g.sys.restSites;
    if (!Q?.debugJumpChapter) return false;
    try {
      Q.debugJumpChapter(2);
      try { g.sys.dialog?.cancelAll?.(); } catch (_) { /* 대사 없음 */ }
      st.flags['cycle.skipPrologue'] = true;
      const site = R?.site?.('first') || { x: -280, z: 345 };
      for (const fn of ['unlock', 'discover']) { try { R?.[fn]?.('first'); } catch (_) { /* 이미 열림 */ } }
      const x = site.x + 2.5, z = site.z + 2.5;
      let y;
      try { const G = g.physics?.groundAt?.(x, z, Infinity); y = G && Number.isFinite(G.y) && G.y > -9000 ? G.y + 0.2 : undefined; } catch (_) { y = undefined; }
      if (g.player?.lockReason) g.player.unlock?.();
      g.player?.teleport?.(x, y, z, 0);
      if (g.player?.safe?.set && y !== undefined) g.player.safe.set(x, y, z);
      if (st.rest) { st.rest.last = 'first'; if (Array.isArray(st.rest.visited) && !st.rest.visited.includes('first')) st.rest.visited.push('first'); }
      return true;
    } catch (e) { console.error('[loot] skip prologue', e); return false; }
  },
};
