// Shell check (docs/OPEN_WORLD.md): the parts around the game that must not lose the player's input or save. Real modules:
// core/input.js, core/save.js, the Game prototype (src/game.js), ui/ui.js, ui/hud.js, data/strings.js, ui/style.css.
//   input table   : bound keys × keydown / repeat / keyup × mouse captured / typing / not captured
//   save matrix   : torn write → backup, both broken → damaged, storage full → newer memory copy, old saves byte-identical, delete
//   keyLabel      : a readable label for every action, following rebinding
//   prewarm       : state and scene are the same before and after, also when a render or a system throws
//   two tabs      : a slot another page has played on is never written unasked; broken parts of a save are mended or it is damaged
//   prompt, save on hide, context loss, device notice, settings defaults, open-mode wording, HUD font sizes
// Run: node --import ./tools/_nocss.mjs tools/shell.test.mjs
import './_seed.mjs';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

// ---------------------------------------------------------------- a page that records its listeners
class Target {
  constructor() { this._on = {}; }
  addEventListener(t, f) { (this._on[t] ||= []).push(f); }
  removeEventListener(t, f) { this._on[t] = (this._on[t] || []).filter((x) => x !== f); }
  /** Fire an event; returns it (prevented = preventDefault was called). */
  fire(type, props = {}) { const e = { type, prevented: false, repeat: false, preventDefault() { this.prevented = true; }, ...props }; for (const f of [...(this._on[type] || [])]) f(e); return e; }
}
class El extends Target {
  constructor(tag) { super(); this.tagName = String(tag).toUpperCase(); this.children = []; this.style = { props: {}, setProperty(k, v) { this.props[k] = v; } }; this._cls = new Set(); this._q = new Map(); this.textContent = ''; this.parentNode = null; }
  get classList() { const c = this._cls; return { add: (...a) => a.forEach((x) => c.add(x)), remove: (...a) => a.forEach((x) => c.delete(x)), toggle: (x, on) => { const v = on === undefined ? !c.has(x) : !!on; if (v) c.add(x); else c.delete(x); return v; }, contains: (x) => c.has(x) }; }
  set className(v) { this._cls = new Set(String(v).split(/\s+/).filter(Boolean)); }
  get className() { return [...this._cls].join(' '); }
  set innerHTML(v) { this._html = v; this._q.clear(); this.children = []; }
  get innerHTML() { return this._html || ''; }
  get childElementCount() { return this.children.length; }
  appendChild(c) { this.children.push(c); c.parentNode = this; return c; }
  append(...cs) { cs.forEach((c) => this.appendChild(c)); }
  remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter((x) => x !== this); this.parentNode = null; } }
  setAttribute(k, v) { this[k] = v; }
  /** Own children by class first (the HUD looks its parts up right after making them), else a stand-in that is remembered. */
  querySelector(s) {
    const cls = s.startsWith('.') ? s.slice(1) : null;
    const find = (el) => { for (const c of el.children) { if (cls && c._cls?.has(cls)) return c; const d = c.children && find(c); if (d) return d; } return null; };
    const own = find(this); if (own) return own;
    if (!this._q.has(s)) this._q.set(s, new El('div'));
    return this._q.get(s);
  }
  querySelectorAll() { return []; }
}
const win = new Target(), doc = new Target();
globalThis.window = globalThis;
globalThis.addEventListener = win.addEventListener.bind(win);
globalThis.removeEventListener = win.removeEventListener.bind(win);
Object.assign(doc, { body: new El('body'), head: new El('head'), documentElement: new El('html'), pointerLockElement: null, activeElement: null, visibilityState: 'visible', createElement: (t) => new El(t), createElementNS: (n, t) => new El(t), createTextNode: (t) => ({ t, children: [] }), getElementById: () => new El('div'), exitPointerLock() {} });
doc.activeElement = doc.body;
globalThis.document = doc;
globalThis.innerWidth = 1280; globalThis.innerHeight = 720;
if (!globalThis.location) globalThis.location = { search: '' };
/** localStorage with a size limit and a switch that makes every write fail. */
const LS = {
  m: new Map(), limit: Infinity, writes: 0,
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; },
  setItem(k, v) { const others = [...this.m].reduce((n, [a, b]) => n + (a === k ? 0 : b.length), 0); if (others + String(v).length > this.limit) throw new Error('QuotaExceededError'); this.writes++; this.m.set(k, String(v)); },
  removeItem(k) { if (this.m.has(k)) this.writes++; this.m.delete(k); },
  clear() { this.m.clear(); this.limit = Infinity; this.writes = 0; },
};
Object.defineProperty(globalThis, 'localStorage', { value: LS, configurable: true, writable: true });

let checks = 0, fails = 0;
const ok = (cond, msg) => { checks++; if (!cond) { fails++; console.log('  FAIL', msg); } };
const section = (s) => console.log('\n== ' + s);
const origErr = console.error;
let errors = [];
console.error = (...a) => { errors.push(a.map(String).join(' ')); };

const { Input, codeLabel, isTextField } = await import('../src/core/input.js');
const SAVE = await import('../src/core/save.js');
const { Game, revealAll } = await import('../src/game.js');
const { UI, needsDeviceNotice, deviceNotice } = await import('../src/ui/ui.js');
const { hudSystem } = await import('../src/ui/hud.js');
const { openText, plain } = await import('../src/data/strings.js');

