// 낙과 전투·성장 시뮬레이션(GDD 8.8, 10.3, 11, 21) + A5 시스템 스모크 테스트(DOM 없이 가짜 game으로 구동).
// 실행: node tools/combat.sim.mjs        (표만: node tools/combat.sim.mjs --tables)
import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER } from '../src/data/weapons.js';
import { statCurve, weaponAPCalc, mitigation, hitDamage, situationMul, skillDamage, UPGRADE_COSTS, ARMOR, CHARMS, MALEUM_SHOP } from '../src/data/items.js';
import { ripenNeed, ripenTotal, RIPEN_MAX, RIPEN_HP_COST, RIPEN_HP_CAP, RIPEN_MEMORY_SUGAR, NAME_LETTER_STAT, ORIGINS, ORIGIN_ORDER, buildMemoryList } from '../src/data/memories.js';
import { TRAITS } from '../src/data/traits.js';
import { GODS } from '../src/data/contracts.js';
import { EventBus } from '../src/core/events.js';
import { newState } from '../src/core/save.js';
import { statsSystem } from '../src/systems/stats.js';
import { itemsSystem } from '../src/systems/items.js';
import { contractsSystem } from '../src/systems/contracts.js';
import { maleumSkillsSystem } from '../src/systems/maleumSkills.js';
import { lootSystem } from '../src/systems/loot.js';
import { RARITY, TIER_ORDER, DROP_RATES, PITY_HARD, rollDrops, rollBoss, newRollState, firstKillEssence, styleBonus, BOSS_LOOT, CACHES, luckMul, cycleEnemyMul } from '../src/data/loot.js';
import { ENEMIES, SPAWN_ZONES, scaleStats } from '../src/data/enemies.js';
import { CHARM_SETS, RECIPES, CONSUMABLES, CHARM_SLOTS_MAX } from '../src/data/items.js';
import { migrate } from '../src/core/save.js';
import { mulberry32 } from '../src/core/noise.js';

const tablesOnly = process.argv.includes('--tables');
let fail = 0, pass = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('  FAIL', msg); } };
const pad = (s, n) => String(s).padStart(n);
const padR = (s, n) => String(s).padEnd(n);
const r1 = (x) => Math.round(x * 10) / 10;

// ================================================================== 1. 숙성 곡선
console.log('\n== 숙성 곡선 need(L→L+1) = round(80 × 1.18^(L−1) + 20L) ==');
console.log(' L   need   누적(1→L+1)');
for (let L = 1; L < RIPEN_MAX; L++) {
  if (L <= 6 || L % 5 === 0 || L >= 28) console.log(`${pad(L, 2)} ${pad(ripenNeed(L), 6)} ${pad(ripenTotal(L + 1).toLocaleString(), 10)}`);
}
ok(ripenNeed(1) === 100, 'need(1→2) = 100');
ok(ripenNeed(5) === 255, 'need(5→6) = 255 (b 1.18)');
ok(Math.abs(ripenNeed(10) - 551) <= 6 && Math.abs(ripenNeed(15) - 1148) <= 40, `curve near GDD examples (10→11 ${ripenNeed(10)}, 15→16 ${ripenNeed(15)})`);
const gddEx = { 10: 551, 15: 1148, 20: 2390, 29: 7628 };
console.log(' GDD 10.3 예시 대비(b 1.18로 예시에 맞춤):');
for (const [L, v] of Object.entries(gddEx)) console.log(`   ${L}→${+L + 1}: 공식 ${ripenNeed(+L)} / 문서 예시 ${v}`);
ok(!Number.isFinite(ripenNeed(RIPEN_MAX)), 'need at max = Infinity');

// ================================================================== 2. 경제 → 숙성 도달
console.log('\n== 경제(GDD 21) → 숙성 도달 예상 ==');
const income = [[3, 1400], [6, 6500], [10, 18000]];
const sideTotal = 6000;
const levelFor = (ess) => { let L = 1; while (L < RIPEN_MAX && ess >= ripenNeed(L)) { ess -= ripenNeed(L); L++; } return L; };
for (const [ch, ess] of income) {
  const swap = ch >= 5 ? 200 : 0;
  const upg = ch >= 6 ? 1050 : ch >= 4 ? 450 : 0;
  console.log(`  ${pad(ch, 2)}화 누적 진액 ${pad(ess.toLocaleString(), 7)} − 교체 ${swap} − 강화 ${upg} → 숙성 ${levelFor(ess - swap - upg)} (사이드 전부: ${levelFor(ess + sideTotal * ch / 10 - swap - upg)})`);
}
const mainClear = levelFor(18000 - 200 - 2450);
const mainClearSide = levelFor(18000 + sideTotal - 200 - 3650);
console.log(`  메인 클리어 예상 숙성 ${mainClear}(메인만) ~ ${mainClearSide}(사이드 포함). 목표 14~17. 숙성 15까지 누적 ${ripenTotal(15).toLocaleString()}`);
if (mainClear > 17) console.log(`  WARN 메인 클리어 숙성이 목표(14~17)보다 높다 → data/memories.js RIPEN_CURVE로 조정.`);
ok(mainClear >= 10, `main clear ripen sane (${mainClear}..${mainClearSide})`);
const hpTo = (n) => RIPEN_HP_COST * n;
console.log(`  기억을 하나도 태우지 않고 숙성 15까지: 최대 체력 −${hpTo(14)} (상한 −${RIPEN_HP_CAP} → 숙성 ${1 + RIPEN_HP_CAP / RIPEN_HP_COST}까지만 체력 대가로 가능)`);

// ================================================================== 3. AP 표
console.log('\n== 무기 AP = base(1+0.1강화) + sStr f(근) + sDex f(민) ==');
console.log(' f(s):', [10, 11, 12, 14, 16, 20, 25, 30, 40].map((s) => `${s}:${r1(statCurve(s))}`).join('  '));
ok(statCurve(9) === 0 && statCurve(10) === 0, 'f(s<=10) = 0');
ok(Math.abs(statCurve(28) - 40 * (1 - Math.exp(-1))) < 1e-9, 'f(28)');
const builds = [['시작(11/12)', 11, 12], ['근 15 민 12', 15, 12], ['근 12 민 16', 12, 16], ['근 20 민 14', 20, 14], ['근 14 민 22', 14, 22], ['근 30 민 15', 30, 15]];
console.log(` ${padR('무기', 14)}${builds.map((b) => padR(b[0], 13)).join('')}`);
for (const id of WEAPON_ORDER) {
  const W = WEAPONS[id];
  for (const lv of [0, 3, 5]) {
    const row = builds.map(([, s, d]) => padR(r1(weaponAPCalc(W, lv, s, d)) + (weaponAPCalc(W, lv, s, d) < W.base ? '*' : ''), 13)).join('');
    console.log(` ${padR(`${W.name} +${lv}`, 14)}${row}`);
  }
}
console.log('  * = 요구 능력치 미달(AP ×0.6)');
ok(Math.abs(weaponAPCalc(WEAPONS.pipe, 0, 10, 10) - 26) < 1e-9, 'pipe base AP 26 at 10/10');
ok(Math.abs(weaponAPCalc(WEAPONS.pipe, 5, 10, 10) - 39) < 1e-9, 'pipe +5 AP 39');
ok(weaponAPCalc(WEAPONS.axe, 0, 11, 10) < weaponAPCalc(WEAPONS.axe, 0, 15, 10) * 0.7, 'axe req penalty');
ok(Math.abs(weaponAPCalc(WEAPONS.sickle, 0, 10, 12, true) / weaponAPCalc(WEAPONS.sickle, 0, 10, 12) - 1.25) < 1e-9, 'settled ×1.25');

// ================================================================== 4. 경감
console.log('\n== 경감 = 방어 / (방어 + 60), 상한 0.70 ==');
console.log(' ' + [0, 8, 14, 20, 30, 45, 60, 90, 140, 200].map((d) => `${d}:${Math.round(mitigation(d) * 100)}%`).join('  '));
ok(Math.abs(mitigation(60) - 0.5) < 1e-9, 'mitigation(60) = 0.5');
ok(mitigation(1000) === 0.7, 'mitigation cap 0.70');
console.log(' 플레이어 방어(방어구 머리+몸 + 2×(지구−10)):');
for (const id of ['fall', 'nubi', 'miner', 'clerk']) {
  const A = ARMOR[id];
  console.log(`   ${padR(A.name, 14)} 지구 12: ${A.head + A.body + 4} (${Math.round(mitigation(A.head + A.body + 4) * 100)}%)  지구 20: ${A.head + A.body + 20} (${Math.round(mitigation(A.head + A.body + 20) * 100)}%)`);
}

