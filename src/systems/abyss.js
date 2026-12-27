// 깊은목 (the abyss) — GDD 14.1, 14.4, 14.5, 13 B6, 17 (M20/M21).
// Interior floors B1..B4 at y = -1000 - 260k built from merged box/cylinder colliders and merged meshes,
// real falling shafts between floors (tube clamp, updrafts, nets, wall anchors), per-floor rules
// (B1 light-eating, B2 noise gauge, B3 endless platform + the last train, B4 round arena of white panels),
// the throat entry trigger at the island centre, and the 잔향의 방 convenience-store penalty room.
// The world hides sky/terrain/water while `game.interior` is set (event 'interior').
//
// Floor numbering: internally k = 0..3 (B1..B4). game.interior for the abyss is {abyss:true, k, floor: k+1}
// (floor is 1-based, as quests/bosses read it). Public calls that take a "floor" accept 1..4 (0 also = B1).
//
// API (game.sys.abyss):
//   floorBase(k), FLOORS, arena(n) -> {x,y,z,r} (B4 root arena for n = 3 or 4), entry(k) -> {x,y,z,yaw},
//   zone -> {k, part}|null, floor (current 1..4, 0 outside)
//   descend(floor=1) / enter(floor) / start(floor)  throat fall cutscene    enterFloor(k, {at})  immediate (k 0..3)
//   leave()       back outdoors (caller teleports)          enterEchoRoom({reason:'quota'|'request'})
//   noise (B2 gauge 0..100), b3 {rep, train, self}
//   자유 탐험: guide() -> {k, floor, text, label, x, z}|null (way down on this floor; on B1 a waypoint that leads round the
//   ring walls through the doorways, see B1_RINGS), shafts are a guided descent (_shaftDescend) and each floor entered
//   becomes the rest point (_checkpoint). First entry to B1 / B2 also tells the floor rule once (_ruleTick). See docs/OPEN_WORLD.md §12.
//   prewarm() -> restore()   makes every abyss mesh drawable for one warm-up render (game.prewarm); touches nothing but .visible
// B4: no solid floor inside r 36 at the arena top. bosses builds the flip-panel floor at y and a catch floor at y-2.
// Listens: 'quota:penalty' {streak, day} -> 잔향의 방 (deferred until the player is free).
// Events: abyss:enter{k,floor}, abyss:floor{k,floor,code,name}, abyss:arena{k,floor,x,y,z,r}, abyss:reward{floor,id},
//         abyss:train{arrived|boarded|left}, abyss:self{}, echo:enter{reason}, echo:escape{forced}, echo:caught{n},
//         abyss:checkpoint{k,floor,site} (open mode)
import * as THREE from 'three';
import { height } from '../world/heightfield.js';
import { mulberry32, hashString } from '../core/noise.js';
import {
  GeoBuilder, GlowField, Timeline, flatMat, injectStyle, HAS_DOM,
  maleumSay, maleumStack, byStage, hasolWhisper, sfx, addSugar, smooth01,
} from './bells.js';

const TAU = Math.PI * 2;
export const FLOOR_STEP = 260;
export function floorBase(k) { return -1000 - FLOOR_STEP * k; }
export const ECHO_BASE = -2400;
export const SHAFT_LEN = 120;
const SHAFT_R = 6.2;
const B3O = { x: 5, z: -127 };           // B3 local origin (platform frame)
const B3W = (lx, lz) => [B3O.x + lx, B3O.z + lz];
const MODULE = 40;                        // B3 repeating module length (m)
const TRAIN_AT = 6;                       // the last train comes on the 6th repeat
const ENEMY = { pilgrim: 'pilgrim', husk: 'husk' }; // data/enemies.js kind ids (A3)
const VOID_R = SHAFT_R + 6.3;             // below a floor and farther than this from its shaft axis = fell through a gap, not into the shaft
const B3_CEIL = 4;                        // B3 platform/tunnel ceiling line above the tracks (the drawn ceiling is at 6.2, wall tops at 9; a jump on the platform stays under 2)
const NET_KEEP = 7.2;                     // free fall below a tube is kept within this radius of the axis (landing nets are r 8)
const LOOP_H = 8;                         // B3 platform rules (loop, refusal) only read a player within this height of the tracks
/** 자유 탐험(state.mode 'open')인가. progress.isOpen과 같은 판정(이 파일은 progress를 import하지 않는다). */
const openMode = (g) => g?.state?.mode === 'open';
/**
 * B1의 고리 벽 셋(바깥 → 안): 벽 반지름 r, 문이 난 각도 door(0 = +z, 입구 쪽), 문 너비 w, 그 벽 바깥 복도의 한가운데 mid.
 * 벽·이끼(_buildB1)와 길 안내(guide)가 이 표 하나를 함께 읽는다. 문이 번갈아 반대편에 나 있어 곧장 가운데로는 갈 수 없다.
 */
export const B1_RINGS = [
  { r: 58, door: Math.PI, w: 4.5, mid: 67.5, h: 6, colH: 8 },
  { r: 34, door: 0, w: 4.2, mid: 46, h: 6, colH: 8 },
  { r: 16, door: Math.PI, w: 4.0, mid: 25, h: 5, colH: 7 },
];
const B1_STEP = 0.5, B1_SIGHT = 0.6;       // 길목: 문에서부터 거꾸로 B1_STEP(rad)마다 하나씩 선 붙박이 자리. B1_SIGHT 안에 든 것 가운데 가장 먼 것을 가리킨다(0.64를 넘으면 안쪽 벽에 붙어 걷는 사람에게 벽을 스치는 직선이 된다)
const B1_AT_DOOR = 0.25;                  // 문까지 이만큼 남으면 표식이 문 자체로 간다(rad)
const B1_INSIDE = 2;                      // 문 표식은 문턱보다 이만큼 안쪽에 둔다(m): 문턱에 두면 표식 위에서 맴돌게 된다
const B1_FRONT = 4;                       // 문 옆 벽에 가려 안쪽이 곧장 보이지 않으면 문 앞 이만큼(m)에 둔다: 벽 이음매에 걸려 서지 않게
const B1_WALL = 0.4, B1_BODY = 0.5;       // 고리 벽 두께의 절반, 문을 지날 때 문설주에서 띄울 거리(m)
const B1_BACK = 0.5;                      // 정한 방향으로 도는 길이 반 바퀴보다 이만큼(rad) 넘게 길어지면(문을 지나쳤다) 돌아선다
const B1_JUMP = 12;                       // 두 번 물어보는 사이 이보다 멀리 옮겨졌으면(부활·순간 이동) 도는 방향을 다시 고른다(m)
const GUIDE_STEP = 2;                     // 표식 자리를 이 간격으로 끊는다(m): 걸을 때마다 떨리지 않게
/** 층 규칙 한 줄(자유 탐험, 기록마다 한 번). 길 안내(abyssGuide, 7초)가 끝난 뒤에 뜬다. */
const OPEN_RULE = [
  { id: 'rule.b1', text: '등불을 켜면 멀리 보인다. 대신 10초쯤마다 순례자가 하나씩 다가온다 (많아야 다섯)' },
  { id: 'rule.b2', text: '뛰거나 구르면 소음이 쌓인다. 가득 차면 바로 곁에 적 셋이 떨어진다' },
];
const GUIDE_SEC = 7, RULE_SEC = 8;
/** 자유 탐험의 층별 안내(목표 한 줄 · 나침반 표식 이름). B4는 보스 도전이라 progress가 따로 쓴다. */
const OPEN_GUIDE = [
  { text: '벽을 돌아 한가운데 구멍으로 내려간다', label: '아래층으로 내려가는 구멍', way: '다음 길목', door: '안쪽으로 들어가는 문' },
  { text: '바닥의 구멍을 찾아 내려간다', label: '아래층으로 내려가는 구멍' },
  { text: '선로를 따라 터널 끝 구멍으로 내려간다', label: '터널 끝 · 아래층으로 내려가는 구멍', way: '터널 입구' },
];

export const FLOORS = [
  { k: 0, code: 'B1', name: '빛을 먹는 층', bounds: { type: 'disc', cx: 0, cz: 0, r: 76 }, entry: { x: 0, z: 68, yaw: -Math.PI / 2 }, lamp: { x: 3.4, z: 71 }, shaft: { x: 0, z: 0 }, fog: 0.034, fogDark: 0.06 },
  { k: 1, code: 'B2', name: '말 없는 층', bounds: { type: 'disc', cx: 0, cz: 0, r: 69 }, entry: { x: 0, z: 2, yaw: Math.PI }, lamp: { x: 4.5, z: 5 }, shaft: { x: 0, z: -55 }, fog: 0.05, fogLamp: 0.034 },
  { k: 2, code: 'B3', name: '잔향의 층', bounds: { type: 'box', x0: B3O.x - 14.2, x1: B3O.x + 3.9, z0: B3O.z - 200, z1: B3O.z + 82 }, entry: { x: 0, z: -55, yaw: Math.PI }, lamp: { x: B3O.x - 11, z: B3O.z + 78 }, shaft: { x: B3O.x, z: B3O.z - 192 }, fog: 0.055, fogLamp: 0.04 },
  { k: 3, code: 'B4', name: '뿌리', bounds: { type: 'disc', cx: B3O.x, cz: B3O.z - 166, r: 35 }, entry: { x: B3O.x, z: B3O.z - 192, yaw: 0 }, lamp: null, shaft: null, fog: 0.04, arena: { x: B3O.x, z: B3O.z - 166, r: 36 } },
];
const ECHO = { x0: -6, x1: 6, z0: -4, z1: 4, start: { x: -4.5, z: 3.0, yaw: Math.PI }, exit: { x: 5, z: -3.7 } };
const SHELF_LAYOUTS = [
  [[-2.5, 1.6, 0], [-2.5, -0.6, 0], [1.0, 1.6, 0], [1.0, -0.6, 0]],
  [[-3.5, 0.0, Math.PI / 2], [-0.5, -1.7, 0], [-0.5, 2.3, 0], [2.0, 0.8, Math.PI / 2]],
  [[-4.4, -1.2, 0], [-1.4, 1.0, Math.PI / 2], [0.4, -2.7, 0], [2.4, 2.2, 0]],
  [[-2.0, 2.6, 0], [-3.6, -0.8, Math.PI / 2], [0.0, 0.0, Math.PI / 2], [3.6, 1.6, Math.PI / 2]],
];

// Interior ambient (the only ambient down here: the sky switches its own hemisphere off inside, world/sky.js).
// three r155+ physical light units: intensities carry the x pi the old 0.62 / 0.42 were missing, and the old colours
// (#4a4652 / #141210) were themselves near-black. Now an up-facing floor shows ~0.45 of its albedo and a wall ~0.27
// (outdoors at noon: ~1.1), so the floors stay dim but nothing on them is lost.
const HEMI = { sky: '#c2c6da', ground: '#6a625c', floor: 0.8 * Math.PI, echo: 0.6 * Math.PI };

/** Colour that ignores copy/lerp so the sky cannot repaint our interior fog every frame. */
class FixedColor extends THREE.Color { copy() { return this; } lerp() { return this; } }

// Stone and tile are mid-dark, not near-black: with the interior hemisphere light (HEMI below) the floor, the walls and
// anything standing on them stay readable to about 20 m without the lantern.
const COL = {
  floor: '#645e57', floor2: '#70695f', wall: '#786e63', trim: '#48423c', pillar: '#84796c', moss: '#b8c8a2',
  cocoon: '#8a8276', cocoon2: '#6c665c', thread: '#5a534b', tile: '#6a6c6e', tile2: '#77797a', rail: '#45474a',
  wallB3: '#6e7172', ceil: '#4a4d50', yellow: '#94875a', train: '#6e7274', train2: '#55585a', tube: '#48423c',
  white: '#cfd8e6', navy: '#262a31', face: '#b8b4aa',
};

const _v = new THREE.Vector3();
const _lk = new THREE.Vector3();
/** 각도 차 a - b 를 -PI..PI 로. */
const angOff = (a, b) => ((a - b + Math.PI) % TAU + TAU) % TAU - Math.PI;

/** k (0..3) of an abyss interior info: {k} first, else 1-based {floor}. */
export function infoK(info) {
  if (!info) return 0;
  if (Number.isFinite(info.k)) return Math.max(0, Math.min(3, info.k));
  if (Number.isFinite(info.floor)) return Math.max(0, Math.min(3, info.floor - 1));
  return 0;
}

// ------------------------------------------------------------------------------------------------ builders

function addRing(b, cols, cx, cz, r, y0, h, gaps, color, thick, colH) {
  const n = Math.max(8, Math.ceil((TAU * r) / 5));
  const seg = (TAU * r) / n;
  for (let i = 0; i < n; i++) {
    const a = ((i + 0.5) / n) * TAU;
    let skip = false;
    for (const g of gaps) {
      let d = Math.abs(((a - g.a + Math.PI) % TAU + TAU) % TAU - Math.PI);
      if (d * r < g.w / 2 + seg / 2) { skip = true; break; }
    }
    if (skip) continue;
    const x = cx + Math.sin(a) * r, z = cz + Math.cos(a) * r;
    b.add(new THREE.BoxGeometry(seg + 0.35, h, thick), color, x, y0 + h / 2, z, 0, a, 0);
    cols.push({ type: 'box', x, y: y0 + colH / 2, z, hx: seg / 2 + 0.2, hy: colH / 2, hz: thick / 2, rotY: a, surface: 'rock' });
  }
}

