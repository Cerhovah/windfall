// 일반 적 데이터 (GDD §12). 수치는 숙성 1~5 구간 기준, 지역 레벨 배율과 작황 시계로 스케일한다.
// 공격 데이터 형식(§12.2): {id, windup, active, recovery, dmg, poiseDmg, armor, range, arc, unparryable,
//   tells:{flash|redGrain}, move:{dist,t}, tags}
// 추가 필드(엔진용): weight(선택 가중), reach(선택 사거리, 기본 range+move.dist), minRange, cooldown, next(연타 이어짐),
//   pose(절차 애니메이션 키), knockdown, grab{dur,dps,mash,throw}, blindR, aoeR, mirror, followOnly(연타 전용)
// 이 파일은 DOM·THREE 없이 Node에서 그대로 import 된다(tools/enemies.check.mjs).
import { WEAPONS } from './weapons.js';

/** 지역 레벨 배율 (§12.2): 들판, 해안, 협곡, 숲, 고원, 깊은목 */
export const REGION_MUL = [1.0, 1.25, 1.6, 1.9, 2.2, 2.6];

/**
 * 지역별 진액 보정 (§21 화별 누적 목표 260 / 1,060 / 1,400 / 3,100 / 4,800 / 6,500 / 9,300 / 12,100 / 14,900 / 18,000에 맞춤).
 * 체력·피해 배율(REGION_MUL)만 곱하면 초반 처치 수입이 목표의 2~3.6배가 되어 숙성이 지나치게 빨랐다.
 */
export const ESSENCE_REGION_MUL = [0.25, 0.3, 0.55, 1.0, 1.0, 1.6];
/**
 * 자유 탐험(state.mode 'open')의 지역별 처치 경험치 보정. 이야기 값은 초반이 아주 적어서(들판 한 마리 3~9) 탐험 장소 없이는 레벨이 오르지 않았다.
 * 들판을 올리고 뒤쪽 지역을 낮춰 한 마리 평균이 지역마다 36 → 58로 완만히 오르게 했다(기본 진액 평균 29.6 × REGION_MUL × 이 값).
 * 들판 적 18~20마리(쭉정이 위주)로 레벨 4, 처치 300회(지역마다 고르게)로 약 12,700. 예산 표는 tools/openworld.test.mjs.
 */
export const OPEN_ESSENCE_REGION_MUL = [1.2, 1.0, 0.8, 0.72, 0.7, 0.75];
/**
 * 자유 탐험의 지역별 일반 적 피해 보정(이야기 모드는 1). 들판 적이 너무 순했다(가만히 서서 셋에게 맞아도 52초).
 * 연출가의 자유 탐험 간격(systems/director.js OPEN_PACE)과 함께 "들판 적 셋 사이에 가만히 서 있으면 15~20초"에 맞춘 값.
 * 뒤쪽 지역은 REGION_MUL이 이미 크므로 덜 올린다.
 */
export const OPEN_DMG_REGION_MUL = [1.15, 1.15, 1.15, 1.1, 1.1, 1.05];

/** 감지 상수 (§12.1) */
export const SENSE = {
  coneDeg: 100,          // 시야 원뿔
  lanternMul: 1.8,       // 등불 켠 대상은 1.8배 멀리서 보인다
  darkMul: 0.7,          // 밤에 등불을 끄면 시야가 줄어든다
  touchRange: 2.2,       // 이 안쪽은 시야 없는 적도 몸으로 느낀다(소리만 듣는 적 제외)
  smellPerSugar: 0.4,    // 냄새 = 당도 × 0.4 m
  smellHighSugar: 75, smellHighMul: 1.5,
  vibrationNoise: 11,    // 진동: 달리기(12)·착지·구르기 이상
  loseTime: 3.0,         // 감각이 끊긴 뒤 마지막 목격 지점으로 가기까지
  searchTime: 6.0,       // 수색 (§12.1)
  regenPerSec: 0.05,     // 귀환 중 체력 회복 초당 5%
  alertShare: 12,        // 같은 무리에게 어그로 전파 반경
};

export const AI = {
  maxActive: 8,          // 동시 활성 적
  maxElites: 2,
  sleepDist: 40,         // 이 밖은 1/8 갱신
  inactiveDist: 70,      // 이 밖은 비활성(숨김)
  realizeDist: 78,       // 스폰 지점 실체화
  unrealizeDist: 98,
  tokens: 2,             // 공격권 토큰
  strafeMin: 3, strafeMax: 5,
  restClear: 25,         // 불씨터 반경 안에는 스폰하지 않는다
  corpseHatch: 30,       // 시체를 30초 안에 태우지 않으면 씨앗벌레
  seedGrow: 600,         // 씨앗벌레는 10분 뒤 쭉정이로 자란다
  brokenTime: 2.5,
  staggerTime: 0.35,
  parriedTime: 0.9,
  parryPoise: 40,
  poiseDecayDelay: 2, poiseDecay: 8,
  minStaggerPoise: 6,
  bloodMoonEssence: 1.5,
  executeEssence: 1.5,
  flaskShardChance: 0.1,
};

const flash = { flash: true };
const red = { redGrain: true };

// ---------------------------------------------------------------- 작황표 사냥꾼: 낙과 본인과 같은 쇠파이프 동작 세트
function hunterMoves() {
  const P = WEAPONS.pipe;
  const slow = (m) => ({ windup: +(m.windup * 1.7 + 0.12).toFixed(2), active: m.active, recovery: +(m.recovery * 1.25).toFixed(2) });
  return [
    { id: 'h_light1', ...slow(P.light[0]), dmg: 28 * P.light[0].mul, poiseDmg: 12, armor: 10, range: P.light[0].reach + 0.2, arc: P.light[0].arc, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.1 }, tags: ['weapon'], pose: 'sweep', next: 'h_light2', weight: 3 },
    { id: 'h_light2', ...slow(P.light[1]), dmg: 28 * P.light[1].mul, poiseDmg: 12, armor: 10, range: P.light[1].reach + 0.2, arc: P.light[1].arc, unparryable: false, tells: flash, move: { dist: 0.5, t: 0.1 }, tags: ['weapon'], pose: 'sweep', mirror: true, next: 'h_light3', followOnly: true, nextChance: 0.7 },
    { id: 'h_light3', ...slow(P.light[2]), dmg: 28 * P.light[2].mul, poiseDmg: 20, armor: 14, range: P.light[2].reach + 0.2, arc: 50, unparryable: false, tells: flash, move: { dist: 0.8, t: 0.12 }, tags: ['weapon'], pose: 'overhead', followOnly: true },
    { id: 'h_heavy', windup: 0.95, active: P.heavy.active, recovery: 0.75, dmg: 28 * 1.6, poiseDmg: 34, armor: 30, range: P.heavy.reach + 0.2, arc: 50, unparryable: false, tells: flash, move: { dist: 1.0, t: 0.12 }, tags: ['weapon', 'heavy'], pose: 'overhead', weight: 1.2, cooldown: 3, knockdown: true },
    { id: 'h_run', windup: 0.45, active: P.run.active, recovery: 0.7, dmg: 28 * P.run.mul, poiseDmg: 16, armor: 12, range: 2.0, arc: 70, unparryable: false, tells: flash, move: { dist: 3.0, t: 0.12 }, tags: ['weapon', 'lunge'], pose: 'sweep', minRange: 3.2, reach: 5.6, weight: 1, cooldown: 4 },
  ];
}

/**
 * 일반 적 11종 + 2차 1종. hp/atk/poiseMax/armor/speed/essence는 §12.2 표 그대로.
 * sense: {sight, sound(청각 배율: 소음 반경 × sound), soundOnly, vibration, smell, ignoreLight, near}
 */
