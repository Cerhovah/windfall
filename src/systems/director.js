// 전투 연출가(긴장 곡선·적응형 난이도). 설계: docs/FUN_AI.md
// 플레이어가 지금 얼마나 몰려 있는지(intensity 0..1)를 재고, 고조 → 절정 → 이완 순환으로 압박을 조절한다.
// 바꾸는 것: 동시에 공격하는 수(tokens), 공격 간격(aggression), 증원·매복 시점.
// 바꾸지 않는 것: 이미 나온 적의 체력·피해. 숫자는 스폰 때 정해진 그대로다.
// DirectorCore는 DOM·THREE 없이 Node에서 그대로 돈다(tools/enemies.check.mjs, tools/director.sim.mjs).
import { ENEMIES, SPAWN_ZONES, SPAWN_EXCLUDE, VILLAGE_FALLBACK, REST_FALLBACK, REGION_MUL, pickKind, isNightHour } from '../data/enemies.js';
import { height as terrainHeight, regionAt } from '../world/heightfield.js';

export const DIRECTOR = {
  // intensity 가중치(합 1)
  wDmg: 0.30, wHp: 0.16, wThreat: 0.18, wPress: 0.18, wFlask: 0.08, wDeath: 0.10,
  dmgGain: 1.6, dmgHalf: 6,        // 최근 피해: 최대 체력 대비 비율 × gain, 반감기(초)
  pressGain: 0.07, pressHalf: 5,   // 적 예비동작 하나당
  deathGain: 0.5, deathHalf: 240,  // 최근 사망
  rise: 1.2, fall: 0.12, fallCalm: 0.2,
  peakAt: 0.6, overloadAt: 0.88,
  buildMax: [40, 24],              // 교전 중 고조가 이만큼 이어지면 절정으로(난이도 0 → 1)
  peakDur: [8, 14],
  reliefDur: [18, 11],
  struggleHold: 6,                 // 한 번 '몰림'으로 판정하면 최소 유지(초)
  // 증원·매복
  minChapter: 2,
  ambushGap: [150, 70],            // 마지막 교전 뒤 이만큼 조용해야 매복 후보
  ambushRoll: 5, ambushChance: 0.25,
  reinforceAfter: 10, reinforceCd: 18,
  restClear: 40, maxAggro: 6,
  spawnNear: 13, spawnFar: 17,
};

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const decay = (v, half, dt) => v * Math.pow(0.5, dt / half);

/** 난이도 0..1: 화(55%) + 지역 배율(25%) + 작황 시계(20%) */
export function difficultyOf(chapter = 1, region = 0, clock = 0) {
  const rm = REGION_MUL[clamp(region | 0, 0, REGION_MUL.length - 1)];
  return clamp(((clamp(chapter, 1, 10) - 1) / 9) * 0.55 + ((rm - 1) / 1.6) * 0.25 + (clamp(clock, 0, 10) / 10) * 0.2, 0, 1);
}

export class DirectorCore {
  constructor() { this.reset(); }
  reset() {
    this.intensity = 0; this.phase = 'buildup'; this.phaseT = 0; this.buildT = 0;
    this.dmgHeat = 0; this.pressHeat = 0; this.deathHeat = 0;
    this.skill = 0.5; this.strong = false; this.struggling = false; this._struggleT = 0;
    this.diff = 0; this.neutral = false;
    this.fightT = 0; this.calmT = 0; this.sinceRest = 0; // 새 게임·불러오기 직후에는 조용한 시간을 처음부터 센다
    this.cycle = 0; this.cycleBudget = 1; this.restBudget = 2;
    this.reinforceCd = 0; this.ambushT = 0;
    this.stats = { peaks: 0, reliefs: 0, reinforce: 0, ambush: 0, calls: 0, spawned: 0 };
    this._in = null; this.changed = false;
  }
  // ---- 사건
  noteDamage(frac) { this.dmgHeat = clamp(this.dmgHeat + frac * DIRECTOR.dmgGain, 0, 1); this.skill += (0 - this.skill) * 0.2; }
  noteWindup() { this.pressHeat = clamp(this.pressHeat + DIRECTOR.pressGain, 0, 1); }
  noteEnemyAttack() { this.skill += (1 - this.skill) * 0.06; }
  /** kind: 'dodge'|'parry'|'block'|'just'|'perfect' */
  noteAvoid(kind) { const t = kind === 'block' ? 0.6 : 1, a = kind === 'just' || kind === 'perfect' ? 0.15 : 0.08; this.skill += (t - this.skill) * a; }
  noteDeath() { this.deathHeat = clamp(this.deathHeat + DIRECTOR.deathGain, 0, 1); this.dmgHeat = 0; this.pressHeat = 0; this.intensity = 0; this._setPhase('relief'); }
  noteRest() { this.sinceRest = 0; this.calmT = 0; this.restBudget = 2 + Math.round(2 * this.diff); this.dmgHeat = 0; this.pressHeat = 0; }

