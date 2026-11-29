// 전리품 표(docs/FUN_REWARDS.md). 순수 데이터와 순수 함수만 둔다(Node 확인 도구가 그대로 import 한다).
// 굴림은 systems/loot.js가 'enemy:dead' / 'boss:dead' 이벤트에서 부른다. 적 코드(enemies.js)에는 굴림을 넣지 않는다.
import { CHARMS, charmRankable, SHARD_NEED } from './items.js';
import { ENEMIES, AFFIXES } from './enemies.js';

// ------------------------------------------------------------------ 등급
/** 등급 4단. color는 월드 표시·알림 글자색, sfx는 core/audio 효과음 이름. */
export const RARITY = {
  common: { id: 'common', label: '일반', color: '#b9b3a8', rank: 0, sfx: 'pickup', pillar: false },
  rare: { id: 'rare', label: '희귀', color: '#5aa2d6', rank: 1, sfx: 'chime', pillar: true },
  epic: { id: 'epic', label: '영웅', color: '#a773e0', rank: 2, sfx: 'discover', pillar: true },
  legend: { id: 'legend', label: '전설', color: '#f0a030', rank: 3, sfx: 'beacon', pillar: true },
};
export const TIER_ORDER = ['common', 'rare', 'epic', 'legend'];
export function tierRank(t) { return RARITY[t]?.rank ?? 0; }

// ------------------------------------------------------------------ 확률
/**
 * 적 종류별 처치 1회당 등급 확률 [일반, 희귀, 영웅, 전설] (나머지는 빈손).
 * pity: 이 적 1회가 '빈손 횟수'에 더하는 값(씨앗벌레는 쉽게 불어나므로 0.25).
 * milestone: 이만큼 처치하면 이 적의 부적을 확정으로 준다(아직 없을 때).
 */
export const DROP_RATES = {
  seedbug: { p: [0.10, 0.012, 0, 0], pity: 0.25, milestone: 60 },
  chaff: { p: [0.26, 0.045, 0.004, 0], pity: 1, milestone: 40 },
  unripe: { p: [0.32, 0.06, 0.006, 0], pity: 1, milestone: 30 },
  shell: { p: [0.36, 0.07, 0.012, 0.001], pity: 1, milestone: 30 },
  crab: { p: [0.36, 0.07, 0.010, 0], pity: 1, milestone: 30 },
  mole: { p: [0.36, 0.07, 0.010, 0], pity: 1, milestone: 30 },
  wolf: { p: [0.30, 0.06, 0.008, 0], pity: 1, milestone: 30 },
  deer: { p: [0.38, 0.08, 0.030, 0.001], pity: 1, milestone: 25 },
  pilgrim: { p: [0.38, 0.08, 0.030, 0.001], pity: 1, milestone: 25 },
  backwalker: { p: [0.38, 0.08, 0.015, 0.001], pity: 1, milestone: 25 },
  hunter: { p: [0.60, 0.22, 0.08, 0.01], pity: 2, milestone: 6 },
  reaper: { p: [1.0, 0.50, 0.25, 0.08], pity: 4, milestone: 4 },
};
export const DEFAULT_RATE = { p: [0.30, 0.06, 0.008, 0], pity: 1, milestone: 0 };

