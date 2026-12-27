// Open-world mode check (docs/OPEN_WORLD.md) with the real modules: Game.newGame / save / load (src/game.js prototype over a
// headless shell), the real heightfield, physics world, Walker, save schema and the systems that carry the conversion
// (progress, stats, items, contracts, quests, bosses, regression, restSites, abyss, bells, daily, ranking, loot).
// Covers: new open game (weapon, glide, lit first site, daytime, no quest) · rest sites discover-to-unlock + fast travel ·
// every boss startable by proximity with no quest, rewards, rematch · abyss gate at 3 bosses · level up without a memory cost ·
// death → respawn + XP marker → retrieve · save/load round trip · old-format save loads as story mode · story new game intact ·
// tier and XP pace tables (printed).
// Run: node --import ./tools/_nocss.mjs tools/openworld.test.mjs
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

const { bake, regionAt } = await import('../src/world/heightfield.js');
bake();
const { physics } = await import('../src/world/physicsWorld.js');
const { restoreMask } = await import('../src/world/restore.js');
restoreMask.build();
restoreMask.wave = () => {};
const { EventBus } = await import('../src/core/events.js');
const { newState, migrate, readSlot, writeSlot, slotSummaries } = await import('../src/core/save.js');
const { Walker } = await import('../src/player/walker.js');
const { Game } = await import('../src/game.js');
const P = await import('../src/systems/progress.js');
const { progressSystem } = P;
const { statsSystem } = await import('../src/systems/stats.js');
const { itemsSystem, charmSlotsForLevel, openUpgradeCost } = await import('../src/systems/items.js');
const { contractsSystem, OPEN_SLOT2_LEVEL } = await import('../src/systems/contracts.js');
const { questsSystem } = await import('../src/systems/quests.js');
const { bossesSystem: B, OPEN_TRIGGER_R } = await import('../src/systems/bosses.js');
const { regressionSystem } = await import('../src/systems/regression.js');
const { restSitesSystem, SITES, DISCOVER_R } = await import('../src/systems/restSites.js');
const { abyssSystem } = await import('../src/systems/abyss.js');
const { bellsSystem } = await import('../src/systems/bells.js');
const { dailySystem } = await import('../src/systems/daily.js');
const { rankingSystem } = await import('../src/systems/ranking.js');
const { lootSystem } = await import('../src/systems/loot.js');
const M = await import('../src/data/memories.js');
const { BOSSES, BOSS_COMMON } = await import('../src/data/bosses.js');
const { UPGRADE_COSTS } = await import('../src/data/items.js');
const { REGIONS } = await import('../src/data/regions.js');

// ---------------------------------------------------------------- headless shell around the real Game prototype
const events = new EventBus();
const log = [];
events.on('*', (e) => log.push(e.type));
const hudLog = [];
const game = Object.create(Game.prototype);
Object.assign(game, {
  THREE, events, physics, restore: restoreMask, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000),
  renderer: { domElement: { height: 720 }, compile() {} }, canvas: { style: {} },
  systems: [], sys: {}, interactables: [], mode: 'title', slot: 1, settings: {}, cutsceneDepth: 0, time: 0, frame: 0, hudVisible: true, interior: null,
  input: { pressed: () => false, isDown: () => false, enabled: true, releaseLock() {}, requestLock() {}, bindings: {} },
  audio: { sfx() {}, start() {}, setVolumes() {}, hasSfx: () => false },
  ui: { root: new El('div'), toast: (t) => log.push('toast:' + t), subtitle: (t) => log.push('sub:' + t), showBanner: (t, s) => log.push('banner:' + t + '|' + s), prompt() {}, fade: async () => {}, modalOpen: false, setScreen() {}, openModal: () => () => {} },
  rig: { cine: null, playShot(s) { this.cine = { ...s, t: 0 }; }, stopShot() { this.cine = null; }, snap() {}, shake() {}, punchZoom() {}, viewYaw: () => 0 },
  sky: { hours: 3, day: 1, paused: false, dome: { visible: true }, clouds: { visible: true }, sun: { visible: true }, hemi: { visible: true } },
  water: { mesh: { visible: true } }, terrain: { group: { visible: true }, buildAll() {} },
  applySettings() {}, hitstop() {},
  _warnedStorage: true,
});
game.state = newState();
game.player = new Walker(events);
game.player.game = game;
// stand-ins for systems outside this check
const registered = new Set();
game.sys.enemies = { register(e) { registered.add(e); }, unregister(e) { registered.delete(e); }, spawn(kind, x, z) { return { kind, alive: true, pos: new THREE.Vector3(x, 0, z) }; }, respawnAll() { log.push('respawnAll'); }, hittables: () => [...registered] };
game.sys.hud = { loot(e) { hudLog.push(e); }, cue(t) { hudLog.push({ cue: t }); }, setBoss() {}, setQuest(t, x) { this.quest = [t, x]; }, setMarker(id, m) { this.markers[id] = m; }, markers: {}, quest: null };
const systems = [progressSystem, statsSystem, itemsSystem, contractsSystem, B, lootSystem, regressionSystem, rankingSystem, restSitesSystem, abyssSystem, bellsSystem, questsSystem, dailySystem];
for (const s of systems) game.addSystem(s);
for (const s of systems) { try { await s.init(game); } catch (e) { console.error('[init]', s.name, e); } }

const DT = 1 / 60;
async function tick(sec) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) {
    game.time += DT; game.frame++;
    for (let k = 0; k < 2; k++) { game.player.step(1 / 120); for (const s of systems) s.fixed?.(1 / 120, game); }
    for (const s of systems) s.update?.(DT, game);
    if (game.rig.cine) { const c = game.rig.cine; c.t += DT; c.fn?.(Math.min(1, c.t / c.duration), c.t); if (c.t >= c.duration && !c.hold) game.rig.cine = null; }
    if (regressionSystem.seq) regressionSystem._tick(DT);
    if (i % 20 === 0) await new Promise((r) => setImmediate(r));
  }
}
/** Await a promise that needs game time to pass (timeline waits inside rest / fast travel). */
async function during(promise, max = 20) {
  let done = false, val;
  promise.then((v) => { done = true; val = v; }, (e) => { done = true; console.error(e); });
  for (let t = 0; t < max && !done; t += 0.25) await tick(0.25);
  if (!done) console.error('promise did not settle in ' + max + ' s of game time');
  return val;
}
const place = (x, z, y) => { const p = game.player; p.teleport(x, y ?? physics.groundAt(x, z, 9999).y + 0.05, z, 0); p.iframe = 0; };
const st = () => game.state;

// ================================================================ 1. new open-world game
section('새 게임(자유 탐험)');
game.newGame(1, '', { mode: 'open' });
game.mode = 'play';
ok(st().mode === 'open' && progressSystem.isOpenWorld(), 'mode is open');
ok(st().gear.weapons.length === 1 && st().gear.weapons[0].id === 'pipe' && itemsSystem.currentWeaponId() === 'pipe', 'starting weapon: pipe');
ok(game.player.abilities.cloak === true && st().flags['ability.cloak'] === true, 'glide from the start');
contractsSystem._applyAbilities();
ok(game.player.abilities.cloak === true, 'contracts re-evaluation keeps the glide');
ok(st().items.flask === 3 && st().items.flaskMax === 3, 'flasks 3/3');
ok(restSitesSystem.isUnlocked('first') && restSitesSystem.isVisited('first') && st().rest.last === 'first', 'first rest site lit and discovered');
ok(game.sky.hours >= 7 && game.sky.hours <= 16, 'daytime start: ' + game.sky.hours);
{
  const S = restSitesSystem.site('first'), p = game.player.pos;
  ok(Math.hypot(p.x - S.x, p.z - S.z) < 5, 'spawn at the first rest site');
  const A = B.arenaOf('scale');
  ok(A.x === BOSSES.scale.open.arena.x && A.r === BOSSES.scale.open.arena.r, 'open mode uses the relocated scale arena');
  ok(Math.hypot(p.x - A.x, p.z - A.z) > A.r + 8, 'spawn is outside the scale arena / fog wall: ' + Math.hypot(p.x - A.x, p.z - A.z).toFixed(1) + ' m from a ' + A.r + ' m arena');
  // no outdoor rest site sits inside any open-mode arena (a respawn after a boss death is always outside the fog wall)
  for (const id of ['scale', 'neulbom', 'minkyu']) {
    const Ar = B.arenaOf(id);
    let near = Infinity, who = '';
    for (const S2 of SITES) { if (S2.interior != null) continue; const sp = restSitesSystem.spawnFor(S2.id); const d = Math.min(Math.hypot(S2.x - Ar.x, S2.z - Ar.z), Math.hypot(sp.x - Ar.x, sp.z - Ar.z)) - Ar.r; if (d < near) { near = d; who = S2.id; } }
    ok(near > 3, `${id}: nearest rest site (${who}) and its respawn point are ${near.toFixed(1)} m outside the arena`);
    const c = B.challengePos(id);
    ok(Math.hypot(c.x - Ar.x, c.z - Ar.z) < Ar.r - 3 && Math.hypot(c.x - Ar.x, c.z - Ar.z) > 5, `${id}: challenge marker stands inside the arena, away from the boss`);
  }
}
ok(questsSystem.active().length === 0 && !st().flags['q.M01'] && questsSystem.storyOn() === false, 'no quest active, story engine off');
ok(questsSystem.start('M01') === false && !st().flags['q.M01'], 'quests.start is a no-op');
ok(st().chapter === 1, 'chapter stays 1');
ok(statsSystem.addSugar(50, 'test') === 0 && st().sugar === 0, 'sugar frozen at 0');
ok(regressionSystem.addClock(3, 'test') === 0 && st().ledger.clock === 0, 'harvest clock frozen at 0');
ok(dailySystem.active() === false && dailySystem.start() === null && dailySystem.hudLine() === null, 'no daily quota');
ok(rankingSystem.revealed() === false, 'ranking off');
ok(st().name === P.OPEN_PLAYER_NAME, 'no registration: default name ' + st().name);
await tick(1.2);
ok(st().progress.regions.includes(regionAt(game.player.pos.x, game.player.pos.z)), 'start region discovered');
ok(!game.sys.bosses.active, 'no boss fight starts at spawn');
ok(Array.isArray(game.sys.hud.quest) && game.sys.hud.quest[0] === '목표' && /보스 0\/4/.test(game.sys.hud.quest[1]) && /봉화 0\/5/.test(game.sys.hud.quest[1]) && /최종 던전: 보스 3체 필요/.test(game.sys.hud.quest[1]), 'objective tracker: ' + JSON.stringify(game.sys.hud.quest));
{
  const u = progressSystem.ui();
  ok(u.mode === 'open' && u.level === 1 && u.xp === 0 && u.xpNext === M.levelNeed(1) && u.coins === 0 && u.objectives.length === 3 && u.canLevelUp === false, 'progress.ui() ' + JSON.stringify({ level: u.level, xp: u.xp, xpNext: u.xpNext, coins: u.coins }));
}