export const ENEMIES = {
  chaff: {
    id: 'chaff', name: '쭉정이', grade: '하품', model: 'chaff', regions: [0, 1, 2, 3, 4, 5],
    hp: 40, atk: 10, poiseMax: 30, armor: 0, speed: 3.0, walk: 1.2, essence: 12,
    sense: { sight: 14, sound: 1 }, radius: 0.42, height: 1.35, group: [3, 6], leash: 40, turn: 6,
    burrowStart: true, swarm: true, pool: 16,
    desc: '수확되지 못하고 말라 버린 낙과의 껍질. 땅속에서 긁으며 기어 나온다.',
    attacks: [
      { id: 'claw1', windup: 0.5, active: 0.12, recovery: 0.22, dmg: 10, poiseDmg: 8, armor: 0, range: 1.5, arc: 100, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.12 }, tags: ['claw'], pose: 'clawR', next: 'claw2', weight: 3 },
      { id: 'claw2', windup: 0.3, active: 0.12, recovery: 0.7, dmg: 10, poiseDmg: 8, armor: 0, range: 1.5, arc: 100, unparryable: false, tells: flash, move: { dist: 0.5, t: 0.12 }, tags: ['claw'], pose: 'clawL', followOnly: true },
      { id: 'pounce', windup: 0.65, active: 0.3, recovery: 0.85, dmg: 12, poiseDmg: 12, armor: 0, range: 1.3, arc: 90, unparryable: false, tells: flash, move: { dist: 3.0, t: 0.3 }, tags: ['leap'], pose: 'pounce', minRange: 2.6, reach: 4.4, weight: 1, cooldown: 5 },
    ],
  },
  unripe: {
    id: 'unripe', name: '덜 익은 것', grade: '미숙', model: 'unripe', regions: [0, 1],
    hp: 70, atk: 14, poiseMax: 40, armor: 5, speed: 1.4, walk: 0.8, essence: 20,
    sense: { sound: 1, soundOnly: true }, radius: 0.6, height: 1.0, group: [1, 2], leash: 30, turn: 2.2, pool: 6,
    desc: '익기 전에 떨어진 것. 눈이 없어 소리로 더듬고, 닿는 것을 놓지 않는다.',
    attacks: [
      { id: 'slap', windup: 0.6, active: 0.14, recovery: 0.6, dmg: 14, poiseDmg: 12, armor: 5, range: 1.8, arc: 120, unparryable: false, tells: flash, move: { dist: 0.3, t: 0.14 }, tags: ['claw'], pose: 'sweep', weight: 2 },
      { id: 'grab', windup: 0.7, active: 0.2, recovery: 1.2, dmg: 6, poiseDmg: 0, armor: 15, range: 1.6, arc: 70, unparryable: true, tells: red, move: { dist: 0.6, t: 0.2 }, tags: ['grab'], pose: 'grab', weight: 1.4, cooldown: 6, grab: { dur: 3, dps: 6, mash: 9 } },
    ],
  },
  shell: {
    id: 'shell', name: '껍데기 병사', grade: '관리 소속', model: 'shell', regions: [0, 1, 2, 3, 4, 5],
    hp: 110, atk: 18, poiseMax: 60, armor: 10, speed: 3.4, walk: 1.5, essence: 35,
    sense: { sight: 18, sound: 1 }, radius: 0.48, height: 1.9, group: [1, 2], leash: 45, turn: 4.5,
    shield: { front: 0.4, poise: 0.5, raise: 1.4 }, nameTag: true, maleum: true, pool: 6,
    desc: '흰 판을 겹쳐 만든 외피. 가슴에 먼저 떨어진 낙과의 이름표가 붙어 있다.',
    attacks: [
      { id: 'slam', windup: 0.75, active: 0.14, recovery: 0.8, dmg: 22, poiseDmg: 22, armor: 20, range: 2.2, arc: 50, unparryable: false, tells: flash, move: { dist: 0.5, t: 0.14 }, tags: ['weapon'], pose: 'overhead', weight: 1.4 },
      { id: 'slash1', windup: 0.55, active: 0.14, recovery: 0.25, dmg: 18, poiseDmg: 14, armor: 14, range: 2.3, arc: 140, unparryable: false, tells: flash, move: { dist: 0.4, t: 0.14 }, tags: ['weapon'], pose: 'sweep', next: 'slash2', weight: 2 },
      { id: 'slash2', windup: 0.36, active: 0.14, recovery: 0.75, dmg: 18, poiseDmg: 14, armor: 14, range: 2.3, arc: 140, unparryable: false, tells: flash, move: { dist: 0.4, t: 0.14 }, tags: ['weapon'], pose: 'sweep', mirror: true, followOnly: true },
    ],
  },
  crab: {
    id: 'crab', name: '소금 게딱지', grade: '중품', model: 'crab', regions: [1],
    hp: 90, atk: 16, poiseMax: 80, armor: 20, speed: 2.2, walk: 1.0, essence: 30,
    sense: { sight: 10, sound: 1 }, radius: 0.75, height: 0.8, group: [1, 3], leash: 30, turn: 3,
    frontShield: { dmg: 0.5, poise: 0.6, axePoise: 1.5 }, flips: true, sidestep: true, pool: 6,
    desc: '소금 딱지를 방패처럼 앞세운 게. 옆으로만 걷는다. 뒤집으면 버티지 못한다.',
    attacks: [
      { id: 'pinch', windup: 0.55, active: 0.12, recovery: 0.55, dmg: 16, poiseDmg: 14, armor: 20, range: 2.0, arc: 40, unparryable: false, tells: flash, move: { dist: 0.4, t: 0.1 }, tags: ['thrust'], pose: 'thrust', weight: 2 },
      { id: 'scissor', windup: 0.75, active: 0.16, recovery: 0.7, dmg: 14, poiseDmg: 16, armor: 24, range: 2.2, arc: 150, unparryable: false, tells: flash, move: { dist: 0.2, t: 0.16 }, tags: ['claw'], pose: 'sweep', weight: 1, cooldown: 3 },
    ],
  },
  deer: {
    id: 'deer', name: '짓무른 사슴', grade: '중품', model: 'deer', regions: [3, 4, 5],
    hp: 130, atk: 22, poiseMax: 50, armor: 15, speed: 2.8, walk: 1.3, charge: 7.5, essence: 45,
    sense: { sound: 20 / 12, sight: 8 }, radius: 0.7, height: 1.8, group: [1, 1], leash: 55, turn: 3.2, pool: 4,
    desc: '가죽이 짓물러 뼈가 비치는 사슴. 소리 나는 곳으로 곧장 들이받는다.',
    attacks: [
      { id: 'charge', windup: 0.9, active: 1.6, recovery: 0.9, dmg: 26, poiseDmg: 30, armor: 30, range: 1.6, arc: 120, unparryable: false, tells: flash, move: { dist: 12, t: 1.6 }, tags: ['charge'], pose: 'charge', minRange: 4.5, reach: 14, weight: 2, cooldown: 4.5, knockdown: true },
      { id: 'kick', windup: 0.45, active: 0.14, recovery: 0.7, dmg: 22, poiseDmg: 20, armor: 15, range: 2.4, arc: 120, unparryable: false, tells: flash, move: { dist: 0, t: 0.1 }, tags: ['behind'], pose: 'kick', weight: 3 },
      { id: 'gore', windup: 0.6, active: 0.16, recovery: 0.7, dmg: 20, poiseDmg: 18, armor: 15, range: 2.2, arc: 80, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.16 }, tags: ['front'], pose: 'gore', weight: 1.5 },
    ],
  },
  mole: {
    id: 'mole', name: '녹물 두더지', grade: '중품', model: 'mole', regions: [2],
    hp: 80, atk: 20, poiseMax: 40, armor: 0, speed: 2.0, walk: 1.0, under: 5.0, essence: 30,
    sense: { vibration: 18, sight: 6 }, radius: 0.6, height: 0.9, group: [1, 2], leash: 35, turn: 4,
    burrows: true, surfaceTime: 3.5, pool: 4,
    desc: '녹물이 밴 흙을 헤엄친다. 달리는 발소리를 땅으로 듣는다.',
    attacks: [
      { id: 'erupt', windup: 0.8, active: 0.2, recovery: 1.0, dmg: 24, poiseDmg: 40, armor: 40, range: 1.8, arc: 360, unparryable: true, tells: red, move: { dist: 0, t: 0.2 }, tags: ['emerge', 'aoe'], pose: 'erupt', followOnly: true, knockdown: true },
      { id: 'claw', windup: 0.5, active: 0.12, recovery: 0.6, dmg: 20, poiseDmg: 12, armor: 0, range: 1.6, arc: 110, unparryable: false, tells: flash, move: { dist: 0.4, t: 0.12 }, tags: ['claw'], pose: 'clawR', weight: 1 },
    ],
  },
  pilgrim: {
    id: 'pilgrim', name: '눈 없는 순례자', grade: '중품', model: 'pilgrim', regions: [3, 4, 5],
    hp: 100, atk: 24, poiseMax: 50, armor: 10, speed: 6.0, walk: 2.0, essence: 40,
    sense: { sound: 26 / 12, soundOnly: true, ignoreLight: true }, radius: 0.45, height: 2.05, group: [1, 1], leash: 50, turn: 4,
    blind: true, pool: 4,
    desc: '눈을 천으로 감은 순례자. 등불은 보지 못하고, 발소리만 쫓는다. 걸어서 지나가라.',
    attacks: [
      { id: 'rush', windup: 0.5, active: 0.5, recovery: 0.9, dmg: 24, poiseDmg: 22, armor: 20, range: 1.6, arc: 90, unparryable: false, tells: flash, move: { dist: 3.2, t: 0.5 }, tags: ['charge'], pose: 'thrust', minRange: 2.5, reach: 5, weight: 1.4, cooldown: 3 },
      { id: 'staff', windup: 0.65, active: 0.16, recovery: 0.7, dmg: 22, poiseDmg: 18, armor: 12, range: 2.4, arc: 160, unparryable: false, tells: flash, move: { dist: 0.3, t: 0.16 }, tags: ['weapon'], pose: 'sweep', weight: 2 },
    ],
  },
  wolf: {
    id: 'wolf', name: '재눈 늑대', grade: '중품', model: 'wolf', regions: [4, 5],
    hp: 70, atk: 16, poiseMax: 30, armor: 0, speed: 8.0, walk: 2.4, essence: 25,
    sense: { sight: 22, sound: 1, smell: true, smellMin: 6 }, radius: 0.5, height: 0.95, group: [3, 4], leash: 60, turn: 7,
    pack: true, pool: 8,
    desc: '재가 눈에 내려앉아 하얗게 굳은 늑대. 하나가 앞을 막는 동안 나머지가 뒤를 문다.',
    attacks: [
      { id: 'bite', windup: 0.4, active: 0.12, recovery: 0.5, dmg: 16, poiseDmg: 10, armor: 0, range: 1.6, arc: 70, unparryable: false, tells: flash, move: { dist: 1.2, t: 0.12 }, tags: ['bite'], pose: 'bite', weight: 3 },
      { id: 'leap', windup: 0.55, active: 0.3, recovery: 0.7, dmg: 18, poiseDmg: 16, armor: 0, range: 1.5, arc: 90, unparryable: false, tells: flash, move: { dist: 4.0, t: 0.3 }, tags: ['leap'], pose: 'pounce', minRange: 3, reach: 5.6, weight: 1.2, cooldown: 4 },
      { id: 'snap', windup: 0.3, active: 0.08, recovery: 0.45, dmg: 8, poiseDmg: 6, armor: 0, range: 1.4, arc: 70, unparryable: false, tells: flash, move: { dist: 0.8, t: 0.08 }, tags: ['bite', 'feint'], pose: 'bite', weight: 0, followOnly: true },
    ],
  },
  seedbug: {
    id: 'seedbug', name: '씨앗벌레', grade: '하품', model: 'seedbug', regions: [0, 1, 2, 3, 4, 5],
    hp: 15, atk: 6, poiseMax: 10, armor: 0, speed: 4.0, walk: 1.6, essence: 3,
    sense: { sight: 7, near: true, cone: 360, sound: 0.8 }, radius: 0.25, height: 0.3, group: [1, 3], leash: 25, turn: 9,
    // 맞는 판정은 몸보다 크다: 땅에 붙은 0.3 m짜리 몸은 허리 높이로 휘두르는 무기에 닿지 않았다(33번 휘둘러 2마리)
    hit: { r: 0.6, h: 1.3 },
    noCorpse: true, grows: 'chaff', pool: 16,
    desc: '태우지 않은 시체에서 깨어난다. 내버려 두면 자라서 쭉정이가 된다.',
    attacks: [
      { id: 'nip', windup: 0.35, active: 0.1, recovery: 0.4, dmg: 6, poiseDmg: 4, armor: 0, range: 0.9, arc: 90, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.1 }, tags: ['bite'], pose: 'bite', weight: 1 },
    ],
  },
  reaper: {
    id: 'reaper', name: '거둠이', grade: '회수 담당', model: 'reaper', regions: [0, 1, 2, 3, 4, 5],
    hp: 420, atk: 34, poiseMax: 140, armor: 30, speed: 5.5, walk: 3.0, essence: 220,
    sense: { sight: 20, sound: 1.2, smell: true }, radius: 0.6, height: 2.8, group: [1, 1], leash: 80, turn: 3.4,
    elite: true, night: true, maleum: true, pool: 3, reserve: 1, // reserve: 숨은 우두머리(탐험 장소)만 쓰는 자리. 밤 거둠이 둘이 살아 있어도 우두머리는 반드시 나온다
    desc: '밤마다 등불을 들고 단내를 맡으러 나온다. 마름이 부리는 회수 담당.',
    attacks: [
      { id: 'scythe1', windup: 0.8, active: 0.16, recovery: 0.3, dmg: 34, poiseDmg: 26, armor: 40, range: 3.2, arc: 150, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.16 }, tags: ['weapon'], pose: 'sweep', next: 'scythe2', weight: 3 },
      { id: 'scythe2', windup: 0.45, active: 0.16, recovery: 0.3, dmg: 34, poiseDmg: 26, armor: 40, range: 3.2, arc: 150, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.16 }, tags: ['weapon'], pose: 'sweep', mirror: true, next: 'scythe3', followOnly: true, nextChance: 0.75 },
      { id: 'scythe3', windup: 0.7, active: 0.2, recovery: 1.1, dmg: 44, poiseDmg: 40, armor: 50, range: 3.4, arc: 60, unparryable: false, tells: flash, move: { dist: 1.0, t: 0.2 }, tags: ['weapon'], pose: 'overhead', followOnly: true, knockdown: true },
      { id: 'lantern', windup: 0.7, active: 0.2, recovery: 0.8, dmg: 20, poiseDmg: 16, armor: 30, range: 2.6, arc: 120, unparryable: false, tells: flash, move: { dist: 0.3, t: 0.2 }, tags: ['blind'], pose: 'lantern', blindR: 7, weight: 1.2, cooldown: 7 },
      { id: 'snatch', windup: 0.85, active: 0.25, recovery: 1.3, dmg: 10, poiseDmg: 0, armor: 50, range: 3.0, arc: 60, unparryable: true, tells: red, move: { dist: 1.5, t: 0.25 }, tags: ['grab'], pose: 'grab', weight: 1, cooldown: 9, grab: { dur: 2.5, dps: 12, mash: 12, throw: true } },
    ],
  },
  hunter: {
    id: 'hunter', name: '작황표 사냥꾼', grade: '경쟁 낙과', model: 'hunter', regions: [1, 2, 4, 5],
    hp: 260, atk: 28, poiseMax: 100, armor: 15, speed: 4.6, walk: 1.8, essence: 150,
    sense: { sight: 24, sound: 1.2 }, radius: 0.42, height: 1.75, group: [1, 1], leash: 60, turn: 6,
    human: true, dodge: { chance: 0.35, cooldown: 2.2, dist: 3.2, dur: 0.45 }, parry: 0.25, flasks: 2, nameTag: true, pool: 4,
    desc: '단맛패 소속. 작황표 순위를 올리려고 다른 낙과를 사냥한다. 구르고, 튕겨내고, 병을 마신다.',
    attacks: hunterMoves(),
  },
  backwalker: {
    // regions는 비워 둔다(이야기·길가 무리는 부르지 않는다). openRegions: 자유 탐험의 들판 구역 표에만 나오는 지역.
    id: 'backwalker', name: '거꾸로 걷는 것', grade: '중품', model: 'backwalker', regions: [], openRegions: [3, 5], second: true,
    hp: 120, atk: 20, poiseMax: 50, armor: 10, speed: 2.4, walk: 1.2, essence: 50,
    sense: { sound: 1.4, soundOnly: true }, radius: 0.45, height: 1.95, group: [1, 1], leash: 40, turn: 3, backward: true, pool: 3,
    desc: '등을 앞으로 하고 다가와 몸을 비틀며 친다.',
    attacks: [
      { id: 'twist', windup: 0.6, active: 0.16, recovery: 0.7, dmg: 20, poiseDmg: 18, armor: 14, range: 2.0, arc: 160, unparryable: false, tells: flash, move: { dist: 0.4, t: 0.16 }, tags: ['claw'], pose: 'sweep', weight: 1 },
    ],
  },
};

