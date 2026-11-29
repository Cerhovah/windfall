// Headless check for the A9 systems (rest sites, regression, lantern, abyss, beacons, whale) with a mocked game
// around the real heightfield, physics world, restore mask, event bus, save schema and Walker.
// Run: node tools/a9.check.mjs
import * as THREE from 'three';
import { bake } from '../src/world/heightfield.js';
import { physics } from '../src/world/physicsWorld.js';
import { restoreMask } from '../src/world/restore.js';
import { EventBus } from '../src/core/events.js';
import { newState } from '../src/core/save.js';
import { Walker } from '../src/player/walker.js';
import { bellsSystem } from '../src/systems/bells.js';
import { restSitesSystem, SITES } from '../src/systems/restSites.js';
import { regressionSystem } from '../src/systems/regression.js';
import { lanternSystem, LANTERN } from '../src/systems/lantern.js';
import { abyssSystem, floorBase, FLOORS, ECHO_BASE } from '../src/systems/abyss.js';
import { whaleSystem } from '../src/systems/whale.js';

let fail = 0;
const ok = (c, msg) => { if (!c) { fail++; console.log('  FAIL', msg); } else console.log('  ok  ', msg); };
const near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

bake();
restoreMask.build();
const painted = [];
restoreMask.paint = (x, z, r, ch, v) => painted.push({ x, z, r, ch, v });
const waves = [];
const oldWave = restoreMask.wave.bind(restoreMask);
restoreMask.wave = (...a) => { waves.push(a); };

const log = [];
const events = new EventBus();
events.on('*', (e) => log.push(e.type));
const scene = new THREE.Scene();
const game = {
  scene, camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), renderer: { domElement: { height: 900 } },
  canvas: { style: {} }, events, physics, restore: restoreMask, state: newState('정다온', 'story'), settings: {},
  mode: 'play', sys: {}, interactables: [], cutsceneDepth: 0, time: 0, frame: 0, slot: 1, hudVisible: true, interior: null,
  input: { pressed: () => false },
  flag(k) { return this.state.flags[k]; },
  setFlag(k, v = true) { const old = this.state.flags[k]; if (old === v) return; this.state.flags[k] = v; this.events.emit('flag', { key: k, value: v, old }); },
  addInteractable(it) { this.interactables.push(it); return it; },
  removeInteractable(it) { this.interactables = this.interactables.filter((x) => x !== it); },
  beginCutscene() { this.cutsceneDepth++; this.player.lock('cutscene'); let e = false; return () => { if (!e) { e = true; this.cutsceneDepth--; if (!this.cutsceneDepth) this.player.unlock(); } }; },
  hitstop() {},
  enterInterior(info = {}) { this.physics.interior = true; this.interior = info; this.events.emit('interior', { on: true, info }); },
  exitInterior() { this.physics.interior = false; this.interior = null; this.events.emit('interior', { on: false }); },
  saves: 0,
  save() { this.saves++; this.events.emit('game:saved', {}); for (const s of systems) s.onSave?.(this.state, this); return true; },
  ui: { toast() {}, subtitle() {}, showBanner() {}, prompt() {}, fade: async () => {}, modalOpen: false },
  audio: { sfx() {} },
  rig: { pos: new THREE.Vector3(), cine: null, playShot(s) { this.cine = { ...s, t: 0 }; }, stopShot() { this.cine = null; }, snap() {}, shake() {} },
  sky: { hours: 12, day: 1, paused: false, dome: { visible: true }, clouds: { visible: true }, sun: { visible: true }, hemi: { visible: true } },
  water: { mesh: { visible: true } }, terrain: { group: { visible: true } },
};
game.player = new Walker(events);
game.player.game = game;
const systems = [regressionSystem, restSitesSystem, lanternSystem, abyssSystem, bellsSystem, whaleSystem];
for (const s of systems) game.sys[s.name] = s;

const tick = async (sec, dt = 1 / 60, fixed = false) => {
  const n = Math.round(sec / dt);
  for (let i = 0; i < n; i++) {
    game.time += dt; game.frame++;
    if (fixed) for (let k = 0; k < 2; k++) { game.player.step(1 / 120); for (const s of systems) s.fixed?.(1 / 120, game); }
    for (const s of systems) s.update?.(dt, game);
    if (game.rig.cine) { const c = game.rig.cine; c.t += dt; c.fn?.(Math.min(1, c.t / c.duration), c.t); if (c.t >= c.duration && !c.hold) game.rig.cine = null; }
    if (regressionSystem.seq) regressionSystem._tick(dt);
    await new Promise((r) => setImmediate(r));
  }
};

