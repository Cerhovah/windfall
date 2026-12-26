// 공용 지면 이동과 조향 (GDD §12.1, §28.5). 적과 동료가 같이 쓴다.
// agent: { pos:Vector3, vel:Vector3, yaw, radius, height, vy?, avoidSide?, grounded? }
// 원칙: 원하는 속도(desired)를 만들고 → avoid()로 콜라이더·급경사·물을 피해 돌리고 → move()로 지면에 붙여 적분한다.
// 모든 함수는 out 벡터를 받아 할당 없이 동작한다. game.sys.steer 에도 같은 이름으로 노출된다.
import * as THREE from 'three';
import { height as terrainHeight, normal as terrainNormal } from '../world/heightfield.js';

const D2R = Math.PI / 180;
// Math.hypot allocates and is ~2x slower in V8; these run per entity per frame.
const hyp = (a, b) => Math.sqrt(a * a + b * b);
const hyp3 = (a, b, c) => Math.sqrt(a * a + b * b + c * c);
export const STEER = {
  maxSlopeDeg: 42,      // 이보다 가파른 오르막은 막힘
  stepUp: 0.5,
  gravity: 22,
  probe: 1.4,           // 장애물 탐침 기본 거리(m) + 속도 × probeTime
  probeTime: 0.35,
  waterY: -0.25,        // 이보다 낮은 지면은 물(적은 들어가지 않는다)
  accel: 10,            // 속도 수렴(1/s)
};
const COS_MAX = Math.cos(STEER.maxSlopeDeg * D2R);
const TAN_MAX = Math.tan(STEER.maxSlopeDeg * D2R);
const NO_OPTS = Object.freeze({}); // 기본 인자가 부를 때마다 객체를 만들지 않게
const TRY = [0, 35, -35, 70, -70, 105, -105, 150, -150];
const _a = new THREE.Vector3();

export function angDiff(a, b) { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; }
export function yawTo(from, tx, tz) { return Math.atan2(tx - from.x, tz - from.z); }

/** 일정 각속도로 목표 방위를 향해 돈다. */
export function faceToward(agent, yawTarget, rate, dt) {
  const d = angDiff(agent.yaw, yawTarget);
  const m = rate * dt;
  agent.yaw += d > m ? m : d < -m ? -m : d;
  return Math.abs(d);
}

/** 목표 지점으로 최고 속도로 */
export function seek(agent, tx, tz, speed, out) {
  const dx = tx - agent.pos.x, dz = tz - agent.pos.z;
  const l = hyp(dx, dz);
  if (l < 1e-4) return out.set(0, 0, 0);
  return out.set((dx / l) * speed, 0, (dz / l) * speed);
}

/** 목표 지점에서 slowR 안으로 들어오면 감속 */
export function arrive(agent, tx, tz, speed, slowR, out, stopR = 0.15) {
  const dx = tx - agent.pos.x, dz = tz - agent.pos.z;
  const l = hyp(dx, dz);
  if (l < stopR) return out.set(0, 0, 0);
  const s = l < slowR ? speed * (l / slowR) : speed;
  return out.set((dx / l) * s, 0, (dz / l) * s);
}

export function flee(agent, tx, tz, speed, out) {
  const dx = agent.pos.x - tx, dz = agent.pos.z - tz;
  const l = hyp(dx, dz) || 1;
  return out.set((dx / l) * speed, 0, (dz / l) * speed);
}

/**
 * 중심(cx,cz) 둘레를 반경 radius로 돈다(측면 이동). sign: +1 반시계, −1 시계.
 * 접선 성분 + 반경 보정 성분을 합친다.
 */
export function circle(agent, cx, cz, radius, sign, speed, out, radialGain = 1.2) {
  let dx = agent.pos.x - cx, dz = agent.pos.z - cz;
  let l = hyp(dx, dz);
  if (l < 1e-3) { dx = 1; dz = 0; l = 1; }
  const ux = dx / l, uz = dz / l;
  const tx = -uz * sign, tz = ux * sign;
  const radial = Math.max(-1, Math.min(1, (radius - l) * radialGain));
  out.set(tx + ux * radial, 0, tz + uz * radial);
  const ol = hyp(out.x, out.z) || 1;
  return out.multiplyScalar(speed / ol);
}

/** 이웃과 radius 안에서 밀어내는 힘을 out에 더한다. list[i].pos 사용, 자기 자신은 건너뛴다. */
export function separation(agent, list, n, radius, weight, out) {
  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    const o = list[i];
    if (o === agent || !o || !o.pos) continue;
    const dx = agent.pos.x - o.pos.x, dz = agent.pos.z - o.pos.z;
    const d2 = dx * dx + dz * dz;
    if (d2 >= r2 || d2 < 1e-6) continue;
    const d = Math.sqrt(d2);
    const k = weight * (1 - d / radius) / d;
    out.x += dx * k; out.z += dz * k;
  }
  return out;
}

