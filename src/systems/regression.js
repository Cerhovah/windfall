// 되감김 (regression) — GDD 6, 16.1, 16.2, 16.3, 16.5, 22.
// player:death → 0.5 s freeze, desaturation, chime, maleum 'death' → essence into a 낙과 자국 at the death spot
// → 2.5 s reverse (camera retraces the last 2.5 s of player positions sampled at 10 Hz, sky turns back one hour,
// noise overlay) → wake at the last rest site → harvest clock +1 (blight spreads on the B channel, enemy HP
// scaling, blood moon frequency), echo transfer to one NPC, bills at clock 3/6/9, immediate save.
// Sugar 100 → harvest ending (no rewind). The ledger is mirrored to its own storage key so that loading an
// older slot copy cannot undo deaths (GDD 22 save-scum guard).
//
// Echo ids come from data/npcs.js ECHO_POOL (state.ledger.echo[id] 0..3, npcs reads it); the death spot is kept
// in state.ledger.lastDeath {x, z, region} for the echo {place} text. The 회귀세 bill is shown through
// dialog.letter({kind:'bill', ...BILL}) (data/letters.js) when dialog exists, with a self-drawn fallback.
// Settings: lenientBilling (no timer), slowRipen (clock +0.5 per death), streamer + streamerDelay (extra seconds).
// The harvest ending itself is quests' (sugar:harvest / sugar); regression only stops the rewind and offers
// harvestRestore() (마지막 화덕 backup or last rest site, sugar 85) to the ending scene.
//
// API (game.sys.regression): clock, deaths, addClock(delta, reason), enemyHpMul(), bloodMoonEvery(),
//   mark (state.mark), reclaimMark(), echoLevel(id), isRewinding(), payBill(...), harvestRestore()
// Events: rewind:start{pos,src,deaths}, rewind:done{site}, clock{n,delta,reason}, echo{id,level},
//   mark:place{x,y,z,essence}, mark:reclaim{essence}, bill{clock}, bill:paid{clock,pay,auto}, ending:harvest{reason}
//
// 자유 탐험(state.mode 'open', docs/OPEN_WORLD.md): 죽음은 평범하다. 짧게 어두워졌다가 마지막으로 쉰 쉼터에서 일어난다.
// 가진 경험치는 죽은 자리에 남고(같은 state.mark 칸), 가서 되찾는다. 되찾기 전에 또 죽으면 앞의 것은 사라진다.
// 되감김 연출·작황 시계·잔향 전이·고지서·수확 엔딩은 없다. 이벤트는 'death:respawn' {site, deaths, xp}, 'mark:place', 'mark:reclaim'.
import * as THREE from 'three';
import { regionAt, height } from '../world/heightfield.js';
import { h } from '../ui/ui.js';
import { ECHO_POOL as NPC_ECHO_POOL } from '../data/npcs.js';
import { BILL } from '../data/letters.js';
import { isOpen } from './progress.js';
import {
  GlowField, Motes, Timeline, injectStyle, HAS_DOM,
  maleumSay, maleumStack, byStage, hasolWhisper, sfx, addSugar, getSugar, trustOf,
} from './bells.js';

const TRAIL_N = 25;          // 2.5 s at 10 Hz
const FREEZE = 0.5;
const REWIND = 2.5;
const CLOCK_MAX = 10;
const BILL_AT = [3, 6, 9];
const BILL_SECONDS = 30;
const OPEN_FALL = 1.4;       // 자유 탐험: 쓰러진 뒤 화면이 어두워지기까지
const BLIGHT_STEP = 30;      // m per clock step from region borders
/** Echo pool (GDD 16.1-6): ids from data/npcs.js (story owner), levels 0..3. */
const ECHO_IDS = Array.isArray(NPC_ECHO_POOL) && NPC_ECHO_POOL.length
  ? NPC_ECHO_POOL.map((e) => (typeof e === 'string' ? e : e?.id)).filter(Boolean)
  : ['yunchae', 'jihan', 'jaehee', 'soemal', 'iryeong', 'seolah', 'byeongtae', 'boreum'];
export const ECHO_POOL = ECHO_IDS.map((id) => ({ id, cap: 3 }));
const VILLAGES = [{ id: 'yeommak', name: '염막' }, { id: 'soeul', name: '쇠울음' }, { id: 'iki', name: '이끼사원' }];
const LEDGER_KEY = (slot) => `windfall.ledger.v1.slot${slot}`;
const _v = new THREE.Vector3();
const _lk = new THREE.Vector3();

