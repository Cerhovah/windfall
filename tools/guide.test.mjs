// Guidance check (docs/OPEN_WORLD.md): what the open world tells the player to do next, and how it teaches.
// Real modules over a headless shell (same shape as tools/openworld.test.mjs): Game.newGame / loadState, the Walker, physics,
// the systems that feed the goal (progress, tips, stats, restSites, abyss, bosses, pois) and the compass list of worldMap.
// Covers: next-goal table at levels 1/3/5/8/12 · distances on foot (systems/wayfind.js) and the words for the way · goals that cannot be reached set aside, one line in a pit ·
// failed trials · rest first with two levels or no flask · board and workbench of a new village · level-up guidance that does not walk the player back · places set aside after two deaths · nothing too hard at level 1 from anywhere · a whole playthrough of goals ·
// hysteresis on a 200 m walk · B1 walked by the marker alone from 25 starts · floor rules told once, after the way cue ·
// tips: throttle, expiry, once per save, blocked moments, key names · first-night grace · level-ready cue · '?' markers ·
// story mode and the settings turn everything off · abyss.prewarm restores what it touched ·
// E beside a rest site with a villager next to it, E beside a corpse.
// Run: node --import ./tools/_nocss.mjs tools/guide.test.mjs
import './_seed.mjs';
import * as THREE from 'three';

// ---------------------------------------------------------------- minimal DOM (same shape as tools/story.test.mjs)
const ctx2d = () => new Proxy({ createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) }, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.style = { setProperty() {} }; this._cls = new Set(); this._q = new Map(); this.textContent = ''; this.parentNode = null; this.offsetWidth = 0; this.clientHeight = 300; this.scrollHeight = 300; this.scrollTop = 0; this.width = 64; this.height = 64; }
  get classList() { const c = this._cls; return { add: (...a) => a.forEach((x) => c.add(x)), remove: (...a) => a.forEach((x) => c.delete(x)), toggle: (x, on) => { const v = on === undefined ? !c.has(x) : !!on; if (v) c.add(x); else c.delete(x); return v; }, contains: (x) => c.has(x) }; }
  set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this._cls].join(' '); }
  set innerHTML(v) { this._html = v; this._q.clear(); this.children = []; }
  get innerHTML() { return this._html || ''; }
  get childElementCount() { return this.children.length; }
  get firstChild() { return this.children[0] || null; }
  get nextSibling() { return null; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  replaceChildren(...cs) { this.children = []; this.append(...cs); }
  insertBefore(c) { return this.appendChild(c); }
  remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); } }
  querySelector(s) { if (!this._q.has(s)) this._q.set(s, new El('div')); return this._q.get(s); }
  querySelectorAll() { return []; }
  closest() { return null; }
  addEventListener() {}
  setAttribute() {}
  getContext() { return ctx2d(); }
  toDataURL() { return ''; }
}
globalThis.document = { createElement: (t) => new El(t), createElementNS: (n, t) => new El(t), createTextNode: (t) => ({ t }), head: new El('head'), body: new El('body'), documentElement: new El('html'), getElementById: () => new El('div'), addEventListener() {}, exitPointerLock() {} };
globalThis.window = globalThis;
globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
if (!globalThis.location) globalThis.location = { search: '' };
if (!globalThis.addEventListener) globalThis.addEventListener = () => {};

let checks = 0, fails = 0, errors = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log('  FAIL', msg); } };
const section = (s) => console.log('\n== ' + s);
const origErr = console.error;
console.error = (...a) => { errors++; origErr('  !! ', ...a); };

const { bake, regionAt, height } = await import('../src/world/heightfield.js');
bake();
const { physics } = await import('../src/world/physicsWorld.js');
const { restoreMask } = await import('../src/world/restore.js');
restoreMask.build();
restoreMask.wave = () => {};
const { EventBus } = await import('../src/core/events.js');
const { newState } = await import('../src/core/save.js');
const { DEFAULT_BINDINGS } = await import('../src/core/input.js').then((m) => ({ DEFAULT_BINDINGS: m.DEFAULT_BINDINGS || m.BINDINGS || null }));
const { Walker } = await import('../src/player/walker.js');
const { TUNING } = await import('../src/player/tuning.js');
const { Game } = await import('../src/game.js');
const { progressSystem: PR, GOAL, REST, SETBACK, GRACE, hintLines, MAIN_BOSSES } = await import('../src/systems/progress.js');
const { tipsSystem: TP, TIPS, TIP_RULES, keyOf, rawKey } = await import('../src/systems/tips.js');
const { statsSystem } = await import('../src/systems/stats.js');
const { restSitesSystem, REST_PROMPT } = await import('../src/systems/restSites.js');
const { bossesSystem: B } = await import('../src/systems/bosses.js');
const { abyssSystem: A, B1_RINGS } = await import('../src/systems/abyss.js');
const { poisSystem } = await import('../src/systems/pois.js');
const { WorldMap, UNK_NEAR, UNK_FAR, UNK_MAX, UNK_HARD } = await import('../src/systems/worldMap.js');
const { POIS, poiPayout } = await import('../src/data/pois.js');
const { ENEMIES, scaleStats } = await import('../src/data/enemies.js');
const { BOSSES } = await import('../src/data/bosses.js');
const { BEACONS } = await import('../src/data/landmarks.js');
const { REGIONS } = await import('../src/data/regions.js');
const { levelNeed, OPEN_BOSS_XP } = await import('../src/data/memories.js');
const { BEACON_OPEN_REWARD } = await import('../src/systems/bells.js');

// ---------------------------------------------------------------- headless shell around the real Game prototype
const events = new EventBus();
const cues = [], emitted = [], sfx = [];
events.on('*', (e) => emitted.push(e.type));
const game = Object.create(Game.prototype);
const BIND = { forward: ['KeyW'], back: ['KeyS'], left: ['KeyA'], right: ['KeyD'], sprint: ['ShiftLeft'], jump: ['AltLeft', 'AltRight'], dodge: ['Space'], guard: ['KeyF'], attackL: ['Mouse0'], attackH: ['Mouse2'], weaponSkill: ['KeyZ'], interact: ['KeyE'], lantern: ['KeyL'], inventory: ['Tab'], map: ['KeyM'], swap: ['KeyX'], flask: ['KeyC'], lock: ['Mouse1', 'KeyT'] };
Object.assign(game, {
  THREE, events, physics, restore: restoreMask, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000),
  renderer: { domElement: { height: 720 }, compile() {} }, canvas: { style: {} },
  systems: [], sys: {}, interactables: [], mode: 'title', slot: 1, settings: {}, cutsceneDepth: 0, time: 0, frame: 0, hudVisible: true, interior: null,
  input: { pressed: () => false, isDown: () => false, enabled: true, releaseLock() {}, requestLock() {}, bindings: { ...BIND } },
  audio: { sfx(n) { sfx.push(n); }, start() {}, setVolumes() {}, hasSfx: () => false },
  ui: { root: new El('div'), toast() {}, subtitle() {}, showBanner() {}, prompt() {}, fade: async () => {}, modalOpen: false, setScreen() {}, openModal: () => () => {} },
  rig: { cine: null, playShot(s) { this.cine = { ...s, t: 0 }; }, stopShot() { this.cine = null; }, snap() {}, shake() {}, punchZoom() {}, viewYaw: () => 0 },
  sky: { hours: 9, day: 1, paused: false, dome: { visible: true }, clouds: { visible: true }, sun: { visible: true }, hemi: { visible: true } },
  water: { mesh: { visible: true } }, terrain: { group: { visible: true }, buildAll() {} },
  applySettings() {}, hitstop() {}, save() {}, _warnedStorage: true,
});
game.state = newState();
const p = game.player = new Walker(events);
p.game = game;
const foes = [];
game.sys.enemies = { ents: foes, register() {}, unregister() {}, spawn(kind, x, z) { return { kind, alive: true, pos: new THREE.Vector3(x, 0, z) }; }, respawnAll() {}, hittables: () => foes, findExecutable: () => null };
// the HUD's one-line cue: a new cue replaces the old one, and it runs down only while the HUD is on screen (src/ui/hud.js)
const hud = game.sys.hud = {
  _cue: null, quest: null, markers: {}, loot() {}, setBoss() {},
  cue(text, o = {}) { this._cue = { text, t: o.sec ?? 1.6 }; cues.push({ at: game.time, text, key: o.key, sec: o.sec, pos: o.pos }); },
  setQuest(t, x) { this.quest = [t, x]; }, setMarker(id, m) { if (m) this.markers[id] = m; else delete this.markers[id]; },
  tick(dt) { if (this._cue && game.mode === 'play' && game.hudVisible && (this._cue.t -= dt) <= 0) this._cue = null; },
};
const systems = [PR, statsSystem, B, restSitesSystem, A, poisSystem];
for (const s of systems) game.addSystem(s);
for (const s of systems) { try { await s.init(game); } catch (e) { console.error('[init]', s.name, e); } }
game.sys.screens = { map: new WorldMap(game) };

/** Full tick (player physics and every system). */
async function tick(sec, dt = 1 / 60) {
  for (let i = 0, n = Math.max(1, Math.round(sec / dt)); i < n; i++) {
    game.time += dt; game.frame++;
    for (let k = 0; k < 2; k++) { p.step(dt / 2); for (const s of systems) s.fixed?.(dt / 2, game); }
    for (const s of systems) s.update?.(dt, game);
    hud.tick(dt);
    if (game.rig.cine) { const c = game.rig.cine; c.t += dt; c.fn?.(Math.min(1, c.t / c.duration), c.t); if (c.t >= c.duration && !c.hold) game.rig.cine = null; }
    if (i % 30 === 0) await new Promise((r) => setImmediate(r));
  }
}
/** Only the guidance side (progress and its tips) and the HUD line: cheap, for long waits. */
function wait(sec, dt = 0.1) { for (let i = 0, n = Math.round(sec / dt); i < n; i++) { game.time += dt; PR.update(dt, game); hud.tick(dt); } }
const place = (x, z) => { p.teleport(x, physics.groundAt(x, z, 9999).y + 0.05, z, 0); p.iframe = 0; };
const st = () => game.state;
const PID = Object.fromEntries(POIS.map((P) => [P.id, P]));
const inR = (r) => POIS.filter((P) => P.region === r);
const done = (...ids) => { for (const id of ids) st().pois[id] = { d: true, c: true, o: true, r: 0 }; };
const fresh = (level = 1) => { game.newGame(1, '', { mode: 'open' }); game.mode = 'play'; game.interior = null; st().ripen = level; st().essence = 0; PR._goal = null; PR._goalT = 0; };
/** The goal chosen from scratch at this spot (no memory of the last one). */
const goalAt = (x, z) => { if (x != null) place(x, z); PR._goal = null; PR._goalT = 0; return PR.nextGoal(); };
const show = (G) => (G ? `${G.kind} ${G.id} "${G.text}"` : 'null');

// ================================================================ 1. fresh start
section('새 게임: 다음 할 일');
fresh();
const START = { x: p.pos.x, z: p.pos.z };
await tick(3);
{
  const G = PR.nextGoal();
  console.log('  ' + show(G));
  ok(G && G.kind === 'poi' && ['chest01', 'vista01'].includes(G.id), 'fresh start: chest01 or vista01 — ' + show(G));
  ok(['kind', 'text', 'x', 'z', 'id'].every((k) => G[k] !== undefined) && Number.isFinite(G.x) && Number.isFinite(G.z), 'shape {kind, text, x, z, id}');
  ok(hud.quest[0] === '목표' && /^<div class="[^"]*">다음: [^<]+( · <span>[^<]+<\/span>)+<\/div>/.test(hud.quest[1]) && hud.quest[1].split('</div>')[0].replace(/<[^>]+>/g, '') === '다음: ' + G.text, 'first tracker line within 3 s: ' + hud.quest[1].slice(0, 90));
  ok(/보스 0\/4/.test(hud.quest[1]) && /봉화 0\/5/.test(hud.quest[1]) && /최종 던전: 보스 3체 필요/.test(hud.quest[1]), 'the main objectives stay below it');
  const M = hud.markers.next;
  ok(M && M.icon === '◇' && M.x === G.x && M.z === G.z && /^다음/.test(M.label), 'one compass marker ◇ on the goal: ' + JSON.stringify(M));
}

// ================================================================ 2. the table
section('다음 할 일 표(레벨 1 · 3 · 5 · 8 · 12)');
{
  // level 1, from anywhere on the island: never a place above level 2, never a boss, never a glide-only chest while others are left
  fresh(1);
  const bad = [], kinds = {};
  for (let x = -900; x <= 900; x += 60) for (let z = -900; z <= 900; z += 60) {
    if (height(x, z) < 1) continue;
    p.pos.set(x, height(x, z), z); PR._goal = null; PR._goalT = 0;
    const G = PR.nextGoal();
    kinds[G?.kind] = (kinds[G?.kind] || 0) + 1;
    if (!G || G.kind === 'boss' || ['vista10', 'vista11', 'chest15'].includes(G.id) || (G.kind === 'poi' && PID[G.id].level > 1 + GOAL.poiL) || (G.kind === 'region' && PR.regionLevel(+G.id.slice(7)) > 1 + GOAL.regionL)) bad.push(`(${x}, ${z}) ${show(G)}`);
  }
  console.log('  레벨 1, 섬 전체 60 m 격자:', JSON.stringify(kinds));
  ok(bad.length === 0, 'level 1 anywhere: nothing too hard, no boss — ' + bad.slice(0, 3).join(' | '));

  // nearby places cleared: the village of this region
  fresh(1);
  done(...POIS.filter((P) => Math.hypot(P.x - START.x, P.z - START.z) <= GOAL.near).map((P) => P.id));
  let G = goalAt(START.x, START.z);
  ok(G.kind === 'village' && G.id === 'binul' && /빈울/.test(G.text), 'near places cleared: 빈울 — ' + show(G));
  ok(restSitesSystem.site('binul') && Math.hypot(G.x - restSitesSystem.site('binul').x, G.z - restSitesSystem.site('binul').z) < 1, 'the village goal points at its hearth, where arriving counts as a visit');
  // the village found: places a little further
  restSitesSystem.discover?.('binul', true); if (!restSitesSystem.isUnlocked('binul')) (st().rest.visited || (st().rest.visited = [])).push('binul');
  G = goalAt(START.x, START.z);
  ok(G.kind === 'poi' && PID[G.id].level <= 2 && Math.hypot(G.x - START.x, G.z - START.z) <= GOAL.far, 'village found: a place within 500 m — ' + show(G));

  // level-ready beats everything
  st().essence = levelNeed(1);
  G = goalAt(START.x, START.z);
  ok(G.kind === 'rest' && G.id === 'first', 'enough XP: rest at the nearest lit site — ' + show(G));
  st().essence = 0;

  // level 3, region 0: still region 0 places, never above level 4
  fresh(3);
  G = goalAt(START.x, START.z);
  ok(G.kind === 'poi' && PID[G.id].level <= 4 && PID[G.id].region === 0, 'level 3 — ' + show(G));

  // level 5 with region 0 cleared: the boss of region 0
  fresh(5);
  done(...inR(0).map((P) => P.id));
  st().rest.visited.push('binul');
  // (places of other regions inside the 500 m circle count as "nearby" too)
  const inside = POIS.filter((P) => P.region !== 0 && P.level <= 6 && Math.hypot(P.x - START.x, P.z - START.z) <= GOAL.far).map((P) => P.id);
  if (inside.length) console.log('  500 m 안의 다른 지역 장소:', inside.join(', '));
  done(...inside);
  G = goalAt(START.x, START.z);
  ok(G.kind === 'boss' && G.id === 'scale' && /권장 레벨 5/.test(G.text), 'level 5, region 0 cleared: 저울 — ' + show(G));
  const C = B.challengePos('scale');
  ok(Math.hypot(G.x - C.x, G.z - C.z) < 1, 'the marker is on the boss challenge spot');
  st().ripen = 3; G = goalAt(START.x, START.z);
  ok(G.kind !== 'boss', 'level 3 is not sent to the level 5 boss — ' + show(G));
  st().ripen = 4; G = goalAt(START.x, START.z);
  ok(G.kind === 'boss' && G.id === 'scale', 'level 4 (one below) is — ' + show(G));
  // a boss put off: from two levels above it comes before places beyond 250 m, never before the ones right here
  { const keep = JSON.stringify(st().pois), farP = POIS.find((P) => { const d = Math.hypot(P.x - START.x, P.z - START.z); return P.region === 0 && P.level <= 6 && !P.glide && d > GOAL.near && d <= GOAL.far; }), nearP = POIS.find((P) => P.level <= 6 && Math.hypot(P.x - START.x, P.z - START.z) <= GOAL.near);
    delete st().pois[farP.id];
    st().ripen = 6; G = goalAt(START.x, START.z); ok(G.id === farP.id, 'level 6: a place 250–500 m away still comes first — ' + show(G));
    st().ripen = 5 + GOAL.lateL; G = goalAt(START.x, START.z); ok(G.id === 'scale', `level ${5 + GOAL.lateL}: the boss put off comes first — ` + show(G));
    delete st().pois[nearP.id]; G = goalAt(START.x, START.z); ok(G.id === nearP.id, 'but a place within 250 m is still first — ' + show(G));
    st().pois = JSON.parse(keep); }
  // boss down: the beacon of a region within reach, on foot first
  st().ripen = 5; st().progress.bosses.scale = 1;
  G = goalAt(START.x, START.z);
  ok(G.kind === 'beacon' && G.id === 'beacon.1' && !/활공/.test(G.text), '저울 down: beacon 1 — ' + show(G));
  st().flags['beacon.1'] = true;
  G = goalAt(START.x, START.z);
  ok(G.kind === 'region' && G.id === 'region.1', 'the coast (4) not seen yet: before a beacon in a harder region (7) — ' + show(G));
  st().progress.regions = [0, 1];
  G = goalAt(START.x, START.z);
  ok(G.kind === 'region' && G.id === 'region.1', 'only its edge touched (village lamp dark, no place done): still the coast — ' + show(G));
  st().rest.visited.push('yeommak');
  G = goalAt(START.x, START.z);
  ok(G.kind === 'region' && G.id === 'region.2' && /^새 지역에 가 본다/.test(G.text), 'then the next region (7): its village before the far beacon that stands in it — ' + show(G));
  st().rest.visited.push('smithy'); st().progress.regions = [0, 1, 2];
  G = goalAt(START.x, START.z);
  ok(G.kind === 'beacon' && G.id === 'beacon.3' && / · 권장 레벨 7/.test(G.text), 'then beacon 3 (beacon 2 is nearer in level but can only be glided to), with its level — ' + show(G));
  for (const n of [1, 3, 4]) st().flags['beacon.' + n] = true;
  st().ripen = 12; st().progress.bosses.neulbom = 1; st().progress.regions = [0, 1, 2, 3, 4]; st().rest.visited.push('moss', 'icecamp');
  done(...POIS.map((P) => P.id));
  G = goalAt(START.x, START.z);
  ok(G.kind === 'beacon' && ['beacon.2', 'beacon.5'].includes(G.id) && /활공으로 닿는다$/.test(G.text), 'beacons 2 and 5 come last and say how: ' + show(G));

  // level 8: a new region when the first is finished
  fresh(8);
  done(...POIS.filter((P) => P.region <= 1).map((P) => P.id));
  for (const n of [1, 2, 3, 4, 5]) st().flags['beacon.' + n] = true;
  st().progress.bosses.scale = 1;
  for (const s of ['binul', 'yeommak']) st().rest.visited.push(s);
  G = goalAt(START.x, START.z);
  if (G.kind === 'poi') { done(...POIS.filter((P) => Math.hypot(P.x - START.x, P.z - START.z) <= GOAL.far).map((P) => P.id)); G = goalAt(START.x, START.z); }
  ok(G.kind === 'region' && G.id === 'region.1' && G.text.includes(REGIONS[1].name), 'level 8, region 0 done: the lowest unvisited region — ' + show(G));
  // the start of region 1 at level 8
  st().progress.regions.push(1);
  place(640, 760); ok(regionAt(640, 760) === 1, 'standing in region 1');
  G = goalAt();
  ok(G.kind === 'boss' && G.id === 'neulbom', 'level 8 in region 1, all cleared: 늘봄 (recommended 9) — ' + show(G));

  // level 12: never above 13 while something is left at or under it
  fresh(12);
  let over = 0, n = 0;
  for (let x = -840; x <= 840; x += 120) for (let z = -840; z <= 840; z += 120) { if (height(x, z) < 1) continue; p.pos.set(x, height(x, z), z); PR._goal = null; PR._goalT = 0; const g = PR.nextGoal(); n++; if (!g || (g.kind === 'poi' && PID[g.id].level > 13) || (g.kind === 'boss' && BOSSES[g.id].open.level > 13)) over++; }
  ok(n > 60 && over === 0, `level 12 from ${n} spots: every goal is within reach (${over} over)`);
}

