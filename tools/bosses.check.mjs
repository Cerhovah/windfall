// Boss data + headless fight simulation (team A4). Run: node tools/bosses.check.mjs
// 1) data rules: GDD numbers/coordinates, windups >= 0.6 s after phase multipliers, recovery windows, text rules.
// 2) headless sim with the real Walker + physics: gate trigger, fog wall colliders, attacks reach the player,
//    phase transitions (1.2 s invulnerable), retry without intro, every boss's ending (incl. B4's two endings,
//    B6 with 무명 ally / enemy / absent, letter barrage = burned x 3, amber shields per kept memory).
// 3) open world: defence and effective hp, plunge cap on every part, longer repeat breaks, core quiet time, challenge label,
//    kill-time bot (real combat), prewarm leaves no trace (same snapshots with and without it, alive / dead / loaded).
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
  {
    // the poison cloud: one red ring from the warning to the end, strong enough to be read on pale salt and at night, never a second decal
    for (const c of b.clouds) { c.phase = 'off'; c.mesh.visible = false; } B.decals.clear(); b.act = null; healFull(); b.startAct('spout'); let c = null; step(3, () => { healFull(); return !!(c = b.clouds.find((k) => k.phase === 'tele')); });
    const d = c?.decal, red = (k) => k && k.mat.color.r > 0.3 && k.mat.color.r > 5 * k.mat.color.g && k.mat.color.r > 5 * k.mat.color.b;
    ok(red(d) && d.base >= 0.6 && d.dur === N.spout.telegraph + N.spout.dur, 'B2 cloud warning: a red ring for the whole life of the cloud'); let low = 1, two = 0;
    step(N.spout.telegraph + 1); step(4, () => { healFull(); low = Math.min(low, d.mat.opacity); two = Math.max(two, B.decals.items.filter((k) => k.alive && red(k) && Math.hypot(k.mesh.geometry.attributes.position.getX(0) - c.x, k.mesh.geometry.attributes.position.getZ(0) - c.z) < 1).length); });
    ok(c.phase === 'on' && d.alive && low >= 0.25 && two === 1, `B2 cloud: the ring stays readable while the poison is there (opacity at least ${low.toFixed(2)}, ${two} decal)`);
  }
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

// ------------------------------------------------------------------ 3. open world (P5)
// A fresh system per case (Object.create + init) with the real Walker and the real combat system.
section('open world: values');
const { combatSystem, isBehind } = await import('../src/systems/combat.js');
const { WEAPONS } = await import('../src/data/weapons.js');
const inPhysics = (c) => physics.moving.includes(c) || [...physics.static.values()].some((a) => a.includes(c));
// panels, whale and fog-wall colliders of one system leave the shared physics world
function release(S) {
  for (const b of Object.values(S.bosses)) b._removeColliders?.();
  for (const q of S.bosses.root.panels) if (q.c._cells) physics.removeCollider(q.c);
  if (S.bosses.root.catchFloor?._cells) physics.removeCollider(S.bosses.root.catchFloor);
  for (const w of Object.values(S.walls)) w.open(0);
  S.bosses.neulbom._removeUpdraft?.();
  physics.interior = false;
}
if (B.active) B.abort('test');
release(B);
function world({ mode = 'open', level = 5, weapon = 'pipe', lv = 0, str = 12, dex = 10, abyss = null } = {}) {
  const ev = new EventBus(), list = [], emitted = [];
  const emit = ev.emit.bind(ev); ev.emit = (t, p) => { emitted.push(t); return emit(t, p); };
  const g = {
    THREE, events: ev, scene: new THREE.Scene(), physics, mode: 'play', cutsceneDepth: 0, hudVisible: true, settings: {}, saves: 0,
    state: {
      mode, ripen: level, flags: {}, sys: { stage: 1 }, origin: { nameLetters: ['정', '다', '온'], burnedLetters: [] }, stats: { str, dex, vit: 10 },
      gear: { weapons: [{ id: weapon, lv }] }, skillPick: { [weapon]: 0 }, progress: { bosses: {} }, memories: {}, contracts: { slots: [] },
    },
    flag(k) { return this.state.flags[k]; }, setFlag(k, v = true) { this.state.flags[k] = v; },
    rig: { playShot() {}, stopShot() {}, shake() {}, punchZoom() {}, kick() {} }, ui: { toast() {}, showBanner() {}, subtitle() {} }, audio: { sfx() {} }, hitstop() {}, save() { this.saves++; },
    sys: {
      items: { currentWeaponId: () => weapon },
      stats: { derived: { hpMax: 1e6, staminaMax: 100, poise: 8, defense: 0, str, dex }, addEssence() {}, addSalt() {} },
      enemies: {
        register(e) { if (!list.includes(e)) list.push(e); }, unregister(e) { const i = list.indexOf(e); if (i >= 0) list.splice(i, 1); }, spawn() { return null; },
        hittables: () => list.filter((e) => e.alive !== false), applyHit: (e, h) => e.applyHit(h),
        findExecutable(p, yaw, range) { return list.find((e) => e.alive && e.broken && Math.hypot(e.pos.x - p.x, e.pos.z - p.z) - (e.radius || 0) < range) || null; },
      },
    },
  };
  if (abyss) g.sys.abyss = abyss;
  const w = new Walker(ev); w.game = g; g.player = w;
  const S = Object.create(B); S.active = null; S.pendingChoice = null; S._warm = null; S._fogWarm = null; S._arenaMode = undefined; S._evac = false;
  S.init(g); g.sys.bosses = S;
  combatSystem.init(g); g.sys.combat = combatSystem;
  const run = (sec, each) => { const n = Math.round(sec / DT); for (let i = 0; i < n; i++) { w.step(DT); combatSystem.fixed(DT, g); S.fixed(DT, g); if (i % 2 === 0) S.update(DT * 2, g); if (each?.(i * DT) === true) return true; } return false; };
  // puts the player at the rim of the arena and brings the boss to the fight state
  const enter = (id) => {
    const A = S.arenaOf(id); physics.interior = A.interior; S.bosses[id].ensureBuilt();
    w.teleport(A.x, A.interior ? A.y + 0.05 : physics.groundAt(A.x, A.z - A.r + 3, 9999).y, A.z - A.r + 3, 0); w.hp = w.hpMax;
    S.start(id, { short: true }); run(0.8); return S.bosses[id];
  };
  return { g, w, S, run, enter, emitted, list };
}
const targetsOf = (b) => [b, ...(b.plateParts || []), ...(b.parts || []).filter((p) => p.applyHit && p !== b), ...(b.cores || [])].filter((v, i, a) => a.indexOf(v) === i);

{ // story values are the old ones; the open values follow the data and rise from boss to boss
  const st = world({ mode: 'story' }), op = world();
  const STORY = { scale: [2400, 220], neulbom: [3400, 300], minkyu: [2400, 200], root: [2000, 260] };
  const eff = {};
  for (const id of BOSS_ORDER) {
    const b = st.S.bosses[id], o = op.S.bosses[id]; b.resetStats(); o.resetStats();
    ok(b.hpMax === STORY[id][0] && b.poiseMax === STORY[id][1], `story ${id}: hp ${b.hpMax}, poise ${b.poiseMax}`);
    ok(targetsOf(b).every((t) => t.defense === 0), `story ${id}: no defence on the boss or any part`);
    ok(b.hitHeight == null, `story ${id}: weapon hit volume unchanged`);
    const def = BOSSES[id].open.defense;
    ok(targetsOf(o).every((t) => t.defense === def), `open ${id}: defence ${def} on the boss and every part`);
    ok(o.poiseMax === STORY[id][1], `open ${id}: the first break needs the same poise`);
    const mit = combatSystem._enemyMit(o, { kind: 'light' });
    ok(Math.abs(mit - def / (def + 60)) < 1e-9, `open ${id}: combat reads the defence (${mit})`);
    const pool = id === 'root' ? BOSSES.root.open.phaseHp[0] + BOSSES.root.cores.count * BOSSES.root.open.coreHp + BOSSES.root.open.phaseHp[2] : o.hpMax;
    eff[id] = Math.round(pool / (1 - mit));
  }
  ok(st.S.bosses.root.def.phaseHp.join() === '2000,2000,1500' && st.S.bosses.root.cores.length === 0, 'story root phase pools');
  st.S.bosses.root.buildMeshes(); st.S.bosses.root.resetStats();
  ok(st.S.bosses.root.cores.length === 4 && st.S.bosses.root.cores.every((c) => c.hpMax === BOSSES.root.cores.hp && c.defense === 0), `story root cores: ${BOSSES.root.cores.hp} hp, defence 0`);
  op.S.bosses.root.buildMeshes(); op.S.bosses.root.resetStats();
  ok(op.S.bosses.root.cores.every((c) => c.hpMax === 410) && BOSSES.root.open.phaseHp[1] === 4 * 410, 'open root cores: 410 hp each, the bar shows their sum');
  ok(BOSSES.scale.open.dmg >= 0.7 && BOSSES.scale.open.dmg <= 1.1, `open scale: a level 1 novice does not win every time (damage x${BOSSES.scale.open.dmg}, win table in balance.sim)`);
  ok(BOSSES.scale.open.hp === 1700 && BOSSES.scale.open.hitCap === 30 && BOSSES.scale.open.defense >= 20 && BOSSES.scale.open.defense <= 40, `open scale: hp 1700, hitCap 30, defence ${BOSSES.scale.open.defense}`);
  ok(eff.scale < eff.neulbom && eff.neulbom < eff.minkyu && eff.minkyu < eff.root && eff.root > 4 * 1700, 'effective hp rises: ' + JSON.stringify(eff));
  console.log('  effective hp', JSON.stringify(eff));
  release(st.S); release(op.S);
}

