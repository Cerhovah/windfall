// Weapon frame data (GDD 8.6, 11.1). Times in seconds.
// move: { windup, active, recovery, cancel (time after start when the next ATTACK may chain, in recovery; roll / guard
//         cancels follow TUNING.combat.cancel: lights at the end of the hit window, everything else 25% into recovery), mul, poise, stamina,
//         arc (deg swept during active), reach (m), lunge (m forward during windup+active), height (hit y offset) }
// light: array of combo steps (the last one is the finisher: `finisher: true` gets the heavier hit feel and knockback);
// heavy: { ...move, chargeMax, chargedMul, chargedPoise }
// feel: per-weapon scale of hit-stop / shake / knockback tiers (TUNING.combat.feel).
// skills: [a, b] — two weapon skills per weapon (막기를 누른 채 강공격, 또는 Z); the one in use is state.skillPick[weaponId] (0 | 1,
//   picked at a rest site). `skill` stays as an alias of skills[0].
//   { id, name, desc, stamina (paid once at the start), cd (cooldown, s), armor (player poise multiplier while winding up / hitting),
//   dr (share of damage shrugged off while armored), stages: [move, ...] } — stages play back to back.
//   Stage extras: iframe [t0, t1] (stage time), noHit (movement only), keepHits (targets hit by the previous stage are not hit again),
//   shock (ground ring fx), lunge < 0 = step back, through (the dash passes the target instead of stopping in front of it),
//   bleed (bleed stacks per hit, default 1), pull (m the target is dragged toward the player; bosses not at all),
//   guardPoint [t0, t1] (a frontal blow in this part of the windup is turned aside; the strike then goes out at once with
//   guardMul damage / guardPoise poise). Frame data stays here; see docs/FUN_ACTION.md.
// executeMul: damage multiplier of the execution stab with this weapon (default 1).
// ring: { r (m), mul, poise } — after the blow lands a ring runs over the ground around the impact point (combat._ringHit). It only
//   touches enemies the blow itself did not hit.
// Look and sound (hand, stance, pose, pitch, hitPitch, trail) are set in LOOK at the end of this file. They never change a hitbox.
export const WEAPONS = {
  pipe: {
    id: 'pipe', name: '쇠파이프', base: 26, sStr: 0.9, sDex: 0.3, weight: 6, req: {}, length: 1.15, kind: 'blunt', executeMul: 1.25,
    desc: '객차 손잡이 봉을 뜯어낸 것. 아직 미지근하다.',
    light: [
      { windup: 0.16, active: 0.10, recovery: 0.30, cancel: 0.18, mul: 1.15, poise: 10, stamina: 12, arc: 110, reach: 1.9, lunge: 0.5 },
      { windup: 0.14, active: 0.10, recovery: 0.30, cancel: 0.18, mul: 1.20, poise: 10, stamina: 12, arc: 110, reach: 1.9, lunge: 0.5, mirror: true },
      { windup: 0.24, active: 0.12, recovery: 0.45, cancel: 0.30, mul: 1.50, poise: 20, stamina: 16, arc: 40, reach: 2.0, lunge: 0.8, overhead: true, finisher: true },
    ],
    heavy: { windup: 0.42, active: 0.12, recovery: 0.55, cancel: 0.40, mul: 2.15, poise: 32, stamina: 26, arc: 60, reach: 2.1, lunge: 0.9, overhead: true, chargeMax: 0.8, chargedMul: 3.2, chargedPoise: 52 },
    run: { windup: 0.20, active: 0.12, recovery: 0.50, cancel: 99, mul: 1.5, poise: 18, stamina: 18, arc: 70, reach: 2.0, lunge: 2.0 },
    roll: { windup: 0.12, active: 0.10, recovery: 0.40, cancel: 99, mul: 1.2, poise: 10, stamina: 14, arc: 90, reach: 1.9, lunge: 0.8 },
    feel: { stop: 1.0, shake: 1.0, knock: 1.0 },
    skills: [{
      id: 'shove', name: '밀어 찍기', desc: '어깨로 밀어붙인 뒤 곧바로 내려찍는다. 맞아도 잘 끊기지 않고, 붕괴를 크게 쌓는다.', stamina: 36, armor: 3, cd: 6,
      stages: [
        { windup: 0.14, active: 0.10, recovery: 0.10, cancel: 99, mul: 0.75, poise: 26, arc: 14, reach: 1.5, lunge: 2.4, thrust: true, knock: 1.6 },
        { windup: 0.22, active: 0.12, recovery: 0.50, cancel: 0.42, mul: 2.7, poise: 34, arc: 60, reach: 2.1, lunge: 0.6, overhead: true },
      ],
    }, {
      id: 'brace', name: '받아치기', desc: '봉을 치켜들고 버틴다. 그사이 앞에서 온 공격은 흘려내고 곧바로 내려찍는다. 아무것도 오지 않으면 느린 내려찍기만 남는다.', stamina: 26, armor: 2, cd: 8,
      stages: [
        { windup: 0.50, active: 0.12, recovery: 0.45, cancel: 0.70, mul: 1.6, poise: 24, arc: 60, reach: 2.1, lunge: 0.5, overhead: true, guardPoint: [0.04, 0.46], guardMul: 1.8, guardPoise: 1.6 },
      ],
    }],
  },
  sickle: {
    id: 'sickle', name: '굽은 낫', base: 22, sStr: 0.3, sDex: 1.0, weight: 4, req: { dex: 12 }, length: 0.9, kind: 'blade', bleed: true,
    desc: '염막의 소금 갈대를 베던 낫. 날에 옥분의 손때가 배어 있다.',
    light: [
      { windup: 0.12, active: 0.08, recovery: 0.26, cancel: 0.14, mul: 0.85, poise: 5, stamina: 11, arc: 120, reach: 1.7, lunge: 0.5 },
      { windup: 0.12, active: 0.08, recovery: 0.26, cancel: 0.14, mul: 0.9, poise: 5, stamina: 11, arc: 120, reach: 1.7, lunge: 0.5, mirror: true },
      { windup: 0.12, active: 0.08, recovery: 0.26, cancel: 0.14, mul: 1.0, poise: 5, stamina: 11, arc: 140, reach: 1.7, lunge: 0.6 },
      { windup: 0.14, active: 0.08, recovery: 0.34, cancel: 0.20, mul: 1.1, poise: 6, stamina: 12, arc: 200, reach: 1.8, lunge: 0.7, mirror: true, finisher: true },
    ],
    heavy: { windup: 0.36, active: 0.14, recovery: 0.50, cancel: 0.36, mul: 1.8, poise: 18, stamina: 28, arc: 150, reach: 1.9, lunge: 1.0, chargeMax: 0.7, chargedMul: 2.6, chargedPoise: 28 },
    run: { windup: 0.16, active: 0.10, recovery: 0.44, cancel: 99, mul: 1.2, poise: 10, stamina: 18, arc: 120, reach: 1.8, lunge: 2.0 },
    roll: { windup: 0.10, active: 0.08, recovery: 0.36, cancel: 99, mul: 1.0, poise: 6, stamina: 15, arc: 120, reach: 1.7, lunge: 0.8 },
    feel: { stop: 0.7, shake: 0.7, knock: 0.6 },
    skills: [{
      id: 'whirl', name: '회오리 베기', desc: '몸을 낮춰 파고들며 세 번 돌려 벤다. 주위를 모두 베고 출혈을 빠르게 쌓는다.', stamina: 32, armor: 1, cd: 7,
      stages: [
        { windup: 0.10, active: 0.10, recovery: 0.04, cancel: 99, mul: 0.75, poise: 6, arc: 360, reach: 1.9, lunge: 1.1, iframe: [0.0, 0.18] },
        { windup: 0.06, active: 0.10, recovery: 0.04, cancel: 99, mul: 0.75, poise: 6, arc: 360, reach: 1.9, lunge: 1.1, mirror: true },
        { windup: 0.06, active: 0.10, recovery: 0.36, cancel: 0.26, mul: 1.0, poise: 10, arc: 360, reach: 2.0, lunge: 0.9 },
      ],
    }, {
      id: 'reap', name: '스쳐 베기', desc: '적을 베며 옆을 스쳐 등 뒤에 선다. 지나치는 동안은 맞지 않고, 출혈이 두 겹 쌓인다. 돌아서며 한 번 더 벤다. 큰 적은 지나치지 못한다.', stamina: 28, armor: 1, cd: 7,
      stages: [
        { windup: 0.10, active: 0.18, recovery: 0.04, cancel: 99, mul: 1.1, poise: 8, arc: 200, reach: 1.8, lunge: 4.4, through: true, iframe: [0.06, 0.30], bleed: 2 },
        { windup: 0.08, active: 0.10, recovery: 0.34, cancel: 0.24, mul: 1.0, poise: 8, arc: 160, reach: 1.9, lunge: 0.3, mirror: true },
      ],
    }],
  },
  harpoon: {
    id: 'harpoon', name: '장대작살', base: 28, sStr: 0.6, sDex: 0.7, weight: 7, req: { str: 11, dex: 11 }, length: 3.0, kind: 'pierce',
    desc: '염막 잠수부의 장대작살. 하솔의 손이 기억하는 무게다.',
    light: [
      { windup: 0.20, active: 0.10, recovery: 0.34, cancel: 0.22, mul: 1.2, poise: 7, stamina: 14, arc: 14, reach: 3.4, lunge: 0.4, thrust: true },
      { windup: 0.20, active: 0.10, recovery: 0.34, cancel: 0.22, mul: 1.25, poise: 7, stamina: 14, arc: 14, reach: 3.4, lunge: 0.4, thrust: true },
      { windup: 0.22, active: 0.12, recovery: 0.40, cancel: 0.26, mul: 1.5, poise: 12, stamina: 16, arc: 150, reach: 3.2, lunge: 0.5, finisher: true },
    ],
    heavy: { windup: 0.40, active: 0.16, recovery: 0.55, cancel: 0.40, mul: 2.4, poise: 22, stamina: 30, arc: 16, reach: 3.6, lunge: 2.5, thrust: true, chargeMax: 0.8, chargedMul: 3.4, chargedPoise: 34 },
    run: { windup: 0.18, active: 0.12, recovery: 0.48, cancel: 99, mul: 1.4, poise: 12, stamina: 20, arc: 14, reach: 3.5, lunge: 2.4, thrust: true },
    roll: { windup: 0.12, active: 0.10, recovery: 0.40, cancel: 99, mul: 1.1, poise: 7, stamina: 17, arc: 14, reach: 3.3, lunge: 0.8, thrust: true },
    feel: { stop: 0.9, shake: 0.85, knock: 0.9 },
    skills: [{
      id: 'pierce', name: '꿰고 물러나기', desc: '멀리서 달려들어 꿰뚫고, 곧바로 뒤로 빠진다. 물러나는 동안은 맞지 않는다.', stamina: 34, armor: 1.5, cd: 7,
      stages: [
        { windup: 0.30, active: 0.16, recovery: 0.10, cancel: 99, mul: 2.7, poise: 28, arc: 16, reach: 3.8, lunge: 4.2, thrust: true },
        { windup: 0.04, active: 0.20, recovery: 0.18, cancel: 0.30, mul: 0, poise: 0, arc: 14, reach: 3.0, lunge: -3.0, thrust: true, noHit: true, iframe: [0.02, 0.24] },
      ],
    }, {
      id: 'hook', name: '끌어 베기', desc: '멀리 찔러 미늘에 건 적을 발치로 끌어당기고, 크게 휩쓸어 벤다. 큰 적은 끌려오지 않는다.', stamina: 30, armor: 1.5, cd: 8,
      stages: [
        { windup: 0.26, active: 0.14, recovery: 0.12, cancel: 99, mul: 1.45, poise: 14, arc: 14, reach: 4.8, lunge: 0.3, thrust: true, pull: 3.2 },
        { windup: 0.16, active: 0.12, recovery: 0.42, cancel: 0.34, mul: 2.2, poise: 24, arc: 170, reach: 3.2, lunge: 0.4 },
      ],
    }],
  },
  axe: {
    id: 'axe', name: '장작패기 도끼', base: 36, sStr: 1.2, sDex: 0.1, weight: 11, req: { str: 15 }, length: 1.2, kind: 'heavy', shieldBonus: 1.3, lightCommit: true,
    desc: '쇠울음 광부들이 갱목을 패던 도끼. 방패째 쪼갠다.',
    light: [
      { windup: 0.30, active: 0.12, recovery: 0.56, cancel: 0.46, mul: 1.45, poise: 18, stamina: 21, arc: 100, reach: 2.0, lunge: 0.6 },
      { windup: 0.30, active: 0.12, recovery: 0.56, cancel: 0.46, mul: 1.65, poise: 18, stamina: 21, arc: 50, reach: 2.1, lunge: 0.8, overhead: true },
      { windup: 0.34, active: 0.14, recovery: 0.68, cancel: 0.54, mul: 1.95, poise: 26, stamina: 25, arc: 300, reach: 2.1, lunge: 0.7, mirror: true, finisher: true },
    ],
    heavy: { windup: 0.60, active: 0.16, recovery: 0.70, cancel: 0.55, mul: 2.8, poise: 40, stamina: 40, arc: 50, reach: 2.2, lunge: 1.0, overhead: true, chargeMax: 1.0, chargedMul: 4.0, chargedPoise: 60 },
    run: { windup: 0.26, active: 0.14, recovery: 0.60, cancel: 99, mul: 1.8, poise: 22, stamina: 28, arc: 90, reach: 2.1, lunge: 2.0 },
    roll: { windup: 0.16, active: 0.12, recovery: 0.50, cancel: 99, mul: 1.3, poise: 14, stamina: 22, arc: 100, reach: 2.0, lunge: 0.8 },
    feel: { stop: 1.4, shake: 1.4, knock: 1.4 },
    skills: [{
      id: 'quake', name: '땅 찍기', desc: '크게 들어 땅째 내려찍는다. 찍힌 자리 둘레의 적까지 흔들어 붕괴를 쌓는다. 드는 동안은 잘 끊기지 않는다.', stamina: 46, armor: 4, cd: 9,
      stages: [
        { windup: 0.55, active: 0.14, recovery: 0.06, cancel: 99, mul: 2.6, poise: 45, arc: 50, reach: 2.3, lunge: 0.8, overhead: true },
        { windup: 0.02, active: 0.12, recovery: 0.74, cancel: 0.56, mul: 1.0, poise: 30, arc: 360, reach: 3.4, lunge: 0, keepHits: true, shock: true, low: true },
      ],
    }, {
      id: 'cleave', name: '버텨 찍기', desc: '도끼를 머리 위로 끝까지 들어 올렸다가 한 놈에게 내리꽂는다. 드는 동안은 거의 끊기지 않고 받는 피해가 절반이다. 빗나가면 한참 빈다.', stamina: 44, armor: 8, dr: 0.5, cd: 10,
      stages: [
        { windup: 0.85, active: 0.16, recovery: 0.80, cancel: 1.40, mul: 4.2, poise: 70, arc: 50, reach: 2.3, lunge: 1.0, overhead: true },
      ],
    }],
  },
};

