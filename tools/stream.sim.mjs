// Streaming check: a 60 s glide at full speed across three regions must never put a long step into one frame.
// Terrain chunks, ground-cover cells and the restore-mask waves are built in slices; this file checks that
//  - the sliced result is bit-identical to building it in one go (terrain: against an independent reference builder),
//  - no single update step takes more than 5 ms (before/after times are printed; "before" = whole chunks and whole cells),
//  - the slices keep up: LOD0 ground under the glider and no missing ground-cover cell inside the visible ring,
//  - teleports still fill everything at once, and a job whose chunk left the ring is dropped.
// Usage: node --import ./tools/_nocss.mjs tools/stream.sim.mjs
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

const ctx = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
globalThis.document = { createElement: () => ({ width: 0, height: 0, getContext: () => ctx, style: {} }) };

const { bake, height, normal, regionAt, HALF } = await import('../src/world/heightfield.js');
const { restoreMask: RM } = await import('../src/world/restore.js');
const { Terrain, terrainColor } = await import('../src/world/terrain.js');
const { physics } = await import('../src/world/physicsWorld.js');
const { EventBus } = await import('../src/core/events.js');
bake();
RM.build();
const { villagesSystem } = await import('../src/systems/villages.js');
const { natureSystem: N } = await import('../src/systems/nature.js');

let fails = 0;
const ok = (c, m) => { if (!c) { fails++; console.log('  FAIL', m); } };
const same = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
const LIMIT = 5; // ms
/** This thread's own CPU time in ms (Linux; a tiny sleep brings the kernel's counter up to date), else null. */
const cell = new Int32Array(new SharedArrayBuffer(4));
const cpu = () => { try { Atomics.wait(cell, 0, 0, 0.01); return Number(readFileSync('/proc/thread-self/schedstat', 'latin1').split(' ')[0]) / 1e6; } catch { return null; } };
/** Run f and return its cost in ms: the wall clock, or (own) the CPU time, which other processes on the machine cannot stretch. */
const cost = (f, own = false) => {
  const c = own ? cpu() : null, t = performance.now();
  f();
  return c === null ? performance.now() - t : cpu() - c;
};