// ================================================================ input
section('input: the browser keeps its hands off bound keys while the mouse is captured');
{
  const canvas = new El('canvas');
  const input = new Input(canvas);
  ok(input.bindings.jump.includes('AltLeft') && input.bindings.jump.includes('KeyB'), 'jump: Alt and B by default');
  input.bindings.photo = ['F9']; input.bindings.map = ['KeyM', 'F2']; // a player who put things on the F row
  const lock = (on) => { doc.pointerLockElement = on ? canvas : null; doc.fire('pointerlockchange'); };
  const key = (type, code, o = {}) => win.fire(type, { code, target: doc.body, ...o });
  const BOUND = ['AltLeft', 'AltRight', 'Space', 'Tab', 'F9', 'F2', 'KeyW', 'KeyB', 'KeyF', 'KeyE', 'ShiftLeft', 'Digit1'];
  const KINDS = [['keydown', {}], ['keydown', { repeat: true }], ['keyup', {}]];
  lock(true);
  for (const c of BOUND) for (const [t, o] of KINDS) ok(key(t, c, o).prevented, `captured: ${c} ${t}${o.repeat ? ' (repeat)' : ''} is prevented`);
  ok(!key('keydown', 'F5').prevented && !key('keydown', 'F12').prevented, 'captured: F5 and F12 are not bound and still reach the browser');
  input.bindings.jump = ['KeyN'];
  ok(key('keydown', 'AltLeft').prevented && key('keyup', 'AltLeft').prevented, 'captured: Alt never opens the browser menu, even when jump sits on another key');
  input.bindings.jump = ['AltLeft', 'AltRight', 'KeyB'];

  const fields = [new El('input'), new El('textarea'), new El('select'), Object.assign(new El('div'), { isContentEditable: true })];
  for (const f of fields) {
    ok(isTextField(f), `${f.tagName} is a typing place`);
    for (const [t, o] of KINDS) ok(['Space', 'Tab', 'AltLeft', 'KeyB'].every((c) => !key(t, c, { ...o, target: f }).prevented), `typing in ${f.tagName}: ${t} left alone`);
    doc.activeElement = f;
    ok(!key('keydown', 'Space').prevented, `focus in ${f.tagName}: left alone wherever the event comes from`);
    doc.activeElement = doc.body;
  }
  ok(!isTextField(Object.assign(new El('input'), { type: 'range' })) && !isTextField(Object.assign(new El('input'), { type: 'checkbox' })), 'a slider or a check box is not a typing place');

  lock(false);
  for (const c of BOUND) for (const [t, o] of KINDS) ok(!key(t, c, o).prevented, `not captured: ${c} ${t}${o.repeat ? ' (repeat)' : ''} left alone`);
  // a run without pointer lock (open book, or a browser that refuses the lock): the four page keys stay with the game, as before
  input.ownsPageKeys = () => true;
  ok(['Tab', 'Space', 'ArrowDown', 'AltLeft'].every((c) => key('keydown', c).prevented) && !key('keydown', 'KeyW').prevented && !key('keydown', 'F9').prevented, 'run without capture: Tab, Space, arrows and Alt only');
  ok(!key('keydown', 'Space', { target: new El('button') }).prevented, 'run without capture: Space still presses a focused button');
  input.ownsPageKeys = null;

  // the pressed / released bookkeeping is untouched by the guard
  lock(true); input.endFrame(); input.down.clear();
  key('keydown', 'KeyB'); ok(input.pressed('jump') && input.isDown('jump'), 'B jumps');
  input.endFrame(); key('keydown', 'KeyB', { repeat: true }); ok(!input.pressed('jump') && input.isDown('jump'), 'a repeat is not a second press');
  key('keyup', 'KeyB'); ok(!input.isDown('jump') && input.released('jump'), 'and it lets go');
  lock(false); input.endFrame();
}

// ================================================================ save
section('save: backup, damage, full storage, old saves');
{
  const { newState, writeSlot, readSlot, inspectSlot, deleteSlot, slotSummaries } = SAVE;
  const K = (s) => `windfall.save.v1.slot${s}`;
  const make = (salt, saved, mode = 'open') => Object.assign(newState('시험', mode), { salt, saved });
  const fresh = () => { for (let s = 1; s <= 3; s++) deleteSlot(s); LS.clear(); };

  fresh();
  ok(writeSlot(1, make(10, 1000)) && LS.getItem(K(1) + '.bak') === null, 'first write: no backup yet');
  const first = LS.getItem(K(1));
  ok(writeSlot(1, make(20, 2000)) && LS.getItem(K(1) + '.bak') === first, 'second write: the first save is the backup');
  ok(readSlot(1).salt === 20 && inspectSlot(1).from === 'main', 'the newest save is read');

  // torn write
  const whole = LS.getItem(K(1));
  LS.m.set(K(1), whole.slice(0, whole.length >> 1));
  let r = inspectSlot(1);
  ok(r.from === 'bak' && r.state.salt === 10 && !r.damaged, 'truncated JSON: read from the backup');
  let row = slotSummaries()[0];
  ok(row.recovered === true && !row.damaged && !row.empty && row.name === '시험', 'and the title row says so');
  ok(writeSlot(1, make(30, 3000)) && LS.getItem(K(1) + '.bak') === first && readSlot(1).salt === 30, 'a broken save never replaces the good backup');

  // both broken
  for (const junk of ['{"v":1,"na', 'null', '[]', '"x"', '']) {
    LS.m.set(K(1), junk); LS.m.set(K(1) + '.bak', '{oops');
    r = inspectSlot(1); row = slotSummaries()[0];
    ok(r.state === null && r.damaged && row.damaged === true && !row.empty, `both unreadable (${JSON.stringify(junk)}): damaged, not empty`);
    ok(typeof r.raw === 'string' && r.raw.length > 0, 'the raw text is there to copy');
  }
  ok(readSlot(1) === null && slotSummaries()[1].empty === true, 'readSlot gives null; an empty slot is just empty');

  // storage full
  fresh();
  writeSlot(1, make(1, 1000));
  LS.limit = 10;
  ok(writeSlot(1, make(2, 2000)) === false, 'full storage: the write reports failure');
  ok(readSlot(1).salt === 2 && inspectSlot(1).from === 'memory', 'the newer memory copy wins over the stored one');
  ok(JSON.parse(LS.getItem(K(1))).salt === 1, 'the stored save is still whole');
  LS.limit = Infinity;
  ok(writeSlot(1, make(3, 3000)) && readSlot(1).salt === 3, 'room again: written');
  LS.m.set(K(1), JSON.stringify(make(9, 1500))); // the slot changed under this page (another tab), older than the copy that once failed
  ok(readSlot(1).salt === 9 && inspectSlot(1).from === 'main', 'the memory copy is gone after a successful write');
  LS.m.set(K(1), JSON.stringify(make(9, 9000)));
  LS.limit = 10; writeSlot(1, make(4, 4000));
  ok(readSlot(1).salt === 9, 'an older memory copy loses to a newer stored save');
  // full with a backup in the way: the spare copy makes room for the current save
  fresh(); writeSlot(1, make(1, 1)); writeSlot(1, make(2, 2));
  const one = LS.getItem(K(1)).length; LS.limit = Math.round(one * 1.5);
  ok(writeSlot(1, make(3, 3)) && readSlot(1).salt === 3 && LS.getItem(K(1) + '.bak') === null, 'storage with room for one: the backup gives way');
  // ...but not when it is the only readable copy
  fresh(); writeSlot(1, make(1, 1)); writeSlot(1, make(2, 2)); LS.m.set(K(1), '{torn'); LS.limit = 10;
  writeSlot(1, make(3, 3));
  ok(JSON.parse(LS.getItem(K(1) + '.bak')).salt === 1, 'the only readable copy is not thrown away for a write that fails');

  // old saves (both modes, and one from before the mode field) load as they are
  fresh();
  const olds = { open: make(5, 500), story: make(6, 600, 'story') };
  const older = make(7, 700, 'story'); delete older.mode; delete older.progress; delete older.pois; olds.older = older;
  for (const [n, st] of Object.entries(olds)) {
    LS.clear(); const json = JSON.stringify(st); LS.m.set(K(2), json); LS.writes = 0;
    const s = readSlot(2); slotSummaries(); inspectSlot(2);
    ok(s && s.salt === st.salt && s.mode === (n === 'open' ? 'open' : 'story'), `${n} save loads in its mode`);
    if (n !== 'older') ok(JSON.stringify(s) === json, `${n} save: what is read is byte for byte what was stored`);
    ok(LS.getItem(K(2)) === json && LS.writes === 0, `${n} save: reading writes nothing`);
  }

  // delete
  fresh();
  writeSlot(3, make(1, 1)); writeSlot(3, make(2, 2));
  for (const k of ['ledger', 'hearth']) { LS.setItem(`windfall.${k}.v1.slot3`, '{}'); LS.setItem(`windfall.${k}.v1.slot2`, '{}'); }
  deleteSlot(3);
  ok([...LS.m.keys()].every((k) => !k.includes('slot3')), 'deleteSlot leaves nothing of the slot: ' + [...LS.m.keys()].join(', '));
  ok(LS.getItem('windfall.ledger.v1.slot2') === '{}' && LS.getItem('windfall.hearth.v1.slot2') === '{}', 'and does not touch the others');
  ok(readSlot(3) === null && slotSummaries()[2].empty === true, 'the slot is empty, not damaged');
  // a new character never finds the previous one's backup
  writeSlot(3, make(1, 1)); writeSlot(3, make(2, 2)); LS.m.delete(K(3)); writeSlot(3, make(8, 8)); LS.m.set(K(3), '{torn');
  ok(inspectSlot(3).damaged, 'a backup left by an older character is not offered');
  fresh();
}

