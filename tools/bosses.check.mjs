// Boss data + headless fight simulation (team A4). Run: node tools/bosses.check.mjs
// 1) data rules: GDD numbers/coordinates, windups >= 0.6 s after phase multipliers, recovery windows, text rules.
// 2) headless sim with the real Walker + physics: gate trigger, fog wall colliders, attacks reach the player,
//    phase transitions (1.2 s invulnerable), retry without intro, every boss's ending (incl. B4's two endings,
//    B6 with 무명 ally / enemy / absent, letter barrage = burned x 3, amber shields per kept memory).
import './_seed.mjs'; // seeded Math.random: must stay the first import
import * as THREE from 'three';
import { BOSSES, BOSS_ORDER, BOSS_COMMON, harvestProgressStep, letterCount, phaseForFraction, stageText } from '../src/data/bosses.js';

let fails = 0, checks = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log('  FAIL', msg); } };
const section = (s) => console.log('\n== ' + s);

// ------------------------------------------------------------------ 1. data
section('data');
const G = { scale: [-300, 330, 28, 2400], neulbom: [430, 660, 45, 3400], minkyu: [520, -220, 24, 2400], root: [5, -293, 36, 2000] }; // root = abyss FLOORS[3].arena (B3O + (0,-166))
for (const id of BOSS_ORDER) {
  const d = BOSSES[id], g = G[id];
  ok(d.arena.x === g[0] && d.arena.z === g[1] && d.arena.r === g[2], `${id} arena matches GDD`);
  ok(d.hp === g[3], `${id} hp ${d.hp}`);
  const mul = id === 'minkyu' ? d.p2.windupMul : 1;
  const walk = (atks, label) => {
    for (const [k, a] of Object.entries(atks)) {
      if (a.windup == null) continue;
      ok(a.windup * mul >= BOSS_COMMON.minWindup - 1e-9 || (a.windup >= BOSS_COMMON.minWindup && k === 'riposte'), `${label}.${k} windup ${a.windup} (x${mul}) >= 0.6`);
      if (a.dmg) ok((a.recovery ?? 0.6) >= 0.4 || a.period, `${label}.${k} has a recovery window`);
      if (a.unparryable) ok(a.tell === 'red', `${label}.${k} unparryable uses red grain`);
      if (a.comboWindup) ok(a.comboWindup * mul >= BOSS_COMMON.minWindup - 1e-9, `${label}.${k} combo windup`);
    }
  };
  walk(d.attacks, id);
  if (d.mumyeong) walk(d.mumyeong.attacks, id + '.mumyeong');
}
ok(BOSSES.scale.poiseMax === 220 && BOSSES.scale.armor === 25, 'B1 poise/armor');
ok(BOSSES.scale.attacks.slam.windup === 0.9 && BOSSES.scale.attacks.slam.radius === 3, 'B1 slam 0.9 s / 3 m');
ok(BOSSES.scale.attacks.sweep.windup === 1.1 && BOSSES.scale.attacks.sweep.arcDeg === 270, 'B1 sweep 1.1 s / 270');
ok(BOSSES.scale.attacks.weigh.markTime === 2 && BOSSES.scale.attacks.weigh.hits === 3 && BOSSES.scale.attacks.weigh.switchHits === 3 && BOSSES.scale.attacks.weigh.maxMates === 3, 'B1 weigh rules');
ok(BOSSES.scale.attacks.disc.period === 10 && BOSSES.scale.attacks.ledger.count === 7 && BOSSES.scale.attacks.ledger.windup === 0.6, 'B1 P2 discs/ledger');
ok(BOSSES.scale.attacks.quota.at === 0.2 && BOSSES.scale.attacks.quota.dur === 8 && BOSSES.scale.attacks.quota.dps === 15, 'B1 quota zone');
ok(phaseForFraction(BOSSES.scale, 0.61) === 0 && phaseForFraction(BOSSES.scale, 0.6) === 1, 'B1 phase at 60%');
const N = BOSSES.neulbom.attacks;
ok(N.finSweep.windup === 1.3 && N.headRam.windup === 1.0 && N.spout.radius === 6 && N.spout.dur === 8, 'B2 P1 numbers');
ok(N.surge.level === 0.8 && N.surge.slow === 0.5 && N.summon.count === 6 && BOSSES.neulbom.poiseMax === 300, 'B2 P2 numbers');
ok(BOSSES.neulbom.length === 40, 'B2 40 m');
const Mk = BOSSES.minkyu;
ok(Mk.mirror.parryChance === 0.35 && Mk.mirror.feintAt === 0.4 && Mk.mirror.ampoules === 3 && Mk.poiseMax === 200, 'B4 mirror numbers');
ok(Mk.p2.duration === 90 && Mk.p2.windupMul === 0.8, 'B4 P2 90 s, windup x0.8');
const full = harvestProgressStep(Mk, 90, 0);
ok(Math.abs(full - 100) < 1e-6, `B4 progress reaches 100 after 90 s by time alone (${full})`);
ok(harvestProgressStep(Mk, 0, 450) > 0, 'B4 damage speeds the harvest');
const R = BOSSES.root;
ok(R.phaseHp.join() === '2000,2000,1500' && R.arena.y === -1000 - 260 * 3, 'B6 hp pools and floor y');
ok(R.attacks.bladeLine.count === 5 && R.attacks.bladeFan.count === 9 && R.floor.drop === 2, 'B6 P1 numbers');
ok(R.cores.count === 4 && R.mumyeong.hp === 1200 && R.shields.regen === 30, 'B6 P2/P3 numbers');
ok(letterCount(R, 4) === 12 && letterCount(R, 0) === 0, 'letters = burned x 3');
// text rules (GDD 5.4 / 27)
const banned = ['성좌', '도깨비', '스타 스트림', '그림자 군주', '게이트 브레이크', '헌터 협회', '탑의 관리자', '튜토리얼 층', '플레이어', '과즙', '즙이 튄다'];
const strings = [];
const collect = (o) => { if (typeof o === 'string') strings.push(o); else if (Array.isArray(o)) o.forEach(collect); else if (o && typeof o === 'object') Object.values(o).forEach(collect); };
for (const id of BOSS_ORDER) collect(BOSSES[id].text);
for (const s of strings) {
  ok(!s.includes('!') && !s.includes('！'), `no exclamation: ${s}`);
  for (const b of banned) ok(!s.includes(b), `banned word '${b}' in: ${s}`);
  if (/^\[(안내|통지|경고|수확)\]/.test(s)) ok(s.replace(/^\[[^\]]+\]\s*/, '').replace('{name}', '낙과').length <= 25, `<=25 chars: ${s}`);
}
ok(stageText(BOSSES.minkyu.text.phase2, 2)[0] === '[수확] 숙성 완료 개체를 확인하였습니다.', 'B4 P2 line matches GDD');
ok(BOSSES.minkyu.text.lastHarvested[0] === '1위면… 집에 보내 준다며.', 'B4 last line matches GDD');
ok(BOSSES.neulbom.text.dead.s1[0] === '[안내] 위협 해소. 지역 정화를 개시합니다.', 'B2 harvest line matches GDD');

