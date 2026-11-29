// 특성(GDD 10.7). 자동 획득, 최대 3개 장착. 효과는 stats.derived에 합산된다.
// fx 키: nightVision, lowHpRegen, companionDefense, parryWindowAdd, lanternRadiusAdd, allStats, sugarGainMul,
//        essenceMul, detectMul, glideStaminaMul, dejaLeadAdd, restHealAdd, enemyDmgMul
// when: 자동 획득 판정 방식(stats.js가 해석). origin(출신) | flag(플래그 중 하나) | count(카운터 ≥ n) | state(상태 판정 함수 이름)

export const TRAIT_SLOTS = 3;

export const TRAITS = {
  night_eye: {
    id: 'night_eye', name: '야간 근무자의 눈', cond: '출신: 편의점 야간 근무자', text: '밤 시야 +15%',
    when: { origin: 'conv' }, fx: { nightVision: 0.15 },
  },
  sorting_survivor: {
    id: 'sorting_survivor', name: '선별 생존자', cond: '2화 통과', text: '체력 30% 미만일 때 기력 회복 +20%',
    when: { flag: ['ch2.done', 'm03.done', 'boss.scale'] }, fx: { lowHpRegen: 0.2 },
  },
  carried_back: {
    id: 'carried_back', name: '남을 업은 등', cond: '2화에 노병태를 끝까지 업음', text: '동료 근처 방어 +5',
    when: { flag: ['ch2.carried', 'byeongtae.carried', 'm02.carry'] }, fx: { companionDefense: 5 },
  },
  first_parry: {
    id: 'first_parry', name: '첫 튕겨냄', cond: '튕겨내기 50회', text: '튕겨내기 판정 +0.01초',
    when: { count: 'parry', n: 50 }, fx: { parryWindowAdd: 0.01 },
  },
  fire_keeper: {
    id: 'fire_keeper', name: '불 지킴이', cond: '화덕 의식 10회', text: '등불 반경 +1 m',
    when: { count: 'ritual', n: 10 }, fx: { lanternRadiusAdd: 1 },
  },
  nameless: {
    id: 'nameless', name: '이름 없는 자', cond: '이름 글자를 모두 태움', text: '모든 스탯 +1, 원주민 대화 일부 잠김',
    when: { state: 'allNameBurned' }, fx: { allStats: 1 },
  },
  refusing_hand: {
    id: 'refusing_hand', name: '거부하는 손', cond: '수확 실적 거부 3회', text: '당도 획득 −10%',
    when: { state: 'achieveRefused3' }, fx: { sugarGainMul: -0.10 },
  },
  tasty_smell: {
    id: 'tasty_smell', name: '맛있는 냄새', cond: '당도 50', text: '진액 +15%, 거둠이 탐지 +30%',
    when: { state: 'sugar50' }, fx: { essenceMul: 0.15, detectMul: 0.3 },
  },
  not_twice: {
    id: 'not_twice', name: '두 번 죽지 않은 날', cond: '꼬리바람 계약 7일 유지', text: '낙하 망토 기력 소모 −50%',
    when: { state: 'tailwind7' }, fx: { glideStaminaMul: -0.5 },
  },
  rewound_hand: {
    id: 'rewound_hand', name: '되감긴 손', cond: '사망 20회', text: '기시감(죽었던 공격이 다시 올 때 미리 보이는 그림자)이 0.1초 더 일찍 보인다',
    when: { state: 'deaths20' }, fx: { dejaLeadAdd: 0.1 },
  },
  fed: {
    id: 'fed', name: '밥 먹은 자', cond: '공동 식탁 5회', text: '휴식 시 체력 +10% 추가 회복',
    when: { count: 'table', n: 5 }, fx: { restHealAdd: 0.10 },
  },
  observed: {
    id: 'observed', name: '관측 대상', cond: '관측 수 10', text: '처치 진액 +10%, 적 공격력 +5%',
    when: { state: 'watch10' }, fx: { essenceMul: 0.10, enemyDmgMul: 0.05 },
  },
};
export const TRAIT_ORDER = Object.keys(TRAITS);

