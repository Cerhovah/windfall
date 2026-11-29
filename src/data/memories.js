// 잔향첩(GDD 10.2, 10.3): 출신 5종, 기억 24칸(출신 3 + 사람 6 + 장소 5 + 감각 6 + 이름 글자 2~4, 2자 이름은 감각 2칸 추가),
// 숙성 필요 진액 공식, 숙련 단계표. 순수 데이터와 순수 함수만 둔다(Node 시뮬레이션에서도 import).

/** 기억 종류별 지불 보너스(GDD 10.3 표). 되찾으면 보너스도 사라지고, 다시 태우면 다시 붙는다. */
/** 이름 글자 1칸이 올리는 스탯(고른 스탯 하나, 기본은 주 스탯). */
export const NAME_LETTER_STAT = 2;
export const MEMORY_KIND = {
  origin: { label: '출신 기억', bonus: '출신 보정 ×1.5', order: 0 },
  people: { label: '사람 기억', bonus: '최대 체력 +6', order: 1, hpMax: 6 },
  place: { label: '장소 기억', bonus: '최대 기력 +5', order: 2, staminaMax: 5 },
  sense: { label: '감각 기억', bonus: '감응 +1', order: 3, sen: 1 },
  name: { label: '이름 글자', bonus: '고른 스탯 하나 +2, 이름에서 그 글자가 사라진다', order: 4, one: NAME_LETTER_STAT },
};

/**
 * 출신(원래 직업). 시작 스탯 합 60. perk는 derived에 더하는 작은 보정이고, 출신 기억을 태우면 ×1.5.
 * perk.key: nightVision(밤 시야 비율) | flaskMul(병 회복 배율 가산) | dodgeCostAdd(구르기 기력) | blockStaminaMul(막기 기력 배율 가산) | sugarGainMul(당도 획득 배율 가산)
 */
export const ORIGINS = {
  conv: {
    id: 'conv', name: '편의점 야간 근무자', stats: { str: 11, dex: 12, vit: 12, sen: 13, wil: 12 },
    perk: { key: 'nightVision', value: 0.15, text: '밤 시야 +15%' }, trait: 'night_eye',
    memories: [
      { id: 'o_conv_chime', label: '출입문 차임', flavor: '문이 열릴 때마다 울리던 두 음. 이제 어떤 문도 소리를 내지 않는다.' },
      { id: 'o_conv_bento', label: '새벽 폐기 도시락', flavor: '유통기한 세 시간 지난 제육. 그 맛을 설명할 수 없게 된다.' },
      { id: 'o_conv_regular', label: '야간 단골의 인사', flavor: '"수고하세요" 한마디의 목소리가 지워진다.' },
    ],
  },
  nurse: {
    id: 'nurse', name: '간호사', stats: { str: 10, dex: 12, vit: 12, sen: 13, wil: 13 },
    perk: { key: 'flaskMul', value: 0.10, text: '소금물 병 회복 +10%' },
    memories: [
      { id: 'o_nurse_ward', label: '첫 병동', flavor: '처음 배정받은 병동의 복도 길이를 잊는다.' },
      { id: 'o_nurse_sanitizer', label: '손 소독제 냄새', flavor: '손등이 트던 냄새가 더는 떠오르지 않는다.' },
      { id: 'o_nurse_thanks', label: '환자의 고맙다는 말', flavor: '그 말을 한 사람의 얼굴이 비어 버린다.' },
    ],
  },
  rider: {
    id: 'rider', name: '배달 라이더', stats: { str: 12, dex: 14, vit: 11, sen: 12, wil: 11 },
    perk: { key: 'dodgeCostAdd', value: -3, text: '구르기 기력 −3' },
    memories: [
      { id: 'o_rider_bike', label: '첫 오토바이', flavor: '할부 마지막 달에 붙인 스티커 색이 사라진다.' },
      { id: 'o_rider_alley', label: '비 오는 날 골목', flavor: '미끄러지던 맨홀 뚜껑의 위치를 잊는다.' },
      { id: 'o_rider_boss', label: '단골집 사장님', flavor: '"밥은 먹고 다니냐"던 사장님의 앞치마가 흐려진다.' },
    ],
  },
  courier: {
    id: 'courier', name: '택배 상하차', stats: { str: 14, dex: 11, vit: 13, sen: 10, wil: 12 },
    perk: { key: 'blockStaminaMul', value: -0.10, text: '막기 기력 소모 −10%' },
    memories: [
      { id: 'o_courier_belt', label: '컨베이어 소리', flavor: '귀에 박혀 있던 벨트 소리가 멎는다.' },
      { id: 'o_courier_gukbap', label: '새벽 국밥', flavor: '퇴근길 국밥집의 김 서린 유리문을 잊는다.' },
      { id: 'o_courier_hyung', label: '같은 조 형', flavor: '같이 상자를 들던 형의 이름이 비어 버린다.' },
    ],
  },
  grad: {
    id: 'grad', name: '대학원생', stats: { str: 10, dex: 11, vit: 11, sen: 14, wil: 14 },
    perk: { key: 'sugarGainMul', value: -0.05, text: '당도 획득 −5%' },
    memories: [
      { id: 'o_grad_window', label: '연구실 창문', flavor: '새벽마다 보던 창밖 주차장의 가로등을 잊는다.' },
      { id: 'o_grad_sigh', label: '지도교수의 한숨', flavor: '그 한숨의 길이를 더는 재지 못한다.' },
      { id: 'o_grad_talk', label: '첫 학회 발표', flavor: '떨리던 레이저 포인터의 붉은 점이 사라진다.' },
    ],
  },
};
export const ORIGIN_ORDER = ['conv', 'nurse', 'rider', 'courier', 'grad'];

