// 탐험 장소·길 생성기 (docs/OPEN_WORLD_CONTENT.md).
//   node tools/pois.gen.mjs --roads   길 경로를 지형에서 찾아 src/world/heightfield.js 의 <ow-roads> 사이에 써 넣는다.
//   node tools/pois.gen.mjs           손으로 정한 장소 목록(tools/pois.seeds.mjs 의 SEEDS)을 실제 지형에 맞춰 자리를 잡고
//                                     src/data/pois.js 의 <poi-table> 사이에 써 넣는다. 측정값도 함께 찍는다.
//   node tools/pois.gen.mjs --check   쓰지 않고 측정만 한다.
//   node tools/pois.gen.mjs --verify  쓰지 않고, 지금 src/data/pois.js 가 목록에서 다시 만든 것과 같은지 본다(다르면 실패).
//   node tools/pois.gen.mjs --where <종류> <지역> [glide]   그 종류를 놓을 수 있는 칸을 찍는다(목록을 짤 때 참고).
//   node tools/pois.gen.mjs --suggest [수]                   빈 땅을 가장 많이 덮는 자리를 차례로 제안한다.
// 길을 바꾸면 --roads 를 먼저, 그다음 인자 없이 한 번 더 돌린다(장소 자리는 길이 깔린 지형을 본다).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as HF from '../src/world/heightfield.js';
import * as LM from '../src/data/landmarks.js';
import { VILLAGE_DEFS } from '../src/data/villages.js';
import { CACHES } from '../src/data/loot.js';
import { ENEMIES, affixAllowed } from '../src/data/enemies.js';
import { NATIVE_KINDS, POI_RULES } from '../src/data/pois.js';
import { SEEDS, ROAD_PLAN, VENT_SEEDS } from './pois.seeds.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODE_ROADS = process.argv.includes('--roads');
const VERIFY = process.argv.includes('--verify');
const CHECK = process.argv.includes('--check');
const HALF = 1024;

function replaceBlock(file, tag, body, write = true) {
  const p = path.join(ROOT, file);
  const src = fs.readFileSync(p, 'utf8');
  const eol = src.includes('\r\n') ? '\r\n' : '\n';
  const a = src.indexOf(`// <${tag}>`), b = src.indexOf(`// </${tag}>`);
  if (a < 0 || b < 0) throw new Error(`${file}: <${tag}> 표식이 없다`);
  const lineEnd = src.indexOf('\n', a) + 1;
  const indent = src.slice(src.lastIndexOf('\n', b) + 1, b);
  const out = src.slice(0, lineEnd) + body.map((l) => indent + l + eol).join('') + indent + src.slice(b);
  if (out !== src && write) fs.writeFileSync(p, out);
  return out !== src;
}

