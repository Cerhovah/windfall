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
      id: 'whirl', name: '회오리 베기', desc: '몸을 낮춰 파고들며 세 번 돌려 벤다. 주위를 모두 베고 짓무름을 빠르게 쌓는다.', stamina: 32, armor: 1, cd: 7,
      stages: [
        { windup: 0.10, active: 0.10, recovery: 0.04, cancel: 99, mul: 0.75, poise: 6, arc: 360, reach: 1.9, lunge: 1.1, iframe: [0.0, 0.18] },
        { windup: 0.06, active: 0.10, recovery: 0.04, cancel: 99, mul: 0.75, poise: 6, arc: 360, reach: 1.9, lunge: 1.1, mirror: true },
        { windup: 0.06, active: 0.10, recovery: 0.36, cancel: 0.26, mul: 1.0, poise: 10, arc: 360, reach: 2.0, lunge: 0.9 },
      ],
    }, {
      id: 'reap', name: '스쳐 베기', desc: '적을 베며 옆을 스쳐 등 뒤에 선다. 지나치는 동안은 맞지 않고, 짓무름이 두 겹 쌓인다. 돌아서며 한 번 더 벤다. 큰 적은 지나치지 못한다.', stamina: 28, armor: 1, cd: 7,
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

for (const w of Object.values(WEAPONS)) w.skill = w.skills[0]; // alias kept for older callers

export const WEAPON_ORDER = ['pipe', 'sickle', 'harpoon', 'axe'];