/** 무리 결속: 이웃 중심으로 약하게 */
export function cohesion(agent, list, n, radius, weight, out) {
  let cx = 0, cz = 0, c = 0;
  const r2 = radius * radius;
  for (let i = 0; i < n; i++) {
    const o = list[i];
    if (o === agent || !o) continue;
    const dx = o.pos.x - agent.pos.x, dz = o.pos.z - agent.pos.z;
    if (dx * dx + dz * dz > r2) continue;
    cx += o.pos.x; cz += o.pos.z; c++;
  }
  if (!c) return out;
  cx /= c; cz /= c;
  out.x += (cx - agent.pos.x) * weight; out.z += (cz - agent.pos.z) * weight;
  return out;
}

function groundY(physics, x, z, yRef) {
  if (physics && physics.groundAt) return physics.groundAt(x, z, yRef + STEER.stepUp + 0.05, STEER.stepUp).y;
  return terrainHeight(x, z);
}

/**
 * a에서 b까지 곧은 선이 지형과 콜라이더에 걸리지 않는가(투사체·사이에 벽이 있는지). lineOfSight는 지형 세 점만 보는 시야 판정이라 따로 둔다.
 * pad: 선의 두께(m), step: 표본 간격(m).
 */
export function segClear(physics, ax, ay, az, bx, by, bz, pad = 0.1, step = 0.6) {
  const dx = bx - ax, dy = by - ay, dz = bz - az;
  const n = Math.max(1, Math.ceil(Math.sqrt(dx * dx + dy * dy + dz * dz) / step));
  const indoor = !!(physics && physics.interior);
  for (let i = 1; i <= n; i++) {
    const t = i / n, x = ax + dx * t, y = ay + dy * t, z = az + dz * t;
    if (!indoor && terrainHeight(x, z) > y + 0.05) return false;
    if (!physics || !physics._near) continue;
    const arr = physics._near(x, z);
    for (let j = 0; j < arr.length; j++) { const c = arr[j]; if (y < physics._top(c) && y > physics._bottom(c) && physics._contains(c, x, z, pad)) return false; }
  }
  return true;
}

/**
 * (x,z)에 반경 r, 키 h인 몸이 설 수 있는가. 0 = 통과, 1 = 콜라이더, 2 = 급경사·절벽, 3 = 물.
 * opts.water(기본 false)면 물도 허용.
 * run: 몸이 선 곳에서 (x,z)까지의 수평 거리(m). 주면 그 거리만큼 걸어 올라갈 수 있는 높이(run × tan 42°)까지는 막힌 것으로 보지 않는다.
 *      안 주면(0) 예전처럼 고정 1.1 m. 고정값은 탐침이 긴 빠른 적(늑대 4.2 m)을 15° 비탈에서 세웠다.
 */
export function blockedAt(physics, x, z, y, r = 0.4, h = 1.6, opts = NO_OPTS, run = 0) {
  const indoor = !!(physics && physics.interior);
  const gy = indoor ? y : terrainHeight(x, z), rise = gy - y;
  const lim = STEER.stepUp + Math.max(0.6, run * TAN_MAX);
  if (physics && physics._near) {
    // 비탈 위쪽을 볼 때는 그 자리에 섰을 때의 몸 높이로 콜라이더를 본다(발밑 높이로 보면 비탈 위 나무·바위를 지나친다)
    const by = run > 0 && rise > 0.6 && rise <= lim ? gy : y;
    const arr = physics._near(x, z);
    for (let i = 0; i < arr.length; i++) {
      const c = arr[i];
      const top = physics._top(c), bot = physics._bottom(c);
      if (by >= top - STEER.stepUp || by + h <= bot) continue;
      if (physics._contains(c, x, z, r)) return 1;
    }
  }
  if (indoor) return 0;
  if (!opts.water && gy < STEER.waterY) return 3;
  if (rise > lim) return 2;
  if (rise > 0.05 && terrainNormal(x, z, 1.5).y < COS_MAX) return 2;
  if (opts.noDrop && -rise > (opts.noDrop === true ? 3 : opts.noDrop)) return 2;
  return 0;
}

/**
 * 장애물 회피: desired 방향 앞을 탐침해 막혀 있으면 좌우로 돌린 방향 중 처음 뚫린 쪽을 고른다.
 * agent.avoidSide(±1)를 기억해 같은 쪽으로 계속 돌아 떨림을 줄인다. 반환: 막힘 여부(true면 모든 방향이 막힘).
 */