// ====================================================================================================== 길
if (MODE_ROADS) {
  // 새 길이 없는 지형에서 찾는다(여러 번 돌려도 같은 결과)
  for (let i = HF.STAMPS.length - 1; i >= 0; i--) if (HF.STAMPS[i].ow) HF.STAMPS.splice(i, 1);
  HF.bake();
  const STEP = 8, N = 257, MAX_GRADE = 0.4;
  const idx0 = (x, z) => Math.round((z + HALF) / STEP) * N + Math.round((x + HALF) / STEP);
  const RAW = new Float32Array(N * N), SM = new Float32Array(N * N), SL = new Float32Array(N * N), BAD = new Uint8Array(N * N);
  const bans = [
    ...Object.values(LM.ARENAS).map((a) => ({ x: a.x, z: a.z, r: a.r + 14 })),
    ...LM.KEEP_OUT.filter((k) => k.tag !== 'rest' && k.tag !== 'arena').map((k) => ({ x: k.x, z: k.z, r: k.r + 6 })),
  ];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) RAW[j * N + i] = HF.macroHeight(-HALF + i * STEP, -HALF + j * STEP);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    let s = 0, w = 0;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const ii = Math.min(N - 1, Math.max(0, i + a)), jj = Math.min(N - 1, Math.max(0, j + b)), ww = (a || b) ? 1 : 2;
      s += RAW[jj * N + ii] * ww; w += ww;
    }
    SM[j * N + i] = s / w;
  }
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, x = -HALF + i * STEP, z = -HALF + j * STEP;
    SL[k] = Math.hypot(RAW[k + 1] - RAW[k - 1], RAW[k + N] - RAW[k - N]) / 16;
    if (RAW[k] < 1.2 || Math.hypot(x, z) < 170) BAD[k] = 1;
    for (const b of bans) if ((x - b.x) ** 2 + (z - b.z) ** 2 < b.r * b.r) BAD[k] = 1;
  }
  // 착지 자국은 건드리지 않는다(길이 자국을 메우지도, 자국이 길을 파지도 않게 비켜 간다)
  for (const C of HF.CRATERS) {
    const r = C.r * 1.5 + 15;
    for (let z = Math.ceil((C.z - r) / STEP) * STEP; z <= C.z + r; z += STEP) for (let x = Math.ceil((C.x - r) / STEP) * STEP; x <= C.x + r; x += STEP) if ((x - C.x) ** 2 + (z - C.z) ** 2 < r * r) BAD[idx0(x, z)] = 1;
  }
  const DIRS = [];
  for (let di = -2; di <= 2; di++) for (let dj = -2; dj <= 2; dj++) {
    if ((!di && !dj) || (Math.abs(di) === 2 && Math.abs(dj) === 2) || (di === 0 && Math.abs(dj) === 2) || (dj === 0 && Math.abs(di) === 2)) continue;
    DIRS.push([di, dj, Math.hypot(di, dj) * STEP, Math.atan2(dj, di)]);
  }
  const ND = DIRS.length, ANG = new Float32Array(ND * ND);
  for (let a = 0; a < ND; a++) for (let b = 0; b < ND; b++) { let d = Math.abs(DIRS[a][3] - DIRS[b][3]); if (d > Math.PI) d = 2 * Math.PI - d; ANG[a * ND + b] = d; }
  const idx = (x, z) => Math.round((z + HALF) / STEP) * N + Math.round((x + HALF) / STEP);

  /** 방향을 상태에 넣은 A*: 한 걸음에 45°까지만 꺾는다(머리핀이 겹치지 않게). G = 지형이 허용하는 기울기(넘는 곳은 깎거나 쌓는다). */
  const route = (ax, az, bx, bz, { G = 0.6, smooth = true, turn = 30 } = {}) => {
    const H = smooth ? SM : RAW;
    const s = idx(ax, az), t = idx(bx, bz), S = N * N * ND;
    const g = new Float32Array(S).fill(Infinity), from = new Int32Array(S).fill(-1), closed = new Uint8Array(S);
    const heap = [];
    const push = (k, f) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const si = s % N, sj = (s / N) | 0;
    const ti = t % N, tj = (t / N) | 0, hh = (c) => Math.hypot((c % N) - ti, ((c / N) | 0) - tj) * STEP;
    for (let d = 0; d < ND; d++) { g[s * ND + d] = 0; push(s * ND + d, hh(s)); }
    let end = -1;
    while (heap.length) {
      const [, st] = pop();
      if (closed[st]) continue;
      closed[st] = 1;
      const c = (st / ND) | 0, cd = st % ND;
      if (c === t) { end = st; break; }
      const ci = c % N, cj = (c / N) | 0;
      for (let d = 0; d < ND; d++) {
        const a = ANG[cd * ND + d];
        if (c !== s && a > 0.8) continue;
        const [di, dj, len] = DIRS[d], ni = ci + di, nj = cj + dj;
        if (ni < 1 || nj < 1 || ni >= N - 1 || nj >= N - 1) continue;
        const n = nj * N + ni, ns = n * ND + d;
        if (closed[ns] || (BAD[n] && hh(n) > 36 && Math.hypot(ni - si, nj - sj) * STEP > 36)) continue; // 양 끝 36 m 안은 금지 구역이라도 지난다
        const gr = Math.abs(H[n] - H[c]) / len;
        if (gr > G) continue;
        const cost = len * (1 + 2 * gr / 0.3 + Math.max(0, gr - 0.36) * 30 + Math.max(0, SL[n] - 0.3) * 4 + Math.abs(RAW[n] - H[n]) * 0.3) + (c === s ? 0 : a * turn);
        if (g[st] + cost < g[ns]) { g[ns] = g[st] + cost; from[ns] = st; push(ns, g[ns] + hh(n)); }
      }
    }
    if (end < 0) return null;
    const out = [];
    for (let c = end; c >= 0; c = from[c]) out.push((c / ND) | 0);
    out.reverse();
    return out.map((k) => [-HALF + (k % N) * STEP, -HALF + ((k / N) | 0) * STEP, H[k]]);
  };

  /** 높이 윤곽을 고르고(기울기 MAX_GRADE 이하), 꼭 필요한 점만 남긴다. */
  const finish = (p, y0, y1) => {
    const y = p.map((q) => q[2]);
    if (y0 != null) y[0] = y0;
    if (y1 != null) y[y.length - 1] = y1;
    for (let it = 0; it < 3; it++) { const o = y.slice(); for (let i = 1; i < y.length - 1; i++) y[i] = (o[i - 1] + 2 * o[i] + o[i + 1]) / 4; }
    const d = p.map((q, i) => (i ? Math.hypot(q[0] - p[i - 1][0], q[1] - p[i - 1][1]) : 0));
    for (let it = 0; it < 8; it++) {
      for (let i = 1; i < y.length - 1; i++) { const m = d[i] * MAX_GRADE; if (y[i] - y[i - 1] > m) y[i] = y[i - 1] + m; if (y[i - 1] - y[i] > m) y[i] = y[i - 1] - m; }
      for (let i = y.length - 2; i >= 1; i--) { const m = d[i + 1] * MAX_GRADE; if (y[i] - y[i + 1] > m) y[i] = y[i + 1] + m; if (y[i + 1] - y[i] > m) y[i] = y[i + 1] - m; }
    }
    let cut = 0, grade = 0;
    for (let i = 0; i < p.length; i++) { cut = Math.max(cut, Math.abs(y[i] - HF.macroHeight(p[i][0], p[i][1]))); if (i) grade = Math.max(grade, Math.abs(y[i] - y[i - 1]) / d[i]); }
    const pts = p.map((q, i) => [q[0], q[1], y[i]]);
    const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
    const rec = (a, b) => {
      let md = 0, mi = -1;
      const A = pts[a], B = pts[b], vx = B[0] - A[0], vz = B[1] - A[1], l2 = vx * vx + vz * vz || 1;
      for (let i = a + 1; i < b; i++) {
        const t = Math.max(0, Math.min(1, ((pts[i][0] - A[0]) * vx + (pts[i][1] - A[1]) * vz) / l2));
        const dd = Math.hypot(pts[i][0] - A[0] - vx * t, pts[i][1] - A[1] - vz * t) + Math.abs(pts[i][2] - (A[2] + (B[2] - A[2]) * t)) * 2;
        if (dd > md) { md = dd; mi = i; }
      }
      if (md > 4) { keep[mi] = 1; rec(a, mi); rec(mi, b); }
    };
    rec(0, pts.length - 1);
    return { pts: pts.filter((_, i) => keep[i]).map((q) => [Math.round(q[0]), Math.round(q[1]), Math.round(q[2] * 10) / 10]), cut, grade };
  };

  const lines = [];
  let total = 0;
  for (const R of ROAD_PLAN) {
    let all = [];
    for (let i = 0; i < R.via.length - 1; i++) {
      const a = R.via[i], b = R.via[i + 1];
      const seg = route(a[0], a[1], b[0], b[1], R.opts);
      if (!seg) { console.log(`  FAIL ${R.id}: ${a} → ${b} 경로 없음`); all = null; break; }
      all = all.concat(i ? seg.slice(1) : seg);
    }
    if (!all) continue;
    const f = finish(all, R.y0, R.y1);
    for (const q of R.tail || []) { all.push(q); f.pts.push(q); }
    const len = all.reduce((s, q, i) => s + (i ? Math.hypot(q[0] - all[i - 1][0], q[1] - all[i - 1][1]) : 0), 0);
    total += len;
    console.log(`${R.id.padEnd(10)} ${R.name.padEnd(8)} 길이 ${String(len | 0).padStart(5)} m  점 ${String(f.pts.length).padStart(3)}  높이 ${f.pts[0][2]} → ${f.pts[f.pts.length - 1][2]}  최대 기울기 ${(Math.atan(f.grade) * 180 / Math.PI).toFixed(0)}°  깎기·쌓기 최대 ${f.cut.toFixed(1)} m`);
    lines.push(`ow(road('${R.id}', ${JSON.stringify(f.pts).replace(/,/g, ', ').replace(/\], \[/g, '], [')}, ${R.r0 || 5}, ${R.r1 || 12}), '${R.name}'),`);
  }
  console.log(`길 ${lines.length}개, 합계 ${total | 0} m`);
  const changed = replaceBlock('src/world/heightfield.js', 'ow-roads', lines);
  console.log(changed ? 'src/world/heightfield.js 갱신' : 'src/world/heightfield.js 변화 없음');
  process.exit(0);
}

