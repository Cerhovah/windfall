// 낙과 아이템 데이터(GDD 11, 21) + 피해 공식(GDD 8.8). 순수 데이터와 순수 함수만 둔다(Node 시뮬레이션에서도 import).
// 무기 프레임 데이터는 data/weapons.js(통합 담당)에 있다. 여기에는 강화·변종·방어구·부적·소모품·재료·상점 가격을 둔다.

// ------------------------------------------------------------------ 피해 공식 (GDD 8.8)
/** f(s) = 40 × (1 − exp(−(s − 10) / 18)), s < 10이면 0 */
export function statCurve(s) { return s < 10 ? 0 : 40 * (1 - Math.exp(-(s - 10) / 18)); }
export const UPGRADE_AP_STEP = 0.10;     // 강화당 AP +10%(+1~+5)
export const UPGRADE_AP_STEP_HIGH = 0.06; // +6부터는 강화당 +6%(자유 탐험에만 있는 단계)
/** 강화 단계의 기본 공격력 배율. +5까지는 1 + 0.1×강화 그대로다. */
export function upgradeApMul(lv = 0) { return 1 + UPGRADE_AP_STEP * Math.min(UPGRADE_MAX, lv) + UPGRADE_AP_STEP_HIGH * Math.max(0, lv - UPGRADE_MAX); }
export const SETTLED_AP_MUL = 1.25;      // 마름 상점 '정산된 ○○'
export const REQ_UNMET_MUL = 0.6;        // 요구 능력치 미달 시 AP 배율
export const REQ_UNMET_STAMINA = 1.25;   // 요구 미달 시 공격 기력 배율
/** AP = W.base × (1 + 0.1×강화, +6부터 0.06씩) + W.sStr × f(근력) + W.sDex × f(민첩) (× 정산 1.25, × 요구 미달 0.6) */
export function weaponAPCalc(W, lv = 0, str = 10, dex = 10, settled = false) {
  if (!W) return 0;
  let ap = W.base * upgradeApMul(lv) + (W.sStr || 0) * statCurve(str) + (W.sDex || 0) * statCurve(dex);
  if (settled) ap *= SETTLED_AP_MUL;
  if (!reqMet(W, str, dex)) ap *= REQ_UNMET_MUL;
  return ap;
}
export function reqMet(W, str, dex) { const r = W?.req || {}; return (r.str == null || str >= r.str) && (r.dex == null || dex >= r.dex); }
export const MITIGATION_CAP = 0.70;
/** 경감 = 방어 / (방어 + 60), 상한 0.70 */
export function mitigation(def) { return Math.min(MITIGATION_CAP, Math.max(0, def) / (Math.max(0, def) + 60)); }
/** 상황배율: 반격 1.3 · 등 1.5 · 마무리 일격 3.0 · 출혈 3스택 1.15 (곱) */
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
// GDD 11.1 '고철 4/8/12 + 재얼음 2/소금 20/과심석 1/과심석 3': 고철은 +1~+3, 두 번째 재료는 +2~+5.
// 이 표가 유일한 원본이다(screens.js UPGRADE_TABLE은 이 표에서 만든다). +3까지는 과심석 없이 오르고,
// +4/+5의 과심석은 밤의 거둠이(확정 1)·보스 첫 처치(확정 1)·작황표 사냥꾼과 정예(낮은 확률)에서 나온다(data/loot.js).
  { lv: 1, mats: { scrap: 4 }, essence: 150 },
  { lv: 2, mats: { scrap: 8, iceShard: 2 }, essence: 300 },
  { lv: 3, mats: { scrap: 12 }, salt: 20, essence: 600, trust: 2, flagAlt: 'smith.eye' },
  { lv: 4, mats: { coreStone: 1 }, essence: 1000, trust: 3 },
  { lv: 5, mats: { coreStone: 3 }, essence: 1600, trust: 3 },
];
export const UPGRADE_MAX = 5;
export const SETTLED_PRICE_HP = 12;
/**
 * 자유 탐험의 +6~+8(은화 450 / 650 / 900, 과심석 4 / 5 / 6). 이야기 모드에는 없다.
 * +1~+8을 다 올리면 은화 2,750과 과심석 19: 보통 한 판이면 무기 하나는 닿고 둘은 못 닿는다. 장소를 하나도 남기지 않으면 둘까지 닿는다(tools/economy.sim.mjs).
 */
