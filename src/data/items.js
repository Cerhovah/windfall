// 낙과 아이템 데이터(GDD 11, 21) + 피해 공식(GDD 8.8). 순수 데이터와 순수 함수만 둔다(Node 시뮬레이션에서도 import).
// 무기 프레임 데이터는 data/weapons.js(통합 담당)에 있다. 여기에는 강화·변종·방어구·부적·소모품·재료·상점 가격을 둔다.

// ------------------------------------------------------------------ 피해 공식 (GDD 8.8)
/** f(s) = 40 × (1 − exp(−(s − 10) / 18)), s < 10이면 0 */
export function statCurve(s) { return s < 10 ? 0 : 40 * (1 - Math.exp(-(s - 10) / 18)); }
export const UPGRADE_AP_STEP = 0.10;     // 강화당 AP +10%
export const SETTLED_AP_MUL = 1.25;      // 마름 상점 '정산된 ○○'
export const REQ_UNMET_MUL = 0.6;        // 요구 능력치 미달 시 AP 배율
export const REQ_UNMET_STAMINA = 1.25;   // 요구 미달 시 공격 기력 배율
/** AP = W.base × (1 + 0.1×강화) + W.sStr × f(근력) + W.sDex × f(민첩) (× 정산 1.25, × 요구 미달 0.6) */
export function weaponAPCalc(W, lv = 0, str = 10, dex = 10, settled = false) {
  if (!W) return 0;
  let ap = W.base * (1 + UPGRADE_AP_STEP * lv) + (W.sStr || 0) * statCurve(str) + (W.sDex || 0) * statCurve(dex);
  if (settled) ap *= SETTLED_AP_MUL;
  if (!reqMet(W, str, dex)) ap *= REQ_UNMET_MUL;
  return ap;
}
export function reqMet(W, str, dex) { const r = W?.req || {}; return (r.str == null || str >= r.str) && (r.dex == null || dex >= r.dex); }
export const MITIGATION_CAP = 0.70;
/** 경감 = 방어 / (방어 + 60), 상한 0.70 */
export function mitigation(def) { return Math.min(MITIGATION_CAP, Math.max(0, def) / (Math.max(0, def) + 60)); }
/** 상황배율: 반격 1.3 · 등 1.5 · 꺾기 3.0 · 짓무름 3스택 1.15 (곱) */
export const SITUATION = { counter: 1.3, back: 1.5, execute: 3.0, bleed3: 1.15 };
export function situationMul({ counter = false, back = false, execute = false, bleedStacks = 0 } = {}) {
  let m = 1;
  if (counter) m *= SITUATION.counter;
  if (back) m *= SITUATION.back;
  if (execute) m *= SITUATION.execute;
  if (bleedStacks >= 3) m *= SITUATION.bleed3;
  return m;
}
export const BOSS_DMG_TAKEN = 0.85;
/** 타격 피해 = AP × 동작배율 × 상황배율 × (1 − 경감) (보스 ×0.85) */
export function hitDamage(ap, moveMul, sit, def, boss = false) { return ap * moveMul * sit * (1 - mitigation(def)) * (boss ? BOSS_DMG_TAKEN : 1); }
/** 스킬 피해 = 스킬기본 × (1 + 0.04 × (감응 − 10)) × (1 + 0.05 × 숙련) */
export function skillDamage(base, sen = 10, mastery = 0) { return base * (1 + 0.04 * (sen - 10)) * (1 + 0.05 * mastery); }