export const ENEMY_IDS = Object.keys(ENEMIES);

/**
 * 다른 팀이 쓰는 별칭 → 실제 종류 id. bosses(jjukjeongi/jjuk), abyss(husk = 껍데기 병사), 이야기·아이템(worm 등).
 * spawn(kind)는 이 표를 먼저 거친다.
 */
export const KIND_ALIAS = {
  jjukjeongi: 'chaff', jjuk: 'chaff', jjukjeong: 'chaff',
  husk: 'shell', shellSoldier: 'shell', soldier: 'shell',
  deoligeun: 'unripe', unripeOne: 'unripe',
  saltCrab: 'crab', gedakji: 'crab',
  rotDeer: 'deer', rustMole: 'mole',
  blindPilgrim: 'pilgrim', ashWolf: 'wolf', hound: 'wolf',
  seed: 'seedbug', seedBug: 'seedbug', worm: 'seedbug',
  geodumi: 'reaper', collector: 'reaper',
  rankHunter: 'hunter',
};
export function resolveKind(kind) {
  if (!kind) return null;
  if (ENEMIES[kind]) return kind;
  const a = KIND_ALIAS[kind];
  return a && ENEMIES[a] ? a : null;
}

// index attacks by id and fill derived fields
function fillAttack(a) {
  a.tells = a.tells || {};
  a.move = a.move || { dist: 0, t: 0.1 };
  a.tags = a.tags || [];
  a.reach = a.reach ?? (a.range + (a.move.dist || 0) * 0.7);
  a.minRange = a.minRange ?? 0;
  a.cooldown = a.cooldown ?? 0;
  a.weight = a.weight ?? 1;
  return a;
}
for (const def of Object.values(ENEMIES)) {
  def.attackById = {};
  for (const a of def.attacks) def.attackById[fillAttack(a).id] = a;
}

// ---------------------------------------------------------------- 원거리 공격 · 숨은 우두머리(자유 탐험 전용)
/**
 * 원거리 공격. def.attacks에는 넣지 않는다: 이야기 모드의 공격 선택(pickAttack)이 달라지면 안 된다. enemies._tryShot만 읽는다.
 * proj: {speed(m/s), look, warn(쏘기 0.4초 전의 소리 이름. 섬광 소리와 달라야 한다), r(반지름), life(초), lead(플레이어 움직임을 얼마나 앞서 겨누는가), arc(중력 m/s², 있으면 포물선)}
 * 규칙: 튕겨낼 수 있다 · 무리에 쏘는 이는 하나 · 공격권을 쓴다 · 플레이어가 몰린 동안에는 쏘지 않는다 · 쏘기 0.4초 전에 소리가 난다.
 */
export const RANGED = {
  hunter: fillAttack({ id: 'h_throw', windup: 0.7, active: 0.1, recovery: 0.6, dmg: 16, poiseDmg: 10, armor: 0, range: 16, arc: 30, unparryable: false, tells: flash, tags: ['ranged'], pose: 'throw', minRange: 6, reach: 16, cooldown: 5.5, proj: { speed: 14, look: 'iron', warn: 'swap', r: 0.2, life: 1.6, lead: 0.75 } }),
  crab: fillAttack({ id: 'spit', windup: 0.8, active: 0.12, recovery: 0.7, dmg: 11, poiseDmg: 8, armor: 0, range: 11, arc: 30, unparryable: false, tells: flash, tags: ['ranged'], pose: 'spit', minRange: 5, reach: 11, cooldown: 6.5, proj: { speed: 9, look: 'brine', warn: 'wetDrag', r: 0.26, life: 2, lead: 0.6, arc: 14 } }),
};
/** 되돌려 보낸 투사체: 원래 피해의 1.5배, 강인도 피해 34 */
export const REFLECT = { dmgMul: 1.5, poiseDmg: 34 };

