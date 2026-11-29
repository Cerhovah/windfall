// playerFx (A2): footsteps, landing and roll dust (ash), noise events, and the body signals that never lie (GDD 5.5).
//
// - game.fx.emit(p, n, color, spread, up, life) stays available for older systems (shared pool from weaponFx.js).
// - Emits 'player:noise' {level (radius m), pos, kind:'walk'|'run'|'jump'|'land'|'dodge'|'swim'} for enemy hearing.
// - Real HP < 30 %: heartbeat (BPM 70 -> 130 linear), breath noise, red grain edge vignette. < 15 %: saturation -40 %.
//   Heartbeat/breath go through audio.sfx (music.js does not loop them, so nothing plays twice). When the HUD is
//   present it owns the red edge and the desaturation; playerFx then adds only the crawling grain.
// - Camera shakes scale with settings.fxIntensity.
//   Signals run on real time so hit-stop does not stall the heartbeat.
import { getFxPool } from './weaponFx.js';

const SURF_ASH = { grass: '#6b625a', sand: '#7a7266', salt: '#a8a49a', rock: '#5d5853', snow: '#9a9b9e', ice: '#8f9696', wood: '#5a4e44', water: '#4a5056' };
const STEP_SURF = { grass: 'grass', sand: 'sand', salt: 'sand', rock: 'stone', snow: 'sand', ice: 'stone', wood: 'stone', water: 'grass' };

/** Heartbeat BPM for an HP fraction (GDD 5.5): 70 at 30 %, 130 at 0 %. Null when above 30 %. */
export function heartBpm(hpFrac) {
  if (!(hpFrac < 0.3)) return null;
  const k = Math.min(1, Math.max(0, 1 - hpFrac / 0.3));
  return 70 + 60 * k;
}

function grainDataUrl() {
  try {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c = cv.getContext('2d');
    const img = c.createImageData(128, 128);
    for (let i = 0; i < 128 * 128; i++) {
      const r = Math.random();
      img.data[i * 4] = 120 + r * 60; img.data[i * 4 + 1] = 12 + r * 14; img.data[i * 4 + 2] = 10 + r * 10;
      img.data[i * 4 + 3] = r > 0.55 ? 90 + Math.random() * 120 : 0;
    }
    c.putImageData(img, 0, 0);
    return cv.toDataURL();
  } catch (_) { return null; }
}

