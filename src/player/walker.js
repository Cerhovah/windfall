// Walker: on-foot dark-fantasy RPG controller (GDD 8). Replaces the wingboard as game.player and keeps the same
// outward API (pos, vel, yaw, state, teleport, lock, unlock, respawn, safe, surface, abilities, input...).
// Gliding (prologue fall, '꼬리바람' contract cloak) is delegated to an internal Wingboard.
//
// States: idle | move | air | glide | dodge | attack | guard | hitstun | knockdown | flask | execute | swim | dead | locked
import * as THREE from 'three';
import { TUNING } from './tuning.js';
import { Wingboard } from './wingboard.js';
import { physics } from '../world/physicsWorld.js';
import { normal, roadDist } from '../world/heightfield.js';
import { WEAPONS } from '../data/weapons.js';
import { clamp, lerp } from '../core/noise.js';
import { lineOfSight } from '../systems/steer.js';

const D2R = Math.PI / 180;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();

/** States in which a flask press is kept for the next free moment (not in the air, in the water, while drinking, held or dead). */
const FLASK_WAIT = new Set(['idle', 'move', 'guard', 'attack', 'dodge', 'hitstun', 'knockdown']);

function angDiff(a, b) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return d; }

export class Walker {
  constructor(events) {
    this.events = events;
    this.isWalker = true;
    this.game = null; // set by Game
    this.pos = new THREE.Vector3(-300, 136, 330);
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.state = 'idle';
    this.prevState = 'idle';
    this.stateT = 0;
    this.speed = 0;            // horizontal speed (m/s)
    this.airTime = 0;
    this.pitch = 0; this.bank = 0; // mirrored from wing while gliding (avatar/camera use them)
    this.updraft = 0; this.inJet = null;
    this.surface = 'grass';
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.onWater = false;
    this.platform = null;
    this.safe = this.pos.clone();
    this.safeTimer = 0;
    this.lockReason = null;
    this.crouch = false; this.tuck = false; this.stalling = false;
    this.grapple = { anchor: null, target: null, L: 0, t: 0 };

    // abilities: cloak = glide unlocked (꼬리바람), plus legacy wingboard flags kept false
    this.abilities = { cloak: false, grapple: false, flap: false, skimLow: false, skimJump: false, wall: false, reel: false, chain: false, iceBlade: false };
    this.mods = { CdMul: 1, C0Add: 0, diveMul: 1, jumpMul: 1, flapMul: 1, upBias: 0, noGrapple: false, moveMul: 1, staminaRegenMul: 1, dodgeCostAdd: 0 };
    this.assist = { autoLevelMul: 1, stallMinus: 0, aimCone: 0 };
    this.invertAir = false;

    // vitals (maxima come from game.sys.stats.derived when present)
    this.hp = 100; this.stamina = 100;
    this.staminaDelay = 0; this.exhaustT = 0;
    this.iframe = 0;             // >0 while invulnerable
    this.hurtGuard = 0;          // >0: enemy hits are ignored silently (downed / just staggered, no follow-up chains)
    this.lockBlockedT = 0; this._lockLosT = 0; this._lockLosOk = true;
    this._lockAutoT = -9;        // last time the lock moved on by itself (the enemy it was on went down)
    this.parryT = 0; this.parryT0 = 0; this.parrySpam = false; this.lastParryPress = -9;
    this.parryGapT = 0;          // >0 after a parry press that met no blow: the guard is not up yet (hits land in full)
    this._parryPaid = 0;         // stamina the last guard press cost (given back when it turns out to be the skill chord)
    this.skillCd = 0; this.skillCdMax = 0; // weapon skill cooldown (s left / s total): the HUD draws a pip from these
    this.counterT = 0; this.counterMul = 1; this.counterPoise = 1; this.counterKind = null; // 'parry' | 'perfect' | 'just'
    this.lastJustT = -9;         // last just-dodge (cooldown)
    this.coyoteT = 0; this.jumpBufT = 0; this._noStaT = -9; this._skillCdT = -9;
    this.guarding = false;
    this.noise = 0;              // current noise radius (m) for enemy hearing
    this.lockTarget = null;
    this.lantern = false;

    // action state
    this.attack = null;          // { weaponId, kind:'light'|'heavy'|'run'|'roll', step, move, phase, t, charge, hitIds:Set, mirror }
    this.combo = 0; this.comboT = 0;
    this.buffer = null;          // { type, t }
    this.dodge = null;           // { dir:Vector3, dur, dist, t, back }
    this.lastDodgeEnd = -9; this.dodgeChain = 0; this.dodgeChainT = 0;
    this.stunT = 0;
    this.flaskT = 0; this.flaskHealLeft = 0;
    this.executeTarget = null;
    this.plunge = null;          // 내리찍기(state 'air'): { phase:'fold'|'drop', t, y0, vy0, fall0, steer (m left), target }
    // tip / prevTip: the drawn line, which leans toward a target standing lower or higher (_leanGoal). hitTip / hitPrev: the same swing kept level;
    // combat sweeps that one and reaches down (up) to the target itself (combat.slopeReach). On level ground the two are the same.
    this.weaponSeg = { base: new THREE.Vector3(), tip: new THREE.Vector3(), prevTip: new THREE.Vector3(), hitTip: new THREE.Vector3(), hitPrev: new THREE.Vector3(), active: false };
    this._lean = 0;              // rise per metre of the drawn swing
    this._foot = new THREE.Vector3(0, -1e9, 0); // last walkable spot stood on (_atFoot)
    this.time = 0;

    this.input = {
      move: { x: 0, y: 0 }, camYaw: 0, sprint: false,
      dodgePressed: false, jumpPressed: false, jumpHeld: false, jumpReleased: false,
      attackLPressed: false, attackHPressed: false, attackHHeld: false,
      guardPressed: false, guardHeld: false, lockPressed: false, lockSwitch: 0,
      flaskPressed: false, interactPressed: false, crouch: false, flap: false,
      skillPressed: false,
      grappleHeld: false, reelHeld: false, aimDir: new THREE.Vector3(0, 0, 1), aimOrigin: new THREE.Vector3(),
    };

    this.wing = new Wingboard(events);
    this.wing.abilities = this.abilities;
    this.wing.noColdCeiling = true;
  }

  // ---------------------------------------------------------------- compat helpers
  get forward() { return _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get grounded() { return ['idle', 'move', 'dodge', 'attack', 'guard', 'hitstun', 'knockdown', 'flask', 'execute'].includes(this.state); }
  get horizSpeed() { return Math.hypot(this.vel.x, this.vel.z); }
  get alive() { return this.state !== 'dead'; }
  get weaponId() { return this.game?.sys?.items?.currentWeaponId?.() || this.game?.state?.gear?.weapons?.[this.game.state.gear.main || 0]?.id || 'pipe'; }
  get weapon() { return WEAPONS[this.weaponId] || WEAPONS.pipe; }
  /** Index of the chosen weapon skill (rest-site pick: state.skillPick[weaponId], default 0). */
  get skillIndex() { const W = this.weapon, n = W.skills?.length || 0, i = this.game?.state?.skillPick?.[W.id] | 0; return i > 0 && i < n ? i : 0; }
  /** The weapon skill in use. */
  get skill() { const W = this.weapon; return W.skills?.[this.skillIndex] || W.skill || null; }
  get derived() { return this.game?.sys?.stats?.derived || null; }
  get hpMax() { return this.derived?.hpMax ?? 100; }
  get staminaMax() { return this.derived?.staminaMax ?? TUNING.combat.staminaMax; }
  get poise() { return this.derived?.poise ?? 8; }
  get weightRatio() { return this.derived?.weightRatio ?? 0.25; }

  setState(s) {
    if (s === this.state) return;
    this.prevState = this.state;
    this.state = s;
    this.stateT = 0;
    // action data never outlives its state (parry out of a swing, falling off a ledge mid-attack, grabs, death...)
    if (s !== 'attack') { this.attack = null; this.weaponSeg.active = false; }
    if (s !== 'dodge') this.dodge = null;
    if (s !== 'execute') this.executeTarget = null;
    if (s !== 'guard') this.guarding = false;
    if (s !== 'air') this.plunge = null;
    this.events.emit('player:state', { from: this.prevState, to: s });
  }

  teleport(x, y, z, yaw) {
    const gy = physics.groundAt(x, z, y ?? 9999).y;
    this.pos.set(x, y ?? gy + 0.02, z);
    if (y != null && y < gy) this.pos.y = gy + 0.02;
    this.vel.set(0, 0, 0);
    this.speed = 0;
    if (yaw !== undefined) this.yaw = yaw;
    this.attack = null; this.dodge = null; this.weaponSeg.active = false; this.buffer = null; this.jumpBufT = 0; this.coyoteT = 0; this.plunge = null;
    this.setState(this.lockReason ? 'locked' : (this.state === 'dead' ? 'dead' : 'idle'));
    this.safe.copy(this.pos);
  }

  lock(reason = 'cutscene') { this.lockReason = reason; this.vel.set(0, 0, 0); this.speed = 0; this.buffer = null; this.jumpBufT = 0; this.attack = null; this.weaponSeg.active = false; this.setState('locked'); }
  unlock() { this.lockReason = null; if (this.state === 'locked') this.setState(this.pos.y - physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 1).y > 0.6 ? 'air' : 'idle'); }