// ================================================================ 2. tier / region level tables
section('진행 단계와 지역 권장 레벨');
{
  const rows = [[1, 0, 1], [5, 0, 2], [8, 1, 3], [12, 2, 4], [16, 3, 5], [20, 3, 6], [21, 4, 6], [40, 4, 6]];
  console.log('  레벨  보스  지역 → 단계');
  for (const [L, b, r] of rows) console.log(`  ${String(L).padStart(4)}  ${String(b).padStart(4)}  ${String(r).padStart(4)} → ${P.tierFrom(L, b, r)}`);
  ok(P.tierFrom(1, 0, 1) === 1 && P.tierFrom(8, 1, 3) === 2 && P.tierFrom(12, 2, 4) === 3 && P.tierFrom(16, 3, 5) === 4 && P.tierFrom(20, 3, 6) === 5 && P.tierFrom(21, 4, 6) === 6, 'tier formula examples');
  let mono = true;
  for (let L = 1; L < 40; L++) for (let b = 0; b <= 4; b++) for (let r = 1; r <= 6; r++) if (P.tierFrom(L + 1, b, r) < P.tierFrom(L, b, r)) mono = false;
  ok(mono, 'tier never drops with level');
  const lv = REGIONS.map((R, i) => progressSystem.regionLevel(i));
  console.log('  지역 권장 레벨: ' + REGIONS.map((R, i) => `${R.name} ${lv[i]}`).join(' · '));
  ok(lv.join() === '1,4,7,10,13,16', 'regionLevel = 1,4,7,10,13,16');
  ok(progressSystem.tier() === 1 && progressSystem.chapterEq() === 3, 'open game starts at tier 1 (elite rolls allowed: chapterEq 3)');
}

// ================================================================ 3. rest sites: discover to unlock, fast travel
section('쉼터: 발견하면 열린다');
{
  ok(!restSitesSystem.isUnlocked('gate') && !restSitesSystem.isUnlocked('yeommak') && !restSitesSystem.isUnlocked('binul'), 'other sites start dark');
  const n0 = hudLog.length;
  const G = restSitesSystem.site('gate');
  place(G.x + DISCOVER_R + 20, G.z + 6);
  await tick(0.8);
  ok(!restSitesSystem.isUnlocked('gate'), 'not discovered from ' + (DISCOVER_R + 20) + ' m');
  place(G.x + 9, G.z + 9);
  await tick(0.8);
  ok(restSitesSystem.isUnlocked('gate') && restSitesSystem.isVisited('gate') && st().progress.sites.gate === true, 'walking close lights the site');
  ok(hudLog.slice(n0).some((e) => e.tag === '쉼터 발견'), 'discovery is announced');
  const Y = restSitesSystem.site('yeommak');
  place(Y.x + 6, Y.z + 4);
  await tick(0.8);
  ok(restSitesSystem.isUnlocked('yeommak') && (st().trust.yeommak | 0) === 0, 'village hearth opens with no trust and no chapter');
  ok(await during(restSitesSystem.fastTravel('gate')) === true, 'fast travel to a discovered site');
  ok(Math.hypot(game.player.pos.x - G.x, game.player.pos.z - G.z) < 6, 'arrived at the site');
  ok(await during(restSitesSystem.fastTravel('moss')) === false, 'no fast travel to an undiscovered site');
  ok(await restSitesSystem.rest('gate', { instant: true }) === true && st().rest.last === 'gate', 'resting sets the respawn site');
  ok(itemsSystem.shopList('native', 'yeommak').length >= 5 && itemsSystem.shopList('native', 'yeommak').every((e) => e.price.salt > 0), 'village shop sells for coins from the start');
  ok(itemsSystem.shopList('native', 'yeommak').some((e) => e.key === 'ow_tonic') && !itemsSystem.shopList('native', 'yeommak').some((e) => e.key === 'ow_ampoule'), 'tier-gated stock (tier 1)');
}

// ================================================================ 4. bosses without quests, abyss gate
section('보스: 퀘스트 없이, 도전 표식에서 E로 시작한다(걸어 들어가서는 시작하지 않는다)');
const xpBefore = () => st().essence;
async function fightAndKill(id, how) {
  const b = B.bosses[id], A = B.arenaOf(id);
  if (how === 'walk') {
    // walking to the middle of the arena must NOT start the fight in open mode
    place(A.x + 3, A.z + 2, A.interior ? A.y + 0.05 : undefined);
    await tick(0.8);
    ok(!B.active && b.state === 'dormant', `${id}: no proximity start`);
    const c = B.challengePos(id);
    place(c.x + 1, c.z + 0.5, A.interior ? A.y + 0.05 : undefined);
    await tick(0.1);
    const lbl = B.challengeLabel(id);
    ok(B.canChallenge(id) === true && /^보스에 도전한다: /.test(lbl) && lbl.includes(`권장 레벨 ${BOSSES[id].open.level}`) && lbl.includes(BOSSES[id].open.name), `${id}: prompt "${lbl}"`);
    const it = game.interactables.find((x) => x.enabled && x.enabled() && typeof x.label === 'function' && x.label() === lbl);
    ok(!!it && it.pos().distanceTo(game.player.pos) < it.radius, `${id}: the challenge interactable is in reach at the marker`);
    it?.onInteract(game);
    await tick(0.1);
    ok(b.name === BOSSES[id].open.name && !/작황|선별관|마름/.test(b.name), `${id}: plain boss name "${b.name}"`);
    ok(b.hpMax === (BOSSES[id].open.hp ?? BOSSES[id].open.phaseHp[0]), `${id}: open-mode HP ${b.hpMax}`);
  } else ok(B.rematch(id) === true, `${id}: rematch starts`);
  const started = B.active === b && b.fighting;
  ok(started, `${id}: fight started (${how})`);
  if (!started) return { xp: 0, coin: 0 };
  await tick(0.5);
  const xp0 = st().essence, c0 = st().salt;
  b.defeat('killed');
  await tick(5);
  return { xp: st().essence - xp0, coin: st().salt - c0 };
}
{
  for (const id of ['scale', 'neulbom', 'minkyu', 'root']) ok(B.isOpen(id) === true, `${id}: arena armed with no quest`);
  ok(abyssSystem.isOpen() === false && progressSystem.abyssOpen() === false, 'abyss closed at 0 bosses');
  // the closed throat spits the player back with a clear message
  { const n0 = hudLog.length; place(0, 0, 150); abyssSystem._checkThroat?.(); ok(!game.interior && hudLog.slice(n0).some((e) => e.cue && /보스 3체/.test(e.cue)), 'closed abyss: message says 3 bosses'); }
  let down = 0;
  for (const id of ['scale', 'neulbom', 'minkyu']) {
    game.player.hp = game.player.hpMax;
    const r = await fightAndKill(id, 'walk');
    down++;
    ok(r.xp === M.OPEN_BOSS_XP[id] && r.coin === M.OPEN_BOSS_COIN[id], `${id}: first-kill reward xp ${r.xp} coin ${r.coin}`);
    ok(B.isDead(id) && progressSystem.bossesDown() === down && progressSystem.bossKills(id) === 1, `${id}: recorded (bosses down ${progressSystem.bossesDown()})`);
    ok(abyssSystem.isOpen() === (down >= 3), `abyss ${down >= 3 ? 'open' : 'closed'} at ${down} bosses`);
    ok(!B.active, `${id}: fight over`);
  }
  ok(B.pendingChoice == null && st().flags['boss.neulbom.choice'], 'B2 choice resolves by itself in open mode');
  ok(/보스 3\/4/.test(progressSystem.objectives()[0].text) && /열렸다/.test(progressSystem.objectives()[2].text), 'objectives after 3 bosses: ' + progressSystem.objectives().map((o) => o.text).join(' / '));
  // rematch after a rest: reduced rewards, count unchanged
  ok(B.canRematch('scale') === false, 'no rematch before a rest');
  place(-280, 349);
  await restSitesSystem.rest('first', { instant: true });
  const A = B.arenaOf('scale');
  place(A.x + 2, A.z + 2);
  ok(B.canRematch('scale') === true, 'rematch armed by a rest');
  const r2 = await fightAndKill('scale', 'rematch');
  ok(r2.xp === Math.round(M.OPEN_BOSS_XP.scale * M.OPEN_BOSS_REMATCH) && r2.coin === Math.round(M.OPEN_BOSS_COIN.scale * M.OPEN_BOSS_REMATCH), `scale rematch pays the reduced share: xp ${r2.xp} coin ${r2.coin}`);
  ok(progressSystem.bossesDown() === 3 && progressSystem.bossKills('scale') === 2, 'rematch does not add to the boss count');
  // final boss in the abyss
  abyssSystem.enterFloor(3, { teleport: false });
  game.player.hp = game.player.hpMax;
  const r4 = await fightAndKill('root', 'walk');
  ok(r4.xp === M.OPEN_BOSS_XP.root, 'root: reward xp ' + r4.xp);
  ok(progressSystem.bossesDown() === 4, 'all four bosses down');
  await tick(6);
  ok(st().progress.ended === true && st().ending === 'open' && log.includes('progress:ending'), 'open-world ending recorded after the final boss');
  ok(lootSystem.canNextCycle() === true, 'next cycle available');
  if (game.interior) { abyssSystem.leave?.(); }
  place(-280, 349);
}

