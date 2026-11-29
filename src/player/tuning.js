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
};
TUNING.combat = {
  staminaMax: 100, staminaRegen: 35, staminaDelay: 0.6, guardRegenMul: 0.4, exhaustTime: 1.2, exhaustMove: 0.7,
  dodge: { dur: 0.45, dist: 3.6, iStart: 0.06, iEnd: 0.28, stamina: 22, recovery: 0.12, chainWindow: 1.5, chainMul: 1.5 },
  dodgeWeight: [ { max: 0.3, iEnd: 0.28, dist: 3.6, stamina: 22 }, { max: 0.7, iEnd: 0.26, dist: 3.2, stamina: 22 }, { max: 99, iEnd: 0.16, dist: 2.2, stamina: 30 } ],
  parryWindow: 0.14, parrySpamWindow: 0.06, parrySpamGap: 0.4, parryPoise: 40, parryCounter: 0.6, counterMul: 1.3,
  blockReduce: 0.7, blockStaminaMul: 1.2, guardBreakStun: 0.8,
  hitstun: 0.45, knockdown: 1.1, getupInvuln: 0.5, hitstunGuard: 0.3,
  inputBuffer: 0.25,
  lock: { range: 22, coneDeg: 60, lose: 30, loseBlocked: 1.5 },
  hitstop: { light: 50, heavy: 90, parry: 80, execute: 160, hurt: 70, bossHeavy: 110 },
  flask: { dur: 0.8, heal: 0.4, moveMul: 0.4 },
  executeRange: 2.4,
};
TUNING.camera.lock = { dist: 4.6, bossDist: 6.5, shoulder: 0.6, closePitch: -0.1 };

// Snapshot of base values so upgrades can be re-applied idempotently.
export const TUNING_BASE = structuredClone(TUNING);