// ================================================================ 3. a whole playthrough of goals
section('목표만 따라간 한 판');
{
  fresh(1); place(START.x, START.z);
  const chain = [], hard = [];
  // XP as the game pays it: places × POI_RULES.xpMul with the tier bonus, their guards, bosses, beacons, and three field kills on the way to each goal
  const killXp = (k, r) => scaleStats(ENEMIES[k], r, 0, 1, 1, true).essence || 0;
  let guard = 0, last = null, same = 0;
  while (guard++ < 400) {
    PR._goalT = 0;
    const G = PR.nextGoal();
    if (!G) break;
    const key = G.kind + ':' + G.id; same = key === last ? same + 1 : 0; last = key;
    if (same > 2) { ok(false, 'stuck on a goal that is done: ' + show(G)); break; }
    chain.push([st().ripen, G]);
    const lv = G.kind === 'poi' ? PID[G.id].level : G.kind === 'boss' ? BOSSES[G.id].open.level : 0;
    if (lv > st().ripen + 1) hard.push(`Lv${st().ripen} → ${G.id} (${lv})`);
    if (G.kind !== 'boss' || G.id !== 'root') place(G.x, G.z);
    const r = regionAt(G.x, G.z); if (!st().progress.regions.includes(r)) st().progress.regions.push(r);
    if (G.kind !== 'rest') st().essence += 3 * killXp('chaff', r);
    if (G.kind === 'poi') { const P = PID[G.id]; done(G.id); st().essence += poiPayout(P, PR.tier(), true).xp + (P.guard || P.foes || P.boss?.adds || []).reduce((a, [k, c]) => a + c * killXp(k, P.region), 0); }
    else if (G.kind === 'village') st().rest.visited.push({ binul: 'binul', yeommak: 'yeommak', soeul: 'smithy', iki: 'moss', bingmak: 'icecamp' }[G.id]);
    else if (G.kind === 'boss') { st().progress.bosses[G.id] = 1; st().essence += OPEN_BOSS_XP[G.id]; }
    else if (G.kind === 'beacon') { st().flags[G.id] = true; st().essence += BEACON_OPEN_REWARD.xp; }
    else if (G.kind === 'region') st().progress.regions.includes(+G.id.slice(7)) || st().progress.regions.push(+G.id.slice(7));
    else if (G.kind === 'rest') { if (!st().rest.visited.includes(G.id)) st().rest.visited.push(G.id); while (st().essence >= PR.xpNeed()) { st().essence -= PR.xpNeed(); st().ripen++; } }
  }
  const short = chain.map(([L, G]) => `${L}:${G.kind === 'poi' ? G.id : G.kind === 'rest' ? '쉼' : G.kind + ' ' + G.id}`);
  console.log(`  ${chain.length}단계. 처음 30: ${short.slice(0, 30).join(' → ')}`);
  console.log(`  보스 순서: ${chain.filter(([, G]) => G.kind === 'boss').map(([L, G]) => `${G.id}(Lv${L})`).join(' → ')}`);
  ok(PR.nextGoal() === null && PR.bossesDown() === 4 && PR.beaconsLit() === 5 && POIS.every((P) => st().pois[P.id]?.c), 'following the goals finishes the island, then there is no goal');
  ok(chain.filter(([, G]) => G.kind === 'boss').map(([, G]) => G.id).join() === MAIN_BOSSES.join(), 'bosses come in the intended order');
  ok(chain.filter(([, G]) => G.kind === 'boss').every(([L, G]) => L - BOSSES[G.id].open.level <= 3 && L >= BOSSES[G.id].open.level - 1), 'and near their recommended level');
  ok(hard.length <= chain.length * 0.1, `goals above the level + 1: ${hard.length}/${chain.length} ${hard.slice(0, 4).join(', ')}`);
  ok(!chain.slice(0, 12).some(([L, G]) => ['vista10', 'vista11', 'chest15'].includes(G.id) || G.kind === 'boss'), 'first twelve steps hold no boss and no far cliff');
}

// ================================================================ 3b. level-up guidance does not walk the player back
section('레벨 업 안내: 되돌아가게 하지 않는다');
{
  const FIRST = restSitesSystem.site('first'), BINUL = restSitesSystem.site('binul');
  const dTo = (S) => Math.hypot(S.x - p.pos.x, S.z - p.pos.z);
  // where a player was sent back 234 m although the village hearth stood 104 m ahead
  fresh(2); done('chest01', 'vista01'); st().essence = levelNeed(2);
  let G = goalAt(-456, 517);
  ok(dTo(FIRST) > 200 && G.kind === 'rest' && G.id === 'binul' && G.x === BINUL.x && /마을 쉼터에서 레벨을 올린다 \(빈울\)/.test(G.text), `(-456, 517), 빈울 ${dTo(BINUL).toFixed(0)} m ahead, the lit lamp ${dTo(FIRST).toFixed(0)} m behind: the village rest site, and it says so — ` + show(G));
  // walking there: it lights up on the way and stays the goal until the level is taken
  { const ids = []; for (let i = 0; i <= 20; i++) { p.pos.set(-456 + (BINUL.x + 456) * i / 20, 5, 517 + (BINUL.z - 517) * i / 20); if (dTo(BINUL) < 28 && !st().rest.visited.includes('binul')) st().rest.visited.push('binul'); wait(1); ids.push(PR.nextGoal().id); }
    ok(ids.every((id) => id === 'binul') && /^쉼터에서 레벨을 올린다/.test(PR.nextGoal().text), 'the same goal all the way, plain words once it is lit — ' + show(PR.nextGoal()));
    st().essence = 0; st().ripen = 3; wait(0.1); ok(PR.nextGoal().kind !== 'rest', 'level taken: on to something else — ' + show(PR.nextGoal())); }
  // one level ready, the lit lamp 215 m behind, a ruin ahead: go on. Two: the same. Three: go and rest, by the map
  const many = (n) => { let x = 0; for (let i = 0; i < n; i++) x += levelNeed((st().ripen || 1) + i); return x; };
  fresh(1); done('chest01'); st().essence = levelNeed(1);
  G = goalAt(-131, 473); const D = dTo(FIRST).toFixed(0);
  ok(dTo(FIRST) > REST.near && G.kind === 'poi', `one level ready ${D} m from the lamp: the present goal stays — ` + show(G));
  st().essence = many(2); G = goalAt(); ok(G.kind === 'poi', 'two, with a place close by: that first — ' + show(G));
  st().essence = many(3); G = PR.nextGoal();
  ok(G.kind === 'rest' && G.id === 'first' && /지도\(M\)에서 누르면 바로 간다$/.test(G.text), 'the third level ready: rest, and the map takes the player there — ' + show(G));
  // a new site far ahead: it is the goal, and the line says that the lit one is a click away on the map; not once it is close
  { const pp = [p.pos.x, p.pos.z]; done('chest01', 'chest03', 'ruin01'); G = goalAt(-164, 760); const far = dTo(BINUL), t1 = G; G = goalAt(-420, 560); ok(far > REST.fresh && t1.id === 'binul' && /^마을 쉼터에서 레벨을 올린다 \(빈울\) · 켜진 쉼터\(첫 흰 등\)는 지도\(M\)에서 바로 간다$/.test(t1.text) && G.id === 'binul' && !/지도/.test(G.text), `빈울 ${far.toFixed(0)} m ahead with three levels ready: ` + show(t1) + ' · close: ' + show(G)); delete st().pois.chest03; delete st().pois.ruin01; p.pos.set(pp[0], 5, pp[1]); G = goalAt(); }
  { const B0 = game.input.bindings.map; game.input.bindings.map = ['KeyN']; G = goalAt(); ok(/지도\(N\)/.test(G.text), 'the key follows rebinding'); game.input.bindings.map = []; G = goalAt(); ok(/· 지도에서 누르면/.test(G.text), 'no key bound: no empty brackets'); game.input.bindings.map = B0; }
  // two levels ready and nothing to do around here: rest, unless the lamp lies on the way (then once it is near)
  { fresh(1); done(...POIS.filter((P) => P.level <= 2).map((P) => P.id)); st().rest.visited.push('binul'); st().essence = many(2);
    const A = BEACONS.find((q) => q.n === 1), ux = (FIRST.x - A.x) / Math.hypot(FIRST.x - A.x, FIRST.z - A.z), uz = (FIRST.z - A.z) / Math.hypot(FIRST.x - A.x, FIRST.z - A.z);
    G = goalAt(A.x + ux * 40, A.z + uz * 40); const d1 = dTo(FIRST); ok(d1 > REST.near && G.kind === 'rest', `nothing near but a beacon, the lamp ${d1.toFixed(0)} m behind: rest — ` + show(G));
    G = goalAt(FIRST.x + ux * 230, FIRST.z + uz * 230); const k1 = G.kind; G = goalAt(FIRST.x + ux * 140, FIRST.z + uz * 140); ok(k1 === 'beacon' && G.kind === 'rest' && G.id === 'first', `the lamp on the way to it: ${k1} at 230 m, ${G.kind} at 140 m`);
    st().essence = many(3); PR._goal = null; G = goalAt(FIRST.x + ux * 230, FIRST.z + uz * 230); const k3 = G.kind; G = goalAt(FIRST.x + ux * 140, FIRST.z + uz * 140); ok(k3 === 'beacon' && G.kind === 'rest', `three levels ready change nothing about that: ${k3} at 230 m, ${G.kind} at 140 m`); }
  // on the way to a village (it has a rest site too) the lamp 145 m behind does not turn the player round; three levels ready do
  { fresh(1); done('chest01', 'ruin01'); st().essence = many(2); G = goalAt(-175, 444); const d1 = dTo(FIRST), t1 = show(G), k1 = G.kind; st().essence = many(3); G = PR.nextGoal();
    ok(d1 < REST.near && k1 === 'village' && G.kind === 'rest' && G.id === 'first', `(-175, 444), two levels ready ${d1.toFixed(0)} m from the lamp: ${t1} · three: ` + show(G)); }
  // the way the map does it really is open from the field
  ok(typeof restSitesSystem.fastTravel === 'function' && restSitesSystem.isUnlocked('first') && restSitesSystem.isVisited('first') && !restSitesSystem.isUnlocked('gate'), 'a lit site can be travelled to, an unlit one cannot');
  // near the lamp one level is enough, and there is nothing to say about the map
  fresh(1); st().essence = levelNeed(1); G = goalAt(START.x + 60, START.z);
  ok(G.kind === 'rest' && G.id === 'first' && !/지도/.test(G.text), 'one level ready near the lamp: rest — ' + show(G));
  // ... but not in the middle of something: a place closer than the lamp and within 80 m comes first
  { const C1 = PID.chest01, k = 60 / Math.hypot(FIRST.x - C1.x, FIRST.z - C1.z); G = goalAt(C1.x + (FIRST.x - C1.x) * k, C1.z + (FIRST.z - C1.z) * k);
    ok(dTo(FIRST) < REST.near && G.id === 'chest01', `60 m from the chest, the lamp ${dTo(FIRST).toFixed(0)} m behind: the chest first — ` + show(G)); }
  // nothing else to do: rest, however far
  fresh(1); done(...POIS.map((P) => P.id)); for (let b = 1; b <= 5; b++) st().flags['beacon.' + b] = true; for (const id of MAIN_BOSSES) st().progress.bosses[id] = 1; st().progress.regions = [0, 1, 2, 3, 4, 5]; st().rest.visited = ['first', 'binul', 'yeommak', 'smithy', 'moss', 'icecamp'];
  st().essence = levelNeed(1); G = goalAt(-700, 300);
  ok(G?.kind === 'rest', 'nothing else left: rest at any distance — ' + show(G));
  // an unlit site of a region far above the player is never offered
  fresh(1); done('chest01'); st().essence = many(3); { const E = restSitesSystem.site('endfire'); G = goalAt(E.x + 20, E.z + 30); ok(G.id !== 'endfire', 'the unlit hut in the level 16 region is not the place to level up — ' + show(G)); }
  // turned their back on it: the goal lets go
  fresh(1); st().essence = levelNeed(1); G = goalAt(START.x + 60, START.z); { const k0 = G.kind; p.pos.set(FIRST.x + REST.near + REST.keep + 25, 5, FIRST.z + 90); PR._goalT = 0; G = PR.nextGoal(); ok(k0 === 'rest' && G.kind !== 'rest', 'walked on instead: back to the other goals — ' + show(G)); }

  // three levels ready and the lamp was the goal, but the player walks on into the village: its rest site takes over (once, 40 m nearer), unlit and lit
  { fresh(1); done('chest01'); st().essence = many(3); G = goalAt(-330, 420); const k0 = G.id, seq = []; for (let i = 0; i <= 40; i++) { p.pos.set(-330 + (BINUL.x + 330) * i / 40, 5, 420 + (BINUL.z - 420) * i / 40); if (dTo(BINUL) < 28 && !st().rest.visited.includes('binul')) st().rest.visited.push('binul'); PR._goalT = 0; G = PR.nextGoal(); if (seq[seq.length - 1] !== G.id) seq.push(G.id); if (G.id === 'first') ok(dTo(FIRST) <= dTo(BINUL) + REST.swap + 12, `still the lamp ${dTo(FIRST).toFixed(0)} m behind with the village ${dTo(BINUL).toFixed(0)} m ahead`); }
    ok(k0 === 'first' && seq.join() === 'first,binul' && st().rest.visited.includes('binul') && G.id === 'binul', 'walking away from the lamp into the village: ' + seq.join(' → '));
    // both lit, walking back: the same the other way round
    p.pos.set(FIRST.x - 60, 5, FIRST.z + 40); PR._goalT = 0; ok(PR.nextGoal().id === 'first', 'and back at the lamp: the lamp'); }
  // what a rest is weighed against is the goal the player follows, not the one that would be picked from scratch: 228 m before the village the lamp behind does not call
  { fresh(2); done('chest01'); p.pos.set(-400, 5, 400); const C0 = PR._goalCtx(game), v = PR._villageOf(C0.region); PR._goal = PR._goalVillage(v, PR._villageSite(C0, v)); st().essence = many(2); PR._goalT = 0; const kept = PR.nextGoal();
    ok(kept.kind === 'village' && dTo(FIRST) < REST.near && goalAt(-400, 400).kind === 'rest', `on the way to 빈울 with two levels ready, the lamp ${dTo(FIRST).toFixed(0)} m behind: ` + show(kept) + ' (from scratch: ' + show(PR.nextGoal()) + ')'); }

  // the last steps to a village: a place further away does not turn the player round
  fresh(2); G = goalAt(BINUL.x + 70, BINUL.z - 40); { const near = POIS.filter((P) => P.level <= 3 && Math.hypot(P.x - p.pos.x, P.z - p.pos.z) <= GOAL.near); ok(near.length > 0 && G.kind === 'village' && G.id === 'binul', `빈울 ${dTo(BINUL).toFixed(0)} m ahead, ${near.length} places further off: the village — ` + show(G)); }
  // levels come faster than the walk to the boss: three levels late he goes before the places around the player, two late he does not
  fresh(BOSSES.scale.open.level + 3); G = goalAt(START.x, START.z); { const G2 = (fresh(BOSSES.scale.open.level + 2), goalAt(START.x, START.z)); ok(G.kind === 'boss' && G.id === 'scale' && G2.kind === 'poi', 'a boss three levels overdue: ' + show(G) + ' · two: ' + show(G2)); }

  // a straight-line walker follows the goal of the moment, 13 m (2 s) at a time, for 15 minutes from a new game; something to fight every 90 m or so.
  // The same walker with the old rule (any level ready: the nearest lit site, always) spends 35 % of the way on it, a walking bot in the real game 33 %.
  const killXp = (k, r) => scaleStats(ENEMIES[k], r, 0, 1, 1, true).essence || 0, VS = { binul: 'binul', yeommak: 'yeommak', soeul: 'smithy', iki: 'moss', bingmak: 'icecamp' };
  const walk = (seed) => {
    fresh(1); place(START.x, START.z);
    let q = seed * 7919 + 13, back = 0, all = 0, t = 0, trips = 0; const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647; for (let i = 0; i < 9; i++) rnd();
    while (t < 900) {
      PR._goalT = 0; st().playTime = t; const g = PR.nextGoal(); if (!g) break;
      const rest = g.kind === 'rest', d = Math.hypot(g.x - p.pos.x, g.z - p.pos.z);
      if (d > 13) {
        p.pos.x += (g.x - p.pos.x) * 13 / d; p.pos.z += (g.z - p.pos.z) * 13 / d; all += 13; t += 2; if (rest && restSitesSystem.isUnlocked(g.id)) back += 13;
        const r = regionAt(p.pos.x, p.pos.z); if (r >= 0 && !st().progress.regions.includes(r)) st().progress.regions.push(r);
        if (rnd() < 13 / 90) { st().essence += killXp('chaff', Math.max(0, r)); t += 6; }
        for (const S of [FIRST, BINUL, restSitesSystem.site('gate')]) if (!st().rest.visited.includes(S.id) && dTo(S) < 28) st().rest.visited.push(S.id);
        continue;
      }
      p.pos.set(g.x, 5, g.z); t += 8;
      if (rest || g.kind === 'village') { const id = rest ? g.id : VS[g.id]; if (!st().rest.visited.includes(id)) st().rest.visited.push(id); }
      if (rest) { while (st().essence >= PR.xpNeed()) { st().essence -= PR.xpNeed(); st().ripen++; } trips++; }
      else if (g.kind === 'poi') { const P = PID[g.id]; done(g.id); t += P.type === 'vista' ? 0 : 30; st().essence += poiPayout(P, PR.tier(), true).xp + (P.guard || P.foes || P.boss?.adds || []).reduce((a, [k, c]) => a + c * killXp(k, P.region), 0); }
      else if (g.kind === 'boss') { st().progress.bosses[g.id] = 1; t += 90; st().essence += OPEN_BOSS_XP[g.id]; }
      else if (g.kind === 'beacon') { st().flags[g.id] = true; st().essence += BEACON_OPEN_REWARD.xp; }
    }
    return { back: back / all * 100, lv: st().ripen, trips, poi: Object.values(st().pois).filter((s) => s.c).length };
  };
  const W = Array.from({ length: 12 }, (_, i) => walk(i + 1)), avg = (f) => W.reduce((a, r) => a + f(r), 0) / W.length;
  console.log(`  새 게임 15분, 목표만 따라 걷기 ${W.length}번: 켜진 쉼터로 되돌아간 길 평균 ${avg((r) => r.back).toFixed(1)}% (가장 많이 ${Math.max(...W.map((r) => r.back)).toFixed(1)}%), 쉼 ${avg((r) => r.trips).toFixed(1)}번, 끝낸 장소 ${avg((r) => r.poi).toFixed(1)}곳, 레벨 ${avg((r) => r.lv).toFixed(1)}`);
  ok(avg((r) => r.back) < 12 && W.every((r) => r.back < 20), `under 12 % of the way leads back to a lit rest site (${avg((r) => r.back).toFixed(1)} %)`);
  ok(avg((r) => r.lv) >= 4.5 && W.every((r) => r.lv >= 4), `and the levels keep up: ${avg((r) => r.lv).toFixed(1)}`);
}