export const regressionSystem = {
  name: 'regression',

  init(game) {
    this.game = game;
    this.timeline = new Timeline();
    this.trail = Array.from({ length: TRAIL_N }, () => new THREE.Vector3());
    this.trailN = 0; this.trailHead = 0; this._trailT = 0;
    this.seq = null;
    this.bill = null;
    this._harvesting = false;
    this._lastNow = 0;
    this.camOff = new THREE.Vector3(0, 2.5, -4);

    // 낙과 자국 (one at a time): black pool + faint violet rim + rising dark motes
    const g = new THREE.CircleGeometry(1.7, 18).rotateX(-Math.PI / 2);
    this.markMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#050405' }));
    this.markMesh.visible = false;
    this.markMesh.renderOrder = 2;
    game.scene.add(this.markMesh);
    const rim = [];
    for (let i = 0; i < 10; i++) rim.push({ x: 0, y: 0, z: 0, color: '#6f5aa8', size: 0.55, flicker: 0.5 });
    rim.push({ x: 0, y: 0, z: 0, color: '#4b3f78', size: 3.6, flicker: 0.2 });
    this.markGlow = new GlowField(game.scene, rim, { fade: [30, 90], dayMul: 0.7 });
    for (let i = 0; i < rim.length; i++) this.markGlow.setOn(i, 0);
    this.markMotes = new Motes(game.scene, [{ x: 0, y: -9999, z: 0, radius: 1.2, height: 3.5, color: '#2a2340', count: 24, on: false, speed: 0.1 }]);
    this.markMotes.mat.uniforms.uSize.value = 0.25;
    this.markIt = game.addInteractable({
      pos: new THREE.Vector3(0, -9999, 0), radius: 2.4, priority: 0.4,
      label: () => (isOpen(game) ? `떨어뜨린 경험치 — 되찾기 (${Math.round(game.state.mark?.essence || 0)})` : `낙과 자국 — 진액 회수 (${Math.round(game.state.mark?.essence || 0)})`),
      enabled: () => !!game.state.mark && this._markHere() && !this.seq && game.player.state !== 'dead',
      onInteract: () => this.reclaimMark(),
    });

    this._borders = this._findBorders();
    this._css();
    this._buildOverlays();

    game.events.on('player:death', (e) => this._onDeath(e));
    game.events.on('sugar', (e) => { if (!isOpen(game) && (e?.v ?? getSugar(game)) >= 100) this._harvest('sugar'); });
    game.events.on('interior', () => this._syncMark());
  },

  // ------------------------------------------------------------------ API
  get clock() { return this.game?.state?.ledger?.clock ?? 0; },
  get deaths() { return this.game?.state?.ledger?.deaths ?? 0; },
  isRewinding() { return !!this.seq; },
  enemyHpMul() { return 1 + Math.min(0.2, Math.floor(this.clock) * 0.02); },
  bloodMoonEvery() { return this.clock >= 6 ? 2 : 3; },
  echoLevel(id) { return this.game.state.ledger?.echo?.[id] || 0; },

  addClock(delta, reason = '') {
    const g = this.game, L = this._ledger();
    if (isOpen(g)) { L.clock = 0; return 0; } // 자유 탐험: 작황 시계는 0에 묶여 있다
    const old = L.clock || 0;
    const nv = Math.max(0, Math.min(CLOCK_MAX, Math.round((old + delta) * 2) / 2));
    L.clock = nv;
    if (nv !== old) {
      g.events.emit('clock', { n: nv, delta: nv - old, reason });
      this._blight(old, nv);
      for (const thr of BILL_AT) {
        if (Math.floor(old) < thr && Math.floor(nv) >= thr && !L.bills.some((b) => b.clock === thr) && !L.due.includes(thr)) L.due.push(thr);
      }
      this._clockFx();
    }
    return nv;
  },

  reclaimMark() {
    const g = this.game, M = g.state.mark;
    if (!M) return false;
    g.state.mark = null;
    const ess = Math.max(0, Math.round(M.essence || 0));
    if (ess > 0) {
      if (g.sys.stats?.addEssence) g.sys.stats.addEssence(ess, 'mark');
      else { g.state.essence = (g.state.essence || 0) + ess; g.events.emit('essence', { v: g.state.essence, delta: ess }); }
    }
    const L = this._ledger();
    L.marks = (L.marks || 0) + 1;
    this.addClock(-0.5, 'mark');
    g.events.emit('mark:reclaim', { essence: ess });
    sfx(g, 'pickup', { volume: 0.8 });
    if (isOpen(g)) {
      g.sys.hud?.loot?.({ tier: 'rare', tag: '되찾음', text: `경험치 ${ess.toLocaleString()}` });
      this._syncMark();
      g.save?.();
      return true;
    }
    maleumStack(g, [byStage(g, ['[안내] 보관 진액을 반환하였습니다.', '[통지] 보관분 반환.', '[수확] 도로 주워 담는군.'])]);
    this._syncMark();
    return true;
  },

  // ------------------------------------------------------------------ death → rewind
  _onDeath(e) {
    const g = this.game, p = g.player;
    if (this.seq) return;
    const pos = e?.pos ? e.pos.clone() : p.pos.clone();
    const L = this._ledger();
    L.deaths = (L.deaths || 0) + 1;
    // death spot for the echo {place} text (npcs reads ledger.lastDeath.region as a PLACE_NAMES index; 5 = 깊은목)
    let region = null;
    try { region = g.interior ? 5 : regionAt(pos.x, pos.z); } catch (_) { region = null; }
    L.lastDeath = { x: Math.round(pos.x), z: Math.round(pos.z), region, day: g.sky?.day ?? 1 };
    if (isOpen(g)) {
      // 평범한 죽음: 경험치를 그 자리에 남기고, 짧게 어두워졌다가 마지막 쉼터에서 일어난다
      const lost = !!g.state.mark && (g.state.mark.essence || 0) > 0;
      this.seq = { t: 0, phase: 'fall', pos, src: e?.src || null, woke: false, open: true, lostOld: lost };
      this._placeMark(pos, e?.src);
      g.events.emit('death:start', { pos: pos.clone(), src: e?.src || null, deaths: L.deaths });
      return;
    }
    // sugar 100 → harvest ending instead of a rewind, but only when the harvest actually starts; after another
    // ending (state.ending stays set in post-ending free play) or with the harvest blocked, rewind as usual
    if (getSugar(g) >= 100 && this._harvest('death')) return;
    this.seq = { t: 0, phase: 'freeze', pos, src: e?.src || null, woke: false };
    g.hitstop?.(FREEZE * 1000);
    this._desat(1);
    // systemUI.say plays the Maleum chime itself; only chime here when there is no systemUI
    if (!g.sys.systemUI && !g.maleum?.say) sfx(g, 'maleumChime', { stage: g.state.sys?.stage ?? 1, volume: 1 });
    maleumSay(g, 'death', {}, '[안내] 생명 활동 중단을 확인하였습니다. 되감김을 적용합니다.');
    // camera offset at the moment of death (kept short so the retrace stays close)
    if (g.camera) { this.camOff.copy(g.camera.position).sub(pos); if (this.camOff.length() > 6) this.camOff.setLength(6); if (this.camOff.y < 1.5) this.camOff.y = 1.5; }
    this._placeMark(pos, e?.src);
    g.events.emit('rewind:start', { pos: pos.clone(), src: e?.src || null, deaths: L.deaths });
  },

  _placeMark(pos, src) {
    const g = this.game, p = g.player;
    let x = pos.x, y = pos.y, z = pos.z;
    const space = g.interior?.abyss ? 'abyss' : g.interior?.echo ? 'echo' : 'world';
    // lost to water, the void or a fatal drop: keep the mark at the last safe footing
    if ((space === 'world' && y < -0.3) || !Number.isFinite(y)) { x = p.safe.x; y = p.safe.y; z = p.safe.z; }
    const ess = Math.max(0, Math.round(g.sys.stats?.essence ?? g.state.essence ?? 0));
    if (ess > 0) {
      if (g.sys.stats?.spendEssence) g.sys.stats.spendEssence(ess);
      else { g.state.essence = 0; g.events.emit('essence', { v: 0, delta: -ess }); }
    }
    if (isOpen(g) && ess <= 0) { g.state.mark = null; this._syncMark(); return; } // 남길 경험치가 없다(앞서 남긴 것도 사라진다)
    const gy = g.physics?.groundAt ? g.physics.groundAt(x, z, y + 0.5).y : y;
    g.state.mark = { x, y: Number.isFinite(gy) && gy > -90000 ? gy : y, z, essence: ess, space, floor: g.interior?.floor ?? null, day: g.sky?.day ?? 1 };
    g.events.emit('mark:place', { ...g.state.mark });
    this._syncMark();
  },

  _markHere() {
    const g = this.game, M = g.state.mark;
    if (!M) return false;
    const space = g.interior?.abyss ? 'abyss' : g.interior?.echo ? 'echo' : 'world';
    return M.space === space;
  },

  _syncMark() {
    const g = this.game, M = g.state?.mark;
    const show = !!M && this._markHere();
    this.markMesh.visible = show;
    this.markMotes.setOn(0, show);
    for (let i = 0; i < 11; i++) this.markGlow.setOn(i, show ? (i === 10 ? 0.7 : 1) : 0);
    if (!M) { this.markIt.pos.set(0, -9999, 0); return; }
    this.markMesh.position.set(M.x, M.y + 0.04, M.z);
    this.markIt.pos.set(M.x, M.y + 0.6, M.z);
    for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; this.markGlow.setPos(i, M.x + Math.sin(a) * 1.65, M.y + 0.08, M.z + Math.cos(a) * 1.65); }
    this.markGlow.setPos(10, M.x, M.y + 0.3, M.z);
    this.markMotes.setColumn(0, M.x, M.y + 0.05, M.z, 3.5, show);
  },

  _startRewind() {
    const g = this.game, p = g.player, S = this.seq;
    S.phase = 'rewind'; S.t = 0;
    if (g.sky) {
      // a pause menu open over the freeze phase has set sky.paused itself: keep the value from before that pause
      const SC = g.sys.screens;
      S.skyPaused = (SC?._pauseDepth > 0) ? !!SC._prevSkyPaused : !!g.sky.paused;
      g.sky.paused = true; S.hours0 = g.sky.hours;
    }
    sfx(g, 'rewind', { volume: 1 });
    this._noise(true);
    // reversed trail (newest → oldest)
    const n = this.trailN;
    const pts = [];
    for (let i = 0; i < n; i++) pts.push(this.trail[(this.trailHead - 1 - i + TRAIL_N * 2) % TRAIL_N].clone());
    if (!pts.length) pts.push(S.pos.clone());
    S.pts = pts;
    g.rig?.playShot?.({
      duration: REWIND, hold: true,
      fn: (k) => {
        const f = Math.min(1, k) * (pts.length - 1);
        const i = Math.floor(f), t = f - i;
        const a = pts[i], b = pts[Math.min(pts.length - 1, i + 1)];
        _lk.lerpVectors(a, b, t);
        if (p.state === 'dead') p.pos.copy(_lk);
        _v.copy(_lk).add(this.camOff);
        _lk.y += 1.2;
        return { pos: _v, look: _lk };
      },
    });
  },

  _wake() {
    const g = this.game, p = g.player, S = this.seq;
    S.woke = true;
    const rs = g.sys.restSites;
    const site = rs?.lastSite?.();
    if (rs?.enterSpace && site) {
      rs.enterSpace(site);
      const sp = rs.spawnFor(site);
      p.revive(sp.x, sp.y, sp.z, sp.yaw);
    } else {
      if (g.interior) g.exitInterior?.();
      p.revive(p.safe.x, p.safe.y + 0.1, p.safe.z, p.yaw);
    }
    g.rig?.stopShot?.();
    g.rig?.snap?.(p);
    this.trailN = 0;
    if (g.sky) { g.sky.paused = !!S.skyPaused; }
    this._noise(false);
    this._desat(0);
    try { g.sys.enemies?.respawnAll?.(); } catch (e) { console.error('[regression respawn]', e); }
    // harvest clock and its cost
    const L = this._ledger();
    if ((L.clock || 0) >= CLOCK_MAX) { if (!g.state.ending) addSugar(g, 3, 'clockMax'); }
    else this.addClock(this._slow() ? 0.5 : 1, 'death');
    this._echoTransfer();
    g.events.emit('rewind:done', { site: site?.id || null, deaths: L.deaths, clock: L.clock });
    sfx(g, 'breath', { volume: 0.9 });
    maleumSay(g, 'rewind', {}, '[안내] 되감김이 완료되었습니다.');
    maleumSay(g, 'clock', { n: Math.floor(L.clock) }, `[안내] 작황 시계가 진행되었습니다. (${Math.floor(L.clock)}/10)`);
    g.save?.();
  },

  /** 자유 탐험의 부활: 마지막 쉼터, 체력·병 가득, 적 다시 배치. 시계·잔향·고지서 없음. */
  _wakeOpen() {
    const g = this.game, p = g.player, S = this.seq;
    S.woke = true;
    const rs = g.sys.restSites;
    const site = rs?.lastSite?.();
    if (rs?.enterSpace && site) {
      rs.enterSpace(site);
      const sp = rs.spawnFor(site);
      p.revive(sp.x, sp.y, sp.z, sp.yaw);
    } else {
      if (g.interior) g.exitInterior?.();
      p.revive(p.safe.x, p.safe.y + 0.1, p.safe.z, p.yaw);
    }
    g.rig?.stopShot?.();
    g.rig?.snap?.(p);
    this.trailN = 0;
    this._noise(false);
    this._desat(0);
    try { g.sys.enemies?.respawnAll?.(); } catch (e) { console.error('[regression respawn]', e); }
    try { g.sys.items?.refill?.('lamp'); } catch (_) { /* items optional */ }
    const L = this._ledger();
    const xp = Math.round(g.state.mark?.essence || 0);
    g.events.emit('death:respawn', { site: site?.id || null, deaths: L.deaths, xp });
    sfx(g, 'breath', { volume: 0.9 });
    const name = site?.name ? `${site.name}에서 다시 일어났다.` : '쉼터에서 다시 일어났다.';
    g.ui?.toast?.(xp > 0 ? `${name} 쓰러진 자리에 남은 경험치: ${xp.toLocaleString()}` : name, '', 5200);
    if (S.lostOld) g.ui?.toast?.('앞서 남겨 둔 경험치는 사라졌다.', '', 4200);
    g.save?.();
  },

  _endSeq() {
    this.seq = null;
    this._nextBill();
  },

  _tick(rdt) {
    const g = this.game, S = this.seq;
    if (!S) return;
    S.t += rdt;
    if (S.open) {
      if (S.phase === 'fall' && S.t >= OPEN_FALL) { S.phase = 'black'; S.t = 0; g.ui?.fade?.(true, true); }
      else if (S.phase === 'black' && S.t >= 0.7) { this._wakeOpen(); S.phase = 'wake'; S.t = 0; g.ui?.fade?.(false, true); }
      else if (S.phase === 'wake' && S.t >= 0.6) this.seq = null;
      return;
    }
    if (S.phase === 'freeze' && S.t >= FREEZE) this._startRewind();
    else if (S.phase === 'rewind') {
      if (g.sky && S.hours0 != null) g.sky.hours = ((S.hours0 - Math.min(1, S.t / REWIND) + 24) % 24);
      if (this.noiseEl) this.noiseEl.style.backgroundPosition = `${(Math.random() * 128) | 0}px ${(Math.random() * 128) | 0}px`;
      if (S.t >= REWIND) { S.phase = 'black'; S.t = 0; g.ui?.fade?.(true, true); }
    } else if (S.phase === 'black' && S.t >= 0.7) {
      this._wake();
      S.phase = 'wake'; S.t = 0;
      g.ui?.fade?.(false, true);
    } else if (S.phase === 'wake' && S.t >= 0.8) this._endSeq();
  },

  // ------------------------------------------------------------------ echo, clock effects, harvest
  _echoTransfer() {
    const g = this.game, L = this._ledger();
    const gone = (id) => g.flag('npc.' + id + '.gone') || g.flag('npc.gone.' + id) || g.flag(id + '.gone');
    const pool = ECHO_POOL.filter((e) => !gone(e.id) && (L.echo[e.id] || 0) < e.cap);
    if (!pool.length) return null;
    // weight toward the less burdened, deterministic per death
    let s = (L.deaths * 2654435761) >>> 0;
    const rnd = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    let tot = 0;
    const w = pool.map((e) => { const v = 3 - (L.echo[e.id] || 0) + (e.id === 'yunchae' ? 1.5 : 0); tot += v; return v; });
    let r = rnd() * tot, pick = pool[0];
    for (let i = 0; i < pool.length; i++) { r -= w[i]; if (r <= 0) { pick = pool[i]; break; } }
    L.echo[pick.id] = (L.echo[pick.id] || 0) + 1;
    g.events.emit('echo', { id: pick.id, level: L.echo[pick.id] });
    return pick.id;
  },

  _slow() { const s = this.game.settings || {}; return !!(s.slowRipen || s.slowHarvest || s.difficulty === 'slow'); },
  _lenient() { const s = this.game.settings || {}; return !!(s.lenientBilling || s.lenientBill || s.lenientTax || s.lenient); },
  /** Bill timer seconds: 30, plus the streamer choice delay (10/20/30 s) in streamer mode. */
  _billSeconds() {
    const s = this.game.settings || {};
    const extra = s.streamer ? Math.max(0, +s.streamerDelay || 0) : 0;
    return BILL_SECONDS + extra;
  },

  _clockFx() {
    const g = this.game, c = this.clock;
    g.clockHpMul = this.enemyHpMul();
    if (this.pulseEl) this.pulseEl.classList.toggle('on', c >= CLOCK_MAX);
  },

  /** Border points between regions (land only), thinned to ~110 m spacing. */
  _findBorders() {
    const pts = [];
    const S = 24;
    for (let x = -1000; x <= 1000; x += S) for (let z = -1000; z <= 1000; z += S) {
      const r = regionAt(x, z);
      if (regionAt(x + S, z) === r && regionAt(x, z + S) === r) continue;
      if (height(x, z) < 1) continue;
      if (pts.some((p) => (p.x - x) * (p.x - x) + (p.z - z) * (p.z - z) < 110 * 110)) continue;
      pts.push({ x, z });
    }
    return pts;
  },

  _blight(old, nv) {
    const R = this.game.restore;
    if (!R?.paint) return;
    const ro = Math.floor(old) * BLIGHT_STEP, rn = Math.floor(nv) * BLIGHT_STEP;
    if (ro === rn) return;
    try {
      for (const p of this._borders) {
        if (rn < ro) R.paint(p.x, p.z, ro, 'B', 0);
        if (rn > 0) R.paint(p.x, p.z, rn, 'B', 1);
      }
    } catch (e) { console.error('[blight]', e); }
  },

  /** Start the harvest ending. Returns true only when a harvest actually starts (or is already running). */
  _harvest(reason) {
    const g = this.game;
    const Q = g.sys.quests;
    const running = () => !!(Q && Q._ending) || g.state.ending === 'harvest';
    if (this._harvesting) return running() || g.flag('ending.harvest.pending');
    if (g.state.ending || g.flag('ending.harvest')) return false;
    this._harvesting = true;
    g.setFlag('ending.harvest.pending', true);
    const ev = { reason, handled: false };
    try { g.events.emit('ending:harvest', ev); } catch (e) { console.error('[harvest]', e); }
    const hasQuests = !!(Q && typeof Q._runEnding === 'function');
    if (ev.handled || hasQuests) {
      // quests owns the harvest ending (it listens to sugar:harvest / sugar). Dying at sugar 100 sends no new
      // sugar event, so nudge it through the same channel.
      if (!running() && hasQuests && reason === 'death' && !g.flag('ending.harvest')) { try { g.events.emit('sugar:harvest', { reason: 'death' }); } catch (_) { /* ignore */ } }
      if (!running()) {
        // the owner declined (or nobody took it): release the latch so the caller can rewind normally
        this._harvesting = false;
        g.setFlag('ending.harvest.pending', false);
        return false;
      }
      this._releaseHarvest();
      return true;
    }
    // no story owner: our own screen
    this.timeline.wait(2.5).then(() => { if (!g.state.ending || g.state.ending === 'harvest') this._harvestFallback(); });
    return true;
  },

  /** Safety net: once the owner's harvest ending is over, the latch is released and a still-dead player is revived. */
  _releaseHarvest() {
    const g = this.game, Q = g.sys.quests;
    this.timeline.wait(4).then(() => {
      if (!this._harvesting) return; // restored / reset meanwhile (load, new game)
      if (g.state.ending || (Q && Q._ending)) { this._releaseHarvest(); return; }
      this._harvesting = false;
      g.setFlag('ending.harvest.pending', false);
      if (g.player?.state === 'dead' && !this.seq) { try { this._softRestart(); } catch (e) { console.error('[harvest release]', e); } }
    });
  },

  /** 마지막 화덕 restart for the harvest ending (cutscenes calls this): hearth backup, else last rest site, sugar 85. */
  async harvestRestore() {
    const g = this.game, rs = g.sys.restSites;
    this.seq = null;
    this._desat(0); this._noise(false);
    let ok = false;
    if (rs?.hasHearthBackup?.()) { try { ok = !!rs.restoreHearthBackup(); } catch (e) { console.error('[harvestRestore]', e); ok = false; } }
    if (!ok) this._softRestart();
    this._harvesting = false;
    g.setFlag('ending.harvest.pending', false);
    return true;
  },

  _harvestFallback() {
    const g = this.game;
    g.state.ending = 'harvest';
    if (!HAS_DOM || !g.ui?.openModal) return;
    const rs = g.sys.restSites;
    const name = g.sys.stats?.displayName?.() || g.state.origin?.name || g.state.name || '낙과';
    const panel = h('div.ws-bill.harvest', {},
      h('div.hd', {}, '[수확] 수확 완료.'),
      h('div.body', {}, `작황표 갱신. ${name} — 수확 완료.`),
      h('div.opts', {},
        h('button', { onclick: () => {
          close(); this._harvesting = false;
          let ok = false;
          if (rs?.hasHearthBackup?.()) { try { ok = !!rs.restoreHearthBackup(); } catch (e) { console.error('[harvest backup]', e); ok = false; } }
          if (!ok) this._softRestart();
        } }, rs?.hasHearthBackup?.() ? '마지막 화덕에서 다시' : '마지막 불씨터에서 다시')));
    const close = g.ui.openModal(panel, { escClose: false });
  },

  _softRestart() {
    const g = this.game, p = g.player;
    g.state.ending = null;
    g.setFlag('ending.harvest.pending', false);
    // the harvest ending is over: let it fire again (quests / cutscenes gate on these flags)
    g.setFlag('ending.harvest', false);
    g.setFlag('ending.done', false);
    addSugar(g, 85 - getSugar(g), 'harvestRestart');
    const rs = g.sys.restSites;
    if (rs?.enterSpace) { const s = rs.lastSite(); rs.enterSpace(s); const sp = rs.spawnFor(s); p.revive(sp.x, sp.y, sp.z, sp.yaw); }
    else p.revive(p.safe.x, p.safe.y, p.safe.z, p.yaw);
    this._harvesting = false;
    g.save?.();
  },

  // ------------------------------------------------------------------ bills (회귀세 고지서)
  _nextBill() {
    const L = this._ledger();
    if (isOpen(this.game)) { L.due.length = 0; return; }
    if (this.bill || !L.due.length || this.seq) return;
    this._showBill(L.due[0]);
  },

  _keptMemories() {
    const g = this.game, st = g.state;
    const out = [];
    let arr = null;
    try { arr = g.sys.stats?.memories?.(); } catch (_) { arr = null; }
    const names = [];
    if (Array.isArray(arr)) {
      for (const m of arr) {
        const id = typeof m === 'string' ? m : m?.id;
        if (!id) continue;
        const s = typeof m === 'string' ? st.memories?.[id] : (m.state ?? m.status ?? (m.burned ? 'burned' : st.memories?.[id]));
        if (s === 'burned') continue;
        // name letters go last: a bill takes a memory before it takes a letter of the name
        (typeof m === 'object' && m.kind === 'name' ? names : out).push(id);
      }
    } else for (const [id, v] of Object.entries(st.memories || {})) if (v !== 'burned') out.push(id);
    return out.concat(names);
  },

  /** The bill as a dialog.letter (A7 owns the paper; options from data/letters.js BILL). */
  async _showBillLetter(thr) {
    const g = this.game, D = g.sys.dialog;
    const lenient = this._lenient();
    const secs = this._billSeconds();
    this.bill = { thr, viaDialog: true, t: Infinity, close() {} };
    const fine = lenient
      ? '부속 조항: 관대한 징수가 적용되었습니다. 선택 기한이 없습니다.'
      : String(BILL?.fine || `부속 조항: ${BILL_SECONDS}초 내 미선택 시 귀하가 가장 아끼는 항목(즐겨찾기 지정 기억)이 징수됩니다.`).replace(/\d+초/, `${secs}초`);
    const head = `작황 시계: ${thr} / 10. 누적 되감김: ${this._ledger().deaths}회.`;
    let res = null;
    try {
      sfx(g, 'stamp', { volume: 0.8 });
      res = await D.letter({
        ...(BILL || {}), kind: 'bill', scroll: true,
        body: `${head}\n\n${BILL?.body || '[고지] 되감김 정산 대상입니다.'}`,
        fine, options: BILL?.options || ['기억 1조각', '원주민 신뢰 1단계', '최대 체력 6'],
        timer: lenient ? null : secs,
      });
    } catch (e) { console.error('[bill letter]', e); res = null; }
    if (!this.bill || this.bill.thr !== thr) return; // paid or reset meanwhile (load)
    const choice = res && Number.isInteger(res.choice) ? res.choice : null;
    if (choice == null || res?.timedOut) { this.payBill(thr, 'memory', null, true); return; }
    if (choice === 0) { this.payBill(thr, this._keptMemories().length ? 'memory' : 'hp', null, false); return; }
    if (choice === 1) {
      const vs = VILLAGES.filter((v) => trustOf(g, v.id) > 0);
      if (!vs.length) { g.ui?.subtitle?.('신뢰를 걸 마을이 없다. 대신 몸으로 치른다.', 3); this.payBill(thr, 'hp', null, false); return; }
      let pick = 0;
      if (vs.length > 1 && D.choose) {
        try { pick = await D.choose('maleum', '[고지] 납부할 마을을 지정하십시오.', vs.map((v) => `${v.name} (${trustOf(g, v.id)} → ${trustOf(g, v.id) - 1})`), { voice: 'maleum' }); } catch (_) { pick = 0; }
        pick = Math.max(0, Math.min(vs.length - 1, pick | 0));
      }
      this.payBill(thr, 'trust', vs[pick].id, false);
      return;
    }
    this.payBill(thr, 'hp', null, false);
  },

  _showBill(thr) {
    const g = this.game;
    g.events.emit('bill', { clock: thr });
    if (!HAS_DOM || !g.ui?.openModal) { this.payBill(thr, 'memory', null, true); return; }
    if (typeof g.sys.dialog?.letter === 'function') { this._showBillLetter(thr); return; }
    const lenient = this._lenient();
    const secs = this._billSeconds();
    const kept = this._keptMemories();
    const fav = g.state.memFav;
    const villages = VILLAGES.filter((v) => trustOf(g, v.id) > 0);
    const timerEl = h('span.timer', {}, lenient ? '' : `${secs}초`);
    const villageRow = h('div.sub', { style: { display: 'none' } },
      ...villages.map((v) => h('button', { onclick: () => this.payBill(thr, 'trust', v.id, false) }, `${v.name} (${trustOf(g, v.id)} → ${trustOf(g, v.id) - 1})`)));
    const body = h('div.scroll', {},
      h('p', {}, '귀하의 되감김 이력이 정산 기준에 도달하였습니다.'),
      h('p', {}, `작황 시계: ${thr} / 10. 누적 되감김: ${g.state.ledger.deaths}회.`),
      h('p', {}, '되감김은 무상 서비스가 아닙니다. 되돌린 시간만큼 어딘가에서 값이 치러집니다. 아래 항목 중 하나를 선택하여 납부하십시오.'),
      h('div.opts', {},
        h('button', { onclick: () => this.payBill(thr, 'memory', null, false), disabled: !kept.length }, '(가) 기억 1조각'),
        h('button', { onclick: () => { villageRow.style.display = villageRow.style.display === 'none' ? 'block' : 'none'; }, disabled: !villages.length }, '(나) 원주민 신뢰 −1 (마을 지정)'),
        villageRow,
        h('button', { onclick: () => this.payBill(thr, 'hp', null, false) }, '(다) 최대 체력 −6')),
      h('p.fine', {}, lenient
        ? '부속 조항: 관대한 징수가 적용되었습니다. 선택 기한이 없습니다.'
        : `부속 조항: ${secs}초 내 미선택 시 귀하가 가장 아끼는 항목(즐겨찾기 지정 기억)이 징수됩니다.`));
    const panel = h('div.ws-bill', {},
      h('div.hd', {}, '[고지] 되감김 정산 대상입니다.', timerEl),
      h('div.sub', {}, '납부 항목을 선택하십시오.'),
      body);
    const close = g.ui.openModal(panel, { escClose: false });
    this.bill = { thr, close, t: lenient ? Infinity : secs, timerEl, panel, body, fav, scrolled: false };
    body.addEventListener('scroll', () => { if (body.scrollTop + body.clientHeight >= body.scrollHeight - 4) this.bill && (this.bill.scrolled = true); });
    sfx(g, 'stamp', { volume: 0.8 });
  },

  /** Pay bill thr. pay: 'memory'|'trust'|'hp'. auto = default collection (timer). */
  payBill(thr, pay, village = null, auto = false) {
    const g = this.game, L = this._ledger();
    const i = L.due.indexOf(thr);
    if (i < 0 && !this.bill) return false;
    let detail = null;
    if (pay === 'memory') {
      const kept = this._keptMemories();
      const fav = g.state.memFav;
      let id = null;
      if (auto) id = fav && kept.includes(fav) ? fav : kept[0];
      else id = kept.find((k) => k !== fav) || kept[0];
      if (id) {
        if (g.sys.stats?.burnMemory) { try { g.sys.stats.burnMemory(id, { src: 'bill' }); } catch (e) { console.error('[bill burn]', e); } }
        else { g.state.memories[id] = 'burned'; g.events.emit('memory:burn', { id, src: 'bill' }); }
        detail = id;
      } else { pay = 'hp'; }
    }
    if (pay === 'trust') {
      const t = g.sys.trust;
      if (t?.add) { try { t.add(village, -1, 'bill'); } catch (e) { console.error('[bill trust]', e); } }
      else { const cur = g.state.trust[village] || 0; g.state.trust[village] = Math.max(0, cur - 1); g.events.emit('trust', { village, v: g.state.trust[village], delta: -1 }); }
      detail = village;
    }
    if (pay === 'hp') {
      if (g.sys.stats?.penalizeMaxHp) g.sys.stats.penalizeMaxHp(6, 'bill');
      else { g.state.hp.maxPenalty = (g.state.hp.maxPenalty || 0) + 6; g.events.emit('maxhp', { penalty: g.state.hp.maxPenalty }); }
      detail = 6;
    }
    if (i >= 0) L.due.splice(i, 1);
    L.bills.push({ clock: thr, pay, detail, auto, deaths: L.deaths, day: g.sky?.day ?? 1 });
    g.events.emit('bill:paid', { clock: thr, pay, detail, auto });
    const B = this.bill;
    this.bill = null;
    if (B) B.close();
    maleumStack(g, [byStage(g, [auto ? '[안내] 기한 경과. 지정 항목이 징수되었습니다.' : '[안내] 납부가 확인되었습니다.', auto ? '[통지] 기한 경과. 징수.' : '[통지] 납부 확인.', '[수확] 잘 먹었다.'])]);
    if (pay === 'memory' && auto) hasolWhisper(g, '…그건 네가 제일 아끼던 거잖아.', 4);
    g.save?.();
    this.timeline.wait(0.6).then(() => this._nextBill());
    return true;
  },

  // ------------------------------------------------------------------ overlays
  _desat(v) {
    const c = this.game.canvas;
    if (!c?.style) return;
    c.style.transition = 'filter .25s';
    c.style.filter = v ? 'grayscale(1) contrast(1.12) brightness(.82)' : '';
  },
  _noise(on) { if (this.noiseEl) this.noiseEl.classList.toggle('on', on); },

  _buildOverlays() {
    if (!HAS_DOM) return;
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const x = cv.getContext('2d');
    if (x) {
      const im = x.createImageData(128, 128);
      for (let i = 0; i < im.data.length; i += 4) { const v = (Math.random() * 255) | 0; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
      x.putImageData(im, 0, 0);
    }
    const n = document.createElement('div');
    n.className = 'ws-rewind';
    try { n.style.backgroundImage = `url(${cv.toDataURL()})`; } catch (_) { /* ignore */ }
    document.body.appendChild(n);
    this.noiseEl = n;
    const p = document.createElement('div');
    p.className = 'ws-clock10';
    document.body.appendChild(p);
    this.pulseEl = p;
  },

  _css() {
    injectStyle('ws-regression-css', `
      .ws-rewind{position:fixed;inset:0;pointer-events:none;z-index:9;opacity:0;transition:opacity .2s;mix-blend-mode:screen;background-repeat:repeat}
      .ws-rewind.on{opacity:.22}
      .ws-rewind::after{content:"";position:absolute;inset:0;background:repeating-linear-gradient(0deg,rgba(0,0,0,.35) 0 2px,transparent 2px 4px)}
      .ws-clock10{position:fixed;inset:0;pointer-events:none;z-index:9;opacity:0;box-shadow:inset 0 0 120px 30px rgba(179,38,30,.55)}
      .ws-clock10.on{animation:wsPulse 1.6s ease-in-out infinite}
      @keyframes wsPulse{0%,100%{opacity:.15}50%{opacity:.6}}
      .ws-bill{width:min(460px,92vw);max-height:78vh;display:flex;flex-direction:column;padding:18px 20px;background:#14161b;border:1px solid #8fa6c8;color:#cfe3ff;font-family:"D2Coding","Consolas",monospace;box-shadow:0 14px 50px rgba(0,0,0,.7);border-radius:2px}
      .ws-bill .hd{font-size:16px;letter-spacing:1px;display:flex;justify-content:space-between;gap:12px}
      .ws-bill .timer{color:#8fa6c8}
      .ws-bill .sub{font-size:13px;opacity:.75;margin:4px 0 10px}
      .ws-bill .scroll{overflow-y:auto;padding-right:6px;font-size:14px;line-height:1.7;border-top:1px solid rgba(143,166,200,.35);padding-top:10px}
      .ws-bill .scroll p{margin:0 0 10px;word-break:keep-all}
      .ws-bill .opts button{display:block;width:100%;text-align:left;margin:5px 0;padding:9px 12px;background:transparent;border:1px solid rgba(143,166,200,.4);color:inherit;font:inherit;cursor:pointer}
      .ws-bill .opts button:hover:not(:disabled){background:rgba(207,227,255,.08);border-color:#cfe3ff}
      .ws-bill .opts button:disabled{opacity:.35;cursor:default}
      .ws-bill .sub button{display:inline-block;width:auto;margin:4px 6px 4px 0;padding:6px 10px;background:transparent;border:1px solid rgba(143,166,200,.4);color:inherit;font:inherit;cursor:pointer}
      .ws-bill .fine{font-size:11px;opacity:.55;margin-top:18px}
      .ws-bill.harvest{border-color:#8a5cff;text-align:center}
      .ws-bill.harvest .hd{justify-content:center;font-size:20px;margin-bottom:10px}
      .ws-bill.harvest .body{margin-bottom:16px;opacity:.8}`);
  },

  // ------------------------------------------------------------------ state
  _ledger() {
    const st = this.game.state;
    if (!st.ledger) st.ledger = { clock: 0, deaths: 0, deja: {}, echo: {}, bills: [] };
    const L = st.ledger;
    if (!L.echo) L.echo = {};
    if (!L.bills) L.bills = [];
    if (!L.due) L.due = [];
    if (!L.deja) L.deja = {};
    return L;
  },

  /** Identity of the character in the current state (seed + creation time), so a mirror is never applied to another character. */
  _owner() { const st = this.game.state || {}; return `${st.seed || ''}|${st.created || ''}`; },
  _memMirror() {
    const m = this._mirror;
    return m && m.slot === this.game.slot ? m.L : null;
  },
  _readMirror() {
    let M = null;
    if (!HAS_DOM) M = this._memMirror();
    else { try { const j = localStorage.getItem(LEDGER_KEY(this.game.slot)); M = j ? JSON.parse(j) : null; } catch (_) { M = this._memMirror(); } }
    if (!M || typeof M !== 'object') return null;
    // a mirror left by a previous occupant of this slot (overwritten / imported) belongs to someone else
    if (M._owner != null && M._owner !== this._owner()) return null;
    return M;
  },
  _writeMirror(L) {
    const data = { ...JSON.parse(JSON.stringify(L)), _owner: this._owner() };
    this._mirror = { slot: this.game.slot, L: data };
    if (!HAS_DOM || this.game.slotTaken?.()) return; // another tab plays this slot now: its ledger stays
    try { localStorage.setItem(LEDGER_KEY(this.game.slot), JSON.stringify(data)); } catch (_) { /* memory mirror kept */ }
  },

  onNewGame(state, game) {
    this.seq = null; this._harvesting = false; this._mirror = null;
    if (this.bill) { const b = this.bill; this.bill = null; b.close(); }
    this._ledger();
    this._writeMirror(state.ledger);
    this.trailN = 0; this.trailHead = 0;
    this._desat(0); this._noise(false);
    { const G = game || this.game; if (G?.sky) G.sky.paused = false; }
    this._clockFx();
    this._syncMark();
  },

  onLoad(state, game) {
    this.seq = null; this._harvesting = false;
    if (this.bill) { const b = this.bill; this.bill = null; b.close(); }
    const L = this._ledger();
    const M = this._readMirror();
    if (M && (M.deaths || 0) > (L.deaths || 0)) {
      L.clock = M.clock ?? L.clock; L.deaths = M.deaths; L.echo = M.echo || L.echo; L.bills = M.bills || L.bills; L.due = M.due || L.due; L.deja = M.deja || L.deja; L.marks = M.marks ?? L.marks;
    }
    this._writeMirror(L);
    this.trailN = 0; this.trailHead = 0;
    this._desat(0); this._noise(false);
    if (game.sky) game.sky.paused = false;
    // re-apply the blight and clock-driven visuals
    if (L.clock >= 1) this._blight(0, L.clock);
    this._clockFx();
    this._syncMark();
    this.timeline.wait(1.2).then(() => this._nextBill());
  },

  onSave(state) { this._writeMirror(this._ledger()); },

  update(dt, game) {
    this.timeline.update(dt);
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now()) / 1000;
    const rdt = this._lastNow ? Math.min(0.1, Math.max(0, now - this._lastNow)) : 0;
    this._lastNow = now;
    if (this.seq) this._tick(rdt);
    // trail at 10 Hz of game time
    const p = game.player;
    if (!this.seq && game.mode === 'play' && p.state !== 'dead') {
      this._trailT += dt;
      if (this._trailT >= 0.1) {
        this._trailT = 0;
        if (this.trailN && this.trail[(this.trailHead + TRAIL_N - 1) % TRAIL_N].distanceToSquared(p.pos) > 900) this.trailN = 0;
        this.trail[this.trailHead].copy(p.pos);
        this.trailHead = (this.trailHead + 1) % TRAIL_N;
        this.trailN = Math.min(TRAIL_N, this.trailN + 1);
      }
    }
    // bill default collection (real time, keeps running while the modal is open)
    const B = this.bill;
    if (B && Number.isFinite(B.t)) {
      B.t -= rdt;
      const s = Math.max(0, Math.ceil(B.t));
      if (s !== B.shown) { B.shown = s; B.timerEl.textContent = `${s}초`; }
      if (B.t <= 0) this.payBill(B.thr, 'memory', null, true);
    }
    if (game.state.mark && this._markHere()) { this.markGlow.update(dt, game); this.markMotes.update(dt, game); }
  },
};