section('open world: plunge cap');
{
  const POISE = 60;
  // the strongest plunge P3 can send: x3.2 of a late weapon, already reduced by combat (boss x0.85, defence)
  const send = (o, mul) => { const ap = combatSystem.weaponAP(), d = o.defense; return ap * mul * 0.85 * (1 - d / (d + 60)); };
  for (const id of BOSS_ORDER) {
    const W0 = world({ level: 17, weapon: 'mace', lv: 4, str: 18 });
    const b = W0.enter(id); if ('parryCd' in b) b.parryCd = 99;
    if (id === 'root') { b.applyHit({ dmg: b.hp + 1, poiseDmg: 0, kind: 'heavy', bossReduced: true }); W0.run(1.6); ok(b.phase === 2 && b.state === 'fight', 'root P2 for the core plunges'); }
    const list = targetsOf(b).filter((t) => t.alive !== false && !(id === 'root' && t === b));
    ok(list.length >= { scale: 3, neulbom: 7, minkyu: 1, root: 4 }[id], `${id}: ${list.length} targets take the plunge`);
    for (const t of list) for (const [label, dmg] of [['x3.2', send(t, 3.2)], ['absurd', 1e5]]) {
      b.time += 2; b.hp = b.hpMax; b.poise = 0; b.broken = false; b.rollT = 0; if (t.owner && 'dead' in t) t.hp = t.hpMax;
      const h0 = id === 'root' ? t.hp : b.hp;
      const r = t.applyHit({ dmg, poiseDmg: POISE, kind: 'plunge', source: 'player', bossReduced: true });
      const lost = h0 - (id === 'root' ? t.hp : b.hp), part = t === b || id === 'root' ? 1 : (t.dmgMul ?? 1) * (t.plungeMul ?? 1);
      ok(lost > 0 && lost <= b.hpMax * 0.12 + 1e-6 && lost <= send(t, 2.0) * part + 1e-6 && Math.abs(r.dmg - lost) < 1e-6, `${id} ${t.partId || t.id} plunge ${label}: ${lost.toFixed(1)} of ${b.hpMax} (part x${part.toFixed(2)})`);
    }
    // a small plunge is not raised to the cap
    { const t = list[0]; b.time += 2; b.hp = b.hpMax; if (id === 'root') t.hp = t.hpMax; const h0 = id === 'root' ? t.hp : b.hp; t.applyHit({ dmg: 10, poiseDmg: 0, kind: 'plunge', source: 'player', bossReduced: true }); ok(Math.abs(h0 - (id === 'root' ? t.hp : b.hp) - 10 * (t.dmgMul ?? 1) * (t.plungeMul ?? 1)) < 1e-6, `${id}: a weak plunge keeps its own damage`); }
    // one plunge over several overlapping parts is still one blow (strongest part only), the next plunge counts again
    if (id !== 'root' && list.length > 1) {
      b.time += 2; b.hp = b.hpMax; b.poise = 0; b.broken = false;
      const dmg = send(b, 2.0);
      for (const t of list) t.applyHit({ dmg, poiseDmg: POISE, kind: 'plunge', source: 'player', bossReduced: true });
      const one = b.hpMax - b.hp, best = Math.max(...list.map((t) => Math.min(b.hpMax * 0.12, dmg * (t.dmgMul ?? 1) * (t.plungeMul ?? 1))));
      ok(Math.abs(one - best) < 1e-6 && b.poise <= POISE + 1e-6, `${id}: ${list.length} parts in one plunge take ${one.toFixed(0)} (best part ${best.toFixed(0)}), poise ${b.poise}`);
      b.time += 1; const h1 = b.hp; list[0].applyHit({ dmg, poiseDmg: 0, kind: 'plunge', source: 'player', bossReduced: true });
      ok(b.hp < h1, `${id}: the next plunge lands`);
    }
    release(W0.S);
  }
  // from full health to death with nothing but the strongest possible plunges
  for (const id of BOSS_ORDER) {
    const W0 = world({ level: 17, weapon: 'mace', lv: 4, str: 18 });
    const b = W0.enter(id); let n = 0;
    for (let i = 0; i < 200 && b.alive; i++) {
      if ('parryCd' in b) { b.parryCd = 99; b.rollT = 0; }
      const t = id === 'neulbom' ? b.parts.find((p) => p.partId === 'blowhole') : id === 'root' && b.phase === 2 ? b.cores.find((c) => c.alive) : b;
      const r = t?.applyHit({ dmg: 1e5, poiseDmg: POISE, kind: 'plunge', source: 'player', bossReduced: true });
      if (r && r.dmg > 0) n++;
      W0.w.hp = W0.w.hpMax; W0.run(0.7);
    }
    ok(!b.alive && n >= 9, `${id}: ${n} plunges from full health to the end`);
    release(W0.S);
  }
  { // story mode: no cap, no merging
    const W0 = world({ mode: 'story', weapon: 'mace', lv: 4, str: 18 }); W0.g.setFlag('boss.neulbom.open', true);
    const b = W0.enter('neulbom'), t = b.parts.find((p) => p.partId === 'blowhole'), mul = (t.dmgMul ?? 1) * t.plungeMul;
    for (let i = 0; i < 2; i++) { const h0 = b.hp; t.applyHit({ dmg: 200, poiseDmg: 0, kind: 'plunge', bossReduced: true }); ok(Math.abs(h0 - b.hp - 200 * mul) < 1e-6 && 200 * mul > b.hpMax * 0.12, `story: blowhole plunge takes ${(h0 - b.hp).toFixed(0)} as before`); }
    release(W0.S);
  }
}