// ------------------------------------------------------------------ 2. headless sim
section('headless sim');
const { bake } = await import('../src/world/heightfield.js');
bake();
const { physics } = await import('../src/world/physicsWorld.js');
const { EventBus } = await import('../src/core/events.js');
const { Walker } = await import('../src/player/walker.js');
const { bossesSystem: B } = await import('../src/systems/bosses.js');

const events = new EventBus();
const log = [];
const evLog = [];
for (const t of ['boss:start', 'boss:phase', 'boss:dead', 'boss:reset', 'boss:choice', 'boss:chosen', 'boss:mateHit', 'boss:shield', 'boss:core', 'boss:mumyeong']) events.on(t, (p) => evLog.push({ t, p }));
const windups = [];
events.on('enemy:windup', (e) => windups.push({ id: e.attackId, d: e.duration }));
const registered = new Set();
const spawned = [];
const game = {
  THREE, events, scene: new THREE.Scene(), physics,
  state: { flags: {}, sys: { stage: 1 }, origin: { nameLetters: ['정', '다', '온'], burnedLetters: ['다'] }, memories: {}, contracts: { slots: ['himi', null] } },
  flag(k) { return this.state.flags[k]; }, setFlag(k, v = true) { this.state.flags[k] = v; events.emit('flag', { key: k, value: v }); },
  mode: 'play', cutsceneDepth: 0, hudVisible: true,
  rig: { playShot(s) { this.shots = (this.shots || 0) + 1; this.last = s; }, stopShot() {}, shake() {}, punchZoom() {} },
  ui: { toast(t) { log.push(t); }, showBanner(t) { log.push('banner:' + t); }, subtitle(t) { log.push(t); }, hudLayer: null },
  audio: {}, hitstop() {}, save() {},
  sys: {
    stats: { derived: { hpMax: 1e7, staminaMax: 100, poise: 8, defense: 0 }, addEssence(n, src) { game._essence = (game._essence || 0) + n; void src; } },
    enemies: {
      register(e) { registered.add(e); }, unregister(e) { registered.delete(e); },
      spawn(kind, x, z) { const e = { kind, alive: true, pos: new THREE.Vector3(x, 0, z) }; spawned.push(e); return e; },
    },
    hud: { setBoss(name, hp, max, extra) { game._bar = name ? { name, hp, max, extra } : null; } },
  },
};
const player = new Walker(events); player.game = game; game.player = player;
B.init(game);
game.sys.bosses = B;