/** 운 보정(희귀 이상 확률에 곱한다). */
export const LUCK = {
  elite: 2.5,            // 정예(거둠이·사냥꾼은 표 자체가 높으므로 제외)
  execute: 1.5,          // 마무리 일격으로 처치
  combo5: 1.25, combo10: 1.5, // 연속 타격 5 / 10 이상에서 처치(combat:combo의 수)
  affix: 0.5,            // 정예 특성 하나당 +50%(최대 3개)
  cycle: 0.5,            // 회차 하나당 +50%(최대 +150%)
  max: 6,
};
/** 빈손 보호: 희귀 이상 없이 PITY_SOFT를 넘기면 확률이 오르고, PITY_HARD에서 희귀 이상 확정. */
export const PITY_SOFT = 10, PITY_HARD = 16, PITY_STEP = 0.25;
/** 희귀 이상이 나왔을 때 그 적의 부적이 나올 확률, 그리고 부적 없이 지나간 희귀 이상 횟수 상한. */
export const CHARM_CHANCE = 0.6, CHARM_DRY_MAX = 3, COMMON_CHARM_CHANCE = 0.06;
/** 이미 가진 부적이 또 나올 차례면 '조각'이 된다. 희귀 이상에서 조각이 나올 확률과 등급별 개수. */
export const SHARD_CHANCE = 0.65;
export const SHARD_N = { rare: 1, epic: 2, legend: 3 };
/** 조각을 다 모으는 데 드는 수(3 + 6 = 9). 그 뒤로는 조각 대신 강화 재료가 나온다. */
export const SHARD_FULL = SHARD_NEED[0] + SHARD_NEED[1];
/** 정예는 그 적 부적의 조각 하나를 확정으로 준다(회차마다 +1, 최대 3). */
export function eliteShardN(cycle = 0) { return 1 + Math.max(0, Math.min(2, cycle | 0)); }
/** 정예 특성 전용 부적: 그 특성을 단 정예를 잡으면 이 확률로 나오고, 세 번째에는 확정이다. 가진 뒤에는 같은 확률로 조각. */
export const AFFIX_CHARM_CHANCE = 0.34;

/** 과심석(무기 강화 재료): 밤의 거둠이 확정 1, 사냥꾼 8%, 정예 6%, 보스 첫 처치 확정 1, 보스 재처치 35%. */
export const CORE_STONE = { reaper: 1, hunter: 0.08, elite: 0.06, bossFirst: 1, bossAgain: 0.35 };

/** ctx: {elite, execute, combo, affixes(배열 또는 개수), cycle} → 희귀 이상 확률 배율 */
export function luckMul(kind, ctx = {}) {
  let m = 1;
  if (ctx.elite && kind !== 'reaper' && kind !== 'hunter') m *= LUCK.elite;
  if (ctx.execute) m *= LUCK.execute;
  const c = ctx.combo || 0;
  if (c >= 10) m *= LUCK.combo10; else if (c >= 5) m *= LUCK.combo5;
  const a = Array.isArray(ctx.affixes) ? ctx.affixes.length : (ctx.affixes | 0);
  if (a > 0) m *= 1 + LUCK.affix * Math.min(3, a);
  if (ctx.cycle > 0) m *= 1 + LUCK.cycle * Math.min(3, ctx.cycle);
  return Math.min(LUCK.max, m);
}

// ------------------------------------------------------------------ 내용물
// 항목: [id, 가중치, 최소, 최대]. id 'salt' = 소금, 그 밖은 state.items 필드(data/items.js).
// 희귀 이상(빛기둥)은 부적·조각이 우선이고, 아니면 강화 재료다. 소모품(약초 달인 물·숫돌·불씨 단지·등불 기름)은 일반 등급에서 나온다.
const GENERIC = {
  common: [['scrap', 3, 1, 2], ['herb', 3, 1, 2], ['saltPinch', 1, 1, 1], ['salt', 2, 2, 4], ['tonic', 1, 1, 1], ['oilCan', 1, 1, 1]],
  rare: [['flaskShard', 3, 1, 1], ['iceShard', 3, 2, 3], ['scrap', 3, 3, 5]],
  epic: [['coreStone', 3, 1, 1], ['flaskShard', 2, 1, 1], ['iceShard', 2, 3, 4], ['echoShard', 1, 1, 1]],
  legend: [['coreStone', 4, 2, 2], ['echoShard', 1, 1, 1]],
};
/** 강화 재료(희귀 이상 표의 내용물 분류용). 그 밖의 아이템 id는 소모품으로 센다. */
export const UPGRADE_MATS = new Set(['scrap', 'iceShard', 'coreStone', 'flaskShard']);
/** 적 종류별 일반 등급 재료(그 적다운 것). 없으면 GENERIC.common. */
const COMMON_BY_KIND = {
  seedbug: [['herb', 3, 1, 1], ['saltPinch', 1, 1, 1]],
  chaff: [['herb', 4, 1, 2], ['scrap', 3, 1, 1], ['saltPinch', 1, 1, 1], ['tonic', 1, 1, 1]],
  unripe: [['herb', 5, 1, 2], ['salt', 1, 2, 3], ['tonic', 1, 1, 1]],
  shell: [['scrap', 5, 1, 3], ['oilCan', 1, 1, 1], ['salt', 1, 2, 4], ['whetstone', 1, 1, 1]],
  crab: [['salt', 4, 3, 6], ['saltPinch', 2, 1, 2], ['herb', 1, 1, 1], ['emberPot', 1, 1, 1]],
  mole: [['scrap', 6, 2, 3], ['iceShard', 1, 1, 1], ['whetstone', 1, 1, 1]],
  wolf: [['iceShard', 5, 1, 2], ['herb', 1, 1, 1], ['whetstone', 1, 1, 1]],
  deer: [['herb', 6, 2, 3], ['scrap', 1, 1, 1], ['tonic', 1, 1, 1]],
  pilgrim: [['herb', 3, 1, 2], ['oilCan', 2, 1, 1], ['salt', 1, 3, 5], ['tonic', 1, 1, 1]],
  backwalker: [['herb', 2, 1, 2], ['scrap', 2, 1, 2], ['emberPot', 1, 1, 1]],
  hunter: [['scrap', 3, 2, 4], ['salt', 3, 6, 12], ['emberPot', 1, 1, 1], ['whetstone', 1, 1, 1]],
  reaper: [['scrap', 2, 3, 5], ['iceShard', 2, 2, 3], ['tonic', 2, 1, 1]],
};
/** 출처가 없던 원주민제 부적 4종: 일반 등급이 나왔을 때 낮은 확률로 섞인다. */
const COMMON_CHARM_BY_KIND = { chaff: 'rusty_nail', mole: 'rusty_nail', wolf: 'ember_tooth', deer: 'moss_pouch', pilgrim: 'moss_pouch', crab: 'harpoon_tip', unripe: 'ember_tooth' };