// ====================================================================================================== 장소
// 장소 터(스탬프)가 없는 지형에서 자리를 잡는다(여러 번 돌려도 같은 결과)
for (let i = HF.STAMPS.length - 1; i >= 0; i--) if (HF.STAMPS[i].poi) HF.STAMPS.splice(i, 1);
HF.bake();
const STEP = 4, N = 513;
const H = new Float32Array(N * N), SLOPE = new Float32Array(N * N), REG = new Uint8Array(N * N);
const cos40 = Math.cos(40 * Math.PI / 180);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
  const x = -HALF + i * STEP, z = -HALF + j * STEP, k = j * N + i;
  H[k] = HF.height(x, z); SLOPE[k] = HF.normal(x, z, 1.5).y; REG[k] = HF.regionAt(x, z);
}
const cell = (x, z) => Math.round((z + HALF) / STEP) * N + Math.round((x + HALF) / STEP);
/** 걸어서 닿는 곳: 워커 규칙 그대로(오르막일 때만 40°보다 가파른 칸을 막는다. 내리막은 통과). 물은 얕은 곳만. */
function flood(sx, sz) {
  const R = new Uint8Array(N * N), q = [cell(sx, sz)];
  R[q[0]] = 1;
  while (q.length) {
    const c = q.pop(), ci = c % N, cj = (c / N) | 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = ci + di, nj = cj + dj;
      if (ni < 0 || nj < 0 || ni >= N || nj >= N) continue;
      const n = nj * N + ni;
      if (R[n] || H[n] < -0.6 || (H[n] > H[c] + 0.02 && SLOPE[n] < cos40)) continue;
      R[n] = 1; q.push(n);
    }
  }
  return R;
}
const START = LM.REST_SITES[0];
const REACH = flood(START.x, START.z);
const reachable = (x, z) => !!REACH[cell(x, z)];