/**
 * 숨은 우두머리의 고유 공격. enemies.spawn(kind, x, z, {signature: 탐험 장소 id})로 고른다. 모르는 id나 종류가 다르면 무시한다(지금까지와 같다).
 * 개체마다 공격 목록을 따로 든다(e.attacks·e.attackById). 체력이 절반이 되면 한 번 포효하고 list2로 바뀐다:
 * 고유 공격의 가중치 두 배, 재사용 간격 0.8배, 그리고 phase2의 이어지는 동작이 붙는다.
 * live: 이동이 짧아도 접촉 시각을 매 프레임 다시 잰다. missNext: 빗나갔을 때 이어지는 공격.
 */
export const SIG_PHASE = { at: 0.5, roar: 1.0, cdMul: 0.8, weightMul: 2 };
export const SIGNATURES = {
  boss01: {
    kind: 'shell', main: 'sig_adv1', // 밀고 들어오는 삼연격
    attacks: [
      { id: 'sig_adv1', windup: 0.7, active: 0.18, recovery: 0.2, dmg: 17, poiseDmg: 14, armor: 24, range: 2.2, arc: 140, unparryable: false, tells: flash, move: { dist: 1.7, t: 0.18 }, live: true, tags: ['weapon', 'sig'], pose: 'sweep', next: 'sig_adv2', reach: 4.6, weight: 3.4, cooldown: 7 },
      { id: 'sig_adv2', windup: 0.5, active: 0.18, recovery: 0.25, dmg: 17, poiseDmg: 14, armor: 24, range: 2.2, arc: 140, unparryable: false, tells: flash, move: { dist: 1.7, t: 0.18 }, live: true, tags: ['weapon', 'sig'], pose: 'sweep', mirror: true, next: 'sig_adv3', reach: 5, followOnly: true },
      { id: 'sig_adv3', windup: 0.8, active: 0.18, recovery: 1.1, dmg: 26, poiseDmg: 30, armor: 30, range: 2.3, arc: 60, unparryable: false, tells: flash, move: { dist: 2.0, t: 0.18 }, live: true, tags: ['weapon', 'sig'], pose: 'overhead', reach: 5, followOnly: true, knockdown: true },
      { id: 'sig_adv4', windup: 0.6, active: 0.18, recovery: 1.0, dmg: 18, poiseDmg: 15, armor: 24, range: 2.5, arc: 300, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.18 }, tags: ['weapon', 'sig'], pose: 'sweep', reach: 5, followOnly: true },
    ],
    phase2: { sig_adv3: { recovery: 0.3, next: 'sig_adv4' } },
  },
  boss02: {
    kind: 'crab', main: 'sig_rush', // 옆으로 8 m 돌진. 벽에 부딪히면 뒤집힌다
    attacks: [
      { id: 'sig_rush', windup: 0.9, active: 1.0, recovery: 0.9, dmg: 22, poiseDmg: 26, armor: 60, range: 1.4, arc: 160, unparryable: false, tells: flash, move: { dist: 8, t: 1.0 }, crash: true, tags: ['charge', 'sig'], pose: 'rush', minRange: 2.6, reach: 9, weight: 5, cooldown: 7, knockdown: true },
      { id: 'sig_rush2', windup: 0.75, active: 1.0, recovery: 1.1, dmg: 22, poiseDmg: 26, armor: 60, range: 1.4, arc: 160, unparryable: false, tells: flash, move: { dist: 8, t: 1.0 }, crash: true, tags: ['charge', 'sig'], pose: 'rush', reach: 12, followOnly: true, knockdown: true },
    ],
    phase2: { sig_rush: { recovery: 0.35, next: 'sig_rush2' } },
  },
  boss03: {
    kind: 'hunter', main: 'sig_chain', // 느린 사슬: 맞으면 끌려간다
    attacks: [
      { id: 'sig_chain', windup: 1.0, active: 0.6, recovery: 0.35, dmg: 14, poiseDmg: 14, armor: 14, range: 8, arc: 30, unparryable: false, tells: flash, tags: ['ranged', 'sig'], pose: 'throw', minRange: 2.6, reach: 8, weight: 3.4, cooldown: 8, next: 'h_light1', needHit: true, proj: { speed: 15, look: 'chain', warn: 'swap', r: 0.3, life: 0.58, lead: 0.5 }, pull: { to: 2.0, t: 0.45 } },
      { id: 'sig_chain2', windup: 0.7, active: 0.6, recovery: 0.5, dmg: 14, poiseDmg: 14, armor: 14, range: 8, arc: 30, unparryable: false, tells: flash, tags: ['ranged', 'sig'], pose: 'throw', reach: 9, followOnly: true, next: 'h_light1', needHit: true, proj: { speed: 15, look: 'chain', warn: 'swap', r: 0.3, life: 0.58, lead: 0.5 }, pull: { to: 2.0, t: 0.45 } },
    ],
    phase2: { sig_chain: { missNext: 'sig_chain2' } },
  },
  boss04: {
    kind: 'deer', main: 'sig_stomp', // 붉은 발구름 고리 5 m
    attacks: [
      { id: 'sig_stomp', windup: 1.0, active: 0.15, recovery: 0.95, dmg: 24, poiseDmg: 34, armor: 40, range: 5, aoeR: 5, arc: 360, unparryable: true, tells: red, tags: ['ring', 'sig'], pose: 'stomp', reach: 5.4, weight: 3, cooldown: 7, knockdown: true },
      { id: 'sig_stomp2', windup: 1.0, active: 0.15, recovery: 1.1, dmg: 24, poiseDmg: 34, armor: 40, range: 5, aoeR: 5, arc: 360, unparryable: true, tells: red, tags: ['ring', 'sig'], pose: 'stomp', reach: 9, followOnly: true, knockdown: true },
    ],
    phase2: { sig_stomp: { recovery: 0.3, next: 'sig_stomp2' } },
  },
  boss05: {
    kind: 'wolf', main: 'sig_howl', // 울부짖고 두 번 뛰어든다
    attacks: [
      { id: 'sig_howl', windup: 1.1, active: 0.32, recovery: 0.25, dmg: 18, poiseDmg: 16, armor: 20, range: 1.5, arc: 90, unparryable: false, tells: flash, move: { dist: 4.6, t: 0.32 }, tags: ['leap', 'sig'], pose: 'howl', howl: 'wolfHowl', minRange: 1.5, reach: 7, weight: 3, cooldown: 8, next: 'sig_leap2' },
      { id: 'sig_leap2', windup: 0.6, active: 0.32, recovery: 0.8, dmg: 18, poiseDmg: 16, armor: 10, range: 1.5, arc: 90, unparryable: false, tells: flash, move: { dist: 4.6, t: 0.32 }, tags: ['leap', 'sig'], pose: 'pounce', reach: 8, followOnly: true },
      { id: 'sig_leap3', windup: 0.75, active: 0.32, recovery: 1.0, dmg: 20, poiseDmg: 20, armor: 10, range: 1.6, arc: 90, unparryable: false, tells: flash, move: { dist: 4.6, t: 0.32 }, tags: ['leap', 'sig'], pose: 'pounce', reach: 8, followOnly: true, knockdown: true },
    ],
    phase2: { sig_leap2: { recovery: 0.3, next: 'sig_leap3' } },
  },
  boss06: {
    kind: 'reaper', main: 'sig_pull', // 등불로 끌어당기고 벤다
    attacks: [
      { id: 'sig_pull', windup: 1.0, active: 0.25, recovery: 0.3, dmg: 6, poiseDmg: 14, armor: 60, range: 9, arc: 360, unparryable: true, tells: red, tags: ['draw', 'sig'], pose: 'lantern', drawR: 9, pull: { to: 3.0, t: 0.5 }, minRange: 3.2, reach: 9, weight: 3, cooldown: 9, next: 'sig_sweep', needHit: true },
      { id: 'sig_sweep', windup: 0.75, active: 0.16, recovery: 0.9, dmg: 34, poiseDmg: 26, armor: 40, range: 3.3, arc: 170, unparryable: false, tells: flash, move: { dist: 0.6, t: 0.16 }, tags: ['weapon', 'sig'], pose: 'sweep', followOnly: true, reach: 5 },
    ],
    phase2: { sig_sweep: { recovery: 0.3, next: 'scythe2' } },
  },
};
for (const S of Object.values(SIGNATURES)) {
  const base = ENEMIES[S.kind].attacks;
  S.attacks.forEach(fillAttack);
  S.list = base.concat(S.attacks);
  S.list2 = base.concat(S.attacks.map((a) => ({ ...a, ...(S.phase2[a.id] || null), weight: a.weight * SIG_PHASE.weightMul })));
  S.byId = {}; for (const a of S.list) S.byId[a.id] = a;
  S.byId2 = {}; for (const a of S.list2) S.byId2[a.id] = a;
}

/** 껍데기 병사 이름표(먼저 떨어진 낙과들). 마지막 줄은 사냥꾼의 단맛패 표식. */
export const TAG_NAMES = ['박정우', '이수진', '김도현', '최민서', '정하늘', '윤재석', '한소율', '오세진', '서경아', '남궁혁', '임다래', '조현우'];
export const HUNTER_TAG = '단맛패';

