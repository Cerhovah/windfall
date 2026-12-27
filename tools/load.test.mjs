// Loading check: the warm-up behind the title (src/game.js WarmUp) and an early start. Real Game prototype and THREE objects, a renderer that only takes notes.
//   slices        : run to the end, every hidden object drawn once under each fog it is seen in, always in the 16×9 corner
//   between slices: scene, fog, viewport, shadow switch and state are what they were, also when a render or a system throws
//   the title     : a slice comes before the title's own picture in the same frame; none while it measures itself; size follows the pace
//   story debris  : hidden in the scene from the start, so the prologue's fall links no shader
//   shadow shaders: every sort of caster gets its own, in whatever order the slices and the game draw them
//   linking aside : with KHR_parallel_shader_compile everything is asked for first and nothing drawn before it is linked
//   early start   : cover at once, the game stands still, the rest is done, a word only after a second, then the cover lifts
//   context loss  : in the middle of the title and behind the cover (from the beginning), in a running game (all at once)
//   the save      : health is what it was with every charm read, a new game starts full, a save taken in the air wakes on the ground (both modes)
// Run: node --import ./tools/_nocss.mjs tools/load.test.mjs
import './_seed.mjs';
import * as THREE from 'three';

class Target {
  constructor() { this._on = {}; }
  addEventListener(t, f) { (this._on[t] ||= []).push(f); }
  removeEventListener(t, f) { this._on[t] = (this._on[t] || []).filter((x) => x !== f); }
  fire(type, props = {}) { const e = { type, preventDefault() {}, ...props }; for (const f of [...(this._on[type] || [])]) f(e); return e; }
}
class El extends Target {
  constructor(id = '') { super(); this.id = id; this.style = {}; this.children = []; this.textContent = ''; const c = new Set(); this.classList = { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle() {} }; }
}
const win = new Target(), doc = new Target();
globalThis.window = globalThis; globalThis.addEventListener = win.addEventListener.bind(win); globalThis.removeEventListener = win.removeEventListener.bind(win);
let page = {};
Object.assign(doc, { body: new El(), documentElement: new El(), pointerLockElement: null, visibilityState: 'visible', getElementById: (id) => page[id] || null, createElement: () => new El(), exitPointerLock() {} });
globalThis.document = doc; globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
if (!globalThis.location) globalThis.location = { search: '' };
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
let clock = 1000; performance.now = () => clock; // time only moves when a test says so
let frames = []; globalThis.requestAnimationFrame = (f) => frames.push(f);
/** One browser frame of `ms`: what was asked for before it runs, then the promises behind it. */
const frame = async (ms = 16) => { clock += ms; const q = frames; frames = []; for (const f of q) f(clock); for (let i = 0; i < 6; i++) await null; };

let checks = 0, fails = 0, errors = [];
const ok = (c, msg) => { checks++; if (!c) { fails++; console.log('  FAIL', msg); } };
const section = (s) => console.log('\n== ' + s);
console.error = (...a) => errors.push(a.map(String).join(' '));

const { Game, WarmUp } = await import('../src/game.js');
const { Input } = await import('../src/core/input.js');

/** The shadow pass of three as far as shaders go: one material for all, which looks for its shader only when the kind of mesh changes. */
const shadows = (root, m) => root.traverseVisible((o) => {
  if (!o.isMesh || !o.castShadow) return;
  const kind = o.isInstancedMesh ? (o.instanceColor ? 'colours' : 'instanced') : 'single';
  if (kind !== m.kind) { m.kind = kind; m.have.add([kind, o.material.map ? 'uv' : '', o.material.side].join()); }
});

