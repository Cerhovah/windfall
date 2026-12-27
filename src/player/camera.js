// Chase camera with mouse orbit, auto-recenter, speed FOV and shake (GDD 6.6).
import * as THREE from 'three';
import { TUNING } from './tuning.js';
import { height } from '../world/heightfield.js';
import { clamp, lerp } from '../core/noise.js';
import { angLerp } from './wingboard.js';
import { physics } from '../world/physicsWorld.js';
import { occlude } from '../world/restore.js';

// Giant mushroom caps (world/nature.js): the collider is a plain drum narrower than the cap that is drawn, so a camera that only knows the drum
// ends up inside the rim. Upper outline of the drawn cap: [radius, height] as shares of the cap (vegetation.js capProfile;
// tools/nature.check.mjs compares the two).
export const CAP_TOP = [[0, 1], [0.45, 0.95], [0.72, 0.78], [0.9, 0.52], [1, 0.25]];
const CAP_PAD = 0.3, CAP_OVER = 0.8, NO_CAPS = [];
/** The drawn cap of a collider that is one (a drum resting on a much thinner stem): { x, z, R, y0, k } or null. Worked out once per collider. */
function capOf(c) {
  if (c._cap !== undefined) return c._cap;
  let cap = null;
  if (c.type === 'cyl' && !c.moving && physics._near(c.x, c.z).some((o) => o !== c && o.type === 'cyl' && o.x === c.x && o.z === c.z && Math.abs(o.y1 - c.y0) < 1e-3 && o.r < c.r * 0.7)) {
    const h = c.y1 - c.y0, king = h > 7; // 왕버섯과 보통 큰버섯은 충돌 원통을 줄인 비율이 다르다
    cap = { x: c.x, z: c.z, y0: c.y0, R: c.r / (king ? 0.72 : 0.8), k: king ? h + 1.2 : h * 2.9 / 2.7 };
  }
  c._cap = cap;
  return cap;
}
/** Height of the drawn surface of a cap at distance r from its axis. */
function capTop(cap, r) {
  const f = r / cap.R;
  let i = 1; while (i < CAP_TOP.length - 1 && f > CAP_TOP[i][0]) i++;
  const [f0, h0] = CAP_TOP[i - 1], [f1, h1] = CAP_TOP[i];
  return cap.y0 + cap.k * (h0 + (h1 - h0) * clamp((f - f0) / (f1 - f0), 0, 1));
}
function inCap(cap, x, y, z, pad) {
  if (y < cap.y0 - pad || y > cap.y0 + cap.k + pad) return false;
  const r = Math.hypot(x - cap.x, z - cap.z);
  return r <= cap.R + pad && y <= capTop(cap, Math.max(0, r - pad)) + pad;
}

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
    this._caps = NO_CAPS;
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
    // large boss (늘봄 40 m, 뿌리): the body fills the frame at melee range. Near it the camera pulls back, rises and
    // widens so the player stays in view; the boss material fades what still covers the player (restore.js patchOccluder).
    // 내리찍기 동안 살짝 물러난다('화면 흔들림 줄이기'를 켜면 하지 않는다)
    const comfort = this.motionComfort || !!player.game?.settings?.comfort;
    this._plungeK = lerp(this._plungeK || 0, player.plunge && !comfort ? 1 : 0, 1 - Math.exp(-(player.plunge ? 14 : 5) * dt));
    if (this._plungeK > 0.001) dist += (TUNING.combat.plunge?.camBack ?? 0) * this._plungeK;
    const big = this._bigK = lerp(this._bigK || 0, this._bigBoss(player), 1 - Math.exp(-2.2 * dt));
    if (big > 0.001) dist += (L.bigDist ?? 2.9) * big;
    const yaw = this.freeYaw, pitch = Math.max(this.freePitch, (L.bigPitch ?? 0.46) * big);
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
    this._steep = 1;
    if (desired.y < gh || this._wallBehind(desired, target)) this._overGround(desired, target, gh, dist, Math.hypot(dist, sh), player);
    this.pos.lerp(desired, 1 - Math.exp(-14 * dt));
    const side = sh * 0.6 * (this._side = lerp(this._side ?? 1, this._steep, 1 - Math.exp(-14 * dt))); // looking almost straight down there is no "beside the shoulder"
    // line of sight against colliders and terrain: pull in at once, ease back out; never end inside geometry
    this._place(dt, target, player, 0.35, 0.4);
    const lookAt = this._la || (this._la = new THREE.Vector3());
    if (t) lookAt.set((target.x * 2 + t.pos.x) / 3, (target.y * 2 + t.pos.y + (t.height || 1.6) * 0.6) / 3, (target.z * 2 + t.pos.z) / 3);
    else lookAt.set(target.x + rx * side, target.y, target.z + rz * side);
    // lifted over the head (no room behind): look past the player, not down at the hair
    if (this._liftK > 0.01) { const L = this._liftK; lookAt.x += Math.sin(yaw) * 3 * L; lookAt.z += Math.cos(yaw) * 3 * L; lookAt.y -= 0.5 * L; }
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
    // player's position in view space (negated: z = metres in front of the camera) for the occluder fade
    cam.updateMatrixWorld();
    const pv = (this._pv || (this._pv = new THREE.Vector3())).set(player.pos.x, player.pos.y + 1.0, player.pos.z).applyMatrix4(cam.matrixWorldInverse);
    occlude.uOccPos.value.set(-pv.x, -pv.y, -pv.z);
    const tf = this.fovOverride ?? 58 + (this.motionComfort ? 3 : 6) * big + (this.punch || 0);
    this.punch = (this.punch || 0) * Math.exp(-6 * dt);
    cam.fov = lerp(cam.fov, tf, 1 - Math.exp(-8 * dt));
    cam.updateProjectionMatrix();
  }

  /** Rock within 1.2 m of the head on the way to the wanted spot (a narrow gorge: the spot itself may be free again on the far side). */
  _wallBehind(desired, target) {
    if (physics.interior || !(target.y > height(target.x, target.z) + 0.4)) return false;
    const l = desired.distanceTo(target);
    for (let d = 0.4; d < 1.3; d += 0.4) { const k = d / l; if (target.y + (desired.y - target.y) * k < height(target.x + (desired.x - target.x) * k, target.z + (desired.z - target.z) * k) + 0.3) return true; }
    return false;
  }

  /**
   * The wanted camera spot is under the ground (a slope or a wall behind the player): raise it over the ground, but by no more than `up` m over the
   * head and never farther away than `far` m. A slope lifts the view a little; at a steep wall the spot stays inside the rock and _place() pulls the
   * camera in at the wall. (Without the limit the camera jumped to the top of the cliff, up to 57 m away.) In a narrow crevice there is no room at that
   * height either: then steeper views are tried at the same distance, up to almost straight down, so that the player stays in the picture.
   */
  _overGround(desired, target, gh, up, far, player) {
    desired.y = Math.max(Math.min(gh, target.y + up), desired.y);
    const v = desired.sub(target), l = v.length(), len = Math.min(l, far);
    v.multiplyScalar(len / l);
    const h = Math.hypot(v.x, v.z), room = Math.min(2.8, len);
    this._outdoor = target.y > height(target.x, target.z) + 0.4; this._capsNear(target, player);
    let best = -1, bx = 0, by = 0, bz = 0;
    for (let e = Math.atan2(v.y, h), last = false; ; e += 0.17) {
      if (e >= 1.45) { if (best >= 0) e = 1.45; last = true; }
      const c = best < 0 ? 1 : Math.cos(e) * len / Math.max(h, 1e-3), x = target.x + v.x * c, y = target.y + (best < 0 ? v.y : Math.sin(e) * len), z = target.z + v.z * c;
      const free = this._freeFrac(target, x, y, z, player, 0.35, 0.4) * len;
      if (free > best + 0.05) { best = free; bx = x; by = y; bz = z; this._steep = c; }
      if (free >= room || last) break;
    }
    desired.set(bx, by, bz);
  }

  /** 1 while the player is close to a large fighting boss (body radius >= 3 m), else 0. */
  _bigBoss(player) {
    const b = player.game?.sys?.bosses?.active;
    if (!b || !b.pos || b.fighting === false || !((b.radius || 0) >= 3)) return 0;
    const reach = Math.max(b.radius * 2, (b.def?.length || 0) * 0.5) + 10;
    return Math.hypot(b.pos.x - player.pos.x, b.pos.z - player.pos.z) < reach ? 1 : 0;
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
    this._pullK = 1; this._liftK = 0;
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
  playShot(shot) {
    this.cine = { ...shot, t: 0 }; this.mode = 'cinematic';
    // 카메라가 몸 안에 들어가 숨겨 둔 아바타를 연출 컷에서는 다시 보인다(follow 모드에서만 숨김을 갱신하기 때문)
    const tilt = this._hidTilt; if (tilt && !tilt.visible) tilt.visible = true;
    this._hidTilt = null;
  }
  stopShot() { this.cine = null; this.mode = 'follow'; }

  update(dt, player, look) {
    const C = TUNING.camera;
    const cam = this.camera;
    if (this.mode === 'cinematic' && this.cine) {
      occlude.uOccPos.value.z = 0; // no occluder fade in cutscene shots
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
    occlude.uOccPos.value.z = 0;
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
    if (desired.y < gh) desired.y = Math.min(gh, target.y + dist);
    const k = 1 - Math.exp(-C.lagK * dt * (speed > 30 ? 1.6 : 1));
    this.pos.lerp(desired, k);
    // hard constraint so camera never falls too far behind at high speed
    const off = (this._go || (this._go = new THREE.Vector3())).copy(this.pos).sub(target);
    const maxD = dist * 1.6;
    if (off.length() > maxD) this.pos.copy(target).addScaledVector(off.normalize(), maxD);
    const ph = Math.min(base(this.pos.x, this.pos.z) + 1.0, target.y + dist); // a cliff beside the wings: pulled in below, not lifted to its top
    if (this.pos.y < ph) this.pos.y = ph;
    // line of sight: pull the camera in front of buildings / islands / mushroom caps / ridges between it and the player
    this._place(dt, target, player, 0.8, 0.5);
    // look slightly ahead in movement direction
    this.look.copy(target).addScaledVector(player.vel, 0.08);
    if (this.shakeT > 0) {
      this.shakeT -= dt;
      const a = this.shakeAmp * (this.shakeT > 0 ? 1 : 0);
      cam.position.x += (Math.random() - 0.5) * a; cam.position.y += (Math.random() - 0.5) * a;
    }
    cam.lookAt(this.look);
    if (player.state === 'glide') cam.rotateZ(-player.bank * 0.25);
    // 자유 탐험: 활공을 끝내거나 내리찍을 때 화면이 날기 전 방향으로 홱 돌아가지 않게, 걷는 카메라의 방향을 맞춰 둔다
    if (player.isWalker && player.game?.state?.mode === 'open') { this.freeYaw = yaw; this.freePitch = clamp(this.orbitPitch + 0.1, -0.35, 1.15); }
    const fovMax = this.motionComfort ? 70 : C.fovMax;
    const tf = this.fovOverride ?? lerp(C.fovMin, fovMax, clamp((speed - C.fovSpeedMin) / (C.fovSpeedMax - C.fovSpeedMin), 0, 1));
    cam.fov = lerp(cam.fov, tf, 1 - Math.exp(-3 * dt));
    cam.updateProjectionMatrix();
  }

  /**
   * Fraction (0..1) of the way from `target` (the player's head) to (px,py,pz) that is free of colliders and terrain.
   * Marches in `step` metres; `pad` metres are kept between the camera and the first hit.
   */
  _freeFrac(target, px, py, pz, player, step, pad) {
    const dx = px - target.x, dy = py - target.y, dz = pz - target.z;
    const len = Math.hypot(dx, dy, dz);
    if (!(len >= 1e-3) || !Number.isFinite(len)) return 1; // NaN·무한대 좌표로 끝나지 않는 행진을 막는다
    const outdoor = this._outdoor;
    for (let s = Math.min(step, len); ; s += step) {
      const d = Math.min(s, len), k = d / len;
      const x = target.x + dx * k, y = target.y + dy * k, z = target.z + dz * k;
      if ((outdoor && y < height(x, z) + 0.3) || this._blocked(x, y, z, player)) return Math.max(0, (d - pad) / len);
      if (d >= len) break;
    }
    return 1;
  }

  /** True when a camera at (x,y,z) would sit inside a collider or under the ground. */
  _inside(x, y, z, player) {
    if (this._outdoor && y < height(x, z) + 0.25) return true;
    return this._blocked(x, y, z, player);
  }

  /**
   * Final camera position from the smoothed `this.pos`: blocked line of sight pulls the camera toward the head
   * (snap in, ease out). If even the short position is inside geometry (tight alley, shaft, cave mouth), the camera
   * rises over the player's head and looks down; the avatar hides while the camera is inside its body.
   * `this.pos` itself stays unconstrained so the camera returns to its place once the way is clear.
   */
  _place(dt, target, player, step, pad) {
    const cam = this.camera, P = this.pos;
    // terrain only counts while the player is above it (tunnels and pits under the heightfield use colliders)
    this._outdoor = !physics.interior && target.y > height(target.x, target.z) + 0.4;
    const caps = this._capsNear(target, player);
    // head over the cap or sinking through its rim (the drum is narrower): the cap does not count as an obstacle, the view stays on top of it
    for (const cap of caps) cap.in = target.y > cap.y0 && Math.hypot(target.x - cap.x, target.z - cap.z) < cap.R + CAP_PAD;
    const want = this._freeFrac(target, P.x, P.y, P.z, player, step, pad);
    let k = this._pullK ?? 1;
    k = want < k ? want : k + (want - k) * (1 - Math.exp(-4 * dt));
    this._pullK = k;
    const len = Math.hypot(P.x - target.x, P.y - target.y, P.z - target.z);
    const minK = Math.min(1, 0.55 / Math.max(len, 1e-3));
    const kk = Math.max(k, minK);
    let x = target.x + (P.x - target.x) * kk, y = target.y + (P.y - target.y) * kk, z = target.z + (P.z - target.z) * kk;
    let lift = 0;
    if (kk > k + 1e-4 || this._inside(x, y, z, player)) {
      // no room behind the player: go up instead (0.5 .. 1.6 m over the head, a little behind), first free spot wins
      const hx = len > 1e-3 ? (P.x - target.x) / len : 0, hz = len > 1e-3 ? (P.z - target.z) / len : 0;
      for (const up of [0.6, 1.0, 1.6]) {
        const cx = target.x + hx * 0.35, cy = target.y + up, cz = target.z + hz * 0.35;
        if (!this._inside(cx, cy, cz, player)) { x = cx; y = cy; z = cz; lift = 1; break; }
      }
      if (!lift) { x = target.x; y = target.y + 0.12; z = target.z; lift = 1; } // inside the player's own space: always free
    }
    // ease the lift so the view does not pop
    const L = this._liftK = (this._liftK ?? 0) + (lift - (this._liftK ?? 0)) * (1 - Math.exp(-(lift ? 18 : 6) * dt));
    if (lift) { this._lx = x; this._ly = y; this._lz = z; }
    if (L > 0.01 && !lift && this._lx !== undefined) { x += (this._lx - x) * L; y += (this._ly - y) * L; z += (this._lz - z) * L; }
    if (this._outdoor) { const gy = Math.max(height(x, z), 0) + 0.35; if (y < gy) y = gy; }
    for (const cap of caps) if (inCap(cap, x, y, z, cap.in ? CAP_OVER : CAP_PAD)) {
      if (cap.in) y = Math.max(y, capTop(cap, Math.max(0, Math.hypot(x - cap.x, z - cap.z) - CAP_OVER)) + CAP_OVER);
      else { x = target.x; y = target.y + 0.12; z = target.z; }
    }
    cam.position.set(x, y, z);
    // the avatar would fill the frame (and its inside is black) when the camera sits in its head
    const d = Math.hypot(x - target.x, y - target.y, z - target.z);
    const av = player.game?.avatar;
    if (av?.tilt && this.mode === 'follow') { const vis = d > 0.5; if (av.tilt.visible !== vis) av.tilt.visible = vis; this._hidTilt = vis ? null : av.tilt; }
    this.camDist = d;
  }

  /** Open world: drawn mushroom caps within reach of the camera of a player on foot or falling, except the one being stood (or jumped) on. */
  _capsNear(target, player) {
    this._caps = NO_CAPS;
    if (!this._outdoor || !player.isWalker || player.state === 'glide' || player.game?.state?.mode !== 'open') return NO_CAPS;
    const L = this._capList || (this._capList = []);
    L.length = 0;
    for (let i = -1; i <= 1; i += 2) for (let j = -1; j <= 1; j += 2) for (const c of physics._near(target.x + i * 10, target.z + j * 10)) {
      if (c.type !== 'cyl' || c._cap === null || (c === player.platform && player.pos.y > c.y1 - 0.15)) continue; // platform keeps its last value in the air
      const cap = capOf(c);
      if (cap && !L.includes(cap) && Math.hypot(cap.x - target.x, cap.z - target.z) < cap.R + 9 && target.y > cap.y0 - 12 && target.y < cap.y0 + cap.k + 6) L.push(cap);
    }
    return (this._caps = L);
  }

  _blocked(x, y, z, player) {
    for (const cap of this._caps) if (!cap.in && inCap(cap, x, y, z, CAP_PAD)) return true;
    for (const c of physics._near(x, z)) {
      if (c === player.platform || c.noCamera || (c._cap && this._caps.includes(c._cap))) continue;
      const top = c.type === 'cyl' ? c.y1 : c.y + c.hy, bot = c.type === 'cyl' ? c.y0 : c.y - c.hy;
      if (y < bot - 0.2 || y > top + 0.2) continue;
      if (physics._contains(c, x, z, 0.2)) return true;
    }
    return false;
  }

  /** Forward aim direction (for grapple). */
  aimDir(out = new THREE.Vector3()) { return this.camera.getWorldDirection(out); }
}