/** 사람 6, 장소 5, 감각 6(+2자 이름 보충 2). effect: 태운 흔적 플래그 mem.<id>를 읽는 쪽이 쓰는 이름. */
export const MEMORIES_PEOPLE = [
  { id: 'mom_voice', label: '엄마가 "밥은?" 하고 묻던 목소리', effect: 'endingMute', flavor: '엔딩 내레이션이 소리 없이 지나간다. 그 말투는 다른 입에서 들리게 된다.' },
  { id: 'sibling_birthday', label: '동생의 생일', effect: 'siblingMasked', flavor: '독백 속 동생의 이름이 ■■로 남는다.' },
  { id: 'father_rain', label: '아버지 장례식 날 비', flavor: '그날 우산을 누가 씌워 줬는지 모르게 된다.' },
  { id: 'grandma_hands', label: '할머니가 귤을 까 주던 손', flavor: '손톱 밑의 노란 물이 기억나지 않는다.' },
  { id: 'friend_call', label: '새벽 세 시에 걸려 온 친구의 전화', flavor: '그 전화를 받았는지조차 흐려진다.' },
  { id: 'first_pay', label: '첫 월급으로 산 부모님 내복', flavor: '포장지 색이 지워진다.' },
];
export const MEMORIES_PLACE = [
  { id: 'door_code', label: '집 현관 비밀번호', flavor: '돌아가도 문을 열 수 없다.' },
  { id: 'line2_map', label: '2호선 노선도', effect: 'stationBroken', flavor: '역 이름들이 깨진 글자로 남는다.' },
  { id: 'room_window', label: '내 방 창문의 풍경', flavor: '창밖에 무엇이 있었는지 모른다.' },
  { id: 'bus_stop', label: '집 앞 정류장의 첫차', flavor: '첫차 번호가 사라진다.' },
  { id: 'rooftop', label: '학교 옥상으로 가는 계단참', flavor: '계단이 몇 칸이었는지 잊는다.' },
];
export const MEMORIES_SENSE = [
  { id: 'rain_asphalt', label: '비 오는 날 아스팔트 냄새', flavor: '빗냄새가 그냥 물 냄새가 된다.' },
  { id: 'ramen_boil', label: '라면 끓는 소리', flavor: '물 끓는 소리에서 아무것도 떠오르지 않는다.' },
  { id: 'song_chorus', label: '좋아하던 노래의 후렴', effect: 'hearthSong', flavor: '그 선율은 원주민 화덕에서 흘러나오게 된다.' },
  { id: 'winter_breath', label: '겨울 아침의 입김', flavor: '추위가 그냥 추위가 된다.' },
  { id: 'sun_blanket', label: '햇볕에 마른 이불 냄새', flavor: '이불 냄새를 맡아도 낮잠이 떠오르지 않는다.' },
  { id: 'last_train', label: '막차가 흔들리던 진동', flavor: '떨어지기 직전의 흔들림을 잊는다.' },
];
/** 이름이 2자일 때만 더해지는 감각 기억 2칸(24칸을 맞춘다). */
export const MEMORIES_SENSE_EXTRA = [
  { id: 'vending_coffee', label: '자판기 커피의 첫 모금', flavor: '종이컵의 온기가 지워진다.' },
  { id: 'fluorescent', label: '형광등이 우는 소리', flavor: '그 소리가 왜 무서웠는지 모르게 된다.' },
];