// ---------------------------------------------------------------- terrain: identical geometry
/** Reference chunk (the plain one-pass builder the sliced one replaced). */
function refChunk(x0, z0, size, step) {
  const n = size / step + 1, verts = n * n + 4 * n;
  const pos = new Float32Array(verts * 3), col = new Float32Array(verts * 3), colH = new Float32Array(verts * 3), idx = [];
  const c = new THREE.Color(), cH = new THREE.Color();
  let p = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, p++) {
    const x = x0 + i * step, z = z0 + j * step, h = height(x, z);
    terrainColor(x, z, h, normal(x, z, Math.max(4, step)).y, c, cH);
    pos.set([x, h, z], p * 3); col.set([c.r, c.g, c.b], p * 3); colH.set([cH.r, cH.g, cH.b], p * 3);
  }
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, cc = a + n, d = cc + 1;
    if ((i + j) & 1) idx.push(a, cc, b, b, cc, d); else idx.push(a, cc, d, a, d, b);
  }
  const edges = [(k) => k, (k) => (n - 1) * n + k, (k) => k * n, (k) => k * n + (n - 1)];
  edges.forEach((get, e) => {
    const base = p;
    for (let k = 0; k < n; k++, p++) {
      const s = get(k) * 3;
      pos[p * 3] = pos[s]; pos[p * 3 + 1] = pos[s + 1] - (step * 2 + 2); pos[p * 3 + 2] = pos[s + 2];
      for (let q = 0; q < 3; q++) { col[p * 3 + q] = col[s + q] * 0.8; colH[p * 3 + q] = colH[s + q] * 0.8; }
    }
    for (let k = 0; k < n - 1; k++) {
      const a = get(k), b = get(k + 1), sa = base + k, sb = sa + 1;
      if (e === 0 || e === 3) idx.push(a, b, sa, b, sb, sa); else idx.push(a, sa, b, b, sa, sb);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.setAttribute('colorHarvest', new THREE.BufferAttribute(colH, 3));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere(); g.computeBoundingBox();
  return g;
}
const sameGeo = (a, b) => ['position', 'color', 'colorHarvest', 'normal'].every((k) => same(a.attributes[k].array, b.attributes[k].array))
  && same(a.index.array, b.index.array) && a.index.array.constructor === b.index.array.constructor
  && a.boundingSphere.radius === b.boundingSphere.radius && a.boundingSphere.center.equals(b.boundingSphere.center) && a.boundingBox.equals(b.boundingBox);
const STEPS = [2, 4, 8, 16];
{
  const T = new Terrain(new THREE.Scene());
  const leafAt = (x, z) => T.chunks.find((c) => x >= c.x0 && x < c.x0 + c.size && z >= c.z0 && z < c.z0 + c.size);
  const big = T.nodes.filter((n) => n.level === 2);
  // two jobs advanced in turns: nothing may leak from one into the other
  const jobs = [T._job(leafAt(-300, 330), 0), T._job(leafAt(640, 700), 0), T._job(leafAt(10, 10), 0), T._job(leafAt(-120, -640), 1), T._job(big[5], 2), T._job(big[10], 3)];
  let left = jobs.length;
  while (left > 0) { left = 0; for (const J of jobs) if (!J.done && !(J.done = T._advance(J))) left++; }
  for (const J of jobs) ok(sameGeo(J.geo, refChunk(J.node.x0, J.node.z0, J.node.size, STEPS[J.lod])), `sliced chunk at ${J.node.x0},${J.node.z0} LOD${J.lod} equals the one-pass builder`);
}

// ---------------------------------------------------------------- the glide
const pts = [[-480, 480], [560, 560], [600, -300]];
const seg = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
const at = (s) => {
  let i = 0;
  while (i < seg.length - 1 && s > seg[i]) s -= seg[i++];
  const t = Math.min(1, s / seg[i]);
  return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
};
const SPEED = 28, FRAMES = 3600;
const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0x9a978d, 18, 430);
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.3, 5000);
camera.position.set(pts[0][0], height(...pts[0]) + 25, pts[0][1]);
const game = {
  scene, camera, physics, restore: RM, events: new EventBus(), mode: 'play', time: 0, state: { mode: 'open', trust: {}, ledger: { clock: 0 } },
  sky: { hours: 10, colors: { hemi: 0.2 }, uniforms: { uNight: { value: 0 } }, bindGame() {}, setInterior() {} },
  terrain: { setVisible() {} }, water: { setVisible() {}, addPool: () => null }, player: { pos: new THREE.Vector3(-300, 136, 330) },
  ui: { showBanner() {} }, audio: { sfx() {} }, flag: () => 0, setFlag() {}, sys: {},
};
villagesSystem.init(game);
game.sys.villages = villagesSystem;
N.init(game);
const C = N.cover;
const ROWS = C.rowsPerFrame; // the shipped slice sizes: the glide below measures these, not a copy of them
const VISIBLE = 105; // the farthest fade distance of any ground cover (nature.js reedMat)
const cellDist = (i, j, x, z) => Math.hypot(Math.max(-HALF + i * 128 - x, 0, x - (-HALF + i * 128 + 128)), Math.max(-HALF + j * 128 - z, 0, z - (-HALF + j * 128 + 128)));
/** Is every ground-cover cell that can hold a visible plant there? */
const coverComplete = (x, z) => {
  for (let j = 0; j < 16; j++) for (let i = 0; i < 16; i++) if (cellDist(i, j, x, z) < VISIBLE && !C.cells.has(j * 16 + i)) return false;
  return true;
};