console.log('init');
const t0 = performance.now();
const colBefore = new Set([...physics.static.values()].flat()).size;
for (const s of systems) s.init(game);
for (const s of systems) s.onNewGame?.(game.state, game);
const colAfter = new Set([...physics.static.values()].flat()).size;
console.log('  init ms', (performance.now() - t0).toFixed(0), 'colliders +', colAfter - colBefore);
let draws = 0;
const mine = [];
scene.traverseVisible((o) => { if (o.isMesh || o.isPoints) { draws++; mine.push(o.name || o.type); } });
let drawsAbyss = 0;
abyssSystem.group.traverse((o) => { if (o.isMesh || o.isPoints) drawsAbyss++; });
console.log('  scene draw objects (outdoor visible):', draws, ' abyss group objects:', drawsAbyss);
ok(draws <= 24, 'A9 outdoor draw objects within budget: ' + draws);
ok(SITES.length === 16, '16 rest sites (12 outdoor + B1/B2/B3 + B3 track end)');
ok(bellsSystem.towers.length === 5, '5 beacon towers');

console.log('rest');
game.player.teleport(-280, undefined, 349);
game.player.hp = 20;
await restSitesSystem.rest('gate', { instant: true });
ok(game.state.rest.last === 'gate' && log.includes('rest'), 'rest sets last site and emits rest');
ok(game.player.hp === game.player.hpMax, 'rest refills hp');
ok(!restSitesSystem.isUnlocked('yeommak'), 'yeommak hearth locked at chapter 1');
game.state.chapter = 3; game.state.trust.yeommak = 1;
ok(restSitesSystem.isUnlocked('yeommak'), 'yeommak hearth opens at chapter 3 + trust 1');
const sp = restSitesSystem.spawnFor('gate');
ok(Number.isFinite(sp.y) && sp.y > 0, 'spawn point on ground ' + sp.y.toFixed(1));
ok(Math.hypot(sp.x + 300, sp.z - 330) > Math.hypot(-300 + 300, 300 - 330), 'gate spawn faces away from the B1 arena');
ok(restSitesSystem.site('emberhut')?.id === 'endfire' && restSitesSystem.site('bingmak')?.id === 'icecamp' && restSitesSystem.site('iki')?.id === 'moss', 'story site aliases resolve');
restSitesSystem.unlock('bingmak');
ok(restSitesSystem.isUnlocked('icecamp') && restSitesSystem.isVisited('icecamp'), 'unlock(id) opens and visits a site');
const ns = restSitesSystem.nearSite({ x: -296, y: 140, z: 302 }, 30);
ok(ns && ns.id === 'gate' && /lamp/.test(ns.kind) && ns.pos && ns.dist < 30, 'nearSite returns the nearest site with kind/pos/dist');
ok(restSitesSystem.nearSite({ x: 0, y: 300, z: -900 }, 30) === null, 'nearSite null far from sites');

console.log('death → rewind');
game.state.essence = 120;
game.player.teleport(-260, undefined, 360);
await tick(0.5);
game.player.die({ kind: 'test' });
ok(regressionSystem.seq && regressionSystem.seq.phase === 'freeze', 'freeze phase started');
ok(game.state.mark && game.state.mark.essence === 120 && game.state.essence === 0, 'essence moved into the mark');
await tick(4.5);
ok(!regressionSystem.seq, 'sequence finished');
ok(game.player.state !== 'dead' && game.player.hp === game.player.hpMax, 'player revived with full hp');
const gs = restSitesSystem.site('gate');
ok(Math.hypot(game.player.pos.x - gs.x, game.player.pos.z - gs.z) < 4, 'revived at last rest site');
ok(game.state.ledger.clock === 1 && game.state.ledger.deaths === 1, 'clock +1, deaths 1');
ok(Object.values(game.state.ledger.echo).reduce((a, b) => a + b, 0) === 1, 'echo transferred to one NPC');
ok(log.includes('rewind:start') && log.includes('rewind:done'), 'rewind events');
ok(near(regressionSystem.enemyHpMul(), 1.02), 'enemy hp mul at clock 1');

console.log('mark reclaim');
const it = regressionSystem.markIt;
ok(it.enabled(), 'mark interactable enabled');
regressionSystem.reclaimMark();
ok(game.state.essence === 120 && game.state.ledger.clock === 0.5 && !game.state.mark, 'reclaim returns essence and clock -0.5');

