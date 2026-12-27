// Analytic island height function h(x,z) (GDD 14.1). Macro terrain is baked once to a 4 m grid,
// fine detail (noise + the 40 '착지 자국' craters) is added analytically so collision and meshes always agree.
// 깊은목: the old summit is inverted into a bowl — rim r180 at y330, down to y140 at r45, throat r<38 at y120.
import { SimplexNoise, hashString, smoothstep, clamp, lerp, mulberry32 } from '../core/noise.js';
import { REGIONS, PLACES } from '../data/regions.js';
import { ABYSS, ENDFIRE_HUT, ARENAS, REST_SITES, CRATER_FIELD, SUBWAY_WRECK, KEEP_OUT } from '../data/landmarks.js';
import { POIS, POI_PAD } from '../data/pois.js';

export const WORLD_SIZE = 2048;
export const HALF = WORLD_SIZE / 2;
const MACRO_STEP = 4;
const MACRO_N = WORLD_SIZE / MACRO_STEP + 1; // 513
const REG_STEP = 8;
const REG_N = WORLD_SIZE / REG_STEP + 1; // 257
const RC = REGIONS.length;

const noise = new SimplexNoise(hashString('NURI-0721'));
const noiseB = new SimplexNoise(hashString('NURI-0721-b'));

// Ridges from the abyss toward each region (polyline [x,z,y], slope, topHalfWidth). Inside the rim they
// are overwritten by the bowl, outside they become the crater mountain's spurs.
const RIDGES = [
  { pts: [[0, 0, 405], [-150, 165, 255], [-300, 330, 135], [-425, 492, 84]], slope: 0.62, top: 9, endSlope: 2.8 },
  { pts: [[0, 0, 405], [190, 190, 230], [380, 390, 70], [500, 500, 14]], slope: 0.6, top: 8, endSlope: 0.6 },
  { pts: [[0, 0, 405], [230, -110, 250], [470, -240, 185], [800, -420, 178]], slope: 0.7, top: 10, endSlope: 0.9 },
  { pts: [[0, 0, 405], [-230, -110, 240], [-470, -230, 130], [-700, -400, 80]], slope: 0.62, top: 9, endSlope: 0.7 },
  { pts: [[0, 0, 405], [10, -230, 340], [0, -430, 310], [-20, -600, 280]], slope: 0.7, top: 12, endSlope: 0.7 },
];

