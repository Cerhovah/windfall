// combat (A2): player weapon sweep vs enemy capsules, damage formula, poise, hit feedback, execution.
// GDD 8.6 (hitbox), 8.7 (hitstop/shake), 8.8 (damage), 8.9 (poise), 3.1/3.5 (VFX language).
//
// API (game.sys.combat):
//   fixed(dt)                 sweeps player.weaponSeg against game.sys.enemies.hittables()
//   hitPlayer(attacker, atk)  enemy/boss attack connected. atk: { id, dmg, poiseDmg, unparryable, knockdown, kind, heavy? }
//   execute(target)           called from 'player:execute' (damage lands on the stab frame)
//   flash(kind)               'parry' | 'hurt' screen-edge flash (0.08 s)
//   weaponAP(), playerMitigation(), fxMul() (settings.fxIntensity)
//   plungeHit(p, a, radius)   area hit of a plunge attack (player/walker.js) around the landing point; returns the number of enemies hit
//   weaponSkills(weaponId)    [{ id, name, desc, stamina, cd, active }] — the two skills of a weapon (rest-site picker; active = in use)
// Hits sent to enemies.applyHit: { dmg (final: back x1.5, counter, boss x0.85 applied), poiseDmg (raw move value),
//   kind 'light'|'heavy'|'run'|'roll'|'plunge'|'execute', dir, back, counter, source:'player', attacker, bossReduced,
//   swing (the same object for every target of one swing: in the open world a boss takes one swing once, through its best part) }.
// hitPlayer returns the player.receiveHit result object { result, dmg }; atk.kind 'bossHeavy' / atk.heavy = heavy boss hit.
//   atk.proj / atk.projPos (projectile world pos): hit.dir and hit.facingSrc come from the projectile; hit.attacker stays the owner.
//   A projectile parry does not call enemies.onParried; it gives the owner a small rate-limited poise chip instead.
// Events: combat:hit {src,dst,dmg,poise,kind,back,counter,killed,broke,pos,result?}, combat:parry {attacker,atk},
//         (player hits: dmg is what the target really lost — after shields / affix absorb; rawDmg is the value sent, absorbed = most of it was soaked)
//         combat:execute {target,dmg,killed}, combat:kill {src,dst,kind,execute}
//         combat:justdodge {attacker}, combat:perfectparry {attacker}, combat:combo {count} (0 = reset: 3 s without a hit, or damage taken).
//         combat:combo is the single source of truth for the running hit count; it fires BEFORE combat:modify / enemy:dead / combat:hit of
//         the same blow, so listeners of those already see the new count (game.sys.combat.combo).
//         combat:finisher {dst, kills} (last enemy of a group). combat:hit from the player also carries tier ('light'|'finisher'|'heavy'|
//         'charged'|'skill'), knock (m/s pushed), skill (weapon skill id | null), finisher, charged — for stagger animation scaling.
// Feel numbers live in TUNING.combat.feel (per-weapon scale: WEAPONS[id].feel). See docs/FUN_ACTION.md.
// Hook for contracts/charms/traits: 'combat:modify' {src,dst,kind,mul,poiseMul,incoming} — listeners may scale mul/poiseMul.
import * as THREE from 'three';
import { WEAPONS } from '../data/weapons.js';
import { TUNING } from '../player/tuning.js';

// projectile parries (atk.proj / atk.projPos): small poise chip on the owner, shared per-owner cooldown (s)
const PROJ_PARRY_POISE = 5;
const PROJ_PARRY_CD = 0.5;

// ------------------------------------------------------------------ pure math (Node-checkable)
/** GDD 8.8 scaling curve. */
export function fScale(s) { return s < 10 ? 0 : 40 * (1 - Math.exp(-(s - 10) / 18)); }

/** Weapon attack power (GDD 8.8). */
export function computeAP(weaponId, lv = 0, str = 10, dex = 10) {
  const W = WEAPONS[weaponId] || WEAPONS.pipe;
  return W.base * (1 + 0.1 * (lv || 0)) + W.sStr * fScale(str) + W.sDex * fScale(dex);
}

/** defense / (defense + 60), capped at 0.70. */
export function mitigation(def) { def = Math.max(0, +def || 0); return Math.min(0.7, def / (def + 60)); }

/** Is the attacker (ax,az) behind a target at (tx,tz) facing yaw? Behind = more than 120 deg from its forward. */
export function isBehind(tx, tz, yaw, ax, az) {
  const dx = ax - tx, dz = az - tz;
  const l = Math.hypot(dx, dz);
  if (l < 1e-4) return false;
  return (Math.sin(yaw) * dx + Math.cos(yaw) * dz) / l < -0.5;
}

/** Bleed (짓무름) step: returns { stacks, mul, pop } after one sickle hit. GDD 8.8. */
export function bleedStep(stacks) {
  const s = Math.min(5, (stacks || 0) + 1);
  return { stacks: s >= 5 ? 0 : s, mul: s >= 3 ? 1.15 : 1, pop: s >= 5 };
}

/** Bleed pop damage: a share of max HP, capped by weapon attack power so it cannot outgrow the build (AP x apCap). */
export function bleedPopDamage(hpMax, isBoss, ap, cfg = TUNING.combat.bleedPop) {
  const share = (hpMax || 0) * (isBoss ? cfg.boss : cfg.normal);
  return Math.max(0, Math.round(Math.min(share, (ap || 0) * cfg.apCap)));
}

/** Cap on stacked conditional damage bonuses (charge x counter x back x bleed x charms...): soft above cfg.soft, hard at cfg.hard. */
export function capBonus(x, cfg = TUNING.combat.bonusCap) {
  x = +x; if (!(x > 0)) return 0;
  if (!cfg || x <= cfg.soft) return x;
  return Math.min(cfg.hard, cfg.soft + (x - cfg.soft) * cfg.k);
}

/** Hit feel tier of a player attack: 'light' | 'finisher' | 'heavy' | 'charged' | 'skill'. */
export function feelTier(a) {
  if (!a) return 'light';
  const m = a.move || {};
  if (a.kind === 'skill') return a.stages && a.stage < a.stages.length - 1 ? 'finisher' : 'skill';
  if (a.kind === 'heavy') return m.chargeMax && a.charge >= m.chargeMax * 0.95 ? 'charged' : 'heavy';
  if (a.kind === 'plunge') return (a.height || 0) >= 10 ? 'charged' : 'heavy';
  if (a.kind === 'run' || a.finisher || m.finisher) return 'finisher';
  return 'light';
}

/**
 * One player hit (GDD 8.8 / 8.9).
 * o: { ap, moveMul, back, execute, bleedMul, enemyMit, boss, extraMul, poise }
 */
export function hitDamage(o) {
  let situ = 1;
  if (o.back) situ *= 1.5;
  if (o.execute) situ *= 3.0;
  situ *= o.bleedMul || 1;
  let dmg = o.ap * (o.moveMul ?? 1) * situ * (o.extraMul ?? 1) * (1 - Math.min(0.95, Math.max(0, o.enemyMit || 0)));
  if (o.boss) dmg *= 0.85;
  // rawPoise: the receiver (enemies/bosses) applies the back x1.5 poise itself
  const poise = (o.poise || 0) * (o.back && !o.rawPoise ? 1.5 : 1) * (o.poiseMul ?? 1);
  return { dmg: Math.max(1, Math.round(dmg)), poise };
}

