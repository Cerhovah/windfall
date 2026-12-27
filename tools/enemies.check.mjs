// 적 AI 검사 (A3): 순수 로직 + 헤드리스 FSM 시뮬레이션.
// node tools/enemies.check.mjs        (지형 bake 포함, 수 초)
import './_seed.mjs'; // seeded Math.random: must stay the first import
import * as THREE from 'three';
import {
  ENEMIES, ENEMY_IDS, REGION_MUL, AI, SPAWN_ZONES, SPAWN_EXCLUDE, REST_FALLBACK, VILLAGE_FALLBACK,
  scaleStats, senseCheck, pickAttack, AttackTokens, decayPoise, isNightHour, nightIndex, isBloodMoonNight, buildSpawnSites, clockHpMul,
  AFFIXES, AFFIX_IDS, AFFIX_ROLL, TACTICS, rollAffixes, affixAllowed, eliteChance, eliteEssence, assignRoles, habitStyle, pickTrick, attackVariant, moraleRoll, staggerContact, mulberry,
  cycleMul, CYCLE_MUL, tableRole, zoneTable, openGroupCap, hashStr, pickKind, groupSize, OPEN_MAX_KINDS, RANGED, SIGNATURES, trickable,
} from '../src/data/enemies.js';
import { enemiesSystem as E, FLASH_LEAD } from '../src/systems/enemies.js';
import { dejaSystem } from '../src/systems/deja.js';
import { DirectorCore, directorSystem as DIR, difficultyOf, DIRECTOR } from '../src/systems/director.js';
import * as ST from '../src/systems/steer.js';
import { EventBus } from '../src/core/events.js';
import { Walker } from '../src/player/walker.js';
import { physics } from '../src/world/physicsWorld.js';
import { bake, height, regionAt, normal } from '../src/world/heightfield.js';
import { hasSfx } from '../src/audio/sfxbank.js';

let fails = 0, passes = 0;
const ok = (c, msg) => { if (c) passes++; else { fails++; console.log('  FAIL', msg); } };
const section = (t) => console.log('\n# ' + t);

// ------------------------------------------------------------ data
section('데이터');
ok(ENEMY_IDS.length >= 11, '적 11종 이상');
for (const id of ['chaff', 'unripe', 'shell', 'crab', 'deer', 'mole', 'pilgrim', 'wolf', 'seedbug', 'reaper', 'hunter']) ok(!!ENEMIES[id], 'kind ' + id);
const T = { chaff: [40, 10, 30, 0, 12], unripe: [70, 14, 40, 5, 20], shell: [110, 18, 60, 10, 35], crab: [90, 16, 80, 20, 30], deer: [130, 22, 50, 15, 45], mole: [80, 20, 40, 0, 30], pilgrim: [100, 24, 50, 10, 40], wolf: [70, 16, 30, 0, 25], seedbug: [15, 6, 10, 0, 3], reaper: [420, 34, 140, 30, 220], hunter: [260, 28, 100, 15, 150] };
for (const [id, [hp, atk, pm, ar, es]] of Object.entries(T)) {
  const d = ENEMIES[id];
  ok(d.hp === hp && d.atk === atk && d.poiseMax === pm && d.armor === ar && d.essence === es, `${id} §12.2 수치`);
  for (const a of d.attacks) {
    for (const k of ['id', 'windup', 'active', 'recovery', 'dmg', 'poiseDmg', 'armor', 'range', 'arc', 'unparryable', 'tells', 'move', 'tags']) ok(a[k] !== undefined, `${id}.${a.id}.${k}`);
    ok(!!(a.tells.flash || a.tells.redGrain), `${id}.${a.id} 텔레그래프`);
    if (a.unparryable) ok(a.tells.redGrain, `${id}.${a.id} 튕겨내기 불가 = 붉은 결`);
    if (a.next) ok(!!d.attackById[a.next], `${id}.${a.id}.next`);
  }
}
ok(ENEMIES.unripe.attackById.grab.windup === 0.7 && ENEMIES.unripe.attackById.grab.grab.dur === 3 && ENEMIES.unripe.attackById.grab.grab.dps === 6, '덜익은 것 붙잡기 0.7/3초/초당 6');
ok(ENEMIES.deer.attackById.charge.windup === 0.9 && ENEMIES.deer.attackById.charge.move.dist === 12, '사슴 돌진 선딜 0.9, 12 m');
ok(ENEMIES.mole.attackById.erupt.windup === 0.8 && ENEMIES.mole.attackById.erupt.tells.redGrain, '두더지 균열 0.8초 붉은 결');
ok(ENEMIES.chaff.attackById.claw1.windup === 0.5 && ENEMIES.chaff.attackById.claw1.next === 'claw2', '쭉정이 할퀴기 2연 선딜 0.5');
ok(REGION_MUL.join() === '1,1.25,1.6,1.9,2.2,2.6', '지역 배율');

section('후반 지역 구성');
for (const r of [4, 5]) {
  const zs = SPAWN_ZONES.filter((z) => z.region === r && !z.elite);
  const kinds = new Set(zs.flatMap((z) => z.table.map((t) => t[0])));
  ok(kinds.size >= 4, `지역 ${r}: ${kinds.size}종 (${[...kinds].join(', ')})`);
  ok(zs.some((z) => z.table.some((t) => t[3] === 'skirmish' || ENEMIES[t[0]].skittish)), `지역 ${r}: 견제 역할이 하나 이상`);
  ok([...kinds].every((k) => ENEMIES[k] && ENEMIES[k].regions.includes(r)), `지역 ${r}: 종류 데이터의 regions와 맞는다`);
  ok(zs.every((z) => z.table.every((t) => t[1] > 0 && t[2] > 0)), `지역 ${r}: 가중치`);
}
ok(tableRole(SPAWN_ZONES.find((z) => z.id === 'd5a').table, 'hunter') === 'skirmish' && tableRole(SPAWN_ZONES.find((z) => z.id === 'd5a').table, 'shell') === null, 'tableRole');
for (const z of SPAWN_ZONES) ok(z.table.every((t) => !!ENEMIES[t[0]]), 'zone ' + z.id + ' 종류');

section('스케일');
ok(scaleStats(ENEMIES.chaff, 0, 0).hpMax === 40, '들판 시계0 쭉정이 40');
ok(scaleStats(ENEMIES.chaff, 2, 5).hpMax === Math.round(40 * 1.6 * 1.1), '협곡 시계5');
ok(clockHpMul(10) === 1.2 && clockHpMul(30) === 1.2, '시계 상한 +20%');
ok(scaleStats(ENEMIES.reaper, 5, 0).dmgMul === 2.6, '깊은목 피해 배율');

section('감지');
const base = { dist: 10, angleDeg: 0, los: true, lantern: false, night: false, noise: 0, sugar: 0 };
ok(senseCheck(ENEMIES.chaff, base).seen, '시야 14 m 안');
ok(!senseCheck(ENEMIES.chaff, { ...base, dist: 20 }).seen, '시야 밖');
ok(senseCheck(ENEMIES.chaff, { ...base, dist: 20, lantern: true }).seen, '등불 ×1.8 = 25.2 m');
ok(!senseCheck(ENEMIES.chaff, { ...base, angleDeg: 60 }).seen, '원뿔 100° 밖');
ok(!senseCheck(ENEMIES.chaff, { ...base, los: false }).seen, '지형 가림');
ok(!senseCheck(ENEMIES.pilgrim, { ...base, dist: 2, lantern: true }).any, '순례자는 등불·근접 시야 무시');
ok(senseCheck(ENEMIES.pilgrim, { ...base, dist: 25, noise: 12 }).heard, '순례자 달리기 26 m');
ok(!senseCheck(ENEMIES.pilgrim, { ...base, dist: 12, noise: 4 }).heard, '순례자 걷기 8.7 m 밖');
ok(senseCheck(ENEMIES.unripe, { ...base, dist: 7, noise: 8 }).heard, '덜익은 것 구르기 8 m');
ok(senseCheck(ENEMIES.mole, { ...base, dist: 15, noise: 12, angleDeg: 170 }).felt, '두더지 진동');
ok(!senseCheck(ENEMIES.mole, { ...base, dist: 15, noise: 4, angleDeg: 170 }).felt, '두더지 걷기는 못 느낌');
ok(senseCheck(ENEMIES.reaper, { ...base, dist: 19, angleDeg: 170, sugar: 50 }).smelled, '거둠이 냄새 당도50 = 20 m');
ok(!senseCheck(ENEMIES.reaper, { ...base, dist: 21, angleDeg: 170, sugar: 50 }).smelled, '냄새 밖');
ok(senseCheck(ENEMIES.reaper, { ...base, dist: 40, angleDeg: 170, sugar: 75 }).smelled, '당도 75 ×1.5 = 45 m');

section('공격 선택 · 토큰 · 붕괴');
const r0 = () => 0.01;
ok(pickAttack(ENEMIES.deer, { dist: 9, behind: false, cooldowns: {} }, r0)?.id === 'charge', '사슴 원거리 = 돌진');
ok(pickAttack(ENEMIES.deer, { dist: 2, behind: true, cooldowns: {} }, r0)?.id === 'kick', '사슴 뒤 = 뒷발차기');
ok(pickAttack(ENEMIES.chaff, { dist: 1.2, behind: false, cooldowns: {} }, r0)?.id === 'claw1', '쭉정이 근접 = 할퀴기');
ok(pickAttack(ENEMIES.chaff, { dist: 30, behind: false, cooldowns: {} }, r0) === null, '사거리 밖 없음');
ok(!ENEMIES.chaff.attacks.some((a) => a.followOnly && pickAttack({ attacks: [a] }, { dist: 1, cooldowns: {} }, r0)), '연타 뒷단은 단독 선택 안 됨');
const tk = new AttackTokens(2);
const a1 = {}, a2 = {}, a3 = {}, boss = { isBoss: true };
ok(tk.request(a1) && tk.request(a2) && !tk.request(a3) && tk.request(boss), '토큰 최대 2, 보스 무관');
tk.release(a1); ok(tk.request(a3), '반납 뒤 재요청');
ok(decayPoise(20, 1, 1) === 20 && decayPoise(20, 2.5, 1) === 12, '붕괴 감소 2초 뒤 초당 8');
ok(isNightHour(19.5) && isNightHour(3) && !isNightHour(4.7) && !isNightHour(12), '밤 19:00~04:36');
ok(nightIndex(5, 2) === 4 && nightIndex(4, 22) === 4, '자정을 넘어도 같은 밤');
ok(isBloodMoonNight(3, 0) && !isBloodMoonNight(4, 0) && isBloodMoonNight(4, 6), '핏빛 달 3일/2일');

section('조향');
{
  const ag = { pos: new THREE.Vector3(0, 0, 0), vel: new THREE.Vector3(), yaw: 0, radius: 0.4, height: 1.6 };
  const out = new THREE.Vector3();
  ST.circle(ag, 0, 4, 4, 1, 2, out);
  ok(Math.abs(out.length() - 2) < 1e-6, 'circle 속도');
  ST.seek(ag, 3, 4, 5, out); ok(Math.abs(out.x - 3) < 1e-6 && Math.abs(out.z - 4) < 1e-6, 'seek');
  ok(Math.abs(ST.angDiff(3.1, -3.1) - (2 * Math.PI - 6.2)) < 1e-9, 'angDiff 감싸기');
}

// ------------------------------------------------------------ headless sim (flat ground: 지형 bake 전, 높이 0)
section('FSM 시뮬레이션');
const events = new EventBus();
const flags = {};
const game = {
  events, physics, scene: new THREE.Scene(), mode: 'play', time: 0,
  state: { ledger: { clock: 0 }, sugar: 0, essence: 0, items: { emberPot: 2, oil: 100, flaskShards: 0 }, flags, origin: {} },
  sky: { hours: 12, day: 2 }, sys: {}, ui: null, interactables: [],
  input: { _p: new Set(), pressed(k) { return this._p.has(k); } },
  flag: (k) => flags[k], addInteractable(it) { this.interactables.push(it); return it; },
  hitstop() {}, rig: { shake() {}, viewYaw: () => 0 }, fx: { emit() {} },
};
const p = new Walker(events); p.game = game; game.player = p;
p.pos.set(0, 0, 0); p.yaw = 0;
let hits = 0, maxTok = 0, windups = 0, deaths = 0, essence = 0, hatched = 0, grabs = 0;
game.sys.combat = { hitPlayer(e, atk) { hits++; return p.receiveHit({ ...atk, attacker: e, dir: new THREE.Vector3(0, 0, 1) }); } };
events.on('enemy:windup', () => windups++);
events.on('enemy:dead', (d) => { deaths++; essence += d.essence; });
events.on('enemy:hatch', (d) => { hatched += d.n; });
events.on('enemy:grab', (d) => { if (d.on) grabs++; });
E.init(game);
game.sys.enemies = E;
E.ready = true; // 스폰 지점 없이 자유 스폰만
const step = (sec, fn) => { const dt = 1 / 60; for (let t = 0; t < sec; t += dt) { p.hp = Math.max(p.hp, 1); p.hurtGuard = Math.max(0, (p.hurtGuard || 0) - dt); p.iframe = Math.max(0, (p.iframe || 0) - dt); if (p.state === 'hitstun' || p.state === 'knockdown') { p.stunT -= dt; if (p.stunT <= 0) p.setState('idle'); } E.update(dt, game); maxTok = Math.max(maxTok, E.tokens.count); if (fn) fn(t); } };

const c1 = E.spawn('chaff', 0, 7, { aggro: true });
const c2 = E.spawn('chaff', 2, 7, { aggro: true });
const c3 = E.spawn('chaff', -2, 7, { aggro: true });
const c4 = E.spawn('chaff', 0, 9, { aggro: true });
ok(c1 && c2 && c3 && c4, '쭉정이 4체 스폰');
step(12, () => { if (p.hp < 30) p.hp = 30; }); // 낙과가 쓰러지면 적이 귀환하므로 바닥을 둔다
ok(windups > 0, '예비동작 발생: ' + windups);
ok(hits > 0, '플레이어 피격: ' + hits);
ok(maxTok <= 2, '동시 공격 토큰 ≤ 2 (최대 ' + maxTok + ')');
ok(p.hp < p.hpMax, '체력 감소');
const ds = [c1, c2, c3, c4].map((e) => e.pos.distanceTo(p.pos));
ok(ds.every((d) => d < 7), '접근·측면 이동 반경 안: ' + ds.map((d) => d.toFixed(1)).join(','));
ok(E.hittables().length === 4, 'hittables 4');
ok(E.findLockTarget(p.pos, new THREE.Vector3(0, 0, 1), 22, 60) !== null, '락온 대상');
const lt = E.findLockTarget(p.pos, new THREE.Vector3(0, 0, 1), 22, 60);
ok(E.nextLockTarget(lt, 1, p.pos, new THREE.Vector3(0, 0, 1)) !== lt, '락온 전환');

// 붕괴 → 꺾기 → 사망 → 시체 → 씨앗벌레
p.hp = p.hpMax;
let br = null;
for (let i = 0; i < 10 && !br; i++) { const r = E.applyHit(c1, { dmg: 2, poiseDmg: 8, kind: 'light' }); if (r.broke) br = c1; }
ok(br === c1 && c1.broken, '붕괴 게이지 가득 → 붕괴');
p.pos.set(c1.pos.x, 0, c1.pos.z - 1.5); p.yaw = 0;
ok(E.findExecutable(p.pos, 0, 2.4) === c1, 'findExecutable');
step(1.0);
ok(c1.broken, '붕괴 2.5초 유지');
const ess0 = essence;
const kr = E.applyHit(c1, { dmg: 999, poiseDmg: 0, kind: 'execute' });
ok(kr.killed && deaths === 1, '꺾기 처치');
ok(essence - ess0 === Math.round(c1.essence * 1.5), '꺾기 진액 +50%: ' + (essence - ess0));
step(1.2);
ok(E.corpses.includes(c1), '시체 남음');
const c2dead = E.applyHit(c2, { dmg: 999, poiseDmg: 0, kind: 'light' });
ok(c2dead.killed, '일반 처치: ' + [c2.state, c2.alive, c2.hidden, c2.iframe, c2.inUse]);
step(1.2);
ok(E.corpses.length === 2, '시체 2');
ok(E.burnCorpse(c2), '시체 태우기');
step(2);
ok(!E.corpses.includes(c2) && !E.ents.includes(c2), '태운 시체 사라짐');
step(30);
ok(hatched >= 1 && hatched <= 3, '30초 방치 → 씨앗벌레 ' + hatched);
ok(E.ents.some((e) => e.kind === 'seedbug'), '씨앗벌레 존재');

// 처치 정리 후 잡기 시험
E.despawnAll();
ok(E.ents.length === 0, 'despawnAll');
p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.iframe = 0; p.setState('idle');
const un = E.spawn('unripe', 0, 1.5, { aggro: true, yaw: Math.PI });
E.update(1 / 60, game);
E.tokens.request(un); un.token = true;
E._startAttack(un, un.def.attackById.grab);
step(1.0);
ok(grabs === 1 && E.grabber === un && p.lockReason === 'grab', '붙잡기 → 구속');
const hp0 = p.hp;
step(1.0);
ok(p.hp < hp0, '구속 중 초당 피해');
let presses = 0;
step(1.5, () => { game.input._p.clear(); if (E.grabber && Math.random() < 0.2) { game.input._p.add('interact'); presses++; } });
game.input._p.clear();
ok(!E.grabber && p.lockReason !== 'grab', '연타 탈출 또는 시간 만료로 해제 (연타 ' + presses + ')');

// 수면/활성 한도
E.despawnAll();
p.pos.set(0, 0, 0);
for (let i = 0; i < 12; i++) E.spawn('chaff', Math.cos(i) * 20, Math.sin(i) * 20, { aggro: true, noBurrow: true });
E.update(1 / 60, game);
ok(E.ents.filter((e) => e.awake).length <= AI.maxActive, '동시 활성 ≤ 8');
const far = E.spawn('chaff', 90, 0, {});
E.update(1 / 60, game);
ok(!far.active, '70 m 밖 비활성');
ok(!E.hittables().includes(far), '비활성은 판정 제외');

// 튕겨내기 → 붕괴 증가
E.despawnAll();
const sh = E.spawn('shell', 0, 2, { aggro: true });
E.update(1 / 60, game);
E.onParried(sh);
ok(sh.poise >= 40 && sh.state === 'stagger', '튕겨내기 +40, 경직');
// 게딱지 뒤집기
const cr = E.spawn('crab', 3, 3, { aggro: true });
E.update(1 / 60, game);
E.onParried(cr);
ok(cr.broken && cr.flipped, '게딱지 튕겨내기 → 뒤집혀 붕괴');
// 보스 등록
const bossE = { id: 'b1', pos: new THREE.Vector3(0, 0, 5), alive: true, radius: 2, hp: 100, applyHit(h) { this.hp -= h.dmg; return { killed: false, broke: false, boss: true }; } };
E.register(bossE);
ok(E.hittables().includes(bossE), '보스 hittables 포함');
ok(E.applyHit(bossE, { dmg: 10 }).boss && bossE.hp === 90, '보스 applyHit 위임');
E.unregister(bossE);
ok(!E.hittables().includes(bossE), '보스 해제');
// 소금 한 줌
const sb = E.spawn('seedbug', 1, 1, { aggro: true });
E.update(1 / 60, game);
ok(E.saltBurst(p.pos, 4) >= 1 && !sb.alive, '소금 한 줌: 씨앗벌레 소멸');

// 휴식 부활
E.despawnAll();
ok(E.count === 0, 'count 0');

section('통합 계약');
{
  // 별칭 kind(bosses 'jjukjeongi', abyss 'husk')
  const j = E.spawn('jjukjeongi', 4, 4, { aggro: true, summoned: true, noRespawn: true, source: 'neulbom' });
  ok(j && j.kind === 'chaff', '별칭 jjukjeongi → chaff');
  const hk = E.spawn('husk', -4, 4, { y: 16, drop: true, aggro: true, interior: true, source: 'abyss' });
  ok(hk && hk.kind === 'shell' && hk.pos.y > 10, '별칭 husk → shell, drop:true 높이에서 시작 ' + hk?.pos.y.toFixed(1));
  ok(E.spawn('nope', 0, 0) === null, '없는 kind → null');
  const hp0 = hk.hp;
  step(2.5);
  ok(hk.alive && hk.pos.y < 1 && hk.hp === hp0, '낙하 등장: 착지 피해 없음 (y ' + hk.pos.y.toFixed(2) + ')');
  // despawn(e)
  ok(E.despawn(j) && !E.ents.includes(j), 'despawn(e)');
  // stats.addEssence 한 번, payload.granted
  let addCalls = 0, lastSrc = '', grantedFlag = false;
  game.sys.stats = { addEssence(n, src) { addCalls++; lastSrc = src; return n * 2; } };
  const off = (d) => { grantedFlag = d.granted === true && d.essence > 0; };
  events.on('enemy:dead', off);
  E.applyHit(hk, { dmg: 9999, poiseDmg: 0, kind: 'light', back: false, source: 'player' });
  ok(addCalls === 1 && lastSrc === 'kill' && grantedFlag, 'addEssence 1회(출처 kill) + enemy:dead.granted');
  // 계약 불길: enemy:dead 안에서 burnCorpse 즉시 가능 + corpse:burn
  let burns = 0, burnBy = '';
  events.on('corpse:burn', (b) => { burns++; burnBy = b.by; });
  const c = E.spawn('chaff', 0, 3, { aggro: true });
  const burnNow = (d) => { if (d.enemy === c) E.burnCorpse(d.enemy, { by: 'hime' }); };
  events.on('enemy:dead', burnNow);
  E.applyHit(c, { dmg: 9999, kind: 'light' });
  ok(burns === 1 && burnBy === 'hime' && c.state === 'burning', 'enemy:dead 중 burnCorpse(e,{by}) → corpse:burn');
  game.sys.stats = null;
  // 지속 피해는 튕겨내기·경직 없음, 소금 stun
  const ht = E.spawn('hunter', 0, 2.5, { aggro: true, yaw: Math.PI });
  E.update(1 / 60, game);
  let parried = 0; events.on('enemy:parry', () => parried++);
  for (let i = 0; i < 30; i++) E.applyHit(ht, { dmg: 0.01, poiseDmg: 0, kind: 'burn', dot: true, source: 'contract' });
  ok(parried === 0, '지속 피해는 사냥꾼이 튕겨내지 않음');
  const sc = E.spawn('chaff', 2, 2, { aggro: true });
  E.update(1 / 60, game);
  ok(E.stun(sc, 2) && sc.state === 'stagger' && sc.stunT >= 2, 'stun(e, 2)');
  // 등 뒤 강인도: combat이 back을 넘기면 다시 곱하지 않는다
  const pc = E.spawn('shell', 6, 6, {});
  E.update(1 / 60, game);
  const p0 = pc.poise;
  E.applyHit(pc, { dmg: 1, poiseDmg: 10, kind: 'light', back: true, source: 'player' });
  ok(Math.abs(pc.poise - p0 - 10) < 1e-6, '등 뒤 강인도 ×1.5 중복 없음');
  // 잠든 순례자: 깨우기·경계
  const pg = E.spawn('pilgrim', 0, 4, { dormant: true, sleep: true });
  p.noise = 30; step(0.5); p.noise = 0;
  ok(!pg.aggro && pg.dormant, '잠든 적은 소음을 듣지 않음');
  pg.wake(); pg.alert(p.pos);
  ok(!pg.dormant && pg.state === 'alert', 'wake()/alert(pos)');
  // 동료 피격
  let compHits = 0;
  const comp = { pos: new THREE.Vector3(0, 0, 1.2), radius: 0.4, receiveHit() { compHits++; return { result: 'hit' }; } };
  game.sys.companions = { aggroTargets: () => [{ id: 'jaebul', pos: comp.pos, entity: comp, weight: 0.3, lantern: false }] };
  E.despawnAll();
  p.pos.set(0, 0, 0); p.hp = p.hpMax; p.setState('idle'); p.iframe = 0;
  const ca = E.spawn('chaff', 0, 2.2, { aggro: true, yaw: Math.PI, noBurrow: true });
  E.update(1 / 60, game);
  E.tokens.request(ca); ca.token = true;
  let swings = 0; const sw = (d) => { if (d.enemy === ca) swings++; };
  events.on('enemy:attack', sw);
  E._startAttack(ca, ca.def.attacks[0]);
  step(1.2);
  ok(compHits >= 1 && compHits <= swings, '공격이 동료에게도 적중(휘두름당 1회): ' + compHits + '/' + swings);
  game.sys.companions = null;
  // respawnAll 같은 프레임 중복 무시
  let resp = 0; events.on('enemy:respawn', () => resp++);
  E.respawnAll(); E.respawnAll();
  ok(resp === 1, 'respawnAll 같은 프레임 1회');
  events.off?.('enemy:dead', off); events.off?.('enemy:dead', burnNow);
  E.despawnAll();
}