// 이미 있던 "이름 붙은 곳"(측정 기준): 랜드마크 25 + 쉼터 12 + 봉화탑 5 + 숨은 꾸러미 8
const AUTHORED = [...LM.LANDMARKS, ...LM.REST_SITES, ...LM.BEACONS, ...CACHES].map((p) => ({ x: p.x, z: p.z }));
function coverage(extra = []) {
  const pts = [...AUTHORED, ...extra];
  const land = new Array(6).fill(0), far = new Array(6).fill(0);
  for (let z = -1020; z <= 1020; z += 8) for (let x = -1020; x <= 1020; x += 8) {
    const k = cell(x, z);
    if (H[k] < 0.5) continue;
    land[REG[k]]++;
    let ok = false;
    for (const p of pts) if ((p.x - x) ** 2 + (p.z - z) ** 2 < 22500) { ok = true; break; }
    if (!ok) far[REG[k]]++;
  }
  const L = land.reduce((a, b) => a + b, 0), F = far.reduce((a, b) => a + b, 0);
  return { pct: F / L * 100, km2: L * 64 / 1e6, perRegion: far.map((f, i) => f / land[i] * 100) };
}

// 피해야 할 곳: 마을, 쉼터, 보스 아레나, 기존 랜드마크 구조물, 길 한가운데
const VILLAGES = Object.values(VILLAGE_DEFS).map((v) => ({ x: v.center[0], z: v.center[1], r: v.radius + 25 }));
const AVOID = [
  ...VILLAGES,
  ...LM.REST_SITES.map((s) => ({ x: s.x, z: s.z, r: 28 })),
  ...Object.values(LM.ARENAS).map((a) => ({ x: a.x, z: a.z, r: a.r + 30 })),
  ...LM.KEEP_OUT.filter((k) => k.tag !== 'rest' && k.tag !== 'arena').map((k) => ({ x: k.x, z: k.z, r: k.r + 14 })),
  ...CACHES.map((c) => ({ x: c.x, z: c.z, r: 12 })),
  { x: 0, z: 0, r: 172 }, // 깊은목 그릇 안쪽
];
const FLAT_R = { camp: 12, boss: 13, shrine: 12, ruin: 9, vista: 5, chest: 5 };
/** 그 자리에 놓을 수 있는가. 반지름 fr 안이 물 위이고 평평한가(높이 차와 기울기). */
function valid(x, z, type, { glide = false, flat = 0 } = {}) {
  const k = cell(x, z);
  if (H[k] < 2.2) return false;
  for (const a of AVOID) if ((x - a.x) ** 2 + (z - a.z) ** 2 < a.r * a.r) return false;
  const rd = HF.roadDist(x, z);
  const fr = flat || FLAT_R[type];
  if (rd < fr + 8) return false;
  // 터를 고르면 가장자리가 벼랑이 되지 않을 만큼만 고른 땅이어야 한다(터 스탬프가 그 자리 높이로 평평하게 만든다)
  let lo = Infinity, hi = -Infinity;
  const er = fr + 6;
  for (let dz = -er; dz <= er; dz += 4) for (let dx = -er; dx <= er; dx += 4) {
    if (dx * dx + dz * dz > er * er + 1) continue;
    const h = H[cell(x + dx, z + dz)];
    if (h < 1.2) return false;
    lo = Math.min(lo, h); hi = Math.max(hi, h);
  }
  if (hi - lo > (fr >= 8 ? 12 : 8) || SLOPE[k] < 0.8) return false;
  for (const C of HF.CRATERS) if ((x - C.x) ** 2 + (z - C.z) ** 2 < (C.r * 1.5 + fr + 9) ** 2) return false;
  if (glide ? REACH[k] : !REACH[k]) return false;
  return true;
}
/** 활공으로만 닿는 자리: 걸어서 닿는 더 높은 곳이 근처에 있어야 한다(높이 차 ≥ 거리의 1/4). 그 출발점을 돌려준다. */
function glideFrom(x, z) {
  const h = H[cell(x, z)];
  let best = null;
  for (let dz = -160; dz <= 160; dz += 8) for (let dx = -160; dx <= 160; dx += 8) {
    const d = Math.hypot(dx, dz);
    if (d < 12 || d > 160) continue;
    const k = cell(x + dx, z + dz);
    if (!REACH[k] || SLOPE[k] < 0.86) continue;
    const drop = H[k] - h;
    if (drop < d * 0.25 + 3) continue;
    if (!best || d < best.d) best = { x: x + dx, z: z + dz, d, drop };
  }
  return best;
}

