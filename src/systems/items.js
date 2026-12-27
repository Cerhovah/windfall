// items (A5): 무기(소지·주무기·교체 X·강화 +1~+5(자유 탐험 +8)·정산 변종), 방어구(머리·몸·등불), 부적(2→4칸), 소모품(소금물 병·조각,
// 회복 앰플, 등불 기름, 소금 한 줌, 불씨 단지, 잔향 조각, 진액 덩이), 퀵아이템(V 사용, 1~4 선택), 무게, AP(GDD 8.8), 방어,
// 원주민·마름 상점 결제. GDD 11, 21. 계약(ARCHITECTURE §5): currentWeaponId, weaponAP, swapWeapon, giveWeapon, consumeFlask,
// refill, useQuick, equipArmor, upgrade, charms, defense.
// 같은 파일에 A5 공용 파티클 풀(SparkPool, 드로콜 1)을 둔다. contracts / maleumSkills가 import해서 쓴다.
import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER } from '../data/weapons.js';
import {
  weaponAPCalc, reqMet as reqMetCalc, UPGRADE_COSTS, UPGRADE_MAX, OPEN_UPGRADE_EXTRA, OPEN_UPGRADE_MAX, OPEN_UPGRADE_TIER, weightTierOf, ARMOR, armorPieceWeight, LAMPS, CHARMS, CHARM_SLOTS_MAX, CHARM_SLOTS_BASE,
  charmSlotsForChapter, MALEUM_CHARM_SUGAR_SEC, CONSUMABLES, FLASK_BASE, FLASK_MAX, FLASK_SHARDS_PER, OIL_MAX, QUICK_DEFAULT, QUICK_POOL,
  FOODS, MATERIALS, MALEUM_SHOP, MALEUM_SHOP_CAP, NATIVE_SHOP, nativePrice, GATHER_TYPES, ITEMS, CHARM_SETS, RECIPES, charmLine,
  charmDef, charmName, charmRankOf, charmRankable, shardProgress, CHARM_RANK_MAX, SHARD_NEED, SITUATION,
} from '../data/items.js';
import { sysSay, sysLine, sfx } from './stats.js';
import { NATIVE_SKILLS } from '../data/maleum.js';
import { josa } from '../data/npcs.js';
import { isOpen, chapterEq } from './progress.js';
import { plain, OPEN_SHARD_XP } from '../data/strings.js';

// ------------------------------------------------------------------ 자유 탐험(state.mode 'open')의 규칙
/** 부적 칸: 레벨 6에서 3칸, 레벨 12에서 4칸(이야기 모드는 화 번호와 보상 플래그). */
export function charmSlotsForLevel(L) { return L >= 12 ? 4 : L >= 6 ? 3 : 2; }
/** 강화 비용: 은화 하나로 낸다. 진액(경험치) 비용 ÷ 5 를 은화에 더하고, 신뢰 조건은 없다. +1~+5 = 은화 30 / 60 / 140 / 200 / 320. */
export const OPEN_UPGRADE_COIN_DIV = 5;
export function openUpgradeCost(c) { return { lv: c.lv, mats: c.mats || {}, salt: (c.salt || 0) + Math.round((c.essence || 0) / OPEN_UPGRADE_COIN_DIV), essence: 0 }; }
/** 마을 상점에 단계(progress.tier)마다 더 들어오는 물건. 값은 은화. */
export const OPEN_SHOP_EXTRA = [
  { key: 'ow_tonic', kind: 'consumable', id: 'tonic', salt: 20, tier: 1 },
  { key: 'ow_flaskShard', kind: 'consumable', id: 'flaskShard', salt: 90, tier: 1 },
  { key: 'ow_whetstone', kind: 'consumable', id: 'whetstone', salt: 25, tier: 2 },
  { key: 'ow_ampoule', kind: 'consumable', id: 'ampoule', salt: 40, tier: 3 },
  { key: 'ow_keeper', kind: 'lamp', id: 'keeper', salt: 160, tier: 4 },
  // 빈울: 시작 지역에서 은화를 쓸 곳. 낫은 해안 옛터에서도 나오지만 이미 가졌으면 그 자리에서 은화 60을 준다(미리 사도 손해가 아니다).
  { key: 'ow_sickle', kind: 'weapon', id: 'sickle', salt: 70, tier: 1, village: 'binul' },
  { key: 'ow_ice', kind: 'mat', id: 'iceShard', salt: 15, tier: 1, village: 'binul' },
  { key: 'ow_wick', kind: 'charm', id: 'lamp_wick', salt: 45, tier: 1, village: 'binul' },
  { key: 'ow_seal', kind: 'charm', id: 'white_seal', salt: 70, tier: 1, village: 'binul' },
  { key: 'ow_ripener', kind: 'charm', id: 'ripener', salt: 90, tier: 1, village: 'binul' },
  { key: 'ow_receipt', kind: 'charm', id: 'receipt', salt: 90, tier: 1, village: 'binul' },
  // 빙막: 추운 고원에서 등불 기름을 아끼는 망토
  { key: 'ow_firekeeper', kind: 'armor', id: 'firekeeper', salt: 100, tier: 1, village: 'bingmak' },
];
/** 부적 조각(빈울): 가진 부적의 조각을 등급에 따라 은화로 산다. 한 번 쉴 때마다 합쳐서 perRest개까지. */
export const SHARD_SHOP = { village: 'binul', perRest: 3, price: { rare: 60, epic: 120, legend: 200 } };
/** 빈울의 간이 대장간은 +2까지만 손본다(그 위는 쇠울음·이끼사원·빙막). */
export const BASIC_SMITH_CAP = 2;

const _v = new THREE.Vector3(), _c = new THREE.Color();
/** 세이브에 남기는 버프 시간(초). 불러오면 이어진다. */
const SAVED_PROCS = ['whetT', 'tonicT', 'tonicRate', 'flaskT', 'parryT', 'dodgeT', 'rushT', 'wardT', 'wardUp', 'podUsed', 'badgeCd', 'hitN'];

// ------------------------------------------------------------------ 파티클 풀 (A5 공용, Points 1개)
export class SparkPool {
  constructor(scene, N = 448) {
    this.N = N;
    this.pos = new Float32Array(N * 3); this.col = new Float32Array(N * 3);
    this.alpha = new Float32Array(N); this.size = new Float32Array(N);
    this.vel = new Float32Array(N * 3); this.life = new Float32Array(N); this.max = new Float32Array(N);
    this.grav = new Float32Array(N); this.drag = new Float32Array(N); this.s0 = new Float32Array(N);
    this.cursor = 0; this.alive = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      vertexShader: `attribute vec3 color; attribute float aAlpha; attribute float aSize; varying vec3 vC; varying float vA;
        void main(){ vC = color; vA = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * (300.0 / max(0.2, -mv.z)); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec3 vC; varying float vA;
        void main(){ vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0 || vA <= 0.0) discard;
        gl_FragColor = vec4(vC, vA * (1.0 - r)); }`,
    });
    this.points = new THREE.Points(g, m);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    this.points.visible = false;
    scene.add(this.points);
  }
  /** color: THREE.Color. opts: { speed, up, life, size, grav, drag, spread, dx,dy,dz (방향), alpha } */
  emit(x, y, z, n, color, opts = {}) {
    const sp = opts.speed ?? 2, up = opts.up ?? 1, life = opts.life ?? 0.6, size = opts.size ?? 0.18, grav = opts.grav ?? -4, drag = opts.drag ?? 1.5;
    const spread = opts.spread ?? 0.15, dx = opts.dx ?? 0, dy = opts.dy ?? 0, dz = opts.dz ?? 0, a = opts.alpha ?? 0.9;
    for (let k = 0; k < n; k++) {
      const i = this.cursor; this.cursor = (this.cursor + 1) % this.N;
      const i3 = i * 3;
      this.pos[i3] = x + (Math.random() - 0.5) * spread; this.pos[i3 + 1] = y + (Math.random() - 0.5) * spread; this.pos[i3 + 2] = z + (Math.random() - 0.5) * spread;
      const th = Math.random() * Math.PI * 2, ph = Math.random();
      this.vel[i3] = Math.cos(th) * sp * ph + dx; this.vel[i3 + 1] = up * (0.4 + Math.random()) + dy; this.vel[i3 + 2] = Math.sin(th) * sp * ph + dz;
      this.col[i3] = color.r; this.col[i3 + 1] = color.g; this.col[i3 + 2] = color.b;
      const l = life * (0.6 + Math.random() * 0.8);
      this.life[i] = l; this.max[i] = l; this.grav[i] = grav; this.drag[i] = drag;
      this.s0[i] = size * (0.7 + Math.random() * 0.6); this.alpha[i] = a; this.size[i] = this.s0[i];
    }
    this.points.visible = true;
  }
  update(dt) {
    if (!this.points.visible) return;
    let alive = 0;
    const N = this.N;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) this.alpha[i] = 0; continue; }
      this.life[i] -= dt;
      const i3 = i * 3, k = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= k; this.vel[i3 + 2] *= k; this.vel[i3 + 1] = this.vel[i3 + 1] * k + this.grav[i] * dt;
      this.pos[i3] += this.vel[i3] * dt; this.pos[i3 + 1] += this.vel[i3 + 1] * dt; this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      const t = Math.max(0, this.life[i] / this.max[i]);
      this.alpha[i] = t * 0.9; this.size[i] = this.s0[i] * (0.5 + 0.5 * t);
      alive++;
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = true; a.color.needsUpdate = true; a.aAlpha.needsUpdate = true; a.aSize.needsUpdate = true;
    if (!alive) this.points.visible = false;
  }
}
export const COLORS = {
  ember: new THREE.Color('#ff7a2a'), emberDim: new THREE.Color('#b8501c'), ash: new THREE.Color('#6b625a'),
  salt: new THREE.Color('#e9e4d8'), sap: new THREE.Color('#1a1410'), maleum: new THREE.Color('#cfe3ff'),
  violet: new THREE.Color('#8a5cff'), bone: new THREE.Color('#d9d4cc'), blood: new THREE.Color('#5a1a16'), amber: new THREE.Color('#c98a2e'),
};
export const fx = { pool: null, emit(...a) { this.pool?.emit(...a); } };

