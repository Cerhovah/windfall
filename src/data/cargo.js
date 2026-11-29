// 유품 60점, 유품 전달 D01~D06, 채집 재료 (GDD 4, 6, 11.5, 20). 전작의 화물(cargo) 데이터는 폐기했다.
// PURE data (no three / DOM): tools/a11.check.mjs loads it from Node.
//
// 유품: { id, name, desc, spot, essence?, lump?, delivery? }
//  spot: 배치 앵커 종류 (KEEPSAKE_SPOTS). 'fixed'는 pos를 그대로 쓴다(1화 줍기 안내용 3점).
//  delivery: 주인이 살아 있는 유품이면 전달 번호(D01~D06). delivery.js가 가방에 넣고 주인을 찾게 한다.
//  전달 번호는 이야기 유품 퀘스트(letters.js RELICS S01~S06)와 사이드 퀘스트(S07~S12)와 겹치지 않는 별도 공간이다.
//  이야기 유품과 같은 물건은 하나도 없다. 수험표 주인은 서하은(S02), 보내지 못한 문자 휴대폰은 이령(S03)뿐이다.

export const KEEPSAKES = [
  // ---------------------------------------------------------------- 1화 착지점 (줍기 안내, 고정 좌표)
  { id: 'k01', name: '줄 끊긴 이어폰', spot: 'fixed', pos: [-294, 338],
    desc: '한쪽만 남은 유선 이어폰. 줄에 흰 재가 엉겨 있다. 마지막으로 듣던 곡은 알 수 없다.' },
  { id: 'k02', name: "사원증 '서울시청 별관'", spot: 'fixed', pos: [-286, 349],
    desc: '목줄이 반쯤 탄 사원증. 사진 속 얼굴은 재에 가려 보이지 않는다. 출입 등급: 일반.' },
  { id: 'k03', name: '깨진 휴대폰', spot: 'fixed', pos: [-276, 357],
    desc: '액정이 거미줄처럼 갈라졌다. 화면이 켜질 때마다 시계는 0시 47분이다.' },

  // ---------------------------------------------------------------- 객차 잔해
  { id: 'k04', name: '교통카드', spot: 'wreck', desc: '잔액 1,250원. 이 섬에는 개찰구가 없다.' },
  { id: 'k05', name: '접이식 우산', spot: 'wreck', desc: '펴지지 않는 검은 우산. 손잡이에 이름 스티커를 떼어 낸 자국이 있다.' },
  { id: 'k06', name: '편의점 영수증', spot: 'wreck', desc: '삼각김밥 하나, 바나나우유 하나. 23시 58분 결제.' },
  { id: 'k07', name: '노선도 조각', spot: 'wreck', desc: '2호선 노선도의 한 토막. 역 이름 하나가 손톱으로 긁혀 지워져 있다.' },
  { id: 'k08', name: '막차 안내 전단', spot: 'wreck', desc: "'막차는 0시 30분에 출발합니다.' 이 객차는 그보다 늦게 달렸다." },
  { id: 'k09', name: '뜨다 만 목도리', spot: 'wreck', lump: true, desc: '한 코가 빠진 채 끝난 회색 목도리. 끝까지 뜨지 못했다. 털실 사이에 진액 덩이가 굳어 있다.' },

  // ---------------------------------------------------------------- 착지 자국 (낙과 들판)
  { id: 'k10', name: '학생증', spot: 'crater', desc: '대학 학생증. 유효기간은 내년 2월까지였다.' },
  { id: 'k11', name: '은반지', spot: 'crater', desc: '안쪽에 날짜가 새겨져 있다. 숫자 하나가 닳아 읽히지 않는다.' },
  { id: 'k12', name: '보조배터리', spot: 'crater', desc: '잔량 표시등 하나가 아직 깜빡인다. 무엇을 충전하려 했는지는 모른다.' },
  { id: 'k13', name: '약봉투', spot: 'crater', desc: '아침, 저녁 식후 30분. 이틀 치가 남아 있다.' },
  { id: 'k14', name: '손목시계', spot: 'crater', desc: '초침이 0시 47분 근처에서 떨고 있다. 태엽은 아직 남았다.' },
  { id: 'k15', name: '명함 지갑', spot: 'crater', desc: "같은 이름이 찍힌 명함 서른두 장. 직함은 '대리'." },
  { id: 'k16', name: '립밤', spot: 'crater', desc: '뚜껑에 잇자국이 있다. 반쯤 썼다.' },
  { id: 'k17', name: '작은 수첩', spot: 'crater', desc: "할 일 목록. 마지막 줄 '엄마한테 전화'에는 줄이 그어져 있지 않다." },
  { id: 'k18', name: '뿔테 안경', spot: 'crater', desc: '한쪽 알이 빠졌다. 도수가 높다. 이 사람은 착지점을 보지 못했을 것이다.' },
  { id: 'k19', name: "사원증 '물류센터 야간조'", spot: 'crater', delivery: 'D01',
    desc: '목줄에 형광 테이프가 감긴 사원증. 사진 속 남자는 피곤해 보인다. 주인은 살아 있을지도 모른다.' },
  { id: 'k20', name: '볼펜', spot: 'crater', desc: '은행 이름이 찍힌 볼펜. 잉크가 거의 없다.' },
  { id: 'k21', name: '머리끈', spot: 'crater', desc: '손목에 끼워 두던 검은 머리끈. 늘어나 헐렁하다.' },
  { id: 'k22', name: '껌 한 통', spot: 'crater', desc: '한 알 남았다.' },
  { id: 'k23', name: '빈 이어폰 케이스', spot: 'crater', desc: '케이스만 있다. 안은 비어 있다. 착지점에서 주운 이어폰의 짝은 아니다.' },
  { id: 'k24', name: '동전 지갑', spot: 'crater', lump: true, desc: '백 원짜리 일곱 개와 단추 하나. 바닥에 진액 덩이가 들러붙어 있다.' },
  { id: 'k25', name: '독서실 출입카드', spot: 'crater', delivery: 'D02',
    desc: "'24시 독서실 · 정기권' 바코드가 반쯤 닳았다. 사진 속 얼굴은 앳되다. 주인은 살아 있을지도 모른다." },
  { id: 'k26', name: '군번줄', spot: 'crater', desc: '녹슨 인식표 두 장. 전역한 지 오래된 날짜다.' },

  // ---------------------------------------------------------------- 빈울 (이미 수확된 마을)
  { id: 'k27', name: '가족사진', spot: 'binul', desc: '파스텔빛 마을 앞에서 웃는 낯선 사람들. 사진 속 색만 유난히 밝다.' },
  { id: 'k28', name: '화분 이름표', spot: 'binul', desc: "'토마토 2호'. 빈울의 어느 창가에 꽂혀 있던 것." },
  { id: 'k29', name: '손으로 그린 지도', spot: 'binul', desc: "섬을 그린 지도. 깊은목 자리에 '가지 말 것'이 세 번 적혀 있다." },
  { id: 'k30', name: '일기장 한 장', spot: 'binul', lump: true, desc: "'오늘 1위가 됐다. 내일이면 집에 간다.' 날짜는 없다. 종이가 진액에 젖어 무겁다." },

  // ---------------------------------------------------------------- 소금무덤 해안
  { id: 'k31', name: '구명조끼 끈', spot: 'coast', desc: '색이 다 바래 회색이 된 끈. 버클이 잠겨 있다.' },
  { id: 'k32', name: '소금 앉은 운동화', spot: 'coast', desc: '하얀 결정이 껍질처럼 앉았다. 끈은 단단히 묶여 있다.' },
  { id: 'k33', name: '방수 시계', spot: 'coast', desc: '100 m 방수. 바다는 그보다 깊었다.' },
  { id: 'k34', name: '조개 방울 목걸이', spot: 'coast', delivery: 'D03',
    desc: '염막 사람들이 식구에게 걸어 주는 조개 방울. 낙과의 목에 걸려 있었다. 원래 주인의 집이 있을 것이다.' },
  { id: 'k35', name: '반쯤 쓴 문자', spot: 'coast', delivery: 'D04',
    desc: "방수팩 속 휴대폰. 받는 사람 '형'. '형 나 지금 출발' 전송되지 않은 채 화면에 남아 있다. 그 형이 이 섬 어딘가에 있을지도 모른다." },
  { id: 'k36', name: '플라스틱 명찰', spot: 'coast', desc: "'안녕하세요, 저는 ○○입니다.' 이름 칸이 소금물에 번졌다." },
  { id: 'k37', name: '선글라스', spot: 'coast', desc: '한쪽 다리가 부러졌다.' },
  { id: 'k38', name: '낚시 찌', spot: 'coast', desc: '낙과의 물건인지 원주민의 물건인지 알 수 없다.' },
  { id: 'k39', name: '카드 지갑', spot: 'coast', desc: '카드 넉 장. 이 섬에서는 어디에도 쓸 수 없다.' },
  { id: 'k40', name: '진주 모양 머리핀', spot: 'coast', lump: true, desc: '플라스틱 머리핀. 진주알 하나가 진액 덩이로 바뀌어 있다.' },

  // ---------------------------------------------------------------- 쇠울음골
  { id: 'k41', name: '안전모', spot: 'canyon', desc: '현장 이름이 적힌 흰 안전모. 녹물 자국이 흘러내렸다.' },
  { id: 'k42', name: '줄자', spot: 'canyon', desc: '5 m 줄자. 2 m 언저리에서 꺾여 다시 감기지 않는다.' },
  { id: 'k43', name: '광부 심지 상자', spot: 'canyon', delivery: 'D05',
    desc: '쇠울음 광부들이 쓰는 등잔 심지 상자. 뚜껑에 집안 표식이 새겨져 있다. 낙과의 주머니에서 나왔다.' },
  { id: 'k44', name: '작업 장갑', spot: 'canyon', desc: '오른손만 있다. 손가락 끝이 닳았다.' },
  { id: 'k45', name: '전자담배', spot: 'canyon', desc: '전원이 들어오지 않는다. 박하 냄새가 희미하다.' },
  { id: 'k46', name: '계약서 사본', spot: 'canyon', desc: "'갑은 을에게…' 이하는 녹물에 번졌다. 서명란은 비어 있다." },
  { id: 'k47', name: '자동차 열쇠', spot: 'canyon', lump: true, desc: '리모컨 버튼이 닳았다. 차는 어디에도 없다. 열쇠고리에 진액 덩이가 매달려 있다.' },

  // ---------------------------------------------------------------- 젖은 성소 숲
  { id: 'k48', name: '젖은 성경책', spot: 'forest', desc: '불어서 한 덩어리가 된 책. 펼쳐지는 곳이 한 군데뿐이다.' },
  { id: 'k49', name: '곰팡이 핀 우비', spot: 'forest', desc: '원래 색을 알 수 없다. 모자 끈이 단단히 묶여 있다.' },
  { id: 'k50', name: '음성 녹음기', spot: 'forest', desc: '버튼을 누르면 빗소리만 3초 나온다.' },
  { id: 'k51', name: '염주', spot: 'forest', desc: '알 하나가 빠졌다. 빠진 자리를 세다 멈춘 손때가 있다.' },
  { id: 'k52', name: '목발', spot: 'forest', lump: true, desc: '알루미늄 목발 한 짝. 높이를 가장 낮게 맞춰 두었다. 고무 받침 속에 진액 덩이가 차 있다.' },

  // ---------------------------------------------------------------- 재눈 고원 (얼어붙은 낙과의 숲, 빙막 근처)
  { id: 'k53', name: '그림이 든 지갑', spot: 'frozen', delivery: 'D06',
    desc: "지갑 속에 접힌 크레용 그림. '아빠 힘내' 글씨가 삐뚤다. 빙막 어딘가에 이 지갑의 주인이 있다." },
  { id: 'k54', name: '털모자', spot: 'frozen', desc: '방울이 떨어진 털모자. 안쪽이 아직 따뜻한 것 같다.' },
  { id: 'k55', name: '빈 라면 봉지', spot: 'frozen', desc: '빈 봉지가 반듯하게 접혀 있다. 누군가 나눠 먹었다.' },
  { id: 'k56', name: '식은 핫팩', spot: 'frozen', desc: '흔들어도 데워지지 않는다.' },
  { id: 'k57', name: '얼어붙은 휴대폰', spot: 'frozen', desc: '얼음 속에 반쯤 박혀 있다. 잠금화면은 바다 사진이다.' },
  { id: 'k58', name: '수면 양말', spot: 'frozen', desc: '새것이다. 포장도 뜯지 않았다.' },
  { id: 'k59', name: '흰 킹', spot: 'frozen', lump: true, desc: '체스 말 하나. 판과 다른 말들은 없다. 왕관 끝에 진액이 맺혀 굳었다.' },

  // ---------------------------------------------------------------- 깊은목 테두리
  { id: 'k60', name: '종이 번호표', spot: 'rim',
    desc: "'0416'. 마름의 접수 번호는 귀하의 0417에서 시작한 줄 알았다." },
];