export const OPEN_UPGRADE_EXTRA = [
  { lv: 6, mats: { coreStone: 4 }, salt: 450 },
  { lv: 7, mats: { coreStone: 5 }, salt: 650 },
  { lv: 8, mats: { coreStone: 6, iceShard: 2 }, salt: 900 },
];
export const OPEN_UPGRADE_MAX = 8;
/** 자유 탐험: 그 강화를 맡길 수 있는 진행 단계(systems/progress.js tier 1~6). 없으면 처음부터. */
export const OPEN_UPGRADE_TIER = { 3: 2, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6 };

// ------------------------------------------------------------------ 방어구 (GDD 11.2)
/** 세트 단위 데이터. 부위 무게는 머리 35% / 몸 65%. */
export const ARMOR = {
  fall: { id: 'fall', name: '낙하 당시 옷', head: 2, body: 6, weight: 3, src: '시작', desc: '터널 안의 냄새가 아직 배어 있다. 막아 주는 것은 거의 없다.' },
  nubi: { id: 'nubi', name: '염막 잠수복(누비)', head: 4, body: 10, weight: 6, price: { salt: 60 }, shop: 'native', village: 'yeommak', src: '염막 상점', desc: '소금물에 몇 번이고 절였다 말린 누비. 꿰맨 자리마다 다른 손이 있다.' },
  miner: { id: 'miner', name: '쇠울음 광부 가죽', head: 6, body: 14, weight: 10, price: { salt: 120 }, shop: 'native', village: 'soeul', src: '쇠울음 상점', desc: '갱도 낙석을 받아 낸 두꺼운 가죽. 무겁고, 믿을 만하다.' },
  clerk: { id: 'clerk', name: '마름 서기복', head: 8, body: 18, weight: 7, price: { hp: 16 }, shop: 'maleum', sugarPerMin: 1, src: '마름 상점', desc: '희고 빳빳한 서기복. 입고 있으면 몸이 조금씩 달아진다. 반품 불가.' },
  firekeeper: { id: 'firekeeper', name: '불지기 망토', head: 5, body: 12, weight: 5, oilMul: -0.2, second: true, src: '재희 의뢰', desc: '불지기 사제단의 그을린 망토. 등불 기름이 덜 든다.' },
};
// 오픈월드 방어구: 숨은 우두머리의 고유 전리품(data/pois.js). 상점에서는 팔지 않는다.
Object.assign(ARMOR, {
  crabshell: { id: 'crabshell', name: '큰집게 등딱지 갑옷', head: 7, body: 17, weight: 12, src: '소금무덤 해안의 숨은 우두머리', desc: '큰집게의 등딱지를 쪼개 엮었다. 무겁고 단단하다. 소금기가 가시지 않는다.' },
  mosshide: { id: 'mosshide', name: '큰뿔 가죽옷', head: 6, body: 13, weight: 6, src: '젖은 성소 숲의 숨은 우두머리', desc: '짓무른 큰뿔의 가죽에 이끼가 그대로 붙어 있다. 가볍고 질기다.' },
  wolfpelt: { id: 'wolfpelt', name: '흰눈썹 털가죽', head: 8, body: 16, weight: 8, src: '재눈 고원의 숨은 우두머리', desc: '재눈 무리 우두머리의 털가죽. 고원의 바람이 스며들지 않는다.' },
});
export const ARMOR_ORDER = ['fall', 'nubi', 'miner', 'clerk', 'firekeeper', 'crabshell', 'mosshide', 'wolfpelt'];
export function armorPieceWeight(set, slot) { const a = ARMOR[set]; if (!a) return 0; const h = Math.round(a.weight * 0.35 * 10) / 10; return slot === 'head' ? h : a.weight - h; }

/** 장비 무게 단계: 무게 ÷ 한도가 0.3까지 0 가벼움, 0.7까지 1 보통, 그 위는 2 무거움. 구르기 거리·기력·무적 시간이 이 단계를 따른다. */
export const WEIGHT_LIMITS = [0.3, 0.7];
export const WEIGHT_NAMES = ['가벼움', '보통', '무거움'];
export function weightTierOf(ratio) { return ratio <= WEIGHT_LIMITS[0] ? 0 : ratio <= WEIGHT_LIMITS[1] ? 1 : 2; }