const DT = 1 / 120;
let simT = 0;
function step(sec, each) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) {
    player.step(DT);
    B.fixed(DT, game);
    if (i % 2 === 0) B.update(DT * 2, game);
    simT += DT;
    if (each && each(i * DT) === true) return true;
  }
  return false;
}
// teleport (not revive: a revive event aborts an active fight, which is the retry rule)
function place(x, z, y) { if (!player.alive) player.revive(x, y ?? physics.groundAt(x, z, 9999).y, z, 0); else player.teleport(x, y ?? physics.groundAt(x, z, 9999).y, z, 0); player.iframe = 0; }
const hits = () => player.hpMax - player.hp;
const healFull = () => { player.hp = player.hpMax; };
function finite(b) { return Number.isFinite(b.pos.x) && Number.isFinite(b.pos.y) && Number.isFinite(b.pos.z) && Number.isFinite(b.hp); }
function startViaGate(id) {
  const A = B.arenaOf(id);
  place(A.x + 4, A.z + 4, A.interior ? A.y + 0.05 : undefined);
  game.setFlag(`boss.${id}.open`, true);
  step(0.6);
  return B.active === B.bosses[id];
}
// deterministic hit: duelists would otherwise parry (35%) or roll through scripted test hits
function hitBoss(b, dmg, poise = 0, kind = 'heavy', part = null) { if ('parryCd' in b) { b.parryCd = 99; b.rollT = 0; } return (part || b).applyHit({ dmg, poiseDmg: poise, kind, bossReduced: true }); }
function fightUntil(b, sec) { return step(sec, () => !b.fighting); }

// ---- B1 저울
{
  const b = B.bosses.scale;
  ok(startViaGate('scale'), 'B1 starts from the arena trigger once open');
  ok(b.state === 'intro' && b.introT > BOSS_COMMON.introShot - 0.7, 'B1 first time plays the full intro');
  ok(B.walls.scale.closed, 'B1 fog wall colliders close');
  ok(registered.has(b) && registered.has(b.plateParts[0]), 'B1 entity + plates registered with enemies');
  // escape attempt: walk into the wall
  const A = B.arenaOf('scale');
  const mate = B.registerMate({ id: 'byeongtae', name: '노병태', pos: new THREE.Vector3(A.x - 6, physics.groundAt(A.x - 6, A.z, 9999).y, A.z), hp: 30, hpMax: 100 });
  step(3.6);
  ok(b.state === 'fight', 'B1 fight after intro');
  healFull();
  const hp0 = player.hp;
  b.weighT = 0; b.cool = 0;
  step(2.1);
  ok(b.weigh && b.weigh.target === mate, 'B1 달기 marks the lightest mate');
  for (let i = 0; i < 3; i++) hitBoss(b, 1, 0, 'light', b.plateParts[0]);
  ok(b.weigh && b.weigh.target === 'player', 'B1 3 plate hits switch the mark to the player');
  { // GDD 8.8 x0.85 is applied once, by combat — the boss must take a raw hit at face value
    const h0 = b.hp; b.applyHit({ dmg: 10, poiseDmg: 0, kind: 'light' });
    ok(Math.abs(h0 - b.hp - 10) < 1e-6, `boss does not re-apply x0.85 (took ${(h0 - b.hp).toFixed(2)})`);
    const h1 = b.hp; b.applyHit({ dmg: 10, poiseDmg: 0, kind: 'light', bossReduced: false });
    ok(Math.abs(h1 - b.hp - 8.5) < 1e-6, 'explicit bossReduced:false still gets x0.85');
    ok(b.attack === null || typeof b.attack.arc === 'number', 'windup attack carries arc');
    B.registerMate({ id: 'byeongtae', name: '노병태', pos: mate.pos }); B.unregisterMate({ id: 'byeongtae' });
    ok(!B.extraMates.some((m) => m.id === 'byeongtae'), 'unregisterMate accepts an {id} stub');
    B.registerMate(mate);
  }
  step(12);
  ok(player.hp < hp0, `B1 attacks reach the player (took ${(hp0 - player.hp).toFixed(0)})`);
  // phase 2
  hitBoss(b, b.hp - b.hpMax * 0.59);
  ok(b.state === 'transition' && b.invulnT > 1.1, 'B1 P2 transition is invulnerable 1.2 s');
  const before = b.hp; hitBoss(b, 100); ok(b.hp === before, 'B1 ignores damage during the transition');
  step(1.4);
  ok(b.phase === 2 && b.discs.length === 2, 'B1 P2 detaches two discs');
  healFull(); step(14);
  ok(windups.some((w) => w.id === 'scale.ledger') || windups.some((w) => w.id === 'scale.slam'), 'B1 P2 keeps attacking');
  hitBoss(b, b.hp - b.hpMax * 0.19);
  step(2.0);
  ok(b.quota && (b.quota.phase === 'on' || b.quota.phase === 'tele'), 'B1 quota zone at 20%');
  hitBoss(b, b.hp + 10);
  ok(!b.alive && evLog.some((e) => e.t === 'boss:dead' && e.p.id === 'scale'), 'B1 boss:dead');
  ok(!B.walls.scale.closed, 'B1 fog wall opens on death');
  ok(game._essence === 600, 'B1 grants 600 essence');
  ok(finite(b), 'B1 numbers stay finite');
  B.unregisterMate(mate);
  step(5);
  ok(b.state === 'dead', 'B1 dead state');
}