section('open world: one swing, one blow');
{
  const hit = (dmg, poiseDmg, swing) => ({ dmg, poiseDmg, kind: 'light', source: 'player', bossReduced: true, swing });
  const fresh = (b) => { b.hp = b.hpMax; b.poise = 0; b.broken = false; if ('parryCd' in b) { b.parryCd = 99; b.rollT = 0; } };
  for (const id of ['scale', 'neulbom']) {
    const W0 = world({ level: 9, weapon: 'chain', lv: 2, dex: 18 }), b = W0.enter(id), list = targetsOf(b), mul = (t) => t.dmgMul ?? 1;
    const best = Math.max(...list.map(mul)), up = [...list].sort((p, q) => mul(p) - mul(q));
    for (const [label, order] of [['weak parts first', up], ['strong parts first', [...up].reverse()]]) {
      fresh(b); const s = new Set();
      for (const t of order) t.applyHit(hit(20, 8, s));
      ok(Math.abs(b.hpMax - b.hp - 20 * best) < 1e-6 && b.poise <= 8 + 1e-6, `${id}: ${list.length} parts in one swing (${label}) take ${(b.hpMax - b.hp).toFixed(1)}, best part ${(20 * best).toFixed(1)}, poise ${b.poise}`);
      const h1 = b.hp; order[0].applyHit(hit(20, 8, new Set()));
      ok(Math.abs(h1 - b.hp - 20 * mul(order[0])) < 1e-6, `${id}: the next swing lands in full (${label})`);
    }
    fresh(b); for (const t of list) t.applyHit(hit(20, 0, null)); // blows that are not a swing (skills of the voice, contracts) keep adding up
    ok(b.hpMax - b.hp > 20 * best + 1, `${id}: blows without a swing still add up`);
    release(W0.S);
  }
  { // the real weapon: a chain sweep in front of the scale touches several targets and costs one blow
    const W0 = world({ level: 5, weapon: 'chain', lv: 4, dex: 18 }), { w } = W0, b = W0.enter('scale'), sw = new Map(), old = b.applyHit;
    b.applyHit = function (h, part) { const h0 = this.hp, r = old.call(this, h, part), q = sw.get(h.swing) || { n: 0, lost: 0, best: 0 }; q.n++; q.lost += h0 - this.hp; q.best = Math.max(q.best, h.dmg * (part?.dmgMul ?? 1)); sw.set(h.swing, q); return r; };
    W0.run(14, () => { w.hp = w.hpMax; w.stamina = 100; const d = Math.hypot(b.pos.x - w.pos.x, b.pos.z - w.pos.z); w.input.camYaw = Math.atan2(b.pos.x - w.pos.x, b.pos.z - w.pos.z); w.input.move.y = d > b.radius + 1.4 ? 1 : 0; if (d < b.radius + 1.9) w.input.attackLPressed = true; });
    const all = [...sw.entries()], many = all.filter(([, q]) => q.n > 1);
    ok(all.length >= 5 && many.length >= 2 && all.every(([k]) => k instanceof Set), `chain: ${all.length} swings on the scale, ${many.length} touch more than one part`);
    ok(all.every(([, q]) => q.lost <= q.best + 1e-6), `chain: no swing takes more than its best part (${many.map(([, q]) => q.lost.toFixed(0) + '/' + q.best.toFixed(0)).join(' ')})`);
    release(W0.S);
  }
  { // the weighed companion is saved by three touches of a plate, also when the same swing has already hit the body for as much
    const W0 = world({ level: 5, weapon: 'chain', lv: 4, dex: 18 }), b = W0.enter('scale'), plate = b.plateParts[0];
    b.weigh = { target: { id: 'mate', name: '동기', pos: b.pos.clone(), downed: false }, phase: 'mark', t: 0, strikes: 0, plateHits: 0 };
    const h0 = b.hp; let n = 0;
    while (n < 6 && b.weigh.target !== 'player') { const s = new Set(); b.applyHit(hit(20, 0, s)); plate.applyHit(hit(20, 0, s)); n++; }
    ok(n === 3 && Math.abs(h0 - b.hp - 60) < 1e-6, `scale: ${n} swings through body and plate free the companion and cost ${(h0 - b.hp).toFixed(0)}`);
    release(W0.S);
  }
  { // the cores of the root have their own health: one swing may hurt two of them
    const W0 = world({ level: 17, weapon: 'chain', lv: 4, dex: 24 }), b = W0.enter('root');
    b.applyHit({ dmg: b.hp + 1, poiseDmg: 0, kind: 'heavy', bossReduced: true }); W0.run(1.6);
    const s = new Set(), two = b.cores.slice(0, 2), h0 = two.map((c) => c.hp); for (const c of two) c.applyHit(hit(20, 0, s));
    ok(two.every((c, i) => c.hp < h0[i]), 'root: one swing hurts two cores');
    release(W0.S);
  }
  { // story mode: every part counts, as before
    const W0 = world({ mode: 'story', weapon: 'chain', lv: 4, dex: 18 }), b = W0.enter('scale'), list = targetsOf(b), s = new Set(), h0 = b.hp;
    for (const t of list) t.applyHit(hit(20, 0, s));
    ok(Math.abs(h0 - b.hp - 20 * list.reduce((q, t) => q + (t.dmgMul ?? 1), 0)) < 1e-6, `story scale: ${list.length} parts in one swing take ${(h0 - b.hp).toFixed(0)}`);
    release(W0.S);
  }
}