export const playerFxSystem = {
  name: 'playerFx',

  init(game) {
    this.game = game;
    const pool = getFxPool(game);
    this.pool = pool;
    game.fx = { emit: (p, n, color, spread, up, life) => pool.emit(p, n, color, spread, up, life), burst: (p, kind, n, dir) => pool.burst(p, kind, n, dir) };
    const ev = game.events, a = game.audio, p = game.player;
    const ash = () => SURF_ASH[p.surface] || SURF_ASH.grass;
    this._noise = { level: 0, pos: p.pos, kind: 'walk' };

    ev.on('player:jump', () => { a.sfx('jump', { volume: 0.5, pitch: 0.8 }); pool.emit(p.pos, 5, ash(), 2, 1, 0.7); this._emitNoise(6, 'jump'); });
    ev.on('player:land', (e) => {
      const t = e?.type || 'normal';
      if (t === 'fatal') { a.sfx('land', { volume: 1.4, pitch: 0.6 }); this._shake(0.3, 0.4); pool.emit(p.pos, 26, ash(), 5, 2.5, 1.2); this._emitNoise(16, 'land'); return; }
      if (t === 'hard') { a.sfx('land', { volume: 1.2, pitch: 0.75 }); this._shake(0.14, 0.25); pool.emit(p.pos, 18, ash(), 4, 2, 1.1); this._emitNoise(14, 'land'); return; }
      if (t === 'tumble') { a.sfx('tumble', { volume: 0.8 }); this._shake(0.16, 0.4); pool.emit(p.pos, 22, ash(), 5, 2.2, 1.1); this._emitNoise(12, 'land'); return; }
      if ((e?.air ?? 1) < 0.35 && t !== 'glide') return;
      a.sfx('land', { volume: t === 'soft' || t === 'glide' ? 0.5 : 0.85, pitch: 0.85 });
      pool.emit(p.pos, t === 'soft' || t === 'glide' ? 6 : 10, ash(), 3, 1.2, 0.9);
      this._emitNoise(t === 'soft' || t === 'glide' ? 5 : 8, 'land');
    });
    ev.on('player:dodge', (e) => {
      a.sfx('dodgeCloth', { volume: 0.7, pitch: e?.back ? 1.1 : 0.95 });
      this._rollDustT = 0.32;
      this._emitNoise(8, 'dodge');
    });
    // Walker reports gliding through player:state; the legacy wingboard emits glideOpen/glideClose. Play once either way.
    this._glideSndT = -9;
    const glideSnd = (open) => { const t = now(); if (t - this._glideSndT < 150) return; this._glideSndT = t; a.sfx('dodgeCloth', open ? { volume: 0.8, pitch: 0.6 } : { volume: 0.5, pitch: 0.75 }); };
    ev.on('player:glideOpen', () => glideSnd(true));
    ev.on('player:glideClose', () => glideSnd(false));
    ev.on('player:state', (e) => { if (e?.to === 'glide') glideSnd(true); else if (e?.from === 'glide') glideSnd(false); });
    ev.on('player:splash', () => { a.sfx('splash', { volume: 0.8, pitch: 0.8 }); pool.emit(p.pos, 18, '#4a5056', 4, 4, 0.9); this._emitNoise(10, 'swim'); });
    ev.on('player:respawn', () => a.sfx('land', { volume: 0.4, pitch: 0.7 }));
    ev.on('player:hurt', (e) => { if (e?.src?.kind === 'fall' && e.dmg > 0 && p.state !== 'dead') game.sys.combat?.flash?.('hurt'); });

    this.stepT = 0; this._stepSide = 0; this._rollDustT = 0;
    this._beatT = 0; this._breathT = 1.5; this._vig = 0; this._pulse = 0; this._desat = false;
    this._last = now();
    this._buildOverlay();
  },

  _emitNoise(level, kind) {
    const n = this._noise;
    n.level = level; n.kind = kind; n.pos = this.game.player.pos;
    this.game.events.emit('player:noise', n);
  },

  _buildOverlay() {
    if (typeof document === 'undefined') return;
    const el = document.createElement('div');
    el.id = 'wf-body-signal';
    const grain = grainDataUrl();
    this._grain = grain;
    const mask = 'radial-gradient(ellipse at center, transparent 48%, #000 92%)';
    Object.assign(el.style, {
      position: 'fixed', inset: '0', pointerEvents: 'none', zIndex: '8', opacity: '0',
      background: `radial-gradient(ellipse at center, rgba(0,0,0,0) 50%, rgba(92,10,8,0.55) 100%)${grain ? `, url(${grain})` : ''}`,
      backgroundSize: grain ? '100% 100%, 128px 128px' : '100% 100%',
      webkitMaskImage: mask, maskImage: mask,
    });
    document.body.appendChild(el);
    this.overlay = el;
  },

  _shake(amp, t) {
    const v = this.game.settings?.fxIntensity;
    const k = v == null || !isFinite(+v) ? 1 : Math.min(1, Math.max(0, +v));
    if (k > 0.01) this.game.rig?.shake?.(amp * k, t);
  },

  /**
   * The HUD (A6) also draws the <30 % red edge (.hud-hurt) and the <15 % desaturation (body.hud-desat).
   * When it is present we keep only the crawling red grain and leave the red edge and saturation to it.
   */
  _syncHudOwnership(game) {
    const hudOwns = !!(game.sys?.hud?.hurtEdge);
    if (hudOwns === this._hudOwns) return hudOwns;
    this._hudOwns = hudOwns;
    if (hudOwns) this._setDesat(false);
    if (this.overlay) {
      const g = this._grain;
      if (hudOwns && g) { this.overlay.style.background = `url(${g})`; this.overlay.style.backgroundSize = '128px 128px'; }
      else {
        this.overlay.style.background = `radial-gradient(ellipse at center, rgba(0,0,0,0) 50%, rgba(92,10,8,0.55) 100%)${g ? `, url(${g})` : ''}`;
        this.overlay.style.backgroundSize = g ? '100% 100%, 128px 128px' : '100% 100%';
      }
    }
    return hudOwns;
  },

  _setDesat(on) {
    if (on === this._desat) return;
    this._desat = on;
    const cv = this.game.canvas;
    if (!cv) return;
    const cur = (cv.style.filter || '').replace(/\s*saturate\(0\.6\)/g, '').trim();
    cv.style.transition = 'filter 0.6s linear';
    cv.style.filter = on ? (cur ? cur + ' saturate(0.6)' : 'saturate(0.6)') : cur;
  },

  update(dt, game) {
    const t = now();
    const raw = Math.min(0.1, Math.max(0, (t - this._last) / 1000));
    this._last = t;
    const p = game.player;
    const playing = game.mode === 'play' || game.mode === 'cutscene';

    // ---- footsteps (sim time: steps freeze during hit-stop like the legs do)
    if (playing && p.state === 'move' && p.speed > 0.6 && !p.onWater) {
      const stride = p.speed > 5.2 ? 1.25 : p.speed > 3 ? 1.0 : 0.75;
      this.stepT -= p.speed * dt;
      if (this.stepT <= 0) {
        this.stepT = stride;
        this._stepSide ^= 1;
        const run = p.speed > 5.2;
        game.audio.sfx('step', { surface: STEP_SURF[p.surface] || 'grass', volume: run ? 0.75 : p.speed > 3 ? 0.5 : 0.32, pitch: 0.85 + Math.random() * 0.1 });
        if (run && Math.random() < 0.6) this.pool.emit(p.pos, 1, SURF_ASH[p.surface] || SURF_ASH.grass, 1.2, 0.5, 0.7);
        this._emitNoise(run ? 12 : p.speed > 3 ? 4 : 2.5, run ? 'run' : 'walk');
      }
    } else if (p.state === 'swim' && p.speed > 0.4 && playing) {
      this.stepT -= p.speed * dt;
      if (this.stepT <= 0) { this.stepT = 1.4; game.audio.sfx('swim', { volume: 0.4 }); this._emitNoise(4, 'swim'); }
    }
    if (this._rollDustT > 0) {
      this._rollDustT -= dt;
      if (Math.random() < dt * 40) this.pool.emit(p.pos, 1, SURF_ASH[p.surface] || SURF_ASH.grass, 1.4, 0.6, 0.6);
    }

    // ---- body signals (real time)
    const hpK = p.hpMax > 0 ? p.hp / p.hpMax : 1;
    const bpm = playing && p.state !== 'dead' ? heartBpm(hpK) : null;
    if (bpm) {
      this._beatT -= raw;
      if (this._beatT <= 0) {
        this._beatT = 60 / bpm;
        game.audio.sfx('heartbeat', { bpm, volume: 0.55 + 0.45 * (1 - hpK / 0.3) });
        this._pulse = 1;
      }
      this._breathT -= raw;
      if (this._breathT <= 0) {
        this._breathT = 2.2 + hpK * 6 + Math.random() * 0.8;
        game.audio.sfx('breath', { volume: 0.35 + 0.35 * (1 - hpK / 0.3) });
      }
    } else { this._beatT = 0; this._breathT = 1.5; }
    const vTarget = bpm ? 0.45 + 0.55 * (1 - hpK / 0.3) : 0;
    this._vig += (vTarget - this._vig) * Math.min(1, raw * 3);
    this._pulse = Math.max(0, this._pulse - raw * 4);
    const hudOwns = this._syncHudOwnership(game);
    if (this.overlay) {
      const o = this._vig * (0.82 + 0.18 * this._pulse);
      if (Math.abs(o - (this._lastO ?? -1)) > 0.004) { this.overlay.style.opacity = o.toFixed(3); this._lastO = o; }
      if (this._vig > 0.01) {
        // shift the grain so it crawls instead of sitting still
        const gx = (t * 0.013) % 128 | 0, gy = (t * 0.007) % 128 | 0;
        if (((t / 90) | 0) !== this._grainTick) { this._grainTick = (t / 90) | 0; this.overlay.style.backgroundPosition = hudOwns ? `${gx}px ${gy}px` : `0 0, ${gx}px ${gy}px`; }
      }
    }
    if (!hudOwns) this._setDesat(playing && p.state !== 'dead' && hpK < 0.15);
  },

  onNewGame() { this._setDesat(false); this._vig = 0; },
  onLoad() { this._setDesat(false); this._vig = 0; },
};

function now() { return typeof performance !== 'undefined' ? performance.now() : Date.now(); }