export const KEEPSAKE_BY_ID = Object.fromEntries(KEEPSAKES.map((k) => [k.id, k]));

/**
 * 배치 앵커: 각 spot 종류의 원반 [x, z, r]. collect.js가 결정론적 난수로 안쪽 빈 땅을 고른다.
 * 'crater'는 heightfield가 CRATERS를 내보내면 그 구덩이 가장자리를 우선 쓴다.
 */
export const KEEPSAKE_SPOTS = {
  wreck: [[-260, 360, 16]],
  crater: [[-360, 400, 70], [-470, 460, 90], [-410, 560, 60], [-560, 420, 60], [-300, 470, 50]],
  binul: [[-560, 600, 70]],
  coast: [[430, 660, 45], [520, 760, 40], [880, 830, 35], [600, 600, 50]],
  canyon: [[700, -160, 30], [760, -380, 40], [620, -280, 45]],
  forest: [[-400, -250, 40], [-640, -360, 50], [-560, -260, 40]],
  frozen: [[-60, -480, 45], [-110, -600, 40], [40, -560, 45]],
  rim: [[0, 190, 22], [-130, 120, 22], [130, -120, 22]],
};

/** 유품 한 점을 주울 때 진액 (탐험 보상, GDD 6 '유품 줍기'). lump 유품은 진액 덩이 1개를 더 준다. */
export const KEEPSAKE_ESSENCE = 15;

