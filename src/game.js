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
import { newState, writeSlot, readSlot, migrate } from './core/save.js';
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
    this.glLost = false; // the browser took the WebGL context away: the loop rests until it is given back
    this.cutsceneDepth = 0;
  }

  // ------------------------------------------------------------ setup
  async load(progress = () => {}) {
    const r = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio, 2) * (this.settings.resScale ?? 1));
    r.setSize(window.innerWidth, window.innerHeight, false);
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = this.settings.shadows !== false;
    r.shadowMap.type = THREE.PCFShadowMap; // PCFSoftShadowMap is deprecated since three r186 (PCF is already soft)
    this.renderer = r;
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
    this.prewarm();
    progress(1, storySave ? '접수 준비 완료.' : '준비 완료.');
    this._bindGlobalKeys();
    this._bindHideSave();
    this.mode = 'title';
    this.events.emit('game:ready', {});
  }

  /**
   * Draw everything once behind the loading screen, so that no shader is linked and no buffer uploaded on the frame an enemy,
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
      this.prewarmMs = Math.round(performance.now() - t0); // dev: how long the loading screen waited for it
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
      if (this.mode !== 'loading') this.prewarm();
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

  _resize() {
    const w = window.innerWidth, h = window.innerHeight;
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
    // Both fogs again: a mode may swap materials after the loading screen (the open world's hearths), and those were not there to be prewarmed.
    try { this._queuePrograms(); } catch (_) { /* no GL context (tests) */ }
    this.requestLock();
  }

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

  save() {
    const st = this.state;
    const p = this.player;
    st.player.pos = [p.pos.x, p.pos.y, p.pos.z];
    st.player.safe = [p.safe.x, p.safe.y, p.safe.z];
    st.player.yaw = p.yaw;
    st.time = this.sky.hours; st.day = this.sky.day;
    st.saved = Date.now();
    for (const s of this.systems) if (s.onSave) { try { s.onSave(st, this); } catch (e) { console.error('[onSave]', s.name, e); } }
    const ok = writeSlot(this.slot, st);
    if (!ok && !this._warnedStorage) { this._warnedStorage = true; this.ui.toast('저장이 막혀 있다. 세이브 코드를 복사해 두어야 한다.', '', 5000); }
    this.events.emit('game:saved', { ok });
    return ok;
  }

  /** What no unasked save may freeze: the death rewind (it would store the corpse spot with 1 HP) and, in the open world, a boss fight (a reload would start inside the arena). */
  _saveHolds() {
    let rewinding = false;
    try { rewinding = !!this.sys.regression?.isRewinding?.(); } catch (_) { /* ignore */ }
    return { rewinding, bossFight: this.state?.mode === 'open' && !!this.sys.bosses?.active, dead: this.player.state === 'dead' };
  }

  /** The tab goes to the background or closes: save now, under the autosave rules and never mid-cutscene or mid-descent. At most once per 5 s. */
  saveOnHide() {
    if (this.mode !== 'play' && this.mode !== 'paused') return false; // 'paused' = a menu over a running game
    const { rewinding, bossFight, dead } = this._saveHolds();
    if (rewinding || bossFight || dead || this.cutsceneDepth > 0 || this.sys.abyss?.busy) return false;
    const now = performance.now();
    if (now - this._hideSaveAt < 5000) return false;
    this._hideSaveAt = now;
    this.save();
    return true;
  }
  _bindHideSave() {
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') this.saveOnHide(); });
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
      if (this.paused || this.glLost) return;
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
        const { rewinding, bossFight, dead } = this._saveHolds();
        if (!rewinding && !bossFight && !dead) { this._autosaveT = 0; this.save(); } // held back: it fires right after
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
    this.water.update(dt, this.camera, this.sky);
    this.terrain.update(this.camera.position.x, this.camera.position.z);
    // audio
    const sp = p.state === 'glide' ? p.speed : p.vel.length();
    if (playing) this.audio.setWind(Math.min(1, sp / 50) * (p.state === 'ground' ? 0.4 : 1));
    this.audio.update(dt, { intensity: Math.min(1, sp / 40) });

    if (!this._skipRender) this.renderer.render(this.scene, this.camera);
    input.endFrame();
  }

  /** Dev/test helper: like simulate() but yields to the event loop each tick so async scripts progress. */
  async simulateAsync(seconds, keys = [], dt = 1 / 60, onStep) {
    if (!this._mc) { this._mc = new MessageChannel(); this._mcq = []; this._mc.port1.onmessage = () => { const r = this._mcq.shift(); if (r) r(); }; }
    const yieldNow = () => new Promise((r) => { this._mcq.push(r); this._mc.port2.postMessage(0); });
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

/**
 * Make every object under `root` draw on the next render; returns the function that puts everything back.
 * Lights are the exception: a hidden one stays off, because the number of lights is part of every program key.
 * `visible` may be an accessor (bells.js hideWhenEmpty): its descriptor is swapped out and restored, so the owner's value survives.
 */
export function revealAll(root) {
  const undo = [];
  const put = (o, k, v) => {
    const d = Object.getOwnPropertyDescriptor(o, k);
    if (d && (d.get || d.set)) {
      if (!d.configurable) return;
      Object.defineProperty(o, k, { value: v, writable: true, configurable: true, enumerable: true });
      undo.push(() => Object.defineProperty(o, k, d));
    } else if (o[k] !== v) { const old = o[k]; o[k] = v; undo.push(() => { o[k] = old; }); }
  };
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
  return () => { while (undo.length) undo.pop()(); };
}

function nextFrame() { return new Promise((r) => requestAnimationFrame(() => r())); }
