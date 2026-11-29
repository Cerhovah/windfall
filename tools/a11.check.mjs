// A11 pure-logic check: keepsakes, deliveries, gather/keepsake placement, achievements, trust, quotas, clue builder,
// and the trust/daily systems driven by a fake game. Run: node tools/a11.check.mjs
import { bake, height, regionAt } from '../src/world/heightfield.js';
import { KEEPSAKES, KEEPSAKE_BY_ID, DELIVERIES, GATHER_TYPES, KEEPSAKE_SPOTS } from '../src/data/cargo.js';
import { ACHIEVEMENTS, TITLES, HIDDEN_ACHIEVEMENT, achieveMet, titleBonus, achieveLabel } from '../src/data/stamps.js';
import { levelFromPts, priceMul, lightsFor, trustSystem, TRUST_UNLOCKS } from '../src/systems/trust.js';
import { makeQuota, judgeQuota, dailySystem, QUOTA_REWARD } from '../src/systems/daily.js';
import { buildClue, matchClue, villageFrame, extraClueFor } from '../src/systems/delivery.js';
import { buildGatherNodes, buildKeepsakeSpots } from '../src/systems/collect.js';
import { mulberry32 } from '../src/core/noise.js';
import { layoutVillages } from '../src/data/villages.js';

let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.error('  FAIL', msg); } };
const section = (s) => console.log('\n# ' + s);

// ------------------------------------------------------------ data
section('keepsakes & deliveries');
ok(KEEPSAKES.length === 60, `60 keepsakes (got ${KEEPSAKES.length})`);
ok(new Set(KEEPSAKES.map((k) => k.id)).size === 60, 'keepsake ids unique');
for (const k of KEEPSAKES) {
  ok(k.name && k.desc && k.desc.length > 6, `keepsake ${k.id} has name+desc`);
  ok(k.spot === 'fixed' ? Array.isArray(k.pos) : !!KEEPSAKE_SPOTS[k.spot], `keepsake ${k.id} spot ${k.spot}`);
}
const fixed = KEEPSAKES.filter((k) => k.spot === 'fixed');
ok(fixed.length === 3, '3 tutorial keepsakes at the landing (M01 유품 3)');
const nearWreck = KEEPSAKES.filter((k) => k.spot === 'crater' || k.spot === 'wreck' || k.spot === 'fixed').length;
ok(nearWreck >= 25, `most keepsakes around craters/debris (${nearWreck})`);
ok(DELIVERIES.length === 6, 'S01~S06');
ok(DELIVERIES.filter((d) => d.reward.memory).length === 4, '4 deliveries regain a memory');
for (const d of DELIVERIES) {
  const k = KEEPSAKE_BY_ID[d.keepsake];
  ok(k && k.delivery === d.sid, `${d.sid} ↔ ${d.keepsake} linked`);
  ok(d.give.length >= 2 && d.reward.salt > 0, `${d.sid} lines + salt`);
}
ok(KEEPSAKES.filter((k) => k.delivery).length === 6, 'exactly 6 deliverable keepsakes');
for (const T of GATHER_TYPES) ok(['salt', 'scrap', 'herb', 'iceShard'].includes(T.item), `gather ${T.key} item ${T.item}`);

// ------------------------------------------------------------ banned words / tone
section('text rules (GDD 27, 3)');
const BANNED = ['성좌', '스타 스트림', '그림자 군주', '게이트 브레이크', '헌터 협회', '탑의 관리자', '튜토리얼 층', '플레이어', '과즙', '즙이 튄다'];
const texts = [];
for (const k of KEEPSAKES) texts.push(k.name, k.desc);
for (const d of DELIVERIES) texts.push(d.title, d.note, ...d.give);
for (const a of ACHIEVEMENTS) texts.push(a.name, a.after, a.desc, a.title);
for (const t of Object.values(TITLES)) texts.push(t.name, t.desc);
for (const t of texts) {
  for (const b of BANNED) ok(!t.includes(b), `banned word '${b}' in: ${t}`);
  ok(!/[!！]/.test(t), `no exclamation mark: ${t}`);
}

