// Wingboard player controller (GDD 6.2-6.5): board on ground, hang-glider in air, grapple, skim, wall-ride.
// Runs at a fixed 120 Hz step. Emits events on game.events.
import * as THREE from 'three';
import { TUNING } from './tuning.js';
import { physics } from '../world/physicsWorld.js';
import { height, normal } from '../world/heightfield.js';
import { clamp, lerp } from '../core/noise.js';

const D2R = Math.PI / 180;
const UP = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _t = new THREE.Vector3(), _n = new THREE.Vector3();

export class Wingboard {
  constructor(events) {
    this.events = events;
    this.pos = new THREE.Vector3(-300, 136, 330);
    this.vel = new THREE.Vector3();
    this.yaw = Math.atan2(-240, 250); // facing village initially (forward = (sin yaw, 0, cos yaw))
    this.pitch = 0;      // glide pitch (rad)
    this.bank = 0;       // glide bank (rad)
    this.speed = 0;      // scalar speed in glide / along board
    this.state = 'ground'; // ground | air | glide | grapple | tumble | sink | wall | locked
    this.prevState = 'ground';
    this.airTime = 0;
    this.groundTime = 0;
    this.lastGrounded = 0;
    this.jumpCharge = 0;
    this.chargingJump = false;
    this.tumbleT = 0;
    this.sinkT = 0;
    this.flapCd = 0;
    this.wallT = 0; this.wallCd = 0; this.wallNormal = new THREE.Vector3();
    this.crouch = false;
    this.tuck = false;
    this.surface = 'grass';
    this.groundNormal = new THREE.Vector3(0, 1, 0);
    this.onWater = false;
    this.platform = null;
    this.safe = this.pos.clone();
    this.safeTimer = 0;
    this.inJet = null;
    this.updraft = 0;
    this.grapple = { anchor: null, L: 0, t: 0, target: null, chainWindow: 0 };
    this.abilities = { grapple: false, flap: false, skimLow: false, skimJump: false, wall: false, reel: false, chain: false, iceBlade: false };
    this.mods = { CdMul: 1, C0Add: 0, diveMul: 1, jumpMul: 1, flapMul: 1, upBias: 0, noGrapple: false };
    this.assist = { autoLevelMul: 1, stallMinus: 0, aimCone: 0 };
    this.invertAir = false;
    this.input = { move: { x: 0, y: 0 }, jumpHeld: false, jumpPressed: false, jumpReleased: false, crouch: false, flap: false, grappleHeld: false, reelHeld: false, aimDir: new THREE.Vector3(0, 0, 1), aimOrigin: new THREE.Vector3() };
    this.proxTime = 0;
    this.lockReason = null;
    this.impactQueue = [];
    this.platformVel = new THREE.Vector3();
  }

  get forward() { return _v.set(Math.sin(this.yaw), 0, Math.cos(this.yaw)); }
  get grounded() { return this.state === 'ground' || this.state === 'tumble'; }
  get horizSpeed() { return Math.hypot(this.vel.x, this.vel.z); }

  setState(s) {
    if (s === this.state) return;
    this.prevState = this.state;
    this.state = s;
    this.events.emit('player:state', { from: this.prevState, to: s });
  }

  teleport(x, y, z, yaw) {
    this.pos.set(x, y ?? physics.groundAt(x, z).y + 0.05, z);
    this.vel.set(0, 0, 0);
    this.speed = 0;
    if (yaw !== undefined) this.yaw = yaw;
    this.grapple.anchor = null;
    this.setState(this.lockReason ? 'locked' : 'ground');
    this.safe.copy(this.pos);
  }

  lock(reason = 'cutscene') { this.lockReason = reason; this.vel.multiplyScalar(0); this.speed = 0; if (this.state !== 'locked') { this._preLock = this.state; } this.setState('locked'); }
  unlock() { this.lockReason = null; if (this.state === 'locked') this.setState('ground'); }

  respawn() {
    const g = physics.groundAt(this.safe.x, this.safe.z, this.safe.y + 0.6, 0.8);
    const bad = (!g.platform && g.y < 0) || this.safe.y - g.y > 3;
    if (bad) this.safe.set(-548, physics.groundAt(-548, 586).y + 0.05, 586); // post office fallback
    this.teleport(this.safe.x, this.safe.y + 0.2, this.safe.z);
    this.events.emit('player:respawn', { pos: this.safe.clone() });
  }