/** Squared distance between segments p1-q1 and p2-q2 (writes closest points into c1/c2 when given). */
export function segSegDist2(p1x, p1y, p1z, q1x, q1y, q1z, p2x, p2y, p2z, q2x, q2y, q2z, c1, c2) {
  const d1x = q1x - p1x, d1y = q1y - p1y, d1z = q1z - p1z;
  const d2x = q2x - p2x, d2y = q2y - p2y, d2z = q2z - p2z;
  const rx = p1x - p2x, ry = p1y - p2y, rz = p1z - p2z;
  const a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
  let s, t;
  const EPS = 1e-9;
  if (a <= EPS && e <= EPS) { s = 0; t = 0; }
  else if (a <= EPS) { s = 0; t = Math.min(1, Math.max(0, f / e)); }
  else {
    const c = d1x * rx + d1y * ry + d1z * rz;
    if (e <= EPS) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
    else {
      const b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
      s = den > EPS ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.min(1, Math.max(0, -c / a)); }
      else if (t > 1) { t = 1; s = Math.min(1, Math.max(0, (b - c) / a)); }
    }
  }
  const x1 = p1x + d1x * s, y1 = p1y + d1y * s, z1 = p1z + d1z * s;
  const x2 = p2x + d2x * t, y2 = p2y + d2y * t, z2 = p2z + d2z * t;
  if (c1) { c1.x = x1; c1.y = y1; c1.z = z1; }
  if (c2) { c2.x = x2; c2.y = y2; c2.z = z2; }
  const dx = x1 - x2, dy = y1 - y2, dz = z1 - z2;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Slope reach. The weapon is swept at a fixed height over the player's own feet, so an enemy standing lower (or higher) on a hillside drops out of
 * the sweep although it stands at arm's length. Returns how far (m) its hit volume is stretched toward the height of the player's feet:
 * > 0 the top goes up (it stands lower), < 0 the bottom goes down (it stands higher). 0 on level ground, so nothing changes there.
 * Bounded by what such an enemy can do to the player in return (enemies._inAttack: from 1.4 m above up to its own height + 0.5 m below) and, for
 * long weapons, by a hillside of 37 deg (at most 1.9 m): no hits on something far below a ledge.
 * dy = player feet - enemy feet, d = horizontal distance, h = height of the enemy.
 */
export function slopeReach(dy, d, h) {
  const hill = d * 0.75, max = Math.max(1.1, hill), far = Math.min(1.9, hill);
  if (dy > 0) return dy <= Math.max(h + 0.5, far) ? Math.min(dy, max) : 0;
  return -dy <= Math.max(1.4, far) ? Math.max(dy, -max) : 0;
}

/**
 * Is there a solid wall between two bodies (a, b: feet)? Used for melee blows in both directions (enemies._attackHit asks it too), only once a blow
 * would land. The blow is stopped when no line gets through: chest to chest, past either shoulder (a post is narrower than that) and over the top
 * (fences, crates, steps and sills are lower). The ground, moving colliders (a whale, gates) and anything one of the two stands inside never stop it.
 */
export function wallBetween(ph, a, b) {
  if (!ph?._near) return false;
  const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
  if (!(d > 0.3)) return false;
  const near = ph._near(a.x, a.z), other = ph._near(b.x, b.z), px = (dz / d) * 0.35, pz = (-dx / d) * 0.35, n = Math.ceil(d / 0.12);
  const list = _walls; list.length = 0;
  for (const src of near === other ? [near] : [near, other]) for (const c of src) {
    if (c.moving || list.includes(c)) continue;
    const r = c.type === 'cyl' ? c.r : c.hx + c.hz;
    if (Math.hypot(c.x - (a.x + b.x) / 2, c.z - (a.z + b.z) / 2) > d / 2 + r + 0.4) continue;
    const top = ph._top(c), bot = ph._bottom(c);
    if (top < Math.min(a.y, b.y) + 1 || bot > Math.max(a.y, b.y) + 1.9) continue;
    if ((a.y < top && a.y + 1.6 > bot && ph._contains(c, a.x, a.z, 0)) || (b.y < top && b.y + 1.6 > bot && ph._contains(c, b.x, b.z, 0))) continue;
    list.push(c);
  }
  if (!list.length) return false;
  for (let k = 0; k < 4; k++) {
    const s = k === 1 ? 1 : k === 2 ? -1 : 0, h = k === 3 ? 1.9 : 1; // chest, right shoulder, left shoulder, over the top
    let hit = false;
    for (let i = 1; i < n && !hit; i++) {
      const t = i / n, x = a.x + dx * t + px * s, z = a.z + dz * t + pz * s, y = a.y + (b.y - a.y) * t + h;
      for (const c of list) if (y < ph._top(c) && y > ph._bottom(c) && ph._contains(c, x, z, 0)) { hit = true; break; }
    }
    if (!hit) return false;
  }
  return true;
}
const _walls = [];

// ------------------------------------------------------------------ constants
const WEAPON_R = 0.25;          // capsule radius of the weapon hitbox (GDD 8.6)
const SWEEP_STEP = 12 * Math.PI / 180;
const EXEC_MOVE_MUL = 1.5;      // motion multiplier of the execution stab (situational x3 applies on top)
const EXEC_DELAY = 0.32;        // seconds from 'player:execute' to the stab frame (matches the avatar pose)
const BLEED_DECAY = 6;          // seconds without a sickle hit before stacks fade
const PARRY_COL = 'rgba(232,238,248,0.85)';

const _c1 = { x: 0, y: 0, z: 0 }, _c2 = { x: 0, y: 0, z: 0 };
const _best = new THREE.Vector3(), _dir = new THREE.Vector3(), _tmp = new THREE.Vector3(), _tip = new THREE.Vector3(), _pt = new THREE.Vector3();

function cssOnce() {
  if (typeof document === 'undefined' || document.getElementById('wf-combat-css')) return;
  const st = document.createElement('style');
  st.id = 'wf-combat-css';
  st.textContent = `
    #wf-combat-fx { position: fixed; inset: 0; pointer-events: none; z-index: 9; overflow: hidden; }
    #wf-combat-fx .wf-flash { position: absolute; inset: 0; opacity: 0; }
    #wf-combat-fx .wf-flash.parry { box-shadow: inset 0 0 0 6px ${PARRY_COL}, inset 0 0 48px rgba(232,238,248,0.35); }
    #wf-combat-fx .wf-flash.hurt { background: radial-gradient(ellipse at center, rgba(0,0,0,0) 45%, rgba(110,14,10,0.55) 100%); }
    #wf-combat-fx .wf-dmg { position: absolute; left: 0; top: 0; font: 600 15px/1 serif; color: #cfc9bb; text-shadow: 0 1px 2px #000, 0 0 6px rgba(0,0,0,0.8); opacity: 0; white-space: nowrap; will-change: transform, opacity; }
    #wf-combat-fx .wf-dmg.big { color: #c98a2e; font-size: 19px; }
    #wf-combat-fx .wf-dmg.back { color: #e8e2d6; }
    #wf-combat-fx .wf-dmg.absorbed { color: #7d8791; font-size: 12px; font-weight: 400; }
    #wf-combat-fx .wf-flash.just { box-shadow: inset 0 0 90px rgba(214,220,228,0.42); }
    #wf-combat-fx .wf-cue { position: absolute; left: 50%; top: 76%; transform: translate(-50%, 0); font: 600 20px/1 serif; letter-spacing: 0.32em; color: #e8e2d6; text-shadow: 0 1px 3px #000, 0 0 12px rgba(0,0,0,0.85); opacity: 0; white-space: nowrap; }
    #wf-combat-fx .wf-cue.warn { top: 82%; font-size: 15px; letter-spacing: 0.2em; color: #a89f8e; }
    /* 보스 체력 막대가 떠 있는 동안: 막대 아래의 빈 띠로 내려간다(위쪽은 누르기 안내와 자막 자리). 긴 기술 안내는 왼쪽 아래 기술 칸보다 위에 있어야 해서 첫 줄이다 */
    #ui:has(.hud-boss.on) ~ #wf-combat-fx .wf-cue { top: calc(100% - 102px + 15px * var(--tb)); }
    #ui:has(.hud-boss.on) ~ #wf-combat-fx .wf-cue.warn { top: calc(100% - 110px); }
    #wf-combat-fx .wf-combo { position: absolute; right: max(500px, 31%); top: 44%; text-align: right; font: 600 14px/1.2 serif; letter-spacing: 0.14em; color: #a89f8e; text-shadow: 0 1px 3px #000, 0 0 10px rgba(0,0,0,0.85); opacity: 0; white-space: nowrap; transform-origin: 100% 50%; }
    #wf-combat-fx .wf-combo b { display: block; font-size: 30px; letter-spacing: 0.04em; color: #e8e2d6; font-weight: 600; }
    #wf-combat-fx .wf-combo.hot b { color: #c98a2e; }
  `;
  document.head.appendChild(st);
}