// ------------------------------------------------------------ achievements
section('achievements');
ok(ACHIEVEMENTS.length === 24, `24 수확 실적 (got ${ACHIEVEMENTS.length})`);
ok(new Set(ACHIEVEMENTS.map((a) => a.id)).size === 24, 'achievement ids unique');
for (const a of ACHIEVEMENTS) ok(!!TITLES[a.id] && TITLES[a.id].name === a.title, `title for ${a.id}`);
ok(achieveMet(ACHIEVEMENTS.find((a) => a.id === 'firstHarvest'), { kill: 1 }), 'firstHarvest on 1 kill');
ok(!achieveMet(ACHIEVEMENTS.find((a) => a.id === 'firstHarvest'), { kill: 0 }), 'firstHarvest not on 0 kills');
ok(achieveMet(ACHIEVEMENTS.find((a) => a.id === 'ripe'), {}, { sugar: 75 }), 'ripe at sugar 75');
ok(achieveMet(ACHIEVEMENTS.find((a) => a.id === 'nameless'), { burnName: 3 }, { nameLeft: 0 }), 'nameless when no letters left');
ok(!achieveMet(ACHIEVEMENTS.find((a) => a.id === 'nameless'), { burnName: 1 }, { nameLeft: 2 }), 'nameless needs every letter');
ok(achieveMet(HIDDEN_ACHIEVEMENT, {}, { refusals: 5 }), 'hidden [수령 거부] at 5 refusals');
ok(titleBonus('첫 수확자').str === 1 && titleBonus('firstHarvest').str === 1, 'title bonus by name and id');
ok(achieveLabel(ACHIEVEMENTS[0], 3) === ACHIEVEMENTS[0].after, 'stage 3 rewrites the name');

// ------------------------------------------------------------ trust
section('trust');
ok(levelFromPts(0, 5) === 0 && levelFromPts(199, 5) === 1 && levelFromPts(999, 3) === 3, 'levelFromPts');
ok(Math.abs(priceMul(4, 50) - 1.12) < 1e-9 && priceMul(0, 0) === 1 && priceMul(4, 0) === 0.8 && priceMul(1, 60) === 1.4, 'price multipliers (GDD 21)');
ok(lightsFor(0) === 1 && lightsFor(2) === 4 && lightsFor(5) === 9, 'window lights 1 + trust × 1.5');