console.log('bills');
game.state.memories = { mom: 'kept', addr: 'kept' }; game.state.memFav = 'mom';
regressionSystem.addClock(3, 'test');
ok(game.state.ledger.due.includes(3), 'bill due at clock 3');
regressionSystem._nextBill();
ok(game.state.ledger.bills.length === 1 && game.state.memories.mom === 'burned', 'headless bill auto-collects the favourite memory');
regressionSystem.addClock(-3.5, 'test');

console.log('ledger mirror');
game.save();
const deathsSaved = game.state.ledger.deaths;
const older = JSON.parse(JSON.stringify(game.state)); older.ledger.deaths = 0; older.ledger.clock = 0;
game.state = older;
regressionSystem.onLoad(game.state, game);
ok(game.state.ledger.deaths === deathsSaved, 'loading an older copy keeps the ledger');

console.log('lantern');
lanternSystem.setOn(true);
await tick(0.1);
ok(lanternSystem.on && game.player.lantern && lanternSystem.light.intensity > 1, 'lantern lit');
ok(lanternSystem.light.distance === LANTERN.range, 'radius 9');
game.state.items.oil = 1;
await tick(7);
ok(!lanternSystem.on && game.state.items.oil === 0, 'auto off when oil runs out');
ok(!lanternSystem.setOn(true), 'cannot relight empty');
game.state.items.oil = 100;

console.log('beacon');
game.state.sugar = 20; game.state.chapter = 8; game.state.trust.yeommak = 3; game.state.ledger.clock = 2;
ok(bellsSystem.canLight(5) && !bellsSystem.canLight(1), 'beacon gating (5 at ch8, 1 at ch9)');
const lp = bellsSystem.light(5);
await tick(8);
await lp;
ok(game.flag('beacon.5') && game.flag('beacon.5.native'), 'beacon 5 lit with natives');
ok(game.state.sugar === 12 && game.state.ledger.clock === 1, 'sugar -8, clock -1');
game.state.trust.yeommak = 0; game.state.chapter = 9;
const lp2 = bellsSystem.light(1);
await tick(8); await lp2;
ok(game.flag('beacon.1') && !game.flag('beacon.1.native') && game.state.sugar === 8 && game.state.ledger.clock === 0.5, 'alone: half effect');
game.state.trust.yeommak = 3;
ok(bellsSystem._label(bellsSystem.tower(1)).includes('다시'), 'rekindle offered with natives later');

console.log('throat + abyss');
game.player.teleport(0, 150, 0);
game.player.pos.y = 150;
game.state.chapter = 9;
game.setFlag('abyss.open', true); // 목구멍은 M20 하강 이후에만 열린다
abyssSystem._checkThroat();
await tick(4);
ok(game.interior?.abyss && game.player.pos.y < -990, 'descended into B1 ' + game.player.pos.y.toFixed(1));
ok(!game.sky.dome.visible && !game.terrain.group.visible && !game.water.mesh.visible, 'outdoor meshes hidden');
ok(game.interior.k === 0 && game.interior.floor === 1 && abyssSystem.floor === 1, 'interior info k 0 / floor 1 (1-based)');
{ const A4 = abyssSystem.arena(4), A3 = abyssSystem.arena(3); ok(A4 && A4.y === -1780 && A4.r === 36 && A3.x === A4.x && A3.z === A4.z, 'arena(4) and arena(3) give the B4 root arena'); }
{ const A = abyssSystem.arena(4); const top = physics.groundAt(A.x + 3, A.z + 3, A.y + 1).y; ok(top < A.y - 1.5, 'no solid floor at the B4 arena top (ground ' + top.toFixed(1) + ')'); }
ok(scene.fog === abyssSystem.fog, 'interior fog swapped in');
// fall through the B1 shaft to B2 without a cloak
const b0 = floorBase(0), b1 = floorBase(1);
game.player.teleport(0.5, b0 + 0.3, 0.5);
game.player.hp = game.player.hpMax;
await tick(9, 1 / 60, true);
ok(Math.abs(game.player.pos.y - b1) < 0.6, 'landed on B2 floor y=' + game.player.pos.y.toFixed(1));
ok(game.player.state !== 'dead', 'nets made the drop survivable (hp ' + game.player.hp.toFixed(0) + ')');
ok(abyssSystem.zone?.k === 1, 'zone B2');
ok(restSitesSystem.isVisited('b2'), 'B2 lamp discovered');

