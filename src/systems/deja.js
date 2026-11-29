// deja (A2): 기시감 (GDD 9). Killing blows are recorded in state.ledger.deja[enemyKind][attackId] = count.
// When the same enemy winds up the same attack again, a crimson ghost (#ff3b3b, 40%) of the enemy plays the attack
// ahead of time: lead = 0.3 + 0.3 * clamp((감응 - 10) / 30, 0, 1) s. After two deaths an evade arrow is added.
//
// API (game.sys.deja): record(kind, attackId, isBoss) -> {count, isNew}, count(kind, attackId), leadTime(), clear()
// Listens: player:death {src:{attacker, atkId|attackId, enemyKind}}, enemy:windup {enemy, attackId, duration, attack, contactDelay?, feint?}
//          (feints are ignored), enemy:stagger / enemy:broken / enemy:dead / enemy:feint (cancel ghost), player:revive (deferred system line)
// Emits:   deja:record {kind, attackId, count}, deja:ghost {enemy, attackId, lead}
import * as THREE from 'three';

export const DEJA_CAP_NORMAL = 3;   // distinct attacks stored per normal enemy kind
export const DEJA_CAP_BOSS = 5;     // distinct patterns stored per boss
export const DEJA_COUNT_MAX = 9;
/** The white flash now leads contact by 0.40 s (was 0.32 s): the ghost keeps its place ahead of the flash, so its strike lands this much earlier too. */
export const DEJA_FLASH_SHIFT = 0.08;

/** Lead time in seconds from 감응 (GDD 9). */
export function leadTime(sen = 10) { return 0.3 + 0.3 * Math.min(1, Math.max(0, (sen - 10) / 30)); }

/**
 * Pure ledger update. ledger: state.ledger.deja object. Returns {count, isNew}.
 * When a kind is full, the least-seen attack is replaced by the new one.
 */
export function recordInto(ledger, kind, attackId, isBoss = false) {
  if (!ledger || kind == null || attackId == null) return { count: 0, isNew: false };
  const k = String(kind), a = String(attackId);
  const row = ledger[k] || (ledger[k] = {});
  if (row[a]) { row[a] = Math.min(DEJA_COUNT_MAX, row[a] + 1); return { count: row[a], isNew: false }; }
  const cap = isBoss ? DEJA_CAP_BOSS : DEJA_CAP_NORMAL;
  const ids = Object.keys(row);
  if (ids.length >= cap) {
    let low = ids[0];
    for (const id of ids) if (row[id] < row[low]) low = id;
    delete row[low];
  }
  row[a] = 1;
  return { count: 1, isNew: true };
}

/**
 * Ghost timeline (pure). duration: real windup length; returns times relative to the windup start.
 * The ghost's strike finishes `lead` seconds before the real one.
 */
export function ghostTimeline(duration, active, lead) {
  const d = Math.max(0.1, +duration || 0.6), a = Math.max(0.05, +active || 0.15);
  const strike = Math.max(0.06, d - lead);
  return { strike, sweepEnd: strike + a, end: strike + a + 0.5 };
}

/** Evade direction rule. Returns 'away' | 'left' | 'right' (relative to the enemy's facing). */
export function evadeSide(attack = {}) {
  if (attack.dodge) return attack.dodge === 'back' ? 'away' : attack.dodge;
  const tags = attack.tags || [];
  const arc = attack.arc ?? 90;
  if (tags.includes?.('aoe') || arc >= 300) return 'away';
  if (arc <= 30 || tags.includes?.('thrust') || tags.includes?.('charge')) return 'left';
  // horizontal sweeps start on the enemy's right: step into the side the blade comes from
  return attack.mirror || tags.includes?.('left') ? 'left' : 'right';
}

// ------------------------------------------------------------------ visuals
const GHOST_COL = new THREE.Color('#ff3b3b');
const GHOST_OPACITY = 0.4;
const SLOTS = 4;
const ARC_SEG = 48;
const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);

function ghostMat(op = GHOST_OPACITY) {
  return new THREE.MeshBasicMaterial({ color: GHOST_COL, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide, fog: true });
}

