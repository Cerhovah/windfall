// 살아 있는 들판의 시뮬레이션(화면 없음): 들판의 사건, 샛길 조우, 게시판 의뢰의 규칙.
//   1) 들판의 사건: 열 시간을 돌아다니며 때·자리·벌어지지 않는 때·사라짐·모드 관문·저장을 본다
//   2) 샛길: 자리 수와 내용 비율, 결정성, 지역 2의 조우 빈도, 지역 0 밤의 쭉정이 비율
//   3) 무리가 없는 자리는 적을 부르지 않는다. 채집 더미와 꾸러미는 한 번 주면 정해진 날 뒤에 돌아온다
//   4) 의뢰: 레벨에 맞는 장소, 옛 저장의 받은 의뢰, 바뀐 처치 표, 들판의 사건 의뢰
// node --import ./tools/_nocss.mjs tools/worldevents.sim.mjs
import './_seed.mjs'; // seeded Math.random: must stay the first import
import * as THREE from 'three';
import { bake, height, regionAt, owRoads } from '../src/world/heightfield.js';
import { EventBus } from '../src/core/events.js';
import { mulberry32 } from '../src/core/noise.js';
import { worldEventsSystem, WORLD_EVENTS, EVENT_KINDS, HUNTS, GUARDS, eventSpotFail, eventReward } from '../src/systems/worldEvents.js';
import { roadsideSystem, roadsidePoints, trailEdges, huntFoes, wakeDist, ROADSIDE, TRAIL_MIX } from '../src/systems/roadside.js';
import { bountiesSystem } from '../src/systems/bounties.js';
import { BOARDS, KILL_POOL, LEVEL_AHEAD, SLOTS, makeBounty, bountyReward } from '../src/data/bounties.js';
import { ENEMIES, SPAWN_ZONES, VILLAGE_FALLBACK, REST_FALLBACK, zoneTable, groupSize, openGroupCap, isNightHour } from '../src/data/enemies.js';
import { POIS, POI_BY_ID, REGION_LEVEL } from '../src/data/pois.js';
import { VILLAGE_DEFS } from '../src/data/villages.js';
import { BOSSES } from '../src/data/bosses.js';
import { BEACONS } from '../src/data/landmarks.js';
import { CACHES } from '../src/data/loot.js';
import { SITES } from '../src/systems/restSites.js';

let pass = 0, fail = 0;
const ok = (c, msg) => { if (c) pass++; else { fail++; console.log('  FAIL', msg); } };
const section = (s) => console.log('\n== ' + s);
bake();
const native = (k, r) => (ENEMIES[k]?.regions || []).includes(r) || (ENEMIES[k]?.openRegions || []).includes(r);
const regionOf = (x, z) => (Math.hypot(x, z) < 215 ? 5 : regionAt(x, z));
const inVillage = (x, z, pad = 20) => VILLAGE_FALLBACK.some((v) => Math.hypot(x - v.x, z - v.z) < v.r + pad);

/** 장소 빛기둥(pois)과 같은 모양의 재료: 사건의 빛기둥이 이것을 빌린다 */
function beams() {
  const G = new THREE.CylinderGeometry(0.55, 1, 1, 6, 8, true); G.translate(0, 0.5, 0);
  G.setAttribute('color', new THREE.BufferAttribute(new Float32Array(G.attributes.position.count * 4).fill(1), 4)); G.setAttribute('aK', new THREE.InstancedBufferAttribute(new Float32Array(47), 1));
  return new THREE.InstancedMesh(G, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.62, forceSinglePass: true, side: THREE.DoubleSide }), 47);
}
/** 화면 없는 들판 하나. 적·전리품·HUD는 부른 것만 적어 둔다. */
function field(mode = 'open', level = 8) {
  const events = new EventBus(), log = { cue: [], marker: [], hold: [], spawn: [], loot: [], items: [], coin: 0, xp: 0 };
  const flags = {};
  const g = {
    events, time: 0, mode: 'play', scene: new THREE.Scene(), interior: null, cutsceneDepth: 0, physics: { interior: false }, ui: { modalOpen: false, toast() {} }, audio: { sfx() {} },
    sky: { day: 1, hours: 12 }, state: { mode, ripen: level, items: {}, flags }, flag: (k) => flags[k], setFlag(k, v = true) { flags[k] = v; }, log, its: [],
    addInteractable(it) { this.its.push(it); }, player: { pos: new THREE.Vector3(-300, 0, 420), state: 'idle' },
  };
  let n = 0;
  const ents = [];
  g.sys = {
    director: { lastAmbushAt: -Infinity, hold(s) { log.hold.push([g.time, s]); } },
    enemies: {
      aggroCount: 0, ents, room: () => true, kindRoom(k) { return this.room(k); },
      spawn(kind, x, z, o) { const e = { id: ++n, kind, inUse: true, alive: true, aggro: false, isElite: !!o.elite, pos: { x, y: 0, z }, o }; ents.push(e); log.spawn.push({ t: g.time, kind, x, z, o }); return e; },
      despawn(e) { e.inUse = false; e.alive = false; const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
      kill(e) { e.alive = false; e.inUse = false; const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); events.emit('enemy:dead', { enemy: e, kind: e.kind, elite: e.isElite, pos: e.pos }); },
      wipe() { for (const e of ents) { e.inUse = false; e.alive = false; } ents.length = 0; }, // 쉬기: 적 시스템이 모든 적을 말없이 거둔다
      sites: [],
    },
    loot: { drops: [], _spawn(d, x, y, z) { const o = { on: true, cache: d.cache || null, x, y, z, tx: x, ty: y, tz: z, tier: d.tier }; this.drops.push(o); return o; } },
    hud: { markers: new Map(), setMarker(id, m) { log.marker.push([id, m]); if (m) this.markers.set(id, m); else this.markers.delete(id); }, cue(t, o) { log.cue.push([t, o]); }, loot(o) { log.loot.push(o); } },
    stats: { addEssence(v) { log.xp += v; }, addSalt(v) { log.coin += v; } },
    items: { addItem(id, k) { log.items.push([id, k]); g.state.items[id] = (g.state.items[id] || 0) + k; return true; }, addCharmShard: () => ({ ok: true }) },
    pois: { trial: null, beams: beams() },
  };
  return g;
}
const attach = (g, sys, name) => { const S = Object.create(sys); g.sys[name] = S; S.init(g); return S; };