// ---------------------------------------------------------------- a small world with something of everything
let made = 0;
function world({ aside = false, systems = [] } = {}) {
  const g = Object.create(Game.prototype), scene = new THREE.Scene(), canvas = new El('canvas'), log = [], drawn = [], errs0 = errors.length;
  const mesh = (name, over = {}, geo = new THREE.BufferGeometry()) => Object.assign(new THREE.Mesh(geo, new THREE.MeshBasicMaterial()), { name, ...over });
  const group = (name, ...kids) => { const o = new THREE.Group(); o.name = name; if (kids.length) o.add(...kids); return o; };
  const sun = new THREE.DirectionalLight(); sun.castShadow = true;
  const offLamp = new THREE.PointLight(); offLamp.name = 'offLamp'; offLamp.visible = false;
  const inner = mesh('boss.arm'), boss = group('boss.scale', mesh('boss.body', { castShadow: true }), inner); inner.add(mesh('boss.hand')); boss.visible = false;
  const inst = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 8); inst.count = 0; inst.name = 'enemy.torso'; inst.visible = false;
  const halo = mesh('halo'); let lit = 0; Object.defineProperty(halo, 'visible', { get: () => lit > 0, set() {}, configurable: true, enumerable: true });
  const abyss = group('abyss', mesh('floor'), new THREE.HemisphereLight()); abyss.visible = false;
  scene.add(sun, offLamp, mesh('sky.dome'), group('terrain', mesh('chunk', { visible: false })), group('lantern', new THREE.PointLight()), boss, inst, halo, abyss, mesh('spark', { visible: false }));
  scene.fog = new THREE.Fog(0x112233, 5, 90);
  const programs = [], have = new Set();
  const want = (o, s) => { const k = `${o.material.id}:${s.fog.isFogExp2 ? 'exp2' : 'linear'}`; if (have.has(k)) return; have.add(k); programs.push({ k, ready: !aside, isReady() { return this.ready; } }); };
  const lights = (s) => { let n = 0; s.traverseVisible((o) => { if (o.isLight) n++; }); return n; };
  const r = {
    vp: new THREE.Vector4(0, 0, 1280, 720), shadowMap: { autoUpdate: true }, info: { programs }, extensions: { has: () => aside }, broken: 0, shade: { kind: null, have: new Set() },
    getViewport(v) { return v.copy(this.vp); }, setViewport(x, y, w, h) { if (x.isVector4) this.vp.copy(x); else this.vp.set(x, y, w, h); },
    compile(o, cam, target) { const s = target || o; o.traverse((x) => { if (x.material) { want(x, s); log.push(['ask', x.name, lights(s)]); } }); },
    render(s) {
      if (this.broken > 0) { this.broken--; throw new Error('lost'); }
      const names = [], wait = [];
      s.traverseVisible((o) => { if (o.isMesh) { names.push(o.name); if (programs.some((p) => !p.ready && p.k.startsWith(o.material.id + ':'))) wait.push(o.name); } });
      const e = { small: this.vp.z === 16, fog: s.fog.isFogExp2 ? 'exp2' : 'linear', names, wait, lights: lights(s), count: inst.count, shadow: this.shadowMap.autoUpdate };
      if (e.shadow) shadows(s, this.shade);
      drawn.push(e); log.push([e.small ? 'slice' : 'picture', names.join()]);
    },
  };
  Object.assign(g, { scene, canvas, renderer: r, camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 100), systems, sys: {}, interactables: [], mode: 'title', glLost: false, covered: false, settings: {}, state: { flags: {}, mode: 'open' }, player: { pos: new THREE.Vector3() },
    input: new Input(canvas), events: { emit() {} }, rig: { snap() {} }, ui: { modalOpen: false, setScreen() {}, notice() {} }, requestLock() { this.locks = (this.locks || 0) + 1; }, saveOnHide() {} });
  g.warm = new WarmUp(g);
  const snap = () => { const o = []; scene.traverse((x) => o.push([x.uuid, x.visible, x.frustumCulled, x.count ?? null, x.children.length, typeof Object.getOwnPropertyDescriptor(x, 'visible')?.get])); return JSON.stringify([o, scene.fog.uuid, scene.fog.color, scene.fog.near, scene.matrixWorldAutoUpdate, r.vp.toArray(), r.shadowMap.autoUpdate, g.state, g.mode]); };
  const run = (max = 200) => { let n = 0; while (!g.warm.done && n < max) { g.warm.step(); n++; } return n; };
  const small = (fog, name) => drawn.filter((d) => d.small && (!fog || d.fog === fog) && (!name || d.names.includes(name)));
  made++;
  return { g, scene, r, log, drawn, snap, run, small, inst, boss, abyss, mesh, canvas, programs, fog: scene.fog, errs: () => errors.slice(errs0) };
}