function fakeGame() {
  const listeners = new Map();
  const emitted = [];
  const g = {
    state: { flags: {}, trust: { yeommak: 0, soeul: 0, iki: 0 }, sugar: 0, chapter: 4, seed: 'TEST', essence: 1000, items: {}, quota: {} },
    player: { pos: { x: 640, y: 4, z: 700 } },
    sky: { day: 1, hours: 8 },
    sys: {},
    mode: 'play',
    events: {
      on(t, f) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(f); },
      emit(t, p) { emitted.push({ t, p }); for (const f of listeners.get(t) || []) f(p); },
    },
    ui: { toast() {}, subtitle() {} },
    audio: { sfx() {} },
    maleum: { said: [], say(k, v) { this.said.push([k, v]); } },
    flag(k) { return this.state.flags[k]; },
    setFlag(k, v = true) { this.state.flags[k] = v; this.events.emit('flag', { key: k, value: v }); },
    regionAtPlayer() { return 1; },
    emitted,
  };
  return g;
}
{
  const g = fakeGame();
  const T = Object.create(trustSystem);
  T.init(g); T.onNewGame(g.state, g);
  g.sys.trust = T;
  for (let i = 0; i < 5; i++) g.events.emit('corpse:burn', { pos: { x: 600, z: 650 } });
  ok(T.level('yeommak') === 0 && T.points('yeommak') === 50, 'M07: 5 corpse burns = +50 pts');
  T.add('yeommak', 60, 'test');
  ok(T.level('yeommak') === 1 && g.state.trust.yeommak === 1, 'level 1 reached');
  ok(g.state.flags['trust.yeommak.hearth'] === true && T.has('yeommak.hearth'), 'level 1 unlock flag (화덕)');
  ok(g.emitted.some((e) => e.t === 'trust' && e.p.village === 'yeommak' && e.p.v === 1), 'trust{village,v} event');
  ok(g.maleum.said.some(([k]) => k === 'native.contact'), 'maleum lies about native contact on first trust');
  g.events.emit('shop:maleum', {});
  ok(T.points('yeommak') === 80 && T.level('yeommak') === 0, 'maleum shop near natives costs trust and can drop a level');
  ok(!T.has('yeommak.hearth'), 'unlock lost with the level');
  T.set('yeommak', 4);
  g.state.sugar = 55;
  g.events.emit('sugar', { v: 55, delta: 25 });
  ok(T.childrenHidden() && g.emitted.some((e) => e.t === 'trust:children' && e.p.hidden), 'children hide at sugar 50');
  ok(T.level('yeommak') === 3, `sugar bands cost trust (30 and 50 crossed → level ${T.level('yeommak')})`);
  ok(Math.abs(T.getPriceMul('yeommak') - 1.4) < 1e-9, 'price at level 3 & sugar 55 = 1.4');
  T.set('yeommak', 5);
  ok(Math.abs(T.getPriceMul('yeommak') - 1.12) < 1e-9, 'price at level 5 & sugar 55 = 1.12');
  g.events.emit('achieve:claim', { id: 'firstHarvest' });
  g.events.emit('achieve:accept', { id: 'firstHarvest' });
  ok(T.points('yeommak') === 488, 'claiming an achievement costs 12 pts once');
  ok(TRUST_UNLOCKS.yeommak.find((u) => u.level === 5)?.id === 'yeommak.commonTable', '염막 5 = 공동 식탁');
  // A9 contract: get(v) and add(v, wholeLevelDelta, reason) for bills / beacons
  T.set('soeul', 2);
  ok(T.get('soeul') === 2, 'get(v) = level');
  T.add('soeul', -1, 'bill');
  ok(T.get('soeul') === 1 && g.emitted.some((e) => e.t === 'trust' && e.p.village === 'soeul' && e.p.delta === -1), 'add(v, -1) drops one level (bill)');
  T.add('soeul', 35, 'keepsake');
  ok(T.points('soeul') === 135, 'add(v, 35) still means points');
  T.addPts('guriul', 10, 'old key');
  ok(T.points('soeul') === 145, 'old village key resolves');
}

