// Game: owns renderer, world, player, systems, state and the main loop.
// Systems are plain objects: { name, init?(game), update?(dt, game), fixed?(dt, game), onLoad?(state, game), onNewGame?(state, game), onSave?(state, game) }
import * as THREE from 'three';
import { EventBus } from './core/events.js';
import { Input, codeLabel } from './core/input.js';
import { audio } from './core/audio.js';
import { bake, height, regionAt } from './world/heightfield.js';
import * as HF from './world/heightfield.js';
import * as TERRAIN from './world/terrain.js';
import { restoreMask } from './world/restore.js';
import { Terrain } from './world/terrain.js';
import { Sky } from './world/sky.js';
import { Water } from './world/water.js';
import { physics } from './world/physicsWorld.js';
import { Walker } from './player/walker.js';
import { CameraRig } from './player/camera.js';
import { Avatar } from './player/avatar.js';
import { TUNING } from './player/tuning.js';
import { UI } from './ui/ui.js';
import { newState, writeSlot, readSlot, migrate, claimSlot, takenElsewhere } from './core/save.js';
import { REGIONS } from './data/regions.js';

export class Game {
  constructor(canvas) {
    this.canvas = canvas;
    this.events = new EventBus();
    this.input = new Input(canvas);
    this.audio = audio;
    this.physics = physics;
    this.restore = restoreMask;
    this.TUNING = TUNING;
    this.THREE = THREE;
    this.hf = HF; this.terrainMod = TERRAIN;
    this.systems = [];
    this.sys = {}; // by name
    this.interactables = [];
    this.mode = 'loading'; // loading | title | play | paused | cutscene
    this.state = newState();
    this.slot = 1;
    this.settings = this._loadSettings();
    this.dev = new URLSearchParams(location.search).has('dev');
    this.time = 0;
    this.frame = 0;
    this._acc = 0;
    this.timeScale = 1;
    this.hudVisible = true;
    this._autosaveT = 0;
    this._hideSaveAt = -Infinity;
    this.lastSave = 'ok'; // how the last save() ended: 'ok' | 'blocked' (storage full or closed) | 'taken' (another tab has the slot, see save())
    this.glLost = false; // the browser took the WebGL context away: the loop rests until it is given back
    this.warm = null;    // the warm-up in slices (WarmUp below); made at the end of load()
    this.covered = false; // play was started before the warm-up was done: the loop rests behind the cover until it is
    this.cutsceneDepth = 0;
  }

  // ------------------------------------------------------------ setup
  async load(progress = () => {}) {
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer = r;
    this._fitPixelRatio();
    r.setSize(window.innerWidth, window.innerHeight, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = this.settings.shadows !== false;
    r.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is deprecated since three r186 (PCF is already soft)
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.3, 5000);
    this.camera.position.set(-320, 150, 300);
    window.addEventListener('resize', () => this._resize());
    this._bindContextLoss();

    progress(0.05, '섬이 가라앉는 중…');
    await nextFrame();
    bake();
    progress(0.35, '재를 고르는 중…');
    await nextFrame();
    restoreMask.build();
    this.sky = new Sky(this.scene, r);
    this.water = new Water(this.scene);
    this.terrain = new Terrain(this.scene);
    progress(0.5, '안개를 까는 중…');
    await nextFrame();
    this.terrain.buildAll(-300, 330);
    this.player = new Walker(this.events);
    this.player.game = this;
    this.avatar = new Avatar(this.scene);
    this.rig = new CameraRig(this.camera);
    this.ui = new UI(this);
    // 불러오는 글: 가장 최근 기록이 이야기 모드일 때만 마름의 말투를 쓴다(자유 탐험이 기본).
    let storySave = false;
    try { let best = null; for (let s = 1; s <= 3; s++) { const st = readSlot(s); if (st && (!best || (st.saved || 0) > (best.saved || 0))) best = st; } storySave = !!best && (best.mode || 'story') === 'story'; } catch (_) { storySave = false; }
    progress(0.7, storySave ? '마름이 장부를 펼치는 중…' : '섬을 깨우는 중…');
    await nextFrame();
    // systems init
    for (const s of this.systems) {
      if (s.init) { try { await s.init(this); } catch (e) { console.error('[system init]', s.name, e); } }
    }
    progress(0.92, '빛과 그림자를 맞추는 중…');
    await nextFrame();
    this._bindGlobalKeys();
    this._bindHideSave();
    this.warm = new WarmUp(this);
    this.mode = 'title';
    this.events.emit('game:ready', {});
    // the title's first picture is by far its slowest (every shader it shows is made there): drawn while the loading screen still covers it
    await this._firstPicture();
    progress(1, storySave ? '접수 준비 완료.' : '준비 완료.');
    // everything the title does not show is prepared piece by piece while the title is up (tick → warm.titleFrame)
  }

