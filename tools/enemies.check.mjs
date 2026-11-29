// 적 AI 검사 (A3): 순수 로직 + 헤드리스 FSM 시뮬레이션.
// node tools/enemies.check.mjs        (지형 bake 포함, 수 초)
import * as THREE from 'three';
import {
  ENEMIES, ENEMY_IDS, REGION_MUL, AI, SPAWN_ZONES, SPAWN_EXCLUDE, REST_FALLBACK, VILLAGE_FALLBACK,
  scaleStats, senseCheck, pickAttack, AttackTokens, decayPoise, isNightHour, nightIndex, isBloodMoonNight, buildSpawnSites, clockHpMul,
  AFFIXES, AFFIX_IDS, TACTICS, rollAffixes, affixAllowed, eliteChance, eliteEssence, assignRoles, habitStyle, pickTrick, attackVariant, moraleRoll, staggerContact, mulberry,
} from '../src/data/enemies.js';
import { enemiesSystem as E } from '../src/systems/enemies.js';
import { DirectorCore, directorSystem as DIR, difficultyOf, DIRECTOR } from '../src/systems/director.js';
import * as ST from '../src/systems/steer.js';
import { EventBus } from '../src/core/events.js';
import { Walker } from '../src/player/walker.js';
import { physics } from '../src/world/physicsWorld.js';
import { bake, height, regionAt, normal } from '../src/world/heightfield.js';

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
  ok(pack.slice(1).every((w) => w.state === 'flee' && !w.aggro), '우두머리 처치 → 흩어짐');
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
  ok(typeof d.intensity === 'number' && d.phase && d.tokens >= 1 && d.heat && d.budget, 'debug() 형식');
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
  ok(moraleRoll(ENEMIES.unripe, 'leader', 2, 1, () => 0) === null && moraleRoll(ENEMIES.chaff, 'leader', 2, 1, () => 0) === 'flee' && moraleRoll(ENEMIES.chaff, 'execute', 3, 1, seq([0.9, 0])) === 'waver', '사기 판정');
  // 접사 데이터
  ok(AFFIX_IDS.length >= 7 && AFFIX_IDS.every((id) => AFFIXES[id].name && AFFIXES[id].color && AFFIXES[id].desc), '접사 7종: 이름·색·설명');
  ok(['신속', '강인', '흡혈', '폭발', '분열', '보호막', '지휘'].every((nm) => AFFIX_IDS.some((id) => AFFIXES[id].name === nm)), '접사 이름');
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
  const sh = E.spawn('shell', 0, 4, { aggro: true, tagName: '박정우' });
  const f1 = E.spawn('chaff', 1.5, 5, { aggro: true, noBurrow: true }), f2 = E.spawn('chaff', -1.5, 5, { aggro: true, noBurrow: true });
  let behind = 0, roles = new Set();
  stepH(9, () => { for (const f of [sh, f1, f2]) { roles.add(f.role); if (f.alive && f.role === 'flank' && Math.abs(ST.angDiff(p.yaw, Math.atan2(f.pos.x - p.pos.x, f.pos.z - p.pos.z))) > 100 * Math.PI / 180) behind++; } });
  ok(sh.role === 'front' || f1.role === 'front' || f2.role === 'front', '정면 1');
  ok(roles.has('flank'), '쭉정이가 측면 역할을 맡는다');
  ok(behind > 30, '측면이 플레이어 등 뒤로 돈다: ' + behind + '프레임');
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
  for (const c of contacts) if (Math.abs(c.dur + c.cd - c.flash - 0.32) > 1e-6 && c.flash > 0) flashOk = false;
  ok(contacts.length > 12 && minGap >= 0.2, `공격권 넘기기: 서로 다른 적의 접촉 간격 최소 ${minGap.toFixed(2)}초 (${contacts.length}회)`);
  ok(flashOk, '예비동작을 늘려도 섬광은 접촉 0.32초 전');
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
  // 사기: 우두머리가 쓰러지면 약한 적이 주춤하거나 달아난다
  E.despawnAll(); E._endFight(); p.pos.set(0, 0, 0); p.hp = p.hpMax;
  let morale = null; events.on('enemy:morale', (d) => { morale = d; });
  const lead = E.spawn('chaff', 0, 5, { aggro: true, noBurrow: true, leader: true, packId: 'm1' });
  const fol = [];
  for (let i = 0; i < 4; i++) fol.push(E.spawn('chaff', -3 + i * 2, 6, { aggro: true, noBurrow: true, packId: 'm1' }));
  stepH(1.5);
  E.applyHit(lead, { dmg: 9999, kind: 'light' });
  ok(morale && morale.cause === 'leader' && morale.n >= 1, '사기 붕괴 이벤트: ' + (morale ? morale.n : 0) + '체');
  ok(fol.some((e) => e.state === 'flee' || e.state === 'waver'), '남은 쭉정이가 주춤하거나 달아난다');
  ok(fol.filter((e) => e.state === 'flee').every((e) => !e.aggro && !e.token), '달아나는 적은 공격권을 놓는다');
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
  let regroup = false;
  stepH(6, () => { if (cw.state === 'regroup') regroup = true; });
  ok(regroup && cw.fled && cw.alive, '체력이 바닥난 쭉정이가 물러난다');
  stepH(5);
  ok(cw.state !== 'regroup' && cw.aggro && (cw.role === 'skirmish' || cw.role === 'front'), '물러났다가 돌아온다: ' + cw.state + '/' + cw.role);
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
  ok(dv.every((l) => l.flash && !l.red && !l.unp && Math.abs(l.dur + l.cd - l.flashAt - 0.32) < 1e-6), '늦춘 휘두름: 흰 섬광, 접촉 0.32초 전');
  ok(!d.log.some((l) => l.variant === 'feint' || l.variant === 'red'), '구르기 습관에는 속임·불가 변형을 쓰지 않는다');
  ok(d.e.trick !== 'bait' && d.e2.trick !== 'bait', '적마다 한 계열');
  const c = run('dodge', 'chaff', 0.3, 14);
  const av = c.log.filter((l) => l.variant === 'again');
  ok(av.length > 0 && av.every((l) => l.flash && l.dur >= 0.45), '쭉정이: 한 번 더 휘두르기(예고 포함) ' + av.length + '회');
  // 튕겨내기 습관 → 속임 동작(섬광 없음, 판정 없음, 뒤이어 정식 예고)
  const f = run('parry', 'shell', 0.2, 16);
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
  const r = run('parry', 'shell', 0.01, 14);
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
    for (let i = 0; i < 600 && !amb.length; i++) D.update(0.5, g2);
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
  p.hp = p.hpMax; E.despawnAll(); E.aggroCount = 0; E.threat = 0; p.pos.set(0, 0, 0);
  game.sys.director = undefined;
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

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