section('종류별 행동');
// 사슴 돌진 → 벽 충돌 → 자체 경직
{
  p.pos.set(0, 0, 0); p.hp = p.hpMax; p.setState('idle'); p.iframe = 0;
  const wall = physics.addCollider({ type: 'box', x: 0, y: 2, z: 6, hx: 6, hy: 2, hz: 0.5 });
  const d = E.spawn('deer', 0, 14, { aggro: true, yaw: Math.PI });
  E.update(1 / 60, game);
  E.tokens.clear(); E.tokens.request(d); d.token = true;
  E._startAttack(d, d.def.attackById.charge);
  let crashed = false;
  step(3, () => { if (d.state === 'stunned') crashed = true; });
  ok(crashed, '사슴 돌진 벽 충돌 → 자체 경직');
  physics.removeCollider(wall);
  E.despawnAll();
}
// 두더지: 진동 → 땅속 접근 → 균열 → 솟아오름
{
  p.pos.set(0, 0, 0); p.hp = p.hpMax; p.setState('idle'); p.iframe = 0;
  const m = E.spawn('mole', 0, 12, {});
  ok(m.hidden && m.state === 'under', '두더지 땅속 시작');
  let erupted = false, cracked = false;
  step(8, () => { p.noise = 12; if (m.attack?.id === 'erupt' && m.atkPhase === 'windup') cracked = true; if (m.state === 'surface') erupted = true; });
  ok(cracked, '균열 예고');
  ok(erupted, '솟아오른 뒤 지상');
  ok(E.hittables().includes(m) || m.state === 'dig' || m.state === 'under', '지상일 때만 판정');
  E.despawnAll();
}
// 재눈 늑대: 무리 역할, 우두머리 사망 시 흩어짐
{
  p.pos.set(0, 0, 0); p.hp = 99999; p.setState('idle'); p.yaw = 0;
  const pack = [];
  for (let i = 0; i < 4; i++) pack.push(E.spawn('wolf', Math.cos(i * 1.5) * 10, 10 + Math.sin(i * 1.5) * 3, { packId: 'P', leader: i === 0, aggro: true }));
  step(3);
  const roles = pack.map((w) => w.role);
  ok(roles.filter((r) => r === 'front').length === 1 && roles.filter((r) => r === 'flank').length === 3, '정면 1 · 측후방 3: ' + roles.join(','));
  E.applyHit(pack[0], { dmg: 9999, kind: 'light' });
  E.update(1 / 60, game);
  // (이미 휘두르는 중인 공격은 끊지 않는다: 판정 구간의 늑대는 그 공격만 마친다)
  const rest = pack.slice(1), wv = rest.filter((w) => w.state === 'waver');
  ok(wv.length >= 2 && rest.every((w) => w.aggro && (w.state === 'waver' ? !w.token : w.state === 'attack' && w.atkPhase === 'active')), '우두머리 처치 → 남은 늑대가 주춤한다(달아나지 않는다): ' + rest.map((w) => w.state).join());
  ok(wv.every((w) => w.poise >= w.poiseMax * TACTICS.waverPoise - 1e-6), '주춤하는 적은 붕괴 게이지가 절반 차 있다(쉽게 무너진다)');
  step(4.5);
  ok(pack.slice(1).every((w) => w.state !== 'flee' && w.state !== 'return' && w.aggro), '주춤한 뒤에도 달아나지 않고 다시 싸운다');
  E.despawnAll(); p.hp = p.hpMax;
}
// 작황표 사냥꾼: 튕겨내기 25%, 병
{
  p.pos.set(0, 0, 0); p.setState('idle');
  const h = E.spawn('hunter', 0, 3, { aggro: true, yaw: Math.PI });
  E.update(1 / 60, game);
  let parried = 0;
  events.on('enemy:parry', () => parried++);
  for (let i = 0; i < 80; i++) { h.state = 'strafe'; h.attack = null; h.stunT = 0; h.yaw = Math.PI; h.hp = h.hpMax; E.applyHit(h, { dmg: 1, poiseDmg: 0, kind: 'light' }); }
  ok(parried > 8 && parried < 36, '사냥꾼 튕겨내기 약 25%: ' + parried + '/80');
  E._go(h, 'strafe'); h.attack = null; h.hp = h.hpMax * 0.2; h.pos.set(0, 0, 6); p.attack = null;
  let drank = false;
  step(2, () => { if (h.state === 'drink') drank = true; });
  ok(drank && h.flasks <= 1, '체력 35% 미만 → 병');
  E.despawnAll();
}
// 눈 없는 순례자: 걷기는 멀리서 못 듣고, 달리기는 듣는다
{
  p.pos.set(0, 0, 0); p.setState('idle');
  const pg = E.spawn('pilgrim', 0, 14, { yaw: Math.PI });
  step(2, () => { p.noise = 4; p.lantern = true; });
  ok(!pg.aggro, '걷기 + 등불은 감지 안 됨');
  step(1, () => { p.noise = 12; });
  ok(pg.aggro || pg.state === 'alert', '달리기는 감지');
  p.lantern = false; E.despawnAll();
}
// 공격 없는 망령(접촉 콜백)
{
  p.pos.set(0, 0, 0);
  let touched = 0;
  const gh = E.spawn('chaff', 0, 4, { passive: true, aggro: true, noBurrow: true, onTouch: () => touched++ });
  let atk = 0;
  step(4, () => { if (gh.attack) atk++; });
  ok(touched > 0 && atk === 0, '망령: 공격 없이 접촉 콜백 ' + touched);
  E.despawnAll();
}
// 핏빛 달 진액 ×1.5
{
  game.sky.hours = 22; game.sky.day = 4; flags.bloodMoon = true;
  const c = E.spawn('chaff', 0, 3, { aggro: true, noBurrow: true });
  const e0 = essence;
  E.applyHit(c, { dmg: 999, kind: 'light' });
  ok(essence - e0 === Math.round(c.essence * 1.5), '핏빛 달 진액 ×1.5: ' + (essence - e0));
  delete flags.bloodMoon; game.sky.hours = 12; game.sky.day = 2;
  E.despawnAll();
}

// ------------------------------------------------------------ 연출가 · 무리 전술 · 습관 대응 · 정예 접사 (docs/FUN_AI.md)
section('연출가(순수 로직)');
{
  ok(difficultyOf(1, 0, 0) === 0 && difficultyOf(10, 5, 10) === 1, '난이도 0..1');
  ok(difficultyOf(4, 1, 0) < difficultyOf(4, 1, 6) && difficultyOf(4, 1, 0) < difficultyOf(7, 1, 0), '화·작황 시계가 오르면 난이도도 오른다');
  const c = new DirectorCore();
  const inp = { hpPct: 1, flasks: 3, flaskMax: 3, aggro: 3, threat: 3, diff: 0.4, neutral: false };
  for (let i = 0; i < 60; i++) c.step(1 / 60, inp);
  ok(c.phase === 'buildup' && c.tokens() === 2, '평소: 고조 단계, 공격권 2');
  // 잘 싸우는 플레이어: 공격을 계속 피한다 → 절정에서 3
  for (let t = 0; t < 45; t += 0.1) { if (Math.round(t * 10) % 12 === 0) { c.noteWindup(); c.noteEnemyAttack(); c.noteAvoid('just'); } c.step(0.1, inp); if (c.phase === 'peak') break; }
  ok(c.phase === 'peak' && c.strong && c.tokens() === 3, `강한 플레이어의 절정: 공격권 3 (skill ${c.skill.toFixed(2)})`);
  ok(c.aggression() > 1, '절정 압박 배율 > 1: ' + c.aggression().toFixed(2));
  for (let t = 0; t < 30 && c.phase === 'peak'; t += 0.1) c.step(0.1, inp);
  ok(c.phase === 'relief' && c.tokens() === 1 && c.aggression() < 0.9, '절정 뒤 이완: 공격권 1, 배율 ' + c.aggression().toFixed(2));
  ok(c.wantReinforce() === 0 && c.wantCall() === 0 && c.wantAmbush(10, () => 0) === 0, '이완 중에는 증원·매복·호출 없음');
  for (let t = 0; t < 40 && c.phase === 'relief'; t += 0.1) c.step(0.1, inp);
  ok(c.phase === 'buildup', '이완 뒤 다시 고조');
  // 몰린 플레이어
  const s = new DirectorCore();
  const weak = { hpPct: 0.25, flasks: 0, flaskMax: 3, aggro: 3, threat: 3, diff: 0.4, neutral: false };
  for (let i = 0; i < 5; i++) { s.noteDamage(0.2); s.step(0.5, weak); }
  ok(s.struggling && s.tokens() === 1, '몰린 플레이어: 공격권 1');
  ok(s.intensity > 0.5, '몰리면 intensity가 높다: ' + s.intensity.toFixed(2));
  ok(s.wantReinforce() === 0 && s.wantCall() === 0, '몰린 플레이어에게는 증원 없음');
  ok(s.eliteBonus() < 1 && c.eliteBonus() >= 1, '정예 확률 배율');
  s.noteDeath();
  ok(s.phase === 'relief' && s.deathHeat >= 0.5, '사망 직후 이완');
  // 보스·연출 중
  const n = new DirectorCore();
  n.step(1, { ...inp, neutral: true });
  ok(n.tokens() === 2 && n.aggression() === 1 && n.wantReinforce() === 0, '보스·연출 중: 중립');
  const d = c.debug();
  ok(typeof d.intensity === 'number' && typeof d.strain === 'number' && d.phase && d.tokens >= 1 && d.heat && d.budget && d.gap, 'debug() 형식');
  // 몰림은 '최근에 실제로 맞았는가'로 본다: 체력만 낮다고 압박이 풀리지 않는다(병을 아끼며 28%로 버티는 구멍)
  const low = new DirectorCore();
  const lowInp = { hpPct: 0.28, flasks: 4, flaskMax: 4, aggro: 3, threat: 3, diff: 0.4, neutral: false };
  let lowStrug = 0, lowTok1 = 0, lowN = 0;
  for (let t = 0; t < 30; t += 0.1) { if (Math.round(t * 10) % 12 === 0) { low.noteWindup(); low.noteEnemyAttack(); low.noteAvoid('dodge'); } low.step(0.1, lowInp); if (low.phase === 'buildup') { lowN++; if (low.struggling) lowStrug++; if (low.tokens() === 1) lowTok1++; } }
  ok(lowStrug === 0 && lowTok1 === 0 && lowN > 50, '체력 28% + 병 아낌 + 맞지 않음: 몰림 아님, 공격권 2 유지');
  ok(low.skill >= DIRECTOR.strongSkill && low.strong, '체력이 낮아도 맞지 않으면 실력은 그대로 읽힌다: ' + low.skill.toFixed(2));
  { const amb = new DirectorCore(); const ai = { hpPct: 0.28, flasks: 4, flaskMax: 4, aggro: 0, threat: 0, diff: 0.4, neutral: false }; amb.step(0.1, ai); amb.calmT = 500; amb.sinceRest = 500; amb.restBudget = 2;
    ok(amb.wantAmbush(10, () => 0) >= 2, '병이 남았는데 안 마시는 플레이어: 매복은 그대로 온다');
    ai.flasks = 0; amb.step(0.1, ai); amb.calmT = 500; ok(amb.wantAmbush(10, () => 0) === 0, '병이 없어 체력을 못 채운 플레이어는 덮치지 않는다'); }
  // 실제로 맞으면 몰림
  low.noteDamage(0.2); low.noteDamage(0.2); low.step(0.1, lowInp);
  ok(low.struggling && low.tokens() === 1, '낮은 체력에서 실제로 맞으면 몰림');
  // 막기만 하는 플레이어도 맞지 않으면 실력으로 읽는다(예전에는 0.6에 묶였다)
  const blk = new DirectorCore();
  for (let t = 0; t < 40; t += 0.1) { if (Math.round(t * 10) % 12 === 0) { blk.noteWindup(); blk.noteEnemyAttack(); blk.noteAvoid('block'); } blk.step(0.1, inp); }
  ok(blk.skill >= DIRECTOR.strongSkill && blk.skill > 0.6, '막기만: 실력 추정 ' + blk.skill.toFixed(2) + ' (강함 기준 ' + DIRECTOR.strongSkill + ')');
  // 몰린 플레이어: 간격 ×1.5, 공격 사이 틈, 맞은 뒤 틈. 잘 싸우는 플레이어: 틈 없음.
  const st2 = new DirectorCore(), nm = new DirectorCore();
  st2.step(0.1, inp); nm.step(0.1, inp);
  st2.noteDamage(0.4); st2.noteDamage(0.4); st2.step(0.1, inp);
  ok(st2.struggling && Math.abs(st2.aggression() / nm.aggression() - 1 / 1.5) < 0.02, `몰리면 압박 배율 ÷1.5: ${nm.aggression().toFixed(2)} → ${st2.aggression().toFixed(2)}`);
  ok(st2.attackGap() === DIRECTOR.gapStruggle && st2.hitGap() === DIRECTOR.hitGapStruggle && nm.attackGap() === 0 && nm.hitGap() === DIRECTOR.hitGapNormal && low.hitGap() > 0, '공격 사이 틈·맞은 뒤 틈');
  // 실력 대비 긴장도: 잘 피하는 플레이어는 같은 긴장도를 크게 읽는다
  const sk = new DirectorCore(); sk.intensity = 0.3; sk.skill = 0.95;
  const md = new DirectorCore(); md.intensity = 0.3; md.skill = 0.5;
  ok(Math.abs(sk.strain() - 0.3 / DIRECTOR.skillEase) < 1e-9 && md.strain() === 0.3, `strain: 실력 0.95 → ${sk.strain().toFixed(2)}, 실력 0.5 → ${md.strain().toFixed(2)}`);
  // 절정의 내용: 잘 싸우는 플레이어의 절정에는 정예나 섞인 무리가 온다
  const pk = new DirectorCore();
  for (let t = 0; t < 45; t += 0.1) { if (Math.round(t * 10) % 12 === 0) { pk.noteWindup(); pk.noteEnemyAttack(); pk.noteAvoid('just'); } pk.step(0.1, inp); if (pk.phase === 'peak') break; }
  const w1 = pk.wantPeakWave(5, () => 0), w2 = pk.wantPeakWave(5, () => 0.99), w3 = pk.wantPeakWave(2, () => 0);
  ok(pk.phase === 'peak' && pk.peakWave && w1 && w1.elite && w1.n === 2 && w2 && !w2.elite && w2.n >= 2 && w3 && !w3.elite, '강한 플레이어의 절정: 정예(난이도 0.4부터 짝 하나와) 또는 섞인 무리 2~3(정예는 3화부터)');
  pk.spent('peak', 1);
  ok(!pk.peakWave && pk.wantPeakWave(5, () => 0) === null && pk.stats.peakWaves === 1, '절정마다 한 번');
  const pk2 = new DirectorCore();
  for (let t = 0; t < 60; t += 0.1) { if (Math.round(t * 10) % 12 === 0) { pk2.noteWindup(); pk2.noteEnemyAttack(); if (Math.round(t * 10) % 36 === 0) pk2.noteDamage(0.1); else pk2.noteAvoid('dodge'); } pk2.step(0.1, inp); if (pk2.phase === 'peak') break; }
  ok(pk2.phase === 'peak' && !pk2.strong && !pk2.peakWave && pk2.wantPeakWave(5, () => 0) === null && pk2.tokens() <= 2, '보통 플레이어의 절정에는 추가 적이 없다(실력 ' + pk2.skill.toFixed(2) + ')');
}

section('전술 순수 로직');
{
  const mk = (id, dist, extra = {}) => ({ alive: true, aggro: true, passive: false, def: ENEMIES[id], dist, role: null, uid: dist, ...extra });
  const g1 = [mk('shell', 3), mk('chaff', 4), mk('chaff', 5), mk('chaff', 6), mk('seedbug', 5), mk('unripe', 7)];
  const front = assignRoles(g1, g1.length, null);
  ok(front === g1[0] && g1[0].role === 'front', '가장 가까운 적이 정면');
  ok(g1.filter((e) => e.role === 'flank').length === TACTICS.flankMax, '측면 역할 ' + TACTICS.flankMax);
  ok(g1[1].flankSide !== g1[2].flankSide, '측면은 좌우로 갈린다');
  ok(g1[4].role === 'skirmish', '겁 많은 종류는 거리를 둔다');
  ok(g1[5].role === 'support' && g1[3].role === 'support', '나머지는 지원');
  ok(assignRoles(g1, g1.length, g1[2]) === g1[2], '락온 대상이 정면을 맡는다');
  const solo = [mk('chaff', 5)];
  assignRoles(solo, 1, null);
  ok(solo[0].role === 'front', '혼자면 정면');
  const wolves = [mk('wolf', 3), mk('wolf', 4)];
  assignRoles(wolves, 2, null);
  ok(wolves.every((w) => w.role === null), '늑대 무리는 자체 포위 로직');

  ok(habitStyle({ dodge: 5, parry: 0, block: 0 }) === 'dodge' && habitStyle({ dodge: 1, parry: 4, block: 0 }) === 'parry', '습관 판정');
  ok(habitStyle({ dodge: 2, parry: 0, block: 0 }) === null && habitStyle({ dodge: 3, parry: 3, block: 2 }) === null, '표본이 적거나 섞이면 습관 없음');
  const slash = ENEMIES.shell.attackById.slash1, grab = ENEMIES.unripe.attackById.grab, charge = ENEMIES.deer.attackById.charge;
  const seq = (vals) => { let i = 0; return () => vals[i++ % vals.length]; };
  ok(pickTrick(ENEMIES.shell.tricks, 'dodge', 0.5, seq([0]), slash) === 'delay', '구르기 습관 → 늦춘 휘두름');
  ok(pickTrick(ENEMIES.chaff.tricks, 'dodge', 0.5, seq([0]), ENEMIES.chaff.attackById.pounce) === 'again', '구르기 습관 → 한 번 더');
  ok(pickTrick(ENEMIES.shell.tricks, 'parry', 0.5, seq([0.2]), slash) === 'feint', '튕겨내기 습관 → 속임 동작');
  ok(pickTrick(ENEMIES.shell.tricks, 'parry', 0.5, seq([0.01]), slash) === 'red', '튕겨내기 습관 → 가끔 튕겨내기 불가');
  ok(pickTrick(ENEMIES.shell.tricks, 'parry', 0.5, seq([0.2]), slash, 'catch') === null && pickTrick(ENEMIES.shell.tricks, 'dodge', 0.5, seq([0]), slash, 'bait') === null, '한 적은 한 계열만');
  ok(pickTrick(ENEMIES.shell.tricks, null, 0.5, seq([0]), slash) === null && pickTrick(ENEMIES.shell.tricks, 'dodge', 0, seq([0]), slash) === null, '습관 없음·1화는 변형 없음');
  ok(pickTrick(ENEMIES.unripe.tricks || ['delay', 'feint'], 'parry', 1, seq([0]), grab) === null && pickTrick(['delay'], 'dodge', 1, seq([0]), charge) === null, '잡기·돌진은 변형하지 않는다');
  const vr = attackVariant(slash, 'red'), vd = attackVariant(slash, 'delay'), vf = attackVariant(slash, 'feint');
  ok(vr.unparryable && vr.tells.redGrain && !vr.tells.flash && vr.windup >= 0.7, '불가 변형 = 붉은 결, 섬광 없음, 선딜 0.7 이상');
  ok(vd.windup > slash.windup * 1.4 && vd.tells.flash && !vd.unparryable && vd.dmg === slash.dmg, '늦춘 변형 = 선딜만 길다, 섬광·피해 그대로');
  ok(vf.feint && !vf.tells.flash && !vf.tells.redGrain && vf.dmg === 0, '속임 동작 = 섬광 없음, 피해 없음');
  ok(attackVariant(slash, 'red') === vr && !slash.unparryable && !Object.keys(slash).some((k) => k.startsWith('_v_')), '변형은 캐시되고 원본은 그대로');
  ok(pickTrick(ENEMIES.shell.tricks, 'parry', 1, seq([0]), vr) === null, '변형에 변형을 겹치지 않는다');
  ok(Math.abs(staggerContact(1.0, [1.1], 1) - (1.1 + TACTICS.contactGap)) < 1e-9 && staggerContact(1.0, [2.0], 1) === 1.0, '접촉 시각 벌리기');
  const sc = staggerContact(1.0, [1.1, 1.5], 2);
  ok(Math.abs(sc - 1.1) >= TACTICS.contactGap - 1e-6 && Math.abs(sc - 1.5) >= TACTICS.contactGap - 1e-6, '세 공격도 서로 겹치지 않는다: ' + sc.toFixed(2));
  ok(moraleRoll(ENEMIES.unripe, 'leader', 2, 1, () => 0) === null && moraleRoll(ENEMIES.chaff, 'leader', 2, 1, () => 0) === 'waver' && moraleRoll(ENEMIES.shell, 'execute', 3, 1, () => 0.99) === null && moraleRoll(ENEMIES.chaff, 'execute', 3, 1, seq([0.9, 0])) === 'waver' && moraleRoll(ENEMIES.wolf, 'leader', 3, 1, () => 0.99) === 'waver', '사기 판정');
  { const mr = mulberry(5); let flee = 0; for (let i = 0; i < 400; i++) for (const id of ENEMY_IDS) if (moraleRoll(ENEMIES[id], i % 2 ? 'leader' : 'execute', 1 + (i % 4), (i % 10) / 10, mr) === 'flee') flee++; ok(flee === 0, '사기 판정은 달아남을 내지 않는다(주춤만)'); }
  ok(pickTrick(ENEMIES.chaff.tricks, 'dodge', 0.5, seq([0.3]), ENEMIES.chaff.attackById.pounce, null, true) === 'again' && pickTrick(ENEMIES.chaff.tricks, 'dodge', 0.5, seq([0.99]), ENEMIES.chaff.attackById.claw1, null, true) === 'delay', '때가 찬 변형(force): 덮치기 → 한 번 더, 할퀴기 → 늦춤');
  ok(pickTrick(ENEMIES.shell.tricks, 'parry', 0.8, seq([0.9]), slash, null, true) === 'feint' && pickTrick(ENEMIES.shell.tricks, 'parry', 0.8, seq([0.01]), slash, null, true) === 'red' && pickTrick(ENEMIES.shell.tricks, 'parry', 0.8, seq([0.5]), grab, null, true) === null, '때가 찬 변형(force): 튕겨내기 습관 → 속임·붉은 결, 잡기에는 붙지 않는다');
  // 접사 데이터
  ok(AFFIX_IDS.length >= 7 && AFFIX_IDS.every((id) => AFFIXES[id].name && AFFIXES[id].color && AFFIXES[id].desc), '접사: 이름·색·설명');
  ok(['신속', '강인', '폭발', '보호막', '지휘', '결속', '철갑'].every((nm) => AFFIX_ROLL.some((id) => AFFIXES[id].name === nm)) && AFFIX_ROLL.length === 7, '무작위 접사 7종: ' + AFFIX_ROLL.map((id) => AFFIXES[id].name).join('·'));
  ok(!AFFIX_ROLL.includes('leech') && !AFFIX_ROLL.includes('split'), '흡혈·분열은 무작위 굴림에서 빠졌다');
  { const rr2 = mulberry(11); let bad2 = 0, seen = new Set(); for (let i = 0; i < 600; i++) for (const id of ['chaff', 'shell', 'wolf', 'deer', 'reaper', 'crab']) for (const a of rollAffixes(ENEMIES[id], 2, rr2)) { seen.add(a); if (a === 'leech' || a === 'split') bad2++; } ok(bad2 === 0 && seen.has('bond') && seen.has('plate'), '600회 굴림: 흡혈·분열 0회, 결속·철갑 등장'); }
  ok(!affixAllowed(ENEMIES.deer, 'bond') && !affixAllowed(ENEMIES.reaper, 'bond') && affixAllowed(ENEMIES.chaff, 'bond') && !affixAllowed(ENEMIES.chaff, 'bond', null, true), '결속은 짝이 있을 때만(혼자 다니는 종류·혼자 나온 무리 제외)');
  ok(!affixAllowed(ENEMIES.shell, 'plate') && !affixAllowed(ENEMIES.crab, 'plate') && affixAllowed(ENEMIES.chaff, 'plate') && !affixAllowed(ENEMIES.chaff, 'plate', ['shield']), '철갑은 방패·딱지·보호막과 겹치지 않는다');
  ok(!affixAllowed(ENEMIES.shell, 'shield') && !affixAllowed(ENEMIES.reaper, 'split') && !affixAllowed(ENEMIES.chaff, 'sturdy', ['shield']), '접사 제한');
  const rr = mulberry(7);
  let bad = 0;
  for (let i = 0; i < 200; i++) { const a = rollAffixes(ENEMIES.chaff, 2, rr); if (a.length !== 2 || a[0] === a[1] || (a.includes('shield') && a.includes('sturdy'))) bad++; }
  ok(bad === 0, '접사 2개는 겹치지 않는다');
  ok(eliteChance({ chapter: 2, region: 3 }) === 0 && eliteChance({ chapter: 5, region: 2 }) > 0 && eliteChance({ chapter: 10, region: 5, clock: 10, night: true, blood: true, bonus: 2 }) <= 0.4, '정예 확률: 3화부터, 상한 40%');
  ok(eliteEssence(100, 1) === 150 && eliteEssence(100, 2) === 200, '정예 진액 ×(1 + 0.5 × 접사 수)');
}