  /** The first title frame, behind the loading screen. Where the driver links shaders side by side they are queued first and waited for without blocking. */
  async _firstPicture() {
    try {
      this._skipRender = true;
      try { this.tick(0); } finally { this._skipRender = false; } // camera, light and fog where the title has them
      const r = this.renderer, cam = this.camera;
      if (linksAside(r)) {
        this.scene.updateMatrixWorld(); cam.updateMatrixWorld();
        const f = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)), seen = [];
        this.scene.traverseVisible((o) => { if (isDrawn(o) && (!o.frustumCulled || f.intersectsObject(o))) seen.push(o); });
        compileOnly(r, this.scene, cam, seen);
        const t0 = performance.now();
        while (!linked(r) && performance.now() - t0 < 6000) await nextFrame();
      }
      r.render(this.scene, cam);
    } catch (e) { console.error('[first picture]', e); }
    await nextFrame();
  }

  /**
   * Everything at once, in one long frame: used when the graphics context comes back in the middle of a game (at the title WarmUp does the
   * same in slices). Draws everything once, so that no shader is linked and no buffer uploaded on the frame an enemy,
   * a boss or a dungeon floor first appears (measured before: 0.3-0.6 s frames on software GL). Systems may add their own part:
   * sys.prewarm(game) builds what would be built late and may return a function that undoes what must not stay.
   * Two frames, because the fog type is part of three's program key: outdoor linear Fog, dungeon FogExp2. They go to the canvas
   * itself (a render target would link other variants), in a 16×9 px corner. Whatever happens, everything is put back.
   */
  prewarm() {
    const r = this.renderer, scene = this.scene, cam = this.camera;
    if (!r?.render || !scene || !cam || this.glLost) return false;
    const undo = [], t0 = performance.now();
    try {
      for (const s of this.systems) if (typeof s.prewarm === 'function') {
        try { const back = s.prewarm(this); if (typeof back === 'function') undo.push(back); } catch (e) { console.error('[prewarm]', s.name, e); }
      }
      // the avatar finishes two materials on its first update (weapon light, wing-membrane normals): do that before the shaders are made, not after
      try {
        this.avatar?.update?.(0, this.player, 0);
        const wing = this.avatar?.membrane?.geometry;
        if (wing && !wing.attributes.normal) wing.computeVertexNormals();
      } catch (e) { console.error('[prewarm avatar]', e); }
      const fog = scene.fog;
      undo.push(() => { scene.fog = fog; });
      undo.push(revealAll(scene));
      if (r.getViewport && r.setViewport) { const vp = r.getViewport(new THREE.Vector4()); undo.push(() => r.setViewport(vp)); r.setViewport(0, 0, 16, 9); }
      // compile first: every program is queued before the first one is waited for, so the driver links them side by side
      this._queuePrograms();
      if (!fog?.isFog) scene.fog = outdoorFog();
      withOnly(scene, INDOOR_ONLY, () => r.render(scene, cam));
      // the shadow pass does not read the fog: once was enough
      const sm = r.shadowMap;
      if (sm) { const auto = sm.autoUpdate; sm.autoUpdate = false; undo.push(() => { sm.autoUpdate = auto; }); }
      scene.fog = dungeonFog();
      withOnly(scene, OUTDOOR_ONLY, () => r.render(scene, cam));
      return true;
    } catch (e) { console.error('[prewarm]', e); return false; }
    finally {
      while (undo.length) { try { undo.pop()(); } catch (e) { console.error('[prewarm undo]', e); } }
      this.prewarmMs = Math.round(performance.now() - t0); // dev: how long the page stood still for it
    }
  }

  /**
   * Queue the programs of every material, each under the fog it is drawn with: the outdoor world without the dungeon rooms, then below ground
   * without what is only ever drawn outdoors. Programs that exist already cost nothing. The scene's own fog is back afterwards.
   */
  _queuePrograms() {
    const r = this.renderer, scene = this.scene, fog = scene.fog;
    if (!r?.compile) return;
    try {
      if (!fog?.isFog) scene.fog = outdoorFog();
      withOnly(scene, INDOOR_ONLY, () => r.compile(scene, this.camera));
      scene.fog = fog?.isFogExp2 ? fog : dungeonFog();
      withOnly(scene, OUTDOOR_ONLY, () => r.compile(scene, this.camera));
    } finally { scene.fog = fog; }
  }

  /** The graphics driver can take the context away (sleep, driver update, too many tabs): wait with a message instead of a black screen. */
  _bindContextLoss() {
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault(); // without this the browser never gives it back
      this.glLost = true;
      this.ui?.notice?.('화면이 잠시 끊겼다. 그래픽 장치가 돌아오면 멈춘 곳부터 이어진다.');
      this.saveOnHide();
    });
    // three registered its own listener first (in the renderer constructor), so the renderer is usable again here
    this.canvas.addEventListener('webglcontextrestored', () => {
      this.glLost = false;
      // whatever was prepared is gone with the old context. At the title, and behind the cover, the slices start over; in a game all at once.
      if (this.warm && (this.mode === 'title' || this.covered)) this.warm.restart();
      else if (this.mode !== 'loading') this.prewarm();
      this.input.down.clear();
      this.input.endFrame(); // no frame ran meanwhile: what was pressed or moved at the black screen must not all happen at once now
      this.ui?.notice?.(null);
    });
  }

  addSystem(sys) {
    this.systems.push(sys);
    // name must be a string field: a method called `name` on the system object shadows it (weather was unreachable that way)
    if (typeof sys.name === 'string' && sys.name) this.sys[sys.name] = sys;
    else if (sys.name) console.error('[game] system registered without a string name:', String(sys.name).slice(0, 60));
    return sys;
  }

  /** Canvas pixels per CSS pixel, for the screen the window is on and the browser's zoom right now. */
  _fitPixelRatio() {
    this._dpr = window.devicePixelRatio;
    this.renderer.setPixelRatio(Math.min(this._dpr || 1, 2) * (this.settings.resScale ?? 1));
  }
  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
    if (window.devicePixelRatio !== this._dpr) this._fitPixelRatio(); // zoomed, or moved to another screen
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  _loadSettings() {
    const def = { master: 0.9, music: 0.55, sfx: 0.8, sensitivity: 1, invertY: false, invertAir: false, subtitles: true, assist: false, comfort: false, fontScale: 1, resScale: 1, shadows: true, quality: 'normal', brightness: 1, streamer: false, hudNextGoal: true, tips: true };
    try { return { ...def, ...(JSON.parse(localStorage.getItem('windfall.settings') || '{}')) }; } catch (_) { return def; }
  }
  saveSettings() {
    try { localStorage.setItem('windfall.settings', JSON.stringify(this.settings)); } catch (_) { /* ignore */ }
    this.applySettings();
  }
  applySettings() {
    const s = this.settings;
    this.audio.setVolumes({ master: s.master, music: s.music, sfx: s.sfx });
    this.input.sensitivity = s.sensitivity;
    this.input.invertY = s.invertY;
    if (this.player) {
      this.player.invertAir = s.invertAir;
      this.player.assist = s.assist ? { autoLevelMul: 2, stallMinus: 2, aimCone: 10 } : { autoLevelMul: 1, stallMinus: 0, aimCone: 0 };
    }
    physics.updraftRadiusMul = s.assist ? 1.5 : 1;
    if (this.rig) this.rig.motionComfort = !!s.comfort;
    // 글자 크기: --fs는 화면(탭 책, 메뉴)의 기준 크기, --ts는 플레이 중 HUD 글자에 곱하는 배율
    document.documentElement.style.setProperty('--fs', `${18 * (s.fontScale || 1)}px`);
    document.documentElement.style.setProperty('--ts', String(Math.min(1.4, Math.max(0.8, +s.fontScale || 1))));
    if (this.renderer) this.renderer.shadowMap.enabled = s.shadows !== false;
  }

  // ------------------------------------------------------------ state helpers
  flag(k) { return this.state.flags[k]; }
  setFlag(k, v = true) {
    const old = this.state.flags[k];
    if (old === v) return;
    this.state.flags[k] = v;
    this.events.emit('flag', { key: k, value: v, old });
  }
  bells() { let n = 0; for (let i = 1; i <= 5; i++) if (this.state.flags['beacon.' + i]) n++; return n; }

  invCount(id) { return this.state.inv[id] || 0; }
  invAdd(id, n = 1, silent = false) {
    this.state.inv[id] = (this.state.inv[id] || 0) + n;
    this.events.emit('inv', { id, n, total: this.state.inv[id], silent });
  }
  invTake(id, n = 1) {
    if ((this.state.inv[id] || 0) < n) return false;
    this.state.inv[id] -= n;
    this.events.emit('inv', { id, n: -n, total: this.state.inv[id] });
    return true;
  }

  /** Register an interactable: { pos:Vector3|()=>Vector3, radius, label:string|()=>string, enabled?:()=>bool, onInteract(game), priority? } */
  addInteractable(it) { it.radius = it.radius || 3; this.interactables.push(it); return it; }
  removeInteractable(it) { this.interactables = this.interactables.filter((x) => x !== it); }

  // ------------------------------------------------------------ modes
  requestLock() { if (this.mode === 'play' && !this.ui.modalOpen) this.input.requestLock(); }

  startPlay() {
    this.mode = 'play';
    restoreMask.uniforms.uRestoreGlobal.value = this.state.ending === 'ember' ? 1 : 0;
    this.rig.snap(this.player);
    this.ui.setScreen(null);
    this.hudVisible = true;
    this.events.emit('game:play', {});
    // Pooled effects (elite name tags and markers, drop pillars, weapon-skill sparks...) sit invisible in the scene until first used;
    // without this each first use links its shader program on that frame (a one-off 10-50 ms hitch in the middle of a fight).
    // Both fogs again: a mode may swap materials after the title (the open world's hearths), and those were not there to be prewarmed.
    // Started before the warm-up was through: the rest of it is done now, behind a cover, and this comes with it.
    if (this.warm && !this.warm.done) { if (!this.covered) this._finishing = this._finishWarm(); }
    else { try { this._queuePrograms(); } catch (_) { /* no GL context (tests) */ } this._shown(); }
    this.requestLock(); // at once also under the cover: the browser only grants it right after the click
  }

  /**
   * Play was started while the title was still warming up: cover the screen, do the rest in bigger slices, draw the first frame of the game
   * behind the cover, then show it. The game stands still meanwhile (start() skips its tick). After a second the cover says what it waits for.
   */
  async _finishWarm() {
    this.covered = true;
    const lift = coverScreen();
    try {
      await nextFrame(); await nextFrame(); // the cover is on screen before the first slice holds the page
      while (!this.warm.done) {
        if (!this.glLost) this.warm.coverFrame();
        lift.show(this.warm.progress);
        await nextFrame();
      }
    } catch (e) { console.error('[warm-up]', e); }
    this.input?.endFrame?.(); // what was pressed or moved behind the cover must not all happen at once now
    this.covered = false;
    await nextFrame(); await nextFrame(); // the first picture of the game is made behind the cover too
    lift.off();
    this._shown();
  }

  /**
   * Run fn when the player can see the game: now, or when the cover over a not yet finished warm-up lifts. A game that is made or loaded at the
   * title (before startPlay) already counts as covered while the warm-up runs: a short message ends by the real clock and would be over by then.
   */
  whenShown(fn) {
    if (this.covered || (this.mode === 'title' && this.warm && !this.warm.done)) (this._afterCover || (this._afterCover = [])).push(fn); else fn();
  }
  _shown() { for (const fn of (this._afterCover || []).splice(0)) { try { fn(); } catch (e) { console.error('[after cover]', e); } } }

  resumePlay() {
    this.ui.showClickToPlay(false);
    if (this.mode === 'paused') this.mode = 'play';
    this.requestLock();
  }

  /** Begin a cutscene: player locked, HUD hidden. Returns end function. */
  beginCutscene() {
    this.cutsceneDepth++;
    this.player.lock('cutscene');
    this.hudVisible = false;
    let ended = false;
    return () => {
      if (ended) return; ended = true;
      this.cutsceneDepth = Math.max(0, this.cutsceneDepth - 1);
      if (this.cutsceneDepth === 0) { this.player.unlock(); this.hudVisible = true; this.rig.stopShot(); }
    };
  }

  /**
   * New game. opts.mode: 'open' (free exploration, the default) | 'story' (the 10-chapter story, kept as the old edition).
   * Called without a mode from inside a running game (next cycle) it keeps the current game's mode.
   */
  newGame(slot, name = '', opts = {}) {
    const mode = opts.mode || (this.mode === 'play' && this.state?.mode ? this.state.mode : 'open');
    // chosen at the title: the slot is this page's from now on. The next cycle of a running game keeps to the rule of save() instead.
    if (this.mode === 'title' || this.mode === 'loading' || slot !== this.slot) this._takeSlot(slot);
    this.slot = slot;
    this.state = newState(name || (mode === 'open' ? '여행자' : ''), mode);
    this._applyStateToWorld(true);
    for (const s of this.systems) if (s.onNewGame) { try { s.onNewGame(this.state, this); } catch (e) { console.error('[onNewGame]', s.name, e); } }
    // open world: no prologue; first rest site, daytime, starting weapon, glide (systems/progress.js)
    if (mode === 'open') { try { this.sys.progress?.startOpenGame?.(); } catch (e) { console.error('[newGame open]', e); } }
    this.events.emit('game:new', { mode });
    this.save();
  }

  loadSlot(slot) {
    const st = readSlot(slot);
    if (!st) return false;
    this._takeSlot(slot);
    this.slot = slot;
    this.loadState(st);
    return true;
  }

  loadState(st) {
    this.state = migrate(st);
    this._applyStateToWorld(false);
    for (const s of this.systems) if (s.onLoad) { try { s.onLoad(this.state, this); } catch (e) { console.error('[onLoad]', s.name, e); } }
    this.events.emit('game:loaded', {});
  }

  _applyStateToWorld(fresh) {
    const st = this.state;
    const p = st.player;
    this.cutsceneDepth = 0; this.hudVisible = true; this.rig?.stopShot?.();
    // abilities/mods are re-derived from flags by systems in onLoad/onNewGame
    for (const k of Object.keys(this.player.abilities)) this.player.abilities[k] = false;
    // never load into a dead player (a save taken during the death rewind stores the corpse spot)
    if (this.player.state === 'dead') { this.player.state = 'idle'; this.player.lockReason = null; }
    this._hitstop = 0; this._slowT = 0;
    this.player.unlock();
    this.player.teleport(p.pos[0], p.pos[1], p.pos[2], p.yaw ?? 0);
    if (p.safe) this.player.safe.set(p.safe[0], p.safe[1], p.safe[2]);
    this.sky.hours = st.time ?? 8;
    this.sky.day = st.day ?? 1;
    // restore regions from bell flags
    restoreMask.regionValue.fill(0);
    // ember (G) / blight (B) channels are repainted by bells (beacons) and regression in their onLoad
    restoreMask.refresh();
    this.terrain.buildAll(p.pos[0], p.pos[2]);
    this.applySettings();
  }

  /** The slot belongs to this page from now on, with what is stored in it now (it has just been read, or is meant to be replaced). */
  _takeSlot(slot) { claimSlot(slot); this.lastSave = 'ok'; this._toldTaken = false; }
  /** Another tab has written or opened this slot since this page last read or wrote it: nothing of this page may be stored there any more. */
  slotTaken() { try { return takenElsewhere(this.slot); } catch (_) { return false; } }
  /** The player decided for this page's game: it replaces what the other tab stored (which stays as the spare copy). */
  keepThisGame() { this._takeSlot(this.slot); return this.save(); }

  /**
   * Store the game. Returns false when nothing was stored, lastSave says why. Every save there is comes through here, so this is where the rule
   * for several tabs sits: a slot another tab has played on is never written, whoever asks. The player hears of it once and decides in the
   * pause menu (screens.openPause): open the other save, or keep this game. quiet: the caller tells it itself.
   */
  save({ quiet = false } = {}) {
    const st = this.state;
    const p = this.player;
    st.player.pos = [p.pos.x, p.pos.y, p.pos.z];
    st.player.safe = [p.safe.x, p.safe.y, p.safe.z];
    st.player.yaw = p.yaw;
    st.time = this.sky.hours; st.day = this.sky.day;
    st.saved = Date.now();
    for (const s of this.systems) if (s.onSave) { try { s.onSave(st, this); } catch (e) { console.error('[onSave]', s.name, e); } }
    const taken = this.slotTaken(), ok = !taken && writeSlot(this.slot, st);
    this.lastSave = taken ? 'taken' : ok ? 'ok' : 'blocked';
    if (taken) { if (quiet) this._toldTaken = true; else this._tellTaken(); }
    else if (ok) this._warnedStorage = false;
    else if (!this._warnedStorage) { this._warnedStorage = true; this.whenShown(() => this.ui.toast('저장이 막혀 있다. 세이브 코드를 복사해 두어야 한다.', '', 5000)); }
    this.sys?.screens?._pauseNote?.(); // an open pause menu says how this save ended, not the one it was opened with
    this.events.emit('game:saved', { ok });
    return ok;
  }

  /** Say once that this tab no longer saves. Not while nobody sees it: a hidden tab hears it when the player is back (_checkTaken). */
  _tellTaken() {
    if (this._toldTaken || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    if (this.ui?.modalOpen) { this._autosaveT = 58; return; } // the line would lie behind the open window: the autosave, due in two seconds of play, says it when that is closed
    this._toldTaken = true;
    this.whenShown(() => this.ui?.toast?.(`다른 탭에서 이 기록을 이어 했다. 이 탭은 이제 저장하지 않는다. ${this.keyLabel('pause')} 메뉴에서 고를 수 있다.`, '', 9000));
  }
  /** The player comes back to this tab: if another one has played on, say so before time is spent here. */
  _checkTaken() {
    if ((this.mode !== 'play' && this.mode !== 'paused') || !this.slotTaken()) return;
    this.lastSave = 'taken';
    if (!this._toldTaken && this.mode === 'play' && !this.ui.modalOpen && !(this.cutsceneDepth > 0)) this.events.emit('ui:pause', {});
    const note = this.sys.screens?._pauseNote; // set while the pause menu is open: it shows the choice
    if (note) { this._toldTaken = true; note(); } else this._tellTaken();
  }

  /**
   * What no unasked save may freeze: the death rewind (it would store the corpse spot with 1 HP), in the open world a boss fight (a reload would
   * start inside the arena), in story mode a talk or scene of a quest (a reload would go on behind it, and the rest of it would never be heard).
   */
  _saveHolds() {
    let rewinding = false, talk = false;
    try { rewinding = !!this.sys.regression?.isRewinding?.(); } catch (_) { /* ignore */ }
    const open = this.state?.mode === 'open';
    try { talk = !open && !!this.sys.quests?.storyBusy?.(); } catch (_) { /* ignore */ }
    return { rewinding, talk, bossFight: open && !!this.sys.bosses?.active, dead: this.player.state === 'dead' };
  }

  /** The tab goes to the background or closes: save now, under the autosave rules and never mid-cutscene or mid-descent. At most once per 5 s. */
  saveOnHide() {
    if (this.mode !== 'play' && this.mode !== 'paused') return false; // 'paused' = a menu over a running game
    const { rewinding, talk, bossFight, dead } = this._saveHolds();
    if (rewinding || talk || bossFight || dead || this.cutsceneDepth > 0 || this.sys.abyss?.busy) return false;
    const now = performance.now();
    if (now - this._hideSaveAt < 5000) return false;
    this._hideSaveAt = now;
    this.save();
    return true;
  }
  _bindHideSave() {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.saveOnHide(); else this._checkTaken(); });
    window.addEventListener('pagehide', () => this.saveOnHide());
  }

  // ------------------------------------------------------------ input
  _bindGlobalKeys() {
    this.input.ownsPageKeys = () => this.mode !== 'title' && this.mode !== 'loading';
    // the click that captures the mouse must not also swing the weapon (input drops that one press)
    this.input.swallowUnlockedClicks = () => this.mode === 'play' && !this.ui?.modalOpen;
    this.canvas.addEventListener('click', () => {
      this.audio.start();
      if (this.mode === 'play' && !this.ui.modalOpen) this.input.requestLock();
    });
    window.addEventListener('keydown', () => this.audio.start(), { once: true });
    document.addEventListener('pointerlockerror', () => {
      if (this.mode === 'play' && !this.ui.modalOpen && !this._suppressClickPrompt) this.ui.showClickToPlay(true);
    });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement && (this.ui.modalOpen || this.mode !== 'play')) { document.exitPointerLock(); return; }
      if (!document.pointerLockElement && this.mode === 'play' && !this.ui.modalOpen && !this._suppressClickPrompt) {
        this.ui.showClickToPlay(true);
      } else this.ui.showClickToPlay(false);
    });
  }

  // ------------------------------------------------------------ loop
  start() {
    let last = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      let dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (window.devicePixelRatio !== this._dpr) this._resize(); // another screen with the same window size sends no resize event
      if (this.paused || this.glLost || this.covered) return;
      try { this.tick(dt); } catch (e) { console.error('[tick]', e); }
    };
    requestAnimationFrame(loop);
  }

  tick(rawDt) {
    const input = this.input;
    input.beginFrame();
    let simScale = this.timeScale;
    if (this._hitstop > 0) { this._hitstop -= rawDt; simScale = 0; }
    else if (this._slowT > 0) { this._slowT -= rawDt; simScale *= this._slowMul; }
    const dt = rawDt * simScale;
    this.time += dt;
    this.frame++;
    const playing = this.mode === 'play' || this.mode === 'cutscene';

    // global keys
    if (input.pressed('pause')) {
      if (this.sys.quests?.wantsEsc?.()) this.sys.quests.skip();
      else if (!this.ui.closeTopModal() && this.mode === 'play') this.events.emit('ui:pause', {});
    }

    if (playing) {
      this.state.playTime += rawDt;
      this._feedPlayerInput();
      // fixed step physics
      const step = TUNING.sim.dt;
      this._acc += dt;
      let n = 0;
      while (this._acc >= step && n < TUNING.sim.maxSubsteps) {
        // one throwing fixed step must not freeze update/render every frame (same policy as update())
        try { this.player.step(step); } catch (e) { if (!this._playerStepErr) { console.error('[player step]', e); this._playerStepErr = true; } }
        for (const s of this.systems) if (s.fixed) {
          try { s.fixed(step, this); } catch (e) { if (!s._fixedErrLogged) { console.error('[system fixed]', s.name, e); s._fixedErrLogged = true; } }
        }
        this._acc -= step; n++;
      }
      if (n >= TUNING.sim.maxSubsteps) this._acc = 0;
      this._interactables();
      this._autosaveT += rawDt;
      if (this._autosaveT > 60 && this.mode === 'play') {
        const { rewinding, talk, bossFight, dead } = this._saveHolds();
        if (!rewinding && !talk && !bossFight && !dead) { this._autosaveT = 0; this.save(); } // held back: it fires right after
      }
    }

    for (const s of this.systems) if (s.update) {
      try { s.update(dt, this); } catch (e) { if (!s._errLogged) { console.error('[system update]', s.name, e); s._errLogged = true; } }
    }

    // world visuals
    const p = this.player;
    const focus = this.mode === 'title' ? this.camera.position : p.pos;
    if (this.mode === 'title') this.sys.title?.updateCamera?.(dt, this);
    else this.rig.update(dt, p, input.lookDelta());
    const gnd = physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 0.5);
    this.avatar.update(dt, p, Math.max(gnd.y, 0));
    this.avatar.root.visible = this.mode !== 'title';
    this.avatar.scarf.visible = this.avatar.root.visible;
    this.avatar.blob.visible = this.avatar.root.visible && this.avatar.blob.visible;
    // sky gray from restore mask near the focus (title screen shows the restored world)
    if (this.mode === 'title') restoreMask.uniforms.uRestoreGlobal.value = 0;
    const rm = Math.max(restoreMask.sample(focus.x, focus.z), restoreMask.uniforms.uRestoreGlobal.value);
    this.sky.gray += ((1 - rm) - this.sky.gray) * Math.min(1, dt * 1.5);
    physics.calm = this.sky.gray;
    this.sky.update(dt, this.camera, focus, physics.globalWind);
    // above the low haze the island opens up (prologue fall, gliding): stretch linear fog with altitude
    if (this.scene.fog && this.scene.fog.isFog && !physics.interior) {
      const alt = this.camera.position.y - 160;
      if (alt > 0) { const k = Math.min(1, alt / 220); this.scene.fog.far = Math.max(this.scene.fog.far, this.scene.fog.far + (300 + alt * 2.4) * k); this.scene.fog.near = Math.max(this.scene.fog.near, alt * 0.6 * k); }
    }
    restoreMask.update(dt);
    this.water.update(dt, this.camera, this.sky, this.player?.pos);
    this.terrain.update(this.camera.position.x, this.camera.position.z);
    // audio
    const sp = p.state === 'glide' ? p.speed : p.vel.length();
    if (playing) this.audio.setWind(Math.min(1, sp / 50) * (p.state === 'ground' ? 0.4 : 1));
    this.audio.update(dt, { intensity: Math.min(1, sp / 40) });

    if (!this._skipRender) {
      // a slice of the warm-up, drawn over at once by the title's own picture below
      if (this.mode === 'title') this.warm?.titleFrame();
      this.renderer.render(this.scene, this.camera);
    }
    input.endFrame();
  }

  /** Dev/test helper: like simulate() but yields to the event loop each tick so async scripts progress. */
  async simulateAsync(seconds, keys = [], dt = 1 / 60, onStep) {
    if (!this._mc) { this._mc = new MessageChannel(); this._mcq = []; this._mc.port1.onmessage = () => { const r = this._mcq.shift(); if (r) r(); }; }
    const yieldNow = () => new Promise((r) => { this._mcq.push(r); this._mc.port2.postMessage(0); });
    if (this.covered) await this._finishing; // started before the warm-up was through: the game stands still until it is
    this.paused = true;
    for (const k of keys) this.input.down.add(k);
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      this._skipRender = true;
      this.tick(dt);
      this._skipRender = false;
      if (onStep) onStep(i * dt, this);
      await yieldNow();
    }
    for (const k of keys) this.input.down.delete(k);
    this.paused = false;
  }

  /** Dev/test helper: press a key for one frame (async sim). */
  async tap(code, simSeconds = 0.1) {
    this.input.down.add(code); this.input.pressedThisFrame.add(code);
    await this.simulateAsync(1 / 60);
    this.input.down.delete(code);
    await this.simulateAsync(simSeconds);
  }

  /** Dev/test helper: advance the game `seconds` at fixed dt without rendering. keys: array of key codes held. */
  simulate(seconds, keys = [], dt = 1 / 60, onStep) {
    this._skipRender = true;
    for (const k of keys) this.input.down.add(k);
    const n = Math.round(seconds / dt);
    for (let i = 0; i < n; i++) {
      this.tick(dt);
      if (onStep) onStep(i * dt, this);
    }
    for (const k of keys) this.input.down.delete(k);
    this._skipRender = false;
  }

  _feedPlayerInput() {
    const input = this.input, p = this.player, pi = p.input;
    const locked = this.mode !== 'play' || this.ui.modalOpen;
    const mv = locked ? { x: 0, y: 0 } : input.moveVector();
    pi.move.x = mv.x; pi.move.y = mv.y;
    pi.camYaw = this.rig.viewYaw();
    // edge-triggered actions are OR-ed in until the next fixed step consumes them
    const pr = (a) => !locked && input.pressed(a);
    const rawJump = input.isDown('jump');
    if (locked || p.state === 'locked') this._jumpLatch = rawJump;
    else if (!rawJump) this._jumpLatch = false;
    const jump = !locked && rawJump && !this._jumpLatch;
    if (jump && !pi.jumpHeld) pi.jumpPressed = true;
    if (!jump && pi.jumpHeld) pi.jumpReleased = true;
    pi.jumpHeld = jump;
    pi.sprint = !locked && input.isDown('sprint');
    pi.crouch = pi.sprint;
    if (pr('dodge')) pi.dodgePressed = true;
    if (pr('attackL')) pi.attackLPressed = true;
    if (pr('attackH')) pi.attackHPressed = true;
    pi.attackHHeld = !locked && input.isDown('attackH');
    if (pr('guard')) pi.guardPressed = true;
    if (pr('weaponSkill')) pi.skillPressed = true; // latched like the others (a poll inside the fixed step drops presses above 60 Hz)
    pi.guardHeld = !locked && input.isDown('guard');
    if (pr('lock')) pi.lockPressed = true;
    if (!locked && input.wheel) pi.lockSwitch = Math.sign(input.wheel);
    if (pr('flask')) pi.flaskPressed = true;
    if (pr('interact')) pi.interactPressed = true; // follows the interact binding and the pad
    this.rig.aimDir(pi.aimDir);
    pi.aimOrigin.copy(this.camera.position);
  }

  /** Freeze simulation for ms (hit-stop); optionally follow with slow motion (mul for sec). */
  hitstop(ms = 50, slowMul = 1, slowSec = 0) {
    if (this.settings.hitstop === false) return;
    this._hitstop = Math.max(this._hitstop || 0, ms / 1000);
    if (slowSec > 0) { this._slowMul = slowMul; this._slowT = slowSec; }
  }

  /** Switch to an interior space (abyss floors): terrain is ignored by physics; systems hide outdoor meshes. */
  enterInterior(info = {}) { this.physics.interior = true; this.interior = info; this.events.emit('interior', { on: true, info }); }
  exitInterior() { this.physics.interior = false; this.interior = null; this.events.emit('interior', { on: false }); }

  _interactables() {
    const p = this.player;
    let best = null, bestD = Infinity, low = null, lowD = Infinity;
    const reach = this._reach || (this._reach = []); reach.length = 0; // every non-low interactable in reach, with its score
    if (this.mode === 'play' && !this.ui.modalOpen && (p.state === 'ground' || p.speed < 14)) {
      for (const it of this.interactables) {
        if (it.enabled && !it.enabled()) continue;
        const pos = typeof it.pos === 'function' ? it.pos() : it.pos;
        const d = pos.distanceTo(p.pos) - (it.priority || 0);
        if (d >= it.radius) continue;
        // low: last-resort prompts (corpse burning) never outrank a chest, altar, board, rest site or NPC in reach
        if (it.low) { if (d < lowD) { lowD = d; low = it; } } else { reach.push({ it, d }); if (d < bestD) { bestD = d; best = it; } }
      }
    }
    // Several things in arm's reach (a smith, his anvil and the shop counter stand within 2 m of each other): the one
    // already offered stays until another is clearly nearer (0.5 m), so the prompt does not flip with every step.
    const cur = this.currentInteractable;
    if (best && cur && cur !== best && !cur.low) { const c = reach.find((r) => r.it === cur); if (c && c.d < bestD + 0.5) best = cur; }
    if (!best) best = low;
    // E executes first: while an execute runs or a broken enemy is in reach, the interactable (e.g. corpse burn) waits
    let exec = p.state === 'execute';
    const free = this.mode === 'play' && !this.ui.modalOpen && p.state !== 'dead' && p.state !== 'locked' && p.state !== 'glide' && p.state !== 'swim';
    if (!exec && (best || free)) {
      try { exec = !!this.sys.enemies?.findExecutable?.(p.pos, p.yaw, TUNING.combat.executeRange); } catch (_) { exec = false; }
    }
    if (best) {
      const label = exec ? '마무리 일격' : (typeof best.label === 'function' ? best.label() : best.label);
      // ...and the prompt names what else is in reach, nearest first, so the player knows to step toward it
      let more = '';
      if (!exec && reach.length > 1) {
        const names = reach.filter((r) => r.it !== best).sort((a, b) => a.d - b.d).slice(0, 2).map((r) => { try { return typeof r.it.label === 'function' ? r.it.label() : r.it.label; } catch (_) { return ''; } }).filter(Boolean);
        if (names.length) more = `<span class="more">가까이 다가서면: ${names.join(' / ')}</span>`;
      }
      this.ui.prompt(`<span class="key">${this.keyLabel('interact')}</span> ${label}${more}`);
      // a low prompt that takes over right after another interaction (chest opened, altar started) ignores E for a moment
      if (!exec && this.input.pressed('interact') && !(best.low && this.time - (this._lastHiT ?? -9) < 1.2)) {
        if (!best.low) this._lastHiT = this.time;
        this.audio.sfx('ui'); best.onInteract(this);
      }
    } else if (exec && free && p.state !== 'execute') {
      // a broken enemy in the open: nothing else is in reach, but E still finishes it (the walker does the blow)
      this.ui.prompt(`<span class="key">${this.keyLabel('interact')}</span> 마무리 일격`);
    } else this.ui.prompt(null);
    this.currentInteractable = best;
  }

  /** What to press for an action, as the player reads it: 'E', 'Alt', 'Space', '우클릭'… Follows rebinding; '없음' when nothing is bound. */
  keyLabel(action) {
    return codeLabel(this.input?.bindings?.[action]?.[0]) || '없음';
  }

  regionAtPlayer() { return regionAt(this.player.pos.x, this.player.pos.z); }
  groundHeight(x, z) { return height(x, z); }
}