// ================================================================== 5. 처치 타수(TTK)
console.log('\n== 처치까지 타수(쇠파이프 약1, 상황배율 1) ==');
const enemies = [['쭉정이', 40, 0, false], ['덜익은 것', 70, 5, false], ['껍데기 병사', 110, 10, false], ['작황표 사냥꾼', 260, 15, false], ['거둠이', 420, 30, false], ['저울(보스)', 1400, 25, true], ['탁민규(보스)', 1800, 20, true]];
let enemyTable = null;
try { const mod = await import('../src/data/enemies.js'); enemyTable = mod.ENEMIES || mod.default || null; } catch (_) { enemyTable = null; }
if (enemyTable) console.log('  (data/enemies.js 확인됨: 표는 GDD 12.2 기준 수치를 쓴다)');
const stages = [['숙성 1', 0, 11, 12], ['숙성 5 +1', 1, 13, 13], ['숙성 10 +3', 3, 15, 15], ['숙성 15 +5', 5, 18, 16]];
console.log(` ${padR('적(체력/방어)', 22)}${stages.map((s) => padR(s[0], 12)).join('')}`);
for (const [name, hp, def, boss] of enemies) {
  const row = stages.map(([, lv, s, d]) => {
    const ap = weaponAPCalc(WEAPONS.pipe, lv, s, d);
    const per = hitDamage(ap, WEAPONS.pipe.light[0].mul, 1, def, boss);
    return padR(`${Math.ceil(hp / per)}타(${r1(per)})`, 12);
  }).join('');
  console.log(` ${padR(`${name} ${hp}/${def}`, 22)}${row}`);
}
const huskHits = Math.ceil(40 / hitDamage(weaponAPCalc(WEAPONS.pipe, 0, 11, 12), 1, 1, 0));
console.log(`  쭉정이: 시작 약공격 ${huskHits}타, 강공격 풀차지 ${Math.ceil(40 / hitDamage(weaponAPCalc(WEAPONS.pipe, 0, 11, 12), 3.0, 1, 0))}타, 꺾기 ${Math.ceil(40 / hitDamage(weaponAPCalc(WEAPONS.pipe, 0, 11, 12), 1, situationMul({ execute: true }), 0))}타`);
ok(huskHits >= 2 && huskHits <= 3, 'husk dies in 2~3 starting light hits');
ok(Math.abs(situationMul({ counter: true, back: true, execute: true, bleedStacks: 3 }) - 1.3 * 1.5 * 3 * 1.15) < 1e-9, 'situation multipliers multiply');
console.log(' 계약·마름 스킬 피해(스킬기본 × (1+0.04(감응−10)) × (1+0.05 숙련)):');
for (const [sen, m] of [[13, 0], [13, 3], [20, 5], [25, 10]]) console.log(`   감응 ${sen} 숙련 ${m}: 화상 틱(2) ${r1(skillDamage(2, sen, m))}  수확 베기(AP30×2.4) ${r1(skillDamage(72, sen, m))}`);
ok(Math.abs(skillDamage(100, 20, 2) - 100 * 1.4 * 1.1) < 1e-9, 'skill damage formula');

console.log('\n== 무기 강화 비용 ==');
for (const c of UPGRADE_COSTS) console.log(`  +${c.lv}: ${Object.entries(c.mats).map(([k, v]) => `${k} ${v}`).join(', ')}${c.salt ? `, 소금 ${c.salt}` : ''}, 진액 ${c.essence}${c.trust ? `, 쇠울음 신뢰 ${c.trust}` : ''}`);
ok(UPGRADE_COSTS.reduce((s, c) => s + c.essence, 0) === 3650, 'upgrade essence total 3,650');

if (tablesOnly) { console.log(`\n${pass} pass, ${fail} fail`); process.exit(fail ? 1 : 0); }

// ================================================================== 6. 시스템 스모크(가짜 game)
console.log('\n== A5 시스템 스모크 ==');
function makeGame(name = '정다온', job = 'conv') {
  const events = new EventBus();
  const state = newState(name);
  state.origin.job = job;
  const game = {
    events, state, sys: {}, mode: 'play', time: 0,
    THREE, scene: new THREE.Scene(),
    ui: { modalOpen: false, toasts: [], toast(t) { this.toasts.push(t); }, subtitle(t) { this.toasts.push('~' + t); } },
    input: { enabled: true, _p: new Set(), pressed(a) { return this._p.has(a); } },
    audio: { sfx() {} },
    sky: { day: 1 },
    physics: { groundAt: () => ({ y: 0 }), resolve: () => null },
    rig: { shake() {} },
    hitstop() {},
    flag(k) { return state.flags[k]; },
    setFlag(k, v = true) { const old = state.flags[k]; if (old === v) return; state.flags[k] = v; events.emit('flag', { key: k, value: v, old }); },
  };
  const player = {
    isWalker: true, pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(), yaw: 0, state: 'idle', hp: 100, stamina: 100, iframe: 0,
    abilities: { cloak: false }, weaponSeg: { base: new THREE.Vector3(), tip: new THREE.Vector3(), active: false }, lockTarget: null, lockReason: null,
    get hpMax() { return game.sys.stats?.derived?.hpMax ?? 100; },
    heal(n) { this.hp = Math.min(this.hpMax, this.hp + n); },
    teleport(x, y, z, yaw) { this.pos.set(x, y, z); if (yaw !== undefined) this.yaw = yaw; this.state = 'idle'; },
    setState(s) { this.state = s; }, lock(r) { this.lockReason = r; this.state = 'locked'; }, unlock() { this.lockReason = null; this.state = 'idle'; },
    applyDamage(d) { this.hp -= d; }, startGlide() { this.state = 'glide'; return true; },
  };
  game.player = player;
  for (const s of [statsSystem, itemsSystem, contractsSystem, maleumSkillsSystem]) { game.sys[s.name] = s; s.init(game); }
  for (const s of [statsSystem, itemsSystem, contractsSystem, maleumSkillsSystem]) s.onNewGame(state, game);
  return game;
}
const tick = (game, sec, dt = 1 / 60) => { for (let t = 0; t < sec; t += dt) { game.time += dt; for (const s of [statsSystem, itemsSystem, contractsSystem, maleumSkillsSystem]) { s.update?.(dt, game); } } };

// --- 출신
for (const job of ORIGIN_ORDER) {
  const g = makeGame('정다온', job);
  const O = ORIGINS[job];
  const sum = Object.values(O.stats).reduce((a, b) => a + b, 0);
  ok(sum === 60, `${job} stat sum 60 (${sum})`);
  const d = statsSystem.derived;
  ok(d.hpMax === 100 + 8 * (O.stats.vit - 10), `${job} hpMax ${d.hpMax}`);
  ok(d.staminaMax === 100 + 2 * (O.stats.dex - 10), `${job} staminaMax ${d.staminaMax}`);
  ok(statsSystem.memories().length >= 22 && statsSystem.memories().length <= 24, `${job} memory count ${statsSystem.memories().length}`);
  console.log(`  ${padR(O.name, 12)} 체력 ${d.hpMax} 기력 ${d.staminaMax} 강인 ${r1(d.poise)} 방어 ${d.defense} 무게비 ${r1(d.weightRatio * 100)}% 보정 ${O.perk.text}`);
  if (job === 'rider') ok(d.dodgeCostAdd === -3, 'rider dodge −3');
  if (job === 'conv') ok(g.state.traits.owned.includes('night_eye'), 'conv gets night_eye');
  if (job !== 'conv') ok(!g.state.traits.owned.includes('night_eye'), `${job} no night_eye`);
}
// --- 잔향첩 칸 수
ok(buildMemoryList('conv', ['정', '다']).length === 24, '2-letter name → 24 slots');
ok(buildMemoryList('conv', ['정', '다', '온']).length === 23, '3-letter name → 23 slots');
ok(buildMemoryList('conv', ['남', '궁', '다', '온']).length === 24, '4-letter name → 24 slots');