// ------------------------------------------------------------------ 시스템
export const itemsSystem = {
  name: 'items',
  game: null,
  _fx: {},
  _fxDirty: true,
  _sugarT: 0,
  _zones: [],
  _checkT: 0,
  _eq: new Set(),      // 착용 중인 부적 id
  _sets: [],           // 발동한 세트
  /**
   * 조건부 부적·소모품 상태(전부 숫자). combo: combat:combo가 알려 준 연속 타격 수(단일 출처).
   * 남은 초: parryT·dodgeT·flaskT·whetT·tonicT·burrowT(등 뒤 판정)·staHoldT(기력 유지)·rushT(지휘 호각)·sipT(포자주머니)·immuneT·dashT·badgeCd
   * wardT(보호막이 설 때까지)·wardUp·wardPend, podUsed(씨방 사용함), sproutRefund, calmT(싸움이 멎은 뒤 초)
   */
  _p: { hitN: 0, combo: 0, parryT: 0, dodgeT: 0, flaskT: 0, whetT: 0, tonicT: 0, tonicRate: 0, burrowT: 0, staHoldT: 0, staHold: 0, rushT: 0, sipT: 0,
    immuneT: 0, dashT: 0, badgeCd: 0, wardT: 0, wardUp: 0, wardPend: 0, wardInit: 0, podUsed: 0, sproutRefund: 0, calmT: 0 },
  _scope: { tag: null, bell: null },   // 다음 '공격 한 번'에 묶이는 버프(이름표·방울): 그 공격 객체가 끝날 때까지 유지
  _dashHit: new Set(),
  _thornDst: null,
  _hud: { weapon: null, alt: null, flask: 0, flaskMax: 0, shards: 0, oil: 0, quick: [], quickIdx: 0, quickId: null, quickCount: 0, quickName: '' },

  init(game) {
    this.game = game;
    fx.pool = new SparkPool(game.scene);
    const ev = game.events;
    ev.on('rest', (p) => this.refill(p?.kind || 'lamp'));
    // 마무리 일격 처치의 병 조각 10%는 enemies가 items.addFlaskShard(1)로 직접 준다. enemies가 없을 때만 여기서 굴린다.
    ev.on('combat:execute', () => {
      if (game.sys.enemies) return;
      if (Math.random() < 0.10) this.addFlaskShard(1);
    });
    ev.on('collect:gather', (p) => this._onGather(p));
    this._bindCharms(ev);
  },

  onNewGame(state) { this._ensure(state); this._fxDirty = true; this._resetProcs(); },
  onLoad(state) {
    this._ensure(state); this._fxDirty = true; this._resetProcs();
    // 걸려 있던 버프(숫돌·약초 등)의 남은 시간을 되살린다. 소모품은 이미 줄어 있으므로 시간도 이어져야 한다.
    const T = state.items.timers, P = this._p;
    if (T && typeof T === 'object') for (const k of SAVED_PROCS) if (typeof T[k] === 'number' && Number.isFinite(T[k]) && T[k] > 0) P[k] = T[k];
  },
  onSave(state) {
    if (!state?.items) return;
    const P = this._p, T = {};
    for (const k of SAVED_PROCS) if (P[k] > 0) T[k] = +P[k].toFixed(2);
    state.items.timers = T;
  },
  _resetProcs(keep = null) {
    const P = this._p;
    for (const k in P) if (!(keep && keep.includes(k))) P[k] = 0;
    this._scope.tag = null; this._scope.bell = null; this._dashHit.clear(); this._thornDst = null;
    this._fxDirty = true;
  },

  // ---------------------------------------------------------------- 조건부 부적 엔진 (docs/FUN_REWARDS.md §2)
  // 정적 효과는 fxSum → stats.derived. 조건부 효과는 여기서 combat:modify(피해 배율)와 전투 이벤트로 처리한다.
  has(id) { this.fxSum(); return this._eq.has(id); },
  hasSet(id) { this.fxSum(); return this._sets.some((s) => s.id === id); },
  activeSets() { this.fxSum(); return this._sets; },
  /** 부적 단계(1~3). 조각 수로 정해진다. 단계가 없는 부적은 1. */
  charmRank(id) { return charmRankable(id) ? charmRankOf(this.game?.state?.gear?.shards?.[id]) : 1; },
  _c(id) { return charmDef(id, this.charmRank(id)); },
  /** 부적·숫돌 효과가 이어지는 시간. 자유 탐험에서는 의지가 늘린다(derived.procDurMul, 이야기 모드는 늘 1). */
  _dur(sec) { return sec * (this.game?.sys?.stats?.derived?.procDurMul ?? 1); },
  _r3(id) { return this._eq.has(id) && this.charmRank(id) >= 3; },
  /** 지금의 연속 타격 수. combat:combo {count}가 유일한 출처다(HUD 숫자와 같다). */
  combo() { return this._p.combo | 0; },
  _bindCharms(ev) {
    const g = this.game, P = this._p;
    ev.on('combat:modify', (ctx) => this._charmModify(ctx));
    ev.on('combat:combo', (p) => { P.combo = Math.max(0, p?.count | 0); });
    ev.on('combat:hit', (p) => this._charmHit(p));
    ev.on('player:hurt', (p) => this._charmHurt(p));
    ev.on('combat:parry', () => {
      this.fxSum();
      if (this._eq.has('shell_tag')) P.parryT = this._dur(CHARMS.shell_tag.dur);
      if (this._eq.has('second_band')) this._stamina(this._c('second_band').stamina);
    });
    ev.on('combat:perfectparry', () => {
      this.fxSum();
      const pl = g.player;
      if (!pl) return;
      if (this._eq.has('shell_tag')) P.parryT = this._dur(CHARMS.shell_tag.dur);
      if (this._r3('shell_tag')) this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 3.5, { dmg: this.weaponAP() * 0.4, poise: 30, push: 5, color: COLORS.bone });
      if (this._r3('second_band')) { this._stamina(999); if (typeof pl.skillCd === 'number') pl.skillCd = 0; }
    });
    const dodged = () => { if (this.has('pilgrim_bell')) P.dodgeT = this._dur(CHARMS.pilgrim_bell.dur); };
    ev.on('combat:justdodge', () => {
      dodged();
      const pl = g.player;
      if (!pl) return;
      if (this._r3('pilgrim_bell')) { this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 4, { stun: 1.5, color: COLORS.bone }); sfx(g, 'chime', { volume: 0.6, pitch: 1.3 }); }
      if (this._r3('mole_claw')) P.burrowT = this._dur(3);
    });
    ev.on('player:evade', dodged);
    ev.on('player:dodge', (p) => {
      const pl = g.player;
      if (!pl) return;
      this.fxSum();
      if (p?.back && this._eq.has('back_step')) {
        this._stamina(this._c('back_step').stamina);
        if (this._r3('back_step')) this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 3, { stun: 1, color: COLORS.ash });
      }
      if (this._r3('wolf_fang') && this.combo() >= CHARMS.wolf_fang.n) { P.dashT = 0.5; this._dashHit.clear(); }
      if (this._r3('scale_beam') && typeof pl.stamina === 'number') { P.staHoldT = 1; P.staHold = pl.stamina; }
    });
    ev.on('player:flask', () => {
      const pl = g.player;
      this.fxSum();
      if (this._eq.has('root_sprout')) { P.flaskT = this._dur(this._c('root_sprout').dur); P.sproutRefund = 0; }
      if (this._eq.has('spore_sac')) {
        P.sipT = this._dur(CHARMS.spore_sac.dur);
        if (pl && this._r3('spore_sac')) this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 3, { stun: 1, color: COLORS.salt });
      }
    });
    ev.on('player:block', (p) => {
      const at = p?.hit?.attacker;
      if (!at || !this._r3('crab_plate')) return;
      g.sys.enemies?.applyHit?.(at, { dmg: this.weaponAP() * 0.5, poiseDmg: 8, kind: 'charm', source: 'charm', attacker: g.player, bossReduced: false });
      if (at.pos) fx.emit(at.pos.x, at.pos.y + 1.1, at.pos.z, 8, COLORS.bone, { speed: 1.6, up: 0.8, life: 0.4, size: 0.09, grav: -3 });
    });
    ev.on('enemy:broken', () => { if (this._r3('scale_weight')) this._stamina(30); });
    ev.on('player:land', (p) => {
      const pl = g.player;
      if (!pl || p?.type !== 'hard' || !this.has('root_knot')) return;
      this._burst(pl.pos.x, pl.pos.y, pl.pos.z, this._c('root_knot').radius, { dmg: this.weaponAP() * 0.3, poise: 20, stun: 1.5, color: COLORS.ash });
      g.rig?.shake?.(0.12, 0.25);
      if (this._r3('root_knot')) P.burrowT = this._dur(3);
    });
    ev.on('combat:kill', (p) => this._charmKill(p));
    // 죽으면 조건부 상태는 지운다. 이미 쓴 숫돌의 남은 시간은 남긴다(되살아난 뒤에도 이어진다).
    ev.on('player:death', () => this._resetProcs(['whetT']));
  },
  _stamina(n) { const pl = this.game.player; if (pl && typeof pl.stamina === 'number' && n > 0) pl.stamina = Math.min(pl.staminaMax ?? this.game.sys.stats?.derived?.staminaMax ?? 100, pl.stamina + n); },
  /** 부적이 내는 범위 효과: (x,y,z) 반경 r 안의 적에게 피해·자세 흔들기·멈칫. 닿은 수를 돌려준다. */
  _burst(x, y, z, r, o = {}) {
    const g = this.game, E = g.sys.enemies;
    fx.emit(x, y + 0.6, z, 16, o.color || COLORS.bone, { speed: 2 + r * 0.6, up: 0.6, life: 0.45, size: 0.11, grav: -2 });
    if (!E?.nearby) return 0;
    let list = [];
    try { list = E.nearby(_v.set(x, y, z), r) || []; } catch (_) { list = []; }
    let n = 0;
    for (const e of list) {
      if (!e || e.alive === false || e === o.except || !e.pos) continue;
      const dir = new THREE.Vector3(e.pos.x - x, 0, e.pos.z - z);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1); else dir.normalize();
      if (o.dmg > 0 || o.poise > 0) E.applyHit?.(e, { dmg: o.dmg || 0, poiseDmg: o.poise || 0, kind: 'charm', source: 'charm', dir, attacker: g.player, bossReduced: false });
      if (o.push > 0 && e.vel && !e.isBoss && e.alive !== false) { e.vel.x += dir.x * o.push; e.vel.z += dir.z * o.push; }
      if (o.stun > 0 && !e.isBoss && e.alive !== false) { try { E.stun?.(e, o.stun); } catch (_) { /* 보스·부위는 멈추지 않는다 */ } }
      n++;
    }
    return n;
  },
  /** combat:modify {src,dst,kind,back,mul,poiseMul,incoming}. 플레이어 공격의 피해·붕괴 배율과 받는 피해 배율. */
  _charmModify(ctx) {
    if (!ctx || !this.game?.state?.gear) return;
    this.fxSum();
    const E = this._eq, P = this._p, pl = this.game.player;
    if (ctx.incoming) {
      let k = 1;
      if (E.has('minkyu_rank')) { k *= CHARMS.minkyu_rank.takenMul; if (this.charmRank('minkyu_rank') >= 3 && pl && pl.hp >= pl.hpMax - 0.5) k *= 0.5; }
      if (P.sipT > 0 && E.has('spore_sac')) k *= this._c('spore_sac').takenMul;
      if (P.immuneT > 0) k = 0;
      else if (P.wardUp && E.has('ward_shard')) { k = 0; P.wardPend = 0.25; } // 실제로 맞았을 때(player:hurt) 깨진다. 튕겨내거나 피하면 그대로 남는다.
      if (k !== 1) ctx.mul = (ctx.mul ?? 1) * k;
      return;
    }
    // 조건부 피해 부적끼리는 더한다(add). 숫돌과 벌점(가시의 나머지 타격, 뿔의 약공격)만 곱한다(m).
    let add = 0, m = 1;
    if (P.whetT > 0) m *= CONSUMABLES.whetstone.mul;
    const exec = ctx.kind === 'execute';
    const atk = pl?.attack || null, S = this._scope;
    if (E.has('husk_thorn') && !exec) {
      const C = this._c('husk_thorn');
      P.hitN++;
      if (P.hitN % C.n === 0) { add += C.mul - 1; if (this.charmRank('husk_thorn') >= 3) this._thornDst = ctx.dst || null; } else m *= C.offMul;
    }
    // 이름표·방울: '다음 공격 한 번' 전체에 붙는다(여러 번 치는 기술은 마지막 타격까지). 공격 객체가 바뀌면 끝난다.
    if (P.parryT > 0 && E.has('shell_tag')) { P.parryT = 0; S.tag = atk || 1; }
    if (S.tag) { if (S.tag === 1 || S.tag === atk) add += this._c('shell_tag').mul - 1; if (S.tag !== atk) S.tag = null; }
    if (P.dodgeT > 0 && E.has('pilgrim_bell')) { P.dodgeT = 0; S.bell = atk || 1; }
    if (S.bell) { if (S.bell === 1 || S.bell === atk) add += this._c('pilgrim_bell').mul - 1; if (S.bell !== atk) S.bell = null; }
    if (E.has('deer_antler')) { if (ctx.kind === 'heavy') add += this._c('deer_antler').mul - 1; else if (ctx.kind === 'light') m *= CHARMS.deer_antler.lightMul; }
    let back = !!ctx.back;
    if (!back && P.burrowT > 0 && !exec) { back = true; P.burrowT = 0; m *= SITUATION.back; } // 3단계 발톱·매듭: 어디서 치든 등 뒤 타격(기본 ×1.5 포함)
    if (back) {
      if (E.has('mole_claw')) add += this._c('mole_claw').mul - 1;
      for (const s of this._sets) if (s.proc === 'set_back') add += s.mul - 1;
    }
    if (E.has('wolf_fang') && this.combo() >= CHARMS.wolf_fang.n) add += this._c('wolf_fang').mul - 1;
    if (pl && pl.hpMax > 0) {
      if (E.has('hunter_badge')) { const C = this._c('hunter_badge'); if (pl.hp < pl.hpMax * C.hp) add += C.mul - 1; }
      if (E.has('minkyu_rank') && pl.hp >= pl.hpMax - 0.5) add += this._c('minkyu_rank').mul - 1;
    }
    if (E.has('root_sprout') && P.flaskT > 0) add += CHARMS.root_sprout.mul - 1;
    m *= 1 + add;
    if (m !== 1) ctx.mul = (ctx.mul ?? 1) * m;
    if (E.has('scale_weight')) ctx.poiseMul = (ctx.poiseMul ?? 1) * this._c('scale_weight').poiseMul;
  },
  /** combat:hit: 플레이어 타격이 들어간 뒤(가시 튀기기, 뿔 휘청임, 싸움 시계). */
  _charmHit(p) {
    const g = this.game, pl = g.player, P = this._p;
    if (!p || !pl) return;
    if (p.src === pl || p.dst === pl) P.calmT = 8;
    if (p.src !== pl || p.dst === pl || !p.dst) return;
    const e = p.dst;
    if (this._thornDst && this._thornDst === e) {
      this._thornDst = null;
      if (e.pos && p.dmg > 0) this._burst(e.pos.x, e.pos.y, e.pos.z, 3, { dmg: p.dmg * 0.5, except: e, color: COLORS.amber });
    }
    if (p.charged && !p.killed && this._r3('deer_antler') && !e.isBoss) { try { g.sys.enemies?.stun?.(e, 1.2); } catch (_) { /* 멈추지 않는 대상 */ } }
  },
  /** player:hurt {dmg, src, blocked, hp}: 보호막, 씨방(죽을 피해 한 번 버티기). walker는 사망 판정 전에 이 이벤트를 낸다. */
  _charmHurt(p) {
    const g = this.game, pl = g.player, P = this._p;
    if (!p || !pl) return;
    this.fxSum();
    const E = this._eq;
    if (P.wardPend > 0 && !p.blocked) {
      // 보호막이 한 대를 삼켰다
      P.wardPend = 0; P.wardUp = 0; P.wardT = this._c('ward_shard').cd;
      if (typeof pl.stamina === 'number') pl.stamina = Math.max(0, pl.stamina - CHARMS.ward_shard.loss);
      sfx(g, 'shieldHit', { volume: 0.7 });
      if (this.charmRank('ward_shard') >= 3) this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 2.5, { stun: 0.9, dmg: this.weaponAP() * 0.3, color: COLORS.maleum });
      else fx.emit(pl.pos.x, pl.pos.y + 1.1, pl.pos.z, 14, COLORS.maleum, { speed: 2.2, up: 0.8, life: 0.4, size: 0.1, grav: -2 });
      g.events.emit('charm:proc', { id: 'ward_shard' });
    } else if (p.dmg > 0) {
      P.calmT = 8;
      if (E.has('ward_shard')) { P.wardUp = 0; P.wardT = this._c('ward_shard').cd; }
    }
    if (pl.hp <= 0 && E.has('volatile_pod') && !P.podUsed && p.src?.kind !== 'fall') {
      const C = this._c('volatile_pod');
      P.podUsed = 1;
      pl.hp = Math.max(1, Math.round((pl.hpMax || 100) * (C.revive || 0)));
      this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 3.5, { dmg: this.weaponAP() * 0.8, poise: 30, push: 6, stun: 1, color: COLORS.ember });
      sfx(g, 'fireCrackle', { volume: 0.9 });
      g.rig?.shake?.(0.14, 0.3);
      if (this.charmRank('volatile_pod') >= 3) { P.immuneT = 3; if (typeof pl.iframe === 'number') pl.iframe = Math.max(pl.iframe, 0.6); }
      g.sys.hud?.cue?.('터지는 씨방이 대신 터졌다', { tone: 'warn' });
      g.events.emit('charm:proc', { id: 'volatile_pod' });
    }
  },
  /** combat:kill {src,dst,kind,execute}: 처치 시 회복·자원 계열 */
  _charmKill(p) {
    const g = this.game, pl = g.player;
    if (!pl || pl.state === 'dead' || !g?.state?.gear) return;
    this.fxSum();
    const E = this._eq, P = this._p, I = g.state.items, at = p?.dst?.pos || null;
    let sta = 0, heal = 0;
    if (E.has('unripe_pit')) { sta += this._c('unripe_pit').stamina; }
    for (const s of this._sets) if (s.proc === 'set_kill_stamina') sta += s.stamina;
    if (E.has('seed_husk')) heal += this._c('seed_husk').heal;
    if (E.has('reaper_hook') && p?.execute) heal += this._c('reaper_hook').heal;
    if (sta > 0) this._stamina(sta);
    if (heal > 0) pl.heal?.(pl.hpMax * heal);
    if (sta > 0 || heal > 0) fx.emit(pl.pos.x, pl.pos.y + 1.1, pl.pos.z, 8, heal > 0 ? COLORS.amber : COLORS.salt, { speed: 0.9, up: 1.3, life: 0.5, size: 0.1, grav: 1 });
    if (this._r3('unripe_pit') && typeof pl.stamina === 'number') { P.staHoldT = 2; P.staHold = pl.stamina; }
    if (at && this._r3('seed_husk')) this._burst(at.x, at.y, at.z, 2.5, { dmg: this.weaponAP() * 0.5, except: p.dst, color: COLORS.amber });
    if (at && p?.execute && this._r3('reaper_hook')) this._burst(at.x, at.y, at.z, 3.5, { dmg: this.weaponAP() * 1.5, poise: 20, except: p.dst, color: COLORS.violet });
    if (E.has('command_whistle')) {
      if (!(P.rushT > 0)) this._fxDirty = true;
      P.rushT = this._dur(CHARMS.command_whistle.dur);
      if (at && this._r3('command_whistle')) this._burst(pl.pos.x, pl.pos.y, pl.pos.z, 6, { stun: 0.8, except: p.dst, color: COLORS.bone });
    }
    const refill = (id) => { if (I.flask < I.flaskMax) { I.flask++; g.events.emit('item:flask', { left: I.flask, max: I.flaskMax }); g.events.emit('charm:proc', { id }); sfx(g, 'flask', { volume: 0.4, pitch: 1.5 }); return true; } return false; };
    if (this._r3('hunter_badge') && P.badgeCd <= 0 && pl.hp < pl.hpMax * 0.3 && refill('hunter_badge')) P.badgeCd = 60;
    if (this._r3('root_sprout') && P.flaskT > 0 && !P.sproutRefund && refill('root_sprout')) P.sproutRefund = 1;
  },
  _tickProcs(dt) {
    const P = this._p, g = this.game, pl = g.player;
    if (P.parryT > 0) P.parryT -= dt;
    if (P.dodgeT > 0) P.dodgeT -= dt;
    if (P.flaskT > 0) P.flaskT -= dt;
    if (P.whetT > 0) P.whetT -= dt;
    if (P.burrowT > 0) P.burrowT -= dt;
    if (P.sipT > 0) P.sipT -= dt;
    if (P.immuneT > 0) P.immuneT -= dt;
    if (P.badgeCd > 0) P.badgeCd -= dt;
    if (P.wardPend > 0) P.wardPend -= dt;
    if (P.calmT > 0) P.calmT -= dt;
    if (P.rushT > 0) { P.rushT -= dt; if (P.rushT <= 0) this._fxDirty = true; }
    if (P.tonicT > 0 && pl && pl.state !== 'dead') {
      const step = Math.min(dt, P.tonicT);
      P.tonicT -= step;
      pl.hp = Math.min(pl.hpMax, pl.hp + P.tonicRate * step);
    }
    if (!pl || pl.state === 'dead') return;
    const E = this._eq;
    // 보호막: 맞지 않고 cd초가 지나면 선다
    if (E.has('ward_shard')) {
      if (!P.wardInit) { P.wardInit = 1; if (!P.wardUp && !(P.wardT > 0)) P.wardT = this._c('ward_shard').cd; } // 막 끼웠을 때는 처음부터 채운다
      if (!P.wardUp) { P.wardT -= dt; if (P.wardT <= 0) { P.wardUp = 1; P.wardT = 0; } }
    } else if (P.wardUp || P.wardT || P.wardInit) { P.wardUp = 0; P.wardT = 0; P.wardInit = 0; }
    // 기력 유지(덜 익은 씨·기운 저울대 3단계): 그 동안 기력이 줄지 않는다
    if (P.staHoldT > 0 && typeof pl.stamina === 'number') { P.staHoldT -= dt; if (pl.stamina < P.staHold) pl.stamina = P.staHold; else P.staHold = pl.stamina; }
    // 늘봄 따개비 3단계: 싸움이 멎으면 천천히 찬다
    if (P.calmT <= 0 && pl.hp < pl.hpMax && this._r3('neulbom_barnacle')) pl.hp = Math.min(pl.hpMax, pl.hp + pl.hpMax * 0.015 * dt);
    // 재눈 송곳니 3단계: 구르는 동안 스친 적을 한 번씩 문다
    if (P.dashT > 0) {
      P.dashT -= dt;
      const En = g.sys.enemies;
      let list = [];
      try { list = En?.nearby?.(pl.pos, 1.6) || []; } catch (_) { list = []; }
      for (const e of list) {
        if (!e || e.alive === false || this._dashHit.has(e)) continue;
        this._dashHit.add(e);
        En.applyHit?.(e, { dmg: this.weaponAP() * 0.8, poiseDmg: 12, kind: 'charm', source: 'charm', attacker: pl, bossReduced: false });
        if (e.pos) fx.emit(e.pos.x, e.pos.y + 1.0, e.pos.z, 10, COLORS.bone, { speed: 1.8, up: 0.9, life: 0.35, size: 0.1, grav: -3 });
        sfx(g, 'hitFlesh', { volume: 0.7, pitch: 1.2 });
      }
    }
  },
  /**
   * HUD·화면용: 지금 걸려 있는 버프 [{id, name, left?, max?, pips?, of?, ready?}]
   * left/max: 남은 초(막대), pips/of: 쌓인 수(점), ready: 조건이 채워져 다음 한 번에 발동한다.
   */
  buffs() {
    const P = this._p, out = [];
    this.fxSum();
    const E = this._eq;
    if (P.whetT > 0) out.push({ id: 'whetstone', name: '숫돌', left: P.whetT, max: this._dur(CONSUMABLES.whetstone.dur) });
    if (P.tonicT > 0) out.push({ id: 'tonic', name: '약초', left: P.tonicT, max: CONSUMABLES.tonic.dur });
    if (P.parryT > 0) out.push({ id: 'shell_tag', name: '이름표', left: P.parryT, max: this._dur(CHARMS.shell_tag.dur), ready: true });
    else if (this._scope.tag) out.push({ id: 'shell_tag', name: '이름표', ready: true });
    if (P.dodgeT > 0) out.push({ id: 'pilgrim_bell', name: '방울', left: P.dodgeT, max: this._dur(CHARMS.pilgrim_bell.dur), ready: true });
    else if (this._scope.bell) out.push({ id: 'pilgrim_bell', name: '방울', ready: true });
    if (P.flaskT > 0) out.push({ id: 'root_sprout', name: '새순', left: P.flaskT, max: this._dur(this._c('root_sprout').dur) });
    if (E.has('husk_thorn')) { const n = CHARMS.husk_thorn.n, k = P.hitN % n; out.push({ id: 'husk_thorn', name: '가시', pips: k, of: n - 1, ready: k === n - 1 }); }
    if (E.has('wolf_fang')) { const n = CHARMS.wolf_fang.n, c = Math.min(n, this.combo()); out.push({ id: 'wolf_fang', name: '송곳니', pips: c, of: n, ready: c >= n }); }
    if (P.burrowT > 0) out.push({ id: 'burrow', name: '등 뒤', left: P.burrowT, max: this._dur(3), ready: true });
    if (P.rushT > 0) out.push({ id: 'command_whistle', name: '호각', left: P.rushT, max: this._dur(CHARMS.command_whistle.dur) });
    if (P.sipT > 0) out.push({ id: 'spore_sac', name: '포자', left: P.sipT, max: this._dur(CHARMS.spore_sac.dur) });
    if (P.staHoldT > 0) out.push({ id: 'stahold', name: '기력 유지', left: P.staHoldT, max: 2 });
    if (P.immuneT > 0) out.push({ id: 'immune', name: '무적', left: P.immuneT, max: 3 });
    if (E.has('ward_shard')) { const cd = this._c('ward_shard').cd; out.push(P.wardUp ? { id: 'ward_shard', name: '보호막', ready: true } : { id: 'ward_shard', name: '보호막', left: cd - Math.max(0, P.wardT), max: cd, charging: true }); }
    if (E.has('volatile_pod')) out.push({ id: 'volatile_pod', name: '씨방', ready: !P.podUsed, spent: !!P.podUsed });
    const pl = this.game.player;
    if (pl && pl.hpMax > 0) {
      if (E.has('hunter_badge') && pl.hp < pl.hpMax * this._c('hunter_badge').hp) out.push({ id: 'hunter_badge', name: '배지', ready: true });
      if (E.has('minkyu_rank') && pl.hp >= pl.hpMax - 0.5) out.push({ id: 'minkyu_rank', name: '완장', ready: true });
    }
    return out;
  },

  _ensure(st) {
    st.gear = st.gear || {};
    const G = st.gear;
    if (!Array.isArray(G.weapons) || !G.weapons.length) G.weapons = [{ id: 'pipe', lv: 0 }];
    G.weapons = G.weapons.filter((w) => w && WEAPONS[w.id]);
    if (!G.weapons.length) G.weapons = [{ id: 'pipe', lv: 0 }];
    if (typeof G.main !== 'number' || !G.weapons[G.main]) G.main = 0;
    if (typeof G.alt !== 'number' || !G.weapons[G.alt] || G.alt === G.main) G.alt = G.weapons.length > 1 ? (G.main === 0 ? 1 : 0) : -1;
    G.armor = { head: 'fall', body: 'fall', lamp: 'old', ...(G.armor || {}) };
    G.owned = G.owned || {};
    G.owned.armor = Array.isArray(G.owned.armor) ? G.owned.armor : ['fall'];
    if (!G.owned.armor.includes('fall')) G.owned.armor.unshift('fall');
    G.owned.lamps = Array.isArray(G.owned.lamps) ? G.owned.lamps : ['old'];
    if (!G.owned.lamps.includes('old')) G.owned.lamps.unshift('old');
    G.owned.charms = Array.isArray(G.owned.charms) ? G.owned.charms : [];
    if (!G.shards || typeof G.shards !== 'object' || Array.isArray(G.shards)) G.shards = {}; // 부적 조각 수(부적 id → 개수)
    if (!Array.isArray(G.charms)) G.charms = [null, null];
    while (G.charms.length < 2) G.charms.push(null);
    if (typeof G.shardBuys !== 'number') G.shardBuys = 0; // 빈울에서 산 부적 조각 수(쉬면 0으로)
    if (!Array.isArray(G.quick) || G.quick.length !== 4) G.quick = QUICK_DEFAULT.slice();
    if (typeof G.quickIdx !== 'number') G.quickIdx = 0;
    st.items = st.items || {};
    const I = st.items;
    const defs = { flask: FLASK_BASE, flaskMax: FLASK_BASE, flaskShards: 0, ampoule: 0, oil: OIL_MAX, oilCan: 0, saltPinch: 0, emberPot: 0, scrap: 0, iceShard: 0, herb: 0, coreStone: 0, essenceLump: 0, essenceLumpBig: 0, echoShard: 0, tonic: 0, whetstone: 0 };
    // 없어진 부적 id(옛 세이브)는 걷어 낸다
    G.owned.charms = G.owned.charms.filter((id) => CHARMS[id]);
    G.charms = G.charms.map((id) => (id && CHARMS[id] ? id : null));
    for (const k in defs) if (typeof I[k] !== 'number') I[k] = defs[k];
    if (!Array.isArray(I.keepsakes)) I.keepsakes = [];
    if (I.food === undefined) I.food = null;
  },

  // ---------------------------------------------------------------- per frame
  update(dt, game) {
    const st = game.state;
    if (!st?.gear) return;
    fx.pool?.update(dt);
    this._updateZones(dt);
    if (game.mode !== 'play') return;
    this._tickProcs(dt);
    // 입력: X 교체, V 퀵아이템, 1~4 선택
    const inp = game.input;
    if (!game.ui.modalOpen && inp.enabled !== false) {
      if (inp.pressed('swap')) this.swapWeapon();
      if (inp.pressed('useItem')) this.useQuick();
      for (let i = 0; i < 4; i++) if (inp.pressed('hotbar' + (i + 1))) this.selectQuick(i);
    }
    // 마름제 장비 당도 누적(서기복 +1/분, 마름 부적 1개당 +1/2분)
    const rate = this._maleumSugarRate();
    if (rate > 0) {
      this._sugarT += dt * rate;
      if (this._sugarT >= 1) { const n = Math.floor(this._sugarT); this._sugarT -= n; game.sys.stats?.addSugar?.(n, 'gear'); }
    }
    this._checkT -= dt;
    if (this._checkT <= 0) {
      this._checkT = 2;
      // 화 기준 최소 칸 + 보상 플래그(M12 'charm.slot4' 등)가 주는 칸 중 큰 쪽
      const fl = st.flags || {};
      const byFlag = fl['charm.slot4'] ? 4 : fl['charm.slot3'] ? 3 : CHARM_SLOTS_BASE;
      const want = Math.min(CHARM_SLOTS_MAX, Math.max(isOpen(game) ? charmSlotsForLevel(st.ripen || 1) : charmSlotsForChapter(st.chapter || 1), byFlag));
      while (st.gear.charms.length < want) { st.gear.charms.push(null); game.events.emit('charm:slot', { n: st.gear.charms.length }); }
      const food = st.items.food;
      if (food && food.until && st.playTime > food.until + 3600) { st.items.food = null; this._fxDirty = true; }
    }
  },

  _maleumSugarRate() {
    const G = this.game.state.gear;
    let r = 0;
    if (ARMOR[G.armor.head]?.sugarPerMin || ARMOR[G.armor.body]?.sugarPerMin) r += 1 / 60;
    for (const id of G.charms) if (id && CHARMS[id]?.origin === 'maleum') r += 1 / MALEUM_CHARM_SUGAR_SEC;
    return r;
  },

  // ---------------------------------------------------------------- 무기
  currentEntry() { const G = this.game?.state?.gear; return G?.weapons?.[G.main] || { id: 'pipe', lv: 0 }; },
  currentWeaponId() { return this.currentEntry().id; },
  altEntry() { const G = this.game?.state?.gear; return G && G.alt >= 0 ? G.weapons[G.alt] || null : null; },
  weaponName(entry) {
    const e = entry || this.currentEntry(), W = WEAPONS[e.id];
    return `${e.settled ? '정산된 ' : ''}${W?.name || e.id}${e.lv ? ` +${e.lv}` : ''}`;
  },
  /** 현재(또는 지정) 무기의 공격력 AP. GDD 8.8 + 정산 ×1.25 + 요구 미달 ×0.6 + 장대작살 하솔 숙련 +8% + 강제 숙성 ×1.3 */
  weaponAP(entry) { return this._apOf(entry || this.currentEntry(), this.game?.sys?.stats?.derived); },
  _apOf(e, d) {
    const W = WEAPONS[e.id];
    let ap = weaponAPCalc(W, e.lv || 0, d?.str ?? 10, d?.dex ?? 10, !!e.settled);
    if (e.id === 'harpoon') ap *= 1.08;
    if (W?.light?.[0]?.thrust && d?.thrustMul) ap *= d.thrustMul;
    ap *= this.game?.sys?.maleumSkills?.apMul?.() ?? 1;
    return ap;
  },
  reqMet(entry) { const e = entry || this.currentEntry(); const d = this.game?.sys?.stats?.derived; return reqMetCalc(WEAPONS[e.id], d?.str ?? 10, d?.dex ?? 10); },

  /** X: 주무기와 보조 무기를 바꾼다(공격·구르기 중에는 불가). */
  swapWeapon() {
    const g = this.game, G = g.state.gear, p = g.player;
    if (G.weapons.length < 2) return false;
    if (p && !['idle', 'move', 'guard', 'air', 'glide', 'swim'].includes(p.state)) return false;
    if (G.alt < 0 || !G.weapons[G.alt] || G.alt === G.main) G.alt = (G.main + 1) % G.weapons.length;
    const from = G.weapons[G.main].id;
    const t = G.main; G.main = G.alt; G.alt = t;
    if (p) { p.combo = 0; p.comboT = 0; }
    sfx(g, 'swap');
    g.events.emit('weapon:swap', { id: G.weapons[G.main].id, from });
    return true;
  },
  /** 보조 슬롯에 둘 무기를 지정(장비 화면용). */
  setAlt(idx) { const G = this.game.state.gear; if (!G.weapons[idx] || idx === G.main) return false; G.alt = idx; this.game.events.emit('weapon:swap', { id: G.weapons[G.main].id, alt: G.weapons[idx].id }); return true; },
  setMain(idx) { const G = this.game.state.gear; if (!G.weapons[idx]) return false; if (idx === G.alt) G.alt = G.main; G.main = idx; this.game.events.emit('weapon:swap', { id: G.weapons[idx].id }); return true; },
  giveWeapon(id, opts = {}) {
    const g = this.game, G = g.state.gear;
    if (!WEAPONS[id]) return -1;
    if (!opts.duplicate && G.weapons.some((w) => w.id === id && !!w.settled === !!opts.settled)) return G.weapons.findIndex((w) => w.id === id);
    G.weapons.push({ id, lv: opts.lv || 0, ...(opts.settled ? { settled: true } : {}) });
    const idx = G.weapons.length - 1;
    if (G.alt < 0) G.alt = idx;
    if (!opts.silent) sysLine(g, [`[안내] 장비 등록: ${this.weaponName(G.weapons[idx])}.`, `[통지] 장비 ${WEAPONS[id].name}.`, `[수확] ${WEAPONS[id].name}. 들어라.`]);
    g.events.emit('weapon:get', { id, idx });
    return idx;
  },
  weapons() { const G = this.game.state.gear; return G.weapons.map((w, i) => ({ ...w, idx: i, name: this.weaponName(w), ap: Math.round(this.weaponAP(w)), main: i === G.main, alt: i === G.alt, weight: WEAPONS[w.id]?.weight || 0, reqMet: this.reqMet(w), data: WEAPONS[w.id] })); },

  /** 이 모드에서 오를 수 있는 가장 높은 강화 단계(이야기 5, 자유 탐험 8) */
  upgradeMax() { return isOpen(this.game) ? OPEN_UPGRADE_MAX : UPGRADE_MAX; },
  /**
   * 대장간 강화 정보: { lv, next, max, cost, can, reason, tier }
   * opts.cap: 이 대장간이 손볼 수 있는 가장 높은 단계(빈울 2). reason: 'cap' 여기서는 못 한다 · 'tier' 진행 단계가 모자라다(tier = 필요한 단계).
   */
  upgradeInfo(idx, opts = {}) {
    const g = this.game, st = g.state, e = st.gear.weapons[idx];
    if (!e) return { can: false, reason: 'none' };
    const max = this.upgradeMax(), next = (e.lv || 0) + 1;
    if (next > max) return { lv: e.lv, max, can: false, reason: 'max', apNow: this.weaponAP(e) };
    const open = isOpen(g);
    const c = open ? openUpgradeCost(next > UPGRADE_MAX ? OPEN_UPGRADE_EXTRA[next - UPGRADE_MAX - 1] : UPGRADE_COSTS[next - 1]) : UPGRADE_COSTS[next - 1];
    const needTier = open ? OPEN_UPGRADE_TIER[next] || 1 : 0;
    let reason = null;
    if (opts?.cap && next > opts.cap) reason = 'cap';
    else if (open && (g.sys.progress?.tier?.() ?? 1) < needTier) reason = 'tier';
    if (c.trust && (st.trust?.soeul || 0) < c.trust && !(c.flagAlt && g.flag(c.flagAlt))) reason = reason || 'trust';
    for (const k in c.mats) if ((st.items[k] || 0) < c.mats[k]) reason = reason || 'mats';
    if (c.salt && st.salt < c.salt) reason = reason || 'salt';
    if (st.essence < c.essence) reason = reason || 'essence';
    return { lv: e.lv || 0, next, max, tier: needTier, cost: c, can: !reason, reason, apNow: this.weaponAP(e), apNext: this.weaponAP({ ...e, lv: next }) };
  },
  /** 쇠말의 강화 +1~+5(자유 탐험은 +8까지). opts.cap은 upgradeInfo와 같다. */
  upgrade(idx, opts = {}) {
    const g = this.game, st = g.state;
    if (idx == null) idx = st.gear.main;
    const info = this.upgradeInfo(idx, opts);
    if (!info.can) return { ok: false, reason: info.reason, tier: info.tier };
    const c = info.cost, S = g.sys.stats;
    if (c.essence > 0 && !S?.spendEssence?.(c.essence)) return { ok: false, reason: 'essence' };
    if (c.salt && !S?.spendSalt?.(c.salt)) { if (c.essence > 0) S.addEssence(c.essence, 'refund'); return { ok: false, reason: 'salt' }; }
    for (const k in c.mats) st.items[k] -= c.mats[k];
    const e = st.gear.weapons[idx];
    e.lv = (e.lv || 0) + 1;
    sfx(g, 'hitMetal');
    g.events.emit('weapon:upgrade', { idx, id: e.id, lv: e.lv });
    return { ok: true, lv: e.lv };
  },

  // ---------------------------------------------------------------- 방어구
  equipArmor(slot, id) {
    const g = this.game, G = g.state.gear;
    if (slot === 'lamp') {
      if (!LAMPS[id] || !G.owned.lamps.includes(id)) return false;
      if (LAMPS[id].chapter && chapterEq(g) < LAMPS[id].chapter && !isOpen(g)) return false;
    } else if (slot === 'head' || slot === 'body') {
      if (!ARMOR[id] || !G.owned.armor.includes(id)) return false;
    } else return false;
    G.armor[slot] = id;
    this._fxDirty = true;
    g.events.emit('gear:armor', { slot, id });
    return true;
  },
  giveArmor(id, equip = false) {
    const G = this.game.state.gear;
    if (!ARMOR[id]) return false;
    if (!G.owned.armor.includes(id)) G.owned.armor.push(id);
    this.game.events.emit('gear:get', { kind: 'armor', id });
    if (equip) { this.equipArmor('head', id); this.equipArmor('body', id); }
    return true;
  },
  giveLamp(id, equip = false) {
    const G = this.game.state.gear;
    if (!LAMPS[id]) return false;
    if (!G.owned.lamps.includes(id)) G.owned.lamps.push(id);
    this.game.events.emit('gear:get', { kind: 'lamp', id });
    if (equip) this.equipArmor('lamp', id);
    return true;
  },
  armor() { const G = this.game.state.gear; return { head: G.armor.head, body: G.armor.body, lamp: G.armor.lamp, owned: G.owned.armor.slice(), lamps: G.owned.lamps.slice() }; },
  /** 방어구 합 + 부적 방어(지구 보정은 stats.derived.defense에서 더한다) */
  defense() {
    const G = this.game?.state?.gear;
    if (!G) return 8;
    return this._defenseOf(G, this.fxSum());
  },
  _defenseOf(G, fx) { return (ARMOR[G.armor.head]?.head || 0) + (ARMOR[G.armor.body]?.body || 0) + (fx.defense || 0); },
  /** 장비 무게: 주무기 + 보조 무기 + 머리 + 몸 */
  gearWeight() {
    const G = this.game?.state?.gear;
    if (!G) return 9;
    return this._weightOf(G, this.fxSum());
  },
  _weightOf(G, fx) {
    let w = WEAPONS[G.weapons[G.main]?.id]?.weight || 0;
    if (G.alt >= 0 && G.weapons[G.alt]) w += WEAPONS[G.weapons[G.alt].id]?.weight || 0;
    w += armorPieceWeight(G.armor.head, 'head') + armorPieceWeight(G.armor.body, 'body');
    w += fx.weightAdd || 0;
    return w;
  },
  /**
   * 장비나 능력치를 바꾸면 무엇이 달라지는가. 아무것도 바꾸지 않는다(장비·상점·레벨 업 화면이 읽는다).
   * change: { main: 가진 무기의 칸 번호 | 새로 얻어 쥘 무기 {id, lv, settled}, armor: {head, body, lamp}, charm: {slot, id}, stats: {str: 1, …} } 가운데 필요한 것만.
   * 반환 { now, next, delta }. 값: ap 공격력 · defense 방어 · weight 무게 · capacity 무게 한도 · ratio 비율 · tier 0 가벼움(30%까지) 1 보통(70%까지) 2 무거움
   *   · hpMax · staminaMax · skillMul · flaskMul · blockStaminaMul · procDurMul · reqMet(요구 능력치를 채웠는가)
   */
  previewGear(change = {}) {
    const G = this.game.state.gear, ch = change || {};
    const N = { weapons: G.weapons, main: G.main, alt: G.alt, armor: { ...G.armor, ...(ch.armor || {}) }, charms: G.charms.slice() };
    // 새 무기: 얻어서 바로 쥔 뒤와 같다(giveWeapon → setMain). 무기가 하나뿐이었으면 쥐던 것이 보조 칸으로 가서 무게에 그대로 남는다.
    if (ch.main && typeof ch.main === 'object') { N.weapons = G.weapons.concat(ch.main); N.main = G.weapons.length; if (!G.weapons[G.alt]) N.alt = G.main; }
    else if (typeof ch.main === 'number' && G.weapons[ch.main]) { N.main = ch.main; if (ch.main === G.alt) N.alt = G.main; }
    if (ch.charm) {
      const id = ch.charm.id ?? null, at = id ? N.charms.indexOf(id) : -1;
      if (at >= 0) N.charms[at] = null;
      if (ch.charm.slot >= 0 && ch.charm.slot < N.charms.length) N.charms[ch.charm.slot] = id;
    }
    const now = this._gearFigures(G, null), next = this._gearFigures(N, ch.stats || null), delta = {};
    for (const k in now) if (typeof now[k] === 'number') delta[k] = next[k] - now[k];
    return { now, next, delta };
  },
  /** 장비 G와 능력치 가산 ds로 셈한 값(previewGear 전용). 재사용 객체(_fx·_eq·_sets)는 건드리지 않는다. */
  _gearFigures(G, ds) {
    const fx = this._fxInto({}, G, new Set(), []);
    const f = this.game.sys.stats?.figures?.(fx, ds) || { str: 10, dex: 10, hpMax: 100, staminaMax: 100, capacity: 40, defenseAdd: 0, thrustMul: 1, skillMul: 1, flaskMul: 1, blockStaminaMul: 1, procDurMul: 1 };
    const e = G.weapons[G.main] || { id: 'pipe', lv: 0 }, weight = this._weightOf(G, fx), ratio = weight / Math.max(10, f.capacity);
    return {
      ap: this._apOf(e, f), defense: this._defenseOf(G, fx) + f.defenseAdd, weight, capacity: f.capacity, ratio, tier: weightTierOf(ratio), hpMax: f.hpMax, staminaMax: f.staminaMax,
      skillMul: f.skillMul, flaskMul: f.flaskMul, blockStaminaMul: f.blockStaminaMul, procDurMul: f.procDurMul, reqMet: reqMetCalc(WEAPONS[e.id], f.str, f.dex),
    };
  },

  // ---------------------------------------------------------------- 부적
  charms() {
    const G = this.game.state.gear;
    return {
      slots: G.charms.slice(), owned: G.owned.charms.slice(), max: CHARM_SLOTS_MAX, sets: this.activeSets().map((s) => s.id),
      list: G.owned.charms.map((id) => this.charmInfo(id)),
    };
  },
  /** 화면용: 부적 하나의 단계·조각·설명. {…CHARMS[id], rank, rankable, shards, next:{have,need}|null, line, nextLine, equipped} */
  charmInfo(id) {
    const G = this.game.state.gear, C = CHARMS[id];
    if (!C) return null;
    const rank = this.charmRank(id), rankable = charmRankable(id), shards = G.shards?.[id] | 0;
    return {
      ...C, name: charmName(id, isOpen(this.game)), rank, rankable, shards, next: rankable ? shardProgress(shards) : null, line: charmLine(id, rank),
      nextLine: rankable && rank < CHARM_RANK_MAX ? (rank === 1 ? C.t2 || C.text : C.r3) : '', equipped: G.charms.includes(id),
    };
  },
  giveCharm(id) {
    const G = this.game.state.gear;
    if (!CHARMS[id]) return false;
    const fresh = !G.owned.charms.includes(id);
    if (fresh) G.owned.charms.push(id);
    this._fxDirty = true;
    this.game.events.emit('gear:get', { kind: 'charm', id, fresh });
    return true;
  },
  /**
   * 부적 조각 n개를 더한다(같은 부적이 또 나왔을 때). 조각 3개에 2단계, 6개 더 모으면 3단계.
   * 아직 그 부적이 없어도 조각은 쌓인다(얻는 순간 그 단계로 시작한다). 반환 {ok, rank, up, shards, next}
   */
  addCharmShard(id, n = 1) {
    const G = this.game.state.gear;
    if (!charmRankable(id) || !(n > 0)) return { ok: false, rank: this.charmRank(id), up: false };
    const before = this.charmRank(id);
    G.shards[id] = Math.min(99, (G.shards[id] | 0) + Math.round(n));
    const rank = this.charmRank(id), up = rank > before;
    if (up) this._fxDirty = true;
    this.game.events.emit('charm:shard', { id, n, shards: G.shards[id], rank, up });
    return { ok: true, rank, up, shards: G.shards[id], next: shardProgress(G.shards[id]) };
  },
  equipCharm(slot, id) {
    const G = this.game.state.gear;
    if (slot < 0 || slot >= G.charms.length) return false;
    if (id != null && (!CHARMS[id] || !G.owned.charms.includes(id))) return false;
    const other = G.charms.indexOf(id);
    if (id != null && other >= 0) G.charms[other] = null;
    G.charms[slot] = id ?? null;
    this._fxDirty = true;
    this.game.events.emit('charm:equip', { slot, id: id ?? null });
    return true;
  },
  unequipCharm(slot) { return this.equipCharm(slot, null); },
  addCharmSlot() {
    const G = this.game.state.gear;
    if (G.charms.length >= CHARM_SLOTS_MAX) return false;
    G.charms.push(null);
    this.game.events.emit('charm:slot', { n: G.charms.length });
    return true;
  },

  /** 장비 효과 합(부적·방어구·등불·음식). 결과 객체는 재사용한다. */
  fxSum() {
    if (!this._fxDirty) return this._fx;
    const out = this._fx;
    for (const k in out) out[k] = 0;
    const G = this.game?.state?.gear;
    if (!G) return out;
    this._eq.clear();
    this._sets.length = 0;
    this._fxInto(out, G, this._eq, this._sets);
    this._fxDirty = false;
    return out;
  },
  /** 장비 G의 효과를 out에 더하고, 낀 부적은 eq(Set)에, 발동한 세트는 sets(배열)에 담는다. 그 밖에는 아무것도 바꾸지 않는다. */
  _fxInto(out, G, eq, sets) {
    const st = this.game.state;
    for (const id of G.charms) { if (id && CHARMS[id]) eq.add(id); const f = id && charmDef(id, this.charmRank(id))?.fx; if (f) for (const k in f) out[k] = (out[k] || 0) + f[k]; }
    // 지휘 호각: 처치 뒤 잠깐 구르기가 가벼워진다(시작·끝에 _fxDirty)
    if (this._p.rushT > 0 && eq.has('command_whistle')) out.dodgeCostAdd = (out.dodgeCostAdd || 0) + charmDef('command_whistle', this.charmRank('command_whistle')).dodge;
    // 세트 효과(두 부적을 함께 낀 경우)
    for (const S of CHARM_SETS) {
      if (!S.parts.every((id) => eq.has(id))) continue;
      sets.push(S);
      if (S.fx) for (const k in S.fx) out[k] = (out[k] || 0) + S.fx[k];
    }
    const head = ARMOR[G.armor.head], body = ARMOR[G.armor.body];
    if (head?.oilMul || body?.oilMul) out.oilMul = (out.oilMul || 0) + (body?.oilMul || head?.oilMul || 0);
    const lamp = LAMPS[G.armor.lamp];
    if (lamp?.radiusAdd) out.lanternRadiusAdd = (out.lanternRadiusAdd || 0) + lamp.radiusAdd;
    if (lamp?.shadowDmg) out.shadowDmg = (out.shadowDmg || 0) + lamp.shadowDmg;
    const food = st.items?.food;
    if (food?.buff) for (const k in food.buff) out[k] = (out[k] || 0) + food.buff[k];
    return out;
  },
  charmFx(key) { return this.fxSum()[key] || 0; },

  // ---------------------------------------------------------------- 소모품
  count(id) { const st = this.game.state; return id === 'salt' ? st.salt : id === 'essence' ? st.essence : (st.items[id] || 0); },
  addItem(id, n = 1, opts = {}) {
    const g = this.game, st = g.state;
    if (id === 'salt') { g.sys.stats?.addSalt?.(n, opts.src || 'item'); return true; }
    if (id === 'essence') { g.sys.stats?.addEssence?.(n, opts.src || 'item'); return true; }
    if (id === 'flaskShard') { this.addFlaskShard(n); return true; }
    const max = CONSUMABLES[id]?.max ?? 9999;
    const before = st.items[id] || 0;
    st.items[id] = Math.max(0, Math.min(max, before + n));
    // 처음 손에 넣은 퀵아이템은 비어 있는(수량 0) 퀵 칸에 알아서 들어간다
    if (n > 0 && before <= 0 && CONSUMABLES[id]?.quick && Array.isArray(st.gear?.quick) && !st.gear.quick.includes(id)) {
      const i = st.gear.quick.findIndex((q) => !(st.items[q] > 0));
      if (i >= 0) { st.gear.quick[i] = id; g.events.emit('quick:select', { idx: st.gear.quickIdx, id: st.gear.quick[st.gear.quickIdx] }); }
    }
    // 자유 탐험: 고른 칸이 비어 있으면 방금 얻은 것이 든 칸을 고른다(기본 칸의 물건을 가진 적이 없어 V가 듣지 않았다)
    if (n > 0 && isOpen(g) && CONSUMABLES[id]?.quick && !this._quickReady(st.gear.quick[st.gear.quickIdx]) && this._quickReady(id)) { const i = st.gear.quick.indexOf(id); if (i >= 0) this.selectQuick(i); }
    g.events.emit('item', { id, n: st.items[id] - before, total: st.items[id] });
    return st.items[id] - before > 0 || n <= 0;
  },
  takeItem(id, n = 1) {
    const st = this.game.state;
    if ((st.items[id] || 0) < n) return false;
    st.items[id] -= n;
    this.game.events.emit('item', { id, n: -n, total: st.items[id] });
    return true;
  },
  /** takeItem 별칭(enemies 시체 소각: take('emberPot', 1)). 소금·진액은 stats로 보낸다. */
  take(id, n = 1) {
    const S = this.game.sys.stats;
    if (id === 'salt') return S?.spendSalt ? S.spendSalt(n) : false;
    if (id === 'essence') return S?.spendEssence ? S.spendEssence(n) : false;
    return this.takeItem(id, n);
  },
  /** addItem 별칭 */
  give(id, n = 1, opts) { return this.addItem(id, n, opts); },
  /** 채집 → 자원 지급(collect.js가 credited:true를 붙여 직접 지급했다면 건너뛴다) */
  _onGather(p) {
    if (!p || p.credited) return;
    const T = GATHER_TYPES.find((t) => t.item === p.item) || null;
    const give = T?.give || ITEMS[p.item]?.give || (MATERIALS[p.item] || p.item === 'salt' ? p.item : null);
    if (!give) return;
    this.addItem(give, p.n || 1, { src: 'gather' });
  },

  /** Walker가 C로 부른다. 병이 있으면 1개 소모하고 true. */
  consumeFlask() {
    const I = this.game.state.items;
    if (I.flask <= 0) return false;
    I.flask--;
    this.game.events.emit('item:flask', { left: I.flask, max: I.flaskMax });
    return true;
  },
  /** 쉼터 휴식: 병 충전(이빨문 저주면 화덕에서 1개 덜), 등불 기름 가득, 음식 버프 소모 */
  refill(kind = 'lamp') {
    const g = this.game, I = g.state.items;
    const minus = kind === 'hearth' ? (g.sys.stats?.derived?.hearthFlaskMinus || 0) : 0;
    I.flask = Math.max(0, I.flaskMax - minus);
    I.oil = OIL_MAX;
    if (g.state.gear) g.state.gear.shardBuys = 0; // 빈울의 부적 조각이 다시 들어온다
    this._p.podUsed = 0; // 터지는 씨방은 쉬면 다시 찬다
    if (I.food && g.state.playTime - (I.food.at || 0) > 20) { I.food = null; this._fxDirty = true; }
    const d = g.sys.stats?.derived;
    if (d?.restHealAdd && g.player && g.player.state !== 'dead') g.player.heal(g.player.hpMax * d.restHealAdd);
    g.events.emit('items:refill', { kind, flask: I.flask, oil: I.oil });
  },
  addFlaskShard(n = 1) {
    const g = this.game, I = g.state.items;
    I.flaskShards += n;
    let grew = false;
    while (I.flaskShards >= FLASK_SHARDS_PER && I.flaskMax < FLASK_MAX) { I.flaskShards -= FLASK_SHARDS_PER; I.flaskMax++; I.flask++; grew = true; }
    if (I.flaskMax >= FLASK_MAX) I.flaskShards = Math.min(I.flaskShards, 0);
    if (grew) sysLine(g, [`[안내] 소금물 병 ${I.flaskMax}개.`, `[통지] 병 ${I.flaskMax}.`, `[수확] 병 ${I.flaskMax}. 더 마셔라.`]);
    else if (n > 0 && I.flaskMax < FLASK_MAX) sysLine(g, ['[안내] 소금물 병 조각 획득.', '[통지] 병 조각 +1.', '[수확] 조각이다. 주워라.']);
    g.events.emit('item:flask', { left: I.flask, max: I.flaskMax, shards: I.flaskShards });
  },
  /** 원주민 음식(이빨문 금기 판정은 contracts가 'eat' 이벤트로 본다) */
  eat(foodId, opts = {}) {
    const g = this.game, F = FOODS[foodId] || { id: foodId, name: foodId, native: !!opts.native, buff: {} };
    g.state.items.food = { id: F.id, buff: { ...F.buff }, at: g.state.playTime, until: g.state.playTime };
    this._fxDirty = true;
    g.events.emit('eat', { id: F.id, native: F.native !== false && (opts.native ?? F.native), communal: !!opts.communal });
    return true;
  },

  // ---------------------------------------------------------------- 제작(쉼터에서 재료 → 소모품)
  /** [{id, label, name, need, have, max, can, reason}] */
  recipes() {
    const I = this.game.state.items;
    return RECIPES.map((R) => {
      const C = CONSUMABLES[R.give], have = I[R.give] || 0;
      let reason = null;
      for (const k in R.need) if ((I[k] || 0) < R.need[k]) reason = 'mats';
      if (have >= (C?.max ?? 99)) reason = 'full';
      const needText = Object.entries(R.need).map(([k, n]) => `${MATERIALS[k]?.name || k} ${n}`).join(' · ');
      return { id: R.id, label: R.label, name: C?.name || R.give, need: R.need, needText, have, max: C?.max ?? 99, can: !reason, reason };
    });
  },
  craft(id) {
    const g = this.game, I = g.state.items;
    const R = RECIPES.find((r) => r.id === id);
    const info = R && this.recipes().find((r) => r.id === id);
    if (!R || !info) return { ok: false, reason: 'none' };
    if (!info.can) return { ok: false, reason: info.reason };
    for (const k in R.need) { I[k] -= R.need[k]; g.events.emit('item', { id: k, n: -R.need[k], total: I[k] }); }
    this.addItem(R.give, R.n);
    sfx(g, 'craft', { volume: 0.6 });
    g.events.emit('craft', { id: R.id, give: R.give, n: R.n });
    return { ok: true, id: R.give, total: I[R.give] };
  },

  // ---------------------------------------------------------------- 퀵아이템
  selectQuick(i) {
    const G = this.game.state.gear;
    if (i < 0 || i > 3) return;
    G.quickIdx = i;
    this.game.events.emit('quick:select', { idx: i, id: G.quick[i] });
  },
  setQuick(i, id) { const G = this.game.state.gear; if (i < 0 || i > 3 || !CONSUMABLES[id]?.quick) return false; G.quick[i] = id; this.game.events.emit('quick:select', { idx: G.quickIdx, id: G.quick[G.quickIdx] }); return true; },
  /** 장비 화면: 퀵 칸 i를 가진 것 중 다음 퀵아이템으로 돌린다. */
  cycleQuick(i) {
    const st = this.game.state, G = st.gear;
    if (i < 0 || i > 3) return false;
    const pool = QUICK_POOL.filter((id) => (st.items[id] || 0) > 0 || id === G.quick[i]);
    if (!pool.length) return false;
    for (let k = 1; k <= pool.length; k++) {
      const id = pool[(pool.indexOf(G.quick[i]) + k) % pool.length];
      if (id === G.quick[i] || !G.quick.includes(id)) return this.setQuick(i, id);
    }
    return false;
  },
  useQuick() {
    const g = this.game, G = g.state.gear, id = G.quick[G.quickIdx];
    // 자유 탐험: 고른 칸에 남은 것이 없으면 가진 것이 있는 칸으로 바꾸고 알린다. 바꾼 것을 곧바로 쓰지는 않는다(무엇이 나갈지 보고 누르게)
    if (isOpen(g) && !((g.state.items[id] || 0) > 0) && g.player && g.player.state !== 'dead' && g.player.state !== 'locked') {
      const none = plain(g, CONSUMABLES[id]?.name || ''), to = this._pickQuick();
      if ((this._quickSayT || 0) <= (g.time || 0)) {
        this._quickSayT = (g.time || 0) + 1;
        g.ui?.toast?.(to ? `${none ? `${josa(none, '이', '가')} 없다. ` : ''}${josa(plain(g, CONSUMABLES[to].name), '으로', '로')} 바꿨다.` : '가진 퀵아이템이 없다.');
      }
      return false;
    }
    return this.useItem(id);
  },
  /** 지금 쓸 수 있는 퀵아이템인가: 가진 것이 있고, 소금 한 줌이면 뿌리는 법을 안다 */
  _quickReady(id) { return !!id && (this.game.state.items[id] || 0) > 0 && (id !== 'saltPinch' || this._knowsSalt()); },
  /** 가진 것이 든 다음 칸을 고른다. 칸에 없으면 가진 것을 지금 칸에 넣는다. 고른 id, 없으면 null */
  _pickQuick() {
    const G = this.game.state.gear;
    for (let k = 1; k < 4; k++) { const i = (G.quickIdx + k) % 4; if (this._quickReady(G.quick[i])) { this.selectQuick(i); return G.quick[i]; } }
    const id = QUICK_POOL.find((q) => this._quickReady(q));
    return id && this.setQuick(G.quickIdx, id) ? id : null;
  },

  useItem(id) {
    const g = this.game, st = g.state, p = g.player, I = st.items;
    if (!id || !p || p.state === 'dead' || p.state === 'locked') return false;
    if ((I[id] || 0) <= 0) { sysLine(g, ['[안내] 소지 수량 없음.', '[통지] 수량 0.', '[수확] 없다.']); return false; }
    const C = CONSUMABLES[id];
    switch (id) {
      case 'ampoule': {
        if (p.hp >= p.hpMax) return false;
        p.heal(p.hpMax * C.heal);
        g.sys.stats?.addSugar?.(C.sugar, 'ampoule');
        fx.emit(p.pos.x, p.pos.y + 1.2, p.pos.z, 14, COLORS.maleum, { speed: 1.2, up: 1.5, life: 0.6, size: 0.12, grav: 1 });
        break;
      }
      case 'oilCan':
        if (I.oil >= OIL_MAX) return false;
        I.oil = Math.min(OIL_MAX, I.oil + C.oil);
        g.events.emit('lantern:oil', { v: I.oil });
        break;
      case 'saltPinch':
        if (!this._knowsSalt()) { g.ui?.subtitle?.(g.state?.mode === 'open' ? `소금을 뿌리는 법은 레벨 ${NATIVE_SKILLS.saltThrow?.openLevel || 4}에 익힌다.` : '소금을 어떻게 뿌리는지 아직 모른다.', 2.4); return false; }
        this._throwSalt();
        break;
      case 'emberPot':
        this._throwPot();
        break;
      case 'echoShard':
        // 자유 탐험에는 되찾을 기억이 없다: 경험치로 바꾼다('빛바랜 조각')
        if (g.state?.mode === 'open') { g.sys.stats?.addEssence?.(OPEN_SHARD_XP, 'shard'); fx.emit(p.pos.x, p.pos.y + 1.2, p.pos.z, 12, COLORS.bone, { speed: 1.0, up: 1.4, life: 0.6, size: 0.1, grav: 1 }); break; }
        if (!g.sys.stats?.regainMemory?.()) return false;
        break;
      case 'tonic':
        if (p.hp >= p.hpMax) return false;
        this._p.tonicT = C.dur; this._p.tonicRate = (p.hpMax * C.heal) / C.dur;
        fx.emit(p.pos.x, p.pos.y + 1.2, p.pos.z, 10, COLORS.salt, { speed: 0.8, up: 1.2, life: 0.6, size: 0.1, grav: 1 });
        sfx(g, 'flask', { volume: 0.5, pitch: 1.3 });
        break;
      case 'whetstone':
        if (this._p.whetT > this._dur(C.dur) - 5) return false;
        this._p.whetT = this._dur(C.dur);
        fx.emit(p.pos.x, p.pos.y + 1.0, p.pos.z, 12, COLORS.bone, { speed: 1.6, up: 0.8, life: 0.4, size: 0.08, grav: -3 });
        sfx(g, 'scrape', { volume: 0.6 });
        break;
      case 'essenceLump': case 'essenceLumpBig':
        g.sys.stats?.addEssence?.(C.essence, 'lump');
        break;
      default: return false;
    }
    I[id]--;
    g.events.emit('item:use', { id, left: I[id] });
    return true;
  },
  // 기술 화면(NATIVE_SKILLS.saltThrow.flag = 'yeommak.saltScatter')과 같은 출처를 본다.
  _knowsSalt() {
    const g = this.game, st = g.state, fl = st.flags || {};
    const id = NATIVE_SKILLS.saltThrow?.flag || 'yeommak.saltScatter';
    let t = false;
    try { t = !!g.sys?.trust?.has?.(id); } catch (_) { /* trust 미기동 */ }
    const n = st.skills?.native || [];
    // 자유 탐험: 마을 신뢰가 아니라 레벨로 익힌다(상자에서 소금 한 줌이 나오는데 쓸 길이 없었다)
    if (st.mode === 'open' && (st.ripen || 1) >= (NATIVE_SKILLS.saltThrow?.openLevel || 4)) return true;
    return t || !!fl['trust.' + id] || n.includes('saltThrow') || n.includes('salt') || !!fl['skill.saltThrow'];
  },

  _throwSalt() {
    const g = this.game, p = g.player, E = g.sys.enemies, C = CONSUMABLES.saltPinch;
    const fxX = Math.sin(p.yaw), fzZ = Math.cos(p.yaw);
    fx.emit(p.pos.x + fxX * 0.8, p.pos.y + 1.2, p.pos.z + fzZ * 0.8, 26, COLORS.salt, { speed: 1.6, up: 0.6, life: 0.7, size: 0.07, grav: -6, dx: fxX * 4, dz: fzZ * 4 });
    sfx(g, 'pickup', { pitch: 0.6 });
    _v.set(p.pos.x + fxX * 2, p.pos.y, p.pos.z + fzZ * 2);
    // enemies.saltBurst(pos, r): 씨앗벌레 소멸 + 쭉정이 2초 경직(GDD 11.4)을 enemies가 직접 처리한다.
    if (typeof E?.saltBurst === 'function') {
      E.saltBurst(_v, C.radius);
      g.events.emit('item:salt', { pos: _v.clone(), radius: C.radius });
      return;
    }
    const list = E?.nearby?.(_v, C.radius) || [];
    for (const e of list) {
      if (!e || e.alive === false) continue;
      const kind = String(e.kind || '');
      if (kind.includes('seed') || kind === 'worm') E.applyHit?.(e, { dmg: (e.hp || 15) + 1, poiseDmg: 0, kind: 'salt', dir: new THREE.Vector3(fxX, 0, fzZ), source: 'item' });
      else if (kind.includes('husk') || kind === 'jjukjeongi' || kind === 'chaff') {
        if (E.stun) E.stun(e, 2); else if (e.stun) e.stun(2); else E.applyHit?.(e, { dmg: 1, poiseDmg: 0, kind: 'salt', stun: 2, dir: new THREE.Vector3(fxX, 0, fzZ), source: 'item' });
      }
    }
    g.events.emit('item:salt', { pos: _v.clone(), radius: C.radius });
  },

  _throwPot() {
    const g = this.game, p = g.player, C = CONSUMABLES.emberPot;
    const t = p.lockTarget && p.lockTarget.alive !== false ? p.lockTarget.pos : null;
    let x, z;
    if (t && t.distanceTo(p.pos) < 14) { x = t.x; z = t.z; }
    else { x = p.pos.x + Math.sin(p.yaw) * 6; z = p.pos.z + Math.cos(p.yaw) * 6; }
    const y = g.physics?.groundAt ? g.physics.groundAt(x, z, p.pos.y + 4).y : p.pos.y;
    // 포물선 궤적 잔불
    for (let k = 1; k <= 6; k++) {
      const s = k / 7, hx = p.pos.x + (x - p.pos.x) * s, hz = p.pos.z + (z - p.pos.z) * s, hy = p.pos.y + 1.4 + (y - p.pos.y - 1.4) * s + Math.sin(s * Math.PI) * 1.6;
      fx.emit(hx, hy, hz, 2, COLORS.emberDim, { speed: 0.2, up: 0.2, life: 0.35, size: 0.12, grav: -1 });
    }
    if (this._zones.length >= 3) this._zones.shift();
    this._zones.push({ x, y, z, t: C.dur, tick: 0.3, delay: 0.3, r: C.radius, dps: C.dps });
    sfx(g, 'fireCrackle');
    g.events.emit('item:ember', { pos: new THREE.Vector3(x, y, z), radius: C.radius, dur: C.dur });
  },

  _updateZones(dt) {
    const Z = this._zones;
    if (!Z.length) return;
    const g = this.game, E = g.sys.enemies;
    for (let i = Z.length - 1; i >= 0; i--) {
      const z = Z[i];
      if (z.delay > 0) { z.delay -= dt; if (z.delay <= 0) { fx.emit(z.x, z.y + 0.3, z.z, 30, COLORS.ember, { speed: 4, up: 2, life: 0.5, size: 0.2, grav: -3 }); g.rig?.shake?.(0.06, 0.12); } continue; }
      z.t -= dt;
      if (z.t <= 0) { Z.splice(i, 1); continue; }
      // 불길
      const n = Math.random() < dt * 40 ? 2 : 0;
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * z.r;
        fx.emit(z.x + Math.cos(a) * r, z.y + 0.1, z.z + Math.sin(a) * r, 1, Math.random() < 0.7 ? COLORS.ember : COLORS.ash, { speed: 0.3, up: 1.6, life: 0.7, size: 0.26, grav: 1.2, drag: 2 });
      }
      z.tick -= dt;
      if (z.tick <= 0) {
        z.tick = 0.5;
        _v.set(z.x, z.y, z.z);
        const list = E?.nearby?.(_v, z.r) || [];
        for (const e of list) if (e && e.alive !== false) E.applyHit?.(e, { dmg: z.dps * 0.5, poiseDmg: 0, kind: 'fire', dir: new THREE.Vector3(0, 0, 0), source: 'emberPot', dot: true, bossReduced: false });
        if (E?.burnNear) E.burnNear(_v, z.r); else E?.burnCorpsesNear?.(_v, z.r);
        const p = g.player;
        if (p && p.state !== 'dead' && p.pos.distanceTo(_v) < z.r * 0.8 && p.iframe <= 0) p.applyDamage?.(2, { kind: 'fire', self: true });
      }
    }
  },

  // ---------------------------------------------------------------- 상점
  /** 상점 목록. kind 'maleum' | 'native'. village: 원주민 상점의 마을 id(가격 보정·재고). 항목: {key, name, desc, price:{hp|salt}, can, reason, owned} */
  shopList(kind, village) {
    const g = this.game, st = g.state, S = g.sys.stats;
    if (kind === 'maleum') {
      const cap = Math.floor((S?.grossHpMax?.() ?? 100) * MALEUM_SHOP_CAP);
      const used = st.hp.shopPenalty || 0;
      return MALEUM_SHOP.map((e) => {
        const name = e.kind === 'settled' ? '정산된 무기' : e.kind === 'armor' ? ARMOR[e.id].name : e.kind === 'charm' ? CHARMS[e.id].name : CONSUMABLES[e.id].name;
        const desc = (e.kind === 'settled' ? 'AP +25%.' : e.kind === 'armor' ? `방어 ${ARMOR[e.id].head}/${ARMOR[e.id].body}. 착용 중 당도 +1/분.` : e.kind === 'charm' ? `${CHARMS[e.id].text}. 착용 중 당도 +1/2분.` : CONSUMABLES[e.id].desc.replace(/ ?반품 불가\.?/, '')) + ' 반품 불가.';
        let reason = null;
        if (used + e.hp > cap) reason = 'broke';
        if (e.kind === 'armor' && st.gear.owned.armor.includes(e.id)) reason = 'owned';
        if (e.kind === 'charm' && st.gear.owned.charms.includes(e.id)) reason = 'owned';
        if (e.kind === 'consumable' && e.id === 'ampoule' && (st.items.ampoule || 0) >= CONSUMABLES.ampoule.max) reason = 'full';
        if (e.kind === 'consumable' && e.id === 'flaskShard' && st.items.flaskMax >= FLASK_MAX) reason = 'full';
        if (e.kind === 'settled' && !st.gear.weapons.some((w) => !w.settled)) reason = 'owned';
        return { key: e.key, kind: e.kind, id: e.id, name, desc, price: { hp: e.hp }, can: !reason, reason };
      });
    }
    const sugar = st.sugar || 0;
    // 자유 탐험: 마을 상점은 처음부터 열려 있고, 단계가 오르면 물건이 는다
    const tier = g.sys.progress?.tier?.() || 1;
    const stock = isOpen(g) ? NATIVE_SHOP.concat(OPEN_SHOP_EXTRA.filter((e) => e.tier <= tier && (e.kind !== 'lamp' || LAMPS[e.id]) && (e.kind !== 'consumable' || CONSUMABLES[e.id]))) : NATIVE_SHOP;
    const list = stock.filter((e) => !village || !e.village || e.village === village).map((e) => {
      const trust = st.trust?.[e.village || village] || 0;
      const price = nativePrice(e.salt, sugar, trust);
      const name = plain(g, e.kind === 'charm' ? charmName(e.id, isOpen(g)) : (e.kind === 'weapon' ? WEAPONS : e.kind === 'mat' ? MATERIALS : e.kind === 'armor' ? ARMOR : e.kind === 'lamp' ? LAMPS : CONSUMABLES)[e.id].name);
      const desc = plain(g, e.kind === 'weapon' ? WEAPONS[e.id].desc || '' : e.kind === 'mat' ? MATERIALS[e.id].desc : e.kind === 'armor' ? ARMOR[e.id].desc : e.kind === 'lamp' ? LAMPS[e.id].desc : e.kind === 'charm' ? charmLine(e.id) : CONSUMABLES[e.id].desc);
      let reason = null;
      if (st.salt < price) reason = 'salt';
      if (e.kind === 'weapon' && st.gear.weapons.some((w) => w.id === e.id)) reason = 'owned';
      if (e.kind === 'armor' && st.gear.owned.armor.includes(e.id)) reason = 'owned';
      if (e.kind === 'lamp' && st.gear.owned.lamps.includes(e.id)) reason = 'owned';
      if (e.kind === 'charm' && st.gear.owned.charms.includes(e.id)) reason = 'owned';
      if (e.kind === 'consumable' && (st.items[e.id] || 0) >= (CONSUMABLES[e.id].max ?? 99)) reason = 'full';
      if (e.kind === 'consumable' && e.id === 'flaskShard' && st.items.flaskMax >= FLASK_MAX) reason = 'full';
      return { key: e.key, kind: e.kind, id: e.id, name, desc, price: { salt: price }, can: !reason, reason };
    });
    if (!isOpen(g)) return list;
    // 자유 탐험: 한 번 사면 남는 것(무기·방어구·등불·부적)을 위에, 쓰고 없어지는 것은 그 아래, 이미 가진 것은 맨 아래에 둔다.
    const place = (e) => (e.reason === 'owned' ? 2 : e.kind === 'consumable' || e.kind === 'mat' ? 1 : 0);
    list.sort((a, b) => place(a) - place(b));
    return village === SHARD_SHOP.village ? list.concat(this._shardGoods()) : list;
  },
  /** 빈울의 부적 조각: 가진 부적 가운데 아직 3단계가 아닌 것. 한 번 쉴 때마다 합쳐서 perRest개까지 판다. left = 이번에 더 살 수 있는 수. */
  _shardGoods() {
    const g = this.game, st = g.state, G = st.gear, full = SHARD_NEED[0] + SHARD_NEED[1];
    const left = Math.max(0, SHARD_SHOP.perRest - (G.shardBuys | 0));
    return G.owned.charms.filter((id) => charmRankable(id) && SHARD_SHOP.price[CHARMS[id].tier] && (G.shards[id] | 0) < full).map((id) => {
      const salt = SHARD_SHOP.price[CHARMS[id].tier], info = this.charmInfo(id);
      const reason = left <= 0 ? 'sold' : st.salt < salt ? 'salt' : null;
      const desc = plain(g, `${info.rank}단계 · 조각 ${info.next.have} / ${info.next.need}. ${info.rank + 1}단계: ${info.nextLine}`);
      return { key: 'shard:' + id, kind: 'shard', id, name: `${plain(g, CHARMS[id].name)} 조각`, desc, price: { salt }, can: !reason, reason, left };
    });
  },
  /** 구매. opts.weaponIdx: '정산된 무기'로 바꿀 무기(기본은 주무기). 반환 {ok, reason} */
  buy(kind, key, opts = {}) {
    const g = this.game, st = g.state, S = g.sys.stats;
    const entry = this.shopList(kind, opts.village).find((e) => e.key === key);
    if (!entry) return { ok: false, reason: 'none' };
    if (kind === 'maleum') {
      if (entry.reason === 'broke') { sysLine(g, ['[안내] 결제 수단 부족.', '[통지] 결제 불가.', '[수확] 더 내놓을 살이 없군.']); g.events.emit('shop:closed', { shop: 'maleum' }); return { ok: false, reason: 'broke' }; }
      if (!entry.can) return { ok: false, reason: entry.reason };
      let wIdx = -1;
      if (entry.kind === 'settled') {
        wIdx = opts.weaponIdx ?? st.gear.main;
        if (!st.gear.weapons[wIdx] || st.gear.weapons[wIdx].settled) wIdx = st.gear.weapons.findIndex((w) => !w.settled);
        if (wIdx < 0) return { ok: false, reason: 'owned' };
      }
      S?.penalizeMaxHp?.(entry.price.hp, 'shop');
      if (entry.kind === 'settled') st.gear.weapons[wIdx].settled = true;
      else if (entry.kind === 'armor') this.giveArmor(entry.id);
      else if (entry.kind === 'charm') this.giveCharm(entry.id);
      else this.addItem(entry.id, 1);
      sysSay(g, 'shop.noreturn');
      g.events.emit('shop:buy', { shop: 'maleum', key, id: entry.id, price: entry.price });
      return { ok: true };
    }
    if (!entry.can) return { ok: false, reason: entry.reason };
    if (!S?.spendSalt?.(entry.price.salt)) return { ok: false, reason: 'salt' };
    if (entry.kind === 'armor') this.giveArmor(entry.id);
    else if (entry.kind === 'lamp') this.giveLamp(entry.id, isOpen(g) && st.gear.armor.lamp === 'old'); // 자유 탐험: 처음 등불을 들고 있으면 산 것을 바로 든다
    else if (entry.kind === 'charm') this.giveCharm(entry.id);
    else if (entry.kind === 'weapon') this.giveWeapon(entry.id, { silent: true });
    else if (entry.kind === 'shard') { const r = this.addCharmShard(entry.id, 1); st.gear.shardBuys = (st.gear.shardBuys | 0) + 1; if (r.up) g.events.emit('loot:rankup', { id: entry.id, rank: r.rank }); }
    else this.addItem(entry.id, 1);
    g.events.emit('shop:buy', { shop: 'native', key, id: entry.id, price: entry.price, village: opts.village || null });
    return { ok: true };
  },

  // ---------------------------------------------------------------- HUD
  /** HUD(A6)가 매 프레임 읽는다. 같은 객체를 재사용. */
  hudData() {
    const st = this.game.state, H = this._hud, G = st.gear, I = st.items;
    const e = this.currentEntry(), a = this.altEntry();
    H.weapon = e; H.weaponName = this.weaponName(e); H.alt = a; H.altName = a ? this.weaponName(a) : '';
    H.flask = I.flask; H.flaskMax = I.flaskMax; H.shards = I.flaskShards; H.oil = I.oil; H.oilMax = OIL_MAX;
    H.quick = G.quick; H.quickIdx = G.quickIdx; H.quickId = G.quick[G.quickIdx];
    { const qk = `${H.quickId}|${st.mode}`; if (H._qk !== qk) { H._qk = qk; H.quickName = plain(this.game, CONSUMABLES[H.quickId]?.name || ''); } } H.quickCount = I[H.quickId] || 0;
    return H;
  },
  weaponOrder() { return WEAPON_ORDER; },
};