// ------------------------------------------------------------------ 오픈월드 무기(docs/OPEN_WORLD_CONTENT.md)
// 세계 곳곳(유적·봉인 상자·숨은 우두머리)에서 얻는다. 같은 틀, 같은 균형 목표(보스 상대 지속 피해 ±15%).
// 쌍단검: 빠르고 짧다 / 대검: 느리고 넓다 / 철퇴: 붕괴를 가장 크게 쌓는다 / 창: 길게 찌른다 / 채찍사슬: 중거리를 넓게 쓴다.
Object.assign(WEAPONS, {
  daggers: {
    id: 'daggers', name: '쌍단검', base: 22, sStr: 0.2, sDex: 1.05, weight: 3, req: { dex: 13 }, length: 0.62, kind: 'blade', executeMul: 1.15,
    desc: '신호소 벽에 꽂혀 있던 짧은 칼 두 자루. 닿을 만큼 붙어야 하지만, 붙으면 쉴 틈을 주지 않는다.',
    light: [
      { windup: 0.09, active: 0.07, recovery: 0.23, cancel: 0.11, mul: 0.74, poise: 4, stamina: 9, arc: 90, reach: 1.45, lunge: 0.6 },
      { windup: 0.08, active: 0.07, recovery: 0.23, cancel: 0.11, mul: 0.74, poise: 4, stamina: 9, arc: 90, reach: 1.45, lunge: 0.6, mirror: true },
      { windup: 0.08, active: 0.07, recovery: 0.23, cancel: 0.11, mul: 0.81, poise: 4, stamina: 9, arc: 16, reach: 1.5, lunge: 0.7, thrust: true },
      { windup: 0.12, active: 0.09, recovery: 0.32, cancel: 0.20, mul: 1.18, poise: 8, stamina: 11, arc: 150, reach: 1.55, lunge: 0.8, finisher: true },
    ],
    heavy: { windup: 0.30, active: 0.12, recovery: 0.44, cancel: 0.32, mul: 1.79, poise: 14, stamina: 27, arc: 20, reach: 1.7, lunge: 1.8, thrust: true, chargeMax: 0.6, chargedMul: 2.8, chargedPoise: 22 },
    run: { windup: 0.12, active: 0.10, recovery: 0.38, cancel: 99, mul: 1.23, poise: 8, stamina: 15, arc: 100, reach: 1.6, lunge: 2.4 },
    roll: { windup: 0.07, active: 0.08, recovery: 0.30, cancel: 99, mul: 1.23, poise: 6, stamina: 12, arc: 110, reach: 1.5, lunge: 1.0 },
    feel: { stop: 0.6, shake: 0.6, knock: 0.5 },
    skills: [{
      id: 'flurry', name: '몰아 찌르기', desc: '한 걸음 파고들어 네 번 연달아 찌른다. 한 놈에게 피해를 몰아넣는다.', stamina: 30, armor: 1, cd: 6,
      stages: [
        { windup: 0.10, active: 0.07, recovery: 0.03, cancel: 99, mul: 0.78, poise: 5, arc: 16, reach: 1.7, lunge: 1.6, thrust: true },
        { windup: 0.05, active: 0.07, recovery: 0.03, cancel: 99, mul: 0.78, poise: 5, arc: 16, reach: 1.7, lunge: 0.3, thrust: true, mirror: true },
        { windup: 0.05, active: 0.07, recovery: 0.03, cancel: 99, mul: 0.78, poise: 5, arc: 16, reach: 1.7, lunge: 0.3, thrust: true },
        { windup: 0.07, active: 0.09, recovery: 0.34, cancel: 0.24, mul: 1.46, poise: 12, arc: 120, reach: 1.7, lunge: 0.4, mirror: true },
      ],
    }, {
      id: 'slip', name: '빠지며 긋기', desc: '한 번 긋고 곧바로 뒤로 빠진다. 빠지는 동안은 맞지 않는다. 다시 붙을 틈을 만든다.', stamina: 24, armor: 1, cd: 6,
      stages: [
        { windup: 0.08, active: 0.08, recovery: 0.04, cancel: 99, mul: 1.68, poise: 8, arc: 140, reach: 1.6, lunge: 0.5 },
        { windup: 0.03, active: 0.18, recovery: 0.14, cancel: 0.24, mul: 0, poise: 0, arc: 14, reach: 1.2, lunge: -3.4, noHit: true, iframe: [0.0, 0.22] },
      ],
    }],
  },
  greatsword: {
    id: 'greatsword', name: '대검', base: 34, sStr: 1.15, sDex: 0.2, weight: 13, req: { str: 16 }, length: 1.75, kind: 'heavy', lightCommit: true,
    desc: '예배터 수호자가 쥐고 있던 큰 칼. 느리지만 한 번 휘두르면 둘레가 모두 걸린다.',
    light: [
      { windup: 0.34, active: 0.14, recovery: 0.58, cancel: 0.48, mul: 1.4, poise: 16, stamina: 22, arc: 170, reach: 2.6, lunge: 0.6 },
      { windup: 0.32, active: 0.14, recovery: 0.58, cancel: 0.48, mul: 1.49, poise: 16, stamina: 22, arc: 170, reach: 2.6, lunge: 0.6, mirror: true },
      { windup: 0.38, active: 0.16, recovery: 0.72, cancel: 0.58, mul: 1.86, poise: 24, stamina: 26, arc: 60, reach: 2.7, lunge: 0.8, overhead: true, finisher: true },
    ],
    heavy: { windup: 0.64, active: 0.18, recovery: 0.74, cancel: 0.58, mul: 2.7, poise: 36, stamina: 42, arc: 200, reach: 2.8, lunge: 0.9, chargeMax: 1.0, chargedMul: 3.81, chargedPoise: 54 },
    run: { windup: 0.30, active: 0.16, recovery: 0.64, cancel: 99, mul: 1.77, poise: 20, stamina: 30, arc: 150, reach: 2.7, lunge: 2.0 },
    roll: { windup: 0.20, active: 0.14, recovery: 0.54, cancel: 99, mul: 1.3, poise: 12, stamina: 24, arc: 160, reach: 2.6, lunge: 0.8 },
    feel: { stop: 1.35, shake: 1.3, knock: 1.3 },
    skills: [{
      id: 'sweep', name: '크게 휩쓸기', desc: '한 바퀴 크게 돌려 둘레를 모두 벤다. 도는 동안은 잘 끊기지 않는다.', stamina: 44, armor: 4, cd: 9,
      stages: [
        { windup: 0.46, active: 0.20, recovery: 0.10, cancel: 99, mul: 2.14, poise: 30, arc: 360, reach: 2.9, lunge: 0.5 },
        { windup: 0.10, active: 0.18, recovery: 0.66, cancel: 0.52, mul: 1.4, poise: 22, arc: 360, reach: 2.9, lunge: 0.4, mirror: true },
      ],
    }, {
      id: 'rise', name: '올려 베고 내려찍기', desc: '아래에서 올려 베어 띄우고, 그대로 머리 위에서 내려찍는다. 한 놈에게 큰 피해를 준다.', stamina: 42, armor: 3, cd: 9,
      stages: [
        { windup: 0.36, active: 0.14, recovery: 0.10, cancel: 99, mul: 1.49, poise: 24, arc: 70, reach: 2.6, lunge: 0.8, knock: 1.4 },
        { windup: 0.30, active: 0.16, recovery: 0.74, cancel: 0.60, mul: 2.79, poise: 44, arc: 50, reach: 2.8, lunge: 0.6, overhead: true },
      ],
    }],
  },
  mace: {
    id: 'mace', name: '철퇴', base: 34, sStr: 1.05, sDex: 0.1, weight: 9, req: { str: 14 }, length: 1.0, kind: 'blunt', executeMul: 1.2,
    desc: '거둠이의 등불을 쇠자루에 달았다. 피해는 평범하지만 맞은 쪽의 자세가 먼저 무너진다.',
    light: [
      { windup: 0.22, active: 0.11, recovery: 0.40, cancel: 0.28, mul: 1.13, poise: 16, stamina: 16, arc: 100, reach: 1.8, lunge: 0.5 },
      { windup: 0.22, active: 0.11, recovery: 0.40, cancel: 0.28, mul: 1.18, poise: 16, stamina: 16, arc: 60, reach: 1.8, lunge: 0.5, mirror: true, low: true },
      { windup: 0.28, active: 0.12, recovery: 0.52, cancel: 0.38, mul: 1.49, poise: 30, stamina: 20, arc: 40, reach: 1.9, lunge: 0.8, overhead: true, finisher: true, ring: { r: 1.6, mul: 0.4, poise: 18 } },
    ],
    heavy: { windup: 0.50, active: 0.13, recovery: 0.62, cancel: 0.46, mul: 2.06, poise: 44, stamina: 32, arc: 50, reach: 2.0, lunge: 0.9, overhead: true, chargeMax: 0.9, chargedMul: 3.09, chargedPoise: 70 },
    run: { windup: 0.24, active: 0.12, recovery: 0.56, cancel: 99, mul: 1.54, poise: 34, stamina: 22, arc: 40, reach: 1.9, lunge: 2.6, overhead: true },
    roll: { windup: 0.14, active: 0.11, recovery: 0.46, cancel: 99, mul: 1.18, poise: 14, stamina: 17, arc: 90, reach: 1.8, lunge: 0.8 },
    feel: { stop: 1.25, shake: 1.2, knock: 1.3 },
    skills: [{
      id: 'crush', name: '으깨기', desc: '두 번 내려쳐 자세를 무너뜨린다. 방패 든 적과 단단한 적에게 좋다.', stamina: 40, armor: 3, cd: 8,
      stages: [
        { windup: 0.30, active: 0.12, recovery: 0.10, cancel: 99, mul: 1.54, poise: 36, arc: 50, reach: 2.0, lunge: 0.8, overhead: true },
        { windup: 0.24, active: 0.12, recovery: 0.56, cancel: 0.44, mul: 2.16, poise: 50, arc: 50, reach: 2.0, lunge: 0.5, overhead: true },
      ],
    }, {
      id: 'ring', name: '등불 울리기', desc: '철퇴로 땅을 쳐 둘레의 적을 모두 흔든다. 피해는 작지만 여럿의 자세를 한꺼번에 깎는다.', stamina: 36, armor: 3, cd: 9,
      stages: [
        { windup: 0.40, active: 0.12, recovery: 0.06, cancel: 99, mul: 1.65, poise: 30, arc: 50, reach: 2.0, lunge: 0.4, overhead: true },
        { windup: 0.02, active: 0.12, recovery: 0.62, cancel: 0.48, mul: 0.93, poise: 40, arc: 360, reach: 3.6, lunge: 0, keepHits: true, shock: true, low: true },
      ],
    }],
  },
  spear: {
    id: 'spear', name: '창', base: 26, sStr: 0.5, sDex: 0.85, weight: 6, req: { dex: 12 }, length: 2.3, kind: 'pierce',
    desc: '녹슨 선임병이 들고 있던 창. 작살보다 짧고 가벼워서 찌르고 거두는 것이 빠르다.',
    light: [
      { windup: 0.15, active: 0.09, recovery: 0.28, cancel: 0.16, mul: 1.0, poise: 6, stamina: 12, arc: 14, reach: 2.9, lunge: 0.4, thrust: true },
      { windup: 0.14, active: 0.09, recovery: 0.28, cancel: 0.16, mul: 1.0, poise: 6, stamina: 12, arc: 14, reach: 2.9, lunge: 0.4, thrust: true },
      { windup: 0.14, active: 0.09, recovery: 0.28, cancel: 0.16, mul: 1.05, poise: 6, stamina: 12, arc: 14, reach: 3.0, lunge: 0.5, thrust: true },
      { windup: 0.20, active: 0.11, recovery: 0.40, cancel: 0.26, mul: 1.4, poise: 12, stamina: 15, arc: 130, reach: 2.8, lunge: 0.5, finisher: true },
    ],
    heavy: { windup: 0.36, active: 0.14, recovery: 0.50, cancel: 0.36, mul: 2.1, poise: 20, stamina: 28, arc: 16, reach: 3.2, lunge: 2.2, thrust: true, chargeMax: 0.7, chargedMul: 3.0, chargedPoise: 30 },
    run: { windup: 0.14, active: 0.14, recovery: 0.44, cancel: 99, mul: 1.5, poise: 14, stamina: 19, arc: 14, reach: 3.1, lunge: 3.0, thrust: true },
    roll: { windup: 0.10, active: 0.09, recovery: 0.36, cancel: 99, mul: 1.05, poise: 6, stamina: 15, arc: 14, reach: 2.9, lunge: 0.8, thrust: true },
    feel: { stop: 0.8, shake: 0.8, knock: 0.8 },
    skills: [{
      id: 'triple', name: '세 번 찌르기', desc: '제자리에서 빠르게 세 번 찌른다. 마지막 한 번은 깊게 들어간다.', stamina: 32, armor: 1.5, cd: 6,
      stages: [
        { windup: 0.14, active: 0.08, recovery: 0.04, cancel: 99, mul: 0.95, poise: 8, arc: 14, reach: 3.0, lunge: 0.5, thrust: true },
        { windup: 0.07, active: 0.08, recovery: 0.04, cancel: 99, mul: 0.95, poise: 8, arc: 14, reach: 3.0, lunge: 0.3, thrust: true },
        { windup: 0.12, active: 0.12, recovery: 0.40, cancel: 0.30, mul: 1.9, poise: 20, arc: 14, reach: 3.3, lunge: 1.2, thrust: true },
      ],
    }, {
      id: 'vault', name: '돌려 치고 물러서기', desc: '자루를 크게 돌려 둘레를 밀어내고 뒤로 물러선다. 에워싸였을 때 틈을 만든다.', stamina: 30, armor: 2, cd: 8,
      stages: [
        { windup: 0.18, active: 0.14, recovery: 0.06, cancel: 99, mul: 1.5, poise: 22, arc: 360, reach: 2.9, lunge: 0.2, knock: 1.6 },
        { windup: 0.03, active: 0.18, recovery: 0.16, cancel: 0.26, mul: 0, poise: 0, arc: 14, reach: 2.4, lunge: -2.6, noHit: true, iframe: [0.0, 0.20] },
      ],
    }],
  },
  chain: {
    id: 'chain', name: '채찍사슬', base: 28, sStr: 0.45, sDex: 0.85, weight: 5, req: { dex: 13 }, length: 2.3, kind: 'blade',
    desc: '단맛패 두목이 허리에 감고 다니던 사슬. 한 걸음 떨어진 자리에서 여럿을 한꺼번에 훑는다.',
    light: [
      { windup: 0.20, active: 0.12, recovery: 0.34, cancel: 0.22, mul: 1.03, poise: 6, stamina: 14, arc: 190, reach: 3.0, lunge: 0.3 },
      { windup: 0.18, active: 0.12, recovery: 0.34, cancel: 0.22, mul: 1.08, poise: 6, stamina: 14, arc: 190, reach: 3.0, lunge: 0.3, mirror: true },
      { windup: 0.24, active: 0.14, recovery: 0.46, cancel: 0.32, mul: 1.46, poise: 12, stamina: 17, arc: 300, reach: 3.2, lunge: 0.3, finisher: true },
    ],
    heavy: { windup: 0.44, active: 0.14, recovery: 0.56, cancel: 0.42, mul: 2.38, poise: 20, stamina: 30, arc: 30, reach: 3.8, lunge: 0.4, overhead: true, chargeMax: 0.8, chargedMul: 3.35, chargedPoise: 30 },
    run: { windup: 0.20, active: 0.14, recovery: 0.50, cancel: 99, mul: 1.4, poise: 10, stamina: 19, arc: 200, reach: 3.1, lunge: 1.6 },
    roll: { windup: 0.12, active: 0.12, recovery: 0.40, cancel: 99, mul: 1.08, poise: 6, stamina: 16, arc: 200, reach: 3.0, lunge: 0.6 },
    feel: { stop: 0.75, shake: 0.8, knock: 0.7 },
    skills: [{
      id: 'reel', name: '감아 당기기', desc: '멀리 사슬을 던져 감긴 적을 발치로 끌어오고, 곧바로 후려친다. 큰 적은 끌려오지 않는다.', stamina: 30, armor: 1.5, cd: 8,
      stages: [
        { windup: 0.24, active: 0.14, recovery: 0.10, cancel: 99, mul: 1.3, poise: 10, arc: 16, reach: 5.2, lunge: 0.2, thrust: true, pull: 3.6 },
        { windup: 0.14, active: 0.12, recovery: 0.44, cancel: 0.34, mul: 2.48, poise: 22, arc: 200, reach: 3.0, lunge: 0.3 },
      ],
    }, {
      id: 'cyclone', name: '사슬 돌리기', desc: '사슬을 머리 위로 세 바퀴 돌린다. 둘레 3 m 안의 적이 모두 맞는다.', stamina: 36, armor: 2, cd: 8,
      stages: [
        { windup: 0.18, active: 0.14, recovery: 0.04, cancel: 99, mul: 0.97, poise: 8, arc: 360, reach: 3.2, lunge: 0.2 },
        { windup: 0.06, active: 0.14, recovery: 0.04, cancel: 99, mul: 0.97, poise: 8, arc: 360, reach: 3.2, lunge: 0.2, mirror: true },
        { windup: 0.06, active: 0.14, recovery: 0.44, cancel: 0.32, mul: 1.51, poise: 14, arc: 360, reach: 3.3, lunge: 0.2 },
      ],
    }],
  },
});