/** 그 적(또는 보스 'boss:id', 회차 'cycle:id', 정예 특성 'affix:id')이 주는 전리품 부적 id 목록. */
export function charmsFrom(source) { return Object.values(CHARMS).filter((c) => c.origin === 'drop' && c.from === source).map((c) => c.id); }
/** 정예 특성 id → 그 특성 전용 부적 id(없으면 null). */
export function affixCharm(affixId) { return charmsFrom('affix:' + affixId)[0] || null; }
/** 전용 부적이 있는 정예 특성 목록 [{affix, name, charm}] (사냥 기록 화면용). */
export function affixCharms() {
  return Object.values(CHARMS).filter((c) => c.origin === 'drop' && String(c.from).startsWith('affix:')).map((c) => { const a = c.from.slice(6); return { affix: a, name: AFFIXES?.[a]?.name || a, charm: c.id }; });
}
function affixIds(v) { return Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.id)).filter(Boolean) : []; }
export function commonCharmOf(kind) { return COMMON_CHARM_BY_KIND[kind] || null; }

function pickWeighted(list, rng) {
  let sum = 0;
  for (const e of list) sum += e[1];
  let r = rng() * sum;
  for (const e of list) { r -= e[1]; if (r <= 0) return e; }
  return list[list.length - 1];
}
function fromTable(table, tier, rng, ctx) {
  let e = pickWeighted(table, rng);
  // 병이 이미 가득(최대 6)이면 병 조각 대신 고철
  if (e[0] === 'flaskShard' && ctx.flaskMaxed) e = ['scrap', 1, 3, 5];
  const n = e[2] + Math.floor(rng() * (e[3] - e[2] + 1));
  return { kind: e[0] === 'salt' ? 'salt' : 'item', id: e[0], n, tier };
}

/** 새 굴림 상태(state.loot.roll). dry: 희귀 이상 없이 지나간 가중 처치 수, charmDry: 적 종류별 부적 없이 지나간 희귀 이상 횟수. */
export function newRollState() { return { dry: 0, charmDry: {} }; }

/**
 * 등급 하나를 굴린다. null = 빈손. roll.dry를 갱신한다.
 * 반환 {tier, pity} — pity: 빈손 보호로 나온 것인지.
 */
