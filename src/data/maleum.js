// 마름(관리 장치) 문구 표 — GDD §5.3, §5.4, §17, §20.
// 모든 키는 문체 3단계 s1 [안내] / s2 [통지] / s3 [수확] 문구를 갖는다. null 이면 그 단계에서는 침묵한다.
// kind: info(띠링) | warn([경고], 띠링) | judge(판정·처리·수확, 도장 '쾅') | bill([고지]) | harvest(단계와 무관하게 [수확])
// force: 이 키는 현재 단계와 무관하게 해당 단계 문구·머리말로 나온다(데모 클리프행어의 새어 나옴 등).
// 작성 규칙: 한 줄 25자 안팎, 감정 단어 금지, 수치는 정확하게, 느낌표 금지, s3에서만 2인칭 명령형.

export const HEADS = {
  info: ['[안내]', '[통지]', '[수확]'],
  warn: ['[경고]', '[경고]', '[수확]'],
  judge: ['[안내]', '[통지]', '[수확]'],
  bill: ['[고지]', '[고지]', '[수확]'],
  harvest: ['[수확]', '[수확]', '[수확]'],
};

/** kind → 효과음. chime = 마름 띠링, thud = 도장 '쾅'. */
export const KIND_SFX = { info: 'chime', warn: 'chime', judge: 'thud', bill: 'thud', harvest: 'chime' };

const M = (s1, s2, s3, kind = 'info', extra = {}) => ({ s1, s2, s3, kind, ...extra });