// ================================================================ a headless game around the real prototype
function shell(mode = 'open') {
  const canvas = new El('canvas');
  const log = { prompt: [], notice: [], saves: 0, sfx: [] };
  const g = Object.create(Game.prototype);
  Object.assign(g, {
    THREE, canvas, scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), systems: [], sys: {}, interactables: [],
    mode: 'play', slot: 1, settings: {}, cutsceneDepth: 0, time: 0, frame: 0, glLost: false, _hideSaveAt: -Infinity, state: SAVE.newState('시험', mode),
    input: new Input(canvas), audio: { sfx: (n) => log.sfx.push(n), setVolumes() {} },
    ui: { modalOpen: false, prompt: (h) => log.prompt.push(h), notice: (t) => log.notice.push(t) },
    player: { pos: new THREE.Vector3(), yaw: 0, state: 'ground' },
    save() { log.saves++; },
  });
  return { g, log, canvas };
}

section('keyLabel');
{
  const { g } = shell();
  const seen = {};
  for (const a of Object.keys(g.input.bindings)) {
    const t = g.keyLabel(a); seen[a] = t;
    ok(typeof t === 'string' && t.length > 0 && t !== '없음' && !/^(?:Key|Digit|Arrow|Mouse|Numpad)|(?:Left|Right)$/.test(t), `${a}: "${t}" is a label, not a code`);
  }
  ok(seen.interact === 'E' && seen.jump === 'Alt' && seen.dodge === 'Space' && seen.sprint === 'Shift' && seen.pause === 'Esc' && seen.inventory === 'Tab' && seen.attackL === '좌클릭' && seen.attackH === '우클릭' && seen.lock === '휠 클릭' && seen.hotbar2 === '2', 'the familiar ones: ' + JSON.stringify(seen));
  g.input.bindings.interact = ['F9']; ok(g.keyLabel('interact') === 'F9', 'follows rebinding');
  g.input.bindings.interact = []; ok(g.keyLabel('interact') === '없음', 'nothing bound');
  ok(g.keyLabel('noSuchAction') === '없음' && codeLabel(undefined) === '', 'unknown action');
}

section('prompt: a broken enemy with nothing else in reach');
{
  const { g, log } = shell();
  g.sys.enemies = { findExecutable: () => ({ broken: true }) };
  g._interactables();
  ok(/마무리 일격/.test(log.prompt.at(-1) || '') && /class="key">E</.test(log.prompt.at(-1)), 'prompt with no interactable near: ' + log.prompt.at(-1));
  ok(g.currentInteractable == null, 'and E has nothing of its own to trigger');
  g.input.bindings.interact = ['KeyH']; g._interactables();
  ok(/class="key">H</.test(log.prompt.at(-1)), 'the prompt names the key that is bound');
  g.player.state = 'execute'; g._interactables(); ok(log.prompt.at(-1) === null, 'not while the blow is already running');
  for (const st of ['dead', 'locked', 'glide', 'swim']) { g.player.state = st; g._interactables(); ok(log.prompt.at(-1) === null, `not while ${st}: E does no blow there`); }
  g.player.state = 'ground'; g.sys.enemies.findExecutable = () => null; g._interactables(); ok(log.prompt.at(-1) === null, 'no broken enemy: no prompt');
  // next to a chest the blow still comes first, and E does not open the chest
  let opened = 0;
  g.addInteractable({ pos: new THREE.Vector3(1, 0, 0), label: '상자를 연다', onInteract: () => opened++ });
  g.input.bindings.interact = ['KeyE']; g.input.pressedThisFrame.add('KeyE');
  g.sys.enemies.findExecutable = () => ({ broken: true }); g._interactables();
  ok(/마무리 일격/.test(log.prompt.at(-1)) && opened === 0, 'beside a chest: the blow first');
  g.player.state = 'locked'; g.player.speed = 0; g._interactables(); ok(opened === 0 && /마무리 일격/.test(log.prompt.at(-1)), 'also for the moment the player cannot move: E does not slip through to the chest'); g.player.state = 'ground';
  g.sys.enemies.findExecutable = () => null; g._interactables();
  ok(/상자를 연다/.test(log.prompt.at(-1)) && opened === 1, 'then the chest');
}

section('save on hide');
{
  const now = performance.now; let clock = 1e6; performance.now = () => clock;
  const run = (over = {}, mode = 'open') => { const { g, log } = shell(mode); Object.assign(g, over); g.saveOnHide(); return log.saves; };
  ok(run() === 1, 'in the field: saved');
  ok(run({ mode: 'paused' }) === 1, 'with a menu open over the run: saved');
  ok(run({ mode: 'title' }) === 0 && run({ mode: 'loading' }) === 0 && run({ mode: 'cutscene' }) === 0, 'not on the title, while loading or in a cutscene');
  ok(run({ cutsceneDepth: 1 }) === 0, 'not inside a scripted scene');
  ok(run({ sys: { abyss: { busy: true } } }) === 0, 'not while a floor is changing');
  ok(run({ sys: { regression: { isRewinding: () => true } } }) === 0, 'not during a rewind');
  ok(run({ sys: { bosses: { active: { id: 'scale' } } } }) === 0 && run({ sys: { bosses: { active: { id: 'scale' } } } }, 'story') === 1, 'open world: not in a boss fight (story mode: as its autosave does)');
  ok(run({ player: { state: 'dead', pos: new THREE.Vector3() } }) === 0, 'not when dead');
  const { g, log } = shell();
  g._bindHideSave();
  doc.visibilityState = 'visible'; doc.fire('visibilitychange'); ok(log.saves === 0, 'coming back does not save');
  doc.visibilityState = 'hidden'; doc.fire('visibilitychange'); ok(log.saves === 1, 'hiding the tab saves');
  clock += 1200; win.fire('pagehide'); ok(log.saves === 1, 'closing it right after does not save twice');
  clock += 5000; win.fire('pagehide'); ok(log.saves === 2, 'five seconds later it does');
  doc.visibilityState = 'visible'; performance.now = now;
}