  respawn() {
    const g = physics.groundAt(this.safe.x, this.safe.z, this.safe.y + 0.6, 0.8);
    if ((!g.platform && g.y < 0) || this.safe.y - g.y > 3) this.safe.set(-280, physics.groundAt(-280, 345).y + 0.05, 345);
    this.teleport(this.safe.x, this.safe.y + 0.1, this.safe.z);
    this.events.emit('player:respawn', { pos: this.safe.clone() });
  }

  /** Bring back from death at a position with full vitals (regression system calls this). */
  revive(x, y, z, yaw) {
    this.lockReason = null;
    this.state = 'idle'; this.plunge = null;
    this.hp = this.hpMax; this.stamina = this.staminaMax;
    this.exhaustT = 0; this.iframe = 1.0; this.lockTarget = null;
    this.teleport(x, y, z, yaw);
    this.events.emit('player:revive', {});
  }

  /** Forget transient combat state (counter window, parry, cooldowns, buffered input). Called on load / new game. */
  resetCombat() {
    this.counterT = 0; this.counterMul = 1; this.counterPoise = 1; this.counterKind = null;
    this.parryT = 0; this.parryT0 = 0; this.parryGapT = 0; this.parrySpam = false; this.lastParryPress = -9; this._parryPaid = 0;
    this.lastJustT = -9; this.skillCd = 0; this.skillCdMax = 0; this.hurtGuard = 0;
    this.buffer = null; this.combo = 0; this.comboT = 0; this.dodgeChain = 0; this.dodgeChainT = 0; this.lastDodgeEnd = -9;
    this.attack = null; this.dodge = null; this.weaponSeg.active = false; this.executeTarget = null; this.guarding = false; this.plunge = null;
  }

  heal(n) { this.hp = Math.min(this.hpMax, this.hp + n); this.events.emit('player:heal', { n }); }
  /** Spend stamina; returns false (and does nothing) when exhausted or empty. */
  useStamina(n) {
    if (this.exhaustT > 0 || this.stamina <= 0) return false;
    this.stamina -= n;
    this.staminaDelay = TUNING.combat.staminaDelay;
    if (this.stamina <= 0) { this.stamina = 0; this.exhaustT = TUNING.combat.exhaustTime; this.events.emit('player:exhausted', {}); }
    return true;
  }

  /** An action was refused for lack of stamina: tell the HUD / sound (rate limited). */
  _noStamina(action) {
    if (this.time - this._noStaT < 0.5) return;
    this._noStaT = this.time;
    this.events.emit('player:nostamina', { action });
  }

  /** The weapon skill was asked for while it is still cooling down (rate limited). */
  _skillBusy() {
    if (this.time - this._skillCdT < 0.5) return;
    this._skillCdT = this.time;
    this.events.emit('player:skillcd', { left: this.skillCd, max: this.skillCdMax });
  }

  /** Start a glide from the current motion (cloak unlocked or forced by script). */
  startGlide(force = false) {
    if (!force && !this.abilities.cloak) return false;
    const w = this.wing;
    w.pos.copy(this.pos); w.vel.copy(this.vel); w.yaw = this.yaw;
    w.lockReason = null; w.state = 'air'; w.airTime = 1;
    w.abilities = this.abilities; w.mods = this.mods; w.assist = this.assist; w.invertAir = this.invertAir;
    // a forced fall (prologue) uses the clumsy 'landing membrane': sinks ~9 m/s instead of a real glide
    this._forcedFall = force && !this.abilities.cloak;
    w.mods = this._forcedFall ? { ...this.mods, upBias: -7, CdMul: 6 } : this.mods;
    w._openGlide();
    if (w.speed < 6) w.speed = 6;
    this.setState('glide');
    return true;
  }

  // ---------------------------------------------------------------- main step (120 Hz)
  step(dt) {
    physics.update(dt);
    this.time += dt;
    const C = TUNING.combat;
    const inp = this.input;
    this.stateT += dt;
    this.iframe = Math.max(0, this.iframe - dt);
    this.hurtGuard = Math.max(0, this.hurtGuard - dt);
    if (this.parryT > 0) {
      this.parryT -= dt;
      // the press met no blow: the arm is still out, the guard comes up only after parryWhiff seconds
      if (this.parryT <= 0) { this.parryT = 0; this.parryGapT = C.parryWhiff; this.events.emit('player:parrywhiff', {}); }
    }
    this.parryGapT = Math.max(0, this.parryGapT - dt);
    this.skillCd = Math.max(0, this.skillCd - dt);
    this.counterT = Math.max(0, this.counterT - dt);
    this.exhaustT = Math.max(0, this.exhaustT - dt);
    this.comboT = Math.max(0, this.comboT - dt);
    this.coyoteT = Math.max(0, this.coyoteT - dt);
    this.jumpBufT = Math.max(0, this.jumpBufT - dt);
    this.noise = Math.max(0, this.noise - 20 * dt);
    if (this.dodgeChainT > 0) { this.dodgeChainT -= dt; if (this.dodgeChainT <= 0) this.dodgeChain = 0; }
    this.hp = Math.min(this.hp, this.hpMax);

    // stamina regen
    if (this.staminaDelay > 0) this.staminaDelay -= dt;
    else if (this.state !== 'attack' && this.state !== 'dodge' && !(this.state === 'move' && inp.sprint && this.speed > TUNING.walk.jog + 0.3)) {
      const mul = (this.guarding ? C.guardRegenMul : 1) * (this.mods.staminaRegenMul || 1) * (this.derived?.staminaRegenMul ?? 1);
      this.stamina = Math.min(this.staminaMax, this.stamina + C.staminaRegen * mul * dt);
    }

    // input buffer
    // (attack / heavy / weapon skill / dodge / parry all wait here until the current action can be cancelled)
    // the flask waits too, and only while something else is going on: a press during the drink itself is not saved for a second one.
    // It needs a free moment (idle / move / guard) like before; a later press of any other action replaces it, as with every buffered input.
    if (inp.flaskPressed && FLASK_WAIT.has(this.state)) this.buffer = { type: 'flask', t: C.flaskBuffer };
    if (inp.attackLPressed) this.buffer = { type: 'light', t: C.inputBuffer };
    // guard + heavy is the skill chord (pad LB+RT): pressed on the same step it must not turn into a parry press
    const hasSkill = !!this.skill;
    const chord = inp.attackHPressed && (inp.guardHeld || inp.guardPressed) && hasSkill;
    if (inp.attackHPressed) this.buffer = { type: chord ? 'skill' : 'heavy', t: C.inputBuffer };
    if (inp.skillPressed && hasSkill) this.buffer = { type: 'skill', t: C.inputBuffer };
    if (inp.dodgePressed) this.buffer = { type: 'dodge', t: C.inputBuffer };
    if (inp.guardPressed && !chord) {
      // heavy a moment before guard (the chord pressed slightly apart): that heavy becomes the skill
      const a = this.state === 'attack' ? this.attack : null;
      if (a && a.kind === 'heavy' && a.phase === 'windup' && a.t <= C.chordGrace && hasSkill && this.skillCd <= 0) this._heavyToSkill();
      else this.buffer = { type: 'guard', t: C.inputBuffer };
    }
    if (inp.jumpPressed) this.jumpBufT = TUNING.walk.jumpBuffer;
    if (this.buffer) {
      // (Space in the air opens the wings, which needs no stamina: no refusal cue for it)
      const wings = this.buffer.type === 'dodge' && this.state === 'air' && this.abilities.cloak && this.airTime > 0.15;
      if (this.exhaustT > 0 && this.buffer.t === C.inputBuffer && this.buffer.type !== 'guard' && this.buffer.type !== 'flask' && !wings) this._noStamina(this.buffer.type);
      this.buffer.t -= dt; if (this.buffer.t <= 0) this.buffer = null;
    }

    if (this.state === 'locked' || this.state === 'dead') { this._clearEdges(); return; }

    // lock-on
    this._lockStep(inp, dt);

    switch (this.state) {
      case 'glide': this._glide(dt); break;
      case 'air': this._air(dt); break;
      case 'swim': this._swim(dt); break;
      default: this._groundStates(dt); break;
    }

    if (this.state !== 'glide') {
      const hit = physics.resolve(this.pos, 0.4, 1.7, this.state === 'air' ? 0.2 : TUNING.walk.stepUp);
      if (hit) { const vn = this.vel.x * hit.nx + this.vel.z * hit.nz; if (vn < 0) { this.vel.x -= vn * hit.nx; this.vel.z -= vn * hit.nz; } }
    }
    const R = Math.hypot(this.pos.x, this.pos.z);
    if (R > 1180 && !physics.interior) { const k = 1180 / R; this.pos.x *= k; this.pos.z *= k; }

    // safe point
    this.safeTimer += dt;
    if (this.safeTimer > 1 && (this.state === 'idle' || this.state === 'move') && !this.onWater && !(this.platform && this.platform.moving) && this.groundNormal.y > 0.8) {
      this.safeTimer = 0; this.safe.copy(this.pos);
    }
    this._clearEdges();
  }

  _clearEdges() {
    const i = this.input;
    i.dodgePressed = i.jumpPressed = i.jumpReleased = i.attackLPressed = i.attackHPressed = false;
    i.guardPressed = i.lockPressed = i.flaskPressed = i.interactPressed = i.flap = i.skillPressed = false; i.lockSwitch = 0;
  }