// ================================================================ slices
section('slices run to the end, and leave nothing behind');
{
  const W = world(), before = W.snap(), fog = W.fog; let same = true, n = 0;
  while (!W.g.warm.done && n < 200) { W.g.warm.step(); n++; same = same && W.snap() === before && W.scene.fog === fog; }
  ok(W.g.warm.done && n > 3, `done after ${n} slices`);
  ok(same, 'after every single slice the scene, fog, viewport and state are what they were');
  const every = ['sky.dome', 'boss.body', 'boss.arm', 'boss.hand', 'enemy.torso', 'halo', 'spark'];
  ok(every.every((k) => W.small('linear', k).length === 1), 'everything outdoors was drawn once: ' + every.map((k) => W.small('linear', k).length));
  ok(['boss.body', 'boss.hand', 'enemy.torso', 'halo', 'floor'].every((k) => W.small('exp2', k).length === 1), 'and what can be seen below ground once more under the dungeon fog');
  ok(W.small('linear', 'floor').length === 0 && W.small('exp2', 'sky.dome').length === 0, 'the dungeon rooms are not drawn under the sky, nor the sky below ground');
  ok(W.small(null, 'chunk').length === 0, 'the hidden terrain copies are left out');
  ok(W.drawn.every((d) => d.small && d.lights === 2), 'always in the corner, always under the lights that are on (their number is part of every shader)');
  ok(W.log.filter((e) => e[0] === 'ask').every((e) => e[2] === 2), 'the shaders are asked for under the same lights');
  ok(W.small(null, 'enemy.torso').every((d) => d.count === 1) && W.inst.count === 0, 'an empty instanced mesh is drawn with one, then empty again');
  ok(W.drawn.every((d) => d.shadow === d.names.includes('boss.body')), 'the shadow pass only runs for what casts a shadow');
  const seen = W.drawn.length; ok(W.g.warm.step() === true && W.drawn.length === seen, 'one more call does nothing');
  W.g.warm.restart(); const m = W.run(); ok(m > 1 && m <= n && W.snap() === before, 'and a second full run is harmless');
  ok(W.errs().length === 0, 'no errors: ' + W.errs());
}
{
  const W = world(); W.g.warm.n = 2; const parts = []; const d0 = () => W.drawn.length;
  while (!W.g.warm.done) { const k = d0(); W.g.warm.step(); parts.push(W.drawn.length - k ? W.drawn.at(-1).names.length : 0); }
  ok(Math.max(...parts) <= 3 && parts.length > 5, 'a slice of two shaders stays small: ' + parts);
}
section('objects that come and go in the meantime');
{
  const W = world(); W.g.warm.step(); W.g.warm.step();
  const late = W.mesh('late', { visible: false }); W.scene.add(late); W.scene.remove(W.boss); W.run();
  ok(W.g.warm.done && W.small('linear', 'late').length === 1, 'an object added after the first look still gets its turn');
  ok(W.small(null, 'boss.hand').length === 0 || !W.drawn.slice(2).some((d) => d.names.includes('boss.hand')), 'one that was taken away is skipped');
  const mat = new THREE.MeshBasicMaterial(); W.g.warm.restart(); W.g.warm.step(); while (W.g.warm.phase !== 'look') W.g.warm.step(); W.inst.material = mat; const k = W.small('linear', 'enemy.torso').length; W.run();
  ok(W.small('linear', 'enemy.torso').length === k + 1, 'a material swapped in is made as well');
  const X = world(); let n = 0; X.g.systems = [{ name: 'endless', prewarm() { X.scene.add(X.mesh('new' + n++)); } }]; const c = X.run(); ok(X.g.warm.done && c < 200, `something that never stops making objects does not keep it running (${c})`);
}

section('the shadow shaders do not hang on the order things are drawn in');
{
  const W = world(), kinds = [], geo = new THREE.BufferGeometry(), map = new THREE.Texture();
  for (const kind of ['single', 'instanced', 'colours']) for (const over of [{}, { map }, { side: THREE.DoubleSide }]) {
    const m = new THREE.MeshBasicMaterial(over), o = kind === 'single' ? new THREE.Mesh(geo, m) : new THREE.InstancedMesh(geo, m, 4);
    if (kind === 'colours') o.setColorAt(0, new THREE.Color(1, 0, 0));
    o.name = 'caster' + kinds.length; o.castShadow = true; o.visible = false; kinds.push(o); W.scene.add(o);
  }
  const before = W.snap(); W.g.warm.n = 1; W.run(); ok(W.g.warm.done && W.snap() === before && W.errs().length === 0, 'done, everything back');
  const known = W.r.shade.have.size; let pairs = 0;
  for (const a of kinds) for (const b of kinds) { const s = new THREE.Scene(); for (const o of [a, b]) { const c = o.clone(); c.visible = true; s.add(c); } shadows(s, W.r.shade); pairs++; }
  ok(pairs === 81 && known === 9 && W.r.shade.have.size === known, `any two casters one after the other in play: no new shader (${known} at the title, ${W.r.shade.have.size - known} later)`);
  const X = world(); let seen = 0; X.g.warm._shoot = ((f) => function (o, ...a) { if (this.phase === 'shade') seen++; return f.call(this, o, ...a); })(X.g.warm._shoot); X.run(); ok(X.g.warm.done && seen === 0, 'casters of one kind only: nothing extra to draw');
}