section('one slot in two tabs');
{
  // a second copy of save.js is the second page: its own memory, the same storage
  const OTHER = await import('../src/core/save.js?page=2');
  const { newState, readSlot, writeSlot, deleteSlot, claimSlot, takenElsewhere } = SAVE;
  const K = (s) => `windfall.save.v1.slot${s}`;
  const make = (salt, saved) => Object.assign(newState('시험', 'open'), { salt, saved });
  const main = () => JSON.parse(LS.getItem(K(1)));
  /** A game of this page with the real save(); toasts and the pause event are written down. */
  const page = () => {
    const { g } = shell(); delete g.save;
    const t = { toasts: [], paused: 0 };
    Object.assign(g, { sky: { hours: 9, day: 1 }, events: { emit: (n) => { if (n === 'ui:pause') t.paused++; } }, whenShown: (f) => f() });
    g.player.safe = new THREE.Vector3(); g.ui.toast = (s) => t.toasts.push(s); g.loadState = (s) => { g.state = s; };
    return { g, t };
  };
  const begin = () => { deleteSlot(1); OTHER.deleteSlot(1); LS.clear(); writeSlot(1, make(10, 1000)); const p = page(); p.g.loadSlot(1); return p; };

  let { g, t } = begin();
  g.state.salt = 11; ok(g.save() === true && main().salt === 11 && g.lastSave === 'ok', 'alone: every save is stored');
  g.state.salt = 12; ok(g.save() === true && main().salt === 12 && !t.toasts.length, 'and the next one too');

  // the other tab continues the slot, plays on and saves
  OTHER.claimSlot(1);
  g.state.salt = 13; ok(takenElsewhere(1) && g.save() === false && main().salt === 12, 'the other tab has only begun to play: this one stores nothing any more');
  OTHER.writeSlot(1, make(99, 9e12));
  doc.visibilityState = 'hidden'; const now = performance.now; let clock = 1e6; performance.now = () => (clock += 60000);
  t.toasts.length = 0; g._toldTaken = false;
  ok(g.saveOnHide() === true && main().salt === 99 && !t.toasts.length, 'hiding or closing this tab leaves the other save alone, and says nothing nobody sees');
  doc.visibilityState = 'visible'; performance.now = now;
  g.state.saved = 1e15; for (let i = 0; i < 5; i++) ok(g.save() === false && main().salt === 99, 'no other save gets through either, whatever the clock says');
  ok(g.lastSave === 'taken' && t.toasts.length === 1 && /다른 탭/.test(t.toasts[0]) && t.toasts[0].includes(g.keyLabel('pause')), 'the player is told once: ' + t.toasts[0]);
  g.input.bindings.pause = ['KeyP']; g._toldTaken = false; g.save(); ok(t.toasts[1].includes('P 메뉴'), 'with the key he has bound: ' + t.toasts[1]);

  // coming back to this tab
  ({ g, t } = begin()); OTHER.writeSlot(1, make(99, 2000));
  g._checkTaken(); ok(t.paused === 1 && g.lastSave === 'taken', 'looking at this tab again opens the pause menu, before time is spent here');
  let noted = 0; g.sys.screens = { _pauseNote: () => { noted++; } }; g.mode = 'paused'; g._checkTaken();
  ok(noted === 1 && t.paused === 1, 'an open pause menu is written anew');
  g.sys = {}; g.mode = 'title'; g._toldTaken = false; g._checkTaken(); ok(t.paused === 1 && noted === 1, 'nothing on the title');
  g.sys = { screens: { _pauseNote: () => { noted++; } } }; g.save(); ok(noted === 2, 'a save made while the pause menu is open: the menu says how it ended'); g.sys = {};
  // the book or the shelter's menu lies over the messages: he hears it when it is closed
  ({ g, t } = begin()); OTHER.writeSlot(1, make(99, 2000)); Object.defineProperty(g.ui, 'modalOpen', { value: true, writable: true, configurable: true }); g.mode = 'paused'; g._autosaveT = 5; g._checkTaken();
  ok(!t.toasts.length && !t.paused && !g._toldTaken && g._autosaveT > 55 && g._autosaveT <= 60, 'back in this tab with another window open: not said behind it, but soon after (not a save every frame while it is open)');
  g.ui.modalOpen = false; g.mode = 'play'; g.save(); ok(t.toasts.length === 1 && g._toldTaken, 'said as soon as it is closed');

  // the two ways out
  g.mode = 'paused'; g.state.salt = 14; ok(g.keepThisGame() === true && main().salt === 14 && JSON.parse(LS.getItem(K(1) + '.bak')).salt === 99, 'keep this game: stored, the other one is the spare copy');
  ok(OTHER.takenElsewhere(1), 'now the other tab is the one that must not save');
  OTHER.claimSlot(1); OTHER.writeSlot(1, make(50, 5000));
  ok(g.loadSlot(1) === true && g.state.salt === 50 && g.save() === true && g.lastSave === 'ok', 'open the other save: it is read, and this tab saves again');

  // new games, other slots, emptied slots
  ({ g, t } = begin()); OTHER.writeSlot(1, make(99, 2000));
  g.mode = 'title'; g._applyStateToWorld = () => {}; g.setMode = () => {}; g.newGame(1, '새', { mode: 'open' });
  ok(g.save() === true && main().name === '새', 'a new game chosen on the title replaces the slot');
  OTHER.claimSlot(1); OTHER.writeSlot(1, make(99, 2000)); for (const m of ['play', 'paused', 'cutscene']) { g.mode = m; g.newGame(1, '다음', { mode: 'open' }); ok(g.save() === false && main().salt === 99, `the next cycle of a running game does not (${m})`); }
  ({ g, t } = begin()); OTHER.writeSlot(2, make(1, 1)); ok(g.save() === true, 'another slot does not matter');
  OTHER.deleteSlot(1); g.state.salt = 21; ok(!takenElsewhere(1) && g.save() === true && main().salt === 21, 'an emptied slot has nothing to lose: saved again');
  // looking is not playing
  OTHER.claimSlot(1); OTHER.writeSlot(1, make(99, 2000)); readSlot(1); SAVE.slotSummaries(); SAVE.inspectSlot(1);
  ok(g.save() === false && main().salt === 99, 'looking at the rows does not make the newer save known to the running game');
  // a page of the published version leaves no mark of its own: the text alone tells
  ({ g, t } = begin()); LS.m.set(K(1), JSON.stringify(make(77, 1))); ok(g.save() === false && main().salt === 77, 'told by the text alone too');
  // full storage is not another tab
  ({ g, t } = begin()); LS.limit = 10; g.state.salt = 15; ok(g.save() === false && g.lastSave === 'blocked' && t.toasts.length === 1, 'full storage: blocked, told');
  ok(g.save() === false && t.toasts.length === 1 && g.lastSave === 'blocked', 'the reason is there every time, the message once');
  LS.limit = Infinity; ok(g.save() === true && g.lastSave === 'ok' && main().salt === 15, 'room again: saved');
  LS.limit = 10; g.save(); ok(t.toasts.length === 2, 'full a second time: told again');
  LS.limit = Infinity; deleteSlot(1); LS.clear();

  // the copies beside the save: the ledger mirror and the hearth backup
  const { regressionSystem } = await import('../src/systems/regression.js'); const { restSitesSystem } = await import('../src/systems/restSites.js');
  for (const [key, run] of [['ledger', (G) => regressionSystem._writeMirror.call({ game: G, _owner: () => 'o' }, { deaths: 1 })], ['hearth', (G) => restSitesSystem._backupHearth.call({ game: G, _owner: () => 'o' })]]) {
    const at = `windfall.${key}.v1.slot1`;
    ({ g, t } = begin()); run(g); const mine = LS.getItem(at); LS.m.set(at, 'other'); OTHER.writeSlot(1, make(99, 2000)); run(g);
    ok(mine?.length > 5 && LS.getItem(at) === 'other', `the ${key} copy: written while the slot is this page's, not over the other tab's`);
  }
}