export const MSG = {
  // ---- §5.4 원문 표
  welcome: M('환영합니다, 낙과 님.', '접수 완료. 대기.', '또 하나 떨어졌군.'),
  status: M("귀하의 상태는 '양호'입니다.", '상태: 양호.', '양호. 아직은.'),
  accurate: M('이 정보는 정확합니다.', '정확함. 확인 불요.', '의심은 숙성을 늦춘다.'),
  'levelup.offer': M('숙성이 가능합니다. 정산 비용: 기억 1건.', '숙성 가능. 비용 지불할 것.', '익어라. 껍질을 내놓아라.'),
  'levelup.done': M('숙성 {n}단계를 축하합니다.', '숙성 {n}. 기록됨.', '당도 상승. 좋다.', 'judge'),
  'levelup.refuse': M('숙성을 보류하였습니다. 다음 기회를 안내하겠습니다.', '보류 {n}회째. 비효율.', '덜 익은 것은 다시 심는다.'),
  'memory.burn': M("항목 '{m}'{m~이/가} 정산되었습니다.", "'{m}' 소거.", "'{m}'. 달았다.", 'judge'),
  'memory.gone': M('이 항목은 귀하에게 필요하지 않습니다.', '불필요 항목.', '이미 먹었다.'),
  death: M('생명 활동 중단을 확인하였습니다. 되감김을 적용합니다.', '중단. 재파종.', '상했으면 버린다. 아직은 아니다.', 'judge'),
  rewind: M("되감김이 완료되었습니다. 귀하의 상태는 '양호'입니다.", '재개. 손실분 기록.', '다시. 더 아프게.'),
  clock: M('작황 시계가 진행되었습니다. ({n}/10)', '작황 {n}.', '거둘 때가 가깝다.', 'judge'),
  'achieve.offer': M("수확 실적 '{a}'{a~을/를} 달성하였습니다. 보상을 수령하시겠습니까?", "실적 '{a}'. 수령할 것.", '받아라. 그게 너다.'),
  'achieve.refuse': M('수령을 보류하였습니다.', '수령 거부 기록.', '거부해도 이미 익었다.'),
  'rank.update': M('작황표가 갱신되었습니다. 현재 귀하: {r}위.', '작황표 갱신. {r}위.', '{r}번째로 거둔다.'),
  'rank.cull': M('하위 1인 정리 예정. 대상: {name}.', '최하위 정리.', '썩은 것부터 치운다.', 'judge'),
  'shop.greet': M('마름 상점입니다. 결제 수단: 최대 체력.', '결제는 몸으로.', '살을 내놓아라.'),
  'shop.noreturn': M('반품 불가.', '반품 불가.', '반품 불가.'),
  'forbid.break': M('계약 위반을 확인하였습니다. 계약이 파기됩니다.', '위반. 파기. 잔여 저주 부과.', '신들도 약속은 못 지켰다.', 'judge'),
  'native.contact': M('원주민 접촉 페널티: 없음. 이 정보는 정확합니다.', '원주민 접촉 비권장.', '화분과 말하지 마라.'),
  lantern: M('등불 사용은 위협 개체를 유인할 수 있습니다.', '등불 소등 권장.', '그 불은 우리 것이 아니다.', 'warn'),
  quota: M('금일 필수 할당: 쭉정이 선별 {n}체.', '할당 미달 시 처리.', '일해라.'),
  'quota.task': M('금일 필수 할당: {task}.', '금일 할당: {task}.', '일해라. {task}.'),
  'quota.fail': M('할당 미달. 잔향의 방으로 이송합니다.', '이송.', '네가 버린 것들 속에서 반성해라.', 'judge'),
  tamper: M('비정상 접근을 감지하였습니다. 처리 대상으로 분류합니다.', '처리 대상.', null, 'judge'),
  'boss.harvest': M('위협 해소. 지역 정화를 개시합니다.', '정화 개시.', '수확 개시.', 'judge'),
  'region.rate': M('{region} 수확률 {p}%.', '수확률 {p}%.', '{p}%. 맛있다.'),
  watch: M('관측 수가 증가하였습니다.', '관측 증가.', '다들 보고 있다.'),
  'final.fake': M('귀하는 사망하였습니다.', '사망.', '끝.', 'judge'),
  'honest.leak': M('이 정보는 정확—', '정확, 정확, 정확', '보지 마.'),

  // ---- §4 오프닝 비트
  'fall.detect': M('낙하 상태를 감지하였습니다. 착지 보정을 준비합니다.', '낙하 감지. 보정 준비.', '떨어지는 것은 다 우리 것이다.'),
  'land.apply': M('착지 보정을 적용합니다.', '보정 적용.', '받았다.'),
  'land.cost': M('보정 비용은 추후 정산됩니다.', '비용 후불.', '값은 나중에 받는다.'),
  'welcome.register': M("귀하는 '모라운 과원'에 정식 접수되었습니다.", '접수 번호 0417. 과원 배정.', '모라운에 심었다.'),
  'threat.spot': M('위협 개체: {name}. 등급: {grade}.', '위협: {name}. {grade}.', '{name}. 먹을 데가 없다.', 'warn'),
  'advise.dodge': M('회피를 권장합니다.', '회피할 것.', '피해라. 멍든 것은 값이 없다.'),
  'advise.parry': M('튕겨내기를 권장합니다.', '튕겨낼 것.', '받아쳐라.'),
  'advise.heavy': M('강공격을 권장합니다.', '강공격.', '깨뜨려라.'),
  'harvest.first': M('첫 수확을 축하합니다. 진액 +{n}.', '첫 수확. 진액 +{n}.', '첫맛. 진액 +{n}.', 'judge'),
  'stamina.empty': M('기력이 고갈되었습니다.', '기력 0.', '숨이 차군.', 'warn'),
  'ripen.locked': M('숙성 자격: 선별 통과 후 부여.', '숙성 자격 없음.', '아직 덜 자랐다.'),
  'select.start': M('선별을 시작합니다.', '선별 개시.', '고르겠다.', 'judge'),
  'select.quota': M('통과 정원: {n}명. 현재 인원: {m}명.', '정원 {n}. 현재 {m}.', '{n}만 남긴다.'),
  'select.limit': M('제한 시간: 해가 질 때까지.', '기한: 일몰.', '해 지기 전에.'),
  'select.over': M('정원 초과 1명. 처리 방식을 선택하십시오.', '정원 초과. 처리 선택.', '하나를 골라 버려라.', 'judge'),
  graft: M('접목을 진행합니다.', '접목 개시.', '붙여라.', 'judge'),
  'harvest.registered': M('수확 대상으로 등록되었습니다.', '수확 대상으로 등록되었습니다.', '수확 대상으로 등록되었습니다.', 'harvest', { force: 3 }),
  'doha.processed': M('처리 대상.', '처리 대상.', '치웠다.', 'judge', { force: 2 }),

  // ---- 기시감 (§9)
  'deja.record': M('패턴 기록. 다음 시도에 참고하십시오.', '패턴 기록.', '죽은 만큼 보인다. 좋다.'),
  'deja.recall': M('기록된 공격 패턴이 감지되었습니다.', '패턴 일치.', '아는 맛이다.'),

  // ---- 적 (§12, enemies가 원문 줄로 보내는 알림의 단계별 문구)
  'enemy.eliteNight': M('야간 회수 개체가 활동을 개시합니다.', '야간 회수 개시.', '밤이다. 단 것부터 거둔다.'),
  'enemy.eliteNight2': M('당도가 높은 개체부터 회수합니다. 협조에 감사드립니다.', '고당도 개체 우선 회수.', '네가 제일 달다.'),
  'enemy.bloodMoon': M('핏빛 달. 회수 인원을 두 배로 증원합니다.', '핏빛 달. 회수 인원 2배.', '붉은 밤이다. 다 거둔다.'),

  // ---- 필수 할당 (§16.4)
  'quota.done': M('필수 할당 달성. 보상: 진액 +{n}.', '할당 달성. 진액 +{n}.', '잘 일했다. 더 달아졌다.', 'judge'),
  'quota.refuse': M('할당 거부를 기록하였습니다.', '거부 기록.', '거부해도 배는 고프다.', 'judge'),
  'quota.warn': M('할당 미달 {n}일째입니다.', '미달 {n}일.', '내일은 없다.', 'warn'),
  'quota.progress': M('할당 진행: {n} / {m}.', '{n} / {m}.', '{n}. 모자라다.'),

  // ---- 휴식 (§14.3)
  'rest.lamp': M('휴식이 완료되었습니다. 위협 개체가 재배치됩니다.', '휴식 완료. 개체 재배치.', '쉬어라. 다들 다시 일어난다.'),
  'rest.first': M('마름 쉼터입니다. 체력과 소금물 병이 회복됩니다.', '쉼터. 회복.', '앉아라.'),
  'rest.respawn': M('휴식 시 위협 개체가 되살아납니다.', '휴식 시 개체 부활.', '쓰러진 것도 다시 자란다.', 'warn'),
  'rest.hearth': M('비인가 시설 이용을 확인하였습니다.', '비인가 시설.', '그 불 냄새가 싫다.'),
  'rest.travel': M('이동 기록을 갱신합니다.', '이동.', '옮겨 심는다.'),

  // ---- 숙성 흐름 (§18.1)
  'ripen.ready': M('축하합니다, 낙과 님. 숙성이 가능합니다.', '숙성 가능.', '익을 때다.'),
  'ripen.cost': M('정산 비용: 기억 1건.', '비용: 기억 1.', '껍질 하나.'),
  'ripen.choose': M('선택하십시오.', '선택.', '골라라.'),
  'ripen.hp': M('최대 체력 −{n} 정산을 확인하였습니다.', '최대 체력 −{n}.', '살로 냈군.', 'judge'),
  'name.gone': M('이름 항목이 모두 정산되었습니다. 낙과 0417호 님.', '0417호.', '0417.', 'judge'),
  'memory.regain': M("항목 '{m}'{m~이/가} 반환되었습니다.", "'{m}' 반환. 오류로 기록.", '뱉었군.'),

  // ---- 계약 (§10.5)
  'contract.sign': M("'{god}'{god~과/와}의 계약이 등록되었습니다.", '계약 등록: {god}.', '죽은 것과 손을 잡는군.', 'judge'),
  'contract.taboo': M('금기: {taboo}.', '금기: {taboo}.', '어겨 봐라.', 'warn'),
  'contract.warn': M('금기 위반이 임박하였습니다.', '위반 임박.', '해라. 어서.', 'warn'),
  'contract.grace': M('의지 판정으로 위반 1회가 유예되었습니다.', '유예 1회. 소진.', '운이 좋군.'),
  'contract.swap': M('계약 교체 비용: 진액 {n}.', '교체 비용 {n}.', '갈아 끼워라.'),
  'contract.curse': M('잔여 저주가 부과되었습니다: {curse}.', '저주 부과: {curse}.', '{curse}. 오래 간다.', 'judge'),
  'contract.refuse': M('계약을 보류하였습니다.', '계약 거절 기록.', '빈손은 금방 썩는다.'),
  'contract.cooldown': M('계약 스킬 재사용 대기 중입니다.', '대기 중.', '기다려라.'),

  // ---- 마름 스킬 (§10.4)
  'skill.grant': M("마름 스킬 '{s}'{s~이/가} 하사되었습니다.", '하사: {s}.', '써라. 쓸수록 달다.', 'judge'),
  'skill.refuse': M('하사를 보류하였습니다.', '하사 거절 기록.', '손을 펴라.'),
  'skill.backlash': M('반동이 적용되었습니다.', '반동.', '단 것은 무겁다.', 'warn'),

  // ---- 보스 (§13)
  'boss.start': M("위협 개체 '{name}'{name~을/를} 확인하였습니다.", '대형 개체: {name}.', '{name}. 잘 익었다.', 'warn'),
  'boss.phase': M('위협 등급이 상향되었습니다.', '등급 상향.', '더 단단해졌다.', 'warn'),
  'boss.dead': M("대형 개체 '{name}' 처리를 확인하였습니다.", '{name} 처리.', '{name}. 거뒀다.', 'judge'),

  // ---- 당도 (§16.5)
  'sugar.mark': M('당도 {n} 구간에 진입하였습니다.', '당도 {n} 진입.', '{n}. 거의 다 됐다.'),
  'sugar.rise': M('당도가 상승하였습니다. ({n})', '당도 {n}.', '달다.'),

  // ---- 되감김 장부 (§16.1~16.3)
  'bill.notice': M('되감김 정산 대상입니다. 납부 항목을 선택하십시오.', '정산 대상. 항목 선택.', '값을 내라. 지금.', 'bill'),
  'bill.clause': M('부속 조항: 30초 내 미선택 시 즐겨찾기 항목 징수.', '미선택 시 자동 징수.', '안 고르면 내가 고른다.', 'bill'),
  'bill.paid': M('납부가 완료되었습니다.', '납부 완료.', '받았다.', 'judge'),
  'mark.left': M('낙과 자국이 생성되었습니다. 진액이 보관됩니다.', '자국 생성. 진액 보관.', '흘렸군.'),
  'mark.recover': M('낙과 자국을 회수하였습니다. 진액 +{n}.', '자국 회수. 진액 +{n}.', '주워 먹어라.'),
  'echo.transfer': M('잔향 전이를 확인하였습니다.', '잔향 이전.', '다른 놈이 네 꿈을 꾼다.'),
  'clock.down': M('작황 시계가 조정되었습니다. ({n}/10)', '작황 {n}. 오류.', '누가 시계를 돌렸다.'),

  // ---- 작황표 (§16.6)
  'rank.reveal': M('작황표가 공개되었습니다. 현재 귀하: {r}위 / {n}.', '작황표 공개. {r}위 / {n}.', '{r}번째.'),
  'rank.next': M('1위는 다음 수확 순번입니다.', '1위: 다음 순번.', '1위부터 먹는다.'),
  'rank.nominate': M('작황 1위 낙과가 귀하를 지명하였습니다.', '1위의 지명.', '서로 먹어라.', 'warn'),
  'rank.first': M('작황표가 갱신되었습니다. 귀하: 1위.', '작황표가 갱신되었습니다. 귀하: 1위.', '1위. 가장 달다.', 'info', { force: 2 }),

  // ---- 상점 (§21)
  'shop.closed': M('결제 수단 부족.', '결제 수단 부족.', '더 내놓을 살이 없군.'),
  'shop.buy': M('결제가 완료되었습니다. 최대 체력 −{n}.', '결제 완료. −{n}.', '맛있게 먹었다.', 'judge'),
  'shop.native': M('비인가 거래를 확인하였습니다.', '비인가 거래.', '소금 냄새가 밴다.'),

  // ---- 특성·실적·관측
  'trait.gain': M("특성 '{t}'{t~을/를} 획득하였습니다.", "특성 '{t}'.", '{t}. 그것도 맛이다.'),
  'achieve.claim': M("칭호 '{a}'{a~이/가} 부여되었습니다. 당도 +5.", "칭호 '{a}'. 당도 +5.", '그래. 그게 너다.', 'judge'),
  'achieve.where': M('수령은 탭 책 [수확 실적]에서 가능합니다.', '수령: 탭 책 [수확 실적].', '와서 받아라.'),

  // ---- 화 끝·시그니처 (§17, §18)
  'select.begin': M('선별을 시작합니다. 통과 정원: 4명.', '선별 개시. 정원 4.', '넷만 남긴다.', 'judge'),
  'record.none': M('이 대화는 기록되지 않았습니다.', '기록 없음.', '안 들린다. 무슨 말을 했나.', 'warn'),
  remember: M('…낙과 님, 아직 기억하고 계십니까?', '…기억 확인 요망.', '…아직 기억하나.'),
  'root.reach': M('뿌리에 도달하였습니다. 주인께서 기뻐하십니다.', '뿌리 도달. 주인께 보고.', '뿌리에 도달하였습니다. 주인께서 기뻐하십니다.', 'harvest', { force: 3 }),
  'basin.illusion': M('방금 보신 것은 착시입니다.', '착시.', '착시다.'),
  'basin.dontlook': M('보지 마십시오.', '보지 마.', '보지 마.', 'info', { force: 2 }),
  'basin.rate': M('수확률 {p}%. 양호.', '수확률 {p}%. 양호.', '수확률 {p}%. 양호.', 'harvest', { force: 3 }),
  'final.none': M('…관측 대상 없음.', '…관측 대상 없음.', '…관측 대상 없음.', 'info', { force: 1 }),
  'ending.usurp': M('환영합니다, 낙과 님. — {name}', '접수 완료. — {name}', '또 하나 떨어졌군. — {name}', 'info', { force: 1 }),
  'harvest.done': M('수확 완료.', '수확 완료.', '수확 완료.', 'harvest', { force: 3 }),
  unauthorized: M('열람 권한이 없습니다.', '권한 없음.', '볼 것 없다.', 'warn'),
};