// ---------------------------------------------------------------- 놓을 수 있는 칸 보기: --where <종류> <지역> [glide]
if (process.argv.includes('--where')) {
  const i = process.argv.indexOf('--where'), type = process.argv[i + 1], reg = +process.argv[i + 2], gl = process.argv[i + 3] === 'glide';
  const out = [];
  const st = +process.env.LAT || 12;
  for (let z = -1000; z <= 1000; z += st) for (let x = -1000; x <= 1000; x += st) {
    if ((Math.hypot(x, z) < 215 ? 5 : REG[cell(x, z)]) !== reg) continue;
    if (!valid(x, z, type, { glide: gl, flat: +process.env.FLAT || 0 })) continue;
    if (gl && !glideFrom(x, z)) continue;
    out.push(`[${x},${z}]${H[cell(x, z)].toFixed(0)}`);
  }
  console.log(out.join(' '));
  process.exit(0);
}

// ---------------------------------------------------------------- 자리 제안(손으로 목록을 짤 때 참고)
if (process.argv.includes('--suggest')) {
  const n = +(process.argv[process.argv.indexOf('--suggest') + 1] || 58);
  const cand = [];
  for (let z = -1000; z <= 1000; z += 12) for (let x = -1000; x <= 1000; x += 12) {
    if (valid(x, z, 'camp')) cand.push({ x, z, t: 'camp' });
    else if (valid(x, z, 'chest')) cand.push({ x, z, t: 'chest' });
    else if (valid(x, z, 'chest', { glide: true }) && glideFrom(x, z)) cand.push({ x, z, t: 'glide' });
  }
  const unc = [];
  for (let z = -1020; z <= 1020; z += 16) for (let x = -1020; x <= 1020; x += 16) {
    if (H[cell(x, z)] < 0.5) continue;
    if (!AUTHORED.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < 22500)) unc.push({ x, z, on: true });
  }
  const picks = [];
  for (let it = 0; it < n; it++) {
    let best = null, bs = 0;
    for (const c of cand) {
      if (picks.some((p) => (p.x - c.x) ** 2 + (p.z - c.z) ** 2 < 100 * 100)) continue;
      let s = 0;
      for (const u of unc) if (u.on && (u.x - c.x) ** 2 + (u.z - c.z) ** 2 < 22500) s++;
      if (c.t !== 'camp') s *= 0.8;
      if (s > bs) { bs = s; best = c; }
    }
    if (!best || bs < 1) break;
    picks.push(best);
    for (const u of unc) if ((u.x - best.x) ** 2 + (u.z - best.z) ** 2 < 22500) u.on = false;
    console.log(`${String(it + 1).padStart(2)} [${best.x}, ${best.z}] 지역 ${REG[cell(best.x, best.z)]} 높이 ${H[cell(best.x, best.z)].toFixed(0)} ${best.t} 새로 덮음 ${bs | 0}`);
  }
  console.log('제안만으로 본 빈 땅 비율', coverage(picks).pct.toFixed(1) + '%', '후보 칸', cand.length);
  process.exit(0);
}