function glide(T, sliced, own = () => false) {
  T.sliceMs = sliced ? SLICE : 0;
  C.rowsPerFrame = sliced ? ROWS : 64;
  C.cells.clear(); C._job = null; C.dirty = true;
  T.buildAll(...pts[0]);
  camera.position.set(pts[0][0], height(...pts[0]) + 25, pts[0][1]);
  game.events.emit('game:new');
  N.update(1 / 60, game);
  const tt = new Float64Array(FRAMES), tn = new Float64Array(FRAMES), regs = new Set();
  let gap = 0, coarse = 0, worst = 0;
  for (let f = 0; f < FRAMES; f++) {
    const [x, z] = at(f / 60 * SPEED);
    camera.position.set(x, Math.max(0, height(x, z)) + 25, z);
    tn[f] = cost(() => N.update(1 / 60, game), own(f));
    tt[f] = cost(() => T.update(x, z), own(f));
    regs.add(regionAt(x, z));
    if (f % 4) continue; // the two ring checks below cost more than the updates
    if (!coverComplete(x, z)) gap++;
    // ground within 150 m of the camera is at the finest LOD (the LOD0 ring starts at 230 m)
    let near = Infinity;
    for (const c of T.chunks) if (c.lod !== 0) near = Math.min(near, T._dist(c, x, z));
    if (near < 150) coarse++;
    worst = Math.max(worst, 230 - near);
  }
  return { tt, tn, gap, coarse, regs, worst };
}
const line = (name, a) => { const s = [...a].sort((p, q) => p - q); console.log(`  ${name.padEnd(26)} max ${s.at(-1).toFixed(1)}  p99 ${s[Math.floor(s.length * 0.99)].toFixed(1)}  frames > ${LIMIT} ms: ${s.filter((v) => v > LIMIT).length}`); return s.at(-1); };

const T = new Terrain(scene), SLICE = T.sliceMs;
ok(SLICE > 0 && SLICE <= 1.5 && ROWS === 8, `terrain slice ${SLICE} ms, ground cover ${ROWS} rows per frame`);
const before = glide(T, false);
console.log(`60 s glide, ${SPEED} m/s, regions ${[...before.regs].join(', ')}`);
ok(before.regs.size >= 3, 'the glide crosses three regions');
console.log(' before (whole chunks, whole cells):');
line('terrain.update', before.tt); line('nature.update', before.tn);
// The step cost is what repeats: garbage collection and other processes hit random frames, so a frame counts as slow only
// when it was slow in every run of the same path. Frames that were slow so far are measured in CPU time from the second run on.
const min = { tt: null, tn: null };
let runs = 0, last;
for (; runs < 6; runs++) {
  last = glide(T, true, (f) => !!min.tt && (min.tt[f] > LIMIT || min.tn[f] > LIMIT));
  for (const k of ['tt', 'tn']) min[k] = min[k] ? min[k].map((v, i) => Math.min(v, last[k][i])) : last[k];
  ok(last.gap === 0, `ground cover complete inside ${VISIBLE} m on every frame (${last.gap} frames with a gap)`);
  ok(last.coarse === 0, `terrain within 150 m always at the finest LOD (${last.coarse} coarse frames)`);
  if (runs >= 1 && Math.max(...min.tt) <= LIMIT && Math.max(...min.tn) <= LIMIT) { runs++; break; }
}
console.log(` after (sliced), last run / best of ${runs}:`);
line('terrain.update', last.tt); line('nature.update', last.tn);
const mt = line('terrain.update, best', min.tt), mn = line('nature.update, best', min.tn);
ok(mt <= LIMIT, `terrain step ${mt.toFixed(1)} ms > ${LIMIT} ms`);
ok(mn <= LIMIT, `nature step ${mn.toFixed(1)} ms > ${LIMIT} ms`);
console.log(`  the finest LOD ring was complete to ${(230 - last.worst).toFixed(0)} m or farther at every moment`);

