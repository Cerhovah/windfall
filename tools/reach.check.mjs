// 자유 탐험이 플레이어를 보내거나 부르는 모든 것에 정말 닿을 수 있는가.
// 마을·자연물·장소·봉화탑·깊은목의 실제 시스템을 화면 없이 세우고, 그 콜라이더와 지형 위를 걷는 규칙(오르막 55°, 발 딛는 높이, 벽, 헤엄, 세계의 끝)으로 훑는다.
//   닿는 곳  : 첫 쉼터에서 걸어서, 아니면 걸어서 닿은 높은 땅·솟는 바람 꼭대기에서 활공해서. 상호작용은 제 반지름 안에 "설 수 있어야" 한다.
//   나오는 곳: 걸어서 나올 수 없는 웅덩이마다 솟는 바람이 있고, 실제 Walker 가 그 바람으로 테두리를 넘는다.
// 사용: node --import ./tools/_nocss.mjs tools/reach.check.mjs [--pits] [--list]
import * as THREE from 'three';
import fs from 'fs';

const T0 = performance.now();
const ARG = (k) => process.argv.includes(k);
// ---------------------------------------------------------------- 화면 없는 문서
const ctx2d = new Proxy({}, {
  get: (t, k) => (k in t ? t[k] : (k === 'createLinearGradient' || k === 'createRadialGradient') ? () => ({ addColorStop() {} }) : k === 'measureText' ? () => ({ width: 10 }) : k === 'createImageData' || k === 'getImageData' ? (a, b, w, h) => ({ data: new Uint8ClampedArray((w || a) * (h || b) * 4) }) : () => {}),
  set: (t, k, v) => { t[k] = v; return true; },
});
class El {
  constructor() { this.style = { setProperty() {} }; this.dataset = {}; this.children = []; this.classList = { add() {}, remove() {}, toggle() {}, contains: () => false }; }
  appendChild(c) { return c; } insertBefore(c) { return c; } append() {} remove() {} setAttribute() {} addEventListener() {} removeEventListener() {}
  querySelector() { return new El(); } querySelectorAll() { return []; } getContext() { return ctx2d; }
}
globalThis.document = { createElement: () => new El(), getElementById: () => new El(), querySelector: () => new El(), querySelectorAll: () => [], createTextNode: () => new El(), head: new El(), body: new El(), documentElement: new El(), addEventListener() {}, removeEventListener() {} };
globalThis.window = globalThis; globalThis.addEventListener = globalThis.removeEventListener = () => {};
globalThis.innerWidth = 1280; globalThis.innerHeight = 720; globalThis.requestAnimationFrame = () => 0;
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
if (!globalThis.location) globalThis.location = { search: '' };

const HF = await import('../src/world/heightfield.js');
const { restoreMask } = await import('../src/world/restore.js');
const { physics, edgeRadius, EDGE_R, EDGE_CORNER } = await import('../src/world/physicsWorld.js');
const { EventBus } = await import('../src/core/events.js');
const LM = await import('../src/data/landmarks.js');
const D = await import('../src/data/pois.js');
const { CACHES } = await import('../src/data/loot.js');
const { BELL_SPOTS } = await import('../src/data/quests.js');
const { VILLAGE_DEFS } = await import('../src/data/villages.js');
const { TUNING } = await import('../src/player/tuning.js');
const { Walker } = await import('../src/player/walker.js');
HF.bake(); restoreMask.build();
const { height, normal } = HF;

let checks = 0, fails = 0;
const ok = (c, msg) => { checks++; if (!c) { fails++; console.log('  FAIL', msg); } };
const section = (t) => console.log(`== ${t}  (${((performance.now() - T0) / 1000).toFixed(1)}초)`);

// ---------------------------------------------------------------- 실제 시스템
const flags = {};
let owner = '';
const game = {
  scene: new THREE.Scene(), camera: new THREE.PerspectiveCamera(60, 1.6, 0.3, 5000), renderer: { domElement: { height: 900 }, info: { programs: [] }, getPixelRatio: () => 1, setPixelRatio() {} },
  physics, restore: restoreMask, events: new EventBus(), mode: 'play', time: 0, cutsceneDepth: 0, settings: {}, interior: null, interactables: [], sys: {}, input: { pressed: () => false, bindings: {} }, rig: {},
  state: { mode: 'open', chapter: 1, trust: {}, ledger: { clock: 7 }, ripen: 1, pois: {}, items: {}, flags, quests: {}, skills: {}, player: {}, origin: {}, gear: { weapons: [], charms: [], owned: { armor: [], charms: [] }, shards: {} } },
  sky: { hours: 12, colors: { hemi: 0.2 }, uniforms: { uNight: { value: 0 } }, bindGame() {}, setInterior() {} },
  terrain: { setVisible() {} }, water: { setVisible() {}, addPool: () => null }, audio: { sfx() {} }, ui: { root: new El(), hudLayer: new El(), modalLayer: new El(), fadeEl: new El(), showBanner() {}, toast() {}, prompt() {}, modalOpen: false },
  flag: (k) => flags[k], setFlag: (k, v = true) => { flags[k] = v; }, keyLabel: () => 'E', save() {}, regionAtPlayer: () => 0,
  addInteractable(it) { it.radius = it.radius || 3; it.sys = owner; this.interactables.push(it); return it; }, removeInteractable() {},
};
game.scene.fog = new THREE.Fog(0x9a978d, 18, 175);
const player = game.player = new Walker(game.events);
player.game = game; player.abilities.cloak = true; player.pos.set(-300, 136, 330);
const quiet = console.error; const bad = []; console.error = (...a) => bad.push(a.map(String).join(' ').slice(0, 160));
for (const n of ['villages', 'nature', 'npcs', 'bosses', 'loot', 'pois', 'bounties', 'regression', 'restSites', 'abyss', 'delivery', 'bells', 'collect']) {
  owner = n;
  const S = (await import(`../src/systems/${n}.js`))[`${n}System`];
  game.sys[n] = S;
  try { S.init(game); } catch (e) { ok(false, `${n} 시스템을 세우지 못했다: ${String(e.stack).split('\n').slice(0, 2).join(' ')}`); }
}
console.error = quiet;
const S = game.sys.pois;
const nearest = (L, p) => L.reduce((a, q) => { const d = Math.hypot(q.x - p.x, q.z - p.z); return d < a.d ? { d, q } : a; }, { d: Infinity, q: null });