{
  const g = makeGame('정다온', 'conv');
  const S = statsSystem, st = g.state;
  // 숙성 자격 없음 → 거절
  ok(!S.canRipenEver(), 'ripen locked before selection');
  g.events.emit('boss:dead', { id: 'scale' });
  ok(S.canRipenEver(), 'ripen unlocked by boss:dead scale');
  // 진액 부족
  ok(!S.confirmRipen({ type: 'memory', id: 'name_1' }), 'cannot ripen without essence');
  S.addEssence(100, 'quest');
  ok(st.essence === 100, 'essence added');
  ok(S.recommend(6).length === 6 && S.recommend(6).includes('name_0'), 'recommend has 6 incl. a name letter');
  ok(S.confirmRipen({ type: 'memory', id: 'name_1' }), 'ripen with name letter');
  ok(st.ripen === 2 && st.stats.pts === 1 && st.essence === 0, 'ripen → 2, +1 pt');
  ok(S.displayName() === '정온', `displayName 정다온 → ${S.displayName()}`);
  ok(S.derived.str === 11 && S.derived.sen === 13 + NAME_LETTER_STAT && st.memStat.name_1 === 'sen', 'name letter: primary stat(감응) +2, others unchanged');
  ok(st.sugar > 0 && st.sugar <= RIPEN_MEMORY_SUGAR, `ripen by memory adds sugar (${r1(st.sugar)})`);
  ok(g.flag('mem.name_1') === true && g.flag('hasol.firstRipen') === true, 'mem flag + hasol whisper flag');
  ok(!S.burnMemory('name_1', { silent: true }), 'cannot burn twice');
  // 사람 기억
  const hp0 = S.derived.hpMax;
  S.burnMemory('mom_voice');
  ok(S.derived.hpMax === hp0 + 6, 'people memory +6 hp');
  ok(g.flag('mem.mom_voice') === true, 'mom_voice flag');
  // 장소 / 감각 / 출신
  const sta0 = S.derived.staminaMax, sen0 = S.derived.sen;
  S.burnMemory('line2_map'); S.burnMemory('song_chorus');
  ok(S.derived.staminaMax === sta0 + 5 && S.derived.sen === sen0 + 1, 'place +5 stamina, sense +1 sen');
  S.burnMemory('o_conv_chime');
  ok(Math.abs(S.derived.nightVision - (0.15 * 1.5 + 0.15)) < 1e-9, 'origin memory → perk ×1.5 (+ night_eye trait)');
  // 되찾기
  const back = S.regainMemory();
  ok(back === 'o_conv_chime' && st.memories.o_conv_chime === 'regained' && g.flag('mem.o_conv_chime') === false, 'regain most recent');
  ok(Math.abs(S.derived.nightVision - (0.15 + 0.15)) < 1e-9, 'regained memory loses its burn bonus');
  S.burnMemory('o_conv_chime', { silent: true });
  ok(Math.abs(S.derived.nightVision - (0.15 * 1.5 + 0.15)) < 1e-9, 're-burning a regained memory gives the bonus back (never twice)');
  S.regainMemory('o_conv_chime', { silent: true });
  ok(S.regainMemory('name_1') !== 'name_1', 'name letters never regained');
  // 체력 대가
  S.addEssence(ripenNeed(2), 'quest');
  const hpBefore = S.derived.hpMax;
  const sugarHp = st.sugar;
  ok(S.confirmRipen({ type: 'hp' }), 'ripen with −8 hp');
  ok(st.sugar === sugarHp, 'hp cost adds no sugar');
  ok(S.derived.hpMax === hpBefore - RIPEN_HP_COST && st.hp.ripenPenalty === RIPEN_HP_COST, 'hp −8');
  { const b = S.derived.hpMax; S.allocate('vit'); ok(S.derived.hpMax - b <= RIPEN_HP_COST, 'one VIT point no longer out-heals the hp cost'); }
  for (let i = 0; i < 9; i++) { S.addEssence(ripenNeed(st.ripen), 'quest'); S.confirmRipen({ type: 'hp' }); }
  ok(st.hp.ripenPenalty === 40, `hp cost capped at 40 (${st.hp.ripenPenalty})`);
  S.addEssence(ripenNeed(st.ripen), 'quest');
  ok(!S.confirmRipen({ type: 'hp' }), 'hp cost refused past cap');
  // 거부 → 쭉정이
  for (let i = 0; i < 5; i++) S.refuseRipen();
  ok(g.flag('husk.unlocked') === true && st.sys.refusals === 5, 'refuse x5 → husk unlocked');
  // 이름 전부
  { const d0 = S.derived.dex; S.burnMemory('name_0', { stat: 'dex' }); ok(S.derived.dex === d0 + NAME_LETTER_STAT, 'name letter: chosen stat +2'); }
  S.burnMemory('name_2');
  ok(S.displayName() === '낙과 0417호', `all letters → ${S.displayName()}`);
  tick(g, 1.2);
  ok(st.traits.owned.includes('nameless'), 'nameless trait auto');
  { // 이름 3글자 + 이름 없는 자 = 6 + 5 = 11 스탯(옛 규칙 25)
    const base = st.stats, d = S.derived; const sum = (o) => o.str + o.dex + o.vit + o.sen + o.wil;
    const eq = st.traits.equipped.includes('nameless');
    ok(eq && sum(d) - sum(base) === 3 * NAME_LETTER_STAT + 5, `name letters + nameless give ${sum(d) - sum(base)} stat points (was 25)`); }
  // 당도
  const sgBase = st.sugar;
  const sg = S.addSugar(10, 'test') - sgBase;
  ok(sg > 0 && sg < 10, `sugar gain reduced by will (${r1(sg)})`);
  let th = 0; g.events.on('sugar:threshold', () => th++);
  S.addSugar(100, 'debug');
  ok(st.sugar === 100 && th >= 5, 'sugar clamps 100, thresholds fire');
  S.addSugar(-200, 'test');
  ok(st.sugar === 0, 'sugar clamps 0');
  // 숙련
  for (let i = 0; i < 40; i++) S.addMastery('m:harvest');
  ok(S.masteryLevel('m:harvest') === 2 && S.scars() === 2, 'mastery 40 uses → 2');
  S.addSalt(10);
  ok(S.healScar('m:harvest') && S.masteryLevel('m:harvest') === 0 && st.salt === 5, 'heal scar −2 for salt 5');
  // 진액 처치 배율 + enemy:dead
  const e0 = st.essence;
  g.events.emit('enemy:dead', { enemy: { essence: 12 }, essence: 12 });
  ok(st.essence === e0 + 12, 'enemy:dead grants essence');
  g.events.emit('enemy:dead', { enemy: {}, essence: 12, granted: true });
  ok(st.essence === e0 + 12, 'granted kill not double counted');
  // enemies가 addEssence(n,'enemy:<kind>')로 지급한 직후의 enemy:dead는 건너뛴다(granted 플래그 없이도)
  S.addEssence(20, 'enemy:chaff');
  g.events.emit('enemy:dead', { enemy: { kind: 'chaff' }, kind: 'chaff', essence: 20 });
  ok(st.essence === e0 + 32, `enemies-paid kill counted once (${st.essence - e0})`);
  g.sys.enemies = { applyHit() { return {}; } };
  tick(g, 0.05);
  g.events.emit('enemy:dead', { enemy: { kind: 'chaff' }, kind: 'chaff', essence: 20 });
  ok(st.essence === e0 + 32, 'with enemies system, stats never pays from enemy:dead');
  delete g.sys.enemies;
  // 흉터 치유: restSites는 소금을 먼저 내고 healScar()를 인자 없이 부른다
  for (let i = 0; i < 40; i++) S.addMastery('c:hime');
  const s0 = st.salt;
  ok(S.healScar() === true && S.masteryLevel('c:hime') === 0 && st.salt === s0, 'healScar() no-arg: top scar, no salt');
  // 특성 별칭, 기억 목록 모양, 되찾기 없음 → false, 자원 getter
  st.traits.owned = st.traits.owned.filter((x) => x !== 'sorting_survivor'); st.traits.equipped = st.traits.equipped.filter((x) => x !== 'sorting_survivor');
  ok(S.addTrait('selectionSurvivor') && st.traits.owned.includes('sorting_survivor'), 'trait alias selectionSurvivor');
  const ml = S.memories();
  ok(ml.every((m) => typeof m.burned === 'boolean' && m.name && m.state), 'memories() has name/burned/state');
  ok(S.essence === st.essence && S.salt === st.salt && S.sugar === st.sugar, 'stats essence/salt/sugar getters');
  // 칭호 보너스
  g.sys.collect = { titleBonus: () => ({ vit: 1, hpMax: 5 }) };
  const hpT0 = S.derived.hpMax;
  st.sys.title = 'noDeath';
  tick(g, 0.05);
  ok(S.derived.hpMax === hpT0 + 13, `title bonus applied (${S.derived.hpMax - hpT0})`);
  delete g.sys.collect; st.sys.title = null; tick(g, 0.05);
}

