// Story engine (GDD 17, 19, 20): data-driven quests from src/data/quests.js, persisted in state.quests + flags 'q.<ID>'.
// Public API: start(id), advance(id), isActive(id), isDone(id), active(), current(), canRing(n) / canLight(n),
// ringBlockedReason(n), track(id), list(), hasolTalk(), endingOptions(), wantsEsc(), skip(), run(name, ctx).
// Emits 'quest:step' {id, step}, 'quest:done' {id}, 'chapter' {n}. Cinematics and live challenges: ./cutscenes.js.
//
// STORY SWITCH (docs/OPEN_WORLD.md): storyOn() is the one switch for the story pack. It is false in the open-world
// mode (state.mode 'open'): no quest starts or resumes, no trigger is dispatched, no script / controller / ending from
// cutscenes.js runs, no chapter banner shows, and the public queries answer as "no story" (isActive false, canRing true).
// The engine object stays registered so that callers (game.js Esc handling, bells, restSites, bounties) need no checks.
import * as THREE from 'three';
import { QUESTS, QUEST_BY_ID, NPC_INFO, BELL_SPOTS, MAIN_LINES, CHAPTERS, HASOL_TALKS, endingOptions } from '../data/quests.js';
import { MAIN_NPCS } from '../data/npcs.js';
import { height } from '../world/heightfield.js';
import { h } from '../ui/ui.js';
import { Cine, SCRIPTS, CONTROLLERS } from './cutscenes.js';
import { isOpen } from './progress.js';

const ABORT = { abort: true };
const EVENT_TYPES = [
  'player:land', 'player:respawn', 'player:revive', 'player:death', 'player:attack', 'player:dodge', 'player:parry', 'player:exhausted',
  'player:jump', 'player:execute', 'player:hurt', 'companion:joined', 'bell:rung', 'beacon:lit', 'flag', 'region:enter',
  'boss:dead', 'boss:start', 'enemy:dead', 'combat:kill', 'combat:parry', 'combat:execute', 'corpse:burn', 'trial:stone',
  'stats:ripen', 'stats:refuse', 'memory:burn', 'rest', 'sugar', 'abyss:floor', 'echo:escape', 'interior', 'dialog:lie', 'escort:done',
  'collect:keepsake', 'abyss:train', 'abyss:self', 'boss:mateDown', 'boss:chosen',
];
// story rest-site names → restSites.js SITES ids (A9)
const REST_ALIAS = { iki: 'moss', bingmak: 'icecamp', emberhut: 'endfire', keeperHut: 'endfire' };
const BEACON_REGION ={ 1: 0, 2: 1, 3: 2, 4: 3, 5: 4 };
const BEACON_LINES = {
  okbun: ['우리 바다 쪽 불도 보이겠지.', '…하솔아, 봐라. 우리가 붙였다.'],
  jaehee: ['불지기 열두 명이 하던 일이다.', '오늘은 둘이서 한다. 그거면 됐다.'],
  soemal: ['쇠는 불에서 났다.', '…오래간만에 쇠가 운다. 좋은 소리로.'],
  iryeong: ['젖은 손으로 불을 붙이면 연기가 많이 난다.', '괜찮다. 연기는 하늘에 쓰는 기도다.'],
};

/** B-floor number (1..4) from an abyss payload or interior info; null when unknown. */
function floorOf(e) {
  if (!e) return null;
  if (Number.isFinite(e.b)) return e.b;
  if (Number.isFinite(e.k)) return e.k + 1;
  if (Number.isFinite(e.floor)) return e.abyss ? e.floor + 1 : e.floor;
  if (e.info) return floorOf(e.info);
  return null;
}
const fmt = (s, o) => String(s || '').replace(/\{(\w+)\}/g, (_, k) => (o[k] != null ? o[k] : ''));
const isDemo = () => { try { return new URLSearchParams(location.search).has('demo') || import.meta.env?.VITE_DEMO === '1'; } catch (_) { return false; } };