section('a save with broken parts');
{
  const { newState, inspectSlot, readSlot, readSpare, writeSlot, deleteSlot, slotSummaries } = SAVE;
  const K = 'windfall.save.v1.slot1';
  const put = (edit, withBak = false) => { deleteSlot(1); LS.clear(); if (withBak) LS.m.set(K + '.bak', JSON.stringify(Object.assign(newState('앞', 'open'), { salt: 5 }))); const s = Object.assign(newState('시험', 'open'), { salt: 7 }); edit(s); LS.m.set(K, JSON.stringify(s)); };
  const safe = [12, 34, 56];
  for (const [n, edit] of Object.entries({ 'player null': (s) => { s.player = null; }, 'no player': (s) => { delete s.player; }, 'player a list': (s) => { s.player = [1]; }, 'no pos': (s) => { delete s.player.pos; }, 'pos too short': (s) => { s.player.pos = [1, 2]; }, 'pos of nulls (NaN)': (s) => { s.player.pos = [NaN, 1, NaN]; }, 'pos text': (s) => { s.player.pos = 'here'; }, 'no cosmetic': (s) => { s.player.cosmetic = null; }, 'time null': (s) => { s.time = null; s.day = null; s.playTime = null; } })) {
    put(edit); const r = inspectSlot(1), s = r.state;
    ok(s && r.from === 'main' && s.salt === 7 && s.player.pos.length === 3 && s.player.pos.every(Number.isFinite) && s.player.cosmetic && Number.isFinite(s.time) && Number.isFinite(s.day) && Number.isFinite(s.playTime), `${n}: mended, the rest of the save is kept`);
    ok(!slotSummaries()[0].damaged && !slotSummaries()[0].empty, `${n}: the row can be opened`);
  }
  put((s) => { s.player.safe = safe; s.player.pos = null; }); ok(readSlot(1).player.pos.join() === safe.join(), 'where he stood is unknown: the last safe place');
  put((s) => { s.player.pos = [1, 2, 3]; s.player.safe = 'x'; }); ok(readSlot(1).player.safe.join() === '1,2,3', 'no safe place: where he stands');
  put((s) => { s.flags = null; }, true); ok(inspectSlot(1).from === 'bak' && readSlot(1).salt === 5, 'the progress itself is gone: the save before it');
  put((s) => { s.flags = 'x'; }); ok(inspectSlot(1).damaged && slotSummaries()[0].damaged && typeof inspectSlot(1).raw === 'string', 'and without one: damaged, the text can be copied');
  put(() => {}); const whole = LS.getItem(K); ok(JSON.stringify(readSlot(1)) === whole, 'a whole save is read as it is');

  // the title never swallows a failure
  const { titleSystem } = await import('../src/ui/title.js');
  const run = (fail, edit = () => {}, withBak = false) => {
    put(edit, withBak); const { g } = shell(); const seen = { shown: 0, panel: [], played: 0, toast: [] };
    Object.assign(g, { audio: { start() {} }, whenShown: (f) => f(), startPlay: () => { seen.played++; g.mode = 'play'; }, mode: 'title' });
    g.ui.toast = (s) => seen.toast.push(s); g.loadState = (s) => { if (fail(s)) { g.mode = 'loading'; throw new Error('cannot open'); } g.state = s; };
    const T = Object.assign(Object.create(titleSystem), { game: g, show: () => { seen.shown++; }, damagedPanel: (n) => seen.panel.push(n), _leave() {} });
    errors = []; T.continueSlot(1); return { g, seen };
  };
  let r = run(() => false); ok(r.seen.played === 1 && !r.seen.toast.length && !r.seen.panel.length, 'a good save: continued');
  r = run((s) => s.salt === 7, undefined, true); ok(r.seen.played === 1 && r.g.state.salt === 5 && /바로 앞의 저장/.test(r.seen.toast[0]), 'a save that throws while it is opened: the one before, and it is said');
  r = run(() => true, undefined, true); ok(!r.seen.played && r.g.mode === 'title' && r.seen.shown === 1 && r.seen.panel.join() === '1', 'both throw: back on the title, with the window of the damaged save');
  r = run(() => true); ok(!r.seen.played && r.g.mode === 'title' && r.seen.panel.join() === '1', 'no second save: the same');
  LS.clear(); deleteSlot(1); r = run(() => false, () => {}); LS.clear(); r.g.mode = 'title';
  { const { g } = shell(); g.audio = { start() {} }; g.mode = 'title'; const said = []; g.ui.toast = (s) => said.push(s); let shown = 0; deleteSlot(1); LS.clear();
    Object.assign(Object.create(titleSystem), { game: g, show: () => { shown++; }, _leave() {} }).continueSlot(1); ok(shown === 1 && said.length === 1, 'emptied by another tab meanwhile: said, and the rows are written anew'); }
  errors = []; deleteSlot(1); LS.clear();
}

section('the code window');
{
  const { codesSystem } = await import('../src/systems/codes.js');
  const { newState, writeSlot, deleteSlot, exportSaveCode } = SAVE;
  for (let i = 1; i <= 3; i++) deleteSlot(i); LS.clear();
  const code = await exportSaveCode(Object.assign(newState('코드', 'open'), { salt: 3 }));
  const all = (el, tag) => [el, ...(el.children || []).flatMap((c) => all(c, tag))].filter((x) => x.tagName === tag);
  const text = (el) => (el.textContent || el.t || '') + (el.children || []).map(text).join('');
  const openIt = async (mode, pastes = 1) => {
    const { g } = shell(); g.mode = mode; g.slot = 2; let el = null; g.ui.openModal = (e) => { el = e; return () => {}; };
    codesSystem.open.call(Object.assign(Object.create(codesSystem), { game: g }));
    const input = all(el, 'TEXTAREA')[0]; input.focus = () => {}; input.value = code; for (let i = 0; i < pastes; i++) input.fire('input');
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 2));
    return { el, input, slots: all(el, 'BUTTON').map(text).filter((s) => /번 칸에 기록/.test(s)) };
  };
  let w = await openIt('title', 3); ok(w.slots.join() === '1번 칸에 기록,2번 칸에 기록,3번 칸에 기록', 'one button per slot, also when the text changes while it is read: ' + w.slots.join(' / '));
  w = await openIt('paused'); ok(w.slots.join() === '1번 칸에 기록,3번 칸에 기록' && /2번 칸/.test(text(w.el)), 'over a running game: not into the slot being played (its next save would undo it)');
  const typed = (key) => { let stopped = false; w.input.fire('keydown', { key, stopPropagation() { stopped = true; } }); return stopped; };
  ok(typed('a') && typed('Enter') && !typed('Escape'), 'letters stay in the field, Esc reaches the game and closes the window');
  await new Promise((r) => setTimeout(r, 60)); LS.clear();
}