// --- 아이템
{
  const g = makeGame();
  const I = itemsSystem, S = statsSystem, st = g.state;
  ok(I.currentWeaponId() === 'pipe', 'starts with pipe');
  ok(Math.abs(I.weaponAP() - weaponAPCalc(WEAPONS.pipe, 0, S.derived.str, S.derived.dex)) < 1e-9, 'weaponAP matches formula');
  ok(!I.swapWeapon(), 'swap needs 2 weapons');
  I.giveWeapon('sickle', { silent: true });
  ok(I.swapWeapon() && I.currentWeaponId() === 'sickle', 'X swaps to sickle');
  ok(I.swapWeapon() && I.currentWeaponId() === 'pipe', 'X swaps back');
  ok(S.derived.weightRatio < 0.3, `light tier with pipe+sickle (${r1(S.derived.weightRatio * 100)}%)`);
  // 강화
  ok(!I.upgrade(0).ok, 'upgrade blocked without mats');
  st.items.scrap = 30; st.items.iceShard = 2; S.addEssence(450, 'quest'); S.addSalt(20);
  ok(I.upgrade(0).ok && st.gear.weapons[0].lv === 1, '+1');
  ok(I.upgrade(0).ok && st.gear.weapons[0].lv === 2, '+2');
  st.items.coreStone = 5; S.addEssence(600, 'quest');
  ok(I.upgrade(0).reason === 'trust', '+3 needs trust');
  st.trust.soeul = 2;
  ok(I.upgrade(0).ok && st.gear.weapons[0].lv === 3, '+3 with trust 2');
  // 방어
  const def0 = S.derived.defense;
  ok(def0 === 2 + 6 + 2 * (S.derived.vit - 10), `defense fall clothes (${def0})`);
  I.giveArmor('miner'); I.equipArmor('body', 'miner'); I.equipArmor('head', 'miner'); tick(g, 0.05);
  ok(S.derived.defense === 6 + 14 + 2 * (S.derived.vit - 10), 'miner armor defense');
  // 부적
  ok(I.charms().slots.length === 2, '2 charm slots at ch1');
  I.giveCharm('salt_knot'); I.equipCharm(0, 'salt_knot'); tick(g, 0.05);
  ok(S.derived.defense === 6 + 14 + 4 + 2 * (S.derived.vit - 10), 'salt knot +4');
  st.chapter = 4; tick(g, 2.1);
  ok(I.charms().slots.length === 3, 'ch4 → 3 slots');
  st.chapter = 7; tick(g, 2.1);
  ok(I.charms().slots.length === 4, 'ch7 → 4 slots');
  // 병
  ok(I.consumeFlask() && st.items.flask === 2, 'flask consume');
  I.consumeFlask(); I.consumeFlask();
  ok(!I.consumeFlask(), 'flask empty');
  g.events.emit('rest', { site: 'x', kind: 'hearth' });
  ok(st.items.flask === 3, 'rest refills flasks');
  I.addFlaskShard(2);
  ok(st.items.flaskMax === 4 && st.items.flask === 4, 'two shards → +1 flask');
  // 마름 상점
  const hp0 = S.derived.hpMax;
  ok(I.buy('maleum', 'ampoule').ok && st.items.ampoule === 1 && S.derived.hpMax === hp0 - 2, 'ampoule costs 2 max hp');
  ok(I.buy('maleum', 'settled').ok && st.gear.weapons[st.gear.main].settled === true, 'settled weapon');
  ok(I.weaponName().startsWith('정산된 '), 'settled name');
  let guard = 0;
  while (I.buy('maleum', 'flaskShard').ok && guard++ < 20) { /* spend */ }
  ok(st.hp.shopPenalty <= Math.floor(S.grossHpMax() * 0.5), `shop cap 50% (${st.hp.shopPenalty}/${S.grossHpMax()})`);
  // 원주민 상점(당도 50 이상 +40%)
  S.addSalt(500);
  const p0 = I.shopList('native').find((e) => e.key === 'emberPot').price.salt;
  S.addSugar(60, 'debug');
  const p1 = I.shopList('native').find((e) => e.key === 'emberPot').price.salt;
  ok(p0 === 15 && p1 === 21, `native price +40% at sugar 50 (${p0} → ${p1})`);
  // 퀵아이템
  g.player.hp = 30;
  I.selectQuick(0);
  ok(I.useQuick() && g.player.hp > 30, 'V uses ampoule');
  // 채집
  g.events.emit('collect:gather', { item: 'frost', n: 2 });
  ok(st.items.iceShard === 2, 'gather frost → iceShard');
  g.events.emit('collect:gather', { item: 'salt', n: 3 });
  ok(st.salt >= 3, 'gather salt → salt');
}