// ================================================================ 걷는 그래프
// 2 m 격자. 콜라이더 곁이 아닌 칸은 땅 하나(번호 = 칸), 콜라이더 곁의 칸은 설 수 있는 높이마다 하나(번호 = N² + 순서).
const ST = 2, HALF = 1100, N = (2 * HALF) / ST + 1, NN = N * N;
const cos = (deg) => Math.cos(deg * Math.PI / 180), COS55 = cos(TUNING.walk.blockSlopeDeg), COS45 = cos(45), CLIFF = Math.tan((TUNING.walk.blockSlopeDeg + 6) * Math.PI / 180);
const UP = TUNING.walk.stepUp + 0.05, HOP = 0.75, BODY = 0.4, TALL = 1.7, WATER = -0.6, SWIM = -1.1, LETHAL = 14;
const X = (i) => -HALF + i * ST, ci = (v) => Math.round((v + HALF) / ST), cell = (x, z) => ci(z) * N + ci(x);
const H = new Float32Array(NN), NY = new Float32Array(NN).fill(1);
for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = j * N + i, y = H[k] = height(X(i), X(j)); if (y > WATER - 1.5) NY[k] = normal(X(i), X(j), 1.5).y; }
/** 막는 덩어리(바깥만) */
const SOLID = new Set(); for (const l of physics.static.values()) for (const c of l) if (physics._top(c) > -5) SOLID.add(c);
const NEAR = new Uint8Array(NN);
for (const c of SOLID) {
  const r = (c.type === 'cyl' ? c.r : Math.hypot(c.hx, c.hz)) + BODY + 1.45;
  for (let j = Math.max(0, Math.floor((c.z - r + HALF) / ST)); j <= Math.min(N - 1, Math.ceil((c.z + r + HALF) / ST)); j++) for (let i = Math.max(0, Math.floor((c.x - r + HALF) / ST)); i <= Math.min(N - 1, Math.ceil((c.x + r + HALF) / ST)); i++) {
    if (!NEAR[j * N + i] && physics._contains(c, X(i), X(j), BODY + 1.45)) NEAR[j * N + i] = 1;
  }
}
/** 그 높이에 서면 몸이 무엇에 끼는가 */
const wall = (x, y, z) => { for (const c of physics._near(x, z)) if (physics._top(c) > y + UP && physics._bottom(c) < y + TALL && physics._contains(c, x, z, BODY - 0.05)) return true; return false; };
let slip = false; // 턱에서 뛰어내려 벽에 붙어 떨어지는 중: 한 칸을 다 갈 때까지는 그 벽에 막히지 않는다(resolve 가 바깥으로 민다)
/** y 에 서 있던 몸이 (x, z)로 반걸음 옮기면 서는 높이. 못 가면 NaN */
function half(x, z, y) {
  if (Math.hypot(x, z) > edgeRadius(x, z)) return NaN;
  const swim = y < WATER, up = swim ? 1.6 : y + HOP;
  let g = height(x, z), plat = false;
  for (const c of physics._near(x, z)) if (c.walkable) { const t = physics._top(c); if (t <= up && t > g && physics._contains(c, x, z)) { g = t; plat = true; } }
  if (g < WATER) return wall(x, 0, z) ? NaN : SWIM;
  if (!plat && !swim && g > y + 0.02 && normal(x, z, 1.5).y < COS55) return NaN;
  if (y - g > UP) slip = true;
  if (!slip && wall(x, g, z)) return NaN;
  return g;
}
const LY = [], LK = [], LV0 = new Int32Array(NN).fill(-1), LVN = new Uint8Array(NN);
for (let k = 0; k < NN; k++) {
  if (!NEAR[k]) continue;
  const x = X(k % N), z = X((k / N) | 0), ys = [H[k] < WATER ? SWIM : H[k]];
  for (const c of physics._near(x, z)) { const t = physics._top(c); if (c.walkable && t > Math.max(H[k], WATER) && physics._contains(c, x, z) && !ys.some((y) => Math.abs(y - t) < 0.05)) ys.push(t); }
  LV0[k] = LY.length;
  for (const y of ys) if (!wall(x, y === SWIM ? 0 : y, z)) { LY.push(y); LK.push(k); LVN[k]++; }
}
const NODES = NN + LY.length, yOf = (n) => (n < NN ? (H[n] < WATER ? SWIM : H[n]) : LY[n - NN]), kOf = (n) => (n < NN ? n : LK[n - NN]);
const DIR = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const inside = (k) => { const x = X(k % N), z = X((k / N) | 0); return Math.hypot(x, z) <= edgeRadius(x, z); };
const memo = new Map();
/** 노드 a 에서 여덟 방향 가운데 d 로 한 칸: 닿는 노드 또는 -1. 뛰어내리면 다치는 턱(LETHAL)은 wing(활공을 편다)일 때만 지난다 */
function step(a, d, wing = false) {
  const ka = kOf(a), i = (ka % N) + DIR[d][0], j = ((ka / N) | 0) + DIR[d][1];
  if (i < 0 || j < 0 || i >= N || j >= N) return -1;
  const kb = j * N + i;
  if (!NEAR[ka] && !NEAR[kb]) {
    if (!inside(kb)) return -1;
    if (H[ka] < WATER || H[kb] < WATER || H[kb] <= H[ka] + 0.02) return kb;
    if (NY[kb] < COS55) return -1;
    if (H[kb] - H[ka] > CLIFF * ST * (d < 4 ? 1 : Math.SQRT2)) return -1; // 양 끝이 턱 위아래의 평평한 자리면 끝의 기울기만 봐서는 벼랑을 놓친다(6°는 비스듬히 오를 여유)
    if (NY[ka] < COS45 || NY[kb] < COS45) { const mx = X(ka % N) + DIR[d][0], mz = X((ka / N) | 0) + DIR[d][1]; if (height(mx, mz) > H[ka] + 0.02 && normal(mx, mz, 1.5).y < COS55) return -1; }
    return kb;
  }
  const key = a * 8 + d, hit = memo.get(key);
  if (hit !== undefined) return hit >= -1 ? hit : wing ? -2 - hit : -1;
  const x0 = X(ka % N), z0 = X((ka / N) | 0), n = d < 4 ? 4 : 6;
  let y = yOf(a), out = -1, deep = false; slip = false;
  for (let s = 1; s <= n && y === y; s++) { const w = half(x0 + DIR[d][0] * ST * s / n, z0 + DIR[d][1] * ST * s / n, y); if (y - w > LETHAL && w > WATER) deep = true; y = w; }
  if (y === y) { if (!NEAR[kb]) out = kb; else for (let l = 0; l < LVN[kb]; l++) if (Math.abs(LY[LV0[kb] + l] - y) < 0.3) { out = NN + LV0[kb] + l; break; } }
  memo.set(key, deep && out >= 0 ? -2 - out : out);
  return deep && !wing ? -1 : out;
}
/** 그 자리(높이 y 근처)의 노드 */
function nodeAt(x, z, y = null) {
  const k = cell(x, z);
  if (!NEAR[k]) return k;
  let b = -1, bd = Infinity;
  for (let l = 0; l < LVN[k]; l++) { const d = y == null ? -LY[LV0[k] + l] : Math.abs(LY[LV0[k] + l] - y); if (d < bd) { bd = d; b = NN + LV0[k] + l; } }
  return b;
}
const nodesOf = (k) => { if (!NEAR[k]) return [k]; const o = []; for (let l = 0; l < LVN[k]; l++) o.push(NN + LV0[k] + l); return o; };
function flood(seeds, seen = new Uint8Array(NODES)) {
  const q = seeds.filter((s) => s >= 0 && !seen[s]); for (const s of q) seen[s] = 1;
  while (q.length) { const a = q.pop(); for (let d = 0; d < 8; d++) { const b = step(a, d); if (b >= 0 && !seen[b]) { seen[b] = 1; q.push(b); } } }
  return seen;
}
/** 거꾸로: seeds 로 걸어서 갈 수 있는 모든 노드 */
function floodBack(seeds) {
  const seen = new Uint8Array(NODES), q = seeds.slice(); for (const s of q) seen[s] = 1;
  while (q.length) {
    const b = q.pop(), kb = kOf(b), bi = kb % N, bj = (kb / N) | 0;
    for (let d = 0; d < 8; d++) {
      const i = bi - DIR[d][0], j = bj - DIR[d][1];
      if (i < 0 || j < 0 || i >= N || j >= N) continue;
      const ka = j * N + i;
      if (!NEAR[ka]) { if (!seen[ka] && step(ka, d, true) === b) { seen[ka] = 1; q.push(ka); } } else for (let l = 0; l < LVN[ka]; l++) { const a = NN + LV0[ka] + l; if (!seen[a] && step(a, d, true) === b) { seen[a] = 1; q.push(a); } }
    }
  }
  return seen;
}
console.log(`  칸 ${NN}, 콜라이더 ${SOLID.size}개, 곁의 칸이 갖는 높이 ${LY.length}개${bad.length ? `, 시스템이 남긴 오류 ${bad.length}건: ${bad[0]}` : ''}`);
section('첫 쉼터에서 걷는다');
const R0 = LM.REST_SITES[0], start = nodeAt(R0.x + 2, R0.z + 2);
const FOOT = flood([start]);
section('첫 쉼터로 돌아온다');
const HOME = floodBack([start]);
export { FOOT, HOME, HF, nodesOf, LM, D, physics, game, player, step, nodeAt, flood, floodBack, yOf, kOf, X, N, NN, NODES, H, NY, NEAR, COS55, DIR, cell, inside, SOLID, start, S, ok, section, TUNING };