  // ---------------------------------------------------------------- step
  step(dt) {
    physics.update(dt);
    const T = TUNING;
    this.flapCd = Math.max(0, this.flapCd - dt);
    this.wallCd = Math.max(0, this.wallCd - dt);
    this.grapple.chainWindow = Math.max(0, this.grapple.chainWindow - dt);
    if (this.state === 'locked') return;

    // grapple input works from any airborne/ground state
    this._grappleInput(dt);

    switch (this.state) {
      case 'ground': this._ground(dt); break;
      case 'air': this._air(dt); break;
      case 'glide': this._glide(dt); break;
      case 'grapple': this._grappleStep(dt); break;
      case 'tumble': this._tumble(dt); break;
      case 'sink': this._sink(dt); break;
      case 'wall': this._wall(dt); break;
    }
    // structure collisions (walls)
    if (this.state !== 'sink') {
      const hit = physics.resolve(this.pos, 0.45, 1.6, this.state === 'ground' ? 0.7 : 0.3);
      if (hit) {
        const vn = this.vel.x * hit.nx + this.vel.z * hit.nz;
        if (vn < 0) {
          const impact = -vn;
          this.vel.x -= vn * hit.nx; this.vel.z -= vn * hit.nz;
          if (this.state === 'glide') this.speed = Math.max(0, this.speed - impact);
          if (impact > 8) this.events.emit('player:impact', { speed: impact, collider: hit.collider });
          if (impact > 18 && this.state === 'glide') this._startTumble(0.3);
        }
      }
    }
    // world bounds
    const R = Math.hypot(this.pos.x, this.pos.z);
    if (R > 1180) { const k = 1180 / R; this.pos.x *= k; this.pos.z *= k; }
    if (this.pos.y > 900) { this.pos.y = 900; if (this.vel.y > 0) this.vel.y = 0; }
    // cold cloud layer: before the 5th bell the sky above ~440 m pushes you down (the whale column is the way up)
    if (!this.noColdCeiling && !this.abilities.iceBlade && this.pos.y > 440 && this.updraft < 15 && this.state !== 'locked') {
      const k = Math.min(1, (this.pos.y - 440) / 40);
      this.vel.y -= 14 * k * dt;
      if (this.state === 'glide') { this.speed = Math.max(0, this.speed - 6 * k * dt); this.pitch = Math.min(this.pitch, 0.05); }
      this._flapUp = 0;
      if (!this._coldWarned) { this._coldWarned = true; this.events.emit('player:coldCeiling', {}); }
    } else if (this.pos.y < 400) this._coldWarned = false;

    // safe point
    this.safeTimer += dt;
    if (this.safeTimer > 1 && this.state === 'ground' && !this.onWater && !(this.platform && this.platform.moving) && this.groundNormal.y > Math.cos(35 * D2R) && this.speed < 30) {
      this.safeTimer = 0; this.safe.copy(this.pos);
    }
    // proximity flying (style)
    if (this.state === 'glide' && this.speed > 20) {
      const agl = this.pos.y - height(this.pos.x, this.pos.z);
      if (agl < 3 && agl > 0) this.proxTime += dt;
    }
    this.input.jumpPressed = false; this.input.jumpReleased = false; this.input.flap = false;
  }

  // ---------------------------------------------------------------- ground
  _ground(dt) {
    const T = TUNING.ground, G = TUNING.G;
    const inp = this.input;
    const g = physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.6, 0.8);
    this.platform = g.platform;
    const water = !g.platform && g.y < 0.0;
    this.onWater = water;
    const gy = water ? 0 : g.y;
    _n.set(g.nx, g.ny, g.nz);
    if (water) _n.set(0, 1, 0);
    this.groundNormal.copy(_n);
    this.surface = water ? 'water' : g.surface;
    this.groundTime += dt;
    this.lastGrounded = 0;

    // carving
    const crouch = inp.crouch;
    this.crouch = crouch;
    let speed = this.speed;
    const turnMul = crouch ? T.crouchTurnMul : 1;
    const omega = T.turnRateLow / (1 + speed / T.turnSpeedRef) * turnMul;
    const steer = -inp.move.x;
    this.yaw += steer * omega * dt * (water ? 0.6 : 1);
    if (Math.abs(steer) > 0.1 && !(this.abilities.iceBlade && (this.surface === 'snow' || this.surface === 'ice'))) speed *= 1 - T.carveLoss * dt * Math.abs(steer);