// --- 계약
{
  const g = makeGame();
  const C = contractsSystem, S = statsSystem, st = g.state, p = g.player;
  ok(!C.sign('jamgim'), '2nd-build god refused');
  ok(C.sign('hime') && C.slotOf('hime') === 0, 'sign hime');
  ok(!C.sign('dolabom'), 'slot 2 closed before ch5');
  ok(C.sign('kkoribaram') && C.slotOf('kkoribaram') === 1 && p.abilities.cloak, 'kkoribaram opens slot 2 + cloak');
  // 남은 불씨
  ok(C.use(0) && C.fireT > 0 && p.weaponFire, 'ember on');
  ok(!C.use(0), 'ember on cooldown');
  const hits = [];
  g.sys.enemies = { applyHit(e, h) { hits.push(h); e.hp -= h.dmg; if (e.hp <= 0) { e.alive = false; return { killed: true }; } return { killed: false }; }, nearby() { return []; }, burnCorpse(e) { e.burned = true; } };
  const foe = { id: 1, alive: true, hp: 40, pos: new THREE.Vector3(1, 0, 1), radius: 0.5 };
  g.events.emit('combat:hit', { src: p, dst: foe, dmg: 10, kind: 'light' });
  tick(g, 2.05);
  ok(hits.filter((h) => h.kind === 'burn').length >= 3, `burn DoT ticks (${hits.filter((h) => h.kind === 'burn').length})`);
  foe.alive = false; g.events.emit('enemy:dead', { enemy: foe, essence: 0 });
  ok(foe.burned === true, 'corpse burned via enemies.burnCorpse');
  // 금기: 흰 등 휴식(의지 12 → 유예 없음)
  let broke = null; g.events.on('contract:break', (x) => { broke = x.god; });
  g.events.emit('rest', { site: 'first', kind: 'lamp' });
  ok(C.signed('hime'), 'not broken during 0.3 s warning');
  tick(g, 0.35);
  ok(broke === 'hime' && !C.signed('hime') && st.contracts.curses.includes('hime'), 'lamp rest breaks hime');
  ok(Math.abs(S.derived.oilUseMul - 1.3) < 1e-9, 'curse: oil +30%');
  ok(!C.sign('hime'), 'broken god cannot be re-signed');
  // 의지 20 유예
  st.stats.wil = 20; tick(g, 0.02);
  st.chapter = 5;
  ok(C.sign('dolabom', 0), 'sign dolabom into freed slot');
  g.events.emit('player:backstep', {});
  tick(g, 0.35);
  ok(C.signed('dolabom') && st.contracts.grace.dolabom, 'will 20 grace once');
  g.events.emit('player:backstep', {});
  tick(g, 0.35);
  ok(!C.signed('dolabom'), 'second backstep breaks');
  const stam = S.derived.staminaMax;
  ok(stam === Math.round((100 + 2 * (S.derived.dex - 10)) * 0.85), `curse: stamina −15% (${stam})`);
  // 이빨문 + 교체 비용
  ok(!C.sign('ippalmun', 1), 'swap needs 200 essence');
  S.addEssence(200, 'quest');
  ok(C.sign('ippalmun', 1) && st.essence === 0 && !C.signed('kkoribaram'), 'swap kkoribaram → ippalmun for 200');
  ok(C.use(1) && C.devourT > 0, 'devour armed');
  p.hp = 50;
  g.events.emit('combat:hit', { src: p, dst: foe, dmg: 40, kind: 'heavy' });
  ok(p.hp === 60 && C.devourT === 0, `devour heals 25% (${p.hp})`);
  st.stats.wil = 12; tick(g, 0.02);
  g.events.emit('eat', { id: 'soup', native: true });
  tick(g, 0.35);
  ok(!C.signed('ippalmun') && S.derived.hearthFlaskMinus === 1, 'native food breaks ippalmun');
  g.events.emit('rest', { kind: 'hearth' });
  ok(st.items.flask === st.items.flaskMax - 1, 'curse: hearth refills one fewer');
  // 꼬리바람: 같은 날 두 번 죽음
  const g2 = makeGame();
  contractsSystem.sign('kkoribaram', 1, { open: true });
  g2.events.emit('player:death', {});
  tick(g2, 0.4);
  ok(contractsSystem.signed('kkoribaram'), 'one death ok');
  g2.events.emit('player:death', {});
  tick(g2, 0.4);
  ok(!contractsSystem.signed('kkoribaram') && statsSystem.derived.fallDmgMul === 2, 'two deaths same day → broken, fall ×2');
  // 되짚는 걸음
  const g3 = makeGame();
  g3.state.chapter = 5;
  ok(contractsSystem.sign('dolabom'), 'sign dolabom (g3)');
  g3.player.pos.set(0, 0, 0); g3.player.hp = 100;
  tick(g3, 1.5);
  for (let i = 0; i < 20; i++) { g3.player.pos.x += 0.5; g3.player.hp -= 2; tick(g3, 0.1); }
  ok(contractsSystem.use(0), 'retrace used');
  ok(g3.player.pos.x < 2.5 && g3.player.hp >= 90, `retrace pos/hp restored (x=${r1(g3.player.pos.x)}, hp=${g3.player.hp})`);
  const hud = contractsSystem.hudData();
  ok(hud[0].god === 'dolabom' && hud[0].cd > 39 && hud[0].key === 'Q', 'HUD cooldown data');
}

// --- 마름 스킬
{
  const g = makeGame();
  const M = maleumSkillsSystem, S = statsSystem, st = g.state;
  ok(!M.use(), 'no skill before grant');
  M.refuse(3);
  ok(st.sys.refusals === 1 && st.skills.offered[3] === 'refused', 'refuse → refusals++');
  ok(M.grant('eye') && M.equipped() === 'eye', 'grant eye equips');
  const sug0 = st.sugar;
  ok(M.use() && M.activeT.eye > 0 && st.sugar > sug0, 'eye active, sugar up');
  ok(M.outgoingMul() === 1.4, 'eye ×1.4');
  M.grant('ripen'); M.equip('ripen');
  const ap0 = itemsSystem.weaponAP();
  ok(M.use() && Math.abs(itemsSystem.weaponAP() / ap0 - 1.3) < 1e-9, 'forced ripen AP +30%');
  tick(g, 15.1);
  ok(g.player.stamina === 0 && g.player.state === 'hitstun', 'forced ripen ends in stun + stamina 0');
  M.grant('harvest'); M.equip('harvest'); g.player.state = 'idle';
  const foes = [0, 1, 2].map((i) => ({ id: i, alive: true, hp: 30, radius: 0.5, pos: new THREE.Vector3(Math.sin((i - 1) * 0.5) * 2, 0, Math.cos((i - 1) * 0.5) * 2) }));
  const behind = { id: 9, alive: true, hp: 30, radius: 0.5, pos: new THREE.Vector3(0, 0, -2) };
  g.sys.enemies = { nearby: () => [...foes, behind], applyHit(e, h) { e.hp -= h.dmg; if (e.hp <= 0) { e.alive = false; return { killed: true }; } return { killed: false }; }, hittables: () => foes };
  g.player.hp = 50; g.player.yaw = 0;
  ok(M.use(), 'harvest cast');
  tick(g, 0.2);
  ok(foes.every((f) => f.hp < 30) && behind.hp === 30, 'harvest hits 150° front arc only');
  const killed = foes.filter((f) => !f.alive).length;
  ok(killed === 0 || g.player.hp > 50, 'harvest kill absorbs hp');
  const hudM = M.hudData();
  ok(hudM.id === 'harvest' && hudM.cd > 0 && hudM.key === 'G', 'maleum HUD data');
}

// ================================================================== 7. 전리품·부적·보상 박자 (docs/FUN_REWARDS.md)
console.log('\n== 전리품: 적 종류마다 처치 5,000회(enemy:dead 이벤트 → lootSystem) ==');
function makeLootGame(seed = 1) {
  const g = makeGame();
  g.sys.loot = lootSystem;
  g.sys.hud = { lines: [], loot(e) { this.lines.push(e); } };
  lootSystem.init(g);
  lootSystem.rng = mulberry32(seed);
  lootSystem.onNewGame(g.state, g);
  return g;
}
const tickL = (game, sec, dt = 1 / 30) => { for (let t = 0; t < sec; t += dt) { tick(game, dt, dt); lootSystem.update(dt, game); } };
const N = 5000;
const lootRows = [];
{
  console.log(' 적            일반    희귀    영웅    전설   빈손   부적(첫 획득 처치 수)        과심석/100  소금/100');
  for (const kind of Object.keys(DROP_RATES)) {
    if (!ENEMIES[kind]) continue;
    const g = makeLootGame(7 + kind.length * 31);
    const cnt = { common: 0, rare: 0, epic: 0, legend: 0 }; let none = 0, core = 0, salt = 0; const charmAt = {};
    let maxDry = 0, dry = 0, kills = 0;
    g.events.on('loot:drop', (e) => { for (const d of e.drops) { if (!d.bonus && !d.milestone) cnt[d.tier]++; if (d.kind === 'charm' && !charmAt[d.id]) charmAt[d.id] = kills; if (d.id === 'coreStone') core += d.n; if (d.kind === 'salt') salt += d.n; } });
    const pos = new THREE.Vector3(0, 0, 0);
    for (let i = 0; i < N; i++) {
      kills = i + 1;
      const before = cnt.rare + cnt.epic + cnt.legend, all = before + cnt.common;
      g.events.emit('enemy:dead', { enemy: { kind, pos, isElite: kind === 'reaper' }, kind, essence: 10, granted: true, execute: false, elite: kind === 'reaper', pos });
      const hi = cnt.rare + cnt.epic + cnt.legend;
      if (hi === before) { dry++; maxDry = Math.max(maxDry, dry); } else dry = 0;
      if (hi + cnt.common === all) none++;
      lootSystem.update(0.7, g); // 발밑에 떨어진 것을 줍는다
    }
    const pc = (n) => (n / N * 100).toFixed(1).padStart(5) + '%';
    const firstCharm = Object.entries(charmAt).map(([id, k]) => `${CHARMS[id].name} ${k}`).join(', ');
    console.log(` ${padR(ENEMIES[kind].name, 10)} ${pc(cnt.common)} ${pc(cnt.rare)} ${pc(cnt.epic)} ${pc(cnt.legend)} ${pc(none)}  ${padR(firstCharm, 30)} ${pad((core / N * 100).toFixed(1), 6)} ${pad((salt / N * 100).toFixed(0), 8)}`);
    lootRows.push({ kind, cnt, none, core, salt, maxDry });
    const R = DROP_RATES[kind];
    ok(maxDry * R.pity <= PITY_HARD + R.pity, `${kind}: 빈손 보호 — 희귀 이상 없이 최대 ${maxDry}회 (상한 ${Math.ceil(PITY_HARD / R.pity)})`);
    const own = g.state.gear.owned.charms;
    for (const c of Object.values(CHARMS)) if (c.origin === 'drop' && c.from === kind) ok(own.includes(c.id) && charmAt[c.id] <= Math.max(1, R.milestone), `${kind}: 부적 ${c.id} 확정 처치 수 안에 획득 (${charmAt[c.id]} ≤ ${R.milestone})`);
    ok(g.state.loot.first[kind] === true && g.state.loot.kills[kind] === N, `${kind}: 사냥 기록`);
    if (kind === 'reaper') ok(core >= N, '거둠이: 과심석 확정');
  }
  // 운 보정: 강화 개체·꺾기·연속 적중·접두가 희귀 이상 확률을 올린다
  const hiRate = (ctx) => { const rng = mulberry32(99), roll = newRollState(); let hi = 0; for (let i = 0; i < 20000; i++) { const d = rollDrops('shell', { ...ctx, owned: Object.keys(CHARMS) }, rng, roll); if (d.some((x) => RARITY[x.tier].rank >= 1 && x.id !== 'coreStone')) hi++; } return hi / 20000; };
  const base = hiRate({}), el = hiRate({ elite: true }), ex = hiRate({ execute: true }), cb = hiRate({ combo: 10 }), af = hiRate({ affixes: ['빠름', '단단함'] }), cy = hiRate({ cycle: 1 });
  console.log(`  껍데기 병사 희귀 이상 확률: 기본 ${(base * 100).toFixed(1)}% · 강화 개체 ${(el * 100).toFixed(1)}% · 꺾기 ${(ex * 100).toFixed(1)}% · 연속 10 ${(cb * 100).toFixed(1)}% · 접두 2 ${(af * 100).toFixed(1)}% · 2회차 ${(cy * 100).toFixed(1)}%`);
  ok(el > base * 1.6 && ex > base * 1.15 && cb > base * 1.15 && af > base * 1.4 && cy > base * 1.15, 'luck modifiers raise rare+ odds');
  ok(luckMul('shell', { elite: true, execute: true, combo: 10, affixes: 3, cycle: 3 }) <= 6, 'luck capped');
}