// ======================================================================== 유품 전달 D01~D06
/**
 * sid: 전달 번호 D01~D06. 이야기 유품(letters.js RELICS, 플래그 'relic.S0x.given')과는 다른 물건이다.
 *  같은 물건이 생기면 그 전달에 storyRelic: 'S0x'를 적는다. 지금은 하나도 없다.
 * village: 선호 마을 키 목록(villages 시스템의 키. 개조 전 키는 별칭으로 둔다).
 * fallback: 마을 데이터가 없을 때 쓰는 좌표 {x, z, r} (마을 중심). 이때는 마을 중심 화덕 앞에서 전달한다.
 * owner: 받는 사람 이름 (집 거주자 이름이 있으면 그 이름을 쓴다)
 * native: 원주민 집이면 true (신뢰 보상, 원주민 말투)
 * reward: { salt, memory(bool: stats.regainMemory), trust: { village, pts } }
 */
export const DELIVERIES = [
  {
    sid: 'D01', keepsake: 'k19', title: '야간조의 사원증', village: ['bingmak', 'gimseorim'], fallback: { x: -120, z: -640, r: 40 },
    owner: '김태성', native: false, reward: { salt: 30, memory: true },
    note: '빙막 피난민 중에 물류센터에서 일하던 사람이 있다고 한다.',
    give: ['…이거, 내 거네요.', '야간조 끝나고 타던 막차였어요. 여기선 아무도 출근을 안 하는데.', '그래도 못 버리겠네. 고마워요.'],
  },
  {
    sid: 'D02', keepsake: 'k25', title: '독서실 출입카드', village: ['bingmak', 'gimseorim'], fallback: { x: -120, z: -640, r: 40 },
    owner: '여은서', native: false, reward: { salt: 25, memory: true },
    note: '빙막에 밤마다 독서실 문 닫을 때까지 있다가 막차를 타던 학생이 있다고 한다.',
    give: ['그거 제 출입카드예요.', '독서실이 0시에 닫아서 늘 막차를 탔어요. 이제 공부할 일도 없는데.', '이상하죠. 그래도 받으니까 숨이 좀 쉬어져요.'],
  },
  {
    sid: 'D03', keepsake: 'k34', title: '조개 방울', village: ['yeommak', 'mulbi'], fallback: { x: 640, z: 700, r: 40 },
    owner: '염막 사람', native: true, reward: { salt: 40, memory: false, trust: { village: 'yeommak', pts: 35 } },
    note: '염막의 어느 집에서 식구에게 걸어 준 방울이다. 집마다 생김새가 다르다.',
    give: ['…우리 집 방울이다.', '물에 빠진 낙과를 건지던 날, 우리 애가 그 사람 목에 걸어 줬지.', '둘 다 돌아오진 못했다. 돌려줘서 고맙다.'],
  },
  {
    sid: 'D04', keepsake: 'k35', title: '형에게 가던 문자', village: ['bingmak', 'gimseorim'], fallback: { x: -120, z: -640, r: 40 },
    owner: '박선우', native: false, reward: { salt: 25, memory: true },
    note: '빙막의 박선우가 같은 막차에 탔던 동생을 찾고 있다고 한다.',
    give: ['동생 거예요.', '지금 출발한다고 나한테 보내려 했구나. 그 문자 기다리다 나도 막차를 탔어요.', '이건 제가 들고 있을게요. 이제는 받은 셈 치려고요.'],
  },
  {
    sid: 'D05', keepsake: 'k43', title: '광부의 심지 상자', village: ['soeul', 'guriul'], fallback: { x: 520, z: -220, r: 40 },
    owner: '쇠울음 광부', native: true, reward: { salt: 40, memory: false, trust: { village: 'soeul', pts: 35 } },
    note: '뚜껑의 집안 표식과 같은 표식을 단 집이 쇠울음에 있다.',
    give: ['우리 집 표식이군.', '갱도에서 낙과 하나를 업고 나오다 놓친 거다.', '…가져가라. 소금이다. 다음엔 네가 업혀 나오지 마라.'],
  },
  {
    sid: 'D06', keepsake: 'k53', title: '아빠 힘내', village: ['bingmak', 'gimseorim'], fallback: { x: -120, z: -640, r: 40 },
    owner: '최동민', native: false, reward: { salt: 30, memory: true },
    note: '빙막 어딘가에 지갑을 잃어버린 아버지가 있다.',
    give: ['…이거 어디서 났어요.', '아빠 힘내, 래요. 그 애는 아직 거기서 기다리고 있겠죠.', '고마워요. 오늘은 좀 버틸 수 있겠네.'],
  },
];