/** Row-run floor slabs inside a predicate (cell grid). Adds slab meshes and colliders. */
function addFloorRuns(b, cols, x0, x1, z0, z1, cell, top, inside, color, color2) {
  for (let z = z0; z < z1; z += cell) {
    let run = null;
    const cz = z + cell / 2;
    for (let x = x0; x <= x1; x += cell) {
      const cx = x + cell / 2;
      const ok = x < x1 && inside(cx, cz);
      if (ok) { if (!run) run = { a: x }; run.b = x + cell; }
      if ((!ok || x + cell > x1) && run) {
        const w = run.b - run.a, mx = (run.a + run.b) / 2;
        b.box(w, 1.2, cell, ((z / cell) | 0) % 2 ? color : color2, mx, top - 0.6, cz);
        cols.push({ type: 'box', x: mx, y: top - 0.6, z: cz, hx: w / 2, hy: 0.6, hz: cell / 2, surface: 'rock' });
        run = null;
      }
    }
  }
}

function shaftParts(b, em, cols, sx, sz, y0, rnd) {
  // tube wall (visual): open cylinder; colliders are not needed (tube clamp in fixed)
  const tube = new THREE.CylinderGeometry(SHAFT_R + 0.6, SHAFT_R + 0.6, SHAFT_LEN, 14, 6, true);
  b.add(tube, COL.tube, sx, y0 - SHAFT_LEN / 2, sz);
  // ribs every 12 m
  for (let y = y0 - 8; y > y0 - SHAFT_LEN; y -= 12) b.add(new THREE.TorusGeometry(SHAFT_R + 0.45, 0.22, 4, 14), COL.trim, sx, y, sz, Math.PI / 2, 0, 0);
  // obstacle panels (white, walkable ledges)
  for (let i = 0; i < 3; i++) {
    const a = rnd() * TAU, y = y0 - 22 - i * 34;
    const x = sx + Math.sin(a) * (SHAFT_R - 1.8), z = sz + Math.cos(a) * (SHAFT_R - 1.8);
    em.box(3.0, 0.22, 2.4, COL.white, x, y, z, 0, a, 0);
    cols.push({ type: 'box', x, y: y - 0.11, z, hx: 1.5, hy: 0.11, hz: 1.2, rotY: a, surface: 'wood' });
  }
  // nets (visual grids): shaft -40, shaft -100
  for (const ny of [y0 - 40, y0 - 100]) netGrid(b, sx, ny, sz, SHAFT_R);
}

function netGrid(b, x, y, z, r) {
  for (let i = -3; i <= 3; i++) {
    const o = (i / 3) * r * 0.92, L = 2 * Math.sqrt(Math.max(0.1, r * r - o * o));
    b.box(L, 0.05, 0.06, COL.thread, x, y, z + o);
    b.box(0.06, 0.05, L, COL.thread, x + o, y, z);
  }
}

// ------------------------------------------------------------------------------------------------ system