console.log('\n== 진액 수입 영향(GDD 21 대비) ==');
{
  // 지역별 처치 구성: SPAWN_ZONES 낮 가중치 × 구역 수. 플레이 가정: 꺾기 25%, 연속 적중 5~9 20%, 10 이상 10%, 무피격 40%.
  const rng = mulberry32(2024);
  const regionName = ['낙과 들판', '소금무덤 해안', '쇠울음골', '젖은 성소 숲', '재눈 고원', '깊은목 테두리'];
  let baseAll = 0, extraAll = 0;
  const KPH = 90; // 시간당 처치 수 가정
  for (let r = 0; r < 6; r++) {
    const mix = {};
    for (const z of SPAWN_ZONES) if (z.region === r && !z.elite) { const sum = z.table.reduce((a, t) => a + t[1], 0); for (const [k, w] of z.table) mix[k] = (mix[k] || 0) + (w / sum) * z.n; }
    const tot = Object.values(mix).reduce((a, b) => a + b, 0);
    let base = 0, extra = 0;
    const kills = 20000;
    for (let i = 0; i < kills; i++) {
      let q = rng() * tot, kind = Object.keys(mix)[0];
      for (const k in mix) { q -= mix[k]; if (q <= 0) { kind = k; break; } }
      const exec = rng() < 0.25;
      const ess = Math.round(scaleStats(ENEMIES[kind], r, 0).essence * (exec ? 1.5 : 1));
      const c = rng(); const combo = c < 0.10 ? 10 : c < 0.30 ? 5 : 0;
      base += ess; extra += styleBonus(ess, { combo, clean: kind !== 'seedbug' && rng() < 0.40 }).extra;
    }
    const perHour = base / kills * KPH, perHourX = extra / kills * KPH;
    console.log(`  ${padR(regionName[r], 9)} 처치 진액 ${pad(Math.round(perHour), 5)}/시간 + 솜씨 보상 ${pad(Math.round(perHourX), 4)}/시간 (+${(extra / base * 100).toFixed(1)}%)`);
    baseAll += base; extraAll += extra;
    ok(extra / base < 0.10, `region ${r}: style bonus under 10% (${(extra / base * 100).toFixed(1)}%)`);
  }
  const firstAll = Object.keys(DROP_RATES).filter((k) => ENEMIES[k] && !ENEMIES[k].second).reduce((a, k) => a + firstKillEssence(k), 0);
  const firstEarly = ['chaff', 'unripe', 'shell', 'seedbug'].reduce((a, k) => a + firstKillEssence(k), 0);
  const total = 18000 + 6000;
  const stylePct = extraAll / baseAll;
  console.log(`  첫 처치 보상 합계 ${firstAll} (1~3화에 만나는 4종 ${firstEarly} = 1~3화 목표 1,400의 ${(firstEarly / 1400 * 100).toFixed(1)}%)`);
  console.log(`  전체: 솜씨 보상 +${(stylePct * 100).toFixed(1)}% + 첫 처치 ${firstAll} (GDD 21 총 ${total.toLocaleString()}의 ${(firstAll / total * 100).toFixed(1)}%) → 합계 약 +${((stylePct + firstAll / total) * 100).toFixed(1)}%`);
  ok(stylePct + firstAll / total <= 0.10, `essence income inflation ≤ 10% (${((stylePct + firstAll / total) * 100).toFixed(1)}%)`);
  ok(firstEarly / 1400 <= 0.10, 'first-kill bonus under 10% of the ch1~3 target');
  // 전리품은 진액을 주지 않는다(진액 덩이·큰 덩이 없음)
  const rr = mulberry32(5); const roll = newRollState(); let lump = 0;
  for (const k of Object.keys(DROP_RATES)) for (let i = 0; i < 3000; i++) for (const d of rollDrops(k, { kills: i }, rr, roll)) if (/essence/i.test(d.id)) lump++;
  ok(lump === 0, 'drop tables never give essence items');
  const saltPer100 = lootRows.filter((x) => !['hunter', 'reaper', 'seedbug'].includes(x.kind)).reduce((a, x) => a + x.salt / N * 100, 0) / lootRows.filter((x) => !['hunter', 'reaper', 'seedbug'].includes(x.kind)).length;
  console.log(`  소금: 일반 적 100회 처치당 평균 ${saltPer100.toFixed(0)} (GDD 21 소금 목표 1~3화 60 / 4~6화 400)`);
  ok(saltPer100 < 60, 'salt from drops stays small');
}