const ROAD_CELL = 32, ROAD_PAD = 60; // roadAt is exact within ROAD_PAD of the line; farther away it reports Infinity
// Flatten stamps {x,z,y,r0,r1}: full flatten inside r0, blend until r1. y:'auto' = the height left by the
// stamps before it at the center (resolved in bake). keep:true only fades the detail noise.
export const STAMPS = [
  // 착지점 · 선별장: the start mound widened so the B1 arena (r28) is flat
  { id: 'sorting', x: ARENAS.sorting.x, z: ARENAS.sorting.z, y: 135, r0: ARENAS.sorting.r + 3, r1: ARENAS.sorting.r + 30 },
  { id: 'binul', x: PLACES.binul.x, z: PLACES.binul.z, y: 22, r0: 90, r1: 150 },
  { id: 'beacon1', x: PLACES.sallangTower.x, z: PLACES.sallangTower.z, y: 95, r0: 20, r1: 55 },
  { id: 'yeommak', x: PLACES.yeommak.x, z: PLACES.yeommak.z, y: 4, r0: 80, r1: 130 },
  { id: 'lighthouse', x: PLACES.lighthouse.x, z: PLACES.lighthouse.z, y: 18, r0: 12, r1: 30 },
  // 소금 갯벌 · 늘봄 좌초 아레나 (B2, r45) replaces the old salt-pan hut stamp
  { id: 'saltFlat', x: ARENAS.saltFlat.x, z: ARENAS.saltFlat.z, y: 2, r0: ARENAS.saltFlat.r + 2, r1: ARENAS.saltFlat.r + 36 },
  { id: 'needle', x: PLACES.needleRock.x, z: PLACES.needleRock.z, y: 35, r0: 9, r1: 22 },
  { id: 'soeul', x: PLACES.soeul.x, z: PLACES.soeul.z, y: 35, r0: 80, r1: 130 }, // B4 광장 r24 lies inside
  { id: 'mesa', x: PLACES.canyonMesa.x, z: PLACES.canyonMesa.z, y: 175, r0: 32, r1: 64 }, // B3 r30
  { id: 'oreShaft', x: PLACES.oreShaft.x, z: PLACES.oreShaft.z, y: 120, r0: 14, r1: 35 },
  { id: 'iki', x: PLACES.iki.x, z: PLACES.iki.z, y: 50, r0: 80, r1: 130 },
  { id: 'drowned', x: PLACES.kingMushroom.x, z: PLACES.kingMushroom.z, y: 60, r0: 34, r1: 64 }, // B5 r32
  { id: 'bingmak', x: PLACES.bingmak.x, z: PLACES.bingmak.z, y: 240, r0: 70, r1: 120 },
  { id: 'frozenForest', x: PLACES.frozenForest.x, z: PLACES.frozenForest.z, y: 0, r0: 10, r1: 26, keep: true },
  { id: 'beacon5', x: PLACES.beacon5.x, z: PLACES.beacon5.z, y: 360, r0: 16, r1: 45 },
  { id: 'namelessCave', x: PLACES.namelessCave.x, z: PLACES.namelessCave.z, y: 0, r0: 18, r1: 40, keep: true },
  { id: 'endfireHut', x: ENDFIRE_HUT.x, z: ENDFIRE_HUT.z, y: ENDFIRE_HUT.y, r0: ENDFIRE_HUT.r0, r1: ENDFIRE_HUT.r1 },
  // the debris lies on the same terrace as the landing field, so the arena edge stays level
  { id: 'subwayWreck', x: SUBWAY_WRECK.x, z: SUBWAY_WRECK.z, y: 135, r0: 17, r1: 40 },
  // Road stamps {path: [[x,z,y]…], r0, r1}: a ramp along a polyline (height interpolated along it), flat within
  // r0 of the line, blended out to r1. Kept under ~30° so the walker's 40° rule (and the escorted miners) hold.
  // 불지기 등대 둑길: from the pier end to the lighthouse pad (stamp y18), so M04 / 재희 / the hearth are walkable.
  road('lighthouseCauseway', [[757, 739.4, 4], [762, 741, 4], [808, 756, 18]], 5, 12),
  // 쇠울음 갱도 수레길: basin (y35) → 과심석 갱도 pit (oreShaft y120), the M11 escort route (cutscenes mineEscort)
  road('mineRoad', [[588, -210, 35], [596, -212, 35], [655, -245, 70], [716, -222, 104], [703, -172, 120]], 7, 15),
  // 장부의 문 오르막: from the 갱도 pit (y120) up to the gate plateau (LEDGER_GATE ~y177, M11 'gate' r16)
  road('ledgerRoad', [[708, -168, 120], [716, -170, 120], [752, -212, 140], [762, -290, 160], [752, -362, 177]], 7, 15),
  // 골짜기 틈의 비탈길: 걸어 나올 수 없던 작은 웅덩이의 가장 낮은 턱을 40° 안쪽으로 깎는다(tools/reach.check.mjs 가 걸어 나오는지 본다).
  gap('gapNorth', [[555, -646, 39.5], [562, -641, 40.5], [570, -634, 37]], 3, 7),
  gap('gapSea', [[911, -303, 1.5], [916, -310, 6], [923, -315, 10.5]], 3, 7),
  gap('gapShelf', [[884, -305, 110], [883, -310, 114], [882, -316, 119]], 2.5, 6),
  gap('gapEast', [[922, -51, 18.5], [932, -49, 24.5], [945, -48, 33.5]], 3, 7),
  gap('gapStep', [[692, -184, 105], [686, -175, 112], [690, -166, 120]], 3, 7),
  gap('gapNotch', [[807, -360, 113], [801, -354, 118.5], [794, -348, 125]], 3, 6.5),
  gap('gapMesa', [[791, -341, 126], [799, -343, 130.5], [806, -343, 136], [813, -340, 142.5]], 3, 6),
  // 사방이 벼랑이라 바람도 비탈길도 놓을 수 없는 좁은 틈은 둘레 고원과 같은 높이로 메운다
  gap('fillSouth', [[685, 99, 117.5], [691, 94, 118], [722, 98, 118]], 8, 12.5),
  // 오픈월드 길(docs/OPEN_WORLD_CONTENT.md): 시작 지점·모든 마을·모든 지역을 걸어서 잇는다. 경로는 tools/pois.gen.mjs --roads 가
  // 지형을 따라 찾아 이 표식 사이에 써 넣는다(손으로 고치지 않는다). 길 위 기울기는 30° 아래로 유지한다.
  // <ow-roads>
  ow(road('owField', [[-328, 360, 135], [-336, 376, 127.8], [-376, 416, 105.2], [-392, 424, 98.8], [-424, 456, 82], [-432, 456, 78.8], [-440, 448, 74.3], [-440, 400, 55.2], [-448, 384, 51.1], [-464, 376, 46], [-504, 416, 48.1], [-528, 456, 41.5], [-528, 472, 35.9], [-512, 504, 27.3], [-488, 544, 22]], 5, 12), '들판길'),
  ow(road('owCoast', [[-472, 616, 22], [-472, 584, 22.8], [-456, 552, 24.3], [-432, 536, 26.1], [-416, 536, 26.8], [-384, 552, 27.2], [-328, 552, 29.6], [-320, 552, 31.9], [-272, 576, 35.7], [-256, 576, 32.7], [-224, 560, 30], [-208, 560, 31.8], [-152, 600, 35], [-112, 640, 40.7], [-64, 664, 40.5], [-56, 664, 37.6], [-40, 656, 33.6], [40, 616, 17.1], [152, 560, 3.5], [184, 536, 1.6], [248, 472, 2.8], [272, 456, 3.8], [312, 472, 5.6], [360, 496, 5.3], [392, 496, 4.1], [440, 520, 3.8], [480, 520, 3.1], [488, 536, 1.8], [472, 568, 1.4], [472, 600, 1.4], [480, 616, 1.4], [520, 656, 2], [536, 664, 2], [560, 688, 4]], 5, 12), '해안길'),
  ow(road('owCanyon', [[480, 616, 1.3], [552, 544, 1.9], [584, 480, 2.1], [656, 408, 1.9], [672, 368, 2], [672, 272, 7], [648, 224, 15.5], [656, 232, 16.1], [664, 232, 15.2], [680, 208, 11.5], [680, 200, 10], [656, 176, 13.8], [640, 160, 21], [640, 152, 24.2], [632, 144, 25.9], [624, 120, 27.1], [624, 104, 27.8], [632, 88, 27.6], [624, 64, 27.7], [632, -16, 60.5], [688, -96, 100], [696, -144, 120]], 5, 12), '협곡길'),
  ow(road('owForest', [[-328, 296, 135], [-328, 248, 115.8], [-376, 152, 72.9], [-416, 72, 54.7], [-448, 56, 51.8], [-472, 32, 45.4], [-528, -80, 48.9], [-528, -96, 50.1], [-512, -120, 50.4], [-464, -144, 50]], 5, 12), '숲길'),
  ow(road('owSnow', [[-448, -224, 50], [-520, -264, 50.2], [-528, -272, 51.1], [-528, -280, 53.3], [-520, -288, 57], [-504, -296, 61.3], [-472, -296, 74.1], [-456, -304, 75.3], [-408, -328, 64.2], [-384, -352, 59.6], [-352, -368, 61.2], [-328, -368, 63.2], [-280, -344, 68.2], [-272, -328, 69.6], [-272, -320, 72.1], [-280, -304, 76.2], [-328, -280, 92.9], [-344, -280, 99.3], [-376, -264, 112], [-392, -256, 118.5], [-400, -240, 123.8], [-376, -248, 128.4], [-336, -248, 131.2], [-328, -248, 133.8], [-296, -232, 141], [-280, -232, 146.1], [-272, -232, 148.6], [-176, -280, 178], [-136, -360, 207], [-128, -384, 216.8], [-120, -392, 221.4], [-112, -408, 226], [-112, -424, 232.4], [-88, -472, 243.3], [-88, -496, 250.8], [-72, -528, 255.2], [-72, -536, 255.3], [-80, -544, 253.3], [-104, -560, 246.3], [-136, -576, 241.1], [-168, -592, 240]], 5, 12), '고원길'),
  ow(road('owRim', [[-64, -600, 240], [-40, -624, 245.4], [-16, -640, 254], [-8, -640, 257.2], [0, -632, 261.7], [0, -608, 271.3], [-16, -576, 282.2], [-16, -536, 286.7], [-16, -472, 301.1], [0, -440, 307.8], [0, -424, 313.6], [0, -328, 327.5], [16, -296, 330.8], [16, -272, 336], [-16, -208, 339.9], [-16, -200, 339], [0, -184, 330]], 5, 12), '테두리길'),
  ow(road('owBeacon1', [[-640, 560, 22], [-680, 520, 22.8], [-712, 456, 32.3], [-712, 448, 32.8], [-704, 416, 46.4], [-720, 384, 60.7], [-728, 368, 67.9], [-748, 359, 77.5], [-763, 366, 84.5], [-772, 376, 90], [-769, 390, 95], [-754, 392, 95], [-744, 384, 95]], 5, 12), '서쪽 봉화길'),
  // </ow-roads>
];
/** 틈의 비탈길과 메운 틈. 길(ow)이 아니라서 이정표·지도·지형 색칠에는 나오지 않는다. */
function gap(id, pts, r0, r1) { const S = road(id, pts, r0, r1); S.gap = true; return S; }
/** Marks a road stamp as part of the open-world road network (signposts, waystones, map). */
function ow(S, name) { S.ow = true; S.name = name; return S; }
/** 오픈월드 길 목록: [{id, name, path:[[x,z,y]…], r0, r1}] (이정표·지도·지형 색칠용). */
export function owRoads() { return STAMPS.filter((S) => S.ow); }
/** (x,z)에서 가장 가까운 오픈월드 길까지의 거리(m). 60 m 안에서만 정확하고, 그보다 멀면 Infinity. 지형 색칠·배치 회피용. */
export function roadDist(x, z) {
  let best = Infinity;
  for (const S of STAMPS) {
    if (!S.ow) continue;
    const B = S.box;
    if (x < B[0] - 50 || z < B[1] - 50 || x > B[2] + 50 || z > B[3] + 50) continue;
    const d = roadAt(S, x, z).d;
    if (d < best) best = d;
  }
  return best;
}
/** (x,z)가 비탈길이나 메운 틈 위인가. 자연물 뿌리기가 이 위에는 아무것도 놓지 않는다(그래서 다른 나무·바위의 자리도 바뀌지 않는다). */
export function gapAt(x, z) {
  for (const S of STAMPS) if (S.gap) { const B = S.box; if (x > B[0] && z > B[1] && x < B[2] && z < B[3] && roadAt(S, x, z).d < S.r1) return true; }
  return false;
}
export function road(id, pts, r0, r1) {
  // round the bends (Chaikin, ends kept) so the closest-segment height has no step on the inside of a turn
  let path = pts;
  for (let k = 0; k < 3; k++) {
    const o = [path[0]];
    for (let i = 0; i < path.length - 1; i++) {
      const a = path[i], b = path[i + 1];
      o.push(a.map((v, j) => v * 0.75 + b[j] * 0.25), a.map((v, j) => v * 0.25 + b[j] * 0.75));
    }
    o.push(path[path.length - 1]);
    path = o;
  }
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity, sx = 0, sz = 0;
  for (const [x, z] of path) { x0 = Math.min(x0, x); z0 = Math.min(z0, z); x1 = Math.max(x1, x); z1 = Math.max(z1, z); sx += x; sz += z; }
  // segment buckets (ROAD_CELL m): each cell lists the segments within ROAD_PAD of it, so a lookup tests a handful, not all
  const pad = Math.max(r1, ROAD_PAD), bx = x0 - pad, bz = z0 - pad;
  const nx = Math.ceil((x1 + pad - bx) / ROAD_CELL) + 1, nz = Math.ceil((z1 + pad - bz) / ROAD_CELL) + 1;
  const cells = new Array(nx * nz).fill(null);
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const i0 = Math.floor((Math.min(a[0], b[0]) - pad - bx) / ROAD_CELL), i1 = Math.floor((Math.max(a[0], b[0]) + pad - bx) / ROAD_CELL);
    const j0 = Math.floor((Math.min(a[1], b[1]) - pad - bz) / ROAD_CELL), j1 = Math.floor((Math.max(a[1], b[1]) + pad - bz) / ROAD_CELL);
    for (let j = Math.max(0, j0); j <= Math.min(nz - 1, j1); j++) for (let k = Math.max(0, i0); k <= Math.min(nx - 1, i1); k++) (cells[j * nx + k] || (cells[j * nx + k] = [])).push(i);
  }
  // x/z/r0/r1 keep the circular-stamp shape for readers that only know circles (nature scatter, craters)
  return { id, path, r0, r1, x: sx / path.length, z: sz / path.length, road: true, box: [x0 - r1, z0 - r1, x1 + r1, z1 + r1], grid: { bx, bz, nx, nz, cells } };
}
/** Distance from (x,z) to a road stamp's polyline and the ramp height at the closest point. */
function roadAt(S, x, z) {
  let bd = Infinity, by = 0;
  const p = S.path, Gd = S.grid;
  const ci = Math.floor((x - Gd.bx) / ROAD_CELL), cj = Math.floor((z - Gd.bz) / ROAD_CELL);
  const list = ci < 0 || cj < 0 || ci >= Gd.nx || cj >= Gd.nz ? null : Gd.cells[cj * Gd.nx + ci];
  for (let k = 0, n = list ? list.length : 0; k < n; k++) {
    const i = list[k];
    const ax = p[i][0], az = p[i][1], vx = p[i + 1][0] - ax, vz = p[i + 1][1] - az;
    const l2 = vx * vx + vz * vz;
    const t = l2 > 1e-6 ? clamp(((x - ax) * vx + (z - az) * vz) / l2, 0, 1) : 0;
    const d = Math.hypot(x - ax - vx * t, z - az - vz * t);
    if (d < bd) { bd = d; by = lerp(p[i][2], p[i + 1][2], t); }
  }
  _road.d = bd; _road.y = by;
  return _road;
}
const _road = { d: 0, y: 0 };
// Small level pads under rest sites that are not already inside a flat stamp (A9 places lamps/hearths there).
for (const s of REST_SITES) {
  const inside = STAMPS.some((S) => !S.keep && !S.road && Math.hypot(s.x - S.x, s.z - S.z) < S.r0 - 3);
  if (!inside) STAMPS.push({ id: 'rest-' + s.id, x: s.x, z: s.z, y: 'auto', r0: 4, r1: 11, rest: true });
}
// 탐험 장소 터(data/pois.js): 야영지·제단·유적 같은 곳 밑을 그 자리 높이로 고른다. 쉼터 받침과 같은 방식이고, 스탬프라서
// 나무·바위 뿌리기도 알아서 비켜 간다. 자리는 tools/pois.gen.mjs 가 터 없는 지형을 보고 정한다.
for (const P of POIS) {
  const r = POI_PAD[P.type];
  if (r) STAMPS.push({ id: 'poi-' + P.id, x: P.x, z: P.z, y: 'auto', r0: r, r1: r + 12, poi: true });
}
const STAMP_INDEX = Object.fromEntries(STAMPS.map((S, i) => [S.id, i]));
/** Stamp record by id ('sorting', 'saltFlat', 'endfireHut', …). */
export function stampById(id) { return STAMPS[STAMP_INDEX[id]] || null; }