/** 화 제목과 끝 알림(§17). 끝 알림은 stack()에 그대로 넣는 객체 배열이다. */
export const CHAPTERS = [
  null,
  { n: 1, title: '막차', end: [{ key: 'select.start' }, { key: 'select.quota', vars: { n: 4, m: 7 } }, { key: 'select.limit' }] },
  { n: 2, title: '선별', end: [{ key: 'graft' }] },
  { n: 3, title: '남의 얼굴', end: [{ key: 'status', stage: 1 }, { key: 'accurate', stage: 1 }, { key: 'harvest.registered' }] },
  { n: 4, title: '소금값', end: [{ key: 'region.rate', vars: { region: '소금무덤 해안', p: 34 }, stage: 1 }] },
  { n: 5, title: '쇠울음', end: [{ key: 'rank.nominate', stage: 1 }] },
  { n: 6, title: '작황 1위', end: [{ key: 'rank.first' }] },
  { n: 7, title: '젖은 성소', end: [{ key: 'record.none' }] },
  { n: 8, title: '재눈', end: [{ key: 'remember', stage: 1 }] },
  { n: 9, title: '낙과의 뜻', end: [{ key: 'root.reach' }] },
  { n: 10, title: '뿌리', end: [{ key: 'final.none' }] },
];

export function chapterTitle(n) { return CHAPTERS[n]?.title || ''; }