  // ---------------------------------------------------------------- lock-on
  _lockStep(inp, dt = 0) {
    const E = this.game?.sys?.enemies;
    const L = TUNING.combat.lock;
    if (inp.lockPressed) {
      // pressed right after the lock moved on by itself: the press was meant to lock the next enemy, not to let go of it
      const auto = this.lockTarget && this.time - this._lockAutoT < 0.6 ? this.lockTarget : null;
      this._lockAutoT = -9;
      if (auto) this.lockTarget = E?.findLockTarget?.(this.pos, inp.aimDir, L.range, L.coneDeg) || auto;
      else if (this.lockTarget) this.lockTarget = null;
      else this.lockTarget = E?.findLockTarget?.(this.pos, inp.aimDir, L.range, L.coneDeg) || null;
      this._resetLockLos();
      this.events.emit('player:lock', { target: this.lockTarget });
    }
    const t = this.lockTarget;
    if (t) {
      // burrowed / hidden / pooled targets cannot be hit: drop the lock (GDD: also after loseBlocked s without line of sight)
      const gone = !t.alive || t.inUse === false || t.hidden || t.state === 'under' || t.state === 'buried' || t.state === 'dig';
      if (!gone && !t.pos) { this.lockTarget = null; this._resetLockLos(); this.events.emit('player:lock', { target: null }); return; }
      if (!gone) {
        this._lockLosT -= dt;
        if (this._lockLosT <= 0) { // ~10 Hz is plenty
          this._lockLosT = 0.1;
          try { this._lockLosOk = lineOfSight(this.pos.x, this.pos.y + 1.3, this.pos.z, t.pos.x, t.pos.y + (t.height || 1) * 0.7, t.pos.z, physics); } catch (_) { this._lockLosOk = true; }
        }
        this.lockBlockedT = this._lockLosOk ? 0 : this.lockBlockedT + dt;
      }
      if (gone || t.pos.distanceTo(this.pos) > L.lose || this.lockBlockedT >= (L.loseBlocked ?? 1.5)) {
        // open world: the enemy went down (or dug in) and another one is attacking close by and in view: the lock moves on to it
        const next = gone && this.game?.state?.mode === 'open' ? E?.nextAttacker?.(t, this.pos) || null : null;
        if (next) this._lockAutoT = this.time;
        this.lockTarget = next; this._resetLockLos(); this.events.emit('player:lock', { target: next });
      } else if (inp.lockSwitch) {
        const n = E?.nextLockTarget?.(t, inp.lockSwitch, this.pos, inp.aimDir);
        if (n) { this.lockTarget = n; this._resetLockLos(); this.events.emit('player:lock', { target: n }); }
      }
    }
  }

  _resetLockLos() { this.lockBlockedT = 0; this._lockLosT = 0; this._lockLosOk = true; }

  _faceYaw() {
    const t = this.lockTarget;
    if (t) return Math.atan2(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
    return null;
  }

  /** World-space desired move direction from camera-relative input (normalized * magnitude). */
  _moveDir(out) {
    const m = this.input.move;
    const mag = Math.min(1, Math.hypot(m.x, m.y));
    if (mag < 0.08) return out.set(0, 0, 0);
    const cy = this.input.camYaw;
    // camera forward = (sin cy, cos cy); right = (-cos cy, sin cy)
    out.set(Math.sin(cy) * m.y - Math.cos(cy) * m.x, 0, Math.cos(cy) * m.y + Math.sin(cy) * m.x);
    out.normalize().multiplyScalar(mag);
    return out;
  }

  // ---------------------------------------------------------------- ground states
  _groundStates(dt) {
    const W = TUNING.walk, C = TUNING.combat, inp = this.input;
    const g = physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.6, W.stepUp + 0.1);
    this.platform = g.platform;
    const water = !physics.interior && !g.platform && g.y < -0.6; // interiors have no sea: a void under the feet is a fall, not water
    if (water && this.pos.y < 0.05) { this.setState('swim'); this.onWater = true; return; }
    this.onWater = false;
    this.surface = g.surface || 'grass';
    this.groundNormal.set(g.nx, g.ny, g.nz);

    // ---- action starts (from idle/move/guard, or cancel windows) ----
    const free = this.state === 'idle' || this.state === 'move' || this.state === 'guard';
    const canAct = this.exhaustT <= 0;
    const b = this.buffer;
    if (b) {
      const isAtk = b.type === 'light' || b.type === 'heavy' || b.type === 'skill';
      if (this.state === 'attack' && this.attack) {
        // cancel windows. Next attack: in recovery, from the move's own cancel time (or the late part of any recovery).
        // Roll / guard: only once the swing is spent (_defCancelAt) — a swing that has started is a commitment.
        // A weapon skill only opens up in its last stage. Charging may be rolled out of, for extra stamina.
        const a = this.attack, m = a.move;
        const lastStage = a.kind !== 'skill' || a.stage >= a.stages.length - 1;
        const late = a.t >= m.windup + m.active + m.recovery * C.lateCancel;
        const chain = lastStage && a.phase === 'recovery' && (a.t >= m.cancel || late);
        const defOpen = lastStage && a.t >= this._defCancelAt(a);
        if (b.type === 'dodge') { if (canAct) { if (defOpen) this._startDodge(); else if (a.charging) this._startDodge(C.chargeCancelCost); } }
        else if (b.type === 'guard') { if (defOpen) this._startGuard(); }
        else if (isAtk && chain && canAct) this._startAttack(b.type);
      } else if (this.state === 'dodge' && this.dodge) {
        if (isAtk && canAct && this.dodge.t >= this.dodge.dur - C.dodge.recovery) this._startAttack(b.type, true);
      } else if (free) {
        if (b.type === 'flask') { this.buffer = null; this._startFlask(); }
        else if (b.type === 'guard') this._startGuard();
        else if (canAct) { if (b.type === 'dodge') this._startDodge(); else this._startAttack(b.type); }
      }
    }
    if (this.state === 'idle' || this.state === 'move' || this.state === 'guard') {
      if (inp.interactPressed && this._tryExecute()) { /* executing (a failed execute falls through to the jump: pad A is both) */ }
      // 자유 탐험: 미끄러지는 비탈(blockSlopeDeg 초과)에서는 뛰어오를 수 없다(연달아 뛰어 59~61° 비탈을 오르던 문제). 벽 밑의 걸을 수 있는 땅에서는 뛴다
      else if ((inp.jumpPressed || this.jumpBufT > 0) && this.exhaustT <= 0 && (!(this.steepT > 0) || this._atFoot())) { this._jump(); return; }
    }

    // guard: a held button without a fresh press (after a stagger, a skill...) raises the guard with no parry window and no cost
    if (inp.guardHeld && (this.state === 'idle' || this.state === 'move')) { this.parryT = 0; this.setState('guard'); }
    this.guarding = this.state === 'guard' && inp.guardHeld && this.parryGapT <= 0;
    if (this.state === 'guard' && !inp.guardHeld && this.parryT <= 0) this.setState('idle');

    // ---- per-state motion ----
    const dir = this._moveDir(_d);
    const mag = dir.length();
    let targetSpeed = 0, faceTo = null, turnRate = W.turnRate;
    switch (this.state) {
      case 'idle': case 'move': case 'guard': {
        const locked = !!this.lockTarget;
        const sprint = inp.sprint && mag > 0.5 && !locked && this.state !== 'guard' && this.exhaustT <= 0 && this.stamina > 0;
        targetSpeed = (sprint ? W.run : locked ? W.lockMove : W.jog) * mag;
        // 길 위에서는 조금 빠르다(조준 고정·막기 중에는 붙지 않는다)
        if (!locked && this.state !== 'guard' && mag > 0.1) targetSpeed *= this._roadMul(dt);
        if (this.state === 'guard') targetSpeed = Math.min(targetSpeed, W.walk);
        if (this.exhaustT > 0) targetSpeed *= C.exhaustMove;
        if (sprint) { this.stamina -= W.runStamina * dt; this.staminaDelay = 0.3; if (this.stamina <= 0) { this.stamina = 0; this.exhaustT = C.exhaustTime; } this.noise = Math.max(this.noise, 12); }
        else if (mag > 0.1) this.noise = Math.max(this.noise, 4);
        faceTo = locked && !sprint ? this._faceYaw() : (mag > 0.1 ? Math.atan2(dir.x, dir.z) : null);
        if (this.state !== 'guard') this.setState(mag > 0.1 ? 'move' : 'idle');
        break;
      }
      case 'attack': this._attackStep(dt, dir); if (this.state !== 'attack') { this.vel.x = 0; this.vel.z = 0; } return this._integrateGround(dt, g);
      case 'dodge': this._dodgeStep(dt); return this._integrateGround(dt, g);
      case 'hitstun': case 'knockdown':
        this.stunT -= dt;
        this.vel.x *= Math.exp(-6 * dt); this.vel.z *= Math.exp(-6 * dt);
        if (this.stunT <= 0) {
          if (this.state === 'knockdown') { this.iframe = Math.max(this.iframe, C.getupInvuln); this.hurtGuard = 0; }
          this.setState('idle');
        }
        return this._integrateGround(dt, g, true);
      case 'flask': {
        targetSpeed = W.jog * C.flask.moveMul * mag;
        faceTo = mag > 0.1 ? Math.atan2(dir.x, dir.z) : null;
        const hpGain = this.flaskHealLeft * Math.min(1, dt / Math.max(0.001, this.flaskT));
        this.heal(hpGain); this.flaskHealLeft -= hpGain;
        this.flaskT -= dt;
        if (this.flaskT <= 0) { if (this.flaskHealLeft > 0) this.heal(this.flaskHealLeft); this.flaskHealLeft = 0; this.setState('idle'); }
        break;
      }
      case 'execute':
        this.vel.x = 0; this.vel.z = 0;
        if (this.executeTarget) this.yaw = Math.atan2(this.executeTarget.pos.x - this.pos.x, this.executeTarget.pos.z - this.pos.z);
        if (this.stateT > 1.0) { this.executeTarget = null; this.setState('idle'); }
        return this._integrateGround(dt, g, true);
    }
    // accelerate toward target velocity
    const desired = _w.copy(mag > 0.08 ? dir : _w.set(0, 0, 0)).normalize().multiplyScalar(targetSpeed * (this.mods.moveMul || 1));
    const k = 1 - Math.exp(-dt / (targetSpeed > this.speed ? W.accel : W.decel) * 3);
    this.vel.x += (desired.x - this.vel.x) * k;
    this.vel.z += (desired.z - this.vel.z) * k;
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    if (faceTo != null) this.yaw += clamp(angDiff(this.yaw, faceTo), -turnRate * dt, turnRate * dt);
    this._integrateGround(dt, g);
  }