let _row = null;
const macro = new Float32Array(MACRO_N * MACRO_N);
const detailMask = new Float32Array(MACRO_N * MACRO_N);
const regW = new Float32Array(REG_N * REG_N * RC);
let baked = false;

function smax(a, b, k) {
  const h = clamp(0.5 + 0.5 * (a - b) / k, 0, 1);
  return lerp(b, a, h) + k * h * (1 - h);
}

function regionWeightsRaw(x, z, out) {
  // domain warp for organic borders
  const wx = x + 70 * noise.noise2D(x / 260, z / 260);
  const wz = z + 70 * noise.noise2D(x / 260 + 31.7, z / 260 - 12.3);
  let sum = 0;
  for (let k = 0; k < RC; k++) {
    const R = REGIONS[k];
    const dx = wx - R.center[0], dz = wz - R.center[1];
    const d = Math.sqrt(dx * dx + dz * dz) / R.radius;
    const w = Math.exp(-d * d * (k === 5 ? 3.2 : 1.7));
    out[k] = w; sum += w;
  }
  if (sum < 1e-9) { out.fill(0); out[0] = 1; return out; }
  for (let k = 0; k < RC; k++) out[k] /= sum;
  return out;
}

function regionHeight(k, x, z) {
  switch (k) {
    case 0: return 32 + 20 * noise.fbm2(x / 320, z / 320, 4) + 34 * noise.fbm2(x / 220 + 9, z / 220 - 4, 3);
    case 1: {
      const lag = noise.fbm2(x / 160 - 20, z / 160 + 7, 3);
      const base = 1.6 + 3.5 * noise.fbm2(x / 90, z / 90, 3);
      return lerp(base, -2.2, smoothstep(-0.12, -0.3, lag));
    }
    case 2: {
      const c = noise.ridge2(x / 240 + 40, z / 240 - 13, 4);
      let h = 172 - 135 * smoothstep(0.42, 0.62, c);
      const step = 15;
      const t = h / step, ft = Math.floor(t), fr = t - ft;
      const terr = (ft + smoothstep(0.35, 0.65, fr)) * step;
      return lerp(h, terr, 0.7);
    }
    case 3: return 52 + 28 * noise.fbm2(x / 150 - 3, z / 150 + 8, 4);
    case 4: return 262 + 70 * noise.fbm2(x / 200 + 5, z / 200 + 5, 4);
    case 5: return 200 + 40 * noise.fbm2(x / 200, z / 200, 3);
    default: return 20;
  }
}