// ================================================================ 3c. two deaths at one place
section('같은 자리에서 두 번 쓰러지면 잠시 미뤄 둔다');
{
  const die = (x, z) => { p.pos.set(x, 5, z); events.emit('player:death', { pos: p.pos.clone() }); };
  const B1 = PID.boss01, setup = (L = 6) => { fresh(L); st().playTime = 1000; done(...POIS.filter((P) => P.id !== 'boss01' && Math.hypot(P.x - B1.x, P.z - B1.z) < 400).map((P) => P.id)); st().rest.visited.push('binul'); };
  setup(); let G = goalAt(B1.x + 90, B1.z);
  ok(G.id === 'boss01', 'the hidden boss at its level — ' + show(G));
  setup(5); G = goalAt(B1.x + 90, B1.z); ok(G.id !== 'boss01', 'two levels below it: something else — ' + show(G)); setup();
  die(B1.x + 12, B1.z + 5); G = goalAt(B1.x + 90, B1.z); ok(G.id === 'boss01', 'one death: try again');
  die(B1.x - 20, B1.z); p.pos.set(B1.x + 90, 5, B1.z); G = PR.nextGoal();
  ok(G && G.id !== 'boss01' && (G.kind !== 'poi' || PID[G.id].level <= 8), 'two deaths: another goal at once, one within reach — ' + show(G));
  { let same = 0; for (let i = 0; i < 40; i++) { wait(1); if (PR.nextGoal().id === 'boss01') same++; } ok(same === 0, 'and it stays that way while the player stands there'); }
  // until: a level, a weapon upgrade, or ten minutes
  const two = () => { setup(); die(B1.x, B1.z); die(B1.x, B1.z); };
  two(); ok(goalAt(B1.x + 90, B1.z).id !== 'boss01', 'set aside'); st().ripen++; ok(goalAt().id === 'boss01', 'a level later it is back');
  two(); events.emit('weapon:upgrade', { idx: 0, id: 'pipe', lv: 1 }); ok(goalAt(B1.x + 90, B1.z).id === 'boss01', 'after a weapon upgrade too');
  st().progress.setbacks = { a: { n: 2, lv: 1, t: 0 }, b: { n: 2, lv: 1, t: 0, way: 2 } }; events.emit('weapon:upgrade', { idx: 0, id: 'pipe', lv: 1 }); ok(!st().progress.setbacks.a && st().progress.setbacks.b?.way === 2, 'but it does not open a way: what was put off for want of one stays'); st().progress.setbacks = {};
  two(); st().playTime += SETBACK.sec - 5; ok(goalAt(B1.x + 90, B1.z).id !== 'boss01', 'not before ten minutes'); st().playTime += 10; ok(goalAt().id === 'boss01', 'and after ten minutes');
  die(B1.x, B1.z); ok(goalAt(B1.x + 90, B1.z).id === 'boss01', 'an old count starts over');
  // deaths elsewhere are not counted here, two different places are not one
  setup(); die(B1.x, B1.z); die(START.x, START.z); ok(goalAt(B1.x + 90, B1.z).id === 'boss01', 'one death here, one far away: still a goal');
  // nothing else is suitable: it may stay
  fresh(1); done(...POIS.filter((P) => P.id !== 'chest01').map((P) => P.id)); for (let b = 1; b <= 5; b++) st().flags['beacon.' + b] = true; st().rest.visited.push('binul'); st().progress.regions = [0, 1, 2, 3, 4, 5];
  die(PID.chest01.x, PID.chest01.z); die(PID.chest01.x, PID.chest01.z); G = goalAt(START.x, START.z); ok(G?.id === 'chest01', 'the only thing left at this level stays — ' + show(G));
  // a main boss: by its arena
  fresh(5); done(...POIS.filter((P) => P.level <= 6).map((P) => P.id)); st().rest.visited.push('binul'); G = goalAt(START.x, START.z); ok(G.id === 'scale', 'the boss of the region — ' + show(G));
  const A0 = B.arenaOf('scale'); die(A0.x + 3, A0.z); PR.nextGoal(); die(A0.x, A0.z + 6); G = goalAt(START.x, START.z); ok(G && G.id !== 'scale', 'two deaths in its arena: something else — ' + show(G));
  // killed in the arena while something else was the goal: the fight says whose place it is (instances are named 'boss.scale')
  { const pk = JSON.stringify(st().pois); fresh(5); PR._goal = null; B.active = B.bosses.scale; ok(B.active.id === 'boss.scale', 'a real boss instance'); die(A0.x + 3, A0.z); die(A0.x, A0.z + 6); B.active = null; ok(st().progress.setbacks?.scale?.n === 2 && Object.keys(st().progress.setbacks).join() === 'scale', 'two deaths in a boss fight count for the boss — ' + JSON.stringify(st().progress.setbacks));
    st().pois = JSON.parse(pk); st().rest.visited.push('binul'); G = goalAt(START.x, START.z); ok(G && G.id !== 'scale', 'and he waits — ' + show(G)); }
  // saved with the game; a save without it, or with rubbish in it, loads
  const sv = JSON.parse(JSON.stringify(st())); game.loadState(JSON.parse(JSON.stringify(sv))); game.mode = 'play'; ok(goalAt(START.x, START.z).id !== 'scale', 'kept in the save');
  for (const bad of [undefined, null, 7, [], { boss01: null, scale: 3 }]) { const o = JSON.parse(JSON.stringify(sv)); if (bad === undefined) delete o.progress.setbacks; else o.progress.setbacks = bad; game.loadState(o); game.mode = 'play'; ok(goalAt(START.x, START.z)?.id === 'scale' && typeof st().progress.setbacks === 'object', 'a save with setbacks ' + JSON.stringify(bad) + ' loads'); }
  // story: nothing is written
  const story = newState('', 'story'); game.loadState(story); game.mode = 'play'; die(B1.x, B1.z); die(B1.x, B1.z); ok(!st().progress?.setbacks, 'story: no record');
}

// ================================================================ 3d. the way on foot, not the straight line
section('거리는 걷는 길로 잰다');
/** the goal chosen from scratch here, with the ways on foot from this spot and from every lit site already measured */
const know = (x, z) => { place(x, z); PR._spotL = null; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); PR._goal = null; PR._goalT = 0; return PR.nextGoal(); };
{
  const { Wayfind } = await import('../src/systems/wayfind.js');
  const FIRST = restSitesSystem.site('first'), Y = new Wayfind();
  ok(Y.walk(START.x, START.z, START.x, START.z) === null, 'not measured yet: not known, not a guess');
  // processor time, not the clock on the wall: other programs on the machine must not turn this red. (the first slice makes the tables)
  Y.tick(0.1, { x: FIRST.x, z: FIRST.z }, [], null); const c0 = process.cpuUsage(); let slices = 0;
  while (!Y.at && slices < 1e5) { Y.tick(0.1, { x: FIRST.x, z: FIRST.z }, [], null); slices++; }
  const cu = process.cpuUsage(c0), each = (cu.user + cu.system) / 1000 / slices; ok(Y.at && slices > 10 && each < 2.5, `measured in small slices: ${slices} of ${each.toFixed(2)} ms processor time`);
  const far = POIS.map((P) => ({ P, s: Math.hypot(P.x - FIRST.x, P.z - FIRST.z), w: Y.walk(FIRST.x, FIRST.z, P.x, P.z) }));
  ok(far.every((q) => q.w >= q.s) && far.filter((q) => q.w === Infinity).every((q) => q.P.glide) && far.filter((q) => q.w === Infinity).length < 6, 'never shorter than the straight line, and every place without a way on foot is a gliding place: ' + far.filter((q) => q.w === Infinity).map((q) => q.P.id).join());
  ok([2, 5].every((n) => { const b = BEACONS.find((q) => q.n === n); return Y.walk(FIRST.x, FIRST.z, b.x, b.z) === Infinity; }), 'beacons 2 and 5 cannot be walked to');
  // the reported case: level 9, the first region finished, at the hidden boss
  fresh(9); done(...inR(0).map((P) => P.id)); st().rest.visited.push('binul', 'gate'); st().progress.bosses.scale = 1; for (const b of [1, 3]) st().flags['beacon.' + b] = true;
  let G = know(-592, 225); const by = (q) => PR._goalCtx(game).to(q.x, q.z).d;
  ok(G.id !== 'vista07' && by(PID.vista07) > GOAL.far, `the vista behind the ridge is ${Math.hypot(PID.vista07.x + 592, PID.vista07.z - 225).toFixed(0)} m away and ${by(PID.vista07).toFixed(0)} m to walk: not a near place — ` + show(G));
  // anywhere: a place "right here" is the one with the shortest walk, not the one nearest through a wall
  let n = 0, wrong = 0, other = 0; const ex = [];
  for (let i = 0; i < 48; i++) {
    const Q = POIS[(i * 17) % POIS.length], a = i * 2.4, x = Q.x + Math.sin(a) * 90, z = Q.z + Math.cos(a) * 90; if (height(x, z) < 1) continue;
    fresh(Math.min(20, Q.level + 2)); PR._restGoal0 = null; for (const id of MAIN_BOSSES) st().progress.bosses[id] = 1; st().progress.regions = [0, 1, 2, 3, 4, 5]; for (const s of ['binul', 'yeommak', 'smithy', 'moss', 'icecamp']) st().rest.visited.push(s);
    G = know(x, z); if (G.kind !== 'poi') continue; n++;
    const easy = POIS.filter((P) => !P.glide && P.level <= st().ripen + GOAL.poiL), w = Math.min(...easy.map(by)); if (by(G) > w + 1) { wrong++; ex.push(`${show(G)} ${by(G).toFixed(0)} > ${w.toFixed(0)}`); }
    const s = easy.sort((A, B2) => Math.hypot(A.x - x, A.z - z) - Math.hypot(B2.x - x, B2.z - z))[0]; if (s.id !== G.id && by(s) > by(G) + 20) other++;
  }
  ok(n > 20 && wrong === 0 && other > 0, `${n} spots: always the shortest walk (${other} times not the place nearest by the straight line) — ` + ex.slice(0, 3).join(' | '));
  // words for the way: only one of them, only when it is true
  const tail = (G2) => G2.text.split(' · ').slice(1).filter((t) => !/^권장|^쉼터와/.test(t)).join(' · ');
  fresh(7); done(...POIS.filter((P) => P.level <= 6).map((P) => P.id)); st().rest.visited.push('binul', 'flats', 'yeommak'); G = know(470, 640);
  ok(G.id === 'scale' && tail(G) === '지도(M)에서 첫 흰 등으로 가면 가깝다' && G.travel?.id === 'first' && !G.travel.vista && Math.hypot(FIRST.x - G.x, FIRST.z - G.z) < 60, `저울 ${Math.hypot(G.x - 470, G.z - 640).toFixed(0)} m away, the lit site next to him: ` + show(G));
  { const B0 = game.input.bindings.map; game.input.bindings.map = ['KeyN']; ok(/지도\(N\)에서/.test(know(470, 640).text), 'the key follows rebinding'); game.input.bindings.map = B0; }
  G = know(PID.chest01.x, PID.chest01.z); ok(G.id === 'scale' && !G.travel && !/지도/.test(G.text), 'close by: nothing about the map — ' + show(G));
  { const V = PID.vista07, near = PR._howTo(PR._goalCtx(game), PR._goalPoi(V)); place(V.x, V.z); const up = PR._howTo(PR._goalCtx(game), PR._goalPoi(V)); ok(/높은 곳$|돌아가는 길$|가깝다$/.test(near.text) && !/높은 곳|돌아가는/.test(up.text), 'a high place says so from below, not from the top: ' + near.text); }
  // a vista he has been to without looking around is a travel point itself: not 'look around at X, X brings you near'
  { const V = PID.vista06; st().pois.vista06 = { d: 1 }; know(-280, 345); const t = PR._howTo(PR._goalCtx(game), PR._goalPoi({ ...V, discovered: true })); ok(PR._spots(game).some((q) => q.id === 'vista06') && t.travel?.id === 'vista06' && /지도\(M\)에서 누르면 바로 간다$/.test(t.text), 'the vista itself is the travel point: ' + t.text); delete st().pois.vista06; PR._spotL = null; }
  // the words do not flicker at the edge
  { fresh(5); const C = PR._goalCtx(game), G0 = PR._mk('boss', 'x', 'x', '보스', { x: p.pos.x + 200, z: p.pos.z }); const fake = (foot) => ({ ...C, to: () => ({ d: foot, s: 200, foot, spot: null, via: Infinity, air: false }) });
    PR._tail = null; const seq = [310, 330, 310, 300, 330, 270, 310].map((f) => (/돌아가는 길$/.test(PR._howTo(fake(f), G0).text) ? 1 : 0)).join(''); ok(seq === '0111100', 'said at 1.6 times the straight line, kept down to 1.28 times: ' + seq); }
  // the marker of the village of the reported case is not hard-coded: walking ways come from the terrain of the day
  fresh(1); place(START.x, START.z);
}

