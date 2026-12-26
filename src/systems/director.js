// 전투 연출가(긴장 곡선·적응형 난이도). 설계: docs/FUN_AI.md
// 플레이어가 지금 얼마나 몰려 있는지(intensity 0..1)를 재고, 고조 → 절정 → 이완 순환으로 압박을 조절한다.
// 바꾸는 것: 동시에 공격하는 수(tokens), 공격 간격(aggression), 증원·매복 시점.
// 바꾸지 않는 것: 이미 나온 적의 체력·피해. 숫자는 스폰 때 정해진 그대로다.
// DirectorCore는 DOM·THREE 없이 Node에서 그대로 돈다(tools/enemies.check.mjs, tools/director.sim.mjs).
import { ENEMIES, SPAWN_ZONES, SPAWN_EXCLUDE, VILLAGE_FALLBACK, REST_FALLBACK, REGION_MUL, ELITE, pickKind, isNightHour, rollAffixes, zoneTable } from '../data/enemies.js';
import { height as terrainHeight, normal as terrainNormal, regionAt } from '../world/heightfield.js';
import { blockedAt, lineOfSight } from './steer.js';
import { chapterEq, isOpen } from './progress.js';

export const DIRECTOR = {
  // intensity 가중치(합 1)
  wDmg: 0.30, wHp: 0.16, wThreat: 0.18, wPress: 0.18, wFlask: 0.08, wDeath: 0.10,
  dmgGain: 1.6, dmgHalf: 6,        // 최근 피해: 최대 체력 대비 비율 × gain, 반감기(초)
  hurtHalf: 20,                    // 몰림 판정용 누적 피해(최대 체력 대비 비율 합, 반감기)
  pressGain: 0.07, pressHalf: 5,   // 적 예비동작 하나당
  deathGain: 0.5, deathHalf: 240,  // 최근 사망
  rise: 1.2, fall: 0.12, fallCalm: 0.2,
  peakAt: 0.6, overloadAt: 0.88,   // strain(실력 대비 긴장도) 기준
  skillEase: 0.45,                 // 실력 0.9 이상이면 같은 긴장도를 1/0.45배로 읽는다(잘 피하는 사람은 긴장도가 낮게 나오므로)
  buildMax: [40, 24],              // 교전 중 고조가 이만큼 이어지면 절정으로(난이도 0 → 1)
  peakDur: [8, 14],
  reliefDur: [18, 11],
  struggleHold: 6,                 // 한 번 '몰림'으로 판정하면 최소 유지(초)
  struggleHurt: 0.6,               // 최근 누적 피해가 최대 체력의 이만큼이면 몰림
  struggleSkill: 0.4, strongSkill: 0.72,
  // 몰린 플레이어: 공격 간격 ×1.5(= 압박 배율 ÷1.5), 공격 사이 틈, 맞은 뒤 틈
  struggleAggr: 1 / 1.5,
  gapStruggle: 3.4, gapRelief: 1.0,      // 한 공격이 끝난 뒤 다음 공격권을 내주기까지(초)
  hitGapStruggle: 4.4, hitGapNormal: 0.7, // 낙과가 맞은 뒤 다음 공격권을 내주기까지(초). 잘 싸우는 플레이어는 0
  // 증원·매복
  minChapter: 2,
  ambushGap: [150, 70],            // 마지막 교전 뒤 이만큼 조용해야 매복 후보
  ambushRoll: 5, ambushChance: 0.25,
  reinforceAfter: 10, reinforceCd: 18,
  restClear: 40, maxAggro: 6,
  spawnNear: 13, spawnFar: 17,
  // 장소 검사: 경사(법선 y), 낙과와의 높이 차, 낙과까지 직선 표본 간격·허용 단차, 연속으로 막힌 표본 수
  minSlopeY: 0.75, maxRise: 4.5, pathStep: 1.5, pathRise: 1.2, pathBlock: 3, placeTries: 10,
  // 증원이 이 시간 안에 낙과 곁(reachR)에 닿지 못하면 거두고 예산을 돌려준다
  reachTime: 8, reachR: 6,
  // 절정의 내용(잘 싸우는 플레이어): 정예 하나, 또는 역할이 섞인 무리
  peakEliteChance: 0.5, peakWaveWait: 4, peakNear: 10, peakFar: 13, // 절정 증원은 조금 더 가까이(10~13 m)에서 솟아 절정 안에 닿는다
  peakDurStrong: 1.5,
};