export const DELIVERY_BY_SID = Object.fromEntries(DELIVERIES.map((d) => [d.sid, d]));
export const DELIVERY_BY_KEEPSAKE = Object.fromEntries(DELIVERIES.map((d) => [d.keepsake, d]));

/** 옛 세이브의 전달 번호(이야기 유품과 겹치던 S01~S06) → 새 번호. */
export const LEGACY_DELIVERY_SID = { S01: 'D01', S02: 'D02', S03: 'D03', S04: 'D04', S05: 'D05', S06: 'D06' };

/**
 * 옛 세이브를 새 전달 번호로 옮긴다. 순수 함수(state만 고친다). delivery.js _load에서 가방 복원 전에 부른다.
 *  - state.deliveries['S0x'] → state.deliveries['D0x']
 *  - flags['delivery.S0x'] → flags['delivery.D0x'] (옛 플래그는 지운다. 'relic.S0x.given'은 이야기 쪽이라 건드리지 않는다)
 *  - 가방(state.bag)의 sid/id 'S0x' 유품 항목 → 'D0x'
 *  - 옛 교차 연결이 닫아 버린 항목(deliveries.S0x === 'done'인데 delivery.S0x 플래그가 없음)은 실제로 전달한 적이 없으므로
 *    기록을 지운다. 그러면 가방 복원(collect.keepsakeIds)이 그 유품을 다시 가방에 넣는다.
 * 이미 옮긴 세이브는 바뀌지 않는다. 바뀐 것이 있으면 true.
 */