/** 마름 첫 조우 알림(§5.4 문체). 쭉정이는 첫 전투 연출이 직접 알린다. */
export const FIRST_SIGHT = (def) => [`[안내] 위협 개체: ${def.name}. 등급: ${def.grade}.`];
export const ELITE_NIGHT_LINES = ['[안내] 야간 회수 개체가 활동을 개시합니다.', '[안내] 당도가 높은 개체부터 회수합니다. 협조에 감사드립니다.'];
export const BLOOD_MOON_LINES = ['[안내] 핏빛 달. 회수 인원을 두 배로 증원합니다.'];
export const UI_TEXT = {
  grab: '붙잡혔다 — E 또는 공격을 연타해 뿌리친다',
  grabHint: '뿌리치기',
  burn: '시체를 태운다',
  burnNeed: '불씨가 필요하다',
  blind: '',
};

// ---------------------------------------------------------------- 스폰 구역 (§14.2)
// table: [kind, 낮 가중치, 밤 가중치]. ring: 깊은목 테두리 고리. elite: 밤 전용 거둠이. bloodOnly: 핏빛 달 밤에만 추가.
// open: 자유 탐험에서 table 대신 쓰는 표(없으면 table 그대로). openOnly: 자유 탐험에서만 나오는 구역.
// 이야기 모드의 지점(위치·구역·표)은 저장 파일과 화별 균형이 기대므로 table을 고치지 않는다(tools/enemies.check.mjs가 해시로 지킨다).
// 새 구역은 반드시 맨 뒤에 붙인다: 앞에 끼우면 20 m 이격 검사 때문에 뒤 구역의 지점이 밀린다.
export const SPAWN_ZONES = [
  // 0 낙과 들판 — 착지점 주변은 첫 전투 연출이 직접 스폰한다
  // open의 밤 가중치: 밤에는 쭉정이 무리가 하나씩 커지므로(groupSize) 가중치를 낮춰야 비율이 낮과 같이 65%에 머문다
  { id: 'f0a', region: 0, x: -370, z: 410, r: 55, n: 3, table: [['chaff', 3, 4], ['unripe', 1, 1.5]],
    open: [['chaff', 2, 2], ['unripe', 1.5, 2]] },
  { id: 'f0b', region: 0, x: -440, z: 530, r: 70, n: 4, table: [['chaff', 3, 4], ['shell', 1, 0.8], ['unripe', 1, 1.5]],
    open: [['chaff', 1.1, 1.1], ['shell', 1.6, 2.6], ['unripe', 1.5, 1.2]] },
  { id: 'f0c', region: 0, x: -630, z: 420, r: 80, n: 4, table: [['chaff', 2, 3], ['shell', 2, 1.5]],
    open: [['chaff', 1, 1], ['shell', 2, 3], ['unripe', 1, 0.8]] },
  { id: 'f0d', region: 0, x: -470, z: 770, r: 70, n: 3, table: [['unripe', 2, 2.5], ['chaff', 2, 3]],
    open: [['unripe', 2.4, 2.4], ['chaff', 1.6, 1.7]] },
  { id: 'f0e', region: 0, x: -745, z: 395, r: 45, n: 2, table: [['shell', 2, 1.5], ['chaff', 1, 2]],
    open: [['shell', 2, 2.4], ['chaff', 1, 1]] },
  { id: 'f0f', region: 0, x: -250, z: 530, r: 80, n: 3, table: [['chaff', 2, 3], ['unripe', 1, 1.5]],
    open: [['chaff', 1.5, 1.7], ['unripe', 1.2, 1.7]] },
  { id: 'f0g', region: 0, x: -520, z: 330, r: 70, n: 3, table: [['chaff', 2, 3], ['shell', 1, 0.8]],
    open: [['chaff', 1.2, 1.1], ['shell', 1.4, 2.4], ['unripe', 1, 0.8]] },
  // 1 소금무덤 해안
  { id: 'c1a', region: 1, x: 500, z: 540, r: 70, n: 4, table: [['crab', 3, 2.5], ['unripe', 1, 1.5], ['chaff', 0.6, 1.2]] },
  { id: 'c1b', region: 1, x: 660, z: 330, r: 60, n: 3, table: [['crab', 2, 2], ['shell', 1, 0.8]] },
  { id: 'c1c', region: 1, x: 470, z: 300, r: 60, n: 3, table: [['crab', 2, 2], ['chaff', 1, 1.6]] },
  { id: 'c1d', region: 1, x: 560, z: 430, r: 70, n: 3, table: [['shell', 2, 1.6], ['hunter', 0.5, 0.4], ['chaff', 1, 1.6]] },
  { id: 'c1e', region: 1, x: 350, z: 760, r: 60, n: 2, table: [['unripe', 1, 1.5], ['crab', 1, 1]] },
  // 2 쇠울음골
  { id: 'k2a', region: 2, x: 630, z: -310, r: 70, n: 4, table: [['mole', 2, 2], ['shell', 1, 0.8], ['chaff', 1, 1.6]],
    open: [['mole', 3, 3], ['shell', 1.5, 1.2], ['chaff', 0.4, 0.6]] },
  { id: 'k2b', region: 2, x: 690, z: -175, r: 45, n: 3, table: [['mole', 2, 2], ['hunter', 0.6, 0.5]] },
  { id: 'k2c', region: 2, x: 705, z: -315, r: 45, n: 2, table: [['shell', 2, 1.6], ['mole', 1, 1]] },
  { id: 'k2d', region: 2, x: 450, z: -350, r: 70, n: 3, table: [['chaff', 2, 3], ['mole', 1, 1], ['hunter', 0.4, 0.3]],
    open: [['chaff', 1, 1.5], ['mole', 1, 1], ['hunter', 0.6, 0.5], ['shell', 1, 0.8]] },
  // 3 젖은 성소 숲
  { id: 's3a', region: 3, x: -470, z: -305, r: 55, n: 3, table: [['pilgrim', 2, 2.5], ['chaff', 1, 1.6]],
    open: [['pilgrim', 2, 2.5], ['backwalker', 1, 1.2]] },
  { id: 's3b', region: 3, x: -630, z: -330, r: 80, n: 4, table: [['deer', 2, 2], ['pilgrim', 1, 1.4], ['shell', 1, 0.8]] },
  { id: 's3c', region: 3, x: -700, z: -190, r: 70, n: 3, table: [['deer', 1, 1], ['chaff', 2, 3]],
    open: [['deer', 1, 1], ['backwalker', 1.5, 1.8], ['chaff', 0.7, 1]] },
  { id: 's3d', region: 3, x: -610, z: -440, r: 60, n: 3, table: [['pilgrim', 2, 2.5], ['deer', 1, 1]],
    open: [['pilgrim', 2, 2.5], ['deer', 1, 1], ['backwalker', 1, 1.2]] },
  // 4 재눈 고원
  // 넷째 칸 'skirmish': 거리를 두고 틈만 노리는 견제 역할로 나온다(무리에 다른 박자를 섞는다)
  { id: 'g4a', region: 4, x: -60, z: -500, r: 60, n: 2, table: [['wolf', 2, 2.5], ['shell', 1, 0.8], ['hunter', 0.7, 0.5, 'skirmish']] },
  { id: 'g4b', region: 4, x: 70, z: -700, r: 80, n: 3, table: [['wolf', 2, 2.2], ['deer', 1, 0.8], ['chaff', 1, 1.6]] },
  { id: 'g4c', region: 4, x: -210, z: -760, r: 70, n: 2, table: [['wolf', 1.5, 1.6], ['pilgrim', 1, 1.4], ['chaff', 1, 1.6]] },
  { id: 'g4d', region: 4, x: 130, z: -560, r: 60, n: 2, table: [['shell', 1.5, 1.2], ['deer', 1, 0.8], ['hunter', 0.8, 0.6, 'skirmish'], ['wolf', 0.6, 1]] },
  // 5 깊은목 테두리
  { id: 'd5a', region: 5, x: 0, z: 0, ring: [150, 215], n: 6, table: [['shell', 2, 1.6], ['chaff', 1.5, 2.4], ['pilgrim', 1.2, 1.6], ['hunter', 1, 0.8, 'skirmish'], ['wolf', 1, 1.4], ['deer', 0.8, 0.6]],
    open: [['shell', 2, 1.6], ['chaff', 0.5, 0.8], ['pilgrim', 1.2, 1.6], ['hunter', 1, 0.8, 'skirmish'], ['wolf', 1, 1.4], ['deer', 0.8, 0.6], ['backwalker', 1.2, 1.4]] },
  // 밤 엘리트: 지역마다 거둠이 1, 핏빛 달 밤에 1 추가
  { id: 'e0', region: 0, x: -430, z: 470, r: 90, n: 1, elite: true, table: [['reaper', 1, 1]] },
  { id: 'e1', region: 1, x: 600, z: 590, r: 90, n: 1, elite: true, table: [['reaper', 1, 1]] },
  { id: 'e2', region: 2, x: 600, z: -290, r: 80, n: 1, elite: true, table: [['reaper', 1, 1]] },
  { id: 'e3', region: 3, x: -580, z: -320, r: 80, n: 1, elite: true, table: [['reaper', 1, 1]] },
  { id: 'e4', region: 4, x: 0, z: -650, r: 80, n: 1, elite: true, table: [['reaper', 1, 1]] },
  { id: 'e0b', region: 0, x: -620, z: 520, r: 90, n: 1, elite: true, bloodOnly: true, table: [['reaper', 1, 1]] },
  { id: 'e1b', region: 1, x: 720, z: 330, r: 70, n: 1, elite: true, bloodOnly: true, table: [['reaper', 1, 1]] },
  { id: 'e2b', region: 2, x: 520, z: -380, r: 70, n: 1, elite: true, bloodOnly: true, table: [['reaper', 1, 1]] },
  { id: 'e3b', region: 3, x: -680, z: -420, r: 70, n: 1, elite: true, bloodOnly: true, table: [['reaper', 1, 1]] },
  { id: 'e4b', region: 4, x: -120, z: -560, r: 70, n: 1, elite: true, bloodOnly: true, table: [['reaper', 1, 1]] },
  // 깊은목 테두리의 밤 거둠이(자유 탐험 전용). 맨 뒤에 있어야 한다.
  { id: 'e5', region: 5, x: 0, z: 0, ring: [150, 215], n: 1, elite: true, openOnly: true, table: [['reaper', 1, 1]] },
];