// ================================================================ 5. level up: XP only
section('레벨 업: 경험치만 든다');
{
  st().essence = 0; st().ripen = 1; st().perks = { picks: [], pending: 0, offer: null };
  ok(statsSystem.canLevelUp() === false && statsSystem.levelUp('vit') === false, 'cannot level without XP');
  const need = statsSystem.need();
  ok(need === M.levelNeed(1), 'need(1) = ' + need);
  statsSystem.addEssence(need + 7, 'test');
  const vit0 = st().stats.vit, hp0 = statsSystem.derived.hpMax, pen0 = st().hp.maxPenalty || 0;
  ok(statsSystem.canLevelUp() === true, 'can level up');
  ok(statsSystem.levelUp('vit') === true, 'levelUp(vit)');
  await tick(0.1);
  ok(st().ripen === 2 && st().stats.vit === vit0 + 1 && st().essence === 7, 'level 2, vit +1, XP spent');
  ok(statsSystem.derived.hpMax === hp0 + 8, 'max hp +8');
  ok(Object.values(st().memories || {}).filter((v) => v === 'burned').length === 0 && (st().origin.burnedLetters || []).length === 0, 'no memory burned');
  ok((st().hp.maxPenalty || 0) === pen0 && st().sugar === 0, 'no hp cost, no sugar');
  ok(statsSystem.confirmRipen({ type: 'hp' }) === false, 'story ripen (memory / hp cost) is off');
  statsSystem.addEssence(M.levelNeed(2), 'test');
  ok(statsSystem.levelUp('str') === true && st().ripen === 3 && st().perks.pending === 1, 'perk choice at level 3');
  ok(statsSystem.levelUp('nope') === false, 'unknown stat refused');
  ok(charmSlotsForLevel(1) === 2 && charmSlotsForLevel(6) === 3 && charmSlotsForLevel(12) === 4, 'charm slots by level 2 → 4');
  // the price the smith really asks (whatever table it comes from), and the open conversion of the shared table when it exists
  const info = itemsSystem.upgradeInfo(0);
  ok(info.cost.lv === 1 && !info.cost.essence && info.cost.salt === 30, 'upgrade +1 costs coins only: ' + info.cost.salt);
  if (openUpgradeCost && UPGRADE_COSTS?.[0]) { const c = openUpgradeCost(UPGRADE_COSTS[0]); ok(c.essence === 0 && c.salt === info.cost.salt, 'the shared cost table converts to the same price: ' + c.salt); }
  ok(info.cost.essence === 0 && info.reason !== 'essence' && info.reason !== 'trust', 'upgradeInfo: no XP cost, no trust gate');
  const C = st().contracts;
  ok(C.open === 1, 'one contract slot at first');
  st().ripen = OPEN_SLOT2_LEVEL; contractsSystem._syncOpenSlots();
  ok(C.open === 2, 'second contract slot at level ' + OPEN_SLOT2_LEVEL);
}

// ================================================================ 6. death: respawn + XP marker
section('죽음: 마지막 쉼터에서 다시, 경험치는 그 자리에');
{
  await restSitesSystem.rest('gate', { instant: true });
  st().essence = 500;
  place(-200, 420);
  const dx = game.player.pos.x, dz = game.player.pos.z;
  const clock0 = st().ledger.clock, deaths0 = st().ledger.deaths || 0;
  game.player.die({ kind: 'test' });
  ok(game.player.state === 'dead' && regressionSystem.isRewinding(), 'dead, respawn sequence running');
  await tick(4);
  const G = restSitesSystem.site('gate');
  ok(game.player.state !== 'dead' && Math.hypot(game.player.pos.x - G.x, game.player.pos.z - G.z) < 6, 'respawned at the last rested site');
  ok(game.player.hp === game.player.hpMax, 'full health');
  ok(st().essence === 0 && st().mark && st().mark.essence === 500 && Math.hypot(st().mark.x - dx, st().mark.z - dz) < 3, 'carried XP left at the death spot');
  ok(st().ledger.clock === clock0 && st().ledger.deaths === deaths0 + 1 && !(st().ledger.due || []).length && !regressionSystem.bill, 'no clock step, no bill');
  ok(!log.includes('rewind:start') && log.includes('death:respawn') && log.includes('respawnAll'), 'no rewind cutscene; enemies respawn');
  ok(!regressionSystem.isRewinding(), 'sequence finished');
  const d = progressSystem.xpDrop();
  ok(d && d.xp === 500, 'progress.xpDrop() ' + JSON.stringify(d));
  await tick(0.6);
  ok(game.sys.hud.markers.xpdrop && game.sys.hud.markers.xpdrop.x === st().mark.x, 'compass marker on the dropped XP');
  // retrieve
  place(st().mark.x + 0.5, st().mark.z + 0.5);
  ok(regressionSystem.markIt.enabled() === true && /되찾기 \(500\)/.test(regressionSystem.markIt.label()), 'marker prompt: ' + regressionSystem.markIt.label());
  regressionSystem.markIt.onInteract();
  ok(st().essence === 500 && st().mark === null, 'XP retrieved');
  // die twice before retrieving: the first drop is lost
  place(-210, 430); game.player.die({ kind: 'test' }); await tick(4);
  ok(st().mark?.essence === 500 && st().essence === 0, 'second death drops 500');
  st().essence = 80;
  place(-230, 400); game.player.die({ kind: 'test' }); await tick(4);
  ok(st().mark?.essence === 80, 'dying again before retrieving loses the earlier drop');
  ok(st().sugar === 0 && st().ledger.clock === 0 && !st().ending?.includes?.('harvest'), 'no sugar, no clock, no harvest ending');
}

// ================================================================ 7. save / load round trip
section('저장과 불러오기');
{
  const snap = { level: st().ripen, bosses: progressSystem.bossesDown(), sites: restSitesSystem.sites.filter((s) => restSitesSystem.isUnlocked(s)).map((s) => s.id).join(), regions: st().progress.regions.join(), mark: st().mark?.essence };
  ok(game.save() !== undefined, 'save');
  const raw = readSlot(1);
  ok(raw && raw.mode === 'open' && raw.progress && raw.pois && raw.bounties && 'xpDrop' in raw, 'save carries mode, progress, pois, bounties, xpDrop');
  ok(slotSummaries()[0].mode === 'open' && slotSummaries()[0].bosses === 4, 'slot summary: open mode, bosses 4');
  game.newGame(2, '', { mode: 'open' });
  ok(progressSystem.bossesDown() === 0 && st().ripen === 1, 'fresh game in another slot is clean');
  ok(game.loadSlot(1) === true, 'load slot 1');
  ok(st().mode === 'open' && st().ripen === snap.level && progressSystem.bossesDown() === snap.bosses && st().progress.regions.join() === snap.regions, 'level, bosses, regions restored');
  ok(restSitesSystem.sites.filter((s) => restSitesSystem.isUnlocked(s)).map((s) => s.id).join() === snap.sites, 'discovered sites restored: ' + snap.sites);
  ok(game.player.abilities.cloak === true, 'glide after load');
  ok(st().mark?.essence === snap.mark, 'XP marker restored');
  ok(questsSystem.active().length === 0, 'still no quest after load');
  ok(abyssSystem.isOpen() === true, 'abyss still open after load');
}

// ================================================================ 8. old saves and the story mode
section('옛 세이브와 이야기 모드');
{
  const old = JSON.parse(JSON.stringify(newState('정다온', 'story')));
  for (const k of ['mode', 'progress', 'pois', 'bounties', 'xpDrop']) delete old[k];
  old.chapter = 3; old.flags['q.M01'] = 'done'; old.flags['q.M02'] = 'done'; old.flags['q.M03'] = 'done'; old.ripen = 4; old.sugar = 22; old.ledger.clock = 2;
  const m = migrate(JSON.parse(JSON.stringify(old)));
  ok(m.mode === 'story' && m.progress && m.pois && m.bounties, 'old-format save migrates to story mode with the new fields');
  writeSlot(3, old);
  ok(game.loadSlot(3) === true && st().mode === 'story' && progressSystem.isOpenWorld() === false, 'old save loads as story mode');
  ok(st().chapter === 3 && st().ripen === 4 && st().sugar === 22 && st().ledger.clock === 2, 'story values untouched');
  ok(progressSystem.tier() === 2 && progressSystem.chapterEq() === 3, 'story tier follows the chapter');
  ok(game.player.abilities.cloak === false, 'no free glide in a story save');
  ok(restSitesSystem.isUnlocked('binul') === true && restSitesSystem.isUnlocked('moss') === false, 'story rest sites still unlock by chapter');
  ok(statsSystem.need() === M.ripenNeed(4) && statsSystem.levelUp('vit') === false, 'story growth keeps the ripen rules');
  ok(statsSystem.addSugar(5, 'debug') === 27, 'story sugar still moves');
  ok(abyssSystem.isOpen() === false && B.isOpen('minkyu') === false, 'story gates intact');
  // a new story game starts the quest chain
  game.newGame(3, '정다온', { mode: 'story' });
  ok(st().mode === 'story' && st().flags['q.M01'] === 'active' && questsSystem.storyOn() === true, 'new story game: M01 active');
  ok(game.player.abilities.cloak === false && st().time !== P.OPEN_START_HOUR, 'story game: prologue start, no glide');
  ok(game.loadSlot(1) === true && st().mode === 'open' && questsSystem.active().length === 0, 'back to the open save: story engine off again');
}

