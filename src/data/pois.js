// 탐험 장소 표(docs/OPEN_WORLD_CONTENT.md). 순수 데이터: import 없음(지형·Node 도구·지도 화면이 그대로 읽는다).
// 자리(POIS·SIGNPOSTS·WAYSTONES·VENTS)는 tools/pois.gen.mjs 가 tools/pois.seeds.mjs 의 손 목록을 실제 지형에 맞춰 써 넣는다.
// 이름·적 구성·보상을 바꾸려면 seeds 를 고치고 생성기를 다시 돌린다.

/** 종류별 이름·지도 표식·색(지도 아이콘은 이 색 그대로, 빛기둥은 흰빛을 섞어 옅게 쓰고 버거운 곳이면 BEAM_TINT 로 바꾼다). */
export const POI_TYPES = {
  camp: { id: 'camp', label: '정예 야영지', icon: '⚑', color: '#b5533a', hint: '적을 모두 쓰러뜨리면 상자가 열린다.' },
  chest: { id: 'chest', label: '봉인 상자', icon: '▣', color: '#c9a24a', hint: '지키는 적을 쓰러뜨리거나, 높은 곳에서 활공해 닿는다.' },
  ruin: { id: 'ruin', label: '유적', icon: '∩', color: '#8fa7a0', hint: '안쪽 궤짝에 장비가 하나 들어 있다.' },
  boss: { id: 'boss', label: '숨은 우두머리', icon: '☠', color: '#a23a34', hint: '이름 붙은 강한 적이 자리를 지킨다.' },
  vista: { id: 'vista', label: '전망 지점', icon: '△', color: '#cfc8b4', hint: '둘러보면 주변 장소가 지도에 표시된다.' },
  shrine: { id: 'shrine', label: '도전 제단', icon: '◈', color: '#d98a3a', hint: '제단에 손을 대면 시험이 시작된다.' },
};
export const POI_TYPE_ORDER = ['camp', 'chest', 'ruin', 'boss', 'vista', 'shrine'];

/** 장소 밑을 고르는 터의 반지름(m). 지형(world/heightfield.js)이 읽는다. */
export const POI_PAD = { camp: 11, boss: 12, shrine: 10, ruin: 8, chest: 4, vista: 4 };

/** 지역별 권장 레벨 [아래, 위] (지도 화면용). 장소의 level 은 아래 값 + 종류 보정이다. */
export const REGION_LEVEL = [[1, 5], [4, 8], [7, 11], [10, 14], [13, 17], [16, 20]];

/** 지역 토박이(야영지 졸개의 절반 이상은 여기서 고른다. 생성기와 tools/explore.test.mjs 가 지킨다). */
export const NATIVE_KINDS = [['chaff', 'unripe'], ['crab', 'unripe'], ['mole'], ['pilgrim', 'deer'], ['wolf', 'deer', 'pilgrim'], ['pilgrim', 'wolf', 'deer', 'hunter']];

/** 규칙 수치 */
export const POI_RULES = {
  discoverR: 55,        // 이 안에 들어오면 발견
  spawnR: 75,           // 이 안에 들어오면 지키는 적이 나온다
  despawnR: 140,        // 싸우지 않는 채로 이만큼 멀어지면 거둔다
  campRearmRests: 3,    // 야영지: 소탕한 뒤 쉼터에서 이만큼 쉬면 적이 다시 모인다(상자 보상은 한 번뿐)
  shrineRearmRests: 3,  // 도전 제단: 통과한 뒤 쉼터에서 이만큼 쉬어야 다시 도전할 수 있다(보상은 repeatMul)
  bossRearmRests: 6,    // 숨은 우두머리: 다시 나오지만 고유 보상은 한 번뿐
  vistaRevealR: 380,    // 전망 지점이 밝히는 반지름
  beamShowR: 460,       // 빛기둥이 보이는 거리(전망 지점과 이미 발견한 곳)
  beamNearR: 150,       // 아직 모르는 곳의 빛기둥은 이 안에서만, 흐리게(beamDim) 보인다
  beamDim: 0.45,
  beamAmber: 2,         // 권장 레벨이 이만큼 높으면 호박색
  beamRed: 5,           // 이만큼 높으면 붉은색: 지금은 버거운 곳
  shardCoin: 10,        // 부적 조각 하나의 은화 값(의뢰 게시판과 같다). 더 채울 부적이 없을 때 대신 준다
  trialLeaveR: 45,      // 도전 제단에서 이만큼 멀어지면 실패(trial.leaveR 로 따로 적을 수 있다)
  ringR: 8,             // 고리 시험의 고리 반지름
  ringHitR: 11,         // 고리 가운데에서 이 안을 지나면 통과
  ventTop: 420,         // 솟는 바람 꼭대기의 상한(찬 공기 440 m 아래)
  tierMul: 0.12,        // 진행 단계(1~6)마다 경험치·은화 +12%
  repeatMul: 0.25,      // 다시 소탕했을 때의 경험치·은화 비율
  campHp: 1.5,          // 야영지에 모인 적의 체력 배율(피해·경험치는 그대로). 6체짜리 정예 야영지가 13초에 쓸려 나갔다
  campEliteHp: 1.5,     // 야영지 정예는 여기에 더 곱한다
  xpMul: 0.4,           // 표의 경험치에 곱한다(은화는 그대로). 장소 60% + 보스 4 + 처치 300회가 레벨 21쯤에 오게 맞춘 값(tools/openworld.test.mjs)
};

