// 자유 탐험의 경제 시뮬레이션: 은화·과심석이 레벨에 따라 얼마나 모이고, 강화·상점·능력치가 그 값을 하는가.
// 실제 items/stats 시스템과 자료 표를 그대로 쓴다(DOM 없음). 난수는 정해진 씨앗이라 돌릴 때마다 같은 표가 나온다.
//   1) 무기 강화 +1~+8: 값, 배율, 진행 단계 조건, 작업대 한도. 이야기 모드는 +5까지 예전 그대로
//   2) 한 판(지역 0 → 5 → 최종 보스): 지역마다 은화·과심석·레벨·단계. 보통 한 판에 무기 하나는 +8에 닿고 둘은 닿지 못한다(전부 끝내면 둘, 셋은 안 된다)
//   3) 쓸 곳: 상점·강화·조각·다시 나누기. 어느 때나 다음에 살 것이 있다
//   4) 능력치 10점의 값: 의지가 근력과 비슷하다
//   5) 능력치 다시 나누기: 점수 합이 새 저장과 옛 저장 모두 그대로
// node --import ./tools/_nocss.mjs tools/economy.sim.mjs
import * as THREE from 'three';
import { EventBus } from '../src/core/events.js';
import { newState } from '../src/core/save.js';
import { mulberry32 } from '../src/core/noise.js';
import { WEAPONS } from '../src/data/weapons.js';
import {
  weaponAPCalc, upgradeApMul, mitigation, UPGRADE_COSTS, UPGRADE_MAX, OPEN_UPGRADE_EXTRA, OPEN_UPGRADE_MAX, OPEN_UPGRADE_TIER, CHARMS, NATIVE_SHOP, charmRankable,
} from '../src/data/items.js';
import { ORIGINS, levelNeed, levelForXp, OPEN_BOSS_XP, OPEN_BOSS_COIN } from '../src/data/memories.js';
import { POIS, poiPayout } from '../src/data/pois.js';
import { BOARDS, KILL_POOL, bountyReward } from '../src/data/bounties.js';
import { rollDrops, rollBoss, newRollState, CACHES, firstKillEssence, SHARD_FULL } from '../src/data/loot.js';
import { ENEMIES, SPAWN_ZONES, pickKind, eliteChance, eliteEssence, scaleStats } from '../src/data/enemies.js';
import { statsSystem, STAT_KEYS, OPEN_WIL, OPEN_SEN_SKILL, openStatPoints, respecCost } from '../src/systems/stats.js';
import { itemsSystem, OPEN_SHOP_EXTRA, SHARD_SHOP, BASIC_SMITH_CAP, openUpgradeCost } from '../src/systems/items.js';
import { tierFrom } from '../src/systems/progress.js';
import { BEACON_OPEN_REWARD } from '../src/systems/bells.js';
import { TUNING } from '../src/player/tuning.js';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('  FAIL', msg); } };
const pad = (s, n) => String(s).padStart(n);
const r1 = (x) => Math.round(x * 10) / 10;

/** 화면 없는 판 하나. regions/bosses로 진행 단계를 정한다. */
function makeGame(mode = 'open') {
  const events = new EventBus(), state = newState('시험', mode);
  const run = { regions: 1, bosses: 0 };
  const game = {
    events, state, run, sys: {}, mode: 'play', time: 0, scene: new THREE.Scene(),
    ui: { modalOpen: false, toast() {}, subtitle() {} }, input: { enabled: true, pressed: () => false }, audio: { sfx() {} },
    sky: { day: 1, hours: 12 }, physics: { groundAt: () => ({ y: 0 }), resolve: () => null }, rig: { shake() {} }, hitstop() {},
    flag: (k) => state.flags[k], setFlag(k, v = true) { state.flags[k] = v; },
  };
  game.player = {
    isWalker: true, pos: new THREE.Vector3(), vel: new THREE.Vector3(), yaw: 0, state: 'idle', hp: 100, stamina: 100, abilities: {}, weaponSeg: { base: new THREE.Vector3(), tip: new THREE.Vector3(), active: false },
    get hpMax() { return game.sys.stats?.derived?.hpMax ?? 100; }, heal() {}, setState() {},
  };
  game.sys.progress = { tier: () => tierFrom(state.ripen || 1, run.bosses, run.regions) };
  for (const s of [statsSystem, itemsSystem]) { game.sys[s.name] = s; s.init(game); }
  for (const s of [statsSystem, itemsSystem]) s.onNewGame(state, game);
  statsSystem._recompute(game);
  return game;
}
const setTier = (g, t) => { const m = { 1: [1, 0, 1], 2: [5, 1, 2], 3: [10, 1, 4], 4: [13, 2, 5], 5: [17, 3, 6], 6: [21, 4, 6] }[t]; g.state.ripen = m[0]; g.run.bosses = m[1]; g.run.regions = m[2]; return g.sys.progress.tier(); };
const rich = (g) => { g.state.salt = 99999; for (const k of ['scrap', 'iceShard', 'coreStone']) g.state.items[k] = 999; };