// ---- B2 늘봄
{
  const b = B.bosses.neulbom;
  ok(startViaGate('neulbom'), 'B2 starts');
  ok(b.parts.length >= 6 && registered.has(b.parts[0]), 'B2 head/fins/blowhole/body parts registered');
  step(3.6); healFull();
  const hp0 = player.hp;
  step(16);
  ok(player.hp < hp0, `B2 hurts the player (took ${(hp0 - player.hp).toFixed(0)})`);
  ok(new Set(windups.filter((w) => w.id.startsWith('neulbom.')).map((w) => w.id)).size >= 1, 'B2 uses its patterns');
  // jump check: fin sweep must miss an airborne player
  b.cancelAct(); b.cool = 99;
  const A0 = b.startAct('finSweep', { from: -1 });
  step(A0.windup - 0.05);
  player.vel.y = 6; player.pos.y += 0.6; player.setState('air');
  const hpJ = player.hp;
  step(A0.active * 0.6);
  ok(player.hp === hpJ || A0.hits.size === 0, 'B2 fin sweep can be jumped');
  step(3); b.cool = 0.5;
  hitBoss(b, b.hp - b.hpMax * 0.49, 0, 'heavy', b.parts.find((p) => p.partId === 'head'));
  step(1.4);
  ok(b.phase === 2 && spawned.length === 6, `B2 P2 summons 6 쭉정이 (${spawned.length})`);
  ok(physics.updrafts.some((u) => u.tag === 'neulbom.p2'), 'B2 P2 blowhole updraft');
  b.surgeT = 0; b.cool = 0; b.cancelAct();
  step(4);
  ok(!!b.surge || windups.some((w) => w.id === 'neulbom.surge'), 'B2 salt surge');
  hitBoss(b, b.hp + 10);
  ok(evLog.some((e) => e.t === 'boss:dead' && e.p.id === 'neulbom'), 'B2 boss:dead');
  step(3.5);
  ok(B.pendingChoice && B.pendingChoice.id === 'neulbom' && B.pendingChoice.options.length === 2, 'B2 exposes the choice hook');
  ok(B.choose('neulbom', 'sleep') && game.flag('boss.neulbom.choice') === 'sleep' && !B.pendingChoice, 'B2 choose() applies');
  ok(player.mods.moveMul === 1, 'B2 slow removed after the fight');
}

