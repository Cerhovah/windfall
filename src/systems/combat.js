// combat (A2): player weapon sweep vs enemy capsules, damage formula, poise, hit feedback, execution.
// GDD 8.6 (hitbox), 8.7 (hitstop/shake), 8.8 (damage), 8.9 (poise), 3.1/3.5 (VFX language).
//
// API (game.sys.combat):
//   fixed(dt)                 sweeps player.weaponSeg against game.sys.enemies.hittables()
//   hitPlayer(attacker, atk)  enemy/boss attack connected. atk: { id, dmg, poiseDmg, unparryable, knockdown, kind, heavy? }
//   execute(target)           called from 'player:execute' (damage lands on the stab frame)
//   flash(kind)               'parry' | 'hurt' screen-edge flash (0.08 s)
//   weaponAP(), playerMitigation(), fxMul() (settings.fxIntensity)
// Hits sent to enemies.applyHit: { dmg (final: back x1.5, counter, boss x0.85 applied), poiseDmg (raw move value),
//   kind 'light'|'heavy'|'run'|'roll'|'execute', dir, back, counter, source:'player', attacker, bossReduced }.
// hitPlayer returns the player.receiveHit result object { result, dmg }; atk.kind 'bossHeavy' / atk.heavy = heavy boss hit.
//   atk.proj / atk.projPos (projectile world pos): hit.dir and hit.facingSrc come from the projectile; hit.attacker stays the owner.
//   A projectile parry does not call enemies.onParried; it gives the owner a small rate-limited poise chip instead.
// Events: combat:hit {src,dst,dmg,poise,kind,back,counter,killed,broke,pos,result?}, combat:parry {attacker,atk},
//         combat:execute {target,dmg,killed}, combat:kill {src,dst,kind,execute}
// Hook for contracts/charms/traits: 'combat:modify' {src,dst,kind,mul,poiseMul,incoming} — listeners may scale mul/poiseMul.
import * as THREE from 'three';
import { WEAPONS } from '../data/weapons.js';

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
      for (const k of ['parry', 'hurt']) { const el = document.createElement('div'); el.className = 'wf-flash ' + k; this.layer.appendChild(el); this.flashEls[k] = { el, until: 0 }; }
      this.nums = [];
      for (let i = 0; i < 12; i++) { const el = document.createElement('div'); el.className = 'wf-dmg'; this.layer.appendChild(el); this.nums.push({ el, pos: new THREE.Vector3(), t: 9, life: 0.9, on: false }); }
      this._numI = 0;
    }
    this._last = typeof performance !== 'undefined' ? performance.now() : 0;
    const ev = game.events;
    ev.on('player:execute', (e) => this._queueExecute(e?.target));
    ev.on('player:swing', (e) => {
      const heavy = e?.kind === 'heavy';
      const id = e?.weapon || game.player.weaponId;
      const pitch = id === 'axe' ? 0.8 : id === 'sickle' ? 1.2 : id === 'harpoon' ? 0.92 : 1;
      game.audio?.sfx?.(heavy ? 'swingHeavy' : 'swingLight', { pitch: pitch * (0.95 + Math.random() * 0.1), volume: heavy ? 0.9 : 0.7 });
    });
    ev.on('player:evade', () => game.audio?.sfx?.('dodgeCloth', { volume: 0.35, pitch: 1.25 }));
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

  _req(ms, amp, t) {
    if (ms > this._hitstopReq) this._hitstopReq = ms;
    if (amp > this._shakeReq[0]) { this._shakeReq[0] = amp; this._shakeReq[1] = t; }
  },

  _flushFeedback() {
    const g = this.game;
    if (this._hitstopReq > 0) { g.hitstop?.(this._hitstopReq); this._hitstopReq = 0; }
    if (this._shakeReq[0] > 0) { this._shake(this._shakeReq[0], this._shakeReq[1]); this._shakeReq[0] = 0; }
  },

  /** settings.fxIntensity (0..1, screens '연출 강도') scales sap particles and camera shake. */
  fxMul() { const v = this.game?.settings?.fxIntensity; return v == null || !isFinite(+v) ? 1 : Math.min(1, Math.max(0, +v)); },
  _shake(amp, t) { const k = this.fxMul(); if (k > 0.01) this.game.rig?.shake?.(amp * k, t); },

  _isPaperFaction(e) { return !!(e.maleum || e.def?.maleum || e.faction === 'maleum' || e.tags?.includes?.('maleum')); },
  _isMetal(e) { return !!(e.armored || e.material === 'metal' || e.shell || e.def?.armored || e.def?.shield || e.def?.frontShield || e.def?.material === 'metal'); },
  _derived() { return this.game.sys.stats?.derived || null; },

  // ---------------------------------------------------------------- player -> enemies
  fixed(dt, game) {
    this._clock += dt;
    if (this.pendingExec) {
      this.pendingExec.t -= dt;
      if (this.pendingExec.t <= 0) { const tg = this.pendingExec.target; this.pendingExec = null; this._doExecute(tg); }
    }
    const p = game.player, seg = p.weaponSeg, a = p.attack;
    if (!a || !seg || !seg.active) return;
    if (!a.hitIds) a.hitIds = new Set();
    const E = game.sys.enemies;
    const list = E?.hittables?.();
    if (!list || !list.length) return;
    const b = seg.base;
    // angular sweep from prevTip to tip around base, sampled every ~12 deg
    const ax = seg.prevTip.x - b.x, ay = seg.prevTip.y - b.y, az = seg.prevTip.z - b.z;
    const bx = seg.tip.x - b.x, by = seg.tip.y - b.y, bz = seg.tip.z - b.z;
    const la = Math.hypot(ax, ay, az) || 1, lb = Math.hypot(bx, by, bz) || 1;
    const cosA = Math.max(-1, Math.min(1, (ax * bx + ay * by + az * bz) / (la * lb)));
    const steps = Math.max(1, Math.min(10, Math.ceil(Math.acos(cosA) / SWEEP_STEP)));
    const reach = Math.max(la, lb) + WEAPON_R;
    for (let n = 0; n < list.length; n++) {
      const e = list[n];
      if (!e || e.alive === false || a.hitIds.has(e.id) || e.invuln) continue;
      const er = e.radius ?? 0.5, eh = e.height ?? 1.8;
      const hx = e.pos.x - b.x, hz = e.pos.z - b.z;
      if (hx * hx + hz * hz > (reach + er + 0.5) ** 2) continue;
      const y0 = e.pos.y + Math.min(er, eh / 2), y1 = e.pos.y + Math.max(eh - er, eh / 2);
      const lim = (WEAPON_R + er) ** 2;
      let best = Infinity;
      for (let k = 0; k <= steps; k++) {
        const s = k / steps;
        _tip.set(ax + (bx - ax) * s, ay + (by - ay) * s, az + (bz - az) * s).normalize().multiplyScalar(la + (lb - la) * s).add(b);
        const d2 = segSegDist2(b.x, b.y, b.z, _tip.x, _tip.y, _tip.z, e.pos.x, y0, e.pos.z, e.pos.x, y1, e.pos.z, _c1, _c2);
        if (d2 < best) { best = d2; _best.set(_c1.x, _c1.y, _c1.z); }
      }
      // outer chord catches thin targets between samples
      const dc = segSegDist2(seg.prevTip.x, seg.prevTip.y, seg.prevTip.z, seg.tip.x, seg.tip.y, seg.tip.z, e.pos.x, y0, e.pos.z, e.pos.x, y1, e.pos.z, _c1, _c2);
      if (dc < best) { best = dc; _best.set(_c1.x, _c1.y, _c1.z); }
      if (best > lim) continue;
      a.hitIds.add(e.id);
      this._hitEnemy(p, a, e, _best);
    }
    this._flushFeedback();
  },

  _hitEnemy(p, a, e, at) {
    const g = this.game;
    const pw = p.attackPower?.() || { mul: a.move?.mul ?? 1, poise: a.move?.poise ?? 8 };
    const back = isBehind(e.pos.x, e.pos.z, e.yaw || 0, p.pos.x, p.pos.z);
    const W = p.weapon || WEAPONS.pipe;
    // bleed (sickle)
    let bleedMul = 1, pop = false;
    if (W.bleed) {
      let b = this.bleed.get(e);
      if (!b || this._clock - b.t > BLEED_DECAY) { b = { stacks: 0, t: 0 }; this.bleed.set(e, b); }
      const r = bleedStep(b.stacks);
      b.stacks = r.stacks; b.t = this._clock; bleedMul = r.mul; pop = r.pop;
    }
    _dir.set(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(Math.sin(p.yaw), 0, Math.cos(p.yaw)); else _dir.normalize();
    const ctx = this._modify({ src: p, dst: e, kind: a.kind, weaponId: W.id, back, counter: !!a.counter, mul: 1, poiseMul: 1, incoming: false });
    const hitProbe = { kind: a.kind, dir: _dir, back, counter: !!a.counter, source: 'player', weaponId: W.id, weaponKind: W.kind };
    // axe vs the shell soldier's raised shield (enemies handles frontShield/axePoise itself)
    const shieldUp = !back && (e.shielded || (e.def?.shield && (e.shieldK ?? 0) > 0.5));
    const r = hitDamage({ ap: this.weaponAP(), moveMul: pw.mul, back, bleedMul, enemyMit: this._enemyMit(e, hitProbe), boss: !!e.isBoss, extraMul: ctx.mul, poise: pw.poise, rawPoise: true, poiseMul: ctx.poiseMul * (W.id === 'axe' && shieldUp ? (W.shieldBonus || 1) : 1) });
    let dmg = r.dmg;
    if (pop) dmg += Math.round((e.hpMax || e.hp || 100) * (e.isBoss ? 0.04 : 0.08));
    // dmg is final (back x1.5, counter, boss x0.85 applied here); poiseDmg is the raw move value (receiver applies back x1.5).
    const hit = { dmg, poiseDmg: r.poise, kind: a.kind, dir: _dir.clone(), back, counter: !!a.counter, source: 'player', attacker: p, weaponId: W.id, weaponKind: W.kind, bleedPop: pop, pos: at.clone(), bossReduced: !!e.isBoss };
    const res = this._apply(e, hit);
    if (res.ignored || res.parried) return; // buried / intro / invulnerable / enemy parry: the receiver plays its own feedback
    // feedback
    const heavy = a.kind === 'heavy' || (a.charge > 0);
    const H = g.TUNING?.combat?.hitstop || { light: 50, heavy: 90 };
    if (heavy) this._req(H.heavy ?? 90, 0.12, 0.18); else this._req(H.light ?? 50, 0.05, 0.10);
    const fx = g.sys.weaponFx;
    if (this._isPaperFaction(e)) { fx?.burst?.(at, 'paper', 7 + (heavy ? 4 : 0), _dir); fx?.burst?.(at, 'ash', 3, _dir); }
    else { fx?.burst?.(at, 'sap', 6 + Math.floor(Math.random() * 5) + (heavy ? 3 : 0), _dir); fx?.burst?.(at, 'ash', 3, _dir); } // sap count scaled by fxIntensity in the pool
    if (pop) fx?.burst?.(at, 'sap', 16, _tmp.set(0, 1, 0));
    const metal = this._isMetal(e) || res.blocked;
    g.audio?.sfx?.(metal ? 'hitMetal' : 'hitFlesh', { volume: heavy ? 1 : 0.8, pitch: 0.92 + Math.random() * 0.16 });
    if (pop) g.audio?.sfx?.('hitFlesh', { volume: 1, pitch: 0.7, delay: 0.04 });
    this._number(at, dmg, back ? 'back' : heavy ? 'big' : '');
    g.events.emit('combat:hit', { src: p, dst: e, dmg, poise: r.poise, kind: a.kind, back, counter: !!a.counter, killed: !!res.killed, broke: !!res.broke, pos: at, bleedPop: pop });
    if (res.killed) g.events.emit('combat:kill', { src: p, dst: e, kind: e.kind, execute: false });
  },

  _apply(e, hit) {
    const E = this.game.sys.enemies;
    let res = E?.applyHit?.(e, hit);
    if (!res) {
      if (typeof e.applyHit === 'function') res = e.applyHit(hit);
      else if (typeof e.hp === 'number') { e.hp -= hit.dmg; res = { killed: e.hp <= 0, broke: false }; if (res.killed) e.alive = false; }
    }
    return res || { killed: false, broke: false };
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
    const ctx = this._modify({ src: p, dst: target, kind: 'execute', weaponId: p.weaponId, back: false, counter: false, mul: 1, poiseMul: 1, incoming: false });
    const probe = { kind: 'execute', dir: _dir, back: false, source: 'player', execute: true };
    const execMul = +this._derived()?.executeMul || 1; // charm 잿불 이빨 etc.
    const r = hitDamage({ ap: this.weaponAP(), moveMul: EXEC_MOVE_MUL, execute: true, enemyMit: this._enemyMit(target, probe), boss: !!target.isBoss, extraMul: (ctx.mul ?? 1) * execMul, poise: 0 });
    _pt.set(target.pos.x, target.pos.y + Math.min(4, (target.height ?? 1.8) * 0.55), target.pos.z);
    const hit = { dmg: r.dmg, poiseDmg: 0, kind: 'execute', execute: true, dir: _dir.clone(), back: false, counter: false, source: 'player', attacker: p, weaponId: p.weaponId, pos: _pt.clone(), bossReduced: !!target.isBoss };
    const res = this._apply(target, hit);
    const H = g.TUNING?.combat?.hitstop || {};
    g.hitstop?.(H.execute ?? 160, 0.3, 0.4);
    this._shake(0.2, 0.3);
    if (this.fxMul() > 0.35) g.rig?.punchZoom?.(-8);
    g.sys.weaponFx?.burst?.(_pt, 'amber', 26, _tmp.set(0, 1, 0));
    g.sys.weaponFx?.burst?.(_pt, 'sap', 10, _dir);
    g.audio?.sfx?.('execute', { volume: 1 });
    this._number(_pt, r.dmg, 'big');
    g.events.emit('combat:hit', { src: p, dst: target, dmg: r.dmg, poise: 0, kind: 'execute', back: false, counter: false, killed: !!res.killed, broke: false, pos: _pt });
    g.events.emit('combat:execute', { target, dmg: r.dmg, killed: !!res.killed });
    if (res.killed) g.events.emit('combat:kill', { src: p, dst: target, kind: target.kind, execute: true });
  },

  // ---------------------------------------------------------------- enemies -> player
  hitPlayer(attacker, atk = {}) {
    const g = this.game, p = g.player;
    if (!p || p.state === 'dead') return { result: 'ignored', dmg: 0 };
    const ctx = this._modify({ src: attacker, dst: p, kind: atk.kind, mul: 1, poiseMul: 1, incoming: true, atk });
    // stats.derived.enemyDmgMul: trait '관측 대상' (적 공격력 +5%)
    const raw = (+atk.dmg || 0) * (ctx.mul ?? 1) * (+this._derived()?.enemyDmgMul || 1);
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
    let r = p.receiveHit?.(hit) || { result: 'ignored', dmg: 0 };
    if (typeof r === 'string') r = { result: r, dmg: r === 'hit' || r === 'knockdown' || r === 'dead' ? dmg : 0 };
    const C = g.TUNING?.combat?.hitstop || {};
    const fx = g.sys.weaponFx;
    _pt.set(p.pos.x, p.pos.y + 1.25, p.pos.z);
    switch (r.result) {
      case 'parry': {
        _tmp.set(-dir.x, 0, -dir.z);
        _best.copy(_pt).addScaledVector(_tmp, 0.55);
        fx?.burst?.(_best, 'spark', 12, _tmp);
        g.audio?.sfx?.('parry', { volume: 1 });
        g.hitstop?.(C.parry ?? 80);
        this._shake(0.08, 0.12);
        this.flash('parry');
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
        fx?.burst?.(_pt, 'spark', 6, dir);
        break;
      }
      case 'hit': case 'knockdown': case 'dead': {
        // heavy boss hit (GDD 8.7): atk.kind 'bossHeavy' or atk.heavy from bosses; big knockdowns from bosses too
        const isBoss = !!(attacker?.isBoss || atk.boss);
        const big = atk.kind === 'bossHeavy' || (isBoss && (atk.heavy || atk.knockdown || (atk.poiseDmg ?? 0) >= 30));
        g.hitstop?.(big ? (C.bossHeavy ?? 110) : (C.hurt ?? 70));
        this._shake(big ? 0.3 : 0.15, big ? 0.35 : 0.2);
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
  flash(kind) {
    const f = this.flashEls?.[kind];
    if (!f) return;
    f.until = now() + 80;
    f.el.style.transition = 'none';
    f.el.style.opacity = '1';
  },

  _number(pos, dmg, cls) {
    // the HUD (A6) draws damage numbers from 'combat:hit' when it is present; ours are the fallback only
    if (!this.nums || !this.game.settings?.damageNumbers || this.game.sys?.hud?._damageNumber) return;
    const n = this.nums[this._numI]; this._numI = (this._numI + 1) % this.nums.length;
    n.pos.copy(pos); n.pos.y += 0.3; n.t = 0; n.on = true; n.dx = (Math.random() - 0.5) * 30;
    n.el.textContent = String(dmg);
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

  onNewGame() { this.pendingExec = null; this.bleed = new WeakMap(); },
  onLoad() { this.pendingExec = null; this.bleed = new WeakMap(); },
};

function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