// ================================================================ 3e. trying without getting closer, stuck in a pit
section('막힌 길');
{
  const go = (y) => { p.input.move.x = 0; p.input.move.y = y; }, foesOn = (n) => { game.sys.enemies.aggroCount = n; };
  fresh(3); PR._stuck = null; let G = know(START.x + 90, START.z + 40); const id0 = G.id; p.state = 'move';
  go(1); wait(50); ok(PR.nextGoal().id === id0, '50 s against a wall: still the same goal — ' + show(PR.nextGoal()));
  wait(13); G = PR.nextGoal(); ok(G && G.id !== id0 && st().progress.setbacks[id0]?.way === 1, 'after a minute of trying without coming closer: another one — ' + show(G));
  wait(20); ok(PR.nextGoal().id !== id0, 'and it does not come back at once'); st().playTime = (st().playTime || 0) + SETBACK.sec + 5; go(0); PR._goal = null; PR._goalT = 0; ok(PR.nextGoal().id === id0, 'ten minutes later it does');
  // given up for want of a way, not beaten: back after five minutes
  { fresh(3); PR._stuck = null; know(START.x + 90, START.z + 40); p.state = 'move'; go(1); wait(66); const s = st().progress.setbacks[id0], t0 = s.t; go(0); const off = (dt) => { st().playTime = t0 + dt; return PR._stale(s); }; ok(s.way === 1 && !off(SETBACK.way - 5) && off(SETBACK.way + 5) && !PR._stale({ n: 2, lv: 3, t: st().playTime - SETBACK.way - 5 }), 'set aside for want of a way: five minutes, beaten twice: ten'); }
  // a level does not find the way: a place set aside for want of a way stays so, the second time twice as long
  { fresh(3); PR._stuck = null; know(START.x + 90, START.z + 40); p.state = 'move'; go(1); wait(66); go(0); const s = st().progress.setbacks[id0]; st().ripen++; const kept = !PR._stale(s); st().playTime = s.t + SETBACK.way + 5; const back = PR._stale(s);
    PR._goal = PR._goalPoi(PID[id0]); PR._goalT = 1e9; PR._try = null; go(1); for (let i = 0; i < 64; i++) PR._tryTick(1, game); go(0); const q = st().progress.setbacks[id0]; const n = st().playTime; st().playTime = q.t + SETBACK.way + 5; const twice = !PR._stale(q); st().playTime = q.t + 2 * SETBACK.way + 5;
    ok(kept && back && q.way === 2 && twice && PR._stale(q), `no way: a level changes nothing, 5 minutes, then 10 (${kept} ${back} ${q.way} ${twice} ${n})`); }
  // moved away in one go (woke at a lamp, or travelled by the map): the walk back counts from there
  { fresh(3); const G0 = know(START.x + 90, START.z + 40); p.state = 'move'; go(1); const D = Math.hypot(START.x + 90 - G0.x, START.z + 40 - G0.z), K = 5, back = (i) => { const d = D * K * (1 - i / 80); const x = G0.x + (START.x + 90 - G0.x) / D * d, z = G0.z + (START.z + 40 - G0.z) / D * d; p.pos.set(x, height(x, z), z); };
    PR._try = null; PR._goal = PR._goalPoi(PID[id0]); PR._tryTick(0.5, game); const near = PR._try.s; let gone = false;
    for (let i = 0; i < 64 && !gone; i++) { back(i); PR._tryTick(1, game); gone = !!st().progress.setbacks?.[id0]; }
    ok(near < D + 1 && !gone, `woke ${Math.round(D * K)} m away and walks back for 64 s, still farther than before: the goal stays`); go(0); }
  // standing still, fighting, a trial, a window: not trying
  for (const [name, on, off] of [['standing still', () => go(0), () => {}], ['fighting', () => { go(1); foesOn(2); }, () => foesOn(0)], ['in a window', () => { go(1); game.ui.modalOpen = true; }, () => { game.ui.modalOpen = false; }]]) { fresh(3); know(START.x + 90, START.z + 40); p.state = 'move'; on(); wait(75); off(); ok(!st().progress.setbacks?.[id0], name + ' for 75 s is not trying'); }
  // at the foot of a cliff the way round is longer than the way he came: the goal stays, it does not take turns with the next one
  fresh(11); st().progress.bosses.scale = 1; done(...POIS.filter((P) => P.level <= 9).map((P) => P.id)); st().rest.visited.push('binul', 'moss'); know(-395, -150); PR._goal = PR._goalPoi(PID.vista07); go(1); let turns = 0, last = 'vista07', longest = 0;
  for (let i = 0; i < 25; i++) { const [x, z] = [[-435, -179], [-451, -134], [-444, -151], [-433, -195], [-449, -139]][i % 5]; p.pos.set(x, height(x, z), z); wait(2); longest = Math.max(longest, PR._way.walk(x, z, PID.vista07.x, PID.vista07.z) ?? 0); const N = PR.nextGoal(); if (N?.id !== last) { turns++; last = N?.id; } }
  ok(turns === 0 && longest > 250, `50 s along the foot of the ridge, up to ${Math.round(longest)} m to walk: one goal, ${turns} changes`); go(0);
  // coming closer resets it, also when only the way on foot gets shorter
  fresh(3); G = know(START.x + 90, START.z + 40); go(1); for (let i = 0; i < 9; i++) { wait(10); p.pos.x += (G.x - p.pos.x) * 0.12; p.pos.z += (G.z - p.pos.z) * 0.12; } ok(!st().progress.setbacks?.[id0], 'slow, but coming closer for 90 s: the goal stays');
  // at the place itself, but it cannot be finished (a tower whose top cannot be reached): two minutes of trying, then another one
  fresh(3); G = know(START.x + 90, START.z + 40); { const P = PID[id0], at = (i) => { const x = P.x + 12 + (i % 2) * 3, z = P.z; p.pos.set(x, height(x, z), z); }; at(0); PR._goal = PR._goalPoi(P); go(1); let i = 0; for (; i < 100; i += 2) { at(i / 2); wait(2); } const a = PR.nextGoal()?.id; for (; i < 130; i += 2) { at(i / 2); wait(2); }
    ok(a === id0 && st().progress.setbacks?.[id0]?.way === 1 && PR.nextGoal()?.id !== id0, '100 s beside the goal it stays, after two minutes of trying in vain another one — ' + show(PR.nextGoal())); go(0); }
  // no line by the straight line: in the air nothing is measured, the goal stays until he has landed; one that was picked blind is picked again
  { fresh(9); st().progress.bosses.scale = 1; const C1 = PID.chest01; done(...POIS.filter((P) => P.id !== 'chest01').map((P) => P.id)); st().rest.visited.push('binul'); const g0 = show(know(600, 500)); let turns = 0;
    for (let i = 0; i < 20; i++) { p.state = 'glide'; p.pos.set(C1.x + 80 - i * 6, C1.y + 60, C1.z); PR.update(0.5, game); if (show(PR.nextGoal()) !== g0) turns++; }
    ok(PR._way.walk(p.pos.x, p.pos.z, 0, 0) === null && turns === 0, `10 s in the air over land that is not measured yet, past an open chest: the goal stays — ${g0}, now ${show(PR.nextGoal())}`);
    p.state = 'idle'; p.pos.set(C1.x + 60, C1.y, C1.z); for (let i = 0; i < 12; i++) PR.update(0.5, game); ok(PR.nextGoal().id === 'chest01', 'landed: the place right here — ' + show(PR.nextGoal()));
    fresh(9); done(...inR(0).map((P) => P.id)); st().rest.visited.push('binul', 'gate'); st().progress.bosses.scale = 1; for (const b of [1, 3]) st().flags['beacon.' + b] = true;
    place(-592, 225); PR._goal = null; PR._goalT = 0; PR._way.at = null; PR._wayLeft = 0; const b0 = PR._pickGoal(game); PR._goal = b0; const blind = PR._blind; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); const b1 = PR._pickGoal(game);
    ok(b0.id === 'vista07' && blind && b1.id !== 'vista07', `picked before the way was known: ${show(b0)}; known: ${show(b1)}`); }
  // a pit with no way out: the pit of the gliding chest in the gorge
  // (measured as if no wind rose out of any pit: the terrain package may put one there, and then it is no trap)
  const PIT = PID.chest08, hint = () => cues.filter((c) => c.key === 'stuck'), { VENTS } = await import('../src/data/pois.js'), fin = PR._way._finish;
  const winds = (list) => { PR._way._finish = function () { const v = VENTS.splice(0); VENTS.push(...list); try { fin.call(this); } finally { VENTS.splice(0); VENTS.push(...v); } }; PR._way.at = null; };
  winds([]); fresh(9); done(...POIS.map((P) => P.id)); know(PIT.x, PIT.z); ok(PR._way.closed === true && PR._way.area < 45000, `chest08 stands in a pit of ${Math.round(PR._way.area)} m2 without a way out`);
  winds([{ x: PIT.x, z: PIT.z }]); know(PIT.x, PIT.z); ok(PR._way.closed === false, 'with a rising wind in it, it is not a trap'); winds([]); know(PIT.x, PIT.z);
  const roam = (sec, r = 14) => { for (let t = 0; t < sec; t += 1) { const a = t * 0.6, x = PIT.x + Math.sin(a) * r, z = PIT.z + Math.cos(a) * r; p.pos.set(x, height(x, z), z); wait(1); } };
  cues.length = 0; hud._cue = null; PR._stuck = null; go(1); roam(38); ok(hint().length === 0, 'nothing in the first 40 s'); roam(12);
  ok(hint().length === 1 && /지도\(M\)/.test(hint()[0].text) && /쉼터/.test(hint()[0].text), 'then one line: ' + hint()[0]?.text); roam(150); ok(hint().length === 1, 'not again in the next minutes');
  cues.length = 0; hud._cue = null; PR._stuck = null; delete st().pois.chest08; know(PIT.x, PIT.z); PR._goal = PR._goalPoi(PID.chest08); go(1); roam(70); ok(hint().length === 0 || PR._goal?.id !== 'chest08', 'the goal itself lies in the pit: there is business here');
  delete PR._way._finish; PR._way.at = null;
  // wedged in a crack, and the open field
  fresh(3); done(...POIS.map((P) => P.id)); know(-456, 640); cues.length = 0; hud._cue = null; PR._stuck = null; ok(!PR._way.closed, 'an ordinary field is not a pit'); go(1); wait(52); ok(hint().length === 1, 'pushing against the same rock for 45 s: the same line');
  PR._stuck = null; cues.length = 0; hud._cue = null; for (let i = 0; i < 70; i++) { p.pos.x += 2; wait(1); } ok(hint().length === 0, 'walking on: nothing');
  place(START.x, START.z); PR._stuck = null; cues.length = 0; hud._cue = null; wait(70); ok(hint().length === 0, 'nothing beside a rest site');
  go(0); foesOn(0); p.state = 'idle'; fresh(1);
}

// ================================================================ 3f. trials
section('시험 실패도 센다 · 시험의 적은 한 번만 값을 준다');
{
  const S2 = PID.shrine02, fail = () => { game.time += 5; events.emit('poi:trial', { id: 'shrine02', state: 'fail', why: '맞았다' }); };
  const setup = (L = 5) => { fresh(L); st().playTime = 1000; st().rest.visited.push('binul', 'flats', 'yeommak'); };
  setup(); let G = goalAt(S2.x + 6, S2.z); ok(G.id === 'shrine02', 'at the altar: the altar — ' + show(G));
  fail(); G = goalAt(S2.x + 6, S2.z); ok(G.id === 'shrine02', 'one failure: try again');
  fail(); G = goalAt(S2.x + 6, S2.z); ok(G.id !== 'shrine02' && st().progress.setbacks.shrine02.n === 2, 'two failures: something else — ' + show(G));
  setup(); st().essence = levelNeed(5); fail(); fail(); G = goalAt(S2.x + 6, S2.z); ok(G.kind === 'rest' && /레벨을 올린다/.test(G.text), 'with a level waiting: spend it first — ' + show(G));
  while (st().essence >= PR.xpNeed()) { st().essence -= PR.xpNeed(); st().ripen++; } ok(goalAt(S2.x + 6, S2.z).id === 'shrine02', 'a level later the altar is back');
  // killed in the trial: the death counts, not the failure on top of it
  setup(); goalAt(S2.x + 6, S2.z); events.emit('player:death', { pos: p.pos.clone() }); p.state = 'dead'; events.emit('poi:trial', { id: 'shrine02', state: 'fail', why: '쓰러졌다' }); p.state = 'idle'; ok(st().progress.setbacks.shrine02.n === 1, 'a death in the trial counts once');
  // no-hit trial, killed by one blow: 'hurt' fails the trial first (he is not dead yet, his health is gone), then he dies
  setup(); goalAt(S2.x + 6, S2.z); { const hp = p.hp; p.hp = -3; fail(); events.emit('player:death', { pos: p.pos.clone() }); p.hp = hp; } ok(st().progress.setbacks.shrine02?.n === 1, 'a killing blow in a no-hit trial counts once: ' + st().progress.setbacks.shrine02?.n);
  // the farm: only the first time a kill of this trial pays
  setup(); const T = { P: S2, ents: [] }, wave = (n) => { for (let i = 0; i < n; i++) { const e = { alive: true, essence: 40, pos: p.pos.clone() }; T.ents.push({ e, id: undefined, dead: false }); } events.emit('poi:trial', { id: 'shrine02', state: 'wave' }); }, t0 = poisSystem.trial;
  const pay = () => T.ents.reduce((a, r) => a + r.e.essence, 0), kill = (n) => { for (const r of T.ents.filter((q) => !q.dead).slice(0, n)) { events.emit('enemy:dead', { enemy: r.e, kind: 'chaff' }); r.dead = true; } };
  poisSystem.trial = T; wave(3); const p1 = pay(); kill(2); fail(); T.ents = []; wave(3); const p2 = pay(), free = T.ents.map((r) => (r.e.summoned ? 1 : 0)).join(''); kill(3); fail(); T.ents = []; wave(3); const p3 = pay(); wave(2); const p4 = pay();
  ok(p1 === 120 && p2 === 40 && p3 === 0 && p4 === 80, `XP on the ground at the start of three tries, two and three killed: ${p1}, ${p2}, ${p3}, and the next wave ${p4}`);
  ok(free === '110', 'and the two that have paid drop nothing either, by the rule for enemies without XP: ' + free);
  events.emit('poi:trial', { id: 'shrine02', state: 'done' }); T.ents = []; wave(2); ok(pay() === 80, 'won: the count starts over'); poisSystem.trial = t0;
}