// ------------------------------------------------------------------ 무기 강화 (GDD 11.1)
/** +1..+5 비용. mats 키는 state.items 필드, salt는 state.salt, essence는 state.essence. trust: 쇠울음 신뢰 하한. */
export const UPGRADE_COSTS = [
// GDD 11.1 '고철 4/8/12 + 재얼음 2/소금 20/과심석 1/과심석 3': 고철은 +1~+3, 두 번째 재료는 +2~+5 (screens UPGRADE_TABLE과 같은 해석).
// 과심석은 갱도 호위에서 1개뿐이고 S09(쇠말의 눈)가 그것을 가져가며 '셋째 단까지' 열어 주므로, +3까지는 과심석 없이 오른다.
  { lv: 1, mats: { scrap: 4 }, essence: 150 },
  { lv: 2, mats: { scrap: 8, iceShard: 2 }, essence: 300 },
  { lv: 3, mats: { scrap: 12 }, salt: 20, essence: 600, trust: 2, flagAlt: 'smith.eye' },
  { lv: 4, mats: { coreStone: 1 }, essence: 1000, trust: 3 },
  { lv: 5, mats: { coreStone: 3 }, essence: 1600, trust: 3 },
];
export const UPGRADE_MAX = 5;
export const SETTLED_PRICE_HP = 12;

// ------------------------------------------------------------------ 방어구 (GDD 11.2)
/** 세트 단위 데이터. 부위 무게는 머리 35% / 몸 65%. */
export const ARMOR = {
  fall: { id: 'fall', name: '낙하 당시 옷', head: 2, body: 6, weight: 3, src: '시작', desc: '터널 안의 냄새가 아직 배어 있다. 막아 주는 것은 거의 없다.' },
  nubi: { id: 'nubi', name: '염막 잠수복(누비)', head: 4, body: 10, weight: 6, price: { salt: 60 }, shop: 'native', village: 'yeommak', src: '염막 상점', desc: '소금물에 몇 번이고 절였다 말린 누비. 꿰맨 자리마다 다른 손이 있다.' },
  miner: { id: 'miner', name: '쇠울음 광부 가죽', head: 6, body: 14, weight: 10, price: { salt: 120 }, shop: 'native', village: 'soeul', src: '쇠울음 상점', desc: '갱도 낙석을 받아 낸 두꺼운 가죽. 무겁고, 믿을 만하다.' },
  clerk: { id: 'clerk', name: '마름 서기복', head: 8, body: 18, weight: 7, price: { hp: 16 }, shop: 'maleum', sugarPerMin: 1, src: '마름 상점', desc: '희고 빳빳한 서기복. 입고 있으면 몸이 조금씩 달아진다. 반품 불가.' },
  firekeeper: { id: 'firekeeper', name: '불지기 망토', head: 5, body: 12, weight: 5, oilMul: -0.2, second: true, src: '재희 의뢰', desc: '불지기 사제단의 그을린 망토. 등불 기름이 덜 든다.' },
};
export const ARMOR_ORDER = ['fall', 'nubi', 'miner', 'clerk', 'firekeeper'];
export function armorPieceWeight(set, slot) { const a = ARMOR[set]; if (!a) return 0; const h = Math.round(a.weight * 0.35 * 10) / 10; return slot === 'head' ? h : a.weight - h; }

/** 등불 부위 */
export const LAMPS = {
  old: { id: 'old', name: '낡은 휴대등', radiusAdd: 0, desc: '기름 100이면 밤 10분을 버틴다.' },
  saltlamp: { id: 'saltlamp', name: '염막 등잔', radiusAdd: 2, desc: '소금 유리 갓을 씌운 등잔. 빛이 2 m 더 번진다.' },
  keeper: { id: 'keeper', name: '불지기 등', radiusAdd: 0, shadowDmg: 0.3, chapter: 8, desc: '그늘 계열이 빛 안에서 30% 더 다친다.' },
};