// ================================================================ 활공으로 닿는 곳
const RATIO = 9, isFlat = (n) => n >= NN || H[n] < WATER || NY[n] >= COS55;
/** 바람 V 에서 뛰어 탈 수 있는 바닥의 노드 */
const ventFloor = (V) => {
  const o = [], y0 = height(V.x, V.z);
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) if (i * i + j * j <= 16) for (const n of nodesOf(cell(V.x + i * 2, V.z + j * 2))) if (isFlat(n) && Math.abs(yOf(n) - y0) < 8) o.push(n);
  return o;
};
/** (x0,y0,z0)에서 활공비 9로 곧장 날아 (x,z) 위 y+3 넘게 닿는가(땅과 덩어리 위 3 m) */
function glides(x0, y0, z0, x, y, z) {
  const d = Math.hypot(x - x0, z - z0); if (y0 - d / RATIO < y + 3) return false;
  for (let q = 6; q < d - 4; q += 6) { const k = cell(x0 + (x - x0) * q / d, z0 + (z - z0) * q / d); let g = Math.max(H[k], 0); if (NEAR[k]) for (let l = 0; l < LVN[k]; l++) g = Math.max(g, LY[LV0[k] + l]); if (y0 - q / RATIO < g + 3) return false; }
  return true;
}
section('땅에서 활공으로');
// 걸어서 닿는 높은 땅(12 m마다 하나)과 바람 꼭대기에서, 아직 닿지 못한 "앉을 만한 땅"으로 이어 본다. 새로 닿은 땅에서 다시 걷는다.
const REACH = FOOT.slice(), HOW = new Map();
const decks = []; // 땅이 아닌 발판(지붕 따위)은 빼고 높은 자리를 고른다
for (let j = 3; j < N; j += 6) for (let i = 3; i < N; i += 6) { const k = j * N + i; if (!NEAR[k] && H[k] > 20 && NY[k] > 0.8) decks.push(k); }
/** 노드 무리 L 에 처음 앉을 수 있는 곳과 그 출발점 */
function fly(L) {
  const V = D.VENTS.filter((v) => ventFloor(v).some((n) => REACH[n])).map((v) => [v.x, v.y + v.h - 14, v.z, `${v.id} 꼭대기`]);
  for (const c of L) {
    const x = X(kOf(c) % N), z = X((kOf(c) / N) | 0), y = yOf(c); let best = null, bd = Infinity;
    for (const v of V) { const d = Math.hypot(v[0] - x, v[2] - z); if (d < bd && d < 900 && glides(v[0], v[1], v[2], x, y, z)) { bd = d; best = v; } }
    for (const k of decks) { if (!REACH[k]) continue; const px = X(k % N), pz = X((k / N) | 0), d = Math.hypot(px - x, pz - z); if (d < bd && d < 500 && H[k] - d / RATIO > y + 3 && glides(px, H[k] + 1.5, pz, x, y, z)) { bd = d; best = [px, H[k], pz, `(${px}, ${pz}) y${H[k].toFixed(0)}`]; } }
    if (best) return { c, from: best, d: bd };
  }
  return null;
}