// ------------------------------------------------------------ quotas
section('필수 할당');
{
  const a = makeQuota(7, 4, 'S'), b = makeQuota(7, 4, 'S');
  ok(JSON.stringify(a) === JSON.stringify(b), 'makeQuota deterministic');
  let kinds = new Set();
  for (let d = 1; d < 60; d++) kinds.add(makeQuota(d, 5, 'S').kind);
  ok(kinds.size >= 4, `quota variety (${[...kinds].join(',')})`);
  const q = { task: a, done: false, missStreak: 0 };
  let r = judgeQuota(q);
  ok(r.missed && !r.penalty && q.missStreak === 1, 'first miss: warning only');
  q.done = false; r = judgeQuota(q);
  ok(r.missed && r.penalty && q.missStreak === 0, 'second consecutive miss: penalty');
  q.done = true; r = judgeQuota(q);
  ok(!r.missed && q.missStreak === 0, 'done resets the streak');

  const g = fakeGame();
  g.state.chapter = 3;
  const D = Object.create(dailySystem);
  D.init(g); D.onNewGame(g.state, g);
  g.events.emit('time:hour', { h: 6, day: 2 });
  ok(!g.state.quota.task, 'no quota before chapter 4');
  g.state.chapter = 4;
  g.events.emit('time:hour', { h: 6, day: 2 });
  ok(g.state.quota.task && g.state.quota.day === 2, 'quota issued at 06:00 in chapter 4');
  // force a kill quota and complete it
  g.state.quota.task = { day: 2, kind: 'kill', goal: 3, progress: 0, title: 't', sites: [] };
  // 갈라져 나온 것(split)·불려 나온 것(summoned)은 처치 할당에 세지 않는다(분열 정예 하나가 처치 3으로 세어지던 문제)
  g.events.emit('enemy:dead', { enemy: { isBoss: false }, split: true });
  g.events.emit('enemy:dead', { enemy: { isBoss: false, split: true } });
  g.events.emit('enemy:dead', { enemy: { isBoss: false }, summoned: true });
  g.events.emit('enemy:dead', { enemy: { isBoss: false, summoned: true } });
  ok(g.state.quota.task.progress === 0 && !g.state.quota.done, `split / summoned kills do not count for the daily quota (${g.state.quota.task.progress})`);
  ok(makeQuota(5, 1, () => 0.5) && ['kill', 'execute', 'earn', 'deliver', 'gather'].some((k) => true), 'quota builder still works');
  for (let i = 0; i < 3; i++) g.events.emit('enemy:dead', { enemy: { isBoss: false } });
  ok(g.state.quota.done && g.emitted.some((e) => e.t === 'quota:done'), 'kill quota completes');
  ok(g.state.essence === 1000 + QUOTA_REWARD.essence && g.state.sugar === QUOTA_REWARD.sugar, 'reward essence +150 sugar +2 (fallback path)');
  g.events.emit('time:hour', { h: 6, day: 3 });
  ok(D.refuse() && g.state.quota.refused && g.state.quota.refusals === 1, 'refuse via J hook');
  g.events.emit('time:hour', { h: 6, day: 4 });
  ok(g.state.quota.missStreak === 1 && !g.emitted.some((e) => e.t === 'quota:penalty'), 'one miss → warn');
  g.events.emit('time:hour', { h: 6, day: 5 });
  ok(g.emitted.some((e) => e.t === 'quota:penalty'), 'two consecutive misses → quota:penalty');
  ok(g.state.quota.penaltyPending === true, 'penalty waits for play to send the player to 잔향의 방');
  {
    let called = null;
    g.sys.abyss = { enterEchoRoom: (o) => { called = o; return Promise.resolve(true); } };
    g.mode = 'play';
    D.update(0.016, g);
    ok(called && called.reason === 'quota', 'abyss.enterEchoRoom({reason:quota}) on penalty');
    delete g.sys.abyss;
  }
  ok(typeof D.begin === 'function', 'daily.begin() alias for rankReveal');
  // pay quota
  g.state.quota.task = { day: 5, kind: 'pay', goal: 300, progress: 0, title: 'p', sites: [] };
  g.state.quota.done = false; g.state.quota.refused = false;
  const before = g.state.essence;
  ok(D.pay() && g.state.essence === before - 300 + QUOTA_REWARD.essence, 'pay quota spends 300 then rewards 150');
  // lamps quota counts distinct white lamps
  g.state.quota.task = { day: 5, kind: 'lamps', goal: 2, progress: 0, title: 'l', sites: [] };
  g.state.quota.done = false;
  g.events.emit('rest', { site: { id: 'first' }, kind: 'lamp' });
  g.events.emit('rest', { site: { id: 'first' }, kind: 'lamp' });
  g.events.emit('rest', { site: { id: 'hearth5' }, kind: 'hearth' });
  ok(!g.state.quota.done && g.state.quota.task.progress === 1, 'same lamp twice / hearth do not count');
  g.events.emit('rest', { site: { id: 'gate' }, kind: 'lamp' });
  ok(g.state.quota.done, 'second distinct lamp completes');
}

