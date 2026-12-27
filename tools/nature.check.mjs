// Node check for the nature system (A8): plans the scatter, runs the real init() against a headless game
// object with the real villages layout, and verifies craters/keepsakes, keep-outs (rest sites, boss arenas,
// the abyss bowl), frozen forest, draw-call budget and the interior toggle. Usage: node tools/nature.check.mjs
import * as THREE from 'three';

const ctx = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

const { bake, height, CRATERS } = await import('../src/world/heightfield.js');
const { restoreMask } = await import('../src/world/restore.js');
const { physics } = await import('../src/world/physicsWorld.js');
const { EventBus } = await import('../src/core/events.js');
const LM = await import('../src/data/landmarks.js');
bake();
restoreMask.build();
const { villagesSystem } = await import('../src/systems/villages.js');
const { natureSystem: N, planNature } = await import('../src/systems/nature.js');

let fails = 0;
const ok = (cond, msg) => { if (!cond) { fails++; console.log('  FAIL', msg); } };

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9a978d, 18, 175);
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 5000);
camera.position.set(-320, 150, 300);
const flags = {};
const state = { trust: {}, ledger: { clock: 7 } };
const terrainVis = { v: true }, waterVis = { v: true }, skyInt = { v: false };
const game = {
  scene, camera, physics, restore: restoreMask, events: new EventBus(), mode: 'play', time: 0, state,
  sky: { hours: 22, colors: { hemi: 0.2 }, uniforms: { uNight: { value: 1 } }, bindGame() {}, setInterior(v) { skyInt.v = v; } },
  terrain: { setVisible(v) { terrainVis.v = v; } }, water: { setVisible(v) { waterVis.v = v; }, addPool: () => null },
  player: { pos: new THREE.Vector3(-300, 136, 330) }, ui: { showBanner() {} }, audio: { sfx() {} },
  flag: (k) => flags[k], setFlag: (k, v = true) => { flags[k] = v; }, sys: {},
};
villagesSystem.init(game);
game.sys.villages = villagesSystem;
const before = new Set(); for (const l of physics.static.values()) for (const c of l) before.add(c);

const t0 = performance.now();
N.init(game);
console.log('nature init ms', (performance.now() - t0) | 0);
const P = N.plan;
for (const [k, v] of Object.entries(P.scatter)) console.log(`  ${k.padEnd(12)} ${v.length}`);

// craters + keepsakes
ok(CRATERS.length === LM.CRATER_FIELD.count, 'crater count ' + CRATERS.length);
ok(N.craters.length === CRATERS.length && N.keepsakes.length >= CRATERS.length * 2, 'keepsakes ' + N.keepsakes.length);
for (const c of CRATERS) {
  const rim = [[1, 0], [-1, 0], [0, 1], [0, -1]].reduce((a, [dx, dz]) => a + height(c.x + dx * c.r * 1.05, c.z + dz * c.r * 1.05), 0) / 4, mid = height(c.x, c.z);
  ok(rim - mid > c.depth * 0.4, `crater ${c.id} shallow (${(rim - mid).toFixed(2)} vs ${c.depth.toFixed(2)})`);
  ok(c.r >= 3 && c.r <= 8 && c.depth >= 1 && c.depth <= 2, 'crater size ' + c.id);
}
// frozen forest
ok(P.frozen.length >= LM.FROZEN_FOREST.statues * 0.8, 'frozen statues ' + P.frozen.length);

// keep-outs: nature colliders vs rest sites / arenas / abyss bowl trees
const mine = []; for (const l of physics.static.values()) for (const c of l) if (!before.has(c) && !mine.includes(c)) mine.push(c);
const near = (c, x, z, r) => (c.type === 'cyl' ? Math.hypot(c.x - x, c.z - z) < c.r + r : Math.hypot(c.x - x, c.z - z) < Math.hypot(c.hx, c.hz) + r);
for (const s of LM.REST_SITES) ok(!mine.some((c) => near(c, s.x, s.z, 3)), `rest site ${s.n} ${s.name} blocked by nature`);
for (const a of Object.values(LM.ARENAS)) {
  const hit = mine.filter((c) => near(c, a.x, a.z, a.r - 2) && !(a.id === 'B5' && Math.hypot(c.x - a.x, c.z - a.z) < 1)); // B5: the king's own stem
  ok(!hit.length, `arena ${a.name} has ${hit.length} nature collider(s)`);
}
const A = LM.ABYSS;
for (const k of ['deadTree', 'snagPine', 'mossyDead', 'giantMold', 'boulder']) ok(!P.scatter[k].some((it) => Math.hypot(it.x, it.z) < A.rimR - 4), k + ' inside the abyss bowl');
ok(P.keepOuts.length > 100, 'keepOuts list');