// ---------------------------------------------------------------- 자리 잡기
const REGION_LEVEL = [1, 4, 7, 10, 13, 16];
const TYPE_LV = { vista: 0, chest: 1, ruin: 1, camp: 2, shrine: 2, boss: 4 };
const XP = { vista: [30, 10], chest: [60, 20], ruin: [80, 25], camp: [120, 40], shrine: [150, 45], boss: [300, 90] };
const COIN = { vista: [0, 0], chest: [15, 3], ruin: [10, 2], camp: [20, 4], shrine: [25, 5], boss: [60, 8] };
const MIN_GAP = 70;
const regionOf = (x, z) => (Math.hypot(x, z) < 215 ? 5 : REG[cell(x, z)]);
const placed = [];
let fails = 0;
const fail = (m) => { fails++; console.log('  FAIL', m); };
const counts = {};
for (const S of SEEDS) {
  const [sx, sz] = S.at, snap = S.snap || 90;
  let best = null, bs = Infinity;
  for (let dz = -snap; dz <= snap; dz += 4) for (let dx = -snap; dx <= snap; dx += 4) {
    const d = Math.hypot(dx, dz);
    if (d > snap) continue;
    const x = Math.round((sx + dx) / 4) * 4, z = Math.round((sz + dz) / 4) * 4;
    if (!valid(x, z, S.type, { glide: !!S.glide, flat: S.flat })) continue;
    if (S.region != null && regionOf(x, z) !== S.region) continue;
    if (placed.some((p) => (p.x - x) ** 2 + (p.z - z) ** 2 < MIN_GAP * MIN_GAP)) continue;
    let from = null;
    if (S.glide) { from = glideFrom(x, z); if (!from) continue; }
    // 전망 지점은 가까운 것보다 높은 곳을 고른다
    const score = S.type === 'vista' ? d * 0.5 - H[cell(x, z)] * 2 : d;
    if (score < bs) { bs = score; best = { x, z, from }; }
  }
  if (!best) { fail(`${S.name} [${S.at}] ${S.type}${S.glide ? ' (활공)' : ''}: ${snap} m 안에 놓을 자리가 없다`); continue; }
  const { x, z } = best, region = regionOf(x, z), level = REGION_LEVEL[region] + TYPE_LV[S.type] + (S.lv || 0);
  counts[S.type] = (counts[S.type] || 0) + 1;
  const P = { id: `${S.type}${String(counts[S.type]).padStart(2, '0')}`, type: S.type, name: S.name, x, z, y: Math.round(HF.macroHeight(x, z) * 10) / 10, region, level };
  if (S.glide) { P.glide = true; P.from = [best.from.x, best.from.z]; }
  for (const k of ['foes', 'elite', 'guard', 'boss', 'trial']) if (S[k]) P[k] = S[k];
  const R = S.reward || {};
  P.reward = { xp: R.xp ?? Math.round((XP[S.type][0] + XP[S.type][1] * level) / 5) * 5, coin: R.coin ?? Math.round(COIN[S.type][0] + COIN[S.type][1] * level) };
  if (!P.reward.coin) delete P.reward.coin;
  if (S.rec) P.level = S.rec; // 겪어 보니 셈보다 어려운 곳: 권하는 레벨만 올린다(보상은 그대로)
  for (const k of ['weapon', 'armor', 'charm', 'items']) if (R[k]) P.reward[k] = R[k];
  if (S.type === 'ruin' && !(R.weapon || R.armor || R.charm)) fail(`${S.name}: 유적에는 무기·방어구·부적 가운데 하나가 있어야 한다`);
  placed.push(P);
  P._moved = Math.hypot(x - sx, z - sz);
  // 접사: 그 종류에 달 수 없는 것(방패 든 적의 보호막 따위)과 지운 접사를 표에 적지 못하게 한다
  for (const [kind, af] of [P.elite, P.boss && [P.boss.kind, P.boss.affixes]].filter(Boolean)) {
    if (!ENEMIES[kind] || new Set(af).size !== af.length || !af.every((a, i) => affixAllowed(ENEMIES[kind], a, af.filter((_, j) => j !== i)))) fail(`${S.name}: ${kind}에 ${af.join('+')} 접사를 함께 달 수 없다`);
  }
  // 토박이: 야영지의 절반 이상은 그 지역에서 사는 종류(정예까지 세어도, 졸개만 세어도)
  if (P.type === 'camp') {
    const own = (k) => (NATIVE_KINDS[region].includes(k) ? 1 : 0);
    const all = P.foes.reduce((a, f) => a + f[1], 0), nat = P.foes.reduce((a, f) => a + own(f[0]) * f[1], 0);
    if (nat * 2 < all || (nat + own(P.elite[0])) * 2 < all + 1) fail(`${S.name}: 지역 ${region} 토박이가 ${nat} / ${all}명뿐이다(절반 이상이어야 한다)`);
  }
}

// ---------------------------------------------------------------- 이정표·길 표지석
const PLAN = Object.fromEntries(ROAD_PLAN.map((R) => [R.id, R]));
const signposts = [], waystones = [];
for (const S of HF.owRoads()) {
  const p = S.path, ends = PLAN[S.id]?.ends || ['', ''];
  let len = 0;
  for (let i = 0; i < p.length - 1; i++) len += Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]);
  // 이정표가 가리키는 곳: 마을 이름이면 마을 한가운데, 아니면 길의 다른 쪽 끝
  const goal = (to, end) => { const v = Object.values(VILLAGE_DEFS).find((d) => d.name === to); return v ? [v.center[0], v.center[1]] : [Math.round(end[0]), Math.round(end[1])]; };
  const post = (a, b, to, end) => {
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, [tx, tz] = goal(to, end);
    // 길섶에 세운다. 그쪽이 벼랑이면 글을 읽을 만큼 다가설 수 없으므로 건너편 길섶으로 옮긴다
    const at = (side) => [a[0] + dx / l * 4 - dz / l * side, a[1] + dz / l * 4 + dx / l * side];
    const flat = ([x, z]) => Array.from({ length: 16 }, (_, i) => [x + Math.sin(i * 0.785) * (i < 8 ? 1 : 1.8), z + Math.cos(i * 0.785) * (i < 8 ? 1 : 1.8)])
      .some(([u, v]) => HF.normal(u, v, 1.5).y > 0.6 && Math.abs(HF.height(u, v) - HF.height(x, z)) < 1.2);
    const spot = [S.r0 + 2.5, -S.r0 - 2.5, S.r0 + 0.6, -S.r0 - 0.6].map(at).find(flat); // 이정표 곁 1.8 m 안에 설 수 있는 땅
    if (!spot) { fail(`${S.name}: ${to} 이정표를 세울 자리가 없다`); return; }
    const [x, z] = spot;
    signposts.push({ x: Math.round(x * 10) / 10, z: Math.round(z * 10) / 10, yaw: Math.round(Math.atan2(dx, dz) * 100) / 100, road: S.name, to, dist: Math.round(len / 10) * 10, tx, tz });
  };
  post(p[0], p[Math.min(4, p.length - 1)], ends[1], p[p.length - 1]);
  post(p[p.length - 1], p[Math.max(0, p.length - 5)], ends[0], p[0]);
  let acc = 20, side = 1;
  for (let i = 0; i < p.length - 1; i++) {
    const dx = p[i + 1][0] - p[i][0], dz = p[i + 1][1] - p[i][1], l = Math.hypot(dx, dz);
    acc += l;
    if (acc >= 40 && l > 1e-3) {
      acc = 0; side = -side;
      waystones.push([Math.round((p[i][0] - dz / l * side * (S.r0 - 0.4)) * 10) / 10, Math.round((p[i][1] + dx / l * side * (S.r0 - 0.4)) * 10) / 10]);
    }
  }
}