export function rollTier(kind, ctx, rng, roll) {
  const R = DROP_RATES[kind] || DEFAULT_RATE;
  const m = luckMul(kind, ctx);
  const soft = roll.dry > PITY_SOFT ? 1 + PITY_STEP * (roll.dry - PITY_SOFT) : 1;
  let pL = R.p[3] * m, pE = R.p[2] * m, pR = R.p[1] * m * soft;
  const hi = pL + pE + pR;
  if (hi > 0.95) { const k = 0.95 / hi; pL *= k; pE *= k; pR *= k; }
  const pC = Math.min(R.p[0], 1 - (pL + pE + pR));
  const r = rng();
  let tier = null;
  if (r < pL) tier = 'legend';
  else if (r < pL + pE) tier = 'epic';
  else if (r < pL + pE + pR) tier = 'rare';
  else if (r < pL + pE + pR + pC) tier = 'common';
  let pity = false;
  if (tier === null || tier === 'common') {
    roll.dry += R.pity;
    if (roll.dry >= PITY_HARD && (R.p[1] > 0)) {
      // 확정: 희귀 이상 안에서의 비율은 그대로
      const sum = R.p[1] + R.p[2] + R.p[3];
      const q = rng() * sum;
      tier = q < R.p[3] ? 'legend' : q < R.p[3] + R.p[2] ? 'epic' : 'rare';
      pity = true;
    }
  }
  if (tier && tier !== 'common') roll.dry = 0;
  return { tier, pity };
}

/**
 * 적 처치 1회의 전리품 목록. 순수 함수(roll만 갱신).
 * ctx: {elite, execute, combo, affixes(id 배열 또는 개수), cycle, flaskMaxed, kills(이 적 누적 처치 수, 이번 포함),
 *       owned(Set|배열: 가진 부적), shards({부적 id: 조각 수})}
 * 반환 [{kind:'item'|'salt'|'charm'|'shard', id, n, tier, pity?, milestone?, bonus?, elite?, affix?}]
 * 희귀 이상: ① 아직 없는 그 적의 부적 → ② 가진 부적의 조각 → ③ 강화 재료. 정예는 조각 하나가 확정으로 더 붙는다.
 */
export function rollDrops(kind, ctx = {}, rng = Math.random, roll = newRollState()) {
  const out = [];
  const R = DROP_RATES[kind] || DEFAULT_RATE;
  const owned = ctx.owned instanceof Set ? ctx.owned : new Set(ctx.owned || []);
  const shards = { ...(ctx.shards || {}) };
  const cycle = Math.max(0, ctx.cycle | 0);
  const all = charmsFrom(kind);
  /** 조각을 줄 부적: 아직 3단계가 아닌 것(가진 것 먼저) */
  const shardTarget = () => all.filter((id) => charmRankable(id) && (shards[id] | 0) < SHARD_FULL).sort((a, b) => (owned.has(b) ? 1 : 0) - (owned.has(a) ? 1 : 0))[0] || null;
  const pushShard = (id, n, tier, extra) => { shards[id] = (shards[id] | 0) + n; out.push({ kind: 'shard', id, n, tier, ...extra }); };
  const { tier, pity } = rollTier(kind, ctx, rng, roll);
  let charmGiven = false;
  if (tier === 'common') {
    const cc = commonCharmOf(kind);
    if (cc && !owned.has(cc) && rng() < COMMON_CHARM_CHANCE) { out.push({ kind: 'charm', id: cc, n: 1, tier: 'common' }); owned.add(cc); }
    else out.push(fromTable(COMMON_BY_KIND[kind] || GENERIC.common, 'common', rng, ctx));
  } else if (tier) {
    // 이 등급 이하의 미획득 부적이 있으면 60%, 세 번 연속 빗나가면 확정
    const cand = all.filter((id) => !owned.has(id) && tierRank(CHARMS[id].tier) <= tierRank(tier));
    const dry = roll.charmDry[kind] || 0;
    const st = shardTarget();
    if (cand.length && (rng() < CHARM_CHANCE || dry + 1 >= CHARM_DRY_MAX)) {
      const id = cand[Math.floor(rng() * cand.length)];
      out.push({ kind: 'charm', id, n: 1, tier: CHARMS[id].tier, pity });
      owned.add(id); charmGiven = true; roll.charmDry[kind] = 0;
    } else if (st && rng() < SHARD_CHANCE) {
      if (cand.length) roll.charmDry[kind] = dry + 1;
      pushShard(st, (SHARD_N[tier] || 1) + Math.min(2, cycle), tier, pity ? { pity: true } : null);
    } else {
      if (cand.length) roll.charmDry[kind] = dry + 1;
      const d = fromTable(GENERIC[tier], tier, rng, ctx);
      if (pity) d.pity = true;
      out.push(d);
    }
  }
  // 처치 수 확정 보상: milestone 번째 처치에서 아직 없는 부적 하나
  if (!charmGiven && R.milestone > 0 && (ctx.kills | 0) >= R.milestone) {
    const left = all.filter((id) => !owned.has(id));
    if (left.length) { out.push({ kind: 'charm', id: left[0], n: 1, tier: CHARMS[left[0]].tier, milestone: true }); owned.add(left[0]); }
  }
  // 정예: 그 적 부적의 조각 하나 확정(쓰러뜨린 것의 힘이 내 것이 된다)
  if (ctx.elite) { const st = shardTarget(); if (st) pushShard(st, eliteShardN(cycle), 'rare', { elite: true }); }
  // 정예 특성 전용 부적(폭발·보호막·지휘): 없으면 부적, 있으면 조각
  for (const a of affixIds(ctx.affixes)) {
    const id = affixCharm(a);
    if (!id) continue;
    const key = 'affix:' + a, dry = roll.charmDry[key] || 0;
    if (!owned.has(id)) {
      if (rng() < AFFIX_CHARM_CHANCE || dry + 1 >= CHARM_DRY_MAX) { out.push({ kind: 'charm', id, n: 1, tier: CHARMS[id].tier, affix: a }); owned.add(id); roll.charmDry[key] = 0; }
      else roll.charmDry[key] = dry + 1;
    } else if ((shards[id] | 0) < SHARD_FULL && rng() < AFFIX_CHARM_CHANCE) pushShard(id, eliteShardN(cycle), 'rare', { affix: a });
  }
  // 과심석(강화 재료의 반복 획득처)
  let core = 0;
  if (kind === 'reaper') core = CORE_STONE.reaper;
  else if (kind === 'hunter') core = rng() < CORE_STONE.hunter ? 1 : 0;
  else if (ctx.elite || (Array.isArray(ctx.affixes) ? ctx.affixes.length : ctx.affixes) > 0) core = rng() < CORE_STONE.elite ? 1 : 0;
  if (core > 0) out.push({ kind: 'item', id: 'coreStone', n: core, tier: 'epic', bonus: true });
  return out;
}