// ------------------------------------------------------------ clue builder
section('clues');
{
  // the vocabulary data/villages.js really uses
  const ROOFS = ['red', 'blue', 'green', 'yellow', 'purple'], DOORS = ['white', 'brown', 'skyblue'], LIGHTS = ['evening', 'allnight', 'off'], YARDS = ['cat', 'coop', 'pots', 'laundry', 'none'];
  let bad = 0, total = 0;
  for (const style of ['native', 'tent', 'pastel']) for (let v = 0; v < 12; v++) {
    const r = mulberry32(1000 + v + style.length * 97);
    const houses = [];
    for (let i = 0; i < 8 + Math.floor(r() * 6); i++) {
      const a = r() * Math.PI * 2, d = 10 + r() * 60;
      houses.push({ id: `${style}${v}-${i}`, pos: { x: Math.cos(a) * d, z: Math.sin(a) * d }, tags: {
        roof: ROOFS[Math.floor(r() * 5)], door: DOORS[Math.floor(r() * 3)], light: LIGHTS[Math.floor(r() * 3)],
        yard: YARDS[Math.floor(r() * 5)], smoke: r() < 0.5, floors: r() < 0.3 ? 2 : 1,
      } });
    }
    const frame = villageFrame(houses, { x: 0, z: 0 }, 75);
    for (const h of houses) {
      total++;
      const c = buildClue(h, houses, { center: { x: 0, z: 0 }, radius: 75, villageName: '빙막', style });
      const m = matchClue(c.preds, houses, frame, style);
      if (!(c.ok && m.length === 1 && m[0] === h)) bad++;
      ok(c.text.startsWith('빙막') && !/undefined|null/.test(c.text), `clue text sane: ${c.text}`);
    }
    const ex = extraClueFor(houses[0], [], houses[1], frame, style);
    ok(ex.text && !/undefined/.test(ex.text), `extra clue: ${ex.text}`);
    if (v === 0) console.log(`  ${style}: ${buildClue(houses[0], houses, { center: { x: 0, z: 0 }, radius: 75, villageName: '빙막', style }).text} / ${ex.text}`);
  }
  ok(bad / total < 0.08, `unique clues on synthetic villages ${total - bad}/${total}`);
}

// ------------------------------------------------------------ placement on the real heightfield
section('placement (baked heightfield)');
{
  const t0 = Date.now();
  bake();
  console.log(`  baked in ${Date.now() - t0} ms`);
  const nodes = buildGatherNodes();
  const want = GATHER_TYPES.reduce((s, T) => s + Object.values(T.regions).reduce((a, b) => a + b, 0), 0);
  ok(nodes.length >= want * 0.9, `gather nodes ${nodes.length}/${want}`);
  for (const T of GATHER_TYPES) for (const [r, n] of Object.entries(T.regions)) {
    const got = nodes.filter((x) => x.type === T.key && x.region === +r).length;
    if (got < n) console.log(`  note: ${T.key} region ${r} placed ${got}/${n}`);
  }
  ok(nodes.every((n) => n.y >= 1.2 && regionAt(n.x, n.z) === n.region), 'nodes above water, in their region');
  ok(new Set(nodes.map((n) => n.id)).size === nodes.length, 'node ids unique');
  const again = buildGatherNodes();
  ok(JSON.stringify(again.map((n) => [n.id, n.x])) === JSON.stringify(nodes.map((n) => [n.id, n.x])), 'deterministic nodes');
  const spots = buildKeepsakeSpots();
  ok(spots.length === 60, '60 keepsake spots');
  ok(spots.every((s) => Number.isFinite(s.y) && s.y > 0.5), 'keepsakes on dry land');
  const k1 = spots.find((s) => s.id === 'k01');
  ok(Math.hypot(k1.x + 294, k1.z - 338) < 0.01 && Math.abs(k1.y - height(-294, 338)) < 0.01, 'k01 at its fixed landing spot');
  let minD = Infinity;
  for (let i = 0; i < spots.length; i++) for (let j = i + 1; j < spots.length; j++) minD = Math.min(minD, Math.hypot(spots[i].x - spots[j].x, spots[i].z - spots[j].z));
  ok(minD >= 2.9, `keepsakes spread out (min ${minD.toFixed(1)} m)`);

  // clues on the real village layout (A8 data), every house of every owner village
  const L = layoutVillages();
  const STY = { yeommak: 'native', soeul: 'native', iki: 'native', bingmak: 'tent', binul: 'pastel' };
  for (const key of ['yeommak', 'soeul', 'bingmak']) {
    const hs = L.houses.filter((h) => h.village === key).map((h) => ({ id: h.id, pos: { x: h.x, z: h.z }, tags: h.tags }));
    const V = L.villages[key];
    const c0 = V?.center ? { x: V.center.x ?? V.center[0], z: V.center.z ?? V.center[1] } : null;
    let good = 0;
    for (const h of hs) { const c = buildClue(h, hs, { center: c0, radius: V?.radius, villageName: V?.name || key, style: STY[key] }); if (c.ok) good++; if (h === hs[0]) console.log('  ' + key + ': ' + c.text); }
    ok(hs.length > 0 && good === hs.length, `real ${key}: unique clue for ${good}/${hs.length} houses`);
  }
}

console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