// ================================================================ 3g. rest before the next thing
section('쉼이 먼저인 때');
{
  const two = (L) => levelNeed(L) + levelNeed(L + 1), C1 = PID.camp01, FIRST = restSitesSystem.site('first');
  // the reported case: camp01 done, two levels waiting, the vista at the west end is the next place
  const setup = (xp) => { fresh(2); done('chest01', 'vista01', 'camp01', 'boss01', 'ruin01', 'camp02', 'chest02', 'chest03', 'ruin02'); st().rest.visited.push('binul'); st().essence = xp; };
  setup(0); let G = goalAt(C1.x, C1.z); const d0 = Math.hypot(G.x - C1.x, G.z - C1.z), dS = Math.hypot(FIRST.x - C1.x, FIRST.z - C1.z);
  ok(G.kind === 'poi' && d0 > dS, `the next place ${d0.toFixed(0)} m, the lit lamp ${dS.toFixed(0)} m — ` + show(G));
  setup(levelNeed(2)); ok(goalAt(C1.x, C1.z).kind === 'poi', 'one level ready: the place'); setup(two(2)); G = goalAt(C1.x, C1.z); ok(G.kind === 'rest', 'two ready and the lamp closer: rest first — ' + show(G));
  // a lamp behind a cliff: the one that is lit is a tap on the map away, the unlit one next to it is a long way round
  const cliff = () => { fresh(4); done('chest01', 'ruin01', 'vista01'); st().rest.visited.push('binul'); st().essence = levelNeed(4) + levelNeed(5) + levelNeed(6) + 10; };
  cliff(); G = know(-200, 100); ok(G.kind === 'rest' && G.id === 'gate' && /새 쉼터/.test(G.text), 'the new lamp lies ahead: ' + show(G));
  for (const [x, z] of [[-341, 273], [-342, 297]]) { place(x, z); PR._way.at = null; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); PR._goalT = 0; G = PR.nextGoal(); ok(G.kind === 'rest' && G.id === 'first' && /첫 흰 등\) · 지도\(M\)에서 누르면 바로 간다$/.test(G.text), `below its cliff, ${Math.hypot(x + 300, z - 300).toFixed(0)} m away and ${PR._way.walk(x, z, -300, 300)} m to walk: the lit one instead — ` + show(G)); }
  cliff(); G = know(-200, 100); p.state = 'move'; p.input.move.x = 0; p.input.move.y = 1; wait(64); G = PR.nextGoal(); ok(G?.id !== 'gate' && st().progress.setbacks['rest.gate']?.way === 1, 'a minute without coming closer to a new lamp: not that one for a while — ' + show(G)); p.input.move.y = 0; p.state = 'idle';
  // no flask left and badly hurt
  const hurt = (f, h) => { fresh(4); done('boss01'); st().rest.visited.push('binul'); st().items.flask = f; const B1 = PID.boss01; place(B1.x, B1.z); p.hp = p.hpMax * h; PR._goal = null; PR._goalT = 0; return PR.nextGoal(); };
  G = hurt(0, 0.3); ok(G.kind === 'rest' && /체력과 병을 채운다/.test(G.text) && /지도\(M\)에서 누르면 바로 간다$/.test(G.text), 'after the hidden boss with no flask and 30 % health: rest first — ' + show(G));
  p.hp = p.hpMax * 0.6; PR._goalT = 0; ok(PR.nextGoal().kind === 'rest', 'a little better: still rest'); st().items.flask = 3; p.hp = p.hpMax; ok(PR.nextGoal().kind !== 'rest', 'rested: on to the next place at once — ' + show(PR.nextGoal()));
  ok(hurt(1, 0.3).kind === 'poi' && hurt(0, 0.9).kind === 'poi', 'a flask left, or hardly hurt: go on');
  game.sys.enemies.aggroCount = 2; G = hurt(0, 0.3); const inFight = G.kind; game.sys.enemies.aggroCount = 0; PR._goalT = 0; G = PR.nextGoal(); ok(inFight === 'poi' && G.kind === 'rest', 'while a fight is on the line does not change; after it, rest');
  { const h0 = Math.hypot(G.x - p.pos.x, G.z - p.pos.z); let far = 0, bad = 0; for (let a = 0; a <= 110; a += 5) { p.pos.set(PID.boss01.x - a, height(PID.boss01.x - a, PID.boss01.z), PID.boss01.z); wait(2.1); const N = PR.nextGoal(); far = Math.hypot(G.x - p.pos.x, G.z - p.pos.z); if (N.id !== G.id || N.kind !== 'rest') bad++; } ok(far > 430 && !bad, `pushed away from the lamp (${h0.toFixed(0)} → ${far.toFixed(0)} m): the line does not flip back`); }
  // a new lamp close by is nearer than any lit one: that one
  { fresh(8); st().rest.visited = ['first']; const Y = restSitesSystem.site('yeommak'); st().items.flask = 0; let near = null; for (const [dx, dz] of [[-60, 40], [60, -40], [0, 90], [-90, 0]]) { place(Y.x + dx, Y.z + dz); p.hp = p.hpMax * 0.3; const q = know(Y.x + dx, Y.z + dz); p.hp = p.hpMax * 0.3; PR._goal = null; PR._goalT = 0; const N = PR.nextGoal(); if (N?.kind === 'rest') { near = N; break; } void q; }
    ok(near?.id === 'yeommak' && near.hurt && /마을 쉼터에서 체력과 병을 채운다/.test(near.text), 'no flask, hurt, a dark village lamp 90 m off and the lit one 900 m off: the village — ' + show(near)); }
  st().items.flask = 3; p.hp = p.hpMax;
  // three levels waiting, the first village straight ahead: no turning back
  { const B = restSitesSystem.site('binul'); fresh(1); done(...POIS.filter((P) => P.region === 0).map((P) => P.id)); const x = B.x + 200, z = B.z - 200; know(x, z); st().essence = 9999; PR._goal = null; PR._goalT = 0; G = PR.nextGoal(); ok(G.kind === 'village' && G.id === 'binul', 'three levels waiting, 280 m from the first village: on to the village — ' + show(G)); st().essence = 0; }
  // the reported spot on the way to the first village: levels waiting, a chest on the way comes within 250 m. Never back to the lamp, whatever comes up on the way
  for (const lv of [2, 3, 4]) { const many = (n) => { let q = 0; for (let i = 0; i < n; i++) q += levelNeed(1 + i); return q; }, B = restSitesSystem.site('binul'); fresh(1); done('chest01', 'vista01'); const xp = many(lv), back = new Set(), seq = []; let left = 0; PR._goal = null; know(-222, 534); st().essence = xp; PR._goalT = 0;
    for (let i = 0; i <= 30; i++) { p.pos.set(-222 + (B.x + 222) * i / 30, 5, 534 + (B.z - 534) * i / 30); if (i % 6 === 0) { PR._way.at = null; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); } if (Math.hypot(B.x - p.pos.x, B.z - p.pos.z) < 28) break; PR._goalT = 0; const N = PR.nextGoal(); if (seq[seq.length - 1] !== N.id) seq.push(N.id); if (N.id === 'first' && Math.hypot(START.x - p.pos.x, START.z - p.pos.z) > REST.near) { back.add(i); left++; } }
    ok(!left, `${lv} levels waiting, from (-222, 534) to 빈울: ${seq.join(' → ')}` + (left ? ` — back to the lamp at step ${[...back].join()}` : '')); }
  // hurt: the unlit lamp is let go when a lit one is nearer, when there is no way, and when it was put off; the chest in front of him is opened first
  { const M = restSitesSystem.site('moss'), F1 = restSitesSystem.site('first'), low = () => { p.hp = p.hpMax * 0.4; }, next = () => { low(); PR._goalT = 0; return PR.nextGoal(); };
    fresh(8); st().rest.visited = ['first']; st().items.flask = 0; know(-541, -308); let N = next(); const at0 = N.id; st().progress.setbacks = { 'rest.moss': { n: 2, lv: 8, t: 0, way: 1 } }; N = next(); const off = N.id; st().progress.setbacks = {}; PR._goal = null; N = next(); know(-541, -308); N = next(); place(F1.x + 2, F1.z); N = next(); const lit = N.id;
    ok(at0 === 'moss' && off !== 'moss' && lit === 'first', `hurt near 이끼사원 (${at0}); put off: ${off}; beside the lit lamp: ${lit}`); void M;
    fresh(11); st().rest.visited = ['first']; st().items.flask = 0; const C = PID.chest10; for (const b of MAIN_BOSSES) st().progress.bosses[b] = 1; st().pois.chest10 = { d: true }; p.hp = p.hpMax; know(C.x + 6, C.z + 4); st().pois.chest10 = { d: true, c: true }; N = next(); ok(N.id === 'chest10', 'hurt, beside an unlocked chest: the chest first — ' + show(N)); }
  st().items.flask = 3; p.hp = p.hpMax;
  // hurt, the guards of a chest still up: not back to them
  { fresh(11); st().rest.visited = ['first']; for (const b of MAIN_BOSSES) st().progress.bosses[b] = 1; st().pois.chest10 = { d: true }; const C = PID.chest10, M = restSitesSystem.site('moss'), k = 60 / Math.hypot(M.x - C.x, M.z - C.z); p.hp = p.hpMax; st().rest.visited.push('moss'); let N = know(C.x + 5, C.z + 5); const a = N.id; st().rest.visited = ['first']; p.pos.set(C.x + (M.x - C.x) * k, 5, C.z + (M.z - C.z) * k); PR._way.at = null; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); PR._goalT = 0; st().items.flask = 0; p.hp = p.hpMax * 0.4; PR._goalT = 0; N = PR.nextGoal(); ok(a === 'chest10' && N.id === 'moss', `60 m from a guarded chest, hurt without a flask: ${a} → ${N.id}`); st().items.flask = 3; p.hp = p.hpMax; }
  // the shelter was named in a pause of the fight; then the last guard fell: the chest beside him first, and it stays on the line when he is healed on the spot
  { fresh(7); st().rest.visited = ['first', 'binul', 'flats']; const C = PID.chest04; st().pois.chest04 = { d: true }; st().items.flask = 0; know(C.x + 8, C.z + 6); p.hp = p.hpMax * 0.4; PR._goalT = 0; const a = PR.nextGoal(); st().pois.chest04 = { d: true, c: true }; PR._goalT = 0; const b = PR.nextGoal(); p.hp = p.hpMax; st().items.flask = 3; PR._goalT = 0; const c = PR.nextGoal(); st().pois.chest04 = { d: true, c: true, o: 1 }; PR._goalT = 0; const e = PR.nextGoal();
    ok(a.kind === 'rest' && b.id === 'chest04' && /남은 상자를 연다/.test(b.text) && c.id === 'chest04' && e.id !== 'chest04', `hurt: ${a.id}; the last guard falls: ${b.id}; healed: ${c.id}; opened: ${e.id}`);
    // a boss long put off: the chest once named stays up to 60 m, no change to and fro at 42 m
    { fresh(12); st().rest.visited.push('binul', 'flats'); st().progress.bosses.scale = 1; st().pois.chest04 = { d: true, c: true }; const seq = []; for (let i = 0; i < 24; i++) { const r = 40 + (i ? 7 * Math.sin(i * 0.8) : -4), x = C.x + r * 0.8, z = C.z + r * 0.6; p.pos.set(x, height(x, z), z); PR._way.at = null; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); PR._goalT = 0; const N = PR.nextGoal().id; if (seq[seq.length - 1] !== N) seq.push(N); } ok(seq.join() === 'chest04', 'to and fro at 33 to 47 m from the unlocked chest: ' + seq.join(' → ')); fresh(7); st().rest.visited = ['first', 'binul', 'flats']; know(C.x + 8, C.z + 6); }
    st().pois.chest04 = { d: true, c: true }; st().progress.setbacks = { chest04: { n: 2, lv: 7, t: 0, way: 1 } }; PR._goal = null; PR._goalT = 0; ok(PR.nextGoal().id !== 'chest04', 'but not when it was put off for want of a way'); }
  // levels waiting beside a dark village, the next goal in another region: the lit lamp behind is named
  { fresh(12); done(...POIS.filter((P) => P.region <= 1 || P.region === 3).map((P) => P.id)); st().rest.visited.push('binul', 'yeommak', 'pilgrim'); st().progress.bosses.scale = 1; for (const b of [1, 3, 4]) st().flags['beacon.' + b] = true; let xp = 0; for (let i = 0; i < 3; i++) xp += levelNeed(12 + i); know(-240, -340); st().essence = xp; PR._goal = null; PR._goalT = 0; G = PR.nextGoal(); ok(G.kind === 'rest' || G.id === 'moss', 'three levels waiting, the next goal far away from the dark village: a shelter, not the far goal — ' + show(G)); st().essence = 0; }
  // on the way to the first village: a chest off the road does not take over
  { const B = restSitesSystem.site('binul'); fresh(2); done('chest01', 'vista01'); place(-300, 470); PR._goal = PR._mk('village', 'binul', '빈울', '마을에 들른다 (빈울)', { x: B.x, z: B.z }); PR._goalT = 0; const seq = []; for (let i = 0; i <= 20; i++) { p.pos.set(-222 + (B.x + 222) * i / 20, 5, 534 + (B.z - 534) * i / 20); if (Math.hypot(B.x - p.pos.x, B.z - p.pos.z) < 28) break; if (i % 5 === 0) { PR._way.at = null; PR._way.flush(p.pos, PR._spots(game), PR._points(game)); } PR._goalT = 0; const N = PR.nextGoal(); if (seq[seq.length - 1] !== N.id) seq.push(N.id); } ok(seq.join() === 'binul', 'the village 320 m ahead stays the goal: ' + seq.join(' → ')); }
  // regions touched only at the edge
  { const field = () => { fresh(7); done(...POIS.filter((P) => P.region === 0).map((P) => P.id)); st().rest.visited.push('binul'); st().progress.bosses.scale = 1; st().flags['beacon.1'] = true; st().progress.regions = [0, 1]; };
    field(); done('shrine02'); G = know(-540, 560); ok(G.kind === 'region' && G.id === 'region.1' && /덜 둘러본 지역/.test(G.text), 'one place done on the coast, no lamp lit there: still the coast — ' + show(G));
    PR._goalT = 0; ok(PR.nextGoal().id === 'region.1', 'and it stays');
    for (const id of ['yeommak', 'rest.yeommak']) { field(); st().progress.setbacks = { [id]: { n: 2, lv: 7, t: 0, way: 1 } }; G = know(-540, 560); ok(!(G.x === restSitesSystem.site('yeommak').x && G.z === restSitesSystem.site('yeommak').z), `its village put off for want of a way (${id}): not back as a region — ` + show(G)); }
    field(); done(...POIS.filter((P) => P.region === 1).map((P) => P.id)); G = know(-540, 560); ok(G.id !== 'region.1', 'nothing left to do on the coast: not named again although no lamp is lit there — ' + show(G));
    fresh(1); st().rest.visited.push('yeommak'); st().progress.regions = [0, 1]; G = goalAt(638, 698); ok(!/지역/.test(G.text), 'level 1 on the coast, the first lamp lit: the field is not a new region — ' + show(G)); }
  // the boss of this region is ready: no chest of another region that is only near by the map
  { fresh(9); st().progress.bosses.scale = 1; st().rest.visited.push('binul', 'yeommak'); done(...POIS.filter((P) => P.region === 1 || P.level <= 7).map((P) => P.id)); const A = BOSSES.neulbom.open.arena; G = know(A.x + A.r + 30, A.z); ok(G.kind === 'boss' && G.id === 'neulbom', 'beside the boss of the region: the boss — ' + show(G)); }
}

// ================================================================ 3h. a new village
section('새 마을: 게시판, 그다음 작업대');
{
  const at = { binul: new THREE.Vector3(-520, 6, 566), yeommak: new THREE.Vector3(600, 6, 500) }, BIN = restSitesSystem.site('binul'); at.binul.set(BIN.x + 24, 5, BIN.z + 20);
  let can = true; const caps = [], had = [game.sys.bounties, game.sys.items, game.sys.villages], bench = { x: BIN.x - 30, y: 5, z: BIN.z + 10 };
  game.sys.bounties = { boardPos: (v) => at[v] || at.binul, active: () => [], describe: () => ({ title: '' }) }; game.sys.items = { ...(had[1] || {}), upgradeInfo: (i, o) => { caps.push(o?.cap); return { can }; } }; game.sys.villages = { postOffice: { workshop: bench } };
  const arrive = () => { fresh(2); caps.length = 0; done('chest01', 'vista01'); PR._boards = {}; const G0 = goalAt(BIN.x + 60, BIN.z); place(BIN.x + 20, BIN.z); restSitesSystem.discover('binul'); return G0; };
  const G0 = arrive(); let G = PR.nextGoal(); ok(G0.id === 'binul' && G0.kind === 'village' && G.kind === 'board' && G.x === at.binul.x && /^게시판을 본다 \(빈울\)$/.test(G.text), 'the village found: the board is next — ' + show(G));
  for (let i = 0; i < 30; i++) { p.pos.x += Math.sin(i) * 3; wait(1); } ok(PR.nextGoal().kind === 'board', 'until it is read');
  events.emit('bounty:board', { village: 'binul' }); G = PR.nextGoal(); ok(G.kind === 'smith' && G.x === bench.x && caps.includes(2) && /무기를 강화한다 \(빈울 작업대\)/.test(G.text), 'then the workbench, an upgrade is affordable — ' + show(G));
  events.emit('smith:open', {}); PR._goalT = 0; ok(!['board', 'smith'].includes(PR.nextGoal().kind), 'used: back to the island — ' + show(PR.nextGoal()));
  can = false; arrive(); events.emit('bounty:board', { village: 'binul' }); PR._goalT = 0; ok(!['board', 'smith'].includes(PR.nextGoal().kind), 'nothing affordable: no workbench');
  arrive(); PR.nextGoal(); place(BIN.x + 150, BIN.z); PR._goalT = 0; const k1 = PR.nextGoal().kind; place(BIN.x + 20, BIN.z); PR._goalT = 0; ok(k1 !== 'board' && PR.nextGoal().kind !== 'board', 'walked away: it lets go, for good');
  can = true; arrive(); st().essence = levelNeed(2); PR._goalT = 0; ok(PR.nextGoal().kind === 'rest', 'a level waiting at the hearth right here: that first');
  const story = newState('', 'story'); game.loadState(story); game.mode = 'play'; events.emit('rest:discover', { site: 'binul' }); ok(!PR._visit, 'story: nothing');
  [game.sys.bounties, game.sys.items, game.sys.villages] = had; if (!had[0]) delete game.sys.bounties; if (!had[1]) delete game.sys.items; if (!had[2]) delete game.sys.villages; fresh(1);
}

