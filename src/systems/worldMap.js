// 세계 지도(자유 탐험): 한 번 그려 두는 지형 그림, 가 본 곳만 드러나는 안개, 직접 찍는 표식.
// screens.js(지도 탭)와 hud.js(나침반 표식)가 함께 쓴다. 시스템 목록에는 올리지 않고 screens가 들고 있다(game.sys.screens.map).
//
// 저장: state.mapSeen = 64×64칸(칸당 32 m) 비트를 base64로 적은 문자열, state.waypoint = {x, z} | null.
// 드러나는 규칙: 걸어 다니면 120 m, 활공 중에는 170 m. 전망 지점을 둘러보면 320 m, 쉼터를 발견하면 110 m.
// 다른 담당의 조회 함수(game.sys.pois.list / typeInfo / regionSummary, game.sys.progress.regionLevelRange)는 있을 때만 쓴다.
import { macroData, regionWeights, regionAt, owRoads, HALF, WORLD_SIZE } from '../world/heightfield.js';
import { REGIONS, PLACES } from '../data/regions.js';
import { BEACONS } from '../data/landmarks.js';
import { BOSSES } from '../data/bosses.js';

export const FOG_N = 64;
export const FOG_CELL = WORLD_SIZE / FOG_N; // 32 m
const BYTES = (FOG_N * FOG_N) >> 3;
const HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';

export const REVEAL = { walk: 120, glide: 170, vista: 320, rest: 110, poi: 70 };
export const MAP_VILLAGES = [
  { id: 'binul', name: '빈울', x: PLACES.binul.x, z: PLACES.binul.z },
  { id: 'yeommak', name: '염막', x: PLACES.yeommak.x, z: PLACES.yeommak.z },
  { id: 'soeul', name: '쇠울음 광산촌', x: PLACES.soeul.x, z: PLACES.soeul.z },
  { id: 'iki', name: '이끼사원', x: PLACES.iki.x, z: PLACES.iki.z },
  { id: 'bingmak', name: '빙막', x: PLACES.bingmak.x, z: PLACES.bingmak.z },
];
/** 지역 보스 자리(깊은목의 마지막 보스는 구덩이 입구에 표시한다). */
export const MAP_BOSSES = Object.values(BOSSES).filter((B) => B.arena).map((B) => ({
  id: B.id, name: B.short || B.name, full: B.name, x: B.arena.interior ? 0 : B.arena.x, z: B.arena.interior ? 0 : B.arena.z, deep: !!B.arena.interior,
}));

/** 나침반의 '?': 이 거리 사이(m)의 모르는 장소를 가까운 순서로 UNK_MAX 곳. 권장 레벨이 UNK_HARD 이상 높으면 붉은색. */
export const UNK_NEAR = 20, UNK_FAR = 250, UNK_MAX = 4, UNK_HARD = 5;

const unkHard = (level, L) => Number.isFinite(level) && level - L >= UNK_HARD;
const unkColor = (level, L) => (unkHard(level, L) ? '#e0523f' : '#c9c3b8');

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const hex3 = (hex) => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// ------------------------------------------------------------------ bits <-> base64 (works in node tests too)
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
export function encodeBits(u8) {
  let out = '';
  for (let i = 0; i < u8.length; i += 3) {
    const a = u8[i], b = u8[i + 1] ?? 0, c = u8[i + 2] ?? 0;
    out += B64[a >> 2] + B64[((a & 3) << 4) | (b >> 4)] + (i + 1 < u8.length ? B64[((b & 15) << 2) | (c >> 6)] : '=') + (i + 2 < u8.length ? B64[c & 63] : '=');
  }
  return out;
}
export function decodeBits(str, n = BYTES) {
  const u8 = new Uint8Array(n);
  if (typeof str !== 'string' || !str) return u8;
  let acc = 0, bits = 0, o = 0;
  for (let i = 0; i < str.length && o < n; i++) {
    const v = B64.indexOf(str[i]);
    if (v < 0) continue;
    acc = (acc << 6) | v; bits += 6;
    if (bits >= 8) { bits -= 8; u8[o++] = (acc >> bits) & 255; }
  }
  return u8;
}