section('open world: the back of the whale');
{
  const K = BOSSES.neulbom.open.back, build = { level: 9, weapon: 'mace', lv: 2, str: 14 };
  ok(K.stay >= 4 && K.stay <= 6 && K.windup >= BOSS_COMMON.minWindup && K.tell === 'red' && K.unparryable && K.fall < 14, `whale back: ${K.stay} s of patience, ${K.windup} s of warning`);
  // a rider: put on the back at (along, side) of the body, hurt events and cue lines counted
  const rider = (o = {}) => {
    const W0 = world({ ...build, ...o }), { g, w } = W0, R = { hurt: [], cues: [], acts: [] };
    if (o.mode === 'story') g.setFlag('boss.neulbom.open', true);
    g.sys.hud = { cue: (t) => R.cues.push(t) };
    g.events.on('player:hurt', (e) => R.hurt.push([e.src?.id || e.src?.kind || '', e.dmg]));
    const b = W0.enter('neulbom');
    // the fight stands still except for the back: no other attack comes while a check is running
    if (o.calm !== false) { const old = b.startAct; b.startAct = function (id, ...a) { if (id !== 'shake') return null; R.acts.push(R.t); return old.call(this, id, ...a); }; }
    const at = (along, side) => [b.pos.x + Math.sin(b.yaw) * along + Math.cos(b.yaw) * side, b.pos.z + Math.cos(b.yaw) * along - Math.sin(b.yaw) * side];
    const top = (x, z) => { let y = null; for (const c of b.colliders) if (physics._contains(c, x, z, 0)) y = Math.max(y ?? -1e9, c.y + c.hy); return y; };
    R.t = 0; R.maxFall = 0;
    const go = (sec, each) => W0.run(sec, () => { R.t += DT; if (w.state === 'air') R.maxFall = Math.max(R.maxFall, -w.vel.y); return each?.(); });
    const up = (along = 5.6, side = 0) => { const [x, z] = at(along, side); w.teleport(x, top(x, z) + 0.02, z, b.yaw); };
    return { ...W0, b, R, at, top, go, up };
  };
  const inside = (Q) => Q.b.colliders.some((c) => physics._contains(c, Q.w.pos.x, Q.w.pos.z, 0) && Q.w.pos.y < c.y + c.hy - 0.05);
  { // standing still: patience, warning, throw; the fall itself costs nothing and the back is free again for a moment
    const Q = rider(), { b, w, R } = Q; Q.up(); w.hp = 60; let warn = null, thrown = null;
    Q.go(8, () => { if (warn == null && b.act?.id === 'shake') warn = R.t; if (thrown == null && R.hurt.length) thrown = R.t; return thrown != null; });
    ok(warn >= 4 && warn <= 6.5, `whale back: the warning comes after ${warn?.toFixed(1)} s`);
    ok(thrown - warn >= 1 && thrown - warn < 2, `whale back: thrown ${(thrown - warn).toFixed(2)} s after the warning`);
    ok(R.cues[0] === K.warn, `whale back: cue text (${R.cues[0]})`);
    ok(R.hurt.length === 1 && R.hurt[0][0] === 'neulbom.shake' && R.hurt[0][1] > 20 && R.hurt[0][1] < 40, `whale back: hurt by ${R.hurt.map((h) => h.join(' ')).join(', ')}`);
    ok(w.state === 'air' && w.vel.y > 5, `whale back: in the air (${w.state}, ${w.vel.y.toFixed(1)} m/s up), wings may open`);
    Q.go(2.5);
    ok(w.grounded && !b.onBack() && !inside(Q) && w.pos.y < b.pos.y + 1, `whale back: lands beside the body (y ${(w.pos.y - b.pos.y).toFixed(2)})`);
    ok(R.hurt.length === 1 && w.alive && R.maxFall <= K.fall + 0.2, `whale back: no fall damage (fastest ${R.maxFall.toFixed(1)} m/s, ${R.hurt.length} hurt)`);
    const n = R.acts.length, t0 = R.t; Q.up(); Q.go(6, () => R.acts.length > n);
    ok(R.t - t0 >= K.again - 0.1 && R.acts.length > n, `whale back: straight back up, the next warning after ${(R.t - t0).toFixed(1)} s`);
    release(Q.S);
  }
  { // from anywhere on the back, with next to no health: the throw may hurt, the fall never kills (at the very edge and on the thin tail the turning body may slip away underfoot first)
    const Q = rider(), { b, w, R } = Q, bad = []; let n = 0;
    for (const along of [-17, -10, -4, 0, 4, 8.5, 12, 18]) for (const k of [-0.95, -0.4, 0, 0.6, 0.95]) {
      const c = b.colliders.find((q) => Math.abs(along - q._z) <= q.hz) || b.colliders[0], side = k * c.hx;
      Q.up(along, side); w.hp = 32; R.hurt.length = 0; b.ride.t = K.stay; b.ride.dmg = 0; n++;
      Q.go(4.5); // warning, throw, landing
      const d = Math.hypot(w.pos.x - b.A.x, w.pos.z - b.A.z);
      if (R.hurt.length > 1 || (Math.abs(k) < 0.9 && along > -15 && !R.hurt.length) || !w.alive || !w.grounded || inside(Q) || b.onBack(0) || d > b.A.r) bad.push(`${along}/${side.toFixed(1)}: ${R.hurt.map((h) => h.join(' '))} ${w.state} y ${(w.pos.y - b.pos.y).toFixed(1)}`);
      if (b.act) b.cancelAct();
    }
    ok(!bad.length, `whale back: ${n} places, every rider lands alive beside the body: ${bad.slice(0, 5).join(' | ')}`);
    release(Q.S);
  }
  { // wings: a glider just above the back is thrown too, and falls as softly as anyone else. Folding and opening the wings on the way down changes nothing
    const Q = rider(), { b, w, R } = Q, bad = []; w.abilities.cloak = true; let n = 0, thrown = 0, folds = 0;
    for (const [along, side] of [[5, 0], [1, 2], [-6, 0], [14, 0]]) for (const h of [0.6, 2.2]) for (const mash of [0, 0.3, 0.5]) {
      if (b.act) b.cancelAct();
      const [x, z] = Q.at(along, side); w.teleport(x, Q.top(x, z) + h, z, b.yaw + Math.PI / 2); w.hp = 32; R.hurt.length = 0; Q.b.startAct('shake', {}, K); b.act.t = b.act.windup - 0.02;
      w.setState('air'); w.vel.set(Math.sin(w.yaw) * 9, 0, Math.cos(w.yaw) * 9); w.startGlide(); let next = 0.2, up = false; n++; const t0 = R.t;
      Q.go(6, () => { if (w.vel.y > 9) up = true; if (up && mash && R.t - t0 > next && !w.grounded) { w.input.jumpPressed = true; next += mash; if (w.state === 'glide') folds++; } return up && w.grounded && w.state !== 'air' && w.state !== 'glide'; });
      if (up) thrown++;
      if (!w.alive || R.hurt.length !== 1 || inside(Q)) bad.push(`${along}/${side}+${h} mash ${mash}: ${R.hurt.map((q) => q.join(' '))} ${w.state}`);
    }
    ok(thrown === n && folds > 0 && !bad.length, `whale back: ${thrown} of ${n} gliders thrown, wings folded ${folds} times, no fall damage: ${bad.slice(0, 4).join(' | ')}`);
    // a plunge caught by the throw is thrown like a standing rider
    if (b.act) b.cancelAct(); const [x, z] = Q.at(6, 0); w.teleport(x, Q.top(x, z) + 1.5, z, b.yaw); w.hp = w.hpMax; R.hurt.length = 0; b.startAct('shake', {}, K); b.act.t = b.act.windup - 0.02;
    w.setState('air'); w.plunge = { phase: 'drop', t: 0, y0: w.pos.y, vy0: 0, fall0: 0, steer: 0, target: null }; Q.go(3);
    ok(R.hurt.length === 1 && !b.onBack() && w.grounded && w.pos.y < b.pos.y + 1, `whale back: a plunge caught by the throw goes over the side (${R.hurt.map((q) => q.join(' '))}, y ${(w.pos.y - b.pos.y).toFixed(1)})`);
    // wings that climb well above the back end the soft landing: a real fall is a real fall
    w.teleport(...Q.at(5, 0).flatMap((v, i) => (i ? [b.pos.y + 6.2, v] : [v])), b.yaw); Q.go(0.05); w.setState('glide'); w.pos.y = b.pos.y + K.softH + 1; b._softFall(); ok(!b._offBack, 'whale back: flying high above the back ends the soft landing');
    w.setState('idle'); release(Q.S);
  }
  { // leaving in time costs nothing (from the middle of the back, half a second after the warning, just running), a jump on the spot does not help
    const Q = rider(), { b, w, R } = Q;
    for (const [label, side, hurt] of [['off the left side', -1, 0], ['off the right side', 1, 0], ['a jump on the spot', 0, 1]]) {
      Q.up(5.6, side * 0.2); R.hurt.length = 0; b.ride.t = K.stay;
      Q.go(4.5, () => {
        w.input.move.y = 0; if (b.act?.id !== 'shake' || b.act.phase !== 'windup') return false;
        if (side && b.onBack() && b.act.t > 0.5) { w.input.camYaw = Math.atan2(Math.cos(b.yaw) * side, -Math.sin(b.yaw) * side); w.input.move.y = 1; w.input.sprint = true; }
        if (!side && b.act.t > b.act.windup - 0.25 && w.grounded) w.input.jumpPressed = true;
        return false;
      });
      ok(R.hurt.length === hurt, `whale back: ${label}: ${R.hurt.length} hurt (${R.hurt.map((h) => h.join(' ')).join(', ')})`);
      if (b.act) b.cancelAct();
    }
    release(Q.S);
  }
  { // blows from the back: the open blowhole is the weak point, enough of them end the patience early, then it stays shut for a while
    const Q = rider(), { b, w, R } = Q, B = b.blow, body = b.parts.find((p) => p.partId?.startsWith('body')), fin = b.parts.find((p) => p.partId === 'finL');
    const lose = (t, dmg = 10, more = {}) => { const h0 = b.hp; t.applyHit({ dmg, poiseDmg: 0, kind: 'light', source: 'player', bossReduced: true, swing: new Set(), ...more }); return +(h0 - b.hp).toFixed(3); };
    ok(lose(B) === 15 && lose(body) === 8 && lose(fin) === 11 && lose(b) === 10 && lose(b, 15, { back: true }) === 15, 'whale from the ground: every part as before');
    Q.up(); Q.go(0.1);
    ok(lose(B) === 15 && lose(body) === 10 * K.hide && lose(b) === 10 * K.hide && lose(b, 15, { back: true }) === 10 * K.hide, `whale back: open blowhole x1.5, hide x${K.hide}, no backstab`);
    ok(b.parts.every((p) => !isBehind(p.pos.x, p.pos.z, p.yaw, w.pos.x, w.pos.z)), 'whale back: a rider stands behind no part');
    ok(!b.act, 'whale back: a few light blows do not wake it'); lose(B, b.hpMax * K.share / 1.5 + 1); Q.go(0.1);
    ok(b.act?.id === 'shake', `whale back: ${Math.round(K.share * 100)} % of its health from the back starts the warning at once`);
    ok(lose(B) === 10 * K.hide && lose(B, 30, { kind: 'plunge', swing: null }) === 30 * K.hide, 'whale back: the blowhole is shut from the warning on');
    Q.go(4); ok(!b.onBack() && lose(B) === 10 * K.hide && lose(body) === 8, 'whale back: still shut after the throw, the flanks are as before');
    b.time += 5; Q.up(); Q.go(0.1); lose(B); ok(R.cues.includes(K.shutText), `whale back: cue for the shut blowhole (${K.shutText})`);
    Q.go(K.shut + 1, () => { w.hp = w.hpMax; return false; }); ok(b.shutT <= K.shut && b.shutT > 0 || lose(B) === 15, 'whale back: the blowhole opens again');
    release(Q.S);
  }
  { // it opens again by itself, and a fresh fight starts with an open one
    const Q = rider(), { b } = Q, h = () => { const h0 = b.hp; b.blow.applyHit({ dmg: 10, poiseDmg: 0, kind: 'light', bossReduced: true, swing: new Set() }); return h0 - b.hp; };
    Q.go(0.1); ok(b.lid.visible === false, 'whale: no lid on the open blowhole');
    b.shutT = 2; ok(h() === 5, 'whale: shut'); Q.go(0.1); ok(b.lid.visible === true, 'whale: a lid shows that the blowhole is shut'); Q.go(2.1); ok(h() === 15 && b.lid.visible === false, 'whale: open again after the time, the lid is gone');
    b.shutT = 9; b.ride.t = 4; b.lid.visible = true; b.resetStats(); ok(b.shutT === 0 && b.ride.t === 0 && b.ride.dmg === 0 && !b.lid.visible, 'whale: a new try starts fresh');
    release(Q.S);
  }
  { // story mode: the old back, no throw, no hide, no soft landing
    const Q = rider({ mode: 'story', calm: false }), { b, w, R } = Q, ids = new Set(); let off = 0;
    const lose = (t, more = {}) => { const h0 = b.hp; t.applyHit({ dmg: 10, poiseDmg: 0, kind: 'light', bossReduced: true, swing: new Set(), ...more }); return h0 - b.hp; };
    Q.up(); Q.go(25, () => { if (b.act) ids.add(b.act.id); if (w.pos.y < b.pos.y + 3) { off++; Q.up(); } return false; });
    ok(!ids.has('shake') && ids.size > 0 && !R.cues.length, `story whale: 25 s on the back, attacks ${[...ids].join()}`);
    ok(Math.abs(lose(b.blow) - 15) < 1e-9 && Math.abs(lose(b) - 10) < 1e-9 && b.parts.every((p) => p.yaw === b.yaw), 'story whale: part values on the back as before');
    ok(!b.openTune && b.shutT === 0 && b.lid.visible === false, 'story whale: no open values, no lid');
    release(Q.S);
  }
}