// ================================================================== 1. 강화 사다리
console.log('\n== 무기 강화(자유 탐험) ==');
const LADDER = [...UPGRADE_COSTS, ...OPEN_UPGRADE_EXTRA].map(openUpgradeCost);
{
  let coins = 0, cores = 0;
  for (const [i, c] of LADDER.entries()) {
    coins += c.salt; cores += c.mats.coreStone || 0;
    console.log(`  +${i + 1}: 은화 ${pad(c.salt, 4)}  과심석 ${c.mats.coreStone || 0}  재얼음 ${pad(c.mats.iceShard || 0, 2)}  고철 ${pad(c.mats.scrap || 0, 2)}  단계 ${OPEN_UPGRADE_TIER[i + 1] || 1}  배율 ×${upgradeApMul(i + 1).toFixed(2)}  쇠파이프 ${r1(weaponAPCalc(WEAPONS.pipe, i + 1, 10, 10))}   누적 은화 ${coins} · 과심석 ${cores}`);
  }
  ok(LADDER.map((c) => c.salt).join() === '30,60,140,200,320,450,650,900', 'coin price per step');
  ok(LADDER.every((c) => c.essence === 0), 'no step costs XP');
  ok(LADDER.slice(5).map((c) => c.mats.coreStone).join() === '4,5,6' && LADDER[7].mats.iceShard === 2, '+6..+8 cost 4 / 5 / 6 core stones, +8 also 2 ice');
  ok(Math.abs(upgradeApMul(2) - 1.2) < 1e-9 && Math.abs(weaponAPCalc(WEAPONS.pipe, 5, 10, 10) - 39) < 1e-9, '+2 = ×1.2, pipe +5 = 39');
  ok([6, 7, 8].every((l) => Math.abs(upgradeApMul(l) - (1.5 + 0.06 * (l - 5))) < 1e-9), '+6..+8 add 6% each');
  // 실제 강화: 진행 단계마다 어디까지 오르는가
  const reach = [];
  for (let t = 1; t <= 6; t++) {
    const g = makeGame(); rich(g); ok(setTier(g, t) === t, `tier ${t} set up`);
    const xp = g.state.essence; let r; do r = itemsSystem.upgrade(0); while (r.ok);
    reach.push(g.state.gear.weapons[0].lv);
    ok(r.reason === (t < 6 ? 'tier' : 'max') && g.state.essence === xp, `tier ${t}: stops with a reason, XP untouched (${r.reason})`);
  }
  console.log(`  진행 단계 1~6에서 닿는 강화: ${reach.map((x) => '+' + x).join(' ')}`);
  ok(reach.join() === '2,4,5,6,7,8', 'tier gates +3/+4 at 2, +5 at 3, +6 at 4, +7 at 5, +8 at 6');
  // 작업대
  const g = makeGame(); rich(g); setTier(g, 6);
  itemsSystem.upgrade(0, { cap: BASIC_SMITH_CAP }); itemsSystem.upgrade(0, { cap: BASIC_SMITH_CAP });
  const before = JSON.stringify([g.state.salt, g.state.items, g.state.gear.weapons]), r = itemsSystem.upgrade(0, { cap: BASIC_SMITH_CAP });
  ok(g.state.gear.weapons[0].lv === 2 && !r.ok && r.reason === 'cap', 'the basic smith stops at +2 with a reason');
  ok(JSON.stringify([g.state.salt, g.state.items, g.state.gear.weapons]) === before, 'a refused upgrade costs nothing and never lowers the weapon');
  // 이야기 모드
  const s = makeGame('story'); rich(s); s.state.essence = 1e6; s.state.trust = { soeul: 5 };
  let n = 0; while (itemsSystem.upgrade(0).ok) n++;
  ok(n === UPGRADE_MAX && UPGRADE_MAX === 5 && itemsSystem.upgradeInfo(0).reason === 'max', 'story mode stops at +5');
  ok(1e6 - s.state.essence === 3650, `story mode still pays 3,650 essence for +5 (${1e6 - s.state.essence})`);
}