export const abyssSystem = {
  name: 'abyss',
  FLOORS,
  floorBase,

  init(game) {
    this.game = game;
    this.timeline = new Timeline();
    this.zone = null;
    this.busy = false;
    this.noise = 0;
    this._noiseCd = 0;
    this._b1T = 0;
    this._spawned = [];
    this._netCool = 0;
    this.inEcho = false;
    this.b3 = { rep: 0, train: 'none', trainZ: -180, self: false, props: -1 };
    this.colliders = [];
    this.group = new THREE.Group(); this.group.name = 'abyss'; this.group.visible = false;
    this.echoGroup = new THREE.Group(); this.echoGroup.name = 'echoRoom'; this.echoGroup.visible = false;
    game.scene.add(this.group); game.scene.add(this.echoGroup);
    this.mat = flatMat();
    this.emMat = new THREE.MeshBasicMaterial({ vertexColors: true });
    this.glows = [];

    const rnd = mulberry32(9090);
    this._buildB1(rnd);
    this._buildB2(rnd);
    this._buildB3(rnd);
    this._buildB4(rnd);
    this._buildShafts(rnd);
    this._buildEcho(rnd);
    for (const c of this.colliders) game.physics.addCollider(c);

    // throat disc (GDD 14.1): plain black, never fogged, covers the bottom of the bowl
    const ty = Math.max(height(0, 0), -5) + 0.45;
    const disc = new THREE.Mesh(new THREE.CircleGeometry(38, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#0a0908', fog: false }));
    disc.position.set(0, ty, 0);
    disc.renderOrder = 2;
    disc.name = 'throat';
    this.throat = disc;
    game.scene.add(disc);

    // interior light + fog
    this.hemi = new THREE.HemisphereLight(HEMI.sky, HEMI.ground, 0);
    game.scene.add(this.hemi);
    this.fog = new THREE.FogExp2(0x000000, 0.045);
    this.fog.color = new FixedColor(0x16151b);
    this._savedFog = null;
    this._bg = new THREE.Color(0x16151b); // clear colour inside = fog colour, so open ceilings do not read as black holes

    game.events.on('interior', (e) => this._onInterior(e));
    game.events.on('player:dodge', () => this._addNoise(18));
    game.events.on('player:land', (e) => this._addNoise(e?.type === 'hard' || e?.type === 'fatal' ? 26 : e?.type === 'normal' ? 14 : 5));
    game.events.on('player:swing', () => this._addNoise(4));
    game.events.on('player:death', () => { this.noise = 0; });
    game.events.on('stats:ripen', () => { this.b3.props = -1; });
    game.events.on('memory:burn', () => { this.b3.props = -1; });
    // two failed quota days in a row (daily.js) -> 잔향의 방; daily may also call enterEchoRoom directly
    game.events.on('quota:penalty', (e) => { this._echoPending = { reason: 'quota', day: e?.day ?? null, t: 0 }; });

    this._buildNoiseHud();
    this._resetB3();
  },

  // ------------------------------------------------------------------ public API
  /** Boss arena. bosses asks arena(4) (B4, 1-based) and older code arena(3) (k 3): both give the root arena. */
  arena(n = 4) {
    const k = n >= 3 ? 3 : Math.max(0, n | 0);
    const F = FLOORS[k];
    if (!F) return null;
    const a = F.arena || { x: F.bounds.cx ?? F.entry.x, z: F.bounds.cz ?? F.entry.z, r: F.bounds.r ?? 20 };
    return { x: a.x, y: floorBase(k), z: a.z, r: a.r, interior: true, floor: k + 1 };
  },
  entry(k) {
    const F = FLOORS[k];
    if (!F) return null;
    const y = k === 2 ? floorBase(k) + 1.1 : floorBase(k);
    return { x: F.entry.x, y: y + 0.05, z: F.entry.z, yaw: F.entry.yaw };
  },
  /** Interior rest-site lamp position for floor k (B1..B3). */
  lampPos(k) {
    const F = FLOORS[k];
    if (!F || !F.lamp) return null;
    return { x: F.lamp.x, y: floorBase(k) + (k === 2 ? 1.1 : 0), z: F.lamp.z };
  },
  /** Current floor 1..4 (B1..B4), 0 when not in the abyss. */
  get floor() { return this.zone && this.game?.interior?.abyss ? this.zone.k + 1 : 0; },
  // Story gate only: M20's 'descent' script sets 'abyss.open' before it calls descend(0).
  // q.M20 done / chapter >= 10 cover saves made after the descent that lack the flag.
  // 자유 탐험: 최종 던전은 보스 3체를 쓰러뜨리면 열린다(game.sys.progress.abyssOpen()).
  isOpen() {
    const g = this.game;
    if (g.state?.mode === 'open') return !!g.flag('abyss.open') || !!g.sys.progress?.abyssOpen?.();
    return !!g.flag('abyss.open') || g.flag('q.M20') === 'done' || (g.state.chapter || 1) >= 10;
  },

  /** Immediate placement inside floor k (0..3; fast travel, load, revive). Caller may teleport afterwards. */
  enterFloor(k = 0, opts = {}) {
    const g = this.game;
    k = Math.max(0, Math.min(3, k | 0));
    if (this.inEcho) this._leaveEchoState();
    if (!g.interior || !g.interior.abyss) g.enterInterior?.({ abyss: true, k, floor: k + 1 });
    else { g.interior.k = k; g.interior.floor = k + 1; }
    this._setFog(FLOORS[k]?.fog ?? 0.045);
    if (opts.teleport !== false) {
      const E = opts.at || this.entry(k);
      g.player.teleport(E.x, E.y, E.z, E.yaw);
      g.rig?.snap?.(g.player);
    }
    this.zone = { k, part: 'floor' };
    this._enteredFloor(k, true);
    return true;
  },

  leave() {
    const g = this.game;
    if (this.inEcho) this._leaveEchoState();
    if (g.interior) g.exitInterior?.();
    this.zone = null;
  },

  /** Throat fall cutscene. floor 1..4 (B1..B4); 0 is also B1. cutscenes 'descent' calls descend(1). */
  enter(floor = 1) { return this.descend(floor); },
  start(floor = 1) { return this.descend(floor); },
  async descend(floor = 1, opts = {}) {
    const g = this.game;
    // Do not autosave while M20 is still on its 'descent' script step: the slot would hold the
    // step mid-script and a reload would replay the hut farewell inside the abyss void.
    const midScript = g.sys?.quests?.rt?.M20?.step?.script === 'descent' || (g.sys?.quests?.scriptCount | 0) > 0;
    const doSave = opts.save !== false && !midScript;
    const k = Math.max(0, Math.min(3, (floor | 0) >= 1 ? (floor | 0) - 1 : 0));
    if (this.busy) return false;
    this.busy = true;
    const end = g.beginCutscene?.() || (() => {});
    try {
      const p = g.player, sx = p.pos.x, sy = p.pos.y, sz = p.pos.z;
      sfx(g, 'glide', { volume: 0.9 });
      g.rig?.playShot?.({
        duration: 2.6, hold: true,
        fn: (t) => {
          const y = sy - t * t * 46;
          p.pos.y = y;
          return { pos: _v.set(sx + 5, sy + 9 - t * 14, sz + 5), look: _lk.set(sx, y, sz) };
        },
      });
      await this.timeline.wait(1.7);
      await g.ui?.fade?.(true, true);
      g.rig?.stopShot?.();
      this.enterFloor(k);
      g.events.emit('abyss:enter', { k, floor: k + 1 });
      await this.timeline.wait(0.6);
      g.ui?.fade?.(false, true);
      sfx(g, 'breath', { volume: 0.7 });
    } finally {
      end();
      this.busy = false;
    }
    if (doSave) g.save?.();
    return true;
  },

  // ------------------------------------------------------------------ interior visibility / fog
  _onInterior(e) {
    const g = this.game;
    const on = !!e.on;
    const echo = !!e.info?.echo;
    const vis = !on;
    // nature.js owns hiding terrain, water, sky and props on 'interior' (A8). Only when it is absent
    // (headless checks, partial builds) do it here, so nothing is toggled twice.
    if (!g.sys.nature) {
      if (g.sky) {
        if (g.sky.dome) g.sky.dome.visible = vis;
        if (g.sky.clouds) g.sky.clouds.visible = vis;
        if (g.sky.sun) g.sky.sun.visible = vis;
        if (g.sky.hemi) g.sky.hemi.visible = vis;
      }
      if (g.water?.mesh) g.water.mesh.visible = vis;
      if (g.terrain?.group) g.terrain.group.visible = vis;
    }
    this.throat.visible = vis;
    this.hemi.intensity = on ? (echo ? HEMI.echo : HEMI.floor) : 0;
    this.group.visible = on && !echo;
    this.echoGroup.visible = on && echo;
    g.scene.background = on ? this._bg : null;
    if (on) {
      if (g.scene.fog !== this.fog) this._savedFog = g.scene.fog;
      g.scene.fog = this.fog;
      this._setFog(echo ? 0.085 : (FLOORS[infoK(e.info)]?.fog ?? 0.045));
    } else {
      if (g.scene.fog === this.fog && this._savedFog) g.scene.fog = this._savedFog;
      this.zone = null;
    }
  },
  _setFog(d) { this.fog.density = d; },

  // ------------------------------------------------------------------ B1: 빛을 먹는 층
  _buildB1(rnd) {
    const y0 = floorBase(0), b = new GeoBuilder(101), em = new GeoBuilder(102), cols = this.colliders;
    addFloorRuns(b, cols, -78, 78, -78, 78, 4, y0, (x, z) => { const r = Math.hypot(x, z); return r < 77 && r > 5.5; }, COL.floor, COL.floor2);
    addRing(b, cols, 0, 0, 77.4, y0, 7, [], COL.wall, 1.0, 9);
    for (const R of B1_RINGS) addRing(b, cols, 0, 0, R.r, y0, R.h, [{ a: R.door, w: R.w }], COL.wall, 0.8, R.colH);
    // wall caps
    for (const { r, h } of B1_RINGS) b.add(new THREE.TorusGeometry(r, 0.5, 3, Math.ceil(r * 1.2)), COL.trim, 0, y0 + h, 0, Math.PI / 2, 0, 0);
    // broken pillars along the corridors (avoid the doorways)
    const corr = [[67, 0.5], [46, 0.5], [25, 0.45]];
    for (const [r] of corr) for (let i = 0; i < 7; i++) {
      const a = rnd() * TAU;
      if (Math.abs(Math.sin(a)) < 0.2) continue;
      const x = Math.sin(a) * r, z = Math.cos(a) * r, h = 1.5 + rnd() * 4;
      b.cyl(0.7, 0.85, h, 7, COL.pillar, x, y0 + h / 2, z, (rnd() - 0.5) * 0.12, 0, (rnd() - 0.5) * 0.12);
      cols.push({ type: 'cyl', x, z, r: 0.85, y0: y0, y1: y0 + h, surface: 'rock' });
    }
    // hub: the hole rim and the wick on a stone stand
    b.add(new THREE.TorusGeometry(6.0, 0.35, 4, 18), COL.trim, 0, y0 + 0.15, 0, Math.PI / 2, 0, 0);
    b.box(0.9, 1.0, 0.9, COL.pillar, 8.5, y0 + 0.5, 6.5);
    this.wickPos = new THREE.Vector3(8.5, y0 + 1.15, 6.5);
    // firefly moss: clue along the half circles that reach the doorways
    const moss = [];
    const path = B1_RINGS.map((R) => (R.door ? [R.mid, 0, Math.PI] : [R.mid, Math.PI, TAU])); // each corridor: from the side one came in to its doorway
    for (const [r, a0, a1] of path) {
      for (let a = a0; a <= a1; a += 2.4 / r) {
        for (const side of [1, -1]) {
          const aa = side > 0 ? a : TAU - a;
          const rr = r + (rnd() - 0.5) * 7;
          moss.push({ x: Math.sin(aa) * rr, y: y0 + 0.08, z: Math.cos(aa) * rr, color: COL.moss, size: 0.3 + rnd() * 0.25, flicker: 0.5 });
        }
      }
    }
    for (let i = 0; i < 18; i++) { const a = rnd() * TAU, r = 7 + rnd() * 7; moss.push({ x: Math.sin(a) * r, y: y0 + 0.08, z: Math.cos(a) * r, color: COL.moss, size: 0.35, flicker: 0.5 }); }
    const glow = new GlowField(this.group, moss, { fade: [7, 24], dayMul: 1 });
    this.glows.push(glow);
    this.wickGlow = new GlowField(this.group, [{ x: this.wickPos.x, y: this.wickPos.y + 0.1, z: this.wickPos.z, color: '#ff7a2a', size: 0.9, flicker: 0.4 }], { fade: [10, 30], dayMul: 1 });
    this.glows.push(this.wickGlow);
    this._mesh(b, em);
    this.game.addInteractable({
      pos: this.wickPos, radius: 2.4,
      label: '등잔 심지 — 줍기',
      enabled: () => this.zone?.k === 0 && !this.game.flag('abyss.wick'),
      onInteract: () => {
        const g = this.game;
        g.setFlag('abyss.wick', true);
        const it = g.sys.items;
        const CHARM = 'lamp_wick'; // data/items.js CHARMS id (등잔 심지)
        if (it?.giveCharm) { try { it.giveCharm(CHARM); } catch (_) { /* ignore */ } }
        else { const o = g.state.gear?.owned; if (o?.charms && !o.charms.includes(CHARM)) o.charms.push(CHARM); }
        this.wickGlow.setOn(0, 0);
        g.events.emit('abyss:reward', { floor: 0, id: 'charm.wick' });
        g.ui?.subtitle?.('누군가 꺼지지 않게 끝까지 쥐고 있던 심지다. 아직 따뜻하다.', 4);
        sfx(g, 'pickup');
      },
    });
  },

  // ------------------------------------------------------------------ B2: 말 없는 층
  _buildB2(rnd) {
    const y0 = floorBase(1), b = new GeoBuilder(201), em = new GeoBuilder(202), cols = this.colliders;
    const F = FLOORS[1];
    addFloorRuns(b, cols, -72, 72, -72, 72, 4, y0, (x, z) => Math.hypot(x, z) < 70 && Math.hypot(x - F.shaft.x, z - F.shaft.z) > 5.5, COL.floor, COL.floor2);
    addRing(b, cols, 0, 0, 70.4, y0, 12, [], COL.wall, 1.0, 14);
    const pillars = [];
    for (let tries = 0; tries < 900 && pillars.length < 70; tries++) {
      const a = rnd() * TAU, r = 10 + Math.sqrt(rnd()) * 56;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      if (Math.hypot(x - F.shaft.x, z - F.shaft.z) < 10) continue;
      if (Math.hypot(x + 30, z + 12) < 5) continue;
      const pr = 0.9 + rnd() * 1.2;
      if (pillars.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + pr + 3.2)) continue;
      pillars.push({ x, z, r: pr });
    }
    for (const p of pillars) {
      b.cyl(p.r * 0.85, p.r, 36, 7, COL.pillar, p.x, y0 + 18, p.z);
      b.cyl(p.r * 1.25, p.r * 1.3, 0.8, 7, COL.trim, p.x, y0 + 0.4, p.z);
      cols.push({ type: 'cyl', x: p.x, z: p.z, r: p.r, y0, y1: y0 + 40, surface: 'rock' });
    }
    // hanging cocoons with threads
    let made = 0;
    for (let tries = 0; tries < 600 && made < 54; tries++) {
      const a = rnd() * TAU, r = 6 + Math.sqrt(rnd()) * 60;
      const x = Math.sin(a) * r, z = Math.cos(a) * r;
      if (pillars.some((p) => Math.hypot(p.x - x, p.z - z) < p.r + 1.4)) continue;
      if (Math.hypot(x, z) < 9) continue;
      const cy = y0 + 4.8 + rnd() * 9, s = 0.7 + rnd() * 0.5;
      b.ball(1, rnd() < 0.5 ? COL.cocoon : COL.cocoon2, x, cy, z, 1, 0.8 * s, 2.0 * s, 0.8 * s);
      b.beam(x, cy + 1.8 * s, z, x + (rnd() - 0.5), y0 + 40, z + (rnd() - 0.5), 0.07, COL.thread, 3);
      made++;
    }
    // the one cocoon that still holds a memory
    this.cocoonPos = new THREE.Vector3(-30, y0 + 1.6, -12);
    b.ball(1, '#9c9282', -30, y0 + 1.7, -12, 1, 0.9, 1.8, 0.9);
    b.beam(-30, y0 + 3.4, -12, -30.4, y0 + 40, -12.3, 0.07, COL.thread, 3);
    this.cocoonGlow = new GlowField(this.group, [{ x: -30, y: y0 + 1.7, z: -12, color: '#d8c8b0', size: 2.4, flicker: 0.25 }], { fade: [8, 26], dayMul: 1 });
    this.glows.push(this.cocoonGlow);
    this._mesh(b, em);
    this.game.addInteractable({
      pos: this.cocoonPos, radius: 2.6,
      label: '고치를 가른다',
      enabled: () => this.zone?.k === 1 && !this.game.flag('abyss.cocoon'),
      onInteract: () => {
        const g = this.game;
        g.setFlag('abyss.cocoon', true);
        let ok = false;
        if (g.sys.stats?.regainMemory) { try { ok = g.sys.stats.regainMemory() !== false; } catch (_) { ok = false; } }
        this.cocoonGlow.setOn(0, 0);
        g.events.emit('abyss:reward', { floor: 1, id: 'memory.regain', ok });
        g.ui?.subtitle?.('고치 안에서 누군가의 목소리가 흘러나온다. 낯익다. 내 것이다.', 4);
        sfx(g, 'pickup');
      },
    });
  },

  // ------------------------------------------------------------------ B3: 잔향의 층 (endless platform)
  _buildB3(rnd) {
    const y0 = floorBase(2), b = new GeoBuilder(301), em = new GeoBuilder(302), cols = this.colliders;
    const PT = y0 + 1.1; // platform top
    const box = (w, h, d, color, lx, y, lz, ry = 0, emis = false) => { const [x, z] = B3W(lx, lz); (emis ? em : b).box(w, h, d, color, x, y, z, 0, ry, 0); };
    const col = (lx0, lx1, lz0, lz1, ya, yb, surface = 'rock') => {
      const [x, z] = B3W((lx0 + lx1) / 2, (lz0 + lz1) / 2);
      const c = { type: 'box', x, y: (ya + yb) / 2, z, hx: (lx1 - lx0) / 2, hy: (yb - ya) / 2, hz: (lz1 - lz0) / 2, surface };
      cols.push(c); return c;
    };
    // platform, hall, tracks
    box(8, 1.2, 162, COL.tile, -8, PT - 0.6, -19); col(-12, -4, -100, 62, PT - 1.2, PT);
    box(18.6, 1.2, 20, COL.tile2, -4.7, PT - 0.6, 72); col(-14, 4.6, 62, 82, PT - 1.2, PT);
    box(8, 0.6, 248, COL.rail, 0, y0 - 0.3, -62); col(-4, 4, -186, 62, y0 - 0.8, y0);
    for (const lx of [-3.1, -0.9, 0.9, 3.1]) box(0.14, 0.16, 248, '#3a3a38', lx, y0 + 0.08, -62);
    for (let lz = -184; lz < 60; lz += 1.6) box(7.4, 0.08, 0.35, '#2b2622', 0, y0 + 0.04, lz);
    box(0.3, 0.02, 162, COL.yellow, -4.4, PT + 0.012, -19);
    // walls, ceiling
    box(0.6, 6, 162, COL.wallB3, -12.3, PT + 3, -19); col(-12.6, -12, -100, 62, PT, PT + 8);
    box(0.6, 7, 270, COL.wallB3, 4.9, y0 + 3.5, -65); col(4.6, 5.4, -200, 82, y0, y0 + 9);
    box(8.4, 7, 0.6, COL.wallB3, -8.2, y0 + 3.5, -100.4); col(-12.6, -4, -100.8, -100, y0, y0 + 9);
    box(0.6, 7, 100, COL.wallB3, -4.6, y0 + 3.5, -150); col(-4.9, -4.3, -200, -100.8, y0, y0 + 9);
    box(10, 7, 0.6, COL.wallB3, 0, y0 + 3.5, -200.4); col(-5, 5, -200.8, -200, y0, y0 + 9);
    box(19, 7, 0.6, COL.wallB3, -4.7, PT + 3, 82.4); col(-14.6, 5, 82, 82.8, PT, PT + 8);
    box(0.6, 7, 20, COL.wallB3, -14.4, PT + 3, 72); col(-14.8, -14, 62, 82, PT, PT + 8);
    box(2.4, 8, 0.4, COL.wallB3, -13.6, y0 + 3.5, 61.8); col(-14.8, -12.4, 61.6, 62, y0 - 1, PT + 8);
    box(17.6, 0.3, 162, COL.ceil, -3.6, y0 + 6.2, -19);
    box(9.4, 0.3, 100, COL.ceil, 0, y0 + 6.2, -150);
    // periodic modules (platform lz -100..60, period 40)
    for (let m = 0; m < 4; m++) {
      const c = -80 + m * MODULE;
      for (const o of [-10, 10]) { const [x, z] = B3W(-7.5, c + o); b.cyl(0.42, 0.42, PT + 5 - PT, 8, COL.pillar, x, PT + 2.5, z); cols.push({ type: 'cyl', x, z, r: 0.45, y0: PT, y1: PT + 5, surface: 'rock' }); }
      box(2.6, 0.45, 0.6, '#3a342e', -11, PT + 0.45, c + 4); col(-12.3, -9.7, c + 3.7, c + 4.3, PT, PT + 0.5, 'wood');
      box(0.22, 0.36, 0.5, '#2a2622', -11.9, PT + 0.18, c + 3.3); box(0.22, 0.36, 0.5, '#2a2622', -10.1, PT + 0.18, c + 3.3);
      // stairs track -> platform
      box(0.8, 0.37, 2, COL.tile, -2.8, y0 + 0.185, c + 14); col(-3.2, -2.4, c + 13, c + 15, y0, y0 + 0.37);
      box(0.8, 0.74, 2, COL.tile, -3.6, y0 + 0.37, c + 14); col(-4, -3.2, c + 13, c + 15, y0, y0 + 0.74);
      // fluorescent strips (ceiling, emissive) every 10 m
      for (let k = -2; k < 2; k++) box(0.3, 0.08, 3.2, '#aab4bc', -7, y0 + 6.0, c + k * 10 + 5, 0, true);
    }
    for (let lz = -195; lz < -100; lz += 14) box(0.25, 0.08, 2.4, '#6c747a', 0, y0 + 6.0, lz, 0, true);
    // hall lamp-side light and stair to the hall from the tracks at the hall face
    box(0.8, 0.37, 2, COL.tile, -2.8, y0 + 0.185, 60.6); col(-3.2, -2.4, 59.6, 61.6, y0, y0 + 0.37);
    box(0.8, 0.74, 2, COL.tile, -3.6, y0 + 0.37, 60.6); col(-4, -3.2, 59.6, 61.6, y0, y0 + 0.74);
    this._mesh(b, em);

    // station signs (instanced textured planes, one per module, both faces)
    this.b3SignTex = HAS_DOM ? makeSignTexture() : null;
    const signMat = new THREE.MeshLambertMaterial({ color: '#ffffff', map: this.b3SignTex, emissive: '#262a2e', emissiveMap: this.b3SignTex, side: THREE.DoubleSide });
    const signs = new THREE.InstancedMesh(new THREE.PlaneGeometry(3.6, 0.9), signMat, 4);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    for (let m = 0; m < 4; m++) { const [x, z] = B3W(-8.2, -80 + m * MODULE); m4.compose(_v.set(x, PT + 3.4, z), q, new THREE.Vector3(1, 1, 1)); signs.setMatrixAt(m, m4); }
    signs.frustumCulled = false;
    this.group.add(signs);

    // the last train (4 cars, local frame; moves along lz)
    const tb = new GeoBuilder(303), te = new GeoBuilder(304);
    for (let i = 0; i < 4; i++) {
      const cz = -30 + (i - 1.5) * 20;
      tb.box(3.6, 3.2, 19.4, COL.train, 0, 1.9, cz);
      tb.box(3.7, 0.5, 19.5, COL.train2, 0, 0.45, cz);
      tb.box(3.4, 0.3, 19.2, '#3c3f41', 0, 3.6, cz);
      for (const s of [-1, 1]) {
        for (let d = -1; d <= 1; d++) tb.box(0.06, 2.2, 1.3, '#2d3032', s * 1.83, 1.55, cz + d * 6);
        te.box(0.05, 0.7, 16, '#8f9aa2', s * 1.84, 2.45, cz);
      }
      te.box(3.0, 0.06, 18, '#b6c0c6', 0, 3.25, cz);
    }
    te.box(2.4, 0.5, 0.05, '#c9cfd2', 0, 2.6, -30 + 40.2);
    this.train = new THREE.Group();
    const tm = new THREE.Mesh(tb.build(), this.mat), tem = new THREE.Mesh(te.build(), this.emMat);
    tm.frustumCulled = tem.frustumCulled = false;
    this.train.add(tm, tem);
    this.train.visible = false;
    this.group.add(this.train);
    this.trainLights = new GlowField(this.group, [{ x: 0, y: y0 + 1.4, z: 0, color: '#cfd8e0', size: 2.2, flicker: 0.05 }, { x: 0, y: y0 + 1.4, z: 0, color: '#cfd8e0', size: 2.2, flicker: 0.05 }], { fade: [40, 160], dayMul: 1 });
    this.trainLights.setOn(0, 0); this.trainLights.setOn(1, 0);
    this.glows.push(this.trainLights);

    // blocking colliders toggled by the story (tunnel wall, shaft cover, train body)
    const blk = (lx0, lx1, lz0, lz1, ya, yb) => { const [x, z] = B3W((lx0 + lx1) / 2, (lz0 + lz1) / 2); return { type: 'box', x, y: (ya + yb) / 2, z, hx: (lx1 - lx0) / 2, hy: (yb - ya) / 2, hz: (lz1 - lz0) / 2, surface: 'rock' }; };
    this.b3Block = blk(-4.3, 4.6, -101.6, -100.8, y0, y0 + 9);
    this.b3Cover = blk(-4.3, 4.6, -198.5, -185.5, y0 - 0.8, y0);
    this.b3TrainCol = blk(-3.85, -0.15, -70, 10, y0, y0 + 3.75);
    this._blockOn = false; this._coverOn = false; this._trainColOn = false;
    this.b3BlockMesh = new THREE.Mesh(new THREE.BoxGeometry(8.9, 9, 0.6), new THREE.MeshLambertMaterial({ color: COL.wallB3, flatShading: true }));
    { const [x, z] = B3W(0.15, -101.2); this.b3BlockMesh.position.set(x, y0 + 4.5, z); }
    this.group.add(this.b3BlockMesh);
    const cb = new GeoBuilder(305);
    for (let lz = -198; lz < -186; lz += 0.9) { const [x, z] = B3W(0.15, lz + 0.4); cb.box(8.6, 0.12, 0.8, '#3f362d', x, y0 - 0.06, z, 0, (cb.rand() - 0.5) * 0.04, 0); }
    this.b3CoverMesh = new THREE.Mesh(cb.build(), this.mat);
    this.group.add(this.b3CoverMesh);

    // memory props (rebuilt from burned memories on entering B3)
    this.b3Props = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.b3Props.frustumCulled = false;
    this.group.add(this.b3Props);
    this.b3PropCols = [];

    // the original self (silent, charSetup face colours)
    const sb = new GeoBuilder(306);
    sb.box(0.46, 0.8, 0.26, '#3b3f46', 0, 1.25, 0); sb.box(0.44, 0.75, 0.24, '#2c2c30', 0, 0.42, 0);
    sb.box(0.16, 0.72, 0.16, '#3b3f46', -0.32, 1.22, 0); sb.box(0.16, 0.72, 0.16, '#3b3f46', 0.32, 1.22, 0);
    sb.box(0.26, 0.3, 0.26, '#a69c8e', 0, 1.82, 0); sb.box(0.28, 0.12, 0.28, '#2a2522', 0, 2.0, 0);
    sb.box(0.02, 0.5, 0.02, '#cfd8e6', 0.12, 1.3, 0.14);
    this.self = new THREE.Mesh(sb.build(), this.mat);
    { const [x, z] = B3W(0, -180); this.self.position.set(x, y0, z); this.selfPos = new THREE.Vector3(x, y0 + 1, z); }
    this.group.add(this.self);

    const g = this.game;
    g.addInteractable({
      pos: () => { const pz = g.player.pos.z - B3O.z; const lz = Math.max(-68, Math.min(8, pz)); const [x, z] = B3W(-4.3, Math.round((lz + 30) / 5) * 5 - 30); return _doorPos.set(x, PT + 0.9, z); },
      radius: 2.4, priority: 0.3,
      label: '막차에 탄다',
      enabled: () => this.zone?.k === 2 && this.b3.train === 'arrived' && !this.busy && !openMode(g), // 자유 탐험에는 막차가 오지 않는다
      onInteract: () => this._boardTrain(),
    });
    g.addInteractable({
      pos: this.selfPos, radius: 2.6,
      label: '마주 선다',
      enabled: () => this.zone?.k === 2 && !this.b3.self && !this.busy && !openMode(g),
      onInteract: () => this._meetSelf(),
    });
  },

  // ------------------------------------------------------------------ B4: 뿌리 arena
  _buildB4(rnd) {
    // No solid floor inside r 36 at the arena top (A4): bosses builds the flip-panel floor at y0 and a catch floor
    // at y0 - 2. Only the rim outside r 36 is ours: a ledge ring r 36..38.6 (walkable band) and the wall.
    const y0 = floorBase(3), A = FLOORS[3].arena, cols = this.colliders;
    const b = new GeoBuilder(401);
    addRing(b, cols, A.x, A.z, 38.6, y0, 3, [], '#2e2c2a', 1.0, 24);
    {
      const rim = new THREE.RingGeometry(36.2, 38.4, 40, 1).rotateX(-Math.PI / 2);
      b.add(rim, '#1e1c1b', A.x, y0 + 0.01, A.z);
      const n = 40;
      for (let i = 0; i < n; i++) {
        const a = ((i + 0.5) / n) * TAU, r = 37.3, seg = (TAU * r) / n;
        cols.push({ type: 'box', x: A.x + Math.sin(a) * r, y: y0 - 0.6, z: A.z + Math.cos(a) * r, hx: seg / 2 + 0.15, hy: 0.6, hz: 1.1, rotY: a, surface: 'rock' });
      }
      // safety net inside bosses' own catch-floor band (y0-3..y0-2): never at the top y, invisible, only matters
      // if the boss system is missing so a fall into B4 cannot loop through the void catch
      cols.push({ type: 'cyl', x: A.x, z: A.z, r: 36, y0: y0 - 3.2, y1: y0 - 2.2, surface: 'rock' });
    }
    this._mesh(b, null);
    // white window panels: standing ring and overhead drift (one InstancedMesh). The floor panels are A4's.
    const items = [];
    for (let i = 0; i < 64; i++) {
      const a = (i / 64) * TAU + (rnd() - 0.5) * 0.04, r = 39 + rnd() * 4, h = 6 + rnd() * 12;
      items.push({ x: A.x + Math.sin(a) * r, y: y0 + h / 2 - 0.5, z: A.z + Math.cos(a) * r, sx: 3.4, sy: h, sz: 0.2, rx: (rnd() - 0.5) * 0.2, ry: a + Math.PI / 2 + (rnd() - 0.5) * 0.3, rz: (rnd() - 0.5) * 0.25 });
    }
    for (let i = 0; i < 40; i++) {
      const a = rnd() * TAU, r = 8 + rnd() * 30;
      items.push({ x: A.x + Math.sin(a) * r, y: y0 + 14 + rnd() * 18, z: A.z + Math.cos(a) * r, sx: 2.6 + rnd() * 2, sy: 0.12, sz: 1.8 + rnd(), rx: (rnd() - 0.5) * 1.2, ry: rnd() * TAU, rz: (rnd() - 0.5) * 1.2 });
    }
    const pm = new THREE.MeshLambertMaterial({ color: '#c9d2de', emissive: '#2a3240', flatShading: true });
    const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), pm, items.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3();
    items.forEach((it, i) => { e.set(it.rx, it.ry, it.rz, 'YXZ'); q.setFromEuler(e); m4.compose(_v.set(it.x, it.y, it.z), q, s.set(it.sx, it.sy, it.sz)); inst.setMatrixAt(i, m4); });
    inst.frustumCulled = false;
    this.group.add(inst);
    // landing net under the B3 shaft (also present in the arena)
  },

  _buildShafts(rnd) {
    const b = new GeoBuilder(501), em = new GeoBuilder(502), cols = this.colliders;
    this.shafts = [];
    for (let k = 0; k < 3; k++) {
      const S = FLOORS[k].shaft, y0 = floorBase(k);
      shaftParts(b, em, cols, S.x, S.z, y0, rnd);
      const landY = floorBase(k + 1) + (k + 1 === 2 ? 1.1 : 0) + 5;
      netGrid(b, S.x, landY, S.z, 8);
      this.shafts.push({ k, x: S.x, z: S.z, top: y0, bottom: y0 - SHAFT_LEN, nets: [y0 - 40, y0 - 100, landY] });
      const g = this.game;
      g.physics.addUpdraft({ x: S.x, z: S.z, y0: y0 - SHAFT_LEN, height: 58, radius: 5, strength: 13, enabled: () => !!g.interior?.abyss, tag: 'abyss' });
      g.physics.addUpdraft({ x: S.x + 1.5, z: S.z - 1.5, y0: y0 - 60, height: 56, radius: 4, strength: 11, enabled: () => !!g.interior?.abyss, tag: 'abyss' });
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + 0.4;
        g.physics.addAnchor({ pos: new THREE.Vector3(S.x + Math.sin(a) * (SHAFT_R + 0.3), y0 - 26 - i * 22, S.z + Math.cos(a) * (SHAFT_R + 0.3)), tag: 'abyss', enabled: () => !!g.interior?.abyss && !!g.player.abilities?.grapple });
      }
    }
    this._mesh(b, em);
  },

  // ------------------------------------------------------------------ 잔향의 방 (convenience store)
  _buildEcho(rnd) {
    const y0 = ECHO_BASE, b = new GeoBuilder(601), em = new GeoBuilder(602), cols = this.colliders;
    b.box(13, 1, 9, '#3b3a37', 0, y0 - 0.5, 0); cols.push({ type: 'box', x: 0, y: y0 - 0.5, z: 0, hx: 6.5, hy: 0.5, hz: 4.5, surface: 'rock' });
    for (let x = -5.5; x <= 5.5; x += 1) for (let z = -3.5; z <= 3.5; z += 1) if ((Math.round(x + z + 20)) % 2) b.box(0.98, 0.02, 0.98, '#45433f', x, y0 + 0.01, z);
    const wall = (w, d, x, z) => { b.box(w, 3.4, d, '#4a4844', x, y0 + 1.7, z); cols.push({ type: 'box', x, y: y0 + 1.7, z, hx: w / 2, hy: 1.7, hz: d / 2, surface: 'rock' }); };
    wall(13, 0.4, 0, -4.4); wall(13, 0.4, 0, 4.4); wall(0.4, 9, -6.4, 0); wall(0.4, 9, 6.4, 0);
    b.box(13, 0.2, 9, '#2c2b29', 0, y0 + 3.3, 0);
    // counter + register
    b.box(3.5, 1.0, 0.8, '#55504a', 4.25, y0 + 0.5, -1.4); cols.push({ type: 'box', x: 4.25, y: y0 + 0.5, z: -1.4, hx: 1.75, hy: 0.5, hz: 0.4, surface: 'wood' });
    b.box(0.5, 0.35, 0.4, '#2f2d2b', 3.4, y0 + 1.18, -1.4);
    // entrance glass door (south) and back door (north, behind the counter)
    b.box(1.6, 2.3, 0.08, '#56606a', -4.5, y0 + 1.15, 4.18);
    b.box(1.2, 2.2, 0.1, '#2a2725', ECHO.exit.x, y0 + 1.1, -4.17);
    em.box(1.0, 0.03, 0.04, '#cfd8e0', ECHO.exit.x, y0 + 0.03, -4.12);
    // fluorescent tubes
    const tubes = new GeoBuilder(603);
    for (const [x, z] of [[-3.5, -1.5], [-3.5, 1.8], [1.5, -1.5], [1.5, 1.8]]) tubes.box(2.2, 0.08, 0.16, '#dfe6ea', x, y0 + 3.15, z);
    this.echoTubes = new THREE.Mesh(tubes.build(), new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 1 }));
    this.echoGroup.add(this.echoTubes);
    // mesh
    const m = new THREE.Mesh(b.build(), this.mat), me = new THREE.Mesh(em.build(), this.emMat);
    m.frustumCulled = me.frustumCulled = false;
    this.echoGroup.add(m, me);
    // shelf unit (instanced x4)
    const sb = new GeoBuilder(604);
    sb.box(3.2, 1.8, 0.1, '#4f4b45', 0, 0.9, 0);
    for (const y of [0.1, 0.55, 1.0, 1.45]) sb.box(3.2, 0.05, 0.7, '#5c5750', 0, y, 0);
    sb.box(0.06, 1.8, 0.7, '#4f4b45', -1.6, 0.9, 0); sb.box(0.06, 1.8, 0.7, '#4f4b45', 1.6, 0.9, 0);
    const pcols = ['#6e6457', '#5d5f5a', '#6a5a52', '#575c62', '#6d6a5c'];
    for (const y of [0.13, 0.58, 1.03, 1.48]) for (let x = -1.45; x < 1.45; x += 0.32) if (rnd() < 0.72) for (const s of [-1, 1]) sb.box(0.24, 0.18 + rnd() * 0.18, 0.22, pcols[(rnd() * pcols.length) | 0], x + rnd() * 0.04, y + 0.12, s * 0.2);
    this.shelves = new THREE.InstancedMesh(sb.build(), this.mat, 4);
    this.shelves.frustumCulled = false;
    this.echoGroup.add(this.shelves);
    this.shelfCols = [];
    // station ghost (no attack; touch = back to the door)
    const gb = new GeoBuilder(605);
    gb.box(0.5, 1.0, 0.32, COL.navy, 0, 1.1, 0); gb.box(0.46, 0.62, 0.3, '#1d2026', 0, 0.31, 0);
    gb.box(0.14, 0.9, 0.14, COL.navy, -0.33, 1.05, 0.04); gb.box(0.14, 0.9, 0.14, COL.navy, 0.33, 1.05, 0.04);
    gb.box(0.3, 0.32, 0.3, COL.face, 0, 1.8, 0); gb.box(0.36, 0.1, 0.36, '#1a1c20', 0, 2.0, 0); gb.box(0.36, 0.03, 0.18, '#1a1c20', 0, 1.95, 0.22);
    this.ghost = new THREE.Mesh(gb.build(), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity: 0.82 }));
    this.echoGroup.add(this.ghost);
    this.echo = { layout: 0, chimeT: 9, fails: 0, flickT: 0, ghost: new THREE.Vector3(3, y0, 0), pause: 0, done: false, ret: null, reason: null };
    this._applyShelfLayout(0, false);
    this.ghost.position.copy(this.echo.ghost);
  },

  _applyShelfLayout(i, physicsToo = true) {
    const L = SHELF_LAYOUTS[i % SHELF_LAYOUTS.length], y0 = ECHO_BASE;
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    const ph = this.game.physics;
    for (const c of this.shelfCols) ph.removeCollider(c);
    this.shelfCols = [];
    L.forEach(([x, z, ry], k) => {
      q.setFromAxisAngle(up, ry);
      m4.compose(_v.set(x, y0, z), q, one);
      this.shelves.setMatrixAt(k, m4);
      const c = { type: 'box', x, y: y0 + 0.9, z, hx: 1.6, hy: 0.9, hz: 0.38, rotY: ry, surface: 'wood' };
      this.shelfCols.push(c);
      if (physicsToo) ph.addCollider(c);
    });
    this.shelves.instanceMatrix.needsUpdate = true;
    if (!physicsToo) for (const c of this.shelfCols) this.colliders.push(c);
  },

  async enterEchoRoom(opts = {}) {
    const g = this.game;
    if (this.inEcho) return false;
    if (this.busy) { if (opts.reason === 'quota') this._echoPending = { reason: 'quota', t: 0 }; return false; }
    this._echoPending = null;
    this.busy = true;
    const p = g.player;
    const E = this.echo;
    E.ret = { interior: g.interior ? { ...g.interior } : null, pos: p.pos.clone(), yaw: p.yaw };
    E.reason = opts.reason || 'request';
    E.fails = 0; E.done = false; E.chimeT = 8; E.pause = 0;
    try {
      if (E.reason === 'quota') maleumSay(g, 'quota.fail', {}, '[안내] 할당 미달. 잔향의 방으로 이송합니다.');
      else maleumStack(g, [byStage(g, ['[안내] 이송 요청이 접수되었습니다.', '[통지] 이송.', '[수확] 들어가라.'])]);
      await g.ui?.fade?.(true, true);
      this.inEcho = true;
      g.enterInterior?.({ echo: true, reason: E.reason });
      this._placeEchoStart();
      g.events.emit('echo:enter', { reason: E.reason });
      await this.timeline.wait(0.4);
      g.ui?.fade?.(false, true);
      sfx(g, 'subwayChime', { volume: 0.8 });
    } finally { this.busy = false; }
    return true;
  },

  _placeEchoStart() {
    const g = this.game, S = ECHO.start;
    g.player.teleport(S.x, ECHO_BASE + 0.05, S.z, S.yaw);
    g.rig?.snap?.(g.player);
    this.echo.ghost.set(3.2, ECHO_BASE, 0.2);
  },

  _leaveEchoState() { this.inEcho = false; this.echo.done = true; },

  async _exitEcho(success, forced = false) {
    const g = this.game, E = this.echo;
    if (E.done) return;
    E.done = true;
    this.busy = true;
    try {
      await g.ui?.fade?.(true, true);
      this.inEcho = false;
      if (success) {
        const it = g.sys.items;
        if (it?.addItem) { try { it.addItem('echoShard', 1); } catch (_) { g.state.items.echoShard = (g.state.items.echoShard || 0) + 1; } }
        else g.state.items.echoShard = (g.state.items.echoShard || 0) + 1;
        g.setFlag('echo.escaped', (g.flag('echo.escaped') || 0) + 1);
      }
      if (forced) {
        const ess = g.sys.stats?.essence ?? g.state.essence ?? 0;
        const cut = Math.floor(ess * 0.2);
        if (cut > 0) { if (g.sys.stats?.spendEssence) g.sys.stats.spendEssence(cut); else { g.state.essence -= cut; g.events.emit('essence', { v: g.state.essence, delta: -cut }); } }
      }
      g.events.emit('echo:escape', { forced, success });
      const R = E.ret;
      if (E.reason === 'quota' || !R) {
        const rs = g.sys.restSites;
        if (rs?.placePlayer) rs.placePlayer(rs.lastSite()?.id);
        else { g.exitInterior?.(); g.player.respawn?.(); }
      } else if (R.interior?.abyss) {
        this.enterFloor(infoK(R.interior), { at: { x: R.pos.x, y: R.pos.y, z: R.pos.z, yaw: R.yaw } });
      } else {
        g.exitInterior?.();
        g.player.teleport(R.pos.x, R.pos.y, R.pos.z, R.yaw);
        g.rig?.snap?.(g.player);
      }
      await this.timeline.wait(0.4);
      g.ui?.fade?.(false, true);
      if (success) g.ui?.subtitle?.('손바닥에 잔향 조각 하나가 남아 있다. 무언가 돌아올 자리다.', 4);
      else if (forced) maleumStack(g, [byStage(g, ['[안내] 이송이 종료되었습니다. 진액 일부가 정산되었습니다.', '[통지] 이송 종료. 진액 정산.', '[수확] 덜 반성했군.'])]);
    } finally { this.busy = false; }
    g.save?.();
  },

  async _echoCaught() {
    const g = this.game, E = this.echo;
    if (this.busy || E.done) return;
    E.fails++;
    g.events.emit('echo:caught', { n: E.fails });
    if (E.fails >= 3) { this._exitEcho(false, true); return; }
    this.busy = true;
    try {
      sfx(g, 'subwayChime', { volume: 0.5, pitch: 0.7 });
      await g.ui?.fade?.(true, true);
      this._placeEchoStart();
      E.layout = (E.layout + 1) % SHELF_LAYOUTS.length;
      this._applyShelfLayout(E.layout);
      E.chimeT = 10;
      await this.timeline.wait(0.3);
      g.ui?.fade?.(false, true);
      g.ui?.subtitle?.('어서 오세요. 어서 오세요. 어서 오세요.', 2.5);
    } finally { this.busy = false; }
  },

  _updateEcho(dt) {
    const g = this.game, E = this.echo, p = g.player;
    if (E.done) return;
    // chime: shelves move; tubes go dark for a beat
    E.chimeT -= dt;
    if (E.chimeT <= 0) {
      E.chimeT = 10 + Math.random() * 4;
      E.layout = (E.layout + 1 + ((Math.random() * 2) | 0)) % SHELF_LAYOUTS.length;
      this._applyShelfLayout(E.layout);
      E.flickT = 0.5; E.pause = 1.5;
      sfx(g, 'subwayChime', { volume: 0.8 });
    }
    E.flickT = Math.max(0, E.flickT - dt);
    const fl = E.flickT > 0 ? 0.05 : (Math.sin(g.time * 23) > 0.93 ? 0.35 : 1);
    this.echoTubes.material.opacity = fl;
    this.hemi.intensity = HEMI.echo * (0.4 + 0.6 * fl);
    // ghost drifts toward the player (it ignores the shelves)
    if (E.pause > 0) E.pause -= dt;
    else if (!this.busy) {
      const dx = p.pos.x - E.ghost.x, dz = p.pos.z - E.ghost.z, d = Math.hypot(dx, dz);
      const sp = 1.15 + Math.sin(g.time * 1.3) * 0.15;
      if (d > 0.01) { E.ghost.x += (dx / d) * sp * dt; E.ghost.z += (dz / d) * sp * dt; }
      if (d < 0.85) this._echoCaught();
    }
    this.ghost.position.set(E.ghost.x, ECHO_BASE + Math.sin(g.time * 1.7) * 0.03, E.ghost.z);
    this.ghost.rotation.y = Math.atan2(p.pos.x - E.ghost.x, p.pos.z - E.ghost.z);
    // exit behind the counter
    if (!this.busy && Math.hypot(p.pos.x - ECHO.exit.x, p.pos.z - ECHO.exit.z) < 1.1) this._exitEcho(true, false);
    // keep inside the room
    p.pos.x = Math.max(ECHO.x0 + 0.45, Math.min(ECHO.x1 - 0.45, p.pos.x));
    p.pos.z = Math.max(ECHO.z0 + 0.45, Math.min(ECHO.z1 - 0.45, p.pos.z));
    if (p.pos.y < ECHO_BASE - 5) this._placeEchoStart();
  },

  // ------------------------------------------------------------------ B3 loop + train + self
  _updateB3(dt) {
    const g = this.game, p = g.player, S = this.b3;
    if (S.props !== this._burnedCount()) this._rebuildProps();
    const lx = p.pos.x - B3O.x, lz = p.pos.z - B3O.z;
    // The platform rules only read someone ON the platform level. A player still dropping or gliding in from the B2 shaft
    // (up to 140 m overhead) must not turn the loop or call the train. 자유 탐험에는 되풀이도 막차도 없다(_resetB3).
    const onLevel = p.pos.y < floorBase(2) + LOOP_H && this.zone?.part === 'floor' && !openMode(g);
    if (S.train === 'none' && onLevel) {
      if (lz < -20 && lz > -100 && lx < 4.6 && p.state !== 'dead' && !this.busy) {
        p.pos.z += MODULE; p.safe.z += MODULE;
        if (p.wing?.pos) p.wing.pos.z += MODULE;
        if (g.rig?.pos) g.rig.pos.z += MODULE;
        if (g.camera) g.camera.position.z += MODULE;
        S.rep++;
        this._announce(S.rep);
        if (S.rep >= TRAIN_AT && S.train === 'none') this._trainArrive();
      }
    }
    // train motion
    if (S.train === 'arriving' || S.train === 'leaving') {
      S.trainT += dt;
      if (S.train === 'arriving') {
        const k = smooth01(S.trainT / 7);
        S.trainZ = -180 + 150 * k;
        if (k >= 1) {
          S.train = 'arrived';
          this._setCol('b3TrainCol', '_trainColOn', true);
          g.events.emit('abyss:train', { state: 'arrived' });
          hasolWhisper(g, '…타지 마. 저건 집으로 가는 차가 아니야. 반대편으로 걸어.', 5);
        }
      } else {
        const k = Math.min(1, S.trainT / 9);
        S.trainZ = -30 - 170 * k * k;
        if (k >= 1) { S.train = 'left'; this.train.visible = false; this.trainLights.setOn(0, 0); this.trainLights.setOn(1, 0); }
      }
      this._placeTrain();
    }
    // walking away past the train = the refusal
    if (S.train === 'arrived' && onLevel && lz < -108 && lx > -4.6) {
      g.setFlag('b3.refused', true);
      g.setFlag('abyss.b3.cleared', true);
      this._setCol('b3TrainCol', '_trainColOn', false);
      S.train = 'leaving'; S.trainT = 0;
      g.events.emit('abyss:train', { state: 'left' });
      g.ui?.subtitle?.('문이 닫힙니다. 문이 닫힙니다.', 3);
      sfx(g, 'subwayChime', { volume: 0.6, pitch: 0.85 });
    }
  },

  _announce(rep) {
    const g = this.game;
    const lines = ['이번 역은 귀가, 귀가역입니다.', '이번 역은 귀가, 귀가역입니다.', '이번 역은 귀가. 내리실 문은 없습니다.', '이번 역은… 귀가.', '귀가. 귀가. 귀가.', '열차가 들어오고 있습니다. 한 걸음 물러서 주십시오.'];
    sfx(g, 'stationAnnounce', { volume: 0.7 });
    g.ui?.subtitle?.(lines[Math.min(lines.length - 1, rep - 1)], 3);
  },

  _trainArrive() {
    const S = this.b3;
    S.train = 'arriving'; S.trainT = 0; S.trainZ = -180;
    this.train.visible = true;
    this.trainLights.setOn(0, 1); this.trainLights.setOn(1, 1);
    this._setCol('b3Block', '_blockOn', false);
    this.b3BlockMesh.visible = false;
    this.game.setFlag('b3.trainCame', true);
    sfx(this.game, 'wave', { volume: 0.9 });
    this._placeTrain();
  },

  _placeTrain() {
    const S = this.b3, y0 = floorBase(2);
    const [x, z] = B3W(-2, S.trainZ + 30);
    this.train.position.set(x, y0, z);
    const front = S.trainZ + 40.5;
    const [hx, hz] = B3W(-2.9, front), [hx2] = B3W(-1.1, front);
    this.trainLights.setPos(0, hx, y0 + 1.4, hz); this.trainLights.setPos(1, hx2, y0 + 1.4, hz);
  },

  async _boardTrain() {
    const g = this.game, S = this.b3;
    if (this.busy) return;
    this.busy = true;
    const end = g.beginCutscene?.() || (() => {});
    try {
      sfx(g, 'subwayChime', { volume: 0.9 });
      g.ui?.subtitle?.('문이 닫힙니다. 이번 역은 귀가, 귀가역입니다.', 3);
      await this.timeline.wait(1.2);
      await g.ui?.fade?.(true, false);
      sfx(g, 'stationAnnounce', { volume: 0.8 });
      g.ui?.subtitle?.('…내리실 문은 오른쪽입니다. 안녕히 가십시오.', 3.5);
      await this.timeline.wait(2.6);
      addSugar(g, 20, 'lastTrain');
      g.setFlag('b3.boarded', (g.flag('b3.boarded') || 0) + 1);
      g.events.emit('abyss:train', { state: 'boarded' });
      this._resetB3(true);
      const E = this.entry(2);
      g.player.teleport(E.x, E.y, E.z, E.yaw);
      g.rig?.snap?.(g.player);
      await this.timeline.wait(0.5);
      g.ui?.fade?.(false, false);
      maleumStack(g, [byStage(g, ['[안내] 귀가 처리가 보류되었습니다.', '[통지] 귀가 불가. 재배치.', '[수확] 돌아갈 곳은 없다. 더 달아졌군.'])]);
    } finally { end(); this.busy = false; }
    g.save?.();
  },

  async _meetSelf() {
    const g = this.game;
    if (this.busy) return;
    this.busy = true;
    const end = g.beginCutscene?.() || (() => {});
    try {
      const sp = this.selfPos, p = g.player;
      g.rig?.playShot?.({ duration: 5, fn: (k) => ({ pos: _v.set(sp.x + 2.6 - k * 0.8, sp.y + 0.7, sp.z + 3.2 - k), look: _lk.set((sp.x + p.pos.x) / 2, sp.y + 0.6, (sp.z + p.pos.z) / 2) }) });
      await this.timeline.wait(4.2);
      hasolWhisper(g, '…저 사람, 너지. 아무 말도 안 하네.', 4);
      await this.timeline.wait(1.4);
      this.b3.self = true;
      g.setFlag('b3.self', true);
      this.self.visible = false;
      this._setCol('b3Cover', '_coverOn', false);
      this.b3CoverMesh.visible = false;
      g.sys.restSites?.discover?.('b3end');
      g.events.emit('abyss:self', {});
    } finally { g.rig?.stopShot?.(); end(); this.busy = false; }
    g.save?.();
  },

  _resetB3(afterBoard = false) {
    const S = this.b3, g = this.game;
    S.rep = 0; S.train = 'none'; S.trainZ = -180; S.trainT = 0;
    this.train.visible = false;
    this.trainLights.setOn(0, 0); this.trainLights.setOn(1, 0);
    this._setCol('b3TrainCol', '_trainColOn', false);
    // 자유 탐험: 되풀이·막차·'자기 자신'은 이야기 전용이다. 터널 벽과 구멍 덮개를 처음부터 치워 선로 끝까지 곧장 걸어간다.
    const open = openMode(g);
    const refused = open || !!g.flag('b3.refused');
    this._setCol('b3Block', '_blockOn', !refused);
    this.b3BlockMesh.visible = !refused;
    if (refused) S.train = 'left';
    S.self = open || !!g.flag('b3.self');
    this.self.visible = !S.self;
    this._setCol('b3Cover', '_coverOn', !S.self);
    this.b3CoverMesh.visible = !S.self;
    if (afterBoard) S.props = -1;
  },

  _setCol(key, flagKey, on) {
    const ph = this.game.physics;
    if (this[flagKey] === on) return;
    this[flagKey] = on;
    if (on) ph.addCollider(this[key]); else ph.removeCollider(this[key]);
  },

  _burnedCount() {
    const st = this.game.state;
    let n = (st.origin?.burnedLetters || []).length;
    for (const v of Object.values(st.memories || {})) if (v === 'burned') n++;
    return Math.min(8, n);
  },

  _rebuildProps() {
    const st = this.game.state, y0 = floorBase(2), PT = y0 + 1.1;
    const ids = [];
    for (const l of st.origin?.burnedLetters || []) ids.push('name:' + l);
    for (const [id, v] of Object.entries(st.memories || {})) if (v === 'burned') ids.push(id);
    const n = Math.min(8, ids.length);
    this.b3.props = this._burnedCount();
    for (const c of this.b3PropCols) this.game.physics.removeCollider(c);
    this.b3PropCols = [];
    this.b3Props.geometry.dispose();
    if (!n) { this.b3Props.geometry = new THREE.BufferGeometry(); return; }
    const b = new GeoBuilder(707);
    const slots = [[-9.8, -15], [-9.6, -6], [-10.2, 12], [-9.4, 17], [-6.4, -17], [-6.2, 7], [-10.6, -1], [-6.6, 16]];
    for (let m = 0; m < 4; m++) {
      const c = -80 + m * MODULE;
      for (let i = 0; i < n; i++) {
        const [lx, lo] = slots[i];
        const [x, z] = B3W(lx, c + lo);
        const type = propType(ids[i]);
        const ry = ((hashString(ids[i]) % 7) - 3) * 0.08;
        buildProp(b, type, x, PT, z, ry);
        const hw = type === 'door' ? [0.7, 0.2] : type === 'shelf' ? [1.0, 0.35] : type === 'desk' ? [0.55, 0.4] : [0.5, 0.42];
        const col = { type: 'box', x, y: PT + 1, z, hx: hw[0], hy: 1, hz: hw[1], rotY: ry + (type === 'door' ? Math.PI / 2 : 0), surface: 'wood' };
        this.b3PropCols.push(col);
        this.game.physics.addCollider(col);
      }
    }
    this.b3Props.geometry = b.build();
  },

  // ------------------------------------------------------------------ zones, clamps, nets, throat trigger
  _zoneOf(y) {
    for (let k = 0; k < 4; k++) {
      const base = floorBase(k);
      // B4: bosses' panels flip open over a catch floor at y - 2, so the floor zone reaches further down
      if (y >= base - (k === 3 ? 12 : 2)) return { k, part: 'floor' };
      if (k < 3 && y >= base - SHAFT_LEN) return { k, part: 'shaft' };
    }
    return null;
  },

  fixed(dt, game) {
    if (!game.interior?.abyss || this.inEcho) return;
    const p = game.player;
    const z = this._zoneOf(p.pos.y);
    if (!z) { this._voidCatch(); return; }
    // horizontal clamp (walls cover walking; this keeps gliding/falling inside the floor or the tube)
    let cx, cz, r = 0, box = null;
    if (z.part === 'shaft') {
      const S = FLOORS[z.k].shaft; cx = S.x; cz = S.z; r = SHAFT_R;
      // Under the floor but nowhere near the hole: fell through a gap in the floor geometry. Put the player back on
      // that floor (at ground level) instead of sliding them sideways into the tube.
      if (Math.hypot(p.pos.x - cx, p.pos.z - cz) > VOID_R) { this._voidReturn(z.k); return; }
      // 자유 탐험: 구멍에 들어서면(걸어서든, 활공으로든) 짧게 어두워졌다가 아래층 입구에 선다. 떨어져 죽는 일이 없다.
      if (openMode(game) && !this.busy && p.state !== 'dead') this._shaftDescend(z.k);
    }
    else {
      const B = FLOORS[z.k].bounds;
      if (B.type === 'disc') { cx = B.cx; cz = B.cz; r = B.r; } else box = B;
    }
    const clampPos = (v) => {
      if (box) {
        // B3: the box is the hall; the platform and the tunnel are narrower, and nothing is solid outside their walls
        let x0 = box.x0, z0 = box.z0;
        if (z.k === 2) {
          if (this._blockOn) z0 = B3O.z - 100.4; // the tunnel wall also stops whoever comes in over it
          // coming down from the B2 shaft: the platform and the tunnel have a ceiling (drawn, not solid), so above it
          // only the hall under the shaft is open. Without this a glide drifts over the ceiling and never lands inside.
          if (v.y > floorBase(2) + B3_CEIL) { z0 = B3O.z + 62.8; x0 = B3O.x - 13.6; }
          v.z = Math.max(z0, Math.min(box.z1, v.z));
          if (v.z < B3O.z + 61.6) x0 = B3O.x - 12;
          if (v.z < B3O.z - 100.6) x0 = B3O.x - 4.2;
        }
        v.x = Math.max(x0, Math.min(box.x1, v.x)); v.z = Math.max(z0, Math.min(box.z1, v.z));
        return;
      }
      const dx = v.x - cx, dz = v.z - cz, d = Math.hypot(dx, dz);
      if (d > r) { v.x = cx + (dx / d) * r; v.z = cz + (dz / d) * r; }
    };
    clampPos(p.pos);
    if (p.state === 'glide' && p.wing?.pos) clampPos(p.wing.pos);
    // A body in free fall that leaves the bottom of a tube stays over the landing net (r 8) of the floor below: the tube
    // clamp ends 140 m above that floor, and a little sideways speed used to carry the fall past the net (fatal).
    // Only a containment: someone who folds their wings far from the axis is not pulled back.
    if (z.part === 'floor' && z.k > 0 && p.state === 'air' && p.vel.y < -6) {
      const U = this.shafts[z.k - 1];
      if (p.pos.y > U.nets[2]) {
        const dx = p.pos.x - U.x, dz = p.pos.z - U.z, d = Math.hypot(dx, dz);
        if (d > NET_KEEP && d < NET_KEEP + 2) { p.pos.x = U.x + (dx / d) * NET_KEEP; p.pos.z = U.z + (dz / d) * NET_KEEP; }
      }
    }
    // nets slow a free fall
    this._netCool = Math.max(0, this._netCool - dt);
    if (p.state === 'air' && p.vel.y < -6 && this._netCool <= 0) {
      for (const S of this.shafts) {
        if (Math.hypot(p.pos.x - S.x, p.pos.z - S.z) > 8) continue;
        for (const ny of S.nets) {
          if (p.pos.y <= ny && p.pos.y - p.vel.y * dt >= ny - 0.05) {
            p.vel.y = -3.5; p.vel.x *= 0.4; p.vel.z *= 0.4;
            this._netCool = 0.25;
            sfx(game, 'land', { volume: 0.5 });
            game.rig?.shake?.(0.05, 0.2);
            break;
          }
        }
      }
    }
  },

  _voidCatch() {
    const g = this.game, p = g.player;
    if (p.state === 'dead') return;
    const E = this.entry(3);
    if (!openMode(g)) p.applyDamage?.(25, { kind: 'fall' });
    if (p.state !== 'dead') { p.teleport(E.x, E.y, E.z, E.yaw); g.rig?.snap?.(p); }
  },

  /** Fell through a gap under floor k (not the shaft): back to that floor's entry, standing on the ground. */
  _voidReturn(k) {
    const g = this.game, p = g.player;
    if (p.state === 'dead') return;
    const E = this.entry(k);
    p.teleport(E.x, E.y, E.z, E.yaw);
    g.rig?.snap?.(p);
    this.zone = { k, part: 'floor' };
  },

  /**
   * 자유 탐험의 층 내려가기: floor k의 구멍 → floor k+1 입구. 플레이어를 붙잡아 두고(떨어지는 속도가 0이 된다) 화면을 덮은 뒤
   * 아래층 입구 바닥에 세운다. 그 층의 등불이 다시 시작하는 자리가 된다(_checkpoint). 걸린 시간 2초 안팎.
   */
  async _shaftDescend(k) {
    const g = this.game, p = g.player;
    if (this.busy || k < 0 || k > 2) return false;
    this.busy = true;
    const end = g.beginCutscene?.() || (() => {});
    try {
      p.vel.set(0, 0, 0);
      sfx(g, 'glide', { volume: 0.7 });
      await g.ui?.fade?.(true, true);
      this.enterFloor(k + 1);
      g.events.emit('abyss:enter', { k: k + 1, floor: k + 2, via: 'shaft' });
      await this.timeline.wait(0.5);
      g.ui?.fade?.(false, true);
      sfx(g, 'breath', { volume: 0.6 });
    } finally { end(); this.busy = false; }
    g.save?.();
    return true;
  },

  /**
   * 자유 탐험: 지금 층에서 갈 곳. {k, floor, text, label, x, z} 또는 null(깊은목 밖 · 이야기 모드 · B4).
   * progress가 목표 한 줄과 나침반 표식에 쓴다.
   */
  guide() {
    const g = this.game;
    if (!openMode(g) || !g.interior?.abyss || this.inEcho) return null;
    const k = this.zone?.k ?? infoK(g.interior);
    const G = OPEN_GUIDE[k], S = FLOORS[k]?.shaft;
    if (!G || !S) return null;
    const W = k === 0 ? this._b1Way() : k === 2 ? this._b3Way(S) : null;
    if (W) return { k, floor: k + 1, text: G.text, label: W.door ? G.door : G.way, x: W.x, z: W.z };
    return { k, floor: k + 1, text: G.text, label: G.label, x: S.x, z: S.z };
  },
  /** B3의 길목: 구멍까지의 직선이 승강장 끝 벽에 막히면 선로 위 터널 입구 {x, z}, 아니면 null(곧장 간다). */
  _b3Way(S) {
    const p = this.game.player?.pos, wall = B3O.z - 100.4;
    if (!p || p.z <= wall) { this._b3On = false; return null; }
    const at = p.x + ((S.x - p.x) * (wall - p.z)) / (S.z - p.z); // 벽이 선 자리를 지나는 x. 터널은 B3O.x ± 4.3
    this._b3On = Math.abs(at - B3O.x) > (this._b3On ? 2.6 : 3.4);
    return this._b3On ? { x: B3O.x, z: wall - 3, door: false } : null;
  },
  /**
   * B1의 다음 길목 {x, z, door} 또는 null(가장 안쪽 벽 안: 구멍이 곧장 보인다).
   * 지금 복도의 한가운데에 선 붙박이 길목 가운데 곧장 걸어갈 수 있는 가장 먼 것을 가리키므로 걷는 만큼 거리가 준다. 문이 가까우면 문을 가리킨다: 문 안쪽까지 곧은 길이 나 있으면 안쪽을,
   * 벽에 가리면 문 앞을. 짧은 쪽으로 돌고, 복도가 바뀌기 전에는 도는 방향을 바꾸지 않는다(정반대편에서 좌우로 뒤집히지 않게).
   * 문을 지나쳐서 그 방향이 훨씬 먼 길이 되었을 때만 돌아선다. 양쪽이 비슷하면 바라보는 쪽으로 돈다.
   */
  _b1Way() {
    const p = this.game.player;
    if (!p?.pos) return null;
    const x = p.pos.x, z = p.pos.z, r = Math.hypot(x, z), a = Math.atan2(x, z);
    // 문 안에 서 있는 동안(벽 두께 안)은 아직 바깥 복도로 본다: 문설주를 스치며 다음 복도로 꺾지 않게
    const inDoor = (R) => Math.abs(Math.sin(a - R.door) * r) < R.w / 2 && Math.cos(a - R.door) > 0;
    const ring = B1_RINGS.findIndex((R) => r > R.r - (inDoor(R) ? B1_WALL + B1_BODY : 0));
    let M = this._b1Mem;
    if (ring < 0) { this._b1Mem = null; return null; }
    const R = B1_RINGS[ring], left = angOff(R.door, a); // left: 문까지 남은 각(부호 = 짧은 쪽)
    if (!M || M.ring !== ring || Math.hypot(x - M.x, z - M.z) > B1_JUMP) {
      let dir = left < 0 ? -1 : 1;
      if (Math.PI - Math.abs(left) < 0.2) { const f = Math.sin((p.yaw || 0) - a); if (Math.abs(f) > 0.1) dir = f < 0 ? -1 : 1; }
      M = this._b1Mem = { ring, dir, x, z };
    }
    M.x = x; M.z = z;
    const q = (v) => Math.round(v / GUIDE_STEP) * GUIDE_STEP + 0; // + 0: -0 을 0 으로
    if (Math.abs(left) <= B1_AT_DOOR) {
      // 문 안쪽 점까지의 직선이 벽 바깥면을 지나는 자리가 문 너비 안인가
      const u = Math.abs(Math.sin(left)) * r, v = Math.cos(left) * r - (R.r - B1_INSIDE);
      const clear = v <= B1_INSIDE + B1_WALL ? u < R.w / 2 : (u * (B1_INSIDE + B1_WALL)) / v < R.w / 2 - B1_BODY;
      const d = clear ? R.r - B1_INSIDE : R.r + B1_FRONT;
      return { x: q(Math.sin(R.door) * d), z: q(Math.cos(R.door) * d), door: true };
    }
    let togo = M.dir > 0 ? (left + TAU) % TAU : (TAU - left) % TAU; // 정한 방향으로 돌 때 남은 각
    if (togo > Math.PI + B1_BACK) { M.dir = -M.dir; togo = TAU - togo; }
    const at = a + M.dir * (togo - Math.max(0, Math.ceil((togo - B1_SIGHT) / B1_STEP)) * B1_STEP);
    return { x: q(Math.sin(at) * R.mid), z: q(Math.cos(at) * R.mid), door: false };
  },

  /** 층 규칙 한 줄을 예약한다(B1·B2, 기록마다 한 번). 길 안내 줄이 떠 있는 동안에는 기다린다. */
  _queueRule(k) {
    const R = OPEN_RULE[k], H = this.game.state?.progress?.hints;
    this._rule = R && !H?.[R.id] ? { k, t: GUIDE_SEC + 0.6 } : null;
  },
  _ruleTick(dt) {
    const Q = this._rule, g = this.game;
    if (!Q) return;
    if (!openMode(g) || this.zone?.k !== Q.k) { this._rule = null; return; } // 층을 떠났다: 다음에 들어올 때 다시 알려 준다
    // 안내 줄은 HUD가 보이는 동안에만 줄어든다: 같은 조건에서만 함께 기다린다(내려오는 장면이 끝난 뒤부터 센다)
    if (g.mode !== 'play' || g.hudVisible === false || g.cutsceneDepth > 0 || g.ui?.modalOpen || g.player?.state === 'dead') return;
    Q.t -= dt;
    if (Q.t > 0) return;
    const busy = g.sys.hud?._cue?.t > 0;
    if (busy && Q.t > -10) return; // 다른 신호가 떠 있으면 그것도 끝나기를 기다린다
    this._rule = null;
    const R = OPEN_RULE[Q.k];
    g.sys.hud?.cue?.(R.text, { key: 'abyssRule', sec: RULE_SEC });
    const P = g.state.progress || (g.state.progress = {});
    (P.hints || (P.hints = {}))[R.id] = true;
  },

  /**
   * 미리 데우기(불러오는 화면 뒤, game.prewarm이 부른다): 숨어 있는 층·방의 메시를 한 번 그릴 수 있게 켜고, 되돌리는 함수를 준다.
   * .visible 말고는 아무것도 건드리지 않는다(사건·기록·발견 없음). 되돌리기는 여러 번 불러도 된다.
   * 켜진 불빛이 없어서 스스로 숨은 빛 점(bells의 GlowField: visible이 계산되는 값)은 건너뛴다. 같은 셰이더를 켜진 것이 데운다.
   */
  prewarm() {
    const keep = [];
    for (const root of [this.group, this.echoGroup]) root?.traverse?.((o) => {
      if (o.visible || Object.getOwnPropertyDescriptor(o, 'visible')?.get) return;
      keep.push(o); o.visible = true;
    });
    return () => { for (const o of keep) o.visible = false; keep.length = 0; };
  },

  /** 자유 탐험: 층에 들어서면 그 층의 등불이 다시 시작하는 자리가 된다(B4는 B3 선로 끝). 같은 층의 등불에서 이미 쉬었으면 그대로 둔다. */
  _checkpoint(k) {
    const g = this.game, rs = g.sys.restSites, st = g.state;
    if (!openMode(g) || !rs?.site || !st) return;
    const id = k >= 3 ? 'b3end' : 'b' + (k + 1);
    if (!rs.site(id)) return;
    rs.discover?.(id);
    if (!st.rest) st.rest = { last: null, visited: [] };
    const cur = rs.site(st.rest.last);
    if (k < 3 && cur && cur.interior === k) return;
    if (st.rest.last !== id) { st.rest.last = id; g.events.emit('abyss:checkpoint', { k, floor: k + 1, site: id }); }
  },

  _checkThroat() {
    const g = this.game, p = g.player;
    if (g.interior || this.busy || g.mode !== 'play' || p.state === 'dead' || p.state === 'locked') return;
    if (p.pos.y >= 170 || Math.hypot(p.pos.x, p.pos.z) >= 34) return;
    if (this.isOpen()) { this.descend(0); return; }
    // not yet: the throat spits the player back onto the bowl
    this.busy = true;
    const a = Math.atan2(p.pos.x, p.pos.z) || 0.3;
    const x = Math.sin(a) * 72, z = Math.cos(a) * 72;
    const gy = g.physics.groundAt(x, z).y;
    if (g.state?.mode !== 'open') p.applyDamage?.(12, { kind: 'abyss' }); // 자유 탐험: 피해 없이 밀어내기만 한다
    if (p.state !== 'dead') { p.teleport(x, gy + 0.1, z, a); g.rig?.snap?.(p); }
    if (g.state?.mode !== 'open') maleumStack(g, [byStage(g, ['[경고] 접근 권한이 없습니다.', '[경고] 접근 불가.', '[수확] 아직 덜 익었다.'])]);
    if (g.state?.mode === 'open') {
      const n = g.sys.progress?.bossesDown?.() ?? 0;
      g.sys.hud?.cue?.(`최종 던전은 아직 닫혀 있다. 보스 3체를 쓰러뜨려야 한다 (${Math.min(n, 3)}/3)`, { key: 'abyssGate', sec: 5, tone: 'warn' });
      g.ui?.subtitle?.(`깊은목이 받아 주지 않는다. 보스 3체를 쓰러뜨려야 열린다. 지금 ${Math.min(n, 3)}체.`, 4.5);
    }
    if ((g.state.chapter || 1) >= 9) g.ui?.subtitle?.('목구멍이 아직 받아 주지 않는다. 끝불 오두막에서 먼저 배웅을 받아야 한다.', 3.4);
    sfx(g, 'stamp');
    this.busy = false;
  },

  _enteredFloor(k, quiet = false) {
    const g = this.game, F = FLOORS[k];
    const key = 'abyss.' + F.code.toLowerCase();
    const first = !g.flag(key);
    if (first) g.setFlag(key, true);
    if (k < 3) g.sys.restSites?.discover?.('b' + (k + 1));
    if (k === 2) this._resetB3();
    if (openMode(g)) {
      this._checkpoint(k);
      const G = OPEN_GUIDE[k];
      if (G) g.sys.hud?.cue?.(`${F.code} · ${G.text}`, { key: 'abyssGuide', sec: GUIDE_SEC });
      this._queueRule(k);
    }
    if (first || !quiet) g.ui?.showBanner?.(F.code, F.name, 3);
    g.events.emit('abyss:floor', { k, floor: k + 1, code: F.code, name: F.name, first });
    if (k === 3) { const A = this.arena(4); g.events.emit('abyss:arena', { k: 3, ...A }); }
    if (first && k === 0) maleumStack(g, [byStage(g, ['[안내] 등불 사용을 자제하여 주십시오.', '[통지] 소등 권장.', '[수확] 빛은 먹힌다.'])]);
    if (first && k === 1) maleumStack(g, [byStage(g, ['[안내] 정숙을 유지하여 주십시오.', '[통지] 정숙.', '[수확] 조용히 익어라.'])]);
  },

  _addNoise(n) {
    if (this.zone?.k !== 1 || this.zone.part !== 'floor' || !this.game.interior?.abyss) return;
    this.noise = Math.min(100, this.noise + n);
  },

  _dropHusks() {
    const g = this.game, p = g.player, y0 = floorBase(1);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * TAU + Math.random();
      const x = p.pos.x + Math.sin(a) * 5, z = p.pos.z + Math.cos(a) * 5;
      // opts.y = floor top (enemies ignores groundAt below y -1000), opts.drop = fall height in m
      const o = { y: y0, interior: true, drop: 16, aggro: true, source: 'abyss' };
      try { spawnKind(g, [ENEMY.husk, 'shell'], x, z, o); } catch (e) { console.error('[abyss husk]', e); }
    }
    sfx(g, 'enemyScreech', { volume: 0.7 });
    g.rig?.shake?.(0.12, 0.5);
    maleumStack(g, [byStage(g, ['[경고] 소음 기준을 초과하였습니다.', '[경고] 소음 초과. 처리.', '[수확] 시끄럽군.'])]);
  },

  _spawnPilgrim() {
    const g = this.game, p = g.player, y0 = floorBase(0);
    this._spawned = this._spawned.filter((e) => e && e.alive !== false);
    if (this._spawned.length >= 5) return;
    for (let t = 0; t < 6; t++) {
      const a = p.yaw + Math.PI + (Math.random() - 0.5) * 1.6, d = 10 + Math.random() * 5;
      const x = p.pos.x + Math.sin(a) * d, z = p.pos.z + Math.cos(a) * d;
      const r = Math.hypot(x, z);
      if (r > 75 || r < 7) continue;
      const gnd = g.physics.groundAt(x, z, y0 + 1);
      if (Math.abs(gnd.y - y0) > 0.5) continue;
      let e = null;
      try { e = spawnKind(g, [ENEMY.pilgrim, 'blindPilgrim'], x, z, { y: y0, interior: true, aggro: true, source: 'abyss' }); } catch (err) { console.error('[abyss pilgrim]', err); }
      if (e) this._spawned.push(e);
      sfx(g, 'breath', { volume: 0.4, pitch: 0.7 });
      return;
    }
  },

  _tryPendingEcho(dt, game) {
    const P = this._echoPending;
    if (this.inEcho) { this._echoPending = null; return; }
    P.t += dt;
    if (P.t < 1.5) return;
    const p = game.player;
    const free = game.mode === 'play' && !this.busy && !(game.cutsceneDepth > 0) && !game.ui?.modalOpen
      && !game.sys.bosses?.active && !game.sys.regression?.isRewinding?.() && p && p.state !== 'dead' && p.state !== 'locked';
    if (!free) return;
    this._echoPending = null;
    this.enterEchoRoom({ reason: P.reason });
  },

  update(dt, game) {
    this.timeline.update(dt);
    if (this._echoPending) this._tryPendingEcho(dt, game);
    const p = game.player;
    if (!game.interior) {
      if (game.mode === 'play') this._checkThroat();
      this._showNoise(false);
      return;
    }
    if (game.interior.echo) { if (this.inEcho) this._updateEcho(dt); this._showNoise(false); return; }
    if (!game.interior.abyss) return;
    for (const gl of this.glows) gl.update(dt, game);
    const z = this._zoneOf(p.pos.y);
    const prevK = this.zone?.k;
    this.zone = z;
    if (z && z.part === 'floor' && z.k !== prevK && prevK !== undefined) { game.interior.k = z.k; game.interior.floor = z.k + 1; this._enteredFloor(z.k); }
    else if (z && prevK === undefined) { game.interior.k = z.k; game.interior.floor = z.k + 1; }
    // fog per floor (B1 lantern rule)
    // lantern rule: B1 is thick without it (sight ~20 m), every floor opens up with it lit
    const F = FLOORS[z?.k ?? 0];
    const lantern = !!(game.sys.lantern?.on ?? p.lantern);
    let fog = lantern ? (F.fogLamp ?? F.fog) : (F.fogDark ?? F.fog);
    this.fog.density += (fog - this.fog.density) * Math.min(1, dt * 2.5);
    // floor rules
    if (z?.k === 0 && z.part === 'floor' && lantern && p.state !== 'dead') {
      this._b1T += dt;
      if (this._b1T >= 10) { this._b1T = 0; this._spawnPilgrim(); }
    } else this._b1T = Math.min(this._b1T, 9);
    if (z?.k === 1 && z.part === 'floor') {
      if (p.state === 'move' && p.speed > 5) this._addNoise(22 * dt);
      this._noiseCd = Math.max(0, this._noiseCd - dt);
      if (this.noise >= 100 && this._noiseCd <= 0) { this.noise = 0; this._noiseCd = 12; this._dropHusks(); }
      this.noise = Math.max(0, this.noise - 10 * dt);
      this._showNoise(game.mode === 'play' && game.hudVisible !== false && !game.ui?.modalOpen);
    } else this._showNoise(false);
    if (z?.k === 2) this._updateB3(dt);
    this._ruleTick(dt);
  },

  // ------------------------------------------------------------------ noise HUD
  _buildNoiseHud() {
    if (!HAS_DOM) return;
    injectStyle('ws-abyss-css', `
      .ws-noise{position:fixed;left:50%;top:calc(34px + 116px * var(--tb, 1));transform:translateX(-50%);width:220px;font:12px "D2Coding","Consolas",monospace;color:#cfe3ff;opacity:0;transition:opacity .4s;pointer-events:none;z-index:1;text-align:center;letter-spacing:1px}
      .ws-noise.on{opacity:.9}
      .ws-noise .bar{height:4px;margin-top:4px;background:rgba(207,227,255,.15);border:1px solid rgba(143,166,200,.6)}
      .ws-noise .fill{height:100%;width:0;background:#cfe3ff;transition:width .1s}
      .ws-noise.hot .fill{background:#b3261e}`);
    const el = document.createElement('div');
    el.className = 'ws-noise';
    el.innerHTML = '<div>[소음]</div><div class="bar"><div class="fill"></div></div>';
    (this.game?.ui?.hudLayer || document.body).appendChild(el);
    this.noiseEl = el; this.noiseFill = el.querySelector('.fill');
  },
  _showNoise(on) {
    if (!this.noiseEl) return;
    if (on !== this._noiseOn) { this._noiseOn = on; this.noiseEl.classList.toggle('on', on); }
    if (on) {
      const w = Math.round(this.noise);
      if (w !== this._noiseW) { this._noiseW = w; this.noiseFill.style.width = w + '%'; this.noiseEl.classList.toggle('hot', w > 70); }
    }
  },

  _mesh(b, em) {
    if (b && !b.empty) { const m = new THREE.Mesh(b.build(), this.mat); m.frustumCulled = false; m.receiveShadow = true; this.group.add(m); }
    if (em && !em.empty) { const m = new THREE.Mesh(em.build(), this.emMat); m.frustumCulled = false; this.group.add(m); }
  },

  // ------------------------------------------------------------------ save / load
  onNewGame(state, game) {
    if (game.interior) game.exitInterior?.();
    this.inEcho = false; this.echo.done = true; this.zone = null; this.noise = 0; this.busy = false; this._echoPending = null;
    this._rule = null; this._b1Mem = null;
    this.b3.props = -1;
    this._resetB3();
    this.wickGlow.setOn(0, 1); this.cocoonGlow.setOn(0, 1);
  },

  onLoad(state, game) {
    this.busy = false; this.noise = 0; this.inEcho = false; this.echo.done = true; this._echoPending = null;
    this._rule = null; this._b1Mem = null;
    this.b3.props = -1;
    this._resetB3();
    this.wickGlow.setOn(0, game.flag('abyss.wick') ? 0 : 1);
    this.cocoonGlow.setOn(0, game.flag('abyss.cocoon') ? 0 : 1);
    const P = state.player?.pos;
    if (P && P[1] < ECHO_BASE + 100) {
      // saved inside the penalty room: the transfer is void, wake at the last rest site
      const rs = game.sys.restSites;
      if (rs?.placePlayer) rs.placePlayer(rs.lastSite()?.id); else if (game.interior) game.exitInterior?.();
    } else if (P && P[1] < -900) {
      const z = this._zoneOf(P[1]) || { k: 0 };
      this.enterFloor(z.k, { at: { x: P[0], y: P[1], z: P[2], yaw: state.player.yaw ?? 0 } });
    } else if (game.interior) game.exitInterior?.();
  },
};