// ================================================================== 1. 들판의 사건
section('들판의 사건: 들판에서 열 시간');
{
  for (let r = 0; r < 6; r++) {
    for (const [lead, pack] of HUNTS[r]) ok([lead, ...pack.map((q) => q[0])].every((k) => native(k, r)) && pack.reduce((a, q) => a + q[1], 1) <= 3, `지역 ${r} 정예 사냥(${lead})은 그 지역의 셋까지`);
    ok(GUARDS[r].every(([k]) => native(k, r)) && GUARDS[r].reduce((a, q) => a + q[1], 0) <= 3, `지역 ${r} 보급을 지키는 무리`);
    ok(eventReward('hunt', r).xp < bountyReward('vista', r).xp + 1 && eventReward('supply', r).items.every(([id]) => typeof id === 'string'), `지역 ${r} 보상은 전망 의뢰를 넘지 않는다`);
  }
  /** 한 사람이 hours시간 돌아다닌다: 들판을 뛰고, 가끔 마을·실내·보스전·싸움·매복을 겪고, 사건의 절반은 찾아가고 절반은 지나친다. */
  function wander(mode, level, hours, seed, setup) {
    const g = field(mode, level), rng = mulberry32(seed), p = g.player, DT = 0.25, S = Object.create(worldEventsSystem);
    S.rng = rng; g.sys.worldEvents = S; S.init(g); setup?.(g);
    const R = { starts: [], done: 0, expire: 0, lives: [], afield: 0, bad: [], over: 0, during: 0 };
    let goal = null, mood = null, go = false, lastField = 0, begun = 0;
    g.events.on('worldEvent:start', (e) => {
      const d = Math.hypot(e.x - p.pos.x, e.z - p.pos.z), why = [];
      if (level < WORLD_EVENTS.level) why.push('level'); if (g.sys.bosses?.active) why.push('boss'); if (g.interior) why.push('interior');
      if (inVillage(p.pos.x, p.pos.z)) why.push('village'); if (g.sys.enemies.aggroCount) why.push('fight');
      if (g.time - g.sys.director.lastAmbushAt < 30) why.push('ambush'); if (d < 150 || d > 350) why.push('distance ' + d.toFixed(0));
      const f = eventSpotFail(e.x, e.z, level); if (f) why.push('spot ' + f);
      if (e.kind === 'reaper' && !isNightHour(g.sky.hours)) why.push('reaper by day');
      const h = g.log.hold[g.log.hold.length - 1]; if (!h || h[0] !== g.time || h[1] !== 30) why.push('hold');
      if (why.length) R.bad.push(why.join('+'));
      R.starts.push({ t: g.time, field: R.afield - lastField, kind: e.kind, d }); lastField = R.afield; begun = g.time; go = rng() < 0.5;
    });
    g.events.on('worldEvent:done', () => { R.done++; R.lives.push(g.time - begun); });
    g.events.on('worldEvent:expire', () => { R.expire++; R.lives.push(g.time - begun); if (g.time - begun < 299) R.bad.push('early expiry'); });
    for (let i = 0; i < hours * 3600 / DT; i++) {
      g.time += DT; g.sky.hours = (12 + g.time / 100) % 24; // 하루 40분
      // 딴일: 6분에 한 번쯤 마을·실내·보스·싸움·매복·메뉴
      if (!mood && rng() < DT / 200) {
        const k = ['village', 'interior', 'boss', 'fight', 'ambush', 'menu', 'dead'][Math.floor(rng() * 7)];
        mood = { k, t: 15 + rng() * 60 };
        if (k === 'village') { const v = VILLAGE_FALLBACK[Math.floor(rng() * 5)]; p.pos.set(v.x, 0, v.z); }
        if (k === 'interior') { g.interior = {}; g.physics.interior = true; g.events.emit('interior', { on: true }); }
        if (k === 'boss') g.sys.bosses = { active: {} };
        if (k === 'fight') g.sys.enemies.aggroCount = 3;
        if (k === 'ambush') { g.sys.director.lastAmbushAt = g.time; mood.t = 5; }
        if (k === 'menu') g.ui.modalOpen = true;
        if (k === 'dead') p.state = 'dead';
      }
      if (mood && (mood.t -= DT) <= 0) {
        if (mood.k === 'interior') { g.interior = null; g.physics.interior = false; g.events.emit('interior', { on: false }); }
        g.sys.bosses = null; g.sys.enemies.aggroCount = 0; g.ui.modalOpen = false; if (p.state === 'dead') { p.state = 'idle'; g.events.emit('player:revive', {}); }
        mood = null;
      }
      const out = !g.interior && !g.sys.bosses?.active && !g.ui.modalOpen && p.state !== 'dead' && !inVillage(p.pos.x, p.pos.z);
      if (out) R.afield += DT;
      // 걸음
      const E = S.current();
      if (!mood || ['village', 'fight', 'ambush'].includes(mood.k)) {
        if (!goal || Math.hypot(goal.x - p.pos.x, goal.z - p.pos.z) < 5) { for (let k = 0; k < 30; k++) { const a = rng() * 6.28, d = rng() * 900; goal = { x: Math.cos(a) * d, z: Math.sin(a) * d }; if (height(goal.x, goal.z) > 1.5) break; } }
        const T = E && go ? E : goal, d = Math.hypot(T.x - p.pos.x, T.z - p.pos.z) || 1, v = Math.min(d, 5.5 * DT);
        p.pos.x += (T.x - p.pos.x) / d * v; p.pos.z += (T.z - p.pos.z) / d * v; p.pos.y = Math.max(0, height(p.pos.x, p.pos.z));
        if (E && go && d < 12) for (const e of g.sys.enemies.ents.slice()) if (rng() < DT / 6) g.sys.enemies.kill(e);
      }
      for (const e of g.sys.enemies.ents) e.aggro = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) < 18;
      S.update(DT, g);
      if (S.ev) R.during += DT;
      if (S.ev && S.ev.left < -WORLD_EVENTS.grace - 1) R.over++;
    }
    R.g = g; R.S = S; R.hours = hours; R.fieldH = R.afield / 3600;
    return R;
  }
  const A = wander('open', 14, 14, 71), gaps = A.starts.slice(1).map((s) => s.field), per = A.starts.length / A.fieldH;
  const kinds = {}; for (const s of A.starts) kinds[s.kind] = (kinds[s.kind] || 0) + 1;
  console.log(`  들판에서 ${A.fieldH.toFixed(1)}시간: 사건 ${A.starts.length}개(시간당 ${per.toFixed(1)}) ${JSON.stringify(kinds)}, 끝낸 것 ${A.done}, 사라진 것 ${A.expire}`);
  console.log(`  사이(들판 시간) ${(Math.min(...gaps) / 60).toFixed(1)}~${(Math.max(...gaps) / 60).toFixed(1)}분, 거리 ${Math.min(...A.starts.map((s) => s.d)).toFixed(0)}~${Math.max(...A.starts.map((s) => s.d)).toFixed(0)} m, 가장 오래 간 것 ${Math.max(...A.lives).toFixed(0)}초`);
  ok(A.fieldH >= 10, `들판에서 열 시간 넘게 (${A.fieldH.toFixed(1)})`);
  ok(per >= 6 && per <= 10, `들판 한 시간에 6~10개 (${per.toFixed(1)})`);
  ok(Math.min(...gaps) >= 355 && Math.max(...gaps) <= 9 * 60 + 90, '6~9분에 하나(싸움이 길면 조금 밀린다)');
  ok(A.bad.length === 0, `벌어지면 안 되는 때와 자리: ${A.bad.slice(0, 5).join(' / ') || '없음'}`);
  ok(A.done + A.expire >= A.starts.length - 1 && A.done > 10 && A.expire > 10, '시작한 것은 모두 끝나거나 사라진다');
  ok(Math.max(...A.lives) <= WORLD_EVENTS.life + WORLD_EVENTS.grace + 1 && A.over === 0, '5분이 지나면 사라진다(싸우는 중이면 1분 더)');
  ok(Object.keys(EVENT_KINDS).every((k) => kinds[k] > 3), '세 종류가 고루 나온다');
  ok(!('worldEvents' in A.g.state) && !JSON.stringify(A.g.state).includes('worldEvent') && Object.keys(A.g.state).sort().join() === 'flags,items,mode,ripen', '저장할 상태에 아무것도 남기지 않는다');
  ok(A.g.log.marker.every(([id]) => id === 'worldEvent') && A.g.log.cue.length > 0, "제 표식만 쓴다('다음' 안내의 표식은 건드리지 않는다)");
  const names = A.g.scene.children.filter((c) => c.name === 'poi-worldEvent');
  ok(names.length === 1 && A.g.scene.children.length === 1 && names[0].count === 1 && names[0].material === A.g.sys.pois.beams.material && names[0].material.forceSinglePass, `그리는 것은 메시 하나, 재질은 장소 빛기둥의 것 (${A.g.scene.children.length})`);
  ok(A.g.sys.loot.drops.length === 0, '전리품 풀은 쓰지 않는다(빈 풀을 켜면 그리기가 셋 더 든다)');
  // 관문
  const story = wander('story', 14, 2, 72); ok(story.starts.length === 0 && story.g.log.marker.length === 0 && story.g.log.spawn.length === 0, '이야기 모드에서는 아무 일도 없다');
  const low = wander('open', 2, 2, 73); ok(low.starts.length === 0, '레벨 3 전에는 없다');
  const grace = wander('open', 10, 6, 74, (g) => g.setFlag('enemies.noElite')); ok(grace.starts.length > 20 && grace.starts.every((s) => s.kind !== 'reaper'), '첫 밤의 유예 동안에는 거둠이가 나오지 않는다');
  // 레벨에 버거운 지역에는 서지 않는다
  const L4 = wander('open', 4, 4, 75); ok(L4.starts.length > 5 && L4.bad.length === 0, '레벨 4: 사건이 서는 곳의 권장 레벨은 6까지');
}
{ // 사건 하나하나
  const run = (kind, f) => { const g = field('open', 10), S = attach(g, worldEventsSystem, 'worldEvents'); const at = { x: 0, z: 0 }; for (let a = 0; a < 400; a++) { at.x = -300 + Math.cos(a) * (100 + a); at.z = 420 + Math.sin(a) * (100 + a); if (!eventSpotFail(at.x, at.z, 10)) break; } const E = S.start(kind, at); f(g, S, E, (sec) => { for (let i = 0; i < sec / 0.1; i++) { g.time += 0.1; S.update(0.1, g); } }); return g; };
  const put = (g, E, d) => g.player.pos.set(E.x + d, height(E.x + d, E.z), E.z);
  run('hunt', (g, S, E, tick) => {
    put(g, E, 200); tick(2); ok(g.log.spawn.length === 0, '멀리 있으면 적을 세우지 않는다');
    put(g, E, 60); tick(1); const L = g.sys.enemies.ents.slice(); ok(L.length >= 2 && L[0].o.elite === true && L.filter((e) => e.o.elite).length === 1, `정예 사냥: 정예 하나와 졸개 (${L.map((e) => e.kind).join('+')})`);
    put(g, E, 200); tick(1); ok(g.sys.enemies.ents.length === 0, '떠나면 거둔다');
    put(g, E, 60); tick(1); const M = g.sys.enemies.ents.slice(); g.sys.enemies.kill(M[1]); put(g, E, 200); tick(1); put(g, E, 60); tick(1);
    ok(g.sys.enemies.ents.length === L.length - 1, '이미 쓰러뜨린 졸개는 다시 나오지 않는다');
    g.sys.enemies.kill(g.sys.enemies.ents.find((e) => e.o.elite)); ok(!S.ev && g.log.xp > 0 && g.log.coin > 0 && g.sys.hud.markers.size === 0, '정예가 쓰러지면 끝나고 보상이 들어온다');
    ok(g.sys.enemies.ents.length === L.length - 2 || g.sys.enemies.ents.length === 0, '남은 졸개는 들판에 남는다'); put(g, E, 300); tick(3); ok(g.sys.enemies.ents.length === 0, '남은 졸개도 멀어지면 거둔다');
  });
  run('supply', (g, S, E, tick) => {
    const top = () => { const P = S.beam.geometry.attributes.position; return P.getY(P.count - 1); }; // 꾸러미의 꼭짓점 하나
    ok(E.h > 50 && top() > 50, '보급은 하늘에서 내려온다'); put(g, E, 1); tick(1); ok(S.ev === E, '내려앉기 전에는 줍지 못한다');
    put(g, E, 60); tick(8); ok(E.h === 0 && top() > 0 && top() < 1.3 && S.beam.visible, '땅에 내려앉는다'); put(g, E, 2); tick(0.2);
    ok(!S.ev && g.log.items.length === 2 && !S.beam.visible, `주우면 끝난다 (${g.log.items.map((q) => q.join(' ')).join(', ')})`);
  });
  run('reaper', (g, S, E, tick) => {
    put(g, E, 50); tick(1); const e = g.sys.enemies.ents[0]; ok(g.sys.enemies.ents.length === 1 && e.kind === 'reaper', '거둠이 하나가 지킨다');
    g.sys.enemies.kill(e); ok(S.ev === E, '거둠이가 쓰러져도 꾸러미가 남아 있다'); put(g, E, 1); tick(0.2); ok(!S.ev, '꾸러미를 주우면 끝난다');
  });
  run('hunt', (g, S, E, tick) => {
    g.sys.enemies.room = (k) => k !== E.hunt[0]; put(g, E, 60); tick(3); ok(g.log.spawn.length === 0, '한 화면의 종류 수가 꽉 찼으면 정예가 설 때까지 기다린다');
    g.sys.enemies.room = () => true; tick(1); ok(g.sys.enemies.ents.some((e) => e.o.elite), '자리가 나면 선다');
    S.onLoad(g.state); ok(!S.ev && g.sys.enemies.ents.length === 0 && g.sys.hud.markers.size === 0 && S.wait >= 360, '불러오면 사건은 사라지고 때를 새로 잰다');
  });
  // 가까운 쉼터에서 쉬고 돌아온다: 적 시스템이 적을 모두 거두므로 다시 서야 한다(아니면 정예 사냥을 끝낼 수 없다)
  for (const kind of ['hunt', 'supply', 'reaper']) run(kind, (g, S, E, tick) => {
    tick(8); put(g, E, 60); tick(1); const n = g.sys.enemies.ents.length; put(g, E, 110); tick(1); g.sys.enemies.wipe(); g.events.emit('rest', {}); g.events.emit('enemy:respawn', {}); tick(1);
    ok(S.ev === E && g.sys.enemies.ents.length === 0, `${kind}: 쉰 자리(110 m)에서는 서지 않는다`); put(g, E, 60); tick(1);
    ok(n > 0 && g.sys.enemies.ents.length === n && (kind !== 'hunt' || g.sys.enemies.ents.some((e) => e.o.elite)), `${kind}: 쉬고 돌아오면 다시 서 있다 (${g.sys.enemies.ents.length} / ${n})`);
    for (const e of g.sys.enemies.ents.slice()) if (kind !== 'hunt' || !e.o.elite) g.sys.enemies.kill(e);
    g.sys.enemies.wipe(); tick(1); ok(g.sys.enemies.ents.length === (kind === 'hunt' ? 1 : 0), `${kind}: 쓰러뜨린 것은 쉬어도 돌아오지 않는다`);
  });
  // 시간이 다 되었을 때: 손을 댄 사람은 1분 더, 곁에 서 있기만 한 사람은 그대로 끝
  run('supply', (g, S, E, tick) => { put(g, E, 40); tick(1); for (const e of g.sys.enemies.ents.slice()) g.sys.enemies.kill(e); E.left = 0.5; tick(3); ok(S.ev === E, '지키던 무리를 쓰러뜨리고 꾸러미로 가는 동안에는 사라지지 않는다'); tick(WORLD_EVENTS.grace + 1); ok(!S.ev, '그래도 1분이 지나면 사라진다'); });
  run('supply', (g, S, E, tick) => { put(g, E, 40); tick(1); E.left = 0.5; tick(2); ok(!S.ev, '손대지 않았으면 5분에 사라진다'); });
  // 빛기둥 메시: 가까이 가면 빛기둥만 옅어지고 꾸러미는 또렷하다. 정예 사냥에는 꾸러미가 없다
  const aK = (S) => S.beam.geometry.attributes.aK.array, gemSize = (S) => { const P = S.beam.geometry.attributes.position; let m = 0; for (let i = P.count - 24; i < P.count; i++) m = Math.max(m, Math.hypot(P.getX(i), P.getZ(i))); return m; };
  run('supply', (g, S, E, tick) => { put(g, E, 100); tick(8); const far = aK(S)[0]; put(g, E, 8); tick(0.5); ok(far > 0.9 && aK(S)[0] < 0.2 && aK(S).at(-1) > 1 && gemSize(S) > 0.2, `곁에서는 빛기둥만 옅다 (${far.toFixed(2)} → ${aK(S)[0].toFixed(2)}, 꾸러미 ${aK(S).at(-1).toFixed(2)})`); });
  run('hunt', (g, S) => ok(gemSize(S) === 0, '정예 사냥에는 꾸러미를 그리지 않는다'));
  { // 장소 빛기둥에서 노란색은 '조금 버겁다', 붉은색은 '버겁다'는 뜻이다. 사건은 그 둘과 헷갈리지 않는 색을 쓴다
    const hsl = (c) => new THREE.Color(c).getHSL({});
    for (const [k, v] of Object.entries(EVENT_KINDS)) { const c = hsl(v.color), warm = c.h < 0.17 || c.h > 0.94; ok(!warm || new THREE.Color(v.color).b > 0.45, `${k}: 빛기둥 색 ${v.color}은 버겁다는 뜻의 노란색·붉은색이 아니다`); }
  }
  // 쉼터 곁의 사건: 쉼터에 서 있는 동안에는 적을 세우지 않는다
  { const [sx, sz] = REST_FALLBACK[0], D = ROADSIDE.restClear + 5, at = { x: sx + D, z: sz }, g = field('open', 10), S = attach(g, worldEventsSystem, 'worldEvents'), E = S.start('hunt', at), tick = (t) => { for (let i = 0; i < t / 0.25; i++) { g.time += 0.25; S.update(0.25, g); } };
    g.player.pos.set(sx, height(sx, sz), sz); tick(2); ok(E && g.log.spawn.length === 0, `쉼터에 서 있으면 ${D} m 떨어진 사건의 적은 서지 않는다`); g.player.pos.set(sx + 25, height(sx + 25, sz), sz); tick(1); ok(g.log.spawn.length > 0, '다가가면 선다'); }
  // 실내와 타이틀
  run('supply', (g, S, E, tick) => {
    g.interior = {}; g.events.emit('interior', { on: true }); tick(1); ok(!g.sys.hud.markers.has('worldEvent') && !S.beam.visible && S.ev === E, '실내에서는 표식과 빛기둥을 내린다');
    const n = g.log.cue.length; g.interior = null; g.events.emit('interior', { on: false }); tick(1); ok(g.sys.hud.markers.has('worldEvent') && S.beam.visible, '나오면 다시 뜬다');
    g.interior = {}; E.left = 0.2; tick(1); ok(!S.ev && g.log.cue.length === n, '실내에 있는 동안 사라지면 알리지 않는다'); g.interior = null;
    S.start('supply', { x: E.x, z: E.z }); g.events.emit('title:enter', {}); ok(!S.ev && !S.beam.visible && g.sys.hud.markers.size === 0, '타이틀로 나가면 사건도 빛기둥도 없다');
  });
}