// ================================================================ 보내는 곳들
const T = [], put = (name, x, y, z, r, o = {}) => T.push({ name, x, y, z, r, ...o });
for (const it of game.interactables) {
  const p = typeof it.pos === 'function' ? it.pos() : it.pos;
  if (!p || p.y < -500) continue; // 깊은목 안쪽과 아직 놓이지 않은 것
  let l = ''; try { l = typeof it.label === 'function' ? it.label() : it.label; } catch (_) { /* 이름만 비운다 */ }
  put(`${it.sys} ${String(l || '').split(' — ')[0].slice(0, 26)}`, p.x, p.y, p.z, it.radius + (it.priority || 0), { sys: it.sys });
}
for (const P of D.POIS) put(`장소 ${P.id} ${P.name}`, P.x, height(P.x, P.z), P.z, 5, { poi: P });
for (const V of Object.values(VILLAGE_DEFS)) put(`마을 ${V.name}`, V.center[0], height(...V.center), V.center[1], 6);
for (const [id, a] of Object.entries(LM.ARENAS)) if (height(a.x, a.z) > -5) put(`아레나 ${id}`, a.x, physics.groundAt(a.x, a.z, 999).y, a.z, 5);
for (const C of CACHES) put(`꾸러미 ${C.id} ${C.name}`, C.x, Math.max(physics.groundAt(C.x, C.z, Infinity).y, 0.2) + 0.7, C.z, 2, { cache: C.id }); // 줍기는 수평 2 m, 높이차 3.2 m(loot.js PICK_R)
for (const n of game.sys.collect.nodes) put(`채집 ${n.id}`, n.x, n.y, n.z, 2.4);
for (const k of game.sys.collect.ks) put(`유품 ${k.id}`, k.x, k.y, k.z, 2.4);
for (const V of D.VENTS) put(`바람 ${V.id}`, V.x, height(V.x, V.z), V.z, V.r - 2, { vent: V });
ok(T.length > 400 && T.filter((t) => t.sys === 'bells').length === 5 && T.filter((t) => t.sys === 'bounties').length === 5 && T.filter((t) => t.sys === 'restSites').length === 12, `보내는 곳 ${T.length}곳을 모았다`);