/** Scene children that are hidden while the player is in an interior (their systems react to 'interior'), and those that are drawn only there. */
const OUTDOOR_ONLY = /^(?:sky\.|terrain$|water\.sea$|nature|villages\.|poi-|collect\.|neulbom$|throat$)/;
const INDOOR_ONLY = /^(?:abyss|echoRoom)$/;
const outdoorFog = () => new THREE.Fog(0x9a978d, 18, 175);
const dungeonFog = () => new THREE.FogExp2(0x16151b, 0.045);

/** Run fn while the scene lacks the children whose name matches `skip`. Lights always stay: their number is part of every program key. */
function withOnly(scene, skip, fn) {
  const all = scene.children;
  scene.children = all.filter((o) => o.isLight || !skip.test(o.name));
  try { fn(); } finally { scene.children = all; }
}

const isDrawn = (o) => (o.isMesh || o.isPoints || o.isLine || o.isSprite) && !!o.geometry && !!o.material;
/** Can the driver link shaders beside the page (KHR_parallel_shader_compile)? */
const linksAside = (r) => { try { return !!r?.compile && !!r.extensions?.has?.('KHR_parallel_shader_compile'); } catch (_) { return false; } };
/** Are all programs asked for so far linked? Never waits. Without the extension there is nothing to ask: yes. */
const linked = (r) => (r.info?.programs || []).every((p) => !p || !p.isReady || p.isReady());
/** Queue the programs of these objects alone, as they are lit and fogged in `scene`. */
const compileOnly = (r, scene, cam, objs) => r.compile({ traverseVisible() {}, traverse: (fn) => { for (const o of objs) fn(o); } }, cam, scene);