// ================================================================== 2. 샛길
section('길과 샛길의 조우');
{
  const R = roadsidePoints(), T = R.filter((P) => P.id.startsWith('trail')), n = (w) => T.filter((P) => P.what === w).length;
  const by = [0, 1, 2, 3, 4, 5].map((r) => T.filter((P) => P.region === r).length);
  console.log(`  모두 ${R.length}곳: 길 ${R.length - T.length}, 샛길 ${T.length} (지역별 ${by.join('/')}, 무리 ${n('pack')} · 채집 ${n('gather')} · 꾸러미 ${n('loot')})`);
  ok(R.length <= 40 && R.length >= 30, `30~40곳 (${R.length})`);
  ok(T.length >= 12 && by.every((k) => k >= 1), '지역마다 샛길 자리가 하나는 있다');
  ok(TRAIL_MIX.length === 4 && n('pack') * 2 === T.length && n('gather') * 4 === T.length && n('loot') * 4 === T.length, '무리 50%, 채집 25%, 꾸러미 25%');
  ok(ROADSIDE.apart === 100 && ROADSIDE.restClear === 70 && ROADSIDE.trail.first === 70 && ROADSIDE.trail.spacing === 120 && ROADSIDE.back.gather === 1 && ROADSIDE.back.loot === 3, '간격과 돌아오는 날');
  ok(JSON.stringify(R) === JSON.stringify(roadsidePoints()), '몇 번을 세어도 같은 자리');
  ok(new Set(R.map((P) => P.id)).size === R.length, '자리 id는 겹치지 않는다');
  ok(R.every((P) => (P.what === 'pack') === (P.foes.length > 0)), '무리가 아닌 자리에는 적이 없다');
  ok(R.every((P) => P.foes.reduce((a, f) => a + f[1], 0) <= 3 && P.foes.every(([k]) => ENEMIES[k].regions.includes(P.region) && k !== 'backwalker')), '셋까지, 그 지역에 사는 종류만, 거꾸로 걷는 것은 없다');
  ok(T.every((P) => trailEdges(P.region).some(([a, b, L]) => { const k = ((P.x - a[0]) * (b[0] - a[0]) + (P.z - a[1]) * (b[1] - a[1])) / (L * L); return k > 0 && k < 1 && Math.hypot(a[0] + (b[0] - a[0]) * k - P.x, a[1] + (b[1] - a[1]) * k - P.z) < 0.01; })), '샛길 자리는 장소를 잇는 선 위에 있다');
  ok(R.filter((P) => P.what === 'pack').every((P) => { const w = wakeDist(P.x, P.z); return w >= 65 && w <= ROADSIDE.spawnR && SITES.every((S) => S.interior != null || Math.hypot(P.x - S.x, P.z - S.z) > w); }), '쉼터에 서 있으면 곁의 무리가 서지 않는다');
  // 조우 빈도: 큰길을 뛰어서(6.8 m/s) 지나갈 때
  const things = [];
  for (const P of POIS) things.push([P.x, P.z, 60]);
  for (const P of R) things.push([P.x, P.z, P.what === 'pack' ? wakeDist(P.x, P.z) : 40]);
  for (const S of SITES) if (S.interior == null) things.push([S.x, S.z, 28]);
  for (const V of Object.values(VILLAGE_DEFS)) things.push([V.center[0], V.center[1], V.radius || 60]);
  for (const B of BEACONS) things.push([B.x, B.z, 30]);
  for (const C of CACHES) things.push([C.x, C.z, 40]);
  for (const Z of SPAWN_ZONES) if (!Z.elite && !Z.ring) things.push([Z.x, Z.z, Z.r + 14]);
  for (const B of Object.values(BOSSES)) { const A = B.open?.arena || B.arena; if (A && !A.interior) things.push([A.x, A.z, A.r + 20]); }
  const RUN = 6.8, time = new Array(6).fill(0), hits = new Array(6).fill(0), gap = new Array(6).fill(0);
  for (const S of owRoads()) {
    const path = S.path || S.pts || [], seen = new Set();
    let t = 0, last = 0;
    for (let i = 0; i < path.length - 1; i++) {
      const [ax, az] = path[i], [bx, bz] = path[i + 1], L = Math.hypot(bx - ax, bz - az), m = Math.max(1, Math.ceil(L / 2));
      for (let s = 0; s < m; s++) {
        const x = ax + (bx - ax) * s / m, z = az + (bz - az) * s / m, r = regionAt(x, z), dt = L / m / RUN;
        t += dt; time[r] += dt; gap[r] = Math.max(gap[r], t - last);
        things.forEach(([ex, ez, er], k) => { if (!seen.has(k) && (ex - x) ** 2 + (ez - z) ** 2 < er * er) { seen.add(k); hits[r]++; last = t; } });
      }
    }
  }
  const rate = hits.map((h, r) => h / (time[r] / 60));
  console.log(`  큰길을 뛸 때 1분에 만나는 것: ${rate.map((v, r) => `지역 ${r} ${v.toFixed(1)}(가장 긴 빈 길 ${gap[r].toFixed(0)}초)`).join(', ')}`);
  ok(rate[2] >= 2.5, `지역 2: 1분에 ${rate[2].toFixed(2)} (2.5 이상)`);
  ok(gap[2] < 40, `지역 2: 가장 긴 빈 길 ${gap[2].toFixed(1)}초 (40초 아래)`);
  ok(rate.every((v) => v >= 2.5), '어느 지역의 큰길도 1분에 2.5 이상');
  // 지역 0의 밤 쭉정이 비율: 길가 무리까지 더해도 65%를 넘지 않는다
  const mean = (def, night, region) => { const [a, b] = def.group; let s = 0; for (let i = a; i <= b; i++) s += openGroupCap(def.id, region, groupSize({ ...def, group: [i, i] }, false, () => 0) + 0) === i ? Math.min(night && def.swarm ? b + 1 : b, i + (night && def.swarm ? 1 : 0)) : openGroupCap(def.id, region, i); return s / (b - a + 1); };
  for (const night of [false, true]) {
    let chaff = 0, all = 0;
    for (const z of SPAWN_ZONES) { if (z.region !== 0 || z.elite) continue; const t = zoneTable(z, true), w = t.reduce((a, q) => a + q[night ? 2 : 1], 0); for (const q of t) { const m = q[night ? 2 : 1] / w * z.n * mean(ENEMIES[q[0]], night, 0); all += m; if (q[0] === 'chaff') chaff += m; } }
    const only = chaff / all;
    for (const P of R) if (P.region === 0) for (const [k, c] of P.foes) { all += c; if (k === 'chaff') chaff += c; }
    console.log(`  지역 0 ${night ? '밤' : '낮'} 쭉정이: 들판만 ${(only * 100).toFixed(1)}%, 길가 무리까지 ${(chaff / all * 100).toFixed(1)}%`);
    ok(chaff / all <= 0.65, `지역 0 ${night ? '밤' : '낮'} 쭉정이 ${(chaff / all * 100).toFixed(1)}% (65% 아래)`);
  }
}

