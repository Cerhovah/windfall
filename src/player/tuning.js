// All movement tuning numbers (GDD 6.1). Mutated at runtime by upgrades and the F1 debug panel.
export const TUNING = {
  G: 12,
  sim: { dt: 1 / 120, maxSubsteps: 8 },
  ground: {
    pushAccel: 6, pushMaxSpeed: 9, maxSpeed: 45, brake: 12,
    turnRateLow: 2.4, turnSpeedRef: 30,
    crouchDragMul: 0.5, crouchTurnMul: 0.6, airDragK: 0.0022,
    friction: { grass: 0.045, sand: 0.09, salt: 0.03, rock: 0.06, snow: 0.018, ice: 0.008, wood: 0.04, water: 0.2 },
    maxClimbDeg: 38, jumpV: 8, chargedJumpV: 12, chargeTime: 0.5, coyoteTime: 0.12,
    carveLoss: 0.02,
  },
  glide: {
    openMinAirTime: 0.15, Cd: 0.00245, C0: 0.30, turnDrag: 0.04,
    stallSpeed: 9, stallSink: 1.2, stallPitchDown: 0.8, maxSpeed: 75,
    pitchRate: 1.6, pitchMinDeg: -70, pitchMaxDeg: 40,
    bankMaxDeg: 60, bankRate: 2.5, turnRateMax: 1.8, autoLevelRate: 1.2,
    tuckCdMul: 0.55, tuckPitchBias: -0.35,
    flapSpeed: 8, flapUp: 4, flapCooldown: 4,
    windInfluence: 0.6, restPitchDeg: -5,
  },
  jet: { speed: 55, radius: 12, pull: 4, exitKeep: 0.8 },
  grapple: { range: 40, aimConeDeg: 20, maxAttach: 6, reelSpeed: 12, releaseBoost: 1.1, minRope: 4, chain: 1 },
  water: { skimMinSpeed: 22, skimMinSpeedBell2: 12, skimMaxAngleDeg: 20, skimDecay: 0.03, bounceV: 10, sinkRespawn: 2.0 },
  landing: {
    featherDeg: 25, featherVy: 14, featherKeep: 0.97, normalDeg: 45, normalKeep: 0.85,
    tumbleVy: 22, tumbleTime: 1.5, tumbleKeep: 0.3,
  },
  wallRide: { minSpeed: 20, maxDist: 2.5, duration: 1.5, cooldown: 3 },
  camera: {
    dist: 6, distPerSpeed: 0.05, height: 2, lagK: 8, fovMin: 60, fovMax: 85,
    fovSpeedMin: 10, fovSpeedMax: 60, speedLinesAt: 35, recenterDelay: 1.5,
  },
};