// ------------------------------------------------------------------ 보스
/**
 * 보스 첫 처치 확정 보상(전설 부적 1 + 과심석 1 + 덤). 다시 잡으면 과심석 35% + 영웅 등급 재료 1개.
 * 다음 회차(cycle ≥ 1)의 첫 처치: 회차 전용 전설 부적(cycleCharm)이 하나 더 나온다. 이미 가진 보스 부적은 조각 3 × 회차로 바뀐다
 * (2회차에 2단계, 3회차에 3단계). 그래서 회차마다 보스 하나에서 새 전설이나 전설의 새 규칙이 하나씩 열린다.
 */
export const BOSS_LOOT = {
  scale: { charm: 'scale_weight', cycleCharm: 'scale_beam', items: [['coreStone', 1], ['flaskShard', 1]] },
  neulbom: { charm: 'neulbom_barnacle', cycleCharm: 'spore_sac', items: [['coreStone', 1], ['echoShard', 1]] },
  minkyu: { charm: 'minkyu_rank', cycleCharm: 'second_band', items: [['coreStone', 1], ['whetstone', 2]] },
  root: { charm: 'root_sprout', cycleCharm: 'root_knot', items: [['coreStone', 2], ['echoShard', 1]] },
};
export const BOSS_SHARDS_PER_CYCLE = 3;
export function rollBoss(id, first, ctx = {}, rng = Math.random) {
  const B = BOSS_LOOT[id] || { charm: null, items: [['coreStone', 1]] };
  const owned = ctx.owned instanceof Set ? ctx.owned : new Set(ctx.owned || []);
  const shards = ctx.shards || {};
  const cycle = Math.max(0, ctx.cycle | 0);
  const out = [];
  const charmOrShards = (cid) => {
    if (!cid || !CHARMS[cid]) return;
    if (!owned.has(cid)) out.push({ kind: 'charm', id: cid, n: 1, tier: 'legend', first: !!first });
    else if (first && cycle > 0 && (shards[cid] | 0) < SHARD_FULL) out.push({ kind: 'shard', id: cid, n: BOSS_SHARDS_PER_CYCLE * cycle, tier: 'legend', first: true });
  };
  charmOrShards(B.charm);
  if (first && cycle > 0) charmOrShards(B.cycleCharm);
  if (first) for (const [iid, n] of B.items) out.push({ kind: 'item', id: iid, n, tier: iid === 'coreStone' || iid === 'echoShard' ? 'epic' : 'rare' });
  else {
    if (rng() < CORE_STONE.bossAgain) out.push({ kind: 'item', id: 'coreStone', n: 1, tier: 'epic' });
    out.push(fromTable(GENERIC.epic, 'epic', rng, ctx));
  }
  return out;
}