// ================================================================== 3. 길가 시스템
section('길가 자리의 규칙');
{
  const all = roadsidePoints(), pack = all.find((P) => P.what === 'pack' && P.region === 2), pile = all.find((P) => P.what === 'gather'), gem = all.find((P) => P.what === 'loot');
  const g = field('open', 9), S = attach(g, roadsideSystem, 'roadside'), tick = (sec) => { for (let i = 0; i < sec / 0.1; i++) { g.time += 0.1; S.update(0.1, g); } };
  const at = (P, d) => g.player.pos.set(P.x + d, P.y, P.z);
  g.sys.collect = { nodeMeshes: Object.fromEntries(['salt', 'scrap', 'herb', 'ice'].map((k) => [k, { geometry: new THREE.BoxGeometry(), material: new THREE.MeshBasicMaterial() }])) };
  S.onNewGame(g.state);
  // 무리가 없는 자리
  const far = (P) => all.every((q) => q === P || q.what !== 'pack' || Math.hypot(q.x - P.x, q.z - P.z) > ROADSIDE.spawnR + 8);
  for (const P of [pile, gem]) { ok(far(P), `${P.id} 곁에는 무리 자리가 없다(재는 조건)`); at(P, 6); tick(20); }
  ok(g.log.spawn.length === 0, `채집 더미와 꾸러미 곁에서 20초씩: 적을 부르지 않는다 (${g.log.spawn.length})`);
  // 꾸러미
  at(gem, 5); tick(1); const drop = g.sys.loot.drops.find((d) => d.on); ok(!!drop && drop.cache, '꾸러미가 놓인다(저절로 주워지지 않는 전리품)');
  at(gem, 1); tick(0.2); ok(!drop.on && g.log.items.length === 1 && g.log.coin > 0 && g.log.loot.length === 1, `주우면 은화 ${g.log.coin}과 물건 하나`);
  tick(5); ok(g.log.items.length === 1 && !g.sys.loot.drops.some((d) => d.on), '한 번만 준다');
  at(gem, 300); tick(1); g.sky.day += ROADSIDE.back.loot - 1; at(gem, 5); tick(1); ok(!g.sys.loot.drops.some((d) => d.on), '이틀 뒤에는 아직 없다');
  at(gem, 300); tick(1); g.sky.day += 1; at(gem, 5); tick(1); ok(g.sys.loot.drops.some((d) => d.on), '사흘 뒤에 다시 놓인다');
  at(gem, 300); tick(1); ok(!g.sys.loot.drops.some((d) => d.on), '멀어지면 치운다');
  // 채집 더미
  at(pile, 2); tick(1); const it = g.its.find((q) => q.enabled()); ok(it && /채집/.test(it.label()) && S.mesh?.visible && S.mesh.castShadow === false, `채집 더미: "${it?.label()}"`);
  const meshes = () => g.scene.children.filter((c) => c.name === 'collect.roadside');
  ok(meshes().length === 1, '길가가 쓰는 메시는 하나'); g.log.items.length = 0; it.onInteract(); tick(1);
  ok(g.log.items.length === 1 && g.log.items[0][1] >= 3 && !it.enabled() && !S.mesh.visible, `한 번에 ${g.log.items[0]?.join(' ')}`);
  at(pile, 300); tick(1); g.sky.day += 1; at(pile, 2); tick(1); ok(it.enabled(), '이튿날 다시 난다');
  // 저장
  const saved = JSON.parse(JSON.stringify(g.state)); ok(Object.keys(saved.roadside.taken).length === 2, '가져간 날을 저장한다');
  const g2 = field('open', 9), S2 = attach(g2, roadsideSystem, 'roadside'); delete g2.state.roadside; S2.onLoad(g2.state); ok(S2.points().length === all.length && typeof g2.state.roadside.taken === 'object', '옛 저장에는 기본값이 붙는다');
  const g3 = field('story', 9), S3 = attach(g3, roadsideSystem, 'roadside'); S3.onNewGame(g3.state); g3.player.pos.set(pile.x + 2, pile.y, pile.z); for (let i = 0; i < 20; i++) S3.update(0.5, g3); ok(!('roadside' in g3.state) && !g3.its.some((q) => q.enabled()) && g3.log.spawn.length === 0, '이야기 모드에는 없다');
  // 무리와 의뢰
  g.log.spawn.length = 0; at(pack, 60); tick(1); ok(g.log.spawn.length === pack.foes.reduce((a, f) => a + f[1], 0), `무리는 선다 (${g.log.spawn.map((s) => s.kind).join('+')})`);
  for (const e of g.sys.enemies.ents.slice()) g.sys.enemies.kill(e); tick(10); ok(g.sys.enemies.ents.length === 0, '쓰러뜨린 무리는 쉬기 전까지 다시 서지 않는다');
  g.events.emit('rest', {}); g.sys.bounties = { wants: (r) => (r === 2 ? { enemy: 'hunter' } : null) }; g.log.spawn.length = 0; tick(1);
  ok(g.log.spawn.filter((s) => s.kind === 'hunter').length === 1 && g.log.spawn.length === pack.foes.reduce((a, f) => a + f[1], 0), `사냥꾼 의뢰를 받은 지역 2의 길목에는 사냥꾼 하나가 선다 (${g.log.spawn.map((s) => s.kind).join('+')})`);
  // 의뢰로 바뀐 무리: 찾는 적이 꼭 있고, 수는 그대로이며, 가장 센 둘은 덜 선다(사슴 둘, 사냥꾼 하나)
  for (const P of all.filter((q) => q.what === 'pack')) for (const [k] of Object.values(KILL_POOL)[P.region]) {
    const H = huntFoes(P, { enemy: k }); if (!H) continue;
    const c = (F, w) => F.reduce((a, f) => a + (!w || f[0] === w ? f[1] : 0), 0);
    ok(c(H, k) >= 1 && c(H) === c(P.foes) && c(H, k) <= ({ hunter: 1, deer: 2 }[k] ?? 3) && H.every(([q]) => ENEMIES[q].regions.includes(P.region)), `${P.id}: ${k} 의뢰의 무리 ${H.map((f) => f.join('')).join('+')}`);
  }
  ok(huntFoes(pack, { enemy: 'chaff' }) === null && huntFoes(pack, { enemy: 'backwalker' }) === null && huntFoes(pack, { enemy: 'crab' }) === null && huntFoes(gem, { enemy: 'hunter' }) === null, '쭉정이, 그 지역에 살지 않는 것, 무리가 아닌 자리는 바꾸지 않는다');
}

