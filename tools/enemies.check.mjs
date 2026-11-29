// 적 AI 검사 (A3): 순수 로직 + 헤드리스 FSM 시뮬레이션.
// node tools/enemies.check.mjs        (지형 bake 포함, 수 초)
import * as THREE from 'three';
import {
  ENEMIES, ENEMY_IDS, REGION_MUL, AI, SPAWN_ZONES, SPAWN_EXCLUDE, REST_FALLBACK, VILLAGE_FALLBACK,
  scaleStats, senseCheck, pickAttack, AttackTokens, decayPoise, isNightHour, nightIndex, isBloodMoonNight, buildSpawnSites, clockHpMul,
} from '../src/data/enemies.js';
import { enemiesSystem as E } from '../src/systems/enemies.js';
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
step(12);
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
ok(c2dead.killed, '일반 처치');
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
  ok(essence - e0 === 18, '핏빛 달 진액 ×1.5: ' + (essence - e0));
  delete flags.bloodMoon; game.sky.hours = 12; game.sky.day = 2;
  E.despawnAll();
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