export const combatSystem = {
  name: 'combat',

  init(game) {
    this.game = game;
    this.bleed = new WeakMap(); // enemy -> { stacks, t }
    this.pendingExec = null;
    this._clock = 0;
    this._hitstopReq = 0; this._shakeReq = [0, 0];
    cssOnce();
    if (typeof document !== 'undefined') {
      this.layer = document.getElementById('wf-combat-fx') || document.createElement('div');
      this.layer.id = 'wf-combat-fx';
      if (!this.layer.parentNode) document.body.appendChild(this.layer);
      this.flashEls = {};
      for (const k of ['parry', 'hurt', 'just']) { const el = document.createElement('div'); el.className = 'wf-flash ' + k; this.layer.appendChild(el); this.flashEls[k] = { el, until: 0 }; }
      this.nums = [];
      for (let i = 0; i < 12; i++) { const el = document.createElement('div'); el.className = 'wf-dmg'; this.layer.appendChild(el); this.nums.push({ el, pos: new THREE.Vector3(), t: 9, life: 0.9, on: false }); }
      this._numI = 0;
      const mk = (cls) => { const el = document.createElement('div'); el.className = cls; this.layer.appendChild(el); return el; };
      this.cueEl = mk('wf-cue'); this.warnEl = mk('wf-cue warn'); this.comboEl = mk('wf-combo');
    }
    this._cue = { t: 9, life: 1 }; this._warn = { t: 9, life: 0.7, last: -9 }; this._comboPop = 0; this._comboShown = -1;
    this._comboCss = ['', '']; // last opacity / transform written to the combo element (the DOM is touched only when they change)
    this.showCombo = true;       // the HUD may set this false and draw 'combat:combo' itself
    this.combo = 0; this._comboT = 0; this._encKills = 0; this._encT = -99; this._perfectFlag = false; this._pendingPoise = null;
    this._kickReq = [0, 0, 0];
    // damage numbers default to on for now (once; the settings toggle still turns them off)
    if (game.settings && !game.settings.dmgNumDefaultOn) { game.settings.damageNumbers = true; game.settings.dmgNumDefaultOn = true; }
    this._last = typeof performance !== 'undefined' ? performance.now() : 0;
    const ev = game.events;
    ev.on('player:execute', (e) => this._queueExecute(e?.target));
    ev.on('player:swing', (e) => {
      const heavy = e?.kind === 'heavy' || e?.kind === 'skill' || !!e?.finisher;
      const id = e?.weapon || game.player.weaponId;
      const pitch = (WEAPONS[id]?.pitch ?? 1) * (1 - 0.12 * (e?.charge || 0)); // 무기 무게에 따른 높낮이(data/weapons.js)
      game.audio?.sfx?.(heavy ? 'swingHeavy' : 'swingLight', { pitch: pitch * (0.95 + Math.random() * 0.1), volume: heavy ? 0.9 : 0.7 });
      if (e?.move?.shock) this._groundShock(e.move);
    });
    ev.on('player:attack', (e) => {
      if (!e?.skill || e.step) return;
      const pitch = e.weapon === 'sickle' ? 1.25 : WEAPONS[e.weapon]?.pitch ?? 1;
      game.audio?.sfx?.('skillStart', { volume: 0.8, pitch });
    });
    ev.on('player:plungedrop', (e) => game.audio?.sfx?.('swingHeavy', { pitch: (WEAPONS[e?.weapon]?.pitch ?? 1) * 0.8, volume: 0.9 }));
    ev.on('player:charged', () => {
      game.audio?.sfx?.('chargeReady', { volume: 0.9 });
      const fx = game.sys.weaponFx;
      if (fx?.tipWorld) fx.burst?.(fx.tipWorld(_pt), 'spark', 5, null);
    });
    ev.on('player:evade', (e) => { if (!e?.just) game.audio?.sfx?.('dodgeCloth', { volume: 0.35, pitch: 1.25 }); });
    ev.on('player:justdodge', (e) => this._onJustDodge(e));
    ev.on('player:parry', (e) => { if (e?.perfect) this._onPerfectParry(e); });
    ev.on('player:hurt', (e) => { if (e && e.dmg > 0) this._comboReset(); });
    ev.on('player:death', () => this._comboReset());
    ev.on('player:skillcd', (e) => this._skillCdWarn(e));
    ev.on('player:nostamina', () => this._staminaWarn());
    ev.on('player:exhausted', () => this._staminaWarn());
  },

  // ---------------------------------------------------------------- helpers
  stats() {
    const d = this.game.sys.stats?.derived;
    const s = this.game.state?.stats || {};
    return { str: d?.str ?? s.str ?? 10, dex: d?.dex ?? s.dex ?? 10, sen: d?.sen ?? s.sen ?? 10, defense: d?.defense };
  },

  weaponAP() {
    const it = this.game.sys.items;
    const v = it?.weaponAP?.();
    if (typeof v === 'number' && isFinite(v)) return v;
    const g = this.game.state?.gear;
    const id = this.game.player.weaponId;
    const lv = g?.weapons?.find?.((w) => w && w.id === id)?.lv ?? 0;
    const s = this.stats();
    return computeAP(id, lv, s.str, s.dex);
  },

  /** The two skills of a weapon, for the rest-site picker and the HUD. */
  weaponSkills(weaponId) {
    const W = WEAPONS[weaponId || this.game?.player?.weaponId];
    if (!W) return [];
    const list = W.skills || (W.skill ? [W.skill] : []);
    const n = this.game?.state?.skillPick?.[W.id] | 0, pick = n > 0 && n < list.length ? n : 0;
    return list.map((S, i) => ({ id: S.id, name: S.name, desc: S.desc, stamina: S.stamina, cd: S.cd || 0, active: i === pick }));
  },

  playerMitigation() {
    let def = this.stats().defense;
    if (def == null) def = this.game.sys.items?.defense?.();
    if (def == null) { const vit = this.game.state?.stats?.vit ?? 10; def = 2 * (vit - 10); }
    return mitigation(def);
  },

  _enemyMit(e, hit) {
    let m = 0;
    if (typeof e.mitigation === 'function') m = +e.mitigation(hit) || 0;
    else if (typeof e.mitigation === 'number') m = e.mitigation;
    else if (typeof e.defense === 'number') m = mitigation(e.defense);
    return m;
  },

  _modify(ctx) { this.game.events.emit('combat:modify', ctx); return ctx; },

  _req(ms, amp, t, kick = 0, dir = null) {
    if (ms > this._hitstopReq) this._hitstopReq = ms;
    if (amp > this._shakeReq[0]) { this._shakeReq[0] = amp; this._shakeReq[1] = t; }
    const K = this._kickReq || (this._kickReq = [0, 0, 0]);
    if (dir && kick > K[2]) { K[0] = dir.x; K[1] = dir.z; K[2] = kick; }
  },

  _flushFeedback() {
    const g = this.game;
    if (this._hitstopReq > 0) { g.hitstop?.(this._hitstopReq); this._hitstopReq = 0; }
    if (this._shakeReq[0] > 0) { this._shake(this._shakeReq[0], this._shakeReq[1]); this._shakeReq[0] = 0; }
    const K = this._kickReq;
    if (K && K[2] > 0) { this._kick(K[0], K[1], K[2]); K[2] = 0; }
  },

  /** Directional camera kick along world (dx, dz); scaled by settings.fxIntensity like the shake. */
  _kick(dx, dz, amp) { const k = this.fxMul(); if (k > 0.01) this.game.rig?.kick?.(dx, dz, amp * k); },

  /** settings.fxIntensity (0..1, screens '연출 강도') scales sap particles and camera shake. */
  fxMul() { const v = this.game?.settings?.fxIntensity; return v == null || !isFinite(+v) ? 1 : Math.min(1, Math.max(0, +v)); },
  _shake(amp, t) { const k = this.fxMul(); if (k > 0.01) this.game.rig?.shake?.(amp * k, t); },

  _isPaperFaction(e) { return !!(e.maleum || e.def?.maleum || e.faction === 'maleum' || e.tags?.includes?.('maleum')); },
  _isMetal(e) { return !!(e.armored || e.material === 'metal' || e.shell || e.def?.armored || e.def?.shield || e.def?.frontShield || e.def?.material === 'metal'); },
  _derived() { return this.game.sys.stats?.derived || null; },
  /** 감응: 자유 탐험에서만 무기 기술 피해에 곱한다(이야기 모드 피해는 그대로). */
  _skillMul(a) {
    if (!a?.skill || this.game.state?.mode !== 'open') return 1;
    const v = +(this._derived()?.skillMul ?? 1);
    return v > 0 && isFinite(v) ? v : 1;
  },

  // ---------------------------------------------------------------- player -> enemies
  fixed(dt, game) {
    this._clock += dt;
    if (this.pendingExec) {
      this.pendingExec.t -= dt;
      if (this.pendingExec.t <= 0) { const tg = this.pendingExec.target; this.pendingExec = null; this._doExecute(tg); }
    }
    if (this.combo > 0) { this._comboT -= dt; if (this._comboT <= 0) this._comboReset(); }
    if (this._pendingPoise) { const q = this._pendingPoise; this._pendingPoise = null; this._addPoise(q.e, q.pd); }
    if (this._drag) this._dragStep(dt);
    const p = game.player, seg = p.weaponSeg, a = p.attack;
    if (a?.move?.ring && a.phase === 'recovery' && a.ringMove !== a.move) { a.ringMove = a.move; this._ringHit(p, a); }
    if (!a || !seg || !seg.active) return;
    if (!a.hitIds) a.hitIds = new Set();
    const E = game.sys.enemies;
    const list = E?.hittables?.();
    if (!list || !list.length) return;
    const b = seg.base, tip0 = seg.hitPrev || seg.prevTip, tip1 = seg.hitTip || seg.tip; // hitTip: the level sweep; tip: the drawn one, which leans with the slope
    // angular sweep from prevTip to tip around base, sampled every ~12 deg
    const ax = tip0.x - b.x, ay = tip0.y - b.y, az = tip0.z - b.z;
    const bx = tip1.x - b.x, by = tip1.y - b.y, bz = tip1.z - b.z;
    const la = Math.hypot(ax, ay, az) || 1, lb = Math.hypot(bx, by, bz) || 1;
    const cosA = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)));
    const steps = Math.max(1, Math.min(10, Math.ceil(Math.acos(cosA) / SWEEP_STEP)));
    const reach = Math.max(la, lb) + WEAPON_R;
    for (let n = 0; n < list.length; n++) {
      const e = list[n];
      if (!e || e.alive === false || a.hitIds.has(e.id) || e.invuln) continue;
      const er = e.hitRadius ?? e.radius ?? 0.5, eh = e.hitHeight ?? e.height ?? 1.8; // hitRadius/hitHeight: small enemies get a hit volume larger than the body
      const hx = e.pos.x - b.x, hz = e.pos.z - b.z;
      if (hx * hx + hz * hz > (reach + er + 0.5) ** 2) continue;
      const level = e.isBoss || e.owner, lean = level ? 0 : slopeReach(p.pos.y - e.pos.y, Math.sqrt(hx * hx + hz * hz), eh);
      const y0 = e.pos.y + Math.min(er, eh / 2) + Math.min(0, lean), y1 = e.pos.y + Math.max(eh - er, eh / 2) + Math.max(0, lean);
      const lim = (WEAPON_R + er) ** 2;
      let best = Infinity;
      for (let k = 0; k <= steps; k++) {
        const s = k / steps;
        _tip.set(ax + (bx - ax) * s, ay + (by - ay) * s, az + (bz - az) * s).normalize().multiplyScalar(la + (lb - la) * s).add(b);
        const d2 = segSegDist2(b.x, b.y, b.z, _tip.x, _tip.y, _tip.z, e.pos.x, y0, e.pos.z, e.pos.x, y1, e.pos.z, _c1, _c2);
        if (d2 < best) { best = d2; _best.set(_c1.x, _c1.y, _c1.z); }
      }
      // outer chord catches thin targets between samples
      const dc = segSegDist2(tip0.x, tip0.y, tip0.z, tip1.x, tip1.y, tip1.z, e.pos.x, y0, e.pos.z, e.pos.x, y1, e.pos.z, _c1, _c2);
      if (dc < best) { best = dc; _best.set(_c1.x, _c1.y, _c1.z); }
      if (best > lim) continue;
      if (!level && wallBetween(game.physics, p.pos, e.pos)) continue; // not through a wall
      if (lean) _best.y = Math.min(Math.max(_best.y, e.pos.y + 0.2), e.pos.y + eh); // sparks and numbers on the body, not on the level blade
      a.hitIds.add(e.id);
      this._hitEnemy(p, a, e, _best);
    }
    this._flushFeedback();
  },

  /** One circle hit around (x, z) at height y: every enemy (a boss once, through its best part) not in a.hitIds. Returns the count. */
  _areaHit(p, a, x, y, z, radius) {
    const list = this.game.sys.enemies?.hittables?.() || [];
    const picks = new Map(); // owner (or the enemy itself) -> { e, s, d }
    const done = new Set();  // already hit by this attack, through whichever part
    for (const e of list) if (e && a.hitIds.has(e.id)) done.add(e.owner || e);
    for (const e of list) {
      if (!e || !e.pos || e.alive === false || e.invuln || done.has(e.owner || e)) continue;
      const er = e.hitRadius ?? e.radius ?? 0.5, eh = e.hitHeight ?? e.height ?? 1.8;
      const d = Math.hypot(e.pos.x - x, e.pos.z - z) - er;
      if (d > radius || e.pos.y > y + 1.8 || e.pos.y + eh < y - 1.2) continue;
      if (!e.isBoss && !e.owner && wallBetween(this.game.physics, p.pos, e.pos)) continue; // not through a wall
      const own = e.owner || e, s = (e.plungeMul || 1) * (e.dmgMul || 1), q = picks.get(own);
      if (!q || s > q.s || (s === q.s && d < q.d)) picks.set(own, { e, s, d });
    }
    let n = 0;
    for (const { e } of picks.values()) {
      a.hitIds.add(e.id);
      const eh = e.hitHeight ?? e.height ?? 1.8;
      _best.set(e.pos.x, Math.min(e.pos.y + eh * 0.7, Math.max(e.pos.y + 0.3, y + 0.9)), e.pos.z);
      if (this._hitEnemy(p, a, e, _best)) n++;
    }
    return n;
  },

  /** 내리찍기 착지: 둘레 radius(m)를 한 번에 친다. 맞은 수를 돌려준다. */
  plungeHit(p, a, radius) {
    const g = this.game, h = a.height || 0, k = Math.min(1, h / 15);
    _pt.set(p.pos.x, p.pos.y + 0.15, p.pos.z);
    g.sys.weaponFx?.burst?.(_pt, 'shock', 18 + Math.round(14 * k), _tmp.set(0, 1, 0));
    g.sys.weaponFx?.burst?.(_pt, 'ash', 10, null);
    g.audio?.sfx?.('groundSlam', { volume: 0.75 + 0.25 * k, pitch: 0.9 + 0.2 * ((p.weapon?.pitch ?? 1) - 1) });
    this._shake(0.12 + 0.1 * k, 0.26);
    g.rig?.kick?.(0, 0, 0, -0.12 * this.fxMul());
    const n = this._areaHit(p, a, p.pos.x, p.pos.y, p.pos.z, radius);
    this._flushFeedback();
    return n;
  },

  /** 내려친 자리에서 퍼지는 고리(move.ring: { r, mul, poise }): 내려친 한 방에 맞지 않은 적만 흔든다. */
  _ringHit(p, a) {
    const g = this.game, R = a.move.ring;
    const x = p.pos.x + Math.sin(p.yaw) * 1.2, z = p.pos.z + Math.cos(p.yaw) * 1.2;
    _pt.set(x, p.pos.y + 0.12, z);
    g.sys.weaponFx?.burst?.(_pt, 'shock', 14, _tmp.set(0, 1, 0));
    g.audio?.sfx?.('groundSlam', { volume: 0.6, pitch: 1.1 });
    this._areaHit(p, { ...a, kind: 'light', finisher: false, counter: false, move: { ...a.move, mul: R.mul, poise: R.poise, finisher: false }, ring: true }, x, p.pos.y, z, R.r);
    this._flushFeedback();
  },

  /** Returns true when the blow landed (false: buried, invulnerable or parried). */
  _hitEnemy(p, a, e, at) {
    const g = this.game;
    const pw = a.ring ? { mul: a.move.mul, poise: a.move.poise, base: a.move.mul } : p.attackPower?.() || { mul: a.move?.mul ?? 1, poise: a.move?.poise ?? 8 };
    const back = isBehind(e.pos.x, e.pos.z, e.yaw || 0, p.pos.x, p.pos.z);
    const W = p.weapon || WEAPONS.pipe;
    // the hit is counted before anything else reads the combo (combat:modify charms, enemy:dead loot, combat:hit)
    const comboPrev = this._comboSnap();
    this._comboHit();
    // bleed (sickle); a move may lay more than one stack (move.bleed)
    let bleedMul = 1, pop = false;
    const bleedPrev = W.bleed ? this.bleed.get(e) : null, bleedSnap = bleedPrev ? { stacks: bleedPrev.stacks, t: bleedPrev.t } : null;
    if (W.bleed) {
      let b = bleedPrev;
      if (!b || this._clock - b.t > BLEED_DECAY) { b = { stacks: 0, t: 0 }; this.bleed.set(e, b); }
      for (let i = Math.max(1, a.move?.bleed | 0); i > 0; i--) {
        const r = bleedStep(b.stacks);
        b.stacks = r.stacks; bleedMul = Math.max(bleedMul, r.mul); pop = pop || r.pop;
      }
      b.t = this._clock;
    }
    _dir.set(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)); else _dir.normalize();
    // weapon skills count as heavy melee hits for receivers (enemy parry / shield / taboo rules); hit.skill names the skill
    const kind = a.kind === 'skill' ? 'heavy' : a.kind, skill = a.skill || null;
    const ctx = this._modify({ src: p, dst: e, kind, skill, weaponId: W.id, back, counter: !!a.counter, mul: 1, poiseMul: 1, incoming: false });
    const hitProbe = { kind, dir: _dir, back, counter: !!a.counter, source: 'player', weaponId: W.id, weaponKind: W.kind };
    // axe vs the shell soldier's raised shield (enemies handles frontShield/axePoise itself)
    const shieldUp = !back && (e.shielded || (e.def?.shield && (e.shieldK ?? 0) > 0.5));
    // conditional bonuses multiply (charge and counter in pw.mul, back x1.5, bleed x1.15, charms / contracts in ctx.mul): cap the product
    const baseMul = pw.base > 0 ? pw.base : (a.move?.mul || pw.mul || 1);
    const bonus = (pw.mul / baseMul) * (back ? 1.5 : 1) * bleedMul * (ctx.mul ?? 1);
    const capK = bonus > 0 ? capBonus(bonus) / bonus : 1;
    const r = hitDamage({ ap: this.weaponAP(), moveMul: pw.mul, back, bleedMul, enemyMit: this._enemyMit(e, hitProbe), boss: !!e.isBoss, extraMul: (ctx.mul ?? 1) * capK * this._skillMul(a), poise: pw.poise, rawPoise: true, poiseMul: ctx.poiseMul * (W.id === 'axe' && shieldUp ? (W.shieldBonus || 1) : 1) });
    let dmg = r.dmg;
    // bleed pop: 8 % of max HP (boss 4 %), capped at weapon AP x 2.5 so it scales with the build, not with the target's health
    if (pop) dmg += bleedPopDamage(e.hpMax || e.hp || 100, !!e.isBoss, this.weaponAP());
    // dmg is final (back x1.5, counter, boss x0.85 applied here); poiseDmg is the raw move value (receiver applies back x1.5).
    const hit = { dmg, poiseDmg: r.poise, kind, skill, tier: feelTier(a), dir: _dir.clone(), back, counter: !!a.counter, source: 'player', attacker: p, weaponId: W.id, weaponKind: W.kind, bleedPop: pop, pos: at.clone(), bossReduced: !!e.isBoss, swing: a.hitIds || null };
    const res = this._apply(e, hit);
    if (res.ignored || res.parried) { // buried / intro / invulnerable / enemy parry: the receiver plays its own feedback; nothing landed
      this._comboRestore(comboPrev);
      if (W.bleed) { const b = this.bleed.get(e); if (b) { if (bleedSnap) { b.stacks = bleedSnap.stacks; b.t = bleedSnap.t; } else b.stacks = 0; } }
      return false;
    }
    // what the target really lost (shield affix, raised shields, shells...): numbers and events show this, not the value sent
    const applied = res.applied, absorbed = !res.killed && applied < dmg * 0.5;
    // feedback: tier (light / finisher / heavy / charged / skill) x weapon feel
    const F = TUNING.combat.feel, wf = W.feel || {};
    const tier = feelTier(a), T = F[tier] || F.light;
    const heavy = tier !== 'light';
    let stop = T.stop * (wf.stop ?? 1) + (a.counter ? (F.counterBonusStop || 0) : 0);
    let amp = T.amp * (wf.shake ?? 1), st = T.t, kick = T.kick * (wf.shake ?? 1);
    // knockback scales with the tier, the weapon and the move; an enemy that holds its ground (armor) barely moves
    let knock = 0;
    if (e.vel && typeof e.vel.x === 'number' && !e.isBoss && !res.blocked) {
      const moved = res.killed || res.broke || e.state === 'stagger' || e.broken;
      knock = (T.knock || 0) * (wf.knock ?? 1) * (a.move?.knock ?? 1) * (back ? 1.2 : 1) * (moved ? 1 : 0.25);
      // harpoon '끌어 베기': the barb drags the target to the player's feet instead of knocking it away
      const pull = a.move?.pull || 0;
      if (pull > 0) { knock = 0; if (!res.killed) this._startDrag(e, p, pull); }
      e.vel.x += _dir.x * knock; e.vel.z += _dir.z * knock;
    }
    const fx = g.sys.weaponFx;
    const nBig = tier === 'charged' || tier === 'skill' ? 7 : heavy ? 4 : 0;
    if (this._isPaperFaction(e)) { fx?.burst?.(at, 'paper', 7 + nBig, _dir); fx?.burst?.(at, 'ash', 3, _dir); }
    else { fx?.burst?.(at, 'sap', 6 + Math.floor(Math.random() * 5) + nBig, _dir); fx?.burst?.(at, 'ash', 3, _dir); } // sap count scaled by fxIntensity in the pool
    if (a.counter) fx?.burst?.(at, 'spark', a.counterKind === 'parry' ? 6 : 10, _dir);
    if (pop) fx?.burst?.(at, 'sap', 16, _tmp.set(0, 1, 0));
    const metal = this._isMetal(e) || res.blocked;
    const wPitch = W.hitPitch ?? 1;
    const hitPitch = wPitch * (0.92 + Math.random() * 0.16) * (tier === 'charged' ? 0.85 : 1);
    g.audio?.sfx?.(metal ? 'hitMetal' : 'hitFlesh', { volume: heavy ? 1 : 0.8, pitch: hitPitch, heavy });
    if (pop) g.audio?.sfx?.('hitFlesh', { volume: 1, pitch: 0.7, delay: 0.04 });
    // kill: a little extra on every kill, the full finisher on the last enemy of a group
    let last = false;
    if (res.killed) {
      const K = F.kill;
      stop += K.stop; amp = Math.max(amp, K.amp); st = Math.max(st, K.t); kick += K.kick;
      g.audio?.sfx?.('kill', { volume: 0.9, pitch: wPitch });
      last = this._countKill(e, p);
    }
    this._req(stop, amp, st, kick, _dir);
    if (last) this._lastKill(e, at, _dir);
    this._number(at, applied, absorbed ? 'absorbed' : back ? 'back' : heavy ? 'big' : '');
    g.events.emit('combat:hit', { src: p, dst: e, dmg: applied, rawDmg: dmg, absorbed, poise: r.poise, kind, back, counter: !!a.counter, killed: !!res.killed, broke: !!res.broke, pos: at, bleedPop: pop, tier, knock, skill, finisher: tier === 'finisher', charged: tier === 'charged' });
    if (res.killed) g.events.emit('combat:kill', { src: p, dst: e, kind: e.kind, execute: false, last });
    return true;
  },

  // ---------------------------------------------------------------- combo counter / kill finisher / cues
  _comboSnap() { return { combo: this.combo, t: this._comboT }; },

  /** A counted blow turned out not to land (target buried / invulnerable / it parried): put the count back. */
  _comboRestore(s) {
    if (!s || this.combo === s.combo) return;
    this.combo = s.combo; this._comboT = s.t;
    this.game.events.emit('combat:combo', { count: this.combo });
  },

  _comboHit() {
    this.combo++;
    this._comboT = TUNING.combat.comboReset;
    this._comboPop = 1;
    this.game.events.emit('combat:combo', { count: this.combo });
  },

  _comboReset() {
    if (!this.combo) return;
    this.combo = 0; this._comboT = 0;
    this.game.events.emit('combat:combo', { count: 0 });
  },

  /** Count a kill for the current encounter; true when it was the last hostile of a group (2+ kills in a row, or an elite). */
  _countKill(e, p) {
    if (this._clock - this._encT > 12) this._encKills = 0;
    this._encKills++; this._encT = this._clock;
    if (e.isBoss) return false; // bosses stage their own deaths
    const list = this.game.sys.enemies?.hittables?.() || [];
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (!o || o === e || o.alive === false || o.hidden || o.friendly || !o.pos) continue;
      if (!(o.aggro || o.isBoss)) continue;
      const dx = o.pos.x - p.pos.x, dz = o.pos.z - p.pos.z;
      if (dx * dx + dz * dz < 25 * 25) return false;
    }
    return this._encKills >= 2 || !!e.isElite;
  },

  _lastKill(e, at, dir) {
    const g = this.game, L = TUNING.combat.feel.lastKill;
    g.hitstop?.(L.stop, L.slowMul, L.slowSec);
    this._shake(L.amp, L.t);
    this._kick(dir.x, dir.z, L.kick);
    if (this.fxMul() > 0.35) g.rig?.punchZoom?.(L.zoom);
    g.sys.weaponFx?.burst?.(at, 'amber', 18, _tmp.set(0, 1, 0));
    g.sys.weaponFx?.burst?.(at, 'ash', 10, dir);
    g.audio?.sfx?.('finisher', { volume: 0.9 });
    const kills = this._encKills;
    this._encKills = 0;
    g.events.emit('combat:finisher', { dst: e, kills });
  },

  /** Drag a hooked target toward the player: up to `dist` m (elites / big bodies 40 %), never closer than arm's length. */
  _startDrag(e, p, dist) {
    const gap = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) - (e.radius ?? 0.5) - 1.3;
    const len = Math.min(dist * (e.isElite || (e.radius ?? 0.5) > 0.9 ? 0.4 : 1), gap);
    if (!(len > 0.2)) return;
    this._drag = { e, id: e.id, left: len, speed: len / 0.2 };
  },

  _dragStep(dt) {
    const D = this._drag, e = D.e, p = this.game.player;
    if (!e || e.alive === false || e.id !== D.id || e.inUse === false || !p) { this._drag = null; return; }
    const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z, d = Math.hypot(dx, dz);
    const step = Math.min(D.left, D.speed * dt, Math.max(0, d - (e.radius ?? 0.5) - 1.3));
    if (step <= 1e-4) { this._drag = null; return; }
    e.pos.x += (dx / d) * step; e.pos.z += (dz / d) * step;
    if (e.vel) { e.vel.x = 0; e.vel.z = 0; }
    D.left -= step;
    if (D.left <= 1e-3) this._drag = null;
  },

  /** Axe '땅 찍기' second stage: dust ring and thud at the impact point, whether or not anything is hit. */
  _groundShock(move) {
    const g = this.game, p = g.player;
    _pt.set(p.pos.x + Math.sin(p.yaw) * 1.2, p.pos.y + 0.15, p.pos.z + Math.cos(p.yaw) * 1.2);
    g.sys.weaponFx?.burst?.(_pt, 'shock', 26, _tmp.set(0, 1, 0));
    g.sys.weaponFx?.burst?.(_pt, 'ash', 12, null);
    g.audio?.sfx?.('groundSlam', { volume: 1 });
    this._shake(0.18, 0.28);
    g.rig?.kick?.(0, 0, 0, -0.12 * this.fxMul()); // camera drops with the blow
    if (p.noise != null) p.noise = Math.max(p.noise, 26);
  },

  _onJustDodge(e) {
    const g = this.game, p = g.player, J = TUNING.combat.justDodge;
    g.hitstop?.(30, J.slowMul, J.slowSec);
    g.audio?.sfx?.('justDodge', { volume: 1 });
    this.flash('just', 220);
    if (this.fxMul() > 0.35) g.rig?.punchZoom?.(-4);
    _pt.set(p.pos.x, p.pos.y + 1.0, p.pos.z);
    g.sys.weaponFx?.burst?.(_pt, 'ash', 14, null);
    g.sys.weaponFx?.burst?.(_pt, 'spark', 6, null);
    this._showCue('완벽 회피');
    g.events.emit('combat:justdodge', { attacker: e?.attacker || null });
  },

  _onPerfectParry(e) {
    const g = this.game, p = g.player, C = TUNING.combat, T = C.feel.perfectParry;
    this._perfectFlag = true; // hitPlayer skips the plain parry sound / hit-stop for this one
    const at = e?.attacker, hit = e?.hit;
    _tmp.set(0, 0, 0);
    if (hit?.dir) _tmp.set(-hit.dir.x, 0, -hit.dir.z); else _tmp.set(Math.sin(p.yaw), 0, Math.cos(p.yaw));
    _best.set(p.pos.x, p.pos.y + 1.25, p.pos.z).addScaledVector(_tmp, 0.55);
    const fx = g.sys.weaponFx;
    fx?.burst?.(_best, 'spark', 26, _tmp);
    fx?.burst?.(_best, 'amber', 10, _tmp);
    g.audio?.sfx?.('perfectParry', { volume: 1 });
    g.hitstop?.(T.stop);
    this._shake(T.amp, T.t);
    this._kick(_tmp.x, _tmp.z, T.kick);
    this.flash('parry', 160);
    this._showCue('완벽 방어');
    // extra poise on the attacker (after enemies.onParried has run); projectiles keep their own small chip
    if (at && !(hit?.proj || hit?.projPos)) this._pendingPoise = { e: at, pd: C.perfectParryPoise };
    g.events.emit('combat:perfectparry', { attacker: at || null });
  },

  /** Poise damage without a hit (perfect parry bonus). */
  _addPoise(e, pd) {
    if (!e || e.alive === false || e.broken || !(pd > 0)) return;
    if (typeof e.addParryPoise === 'function') { e.addParryPoise(pd); return; }
    if (e.isBoss) {
      if (!Number.isFinite(e.poise) || !Number.isFinite(e.poiseMax)) return;
      e.poise += pd; e.poiseIdle = 0;
      if (e.poise >= e.poiseMax && typeof e.enterBroken === 'function') e.enterBroken();
      return;
    }
    const p = this.game.player;
    _dir.set(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(0, 0, 1); else _dir.normalize();
    this._apply(e, { dmg: 0, poiseDmg: pd, kind: 'parry', dir: _dir.clone(), back: false, counter: false, source: 'parry', attacker: p, bossReduced: true });
  },

  _staminaWarn() {
    const t = now();
    if (t - this._warn.last < 600) return;
    this._warn.last = t; this._warn.t = 0; this._warn.life = 0.7;
    this.game.audio?.sfx?.('staminaEmpty', { volume: 0.8 });
    if (this.warnEl) this.warnEl.textContent = '기력 부족';
  },

  _skillCdWarn(e) {
    const t = now();
    if (t - this._warn.last < 600 || !this.warnEl) return;
    this._warn.last = t; this._warn.t = 0; this._warn.life = 0.7;
    this.game.audio?.sfx?.('staminaEmpty', { volume: 0.5, pitch: 1.3 });
    this.warnEl.textContent = `무기 기술 준비 중 · ${Math.max(1, Math.ceil(e?.left || 0))}초`;
  },

  /** Small line when the weapon in hand (or the picked skill) changes: the skill name and how to use it. */
  _skillHint(weaponId) {
    const S = this.game.player?.skill || WEAPONS[weaponId]?.skill;
    if (!S || !this.warnEl) return;
    const code = this.game.input?.bindings?.weaponSkill?.[0] || '';
    const key = code.replace(/^Key|^Digit/, '');
    this._warn.t = 0; this._warn.life = 3.2;
    this.warnEl.textContent = `무기 기술 · ${S.name} · 막기를 누른 채 강공격${key ? `, 또는 ${key}` : ''}`;
  },

  _showCue(text) {
    this._cue.t = 0;
    if (this.cueEl) this.cueEl.textContent = text;
  },

  /** Send a hit to its receiver. res.applied = HP the target really lost (falls back to hit.dmg when it cannot be read). */
  _apply(e, hit) {
    const E = this.game.sys.enemies;
    // boss parts forward to their owner: read the health pool that actually changes
    const pool = Number.isFinite(e.hp) ? e : (e.owner && Number.isFinite(e.owner.hp) ? e.owner : null);
    const hp0 = pool ? pool.hp : NaN;
    let res = E?.applyHit?.(e, hit);
    if (!res) {
      if (typeof e.applyHit === 'function') res = e.applyHit(hit);
      else if (typeof e.hp === 'number') { e.hp -= hit.dmg; res = { killed: e.hp <= 0, broke: false }; if (res.killed) e.alive = false; }
    }
    res = res || { killed: false, broke: false };
    if (res.applied == null) {
      let lost = pool && Number.isFinite(pool.hp) ? hp0 - pool.hp : NaN;
      // a kill may clamp or recycle the pool: never show less than was needed, never more than was sent
      if (res.killed) lost = Number.isFinite(lost) && lost > 0 ? Math.min(hit.dmg, Math.max(lost, Math.min(hp0, hit.dmg))) : Math.min(hit.dmg, Number.isFinite(hp0) && hp0 > 0 ? hp0 : hit.dmg);
      res.applied = Number.isFinite(lost) && lost >= 0 && lost <= hit.dmg + 1e-6 ? Math.round(lost * 10) / 10 : hit.dmg;
    }
    return res;
  },

  // ---------------------------------------------------------------- execution (꺾기)
  _queueExecute(target) {
    if (!target) return;
    this.pendingExec = { target, t: EXEC_DELAY };
  },

  /** Public: execute a broken target right now. */
  execute(target) { this._doExecute(target); },

  _doExecute(target) {
    const g = this.game, p = g.player;
    if (!target || target.alive === false || p.state === 'dead') return;
    _dir.set(target.pos.x - p.pos.x, 0, target.pos.z - p.pos.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)); else _dir.normalize();
    this._comboHit(); // counted first, like any other blow
    // charm / trait execution bonuses (stats.derived.executeMul) arrive through combat:modify — they are not applied again here
    const ctx = this._modify({ src: p, dst: target, kind: 'execute', weaponId: p.weaponId, back: false, counter: false, mul: 1, poiseMul: 1, incoming: false });
    const probe = { kind: 'execute', dir: _dir, back: false, source: 'player', execute: true };
    const wMul = +(p.weapon || WEAPONS[p.weaponId])?.executeMul || 1; // the pipe is the execution tool
    const r = hitDamage({ ap: this.weaponAP(), moveMul: EXEC_MOVE_MUL * wMul, execute: true, enemyMit: this._enemyMit(target, probe), boss: !!target.isBoss, extraMul: capBonus(ctx.mul ?? 1), poise: 0 });
    _pt.set(target.pos.x, target.pos.y + Math.min(4, (target.height ?? 1.8) * 0.55), target.pos.z);
    const hit = { dmg: r.dmg, poiseDmg: 0, kind: 'execute', execute: true, dir: _dir.clone(), back: false, counter: false, source: 'player', attacker: p, weaponId: p.weaponId, pos: _pt.clone(), bossReduced: !!target.isBoss };
    const res = this._apply(target, hit);
    const H = g.TUNING?.combat?.hitstop || {};
    g.hitstop?.(H.execute ?? 160, 0.3, 0.4);
    this._shake(0.2, 0.3);
    this._kick(_dir.x, _dir.z, 0.24);
    if (this.fxMul() > 0.35) g.rig?.punchZoom?.(-8);
    g.sys.weaponFx?.burst?.(_pt, 'amber', 26, _tmp.set(0, 1, 0));
    g.sys.weaponFx?.burst?.(_pt, 'sap', 10, _dir);
    g.audio?.sfx?.('execute', { volume: 1 });
    this._number(_pt, res.applied ?? r.dmg, 'big');
    g.events.emit('combat:hit', { src: p, dst: target, dmg: res.applied ?? r.dmg, rawDmg: r.dmg, poise: 0, kind: 'execute', back: false, counter: false, killed: !!res.killed, broke: false, pos: _pt });
    g.events.emit('combat:execute', { target, dmg: r.dmg, killed: !!res.killed });
    if (res.killed) g.events.emit('combat:kill', { src: p, dst: target, kind: target.kind, execute: true });
  },

  // ---------------------------------------------------------------- enemies -> player
  hitPlayer(attacker, atk = {}) {
    const g = this.game, p = g.player;
    if (!p || p.state === 'dead') return { result: 'ignored', dmg: 0 };
    // 자유 탐험: 대화나 창(책·쉼터 메뉴·상점)이 열려 있는 동안에는 맞지 않는다
    if (g.state?.mode === 'open' && (g.ui?.modalOpen || p.lockReason === 'dialog')) return { result: 'ignored', dmg: 0 };
    const ctx = this._modify({ src: attacker, dst: p, kind: atk.kind, mul: 1, poiseMul: 1, incoming: true, atk });
    // stats.derived.enemyDmgMul (trait '관측 대상', cycle scaling) arrives through combat:modify — it is not applied again here
    const raw = (+atk.dmg || 0) * (ctx.mul ?? 1);
    const dmg = raw * (1 - this.playerMitigation());
    // projectiles (boss letters / ledger scales / discs) carry their own world position (atk.projPos, from bosses.dealPlayer):
    // direction and the player's front test use the projectile, while attacker stays the owner (kill credit, events).
    const pp = atk.projPos;
    const isProj = !!(atk.proj || pp);
    const src = pp && Number.isFinite(+pp.x) && Number.isFinite(+pp.z) ? { pos: pp } : attacker;
    const dir = new THREE.Vector3();
    if (src?.pos) dir.set(p.pos.x - src.pos.x, 0, p.pos.z - src.pos.z);
    if (dir.lengthSq() < 1e-6) dir.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw)); else dir.normalize();
    const hit = {
      dmg, poiseDmg: (atk.poiseDmg ?? 10) * (ctx.poiseMul ?? 1), unparryable: !!atk.unparryable, knockdown: !!atk.knockdown,
      attacker, facingSrc: src, dir, kind: atk.kind || 'melee', id: atk.id, atkId: atk.id, attackId: atk.id, enemyKind: attacker?.kind ?? attacker?.bossId, isBoss: !!(attacker?.isBoss || atk.boss), grab: !!atk.grab, raw, proj: isProj, projPos: pp || null,
    };
    this._perfectFlag = false;
    let r = p.receiveHit?.(hit) || { result: 'ignored', dmg: 0 };
    if (typeof r === 'string') r = { result: r, dmg: r === 'hit' || r === 'knockdown' || r === 'dead' ? dmg : 0 };
    const C = g.TUNING?.combat?.hitstop || {};
    const fx = g.sys.weaponFx;
    _pt.set(p.pos.x, p.pos.y + 1.25, p.pos.z);
    switch (r.result) {
      case 'parry': {
        _tmp.set(-dir.x, 0, -dir.z);
        _best.copy(_pt).addScaledVector(_tmp, 0.55);
        const perfect = this._perfectFlag; this._perfectFlag = false;
        if (!perfect) { // a perfect parry already played its own, bigger feedback (player:parry {perfect})
          fx?.burst?.(_best, 'spark', 12, _tmp);
          g.audio?.sfx?.('parry', { volume: 1 });
          g.hitstop?.(C.parry ?? 80);
          this._shake(0.08, 0.12);
          this._kick(_tmp.x, _tmp.z, 0.07);
          this.flash('parry');
        }
        // projectile parry: no full onParried (+30 boss poise, act cancel); only a small, rate-limited poise chip
        if (isProj) this._projParryPoise(attacker);
        // enemies.onParried forwards to boss entities (e.isBoss -> e.onParried()); without enemies, call the attacker directly
        else if (g.sys.enemies?.onParried) g.sys.enemies.onParried(attacker);
        else attacker?.onParried?.();
        g.events.emit('combat:parry', { attacker, atk });
        break;
      }
      case 'block': {
        _tmp.set(-dir.x, 0, -dir.z);
        _best.copy(_pt).addScaledVector(_tmp, 0.5);
        fx?.burst?.(_best, 'spark', 4, _tmp);
        g.audio?.sfx?.('guardBlock', { volume: 0.9 });
        this._shake(0.05, 0.1);
        break;
      }
      case 'guardbreak': {
        g.audio?.sfx?.('guardBlock', { volume: 1, pitch: 0.7 });
        g.audio?.sfx?.('hitMetal', { volume: 0.8, pitch: 0.75 });
        g.hitstop?.(C.hurt ?? 70);
        this._shake(0.12, 0.2);
        this._kick(dir.x, dir.z, 0.14);
        fx?.burst?.(_pt, 'spark', 6, dir);
        break;
      }
      case 'hit': case 'knockdown': case 'dead': {
        // heavy boss hit (GDD 8.7): atk.kind 'bossHeavy' or atk.heavy from bosses; big knockdowns from bosses too
        const isBoss = !!(attacker?.isBoss || atk.boss);
        const big = atk.kind === 'bossHeavy' || (isBoss && (atk.heavy || atk.knockdown || (atk.poiseDmg ?? 0) >= 30));
        g.hitstop?.(big ? (C.bossHeavy ?? 110) : (C.hurt ?? 70));
        this._shake(big ? 0.3 : 0.15, big ? 0.35 : 0.2);
        this._kick(dir.x, dir.z, big ? 0.26 : 0.12);
        this.flash('hurt');
        fx?.burst?.(_pt, 'sap', 8, dir);
        fx?.burst?.(_pt, 'ash', 3, dir);
        g.audio?.sfx?.('hitFlesh', { volume: 1, pitch: 0.85 });
        g.audio?.sfx?.('hurt', { volume: 0.6 });
        break;
      }
      case 'dodge': break; // whoosh comes from 'player:evade'
      default: break;
    }
    g.events.emit('combat:hit', { src: attacker, dst: p, dmg: r.dmg || 0, poise: hit.poiseDmg, kind: hit.kind, back: false, counter: false, killed: r.result === 'dead', broke: r.result === 'guardbreak', pos: _pt, result: r.result, atk });
    return r;
  },

  // Parrying a projectile: at most PROJ_PARRY_POISE per PROJ_PARRY_CD seconds per owner (bullet-hell waves must not farm breaks).
  _projParryPoise(owner) {
    if (!owner || owner.alive === false || owner.broken) return;
    const t = Number.isFinite(owner.time) ? owner.time : now() / 1000;
    const last = owner._projParryAt;
    if (Number.isFinite(last) && t >= last && t - last < PROJ_PARRY_CD) return;
    owner._projParryAt = t;
    if (typeof owner.addParryPoise === 'function') { owner.addParryPoise(PROJ_PARRY_POISE); return; }
    if (!owner.isBoss || !Number.isFinite(owner.poise) || !Number.isFinite(owner.poiseMax)) return;
    owner.poise += PROJ_PARRY_POISE;
    owner.poiseIdle = 0;
    if (owner.poise >= owner.poiseMax && typeof owner.enterBroken === 'function') owner.enterBroken();
  },

  // ---------------------------------------------------------------- screen feedback
  flash(kind, ms = 80) {
    const f = this.flashEls?.[kind];
    if (!f) return;
    f.until = now() + ms;
    f.el.style.transition = 'none';
    f.el.style.opacity = '1';
  },

  _number(pos, dmg, cls) {
    // the HUD (A6) draws damage numbers from 'combat:hit' when it is present; ours are the fallback only
    if (!this.nums || !this.game.settings?.damageNumbers || this.game.sys?.hud?._damageNumber) return;
    const n = this.nums[this._numI]; this._numI = (this._numI + 1) % this.nums.length;
    n.pos.copy(pos); n.pos.y += 0.3; n.t = 0; n.on = true; n.dx = (Math.random() - 0.5) * 30;
    n.el.textContent = String(dmg > 0 ? Math.max(1, Math.round(dmg)) : 0);
    n.el.className = 'wf-dmg' + (cls ? ' ' + cls : '');
  },

  update(dt, game) {
    const t = now();
    const raw = Math.min(0.1, Math.max(0, (t - this._last) / 1000));
    this._last = t;
    if (this.flashEls) for (const k in this.flashEls) {
      const f = this.flashEls[k];
      if (f.until && t >= f.until) { f.el.style.transition = 'opacity 0.12s linear'; f.el.style.opacity = '0'; f.until = 0; }
    }
    this._updateCues(raw, game);
    if (this.nums) {
      const cam = game.camera, w = window.innerWidth, h = window.innerHeight;
      for (const n of this.nums) {
        if (!n.on) continue;
        n.t += raw;
        if (n.t >= n.life || game.mode === 'title') { n.on = false; n.el.style.opacity = '0'; continue; }
        _tmp.copy(n.pos).project(cam);
        if (_tmp.z > 1) { n.el.style.opacity = '0'; continue; }
        const x = (_tmp.x * 0.5 + 0.5) * w + n.dx * n.t, y = (-_tmp.y * 0.5 + 0.5) * h - 36 * n.t;
        n.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
        n.el.style.opacity = String(Math.min(1, (n.life - n.t) / 0.3));
      }
    }
  },

  _updateCues(raw, game) {
    if (!this.cueEl) return;
    const play = game.mode === 'play';
    const wid = game.player?.weaponId;
    const sid = wid ? wid + ':' + (game.player.skill?.id || '') : '';
    if (play && wid && sid !== this._hintWeapon) { const first = this._hintWeapon === undefined; this._hintWeapon = sid; if (!first) this._skillHint(wid); }
    const c = this._cue;
    if (c.t < c.life) {
      c.t += raw;
      const k = c.t / c.life;
      this.cueEl.style.opacity = !play || k >= 1 ? '0' : String(Math.min(1, k * 8, (1 - k) * 3).toFixed(2));
      this.cueEl.style.letterSpacing = (0.32 + 0.1 * Math.min(1, k * 2)).toFixed(3) + 'em';
    }
    const w = this._warn;
    if (w.t < w.life) {
      w.t += raw;
      const k = w.t / w.life;
      this.warnEl.style.opacity = !play || k >= 1 ? '0' : String(Math.min(1, w.t * 14, (w.life - w.t) * 4).toFixed(2));
    }
    // running hit counter ('연속 타격'): shown from 3 hits, fades with the reset timer
    const n = this.showCombo && play && this.combo >= 3 ? this.combo : 0;
    if (n !== this._comboShown) {
      this._comboShown = n;
      if (n) { this.comboEl.innerHTML = `<b>${n}</b>연속 타격`; this.comboEl.classList.toggle('hot', n >= 10); }
      else { this.comboEl.style.opacity = '0'; this._comboCss[0] = '0'; }
    }
    if (n) {
      // style strings are written only when they change (steady state: no DOM writes at all)
      this._comboPop = Math.max(0, this._comboPop - raw * 7);
      const op = Math.min(1, this._comboT / 0.6).toFixed(2), tf = this._comboPop > 0.004 ? `scale(${(1 + 0.22 * this._comboPop).toFixed(2)})` : 'none';
      if (op !== this._comboCss[0]) { this._comboCss[0] = op; this.comboEl.style.opacity = op; }
      if (tf !== this._comboCss[1]) { this._comboCss[1] = tf; this.comboEl.style.transform = tf; }
    }
  },

  _resetFeel() {
    if (this.combo) { this.combo = 0; this.game?.events?.emit?.('combat:combo', { count: 0 }); }
    this._comboT = 0; this._encKills = 0; this._pendingPoise = null; this._perfectFlag = false; this._drag = null;
    this.game?.player?.resetCombat?.(); // counter window, parry, skill cooldown, buffered input do not survive a load / new game
  },
  onNewGame() { this.pendingExec = null; this.bleed = new WeakMap(); this._resetFeel(); },
  onLoad() { this.pendingExec = null; this.bleed = new WeakMap(); this._resetFeel(); },
};

function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