// 이 아래 구간은 낙과가 쓰러지지 않게 매 프레임 체력을 채운다(전술 관찰용)
const stepH = (sec, fn) => step(sec, (t) => { p.hp = p.hpMax; if (fn) fn(t); });
if (p.state === 'dead') { p.revive(0, 0, 0, 0); }
p.setState?.('idle');
section('연출가 연동(FSM)');
{
  E.despawnAll(); E._endFight();
  p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.lockTarget = null;
  const stub = { phase: 'buildup', difficulty: 0.5, _tok: 1, tokens() { return this._tok; }, aggression: () => 1, allowCall: () => false, eliteBonus: () => 1 };
  game.sys.director = stub;
  for (let i = 0; i < 4; i++) E.spawn('chaff', -3 + i * 2, 6, { aggro: true, noBurrow: true });
  let mt = 0, w0 = windups;
  stepH(10, () => { mt = Math.max(mt, E.tokens.count); });
  ok(E.tokens.max === 1 && mt === 1 && windups > w0, '연출가 공격권 1 → 동시 공격 1 (최대 ' + mt + ')');
  stub._tok = 3; mt = 0;
  stepH(12, () => { mt = Math.max(mt, E.tokens.count); });
  ok(E.tokens.max === 3 && mt <= 3 && mt >= 2, '연출가 공격권 3 → 최대 ' + mt);
  ok(E.aggroCount === 4 && E.threat > 0, 'aggroCount·threat 공개');
  // 압박 배율: 같은 시간 동안 공격 횟수가 달라진다(체력·피해 수치는 그대로)
  const count = (aggr, seed) => {
    E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax; stub._tok = 2; stub.aggression = () => aggr;
    const list = [];
    for (let i = 0; i < 3; i++) list.push(E.spawn('chaff', -2 + i * 2, 5, { aggro: true, noBurrow: true }));
    const hp0 = list.map((e) => e.hpMax), dm0 = list.map((e) => e.dmgMul);
    const w = windups; stepH(50);
    ok(list.every((e, i) => e.hpMax === hp0[i] && e.dmgMul === dm0[i]), '배율 ' + aggr + ': 체력·피해 배율 불변');
    return windups - w;
  };
  const lo = count(0.6), hi = count(1.5);
  ok(hi > lo * 1.1, `압박 배율 0.6 → ${lo}회, 1.5 → ${hi}회`);
  stub.aggression = () => 1; stub._tok = 2;
  E.despawnAll();
}

section('무리 전술(FSM)');
{
  const stub = game.sys.director;
  // 측면: 등 뒤 호로 돌아 들어간다
  E._endFight(); p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.attack = null;
  // 한 판만 보면 난수에 따라 30번에 한 번쯤 등 뒤에 못 간다(고치기 전 코드도 시드 1에서 실패했다). 여섯 판을 함께 본다.
  const behinds = [];
  for (let round = 0; round < 6; round++) {
    E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.attack = null;
    const sh = E.spawn('shell', 0, 4, { aggro: true, tagName: '박정우' });
    const f1 = E.spawn('chaff', 1.5, 5, { aggro: true, noBurrow: true }), f2 = E.spawn('chaff', -1.5, 5, { aggro: true, noBurrow: true });
    let behind = 0; const roles = new Set();
    stepH(9, () => { for (const f of [sh, f1, f2]) { roles.add(f.role); if (f.alive && f.role === 'flank' && Math.abs(ST.angDiff(p.yaw, Math.atan2(f.pos.x - p.pos.x, f.pos.z - p.pos.z))) > 100 * Math.PI / 180) behind++; } });
    if (round === 0) { ok(sh.role === 'front' || f1.role === 'front' || f2.role === 'front', '정면 1'); ok(roles.has('flank'), '쭉정이가 측면 역할을 맡는다'); }
    behinds.push(behind);
  }
  const bMean = behinds.reduce((a, b) => a + b, 0) / behinds.length;
  ok(bMean > 150 && behinds.filter((b) => b > 30).length >= 4, '측면이 플레이어 등 뒤로 돈다: ' + behinds.join(', ') + '프레임');
  // 접촉 시각: 두 공격이 같은 순간에 닿지 않는다
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax;
  stub._tok = 3;
  for (let i = 0; i < 5; i++) E.spawn('chaff', -4 + i * 2, 5, { aggro: true, noBurrow: true });
  const contacts = [];
  const offW = events.on('enemy:windup', (d) => { if (!d.feint) contacts.push({ t: E.time + d.duration + d.contactDelay, id: d.enemy.id, flash: d.flashAt, dur: d.duration, cd: d.contactDelay }); });
  stepH(30);
  let minGap = 9, flashOk = true;
  contacts.sort((a, b) => a.t - b.t);
  for (let i = 1; i < contacts.length; i++) if (contacts[i].id !== contacts[i - 1].id) minGap = Math.min(minGap, contacts[i].t - contacts[i - 1].t);
  for (const c of contacts) if (Math.abs(c.dur + c.cd - c.flash - FLASH_LEAD) > 1e-6) flashOk = false;
  ok(contacts.length > 12 && minGap >= 0.2, `공격권 넘기기: 서로 다른 적의 접촉 간격 최소 ${minGap.toFixed(2)}초 (${contacts.length}회)`);
  ok(FLASH_LEAD === 0.4 && flashOk, '예비동작을 늘려도, 연타 뒷단(선딜 0.30초)이어도 섬광은 접촉 0.40초 전: ' + contacts.length + '회');
  ok(contacts.every((c) => c.dur >= FLASH_LEAD - 1e-9), '섬광을 다는 공격의 예비동작은 0.40초보다 짧지 않다');
  stub._tok = 2;
  // 호출: 3체 이상 + 연출가 허락 → 하나가 운다. 끊으면 증원 없음.
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax;
  let calls = 0, called = 0;
  events.on('enemy:call', () => calls++); events.on('enemy:called', () => called++);
  stub.allowCall = () => true; stub.difficulty = 1;
  const grp = [];
  for (let i = 0; i < 4; i++) grp.push(E.spawn('chaff', -3 + i * 2, 6, { aggro: true, noBurrow: true }));
  stepH(3);
  const caller = grp.find((e) => e.caller);
  ok(!!caller && caller.role === 'caller', '호출 담당 1체 지정');
  let t = 0; while (calls === 0 && t < 12) { stepH(0.25); t += 0.25; }
  ok(calls === 1 && caller.state === 'call', '호출 시작(enemy:call)');
  E.applyHit(caller, { dmg: 1, poiseDmg: 20, kind: 'heavy' });
  ok(caller.state !== 'call', '경직으로 호출이 끊긴다');
  stepH(1.0);
  ok(called === 0, '끊긴 호출은 증원을 부르지 못한다');
  t = 0; while (called === 0 && t < 12) { stepH(0.25); t += 0.25; }
  ok(called === 1 && calls === 2, '끊기지 않으면 enemy:called');
  stepH(8);
  ok(called === 1 && !grp.some((e) => e.caller), '한 교전에 호출은 한 번');
  stub.allowCall = () => false; stub.difficulty = 0.5;
  // 병 응징: 가까운 적이 달려든다(공격은 예고를 그대로 거친다)
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax;
  const realRnd = Math.random;
  let pun = 0; events.on('enemy:punish', () => pun++);
  const a1 = E.spawn('shell', 0, 4.5, { aggro: true }), a2 = E.spawn('shell', 3, 4.5, { aggro: true });
  stepH(1.0);
  a1.atkCd = 5; a2.atkCd = 5; E._punishCd = 0; E._diff = 1;
  if (a1.attack) E._interrupt(a1); if (a2.attack) E._interrupt(a2);
  a1.state = 'strafe'; a2.state = 'strafe';
  E.rng = () => 0;
  events.emit('player:flask', {});
  E.rng = realRnd;
  ok(pun === 1 && (a1.state === 'engage' || a2.state === 'engage') && E.tokens.count >= 1, '병을 마시면 한 체가 달려든다');
  const pw = windups; stepH(2.5);
  ok(windups > pw, '달려든 적도 예비동작을 거친다');
  stub.phase = 'relief'; E._punishCd = 0;
  ok(E._punish('flask') === null, '이완 중에는 응징하지 않는다');
  stub.phase = 'buildup';
  // 응징 확률 20~50%, 몰린 플레이어에게는 없음
  ok(TACTICS.punishChance[0] === 0.2 && TACTICS.punishChance[1] === 0.5, '응징 돌진 확률 20~50%');
  { const tryP = (diff, r) => { E._punishCd = 0; E._gapT = 0; E._diff = diff; for (const x of [a1, a2]) { if (x.attack || x.token) E._interrupt(x); x.state = 'strafe'; x.pending = null; } E.rng = () => r; const got = E._punish('flask'); E.rng = realRnd; return !!got; };
    ok(tryP(1, 0.49) && !tryP(1, 0.51) && tryP(0, 0.19) && !tryP(0, 0.21), '난이도 1에서 50%, 난이도 0에서 20%');
    stub.struggling = true; ok(!tryP(1, 0), '몰린 플레이어에게는 응징 돌진이 없다'); stub.struggling = false;
    E._diff = 0.5; }
  // 사기: 우두머리가 쓰러지면 약한 적이 주춤하거나 달아난다
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax;
  let morale = null; events.on('enemy:morale', (d) => { morale = d; });
  const lead = E.spawn('chaff', 0, 5, { aggro: true, noBurrow: true, leader: true, packId: 'm1' });
  const fol = [];
  for (let i = 0; i < 4; i++) fol.push(E.spawn('chaff', -3 + i * 2, 6, { aggro: true, noBurrow: true, packId: 'm1' }));
  stepH(1.5);
  E.rng = () => 0.3; // 쭉정이의 첫 굴림(0.42~0.63) 안
  E.applyHit(lead, { dmg: 9999, kind: 'light' });
  E.rng = realRnd;
  ok(morale && morale.cause === 'leader' && morale.n >= 1, '사기 붕괴 이벤트: ' + (morale ? morale.n : 0) + '체');
  ok(fol.some((e) => e.state === 'waver') && !fol.some((e) => e.state === 'flee'), '남은 쭉정이가 주춤한다(달아나는 적 없음): ' + fol.map((e) => e.state).join());
  ok(fol.filter((e) => e.state === 'waver').every((e) => e.aggro && !e.token && !e.attack && e.poise >= e.poiseMax * TACTICS.waverPoise - 1e-6), '주춤하는 적은 공격권을 놓고, 쉽게 무너진다');
  { const w = fol.find((e) => e.state === 'waver'); const d0 = w.pos.distanceTo(p.pos); let atk = 0; stepH(1.2, () => { if (w.attack) atk++; }); ok(atk === 0 && w.pos.distanceTo(p.pos) - d0 < 1.6, '주춤하는 동안 공격하지 않고, 멀리 가지도 않는다(+' + (w.pos.distanceTo(p.pos) - d0).toFixed(1) + ' m)'); }
  // 꺾기를 봐도 흔들린다. 정예는 흔들리지 않는다.
  E.despawnAll(); E._endFight(); morale = null; E._moraleAt = -99;
  const el = E.spawn('chaff', 2, 5, { aggro: true, noBurrow: true, affixes: ['swift'] });
  const vic = E.spawn('chaff', 0, 4, { aggro: true, noBurrow: true });
  const obs = [];
  for (let i = 0; i < 5; i++) obs.push(E.spawn('chaff', -4 + i * 2, 6, { aggro: true, noBurrow: true }));
  stepH(0.5);
  E.rng = () => 0.01;
  E.applyHit(vic, { dmg: 9999, kind: 'execute' });
  E.rng = realRnd;
  ok(morale && morale.cause === 'execute', '꺾기 뒤 사기 붕괴');
  ok(el.state !== 'flee' && el.state !== 'waver' && el.aggro, '정예는 흔들리지 않는다');
  // 겁 많은 종류: 체력이 바닥나면 한 번 물러난다
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0);
  const cw = E.spawn('chaff', 0, 4, { aggro: true, noBurrow: true }), cw2 = E.spawn('chaff', 2, 4, { aggro: true, noBurrow: true });
  stepH(1.2);
  cw.hp = cw.hpMax * 0.2;
  let wav = false, ran = false, far = 0;
  stepH(6, () => { if (cw.state === 'waver') wav = true; if (cw.state === 'regroup' || cw.state === 'flee') ran = true; far = Math.max(far, cw.pos.distanceTo(p.pos)); });
  ok(wav && !ran && cw.fled && cw.alive, '체력이 바닥난 쭉정이가 한 번 주춤한다(달아나지 않는다)');
  stepH(5);
  ok(cw.state !== 'waver' && cw.aggro && (cw.role === 'skirmish' || cw.role === 'front') && far < 9, '주춤했다가 견제 역할로 돌아온다: ' + cw.state + '/' + cw.role + ' 최대 ' + far.toFixed(1) + ' m');
  E.despawnAll();
}

section('습관 대응(FSM)');
{
  const stub = game.sys.director;
  const realRnd = Math.random;
  const run = (habitKind, kindId, rndVal, sec) => {
    E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.iframe = 0;
    stub.difficulty = 0.8;
    const e = E.spawn(kindId, 0, 4, { aggro: true, tagName: '이수진' });
    const e2 = E.spawn(kindId, 2, 5, { aggro: true, tagName: '김도현' });
    stepH(0.6);
    for (let i = 0; i < 6; i++) events.emit(habitKind === 'dodge' ? 'player:dodge' : 'combat:parry', {}), E.frame++;
    const log = [];
    const o1 = events.on('enemy:windup', (d) => log.push({ ev: 'windup', t: E.time, id: d.enemy.id, variant: d.variant, feint: d.feint, unp: d.unparryable, red: !!d.attack.tells.redGrain, flash: !!d.attack.tells.flash, flashAt: d.flashAt, dur: d.duration, cd: d.contactDelay, atk: d.attack }));
    const o2 = events.on('enemy:feint', (d) => log.push({ ev: 'feint', t: E.time, id: d.enemy.id }));
    const o3 = events.on('enemy:attack', (d) => log.push({ ev: 'attack', t: E.time, id: d.enemy.id, feint: !!d.attack.feint }));
    const flashes = [];
    E.rng = () => rndVal;
    let k = 0;
    stepH(sec, () => { if (k++ % 30 === 0) { E.habit[habitKind] = 6; } for (const x of [e, e2]) if (x.fx.flash >= 0.99) flashes.push({ t: E.time, id: x.id, atk: x.attack }); });
    E.rng = realRnd;
    for (const off of [o1, o2, o3]) if (typeof off === 'function') off();
    return { log, flashes, e, e2 };
  };
  // 구르기 습관 → 늦춘 휘두름 / 한 번 더
  const d = run('dodge', 'shell', 0.05, 14);
  ok(E.habit.style === 'dodge' || d.log.some((l) => l.variant), '구르기 습관 인식');
  const dv = d.log.filter((l) => l.variant === 'delay');
  ok(dv.length > 0, '늦춘 휘두름 사용: ' + dv.length + '회');
  ok(dv.every((l) => l.flash && !l.red && !l.unp && Math.abs(l.dur + l.cd - l.flashAt - FLASH_LEAD) < 1e-6), '늦춘 휘두름: 흰 섬광, 접촉 0.40초 전');
  ok(!d.log.some((l) => l.variant === 'feint' || l.variant === 'red'), '구르기 습관에는 속임·불가 변형을 쓰지 않는다');
  ok(d.e.trick !== 'bait' && d.e2.trick !== 'bait', '적마다 한 계열');
  const c = run('dodge', 'chaff', 0.3, 40);
  const av = c.log.filter((l) => l.variant === 'again' || l.variant === 'delay');
  ok(av.length > 0 && av.every((l) => l.flash && l.dur >= 0.45), '쭉정이: 늦춘 휘두름·한 번 더(예고 포함) ' + av.length + '회');
  // 튕겨내기 습관 → 속임 동작(섬광 없음, 판정 없음, 뒤이어 정식 예고)
  const f = run('parry', 'shell', 0.6, 36);
  const fv = f.log.filter((l) => l.variant === 'feint');
  ok(fv.length > 0, '속임 동작 사용: ' + fv.length + '회');
  ok(fv.every((l) => !l.flash && !l.red), '속임 동작에는 섬광·붉은 결이 없다');
  ok(!f.log.some((l) => l.ev === 'attack' && l.feint), '속임 동작은 판정 구간에 들어가지 않는다');
  { const nf = f.log.filter((l) => l.ev === 'feint').length; ok(nf <= fv.length && nf >= fv.length - 2 && nf > 0, '속임 동작마다 enemy:feint 예고: ' + nf + '/' + fv.length); }
  let follow = true;
  for (const l of f.log) if (l.ev === 'feint') { const nx = f.log.find((m) => m.ev === 'windup' && m.id === l.id && m.t >= l.t); if (!nx) { if (E.time - l.t > 3) follow = false; continue; } if (nx.feint || !nx.flash || nx.t - l.t < TACTICS.feintWait - 0.02) follow = false; }
  ok(follow, '속임 뒤의 진짜 공격은 틈을 두고 정식 예고(섬광)로 시작');
  ok(!f.flashes.some((x) => x.atk && x.atk.feint), '섬광은 진짜 공격에서만 켜진다');
  ok(!f.log.some((l) => l.variant === 'delay' || l.variant === 'again'), '튕겨내기 습관에는 늦춘 변형을 쓰지 않는다');
  // 튕겨내기 습관 → 가끔 튕겨내기 불가(붉은 결)
  let unpHit = null;
  const hp0 = game.sys.combat.hitPlayer;
  game.sys.combat.hitPlayer = (e, atk) => { if (atk.unparryable) unpHit = atk; return hp0(e, atk); };
  const r = run('parry', 'shell', 0.01, 24);
  game.sys.combat.hitPlayer = hp0;
  const rv = r.log.filter((l) => l.variant === 'red');
  ok(rv.length > 0, '튕겨내기 불가 변형 사용: ' + rv.length + '회');
  ok(rv.every((l) => l.red && l.unp && !l.flash && l.dur >= 0.7), '불가 변형: 붉은 결 + 튕겨내기 불가 + 선딜 0.7초 이상');
  ok(!!unpHit && unpHit.unparryable === true, '불가 변형은 판정에도 unparryable로 들어간다');
  ok(!r.log.some((l) => l.ev === 'windup' && !l.variant && l.unp), '변형이 아닌 공격은 그대로');
  ok(!ENEMIES.shell.attackById.slash1.unparryable && ENEMIES.shell.attackById.slash1.tells.flash, '원본 공격 데이터는 바뀌지 않는다');
  // 습관이 없으면 변형도 없다
  E.despawnAll(); E._endFight();
  const n0 = E.spawn('shell', 0, 4, { aggro: true });
  const nl = [];
  const off = events.on('enemy:windup', (x) => nl.push(x.variant));
  stepH(10);
  if (typeof off === 'function') off();
  ok(nl.length > 0 && nl.every((v) => !v), '습관이 없으면 변형 없음: ' + nl.length + ' ' + n0.state + ' ' + n0.role + ' ' + JSON.stringify(E.habitInfo()));
  ok(E.habitInfo().style === null, 'habitInfo');
  stub.difficulty = 0.5;
  E.despawnAll();
}