/** The lights that are on, wherever they hang (their number is part of every program key). */
function litLights(scene) { const out = []; scene.traverseVisible((o) => { if (o.isLight) out.push(o); }); return out; }

/** Sets values and remembers the old ones; an accessor (bells.js hideWhenEmpty) is swapped out and restored, so the owner's value survives. */
function setter() {
  const undo = [];
  const put = (o, k, v) => {
    const d = Object.getOwnPropertyDescriptor(o, k);
    if (d && (d.get || d.set)) {
      if (!d.configurable) return;
      Object.defineProperty(o, k, { value: v, writable: true, configurable: true, enumerable: true });
      undo.push(() => Object.defineProperty(o, k, d));
    } else if (o[k] !== v) { const old = o[k]; o[k] = v; undo.push(() => { o[k] = old; }); }
  };
  return { put, undo, back: () => { while (undo.length) { try { undo.pop()(); } catch (e) { console.error('[prewarm undo]', e); } } } };
}

/**
 * The warm-up in slices. Everything that is hidden at the title (enemies, bosses, dungeon rooms, effects) is drawn once, a few objects per frame,
 * into a 16×9 px corner of the canvas, right before the title draws its own full picture over it in the same frame: nothing of it is ever on
 * screen. Each slice reveals, draws and puts back within one call; between two slices the scene is exactly what its owners left.
 * Two halves as in prewarm(): the outdoor fog, then the dungeon fog. Order: look (list what there is) → queue (ask for the shaders, only where the
 * driver links them beside the page) → draw → shade (the shadow shaders, see _shade) → look again, until nothing new turns up.
 * The size of a slice follows the machine: one more shader each time the title kept its pace, half as many after a frame that took much longer
 * than usual.
 */