function ridgeHeight(x, z) {
  let best = -1e9;
  for (const R of RIDGES) {
    const p = R.pts;
    for (let i = 0; i < p.length - 1; i++) {
      const ax = p[i][0], az = p[i][1], bx = p[i + 1][0], bz = p[i + 1][1];
      const vx = bx - ax, vz = bz - az;
      const len2 = vx * vx + vz * vz;
      let t = ((x - ax) * vx + (z - az) * vz) / len2;
      const last = i === p.length - 2;
      let beyond = 0;
      if (t < 0) t = 0;
      if (t > 1) { if (last) beyond = (t - 1) * Math.sqrt(len2); t = 1; }
      const cx = ax + vx * t, cz = az + vz * t;
      const d = Math.hypot(x - cx, z - cz);
      const y = lerp(p[i][2], p[i + 1][2], t);
      const side = Math.max(0, d - R.top);
      const slope = beyond > 0 ? lerp(R.slope, R.endSlope, clamp(beyond / Math.max(d, 1e-3), 0, 1)) : R.slope;
      const h = y - slope * side - 0.0012 * side * side;
      if (h > best) best = h;
    }
  }
  return best;
}

// ------------------------------------------------------------------ 깊은목 bowl
const RIM_IN = ABYSS.rimR - 6; // bowl wall meets the flat rim road
const RIM_OUT = ABYSS.rimR + ABYSS.rimBand;
/** Height of the inverted summit at distance r from the throat axis (no noise). Outside the rim: outer flank. */
export function abyssProfile(r) {
  const A = ABYSS;
  if (r <= A.throatR) return A.throatY;
  if (r <= A.bowlR) return lerp(A.throatY, A.bowlY, smoothstep(A.throatR, A.bowlR, r));
  if (r <= RIM_IN) return A.bowlY + (A.rimY - A.bowlY) * Math.pow((r - A.bowlR) / (RIM_IN - A.bowlR), 1.7);
  if (r <= RIM_OUT) return A.rimY;
  const o = r - RIM_OUT;
  return A.rimY - 0.95 * o - 0.0012 * o * o;
}