// ------------------------------------------------------------------ 부적 (GDD 11.3)
/** fx 키는 stats.derived에 합산. maleum 부적은 착용 중 당도 +1/2분. */
export const CHARMS = {
  salt_knot: { id: 'salt_knot', name: '소금 매듭', origin: 'native', fx: { defense: 4 }, text: '방어 +4', price: { salt: 40 } },
  shell_bell: { id: 'shell_bell', name: '조개 방울', origin: 'native', fx: { dodgeCostAdd: -2 }, text: '구르기 기력 −2', price: { salt: 40 } },
  rusty_nail: { id: 'rusty_nail', name: '녹슨 못', origin: 'native', fx: { str: 1 }, text: '근력 +1' },
  moss_pouch: { id: 'moss_pouch', name: '이끼 주머니', origin: 'native', fx: { poisonRes: 0.5 }, text: '독 저항' },
  ember_tooth: { id: 'ember_tooth', name: '잿불 이빨', origin: 'native', fx: { executeMul: 0.10 }, text: '꺾기 피해 +10%' },
  lamp_wick: { id: 'lamp_wick', name: '등잔 심지', origin: 'native', fx: { oilMul: -0.15 }, text: '등불 기름 효율 +15%' },
  net_piece: { id: 'net_piece', name: '그물 조각', origin: 'native', fx: { fallDmgMul: -0.30 }, text: '낙하 피해 −30%', price: { salt: 50 } },
  harpoon_tip: { id: 'harpoon_tip', name: '작살촉', origin: 'native', fx: { thrustMul: 0.08 }, text: '찌르기 피해 +8%' },
  white_seal: { id: 'white_seal', name: '흰 도장', origin: 'maleum', fx: { parryWindowAdd: 0.03 }, text: '튕겨내기 판정 +0.03초', price: { hp: 8 } },
  receipt: { id: 'receipt', name: '접수표', origin: 'maleum', fx: { essenceMul: 0.25 }, text: '진액 +25%', price: { hp: 8 } },
  ledger_page: { id: 'ledger_page', name: '장부 쪽', origin: 'maleum', fx: { maleumCdMul: -0.30 }, text: '마름 스킬 재사용 −30%', price: { hp: 8 } },
  ripener: { id: 'ripener', name: '숙성 촉진제', origin: 'maleum', fx: { hpMax: 20 }, text: '최대 체력 +20', price: { hp: 8 } },
};
export const CHARM_ORDER = Object.keys(CHARMS);
export const CHARM_SLOTS_BASE = 2, CHARM_SLOTS_MAX = 4;
/** 화에 따른 최소 부적 칸(1화 2, 4화 3, 7화 4). quests가 addCharmSlot()을 직접 불러도 된다. */
export function charmSlotsForChapter(ch) { return ch >= 7 ? 4 : ch >= 4 ? 3 : 2; }
export const MALEUM_CHARM_SUGAR_SEC = 120;   // 마름제 부적 1개당 당도 +1 / 120초

// ------------------------------------------------------------------ 소모품 (GDD 11.4)
/** key는 state.items 필드. max: 소지 상한. quick: 퀵아이템(V)으로 쓸 수 있음. */
export const CONSUMABLES = {
  flask: { id: 'flask', name: '소금물 병', desc: '0.8초 동안 체력 40% 회복. 마시는 동안 걸음이 느려진다. 불씨터에서 다시 찬다.' },
  ampoule: { id: 'ampoule', name: '회복 앰플', quick: true, max: 3, heal: 0.6, sugar: 4, price: { hp: 2 }, desc: '즉시 체력 60% 회복. 당도 +4. 반품 불가.' },
  oilCan: { id: 'oilCan', name: '등불 기름', quick: true, max: 5, oil: 50, price: { salt: 6 }, desc: '등불 기름 +50.' },
  saltPinch: { id: 'saltPinch', name: '소금 한 줌', quick: true, max: 20, radius: 4, desc: '씨앗벌레를 녹이고 쭉정이를 2초 붙잡아 둔다. 소금 뿌리기를 배워야 쓸 수 있다.' },
  emberPot: { id: 'emberPot', name: '불씨 단지', quick: true, max: 5, radius: 3, dur: 6, dps: 10, price: { salt: 15 }, desc: '던지면 반경 3 m가 6초 동안 탄다. 시체도 태운다.' },
  echoShard: { id: 'echoShard', name: '잔향 조각', quick: true, max: 9, desc: '태운 기억 1칸을 되찾는다. 이름 글자는 돌아오지 않는다.' },
  essenceLump: { id: 'essenceLump', name: '진액 덩이', quick: true, max: 99, essence: 200, desc: '쥐어짜면 진액 +200.' },
  essenceLumpBig: { id: 'essenceLumpBig', name: '큰 진액 덩이', quick: true, max: 99, essence: 500, desc: '쥐어짜면 진액 +500.' },
  flaskShard: { id: 'flaskShard', name: '소금물 병 조각', max: 99, price: { hp: 10 }, desc: '두 개를 맞추면 병이 하나 는다(최대 6).' },
};
export const FLASK_BASE = 3, FLASK_MAX = 6, FLASK_SHARDS_PER = 2;
export const OIL_MAX = 100;
export const QUICK_DEFAULT = ['ampoule', 'emberPot', 'saltPinch', 'oilCan'];
export const QUICK_POOL = ['ampoule', 'emberPot', 'saltPinch', 'oilCan', 'echoShard', 'essenceLump', 'essenceLumpBig'];