    // tangent along slope in heading direction
    const f = this.forward;
    _t.copy(f).addScaledVector(_n, -f.dot(_n)).normalize();
    const sinA = -_t.y; // positive downhill
    const cosA = Math.sqrt(Math.max(0, 1 - sinA * sinA));
    let mu = (TUNING.ground.friction[this.surface] ?? 0.05);
    if (this.abilities.iceBlade && (this.surface === 'snow' || this.surface === 'ice')) mu *= 0.5;
    let a = 0;
    if (water) {
      speed *= 1 - TUNING.water.skimDecay * dt * 3; // ~skimDecay per 1/3 s... tuned for feel
    } else {
      a += G * sinA;
      const fr = mu * G * cosA;
      if (speed > 0) a -= Math.min(fr, speed / dt);
    }
    const drag = T.airDragK * speed * speed * (crouch ? T.crouchDragMul : 1);
    a -= drag;
    if (inp.move.y > 0.1 && speed < T.pushMaxSpeed && !water) a += T.pushAccel * inp.move.y;
    if (inp.move.y < -0.1) a -= T.brake * -inp.move.y;
    speed += a * dt;
    let maxS = T.maxSpeed + (this.abilities.iceBlade && (this.surface === 'snow' || this.surface === 'ice') ? 15 : 0);
    if (speed < 0) {
      // rolling backwards on slopes: allow slight backward motion, flip heading if strong
      if (speed < -2) { this.yaw += Math.PI; speed = -speed; }
      else speed = Math.max(speed, -2);
    }
    speed = Math.min(speed, maxS);

    // steep uphill slides back
    if (_n.y < Math.cos(T.maxClimbDeg * D2R) && sinA < 0 && !water) {
      speed -= G * 0.6 * dt;
    }

    this.speed = speed;
    this.vel.copy(_t).multiplyScalar(speed);
    // slope slide sideways on very steep ground
    if (_n.y < 0.6 && !water) {
      const down = _w.set(_n.x, 0, _n.z).normalize();
      this.vel.addScaledVector(down, G * (0.6 - _n.y) * 2 * dt * 10);
    }
    // ground wind (light)
    const wind = physics.windAt(this.pos.x, this.pos.y, this.pos.z);
    this.vel.x += wind.x * 0.15 * dt * 4; this.vel.z += wind.z * 0.15 * dt * 4;
    if (g.platform && g.platform.vx !== undefined) {
      this.pos.x += (g.platform.vx || 0) * dt; this.pos.y += (g.platform.vy || 0) * dt; this.pos.z += (g.platform.vz || 0) * dt;
      this.platformVel.set(g.platform.vx || 0, g.platform.vy || 0, g.platform.vz || 0);
    } else this.platformVel.set(0, 0, 0);

    const nx = this.pos.x + this.vel.x * dt, nz = this.pos.z + this.vel.z * dt;
    const ny = this.pos.y + this.vel.y * dt;
    const g2 = physics.groundAt(nx, nz, ny + 0.6, 0.8);
    const water2 = !g2.platform && g2.y < 0;
    const gy2 = water2 ? 0 : g2.y;
    this.pos.x = nx; this.pos.z = nz;
    const gap = ny - gy2;
    const stick = 0.12 + Math.min(0.45, 9 / Math.max(speed, 1)); // stick to small bumps at low speed
    // crest launch: following the ground would need more downward acceleration than gravity provides
    let launch = gap > stick + speed * 0.04;
    if (!launch && speed > 8 && !water2 && !g2.platform && !g.platform) {
      // compare smoothed slopes 1.5 m ahead vs here (ignores micro bumps)
      const f2 = this.forward;
      const n0 = normal(this.pos.x - f2.x * 0.75, this.pos.z - f2.z * 0.75, 3.5);
      _w.set(n0.x, n0.y, n0.z);
      const vyCur = _t.copy(f2).addScaledVector(_w, -f2.dot(_w)).normalize().y * speed;
      const n1 = normal(nx + f2.x * 0.75, nz + f2.z * 0.75, 3.5);
      _w.set(n1.x, n1.y, n1.z);
      const vyNext = _t.copy(f2).addScaledVector(_w, -f2.dot(_w)).normalize().y * speed;
      const travel = speed * dt + 1.5;
      const needAcc = (vyNext - vyCur) / (travel / speed);
      if (needAcc < -G * 1.3) launch = true;
    }
    if (launch) {
      // launched off a crest / edge
      this.pos.y = ny;
      this._toAir();
      return;
    }
    this.pos.y = gy2;