// per-frame + draw calls near the landing field and in the forest
let maxDraw = 0;
for (const pos of [[-300, 150, 330], [-600, 80, -300], [-60, 280, -480], [600, 60, -300], [0, 340, 200]]) {
  camera.position.set(...pos);
  game.time += 0.1;
  N._snap = true;
  N.update(0.1, game);
  for (let i = 0; i < 40; i++) N.update(1 / 60, game);
  const st = N.stats();
  maxDraw = Math.max(maxDraw, st.draws);
  console.log(`  at ${pos.join(',')}: draws ${st.draws}, instances ${st.instances}, landmarks ${st.landmarks}`);
}
ok(maxDraw <= 32, 'nature draw calls ' + maxDraw);
ok(restoreMask.uniforms.uBlightGlobal.value > 0, 'blight follows the crop clock');

// interior toggle hides the outdoor world
game.events.emit('interior', { on: true });
ok(!terrainVis.v && !waterVis.v && skyInt.v, 'interior hides terrain/water/sky');
ok(N.meshes.every((m) => !m.visible), 'interior hides nature meshes');
game.events.emit('interior', { on: false });
ok(terrainVis.v && waterVis.v && !skyInt.v, 'interior restore');

// determinism
const P2 = planNature({ houses: villagesSystem.houses.map((h) => ({ x: h.pos.x, z: h.pos.z })), circles: villagesSystem.blockers });
ok(P2.scatter.deadTree.length === P.scatter.deadTree.length && P2.keepsakes[0].x === P.keepsakes[0].x, 'plan deterministic');

// a new or loaded game must not keep the world-state mask of the game played before it in the same session
{
  const RM = restoreMask, B = [-560, 600], coast = [560, 560], sum = (c) => { let s = 0; for (let i = c; i < RM.data.length; i += 4) s += RM.data[i]; return s; };
  const dirt = () => { // lit beacon (reload paint + a running wave), blight on a border, coast harvested by the story
    RM.paint(-600, -300, 210, 'G', 1); RM.paint(0, 300, 60, 'B', 1); RM.setRegion(1, 1, 'R'); RM.setRegion(2, 1, 'G');
    RM.wave(0, -760, 380, 420, 8, 'G'); for (let i = 0; i < 60; i++) RM.update(1 / 60);
  };
  const settle = () => { for (let i = 0; i < 700; i++) RM.update(1 / 60); };
  dirt();
  ok(sum(1) > 0 && sum(2) > 0 && RM.busy('G') && RM.sample(...coast, 'R') === 1, 'the last game left its marks');
  N.onNewGame({ mode: 'open' }, game); settle();
  ok(sum(1) === 0 && sum(2) === 0 && !RM.busy() && RM.sample(...coast, 'R') === 0, 'a new game starts with an unlit, unblighted island');
  ok(RM.sample(...B, 'R') === 1, '빈울 stays harvested');
  dirt(); N.onLoad({ mode: 'open' }, game); settle();
  ok(sum(1) === 0 && sum(2) === 0 && RM.sample(...coast, 'R') === 0 && RM.sample(...B, 'R') === 1, 'loading an open save starts from a clean mask');
  dirt(); N.onLoad({ mode: 'story' }, game); settle();
  ok(sum(1) === 0 && sum(2) === 0 && RM.sample(...coast, 'R') === 1, 'loading a story save keeps its harvested regions');
  RM.resetRun();
  // it must run before the systems that paint the loaded state again
  const src = (await import('node:fs')).readFileSync(new URL('../src/systems/index.js', import.meta.url), 'utf8'), pos = (n) => src.indexOf(`addSystem(${n}System)`);
  ok(pos('nature') > 0 && ['bosses', 'regression', 'bells'].every((n) => pos(n) > pos('nature')), 'nature resets the mask before bosses, regression and bells paint');
}

console.log(fails ? `FAILED ${fails}` : 'nature check OK');
process.exit(fails ? 1 : 0);