/**
 * 자유 탐험의 압박(core.open): 몰린 플레이어에게 주는 틈을 줄이고 기본 간격을 당긴다. 이야기 모드 값은 그대로다.
 * 들판 적 셋 사이에 가만히 서 있으면 15~20초에 쓰러지는 정도(전에는 52초). 표는 tools/openworld.test.mjs가 찍는다.
 */
export const OPEN_PACE = { aggr: 1.15, struggleAggr: 0.85, struggleTokens: 2, gapStruggle: 2.2, gapRelief: 0.8, hitGapStruggle: 2.7, hitGapNormal: 0.5 };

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
    this.dmgHeat = 0; this.pressHeat = 0; this.deathHeat = 0; this.hurt = 0;
    this.skill = 0.5; this.strong = false; this.struggling = false; this._struggleT = 0;
    this.diff = 0; this.neutral = false;
    this.fightT = 0; this.calmT = 0; this.sinceRest = 0; // 새 게임·불러오기 직후에는 조용한 시간을 처음부터 센다
    this.cycle = 0; this.cycleBudget = 1; this.restBudget = 2;
    this.reinforceCd = 0; this.ambushT = 0; this.holdT = 0;
    this.peakWave = false; this.peakWaveT = 0;
    this.stats = { peaks: 0, reliefs: 0, reinforce: 0, ambush: 0, calls: 0, peakWaves: 0, spawned: 0, refunded: 0 };
    this._in = null; this.changed = false;
  }
  // ---- 사건
  /** frac: 최대 체력 대비 피해. blocked: 막고 받은 피해(실력 추정은 막기 쪽에서 따로 센다) */
  noteDamage(frac, blocked = false) {
    this.dmgHeat = clamp(this.dmgHeat + frac * DIRECTOR.dmgGain, 0, 1);
    this.hurt = clamp(this.hurt + frac, 0, 3);
    if (!blocked) this.skill += (0 - this.skill) * 0.15;
  }
  noteWindup() { this.pressHeat = clamp(this.pressHeat + DIRECTOR.pressGain, 0, 1); }
  noteEnemyAttack() { this.skill += (1 - this.skill) * 0.02; }
  /** kind: 'dodge'|'parry'|'block'|'just'|'perfect'. 막기만 해도 맞지 않으면 실력으로 친다(목표 0.8). */
  noteAvoid(kind) { const t = kind === 'block' ? 0.8 : 1, a = kind === 'just' || kind === 'perfect' ? 0.16 : kind === 'block' ? 0.08 : 0.1; this.skill += (t - this.skill) * a; }
  noteDeath() { this.deathHeat = clamp(this.deathHeat + DIRECTOR.deathGain, 0, 1); this.dmgHeat = 0; this.pressHeat = 0; this.intensity = 0; this.peakWave = false; this._setPhase('relief'); }
  noteRest() { this.sinceRest = 0; this.calmT = 0; this.restBudget = 2 + Math.round(2 * this.diff); this.dmgHeat = 0; this.pressHeat = 0; this.hurt = 0; }

  /** 실력 대비 긴장도. 잘 피하는 플레이어는 피해 항이 0에 가까워 긴장도가 낮게 나오므로, 실력 추정만큼 키워서 읽는다. */
  strain() { return clamp(this.intensity / lerp(1, DIRECTOR.skillEase, clamp((this.skill - 0.5) / 0.4, 0, 1)), 0, 1.5); }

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
    this.hurt = decay(this.hurt, C.hurtHalf, dt);
    this.sinceRest += dt;
    if (inCombat) { this.fightT += dt; this.calmT = 0; } else { this.calmT += dt; if (this.calmT > 4) this.fightT = 0; }
    if (this.reinforceCd > 0) this.reinforceCd -= dt;
    if (this.holdT > 0) this.holdT = Math.max(0, this.holdT - dt);

    const hp = clamp(inp.hpPct ?? 1, 0, 1);
    const fm = Math.max(1, inp.flaskMax || 1), fl = clamp((inp.flasks ?? fm) / fm, 0, 1);
    const hpStress = inCombat ? Math.pow(1 - hp, 1.3) : (1 - hp) * 0.3;
    const flaskStress = (1 - fl) * (hp < 0.6 ? 1 : 0.4);
    const threat = clamp((inp.threat ?? inp.aggro) / 5, 0, 1);
    const target = clamp(C.wDmg * this.dmgHeat + C.wHp * hpStress + C.wThreat * threat + C.wPress * Math.min(1, this.pressHeat * 1.5) + C.wFlask * flaskStress + C.wDeath * this.deathHeat, 0, 1);
    const rate = target > this.intensity ? C.rise : inCombat ? C.fall : C.fallCalm;
    this.intensity += clamp(target - this.intensity, -rate * dt, rate * dt);

    // 실력·몰림 판정(몰림은 최소 struggleHold초 유지해서 깜빡이지 않게).
    // 몰림은 '최근에 실제로 많이 맞았는가·죽었는가'로 본다. 체력이 낮다는 것만으로는 몰림이 아니다
    // (체력을 일부러 낮게 두고 병을 아끼면 압박이 풀리던 구멍을 막는다).
    const strugNow = this.hurt >= C.struggleHurt || this.deathHeat >= 0.4 || this.skill < C.struggleSkill || (hp < 0.3 && this.hurt >= 0.25);
    if (strugNow) this._struggleT = C.struggleHold; else if (this._struggleT > 0) this._struggleT -= dt;
    this.struggling = this._struggleT > 0;
    this.strong = !this.struggling && this.skill >= C.strongSkill && this.deathHeat < 0.3 && this.hurt < 0.3;

    // 순환
    this.phaseT += dt;
    if (this.neutral) return; // 보스·연출 중에는 순환을 멈춘다(토큰 2, 배율 1)
    const strain = this.strain();
    if (this.phase === 'buildup') {
      if (inCombat) this.buildT += dt;
      // 잘 싸우는 플레이어는 고조가 짧다(더 빨리 절정으로 올린다)
      if (inCombat && (strain >= C.peakAt || this.buildT >= lerp(C.buildMax[0], C.buildMax[1], this.diff) * (this.strong ? 0.6 : 1))) this._setPhase('peak');
    } else if (this.phase === 'peak') {
      const dur = lerp(C.peakDur[0], C.peakDur[1], this.diff) * (this.strong ? C.peakDurStrong : 1) * (this.struggling ? 0.6 : 1);
      if (this.peakWave) { this.peakWaveT += dt; if (this.peakWaveT > C.peakWaveWait || this.struggling) this.peakWave = false; }
      if (this.phaseT >= dur || this.intensity >= C.overloadAt || strain >= 1.05 || (!inCombat && this.calmT > 3)) this._setPhase('relief');
    } else {
      const dur = lerp(C.reliefDur[0], C.reliefDur[1], this.diff) * (this.struggling ? 1.5 : 1);
      if (this.phaseT >= dur && this.intensity < C.peakAt && !this.struggling) this._setPhase('buildup');
      else if (this.phaseT >= dur * 2) this._setPhase('buildup'); // 몰린 채로도 이완이 끝없이 이어지지는 않는다(공격권 1·틈은 그대로)
    }
  }
  _setPhase(ph) {
    if (this.phase === ph) return;
    this.phase = ph; this.phaseT = 0; this.changed = true;
    if (ph === 'peak') {
      this.stats.peaks++;
      // 절정의 내용: 잘 싸우는 플레이어에게는 공격권만 늘리지 않고 새 적을 보낸다
      this.peakWave = this.strong && (this._in?.aggro || 0) > 0; this.peakWaveT = 0;
    } else if (ph === 'relief') { this.stats.reliefs++; this.peakWave = false; }
    else { this.buildT = 0; this.cycle++; this.cycleBudget = 1 + Math.round(2 * this.diff); }
  }

  /** 동시에 공격할 수 있는 수: 몰리거나 이완이면 1, 평소 2, 잘 싸우는 플레이어의 절정에서 3 */
  tokens() {
    if (this.neutral) return 2;
    if (this.open && this.struggling && this.phase !== 'relief') return OPEN_PACE.struggleTokens;
    if (this.phase === 'relief' || this.struggling) return 1;
    if (this.phase === 'peak' && this.strong && this.diff >= 0.12) return 3;
    return 2;
  }
  /** 공격 간격 배율(1 = 기준, 클수록 자주 덤빈다). 피해·체력은 건드리지 않는다. 몰린 플레이어는 간격 ×1.5. */
  aggression() {
    if (this.neutral) return 1;
    let a = 0.9 + 0.3 * this.diff;
    if (this.phase === 'buildup') a *= 1 + 0.15 * clamp(this.buildT / lerp(DIRECTOR.buildMax[0], DIRECTOR.buildMax[1], this.diff), 0, 1);
    else if (this.phase === 'peak') a *= this.strong ? 1.3 : 1.2;
    else a *= 0.7;
    if (this.struggling) a *= this.open ? OPEN_PACE.struggleAggr : DIRECTOR.struggleAggr; else if (this.strong) a *= 1.15;
    if (this.open) a *= OPEN_PACE.aggr;
    return clamp(a, 0.4, this.open ? 2 : 1.7);
  }
  /** 한 공격이 끝난 뒤 다음 공격권을 내주기까지의 틈(초) */
  attackGap() {
    if (this.neutral) return 0;
    const C = this.open ? OPEN_PACE : DIRECTOR;
    return this.struggling ? C.gapStruggle : this.phase === 'relief' ? C.gapRelief : 0;
  }
  /** 낙과가 맞은 뒤 다음 공격권을 내주기까지의 틈(초) */
  hitGap() {
    if (this.neutral) return 0;
    const C = this.open ? OPEN_PACE : DIRECTOR;
    return this.struggling ? C.hitGapStruggle : this.strong ? 0 : C.hitGapNormal;
  }
  /** 정예 등장 확률 배율(스폰 때만 쓴다) */
  eliteBonus() { return this.struggling ? 0.5 : this.strong ? 1.25 : 1; }

  _canPressure() {
    const i = this._in;
    return !!i && !this.neutral && !(this.holdT > 0) && this.phase === 'buildup' && !this.struggling && this.cycleBudget > 0 && (i.aggro || 0) < DIRECTOR.maxAggro;
  }
  /** 교전 중 증원(잘 싸우는데 적이 얼마 안 남았을 때). 반환: 부를 수(0이면 없음) */
  wantReinforce() {
    const i = this._in;
    if (!this._canPressure() || i.aggro <= 0 || i.aggro > 2 || this.reinforceCd > 0) return 0;
    if (this.fightT < DIRECTOR.reinforceAfter || this.strain() >= 0.5) return 0;
    if (!(this.strong || this.diff >= 0.5)) return 0;
    return this.strong && this.diff >= 0.4 ? 2 : 1;
  }
  /** 절정의 내용을 지금 보낼 것인가(잘 싸우는 플레이어의 절정에서 한 번). 반환: null | {elite, n} */
  wantPeakWave(chapter = 1, rng = Math.random) {
    const i = this._in;
    if (!this.peakWave || this.neutral || this.holdT > 0 || this.phase !== 'peak' || this.struggling || !i || i.aggro <= 0) return null;
    const room = DIRECTOR.maxAggro - (i.aggro || 0);
    if (room <= 0) return null;
    const elite = chapter >= ELITE.minChapter && rng() < DIRECTOR.peakEliteChance;
    // 정예는 난이도 0.4부터 같은 종류 하나를 데리고 온다(결속 접사의 짝이 된다)
    return { elite, n: elite ? (this.diff >= 0.4 && room >= 2 ? 2 : 1) : Math.min(room, this.diff >= 0.4 ? 3 : 2) };
  }
  /** 조용한 이동 중 매복. dt마다 부르면 ambushRoll초에 한 번 굴린다. 반환: 수(0이면 없음) */
  wantAmbush(dt, rng = Math.random) {
    const i = this._in;
    if (!this._canPressure() || i.aggro > 0 || this.restBudget <= 0) return 0;
    // 병이 없어서 체력을 못 채운 플레이어는 덮치지 않는다. 병이 있는데 안 마시는 것은 스스로 고른 것이다.
    if (i.hpPct < 0.6 && ((i.flasks | 0) <= 0 || this.hurt >= 0.25)) return 0;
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
    this.stats.spawned += n;
    if (kind === 'peak') { this.stats.peakWaves++; this.peakWave = false; return; }
    this.cycleBudget--; this.reinforceCd = DIRECTOR.reinforceCd;
    if (kind === 'ambush') { this.restBudget--; this.stats.ambush++; this.calmT = 0; }
    else if (kind === 'call') this.stats.calls++;
    else this.stats.reinforce++;
  }
  /** 닿지 못한 증원 하나를 거뒀다: 예산을 돌려준다 */
  refund(kind) {
    this.stats.spawned = Math.max(0, this.stats.spawned - 1); this.stats.refunded++;
    if (kind === 'peak') return;
    this.cycleBudget = Math.min(1 + Math.round(2 * this.diff), this.cycleBudget + 1);
    if (kind === 'ambush') this.restBudget = Math.min(2 + Math.round(2 * this.diff), this.restBudget + 1);
    this.reinforceCd = Math.min(this.reinforceCd, 6);
  }
  debug() {
    const r = (v) => Math.round(v * 100) / 100;
    return {
      intensity: r(this.intensity), strain: r(this.strain()), phase: this.phase, phaseT: r(this.phaseT), tokens: this.tokens(), aggression: r(this.aggression()),
      skill: r(this.skill), strong: this.strong, struggling: this.struggling, difficulty: r(this.diff),
      heat: { dmg: r(this.dmgHeat), press: r(this.pressHeat), death: r(this.deathHeat), hurt: r(this.hurt) },
      gap: { attack: this.attackGap(), hit: this.hitGap() },
      aggro: this._in?.aggro ?? 0, fightT: r(this.fightT), calmT: r(Math.min(999, this.calmT)),
      budget: { cycle: this.cycleBudget, rest: this.restBudget }, ...this.stats,
    };
  }
}

