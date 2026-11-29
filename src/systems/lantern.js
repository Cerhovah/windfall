// 등불 (lantern) — GDD 3.3, 5.4 ('lantern'), 11.2, 12.1, 14.4 (B1).
// The only dynamic light in the game: one PointLight (r 9 m, #ffb070, 4.4 = 1.4 x pi for physical light units, no shadow) carried at the hip.
// L toggles it. Oil (state.items.oil, max 100, refilled by items.refill on 'rest', +50 per 등불 기름) drains
// while lit (100 = 10 minutes) x stats.derived.oilUseMul; radius + stats.derived.lanternRadiusAdd. The lamp
// goes out at 0. player.lantern tells enemies (light detection x1.8, handled by enemies), the sky (night sight
// 25 m / 60 m, sky reads player.lantern itself; no fog writes here) and the abyss B1 rule.
// The mesh hangs from game.avatar.lanternSocket (belt hook, already swings and stays vertical); without an
// avatar it floats at the hip. The light stays in the scene at intensity 0 while off so toggling never changes
// the shader light count.
//
// API (game.sys.lantern): on, oil, oilMax(), radius, light (PointLight), toggle(), setOn(bool, opts), refill(n),
//   spendOil(n) -> bool
// Events: lantern {on, oil, reason}
import * as THREE from 'three';
import { GeoBuilder, maleumSay, sfx } from './bells.js';

export const LANTERN = { range: 9, color: '#ffb070', intensity: 4.4, decay: 1, drainPerSec: 100 / 600, oilMax: 100, indoorRange: 1.9, indoorGain: 1.5 };
const _v = new THREE.Vector3();
const HANG = -0.17; // lantern body centre below the belt hook (socket local)