export class WarmUp {
  constructor(game) {
    this.g = game;
    this.own = 0;       // ms a title frame takes by itself
    this.slices = 0;    // dev
    this._bad = new Set(); // systems whose prewarm failed: reported once, then left out
    this.restart();
  }

  /** From the beginning: a new graphics context knows none of what was prepared. */
  restart() {
    this.done = false;
    this.lit = this._shadowsOn(); // with shadows on or off every lit material has other shaders
    this.phase = 'look';
    this.queue = []; this.jobs = [];
    this.casters = new Map(); this.shades = []; // shadowKey → an object with it; the keys not prepared yet
    this.seen = new WeakMap(); // object → the material it was listed with (a mode may swap it)
    this.keys = [new Set(), new Set()];
    this.total = 0; this.at = 0; this.rest = 3; this.n = 2; this.worst = 0; this.drew = false; this.sync = null; this.fails = 0; this.waited = 0; this.rounds = 0;
  }

  /** 0..1, for the bar on the cover. */
  get progress() { return this.done ? 1 : this.total ? 1 - (this.jobs.length + this.queue.length * 0.1) / this.total : 0; }

  _shadowsOn() { return !!this.g.renderer?.shadowMap?.enabled; }

  /** Once per title frame, before the title draws itself. */
  titleFrame() {
    if (this.lit !== this._shadowsOn()) this.restart(); // switched in the title's settings, by the row itself or by a quality preset
    if (this.done) return;
    const now = performance.now(), gap = this.at ? now - this.at : 0;
    this.at = now;
    if (this.rest > 0) { // how long does the title take alone? the quickest of the first frames
      this.rest--;
      if (gap > 0) this.own = this.own ? Math.min(this.own, gap) : gap;
      return;
    }
    if (gap < this.own) this.own = (this.own + gap) / 2; // the first frames carry some leftovers of the loading
    const own = Math.max(12, this.own);
    if (this._through(gap, own * 1.4, own * 1.7)) this.step(4 + own * 0.25);
  }