/** 상호작용 자리: 둘레 칸에서 0.5 m 걸음으로 걸어 제 반지름 안에 설 수 있는가. from = 출발로 쓸 수 있는 노드. 선 자리를 돌려준다. */
function stand(t, from) {
  const W = 3.2 + t.r, q = [], seen = new Set(), F = 0.5;
  const near = t.cache ? (x, y, z) => Math.hypot(x - t.x, z - t.z) < t.r - 0.05 && Math.abs(y + 0.9 - t.y) < 3.1 : (x, y, z) => Math.hypot(x - t.x, y - t.y, z - t.z) < t.r - 0.05;
  for (let j = ci(t.z - W); j <= ci(t.z + W); j++) for (let i = ci(t.x - W); i <= ci(t.x + W); i++) for (const n of nodesOf(j * N + i)) {
    if (!from[n] || !isFlat(n)) continue;
    const y = Math.max(yOf(n), -0.4); if (near(X(i), y, X(j))) return { x: X(i), y, z: X(j), n };
    q.push([X(i), yOf(n), X(j), n]);
  }
  for (const a of q) seen.add(`${a[0]},${a[2]},${Math.round(a[1])}`);
  while (q.length) {
    const [x, y, z, n] = q.shift();
    for (const [dx, dz] of DIR) {
      const nx = x + dx * F, nz = z + dz * F; if (Math.hypot(nx - t.x, nz - t.z) > W) continue;
      slip = false; const g = half(nx, nz, y); if (!(g === g) || y - g > 1.2) continue;
      const key = `${nx},${nz},${Math.round(g)}`; if (seen.has(key)) continue; seen.add(key);
      if (near(nx, Math.max(g, -0.4), nz) && (g < WATER || g > height(nx, nz) + 0.05 || normal(nx, nz, 1.5).y >= COS55)) return { x: nx, y: g, z: nz, n };
      q.push([nx, g, nz, n]);
    }
  }
  return null;
}
section(`보내는 곳 ${T.length}곳`);
let left = T.filter((t) => !(t.at = stand(t, REACH)));
console.log(`  첫 쉼터에서 걸어서 ${T.length - left.length}곳, 걸어서는 닿지 못하는 ${left.length}곳`);
for (let round = 0; round < 4 && left.length; round++) {
  let got = 0;
  for (const t of left) {
    if (stand(t, REACH)) { got++; continue; }
    // 그 자리에 설 수 있는 노드들: 둘레 26 m 안의 앉을 만한 땅 가운데 거기서 걸어 닿는 곳
    const L = [];
    for (let j = ci(t.z - 26); j <= ci(t.z + 26); j++) for (let i = ci(t.x - 26); i <= ci(t.x + 26); i++) for (const n of nodesOf(j * N + i)) if (inside(j * N + i) && (n >= NN || (NY[n] > 0.75 && H[n] > WATER)) && Math.abs(yOf(n) - t.y) < 14) L.push([Math.hypot(X(i) - t.x, X(j) - t.z), n]);
    L.sort((a, b) => a[0] - b[0]);
    let land = null; const tried = new Set();
    for (const [, c] of L) {
      if (REACH[c] || tried.has(c)) continue;
      // c 에서 걸어 닿는 둘레(그 안의 칸은 다시 볼 것 없다)
      const near = new Uint8Array(NODES), q = [c]; near[c] = 1; tried.add(c);
      while (q.length) { const a = q.pop(); for (let d = 0; d < 8; d++) { const b = step(a, d); if (b < 0 || near[b] || Math.hypot(X(kOf(b) % N) - t.x, X((kOf(b) / N) | 0) - t.z) > 30) continue; near[b] = 1; q.push(b); } }
      if (!stand(t, near)) continue;
      land = fly([c]); if (land) break;
    }
    if (!land) continue;
    HOW.set(t.name, `${land.from[3]}에서 활공 ${land.d.toFixed(0)} m`); flood([land.c], REACH); got++;
  }
  left = left.filter((t) => !(t.at = stand(t, REACH)));
  if (!got) break;
}
for (const t of T) if (t.at && !stand(t, FOOT) && HOW.has(t.name)) console.log(`  ${t.name}: ${HOW.get(t.name)}`);
for (const t of T) ok(t.at, `${t.name} (${t.x.toFixed(0)}, ${t.y.toFixed(0)}, ${t.z.toFixed(0)}): 상호작용 반지름 ${t.r.toFixed(1)} m 안에 설 수 있다`);
export { T, REACH, stand, fly, glides, ventFloor };

// ================================================================ 웅덩이
section('웅덩이: 걸어서 나올 수 없는 곳마다 바람이 있다');
/** back 에 들지 않는 땅의 덩어리들, 평지가 넓은 것부터 */
function pits(back) {
  const seen = new Uint8Array(NODES), out = [];
  for (let s = 0; s < NN; s++) {
    if (back[s] || seen[s] || NEAR[s] || !inside(s)) continue;
    const P = { n: 0, flat: 0, lo: Infinity, hi: -Infinity, x: 0, z: 0, foot: false, nodes: [] }, q = [s]; seen[s] = 1;
    while (q.length) {
      const a = q.pop(), k = kOf(a), y = yOf(a), i = k % N, j = (k / N) | 0; P.n++; P.nodes.push(a); if (FOOT[a]) P.foot = true;
      if (isFlat(a)) P.flat++; if (y < P.lo) { P.lo = y; P.x = X(i); P.z = X(j); } P.hi = Math.max(P.hi, y);
      for (const [di, dj] of DIR) { if (i + di < 0 || j + dj < 0 || i + di >= N || j + dj >= N) continue; for (const b of nodesOf((j + dj) * N + i + di)) if (!back[b] && !seen[b] && Math.abs(yOf(b) - y) < 12) { seen[b] = 1; q.push(b); } }
    }
    out.push(P);
  }
  return out.sort((a, b) => b.flat - a.flat);
}
const SMALL = 10; // 평지 10칸(40 m²)까지는 몇 걸음짜리 틈으로 본다: 안내 꾸러미의 '갇혔을 때' 도움말과 지도 이동이 맡는다
const A = LM.ABYSS, throat = (P) => Math.hypot(P.x - A.x, P.z - A.z) < A.bowlR; // 목구멍: 들어서면 깊은목으로 떨어지는 길이라 웅덩이가 아니다
const PITS = pits(HOME), big = PITS.filter((P) => P.flat > SMALL);
const EXITS = D.VENTS.filter((V) => V.exit);
const HOME2 = floodBack([start, ...D.VENTS.flatMap(ventFloor)]), REST = pits(HOME2);
console.log(`  바람 없이: 평지가 ${SMALL}칸을 넘는 웅덩이 ${big.length}곳(평지 ${big.reduce((a, P) => a + P.flat, 0)}칸, ${big.filter((P) => P.foot).length}곳은 걸어 들어갈 수 있다)`);
for (const P of ARG('--pits') ? PITS.slice(0, 60) : big) console.log(`    평지 ${P.flat}/${P.n}칸 바닥 (${P.x}, ${P.z}) y ${P.lo.toFixed(0)}~${P.hi.toFixed(0)}${P.foot ? '' : ' 활공으로만 들어간다'} · 바람 ${EXITS.filter((V) => ventFloor(V).some((n) => P.nodes.includes(n))).map((V) => V.id).join(' ') || '-'}`);
const rest = REST.filter((P) => !throat(P));
console.log(`  바람으로 나온 뒤 남는 틈 ${rest.filter((P) => P.flat > 1).length}곳(가장 넓은 것 평지 ${rest[0]?.flat ?? 0}칸): ${rest.filter((P) => P.flat > 1).map((P) => `(${P.x}, ${P.z}) ${P.flat}`).join(' · ')}`);
for (const P of rest) ok(P.flat <= SMALL, `(${P.x}, ${P.z}) 평지 ${P.flat}칸: 걸어서도 바람으로도 나올 수 없다`);
for (const V of EXITS) ok(!HOME[cell(V.x, V.z)], `${V.id}: 걸어서 나올 수 있는 곳에는 나오는 바람을 두지 않는다`);
for (const t of T) if (t.at) ok(HOME2[t.at.n], `${t.name}: 갔다가 돌아올 수 있다`);
export { PITS, REST, HOME2 };