  /**
   * inp: {hpPct, flasks, flaskMax, aggro(어그로 수), threat(정예 2로 센 가중 수), diff(0..1), neutral(보스·연출 중)}
   */
  step(dt, inp) {
    const C = DIRECTOR;
    this._in = inp;
    this.diff = inp.diff ?? this.diff;
    this.neutral = !!inp.neutral;
    const inCombat = inp.aggro > 0;
    this.dmgHeat = decay(this.dmgHeat, C.dmgHalf, dt);
    this.pressHeat = decay(this.pressHeat, C.pressHalf, dt);
    this.deathHeat = decay(this.deathHeat, C.deathHalf, dt);
    this.sinceRest += dt;
    if (inCombat) { this.fightT += dt; this.calmT = 0; } else { this.calmT += dt; if (this.calmT > 4) this.fightT = 0; }
    if (this.reinforceCd > 0) this.reinforceCd -= dt;

    const hp = clamp(inp.hpPct ?? 1, 0, 1);
    const fm = Math.max(1, inp.flaskMax || 1), fl = clamp((inp.flasks ?? fm) / fm, 0, 1);
    const hpStress = inCombat ? Math.pow(1 - hp, 1.3) : (1 - hp) * 0.3;
    const flaskStress = (1 - fl) * (hp < 0.6 ? 1 : 0.4);
    const threat = clamp((inp.threat ?? inp.aggro) / 5, 0, 1);
    const target = clamp(C.wDmg * this.dmgHeat + C.wHp * hpStress + C.wThreat * threat + C.wPress * Math.min(1, this.pressHeat * 1.5) + C.wFlask * flaskStress + C.wDeath * this.deathHeat, 0, 1);
    const rate = target > this.intensity ? C.rise : inCombat ? C.fall : C.fallCalm;
    this.intensity += clamp(target - this.intensity, -rate * dt, rate * dt);

    // 실력·몰림 판정(몰림은 최소 struggleHold초 유지해서 깜빡이지 않게)
    const strugNow = hp < 0.3 || (fl <= 0 && hp < 0.55) || this.deathHeat >= 0.5 || this.dmgHeat >= 0.6 || this.skill < 0.3;
    if (strugNow) this._struggleT = C.struggleHold; else if (this._struggleT > 0) this._struggleT -= dt;
    this.struggling = this._struggleT > 0;
    this.strong = !this.struggling && this.skill >= 0.68 && hp >= 0.5 && this.deathHeat < 0.3 && this.dmgHeat < 0.35;

    // 순환
    this.phaseT += dt;
    if (this.neutral) return; // 보스·연출 중에는 순환을 멈춘다(토큰 2, 배율 1)
    if (this.phase === 'buildup') {
      if (inCombat) this.buildT += dt;
      // 잘 싸우는 플레이어는 고조가 짧다(더 빨리 절정으로 올린다)
      if (inCombat && (this.intensity >= C.peakAt || this.buildT >= lerp(C.buildMax[0], C.buildMax[1], this.diff) * (this.strong ? 0.6 : 1))) this._setPhase('peak');
    } else if (this.phase === 'peak') {
      const dur = lerp(C.peakDur[0], C.peakDur[1], this.diff) * (this.strong ? 1.2 : 1) * (this.struggling ? 0.6 : 1);
      if (this.phaseT >= dur || this.intensity >= C.overloadAt || (!inCombat && this.calmT > 3)) this._setPhase('relief');
    } else {
      const dur = lerp(C.reliefDur[0], C.reliefDur[1], this.diff) * (this.struggling ? 1.5 : 1);
      if (this.phaseT >= dur && this.intensity < C.peakAt) this._setPhase('buildup');
    }
  }
  _setPhase(ph) {
    if (this.phase === ph) return;
    this.phase = ph; this.phaseT = 0; this.changed = true;
    if (ph === 'peak') this.stats.peaks++;
    else if (ph === 'relief') this.stats.reliefs++;
    else { this.buildT = 0; this.cycle++; this.cycleBudget = 1 + Math.round(2 * this.diff); }
  }