export function migrateDeliverySave(state) {
  if (!state || typeof state !== 'object') return false;
  let changed = false;
  const flags = state.flags && typeof state.flags === 'object' ? state.flags : null;
  const dl = state.deliveries && typeof state.deliveries === 'object' ? state.deliveries : null;
  for (const [oldId, newId] of Object.entries(LEGACY_DELIVERY_SID)) {
    const oldFlag = 'delivery.' + oldId, newFlag = 'delivery.' + newId;
    const handed = !!(flags && flags[oldFlag]);
    if (dl && oldId in dl) {
      const v = dl[oldId];
      delete dl[oldId];
      const keep = v === 'done' ? handed : !!v;
      if (keep && !(newId in dl)) dl[newId] = v;
      changed = true;
    }
    if (flags && oldFlag in flags) {
      if (flags[oldFlag] && !flags[newFlag]) flags[newFlag] = flags[oldFlag];
      delete flags[oldFlag];
      changed = true;
    }
  }
  if (Array.isArray(state.bag)) {
    for (const it of state.bag) {
      if (!it || !it.sid) continue;
      const newId = LEGACY_DELIVERY_SID[it.sid];
      if (!newId) continue;
      if (it.id === it.sid) it.id = newId;
      it.sid = newId;
      changed = true;
    }
    // 옛 번호와 새 번호가 둘 다 있던 세이브: 같은 항목이 두 번 남지 않게 한다
    const seen = new Set();
    const before = state.bag.length;
    state.bag = state.bag.filter((it) => { if (!it || !it.sid) return true; if (seen.has(it.sid)) return false; seen.add(it.sid); return true; });
    if (state.bag.length !== before) changed = true;
  }
  return changed;
}