// ================================================================ 실제 Walker
const DT = 1 / 120, U = S.updrafts, TAU = Math.PI * 2, wrap = (a) => { a %= TAU; return a > Math.PI ? a - TAU : a < -Math.PI ? a + TAU : a; };
const p = player, I = p.input, still = () => { I.move.x = 0; I.move.y = 0; I.jumpPressed = false; I.sprint = false; };
const put0 = (x, y, z, yaw = 0) => { p.hp = p.hpMax; p.teleport(x, y, z, yaw); p.vel.set(0, 0, 0); p.setState('idle'); p.stamina = 100; p.wing.bank = p.wing.pitch = 0; I.camYaw = yaw; still(); };
const tick = () => { p.step(DT); S.fixed(DT, game); };
const toward = (x, z) => Math.max(-1, Math.min(1, -wrap(Math.atan2(x - p.pos.x, z - p.pos.z) - Math.atan2(p.vel.x, p.vel.z)) * 2.2));
/** V 를 타고 꼭대기까지. 좁은 틈에서는 벽을 스쳐 다시 내려설 수 있어 세 번까지 */
function ride(V) {
  for (let n = 0; n < 3; n++) for (const key of [1, -1]) {
    put0(V.x, physics.groundAt(V.x, V.z, 999).y, V.z, n * 2.1); let up = false;
    for (let t = 0; t < 45; t += DT) {
      still();
      if (p.state === 'idle' || p.state === 'move') { if (up && t > 1.5) break; if (t > 0.1 && !up) { I.jumpPressed = true; up = true; } }
      if (p.state === 'air' && p.airTime > 0.2) I.jumpPressed = true;
      if (p.state === 'glide') I.move.x = key;
      tick(); if (p.pos.y > V.y + V.h - 12 && p.state === 'glide') return key;
      if (p.state === 'dead') return 0;
    }
  }
  return 0;
}
/** 지금 날고 있는 몸을 (x, z, y) 둘레에 앉힌다: 곧장 가서 위에서 돌며 내려온다 */
function landAt(x, y, z, r = 4, key = 1, max = 200) {
  // 기둥 안에서 돌던 몸을 가려는 쪽으로 돌린 다음 떠난다
  for (let t = 0; t < 8 && p.state === 'glide' && Math.abs(wrap(Math.atan2(x - p.pos.x, z - p.pos.z) - Math.atan2(p.vel.x, p.vel.z))) > 0.4; t += DT) { still(); I.move.x = key; tick(); }
  for (let t = 0; t < max; t += DT) {
    still(); const d = Math.hypot(x - p.pos.x, z - p.pos.z), over = p.pos.y - y;
    if (p.state === 'glide') {
      if (d < r && over < 9) { I.jumpPressed = true; }
      else if (d < 26 && over > 9) I.move.x = d < 9 ? 1 : toward(x + (z - p.pos.z) * 0.4, z - (x - p.pos.x) * 0.4);
      else I.move.x = toward(x, z);
      if (d < 45 && over > 9 + d / 7) I.move.y = 1;
    } else if (p.state === 'air' && over > 9 && p.airTime > 0.3) I.jumpPressed = true;
    tick();
    if (p.state === 'dead') return false;
    if (t > 0.5 && (p.state === 'idle' || p.state === 'move' || p.state === 'swim')) return true;
  }
  return false;
}
section(`나오는 바람 ${EXITS.length}개를 실제로 타고 넘는다`);
{
  const tried = [];
  /** 둘레 8 m 까지 모두 걸어서(헤엄쳐서) 첫 쉼터로 돌아올 수 있는 평평한 땅이나 바다 */
  const safe = (x, z) => { for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) { if (i * i + j * j > 16) continue; const k = cell(x + i * 2, z + j * 2); if (!HOME[k] || !inside(k)) return false; } return NY[cell(x, z)] > 0.8 || H[cell(x, z)] < -2; };
  for (const V of EXITS) {
    // 꼭대기에서 어디로 나갈지: 16방향 가운데 내리막 9:1 로 벽을 넘어 돌아올 수 있는 땅(또는 바다)에 앉는 가장 가까운 곳
    const top = V.y + V.h - 20, L = [];
    for (let a = 0; a < 16; a++) for (let d = 30, low = Infinity; d < 700; d += 6) {
      const x = V.x + Math.sin(a / 16 * TAU) * d, z = V.z + Math.cos(a / 16 * TAU) * d, g = Math.max(H[cell(x, z)], 0), over = top - d / RATIO - g;
      if (over < 2) break;
      low = Math.min(low, over);
      if (safe(x, z)) { L.push([over - Math.min(low, 20) * 20, x, z]); break; } // 테두리를 넉넉히(20 m) 넘고 덜 내려가는 쪽부터
    }
    L.sort((a, b) => a[0] - b[0]);
    ok(L.length >= 2, `${V.id}: 꼭대기에서 앉을 땅이 여러 쪽에 있다 (${L.length}/16)`);
    if (!L.length) continue;
    // 기둥을 떠나는 쪽을 네 번까지 바꿔 본다(좁은 틈이라 벽을 스치면 다시 내려앉는다)
    let up = 0, out = false, n = 0;
    for (; n < Math.min(4, L.length) && !out; n++) {
      const [, x, z] = L[n], key = ride(V); if (!key) continue;
      up++;
      const k = landAt(x, Math.max(height(x, z), 0), z, 6, key) ? nodeAt(p.pos.x, p.pos.z, p.pos.y) : -1;
      out = k >= 0 && HOME[k] === 1 && p.state !== 'dead';
    }
    ok(up > 0, `${V.id} (${V.x}, ${V.z}): 실제 Walker 가 바람을 타고 꼭대기까지 오른다`);
    ok(out, `${V.id}: 테두리를 넘어 돌아갈 수 있는 땅에 앉는다 (${p.pos.x.toFixed(0)}, ${p.pos.y.toFixed(0)}, ${p.pos.z.toFixed(0)}) ${p.state} 체력 ${p.hp.toFixed(0)}`);
    tried.push(n);
  }
  console.log(`  몇 번 만에 넘었나: ${[1, 2, 3, 4].map((n) => `${n}번째 ${tried.filter((t) => t === n).length}개`).join(' · ')}`);
}