/** 스폰 금지 원판: 보스 아레나, 목구멍, 마을(villages 시스템이 없을 때의 대체값) */
export const SPAWN_EXCLUDE = [
  { x: -300, z: 330, r: 60 },   // 착지점·선별장(B1 아레나 r=28)
  { x: 430, z: 660, r: 60 },    // 늘봄 좌초 아레나 r=45
  { x: 800, z: -420, r: 40 },   // 무쇠마름 메사
  { x: 520, z: -220, r: 100 },  // 쇠울음 광산촌(B4 광장 포함)
  { x: -760, z: -460, r: 45 },  // 잠긴 어머니 수몰 성소
  { x: 0, z: 0, r: 70 },        // 목구멍
  { x: 0, z: 200, r: 35 },      // 끝불 오두막
];
export const VILLAGE_FALLBACK = [
  { x: -560, z: 600, r: 115 }, { x: 640, z: 700, r: 95 }, { x: 520, z: -220, r: 95 }, { x: -520, z: -200, r: 95 }, { x: -120, z: -640, r: 85 },
];
/** 불씨터 좌표(§14.3). restSites 시스템이 있으면 그쪽 sites를 우선한다. */
export const REST_FALLBACK = [
  [-280, 345], [-300, 300], [-540, 580], [815, 755], [640, 700], [470, 640], [530, -215], [740, -360], [-520, -200], [-420, -260], [-120, -640], [0, 200],
];

// ---------------------------------------------------------------- 순수 로직 (Node 검사 대상)

export function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

/** 작황 시계 체력 배율: 칸당 +2%, 상한 +20% (§16.1) */
export function clockHpMul(clock) { return 1 + Math.min(0.2, 0.02 * Math.max(0, clock || 0)); }

/** 지역·시계 스케일 수치 */
/** 다음 회차 배율: 회차마다 적의 체력·피해·붕괴가 ×1.4 (스폰 때 한 번 정해진다) */
export const CYCLE_MUL = 1.4;
export function cycleMul(cycle) { const c = Math.max(0, Math.min(20, cycle | 0)); return c > 0 ? Math.pow(CYCLE_MUL, c) : 1; }

/** 지역·시계 스케일 수치. extraMul: 레벨 배율(정예 등, 진액에도 곱한다). cycMul: 회차 배율(체력·피해·붕괴에만 곱한다). open: 자유 탐험의 경험치 보정을 쓴다. */
export function scaleStats(def, region = 0, clock = 0, extraMul = 1, cycMul = 1, open = false) {
  const ri = Math.max(0, Math.min(REGION_MUL.length - 1, region | 0));
  const rm = REGION_MUL[ri] * extraMul;
  return {
    hpMax: Math.round(def.hp * rm * clockHpMul(clock) * cycMul),
    dmgMul: rm * cycMul * (open ? OPEN_DMG_REGION_MUL[ri] : 1),
    poiseMax: Math.round(def.poiseMax * (1 + (rm - 1) * 0.5) * cycMul),
    essence: Math.max(1, Math.round(def.essence * rm * (open ? OPEN_ESSENCE_REGION_MUL : ESSENCE_REGION_MUL)[ri])),
    regionMul: rm,
    cycleMul: cycMul,
  };
}

/**
 * 감지 판정 (§12.1). ctx: {dist, angleDeg(적 정면 기준 대상 방위), los, lantern, night, noise, sugar, smellMul}
 * 반환: {seen, heard, smelled, felt, any}
 */
export function senseCheck(def, ctx) {
  const s = def.sense || {};
  const out = { seen: false, heard: false, smelled: false, felt: false, any: false };
  const d = ctx.dist;
  if (!s.soundOnly) {
    if (s.sight) {
      let range = s.sight;
      if (!s.ignoreLight) { if (ctx.lantern) range *= SENSE.lanternMul; else if (ctx.night) range *= SENSE.darkMul; }
      const cone = s.cone ?? SENSE.coneDeg;
      if (d <= range && Math.abs(ctx.angleDeg) <= cone / 2 && ctx.los !== false) out.seen = true;
    }
    if (d <= SENSE.touchRange) out.seen = true;
  }
  if (s.sound && ctx.noise > 0 && d <= ctx.noise * s.sound) out.heard = true;
  if (s.vibration && ctx.noise >= SENSE.vibrationNoise && d <= s.vibration) out.felt = true;
  if (s.smell) {
    const sugar = ctx.sugar || 0;
    let r = sugar * SENSE.smellPerSugar * (sugar >= SENSE.smellHighSugar ? SENSE.smellHighMul : 1);
    r = Math.max(r, s.smellMin || 0) * (ctx.smellMul ?? 1);
    if (d <= r) out.smelled = true;
  }
  out.any = out.seen || out.heard || out.smelled || out.felt;
  return out;
}

/**
 * 공격 선택. st: {dist, behind(대상이 등 뒤), cooldowns:{id:t}, role} rng: () => [0,1)
 * followOnly 공격(연타 뒷단)은 고르지 않는다. 'behind' 태그는 뒤에 있을 때만, 'front' 태그는 앞에 있을 때만.
 */
export function pickAttack(def, st, rng = Math.random) {
  const pool = [];
  let anyBehind = false;
  for (const a of def.attacks) {
    if (a.followOnly || a.weight <= 0) continue;
    if ((st.cooldowns?.[a.id] || 0) > 0) continue;
    if (st.dist < a.minRange || st.dist > a.reach) continue;
    const bt = a.tags.includes('behind');
    if (bt && !st.behind) continue;
    if (a.tags.includes('front') && st.behind) continue;
    if (bt) anyBehind = true;
    pool.push(a);
  }
  let total = 0, n = 0;
  for (const a of pool) if (!anyBehind || a.tags.includes('behind')) { total += a.weight; n++; }
  if (!n) return null;
  let r = rng() * total, last = null;
  for (const a of pool) {
    if (anyBehind && !a.tags.includes('behind')) continue;
    last = a; r -= a.weight; if (r <= 0) return a;
  }
  return last;
}

/** 공격권 토큰 (§12.1): 동시에 공격 상태에 들어가는 적은 최대 max체. 보스는 토큰과 무관. */
export class AttackTokens {
  constructor(max = AI.tokens) { this.max = max; this.holders = new Set(); }
  request(e) { if (e.isBoss) return true; if (this.holders.has(e)) return true; if (this.holders.size >= this.max) return false; this.holders.add(e); return true; }
  release(e) { this.holders.delete(e); }
  has(e) { return this.holders.has(e); }
  clear() { this.holders.clear(); }
  get count() { return this.holders.size; }
}

/** 붕괴 게이지 감소(2초 무피격 뒤 초당 8) */
export function decayPoise(poise, sinceHit, dt) {
  if (sinceHit < AI.poiseDecayDelay) return poise;
  return Math.max(0, poise - AI.poiseDecay * dt);
}

/** 밤: 19:00 ~ 04:36 (§3.3) */
export function isNightHour(h) { return h >= 19 || h < 4.6; }
/** 같은 밤을 하나의 번호로(자정을 넘어도 같은 밤) */
export function nightIndex(day, h) { return h >= 19 ? day : day - 1; }
/** 핏빛 달(대체 계산): 3일에 1번, 작황 시계 6 이상이면 2일에 1번 */
export function isBloodMoonNight(nightIdx, clock) { const every = (clock || 0) >= 6 ? 2 : 3; return nightIdx > 0 && nightIdx % every === 0; }

/** 구역 표에서 kind 고르기 */
export function pickKind(table, night, rng) {
  let total = 0;
  for (const t of table) total += night ? t[2] : t[1];
  let r = rng() * total;
  for (const t of table) { r -= night ? t[2] : t[1]; if (r <= 0) return t[0]; }
  return table[table.length - 1][0];
}
/** 구역 표가 그 종류에 붙인 역할('skirmish' 등). 없으면 null. */
export function tableRole(table, kind) {
  for (const t of table) if (t[0] === kind) return t[3] || null;
  return null;
}

/** 무리 크기 */
export function groupSize(def, night, rng) {
  const [a, b] = def.group || [1, 1];
  let n = a + Math.floor(rng() * (b - a + 1));
  if (night && def.swarm) n = Math.min(b + 1, n + 1);
  return n;
}
/** 자유 탐험: 쇠울음골(지역 2)부터 쭉정이 무리는 넷까지. 뒤쪽 지역에서 같은 적이 화면을 채우지 않게 한다. */
export const OPEN_CHAFF_CAP = { region: 2, n: 4 };
export function openGroupCap(kind, region, n) { return kind === 'chaff' && region >= OPEN_CHAFF_CAP.region ? Math.min(n, OPEN_CHAFF_CAP.n) : n; }
/** 이 구역·지점이 지금 모드에서 쓰는 표 */
export function zoneTable(z, open) { return open && z.open ? z.open : z.table; }
/** 자유 탐험에서 한 화면에 함께 보이는 적의 종류 수 상한(종류마다 드로콜 5 안팎) */
export const OPEN_MAX_KINDS = 5;