// ================================================================ 3i. small texts, two equal bounties
section('글과 게시판');
{
  const fs = await import('node:fs'), src = (f) => fs.readFileSync(new URL('../' + f, import.meta.url), 'utf8');
  ok(/id="load-text">[^<]{4,}</.test(src('index.html')) && !/막차|터널/.test(src('index.html')), 'the first loading line has no train in it: the open world has none');
  ok(/소금물 병/.test(hintLines(game).join()) && !/회복 병/.test(hintLines(game).join()), 'one name for the flask');
  const top = /\.ws-noise\{[^}]*top:calc\((\d+)px \+ (\d+)px \* var\(--tb, 1\)\)/.exec(src('src/systems/abyss.js')); ok(top && +top[1] + +top[2] >= 145 && +top[1] + 1.4 * +top[2] >= 190, 'the noise gauge stands below the floor title and its second line (92–143 px, 116–188 px at the largest text size)');
  // a board never holds the same hunt twice, whatever is taken, finished and rested over
  const { bountiesSystem } = await import('../src/systems/bounties.js'), { BOARDS } = await import('../src/data/bounties.js');
  const Q = Object.create(bountiesSystem); Q.game = { state: { mode: 'open', ripen: 6, bounties: {} }, sys: { pois: { state: () => ({ c: true, d: true }), armed: () => false } }, events: new EventBus() };
  let q = 5, twice = 0, hunts = 0; const rnd = () => (q = (q * 16807) % 2147483647) / 2147483647; Q._fill();
  for (let i = 0; i < 300; i++) for (const Bd of BOARDS) {
    const L = Q.board(Bd.village), k = L.filter((b) => b.kind === 'kill' && b.state !== 'done').map((b) => b.region + ':' + b.enemy); hunts += k.length; if (new Set(k).size !== k.length) twice++;
    for (const b of L) { const r = rnd(); if (b.state === 'open' && r < 0.4) b.state = 'taken'; else if (b.state === 'taken' && r < 0.3) b.state = 'done'; } if (rnd() < 0.5) Q._rotate();
  }
  ok(hunts > 1000 && twice === 0, `${hunts} hunts on 1500 boards, two equal ones on ${twice}`);
  // a save from before with two equal ones that nobody took: put right when the board is read
  const S2 = Q._st(); S2.list.binul = [0, 1].map((slot) => ({ id: `binul:${slot}:${4 + slot}`, village: 'binul', slot, kind: 'kill', region: 0, enemy: 'unripe', need: 4, have: 0, state: 'open', reward: { xp: 123, coin: 28 } })).concat(S2.list.binul[2]);
  const now = Q.board('binul').slice(0, 2).map((b) => b.enemy); ok(now[0] !== now[1] && Q.board('binul').slice(0, 2).map((b) => b.enemy).join() === now.join(), 'an old save with two equal hunts: ' + now.join(' + ') + ', and it stays that way');
  // what the board shows is what is taken: reading it again changes nothing, whatever was taken, finished and cleared before
  let moved = 0, boards = 0; const sig = (L) => L.map((b) => b.id + b.kind + (b.enemy || b.poi || '')).join();
  for (let run = 0; run < 60; run++) { const clr = {}, all = rnd() < 0.5; Q.game.state = { mode: 'open', ripen: 1 + Math.floor(rnd() * 20), bounties: {} }; Q.game.sys.pois = { state: (id) => ({ c: !!clr[id], d: !!clr[id] }), armed: (P) => all && !clr[P.id] }; Q._fill();
    for (let i = 0; i < 60; i++) { for (const Bd of BOARDS) { const L = Q.board(Bd.village), a = sig(L); boards++; if (sig(Q.board(Bd.village)) !== a) moved++; for (const b of L) { const r = rnd(); if (b.state === 'open' && r < 0.35) b.state = 'taken'; else if (b.state === 'taken' && r < 0.35) { b.state = 'done'; if (b.poi) clr[b.poi] = 1; } } } if (rnd() < 0.5) Q._rotate(); if (rnd() < 0.1) Q.game.state.ripen++; } }
  ok(boards > 1e4 && moved === 0, `${boards} boards read twice: ${moved} showed something else the second time`);
}

// ================================================================ 4. hysteresis
section('목표가 흔들리지 않는다');
{
  // every direction out of the start, 200 m in a straight line at running speed: the goal never changes twice within 2 s, and never flips back
  const speed = TUNING.walk.run;
  let quick = 0, flips = 0, most = 0;
  for (let k = 0; k < 16; k++) {
    fresh(1);
    const a = (k / 16) * Math.PI * 2;
    let lastId = null, lastT = -99, n = 0; const seq = [];
    for (let d = 0, t = 0; d <= 200; d += speed * 0.1, t += 0.1) {
      const x = START.x + Math.sin(a) * d, z = START.z + Math.cos(a) * d;
      p.pos.set(x, height(x, z), z);
      PR.update(0.1, game);
      const id = PR.nextGoal()?.id;
      if (id !== lastId) { if (lastId !== null) { n++; if (t - lastT < 2 - 1e-6) quick++; if (seq.includes(id)) flips++; } seq.push(id); lastId = id; lastT = t; }
    }
    most = Math.max(most, n);
  }
  ok(quick === 0, 'no goal change within 2 s of another while walking 200 m (16 directions): ' + quick);
  ok(flips === 0, 'no goal comes back after being dropped: ' + flips);
  ok(most <= 2, 'at most two changes on a 200 m walk: ' + most);
  // the same anywhere on the island, at any level and with anything already done: crossing into another region must not re-pick at once
  {
    let seed = 77; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    let soon = 0, n = 0; const ex = [], tick0 = PR._wayTick;
    for (let i = 0; i < 500; i++) {
      PR._wayTick = i % 5 ? () => {} : tick0; // every fifth line with the ways on foot measured as in the game (costly), the others by the straight line
      fresh(1 + Math.floor(rnd() * 20));
      let x, z, a2; do { x = -850 + rnd() * 1700; z = -850 + rnd() * 1700; a2 = rnd() * 6.283; } while (height(x, z) < 1 || height(x + Math.sin(a2) * 200, z + Math.cos(a2) * 200) < 1);
      const k = rnd(); for (const P of POIS) if (rnd() < k) done(P.id);
      for (const id of MAIN_BOSSES.slice(0, Math.floor(rnd() * 5))) st().progress.bosses[id] = 1;
      for (let b = 1; b <= 5; b++) if (rnd() < k) st().flags['beacon.' + b] = true;
      for (let r = 0; r < 6; r++) if (rnd() < k && !st().progress.regions.includes(r)) st().progress.regions.push(r);
      for (const v of ['binul', 'yeommak', 'smithy', 'moss', 'icecamp']) if (rnd() < k) st().rest.visited.push(v);
      let last = null, lt = -99;
      for (let d = 0, t = 0; d <= 200; d += speed * 0.1, t += 0.1) {
        const X = x + Math.sin(a2) * d, Z = z + Math.cos(a2) * d; p.pos.set(X, height(X, Z), Z); PR.update(0.1, game);
        const id = PR.nextGoal()?.id ?? null;
        if (id !== last) { if (t > 0) { n++; if (t - lt < 2 - 1e-6) { soon++; ex.push(`${last} → ${id} (${(t - lt).toFixed(1)} s)`); } } last = id; lt = t; }
      }
    }
    ok(n > 50 && soon === 0, `500 random 200 m lines, ${n} changes, ${soon} within 2 s — ` + ex.slice(0, 3).join(', '));
    PR._wayTick = tick0;
  }
  // half-way between two equal places the first choice stays
  fresh(1);
  const [a, b] = POIS.filter((P) => P.region === 0 && P.level <= 2 && !P.glide);
  const mid = [(a.x + b.x) / 2, (a.z + b.z) / 2];
  done(...POIS.filter((P) => P !== a && P !== b).map((P) => P.id));
  const ids = new Set();
  p.pos.set(mid[0], 5, mid[1]); PR._goal = null; PR._goalT = 0;
  for (let i = 0; i < 200; i++) { const s = Math.sin(i * 0.7) * 6; p.pos.x = mid[0] + s; p.pos.z = mid[1] + s; PR.update(0.1, game); ids.add(PR.nextGoal().id); }
  ok(ids.size === 1, 'swaying between two places keeps one goal: ' + [...ids].join(', '));
  // an open chest: guards down is not done yet while standing there; opened is
  fresh(1); place(PID.chest01.x + 5, PID.chest01.z);
  st().pois.chest01 = {}; let G = goalAt();
  ok(G.id === 'chest01', 'next to the chest: the chest');
  st().pois.chest01 = { d: true, c: true }; G = PR.nextGoal();
  ok(G.id === 'chest01' && /상자/.test(G.text), 'guards down, chest still shut: same goal — ' + show(G));
  st().pois.chest01 = { d: true, c: true, o: true }; G = PR.nextGoal();
  ok(G && G.id !== 'chest01', 'opened: the goal moves on at once — ' + show(G));
  // the goal does not jump while a boss fight runs
  const act = B.active; B.active = { id: 'scale' };
  const before = PR.nextGoal().id; done(before); st().essence = 9999;
  ok(PR.nextGoal().id === before, 'the goal is frozen during a boss fight');
  B.active = act;
  PR._goalT = 0;
  { const G1 = PR.nextGoal(); ok(G1.id !== before, 'and picked again afterwards — ' + show(G1)); }
}

// ================================================================ 5. B1 by the marker alone
section('깊은목 B1: 표식만 보고 걷기');
{
  fresh(5);
  ok(B1_RINGS.length === 3 && B1_RINGS.map((R) => `${R.r}@${R.door ? 'PI' : 0}`).join() === '58@PI,34@0,16@PI', 'ring table: 58 at PI, 34 at 0, 16 at PI');
  const FL = A.FLOORS, y0 = A.floorBase(0), S0 = FL[0].shaft;
  A.enterFloor(0); await tick(0.6); // the compass list is refreshed every 0.5 s
  // the doorways of the table are really open in the built walls, and the walls really closed elsewhere
  for (const R of B1_RINGS) {
    const blockedAt = (a) => { const q = new THREE.Vector3(Math.sin(a) * R.r, y0, Math.cos(a) * R.r); return !!physics.resolve(q, 0.35, 1.7); };
    ok(!blockedAt(R.door) && blockedAt(R.door + Math.PI / 2) && blockedAt(R.door + Math.PI), `ring ${R.r}: open at its door, closed elsewhere`);
  }
  const starts = [['입구', A.entry(0).x, A.entry(0).z, A.entry(0).yaw]];
  for (const R of B1_RINGS) for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; starts.push([`복도 ${R.mid} · ${Math.round(k * 45)}도`, Math.sin(a) * R.mid, Math.cos(a) * R.mid, a + 2]); }
  ok(starts.length === 25, '25 starts');
  // along the inner wall next to a doorway: a marker behind the wall used to press the walker into a seam of the wall for good
  for (const R of B1_RINGS) for (const [dr, da] of [[0.9, 0.3], [1.4, 0.25], [3, 0.2], [1.8, 0.15]]) for (const s of [1, -1]) starts.push([`문 옆 벽 ${R.r}+${dr} · ${(s * da).toFixed(2)}`, Math.sin(R.door + s * da) * (R.r + dr), Math.cos(R.door + s * da) * (R.r + dr), R.door]);
  for (const [r, a] of [[59, 2.68], [59, 2.95], [58.8, 2.68], [58.8, 2.94]]) starts.push([`벽에 붙어 ${r} · ${a}`, Math.sin(a) * r, Math.cos(a) * r, 0]);
  let worst = 0, worstStuck = 0, jumps = 0, jitter = 0; const fail = [], times = [];
  const D = 1 / 60;
  for (const [name, x, z, yaw] of starts) {
    if (game.interior?.k !== 0 || p.state === 'locked') { A.enterFloor(0); await tick(0.3); }
    p.teleport(x, y0 + 0.05, z, yaw); p.hp = p.hpMax;
    // pushed out of a pillar if the start point happens to be inside one
    await tick(0.1);
    let t = 0, maxStuck = 0, sx = p.pos.x, sz = p.pos.z, sT = 0, reached = false, lastM = null, i = 0;
    while (t < 100) {
      const M = hud.markers.abyssNext;
      if (!M) { fail.push(name + ': no marker at ' + t.toFixed(1)); break; }
      if (lastM && (M.x !== lastM.x || M.z !== lastM.z)) { jumps++; if (Math.hypot(M.x - lastM.x, M.z - lastM.z) < 1) jitter++; }
      lastM = M;
      const h = Math.atan2(M.x - p.pos.x, M.z - p.pos.z);
      p.input.camYaw = h; p.input.move.x = 0; p.input.move.y = 1; p.input.sprint = true;
      p.stamina = p.staminaMax ?? 100; // a constant run: how long it takes, not how the player spends stamina
      p.step(D / 2); p.step(D / 2); A.update(D, game); PR.update(D, game); hud.tick(D); game.time += D; t += D;
      // stuck = time spent within 1 m of one spot
      sT += D; if (Math.hypot(p.pos.x - sx, p.pos.z - sz) >= 1) { sx = p.pos.x; sz = p.pos.z; sT = 0; } else maxStuck = Math.max(maxStuck, sT);
      if (Math.hypot(p.pos.x - S0.x, p.pos.z - S0.z) < 8.2 || p.state === 'air' && p.pos.y < y0 - 2 || game.interior?.k !== 0 || A.busy) { reached = true; break; }
      if (++i % 120 === 0) await new Promise((r) => setImmediate(r));
    }
    times.push(t); worst = Math.max(worst, t); worstStuck = Math.max(worstStuck, maxStuck);
    if (!reached || t >= 90 || maxStuck > 3) fail.push(`${name}: ${reached ? '' : 'not reached '}${t.toFixed(1)} s, stuck ${maxStuck.toFixed(1)} s, at (${p.pos.x.toFixed(0)}, ${p.pos.z.toFixed(0)})`);
    p.input.move.y = 0; p.input.sprint = false;
    A.busy = false; if (p.state === 'locked') p.unlock();
    A.enterFloor(0); await tick(0.05);
  }
  console.log(`  ${starts.length}곳에서 구멍까지: 입구 ${times[0].toFixed(1)}초 · 가장 오래 ${worst.toFixed(1)}초 · 가장 오래 막힌 것 ${worstStuck.toFixed(1)}초 · 표식 이동 ${jumps}번`);
  ok(fail.length === 0, 'every start reaches the shaft in < 90 s, never stuck > 3 s — ' + fail.slice(0, 4).join(' | '));
  ok(jitter === 0, 'the marker moves in 2 m steps, no jitter: ' + jitter);
  // the marker stands still while the player walks up to it: the distance shown shrinks
  { let shrink = 0, all = 0; p.teleport(Math.sin(0.3) * 67.5, y0 + 0.05, Math.cos(0.3) * 67.5, 0.3 + Math.PI / 2); let M = A.guide(), d = Infinity; const legs = new Set();
    for (let a = 0.3; a < Math.PI - 0.3; a += 0.01) { p.pos.set(Math.sin(a) * 67.5, y0, Math.cos(a) * 67.5); const G = A.guide(), e = Math.hypot(G.x - p.pos.x, G.z - p.pos.z); all++; if (G.x === M.x && G.z === M.z && e < d) shrink++; M = G; d = e; legs.add(G.x + ':' + G.z); }
    ok(shrink / all > 0.9 && legs.size <= 8, `half round the outer ring: ${legs.size} way points, the distance shrinks on ${(100 * shrink / all).toFixed(0)} % of the way`); }
  // the direction holds until the ring changes, even across the point opposite the door
  A.enterFloor(0); await tick(0.05);
  p.teleport(Math.sin(0.02) * 67.5, y0, Math.cos(0.02) * 67.5, -Math.PI / 2); A.guide();
  const d0 = A._b1Mem.dir; let held = true;
  for (let i = 0; i < 40; i++) { const a = (i % 2 ? 1 : -1) * 0.03; p.pos.set(Math.sin(a) * 67.5, y0, Math.cos(a) * 67.5); A.guide(); held = held && A._b1Mem.dir === d0; }
  ok(held, 'opposite the door the marker keeps one way round');
  // walked past the doorway: turn back instead of going the whole way round
  { const at = (a) => { p.pos.set(Math.sin(a) * 67.5, y0, Math.cos(a) * 67.5); return A.guide(); };
    A.enterFloor(0); await tick(0.05); p.teleport(Math.sin(1) * 67.5, y0, Math.cos(1) * 67.5, 0);
    for (let a = 1; a < Math.PI + 0.3; a += 0.1) at(a);
    const G = at(Math.PI + 0.35), t = Math.atan2(G.x, G.z), off = (d) => Math.abs(Math.atan2(Math.sin(d - Math.PI), Math.cos(d - Math.PI)));
    ok(A._b1Mem.dir === -1 && off(t) < 0.35, `0.35 rad past the door the marker leads back (${G.x}, ${G.z})`); }
  // B2, B3
  for (const k of [1, 2]) { A.enterFloor(k); await tick(0.05); const G = A.guide(); ok(G && G.x === FL[k].shaft.x && G.z === FL[k].shaft.z, `B${k + 1}: guide() points at the shaft — ${G?.text}`); }
  // B3 from the far side of the platform: the line to the shaft ends at the wall where the platform stops, so the tunnel mouth comes first; from the tracks the shaft
  { const y2 = A.floorBase(2), S2 = FL[2].shaft, back = [p.pos.x, p.pos.y, p.pos.z];
    p.input.move.x = 0; for (const [x, z] of [[-5, -150], [-6, -60], [-2, -200]]) {
      p.teleport(x, y2 + 1.2, z, Math.PI); let t = 0, seen = new Set(), low = Infinity;
      while (t < 90 && Math.hypot(p.pos.x - S2.x, p.pos.z - S2.z) > 9 && game.interior?.k === 2) { const G = A.guide(); seen.add(G.label); p.input.camYaw = Math.atan2(G.x - p.pos.x, G.z - p.pos.z); p.input.move.y = 1; p.input.sprint = true; p.stamina = 100; p.step(1 / 120); p.step(1 / 120); t += 1 / 60; low = Math.min(low, p.pos.z); if (Math.round(t * 60) % 240 === 0) await new Promise((r) => setImmediate(r)); }
      ok(t < 90 && seen.has(FL[2].k === 2 ? '터널 입구' : ''), `B3 from (${x}, ${z}) by the marker alone: at the shaft after ${t.toFixed(0)} s — ${[...seen].join(' → ')}`); }
    p.input.move.y = 0; p.input.sprint = false; p.teleport(...back, 0); }
  ok(PR.nextGoal().kind === 'abyss' && PR.nextGoal().text === A.guide().text && !hud.markers.next, 'inside the dungeon the goal is abyss.guide(), without a second marker');
  await tick(0.6);
  ok(/다음: 선로를 따라/.test(hud.quest[1]) && /최종 던전: B3\/4/.test(hud.quest[1]), 'B3 tracker: ' + hud.quest[1].replace(/<[^>]+>/g, ' / '));
  // after the ending: the way down is still shown, but the finished line does not repeat it
  st().progress.bosses.root = 1; st().progress.ended = true; const F = PR.objectives().find((o) => o.id === 'final'); ok(F.done && F.text === '최종 던전: 끝냈다' && /선로를 따라/.test(PR.nextGoal().text), 'after the ending: ' + F.text); delete st().progress.bosses.root;
  A.leave(); place(START.x, START.z);
}