/** 수확 실적 24종(§20). 원본 표는 data/stamps.js(collect 담당, 조건·칭호 보너스 포함)이고 여기서는 다시 내보낸다.
 *  after: 9화 소금 대야 이후 다시 쓰이는 이름(§18.2). */
export { ACHIEVEMENTS } from './stamps.js';

/** 상태창 표시용 이름(A5 데이터가 이름을 주지 않을 때의 대체 표). */
export const TRAIT_NAMES = {
  night_eye: '야간 근무자의 눈', sorting_survivor: '선별 생존자', carried_back: '남을 업은 등', first_parry: '첫 튕겨냄', fire_keeper: '불 지킴이',
  nameless: '이름 없는 자', refusing_hand: '거부하는 손', tasty_smell: '맛있는 냄새', not_twice: '두 번 죽지 않은 날', rewound_hand: '되감긴 손',
  fed: '밥 먹은 자', observed: '관측 대상',
};
export const GODS = {
  hime: { name: '희미', title: '등잔의 여신', skill: '남은 불씨', taboo: '흰 등에서 쉬지 말 것', curse: '등불 기름 소모 +30%', desc: '12초 무기 화염. 적중마다 화상, 시체 즉시 소각. 재사용 35초.' },
  dolabom: { name: '돌아봄', title: '뒷걸음의 신', skill: '되짚는 걸음', taboo: '뒤로 구르지 말 것', curse: '최대 기력 −15%', desc: '3초 전 위치·체력으로 복귀. 재사용 40초.' },
  ippalmun: { name: '이빨문', title: '굶주린 문지기', skill: '삼키는 일격', taboo: '원주민 음식을 먹지 말 것', curse: '화덕 휴식 시 병 1개 덜 충전', desc: '다음 강공격이나 마무리 일격에 흡혈 25%, 붕괴 +20. 재사용 20초.' },
  kkoribaram: { name: '꼬리바람', title: '바람의 잔해', skill: '잿바람 활공', taboo: '같은 날 두 번 죽지 말 것', curse: '낙하 피해 ×2', desc: '활공 해금, 활공 중 내려찍기. 재사용 없음.' },
  jamgim: { name: '잠김', title: '물에 잠긴 어머니', skill: '물그림자', taboo: '호위 의뢰를 실패하지 말 것', curse: '소금물 병 회복 −20%', desc: '구른 자리에 미끼 분신 3초. 재사용 18초.' },
  beongeori: { name: '벙어리종', title: '침묵의 종', skill: '무음 보행', taboo: '대화에서 거짓 선택지를 고르지 말 것', curse: '대화 선택지 1개 무작위 잠김', desc: '8초 은신, 해제 시 포효. 재사용 45초.' },
};
Object.defineProperty(GODS, 'dorabom', { value: GODS.dolabom, enumerable: false }); // 옛 철자 호환(contracts는 'dolabom')
export const MALEUM_SKILLS = {
  harvestSlash: { name: '수확 베기', desc: '전방 150° 호, 피해 2.4배, 처치 시 체력 8% 흡수.', cost: '당도 +2', cd: 12 },
  selectEye: { name: '선별의 눈', desc: '8초 약점 표시, 약점 적중 피해 ×1.4.', cost: '당도 +1', cd: 30 },
  forcedDodge: { name: '강제 회피', desc: '4초 동안 피격 직전 자동 회피. 그 순간 조작권 0.5초 상실.', cost: '당도 +2', cd: 25 },
  forcedRipen: { name: '강제 숙성', desc: '15초 공격력 +30%. 종료 후 경직 1.5초, 기력 0.', cost: '당도 +3', cd: 60 },
};
export const NATIVE_SKILLS = {
  pulse: { name: '맥 짚기', desc: '진짜 체력을 붉은 실선으로 표시한다.', need: '염막 신뢰 2', flag: 'yeommak.pulse' },
  saltThrow: { name: '소금 뿌리기', desc: '씨앗벌레 즉시 소멸, 쭉정이 2초 경직.', need: '염막 신뢰 3', flag: 'yeommak.saltScatter', openLevel: 4 }, // openLevel: 자유 탐험에서는 이 레벨에 익힌다(나머지 기술은 자유 탐험에 없다)
  diveBreath: { name: '잠수 숨', desc: '물속에서 30초 버틴다.', need: '염막 신뢰 4', flag: 'yeommak.diveBreath' },
  emberWhistle: { name: '잿불 휘파람', desc: '잿불이 지정한 대상을 추적해 문다.', need: '잿불 동료', companion: 'jaebul' },
  ironHand: { name: '쇠 다루기', desc: '무기 내구 소모 −30%.', need: '쇠울음 신뢰 3', flag: 'soeul.ironHand' },
  wetFeet: { name: '젖은 발', desc: '늪 감속 무효.', need: '이끼사원 신뢰 2', flag: 'iki.wetFeet' },
};
/** 거짓 표시 때 숨기는 디버프(§5.1). */
export const HIDDEN_DEBUFFS = ['necrosis', 'rot', '괴사', '짓무름'];
export const DEBUFF_NAMES = { necrosis: '괴사', rot: '짓무름', burn: '화상', bleed: '출혈', poison: '독', chill: '냉기', curse: '저주' };

