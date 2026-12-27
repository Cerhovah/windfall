// 걸어서 얼마나 되는가(자유 탐험의 길 안내용 어림). 곧은 거리로는 벼랑 너머의 장소가 가깝게 보인다.
//
// 땅 높이 함수(world/heightfield.js)만 읽어 STEP m 눈금 위에서 플레이어 자리부터 모든 곳까지의 길이를 한 번에 잰다(다익스트라, 칸 나눔 대기열).
//   오르막: 걷는 규칙 그대로 blockSlopeDeg(55도)보다 가파르면 막히고, maxSlopeDeg(40도)부터는 느려지는 만큼 멀게 친다. 내리막은 막히지 않는다(활공한다).
//   깊은 물: 헤엄은 느리다(SWIM배). 건물·바위 같은 막는 덩어리는 보지 않는다: 어림이다.
// 표를 구워 두지 않으므로 장소나 지형이 바뀌어도 늘 지금 지도와 맞는다. 대신 한 프레임에 조금씩(tick의 ms) 나눠 잰다. 다 재기 전에는 null(모른다)을 준다.
//
// API: tick(dt, p, spots, points) 재기 · walk(px, pz, x, z) → m | Infinity(걸어서는 못 간다) | null(아직 모른다) · from(id, x, z) 빠른 이동 자리에서부터(같은 값)
//      closed: 지금 자리가 사방이 막힌 웅덩이인가 · flush(p, spots, points) 끝까지 재기(불러오는 동안, 검사) · reset()
import { height, isBaked, HALF } from '../world/heightfield.js';
import { VENTS } from '../data/pois.js';
import { TUNING } from '../player/tuning.js';

const STEP = 4, N = Math.floor((2 * HALF) / STEP) + 1, NONE = 65535, UNIT = 0.5; // 길이의 단위: 0.5 m
const SWIM = 2.7, DROP = 24;           // 헤엄(달리기의 1/2.7), 벼랑에서 뛰어내리는 품(단위)
const WATER = 1, BLOCK = 2, ONE = 16;  // 눈금 하나의 값: 물 · 오를 수 없다 · 오를 때의 배율 × 16
const RING = 128;                      // 한 걸음의 가장 큰 값보다 넉넉한 칸 수
export const WAY = {
  move: 60,      // 이만큼(m) 옮겨 가면 다시 잰다
  lost: 140,     // 잰 자리에서 이보다(m) 멀어지면 잰 값을 쓰지 않는다
  every: 3,      // 다시 재는 간격(초)
  slid: 10, soon: 12, // 조금(m) 옮겨 갔어도 이만큼(초) 지났으면 다시 잰다: 골짜기로 미끄러져 내려왔을 수 있다
  pocket: 45000, // 닿는 땅이 이보다(제곱미터) 좁으면 갇힌 자리로 본다(섬 전체는 2백만). 깊은목의 그릇이 3만쯤이다
  look: 2,       // 목적지 둘레 몇 눈금까지 보는가(장소가 구조물이나 벼랑 끝에 걸쳐 있을 때)
};
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
const idx = (v) => Math.max(1, Math.min(N - 2, Math.round((v + HALF) / STEP)));
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]].map(([a, b]) => ({ k: b * N + a, len: STEP * Math.hypot(a, b), u: Math.round((STEP * Math.hypot(a, b)) / UNIT) }));
const key = (x, z) => `${Math.round(x)},${Math.round(z)}`;