// ------------------------------------------------------------------ 보상 박자(진액)
/** 첫 처치 보상: 그 적의 기본 진액 × 1.0(지역 보정 없이, 한 번만). */
export const FIRST_KILL_MUL = 1.0;
export function firstKillEssence(kind) { return Math.round((ENEMIES[kind]?.essence || 0) * FIRST_KILL_MUL); }
/** 솜씨 보상: 연속 타격 5 이상 +8%, 10 이상 +15%, 한 대도 맞지 않은 싸움 +8% (처치 진액 기준, 합산). */
export const STYLE = { combo5: 0.08, combo10: 0.15, clean: 0.08, cleanSec: 12 };
export function styleBonus(essence, { combo = 0, clean = false } = {}) {
  let k = 0;
  if (combo >= 10) k += STYLE.combo10; else if (combo >= 5) k += STYLE.combo5;
  if (clean) k += STYLE.clean;
  return { extra: Math.round((essence || 0) * k), rate: k };
}

// ------------------------------------------------------------------ 숨은 꾸러미(랜드마크 옆, 한 번만)
/** 멀리서 빛기둥이 보인다. 2 m 안으로 들어가면 줍는다. y는 실행 시 지면에서 잡는다. */
export const CACHES = [
  { id: 'c_wreck', name: '객차 잔해', x: -248, z: 373, tier: 'rare', items: [['scrap', 6], ['tonic', 1]] },
  { id: 'c_crater', name: '착지 자국', x: -474, z: 462, tier: 'rare', items: [['herb', 4], ['flaskShard', 1]] },
  { id: 'c_needle', name: '바늘바위', x: 920, z: 870, tier: 'epic', items: [['whetstone', 2], ['saltPinch', 3], ['salt', 30]] },
  { id: 'c_shaft', name: '과심석 갱도', x: 713, z: -149, tier: 'epic', items: [['coreStone', 1], ['scrap', 6]] },
  { id: 'c_pilgrim', name: '순례자 길', x: -462, z: -219, tier: 'rare', items: [['tonic', 2], ['oilCan', 1]] },
  { id: 'c_frozen', name: '얼어붙은 낙과의 숲', x: -66, z: -474, tier: 'epic', items: [['echoShard', 1], ['iceShard', 4]] },
  { id: 'c_beacon5', name: '봉화탑 5', x: 131, z: -818, tier: 'epic', items: [['coreStone', 1], ['iceShard', 3]] },
  { id: 'c_rim', name: '깊은목 테두리', x: 6, z: -188, tier: 'legend', items: [['coreStone', 2], ['echoShard', 1]] },
];

// ------------------------------------------------------------------ 다음 회차
/**
 * 회차마다 적 체력·공격 ×1.4(곱), 희귀 이상 확률 +50%, 조각 +1(최대 +2), 보스마다 새 전설 부적이나 전설의 새 단계.
 * 적 능력치 배율은 적 쪽이 스폰할 때 game.state.loot.cycle을 읽어 적용한다(여기서는 수치만 알려 준다).
 */
export const CYCLE = { enemyMul: 1.4, max: 3 };
export function cycleEnemyMul(cycle) { return Math.pow(CYCLE.enemyMul, Math.max(0, Math.min(CYCLE.max, cycle | 0))); }

/** 사냥 기록 화면용: 이 적에게서 나올 수 있는 것 요약. */
export function dropHints(kind) {
  const R = DROP_RATES[kind] || DEFAULT_RATE;
  return { charms: charmsFrom(kind), common: commonCharmOf(kind), milestone: R.milestone, core: kind === 'reaper' ? '확정' : kind === 'hunter' ? '낮은 확률' : null };
}
