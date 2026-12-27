// 손으로 정하는 목록: 길 계획(ROAD_PLAN)과 탐험 장소(SEEDS). tools/pois.gen.mjs 가 읽어 실제 지형에 맞춘다.
// 좌표는 m (+x 동, −z 북).

/** 길: via = 거쳐 갈 점들 [x, z]. y0/y1 = 양 끝 높이(마을·터 스탬프 높이에 맞춘다). ends = 양 끝 이름(이정표 글). tail = 찾은 길 끝에 그대로 잇는 점들 [x, z, y]. */
export const ROAD_PLAN = [
  { id: 'owField', ends: ['착지점', '빈울'], name: '들판길', via: [[-331, 361], [-490, 540]], y0: 135, y1: 22 },
  { id: 'owCoast', ends: ['빈울', '염막'], name: '해안길', via: [[-472, 612], [480, 618], [562, 690]], y0: 22, y1: 4 },
  { id: 'owCanyon', ends: ['해안길', '과심석 갱도'], name: '협곡길', via: [[480, 618], [650, 226], [636, 150], [628, 90], [624, 30], [628, -20], [650, -40], [660, -62], [670, -74], [684, -94], [690, -108], [696, -126], [698, -144]], y1: 120, opts: { smooth: false, G: 6 } },
  { id: 'owForest', ends: ['착지점', '이끼사원'], name: '숲길', via: [[-328, 296], [-462, -148]], y0: 135, y1: 50 },
  { id: 'owSnow', ends: ['이끼사원', '빙막'], name: '고원길', via: [[-446, -228], [-402, -238], [-170, -591]], y0: 50, y1: 240 },
  { id: 'owRim', ends: ['빙막', '깊은목 테두리'], name: '테두리길', via: [[-62, -600], [0, -186]], y0: 240, y1: 330 },
  { id: 'owBeacon1', ends: ['빈울', '봉화탑 1'], name: '서쪽 봉화길', via: [[-640, 560], [-748, 359]], y0: 22, y1: 77.5, opts: { G: 1.2 },
    tail: [[-763, 366, 84.5], [-772, 376, 90], [-769, 390, 95], [-754, 392, 95], [-744, 384, 95]] }, // 탑을 서쪽으로 돌아 계단 앞(동쪽)까지. 곧장 이으면 탑을 가로지른다
];

/**
 * 탐험 장소. [x, z]는 "이 근처"라는 뜻이고, 생성기가 조건(평지·물 위·마을과 쉼터 밖·걸어서 닿음)에 맞는 가장 가까운 칸으로 옮긴다.
 * 공통: type, name, at, region(기대 지역. 다르면 생성기가 실패로 알린다), lv(권장 레벨 보정), reward(보상 덮어쓰기)
 *   camp   : foes [[종류, 수]…], elite [종류, [접사…]]
 *   chest  : guard [[종류, 수]…] (지키는 적) 또는 glide: true (걸어서는 못 가는 자리. 근처 높은 곳에서 뛰어 활공한다)
 *   ruin   : reward 에 weapon | armor | charm 하나가 꼭 들어간다. guard 는 선택
 *   boss   : boss { kind, name, affixes[2], mul(레벨 배율: 체력과 피해), hp(체력만 더 곱한다), scale, adds }
 *   vista  : 없음(주변 장소를 지도에 밝힌다)
 *   shrine : trial { mode: 'waves'(제한 시간 안에 모두 처치) | 'nohit'(한 대도 맞지 않고 모두 처치), time, waves [[[종류, 수]…]…] }
 *            goal 을 적으면 처치 대신 다른 일을 겨룬다(mode 는 'waves'로 두어 제한 시간을 쓴다):
 *              'braziers' = 제단의 화로 넷에 모두 불을 붙이고 hold 초를 지킨다. 맞으면 하나가 꺼진다. waves 는 방해하러 나오는 적.
 *              'rings'    = 활공으로 고리 rings [[x, y, z]…]를 차례로 지난다. vent = 떠오를 바람. 활공할 수 없으면 waves 로 대신한다.
 *            leaveR = 제단에서 이만큼 멀어지면 실패(안 적으면 45)
 * 야영지는 절반 이상이 그 지역 토박이(data/pois.js NATIVE_KINDS)여야 하고, 정예·우두머리의 접사는 affixAllowed 를 지켜야 한다.
 */