section('pixel ratio');
{
  const { g } = shell(); const set = []; const dpr0 = globalThis.devicePixelRatio;
  g.renderer = { setPixelRatio: (v) => set.push(+v.toFixed(3)), setSize: () => set.push('size') };
  const at = (dpr, resScale) => { globalThis.devicePixelRatio = dpr; g.settings = { resScale }; set.length = 0; g._resize(); return set.join(); };
  ok(at(1, 1) === '1,size', 'at the start');
  ok(at(1, 1) === 'size', 'a window that only changes its size keeps it');
  ok(at(1.5, 1) === '1.5,size' && at(2, 1) === '2,size' && at(3, 1) === '2,size', 'zoomed in, or on a finer screen: as many pixels as at the start there, at most 2');
  ok(at(0.5, 0.75) === '0.375,size', 'zoomed out, with the resolution setting');
  globalThis.devicePixelRatio = 1; g._dpr = 1; let n = 0; g._resize = () => { n++; };
  ok(/devicePixelRatio !== this\._dpr\) this\._resize\(\)/.test(Game.prototype.start.toString()), 'and the loop notices it without a resize event (another screen)');
  globalThis.devicePixelRatio = dpr0;
}

// ================================================================ prewarm
section('prewarm leaves everything as it was');
{
  const build = () => {
    const S = shell(), { g } = S, sc = g.scene;
    const mesh = (name, over = {}) => Object.assign(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()), { name, ...over });
    const terrain = new THREE.Group(); terrain.name = 'terrain'; terrain.add(mesh('chunk', { visible: false }));
    const abyss = new THREE.Group(); abyss.name = 'abyss'; abyss.visible = false; abyss.add(mesh('floor'), new THREE.HemisphereLight());
    const inst = new THREE.InstancedMesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial(), 8); inst.count = 0; inst.name = 'enemies';
    const lamp = new THREE.PointLight(); lamp.visible = false;
    const auto = mesh('halo'); let shown = 0; // like bells.js hideWhenEmpty: `visible` answers from the count
    Object.defineProperty(auto, 'visible', { get: () => shown > 0, set() {}, configurable: true, enumerable: true });
    const sky = mesh('sky.dome');
    sc.add(terrain, abyss, inst, lamp, auto, sky);
    sc.fog = new THREE.Fog(0x112233, 5, 90);
    const seen = [], queued = [];
    g.renderer = { vp: new THREE.Vector4(0, 0, 1280, 720), shadowMap: { autoUpdate: true }, getViewport(v) { return v.copy(this.vp); }, setViewport(x, y, w, h) { if (x.isVector4) this.vp.copy(x); else this.vp.set(x, y, w, h); }, compile(s) { queued.push(`${s.fog?.isFogExp2 ? 'exp2' : 'linear'}:${s.children.map((c) => c.name).filter(Boolean).join()}`); },
      render(s) { const on = (o) => s.children.includes(o) && o.visible; seen.push({ fog: s.fog?.isFogExp2 ? 'exp2' : s.fog?.isFog ? 'linear' : 'none', abyss: on(abyss), halo: on(auto), inst: s.children.includes(inst) && inst.count, sky: on(sky), lamp: lamp.visible, lampIn: s.children.includes(lamp), w: this.vp.z }); } };
    const snap = () => { const o = []; sc.traverse((x) => o.push([x.name, x.type, x.visible, x.frustumCulled, x.count ?? null, typeof Object.getOwnPropertyDescriptor(x, 'visible')?.get])); return JSON.stringify({ o, n: sc.children.length, fog: [sc.fog.type, sc.fog.color.getHex(), sc.fog.near, sc.fog.far], vp: g.renderer.vp.toArray(), sm: g.renderer.shadowMap.autoUpdate, state: g.state, mode: g.mode, fogId: sc.fog.uuid ?? 0 }); };
    return { ...S, seen, queued, snap, sc, abyss, auto };
  };
  let W = build(), before = W.snap(), fog = W.sc.fog;
  let undone = 0;
  W.g.systems = [{ name: 'a', prewarm: (game) => { ok(game === W.g, 'a system gets the game'); const m = new THREE.Mesh(); W.sc.add(m); return () => { undone++; W.sc.remove(m); }; } }, { name: 'b' }, { name: 'c', prewarm() {} }];
  ok(W.g.prewarm() === true, 'prewarm ran');
  ok(W.snap() === before, 'state, scene flags, fog, viewport and shadow switch are the same after');
  ok(W.sc.fog === fog && undone === 1, 'the same fog object is back, the system undid its part once');
  ok(W.seen.length === 2 && W.seen[0].fog === 'linear' && W.seen[1].fog === 'exp2', 'two frames: outdoor fog, dungeon fog — ' + JSON.stringify(W.seen.map((s) => s.fog)));
  ok(W.seen.every((s) => s.halo && s.inst === 1 && s.w === 16) && W.seen[1].abyss, 'hidden groups, empty instanced meshes and self-hiding meshes were drawn, in a small corner');
  ok(W.seen.every((s) => s.lamp === false && s.lampIn), 'a light that is off stays off, and none is left out (the light count is part of every program)');
  ok(W.seen[0].sky === true && W.seen[1].sky === false && W.seen[0].abyss === false, 'the sky is not drawn under the ground, nor the dungeon rooms under the open sky');
  ok(W.queued.length === 2 && W.queued[0] === 'linear:terrain,enemies,halo,sky.dome' && W.queued[1] === 'exp2:abyss,enemies,halo', 'and the programs are queued the same way, before the first frame: ' + W.queued.join(' | '));

  for (const when of [1, 2]) {
    W = build(); before = W.snap(); let n = 0; const draw = W.g.renderer.render; W.g.renderer.render = function (s) { if (++n === when) throw new Error('lost'); draw.call(this, s); };
    errors = [];
    ok(W.g.prewarm() === false && W.snap() === before && errors.length === 1, `render ${when} throws: put back all the same, one error logged`);
  }
  W = build(); before = W.snap(); errors = [];
  W.g.systems = [{ name: 'bad', prewarm() { throw new Error('no'); } }, { name: 'badUndo', prewarm: () => () => { throw new Error('no'); } }];
  ok(W.g.prewarm() === true && W.snap() === before && errors.length === 2, 'a system that throws does not stop the others: ' + errors.length);
  errors = [];
  W = build(); W.g.renderer = null; ok(W.g.prewarm() === false, 'no renderer: skipped');
  W = build(); W.g.renderer = { compile() {} }; ok(W.g.prewarm() === false, 'a renderer that cannot draw: skipped');
  W = build(); W.g.glLost = true; ok(W.g.prewarm() === false && W.seen.length === 0, 'no context: skipped');
  // the helper alone, on accessor `visible`
  W = build(); const back = revealAll(W.sc); ok(W.auto.visible === true, 'revealed'); back(); ok(W.auto.visible === false, 'the accessor answers again');
}