section('the falling debris of the story is made at the start, not in the middle of the fall');
{
  const make = doc.createElement; doc.createElement = () => Object.assign(new El(), { getContext: () => null }); // the glow picture of the props
  const { Cine } = await import('../src/systems/cutscenes.js'); Cine.prototype._dom = () => {};
  const W = world(), n = W.scene.children.length, C = new Cine({ scene: W.scene }, {}); doc.createElement = make;
  const D = C.debris, m = D?.mesh, on = JSON.stringify(D?.on);
  ok(W.scene.children.length === n + 1 && m?.isInstancedMesh && m.visible === false && !D.on, 'it hangs in the scene, hidden and at rest');
  C.prewarm?.(); if (D) C._updateDebris(1); ok(C.debris === D && W.scene.children.length === n + 1 && !m?.visible && JSON.stringify(D?.on) === on, 'asked for again: nothing more');
  const before = W.snap(); W.run(); ok(W.g.warm.done && W.snap() === before && W.small('linear', 'cine.debris').length === 1 && W.small('exp2', 'cine.debris').length === 1, 'the warm-up draws it once under each fog, then it is hidden again');
  const mine = () => W.programs.filter((p) => p.k.startsWith(C.debris?.mesh.material.id + ':')).length, known = mine(), at = new THREE.Vector3(1, 2, 3); C.debrisStart(at); W.g._queuePrograms();
  ok(C.debris.mesh.visible && C.debris.on && C.debris.anchor === at && known === 2 && mine() === known, `the fall starts without a new shader (${mine() - known})`);
  C._updateDebris(0.1); ok(C.debris === (D || C.debris) && new THREE.Matrix4().fromArray(C.debris.mesh.instanceMatrix.array).determinant() !== 0, 'and the pieces move'); C.debrisStop(); ok(!C.debris.mesh.visible && !C.debris.on, 'over: hidden again');
}

section('undo always runs');
for (const when of [1, 2, 3]) {
  const W = world(), before = W.snap(); let undone = 0;
  W.g.systems = [{ name: 'own', prewarm: () => { const on = W.boss.visible; W.boss.visible = true; return () => { undone++; W.boss.visible = on; }; } }];
  for (let i = 0; i < when; i++) W.g.warm.step();
  W.r.broken = 1; const n = W.g.warm.slices; W.g.warm.step();
  ok(W.snap() === before && undone === n + 1 && W.errs().length === 1, `a render that throws in slice ${when + 1}: all back, the system's own part too, one error logged`);
  W.run(); ok(W.g.warm.done && W.snap() === before, 'and the rest still runs');
}
{
  const W = world(), before = W.snap(); W.r.broken = 1e9; W.run();
  ok(W.g.warm.done && W.snap() === before && W.errs().length === 5, 'a renderer that never works: given up after five tries, the title goes on');
  const X = world(), b2 = X.snap(); let good = 0;
  X.g.systems = [{ name: 'bad', prewarm() { throw new Error('no'); } }, { name: 'badUndo', prewarm: () => () => { if (good === 3) throw new Error('no'); } }, { name: 'good', prewarm: () => { good++; } }, { name: 'plain' }];
  X.run(); ok(X.g.warm.done && X.snap() === b2 && good > 3 && X.errs().length === 2, 'a system that throws is reported once and does not stop the others: ' + X.errs().length);
  const Y = world(); Y.g.renderer = null; ok(Y.g.warm.step() === true, 'no renderer: nothing to do');
}