// ---- B4 탁민규: retry rule + harvested ending + executed ending
{
  const b = B.bosses.minkyu;
  ok(startViaGate('minkyu'), 'B4 starts');
  step(3.4); healFull();
  const hp0 = player.hp;
  step(10);
  ok(player.hp < hp0, `B4 hurts the player (took ${(hp0 - player.hp).toFixed(0)})`);
  // parry chance in neutral
  let parried = 0, n = 0;
  for (let i = 0; i < 60; i++) { b.cancelAct(); b.parryCd = 0; b.rollT = 0; b.drinkT = 0; b.stunT = 0; b.flinchT = 0; b.riposteT = 0; b.yaw = b.yawToPlayer(); const r = b.applyHit({ dmg: 0.01, poiseDmg: 0, kind: 'light', bossReduced: true }); n++; if (r.parried) parried++; }
  ok(parried > 8 && parried < 36, `B4 parries about 35% (${parried}/${n})`);
  // player death -> abort -> retry is short
  player.die({});
  step(0.2);
  player.revive(B.arenaOf('minkyu').x + 30, undefined, B.arenaOf('minkyu').z + 30, 0);
  step(0.1);
  ok(!B.active && b.state === 'dormant' && !B.walls.minkyu.closed, 'B4 resets on death');
  ok(startViaGate('minkyu') && b.introT <= BOSS_COMMON.retryShot + 1e-6, 'B4 retry skips the intro (0.6 s)');
  step(1.0);
  hitBoss(b, b.hp - b.hpMax * 0.49);
  step(1.4);
  ok(b.phase === 2 && b.windupMul === 0.8, 'B4 P2 speeds up windups x0.8');
  ok(game._bar && game._bar.extra.mode === 'harvest' && game._bar.max === 100, 'B4 bar turns into 수확 진행률');
  const minW = Math.min(...windups.filter((w) => w.id.startsWith('minkyu')).map((w) => w.d));
  ok(minW >= 0.6 - 1e-9, `B4 windups never below 0.6 s (${minW.toFixed(2)})`);
  step(91, () => !b.alive);
  ok(!b.alive && b.outcome === 'harvested', 'B4 harvested after 90 s');
  ok(game.flag('boss.minkyu.outcome') === 'harvested', 'B4 outcome flag');
  // second ending: execute in P2
  game.setFlag('boss.minkyu.dead', false);
  b.reset(); B.walls.minkyu.open(0);
  ok(B.start('minkyu'), 'B4 restart for the other ending');
  step(0.8);
  hitBoss(b, b.hp - b.hpMax * 0.49); step(1.4);
  b.enterBroken();
  const r = b.applyHit({ dmg: 50, kind: 'execute', bossReduced: true });
  ok(r.killed && b.outcome === 'executed', 'B4 execute in P2 gives the other ending');
}