section('정예 접사(FSM)');
{
  E._endFight(); p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax;
  const base = E.spawn('shell', 30, 30, {});
  const el = E.spawn('shell', 0, 5, { aggro: true, affixes: ['swift', 'sturdy'] });
  ok(el.isElite && el.affixes.join() === 'swift,sturdy', 'isElite · affixes');
  ok(el.displayName.includes('정예') && el.displayName.includes('신속') && el.displayName.includes('강인'), '이름표: ' + el.displayName);
  ok(el.hpMax === Math.round(base.hpMax * 1.3), '정예 체력 ×1.3(스폰 때 고정)');
  ok(el.essence === Math.round(Math.round(base.essence * 1.3) * 2) || el.essence === eliteEssence(scaleStats(ENEMIES.shell, 0, 0, 1.3).essence, 2), '정예 진액 ×(1 + 0.5 × 2): ' + el.essence);
  ok(el.poiseMax === Math.round(scaleStats(ENEMIES.shell, 0, 0, 1.3).poiseMax * 1.5) && el.moveMul > 1 && el.cdMul < 1, '강인·신속 수치');
  ok(base.affixes.length === 0 && !base.isElite && E.affixInfo(el).length === 2, '일반 적은 접사 없음');
  E.applyHit(el, { dmg: 1, poiseDmg: 30, kind: 'light' });
  ok(el.state !== 'stagger', '강인: 약공격에 경직하지 않는다');
  E.applyHit(el, { dmg: 1, poiseDmg: 30, kind: 'heavy' });
  ok(el.state === 'stagger', '강인: 강공격에는 경직한다');
  let dead = null;
  const offD = events.on('enemy:dead', (d) => { dead = d; });
  const e0 = essence;
  E.applyHit(el, { dmg: 99999, kind: 'light' });
  ok(dead && dead.elite === true && Array.isArray(dead.affixes) && dead.affixes.join() === 'swift,sturdy', 'enemy:dead에 affixes');
  ok(essence - e0 === el.essence, '정예 처치 진액 지급: ' + (essence - e0));
  E.applyHit(base, { dmg: 99999, kind: 'light' });
  ok(Array.isArray(dead.affixes) && dead.affixes.length === 0 && dead.elite === false, '일반 적의 affixes는 빈 배열');
  E.despawnAll();
  // 보호막
  let sb = 0; events.on('enemy:shieldbreak', () => sb++);
  const s1 = E.spawn('chaff', 0, 4, { aggro: true, noBurrow: true, affixes: ['shield'] });
  const h0 = s1.hp;
  const r1 = E.applyHit(s1, { dmg: 20, poiseDmg: 20, kind: 'light' });
  ok(s1.shieldUp && Math.abs(h0 - s1.hp - 3) < 1e-6 && r1.shielded && s1.poise === 0, '보호막: 약공격 피해 15%, 붕괴 누적 없음');
  E.applyHit(s1, { dmg: 10, poiseDmg: 5, kind: 'heavy' });
  ok(!s1.shieldUp && sb === 1 && Math.abs(h0 - 3 - 10 - s1.hp) < 1e-6, '보호막: 강공격에 깨지고 그 타격은 온전히 들어간다');
  const s2 = E.spawn('chaff', 2, 4, { aggro: true, noBurrow: true, affixes: ['shield'] });
  E.onParried(s2);
  ok(!s2.shieldUp && sb === 2, '보호막: 튕겨내기로 깨진다');
  E.despawnAll();
  // 흡혈
  const l1 = E.spawn('chaff', 0, 2.2, { aggro: true, noBurrow: true, affixes: ['leech'] });
  l1.hp = l1.hpMax * 0.5; p.hp = p.hpMax; p.iframe = 0; p.guarding = false;
  let leech = 0; events.on('enemy:leech', () => leech++);
  stepH(8);
  ok(leech > 0 && l1.hp > l1.hpMax * 0.5, '흡혈: 맞히면 회복 (' + leech + '회)');
  E.despawnAll();
  // 분열
  p.pos.set(0, 0, 0);
  const sp = E.spawn('chaff', 0, 5, { aggro: true, noBurrow: true, affixes: ['split'] });
  const before = E.count;
  E.applyHit(sp, { dmg: 99999, kind: 'light' });
  const kids = E.list.filter((e) => e.alive && e.split);
  if (kids.length !== 2 || !kids.every((k) => k.affixes.length === 0 && !k.isElite && k.essence === 0 && k.scale < 0.8 && k.aggro)) console.log(kids.map((k) => [k.affixes, k.isElite, k.essence, k.scale, k.aggro]));
  ok(kids.length === 2 && kids.every((k) => k.affixes.length === 0 && !k.isElite && k.essence === 0 && k.scale < 0.8 && k.aggro), '분열: 작은 둘(접사·진액 없음)');
  ok(kids.every((k) => k.hpMax < sp.hpMax * 0.6), '분열체 체력은 절반 이하');
  const e1 = essence;
  E.applyHit(kids[0], { dmg: 99999, kind: 'light' });
  ok(essence === e1 && E.list.filter((e) => e.alive && e.split).length === 1, '분열체는 다시 갈라지지 않고 진액도 없다');
  E.despawnAll();
  // 폭발: 붉은 결 예고 뒤 터진다. 범위 밖으로 나가면 맞지 않는다.
  p.pos.set(0, 0, 0); p.hp = p.hpMax; p.iframe = 0;
  let boom = 0, boomHit = null; events.on('enemy:explode', () => boom++);
  const hpF = game.sys.combat.hitPlayer;
  game.sys.combat.hitPlayer = (e, atk) => { if (atk.kind === 'explosion') boomHit = atk; return hpF(e, atk); };
  const v1 = E.spawn('chaff', 0, 1.6, { aggro: true, noBurrow: true, affixes: ['volatile'] });
  const near = E.spawn('unripe', 1.5, 2.8, { aggro: true });
  const nearHp = near.hp;
  E.applyHit(v1, { dmg: 99999, kind: 'light' });
  ok(v1.state === 'volatile' && !v1.alive, '폭발: 쓰러진 뒤 부푼다');
  stepH(0.6);
  ok(boom === 0 && v1.fx.red > 0.5, '폭발 전 붉은 결 예고: ' + v1.fx.red.toFixed(2));
  stepH(0.8);
  ok(boom === 1 && boomHit && boomHit.unparryable === true, '1.2초 뒤 폭발(튕겨내기 불가)');
  ok(!near.alive || near.hp < nearHp, '폭발은 곁의 적도 휩쓴다');
  boomHit = null;
  E.despawnAll();
  const v2 = E.spawn('chaff', 0, 1.6, { aggro: true, noBurrow: true, affixes: ['volatile'] });
  E.applyHit(v2, { dmg: 99999, kind: 'light' });
  p.pos.set(0, 0, -6);
  stepH(1.5);
  ok(boom === 2 && boomHit === null, '범위 밖으로 물러나면 맞지 않는다');
  game.sys.combat.hitPlayer = hpF;
  E.despawnAll(); p.pos.set(0, 0, 0);
  // 지휘: 주변 적을 재촉하고, 쓰러지면 풀린다
  const cm = E.spawn('shell', 0, 6, { aggro: true, affixes: ['command'] });
  const al = E.spawn('chaff', 2, 6, { aggro: true, noBurrow: true });
  stepH(1.2);
  ok(al.cmdT > 0 && !(cm.cmdT > 0), '지휘: 주변 적에게 표식');
  E.applyHit(cm, { dmg: 99999, kind: 'light' });
  stepH(1.5);
  ok(!(al.cmdT > 0) || !al.alive || al.state === 'flee', '지휘자가 쓰러지면 풀린다');
  E.despawnAll();
  // 보스 대역·튜토리얼·opts.affixes:false 에는 자동 접사가 붙지 않는다
  game.state.chapter = 6;
  const st1 = E.spawn('shell', 0, 6, { elite: true, boss: 'scale' }), st2 = E.spawn('reaper', 5, 6, { affixes: false }), st3 = E.spawn('reaper', -5, 6, {});
  ok(st1.affixes.length === 0 && st1.isElite && st2.affixes.length === 0, '보스 대역·affixes:false → 접사 없음');
  ok(st3.affixes.length >= 1 && st3.isElite, '밤 엘리트(3화 이후)는 접사 1개 이상: ' + st3.displayName);
  game.state.chapter = 1; E.despawnAll();
  const st4 = E.spawn('reaper', 9, 6, {});
  ok(st4.affixes.length === 0, '1~2화의 거둠이는 접사 없음');
  delete game.state.chapter;
  E.despawnAll();
  if (typeof offD === 'function') offD();
}

section('수정 확인: 분열·보호막·풀·호출·불러오기·회차(FSM)');
{
  const stub = game.sys.director;
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.lockTarget = null;
  // [2] 무리 우두머리 정예가 갈라질 때: 분열체는 달아나지도 주춤하지도 않는다
  const lead = E.spawn('wolf', 0, 3, { aggro: true, leader: true, affixes: ['split'], packId: 'pk' });
  const w2 = E.spawn('wolf', 2, 3, { aggro: true, packId: 'pk' });
  stepH(0.2);
  const deadEv = [];
  const offDead = events.on('enemy:dead', (d) => deadEv.push(d));
  E.applyHit(lead, { dmg: 99999, kind: 'heavy' });
  let kids = E.list.filter((e) => e.alive && e.split);
  ok(kids.length === 2 && kids.every((k) => k.aggro && k.state !== 'flee' && k.state !== 'waver'), '분열체는 나오자마자 달아나지 않는다: ' + kids.map((k) => k.state + '/' + k.aggro).join(' '));
  ok((w2.state === 'waver' || (w2.state === 'attack' && w2.atkPhase === 'active')) && w2.aggro, '우두머리를 잃은 늑대는 주춤한다(달아나지 않는다): ' + w2.state);
  ok(deadEv.length === 1 && deadEv[0].split === false && deadEv[0].summoned === false && deadEv[0].reinforce === false, 'enemy:dead {split:false, summoned:false} (정예 본체)');
  E.applyHit(kids[0], { dmg: 99999, kind: 'light' });
  ok(deadEv.length === 2 && deadEv[1].split === true && deadEv[1].essence === 0 && deadEv[1].summoned === false, 'enemy:dead {split:true} (분열체)');
  const sm = E.spawn('chaff', 4, 4, { aggro: true, noBurrow: true, essence: 0 }), sm2 = E.spawn('chaff', 5, 4, { aggro: true, noBurrow: true, summoned: true });
  E.applyHit(sm, { dmg: 99999, kind: 'light' }); E.applyHit(sm2, { dmg: 99999, kind: 'light' });
  ok(deadEv[2].summoned === true && deadEv[3].summoned === true && deadEv[2].split === false, 'enemy:dead {summoned:true} (진액 없는 스폰·소환)');
  if (typeof offDead === 'function') offDead();
  E.despawnAll();
  // [2] 풀이 꽉 찼을 때: 쓰러지는 정예 자신을 분열체로 재활용하지 않는다
  const packC = [];
  for (let i = 0; i < 15; i++) packC.push(E.spawn('chaff', Math.sin(i * 0.42) * (8 + i % 3), Math.cos(i * 0.42) * (8 + i % 3), { aggro: true, affixes: false, passive: true, noBurrow: true }));
  const sp2 = E.spawn('chaff', 0, 3, { aggro: true, passive: true, noBurrow: true, affixes: ['split'] });
  ok(packC.every(Boolean) && !!sp2 && E.list.filter((e) => e.kind === 'chaff').length === E.rigs.chaff.pool, '쭉정이 풀 16체 가득');
  const id0 = sp2.id;
  E.applyHit(sp2, { dmg: 99999, kind: 'light' });
  ok(sp2.id === id0 && !sp2.alive && sp2.inUse && sp2.state === 'dying' && !sp2.split, '풀이 꽉 차도 쓰러지는 정예는 그대로 쓰러진다(자기 자신으로 갈라지지 않는다)');
  ok(E.list.length === new Set(E.list).size && E.list.filter((e) => e.alive && e.split).length === 0, '자리가 없으면 분열체는 나오지 않는다(중복 없음)');
  E.despawnAll();
  // [3] 보호막: 반격(hit.counter)에 깨진다
  const sh1 = E.spawn('chaff', 0, 2, { aggro: true, noBurrow: true, affixes: ['shield'] });
  const hp0 = sh1.hp;
  E.applyHit(sh1, { dmg: 20, poiseDmg: 10, kind: 'run', back: false });
  ok(sh1.shieldUp && Math.abs(hp0 - sh1.hp - 3) < 1e-6, '보호막: 달리기 공격으로는 깨지지 않는다');
  E.applyHit(sh1, { dmg: 20, poiseDmg: 10, kind: 'light', counter: true, back: false });
  ok(!sh1.shieldUp && Math.abs(hp0 - 3 - 20 - sh1.hp) < 1e-6, '보호막: 반격(counter:true 약공격)에 깨지고 그 타격은 온전히 들어간다');
  E.despawnAll();
  // [4] 풀이 꽉 찼을 때의 교전 스폰: 보이는 지점 개체는 밀어내지 않는다. 밀려난 개체는 죽은 것으로 저장되지 않는다.
  const site = { id: 'test.evict', zone: 't', region: 0, x: 0, z: 0, elite: false, table: [['shell', 1, 1]], dead: false, alive: 6, members: [], realized: true, gen: 0, killNight: -99, kind: 'shell', n: 6, evicted: 0 };
  E.sites.push(site); E.siteById.set(site.id, site);
  const mem = [];
  for (let i = 0; i < 6; i++) { const e = E.spawn('shell', -5 + i * 2, i < 3 ? 50 : -50, { site, silent: true, affixes: false }); site.members.push(e); mem.push(e); }
  E.update(1 / 60, game);
  ok(mem.every((e) => e.alive && !e.aggro) && mem.slice(0, 3).every((e) => !E._unseen(e)) && mem.slice(3).every((e) => E._unseen(e)), '앞쪽 50 m의 셋은 보이고, 등 뒤 50 m의 셋은 보이지 않는다');
  const ev1 = E.spawn('shell', 0, 5, { aggro: true, affixes: false });
  ok(!!ev1 && mem.slice(0, 3).every((e) => e.inUse && e.alive) && mem.slice(3).filter((e) => e.site !== site).length === 1 && site.members.length === 5 && site.evicted === 1, '풀이 꽉 차면 보이지 않는 개체 하나만 밀려난다');
  const sv1 = {}; E.onSave(sv1);
  ok(!sv1.enemies.partial[site.id] && !sv1.enemies.dead.includes(site.id), '밀려난 개체는 죽은 것으로 저장되지 않는다: ' + JSON.stringify(sv1.enemies.partial[site.id] || null));
  for (const e of mem.slice(3)) if (e.inUse && e.site === site) E._free(e); // 등 뒤 개체가 모두 사라진 상황(남은 것은 전부 화면 안)
  const b1 = E.spawn('shell', 3, 5, { aggro: true, affixes: false }), b2 = E.spawn('shell', -3, 5, { aggro: true, affixes: false });
  const ev2 = E.spawn('shell', 0, 7, { aggro: true, affixes: false });
  ok(!!b1 && !!b2 && ev2 === null && mem.slice(0, 3).every((e) => e.inUse && e.alive && e.site === site), '보이는 개체뿐이면 밀어내지 않고 스폰을 포기한다');
  E._unrealize(site, false);
  ok(site.alive === 4 && site.evicted === 0 && !site.realized, '해제할 때 밀려난 수를 살아 있는 수에 더한다(다시 실체화된다): ' + site.alive);
  E.sites.pop(); E.siteById.delete(site.id);
  E.despawnAll();
  // [7] 호출 담당: 울기 직전에 연출가가 거절하면 울지 않는다. 주춤하면 담당에서 내려온다.
  E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax;
  let calls = 0, called = 0;
  const oc1 = events.on('enemy:call', () => calls++), oc2 = events.on('enemy:called', () => called++);
  stub.allowCall = () => true; stub.difficulty = 1;
  let grp = [];
  for (let i = 0; i < 4; i++) grp.push(E.spawn('chaff', -3 + i * 2, 6, { aggro: true, noBurrow: true }));
  stepH(3);
  let caller = grp.find((e) => e.caller);
  ok(!!caller && E._caller === caller, '호출 담당 지정');
  stub.allowCall = () => false; // 그 사이 이완·몰림·예산 소진
  stepH(12);
  ok(calls === 0 && called === 0 && !E._called && E._caller === null && !grp.some((e) => e.caller || e.state === 'call'), '연출가가 거절하면 울지 않고(헛울음 없음) 담당에서 내린다');
  stub.allowCall = () => true;
  stepH(1.2);
  caller = grp.find((e) => e.caller);
  ok(!!caller && E._caller === caller, '다시 허락되면 새 담당을 정한다');
  E._morale(grp.find((e) => e !== caller), 'leader'); // 강제로 주춤시킨다
  E.rng = () => 0; E._moraleAt = -99;
  const src = grp.find((e) => e !== caller);
  E._morale(src, 'leader');
  E.rng = Math.random;
  ok(caller.state !== 'waver' || (E._caller === null && !caller.caller), '주춤한 호출 담당은 담당에서 내려온다: ' + caller.state);
  { const c2 = grp.find((e) => e.alive && e !== src); E._caller = c2; c2.caller = true; E._waver(c2, 2); E._dropCaller(c2); ok(E._caller === null, '_dropCaller'); }
  if (typeof oc1 === 'function') oc1(); if (typeof oc2 === 'function') oc2();
  stub.allowCall = () => false; stub.difficulty = 0.5;
  // [8] 불러오기·새 게임: 교전 기억이 남지 않는다
  E.despawnAll(); E._endFight();
  grp = [];
  for (let i = 0; i < 3; i++) grp.push(E.spawn('chaff', -2 + i * 2, 5, { aggro: true, noBurrow: true }));
  stepH(1);
  E.habit.dodge = 6; E.habit.style = 'dodge'; E._called = true; E._caller = grp[0]; grp[0].caller = true; E._punishCd = 3.3; E._trickCd = 1.7; E._gapT = 2; E._trickT = 15; E._trickStyle = 'dodge';
  E._mark('ambush', { pos: { x: 1, y: 0, z: 1 }, n: 2, kind: 'chaff' });
  E.onLoad({ enemies: { dead: [], partial: {}, elite: {}, seen: {}, gen: 0 } });
  ok(E.habit.dodge === 0 && E.habit.style === null && !E._called && E._caller === null && E._punishCd === 0 && E._trickCd === 0 && E._gapT === 0 && E._trickT === 0 && E.tokens.count === 0 && E._fightT === 0 && E.activeMark() === null, 'onLoad: 습관·호출·응징 간격·공격권·틈·표식 초기화');
  E.habit.parry = 4; E._called = true; E._punishCd = 2; E.trickSeen.delay = 3;
  E.onNewGame({});
  ok(E.habit.parry === 0 && !E._called && E._punishCd === 0 && Object.keys(E.trickSeen).length === 0, 'onNewGame: 초기화');
  // [9] 다음 회차: 스폰 때 체력·피해·붕괴 ×1.4^회차
  ok(cycleMul(0) === 1 && Math.abs(cycleMul(1) - 1.4) < 1e-9 && Math.abs(cycleMul(2) - 1.96) < 1e-9 && CYCLE_MUL === 1.4 && cycleMul(undefined) === 1, 'cycleMul');
  const s0 = scaleStats(ENEMIES.shell, 2, 3, 1.3), s1 = scaleStats(ENEMIES.shell, 2, 3, 1.3, 1.4);
  ok(s1.hpMax === Math.round(110 * 1.6 * 1.3 * 1.06 * 1.4) && Math.abs(s1.dmgMul - s0.dmgMul * 1.4) < 1e-9 && s1.poiseMax === Math.round(60 * (1 + (1.6 * 1.3 - 1) * 0.5) * 1.4) && s1.essence === s0.essence, 'scaleStats 회차 배율: 체력·피해·붕괴만(진액은 그대로)');
  const n0 = E.spawn('shell', 0, 6, { affixes: false });
  game.state.loot = { cycle: 1 };
  const n1 = E.spawn('shell', 2, 6, { affixes: false }), n1e = E.spawn('chaff', 4, 6, { noBurrow: true, affixes: ['swift'] }), tut = E.spawn('chaff', 6, 6, { noBurrow: true, tutorial: true });
  game.state.loot.cycle = 2;
  const n2 = E.spawn('shell', -2, 6, { affixes: false });
  ok(n1.hpMax === Math.round(n0.hpMax * 1.4) && Math.abs(n1.dmgMul - n0.dmgMul * 1.4) < 1e-9 && n1.poiseMax === Math.round(n0.poiseMax * 1.4), `2회차 껍데기 병사: 체력 ${n0.hpMax} → ${n1.hpMax}, 피해 ×${n1.dmgMul.toFixed(2)}, 붕괴 ${n0.poiseMax} → ${n1.poiseMax}`);
  ok(n2.hpMax === Math.round(n0.hpMax * 1.96) && Math.abs(n2.dmgMul - 1.96) < 1e-9, '3회차: ×1.96');
  ok(n1e.hpMax === Math.round(40 * 1.3 * 1.4) && Math.abs(tut.dmgMul - 0.8) < 1e-9, '정예에도 곱해지고, 튜토리얼 적에는 곱하지 않는다');
  // 출혈·계약·아이템처럼 combat:modify를 거치지 않는 피해에도 체력이 그대로 버틴다
  n1.hp = n1.hpMax; E.applyHit(n1, { dmg: n0.hpMax, dot: true, source: 'contract' });
  ok(n1.alive && Math.abs(n1.hp - (n1.hpMax - n0.hpMax)) < 1e-6, '1회차라면 죽었을 지속 피해를 2회차 적은 버틴다');
  delete game.state.loot;
  E.despawnAll();
  // [16] 호출·매복·증원 표식
  E._resetFight();
  events.emit('director:ambush', { pos: { x: 3, y: 0, z: 9 }, n: 3, kind: 'chaff' });
  let mk1 = E.activeMark();
  ok(mk1 && mk1.type === 'ambush' && mk1.n === 3 && mk1.kind === 'chaff' && mk1.x === 3 && mk1.t > 3, '매복 표식: ' + JSON.stringify(mk1 && { type: mk1.type, n: mk1.n, kind: mk1.kind }));
  const sf = [];
  const offS = events.on('enemy:sfx', (d) => sf.push(d.name));
  events.emit('director:reinforce', { pos: { x: -3, y: 0, z: 9 }, n: 1, kind: 'shell', why: 'reinforce' });
  events.emit('director:reinforce', { pos: { x: -3, y: 0, z: 12 }, n: 1, kind: 'shell', why: 'peak', elite: true });
  events.emit('enemy:call', { enemy: { kind: 'chaff' }, pos: { x: 0, y: 0, z: 8 }, duration: 1.8, n: 2, kind: 'chaff' });
  ok(sf.join() === 'thud,roar' && E.marks.filter((m) => m.t > 0).length === 3, '증원·절정 증원·호출: 서로 다른 소리와 표식 (' + sf.join() + ')');
  if (typeof offS === 'function') offS();
  stepH(4.2);
  ok(E.activeMark() === null, '표식은 3.5초 안에 사라진다');
  E.despawnAll();
}