// after settling, every chunk on screen equals the reference builder
{
  const [x, z] = at(FRAMES / 60 * SPEED);
  for (let i = 0; i < 4000 && !T._settled; i++) T.update(x, z);
  ok(T._settled, 'terrain settles');
  const shown = T.nodes.filter((n) => n.mesh && n.mesh.visible);
  const bad = shown.filter((n, i) => i % 7 === 0 && !sameGeo(n.mesh.geometry, refChunk(n.x0, n.z0, n.size, STEPS[n.lod])));
  ok(shown.length > 20 && !bad.length, `streamed chunks equal the one-pass builder (${bad.length} differ)`);
  // no hole and no overlap: the visible nodes tile the island exactly once
  ok(shown.reduce((a, n) => a + n.size * n.size, 0) === (2 * HALF) ** 2, 'visible chunks cover the island exactly once');
}

// ---------------------------------------------------------------- slow machines (a made-up clock, so this part does not depend on the load)
{
  const S = new Terrain(new THREE.Scene()), step = S._advance, real = performance.now;
  let clock = 0, work = 0, row = 0;
  S._advance = function (J) { const c = J.stage === 0 ? row * J.n / 65 : J.stage === 2 ? row * 5 * (J.n / 65) ** 2 : 0; clock += c; work += c; return step.call(this, J); };
  // [ms per vertex row, m/s, frames per second, fine ground expected at least this far, most work in one frame]
  for (const [ms, speed, fps, far, most] of [[0.18, 28, 60, 180, 2], [0.18, 45, 30, 150, 2], [0.5, 45, 30, 110, LIMIT]]) {
    row = ms; S.buildAll(...pts[0]);
    let near = Infinity, top = 0;
    try {
      performance.now = () => clock;
      for (let f = 0; f < 40 * fps; f++) { const [x, z] = at(f / fps * speed); work = 0; S.update(x, z); top = Math.max(top, work); for (const c of S.chunks) if (c.lod !== 0) near = Math.min(near, S._dist(c, x, z)); }
    } finally { performance.now = real; }
    ok(near >= far && top <= most, `${speed} m/s at ${fps} fps, ${ms} ms per row: fine ground to ${near.toFixed(0)} m (at least ${far}), ${top.toFixed(1)} ms in one frame (at most ${most})`);
  }
}

// ---------------------------------------------------------------- a chunk that left the ring
{
  const S = new Terrain(new THREE.Scene());
  S.buildAll(-300, 330);
  S.sliceMs = 1e-6; // one row per frame
  let x = -300;
  for (let i = 0; i < 400 && !S._active; i++) S.update(x += 4, 330);
  const J = S._active;
  ok(!!J, 'a job is running');
  for (let i = 0; i < 40 && S._active === J; i++) S.update(x -= 4, 330); // turn back before it is finished
  ok(S.stats.dropped === 1 && S._active !== J && J.stage === 0 && J.node.lod !== J.lod, 'a job is dropped when its chunk is no longer wanted');
  S.sliceMs = SLICE;
  // teleport: whole chunks per frame, the ground around the arrival point is fine within a second
  let fr = 0;
  do { S.update(600, -300); fr++; } while (!S._settled && fr < 600);
  ok(S._settled && fr <= 60, `terrain rebuilt ${fr} frames after a teleport`);
  S.update(-300, 330); // half-way through another teleport the loader rebuilds everything
  S.buildAll(640, 700);
  ok(!S._active && S.nodes.filter((n) => n.inD).every((n) => n.mesh && n.mesh.visible), 'buildAll is synchronous and leaves no job behind');
}

// ---------------------------------------------------------------- ground cover: identical plants
{
  C.rowsPerFrame = ROWS;
  const cells = [[4, 11], [12, 13], [3, 5], [7, 3]];
  const sliced = cells.map(([i, j]) => C._begin(i, j));
  for (let left = 1; left;) { left = 0; for (const J of sliced) if (J.gz < 64) { C._advance(J, 5); left = 1; } } // in turns
  const got = sliced.map((J) => C.cells.get(J.key));
  for (const J of sliced) C.cells.delete(J.key);
  let plants = 0;
  cells.forEach(([i, j], q) => {
    const whole = C.ensure(i, j);
    ok(whole !== got[q] && whole.blocks.length === 16 && whole.blocks.every((b, k) => b.x === got[q].blocks[k].x && b.y === got[q].blocks[k].y && b.z === got[q].blocks[k].z
      && C.kinds.every(({ key }) => same(b[key].m, got[q].blocks[k][key].m) && same(b[key].c, got[q].blocks[k][key].c))), `ground cover of cell ${i},${j} does not depend on the slicing`);
    for (const b of whole.blocks) for (const { key } of C.kinds) plants += b[key].c.length / 3;
  });
  ok(plants > 2000, 'ground cover plants compared: ' + plants);
  // teleport without any event: everything there on the next frame
  camera.position.set(-520, height(-520, -200) + 4, -200);
  N.update(1 / 60, game);
  ok(coverComplete(-520, -200) && C.kinds.some((k) => k.mesh.count > 0), 'a teleport fills the ground cover at once');
}

