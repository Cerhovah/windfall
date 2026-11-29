// 생물 데이터 (GDD §12.1, §28.4): 까마귀, 재나방(빛에 끌림), 반딧불 이끼. 그리고 쭉정이 무리 이동에도 같이 쓰는
// 순수 boids 엔진. DOM·WebGL 없음 — tools/creatures.test.mjs 가 Node에서 돌린다.
import { height, normal, regionAt } from '../world/heightfield.js';
import { mulberry32 } from '../core/noise.js';

// ------------------------------------------------------------------ 도감 (사진 판정용)
export const DEX = {
  crow: { id: 'crow', name: '까마귀', region: -1, rare: '핏빛 달 아래 날아오른 까마귀 떼', size: 0.9, maxDist: 80 },
  ashMoth: { id: 'ashMoth', name: '재나방', region: -1, rare: '등불 하나에 열 마리 넘게 모여든 재나방', size: 0.35, maxDist: 25 },
  mossGlow: { id: 'mossGlow', name: '반딧불 이끼', region: 3, rare: '젖은 성소 숲, 밤에만 켜지는 이끼빛', size: 3, maxDist: 60 },
};
export const DEX_ORDER = ['crow', 'ashMoth', 'mossGlow'];

// ------------------------------------------------------------------ 행동 수치
export const CROW = {
  flockMin: 5, flockMax: 11,
  scareR: 12,          // 걸어오는 낙과가 이만큼 다가오면 날아오른다
  scareRunR: 20,       // 달리거나 싸우는 소리(player.noise ≥ 8)
  airTime: [9, 20],    // 맴도는 시간(초)
  perchTime: [25, 60], // 앉아 있다가 저절로 옮겨 앉기까지
  circleR: [9, 16], circleY: [12, 22],
  minSpeed: 4.5, maxSpeed: 10,
  simR: 150,           // 이 거리 안의 무리만 움직인다
  drawR: 110,
  corpseR: 90,         // 이 거리 안의 시체로 모여든다
  corpseTime: 40,
};
export const MOTH = {
  max: 48,
  lantern: 16, lanternBlood: 24, site: 9,
  orbit: [0.3, 1.3],
  spawnR: [5, 9],
  leaveR: 11,
  siteR: 35,
};
export const MOSS = { perPatch: 36, patchR: 6, drawR: 75 };

// ------------------------------------------------------------------ 배치 (순수)
/**
 * 원판 안에서 test(x,z,h,ny)를 만족하고 서로 minDist 이상 떨어진 점을 최대 n개. 시드가 같으면 결과도 같다.
 */
export function findSpots({ cx, cz, radius, n, minDist = 20, seed = 1, test, tries = 4000 }) {
  const rnd = mulberry32(seed);
  const out = [];
  for (let t = 0; t < tries && out.length < n; t++) {
    const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * radius;
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    const h = height(x, z);
    const ny = normal(x, z, 1.5).y;
    if (!test(x, z, h, ny)) continue;
    let ok = true;
    for (const p of out) if ((p.x - x) ** 2 + (p.z - z) ** 2 < minDist * minDist) { ok = false; break; }
    if (ok) out.push({ x, z, y: h });
  }
  return out;
}

const inRegion = (r, minH = 1.5, minNy = 0.82) => (x, z, h, ny) => regionAt(x, z) === r && h > minH && ny > minNy;

export const SPAWN_TESTS = {
  field: inRegion(0, 2, 0.86),
  coast: inRegion(1, 1.5, 0.86),
  canyon: inRegion(2, 8, 0.84),
  plateau: inRegion(4, 30, 0.84),
  forest: inRegion(3, 1, 0.7),
  // 깊은목 테두리 바깥 비탈 (목구멍 안은 제외)
  rim: (x, z, h, ny) => regionAt(x, z) === 5 && h > 250 && ny > 0.8 && x * x + z * z > 150 * 150,
};