function macroHeightRaw(x, z, wtmp, upto = STAMPS.length, skipOw = false) { // skipOw: without the open-world roads and POI pads
  const r = Math.sqrt(x * x + z * z) / HALF;
  const coastN = 0.06 * noise.fbm2(x / 180, z / 180, 4);
  const coast = smoothstep(1.0, 0.84, r + coastN);
  regionWeightsRaw(x, z, wtmp);
  let land = 0;
  for (let k = 0; k < RC; k++) if (wtmp[k] > 0.002) land += wtmp[k] * regionHeight(k, x, z);
  // keep inland above sea except deliberate lagoons (coast region)
  const coastW = wtmp[1];
  land = Math.max(land, lerp(4, -3, coastW));
  // ridges (the old summit cone is gone: the abyss below replaces it)
  const ridge = ridgeHeight(x, z) + 6 * noiseB.noise2D(x / 60, z / 60);
  let h = smax(land, ridge, 18);
  // 깊은목: inside the rim road the bowl wins outright, outside it the crater flank props the land up
  const rm = Math.sqrt((x - ABYSS.x) * (x - ABYSS.x) + (z - ABYSS.z) * (z - ABYSS.z));
  let dm = 1;
  if (rm <= RIM_OUT) {
    const wall = smoothstep(ABYSS.bowlR, ABYSS.bowlR + 30, rm) * smoothstep(RIM_IN + 2, RIM_IN - 18, rm);
    h = abyssProfile(rm) + wall * 5.5 * noiseB.fbm2(x / 34, z / 34, 3);
    if (rm < ABYSS.throatR + 4) dm = smoothstep(ABYSS.throatR, ABYSS.throatR + 4, rm);
  } else if (rm < 470) {
    h = smax(h, abyssProfile(rm) + 3 * noiseB.noise2D(x / 48, z / 48), 12);
  }
  h = h * coast + (-30) * (1 - coast);
  // _row: during bake, only the stamps whose z-range crosses the current row (same order, so the result is identical)
  const list = _row, n = list ? list.length : upto;
  for (let q = 0; q < n; q++) {
    const i = list ? list[q] : q;
    const S = STAMPS[i];
    if (skipOw && S.poi) continue;
    if (S.road) {
      if (skipOw && S.ow) continue;
      const B = S.box;
      if (x < B[0] || z < B[1] || x > B[2] || z > B[3]) continue;
      const R = roadAt(S, x, z);
      if (R.d > S.r1) continue;
      const f = smoothstep(S.r1, S.r0, R.d);
      h = lerp(h, R.y, f);
      dm = Math.min(dm, 1 - f);
      continue;
    }
    const d = Math.hypot(x - S.x, z - S.z);
    if (d > S.r1) continue;
    const f = smoothstep(S.r1, S.r0, d);
    if (S.keep) { dm = Math.min(dm, 1 - f * 0.8); continue; }
    h = lerp(h, S.y, f);
    dm = Math.min(dm, 1 - f);
  }
  return { h, dm };
}