console.log('\n== 부적: 하나씩 끼고 달라지는 값 ==');
{
  const g = makeLootGame(3);
  const I = itemsSystem, S = statsSystem, st = g.state, P = g.player;
  P.staminaMax = 100;
  st.gear.charms = [null, null, null, null];
  const foe = { kind: 'chaff', pos: new THREE.Vector3(0, 0, 2), hp: 100 };
  const out = (kind = 'light', extra = {}) => { const ctx = { src: P, dst: foe, kind, back: false, counter: false, mul: 1, poiseMul: 1, incoming: false, ...extra }; g.events.emit('combat:modify', ctx); return ctx; };
  const inc = () => { const ctx = { src: foe, dst: P, kind: 'melee', mul: 1, poiseMul: 1, incoming: true }; g.events.emit('combat:modify', ctx); return ctx.mul; };
  const wear = (...ids) => { st.gear.charms = [null, null, null, null]; ids.forEach((id, i) => { I.giveCharm(id); I.equipCharm(i, id); }); I._resetProcs(); tick(g, 0.05); P.hp = P.hpMax; };
  const snap = () => { tick(g, 0.05); return { ...S.derived }; };
  wear(); const D0 = snap();
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  const shown = [];
  const note = (id, text, cond) => { shown.push(`  ${padR(CHARMS[id]?.name || id, 10)} ${text}`); ok(cond, `charm ${id}: ${text}`); };
  // 정적 효과 + 대가
  wear('crab_plate'); let d = snap(); note('crab_plate', `방어 ${D0.defense} → ${d.defense}, 구르기 기력 ${D0.dodgeCostAdd} → ${d.dodgeCostAdd}`, d.defense === D0.defense + 10 && d.dodgeCostAdd === D0.dodgeCostAdd + 3);
  wear('neulbom_barnacle'); d = snap(); note('neulbom_barnacle', `최대 체력 ${D0.hpMax} → ${d.hpMax}, 기력 회복 배율 ${r1(D0.staminaRegenMul * 100)}% → ${r1(d.staminaRegenMul * 100)}%`, d.hpMax === D0.hpMax + 30 && near(d.staminaRegenMul, D0.staminaRegenMul - 0.10));
  wear('scale_weight'); d = snap(); { const c = out('light'); note('scale_weight', `붕괴 배율 1 → ${c.poiseMul}, 무게 ${D0.weight} → ${d.weight}`, near(c.poiseMul, 1.25) && near(d.weight, D0.weight + 3) && c.mul === 1); }
  // 조건부(피해 배율)
  wear('husk_thorn'); { const m = [1, 2, 3, 4, 5, 6, 7, 8].map(() => out('light').mul); note('husk_thorn', `8타 배율 ${m.join(' ')}`, m.filter((x) => near(x, 1.6)).length === 2 && near(m[3], 1.6) && near(m[7], 1.6) && near(m[0], 1)); }
  wear('shell_tag'); d = snap(); { const a = out().mul; g.events.emit('combat:parry', { attacker: foe }); const b = out().mul, c = out().mul; g.events.emit('combat:perfectparry', {}); tick(g, 6.2); const e = out().mul; note('shell_tag', `튕겨낸 뒤 ${a} → ${b} → ${c}, 6초 지나면 ${e}, 막기 기력 ${r1(D0.blockStaminaMul * 100)}% → ${r1(d.blockStaminaMul * 100)}%`, a === 1 && near(b, 1.5) && c === 1 && e === 1 && near(d.blockStaminaMul, D0.blockStaminaMul + 0.15)); }
  wear('pilgrim_bell'); d = snap(); { const a = out().mul; g.events.emit('combat:justdodge', {}); const b = out().mul, c = out().mul; g.events.emit('player:evade', {}); const e = out().mul; note('pilgrim_bell', `흘린 뒤 ${a} → ${b} → ${c} (player:evade로도 ${e}), 방어 ${D0.defense} → ${d.defense}`, a === 1 && near(b, 1.4) && c === 1 && near(e, 1.4) && d.defense === D0.defense - 4); }
  wear('deer_antler'); { const hv = out('heavy').mul, lt = out('light').mul; note('deer_antler', `강공격 ×${hv}, 약공격 ×${lt}`, near(hv, 1.3) && near(lt, 0.9)); }
  wear('mole_claw'); d = snap(); { const b = out('light', { back: true }).mul, f0 = out('light').mul; note('mole_claw', `등 뒤 ×${b}, 정면 ×${f0}, 최대 기력 ${D0.staminaMax} → ${d.staminaMax}`, near(b, 1.3) && f0 === 1 && d.staminaMax === D0.staminaMax - 8); }
  wear('wolf_fang'); { const a = out().mul; for (let i = 0; i < 5; i++) g.events.emit('combat:hit', { src: P, dst: foe, dmg: 10 }); const b = out().mul; g.events.emit('player:hurt', { dmg: 5 }); const c = out().mul; g.events.emit('combat:combo', { count: 7 }); const e = out().mul; note('wolf_fang', `연속 0회 ×${a} → 5회 ×${b} → 피격 ×${c} → combat:combo 7 ×${e}`, a === 1 && near(b, 1.15) && c === 1 && near(e, 1.15)); g.events.emit('combat:combo', { count: 0 }); }
  wear('hunter_badge'); d = snap(); { const a = out().mul; P.hp = P.hpMax * 0.25; const b = out().mul; note('hunter_badge', `체력 100% ×${a}, 25% ×${b}, 병 회복 배율 ${D0.flaskMul} → ${r1(d.flaskMul * 100) / 100}`, a === 1 && near(b, 1.25) && near(d.flaskMul, D0.flaskMul - 0.30)); }
  wear('minkyu_rank'); { const a = out().mul; const t = inc(); P.hp = P.hpMax - 10; const b = out().mul; note('minkyu_rank', `체력 가득 ×${a}, 깎이면 ×${b}, 받는 피해 ×${t}`, near(a, 1.2) && b === 1 && near(t, 1.1)); }
  wear('root_sprout'); d = snap(); { const a = out().mul; g.events.emit('player:flask', {}); const b = out().mul; tick(g, 8.2); const c = out().mul; note('root_sprout', `병 마신 뒤 ×${a} → ×${b} → 8초 뒤 ×${c}, 병 회복 배율 ${D0.flaskMul} → ${d.flaskMul}`, a === 1 && near(b, 1.2) && c === 1 && near(d.flaskMul, D0.flaskMul - 0.15)); }
  // 처치 시 회복
  wear('unripe_pit'); d = snap(); { P.stamina = 20; g.events.emit('combat:kill', { src: P, dst: foe, kind: 'chaff', execute: false }); note('unripe_pit', `처치 뒤 기력 20 → ${P.stamina}, 최대 체력 ${D0.hpMax} → ${d.hpMax}`, P.stamina === 45 && d.hpMax === D0.hpMax - 8); }
  wear('seed_husk'); d = snap(); { P.hp = 50; g.events.emit('combat:kill', { src: P, dst: foe, kind: 'chaff', execute: false }); note('seed_husk', `처치 뒤 체력 50 → ${r1(P.hp)}, 병 회복 배율 ${D0.flaskMul} → ${d.flaskMul}`, near(P.hp, 50 + P.hpMax * 0.03) && near(d.flaskMul, D0.flaskMul - 0.20)); }
  wear('reaper_hook'); d = snap(); { P.hp = 50; g.events.emit('combat:kill', { src: P, dst: foe, kind: 'chaff', execute: false }); const a = P.hp; g.events.emit('combat:kill', { src: P, dst: foe, kind: 'chaff', execute: true }); note('reaper_hook', `꺾기 배율 ${D0.executeMul} → ${d.executeMul}, 꺾기 처치 체력 50 → ${r1(P.hp)}, 탐지 ${D0.detectMul} → ${d.detectMul}`, a === 50 && near(P.hp, 50 + P.hpMax * 0.12) && near(d.executeMul, D0.executeMul + 0.30) && near(d.detectMul, D0.detectMul + 0.30)); }
  for (const l of shown) console.log(l);
  // 세트 효과
  wear('husk_thorn', 'seed_husk'); { P.stamina = 20; g.events.emit('combat:kill', { src: P, dst: foe, kind: 'chaff', execute: false }); ok(I.hasSet('dry_husk') && P.stamina === 30, `set 마른 껍질: 처치 기력 +10 (${P.stamina})`); }
  wear('mole_claw', 'wolf_fang'); ok(near(out('light', { back: true }).mul, 1.3 * 1.15), 'set 사냥감의 눈: 등 뒤 ×1.3 ×1.15');
  wear('shell_tag', 'reaper_hook'); d = snap(); ok(near(d.parryWindowAdd, D0.parryWindowAdd + 0.02), 'set 관리 소속: 튕겨내기 +0.02초');
  wear('hunter_badge', 'minkyu_rank'); d = snap(); ok(d.staminaMax === D0.staminaMax + 15, 'set 작황표 상위권: 최대 기력 +15');
  wear('husk_thorn'); ok(I.activeSets().length === 0, 'half a set does nothing');
  console.log(`  세트 효과 ${CHARM_SETS.length}종: ${CHARM_SETS.map((x) => `${x.name}(${x.text})`).join(' / ')}`);
  const dropCharms = Object.values(CHARMS).filter((c) => c.origin === 'drop');
  ok(dropCharms.length >= 12 && dropCharms.length <= 16, `new drop charms ${dropCharms.length} (12~16)`);
  ok(dropCharms.every((c) => c.cost && c.text && c.from && RARITY[c.tier]), 'every drop charm has an upside, a cost/condition, a source and a tier');
  ok(dropCharms.every((c) => shown.some((l) => l.includes(c.name))), 'every drop charm was measured above');
  ok(CHARM_SLOTS_MAX === 4, 'charm slots still capped at 4');
  for (const c of Object.values(CHARMS)) ok(c.origin !== 'drop' || c.from.startsWith('boss:') ? true : !!ENEMIES[c.from], `charm source exists: ${c.id}`);
  for (const id of Object.keys(BOSS_LOOT)) ok(CHARMS[BOSS_LOOT[id].charm]?.from === 'boss:' + id, `boss ${id} unique charm`);
}