/** 등불 부위 */
export const LAMPS = {
  old: { id: 'old', name: '낡은 휴대등', radiusAdd: 0, desc: '기름 100이면 밤 10분을 버틴다.' },
  saltlamp: { id: 'saltlamp', name: '염막 등잔', radiusAdd: 2, desc: '소금 유리 갓을 씌운 등잔. 빛이 2 m 더 번진다.' },
  keeper: { id: 'keeper', name: '불지기 등', radiusAdd: 0, shadowDmg: 0.3, chapter: 8, desc: '그늘 계열이 빛 안에서 30% 더 다친다.' },
};

// ------------------------------------------------------------------ 부적 (GDD 11.3 + docs/FUN_REWARDS.md)
/**
 * fx 키는 stats.derived에 합산(정적 효과). proc은 items.js 부적 엔진이 이벤트로 처리하는 조건부 효과 id.
 * maleum 부적은 착용 중 당도 +1/2분. tier: common 일반 | rare 희귀 | epic 영웅 | legend 전설.
 * origin 'drop' = 적·보스 전리품(data/loot.js가 from으로 출처를 찾는다). cost: 대가(없으면 조건부 효과).
 * 정적 fx 키: defense, dodgeCostAdd, str, hpMax, staminaMax, poisonRes, executeMul, oilMul, fallDmgMul, thrustMul, parryWindowAdd,
 *   essenceMul, maleumCdMul, flaskMul(병 회복 가산), staminaRegenAdd(기력 회복 가산), blockStaminaAdd(막기 기력 가산),
 *   detectAdd(거둠이 탐지 가산), weightAdd(장비 무게 가산)
 */