// ================================================================ 8b. review follow-ups (ending from state, rematch flag, shrine replays) + integration items
section('검토 후속: 끝 카드 · 보스 재도전 · 도전 제단');
{
  // --- rematch must not un-kill the boss (bosses.js): the saved dead flag stays set while the rematch runs, and after an abort
  game.player.hp = game.player.hpMax;
  place(-280, 349);
  await restSitesSystem.rest('first', { instant: true });
  const A = B.arenaOf('scale'), bs = B.bosses.scale;
  place(A.x + 2, A.z + 2);
  ok(B.canRematch('scale') === true, 'rematch armed again by a rest');
  ok(B.rematch('scale') === true && B.active === bs && bs.fighting, 'rematch running');
  ok(st().flags['boss.scale.dead'] === true && B.isDead('scale') === true && bs.dead === false, 'during a rematch the saved dead flag stays set (boss object fights as alive)');
  game.save();
  ok(slotSummaries().find((s) => s.slot === 1)?.bosses === 4 && progressSystem.bossesDown() === 4, 'slot summary / boss count keep the boss while a rematch runs');
  B.abort('test');
  ok(!B.active && bs.state === 'dead' && bs.dead === true && B.isDead('scale') === true, 'failed rematch: boss stays defeated (state ' + bs.state + ')');
  ok(B.canRematch('scale') === true, 'failed rematch can be tried again');
  place(A.x + 3, A.z + 2); await tick(0.8);
  ok(!B.active, 'failed rematch: walking in does not start the fight as if the boss were alive');
  ok(progressSystem.bossesDown() === 4 && progressSystem.bossKills('scale') === 2, 'failed rematch does not change the records');
  // progress.onLoad re-asserts the flag from progress.bosses; slot summaries count progress.bosses too
  st().flags['boss.scale.dead'] = false;
  { const raw = JSON.parse(JSON.stringify(st())); writeSlot(2, raw); ok(slotSummaries().find((s) => s.slot === 2)?.bosses === 4, 'slotSummaries counts progress.bosses when a dead flag is missing'); }
  progressSystem.onLoad(st(), game);
  ok(st().flags['boss.scale.dead'] === true, 'onLoad restores boss.<id>.dead from progress.bosses');

  // --- ending derives from state (progress.js): the timer is re-armed after a reload inside the 5 s window
  st().progress.ended = false; st().ending = null;
  progressSystem.onLoad(st(), game); // what a reload does: the in-memory timer is gone
  ok(progressSystem._endT === 0, 'reload clears the in-memory ending timer');
  { const n0 = log.length; await tick(7); ok(st().progress.ended === true && st().ending === 'open' && log.slice(n0).includes('progress:ending'), 'ending re-armed from state after a reload (root down, not ended)'); }
  ok(lootSystem.canNextCycle() === true, 'next cycle unlocked after the re-armed ending');
  // reloaded while the card was up: ended is saved, the player stands in the root arena → moved to a surface site, next cycle stays open
  abyssSystem.enterFloor(3, { teleport: false });
  { const R = B.arenaOf('root'); place(R.x + 3, R.z + 2, R.y + 0.05); }
  ok(!!game.interior && progressSystem._inRootArena() === true, 'set-up: standing in the root arena');
  st().ending = null;
  progressSystem.onLoad(st(), game);
  ok(st().ending === 'open' && lootSystem.canNextCycle() === true, 'ended save: next cycle unlocked on load');
  await tick(0.3);
  ok(!game.interior && !physics.interior && game.player.pos.y > -100, 'ended save loaded in the root arena: moved to a surface rest site (y ' + game.player.pos.y.toFixed(0) + ')');
  if (game.interior) abyssSystem.leave?.();
  place(-280, 349);

  // --- shrine trials: a passed shrine needs rests before it can be replayed (pois.js)
  const { poisSystem } = await import('../src/systems/pois.js');
  const { POIS, POI_RULES } = await import('../src/data/pois.js');
  const ps = Object.create(poisSystem);
  Object.assign(ps, { game, trial: null, live: new Map(), _owner: new Map(), _refreshBeams() {}, _refreshChests() {}, _discover() { return true; } });
  const SH = POIS.find((p) => p.type === 'shrine');
  st().pois = st().pois || {};
  delete st().pois[SH.id];
  ok(ps.armed(SH) === true && ps.trialRestsLeft(SH) === 0, 'fresh shrine can be started');
  st().pois[SH.id] = { d: 1, c: 1, o: 1, r: 0 };
  ok(ps.armed(SH) === false && ps.trialRestsLeft(SH) === POI_RULES.shrineRearmRests, 'passed shrine: locked for ' + POI_RULES.shrineRearmRests + ' rests');
  ok(ps._startTrial(SH) === false && ps.trial === null, 'passed shrine cannot be replayed at once');
  for (let i = 0; i < POI_RULES.shrineRearmRests - 1; i++) ps._onRest();
  ok(ps.armed(SH) === false && ps.trialRestsLeft(SH) === 1, 'one rest short: still locked');
  ps._onRest();
  ok(ps.armed(SH) === true && ps.trialRestsLeft(SH) === 0, 'after enough rests the shrine opens again');
  ps._startTrial(SH);
  ok(ps.trial && ps.trial.P === SH, 're-armed shrine starts');
  ps.trial = null;
  // POI layer and bounty boards are open-mode only
  const { bountiesSystem } = await import('../src/systems/bounties.js');
  const bs2 = Object.create(bountiesSystem); bs2.game = game;
  ok(ps.enabled() === true && bs2.enabled() === true, 'POIs and bounty boards run in open mode');
  st().mode = 'story';
  ok(ps.enabled() === false && bs2.enabled() === false && bs2.take('yeommak', 0) === false, 'POIs and bounty boards are off in story mode');
  st().mode = 'open';

  // --- integration items: reaper slot reserved for the rim hidden boss, slope bands, plain words
  const { ENEMIES } = await import('../src/data/enemies.js');
  ok(ENEMIES.reaper.reserve === 1 && ENEMIES.reaper.pool - ENEMIES.reaper.reserve === 2, 'reaper pool keeps one slot for the hidden boss (night reapers still use 2)');
  ok(POIS.some((p) => p.boss?.kind === 'reaper'), 'a hidden boss uses the reaper rig');
  const { TUNING } = await import('../src/player/tuning.js');
  const sm = (deg) => Walker.slopeMul(Math.cos(deg * Math.PI / 180));
  ok(sm(30) === 1 && sm(40) > 0.999, 'slopes up to 40° keep full speed');
  ok(sm(45) > 0.7 && sm(49.9) >= TUNING.walk.climbMul - 0.01 && TUNING.walk.climbMul >= 0.55, '40–50° is a steady climb at ≥55% speed: 45° ' + sm(45).toFixed(2) + ', 50° ' + sm(49.9).toFixed(2));
  ok(sm(53) > 0 && sm(53) < TUNING.walk.climbMul && sm(57) === 0 && sm(70) === 0, 'steeper than ~55° is blocked: 53° ' + sm(53).toFixed(2) + ', 57° ' + sm(57));
  const { openText, plain } = await import('../src/data/strings.js');
  ok(openText('진액 +12') === '경험치 +12' && openText('소금 +30') === '은화 +30' && openText('진액이 모자라다.') === '경험치가 모자라다.' && openText('진액 덩이') === '경험치 덩이', 'plain words: essence / salt → 경험치 / 은화');
  ok(openText('소금물 병') === '소금물 병' && openText('소금무덤 해안') === '소금무덤 해안' && openText('소금국') === '소금국', 'plain words leave item and place names alone');
  ok(openText('숙성 촉진제') === '체력 촉진제' && openText('숙성 3단계') === '레벨 3', 'the +20 HP charm is not called a level charm');
  ok(plain({ state: { mode: 'story' } }, '진액 +12') === '진액 +12' && plain(game, '진액 +12') === '경험치 +12', 'plain() only rewrites in open mode');
}