// ================================================================ 봉화탑
section('봉화탑: 다섯 곳의 표가 같고, 계단으로 올라 불을 붙일 수 있다');
{
  const near2 = (x, z, b) => Math.hypot(x - b.x, z - b.z) < 0.01;
  const { BEACONS } = await import('../src/systems/bells.js'), { BELL_SITES } = await import('../src/world/jetstreams.js');
  const MAP = Object.fromEntries([...fs.readFileSync(new URL('../src/systems/screens.js', import.meta.url), 'utf8').match(/export const BEACONS = (\[\[.*\]\]);/)[1].matchAll(/\[(\d), (-?\d+), (-?\d+)\]/g)].map((m) => [m[1], [+m[2], +m[3]]]));
  // 그려진 바닥: 탑마다 바닥의 빈 곳을 위에서 내려다본다
  const mesh = game.sys.bells.mesh, ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  mesh.updateMatrixWorld(true);
  for (const b of LM.BEACONS) {
    const W = game.sys.bells.towers.find((t) => t.n === b.n), nm = `봉화탑 ${b.n}`;
    ok([BEACONS, BELL_SITES].every((L) => { const q = L.find((c) => c.n === b.n); return near2(q.x, q.z, b); }) && near2(BELL_SPOTS[b.n].x, BELL_SPOTS[b.n].z, b) && near2(...(MAP[b.n] || [NaN, NaN]), b), `${nm}: 탑·지도·임무·바람길 표의 자리가 같다`);
    ok(Math.hypot(b.x, b.z) < edgeRadius(b.x, b.z) - 8, `${nm}: 세계의 끝 안쪽에 있다 (${Math.hypot(b.x, b.z).toFixed(0)} < ${edgeRadius(b.x, b.z).toFixed(0)})`);
    let hi = 0, blocked = null;
    for (let lx = -4; lx <= 4; lx += 0.5) for (let lz = -4; lz <= 4; lz += 0.5) {
      const [x, z] = W.W(lx, lz);
      for (const c of physics._near(x, z)) if (!W.colliders.includes(c) && physics._contains(c, x, z) && physics._top(c) > W.top + 0.4 && physics._bottom(c) < W.top + TALL) blocked = `(${c.x.toFixed(0)}, ${c.z.toFixed(0)})의 ${c.type}`;
    }
    ok(!blocked, `${nm}: 탑 위를 다른 덩어리가 차지하지 않는다 (${blocked})`);
    for (const [lx, lz] of [[-3.6, 0.6], [3.6, 0.6], [-2, 0.4], [2, 0.4], [0, 0.4], [-3.6, -3.6], [0, -3.6], [3.6, -3.6]]) {
      const [x, z] = W.W(lx, lz); ray.set(new THREE.Vector3(x, W.top + 1.3, z), down); ray.far = 4;
      const h = ray.intersectObject(mesh, false)[0]; hi = Math.max(hi, h ? Math.abs(h.point.y - W.top) : 9);
    }
    ok(hi < 0.06, `${nm}: 그려진 바닥이 딛고 서는 높이와 같다 (어긋남 ${hi.toFixed(2)} m)`);
    // 실제 Walker: 계단 맨 아래에서 걸어 올라 상호작용 반지름 안에 선다
    const [fx, fz] = W.W(0, W.steps[W.steps.length - 1].lz + (b.n === 2 ? 0 : 1.5)), it = W.it.pos;
    put0(fx, physics.groundAt(fx, fz, W.top).y, fz);
    let got = false;
    for (let t = 0; t < 12 && !got; t += DT) { still(); I.camYaw = Math.atan2(it.x - p.pos.x, it.z - p.pos.z); I.move.y = 1; tick(); got = p.pos.distanceTo(it) < W.it.radius - 0.4; }
    ok(got && p.state !== 'dead', `${nm}: 계단을 걸어 올라 불 붙이는 자리에 선다 (${p.pos.x.toFixed(1)}, ${p.pos.y.toFixed(1)}, ${p.pos.z.toFixed(1)}) ${p.state}`);
  }
  // 서쪽 봉화길: 길의 끝점들을 따라 걸으면 계단 앞이다
  const R = HF.owRoads().find((r) => r.id === 'owBeacon1').path.slice(-14), W = game.sys.bells.towers.find((t) => t.n === 1);
  const foot = W.W(0, W.steps[W.steps.length - 1].lz + 1), way = [...R.slice(1), foot, [W.it.pos.x, W.it.pos.z]];
  put0(R[0][0], height(R[0][0], R[0][1]), R[0][1]);
  let k = 0;
  for (let t = 0; t < 60 && k < way.length; t += DT) { still(); const [x, z] = way[k]; I.camYaw = Math.atan2(x - p.pos.x, z - p.pos.z); I.move.y = 1; tick(); if (Math.hypot(x - p.pos.x, z - p.pos.z) < (k === way.length - 1 ? 1.5 : 1)) k++; }
  ok(k === way.length && Math.abs(p.pos.y - W.top) < 0.3, `서쪽 봉화길: 길을 따라 걸으면 봉화탑 1의 계단으로 이어진다 (${k}/${way.length}, ${p.pos.x.toFixed(0)}, ${p.pos.y.toFixed(0)}, ${p.pos.z.toFixed(0)})`);
  const end = R[R.length - 1]; ok(Math.hypot(end[0] - foot[0], end[1] - foot[1]) < 14, `서쪽 봉화길: 길 끝이 계단 앞이다 (${Math.hypot(end[0] - foot[0], end[1] - foot[1]).toFixed(0)} m)`);
}