// ---- B6 뿌리: three 무명 modes
for (const mode of ['ally', 'enemy', 'none']) {
  const b = B.bosses.root;
  game.setFlag('boss.root.dead', false);
  if (mode === 'ally') game.setFlag('mumyeong.ally', true);
  else if (mode === 'enemy') game.setFlag('mumyeong.ally', false);
  else delete game.state.flags['mumyeong.ally'];
  if (B.active) B.abort('test');
  b.reset();
  physics.interior = true;
  const A = B.arenaOf('root');
  ok(A.y === -1780 && A.r === 36, 'B6 arena from abyss fallback');
  place(A.x + 6, A.z + 6, A.y + 1.0);
  game.setFlag('boss.root.open', true);
  step(1.2);
  ok(B.active === b, `B6 starts (${mode})`);
  ok(Math.abs(player.pos.y - A.y) < 0.2, `B6 player stands on the panel floor (${player.pos.y.toFixed(2)})`);
  step(3.4); healFull();
  const hp0 = player.hp;
  step(12);
  ok(player.hp < hp0, `B6 P1 hurts (${(hp0 - player.hp).toFixed(0)})`);
  // floor flip drop
  b.cancelAct(); b.cool = 99; healFull();
  place(A.x + 10, A.z + 2, A.y + 0.05);
  step(0.3);
  b.startAct('floorFlip');
  step(1.5);
  ok(player.pos.y < A.y - 1.5, `B6 floor flip drops the player 2 m (${(player.pos.y - A.y).toFixed(2)})`);
  step(3.2);
  ok(player.pos.y > A.y - 0.2, 'B6 panel returns and lifts the player');
  b.cool = 0.5;
  hitBoss(b, b.hp + 1);
  step(1.4);
  ok(b.phase === 2, 'B6 P2');
  const before = b.hp; hitBoss(b, 300); ok(b.hp === before, 'B6 heart invulnerable in P2');
  ok(b.cores.every((c) => registered.has(c)), 'B6 cores registered');
  if (mode === 'enemy') ok(registered.has(b.mumyeong) && b.mumyeong.mode === 'enemy', 'B6 무명 enemy registered');
  if (mode === 'ally') ok(!registered.has(b.mumyeong) && b.mumyeong.alive && b.mumyeong.mode === 'ally', 'B6 무명 ally present, not hittable');
  if (mode === 'none') ok(!b.mumyeong.alive, 'B6 no 무명 without a choice');
  healFull(); step(6);
  for (const c of b.cores) c.applyHit({ dmg: 1000, bossReduced: true });
  step(0.2);
  if (mode === 'enemy') {
    ok(b.phase === 2, 'B6 enemy 무명 must fall before P3');
    hitBoss(b.mumyeong, 5000);
    step(0.2);
  }
  step(1.4);
  ok(b.phase === 3, `B6 P3 (${mode})`);
  const mem = B.readMemories();
  ok(mem.burned.length === 1 && mem.kept.length === 2, `memories read from name letters (${mem.burned.length}/${mem.kept.length})`);
  ok(B.shields.count === 2, 'B6 one amber shield per kept memory');
  healFull();
  const shotsBefore = evLog.filter((e) => e.t === 'boss:shield').length;
  step(8);
  ok(evLog.filter((e) => e.t === 'boss:shield').length > shotsBefore || player.hp < player.hpMax, 'B6 P3 letters fly (shield or hit)');
  hitBoss(b, b.hp + 1);
  ok(evLog.some((e) => e.t === 'boss:dead' && e.p.id === 'root'), `B6 boss:dead (${mode})`);
  step(5.5);
  evLog.length = 0;
}

// next cycle ("다음 회차"): hp, damage and poise x1.4^cycle are fixed at boss begin (not through combat:modify)
section('next cycle scaling');
{
  const dmgOf = (boss, id) => { let got = null; const had = game.sys.combat; game.sys.combat = { hitPlayer(o, atk) { got = atk.dmg; return { result: 'hit', dmg: 0 }; } }; if (!player.alive) player.setState?.('idle'); B.dealPlayer(boss, boss.def.attacks[id], 't'); if (had) game.sys.combat = had; else delete game.sys.combat; return got; };
  for (const [id, atkId] of [['scale', 'slam'], ['minkyu', 'heavy']]) {
    const boss = B.bosses[id];
    game.state.loot = { cycle: 0 };
    boss.resetStats();
    const hp0 = boss.hpMax, poise0 = boss.poiseMax, d0 = dmgOf(boss, atkId);
    game.state.loot.cycle = 1;
    boss.resetStats();
    const d1 = dmgOf(boss, atkId);
    ok(hp0 === boss.def.hp && boss.hpMax === Math.round(hp0 * 1.4) && boss.hp === boss.hpMax && boss.poiseMax === Math.round(poise0 * 1.4), `${id} cycle 1: hp ${hp0} -> ${boss.hpMax}, poise ${poise0} -> ${boss.poiseMax}`);
    ok(d0 === boss.def.attacks[atkId].dmg && Math.abs(d1 - d0 * 1.4) < 1e-6, `${id} cycle 1: ${atkId} damage ${d0} -> ${d1}`);
    game.state.loot.cycle = 2;
    boss.resetStats();
    ok(boss.hpMax === Math.round(hp0 * 1.96) && Math.abs(boss.cycMul - 1.96) < 1e-9, `${id} cycle 2: x1.96`);
  }
  const root = B.bosses.root;
  game.state.loot.cycle = 1; root.resetStats();
  ok(root.hpMax === Math.round(root.def.phaseHp[0] * 1.4) && root.cores.every((c) => c.hpMax === Math.round(root.def.cores.hp * 1.4) && c.hp === c.hpMax), 'root cycle 1: phase pool and cores x1.4');
  delete game.state.loot;
  for (const id of ['scale', 'minkyu', 'root']) { B.bosses[id].resetStats(); }
  ok(B.bosses.scale.hpMax === B.bosses.scale.def.hp && B.bosses.scale.cycMul === 1, 'no cycle: base numbers');
}

ok(!Object.values(B.bosses).some((b) => !finite(b)), 'all bosses finite after sims');
console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