export class Wayfind {
  constructor() { this.H = null; this.D = null; this.at = null; this.closed = false; this.area = 0; this.tables = new Map(); this.reset(); }
  /** 재던 일만 그만둔다. 다 잰 표는 새 게임에도 그대로 쓴다: 지형은 바뀌지 않는다. */
  reset() { this.job = null; this._t = 0; this._age = 0; }
  _alloc() {
    this.H = new Float32Array(N * N); this.S = new Uint8Array(N * N);
    this.buf = [new Uint16Array(N * N), new Uint16Array(N * N)];
    this.B = Array.from({ length: RING }, () => []);
    const W = TUNING.walk;
    this.free = W.maxSlopeDeg; this.climb = W.climbSlopeDeg ?? W.maxSlopeDeg; this.block = (W.blockSlopeDeg ?? this.climb) - 0.5;
    this.cMul = W.climbMul ?? 0.5; this.bMul = W.blockMul ?? 0.2;
  }
  /** 눈금 하나의 높이와 오르막 값(처음 닿을 때 한 번만 잰다) */
  _node(k) {
    const i = k % N, x = i * STEP - HALF, z = ((k - i) / N) * STEP - HALF, h = height(x, z), e = 1.5;
    this.H[k] = h;
    if (h < -0.6) return (this.S[k] = WATER);
    const gx = (height(x + e, z) - height(x - e, z)) / (2 * e), gz = (height(x, z + e) - height(x, z - e)) / (2 * e);
    const deg = Math.atan(Math.sqrt(gx * gx + gz * gz)) * 57.29578;
    if (deg > this.block) return (this.S[k] = BLOCK);
    let m = 1;
    if (deg > this.climb) m = this.cMul + ((this.bMul - this.cMul) * (deg - this.climb)) / (this.block + 0.5 - this.climb);
    else if (deg > this.free) m = 1 + ((this.cMul - 1) * (deg - this.free)) / Math.max(1e-6, this.climb - this.free);
    return (this.S[k] = Math.min(255, Math.round(ONE / m)));
  }
  _start(x, z, id, points) {
    if (!this.H) this._alloc();
    const D = this.D === this.buf[0] ? this.buf[1] : this.buf[0];
    D.fill(NONE);
    for (const b of this.B) b.length = 0;
    const s = idx(z) * N + idx(x);
    if (!this.S[s]) this._node(s);
    D[s] = 0; this.B[0].push(s);
    this.job = { D, id, points, x, z, cur: 0, left: 1, n: 0 };
  }
  /** ms 동안 잰다. 다 쟀으면 true. */
  _run(ms) {
    const J = this.job, { D } = J, { H, S, B } = this, end = now() + ms;
    let n = 0;
    while (J.left > 0) {
      const b = B[J.cur % RING];
      while (b.length) {
        const k = b.pop();
        J.left--;
        if (D[k] !== J.cur) continue; // 더 짧은 길이 이미 있다
        J.n++;
        const h0 = H[k], wet = S[k] === WATER, i = k % N;
        if (i > 0 && i < N - 1 && k >= N && k < N * (N - 1)) for (let q = 0; q < 8; q++) {
          const e = NB[q], m = k + e.k;
          if (D[m] <= J.cur) continue;
          const s = S[m] || this._node(m);
          let c = e.u;
          if (s === WATER) c = Math.round(c * SWIM);
          else {
            const dh = H[m] - (h0 > 0 ? h0 : 0);
            if (dh > -0.05 * e.len) { if (s === BLOCK) continue; c = (c * s) >> 4; } else if (dh < -2.6 * e.len) c += DROP;
            if (wet) c = Math.max(c, Math.round(e.u * 2));
          }
          const d = J.cur + c;
          if (d < D[m] && d < NONE) { D[m] = d; B[d % RING].push(m); J.left++; }
        }
        if ((++n & 15) === 0 && now() > end) return false;
      }
      J.cur++;
    }
    return true;
  }
  _finish() {
    const J = this.job, p = J.points || [];
    this.job = null;
    if (J.id != null) { this.tables.set(J.id, new Map(p.map((q) => [key(q.x, q.z), this._read(J.D, q.x, q.z)]))); return; }
    this.D = J.D; this.at = { x: J.x, z: J.z }; this.area = J.n * STEP * STEP;
    // 솟는 바람이 있는 웅덩이는 갇힌 곳이 아니다
    this.closed = this.area < WAY.pocket && !VENTS.some((v) => J.D[idx(v.z) * N + idx(v.x)] < NONE);
  }
  _read(D, x, z) {
    const i = idx(x), j = idx(z), r = WAY.look;
    let best = NONE;
    for (let b = -r; b <= r; b++) for (let a = -r; a <= r; a++) { const u = i + a, v = j + b; if (u < 0 || v < 0 || u >= N || v >= N) continue; const d = D[v * N + u]; if (d < best) best = d; }
    return best === NONE ? Infinity : best * UNIT;
  }
  /** 다음에 잴 것: 플레이어 자리(많이 옮겨 갔을 때), 아니면 아직 표가 없는 빠른 이동 자리 */
  _next(p, spots, points) {
    if (!isBaked()) return false; // 땅이 아직 없다
    const off = p ? (this.at ? Math.hypot(p.x - this.at.x, p.z - this.at.z) : Infinity) : 0;
    if (off > WAY.move || (off > WAY.slid && this._age > WAY.soon)) {
      if (this._t > 0 && off < WAY.lost) return false;
      this._t = WAY.every; this._age = 0;
      this._start(p.x, p.z, null, null);
      return true;
    }
    const s = spots?.find((q) => !this.tables.has(q.id));
    if (s) this._start(s.x, s.z, s.id, points);
    return !!s;
  }
  /** p: 플레이어 자리(공중에 있으면 null), spots: 켜진 빠른 이동 자리 [{id, x, z}], points: 그 자리들에서부터 잴 곳 [{x, z}] */
  tick(dt, p, spots, points, ms = 1.2) {
    this._t -= dt; this._age += dt;
    if (!this.job && !this._next(p, spots, points)) return;
    if (this._run(ms)) this._finish();
  }
  flush(p, spots, points) { this._t = 0; let n = 0; while ((this.job || this._next(p, spots, points)) && n++ < 64) { this._run(1e9); this._finish(); this._t = 0; } }
  /** 지금 자리 (px, pz)에서 (x, z)까지. 잰 자리에서 조금 옮겨 왔으면 돌아가는 몫은 그대로 두고 곧은 거리만 고친다. */
  walk(px, pz, x, z) {
    if (!this.D || !this.at) return null;
    const off = Math.hypot(px - this.at.x, pz - this.at.z);
    if (off > WAY.lost) return null; // 멀리 옮겨 왔다: 새로 잴 때까지 모른다
    const d = this._read(this.D, x, z);
    if (d === Infinity) return d;
    const s = Math.hypot(px - x, pz - z);
    return Math.max(s, s + d - Math.hypot(this.at.x - x, this.at.z - z));
  }
  from(id, x, z) { const d = this.tables.get(id)?.get(key(x, z)); return d === undefined ? null : d; }
  /** (x, z)까지 가장 짧은 빠른 이동 자리 {spot, d, all}. all: 모든 자리의 표가 있다. */
  best(spots, x, z) {
    const k = key(x, z);
    let spot = null, d = Infinity, all = true;
    for (const q of spots) { const f = this.tables.get(q.id)?.get(k); if (f === undefined) all = false; else if (f < d) { d = f; spot = q; } }
    return { spot, d, all };
  }
}