// ================================================================ behind the title
section('the title keeps its pace');
{
  const W = world(), T = W.g.warm; const f = (ms) => { clock += ms; const k = T.slices; T.titleFrame(); return T.slices - k; };
  ok([f(100), f(100), f(100)].join() === '0,0,0' && T.own === 100, 'the first frames only measure how long the title takes by itself: ' + T.own);
  ok(f(100) === 1, 'then one slice per frame'); f(100);
  const n0 = T.n; f(110); f(110); ok(T.n > n0, `the title keeps its pace: larger slices (${n0} → ${T.n})`);
  const n1 = T.n; f(400); ok(T.n <= n1 / 2 + 0.01 || T.n === 1, `a slow frame halves the next one (${n1} → ${T.n})`);
  for (let i = 0; i < 6; i++) f(400); ok(T.n === 1, 'never less than one shader, so it always ends');
  const V = world(), U = V.g.warm; let signal = false; const gl = { fenceSync: () => ({}), isContextLost: () => false, getSyncParameter: () => (signal ? 1 : 0), SIGNALED: 1, deleteSync() {} }; V.r.getContext = () => gl;
  const h = (ms) => { clock += ms; const k = U.slices; U.titleFrame(); return U.slices - k; };
  for (let i = 0; i < 4; i++) h(16); h(16); // listed, then the first one drawn
  ok(h(16) === 0 && h(16) === 0, 'the graphics side has not finished the last slice: no new one on top'); signal = true; ok(h(16) === 1, 'finished: the next');
  signal = false; let held = 0; while (h(100) === 0 && held < 200) held++; ok(held > 20 && held < 60, `a driver that never says so does not hold it up for ever (${held * 100} ms)`);
}
section('shadows switched on or off in the title settings: other shaders, so from the beginning');
{
  const W = world(), T = W.g.warm, sm = W.r.shadowMap; const f = () => { clock += 100; T.titleFrame(); }; sm.enabled = true; T.restart(); W.run();
  ok(T.done && T.casters.size === 0 && T.jobs.length + T.queue.length + T.shades.length === 0, 'done: it holds on to nothing of the scene');
  const d = W.drawn.length; f(); f(); ok(T.done && W.drawn.length === d, 'nothing changed: nothing to do');
  sm.enabled = false; f(); ok(!T.done, 'switched off (whoever did it, a quality preset too): it starts over'); for (let i = 0; i < 200 && !T.done; i++) f();
  ok(T.done && W.drawn.slice(d).filter((x) => x.fog === 'linear' && x.names.includes('boss.body')).length >= 1, 'and everything is prepared once more');
  sm.enabled = true; f(); for (let i = 0; i < 4; i++) f(); sm.enabled = false; f(); ok(T.phase === 'look' && T.total === 0, 'in the middle of it as well');
}
section('a slice is drawn over by the title in the same frame');
{
  const W = world(), g = W.g; const quiet = () => {};
  Object.assign(g, { time: 0, frame: 0, timeScale: 1, _acc: 0, avatar: { update: quiet, root: {}, scarf: {}, blob: {} }, sky: { gray: 1, update: quiet }, water: { update: quiet }, terrain: { update: quiet }, audio: { update: quiet } });
  g.player = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), state: 'ground', speed: 0 };
  let good = 0, slices = 0;
  for (let i = 0; i < 60 && !g.warm.done; i++) { clock += 100; const k = W.log.length; g.tick(0.016); const now = W.log.slice(k).filter((e) => e[0] !== 'ask'); if (now.some((e) => e[0] === 'slice')) slices++; if (now.at(-1)?.[0] === 'picture' && now.filter((e) => e[0] === 'picture').length === 1) good++; else good = -999; }
  ok(g.warm.done && slices > 3 && good > slices, `every frame ends with the title's own picture (${good} frames, ${slices} with a slice)`);
  const bossOnTitle = W.drawn.some((d) => !d.small && d.names.some((x) => /boss|enemy|floor|spark/.test(x)));
  ok(!bossOnTitle, 'which never shows anything that was revealed for a slice');
  g.warm.restart(); g._skipRender = true; for (let i = 0; i < 6; i++) { clock += 100; g.tick(0.016); } ok(g.warm.phase === 'look', 'no picture, no slice'); g._skipRender = false;
  ok(W.errs().length === 0, 'no errors: ' + W.errs());
}
section('where the driver links beside the page');
{
  const W = world({ aside: true }), T = W.g.warm;
  T.step(); while (T.phase === 'queue') T.step();
  ok(W.drawn.length === 0 && W.programs.length > 6, `everything is asked for before anything is drawn (${W.programs.length})`);
  for (let i = 0; i < 5; i++) T.step(); ok(W.drawn.length === 0, 'still linking: the title is left alone');
  const n0 = T.n; for (let i = 0; i < 30; i++) { clock += 16; T.titleFrame(); } ok(T.n === n0 && W.drawn.length === 0, 'and the size of a slice does not grow on frames that drew nothing');
  W.programs.forEach((p) => { p.ready = true; }); W.run(); ok(T.done && W.small('exp2').length > 0 && W.drawn.every((d) => d.wait.length === 0), 'linked: drawn, and no slice waits for a shader');
  const X = world({ aside: true }); X.g.warm.step(); while (X.g.warm.phase === 'queue') X.g.warm.step(); X.g.warm.step(); clock += 11000; X.g.warm.step(); ok(X.drawn.length > 0, 'a driver that never answers does not hold it up for ever');
}

