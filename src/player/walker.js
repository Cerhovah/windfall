// Walker: on-foot dark-fantasy RPG controller (GDD 8). Replaces the wingboard as game.player and keeps the same
// outward API (pos, vel, yaw, state, teleport, lock, unlock, respawn, safe, surface, abilities, input...).
// Gliding (prologue fall, '꼬리바람' contract cloak) is delegated to an internal Wingboard.
//
// States: idle | move | air | glide | dodge | attack | guard | hitstun | knockdown | flask | execute | swim | dead | locked
import * as THREE from 'three';
import { TUNING } from './tuning.js';
import { Wingboard } from './wingboard.js';
import { physics } from '../world/physicsWorld.js';
import { normal } from '../world/heightfield.js';
import { WEAPONS } from '../data/weapons.js';
import { clamp, lerp } from '../core/noise.js';
import { lineOfSight } from '../systems/steer.js';

const D2R = Math.PI / 180;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();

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
    this.parryT = 0; this.lastParryPress = -9; this.counterT = 0;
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
    this.weaponSeg = { base: new THREE.Vector3(), tip: new THREE.Vector3(), prevTip: new THREE.Vector3(), active: false };
    this.time = 0;

    this.input = {
      move: { x: 0, y: 0 }, camYaw: 0, sprint: false,
      dodgePressed: false, jumpPressed: false, jumpHeld: false, jumpReleased: false,
      attackLPressed: false, attackHPressed: false, attackHHeld: false,
      guardPressed: false, guardHeld: false, lockPressed: false, lockSwitch: 0,
      flaskPressed: false, interactPressed: false, crouch: false, flap: false,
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
    this.events.emit('player:state', { from: this.prevState, to: s });
  }

  teleport(x, y, z, yaw) {
    const gy = physics.groundAt(x, z, y ?? 9999).y;
    this.pos.set(x, y ?? gy + 0.02, z);
    if (y != null && y < gy) this.pos.y = gy + 0.02;
    this.vel.set(0, 0, 0);
    this.speed = 0;
    if (yaw !== undefined) this.yaw = yaw;
    this.attack = null; this.dodge = null; this.weaponSeg.active = false;
    this.setState(this.lockReason ? 'locked' : (this.state === 'dead' ? 'dead' : 'idle'));
    this.safe.copy(this.pos);
  }

  lock(reason = 'cutscene') { this.lockReason = reason; this.vel.set(0, 0, 0); this.speed = 0; this.attack = null; this.weaponSeg.active = false; this.setState('locked'); }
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
    this.state = 'idle';
    this.hp = this.hpMax; this.stamina = this.staminaMax;
    this.exhaustT = 0; this.iframe = 1.0; this.lockTarget = null;
    this.teleport(x, y, z, yaw);
    this.events.emit('player:revive', {});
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
    this.parryT = Math.max(0, this.parryT - dt);
    this.counterT = Math.max(0, this.counterT - dt);
    this.exhaustT = Math.max(0, this.exhaustT - dt);
    this.comboT = Math.max(0, this.comboT - dt);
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
    if (inp.attackLPressed) this.buffer = { type: 'light', t: C.inputBuffer };
    if (inp.attackHPressed) this.buffer = { type: 'heavy', t: C.inputBuffer };
    if (inp.dodgePressed) this.buffer = { type: 'dodge', t: C.inputBuffer };
    if (this.buffer) { this.buffer.t -= dt; if (this.buffer.t <= 0) this.buffer = null; }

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
    i.guardPressed = i.lockPressed = i.flaskPressed = i.interactPressed = i.flap = false; i.lockSwitch = 0;
  }

  // ---------------------------------------------------------------- lock-on
  _lockStep(inp, dt = 0) {
    const E = this.game?.sys?.enemies;
    const L = TUNING.combat.lock;
    if (inp.lockPressed) {
      if (this.lockTarget) this.lockTarget = null;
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
        this.lockTarget = null; this._resetLockLos(); this.events.emit('player:lock', { target: null });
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
    const water = !g.platform && g.y < -0.6;
    if (water && this.pos.y < 0.05) { this.setState('swim'); this.onWater = true; return; }
    this.onWater = false;
    this.surface = g.surface || 'grass';
    this.groundNormal.set(g.nx, g.ny, g.nz);

    // ---- action starts (from idle/move/guard, or cancel windows) ----
    const free = this.state === 'idle' || this.state === 'move' || this.state === 'guard';
    const canAct = this.exhaustT <= 0;
    if (this.state === 'attack' && this.attack && this.attack.t >= this.attack.move.cancel && this.buffer) {
      if (this.buffer.type === 'dodge' && canAct) this._startDodge();
      else if ((this.buffer.type === 'light' || this.buffer.type === 'heavy') && canAct && this.attack.phase === 'recovery') this._startAttack(this.buffer.type);
    } else if (this.state === 'dodge' && this.dodge && this.dodge.t >= this.dodge.dur - C.dodge.recovery && this.buffer && canAct) {
      if (this.buffer.type === 'light' || this.buffer.type === 'heavy') this._startAttack(this.buffer.type, true);
    } else if (free && this.buffer && canAct) {
      if (this.buffer.type === 'dodge') this._startDodge();
      else this._startAttack(this.buffer.type);
    }
    if (free) {
      if (inp.flaskPressed) this._startFlask();
      else if (inp.interactPressed && this._tryExecute()) { /* executing (a failed execute falls through to the jump: pad A is both) */ }
      else if (inp.jumpPressed && this.exhaustT <= 0) { this.vel.y = W.jumpV * (this.mods.jumpMul || 1); this.pos.y += 0.05; this.airTime = 0; this.setState('air'); this.events.emit('player:jump', {}); return; }
    }

    // guard
    if (inp.guardPressed && (free || this.state === 'attack' && this.attack?.phase === 'recovery')) {
      const spam = this.time - this.lastParryPress < C.parrySpamGap;
      this.parryT = (spam ? C.parrySpamWindow : C.parryWindow) + (spam ? 0 : (this.derived?.parryWindowAdd || 0));
      this.lastParryPress = this.time;
      if (this.state === 'attack') { this.attack = null; this.weaponSeg.active = false; }
      this.setState('guard');
    }
    this.guarding = this.state === 'guard' && inp.guardHeld;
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
        if (this.state === 'guard') targetSpeed = Math.min(targetSpeed, W.walk);
        if (this.exhaustT > 0) targetSpeed *= C.exhaustMove;
        if (sprint) { this.stamina -= W.runStamina * dt; this.staminaDelay = 0.3; if (this.stamina <= 0) { this.stamina = 0; this.exhaustT = C.exhaustTime; } this.noise = Math.max(this.noise, 12); }
        else if (mag > 0.1) this.noise = Math.max(this.noise, 4);
        faceTo = locked && !sprint ? this._faceYaw() : (mag > 0.1 ? Math.atan2(dir.x, dir.z) : null);
        if (this.state !== 'guard') this.setState(mag > 0.1 ? 'move' : 'idle');
        break;
      }
      case 'attack': this._attackStep(dt, dir); return this._integrateGround(dt, g);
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

  _integrateGround(dt, g, noSlopeBlock = false) {
    const W = TUNING.walk;
    // block walking up slopes steeper than maxSlope
    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
    const g2 = physics.groundAt(nx, nz, this.pos.y + W.stepUp + 0.05, W.stepUp);
    const rise = g2.y - this.pos.y;
    if (!noSlopeBlock && !g2.platform && rise > 0.02) {
      const n = normal(nx, nz, 1.5);
      if (n.y < Math.cos(W.maxSlopeDeg * D2R)) { this.vel.x *= 0.2; this.vel.z *= 0.2; return; }
    }
    if (rise > W.stepUp + 0.05) { this.vel.x = 0; this.vel.z = 0; return; }
    this.pos.x = nx; this.pos.z = nz;
    if (g2.platform && g2.platform.vx !== undefined) { this.pos.x += (g2.platform.vx || 0) * dt; this.pos.z += (g2.platform.vz || 0) * dt; }
    const gap = this.pos.y - g2.y;
    if (gap > 0.55) { this.vel.y = 0; this.airTime = 0; this.setState('air'); return; }
    this.pos.y = g2.y;
    this.vel.y = 0;
    // slide off very steep ground
    const n = normal(this.pos.x, this.pos.z, 1.5);
    if (!g2.platform && n.y < 0.55) { this.vel.x += n.x * 9 * dt; this.vel.z += n.z * 9 * dt; }
  }

  // ---------------------------------------------------------------- air / glide / swim
  _air(dt) {
    const W = TUNING.walk, inp = this.input;
    this.airTime += dt;
    this.vel.y -= W.gravity * dt;
    const dir = this._moveDir(_d);
    this.vel.x += dir.x * 4 * dt; this.vel.z += dir.z * 4 * dt;
    const hs = Math.hypot(this.vel.x, this.vel.z); if (hs > 1) this.yaw += clamp(angDiff(this.yaw, Math.atan2(this.vel.x, this.vel.z)), -6 * dt, 6 * dt);
    if (inp.jumpPressed && this.airTime > 0.15 && this.abilities.cloak) { this.startGlide(); return; }
    const prevY = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);
    const g = physics.groundAt(this.pos.x, this.pos.z, Math.max(prevY, this.pos.y) + 0.3, 0.6);
    if (this.vel.y > 0) { const ceil = physics.ceilingAt(this.pos.x, this.pos.z, prevY + 1.7); if (this.pos.y + 1.7 > ceil) { this.pos.y = ceil - 1.7; this.vel.y = 0; } }
    const water = !g.platform && g.y < -0.6;
    const gy = water ? 0 : g.y;
    if (this.pos.y > gy) return;
    this.pos.y = gy;
    const vy = -this.vel.y;
    this.vel.y = 0;
    if (water) { this.setState('swim'); this.events.emit('player:splash', { speed: vy }); return; }
    this._land(vy);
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

  _glide(dt) {
    const w = this.wing, inp = this.input;
    w.input.move.x = inp.move.x; w.input.move.y = inp.move.y;
    w.input.jumpPressed = inp.jumpPressed; w.input.jumpHeld = inp.jumpHeld; w.input.crouch = inp.sprint;
    w.input.flap = inp.flap; w.input.grappleHeld = false;
    w.step(dt);
    this.pos.copy(w.pos); this.vel.copy(w.vel); this.yaw = w.yaw;
    this.pitch = w.pitch; this.bank = w.bank; this.speed = w.speed; this.updraft = w.updraft; this.inJet = w.inJet; this.stalling = w.stalling;
    if (w.state === 'glide' || w.state === 'grapple') return;
    if (w.state === 'air') { this.airTime = 0.2; this.setState('air'); return; } // wings folded
    if (w.state === 'sink') { this.pos.y = Math.max(this.pos.y, -0.2); this.setState('swim'); return; }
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
  _startDodge() {
    const C = TUNING.combat;
    this.buffer = null;
    const wr = this.weightRatio;
    const tier = C.dodgeWeight.find((t) => wr <= t.max) || C.dodgeWeight[2];
    let cost = tier.stamina + (this.mods.dodgeCostAdd || 0) + (this.derived?.dodgeCostAdd || 0);
    if (this.dodgeChain >= 2) cost *= C.dodge.chainMul;
    if (!this.useStamina(cost)) return;
    const dir = this._moveDir(_d);
    let back = false;
    if (dir.lengthSq() < 0.01) { dir.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); back = true; }
    dir.normalize();
    if (this.lockTarget) {
      const tx = this.lockTarget.pos.x - this.pos.x, tz = this.lockTarget.pos.z - this.pos.z;
      const ang = Math.acos(clamp((dir.x * tx + dir.z * tz) / (Math.hypot(tx, tz) || 1), -1, 1));
      if (ang > 135 * D2R) back = true;
    }
    this.attack = null; this.weaponSeg.active = false;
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
  _startAttack(type, fromRoll = false) {
    const Wp = this.weapon;
    this.buffer = null;
    let kind = type, move, step = 0;
    if (type === 'light') {
      if (fromRoll || this.time - this.lastDodgeEnd < 0.3) { kind = 'roll'; move = Wp.roll; }
      else if (this.state === 'move' && this.speed > TUNING.walk.jog + 1) { kind = 'run'; move = Wp.run; }
      else {
        step = (this.attack && this.attack.kind === 'light') || this.comboT > 0 ? (this.combo + 1) % Wp.light.length : 0;
        move = Wp.light[step];
      }
    } else { move = Wp.heavy; kind = 'heavy'; }
    const cost = move.stamina * (this.derived?.attackStaminaMul ?? 1);
    if (!this.useStamina(cost)) return;
    this.combo = kind === 'light' ? step : 0;
    this.attack = { weaponId: Wp.id, kind, step, move, phase: 'windup', t: 0, charge: 0, hitIds: new Set(), mirror: !!move.mirror, counter: this.counterT > 0 };
    this.counterT = 0;
    // aim: toward lock target, else toward move input, else keep facing
    const fy = this._faceYaw();
    const dir = this._moveDir(_d);
    if (fy != null) this.yaw = fy; else if (dir.lengthSq() > 0.01) this.yaw = Math.atan2(dir.x, dir.z);
    this.noise = Math.max(this.noise, 18);
    this.setState('attack');
    this.events.emit('player:attack', { kind, step, weapon: Wp.id, move });
  }

  _attackStep(dt, dir) {
    if (!this.attack || !this.attack.move) { this.attack = null; this.weaponSeg.active = false; this.setState('idle'); return; }
    const a = this.attack, m = a.move, W = TUNING.walk;
    const prevT = a.t;
    a.t += dt;
    // early aim correction
    if (prevT < W.attackAimWindow) {
      const fy = this._faceYaw();
      const want = fy != null ? fy : (dir.lengthSq() > 0.01 ? Math.atan2(dir.x, dir.z) : null);
      if (want != null) this.yaw += clamp(angDiff(this.yaw, want), -W.turnRate * dt, W.turnRate * dt);
    } else if (this.lockTarget && a.phase === 'windup') {
      this.yaw += clamp(angDiff(this.yaw, this._faceYaw()), -W.attackTurnRate * dt, W.attackTurnRate * dt);
    }
    // heavy charge: holding the button at the end of windup holds the pose until chargeMax
    let windup = m.windup;
    if (a.kind === 'heavy' && m.chargeMax) {
      if (a.phase === 'windup' && a.t >= m.windup && this.input.attackHHeld && a.charge < m.chargeMax) {
        a.charge = Math.min(m.chargeMax, a.charge + dt);
        a.t = m.windup; // hold
        a.charging = true;
      } else a.charging = false;
      windup = m.windup;
    }
    // phases
    const tA = windup, tR = windup + m.active, tE = windup + m.active + m.recovery;
    const phase = a.t < tA ? 'windup' : a.t < tR ? 'active' : a.t < tE ? 'recovery' : 'done';
    if (phase !== a.phase) {
      a.phase = phase;
      if (phase === 'active') this.events.emit('player:swing', { kind: a.kind, weapon: a.weaponId });
    }
    // lunge during windup+active
    const lungeT = windup + m.active;
    const lv = a.t < lungeT && !a.charging ? (m.lunge || 0) / lungeT : 0;
    let lungeMul = 1;
    if (this.lockTarget) { const d = this.lockTarget.pos.distanceTo(this.pos); if (d < 1.4) lungeMul = 0; }
    this.vel.x = Math.sin(this.yaw) * lv * lungeMul;
    this.vel.z = Math.cos(this.yaw) * lv * lungeMul;
    this._updateWeaponSeg(a, tA, tR);
    if (phase === 'done') {
      this.attack = null; this.weaponSeg.active = false;
      this.comboT = 0.35; // chain window after recovery
      this.setState('idle');
    }
  }

  /** Current damage multiplier and poise for the active attack (charge-aware). */
  attackPower() {
    const a = this.attack; if (!a) return null;
    const m = a.move;
    let mul = m.mul, poise = m.poise;
    if (a.kind === 'heavy' && m.chargeMax) { const k = a.charge / m.chargeMax; mul = lerp(m.mul, m.chargedMul, k); poise = lerp(m.poise, m.chargedPoise, k); }
    if (a.counter) mul *= TUNING.combat.counterMul;
    return { mul, poise };
  }

  _updateWeaponSeg(a, tA, tR) {
    const seg = this.weaponSeg, m = a.move;
    const chest = _w.set(this.pos.x, this.pos.y + 1.15, this.pos.z);
    seg.base.copy(chest);
    if (a.phase !== 'active') {
      // keep prevTip at the swing start so the first active step sweeps from there
      const k0 = 0;
      this._tipAt(m, a, k0, seg.prevTip);
      seg.tip.copy(seg.prevTip);
      seg.active = false;
      return;
    }
    seg.prevTip.copy(seg.tip);
    const k = clamp((a.t - tA) / Math.max(1e-3, tR - tA), 0, 1);
    this._tipAt(m, a, k, seg.tip);
    seg.active = true;
  }

  _tipAt(m, a, k, out) {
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
      out.set(cx + dx * reach, cy - 0.15, cz + dz * reach);
    }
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
    this.executeTarget = t;
    this.attack = null; this.weaponSeg.active = false;
    this.setState('execute');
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
    if (this.iframe > 0 || this.state === 'execute') { this.events.emit('player:evade', { hit }); return { result: 'dodge', dmg: 0 }; }
    const C = TUNING.combat;
    // downed, or just staggered: follow-up hits are not guaranteed (a parry press still counts)
    if ((this.state === 'knockdown' || this.hurtGuard > 0) && !(this.parryT > 0)) return { result: 'ignored', dmg: 0 };
    // is the attacker in front?
    let front = true;
    const fsrc = (hit.facingSrc && hit.facingSrc.pos) ? hit.facingSrc : hit.attacker; // projectiles: test the projectile, not its owner
    if (fsrc && fsrc.pos) {
      const tx = fsrc.pos.x - this.pos.x, tz = fsrc.pos.z - this.pos.z;
      front = Math.sin(this.yaw) * tx + Math.cos(this.yaw) * tz > 0;
    }
    if (!hit.unparryable && front && this.parryT > 0) {
      this.parryT = 0;
      this.counterT = C.parryCounter;
      this.setState('guard');
      this.events.emit('player:parry', { attacker: hit.attacker, hit });
      return { result: 'parry', dmg: 0 };
    }
    if (!hit.unparryable && front && this.guarding) {
      const dmg = hit.dmg * (1 - C.blockReduce);
      this.stamina -= hit.dmg * C.blockStaminaMul * (this.derived?.blockStaminaMul ?? 1);
      this.staminaDelay = C.staminaDelay;
      this.applyDamage(dmg, hit, true);
      if (this.state === 'dead') return { result: 'dead', dmg };
      if (this.stamina <= 0) {
        this.stamina = 0; this.exhaustT = C.exhaustTime;
        this.attack = null; this.weaponSeg.active = false; this.dodge = null;
        this.stunT = C.guardBreakStun; this.setState('hitstun');
        this.events.emit('player:guardbreak', { hit });
        return { result: 'guardbreak', dmg };
      }
      this.events.emit('player:block', { hit, dmg });
      return { result: 'block', dmg };
    }
    this.applyDamage(hit.dmg, hit);
    if (this.state === 'dead') return { result: 'dead', dmg: hit.dmg };
    const P = this.poise;
    const pd = hit.poiseDmg ?? 10;
    // below the poise threshold the swing / roll keeps going (hyper-armor); only real staggers cancel it
    if (pd > P * 2 || hit.knockdown) {
      this.attack = null; this.weaponSeg.active = false; this.dodge = null;
      this.stunT = C.knockdown; this.setState('knockdown');
      this.hurtGuard = Math.max(this.hurtGuard, C.knockdown); // no hits while down; get-up i-frames follow
      if (hit.dir) { this.vel.x = hit.dir.x * 5; this.vel.z = hit.dir.z * 5; }
      return { result: 'knockdown', dmg: hit.dmg };
    }
    if (pd > P) {
      this.attack = null; this.weaponSeg.active = false; this.dodge = null;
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
    this.attack = null; this.weaponSeg.active = false; this.dodge = null; this.lockTarget = null;
    this.vel.set(0, 0, 0);
    this.setState('dead');
    this.events.emit('player:death', { src, pos: this.pos.clone() });
  }
}