// ------------------------------------------------------------------ 특기(숙성 3단계마다 셋 중 하나를 고른다. docs/FUN_REWARDS.md §4)
// 이름만 봐도 무엇이 달라지는지 알 수 있게 짓는다. fx는 stats.derived에 더하는 정적 효과, 그 밖의 수치는 stats.js가 전투 이벤트로 처리한다.
// fx 키: flaskMul, parryWindowAdd, dodgeCostAdd, defense, staminaRegenAdd, oilMul, magnetAdd(전리품이 끌려오는 거리 배율 가산)
export const PERK_EVERY = 3;     // 숙성 3, 6, 9, … 에 하나씩
export const PERK_CHOICES = 3;   // 한 번에 보여 주는 수
export const PERKS = {
  after_dodge: { id: 'after_dodge', name: '회피 후 첫 공격 강화', text: '구른 뒤 2초 안의 첫 공격 피해 +25%', dur: 2, mul: 1.25 },
  kill_stamina: { id: 'kill_stamina', name: '처치 시 기력 회복', text: '적을 처치하면 기력 15 회복', stamina: 15 },
  flask_plus: { id: 'flask_plus', name: '병 회복량 증가', text: '소금물 병 회복 +15%', fx: { flaskMul: 0.15 } },
  parry_room: { id: 'parry_room', name: '튕겨내기 판정 연장', text: '튕겨내기 판정 +0.02초', fx: { parryWindowAdd: 0.02 } },
  block_stamina: { id: 'block_stamina', name: '막기 성공 시 기력 회복', text: '공격을 막아 내면 기력 8 회복', stamina: 8 },
  light_feet: { id: 'light_feet', name: '구르기 기력 절약', text: '구르기 기력 −3', fx: { dodgeCostAdd: -3 } },
  thick_skin: { id: 'thick_skin', name: '방어 강화', text: '방어 +6', fx: { defense: 6 } },
  deep_breath: { id: 'deep_breath', name: '기력 회복 증가', text: '기력 회복 +12%', fx: { staminaRegenAdd: 0.12 } },
  last_stand: { id: 'last_stand', name: '빈사 시 피해 감소', text: '체력 30% 미만일 때 받는 피해 −20%', hp: 0.3, takenMul: 0.8 },
  first_strike: { id: 'first_strike', name: '첫 타격 강화', text: '체력이 가득인 적에게 넣는 타격 피해 +30%', mul: 1.3 },
  scavenger: { id: 'scavenger', name: '전리품 끌어오기', text: '전리품이 두 배 먼 곳에서 끌려온다', fx: { magnetAdd: 1 } },
  lamp_saver: { id: 'lamp_saver', name: '등불 기름 절약', text: '등불 기름 소모 −25%', fx: { oilMul: -0.25 } },
  break_heal: { id: 'break_heal', name: '자세 붕괴 시 체력 회복', text: '적의 자세를 무너뜨리면 체력 4% 회복', heal: 0.04 },
  finish_heal: { id: 'finish_heal', name: '마무리 일격 시 체력 회복', text: '마무리 일격으로 처치하면 체력 8% 회복', heal: 0.08 },
};
export const PERK_ORDER = Object.keys(PERKS);
/** 숙성 L에 도달했을 때 특기를 하나 고르는가 */
export function perkAtLevel(L) { return L >= PERK_EVERY && L % PERK_EVERY === 0; }
/** 아직 고르지 않은 것 중 n개를 seed로 섞어 고른다(같은 seed면 같은 셋). */
export function perkOffer(picked = [], seed = 1, n = PERK_CHOICES) {
  const pool = PERK_ORDER.filter((id) => !picked.includes(id));
  let x = (seed >>> 0) || 1;
  const rnd = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
  return pool.slice(0, n);
}