  /** 동시에 공격할 수 있는 수: 몰리거나 이완이면 1, 평소 2, 잘 싸우는 플레이어의 절정에서 3 */
  tokens() {
    if (this.neutral) return 2;
    if (this.phase === 'relief' || this.struggling) return 1;
    if (this.phase === 'peak' && this.strong && this.diff >= 0.12) return 3;
    return 2;
  }
  /** 공격 간격 배율(1 = 기준, 클수록 자주 덤빈다). 피해·체력은 건드리지 않는다. */
  aggression() {
    if (this.neutral) return 1;
    let a = 0.9 + 0.3 * this.diff;
    if (this.phase === 'buildup') a *= 1 + 0.15 * clamp(this.buildT / lerp(DIRECTOR.buildMax[0], DIRECTOR.buildMax[1], this.diff), 0, 1);
    else if (this.phase === 'peak') a *= 1.2;
    else a *= 0.7;
    if (this.struggling) a *= 0.85; else if (this.strong) a *= 1.1;
    return clamp(a, 0.6, 1.6);
  }
  /** 정예 등장 확률 배율(스폰 때만 쓴다) */
  eliteBonus() { return this.struggling ? 0.5 : this.strong ? 1.25 : 1; }

  _canPressure() {
    const i = this._in;
    return !!i && !this.neutral && this.phase === 'buildup' && !this.struggling && this.cycleBudget > 0 && (i.aggro || 0) < DIRECTOR.maxAggro;
  }
  /** 교전 중 증원(잘 싸우는데 적이 얼마 안 남았을 때). 반환: 부를 수(0이면 없음) */
  wantReinforce() {
    const i = this._in;
    if (!this._canPressure() || i.aggro <= 0 || i.aggro > 2 || this.reinforceCd > 0) return 0;
    if (this.fightT < DIRECTOR.reinforceAfter || this.intensity >= 0.4) return 0;
    if (!(this.strong || this.diff >= 0.5)) return 0;
    return this.strong && this.diff >= 0.4 ? 2 : 1;
  }
  /** 조용한 이동 중 매복. dt마다 부르면 ambushRoll초에 한 번 굴린다. 반환: 수(0이면 없음) */
  wantAmbush(dt, rng = Math.random) {
    const i = this._in;
    if (!this._canPressure() || i.aggro > 0 || this.restBudget <= 0 || i.hpPct < 0.6) return 0;
    if (this.calmT < lerp(DIRECTOR.ambushGap[0], DIRECTOR.ambushGap[1], this.diff) || this.sinceRest < 40) return 0;
    this.ambushT += dt;
    if (this.ambushT < DIRECTOR.ambushRoll) return 0;
    this.ambushT = 0;
    if (rng() > DIRECTOR.ambushChance) return 0;
    return 2 + (rng() < 0.5 ? 1 : 0) + (this.strong ? 1 : 0);
  }
  /** 호출(enemy:called)에 응할 수 */
  wantCall() {
    if (!this._canPressure()) return 0;
    return this.diff > 0.5 ? 2 : 1;
  }
  /** 실제로 n체를 내보냈다 */
  spent(kind, n) {
    this.cycleBudget--; this.reinforceCd = DIRECTOR.reinforceCd; this.stats.spawned += n;
    if (kind === 'ambush') { this.restBudget--; this.stats.ambush++; this.calmT = 0; }
    else if (kind === 'call') this.stats.calls++;
    else this.stats.reinforce++;
  }
  debug() {
    const r = (v) => Math.round(v * 100) / 100;
    return {
      intensity: r(this.intensity), phase: this.phase, phaseT: r(this.phaseT), tokens: this.tokens(), aggression: r(this.aggression()),
      skill: r(this.skill), strong: this.strong, struggling: this.struggling, difficulty: r(this.diff),
      heat: { dmg: r(this.dmgHeat), press: r(this.pressHeat), death: r(this.deathHeat) },
      aggro: this._in?.aggro ?? 0, fightT: r(this.fightT), calmT: r(Math.min(999, this.calmT)),
      budget: { cycle: this.cycleBudget, rest: this.restBudget }, ...this.stats,
    };
  }
}

const _inp = { hpPct: 1, flasks: 0, flaskMax: 1, aggro: 0, threat: 0, diff: 0, neutral: false };
const _pos = { x: 0, y: 0, z: 0 };