/** 원주민 음식(이빨문 금기 판정 대상). 휴식 버프는 다음 휴식까지. */
export const FOODS = {
  bap: { id: 'bap', name: '밥', native: true, buff: {} },
  soup: { id: 'soup', name: '소금국', native: true, buff: { restHealAdd: 0.15 } },
  crab: { id: 'crab', name: '구운 게', native: true, buff: { staminaMax: 10 } },
  ramen: { id: 'ramen', name: '라면 한 봉지', native: false, buff: {} },
};

// ------------------------------------------------------------------ 재료와 화폐 (GDD 11.5)
export const MATERIALS = {
  scrap: { id: 'scrap', name: '고철', desc: '객차 잔해와 협곡에서 뜯어낸 쇳조각.' },
  iceShard: { id: 'iceShard', name: '재얼음', desc: '재가 섞여 얼어붙은 고원의 얼음.' },
  herb: { id: 'herb', name: '약초', desc: '숲과 해안의 쓴 풀. 병 조각을 맞출 때 쓴다.' },
  coreStone: { id: 'coreStone', name: '과심석', desc: '갱도 깊은 곳의 씨앗 모양 돌. 단단하고 따뜻하다.' },
};

// ------------------------------------------------------------------ 상점 (GDD 21)
/** 마름 상점: 최대 체력 영구 감소로 결제. 누적 상한은 기본 최대 체력의 50%. */
export const MALEUM_SHOP = [
  { key: 'settled', kind: 'settled', name: '정산된 무기', hp: SETTLED_PRICE_HP, text: 'AP +25%' },
  { key: 'clerk', kind: 'armor', id: 'clerk', hp: 16 },
  { key: 'white_seal', kind: 'charm', id: 'white_seal', hp: 8 },
  { key: 'receipt', kind: 'charm', id: 'receipt', hp: 8 },
  { key: 'ledger_page', kind: 'charm', id: 'ledger_page', hp: 8 },
  { key: 'ripener', kind: 'charm', id: 'ripener', hp: 8 },
  { key: 'ampoule', kind: 'consumable', id: 'ampoule', hp: 2 },
  { key: 'flaskShard', kind: 'consumable', id: 'flaskShard', hp: 10 },
];
export const MALEUM_SHOP_CAP = 0.5;
/** 원주민 상점: 소금. 당도 50 이상 +40%, 해당 마을 신뢰 4 이상 −20%. */
export const NATIVE_SHOP = [
  { key: 'nubi', kind: 'armor', id: 'nubi', salt: 60, village: 'yeommak' },
  { key: 'miner', kind: 'armor', id: 'miner', salt: 120, village: 'soeul' },
  { key: 'saltlamp', kind: 'lamp', id: 'saltlamp', salt: 80, village: 'yeommak' },
  { key: 'oilCan', kind: 'consumable', id: 'oilCan', salt: 6 },
  { key: 'emberPot', kind: 'consumable', id: 'emberPot', salt: 15 },
  { key: 'salt_knot', kind: 'charm', id: 'salt_knot', salt: 40, village: 'yeommak' },
  { key: 'shell_bell', kind: 'charm', id: 'shell_bell', salt: 40, village: 'yeommak' },
  { key: 'net_piece', kind: 'charm', id: 'net_piece', salt: 50, village: 'soeul' },
];
export function nativePrice(base, sugar = 0, trust = 0) {
  let p = base;
  if (sugar >= 50) p *= 1.4;
  if (trust >= 4) p *= 0.8;
  return Math.round(p);
}