/** openName: 자유 탐험에서 보이는 이름(이야기 속 이름이 자유 탐험에서는 다른 효과로 읽힐 때만 적는다). charmName()으로 읽는다. */
export const CHARMS = {
  salt_knot: { id: 'salt_knot', name: '소금 매듭', origin: 'native', tier: 'common', fx: { defense: 4 }, text: '방어 +4', price: { salt: 40 } },
  shell_bell: { id: 'shell_bell', name: '조개 방울', origin: 'native', tier: 'common', fx: { dodgeCostAdd: -2 }, text: '구르기 기력 −2', price: { salt: 40 } },
  rusty_nail: { id: 'rusty_nail', name: '녹슨 못', origin: 'native', tier: 'common', fx: { str: 1 }, text: '근력 +1' },
  moss_pouch: { id: 'moss_pouch', name: '이끼 주머니', origin: 'native', tier: 'common', fx: { poisonRes: 0.5 }, text: '독 저항' },
  ember_tooth: { id: 'ember_tooth', name: '잿불 이빨', origin: 'native', tier: 'common', fx: { executeMul: 0.10 }, text: '마무리 일격 피해 +10%' },
  lamp_wick: { id: 'lamp_wick', name: '등잔 심지', origin: 'native', tier: 'common', fx: { oilMul: -0.15 }, text: '등불 기름 효율 +15%' },
  net_piece: { id: 'net_piece', name: '그물 조각', origin: 'native', tier: 'common', fx: { fallDmgMul: -0.30 }, text: '낙하 피해 −30%', price: { salt: 50 } },
  harpoon_tip: { id: 'harpoon_tip', name: '작살촉', origin: 'native', tier: 'common', fx: { thrustMul: 0.08 }, text: '찌르기 피해 +8%' },
  white_seal: { id: 'white_seal', name: '흰 도장', origin: 'maleum', tier: 'rare', fx: { parryWindowAdd: 0.03 }, text: '튕겨내기 판정 +0.03초', price: { hp: 8 } },
  receipt: { id: 'receipt', name: '접수표', origin: 'maleum', tier: 'rare', fx: { essenceMul: 0.25 }, text: '진액 +25%', price: { hp: 8 } },
  ledger_page: { id: 'ledger_page', name: '장부 쪽', origin: 'maleum', tier: 'rare', fx: { maleumCdMul: -0.30 }, text: '마름 스킬 재사용 −30%', price: { hp: 8 } },
  ripener: { id: 'ripener', name: '숙성 촉진제', openName: '체력 촉진제', origin: 'maleum', tier: 'rare', fx: { hpMax: 20 }, text: '최대 체력 +20', price: { hp: 8 } },
  // ---- 전리품 부적(적 종류마다 하나. 효과마다 대가나 발동 조건이 붙는다)
  // 단계: 같은 부적이 또 나오면 조각이 되고, 조각 3개에 2단계(t2·r2: 효과가 세진다), 6개를 더 모으면 3단계(r3: 새 규칙이 하나 붙는다).
  husk_thorn: { id: 'husk_thorn', name: '쭉정이 가시', origin: 'drop', tier: 'rare', from: 'chaff', proc: 'nth_hit', n: 4, mul: 1.5, offMul: 0.92, text: '네 번째 타격마다 피해 +50%', cost: '나머지 세 번은 피해 −8%',
    r2: { mul: 1.7 }, t2: '네 번째 타격마다 피해 +70%', r3: '네 번째 타격이 3 m 안의 다른 적에게도 절반의 피해를 준다' },
  seed_husk: { id: 'seed_husk', name: '씨앗 껍질', origin: 'drop', tier: 'rare', from: 'seedbug', proc: 'kill_heal', heal: 0.03, fx: { flaskMul: -0.20 }, text: '처치하면 체력 3% 회복', cost: '소금물 병 회복 −20%',
    r2: { heal: 0.05 }, t2: '처치하면 체력 5% 회복', r3: '처치한 자리에서 씨앗이 터져 2.5 m 안의 적을 다치게 한다' },
  unripe_pit: { id: 'unripe_pit', name: '덜 익은 씨', origin: 'drop', tier: 'rare', from: 'unripe', proc: 'kill_stamina', stamina: 25, fx: { hpMax: -8 }, text: '처치하면 기력 25 회복', cost: '최대 체력 −8',
    r2: { stamina: 40 }, t2: '처치하면 기력 40 회복', r3: '처치한 뒤 2초 동안 기력이 줄지 않는다' },
  shell_tag: { id: 'shell_tag', name: '껍데기 이름표', origin: 'drop', tier: 'rare', from: 'shell', proc: 'parry_buff', mul: 1.5, dur: 6, fx: { blockStaminaAdd: 0.15 }, text: '튕겨낸 뒤 6초 안의 다음 공격 피해 +50%(여러 번 치는 기술은 끝까지)', cost: '막기 기력 소모 +15%',
    r2: { mul: 1.7 }, t2: '튕겨낸 뒤 6초 안의 다음 공격 피해 +70%(여러 번 치는 기술은 끝까지)', r3: '완벽 방어에 성공하면 충격파가 3.5 m 안의 적을 밀어내고 자세를 흔든다' },
  crab_plate: { id: 'crab_plate', name: '게딱지 조각', origin: 'drop', tier: 'rare', from: 'crab', fx: { defense: 10, dodgeCostAdd: 3 }, text: '방어 +10', cost: '구르기 기력 +3', play: true,
    r2: { fx: { defense: 16 } }, t2: '방어 +16', r3: '공격을 막아 내면 때린 상대가 가시에 찔린다' },
  mole_claw: { id: 'mole_claw', name: '녹물 발톱', origin: 'drop', tier: 'rare', from: 'mole', proc: 'back_dmg', mul: 1.3, fx: { staminaMax: -8 }, text: '등 뒤 타격 피해 +30%', cost: '최대 기력 −8',
    r2: { mul: 1.45 }, t2: '등 뒤 타격 피해 +45%', r3: '완벽 회피 뒤 3초 안의 첫 타격은 어디서 치든 등 뒤 타격이 된다' },
  wolf_fang: { id: 'wolf_fang', name: '재눈 송곳니', origin: 'drop', tier: 'rare', from: 'wolf', proc: 'combo_dmg', n: 5, mul: 1.15, text: '연속 타격 5회부터 피해 +15%', cost: '맞으면 연속 타격이 끊긴다',
    r2: { mul: 1.25 }, t2: '연속 타격 5회부터 피해 +25%', r3: '연속 타격 5회 이상일 때 구르면 지나가는 적을 물어뜯는다' },
  deer_antler: { id: 'deer_antler', name: '짓무른 뿔', origin: 'drop', tier: 'epic', from: 'deer', proc: 'heavy_dmg', mul: 1.3, lightMul: 0.9, text: '강공격 피해 +30%', cost: '약공격 피해 −10%',
    r2: { mul: 1.4 }, t2: '강공격 피해 +40%', r3: '끝까지 모은 강공격에 맞은 적은 1.2초 동안 휘청인다' },
  pilgrim_bell: { id: 'pilgrim_bell', name: '순례자의 방울', origin: 'drop', tier: 'epic', from: 'pilgrim', proc: 'dodge_buff', mul: 1.4, dur: 4, fx: { defense: -4 }, text: '공격을 구르기로 흘린 뒤 4초 안의 다음 공격 피해 +40%', cost: '방어 −4',
    r2: { mul: 1.6 }, t2: '공격을 구르기로 흘린 뒤 4초 안의 다음 공격 피해 +60%', r3: '완벽 회피를 하면 방울이 울려 4 m 안의 적이 1.5초 멈칫한다' },
  back_step: { id: 'back_step', name: '거꾸로 난 발자국', origin: 'drop', tier: 'epic', from: 'backwalker', proc: 'back_refund', stamina: 14, fx: { dodgeCostAdd: 2 }, text: '뒤로 구르면 기력 14를 돌려받는다', cost: '구르기 기력 +2', play: true,
    r2: { stamina: 20 }, t2: '뒤로 구르면 기력 20을 돌려받는다', r3: '뒤로 구르면 떠난 자리에 잔상이 남아, 3 m 안의 적이 1초 동안 잔상을 본다' },
  hunter_badge: { id: 'hunter_badge', name: '작황표 배지', origin: 'drop', tier: 'epic', from: 'hunter', proc: 'low_hp_dmg', hp: 0.3, mul: 1.25, fx: { flaskMul: -0.30 }, text: '체력 30% 미만일 때 피해 +25%', cost: '소금물 병 회복 −30%',
    r2: { hp: 0.4, mul: 1.35 }, t2: '체력 40% 미만일 때 피해 +35%', r3: '체력 30% 미만에서 처치하면 소금물 병 하나가 찬다(60초에 한 번)' },
  reaper_hook: { id: 'reaper_hook', name: '거둠이의 갈고리', origin: 'drop', tier: 'legend', from: 'reaper', proc: 'execute_heal', heal: 0.12, fx: { executeMul: 0.30, detectAdd: 0.30 }, text: '마무리 일격 피해 +30%, 마무리 일격으로 처치하면 체력 12% 회복', cost: '거둠이가 30% 더 멀리서 알아챈다',
    r2: { heal: 0.18 }, t2: '마무리 일격 피해 +30%, 마무리 일격으로 처치하면 체력 18% 회복', r3: '마무리 일격으로 처치하면 3.5 m 안의 다른 적도 함께 벤다' },
  // ---- 정예 특성 전용(그 특성을 단 정예에게서만 나온다. 피해를 올리지 않고 싸우는 법을 바꾼다)
  volatile_pod: { id: 'volatile_pod', name: '터지는 씨방', origin: 'drop', tier: 'rare', from: 'affix:volatile', proc: 'cheat_death', revive: 0, fx: { hpMax: -10 }, text: '죽을 피해를 받으면 한 번은 체력 1로 버티고, 터지면서 주변 적을 밀어낸다. 쉼터에서 쉬면 다시 찬다', cost: '최대 체력 −10', play: true,
    r2: { revive: 0.15 }, t2: '죽을 피해를 받으면 한 번은 체력 15%로 버티고, 터지면서 주변 적을 밀어낸다. 쉼터에서 쉬면 다시 찬다', r3: '버틴 뒤 3초 동안 피해를 받지 않는다' },
  ward_shard: { id: 'ward_shard', name: '보호막 조각', origin: 'drop', tier: 'rare', from: 'affix:shield', proc: 'ward', cd: 10, loss: 20, text: '10초 동안 맞지 않으면 보호막이 서서 다음 타격 한 번을 막는다', cost: '보호막이 깨지면 기력 20을 잃는다', play: true,
    r2: { cd: 7 }, t2: '7초 동안 맞지 않으면 보호막이 서서 다음 타격 한 번을 막는다', r3: '보호막이 깨질 때 터져서 2.5 m 안의 적을 휘청이게 한다' },
  command_whistle: { id: 'command_whistle', name: '지휘 호각', origin: 'drop', tier: 'rare', from: 'affix:command', proc: 'kill_rush', dur: 8, dodge: -6, fx: { defense: -3 }, text: '처치하면 8초 동안 구르기 기력 −6', cost: '방어 −3', play: true,
    r2: { dodge: -9 }, t2: '처치하면 8초 동안 구르기 기력 −9', r3: '처치할 때마다 6 m 안의 다른 적이 0.8초 움찔한다' },
  // ---- 보스 첫 처치 보상(전설, 보스마다 하나)
  scale_weight: { id: 'scale_weight', name: '저울추', origin: 'drop', tier: 'legend', from: 'boss:scale', proc: 'poise_dmg', poiseMul: 1.25, fx: { weightAdd: 3 }, text: '자세를 무너뜨리는 힘 +25%', cost: '장비 무게 +3',
    r2: { poiseMul: 1.4 }, t2: '자세를 무너뜨리는 힘 +40%', r3: '적의 자세를 무너뜨릴 때마다 기력 30을 되찾는다' },
  neulbom_barnacle: { id: 'neulbom_barnacle', name: '늘봄 따개비', origin: 'drop', tier: 'legend', from: 'boss:neulbom', fx: { hpMax: 30, staminaRegenAdd: -0.10 }, text: '최대 체력 +30', cost: '기력 회복 −10%', play: true,
    r2: { fx: { hpMax: 45 } }, t2: '최대 체력 +45', r3: '8초 동안 싸우지 않으면 체력이 천천히 찬다(1초에 1.5%)' },
  minkyu_rank: { id: 'minkyu_rank', name: '1위의 완장', origin: 'drop', tier: 'legend', from: 'boss:minkyu', proc: 'full_hp_dmg', mul: 1.2, takenMul: 1.1, text: '체력이 가득일 때 피해 +20%', cost: '받는 피해 +10%',
    r2: { mul: 1.3 }, t2: '체력이 가득일 때 피해 +30%', r3: '체력이 가득일 때 받는 타격은 절반만 받는다' },
  root_sprout: { id: 'root_sprout', name: '뿌리 새순', origin: 'drop', tier: 'legend', from: 'boss:root', proc: 'flask_buff', mul: 1.2, dur: 8, fx: { flaskMul: -0.15 }, text: '소금물 병을 마신 뒤 8초 동안 피해 +20%', cost: '소금물 병 회복 −15%',
    r2: { dur: 12 }, t2: '소금물 병을 마신 뒤 12초 동안 피해 +20%', r3: '효과가 남아 있을 때 처치하면 소금물 병 하나를 돌려받는다(한 병에 한 번)' },
  // ---- 다음 회차 전용(2회차부터 보스마다 하나 더. 피해가 아니라 움직임·방어·자원을 바꾼다)
  scale_beam: { id: 'scale_beam', name: '기운 저울대', origin: 'drop', tier: 'legend', from: 'cycle:scale', fx: { weightAdd: -5, defense: -6 }, text: '장비 무게 −5(더 가볍게 구른다)', cost: '방어 −6', play: true,
    r2: { fx: { weightAdd: -7 } }, t2: '장비 무게 −7(더 가볍게 구른다)', r3: '구른 직후 1초 동안 기력이 줄지 않는다' },
  spore_sac: { id: 'spore_sac', name: '늘봄 포자주머니', origin: 'drop', tier: 'legend', from: 'cycle:neulbom', proc: 'sip_guard', dur: 2.5, takenMul: 0.4, fx: { flaskMul: -0.10 }, text: '소금물 병을 마시기 시작한 뒤 2.5초 동안 받는 피해 −60%', cost: '소금물 병 회복 −10%', play: true,
    r2: { takenMul: 0.2 }, t2: '소금물 병을 마시기 시작한 뒤 2.5초 동안 받는 피해 −80%', r3: '병을 마시면 포자가 퍼져 3 m 안의 적이 1초 멈칫한다' },
  second_band: { id: 'second_band', name: '2위의 완장', origin: 'drop', tier: 'legend', from: 'cycle:minkyu', proc: 'parry_stamina', stamina: 20, fx: { staminaMax: -10 }, text: '튕겨내면 기력 20을 되찾는다', cost: '최대 기력 −10', play: true,
    r2: { stamina: 30 }, t2: '튕겨내면 기력 30을 되찾는다', r3: '완벽 방어에 성공하면 기력이 모두 차고 무기 기술을 바로 다시 쓸 수 있다' },
  root_knot: { id: 'root_knot', name: '뿌리 매듭', origin: 'drop', tier: 'legend', from: 'cycle:root', proc: 'land_shock', radius: 4, fx: { fallDmgMul: -1, dodgeCostAdd: 2 }, text: '낙하 피해를 받지 않는다(죽을 높이는 그대로다). 높은 곳에서 착지하면 4 m 안의 적이 넘어진다', cost: '구르기 기력 +2', play: true,
    r2: { radius: 6 }, t2: '낙하 피해를 받지 않는다(죽을 높이는 그대로다). 높은 곳에서 착지하면 6 m 안의 적이 넘어진다', r3: '착지한 뒤 3초 안의 첫 타격은 등 뒤 타격이 된다' },
};
/** 화면에 적을 부적 이름. open: 자유 탐험인가 */
export function charmName(id, open) { const C = CHARMS[id]; return C ? (open && C.openName) || C.name : ''; }
/** 부적 단계: 조각 3개에 2단계, 6개를 더 모으면 3단계. 전리품 부적(r3가 있는 것)만 오른다. */
export const CHARM_RANK_MAX = 3;
export const SHARD_NEED = [3, 6];
export function charmRankOf(shards) { const n = shards | 0; return n >= SHARD_NEED[0] + SHARD_NEED[1] ? 3 : n >= SHARD_NEED[0] ? 2 : 1; }
export function charmRankable(id) { return !!CHARMS[id]?.r3; }
/** 다음 단계까지: {have, need} (3단계면 null). */
export function shardProgress(shards) {
  const n = shards | 0;
  if (n >= SHARD_NEED[0] + SHARD_NEED[1]) return null;
  return n >= SHARD_NEED[0] ? { have: n - SHARD_NEED[0], need: SHARD_NEED[1] } : { have: n, need: SHARD_NEED[0] };
}
const _rankDef = {};
/** 단계가 반영된 부적 정의(2단계부터 r2의 수치가 덮어쓴다. fx는 키 단위로 합친다). */
export function charmDef(id, rank = 1) {
  const C = CHARMS[id];
  if (!C || rank < 2 || !C.r2) return C || null;
  return _rankDef[id] || (_rankDef[id] = { ...C, ...C.r2, fx: C.r2.fx ? { ...(C.fx || {}), ...C.r2.fx } : C.fx });
}
/** 세트 효과: 두 부적을 함께 끼면 붙는다. fx는 정적 합산, proc은 부적 엔진. */
export const CHARM_SETS = [
  { id: 'dry_husk', name: '마른 껍질', parts: ['husk_thorn', 'seed_husk'], proc: 'set_kill_stamina', stamina: 10, text: '처치하면 기력 10 회복' },
  { id: 'prey_eye', name: '사냥감의 눈', parts: ['mole_claw', 'wolf_fang'], proc: 'set_back', mul: 1.15, text: '등 뒤 타격 피해 +15% 추가' },
  { id: 'office', name: '관리 소속', parts: ['shell_tag', 'reaper_hook'], fx: { parryWindowAdd: 0.02 }, text: '튕겨내기 판정 +0.02초' },
  { id: 'top_rank', name: '작황표 상위권', parts: ['hunter_badge', 'minkyu_rank'], fx: { staminaMax: 15 }, text: '최대 기력 +15' },
];
/** 착용 중인 부적 배열에서 발동한 세트 목록. */
export function activeSets(equipped) {
  const eq = Array.isArray(equipped) ? equipped : [];
  return CHARM_SETS.filter((s) => s.parts.every((id) => eq.includes(id)));
}
/** 부적 한 줄 설명: 효과(단계 반영) + 3단계 규칙 + 대가. */
export function charmLine(id, rank = 1) {
  const c = CHARMS[id];
  if (!c) return '';
  let t = rank >= 2 && c.t2 ? c.t2 : c.text;
  if (rank >= 3 && c.r3) t += `. ${c.r3}`;
  return c.cost ? `${t}. 대가: ${c.cost}` : t;
}
export const CHARM_ORDER = Object.keys(CHARMS);
export const CHARM_SLOTS_BASE = 2, CHARM_SLOTS_MAX = 4;
/** 화에 따른 최소 부적 칸(1화 2, 4화 3, 7화 4). quests가 addCharmSlot()을 직접 불러도 된다. */
export function charmSlotsForChapter(ch) { return ch >= 7 ? 4 : ch >= 4 ? 3 : 2; }
export const MALEUM_CHARM_SUGAR_SEC = 120;   // 마름제 부적 1개당 당도 +1 / 120초