// ================================================================ early start
const cover = () => { const kids = [new El('t'), new El('load-text')]; page = { loading: new El('loading'), 'load-text': kids[1], 'load-fill': new El('load-fill') }; page.loading.children = kids; page.loading.classList.add('done'); kids[1].textContent = '준비 완료.'; return { el: page.loading, up: () => !page.loading.classList.contains('done'), said: () => kids.some((k) => k.style.visibility !== 'hidden') && page['load-text'].textContent }; };
section('starting before it is done');
{
  const C = cover(), W = world(), g = W.g; let ticks = 0; g.tick = () => { ticks++; W.r.render(W.scene); }; g.start();
  await frame(); await frame(); W.g.warm.step(); W.g.warm.step(); const k0 = ticks, before = W.snap();
  let told = 0; g.startPlay(); g.whenShown(() => told++);
  ok(g.mode === 'play' && g.locks === 1, 'the game is started and the mouse asked for at once');
  ok(g.covered && C.up() && C.el.style.transition === 'none' && !C.said(), 'the cover is there at once, and empty');
  let turns = 0; const one = g.warm.coverFrame; g.warm.coverFrame = function () { turns++; return one.call(this); };
  const wait = g._finishing; g.startPlay(); ok(g.locks === 2 && g._finishing === wait, 'a second call keeps the first wait');
  const s0 = g.warm.slices; await frame(); ok(g.warm.slices === s0 && turns === 0, 'the cover gets on screen before the page is busy');
  let worded = null; const t0 = clock;
  g.input.pressedThisFrame.add('Escape'); g.input.down.add('KeyW');
  for (let i = 0; i < 60 && g.covered; i++) { const u = turns; await frame(300); if (turns > u + 1) told = -99; if (worded == null && C.said()) worded = clock - t0; if (!g.warm.done && ticks !== k0) told = -99; }
  ok(g.warm.done && !g.covered, 'the rest is done behind it');
  ok(ticks === k0 && told === 0, 'the game stood still meanwhile'); ok(!g.input.pressed('pause') && g.input.isDown('sprint') === false && g.input.down.has('KeyW'), 'what was pressed meanwhile does not happen, what is held still is');
  ok(C.up(), 'the cover stays for the first picture of the game'); await frame(); await frame(); await frame();
  ok(ticks > k0 && !C.up() && C.el.style.transition === '' && told === 1, 'then it lifts, and what waited for it runs once');
  ok(W.drawn.filter((d) => !d.small).length === ticks, 'only the game itself drew a full picture');
  ok(JSON.stringify(JSON.parse(W.snap())[0]) === JSON.stringify(JSON.parse(before)[0]), 'nothing stays revealed');
  const long = cover(), L = world(); L.g.warm._through = () => false; L.g.startPlay(); await frame(); await frame(); await frame(300); ok(long.up() && !long.said(), 'less than a second: no words'); await frame(900); ok(/준비/.test(long.said() || ''), 'longer: it says what it waits for: ' + long.said());
  let a = 0; const D = world(); cover(); D.run(); D.g._queuePrograms = () => a++; D.g.startPlay(); D.g.whenShown(() => a++); ok(!D.g.covered && a === 2 && page.loading.classList.contains('done'), 'warm-up done before: no cover, no wait');
  cover(); const E = world(); E.g.startPlay(); let resumed = false; const sim = E.g.simulateAsync(0, []).then(() => { resumed = true; }); await frame(); ok(!resumed, 'a script that plays on waits for the cover too'); for (let i = 0; i < 40 && !resumed; i++) await frame(); await sim; ok(resumed && E.g.warm.done, 'and goes on after it');
  E.g._mc?.port1.close();
}