/** 깨진 글자용 블록 문자(§5.1). */
export const GLITCH = '■□▓▒░▚▞▙▟▛▜█▀▄▌▐';

/** 출신 5종(§10.2). 시작 스탯 합 60. */
export const ORIGINS = [
  { id: 'conv', name: '편의점 야간 근무자', stats: { str: 11, dex: 12, vit: 12, sen: 13, wil: 12 }, bonus: '밤 시야 +15%', memories: ['출입문 차임', '새벽 폐기 도시락', '야간 단골의 인사'] },
  { id: 'nurse', name: '간호사', stats: { str: 10, dex: 12, vit: 12, sen: 13, wil: 13 }, bonus: '소금물 병 회복 +10%', memories: ['첫 병동', '손 소독제 냄새', '환자의 고맙다는 말'] },
  { id: 'rider', name: '배달 라이더', stats: { str: 12, dex: 14, vit: 11, sen: 12, wil: 11 }, bonus: '구르기 기력 −3', memories: ['첫 오토바이', '비 오는 날 골목', '단골집 사장님'] },
  { id: 'parcel', name: '택배 상하차', stats: { str: 14, dex: 11, vit: 13, sen: 10, wil: 12 }, bonus: '막기 기력 소모 −10%', memories: ['컨베이어 소리', '새벽 국밥', '같은 조 형'] },
  { id: 'grad', name: '대학원생', stats: { str: 10, dex: 11, vit: 11, sen: 14, wil: 14 }, bonus: '당도 획득 −5%', memories: ['연구실 창문', '지도교수의 한숨', '첫 학회 발표'] },
];
export const AGE_BANDS = [
  { id: '20s', name: '20대' }, { id: '30s', name: '30대' }, { id: '40s', name: '40대' }, { id: '50s', name: '50대' }, { id: '60s', name: '60대 이상' },
];