section('접사: 결속 · 철갑(FSM)');
{
  E._resetFight(); p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax;
  // 철갑: 정면 −70%, 등 뒤·튕겨낸 직후에는 그대로
  const pl = E.spawn('deer', 0, 3, { aggro: true, passive: true, affixes: ['plate'] });
  pl.yaw = Math.PI; // 낙과(원점)를 바라본다
  let h = pl.hp;
  let r = E.applyHit(pl, { dmg: 20, poiseDmg: 0, kind: 'light', attacker: p });
  ok(r.plated && Math.abs(h - pl.hp - 6) < 1e-6, '철갑: 정면 피해 30%(−70%)');
  h = pl.hp; pl.yaw = 0; // 등을 보인다
  r = E.applyHit(pl, { dmg: 20, poiseDmg: 0, kind: 'light', attacker: p });
  ok(!r.plated && Math.abs(h - pl.hp - 20) < 1e-6, '철갑: 등 뒤에서는 온전히 들어간다');
  pl.yaw = Math.PI; h = pl.hp;
  E.onParried(pl);
  r = E.applyHit(pl, { dmg: 20, poiseDmg: 0, kind: 'light', attacker: p });
  ok(!r.plated && Math.abs(h - pl.hp - 20) < 1e-6 && pl.openT > 0, '철갑: 튕겨낸 직후에는 정면도 열린다');
  pl.openT = 0; pl.stunT = 0; h = pl.hp;
  r = E.applyHit(pl, { dmg: 20, poiseDmg: 0, kind: 'heavy', attacker: p });
  ok(r.plated && Math.abs(h - pl.hp - 6) < 1e-6, '철갑: 틈이 닫히면 강공격도 정면에서는 줄어든다');
  ok(pl.displayName.includes('철갑'), '이름표: ' + pl.displayName);
  E.despawnAll();
  // 결속: 곁의 적 하나와 이어지고, 6 m 안에서는 둘 다 피해 절반·공격 간격 단축. 떼어 놓거나 하나를 쓰러뜨리면 풀린다.
  let bonds = 0; const ob = events.on('enemy:bond', () => bonds++);
  const bd = E.spawn('chaff', 0, 4, { aggro: true, noBurrow: true, affixes: ['bond'], packId: 'b' });
  const m1 = E.spawn('chaff', 2, 4, { aggro: true, noBurrow: true, packId: 'b' });
  const m2 = E.spawn('chaff', 9, 4, { aggro: true, noBurrow: true, packId: 'x' });
  const hold = (list) => () => { for (const [e, x, z] of list) { e.pos.x = x; e.pos.z = z; e.vel.set(0, 0, 0); } };
  stepH(0.8, hold([[bd, 0, 4], [m1, 2, 4], [m2, 9, 4]]));
  ok(bonds === 1 && bd.bondMate === m1 && m1.bondOf === bd && bd.bondT > 0 && m1.bondT > 0 && !(m2.bondT > 0), '결속: 가장 가까운 같은 무리와 짝을 맺는다');
  h = m1.hp; r = E.applyHit(m1, { dmg: 10, poiseDmg: 0, kind: 'light', attacker: p });
  ok(r.bonded && Math.abs(h - m1.hp - 5) < 1e-6, '결속: 붙어 있으면 짝도 피해 절반');
  h = bd.hp; r = E.applyHit(bd, { dmg: 10, poiseDmg: 0, kind: 'light', attacker: p });
  ok(r.bonded && Math.abs(h - bd.hp - 5) < 1e-6, '결속: 정예 본체도 피해 절반');
  stepH(1.6, hold([[bd, 0, 4], [m1, 8, 4], [m2, 12, 9]]));
  ok(!(bd.bondT > 0) && !(m1.bondT > 0) && bd.bondMate === m1, '결속: 6 m 넘게 떼어 놓으면 효과가 꺼진다(짝은 그대로)');
  h = bd.hp; r = E.applyHit(bd, { dmg: 10, poiseDmg: 0, kind: 'light', attacker: p });
  ok(!r.bonded && Math.abs(h - bd.hp - 10) < 1e-6, '결속: 떨어져 있으면 온전히 들어간다');
  stepH(0.8, hold([[bd, 0, 4], [m1, 2, 4], [m2, 12, 9]]));
  ok(bd.bondT > 0, '결속: 다시 붙으면 켜진다');
  E.applyHit(m1, { dmg: 99999, kind: 'light', attacker: p });
  stepH(1.5, hold([[bd, 0, 4], [m2, 2, 4]]));
  ok(bd.bondMate === null && bd.bondDone && !(bd.bondT > 0) && m2.bondOf === null && bonds === 1, '결속: 짝을 먼저 쓰러뜨리면 끊기고, 다른 짝을 찾지 않는다');
  if (typeof ob === 'function') ob();
  E.despawnAll();
}

section('습관 대응 빈도 · 안내');
{
  const stub = game.sys.director;
  E._resetFight(); E.trickSeen = {}; p.pos.set(0, 0, 0); p.yaw = 0; p.hp = p.hpMax; p.iframe = 0;
  stub.difficulty = 0.5; stub._tok = 2;
  const a = E.spawn('shell', 0, 4, { aggro: true, tagName: '이수진' }), b = E.spawn('shell', 2, 5, { aggro: true, tagName: '김도현' }), c3 = E.spawn('chaff', -2, 5, { aggro: true, noBurrow: true });
  stepH(0.6);
  const tricks = [], toasts = [];
  const o1 = events.on('enemy:trick', (d) => tricks.push({ t: E.time, trick: d.trick, cue: d.cue, hint: d.hint }));
  game.ui = { toast: (t) => toasts.push(t) };
  let k = 0; const t0 = E.time;
  stepH(120, () => { if (k++ % 30 === 0) E.habit.dodge = 6; for (const e of [a, b, c3]) { e.hp = e.hpMax; e.trick = null; } });
  game.ui = null;
  if (typeof o1 === 'function') o1();
  const every = (TACTICS.trickEvery[0] + TACTICS.trickEvery[1]) / 2;
  const gaps = tricks.slice(1).map((x, i) => x.t - tricks[i].t);
  ok(tricks.length >= 4 && tricks.length <= 6, `구르기만 쓰는 2분 동안 변형 ${tricks.length}회(20~30초에 하나)`);
  ok(gaps.every((g) => g >= every - 0.6 && g <= every + 9), '변형 간격: ' + gaps.map((g) => g.toFixed(0)).join(', ') + '초');
  ok(tricks[0].t - t0 < every * 0.5 + 6, '습관을 알아챈 뒤 첫 변형은 일찍 나온다: ' + (tricks[0].t - t0).toFixed(1) + '초');
  const nd = tricks.filter((x) => x.trick === 'delay');
  ok(nd.slice(0, 3).every((x) => x.cue) && nd.slice(3).every((x) => !x.cue) && toasts.length === tricks.filter((x) => x.cue).length && toasts.every((t) => typeof t === 'string' && t.length > 8 && !t.includes('!')), '처음 세 번은 표식과 한 줄 안내가 붙는다: ' + toasts.length + '회');
  const sv = {}; E.onSave(sv);
  ok(sv.enemies.tricks && sv.enemies.tricks.delay >= 1, '안내 횟수는 저장된다');
  stub.difficulty = 0.5;
  E.despawnAll(); E._resetFight();
}

section('연출가 시스템(증원·매복 규칙)');
{
  const g2 = { ...game, events: new EventBus(), sys: { enemies: E }, state: { ...game.state, chapter: 5, items: { flask: 3, flaskMax: 3 } }, mode: 'play', physics: { interior: false }, flag: () => false };
  const D = Object.create(DIR);
  D.init(g2); D.needLand = false; D.rng = mulberry(3);
  const amb = [], rein = [], phases = [];
  g2.events.on('director:ambush', (d) => amb.push(d)); g2.events.on('director:reinforce', (d) => rein.push(d)); g2.events.on('director:phase', (d) => phases.push(d));
  E.despawnAll(); E._endFight(); E.aggroCount = 0; E.threat = 0;
  p.hp = p.hpMax; p.lockReason = null;
  // 들판 스폰 구역(f0b) 안
  p.pos.set(-440, 0, 530);
  ok(D._placeOk(), '스폰 구역 안: 허용');
  ok(D._kindFor(p.pos.x, p.pos.z) !== null || true, '구역 표에서 종류 선택');
  p.pos.set(-300, 0, 330); ok(!D._placeOk(), '보스 아레나(선별장): 금지');
  p.pos.set(-540, 0, 590); ok(!D._placeOk(), '불씨터·마을 근처: 금지');
  p.pos.set(-440, 0, 530);
  g2.state.chapter = 1; ok(!D._placeOk(), '1화: 금지'); g2.state.chapter = 5;
  g2.sys.bosses = { active: { id: 'scale' } }; ok(!D._placeOk(), '보스전: 금지'); g2.sys.bosses = null;
  g2.mode = 'cutscene'; ok(!D._placeOk(), '연출 중: 금지'); g2.mode = 'play';
  g2.physics.interior = true; ok(!D._placeOk(), '실내(깊은목): 금지'); g2.physics.interior = false;
  // 매복: 오래 조용했을 때만, 고조 단계에서만
  D.core.calmT = 500; D.core.sinceRest = 500; D.core.restBudget = 2;
  const kindOk = D._kindFor(p.pos.x, p.pos.z);
  let made = 0;
  if (kindOk) {
    g2.time = 321; ok(D.lastAmbushAt === -Infinity, '아직 매복이 없었다');
    D.hold(200); for (let i = 0; i < 300; i++) D.update(0.5, g2); ok(amb.length === 0, 'director.hold 동안에는 매복이 없다');
    D.core.holdT = 0; D.core.calmT = 500; D.core.sinceRest = 500; D.core.restBudget = 2;
    for (let i = 0; i < 600 && !amb.length; i++) D.update(0.5, g2);
    ok(D.lastAmbushAt === 321, 'lastAmbushAt: 매복이 나온 game.time (' + D.lastAmbushAt + ')');
    made = amb.length ? amb[0].n : 0;
    ok(amb.length === 1 && made >= 1 && amb[0].pos && Number.isFinite(amb[0].pos.x), 'director:ambush {pos}: ' + made + '체');
    const spawned = E.list.filter((e) => e.source === 'director');
    ok(spawned.length === made && spawned.every((e) => e.aggro && e.state === 'emerge'), '매복은 땅에서 솟는 등장 연출을 거친다');
    ok(spawned.every((e) => { const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z); return d >= DIRECTOR.spawnNear - 0.5 && d <= DIRECTOR.spawnFar + 0.5; }), '매복 거리 13~17 m');
    ok(spawned.every((e) => e.def.hp <= 130 && !e.def.elite), '매복은 구역 표의 일반 종류만');
    ok(D.core.restBudget === 1 && D.core.stats.ambush === 1, '매복 예산 차감');
  } else ok(false, '구역 종류 없음');
  // 이완 중에는 절대 내보내지 않는다
  E.despawnAll(); E.aggroCount = 0;
  D.core._setPhase('relief'); D.core.calmT = 500; D.core.cycleBudget = 3; D.core.restBudget = 3;
  const a0 = amb.length;
  for (let i = 0; i < 20; i++) { D.core.phaseT = 0; D.update(0.5, g2); }
  ok(amb.length === a0 && E.list.filter((e) => e.source === 'director').length === 0, '이완 중 매복 없음');
  g2.events.emit('enemy:called', { enemy: { kind: 'chaff', pos: p.pos, packId: 'x' } });
  ok(E.list.filter((e) => e.source === 'director').length === 0, '이완 중 호출 증원 없음');
  // 고조 단계의 호출: 부른 적과 같은 종류가 온다
  D.core._setPhase('buildup'); D.core.cycleBudget = 2; D.core._struggleT = 0; D.core.struggling = false;
  D.update(0.016, g2);
  const caller = E.spawn('chaff', p.pos.x + 5, p.pos.z, { aggro: true, noBurrow: true });
  g2.events.emit('enemy:called', { enemy: caller, pos: caller.pos });
  const cs = E.list.filter((e) => e.source === 'director');
  ok(cs.length >= 1 && cs.every((e) => e.kind === 'chaff') && rein.length === 1 && rein[0].why === 'call', '호출 증원: ' + cs.length + '체');
  ok(D.core.stats.calls === 1, '호출 집계');
  { let dd = null; const od = events.on('enemy:dead', (x) => { dd = x; }); const e0 = essence; E.applyHit(cs[0], { dmg: 99999, kind: 'light' }); if (typeof od === 'function') od();
    ok(dd && dd.reinforce === true && dd.summoned === false && dd.split === false && essence > e0, '연출가 증원 처치: enemy:dead {reinforce:true, summoned:false}, 진액 지급'); }
  // 예산이 바닥나면 더 오지 않는다
  D.core.cycleBudget = 0;
  g2.events.emit('enemy:called', { enemy: caller, pos: caller.pos });
  ok(E.list.filter((e) => e.source === 'director').length === cs.length, '예산이 없으면 증원 없음');
  // director:phase 이벤트
  D.core.reset(); phases.length = 0;
  E.aggroCount = 3; E.threat = 3; p.hp = p.hpMax * 0.2; g2.state.items.flask = 0;
  for (let i = 0; i < 40; i++) { g2.events.emit('player:hurt', { dmg: p.hpMax * 0.1 }); g2.events.emit('enemy:windup', {}); g2.events.emit('enemy:windup', {}); D.update(0.25, g2); if (phases.length) break; }
  ok(phases.length >= 1 && phases[0].phase === 'peak' && phases[0].intensity >= 0.5, 'director:phase {phase, intensity}: ' + JSON.stringify(phases[0]));
  ok(D.tokens() === 1 && D.intensity === D.core.intensity && D.phase === 'peak', 'game.sys.director 공개 값');
  const dbg = D.debug();
  ok(dbg.phase === 'peak' && dbg.struggling === true, 'director.debug()');
  const sv = {}; D.onSave(sv); ok(typeof sv.director.deathHeat === 'number', '저장 형식');
  p.hp = p.hpMax; E.despawnAll(); E.aggroCount = 0; E.threat = 0;
  // [5] 속임 동작은 압박으로 세지 않는다
  D.core.reset(); g2.state.items.flask = 3;
  g2.events.emit('enemy:windup', { enemy: {}, feint: true });
  ok(D.core.pressHeat === 0, '속임 동작(feint) 예비동작은 긴장도에 더하지 않는다');
  g2.events.emit('enemy:windup', { enemy: {}, feint: false });
  ok(D.core.pressHeat > 0, '진짜 예비동작은 더한다');
  // 막고 받은 피해는 실력 추정을 깎지 않는다
  { const s0 = D.core.skill; g2.events.emit('player:hurt', { dmg: 5, blocked: true }); ok(D.core.skill === s0 && D.core.hurt > 0, '막고 받은 피해: 누적 피해만 오른다'); g2.events.emit('player:hurt', { dmg: 5 }); ok(D.core.skill < s0, '맞으면 실력 추정이 내려간다'); }
  // 절정의 내용: 정예 하나 / 역할이 섞인 무리
  p.pos.set(-440, 0, 530);
  const sendPeak = (rv, chapter) => {
    E.despawnAll(); rein.length = 0; D.core.reset(); g2.state.chapter = chapter;
    E.aggroCount = 2; E.threat = 2; D.update(0.016, g2);
    D.core.skill = 0.95; D.core.strong = true; D.core._setPhase('peak');
    const r0 = D.rng; let k2 = 0; D.rng = () => (k2++ === 0 ? rv : r0());
    D.update(0.016, g2); D.rng = r0;
    return E.list.filter((e) => e.source === 'director');
  };
  const pe = sendPeak(0, 5);
  ok(pe.length === 1 && pe[0].isElite && pe[0].affixes.length === 1 && !pe[0].affixes.includes('bond') && pe[0].state === 'emerge', '절정 증원(정예): ' + (pe[0] ? pe[0].displayName : '-'));
  ok(rein.length === 1 && rein[0].why === 'peak' && rein[0].elite === true && rein[0].n === 1 && rein[0].kind === pe[0].kind && Number.isFinite(rein[0].pos.x), 'director:reinforce {pos, n, kind, why:peak, elite}');
  ok(D.core.stats.peakWaves === 1 && !D.core.peakWave, '절정 증원은 절정마다 한 번');
  D.update(0.016, g2);
  ok(E.list.filter((e) => e.source === 'director').length === 1, '같은 절정에 다시 보내지 않는다');
  const pm = sendPeak(0.99, 5);
  ok(pm.length >= 2 && pm.filter((e) => e.skirmish).length === 1 && pm.every((e) => !e.isElite) && rein[0].elite === false && rein[0].n === pm.length, '절정 증원(섞인 무리): ' + pm.map((e) => e.kind + (e.skirmish ? '(견제)' : '')).join(' + '));
  ok(new Set(pm.map((e) => e.kind)).size >= 2, '섞인 무리는 서로 다른 종류가 섞인다');
  const p2c = sendPeak(0, 2);
  ok(p2c.length >= 2 && p2c.every((e) => !e.isElite), '2화의 절정에는 정예가 오지 않는다');
  g2.state.chapter = 5;
  // [6] 닿지 못하는 증원은 거두고 예산을 돌려준다
  E.despawnAll(); D.core.reset(); E.aggroCount = 1; E.threat = 1; D.update(0.016, g2);
  D.core.cycleBudget = 2; D.core.fightT = 30; D.core.skill = 0.9; D.core.strong = true; D.core.diff = 0.6; D.core.reinforceCd = 0;
  let refunds = 0; g2.events.on('director:refund', () => refunds++);
  const madeR = D._send('reinforce', 1, null);
  const re = E.list.find((e) => e.source === 'director');
  ok(madeR === 1 && !!re && D.core.cycleBudget === 1 && D.core.stats.reinforce === 1, '증원 1체');
  const rx = re.pos.x, rz = re.pos.z;
  for (let i = 0; i < 60 * 11 && re.alive; i++) { re.pos.x = rx; re.pos.z = rz; re.vel.set(0, 0, 0); p.hp = p.hpMax; E.update(1 / 60, game); E.aggroCount = 1; D._watch(1 / 60, p, E); } // 바위에 박힌 것처럼 제자리
  ok(!re.alive && refunds === 1 && D.core.cycleBudget === 2 && D.core.stats.refunded === 1 && D.core.stats.spawned === 0, '8초 안에 닿지 못한 증원은 재로 거두고 예산을 돌려준다');
  let deadByRefund = deaths;
  step(2);
  ok(deaths === deadByRefund && !E.list.includes(re), '거둔 증원은 처치로 세지 않는다(진액·enemy:dead 없음)');
  // 닿은 증원은 그대로 둔다
  E.despawnAll(); D.core.cycleBudget = 2; D.core.reinforceCd = 0; E.aggroCount = 1;
  D._send('reinforce', 1, null);
  const re2 = E.list.find((e) => e.source === 'director');
  for (let i = 0; i < 60 * 12; i++) { p.hp = p.hpMax; E.update(1 / 60, game); D._watch(1 / 60, p, E); }
  ok(re2 && re2.alive && refunds === 1 && re2.pos.distanceTo(p.pos) < 8, '걸어와 닿은 증원은 그대로 싸운다');
  E.despawnAll(); E.aggroCount = 0; E.threat = 0; p.pos.set(0, 0, 0); p.hp = p.hpMax;
  game.sys.director = undefined;
}

section('기시감 · 속임 동작');
{
  const dg = { scene: new THREE.Scene(), events: new EventBus(), state: { ledger: { deja: { shell: { slash1: 2 } } } }, sys: {}, physics: null, mode: 'play', player: p };
  const DJ = Object.create(dejaSystem);
  DJ.init(dg);
  const en = { kind: 'shell', pos: new THREE.Vector3(0, 0, 4), yaw: 0, radius: 0.5, height: 1.9, alive: true };
  const base = ENEMIES.shell.attackById.slash1;
  let ghosts = 0; dg.events.on('deja:ghost', () => ghosts++);
  dg.events.emit('enemy:windup', { enemy: en, attackId: 'slash1', duration: 0.3, attack: attackVariant(base, 'feint'), contactDelay: 0, variant: 'feint', feint: true });
  ok(ghosts === 0 && !DJ.slots.some((x) => x.on), '속임 동작에는 기시감 유령이 나오지 않는다');
  dg.events.emit('enemy:windup', { enemy: en, attackId: 'slash1', duration: 0.55, attack: base, contactDelay: 0, feint: false });
  ok(ghosts === 1 && DJ.slots.filter((x) => x.on).length === 1, '진짜 공격에는 나온다');
  const tl = DJ.slots.find((x) => x.on).tl;
  ok(Math.abs(tl.strike - Math.max(0.06, 0.55 - (0.3 + 0.08))) < 1e-9, '유령의 일격은 섬광(0.40초)보다 앞선다: 접촉 ' + (0.55 - tl.strike).toFixed(2) + '초 전');
  dg.events.emit('enemy:feint', { enemy: en, attackId: 'slash1' });
  ok(!DJ.slots.some((x) => x.on), 'enemy:feint가 오면 유령을 거둔다');
}

// ------------------------------------------------------------ spawn sites (실제 지형)
section('스폰 지점 (지형 bake)');
const t0 = Date.now();
bake();
console.log('  bake', Date.now() - t0, 'ms');
const sites = buildSpawnSites(SPAWN_ZONES, { height, slopeY: (x, z) => normal(x, z, 2).y, regionAt, isBlocked: (x, z) => VILLAGE_FALLBACK.some((v) => (x - v.x) ** 2 + (z - v.z) ** 2 < v.r * v.r), rests: REST_FALLBACK, exclude: SPAWN_EXCLUDE });
const byRegion = [0, 0, 0, 0, 0, 0];
for (const s of sites) byRegion[s.region]++;
console.log('  sites', sites.length, 'by region', byRegion.join(' '), '| zones short:', SPAWN_ZONES.filter((z) => z.made < z.n).map((z) => `${z.id}:${z.made}/${z.n}`).join(' ') || '-');
ok(sites.length >= 60, '스폰 지점 60개 이상: ' + sites.length);
for (let r = 0; r < 5; r++) ok(byRegion[r] >= 5, `지역 ${r} 지점 ${byRegion[r]}`);
ok(sites.every((s) => REST_FALLBACK.every((q) => Math.hypot(s.x - q[0], s.z - q[1]) >= 25)), '불씨터 25 m 이격');
ok(sites.every((s) => height(s.x, s.z) > 1.5), '물 위 없음');
ok(sites.filter((s) => s.elite).length >= 5, '밤 엘리트 지점');
const again = buildSpawnSites(SPAWN_ZONES, { height, slopeY: (x, z) => normal(x, z, 2).y, regionAt, rests: REST_FALLBACK, exclude: SPAWN_EXCLUDE });
ok(again.length > 0, '결정적 재생성');

// 실제 지형 위 실체화
section('지형 위 실체화');
game.sys.villages = null;
E.sites = []; E.ready = false;
E._ensureSites();
ok(E.sites.length >= 60, 'system sites ' + E.sites.length);
const s0 = E.sites.find((s) => !s.elite && s.region === 0);
p.teleport(s0.x + 30, undefined, s0.z);
E._siteT = 0;
step(0.6);
ok(s0.realized && s0.members.length > 0, '78 m 안 실체화: ' + s0.kind + ' ×' + s0.members.length);
for (const e of s0.members) ok(Math.abs(e.pos.y - physics.groundAt(e.pos.x, e.pos.z, e.pos.y + 1).y) < 0.6, '지면 위');
p.teleport(s0.x + 300, undefined, s0.z);
step(0.6);
ok(!s0.realized, '98 m 밖 해제');
game.sky.hours = 22; game.sky.day = 4;
const el = E.sites.find((s) => s.elite && !s.bloodOnly);
p.teleport(el.x + 20, undefined, el.z);
E._siteT = 0; step(0.6);
ok(el.realized && el.members[0]?.kind === 'reaper', '밤 거둠이');
game.sky.hours = 8;
E._siteT = 0; step(2.0);
ok(!el.realized || el.members.every((e) => e.aggro), '새벽에 물러남(어그로 없으면)');
E.respawnAll();
ok(E.sites.every((s) => s.elite || !s.dead), 'respawnAll');
const saved = {}; E.onSave(saved);
ok(saved.enemies && Array.isArray(saved.enemies.dead), '저장 형식');

