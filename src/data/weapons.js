// Weapon frame data (GDD 8.6, 11.1). Times in seconds.
// move: { windup, active, recovery, cancel (time after start when the next input may cancel), mul, poise, stamina,
//         arc (deg swept during active), reach (m), lunge (m forward during windup+active), height (hit y offset) }
// light: array of combo steps; heavy: { ...move, chargeMax, chargedMul, chargedPoise }
export const WEAPONS = {
  pipe: {
    id: 'pipe', name: '쇠파이프', base: 26, sStr: 0.9, sDex: 0.3, weight: 6, req: {}, length: 1.15, kind: 'blunt',
    desc: '객차 손잡이 봉을 뜯어낸 것. 아직 미지근하다.',
    light: [
      { windup: 0.16, active: 0.10, recovery: 0.30, cancel: 0.18, mul: 1.00, poise: 8, stamina: 16, arc: 110, reach: 1.9, lunge: 0.5 },
      { windup: 0.14, active: 0.10, recovery: 0.30, cancel: 0.18, mul: 1.05, poise: 8, stamina: 16, arc: 110, reach: 1.9, lunge: 0.5, mirror: true },
      { windup: 0.24, active: 0.12, recovery: 0.45, cancel: 0.30, mul: 1.35, poise: 16, stamina: 20, arc: 40, reach: 2.0, lunge: 0.8, overhead: true },
    ],
    heavy: { windup: 0.42, active: 0.12, recovery: 0.55, cancel: 0.40, mul: 2.0, poise: 25, stamina: 32, arc: 60, reach: 2.1, lunge: 0.9, overhead: true, chargeMax: 0.8, chargedMul: 3.0, chargedPoise: 40 },
    run: { windup: 0.20, active: 0.12, recovery: 0.50, cancel: 99, mul: 1.4, poise: 14, stamina: 22, arc: 70, reach: 2.0, lunge: 2.0 },
    roll: { windup: 0.12, active: 0.10, recovery: 0.40, cancel: 99, mul: 1.1, poise: 8, stamina: 18, arc: 90, reach: 1.9, lunge: 0.8 },
  },
  sickle: {
    id: 'sickle', name: '굽은 낫', base: 22, sStr: 0.3, sDex: 1.0, weight: 4, req: { dex: 12 }, length: 0.9, kind: 'blade', bleed: true,
    desc: '염막의 소금 갈대를 베던 낫. 날에 옥분의 손때가 배어 있다.',
    light: [
      { windup: 0.12, active: 0.08, recovery: 0.26, cancel: 0.14, mul: 0.85, poise: 5, stamina: 13, arc: 120, reach: 1.7, lunge: 0.5 },
      { windup: 0.12, active: 0.08, recovery: 0.26, cancel: 0.14, mul: 0.9, poise: 5, stamina: 13, arc: 120, reach: 1.7, lunge: 0.5, mirror: true },
      { windup: 0.12, active: 0.08, recovery: 0.26, cancel: 0.14, mul: 1.0, poise: 5, stamina: 13, arc: 140, reach: 1.7, lunge: 0.6 },
      { windup: 0.14, active: 0.08, recovery: 0.34, cancel: 0.20, mul: 1.1, poise: 6, stamina: 14, arc: 200, reach: 1.8, lunge: 0.7, mirror: true },
    ],
    heavy: { windup: 0.36, active: 0.14, recovery: 0.50, cancel: 0.36, mul: 1.8, poise: 18, stamina: 28, arc: 150, reach: 1.9, lunge: 1.0, chargeMax: 0.7, chargedMul: 2.6, chargedPoise: 28 },
    run: { windup: 0.16, active: 0.10, recovery: 0.44, cancel: 99, mul: 1.2, poise: 10, stamina: 18, arc: 120, reach: 1.8, lunge: 2.0 },
    roll: { windup: 0.10, active: 0.08, recovery: 0.36, cancel: 99, mul: 1.0, poise: 6, stamina: 15, arc: 120, reach: 1.7, lunge: 0.8 },
  },
  harpoon: {
    id: 'harpoon', name: '장대작살', base: 28, sStr: 0.6, sDex: 0.7, weight: 7, req: { str: 11, dex: 11 }, length: 3.0, kind: 'pierce',
    desc: '염막 잠수부의 장대작살. 하솔의 손이 기억하는 무게다.',
    light: [
      { windup: 0.20, active: 0.10, recovery: 0.34, cancel: 0.22, mul: 1.0, poise: 7, stamina: 17, arc: 14, reach: 3.4, lunge: 0.4, thrust: true },
      { windup: 0.20, active: 0.10, recovery: 0.34, cancel: 0.22, mul: 1.1, poise: 7, stamina: 17, arc: 14, reach: 3.4, lunge: 0.4, thrust: true },
      { windup: 0.22, active: 0.12, recovery: 0.40, cancel: 0.26, mul: 1.25, poise: 9, stamina: 18, arc: 70, reach: 3.2, lunge: 0.5 },
    ],
    heavy: { windup: 0.40, active: 0.16, recovery: 0.55, cancel: 0.40, mul: 2.1, poise: 22, stamina: 30, arc: 16, reach: 3.6, lunge: 2.5, thrust: true, chargeMax: 0.8, chargedMul: 3.0, chargedPoise: 34 },
    run: { windup: 0.18, active: 0.12, recovery: 0.48, cancel: 99, mul: 1.4, poise: 12, stamina: 20, arc: 14, reach: 3.5, lunge: 2.4, thrust: true },
    roll: { windup: 0.12, active: 0.10, recovery: 0.40, cancel: 99, mul: 1.1, poise: 7, stamina: 17, arc: 14, reach: 3.3, lunge: 0.8, thrust: true },
  },
  axe: {
    id: 'axe', name: '장작패기 도끼', base: 36, sStr: 1.2, sDex: 0.1, weight: 11, req: { str: 15 }, length: 1.2, kind: 'heavy', shieldBonus: 1.3,
    desc: '쇠울음 광부들이 갱목을 패던 도끼. 방패째 쪼갠다.',
    light: [
      { windup: 0.30, active: 0.12, recovery: 0.50, cancel: 0.34, mul: 1.4, poise: 18, stamina: 24, arc: 100, reach: 2.0, lunge: 0.6 },
      { windup: 0.30, active: 0.12, recovery: 0.50, cancel: 0.34, mul: 1.6, poise: 18, stamina: 24, arc: 50, reach: 2.1, lunge: 0.8, overhead: true },
    ],
    heavy: { windup: 0.60, active: 0.16, recovery: 0.70, cancel: 0.55, mul: 2.8, poise: 40, stamina: 40, arc: 50, reach: 2.2, lunge: 1.0, overhead: true, chargeMax: 1.0, chargedMul: 4.0, chargedPoise: 60 },
    run: { windup: 0.26, active: 0.14, recovery: 0.60, cancel: 99, mul: 1.8, poise: 22, stamina: 28, arc: 90, reach: 2.1, lunge: 2.0 },
    roll: { windup: 0.16, active: 0.12, recovery: 0.50, cancel: 99, mul: 1.3, poise: 14, stamina: 22, arc: 100, reach: 2.0, lunge: 0.8 },
  },
};

export const WEAPON_ORDER = ['pipe', 'sickle', 'harpoon', 'axe'];
