// 생물 데이터 Node 검사: 배치(까마귀 자리·이끼 무더기), boids 궤도·간격·속도, 재나방 조향, 어둠 곡선, 도감.
// 실행: node tools/creatures.test.mjs
import { bake, height, regionAt } from '../src/world/heightfield.js';
import { computeLayout, stepBoids, makeFlock, mothStep, darkness, isNightHour, DEX, DEX_ORDER, CROW, MOTH } from '../src/data/creatures.js';

let fails = 0;
const check = (cond, msg) => { if (!cond) { fails++; console.log('FAIL', msg); } else console.log('ok  ', msg); };

bake();
const t0 = performance.now();
const L = computeLayout();
console.log('layout ms', (performance.now() - t0).toFixed(0));
check(L.crowPerches.length >= 8, `crow perches ${L.crowPerches.length}`);
check(L.crowPerches.every((p) => height(p.x, p.z) > 0.5), 'perches on land');
check(new Set(L.crowPerches.map((p) => p.region)).size >= 3, 'crows in at least 3 regions');
check(L.crowPerches.every((p) => regionAt(p.x, p.z) === p.region), 'perch region tags match');
check(L.mossPatches.length >= 10, `moss patches ${L.mossPatches.length}`);
check(L.mossPatches.filter((p) => p.region === 3).every((p) => regionAt(p.x, p.z) === 3), 'moss in the wet sanctum forest');
const crowsTotal = L.crowPerches.length * CROW.flockMax;
console.log('  max crows if every flock were full', crowsTotal);
for (const [k, v] of Object.entries(L)) console.log('  ', k, v.slice(0, 4).map((p) => `(${p.x.toFixed(0)},${p.z.toFixed(0)} y${p.y.toFixed(0)})`).join(' '));

// boids: 반경 12 m로 중심을 돌고, 서로 부딪치지 않고, 속도 범위를 지킨다
{
  const flock = makeFlock(11, 0, 20, 0, 9, 3);
  const P = { cx: 0, cy: 20, cz: 0, orbitR: 12, orbitSign: 1, minSpeed: CROW.minSpeed, maxSpeed: CROW.maxSpeed, sepR: 1.4, floor: () => 0, floorGap: 4 };
  let minSep = Infinity, nan = false, sMin = Infinity, sMax = 0, rSum = 0, rN = 0, ySum = 0, ang0 = null, turned = 0;
  for (let i = 0; i < 60 * 30; i++) {
    stepBoids(flock, P, 1 / 60);
    if (i > 60 * 10) {
      for (const a of flock) {
        if (![a.x, a.y, a.z, a.vx, a.vy, a.vz].every(Number.isFinite)) nan = true;
        const s = Math.hypot(a.vx, a.vy, a.vz); sMin = Math.min(sMin, s); sMax = Math.max(sMax, s);
        rSum += Math.hypot(a.x, a.z); ySum += a.y; rN++;
      }
      for (let p = 0; p < flock.length; p++) for (let q = p + 1; q < flock.length; q++) {
        const d = Math.hypot(flock[p].x - flock[q].x, flock[p].y - flock[q].y, flock[p].z - flock[q].z);
        minSep = Math.min(minSep, d);
      }
      const ang = Math.atan2(flock[0].z, flock[0].x);
      if (ang0 !== null) { let d = ang - ang0; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; turned += d; }
      ang0 = ang;
    }
  }
  check(!nan, 'boids stay finite');
  const rAvg = rSum / rN, yAvg = ySum / rN;
  check(Math.abs(rAvg - 12) < 4, `boids orbit radius ${rAvg.toFixed(1)} ≈ 12`);
  check(Math.abs(yAvg - 20) < 4, `boids orbit height ${yAvg.toFixed(1)} ≈ 20`);
  check(sMin >= CROW.minSpeed - 1e-6 && sMax <= CROW.maxSpeed + 1e-6, `speeds in [${sMin.toFixed(2)}, ${sMax.toFixed(2)}]`);
  check(minSep > 0.25, `boids keep apart (min ${minSep.toFixed(2)} m)`);
  check(Math.abs(turned) > Math.PI * 2, `flock keeps circling (${(turned / (2 * Math.PI)).toFixed(1)} turns)`);
  // 바닥 아래로 떨어지지 않는다
  const low = makeFlock(8, 30, 2, 0, 3, 2);
  for (let i = 0; i < 600; i++) stepBoids(low, { ...P, cy: -10 }, 1 / 60);
  check(low.every((a) => a.y > 1.5), 'boids respect the floor');
}

// 재나방: 등불 둘레 1.6 m 안에 머물고, 떠날 때는 멀어진다
{
  const c = { x: 5, y: 2, z: -3 };
  const m = { x: 12, y: 3, z: 2, vx: 0, vy: 0, vz: 0, ph1: 0.3, ph2: 0.7, r: MOTH.orbit[1] };
  let maxD = 0;
  for (let i = 0; i < 60 * 12; i++) {
    mothStep(m, c, i / 60, 1 / 60, false);
    if (i > 60 * 4) maxD = Math.max(maxD, Math.hypot(m.x - c.x, m.y - c.y, m.z - c.z));
  }
  check(maxD < 2.2, `moth orbits the light (max ${maxD.toFixed(2)} m)`);
  for (let i = 0; i < 60 * 4; i++) mothStep(m, c, 12 + i / 60, 1 / 60, true);
  check(Math.hypot(m.x - c.x, m.z - c.z) > MOTH.leaveR, 'moth leaves when the light goes out');
}

// 어둠 곡선, 밤
check(darkness(12) === 0 && darkness(23) === 1 && darkness(1) === 1, 'darkness noon 0, night 1');
check(darkness(19) > 0.4 && darkness(19) < 0.6 && darkness(4.6) > 0.4 && darkness(4.6) < 0.6, 'darkness ramps at dusk and dawn');
check(isNightHour(19.5) && isNightHour(4) && !isNightHour(4.7) && !isNightHour(12), 'night is 19:00–04:36');

// 도감
check(DEX_ORDER.every((k) => DEX[k] && DEX[k].name && DEX[k].rare && DEX[k].size > 0 && DEX[k].maxDist > 0), 'dex entries complete');
check(!JSON.stringify(DEX).includes('!'), 'dex text has no exclamation marks');

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