// ================================================================ 9. XP pace
section('경험치 곡선');
{
  console.log('  레벨  다음까지  누적');
  for (const L of [1, 2, 3, 5, 8, 10, 12, 15, 18, 20, 22, 25, 30, 40]) console.log(`  ${String(L).padStart(4)}  ${String(L < M.OPEN_LEVEL_MAX ? M.levelNeed(L) : '—').padStart(8)}  ${String(M.levelTotal(L)).padStart(6)}`);
  const { POIS, POI_RULES } = await import('../src/data/pois.js');
  const poiRaw = POIS.reduce((a, p) => a + (p.reward?.xp || 0), 0);
  const poiAll = Math.round(poiRaw * (POI_RULES.xpMul ?? 1));
  const bossXp = Object.values(M.OPEN_BOSS_XP).reduce((a, b) => a + b, 0);
  const { ENEMIES, REGION_MUL, ESSENCE_REGION_MUL, OPEN_ESSENCE_REGION_MUL, SPAWN_ZONES, scaleStats } = await import('../src/data/enemies.js');
  const { firstKillEssence } = await import('../src/data/loot.js');
  const common = ['chaff', 'unripe', 'shell', 'crab', 'deer', 'mole', 'pilgrim', 'wolf'].map((k) => ENEMIES[k]?.essence).filter(Boolean);
  const avg = common.reduce((a, b) => a + b, 0) / common.length;
  const perKillStory = REGION_MUL.map((m, i) => avg * m * ESSENCE_REGION_MUL[i]);
  const perKill = REGION_MUL.map((m, i) => avg * m * OPEN_ESSENCE_REGION_MUL[i]);
  const kills = (n) => Math.round(perKill.reduce((a, v) => a + v * (n / 6), 0));
  console.log(`  탐험 장소 경험치 합: 표 ${poiRaw} × ${POI_RULES.xpMul ?? 1} = ${poiAll} · 60% = ${Math.round(poiAll * 0.6)} · 보스 4체 ${bossXp} · 봉화 5개 ${5 * 300}`);
  console.log(`  처치 한 번 평균(지역별, 자유 탐험): ${perKill.map((v) => v.toFixed(0)).join(' / ')}   (이야기 모드: ${perKillStory.map((v) => v.toFixed(0)).join(' / ')})`);
  // ---- 초반: 탐험 장소 없이 들판 적만 잡았을 때. 들판 구역 표(SPAWN_ZONES region 0, 정예 제외. 자유 탐험용 표 open이 있으면 그것)의 가중치대로 섞는다.
  const mix = {};
  for (const Z of SPAWN_ZONES) if (Z.region === 0 && !Z.elite) { const T = Z.open || Z.table, w = T.reduce((a, t) => a + t[1], 0); for (const t of T) mix[t[0]] = (mix[t[0]] || 0) + (t[1] / w) * Z.n; }
  const mixW = Object.values(mix).reduce((a, b) => a + b, 0);
  const fieldAvg = Object.entries(mix).reduce((a, [k, w]) => a + scaleStats(ENEMIES[k], 0, 0, 1, 1, true).essence * (w / mixW), 0);
  const firstBonus = Object.keys(mix).reduce((a, k) => a + firstKillEssence(k), 0);
  const killsTo = (L) => Math.ceil(Math.max(0, M.levelTotal(L) - firstBonus) / fieldAvg);
  console.log(`  들판 처치(${Object.entries(mix).map(([k, w]) => `${ENEMIES[k].name} ${Math.round(w / mixW * 100)}%`).join(' · ')}): 한 마리 평균 ${fieldAvg.toFixed(1)}, 첫 처치 보상 합 ${firstBonus}`);
  console.log(`  장소 없이 들판 처치만으로: 레벨 2 = ${killsTo(2)}마리 · 레벨 3 = ${killsTo(3)}마리 · 레벨 4 = ${killsTo(4)}마리`);
  ok(killsTo(4) >= 12 && killsTo(4) <= 22, 'field kills alone reach level 4 (three level-ups) in about 15–20 kills: ' + killsTo(4));
  ok(scaleStats(ENEMIES.chaff, 0, 0).essence === Math.round(ENEMIES.chaff.essence * ESSENCE_REGION_MUL[0]), 'story kill essence unchanged (open flag defaults off)');
  // ---- 한 판: 보스 4체 + 봉화 3개 + 장소 일부 + 처치. 장소 보상에는 단계 보정이 붙는다(× (1 + 0.12 × (단계 − 1)), 한 판 평균 단계 3 → × 1.24)
  const poiAt = (frac) => Math.round(poiAll * frac * 1.24);
  const scen = [['적게(장소 45%·처치 200)', poiAt(0.45), 200], ['중간(장소 60%·처치 300)', poiAt(0.6), 300], ['많이(장소 80%·처치 450)', poiAt(0.8), 450], ['전부(장소 100%·처치 600)', poiAt(1), 600]];
  console.log('  경우                        장소   보스   봉화   처치    합계  → 레벨');
  const levels = [];
  for (const [name, poi, n] of scen) {
    const total = Math.round(poi + bossXp + 1500 * 0.6 + kills(n));
    const L = M.levelForXp(total);
    levels.push(L);
    console.log(`  ${name.padEnd(22)} ${String(Math.round(poi)).padStart(5)}  ${String(bossXp).padStart(5)}  ${String(900).padStart(5)}  ${String(kills(n)).padStart(5)}  ${String(total).padStart(6)}  → ${L}`);
  }
  ok(levels[1] >= 20 && levels[1] <= 22, '4 bosses + 60% of POIs + 300 kills lands at level 20–22: ' + levels[1]);
  ok(levels[0] >= 17 && levels[2] <= 26, 'low / high scenarios stay near the band: ' + levels[0] + ' / ' + levels[2]);
  ok(levels[3] <= 30, 'everything cleared stays well under the level cap: ' + levels[3]);
  ok(M.levelNeed(1) <= 120 && M.levelTotal(5) < 1200, 'early levels come fast');
  ok(Math.abs(M.ripenNeed(1) - 100) < 1 && M.RIPEN_CURVE.b === 1.30, 'story curve unchanged');
}