/**
 * 스폰 지점 생성. env: {height(x,z), slopeY(x,z), regionAt(x,z), isBlocked(x,z,pad)?, rests:[[x,z]], exclude:[{x,z,r}]}
 * 결정적(구역 id 시드). 반환: [{id, zone, region, x, z, elite, bloodOnly, table, open, openOnly}]
 * 지점은 한 번만 만들고 모드는 나중에 바뀔 수 있으므로, open·openOnly는 표시만 하고 쓸지 말지는 _manageSites·_realize가 정한다.
 */
export function buildSpawnSites(zones, env) {
  const sites = [];
  const restR = AI.restClear + 6;
  for (const zn of zones) {
    const rng = mulberry(hashStr('site:' + zn.id));
    let made = 0;
    for (let k = 0; k < zn.n; k++) {
      for (let tries = 0; tries < 40; tries++) {
        let x, z;
        const a = rng() * Math.PI * 2;
        if (zn.ring) { const r = zn.ring[0] + rng() * (zn.ring[1] - zn.ring[0]); x = zn.x + Math.cos(a) * r; z = zn.z + Math.sin(a) * r; }
        else { const r = Math.sqrt(rng()) * zn.r; x = zn.x + Math.cos(a) * r; z = zn.z + Math.sin(a) * r; }
        if (!siteOk(x, z, zn, env, sites, restR)) continue;
        sites.push({ id: `${zn.id}.${k}`, zone: zn.id, region: zn.region, x, z, elite: !!zn.elite, bloodOnly: !!zn.bloodOnly, table: zn.table, open: zn.open || null, openOnly: !!zn.openOnly });
        made++;
        break;
      }
    }
    zn.made = made;
  }
  return sites;
}

function siteOk(x, z, zn, env, sites, restR) {
  if (Math.hypot(x, z) > 1150) return false;
  const h = env.height(x, z);
  if (!(h > 1.5)) return false;
  if (env.slopeY && env.slopeY(x, z) < 0.82) return false;
  for (const e of env.exclude || []) if ((x - e.x) ** 2 + (z - e.z) ** 2 < e.r * e.r) return false;
  for (const r of env.rests || []) if ((x - r[0]) ** 2 + (z - r[1]) ** 2 < restR * restR) return false;
  if (env.isBlocked && env.isBlocked(x, z, 14)) return false;
  if (env.regionAt && zn.region !== 5 && !zn.elite && env.regionAt(x, z) !== zn.region) return false;
  for (const s of sites) if ((x - s.x) ** 2 + (z - s.z) ** 2 < 20 * 20) return false;
  return true;
}

// ================================================================ 무리 전술 · 습관 대응 · 정예 접사 (docs/FUN_AI.md)

/** 종류별 기질. morale: 사기 붕괴 확률 계수(0 = 흔들리지 않음), coward: 이 체력 비율 아래에서 한 번 물러난다,
 *  caller: 증원을 부를 수 있다, flank: 등 뒤로 돈다, skittish: 거리를 두고 틈만 노린다,
 *  tricks: 습관 대응 수단(delay 늦춘 휘두름, again 한 번 더, feint 속임 동작, red 튕겨내기 불가 변형) */
const TEMPER = {
  chaff: { morale: 0.6, coward: 0.3, caller: true, flank: true, tricks: ['again', 'delay'] },
  unripe: { tricks: ['delay'] },
  shell: { morale: 0.25, caller: true, flank: true, tricks: ['delay', 'feint', 'red'] },
  crab: { morale: 0.3, tricks: ['delay'] },
  deer: { tricks: ['delay'] },
  mole: {},
  pilgrim: { tricks: ['delay', 'feint'] },
  wolf: { morale: 1, coward: 0.3, tricks: ['again', 'delay'] },
  seedbug: { skittish: true },
  reaper: { tricks: ['delay', 'feint'] },
  hunter: { flank: true, tricks: ['delay', 'feint', 'red'] },
  backwalker: { tricks: ['delay'] },
};
for (const [id, t] of Object.entries(TEMPER)) if (ENEMIES[id]) Object.assign(ENEMIES[id], { morale: 0, coward: 0, caller: false, flank: false, skittish: false, tricks: null }, t);
/** 파고드는 거리: 제자리 공격(minRange 0)이 닿는 거리의 90%. 정면 역할은 공격할 차례에 이 거리까지 좁힌다. */
for (const def of Object.values(ENEMIES)) {
  let r = 0;
  for (const x of def.attacks) if (!x.followOnly && x.weight > 0 && !x.minRange && !x.tags.includes('behind')) r = Math.max(r, x.reach);
  def.pressR = r > 0 ? +(r * 0.9).toFixed(2) : AI.strafeMin;
}

export const TACTICS = {
  roleEvery: 0.5,        // 역할 재배정 주기(초)
  flankMax: 2,           // 동시에 등 뒤로 도는 수
  flankPatience: 4.5,    // 빈틈이 없어도 이만큼 기다리면 측면이 들어온다
  skirmishPatience: 6.5,
  contactGap: 0.45,      // 두 공격의 예상 접촉 시각 최소 간격(초). 겹치면 뒤 공격의 예비동작을 늘린다
  callDelayMin: 6, callDelayMax: 11, callTime: 1.8, callGroup: 3,
  punishCd: 4,           // 병·헛친 강공격 응징 간격
  punishRange: 8,
  punishChance: [0.2, 0.5], // 응징 돌진 확률(난이도 0 → 1)
  trickCd: 5, trickGlobalCd: 2,
  trickEvery: [28, 18],  // 한 가지 방어만 쓰는 플레이어에게 변형이 나오는 간격(초, 난이도 0 → 1)
  trickFirst: 0.6,       // 습관을 알아챈 직후 첫 변형은 간격의 이만큼이 이미 찬 것으로 본다
  trickCueTimes: 3,      // 변형마다 처음 이 횟수만큼은 머리 위 표식과 한 줄 안내를 붙인다
  waverTime: [1.8, 2.8], // 사기가 꺾여 주춤하는 시간(초)
  waverPoise: 0.5,       // 주춤하는 적의 붕괴 게이지를 최대치의 이만큼까지 채운다(쉽게 무너진다)
  habitHalfLife: 14,     // 방어 습관 기억 반감기(초)
  habitMin: 3,           // 이만큼 쌓여야 습관으로 본다
  fightReset: 8,         // 교전이 이만큼 끊기면 습관·호출을 지운다
  moraleRange: 14,
  feintAt: 0.55,         // 예비동작의 이 지점에서 속임 동작을 푼다
  feintWait: 0.22,
};

/** 정예 접사. color는 머리 위 표식 색(§3.1의 주황·청백·보라·붉은 결·흰 섬광과 겹치지 않는 탁한 색). */
export const AFFIXES = {
  swift: { id: 'swift', name: '신속', color: '#6fb7a8', desc: '발과 공격 간격이 빠르다.', moveMul: 1.3, cdMul: 0.7 },
  sturdy: { id: 'sturdy', name: '강인', color: '#8f8a80', desc: '쉽게 무너지지 않는다. 약공격에는 움찔하지 않는다.', poiseMul: 1.5 },
  leech: { id: 'leech', name: '흡혈', color: '#7a3f73', desc: '공격을 맞히면 체력을 되찾는다.', healFrac: 0.12 },
  volatile: { id: 'volatile', name: '폭발', color: '#b8a13a', desc: '쓰러진 뒤 붉게 부풀다가 터진다.', fuse: 1.2, radius: 3.2, dmgMul: 1.2 },
  split: { id: 'split', name: '분열', color: '#7f9a4a', desc: '쓰러지면 작은 둘로 갈라진다.', n: 2, scale: 0.62, levelMul: 0.5 },
  shield: { id: 'shield', name: '보호막', color: '#9fb6c9', desc: '강공격이나 튕겨내기, 반격으로 깨기 전에는 피해가 거의 들어가지 않는다.', absorb: 0.85 },
  command: { id: 'command', name: '지휘', color: '#d8cfa8', desc: '살아 있는 동안 주변 적을 재촉한다.', radius: 10, cdMul: 0.7, moveMul: 1.15 },
  bond: { id: 'bond', name: '결속', color: '#c98a5e', desc: '곁의 적 하나와 이어져 있다. 6 m 안에 붙어 있으면 둘 다 단단해지고 빨라진다. 떼어 놓거나 하나를 먼저 쓰러뜨린다.', radius: 6, seek: 14, absorb: 0.5, cdRate: 1.3 },
  plate: { id: 'plate', name: '철갑', color: '#7d8fa3', desc: '정면에서 치면 피해가 크게 줄어든다. 등 뒤를 치거나 튕겨낸 직후에 친다.', front: 0.3, frontCos: 0.2, openTime: 1.6 },
};
// 분열·흡혈은 싸움만 길어져서 무작위 굴림에서 뺐다(지정 스폰에서는 계속 쓸 수 있다).
AFFIXES.leech.legacy = true; AFFIXES.split.legacy = true;
export const AFFIX_IDS = Object.keys(AFFIXES);
/** 무작위로 붙는 접사 */
export const AFFIX_ROLL = AFFIX_IDS.filter((id) => !AFFIXES[id].legacy);
export const ELITE = { label: '정예', hpMul: 1.3, scale: 1.12, essencePerAffix: 0.5, minChapter: 3 };