section('a word said while the game is being made is still there when it can be seen');
{
  const go = async (early) => {
    const C = cover(), W = world(), g = W.g, said = []; const set = localStorage.setItem; localStorage.setItem = () => { throw new Error('blocked'); };
    Object.assign(g, { slot: 1, sky: { hours: 9, day: 1 } }); g.state.player = {}; Object.assign(g.player, { safe: new THREE.Vector3(), yaw: 0 }); g.ui.toast = (t) => said.push([t, C.up() && page.loading.style.transition === 'none']); g._queuePrograms = () => {};
    if (!early) W.run();
    g.save(); g.save(); const atOnce = said.length; g.startPlay(); for (let i = 0; i < 60 && g.covered; i++) await frame(); const under = said.length; for (let i = 0; i < 4; i++) await frame();
    localStorage.setItem = set; return { said, atOnce, under };
  };
  const a = await go(true), b = await go(false);
  ok(a.atOnce === 0 && a.under === 0 && a.said.length === 1 && a.said[0][1] === false && /저장/.test(a.said[0][0]), 'storage is blocked, started early: the warning comes once, after the cover: ' + JSON.stringify(a));
  ok(b.atOnce === 1 && b.said.length === 1, 'warm-up done: at once');
}

section('context loss in the middle');
{
  const W = world(), g = W.g; let once = 0; g.prewarm = () => { once++; return true; }; g._bindContextLoss();
  g.warm.step(); g.warm.step(); g.warm.step(); const d = W.drawn.length, before = W.snap();
  W.canvas.fire('webglcontextlost'); g.warm.step(); ok(W.drawn.length === d && !g.warm.done, 'lost: nothing is drawn');
  W.canvas.fire('webglcontextrestored'); ok(once === 0 && g.warm.phase === 'look' && !g.warm.done, 'back at the title: from the beginning, in slices, not all at once');
  W.run(); ok(g.warm.done && W.drawn.slice(d).filter((x) => x.fog === 'linear' && x.names.includes('sky.dome')).length === 1 && W.snap() === before, 'and everything once more');
  g.mode = 'play'; W.canvas.fire('webglcontextlost'); W.canvas.fire('webglcontextrestored'); ok(once === 1 && g.warm.done, 'in a running game: all at once behind the message');
  cover(); const X = world(); let o2 = 0; X.g.prewarm = () => { o2++; return true; }; X.g._bindContextLoss(); X.g.warm.step(); X.g.startPlay(); await frame(); await frame(); await frame();
  X.canvas.fire('webglcontextlost'); const k = X.drawn.length; await frame(); await frame(); ok(X.drawn.length === k && X.g.covered, 'behind the cover: it waits for the graphics to come back');
  X.canvas.fire('webglcontextrestored'); for (let i = 0; i < 60 && X.g.covered; i++) await frame(); ok(!X.g.covered && o2 === 0 && X.g.warm.done && X.drawn.slice(k).some((x) => x.names.includes('sky.dome')), 'then starts over and finishes');
}