// ------------------------------------------------------------------ 착지 자국 (landing craters)
/** [{id, x, z, r, depth, y}] — filled by bake(). Small inverse stamps added on top of the detail noise. */
export const CRATERS = [];
const CR_CELL = 32;
let crGrid = null, crX0 = 0, crZ0 = 0, crNX = 0, crNZ = 0;

let _crW = 0; // influence of the last craterSum() (detail noise is calmed inside the marks)
function craterOffset(C, x, z) {
  const dx = x - C.x, dz = z - C.z;
  const d2 = dx * dx + dz * dz, R = C.r * 1.5;
  if (d2 > R * R) return 0;
  const u = Math.sqrt(d2) / C.r;
  if (u < 1.5) _crW = Math.max(_crW, u < 1 ? 1 : (1.5 - u) * 2);
  const bowl = u < 1 ? -C.depth * (1 - u * u) : 0;
  const rim = C.depth * 0.32 * Math.exp(-((u - 1.04) / 0.2) * ((u - 1.04) / 0.2));
  return bowl + rim;
}

function nearPoiPad(x, z) {
  for (const P of POIS) { const r = (POI_PAD[P.type] || 0) + 16; if (r > 16 && (x - P.x) * (x - P.x) + (z - P.z) * (z - P.z) < r * r) return true; }
  return false;
}

