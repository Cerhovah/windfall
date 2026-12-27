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

// what is drawn faces outward: no closed piece of a prop or landmark is inside out, and a mushroom shows its dark cap from above and its gills from below
{
  const { propLibrary, capProfile } = await import('../src/world/vegetation.js');
  const { CAP_TOP } = await import('../src/player/camera.js');
  /** Pieces of a triangle soup, joined where corners meet: [{ vol: signed volume (negative = inside out), tris, open: edges without a partner }]. */
  const pieces = (geo) => {
    const p = geo.attributes.position, ids = new Map(), par = [], vs = [], find = (a) => { while (par[a] !== a) a = par[a] = par[par[a]]; return a; };
    for (let i = 0; i < p.count; i++) {
      const k = `${Math.round(p.getX(i) * 500)},${Math.round(p.getY(i) * 500)},${Math.round(p.getZ(i) * 500)}`;
      if (!ids.has(k)) { ids.set(k, par.length); par.push(par.length); }
      vs.push(ids.get(k));
    }
    for (let i = 0; i < vs.length; i += 3) { par[find(vs[i])] = find(vs[i + 1]); par[find(vs[i + 1])] = find(vs[i + 2]); }
    const out = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    for (let i = 0; i < vs.length; i += 3) {
      const r = find(vs[i]); let o = out.get(r);
      if (!o) out.set(r, o = { vol: 0, tris: 0, at: new THREE.Vector3().fromBufferAttribute(p, i), edges: new Map() });
      a.fromBufferAttribute(p, i).sub(o.at); b.fromBufferAttribute(p, i + 1).sub(o.at); c.fromBufferAttribute(p, i + 2).sub(o.at);
      o.vol += a.dot(b.cross(c)) / 6; o.tris++;
      for (let k = 0; k < 3; k++) { const u = vs[i + k], v = vs[i + (k + 1) % 3]; if (u !== v) { const e = u < v ? u + '_' + v : v + '_' + u; o.edges.set(e, (o.edges.get(e) || 0) + (u < v ? 1 : -1)); } }
    }
    return [...out.values()].map((o) => ({ vol: o.vol, tris: o.tris, open: [...o.edges.values()].filter((n) => n).length }));
  };
  const lib = propLibrary(), king = N.landmarkMeshes.find((m) => m.key === 'king');
  const all = Object.entries(lib).flatMap(([k, v]) => [[k, v.near], [k + ' (far)', v.far]]).concat(N.landmarkMeshes.map((m) => [m.key, m.mesh.geometry])).filter((e) => e[1]);
  let n = 0;
  for (const [name, geo] of all) {
    const P = pieces(geo), bad = P.filter((o) => o.vol < -1e-3); n += P.length;
    ok(!bad.length, `${name}: ${bad.length} of ${P.length} pieces are inside out (${bad.slice(0, 3).map((o) => o.tris + ' triangles, ' + o.vol.toFixed(1) + ' m3')})`);
  }
  console.log(`  ${n} pieces of ${all.length} props and landmarks face outward`);

  const ray = new THREE.Raycaster(), up = new THREE.Vector3(0, 1, 0), down = new THREE.Vector3(0, -1, 0), nrm = new THREE.Vector3(), mold = lib.giantMold;
  const K = LM.KING;
  for (const M of [
    { name: 'giant mushroom', geo: mold.near, x: 0, z: 0, R: mold.capR, top: mold.capTop, under: mold.capUnder, stem: 0.24 },
    { name: 'king mushroom', geo: king.mesh.geometry, x: K.x, z: K.z, R: K.capR, top: K.capTop, under: K.capTop - 9, stem: 0.42 },
  ]) {
    const mesh = new THREE.Mesh(M.geo, new THREE.MeshBasicMaterial()), col = M.geo.attributes.color, glow = M.geo.attributes.aGlow; // FrontSide, as in the game
    const cap = new THREE.LatheGeometry(capProfile(M.R, M.top, M.under), 36).toNonIndexed();
    ok(pieces(cap).length === 1 && pieces(cap)[0].vol > 0 && pieces(cap)[0].open <= 72, `${M.name}: the cap is one closed piece facing outward`);
    const look = (r, a, from, dir) => { // first face seen, exactly as the graphics card would (faces turned away do not count)
      ray.set(new THREE.Vector3(M.x + Math.cos(a) * r * M.R, from, M.z + Math.sin(a) * r * M.R), dir);
      const h = ray.intersectObject(mesh)[0]; if (!h) return null;
      return { y: h.point.y, glow: Math.max(glow.getX(h.face.a), glow.getX(h.face.b), glow.getX(h.face.c)), green: col.getY(h.face.a) > col.getX(h.face.a) * 1.2, ny: nrm.fromBufferAttribute(M.geo.attributes.normal, h.face.a).y };
    };
    const at = (r) => { let i = 1; while (i < CAP_TOP.length - 1 && r > CAP_TOP[i][0]) i++; const [r0, h0] = CAP_TOP[i - 1], [r1, h1] = CAP_TOP[i]; return M.under + (M.top - M.under) * (h0 + (h1 - h0) * (r - r0) / (r1 - r0)); };
    let above = 0, below = 0, seen = 0, off = 0;
    for (let i = 0; i < 24; i++) for (const r of [0.02, 0.2, 0.4, 0.6, 0.8, 0.93]) {
      const a = i * 0.2618 + 0.05, t = look(r, a, M.top + 20, down); seen++;
      if (t && t.y > M.under + 1e-6 && t.glow === 0 && !t.green && t.ny > 0) above++;
      if (t) off = Math.max(off, (t.y < at(r) - 1e-6 ? at(r) - t.y : 0) / (M.top - M.under)); // wart bumps may stand out; the facets of a round cap lie a little inside
    }
    ok(above === seen, `${M.name}: from above the dark cap is seen, not the gills (${above} of ${seen} places)`);
    ok(off < 0.15, `${M.name}: the camera's outline of the cap is the drawn one (${(off * 100).toFixed(1)} % of its height off)`);
    seen = 0;
    for (let i = 0; i < 24; i++) for (const r of [M.stem, 0.5, 0.7, 0.85, 0.93]) { const t = look(r, i * 0.2618 + 0.05, M.under - 2, up); seen++; if (t && t.y < M.under + (M.top - M.under) * 0.2 && t.glow > 0.5 && t.green && t.ny < 0) below++; }
    ok(below === seen, `${M.name}: from below the glowing gills are seen, right up to the stem (${below} of ${seen} places)`);
  }
  // the camera knows the outline by a copy of its numbers
  const top = capProfile(1, 1, 0).filter((v) => v.y >= 0.25 - 1e-9).map((v) => [v.x < 0.01 ? 0 : v.x, v.y]).sort((a, b) => a[0] - b[0]);
  ok(top.length === CAP_TOP.length && top.every(([r, h], i) => Math.abs(r - CAP_TOP[i][0]) < 1e-9 && Math.abs(h - CAP_TOP[i][1]) < 1e-9), 'camera.js CAP_TOP equals capProfile: ' + JSON.stringify(top));
  // standing in the middle of an ordinary one (up to 2.3 times its model size): not shin-deep in the cap, and the step up to it can be walked
  {
    const mesh = new THREE.Mesh(mold.near, new THREE.MeshBasicMaterial()), list = P.scatter.giantMold; let deep = 0, high = 0, step = 0, n = 0;
    for (const it of list) for (const a of [0.4, 2.5]) {
      let last = null;
      for (let r = 0.01; r <= 0.5; r += 0.05) {
        const lx = Math.cos(a) * r * mold.capR, lz = Math.sin(a) * r * mold.capR, on = physics.groundAt(it.x + lx * it.s, it.z + lz * it.s, it.y + 13 * it.s), g = on.y;
        if (on.platform?.x !== it.x || on.platform.z !== it.z) { last = null; continue; } // under the cap of a neighbour
        n++;
        ray.set(new THREE.Vector3(lx, 20, lz), down); const s = it.y + (ray.intersectObject(mesh)[0]?.point.y ?? 0) * it.s;
        deep = Math.max(deep, s - g); high = Math.max(high, g - s); if (last !== null) step = Math.max(step, Math.abs(g - last)); last = g;
      }
    }
    ok(n > list.length * 15 && deep < 0.25 && high < 0.25 && step < 0.5, `on the ${list.length} giant mushrooms the feet are at most ${deep.toFixed(2)} m inside and ${high.toFixed(2)} m above the middle of the cap, steps up to ${step.toFixed(2)} m`);
  }
  // standing on the king: the feet are at the surface that is drawn, and no step is too high to walk up
  let deep = 0, high = 0, step = 0, last = null;
  const kingMesh = new THREE.Mesh(king.mesh.geometry, new THREE.MeshBasicMaterial());
  for (let r = 0; r < 0.7; r += 0.01) {
    const x = K.x + r * K.capR, g = physics.groundAt(x, K.z, 200).y; ray.set(new THREE.Vector3(x, 200, K.z + 0.01), down);
    const s = ray.intersectObject(kingMesh)[0]?.point.y ?? 0;
    deep = Math.max(deep, s - g); if (r < 0.57) high = Math.max(high, g - s);
    if (last !== null) step = Math.max(step, Math.abs(g - last)); last = g;
  }
  ok(deep < 0.4 && high < 0.4 && step <= 0.45, `on the king's cap the feet are at most ${deep.toFixed(2)} m inside and ${high.toFixed(2)} m above what is drawn, steps up to ${step.toFixed(2)} m`);
}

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