export const SEEDS = [
  // ------------------------------------------------------------------ 0 낙과 들판 (11)
  { type: 'vista', name: '들판 한가운데 언덕', at: [-430, 300], region: 0 },
  { type: 'chest', name: '객차 화물 상자', at: [-244, 488], region: 0, guard: [['chaff', 3]], reward: { items: [['scrap', 4], ['tonic', 1]] } },
  { type: 'ruin', name: '무너진 신호소', at: [-40, 440], region: 0, guard: [['chaff', 2], ['unripe', 1]], reward: { weapon: 'daggers' } },
  { type: 'camp', name: '북쪽 들머리 야영지', at: [-484, 116], region: 0, foes: [['chaff', 3], ['shell', 1]], elite: ['shell', ['sturdy']], reward: { items: [['herb', 3], ['flaskShard', 1]] } },
  { type: 'camp', name: '남쪽 둔덕 야영지', at: [-88, 644], region: 0, foes: [['chaff', 4], ['unripe', 1]], elite: ['unripe', ['volatile']], reward: { items: [['scrap', 5], ['emberPot', 2]] } },
  { type: 'shrine', name: '들판 도전 제단', at: [-328, 716], region: 0, trial: { mode: 'waves', time: 90, waves: [[['chaff', 4]], [['chaff', 3], ['shell', 1]], [['shell', 2], ['unripe', 1]]] }, reward: { items: [['whetstone', 2], ['coreStone', 1]] } },
  { type: 'boss', name: '녹슨 선임병의 자리', at: [-592, 248], region: 0, rec: 7, boss: { kind: 'shell', name: '녹슨 선임병', affixes: ['sturdy', 'command'], mul: 1.5, hp: 2.8, scale: 1.4, adds: [['chaff', 3]] }, reward: { weapon: 'spear', items: [['coreStone', 1]] } },
  { type: 'ruin', name: '남쪽 물가 옛터', at: [-400, 800], region: 0, reward: { charm: 'rusty_nail', items: [['herb', 3]] } },
  { type: 'chest', name: '서쪽 벼랑 상자', at: [-784, 464], region: 0, guard: [['shell', 2]], reward: { items: [['saltPinch', 4], ['scrap', 3]] } },
  { type: 'vista', name: '서쪽 끝 바위', at: [-844, 224], region: 0 },
  { type: 'chest', name: '바람골 상자', at: [-150, 760], region: 0, guard: [['unripe', 2], ['chaff', 2]], reward: { items: [['flaskShard', 1], ['essenceLump', 1]] } },
  // ------------------------------------------------------------------ 1 소금무덤 해안 (10)
  { type: 'camp', name: '갯바위 야영지', at: [476, 296], region: 1, foes: [['crab', 3], ['chaff', 2]], elite: ['crab', ['swift']], reward: { items: [['herb', 4], ['saltPinch', 4]] } },
  { type: 'boss', name: '큰집게의 갯벌', at: [200, 500], region: 1, boss: { kind: 'crab', name: '큰집게', affixes: ['sturdy', 'swift'], mul: 1.5, hp: 2.8, scale: 1.55, adds: [['crab', 2]] }, reward: { armor: 'crabshell', items: [['coreStone', 1]] } },
  { type: 'camp', name: '동쪽 모래톱 야영지', at: [728, 260], region: 1, foes: [['crab', 3], ['hunter', 1], ['chaff', 1]], elite: ['crab', ['swift']], reward: { items: [['whetstone', 1], ['scrap', 5]] } },
  { type: 'shrine', name: '소금 도전 제단', at: [116, 752], region: 1, trial: { mode: 'nohit', time: 0, waves: [[['crab', 2], ['chaff', 2]], [['unripe', 2], ['crab', 1]]] }, reward: { items: [['coreStone', 1], ['tonic', 2]] } },
  { type: 'chest', name: '갯벌 한가운데 상자', at: [560, 452], region: 1, guard: [['crab', 2], ['unripe', 1]], reward: { weapon: 'harpoon', items: [['saltPinch', 3]] } },
  { type: 'ruin', name: '소금 창고 옛터', at: [212, 716], region: 1, guard: [['chaff', 3]], reward: { weapon: 'sickle' } },
  { type: 'vista', name: '해안 절벽 전망 지점', at: [236, 236], region: null },
  { type: 'chest', name: '절벽 밑 상자', at: [380, 380], region: null, snap: 140, guard: [['shell', 2], ['crab', 1]], reward: { items: [['flaskShard', 1], ['whetstone', 1]] } },
  { type: 'ruin', name: '등대지기 초소', at: [788, 344], region: 1, reward: { charm: 'harpoon_tip', items: [['oilCan', 2]] } },
  { type: 'camp', name: '남쪽 곶 야영지', at: [104, 860], region: 1, foes: [['crab', 3], ['unripe', 1], ['chaff', 1]], elite: ['shell', ['command']], reward: { items: [['essenceLump', 1], ['herb', 3]] } },
  // ------------------------------------------------------------------ 2 쇠울음골 (12)
  { type: 'camp', name: '서쪽 고원 야영지', at: [272, -376], region: 2, foes: [['mole', 3], ['hunter', 1], ['chaff', 2]], elite: ['mole', ['swift']], reward: { items: [['scrap', 6], ['coreStone', 1]] } },
  { type: 'camp', name: '벼랑 위 야영지', at: [356, -40], region: 2, foes: [['mole', 3], ['shell', 1], ['chaff', 1]], elite: ['shell', ['volatile']], reward: { items: [['whetstone', 2], ['scrap', 4]] } },
  { type: 'shrine', name: '쇠울음 도전 제단', at: [632, -520], region: 2, trial: { mode: 'waves', time: 110, waves: [[['shell', 3]], [['mole', 2], ['chaff', 3]], [['hunter', 1], ['shell', 2]]] }, reward: { items: [['coreStone', 2], ['whetstone', 1]] } },
  { type: 'ruin', name: '버려진 제련소', at: [236, -256], region: 2, guard: [['shell', 2]], reward: { weapon: 'axe' } },
  { type: 'boss', name: '단맛패 두목의 천막', at: [500, -436], region: 2, boss: { kind: 'hunter', name: '단맛패 두목', affixes: ['swift', 'sturdy'], mul: 1.4, hp: 2.6, scale: 1.25, adds: [['shell', 2]] }, reward: { weapon: 'chain', items: [['coreStone', 1]] } },
  { type: 'vista', name: '동쪽 고원 끝', at: [812, -256], region: 2 },
  { type: 'chest', name: '서쪽 고원 끝 상자', at: [280, -456], region: 2, glide: true, reward: { items: [['coreStone', 1], ['scrap', 4]] } },
  { type: 'chest', name: '틈새골 상자', at: [560, 96], region: 2, glide: true, reward: { items: [['flaskShard', 1], ['emberPot', 2]] } },
  { type: 'chest', name: '동쪽 바닥 상자', at: [832, -80], region: 2, glide: true, reward: { items: [['essenceLumpBig', 1], ['scrap', 4]] } },
  { type: 'ruin', name: '물가 광부 숙소', at: [656, -628], region: 2, reward: { charm: 'ember_tooth', items: [['scrap', 5]] } },
  { type: 'chest', name: '동쪽 어귀 상자', at: [764, 140], region: null, snap: 160, guard: [['mole', 1], ['chaff', 3]], reward: { items: [['whetstone', 1], ['herb', 3]] } },
  { type: 'vista', name: '고원 한가운데 돌무지', at: [420, -150], region: 2 },
  // ------------------------------------------------------------------ 3 젖은 성소 숲 (11)
  { type: 'camp', name: '숲 남쪽 야영지', at: [-736, 68], region: 3, foes: [['pilgrim', 2], ['chaff', 1]], elite: ['shell', ['swift']], reward: { items: [['herb', 5], ['tonic', 1]] } },
  { type: 'ruin', name: '가라앉은 예배터', at: [-472, -592], region: 3, guard: [['pilgrim', 2]], reward: { weapon: 'greatsword' } },
  { type: 'vista', name: '숲 지붕 전망 지점', at: [-604, -340], region: 3 },
  { type: 'vista', name: '순례자 능선', at: [-316, -124], region: null },
  { type: 'shrine', name: '젖은 도전 제단', at: [-580, -664], region: 3, trial: { mode: 'waves', goal: 'braziers', time: 100, hold: 8, waves: [[['pilgrim', 1], ['chaff', 2]], [['deer', 1], ['chaff', 1]]] }, reward: { items: [['coreStone', 2], ['echoShard', 1]] } },
  { type: 'chest', name: '이끼 낀 상자', at: [-580, -100], region: 3, guard: [['pilgrim', 1], ['chaff', 3]], reward: { items: [['herb', 4], ['oilCan', 2]] } },
  { type: 'camp', name: '숲 북쪽 야영지', at: [-364, -544], region: 3, foes: [['pilgrim', 2], ['shell', 2]], elite: ['deer', ['sturdy']], reward: { items: [['coreStone', 1], ['herb', 4]] } },
  { type: 'chest', name: '서쪽 늪 상자', at: [-808, -376], region: 3, guard: [['deer', 1], ['chaff', 2]], reward: { items: [['flaskShard', 1], ['tonic', 2]] } },
  { type: 'ruin', name: '서쪽 끝 돌집', at: [-868, -64], region: 3, reward: { charm: 'moss_pouch', items: [['herb', 4]] } },
  { type: 'boss', name: '큰뿔의 빈터', at: [-544, -508], region: 3, boss: { kind: 'deer', name: '짓무른 큰뿔', affixes: ['shield', 'swift'], mul: 1.4, hp: 2.6, scale: 1.5, adds: [['pilgrim', 2]] }, reward: { armor: 'mosshide', items: [['coreStone', 1]] } },
  { type: 'chest', name: '뿌리 밑 상자', at: [-868, 116], region: 3, guard: [['chaff', 3], ['pilgrim', 1]], reward: { items: [['essenceLumpBig', 1], ['herb', 3]] } },
  // ------------------------------------------------------------------ 4 재눈 고원 (9)
  { type: 'camp', name: '고원 서쪽 야영지', at: [-344, -776], region: 4, foes: [['wolf', 3], ['shell', 2]], elite: ['shell', ['command']], reward: { items: [['iceShard', 5], ['coreStone', 1]] } },
  { type: 'vista', name: '얼음 능선', at: [-232, -424], region: null },
  { type: 'chest', name: '눈 처마 상자', at: [120, -592], region: 4, glide: true, reward: { items: [['iceShard', 4], ['flaskShard', 1]] } },
  { type: 'ruin', name: '눈에 묻힌 초소', at: [-184, -712], region: 4, guard: [['wolf', 2]], reward: { charm: 'lamp_wick', items: [['iceShard', 4], ['oilCan', 2]] } },
  { type: 'boss', name: '흰눈썹의 굴', at: [-24, -824], region: 4, boss: { kind: 'wolf', name: '흰눈썹', affixes: ['command', 'plate'], mul: 1.5, hp: 3.0, scale: 1.5, adds: [['wolf', 3]] }, reward: { armor: 'wolfpelt', items: [['coreStone', 2]] } },
  { type: 'shrine', name: '재눈 도전 제단', at: [40, -600], region: 4, trial: { mode: 'waves', goal: 'rings', time: 120, leaveR: 260, vent: 'vent10', rings: [[14, 318, -642], [80, 319, -688], [146, 311, -670], [170, 302, -612], [138, 294, -556], [86, 286, -580]], waves: [[['wolf', 3]], [['shell', 2], ['wolf', 2]], [['hunter', 1], ['deer', 1], ['wolf', 2]]] }, reward: { items: [['coreStone', 2], ['iceShard', 4]] } },
  { type: 'camp', name: '고원 동쪽 야영지', at: [104, -760], region: 4, foes: [['wolf', 3], ['deer', 1], ['hunter', 1]], elite: ['wolf', ['swift']], reward: { items: [['whetstone', 2], ['iceShard', 4]] } },
  { type: 'chest', name: '얼음 틈 상자', at: [-300, -620], region: 4, guard: [['wolf', 3]], reward: { items: [['iceShard', 5], ['tonic', 2]] } },
  { type: 'vista', name: '북쪽 끝 벼랑', at: [-60, -900], region: 4 },
  // ------------------------------------------------------------------ 5 깊은목 (6) — 테두리 길 위
  { type: 'vista', name: '테두리 서쪽 끝', at: [-184, 8], region: 5 },
  { type: 'vista', name: '착지점이 보이는 테두리', at: [-132, 136], region: 5 },
  { type: 'camp', name: '테두리 동쪽 야영지', at: [176, 44], region: 5, flat: 8, foes: [['wolf', 2], ['hunter', 1], ['shell', 1]], elite: ['pilgrim', ['sturdy']], reward: { items: [['coreStone', 2], ['echoShard', 1]] } },
  { type: 'boss', name: '이름 없는 거둠이의 자리', at: [-76, -172], region: 5, flat: 8, boss: { kind: 'reaper', name: '이름 없는 거둠이', affixes: ['plate', 'volatile'], mul: 1.15, hp: 1.6, scale: 1.2, adds: [] }, reward: { weapon: 'mace', items: [['coreStone', 2]] } },
  { type: 'shrine', name: '테두리 도전 제단', at: [128, 128], region: 5, flat: 8, trial: { mode: 'waves', time: 120, waves: [[['shell', 3], ['chaff', 3]], [['pilgrim', 2], ['wolf', 2]], [['hunter', 2], ['shell', 2]]] }, reward: { items: [['coreStone', 3], ['echoShard', 1]] } },
  { type: 'chest', name: '테두리 남쪽 상자', at: [-110, 150], region: 5, guard: [['shell', 2], ['wolf', 2]], reward: { items: [['essenceLumpBig', 1], ['coreStone', 1]] } },
];