/** 배치 전부. 지형을 굽힌 뒤 한 번 계산한다. */
export function computeLayout() {
  const L = {};
  const perch = (spots, region) => spots.map((p) => ({ ...p, region }));
  L.crowPerches = [
    ...perch(findSpots({ cx: -440, cz: 470, radius: 330, n: 7, minDist: 90, seed: 101, test: SPAWN_TESTS.field }), 0),
    ...perch(findSpots({ cx: 600, cz: 640, radius: 300, n: 4, minDist: 110, seed: 103, test: SPAWN_TESTS.coast }), 1),
    ...perch(findSpots({ cx: 620, cz: -300, radius: 300, n: 3, minDist: 120, seed: 107, test: SPAWN_TESTS.canyon }), 2),
    ...perch(findSpots({ cx: -60, cz: -560, radius: 200, n: 2, minDist: 110, seed: 109, test: SPAWN_TESTS.plateau }), 4),
    ...perch(findSpots({ cx: 0, cz: 0, radius: 200, n: 2, minDist: 120, seed: 113, test: SPAWN_TESTS.rim }), 5),
  ];
  L.mossPatches = [
    ...findSpots({ cx: -600, cz: -300, radius: 330, n: 22, minDist: 34, seed: 131, test: SPAWN_TESTS.forest }).map((p) => ({ ...p, region: 3 })),
    ...findSpots({ cx: 700, cz: 760, radius: 40, n: 2, minDist: 18, seed: 137, test: (x, z, h, ny) => h > 0.5 && ny > 0.7 }).map((p) => ({ ...p, region: 1 })),
  ];
  return L;
}

// ------------------------------------------------------------------ 시간 (순수)
export const isNightHour = (h) => h >= 19 || h < 4.6;
/** 어둠 정도 0..1: 19시부터 짙어지고 04:36 뒤 옅어진다. */
export function darkness(h) {
  const hh = ((h % 24) + 24) % 24;
  if (hh >= 20 || hh < 3.6) return 1;
  if (hh >= 18) return (hh - 18) / 2;
  if (hh < 5.6) return 1 - (hh - 3.6) / 2;
  return 0;
}

// ------------------------------------------------------------------ boids (순수, 쭉정이 무리와 공용)
/**
 * 무리 하나를 한 걸음 움직인다. agents: [{x,y,z,vx,vy,vz}] (in place)
 * P: {cx, cy, cz 맴돌 중심, orbitR, orbitSign(±1), sepR, kSep, kAli, kCoh, kSeek, kOrbit, minSpeed, maxSpeed,
 *     floor?(x,z)→y 최소 높이, floorGap}
 * 이웃 탐색은 O(n²) — 한 무리 16 이하 기준. 할당 없음.
 */