export const lanternSystem = {
  name: 'lantern',
  on: false,

  init(game) {
    this.game = game;
    this.on = false;
    this._said = -1;
    this._flickT = 0;
    this._sock = null;
    this.light = new THREE.PointLight(LANTERN.color, 0, LANTERN.range, LANTERN.decay);
    this.light.castShadow = false;
    this.light.name = 'lantern';
    game.scene.add(this.light);

    // small hip lantern: dark iron frame + ember core (core only glows while lit)
    const b = new GeoBuilder(808);
    b.box(0.16, 0.03, 0.16, '#2f2b27', 0, 0.12, 0);
    b.box(0.16, 0.03, 0.16, '#2f2b27', 0, -0.12, 0);
    for (const [x, z] of [[-0.07, -0.07], [0.07, -0.07], [-0.07, 0.07], [0.07, 0.07]]) b.box(0.02, 0.24, 0.02, '#2f2b27', x, 0, z);
    b.box(0.02, 0.12, 0.02, '#3a342e', 0, 0.19, 0);
    this.frame = new THREE.Mesh(b.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.coreMat = new THREE.MeshBasicMaterial({ color: '#ffb070' });
    this.core = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.16, 0.1), this.coreMat);
    this.mesh = new THREE.Group();
    this.mesh.name = 'lanternMesh';
    this.mesh.add(this.frame, this.core);
    this.mesh.visible = false;
    for (const m of [this.frame, this.core]) m.castShadow = false;
    game.scene.add(this.mesh);

    game.events.on('player:death', () => this.setOn(false, { silent: true, reason: 'death' }));
    game.events.on('rest', () => this._afterRest());
  },

  // ------------------------------------------------------------------ API
  get oil() { return this.game?.state?.items?.oil ?? 0; },
  set oil(v) { const it = this.game.state.items; if (it) it.oil = Math.max(0, Math.min(this.oilMax(), v)); },
  oilMax() { return LANTERN.oilMax; },
  /** Current light radius (lamp armour / charms extend it through stats.derived.lanternRadiusAdd). */
  get radius() { return LANTERN.range + (this._derived().lanternRadiusAdd || 0); },

  toggle() { return this.setOn(!this.on); },

  setOn(v, opts = {}) {
    const g = this.game;
    v = !!v;
    if (v === this.on) return this.on;
    if (v && this.oil <= 0) {
      if (!opts.silent) { g.ui?.subtitle?.('기름이 바닥났다. 심지만 까맣게 탄다.', 2.5); sfx(g, 'error', { volume: 0.5 }); }
      return false;
    }
    this.on = v;
    if (g.player) g.player.lantern = v;
    if (!opts.silent) sfx(g, v ? 'lanternOn' : 'lanternOff', { volume: 0.7 });
    if (v && !opts.silent) {
      const day = g.sky?.day ?? 1;
      if (this._said !== day) { this._said = day; maleumSay(g, 'lantern', {}, '[안내] 등불 사용은 위협 개체를 유인할 수 있습니다.'); }
    }
    g.avatar?.setLantern?.(v);
    g.events.emit('lantern', { on: v, oil: this.oil, reason: opts.reason || 'toggle' });
    return v;
  },

  refill(n = LANTERN.oilMax) { this.oil = this.oil + n; this.game.events.emit('lantern', { on: this.on, oil: this.oil, reason: 'refill' }); },

  /** Spend oil for other actions (corpse burning: 8). Returns false when there is not enough. */
  spendOil(n) {
    n = Math.max(0, +n || 0);
    if (this.oil < n) return false;
    this.oil = this.oil - n;
    this.game.events.emit('lantern', { on: this.on, oil: this.oil, reason: 'spend' });
    if (this.oil <= 0 && this.on) this.setOn(false, { reason: 'empty' });
    return true;
  },

  _derived() { return this.game?.sys?.stats?.derived || {}; },
  _useMul() {
    const m = this._derived().oilUseMul;
    return Number.isFinite(m) && m > 0 ? m : 1;
  },
  /** Oil refill on rest belongs to items.refill; only keep the light state consistent afterwards. */
  _afterRest() { if (this.oil <= 0 && this.on) this.setOn(false, { reason: 'empty' }); },

  /** Hang the mesh on the avatar's belt socket once it exists (the avatar may be built after init). */
  _attach(game) {
    const sock = game.avatar?.lanternSocket || null;
    if (sock === this._sock) return sock;
    this._sock = sock;
    if (sock) {
      sock.add(this.mesh);
      this.mesh.position.set(0, HANG, 0);
      this.mesh.rotation.set(0, 0, 0);
    } else if (this.mesh.parent !== game.scene) game.scene.add(this.mesh);
    return sock;
  },

  // ------------------------------------------------------------------ frame
  update(dt, game) {
    const p = game.player;
    if (!p) return;
    const canUse = game.mode === 'play' && !game.ui?.modalOpen && p.state !== 'dead' && p.state !== 'locked';
    if (canUse && game.input?.pressed?.('lantern')) this.toggle();
    // world-paused (pause menu / Tab book): oil does not drain; flicker stays on raw dt
    const sdt = game.mode === 'paused' ? 0 : dt;
    if (this.on) {
      const it = game.state.items;
      if (it) it.oil = Math.max(0, (it.oil ?? 0) - LANTERN.drainPerSec * this._useMul() * sdt);
      if (this.oil <= 0) {
        this.setOn(false, { reason: 'empty' });
        game.ui?.subtitle?.('등불이 꺼졌다. 기름이 다 됐다.', 3);
      }
    }
    this._flickT += dt;
    const sock = this._attach(game);
    if (sock) {
      // carried on the belt: visible whenever the avatar is, the core glows only while lit
      this.mesh.visible = game.mode !== 'title' && sock.visible !== false;
      this.core.visible = this.on;
      this.mesh.updateWorldMatrix(true, false);
      this.core.getWorldPosition(_v);
    } else {
      const cs = Math.cos(p.yaw), sn = Math.sin(p.yaw);
      _v.set(p.pos.x - cs * 0.32 + sn * 0.08, p.pos.y + 0.95, p.pos.z + sn * 0.32 + cs * 0.08);
      this.mesh.visible = this.on && game.mode !== 'title';
      this.core.visible = true;
      if (this.mesh.visible) {
        this.mesh.position.set(_v.x, _v.y - 0.12 + Math.sin(this._flickT * 3.1) * 0.015, _v.z);
        this.mesh.rotation.set(0, p.yaw, Math.sin(this._flickT * 2.3) * 0.08);
      }
    }
    const fl = 0.93 + 0.05 * Math.sin(this._flickT * 11.3) + 0.03 * Math.sin(this._flickT * 27.1 + 1.3);
    const lowOil = this.oil < 10 ? 0.55 + 0.45 * (this.oil / 10) : 1;
    // 깊은목 안에서는 등불이 유일한 손전등이다: 빛이 더 멀리(약 17 m), 더 세게 닿는다. radius(적 감지·규칙용)는 그대로 둔다.
    const indoor = !!game.interior;
    this.light.intensity = this.on ? LANTERN.intensity * fl * lowOil * (indoor ? LANTERN.indoorGain : 1) : 0;
    this.light.distance = this.radius * (indoor ? LANTERN.indoorRange : 1);
    this.light.position.copy(_v);
    if (p.lantern !== this.on) p.lantern = this.on;
  },

  onNewGame() { if (this.on) this.setOn(false, { silent: true, reason: 'reset' }); this.on = false; this._said = -1; if (this.game.player) this.game.player.lantern = false; },
  onLoad() { this.onNewGame(); },
};