const _inp = { hpPct: 1, flasks: 0, flaskMax: 1, aggro: 0, threat: 0, diff: 0, neutral: false };
const _pos = { x: 0, y: 0, z: 0 };
const _spot = { x: 0, z: 0, a: 0 };
const _kinds = [];

export const directorSystem = {
  name: 'director',
  DIRECTOR,
  needLand: true,
  /** 마지막 매복이 나온 때(game.time 초). 아직 없으면 -Infinity: game.time - lastAmbushAt 이 늘 뜻이 통한다. 저장하지 않는다. */
  lastAmbushAt: -Infinity,

  init(game) {
    this.lastAmbushAt = -Infinity;
    this.game = game;
    this.core = new DirectorCore();
    this.rng = Math.random;
    // 내보낸 증원을 지켜본다(닿지 못하면 거두고 예산을 돌려준다). 고정 크기라 할당이 없다.
    this._sent = Array.from({ length: 8 }, () => ({ e: null, id: null, t: 0, d0: 0, x: 0, z: 0, why: null }));
    this.placeStats = { tried: 0, water: 0, zone: 0, slope: 0, rise: 0, collider: 0, path: 0, los: 0, ok: 0 };
    const ev = game.events, c = this.core;
    if (!ev) return;
    ev.on('player:hurt', (d) => { const p = game.player; if (d && d.dmg > 0 && p) c.noteDamage(d.dmg / Math.max(1, p.hpMax || 100), !!d.blocked); });
    ev.on('player:death', () => c.noteDeath());
    // 속임 동작(feint)은 닿지 않는 공격이다: 압박으로 세지 않는다
    ev.on('enemy:windup', (d) => { if (!d?.enemy?.isBoss && !d?.feint) c.noteWindup(); });
    ev.on('enemy:attack', (d) => { if (!d?.attack?.feint) c.noteEnemyAttack(); });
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
  get strain() { return this.core.strain(); },
  get phase() { return this.core.phase; },
  get difficulty() { return this.core.diff; },
  get struggling() { return this.core.struggling; },
  get strong() { return this.core.strong; },
  tokens() { return this.core.tokens(); },
  aggression() { return this.core.aggression(); },
  attackGap() { return this.core.attackGap(); },
  hitGap() { return this.core.hitGap(); },
  eliteBonus() { return this.core.eliteBonus(); },
  /** 무리 가운데 하나가 증원을 부르는 역할을 맡아도 되는가(적 시스템이 묻는다. 울기 직전에도 다시 묻는다) */
  allowCall() { return this.core._canPressure() && this._placeOk(); },
  /** 지금 호출이 끝까지 가면 올 수 */
  callCount() { return this.core.wantCall(); },
  debug() { return this.core.debug(); },
  /**
   * sec초 동안 새 적을 보내지 않는다(증원·매복·절정 무리·호출). 공격권·틈·긴장도 계산은 그대로다. 이미 더 길게 멈춰 있으면 그대로 둔다.
   * 다른 시스템이 자기 무리를 내보낼 때 부른다(길 위의 사건). 저장하지 않는다.
   */
  hold(sec) { const c = this.core; if (!c) return 0; if (sec > 0) c.holdT = Math.max(c.holdT, +sec); return c.holdT; },
  get holding() { return this.core?.holdT > 0; },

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
    _inp.diff = difficultyOf(chapterEq(game), region, st?.ledger?.clock || 0);
    _inp.neutral = !!game.sys?.bosses?.active || !!p.lockReason || p.state === 'dead';
    c.open = st?.mode === 'open';
    c.step(dt, _inp);
    if (c.changed) { c.changed = false; game.events?.emit('director:phase', { phase: c.phase, intensity: c.intensity, strain: c.strain() }); }
    this._watch(dt, p, E);
    if (c.neutral) return;
    if (c.phase === 'peak') {
      // 절정의 내용: 정예 하나, 또는 역할이 섞인 무리(잘 싸우는 플레이어에게만)
      if (c.peakWave && this._placeOk()) { const w = c.wantPeakWave(chapterEq(game), this.rng); if (w) this._sendPeak(w); }
      return;
    }
    if (c.phase !== 'buildup') return;
    const nR = c.wantReinforce();
    if (nR > 0 && this._placeOk()) { if (this._send('reinforce', nR, null) === 0) c.reinforceCd = 6; return; }
    const nA = c.wantAmbush(dt, this.rng);
    if (nA > 0 && this._placeOk()) this._send('ambush', nA, null);
  },

  _onCalled(d) {
    const c = this.core, e = d?.enemy;
    if (!e || !this.game.player) return;
    const n = c.wantCall();
    if (n > 0 && this._placeOk()) d.answered = this._send('call', n, e);
  },

  /** 내보낸 증원이 reachTime 안에 낙과 곁에 닿지 못하면(바위·절벽에 막힘) 재로 거두고 예산을 돌려준다 */
  _watch(dt, p, E) {
    const C = DIRECTOR, r2 = C.reachR * C.reachR;
    for (let i = 0; i < this._sent.length; i++) {
      const s = this._sent[i], e = s.e;
      if (!e) continue;
      if (!e.inUse || !e.alive || e.id !== s.id) { s.e = null; continue; }
      const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d2 = dx * dx + dz * dz;
      if (d2 < r2 || e.attack || e.state === 'engage' || e.state === 'grab') { s.e = null; continue; } // 닿았다
      s.t += dt;
      if (s.t < C.reachTime) continue;
      const d = Math.sqrt(d2), moved2 = (e.pos.x - s.x) ** 2 + (e.pos.z - s.z) ** 2;
      if (d > s.d0 - 2 || moved2 < 4) {
        s.e = null;
        this.core.refund(s.why);
        if (E?.dismiss) E.dismiss(e); else E?.despawn?.(e);
        this.game.events?.emit('director:refund', { why: s.why, kind: e.kind, pos: e.pos });
      } else { s.t = C.reachTime * 0.5; s.d0 = d; s.x = e.pos.x; s.z = e.pos.z; } // 다가오는 중이면 조금 더 지켜본다
    }
  },
  _track(e, why, p) {
    let s = this._sent[0];
    for (let i = 0; i < this._sent.length; i++) { const x = this._sent[i]; if (!x.e) { s = x; break; } if (x.t > s.t) s = x; }
    s.e = e; s.id = e.id; s.t = -1.2; s.why = why; s.x = e.pos.x; s.z = e.pos.z; // 솟는 연출 1.2초는 빼고 센다
    s.d0 = Math.sqrt((e.pos.x - p.pos.x) ** 2 + (e.pos.z - p.pos.z) ** 2);
  },

  // ---------------------------------------------------------------- 장소 규칙
  /** 지금 서 있는 곳에 적을 더 내보내도 되는가: 야외, 보스·연출 아님, 불씨터·마을·아레나 밖, 2화 이후 */
  _placeOk() {
    const g = this.game, p = g.player, E = g.sys?.enemies;
    if (!p || !E?.spawn || g.mode !== 'play' || g.physics?.interior || g.sys?.bosses?.active || p.lockReason) return false;
    if (E.spawning === false || g.flag?.('enemies.off') || g.flag?.('director.off')) return false;
    if (chapterEq(g) < DIRECTOR.minChapter) return false;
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
  /**
   * (x,z)에 증원을 세워도 되는가. 구역 규칙(_pointOk)에 더해:
   * 물·해안선 밖, 경사(법선 y ≥ 0.75), 낙과와의 높이 차(±3.5 m), 콜라이더 안(바위·벽·나무),
   * 낙과까지 직선 길(1.5 m 표본: 물·급한 단차·두꺼운 장애물), 지형 가림(시야)을 본다.
   * 반환: 통과하면 null, 아니면 떨어진 이유('water'|'zone'|'slope'|'rise'|'collider'|'path'|'los').
   */
  spotFail(x, z, px, py, pz, r = 0.6, h = 1.8) {
    const C = DIRECTOR, P = this.game.physics;
    if (!this._pointOk(x, z, C.restClear - 10, 4)) return 'zone';
    if (!this.needLand) return null; // 지형 없는 검사·시뮬레이션용
    const y = terrainHeight(x, z);
    if (!(y > 1.5)) return 'water';
    if (terrainNormal(x, z, 2).y < C.minSlopeY) return 'slope';
    if (Math.abs(y - py) > C.maxRise) return 'rise';
    if (blockedAt(P, x, z, y, r, h) !== 0) return 'collider';
    // 낙과까지 걸어올 수 있는가(직선 표본). 가는 나무 하나는 돌아오지만, 두꺼운 바위·절벽·물은 못 넘는다.
    const dx = px - x, dz = pz - z, len = Math.sqrt(dx * dx + dz * dz), n = Math.max(1, Math.floor(len / C.pathStep));
    let prev = y, run = 0;
    for (let i = 1; i < n; i++) {
      const t = i / n, sx = x + dx * t, sz = z + dz * t, sy = terrainHeight(sx, sz);
      if (!(sy > 0.2) || Math.abs(sy - prev) > C.pathRise) return 'path';
      if (blockedAt(P, sx, sz, sy, 0.45, h) === 1) { if (++run >= C.pathBlock) return 'path'; } else run = 0;
      prev = sy;
    }
    if (Math.abs(py - prev) > C.pathRise + 0.6) return 'path';
    if (!lineOfSight(x, y + h * 0.85, z, px, py + 1.3, pz, P)) return 'los';
    return null;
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
  // 거꾸로 걷는 것은 증원으로 부르지 않는다(다가오는 방식이 달라 압박이 되지 않는다). kindRoom: 자유 탐험의 화면당 종류 수 상한.
  _kindOk(k) { const def = ENEMIES[k]; return !!def && !def.elite && !def.human && !def.backward && def.hp <= 130 && (this.game.sys?.enemies?.kindRoom?.(k) ?? true); },
  _kindFor(x, z) {
    const zn = this._zoneAt(x, z);
    if (!zn) return null;
    const night = isNightHour(this.game.sky?.hours ?? 12), table = zoneTable(zn, isOpen(this.game));
    for (let i = 0; i < 6; i++) {
      const k = pickKind(table, night, this.rng);
      if (this._kindOk(k)) return k;
    }
    return null;
  },
  /** 구역 표에서 쓸 수 있는 종류 모두(체력이 큰 순). 역할이 섞인 무리용. */
  _kindsFor(x, z) {
    _kinds.length = 0;
    const zn = this._zoneAt(x, z);
    if (zn) for (const t of zoneTable(zn, isOpen(this.game))) if (this._kindOk(t[0]) && !_kinds.includes(t[0])) _kinds.push(t[0]);
    // 자유 탐험 표에 부를 수 있는 종류가 하나뿐이면(순례자 구역) 원래 표의 가벼운 종류를 더한다: 절정 무리가 무거운 적으로만 차지 않게
    if (zn?.open && _kinds.length === 1) for (const t of zn.table) if (this._kindOk(t[0]) && !_kinds.includes(t[0])) _kinds.push(t[0]);
    _kinds.sort((a, b) => ENEMIES[b].hp - ENEMIES[a].hp);
    return _kinds;
  },

  /** i번째(전체 n) 증원이 설 자리를 찾아 _spot에 쓴다. 못 찾으면 false. */
  _findSpot(base, i, n, p, near = DIRECTOR.spawnNear, far = DIRECTOR.spawnFar) {
    const C = DIRECTOR, S = this.placeStats;
    for (let tries = 0; tries < C.placeTries; tries++) {
      const a = base + (i - (n - 1) / 2) * 0.35 + (this.rng() - 0.5) * 0.3 + (tries % 2 ? -1 : 1) * Math.ceil(tries / 2) * 0.45;
      const r = near + this.rng() * (far - near);
      const x = p.pos.x + Math.sin(a) * r, z = p.pos.z + Math.cos(a) * r;
      const why = this.spotFail(x, z, p.pos.x, p.pos.y, p.pos.z);
      S.tried++;
      if (why) { S[why]++; continue; }
      S.ok++;
      _spot.x = x; _spot.z = z; _spot.a = a;
      return true;
    }
    return false;
  },
  _baseAngle(why, caller, p) {
    // 방향: 호출은 부른 적 쪽, 증원은 등 뒤(보이지 않는 쪽), 매복은 진행 방향 앞쪽 좌우
    if (caller) return Math.atan2(caller.pos.x - p.pos.x, caller.pos.z - p.pos.z);
    if (why === 'ambush') return p.yaw + (this.rng() < 0.5 ? 1 : -1) * (0.4 + this.rng() * 0.8);
    return (this.game.rig?.viewYaw?.() ?? p.yaw) + Math.PI + (this.rng() - 0.5) * 1.2;
  },
  _spawnAt(kind, why, packId, extra) {
    const g = this.game, E = g.sys.enemies;
    const o = { aggro: true, emerge: true, noBurrow: true, silent: true, source: 'director', packId, yaw: _spot.a + Math.PI };
    if (extra) Object.assign(o, extra);
    const e = E.spawn(kind, _spot.x, _spot.z, o);
    if (e) this._track(e, why, g.player);
    return e;
  },
  _announce(why, made, cx, cz, kind, elite) {
    const g = this.game;
    _pos.x = cx / made; _pos.z = cz / made; _pos.y = terrainHeight(_pos.x, _pos.z);
    const pos = { x: _pos.x, y: _pos.y, z: _pos.z };
    if (why === 'ambush') this.lastAmbushAt = g.time ?? 0;
    if (why === 'ambush') g.events?.emit('director:ambush', { pos, n: made, kind });
    else g.events?.emit('director:reinforce', { pos, n: made, kind, why, elite: !!elite });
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
    const base = this._baseAngle(why, caller, p);
    let made = 0, cx = 0, cz = 0;
    for (let i = 0; i < n; i++) {
      if (!this._findSpot(base, i, n, p)) continue;
      if (this._spawnAt(kind, why, caller?.packId ?? 'dir' + c.cycle, null)) { made++; cx += _spot.x; cz += _spot.z; }
    }
    if (!made) return 0;
    c.spent(why, made);
    this._announce(why, made, cx, cz, kind, false);
    return made;
  },

  /** 절정의 내용. w: {elite, n}. 정예 하나(접사 1개), 또는 서로 다른 종류·역할이 섞인 무리(앞에 서는 하나 + 견제 하나 + …). */
  _sendPeak(w) {
    const g = this.game, p = g.player, c = this.core;
    const kinds = this._kindsFor(p.pos.x, p.pos.z);
    if (!kinds.length) { c.peakWave = false; return 0; }
    const base = this._baseAngle('peak', null, p), packId = 'peak' + c.stats.peaks;
    let made = 0, cx = 0, cz = 0, first = null;
    if (w.elite) {
      const kind = kinds[Math.min(kinds.length - 1, Math.floor(this.rng() * Math.min(2, kinds.length)))]; // 표에서 무거운 쪽 둘 가운데 하나
      const afx = rollAffixes(ENEMIES[kind], 1, this.rng, w.n < 2);
      if (this._findSpot(base, 0, w.n, p, DIRECTOR.peakNear, DIRECTOR.peakFar) && this._spawnAt(kind, 'peak', packId, afx.length ? { affixes: afx, leader: true } : { elite: true, leader: true })) { made = 1; cx = _spot.x; cz = _spot.z; first = kind; }
      if (made && w.n > 1 && this._findSpot(base, 1, w.n, p, DIRECTOR.peakNear, DIRECTOR.peakFar) && this._spawnAt(kind, 'peak', packId, { affixes: false })) { made++; cx += _spot.x; cz += _spot.z; }
    } else {
      for (let i = 0; i < w.n; i++) {
        // 0: 표에서 가장 무거운 종류(정면), 1: 가장 가벼운 종류(견제 역할), 2+: 가운데
        const kind = i === 0 ? kinds[0] : i === 1 ? kinds[kinds.length - 1] : kinds[Math.min(kinds.length - 1, 1)];
        if (!this._findSpot(base, i, w.n, p, DIRECTOR.peakNear, DIRECTOR.peakFar)) continue;
        if (this._spawnAt(kind, 'peak', packId, i === 1 ? { skirmish: true } : null)) { made++; cx += _spot.x; cz += _spot.z; first = first || kind; }
      }
    }
    if (!made) return 0; // 자리가 없으면 peakWaveWait 안에서 다음 프레임에 다시 찾는다
    c.spent('peak', made);
    this._announce('peak', made, cx, cz, first, w.elite);
    return made;
  },

  // ---------------------------------------------------------------- 저장(최근 사망의 여운만)
  onNewGame(state) { this.core.reset(); this.lastAmbushAt = -Infinity; for (const s of this._sent) s.e = null; if (state) state.director = { deathHeat: 0 }; },
  onLoad(state) { this.core.reset(); this.lastAmbushAt = -Infinity; for (const s of this._sent) s.e = null; this.core.deathHeat = clamp(+state?.director?.deathHeat || 0, 0, 1); },
  onSave(state) { if (state) state.director = { deathHeat: Math.round(this.core.deathHeat * 100) / 100 }; },
};