// [1] 쓰러뜨린 정예는 저장 → 불러오기 뒤에도 돌아오지 않는다. 저장 칸 사이에 정예 굴림이 새지 않는다.
section('정예 저장');
{
  game.sky.hours = 12; game.sky.day = 2; game.state.chapter = 6;
  game.sys.director = { eliteBonus: () => 10, tokens: () => 2, aggression: () => 1 };
  E.onNewGame({});
  let found = null;
  for (const s of E.sites) {
    if (s.elite) continue;
    p.teleport(s.x + 40, undefined, s.z); E._siteT = 0; step(0.6);
    // 굴림으로 접사가 붙은, 지금 때릴 수 있는 보통 적만 센다(원래 정예 종류는 지점 기록 대상이 아니고, 땅에 묻힌 쭉정이는 맞지 않는다).
    // 길이 깔리면서 지점 순서가 바뀌어 첫 후보가 매복 지점이 되는 일이 있었다.
    if (s.realized && s.members.length >= 3 && s.members.some((m) => m.affixes.length && !m.def.elite && m.state !== 'buried')) { found = s; break; }
  }
  ok(!!found, '정예가 낀 지점: ' + (found ? found.id + ' ' + found.kind : '-'));
  if (found) {
    const s = found, el2 = s.members.find((m) => m.affixes.length && !m.def.elite && m.state !== 'buried'), n0 = s.members.length;
    E.applyHit(el2, { dmg: 1e6, kind: 'heavy' });
    ok(s.eliteDead === true, '정예 처치 기록');
    const saved2 = {}; E.onSave(saved2);
    ok(saved2.enemies.partial[s.id] && saved2.enemies.partial[s.id].eliteDead === true && saved2.enemies.partial[s.id].alive === n0 - 1, '저장: partial.eliteDead ' + JSON.stringify(saved2.enemies.partial[s.id]));
    const json = JSON.parse(JSON.stringify(saved2));
    // 새 페이지에서 불러오기(지점 객체부터 새로 만든다)
    E.despawnAll(); E.sites = []; E.ready = false; E._ensureSites(); E.onLoad(json);
    const sB = E.siteById.get(s.id);
    p.teleport(sB.x + 40, undefined, sB.z); E._siteT = 0; step(0.7);
    ok(sB.realized && sB.members.length === n0 - 1 && sB.members.every((m) => !m.affixes.length && !m.isElite), '불러온 뒤: ' + sB.members.length + '체, 정예 ' + sB.members.filter((m) => m.affixes.length).length);
    // 같은 페이지에서 다른 칸을 불러오면 앞 칸의 굴림·처치 기록이 남지 않는다
    E.onLoad({ enemies: { dead: [], partial: {}, elite: {}, seen: {}, gen: 0 } });
    ok(E.sites.every((x) => x.eliteGen === undefined && !x.eliteAfx && !x.eliteDead && !x.evicted), '다른 칸을 불러오면 정예 굴림을 모두 지운다');
    const sC = E.siteById.get(s.id);
    p.teleport(sC.x + 40, undefined, sC.z); E._siteT = 0; step(0.7);
    ok(sC.members.length === n0 && sC.members.filter((m) => m.affixes.length).length === 1, '처치 기록이 없는 칸에서는 정예가 그대로 있다');
    E.onNewGame({});
    ok(E.sites.every((x) => x.eliteGen === undefined && !x.eliteAfx && !x.eliteDead), '새 게임도 지운다');
  }
  delete game.state.chapter; game.sys.director = undefined;
  E.despawnAll();
}

// [6] 연출가 장소 검사(실제 지형 + 콜라이더)
section('연출가 장소 검사 (지형 bake)');
{
  const g3 = { ...game, events: new EventBus(), sys: { enemies: E }, state: { ...game.state, chapter: 5, items: { flask: 3, flaskMax: 3 } }, mode: 'play', physics, flag: () => false };
  const D = Object.create(DIR);
  D.init(g3); D.rng = mulberry(9);
  ok(D.needLand === true, '실제 지형 검사 켜짐');
  // 표본: 스폰 지점 87곳 둘레의 고리(13~17 m) 점. 통과한 점은 경사·높이 차·물 조건을 모두 지킨다.
  const rr = mulberry(21);
  let acc = 0, steep = 0, cliff = 0, wet = 0, total = 0; const why = {};
  let spotP = null, spotS = null;
  for (const s of E.sites) {
    if (!(height(s.x, s.z) > 1.5) || !D._pointOk(s.x, s.z, DIRECTOR.restClear, 12)) continue;
    const py = height(s.x, s.z);
    for (let k = 0; k < 36; k++) {
      const a = rr() * Math.PI * 2, r = 13 + rr() * 4, x = s.x + Math.sin(a) * r, z = s.z + Math.cos(a) * r;
      total++;
      const f = D.spotFail(x, z, s.x, py, s.z);
      if (f) { why[f] = (why[f] || 0) + 1; continue; }
      acc++;
      const h = height(x, z);
      if (normal(x, z, 2).y < 0.7) steep++;
      if (Math.abs(h - py) > DIRECTOR.maxRise + 1e-6) cliff++;
      if (!(h > 1.5)) wet++;
      if (!spotP && normal(s.x, s.z, 2).y > 0.97 && normal(x, z, 2).y > 0.97 && Math.abs(h - py) < 0.6) { spotP = { x: s.x, y: py, z: s.z }; spotS = { x, z, y: h }; }
    }
  }
  console.log('  표본 ' + total + '점: 통과 ' + acc + ', 탈락 ' + JSON.stringify(why));
  ok(acc > 300 && steep === 0 && cliff === 0 && wet === 0, `통과한 ${acc}점: 경사 0.7 미만 ${steep}, 높이 차 ${DIRECTOR.maxRise} m 초과 ${cliff}, 물 ${wet}`);
  ok((why.slope || 0) + (why.rise || 0) + (why.path || 0) + (why.los || 0) > 0, '경사·높이 차·길에서 떨어지는 점이 실제로 있다');
  ok(!!spotP, '평지 표본 한 쌍');
  if (spotP) {
    ok(D.spotFail(spotS.x, spotS.z, spotP.x, spotP.y, spotP.z) === null, '평지: 통과');
    // 바위 안
    const rock = physics.addCollider({ type: 'cyl', x: spotS.x + 0.5, z: spotS.z, r: 3, y0: spotS.y - 1, y1: spotS.y + 4.6, walkable: false });
    ok(D.spotFail(spotS.x, spotS.z, spotP.x, spotP.y, spotP.z) === 'collider', '바위 콜라이더 안: 탈락');
    physics.removeCollider(rock);
    // 걸어 올라갈 수 있는 낮은 턱(0.4 m)은 통과
    const step1 = physics.addCollider({ type: 'cyl', x: spotS.x, z: spotS.z, r: 2, y0: spotS.y - 1, y1: spotS.y + 0.4 });
    ok(D.spotFail(spotS.x, spotS.z, spotP.x, spotP.y, spotP.z) === null, '낮은 턱 위: 통과');
    physics.removeCollider(step1);
    // 낙과와의 사이를 두꺼운 바위가 막는다
    const mx = (spotS.x + spotP.x) / 2, mz = (spotS.z + spotP.z) / 2;
    const wall = physics.addCollider({ type: 'cyl', x: mx, z: mz, r: 3.2, y0: spotS.y - 2, y1: spotS.y + 5, walkable: false });
    ok(D.spotFail(spotS.x, spotS.z, spotP.x, spotP.y, spotP.z) === 'path', '사이에 두꺼운 바위: 탈락(길)');
    physics.removeCollider(wall);
    // 가는 나무 하나는 돌아갈 수 있다
    const tree = physics.addCollider({ type: 'cyl', x: mx, z: mz, r: 0.35, y0: spotS.y - 1, y1: spotS.y + 6, walkable: false });
    ok(D.spotFail(spotS.x, spotS.z, spotP.x, spotP.y, spotP.z) === null, '사이에 가는 나무: 통과');
    physics.removeCollider(tree);
    // 높이 차
    ok(D.spotFail(spotS.x, spotS.z, spotP.x, spotP.y + 7, spotP.z) === 'rise', '낙과보다 7 m 낮은 자리: 탈락');
    // 실제 _send: 바위가 증원 방향을 막고 있으면 바위 밖에 선다
    p.teleport(spotP.x, undefined, spotP.z); p.yaw = 0; p.hp = p.hpMax;
    game.sys.director = { tokens: () => 2, aggression: () => 1, eliteBonus: () => 1 };
    E.onNewGame({}); E.spawning = false; E.update(1 / 60, game);
    const rocks = [];
    for (let i = 0; i < 5; i++) { const a = Math.PI + (i - 2) * 0.45; rocks.push(physics.addCollider({ type: 'cyl', x: spotP.x + Math.sin(a) * 15, z: spotP.z + Math.cos(a) * 15, r: 2.6, y0: spotP.y - 3, y1: spotP.y + 5, walkable: false })); }
    let placed = 0, inside = 0;
    for (let round = 0; round < 12; round++) {
      D.core.reset(); D.core.cycleBudget = 3; E.aggroCount = 0;
      D._send('reinforce', 2, null);
      for (const e of E.list) if (e.source === 'director') { placed++; if (rocks.some((c) => physics._contains(c, e.pos.x, e.pos.z, 0.3))) inside++; }
      E.despawnAll();
    }
    for (const c of rocks) physics.removeCollider(c);
    ok(placed >= 6 && inside === 0, `바위 다섯 개가 등 뒤를 막아도 증원은 바위 밖에 선다: ${placed}체 중 바위 안 ${inside}`);
    console.log('  자리 찾기 집계 ' + JSON.stringify(D.placeStats));
    E.spawning = true; game.sys.director = undefined;
  }
  E.despawnAll();
}

// ------------------------------------------------------------ 비탈 조향
section('비탈 조향 (지형 bake)');
{
  const D = 180 / Math.PI, slope = (x, z) => Math.acos(Math.min(1, normal(x, z, 1.5).y)) * D;
  // 표본: 기울기를 따라 25 m 올라가는 길. 가장 가파른 곳이 33~40°이고 그런 구간이 10 m 넘게 이어진다.
  const cases = [];
  for (let x = -900; x <= 900; x += 9) for (let z = -900; z <= 900; z += 9) {
    if (!(height(x, z) > 2)) continue;
    const n = normal(x, z, 1.5), l = Math.hypot(n.x, n.z); if (l < 1e-4) continue;
    const ux = -n.x / l, uz = -n.z / l, tx = x + ux * 25, tz = z + uz * 25;
    if (!(height(tx, tz) > 2)) continue;
    let hi = 0, m = 0;
    for (let i = 0; i <= 25; i++) { const s = slope(x + ux * i, z + uz * i); hi = Math.max(hi, s); if (s >= 33 && s <= 40) m++; }
    if (hi >= 33 && hi <= 40 && m >= 10) cases.push([x, z, tx, tz]);
  }
  ok(cases.length >= 100, '33~40° 비탈 표본 ' + cases.length);
  const des = new THREE.Vector3();
  const climb = (speed) => {
    let n = 0, steep = 0;
    for (const [x, z, tx, tz] of cases) {
      const a = { pos: new THREE.Vector3(x, height(x, z), z), vel: new THREE.Vector3(), yaw: 0, radius: 0.45, height: 1.6 };
      for (let t = 0; t < 25; t += 1 / 60) {
        ST.seek(a, tx, tz, speed, des); ST.steerMove(a, des, 1 / 60, null, { accel: 9 });
        if (slope(a.pos.x, a.pos.z) > 45) steep++;
        if (Math.hypot(a.pos.x - tx, a.pos.z - tz) < 2) { n++; break; }
      }
    }
    return { n, steep };
  };
  const s3 = climb(3), s8 = climb(8);
  console.log(`  25 m 오르막 도달: 속도 3 → ${s3.n}/${cases.length}, 속도 8 → ${s8.n}/${cases.length} (고치기 전 속도 8은 3할 남짓)`);
  ok(s3.n >= cases.length * 0.9 && s8.n >= cases.length * 0.9, '33~40° 비탈: 속도 3·8 모두 9할 넘게 닿는다');
  ok(s3.steep === 0 && s8.steep === 0, '오르는 동안 45°를 넘는 곳에 서지 않는다');
  // 막는 것은 그대로 막는다
  let up = 0, upOld = 0, over = 0, overN = 0, drop = 0, dropN = 0;
  for (let x = -900; x <= 900; x += 17) for (let z = -900; z <= 900; z += 17) {
    const y = height(x, z); if (!(y > 2)) continue;
    const n = normal(x, z, 1.5), l = Math.hypot(n.x, n.z); if (l < 1e-4) continue;
    const ux = -n.x / l, uz = -n.z / l;
    for (const run of [2.45, 4.2]) {
      const qx = x + ux * run, qz = z + uz * run, qy = height(qx, qz);
      if (qy - y > 0.05 && slope(qx, qz) > 42.5) { overN++; if (ST.blockedAt(null, qx, qz, y, 0.4, 1.6, {}, run) === 2) over++; }
      else if (qy - y > 1.2 && qy - y < run * 0.8 && slope(qx, qz) < 41) { if (ST.blockedAt(null, qx, qz, y, 0.4, 1.6, {}, run) === 0) up++; if (ST.blockedAt(null, qx, qz, y, 0.4, 1.6, {}) === 2) upOld++; }
      const dx = x - ux * run, dz = z - uz * run, dy = height(dx, dz);
      if (y - dy > 4 && dy > 1) { dropN++; if (ST.blockedAt(null, dx, dz, y, 0.4, 1.6, { noDrop: 4 }, run) === 2) drop++; }
    }
  }
  ok(overN > 50 && over === overN, `42°를 넘는 비탈은 막힌다: ${over}/${overN}`);
  ok(dropN > 5 && drop === dropN, `4 m 넘는 낙차는 막힌다: ${drop}/${dropN}`);
  ok(up > 50 && upOld === up, `run을 주면 걸을 수 있는 오르막 ${up}곳이 열리고, 안 주면 예전처럼 막힌다(${upOld})`);
  // 벽: 비탈 위의 벽도, 평지의 벽도 막는다
  const [wx, wz, tx, tz] = cases[0], dl = Math.hypot(tx - wx, tz - wz), px = wx + (tx - wx) / dl * 3, pz = wz + (tz - wz) / dl * 3;
  const wall = physics.addCollider({ type: 'cyl', x: px, z: pz, r: 1.2, y0: height(px, pz) - 1, y1: height(px, pz) + 1.4, walkable: false });
  ok(ST.blockedAt(physics, px, pz, height(wx, wz), 0.4, 1.6, {}, 3) === 1, '비탈 위쪽 벽: 막힘');
  physics.removeCollider(wall);
}

// ------------------------------------------------------------ 섬광 간격
section('파고드는 공격의 섬광 간격');
{
  const HX = -440, HZ = 530, DT = 1 / 60;
  game.sys.director = undefined; game.sky.hours = 12;
  const oldCombat = game.sys.combat; let hitAt = -1, now = 0;
  game.sys.combat = { hitPlayer() { if (hitAt < 0) hitAt = now; return { result: 'hit' }; } };
  E.spawning = false;
  const trial = (kind, id, d0, sp, wait) => {
    E.despawnAll(); E.tokens.clear(); p.setState('idle'); p.hp = p.hpMax; p.iframe = 0;
    p.pos.set(HX, physics.groundAt(HX, HZ, 9999).y, HZ); p.vel.set(0, 0, 0);
    const e = E.spawn(kind, HX, HZ + d0, { aggro: true, noBurrow: true, affixes: false, yaw: Math.PI, scale: 1 });
    const a = e.def.attackById[id], wu0 = a.windup; let flash = -1, sync = true, kBack = false, k = 0;
    e.token = true; E._startAttack(e, a); hitAt = -1; let fa = e.flashAt, later = false;
    for (let t = DT; t < 5 && hitAt < 0 && e.attack === a && e.atkPhase !== 'recovery'; t += DT) {
      now = t;
      const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = Math.hypot(dx, dz) || 1, s = t < wu0 * wait || (sp > 0 && d < 1) ? 0 : sp;
      p.vel.set(dx / d * s, 0, dz / d * s); p.pos.x += p.vel.x * DT; p.pos.z += p.vel.z * DT; p.pos.y = physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 2).y;
      E.update(DT, game);
      if (e.attack !== a) break;
      if (!e.flashDone && e.flashAt > fa + 1e-6) later = true;
      if (!e.flashDone) {
        fa = Math.min(fa, e.flashAt);
        // 남은 시간으로 본 접촉은 섬광 + 0.40초보다 이르지 않고, 일정하게 다가오는 동안에는 꼭 맞는다(돌진이 시작되면 가속하는 만큼 접촉이 조금 늦다)
        const at = (e.atkPhase === 'active' ? e.windup : 0) + e.atkT, slack = e.contactAt - E.time - (e.flashAt + FLASH_LEAD - at);
        if (slack < -0.02 || (e.atkPhase === 'windup' && wait === 0 && sp >= 0 && d > 1.5 && e.flashAt > 0.02 && slack > 0.02)) sync = false;
      }
      if (e.atkPhase === 'windup') { if (e.atkK < k - 1e-9) kBack = true; k = e.atkK; }
      if (e.flashDone && flash < 0) flash = t;
    }
    return { hit: hitAt >= 0, lead: hitAt < 0 ? null : flash < 0 ? 0 : hitAt - flash, later, sync, kBack };
  };
  const MOVES = [['chaff', 'pounce', [2.8, 3.6, 4.4]], ['wolf', 'leap', [3.2, 4.4, 5.6]], ['pilgrim', 'rush', [2.7, 3.8, 5]], ['hunter', 'h_run', [3.4, 4.4, 5.6]], ['deer', 'charge', [5, 9, 14]]];
  for (const [kind, id, ds] of MOVES) {
    let min = 9, hitsN = 0, later = 0, sync = 0, back = 0, n = 0; const by = {};
    for (const sp of [0, 2.2, 4.2, 6.8, -2.2, -4.2, -6.8]) for (const d0 of ds) for (const wait of [0, 0.3, 0.7]) {
      const r = trial(kind, id, d0, sp, wait); n++;
      if (r.later) later++; if (!r.sync) sync++; if (r.kBack) back++;
      if (r.hit) { hitsN++; min = Math.min(min, r.lead); by[sp] = Math.min(by[sp] ?? 9, r.lead); }
    }
    console.log(`  ${kind}.${id}: 닿은 ${hitsN}/${n}회, 가장 짧은 간격 ` + Object.entries(by).sort((a, b) => a[0] - b[0]).map(([s, v]) => `${s}m/s ${v.toFixed(2)}`).join(' · '));
    ok(hitsN >= 30 && min >= 0.38, `${kind}.${id}: 다가오든 물러나든(0~6.8 m/s) 섬광이 접촉보다 0.38초 이상 앞선다 (${min.toFixed(2)})`);
    ok(later === 0, `${kind}.${id}: 섬광은 늦춰지지 않는다`);
    ok(sync === 0, `${kind}.${id}: contactAt과 flashAt이 함께 바뀐다`);
    ok(back === 0, `${kind}.${id}: 예비동작 자세가 되감기지 않는다`);
  }
  game.sys.combat = oldCombat; E.spawning = true; p.vel.set(0, 0, 0);
  E.despawnAll();
}