// ================================================================ the save as it is read: health, and the place a story save wakes up in
section('health after loading and after a new game');
{
  const { EventBus } = await import('../src/core/events.js'), { newState } = await import('../src/core/save.js'), { physics } = await import('../src/world/physicsWorld.js');
  const { statsSystem } = await import('../src/systems/stats.js'), { itemsSystem } = await import('../src/systems/items.js'), { contractsSystem } = await import('../src/systems/contracts.js'), { Walker } = await import('../src/player/walker.js');
  const g = Object.create(Game.prototype), events = new EventBus(), player = new Walker(events); player.game = g;
  Object.assign(g, { THREE, events, player, physics, scene: new THREE.Scene(), settings: {}, slot: 1, mode: 'title', systems: [], sys: {}, sky: { hours: 8, day: 1 }, rig: { shake() {} }, audio: { sfx() {}, setVolumes() {} },
    ui: { toast() {}, subtitle() {} }, input: { pressed: () => false }, interactables: [], _applyStateToWorld() { this.player.unlock(); } });
  for (const s of [statsSystem, itemsSystem, contractsSystem]) { g.systems.push(s); g.sys[s.name] = s; } // the order of the game: stats first
  g.state = newState('시험', 'open'); for (const s of g.systems) s.init(g);
  const hp = () => [Math.round(player.hp), statsSystem.derived.hpMax];
  const store = (charms, cur) => { g.mode = 'title'; g.newGame(1, '시험', { mode: 'open' }); const G = g.state.gear; G.owned.charms = [...charms]; G.charms = [charms[0] ?? null, charms[1] ?? null]; itemsSystem._fxDirty = true; statsSystem._recompute(g); player.hp = cur ?? statsSystem.derived.hpMax; statsSystem.onSave(g.state, g); return JSON.parse(JSON.stringify(g.state)); };
  const plain = store([]), base = plain.hp.cur, full = store(['neulbom_barnacle']), hurt = store(['neulbom_barnacle'], 90), fewer = store(['volatile_pod']);
  ok(full.hp.cur === base + 30 && fewer.hp.cur === base - 10, `saved with ${full.hp.cur}, ${hurt.hp.cur} and ${fewer.hp.cur} of ${base}`);
  const frame = () => statsSystem._recompute(g); // what every frame does, also behind the title
  const load = (s, before = plain) => { g.loadState(JSON.parse(JSON.stringify(before))); frame(); g.loadState(JSON.parse(JSON.stringify(s))); return hp().join('/'); };
  ok(load(full) === `${base + 30}/${base + 30}`, 'full health with a charm that raises it: still full, whatever was loaded before — ' + hp());
  ok(load(hurt) === `90/${base + 30}`, 'hurt: as hurt as before — ' + hp());
  ok(load(fewer, full) === `${base - 10}/${base - 10}` && load(plain, full) === `${base}/${base}`, 'a save with less, after one with more: not over the top');
  const again = JSON.parse(JSON.stringify(full)); for (let i = 0; i < 5; i++) { g.loadState(again); statsSystem.onSave(g.state, g); } ok(hp()[0] === base + 30, 'nothing is lost by reloading five times');
  load(full); frame(); g.mode = 'title'; g.newGame(1, '새', { mode: 'open' }); ok(hp().join('/') === `${base}/${base}`, 'a new game after playing that save: full health of its own — ' + hp());
  load(fewer); frame(); g.mode = 'title'; g.newGame(1, '새', { mode: 'story' }); ok(hp()[0] === hp()[1] && player.stamina === statsSystem.derived.staminaMax, 'also after one with less, and in story mode — ' + hp());
  // the next cycle hands the charms back after the new game has begun (loot.startNextCycle)
  g.mode = 'play'; g.newGame(1, '다음', { mode: 'open' }); { const G = g.state.gear; G.owned.charms = ['neulbom_barnacle']; G.charms = ['neulbom_barnacle', null]; } itemsSystem.onLoad(g.state, g); events.emit('loot:cycle', { cycle: 1 });
  ok(hp().join('/') === `${base + 30}/${base + 30}`, 'the next cycle begins with full health, charms and all — ' + hp());
  ok(errors.length === 0 || !errors.some((e) => /onLoad|onNewGame/.test(e)), 'no system failed: ' + errors.slice(-2));
}

section('a save taken in the air');
{
  const { poisSystem } = await import('../src/systems/pois.js'), { height, bake } = await import('../src/world/heightfield.js'); bake();
  const spot = [-300, 330], ground = height(...spot);
  const at = (mode, flags, y, inside = false) => {
    const p = { pos: new THREE.Vector3(spot[0], y, spot[1]), safe: new THREE.Vector3(1, 2, 3), teleport(x, yy, z) { this.pos.set(x, yy, z); this.moved = true; } };
    poisSystem._landLoaded.call({ game: { player: p, state: { mode, flags }, interior: inside, physics: { interior: inside, groundAt: (x, z) => ({ y: height(x, z) }) } }, enabled() { return mode === 'open'; } });
    return p;
  };
  for (const [mode, flags] of [['open', {}], ['story', { 'q.M01': 'done' }]]) {
    let p = at(mode, flags, ground + 80); ok(p.moved && Math.abs(p.pos.y - ground) < 0.5 && p.safe.x === 1, `${mode}: gliding 80 m up: wakes on the ground below, the safe place stays`);
    p = at(mode, flags, ground + 1); ok(!p.moved, `${mode}: standing: where he stood`);
    p = at(mode, flags, -900, true); ok(!p.moved, `${mode}: under the ground: where he stood`);
  }
  ok(!at('story', { 'q.M01': 'active' }, ground + 80).moved && !at('story', {}, ground + 80).moved, 'story: the fall of the prologue starts over at its own height');
}

console.log(`\nload: ${checks - fails} ok, ${fails} fail (${made} worlds)`);
process.exit(fails ? 1 : 0);