// ================================================================== 4. 게시판
section('게시판 의뢰');
{
  ok(LEVEL_AHEAD === 2, '의뢰하는 장소는 레벨 + 2까지');
  const fits = (b, L) => !b.poi || (POI_BY_ID[b.poi].level || 1) <= L + LEVEL_AHEAD;
  for (const B of BOARDS) for (let L = 1; L <= 22; L++) for (let slot = 0; slot < SLOTS; slot++) for (let seq = 1; seq <= 4; seq++) {
    const b = makeBounty(B, slot, seq, { level: L }), here = POIS.filter((P) => B.regions.includes(P.region));
    if (slot === 1 && !fits(b, L)) ok(!here.some((P) => (P.type === 'camp' || P.type === 'vista') && P.level <= L + LEVEL_AHEAD), `${B.village} L${L}: 맞는 장소가 없을 때만 버거운 장소`);
    if (slot === 2 && b.kind === 'boss' && !fits(b, L)) ok(Math.min(...B.regions.map((r) => REGION_LEVEL[r][0])) > L + LEVEL_AHEAD || REGION_LEVEL[b.region][0] > L + LEVEL_AHEAD || B.regions.some((r) => REGION_LEVEL[r][0] > L + LEVEL_AHEAD), `${B.village} L${L}: 버거운 우두머리는 지역이 이미 버거울 때만`);
    ok(b.kind !== 'worldEvent', '사건이 없으면 사건 의뢰도 없다');
  }
  ok(makeBounty(BOARDS[0], 2, 1, { level: 1 }).kind === 'elite' && makeBounty(BOARDS[0], 2, 1, { level: 4 }).kind === 'elite' && makeBounty(BOARDS[0], 2, 1, { level: 5 }).kind === 'boss', '빈울: 레벨 1·4에는 정예, 레벨 5부터 숨은 우두머리(권장 7)');
  const ev = [1, 2, 3, 4].map((seq) => makeBounty(BOARDS[2], 2, seq, { cleared: () => true, events: true, level: 9 }).kind);
  ok(ev.join() === 'elite,worldEvent,elite,worldEvent', `우두머리 뒤로는 정예와 들판의 사건이 번갈아 (${ev.join()})`);
  ok(Object.values(KILL_POOL).every((L, r) => L.every(([k]) => native(k, r))) && !KILL_POOL[2].some(([k]) => k === 'chaff') && !KILL_POOL[3].some(([k]) => k === 'chaff'), '처치 의뢰는 그 지역에 사는 종류, 지역 2·3에 쭉정이 의뢰는 없다');
  // 옛 저장: 받은 의뢰는 그대로, 받지 않은 옛 의뢰는 게시판을 볼 때 바뀐다
  const g = field('open', 9), old = (slot, state) => ({ id: `soeul:${slot}:2`, village: 'soeul', slot, need: 10, have: state === 'taken' ? 7 : 0, state, kind: 'kill', region: 2, enemy: 'chaff', reward: bountyReward('kill', 2) });
  g.state.bounties = { seq: { soeul: 3 }, list: { soeul: [old(0, 'taken'), old(1, 'open'), makeBounty(BOARDS[2], 2, 3, {})] }, done: 2, track: 'soeul:0:2' };
  g.sys.pois = { state: () => ({}), armed: () => true }; g.sys.worldEvents = {}; g.sys.progress = { tier: () => 2, _tracker() {} };
  const BS = attach(g, bountiesSystem, 'bounties'); BS.onLoad(g.state);
  const L = BS.board('soeul'); ok(L[0].enemy === 'chaff' && L[0].need === 10 && L[0].have === 7 && L[0].state === 'taken' && L[0].id === 'soeul:0:2', '받아 둔 쭉정이 열 마리는 하던 대로 이어진다');
  ok(L[1].enemy !== 'chaff' && L[1].state === 'open', '받지 않은 옛 의뢰는 새 표로 바뀐다'); ok(JSON.stringify(BS.board('soeul')) === JSON.stringify(BS.board('soeul')), '사정이 그대로면 게시판도 그대로');
  ok(BS.wants(2)?.enemy === 'chaff' && BS.wants(0) === null, '찾는 적');
  for (let i = 0; i < 3; i++) g.events.emit('enemy:dead', { enemy: { kind: 'chaff' }, kind: 'chaff', pos: { x: 630, z: -310 } });
  ok(L[0].state === 'done' && g.state.bounties.done === 3, '옛 의뢰도 끝낼 수 있다');
  // 사건 의뢰
  g.state.bounties.list.soeul[2] = { ...makeBounty(BOARDS[2], 2, 4, { cleared: () => true, events: true, level: 9 }), state: 'taken' }; const w = g.state.bounties.list.soeul[2], D = BS.describe(w);
  ok(w.kind === 'worldEvent' && D.title && D.text && !/undefined/.test(D.reward), `사건 의뢰: "${D.title}" ${D.text} (${D.reward})`);
  g.events.emit('worldEvent:done', { kind: 'supply', region: 0 }); ok(w.state === 'done', '어느 지역의 사건이든 끝내면 된다');
  // 사냥터 표식
  g.state.bounties.list.soeul[0] = { ...makeBounty(BOARDS[2], 0, 2, {}), state: 'taken' }; const h = g.state.bounties.list.soeul[0]; h.enemy = 'hunter'; h.need = 2; h.region = 2; g.state.bounties.track = h.id;
  attach(g, roadsideSystem, 'roadside'); g.player.pos.set(520, 0, -220); const s = BS._hunt(h);
  ok(s && regionOf(s.x, s.z) === 2 && s.name === '작황표 사냥꾼 사냥터', `사냥터 표식: ${s?.name} (${s?.x.toFixed(0)}, ${s?.z.toFixed(0)})`); g.player.pos.set(s.x + 5, 0, s.z); ok(BS._hunt(h) === null || Math.hypot(BS._hunt(h).x - s.x, BS._hunt(h).z - s.z) > 1, '그 자리에 서면 표식을 치운다');
  g.sys.hud.setQuest = () => {}; g.player.pos.set(520, 0, -220); const tick = () => { for (let i = 0; i < 8; i++) BS.update(0.5, g); }; tick(); const out = g.sys.hud.markers.has('bounty');
  g.physics.interior = true; tick(); const inside = g.sys.hud.markers.has('bounty'); g.physics.interior = false; tick(); ok(out && !inside && g.sys.hud.markers.has('bounty'), `실내에서는 의뢰 표식을 내리고 나오면 다시 세운다 (${out}, ${inside})`);
}

console.log(fail ? `\nFAILED ${fail} (passed ${pass})` : `\nOK — ${pass} checks`);
process.exit(fail ? 1 : 0);