console.log('\n== 재료 순환·보스·꾸러미·회차·세이브 ==');
{
  const g = makeLootGame(11);
  const I = itemsSystem, S = statsSystem, L = lootSystem, st = g.state, P = g.player;
  // 채비: 약초 3 → 약초 달인 물, 재얼음 2 + 고철 1 → 숫돌
  st.items.herb = 7; st.items.iceShard = 2; st.items.scrap = 1;
  ok(I.craft('tonic').ok && st.items.herb === 4 && st.items.tonic === 1, 'craft tonic: herb −3');
  ok(I.craft('whetstone').ok && st.items.iceShard === 0 && st.items.scrap === 0 && st.items.whetstone === 1, 'craft whetstone: iceShard −2, scrap −1');
  ok(!I.craft('whetstone').ok, 'craft refused without mats');
  ok(st.gear.quick.includes('tonic') && st.gear.quick.includes('whetstone'), 'new consumables land in empty quick slots');
  P.hp = 40; ok(I.useItem('tonic') && st.items.tonic === 0, 'tonic used'); tick(g, 6.5);
  ok(Math.abs(P.hp - (40 + P.hpMax * CONSUMABLES.tonic.heal)) < 1.5, `tonic heals 25% over 6s (${r1(P.hp)})`);
  const ctx = { src: P, dst: {}, kind: 'light', mul: 1, poiseMul: 1, incoming: false };
  ok(I.useItem('whetstone'), 'whetstone used'); g.events.emit('combat:modify', ctx);
  ok(Math.abs(ctx.mul - CONSUMABLES.whetstone.mul) < 1e-9, 'whetstone: damage ×1.12');
  ok(RECIPES.some((r) => r.need.herb) && RECIPES.some((r) => r.need.iceShard), 'herb and iceShard both have a sink');
  // 보스 첫 처치: 전설 부적 + 과심석, 곧바로 지급
  const core0 = st.items.coreStone;
  g.events.emit('boss:dead', { id: 'scale' }); tickL(g, 6);
  ok(st.gear.owned.charms.includes('scale_weight') && st.items.coreStone === core0 + 1 && st.loot.bossFirst.scale, 'boss first clear: unique charm + coreStone');
  ok(g.sys.hud.lines.some((l) => l.tier === 'legend' && /저울추/.test(l.text)), 'legend toast line');
  const again = rollBoss('scale', false, { owned: st.gear.owned.charms }, mulberry32(1));
  ok(!again.some((d) => d.kind === 'charm') && again.length >= 1, 'boss rematch: no duplicate charm');
  let coreAgain = 0; { const rng = mulberry32(8); for (let i = 0; i < 4000; i++) coreAgain += rollBoss('scale', false, { owned: ['scale_weight'] }, rng).filter((d) => d.id === 'coreStone').length; }
  console.log(`  보스 재처치 과심석 ${(coreAgain / 40).toFixed(1)}% · 거둠이 확정 1 · 사냥꾼 ${(lootRows.find((x) => x.kind === 'hunter').core / N * 100).toFixed(1)}%`);
  ok(coreAgain / 4000 > 0.3, 'boss rematch coreStone ≥ 30%');
  // +4/+5 도달: 거둠이 4체면 과심석 4
  { const rng = mulberry32(3), roll = newRollState(); let c = 0; for (let i = 0; i < 4; i++) c += rollDrops('reaper', { kills: i + 1, elite: true }, rng, roll).filter((d) => d.id === 'coreStone').reduce((a, d) => a + d.n, 0); ok(c >= 4, `4 night reapers → coreStone ${c} (≥ 4 = +4와 +5)`); }
  // 바닥에 놓인 전리품: 2 m 안에서 줍고, 저장·불러오기를 거쳐도 남는다
  L._reset(); L.rng = () => 0.999; // 빈손
  const pos = new THREE.Vector3(30, 0, 0);
  L._spawn({ kind: 'item', id: 'scrap', n: 2, tier: 'common' }, pos.x, 0, pos.z, false);
  L._spawn({ kind: 'charm', id: 'husk_thorn', n: 1, tier: 'rare' }, pos.x, 0, pos.z, false);
  tickL(g, 1.0);
  ok(L.ground().length === 2, 'drops stay on the ground while the player is far');
  L.onSave(st, g);
  const saved = migrate(JSON.parse(JSON.stringify(st)));
  ok(saved.loot.ground.length === 2 && saved.loot.kills && saved.loot.roll, 'ground drops are saved');
  L.onLoad(saved, g); g.state = saved; statsSystem.onLoad(saved, g); itemsSystem.onLoad(saved, g);
  ok(L.ground().length === 2, 'ground drops come back after load');
  const sc0 = saved.items.scrap; const had = saved.gear.owned.charms.includes('husk_thorn');
  P.pos.set(30, 0, 0); tickL(g, 1.5);
  ok(L.ground().length === 0 && saved.items.scrap === sc0 + 2 && !had && saved.gear.owned.charms.includes('husk_thorn'), 'auto-collected within 2 m');
  // 옛 세이브(loot·tonic·memStat 없음)도 열린다
  { const old = JSON.parse(JSON.stringify(newState('정다온'))); delete old.loot; delete old.memStat; delete old.items.tonic; delete old.items.whetstone; old.memories = { name_0: 'burned' }; old.origin.burnedLetters = [0];
    const m = migrate(old); const g2 = makeLootGame(1); g2.state = m; statsSystem.onLoad(m, g2); itemsSystem.onLoad(m, g2); lootSystem.onLoad(m, g2); tick(g2, 0.1);
    ok(m.loot && m.loot.cycle === 0 && m.items.tonic === 0 && m.memStat.name_0 === 'sen', 'old save migrates (loot defaults, name letter → primary stat)');
    ok(statsSystem.derived.sen === 13 + NAME_LETTER_STAT && statsSystem.derived.str === 11, 'old save: burned name letter now +2 to one stat'); }
  // 첫 처치 보상·솜씨 보상
  { const g3 = makeLootGame(5); const e0 = g3.state.essence; lootSystem.rng = () => 0.999;
    g3.events.emit('enemy:dead', { enemy: { kind: 'shell', pos }, kind: 'shell', essence: 100, granted: true, pos });
    ok(g3.state.essence === e0 + firstKillEssence('shell') + 8, `first kill +${firstKillEssence('shell')} and clean-fight +8% (${g3.state.essence - e0})`);
    const e1 = g3.state.essence; g3.events.emit('player:hurt', { dmg: 5 });
    g3.events.emit('enemy:dead', { enemy: { kind: 'shell', pos }, kind: 'shell', essence: 100, granted: true, pos });
    ok(g3.state.essence === e1, 'no bonus after being hit, no second first-kill bonus');
    for (let i = 0; i < 10; i++) g3.events.emit('combat:hit', { src: g3.player, dst: {}, dmg: 1 });
    g3.events.emit('enemy:dead', { enemy: { kind: 'shell', pos }, kind: 'shell', essence: 100, granted: true, pos });
    ok(g3.state.essence === e1 + 15, `combo 10 → +15% (${g3.state.essence - e1})`); }
  // 꾸러미·회차
  ok(CACHES.length >= 6 && new Set(CACHES.map((c) => c.id)).size === CACHES.length, `caches ${CACHES.length}`);
  ok(Math.abs(cycleEnemyMul(1) - 1.4) < 1e-9 && cycleEnemyMul(0) === 1, 'cycle enemy ×1.4');
  { const g4 = makeLootGame(2); g4.state.loot.cycle = 1; const o = { mul: 1, incoming: false }, i2 = { mul: 1, incoming: true }; g4.events.emit('combat:modify', o); g4.events.emit('combat:modify', i2);
    ok(Math.abs(o.mul - 1 / 1.4) < 1e-9 && Math.abs(i2.mul - 1.4) < 1e-9, 'cycle 1: enemies take ÷1.4 and deal ×1.4'); }
}

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