/** 진행 단계에 맞춘 경험치·은화. first=false 면 다시 소탕한 보상(적게). */
export function poiPayout(P, tier = 1, first = true) {
  const k = (1 + POI_RULES.tierMul * (Math.max(1, Math.min(6, tier | 0)) - 1)) * (first ? 1 : POI_RULES.repeatMul);
  return { xp: Math.round((P.reward?.xp || 0) * k * (POI_RULES.xpMul ?? 1)), coin: Math.round((P.reward?.coin || 0) * k) };
}

/** 빛기둥 색 단계: 0 = 제 색(권장 레벨이 지금 레벨 +1 이하), 1 = 호박색(+2~4), 2 = 붉은색(+5 이상). */
export const BEAM_TINT = [null, '#ffac20', '#ff2a1c'];
export function beamTier(level, playerLevel) {
  const gap = (level | 0) - Math.max(1, playerLevel | 0);
  return gap >= POI_RULES.beamRed ? 2 : gap >= POI_RULES.beamAmber ? 1 : 0;
}

/** 장소마다 조금씩 다른 크기(0.85~1.2). 터(POI_PAD) 밖으로 나가지 않게 종류마다 위를 막는다. 구조물·막는 덩어리·상호작용 거리가 함께 쓴다. */
const SCALE_RANGE = { camp: [0.88, 1.1], chest: [0.85, 1.2], ruin: [0.86, 1.05], boss: [0.94, 1.05], vista: [0.85, 1.2], shrine: [0.88, 1.1] };
export function poiScale(P) {
  const [a, b] = SCALE_RANGE[P?.type] || [1, 1];
  // 같은 종류의 차례(번호)로 고르게 흩는다(황금비): 이웃한 두 곳이 같은 크기가 되지 않는다
  const n = +String(P?.id || '').replace(/\D/g, '') || 0, t = (n * 0.618034 + 0.31) % 1;
  return Math.round((a + (b - a) * t) * 100) / 100;
}

/** 첫 소탕·첫 통과에 확정으로 주는 부적 조각을 고르는 차례(적 종류): 그곳의 토박이 → 함께 나오는 적 → 정예 → 그 지역의 다른 토박이. */
export function poiShardKinds(P) {
  const native = NATIVE_KINDS[P?.region] || [];
  const list = (P?.type === 'shrine' ? (P.trial?.waves || []).flat() : (P?.foes || [])).map((f) => f[0]);
  return [...new Set([...list.filter((k) => native.includes(k)), ...list, ...(P?.elite ? [P.elite[0]] : []), ...native])];
}