const _doorPos = new THREE.Vector3();

/** enemies.spawn with kind fallbacks (spawn returns null for an id it does not know). */
function spawnKind(g, kinds, x, z, opts) {
  const E = g.sys.enemies;
  if (!E?.spawn) return null;
  for (const k of kinds) { const e = E.spawn(k, x, z, opts); if (e) return e; }
  return null;
}

function propType(id) {
  const s = String(id);
  if (/door|home|house|addr|집|현관|주소/i.test(s)) return 'door';
  if (/store|conv|shop|편의점|가게/i.test(s)) return 'shelf';
  if (/school|class|desk|교실|학교|시험/i.test(s)) return 'desk';
  if (/name:/.test(s)) return 'door';
  return ['door', 'shelf', 'desk', 'vending'][hashString(s) % 4];
}

function buildProp(b, type, x, y, z, ry) {
  const cs = Math.cos(ry), sn = Math.sin(ry);
  const P = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
  const box = (w, h, d, c, lx, ly, lz) => { const [wx, wz] = P(lx, lz); b.box(w, h, d, c, wx, y + ly, wz, 0, ry, 0); };
  if (type === 'door') {
    box(0.12, 2.2, 1.2, '#4a4540', 0, 1.1, 0);
    box(0.14, 2.3, 0.1, '#2f2b27', 0, 1.15, -0.65); box(0.14, 2.3, 0.1, '#2f2b27', 0, 1.15, 0.65); box(0.14, 0.1, 1.4, '#2f2b27', 0, 2.3, 0);
    box(0.08, 0.06, 0.12, '#8a8478', 0.1, 1.0, 0.42); box(0.03, 0.12, 0.3, '#9a9488', 0.08, 1.7, 0);
  } else if (type === 'shelf') {
    box(2.0, 1.6, 0.6, '#4f4b45', 0, 0.8, 0);
    for (const ly of [0.45, 0.9, 1.35]) for (let k = -0.8; k <= 0.8; k += 0.4) box(0.26, 0.22, 0.4, ['#6e6457', '#5d5f5a', '#6a5a52'][(Math.abs(k * 10) | 0) % 3], k, ly + 0.12, 0.05);
  } else if (type === 'desk') {
    box(1.0, 0.06, 0.6, '#6a5d4c', 0, 0.74, 0);
    for (const sx of [-0.45, 0.45]) for (const sz of [-0.25, 0.25]) box(0.05, 0.74, 0.05, '#3b3a38', sx, 0.37, sz);
    box(0.42, 0.05, 0.42, '#6a5d4c', 0, 0.45, 0.62); box(0.42, 0.42, 0.05, '#6a5d4c', 0, 0.68, 0.82);
    for (const sx of [-0.18, 0.18]) for (const sz of [0.45, 0.8]) box(0.04, 0.45, 0.04, '#3b3a38', sx, 0.22, sz);
  } else {
    box(1.0, 1.8, 0.8, '#55595c', 0, 0.9, 0);
    box(0.8, 0.9, 0.05, '#3a3e42', 0, 1.15, 0.41); box(0.3, 0.12, 0.05, '#2a2c2e', 0, 0.3, 0.41);
  }
}

function makeSignTexture() {
  const c = document.createElement('canvas');
  c.width = 512; c.height = 128;
  const x = c.getContext('2d');
  x.fillStyle = '#1e2226'; x.fillRect(0, 0, 512, 128);
  x.strokeStyle = '#4a5058'; x.lineWidth = 4; x.strokeRect(4, 4, 504, 120);
  x.fillStyle = '#d9dde0'; x.font = '700 64px "Malgun Gothic","Apple SD Gothic Neo",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('귀가', 256, 58);
  x.fillStyle = '#8a9098'; x.font = '20px "Malgun Gothic","Apple SD Gothic Neo",sans-serif';
  x.fillText('0시 47분 · 막차', 256, 106);
  x.fillText('◀ 귀가', 70, 64); x.fillText('귀가 ▶', 442, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