export function stepBoids(agents, P, dt) {
  const n = agents.length;
  if (!n) return;
  const sepR2 = (P.sepR ?? 1.6) ** 2, aliR2 = (P.aliR ?? 6) ** 2;
  const kSep = P.kSep ?? 9, kAli = P.kAli ?? 1.2, kCoh = P.kCoh ?? 0.6, kSeek = P.kSeek ?? 1.4, kOrbit = P.kOrbit ?? 2.2;
  const minS = P.minSpeed ?? 3, maxS = P.maxSpeed ?? 9;
  const orbitR = P.orbitR ?? 0, sign = P.orbitSign ?? 1;
  let mx = 0, my = 0, mz = 0;
  for (const a of agents) { mx += a.x; my += a.y; mz += a.z; }
  mx /= n; my /= n; mz /= n;
  for (let i = 0; i < n; i++) {
    const a = agents[i];
    let sx = 0, sy = 0, sz = 0, ax = 0, ay = 0, az = 0, an = 0;
    for (let j = 0; j < n; j++) {
      if (j === i) continue;
      const b = agents[j];
      const dx = a.x - b.x, dy = a.y - b.y, dz = a.z - b.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < sepR2 && d2 > 1e-6) { const k = 1 / d2; sx += dx * k; sy += dy * k; sz += dz * k; }
      if (d2 < aliR2) { ax += b.vx; ay += b.vy; az += b.vz; an++; }
    }
    let fx = sx * kSep, fy = sy * kSep, fz = sz * kSep;
    if (an) { fx += (ax / an - a.vx) * kAli; fy += (ay / an - a.vy) * kAli; fz += (az / an - a.vz) * kAli; }
    fx += (mx - a.x) * kCoh * 0.1; fy += (my - a.y) * kCoh * 0.1; fz += (mz - a.z) * kCoh * 0.1;
    // 중심을 도는 궤도: 원 위 가장 가까운 점 + 접선
    const rx = a.x - P.cx, rz = a.z - P.cz;
    const rl = Math.hypot(rx, rz) || 1;
    if (orbitR > 0) {
      const ux = rx / rl, uz = rz / rl;
      // 원운동 구심 가속(v²/r) + 반경 오차 보정 + 접선 방향 밀기
      const cent = (a.vx * a.vx + a.vz * a.vz) / Math.max(orbitR, rl);
      const radial = -(rl - orbitR) * kSeek * 1.2 - cent;
      fx += ux * radial + (-uz * sign) * kOrbit;
      fz += uz * radial + (ux * sign) * kOrbit;
    } else {
      fx += (P.cx - a.x) * kSeek * 0.2; fz += (P.cz - a.z) * kSeek * 0.2;
    }
    fy += (P.cy - a.y) * kSeek * 0.35;
    if (P.floor) {
      const fl = P.floor(a.x, a.z) + (P.floorGap ?? 3);
      if (a.y < fl) fy += (fl - a.y) * 6;
    }
    a.vx += fx * dt; a.vy += fy * dt; a.vz += fz * dt;
    const s = Math.hypot(a.vx, a.vy, a.vz);
    if (s > maxS) { const k = maxS / s; a.vx *= k; a.vy *= k; a.vz *= k; }
    else if (s < minS && s > 1e-6) { const k = minS / s; a.vx *= k; a.vy *= k; a.vz *= k; }
    a.x += a.vx * dt; a.y += a.vy * dt; a.z += a.vz * dt;
  }
}

/** 무리 만들기 (쭉정이 등 다른 시스템용). */
export function makeFlock(n, x, y, z, seed = 1, spread = 2) {
  const rnd = mulberry32(seed);
  const out = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: x + (rnd() - 0.5) * spread, y: y + (rnd() - 0.5) * spread * 0.5, z: z + (rnd() - 0.5) * spread, vx: rnd() - 0.5, vy: 0, vz: rnd() - 0.5 });
  }
  return out;
}

/**
 * 재나방 한 마리 조향 (순수, in place). m: {x,y,z,vx,vy,vz,ph1,ph2,r}. 빛 c 주위를 불규칙하게 돈다.
 * leaving이면 빛에서 멀어지며 위로 흩어진다.
 */
export function mothStep(m, c, t, dt, leaving = false) {
  let ax, ay, az;
  if (leaving || !c) {
    const dx = m.x - (c ? c.x : m.x - 1), dz = m.z - (c ? c.z : m.z);
    const l = Math.hypot(dx, dz) || 1;
    ax = (dx / l) * 5; ay = 1.2; az = (dz / l) * 5;
  } else {
    const w1 = 2.3 + m.ph2 * 1.7, w2 = 3.1 + m.ph1 * 1.3;
    const tx = c.x + Math.cos(t * w1 + m.ph1 * 6.28) * m.r;
    const ty = c.y + Math.sin(t * w2 + m.ph2 * 6.28) * m.r * 0.55;
    const tz = c.z + Math.sin(t * w1 * 0.93 + m.ph1 * 6.28) * m.r;
    ax = (tx - m.x) * 9 - m.vx * 2.4;
    ay = (ty - m.y) * 9 - m.vy * 2.4;
    az = (tz - m.z) * 9 - m.vz * 2.4;
    // 불빛 바로 앞에서 부딪쳐 튕기는 떨림
    ax += Math.sin(t * 37 + m.ph2 * 50) * 3; ay += Math.cos(t * 41 + m.ph1 * 50) * 3;
  }
  m.vx += ax * dt; m.vy += ay * dt; m.vz += az * dt;
  const s = Math.hypot(m.vx, m.vy, m.vz);
  if (s > 7) { const k = 7 / s; m.vx *= k; m.vy *= k; m.vz *= k; }
  m.x += m.vx * dt; m.y += m.vy * dt; m.z += m.vz * dt;
}
