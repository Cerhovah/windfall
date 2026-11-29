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
    id: 'rewound_hand', name: '되감긴 손', cond: '사망 20회', text: '기시감 선행 +0.1초',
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