// ================================================================ 바늘바위와 세계의 끝
section('바늘바위: 바람을 타고 날아가 앉고, 돌아온다');
{
  ok(edgeRadius(0, 1) === EDGE_R && edgeRadius(-1, 0) === EDGE_R && edgeRadius(1, 1) === EDGE_CORNER && EDGE_CORNER < 1024 * Math.SQRT2 - 100, '세계의 끝: 네 변 쪽은 그대로, 네 귀퉁이 쪽만 넓다');
  for (let a = 0; a < 64; a++) { const x = Math.sin(a / 64 * TAU), z = Math.cos(a / 64 * TAU), r = edgeRadius(x, z); ok(r >= EDGE_R && r <= EDGE_CORNER && Math.abs(r - edgeRadius(x * 900, z * 900)) < 1e-6 && Math.abs(r - edgeRadius(Math.sin((a + 0.5) / 64 * TAU), Math.cos((a + 0.5) / 64 * TAU))) < 45, `세계의 끝: ${a}/64 방향이 고르게 이어진다`); }
  const V = D.VENTS.find((v) => v.id === 'vent04'), W = game.sys.bells.towers.find((t) => t.n === 2), it = W.it.pos;
  let land = false, n = 0;
  for (; n < 4 && !land; n++) { const key = ride(V); land = !!key && landAt(...W.W((n % 2) * 2 - 1, 0.6).toSpliced(1, 0, W.top), 4, key) && Math.abs(p.pos.y - W.top) < 6 && Math.hypot(p.pos.x - W.x, p.pos.z - W.z) < 18; }
  ok(land, `${V.id}에서 날아가 바늘바위에 앉는다 (${n}번째, ${p.pos.x.toFixed(0)}, ${p.pos.y.toFixed(0)}, ${p.pos.z.toFixed(0)}) ${p.state}`);
  const sat = p.pos.toArray(), at = nodeAt(p.pos.x, p.pos.z, p.pos.y), t2 = T.find((t) => t.sys === 'bells' && Math.hypot(t.x - it.x, t.z - it.z) < 1);
  ok(land && at >= 0 && stand(t2, flood([at])), `앉은 자리에서 걸어서 불 붙이는 자리에 닿는다 (${sat.map((v) => v.toFixed(1)).join(', ')}) 노드 ${at}`);
  // 돌아오는 길: 계단 쪽으로 뛰어 활공해 뭍으로
  put0(...W.W(0, 3.4).toSpliced(1, 0, W.top)); let air = false;
  const shore = D.VENTS.find((v) => v.id === 'vent04');
  for (let t = 0; t < 3; t += DT) { still(); I.camYaw = Math.atan2(shore.x - p.pos.x, shore.z - p.pos.z); I.move.y = 1; I.sprint = true; if ((p.state === 'move' && t > 0.25 && !air) || (p.state === 'air' && p.airTime > 0.25)) { I.jumpPressed = true; air = true; } tick(); if (p.state === 'glide') break; }
  const back = p.state === 'glide' && landAt(shore.x, height(shore.x, shore.z), shore.z, 6), m = nodeAt(p.pos.x, p.pos.z, p.pos.y);
  ok(back && p.state !== 'dead' && m >= 0 && HOME[m], `바늘바위에서 뛰어 활공하면 뭍으로 돌아온다 (${p.pos.x.toFixed(0)}, ${p.pos.y.toFixed(0)}, ${p.pos.z.toFixed(0)}) ${p.state}`);
}

// ================================================================ 도전 제단
section('도전 제단과 유적: 그려진 바닥판이 딛고 서는 땅과 같은 높이');
{
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), ring = []; for (let i = 0; i < 8; i++) for (const r of [2, 4.5, 7.4]) ring.push([Math.sin((i + 0.5) / 8 * TAU) * r, Math.cos((i + 0.5) / 8 * TAU) * r]);
  const AT = { shrine: ring, ruin: [[-3.4, -2.8], [3, -3.4], [0, -0.4], [-3.4, 0.9], [5.2, 2.6], [-5.2, 2.6]] }; // 유적은 기둥과 부스러기를 피한 빈 바닥
  for (const type of ['shrine', 'ruin']) {
    const mesh = game.scene.getObjectByName('poi-' + type); mesh.updateMatrixWorld(true);
    for (const P of D.POIS.filter((q) => q.type === type)) {
      const yaw = S._yaw[P.id], cs = Math.cos(yaw), sn = Math.sin(yaw); let worst = -9;
      for (const [lx, lz] of AT[type]) {
        const x = P.x + lx * cs + lz * sn, z = P.z + lz * cs - lx * sn, g = physics.groundAt(x, z, height(P.x, P.z) + 1.5).y;
        ray.set(new THREE.Vector3(x, g + 1.2, z), down); ray.far = 3;
        const h = ray.intersectObject(mesh, false)[0]; if (h && h.point.y - g < 0.7) worst = Math.max(worst, h.point.y - g); // 0.7 m 위는 기둥과 제단
      }
      ok(worst > -9 && worst < 0.16, `${P.id}: 바닥판이 발보다 ${worst.toFixed(2)} m 높다`);
    }
  }
}

console.log(`${checks} checks, ${fails} fails`, ((performance.now() - T0) / 1000).toFixed(1) + '초');
if (process.argv[1]?.endsWith('reach.check.mjs')) process.exit(fails ? 1 : 0);
