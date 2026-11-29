// Headless dry-run of the villages system (A8): builds every mesh with a stubbed canvas, runs updates at
// night with different 신뢰 levels and checks window counts, draw calls, rest-site clearance, arena
// clearance and API sanity. Run: node tools/villages.build.mjs
import * as THREE from 'three';

// --- minimal DOM stubs (Canvas2D calls become no-ops)
const ctx = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

const { bake, height } = await import('../src/world/heightfield.js');
const { restoreMask } = await import('../src/world/restore.js');
const { physics } = await import('../src/world/physicsWorld.js');
const { EventBus } = await import('../src/core/events.js');
const { REST_SITES, ARENAS } = await import('../src/data/landmarks.js');
bake();
restoreMask.build();
const { villagesSystem: V } = await import('../src/systems/villages.js');

const flags = {};
const banners = [];
const state = { trust: { yeommak: 0, soeul: 0, iki: 0 }, ledger: { clock: 0 } };
const game = {
  scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), renderer: { domElement: { height: 900 } },
  physics, restore: restoreMask, events: new EventBus(), mode: 'play', time: 0, cutsceneDepth: 0, state,
  sky: { hours: 22, colors: { hemi: 0.2 } },
  player: { pos: new THREE.Vector3(-300, 136, 330) },
  ui: { showBanner: (t, s) => banners.push(t + ' / ' + s) }, audio: { sfx() {} },
  flag: (k) => flags[k], setFlag: (k, v = true) => { flags[k] = v; },
};
let fail = 0;
const ok = (c, m) => { if (!c) { fail++; console.log('  FAIL', m); } };

const t0 = performance.now();
const before = physics.static.size;
V.init(game);
console.log('init ms', (performance.now() - t0) | 0);

let verts = 0, draws = 0;
game.scene.traverse((o) => { if (o.isMesh || o.isPoints) { draws++; verts += o.geometry.attributes.position.count; console.log(`  ${o.name.padEnd(22)} ${o.isInstancedMesh ? 'inst×' + o.count : ''} verts ${o.geometry.attributes.position.count}`); } });
console.log('draw calls (all villages incl. animated):', draws, 'total verts', verts);
ok(draws <= 30, 'too many draw calls');
ok(physics.static.size > before, 'no colliders registered');

// --- contract
ok(V.houses.length === 9 + 10 + 10 + 8 + 14, 'house count ' + V.houses.length);
for (const k of ['yeommak', 'soeul', 'iki', 'bingmak', 'binul']) ok(V.villages[k] && V.villages[k].houses.length, 'village ' + k);
ok(V.villages.mulbi === V.villages.yeommak && !Object.keys(V.villages).includes('mulbi'), 'old key alias');
ok(V.housesIn('sallang').length === 14, 'housesIn(old key)');
for (const h of V.houses) {
  ok(h.door && h.mailbox && h.roof, 'house metadata ' + h.id);
  ok(Array.isArray(V.clueTags(h.id)), 'clue for ' + h.id);
  if (h.village === 'binul') ok(h.noResident, 'binul house must be empty ' + h.id);
}
const d = V.describe('yeommak-01');
ok(d && d.roof.includes('초가'), 'native describe');
console.log('describe yeommak-01:', d);
console.log('describe binul-01:', V.describe('binul-01'));
for (const k of ['subwayCar', 'vendingMachine', 'platformSigns', 'sortingField', 'saltFlat', 'soeulPlaza', 'endfireHut', 'smithy']) ok(V.landmarks[k], 'landmark hook ' + k);
for (const k of ['okbun', 'soemal', 'iryeong', 'seolah', 'jaehee']) ok(V.npcSpots[k] && Number.isFinite(V.npcSpots[k].y), 'npc spot ' + k);
console.log('subway handle', V.landmarks.subwayCar.handle);

// --- 신뢰 → lit windows at night (GDD 15.3: 1 + trust × 1.5)
for (const t of [0, 1, 2, 3, 4, 5]) {
  state.trust.yeommak = t;
  V._updateLights(game);
  const lit = V.housesIn('yeommak').filter((h) => h.lit).length;
  ok(lit === Math.min(9, Math.round(1 + t * 1.5)), `yeommak trust ${t} lit ${lit}`);
  console.log(`  yeommak trust ${t}: lit ${lit}/9`);
}
game.sky.hours = 12; V._updateLights(game);
ok(V.housesIn('yeommak').filter((h) => h.lit).length === 0, 'no trust windows by day');

// --- clearance: no collider over a rest site, nothing solid inside the boss arenas
const cols = [];
for (const list of physics.static.values()) for (const c of list) if (!cols.includes(c)) cols.push(c);
const near = (c, x, z, r) => {
  if (c.type === 'cyl') return Math.hypot(c.x - x, c.z - z) < c.r + r;
  const dx = x - c.x, dz = z - c.z, lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos;
  const ex = Math.max(Math.abs(lx) - c.hx, 0), ez = Math.max(Math.abs(lz) - c.hz, 0);
  return Math.hypot(ex, ez) < r;
};
for (const s of REST_SITES) {
  const gy = height(s.x, s.z);
  const hit = cols.filter((c) => ((c.type === 'cyl' ? c.y0 : c.y - c.hy) < gy + 3) && near(c, s.x, s.z, 3.0));
  ok(!hit.length, `rest site ${s.n} ${s.name} blocked by ${hit.length} collider(s)`);
}
for (const [k, a] of Object.entries(ARENAS)) {
  if (k === 'ironMesa' || k === 'drowned') continue; // nature / 2nd build
  const hit = cols.filter((c) => near(c, a.x, a.z, a.r - 1));
  ok(!hit.length, `arena ${a.name} has ${hit.length} collider(s)`);
}

// --- per-frame
for (let i = 0; i < 120; i++) { game.time += 1 / 60; V.update(1 / 60, game); }
game.events.emit('interior', { on: true });
ok(game.scene.children.filter((o) => o.name.startsWith('villages.') && o.visible).length === 0, 'interior hides villages');
game.events.emit('interior', { on: false });
console.log(fail ? `FAILED ${fail}` : 'villages build OK');
process.exit(fail ? 1 : 0);