  /** 길 위 속도 배율(1 또는 1 + roadBonus). 0.25초마다 한 번만 잰다. 실내·물 위에서는 1. */
  _roadMul(dt) {
    const W = TUNING.walk;
    this._roadT = (this._roadT || 0) - dt;
    if (this._roadT <= 0) {
      this._roadT = 0.25;
      let on = false;
      if (W.roadBonus > 0 && !physics.interior && !this.onWater) { try { on = roadDist(this.pos.x, this.pos.z) <= W.roadWidth; } catch (_) { on = false; } }
      this.onRoad = on;
    }
    return this.onRoad ? 1 + W.roadBonus : 1;
  }

  /**
   * 오르막 속도 배율(기울기 → 0..1). maxSlopeDeg 이하 1, climbSlopeDeg에서 climbMul(느리지만 꾸준히),
   * blockSlopeDeg에서 blockMul, 그보다 가파르면 0(막힘). ny = 땅 법선의 y(= cos 기울기).
   */
  static slopeMul(ny) {
    const W = TUNING.walk;
    const deg = Math.acos(clamp(ny, -1, 1)) / D2R;
    if (deg <= W.maxSlopeDeg) return 1;
    const cDeg = W.climbSlopeDeg ?? W.maxSlopeDeg, bDeg = W.blockSlopeDeg ?? cDeg;
    const cMul = W.climbMul ?? 0.2, bMul = W.blockMul ?? 0.2;
    if (deg <= cDeg) return 1 + (cMul - 1) * ((deg - W.maxSlopeDeg) / Math.max(1e-6, cDeg - W.maxSlopeDeg));
    if (deg <= bDeg) return cMul + (bMul - cMul) * ((deg - cDeg) / Math.max(1e-6, bDeg - cDeg));
    return 0;
  }

  /**
   * Standing at the foot of a wall? The slope is measured over 1.5 m, so the last bit of ground in front of a wall already counts as the wall
   * (steepT) and somebody who pushes against it could never jump. True only within a step of the last walkable spot the player stood on (_foot):
   * landing higher up the wall does not move that spot, so a wall cannot be climbed by jumping again and again.
   */
  _atFoot() {
    const f = this._foot, p = this.pos;
    return Math.abs(p.y - f.y) <= 0.3 && Math.hypot(p.x - f.x, p.z - f.z) <= 0.6;
  }

  _integrateGround(dt, g, noSlopeBlock = false) {
    const W = TUNING.walk;
    let nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
    let g2 = physics.groundAt(nx, nz, this.pos.y + W.stepUp + 0.05, W.stepUp);
    let rise = g2.y - this.pos.y;
    this.slopeMul = 1;
    if (!noSlopeBlock && !g2.platform && rise > 0.02) {
      // 오르막: 완만하면 그대로, 가파르면 걸음 폭을 줄이고(느리지만 꾸준히), 너무 가파르면 막는다.
      const n = normal(nx, nz, 1.5);
      const k = Walker.slopeMul(n.y);
      if (k <= 0) { this.slopeMul = 0; this.vel.x *= 0.2; this.vel.z *= 0.2; return; }
      if (k < 1) {
        this.slopeMul = k;
        nx = this.pos.x + this.vel.x * dt * k; nz = this.pos.z + this.vel.z * dt * k;
        g2 = physics.groundAt(nx, nz, this.pos.y + W.stepUp + 0.05, W.stepUp);
        rise = g2.y - this.pos.y;
      }
    }
    if (rise > W.stepUp + 0.05) { this.vel.x = 0; this.vel.z = 0; return; }
    this.pos.x = nx; this.pos.z = nz;
    if (g2.platform && g2.platform.vx !== undefined) { this.pos.x += (g2.platform.vx || 0) * dt; this.pos.z += (g2.platform.vz || 0) * dt; }
    const gap = this.pos.y - g2.y;
    if (gap > 0.55) {
      // walked off an edge: a jump is still allowed for a moment (coyote time)
      if (this.state === 'idle' || this.state === 'move') this.coyoteT = W.coyote;
      this.vel.y = 0; this.airTime = 0; this.setState('air'); return;
    }
    this.pos.y = g2.y;
    this.vel.y = 0;
    // slide off very steep ground
    const n = normal(this.pos.x, this.pos.z, 1.5);
    if (!g2.platform && n.y < 0.55) { this.vel.x += n.x * 9 * dt; this.vel.z += n.z * 9 * dt; }
    // 자유 탐험: blockSlopeDeg보다 가파른 땅에서는 서 있지 못하고 아래로 밀린다(그동안 뛰기 불가). 이야기 모드는 그대로.
    if (this.steepT > 0) this.steepT -= dt;
    const steep = !g2.platform && n.y < Math.cos((W.blockSlopeDeg ?? 55) * D2R);
    if (!steep) this._foot.copy(this.pos);
    if (steep && !noSlopeBlock && this.game?.state?.mode === 'open') {
      const hl = Math.hypot(n.x, n.z);
      if (hl > 1e-4) {
        this.steepT = 0.35;
        const sx = this.pos.x + (n.x / hl) * W.steepSlide * dt, sz = this.pos.z + (n.z / hl) * W.steepSlide * dt;
        const g3 = physics.groundAt(sx, sz, this.pos.y + 0.3, W.stepUp);
        if (!g3.platform && g3.y <= this.pos.y + 0.02 && this.pos.y - g3.y < 0.55) { this.pos.x = sx; this.pos.z = sz; this.pos.y = g3.y; }
      }
    }
  }