// ================================================================== 2. 한 판의 수입
/** 지역 순서대로 한 판. o: { frac 끝내는 장소 비율, kills 처치 수, beacons 불을 올린 봉화, caches 줍는 꾸러미 비율, board 게시판을 도는 횟수 } */
function playthrough(o, seed) {
  const rng = mulberry32(seed), g = makeGame(), st = g.state, roll = newRollState();
  const rows = [], firsts = new Set(), killN = {}, open = { core: 0, coin: 0 };
  let xpTotal = 0;
  const tier = () => g.sys.progress.tier();
  const xp = (n) => { xpTotal += n; st.ripen = Math.max(1, levelForXp(xpTotal)); };
  const coin = (n) => { st.salt += n; open.coin += n; };
  const item = (id, n) => { if (id === 'salt') { coin(n); return; } if (id === 'coreStone') open.core += n; st.items[id] = (st.items[id] || 0) + n; };
  const charm = (id) => { const own = st.gear.owned.charms; if (own.includes(id)) return false; own.push(id); return true; };
  const drop = (d) => {
    if (d.kind === 'salt') coin(d.n); else if (d.kind === 'item') item(d.id, d.n);
    else if (d.kind === 'charm') charm(d.id); else if (d.kind === 'shard') st.gear.shards[d.id] = (st.gear.shards[d.id] || 0) + d.n;
  };
  const kill = (kind, region, elite) => {
    const K = ENEMIES[kind]; killN[kind] = (killN[kind] || 0) + 1;
    let e = scaleStats(K, region, 0, 1, 1, true).essence; if (elite) e = eliteEssence(e, 1);
    if (!firsts.has(kind)) { firsts.add(kind); e += firstKillEssence(kind); }
    xp(e);
    for (const d of rollDrops(kind, { elite, affixes: elite ? ['sturdy'] : [], kills: killN[kind], owned: st.gear.owned.charms, shards: st.gear.shards, flaskMaxed: st.items.flaskMax >= 6 }, rng, roll)) drop(d);
  };
  const boss = (id) => { xp(OPEN_BOSS_XP[id]); coin(OPEN_BOSS_COIN[id]); g.run.bosses++; for (const d of rollBoss(id, true, { owned: st.gear.owned.charms, shards: st.gear.shards }, rng)) drop(d); };
  const CACHE_REGION = { c_wreck: 0, c_crater: 0, c_needle: 1, c_shaft: 2, c_pilgrim: 3, c_frozen: 4, c_beacon5: 4, c_rim: 5 };
  for (let R = 0; R < 6; R++) {
    g.run.regions = Math.max(g.run.regions, R + 1);
    // 들판의 적
    const zones = SPAWN_ZONES.filter((z) => z.region === R && !z.elite), per = Math.round(o.kills / 6);
    for (let i = 0; i < per; i++) {
      const z = zones.length ? zones[Math.floor(rng() * zones.length)] : null;
      const kind = z ? pickKind(z.table, false, rng) : KILL_POOL[R][Math.floor(rng() * KILL_POOL[R].length)][0];
      kill(kind, R, rng() < eliteChance({ chapter: [3, 4, 6, 7, 9, 10][tier() - 1], region: R }));
    }
    // 장소: 비율만큼(씨앗으로 고른다)
    const here = POIS.filter((P) => P.region === R).map((P) => [rng(), P]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
    for (const P of here.slice(0, Math.round(here.length * o.frac))) {
      const pay = poiPayout(P, tier(), true); xp(pay.xp); coin(pay.coin);
      for (const [id, n] of P.reward.items || []) item(id, n);
      if (P.reward.weapon) { if (st.gear.weapons.some((w) => w.id === P.reward.weapon)) coin(60); else st.gear.weapons.push({ id: P.reward.weapon, lv: 0 }); }
      if (P.reward.charm && !charm(P.reward.charm)) coin(30);
    }
    if (R < 5 && R < o.beacons) { xp(BEACON_OPEN_REWARD.xp); coin(BEACON_OPEN_REWARD.coin); }
    for (const C of CACHES) if (CACHE_REGION[C.id] === R && rng() < o.caches) for (const [id, n] of C.items) item(id, n);
    // 게시판: 세 칸(처치·야영지·정예) × 도는 횟수
    const B = BOARDS.find((b) => b.regions.includes(R));
    if (B && R < o.board) for (const kind of ['kill', 'camp', 'boss']) {
      const rw = bountyReward(kind, R), m = 1 + 0.12 * (tier() - 1);
      xp(Math.round(rw.xp * m)); coin(Math.round(rw.coin * m)); for (const [id, n] of rw.items || []) item(id, n);
    }
    if (R === 1) boss('scale'); if (R === 2) boss('neulbom'); if (R === 4) boss('minkyu');
    if (R === 5) boss('root');
    rows.push({ R, lv: st.ripen, tier: tier(), coin: open.coin, core: open.core, kinds: st.gear.owned.charms.length });
  }
  return { g, rows, coin: open.coin, core: open.core, lv: st.ripen, tier: tier(), items: { ...st.items } };
}
/** 모은 것만으로 무기 n자루를 끝까지 올릴 때 닿는 단계들(진행 단계 조건 포함, 은화·재료는 실제로 빠진다) */
function ladderReach(P, n) {
  const g = P.g, st = g.state, keep = JSON.stringify([st.salt, st.items, st.gear.weapons]);
  while (st.gear.weapons.length < n) st.gear.weapons.push({ id: 'pipe', lv: 0 });
  const out = [];
  for (let i = 0; i < n; i++) { while (itemsSystem.upgrade(i).ok); out.push(st.gear.weapons[i].lv); }
  [st.salt, st.items, st.gear.weapons] = JSON.parse(keep);
  return out;
}
// 보통: tools/openworld.test.mjs가 레벨 20~22로 잡는 한 판(장소 60%·처치 300·봉화 3)에 첫 두 마을의 게시판을 더한 것
const TYPICAL = { frac: 0.6, kills: 300, beacons: 3, caches: 0.6, board: 2 };
const ALL = { frac: 1, kills: 450, beacons: 5, caches: 1, board: 6 };
{
  console.log('\n== 한 판의 수입(씨앗 20261, 장소 60% · 처치 300 · 봉화 3 · 게시판 두 곳) ==');
  const A = playthrough(TYPICAL, 20261);
  console.log('  지역  레벨  단계   은화(누적)  과심석(누적)');
  for (const r of A.rows) console.log(`  ${pad(r.R, 3)}  ${pad(r.lv, 4)}  ${pad(r.tier, 4)}  ${pad(r.coin, 9)}  ${pad(r.core, 11)}`);
  const N = 40, runs = (o) => { const L = []; for (let i = 0; i < N; i++) { const P = playthrough(o, 1000 + i); P.one = ladderReach(P, 1)[0]; P.two = ladderReach(P, 2); L.push(P); } return L; };
  const avg = (L, f) => L.reduce((a, x) => a + f(x), 0) / L.length;
  const show = (name, L) => console.log(`  ${name}: 레벨 ${r1(avg(L, (p) => p.lv))} · 은화 ${Math.round(avg(L, (p) => p.coin))} · 과심석 ${r1(avg(L, (p) => p.core))} · 재얼음 ${r1(avg(L, (p) => p.items.iceShard || 0))} · 고철 ${r1(avg(L, (p) => p.items.scrap || 0))}  →  한 자루 +${r1(avg(L, (p) => p.one))}, 두 자루 +${r1(avg(L, (p) => p.two[0]))} / +${r1(avg(L, (p) => p.two[1]))}`);
  const T = runs(TYPICAL), F = runs(ALL);
  show(`보통 ${N}판 평균`, T); show(`전부 끝낸 ${N}판 평균`, F);
  // 첫 지역
  const r0 = avg(T, (p) => p.rows[0].coin), r1c = avg(T, (p) => p.rows[1].coin), k1 = avg(T, (p) => p.rows[1].core);
  console.log(`  첫 지역이 끝날 때 은화 ${Math.round(r0)}, 둘째 지역이 끝날 때 은화 ${Math.round(r1c)} · 과심석 ${r1(k1)}`);
  ok(r0 >= 30 + 60 + 70, `region 0 already pays for +2 and one shop weapon (${Math.round(r0)})`);
  ok(T.every((p) => p.one >= 7), 'a normal run always gets one weapon to +7 or higher');
  ok(F.every((p) => p.one === 8), 'a thorough run always gets one weapon to +8');
  ok(T.filter((p) => p.one === 8).length >= N * 0.5, `most normal runs reach +8 with one weapon (${T.filter((p) => p.one === 8).length}/${N})`);
  ok(T.every((p) => p.two[1] < 8), 'a normal run never gets two weapons to +8');
  ok(F.every((p) => ladderReach(p, 3)[2] < 8), 'even clearing everything does not raise three');

  // ================================================================ 3. 쓸 곳
  console.log('\n== 은화를 쓸 곳 ==');
  const sum = (l) => l.reduce((a, e) => a + e.salt, 0), once = (e) => e.kind !== 'consumable' && e.kind !== 'mat';
  const gear = sum(NATIVE_SHOP.filter(once)) + sum(OPEN_SHOP_EXTRA.filter(once)), one = LADDER.reduce((a, c) => a + c.salt, 0);
  const spendT = avg(T, (p) => p.coin), spendF = avg(F, (p) => p.coin);
  const shards = Object.values(CHARMS).filter((c) => charmRankable(c.id) && SHARD_SHOP.price[c.tier]).reduce((a, c) => a + SHARD_SHOP.price[c.tier] * SHARD_FULL, 0);
  console.log(`  한 번 사는 장비 ${gear} · 무기 하나 +8까지 ${one} · 조각은 쉴 때마다 ${SHARD_SHOP.perRest}개(${Object.values(SHARD_SHOP.price).join(' / ')}) · 능력치 다시 나누기 레벨 20에서 ${respecCost(20, 1)}`);
  console.log(`  보통 수입 ${Math.round(spendT)}: 무기 하나를 끝까지 올리고 ${Math.round(spendT - one)}이 남는다. 상점 장비를 다 사려면 ${gear}`);
  console.log(`  전부 끝냈을 때 수입 ${Math.round(spendF)}: 무기 둘 ${one * 2} + 장비 ${gear} + 모든 부적을 3단계까지 ${shards.toLocaleString()}`);
  ok(one + gear > spendT * 0.6 && one * 2 + gear + shards > spendF * 2, 'coins never run out of uses, even after clearing everything');
  // 어느 지역에서든 '다음에 살 것'이 있는가: 그때 가진 은화로 살 수 있거나 곧 살 수 있는 것
  const g = makeGame(); g.state.salt = 60; g.state.items.scrap = 8;
  const L0 = itemsSystem.shopList('native', 'binul');
  console.log(`  빈울 상점(시작 때 은화 60): ${L0.map((e) => `${e.name} ${e.price.salt}${e.can ? '' : '(' + e.reason + ')'}`).join(' · ')}`);
  ok(L0.filter((e) => e.can).length >= 3 && L0.some((e) => e.reason === 'salt'), 'the first shop has things to buy now and things to save for');
  ok(itemsSystem.upgradeInfo(0, { cap: BASIC_SMITH_CAP }).cost.salt === 30, 'first upgrade costs 30 coins');
  // 산 것이 실제로 들어오는가
  g.state.salt = 1000;
  const b1 = itemsSystem.buy('native', 'ow_sickle', { village: 'binul' }), b2 = itemsSystem.buy('native', 'ow_seal', { village: 'binul' });
  ok(b1.ok && g.state.gear.weapons.some((w) => w.id === 'sickle') && b2.ok && g.state.gear.owned.charms.includes('white_seal') && g.state.salt === 1000 - 70 - 70, 'buying a weapon and a charm takes the coins and gives the goods');
  ok(itemsSystem.buy('native', 'ow_sickle', { village: 'binul' }).reason === 'owned', 'the same weapon is not sold twice');
  // 조각: 쉴 때마다 3개까지
  const cid = Object.keys(CHARMS).find((id) => CHARMS[id].tier === 'rare' && CHARMS[id].origin === 'drop'), cid2 = Object.keys(CHARMS).find((id) => CHARMS[id].tier === 'epic' && CHARMS[id].origin === 'drop');
  g.state.gear.owned.charms.push(cid, cid2); g.state.salt = 1000;
  const S = () => itemsSystem.shopList('native', 'binul').filter((e) => e.kind === 'shard');
  ok(S().find((e) => e.id === cid)?.price.salt === 60 && S().find((e) => e.id === cid2)?.price.salt === 120, 'shard price follows the charm rarity (60 / 120 / 200)');
  let bought = 0; while (itemsSystem.buy('native', 'shard:' + cid, { village: 'binul' }).ok) bought++;
  ok(bought === 3 && S().every((e) => e.reason === 'sold'), `3 shards per rest, then sold out (${bought})`);
  g.events.emit('rest', { site: 'binul', kind: 'lamp' });
  ok(S().some((e) => e.can) && itemsSystem.charmRank(cid) === 2, 'a rest restocks the shards, and three of them raised the charm to rank 2');
  ok(itemsSystem.shopList('native', 'soeul').every((e) => e.kind !== 'shard' && e.key !== 'ow_sickle'), 'the 빈울 goods are sold only there');
  const st = makeGame('story'); st.state.salt = 9999;
  ok(itemsSystem.shopList('native', 'binul').every((e) => NATIVE_SHOP.some((x) => x.key === e.key)), 'story mode never sees the new goods');
}

// ================================================================== 4. 능력치 10점의 값
console.log('\n== 능력치 10점의 값(전투력 = 피해 × 버티는 체력) ==');
{
  // 피해: 평타 75%·기술 25%(감응이 곱한다). 부적·숫돌 같은 시간제 효과가 25% 시간 동안 피해 +20%.
  // 버티는 체력: (최대 체력 + 병 4개 × 40% × 병 배율) ÷ (1 − 방어 경감), 맞을 것의 25%를 막는다(막기 피해 −70%). 막는 횟수는 기력이 정하므로 기력 소모에 반비례하고 50%를 넘지 않는다.
  const SKILL = 0.25, UP = 0.25, BUFF = 0.2, FLASKS = 4, GUARD = 0.25, C = TUNING.combat;
  const power = (P) => {
    const dps = P.ap * ((1 - SKILL) + SKILL * P.skillMul) * (1 + BUFF * Math.min(1, UP * P.procDurMul));
    const heal = P.hpMax * C.flask.heal * P.flaskMul * FLASKS;
    const guarded = Math.min(0.5, GUARD * P.staminaMax / 100 / P.blockStaminaMul);
    return dps * (P.hpMax + heal) / (1 - mitigation(P.defense)) / (1 - guarded * C.blockReduce);
  };
  const names = { str: '근력', dex: '민첩', vit: '지구', sen: '감응', wil: '의지' }, res = {};
  console.log(`  의지 1점: 병 +${OPEN_WIL.flask * 100}% · 효과 시간 +${OPEN_WIL.proc * 100}% · 막기 기력 −${OPEN_WIL.guard * 100}%    감응 1점: 기술 +${OPEN_SEN_SKILL * 100}%`);
  console.log(`  강화    ${STAT_KEYS.map((k) => names[k]).join('     ')}`);
  for (const lv of [0, 3, 5, 8]) {
    const g = makeGame(); g.state.gear.weapons[0].lv = lv; statsSystem._recompute(g);
    const base = power(itemsSystem.previewGear({}).now);
    res[lv] = Object.fromEntries(STAT_KEYS.map((k) => [k, power(itemsSystem.previewGear({ stats: { [k]: 10 } }).next) / base - 1]));
    console.log(`  +${lv}   ${STAT_KEYS.map((k) => pad('+' + Math.round(res[lv][k] * 100) + '%', 7)).join('')}`);
  }
  const mean = (k) => [0, 3, 5, 8].reduce((a, lv) => a + res[lv][k], 0) / 4;
  console.log(`  평균: 근력 +${Math.round(mean('str') * 100)}% · 의지 +${Math.round(mean('wil') * 100)}% (비율 ${(mean('wil') / mean('str')).toFixed(2)})`);
  ok(mean('wil') / mean('str') >= 0.8 && mean('wil') / mean('str') <= 1.2, `10 points of 의지 are worth about 10 points of 근력 (${(mean('wil') / mean('str')).toFixed(2)})`);
  // 감응: 4%씩 20까지, 그 위 2%
  const g = makeGame(), sk = (v) => { g.state.stats.sen = v; statsSystem._recompute(g); return statsSystem.derived.skillMul; };
  ok(Math.abs(sk(20) - sk(19) - 0.04) < 1e-9 && Math.abs(sk(22) - sk(21) - 0.02) < 1e-9 && Math.abs(sk(10) - 1) < 1e-9, '감응: +4% a point to 20, +2% after');
  const s = makeGame('story'); s.state.stats.sen = 25; s.state.stats.wil = 25; statsSystem._recompute(s);
  const d = statsSystem.derived;
  ok(Math.abs(d.skillMul - 1.6) < 1e-9 && Math.abs(d.flaskMul - 1) < 1e-9 && d.procDurMul === 1 && Math.abs(d.blockStaminaMul - (1 - 0.01 * (d.str - 10))) < 1e-9, 'story mode: 감응 and 의지 keep their old formulas');
}

// ================================================================== 5. 능력치 다시 나누기
console.log('\n== 능력치 다시 나누기 ==');
{
  const total = (g) => STAT_KEYS.reduce((a, k) => a + g.state.stats[k], 0) + (g.state.stats.pts | 0);
  const g = makeGame(), base = { ...ORIGINS[g.state.origin.job]?.stats || ORIGINS.conv.stats }, t0 = total(g);
  ok(!statsSystem.respecInfo().can && statsSystem.respecInfo().reason === 'none', 'nothing to respec on a fresh character');
  let xp = 0; for (let L = 1; L < 12; L++) { g.state.essence = levelNeed(L); xp += levelNeed(L); ok(statsSystem.levelUp(['str', 'str', 'sen', 'wil', 'vit'][L % 5]) !== false, 'level up ' + L); }
  const t1 = total(g), coins = g.state.salt;
  const r = statsSystem.respec();
  ok(r.ok && r.cost === 0 && g.state.salt === coins && total(g) === t1 && t1 === t0 + 11, `the first respec is free and keeps every point (${t0} → ${t1})`);
  ok(STAT_KEYS.every((k) => g.state.stats[k] === base[k]) && g.state.stats.pts === 11, 'stats go back to the starting values');
  while (g.state.stats.pts > 0) statsSystem.allocate('dex');
  g.state.salt = 100; ok(statsSystem.respec().reason === 'salt' && total(g) === t1 && g.state.salt === 100, 'without enough coins nothing changes');
  g.state.salt = 500; const r2 = statsSystem.respec();
  ok(r2.ok && r2.cost === 30 + 10 * 12 && g.state.salt === 500 - 150 && total(g) === t1, `the next one costs 30 + 10 × level (${r2.cost})`);
  // 옛 저장: respecs 칸이 없고 점수를 안 쓴 채로 저장된 것
  const o = makeGame(); o.state.ripen = 9; Object.assign(o.state.stats, { str: base.str + 3, vit: base.vit + 2, pts: 3 }); delete o.state.stats.respecs;
  statsSystem.onLoad(o.state, o); const t2 = total(o), r3 = statsSystem.respec();
  ok(r3.ok && r3.cost === 0 && total(o) === t2 && t2 === t0 + 8, `an old save gets every point back too (${t2})`);
  const s = makeGame('story'); s.state.stats.str += 3;
  ok(!statsSystem.respec().ok && s.state.stats.str === base.str + 3, 'not in story mode');
  console.log(`  레벨 12: 처음 무료, 다음 ${respecCost(12, 1)} · 레벨 20: ${respecCost(20, 1)}`);
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