// ------------------------------------------------------------------ pure helpers (Node 테스트 대상)

/** {n} 자리표시자 치환. 없는 변수는 빈칸 대신 '—'. */
export function fill(text, vars = {}) {
  // {k~을/를}: 변수 k의 받침에 맞춘 조사만 넣는다 (따옴표 뒤 조사용).
  return String(text)
    .replace(/\{(\w+)~([^/}]*)\/([^}]*)\}/g, (_, k, a, b) => (vars[k] != null ? (_batchim(String(vars[k])) ? a : b) : a))
    .replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null ? String(vars[k]) : '—'));
}
function _batchim(w) {
  const t = w.replace(/[\s'"」』)\]]+$/, '');
  const c = t.charCodeAt(t.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28 !== 0;
  return /[0-9]$/.test(t) ? /[013678]$/.test(t) : false;
}

/** 키·단계 → { head, text, kind, sfx, stage } | null(침묵). stage 1..3. */
export function resolve(key, vars = {}, stage = 1) {
  const e = MSG[key];
  if (!e) return null;
  const st = Math.max(1, Math.min(3, e.force || stage | 0 || 1));
  let raw = e['s' + st];
  if (raw === undefined) raw = e.s1;
  if (raw === null) return null;
  const heads = HEADS[e.kind] || HEADS.info;
  return { head: heads[st - 1], text: fill(raw, vars), kind: e.kind, sfx: KIND_SFX[e.kind] || 'chime', stage: st, key };
}

/**
 * 다른 시스템이 s1 원문('[안내] …')으로 보낸 줄을 표의 키로 되짚는다(단계별 문체를 적용하려고).
 * 반환 {key, vars} | null. 머리말이 없는 원문도 받는다.
 */
let _S1 = null;
export function literalKey(text) {
  const t = String(text || '').replace(/^\[(안내|통지|경고)\]\s*/, '').trim();
  if (!t) return null;
  if (!_S1) { _S1 = new Map(); for (const [k, e] of Object.entries(MSG)) if (e.s1 && !/\{\w+\}/.test(e.s1) && !e.force && !_S1.has(e.s1)) _S1.set(e.s1, k); }
  const k = _S1.get(t);
  if (k) return { key: k, vars: {} };
  const m = t.match(/^위협 개체: (.+?)\. 등급: (.+?)\.$/);
  if (m) return { key: 'threat.spot', vars: { name: m[1], grade: m[2] } };
  return null;
}

/** 단계 전환 판정(§5.3). refusals = 숙성·실적·계약 거부 합산. */
export function stageFor({ stage = 1, ch6Done = false, refusals = 0, basinDone = false } = {}) {
  if (basinDone || stage >= 3) return 3;
  if (ch6Done || refusals >= 3 || stage >= 2) return 2;
  return 1;
}

/** 거짓 표시 켜짐(§5.1): ch4.done 과 당도 30 이상. */
export function lieActive({ ch4Done = false, sugar = 0, husk = false } = {}) {
  return !husk && !!ch4Done && sugar >= 30;
}

/** 표시 체력 배율(§5.1): 1 + min(0.20, (당도−30)/250). */
export function hpInflation(sugar) {
  return 1 + Math.min(0.2, Math.max(0, (sugar - 30) / 250));
}

/** 실제 값 → 표시 값. */
export function displayedHp(cur, max, sugar, lie) {
  if (!lie) return { cur: Math.round(cur), max: Math.round(max) };
  const k = hpInflation(sugar);
  return { cur: Math.round(cur * k), max: Math.round(max * k) };
}

/** 이름에서 태운 글자 제거(§10.3). burned는 글자 위치(숫자, A5 stats 형식) 또는 글자 자체. 모두 태우면 '낙과 0417호'. */
export function burnedName(letters = [], burned = [], number = '0417') {
  const idx = new Set(burned.filter((x) => typeof x === 'number'));
  const chars = burned.filter((x) => typeof x === 'string');
  const out = [];
  letters.forEach((ch, i) => {
    if (idx.has(i)) return;
    const k = chars.indexOf(ch);
    if (k >= 0) { chars.splice(k, 1); return; }
    out.push(ch);
  });
  return out.length ? out.join('') : `낙과 ${number}호`;
}

/** 숙성 단계 → 등급. */
export function gradeFor(ripen = 1) {
  if (ripen >= 21) return '특품';
  if (ripen >= 13) return '상품';
  if (ripen >= 6) return '중품';
  return '하품';
}

/** 깨진 글자 한 개. rnd는 0..1 함수. */
export function glyph(rnd = Math.random) { return GLITCH[Math.floor(rnd() * GLITCH.length) % GLITCH.length]; }