section('open world: repeated breaks, cores, label');
for (const mode of ['open', 'story']) {
  const W0 = world({ mode }); W0.g.setFlag('boss.scale.open', true);
  const b = W0.enter('scale'), seen = [];
  for (let k = 0; k < 3; k++) {
    const need = b.poiseMax; seen.push(need);
    b.applyHit({ dmg: 0, poiseDmg: need - 1, kind: 'heavy', bossReduced: true }); ok(!b.broken, `${mode}: ${need - 1} poise does not break it`);
    b.applyHit({ dmg: 0, poiseDmg: 1, kind: 'heavy', bossReduced: true }); ok(b.broken, `${mode}: break ${k + 1} at ${need}`);
    W0.w.hp = W0.w.hpMax; W0.run(BOSS_COMMON.breakTime + 0.2); b.poise = 0; b.cancelAct();
    ok(!b.broken, `${mode}: it recovers from break ${k + 1}`);
  }
  ok(seen.join() === (mode === 'open' ? '220,264,317' : '220,220,220'), `${mode}: poise per break ${seen.join()}`);
  W0.S.abort('test'); W0.S.start('scale', { short: true });
  ok(b.poiseMax === 220, `${mode}: a new fight starts from 220 again`);
  W0.run(1); b.applyHit({ dmg: 0, poiseDmg: 220, kind: 'heavy', bossReduced: true });
  ok(b.broken && b.poiseMax === (mode === 'open' ? 264 : 220), `${mode}: the count of breaks starts again too (${b.poiseMax})`);
  release(W0.S);
}
for (const mode of ['open', 'story']) {
  const W0 = world({ mode, level: 17 }); W0.g.setFlag('boss.root.open', true); W0.g.setFlag('mumyeong.ally', true);
  const b = W0.enter('root');
  b.applyHit({ dmg: b.hp + 1, poiseDmg: 0, kind: 'heavy', bossReduced: true });
  const live = () => b.tentacles.filter((t) => t.state !== 'off').length;
  W0.run(20, () => { W0.w.hp = W0.w.hpMax; return b.phase === 2 && b.state === 'fight' && live() > 0; });
  ok(live() > 0, `${mode} root P2: tentacles come up`);
  b.tentT = 0.05;
  const n0 = live();
  b.cores[0].applyHit({ dmg: 1e4, kind: 'heavy', bossReduced: true });
  if (mode === 'open') {
    ok(b.cores[0].dead && live() === 0 && b.tentacles.every((t) => !t.mesh?.visible), 'open: a destroyed core clears the tentacles');
    let first = null; W0.run(12, (t) => { W0.w.hp = W0.w.hpMax; if (live() > 0) { first = t; return true; } return false; });
    ok(first != null && first >= BOSS_COMMON.openCoreQuiet - 0.05 && first < 9, `open: the next tentacle comes ${first?.toFixed(2)} s later (>= 3)`);
  } else ok(b.cores[0].dead && live() === n0 && b.tentT < 0.1, 'story: tentacles do not care about a destroyed core');
  release(W0.S);
}
{
  const label = (id, level, dead) => { const W0 = world({ level }); if (dead) W0.g.setFlag(`boss.${id}.dead`, true); return W0.S.challengeLabel(id); };
  ok(label('scale', 5) === '보스에 도전한다: 저울 · 권장 레벨 5 · 지금 레벨 5', 'label: ' + label('scale', 5));
  ok(label('scale', 3) === '보스에 도전한다: 저울 · 권장 레벨 5 · 지금 레벨 3', 'label, two levels under: ' + label('scale', 3));
  ok(label('scale', 2) === '보스에 도전한다: 저울 · 권장 레벨 5 · 지금 레벨 2 · 위험', 'label, three levels under: ' + label('scale', 2));
  ok(label('minkyu', 14, true) === '보스에 다시 도전한다: 탁민규 · 권장 레벨 13 (보상 25%) · 지금 레벨 14', 'rematch label: ' + label('minkyu', 14, true));
  for (const id of BOSS_ORDER) ok(label(id, 1).startsWith('보스에 도전한다: ') && label(id, 1).endsWith('위험') && !label(id, BOSSES[id].open.level).includes('위험'), `${id}: the danger word depends on the level`);
}

for (const mode of ['open', 'story']) { // a save made in the abyss: the first question about an outdoor arena comes while the outdoor ground is switched off
  const W0 = world({ mode }), { S, w, g } = W0; g.setFlag('boss.scale.open', true);
  physics.interior = true; w.teleport(5, -1000, -100, 0); S.update(1 / 60, g);
  const y0 = S.arenaOf('scale').y;
  physics.interior = false;
  const A = S.arenaOf('scale'), y = physics.groundAt(A.x, A.z, 9999).y;
  ok(Math.abs(y0 - y) < 3 && Math.abs(A.y - y) < 0.6 && S.arenaOf('scale') === A, `${mode}: arena height after leaving the abyss: ${A.y.toFixed(1)} (ground ${y.toFixed(1)}, guessed ${y0.toFixed(1)} inside)`);
  W0.enter('scale'); W0.run(0.5);
  ok(S.active === S.bosses.scale && S.bosses.scale.state === 'fight', mode + ': the fight is not called off for being far away');
  release(S);
  if (mode === 'story') { // the story starts a fight by walking in: a remembered height of -99999 kept the gate shut for good
    const W1 = world({ mode }); W1.g.setFlag('boss.scale.open', true);
    physics.interior = true; W1.w.teleport(5, -1000, -100, 0); W1.S.update(1 / 60, W1.g);
    physics.interior = false; const q = W1.S.arenaOf('scale'); W1.w.teleport(q.x, undefined, q.z - q.r + 6, 0); W1.run(0.6);
    ok(W1.S.active === W1.S.bosses.scale, 'story: walking into the arena after a load inside the abyss starts the fight');
    release(W1.S);
  }
}

for (const mode of ['open', 'story']) { // fog walls: every wall is built on the first outdoor frame, long before the player stands in that arena
  const armed = (W) => { for (const id of BOSS_ORDER) W.g.setFlag(`boss.${id}.open`, true); return W; };
  const W0 = armed(world({ level: 17, mode })), { S, w, g } = W0;
  const stands = (id, y, label) => { const q = S.walls[id]; ok(q && q.base <= y && q.base > y - 6 && q.base + q.h > y + 8, `${mode}, ${label}: the ${id} wall goes from ${q?.base.toFixed(1)} to ${(q?.base + q?.h).toFixed(1)}, its floor is at ${y.toFixed(1)}`); };
  physics.interior = false; w.teleport(-280, undefined, 345, 0); S.update(1 / 60, g);
  for (const id of BOSS_ORDER) stands(id, S.arenaOf(id).y, 'built outdoors');
  const b = W0.enter('root'); W0.run(2, () => { w.hp = w.hpMax; });
  const q = S.walls.root, half = q.h / 2;
  ok(b.fighting && q.closed && q.mesh.visible && Math.abs(q.mesh.position.y - b.pos.y) < half, `${mode}: root fight after walking in from outdoors: the wall stands around the player (mesh ${q.mesh.position.y.toFixed(1)}, floor ${b.pos.y.toFixed(1)})`);
  release(S);
  // built from a guessed height inside the abyss: built again once the player is outside
  const W1 = armed(world({ mode })); physics.interior = true; W1.w.teleport(5, -1780, -293, 0); W1.S.update(1 / 60, W1.g);
  const old = W1.S.walls.scale, mark = W1.S.challengePos('scale');
  physics.interior = false; W1.w.teleport(-280, undefined, 345, 0); W1.S.update(1 / 60, W1.g);
  ok(old && W1.S.walls.scale !== old && !W1.g.scene.children.includes(old.mesh) && W1.S.challengePos('scale') !== mark, mode + ': wall and challenge mark from inside the abyss are measured again outside');
  release(W1.S);
}