  /** Once per frame behind the cover: nothing else is drawn, so the slices may be larger. */
  coverFrame() {
    const now = performance.now(), gap = this.at ? now - this.at : 0;
    this.at = now; this.rest = 0;
    if (this._through(gap, 1000, 2500, 16)) { this.n = Math.max(this.n, 24); this.step(100); }
  }

  /** Is the last slice through (the graphics side too)? Then settle how large the next one may be. */
  _through(gap, good, bad, more = 0.5) {
    this.worst = Math.max(this.worst, gap);
    if (this.sync) {
      const gl = this.g.renderer.getContext();
      // a driver that never answers must not hold up the title's warm-up, let alone the cover over a started game
      if (!gl.isContextLost() && performance.now() - this.sent < 5000 && gl.getSyncParameter(this.sync, gl.SYNC_STATUS) !== gl.SIGNALED) return false;
      gl.deleteSync(this.sync); this.sync = null;
    }
    if (!this.drew) return true; // nothing was drawn: nothing learnt
    this.drew = false;
    if (this.worst > bad) this.n = Math.max(1, this.n / 2); else if (this.worst < good) this.n = Math.min(48, this.n + more);
    this.worst = 0;
    return true;
  }

  /**
   * One slice of about `n` shaders; `ms` bounds the part that only costs page time. Returns true when everything is done.
   * Never throws, always puts everything back.
   */
  step(ms = 8) {
    const g = this.g, r = g.renderer, scene = g.scene;
    if (this.done) return true;
    if (!r?.render || !scene || !g.camera) { this._end(); return true; }
    if (g.glLost) return false;
    const { put, undo, back } = setter();
    this.slices++;
    try {
      const lights = litLights(scene), fog = scene.fog; // before anything is revealed: a light that is off stays off
      const all = scene.children;
      undo.push(() => { scene.children = all; scene.fog = fog; });
      for (const s of g.systems) if (typeof s.prewarm === 'function' && !this._bad.has(s)) {
        try { const b = s.prewarm(g); if (typeof b === 'function') undo.push(b); } catch (e) { this._bad.add(s); console.error('[prewarm]', s.name, e); }
      }
      if (this.phase === 'look') this._look();
      const t0 = performance.now();
      if (this.phase === 'queue') {
        while (this.queue.length && performance.now() - t0 < ms) {
          const half = this.queue[0].half, objs = [];
          while (objs.length < 8 && this.queue.length && this.queue[0].half === half) { const j = this.queue.shift(); if (inScene(j.o, scene)) objs.push(j.o); }
          scene.children = lights; scene.fog = FOGS[half](fog);
          if (objs.length) compileOnly(r, scene, g.camera, objs);
        }
        if (!this.queue.length) { this.phase = 'draw'; this.waited = performance.now(); }
      } else if (this.phase === 'draw') {
        if (this.waited) { // the driver is still linking: ask again next frame, but not for ever
          if (!linked(r) && performance.now() - this.waited < 10000) return false;
          this.waited = 0;
        }
        this._draw(lights, fog, put, undo);
        if (!this.jobs.length) this.phase = this.shades.length ? 'shade' : 'look';
      } else if (this.phase === 'shade') {
        this._shade(lights, put, undo);
        if (!this.shades.length) this.phase = 'look';
      }
    } catch (e) {
      console.error('[prewarm]', e);
      if (++this.fails >= 5) this._end(); // it only costs a hitch later
    } finally { back(); }
    return this.done;
  }