// ================================================================ 6. floor rules
section('깊은목 층 규칙: 한 번만, 길 안내가 끝난 뒤에');
{
  fresh(5); cues.length = 0; hud._cue = null;
  const run = async (sec) => { for (let t = 0; t < sec; t += 0.1) { A.update(0.1, game); PR.update(0.1, game); hud.tick(0.1); game.time += 0.1; } };
  const names = () => cues.filter((c) => /^abyss/.test(c.key || '')).map((c) => c.key);
  game.settings.tips = false;
  A.enterFloor(0); const t0 = game.time; await run(6.5);
  ok(names().join() === 'abyssGuide' && hud._cue?.text === cues.find((c) => c.key === 'abyssGuide').text, 'B1: for the first seconds only the way cue');
  await run(4);
  const r1 = cues.find((c) => c.key === 'abyssRule');
  ok(names().join() === 'abyssGuide,abyssRule' && /등불/.test(r1.text) && /10초/.test(r1.text) && /다섯/.test(r1.text), 'then the B1 rule: ' + r1?.text);
  ok(r1 && r1.at - t0 >= 7, `after the 7 s way cue (${(r1.at - t0).toFixed(1)} s)`);
  // a long scene in between: the rule waits for the HUD to come back
  A.enterFloor(1); game.hudVisible = false; await run(12);
  ok(cues.filter((c) => c.key === 'abyssRule').length === 1, 'B2: nothing while a scene hides the HUD');
  game.hudVisible = true; await run(9);
  const r2 = cues.filter((c) => c.key === 'abyssRule')[1];
  ok(r2 && /소음/.test(r2.text) && /셋/.test(r2.text), 'B2 rule: ' + r2?.text);
  A.enterFloor(0); await run(12); A.enterFloor(1); await run(12); A.enterFloor(2); await run(12);
  ok(cues.filter((c) => c.key === 'abyssRule').length === 2, 'told once per save, B3 has none');
  A.leave(); place(START.x, START.z);
  // leaving before it was shown keeps it for the next visit
  fresh(5); cues.length = 0;
  A.enterFloor(0); await run(3); A.leave(); await run(1); A.enterFloor(0); await run(9);
  ok(cues.filter((c) => c.key === 'abyssRule').length === 1, 'left too early: told on the next visit');
  A.leave(); place(START.x, START.z);
  delete game.settings.tips;
}