/** 잘못 찾아간 집의 반응 (낙과 / 원주민 말투) */
export const WRONG_HOUSE = {
  fallen: ['우리 거 아니에요.', '그건 다른 집 물건 같은데요.', '여기 아니에요. 미안해요.'],
  native: ['모르는 물건이다.', '우리 집 것이 아니다.', '낙과 물건은 낙과한테 물어라.'],
};

// ======================================================================== 채집 재료 (GDD 11.5, 6)
/**
 * item: 'salt'는 원주민 화폐(stats.addSalt), 그 외는 state.items의 재료 키.
 * amount: [최소, 최대]. regions: { regionId: 개수 }.
 */
export const GATHER_TYPES = [
  { key: 'salt', name: '소금 결정', item: 'salt', amount: [2, 4], pinch: 0.35, regions: { 0: 4, 1: 16, 2: 4 }, color: '#c9c6bb' },
  { key: 'scrap', name: '고철', item: 'scrap', amount: [1, 2], regions: { 0: 12, 2: 16, 4: 4 }, color: '#6e5a4c' },
  { key: 'herb', name: '약초', item: 'herb', amount: [1, 2], regions: { 0: 6, 1: 8, 3: 18 }, color: '#5d7a63' },
  { key: 'ice', name: '재얼음', item: 'iceShard', amount: [1, 1], regions: { 4: 16 }, color: '#9aa3ad' },
];
export const GATHER_BY_KEY = Object.fromEntries(GATHER_TYPES.map((t) => [t.key, t]));

/** 재료 키 → 표시 이름 (HUD 알림) */
export const MATERIAL_NAMES = { salt: '소금', scrap: '고철', herb: '약초', iceShard: '재얼음', saltPinch: '소금 한 줌', essenceLump: '진액 덩이' };

/**
 * 전작 화물 표. 개조 전 화면 코드가 이 이름을 import하므로 빈 표로 남긴다.
 * 낙과에는 화물이 없다(유품 전달은 DELIVERIES).
 */
export const CARGO = {};