export const directorSystem = {
  name: 'director',
  DIRECTOR,
  needLand: true,

  init(game) {
    this.game = game;
    this.core = new DirectorCore();
    this.rng = Math.random;
    const ev = game.events, c = this.core;
    if (!ev) return;
    ev.on('player:hurt', (d) => { const p = game.player; if (d && d.dmg > 0 && p) c.noteDamage(d.dmg / Math.max(1, p.hpMax || 100)); });
    ev.on('player:death', () => c.noteDeath());
    ev.on('enemy:windup', (d) => { if (!d?.enemy?.isBoss) c.noteWindup(); });
    ev.on('enemy:attack', () => c.noteEnemyAttack());
    ev.on('player:evade', () => c.noteAvoid('dodge'));
    ev.on('player:parry', () => c.noteAvoid('parry'));
    ev.on('player:block', () => c.noteAvoid('block'));
    ev.on('combat:justdodge', () => c.noteAvoid('just'));
    ev.on('combat:perfectparry', () => c.noteAvoid('perfect'));
    ev.on('rest', () => c.noteRest());
    ev.on('player:revive', () => c.noteRest());
    ev.on('enemy:called', (d) => this._onCalled(d));
  },

  // ---------------------------------------------------------------- 공개 API
  get intensity() { return this.core.intensity; },
  get phase() { return this.core.phase; },
  get difficulty() { return this.core.diff; },
  tokens() { return this.core.tokens(); },
  aggression() { return this.core.aggression(); },
  eliteBonus() { return this.core.eliteBonus(); },
  /** 무리 가운데 하나가 증원을 부르는 역할을 맡아도 되는가(적 시스템이 묻는다) */
  allowCall() { return this.core._canPressure() && this._placeOk(); },
  debug() { return this.core.debug(); },

  // ---------------------------------------------------------------- 갱신
  update(dt, game) {
    const p = game.player, c = this.core;
    if (!p || game.mode !== 'play' || game.ui?.modalOpen) return;
    const E = game.sys?.enemies, st = game.state;
    const region = game.physics?.interior ? 5 : regionAt(p.pos.x, p.pos.z);
    _inp.hpPct = p.hpMax > 0 ? p.hp / p.hpMax : 1;
    _inp.flasks = st?.items?.flask ?? 0;
    _inp.flaskMax = st?.items?.flaskMax ?? 1;
    _inp.aggro = E?.aggroCount ?? 0;
    _inp.threat = E?.threat ?? _inp.aggro;
    _inp.diff = difficultyOf(st?.chapter || 1, region, st?.ledger?.clock || 0);
    _inp.neutral = !!game.sys?.bosses?.active || !!p.lockReason || p.state === 'dead';
    c.step(dt, _inp);
    if (c.changed) { c.changed = false; game.events?.emit('director:phase', { phase: c.phase, intensity: c.intensity }); }
    if (c.phase !== 'buildup' || c.neutral) return;
    const nR = c.wantReinforce();
    if (nR > 0 && this._placeOk()) { if (this._send('reinforce', nR, null) === 0) c.reinforceCd = 6; return; }
    const nA = c.wantAmbush(dt, this.rng);
    if (nA > 0 && this._placeOk()) this._send('ambush', nA, null);
  },

  _onCalled(d) {
    const c = this.core, e = d?.enemy;
    if (!e || !this.game.player) return;
    const n = c.wantCall();
    if (n > 0 && this._placeOk()) this._send('call', n, e);
  },

  // ---------------------------------------------------------------- 장소 규칙
  /** 지금 서 있는 곳에 적을 더 내보내도 되는가: 야외, 보스·연출 아님, 불씨터·마을·아레나 밖, 2화 이후 */
  _placeOk() {
    const g = this.game, p = g.player, E = g.sys?.enemies;
    if (!p || !E?.spawn || g.mode !== 'play' || g.physics?.interior || g.sys?.bosses?.active || p.lockReason) return false;
    if (E.spawning === false || g.flag?.('enemies.off') || g.flag?.('director.off')) return false;
    if ((g.state?.chapter || 1) < DIRECTOR.minChapter) return false;
    return this._pointOk(p.pos.x, p.pos.z, DIRECTOR.restClear, 12);
  },
  _pointOk(x, z, restR, pad) {
    const g = this.game;
    for (const e of SPAWN_EXCLUDE) { const r = e.r + pad; if ((x - e.x) ** 2 + (z - e.z) ** 2 < r * r) return false; }
    const rs = g.sys?.restSites?.sites;
    if (Array.isArray(rs)) for (const s of rs) { const sx = s?.pos?.x ?? s?.x, sz = s?.pos?.z ?? s?.z; if (Number.isFinite(sx) && (x - sx) ** 2 + (z - sz) ** 2 < restR * restR) return false; }
    for (const r of REST_FALLBACK) if ((x - r[0]) ** 2 + (z - r[1]) ** 2 < restR * restR) return false;
    const V = g.sys?.villages;
    if (V?.isBlocked && V.blockers?.length) { try { if (V.isBlocked(x, z, pad)) return false; } catch (_) { /* ignore */ } }
    for (const v of VILLAGE_FALLBACK) if ((x - v.x) ** 2 + (z - v.z) ** 2 < v.r * v.r) return false;
    return true;
  },
  /** 플레이어가 있는 지역의 스폰 구역(기존 표)에서만 종류를 고른다. 구역 밖이면 null. */
  _zoneAt(x, z) {
    const region = regionAt(x, z);
    let best = null, bd = Infinity;
    for (const zn of SPAWN_ZONES) {
      if (zn.elite || zn.region !== region) continue;
      const d = Math.sqrt((x - zn.x) ** 2 + (z - zn.z) ** 2);
      const edge = zn.ring ? Math.max(zn.ring[0] - d, d - zn.ring[1]) : d - zn.r;
      if (edge < 60 && edge < bd) { bd = edge; best = zn; }
    }
    return best;
  },
  _kindFor(x, z) {
    const zn = this._zoneAt(x, z);
    if (!zn) return null;
    const night = isNightHour(this.game.sky?.hours ?? 12);
    for (let i = 0; i < 6; i++) {
      const k = pickKind(zn.table, night, this.rng), def = ENEMIES[k];
      if (def && !def.elite && !def.human && def.hp <= 130) return k;
    }
    return null;
  },

  /** n체를 내보낸다. caller가 있으면 그 종류로 그 곁에, 없으면 구역 표에서 골라 플레이어 둘레에. 반환: 실제 수 */
  _send(why, n, caller) {
    const g = this.game, p = g.player, E = g.sys.enemies, c = this.core;
    const kind = caller ? caller.kind : this._kindFor(p.pos.x, p.pos.z);
    if (!kind) return 0;
    const def = ENEMIES[kind];
    const room = DIRECTOR.maxAggro - (E.aggroCount || 0);
    n = Math.min(n, room, def.swarm ? n : Math.max(1, n - 1));
    if (n <= 0) return 0;
    // 방향: 호출은 부른 적 쪽, 증원은 등 뒤(보이지 않는 쪽), 매복은 진행 방향 앞쪽 좌우
    let base;
    if (caller) base = Math.atan2(caller.pos.x - p.pos.x, caller.pos.z - p.pos.z);
    else if (why === 'ambush') base = p.yaw + (this.rng() < 0.5 ? 1 : -1) * (0.4 + this.rng() * 0.8);
    else base = (g.rig?.viewYaw?.() ?? p.yaw) + Math.PI + (this.rng() - 0.5) * 1.2;
    let made = 0, cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      for (let tries = 0; tries < 6; tries++) {
        const a = base + (i - (n - 1) / 2) * 0.35 + (this.rng() - 0.5) * 0.3 + tries * 0.5;
        const r = DIRECTOR.spawnNear + this.rng() * (DIRECTOR.spawnFar - DIRECTOR.spawnNear);
        const x = p.pos.x + Math.sin(a) * r, z = p.pos.z + Math.cos(a) * r;
        if (this.needLand && !(terrainHeight(x, z) > 1.5)) continue; // 물·해안선 밖
        if (!this._pointOk(x, z, DIRECTOR.restClear - 10, 4)) continue;
        const e = E.spawn(kind, x, z, { aggro: true, emerge: true, noBurrow: true, silent: true, source: 'director', summoned: true, packId: caller?.packId ?? 'dir' + c.cycle, yaw: a + Math.PI });
        if (e) { made++; cx += x; cz += z; }
        break;
      }
    }
    if (!made) return 0;
    c.spent(why, made);
    _pos.x = cx / made; _pos.z = cz / made; _pos.y = terrainHeight(_pos.x, _pos.z);
    const pos = { x: _pos.x, y: _pos.y, z: _pos.z };
    if (why === 'ambush') g.events?.emit('director:ambush', { pos, n: made, kind });
    else g.events?.emit('director:reinforce', { pos, n: made, kind, why });
    return made;
  },

  // ---------------------------------------------------------------- 저장(최근 사망의 여운만)
  onNewGame(state) { this.core.reset(); if (state) state.director = { deathHeat: 0 }; },
  onLoad(state) { this.core.reset(); this.core.deathHeat = clamp(+state?.director?.deathHeat || 0, 0, 1); },
  onSave(state) { if (state) state.director = { deathHeat: Math.round(this.core.deathHeat * 100) / 100 }; },
};