// ================================================================ 9b. QA pass: bosses by challenge, saves, balance, words
section('QA 후속: 보스전 저장 · 균형 · 낱말 · 길가 조우');
{
  const { ENEMIES, OPEN_DMG_REGION_MUL, scaleStats } = await import('../src/data/enemies.js');
  const { CHARMS } = await import('../src/data/items.js');
  const { POIS, GLIDE_CHEST_CHARMS, glideChestCharm } = await import('../src/data/pois.js');
  const { MAIN_NPCS, OPEN_NPCS, openNpc } = await import('../src/data/npcs.js');
  const { plain, openText } = await import('../src/data/strings.js');
  const { NATIVE_SKILLS } = await import('../src/data/maleum.js');
  const { segSegDist2 } = await import('../src/systems/combat.js');
  const { weaponAPCalc } = await import('../src/data/items.js');
  const { WEAPONS } = await import('../src/data/weapons.js');
  const { DirectorCore, OPEN_PACE, DIRECTOR } = await import('../src/systems/director.js');
  const { roadsidePoints, ROADSIDE } = await import('../src/systems/roadside.js');
  const { normal } = await import('../src/world/heightfield.js');

  // ---- boss order: recommended level, HP and damage rise in the intended order (저울 → 늘봄 → 탁민규 → 뿌리)
  const order = ['scale', 'neulbom', 'minkyu', 'root'];
  const O = order.map((id) => BOSSES[id].open);
  const hpOf = (o) => o.hp ?? (o.phaseHp[0] + o.coreHp * BOSSES.root.cores.count + o.phaseHp[2]);
  ok(O.map((o) => o.level).join() === '5,9,13,17', 'recommended levels 5 / 9 / 13 / 17');
  ok(O.every((o, i) => i === 0 || hpOf(o) > hpOf(O[i - 1])) && O.every((o, i) => i === 0 || o.dmg >= O[i - 1].dmg), 'boss HP and damage rise in order: ' + O.map((o) => `${o.name} ${hpOf(o)} ×${o.dmg}`).join(' · '));
  ok(BOSSES.scale.open.hp <= BOSSES.scale.hp * 0.75 && BOSSES.scale.open.dmg <= 0.9, '저울 is gentler in open mode (story 2400 HP → ' + BOSSES.scale.open.hp + ', damage ×' + BOSSES.scale.open.dmg + ')');
  ok(BOSSES.root.open.phaseHp[0] > BOSSES.scale.open.hp * 1.5 && hpOf(BOSSES.root.open) > hpOf(BOSSES.scale.open) * 4, '뿌리 is clearly tougher than 저울');
  // reference player at the recommended level: weapon +lv, half the points in strength; 0.4 landed hits a second
  const ref = [[5, 'pipe', 1], [9, 'mace', 2], [13, 'mace', 3], [17, 'mace', 4]];
  console.log('  보스           권장  체력   피해   기준 타격  잡는 데(초, 0.4타/초)');
  const ttk = order.map((id, i) => {
    const [L, w, lv] = ref[i], ap = weaponAPCalc(WEAPONS[w], lv, 10 + Math.floor((L - 1) / 2), 10), hit = ap * 1.1 * BOSS_COMMON.damageTakenMul;
    const t = hpOf(O[i]) / (hit * 0.4);
    console.log(`  ${O[i].name.padEnd(12)} ${String(L).padStart(4)}  ${String(hpOf(O[i])).padStart(5)}  ×${O[i].dmg.toFixed(2)}  ${hit.toFixed(0).padStart(6)}     ${t.toFixed(0).padStart(4)}`);
    return t;
  });
  ok(ttk[0] >= 60 && ttk[0] <= 150, '저울 at level 5: about 1–2.5 minutes of landed hits (' + ttk[0].toFixed(0) + ' s; story numbers gave ' + (BOSSES.scale.hp / (weaponAPCalc(WEAPONS.pipe, 1, 12, 10) * 1.1 * 0.85 * 0.4)).toFixed(0) + ' s)');
  ok(ttk.every((t) => t >= 60 && t <= 330) && ttk[3] > ttk[0] * 1.5, 'every boss fits its recommended level, the last one is the longest: ' + ttk.map((t) => t.toFixed(0)).join(' / '));
  ok(BOSSES.scale.hp === 2400 && BOSSES.root.phaseHp.join() === '2000,2000,1500' && BOSSES.scale.arena.r === 28, 'story-mode boss numbers untouched');

  // ---- kill is saved at once (final boss too); an unfinished fight reloads at the last rested site
  {
    // every boss is already down in this run: a rematch kill must also be written immediately
    place(-280, 349); await restSitesSystem.rest('first', { instant: true });
    const A = B.arenaOf('minkyu'), c = B.challengePos('minkyu');
    place(c.x + 1, c.z, undefined); await tick(0.1);
    ok(/^보스에 다시 도전한다: 탁민규 · 권장 레벨 13/.test(B.challengeLabel('minkyu')) && B.canChallenge('minkyu'), 'rematch prompt: ' + B.challengeLabel('minkyu'));
    ok(B.challenge('minkyu') === true && B.active === B.bosses.minkyu, 'rematch through the same marker');
    await tick(0.3);
    // mid-fight save, then reload → last rested site, no fight, no flag left in the save
    game.save();
    ok(readSlot(1).progress.inBoss === 'minkyu', 'a save taken mid-fight is marked');
    ok(game.loadSlot(1) === true, 'reload mid-fight');
    game.mode = 'play';
    await tick(0.3);
    const F = restSitesSystem.site('first');
    ok(!B.active && Math.hypot(game.player.pos.x - F.x, game.player.pos.z - F.z) < 6 && Math.hypot(game.player.pos.x - A.x, game.player.pos.z - A.z) > A.r, 'reload during an unfinished boss fight starts at the last rested site, outside the arena');
    ok(!readSlot(1).progress.inBoss && !st().progress.inBoss, 'the mark is cleared after the move');
    // kill → saved in the same frame
    place(-280, 349); await restSitesSystem.rest('first', { instant: true });
    place(c.x + 1, c.z, undefined); await tick(0.1);
    ok(B.challenge('minkyu') === true, 'rematch again');
    await tick(0.3);
    const k0 = progressSystem.bossKills('minkyu'), xp0 = st().essence;
    B.bosses.minkyu.defeat('killed');
    const saved = readSlot(1);
    ok(saved.progress.bosses.minkyu === k0 + 1 && saved.flags['boss.minkyu.dead'] === true && saved.essence > xp0 && !saved.progress.inBoss, 'boss kill written to the slot immediately (kills ' + saved.progress.bosses.minkyu + ', xp +' + (saved.essence - xp0) + ')');
    await tick(4);
    // autosave gate: Game.tick skips the 60 s autosave while a boss fight runs in open mode
    ok(/bossFight/.test(Game.prototype.tick.toString()), 'autosave waits for the end of a boss fight');
  }
  // ---- a modal / dialogue freezes the fight and its damage
  {
    place(-280, 349); await restSitesSystem.rest('first', { instant: true });
    const c = B.challengePos('scale');
    place(c.x + 1, c.z); await tick(0.1);
    ok(B.challenge('scale') === true, 'scale rematch for the modal check');
    await tick(4);
    const bs = B.bosses.scale, t0 = bs.time, hp0 = game.player.hp;
    game.ui.modalOpen = true;
    B.zoneReset('test'); for (let i = 0; i < 200; i++) B.zoneTick('test', 0.05, 50, bs);
    await tick(2);
    ok(bs.time === t0 && game.player.hp === hp0, 'boss simulation and zone damage stop while a modal is open');
    game.ui.modalOpen = false;
    game.player.lock('dialog'); await tick(1);
    ok(bs.time === t0, 'and while an NPC dialogue holds the player');
    game.player.unlock();
    await tick(0.2);
    ok(bs.time > t0, 'the fight resumes afterwards');
    B.abort('test');
  }
  // ---- abyss gate refusal: pushed back, no damage (bosses < 3 simulated)
  {
    const keep = { ...st().progress.bosses }, flags = ['scale', 'neulbom', 'minkyu', 'root'].map((id) => st().flags['boss.' + id + '.dead']);
    st().progress.bosses = {}; for (const id of ['scale', 'neulbom', 'minkyu', 'root']) st().flags['boss.' + id + '.dead'] = false;
    game.player.hp = game.player.hpMax;
    place(0, 0, 150); abyssSystem._checkThroat?.();
    ok(!game.interior && game.player.hp === game.player.hpMax && Math.hypot(game.player.pos.x, game.player.pos.z) > 50, 'closed abyss: pushed back to the bowl with no damage');
    st().progress.bosses = keep; ['scale', 'neulbom', 'minkyu', 'root'].forEach((id, i) => { st().flags['boss.' + id + '.dead'] = flags[i]; });
  }
  // ---- objective inside the abyss, tracker with bounties
  {
    const keepRoot = st().progress.bosses.root, f = st().flags['boss.root.dead'];
    st().progress.bosses.root = 0; st().flags['boss.root.dead'] = false;
    const realAbyss = game.sys.abyss, realInt = game.interior;
    game.interior = { abyss: true };
    for (const fl of [1, 2, 3]) { game.sys.abyss = { floor: fl }; ok(progressSystem.objectives()[2].text === `최종 던전: 아래로 내려간다 (B${fl}/4)`, 'abyss objective on B' + fl + ': ' + progressSystem.objectives()[2].text); }
    game.sys.abyss = { floor: 4 }; ok(/뿌리에 도전한다 \(B4\/4\)/.test(progressSystem.objectives()[2].text), 'abyss objective on B4: ' + progressSystem.objectives()[2].text);
    game.sys.abyss = realAbyss; game.interior = realInt;
    st().progress.bosses.root = keepRoot; st().flags['boss.root.dead'] = f;
    const acts = [1, 2, 3, 4].map((i) => ({ id: 'b' + i, n: i }));
    game.sys.bounties = { active: () => acts, describe: (b) => ({ title: '처치 ' + b.n, progress: `${b.n} / 5` }) };
    progressSystem._questKey = null; progressSystem._tracker(game);
    const html = game.sys.hud.quest[1];
    ok(game.sys.hud.quest[0] === '목표' && /보스 \d\/4/.test(html) && /봉화 \d\/5/.test(html) && /최종 던전/.test(html) && (html.match(/의뢰 · /g) || []).length === 3, 'tracker: main objectives plus 3 of 4 accepted bounties');
    delete game.sys.bounties; progressSystem._questKey = null;
  }
  // ---- field pressure (real enemy system + director, tools/openpace.sim.mjs)
  {
    // the sim runs in its own process: flat unbaked ground, no colliders left by this file, its own seeded random stream
    const { execFileSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const R = JSON.parse(execFileSync(process.execPath, ['--import', fileURLToPath(new URL('./_nocss.mjs', import.meta.url)), fileURLToPath(new URL('./openpace.sim.mjs', import.meta.url)), '--json'], { encoding: 'utf8' }).trim().split('\n').pop());
    const idleS = R.story.idle, idleO = R.open.idle, mixO = R.open.idleMix, campS = R.story.camp, campO = R.open.camp;
    console.log(`  가만히 서서 들판 적 셋에게 쓰러지기까지(체력 100, 방어 0): 이야기 ${idleS.toFixed(1)}초 → 자유 탐험 ${idleO.toFixed(1)}초 (쭉정이 2 + 껍데기 병사 1: ${mixO.toFixed(1)}초)`);
    console.log(`  레벨 3 보통 플레이어의 정예 야영지(적 6): 잃는 체력 이야기 수치 ${Math.round(campS * 100)}% → 자유 탐험 ${Math.round(campO * 100)}%`);
    ok(idleO >= 12 && idleO <= 21 && mixO >= 12 && mixO <= 21, 'standing still among 3 field enemies: about 15–20 s with starting armour (bare-skin sim ' + idleO.toFixed(1) + ' / ' + mixO.toFixed(1) + ' s)');
    ok(idleS > idleO * 2, 'the story-mode pacing is unchanged and much gentler (' + idleS.toFixed(1) + ' s)');
    ok(campO >= 0.35 && campO <= 0.65 && campO > campS * 2, 'elite camp at its recommended level costs about half the health bar: ' + Math.round(campO * 100) + '%');
    ok(scaleStats(ENEMIES.chaff, 0, 0, 1, 1, true).dmgMul === OPEN_DMG_REGION_MUL[0] && scaleStats(ENEMIES.chaff, 0, 0).dmgMul === 1, 'open damage multiplier only in open mode');
    const dc = new DirectorCore(); dc.struggling = true; dc.phase = 'buildup';
    ok(dc.attackGap() === DIRECTOR.gapStruggle && dc.tokens() === 1, 'director: story values by default');
    dc.open = true;
    ok(dc.attackGap() === OPEN_PACE.gapStruggle && dc.hitGap() === OPEN_PACE.hitGapStruggle && dc.tokens() === OPEN_PACE.struggleTokens, 'director: open pacing when core.open is set');
  }
  // ---- seedbug hit volume: a waist-high swing reaches it now
  {
    const d = ENEMIES.seedbug, WR = 0.25;
    const test = (er, eh) => { const y0 = Math.min(er, eh / 2), y1 = Math.max(eh - er, eh / 2); return segSegDist2(0, 1.1, 0, 1.6, 1.1, 0, 1.2, y0, 0.3, 1.2, y1, 0.3) <= (WR + er) ** 2; };
    ok(test(d.radius, d.height) === false && test(d.hit.r, d.hit.h) === true, 'seedbug: body capsule missed a waist-high swing, the hit volume catches it');
    ok(scaleStats(d, 0, 0, 1, 1, true).hpMax <= weaponAPCalc(WEAPONS.pipe, 0, 10, 10) * 0.8, 'seedbug dies to one light pipe hit in the field (hp ' + scaleStats(d, 0, 0, 1, 1, true).hpMax + ')');
    ok(scaleStats(d, 5, 0, 1, 1, true).hpMax <= weaponAPCalc(WEAPONS.mace, 3, 16, 10) * 0.8 * 2, 'and to two hits at most in the last region');
  }
  // ---- words
  {
    const g1 = { state: { mode: 'open' } }, g0 = { state: { mode: 'story' } };
    ok(plain(g1, '낙하 당시 옷') === '여행자의 옷' && plain(g0, '낙하 당시 옷') === '낙하 당시 옷', 'starting armour name');
    ok(plain(g1, '잔향 조각 +1') === '빛바랜 조각 +1' && plain(g1, '이미 거둬진 마을') === '사람이 떠난 마을', 'reward / village banner words');
    ok(!/당도|수확|작황|선별관|마름/.test(order.map((id) => BOSSES[id].open.name + (BOSSES[id].open.progressLabel || '')).join('')), 'open boss names and gauges carry no story terms');
    ok(!openNpc('minkyu') && !openNpc('boreum') && !openNpc('byeongtae'), 'no boss-duplicate NPC, nobody left inside the 저울 arena');
    const bad = /당도|수확|작황|마름|낙과|숙성|진액|선별|잔향|안내\]/;
    let lines = 0, leak = null;
    for (const [id, o] of Object.entries(OPEN_NPCS)) { ok(!!MAIN_NPCS[id], 'open NPC exists: ' + id); for (const L of o.lines) for (const t of L) { lines++; if (bad.test(t)) leak = t; } if (o.name && bad.test(o.name)) leak = o.name; }
    ok(lines >= 20 && !leak, `open NPC lines (${lines}) are plain` + (leak ? ': ' + leak : ''));
    const As = B.arenaOf('scale');
    for (const [id, o] of Object.entries(OPEN_NPCS)) { const h2 = o.home || MAIN_NPCS[id].home; ok(Math.hypot(h2.x - As.x, h2.z - As.z) > As.r + 4, id + ' stands outside the 저울 arena'); }
    ok(Object.values(NATIVE_SKILLS).filter((d2) => d2.openLevel).length === 1 && NATIVE_SKILLS.saltThrow.openLevel === 4, 'village skills in open mode: only the level-gated one');
    const lv = st().ripen; st().ripen = 3; const k3 = itemsSystem._knowsSalt(); st().ripen = 4; const k4 = itemsSystem._knowsSalt(); st().ripen = lv;
    ok(k3 === false && k4 === true, 'salt throw is learned at level 4 in open mode');
    const e0 = st().essence; st().items.echoShard = 1; itemsSystem.useItem?.('echoShard');
    ok(st().essence >= e0, 'the faded shard does not ask for a burned memory');
  }
  // ---- glide-only chests carry a guaranteed rare+ charm
  {
    const gl = POIS.filter((Pp) => Pp.glide && Pp.type === 'chest');
    ok(gl.length >= 4 && gl.every((Pp) => { const c = glideChestCharm(Pp, []); return CHARMS[c] && ['rare', 'epic', 'legend'].includes(CHARMS[c].tier) && GLIDE_CHEST_CHARMS[Pp.id] === c; }), 'every glide chest has a rare+ charm: ' + gl.map((Pp) => `${Pp.id} ${CHARMS[glideChestCharm(Pp, [])]?.name}`).join(' · '));
    ok(new Set(gl.map((Pp) => glideChestCharm(Pp, []))).size === gl.length, 'each one is different');
    ok(glideChestCharm(gl[0], [GLIDE_CHEST_CHARMS[gl[0].id]]) !== GLIDE_CHEST_CHARMS[gl[0].id], 'an owned charm is replaced by another one');
    ok(glideChestCharm(POIS.find((Pp) => Pp.type === 'chest' && !Pp.glide), []) === null, 'ordinary chests are unchanged');
  }
  // ---- roadside encounters
  {
    const R = roadsidePoints();
    const by = {}; for (const q of R) by[q.region] = (by[q.region] || 0) + 1;
    console.log(`  길가 조우 ${R.length}곳 (지역별 ${JSON.stringify(by)})`);
    ok(R.length >= 12 && R.length <= 40, 'roadside encounters: ' + R.length);
    let minRest = Infinity, minApart = Infinity, minArena = Infinity;
    for (const q of R) {
      for (const S2 of SITES) if (S2.interior == null) minRest = Math.min(minRest, Math.hypot(q.x - S2.x, q.z - S2.z));
      for (const o of R) if (o !== q) minApart = Math.min(minApart, Math.hypot(q.x - o.x, q.z - o.z));
      for (const id of ['scale', 'neulbom', 'minkyu']) { const Ar = B.arenaOf(id); minArena = Math.min(minArena, Math.hypot(q.x - Ar.x, q.z - Ar.z) - Ar.r); }
    }
    ok(minRest >= ROADSIDE.restClear - 1 && minApart >= ROADSIDE.apart - 1 && minArena > 30, `clear of rest sites (${minRest.toFixed(0)} m), each other (${minApart.toFixed(0)} m) and boss arenas (${minArena.toFixed(0)} m)`);
    const native = (k, r) => (ENEMIES[k].regions || []).includes(r) || (ENEMIES[k].openRegions || []).includes(r); // openRegions: regions a kind lives in only in open mode
    ok(R.every((q) => (q.foes || []).reduce((a, f2) => a + f2[1], 0) <= 3 && (q.foes || []).every(([k]) => native(k, q.region))), 'small packs (≤ 3) of enemies native to the region');
  }
  // ---- slopes steeper than 55°: no standing, no hop-climbing (open mode)
  {
    let spot = null;
    for (let x = -900; x <= 900 && !spot; x += 6) for (let z = -900; z <= 900; z += 6) { const n = normal(x, z, 1.5); if (n.y < 0.5 && n.y > 0.42 && physics.groundAt(x, z, 9999).y > 3) { spot = { x, z, n }; break; } }
    ok(!!spot, 'found a 60–65° slope to test on');
    if (spot) {
      place(spot.x, spot.z);
      const y0 = game.player.pos.y, x0 = game.player.pos.x, z0 = game.player.pos.z;
      game.player.input.jumpPressed = true;
      await tick(0.05);
      const jumped = game.player.state === 'air' && game.player.vel.y > 1;
      for (let i = 0; i < 20; i++) { game.player.input.jumpPressed = true; await tick(0.05); }
      const p2 = game.player.pos, moved = Math.hypot(p2.x - x0, p2.z - z0);
      ok(p2.y < y0 - 0.5 && moved > 0.5 && (p2.x - x0) * spot.n.x + (p2.z - z0) * spot.n.z > 0, `on a ${(Math.acos(spot.n.y) * 180 / Math.PI).toFixed(0)}° slope the player slides down (${moved.toFixed(1)} m, y ${(p2.y - y0).toFixed(1)}) even while mashing jump`);
      void jumped;
      game.player.input.jumpPressed = false;
      place(-280, 349);
    }
  }
}