export class WorldMap {
  constructor(game) {
    this.game = game;
    this.bits = new Uint8Array(BYTES);
    this._owner = null;      // 이 비트가 어느 state의 것인지
    this._dirty = false;     // state.mapSeen에 아직 안 적은 변화
    this.version = 0;        // 안개가 바뀔 때마다 오른다(그림 다시 그리기 판단용)
    this._t = 0; this._saveT = 0; this._navT = 0;
    this._nav = [];
    this._cellRegion = null;
    this._base = null; this._fogCv = null; this._fogVer = -1;
    const ev = game.events;
    if (ev?.on) {
      ev.on('poi:discover', (p) => this._onPoi(p, false));
      ev.on('poi:clear', (p) => this._onPoi(p, true));
      ev.on('rest:discover', (p) => { const s = this._site(p?.site); if (s) this.reveal(s.x, s.z, REVEAL.rest); });
      ev.on('fasttravel', () => { this._t = 0; });
    }
  }

  // ---------------------------------------------------------------- 안개
  _sync() {
    const st = this.game.state;
    if (!st) return this.bits;
    if (this._owner !== st) {
      this._owner = st;
      this.bits = decodeBits(st.mapSeen, BYTES);
      this._dirty = false; this.version++; this._navT = 0;
      if (st.waypoint && !(Number.isFinite(st.waypoint.x) && Number.isFinite(st.waypoint.z))) st.waypoint = null;
    }
    return this.bits;
  }
  _flush() {
    if (!this._dirty || !this._owner) return;
    this._owner.mapSeen = encodeBits(this.bits);
    this._dirty = false;
  }
  cellOf(x, z) { return [clamp(Math.floor((x + HALF) / FOG_CELL), 0, FOG_N - 1), clamp(Math.floor((z + HALF) / FOG_CELL), 0, FOG_N - 1)]; }
  seenCell(i, j) { const k = j * FOG_N + i; return !!(this.bits[k >> 3] & (1 << (k & 7))); }
  seenAt(x, z) { this._sync(); const [i, j] = this.cellOf(x, z); return this.seenCell(i, j); }
  /** (x,z) 둘레 r m 안의 칸을 드러낸다. 새로 드러난 칸 수를 돌려준다. */
  reveal(x, z, r) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return 0;
    this._sync();
    const i0 = clamp(Math.floor((x - r + HALF) / FOG_CELL), 0, FOG_N - 1), i1 = clamp(Math.floor((x + r + HALF) / FOG_CELL), 0, FOG_N - 1);
    const j0 = clamp(Math.floor((z - r + HALF) / FOG_CELL), 0, FOG_N - 1), j1 = clamp(Math.floor((z + r + HALF) / FOG_CELL), 0, FOG_N - 1);
    const rr = (r + FOG_CELL * 0.35) * (r + FOG_CELL * 0.35);
    let n = 0;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cx = -HALF + (i + 0.5) * FOG_CELL - x, cz = -HALF + (j + 0.5) * FOG_CELL - z;
      if (cx * cx + cz * cz > rr) continue;
      const k = j * FOG_N + i, m = 1 << (k & 7);
      if (!(this.bits[k >> 3] & m)) { this.bits[k >> 3] |= m; n++; }
    }
    if (n) { this._dirty = true; this.version++; }
    return n;
  }
  /** 드러난 칸의 비율(0..1): 땅이 있는 칸만 센다. */
  explored() {
    this._sync();
    const R = this._regions();
    let land = 0, seen = 0;
    for (let k = 0; k < FOG_N * FOG_N; k++) { if (R[k] === 255) continue; land++; if (this.bits[k >> 3] & (1 << (k & 7))) seen++; }
    return land ? seen / land : 0;
  }
  /** 칸마다 지역 번호(바다는 255). 한 번만 만든다. */
  _regions() {
    if (this._cellRegion) return this._cellRegion;
    const R = new Uint8Array(FOG_N * FOG_N);
    const { data, N } = macroData();
    for (let j = 0; j < FOG_N; j++) for (let i = 0; i < FOG_N; i++) {
      const x = -HALF + (i + 0.5) * FOG_CELL, z = -HALF + (j + 0.5) * FOG_CELL;
      const gi = clamp(Math.round(((x + HALF) / WORLD_SIZE) * (N - 1)), 0, N - 1), gj = clamp(Math.round(((z + HALF) / WORLD_SIZE) * (N - 1)), 0, N - 1);
      R[j * FOG_N + i] = data[gj * N + gi] < 0.5 ? 255 : regionAt(x, z);
    }
    return (this._cellRegion = R);
  }
  /** 그 지역에서 드러난 칸 수(처음 들어선 지역인지 판단할 때 쓴다). */
  regionSeen(id) {
    this._sync();
    const R = this._regions();
    let n = 0;
    for (let k = 0; k < R.length; k++) if (R[k] === id && (this.bits[k >> 3] & (1 << (k & 7)))) n++;
    return n;
  }

  _site(id) { try { return (this.game.sys.restSites?.mapPoints?.() || []).find((s) => s.id === id) || null; } catch (_) { return null; } }
  /** 탐험 장소는 자유 탐험에서만 지도에 나온다(이야기 모드에서는 장소 층이 꺼져 있다). */
  _poiList() { try { if (this.game.state?.mode !== 'open') return []; const l = this.game.sys.pois?.list?.(); return Array.isArray(l) ? l : []; } catch (_) { return []; } }
  _onPoi(p, cleared) {
    if (!p) return;
    const P = this._poiList().find((x) => x.id === p.id);
    if (!P) return;
    // 전망 지점: 둘러보면(끝내면) 넓게 드러난다. 다른 장소는 발견한 자리 둘레만.
    this.reveal(P.x, P.z, P.type === 'vista' && cleared ? REVEAL.vista : P.type === 'vista' ? REVEAL.walk : REVEAL.poi);
    this._navT = 0;
  }

  /** screens.update가 매 프레임 부른다. 0.4초마다 플레이어 둘레를 드러내고, 바뀐 안개는 2초 안에 state에 적는다. */
  tick(dt) {
    const g = this.game;
    if (g.mode !== 'play' && g.mode !== 'cutscene') return;
    this._sync();
    this._t -= dt;
    if (this._t <= 0) {
      this._t = 0.4;
      const p = g.player;
      if (p?.pos && !g.interior && !g.physics?.interior) this.reveal(p.pos.x, p.pos.z, p.state === 'glide' ? REVEAL.glide : REVEAL.walk);
    }
    if (this._dirty) { this._saveT += dt; if (this._saveT > 2) { this._saveT = 0; this._flush(); } }
  }
  /** 저장 직전(onSave)과 화면을 열 때 부른다. */
  commit() { this._sync(); this._flush(); }

  // ---------------------------------------------------------------- 직접 찍는 표식
  get waypoint() { this._sync(); const w = this.game.state?.waypoint; return w && Number.isFinite(w.x) && Number.isFinite(w.z) ? w : null; }
  setWaypoint(x, z) {
    this._sync();
    if (!this.game.state) return;
    this.game.state.waypoint = Number.isFinite(x) && Number.isFinite(z) ? { x: Math.round(clamp(x, -HALF, HALF)), z: Math.round(clamp(z, -HALF, HALF)) } : null;
    this._navT = 0;
    this.game.events?.emit?.('map:waypoint', { waypoint: this.game.state.waypoint });
  }

  // ---------------------------------------------------------------- 지도에 올릴 것들
  restSites() {
    let src = null;
    try { src = this.game.sys.restSites?.mapPoints?.() || null; } catch (_) { src = null; }
    if (!Array.isArray(src)) return [];
    return src.filter((s) => Number.isFinite(s.x) && Number.isFinite(s.z) && !s.interior)
      .map((s) => ({ id: s.id, name: s.name || s.id, kind: s.kind === 'hearth' ? 'hearth' : 'lamp', x: s.x, z: s.z, found: !!(s.visited || s.unlocked), last: !!s.last }));
  }
  /** 지도의 장소. 둘러본 땅(안개가 걷힌 칸)에 있는데 아직 발견하지 않은 곳은 나침반처럼 '?'로만 알린다: 종류와 보상은 숨기고, 권장 레벨은 색만이 아니라 말풍선 글로도 나온다. 버거운 곳은 이름에도 적고 뒤로 보낸다: 범례는 종류마다 처음 나온 곳의 색과 이름을 쓰므로, 여느 '?'가 있으면 그것이 범례에 오른다. */
  pois() {
    const P = this.game.sys.pois, L = this.game.state?.ripen || 1;
    return this._poiList().filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.z)).map((p) => {
      if (!p.discovered && this.seenAt(p.x, p.z)) {
        const hard = unkHard(p.level, L);
        return { id: '?' + p.id, type: 'unknown', hard, name: '?', x: p.x, z: p.z, region: p.region, level: p.level, found: true, cleared: false, glide: false, label: hard ? '모르는 장소(버거움)' : '모르는 장소', icon: '?', color: unkColor(p.level, L), hint: '' };
      }
      let T = null;
      try { T = P?.typeInfo?.(p.type) || null; } catch (_) { T = null; }
      return { id: p.id, type: p.type, name: p.name || '', x: p.x, z: p.z, region: p.region, level: p.level, found: !!p.discovered, cleared: !!p.cleared, glide: !!p.glide,
        label: T?.label || '장소', icon: T?.icon || '◆', color: T?.color || '#c9c3b8', hint: T?.hint || '' };
    }).sort((a, b) => (a.hard ? 1 : 0) - (b.hard ? 1 : 0));
  }
  bosses() {
    const pr = this.game.sys.progress;
    return MAP_BOSSES.map((B) => {
      let down = false;
      try { down = !!pr?.bossDown?.(B.id); } catch (_) { down = false; }
      // 자유 탐험: 평범한 이름과 권장 레벨, 옮긴 자리(data/bosses.js open)
      const O = this.game.state?.mode === 'open' ? BOSSES[B.id]?.open : null;
      const x = O?.arena && !B.deep ? O.arena.x : B.x, z = O?.arena && !B.deep ? O.arena.z : B.z;
      return { ...B, x, z, name: O?.name || B.name, full: O ? `${O.name} · 권장 레벨 ${O.level}` : B.full, down, found: down || this.seenAt(x, z) };
    });
  }
  beacons() {
    const g = this.game;
    return BEACONS.map((b) => ({ n: b.n, name: b.name, x: b.x, z: b.z, lit: !!(g.flag?.('beacon.' + b.n) || g.flag?.('bell.' + b.n)), found: this.seenAt(b.x, b.z) }));
  }
  villages() { return MAP_VILLAGES.map((v) => ({ ...v, found: this.seenAt(v.x, v.z) })); }
  /** 지역 요약: 권장 레벨, 발견·완료 수, 가 본 비율. */
  regionRows() {
    const g = this.game;
    this._sync();
    const R = this._regions();
    const land = new Array(REGIONS.length).fill(0), seen = new Array(REGIONS.length).fill(0);
    for (let k = 0; k < R.length; k++) { const r = R[k]; if (r === 255) continue; land[r]++; if (this.bits[k >> 3] & (1 << (k & 7))) seen[r]++; }
    return REGIONS.map((Rg) => {
      let lv = null, sum = null;
      try { lv = g.sys.progress?.regionLevelRange?.(Rg.id) || null; } catch (_) { lv = null; }
      try { if (!lv) { const one = g.sys.progress?.regionLevel?.(Rg.id); if (Number.isFinite(one)) lv = [one, one + 4]; } } catch (_) { /* optional */ }
      try { sum = g.state?.mode === 'open' ? g.sys.pois?.regionSummary?.(Rg.id) || null : null; } catch (_) { sum = null; }
      if (!lv && sum?.level) lv = sum.level;
      return { id: Rg.id, name: Rg.name, color: Rg.palette.high, center: Rg.center, level: lv, sum, seen: land[Rg.id] ? seen[Rg.id] / land[Rg.id] : 0, known: seen[Rg.id] > 0 };
    });
  }

  /**
   * 나침반에 올릴 표식(0.5초마다 다시 고른다): 직접 찍은 표식, 발견한 쉼터(가까운 것 셋), 250 m 안의 아직 발견하지 않은 장소('?', 가까운 것 넷).
   * [{id, x, z, icon, color, cls, name}]
   */
  navMarkers(dt = 0) {
    this._navT -= dt;
    if (this._navT > 0) return this._nav;
    this._navT = 0.5;
    const g = this.game, p = g.player?.pos, out = [];
    if (!p || g.interior || g.physics?.interior) return (this._nav = out);
    const w = this.waypoint;
    if (w) out.push({ id: 'wp', x: w.x, z: w.z, icon: '▼', color: '#ffd27a', cls: 'wp', name: '표식' });
    const rests = this.restSites().filter((s) => s.found).map((s) => ({ s, d: Math.hypot(s.x - p.x, s.z - p.z) })).filter((o) => o.d > 12 && o.d < 700).sort((a, b) => a.d - b.d).slice(0, 3);
    for (const { s } of rests) out.push({ id: 'rest:' + s.id, x: s.x, z: s.z, icon: s.kind === 'hearth' ? '●' : '◆', color: s.kind === 'hearth' ? '#ff9a4a' : '#cfe3ff', cls: 'rest', name: s.name });
    // 아직 모르는 장소 '?': 가까운 것 넷. 이름 대신 권장 레벨을 적고, 지금 레벨보다 5 이상 높으면 붉게 칠한다.
    const L = g.state?.ripen || 1;
    const unk = [];
    for (const P of this._poiList()) {
      if (!P || P.discovered || !Number.isFinite(P.x)) continue;
      const d = Math.hypot(P.x - p.x, P.z - p.z);
      if (d <= UNK_FAR && d >= UNK_NEAR) unk.push({ P, d });
    }
    unk.sort((a, b) => a.d - b.d);
    for (const { P } of unk.slice(0, UNK_MAX)) {
      const lv = Number.isFinite(P.level) ? P.level : null;
      out.push({ id: 'poi:' + P.id, x: P.x, z: P.z, icon: '?', color: unkColor(lv, L), cls: 'unk', name: lv != null ? `권장 레벨 ${lv}` : '' });
    }
    return (this._nav = out);
  }

  // ---------------------------------------------------------------- 그림
  /** 지형 그림(높이 음영 + 지역 색 + 물 + 길). 한 번 그려 두고 다시 쓴다. */
  baseCanvas() {
    if (this._base || !HAS_DOM) return this._base;
    const { data, N } = macroData();
    const S = 768;
    const cv = document.createElement('canvas');
    cv.width = S; cv.height = S;
    const ctx = cv.getContext('2d');
    const img = ctx.createImageData(S, S);
    const d = img.data;
    const H = (u, v) => {
      // bilinear sample of the macro grid at map pixel (u, v)
      const fx = clamp((u / (S - 1)) * (N - 1), 0, N - 1.001), fz = clamp((v / (S - 1)) * (N - 1), 0, N - 1.001);
      const i = fx | 0, j = fz | 0, tx = fx - i, tz = fz - j, o = j * N + i;
      return (data[o] * (1 - tx) + data[o + 1] * tx) * (1 - tz) + (data[o + N] * (1 - tx) + data[o + N + 1] * tx) * tz;
    };
    const PAL = REGIONS.map((R) => ({ low: hex3(R.palette.low), high: hex3(R.palette.high), rock: hex3(R.palette.rock) }));
    const SAND = [196, 188, 160], SHALLOW = [70, 104, 116], DEEP = [30, 46, 58], SNOW = [226, 230, 236], INK = [34, 30, 26];
    let seed = 91;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const wCache = new Float32Array(6);
    for (let v = 0; v < S; v++) {
      for (let u = 0; u < S; u++) {
        const hh = H(u, v), hl = H(u - 1, v), hr = H(u + 1, v), hu = H(u, v - 1), hd = H(u, v + 1);
        let c;
        if (hh < 0) {
          c = mix3(SHALLOW, DEEP, clamp(-hh / 22, 0, 1));
          if (hh > -1.2) c = mix3(c, [150, 170, 170], 0.45); // 물가
        } else {
          const x = -HALF + (u / (S - 1)) * WORLD_SIZE, z = -HALF + (v / (S - 1)) * WORLD_SIZE;
          // region weights are smooth: sample every 4th pixel
          if ((u & 3) === 0) { const w = regionWeights(x, z); for (let k = 0; k < 6; k++) wCache[k] = w[k] || 0; }
          let lo = [0, 0, 0], hi = [0, 0, 0], rk = [0, 0, 0], ws = 0;
          for (let k = 0; k < 6; k++) { const w = wCache[k]; if (w < 0.01) continue; ws += w; for (let q = 0; q < 3; q++) { lo[q] += PAL[k].low[q] * w; hi[q] += PAL[k].high[q] * w; rk[q] += PAL[k].rock[q] * w; } }
          if (ws > 0) for (let q = 0; q < 3; q++) { lo[q] /= ws; hi[q] /= ws; rk[q] /= ws; }
          c = mix3(lo, hi, clamp(hh / 260, 0, 1));
          c = [c[0] * 1.22 + 10, c[1] * 1.22 + 10, c[2] * 1.22 + 10]; // 종이 위 그림처럼 조금 밝게
          const slope = (Math.abs(hr - hl) + Math.abs(hd - hu)) * (S / WORLD_SIZE) * 0.5;
          if (slope > 0.55) c = mix3(c, rk, clamp((slope - 0.55) * 0.9, 0, 0.65));
          if (hh < 2.6) c = mix3(c, SAND, clamp((2.6 - hh) / 2.6, 0, 0.8));
          if (wCache[4] > 0.3 && hh > 300) c = mix3(c, SNOW, clamp((hh - 300) / 70, 0, 0.8) * wCache[4]);
          const shade = clamp(1 + ((hl - hr) + (hu - hd)) * 0.05 * (S / 768), 0.5, 1.45); // 북서쪽에서 비추는 빛
          c = [c[0] * shade, c[1] * shade, c[2] * shade];
          const b = Math.floor(hh / 50);
          if (b > 0 && (b !== Math.floor(hr / 50) || b !== Math.floor(hd / 50))) c = mix3(c, INK, 0.22); // 등고선
        }
        if ((hh >= 0) !== (hr >= 0) || (hh >= 0) !== (hd >= 0)) c = mix3(c, INK, 0.55); // 해안선
        const n = (rnd() - 0.5) * 6, o = (v * S + u) * 4;
        d[o] = c[0] + n; d[o + 1] = c[1] + n; d[o + 2] = c[2] + n; d[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // 길
    let roads = [];
    try { roads = owRoads() || []; } catch (_) { roads = []; }
    const px = (x) => ((x + HALF) / WORLD_SIZE) * S;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const pass of [0, 1]) {
      ctx.strokeStyle = pass ? 'rgba(232,220,188,.9)' : 'rgba(40,32,24,.55)';
      ctx.lineWidth = pass ? 1.6 : 3.4;
      ctx.setLineDash(pass ? [5, 3] : []);
      for (const R of roads) {
        const P = R.path || R.pts || [];
        if (P.length < 2) continue;
        ctx.beginPath();
        P.forEach((q, i) => (i ? ctx.lineTo(px(q[0]), px(q[1])) : ctx.moveTo(px(q[0]), px(q[1]))));
        ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    this._base = cv;
    return cv;
  }

  /** 안개 그림(64×64, 드러난 칸은 투명). 안개가 바뀔 때만 다시 만든다. */
  fogCanvas() {
    if (!HAS_DOM) return null;
    this._sync();
    if (!this._fogCv) { this._fogCv = document.createElement('canvas'); this._fogCv.width = FOG_N; this._fogCv.height = FOG_N; }
    if (this._fogVer === this.version) return this._fogCv;
    this._fogVer = this.version;
    const ctx = this._fogCv.getContext('2d');
    const img = ctx.createImageData(FOG_N, FOG_N);
    const d = img.data;
    for (let k = 0; k < FOG_N * FOG_N; k++) {
      const seen = this.bits[k >> 3] & (1 << (k & 7));
      d[k * 4] = 20; d[k * 4 + 1] = 21; d[k * 4 + 2] = 26; d[k * 4 + 3] = seen ? 0 : 255;
    }
    ctx.putImageData(img, 0, 0);
    return this._fogCv;
  }

  /**
   * 보이는 부분을 화면 캔버스에 그린다. view: {cx, cz(가운데 월드 좌표), zoom(1 = 섬 전체)}.
   * 지형 그림 → 안개(부드러운 가장자리) 순서. 표식은 screens가 DOM으로 올린다.
   */
  draw(cv, view) {
    const ctx = cv.getContext('2d');
    const W = cv.width, base = this.baseCanvas(), fog = this.fogCanvas();
    ctx.fillStyle = '#14151a'; ctx.fillRect(0, 0, W, W);
    if (!base) return;
    const span = WORLD_SIZE / view.zoom; // 보이는 월드 폭
    const x0 = view.cx - span / 2, z0 = view.cz - span / 2;
    const s = (v, size) => ((v + HALF) / WORLD_SIZE) * size;
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(base, s(x0, base.width), s(z0, base.height), (span / WORLD_SIZE) * base.width, (span / WORLD_SIZE) * base.height, 0, 0, W, W);
    if (fog) {
      ctx.globalAlpha = 0.9;
      ctx.drawImage(fog, s(x0, FOG_N), s(z0, FOG_N), (span / WORLD_SIZE) * FOG_N, (span / WORLD_SIZE) * FOG_N, 0, 0, W, W);
      ctx.globalAlpha = 1;
    }
  }
}
