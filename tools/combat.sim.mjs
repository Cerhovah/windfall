// 낙과 전투·성장 시뮬레이션(GDD 8.8, 10.3, 11, 21) + A5 시스템 스모크 테스트(DOM 없이 가짜 game으로 구동).
// 실행: node tools/combat.sim.mjs        (표만: node tools/combat.sim.mjs --tables)
import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER } from '../src/data/weapons.js';
import { statCurve, weaponAPCalc, mitigation, hitDamage, situationMul, skillDamage, UPGRADE_COSTS, ARMOR, CHARMS, MALEUM_SHOP } from '../src/data/items.js';
import { ripenNeed, ripenTotal, RIPEN_MAX, ORIGINS, ORIGIN_ORDER, buildMemoryList } from '../src/data/memories.js';
import { TRAITS } from '../src/data/traits.js';
import { GODS } from '../src/data/contracts.js';
import { EventBus } from '../src/core/events.js';
import { newState } from '../src/core/save.js';
import { statsSystem } from '../src/systems/stats.js';
import { itemsSystem } from '../src/systems/items.js';
import { contractsSystem } from '../src/systems/contracts.js';
import { maleumSkillsSystem } from '../src/systems/maleumSkills.js';

const tablesOnly = process.argv.includes('--tables');
let fail = 0, pass = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('  FAIL', msg); } };
const pad = (s, n) => String(s).padStart(n);
const padR = (s, n) => String(s).padEnd(n);
const r1 = (x) => Math.round(x * 10) / 10;

// ================================================================== 1. 숙성 곡선
console.log('\n== 숙성 곡선 need(L→L+1) = round(80 × 1.16^(L−1) + 20L) ==');
console.log(' L   need   누적(1→L+1)');
for (let L = 1; L < RIPEN_MAX; L++) {
  if (L <= 6 || L % 5 === 0 || L >= 28) console.log(`${pad(L, 2)} ${pad(ripenNeed(L), 6)} ${pad(ripenTotal(L + 1).toLocaleString(), 10)}`);
}
ok(ripenNeed(1) === 100, 'need(1→2) = 100');
ok(ripenNeed(5) === 245, 'need(5→6) = 245');
const gddEx = { 10: 551, 15: 1148, 20: 2390, 29: 7628 };
console.log(' GDD 10.3 예시 대비(공식이 기준, 예시는 공식과 어긋남):');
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
if (mainClear > 17) console.log(`  WARN GDD 10.3 공식 그대로면 메인 클리어 숙성이 목표(14~17)보다 높다. 문서 예시(551/1148/2390)는 더 가파른 곡선을 가정한다 → data/memories.js RIPEN_CURVE로 조정.`);
ok(mainClear >= 10, `main clear ripen sane (${mainClear}..${mainClearSide})`);
const hpTo = (n) => 4 * n;
console.log(`  기억을 하나도 태우지 않고 숙성 15까지: 최대 체력 −${hpTo(14)} (상한 −40 → 숙성 ${1 + 40 / 4}까지만 체력 대가로 가능)`);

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
  ok(S.derived.str === 12 && S.derived.sen === 14, 'name letter: all stats +1');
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
  ok(Math.abs(S.derived.nightVision - (0.15 * 1.5 + 0.15)) < 1e-9, 'regained bonus kept');
  ok(S.regainMemory('name_1') !== 'name_1', 'name letters never regained');
  // 체력 대가
  S.addEssence(ripenNeed(2), 'quest');
  const hpBefore = S.derived.hpMax;
  ok(S.confirmRipen({ type: 'hp' }), 'ripen with −4 hp');
  ok(S.derived.hpMax === hpBefore - 4 && st.hp.ripenPenalty === 4, 'hp −4');
  for (let i = 0; i < 9; i++) { S.addEssence(ripenNeed(st.ripen), 'quest'); S.confirmRipen({ type: 'hp' }); }
  ok(st.hp.ripenPenalty === 40, `hp cost capped at 40 (${st.hp.ripenPenalty})`);
  S.addEssence(ripenNeed(st.ripen), 'quest');
  ok(!S.confirmRipen({ type: 'hp' }), 'hp cost refused past cap');
  // 거부 → 쭉정이
  for (let i = 0; i < 5; i++) S.refuseRipen();
  ok(g.flag('husk.unlocked') === true && st.sys.refusals === 5, 'refuse x5 → husk unlocked');
  // 이름 전부
  S.burnMemory('name_0'); S.burnMemory('name_2');
  ok(S.displayName() === '낙과 0417호', `all letters → ${S.displayName()}`);
  tick(g, 1.2);
  ok(st.traits.owned.includes('nameless'), 'nameless trait auto');
  // 당도
  const sg = S.addSugar(10, 'test');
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

console.log(`\n${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