{ // the pale outdoor wall of the two bright bosses darkens with the night in the open world; by day, for the dark whale, in the story and in the abyss it keeps its colour
  const { FOG_WALL_NIGHT } = await import('../src/systems/bosses.js');
  const tone = (mode, id, night) => {
    const W0 = world({ mode, level: 17 }); W0.g.setFlag(`boss.${id}.open`, true); W0.g.sky = { nightness: 0 };
    const b = W0.enter(id), c = () => W0.S.walls[id].mat.uniforms.uColor.value.toArray(), day = c();
    W0.g.sky.nightness = night; W0.S.update(1 / 60, W0.g); const k = c().map((v, i) => v / day[i]);
    W0.g.sky.nightness = 0; W0.S.update(1 / 60, W0.g); const back = c().every((v, i) => v === day[i]);
    release(W0.S); return { hex: new THREE.Color(...day).getHexString(), k, back, b };
  };
  for (const id of ['scale', 'minkyu']) {
    const K = FOG_WALL_NIGHT[id], full = tone('open', id, 1), half = tone('open', id, 0.5);
    ok(full.hex === 'd9d6cf' && full.k.every((v) => Math.abs(v - K) < 1e-6) && K < 0.6 && full.back, `open ${id}: wall colour x${full.k[0].toFixed(2)} at full night, unchanged by day`);
    ok(half.k.every((v) => Math.abs(v - (1 + K) / 2) < 1e-6), `open ${id}: x${half.k[0].toFixed(2)} at dusk`);
  }
  for (const [mode, id] of [['open', 'neulbom'], ['story', 'scale'], ['story', 'minkyu'], ['open', 'root'], ['story', 'root']]) { const q = tone(mode, id, 1); ok(q.hex === 'd9d6cf' && q.k.every((v) => v === 1), `${mode} ${id}: the wall does not change at night`); }
}

{ // the challenge mark near the first rest site: a red pillar means "too hard for you" (data/pois.js), so in the open world this one is a pale gold
  const { MARK_TINT } = await import('../src/systems/bosses.js'), { BEAM_TINT } = await import('../src/data/pois.js');
  const W0 = world(), { S, g } = W0, c = S.challengePos('scale'); physics.interior = false; W0.w.teleport(c.x, undefined, c.z - 40, 0);
  const seen = (mode) => { g.state.mode = mode; S._markUpdate('scale', true, 0); return S._marks.scale.userData.lit.map((o) => o.material.color.clone()); };
  const story = seen('story'), open = seen('open'), hsl = (q) => q.getHSL({}, THREE.SRGBColorSpace), deg = (a, b) => { const d = Math.abs(a - b) * 360; return Math.min(d, 360 - d); };
  ok(story.length === 2 && story.every((q) => q.getHexString() === 'ff5a3c'), 'story: the mark keeps its colour');
  ok(open.every((q) => q.getHexString() === new THREE.Color(MARK_TINT.open).getHexString()), 'open: flame and beam both change');
  const M = hsl(open[0]); // measured on the mark that is drawn
  const [, amber, red] = BEAM_TINT.map((t) => t && hsl(new THREE.Color(t)));
  ok(M.l >= 0.8 && M.l - amber.l >= 0.25 && M.l - red.l >= 0.25, `lighter than the amber and red beams: ${M.l.toFixed(2)} against ${amber.l.toFixed(2)} and ${red.l.toFixed(2)}`);
  ok(deg(M.h, red.h) >= 30, `hue ${(M.h * 360).toFixed(0)} is ${deg(M.h, red.h).toFixed(0)} degrees from the red beam`);
  const lab = (q) => { const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116), x = f((0.4124 * q.r + 0.3576 * q.g + 0.1805 * q.b) / 0.9505), y = f(0.2126 * q.r + 0.7152 * q.g + 0.0722 * q.b), z = f((0.0193 * q.r + 0.1192 * q.g + 0.9505 * q.b) / 1.089); return new THREE.Vector3(116 * y - 16, 500 * (x - y), 200 * (y - z)); };
  for (const [i, name] of [[1, 'amber'], [2, 'red']]) { const d = lab(open[0]).distanceTo(lab(new THREE.Color(BEAM_TINT[i]))), was = lab(story[0]).distanceTo(lab(new THREE.Color(BEAM_TINT[i]))); ok(d > 50, `open: Lab distance to the ${name} beam ${d.toFixed(0)} (the old colour: ${was.toFixed(0)})`); }
  release(S);
}

{ // the trunk is wide (radius 3.6) and a weapon is swung at chest height: standing next to it must be enough, as with the first boss
  const reach = (id) => {
    const W0 = world({ level: 17, weapon: 'pipe' }), b = W0.enter(id), { w } = W0; b.think = () => {};
    let far = 0;
    for (let d = 0.3; d < 4.5; d += 0.3) {
      w.teleport(b.pos.x, b.pos.y + 0.05, b.pos.z - b.radius - d, 0); w.setState('idle'); w.attack = null; w.combo = 0; w.comboT = 0; w.stamina = 100; w.hp = w.hpMax;
      b.hp = b.hpMax; b.poise = 0; b.broken = false; w.input.camYaw = 0; w.input.attackLPressed = true;
      W0.run(0.9, () => { w.input.attackLPressed = false; }); if (b.hp < b.hpMax) far = d;
    }
    release(W0.S); return far;
  };
  const a = reach('scale'), r = reach('root');
  ok(a > 2.5 && r >= a - 0.35, `pipe reach from the surface: root trunk ${r.toFixed(1)} m, first boss ${a.toFixed(1)} m`);
}