section('starting to play: the programs of materials a mode swapped in, under both fogs');
{
  const { g } = shell(); const sc = g.scene, fog = sc.fog = new THREE.Fog(0x112233, 5, 90), calls = [];
  const mesh = (name) => Object.assign(new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial()), { name });
  sc.add(mesh('hearth'), mesh('sky.dome'), mesh('abyss'), new THREE.PointLight());
  const all = [...sc.children];
  const note = (s) => calls.push(`${s.fog.isFogExp2 ? 'exp2' : 'linear'}:${s.children.map((c) => c.name || c.type).join()}`);
  Object.assign(g, { rig: { snap() {} }, events: { emit() {} }, requestLock() {}, renderer: { compile: note } });
  g.ui.setScreen = () => {}; g.mode = 'title'; g.startPlay();
  const BOTH = 'linear:hearth,sky.dome,PointLight | exp2:hearth,abyss,PointLight';
  const same = () => sc.children.length === all.length && all.every((o, i) => sc.children[i] === o);
  ok(g.mode === 'play' && calls.join(' | ') === BOTH, 'the world under its fog, then what is seen below ground under its own: ' + calls.join(' | '));
  ok(sc.fog === fog && same(), 'the outdoor fog and every scene child are back');
  for (const when of [1, 2]) { let n = 0; g.renderer.compile = () => { if (++n === when) throw new Error('lost'); }; g.startPlay(); ok(sc.fog === fog && same() && n === when, `also when compile ${when} fails`); }
  const deep = sc.fog = new THREE.FogExp2(1, 0.05); calls.length = 0; g.renderer.compile = note; g.startPlay();
  ok(calls.join(' | ') === BOTH && sc.fog === deep && same(), 'loading below ground: the same two sets, and its own fog back');
}

section('context loss');
{
  const { g, log, canvas } = shell();
  let warmed = 0; g.prewarm = () => { warmed++; return true; };
  g._bindContextLoss();
  const e = canvas.fire('webglcontextlost');
  ok(e.prevented && g.glLost && typeof log.notice.at(-1) === 'string' && log.notice.at(-1).length > 5 && log.saves === 1, 'lost: default stopped, a message, a save');
  // keys and mouse while the picture is gone: no frame runs, so nothing takes them away
  doc.pointerLockElement = canvas; doc.fire('pointerlockchange');
  for (const c of ['KeyW', 'Space', 'Escape']) win.fire('keydown', { code: c, target: doc.body });
  for (let i = 0; i < 50; i++) win.fire('mousemove', { movementX: 40, movementY: -10 });
  canvas.fire('webglcontextrestored');
  ok(!g.glLost && warmed === 1 && log.notice.at(-1) === null && g.input.down.size === 0, 'restored: warmed again, message gone, no key stuck');
  g.input.beginFrame();
  ok(!g.input.pressed('dodge') && !g.input.pressed('pause') && g.input.lookDelta().x === 0 && g.input.lookDelta().y === 0, 'and what was pressed or moved at the black screen does not happen all at once');
  doc.pointerLockElement = null; doc.fire('pointerlockchange');
}

// ================================================================ notices, settings, words, HUD
section('device notice');
{
  const dev = (q, pads = []) => Object.assign(new Target(), { matchMedia: (s) => ({ matches: !!q[s] }), navigator: { getGamepads: () => pads }, localStorage: LS, document: { body: new El('body') } });
  const PHONE = { '(pointer: coarse)': true }, HYBRID = { '(pointer: coarse)': true, '(any-pointer: fine)': true };
  ok(needsDeviceNotice(dev(PHONE)) === true, 'a phone: yes');
  ok(needsDeviceNotice(dev({ '(any-pointer: fine)': true })) === false && needsDeviceNotice(dev(HYBRID)) === false, 'a mouse, also beside a touch screen: no');
  ok(needsDeviceNotice(dev(PHONE, [null, { id: 'pad' }])) === false && needsDeviceNotice({}) === false, 'a gamepad, or a browser that cannot tell: no');
  LS.clear();
  const w = dev(PHONE); let done = null; const pr = deviceNotice(w).then((v) => { done = v; });
  await null; const box = w.document.body.children[0];
  ok(!!box && done === null, 'it waits for the button');
  box.children.find((c) => c.tagName === 'BUTTON').fire('click'); await pr;
  ok(done === true && w.document.body.children.length === 0, 'the button closes it');
  ok(await deviceNotice(dev(PHONE)) === false, 'and it does not come back');
  LS.clear(); const w2 = dev(PHONE); const p2 = deviceNotice(w2); w2.fire('gamepadconnected'); ok(await p2 === true, 'connecting a gamepad closes it too');
}

section('settings');
{
  const { g } = shell(); LS.clear();
  const s = Game.prototype._loadSettings.call(g);
  ok(s.hudNextGoal === true && s.tips === true, 'next goal and tips are on by default');
  ok(!['highContrast', 'gameSpeed', 'colorAssist'].some((k) => k in s), 'settings that did nothing are gone');
  LS.setItem('windfall.settings', JSON.stringify({ tips: false, fontScale: 1.4 }));
  const s2 = Game.prototype._loadSettings.call(g);
  ok(s2.tips === false && s2.hudNextGoal === true && s2.fontScale === 1.4, 'a saved choice stays');
  const ts = (v) => { g.settings = { ...s, fontScale: v }; g.applySettings(); return doc.documentElement.style.props['--ts']; };
  ok(ts(1.4) === '1.4' && ts(0.8) === '0.8' && ts(1) === '1' && ts(9) === '1.4' && ts('x') === '1', 'the text size reaches the HUD as --ts, within 0.8 to 1.4');
}

section('open-mode words');
{
  const T = [['착지점이 보이는 테두리', '첫 쉼터가 보이는 테두리'], ['착지점', '첫 쉼터'], ['착지점으로', '첫 쉼터로'], ['착지점을 지나', '첫 쉼터를 지나'], ['착지점과', '첫 쉼터와'], ['착지점에서', '첫 쉼터에서']];
  for (const [a, b] of T) ok(openText(a) === b, `${a} → ${openText(a)}`);
  ok(plain({ state: { mode: 'story' } }, '착지점') === '착지점', 'story mode keeps its word');
  const { ITEMS } = await import('../src/data/items.js');
  ok(!/마름|낙과/.test(openText(ITEMS.essence.desc)) && !/낙과/.test(openText(ITEMS.feathers.desc)), 'bag descriptions: ' + openText(ITEMS.essence.desc) + ' / ' + openText(ITEMS.feathers.desc));
  const ui = Object.create(UI.prototype); ui.game = { state: { mode: 'open' } }; ui.promptEl = new El('div');
  ui.prompt('<span class="key">E</span> 착지점으로 간다'); ok(ui.promptEl.innerHTML.endsWith('첫 쉼터로 간다'), 'the prompt speaks the same way');
}

