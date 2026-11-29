// Chase camera with mouse orbit, auto-recenter, speed FOV and shake (GDD 6.6).
import * as THREE from 'three';
import { TUNING } from './tuning.js';
import { height } from '../world/heightfield.js';
import { clamp, lerp } from '../core/noise.js';
import { angLerp } from './wingboard.js';
import { physics } from '../world/physicsWorld.js';

export class CameraRig {
  constructor(camera) {
    this.camera = camera;
    this.orbitYaw = 0;   // offset relative to player heading
    this.orbitPitch = 0.18;
    this.idle = 0;
    this.shakeT = 0; this.shakeAmp = 0;
    this.pos = camera.position.clone();
    this.look = new THREE.Vector3();
    this.fovOverride = null;
    this.motionComfort = false; // accessibility: lower FOV, no shake
    this.mode = 'follow'; // follow | cinematic | free
    this.cine = null;
    this.camYaw = 0;
  }

  /** Horizontal view yaw (forward = (sin, cos)); movement input is relative to this. */
  viewYaw() {
    const d = this.camera.getWorldDirection(this._vy || (this._vy = new THREE.Vector3()));
    return Math.atan2(d.x, d.z);
  }

  _walkerUpdate(dt, player, look) {
    const C = TUNING.camera, L = C.lock || { dist: 4.6, bossDist: 6.5, shoulder: 0.6 };
    const cam = this.camera;
    if (this.freeYaw == null) { this.freeYaw = player.yaw; this.freePitch = 0.28; }
    if (look && (Math.abs(look.x) > 1e-4 || Math.abs(look.y) > 1e-4)) {
      this.freeYaw -= look.x;
      this.freePitch = clamp(this.freePitch + look.y, -0.35, 1.15);
    }
    const t = player.lockTarget;
    const target = this._tgt || (this._tgt = new THREE.Vector3());
    target.set(player.pos.x, player.pos.y + 1.55, player.pos.z);
    let dist = (L.dist || 4.6) + (player.state === 'move' && player.speed > 5 ? 0.4 : 0);
    if (t) {
      const yawTo = Math.atan2(t.pos.x - player.pos.x, t.pos.z - player.pos.z);
      this.freeYaw = angLerp(this.freeYaw, yawTo, 1 - Math.exp(-7 * dt));
      const d = Math.hypot(t.pos.x - player.pos.x, t.pos.z - player.pos.z);
      this.freePitch = clamp(lerp(this.freePitch, d < 2.5 ? 0.16 : 0.26, 1 - Math.exp(-3 * dt)), -0.35, 1.15);
      if (t.isBoss) dist = L.bossDist || 6.5;
    }
    const yaw = this.freeYaw, pitch = this.freePitch;
    // shoulder offset to the right of the view
    const sh = L.shoulder || 0.6;
    const rx = -Math.cos(yaw), rz = Math.sin(yaw);
    const desired = this._des || (this._des = new THREE.Vector3());
    desired.set(
      target.x - Math.sin(yaw) * Math.cos(pitch) * dist + rx * sh,
      target.y + Math.sin(pitch) * dist,
      target.z - Math.cos(yaw) * Math.cos(pitch) * dist + rz * sh,
    );
    const gh = (physics.interior ? -1e9 : Math.max(height(desired.x, desired.z), 0)) + 0.6;
    if (desired.y < gh) desired.y = gh;
    this.pos.lerp(desired, 1 - Math.exp(-14 * dt));
    // line of sight against colliders
    {
      const dx = this.pos.x - target.x, dy = this.pos.y - target.y, dz = this.pos.z - target.z;
      const len = Math.hypot(dx, dy, dz);
      let hitT = 1;
      for (let s2 = 0.8; s2 < len; s2 += 0.5) {
        const k = s2 / len;
        if (this._blocked(target.x + dx * k, target.y + dy * k, target.z + dz * k, player)) { hitT = Math.max(0.15, (s2 - 0.35) / len); break; }
      }
      if (hitT < 1) this.pos.set(target.x + dx * hitT, target.y + dy * hitT, target.z + dz * hitT);
    }
    cam.position.copy(this.pos);
    const lookAt = this._la || (this._la = new THREE.Vector3());
    if (t) lookAt.set((target.x * 2 + t.pos.x) / 3, (target.y * 2 + t.pos.y + (t.height || 1.6) * 0.6) / 3, (target.z * 2 + t.pos.z) / 3);
    else lookAt.set(target.x + rx * sh * 0.6, target.y, target.z + rz * sh * 0.6);
    // directional kick (hit direction): a short push of the camera that springs back. Holds during hit-stop (dt = 0).
    const kv = this._kick;
    if (kv && (kv.x || kv.y || kv.z)) {
      cam.position.add(kv);
      kv.multiplyScalar(Math.exp(-13 * dt));
      if (kv.lengthSq() < 1e-6) kv.set(0, 0, 0);
    }
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      // fades out over its duration; sideways along the view's right axis so it reads at any yaw
      const a = this.shakeAmp * Math.sqrt(clamp(this.shakeT / (this.shakeT0 || 0.2), 0, 1));
      const sx = (Math.random() - 0.5) * a;
      cam.position.x += rx * sx; cam.position.z += rz * sx; cam.position.y += (Math.random() - 0.5) * a;
    }
    cam.lookAt(lookAt);
    const tf = this.fovOverride ?? 58 + (this.punch || 0);
    this.punch = (this.punch || 0) * Math.exp(-6 * dt);
    cam.fov = lerp(cam.fov, tf, 1 - Math.exp(-8 * dt));
    cam.updateProjectionMatrix();
  }

  /** Punch zoom (negative = zoom in), used on executions. */
  punchZoom(deg = -8) { this.punch = deg; }

  /** Jump the camera directly behind the player (after teleports / game start). */
  snap(player) {
    this.freeYaw = player.yaw; this.freePitch = 0.28;
    this.camYaw = player.yaw;
    this.orbitYaw = 0; this.orbitPitch = 0.2;
    const C = TUNING.camera;
    const d = C.dist;
    this.pos.set(player.pos.x - Math.sin(player.yaw) * d, player.pos.y + 1.4 + Math.sin(0.2) * d + C.height * 0.5, player.pos.z - Math.cos(player.yaw) * d);
    this.camera.position.copy(this.pos);
    this.camera.fov = C.fovMin; this.camera.updateProjectionMatrix();
  }

  shake(amp = 0.15, t = 0.4) {
    if (this.motionComfort) return;
    // a weaker shake never cuts a stronger one that is still playing
    if (this.shakeT > 0 && amp < this.shakeAmp * Math.sqrt(clamp(this.shakeT / (this.shakeT0 || 0.2), 0, 1))) return;
    this.shakeAmp = amp; this.shakeT = t; this.shakeT0 = t;
  }

  /** Directional camera kick: push the camera `amp` metres along world direction (dx, dz) (+ optional dy); it springs back. */
  kick(dx = 0, dz = 0, amp = 0.1, dy = 0) {
    if (this.motionComfort) return;
    const l = Math.hypot(dx, dz) || 1;
    const k = this._kick || (this._kick = new THREE.Vector3());
    k.x += (dx / l) * amp; k.z += (dz / l) * amp; k.y += dy;
    const len = k.length();
    if (len > 0.45) k.multiplyScalar(0.45 / len);
  }

  /** Cinematic shot: {from:Vector3, to:Vector3 (look), duration, onDone} or follow a function(t)->{pos,look} */
  playShot(shot) { this.cine = { ...shot, t: 0 }; this.mode = 'cinematic'; }
  stopShot() { this.cine = null; this.mode = 'follow'; }

  update(dt, player, look) {
    const C = TUNING.camera;
    const cam = this.camera;
    if (this.mode === 'cinematic' && this.cine) {
      const s = this.cine;
      s.t += dt;
      const k = Math.min(1, s.t / s.duration);
      if (s.fn) {
        const r = s.fn(k, s.t);
        cam.position.copy(r.pos); cam.lookAt(r.look);
      } else {
        const e = k * k * (3 - 2 * k);
        cam.position.lerpVectors(s.from, s.fromEnd || s.from, e);
        const lk = s.look.clone ? s.look.clone().lerp(s.lookEnd || s.look, e) : s.look;
        cam.lookAt(lk);
      }
      if (s.fov) { cam.fov = s.fov; cam.updateProjectionMatrix(); }
      if (k >= 1 && !s.hold) { const d = s.onDone; this.stopShot(); if (d) d(); }
      this.pos.copy(cam.position);
      return;
    }
    if (player.isWalker && player.state !== 'glide') { this._walkerUpdate(dt, player, look); return; }
    const speed = player.state === 'glide' ? player.speed : player.vel.length();
    // mouse orbit
    if (look && (Math.abs(look.x) > 1e-4 || Math.abs(look.y) > 1e-4)) {
      this.orbitYaw -= look.x;
      this.orbitPitch = clamp(this.orbitPitch + look.y, -0.5, 1.2);
      this.idle = 0;
    } else this.idle += dt;
    if (this.idle > C.recenterDelay && speed > 3) {
      this.orbitYaw = angLerp(this.orbitYaw, 0, 1 - Math.exp(-1.8 * dt));
      const basePitch = player.state === 'glide' ? 0.12 - player.pitch * 0.25 : 0.2;
      this.orbitPitch = lerp(this.orbitPitch, basePitch, 1 - Math.exp(-1.5 * dt));
    }
    // heading reference: velocity direction when moving fast, else player yaw
    let refYaw = player.yaw;
    if (Math.hypot(player.vel.x, player.vel.z) > 4) refYaw = Math.atan2(player.vel.x, player.vel.z);
    this.camYaw = angLerp(this.camYaw, refYaw, 1 - Math.exp(-4 * dt));
    const yaw = this.camYaw + this.orbitYaw;
    const dist = C.dist + C.distPerSpeed * speed + (player.state === 'glide' ? 1.5 : 0);
    const target = (this._gt || (this._gt = new THREE.Vector3())).copy(player.pos);
    target.y += 1.4;
    // inside the abyss (interior) the surface heightfield is ~1000 m above the player: ignore it
    const base = (x, z) => (physics.interior ? -1e9 : Math.max(height(x, z), 0));
    const dx = -Math.sin(yaw) * Math.cos(this.orbitPitch) * dist;
    const dz = -Math.cos(yaw) * Math.cos(this.orbitPitch) * dist;
    const dy = Math.sin(this.orbitPitch) * dist + C.height * 0.5;
    const desired = (this._gd || (this._gd = new THREE.Vector3())).set(target.x + dx, target.y + dy, target.z + dz);
    // keep above terrain
    const gh = base(desired.x, desired.z) + 1.2;
    if (desired.y < gh) desired.y = gh;
    const k = 1 - Math.exp(-C.lagK * dt * (speed > 30 ? 1.6 : 1));
    this.pos.lerp(desired, k);
    // hard constraint so camera never falls too far behind at high speed
    const off = (this._go || (this._go = new THREE.Vector3())).copy(this.pos).sub(target);
    const maxD = dist * 1.6;
    if (off.length() > maxD) this.pos.copy(target).addScaledVector(off.normalize(), maxD);
    const ph = base(this.pos.x, this.pos.z) + 1.0;
    if (this.pos.y < ph) this.pos.y = ph;
    // line of sight: pull the camera in front of buildings / islands / mushroom caps between it and the player
    {
      const dx = this.pos.x - target.x, dy = this.pos.y - target.y, dz = this.pos.z - target.z;
      const len = Math.hypot(dx, dy, dz);
      let hitT = 1;
      const sMax = Math.min(len, maxD); // the camera is never further than maxD; cap the march anyway
      for (let s = 1.2; s < sMax; s += 0.8) {
        const k = s / len, x = target.x + dx * k, y = target.y + dy * k, z = target.z + dz * k;
        if (this._blocked(x, y, z, player)) { hitT = Math.max(0, (s - 0.5) / len); break; }
      }
      const want = Math.max(1.2 / Math.max(len, 1e-3), hitT);
      this._losK = want < (this._losK ?? 1) ? want : (this._losK ?? 1) + (want - (this._losK ?? 1)) * (1 - Math.exp(-3 * dt));
      if (this._losK < 0.999) this.pos.set(target.x + dx * this._losK, target.y + dy * this._losK, target.z + dz * this._losK);
    }
    cam.position.copy(this.pos);
    // look slightly ahead in movement direction
    this.look.copy(target).addScaledVector(player.vel, 0.08);
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = this.shakeAmp * (this.shakeT > 0 ? 1 : 0);
      cam.position.x += (Math.random() - 0.5) * a; cam.position.y += (Math.random() - 0.5) * a;
    }
    cam.lookAt(this.look);
    if (player.state === 'glide') cam.rotateZ(-player.bank * 0.25);
    const fovMax = this.motionComfort ? 70 : C.fovMax;
    const tf = this.fovOverride ?? lerp(C.fovMin, fovMax, clamp((speed - C.fovSpeedMin) / (C.fovSpeedMax - C.fovSpeedMin), 0, 1));
    cam.fov = lerp(cam.fov, tf, 1 - Math.exp(-3 * dt));
    cam.updateProjectionMatrix();
  }

  _blocked(x, y, z, player) {
    for (const c of physics._near(x, z)) {
      if (c === player.platform || c.noCamera) continue;
      const top = c.type === 'cyl' ? c.y1 : c.y + c.hy, bot = c.type === 'cyl' ? c.y0 : c.y - c.hy;
      if (y < bot - 0.2 || y > top + 0.2) continue;
      if (physics._contains(c, x, z, 0.2)) return true;
    }
    return false;
  }

  /** Forward aim direction (for grapple). */
  aimDir(out = new THREE.Vector3()) { return this.camera.getWorldDirection(out); }
}