// ------------------------------------------------------------------ 소모품 (GDD 11.4)
/** key는 state.items 필드. max: 소지 상한. quick: 퀵아이템(V)으로 쓸 수 있음. */
export const CONSUMABLES = {
  flask: { id: 'flask', name: '소금물 병', desc: '0.8초 동안 체력 40% 회복. 마시는 동안 걸음이 느려진다. 쉼터에서 다시 찬다.' },
  ampoule: { id: 'ampoule', name: '회복 앰플', quick: true, max: 3, heal: 0.6, sugar: 4, price: { hp: 2 }, desc: '즉시 체력 60% 회복. 당도 +4. 반품 불가.' },
  oilCan: { id: 'oilCan', name: '등불 기름', quick: true, max: 5, oil: 50, price: { salt: 6 }, desc: '등불 기름 +50.' },
  saltPinch: { id: 'saltPinch', name: '소금 한 줌', quick: true, max: 20, radius: 4, desc: '씨앗벌레를 녹이고 쭉정이를 2초 붙잡아 둔다. 소금 뿌리기를 배워야 쓸 수 있다.' },
  emberPot: { id: 'emberPot', name: '불씨 단지', quick: true, max: 5, radius: 3, dur: 6, dps: 10, price: { salt: 15 }, desc: '던지면 반경 3 m가 6초 동안 탄다. 시체도 태운다.' },
  echoShard: { id: 'echoShard', name: '잔향 조각', quick: true, max: 9, desc: '태운 기억 1칸을 되찾는다. 이름 글자는 돌아오지 않는다.' },
  essenceLump: { id: 'essenceLump', name: '진액 덩이', quick: true, max: 99, essence: 200, desc: '쥐어짜면 진액 +200.' },
  essenceLumpBig: { id: 'essenceLumpBig', name: '큰 진액 덩이', quick: true, max: 99, essence: 500, desc: '쥐어짜면 진액 +500.' },
  tonic: { id: 'tonic', name: '약초 달인 물', quick: true, max: 5, heal: 0.25, dur: 6, desc: '6초에 걸쳐 체력 25% 회복. 마시는 동작이 없다. 쉼터에서 약초 3으로 달인다.' },
  whetstone: { id: 'whetstone', name: '재얼음 숫돌', quick: true, max: 5, mul: 1.12, dur: 60, desc: '60초 동안 무기 피해 +12%. 쉼터에서 재얼음 2와 고철 1로 깎는다.' },
  flaskShard: { id: 'flaskShard', name: '소금물 병 조각', max: 99, price: { hp: 10 }, desc: '두 개를 맞추면 병이 하나 는다(최대 6).' },
};
export const FLASK_BASE = 3, FLASK_MAX = 6, FLASK_SHARDS_PER = 2;
export const OIL_MAX = 100;
export const QUICK_DEFAULT = ['ampoule', 'emberPot', 'saltPinch', 'oilCan'];
export const QUICK_POOL = ['ampoule', 'tonic', 'whetstone', 'emberPot', 'saltPinch', 'oilCan', 'echoShard', 'essenceLump', 'essenceLumpBig'];
/** 쉼터 제작(재료 소비처). need: state.items 재료, give: 소모품 id. */
export const RECIPES = [
  { id: 'tonic', give: 'tonic', n: 1, need: { herb: 3 }, label: '약초 달이기' },
  { id: 'whetstone', give: 'whetstone', n: 1, need: { iceShard: 2, scrap: 1 }, label: '숫돌 깎기' },
  { id: 'emberPot', give: 'emberPot', n: 1, need: { herb: 2, scrap: 2 }, label: '불씨 단지 빚기' },
];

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
  iceShard: { id: 'iceShard', name: '재얼음', desc: '재가 섞여 얼어붙은 고원의 얼음. 무기 강화에 쓰고, 쉼터에서 숫돌로 깎는다.' },
  herb: { id: 'herb', name: '약초', desc: '숲과 해안의 쓴 풀. 쉼터에서 달이면 약이 된다.' },
  coreStone: { id: 'coreStone', name: '과심석', desc: '무기 강화 재료. 갱도 깊은 곳의 씨앗 모양 돌로, 밤의 거둠이와 보스가 품고 있다.' },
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
  { region: 3, item: 'spore', give: 'herb', label: '약초 따기', glow: '#8aa58e' },
  { region: 4, item: 'frost', give: 'iceShard', label: '재얼음 캐기', glow: '#b6c4d4' },
];

/** 모든 표시용 id(재료·소모품·채집 모양 키). collect.js는 ITEMS[id].name/icon을 토스트에 쓴다. */
export const ITEMS = {
  salt: { name: '소금', icon: '◇', kind: 'currency', color: '#c9c6bb', desc: '원주민 화폐. 죽어도 잃지 않는다.' },
  essence: { name: '진액', icon: '◆', kind: 'currency', color: '#c98a2e', desc: '경험치이자 마름 화폐. 쉼터에서 숙성(레벨 업)에 쓴다. 죽으면 낙과 자국에 남는다.' },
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
export function itemDesc(id) { return ITEMS[id]?.desc || charmLine(id) || ARMOR[id]?.desc || LAMPS[id]?.desc || ''; }