export const NAME_PREFIX = 'name_';
export const DEFAULT_REG_NO = '0417';

/**
 * 출신과 이름 글자로 잔향첩 전체 목록을 만든다(순서 고정).
 * 반환 항목: { id, kind, label, flavor, effect?, letterIndex? }
 */
export function buildMemoryList(job = 'conv', letters = ['정', '다', '온']) {
  const O = ORIGINS[job] || ORIGINS.conv;
  const out = [];
  for (const m of O.memories) out.push({ ...m, kind: 'origin' });
  for (const m of MEMORIES_PEOPLE) out.push({ ...m, kind: 'people' });
  for (const m of MEMORIES_PLACE) out.push({ ...m, kind: 'place' });
  for (const m of MEMORIES_SENSE) out.push({ ...m, kind: 'sense' });
  const L = (letters && letters.length ? letters : ['정', '다', '온']).slice(0, 4);
  if (L.length <= 2) for (const m of MEMORIES_SENSE_EXTRA) out.push({ ...m, kind: 'sense' });
  L.forEach((ch, i) => out.push({ id: NAME_PREFIX + i, kind: 'name', letterIndex: i, label: `이름 글자 '${ch}'`, flavor: '이름에서 이 글자가 영구히 사라진다. 되찾을 수 없다.' }));
  return out;
}

// ------------------------------------------------------------------ 숙성 곡선 (GDD 10.3)
export const RIPEN_MAX = 30;
export const RIPEN_HP_COST = 12;         // 대가 '최대 체력 −12 영구'. 지구 1포인트 = 체력 +8이므로, 받은 포인트를 지구에 넣어도 체력 4가 깎인다(기억을 아끼는 값)
export const RIPEN_MEMORY_SUGAR = 2;     // 기억을 태워 숙성하면 당도 +2(익을수록 수확에 가까워진다)
export const RIPEN_HP_CAP = 36;          // 이 대가로 누적 가능한 상한(세 번까지)
export const RIPEN_REFUSE_HUSK = 5;      // 거부 5회 → 쭉정이 해금
export const SKILL_OFFER_LEVELS = [3, 6, 10, 14];

/**
 * 곡선 계수(F1 패널·밸런스 조정용). b 1.30: GDD 21 수입(10화까지 18,000)으로 메인 클리어 숙성이 목표 14~17 안에 든다
 * (강화·교체에 쓰면 15, 숙성에만 쓰면 16, 사이드까지 전부 하면 17. b 1.18은 20~22, 1.25는 17~18이었다).
 * tools/combat.sim.mjs가 경제 대비 도달 숙성과 3.5시간 한 판의 숙성을 출력하고 확인한다.
 */