/**
 * 솟는 바람(자유 탐험): 지역마다 둘. 쉼터에서 달려서 30초 안에 닿는 자리에 두고, 꼭대기에서 활공하면 주변 장소로 이어진다.
 * at = 가운데 [x, z] (옮기지 않는다. 규칙에 어긋나면 생성기가 실패로 알린다), h = 기둥 높이, r = 반지름, s = 가운데에서 떠오르는 속도(m/s).
 * r 은 10으로 둔다: 활공 중에는 기둥이 가운데로 끌어당기는데(가장자리에서 1.2 × r m/s) 12부터는 나가려 해도 붙잡힌다(실측: 10이면 어느 쪽으로든 6초 안).
 * 규칙: 아레나·마을·길 밖, 쉼터 중심에서 25 m + r 밖, 장소에서 34 m 밖, 꼭대기 420 m 아래, 기둥 안에 솟은 땅이 없다.
 * exit: true 는 골짜기에서 나오는 바람이다. 지역마다 둘이라는 수에 들지 않고, 좁은 틈이라 기둥 가장자리에 벽이 걸쳐도 된다. 번호(ventNN)가 밀리지 않게 늘 끝에 붙인다.
 */
export const VENT_SEEDS = [
  { at: [-328, 440], region: 0, h: 110, r: 10, s: 12 }, // 첫 흰 등·선별장 문
  { at: [-540, 492], region: 0, h: 100, r: 10, s: 12 }, // 빈울 북쪽
  { at: [544, 700], region: 1, h: 120, r: 10, s: 12 },  // 염막과 소금 갯벌 사이
  { at: [760, 740], region: 1, h: 130, r: 10, s: 12 }, // 부두 끝(불지기 등대에서 건너오는 길목)
  { at: [612, -224], region: 2, h: 200, r: 10, s: 13 }, // 쇠울음 광산촌 동쪽 벼랑 밑(골짜기를 벗어나는 길)
  { at: [700, -360], region: 2, h: 100, r: 10, s: 12 }, // 장부의 문 서쪽
  { at: [-616, -208], region: 3, h: 110, r: 10, s: 12 }, // 이끼사원 서쪽
  { at: [-444, -292], region: 3, h: 110, r: 10, s: 12 }, // 순례자 길
  { at: [-144, -720], region: 4, h: 90, r: 10, s: 12 }, // 빙막 북쪽
  { at: [14, -642], region: 4, h: 88, r: 10, s: 12 },   // 재눈 도전 제단 곁(고리 시험의 출발점)
  { at: [44, 174], region: 5, h: 84, r: 10, s: 12 },    // 끝불 오두막 위 테두리
  { at: [60, -170], region: 5, h: 84, r: 10, s: 12 },   // 테두리길 끝
  // 골짜기에서 나오는 바람(exit): 걸어서는 나올 수 없는 웅덩이마다 하나. 빠짐없이 놓였는지는 tools/reach.check.mjs 가 본다.
  { at: [-26, -94], region: 5, h: 190, r: 10, s: 13, exit: true }, // 깊은목 그릇(북쪽 비탈)
  { at: [852, -152], region: 2, h: 160, r: 10, s: 13, exit: true }, // 동쪽 바닥 상자가 놓인 골짜기
  { at: [832, -192], region: 2, h: 160, r: 10, s: 13, exit: true }, // 그 북쪽 끝
  { at: [776, -185], region: 2, h: 160, r: 10, s: 13, exit: true }, // 그 서쪽 가지
  { at: [650, 0], region: 2, h: 140, r: 10, s: 13, exit: true }, // 협곡길 동쪽 골짜기 입구
  { at: [722, 2], region: 2, h: 150, r: 10, s: 13, exit: true }, // 그 안쪽
  { at: [788, 3], region: 2, h: 155, r: 10, s: 13, exit: true }, // 그 동쪽 끝
  { at: [864, -264], region: 2, h: 180, r: 10, s: 13, exit: true }, // 동쪽 벼랑 밑 틈
  { at: [434, -668], region: 2, h: 160, r: 10, s: 13, exit: true }, // 고원 동쪽 큰 골짜기
  { at: [304, -554], region: 4, h: 90, r: 10, s: 13, exit: true }, // 그 서쪽 위
  { at: [498, -700], region: 2, h: 130, r: 10, s: 13, exit: true }, // 그 북쪽 가지
  { at: [382, -694], region: 4, h: 90, r: 10, s: 13, exit: true }, // 그 북쪽 위
  { at: [367, -607], region: 2, h: 150, r: 10, s: 13, exit: true }, // 그 서쪽 가지
  { at: [550, -762], region: 2, h: 200, r: 10, s: 13, exit: true }, // 북쪽 바닷가 골짜기
  { at: [420, -408], region: 2, h: 165, r: 10, s: 13, exit: true }, // 서쪽 고원 밑 골짜기
  { at: [352, -418], region: 2, h: 160, r: 10, s: 13, exit: true }, // 그 가운데
  { at: [320, -417], region: 2, h: 160, r: 10, s: 13, exit: true }, // 그 서쪽
  { at: [260, -412], region: 2, h: 140, r: 10, s: 13, exit: true }, // 그 서쪽 끝
  { at: [574, -496], region: 2, h: 170, r: 10, s: 13, exit: true }, // 고원 한가운데 골짜기
  { at: [516, -554], region: 2, h: 170, r: 10, s: 13, exit: true }, // 그 북쪽 끝
  { at: [422, 20], region: 2, h: 140, r: 10, s: 13, exit: true }, // 협곡 서쪽 틈
  { at: [612, -16], region: 2, h: 140, r: 10, s: 13, exit: true }, // 협곡길 옆 틈
  { at: [564, -46], region: 2, h: 160, r: 10, s: 13, exit: true }, // 그 서쪽 틈
  { at: [454, 146], region: 2, h: 130, r: 10, s: 13, exit: true }, // 협곡 남서쪽 틈
  { at: [506, 148], region: 2, h: 120, r: 10, s: 13, exit: true }, // 그 동쪽
  { at: [78, -868], region: 4, h: 190, r: 10, s: 13, exit: true }, // 북쪽 끝 벼랑 밑. 꼭대기(397 m)에서 봉화탑 5(363 m)로 건너간다
];