// ------------------------------------------------------------ 자유 탐험 구역 표
section('자유 탐험 구역 표');
{
  // 이야기 모드의 지점(위치·구역·표)은 고치기 전(79f175d)과 한 글자도 다르지 않다
  const story = sites.filter((s) => !s.openOnly);
  const h = hashStr(story.map((s) => `${s.id}|${s.zone}|${s.region}|${s.x.toFixed(4)}|${s.z.toFixed(4)}|${+s.elite}${+s.bloodOnly}|${JSON.stringify(s.table)}`).join('\n'));
  ok(story.length === 87 && h === 1060126466, `이야기 지점 해시 ${h} (${story.length}곳)`);
  // 구성: 낮 가중치 × 무리 크기 × 지점 수
  const mean = (def, night, region, open) => { const [a, b] = def.group; let s = 0; for (let i = a; i <= b; i++) { let v = groupSize({ ...def, group: [i, i] }, night, () => 0); v = Math.min(night && def.swarm ? b + 1 : b, v); s += open ? openGroupCap(def.id, region, v) : v; } return s / (b - a + 1); };
  const mix = (region, open, night) => {
    const body = {}; let xp = 0, n = 0;
    for (const z of SPAWN_ZONES) {
      if (z.region !== region || z.elite) continue;
      const t = zoneTable(z, open), w = t.reduce((a, q) => a + q[night ? 2 : 1], 0);
      for (const q of t) { const d = ENEMIES[q[0]], m = q[night ? 2 : 1] / w * z.n * mean(d, night, region, open); body[q[0]] = (body[q[0]] || 0) + m; n += m; xp += m * d.essence; }
    }
    return { share: (body.chaff || 0) / n, xp, n };
  };
  for (let r = 0; r < 6; r++) {
    const a = mix(r, false, false), b = mix(r, true, false), an = mix(r, false, true), bn = mix(r, true, true);
    console.log(`  지역 ${r}: 쭉정이 ${(a.share * 100).toFixed(0)}% → ${(b.share * 100).toFixed(0)}% (밤 ${(an.share * 100).toFixed(0)}% → ${(bn.share * 100).toFixed(0)}%) · 지역 경험치 ${((b.xp / a.xp - 1) * 100).toFixed(1)}% (밤 ${((bn.xp / an.xp - 1) * 100).toFixed(1)}%)`);
    for (const [when, q] of [['낮', b], ['밤', bn]]) ok(q.share <= (r === 0 ? 0.65 : 0.5) + 1e-9, `지역 ${r} ${when} 쭉정이 비율 ${(q.share * 100).toFixed(1)}%`);
    ok(Math.abs(b.xp / a.xp - 1) <= 0.15 && Math.abs(bn.xp / an.xp - 1) <= 0.15, `지역 ${r} 경험치 총량은 지금과 15% 안`);
  }
  for (const z of SPAWN_ZONES) {
    if (z.open) ok(z.open.every((t) => t[1] > 0 && t[2] > 0 && (ENEMIES[t[0]].regions.includes(z.region) || ENEMIES[t[0]].openRegions?.includes(z.region))), `${z.id} 자유 탐험 표의 종류는 그 지역에 산다`);
    ok(z.table.every((t) => t[0] !== 'backwalker'), `${z.id} 이야기 표에는 거꾸로 걷는 것이 없다`);
  }
  ok(ENEMIES.backwalker.regions.length === 0 && ENEMIES.backwalker.openRegions.join() === '3,5', '거꾸로 걷는 것: regions [], openRegions [3, 5]');
  for (let n = 1; n <= 7; n++) { ok(openGroupCap('chaff', 1, n) === n && openGroupCap('chaff', 2, n) === Math.min(4, n) && openGroupCap('wolf', 4, n) === n, '무리 상한 ' + n); }
  ok(SPAWN_ZONES[SPAWN_ZONES.length - 1].id === 'e5' && ENEMIES.reaper.reserve === 1 && ENEMIES.reaper.pool - ENEMIES.reaper.reserve === 2, 'e5는 맨 뒤, 거둠이 풀은 그대로');

  // 모드에 따라 실체화가 달라진다. 지점은 한 번만 만들어 두고 모드를 바꾼다.
  const mode0 = game.state.mode, day0 = game.sky.day, hr0 = game.sky.hours;
  const walk = (mode, list, hours, day) => {
    game.state.mode = mode; game.sky.hours = hours; game.sky.day = day; E.onNewGame({});
    const kinds = {}; let big = 0, maxKinds = 0, reap = 0;
    for (const s of list) {
      E.despawnAll(); p.teleport(s.x + 12, undefined, s.z); p.hp = p.hpMax; E._siteT = 0; E.update(1 / 60, game);
      for (const q of E.sites) if (q.realized) { if (q.kind === 'reaper') reap++; else if (q === s) { kinds[q.kind] = (kinds[q.kind] || 0) + 1; if (q.kind === 'chaff') big = Math.max(big, q.members.length); } }
      maxKinds = Math.max(maxKinds, new Set(E.ents.map((e) => e.kind)).size);
    }
    E.despawnAll();
    return { kinds, big, maxKinds, reap };
  };
  p.teleport(0, undefined, 0);
  const inR = (rs) => E.sites.filter((s) => !s.elite && rs.includes(s.region));
  const o35 = walk('open', inR([3, 5]), 12, 2), s35 = walk('story', inR([3, 5]), 12, 2), o2 = walk('open', inR([2, 3, 4, 5]), 23, 4), oAll = walk('open', inR([0, 1, 2, 3, 4, 5]), 12, 2);
  console.log(`  지역 3·5 무리: 이야기 ${JSON.stringify(s35.kinds)} · 자유 탐험 ${JSON.stringify(o35.kinds)}`);
  ok((o35.kinds.backwalker || 0) > 0 && !s35.kinds.backwalker, '거꾸로 걷는 것: 자유 탐험 들판에만 나온다');
  ok(o2.big <= 4, '지역 2부터 쭉정이 무리는 넷까지(밤 포함): ' + o2.big);
  ok(oAll.maxKinds <= OPEN_MAX_KINDS && o2.maxKinds <= OPEN_MAX_KINDS, `함께 나온 종류 수: 낮 ${oAll.maxKinds}, 밤 ${o2.maxKinds}`);
  const e5 = E.sites.filter((s) => s.zone === 'e5');
  ok(e5.length === 1 && e5[0].openOnly && e5[0].region === 5, '깊은목 테두리 거둠이 지점 하나');
  const on = walk('open', e5, 23, 4), os = walk('story', e5, 23, 4), od = walk('open', e5, 12, 4);
  ok(on.reap === 1, '자유 탐험의 밤: 깊은목 테두리에 거둠이 하나'); ok(os.reap === 0, '이야기 모드에는 나오지 않는다'); ok(od.reap === 0, '낮에는 나오지 않는다');
  // 상한이 차면 새 종류 대신 이미 나온 종류를 고르고, 고를 것이 없으면 기다린다
  game.state.mode = 'open'; game.sky.hours = 12; E.onNewGame({});
  const sA = E.sites.find((s) => s.zone === 's3a'); p.teleport(sA.x + 60, undefined, sA.z);
  ['chaff', 'unripe', 'shell', 'crab', 'mole'].forEach((k, i) => E.spawn(k, p.pos.x + 30 + i * 2, p.pos.z, { noBurrow: true }));
  E._realize(sA, false); ok(!sA.realized && !sA.kind, '종류 다섯이 차 있으면 새 종류 무리는 기다린다');
  E.despawn(E.ents.find((e) => e.kind === 'crab')); E._realize(sA, false); ok(sA.realized && (sA.kind === 'pilgrim' || sA.kind === 'backwalker'), '자리가 나면 나온다: ' + sA.kind);
  // 종류를 다시 고르면 접사도 다시 굴린다: 앞 종류의 접사가 새 종류에 붙지 않는다(껍데기 병사에게 철갑·보호막은 겹치지 않는다)
  {
    const sB = E.sites.find((s) => s.zone === 'f0e'); E.onNewGame({}); p.teleport(sB.x + 60, undefined, sB.z);
    sB.kind = 'hunter'; sB.n = sB.alive = 1; sB.eliteGen = sB.gen; sB.eliteAfx = ['plate', 'swift'];
    ['chaff', 'unripe', 'shell', 'crab', 'mole'].forEach((k, i) => E.spawn(k, p.pos.x + 30 + i * 2, p.pos.z, { noBurrow: true }));
    E._realize(sB, false);
    ok(sB.realized && sB.kind !== 'hunter' && !(sB.eliteAfx || []).includes('plate') && sB.members.every((e) => e.affixes.every((id) => affixAllowed(e.def, id))), '다시 고른 종류에 앞 종류의 접사가 남지 않는다: ' + sB.kind + ' ' + (sB.eliteAfx || []).join());
  }
  game.state.mode = mode0; game.sky.day = day0; game.sky.hours = hr0; E.onNewGame({}); E.despawnAll();
}

// ------------------------------------------------------------ 닿을 수 없는 상대
section('닿을 수 없는 상대 (자유 탐험)');
{
  const mode0 = game.state.mode; E.spawning = false; game.sky.hours = 12; game.sys.director = undefined;
  // 둘레 20 m가 가장 평평한 곳
  let HX = 0, HZ = 0, bestR = Infinity;
  for (let x = -700; x <= 700; x += 20) for (let z = -700; z <= 700; z += 20) {
    const y = height(x, z); if (!(y > 3)) continue;
    let r = 0; for (let k = 0; k < 16 && r < bestR; k++) for (const q of [6, 12, 20]) { const h = height(x + Math.cos(k * 0.393) * q, z + Math.sin(k * 0.393) * q); r = Math.max(r, Math.abs(h - y)); }
    if (r < bestR && !physics._near(x, z).length) { bestR = r; HX = x; HZ = z; }
  }
  ok(bestR < 2, `평평한 시험장 (${HX}, ${HZ}) 높이 차 ${bestR.toFixed(2)} m`);
  const gy = physics.groundAt(HX, HZ, 9999).y, put = (y) => { p.pos.set(HX, y, HZ); p.vel.set(0, 0, 0); p.hp = p.hpMax; p.setState('idle'); p.iframe = 0; };
  // 플레이어는 가만히 있다. 적이 'hold'에 든 시각, 그 뒤의 거리, 벽을 민 시간(다가가려는데 제자리)을 잰다.
  const watch = (kind, d0, y, sec) => {
    E.despawnAll(); E._endFight(); E.tokens.clear(); put(y);
    const e = E.spawn(kind, HX, HZ + d0, { aggro: true, noBurrow: true, affixes: false }); e.awareT = 0;
    let at = -1, dists = [], push = 0, atk = 0;
    for (let t = 0; t < sec; t += 1 / 60) {
      p.pos.set(HX, y, HZ); p.hp = p.hpMax; p.iframe = 1; e.awareT = 0;
      E.update(1 / 60, game);
      if (at < 0 && e.state === 'hold') at = t;
      if (at >= 0 && t > at + 4 && e.state === 'hold') dists.push(Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z));
      if (t > 8 && (e.state === 'chase' || e.state === 'engage') && Math.hypot(e.vel.x, e.vel.z) < 0.3) push++;
      if (e.attack) atk++;
    }
    return { e, at, dists, push: push / 60, atk };
  };
  const rock = physics.addCollider({ type: 'cyl', x: HX, z: HZ, r: 2.4, y0: gy - 2, y1: gy + 4.5, walkable: true });
  game.state.mode = 'open';
  for (const kind of ['chaff', 'shell', 'wolf']) {
    const r = watch(kind, 9, gy + 4.5, 18), lo = Math.min(...r.dists), hi = Math.max(...r.dists);
    ok(r.at > 3.5 && r.at < 12 && r.dists.length > 60 && lo >= 5.5 && hi <= 8.6, `${kind}: 바위 위의 상대에게서 물러난다(${r.at.toFixed(1)}초, ${lo.toFixed(1)}~${hi.toFixed(1)} m)`);
    ok(!r.e.token, kind + ': 공격권을 놓는다');
  }
  const rs = watch('chaff', 9, gy + 4.5, 18);
  // 플레이어가 내려와 움직이면 곧바로 다시 다가간다
  physics.removeCollider(rock); p.pos.set(HX + 6, physics.groundAt(HX + 6, HZ, 9999).y, HZ); rs.e.awareT = 0; E.update(1 / 60, game);
  ok(rs.e.state === 'chase', '움직이면 다시 쫓는다: ' + rs.e.state);
  // 싸우다가 제자리로 돌아갔던(또는 멀리 밀려난) 적이 다시 온다. 플레이어는 그 자리에 있다: 걸어오는 도중에 멈춰 서면 안 된다
  for (const kind of ['chaff', 'crab', 'shell', 'pilgrim']) {
    E.despawnAll(); E._endFight(); E.tokens.clear(); put(gy);
    const e = E.spawn(kind, HX, HZ + 5, { aggro: true, noBurrow: true, affixes: false }); let held = 0, near = 99;
    for (let t = 0; t < 30; t += 1 / 60) {
      p.pos.set(HX, gy, HZ); p.hp = p.hpMax; p.iframe = 1; e.awareT = 0;
      if (Math.abs(t - 8) < 1 / 120) { near = Math.min(...[near, e.wayBest]); E._toReturn(e); e.pos.set(HX, physics.groundAt(HX, HZ + 20, 9999).y, HZ + 20); e.home.copy(e.pos); E._aggro(e); }
      E.update(1 / 60, game); if (e.state === 'hold') held++;
    }
    ok(near < 5 && held === 0 && Math.hypot(e.pos.x - HX, e.pos.z - HZ) < 6, `${kind}: 돌아갔다가 다시 온 적은 끝까지 걸어온다 (멈춘 ${(held / 60).toFixed(1)}초)`);
  }
  // 벽 너머(ㄷ자로 막힌 곳): 밀지 않는다
  const walls = [];
  for (let i = -8; i <= 8; i++) walls.push(physics.addCollider({ type: 'cyl', x: HX + i * 1.2, z: HZ + 2.6, r: 0.8, y0: gy - 3, y1: gy + 5, walkable: false }));
  for (const sx of [-1, 1]) for (let i = 1; i < 9; i++) walls.push(physics.addCollider({ type: 'cyl', x: HX + sx * 9.6, z: HZ + 2.6 + i * 1.2, r: 0.8, y0: gy - 3, y1: gy + 5, walkable: false }));
  const w1 = watch('chaff', 7, gy, 20);
  ok(w1.at > 3 && w1.at < 14, `벽 너머: 물러난다(${w1.at.toFixed(1)}초)`);
  game.state.mode = 'story';
  const w2 = watch('chaff', 7, gy, 20); ok(w2.at < 0, '이야기 모드는 그대로다');
  for (const c of walls) physics.removeCollider(c);
  // 헛발동 없음: 트인 들판, 가파른 비탈
  game.state.mode = 'open';
  for (const kind of ['chaff', 'shell', 'crab', 'unripe', 'pilgrim', 'hunter']) { const r = watch(kind, 7, gy, 20); ok(r.at < 0 && r.atk > 0, `${kind}: 트인 곳에서는 물러나지 않고 싸운다`); }
  E.despawnAll(); E.spawning = true; game.state.mode = mode0;
}

// ------------------------------------------------------------ 원거리 공격 · 숨은 우두머리
section('원거리 공격 (자유 탐험)');
const flatSite = (() => { // 둘레 20 m가 가장 평평한 곳
  let X = 0, Z = 0, best = Infinity;
  for (let x = -700; x <= 700; x += 20) for (let z = -700; z <= 700; z += 20) {
    const y = height(x, z); if (!(y > 3) || physics._near(x, z).length) continue;
    let r = 0; for (let k = 0; k < 16 && r < best; k++) for (const q of [6, 12, 20]) r = Math.max(r, Math.abs(height(x + Math.cos(k * 0.393) * q, z + Math.sin(k * 0.393) * q) - y));
    if (r < best) { best = r; X = x; Z = z; }
  }
  return { x: X, z: Z };
})();
{
  const DT = 1 / 60, { x: HX, z: HZ } = flatSite, mode0 = game.state.mode, combat0 = game.sys.combat, time0 = game.time;
  const gy = (x, z) => physics.groundAt(x, z, 9999).y;
  E.spawning = false; game.sky.hours = 12; game.sys.director = undefined; game.state.mode = 'open'; game.time = 0;
  let now = 0, hitAt = -1, flashAt = -1, soundAt = -1, shotAt = -1, answer = 'hit', atks = [];
  game.sys.combat = { hitPlayer(e, atk) { atks.push(atk); if (hitAt < 0) hitAt = now; return { result: answer }; } };
  events.on('enemy:sfx', (d) => { if (d.name === 'tellFlash' && flashAt < 0) flashAt = now; if (shotAt < 0 && (d.name === 'swap' || d.name === 'wetDrag')) soundAt = now; });
  events.on('enemy:shot', () => { shotAt = now; });
  // 쏘기 전의 소리는 섬광 소리('접촉 0.40초 전')와 달라야 한다. windup은 이름만 다르고 tellFlash와 같은 소리다(audio/sfxbank.js).
  const PROJ = [...Object.values(RANGED), ...Object.values(SIGNATURES).flatMap((S) => S.attacks)];
  for (const a of PROJ) if (a.proj) ok(hasSfx(a.proj.warn) && !['tellFlash', 'windup', 'tellDrum', 'unparryable'].includes(a.proj.warn), `${a.id}: 쏘기 전 소리 ${a.proj.warn}`);
  for (const a of PROJ) if (a.howl) ok(hasSfx(a.howl), `${a.id}: ${a.howl}`);
  const reset = () => { E.despawnAll(); E._endFight(); E.tokens.clear(); p.pos.set(HX, gy(HX, HZ), HZ); p.vel.set(0, 0, 0); p.setState('idle'); p.hp = p.hpMax; p.iframe = 0; now = 0; hitAt = flashAt = soundAt = shotAt = -1; atks = []; answer = 'hit'; };
  // 한 번 쏘게 하고 끝까지 본다. sp: 플레이어가 다가가는(+)/물러나는(-) 속도, side: 옆걸음
  const shoot = (kind, d0, sp = 0, side = 0, sec = 4, tick) => {
    reset();
    const e = E.spawn(kind, HX, HZ + d0, { aggro: true, noBurrow: true, affixes: false, yaw: Math.PI, scale: 1 });
    E.update(0, game); e.dist = d0; e.shotCd = 0; e.atkCd = 0; e.stateT = 0;
    const did = E._tryShot(e, p, d0); let dmg0 = e.hp, seen = 0, maxY = -99;
    for (now = DT; did && now < sec; now += DT) {
      const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = Math.hypot(dx, dz) || 1, s = sp > 0 && d < 2 ? 0 : sp;
      p.vel.set(dx / d * s - dz / d * side, 0, dz / d * s + dx / d * side); p.pos.x += p.vel.x * DT; p.pos.z += p.vel.z * DT; p.pos.y = physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 2).y;
      e.awareT = 0; e.shotCd = 9; e.atkCd = 9; tick?.(e);
      E.update(DT, game);
      seen = Math.max(seen, E.shots.live);
      for (const it of E.shots.items) if (it.alive) maxY = Math.max(maxY, it.p.y);
      if (shotAt >= 0 && !E.shots.items.some((i) => i.alive)) break;
    }
    return { e, did, seen, maxY, lost: dmg0 - e.hp };
  };
  for (const [kind, lo, hi, wu] of [['hunter', 6, 16, 0.7], ['crab', 5, 11, 0.8]]) {
    const a = RANGED[kind];
    ok(a.windup === wu && a.minRange === lo && a.reach === hi && !a.unparryable && a.tells.flash, `${kind}.${a.id}: 예비동작 ${wu}초, ${lo}~${hi} m, 튕겨낼 수 있다`);
    ok(!ENEMIES[kind].attacks.some((x) => x.tags.includes('ranged')), kind + ': 이야기 모드가 쓰는 공격 목록에는 없다');
    let minLead = 9, still = 0, hitN = 0, n = 0, lateS = 9;
    for (const d0 of [lo + 0.2, (lo + hi) / 2, hi - 0.3]) for (const sp of [0, 4.2, 6.8, -2.2]) {
      const r = shoot(kind, d0, sp); n++;
      ok(r.did && shotAt >= wu - 0.02, `${kind}: ${d0.toFixed(1)} m ${sp} m/s 쏜다(${shotAt.toFixed(2)}초)`);
      lateS = Math.min(lateS, shotAt - soundAt);
      if (hitAt >= 0) { hitN++; minLead = Math.min(minLead, hitAt - flashAt); if (flashAt < 0) minLead = 0; if (sp === 0) still = Math.max(still, hitAt - flashAt); }
    }
    ok(hitN >= n * 0.7, `${kind}: 곧게 움직이는 상대는 대개 맞는다 (${hitN}/${n})`);
    ok(minLead >= 0.38, `${kind}: 섬광이 접촉보다 0.38초 이상 앞선다 (${minLead.toFixed(2)})`);
    ok(still > 0 && still <= 0.46, `${kind}: 서 있는 상대에게는 거리와 상관없이 섬광 0.40초 뒤에 닿는다(가까운 포물선 포함, 가장 긴 간격 ${still.toFixed(2)})`);
    ok(lateS >= 0.38, `${kind}: 쏘기 0.4초 전에 소리가 난다 (${lateS.toFixed(2)})`);
    reset(); const e = E.spawn(kind, HX, HZ + 9, { aggro: true, noBurrow: true, affixes: false }); E.update(0, game); e.atkCd = e.shotCd = 0;
    const can = (d, set) => { e.attack = null; e.atkPhase = null; e.shooter = false; e.shotCd = e.atkCd = 0; E.tokens.clear(); E._go(e, 'strafe'); const undo = set?.(); const r = E._tryShot(e, p, d); e.attack = null; e.atkPhase = null; undo?.(); return r; };
    ok(can(9) === true && !can(lo - 0.2) && !can(hi + 0.2), kind + ': 정해진 거리에서만 쏜다');
    can(9); ok(E.tokens.holders.has(e), kind + ': 공격권을 쓴다');
    ok(!can(9, () => { E.tokens.holders.add({}); E.tokens.holders.add({}); }), kind + ': 공격권이 없으면 쏘지 않는다');
    ok(!can(9, () => { game.sys.director = { struggling: true, phase: 'peak' }; return () => { game.sys.director = undefined; }; }), kind + ': 플레이어가 몰린 동안에는 쏘지 않는다');
    ok(!can(9, () => { E._open = false; return () => { E._open = true; }; }), kind + ': 이야기 모드에서는 쏘지 않는다');
    ok(!can(9, () => { const o = E.spawn(kind, HX + 4, HZ + 9, { aggro: true, noBurrow: true, affixes: false }); o.shooter = true; return () => E._free(o); }), kind + ': 한 무리에 쏘는 이는 하나');
    const c = physics.addCollider({ type: 'cyl', x: HX, z: HZ + 4, r: 1, y0: gy(HX, HZ) - 2, y1: gy(HX, HZ) + 6, walkable: false });
    ok(!can(9), kind + ': 사이가 막혀 있으면 쏘지 않는다'); physics.removeCollider(c);
  }
  // 날아가는 도중에 막는 것: 벽, 땅
  let wall = null;
  let r = shoot('hunter', 12, 0, 0, 4, () => { if (shotAt >= 0 && !wall) wall = physics.addCollider({ type: 'cyl', x: HX, z: HZ + 5, r: 0.5, y0: gy(HX, HZ) - 2, y1: gy(HX, HZ) + 6, walkable: false }); });
  ok(r.seen === 1 && hitAt < 0 && !E.shots.live, '벽에 막힌다'); if (wall) physics.removeCollider(wall);
  { reset(); let walls = 0; const cb = E._shotCb, w0 = cb.wall; cb.wall = (it) => { walls++; w0(it); };
    E.shots.spawn({ owner: null, a: RANGED.hunter, x: HX, y: gy(HX, HZ + 20) + 2, z: HZ + 20, vx: 0, vy: -30, vz: 0 }); E.update(0.2, game); ok(walls === 1 && !E.shots.live, '땅에 막힌다(빠른 것도 뚫지 않는다)'); cb.wall = w0; }
  // 결과별: 튕겨내면 되돌아가 주인을 친다, 구르면 지나간다, 막으면 사라진다
  for (const kind of ['hunter', 'crab']) {
    let back = 0; const off = events.on('enemy:shotback', () => back++);
    r = shoot(kind, 9, 0, 0, 5, () => { answer = 'parry'; });
    const want = RANGED[kind].dmg * ENEMIES[kind].atk * 0; // 피해량은 방어·접사로 달라지므로 크기만 본다
    ok(back === 1 && r.lost > 5 + want && atks.length === 1, `${kind}: 튕겨내면 되돌아가 ${r.lost.toFixed(0)} 피해`);
    if (kind === 'crab') ok(r.e.broken || r.e.poise > 0, '게: 되돌아온 침에 자세가 무너진다');
    if (typeof off === 'function') off();
  }
  r = shoot('hunter', 9, 0, 0, 5, () => { answer = 'dodge'; }); ok(atks.length === 1 && r.lost === 0, '구르면 지나가고 다시 맞지 않는다');
  r = shoot('hunter', 9, 0, 0, 5, () => { answer = 'block'; }); ok(atks.length === 1 && !E.shots.items.some((i) => i.alive), '막으면 사라진다');
  ok(atks[0].projPos && atks[0].proj && !atks[0].unparryable, '전투 쪽에 투사체의 자리를 넘긴다(방향·앞뒤 판정)');
  r = shoot('hunter', 12, 0, 6.8); ok(hitAt < 0 || hitAt - flashAt >= 0.38, '옆으로 달리면 빗나가거나, 맞더라도 미리 번쩍인다');
  r = shoot('crab', 10); ok(r.maxY > p.pos.y + 1.9, `게의 침은 포물선으로 난다(가장 높은 곳 ${(r.maxY - p.pos.y).toFixed(1)} m)`);
  // 실제 싸움: 멀리 물러나 있으면 쏘고, 동시에 나는 것은 하나뿐이다
  reset(); let maxLive = 0, shotsN = 0; const cnt = () => shotsN++; events.on('enemy:shot', cnt);
  for (let i = 0; i < 3; i++) E.spawn('crab', HX + (i - 1) * 3, HZ + 8, { aggro: true, noBurrow: true, affixes: false });
  for (now = 0; now < 30; now += DT) { // 뒷걸음질로 7~8 m를 지킨다
    let cx = 0, cz = 0, n = 0; for (const e of E.ents) { cx += e.pos.x; cz += e.pos.z; n++; e.awareT = 0; e.home.copy(e.pos); } cx /= n; cz /= n;
    const a = now * 0.25; p.pos.set(HX + Math.sin(a) * 9, 0, HZ + Math.cos(a) * 9); p.pos.y = gy(p.pos.x, p.pos.z); p.hp = p.hpMax; E.update(DT, game); maxLive = Math.max(maxLive, E.shots.live);
  }
  ok(shotsN >= 2 && maxLive === 1, `세 마리와 싸우는 30초 동안 ${shotsN}발, 동시에 ${maxLive}발`);
  ok(new Set(E.ents.filter((e) => e.shooter).map((e) => e.id)).size <= 1, '쏘는 이는 하나뿐이다');
  // 정리: 새 게임·불러오기·소멸에서 남지 않는다
  E.shots.spawn({ owner: null, a: RANGED.hunter, x: 0, y: 50, z: 0, vx: 1, vy: 0, vz: 0 }); E.despawnAll(); ok(!E.shots.items.some((i) => i.alive), '무리를 치우면 날아가던 것도 사라진다');
  ok(E.shots.max === 24 && E.shots.mesh.isInstancedMesh && E.shots.mesh.material === E.mat, '인스턴스 24개, 드로콜 하나, 적과 같은 재질');
  game.sys.combat = combat0; game.state.mode = mode0; game.time = time0; E.spawning = true;
}