function placeCraters() {
  CRATERS.length = 0;
  const F = CRATER_FIELD;
  const rng = mulberry32(hashString(F.seed));
  const w = new Float32Array(RC);
  // base = the macro grid as it would be without the open-world roads (only cells near a road inside the field differ)
  const base = macro.slice();
  for (let j = Math.floor((F.z0 - 16 + HALF) / MACRO_STEP); j <= Math.ceil((F.z1 + 16 + HALF) / MACRO_STEP); j++) {
    for (let i = Math.floor((F.x0 - 16 + HALF) / MACRO_STEP); i <= Math.ceil((F.x1 + 16 + HALF) / MACRO_STEP); i++) {
      const x = -HALF + i * MACRO_STEP, z = -HALF + j * MACRO_STEP;
      if (roadDist(x, z) < 30 || nearPoiPad(x, z)) base[j * MACRO_N + i] = macroHeightRaw(x, z, w, STAMPS.length, true).h;
    }
  }
  let tries = 0;
  while (CRATERS.length < F.count && tries++ < 20000) {
    const x = lerp(F.x0, F.x1, rng()), z = lerp(F.z0, F.z1, rng());
    const r = lerp(F.rMin, F.rMax, Math.pow(rng(), 1.4));
    const depth = lerp(F.dMin, F.dMax, rng());
    // south-west field only, on open land
    regionWeightsRaw(x, z, w);
    if (w[0] < 0.55) continue;
    // 길 없는 지형으로 고른다(길을 깔아도 자국 40개의 자리가 바뀌지 않게: 유품 자리가 여기에 묶여 있다)
    const mh = (px, pz) => sampleGrid(base, MACRO_N, MACRO_STEP, px, pz);
    const m = mh(x, z);
    if (m < 8) continue;
    const sx = mh(x + 6, z) - mh(x - 6, z), sz = mh(x, z + 6) - mh(x, z - 6);
    if (Math.hypot(sx, sz) / 12 > 0.22) continue; // too steep: keep the marks readable
    let bad = false;
    for (const S of STAMPS) { if (S.keep || S.ow || S.poi) continue; if (Math.hypot(x - S.x, z - S.z) < S.r1 + r + 2) { bad = true; break; } }
    if (bad) continue;
    for (const K of KEEP_OUT) if (Math.hypot(x - K.x, z - K.z) < K.r + r) { bad = true; break; }
    if (bad) continue;
    for (const C of CRATERS) if (Math.hypot(x - C.x, z - C.z) < C.r + r + 7) { bad = true; break; }
    if (bad) continue;
    CRATERS.push({ id: 'crater-' + String(CRATERS.length + 1).padStart(2, '0'), x, z, r, depth, y: m - depth });
  }
  // bucket grid for O(1) lookups from height()
  crX0 = F.x0 - 16; crZ0 = F.z0 - 16;
  crNX = Math.ceil((F.x1 - F.x0 + 32) / CR_CELL) + 1; crNZ = Math.ceil((F.z1 - F.z0 + 32) / CR_CELL) + 1;
  crGrid = Array.from({ length: crNX * crNZ }, () => []);
  for (const C of CRATERS) {
    const R = C.r * 1.5;
    const i0 = Math.max(0, Math.floor((C.x - R - crX0) / CR_CELL)), i1 = Math.min(crNX - 1, Math.floor((C.x + R - crX0) / CR_CELL));
    const j0 = Math.max(0, Math.floor((C.z - R - crZ0) / CR_CELL)), j1 = Math.min(crNZ - 1, Math.floor((C.z + R - crZ0) / CR_CELL));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) crGrid[j * crNX + i].push(C);
  }
}

function craterSum(x, z) {
  _crW = 0;
  if (!crGrid) return 0;
  const i = Math.floor((x - crX0) / CR_CELL), j = Math.floor((z - crZ0) / CR_CELL);
  if (i < 0 || j < 0 || i >= crNX || j >= crNZ) return 0;
  const list = crGrid[j * crNX + i];
  if (!list.length) return 0;
  let s = 0;
  for (let k = 0; k < list.length; k++) s += craterOffset(list[k], x, z);
  return s;
}

/** 0..1 how deep inside a landing crater (x,z) lies (terrain tint, scatter rules). */
export function craterAt(x, z) {
  if (!crGrid) return 0;
  const i = Math.floor((x - crX0) / CR_CELL), j = Math.floor((z - crZ0) / CR_CELL);
  if (i < 0 || j < 0 || i >= crNX || j >= crNZ) return 0;
  let best = 0;
  for (const C of crGrid[j * crNX + i]) {
    const dx = x - C.x, dz = z - C.z;
    const u = Math.sqrt(dx * dx + dz * dz) / C.r;
    if (u < 1.25) best = Math.max(best, 1 - Math.min(1, u * u * 0.8));
  }
  return best;
}

// ------------------------------------------------------------------ bake
export function bake(onProgress) {
  if (baked) return;
  const w = new Float32Array(RC);
  // resolve auto stamps in order (each sees the stamps listed before it)
  for (let i = 0; i < STAMPS.length; i++) if (STAMPS[i].y === 'auto') STAMPS[i].y = macroHeightRaw(STAMPS[i].x, STAMPS[i].z, w, i).h;
  for (let j = 0; j < MACRO_N; j++) {
    const z = -HALF + j * MACRO_STEP;
    _row = [];
    for (let i = 0; i < STAMPS.length; i++) { const S = STAMPS[i]; if (S.road ? (z >= S.box[1] && z <= S.box[3]) : Math.abs(z - S.z) <= S.r1) _row.push(i); }
    for (let i = 0; i < MACRO_N; i++) {
      const x = -HALF + i * MACRO_STEP;
      const r = macroHeightRaw(x, z, w);
      macro[j * MACRO_N + i] = r.h;
      detailMask[j * MACRO_N + i] = r.dm;
    }
    if (onProgress && j % 64 === 0) onProgress(j / MACRO_N);
  }
  _row = null;
  for (let j = 0; j < REG_N; j++) {
    const z = -HALF + j * REG_STEP;
    for (let i = 0; i < REG_N; i++) {
      const x = -HALF + i * REG_STEP;
      regionWeightsRaw(x, z, w);
      regW.set(w, (j * REG_N + i) * RC);
    }
  }
  baked = true;
  placeCraters();
}