  /** List what has not been drawn yet. Nothing new: done. */
  _look() {
    const g = this.g, scene = g.scene;
    // the avatar finishes two materials on its first update (weapon light, wing-membrane normals): do that before the shaders are made, not after
    try {
      if (g.mode !== 'title') g.avatar?.update?.(0, g.player, 0);
      const wing = g.avatar?.membrane?.geometry;
      if (wing && !wing.attributes.normal) wing.computeVertexNormals();
    } catch (e) { console.error('[prewarm avatar]', e); }
    const halves = [[], []], listed = new Set(this.keys[1]);
    const walk = (o, out, inn) => {
      if (o.name === 'terrain') return; // its hidden meshes are coarser or finer copies of what is on screen anyway
      if (isDrawn(o) && this.seen.get(o) !== o.material) {
        this.seen.set(o, o.material);
        const k = warmKey(o), s = shadowKey(o);
        if (s && !this.casters.has(s)) { this.casters.set(s, o); this.shades.push(s); }
        // outdoors every object (its buffers go up with it); below ground only what adds a shader there, or is seen nowhere else
        if (out) halves[0].push({ o, half: 0, k });
        if (inn && (!out || !listed.has(k))) { halves[1].push({ o, half: 1, k }); listed.add(k); }
      }
      for (const c of o.children) walk(c, out, inn);
    };
    for (const c of scene.children) walk(c, !INDOOR_ONLY.test(c.name), !OUTDOOR_ONLY.test(c.name));
    this.jobs = halves[0].concat(halves[1]);
    this.total += this.jobs.length;
    if (!this.jobs.length) { this._end(); return; }
    if (linksAside(g.renderer)) { this.queue = this.jobs.slice(); this.phase = 'queue'; } else this.phase = 'draw';
    if (++this.rounds > 4) this._end(); // something keeps making new objects: leave those to the game
  }