// ---- WINDFALL on-foot + combat (GDD 8) ----
TUNING.walk = {
  walk: 2.2, jog: 4.2, run: 6.8, lockMove: 3.4, accel: 0.12, decel: 0.08,
  turnRate: 12.5, attackTurnRate: 2.1, attackAimWindow: 0.08,
  maxSlopeDeg: 40, stepUp: 0.45, gravity: 22, jumpV: 5.2,
  fallDmgV: 14, fallDmgK: 6, fallDeathV: 26,
  runStamina: 12,
  // 오르막(자유 탐험 이동): maxSlopeDeg까지는 제 속도, climbSlopeDeg까지는 느리지만 꾸준히(climbMul, 기력 소모 없음),
  // blockSlopeDeg까지는 겨우 기어오르고(blockMul까지 줄어든다), 그보다 가파르면 막히고 미끄러진다.
  climbSlopeDeg: 50, climbMul: 0.55, blockSlopeDeg: 55, blockMul: 0.2, steepSlide: 3.2, // steepSlide: 자유 탐험에서 blockSlopeDeg보다 가파른 땅 위에 서면 아래로 밀리는 속도(m/s)
  // 길 위(roadDist ≤ roadWidth)에서는 조금 빨리 걷는다. 조준 고정·막기 중에는 붙지 않는다(전투 이동은 그대로).
  roadBonus: 0.12, roadWidth: 5,
};
TUNING.combat = {
  staminaMax: 100, staminaRegen: 40, staminaDelay: 0.45, guardRegenMul: 0.4, exhaustTime: 1.2, exhaustMove: 0.7,
  dodge: { dur: 0.45, dist: 3.6, iStart: 0.06, iEnd: 0.36, stamina: 22, recovery: 0.12, chainWindow: 1.5, chainMul: 1.5 },
  dodgeWeight: [ { max: 0.3, iEnd: 0.36, dist: 3.6, stamina: 22 }, { max: 0.7, iEnd: 0.33, dist: 3.2, stamina: 22 }, { max: 99, iEnd: 0.20, dist: 2.2, stamina: 30 } ],
  parryWindow: 0.14, parrySpamWindow: 0.06, parrySpamGap: 0.4, parryPoise: 40, parryCounter: 0.6, counterMul: 1.3,
  blockReduce: 0.7, blockStaminaMul: 1.2, guardBreakStun: 0.8,
  hitstun: 0.45, knockdown: 1.1, getupInvuln: 0.5, hitstunGuard: 0.3,
  inputBuffer: 0.25, flaskBuffer: 0.4, // the flask key waits a little longer: it is pressed during a stagger (0.45 s)
  lock: { range: 22, coneDeg: 60, lose: 30, loseBlocked: 1.5 },
  hitstop: { light: 50, heavy: 90, parry: 80, execute: 160, hurt: 70, bossHeavy: 110 },
  flask: { dur: 0.8, heal: 0.4, moveMul: 0.4 },
  executeRange: 2.4,
};
// ---- action feel (docs/FUN_ACTION.md). Times in seconds unless noted.
Object.assign(TUNING.walk, { coyote: 0.12, jumpBuffer: 0.12 });
Object.assign(TUNING.combat, {
  parryCost: 8, parryRefund: 12,             // press costs 8; success gives 12 back (net +4)
  perfectParry: 0.09, perfectParryRefund: 20, perfectCounterMul: 1.6, perfectCounter: 0.9, perfectParryPoise: 20,
  justDodge: { window: 0.12, slowMul: 0.3, slowSec: 0.4, counter: 1.5, counterMul: 1.5, poiseMul: 1.5, refund: 22, iframe: 0.3, cooldown: 0.8 },
  parryWhiff: 0.25,                          // a parry press that meets no blow: the guard is not up for this long after the window
  lateCancel: 0.5,                           // any attack may be cancelled (roll / guard / next attack) after this fraction of its recovery
  // commitment: a roll or guard press cancels a light swing from (end of the hit window - lightEarly); every other
  // attack only after `commit` of its recovery. Rolling out of a charge costs chargeCancelCost on top of the roll.
  cancel: { lightEarly: 0.03, commit: 0.25 },
  chargeCancelCost: 12,
  chordGrace: 0.08,                          // guard and heavy pressed this close together count as the skill chord
  // conditional damage bonuses (charge, counter, back, bleed, charms...) multiply; the product is compressed above
  // `soft` (only `k` of the excess counts) and never exceeds `hard`
  bonusCap: { soft: 6, hard: 10, k: 0.25 },
  chainWindow: 0.45,                         // light combo continues this long after a swing ends
  // soft aim + magnetism: without lock-on an attack turns to the nearest enemy in the cone; the lunge stretches to close the gap
  magnet: { range: 4.5, coneDeg: 55, extra: 1.3, gap: 0.75 },
  // hit feel tiers: stop (ms) / shake amp, time / camera kick (m) / enemy knockback (m/s). Scaled per weapon by WEAPONS[id].feel.
  feel: {
    light:    { stop: 50,  amp: 0.05, t: 0.10, kick: 0.05, knock: 0.6 },
    finisher: { stop: 80,  amp: 0.10, t: 0.16, kick: 0.12, knock: 2.2 },
    heavy:    { stop: 90,  amp: 0.12, t: 0.18, kick: 0.14, knock: 2.6 },
    charged:  { stop: 130, amp: 0.20, t: 0.26, kick: 0.22, knock: 4.2 },
    skill:    { stop: 110, amp: 0.16, t: 0.22, kick: 0.18, knock: 3.4 },
    kill:     { stop: 40,  amp: 0.06, t: 0.12, kick: 0.08 },                      // added on top of the hit tier
    lastKill: { stop: 140, amp: 0.22, t: 0.30, kick: 0.20, slowMul: 0.35, slowSec: 0.5, zoom: -5 },
    perfectParry: { stop: 120, amp: 0.14, t: 0.18, kick: 0.16 },
    counterBonusStop: 25,
  },
  comboReset: 3.0,
  bleedPop: { normal: 0.08, boss: 0.012, apCap: 1.0 },
  // 내리찍기(자유 탐험 전용): 공중·활공 중 공격. 땅에서 minH 이상 떠 있어야 나간다.
  // fold 동안 날개를 접고, speed(m/s)로 내리꽂힌다. 피해 배율·붕괴는 떨어진 높이(m)에 비례하고 상한이 있다.
  plunge: {
    minH: 2.5, fold: 0.15, speed: 24, steer: 3, steerSpeed: 8, stamina: 24, recovery: 0.55, radius: 1.8,
    mul: 1.4, mulPerM: 0.12, mulMax: 3.2, poise: 24, poisePerM: 3, poiseMax: 60, camBack: 0.6,
  },
});
TUNING.camera.lock = { dist: 4.6, bossDist: 6.5, shoulder: 0.6, closePitch: -0.1 };

// Snapshot of base values so upgrades can be re-applied idempotently.
export const TUNING_BASE = structuredClone(TUNING);