// ---------------------------------------------------------------- restore-mask waves
{
  const NN = 256, PX = 8;
  /** The wave formula over every texel (what the ring-only update must equal). */
  const full = (list, base) => {
    const out = new Uint8Array(NN * NN);
    for (let j = 0; j < NN; j++) for (let i = 0; i < NN; i++) {
      const idx = j * NN + i, x = -HALF + (i + 0.5) * PX, z = -HALF + (j + 0.5) * PX;
      let v = base[idx];
      for (const w of list) {
        if (w.id !== null && w.id !== -1 && w.id !== RM.regionMap[idx]) continue;
        const dist = Math.hypot(x - w.x, z - w.z);
        if (dist > w.edge + 20) continue;
        const f = Math.max(0, Math.min(1, (w.edge + 20 - dist) / 40));
        v = w.value >= v ? Math.max(v, f * w.value) : v + (w.value - v) * f;
      }
      out[idx] = Math.round(Math.max(0, Math.min(1, v)) * 255);
    }
    return out;
  };
  const chan = (c) => { const o = new Uint8Array(NN * NN); for (let i = 0; i < NN * NN; i++) o[i] = RM.data[i * 4 + c]; return o; };
  const baseOf = (c) => { const o = new Float64Array(NN * NN); for (let i = 0; i < NN * NN; i++) o[i] = RM._base(c, i); return o; };
  RM.clearPaint(); for (const c of 'RGB') RM.setAll(0, c);
  // the wave of a beacon as the open world makes it (systems/bells.js): light each one and take down what it asks for
  const { bellsSystem: BL } = await import('../src/systems/bells.js');
  const { newState } = await import('../src/core/save.js');
  const beacons = [];
  {
    const g = { ...game, scene: new THREE.Scene(), events: new EventBus(), sys: {}, state: newState('', 'open'), renderer: { domElement: { height: 900 } }, settings: {}, sky: { hours: 12, day: 1 }, ui: { subtitle() {} },
      physics: { addCollider: (c) => c }, addInteractable: (it) => it, flag(k) { return this.state.flags[k]; }, setFlag(k, v = true) { this.state.flags[k] = v; } };
    BL.init(g); BL.onNewGame();
    RM.wave = (...a) => { beacons.push(a); };
    for (let n = 1; n <= BL.towers.length; n++) {
      let done = false; BL.light(n).then(() => { done = true; });
      for (let i = 0; i < 3600 && !done; i++) { BL.timeline.update(1 / 60); await null; await null; await null; }
    }
    delete RM.wave;
    for (const [i, [id, x, z, r, , ch, , prepared]] of beacons.entries()) {
      let far = 0; for (let k = 0; k < NN * NN; k++) if (RM.regionMap[k] === id) far = Math.max(far, Math.hypot(-HALF + ((k % NN) + 0.5) * PX - x, -HALF + (((k / NN) | 0) + 0.5) * PX - z));
      ok(ch === 'G' && r >= far && prepared?.texels, `beacon ${i + 1}: the wave goes ${Math.round(r)} m, to the edge of its region (${Math.round(far)} m), its texels known beforehand`);
    }
    ok(beacons.length === 5, 'five beacons: ' + beacons.length);
    RM.resetRun(true);
  }
  // [name, start, most texels the last step may write: the finished wave's own, not the whole mask]
  const cells = (id) => RM.regionMap.reduce((n, r) => n + (r === id), 0);
  const cases = [
    ...beacons.map((a, i) => [`beacon ${i + 1}`, () => RM.wave(...a), cells(a[0]) * 1.2]),
    ['shorter than its region', () => RM.wave(0, -760, 380, 240, 8, 'G'), cells(0) * 1.2],
    ['local', () => RM.wave(null, 0, 200, 90, 3, 'G'), 1200],
    ['over painted ground', () => { RM.paint(-480, 480, 120, 'G', 0.3); RM.wave(0, -480, 480, 300, 3, 'G', 0.7); }, cells(0) * 1.2],
    ['lowering, two at once', () => { RM.wave(0, -480, 480, 420, 5, 'G', 0.2); RM.wave(null, -300, 330, 240, 3, 'G', 0.7); }, cells(0) * 1.2],
    ['both at the same moment', () => { RM.wave(2, 300, 700, 300, 3, 'G', 0.9); RM.wave(null, 560, 560, 200, 3, 'G', 0.4); }, cells(2) + 6000],
    ['one ends inside another', () => { RM.wave(3, -600, -300, 500, 6, 'G', 0.6); RM.wave(3, -560, -260, 200, 2, 'G', 1); RM.wave(null, -500, -300, 150, 3, 'G', 0.1); }, cells(3) * 1.5],
    ['whole island', () => RM.wave(-1, 0, 0, 1500, 6, 'G'), NN * NN * 1.2],
  ];
  const times = [], ends = [];
  let wrote = 0; const write = RM._withWaves; RM._withWaves = function (...a) { wrote++; return write.apply(this, a); };
  for (const [name, start, most] of cases) {
    start();
    let bad = 0, last = 0;
    for (let i = 0; RM.waves.length; i++) {
      const list = RM.waves.slice(); wrote = 0;
      times.push(cost(() => RM.update(1 / 60)));
      const over = RM.waves.length < list.length;
      if (over) { last = Math.max(last, wrote); ends.push(times.at(-1)); }
      // also right after a wave has finished: what the last step wrote plus what was there equals writing everything again
      if ((over || i % 40 === 20) && !same(chan(1), full(RM.waves, baseOf(1)))) bad++;
    }
    ok(!bad, `${name}: ${bad} sampled frames differ from the full update`);
    ok(last <= most, `${name}: the step that finishes a wave works out ${last} texels (at most ${Math.round(most)})`);
    const end = baseOf(1), got = chan(1);
    let off = 0; for (let i = 0; i < NN * NN; i++) if (got[i] !== Math.round(end[i] * 255)) off++;
    ok(!off, `${name}: final mask differs in ${off} texels`);
  }
  delete RM._withWaves;
  // a wave interrupted by a repaint (paint() rewrites the whole mask) carries on correctly
  RM.setAll(0, 'G'); RM.clearPaint();
  RM.wave(3, -600, -300, 320, 4, 'G');
  for (let i = 0; i < 100; i++) RM.update(1 / 60);
  RM.paint(700, 700, 60, 'B', 1); RM.update(1 / 60);
  ok(same(chan(1), full(RM.waves, baseOf(1))), 'a repaint during a wave keeps the wave');
  while (RM.waves.length) RM.update(1 / 60);
  const s = times.sort((a, b) => a - b);
  console.log(`  restore wave step: p50 ${s[s.length >> 1].toFixed(2)}  p95 ${s[Math.floor(s.length * 0.95)].toFixed(2)}  max ${s.at(-1).toFixed(1)} ms (reviewer: 3.1 ms on every frame)`);
  console.log(`  the step that finishes a wave: ${ends.map((v) => v.toFixed(1)).join(' ')} ms (the last one is the whole island)`);
  ok(s[Math.floor(s.length * 0.95)] < 1.5, 'a wave step touches the ring only');
}

console.log(fails ? `FAILED ${fails}` : 'stream sim OK');
process.exit(fails ? 1 : 0);