section('HUD: key chips, cue, text size');
{
  const { g } = shell();
  const layer = new El('div'); g.ui.hudLayer = layer; g.events = { on() {} };
  const hud = Object.assign(Object.create(hudSystem), { markers: new Map(), _dmg: [] }); hud.init(g); hud._syncKeys();
  const chips = () => Object.fromEntries(Object.entries(hud.keyChips).map(([a, el]) => [a, el.textContent]));
  for (const [a, t] of Object.entries(chips())) ok(t === g.keyLabel(a), `chip ${a}: ${t}`);
  g.input.bindings.skill1 = ['Digit7']; g.input.bindings.useItem = ['Mouse4']; g.input.bindings.lantern = []; hud._syncKeys();
  ok(chips().skill1 === '7' && chips().useItem === '마우스 5' && chips().lantern === '–', 'chips follow rebinding: ' + JSON.stringify(chips()));
  hud.cue('소금 +5'); ok(hud.cueText.textContent === '은화 +5', 'the cue line uses open-mode words: ' + hud.cueText.textContent);

  // the red edge: a full-screen animation must not run while nobody is hurt (even transparent, it makes the browser redraw the screen all the time)
  g.player = { ...g.player, hp: 100, hpMax: 100, stamina: 1, staminaMax: 1, vel: new THREE.Vector3() };
  const edge = (hp) => { g.player.hp = hp; try { hud.update(1 / 60, g); } catch (_) { /* the rest of the HUD needs a whole game */ } return hud.hurtEdge.classList.contains('on'); };
  ok(edge(100) === false && edge(20) === true && edge(90) === false, 'the red edge is on under 30 % health only');

  // every in-play text size in style.css follows --ts and never drops under 12 px
  const css = readFileSync(new URL('../src/ui/style.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const HUDSEL = /(?:^|[\s,}])(?:\.hud-|\.hud\b|\.toast\b|\.key\b|#prompt\b|#banner\b|#subtitle\b|\.mr-line\b|#ui \.(?!title)|body #wf-combat-fx)/;
  let sized = 0; const bad = [];
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!HUDSEL.test(m[1])) continue;
    for (const d of m[2].matchAll(/(?:^|;)\s*(font-size|font):\s*([^;]+)/g)) {
      sized++;
      if (!/max\(12px,\s*(?:calc\([\d.]+px \* var\(--ts\)\)|\.\d+em)\)/.test(d[2])) bad.push(`${m[1].trim()} { ${d[0].replace(/^;/, '').trim()} }`);
    }
  }
  ok(sized >= 40 && !bad.length, `${sized} HUD text sizes, all scaled with a 12 px floor` + (bad.length ? ': ' + bad.join(' | ') : ''));
  // text that other files put on the screen with a style of their own: a rule here gives it the same scale (their colours and places stay theirs)
  const injected = { 'progress.js': ['.ow-row', '.ow-hint'], 'combat.js': ['.wf-dmg', '.wf-cue', '.wf-combo'], 'cutscenes.js': ['.qx-timer', '.qx-skip', '.qx-tut .hd', '.qx-tut .row', '.qx-meter .lb'], 'npcs.js': ['.tori-bub', '.tori-bub .tn'], 'collect.js': ['.ks-card'] };
  for (const [f, sels] of Object.entries(injected)) {
    const src = readFileSync(new URL('../src/systems/' + f, import.meta.url), 'utf8');
    for (const q of sels) ok(src.includes(q.split(' ')[0].slice(1)) && [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].some((m) => m[1].split(',').some((x) => (x.trim().startsWith('#ui ') || x.trim().startsWith('body #')) && x.trim().endsWith(q)) && /font-size:\s*max\(12px/.test(m[2])), `${f} ${q}: follows the text size`);
  }
  ok(/\.hud-hurt:not\(\.on\)\s*\{[^}]*animation-play-state:\s*paused[^}]*visibility:\s*hidden/.test(css), 'and it rests and is not painted the rest of the time');
  ok(/--ts:\s*1;/.test(css), '--ts has a value before the settings are read');
}

section('HUD: combat lines and the boss bar, companion names');
{
  const read = (f) => readFileSync(new URL('../src/' + f, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const css = read('ui/style.css'), fx = read('systems/combat.js').match(/st\.textContent = `([\s\S]*?)`/)[1];
  const rule = (src, sel) => { let out = null; for (const m of src.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (m[1].split(',').some((x) => x.trim() === sel)) out = { ...out, ...Object.fromEntries(m[2].split(';').filter((d) => d.includes(':')).map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()])) }; return out; };
  // a CSS length in px on a screen H px high at text size ts
  const px = (v, H, ts) => new Function('max', 'min', 'return ' + v.replace(/calc/g, '').replace(/var\(--tb\)/g, Math.max(1, ts)).replace(/var\(--ts(?:, 1)?\)/g, ts).replace(/([\d.]+)%/g, (_, n) => (n / 100) * H).replace(/px/g, ''))(Math.max, Math.min);
  const hud = '#wf-combat-fx .wf-cue', boss = '#ui:has(.hud-boss.on) ~ ';
  const base = { cue: rule(fx, hud), warn: { ...rule(fx, hud), ...rule(fx, hud + '.warn') } };
  const inFight = { cue: { ...base.cue, ...rule(fx, boss + hud) }, warn: { ...base.warn, ...rule(fx, boss + hud + '.warn') } };
  const size = { cue: rule(css, 'body ' + hud)['font-size'], warn: rule(css, 'body ' + hud + '.warn')['font-size'] };
  ok(/^112px$/.test(rule(css, '.hud-boss').bottom), 'the boss bar ends 112 px above the bottom');
  for (const H of [720, 1080]) for (const ts of [0.8, 1, 1.4]) {
    // the bar with its phase line and second gauge is 88, 93 and 114 px high (browser)
    const bar = [H - 112 - (ts === 1.4 ? 114 : ts === 1 ? 93 : 88), H - 112];
    const box = (o, k) => { const t = px(o[k].top, H, ts); return [t, t + px(size[k], H, ts)]; };
    const c = box(inFight, 'cue'), w = box(inFight, 'warn'), hit = (p, q) => p[0] < q[1] && q[0] < p[1];
    ok(!hit(c, bar) && !hit(w, bar) && !hit(c, w) && Math.max(c[1], w[1]) < H - 24, `${H} px high, text ${ts * 100} %: line ${c.map(Math.round)}, hint ${w.map(Math.round)}, boss bar ${bar.map(Math.round)}`);
    // the bottom-left block starts 104 px above the bottom, at large text its skill slots 88 px: the long hint reaches over them and must end above
    ok(w[1] <= H - (ts > 1 ? 24 + 46 * ts : 24 + 62), `${H} px, ${ts * 100} %: the long hint stays above the skill slots (${Math.round(H - w[1])} px from the bottom)`);
    ok(base.cue.top === '76%' && base.warn.top === '82%', 'without a boss both lines keep their place');
  }
  const cmp = read('systems/companions.js'), font = cmp.match(/\.cmp-hud\{[^}]*?font:(max\(.*?\))\/1\.2/);
  ok(font && [0.8, 1, 1.4].map((ts) => px(font[1], 720, ts)).map((v) => +v.toFixed(1)).join() === '12,12,16.8', 'companion names follow the text size, 12 px at least: ' + font?.[1]);
}

console.error = origErr;
console.log(`\n${checks - fails}/${checks} checks passed`);
process.exit(fails ? 1 : 0);