// <poi-table>
export const POIS = [
  {id: 'vista01', type: 'vista', name: '들판 한가운데 언덕', x: -484, z: 364, y: 53.4, region: 0, level: 1, reward: {xp: 40}},
  {id: 'chest01', type: 'chest', name: '객차 화물 상자', x: -244, z: 488, y: 20.6, region: 0, level: 2, guard: [['chaff', 3]], reward: {xp: 100, coin: 21, items: [['scrap', 4], ['tonic', 1]]}},
  {id: 'ruin01', type: 'ruin', name: '무너진 신호소', x: -40, z: 440, y: 39.6, region: 0, level: 2, guard: [['chaff', 2], ['unripe', 1]], reward: {xp: 130, coin: 14, weapon: 'daggers'}},
  {id: 'camp01', type: 'camp', name: '북쪽 들머리 야영지', x: -484, z: 116, y: 37.1, region: 0, level: 3, foes: [['chaff', 3], ['shell', 1]], elite: ['shell', ['sturdy']], reward: {xp: 240, coin: 32, items: [['herb', 3], ['flaskShard', 1]]}},
  {id: 'camp02', type: 'camp', name: '남쪽 둔덕 야영지', x: -80, z: 632, y: 43.2, region: 0, level: 3, foes: [['chaff', 4], ['unripe', 1]], elite: ['unripe', ['volatile']], reward: {xp: 240, coin: 32, items: [['scrap', 5], ['emberPot', 2]]}},
  {id: 'shrine01', type: 'shrine', name: '들판 도전 제단', x: -324, z: 716, y: 35.7, region: 0, level: 3, trial: {mode: 'waves', time: 90, waves: [[['chaff', 4]], [['chaff', 3], ['shell', 1]], [['shell', 2], ['unripe', 1]]]}, reward: {xp: 285, coin: 40, items: [['whetstone', 2], ['coreStone', 1]]}},
  {id: 'boss01', type: 'boss', name: '녹슨 선임병의 자리', x: -600, z: 224, y: 30.6, region: 0, level: 5, boss: {kind: 'shell', name: '녹슨 선임병', affixes: ['sturdy', 'command'], mul: 1.5, hp: 2.8, scale: 1.4, adds: [['chaff', 3]]}, reward: {xp: 750, coin: 100, weapon: 'spear', items: [['coreStone', 1]]}},
  {id: 'ruin02', type: 'ruin', name: '남쪽 물가 옛터', x: -400, z: 800, y: 26.2, region: 0, level: 2, reward: {xp: 130, coin: 14, charm: 'rusty_nail', items: [['herb', 3]]}},
  {id: 'chest02', type: 'chest', name: '서쪽 벼랑 상자', x: -788, z: 472, y: 12.9, region: 0, level: 2, guard: [['shell', 2]], reward: {xp: 100, coin: 21, items: [['saltPinch', 4], ['scrap', 3]]}},
  {id: 'vista02', type: 'vista', name: '서쪽 끝 바위', x: -868, z: 268, y: 41.9, region: 0, level: 1, reward: {xp: 40}},
  {id: 'chest03', type: 'chest', name: '바람골 상자', x: -144, z: 764, y: 11.7, region: 0, level: 2, guard: [['unripe', 2], ['chaff', 2]], reward: {xp: 100, coin: 21, items: [['flaskShard', 1], ['essenceLump', 1]]}},
  {id: 'camp03', type: 'camp', name: '갯바위 야영지', x: 476, z: 288, y: 4, region: 1, level: 6, foes: [['crab', 3], ['chaff', 2]], elite: ['crab', ['swift']], reward: {xp: 360, coin: 44, items: [['herb', 4], ['saltPinch', 4]]}},
  {id: 'boss02', type: 'boss', name: '큰집게의 갯벌', x: 196, z: 492, y: 4.6, region: 1, level: 8, boss: {kind: 'crab', name: '큰집게', affixes: ['sturdy', 'swift'], mul: 1.5, hp: 2.8, scale: 1.55, adds: [['crab', 2]]}, reward: {xp: 1020, coin: 124, armor: 'crabshell', items: [['coreStone', 1]]}},
  {id: 'camp04', type: 'camp', name: '동쪽 모래톱 야영지', x: 728, z: 260, y: 5.2, region: 1, level: 6, foes: [['crab', 3], ['hunter', 1], ['chaff', 1]], elite: ['crab', ['swift']], reward: {xp: 360, coin: 44, items: [['whetstone', 1], ['scrap', 5]]}},
  {id: 'shrine02', type: 'shrine', name: '소금 도전 제단', x: 108, z: 752, y: 3.8, region: 1, level: 6, trial: {mode: 'nohit', time: 0, waves: [[['crab', 2], ['chaff', 2]], [['unripe', 2], ['crab', 1]]]}, reward: {xp: 420, coin: 55, items: [['coreStone', 1], ['tonic', 2]]}},
  {id: 'chest04', type: 'chest', name: '갯벌 한가운데 상자', x: 560, z: 452, y: 3, region: 1, level: 5, guard: [['crab', 2], ['unripe', 1]], reward: {xp: 160, coin: 30, weapon: 'harpoon', items: [['saltPinch', 3]]}},
  {id: 'ruin03', type: 'ruin', name: '소금 창고 옛터', x: 212, z: 716, y: 3.1, region: 1, level: 5, guard: [['chaff', 3]], reward: {xp: 205, coin: 20, weapon: 'sickle'}},
  {id: 'vista03', type: 'vista', name: '해안 절벽 전망 지점', x: 236, z: 240, y: 187.1, region: 1, level: 4, reward: {xp: 70}},
  {id: 'chest05', type: 'chest', name: '절벽 밑 상자', x: 384, z: 380, y: 72.8, region: 1, level: 5, guard: [['shell', 2], ['crab', 1]], reward: {xp: 160, coin: 30, items: [['flaskShard', 1], ['whetstone', 1]]}},
  {id: 'ruin04', type: 'ruin', name: '등대지기 초소', x: 788, z: 344, y: 4.2, region: 1, level: 5, reward: {xp: 205, coin: 20, charm: 'harpoon_tip', items: [['oilCan', 2]]}},
  {id: 'camp05', type: 'camp', name: '남쪽 곶 야영지', x: 104, z: 860, y: 4.8, region: 1, level: 6, foes: [['crab', 3], ['unripe', 1], ['chaff', 1]], elite: ['shell', ['command']], reward: {xp: 360, coin: 44, items: [['essenceLump', 1], ['herb', 3]]}},
  {id: 'camp06', type: 'camp', name: '서쪽 고원 야영지', x: 272, z: -376, y: 182.6, region: 2, level: 9, foes: [['mole', 3], ['hunter', 1], ['chaff', 2]], elite: ['mole', ['swift']], reward: {xp: 480, coin: 56, items: [['scrap', 6], ['coreStone', 1]]}},
  {id: 'camp07', type: 'camp', name: '벼랑 위 야영지', x: 356, z: -40, y: 164.7, region: 2, level: 9, foes: [['mole', 3], ['shell', 1], ['chaff', 1]], elite: ['shell', ['volatile']], reward: {xp: 480, coin: 56, items: [['whetstone', 2], ['scrap', 4]]}},
  {id: 'shrine03', type: 'shrine', name: '쇠울음 도전 제단', x: 632, z: -520, y: 170.6, region: 2, level: 9, trial: {mode: 'waves', time: 110, waves: [[['shell', 3]], [['mole', 2], ['chaff', 3]], [['hunter', 1], ['shell', 2]]]}, reward: {xp: 555, coin: 70, items: [['coreStone', 2], ['whetstone', 1]]}},
  {id: 'ruin05', type: 'ruin', name: '버려진 제련소', x: 236, z: -256, y: 170.9, region: 2, level: 8, guard: [['shell', 2]], reward: {xp: 280, coin: 26, weapon: 'axe'}},
  {id: 'boss03', type: 'boss', name: '단맛패 두목의 천막', x: 500, z: -432, y: 171.3, region: 2, level: 11, boss: {kind: 'hunter', name: '단맛패 두목', affixes: ['swift', 'sturdy'], mul: 1.4, hp: 2.6, scale: 1.25, adds: [['shell', 2]]}, reward: {xp: 1290, coin: 148, weapon: 'chain', items: [['coreStone', 1]]}},
  {id: 'vista04', type: 'vista', name: '동쪽 고원 끝', x: 812, z: -256, y: 170.5, region: 2, level: 7, reward: {xp: 100}},
  {id: 'chest06', type: 'chest', name: '서쪽 고원 끝 상자', x: 280, z: -456, y: 182, region: 2, level: 8, glide: true, from: [160, -456], reward: {xp: 220, coin: 39, items: [['coreStone', 1], ['scrap', 4]]}},
  {id: 'chest07', type: 'chest', name: '틈새골 상자', x: 560, z: 96, y: 122.2, region: 2, level: 8, glide: true, from: [512, 16], reward: {xp: 220, coin: 39, items: [['flaskShard', 1], ['emberPot', 2]]}},
  {id: 'chest08', type: 'chest', name: '동쪽 바닥 상자', x: 832, z: -80, y: 35, region: 2, level: 8, glide: true, from: [808, -200], reward: {xp: 220, coin: 39, items: [['essenceLumpBig', 1], ['scrap', 4]]}},
  {id: 'ruin06', type: 'ruin', name: '물가 광부 숙소', x: 600, z: -588, y: 35.6, region: 2, level: 8, reward: {xp: 280, coin: 26, charm: 'ember_tooth', items: [['scrap', 5]]}},
  {id: 'chest09', type: 'chest', name: '동쪽 어귀 상자', x: 788, z: 196, y: 12.5, region: 1, level: 5, guard: [['mole', 1], ['chaff', 3]], reward: {xp: 160, coin: 30, items: [['whetstone', 1], ['herb', 3]]}},
  {id: 'vista05', type: 'vista', name: '고원 한가운데 돌무지', x: 336, z: -160, y: 226, region: 2, level: 7, reward: {xp: 100}},
  {id: 'camp08', type: 'camp', name: '숲 남쪽 야영지', x: -736, z: 68, y: 37.8, region: 3, level: 12, foes: [['pilgrim', 2], ['chaff', 1]], elite: ['shell', ['swift']], reward: {xp: 600, coin: 68, items: [['herb', 5], ['tonic', 1]]}},
  {id: 'ruin07', type: 'ruin', name: '가라앉은 예배터', x: -472, z: -592, y: 48.2, region: 3, level: 11, guard: [['pilgrim', 2]], reward: {xp: 355, coin: 32, weapon: 'greatsword'}},
  {id: 'vista06', type: 'vista', name: '숲 지붕 전망 지점', x: -600, z: -316, y: 106.6, region: 3, level: 10, reward: {xp: 130}},
  {id: 'vista07', type: 'vista', name: '순례자 능선', x: -304, z: -140, y: 204, region: 3, level: 10, reward: {xp: 130}},
  {id: 'shrine04', type: 'shrine', name: '젖은 도전 제단', x: -576, z: -660, y: 54.3, region: 3, level: 12, trial: {mode: 'waves', goal: 'braziers', time: 100, hold: 8, waves: [[['pilgrim', 1], ['chaff', 2]], [['deer', 1], ['chaff', 1]]]}, reward: {xp: 690, coin: 85, items: [['coreStone', 2], ['echoShard', 1]]}},
  {id: 'chest10', type: 'chest', name: '이끼 낀 상자', x: -580, z: -100, y: 57.2, region: 3, level: 11, guard: [['pilgrim', 1], ['chaff', 3]], reward: {xp: 280, coin: 48, items: [['herb', 4], ['oilCan', 2]]}},
  {id: 'camp09', type: 'camp', name: '숲 북쪽 야영지', x: -364, z: -544, y: 62, region: 3, level: 12, foes: [['pilgrim', 2], ['shell', 2]], elite: ['deer', ['sturdy']], reward: {xp: 600, coin: 68, items: [['coreStone', 1], ['herb', 4]]}},
  {id: 'chest11', type: 'chest', name: '서쪽 늪 상자', x: -808, z: -376, y: 36.7, region: 3, level: 11, guard: [['deer', 1], ['chaff', 2]], reward: {xp: 280, coin: 48, items: [['flaskShard', 1], ['tonic', 2]]}},
  {id: 'ruin08', type: 'ruin', name: '서쪽 끝 돌집', x: -868, z: -64, y: 59.9, region: 3, level: 11, reward: {xp: 355, coin: 32, charm: 'moss_pouch', items: [['herb', 4]]}},
  {id: 'boss04', type: 'boss', name: '큰뿔의 빈터', x: -544, z: -508, y: 57.8, region: 3, level: 14, boss: {kind: 'deer', name: '짓무른 큰뿔', affixes: ['shield', 'swift'], mul: 1.4, hp: 2.6, scale: 1.5, adds: [['pilgrim', 2]]}, reward: {xp: 1560, coin: 172, armor: 'mosshide', items: [['coreStone', 1]]}},
  {id: 'chest12', type: 'chest', name: '뿌리 밑 상자', x: -868, z: 116, y: 54.3, region: 3, level: 11, guard: [['chaff', 3], ['pilgrim', 1]], reward: {xp: 280, coin: 48, items: [['essenceLumpBig', 1], ['herb', 3]]}},
  {id: 'camp10', type: 'camp', name: '고원 서쪽 야영지', x: -344, z: -776, y: 224.6, region: 4, level: 15, foes: [['wolf', 3], ['shell', 2]], elite: ['shell', ['command']], reward: {xp: 720, coin: 80, items: [['iceShard', 5], ['coreStone', 1]]}},
  {id: 'vista08', type: 'vista', name: '얼음 능선', x: -200, z: -456, y: 198.9, region: 4, level: 13, reward: {xp: 160}},
  {id: 'chest13', type: 'chest', name: '눈 처마 상자', x: 120, z: -592, y: 249.8, region: 4, level: 14, glide: true, from: [56, -664], reward: {xp: 340, coin: 57, items: [['iceShard', 4], ['flaskShard', 1]]}},
  {id: 'ruin09', type: 'ruin', name: '눈에 묻힌 초소', x: -184, z: -712, y: 243.5, region: 4, level: 14, guard: [['wolf', 2]], reward: {xp: 430, coin: 38, charm: 'lamp_wick', items: [['iceShard', 4], ['oilCan', 2]]}},
  {id: 'boss05', type: 'boss', name: '흰눈썹의 굴', x: -20, z: -824, y: 261.8, region: 4, level: 17, boss: {kind: 'wolf', name: '흰눈썹', affixes: ['command', 'plate'], mul: 1.5, hp: 3, scale: 1.5, adds: [['wolf', 3]]}, reward: {xp: 1830, coin: 196, armor: 'wolfpelt', items: [['coreStone', 2]]}},
  {id: 'shrine05', type: 'shrine', name: '재눈 도전 제단', x: 40, z: -600, y: 251.3, region: 4, level: 15, trial: {mode: 'waves', goal: 'rings', time: 120, leaveR: 260, vent: 'vent10', rings: [[14, 318, -642], [80, 319, -688], [146, 311, -670], [170, 302, -612], [138, 294, -556], [86, 286, -580]], waves: [[['wolf', 3]], [['shell', 2], ['wolf', 2]], [['hunter', 1], ['deer', 1], ['wolf', 2]]]}, reward: {xp: 825, coin: 100, items: [['coreStone', 2], ['iceShard', 4]]}},
  {id: 'camp11', type: 'camp', name: '고원 동쪽 야영지', x: 104, z: -760, y: 244.4, region: 4, level: 15, foes: [['wolf', 3], ['deer', 1], ['hunter', 1]], elite: ['wolf', ['swift']], reward: {xp: 720, coin: 80, items: [['whetstone', 2], ['iceShard', 4]]}},
  {id: 'chest14', type: 'chest', name: '얼음 틈 상자', x: -252, z: -652, y: 216.2, region: 4, level: 14, guard: [['wolf', 3]], reward: {xp: 340, coin: 57, items: [['iceShard', 5], ['tonic', 2]]}},
  {id: 'vista09', type: 'vista', name: '북쪽 끝 벼랑', x: -100, z: -836, y: 233.2, region: 4, level: 13, reward: {xp: 160}},
  {id: 'vista10', type: 'vista', name: '테두리 서쪽 끝', x: -184, z: 12, y: 330, region: 5, level: 16, reward: {xp: 190}},
  {id: 'vista11', type: 'vista', name: '착지점이 보이는 테두리', x: -132, z: 136, y: 330, region: 5, level: 16, reward: {xp: 190}},
  {id: 'camp12', type: 'camp', name: '테두리 동쪽 야영지', x: 176, z: 44, y: 330, region: 5, level: 18, foes: [['wolf', 2], ['hunter', 1], ['shell', 1]], elite: ['pilgrim', ['sturdy']], reward: {xp: 840, coin: 92, items: [['coreStone', 2], ['echoShard', 1]]}},
  {id: 'boss06', type: 'boss', name: '이름 없는 거둠이의 자리', x: -76, z: -172, y: 330, region: 5, level: 20, boss: {kind: 'reaper', name: '이름 없는 거둠이', affixes: ['plate', 'volatile'], mul: 1.15, hp: 1.6, scale: 1.2, adds: []}, reward: {xp: 2100, coin: 220, weapon: 'mace', items: [['coreStone', 2]]}},
  {id: 'shrine06', type: 'shrine', name: '테두리 도전 제단', x: 128, z: 128, y: 330, region: 5, level: 18, trial: {mode: 'waves', time: 120, waves: [[['shell', 3], ['chaff', 3]], [['pilgrim', 2], ['wolf', 2]], [['hunter', 2], ['shell', 2]]]}, reward: {xp: 960, coin: 115, items: [['coreStone', 3], ['echoShard', 1]]}},
  {id: 'chest15', type: 'chest', name: '테두리 남쪽 상자', x: -72, z: 176, y: 330, region: 5, level: 17, guard: [['shell', 2], ['wolf', 2]], reward: {xp: 400, coin: 66, items: [['essenceLumpBig', 1], ['coreStone', 1]]}},
];
export const SIGNPOSTS = [
  {x: -336.5, z: 360.2, yaw: -0.46, road: '들판길', to: '빈울', dist: 430, tx: -560, tz: 600},
  {x: -483.6, z: 536.7, yaw: -2.6, road: '들판길', to: '착지점', dist: 430, tx: -328, tz: 360},
  {x: -464.5, z: 612, yaw: 3.14, road: '해안길', to: '염막', dist: 1330, tx: 640, tz: 700},
  {x: 562.5, z: 679.9, yaw: -2.36, road: '해안길', to: '빈울', dist: 1330, tx: -560, tz: 600},
  {x: 488.1, z: 618.5, yaw: 2.36, road: '협곡길', to: '과심석 갱도', dist: 890, tx: 696, tz: -144},
  {x: 687.9, z: -141.3, yaw: -0.17, road: '협곡길', to: '해안길', dist: 890, tx: 480, tz: 616},
  {x: -320.5, z: 292, yaw: 3.14, road: '숲길', to: '이끼사원', dist: 530, tx: -520, tz: -200},
  {x: -470.9, z: -148.9, yaw: -1.11, road: '숲길', to: '착지점', dist: 530, tx: -328, tz: 296},
  {x: -447.9, z: -232.5, yaw: -2.08, road: '고원길', to: '빙막', dist: 1180, tx: -120, tz: -640},
  {x: -167.8, z: -583.5, yaw: 1.11, road: '고원길', to: '이끼사원', dist: 1180, tx: -520, tz: -200},
  {x: -55.9, z: -597.5, yaw: 2.36, road: '테두리길', to: '깊은목 테두리', dist: 550, tx: 0, tz: -184},
  {x: -8.1, z: -181.5, yaw: -2.36, road: '테두리길', to: '빙막', dist: 550, tx: -120, tz: -640},
  {x: -637.5, z: 551.9, yaw: -2.36, road: '서쪽 봉화길', to: '봉화탑 1', dist: 310, tx: -744, tz: 384},
  {x: -751.8, z: 380.6, yaw: -0.9, road: '서쪽 봉화길', to: '빈울', dist: 310, tx: -560, tz: 600},
];
export const WAYSTONES = [[-332.4, 377], [-366.3, 399.7], [-395.6, 434.5], [-430.7, 450.4], [-444.7, 415.7], [-460.2, 374.7], [-487.8, 406.6], [-521.5, 436.2], [-520, 476.9], [-508.3, 519], [-476.6, 597.7], [-454.9, 561.5], [-422.5, 531.4], [-384.6, 554], [-340.7, 547.4], [-301.1, 566.6], [-257, 570.1], [-217, 564.6], [-180.8, 573.8], [-154, 606], [-116.3, 628.1], [-81.6, 660.3], [-42.1, 651.9], [-2.9, 642.6], [35.9, 612.9], [77.6, 602.4], [113.6, 573.9], [163.3, 556.8], [187.8, 524.9], [223.2, 503.3], [252.1, 464.1], [292.7, 469.2], [335.1, 478.4], [374, 500.6], [415.1, 502.4], [452, 524.2], [489.8, 537.3], [468.2, 573.4], [483.6, 611.3], [504, 646.3], [544, 665.8], [488, 601.5], [523.8, 578.7], [546.5, 538.1], [578.5, 502.3], [595.9, 463.1], [636, 434.1], [656, 393.9], [675.1, 357.1], [667.4, 314.2], [670.8, 263.9], [658.1, 226.9], [683.7, 200.2], [650.1, 176.6], [634.8, 137], [622.4, 97.2], [630.6, 60.3], [624, 18.2], [644.2, -19], [659.7, -63.5], [691.6, -102], [-332.6, 280.3], [-331.2, 235.8], [-359.1, 196.1], [-373.6, 146.4], [-402.5, 109.2], [-423.2, 64.3], [-465.1, 45.4], [-479.9, 4.7], [-507.6, -29], [-521, -80], [-516.5, -119], [-477.7, -132], [-467.1, -229.4], [-501.2, -259], [-523.8, -290.2], [-481.9, -291.5], [-447.6, -313.4], [-406, -325.8], [-376.1, -360.9], [-336, -363.1], [-293.3, -355.6], [-277.5, -319.9], [-298.9, -289.4], [-346, -282.9], [-380.9, -256.4], [-379, -241.6], [-338.5, -252.6], [-301, -230.1], [-266.2, -240.7], [-227.9, -248.9], [-190.4, -283.3], [-154.4, -312.9], [-142.7, -358.1], [-114.5, -393.1], [-110.6, -436.4], [-84.6, -474.5], [-83.1, -516], [-85.2, -552.9], [-124.1, -564.9], [-158.4, -592.4], [-53.7, -616.8], [-13.8, -634.9], [2.9, -607.5], [-19.8, -568.6], [-11.4, -529.7], [-19.8, -485], [1.9, -445], [-4.6, -402.2], [4.8, -359.2], [2.9, -311.9], [18.9, -273.3], [-6.1, -238], [-7.4, -198], [-656.4, 550.1], [-677.4, 511.3], [-705.6, 478.9], [-704, 435.1], [-719, 396.3], [-740.5, 357.6], [-766.2, 381.2]];
export const VENTS = [
  {id: 'vent01', x: -328, z: 440, y: 87.7, h: 110, r: 10, s: 12, region: 0},
  {id: 'vent02', x: -540, z: 492, y: 26.8, h: 100, r: 10, s: 12, region: 0},
  {id: 'vent03', x: 544, z: 700, y: 2.9, h: 120, r: 10, s: 12, region: 1},
  {id: 'vent04', x: 760, z: 740, y: 4, h: 130, r: 10, s: 12, region: 1},
  {id: 'vent05', x: 612, z: -224, y: 45.4, h: 200, r: 10, s: 13, region: 2},
  {id: 'vent06', x: 700, z: -360, y: 179.4, h: 100, r: 10, s: 12, region: 2},
  {id: 'vent07', x: -616, z: -208, y: 48.9, h: 110, r: 10, s: 12, region: 3},
  {id: 'vent08', x: -444, z: -292, y: 85.4, h: 110, r: 10, s: 12, region: 3},
  {id: 'vent09', x: -144, z: -720, y: 240.8, h: 90, r: 10, s: 12, region: 4},
  {id: 'vent10', x: 14, z: -642, y: 257.1, h: 88, r: 10, s: 12, region: 4},
  {id: 'vent11', x: 44, z: 174, y: 329.6, h: 84, r: 10, s: 12, region: 5},
  {id: 'vent12', x: 60, z: -170, y: 330.5, h: 84, r: 10, s: 12, region: 5},
  {id: 'vent13', x: -26, z: -94, y: 180.7, h: 190, r: 10, s: 13, region: 5, exit: true},
  {id: 'vent14', x: 852, z: -152, y: 35.6, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent15', x: 832, z: -192, y: 36.5, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent16', x: 776, z: -185, y: 35.4, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent17', x: 650, z: 0, y: 31.9, h: 140, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent18', x: 722, z: 2, y: 29.5, h: 150, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent19', x: 788, z: 3, y: 33.7, h: 155, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent20', x: 864, z: -264, y: 20.2, h: 180, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent21', x: 434, z: -668, y: 67.1, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent22', x: 304, z: -554, y: 172, h: 90, r: 10, s: 13, region: 4, exit: true},
  {id: 'vent23', x: 498, z: -700, y: 76.2, h: 130, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent24', x: 382, z: -694, y: 167.4, h: 90, r: 10, s: 13, region: 4, exit: true},
  {id: 'vent25', x: 367, z: -607, y: 90.2, h: 150, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent26', x: 550, z: -762, y: 21.3, h: 200, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent27', x: 420, z: -408, y: 46, h: 165, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent28', x: 352, z: -418, y: 46.1, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent29', x: 320, z: -417, y: 53.9, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent30', x: 260, z: -412, y: 73.4, h: 140, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent31', x: 574, z: -496, y: 36.8, h: 170, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent32', x: 516, z: -554, y: 38.2, h: 170, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent33', x: 422, z: 20, y: 49.3, h: 140, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent34', x: 612, z: -16, y: 31.9, h: 140, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent35', x: 564, z: -46, y: 34.4, h: 160, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent36', x: 454, z: 146, y: 18.7, h: 130, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent37', x: 506, z: 148, y: 20, h: 120, r: 10, s: 13, region: 2, exit: true},
  {id: 'vent38', x: 78, z: -868, y: 206.8, h: 190, r: 10, s: 13, region: 4, exit: true},
];
// </poi-table>

export const POI_BY_ID = Object.fromEntries(POIS.map((P) => [P.id, P]));

/**
 * 활공으로만 닿는 상자(glide: true)의 확정 보상: 희귀 이상 부적 하나. 표(<poi-table>)는 건드리지 않고 여기서 덧붙인다.
 * 자유 탐험에서 달리 얻을 길이 없는 부적을 앞에 두었다. 이미 가진 부적이면 GLIDE_CHARM_FALLBACK에서 아직 없는 것을 준다.
 */
export const GLIDE_CHEST_CHARMS = { chest06: 'white_seal', chest07: 'receipt', chest08: 'back_step', chest13: 'pilgrim_bell' };
export const GLIDE_CHARM_FALLBACK = ['ripener', 'deer_antler', 'hunter_badge', 'white_seal', 'receipt', 'back_step', 'pilgrim_bell'];
/** owned: 가진 부적 id 배열. 줄 부적 id(모두 가졌으면 표의 것 — 받는 쪽이 은화로 바꿔 준다). */
export function glideChestCharm(P, owned = []) {
  if (!P?.glide || P.type !== 'chest') return null;
  const first = GLIDE_CHEST_CHARMS[P.id] || GLIDE_CHARM_FALLBACK[0];
  if (!owned.includes(first)) return first;
  return GLIDE_CHARM_FALLBACK.find((id) => !owned.includes(id)) || first;
}