for (const w of Object.values(WEAPONS)) w.skill = w.skills[0]; // alias kept for older callers

// ------------------------------------------------------------------ 보이는 모양과 소리
// 위 표가 판정(선딜·판정·후딜·호·리치)을 정하고, 여기 값은 자세·소리·궤적만 바꾼다(판정은 그대로다).
// hand: 'one' | 'two' | 'dual', stance: 서 있고 걷는 자세(player/avatar.js STANCE), 자세 이름은 player/avatar.js ATK.
// pitch: 휘두르는 소리 높낮이, hitPitch: 맞는 소리 높낮이, trail: 궤적 굵기·길이 등급('thin' | 'mid' | 'wide', systems/weaponFx.js).
const LOOK = {
  pipe:       { hand: 'one',  stance: 'plain', pitch: 1.0,  hitPitch: 1.0,  trail: 'mid',  light: ['swing', 'swing', 'overhead'], heavy: 'overhead', run: 'swing', roll: 'swing' },
  sickle:     { hand: 'one',  stance: 'plain', pitch: 1.2,  hitPitch: 1.15, trail: 'thin', light: ['swing', 'swing', 'swing', 'swing'], heavy: 'swing', run: 'swing', roll: 'swing' },
  harpoon:    { hand: 'two',  stance: 'staff', pitch: 0.92, hitPitch: 1.0,  trail: 'mid',  light: ['thrust', 'thrust', 'swing'], heavy: 'thrust', run: 'thrust', roll: 'thrust' },
  axe:        { hand: 'two',  stance: 'haft',  pitch: 0.8,  hitPitch: 0.82, trail: 'wide', light: ['swing', 'overhead', 'swing'], heavy: 'overhead', run: 'swing', roll: 'swing' },
  daggers:    { hand: 'dual', stance: 'dual',  pitch: 1.35, hitPitch: 1.2,  trail: 'thin', light: ['slash', 'slash', 'stab', 'cross'], heavy: 'fang', run: 'cross', roll: 'slash', skills: [['stab', 'stab', 'stab', 'cross'], ['cross', null]] },
  greatsword: { hand: 'two',  stance: 'heft',  pitch: 0.72, hitPitch: 0.76, trail: 'wide', light: ['heave', 'heave', 'slam'], heavy: 'heave', run: 'heave', roll: 'heave', skills: [['heave', 'heave'], ['heave', 'slam']] },
  mace:       { hand: 'one',  stance: 'smash', pitch: 0.85, hitPitch: 0.84, trail: 'wide', light: ['smash', 'backhand', 'pound'], heavy: 'pound', run: 'leap', roll: 'backhand', skills: [['pound', 'pound'], ['pound', 'pound']] },
  spear:      { hand: 'two',  stance: 'lance', pitch: 1.05, hitPitch: 1.03, trail: 'mid',  light: ['jab', 'jab', 'jab', 'sweep'], heavy: 'pierce', run: 'pierce', roll: 'jab', skills: [['jab', 'jab', 'pierce'], ['sweep', null]] },
  chain:      { hand: 'one',  stance: 'whip',  pitch: 1.1,  hitPitch: 1.06, trail: 'mid',  light: ['lash', 'lash', 'whirl'], heavy: 'crack', run: 'lash', roll: 'lash', skills: [['cast', 'lash'], ['whirl', 'whirl', 'whirl']] },
};
for (const [id, L] of Object.entries(LOOK)) {
  const W = WEAPONS[id];
  for (const k of ['hand', 'stance', 'pitch', 'hitPitch', 'trail']) W[k] = L[k];
  W.light.forEach((m, i) => { m.pose = L.light[i]; });
  W.heavy.pose = L.heavy; W.run.pose = L.run; W.roll.pose = L.roll;
  (L.skills || []).forEach((list, s) => list.forEach((pose, i) => { if (pose) W.skills[s].stages[i].pose = pose; }));
}
/** 무기의 움직임 서명: 손 | 약공격 자세(좌우 반전은 ') | 강공격 | 달리기 | 구르기. 무기마다 달라야 한다(tools/moveset.check.mjs). */
export function weaponSignature(id) {
  const W = WEAPONS[id], n = (m) => m.pose + (m.mirror ? "'" : '');
  return [W.hand, W.light.map(n).join(','), n(W.heavy), n(W.run), n(W.roll)].join('|');
}

export const WEAPON_ORDER = ['pipe', 'sickle', 'harpoon', 'axe', 'daggers', 'greatsword', 'mace', 'spear', 'chain'];
/** 무기를 얻는 곳(세계). 화면·도감에서 "어디서 얻는가"를 보여 줄 때 쓴다. 실제 지급은 data/pois.js 의 보상 칸이 한다. */
export const WEAPON_SOURCE = {
  pipe: '시작 무기', sickle: '소금무덤 해안의 유적', harpoon: '소금무덤 해안의 봉인 상자', axe: '쇠울음골의 유적',
  daggers: '낙과 들판의 유적', spear: '낙과 들판의 숨은 우두머리', chain: '쇠울음골의 숨은 우두머리', greatsword: '젖은 성소 숲의 유적', mace: '깊은목 테두리의 숨은 우두머리',
};