console.log('B2 noise');
abyssSystem.noise = 95; let spawned = 0;
game.sys.enemies = { spawn: () => { spawned++; return { alive: true }; } };
abyssSystem._addNoise(10);
await tick(0.1);
ok(spawned === 3, 'noise 100 drops three husks');

console.log('B3 loop');
abyssSystem.enterFloor(2);
const B3 = { x: 5, z: -127 };
const plat = (lz) => game.player.teleport(B3.x - 8, floorBase(2) + 1.2, B3.z + lz);
for (let i = 0; i < 6; i++) { plat(-21); abyssSystem._updateB3(1 / 60); }
ok(abyssSystem.b3.rep === 6 && abyssSystem.b3.train === 'arriving', 'six repeats bring the last train');
ok(game.player.pos.z - B3.z > 15, 'player shifted forward by the loop');
await tick(8);
ok(abyssSystem.b3.train === 'arrived', 'train arrived');
game.player.teleport(B3.x + 2, floorBase(2) + 0.1, B3.z - 112);
abyssSystem._updateB3(1 / 60);
ok(game.flag('b3.refused') && abyssSystem.b3.train === 'leaving', 'walking past the train refuses it');

console.log('echo room');
game.sys.enemies = undefined;
const er = abyssSystem.enterEchoRoom({ reason: 'request' });
await tick(0.6); await er;
ok(abyssSystem.inEcho && Math.abs(game.player.pos.y - ECHO_BASE) < 1, 'in the convenience store');
game.player.teleport(5, ECHO_BASE + 0.05, -3.6);
await tick(1.5);
ok(!abyssSystem.inEcho && (game.state.items.echoShard || 0) === 1, 'escaped with an echo shard');
ok(game.interior?.abyss, 'returned to the abyss floor');

console.log('load inside abyss');
abyssSystem.leave();
const st2 = JSON.parse(JSON.stringify(game.state));
st2.player.pos = [0, floorBase(1) + 0.1, 3];
game.state = st2;
for (const s of systems) s.onLoad?.(st2, game);
ok(game.interior?.abyss && Math.abs(game.player.pos.y - floorBase(1)) < 1, 'load re-enters the saved floor');
abyssSystem.leave();

console.log('whale');
await tick(1);
ok(whaleSystem.mesh.visible && whaleSystem.pos.y >= 300, 'corpse in the sky y=' + whaleSystem.pos.y.toFixed(0));
game.setFlag('neulbom.stranded', true);
ok(!whaleSystem.mesh.visible && !whaleSystem.visible, 'stranded hides the sky corpse');
game.setFlag('neulbom.stranded', false); whaleSystem._apply();
ok(whaleSystem.mesh.visible, 'corpse back without flags');
game.setFlag('boss.neulbom.open', true);
ok(!whaleSystem.mesh.visible, 'boss.neulbom.open hides the sky corpse');
game.setFlag('boss.neulbom.open', false); game.state.flags['q.M09'] = 'active'; await tick(1.1);
ok(!whaleSystem.mesh.visible, 'M09 active hides the sky corpse');

console.log('beacon (quest call)');
game.state.chapter = 9; game.state.sugar = 30; game.state.ledger.clock = 4;
let lit = 0; const litOff = events.on?.('beacon:lit', () => lit++);
const lq = bellsSystem.light(3, { native: false, with: null });
await tick(8); await lq;
ok(game.flag('beacon.3') && game.flag('bell.3') && !game.flag('beacon.3.native'), 'quest light sets beacon.3 and bell.3');
ok(game.state.sugar === 26 && game.state.ledger.clock === 3.5, 'quest light alone: half effect');
ok(lit === 0, 'quest path leaves beacon:lit to quests');

console.log('lantern oil');
game.state.items.oil = 20;
ok(lanternSystem.spendOil(8) && Math.abs(game.state.items.oil - 12) < 1e-6 && !lanternSystem.spendOil(50), 'spendOil');

console.log('harvest');
let harvest = 0;
events.on('ending:harvest', (e) => { harvest++; e.handled = true; });
game.state.sugar = 100; events.emit('sugar', { v: 100, delta: 1 });
ok(harvest === 1, 'sugar 100 triggers ending:harvest once');

console.log(fail ? `\n${fail} FAILED` : '\nall passed');
process.exit(fail ? 1 : 0);