/** 이 종류에 붙일 수 있는 접사인가 */
export function affixAllowed(def, id, have = null, solo = false) {
  if (!def || !AFFIXES[id]) return false;
  if (have && have.includes(id)) return false;
  // 결속은 짝이 있어야 한다: 혼자 다니는 종류·혼자 나온 무리에는 붙이지 않는다
  if (id === 'bond' && (solo || def.elite || def.burrows || def.id === 'seedbug' || (def.group?.[1] || 1) < 2)) return false;
  // 철갑은 이미 정면 방어가 있는 종류(방패·딱지)와 보호막에는 겹치지 않는다
  if (id === 'plate' && (def.shield || def.frontShield || def.burrows || def.id === 'seedbug')) return false;
  if (have && ((id === 'plate' && have.includes('shield')) || (id === 'shield' && have.includes('plate')))) return false;
  if (id === 'split' && (def.elite || def.burrows || def.human || def.id === 'seedbug' || (def.pool || 6) < 4)) return false;
  if (id === 'shield' && (def.shield || def.frontShield)) return false;
  if (have && ((id === 'shield' && have.includes('sturdy')) || (id === 'sturdy' && have.includes('shield')))) return false;
  if (id === 'command' && def.id === 'seedbug') return false;
  return true;
}
/** 접사 n개를 겹치지 않게 고른다 */
export function rollAffixes(def, n, rng = Math.random, solo = false) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const pool = AFFIX_ROLL.filter((id) => affixAllowed(def, id, out, solo));
    if (!pool.length) break;
    out.push(pool[Math.min(pool.length - 1, Math.floor(rng() * pool.length))]);
  }
  return out;
}
/** 스폰 무리에 정예가 낄 확률. ctx: {chapter, region, clock, night, blood, bonus(연출가 배율)} */
export function eliteChance(ctx) {
  const ch = ctx.chapter || 1;
  if (ch < ELITE.minChapter) return 0;
  const p = 0.06 + 0.02 * (ch - ELITE.minChapter) + 0.02 * (ctx.region || 0) + 0.01 * (ctx.clock || 0) + (ctx.night ? 0.05 : 0) + (ctx.blood ? 0.08 : 0);
  return Math.max(0, Math.min(0.4, p * (ctx.bonus ?? 1)));
}
/** 접사 수: 기본 1, 6화 이후 가끔 2, 핏빛 달 밤의 거둠이는 2 */
export function affixCount(ctx, rng = Math.random) {
  if (ctx.blood && ctx.defElite) return 2;
  return (ctx.chapter || 1) >= 6 && rng() < 0.35 ? 2 : 1;
}
export function eliteEssence(base, n) { return Math.round(base * (1 + ELITE.essencePerAffix * n)); }
export function eliteName(def, ids) { return `${ELITE.label} ${def.name} · ${ids.map((id) => AFFIXES[id].name).join('·')}`; }

/**
 * 역할 배정(늑대 무리는 자체 포위 로직을 쓰므로 제외). list[0..n): {alive, aggro, passive, def, dist, role, flankSide, caller, skirmish, uid}
 * front 1(락온 대상 우선, 없으면 가장 가까운 적) · flank 최대 flankMax · skirmish(겁 많은 종류·한 번 물러난 적) · caller · support(나머지)
 */
export function assignRoles(list, n, lockTarget = null) {
  let front = null, bestD = Infinity, count = 0;
  for (let i = 0; i < n; i++) {
    const e = list[i];
    if (!e.alive || !e.aggro || e.passive || e.def.pack || e.def.burrows) continue;
    count++;
    if (e.def.skittish || e.skirmish || e.caller) continue;
    const d = e.dist - (e === lockTarget ? 4 : 0) - (e.role === 'front' ? 1.5 : 0);
    if (d < bestD) { bestD = d; front = e; }
  }
  let flanks = 0;
  for (let i = 0; i < n; i++) {
    const e = list[i];
    if (!e.alive || !e.aggro || e.passive || e.def.pack || e.def.burrows) continue;
    if (e === front || count === 1) { e.role = 'front'; continue; }
    if (e.caller) { e.role = 'caller'; continue; }
    if (e.def.skittish || e.skirmish) { e.role = 'skirmish'; continue; }
    if (e.def.flank && flanks < TACTICS.flankMax) {
      if (e.role !== 'flank') e.flankSide = flanks % 2 ? 1 : -1;
      e.role = 'flank'; flanks++;
      continue;
    }
    e.role = 'support';
  }
  return front;
}

/** 방어 습관. h: {dodge, parry, block} 가중 횟수 → 'dodge' | 'parry' | null */
export function habitStyle(h) {
  const total = h.dodge + h.parry + h.block;
  if (total < TACTICS.habitMin) return null;
  if (h.dodge >= TACTICS.habitMin && h.dodge / total >= 0.6) return 'dodge';
  if (h.parry >= TACTICS.habitMin && h.parry / total >= 0.5) return 'parry';
  return null;
}
const TRICK_FAMILY = { delay: 'catch', again: 'catch', feint: 'bait', red: 'bait' };
export function trickFamily(t) { return TRICK_FAMILY[t] || null; }
/** 이 공격에 습관 대응을 붙여도 되는가(잡기·돌진·광역·등 뒤·이미 불가 공격은 건드리지 않는다) */
export function trickable(a) {
  if (!a || a.grab || a.unparryable || a.variant) return false;
  const t = a.tags;
  return !(t.includes('charge') || t.includes('aoe') || t.includes('behind') || t.includes('feint') || t.includes('blind') || t.includes('emerge')
    || t.includes('ranged') || t.includes('sig')); // 던지는 공격과 우두머리의 고유 공격은 늘 같은 박자다
}
/**
 * 습관 대응 고르기. tricks: 종류가 가진 수단, style: habitStyle 결과, diff: 0..1 난이도, locked: 이 적이 이미 쓴 계열('catch'|'bait')
 * 구르기 습관 → delay / again(구르기 잡기), 튕겨내기 습관 → feint / red. 한 적은 한 교전에서 한 계열만 쓴다.
 */
export function pickTrick(tricks, style, diff, rng, a, locked = null, force = false) {
  if (!tricks || !style || diff < 0.05 || !trickable(a)) return null;
  if (style === 'dodge' && locked !== 'bait') {
    if (!force && rng() > 0.25 + 0.35 * diff) return null;
    const canAgain = tricks.includes('again') && !a.next, canDelay = tricks.includes('delay');
    if (canAgain && canDelay) return rng() < 0.5 ? 'again' : 'delay';
    return canDelay ? 'delay' : canAgain ? 'again' : null;
  }
  if (style === 'parry' && locked !== 'catch') {
    const pRed = tricks.includes('red') && diff >= 0.2 ? 0.08 + 0.12 * diff : 0;
    const pFeint = tricks.includes('feint') ? 0.22 + 0.3 * diff : 0;
    // force: 때가 찼으니 반드시 하나를 고른다(비율은 그대로)
    const r = rng() * (force ? pRed + pFeint : 1);
    if (force && pRed + pFeint <= 0) return null;
    if (r < pRed) return 'red';
    if (r < pRed + pFeint) return 'feint';
  }
  return null;
}
/** 공격 변형(한 번 만들어 캐시). 예고 규칙을 그대로 지킨다: red = 붉은 결 + 튕겨내기 불가, feint = 섬광 없음 + 판정 없음. */
export function attackVariant(a, kind) {
  const key = '_v_' + kind;
  if (a[key]) return a[key];
  let v;
  if (kind === 'delay') v = { ...a, windup: +(a.windup * 1.5 + 0.1).toFixed(3), variant: 'delay', base: a };
  else if (kind === 'again') v = { ...a, windup: Math.max(0.45, +(a.windup * 0.85).toFixed(3)), recovery: a.recovery + 0.15, next: undefined, followOnly: true, variant: 'again', base: a };
  else if (kind === 'red') v = { ...a, windup: Math.max(0.7, +(a.windup * 1.25).toFixed(3)), unparryable: true, tells: { redGrain: true }, variant: 'red', base: a };
  else if (kind === 'feint') v = { ...a, tells: {}, dmg: 0, poiseDmg: 0, feint: true, next: undefined, variant: 'feint', base: a };
  else return a;
  Object.defineProperty(a, key, { value: v, enumerable: false });
  return v;
}
/**
 * 사기 붕괴 판정. cause: 'leader'|'elite'|'execute'. 반환 'waver' | null
 * 약한 적은 달아나지 않는다. 주춤하며 뒷걸음질하고(공격하지 않는다) 쉽게 무너진다. 쫓아가서 잡을 일이 없다.
 */
export function moraleRoll(def, cause, remaining, hpFrac, rng = Math.random) {
  const m = def.morale || 0;
  if (m <= 0) return null;
  if (def.pack && cause !== 'execute') return 'waver';
  // 달아나던 몫이 주춤으로 바뀌었다. 두 번째 굴림(기질만큼)은 나머지 가운데 일부를 더 주춤하게 한다: 쭉정이 77~85%, 껍데기 병사 38~45%, 늑대 전부.
  const base = cause === 'execute' ? 0.2 : remaining <= 2 ? 0.75 : 0.5;
  if (rng() < Math.min(0.95, base * m * 1.4 + (hpFrac < 0.5 ? 0.15 : 0))) return 'waver';
  return rng() < Math.min(1, m) ? 'waver' : null;
}
/** 예상 접촉 시각 tc가 다른 공격(others[0..n))과 gap 안에서 겹치면 뒤로 미룬 값을 돌려준다 */
export function staggerContact(tc, others, n, gap = TACTICS.contactGap) {
  for (let pass = 0; pass < 3; pass++) {
    let moved = false;
    for (let i = 0; i < n; i++) if (Math.abs(tc - others[i]) < gap - 1e-6) { tc = others[i] + gap; moved = true; }
    if (!moved) break;
  }
  return tc;
}