    // water: need speed to skim
    if (water2) {
      const minS = this.abilities.skimLow ? TUNING.water.skimMinSpeedBell2 : TUNING.water.skimMinSpeed;
      if (speed < minS * 0.6) { this._startSink(); return; }
    }

    // jump
    if (inp.jumpHeld) { this.chargingJump = true; this.jumpCharge = Math.min(T.chargeTime, this.jumpCharge + dt); }
    if (this.chargingJump && (inp.jumpReleased || (!inp.jumpHeld && this.jumpCharge > 0))) {
      const k = this.jumpCharge / T.chargeTime;
      let jv = lerp(T.jumpV, T.chargedJumpV, k) * this.mods.jumpMul;
      if (water2 && !this.abilities.skimJump) jv *= 0.6;
      if (water2 && this.abilities.skimJump) jv = TUNING.water.bounceV;
      this.vel.addScaledVector(_n, jv * 0.35).y += jv * 0.65;
      this.pos.y += 0.05;
      this.chargingJump = false; this.jumpCharge = 0;
      this.events.emit('player:jump', { charge: k, water: water2 });
      this._toAir();
      return;
    }
  }

  /** Public: launch into ballistic flight with the current velocity. */
  launch(vel) { if (vel) this.vel.copy(vel); if (this.state === 'ground' || this.state === 'tumble') this._toAir(); }
  /** Public: smooth upward boost (used by companions). */
  boostUp(vy) { if (this.state === 'glide') this._flapUp = (this._flapUp || 0) + vy; else { this.vel.y = Math.max(this.vel.y, vy); if (this.state === 'ground') this._toAir(); } }

  _toAir() {
    if (this.state === 'ground' && this.platformVel.lengthSq() > 0) { this.vel.add(this.platformVel); this.platformVel.set(0, 0, 0); }
    this.airTime = 0;
    this.groundTime = 0;
    this.onWater = false;
    this.setState('air');
  }

  // ---------------------------------------------------------------- air (ballistic)
  _air(dt) {
    const G = TUNING.G, inp = this.input;
    this.airTime += dt;
    this.lastGrounded += dt;
    this.vel.y -= G * dt;
    // light drag
    const sp = this.vel.length();
    this.vel.multiplyScalar(1 - TUNING.ground.airDragK * sp * dt * 0.5);
    // air control: rotate horizontal velocity with A/D
    const steer = -inp.move.x;
    if (Math.abs(steer) > 0.05) {
      const ang = steer * 1.6 * dt;
      const c = Math.cos(ang), s = Math.sin(ang);
      const vx = this.vel.x, vz = this.vel.z;
      this.vel.x = vx * c + vz * s; this.vel.z = -vx * s + vz * c;
      this.yaw += ang;
    } else if (Math.hypot(this.vel.x, this.vel.z) > 1) {
      // align yaw to velocity
      const target = Math.atan2(this.vel.x, this.vel.z);
      this.yaw = angLerp(this.yaw, target, 1 - Math.exp(-6 * dt));
    }
    // updrafts help a bit while falling
    const up = physics.updraftAt(this.pos.x, this.pos.y, this.pos.z);
    this.updraft = up;
    if (up > 0) this.vel.y += up * 0.9 * dt;
    // coyote jump
    if (inp.jumpPressed && this.lastGrounded < TUNING.ground.coyoteTime && this.prevState === 'ground' && this.vel.y < 2) {
      this.vel.y += TUNING.ground.jumpV * this.mods.jumpMul;
      this.events.emit('player:jump', { charge: 0, coyote: true });
    } else if (inp.jumpPressed && this.airTime > TUNING.glide.openMinAirTime) {
      this._openGlide();
      return;
    }
    this._integrateAndLand(dt);
  }

  _openGlide() {
    const v = this.vel;
    const s = v.length();
    this.speed = Math.max(s, 4);
    this.pitch = clamp(Math.asin(clamp(v.y / Math.max(s, 1e-3), -1, 1)), TUNING.glide.pitchMinDeg * D2R, TUNING.glide.pitchMaxDeg * D2R);
    if (Math.hypot(v.x, v.z) > 0.5) this.yaw = Math.atan2(v.x, v.z);
    this.bank = 0;
    this.setState('glide');
    this.events.emit('player:glideOpen', {});
  }

  // ---------------------------------------------------------------- glide
  _glide(dt) {
    const T = TUNING.glide, G = TUNING.G, inp = this.input, M = this.mods;
    this.airTime += dt;
    // input
    let pitchIn = inp.move.y; // W (+1) = nose down by default
    if (this.invertAir) pitchIn = -pitchIn;
    const bankIn = inp.move.x;
    this.tuck = inp.crouch;
    // pitch
    if (Math.abs(pitchIn) > 0.05) this.pitch -= pitchIn * T.pitchRate * dt;
    else this.pitch = lerp(this.pitch, T.restPitchDeg * D2R, 1 - Math.exp(-T.autoLevelRate * this.assist.autoLevelMul * dt));
    if (this.tuck) this.pitch += T.tuckPitchBias * dt;
    this.pitch = clamp(this.pitch, T.pitchMinDeg * D2R, T.pitchMaxDeg * D2R);
    // bank
    if (Math.abs(bankIn) > 0.05) this.bank = clamp(this.bank + bankIn * T.bankRate * dt, -T.bankMaxDeg * D2R, T.bankMaxDeg * D2R);
    else this.bank = lerp(this.bank, 0, 1 - Math.exp(-T.autoLevelRate * 2 * this.assist.autoLevelMul * dt));

    let s = this.speed;
    const sinT = Math.sin(this.pitch);
    const Cd = T.Cd * M.CdMul * (this.tuck ? T.tuckCdMul : 1);
    const C0 = Math.max(0.02, T.C0 + M.C0Add);
    const cosB = Math.max(0.2, Math.cos(this.bank));
    let ds = -G * sinT * (sinT < 0 ? M.diveMul : 1) - Cd * s * s - C0 - T.turnDrag * s * (1 / cosB - 1);
    s += ds * dt;
    const turn = Math.min(T.turnRateMax, G * Math.tan(Math.abs(this.bank)) / Math.max(s, 8)) * Math.sign(this.bank);
    this.yaw -= turn * dt;

    // jet stream
    const jet = physics.jetAt(this.pos);
    this.inJet = jet;
    if (jet) {
      const J = TUNING.jet;
      // align heading/pitch toward tangent unless the player steers hard
      const steering = Math.abs(bankIn) > 0.6 || Math.abs(pitchIn) > 0.6;
      const k = 1 - Math.exp(-J.pull * dt * (steering ? 0.25 : 1));
      const ty = Math.atan2(jet.tangent.x, jet.tangent.z);
      const tp = Math.asin(clamp(jet.tangent.y, -1, 1));
      this.yaw = angLerp(this.yaw, ty, k);
      this.pitch = lerp(this.pitch, tp, k);
      s = lerp(s, J.speed, k);
      // pull toward center
      _w.copy(jet.point).sub(this.pos).multiplyScalar(k * 0.5);
      this.pos.add(_w);
      if (!this._wasInJet) this.events.emit('player:jetEnter', {});
    } else if (this._wasInJet) {
      s *= TUNING.jet.exitKeep;
      this.events.emit('player:jetExit', {});
    }
    this._wasInJet = !!jet;

    // flap
    if (inp.flap && this.abilities.flap && this.flapCd <= 0) {
      s += T.flapSpeed * M.flapMul;
      this.vel.y += T.flapUp * M.flapMul;
      this._flapUp = T.flapUp * M.flapMul;
      this.flapCd = T.flapCooldown;
      this.events.emit('player:flap', {});
    }
    s = clamp(s, 0, T.maxSpeed);
    this.speed = s;

    // velocity
    const cp = Math.cos(this.pitch);
    this.vel.set(Math.sin(this.yaw) * cp * s, Math.sin(this.pitch) * s, Math.cos(this.yaw) * cp * s);
    const up = physics.updraftAt(this.pos.x, this.pos.y, this.pos.z);
    this.updraft = up;
    const wind = physics.windAt(this.pos.x, this.pos.y, this.pos.z);
    this.vel.addScaledVector(wind, T.windInfluence * (up > 3 ? 0.25 : 1)); // columns are 'sticky' so circling works
    // thermal capture: gently drift toward the column centre so circling anywhere inside keeps you in it
    const U = up > 1 ? physics.lastUpdraft : null;
    if (U && U.radius < 40) { const k = Math.min(1, 1.2 * dt); this.pos.x += (U.x - this.pos.x) * k; this.pos.z += (U.z - this.pos.z) * k; }
    this.vel.y += up + M.upBias;
    if (this._flapUp > 0) { this.vel.y += this._flapUp; this._flapUp = Math.max(0, this._flapUp - 8 * dt); }
    // stall
    const stallSpeed = T.stallSpeed - this.assist.stallMinus;
    if (s < stallSpeed && !jet) {
      this.vel.y -= (stallSpeed - s) * T.stallSink * (1 - Math.min(1, up / 8));
      this.pitch -= T.stallPitchDown * dt;
      this.stalling = true;
    } else this.stalling = false;

    // fold wings
    if (inp.jumpPressed && this.airTime > 0.25) {
      this.setState('air');
      this.events.emit('player:glideClose', {});
      this.airTime = 0.2;
    }
    // wall ride start
    if (this.abilities.wall && inp.crouch && this.wallCd <= 0 && s >= TUNING.wallRide.minSpeed) {
      const wn = this._findWall();
      if (wn) {
        this.wallNormal.copy(wn); this.wallT = TUNING.wallRide.duration; this.setState('wall');
        this.events.emit('player:wallride', {});
      }
    }
    this._integrateAndLand(dt);
  }

  _findWall() {
    const maxD = TUNING.wallRide.maxDist;
    const right = _w.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    for (const side of [1, -1]) {
      const px = this.pos.x + right.x * maxD * side, pz = this.pos.z + right.z * maxD * side;
      if (height(px, pz) > this.pos.y + 1.0) {
        return new THREE.Vector3(-right.x * side, 0, -right.z * side);
      }
    }
    return null;
  }

  _wall(dt) {
    this.wallT -= dt;
    const n = this.wallNormal;
    // move horizontally along wall
    const f = this.forward;
    const along = _t.copy(f).addScaledVector(n, -f.dot(n)).normalize();
    this.vel.copy(along).multiplyScalar(this.speed);
    this.vel.y = 0;
    this.speed = Math.max(0, this.speed - 1.5 * dt);
    this.yaw = Math.atan2(along.x, along.z);
    this.pos.addScaledVector(this.vel, dt);
    // keep near wall
    const gh = height(this.pos.x, this.pos.z);
    if (this.pos.y < gh + 0.5) this.pos.y = gh + 0.5;
    if (this.wallT <= 0 || !this.input.crouch || this.input.jumpPressed) {
      this.wallCd = TUNING.wallRide.cooldown;
      if (this.input.jumpPressed) { this.speed += 4; this.vel.addScaledVector(n, 6); }
      this.setState('glide');
    }
  }

  // ---------------------------------------------------------------- grapple
  _grappleInput(dt) {
    const g = this.grapple, inp = this.input;
    // find target every step (cheap)
    g.target = null;
    if (!this.abilities.grapple || this.mods.noGrapple || this.state === 'sink' || this.state === 'tumble') { if (this.state === 'grapple') this._release(false); return; }
    if (this.state !== 'grapple') g.target = this.findAnchorTarget();
    if (this.state !== 'grapple' && inp.grappleHeld && !g._held && g.target) {
      g.anchor = g.target;
      const dist = g.anchor.pos.distanceTo(this.pos);
      g.L = Math.max(TUNING.grapple.minRope, dist);
      g.t = 0;
      // wind yank: the hook pulls you toward the anchor so a grab from low speed still swings you up
      const spd = this.state === 'glide' ? this.speed : this.vel.length();
      if (this.state === 'glide') { const cp = Math.cos(this.pitch); this.vel.set(Math.sin(this.yaw) * cp * spd, Math.sin(this.pitch) * spd, Math.cos(this.yaw) * cp * spd); }
      _w.copy(g.anchor.pos).sub(this.pos).normalize();
      const yank = Math.max(0, 16 - spd * 0.5);
      this.vel.addScaledVector(_w, yank);
      if (this.vel.y < 4) this.vel.y += 4;
      g.L = Math.max(TUNING.grapple.minRope, dist * (spd < 14 ? 0.72 : 0.9));
      g.autoReel = 1.0;
      if (this.state === 'glide') { /* keep velocity */ }
      if (this.state === 'ground') { this.pos.y += 0.1; }
      this.setState('grapple');
      this.events.emit('player:grapple', { anchor: g.anchor, chain: g.chainWindow > 0 });
      if (g.anchor.onAttach) g.anchor.onAttach(this);
    }
    if (this.state === 'grapple' && (!inp.grappleHeld || g.t > TUNING.grapple.maxAttach)) this._release(true);
    g._held = inp.grappleHeld && this.state === 'grapple' ? true : inp.grappleHeld && !g.target ? false : inp.grappleHeld;
  }

  findAnchorTarget() {
    const T = TUNING.grapple;
    const range = T.range;
    const cone = (T.aimConeDeg + this.assist.aimCone) * D2R;
    const dir = this.input.aimDir, origin = this.input.aimOrigin;
    let best = null, bestScore = -1;
    for (const a of physics.anchors) {
      if (a.enabled && !a.enabled()) continue;
      const d = a.pos.distanceTo(this.pos);
      if (d > range || d < 2) continue;
      _w.copy(a.pos).sub(origin).normalize();
      const ang = Math.acos(clamp(_w.dot(dir), -1, 1));
      if (ang > cone) continue;
      const score = 0.7 * (1 - ang / cone) + 0.3 * (1 - d / range);
      if (score > bestScore) { bestScore = score; best = a; }
    }
    return best;
  }

  _grappleStep(dt) {
    const g = this.grapple, G = TUNING.G;
    g.t += dt;
    const a = g.anchor.pos;
    this.vel.y -= G * dt;
    // input swing: A/D adds sideways push, W adds forward pump
    const inp = this.input;
    const right = _w.set(-Math.cos(this.yaw), 0, Math.sin(this.yaw));
    this.vel.addScaledVector(right, inp.move.x * 6 * dt);
    if (inp.move.y > 0) this.vel.addScaledVector(this.forward, 4 * dt);
    // reel
    if (inp.reelHeld && this.abilities.reel) g.L = Math.max(TUNING.grapple.minRope, g.L - TUNING.grapple.reelSpeed * dt);
    if (g.autoReel > 0) { g.autoReel -= dt; g.L = Math.max(TUNING.grapple.minRope, g.L - 5 * dt); }
    const prevHead = this.pos.y + 1.6;
    this.pos.addScaledVector(this.vel, dt);
    // constraint
    _t.copy(this.pos).sub(a);
    const d = _t.length();
    if (d > g.L) {
      _t.multiplyScalar(1 / d);
      this.pos.copy(a).addScaledVector(_t, g.L);
      const vr = this.vel.dot(_t);
      if (vr > 0) this.vel.addScaledVector(_t, -vr);
    }
    if (Math.hypot(this.vel.x, this.vel.z) > 1) this.yaw = angLerp(this.yaw, Math.atan2(this.vel.x, this.vel.z), 1 - Math.exp(-5 * dt));
    // ground contact
    if (this.vel.y > 0) {
      const ceil = physics.ceilingAt(this.pos.x, this.pos.z, Math.min(prevHead, this.pos.y + 1.6));
      if (this.pos.y + 1.6 > ceil) { this.pos.y = ceil - 1.6; this.vel.y = 0; }
    }
    const gg = physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.5);
    const water = !physics.interior && !gg.platform && gg.y < 0;
    if (water && this.pos.y < 0) { this.pos.y = 0; this._release(false); return; }
    if (this.pos.y < gg.y) { this.pos.y = gg.y; if (this.vel.y < 0) this.vel.y = 0; }
  }

  _release(boost) {
    const g = this.grapple;
    if (!g.anchor) { if (this.state === 'grapple') this.setState('air'); return; }
    if (boost) this.vel.multiplyScalar(TUNING.grapple.releaseBoost);
    this.events.emit('player:release', { anchor: g.anchor, speed: this.vel.length() });
    g.anchor = null;
    g.chainWindow = this.abilities.chain ? 1 : 0;
    this.airTime = 0.3;
    if (this.input.jumpHeld) this._openGlide();
    else this.setState('air');
  }

  // ---------------------------------------------------------------- landing / integration
  _integrateAndLand(dt) {
    const prevY = this.pos.y;
    this.pos.addScaledVector(this.vel, dt);
    const g = physics.groundAt(this.pos.x, this.pos.z, Math.max(prevY, this.pos.y), 0.5);
    const water = !physics.interior && !g.platform && g.y < 0; // no sea inside interiors (see walker._air)
    const gy = water ? 0 : g.y;
    // ceiling
    if (this.vel.y > 0) {
      const ceil = physics.ceilingAt(this.pos.x, this.pos.z, Math.min(prevY, this.pos.y) + 1.6);
      if (this.pos.y + 1.6 > ceil) { this.pos.y = ceil - 1.6; this.vel.y = 0; if (this.state === 'glide') this.pitch = Math.min(this.pitch, 0); }
    }
    if (this.pos.y > gy) return;
    // contact
    this.pos.y = gy;
    let n;
    if (water) n = _n.set(0, 1, 0);
    else if (g.platform) n = _n.set(g.nx, g.ny, g.nz);
    else { const sn = normal(this.pos.x, this.pos.z, 2.5); n = _n.set(sn.x, sn.y, sn.z); }
    const v = this.vel;
    const sp = v.length();
    const vn = v.dot(n); // negative into ground
    const angle = sp > 1e-3 ? Math.asin(clamp(-vn / sp, 0, 1)) / D2R : 0;
    const vy = -v.y;
    const L = TUNING.landing;
    // tangent velocity
    _t.copy(v).addScaledVector(n, -vn);
    const tl = _t.length();
    if (tl > 0.5) this.yaw = Math.atan2(_t.x, _t.z);
    if (water) {
      const minS = this.abilities.skimLow ? TUNING.water.skimMinSpeedBell2 : TUNING.water.skimMinSpeed;
      if (sp >= minS && angle <= TUNING.water.skimMaxAngleDeg) {
        this.speed = tl * 0.92;
        this.events.emit('player:skim', { speed: this.speed });
        this.setState('ground');
        this.onWater = true;
        return;
      }
      this._startSink();
      return;
    }
    let type, keep;
    if (this.state === 'air' && this.airTime < 0.3 && vy < 8) {
      // tiny hop: keep momentum, no landing event
      this.speed = tl;
      this.groundTime = 0;
      this.setState('ground');
      return;
    }
    if (vy > L.tumbleVy || (angle > L.normalDeg && vy > 10)) { type = 'tumble'; keep = L.tumbleKeep; }
    else if (angle <= L.featherDeg && vy <= L.featherVy) { type = 'feather'; keep = L.featherKeep; }
    else { type = 'normal'; keep = L.normalKeep; }
    this.speed = tl * keep;
    this.events.emit('player:land', { type, impact: Math.max(vy, sp * Math.sin(angle * D2R)), speed: this.speed, from: this.state, air: this.airTime });
    if (type === 'tumble') { this._startTumble(L.tumbleTime); return; }
    this.groundTime = 0;
    this.setState('ground');
  }

  _startTumble(t) {
    this.tumbleT = t;
    this.setState('tumble');
    this.events.emit('player:tumble', {});
  }

  _tumble(dt) {
    this.tumbleT -= dt;
    const g = physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.6);
    this.speed *= Math.exp(-2.5 * dt);
    const f = this.forward;
    this.vel.copy(f).multiplyScalar(this.speed);
    this.pos.addScaledVector(this.vel, dt);
    const g2 = physics.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.6);
    if (this.pos.y - g2.y > 0.6) { this.vel.y = 0; this.airTime = 0; this.setState('air'); return; }
    if (!physics.interior && !g2.platform && g2.y < 0) { this._startSink(); return; }
    this.pos.y = g2.y;
    if (this.tumbleT <= 0) this.setState('ground');
  }

  _startSink() {
    this.sinkT = TUNING.water.sinkRespawn;
    this.setState('sink');
    this.events.emit('player:splash', { speed: this.vel.length() });
    this.events.emit('player:sink', {});
    this.vel.set(0, -1, 0);
  }

  _sink(dt) {
    this.sinkT -= dt;
    this.pos.y = Math.max(this.pos.y - dt * 0.8, -1.4);
    if (this.sinkT <= 0) this.respawn();
  }
}

export function angLerp(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