// ---------------------------------------------------------------- 솟는 바람
const vents = [];
for (const S of VENT_SEEDS) {
  const [x, z] = S.at, y = HF.height(x, z), id = `vent${String(vents.length + 1).padStart(2, '0')}`, r = S.r, bad = [];
  if (regionOf(x, z) !== S.region) bad.push(`지역 ${regionOf(x, z)}`);
  if (y < 1.5) bad.push('물가');
  if (y + S.h >= POI_RULES.ventTop) bad.push(`꼭대기 ${(y + S.h).toFixed(0)} m`);
  if (r < 10 || r > 14) bad.push('반지름');
  for (const a of Object.values(LM.ARENAS)) if (Math.hypot(a.x - x, a.z - z) < a.r + r + 12) bad.push('아레나');
  for (const v of Object.values(VILLAGE_DEFS)) if (Math.hypot(v.center[0] - x, v.center[1] - z) < v.radius + r) bad.push(v.name);
  for (const s of LM.REST_SITES) if (Math.hypot(s.x - x, s.z - z) < 25 + r) bad.push(s.name);
  for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < 34) bad.push(p.name);
  if (HF.roadDist(x, z) < r + 4) bad.push('길');
  // 기둥 안(반지름 안쪽)에 바닥보다 9 m 넘게 솟은 땅이 없어야 돌며 떠오를 수 있다
  let hi = -Infinity;
  for (let a = 0; a < 16; a++) for (const q of [0.5, 1]) hi = Math.max(hi, HF.height(x + Math.sin(a / 16 * Math.PI * 2) * r * q, z + Math.cos(a / 16 * Math.PI * 2) * r * q));
  if (hi > y + 9 && !S.exit) bad.push(`안쪽에 ${(hi - y).toFixed(0)} m 솟은 땅`);
  if (bad.length) fail(`솟는 바람 [${x}, ${z}]: ${bad.join(', ')}`);
  vents.push({ id, x, z, y: Math.round(y * 10) / 10, h: S.h, r, s: S.s, region: S.region, ...(S.exit ? { exit: true } : {}) });
}
for (let r = 0; r < 6; r++) if (vents.filter((v) => v.region === r && !v.exit).length !== 2) fail(`지역 ${r}: 솟는 바람이 둘이 아니다`);
// 고리 시험: 고리는 땅에서 8 m 위, 찬 공기(440 m) 아래. 바람 꼭대기에서 차례로 내려가며 이어진다.
for (const P of placed) {
  const T = P.trial;
  if (T?.goal !== 'rings') continue;
  const V = vents.find((v) => v.id === T.vent);
  if (!V) { fail(`${P.name}: 바람 ${T.vent}이 없다`); continue; }
  T.rings.forEach(([x, y, z], i) => {
    const h = HF.height(x, z), a = i ? T.rings[i - 1] : null, d = a ? Math.hypot(x - a[0], z - a[2]) : Math.hypot(x - V.x, z - V.z);
    const from = i > 1 ? a[1] : V.y + V.h - 12; // 둘째 고리까지는 바람 꼭대기에서 내려온다
    if (y < h + 8 || y > 430) fail(`${P.name}: 고리 ${i + 1} 높이 ${y} (땅 ${h.toFixed(0)})`);
    if (i && y > from - d / 10) fail(`${P.name}: 고리 ${i + 1}까지 ${d.toFixed(0)} m, 내려갈 높이 ${(from - y).toFixed(0)} m 로는 닿지 못한다`);
    if (Math.hypot(x - P.x, z - P.z) > T.leaveR - 40) fail(`${P.name}: 고리 ${i + 1}이 제단에서 너무 멀다`);
  });
}