section('open world: kill times (bot)');
// full: never hurt and always in reach, spends every bit of stamina. Otherwise it swings `burst` times, steps back for `rest`
// seconds, leaves tentacle circles, rolls away from projectiles, walks from core to core and executes on breaks.
function botFight(id, o) {
  const { g, w, S, run, enter } = world(o);
  void run;
  const R = { t: 0, breaks: 0, taken: 0 };
  if (o.full) combatSystem.hitPlayer = () => ({ result: 'ignored', dmg: 0 }); else delete combatSystem.hitPlayer;
  let rest = 0, burst = 0, rollCd = 0, off = 0, blocked = 0, swings = 0, landed = 0, last = null;
  g.events.on('boss:broken', () => R.breaks++);
  g.events.on('player:hurt', (e) => { R.taken += e.dmg; });
  g.events.on('player:attack', () => { if (swings > 0 && landed === 0) off = Math.min(1.4, off + 0.35); swings++; landed = 0; if (o.burst && ++burst >= o.burst) { burst = 0; rest = o.rest; } });
  g.events.on('combat:hit', (e) => { if (e.src === w) landed++; });
  const b = enter(id), P = o.policy || 'skill+light';
  for (let i = 0; R.t < 600 && b.alive; i++, R.t += DT) {
    const p = w.pos, inp = w.input; inp.move.x = inp.move.y = 0; inp.sprint = false;
    rollCd -= DT; if (w.state !== 'attack') rest -= DT;
    if (b.state === 'fight') {
      let tgt = null, bd = Infinity, flee = null, roll = false;
      for (const e of g.sys.enemies.hittables()) {
        if ((id === 'root' && b.phase === 2 && !b.cores.includes(e)) || Math.abs(e.pos.y - p.y) > 3) continue;
        const d = Math.hypot(e.pos.x - p.x, e.pos.z - p.z) - (e.radius || 0.5); if (d < bd) { bd = d; tgt = e; }
      }
      if (!o.full) {
        for (const t of b.tentacles || []) if (t.state === 'tele' && t.t > 0.25 && Math.hypot(t.x - p.x, t.z - p.z) < 2.9) flee = Math.atan2(p.x - t.x, p.z - t.z);
        for (const pool of [S.blades, S.paper, S.letters]) for (const it of pool.items) {
          if (!it.alive || it.delay > 0 || it.spent) continue;
          const dx = p.x - it.p.x, dz = p.z - it.p.z, tt = (dx * it.v.x + dz * it.v.z) / ((it.v.x ** 2 + it.v.z ** 2) || 1);
          if (tt > 0 && tt < 0.16 && Math.hypot(dx - it.v.x * tt, dz - it.v.z * tt) < it.r + 0.5 && Math.abs(it.p.y + it.v.y * tt - p.y - 0.9) < 1.6) roll = true;
        }
      }
      const free = w.state === 'idle' || w.state === 'move' || (w.state === 'attack' && w.attack?.phase === 'recovery');
      if (roll && rollCd <= 0 && w.stamina > 22) { inp.dodgePressed = true; rollCd = 0.6; inp.camYaw = tgt ? Math.atan2(tgt.pos.x - p.x, tgt.pos.z - p.z) + Math.PI / 2 : 0; inp.move.y = 1; }
      else if (flee != null) { inp.camYaw = flee; inp.move.y = 1; }
      else if (tgt) {
        if (tgt !== last) { last = tgt; off = 0; swings = 0; }
        if (w.state === 'move') blocked = Math.hypot(w.vel.x, w.vel.z) < 0.4 && bd < 3 ? blocked + DT : 0;
        inp.camYaw = Math.atan2(tgt.pos.x - p.x, tgt.pos.z - p.z);
        if (tgt.broken && bd < 2) { off = 0; swings = 0; if (free) inp.interactPressed = true; }
        else if (rest > 0) { if (bd < 4 && (w.state === 'idle' || w.state === 'move')) { inp.camYaw += Math.PI; inp.move.y = 1; } }
        else if (bd > (blocked > 0.25 ? 9 : WEAPONS[o.weapon || 'pipe'].light[0].reach - 0.1 - off)) { if (w.state === 'idle' || w.state === 'move') inp.move.y = 1; inp.sprint = bd > 6 && w.stamina > 40; }
        else if (free && !w.buffer) {
          const L = w.weapon.light[(w.attack || w.comboT > 0) ? (w.combo + 1) % w.weapon.light.length : 0], spare = o.full ? 0 : 22;
          if (P.includes('skill') && w.skillCd <= 0 && w.stamina >= w.skill.stamina + spare) inp.skillPressed = true;
          else if (P.includes('skill') && w.skillCd < 0.8 && w.skillCd > 0) { /* stamina for the skill */ }
          else if (P.includes('light') && w.stamina >= L.stamina + spare) inp.attackLPressed = true;
          else if (P.includes('heavy') && w.stamina >= w.weapon.heavy.stamina + spare) inp.attackHPressed = true;
        }
      }
    }
    if (o.full) { w.hp = w.hpMax; if (w.state === 'hitstun') w.stunT = 0; }
    w.step(DT); combatSystem.fixed(DT, g); S.fixed(DT, g); if (i % 2 === 0) S.update(DT * 2, g);
  }
  delete combatSystem.hitPlayer;
  R.dead = !b.alive;
  release(S);
  return R;
}
{
  const med = (a) => a.slice().sort((x, y) => x - y)[a.length >> 1], clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const times = {};
  const go = (name, id, n, o) => { const rs = Array.from({ length: n }, () => botFight(id, o)); ok(rs.every((r) => r.dead), `${name}: the bot wins`); times[name] = med(rs.map((r) => r.t)); console.log(`  ${name}: ${rs.map((r) => r.t.toFixed(0)).join(' / ')} s, damage taken ${med(rs.map((r) => r.taken)).toFixed(0)}`); return rs; };
  const L5 = { level: 5, weapon: 'pipe', lv: 0, str: 12, dex: 10 };
  const all = [...go('scale L5 pipe+0, light', 'scale', 5, { ...L5, full: true, policy: 'light' }), ...go('scale L5 pipe+0, skill+light', 'scale', 5, { ...L5, full: true }), ...go('scale L5 pipe+0, heavy', 'scale', 5, { ...L5, full: true, policy: 'heavy' })];
  const T = med(all.map((r) => r.t));
  ok(T >= 45 && T <= 75, `scale at level 5 with the +0 pipe, full uptime: ${T.toFixed(1)} s (45-75)`);
  const slow = { burst: 2, rest: 2.5 }, mace = { weapon: 'mace', dex: 10 };
  go('scale L5 pipe+0, unhurried', 'scale', 1, { ...L5, ...slow });
  go('neulbom L9 mace+2, unhurried', 'neulbom', 1, { ...mace, ...slow, level: 9, lv: 2, str: 14 });
  go('minkyu L13 mace+3, unhurried', 'minkyu', 1, { ...mace, ...slow, level: 13, lv: 3, str: 16 });
  go('root L17 mace+4, full', 'root', 1, { ...mace, level: 17, lv: 4, str: 18, full: true });
  const r4 = Math.max(...go('root L17 mace+4, unhurried', 'root', 2, { ...mace, ...slow, level: 17, lv: 4, str: 18 }).map((r) => r.t));
  const r0 = Math.max(...go('root L17 mace+0, unhurried', 'root', 2, { ...mace, ...slow, level: 17, lv: 0, str: 18 }).map((r) => r.t));
  ok(r4 <= 300, `root with mace +4: ${clock(r4)} (<= 5:00)`);
  ok(r0 <= 360, `root with mace +0: ${clock(r0)} (<= 6:00)`);
  ok(times['root L17 mace+4, unhurried'] > times['scale L5 pipe+0, unhurried'], 'the last boss takes longer than the first one');
}