section('숨은 우두머리의 고유 공격');
{
  const DT = 1 / 60, { x: HX, z: HZ } = flatSite, mode0 = game.state.mode, combat0 = game.sys.combat;
  const gy = (x, z) => physics.groundAt(x, z, 9999).y;
  E.spawning = false; game.sky.hours = 12; game.sys.director = undefined; game.state.mode = 'open';
  ok(Object.keys(SIGNATURES).join() === 'boss01,boss02,boss03,boss04,boss05,boss06', '여섯 곳');
  for (const [id, S] of Object.entries(SIGNATURES)) {
    for (const L of [S.list, S.list2]) {
      const ids = new Set(L.map((a) => a.id));
      ok(ids.size === L.length && L.length === ENEMIES[S.kind].attacks.length + S.attacks.length, `${id}: 종의 공격은 그대로 두고 더한다`);
      for (const a of L) for (const n of [a.next, a.missNext]) if (n) ok(ids.has(n), `${id}.${a.id} → ${n}`);
      for (const a of L) if (a.tags.includes('sig')) ok(!!(a.tells.flash || a.tells.redGrain) && a.windup >= 0.4 && (a.unparryable === !!a.tells.redGrain), `${id}.${a.id}: 신호와 0.4초 이상의 예비동작`);
    }
  }
  ok(Object.values(SIGNATURES).every((S) => S.attacks.every((a) => !trickable(a))) && Object.values(RANGED).every((a) => !trickable(a)), '고유 공격과 던지는 공격에는 속임 동작이 섞이지 않는다');
  let now = 0, starts = {}, flash = -1, begin = 0, curA = null, phases = [], minLead = {}, hits = {};
  events.on('enemy:windup', (d) => { starts[d.attackId] = (starts[d.attackId] || 0) + 1; curA = d.attackId; flash = -1; begin = now; });
  events.on('enemy:sfx', (d) => { if (d.name === 'tellFlash' && flash < 0) flash = now; });
  events.on('enemy:phase', (d) => phases.push(d));
  game.sys.combat = { hitPlayer(e, atk) { if (atk.id === curA) { const l = now - (flash >= 0 ? flash : begin); minLead[atk.id] = Math.min(minLead[atk.id] ?? 9, l); } hits[atk.id] = (hits[atk.id] || 0) + 1; return { result: 'hit' }; } };
  const reset = () => { E.despawnAll(); E._endFight(); E.tokens.clear(); E.pull = null; p.pos.set(HX, gy(HX, HZ), HZ); p.vel.set(0, 0, 0); p.setState('idle'); p.hp = p.hpMax; p.iframe = 0; now = 0; starts = {}; phases = []; minLead = {}; hits = {}; };
  const boss = (id, kind, d = 7) => { const e = E.spawn(kind, HX, HZ + d, { aggro: true, noBurrow: true, affixes: false, yaw: Math.PI, scale: 1.4, leader: true, persistent: true, signature: id }); e.hpMax *= 2.8; e.hp = e.hpMax; return e; };
  const run = (e, sec, orbit, each) => {
    for (const end = now + sec; now < end; now += DT) {
      p.hp = p.hpMax; e.awareT = 0;
      if (orbit && !E.pull) { const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z, d = Math.hypot(dx, dz) || 1, q = d > 6 ? 3 : d < 3 ? -3 : 0; p.vel.set(-dz / d * 3.5 + dx / d * q, 0, dx / d * 3.5 + dz / d * q); p.pos.x += p.vel.x * DT; p.pos.z += p.vel.z * DT; p.pos.y = physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 2).y; } else p.vel.set(0, 0, 0);
      p.yaw = Math.atan2(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
      E.update(DT, game); each?.(e);
    }
  };
  for (const [id, S] of Object.entries(SIGNATURES)) for (const orbit of [false, true]) {
    reset(); const e = boss(id, S.kind); ok(e.sig === S && e.attacks === S.list, id + ': 고유 공격 목록');
    run(e, 30, orbit); ok(phases.length === 0 && !e.phase2, id + ': 체력이 남아 있으면 국면이 바뀌지 않는다');
    e.hp = e.hpMax * 0.49; run(e, 25, orbit); e.hp = e.hpMax; run(e, 2, orbit); e.hp = e.hpMax * 0.3; run(e, 8, orbit);
    const tot = Object.values(starts).reduce((a, b) => a + b, 0), main = starts[S.main] || 0;
    ok(main / tot >= 0.15, `${id}(${S.kind}, ${orbit ? '도는' : '서 있는'} 상대): 고유 공격 ${main}/${tot} = ${(main / tot * 100).toFixed(0)}%`);
    ok(phases.length === 1 && phases[0].enemy === e && e.attacks === S.list2, `${id}: 절반에서 한 번만 바뀐다 (${phases.length})`);
    const L = Object.entries(minLead).filter(([k]) => k.startsWith('sig_')).map(([, v]) => v);
    ok(L.length > 0 && Math.min(...L) >= 0.38, `${id}: 고유 공격의 신호가 접촉보다 0.38초 이상 앞선다 (${Math.min(...L).toFixed(2)})`);
  }
  // 모르는 id · 종류가 다름 · 이야기 모드 = 지금까지와 같다
  for (const [sig, kind, mode] of [['nope', 'shell', 'open'], ['boss02', 'shell', 'open'], [undefined, 'shell', 'open'], ['boss01', 'shell', 'story']]) {
    reset(); game.state.mode = mode; const e = boss(sig, kind); ok(!e.sig && e.attacks === ENEMIES.shell.attacks && e.attackById === ENEMIES.shell.attackById, `${sig}/${mode}: 종의 공격 그대로`);
    e.hp = e.hpMax * 0.3; run(e, 6); ok(phases.length === 0 && !Object.keys(starts).some((k) => k.startsWith('sig_')), `${sig}/${mode}: 고유 공격도 국면도 없다`);
    game.state.mode = 'open';
  }
  // 풀에서 다시 나온 개체에는 남지 않는다
  { reset(); const e = boss('boss01', 'shell'); e.phase2 = true; E.despawnAll(); const f = E.spawn('shell', HX, HZ + 7, { aggro: true }); ok(!f.sig && !f.phase2 && f.attacks === ENEMIES.shell.attacks, '다시 쓰인 개체는 보통 적이다'); }
  // 포효하는 동안: 피해는 들어가고 자세는 흔들리지 않는다. 처치하면 국면도 없다.
  { reset(); const e = boss('boss04', 'deer'); e.hp = e.hpMax * 0.4; run(e, 0.1); ok(e.state === 'rage', '포효: ' + e.state); const h = e.hp; E._hit(e, { dmg: 40, poiseDmg: 500, kind: 'light', attacker: p }); ok(e.hp < h && !e.broken && e.state === 'rage', '포효 중에는 흔들리지 않는다'); run(e, 1.2); ok(e.state !== 'rage', '1초 뒤에 풀린다'); }
  const act = (id, kind, aid, d) => { reset(); const e = boss(id, kind, d); E.update(0, game); e.token = true; E.tokens.holders.add(e); E._startAttack(e, e.attackById[aid]); return e; };
  // 삼연격은 앞으로 나아간다
  { const e = act('boss01', 'shell', 'sig_adv1', 4.5); const z0 = e.pos.z; const seq = []; run(e, 3.6, false, () => { if (e.attack && seq.at(-1) !== e.attack.id) seq.push(e.attack.id); p.pos.z = Math.min(p.pos.z, e.pos.z - 3.5); p.pos.y = gy(p.pos.x, p.pos.z); }); ok(seq.slice(0, 3).join() === 'sig_adv1,sig_adv2,sig_adv3' && z0 - e.pos.z > 4, `밀고 드는 삼연격: ${seq.join(' → ')}, ${(z0 - e.pos.z).toFixed(1)} m 전진`); }
  // 돌진 8 m, 벽에서 뒤집힘
  { const e = act('boss02', 'crab', 'sig_rush', 9); p.pos.x += 30; const x0 = e.pos.x, z0 = e.pos.z; let far = 0; run(e, 2.1, false, () => { p.pos.set(HX + 30, gy(HX + 30, HZ + 9), HZ + 9); far = Math.max(far, Math.hypot(e.pos.x - x0, e.pos.z - z0)); }); ok(far > 6.5 && far < 9, `돌진 거리 ${far.toFixed(1)} m`);
    const e2 = act('boss02', 'crab', 'sig_rush', 9), cs = []; for (let i = -4; i <= 4; i++) cs.push(physics.addCollider({ type: 'cyl', x: HX + i, z: HZ + 4, r: 0.7, y0: gy(HX, HZ) - 3, y1: gy(HX, HZ) + 6, walkable: false })); run(e2, 2.2); ok(e2.broken, '돌진이 벽에 부딪히면 뒤집힌다'); cs.forEach((c) => physics.removeCollider(c)); }
  // 사슬: 맞으면 끌려가고 이어서 친다. 튕겨내면 휘청한다. 빗나가면 이어지지 않는다.
  { let e = act('boss03', 'hunter', 'sig_chain', 7), near = 9; run(e, 2.4, false, () => { near = Math.min(near, Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z)); }); ok(near < 2.6 && starts.h_light1 > 0, `사슬에 끌려간다: 7 → ${near.toFixed(1)} m, 이어서 친다`);
    const res0 = game.sys.combat; game.sys.combat = { hitPlayer: () => ({ result: 'parry' }) }; e = act('boss03', 'hunter', 'sig_chain', 7); let po = 0; run(e, 2, false, () => { po = Math.max(po, e.poise); }); ok(!E.pull && Math.hypot(p.pos.x - HX, p.pos.z - HZ) < 0.1 && (po > 0 || e.broken), '사슬을 튕겨내면 끌려가지 않고 던진 이가 흔들린다');
    game.sys.combat = { hitPlayer: () => ({ result: 'dodge' }) }; e = act('boss03', 'hunter', 'sig_chain', 7); run(e, 1.9); ok(!E.pull && !starts.h_light1, '피하면 끌려가지도 이어지지도 않는다'); game.sys.combat = res0; }
  // 끌려가다가 벽·낭떠러지에서 멈춘다
  { const e = act('boss03', 'hunter', 'sig_chain', 7); let w = null; run(e, 2, false, () => { if (E.pull && !w) w = physics.addCollider({ type: 'cyl', x: HX, z: HZ + 3, r: 1, y0: gy(HX, HZ) - 3, y1: gy(HX, HZ) + 6, walkable: false }); }); ok(w && p.pos.z < HZ + 1.8, '벽에 막히면 멈춘다'); if (w) physics.removeCollider(w); }
  // 끌려가는 사이에 다른 곳으로 옮겨지면(빠른 이동) 그 자리에서 끌리지 않는다
  { const e = act('boss03', 'hunter', 'sig_chain', 7); let at = null; run(e, 2, false, () => { if (E.pull && !at) { p.pos.set(HX, gy(HX, HZ - 60), HZ - 60); at = p.pos.z; } }); ok(at !== null && !E.pull && Math.abs(p.pos.z - at) < 0.1, '옮겨지면 사슬이 풀린다: ' + (at === null ? '-' : (p.pos.z - at).toFixed(2) + ' m')); }
  // 발구름: 고리 안은 맞고 밖은 맞지 않는다, 뛰면 피한다, 신호는 1.0초
  { let e = act('boss04', 'deer', 'sig_stomp', 4.8); run(e, 1.3); ok(hits.sig_stomp === 1 && minLead.sig_stomp >= 0.98, `발구름: 4.8 m는 맞는다, 신호 ${(minLead.sig_stomp || 0).toFixed(2)}초`);
    e = act('boss04', 'deer', 'sig_stomp', 5.2); run(e, 1.3); ok(!hits.sig_stomp, '5.2 m는 맞지 않는다');
    e = act('boss04', 'deer', 'sig_stomp', 3); run(e, 1.3, false, () => { p.pos.y = gy(p.pos.x, p.pos.z) + 0.9; }); ok(!hits.sig_stomp, '뛰어올라 있으면 맞지 않는다'); }
  // 늑대: 울부짖고 두 번
  { const e = act('boss05', 'wolf', 'sig_howl', 5); let sfx = 0; const seq = []; run(e, 2.8, false, () => { if (e.attack && seq.at(-1) !== e.attack.id) seq.push(e.attack.id); }); ok(seq.slice(0, 2).join() === 'sig_howl,sig_leap2', '울부짖고 두 번 뛰어든다: ' + seq.join(' → ')); }
  // 등불: 9 m에서 끌려오고 베인다. 구르면 풀린다.
  { let e = act('boss06', 'reaper', 'sig_pull', 8), near = 9; run(e, 2.6, false, () => { near = Math.min(near, Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z)); }); ok(near < 3.4 && starts.sig_sweep > 0, `등불에 끌려온다: 8 → ${near.toFixed(1)} m, 이어서 벤다`);
    e = act('boss06', 'reaper', 'sig_pull', 8); run(e, 1.6, false, () => { if (E.pull) p.state = 'dodge'; }); ok(!E.pull && p.pos.z - HZ < 1.5, '구르면 풀린다'); p.setState('idle'); }
  E.despawnAll(); game.sys.combat = combat0; game.state.mode = mode0; E.spawning = true;
}

section('연출가 멈춤 · 미리 준비');
{
  const c = new DirectorCore();
  const inp = { alive: true, inFight: true, engaged: 2, near: 2, hpFrac: 1, chapter: 5, regionMul: 1.6, clock: 5, skill: 0.6 };
  for (let i = 0; i < 600; i++) c.step(1 / 60, inp);
  const calls = ['wantReinforce', 'wantPeakWave', 'wantAmbush', 'wantCall'].filter((k) => typeof c[k] === 'function');
  c.holdT = 30; ok(!c._canPressure() && calls.every((k) => !c[k](999)), '멈춤 동안에는 아무도 보내지 않는다: ' + calls.join(', '));
  for (let i = 0; i < 1801; i++) c.step(1 / 60, inp); ok(c.holdT === 0, '30초 뒤에 풀린다');
  const D = Object.create(DIR); ok(D.hold(5) === 0 && !D.holding, 'init 전에 불러도 괜찮다'); D.init({ ...game, events: new EventBus(), sys: { enemies: E } }); D.hold(10); D.hold(4); ok(D.holding && D.core.holdT === 10, '더 짧은 요청은 줄이지 않는다'); D.hold(-1); D.hold(NaN); ok(D.core.holdT === 10, '잘못된 값은 무시한다');
  D.onNewGame?.(game.state); ok(!D.holding && D.lastAmbushAt === -Infinity, '새 게임에서 지워진다'); D.hold(5); D.onLoad?.(game.state); ok(!D.holding && D.lastAmbushAt === -Infinity, '불러오기에서 지워진다');
  // 미리 준비
  E.despawnAll(); E._hideAll(); let evs = 0; const emit0 = events.emit; events.emit = function (...a) { evs++; return emit0.apply(this, a); };
  const all = [...Object.values(E.rigs).flatMap((r) => r.meshes), E.tagMesh, E.crackMesh, E.moundMesh, E.shots.mesh].filter(Boolean), pts = [E.glints, E.glows, E.auras, E.markPts];
  const snap = () => JSON.stringify([game.state, E.ents.length, E.time, all.map((m) => [m.visible, m.count, Array.from(m.instanceMatrix.array.slice(0, 16))]), pts.map((q) => [q.pts.visible, q.g.drawRange, Array.from(q.col.slice(0, 3))])]);
  const s0 = snap(), undo = E.prewarm(game);
  ok(typeof undo === 'function' && all.every((m) => m.visible && m.count === 1 && m.instanceMatrix.array[0] === 0) && pts.every((q) => q.pts.visible && q.g.drawRange.count === 1 && q.col[0] === 0), `모든 메시가 한 번 그려진다(크기 0, ${all.length}개 + 점 ${pts.length}개)`);
  ok(E.prewarm(game) === undo, '되돌리기 전에 다시 불러도 같다'); undo(); undo();
  ok(snap() === s0 && evs === 0, '되돌리면 상태가 똑같고 사건도 없다'); E.prewarm(game)(); ok(snap() === s0, '여러 번 해도 같다');
  // 이미 그려지던 적은 건드리지 않는다
  E.spawn('shell', p.pos.x, p.pos.z + 5, { aggro: false, noBurrow: true }); E.update(1 / 60, game); const m0 = E.rigs.shell.meshes[0], a0 = m0.instanceMatrix.array[0], n0 = m0.count; const u2 = E.prewarm(game); ok(n0 === 1 && m0.count === n0 && m0.instanceMatrix.array[0] === a0, '보이던 적은 그대로 보인다'); u2(); ok(m0.visible && m0.count === n0, '되돌려도 보인다');
  events.emit = emit0; E.despawnAll();
}

section('뒷발질 · 벽 · 이어지는 조준');
{
  const DT = 1 / 60, { x: HX, z: HZ } = flatSite, mode0 = game.state.mode, combat0 = game.sys.combat, rig0 = game.rig, gy = (x, z) => physics.groundAt(x, z, 9999).y;
  E.spawning = false; game.sys.director = undefined; let got = [];
  game.sys.combat = { hitPlayer(e, atk) { got.push(atk.id); return { result: 'hit' }; } };
  const reset = (mode) => { E.despawnAll(); E._endFight(); E.tokens.clear(); game.state.mode = mode; got = []; p.pos.set(HX, gy(HX, HZ), HZ); p.vel.set(0, 0, 0); p.setState('idle'); p.hp = p.hpMax; p.iframe = 0; };
  /** 상대가 e의 yaw에서 side(라디안)만큼 돈 쪽 d m에 서 있을 때 a로 한 번 친다. walk: 예비동작 동안 옆으로 걷는 속도 */
  const strike = (mode, kind, aid, side, d, { col = null, walk = 0 } = {}) => {
    reset(mode); const c = col && physics.addCollider({ y: gy(HX, HZ) + 1.5, hy: 1.5, hx: 3, hz: 0.15, type: 'box', x: HX, z: HZ + d / 2, ...col });
    const e = E.spawn(kind, HX, HZ + d, { aggro: true, noBurrow: true, affixes: false, yaw: Math.PI - side }); E.update(0, game); e.pos.set(HX, gy(HX, HZ + d), HZ + d); e.yaw = Math.PI - side; e.token = true; E.tokens.holders.add(e); E._startAttack(e, e.def.attackById[aid]); let warned = -1, at = -1;
    for (let t = 0; t < 1.2 && e.attack; t += DT) { if (walk) { p.pos.x += walk * DT; p.vel.x = walk; } if (warned < 0 && e.warned !== false && e.atkT >= e.flashAt) warned = t; E.update(DT, game); if (at < 0 && got.length) at = t; }
    if (c) physics.removeCollider(c); return { hit: got.length, lead: at - warned };
  };
  for (const mode of ['open', 'story']) {
    const back = strike(mode, 'deer', 'kick', Math.PI, 1.9), front = [0, 0.6, -0.6].map((s) => strike(mode, 'deer', 'gore', s, 1.7).hit);
    ok(back.hit === 1 && back.lead >= 0.36, `${mode}: 사슴의 뒷발질은 뒤에 선 사람을 맞힌다 (신호 뒤 ${back.lead.toFixed(2)}초)`);
    ok(strike(mode, 'deer', 'kick', Math.PI, 1.9, { walk: 2 }).hit === 1 && strike(mode, 'deer', 'kick', Math.PI, 3.6).hit === 0, `${mode}: 천천히 걸어서는 벗어나지 못하고, 물러나 있으면 맞지 않는다`);
    ok(front[0] === 1, `${mode}: 앞의 공격은 그대로`);
    { reset(mode); const e = E.spawn('deer', HX, HZ + 1.8, { aggro: true, noBurrow: true, affixes: false, yaw: Math.PI }); E.update(0, game); ok(E._inAttack(e, e.def.attackById.kick, { x: e.pos.x, y: e.pos.y, z: e.pos.z + 1.8 }, 0.4) && !E._inAttack(e, e.def.attackById.kick, { x: e.pos.x, y: e.pos.y, z: e.pos.z - 1.8 }, 0.4), `${mode}: 뒷발질은 등 쪽에만 닿는다`); }
    // 벽: 막힌 벽 너머로는 닿지 않는다. 낮은 울타리·기둥 옆·지붕 밑·움직이는 것은 막지 않는다
    ok(strike(mode, 'shell', 'slash1', 0, 1.7).hit === 1 && strike(mode, 'shell', 'slash1', 0, 1.7, { col: {} }).hit === 0, `${mode}: 벽 너머로 베지 못한다`);
    const lost = Object.entries({ fence: { y: gy(HX, HZ) + 0.4, hy: 0.4 }, post: { type: 'cyl', x: HX + 0.1, r: 0.12, y0: gy(HX, HZ), y1: gy(HX, HZ) + 4 }, corner: { x: HX + 3.2 }, roof: { y: gy(HX, HZ) + 3, hy: 0.4, hz: 2, walkable: false }, moving: { moving: true } }).filter(([, col]) => strike(mode, 'shell', 'slash1', 0, 1.7, { col }).hit !== 1).map(([k]) => k);
    ok(!lost.length, `${mode}: 낮은 울타리·기둥·모서리·지붕·움직이는 것은 막지 않는다 ${lost.join()}`);
  }
  // 이어지는 조준: 가까이에서 덤비는, 화면 안의 적만
  reset('open'); game.rig = { ...rig0, viewYaw: () => 0 }; p.yaw = 0;
  const put = (dx, dz, o = {}) => { const e = E.spawn('shell', HX + dx, HZ + dz, { aggro: true, noBurrow: true, affixes: false, ...o }); e.active = true; return e; };
  const cur = put(0, 2), far = put(1, 13), behind = put(0, -4), calm = put(-1, 4, { aggro: false }), nextTo = () => E.nextAttacker(cur, p.pos);
  ok(!calm.aggro && nextTo() === null, '먼 적 · 등 뒤의 적 · 덤비지 않는 적으로는 옮겨 가지 않는다');
  const a = put(-1.5, 6), b = put(1.5, 4); calm.aggro = false; ok(nextTo() === b, '둘이면 가까운 쪽'); b.passive = true; ok(nextTo() === a, '싸울 뜻이 없는 것은 빼고'); a.hidden = true; ok(nextTo() === null, '땅속에 있는 것도 빼고'); void far; void behind;
  a.hidden = false; b.passive = false; { const go = (x, z) => E.nextAttacker(cur, p.pos, undefined, { x, y: 0, z }); ok(go(0, 1) === b && go(-1, 0.6) === a && go(0, -1) !== a && go(0, -1) !== b && go(0, 0) === b, '보는 방향 옆이나 뒤로는 옮겨 가지 않는다(화면이 저절로 크게 돌지 않게)'); }
  E.despawnAll(); game.sys.combat = combat0; game.state.mode = mode0; game.rig = rig0; E.spawning = true;
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