function arrowGeometry() {
  const s = new THREE.Shape();
  // chevron pointing +Z, flat on the ground
  s.moveTo(0, 0.55); s.lineTo(0.32, 0.12); s.lineTo(0.14, 0.12); s.lineTo(0.14, -0.4); s.lineTo(-0.14, -0.4); s.lineTo(-0.14, 0.12); s.lineTo(-0.32, 0.12); s.lineTo(0, 0.55);
  const g = new THREE.ShapeGeometry(s);
  g.rotateX(-Math.PI / 2);
  // ShapeGeometry's +Y becomes -Z after rotateX(-90); flip so the tip points +Z
  g.rotateY(Math.PI);
  return g;
}

export const dejaSystem = {
  name: 'deja',

  init(game) {
    this.game = game;
    this._pendingLine = false;
    this.slots = [];
    const capGeo = new THREE.CapsuleGeometry(0.5, 0.8, 3, 8); // radius 0.5, total height 1.8
    capGeo.translate(0, 0.9, 0);
    const arcBase = new THREE.RingGeometry(0.35, 1, ARC_SEG, 1, 0, Math.PI * 2);
    arcBase.rotateX(-Math.PI / 2);
    const arrowGeo = arrowGeometry();
    for (let i = 0; i < SLOTS; i++) {
      const mat = ghostMat(), arcMat = ghostMat(0.3), arrowMat = ghostMat(0.6);
      const root = new THREE.Group(); root.name = 'deja-ghost'; root.visible = false;
      const capsule = new THREE.Mesh(capGeo, mat); root.add(capsule);
      const arc = new THREE.Mesh(arcBase.clone(), arcMat); // own geometry: drawRange is per geometry
      arc.visible = false; arc.renderOrder = 2; arc.frustumCulled = false; arc.geometry.setDrawRange(0, 0);
      const arrow = new THREE.Mesh(arrowGeo, arrowMat); arrow.visible = false; arrow.renderOrder = 2;
      game.scene.add(root); game.scene.add(arc); game.scene.add(arrow);
      this.slots.push({ root, capsule, clone: null, arc, arrow, mat, arcMat, arrowMat, on: false, enemy: null, t: 0, tl: null, start: new THREE.Vector3(), end: new THREE.Vector3(), yaw: 0, arcRad: 0, arcLen: 0, side: 'right', groundY: 0 });
    }
    this.clones = new WeakMap(); // enemy mesh -> ghost clone
    const ev = game.events;
    ev.on('player:death', (e) => this._onDeath(e?.src));
    ev.on('player:revive', () => this._flushLine());
    ev.on('enemy:windup', (e) => this._onWindup(e));
    const cancel = (e) => this._cancel(e?.enemy);
    ev.on('enemy:stagger', cancel); ev.on('enemy:broken', cancel); ev.on('enemy:dead', cancel);
    ev.on('enemy:feint', cancel); // a cancelled feint must not leave a ghost playing a blow that never comes
    ev.on('rest', () => this._cancelAll());
  },

  _ledger() {
    const st = this.game.state;
    if (!st.ledger) st.ledger = { clock: 0, deaths: 0, deja: {}, echo: {}, bills: [] };
    if (!st.ledger.deja) st.ledger.deja = {};
    return st.ledger.deja;
  },

  /** Ghost lead (s): stats.derived.dejaLead (0.3 + 감응 term + trait 되감긴 손) when stats provides it. */
  leadTime() {
    const d = this.game.sys.stats?.derived;
    const v = +d?.dejaLead;
    if (isFinite(v) && v > 0) return Math.min(1.2, v);
    const sen = d?.sen ?? this.game.state?.stats?.sen ?? 10;
    return leadTime(sen);
  },

  count(kind, attackId) { return this._ledger()[kind]?.[attackId] || 0; },
  record(kind, attackId, isBoss = false) {
    const r = recordInto(this._ledger(), kind, attackId, isBoss);
    if (r.count) this.game.events.emit('deja:record', { kind, attackId, count: r.count });
    return r;
  },
  clear() { const L = this.game.state?.ledger; if (L) L.deja = {}; },

  _onDeath(src) {
    if (!src || src.kind === 'fall') return;
    const at = src.attacker;
    const atkId = src.atkId ?? src.attackId ?? src.atk?.id ?? (at ? src.id : undefined);
    const kind = src.enemyKind ?? at?.kind ?? (at?.bossId != null ? 'boss.' + at.bossId : undefined);
    if (atkId == null || kind == null) return;
    const r = this.record(kind, atkId, !!(src.isBoss || at?.isBoss));
    if (r.isNew) this._pendingLine = true;
  },

  _flushLine() {
    if (!this._pendingLine) return;
    this._pendingLine = false;
    const g = this.game;
    if (g.maleum?.say) { g.maleum.say('deja.record'); return; }
    const stage = g.sys.systemUI?.stage ?? g.state?.sys?.stage ?? 1;
    const line = stage >= 3 ? '죽은 만큼 보인다. 좋다.' : stage === 2 ? '패턴 기록.' : '[안내] 패턴 기록. 다음 시도에 참고하십시오.';
    g.ui?.toast?.(line, '', 3200);
  },

  _onWindup(e) {
    const enemy = e?.enemy;
    if (!enemy || !enemy.pos) return;
    // A feint is a windup that never lands (no flash, no hitbox): no ghost for it. The real attack that follows sends its own windup.
    if (e.feint || e.attack?.feint) return;
    const atk = e.attack || enemy.attack || {};
    const attackId = e.attackId ?? atk.id;
    const kind = enemy.kind ?? (enemy.bossId != null ? 'boss.' + enemy.bossId : undefined);
    if (attackId == null || kind == null) return;
    const n = this.count(kind, attackId);
    if (n <= 0) return;
    this._cancel(enemy);
    const s = this.slots.find((x) => !x.on) || this.slots.reduce((a, b) => (a.t > b.t ? a : b));
    const lead = this.leadTime() + DEJA_FLASH_SHIFT;
    // 돌진형은 활성 시작 뒤 접촉까지 contactDelay가 더해진다: 유령의 일격도 실제 접촉에 맞춘다.
    s.tl = ghostTimeline((e.duration ?? atk.windup) + (+e.contactDelay > 0 ? +e.contactDelay : 0), atk.active, lead);
    s.on = true; s.t = 0; s.enemy = enemy;
    s.yaw = enemy.yaw || 0;
    s.start.copy(enemy.pos);
    const dist = atk.move?.dist ?? atk.lunge ?? 0;
    s.end.set(enemy.pos.x + Math.sin(s.yaw) * dist, enemy.pos.y, enemy.pos.z + Math.cos(s.yaw) * dist);
    s.groundY = this.game.physics?.groundAt?.(s.end.x, s.end.z, s.end.y + 1)?.y ?? s.end.y;
    // silhouette: clone of the enemy mesh when it has one, else a capsule scaled to its hit capsule.
    // Bosses send their whole group (40 m whale, 150-panel trunk): never clone those, use the cheap capsule.
    const boss = !!(enemy.isBoss || enemy.isPart || enemy.bossId);
    const src = boss ? null : (enemy.mesh || enemy.root || enemy.group || enemy.model || enemy.obj || enemy.object3d);
    if (s.clone) { s.root.remove(s.clone); s.clone = null; }
    let clone = null;
    if (src && src.isObject3D && !src.isInstancedMesh) {
      clone = this.clones.get(src);
      if (clone === undefined) {
        let skinned = false;
        src.traverse((o) => { if (o.isSkinnedMesh || o.isInstancedMesh) skinned = true; });
        clone = skinned ? null : src.clone(true);
        this.clones.set(src, clone);
      }
    }
    if (clone) {
      clone.traverse((o) => { if (o.isMesh) { o.material = s.mat; o.castShadow = false; o.receiveShadow = false; } });
      src.getWorldQuaternion(_q); src.getWorldScale(_s); src.getWorldPosition(_v);
      // express the source transform in the ghost root's frame (root = enemy feet, rotated by yaw)
      _v.sub(enemy.pos);
      const cy = Math.cos(-s.yaw), sy = Math.sin(-s.yaw);
      clone.position.set(_v.x * cy + _v.z * sy, _v.y, -_v.x * sy + _v.z * cy);
      clone.quaternion.copy(_q).premultiply(_q2.setFromAxisAngle(_up, -s.yaw));
      clone.scale.copy(_s);
      clone.visible = true;
      s.root.add(clone); s.clone = clone;
      s.capsule.visible = false;
    } else {
      const r = Math.min(3, enemy.radius ?? 0.5), h = Math.min(7, enemy.height ?? 1.8);
      s.capsule.scale.set(r / 0.5, h / 1.8, r / 0.5);
      s.capsule.visible = true;
    }
    s.root.position.copy(s.start);
    s.root.rotation.set(0, s.yaw, 0);
    s.root.visible = true;
    // predicted weapon arc on the ground at the strike position
    const range = atk.range ?? atk.reach ?? ((enemy.radius ?? 0.5) + 1.8);
    const arcDeg = Math.min(360, Math.max(12, atk.arc ?? 90));
    s.arcLen = Math.max(1, Math.round(ARC_SEG * arcDeg / 360));
    s.arc.scale.set(range, 1, range);
    s.arc.position.set(s.end.x, s.groundY + 0.06, s.end.z);
    // Ring angle a (after rotateX) points along (cos a, 0, -sin a); the facing is a = yaw - 90 deg and the enemy's right
    // is the smaller angle. Rotate so segment 0 sits at the right end of the arc; segments then run toward the left.
    const half = (arcDeg / 2) * Math.PI / 180;
    const mirror = !!(atk.mirror || atk.tags?.includes?.('left'));
    s.arc.rotation.set(0, s.yaw - Math.PI / 2 - half, 0);
    s.arcMirror = mirror;
    s.arc.geometry.setDrawRange(0, 0);
    s.arc.visible = true;
    s.side = evadeSide(atk);
    s.arrow.visible = n >= 2;
    this.game.events.emit('deja:ghost', { enemy, attackId, lead });
  },

  _cancel(enemy) {
    if (!enemy) return;
    for (const s of this.slots) if (s.on && s.enemy === enemy) this._off(s);
  },
  _cancelAll() { for (const s of this.slots) if (s.on) this._off(s); },
  _off(s) {
    s.on = false; s.enemy = null; s.root.visible = false; s.arc.visible = false; s.arrow.visible = false;
    s.arc.geometry.setDrawRange(0, 0);
  },

  update(dt, game) {
    const p = game.player;
    for (const s of this.slots) {
      if (!s.on) continue;
      s.t += dt;
      const tl = s.tl;
      if (s.t >= tl.end || game.mode === 'title' || (s.enemy && s.enemy.alive === false)) { this._off(s); continue; }
      // movement toward the predicted end position, finishing as the sweep completes
      const k = Math.min(1, s.t / tl.sweepEnd);
      const e = k * k * (3 - 2 * k);
      s.root.position.lerpVectors(s.start, s.end, e);
      // lean into the strike
      const strikeK = s.t < tl.strike ? s.t / tl.strike : 1;
      s.root.rotation.set(0.25 * strikeK * strikeK, s.yaw, 0);
      // fade: in 0.1 s, out over the last 0.3 s
      const fade = Math.min(1, s.t / 0.1) * Math.min(1, (tl.end - s.t) / 0.3);
      s.mat.opacity = GHOST_OPACITY * fade;
      // arc reveal during the ghost's active window
      const sw = s.t < tl.strike ? 0 : Math.min(1, (s.t - tl.strike) / Math.max(0.05, tl.sweepEnd - tl.strike));
      const segs = Math.round(s.arcLen * (s.t < tl.strike ? 0 : sw));
      // right-to-left sweeps grow from segment 0, mirrored sweeps grow from the far (left) end
      if (s.arcMirror) s.arc.geometry.setDrawRange((s.arcLen - segs) * 6, segs * 6);
      else s.arc.geometry.setDrawRange(0, segs * 6);
      s.arcMat.opacity = 0.3 * fade;
      // evade arrow
      if (s.arrow.visible) {
        const ex = s.enemy ? s.enemy.pos.x : s.end.x, ez = s.enemy ? s.enemy.pos.z : s.end.z;
        let dx = p.pos.x - ex, dz = p.pos.z - ez;
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        let ax, az;
        if (s.side === 'away') { ax = dx; az = dz; }
        else {
          // enemy right = (-cos yaw, sin yaw); left = opposite
          const rx = -Math.cos(s.yaw), rz = Math.sin(s.yaw);
          const sgn = s.side === 'right' ? 1 : -1;
          ax = rx * sgn; az = rz * sgn;
        }
        s.arrow.position.set(p.pos.x + ax * 1.1, p.pos.y + 0.08, p.pos.z + az * 1.1);
        s.arrow.rotation.set(0, Math.atan2(ax, az), 0);
        s.arrowMat.opacity = 0.6 * fade;
      }
    }
  },

  onNewGame() { this._cancelAll(); this._pendingLine = false; },
  onLoad() { this._cancelAll(); this._pendingLine = false; this._ledger(); },
};