// ================================================================ 10. beacons free in open mode
section('봉화');
{
  for (let n = 1; n <= 5; n++) ok(bellsSystem.canLight(n) === true && questsSystem.canRing(n) === true, `beacon ${n} can be lit freely`);
}

// ================================================================ 11. abyss shafts, B3, floor checkpoints, weather registration
section('깊은목: 구멍으로 내려가기 · B3 · 층에서 다시 시작 · 날씨 등록');
{
  const A = abyssSystem, FL = A.FLOORS, base = (k) => A.floorBase(k), p = game.player;
  const B3 = { x: 5, z: -127 };
  const still = () => { p.input.move.x = 0; p.input.move.y = 0; p.input.jumpPressed = false; p.input.jumpHeld = false; };
  const airAt = (x, y, z) => { p.teleport(x, y, z, 0); p.vel.set(0, 0, 0); p.airTime = 1; p.setState('air'); };
  const walk = (yaw) => { p.yaw = yaw; p.input.camYaw = yaw; p.input.move.x = 0; p.input.move.y = 1; };
  const siteOf = (k) => (k >= 3 ? 'b3end' : 'b' + (k + 1));

  game.newGame(2, '', { mode: 'open' });
  game.mode = 'play';
  await restSitesSystem.rest('first', { instant: true });
  ok(st().rest.last === 'first', 'last rest: first (surface)');

  // ---- every shaft, four ways in: the player arrives alive on the next floor's entry within seconds
  for (const k of [0, 1, 2]) {
    const S = FL[k].shaft;
    for (const how of ['walk', 'fall', 'glide', 'steer']) {
      A.enterFloor(k); still(); await tick(0.2);
      p.hp = p.hpMax;
      if (how === 'walk') {
        const off = k === 0 ? [0, -9] : [0, 9];
        p.teleport(S.x + off[0], base(k) + 0.05, S.z + off[1], 0);
        walk(Math.atan2(-off[0], -off[1]));
      } else {
        airAt(S.x + 1, base(k) - 3, S.z - 1);
        if (how !== 'fall') ok(p.startGlide() === true && p.state === 'glide', `B${k + 1} ${how}: gliding`);
        if (how === 'steer') { p.input.camYaw = 0; p.input.move.x = 1; p.input.move.y = -1; }
      }
      let t = 0, maxY = -Infinity, minHp = p.hp;
      while (t < 20 && !(game.interior?.k === k + 1 && !A.busy && p.state !== 'locked')) { await tick(0.1); t += 0.1; maxY = Math.max(maxY, p.pos.y); minHp = Math.min(minHp, p.hp); }
      still(); await tick(0.3);
      const E = A.entry(k + 1);
      ok(game.interior?.abyss && game.interior.k === k + 1 && p.state !== 'dead' && minHp === p.hpMax, `B${k + 1}→B${k + 2} ${how}: alive on the next floor, no damage (hp ${Math.round(minHp)}/${p.hpMax})`);
      ok(Math.hypot(p.pos.x - E.x, p.pos.z - E.z) < 1.5 && Math.abs(p.pos.y - E.y) < 0.5, `B${k + 1}→B${k + 2} ${how}: standing at the entry (${p.pos.x.toFixed(1)}, ${p.pos.y.toFixed(1)}, ${p.pos.z.toFixed(1)})`);
      ok(t <= 15 && maxY < base(k) + 5, `B${k + 1}→B${k + 2} ${how}: ${t.toFixed(1)} s, never thrown upward (max y ${maxY.toFixed(0)})`);
      ok(st().rest.last === siteOf(k + 1) && restSitesSystem.isUnlocked(siteOf(k + 1)), `B${k + 1}→B${k + 2} ${how}: rest point is ${siteOf(k + 1)} (${st().rest.last})`);
    }
  }

  // ---- B3 in open mode: no loop, no train, no trap; a clear line and a marker; walking at the marker reaches B4
  {
    A.enterFloor(2); still(); await tick(0.3);
    ok(A.b3.train === 'left' && A.b3.rep === 0 && !A._blockOn && !A._coverOn && A.self.visible === false, 'open B3: tunnel wall and shaft cover are gone, no train, no figure');
    const itTrain = game.interactables.find((i) => i.label === '막차에 탄다'), itSelf = game.interactables.find((i) => i.label === '마주 선다');
    A.b3.train = 'arrived';
    ok(itTrain && itTrain.enabled() === false, 'open B3: the last-train prompt never shows (even with a train state forced)');
    A.b3.train = 'left';
    ok(itSelf && itSelf.enabled() === false, 'open B3: no "마주 선다" prompt');
    const G = A.guide();
    ok(G && G.k === 2 && G.x === FL[2].shaft.x && G.z === FL[2].shaft.z && /터널 끝/.test(G.text), 'abyss.guide() on B3: ' + JSON.stringify(G));
    ok(progressSystem.objectives()[2].text === '최종 던전: 선로를 따라 터널 끝 구멍으로 내려간다 (B3/4)', 'B3 objective: ' + progressSystem.objectives()[2].text);
    await tick(0.2);
    ok(game.sys.hud.markers.abyssNext && game.sys.hud.markers.abyssNext.x === FL[2].shaft.x && game.sys.hud.markers.abyssNext.z === FL[2].shaft.z, 'compass marker on the way down');
    ok(hudLog.some((e) => e.cue && /^B3 · 선로를 따라/.test(e.cue)), 'entering B3 shows the way as a cue line');
    // standing in the old loop stretch does nothing
    p.teleport(B3.x - 8, base(2) + 1.15, B3.z - 30, Math.PI); await tick(0.5);
    ok(A.b3.rep === 0 && Math.abs(p.pos.z - (B3.z - 30)) < 0.5 && A.b3.train === 'left', 'open B3: the platform does not loop');
    // walk from the entry straight at the marker
    const E = A.entry(2);
    p.teleport(E.x, E.y, E.z, E.yaw);
    let t = 0;
    while (t < 150 && game.interior?.k === 2) { if (p.state !== 'locked') walk(Math.atan2(G.x - p.pos.x, G.z - p.pos.z)); await tick(0.25); t += 0.25; }
    still(); await tick(1);
    ok(game.interior?.k === 3 && p.state !== 'dead' && p.hp === p.hpMax, `open B3: walking at the marker reaches B4 alive (${t.toFixed(0)} s)`);
    ok(!st().flags['b3.boarded'] && (st().sugar || 0) === 0, 'open B3: nothing boarded, no sugar');
    ok(game.sys.hud.markers.abyssNext == null && /뿌리에 도전한다 \(B4\/4\)/.test(progressSystem.objectives()[2].text), 'B4: marker cleared, objective is the boss');
  }

  // ---- death inside the abyss: back at the floor's entry lamp, XP left where the player fell
  for (const k of [1, 2, 3]) {
    A.leave(); place(-280, 349);
    await restSitesSystem.rest('first', { instant: true });
    A.enterFloor(k); still(); await tick(0.2);
    ok(st().rest.last === siteOf(k), `entering B${k + 1} makes ${siteOf(k)} the rest point`);
    const E = A.entry(k);
    p.teleport(E.x + (k === 2 ? 0 : 3), E.y, E.z + (k === 2 ? -4 : 4), 0);
    st().essence = 200;
    const deaths0 = st().ledger.deaths || 0;
    p.die({ kind: 'test' });
    await tick(4);
    const S = restSitesSystem.site(siteOf(k));
    ok(p.state !== 'dead' && p.hp === p.hpMax && game.interior?.abyss && game.interior.k === S.interior, `died on B${k + 1}: wakes inside the abyss (B${(game.interior?.k ?? -1) + 1}), not on the surface`);
    ok(Math.hypot(p.pos.x - S.x, p.pos.z - S.z) < 6 && Math.abs(p.pos.y - S.y) < 1.5, `died on B${k + 1}: at ${S.name}`);
    ok(st().essence === 0 && st().mark?.essence === 200 && st().mark.space === 'abyss' && st().ledger.deaths === deaths0 + 1, `died on B${k + 1}: XP stays at the death spot`);
  }
  // a rest on the surface afterwards is the player's own choice: the next death wakes there
  {
    A.leave(); place(-280, 349);
    await restSitesSystem.rest('first', { instant: true });
    st().essence = 0;
    place(-270, 360); p.die({ kind: 'test' }); await tick(4);
    const F = restSitesSystem.site('first');
    ok(!game.interior && st().rest.last === 'first' && Math.hypot(p.pos.x - F.x, p.pos.z - F.z) < 6, 'rested on the surface after the abyss: wakes on the surface');
  }
  // a same-floor lamp the player rested at is kept (B3 track end is not replaced by the B3 entrance)
  {
    A.enterFloor(2); await tick(0.1);
    await restSitesSystem.rest('b3end', { instant: true });
    A.enterFloor(2); await tick(0.1);
    ok(st().rest.last === 'b3end', 're-entering a floor keeps the lamp rested at on that floor');
    A.leave(); place(-280, 349);
    await restSitesSystem.rest('first', { instant: true });
  }

  // ---- story mode: shafts are still real falls, the B3 loop still works, but never for someone in the air
  {
    // the same character read as a story save. The quest engine is left out of the tick: with the story on it would
    // start its own scripts (prologue fall, chapter cutscenes) and move the player around under this check.
    const qi = systems.indexOf(questsSystem);
    systems.splice(qi, 1);
    st().mode = 'story';
    ok(progressSystem.isOpenWorld() === false, 'story rules on');
    p.abilities.cloak = true;
    A.enterFloor(1); still(); await tick(0.2);
    airAt(FL[1].shaft.x, base(1) - 3, FL[1].shaft.z);
    await tick(1);
    ok(game.interior.k === 1 && A.busy === false && p.state === 'air' && p.pos.y < base(1) - 6 && st().rest.last !== 'b3', 'story: the shaft is a real fall (no guided descent, no checkpoint)');
    A.enterFloor(2); still(); await tick(0.2);
    ok(A._blockOn === true && A.b3.train === 'none' && A.self.visible === true, 'story B3: tunnel wall, figure and loop are in place');
    // dropping in over the loop stretch: 100 m up, falling. The loop must not turn and nobody is warped to sea level.
    airAt(B3.x - 8, base(2) + 100, B3.z - 30);
    let maxY = -Infinity, swam = false;
    for (let i = 0; i < 20; i++) { await tick(0.1); maxY = Math.max(maxY, p.pos.y); swam = swam || p.state === 'swim'; }
    ok(A.b3.rep === 0 && A.b3.train === 'none', 'story B3: the loop does not fire for a player in the air (rep ' + A.b3.rep + ')');
    ok(maxY < base(2) + 101 && !swam, 'story B3: no warp to y 0 / no swimming inside (max y ' + maxY.toFixed(0) + ')');
    ok(p.pos.z >= B3.z + 62, 'story B3: above the ceiling line the drop stays over the hall under the shaft (z ' + p.pos.z.toFixed(1) + ')');
    // a glide over the spot where the old bug threw the player to the surface (nothing solid below)
    airAt(-2, base(2) + 60, -227); p.startGlide();
    maxY = -Infinity; swam = false;
    for (let i = 0; i < 30; i++) { await tick(0.1); maxY = Math.max(maxY, p.pos.y); swam = swam || p.state === 'swim'; }
    ok(maxY < base(2) + 61 && !swam && p.state !== 'dead' && A.b3.rep === 0, 'story B3: gliding in from the shaft is not thrown to y 0 (max y ' + maxY.toFixed(0) + ', ' + p.state + ')');
    // on the platform the loop works as before
    still();
    p.teleport(B3.x - 5.5, base(2) + 1.15, B3.z - 18, Math.PI);
    walk(Math.PI);
    await tick(1.5); still();
    ok(A.b3.rep === 1 && p.pos.z > B3.z - 5, 'story B3: walking the platform still loops (rep ' + A.b3.rep + ', z ' + p.pos.z.toFixed(1) + ')');
    // free fall out of the B1 tube with sideways speed: kept over the landing net, so the nets do their job
    {
      A.enterFloor(0); still(); await tick(0.1);
      p.hp = p.hpMax;
      airAt(FL[0].shaft.x, base(0) - 125, FL[0].shaft.z); p.vel.set(0, -20, 6);
      p.input.camYaw = 0; p.input.move.y = 1;
      let t = 0, far = 0;
      while (t < 30 && !(game.interior.k === 1 && p.state !== 'air') && p.state !== 'dead') { await tick(0.1); t += 0.1; if (p.pos.y > base(1) + 5) far = Math.max(far, Math.hypot(p.pos.x - FL[0].shaft.x, p.pos.z - FL[0].shaft.z)); }
      still();
      ok(p.state !== 'dead' && game.interior.k === 1 && Math.abs(p.pos.y - base(1)) < 0.5 && far <= 7.3, `story: a drifting free fall from the B1 tube lands on B2 alive (hp ${Math.round(p.hp)}/${p.hpMax}, max drift ${far.toFixed(1)} m)`);
      p.hp = p.hpMax;
    }
    // through a gap under a floor, far from the shaft: back on that floor, on the ground
    A.enterFloor(0); await tick(0.1);
    airAt(40, base(0) - 5, 40); await tick(0.3);
    const E0 = A.entry(0);
    ok(p.state !== 'dead' && game.interior.k === 0 && Math.hypot(p.pos.x - E0.x, p.pos.z - E0.z) < 1 && Math.abs(p.pos.y - E0.y) < 0.5, 'a fall through a gap under B1 returns to the B1 entry at ground level');
    A.leave();
    st().mode = 'open';
    systems.splice(qi, 0, questsSystem);
    place(-280, 349); await tick(0.2);
    ok(progressSystem.isOpenWorld() === true && !game.interior, 'back to open rules');
  }

  // ---- every system registers under a string name (weather's name(type) method used to shadow its name field)
  {
    const { weatherSystem } = await import('../src/systems/weather.js');
    const { registerSystems } = await import('../src/systems/index.js');
    const names = [], bad = [];
    registerSystems({ addSystem(s) { if (typeof s.name === 'string' && s.name) names.push(s.name); else bad.push(String(s.name).slice(0, 40)); } });
    ok(bad.length === 0, 'every registered system has a string name' + (bad.length ? ': ' + bad.join(' | ') : ''));
    ok(names.includes('weather') && new Set(names).size === names.length, 'weather is registered once, by name (' + names.length + ' systems)');
    const shell = Object.create(Game.prototype); shell.systems = []; shell.sys = {};
    shell.addSystem(weatherSystem);
    ok(shell.sys.weather === weatherSystem && Object.keys(shell.sys).length === 1, 'game.sys.weather is the weather system');
    ok(typeof weatherSystem.preview === 'function' && typeof weatherSystem.force === 'function' && weatherSystem.typeName('ashRain') === '재비', 'weather API reachable: preview, force, typeName');
  }

  // ---- wording that leaked story terms or raw ids
  {
    const { plain } = await import('../src/data/strings.js');
    const { CONSUMABLES, CHARM_SETS, CHARMS } = await import('../src/data/items.js');
    const { creaturesSystem } = await import('../src/systems/creatures.js');
    ok(st().mode === 'open' && plain(game, CONSUMABLES.ampoule.desc) === '즉시 체력 60% 회복.', 'ampoule description in open mode: ' + plain(game, CONSUMABLES.ampoule.desc));
    ok(plain(game, '즉시 체력 60% 회복, 당도 +4. 소지 3.') === '즉시 체력 60% 회복. 소지 3.', 'no 당도 line in the shop row');
    ok(!/작황/.test(plain(game, CHARM_SETS.find((s) => s.id === 'top_rank').name)) && !/작황/.test(plain(game, CHARMS.hunter_badge.name)), 'set and badge names carry no 작황 in open mode');
    const dex = creaturesSystem.dexList.call({ game });
    ok(dex.length >= 3 && dex.every((d) => typeof d.place === 'string' && d.place && !/^-?\d+$/.test(d.place)), 'creature list gives place names, not region ids: ' + dex.map((d) => d.place).join(', '));
    ok(BOSSES.scale.open.hp === 1700 && BOSSES.scale.open.hitCap > 0 && BOSSES.root.open.hitCap <= 0.31 * 155, 'open bosses: 저울 1700 HP, per-hit caps set (뿌리 ' + BOSSES.root.open.hitCap + ')');
  }
}

console.error = origErr;
console.log(`\n${fails ? 'FAILED' : 'OK'} — ${checks - fails}/${checks} checks, ${errors} console errors`);
if (fails || errors) process.exit(1);
process.exit(0);