// ================================================================ 7. tips
section('도움말');
{
  const tipCues = () => cues.filter((c) => /^tip:/.test(c.key || ''));
  const near = { pos: new THREE.Vector3() };
  const reset = () => { fresh(1); place(START.x, START.z); near.pos.set(p.pos.x + 3, p.pos.y, p.pos.z); cues.length = 0; hud._cue = null; game.sky.hours = 9; game.sky.day = 1; };
  const flash = (o = {}) => events.emit('enemy:windup', { enemy: near, attack: { id: 'a', tells: { flash: true } }, ...o });
  ok(game.sys.tips === TP, 'game.sys.tips');
  reset();
  flash(); wait(1);
  ok(tipCues().length === 1 && tipCues()[0].key === 'tip:flash' && /\(Space\)/.test(tipCues()[0].text) && /\(F\)/.test(tipCues()[0].text), 'white flash: ' + tipCues()[0]?.text);
  flash({ unparryable: true }); wait(TIP_RULES.gap - 2);
  ok(tipCues().length === 1, 'nothing else within 20 s');
  wait(3);
  ok(tipCues().length === 2 && tipCues()[1].key === 'tip:red' && tipCues()[1].at - tipCues()[0].at >= TIP_RULES.gap - 0.2, `red flash waits its turn (${(tipCues()[1]?.at - tipCues()[0].at).toFixed(1)} s later): ` + tipCues()[1]?.text);
  flash(); flash({ unparryable: true }); wait(60);
  ok(tipCues().length === 2, 'each tip once per save');
  ok(st().progress.hints['tip.flash'] === true && st().progress.hints['tip.red'] === true, 'kept in state.progress.hints');
  const saved = JSON.parse(JSON.stringify(st()));
  game.loadState(saved); game.mode = 'play'; cues.length = 0; flash(); wait(30);
  ok(tipCues().length === 0, 'and after a load');
  // expiry: queued during a boss fight, forgotten 30 s later
  reset(); const act = B.active;
  B.active = { id: 'scale' }; events.emit('enemy:broken', { enemy: near }); wait(TIP_RULES.ttl + 2); ok(tipCues().length === 0, 'never during a boss fight');
  B.active = act; wait(5); ok(tipCues().length === 0 && TP.queue.length === 0, 'a queued tip expires after 30 s');
  events.emit('enemy:broken', { enemy: near }); wait(1); ok(tipCues().length === 1 && /\(E\)/.test(tipCues()[0].text), 'it comes back the next time: ' + tipCues()[0]?.text);
  // other blocked moments
  for (const [name, on, off] of [
    ['a modal', () => { game.ui.modalOpen = true; }, () => { game.ui.modalOpen = false; }],
    ['a cutscene', () => { game.cutsceneDepth = 1; game.hudVisible = false; }, () => { game.cutsceneDepth = 0; game.hudVisible = true; }],
    ['death', () => { p.state = 'dead'; }, () => { p.state = 'idle'; }],
    ['another cue on screen', () => { hud.cue('다른 신호', { sec: 5 }); }, () => { hud._cue = null; }],
  ]) {
    reset(); on(); events.emit('enemy:broken', { enemy: near }); wait(3);
    ok(tipCues().length === 0, 'silent during ' + name);
    off(); wait(1); ok(tipCues().length === 1, 'shown after ' + name);
  }
  // fifth kill, weapon, dusk
  reset(); for (let i = 0; i < 4; i++) events.emit('enemy:dead', { enemy: near }); wait(1);
  ok(tipCues().length === 0, 'four kills: nothing');
  events.emit('enemy:dead', { enemy: near }); wait(1);
  ok(tipCues().length === 1 && /\(우클릭\)/.test(tipCues()[0].text) && /\(Z\)/.test(tipCues()[0].text), 'fifth kill: ' + tipCues()[0]?.text);
  reset(); events.emit('weapon:get', { id: 'mace', idx: 1 }); wait(1); ok(tipCues()[0]?.key === 'tip:equip' && /\(X\)/.test(tipCues()[0].text), 'first weapon: ' + tipCues()[0]?.text);
  reset(); game.sky.hours = 17; wait(2); ok(tipCues().length === 0, 'afternoon: nothing');
  game.sky.hours = 19; wait(1); ok(tipCues()[0]?.key === 'tip:lantern' && /\(L\)/.test(tipCues()[0].text), 'first dusk: ' + tipCues()[0]?.text);
  reset(); hud.cue('다른 신호', { sec: 8 }); game.sky.hours = 3.9; wait(2); game.sky.hours = 6; wait(8); ok(tipCues().length === 0 && TP.queue.length === 0, 'a lantern tip that waited past the night is dropped');
  reset(); p.lantern = true; game.sky.hours = 19; wait(2); ok(tipCues().length === 0, 'the lantern is already lit: nothing'); p.lantern = false;
  // a drop of 15 m or more in front of the player
  reset();
  let cliff = null;
  for (let x = -760; x <= -100 && !cliff; x += 4) for (let z = 200; z <= 760 && !cliff; z += 4) {
    const y = height(x, z); if (y < 20) continue;
    for (let k = 0; k < 8 && !cliff; k++) { const a = k * Math.PI / 4; const h = (d) => Math.max(0, height(x + Math.sin(a) * d, z + Math.cos(a) * d)); if (y - h(10) >= TIP_RULES.drop + 2 && h(4) <= y + 1 && h(7) <= y + 1) cliff = { x, z, a }; }
  }
  ok(!!cliff, 'found a cliff in region 0');
  if (cliff) {
    place(cliff.x, cliff.z); p.yaw = cliff.a + Math.PI; p.state = 'idle'; const flat = TP._atDrop(game);
    p.yaw = cliff.a; wait(1);
    ok(tipCues().length === 1 && tipCues()[0].key === 'tip:glide' && /\(Alt\)/.test(tipCues()[0].text), `at the edge (${cliff.x}, ${cliff.z}): ` + tipCues()[0]?.text + (flat ? ' [also behind]' : ''));
    wait(60); ok(tipCues().length === 1, 'once');
  }
  // plunge: only when the player can do it
  reset(); place(START.x, START.z); foes.push({ alive: true, pos: new THREE.Vector3(p.pos.x + 2, p.pos.y, p.pos.z) }); p.pos.y += 12; p.state = 'glide';
  const had = p.canPlunge, tune = TUNING.combat.plunge;
  const exposed = typeof p.canPlunge === 'function' || typeof p.startPlunge === 'function' || !!(tune || TUNING.walk.plunge || TUNING.plunge) || typeof p._startPlunge === 'function';
  if (!exposed) { wait(1); ok(tipCues().length === 0, 'no plunge attack in the moveset: no plunge tip'); }
  st().progress.hints['tip.fly'] = true; // (how to steer comes first on the first glide, see below)
  p.canPlunge = () => true; wait(1);
  ok(tipCues().length === 1 && tipCues()[0].key === 'tip:plunge', 'gliding over an enemy with a plunge attack: ' + tipCues()[0]?.text);
  if (had) p.canPlunge = had; else delete p.canPlunge; foes.length = 0; p.state = 'idle';
  // the first glide: how to steer, at once, also right after the cliff tip
  reset(); place(START.x, START.z); p.pos.y += 40; p.state = 'glide'; wait(1);
  ok(tipCues().length === 1 && tipCues()[0].key === 'tip:fly' && ['(W)', '(S)', '(A)(D)', '손을 떼면'].every((t) => tipCues()[0].text.includes(t)), 'first glide: ' + tipCues()[0]?.text); wait(40); ok(tipCues().length === 1, 'once'); p.state = 'idle';
  reset(); TP.push('glide'); wait(3); p.state = 'glide'; wait(1); ok(tipCues().map((c) => c.key).join() === 'tip:glide,tip:fly', 'jumped off three seconds after the cliff tip: the next line follows — ' + tipCues().map((c) => c.key).join()); p.state = 'idle'; wait(40); ok(tipCues().length === 2, 'and neither comes back');
  reset(); { const B0 = game.input.bindings.forward; game.input.bindings.forward = ['KeyI']; p.state = 'glide'; wait(1); ok(/앞\(I\)/.test(tipCues()[0]?.text), 'with the keys of the day: ' + tipCues()[0]?.text); game.input.bindings.forward = B0; p.state = 'idle'; }
  // a cue that lands on top of a fresh tip: shown again once, 20 s later
  reset(); events.emit('enemy:broken', { enemy: near }); wait(0.5); hud.cue('지원을 부른다', { sec: 1.6 }); wait(TIP_RULES.gap + 3);
  ok(tipCues().length === 2 && tipCues()[1].key === tipCues()[0].key, 'a covered tip is repeated once');
  wait(50); ok(tipCues().length === 2, 'only once');
  // the queue is not rebuilt every frame
  reset(); { const q = TP.queue; wait(2); ok(TP.queue === q, 'an idle queue allocates nothing'); }
  // next cycle: the player has finished the game once, no beginner lines again
  reset(); events.emit('loot:cycle', { cycle: 1 }); flash(); events.emit('enemy:broken', { enemy: near }); wait(30); ok(tipCues().length === 0, 'next cycle: no beginner tips');
  // settings and key names
  reset(); game.settings.tips = false; flash(); wait(3); ok(tipCues().length === 0 && TP.queue.length === 0, "settings.tips === false: none"); delete game.settings.tips;
  reset(); game.input.bindings.dodge = ['KeyV']; flash(); wait(1); ok(/\(V\)/.test(tipCues()[0].text) && !/Space/.test(tipCues()[0].text), 'a rebound key is named: ' + tipCues()[0].text);
  ok(hintLines(game).join().includes('V 구르기') && /^WASD 이동 · Shift 달리기/.test(hintLines(game)[0]) && /Alt 점프/.test(hintLines(game)[0]), 'opening lines read the bindings: ' + hintLines(game)[0]);
  game.keyLabel = (a) => (a === 'dodge' ? '스페이스' : null); ok(keyOf(game, 'dodge') === '스페이스' && keyOf(game, 'guard') === 'F', 'game.keyLabel wins, raw binding otherwise'); delete game.keyLabel;
  game.input.bindings.dodge = ['Space'];
  { const L = game.input.bindings.lantern; game.input.bindings.lantern = []; game.keyLabel = () => '없음'; ok(!/\(/.test(TP.text('lantern')) && /등불을 켜면/.test(TP.text('lantern')), 'nothing bound: no empty key name — ' + TP.text('lantern')); delete game.keyLabel; game.input.bindings.lantern = L; }
  { const n = TP.text('fly'); game.settings.invertAir = true; const v = TP.text('fly'); delete game.settings.invertAir; ok(/앞\(W\) 내려간다 · 뒤\(S\) 느려진다/.test(n) && /뒤\(S\) 내려간다 · 앞\(W\) 느려진다/.test(v), "with 'glide up and down reversed' on, the glide line is reversed too: " + v); }
  ok(rawKey('Digit3') === '3' && rawKey('ControlLeft') === 'Ctrl' && rawKey('Mouse1') === '휠 버튼', 'raw key names');
  for (const id in TIPS) { const s = TP.text(id); ok(s.length > 10 && s.length <= 60 && !/undefined|null|\(\)/.test(s), `${id}: ${s}`); }
}

// ================================================================ 8. first night, level-ready
section('첫 밤 유예 · 레벨 업 신호');
{
  fresh(1);
  ok(st().progress.graceNight === true && st().flags['enemies.noElite'] === true, 'new open game: no night elites yet');
  game.sky.day = 1; game.sky.hours = 23; wait(1); ok(st().flags['enemies.noElite'] === true, 'first night: held');
  game.sky.day = 2; game.sky.hours = 3; wait(1); ok(st().flags['enemies.noElite'] === true, 'before dawn: held');
  game.sky.hours = GRACE.hour + 0.05; wait(1); ok(!st().flags['enemies.noElite'] && st().progress.graceNight === false, 'first dawn: over');
  fresh(1); game.sky.day = 1; game.sky.hours = 12; st().ripen = 3; wait(1); ok(!!st().flags['enemies.noElite'], 'level 3: held'); st().ripen = 4; wait(1); ok(!st().flags['enemies.noElite'], 'level 4: over');
  // saved and loaded during the first night: still held, and still ends at dawn
  fresh(1); game.sky.day = 1; game.sky.hours = 22; { const sv = JSON.parse(JSON.stringify(st())); sv.day = 1; sv.time = 22; game.loadState(sv); game.mode = 'play'; } wait(1); ok(!!st().flags['enemies.noElite'] && st().progress.graceNight === true, 'loaded in the first night: held');
  game.sky.day = 2; game.sky.hours = 5; wait(1); ok(!st().flags['enemies.noElite'] && st().progress.graceNight === false, 'and over at dawn');
  // saves from before: no grace, and a flag set by something else is left alone
  fresh(1); const old = JSON.parse(JSON.stringify(st())); delete old.progress.graceNight; delete old.flags['enemies.noElite'];
  game.loadState(old); game.mode = 'play'; ok(st().progress.graceNight === false && !st().flags['enemies.noElite'], 'an older save gets a default and no grace');
  st().flags['enemies.noElite'] = true; game.sky.day = 5; wait(1); ok(st().flags['enemies.noElite'] === true, 'a flag set by someone else is not cleared');

  // level-ready
  fresh(1); place(START.x, START.z); game.sky.day = 1; game.sky.hours = 9; cues.length = 0; emitted.length = 0; sfx.length = 0;
  const can = () => emitted.filter((e) => e === 'progress:canLevel').length;
  let arg = null; const offEv = events.on('progress:canLevel', (e) => { arg = e; });
  wait(2); ok(can() === 0, 'not yet');
  const act = B.active; B.active = { id: 'scale' }; st().essence = levelNeed(1); wait(3); ok(can() === 0, 'held while a boss fight runs');
  B.active = act; wait(1);
  const c = cues.find((q) => q.key === 'canLevel');
  ok(can() === 1 && arg?.level === 1 && c && /첫 흰 등|쉼터/.test(c.text) && sfx.includes('chime'), 'progress:canLevel {level} with a sound and a line: ' + c?.text);
  wait(30); ok(can() === 1, 'once per level');
  hud.cue('층 규칙 한 줄', { key: 'abyssRule', sec: 8 }); st().ripen = 2; st().essence = levelNeed(2); wait(7); ok(can() === 1 && hud._cue.text === '층 규칙 한 줄', 'does not cover another line on screen');
  wait(3); ok(can() === 2, 'again at the next level');
  const sv = JSON.parse(JSON.stringify(st())); game.loadState(sv); game.mode = 'play'; emitted.length = 0; wait(5); ok(can() === 0, 'not on load');
  if (typeof offEv === 'function') offEv();
}

// ================================================================ 9. '?' markers
section("나침반의 '?'");
{
  fresh(1);
  const map = game.sys.screens.map;
  const unk = () => { map._navT = 0; return map.navMarkers(0.1).filter((m) => m.icon === '?'); };
  let spots = 0, wrong = 0, reds = 0, notRed = 0, capped = 0;
  for (const P of POIS) {
    p.pos.set(P.x + 60, 10, P.z + 40);
    const want = POIS.map((q) => ({ q, d: Math.hypot(q.x - p.pos.x, q.z - p.pos.z) })).filter((o) => o.d >= UNK_NEAR && o.d <= UNK_FAR).sort((a, b) => a.d - b.d);
    const got = unk(); spots++;
    if (want.length > UNK_MAX) capped++;
    if (got.map((m) => m.id).join() !== want.slice(0, UNK_MAX).map((o) => 'poi:' + o.q.id).join()) wrong++;
    for (const m of got) { const lv = PID[m.id.slice(4)].level; if (m.name !== '권장 레벨 ' + lv) wrong++; if (lv - 1 >= UNK_HARD) { reds++; if (m.color === '#c9c3b8') notRed++; } else if (m.color !== '#c9c3b8') notRed++; }
  }
  ok(wrong === 0, `the ${UNK_MAX} nearest undiscovered places with their level, from ${spots} spots (${capped} of them with more than ${UNK_MAX} around)`);
  ok(reds > 0 && notRed === 0, `red when the place is ${UNK_HARD}+ levels above (${reds} at level 1)`);
  st().ripen = 20; ok(POIS.every((P) => { p.pos.set(P.x + 60, 10, P.z); return unk().every((m) => m.color === '#c9c3b8' || PID[m.id.slice(4)].level - 20 >= UNK_HARD); }), 'level 20: plain colour');
}

// ================================================================ 10. off: setting, story mode
section('끄기 · 이야기 모드');
{
  fresh(1); place(START.x, START.z); wait(1);
  ok(!!hud.markers.next, 'marker on');
  game.settings.hudNextGoal = false; wait(1);
  ok(PR.nextGoal() === null && !hud.markers.next && !/다음:/.test(hud.quest[1]) && /보스 0\/4/.test(hud.quest[1]), 'settings.hudNextGoal === false: no line, no marker, the rest stays');
  game.settings.hudNextGoal = undefined; wait(1); ok(!!hud.markers.next, 'an unset setting means on');
  delete game.settings.hudNextGoal;
  // switch to a story save in the same session
  cues.length = 0; emitted.length = 0;
  const story = newState('', 'story'); story.flags['enemies.noElite'] = true;
  game.loadState(story); game.mode = 'play';
  ok(PR.nextGoal() === null, 'story: nextGoal() is null');
  events.emit('enemy:windup', { enemy: { pos: p.pos.clone() }, attack: { tells: { flash: true } } }); events.emit('enemy:broken', {}); events.emit('weapon:get', {});
  { const s0 = p.state; p.state = 'glide'; p.input.move.y = 1; PR._stuck = PR._try = null; wait(60); p.state = s0; p.input.move.y = 0; ok(!cues.length && !PR._stuck && !PR._try, 'story: a minute of gliding against a wall, no word about steering or the map'); }
  st().essence = 99999; game.sky.hours = 19; wait(30);
  ok(!hud.markers.next && !hud.markers.abyssNext && !hud.markers.xpdrop, 'story: no goal marker, none left over');
  ok(cues.length === 0 && !emitted.includes('progress:canLevel') && !/다음:/.test(hud.quest?.[1] || ''), 'story: no tips, no level-ready line, no goal line');
  ok(st().flags['enemies.noElite'] === true && !st().progress.graceNight, 'story: its own noElite flag is left alone');
  const map = game.sys.screens.map; map._navT = 0; ok(map.navMarkers(0.1).every((m) => m.icon !== '?'), "story: no '?' markers");
  A.enterFloor(0); for (let i = 0; i < 200; i++) { A.update(0.1, game); hud.tick(0.1); }
  ok(A.guide() === null && !cues.some((c) => c.key === 'abyssRule'), 'story B1: no guide, no rule line');
  A.leave();
}

// ================================================================ 11. prewarm
section('미리 데우기(abyss.prewarm)');
{
  fresh(1);
  const roots = [A.group, A.echoGroup].filter(Boolean);
  const snap = () => { const L = []; for (const r of roots) r.traverse((o) => L.push(o.visible)); return L.join(); };
  const before = snap(), s0 = JSON.stringify(st()); emitted.length = 0; cues.length = 0;
  const restore = A.prewarm(game);
  let allOn = true, meshes = 0; for (const r of roots) r.traverse((o) => { if (o.isMesh) { meshes++; for (let q = o; q; q = q.parent) allOn = allOn && q.visible; } });
  ok(roots.length === 2 && meshes > 0 && allOn && before !== snap(), `every abyss mesh can draw (${meshes} meshes)`);
  const again = A.prewarm(game); again?.();
  restore(); restore();
  ok(snap() === before, 'restore() puts every visible flag back (twice is fine)');
  // the train's lights hide themselves while they are off (a computed .visible): prewarm must not freeze that value
  A.trainLights.setOn(0, 1); const lit = A.trainLights.points.visible; A.trainLights.setOn(0, 0);
  ok(lit === true && A.trainLights.points.visible === false, 'self-hiding light points still work afterwards');
  ok(JSON.stringify(st()) === s0 && emitted.length === 0 && cues.length === 0, 'no state, no events, no cues');
}

// ================================================================ 12. '?' on the full map
section("전체 지도의 '?'");
{
  fresh(1);
  const map = game.sys.screens.map, P = PID.camp06, Q = PID.chest01, one = (id) => map.pois().find((o) => o.id === id || o.id === '?' + id);
  // the text of the map tip in screens.js: name, label, recommended level
  const tip = (o) => `${o.name} · ${o.label} · 권장 레벨 ${o.level ?? '?'}`;
  p.pos.set(P.x + 100, 10, P.z);
  ok(!map.seenAt(P.x, P.z) && one('camp06').found === false && one('camp06').icon !== '?', 'nothing is shown under the fog');
  map.reveal(P.x, P.z, 40); map.reveal(Q.x, Q.z, 40);
  const a = one('camp06'), b = one('chest01');
  ok(a.found && a.icon === '?' && tip(a) === '? · 모르는 장소(버거움) · 권장 레벨 ' + P.level && tip(b) === '? · 모르는 장소 · 권장 레벨 ' + Q.level, `a place on known ground that was not visited: "${tip(a)}"`);
  ok(![a, b].some((o) => [o.name, o.label, o.hint, o.type].some((t) => t && (t.includes(P.name) || t.includes(Q.name) || /야영지|상자|camp|chest/.test(t)))) && a.color !== '#b5533a' && a.id !== 'camp06', 'its name, kind and reward stay hidden');
  ok(a.color === '#e0523f' && b.color === '#c9c3b8' && b.level - 1 < UNK_HARD, 'coloured like the compass: red five or more levels above, plain below that');
  ok(map.pois().every((o) => o.icon !== '?' || Number.isFinite(o.level)), 'every ? has its level as text');
  { // the legend in screens.js: one line per type, colour and name of the first place of that type
    const legend = () => map.pois().find((o) => o.type === 'unknown');
    ok(legend().color === '#c9c3b8' && legend().label === '모르는 장소', 'legend: the plain ? stands for unknown places, not the red one');
    const list = map._poiList; map._poiList = function () { return list.call(this).filter((o) => o.id === 'camp06' || o.id === 'chest01').sort((x, y) => (y.id === 'camp06') - (x.id === 'camp06')); };
    ok(legend().color === '#c9c3b8', 'also when a hard place comes first in the table'); map._poiList = list;
  }
  st().ripen = P.level; ok(one('camp06').color === '#c9c3b8', 'at its own level it is plain');
  game.sys.pois._discover(P); ok(one('camp06').icon !== '?' && one('camp06').name === P.name && one('camp06').id === 'camp06', 'once discovered it is an ordinary icon');
  const story = newState('', 'story'); game.loadState(story); game.mode = 'play'; map.reveal(P.x, P.z, 40);
  ok(map.pois().length === 0, 'story: no places on the map');
}

// ================================================================ 13. E beside a rest site, E beside a corpse
section('E: 쉼터와 사람, 시체');
{
  fresh(1); const FIRST = restSitesSystem.site('first'), UP = FIRST.y;
  let view = 0; const rig0 = game.rig.viewYaw, prompt0 = game.ui.prompt; game.rig.viewYaw = () => view; let shown = ''; game.ui.prompt = (h) => { shown = h || ''; };
  // the keeper by the first lamp (home (-276, 340), wandering up to 2 m: here on the lamp's side), with the reach and the priority every villager has (systems/npcs.js)
  const K = new THREE.Vector3(-277.4, UP, 341.4); let talks = 0;
  const npc = game.addInteractable({ pos: () => K, radius: 3.8, priority: 0.3, label: '말 걸기 · 쉼터지기', onInteract: () => talks++ });
  const lamp = restSitesSystem._its.find(([S]) => S === FIRST)[1];
  const pick = (x, z, yaw, from) => { p.pos.set(x, UP, z); p.state = 'ground'; view = yaw; game.currentInteractable = from; restSitesSystem.update(1 / 60, game); game._interactables(); return game.currentInteractable; };
  /** every spot where both are in reach, seen from 12 directions, the talk prompt already up (walked past the keeper): how often E is the wrong one */
  const sweep = () => { const R = { both: 0, talkWins: 0, restWrong: 0, talkReach: 0 };
    for (let x = -284; x <= -272; x += 0.4) for (let z = 336; z <= 349; z += 0.4) {
      const dS = Math.hypot(x - FIRST.x, z - FIRST.z), dK = Math.hypot(x - K.x, z - K.z);
      if (Math.hypot(dS, 0.9) >= REST_PROMPT.reach || dK >= 4.1) continue;
      for (let k = 0; k < 12; k++) { const yaw = k * Math.PI / 6, off = (q) => { const a = Math.atan2(q.x - x, q.z - z) - yaw; return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); };
        const want = dS < dK || (off(FIRST) < REST_PROMPT.look && off(FIRST) < off(K)); R.both++;
        const got = pick(x, z, yaw, npc); if (want && got === npc) R.talkWins++;
        if (!want && dK < dS - 0.6) { R.talkReach++; if (pick(x, z, yaw, lamp) !== npc) R.restWrong++; } }
    } return R; };
  const tick0 = restSitesSystem._promptTick; restSitesSystem._promptTick = () => {}; const old = sweep(); restSitesSystem._promptTick = tick0; const now = sweep();
  console.log(`  쉼터와 사람이 함께 닿는 자리·방향 ${now.both}: 쉼터여야 하는데 말 걸기가 잡힌 것 ${old.talkWins} → ${now.talkWins}`);
  ok(now.both > 100 && old.talkWins > 0 && now.talkWins === 0, 'nearer to the lamp or looking at it: E rests, also right after the talk prompt was up');
  ok(now.talkReach > 0 && now.restWrong === 0, `nearer to the keeper and not looking at the lamp: E talks (${now.talkReach} spots)`);
  // the prompt names the other one, and the keeper is one step away
  pick(FIRST.x + 1, FIRST.z - 1.2, 0, npc); ok(/쉼터 · 첫 흰 등/.test(shown) && /가까이 다가서면: 말 걸기/.test(shown), 'the prompt: ' + shown.replace(/<[^>]+>/g, ' '));
  ok(pick(K.x + 0.8, K.z - 0.6, 0, lamp) === npc, 'beside the keeper: talk');
  // how far the lamp reaches has not changed, and nothing else moves in front of a nearer chest
  ok(pick(FIRST.x, FIRST.z + 3.0, 0, null) === lamp && pick(FIRST.x, FIRST.z + 3.2, 0, null) !== lamp, 'the reach of the lamp is what it was');
  K.set(FIRST.x + 2.2, UP, FIRST.z); const chest = game.addInteractable({ pos: new THREE.Vector3(FIRST.x + 1.5, UP, FIRST.z - 0.5), radius: 2.6, priority: 1.2, label: '상자를 연다', onInteract() {} });
  ok(pick(FIRST.x + 1.0, FIRST.z - 0.6, 0, null) === chest, 'a chest at the feet still comes first');
  game.interactables.splice(game.interactables.indexOf(chest), 1); K.set(-277.4, UP, 341.4);
  { const story = newState('', 'story'); game.loadState(story); game.mode = 'play'; p.pos.set(FIRST.x + 1.4, UP, FIRST.z - 1.8); restSitesSystem.update(1 / 60, game); ok(lamp.priority === 0.2 && lamp.radius === 3, 'story: the numbers of the lamp are untouched'); }
  game.interactables.splice(game.interactables.indexOf(npc), 1); game.rig.viewYaw = rig0; game.ui.prompt = prompt0;

  // corpses: the real enemy system in a bare game
  const { enemiesSystem: E } = await import('../src/systems/enemies.js');
  const its = [], items = { emberPot: 0, oil: 100 }, g2 = { events: new EventBus(), physics, scene: new THREE.Scene(), mode: 'play', time: 0, state: { mode: 'open', chapter: 1, ripen: 1, ledger: {}, items, flags: {}, progress: { regions: [0], bosses: {} } }, sky: { hours: 12, day: 1 }, sys: {}, ui: null, input: { pressed: () => false }, flag: () => null, addInteractable: (it) => (its.push(it), it), hitstop() {}, rig: { shake() {}, viewYaw: () => 0 }, fx: { emit() {} }, player: { pos: new THREE.Vector3(), lantern: false } };
  E.init(g2); const burn = its.find((it) => it.low); E._burnTarget = { pos: new THREE.Vector3() };
  ok(burn && !burn.enabled(), 'open, no ember and no lit lantern: no prompt over a corpse');
  items.emberPot = 1; ok(burn.enabled() && /불씨 단지/.test(burn.label()), 'with an ember pot: ' + burn.label());
  items.emberPot = 0; g2.player.lantern = true; ok(burn.enabled() && /등불 기름/.test(burn.label()), 'with the lantern lit: ' + burn.label());
  items.oil = 3; ok(!burn.enabled(), 'not with an empty lantern');
  g2.state.mode = 'story'; g2.player.lantern = false; ok(burn.enabled() && /불씨가 필요하다/.test(burn.label()), 'story: unchanged, the need is part of the prompt — ' + burn.label());
}

console.error = origErr;
console.log(`\n${fails ? 'FAILED' : 'OK'} — ${checks - fails}/${checks} checks, ${errors} console errors`);
if (fails || errors) process.exit(1);
process.exit(0);