  /** Over: hold on to nothing of the scene (this object stays for the whole session, for a lost context at the title). */
  _end() { this.done = true; this.queue = []; this.jobs = []; this.shades = []; this.casters = new Map(); }

  /** Draw the next few objects of one half: about `n` new shaders, or many objects that only bring their buffers. */
  _draw(lights, fog, put, undo) {
    const g = this.g, r = g.renderer, scene = g.scene, half = this.jobs[0].half, objs = [];
    scene.children = lights;
    scene.fog = FOGS[half](fog);
    let w = 0;
    while (this.jobs.length && this.jobs[0].half === half && (w === 0 || w < this.n)) {
      const j = this.jobs.shift(), o = j.o;
      if (!inScene(o, scene)) continue; // taken away since it was listed
      const before = r.info?.programs?.length || 0;
      if (r.compile) compileOnly(r, scene, g.camera, [o]); // the shaders are asked for here, and waited for in render() below
      w += (r.info?.programs?.length || 0) - before + (this.keys[half].has(j.k) ? 0.05 : 0.3) + (o.geometry.attributes?.position?.count || 0) / 200000;
      this.keys[half].add(j.k);
      objs.push(o);
    }
    if (objs.length) this._shoot(objs, lights, put, undo);
  }

  /**
   * three draws every shadow with one shared material and only looks for its shader when the kind of mesh changes from one object to the next
   * (single, instanced, instanced with colours): which shaders that makes hangs on the order things are drawn in, and the order in a slice is
   * not the order in play. So every sort of caster is drawn once more, each right after one of another kind.
   */
  _shade(lights, put, undo) {
    const objs = [], all = [...this.casters];
    for (let i = 0; this.shades.length && i < this.n; i++) {
      const s = this.shades.shift(), other = all.find(([k, o]) => k[0] !== s[0] && inScene(o, this.g.scene))?.[1], o = this.casters.get(s);
      if (other && inScene(o, this.g.scene)) objs.push(other, o); // all of one kind: it never changes
    }
    if (objs.length) this._shoot(objs, lights, put, undo);
  }

  /** The slice itself: these objects alone, in this order, in the corner of the canvas. */
  _shoot(objs, lights, put, undo) {
    const g = this.g, r = g.renderer, scene = g.scene;
    let casts = false;
    for (const o of objs) {
      put(o, 'visible', true); put(o, 'frustumCulled', false);
      if (o.isInstancedMesh && o.count === 0 && o.instanceMatrix?.count > 0) put(o, 'count', 1);
      put(o, 'children', []);
      casts = casts || o.castShadow;
    }
    scene.children = lights.concat(objs);
    put(scene, 'matrixWorldAutoUpdate', false); // where things stand does not matter here, and their owners' matrices stay untouched
    if (r.getViewport && r.setViewport) { const vp = r.getViewport(new THREE.Vector4()); undo.push(() => r.setViewport(vp)); r.setViewport(0, 0, 16, 9); }
    if (r.shadowMap && !casts) put(r.shadowMap, 'autoUpdate', false); // the shadow pass does not read the fog: only for what casts one
    this.drew = true; this.worst = 0;
    r.render(scene, g.camera);
    const gl = r.getContext?.();
    if (gl?.fenceSync) { this.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); this.sent = performance.now(); }
  }
}
const FOGS = [(fog) => (fog?.isFog ? fog : outdoorFog()), (fog) => (fog?.isFogExp2 ? fog : dungeonFog())];
const inScene = (o, scene) => { while (o.parent) o = o.parent; return o === scene; };
/** Objects with the same key are drawn by the same programs. */
const warmKey = (o) => [].concat(o.material).map((m) => m.id).join() + (o.isInstancedMesh ? 'i' : '') + (o.instanceColor ? 'c' : '') + Object.keys(o.geometry.attributes || {});

/** Casters with the same key ask for the same shader of three's shared shadow material; the first letter is the kind of mesh. A cut-out texture gets a material of its own: ''. */
const shadowKey = (o) => {
  const [m = {}] = [].concat(o.material);
  if (!o.castShadow || !o.isMesh || (m.alphaTest > 0 && (m.map || m.alphaMap))) return '';
  return `${o.isInstancedMesh ? (o.instanceColor ? 'c' : 'i') : '-'}${m.map ? 'm' : '-'}${m.shadowSide ?? m.side}`;
};

/** Cover the page with the empty loading screen; after a second it says what it waits for. off() fades it out as after loading. */
function coverScreen() {
  const $ = (id) => document.getElementById(id), el = $('loading'), t0 = performance.now();
  const parts = el ? [...el.children] : [], was = $('load-text')?.textContent;
  if (el) { el.style.transition = 'none'; for (const c of parts) c.style.visibility = 'hidden'; el.classList.remove('done'); }
  return {
    show(k) {
      if (!el || performance.now() - t0 < 1000) return;
      if ($('load-text')) $('load-text').textContent = '화면을 준비하는 중… 곧 시작한다.';
      if ($('load-fill')) $('load-fill').style.width = `${Math.round(k * 100)}%`;
      for (const c of parts) c.style.visibility = '';
    },
    off() { if (!el) return; el.style.transition = ''; void el.offsetWidth; el.classList.add('done'); if (was != null && $('load-text')) setTimeout(() => { $('load-text').textContent = was; }, 900); },
  };
}

/**
 * Make every object under `root` draw on the next render; returns the function that puts everything back.
 * Lights are the exception: a hidden one stays off, because the number of lights is part of every program key.
 * `visible` may be an accessor (bells.js hideWhenEmpty): its descriptor is swapped out and restored, so the owner's value survives.
 */
export function revealAll(root) {
  const { put, back } = setter();
  const walk = (o, shown) => {
    const on = shown && o.visible !== false;
    if (o.isLight) { if (!on) put(o, 'visible', false); } else {
      if (o.name === 'terrain') return; // its hidden meshes are coarser or finer copies of what is on screen anyway
      put(o, 'visible', true);
      put(o, 'frustumCulled', false);
      if (o.isInstancedMesh && o.count === 0 && o.instanceMatrix?.count > 0) put(o, 'count', 1);
    }
    for (const c of o.children) walk(c, on);
  };
  walk(root, true);
  return back;
}

function nextFrame() { return new Promise((r) => requestAnimationFrame(() => r())); }
