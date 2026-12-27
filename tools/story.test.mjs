// Story flow simulation (team 이야기): plays M01 → M22 and the side quests S01–S12 with stubbed systems and a bot,
// under two choice policies (first option / last open option), then the sugar-100 harvest ending. Verifies that every
// quest can complete, nothing throws, saves round-trip mid-story, choices have consequences, and pure helpers hold.
// Also smoke-tests the dialog and npcs systems (models, residents fallback, echo lines) without a browser.
// Run: node tools/story.test.mjs
import * as THREE from 'three';

// ---------------------------------------------------------------- minimal DOM
const ctx2d = () => new Proxy({}, { get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })), set: (t, k, v) => { t[k] = v; return true; } });
class El {
  constructor(tag) { this.tagName = tag; this.children = []; this.style = { setProperty() {} }; this._cls = new Set(); this._q = new Map(); this.textContent = ''; this.parentNode = null; this.offsetWidth = 0; this.clientHeight = 300; this.scrollHeight = 1200; this.scrollTop = 0; this.id = ''; this.className = ''; this.width = 0; this.height = 0; }
  get classList() { const c = this._cls; return { add: (...a) => a.forEach((x) => c.add(x)), remove: (...a) => a.forEach((x) => c.delete(x)), toggle: (x, on) => { const v = on === undefined ? !c.has(x) : !!on; if (v) c.add(x); else c.delete(x); return v; }, contains: (x) => c.has(x) }; }
  set innerHTML(v) { this._html = v; this._q.clear(); this.children = []; }
  get innerHTML() { return this._html || ''; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  insertBefore(c) { return this.appendChild(c); }
  remove() { if (this.parentNode) { const i = this.parentNode.children.indexOf(this); if (i >= 0) this.parentNode.children.splice(i, 1); } }
  querySelector(s) { if (!this._q.has(s)) this._q.set(s, new El('div')); return this._q.get(s); }
  closest() { return null; }
  addEventListener() {}
  setAttribute() {}
  getContext() { return ctx2d(); }
  toDataURL() { return ''; }
}
globalThis.document = { createElement: (t) => new El(t), createTextNode: (t) => ({ t }), head: new El('head'), body: new El('body'), getElementById: () => null };
globalThis.window = globalThis;
globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
if (!globalThis.location) globalThis.location = { search: '' };

const { bake, height } = await import('../src/world/heightfield.js');
bake();
const { EventBus } = await import('../src/core/events.js');
const { newState } = await import('../src/core/save.js');
const { physics } = await import('../src/world/physicsWorld.js');
const D = await import('../src/data/quests.js');
const N = await import('../src/data/npcs.js');
const L = await import('../src/data/letters.js');
const { SCRIPTS, CONTROLLERS } = await import('../src/systems/cutscenes.js');
const { wrapText, normalizeOptions, dialogSystem } = await import('../src/systems/dialog.js');

let errors = 0;
const origErr = console.error;
console.error = (...a) => { errors++; origErr('  !! ', ...a); };
let checks = 0, fails = 0;
const ok = (name, cond, extra = '') => { checks++; if (!cond) { fails++; console.log('FAIL -', name, extra); } };

// ================================================================ pure data checks
{
  const ids = D.QUESTS.map((q) => q.id);
  ok('quest ids unique', new Set(ids).size === ids.length);
  for (const m of ['M01', 'M02', 'M03', 'M04', 'M05', 'M06', 'M07', 'M08', 'M09', 'M10', 'M11', 'M12', 'M13', 'M14', 'M15', 'M16', 'M17', 'M18', 'M19', 'M20', 'M21', 'M22']) ok('main quest ' + m, ids.includes(m));
  for (let i = 1; i <= 12; i++) ok('side quest S' + String(i).padStart(2, '0'), ids.includes('S' + String(i).padStart(2, '0')));
  const trig = ['script', 'ctrl', 'talk', 'reach', 'flag', 'event', 'interact', 'check', 'all'];
  for (const q of D.QUESTS) for (const s of q.steps) {
    ok(`${q.id}.${s.id} has a trigger`, trig.some((k) => s[k] != null));
    if (s.script) ok(`${q.id}.${s.id} script exists`, typeof SCRIPTS[s.script] === 'function', s.script);
    if (s.ctrl) ok(`${q.id}.${s.id} ctrl exists`, typeof CONTROLLERS[s.ctrl] === 'function', s.ctrl);
    for (const x of [s, ...(s.all || [])]) if (x.talk && x.talk !== '*relic') ok(`${q.id}.${s.id} talk target`, !!N.MAIN_NPCS[x.talk], x.talk);
  }
  for (const id of ['return', 'together', 'usurp', 'ember', 'harvest']) ok('ending script ' + id, typeof SCRIPTS['ending_' + id] === 'function');
  for (let n = 1; n <= 10; n++) ok('chapter ' + n, !!D.CHAPTERS[n]?.title);
  // quota mates (GDD 15.2)
  ok('nobody helped → 윤채', D.quotaMates({}).fourth === 'yunchae');
  ok('one helped → that one', D.quotaMates({ 'help.boreum': true }).fourth === 'boreum');
  ok('two helped → choose', D.quotaMates({ 'help.boreum': true, 'help.byeongtae': true }).choose === true);
  // endings (GDD 19)
  const base = { flags: {}, origin: { nameLetters: ['정', '다', '온'] }, memories: {}, sugar: 10, trust: { yeommak: 0 }, contracts: { broken: {} }, sys: {} };
  const eo = (st) => Object.fromEntries(D.endingOptions(st).map((o) => [o.id, o.ok]));
  ok('return always', eo(base).return === true);
  ok('usurp needs sugar 80', eo(base).usurp === false && eo({ ...base, sugar: 80 }).usurp === true);
  ok('together needs 12 talks', eo(base).together === false && eo({ ...base, flags: { 'hasol.talks': 12 } }).together === true);
  const emberSt = { ...base, flags: { 'beacon.1.native': 1, 'beacon.2.native': 1, 'beacon.3.native': 1, 'beacon.4.native': 1, 'beacon.5.native': 1, 'husk.job': true }, trust: { yeommak: 5 } };
  ok('ember with all conditions', eo(emberSt).ember === true);
  ok('ember blocked by memories', eo({ ...emberSt, memories: Object.fromEntries(Array.from({ length: 18 }, (_, i) => ['m' + i, 'burned'])) }).ember === false);
  ok('kept memory count', D.keptMemoryCount(base) === 23 && D.keptMemoryCount({ origin: { nameLetters: ['정', '온'] }, memories: {} }) === 24);
  // npc data
  for (const [id, d] of Object.entries(N.MAIN_NPCS)) {
    for (const e of d.lines) for (const l of (Array.isArray(e) ? e : e.lines)) ok(`${id} line fits two boxes`, wrapText(l).length <= 2, l);
    for (const lv of Object.keys(d.echo || {})) for (const l of d.echo[lv]) ok(`${id} echo ${lv} fits`, wrapText(N.fillTemplate(l, { place: '젖은 성소 숲' })).length <= 2, l);
  }
  ok('echo cap: 서지한 stops at 2', N.echoLevel('jihan', 3) === 2);
  ok('echo: 윤채 level 3 prophecy', (N.echoLines('yunchae', 3) || []).join('').includes('막차'));
  ok('echo {place} filled', (N.echoLines('jaehee', 2, { place: '쇠울음골' }) || []).join('').includes('쇠울음골'));
  const ff = (o) => (k) => (k.startsWith('$') ? (o[k] || 0) : o[k]);
  ok('모래 hides at sugar 50', N.npcVisible(N.MAIN_NPCS.morae, ff({ 'q.M04': 'active', '$sugar': 55 })) === false);
  ok('모래 visible in 염막', N.npcVisible(N.MAIN_NPCS.morae, ff({ 'q.M04': 'active', '$sugar': 10 })) === true);
  ok('이도하 gone after processing', N.npcVisible(N.MAIN_NPCS.doha, ff({ 'doha.processed': true })) === false);
  ok('탁민규 hidden between ch2 and ch5', N.npcVisible(N.MAIN_NPCS.minkyu, ff({ 'q.M03': 'done' })) === false && N.npcVisible(N.MAIN_NPCS.minkyu, ff({ 'q.M03': 'done', 'q.M10': 'active' })) === true);
  ok('서지한 home moves with chapters', N.npcHome(N.MAIN_NPCS.jihan, ff({ 'q.M04': 'done', 'q.M10': 'active' })).x === 526);
  for (const g of ['yeommak', 'soeul', 'iki', 'bingmak', 'binul']) {
    for (let i = 0; i < 40; i++) {
      const ls = N.residentChatter({ group: g, name: '갈매', player: '정온', trust: i % 5, sugar: (i * 7) % 90, hour: (i * 5) % 24, first: i % 9 === 0 });
      ok(`resident ${g} chatter`, ls.length >= 1 && ls.every((l) => !/[{}]/.test(l) && wrapText(l).length <= 2), ls.join('/'));
    }
  }
  ok('lie option normalized', normalizeOptions(['a', { text: 'b', lie: true }])[1].lie === true);
  ok('relics S01–S06', L.RELICS.length === 6 && L.RELICS.filter((r) => r.regain).length === 4);
  ok('terms clause 7', L.TERMS.body.includes('7. 보상 수령 시 동행자 1인의 소유권이 이전된다.'));
}

// ================================================================ fake game
function makeGame(policy) {
  const ev = new EventBus();
  const player = {
    pos: new THREE.Vector3(-300, 136, 330), vel: new THREE.Vector3(), yaw: 0, speed: 0, state: 'idle', safe: new THREE.Vector3(), noise: 0, iframe: 0,
    abilities: { cloak: false }, mods: { moveMul: 1 }, lockReason: null, airTime: 0, isWalker: true,
    lock(r) { this.lockReason = r; this.state = 'locked'; }, unlock() { this.lockReason = null; if (this.state === 'locked') this.state = 'idle'; },
    setState(s) { this.state = s; },
    teleport(x, y, z, yaw) { this.pos.set(x, y ?? Math.max(0, height(x, z)), z); if (yaw !== undefined) this.yaw = yaw; this.state = this.lockReason ? 'locked' : 'idle'; this.safe.copy(this.pos); },
    revive(x, y, z, yaw) { this.lockReason = null; this.teleport(x, y, z, yaw); ev.emit('player:revive', {}); },
    startGlide() { this.state = 'glide'; return true; },
  };
  const npcPos = {};
  const vis = {};
  const toasts = [];
  const game = {
    events: ev, physics, player, mode: 'title', settings: {}, cutsceneDepth: 0, hudVisible: true, scene: new THREE.Scene(), frame: 0, time: 0,
    camera: { position: new THREE.Vector3() }, state: newState('정다온', 'story'), interactables: [],
    input: { pressed: () => false, isDown: () => false, enabled: true, pressedThisFrame: new Set(), bindings: {} },
    rig: { mode: 'follow', playShot() { this.mode = 'cinematic'; }, stopShot() { this.mode = 'follow'; }, shake() {}, snap() {} },
    ui: { root: new El('div'), fadeEl: new El('div'), modalLayer: null, modalOpen: false, toast: (t) => toasts.push(t), prompt() {}, showBanner() {}, subtitle() {}, fade: async () => {}, openModal: () => () => {} },
    sky: { hours: 8, day: 1, setTime(h) { this.hours = ((h % 24) + 24) % 24; }, extraFogColor: null },
    audio: { sfx() {}, setMood() {}, musicVolume: 0.5 },
    restore: { wave() {}, uniforms: { uRestoreGlobal: { value: 0 } } },
    hitstop() {},
    flag(k) { return this.state.flags[k]; },
    setFlag(k, v = true) { const o = this.state.flags[k]; if (o === v) return; this.state.flags[k] = v; ev.emit('flag', { key: k, value: v, old: o }); },
    addInteractable(it) { it.radius = it.radius || 3; this.interactables.push(it); return it; },
    removeInteractable(it) { this.interactables = this.interactables.filter((x) => x !== it); },
    beginCutscene() { this.cutsceneDepth++; let e = false; return () => { if (e) return; e = true; this.cutsceneDepth = Math.max(0, this.cutsceneDepth - 1); if (!this.cutsceneDepth) player.unlock(); }; },
    requestLock() {},
    save() { this._saves = (this._saves || 0) + 1; },
    sys: {},
  };
  game.ui.fadeEl.parentNode = game.ui.root;
  // dialog: choices by policy; letters are read to the end
  let boards = 0;
  const pickOpt = (opts) => {
    const o = normalizeOptions(opts);
    const open = o.map((x, i) => (x.disabled ? -1 : i)).filter((i) => i >= 0);
    return policy === 'first' ? open[0] : open[open.length - 1];
  };
  game.sys.dialog = {
    async say() {}, async whisper() {},
    async choose(id, text, opts) { let r = pickOpt(opts); if (String(text).includes('막차의 문') && ++boards > 2) r = 1; const x = normalizeOptions(opts)[r]; ev.emit('dialog:choice', { speaker: id, index: r, lie: !!x?.lie }); if (x?.lie) ev.emit('dialog:lie', { index: r }); return r; },
    async letter() { return { scrolledToEnd: true, choice: null }; },
  };
  game.sys.npcs = {
    get: (id) => ({ id, name: N.MAIN_NPCS[id]?.name || id, pos: npcPos[id] || (N.MAIN_NPCS[id]?.home ? new THREE.Vector3(N.MAIN_NPCS[id].home.x, 0, N.MAIN_NPCS[id].home.z) : new THREE.Vector3(0, 0, 0)),
      setPos(x, y, z) { npcPos[id] = new THREE.Vector3(x, y ?? 0, z); }, walkTo(x, z) { npcPos[id] = new THREE.Vector3(x, 0, z); return Promise.resolve(); }, setVisible(on) { vis[id] = on; }, follow() {}, stay() {}, lookAt() {}, emote() {} }),
    spawn(o) { npcPos[o.id] = new THREE.Vector3(o.x, 0, o.z); }, despawn() {}, toriSay() {},
  };
  game.sys.hud = { setQuest() {}, setMarker() {} };
  // enemies: spawned entities die when the bot strikes
  const enemies = [];
  game.sys.enemies = {
    spawn(kind, x, z) { const e = { id: enemies.length, kind, pos: new THREE.Vector3(x, 0, z), alive: true, hp: 10 }; enemies.push(e); return e; },
    hittables: () => enemies.filter((e) => e.alive), despawnAll() { for (const e of enemies) e.alive = false; },
    killAll() { for (const e of enemies) if (e.alive) { e.alive = false; e.hp = 0; ev.emit('enemy:dead', { enemy: e, kind: e.kind, essence: 12 }); } },
  };
  const dead = new Set();
  game.sys.bosses = {
    active: null, start(id) { if (!dead.has(id)) this.active = { id }; ev.emit('boss:start', { id }); }, isDead: (id) => dead.has(id),
    kill() { if (!this.active) return; const id = this.active.id; dead.add(id); this.active = null; game.setFlag('boss.' + id, true); ev.emit('boss:dead', { id }); },
    registerMate() {}, unregisterMate() {}, choose() {},
  };
  game.sys.stats = {
    keptCount: () => D.keptMemoryCount(game.state), displayName: () => '정온', need: () => 100,
    addEssence(n) { game.state.essence = (game.state.essence || 0) + n; }, addSalt(n) { game.state.salt = (game.state.salt || 0) + n; },
    addSugar(d) { const st = game.state; const b = st.sugar || 0; st.sugar = Math.max(0, Math.min(100, b + d)); ev.emit('sugar', { v: st.sugar, delta: d }); if (st.sugar >= 100 && b < 100) ev.emit('sugar:harvest', {}); },
    regainMemory() {}, addTrait(id) { game.state.traits.owned.push(id); },
    ripen() { setTimeout(() => { game.state.memories['name.1'] = 'burned'; game.state.ripen++; ev.emit('stats:ripen', { level: game.state.ripen, nameLetter: true }); }, 5); return true; },
  };
  game.sys.companions = { owned: [], has(id) { return this.owned.includes(id); }, join(id) { if (!this.owned.includes(id)) { this.owned.push(id); ev.emit('companion:joined', { id }); } }, leave(id) { this.owned = this.owned.filter((x) => x !== id); } };
  return { game, ev, enemies, npcPos, toasts };
}

// ================================================================ play-through
async function playthrough(policy, { midSave = true } = {}) {
  const { game, ev } = makeGame(policy);
  const S = (await import('../src/systems/quests.js?' + policy)).questsSystem;
  game.sys.quests = S;
  S.init(game);
  game.state = newState('정다온', 'story');
  S.onNewGame(game.state, game);
  game.mode = 'play';
  const log = [];
  ev.on('quest:done', (e) => log.push(e.id));
  // the talks at the start and the end of a quest hold the unasked saves back (game._saveHolds), and a beaten boss is stored before the next scene
  const talks = { n: 0, open: [], running: 0, held: 0 }, wins = [];
  const undo = [];
  const watch = (o, k) => { const f = o[k]; if (typeof f !== 'function') return; o[k] = async function (...a) { talks.running++; try { return await f.apply(this, a); } finally { talks.running--; } }; undo.push(() => { o[k] = f; }); };
  for (const q of D.QUESTS) { watch(q, 'onStart'); watch(q, 'onDone'); for (const s of q.steps) { watch(s, 'onDone'); for (const x of s.all || []) watch(x, 'onDone'); } }
  { const say = game.sys.dialog.say; game.sys.dialog.say = async (...a) => { if (talks.running) { talks.n++; if (!S.storyBusy()) talks.open.push([a[0], ...[].concat(a[1])].join(' ').slice(0, 40)); } return say(...a); }; }
  game.save = () => { game._saves = (game._saves || 0) + 1; if (game._killed) { wins.push([game._killed, JSON.parse(JSON.stringify(game.state.quests)), game.cutsceneDepth]); game._killed = null; } };
  ev.on('boss:dead', (e) => { game._killed = e.id; });
  const dt = 1 / 30;
  let T = 0, botT = 0;
  const p = game.player;
  const flush = () => new Promise((r) => setImmediate(r));
  // how long at a stretch the unasked saves are held back while the player walks freely
  let heldAt = null;
  const tick = () => { if (!S.storyBusy() || game.cutsceneDepth) heldAt = null; else { heldAt ??= T; talks.held = Math.max(talks.held, T - heldAt); } T += dt; game.time = T; game.frame++; S.update(dt, game); for (let k = 0; k < 4; k++) S.fixed(dt / 4); };
  const use = (rt, label) => { for (const it of rt.interacts) { const lb = typeof it.label === 'function' ? it.label() : it.label; if ((!label || lb === label) && (!it.enabled || it.enabled())) { it.onInteract(game); return true; } } return false; };
  const goto = (x, z) => { p.state = 'idle'; p.pos.set(x, Math.max(0, height(x, z)) + 0.2, z); };
  let tutStep = 0;
  function bot() {
    game.sys.enemies.killAll();
    game.sys.bosses.kill();
    if (game.flag('q.S07') === 'active' && !game.flag('echo.escaped')) game.setFlag('echo.escaped', 1); // what abyss.js sets on a successful echo-room exit
    for (const id of Object.keys(S.rt)) {
      const rt = S.rt[id];
      if (rt.busy || rt.done) continue;
      const st = rt.step, v = rt.ctx.vars;
      if (st.script) continue;
      if (st.ctrl === 'combatTutorial') { const seq = [['player:attack', { kind: 'light' }], ['player:dodge', {}], ['player:attack', { kind: 'heavy' }], ['player:parry', {}]]; const [t, pl] = seq[tutStep++ % 4]; ev.emit(t, pl); continue; }
      if (st.ctrl === 'quotaTrial') {
        // help everyone on the way, then let the sun go down quickly
        if (!game.flag('help.byeongtae')) { if (use(rt) || true) { goto(-300, 300); } }
        for (const it of game.interactables) { const lb = typeof it.label === 'function' ? it.label() : it.label; if ((lb === '소금물 병 나누기' || lb === '잔해 들어 올리기' || lb === '노병태 업기') && (!it.enabled || it.enabled())) it.onInteract(game); }
        if (v.left > 5 && T > 0) v.left -= 40;
        continue;
      }
      if (st.ctrl === 'boss') { goto(st.boss.x, st.boss.z); continue; }
      if (st.ctrl === 'mineEscort') { const lp = game.sys.npcs.get('miner_dol').pos; goto(lp.x, lp.z); continue; }
      if (st.ctrl === 'stealthWalk') { goto(-740, -440); continue; }
      if (st.ctrl) continue;
      for (const s of S._subs(rt)) {
        const tgt = S._talkTarget(rt, s);
        if (tgt) { ev.emit('npc:talk', { id: tgt, handled: false }); return; }
        if (s.reach) { goto(s.reach.x, s.reach.z); return; }
        if (s.interact) {
          const it = rt.interacts.find((x) => (typeof x.label === 'function' ? x.label() : x.label) === s.interact.label && (!x.enabled || x.enabled()));
          if (it) { it.onInteract(game); return; }
        }
        if (s.id === 'bodies' || s.id === 'burn') { if (use(rt, s.id === 'bodies' ? '시신 수습' : '불씨로 태우기')) return; }
      }
    }
  }
  let saved = false;
  const MAX = +(process.env.STORY_MAX || 60 * 60 * 4);
  while (T < MAX) {
    tick();
    botT += dt;
    if (botT > 0.4) { botT = 0; bot(); }
    await flush();
    if (midSave && !saved && game.flag('q.M08') === 'done') {
      saved = true;
      const snap = JSON.parse(JSON.stringify(game.state));
      S.onSave(snap, game);
      game.state = JSON.parse(JSON.stringify(snap));
      S.onLoad(game.state, game);
    }
    if (game.flag('ending.done') && game.flag('q.M22') === 'done' && !S.cine.creditsActive && !S.scriptCount) break;
  }
  for (let i = 0; i < 120; i++) { tick(); await flush(); }
  undo.forEach((f) => f());
  return { game, S, log, T, talks, wins };
}

const runs = {};
for (const policy of ['first', 'last']) {
  const r = await playthrough(policy);
  runs[policy] = r;
  const g = r.game;
  const missingMain = D.QUESTS.filter((q) => q.main && g.flag('q.' + q.id) !== 'done').map((q) => q.id);
  const sideDone = D.QUESTS.filter((q) => !q.main && g.flag('q.' + q.id) === 'done').map((q) => q.id);
  console.log(`[${policy}] sim ${(r.T / 60).toFixed(1)} min · ending ${g.state.ending} · fourth ${g.flag('party.fourth')} · contract ${g.state.contracts.slots.join('/')} · terms ${g.flag('terms.struck') ? 'struck' : 'accepted'} (lost ${g.flag('terms.lost') || '-'}) · neulbom ${g.flag('neulbom.kill') ? 'kill' : 'sleep'} · mumyeong ${g.flag('mumyeong.ally') ? 'ally' : 'enemy'}`);
  console.log(`[${policy}] side done: ${sideDone.join(' ')}`);
  ok(`[${policy}] all main quests done`, !missingMain.length, missingMain.join(' ') + ' · active ' + Object.keys(r.S.rt).map((k) => `${k}@${r.S.rt[k].step.id}${r.S.rt[k].busy ? '(busy)' : ''}`).join(' ') + ' · mode ' + g.mode + ' · scripts ' + r.S.scriptCount);
  ok(`[${policy}] ending reached`, !!g.state.ending && !!g.flag('ending.done'));
  ok(`[${policy}] stage 3 after basin`, (g.state.sys.stage || 1) >= 3 || !!g.flag('ch9.basin'));
  ok(`[${policy}] beacon 5 lit`, !!g.flag('bell.5'));
  ok(`[${policy}] doha processed`, !!g.flag('doha.processed'));
  ok(`[${policy}] relic quests S01–S04 done`, ['S01', 'S02', 'S03', 'S04'].every((id) => g.flag('q.' + id) === 'done'), sideDone.join(' '));
  ok(`[${policy}] S08 S09 S12 done`, ['S08', 'S09', 'S12'].every((id) => g.flag('q.' + id) === 'done'));
  { const step = { scale: 'M03', neulbom: 'M09', minkyu: 'M12', root: 'M22' };
    for (const [boss, q] of Object.entries(step)) { const w = r.wins.find((x) => x[0] === boss), i = D.QUESTS.find((x) => x.id === q).steps.findIndex((s) => s.ctrl === 'boss'); ok(`[${policy}] ${boss}: the win is stored at once, before the next scene`, !!w && w[1][q]?.s === i + 1 && w[2] === 0, JSON.stringify(w && [w[1][q], w[2]])); } }
  ok(`[${policy}] ${r.talks.n} talks at the start or end hold the unasked saves back`, r.talks.n > 10 && !r.talks.open.length && !r.S.storyBusy(), r.talks.open.join());
  ok(`[${policy}] never for long (${r.talks.held.toFixed(1)} s, lines read at once)`, r.talks.held < 20);
  ok(`[${policy}] no stray cutscene`, g.cutsceneDepth === 0 && g.mode === 'play');
}
const A = runs.first.game, B = runs.last.game;
ok('choices diverge: contract', A.state.contracts.slots[0] !== B.state.contracts.slots[0]);
ok('choices diverge: terms', !!A.flag('terms.accepted') && !!B.flag('terms.struck'));
ok('terms accepted → a companion is taken', !!A.flag('terms.lost'));
ok('choices diverge: whale', !!A.flag('neulbom.kill') && !!B.flag('neulbom.sleep'));
ok('choices diverge: mumyeong', !!A.flag('mumyeong.ally') && !!B.flag('mumyeong.enemy'));
ok('quota: 3 helped → cull choice keeps one', ['byeongtae', 'boreum', 'yunchae'].filter((id) => A.flag('taken.' + id)).length === 2);

// ================================================================ boss steps: the fight starts well inside the ring, and nobody stays outside a closed one
{
  const { BOSS_COMMON } = await import('../src/data/bosses.js');
  const steps = D.QUESTS.filter((q) => q.main).flatMap((q) => q.steps.filter((s) => s.ctrl === 'boss').map((s) => ({ q, s })));
  ok('four boss steps', steps.length === 4, steps.map((x) => x.q.id).join());
  for (const { q, s } of steps) {
    const { game, ev } = makeGame('first'), p = game.player, b = s.boss;
    // as bosses.js: the wall closes with the start, from then on nobody gets through; the live arena may lie elsewhere (the root's: deep under the ground)
    const A = { x: b.interior ? 40 : b.x, y: b.interior ? -900 : 50, z: b.interior ? -20 : b.z, r: b.r, interior: b.interior };
    const starts = [], aborts = [];
    game.sys.bosses = {
      active: null, open() {}, isDead: () => false, arenaOf: () => A, registerMate() {},
      start(id) { this.active = { bossId: id }; starts.push(Math.hypot(p.pos.x - A.x, p.pos.z - A.z)); ev.emit('boss:start', { id }); },
      abort(why) { this.active = null; aborts.push(why); },
    };
    game.sys.abyss = {}; game.physics = { interior: !!b.interior };
    const S = { game, _abyssFloor: () => 4 };
    const fresh = () => { game.sys.bosses.active = null; starts.length = aborts.length = 0; return CONTROLLERS.boss(S, { step: s, vars: {}, advance() {} }); };
    /** Walk in from direction a, from `from` metres out, at a run; a closed wall stops him at its inside or outside, as he stands. */
    const walk = (c, a, from, to = 0) => { for (let d = from; d > to; d -= 6 / 30) { if (!(game.sys.bosses.active && Math.abs(d - A.r) < 0.6)) p.pos.set(A.x + Math.sin(a) * d, A.y, A.z + Math.cos(a) * d); c.update(1 / 30); if (starts.length) break; } };
    let worst = 0;
    for (let k = 0; k < 8; k++) {
      const c = fresh(); p.state = 'idle'; walk(c, k * Math.PI / 4, A.r + 30);
      worst = Math.max(worst, starts[0] ?? 999);
      // he dies, the fight is called off, he comes back the same way: again from the inside
      game.sys.bosses.active = null; starts.length = 0; p.pos.set(A.x + 200, A.y, A.z); ev.emit('player:revive', {}); c.on['player:revive'](); c.update(1 / 30);
      ok(`${b.id}: nothing starts far away`, !starts.length);
      walk(c, k * Math.PI / 4 + 1, A.r + 30); worst = Math.max(worst, starts[0] ?? 999);
    }
    ok(`${b.id}: starts inside the ring, first time and after a death, from eight sides`, worst <= A.r - BOSS_COMMON.triggerInset + 0.01 && worst > A.r - BOSS_COMMON.triggerInset - 1, worst.toFixed(2) + ' of ' + A.r);
    let c = fresh(); p.pos.set(A.x + A.r + 2, A.y, A.z); for (let i = 0; i < 60; i++) c.update(1 / 30);
    ok(`${b.id}: not from outside the wall`, !starts.length);
    c = fresh(); p.pos.set(A.x + 3, A.y + 20, A.z); for (const st of ['glide', 'air']) { p.state = st; c.update(1 / 30); } ok(`${b.id}: not while he is still flying in`, !starts.length);
    p.state = 'idle'; p.pos.y = A.y; c.update(1 / 30); ok(`${b.id}: once he has landed`, starts.length === 1);
    // he gets out over the closed wall: the fight ends, and begins again when he walks in
    for (let i = 0; i < 90; i++) c.update(1 / 30); ok(`${b.id}: a fight goes on inside`, !aborts.length);
    p.pos.set(A.x + A.r + 5, A.y, A.z); for (let i = 0; i < 20; i++) c.update(1 / 30); ok(`${b.id}: a moment outside is nothing`, !aborts.length);
    for (let i = 0; i < 20; i++) c.update(1 / 30); ok(`${b.id}: left outside the closed wall: the fight ends`, aborts.join() === 'left');
    starts.length = 0; walk(c, 2, A.r + 10); ok(`${b.id}: and starts again inside`, starts.length === 1 && starts[0] < A.r - BOSS_COMMON.triggerInset + 0.01);
    c.dispose();
    // bosses._gates() watches the same line and can be a step earlier than the quest: the same fight all the same
    const mates = [], vars = {}; game.sys.bosses.active = null; game.sys.bosses.registerMate = (m) => { mates.push(m.id); }; game.sys.npcs = { get: (id) => ({ name: id, pos: p.pos }) };
    c = CONTROLLERS.boss(S, { step: s, vars, advance() {} }); game.sys.bosses.active = { bossId: b.id }; c.on['boss:start']({ id: b.id }); c.update(1 / 30);
    ok(`${b.id}: started by the boss system itself: the mates are in it, the next try has the short start`, mates.length === (b.id === 'scale' ? 3 : 0) && vars.bossTried === 1, mates.join());
    c.dispose();
  }
}

// ================================================================ chapter 6 raid: enemies are pooled, the second wave is counted as it stands
{
  const { game } = makeGame('first'), v = {};
  let nid = 0; const pool = Array.from({ length: 6 }, () => ({ id: -1, alive: false, inUse: false, hp: 0 }));
  const spawn = () => { const e = pool.find((x) => !x.inUse); if (!e) return null; e.id = ++nid; e.alive = e.inUse = true; e.hp = 10; return e; };
  const c = CONTROLLERS.sweetGangRaid({ game, say: async () => {} }, { vars: v, enemy: spawn });
  const run = (sec) => { for (let i = 0; i < sec * 30; i++) c.update(1 / 30); }, left = () => +v.raidText.match(/남은 적 (\d+)/)[1];
  run(2); ok('raid: six in the first wave', v.wave === 0 && left() === 6, v.raidText);
  for (const e of pool) { e.alive = false; e.hp = 0; } run(0.2); for (const e of pool) e.inUse = false; // the corpses go back to the pool
  run(2.2); ok('raid: five in the second, in the same bodies', v.wave === 1 && left() === 5, v.raidText);
  run(5); ok('raid: it is not over while they stand', !v.raidDone && left() === 5, v.raidText);
  for (const e of pool) { e.alive = false; e.hp = 0; } run(3); ok('raid: over after the second wave', !!v.raidDone);
}

// ================================================================ harvest ending (sugar 100)
{
  const r = runs.first;
  const g = r.game, S = r.S;
  g.setFlag('ending.done', false); g.state.ending = null;
  g.sys.stats.addSugar(200);
  for (let i = 0; i < 60 * 30 * 3; i++) { r.T += 1 / 30; S.update(1 / 30, g); await new Promise((res) => setImmediate(res)); if (!S._ending && i > 30) break; }
  ok('harvest ending ran', !!g.flag('ending.harvest'));
  ok('harvest restores sugar 85', Math.round(g.state.sugar) === 85, g.state.sugar);
}

// ================================================================ the other endings play through without errors
{
  const r = runs.last;
  const g = r.game, S = r.S;
  for (const id of ['together', 'usurp', 'ember']) {
    g.setFlag('ending.done', false); g.state.ending = null;
    let fin = false;
    S.run('ending_' + id, null).then(() => { fin = true; }, () => { fin = true; });
    for (let i = 0; i < 30 * 200 && !fin; i++) { S.update(1 / 30, g); await new Promise((res) => setImmediate(res)); }
    ok(`ending ${id} completes`, fin && g.state.ending === id && !!g.flag('ending.done'), g.state.ending);
  }
  ok('ember closes the status window', !!g.flag('status.closed'));
  const before = +g.flag('hasol.talks') || 0;
  let talked = false;
  S.hasolTalk().then(() => { talked = true; });
  for (let i = 0; i < 30 && !talked; i++) await new Promise((res) => setImmediate(res));
  ok('hasol hearth talk counts', talked && (+g.flag('hasol.talks')) === before + 1);
}

// ================================================================ smoke: dialog + npcs systems
{
  const { game } = makeGame('first');
  game.ui.modalLayer = new El('div');
  game.ui.openModal = (el, o) => { let done = false; return () => { if (done) return; done = true; o?.onClose?.(); }; };
  dialogSystem.init(game);
  let lieSeen = 0;
  game.events.on('dialog:lie', () => lieSeen++);
  const pr = dialogSystem.choose('okbun', '이름이 뭐냐.', ['정온', { text: '하솔', lie: true }]);
  for (let i = 0; i < 400; i++) { game.frame++; if (i === 200) { dialogSystem.cur.picked = 1; } dialogSystem.update(1 / 60, game); await new Promise((r) => setImmediate(r)); }
  const pick = await Promise.race([pr, new Promise((r) => setTimeout(() => r(-1), 50))]);
  ok('dialog choose resolves', pick === 1, pick);
  ok('dialog:lie emitted', lieSeen === 1);
  const w = dialogSystem.whisper('…내 몸에서 나가.', 0.2);
  for (let i = 0; i < 120; i++) dialogSystem.update(1 / 60, game);
  ok('whisper resolves', await Promise.race([w.then(() => true), new Promise((r) => setTimeout(() => r(false), 50))]));
  const lt = dialogSystem.letter({ title: '약관', body: L.TERMS.body, scroll: true, kind: 'scroll' });
  for (let i = 0; i < 60; i++) { dialogSystem.update(1 / 60, game); }
  dialogSystem.cur.closeReq = true; dialogSystem.cur.result.scrolledToEnd = true;
  for (let i = 0; i < 4; i++) dialogSystem.update(1 / 60, game);
  const res = await Promise.race([lt, new Promise((r) => setTimeout(() => r(null), 50))]);
  ok('letter returns scroll result', res && res.scrolledToEnd === true, JSON.stringify(res));

  const { npcsSystem } = await import('../src/systems/npcs.js');
  const g2 = makeGame('first').game;
  g2.ui.hudLayer = new El('div');
  g2.sys.dialog = { say: async () => {}, busy: false, isOpen: false };
  npcsSystem.init(g2);
  g2.state = newState('정다온', 'story');
  npcsSystem.onNewGame(g2.state, g2);
  g2.mode = 'play';
  for (let i = 0; i < 400; i++) npcsSystem.update(1 / 30, g2);
  ok('npcs: cast built', npcsSystem.actors.size >= 13, npcsSystem.actors.size);
  ok('npcs: fallback residents', npcsSystem.residents.length >= 30, npcsSystem.residents.length);
  ok('npcs: 빈울 harvested pastel', npcsSystem.residents.some((r) => r.harvested));
  g2.state.ledger.echo.yunchae = 3;
  let said = null;
  g2.sys.dialog.say = async (id, lines) => { said = lines; };
  npcsSystem.talkTo('yunchae');
  ok('npcs: echo lines replace chatter', !!said && said.join('').includes('막차'), said && said.join('/'));
  g2.setFlag('doha.processed', true);
  for (let i = 0; i < 30; i++) npcsSystem.update(1 / 30, g2);
  ok('npcs: doha hidden after processing', npcsSystem.actors.get('doha').storyHidden === true);
  npcsSystem.toriSay('관측 중입니다.');
  ok('npcs: 눈알새 adds the stage head', npcsSystem.bubTx.textContent.startsWith('[안내]'));
}

console.log(`\nchecks ${checks - fails}/${checks} · console errors ${errors}`);
if (fails || errors) { console.log('FAIL'); process.exit(1); }
console.log('OK — full story completes under both policies');
