// 적 투사체(자유 탐험 전용): 사냥꾼의 투척, 게의 침, 숨은 우두머리의 사슬.
// 주인은 systems/enemies.js다(systems/index.js에 따로 넣지 않는다). 이 파일은 날아가는 것과 그리는 것만 맡고,
// 피해·튕겨내기·끌어당기기는 enemies가 준 콜백(cb)으로 넘긴다.
// 인스턴스 24개, 드로콜 하나. 사슬 고리와 바닥 고리 점도 같은 메시의 남은 자리를 쓴다.
// 재질은 적의 것(aFx: 붉은 결, 섬광, 소멸, 허연 기운)을 함께 쓰므로 새 셰이더 프로그램이 생기지 않는다.
import * as THREE from 'three';
import { segClear } from './steer.js';

export const SHOT_MAX = 24;
const STEP = 0.25;        // 한 번에 나아가는 최대 거리(m): 얇은 벽과 몸을 건너뛰지 않게
const PLAYER_R = 0.4;
const TAU = Math.PI * 2;
/** 모양: [가로, 세로, 길이], wash(허연 정도), spin(초당 회전) */
const LOOK = {
  iron: { s: [0.07, 0.07, 0.3], wash: 0, spin: 16 },
  brine: { s: [0.2, 0.17, 0.24], wash: 1, spin: 5 },
  chain: { s: [0.1, 0.1, 0.34], wash: 0, spin: 0 },
};
const LINK = [0.045, 0.045, 0.15];

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = new THREE.Vector3();
const Z = new THREE.Vector3(0, 0, 1);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class ShotPool {
  constructor(scene, mat, max = SHOT_MAX) {
    const g = new THREE.IcosahedronGeometry(1, 0);
    g.deleteAttribute('uv');
    const n = g.attributes.position.count, col = new Float32Array(n * 3), c = new THREE.Color('#8d8577');
    for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.fx = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.fx.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aFx', this.fx);
    this.mesh = new THREE.InstancedMesh(g, mat, max);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.visible = false; this.mesh.frustumCulled = false;
    this.mesh.name = 'enemy.shots';
    scene?.add(this.mesh);
    this.max = max; this.n = 0;
    this.items = Array.from({ length: max }, () => new THREE.Vector3()).map((pos) => ({
      alive: false, p: pos, pos, // pos: 소리 재생(_snd)이 적과 같은 이름으로 읽는다
      v: new THREE.Vector3(), g: 0, t: 0, life: 0, r: 0.2, speed: 0, dmg: 0,
      a: null, owner: null, ownerId: null, kind: null, name: '', look: 'iron', back: false, spent: false, flashed: false, flash: 0, roll: 0,
    }));
  }

  /** 하나 쏜다. o: {owner, a, dmg, x, y, z, vx, vy, vz, g, r, life, look, flashed}. 자리가 없으면 null. */
  spawn(o) {
    for (const it of this.items) {
      if (it.alive) continue;
      it.alive = true; it.t = 0; it.back = false; it.spent = false; it.flashed = !!o.flashed; it.flash = 0; it.roll = 0;
      it.p.set(o.x, o.y, o.z); it.v.set(o.vx, o.vy, o.vz); it.speed = it.v.length();
      it.g = o.g || 0; it.r = o.r ?? 0.2; it.life = o.life ?? 3; it.look = LOOK[o.look] ? o.look : 'iron';
      it.a = o.a; it.dmg = o.dmg || 0; it.owner = o.owner; it.ownerId = o.owner?.id ?? null; it.kind = o.owner?.kind ?? null; it.name = o.owner?.name ?? '';
      return it;
    }
    return null;
  }
  /** 쏜 적이 아직 그 적인가(풀에서 다른 적으로 다시 쓰이면 주인이 아니다) */
  ownerOf(it) { const e = it.owner; return e && e.alive && e.inUse && e.id === it.ownerId ? e : null; }
  /** 아직 플레이어 쪽으로 날아가는 것의 수 */
  get live() { let n = 0; for (const it of this.items) if (it.alive && !it.back && !it.spent) n++; return n; }
  clear(owner = null) { for (const it of this.items) if (!owner || it.owner === owner) { it.alive = false; it.owner = null; } }

  /** 튕겨냈다: 주인에게 되돌아간다. 주인이 없으면 온 길로 날아간다. */
  reflect(it) {
    const e = this.ownerOf(it), sp = Math.max(12, it.speed * 1.4);
    it.back = true; it.spent = true; it.g = 0; it.t = 0; it.life = 2.5; it.flash = 1; it.speed = sp;
    if (e) _a.set(e.pos.x - it.p.x, e.pos.y + e.height * 0.6 - it.p.y, e.pos.z - it.p.z); else _a.copy(it.v).negate();
    it.v.copy(_a.normalize()).multiplyScalar(sp);
  }

  /**
   * cb: {hit(it) → 맞은 결과, wall(it), owner(it, e), flash(it)}. lead: 접촉 몇 초 전에 번쩍이는가.
   * 섬광 규칙은 근접 공격과 같다: 흰 섬광은 예상 접촉 0.40초 전. 날아가는 동안에는 투사체 자신이 번쩍인다.
   */
  update(dt, physics, player, playing, lead, cb) {
    for (const it of this.items) {
      if (!it.alive) continue;
      it.t += dt; it.life -= dt; it.roll += LOOK[it.look].spin * dt;
      if (it.flash > 0) it.flash = Math.max(0, it.flash - dt * 3.5);
      if (it.life <= 0) { it.alive = false; continue; }
      const e = it.back ? this.ownerOf(it) : null;
      if (e) { _a.set(e.pos.x - it.p.x, e.pos.y + e.height * 0.6 - it.p.y, e.pos.z - it.p.z).normalize(); it.v.copy(_a).multiplyScalar(it.speed); }
      const n = Math.max(1, Math.ceil(it.v.length() * dt / STEP)), h = dt / n;
      for (let i = 0; i < n && it.alive; i++) {
        it.v.y -= it.g * h;
        const x = it.p.x + it.v.x * h, y = it.p.y + it.v.y * h, z = it.p.z + it.v.z * h;
        if (!segClear(physics, it.p.x, it.p.y, it.p.z, x, y, z, it.r * 0.5)) { it.alive = false; cb.wall?.(it); break; }
        it.p.set(x, y, z);
        if (e) {
          const dy = y - clamp(y, e.pos.y, e.pos.y + e.height), rr = e.radius + it.r + 0.2;
          if ((x - e.pos.x) ** 2 + (z - e.pos.z) ** 2 + dy * dy < rr * rr) { it.alive = false; cb.owner?.(it, e); }
          continue;
        }
        if (it.spent || !playing || !player) continue;
        const P = player.pos, dx = P.x - x, dy = clamp(y, P.y + 0.3, P.y + 1.4) - y, dz = P.z - z, rr = it.r + PLAYER_R;
        if (dx * dx + dy * dy + dz * dz < rr * rr) {
          const r = cb.hit?.(it);
          if (r === 'parry') { if (!it.a?.pull) this.reflect(it); else it.alive = false; }
          else if (r === 'dodge' || r === 'ignored') it.spent = true; // 구르며 지나친 것은 그대로 날아간다
          else it.alive = false;
        }
      }
      if (it.alive && !it.flashed && !it.spent && playing && player && this.eta(it, player) <= lead) { it.flashed = true; it.flash = 1; cb.flash?.(it); }
    }
  }
  /** 플레이어에게 닿기까지 남은 시간(초). 빗나갈 것은 Infinity. */
  eta(it, player) {
    const P = player.pos, V = player.vel;
    const dx = P.x - it.p.x, dz = P.z - it.p.z, d = Math.sqrt(dx * dx + dz * dz);
    if (d < 1e-3) return 0;
    let vx = it.v.x, vz = it.v.z;
    if (V && player.state !== 'dodge') { vx -= V.x; vz -= V.z; }
    const c = (vx * dx + vz * dz) / d;
    if (c <= 0.5) return Infinity;
    const side = Math.abs(vx * dz - vz * dx) / Math.sqrt(vx * vx + vz * vz); // 지나치는 거리
    return side > 1.4 ? Infinity : Math.max(0, d - it.r - PLAYER_R) / c;
  }

  // ---------------------------------------------------------------- 그리기
  begin() {
    this.n = 0;
    for (const it of this.items) {
      if (!it.alive) continue;
      const L = LOOK[it.look];
      if (it.v.lengthSq() > 1e-4) _q.setFromUnitVectors(Z, _a.copy(it.v).normalize()); else _q.identity();
      if (L.spin) _q.multiply(_q2.setFromAxisAngle(_b.set(it.look === 'iron' ? 1 : 0.6, it.look === 'iron' ? 0 : 0.8, 0), it.roll % TAU));
      const k = it.look === 'brine' ? 1 + Math.sin(it.t * 17) * 0.12 : 1;
      this._put(it.p, _q, L.s[0] * k, L.s[1] / k, L.s[2], 0, Math.max(0.1, it.flash), L.wash);
    }
  }
  _put(p, q, sx, sy, sz, red, flash, wash) {
    if (this.n >= this.max) return false;
    _m.compose(p, q, _s.set(sx, sy, sz));
    this.mesh.setMatrixAt(this.n, _m);
    this.fx.setXYZW(this.n, red, flash, 0, wash);
    this.n++;
    return true;
  }
  /** a에서 b까지 사슬 고리를 늘어놓는다(남은 자리 안에서) */
  chain(ax, ay, az, bx, by, bz, max = 12) {
    _b.set(bx - ax, by - ay, bz - az);
    const len = _b.length(); if (len < 0.2) return;
    const k = Math.min(max, this.max - this.n, Math.max(2, Math.ceil(len / 0.5)));
    _q.setFromUnitVectors(Z, _a.copy(_b).divideScalar(len));
    for (let i = 0; i < k; i++) { const t = (i + 0.5) / k; this._put(_a.set(ax + _b.x * t, ay + _b.y * t - Math.sin(t * Math.PI) * 0.12, az + _b.z * t), _q, LINK[0], LINK[1], Math.max(LINK[2], len / k * 0.42), 0, 0.06, 0); }
  }
  /** 반지름 r의 바닥 고리: 땅을 따라 누운 붉은 토막들. ground(x, z) → 바닥 높이. k 0~1: 차오르는 정도 */
  ring(x, z, r, k, ground, dots = 16) {
    const n = Math.min(dots, this.max - this.n), h = (Math.PI / dots) * 0.72, w = 0.06 + 0.07 * k;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU, ax = x + Math.sin(a - h) * r, az = z + Math.cos(a - h) * r, bx = x + Math.sin(a + h) * r, bz = z + Math.cos(a + h) * r;
      const ay = ground(ax, az), by = ground(bx, bz);
      _b.set(bx - ax, by - ay, bz - az);
      const len = _b.length() || 1;
      _q.setFromUnitVectors(Z, _b.divideScalar(len));
      this._put(_a.set((ax + bx) / 2, Math.max((ay + by) / 2, ground(x + Math.sin(a) * r, z + Math.cos(a) * r)) + 0.06, (az + bz) / 2), _q, w, 0.05, len / 2, 1.65, 0, 0);
    }
  }
  end() {
    const m = this.mesh;
    m.count = this.n; m.visible = this.n > 0;
    if (this.n) { m.instanceMatrix.needsUpdate = true; this.fx.needsUpdate = true; }
  }
  hide() { this.mesh.visible = false; this.mesh.count = 0; }
}