export const RIPEN_CURVE = { a: 80, b: 1.30, c: 20 };
/** need(L→L+1) = round(80 × 1.30^(L−1) + 20 × L) */
export function ripenNeed(L) {
  if (L >= RIPEN_MAX) return Infinity;
  return Math.round(RIPEN_CURVE.a * Math.pow(RIPEN_CURVE.b, L - 1) + RIPEN_CURVE.c * L);
}
/** 숙성 1에서 L까지 가는 누적 진액. */
export function ripenTotal(L) { let s = 0; for (let i = 1; i < L; i++) s += ripenNeed(i); return s; }

// ------------------------------------------------------------------ 자유 탐험 모드의 레벨 곡선 (docs/OPEN_WORLD.md)
// 이야기 모드는 위의 RIPEN_CURVE(지수 곡선, 기억 대가)를 그대로 쓴다. 자유 탐험은 대가 없이 경험치만 내므로 완만한 2차 곡선을 쓴다.
// 목표: 보스 4체 + 탐험 장소 60%를 끝냈을 때 레벨 20~25. tools/openworld.test.mjs가 표를 찍고 확인한다.
//   예산: 장소 60%(표 25,325 × POI_RULES.xpMul 0.4 × 0.6 × 단계 보정 1.24 = 약 7,500) + 보스 첫 처치 6,300(OPEN_BOSS_XP) + 봉화 900
//         + 처치 300회 약 12,700(data/enemies.js OPEN_ESSENCE_REGION_MUL) = 약 27,500 → 레벨 21.
//   초반: 탐험 장소 없이 들판 적 약 20마리로 레벨 4.
//   누적: 레벨 10 = 3,822 · 15 = 10,318 · 20 = 21,584 · 22 = 27,717 · 25 = 38,920 · 30 = 63,626.
export const OPEN_LEVEL_MAX = 40;
export const OPEN_LEVEL_CURVE = { a: 60, b: 40, c: 5.2 };
/** 자유 탐험: need(L→L+1) = round(60 + 40·L + 5.2·L²) */
export function levelNeed(L) {
  if (L >= OPEN_LEVEL_MAX) return Infinity;
  return Math.round(OPEN_LEVEL_CURVE.a + OPEN_LEVEL_CURVE.b * L + OPEN_LEVEL_CURVE.c * L * L);
}
/** 레벨 1에서 L까지 가는 누적 경험치. */
export function levelTotal(L) { let s = 0; for (let i = 1; i < L; i++) s += levelNeed(i); return s; }
/** 누적 경험치로 닿는 레벨. */
export function levelForXp(xp) { let L = 1; while (L < OPEN_LEVEL_MAX && xp >= levelNeed(L)) { xp -= levelNeed(L); L++; } return L; }
/** 자유 탐험에서 보스가 주는 경험치·은화(첫 처치). 다시 잡으면 OPEN_BOSS_REMATCH 배. */
export const OPEN_BOSS_XP = { scale: 600, neulbom: 1200, minkyu: 1500, root: 3000 };
export const OPEN_BOSS_COIN = { scale: 120, neulbom: 200, minkyu: 260, root: 500 };
export const OPEN_BOSS_REMATCH = 0.25;

// ------------------------------------------------------------------ 숙련과 흉터 (GDD 10.4)
/** 사용 횟수 문턱: 숙련 1..10 */
export const MASTERY_STEPS = [15, 40, 80, 130, 200, 280, 370, 470, 580, 700];
export function masteryLevelOf(uses) { let l = 0; while (l < MASTERY_STEPS.length && uses >= MASTERY_STEPS[l]) l++; return l; }
/** 숙련 1당 위력 +5%, 후딜 +3% */
export const MASTERY_POWER = 0.05, MASTERY_RECOVERY = 0.03;