  // ---------------------------------------------------------------- air / glide / swim
  _air(dt) {
    const W = TUNING.walk, inp = this.input;
    this.airTime += dt;
    if (this.plunge) { this._plungeStep(dt); return; }
    if ((inp.attackLPressed || inp.attackHPressed) && this._startPlunge()) return;
    this.vel.y -= W.gravity * dt;
    const dir = this._moveDir(_d);
    this.vel.x += dir.x * 4 * dt; this.vel.z += dir.z * 4 * dt;
    const hs = Math.hypot(this.vel.x, this.vel.z); if (hs > 1) this.yaw += clamp(angDiff(this.yaw, Math.atan2(this.vel.x, this.vel.z)), -6 * dt, 6 * dt);
    if (inp.jumpPressed && this.coyoteT > 0 && this.exhaustT <= 0) { this._jump(); return; }
    // 활공: 점프 키든 구르기 키(Space)든 공중에서 누르면 날개를 편다. 땅에서는 구르기 그대로이고, 담아 둔 구르기는 지운다.
    // 계약의 내려찍기 중에는 구르기 키가 날개를 펴지 않는다(착지하며 구르려던 입력이 내려찍기를 끊지 않게).
    const space = inp.dodgePressed && !this.game?.sys?.contracts?.plunging;
    if ((inp.jumpPressed || space) && this.airTime > 0.15 && this.abilities.cloak) {
      this.jumpBufT = 0; if (this.buffer?.type === 'dodge') this.buffer = null;
      this.startGlide(); return;
    }
    const prevY = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);
    const g = physics.groundAt(this.pos.x, this.pos.z, Math.max(prevY, this.pos.y) + 0.3, 0.6);
    if (this.vel.y > 0) { const ceil = physics.ceilingAt(this.pos.x, this.pos.z, prevY + 1.7); if (this.pos.y + 1.7 > ceil) { this.pos.y = ceil - 1.7; this.vel.y = 0; } }
    // interiors (abyss floors) have no sea level: over a void the fall continues until the abyss system catches it.
    // (Without this a fall or glide below y 0 over a gap was snapped up to y 0 and dropped from there.)
    const water = !physics.interior && !g.platform && g.y < -0.6;
    const gy = water ? 0 : g.y;
    if (this.pos.y > gy) return;
    this.pos.y = gy;
    const vy = -this.vel.y;
    this.vel.y = 0;
    if (water) { this.setState('swim'); this.events.emit('player:splash', { speed: vy }); return; }
    this._land(vy);
  }

  _jump() {
    const W = TUNING.walk;
    this.jumpBufT = 0; this.coyoteT = 0;
    this.vel.y = W.jumpV * (this.mods.jumpMul || 1);
    this.pos.y += 0.05; this.airTime = 0;
    this.setState('air');
    this.events.emit('player:jump', {});
  }

  _land(vy) {
    const W = TUNING.walk;
    this.noise = Math.max(this.noise, 8);
    if (vy >= W.fallDeathV) { this.events.emit('player:land', { type: 'fatal', impact: vy, air: this.airTime }); this.applyDamage(99999, { kind: 'fall' }); return; }
    if (vy > W.fallDmgV) {
      const dmg = (vy - W.fallDmgV) * W.fallDmgK * (this.derived?.fallDmgMul ?? 1);
      this.events.emit('player:land', { type: 'hard', impact: vy, air: this.airTime });
      this.applyDamage(dmg, { kind: 'fall' });
      if (this.state !== 'dead') { this.stunT = 0.5; this.setState('hitstun'); }
      return;
    }
    this.events.emit('player:land', { type: vy > 6 ? 'normal' : 'soft', impact: vy, air: this.airTime });
    this.setState('idle');
  }

  // ---------------------------------------------------------------- 내리찍기(자유 탐험 전용)
  /** Height of the feet above whatever is below (ground, platform or the sea surface). */
  heightAboveGround() {
    const g = physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.3, 0.6);
    return this.pos.y - (!physics.interior && !g.platform && g.y < 0 ? 0 : g.y);
  }

  /**
   * Attack pressed in the air or while gliding. Open world only, not in interiors, at least plunge.minH above the ground.
   * Leaves the press alone (it stays in the input buffer, as before) and returns false when it does not apply.
   */
  _startPlunge() {
    const P = TUNING.combat.plunge, g = this.game;
    if (this.plunge || g?.state?.mode !== 'open' || physics.interior) return false;
    const gliding = this.state === 'glide';
    if (gliding && this._forcedFall) return false;                 // scripted fall
    const K = g.sys?.contracts;                                    // 꼬리바람 계약의 내려찍기가 있으면 그쪽이 먼저다
    if (K?.plunging || (gliding && K?.signed?.('kkoribaram'))) return false;
    if (!(this.heightAboveGround() >= P.minH)) return false;
    if (!this.useStamina(P.stamina * (this.derived?.attackStaminaMul ?? 1))) { this._noStamina('plunge'); return false; }
    this.buffer = null; this.jumpBufT = 0; this.coyoteT = 0; this.comboT = 0;
    const vy0 = Math.max(0, -this.vel.y);
    if (gliding) { this.airTime = 0.2; this.setState('air'); }
    // fall0: the speed the fall rules look at on landing. A glide is not a fall: its landing never hurts, however steep the dive,
    // so folding the wings into a plunge does not turn a dive onto a camp into a death either.
    this.plunge = { phase: 'fold', t: 0, y0: this.pos.y, vy0, fall0: gliding ? 0 : vy0, steer: P.steer, target: null };
    this.noise = Math.max(this.noise, 12);
    this.events.emit('player:plungestart', { weapon: this.weaponId, y0: this.pos.y });
    return true;
  }

  _plungeStep(dt) {
    const P = TUNING.combat.plunge, W = TUNING.walk, pl = this.plunge;
    pl.t += dt;
    if (pl.phase === 'fold') {
      // wings fold: the forward speed is shed, a slow fall hangs for a moment (a fast one is not slowed)
      const k = Math.exp(-12 * dt);
      this.vel.x *= k; this.vel.z *= k;
      this.vel.y = pl.vy0 > W.fallDmgV ? -pl.vy0 : this.vel.y * k;
      if (pl.t >= P.fold - 1e-6) {
        pl.phase = 'drop'; pl.t = 0;
        this.vel.x = 0; this.vel.z = 0;
        pl.target = this._plungeTarget();
        this.events.emit('player:plungedrop', { weapon: this.weaponId });
      }
    }
    if (pl.phase === 'drop') {
      this.vel.y = -Math.max(P.speed, pl.vy0);
      // steering: the stick, else toward the enemy below. P.steer metres in all.
      const dir = this._moveDir(_d), tg = pl.target;
      let want = P.steerSpeed * dt;
      if (dir.lengthSq() < 0.01 && tg && tg.pos && tg.alive !== false) {
        dir.set(tg.pos.x - this.pos.x, 0, tg.pos.z - this.pos.z);
        const d = Math.max(0, dir.length() - (tg.radius ?? 0.5) - 0.3);
        want = Math.min(want, d);
        if (dir.lengthSq() > 1e-6) { dir.normalize(); this.yaw += clamp(angDiff(this.yaw, Math.atan2(dir.x, dir.z)), -W.turnRate * dt, W.turnRate * dt); }
      } else want *= Math.min(1, dir.length());
      if (dir.lengthSq() > 1e-6) dir.normalize();
      const s = Math.min(want, pl.steer);
      pl.steer -= s;
      this.vel.x = dir.x * s / dt; this.vel.z = dir.z * s / dt;
    }
    const prevY = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);
    const g = physics.groundAt(this.pos.x, this.pos.z, Math.max(prevY, this.pos.y) + 0.3, 0.6);
    const water = !physics.interior && !g.platform && g.y < -0.6;
    const gy = water ? 0 : g.y;
    if (this.pos.y > gy) return;
    this.pos.y = gy;
    this.vel.set(0, 0, 0);
    if (water) { this.setState('swim'); this.events.emit('player:splash', { speed: P.speed }); return; }
    this._plungeLand(pl);
  }

  /** Nearest enemy the plunge can still reach with its steering (lock target first). */
  _plungeTarget() {
    const P = TUNING.combat.plunge, max = P.steer + P.radius;
    const reach = (e) => Math.hypot(e.pos.x - this.pos.x, e.pos.z - this.pos.z) - (e.radius ?? 0.5);
    const t = this.lockTarget;
    if (t?.pos && t.alive !== false && reach(t) <= max) return t;
    let list = null, best = null, bestD = max;
    try { list = this.game?.sys?.enemies?.hittables?.(); } catch (_) { list = null; }
    for (const e of list || []) {
      if (!e?.pos || e.alive === false || e.hidden || e.invuln || e.friendly || e.pos.y > this.pos.y + 0.5) continue;
      const d = reach(e);
      if (d < bestD) { bestD = d; best = e; }
    }
    return best;
  }

  /**
   * The plunge reaches the ground: the area hit, then the recovery. It is not a way around fall damage: a fall that was
   * already fast enough to hurt when the plunge began (fall0 > fallDmgV) lands as hard as it would have without the plunge.
   */
  _plungeLand(pl) {
    const P = TUNING.combat.plunge, W = TUNING.walk;
    const h = Math.max(0, pl.y0 - this.pos.y);
    const impact = pl.fall0 > W.fallDmgV ? Math.sqrt(pl.fall0 * pl.fall0 + 2 * W.gravity * h) : 0;
    this.plunge = null;
    if (impact >= W.fallDeathV) { this._land(impact); return; }
    const move = {
      windup: 0, active: 0, recovery: P.recovery, cancel: 99, arc: 360, reach: P.radius, lunge: 0, overhead: true, pose: 'plunge', stamina: P.stamina,
      mul: Math.min(P.mulMax, P.mul + P.mulPerM * h), poise: Math.min(P.poiseMax, P.poise + P.poisePerM * h),
    };
    const a = {
      weaponId: this.weapon.id, kind: 'plunge', step: 0, move, phase: 'recovery', t: 0, charge: 0, hitIds: new Set(), mirror: false,
      counter: false, counterMul: 1, counterPoise: 1, counterKind: null, stage: 0, stages: null, skill: null, armor: 1, dr: 0, finisher: false,
      target: null, lunge: 0, paid: 0, height: h,
    };
    this.combo = 0;
    this.attack = a;
    this.setState('attack');
    this._updateWeaponSeg(a, 0, 0);
    this.noise = Math.max(this.noise, 26);
    const hits = this.game?.sys?.combat?.plungeHit?.(this, a, P.radius) | 0;
    this.events.emit('player:plunge', { height: h, hits });
    if (this.state === 'dead' || this.state === 'locked') return;  // the hit ended the fight (scripted) or the player
    if (impact > 0) this._land(impact);                            // hard landing: fall damage and the stagger of any other fall, parried or not
    else this.events.emit('player:land', { type: 'normal', impact: P.speed, air: this.airTime, plunge: true });
  }

  _glide(dt) {
    const w = this.wing, inp = this.input;
    if ((inp.attackLPressed || inp.attackHPressed) && this._startPlunge()) { this._plungeStep(dt); return; }
    w.input.move.x = inp.move.x; w.input.move.y = inp.move.y;
    w.input.jumpPressed = inp.jumpPressed; w.input.jumpHeld = inp.jumpHeld; w.input.crouch = inp.sprint;
    w.input.flap = inp.flap; w.input.grappleHeld = false;
    w.step(dt);
    this.pos.copy(w.pos); this.vel.copy(w.vel); this.yaw = w.yaw;
    this.pitch = w.pitch; this.bank = w.bank; this.speed = w.speed; this.updraft = w.updraft; this.inJet = w.inJet; this.stalling = w.stalling;
    if (w.state === 'glide' || w.state === 'grapple') return;
    if (w.state === 'air') { this.airTime = 0.2; this.setState('air'); return; } // wings folded
    if (w.state === 'sink') { if (!physics.interior) this.pos.y = Math.max(this.pos.y, -0.2); this.setState(physics.interior ? 'air' : 'swim'); return; }
    // landed (ground / tumble): back on foot. A glide landing never hurts.
    this.vel.set(this.vel.x * 0.4, 0, this.vel.z * 0.4);
    this.events.emit('player:land', { type: w.state === 'tumble' ? 'tumble' : 'glide', impact: 0, air: 1 });
    this.setState(w.state === 'tumble' ? 'hitstun' : 'idle');
    if (this.state === 'hitstun') this.stunT = 0.6;
  }

  _swim(dt) {
    const inp = this.input;
    this.onWater = true;
    const dir = this._moveDir(_d);
    const sp = 2.0 * (inp.sprint ? 1.4 : 1);
    this.vel.x += (dir.x * sp - this.vel.x) * Math.min(1, dt * 3);
    this.vel.z += (dir.z * sp - this.vel.z) * Math.min(1, dt * 3);
    this.vel.y = 0;
    if (dir.lengthSq() > 0.01) this.yaw += clamp(angDiff(this.yaw, Math.atan2(dir.x, dir.z)), -5 * dt, 5 * dt);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    const g = physics.groundAt(this.pos.x, this.pos.z, 1, 0.6);
    if (g.platform || g.y > -0.6) { this.pos.y = Math.max(g.y, this.pos.y); this.setState('idle'); return; }
    this.pos.y = lerp(this.pos.y, -1.1, Math.min(1, dt * 4));
    this.speed = Math.hypot(this.vel.x, this.vel.z);
    this.swimT = (this.swimT || 0) + dt;
  }

  // ---------------------------------------------------------------- dodge
  /** Time (from the start of the move) after which a roll or a guard press may cancel it. */
  _defCancelAt(a) {
    const C = TUNING.combat, m = a.move, tR = m.windup + m.active;
    // light swings let go a touch before the hit window closes (not the axe: WEAPONS.axe.lightCommit)
    if (a.kind === 'light' && !WEAPONS[a.weaponId]?.lightCommit) return tR - C.cancel.lightEarly;
    return Math.min(tR + m.recovery * C.lateCancel, Math.max(tR + m.recovery * C.cancel.commit, m.cancel));
  }

  _startDodge(extraCost = 0) {
    const C = TUNING.combat;
    this.buffer = null;
    const wr = this.weightRatio;
    const tier = C.dodgeWeight.find((t) => wr <= t.max) || C.dodgeWeight[2];
    let cost = tier.stamina + (this.mods.dodgeCostAdd || 0) + (this.derived?.dodgeCostAdd || 0);
    if (this.dodgeChain >= 2) cost *= C.dodge.chainMul;
    cost += extraCost;
    if (!this.useStamina(cost)) { this._noStamina('dodge'); return; }
    const dir = this._moveDir(_d);
    let back = false;
    if (dir.lengthSq() < 0.01) { dir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); back = true; }
    dir.normalize();
    if (this.lockTarget) {
      const tx = this.lockTarget.pos.x - this.pos.x, tz = this.lockTarget.pos.z - this.pos.z;
      const ang = Math.acos(clamp((dir.x * tx + dir.z * tz) / (Math.hypot(tx, tz) || 1), -1, 1));
      if (ang > 135 * D2R) back = true;
    }
    this.attack = null; this.weaponSeg.active = false; this.parryT = 0;
    this.dodge = { dir: dir.clone(), dur: C.dodge.dur, dist: tier.dist, iEnd: tier.iEnd, t: 0, back };
    if (!back || !this.lockTarget) this.yaw = Math.atan2(dir.x, dir.z);
    this.dodgeChain++; this.dodgeChainT = C.dodge.chainWindow;
    this.noise = Math.max(this.noise, 8);
    this.setState('dodge');
    this.events.emit('player:dodge', { back, dir: this.dodge.dir });
    if (back) this.events.emit('player:backstep', {});
  }

  _dodgeStep(dt) {
    const C = TUNING.combat, d = this.dodge;
    if (!d) { this.setState('idle'); return; } // something cleared the roll without a state change
    d.t += dt;
    const k = d.t / d.dur;
    // fast start, ease out; distance integrates to d.dist
    const v = (d.dist / d.dur) * 1.6 * Math.max(0, 1 - k) ** 0.6;
    this.vel.x = d.dir.x * v; this.vel.z = d.dir.z * v;
    this.iframe = (d.t >= C.dodge.iStart && d.t <= d.iEnd) ? Math.max(this.iframe, 0.01) : this.iframe;
    if (d.t >= d.dur) { this.dodge = null; this.lastDodgeEnd = this.time; this.setState('idle'); }
  }

  // ---------------------------------------------------------------- attacks
  /** Parry press: opens the parry window and costs stamina (refunded with a bonus by a successful parry). */
  _startGuard() {
    const C = TUNING.combat;
    this.buffer = null;
    const spam = this.time - this.lastParryPress < C.parrySpamGap;
    let win = (spam ? C.parrySpamWindow : C.parryWindow) + (spam ? 0 : (this.derived?.parryWindowAdd || 0));
    // no stamina: the guard still comes up, but there is no parry window
    const sta0 = this.stamina;
    if (!this.useStamina(C.parryCost)) { win = 0; this._noStamina('parry'); }
    this._parryPaid = Math.max(0, sta0 - this.stamina);
    this.parryT = win; this.parryT0 = win; this.parrySpam = spam;
    this.lastParryPress = this.time;
    this.parryGapT = 0;
    this.setState('guard');
    this.events.emit('player:guard', { window: win, spam });
  }

  /** Nearest enemy inside the aim cone around `yaw` (no lock-on): attacks turn to it. */
  _softTarget(yaw, reach) {
    const M = TUNING.combat.magnet;
    let list = null;
    try { list = this.game?.sys?.enemies?.hittables?.(); } catch (_) { list = null; }
    if (!list || !list.length) return null;
    const maxD = Math.max(M.range, reach + 1.2);
    let best = null, bestS = Infinity;
    for (let i = 0; i < list.length; i++) {
      const e = list[i];
      if (!e || !e.pos || e.alive === false || e.hidden || e.invuln || e.friendly || e.state === 'buried' || e.state === 'under') continue;
      if (Math.abs(e.pos.y - this.pos.y) > 3) continue;
      const dx = e.pos.x - this.pos.x, dz = e.pos.z - this.pos.z;
      const d = Math.hypot(dx, dz) - (e.radius ?? 0.5);
      if (d > maxD) continue;
      const ang = Math.abs(angDiff(yaw, Math.atan2(dx, dz)));
      if (ang > (d < 1.2 ? 100 : M.coneDeg) * D2R) continue;
      const sc = d + ang * 2;
      if (sc < bestS) { bestS = sc; best = e; }
    }
    return best;
  }

  /** Lunge distance for a move: stretched (up to magnet.extra) or shortened so the swing ends at a good distance from the target. */
  _lungeFor(m, tgt) {
    const base = m.lunge || 0;
    if (base < 0 || m.noHit || m.through || !tgt || !tgt.pos) return base;
    const M = TUNING.combat.magnet;
    const d = Math.hypot(tgt.pos.x - this.pos.x, tgt.pos.z - this.pos.z);
    const ideal = (tgt.radius ?? 0.5) + m.reach * 0.6;
    const need = d - ideal;
    if (need > base + M.extra + 1.0) return base; // out of reach anyway: keep the plain step
    return clamp(need, 0, base + M.extra);
  }

  _startAttack(type, fromRoll = false) {
    const Wp = this.weapon, C = TUNING.combat;
    this.buffer = null;
    const S = type === 'skill' ? this.skill : null;
    if (type === 'skill' && !S) type = 'heavy';
    if (S && this.skillCd > 0) { this._skillBusy(); return; }
    let kind = type, move, step = 0, stages = null, cost;
    if (S) { stages = S.stages; move = stages[0]; cost = S.stamina; }
    else if (type === 'light') {
      if (fromRoll || this.time - this.lastDodgeEnd < 0.3) { kind = 'roll'; move = Wp.roll; }
      else if (this.state === 'move' && this.speed > TUNING.walk.jog + 1) { kind = 'run'; move = Wp.run; }
      else {
        // chains from any attack (run / roll / heavy count as the first swing) or within the chain window
        step = this.attack || this.comboT > 0 ? (this.combo + 1) % Wp.light.length : 0;
        move = Wp.light[step];
      }
    } else { move = Wp.heavy; kind = 'heavy'; }
    if (cost == null) cost = move.stamina;
    cost *= (this.derived?.attackStaminaMul ?? 1);
    const sta0 = this.stamina;
    if (!this.useStamina(cost)) { this._noStamina(kind); return; }
    if (S) {
      this.skillCd = this.skillCdMax = (S.cd || 0) * (this.derived?.skillCdMul ?? 1);
      // guard pressed a moment before heavy (the chord pressed slightly apart): the parry press was not meant, give it back
      if (this._parryPaid > 0 && this.time - this.lastParryPress <= C.chordGrace) { this.stamina = Math.min(this.staminaMax, this.stamina + this._parryPaid); this.lastParryPress = -9; }
      this._parryPaid = 0;
    }
    this.combo = kind === 'light' ? step : 0;
    const counter = this.counterT > 0;
    this.attack = {
      weaponId: Wp.id, kind, step, move, phase: 'windup', t: 0, charge: 0, hitIds: new Set(), mirror: !!move.mirror,
      counter, counterMul: counter ? this.counterMul : 1, counterPoise: counter ? this.counterPoise : 1, counterKind: counter ? this.counterKind : null,
      stage: 0, stages, skill: S ? S.id : null, armor: S ? (S.armor || 1) : 1, dr: S ? (S.dr || 0) : 0, finisher: !!move.finisher,
      target: null, lunge: move.lunge || 0, paid: sta0 - this.stamina,
    };
    this.counterT = 0;
    this.dodge = null; this.parryT = 0; // an attack out of a roll / a guard press ends both
    // aim: toward the lock target, else the nearest enemy around the input direction (soft aim), else the input direction
    const fy = this._faceYaw();
    const dir = this._moveDir(_d);
    let tgt = this.lockTarget;
    if (fy != null) this.yaw = fy;
    else {
      const want = dir.lengthSq() > 0.01 ? Math.atan2(dir.x, dir.z) : this.yaw;
      tgt = this._softTarget(want, move.reach);
      this.yaw = tgt ? Math.atan2(tgt.pos.x - this.pos.x, tgt.pos.z - this.pos.z) : want;
    }
    this.attack.target = tgt || null;
    this._lean = this._leanGoal(tgt);
    this.attack.lunge = this._lungeFor(move, tgt);
    this.noise = Math.max(this.noise, 18);
    this.setState('attack');
    this.events.emit('player:attack', { kind, step, weapon: Wp.id, move, skill: this.attack.skill });
  }

  /** A heavy that has only just started becomes the weapon skill (guard pressed right after heavy). */
  _heavyToSkill() {
    const a = this.attack, sta = this.stamina, ex = this.exhaustT;
    this.stamina = Math.min(this.staminaMax, this.stamina + (a.paid || 0)); this.exhaustT = 0;
    this._startAttack('skill');
    if (this.attack === a) { this.stamina = sta; this.exhaustT = ex; } // refused (no stamina): the heavy goes on
  }

  _attackStep(dt, dir) {
    if (!this.attack || !this.attack.move) { this.attack = null; this.weaponSeg.active = false; this.setState('idle'); return; }
    const a = this.attack, W = TUNING.walk;
    let m = a.move;
    const prevT = a.t;
    a.t += dt;
    const tgt = a.target && a.target.alive !== false && a.target.pos ? a.target : null;
    const tgtYaw = tgt ? Math.atan2(tgt.pos.x - this.pos.x, tgt.pos.z - this.pos.z) : null;
    if (tgt) this._lean += (this._leanGoal(tgt) - this._lean) * (1 - Math.exp(-14 * dt));
    // early aim correction
    if (prevT < W.attackAimWindow) {
      const want = tgtYaw != null ? tgtYaw : (dir.lengthSq() > 0.01 ? Math.atan2(dir.x, dir.z) : null);
      if (want != null) this.yaw += clamp(angDiff(this.yaw, want), -W.turnRate * dt, W.turnRate * dt);
    } else if (tgtYaw != null && a.phase === 'windup') {
      this.yaw += clamp(angDiff(this.yaw, tgtYaw), -W.attackTurnRate * dt, W.attackTurnRate * dt);
    }
    // heavy charge: a button still held at the end of the windup holds the pose (a.t stays just short of the swing)
    // until it is released or the charge is full — then the swing goes out.
    const windup = m.windup;
    if (a.kind === 'heavy' && m.chargeMax && a.phase === 'windup' && !a.released && a.t >= m.windup) {
      if (this.input.attackHHeld && a.charge < m.chargeMax) {
        a.charge = Math.min(m.chargeMax, a.charge + dt);
        if (!a.charging) { a.charging = true; this.events.emit('player:charge', { weapon: a.weaponId }); }
        if (a.charge >= m.chargeMax) { a.charged = true; a.released = true; a.charging = false; a.t = m.windup; this.events.emit('player:charged', { weapon: a.weaponId }); }
        else a.t = m.windup - 1e-4; // hold
      } else { a.released = true; a.charging = false; }
    }
    // phases
    const tA = windup, tR = windup + m.active, tE = windup + m.active + m.recovery;
    const phase = a.t < tA ? 'windup' : a.t < tR ? 'active' : a.t < tE ? 'recovery' : 'done';
    if (phase !== a.phase) {
      a.phase = phase;
      if (phase === 'active') this.events.emit('player:swing', { kind: a.kind, weapon: a.weaponId, move: m, stage: a.stage, skill: a.skill, finisher: a.finisher, charge: m.chargeMax ? a.charge / m.chargeMax : 0 });
    }
    // skill stage i-frames (whirl entry, harpoon retreat)
    if (m.iframe && a.t >= m.iframe[0] && a.t <= m.iframe[1]) this.iframe = Math.max(this.iframe, 0.02);
    // lunge during windup+active (a.lunge is already fitted to the target; negative = step back)
    const lungeT = windup + m.active;
    let lv = a.t < lungeT && !a.charging ? a.lunge / lungeT : 0;
    if (lv > 0 && tgt) {
      const d = Math.hypot(tgt.pos.x - this.pos.x, tgt.pos.z - this.pos.z);
      if (!m.through && d < (tgt.radius ?? 0.5) + TUNING.combat.magnet.gap) lv = 0; // never push into the target (dash-through moves pass)
    }
    this.vel.x = Math.sin(this.yaw) * lv;
    this.vel.z = Math.cos(this.yaw) * lv;
    if (m.through && tgt && a.t < lungeT && !tgt.isBoss && (tgt.radius ?? 0.5) <= 1.2) this._throughStep(a, tgt, lungeT, dt);
    this._updateWeaponSeg(a, tA, tR);
    if (phase === 'done') {
      if (a.stages && a.stage + 1 < a.stages.length) {
        // next stage of a weapon skill
        a.stage++;
        m = a.move = a.stages[a.stage];
        a.t = Math.max(0, a.t - tE); a.phase = 'windup';
        a.mirror = !!m.mirror; a.finisher = a.stage === a.stages.length - 1;
        if (!m.keepHits) a.hitIds = new Set();
        if (tgtYaw != null && !m.noHit) this.yaw = tgtYaw;
        a.lunge = this._lungeFor(m, tgt);
        this.weaponSeg.active = false;
        this.events.emit('player:attack', { kind: a.kind, step: a.stage, weapon: a.weaponId, move: m, skill: a.skill });
        return;
      }
      this.attack = null; this.weaponSeg.active = false;
      this.comboT = TUNING.combat.chainWindow; // chain window after recovery
      this.setState('idle');
    }
  }

  /**
   * Dash-through (sickle '스쳐 베기'): enemies are never overlapped (they get shoved instead), so the dash slips past the
   * target's side on a half circle and ends behind it, facing it the whole way so the cut lands. Big targets and bosses
   * are not passed (plain lunge).
   */
  _throughStep(a, tgt, lungeT, dt) {
    const dx = this.pos.x - tgt.pos.x, dz = this.pos.z - tgt.pos.z, d = Math.hypot(dx, dz) || 1e-3;
    const clear = (tgt.radius ?? 0.5) + 0.65;
    if (!a.thru) a.thru = { a0: Math.atan2(dx, dz), d0: Math.max(d, clear), side: a.mirror ? -1 : 1 };
    const T = a.thru, k = clamp(a.t / lungeT, 0, 1), e = k * k * (3 - 2 * k);
    const ang = T.a0 + T.side * Math.PI * e, r = Math.max(clear, lerp(T.d0, clear + 0.3, e));
    const wx = tgt.pos.x + Math.sin(ang) * r, wz = tgt.pos.z + Math.cos(ang) * r;
    let vx = (wx - this.pos.x) / dt, vz = (wz - this.pos.z) / dt;
    const sp = Math.hypot(vx, vz), max = 26;
    if (sp > max) { vx *= max / sp; vz *= max / sp; }
    this.vel.x = vx; this.vel.z = vz;
    this.yaw = Math.atan2(-dx, -dz);
  }

  /** Current damage multiplier and poise for the active attack (charge-aware). */
  attackPower() {
    const a = this.attack; if (!a) return null;
    const m = a.move;
    let mul = m.mul, poise = m.poise;
    if (a.kind === 'heavy' && m.chargeMax) { const k = a.charge / m.chargeMax; mul = lerp(m.mul, m.chargedMul, k); poise = lerp(m.poise, m.chargedPoise, k); }
    if (a.counter) { mul *= a.counterMul || TUNING.combat.counterMul; poise *= a.counterPoise || 1; }
    return { mul, poise, base: m.mul, basePoise: m.poise };
  }

  _updateWeaponSeg(a, tA, tR) {
    const seg = this.weaponSeg, m = a.move;
    const chest = _w.set(this.pos.x, this.pos.y + 1.15, this.pos.z);
    seg.base.copy(chest);
    if (a.phase !== 'active' || m.noHit) {
      // keep prevTip at the swing start so the first active step sweeps from there
      const k0 = 0;
      this._tipAt(m, a, k0, seg.prevTip); this._tipAt(m, a, k0, seg.hitPrev, 0);
      seg.tip.copy(seg.prevTip); seg.hitTip.copy(seg.hitPrev);
      seg.active = false;
      return;
    }
    seg.prevTip.copy(seg.tip); seg.hitPrev.copy(seg.hitTip);
    const k = clamp((a.t - tA) / Math.max(1e-3, tR - tA), 0, 1);
    this._tipAt(m, a, k, seg.tip); this._tipAt(m, a, k, seg.hitTip, 0);
    seg.active = true;
  }

  /** How much the drawn swing leans toward its target: rise per metre from the feet of one to the feet of the other. 0 on level ground and for bosses. */
  _leanGoal(tgt) {
    if (!tgt?.pos || tgt.isBoss) return 0;
    const dy = tgt.pos.y - this.pos.y, h = Math.abs(dy) - 0.1;
    if (!(h > 0) || h > 2) return 0;
    return Math.sign(dy) * Math.min(0.55, h / Math.max(1, Math.hypot(tgt.pos.x - this.pos.x, tgt.pos.z - this.pos.z)));
  }

  /** End of the weapon at k (0..1) of the swing. lean: rise per metre ahead (thrusts and level sweeps only; an overhead blow comes down to the ground anyway). */
  _tipAt(m, a, k, out, lean = this._lean) {
    const reach = m.reach;
    const yaw = this.yaw;
    const fx = Math.sin(yaw), fz = Math.cos(yaw), rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const cx = this.pos.x, cy = this.pos.y + 1.15, cz = this.pos.z;
    if (m.thrust) {
      const r = lerp(reach * 0.45, reach, k);
      out.set(cx + fx * r, cy - 0.1, cz + fz * r);
    } else if (m.overhead) {
      const ang = lerp(70, -35, k) * D2R; // from above head down to the ground in front
      out.set(cx + fx * Math.cos(ang) * reach, cy + Math.sin(ang) * reach, cz + fz * Math.cos(ang) * reach);
    } else {
      const half = (m.arc || 90) / 2;
      let deg = lerp(half, -half, k); // sweep right-to-left (from the player's right)
      if (a.mirror) deg = -deg;
      const ang = deg * D2R;
      const dx = fx * Math.cos(ang) + rx * Math.sin(ang), dz = fz * Math.cos(ang) + rz * Math.sin(ang);
      out.set(cx + dx * reach, cy - (m.low ? 0.75 : 0.15), cz + dz * reach);
    }
    if (lean && !m.overhead) out.y += lean * ((out.x - cx) * fx + (out.z - cz) * fz);
    return out;
  }

  // ---------------------------------------------------------------- flask / execute
  _startFlask() {
    const I = this.game?.sys?.items;
    const ok = I?.consumeFlask ? I.consumeFlask() : (() => { const it = this.game?.state?.items; if (!it || it.flask <= 0) return false; it.flask--; return true; })();
    if (!ok) { this.events.emit('player:flaskEmpty', {}); return; }
    const C = TUNING.combat;
    this.flaskT = C.flask.dur;
    this.flaskHealLeft = this.hpMax * (C.flask.heal * (this.derived?.flaskMul ?? 1));
    this.setState('flask');
    this.events.emit('player:flask', {});
  }

  _tryExecute() {
    const E = this.game?.sys?.enemies;
    const t = E?.findExecutable?.(this.pos, this.yaw, TUNING.combat.executeRange);
    if (!t) return false;
    this.setState('execute');
    this.executeTarget = t;
    this.events.emit('player:execute', { target: t });
    return true;
  }

  // ---------------------------------------------------------------- receiving hits
  /**
   * Called by combat when an enemy attack connects. hit: { dmg, poiseDmg, unparryable, attacker, dir:Vector3 (from attacker to player), kind, grab }
   * Returns { result: 'dodge'|'parry'|'block'|'guardbreak'|'hit'|'knockdown'|'dead'|'ignored', dmg }
   */
  receiveHit(hit) {
    if (this.state === 'dead' || this.state === 'locked') return { result: 'ignored', dmg: 0 };
    const C = TUNING.combat;
    if (this.iframe > 0 || this.state === 'execute') {
      // just dodge: the roll started right before the blow landed (within justDodge.window of its first invulnerable frame)
      const J = C.justDodge;
      // Only the roll's own invulnerable frames count (not get-up, skill or execution invulnerability).
      const d = this.state === 'dodge' ? this.dodge : null;
      const rollI = !!d && d.t >= C.dodge.iStart && d.t <= d.iEnd;
      const just = rollI && d.t <= C.dodge.iStart + J.window && this.time - this.lastJustT > J.cooldown;
      this.events.emit('player:evade', { hit, just });
      if (just) {
        this.lastJustT = this.time;
        this.counterT = J.counter; this.counterMul = J.counterMul; this.counterPoise = J.poiseMul; this.counterKind = 'just';
        this.stamina = Math.min(this.staminaMax, this.stamina + J.refund); this.staminaDelay = 0; this.exhaustT = 0;
        this.iframe = Math.max(this.iframe, J.iframe);
        this.events.emit('player:justdodge', { attacker: hit.attacker, hit });
      }
      return { result: 'dodge', dmg: 0 };
    }
    // downed, or just staggered: follow-up hits are not guaranteed (a parry press still counts)
    if ((this.state === 'knockdown' || this.hurtGuard > 0) && !(this.parryT > 0)) return { result: 'ignored', dmg: 0 };
    // is the attacker in front?
    let front = true;
    const fsrc = (hit.facingSrc && hit.facingSrc.pos) ? hit.facingSrc : hit.attacker; // projectiles: test the projectile, not its owner
    if (fsrc && fsrc.pos) {
      const tx = fsrc.pos.x - this.pos.x, tz = fsrc.pos.z - this.pos.z;
      front = Math.sin(this.yaw) * tx + Math.cos(this.yaw) * tz > 0;
    }
    // guard point (pipe '받아치기'): a frontal blow during the stance is turned aside and the strike goes out at once
    const ga = this.state === 'attack' ? this.attack : null, gp = ga && ga.move.guardPoint;
    if (gp && !hit.unparryable && front && ga.phase === 'windup' && ga.t >= gp[0] && ga.t <= gp[1]) {
      ga.counter = true; ga.counterMul = ga.move.guardMul || C.perfectCounterMul; ga.counterPoise = ga.move.guardPoise || 1; ga.counterKind = 'parry';
      ga.guarded = true; ga.t = Math.max(ga.t, ga.move.windup - 0.05);
      this.iframe = Math.max(this.iframe, 0.2);
      this.stamina = Math.min(this.staminaMax, this.stamina + C.parryRefund);
      this.events.emit('player:parry', { attacker: hit.attacker, hit, perfect: false, guardPoint: true });
      return { result: 'parry', dmg: 0 };
    }
    if (!hit.unparryable && front && this.parryT > 0) {
      // perfect parry: the blow lands in the first perfectParry seconds of a clean (non-spam) press
      const perfect = !this.parrySpam && (this.parryT0 - this.parryT) <= C.perfectParry;
      this.parryT = 0; this.parryGapT = 0;
      this.counterT = perfect ? C.perfectCounter : C.parryCounter;
      this.counterMul = perfect ? C.perfectCounterMul : C.counterMul; this.counterPoise = 1; this.counterKind = perfect ? 'perfect' : 'parry';
      // the press cost comes back with a little extra
      this.stamina = Math.min(this.staminaMax, this.stamina + (perfect ? C.perfectParryRefund : C.parryRefund));
      this.staminaDelay = 0; this.exhaustT = 0;
      this.setState('guard');
      this.events.emit('player:parry', { attacker: hit.attacker, hit, perfect });
      return { result: 'parry', dmg: 0 };
    }
    if (!hit.unparryable && front && this.guarding) {
      const dmg = hit.dmg * (1 - C.blockReduce);
      const left = this.stamina - hit.dmg * C.blockStaminaMul * (this.derived?.blockStaminaMul ?? 1);
      this.stamina = Math.max(0, left);
      this.staminaDelay = C.staminaDelay;
      this.applyDamage(dmg, hit, true);
      if (this.state === 'dead') return { result: 'dead', dmg };
      if (left <= 0) {
        this.exhaustT = C.exhaustTime;
        this.stunT = C.guardBreakStun; this.setState('hitstun');
        this.events.emit('player:guardbreak', { hit });
        return { result: 'guardbreak', dmg };
      }
      this.events.emit('player:block', { hit, dmg });
      return { result: 'block', dmg };
    }
    // weapon skills with armor shrug off more while winding up / hitting (and some take less damage: skill.dr)
    const armored = this.state === 'attack' && this.attack && this.attack.armor > 1 && this.attack.phase !== 'recovery';
    const P = this.poise * (armored ? this.attack.armor : 1);
    if (armored && this.attack.dr > 0) hit = { ...hit, dmg: hit.dmg * (1 - this.attack.dr) };
    this.applyDamage(hit.dmg, hit);
    if (this.state === 'dead') return { result: 'dead', dmg: hit.dmg };
    const pd = hit.poiseDmg ?? 10;
    // below the poise threshold the swing / roll keeps going (hyper-armor); only real staggers cancel it
    if (pd > P * 2 || hit.knockdown) {
      this.stunT = C.knockdown; this.setState('knockdown');
      this.hurtGuard = Math.max(this.hurtGuard, C.knockdown); // no hits while down; get-up i-frames follow
      if (hit.dir) { this.vel.x = hit.dir.x * 5; this.vel.z = hit.dir.z * 5; }
      return { result: 'knockdown', dmg: hit.dmg };
    }
    if (pd > P) {
      this.stunT = C.hitstun; this.setState('hitstun');
      this.hurtGuard = Math.max(this.hurtGuard, C.hitstunGuard ?? 0.3);
      if (hit.dir) { this.vel.x = hit.dir.x * 2.5; this.vel.z = hit.dir.z * 2.5; }
    }
    return { result: 'hit', dmg: hit.dmg };
  }

  /** Lose HP (already mitigated). Triggers death at 0. */
  applyDamage(dmg, src = {}, blocked = false) {
    if (this.state === 'dead') return;
    this.hp -= Math.max(0, dmg);
    this.events.emit('player:hurt', { dmg, src, blocked, hp: this.hp });
    if (this.hp <= 0) this.die(src);
  }

  die(src = {}) {
    if (this.state === 'dead') return;
    this.hp = 0;
    this.attack = null; this.weaponSeg.active = false; this.dodge = null; this.lockTarget = null; this.buffer = null;
    this.vel.set(0, 0, 0);
    this.setState('dead');
    this.events.emit('player:death', { src, pos: this.pos.clone() });
  }
}
