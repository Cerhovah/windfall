// 계약(GDD 10.5): 죽은 신의 잔해. 동시 최대 2개. 금기를 어기면 영구 저주가 남는다.
// second: true 는 2차 빌드(1차에서는 계약 불가, 목록에는 잠긴 칸으로만 보인다).

export const CONTRACT_SLOTS = 2;
export const CONTRACT_SWAP_COST = 200;          // 흰 등에서 교체 시 진액
export const CURSE_LIFT = { essence: 600, hp: 4 }; // 재희의 의식: 진액 600 + 기억 1조각 또는 최대 체력 −4
export const WILL_GRACE = 20;                   // 의지 20 이상이면 위반 1회 유예
export const WARN_PULSE = 0.3;                  // 위반 직전 경고 맥동(초)
export const REWIND_SEC = 3;                    // 되짚는 걸음
export const REWIND_SAMPLE = 0.1;

export const GODS = {
  hime: {
    id: 'hime', name: '희미', title: '등잔의 여신', place: '염막 수몰 사당 (700, 760)',
    skill: { id: 'ember', name: '남은 불씨', cd: 35, dur: 12, burnDps: 4, burnDur: 4, text: '12초 동안 무기에 불이 붙는다. 적중마다 화상(초당 4, 4초), 쓰러뜨린 시체는 그 자리에서 탄다.' },
    taboo: { text: '흰 등에서 쉬지 말 것', judge: '흰 등 휴식 실행' },
    curse: { text: '등불 기름 소모 +30%', fx: { oilUseMul: 0.3 } },
    whisper: '…그건 안 돼. 그 등은 우리 불이 아니야.',
    sign: '꺼진 등잔에 손을 얹자 손바닥이 따뜻해진다.',
  },
  dolabom: {
    id: 'dolabom', name: '돌아봄', title: '뒷걸음의 신', place: '염막 수몰 사당',
    skill: { id: 'retrace', name: '되짚는 걸음', cd: 40, text: '3초 전의 자리와 체력으로 돌아간다. 그 사이 받은 피해는 없던 일이 된다.' },
    taboo: { text: '뒤로 구르지 말 것', judge: '락온 중 뒷걸음 회피' },
    curse: { text: '최대 기력 −15%', fx: { staminaMaxMul: -0.15 } },
    whisper: '…그건 안 돼. 뒤는 보지 마.',
    sign: '돌아선 석상의 등에 이마를 대자 발밑이 한 걸음 늦게 따라온다.',
  },
  ippalmun: {
    id: 'ippalmun', name: '이빨문', title: '굶주린 문지기', place: '염막 수몰 사당',
    skill: { id: 'devour', name: '삼키는 일격', cd: 20, armT: 15, lifesteal: 0.25, poise: 20, text: '다음 강공격이나 마무리 일격이 준 피해의 25%를 삼켜 체력으로 바꾸고, 붕괴를 20 더 쌓는다.' },
    taboo: { text: '원주민 음식을 먹지 말 것', judge: '밥, 소금국, 구운 게 섭취' },
    curse: { text: '화덕에서 쉴 때 병 1개 덜 충전', fx: { hearthFlaskMinus: 1 } },
    whisper: '…그건 안 돼. 그 밥은 네 몫이 아니래.',
    sign: '문틀에 박힌 이빨 사이로 손을 넣자 무언가가 손끝을 핥는다.',
  },
  kkoribaram: {
    id: 'kkoribaram', name: '꼬리바람', title: '바람의 잔해', place: '쇠울음 장부의 문 위 (760, −380, y≈210)',
    skill: { id: 'ashGlide', name: '잿바람 활공', cd: 0, passive: true, plungeMin: 1.5, plungeMax: 4, plungeRadius: 3.2, text: '낙하 망토를 펼칠 수 있다. 활공 중 공격하면 내려찍는다(높이에 따라 피해 1.5~4배).' },
    taboo: { text: '같은 날 두 번 죽지 말 것', judge: '게임 하루 안에서 사망 2회' },
    curse: { text: '낙하 피해 ×2', fx: { fallDmgMul: 1.0 } },
    whisper: '…그건 안 돼. 오늘은 한 번이면 충분해.',
    sign: '바위 끝에 걸린 찢어진 돛이 등 뒤로 감긴다.',
  },
  jamgim: {
    id: 'jamgim', name: '잠김', title: '물에 잠긴 어머니', place: '젖은 성소 (−760, −460)', second: true,
    skill: { id: 'decoy', name: '물그림자', cd: 18, text: '구른 자리에 3초짜리 분신을 남긴다.' },
    taboo: { text: '호위 의뢰를 실패하지 말 것', judge: '호위 대상 사망' },
    curse: { text: '소금물 병 회복 −20%', fx: { flaskMul: -0.2 } },
    whisper: '…그건 안 돼.',
    sign: '',
  },
  beongeori: {
    id: 'beongeori', name: '벙어리종', title: '침묵의 종', place: '재눈 빙막 뒤 (−60, −700)', second: true,
    skill: { id: 'mute', name: '무음 보행', cd: 45, text: '8초 동안 발소리가 사라진다. 풀리는 순간 주변을 울린다.' },
    taboo: { text: '대화에서 거짓 선택지를 고르지 말 것', judge: '거짓 선택지 선택' },
    curse: { text: '대화 선택지 1개가 무작위로 잠김', fx: {} },
    whisper: '…그건 안 돼.',
    sign: '',
  },
};
export const GOD_ORDER = ['hime', 'dolabom', 'ippalmun', 'kkoribaram', 'jamgim', 'beongeori'];
/** 이빨문 금기 판정용 원주민 음식 id */
export const NATIVE_FOOD_IDS = ['bap', 'rice', 'soup', 'saltSoup', 'crab', 'grilledCrab', 'meal', 'table'];