section('prewarm equivalence');
{
  const spot = { early: { x: 5, y: -1780, z: -293, r: 36 }, real: { x: 9, y: -1772, z: -288, r: 34 } }; // the abyss answers with another place once its floor is laid
  const snap = ({ S, g, w }) => {
    const o = { pending: S.pendingChoice?.id || null, flags: JSON.stringify(g.state.flags), saves: g.saves, hp: Math.round(w.hp) };
    for (const id of BOSS_ORDER) {
      const b = S.bosses[id], a = S._arena[id];
      o[id] = [b.state, b.alive, b.dead, !!b._shown, !!b.root?.visible, b.pos.toArray().map((v) => +v.toFixed(3)).join(), +b.yaw.toFixed(3), b.hp, b.hpMax, b.poiseMax, b.choice ?? null, b.sinkT ?? null, !!b._colAdded, !!a?.final, a ? [a.x, a.y, a.z, a.r].map((v) => +v.toFixed(3)).join() : null, !!S.walls[id]?.closed, !!S._marks[id]?.visible].join('|');
    }
    const R = S.bosses.root;
    o.floor = [!!R.floorBuilt, !!R.floorMesh?.visible, !!R.pit?.visible, R.panels.filter((q) => inPhysics(q.c)).length, !!(R.catchFloor && inPhysics(R.catchFloor)), R.panels.length && R._shown ? R.panels[0].c.y : null].join('|');
    return JSON.stringify(o);
  };
  const colliders = () => { let n = physics.moving.length; for (const a of physics.static.values()) n += a.length; return n; };
  // life: 'alive' | 'dead' | 'loaded' (a save with the boss alive) | 'loadedDead'; warm: null | 'before' (before onLoad) | 'after'
  const play = (mode, id, life, choice, warm) => {
    const abyss = { cur: spot.early, arena() { return this.cur; }, entry: () => null };
    const W0 = world({ mode, abyss }), { S, g, w, run } = W0, out = [];
    const dead = life === 'dead' || life === 'loadedDead';
    const flags = () => { g.setFlag(`boss.${id}.open`, true); if (dead) { g.setFlag(`boss.${id}.dead`, true); if (choice) g.setFlag(`boss.${id}.choice`, choice); } };
    const doWarm = () => {
      const f0 = JSON.stringify(g.state), e0 = W0.emitted.length, c0 = colliders(), s0 = g.saves, a0 = JSON.stringify(S._arena);
      const vis0 = new Map(); g.scene.traverse((n) => vis0.set(n, n.visible));
      const back = S.prewarm(g);
      ok(typeof back === 'function' && S.prewarm(g) === back, `prewarm ${mode} ${id} ${life}: returns one restore function`);
      ok(BOSS_ORDER.every((k) => S.bosses[k].root?.visible && !S.bosses[k]._shown), `prewarm ${mode} ${id} ${life}: every boss is built, none is marked as shown`);
      back(); back();
      let wrong = 0; g.scene.traverse((n) => { if (n !== g.scene && vis0.has(n) && n.visible !== vis0.get(n)) wrong++; });
      ok(wrong === 0 && g.scene.children.every((n) => vis0.has(n) || !n.visible || n.isInstancedMesh), `prewarm ${mode} ${id} ${life}: restore hides what it built`);
      ok(JSON.stringify(g.state) === f0 && W0.emitted.length === e0 && colliders() === c0 && g.saves === s0 && JSON.stringify(S._arena) === a0, `prewarm ${mode} ${id} ${life}: no state, event, collider, save or arena change`);
    };
    if (life.startsWith('loaded')) { if (warm === 'before') doWarm(); flags(); S.onLoad(g.state, g); if (warm === 'after') doWarm(); out.push(snap(W0)); }
    else { flags(); if (warm) doWarm(); if (dead) S.bosses[id].reset(); out.push(snap(W0)); }
    const go = (near) => {
      abyss.cur = spot.real; // the floor is laid when the player gets there
      const inside = id === 'root' && near, A = id === 'root' ? spot.real : S.arenaOf(id);
      physics.interior = inside;
      w.teleport(near ? A.x : A.x + 900, near && inside ? A.y + 0.05 : undefined, near ? A.z - A.r - 6 + (inside ? 9 : 0) : A.z + 900, 0); w.iframe = 99;
      S.update(1 / 60, g); out.push(snap(W0)); run(0.1); out.push(snap(W0));
    };
    go(true); go(false); go(true);
    if (!dead) {
      S.start(id, { short: true }); run(0.3); out.push(snap(W0));
      S.abort('test'); run(0.1); out.push(snap(W0));
    }
    S.onLoad(g.state, g); out.push(snap(W0)); go(true); // the same page loads a save again after the boss was shown
    const r = { out, ev: W0.emitted.filter((t) => t.startsWith('boss:')).join() };
    release(S);
    return r;
  };
  const diff = (a, b) => { const x = JSON.parse(a), y = JSON.parse(b || '{}'); return Object.keys(x).filter((k) => x[k] !== y[k]).map((k) => `\n     ${k}: ${x[k]}  ->  ${y[k]}`).join(''); };
  let n = 0;
  for (const mode of ['open', 'story']) for (const id of BOSS_ORDER) for (const [life, choice] of [['alive'], ['dead'], ['loaded'], ['loadedDead'], ...(id === 'neulbom' ? [['loadedDead', 'end'], ['dead', 'sleep']] : [])]) {
    const cold = play(mode, id, life, choice, null);
    for (const warm of life.startsWith('loaded') ? ['before', 'after'] : ['before']) {
      const hot = play(mode, id, life, choice, warm);
      const at = cold.out.findIndex((s, i) => s !== hot.out[i]);
      ok(at < 0 && cold.ev === hot.ev, `prewarm ${mode} ${id} ${life}${choice ? ' ' + choice : ''} (${warm}): ${at < 0 ? 'events' : 'step ' + at + diff(cold.out[at], hot.out[at])}`);
      n += cold.out.length;
    }
    if (id === 'root') ok(cold.out.some((s) => s.includes('9,-1772,-288,34') && JSON.parse(s).root.includes('|true|9,-1772')), `cold ${mode} root ${life}: the arena becomes final at the real place`);
  }
  console.log(`  ${n} snapshots compared`);
}
// ------------------------------------------------------------------ 4. saves and leaving
section('saves: the whale beaten, but stored before it had sunk; leaving to the title during a fight');
{
  const dead = (mode, choice) => { const W0 = world({ mode }); Object.assign(W0.g.state.flags, { 'boss.neulbom.dead': true, 'boss.neulbom.open': true, 'boss.neulbom.rematch': true, ...(choice ? { 'boss.neulbom.choice': choice } : {}) }); const A = W0.S.arenaOf('neulbom'); W0.w.teleport(A.x, physics.groundAt(A.x, A.z - 20, 9999).y, A.z - 20, 0); return W0; };
  let W0 = dead('open'); W0.S.onLoad(W0.g.state, W0.g);
  ok(W0.g.flag('boss.neulbom.choice') === 'end' && !W0.S.pendingChoice && W0.S.canRematch('neulbom'), 'open: a save without the choice is healed on load, the whale can be challenged again');
  ok(!W0.emitted.includes('boss:chosen') && !W0.emitted.includes('boss:dead'), 'open: healing pays and tells nothing');
  ok(W0.S.challenge('neulbom') === true && W0.S.active?.bossId === 'neulbom', 'open: and the rematch starts');
  W0 = dead('open', 'sleep'); W0.S.onLoad(W0.g.state, W0.g); ok(W0.g.flag('boss.neulbom.choice') === 'sleep' && !W0.S.pendingChoice, 'open: a stored choice stays');
  W0 = dead('story'); W0.S.onLoad(W0.g.state, W0.g); ok(W0.g.flag('boss.neulbom.choice') === undefined && W0.S.pendingChoice?.options.length === 2, 'story: the choice is still the player\'s');
  for (const mode of ['open', 'story']) for (const id of ['scale', 'neulbom', 'minkyu']) {
    W0 = world({ mode }); if (mode === 'story') W0.g.setFlag(`boss.${id}.open`, true);
    const b = W0.enter(id); W0.run(0.5); const wall = W0.S.walls[id], seen = () => [!!W0.S.active, !!b._shown && b.state !== 'dormant', !!wall?.mesh.visible, !!W0.S._marks?.[id]?.visible];
    const before = seen(); W0.g.mode = 'title'; W0.g.events.emit('title:enter', {});
    ok(before[0] && before[2] && seen().every((v) => !v) && !wall.colliders?.length, `${mode} ${id}: nothing of the fight stands behind the title (${before} → ${seen()})`);
  }
  physics.interior = false;
}
section('open mode: out over the closed wall, the fight ends');
{
  for (const id of ['scale', 'neulbom', 'minkyu']) {
    const W0 = world({ mode: 'open' }), A = W0.S.arenaOf(id); W0.enter(id); W0.run(0.5); W0.w.iframe = 99;
    const at = (d) => { const x = A.x, z = A.z + d; W0.w.teleport(x, physics.groundAt(x, z, 9999).y, z, 0); W0.w.iframe = 99; };
    at(A.r - 1); W0.run(1.5); const inside = !!W0.S.active && W0.S.walls[id].colliders.length > 0;
    at(A.r + 4); W0.run(0.6); const still = !!W0.S.active; at(A.r + 4); W0.run(0.8);
    ok(inside && still && !W0.S.active && !W0.S.walls[id].colliders.length, `${id}: at the edge it goes on, more than a second outside ends it and opens the wall (${inside} ${still} ${!!W0.S.active})`);
  }
  { // a flyer over the wall can still come back (the wind of the whale's second phase lifts above it); once down outside, or far out, it ends, with a line that says why
    const W0 = world({ mode: 'open' }), A = W0.S.arenaOf('neulbom'), said = []; W0.g.ui.toast = (t) => said.push(t); W0.enter('neulbom'); W0.run(0.5);
    const fly = (d) => { W0.w.teleport(A.x, A.y + 30, A.z + d, 0); W0.w.iframe = 99; W0.w.state = 'glide'; }, tick = (n, d) => { for (let i = 0; i < n; i++) { fly(d); W0.S.fixed(1 / 60, W0.g); } };
    tick(180, A.r + 10); const up = !!W0.S.active, quiet = !said.length; tick(2, A.r + 22);
    ok(up && quiet && !W0.S.active && said.length === 1 && /싸움이 끝났다/.test(said[0]), `three seconds gliding outside the wall: it goes on; far out it ends and says so (${up} ${!!W0.S.active} ${said})`);
  }
  { // hopping about outside with the glider does not hold the fight open: the time on the ground adds up until he is back inside
    const W0 = world({ mode: 'open' }), A = W0.S.arenaOf('scale'); W0.enter('scale'); W0.run(0.5); const at = (d, st, n) => { for (let i = 0; i < n; i++) { const x = A.x, z = A.z + d; W0.w.teleport(x, physics.groundAt(x, z, 9999).y, z, 0); W0.w.iframe = 99; W0.w.state = st; if (W0.S.active) W0.S.fixed(1 / 60, W0.g); } };
    at(A.r + 4, 'idle', 24); at(A.r + 4, 'glide', 60); const one = !!W0.S.active; at(A.r - 2, 'idle', 2); at(A.r + 4, 'idle', 24); at(A.r + 4, 'glide', 60); at(A.r + 4, 'idle', 24); const two = !!W0.S.active; at(A.r + 4, 'glide', 60); at(A.r + 4, 'idle', 24);
    ok(one && two && !W0.S.active, `hops of 0.4 s on the ground outside: the third ends it, coming inside starts over (${one} ${two} ${!!W0.S.active})`);
  }
  // the root's third phase wipes the hint of the second at once
  const b = world({ mode: 'open' }).S.bosses.root, said = []; const ui = b.game.ui; const old = ui.subtitle; ui.subtitle = (t) => said.push(t);
  try { b.applyMode?.(); b.openTune = b.openTune || { p2Hint: 'x', letters: 4 }; b._hintT = 5; b.onPhase(3); } finally { ui.subtitle = old; }
  ok(said[0] === '' && b._hintT === 0, 'root: the hint "break the cores first" leaves with the cores (' + JSON.stringify(said) + ')');
  physics.interior = false;
}
console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