// ---------------------------------------------------------------- 측정
const before = coverage(), after = coverage(placed);
const TYPES = ['camp', 'chest', 'ruin', 'boss', 'vista', 'shrine'];
console.log(`\n장소 ${placed.length}곳 (목록 ${SEEDS.length})`);
console.log('지역    ' + TYPES.map((t) => t.padStart(7)).join('') + '     합');
for (let r = 0; r < 6; r++) console.log(`지역 ${r}  ` + TYPES.map((t) => String(placed.filter((p) => p.region === r && p.type === t).length).padStart(7)).join('') + String(placed.filter((p) => p.region === r).length).padStart(7));
console.log('합      ' + TYPES.map((t) => String(placed.filter((p) => p.type === t).length).padStart(7)).join('') + String(placed.length).padStart(7));
console.log(`\n이름 붙은 곳에서 150 m 넘게 떨어진 땅: 전 ${before.pct.toFixed(1)}% → 후 ${after.pct.toFixed(1)}%  (땅 ${before.km2.toFixed(2)} km²)`);
console.log('  지역별 전: ' + before.perRegion.map((v) => v.toFixed(0) + '%').join(' ') + '   후: ' + after.perRegion.map((v) => v.toFixed(0) + '%').join(' '));
let landN = 0, reachN = 0;
for (let k = 0; k < N * N; k++) if (H[k] > 0.5) { landN++; if (REACH[k]) reachN++; }
console.log(`걸어서 닿는 땅(40° 규칙, 첫 쉼터에서): ${(reachN / landN * 100).toFixed(1)}%`);
const foot = placed.filter((p) => reachable(p.x, p.z)).length, glide = placed.filter((p) => p.glide).length;
console.log(`장소: 걸어서 ${foot}곳, 활공 전용 ${glide}곳` + (foot + glide !== placed.length ? `, 닿지 못함 ${placed.length - foot - glide}곳` : ''));
for (const p of placed) if (!p.glide && !reachable(p.x, p.z)) fail(`${p.name}: 걸어서 닿지 못한다`);
for (const v of Object.values(VILLAGE_DEFS)) if (!reachable(v.center[0], v.center[1])) fail(`마을 ${v.name}: 걸어서 닿지 못한다`);
const unreachRest = LM.REST_SITES.filter((s) => !reachable(s.x, s.z)).map((s) => s.name);
console.log('걸어서 닿지 못하는 쉼터: ' + (unreachRest.join(', ') || '없음') + ' (불지기 등대는 지형이 아니라 부두 발판으로 건넌다)');
let minGap = Infinity;
for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) minGap = Math.min(minGap, Math.hypot(placed[i].x - placed[j].x, placed[i].z - placed[j].z));
console.log(`장소 사이 최소 거리 ${minGap.toFixed(0)} m, 목록 좌표에서 옮긴 거리 평균 ${(placed.reduce((s, p) => s + p._moved, 0) / placed.length).toFixed(0)} m / 최대 ${Math.max(...placed.map((p) => p._moved)).toFixed(0)} m`);
console.log(`이정표 ${signposts.length}개, 길 표지석 ${waystones.length}개, 솟는 바람 ${vents.length}개(꼭대기 ${vents.map((v) => (v.y + v.h).toFixed(0)).join(' ')} m)`);
if (after.pct > 25) fail(`빈 땅 비율 ${after.pct.toFixed(1)}% > 25%`);
for (let r = 0; r < 6; r++) if (placed.filter((p) => p.region === r && p.type === 'boss').length !== 1) fail(`지역 ${r}: 숨은 우두머리가 하나가 아니다`);

// ---------------------------------------------------------------- 쓰기
if (!CHECK && !fails) {
  const q = (v) => JSON.stringify(v).replace(/"([a-zA-Z_]\w*)":/g, '$1: ').replace(/"/g, "'").replace(/,(?=[^ ])/g, ', ');
  const rows = placed.map((p) => { const o = { ...p }; delete o._moved; return q(o) + ','; });
  const changed = replaceBlock('src/data/pois.js', 'poi-table', [
    'export const POIS = [', ...rows.map((r) => '  ' + r), '];',
    'export const SIGNPOSTS = [', ...signposts.map((s) => '  ' + q(s) + ','), '];',
    `export const WAYSTONES = ${JSON.stringify(waystones).replace(/,/g, ', ')};`,
    'export const VENTS = [', ...vents.map((v) => '  ' + q(v) + ','), '];',
  ], !VERIFY);
  if (VERIFY && changed) fail('src/data/pois.js 가 목록과 다르다. node tools/pois.gen.mjs 를 다시 돌린다');
  console.log(changed ? (VERIFY ? '' : '\nsrc/data/pois.js 갱신') : '\nsrc/data/pois.js 변화 없음');
}
console.log(fails ? `\n실패 ${fails}건` : '\n통과');
process.exit(fails ? 1 : 0);