export function avoid(agent, physics, desired, opts = NO_OPTS) {
  const sp = hyp(desired.x, desired.z);
  if (sp < 0.05) return false;
  const ux = desired.x / sp, uz = desired.z / sp;
  const dist = (opts.probe ?? STEER.probe) + sp * STEER.probeTime;
  const r = agent.radius || 0.4, h = agent.height || 1.6;
  const side = agent.avoidSide || 1;
  for (let i = 0; i < TRY.length; i++) {
    const deg = TRY[i] * side;
    const a = deg * D2R;
    const c = Math.cos(a), s = Math.sin(a);
    const dx = ux * c + uz * s, dz = -ux * s + uz * c;
    const px = agent.pos.x + dx * dist, pz = agent.pos.z + dz * dist;
    if (blockedAt(physics, px, pz, agent.pos.y, r, h, opts, dist)) continue;
    // 중간 지점도 확인(얇은 벽)
    const mx = agent.pos.x + dx * dist * 0.5, mz = agent.pos.z + dz * dist * 0.5;
    if (blockedAt(physics, mx, mz, agent.pos.y, r, h, opts, dist * 0.5)) continue;
    if (i > 0) { agent.avoidSide = TRY[i] * side > 0 ? 1 : -1; const k = i <= 2 ? 0.9 : i <= 4 ? 0.7 : 0.5; desired.set(dx * sp * k, 0, dz * sp * k); }
    return false;
  }
  agent.avoidSide = -side;
  desired.set(0, 0, 0);
  return true;
}

/**
 * 지면 따라 이동 적분. desired: 원하는 수평 속도. 반환 객체(공유)는 다음 호출 전까지만 유효.
 * opts: {accel, water, hover(지면 위 높이), gravity:false(지면 고정), noResolve, noDrop(절벽 낙하 한계 m, 기본 4, false면 허용)}
 */
const _res = { blocked: false, wall: false, grounded: true, fell: 0 };
export function move(agent, desired, dt, physics, opts = NO_OPTS) {
  const res = _res;
  res.blocked = false; res.wall = false; res.fell = 0;
  const k = 1 - Math.exp(-(opts.accel ?? STEER.accel) * dt);
  agent.vel.x += (desired.x - agent.vel.x) * k;
  agent.vel.z += (desired.z - agent.vel.z) * k;
  const p = agent.pos;
  const nx = p.x + agent.vel.x * dt, nz = p.z + agent.vel.z * dt;
  const gy = groundY(physics, nx, nz, p.y);
  const rise = gy - p.y;
  let ok = true;
  const maxDrop = opts.noDrop === false ? Infinity : (typeof opts.noDrop === 'number' ? opts.noDrop : 4);
  if (!physics?.interior) {
    if (!opts.water && gy < STEER.waterY) ok = false;
    else if (rise > STEER.stepUp + 0.05) ok = false;
    else if (rise > 0.02 && terrainNormal(nx, nz, 1.5).y < COS_MAX) ok = false;
    else if (-rise > maxDrop && (agent.grounded !== false)) ok = false;
  } else if (rise > STEER.stepUp + 0.05 || -rise > Math.min(maxDrop, 50)) ok = false;
  if (ok) { p.x = nx; p.z = nz; }
  else { agent.vel.x *= 0.2; agent.vel.z *= 0.2; res.blocked = true; }
  // 수직: 지면에 붙이거나 떨어뜨린다
  const g2 = ok ? gy : groundY(physics, p.x, p.z, p.y);
  const hover = opts.hover || 0;
  if (opts.gravity === false) { p.y = g2 + hover; agent.vy = 0; res.grounded = true; }
  else if (p.y - (g2 + hover) > 0.6 || (agent.vy || 0) > 0) {
    agent.vy = (agent.vy || 0) - STEER.gravity * dt;
    p.y += agent.vy * dt;
    if (p.y <= g2 + hover) { res.fell = -agent.vy; p.y = g2 + hover; agent.vy = 0; res.grounded = true; }
    else res.grounded = false;
  } else { p.y = g2 + hover; agent.vy = 0; res.grounded = true; }
  agent.grounded = res.grounded;
  // 콜라이더 밀어내기
  if (!opts.noResolve && physics && physics.resolve) {
    const hit = physics.resolve(p, agent.radius || 0.4, agent.height || 1.6, STEER.stepUp);
    if (hit) {
      res.wall = true; res.blocked = true;
      const vn = agent.vel.x * hit.nx + agent.vel.z * hit.nz;
      if (vn < 0) { agent.vel.x -= vn * hit.nx; agent.vel.z -= vn * hit.nz; }
    }
  }
  return res;
}

/** 한 번에: 원하는 속도 → 회피 → 이동. */
export function steerMove(agent, desired, dt, physics, opts = NO_OPTS) {
  _a.copy(desired);
  if (opts.avoid !== false) avoid(agent, physics, _a, opts);
  return move(agent, _a, dt, physics, opts);
}

/** 두 점 사이 지형 가림(시야) 간이 판정: 3점 표본. eyeH는 눈높이. */
export function lineOfSight(ax, ay, az, bx, by, bz, physics) {
  if (physics?.interior) return true;
  for (let i = 1; i <= 3; i++) {
    const t = i / 4;
    const x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ay + (by - ay) * t;
    if (terrainHeight(x, z) > y + 0.2) return false;
  }
  return true;
}

export const steerSystem = {
  name: 'steer',
  STEER,
  init(game) { this.game = game; },
  angDiff, yawTo, faceToward, seek, arrive, flee, circle, separation, cohesion, blockedAt, avoid, move, steerMove, lineOfSight,
};