function sampleGrid(arr, N, step, x, z) {
  let fx = (x + HALF) / step, fz = (z + HALF) / step;
  if (fx < 0) fx = 0; if (fz < 0) fz = 0;
  if (fx > N - 1.001) fx = N - 1.001; if (fz > N - 1.001) fz = N - 1.001;
  const i = Math.floor(fx), j = Math.floor(fz);
  const tx = fx - i, tz = fz - j;
  const a = arr[j * N + i], b = arr[j * N + i + 1], c = arr[(j + 1) * N + i], d = arr[(j + 1) * N + i + 1];
  return (a * (1 - tx) + b * tx) * (1 - tz) + (c * (1 - tx) + d * tx) * tz;
}

export function macroHeight(x, z) {
  if (x < -HALF || x > HALF || z < -HALF || z > HALF) return -30;
  return sampleGrid(macro, MACRO_N, MACRO_STEP, x, z);
}

/** Terrain height at (x,z) in meters. */
export function height(x, z) {
  if (x < -HALF || x > HALF || z < -HALF || z > HALF) return -30;
  const m = sampleGrid(macro, MACRO_N, MACRO_STEP, x, z);
  const dm = sampleGrid(detailMask, MACRO_N, MACRO_STEP, x, z);
  const cr = craterSum(x, z);
  if (m < -1 || dm < 0.01) return m + cr;
  const land = clamp(m / 5, 0, 1);
  const det = 0.9 * noiseB.noise2D(x / 15, z / 15) + 0.22 * noiseB.noise2D(x / 5.5, z / 5.5);
  return m + det * dm * land * (1 - 0.85 * _crW) + cr;
}

const _n = { x: 0, y: 1, z: 0 };
/** Unit normal at (x,z). Returns a shared object; copy if you keep it. */
export function normal(x, z, e = 1.0) {
  const hx = height(x + e, z) - height(x - e, z);
  const hz = height(x, z + e) - height(x, z - e);
  let nx = -hx, ny = 2 * e, nz = -hz;
  const l = Math.sqrt(nx * nx + ny * ny + nz * nz); // not Math.hypot: hot path (allocates, ~2x slower in V8)
  _n.x = nx / l; _n.y = ny / l; _n.z = nz / l;
  return _n;
}

const _w = new Float32Array(RC);
/** Region weights (sum 1) at (x,z). Returns a shared Float32Array. */
export function regionWeights(x, z) {
  let fx = (x + HALF) / REG_STEP, fz = (z + HALF) / REG_STEP;
  fx = clamp(fx, 0, REG_N - 1.001); fz = clamp(fz, 0, REG_N - 1.001);
  const i = Math.floor(fx), j = Math.floor(fz);
  const tx = fx - i, tz = fz - j;
  const b00 = (j * REG_N + i) * RC, b10 = b00 + RC, b01 = b00 + REG_N * RC, b11 = b01 + RC;
  for (let k = 0; k < RC; k++) {
    _w[k] = (regW[b00 + k] * (1 - tx) + regW[b10 + k] * tx) * (1 - tz) + (regW[b01 + k] * (1 - tx) + regW[b11 + k] * tx) * tz;
  }
  return _w;
}

/** Dominant region id at (x,z). */
export function regionAt(x, z) {
  const w = regionWeights(x, z);
  let best = 0;
  for (let k = 1; k < RC; k++) if (w[k] > w[best]) best = k;
  return best;
}

/** True inside the 깊은목 rim road circle (the bowl side). */
export function inAbyss(x, z) { return Math.hypot(x - ABYSS.x, z - ABYSS.z) < ABYSS.rimR; }

/** Surface type used for friction and sound. */
export function surfaceAt(x, z, h = height(x, z), ny = normal(x, z).y) {
  if (h < 0.05) return 'water';
  const r = regionAt(x, z);
  const steep = ny < 0.8;
  if (r === 4) {
    if (steep && ny < 0.7) return 'rock';
    return noise.noise2D(x / 40, z / 40) > 0.55 ? 'ice' : 'snow';
  }
  if (r === 5) return inAbyss(x, z) || steep ? 'rock' : 'sand';
  if (r === 2) return steep ? 'rock' : 'sand';
  if (r === 1) return h < 6 ? 'salt' : steep ? 'rock' : 'grass';
  if (h < 2.5) return 'sand';
  if (ny < 0.72) return 'rock';
  return 'grass';
}

/** Raw macro array access for map/minimap and water foam baking. */
export function macroData() { return { data: macro, N: MACRO_N, step: MACRO_STEP }; }
export function isBaked() { return baked; }

/** Raycast against terrain. Returns distance t or -1. */
export function raycastTerrain(ox, oy, oz, dx, dy, dz, maxDist = 400, step = 2) {
  let prevT = 0;
  if (oy - height(ox, oz) < 0) return 0;
  for (let t = step; t <= maxDist; t += step) {
    const x = ox + dx * t, y = oy + dy * t, z = oz + dz * t;
    const d = y - height(x, z);
    if (d < 0) {
      // refine
      let a = prevT, b = t;
      for (let k = 0; k < 8; k++) {
        const m = (a + b) / 2;
        const dm = oy + dy * m - height(ox + dx * m, oz + dz * m);
        if (dm < 0) b = m; else a = m;
      }
      return (a + b) / 2;
    }
    prevT = t;
  }
  return -1;
}