// ------------------------------------------------------------------ 구 채집 호환 (collect.js)
// item = 채집점 모양 키(collect.js의 배치·메시 분기용, 바꾸지 않음), give = 실제로 들어오는 자원(state.items 필드 또는 'salt').
export const GATHER_TYPES = [
  { region: 0, item: 'dandelion', give: 'scrap', label: '객차 고철 뜯어내기', glow: '#d8d2c0' },
  { region: 1, item: 'salt', give: 'salt', label: '소금 긁어내기', glow: '#e9e4d8' },
  { region: 2, item: 'copper', give: 'scrap', label: '녹슨 고철 떼어 내기', glow: '#a87a5a', grapple: true },
  { region: 3, item: 'spore', give: 'herb', label: '약초 꺾기', glow: '#8aa58e' },
  { region: 4, item: 'frost', give: 'iceShard', label: '재얼음 캐기', glow: '#b6c4d4' },
];

/** 모든 표시용 id(재료·소모품·채집 모양 키). collect.js는 ITEMS[id].name/icon을 토스트에 쓴다. */
export const ITEMS = {
  salt: { name: '소금', icon: '◇', kind: 'currency', color: '#c9c6bb', desc: '원주민 화폐. 죽어도 잃지 않는다.' },
  essence: { name: '진액', icon: '◆', kind: 'currency', color: '#c98a2e', desc: '경험치이자 마름 화폐. 죽으면 낙과 자국에 남는다.' },
  scrap: { name: '고철', icon: '▪', kind: 'material', color: '#7a6a5a', desc: MATERIALS.scrap.desc },
  iceShard: { name: '재얼음', icon: '▫', kind: 'material', color: '#9aa4ae', desc: MATERIALS.iceShard.desc },
  herb: { name: '약초', icon: '▴', kind: 'material', color: '#6f7c5a', desc: MATERIALS.herb.desc },
  coreStone: { name: '과심석', icon: '●', kind: 'material', color: '#8a5a3a', desc: MATERIALS.coreStone.desc },
  dandelion: { name: '고철', icon: '▪', kind: 'material', color: '#7a6a5a', give: 'scrap', desc: MATERIALS.scrap.desc },
  copper: { name: '고철', icon: '▪', kind: 'material', color: '#7a6a5a', give: 'scrap', desc: MATERIALS.scrap.desc },
  spore: { name: '약초', icon: '▴', kind: 'material', color: '#6f7c5a', give: 'herb', desc: MATERIALS.herb.desc },
  frost: { name: '재얼음', icon: '▫', kind: 'material', color: '#9aa4ae', give: 'iceShard', desc: MATERIALS.iceShard.desc },
  feathers: { name: '유품', icon: '□', kind: 'collect', color: '#a8a49a', desc: '먼저 떨어진 낙과들이 남긴 물건.' },
  ...Object.fromEntries(Object.values(CONSUMABLES).map((c) => [c.id, { name: c.name, icon: '·', kind: 'consumable', color: '#a8a49a', desc: c.desc, max: c.max }])),
};
/** 구 영구 장비 표(비어 있음). */
export const GEAR = {};

export function itemName(id) { return ITEMS[id]?.name || CHARMS[id]?.name || ARMOR[id]?.name || LAMPS[id]?.name || id; }
export function itemIcon(id) { return ITEMS[id]?.icon || '·'; }
export function itemDesc(id) { return ITEMS[id]?.desc || CHARMS[id]?.text || ARMOR[id]?.desc || LAMPS[id]?.desc || ''; }