export const questsSystem = {
  name: 'quests',

  // ---------------------------------------------------------------- lifecycle
  init(game) {
    this.game = game;
    this.rt = {};
    this.epoch = 0;
    this.waiters = [];
    this.keyWaiters = [];
    this.trackId = null;
    this.scriptCount = 0;
    this.skippable = false;
    this._skip = false;
    this._pollT = 0; this._markT = 0;
    this._hudKey = '';
    this._markerIds = new Set();
    this._joined = new Set();
    this._availCtx = {};
    this._ending = false;
    this.cine = new Cine(game, this);

    const ev = game.events;
    ev.on('npc:talk', (p) => this._onTalk(p || {}));
    for (const t of EVENT_TYPES) ev.on(t, (p) => this._dispatch(t, p || {}));
    ev.on('companion:joined', (p) => { if (p && p.id) this._joined.add(p.id); });
    ev.on('ui:pause', (p) => {
      if (this.skippable || this.cine.creditsActive) { if (p) p.handled = true; this._requestSkip(); }
    });
    // Sugar 100 (GDD 16.5): harvested at once. stats emits 'sugar:harvest'; the 'sugar' event is the fallback.
    const harvest = () => { if (!this.storyOn()) return; if (!this._ending && !this.game.state.ending && !this.game.flag('ending.harvest')) this._runEnding('harvest'); };
    ev.on('sugar:harvest', harvest);
    // regression (A9) asks who owns the harvest ending screen; the story does, so its fallback modal stays closed
    // restSites (A9) emits 'hasol:talk' {site, count, handled} from a hearth's '하솔과 대화'; the story answers it
    ev.on('hasol:talk', (e) => { if (!this.storyOn() || !e || e.handled || e.n != null || e.story) return; e.handled = true; this.hasolTalk().catch?.(() => {}); });
    // only claim the event when the story really runs (or is already running) the harvest ending;
    // otherwise regression keeps ownership and can fall back to its own rewind (no permanent death)
    ev.on('ending:harvest', (e) => {
      if (!this.storyOn()) return;
      const can = !this._ending && !this.game.state.ending && !this.game.flag('ending.harvest');
      if (e && (can || this._ending)) { e.handled = true; if (can) e.started = true; }
      harvest();
    });
    ev.on('sugar', (e) => { if ((e?.v ?? 0) >= 100) harvest(); });
    // remember the deepest abyss floor reached (B1..B4) so a reload keeps the descent's progress
    // abyss.js (A9) reports 0-based k: 'abyss:floor' {k} and interior info {abyss:true, floor:k}. {b} / {floor} without abyss:true are 1-based.
    const floor = (e) => { const f = floorOf(e); if (Number.isFinite(f) && f >= 1 && f <= 4) this.game.setFlag('abyss.b' + f, true); };
    ev.on('abyss:floor', floor);
    ev.on('interior', (e) => { if (e?.on) floor(e.info); });
  },

  /** The story pack runs only in story mode. */
  storyOn() { return !isOpen(this.game); },

  onNewGame(state) {
    this._reset();
    state.quests = {};
    state.lines = state.lines || [];
    state.chapter = 1;
    if (!this.storyOn()) return; // open world: no prologue, no quest chain
    this.start('M01');
  },

  onLoad(state, game) {
    this._reset();
    if (!state.quests || typeof state.quests !== 'object') state.quests = {};
    if (!Array.isArray(state.lines)) state.lines = [];
    const f = state.flags;
    if (f['ability.cloak']) game.player.abilities.cloak = true;
    if (!this.storyOn()) return;
    for (const c of state.companions || []) this._joined.add(typeof c === 'string' ? c : c?.id);
    this.cine.restoreWorld();
    for (const def of QUESTS) {
      if (f['q.' + def.id] !== 'active') continue;
      const qs = state.quests[def.id] || (state.quests[def.id] = { s: 0, v: {} });
      qs.s = Math.max(0, Math.min(def.steps.length - 1, qs.s | 0));
      if (!qs.v) qs.v = {};
      this._enterStep(def.id, qs.s, true);
    }
    this.trackId = state.quests._track && this.rt[state.quests._track] ? state.quests._track : null;
    this._refreshHud(true);
  },

  onSave(state) {
    if (state.quests) state.quests._track = this.trackId || null;
  },

  _reset() {
    this.epoch++;
    for (const id of Object.keys(this.rt)) this._disposeStep(this.rt[id]);
    this.rt = {};
    for (const w of this.waiters) w.res();
    for (const w of this.keyWaiters) w.res(false);
    this.waiters = []; this.keyWaiters = [];
    this.scriptCount = 0; this.skippable = false; this._skip = false;
    this._finishing = 0; // finished quests, and finished parts of a step, whose last talk is still running
    this.trackId = null;
    this._joined.clear();
    this._ending = false;
    if (this._cutEnd) { try { this._cutEnd(); } catch (_) { /* ignore */ } this._cutEnd = null; }
    for (const id of this._markerIds) this.game.sys.hud?.setMarker?.(id, null);
    this._markerIds.clear();
    this.cine.resetAll();
    if (this._ducked) this.musicDuck(false);
    this._hudKey = '';
    this.game.sys.hud?.setQuest?.('', '');
  },

  // ---------------------------------------------------------------- public API
  start(id) {
    const def = QUEST_BY_ID[id];
    const g = this.game;
    if (!this.storyOn()) return false;
    if (!def || g.flag('q.' + id)) return false;
    g.state.quests[id] = { s: 0, v: {} };
    g.setFlag('q.' + id, 'active');
    if (def.main) this.trackId = id;
    else if (!this.trackId) this.trackId = id;
    if (def.chapterStart) this._chapterStart(def.chapter);
    else if (id !== 'M01') g.ui.toast(def.main ? `제${def.chapter}화 · ${def.title}` : `곁 기록 · ${def.title}`, '', 3200);
    g.audio.sfx('quest', { volume: 0.35, pitch: 0.8 });
    g.events.emit('quest:step', { id, step: 0, started: true });
    this._enterStep(id, 0, false);
    return true;
  },
  advance(id) { const rt = this.rt[id]; if (rt) this._completeStep(rt); },
  isActive(id) { return this.game.flag('q.' + id) === 'active'; },
  isDone(id) { return this.game.flag('q.' + id) === 'done'; },
  active() { return Object.keys(this.rt).map((id) => ({ id, title: QUEST_BY_ID[id].title, step: this.rt[id].i, text: this._stepText(this.rt[id]) })); },
  track(id) { if (this.rt[id]) { this.trackId = id; this._refreshHud(true); } },
  wantsEsc() { return !!(this.skippable || this.cine?.creditsActive); },
  skip() { this._requestSkip(); },
  list() {
    return QUESTS.filter((d) => this.game.flag('q.' + d.id)).map((d) => ({
      id: d.id, title: d.title, chapter: d.chapter, main: !!d.main, done: this.isDone(d.id),
      text: this.rt[d.id] ? this._stepText(this.rt[d.id]) : '',
    }));
  },
  current() { const rt = this._trackedRt(); return rt ? this._stepText(rt) : ''; },
  /** Beacons ask this before lighting (true when the beacon's quest step is current, or already lit). */
  canRing(n) { return this._canRingPure(n); },
  canLight(n) { return this._canRingPure(n); },
  _canRingPure(n) {
    const g = this.game;
    if (!this.storyOn()) return true;
    if (g.flag('bell.' + n) || g.flag('beacon.' + n) || g.flag('ending.done')) return true;
    const b = BELL_SPOTS[n];
    if (!b) return true;
    return !!this.rt[b.quest];
  },
  ringBlockedReason(n) {
    if (this._canRingPure(n)) return '';
    return '불이 붙지 않는다. 아직 이 탑에 올 때가 아니다.';
  },
  /** ?dev=1 debug panel (ui/debug.js): mark earlier main quests done and start chapter n's first quest. */
  debugJumpChapter(n) {
    const g = this.game;
    if (!this.storyOn()) return null;
    n = Math.max(1, Math.min(10, n | 0));
    for (const def of QUESTS) {
      if (!def.main || def.chapter >= n) continue;
      if (this.rt[def.id]) { this._disposeStep(this.rt[def.id]); delete this.rt[def.id]; }
      g.setFlag('q.' + def.id, 'done');
    }
    g.state.chapter = n;
    const first = QUESTS.find((d) => d.main && d.chapter === n && !g.flag('q.' + d.id));
    if (first) this.start(first.id);
    this._refreshHud(true);
    return first?.id || null;
  },
  /** Ending availability for screens / tests. */
  endingOptions() { return endingOptions(this.game.state, this.game.sys.stats?.keptCount?.()); },
  /** 화덕 '하솔과 대화' (GDD 19 동거 조건 12회). restSites calls this; resolves when the whispers are done. */
  async hasolTalk() {
    const g = this.game;
    if (!this.storyOn()) return 0;
    const n = +g.flag('hasol.talks') || 0;
    const lines = HASOL_TALKS[n % HASOL_TALKS.length];
    g.setFlag('hasol.talks', n + 1);
    const d = g.sys.dialog;
    for (const l of lines) {
      if (typeof d?.whisper === 'function') await d.whisper(l);
      else { g.ui.subtitle(l, 3.4); await new Promise((r) => setTimeout(r, 3400)); }
    }
    g.events.emit('hasol:talk', { n: n + 1, story: true, handled: true });
    return n + 1;
  },

  // ---------------------------------------------------------------- step machinery
  _enterStep(id, i, resume) {
    const def = QUEST_BY_ID[id];
    const step = def.steps[i];
    const rt = { id, def, i, step, busy: false, interacts: [], props: [], ctrl: null, pendingScript: !!step.script, epoch: this.epoch, eventHit: false, t: 0, resumed: !!resume };
    this.rt[id] = rt;
    const ctx = rt.ctx = this._ctx(def, rt);
    const v = ctx.vars;
    v.sub = v.sub || {};
    if (step.all) for (const s of step.all) this._registerTriggers(rt, s);
    else this._registerTriggers(rt, step);
    try { step.onEnter?.(ctx); } catch (e) { console.error('[quest onEnter]', id, e); }
    if (step.ctrl && CONTROLLERS[step.ctrl]) {
      try { rt.ctrl = CONTROLLERS[step.ctrl](this, ctx); } catch (e) { console.error('[quest ctrl]', id, e); }
    }
    const startOnStart = () => {
      rt.busy = true; rt.onStartRunning = true;
      const octx = this._onceCtx(ctx, rt);
      this._waitFree().then(() => step.onStart(octx)).catch((e) => { if (e !== ABORT) console.error('[quest onStart]', id, e); })
        .finally(() => { if (rt.epoch === this.epoch && this.rt[id] === rt) { rt.busy = false; rt.onStartRunning = false; } });
    };
    if (resume) {
      if (step.all && this._allDone(step, v)) rt.healAll = true;
      // A step whose only completion path is a var set at the end of its own onStart (M03 cull,
      // M05 sign, M09 choice, M11 wind, M12 after, ...) would soft-lock if the save landed while
      // that onStart was still running: replay it. One-shot effects are guarded by _onceCtx.
      else if (this._onStartCompletes(step) && !this._safeCheck(step, ctx)) startOnStart();
    } else if (step.onStart) {
      if (v.once) for (const k of Object.keys(v.once)) if (k.startsWith(step.id + ':')) delete v.once[k];
      startOnStart();
    }
    this._refreshHud(true);
    this._markT = 1;
  },

  _allDone(step, v) {
    const req = step.all.filter((x) => !x.optional);
    return (req.length ? req : step.all).every((x) => v.sub[x.id]);
  },

  _registerTriggers(rt, s) {
    const g = this.game, ctx = rt.ctx;
    if (s.interact) {
      const it = g.addInteractable({
        pos: () => this._resolvePos(s.interact.pos, ctx),
        radius: s.interact.radius || 3,
        label: s.interact.label || '살펴보기',
        priority: s.interact.priority ?? 1.2, // story objects win over nearby NPC chatter
        enabled: () => !rt.busy && this.rt[rt.id] === rt && !(s !== rt.step && ctx.vars.sub[s.id]) && !(s.check && this._safeCheck(s, ctx)),
        onInteract: () => this._onInteract(rt, s),
      });
      rt.interacts.push(it);
    }
  },
  _safeCheck(s, ctx) { try { return !!s.check(ctx); } catch (_) { return false; } },

  // True when nothing but the step's own onStart can make its check pass.
  _onStartCompletes(step) {
    return !!(step.onStart && step.check && (step.rerunOnResume
      || (!step.reach && !step.event && !step.ctrl && !step.interact && !step.all && !step.script
        && !step.on && !step.talk && !step.flag && !step.companion)));
  },

  // onStart ctx whose one-shot side effects (currency, trust, weapons, refusals, chapter-end
  // event) and choice results are recorded in vars.once, so a replay after reload neither
  // double-grants nor diverges from what the player already picked.
  _onceCtx(ctx, rt) {
    const stepId = rt.step.id;
    let seq = 0;
    const store = () => { const v = ctx.vars; return v.once || (v.once = {}); };
    const once = (op, fn) => (...a) => {
      const k = `${stepId}:${op}:${seq++}`, o = store();
      if (o[k]) return undefined;
      o[k] = 1;
      return fn(...a);
    };
    const o = Object.create(ctx);
    for (const op of ['essence', 'salt', 'sugar', 'trust', 'clock', 'weapon', 'refusal', 'relic']) {
      if (typeof ctx[op] === 'function') o[op] = once(op, ctx[op]);
    }
    o.choose = async (...a) => {
      const k = `${stepId}:choose:${seq++}`, st = store();
      if (k in st && typeof st[k] === 'number') return st[k];
      const r = await ctx.choose(...a);
      if (typeof r === 'number') store()[k] = r;
      return r;
    };
    o.cliff = async (n) => {
      const k = `${stepId}:cliff:${seq++}`;
      const ch = CHAPTERS[n];
      if (ch?.cliff?.length) await this.big(ch.cliff);
      const st = store();
      if (st[k]) return;
      st[k] = 1;
      this.game.events.emit('chapter:end', { n });
    };
    return o;
  },

  /**
   * True while somebody is talking at the start, in the middle or at the end of a quest. What the talk has changed so far is only half of it, and
   * the rest would not be said again after a load: game.js writes no unasked save meanwhile (tab hidden or closed, the 60 s autosave).
   * A step that is one long script is not meant: it starts over when it is loaded, and some of them run for as long as the player explores.
   */
  storyBusy() { return this._finishing > 0 || Object.values(this.rt).some((rt) => rt && (rt.onStartRunning || (rt.busy && !rt.step?.script))); },

  _disposeStep(rt) {
    if (!rt) return;
    for (const it of rt.interacts) this.game.removeInteractable(it);
    rt.interacts = [];
    for (const p of rt.props) this.cine.removeProp(p);
    rt.props = [];
    if (rt.ctrl) { try { rt.ctrl.dispose?.(); } catch (e) { console.error('[quest ctrl dispose]', e); } rt.ctrl = null; }
  },

  async _completeStep(rt) {
    if (!rt || rt.done || this.rt[rt.id] !== rt) return;
    rt.done = true; rt.busy = true;
    const ep = this.epoch;
    const g = this.game;
    try { await rt.step.onComplete?.(rt.ctx); } catch (e) { if (e !== ABORT) console.error('[quest onComplete]', rt.id, e); }
    if (ep !== this.epoch) return;
    this._disposeStep(rt);
    const next = rt.i + 1;
    if (next >= rt.def.steps.length) { await this._finish(rt); return; }
    g.state.quests[rt.id].s = next;
    if (rt.def.main) this.trackId = rt.id;
    // A boss is beaten: stored at once, before the next talk or scene begins (the save of bosses.js, 2.5 s later, is dropped inside a scene).
    // Each step that follows a boss starts over when it is loaded.
    if (rt.step.ctrl === 'boss' && g.mode === 'play') g.save();
    g.events.emit('quest:step', { id: rt.id, step: next });
    this._enterStep(rt.id, next, false);
  },

  async _completeSub(rt, s) {
    const v = rt.ctx.vars;
    if (v.sub[s.id] || rt.done) return;
    v.sub[s.id] = 1;
    this.game.audio.sfx('pickup', { volume: 0.3, pitch: 0.8 });
    const ep = this.epoch;
    this._finishing++; // a talk here is not said again after a load either
    try { await s.onDone?.(rt.ctx); } catch (e) { if (e !== ABORT) console.error('[quest sub]', e); }
    if (ep === this.epoch) this._finishing--;
    this._refreshHud(true);
    this._markT = 1;
    if (this._allDone(rt.step, v)) await this._completeStep(rt);
  },

  async _finish(rt) {
    const g = this.game, def = rt.def, ctx = rt.ctx;
    delete this.rt[rt.id];
    g.setFlag('q.' + def.id, 'done');
    this._applyReward(def.reward || {}, def);
    for (const l of MAIN_LINES) if (l.quest === def.id) this._pushLine(l.who, l.text);
    g.events.emit('quest:done', { id: def.id });
    g.audio.sfx('quest', { volume: 0.4, pitch: 0.7 });
    if (this.trackId === def.id) this.trackId = null;
    this._refreshHud(true);
    this._markT = 1;
    const ep = this.epoch;
    this._finishing++;
    try { await def.onDone?.(ctx); } catch (e) { if (e !== ABORT) console.error('[quest onDone]', def.id, e); }
    if (ep !== this.epoch) return;
    this._finishing--;
    if (g.mode === 'play') g.save();
    this._pollAvailability();
  },

  _applyReward(r, def) {
    const g = this.game, parts = [];
    if (r.essence) { this._essence(r.essence); parts.push(`진액 +${r.essence}`); }
    if (r.salt) { this._salt(r.salt); parts.push(`소금 +${r.salt}`); }
    if (r.weapon) this._weapon(r.weapon);
    for (const [k, v] of Object.entries(r.flags || {})) g.setFlag(k, v);
    for (const [v, d] of Object.entries(r.trust || {})) this._trust(v, d);
    if (r.regain) { try { g.sys.stats?.regainMemory?.(); } catch (e) { console.error('[regain]', e); } }
    if (parts.length) setTimeout(() => g.ui.toast(parts.join(' · '), '', 3200), 500);
  },

  _pushLine(who, text) {
    const L = this.game.state.lines || (this.game.state.lines = []);
    if (!L.some((l) => l.who === who && l.text === text)) L.push({ who, text });
  },
  ensureLines() { return this.game.state.lines || []; },

  // ---------------------------------------------------------------- resource helpers (defensive)
  _essence(n) {
    const g = this.game;
    if (typeof g.sys.stats?.addEssence === 'function') g.sys.stats.addEssence(n, 'quest');
    else { g.state.essence = (g.state.essence || 0) + n; g.events.emit('essence', { v: g.state.essence, delta: n, src: 'quest' }); }
  },
  _salt(n) {
    const g = this.game;
    if (typeof g.sys.stats?.addSalt === 'function') g.sys.stats.addSalt(n, 'quest');
    else g.state.salt = (g.state.salt || 0) + n;
  },
  _sugar(d, reason = 'story') {
    const g = this.game;
    if (typeof g.sys.stats?.addSugar === 'function') g.sys.stats.addSugar(d, reason);
    else { g.state.sugar = Math.max(0, Math.min(100, (g.state.sugar || 0) + d)); g.events.emit('sugar', { v: g.state.sugar, delta: d, reason }); }
  },
  _trust(v, d) {
    const g = this.game;
    if (!d) return;
    const T = g.sys.trust;
    if (typeof T?.addLevel === 'function') T.addLevel(v, d, 'quest');
    else {
      g.state.trust = g.state.trust || {};
      const prev = g.state.trust[v] | 0;
      g.state.trust[v] = Math.max(0, Math.min(5, prev + d));
      g.events.emit('trust', { village: v, v: g.state.trust[v], prev, reason: 'quest' });
    }
  },
  /** Raise a village to at least `lv` (never lowers). trust.set(v, level) is A11's exact-level API. */
  _trustSet(v, lv) {
    const g = this.game, T = g.sys.trust;
    const cur = typeof T?.level === 'function' ? T.level(v) : (g.state.trust?.[v] | 0);
    if (cur >= lv) return;
    if (typeof T?.set === 'function') { try { T.set(v, lv, 'quest'); return; } catch (e) { console.error('[trust]', e); } }
    this._trust(v, lv - cur);
  },
  _clock(d) {
    const g = this.game;
    const R = g.sys.regression;
    if (typeof R?.addClock === 'function') { R.addClock(d, 'story'); return; }
    const L = g.state.ledger || (g.state.ledger = { clock: 0 });
    L.clock = Math.max(0, Math.min(10, (L.clock || 0) + d));
    g.events.emit('clock', { n: L.clock, delta: d });
  },
  _weapon(id) {
    const g = this.game;
    if (typeof g.sys.items?.giveWeapon === 'function') { g.sys.items.giveWeapon(id); return; }
    const W = g.state.gear?.weapons;
    if (Array.isArray(W) && !W.some((w) => w.id === id)) W.push({ id, lv: 0 });
    g.events.emit('items:weapon', { id });
  },

  // ---------------------------------------------------------------- triggers
  _subs(rt) { return rt.step.all ? rt.step.all.filter((s) => !rt.ctx.vars.sub[s.id]) : [rt.step]; },

  _pollTrigger(rt, s) {
    const g = this.game, p = g.player, ctx = rt.ctx;
    if (s.reach) {
      const R = s.reach;
      if (Math.hypot(p.pos.x - R.x, p.pos.z - R.z) < R.r && (R.minY == null || p.pos.y >= R.minY) && (R.y == null || Math.abs(p.pos.y - R.y) < (R.ry || R.r))) return true;
    }
    if (s.flag && (s.flagValue !== undefined ? g.flag(s.flag) === s.flagValue : !!g.flag(s.flag))) return true;
    if (s.companion && this._hasCompanion(s.companion)) return true;
    if (s.event && rt.eventHit && (!rt.step.all || rt.eventSub === s.id || !rt.eventSub)) return true;
    if (s.check) { try { if (s.check(ctx)) return true; } catch (e) { console.error('[quest check]', e); } }
    return false;
  },

  _dispatch(type, p) {
    for (const id of Object.keys(this.rt)) {
      const rt = this.rt[id];
      const st = rt.step;
      const hooks = [st, ...(st.all || [])];
      for (const s of hooks) {
        const fn = s.on && s.on[type];
        if (fn) { try { fn(rt.ctx, p); } catch (e) { console.error('[quest on]', id, type, e); } }
        if (s.event && s.event.type === type) {
          let ok = true;
          try { ok = s.event.match ? !!s.event.match(p, rt.ctx) : true; } catch (_) { ok = false; }
          if (ok) { rt.eventHit = true; if (s !== st) rt.eventSub = s.id; }
        }
      }
      const c = rt.ctrl;
      if (c && c.on && c.on[type]) { try { c.on[type](p); } catch (e) { console.error('[quest ctrl on]', e); } }
    }
  },

  _onTalk(p) {
    if (!this.storyOn() || p.handled || !p.id) return;
    const matches = this._talkMatches(p.id);
    let idle = null;
    if (!matches.length) {
      for (const id of Object.keys(this.rt)) {
        const rt = this.rt[id];
        const fn = rt.step.idleTalk && rt.step.idleTalk[p.id];
        if (fn && !rt.busy) { idle = { rt, fn }; break; }
      }
    }
    if (!matches.length && !idle) return;
    p.handled = true;
    this._runTalk(p.id, matches, idle);
  },

  _talkTarget(rt, s) {
    if (!s.talk) return null;
    if (s.talkTo) { try { return s.talkTo(rt.ctx); } catch (_) { return null; } }
    return s.talk;
  },

  _talkMatches(npc) {
    const out = [];
    for (const id of Object.keys(this.rt)) {
      const rt = this.rt[id];
      if (rt.busy || rt.done) continue;
      for (const s of this._subs(rt)) if (this._talkTarget(rt, s) === npc) out.push({ rt, s });
    }
    out.sort((a, b) => (a.rt.def.main === b.rt.def.main ? 0 : a.rt.def.main ? 1 : -1));
    return out;
  },

  async _runTalk(npc, matches, idle) {
    const ep = this.epoch;
    try {
      if (idle) { idle.rt.busy = true; try { await idle.fn(idle.rt.ctx); } finally { if (this.rt[idle.rt.id] === idle.rt) idle.rt.busy = false; } return; }
      let list = matches;
      for (let guard = 0; guard < 4 && list.length; guard++) {
        for (const m of list) {
          if (ep !== this.epoch || m.rt.busy || m.rt.done || this.rt[m.rt.id] !== m.rt) continue;
          m.rt.busy = true;
          let r;
          try { r = await m.s.onTalk?.(m.rt.ctx); } finally { if (this.rt[m.rt.id] === m.rt) m.rt.busy = false; }
          if (ep !== this.epoch) return;
          if (r === false) continue;
          if (m.rt.step.all && m.s !== m.rt.step) await this._completeSub(m.rt, m.s);
          else await this._completeStep(m.rt);
        }
        this._pollAvailability();
        await this.wait(0.05);
        list = this._talkMatches(npc);
      }
    } catch (e) { if (e !== ABORT) console.error('[quest talk]', e); }
  },

  async _onInteract(rt, s) {
    if (rt.busy || rt.done) return;
    rt.busy = true;
    let r = true;
    const ep = this.epoch;
    try { r = await s.interact.onInteract?.(rt.ctx); } catch (e) { if (e !== ABORT) console.error('[quest interact]', e); r = false; }
    if (ep !== this.epoch || this.rt[rt.id] !== rt) return;
    rt.busy = false;
    if (r === false) return;
    if (s.check || s.flag) return; // the step's own condition decides (poll)
    if (rt.step.all && s !== rt.step) await this._completeSub(rt, s);
    else await this._completeStep(rt);
  },

  _pollAvailability() {
    const g = this.game;
    if (g.mode !== 'play') return;
    for (const def of QUESTS) {
      if (g.flag('q.' + def.id)) continue;
      let ok = false;
      const actx = this._availCtx[def.id] || (this._availCtx[def.id] = this._ctx(def, null));
      try { ok = !!def.available?.(actx); } catch (e) { ok = false; }
      if (ok) this.start(def.id);
    }
  },

  // ---------------------------------------------------------------- frame update
  update(dt, game) {
    const playing = game.mode === 'play' || game.mode === 'cutscene';
    this.cine.update(dt, playing);
    if (!playing || !this.storyOn()) return;
    if (this.waiters.length) {
      const keep = [];
      for (const w of this.waiters) { w.t -= dt; if (w.t <= 0 || this._skip) w.res(); else keep.push(w); }
      this.waiters = keep;
    }
    if (this.keyWaiters.length) {
      const inp = game.input;
      const keep = [];
      for (const w of this.keyWaiters) {
        w.t += dt;
        if (w.actions.some((a) => inp.pressed(a))) w.res(true);
        else if (w.max && w.t > w.max) w.res(false);
        else keep.push(w);
      }
      this.keyWaiters = keep;
    }
    if (this.skippable && (game.input.pressed('interact') || game.input.pressed('pause'))) this._requestSkip();
    if (this.cine.creditsActive && game.input.pressed('pause')) this._requestSkip();

    for (const id of Object.keys(this.rt)) {
      const rt = this.rt[id];
      rt.t += dt;
      if (rt.ctrl && rt.ctrl.update) { try { rt.ctrl.update(dt); } catch (e) { if (!rt._ctrlErr) { console.error('[quest ctrl]', id, e); rt._ctrlErr = 1; } } }
      if (rt.pendingScript && game.mode === 'play' && !game.ui.modalOpen && !rt.busy && !this.scriptCount) {
        rt.pendingScript = false;
        this._runStepScript(rt);
        continue;
      }
      if (rt.busy || rt.done || rt.step.script || game.mode !== 'play') continue;
      if (rt.healAll) {
        if (game.ui.modalOpen) continue;
        rt.healAll = false;
        this._completeStep(rt);
        continue;
      }
      for (const s of this._subs(rt)) {
        if (s.talk && !s.check && !s.reach) continue;
        if (this._pollTrigger(rt, s)) {
          if (rt.step.all && s !== rt.step) this._completeSub(rt, s);
          else this._completeStep(rt);
          break;
        }
      }
    }

    this._pollT += dt;
    if (this._pollT > 0.5) {
      this._pollT = 0;
      if (game.mode === 'play' && !this.scriptCount) this._pollAvailability();
    }
    this._markT += dt;
    if (this._markT > 0.25) { this._markT = 0; this._refreshMarkers(); this._refreshHud(false); }
  },

  fixed(dt) {
    for (const id of Object.keys(this.rt)) { const c = this.rt[id].ctrl; if (c && c.fixed) { try { c.fixed(dt); } catch (_) { /* ignore */ } } }
  },

  async _runStepScript(rt) {
    const fn = SCRIPTS[rt.step.script];
    rt.busy = true;
    const ep = this.epoch;
    this.scriptCount++;
    try { if (fn) await fn(this, rt.ctx); } catch (e) { if (e !== ABORT) console.error('[quest script]', rt.step.script, e); }
    this.scriptCount = Math.max(0, this.scriptCount - 1);
    if (ep !== this.epoch || this.rt[rt.id] !== rt) return;
    rt.busy = false;
    await this._completeStep(rt);
  },

  async run(name, ctx) {
    const fn = SCRIPTS[name];
    if (!fn || !this.storyOn()) return;
    this.scriptCount++;
    try { await fn(this, ctx); } catch (e) { if (e !== ABORT) console.error('[quest run]', name, e); else throw e; } finally { this.scriptCount = Math.max(0, this.scriptCount - 1); }
  },

  async _runEnding(id) {
    if (this._ending || !this.storyOn()) return;
    this._ending = true;
    try { await this.run('ending_' + id, this._ctx({ id: '_ending', steps: [] }, null)); } catch (_) { /* aborted by a load */ }
    this._ending = false;
  },

  _chapterStart(n) {
    const g = this.game;
    if ((g.state.chapter || 1) < n) g.state.chapter = n;
    if (n === 1 && !g.flag('ch1.banner')) { g.setFlag('ch1.banner', true); return; } // 1화 banner comes at its end (GDD 4 9:50)
    const ch = CHAPTERS[n];
    setTimeout(() => g.ui.showBanner(`제${n}화`, ch?.title || '', 3), 400);
    g.events.emit('chapter', { n });
  },

  // ---------------------------------------------------------------- HUD + markers
  _trackedRt() {
    if (this.trackId && this.rt[this.trackId]) return this.rt[this.trackId];
    let best = null;
    for (const def of QUESTS) { const rt = this.rt[def.id]; if (!rt) continue; if (def.main) return rt; if (!best) best = rt; }
    return best;
  },
  _stepText(rt) {
    const t = rt.step.text;
    try { return typeof t === 'function' ? t(rt.ctx) : (t || ''); } catch (_) { return ''; }
  },
  _refreshHud(force) {
    const hud = this.game.sys.hud;
    if (!hud?.setQuest) return;
    const rt = this._trackedRt();
    const title = rt ? (rt.def.main ? `제${rt.def.chapter}화 · ${rt.def.title}` : `곁 기록 · ${rt.def.title}`) : '';
    const text = rt ? this._stepText(rt) : '';
    const others = Object.keys(this.rt).length - (rt ? 1 : 0);
    const key = title + '|' + text + '|' + others;
    if (!force && key === this._hudKey) return;
    this._hudKey = key;
    if (!rt || text === '…') { hud.setQuest(rt ? title : '', ''); return; }
    hud.setQuest(title, others > 0 ? `${text}<div style="opacity:.5;font-size:12px;margin-top:3px">다른 기록 ${others}개</div>` : text);
  },
  _refreshMarkers() {
    const hud = this.game.sys.hud;
    if (!hud?.setMarker) return;
    const want = new Map();
    const tracked = this._trackedRt();
    for (const id of Object.keys(this.rt)) {
      const rt = this.rt[id];
      if (rt.step.script) continue;
      const color = rt === tracked ? '#d8c8b0' : '#6f747c';
      const add = (key, m) => { if (m && Number.isFinite(m.x) && Number.isFinite(m.z)) want.set(`q:${id}:${key}`, { x: m.x, z: m.z, icon: m.icon || '◆', color: m.color || color }); };
      if (rt.step.marker === false) continue;
      for (const s of this._subs(rt)) add(s.id || 'main', this._markerFor(rt, s));
    }
    for (const k of this._markerIds) if (!want.has(k)) hud.setMarker(k, null);
    for (const [k, m] of want) hud.setMarker(k, m);
    this._markerIds = new Set(want.keys());
  },
  _markerFor(rt, s) {
    if (s.marker === false) return null;
    const t = this._talkTarget(rt, s);
    if (t) return { ...this.npcPos(t), icon: '◇' };
    if (s.reach) return { x: s.reach.x, z: s.reach.z, icon: '◆' };
    if (s.interact) { const p = this._resolvePos(s.interact.pos, rt.ctx); if (p) return { x: p.x, z: p.z, icon: '◆' }; }
    if (rt.step.boss) return { x: rt.step.boss.x, z: rt.step.boss.z, icon: '✕' };
    return null;
  },

  // ---------------------------------------------------------------- helpers: world, NPCs
  npcPos(id) {
    if (id === 'hasol' || id === 'nunalsae') { const p = this.game.player.pos; return { x: p.x, y: p.y, z: p.z }; }
    const n = this.game.sys.npcs?.get?.(id);
    if (n && n.pos) return { x: n.pos.x, y: n.pos.y, z: n.pos.z };
    const f = NPC_INFO[id];
    return f ? { x: f.x, y: f.y ?? height(f.x, f.z), z: f.z } : { x: 0, y: 0, z: 0 };
  },
  npcName(id) { return this.game.sys.npcs?.get?.(id)?.name || MAIN_NPCS[id]?.name || NPC_INFO[id]?.name || id; },
  _resolvePos(p, ctx) {
    if (!p) return null;
    if (typeof p === 'function') return p(ctx);
    if (p.isVector3) return p;
    return new THREE.Vector3(p.x, p.y ?? Math.max(0, height(p.x, p.z)), p.z);
  },
  _hasCompanion(id) {
    const g = this.game;
    if (this._joined.has(id)) return true;
    try { if (g.sys.companions?.has?.(id)) return true; } catch (_) { /* ignore */ }
    return (g.state.companions || []).some((c) => c === id || c?.id === id);
  },
  _join(id) {
    const g = this.game, c = g.sys.companions;
    if (this._hasCompanion(id)) return;
    let done = false;
    for (const fn of ['join', 'add', 'recruit']) if (typeof c?.[fn] === 'function') { try { c[fn](id); done = true; break; } catch (e) { console.error('[companion]', e); } }
    if (!done) {
      if (!(g.state.companions || []).includes(id)) (g.state.companions || (g.state.companions = [])).push(id);
      g.events.emit('companion:joined', { id });
    }
    this._joined.add(id);
  },
  _leave(id) {
    const g = this.game, c = g.sys.companions;
    for (const fn of ['leave', 'remove', 'dismiss']) if (typeof c?.[fn] === 'function') { try { c[fn](id); break; } catch (e) { console.error('[companion]', e); } }
    if (Array.isArray(g.state.companions)) g.state.companions = g.state.companions.filter((x) => (x?.id ?? x) !== id);
    this._joined.delete(id);
    g.events.emit('companion:left', { id });
  },
  _beaconNative(n) {
    const g = this.game, B = BELL_SPOTS[n];
    if (!B) return null;
    const id = B.native;
    if (g.flag('taken.' + id)) return null;
    if (B.needDone && !this.isDone(B.needDone)) return null;
    const [v, need] = B.trust;
    return (g.state.trust?.[v] || 0) >= need ? id : null;
  },
  async _lightBeacon(n, ctx) {
    const g = this.game, B = BELL_SPOTS[n];
    if (!B) return;
    const lit = () => !!(g.flag('bell.' + n) || g.flag('beacon.' + n));
    const native = this._beaconNative(n);
    if (lit() && (g.flag('beacon.' + n + '.native') || !native)) return;
    const bells = g.sys.bells;
    const hasBells = typeof bells?.light === 'function';
    if (native) {
      ctx.spawnNpc({ id: native, x: B.x + 2.5, z: B.z + 1.5 });
      g.sys.npcs?.get?.(native)?.setPos?.(B.x + 2.5, undefined, B.z + 1.5);
      if (!hasBells) await this.say(native, BEACON_LINES[native] || ['…']); // bells speaks its own companion line
    } else {
      await this.say('narrator', ['혼자 부싯돌을 친다. 불이 붙지만 오래 버티지 못하고 반쯤 꺼진 채로 탄다.']);
    }
    let handled = false;
    if (hasBells) {
      // bells.light(n, {force, companion}) runs the fire VFX, restore G wave, sugar/clock, flag 'beacon.N' and 'beacon:lit'
      if (native) g.setFlag('beacon.' + n + '.companion', true);
      try { await Promise.race([Promise.resolve(bells.light(n, { force: true, companion: !!native, native: !!native, with: native })), this.wait(14)]); } catch (e) { if (e === ABORT) throw e; console.error('[beacon]', e); }
      handled = !!g.flag('beacon.' + n);
    }
    if (!handled) {
      // fallback (no beacon system): fire, ember wave on restore channel G, sugar −8 / clock −1 (half alone)
      g.audio.sfx('fireCrackle', { volume: 1 });
      try { g.restore.wave(BEACON_REGION[n] ?? -1, B.x, B.z, 320, 6, 'G'); } catch (_) { /* ignore */ }
      this._sugar(native ? -8 : -4, 'beacon');
      this._clock(native ? -1 : -0.5);
      if (native) g.setFlag('beacon.' + n + '.native', true);
    }
    g.setFlag('bell.' + n, true);
    if (native) g.setFlag('beacon.' + n + '.native', true);
    // bells.light skips its own emit on the quest path (fromQuest), so the story emits once for both paths
    g.events.emit('bell:rung', { n, native: !!native });
    g.events.emit('beacon:lit', { n, native: !!native, with: native });
    if (!handled && !native && n === 5) await this.whisper('…반만 타네. 불은 원래 둘이 지키는 거래.');
  },
  _relic(id, item) {
    const g = this.game;
    if (g.flag('relic.' + id)) return;
    g.setFlag('relic.' + id, true);
    const K = g.state.items?.keepsakes;
    if (Array.isArray(K) && !K.includes(id)) K.push(id);
    g.events.emit('keepsake:pick', { id, item });
    g.ui.toast(`유품 · ${item}`, '', 2800);
  },
  _abyssFloor() {
    const g = this.game, f = g.state.flags;
    let n = 0;
    for (let k = 1; k <= 4; k++) if (f['abyss.b' + k]) n = k;
    let fl = g.interior ? floorOf(g.interior) : null;
    if (!Number.isFinite(fl)) { const k = g.sys.abyss?.floor; if (Number.isFinite(k) && k >= 0) fl = k + 1; } // abyss.floor getter: 0..3, −1 outside
    if (Number.isFinite(fl) && fl <= 4) n = Math.max(n, fl);
    return n;
  },

  // ---------------------------------------------------------------- timing / cutscene helpers
  wait(sec) {
    const ep = this.epoch;
    return new Promise((res) => {
      if (this._skip || sec <= 0) { Promise.resolve().then(res); return; }
      this.waiters.push({ t: sec, res });
    }).then(() => { if (ep !== this.epoch) throw ABORT; });
  },
  async _waitFree() {
    const g = this.game;
    for (let k = 0; k < 150; k++) {
      if (g.mode === 'play' && !g.ui.modalOpen && !(g.cutsceneDepth > 0)) return;
      await this.wait(0.2);
    }
  },
  waitKey(actions, max = 0) {
    const ep = this.epoch;
    return new Promise((res) => this.keyWaiters.push({ actions, max, t: 0, res })).then((r) => { if (ep !== this.epoch) throw ABORT; return r; });
  },
  _requestSkip() {
    if (!this.skippable && !this.cine.creditsActive) return;
    this._skip = true;
    for (const w of this.waiters) w.res();
    this.waiters = [];
    this.cine.onSkip();
  },
  clearSkip() { this._skip = false; this.skippable = false; this.cine.skipHint(false); },
  /** Begin a cinematic: player locked, HUD hidden, letterbox bars. Returns end(). */
  cut(opts = {}) {
    const g = this.game;
    const endC = g.beginCutscene();
    const changed = opts.mode !== false && g.mode === 'play';
    if (changed) g.mode = 'cutscene';
    this.skippable = !!opts.skippable;
    this._skip = false;
    if (this.skippable) this.cine.skipHint(true);
    if (opts.bars !== false) this.cine.bars(true);
    let ended = false;
    const end = () => {
      if (ended) return; ended = true;
      endC();
      if (changed && g.mode === 'cutscene') g.mode = 'play';
      this.skippable = false; this._skip = false;
      this.cine.skipHint(false);
      this.cine.bars(false);
      if (this._cutEnd === end) this._cutEnd = null;
      if (g.mode === 'play') g.requestLock();
    };
    this._cutEnd = end;
    return end;
  },
  async say(id, lines, opts) {
    const ep = this.epoch;
    const d = this.game.sys.dialog;
    const arr = Array.isArray(lines) ? lines : [lines];
    if (typeof d?.say === 'function') {
      try { await d.say(id, arr, opts); } catch (e) { console.error('[dialog]', e); }
    } else {
      const name = id === 'narrator' ? '' : this.npcName(id);
      for (const l of arr) { this.game.ui.subtitle(name ? `${name}: ${l}` : l, 2.6); await this.wait(Math.max(1.6, l.length * 0.07)); }
    }
    if (ep !== this.epoch) throw ABORT;
  },
  async choose(id, text, options, opts) {
    const ep = this.epoch;
    const d = this.game.sys.dialog;
    let r = 0;
    if (typeof d?.choose === 'function') { try { r = await d.choose(id, text, options, opts); } catch (_) { r = 0; } }
    if (ep !== this.epoch) throw ABORT;
    return r | 0;
  },
  async letter(o) {
    const ep = this.epoch;
    const d = this.game.sys.dialog;
    let res = {};
    if (typeof d?.letter === 'function') { try { res = (await d.letter(o)) || {}; } catch (e) { console.error('[letter]', e); } }
    else res = await this._letterFallback(o);
    if (ep !== this.epoch) throw ABORT;
    return res;
  },
  _letterFallback(o) {
    const g = this.game;
    return new Promise((res) => {
      const panel = h('div.panel', { style: { padding: '26px 30px', maxWidth: '520px', whiteSpace: 'pre-wrap', lineHeight: '1.65', fontSize: '16px', background: '#b9ad97', color: '#241e18' } },
        o.title ? h('div', { style: { fontWeight: '700', marginBottom: '10px' } }, o.title) : null,
        h('div', {}, o.body || ''),
        o.from ? h('div', { style: { textAlign: 'right', marginTop: '12px', opacity: '.7' } }, o.from) : null);
      let close = null;
      const done = () => { if (close) { const c = close; close = null; c(); } };
      close = g.ui.openModal(panel, { onClose: () => { close = null; res({ scrolledToEnd: true }); } });
      panel.addEventListener('click', done);
      this.waitKey(['interact'], 120).then(done, done);
    });
  },
  async whisper(text, sec) {
    const ep = this.epoch;
    const d = this.game.sys.dialog;
    if (typeof d?.whisper === 'function') { try { await d.whisper(text, sec); } catch (_) { /* ignore */ } }
    else { this.game.ui.subtitle(text, sec || 3.2); await this.wait(sec || 3.2); }
    if (ep !== this.epoch) throw ABORT;
  },
  async maleum(lines, opts) {
    const ep = this.epoch;
    const g = this.game, arr = Array.isArray(lines) ? lines : [lines];
    const M = g.maleum;
    if (typeof M?.stack === 'function') {
      try { await Promise.race([Promise.resolve(M.stack(arr, opts)), this.wait(arr.length * 1.4 + 1.2)]); } catch (_) { /* ignore */ }
    } else {
      for (const l of arr) { g.ui.toast(l, '', 2800); await this.wait(0.9); }
    }
    if (ep !== this.epoch) throw ABORT;
  },
  async big(lines, opts) {
    const ep = this.epoch;
    const g = this.game, arr = Array.isArray(lines) ? lines : [lines];
    if (!arr.length) return;
    const M = g.maleum;
    if (typeof M?.big === 'function') {
      try { await Promise.race([Promise.resolve(M.big(arr, opts)), this.wait(arr.length * 2.2 + 2)]); } catch (_) { /* ignore */ }
    } else {
      for (const l of arr) { g.ui.subtitle(l, 2.6); await this.wait(2.2); }
    }
    if (ep !== this.epoch) throw ABORT;
  },
  toriSay(text) {
    const n = this.game.sys.npcs;
    if (typeof n?.toriSay === 'function') { try { n.toriSay(text); return; } catch (_) { /* ignore */ } }
    this.game.maleum?.say?.(text) ?? this.game.ui.subtitle(text, 3.2);
  },
  musicDuck(on) {
    this._ducked = !!on;
    const a = this.game.audio;
    try { if (a.musicBus && a.ctx) a.musicBus.gain.setTargetAtTime(on ? 0.0001 : a.musicVolume, a.ctx.currentTime, on ? 0.8 : 1.5); } catch (_) { /* ignore */ }
    this.game.events.emit('story:silence', { on });
  },

  // ---------------------------------------------------------------- per-quest ctx
  _ctx(def, rt) {
    const S = this, g = this.game;
    const qid = def.id;
    const vars = () => { const qs = g.state.quests[qid] || (g.state.quests[qid] = { s: 0, v: {} }); return qs.v || (qs.v = {}); };
    const addInteract = (o) => { const it = g.addInteractable(o); if (rt) rt.interacts.push(it); return it; };
    return {
      game: g, S, def, id: qid,
      get vars() { return vars(); },
      get st() { return g.state; },
      get player() { return g.player; },
      get step() { return rt && rt.step; },
      get resumed() { return !!(rt && rt.resumed); },
      say: (id, lines, o) => S.say(id, lines, o),
      choose: (id, text, opts, o) => S.choose(id, text, opts, o),
      letter: (o) => S.letter(o),
      whisper: (t, sec) => S.whisper(t, sec),
      maleum: (lines, o) => S.maleum(lines, o),
      big: (lines, o) => S.big(lines, o),
      cliff: async (n) => { const ch = CHAPTERS[n]; if (ch?.cliff?.length) await S.big(ch.cliff); g.events.emit('chapter:end', { n }); },
      tori: (t) => S.toriSay(t),
      toast: (t, k, ms) => g.ui.toast(t, k, ms),
      banner: (t, s, sec) => g.ui.showBanner(t, s, sec),
      prompt: (key, text) => S.cine.prompt(key, text),
      sfx: (n, o) => g.audio.sfx(n, o),
      wait: (s) => S.wait(s),
      fade: (on, black) => g.ui.fade(on, black),
      run: (name) => S.run(name, S._ctx(def, rt)),
      cut: (o) => S.cut(o),
      done: (id) => g.flag('q.' + id) === 'done',
      active: (id) => g.flag('q.' + id) === 'active',
      flag: (k) => g.flag(k),
      setFlag: (k, v = true) => g.setFlag(k, v),
      demo: () => !!(g.state.demo || isDemo()),
      dist: (x, z) => Math.hypot(g.player.pos.x - x, g.player.pos.z - z),
      vec: (x, y, z) => new THREE.Vector3(x, y == null ? Math.max(0, height(x, z)) : y, z),
      subCount: (ids) => ids.filter((k) => vars().sub?.[k]).length,
      subDone: (k) => !!vars().sub?.[k],
      name: () => g.sys.stats?.displayName?.() || g.state.name || '낙과',
      npcName: (id) => S.npcName(id),
      fourth: () => g.flag('party.fourth') || null,
      essence: (n) => S._essence(n),
      salt: (n) => S._salt(n),
      sugar: (d, r) => S._sugar(d, r),
      trust: (v, d) => S._trust(v, d),
      trustSet: (v, lv) => S._trustSet(v, lv),
      clock: (d) => S._clock(d),
      weapon: (id) => S._weapon(id),
      trait: (id) => { try { g.sys.stats?.addTrait?.(id); } catch (e) { console.error('[trait]', e); } g.setFlag('trait.' + id, true); },
      ability: (k) => { g.player.abilities[k] = true; g.setFlag('ability.' + k, true); },
      contract: (god, slot) => {
        const C = g.sys.contracts;
        let ok = false;
        if (typeof C?.sign === 'function') { try { ok = C.sign(god, slot, { free: true, open: slot === 1 }) !== false; } catch (e) { console.error('[contract]', e); } }
        if (!ok) { const st = g.state.contracts; if (st && Array.isArray(st.slots)) { st.slots[slot] = god; } g.events.emit('contract:sign', { god, slot, fallback: true }); }
      },
      refusal: () => { const s = g.state.sys; if (s) s.refusals = (s.refusals || 0) + 1; g.events.emit('refusal', { kind: 'contract', total: s?.refusals || 0 }); },
      stage: (n) => { const U = g.sys.systemUI; if (typeof U?.setStage === 'function') U.setStage(n); else { g.state.sys.stage = Math.max(g.state.sys.stage || 1, n); g.events.emit('maleum:stage', { stage: n }); } },
      restUnlock: (id0) => { const id = REST_ALIAS[id0] || id0; const R = g.sys.restSites; for (const fn of ['unlock', 'discover', 'visit']) if (typeof R?.[fn] === 'function') { try { R[fn](id); return; } catch (e) { console.error('[rest]', e); } } const r = g.state.rest; if (r && !r.visited.includes(id)) r.visited.push(id); },
      join: (id) => S._join(id),
      leave: (id) => S._leave(id),
      relic: (id, item) => S._relic(id, item),
      beaconNative: (n) => S._beaconNative(n),
      lightBeacon: (n) => S._lightBeacon(n, S._ctx(def, rt)),
      abyssFloor: () => S._abyssFloor(),
      npcShow: (id, on) => { try { g.sys.npcs?.get?.(id)?.setVisible?.(on); } catch (_) { /* ignore */ } },
      npcWalk: (id, x, z, sp) => { try { g.sys.npcs?.get?.(id)?.walkTo?.(x, z, sp); } catch (_) { /* ignore */ } },
      npcFollow: (id, on) => { try { g.sys.npcs?.get?.(id)?.follow?.(on); } catch (_) { /* ignore */ } },
      spawnNpc: (spec) => { const n = g.sys.npcs; if (!n) return; if (n.get?.(spec.id) && !spec.force) return; try { n.spawn?.({ y: height(spec.x, spec.z), ...spec }); } catch (e) { console.error('[spawnNpc]', e); } },
      moveNpc: (id, x, z, y) => { try { g.sys.npcs?.get?.(id)?.setPos?.(x, y == null ? undefined : y, z); } catch (_) { /* ignore */ } },
      npcPos: (id) => S.npcPos(id),
      enemy: (kind, x, z, o) => { try { return g.sys.enemies?.spawn?.(kind, x, z, o) || null; } catch (e) { console.error('[enemy spawn]', e); return null; } },
      prop: (kind, pos) => { if (rt) { const p = S.cine.addProp(kind, pos); if (p) rt.props.push(p); return p; } return null; },
      interact: (o) => addInteract(o),
      coastWork: () => S.cine.coastWork(S, rt, addInteract),
      advance: () => { if (rt) S._completeStep(rt); },
    };
  },
};

export { fmt as _fmt };
