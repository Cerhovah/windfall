// Course system (GDD 11.1, 11.2 C/G codes, 11.4 ghosts, 12.6 하늬의 도전 코스).
// Post-game course editor at the post office desk, ring-course runner (timer, rings, ghost race),
// ghost recording (10 Hz, delta encoded, max 3 min) and share codes. Daily express reuses the runner.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { h } from '../ui/ui.js';
import { height, raycastTerrain } from '../world/heightfield.js';
import { patchRestore } from '../world/restore.js';
import { physics } from '../world/physicsWorld.js';
import { encodeCode, decodeCode } from '../core/codec.js';
import { hashString } from '../core/noise.js';

// ------------------------------------------------------------------ constants & pure helpers
export const OBJ = { RING: 0, STONE: 1, ANCHOR: 2, START: 3, FINISH: 4 };
export const OBJ_INFO = [
  { key: 'ring', name: '바람고리', icon: '◎', defH: 8, desc: '지나가면 스타일 +50' },
  { key: 'stone', name: '상승석', icon: '▲', defH: 0, desc: '위로 부는 바람 10 m/s · 높이 40 m' },
  { key: 'anchor', name: '앵커 말뚝', icon: '⚓', defH: 0, desc: '바람갈고리를 걸 수 있어요' },
  { key: 'start', name: '출발 우체통', icon: '▶', defH: 0, desc: '코스마다 하나' },
  { key: 'finish', name: '도착 우체통', icon: '⚑', defH: 0, desc: '코스마다 하나' },
];
export const MAX_OBJS = 40;
export const RING_R = 6;
export const POST_H = 6;
export const STONE_LIFT = { strength: 10, height: 40, radius: 9 };
export const GHOST_HZ = 10;
export const GHOST_MAX_SEC = 180;
export const GHOST_MAX = GHOST_MAX_SEC * GHOST_HZ;
export const STATE_CODES = ['ground', 'air', 'glide', 'grapple', 'tumble', 'sink', 'wall', 'locked'];
const ROT_STEP = Math.PI / 12;
const MAX_COURSES = 12;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const q2 = (v) => Math.round(v * 2) / 2;
export const rotAngle = (r) => r * ROT_STEP;
export function rotIdxFromAngle(a) { return ((Math.round(a / ROT_STEP) % 24) + 24) % 24; }

/** Validate + normalise compact objects [type, x, y, z, rotIdx] (0.5 m grid, one start/finish, ≤ 40). */
export function sanitizeObjs(list) {
  const out = [];
  let hasS = false, hasF = false;
  for (const o of list || []) {
    if (!Array.isArray(o) || o.length < 5) continue;
    let [t, x, y, z, r] = o.slice(0, 5).map(Number);
    if (![t, x, y, z, r].every(Number.isFinite)) continue;
    t = Math.round(t);
    if (t < 0 || t > 4) continue;
    if (t === OBJ.START) { if (hasS) continue; hasS = true; }
    if (t === OBJ.FINISH) { if (hasF) continue; hasF = true; }
    out.push([t, clamp(q2(x), -1020, 1020), clamp(q2(y), -5, 900), clamp(q2(z), -1020, 1020), ((Math.round(r) % 24) + 24) % 24]);
    if (out.length >= MAX_OBJS) break;
  }
  return out;
}
export function quantizeObjs(objs) { return objs.map(([t, x, y, z, r]) => [t, Math.round(x * 2), Math.round(y * 2), Math.round(z * 2), r]); }
export function dequantizeObjs(arr) {
  return sanitizeObjs((Array.isArray(arr) ? arr : []).map((a) => (Array.isArray(a) ? [a[0], a[1] / 2, a[2] / 2, a[3] / 2, a[4]] : null)).filter(Boolean));
}
export function courseSig(objs) { return hashString(JSON.stringify(quantizeObjs(objs))).toString(36); }
export function coursePayload(c) {
  return { v: 1, n: String(c.name || '').slice(0, 24), a: String(c.author || '').slice(0, 12), o: quantizeObjs(c.objs || []) };
}
export function courseFromPayload(p) {
  if (!p || !Array.isArray(p.o)) throw new Error('코스 정보가 비어 있어요.');
  const objs = dequantizeObjs(p.o);
  if (!objs.length) throw new Error('코스에 놓인 물체가 없어요.');
  return { name: String(p.n || '받은 코스').slice(0, 24), author: String(p.a || '').slice(0, 12), objs };
}
export function hasStartFinish(objs) {
  return objs.some((o) => o[0] === OBJ.START) && objs.some((o) => o[0] === OBJ.FINISH);
}

/** Ghost samples: flat [x,y,z,yaw,stateIdx,...] → delta-encoded ints (0.1 m, 1/256 turn). */
export function ghostEncode(samples) {
  const out = [];
  let px = 0, py = 0, pz = 0, pa = 0;
  const n = Math.min(Math.floor(samples.length / 5), GHOST_MAX + 1);
  for (let k = 0; k < n; k++) {
    const i = k * 5;
    const X = Math.round(samples[i] * 10), Y = Math.round(samples[i + 1] * 10), Z = Math.round(samples[i + 2] * 10);
    const A = ((Math.round((samples[i + 3] / (2 * Math.PI)) * 256) % 256) + 256) % 256;
    const S = samples[i + 4] | 0;
    if (k === 0) out.push(X, Y, Z, A, S);
    else {
      let da = A - pa;
      if (da > 127) da -= 256;
      if (da < -128) da += 256;
      out.push(X - px, Y - py, Z - pz, da, S);
    }
    px = X; py = Y; pz = Z; pa = A;
  }
  return out;
}
export function ghostDecode(arr) {
  if (!Array.isArray(arr)) return new Float32Array(0);
  const n = Math.min(Math.floor(arr.length / 5), GHOST_MAX + 1);
  const f = new Float32Array(n * 5);
  let X = 0, Y = 0, Z = 0, A = 0;
  for (let k = 0; k < n; k++) {
    const i = k * 5;
    const v0 = +arr[i] || 0, v1 = +arr[i + 1] || 0, v2 = +arr[i + 2] || 0, v3 = +arr[i + 3] || 0;
    if (k === 0) { X = v0; Y = v1; Z = v2; A = v3; } else { X += v0; Y += v1; Z += v2; A = (((A + v3) % 256) + 256) % 256; }
    f[i] = X / 10; f[i + 1] = Y / 10; f[i + 2] = Z / 10; f[i + 3] = (A / 256) * 2 * Math.PI;
    f[i + 4] = clamp(arr[i + 4] | 0, 0, STATE_CODES.length - 1);
  }
  return f;
}

/** Did the segment p0→p1 (player centre) pass through ring o = [type,x,y,z,rot]? */
export function ringPass(o, p0, p1, r = RING_R) {
  const a = rotAngle(o[4]);
  const nx = Math.sin(a), nz = Math.cos(a);
  const s0 = (p0.x - o[1]) * nx + (p0.z - o[3]) * nz;
  const s1 = (p1.x - o[1]) * nx + (p1.z - o[3]) * nz;
  if (s0 === s1 || s0 * s1 > 0) return false;
  const t = s0 / (s0 - s1);
  const hx = p0.x + (p1.x - p0.x) * t - o[1];
  const hy = p0.y + (p1.y - p0.y) * t - o[2];
  const hz = p0.z + (p1.z - p0.z) * t - o[3];
  return hx * hx + hy * hy + hz * hz <= r * r;
}

export function formatTime(sec) {
  if (sec == null || !Number.isFinite(sec)) return '—';
  const s = Math.max(0, sec);
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${m}:${r < 10 ? '0' : ''}${r.toFixed(2)}`;
}

/**
 * Collider probe for layoutCourse backed by the live physics world. blockedFn(x, z, r, yLo, yHi) returns the
 * highest top of any static collider within r of (x,z) that overlaps the height band [yLo, yHi] (truthy →
 * blocked), or 0 when free. The band defaults to standing height over the terrain (ground+0.25 .. ground+3),
 * so canopies, bridges and islands overhead don't block a spot on the ground. Colliders belonging to a
 * loaded course (tag 'course') and moving platforms are ignored.
 */
export function makeColliderProbe(ph = physics, heightFn = height) {
  return (x, z, r = 3, yLo, yHi) => {
    if (!ph || typeof ph._near !== 'function') return 0;
    const th = Math.max(heightFn(x, z), 0);
    const lo = yLo ?? th + 0.25, hi = yHi ?? th + 3;
    let best = 0;
    const seen = new Set();
    for (let a = -1; a <= 1; a += 2) for (let b = -1; b <= 1; b += 2) {
      for (const c of ph._near(x + a * r, z + b * r)) {
        if (seen.has(c)) continue;
        seen.add(c);
        if (c.moving || c.tag === 'course') continue;
        const top = ph._top(c);
        if (top <= lo || ph._bottom(c) >= hi) continue;
        if (!ph._contains(c, x, z, r)) continue;
        if (top > best) best = top;
      }
    }
    return best;
  };
}

// Set by coursesSystem.init once the world's colliders exist, so other callers (daily.js) get it too.
let defaultBlockedFn = null;

/** Nearest spot within maxR (2 m spiral steps) that blockedFn reports free, staying on similar ground. */
function freeSpotNear(x, z, blockedFn, H, maxR = 18) {
  if (!blockedFn || !blockedFn(x, z, 3)) return [x, z];
  const h0 = H(x, z);
  const land = h0 > 0.5;
  for (let rr = 2; rr <= maxR; rr += 2) {
    const n = Math.max(8, Math.ceil((2 * Math.PI * rr) / 2));
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const cx = Math.round(x + Math.sin(a) * rr), cz = Math.round(z + Math.cos(a) * rr);
      const hh = H(cx, cz);
      if (land && hh <= 0.5) continue;
      if (Math.abs(hh - h0) > 6) continue;
      if (!blockedFn(cx, cz, 3)) return [cx, cz];
    }
  }
  return [x, z];
}

/**
 * Lay a glide course along waypoints [[x,z,agl?], ...] (first = start, last = finish).
 * Rings get terrain clearance; updraft stones are inserted where the glide budget runs out.
 * blockedFn(x, z, r, yLo?, yHi?) (optional; see makeColliderProbe) reports colliders: start/finish/stones are
 * moved off them (nearest free spot within ~18 m) and rings clear their tops.
 */
export function layoutCourse(wps, { ringAgl = 10, glide = 8, heightFn = height, lift = STONE_LIFT.height, blockedFn = defaultBlockedFn } = {}) {
  const H = (x, z) => Math.max(heightFn(x, z), 0);
  // raise y until nothing within r overlaps [y - margin, y + margin] (stacked towers are climbed in turn)
  const clearY = (x, z, r, y, margin) => {
    if (!blockedFn) return y;
    for (let it = 0; it < 8; it++) {
      const t = Number(blockedFn(x, z, r, y - margin, y + margin)) || 0;
      if (!t || t + margin <= y) break;
      y = t + margin;
    }
    return y;
  };
  const objs = [];
  if (!wps || wps.length < 2) return objs;
  const [sx, sz] = freeSpotNear(Math.round(wps[0][0]), Math.round(wps[0][1]), blockedFn, H);
  const sy = H(sx, sz);
  objs.push([OBJ.START, Math.round(sx), q2(sy), Math.round(sz), rotIdxFromAngle(Math.atan2(wps[1][0] - sx, wps[1][1] - sz))]);
  let alt = sy + 3;
  let px = sx, pz = sz;
  for (let i = 1; i < wps.length - 1 && objs.length < MAX_OBJS - 2; i++) {
    const x = Math.round(wps[i][0]), z = Math.round(wps[i][1]);
    const agl = wps[i][2] ?? ringAgl;
    const d = Math.hypot(x - px, z - pz);
    const n = Math.max(2, Math.ceil(d / 8));
    let req = H(x, z) + agl;
    for (let k = 1; k < n; k++) req = Math.max(req, H(px + ((x - px) * k) / n, pz + ((z - pz) * k) / n) + 6);
    if (blockedFn) {
      // clear roofs, trunks and rocks too: the ring itself (radius RING_R) and the flight line into it
      for (let pass = 0; pass < 2; pass++) {
        req = clearY(x, z, RING_R + 1, req, RING_R + 1);
        for (let k = 1; k < n; k++) req = Math.max(req, clearY(px + ((x - px) * k) / n, pz + ((z - pz) * k) / n, 4, req, 6));
      }
    }
    let arrive = alt - d / glide;
    let stones = 0;
    let from = 0; // fraction of the segment already flown when the last stone lifted us
    while (arrive < req + 2 && stones < 2 && objs.length < MAX_OBJS - 2) {
      const f = stones === 0 ? Math.min(0.35, Math.max(0.15, 22 / Math.max(d, 1))) : 0.7;
      const [qx, qz] = freeSpotNear(Math.round(px + (x - px) * f), Math.round(pz + (z - pz) * f), blockedFn, H);
      const g = H(qx, qz);
      objs.push([OBJ.STONE, qx, q2(g), qz, 0]);
      alt = Math.max(alt - (d * (f - from)) / glide, g + lift - 4);
      from = f;
      arrive = alt - (d * (1 - f)) / glide;
      stones++;
    }
    const ry = Math.max(req, Math.min(arrive - 4, req + 14));
    const nxt = wps[i + 1];
    const hin = Math.atan2(x - px, z - pz), hout = Math.atan2(nxt[0] - x, nxt[1] - z);
    const hd = Math.atan2(Math.sin(hin) + Math.sin(hout), Math.cos(hin) + Math.cos(hout));
    objs.push([OBJ.RING, x, q2(ry), z, rotIdxFromAngle(hd)]);
    alt = ry + 1;
    px = x; pz = z;
  }
  const [fx, fz] = freeSpotNear(Math.round(wps[wps.length - 1][0]), Math.round(wps[wps.length - 1][1]), blockedFn, H);
  objs.push([OBJ.FINISH, Math.round(fx), q2(H(fx, fz)), Math.round(fz), rotIdxFromAngle(Math.atan2(fx - px, fz - pz))]);
  return sanitizeObjs(objs);
}

/** Path length start → stones/rings (in order) → finish. */
export function coursePathLength(objs) {
  const pts = orderedPath(objs);
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
  return L;
}
function orderedPath(objs, liftY = STONE_LIFT.height - 6) {
  const s = objs.find((o) => o[0] === OBJ.START), f = objs.find((o) => o[0] === OBJ.FINISH);
  const pts = [];
  if (s) pts.push([s[1], s[2] + 1, s[3]]);
  for (const o of objs) {
    if (o[0] === OBJ.RING) pts.push([o[1], o[2], o[3]]);
    else if (o[0] === OBJ.STONE) pts.push([o[1], o[2] + liftY, o[3]]);
  }
  if (f) pts.push([f[1], f[2] + 1, f[3]]);
  return pts;
}

/** A plausible ghost flown along the course at `speed` m/s (used for 하늬 and daily pace). */
export function syntheticGhost(objs, { speed = 19, heightFn = height } = {}) {
  const pts = orderedPath(objs).map((p) => new THREE.Vector3(p[0], p[1], p[2]));
  if (pts.length < 2) return null;
  const stones = objs.filter((o) => o[0] === OBJ.STONE).length;
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const L = curve.getLength();
  const dur = Math.min(GHOST_MAX_SEC - 1, L / speed + stones * 7 + 1.5); // ~7 s circling per stone
  const n = Math.floor(dur * GHOST_HZ) + 1;
  const s = [];
  const v = new THREE.Vector3(), tg = new THREE.Vector3();
  for (let k = 0; k < n; k++) {
    const u = Math.min(1, k / (n - 1));
    curve.getPointAt(u, v);
    curve.getTangentAt(u, tg);
    const gy = Math.max(heightFn(v.x, v.z), 0);
    const t = k / GHOST_HZ;
    const onGround = t < 1.2 || t > dur - 1;
    const y = onGround ? Math.max(gy, Math.min(v.y, gy + 0.4)) : Math.max(v.y, gy + 1);
    s.push(v.x, y, v.z, Math.atan2(tg.x, tg.z), STATE_CODES.indexOf(onGround ? 'ground' : 'glide'));
  }
  return { t: Math.round(dur * 100) / 100, s: ghostEncode(s), who: '하늬' };
}

/** Time the ghost passed each ring (index into objs → seconds). */
export function ghostSplits(dec, objs) {
  const out = new Map();
  const n = dec.length / 5;
  const a = { x: 0, y: 0, z: 0 }, b = { x: 0, y: 0, z: 0 };
  for (let k = 1; k < n; k++) {
    const i = k * 5;
    a.x = dec[i - 5]; a.y = dec[i - 4] + 0.9; a.z = dec[i - 3];
    b.x = dec[i]; b.y = dec[i + 1] + 0.9; b.z = dec[i + 2];
    objs.forEach((o, j) => { if (o[0] === OBJ.RING && !out.has(j) && ringPass(o, a, b, RING_R + 1.5)) out.set(j, k / GHOST_HZ); });
  }
  return out;
}

// 하늬의 도전 코스 (GDD 12.6): waypoints laid on the terrain at init.
export const HANUI_COURSES = [
  { id: 'hanui-1', name: '살랑 바람개비 한 바퀴', region: 0, agl: 14,
    wps: [[-300, 330], [-345, 372], [-395, 430], [-440, 490], [-500, 535], [-575, 545], [-645, 592], [-628, 662], [-560, 692], [-470, 615], [-545, 590]],
    line: '풍차 바람을 타면 생각보다 멀리 가. 내 고스트 따라올 수 있겠어?' },
  { id: 'hanui-2', name: '물비늘 소금길 징검다리', region: 1, agl: 10,
    wps: [[432, 628], [465, 602], [525, 585], [590, 600], [650, 640, 14], [690, 690, 14], [662, 742], [605, 735], [560, 705]],
    line: '해안은 평평해서 상승석이 생명줄이야. 빙글빙글, 알지?' },
  { id: 'hanui-3', name: '붉은바위 협곡 미끄럼틀', region: 2, agl: 11, searchStart: 70,
    wps: [[720, -130], [682, -172], [640, -214], [592, -250], [566, -300], [602, -356], [660, -380], [700, -330], [640, -280]],
    line: '협곡 벽에 너무 붙지 마. 나도 거기서 몇 번 굴렀거든.' },
  { id: 'hanui-4', name: '안개버섯 숲 산책길', region: 3, agl: 12, searchStart: 60,
    wps: [[-420, -250], [-462, -282], [-520, -320], [-580, -342], [-640, -382], [-700, -500], [-640, -548], [-600, -500]],
    line: '안개 속에선 고리 색을 믿어. 금빛이 다음 고리야.' },
  { id: 'hanui-5', name: '서리등 대활강', region: 4, agl: 12, searchStart: 45,
    wps: [[30, -150], [20, -222], [0, -300], [-30, -380], [-66, -455], [-82, -540], [-100, -600], [-96, -612]],
    line: '정상에서 김서림까지 한 번에! 7년 전 내 최고 기록이야.' },
];
const HANUI_REWARD = [20, 25, 30, 35, 45];

export function bestStartNear(x, z, r, heightFn = height) {
  let bx = x, bz = z, bh = heightFn(x, z);
  for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) {
    const px = x + (i / 4) * r, pz = z + (j / 4) * r;
    const hh = heightFn(px, pz);
    const slope = Math.abs(heightFn(px + 2, pz) - heightFn(px - 2, pz)) + Math.abs(heightFn(px, pz + 2) - heightFn(px, pz - 2));
    if (hh > bh && slope < 2.4) { bh = hh; bx = px; bz = pz; }
  }
  return [Math.round(bx), Math.round(bz)];
}

// ------------------------------------------------------------------ CSS
const CSS = `
#modal-layer.tw-clear { background: transparent; }
.twc-run { position: absolute; top: 64px; left: 50%; transform: translateX(-50%); display: none; gap: 14px; align-items: center; background: rgba(255,248,236,.93); padding: 7px 18px; border-radius: 999px; font-size: 16px; box-shadow: 0 4px 14px rgba(0,0,0,.15); color: var(--ink); white-space: nowrap; }
.twc-run.show { display: flex; }
.twc-run .tm { font-weight: 800; font-size: 22px; font-variant-numeric: tabular-nums; min-width: 92px; text-align: center; }
.twc-run .rg { color: var(--accent); font-weight: 800; }
.twc-run .gh { color: #4f9fc0; font-weight: 700; font-variant-numeric: tabular-nums; }
.twc-run .gh.fast { color: #2f9e62; } .twc-run .gh.slow { color: #d0573a; }
.twc-run .hint { font-size: 12px; opacity: .65; }
.twc-count { position: absolute; left: 50%; top: 36%; transform: translate(-50%, -50%); font-size: 120px; font-weight: 900; color: #fff; text-shadow: 0 5px 0 var(--accent), 0 12px 34px rgba(59,52,80,.45); display: none; pointer-events: none; }
.twc-count.show { display: block; }
.twc-count.pop { animation: twcPop .85s ease-out; }
@keyframes twcPop { from { transform: translate(-50%, -50%) scale(1.7); opacity: 0; } 25% { opacity: 1; } to { transform: translate(-50%, -50%) scale(1); } }
.twc-full { position: absolute; inset: 0; }
.twc-capture { position: absolute; inset: 0; cursor: crosshair; }
.twc-help { position: absolute; left: 18px; top: 18px; padding: 12px 16px; font-size: 13.5px; line-height: 1.7; max-width: 290px; }
.twc-help b { color: var(--accent); }
.twc-bar { position: absolute; left: 50%; bottom: 16px; transform: translateX(-50%); padding: 12px 16px; display: flex; flex-direction: column; gap: 9px; width: min(860px, 94vw); box-sizing: border-box; }
.twc-tools { display: flex; gap: 6px; flex-wrap: wrap; }
.twc-tool { flex: 1; min-width: 110px; display: flex; flex-direction: column; align-items: center; gap: 1px; padding: 7px 6px; border-radius: 10px; background: var(--paper-2); border: 2px solid transparent; cursor: pointer; font-family: var(--font); color: var(--ink); font-size: 14px; }
.twc-tool .ic { font-size: 20px; line-height: 1; }
.twc-tool .k { font-size: 11px; opacity: .6; }
.twc-tool.on { border-color: var(--accent); background: #fff1e6; }
.twc-line { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; font-size: 14px; }
.twc-line .grow { flex: 1; }
.twc-line .btn { padding: 7px 13px; font-size: 14px; }
.twc-line input { font-family: var(--font); font-size: 14px; padding: 6px 10px; border-radius: 8px; border: 2px solid #eadcc2; background: #fff; color: var(--ink); width: 180px; }
.twc-stat { font-variant-numeric: tabular-nums; color: var(--ink-soft); }
.twc-stat b { color: var(--ink); }
.twc-book { width: min(780px, 94vw); max-height: 86vh; overflow: auto; padding: 22px 26px; box-sizing: border-box; }
.twc-book h2 { margin: 0 0 4px; font-size: 26px; }
.twc-book .lead { color: var(--ink-soft); font-size: 14px; margin-bottom: 14px; }
.twc-tabs { display: flex; gap: 6px; margin: 8px 0 14px; flex-wrap: wrap; }
.twc-tabs .btn { padding: 8px 14px; font-size: 15px; }
.twc-row { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-radius: 10px; background: var(--paper-2); margin-bottom: 8px; }
.twc-row .nm { flex: 1; font-weight: 700; min-width: 0; }
.twc-row .sub { display: block; font-size: 13px; color: var(--ink-soft); font-weight: 400; margin-top: 2px; }
.twc-row .btn { padding: 6px 12px; font-size: 14px; }
.twc-row .badge { font-size: 12px; background: var(--good); color: #fff; border-radius: 999px; padding: 1px 8px; margin-left: 6px; font-weight: 700; }
.twc-row .badge.gold { background: var(--gold); color: var(--ink); }
.twc-empty { text-align: center; color: var(--ink-soft); padding: 22px 0; font-size: 15px; }
.twc-daily { display: flex; align-items: center; gap: 14px; padding: 14px 16px; border-radius: 12px; background: linear-gradient(90deg, #fff1d6, #ffe4d6); margin-bottom: 6px; }
.twc-daily .nm { flex: 1; font-weight: 800; font-size: 17px; }
.twc-daily .sub { display: block; font-size: 13px; font-weight: 400; color: var(--ink-soft); }
.twc-code { padding: 22px 24px; width: min(560px, 92vw); box-sizing: border-box; }
.twc-code textarea { width: 100%; height: 130px; box-sizing: border-box; font-family: ui-monospace, Consolas, monospace; font-size: 12px; border-radius: 10px; border: 2px solid #eadcc2; padding: 10px; resize: none; color: var(--ink); background: #fff; user-select: text; -webkit-user-select: text; }
.twc-code .acts, .twc-result .acts { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; flex-wrap: wrap; }
.twc-result { padding: 26px 32px; text-align: center; min-width: 340px; max-width: 92vw; box-sizing: border-box; }
.twc-result .big { font-size: 52px; font-weight: 900; font-variant-numeric: tabular-nums; margin: 6px 0; }
.twc-result .tag { display: inline-block; background: var(--gold); border-radius: 999px; padding: 3px 12px; font-weight: 800; font-size: 15px; margin-bottom: 6px; }
.twc-result .ln { color: var(--ink-soft); font-size: 15px; margin: 3px 0; }
.twc-result .stars { font-size: 34px; color: var(--gold); letter-spacing: 4px; text-shadow: 0 2px 0 rgba(59,52,80,.25); }
.twc-result .acts { justify-content: center; margin-top: 18px; }
`;
let cssDone = false;
function injectCss() {
  if (cssDone || typeof document === 'undefined') return;
  cssDone = true;
  document.head.appendChild(h('style', {}, CSS));
}
function isTyping() {
  const a = typeof document !== 'undefined' ? document.activeElement : null;
  return !!a && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA' || a.isContentEditable);
}
function shiftDown(game) { return game.input.down.has('ShiftLeft') || game.input.down.has('ShiftRight'); }
function ctrlDown(game) { return game.input.down.has('ControlLeft') || game.input.down.has('ControlRight') || game.input.down.has('MetaLeft'); }

// ------------------------------------------------------------------ geometry builders
function prep(geo, color, mat4) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (mat4) g.applyMatrix4(mat4);
  g.deleteAttribute('uv');
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
const M = (x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, s = 1, sy = s, sz = s) => new THREE.Matrix4().compose(
  new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(s, sy, sz));

function ringGeometry() {
  const g = new THREE.TorusGeometry(RING_R, 0.42, 7, 36).toNonIndexed();
  g.deleteAttribute('uv');
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  // stripes by triangle centroid angle (postal stripes: cream / soft peach)
  for (let t = 0; t < pos.count; t += 3) {
    const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3, cy = (pos.getY(t) + pos.getY(t + 1) + pos.getY(t + 2)) / 3;
    const a = Math.atan2(cy, cx);
    const stripe = Math.floor(((a + Math.PI) / (2 * Math.PI)) * 12) % 2;
    const c = stripe ? [1, 1, 1] : [0.8, 0.78, 0.9];
    for (let k = 0; k < 3; k++) col.set(c, (t + k) * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  // little hanging tassels at the bottom
  const tassel = prep(new THREE.ConeGeometry(0.35, 1.1, 5), '#ff8a5b', M(0, -RING_R - 0.7, 0, Math.PI));
  return mergeGeometries([g, tassel]);
}
function stoneGeometry() {
  return mergeGeometries([
    prep(new THREE.DodecahedronGeometry(1.7, 0), '#a59cb4', M(0, 0.7, 0, 0.3, 0.2, 0, 1, 0.62, 1)),
    prep(new THREE.CylinderGeometry(1.25, 1.35, 0.32, 7), '#ffd36b', M(0, 1.55, 0)),
    prep(new THREE.OctahedronGeometry(0.42, 0), '#fff3c4', M(0, 2.25, 0)),
  ]);
}
function postGeometry() {
  return mergeGeometries([
    prep(new THREE.CylinderGeometry(0.7, 0.85, 0.5, 6), '#9c9488', M(0, 0.25, 0)),
    prep(new THREE.CylinderGeometry(0.24, 0.3, POST_H, 6), '#b07a4a', M(0, POST_H / 2, 0)),
    prep(new THREE.TorusGeometry(0.5, 0.13, 5, 10), '#ffd36b', M(0, POST_H + 0.35, 0)),
    prep(new THREE.OctahedronGeometry(0.22, 0), '#ff8a5b', M(0, POST_H + 0.35, 0)),
  ]);
}
function mailboxGeometry(kind) {
  const flagA = kind === 'start' ? '#57c785' : '#ffd36b';
  const flagB = kind === 'start' ? '#9be3c2' : '#3b3450';
  const parts = [
    prep(new THREE.BoxGeometry(0.22, 1.2, 0.22), '#8a5a3a', M(0, 0.6, 0)),
    prep(new THREE.BoxGeometry(0.9, 0.7, 0.6), kind === 'start' ? '#ff6b5b' : '#ff8a5b', M(0, 1.45, 0)),
    prep(new THREE.CylinderGeometry(0.3, 0.3, 0.9, 8, 1, false, 0, Math.PI), kind === 'start' ? '#ff6b5b' : '#ff8a5b', M(0, 1.8, 0, 0, 0, Math.PI / 2)),
    prep(new THREE.BoxGeometry(0.5, 0.06, 0.02), '#3b3450', M(0, 1.55, 0.31)),
    prep(new THREE.CylinderGeometry(0.05, 0.05, 2.2, 5), '#ffffff', M(0.5, 2.1, 0)),
  ];
  // flag: 2x2 checker (finish) or two-tone (start)
  for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
    const c = kind === 'start' ? (j === 0 ? flagA : flagB) : ((i + j) % 2 ? flagA : flagB);
    parts.push(prep(new THREE.BoxGeometry(0.35, 0.28, 0.04), c, M(0.5 + 0.18 + i * 0.35, 2.95 - j * 0.28, 0)));
  }
  return mergeGeometries(parts);
}
function ghostBodyGeometry() {
  return mergeGeometries([
    prep(new THREE.BoxGeometry(0.55, 0.1, 1.7), '#ffffff', M(0, 0.1, 0)),
    prep(new THREE.CylinderGeometry(0.2, 0.28, 0.9, 6), '#ffffff', M(0, 0.65, 0)),
    prep(new THREE.SphereGeometry(0.24, 8, 6), '#ffffff', M(0, 1.32, 0)),
  ]);
}
function ghostWingGeometry() {
  const g = new THREE.BufferGeometry();
  const v = new Float32Array([
    0, 2.1, 0.95, -2.3, 1.85, -0.55, 0, 2.15, -0.35,
    0, 2.1, 0.95, 0, 2.15, -0.35, 2.3, 1.85, -0.55,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}
function gradientTexture(streaks) {
  const cv = document.createElement('canvas');
  cv.width = 64; cv.height = 256;
  const c = cv.getContext('2d');
  if (streaks) {
    for (let i = 0; i < 9; i++) {
      const x = (i * 7.1 + 3) % 64, y = (i * 53) % 256, len = 50 + ((i * 37) % 70);
      const g = c.createLinearGradient(0, y, 0, y + len);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,255,255,.95)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(x, y, 2.5, len);
      if (y + len > 256) c.fillRect(x, y - 256, 2.5, len);
    }
  } else {
    const g = c.createLinearGradient(0, 0, 0, 256);
    g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.75, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,.9)');
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 256);
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function nameTag(text, color) {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 64;
  const c = cv.getContext('2d');
  c.font = "800 30px 'Pretendard','Apple SD Gothic Neo','Malgun Gothic','Noto Sans KR',sans-serif";
  const w = Math.min(240, c.measureText(text).width + 34);
  c.fillStyle = 'rgba(255,248,236,.9)';
  const x0 = (256 - w) / 2;
  c.beginPath();
  if (c.roundRect) c.roundRect(x0, 10, w, 44, 22); else c.rect(x0, 10, w, 44);
  c.fill();
  c.fillStyle = color;
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0.9 }));
  sp.scale.set(3.2, 0.8, 1);
  return sp;
}

// ------------------------------------------------------------------ world view of a course (few draw calls)
const C_RING = new THREE.Color('#e9f6ff'), C_NEXT = new THREE.Color('#ffd36b'), C_PASSED = new THREE.Color('#9be3c2'),
  C_HOVER = new THREE.Color('#ff9e7a'), C_WHITE = new THREE.Color('#ffffff');

class CourseView {
  constructor(scene) {
    this.group = new THREE.Group();
    this.group.name = 'course-view';
    this.group.visible = false;
    scene.add(this.group);
    const lam = (opts = {}) => new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...opts });
    this.geo = { ring: ringGeometry(), stone: stoneGeometry(), post: postGeometry(), start: mailboxGeometry('start'), finish: mailboxGeometry('finish') };
    this.ringMat = lam({ emissive: new THREE.Color('#ffe9c8'), emissiveIntensity: 0.28 });
    this.stoneMat = patchRestore(lam());
    this.postMat = patchRestore(lam());
    this.boxMatS = patchRestore(lam({ emissive: new THREE.Color('#000000') }));
    this.boxMatF = patchRestore(lam({ emissive: new THREE.Color('#000000') }));
    const inst = (geo, mat, n) => {
      const m = new THREE.InstancedMesh(geo, mat, n);
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.count = 0; m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false;
      m.setColorAt(0, C_WHITE);
      this.group.add(m);
      return m;
    };
    this.rings = inst(this.geo.ring, this.ringMat, MAX_OBJS);
    this.rings.castShadow = false;
    this.stones = inst(this.geo.stone, this.stoneMat, MAX_OBJS);
    this.posts = inst(this.geo.post, this.postMat, MAX_OBJS);
    this.startBox = new THREE.Mesh(this.geo.start, this.boxMatS);
    this.finishBox = new THREE.Mesh(this.geo.finish, this.boxMatF);
    for (const b of [this.startBox, this.finishBox]) { b.castShadow = true; b.visible = false; this.group.add(b); }
    // updraft streak columns + start/finish beacons (additive, unlit)
    this.streakTex = gradientTexture(true);
    this.streakTex.repeat.set(3, 1);
    this.streaks = new THREE.InstancedMesh(new THREE.CylinderGeometry(STONE_LIFT.radius * 0.7, STONE_LIFT.radius * 0.9, STONE_LIFT.height, 16, 1, true),
      new THREE.MeshBasicMaterial({ map: this.streakTex, color: '#fff1c2', transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: true }), MAX_OBJS);
    this.streaks.count = 0; this.streaks.frustumCulled = false;
    this.group.add(this.streaks);
    this.beacons = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.9, 1.3, 70, 10, 1, true),
      new THREE.MeshBasicMaterial({ map: gradientTexture(false), transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }), 2);
    this.beacons.count = 0; this.beacons.frustumCulled = false;
    this.beacons.setColorAt(0, C_WHITE);
    this.group.add(this.beacons);
    // editor guide path
    this.pathGeo = new THREE.BufferGeometry();
    this.pathGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((MAX_OBJS + 2) * 3), 3));
    this.path = new THREE.Line(this.pathGeo, new THREE.LineDashedMaterial({ color: '#ff8a5b', dashSize: 3, gapSize: 2, transparent: true, opacity: 0.85 }));
    this.path.frustumCulled = false; this.path.visible = false;
    this.group.add(this.path);
    this.objs = [];
    this.map = []; // obj index -> {mesh, i}
    this._m = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1);
    this._e = new THREE.Euler();
    this._c = new THREE.Color();
    this.t = 0;
  }

  set(objs, { showPath = false } = {}) {
    this.objs = objs;
    const m = this._m, q = this._q, p = this._p, s = this._s;
    let nr = 0, ns = 0, np = 0, nb = 0;
    this.map = [];
    this.startBox.visible = this.finishBox.visible = false;
    objs.forEach((o, idx) => {
      const [t, x, y, z, r] = o;
      q.setFromEuler(this._e.set(0, rotAngle(r), 0));
      p.set(x, y, z);
      s.set(1, 1, 1);
      m.compose(p, q, s);
      if (t === OBJ.RING) { this.rings.setMatrixAt(nr, m); this.map[idx] = { mesh: this.rings, i: nr++ }; }
      else if (t === OBJ.STONE) {
        this.stones.setMatrixAt(ns, m);
        p.set(x, y + 1.6 + STONE_LIFT.height / 2, z); s.set(1, 1, 1); q.identity();
        m.compose(p, q, s);
        this.streaks.setMatrixAt(ns, m);
        this.map[idx] = { mesh: this.stones, i: ns++ };
      } else if (t === OBJ.ANCHOR) { this.posts.setMatrixAt(np, m); this.map[idx] = { mesh: this.posts, i: np++ }; }
      else {
        const box = t === OBJ.START ? this.startBox : this.finishBox;
        box.position.set(x, y, z); box.rotation.set(0, rotAngle(r), 0); box.visible = true;
        this.map[idx] = { mesh: box, i: -1 };
        q.identity(); p.set(x, y + 35, z); s.set(1, 1, 1); m.compose(p, q, s);
        this.beacons.setMatrixAt(nb, m);
        this.beacons.setColorAt(nb, this._c.set(t === OBJ.START ? '#7be0a0' : '#ffd36b'));
        nb++;
      }
    });
    this.rings.count = nr; this.stones.count = ns; this.streaks.count = ns; this.posts.count = np; this.beacons.count = nb;
    for (const mesh of [this.rings, this.stones, this.posts, this.streaks, this.beacons]) mesh.instanceMatrix.needsUpdate = true;
    if (this.beacons.instanceColor) this.beacons.instanceColor.needsUpdate = true;
    for (let i = 0; i < ns; i++) this.stones.setColorAt(i, C_WHITE);
    for (let i = 0; i < np; i++) this.posts.setColorAt(i, C_WHITE);
    if (this.stones.instanceColor) this.stones.instanceColor.needsUpdate = true;
    if (this.posts.instanceColor) this.posts.instanceColor.needsUpdate = true;
    // guide path
    const pts = orderedPath(objs, 2);
    const arr = this.pathGeo.attributes.position.array;
    pts.slice(0, MAX_OBJS + 2).forEach((pt, i) => arr.set(pt, i * 3));
    this.pathGeo.setDrawRange(0, Math.min(pts.length, MAX_OBJS + 2));
    this.pathGeo.attributes.position.needsUpdate = true;
    this.pathGeo.computeBoundingSphere();
    this.path.computeLineDistances();
    this.path.visible = showPath && pts.length > 1;
    this.colors({});
  }

  /** passed:Set<objIdx>, next:objIdx, hover:objIdx */
  colors({ passed = null, next = -1, hover = -1, pulse = 0 } = {}) {
    this.objs.forEach((o, idx) => {
      const e = this.map[idx];
      if (!e) return;
      if (o[0] === OBJ.RING) {
        let c = C_RING;
        if (passed && passed.has(idx)) c = C_PASSED;
        else if (idx === next) c = this._c.copy(C_NEXT).lerp(C_WHITE, 0.25 + 0.25 * Math.sin(pulse * 5));
        if (idx === hover) c = C_HOVER;
        this.rings.setColorAt(e.i, c);
      } else if (e.i >= 0) e.mesh.setColorAt(e.i, idx === hover ? C_HOVER : C_WHITE);
      else e.mesh.material.emissive.set(idx === hover ? '#7a3a20' : '#000000');
    });
    for (const mesh of [this.rings, this.stones, this.posts]) if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  update(dt) {
    if (!this.group.visible) return;
    this.t += dt;
    this.streakTex.offset.y = (this.streakTex.offset.y - dt * 0.55) % 1;
  }
}

class GhostRider {
  constructor(scene) {
    this.mat = new THREE.MeshBasicMaterial({ color: '#8fe3ff', transparent: true, opacity: 0.45, depthWrite: false, vertexColors: true });
    this.wingMat = new THREE.MeshBasicMaterial({ color: '#8fe3ff', transparent: true, opacity: 0.32, depthWrite: false, side: THREE.DoubleSide });
    this.root = new THREE.Group();
    this.body = new THREE.Mesh(ghostBodyGeometry(), this.mat);
    this.wing = new THREE.Mesh(ghostWingGeometry(), this.wingMat);
    this.root.add(this.body, this.wing);
    this.root.visible = false;
    this.root.renderOrder = 5;
    scene.add(this.root);
    this.tag = null;
    this.tagKey = '';
    this.wingOpen = 0;
  }
  setLook(name, color) {
    this.mat.color.set(color); this.wingMat.color.set(color);
    const key = name + color;
    if (this.tagKey === key) return;
    if (this.tag) { this.root.remove(this.tag); this.tag.material.map.dispose(); this.tag.material.dispose(); }
    this.tag = nameTag(name, color === '#8fe3ff' ? '#3a7d9c' : '#b0563a');
    this.tag.position.set(0, 3.1, 0);
    this.root.add(this.tag);
    this.tagKey = key;
  }
  /** dec: Float32Array samples, t: seconds */
  pose(dec, t, dt) {
    const n = dec.length / 5;
    if (!n) { this.root.visible = false; return; }
    const f = Math.max(0, t * GHOST_HZ);
    let i0 = Math.floor(f);
    let k = f - i0;
    const ended = i0 >= n - 1;
    if (ended) { i0 = n - 1; k = 0; }
    const i1 = Math.min(n - 1, i0 + 1);
    const a = i0 * 5, b = i1 * 5;
    this.root.position.set(dec[a] + (dec[b] - dec[a]) * k, dec[a + 1] + (dec[b + 1] - dec[a + 1]) * k, dec[a + 2] + (dec[b + 2] - dec[a + 2]) * k);
    let dy = dec[b + 3] - dec[a + 3];
    if (dy > Math.PI) dy -= 2 * Math.PI;
    if (dy < -Math.PI) dy += 2 * Math.PI;
    this.root.rotation.set(0, dec[a + 3] + dy * k, 0);
    const st = STATE_CODES[dec[a + 4]] || 'ground';
    const open = st === 'glide' || st === 'grapple' ? 1 : 0;
    this.wingOpen += (open - this.wingOpen) * Math.min(1, dt * 6);
    this.wing.scale.set(0.12 + 0.88 * this.wingOpen, 1, 0.5 + 0.5 * this.wingOpen);
    this.wing.position.y = -0.6 * (1 - this.wingOpen);
    const op = ended ? 0.18 : 0.45;
    this.mat.opacity += (op - this.mat.opacity) * Math.min(1, dt * 3);
    this.wingMat.opacity = this.mat.opacity * 0.72;
    this.root.visible = true;
  }
  hide() { this.root.visible = false; }
}

// ------------------------------------------------------------------ system
export const coursesSystem = {
  name: 'courses',
  run: null,
  ed: null,
  loaded: null,

  init(game) {
    this.game = game;
    injectCss();
    this.view = new CourseView(game.scene);
    this.ghost = new GhostRider(game.scene);
    this._phys = [];
    this._v = new THREE.Vector3();
    this._v2 = new THREE.Vector3();
    this._ray = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._deskV = new THREE.Vector3(-536, 0, 576);
    // HUD bits (inside hudLayer so they hide with the HUD)
    this.hudEl = h('div.twc-run', {},
      h('span.tm', {}, '0:00.00'), h('span.rg', {}, ''), h('span.gh', {}, ''), h('span.hint', {}, 'X 그만두기 · R 제자리'));
    this.countEl = h('div.twc-count', {}, '3');
    game.ui.hudLayer.append(this.hudEl, this.countEl);
    this._hudCache = {};
    // 하늬 challenge courses laid on the baked terrain, kept off houses/trees/rocks (villages + nature
    // registered their colliders in earlier inits); daily.js's layoutCourse calls pick this up as the default.
    try { defaultBlockedFn = makeColliderProbe(physics); } catch (_) { defaultBlockedFn = null; }
    this.hanui = HANUI_COURSES.map((c) => {
      const wps = c.wps.map((w) => w.slice());
      if (c.searchStart) wps[0] = bestStartNear(wps[0][0], wps[0][1], c.searchStart);
      const objs = layoutCourse(wps, { ringAgl: c.agl, blockedFn: defaultBlockedFn });
      return { id: c.id, name: c.name, region: c.region, objs, line: c.line, author: '하늬', ghost: syntheticGhost(objs, { speed: 19 }) };
    });
    // post office desk
    game.addInteractable({
      pos: () => this._deskPos(),
      radius: 3.2,
      label: '우체국 책상 · 코스와 급송',
      enabled: () => this.unlocked() && !this.run && !this.ed,
      onInteract: () => this.open(),
    });
    game.events.on('game:new', () => this._reset());
    game.events.on('game:loaded', () => this._reset());
  },

  unlocked() { const g = this.game; return !!(g.flag('ending.done') || g.dev); },
  isRunning() { return !!this.run && this.run.state !== 'done'; },
  isEditing() { return !!this.ed; },

  _deskPos() {
    const g = this.game;
    const po = g.sys.villages?.postOffice;
    const p = po?.desk || po?.workshop;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.z)) {
      this._deskV.set(p.x, Number.isFinite(p.y) ? p.y : physics.groundAt(p.x, p.z, g.player.pos.y + 1.5).y, p.z);
    } else {
      this._deskV.set(-536, physics.groundAt(-536, 576, g.player.pos.y + 1.5).y, 576);
    }
    return this._deskV;
  },

  _reset() {
    if (this.run) this._endRun(false, true);
    if (this.ed) this._closeEditor('reset');
    this.unloadCourse();
  },

  onNewGame(state) { this._ensureState(state); },
  onLoad(state) { this._ensureState(state); },
  onSave(state) { this._ensureState(state); },
  _ensureState(st) {
    if (!Array.isArray(st.courses)) st.courses = [];
    if (!st.ghosts || typeof st.ghosts !== 'object') st.ghosts = {};
    if (!Array.isArray(st.mailbox)) st.mailbox = [];
    // sanitise in place: the editor keeps a live reference to its course object
    if (st.courses.some((c) => !c || !Array.isArray(c.objs))) st.courses = st.courses.filter((c) => c && Array.isArray(c.objs));
    for (const c of st.courses) if (!this.ed || this.ed.course !== c) c.objs = sanitizeObjs(c.objs);
  },

  // ------------------------------------------------------------ course loading (meshes + physics)
  loadCourse(objs, { physics: withPhysics = false, showPath = false } = {}) {
    this.unloadCourse();
    this.loaded = objs;
    this.view.set(objs, { showPath });
    this.view.group.visible = true;
    if (withPhysics) this._addPhysics(objs);
  },
  unloadCourse() {
    this._removePhysics();
    this.loaded = null;
    this.view.group.visible = false;
    this.view.path.visible = false;
    this.ghost.hide();
    this.game?.sys.hud?.setMarker?.('course-next', null);
  },
  _addPhysics(objs) {
    for (const [t, x, y, z] of objs) {
      if (t === OBJ.STONE) {
        this._phys.push({ kind: 'u', ref: physics.addUpdraft({ x, z, y0: y + 1.2, height: STONE_LIFT.height, radius: STONE_LIFT.radius, strength: STONE_LIFT.strength, tag: 'course-stone' }) });
        this._phys.push({ kind: 'c', ref: physics.addCollider({ type: 'cyl', x, z, r: 1.6, y0: y - 0.5, y1: y + 1.7, surface: 'rock', tag: 'course' }) });
      } else if (t === OBJ.ANCHOR) {
        this._phys.push({ kind: 'a', ref: physics.addAnchor({ pos: new THREE.Vector3(x, y + POST_H + 0.35, z), tag: 'course-anchor' }) });
        this._phys.push({ kind: 'c', ref: physics.addCollider({ type: 'cyl', x, z, r: 0.35, y0: y, y1: y + POST_H, surface: 'wood', walkable: false, tag: 'course' }) });
      } else if (t === OBJ.START || t === OBJ.FINISH) {
        this._phys.push({ kind: 'c', ref: physics.addCollider({ type: 'cyl', x, z, r: 0.5, y0: y, y1: y + 1.85, surface: 'wood', walkable: false, tag: 'course' }) });
      }
    }
  },
  _removePhysics() {
    for (const e of this._phys) {
      try {
        if (e.kind === 'u') physics.removeUpdraft(e.ref);
        else if (e.kind === 'a') physics.removeAnchor(e.ref);
        else physics.removeCollider(e.ref);
      } catch (_) { /* ignore */ }
    }
    this._phys = [];
  },

  // ------------------------------------------------------------ runs
  /**
   * Start a timed run. course: {id?, name, objs}. opts: {mode:'free'|'test'|'hanui'|'daily'|'mail', key, ghost:{t,s,who}|null,
   * ghostColor, rate(time)->{stars,text}, result:false to skip the result card, onDone(result)}. Resolves with
   * {finished, time, newBest, prevBest, ghostTime}.
   */
  startRun(course, opts = {}) {
    const game = this.game;
    if (!course || !Array.isArray(course.objs) || !hasStartFinish(course.objs)) {
      game.ui.toast('출발 우체통과 도착 우체통이 모두 있어야 달릴 수 있어요');
      game.audio.sfx('error');
      return Promise.resolve({ finished: false });
    }
    if (this.run) this._endRun(false, true);
    if (this.ed) this._closeEditor('run');
    if (game.ui.modalOpen) game.ui.modals.slice().reverse().forEach((m) => m.close && m.close());
    const objs = course.objs;
    const key = opts.key || course.id || ('mail-' + courseSig(objs));
    let resolve;
    const promise = new Promise((r) => { resolve = r; });
    const ghostData = opts.ghost === undefined ? (game.state.ghosts?.[key] || null) : opts.ghost;
    const dec = ghostData ? ghostDecode(ghostData.s) : null;
    const rings = [];
    objs.forEach((o, i) => { if (o[0] === OBJ.RING) rings.push(i); });
    this.run = {
      course, objs, opts, key, mode: opts.mode || 'free', resolve, state: 'prep',
      t: 0, countT: 3, lastCount: 0, passed: new Set(), rings,
      finish: objs.find((o) => o[0] === OBJ.FINISH), start: objs.find((o) => o[0] === OBJ.START),
      rec: [], nextSample: 0, overflow: false, prev: new THREE.Vector3(), lastWarn: -9, farT: 0,
      ghostData, ghostDec: dec && dec.length >= 10 ? dec : null, splits: null, splitMsgT: 0,
    };
    if (this.run.ghostDec) {
      this.run.splits = ghostSplits(this.run.ghostDec, objs);
      const who = ghostData.who || '고스트';
      const color = opts.ghostColor || (who === '하늬' ? '#ffb38a' : '#8fe3ff');
      this.ghost.setLook(who === (game.state.name || '') ? '내 기록' : who, color);
    }
    this.loadCourse(objs, { physics: true });
    this._prepRun(this.run);
    return promise;
  },

  async _prepRun(run) {
    const game = this.game;
    await game.ui.fade(true);
    if (this.run !== run) { game.ui.fade(false); return; }
    const s = run.start;
    const firstRing = run.rings.length ? run.objs[run.rings[0]] : run.finish;
    const yaw = Math.atan2(firstRing[1] - s[1], firstRing[3] - s[3]);
    const px = s[1] + Math.sin(yaw) * 2.2, pz = s[3] + Math.cos(yaw) * 2.2;
    const gy = physics.groundAt(px, pz, s[2] + 0.5).y; // low yFeet: never snap onto a roof/platform overhead
    game.player.teleport(px, Math.max(gy, s[2]) + 0.05, pz, yaw);
    game.rig?.snap?.(game.player);
    game.player.lock('course');
    run.state = 'count';
    run.countT = 3;
    run.lastCount = 0;
    run.prev.set(px, Math.max(gy, s[2]) + 0.95, pz);
    this.hudEl.classList.add('show');
    this._updateHud(true);
    await game.ui.fade(false);
  },

  abortRun(silent = false) { if (this.run) this._endRun(false, silent); },

  _go(run) {
    const game = this.game;
    run.state = 'go';
    run.t = 0;
    run.nextSample = 0;
    if (game.player.state === 'locked' && game.player.lockReason === 'course') game.player.unlock();
    this._count('출발!', true);
    game.audio.sfx('pickup', { pitch: 1.5 });
    setTimeout(() => this.countEl.classList.remove('show'), 700);
  },

  _count(text, pop) {
    this.countEl.textContent = text;
    this.countEl.classList.add('show');
    if (pop) { this.countEl.classList.remove('pop'); void this.countEl.offsetWidth; this.countEl.classList.add('pop'); }
  },

  fixed(dt, game) {
    const run = this.run;
    if (!run || run.state !== 'go') return;
    run.t += dt;
    const p = game.player.pos;
    const cx = p.x, cy = p.y + 0.9, cz = p.z;
    const seg = Math.hypot(cx - run.prev.x, cy - run.prev.y, cz - run.prev.z);
    if (seg < 25) {
      const cur = this._v2.set(cx, cy, cz);
      for (const idx of run.rings) {
        if (run.passed.has(idx)) continue;
        if (ringPass(run.objs[idx], run.prev, cur)) this._passRing(run, idx);
      }
    }
    run.prev.set(cx, cy, cz);
    // ghost recording (10 Hz)
    while (run.t >= run.nextSample) {
      if (run.rec.length / 5 > GHOST_MAX) { run.overflow = true; break; }
      run.rec.push(p.x, p.y, p.z, game.player.yaw, Math.max(0, STATE_CODES.indexOf(game.player.state)));
      run.nextSample += 1 / GHOST_HZ;
    }
    // finish
    const f = run.finish;
    const dx = p.x - f[1], dz = p.z - f[3], dy = p.y - f[2];
    if (dx * dx + dz * dz < 5 * 5 && dy > -2 && dy < 7) {
      if (run.passed.size >= run.rings.length) this._finishRun(run);
      else if (run.t - run.lastWarn > 3) {
        run.lastWarn = run.t;
        game.ui.toast(`아직 지나지 않은 바람고리가 ${run.rings.length - run.passed.size}개 있어요`);
        game.audio.sfx('error');
      }
    }
  },

  _passRing(run, idx) {
    const game = this.game;
    run.passed.add(idx);
    const o = run.objs[idx];
    game.audio.sfx('pickup', { pitch: 1.1 + 0.05 * run.passed.size });
    game.fx?.emit?.(this._v.set(o[1], o[2] - 0.5, o[3]), 22, '#ffd36b', 7, 5, 1.1);
    game.events.emit('style:trick', { name: '바람고리 통과', pts: 50, source: 'course' });
    game.events.emit('course:ring', { index: idx, passed: run.passed.size, total: run.rings.length, t: run.t });
    if (run.splits && run.splits.has(idx)) {
      run.splitDiff = run.t - run.splits.get(idx);
      run.splitMsgT = 2.5;
    }
  },

  _finishRun(run) {
    const game = this.game;
    run.state = 'done';
    const time = Math.round(run.t * 100) / 100;
    const st = game.state;
    const prev = st.ghosts[run.key] || null;
    const prevBest = prev ? prev.t : null;
    const newBest = prevBest == null || time < prevBest;
    if (newBest && !run.overflow && run.rec.length >= 10) {
      st.ghosts[run.key] = { t: time, s: ghostEncode(run.rec), who: st.name || '나', at: Date.now() };
    }
    const mine = st.courses.find((c) => c.id === run.course.id);
    if (mine) {
      if (mine.best == null || time < mine.best) mine.best = time;
      if (run.mode === 'test') mine.verified = courseSig(mine.objs);
    }
    const ghostTime = run.ghostData ? run.ghostData.t : null;
    let reward = null;
    if (run.mode === 'hanui') reward = this._hanuiReward(run, time);
    const rating = run.opts.rate ? run.opts.rate(time) : null;
    game.audio.sfx('quest');
    game.fx?.emit?.(game.player.pos, 40, '#ffd36b', 8, 7, 1.4);
    game.ui.showBanner('완주!', `${formatTime(time)}${newBest ? ' · 새 기록이에요!' : ''}`, 2.6);
    game.events.emit('course:finish', { id: run.course.id, key: run.key, mode: run.mode, time, newBest });
    this.hudEl.classList.remove('show');
    this.countEl.classList.remove('show');
    game.sys.hud?.setMarker?.('course-next', null);
    const result = { finished: true, time, newBest, prevBest, ghostTime, rating, reward };
    this.run = null;
    this._lastRun = run;
    try { run.opts.onDone?.(result); } catch (e) { console.error('[courses onDone]', e); }
    run.resolve(result);
    game.save?.();
    if (run.opts.result !== false) this._showResult(run, result);
    else this._afterRun(run);
  },

  _endRun(finished, silent) {
    const run = this.run;
    if (!run) return;
    const game = this.game;
    run.state = 'done';
    this.run = null;
    if (game.player.state === 'locked' && game.player.lockReason === 'course') game.player.unlock();
    this.hudEl.classList.remove('show');
    this.countEl.classList.remove('show');
    game.sys.hud?.setMarker?.('course-next', null);
    const result = { finished: false, time: run.t };
    try { run.opts.onDone?.(result); } catch (e) { console.error('[courses onDone]', e); }
    run.resolve(result);
    if (!silent) {
      game.ui.toast('코스 달리기를 그만뒀어요');
      game.audio.sfx('uiClose');
    }
    if (!silent && run.mode === 'test' && run.course.id) { this.unloadCourse(); this.openEditor(run.course.id, { resume: true }); return; }
    this.unloadCourse();
  },

  _afterRun(run) {
    if (run.skipAfter) return;
    if (run.mode === 'test' && run.course.id && !this.ed) { this.openEditor(run.course.id, { resume: true }); return; }
    this.unloadCourse();
  },

  _hanuiReward(run, time) {
    const game = this.game;
    const idx = this.hanui.findIndex((c) => c.id === run.course.id);
    if (idx < 0) return null;
    const c = this.hanui[idx];
    const flagK = 'hanui.challenge.' + (idx + 1);
    if (time >= c.ghost.t || game.flag(flagK)) return null;
    game.setFlag(flagK, true);
    const n = HANUI_REWARD[idx];
    game.invAdd('stamps', n);
    let text = `하늬의 기록을 깼어요! 우표 ${n}장`;
    const all = this.hanui.every((_, i) => game.flag('hanui.challenge.' + (i + 1)));
    if (all && !game.flag('hanui.challenge.all')) {
      game.setFlag('hanui.challenge.all', true);
      game.invAdd('feathers', 1);
      text += ' · 황금깃털 1개';
      game.ui.toast('하늬의 도전 코스를 모두 깼어요! 황금깃털을 받았어요', 'gold', 4200);
    }
    return { text };
  },

  _showResult(run, res) {
    const game = this.game;
    const lines = [];
    if (res.prevBest != null) lines.push(res.newBest ? `이전 기록 ${formatTime(res.prevBest)}보다 ${(res.prevBest - res.time).toFixed(2)}초 빨라요` : `최고 기록 ${formatTime(res.prevBest)}`);
    if (res.ghostTime != null) {
      const who = run.ghostData?.who || '고스트';
      const d = res.time - res.ghostTime;
      lines.push(d < 0 ? `${who}보다 ${(-d).toFixed(2)}초 먼저 도착했어요!` : d === 0 ? `${who}와 똑같이 들어왔어요!` : `${who}보다 ${d.toFixed(2)}초 늦었어요. 한 번 더?`);
    }
    if (run.overflow) lines.push('3분이 넘어서 고스트는 저장하지 않았어요');
    if (res.reward) lines.push(res.reward.text);
    if (res.rating?.text) lines.push(res.rating.text);
    let close;
    const again = () => { run.skipAfter = true; close(); this.startRun(run.course, run.opts); };
    const acts = [];
    if (run.mode === 'test') acts.push(h('button.btn.accent', { onclick: () => { close(); } }, '편집으로 돌아가기'));
    acts.push(h('button.btn', { onclick: again }, '다시 달리기'));
    if (game.state.ghosts[run.key]) acts.push(h('button.btn.ghost', { onclick: () => this.shareGhost(run.key, run.course) }, '고스트 코드'));
    if (run.mode !== 'test') {
      acts.push(h('button.btn.ghost', { onclick: () => { close(); this.returnToDesk(); } }, '우체국으로'));
      acts.push(h('button.btn.ghost', { onclick: () => close() }, '계속 날기'));
    }
    const panel = h('div.panel.twc-result', {},
      res.newBest ? h('div.tag', {}, '새 기록!') : null,
      h('div', { style: { fontWeight: 800, fontSize: '19px' } }, run.course.name || '코스'),
      h('div.big', {}, formatTime(res.time)),
      res.rating ? h('div.stars', {}, '★'.repeat(res.rating.stars) + '☆'.repeat(Math.max(0, 3 - res.rating.stars))) : null,
      ...lines.map((l) => h('div.ln', {}, l)),
      h('div.acts', {}, ...acts));
    close = game.ui.openModal(panel, { onClose: () => this._afterRun(run) });
    if (run.mode === 'hanui') {
      const c = this.hanui.find((x) => x.id === run.course.id);
      if (c && res.reward) setTimeout(() => game.ui.subtitle('하늬: "와… 진짜 빠르다. 나 이제 은퇴해야 하나?"', 4), 400);
    }
  },

  async returnToDesk() {
    const game = this.game;
    await game.ui.fade(true);
    const d = this._deskPos();
    game.player.teleport(d.x + 2, undefined, d.z + 2, game.player.yaw);
    game.rig?.snap?.(game.player);
    await game.ui.fade(false);
  },

  _updateHud(force) {
    const run = this.run;
    if (!run) return;
    const c = this._hudCache;
    const tm = formatTime(run.state === 'go' ? run.t : 0);
    if (force || c.tm !== tm) { c.tm = tm; this.hudEl.children[0].textContent = tm; }
    const rg = run.rings.length ? `고리 ${run.passed.size}/${run.rings.length}` : '도착 우체통으로!';
    if (force || c.rg !== rg) { c.rg = rg; this.hudEl.children[1].textContent = rg; }
    let gh = '', cls = '';
    if (run.splitMsgT > 0) {
      const d = run.splitDiff;
      gh = d <= 0 ? `−${(-d).toFixed(2)}초` : `+${d.toFixed(2)}초`;
      cls = d <= 0 ? 'fast' : 'slow';
    } else if (run.ghostData) gh = `${run.ghostData.who || '고스트'} ${formatTime(run.ghostData.t)}`;
    if (force || c.gh !== gh || c.cls !== cls) {
      c.gh = gh; c.cls = cls;
      const el = this.hudEl.children[2];
      el.textContent = gh;
      el.className = 'gh' + (cls ? ' ' + cls : '');
    }
  },

  update(dt, game) {
    this.view.update(dt);
    const run = this.run;
    if (run) {
      if (run.state === 'count' && game.mode === 'play') {
        run.countT -= dt;
        const n = Math.ceil(run.countT);
        if (n !== run.lastCount && n > 0) { run.lastCount = n; this._count(String(n), true); game.audio.sfx('ui', { pitch: 0.8 }); }
        if (run.countT <= 0) this._go(run);
      }
      if (run.state === 'go' || run.state === 'count') {
        if (run.splitMsgT > 0) run.splitMsgT -= dt;
        this._updateHud(false);
        // next ring highlight + compass marker
        let next = -1;
        for (const idx of run.rings) if (!run.passed.has(idx)) { next = idx; break; }
        this.view.colors({ passed: run.passed, next, pulse: this.view.t });
        const tgt = next >= 0 ? run.objs[next] : run.finish;
        game.sys.hud?.setMarker?.('course-next', { x: tgt[1], z: tgt[3], icon: next >= 0 ? '◎' : '⚑', color: '#ffd36b' });
        if (run.ghostDec) this.ghost.pose(run.ghostDec, run.state === 'go' ? run.t : 0, dt); else this.ghost.hide();
        if (run.state === 'go' && game.mode === 'play' && !game.ui.modalOpen && game.input.pressedThisFrame.has('KeyX') && !isTyping()) {
          this._endRun(false, false);
          return;
        }
        if (run.state === 'go' && dt > 0) {
          run.farT += dt;
          if (run.farT > 1) {
            run.farT = 0;
            const p = game.player.pos;
            let near = Infinity;
            for (const o of run.objs) near = Math.min(near, Math.hypot(p.x - o[1], p.z - o[3]));
            if (near > 900 || run.t > 900) { game.ui.toast('코스에서 너무 멀어져서 달리기를 마쳤어요'); this._endRun(false, true); return; }
          }
        }
      }
    }
    if (this.ed) this._edUpdate(game);
  },

  // ------------------------------------------------------------ share codes
  async encodeCourse(course) { return encodeCode('C', coursePayload(course)); },
  async encodeGhost(key, course) {
    const g = this.game.state.ghosts[key];
    if (!g || !course) return null;
    return encodeCode('G', { v: 1, c: coursePayload(course), g: { t: g.t, s: g.s, who: g.who || '' } });
  },
  describeCode(kind, data) {
    try {
      if (kind === 'C') { const c = courseFromPayload(data); return `코스 「${c.name}」 · 물체 ${c.objs.length}개${c.author ? ' · ' + c.author : ''}`; }
      if (kind === 'G') { const c = courseFromPayload(data.c); return `고스트 「${c.name}」 · ${data.g?.who || '누군가'} ${formatTime(data.g?.t)}`; }
      if (kind === 'P') return `엽서${data.m ? ` · “${String(data.m).slice(0, 40)}”` : ''}`;
      if (kind === 'S') return '세이브 코드';
    } catch (e) { return e.message; }
    return '알 수 없는 코드';
  },
  /** Put a C/G/P code into the post office mailbox (GDD 11.2). Resolves {ok, kind?, entry?, error?}. */
  async receive(code, from = '') {
    const game = this.game;
    try {
      const { kind, data } = await decodeCode(code);
      if (!'CGP'.includes(kind)) return { ok: false, error: '우편함에는 코스·고스트·엽서 코드만 들어가요.' };
      if (kind === 'C') courseFromPayload(data);
      if (kind === 'G') courseFromPayload(data.c);
      const st = game.state;
      if (!Array.isArray(st.mailbox)) st.mailbox = [];
      const clean = String(code).trim().replace(/\s+/g, '');
      const dup = st.mailbox.find((m) => m.code === clean);
      if (dup) return { ok: true, kind, entry: dup, duplicate: true };
      const entry = { id: 'm' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), kind, code: clean, name: this.describeCode(kind, data), from, at: Date.now(), opened: false };
      st.mailbox.unshift(entry);
      if (st.mailbox.length > 40) st.mailbox.length = 40;
      game.ui.toast('우체국 우편함에 소포가 도착했어요!', 'gold');
      game.audio.sfx('pickup');
      return { ok: true, kind, entry };
    } catch (e) {
      return { ok: false, error: e.message || '코드를 읽지 못했어요.' };
    }
  },
  /** Open decoded share data directly (codes screen preview "열기"). */
  async openCode(kind, data) {
    const game = this.game;
    try {
      if (kind === 'P') return !!(await game.sys.photo?.viewPostcard?.(data));
      if (kind === 'C') { const c = courseFromPayload(data); this.startRun({ ...c, id: null }, { mode: 'mail', key: 'mail-' + courseSig(c.objs) }); return true; }
      if (kind === 'G') {
        const c = courseFromPayload(data.c);
        const g = data.g || {};
        this.startRun({ ...c, id: null }, { mode: 'mail', key: 'mail-' + courseSig(c.objs), ghost: { t: +g.t || 0, s: Array.isArray(g.s) ? g.s : [], who: String(g.who || '친구').slice(0, 12) }, ghostColor: '#c9b8ff' });
        return true;
      }
    } catch (e) { game.ui.toast(e.message || '코드를 열지 못했어요'); }
    return false;
  },

  showCode(title, code, note = '') {
    const game = this.game;
    const ta = h('textarea', { readonly: true }, code);
    let close;
    const copy = async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(code); ok = true; } catch (_) {
        try { ta.select(); ok = document.execCommand('copy'); } catch (__) { ok = false; }
      }
      game.ui.toast(ok ? '코드를 복사했어요. 친구에게 보내 보세요!' : '복사가 막혀 있어요. 칸을 눌러 직접 복사해 주세요');
    };
    const panel = h('div.panel.twc-code', {},
      h('div', { style: { fontWeight: 800, fontSize: '20px', marginBottom: '4px' } }, title),
      h('div', { style: { color: 'var(--ink-soft)', fontSize: '14px', marginBottom: '10px' } }, note || '받는 사람은 "코드 열기"에 붙여 넣으면 우편함으로 받아요.'),
      ta,
      h('div.acts', {}, h('button.btn.accent', { onclick: copy }, '복사하기'), h('button.btn.ghost', { onclick: () => close() }, '닫기')));
    close = game.ui.openModal(panel);
    setTimeout(() => { try { ta.focus(); ta.select(); } catch (_) { /* ignore */ } }, 50);
  },
  async shareCourse(course) {
    if (!course) return;
    if (course.verified !== courseSig(course.objs)) {
      this.game.ui.toast('코드를 만들려면 먼저 시험 주행으로 완주해 주세요');
      this.game.audio.sfx('error');
      return;
    }
    const code = await this.encodeCourse({ ...course, author: course.author || this.game.state.name || '' });
    this.showCode(`코스 코드 · ${course.name}`, code);
  },
  async shareGhost(key, course) {
    const code = await this.encodeGhost(key, course);
    if (!code) { this.game.ui.toast('아직 고스트 기록이 없어요'); return; }
    this.showCode(`고스트 코드 · ${course.name}`, code, '받는 사람은 이 고스트와 같은 코스에서 경주할 수 있어요.');
  },

  // ------------------------------------------------------------ desk book
  open(tab = 'mine') {
    const game = this.game;
    if (!this.unlocked()) { game.ui.toast('엔딩 뒤에 열리는 책상이에요'); return; }
    if (this._bookClose) this._bookClose();
    const body = h('div');
    const tabs = h('div.twc-tabs');
    const daily = game.sys.daily;
    const dailyRow = daily?.summary ? (() => {
      const s = daily.summary();
      return h('div.twc-daily', {},
        h('div', { style: { fontSize: '30px' } }, '✉'),
        h('div.nm', {}, `오늘의 급송 · ${s.label}`, h('span.sub', {}, s.text)),
        h('button.btn.accent', { onclick: () => { this._bookClose?.(); daily.open?.(); } }, '열어 보기'));
    })() : null;
    const panel = h('div.panel.twc-book', {},
      h('h2', {}, '우체국 책상'),
      h('div.lead', {}, '하늘에 나만의 길을 그리고, 친구의 바람과 겨뤄 보세요.'),
      dailyRow, tabs, body,
      h('div.acts', { style: { marginTop: '14px' } },
        h('button.btn.ghost', { onclick: () => this._bookClose?.() }, '닫기 (Esc)')));
    const TABS = [['mine', '내 코스'], ['hanui', '하늬의 도전'], ['mail', `우편함${this._unread() ? ` (${this._unread()})` : ''}`]];
    const show = (k) => {
      tab = k;
      tabs.innerHTML = '';
      for (const [key, label] of TABS) tabs.appendChild(h('button.btn' + (key === k ? '.accent' : '.ghost'), { onclick: () => show(key) }, label));
      body.innerHTML = '';
      if (k === 'mine') this._tabMine(body, show);
      else if (k === 'hanui') this._tabHanui(body);
      else this._tabMail(body, show);
    };
    show(tab);
    this._bookClose = game.ui.openModal(panel, { onClose: () => { this._bookClose = null; } });
  },
  _unread() { return (this.game.state.mailbox || []).filter((m) => !m.opened && 'CGP'.includes(m.kind)).length; },

  _tabMine(body, rerender) {
    const game = this.game;
    const list = game.state.courses;
    body.appendChild(h('div.twc-line', { style: { marginBottom: '10px' } },
      h('span.grow.twc-stat', {}, `코스 ${list.length}/${MAX_COURSES} · 코스마다 물체 ${MAX_OBJS}개까지`),
      h('button.btn.accent', { onclick: () => this._newCourse() }, '+ 새 코스 만들기')));
    if (!list.length) { body.appendChild(h('div.twc-empty', {}, '아직 만든 코스가 없어요. 바람고리 몇 개로 시작해 볼까요?')); return; }
    for (const c of list) {
      const ok = c.verified && c.verified === courseSig(c.objs);
      const gh = game.state.ghosts[c.id];
      body.appendChild(h('div.twc-row', {},
        h('div.nm', {}, c.name, ok ? h('span.badge', {}, '완주 확인') : null,
          h('span.sub', {}, `물체 ${c.objs.length}개 · 최고 ${formatTime(c.best)}${gh ? ' · 고스트 있음' : ''}`)),
        h('button.btn', { onclick: () => { this._bookClose?.(); this.startRun(c, { mode: 'free', key: c.id }); } }, '달리기'),
        h('button.btn.ghost', { onclick: () => { this._bookClose?.(); this.openEditor(c.id); } }, '편집'),
        h('button.btn.ghost', { onclick: () => this.shareCourse(c) }, '코드'),
        gh ? h('button.btn.ghost', { onclick: () => this.shareGhost(c.id, c) }, '고스트') : null,
        h('button.btn.ghost', { onclick: () => this._confirm(`「${c.name}」 코스를 지울까요? 되돌릴 수 없어요.`, () => {
          game.state.courses = game.state.courses.filter((x) => x !== c);
          delete game.state.ghosts[c.id];
          game.save?.();
          rerender('mine');
        }) }, '지우기')));
    }
  },

  _tabHanui(body) {
    const game = this.game;
    body.appendChild(h('div.lead', {}, '하늬가 남겨 둔 도전 코스예요. 하늬의 고스트보다 먼저 도착하면 우표를 받아요.'));
    this.hanui.forEach((c, i) => {
      const beaten = game.flag('hanui.challenge.' + (i + 1));
      const my = game.state.ghosts[c.id];
      body.appendChild(h('div.twc-row', {},
        h('div.nm', {}, `${i + 1}. ${c.name}`, beaten ? h('span.badge.gold', {}, '하늬를 이겼어요') : null,
          h('span.sub', {}, `하늬 ${formatTime(c.ghost?.t)} · 내 최고 ${formatTime(my?.t)} · 보상 우표 ${HANUI_REWARD[i]}장`)),
        h('button.btn.accent', { onclick: () => { this._bookClose?.(); this.startRun(c, { mode: 'hanui', key: c.id, ghost: c.ghost, ghostColor: '#ffb38a' }); setTimeout(() => game.ui.subtitle(`하늬: "${c.line}"`, 4.5), 900); } }, '하늬와 경주'),
        my ? h('button.btn.ghost', { onclick: () => { this._bookClose?.(); this.startRun(c, { mode: 'hanui', key: c.id }); } }, '내 기록과') : null));
    });
  },

  _tabMail(body, rerender) {
    const game = this.game;
    const list = (game.state.mailbox || []).filter((m) => m && 'CGP'.includes(m.kind));
    body.appendChild(h('div.lead', {}, '"코드 열기"로 받은 코스·고스트·엽서가 소포로 도착해요.'));
    if (!list.length) { body.appendChild(h('div.twc-empty', {}, '우편함이 비어 있어요. 친구에게 코드를 받아 보세요!')); return; }
    for (const m of list) {
      const icon = m.kind === 'C' ? '◎' : m.kind === 'G' ? '👻' : '✉';
      const nm = h('div.nm', {}, `${icon} ${m.name || '소포'}`, !m.opened ? h('span.badge', {}, '새 소포') : null,
        h('span.sub', {}, `${m.from ? m.from + ' · ' : ''}${new Date(m.at || Date.now()).toLocaleDateString('ko-KR')}`));
      const row = h('div.twc-row', {}, nm);
      const act = async (fn) => {
        try {
          const dec = m.data ? { kind: m.kind, data: m.data } : await decodeCode(m.code);
          m.opened = true;
          await fn(dec.data);
        } catch (e) { game.ui.toast(e.message || '소포를 열지 못했어요'); }
      };
      if (m.kind === 'C') {
        row.appendChild(h('button.btn', { onclick: () => act((d) => { this._bookClose?.(); return this.openCode('C', d); }) }, '달리기'));
        row.appendChild(h('button.btn.ghost', { onclick: () => act((d) => { this._importCourse(courseFromPayload(d)); rerender('mine'); }) }, '내 코스로'));
      } else if (m.kind === 'G') {
        row.appendChild(h('button.btn', { onclick: () => act((d) => { this._bookClose?.(); return this.openCode('G', d); }) }, '고스트와 경주'));
        row.appendChild(h('button.btn.ghost', { onclick: () => act((d) => { this._importCourse(courseFromPayload(d.c)); rerender('mine'); }) }, '코스 담기'));
      } else {
        row.appendChild(h('button.btn', { onclick: () => act((d) => { this._bookClose?.(); return game.sys.photo?.viewPostcard?.(d); }) }, '엽서 보기'));
      }
      row.appendChild(h('button.btn.ghost', { onclick: () => this._confirm('이 소포를 우편함에서 버릴까요?', () => {
        game.state.mailbox = game.state.mailbox.filter((x) => x !== m);
        rerender('mail');
      }) }, '버리기'));
      body.appendChild(row);
    }
  },

  _confirm(text, yes) {
    const game = this.game;
    let close;
    const panel = h('div.panel.twc-code', {},
      h('div', { style: { fontSize: '17px', margin: '4px 0 6px' } }, text),
      h('div.acts', {}, h('button.btn.accent', { onclick: () => { close(); yes(); } }, '네'), h('button.btn.ghost', { onclick: () => close() }, '아니요')));
    close = game.ui.openModal(panel);
  },

  _importCourse(c) {
    const game = this.game;
    if (game.state.courses.length >= MAX_COURSES) { game.ui.toast(`코스는 ${MAX_COURSES}개까지 담을 수 있어요`); return null; }
    const course = { id: 'c' + Date.now().toString(36), name: c.name || '받은 코스', author: c.author || '', objs: sanitizeObjs(c.objs), best: null, verified: '', created: Date.now(), updated: Date.now() };
    game.state.courses.push(course);
    game.ui.toast(`「${course.name}」을(를) 내 코스에 담았어요`);
    game.save?.();
    return course;
  },

  _newCourse() {
    const game = this.game;
    if (game.state.courses.length >= MAX_COURSES) { game.ui.toast(`코스는 ${MAX_COURSES}개까지 만들 수 있어요`); return; }
    const n = game.state.courses.length + 1;
    const c = { id: 'c' + Date.now().toString(36), name: `나의 바람길 ${n}`, author: game.state.name || '', objs: [], best: null, verified: '', created: Date.now(), updated: Date.now() };
    game.state.courses.push(c);
    this._bookClose?.();
    this.openEditor(c.id);
  },

  // ------------------------------------------------------------ editor
  openEditor(courseId, { resume = false } = {}) {
    const game = this.game;
    const course = game.state.courses.find((c) => c.id === courseId);
    if (!course) return false;
    if (this.run) this._endRun(false, true);
    if (this.ed) this._closeEditor('switch');
    const p = game.player;
    const prevCam = resume && this._edCam && this._edCam.id === courseId ? this._edCam : null;
    const ed = {
      course, tool: OBJ.RING, rot: 0, off: OBJ_INFO.map((o) => o.defH), hover: -1, cursor: null,
      target: prevCam ? prevCam.target.clone() : p.pos.clone(), yaw: prevCam ? prevCam.yaw : p.yaw, pitch: prevCam ? prevCam.pitch : 0.85, dist: prevCam ? prevCam.dist : 55,
      mouse: { x: 0, y: 0, inside: false }, drag: null, undo: [], origin: (this._edOrigin && resume) ? this._edOrigin : p.pos.clone(),
      camPos: new THREE.Vector3(), look: new THREE.Vector3(), statusKey: '',
    };
    this._edOrigin = ed.origin;
    this.ed = ed;
    p.lock('editor');
    this.loadCourse(course.objs, { showPath: true });
    // preview meshes
    if (!this._preview) this._buildPreview();
    this._preview.group.visible = true;
    // camera driven through the rig's cinematic hook
    ed.shotFn = () => ({ pos: ed.camPos, look: ed.look });
    this._edCamera(0);
    game.rig?.playShot?.({ fn: ed.shotFn, duration: 1e9, hold: true });
    this._edBuildUi();
    game.ui.modalLayer.classList.add('tw-clear');
    game.hudVisible = false;
    if (!resume) game.ui.toast('코스 제작 책상을 펼쳤어요. 하늘에 길을 그려 볼까요?');
    return true;
  },

  _buildPreview() {
    const g = new THREE.Group();
    const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.5, depthWrite: false });
    const geos = [this.view.geo.ring, this.view.geo.stone, this.view.geo.post, this.view.geo.start, this.view.geo.finish];
    const meshes = geos.map((geo) => { const m = new THREE.Mesh(geo, mat); m.visible = false; g.add(m); return m; });
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(lineGeo, new THREE.LineBasicMaterial({ color: '#ff8a5b', transparent: true, opacity: 0.9 }));
    line.frustumCulled = false;
    const disc = new THREE.Mesh(new THREE.RingGeometry(0.6, 1.0, 20), new THREE.MeshBasicMaterial({ color: '#ff8a5b', transparent: true, opacity: 0.8, depthWrite: false, side: THREE.DoubleSide }));
    disc.rotation.x = -Math.PI / 2;
    const stream = new THREE.Mesh(new THREE.CylinderGeometry(STONE_LIFT.radius, STONE_LIFT.radius, STONE_LIFT.height, 20, 1, true),
      new THREE.MeshBasicMaterial({ color: '#fff1c2', transparent: true, opacity: 0.12, depthWrite: false, side: THREE.DoubleSide }));
    g.add(line, disc, stream);
    this.game.scene.add(g);
    this._preview = { group: g, meshes, line, disc, stream };
  },

  _edBuildUi() {
    const game = this.game;
    const ed = this.ed;
    const capture = h('div.twc-capture');
    capture.addEventListener('contextmenu', (e) => e.preventDefault());
    capture.addEventListener('pointermove', (e) => {
      const r = capture.getBoundingClientRect();
      ed.mouse.x = ((e.clientX - r.left) / r.width) * 2 - 1;
      ed.mouse.y = -((e.clientY - r.top) / r.height) * 2 + 1;
      ed.mouse.inside = true;
      if (ed.drag) {
        const dx = e.clientX - ed.drag.x, dy = e.clientY - ed.drag.y;
        ed.drag.moved += Math.abs(dx) + Math.abs(dy);
        ed.drag.x = e.clientX; ed.drag.y = e.clientY;
        ed.yaw -= dx * 0.006;
        ed.pitch = clamp(ed.pitch + dy * 0.005, 0.18, 1.45);
      }
    });
    capture.addEventListener('pointerleave', () => { ed.mouse.inside = false; });
    capture.addEventListener('pointerdown', (e) => {
      if (e.button === 2 || e.button === 1) { ed.drag = { x: e.clientX, y: e.clientY, moved: 0, btn: e.button }; try { capture.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ } return; }
      if (e.button === 0) this._edClick();
    });
    capture.addEventListener('pointerup', (e) => {
      if (ed.drag && ed.drag.btn === e.button) {
        if (ed.drag.moved < 6 && e.button === 2) this._edDelete();
        ed.drag = null;
      }
    });
    capture.addEventListener('wheel', (e) => { e.preventDefault(); ed.dist = clamp(ed.dist * (e.deltaY > 0 ? 1.12 : 1 / 1.12), 10, 260); }, { passive: false });
    const help = h('div.panel.twc-help', { html:
      '<b>코스 제작</b><br>WASD 화면 옮기기 · 우클릭 끌기 돌려 보기 · 휠 확대<br>좌클릭 놓기 / 놓인 물체 집어 들기<br>우클릭·Del 지우기 · R 회전 15° (Shift 반대)<br>Q / E 높이 ±1 m (Shift ±5 m) · 1~5 물체 고르기<br>Ctrl+Z 되돌리기 · T 시험 주행 · Esc 나가기' });
    const tools = h('div.twc-tools');
    ed.toolEls = OBJ_INFO.map((info, i) => {
      const el = h('button.twc-tool', { onclick: () => { ed.tool = i; this._edRefreshTools(); } },
        h('span.ic', {}, info.icon), h('span', {}, info.name), h('span.k', {}, `${i + 1}`));
      el.title = info.desc;
      tools.appendChild(el);
      return el;
    });
    const nameIn = h('input', { value: ed.course.name, maxlength: 24, placeholder: '코스 이름' });
    nameIn.addEventListener('input', () => { ed.course.name = nameIn.value.slice(0, 24) || '이름 없는 코스'; ed.course.updated = Date.now(); });
    nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === 'Escape') nameIn.blur(); e.stopPropagation(); });
    ed.statusEl = h('span.grow.twc-stat');
    ed.codeBtn = h('button.btn.ghost', { onclick: () => this.shareCourse(ed.course) }, '코드 만들기');
    const bar = h('div.panel.twc-bar', {},
      tools,
      h('div.twc-line', {}, h('span', {}, '이름'), nameIn, ed.statusEl),
      h('div.twc-line', {},
        h('span.grow.twc-stat', { html: '시험 주행으로 완주하면 <b>코스 코드</b>를 만들 수 있어요' }),
        h('button.btn.ghost', { onclick: () => this._edUndo() }, '되돌리기'),
        ed.codeBtn,
        h('button.btn.accent', { onclick: () => this._edTest() }, '시험 주행 (T)'),
        h('button.btn', { onclick: () => this._closeEditor('exit') }, '저장하고 나가기')));
    const root = h('div.twc-full', {}, capture, help, bar);
    ed.root = root;
    ed.close = game.ui.openModal(root, { onClose: () => this._onEditorClosed(), silent: true });
    game.audio.sfx('uiOpen');
    this._edRefreshTools();
  },

  _edRefreshTools() {
    const ed = this.ed;
    if (!ed) return;
    ed.toolEls.forEach((el, i) => el.classList.toggle('on', i === ed.tool));
    const ok = ed.course.verified && ed.course.verified === courseSig(ed.course.objs);
    ed.codeBtn.disabled = !ok;
    ed.statusKey = '';
  },

  _edCamera(rawDt) {
    const ed = this.ed;
    const gy = Math.max(height(ed.target.x, ed.target.z), 0);
    ed.target.y += (gy - ed.target.y) * Math.min(1, rawDt * 6 || 1);
    const fx = Math.sin(ed.yaw), fz = Math.cos(ed.yaw);
    const cp = Math.cos(ed.pitch), sp = Math.sin(ed.pitch);
    ed.camPos.set(ed.target.x - fx * cp * ed.dist, ed.target.y + sp * ed.dist + 2, ed.target.z - fz * cp * ed.dist);
    const ch = Math.max(height(ed.camPos.x, ed.camPos.z), 0) + 2;
    if (ed.camPos.y < ch) ed.camPos.y = ch;
    ed.look.copy(ed.target);
  },

  _edUpdate(game) {
    const ed = this.ed;
    const now = performance.now();
    const rawDt = Math.min(0.1, ed.lastT ? (now - ed.lastT) / 1000 : 0.016);
    ed.lastT = now;
    const keys = game.input.down, pr = game.input.pressedThisFrame;
    const typing = isTyping();
    const shift = shiftDown(game);
    if (!typing && game.ui.modals[game.ui.modals.length - 1]?.el === ed.root) {
      let mx = 0, mz = 0;
      if (keys.has('KeyW')) mz += 1;
      if (keys.has('KeyS')) mz -= 1;
      if (keys.has('KeyA')) mx -= 1;
      if (keys.has('KeyD')) mx += 1;
      const sp = ed.dist * 0.9 * (shift ? 2.5 : 1) * rawDt;
      const fx = Math.sin(ed.yaw), fz = Math.cos(ed.yaw);
      // right vector of a view looking along (fx, fz) is (-fz, fx)
      ed.target.x = clamp(ed.target.x + (fx * mz - fz * mx) * sp, -1000, 1000);
      ed.target.z = clamp(ed.target.z + (fz * mz + fx * mx) * sp, -1000, 1000);
      if (keys.has('ArrowLeft')) ed.yaw += 1.6 * rawDt;
      if (keys.has('ArrowRight')) ed.yaw -= 1.6 * rawDt;
      if (keys.has('ArrowUp')) ed.pitch = clamp(ed.pitch + 1.0 * rawDt, 0.18, 1.45);
      if (keys.has('ArrowDown')) ed.pitch = clamp(ed.pitch - 1.0 * rawDt, 0.18, 1.45);
      for (let i = 0; i < 5; i++) if (pr.has('Digit' + (i + 1))) { ed.tool = i; this._edRefreshTools(); }
      if (pr.has('KeyQ')) ed.off[ed.tool] = clamp(ed.off[ed.tool] - (shift ? 5 : 1), 0, 150);
      if (pr.has('KeyE')) ed.off[ed.tool] = clamp(ed.off[ed.tool] + (shift ? 5 : 1), 0, 150);
      if (pr.has('KeyR')) ed.rot = (ed.rot + (shift ? 23 : 1)) % 24;
      if (pr.has('Delete') || pr.has('Backspace') || pr.has('KeyX')) this._edDelete();
      if (pr.has('KeyZ') && ctrlDown(game)) this._edUndo();
      if (pr.has('KeyT')) { this._edTest(); return; }
    }
    this._edCamera(rawDt);
    // cursor ray (camera matrices from the last rendered frame = what the player sees)
    const cam = game.camera;
    ed.cursor = null;
    ed.hover = -1;
    if (ed.mouse.inside && !ed.drag) {
      this._ndc.set(ed.mouse.x, ed.mouse.y);
      this._ray.setFromCamera(this._ndc, cam);
      const o = this._ray.ray.origin, d = this._ray.ray.direction;
      let t = raycastTerrain(o.x, o.y, o.z, d.x, d.y, d.z, 1200, 2);
      if (d.y < 0) { const ts = -o.y / d.y; if (ts > 0 && (t < 0 || ts < t)) t = ts; }
      // hover existing objects (closest along the ray)
      let best = Infinity;
      ed.course.objs.forEach((ob, i) => {
        const cy = ob[0] === OBJ.RING ? ob[2] : ob[0] === OBJ.ANCHOR ? ob[2] + POST_H / 2 : ob[2] + 1;
        const vx = ob[1] - o.x, vy = cy - o.y, vz = ob[3] - o.z;
        const along = vx * d.x + vy * d.y + vz * d.z;
        if (along <= 0) return;
        const px = vx - d.x * along, py = vy - d.y * along, pz = vz - d.z * along;
        const dist = Math.hypot(px, py, pz);
        const thr = ob[0] === OBJ.RING ? RING_R + 0.6 : ob[0] === OBJ.ANCHOR ? 1.6 : 2.4;
        if (dist < thr && along < best) { best = along; ed.hover = i; }
      });
      if (t >= 0) {
        const x = Math.round(o.x + d.x * t), z = Math.round(o.z + d.z * t);
        if (Math.abs(x) < 1010 && Math.abs(z) < 1010) {
          const g = Math.max(height(x, z), 0);
          ed.cursor = { x, z, g, y: q2(g + ed.off[ed.tool]) };
        }
      }
    }
    this.view.colors({ hover: ed.hover });
    // preview
    const pv = this._preview;
    pv.meshes.forEach((m, i) => { m.visible = false; if (i === ed.tool && ed.cursor && ed.hover < 0) m.visible = true; });
    const showP = !!ed.cursor && ed.hover < 0;
    pv.line.visible = pv.disc.visible = showP;
    pv.stream.visible = showP && ed.tool === OBJ.STONE;
    if (showP) {
      const c = ed.cursor;
      const m = pv.meshes[ed.tool];
      m.position.set(c.x, c.y, c.z);
      m.rotation.set(0, rotAngle(ed.rot), 0);
      const arr = pv.line.geometry.attributes.position.array;
      arr[0] = c.x; arr[1] = c.g; arr[2] = c.z; arr[3] = c.x; arr[4] = c.y; arr[5] = c.z;
      pv.line.geometry.attributes.position.needsUpdate = true;
      pv.line.geometry.computeBoundingSphere();
      pv.disc.position.set(c.x, c.g + 0.15, c.z);
      pv.stream.position.set(c.x, c.y + 1.6 + STONE_LIFT.height / 2, c.z);
    }
    // status line
    const n = ed.course.objs.length;
    const key = `${n}|${ed.tool}|${ed.off[ed.tool]}|${ed.rot}|${ed.hover}|${ed.cursor ? ed.cursor.y : ''}`;
    if (key !== ed.statusKey) {
      ed.statusKey = key;
      const hv = ed.hover >= 0 ? ` · <b>${OBJ_INFO[ed.course.objs[ed.hover][0]].name}</b> 위: 클릭 집기 · 우클릭 지우기` : '';
      ed.statusEl.innerHTML = `물체 <b>${n}/${MAX_OBJS}</b> · ${OBJ_INFO[ed.tool].name} · 높이 <b>+${ed.off[ed.tool]} m</b> · 방향 <b>${ed.rot * 15}°</b>${ed.cursor ? ` · 해발 ${Math.round(ed.cursor.y)} m` : ''}${hv}`;
    }
  },

  _edPush() {
    const ed = this.ed;
    ed.undo.push(JSON.stringify(ed.course.objs));
    if (ed.undo.length > 60) ed.undo.shift();
  },
  _edChanged() {
    const ed = this.ed;
    ed.course.objs = sanitizeObjs(ed.course.objs);
    ed.course.updated = Date.now();
    this.view.set(ed.course.objs, { showPath: true });
    this._edRefreshTools();
  },
  _edClick() {
    const ed = this.ed;
    const game = this.game;
    if (!ed) return;
    if (ed.hover >= 0) {
      // pick up: remove and carry its type/rotation/height
      const o = ed.course.objs[ed.hover];
      this._edPush();
      ed.tool = o[0];
      ed.rot = o[4];
      ed.off[o[0]] = clamp(Math.round(o[2] - Math.max(height(o[1], o[3]), 0)), 0, 150);
      ed.course.objs.splice(ed.hover, 1);
      this._edChanged();
      game.audio.sfx('ui', { pitch: 1.3 });
      return;
    }
    if (!ed.cursor) return;
    const objs = ed.course.objs;
    const isSingle = ed.tool === OBJ.START || ed.tool === OBJ.FINISH;
    const existing = isSingle ? objs.findIndex((o) => o[0] === ed.tool) : -1;
    if (existing < 0 && objs.length >= MAX_OBJS) { game.ui.toast(`물체는 ${MAX_OBJS}개까지 놓을 수 있어요`); game.audio.sfx('error'); return; }
    this._edPush();
    if (existing >= 0) objs.splice(existing, 1);
    objs.push([ed.tool, ed.cursor.x, ed.cursor.y, ed.cursor.z, ed.rot]);
    this._edChanged();
    game.audio.sfx('build');
    game.fx?.emit?.(this._v.set(ed.cursor.x, ed.cursor.g + 0.3, ed.cursor.z), 10, '#fff3c4', 3, 3, 0.7);
  },
  _edDelete() {
    const ed = this.ed;
    if (!ed || ed.hover < 0) return;
    this._edPush();
    ed.course.objs.splice(ed.hover, 1);
    ed.hover = -1;
    this._edChanged();
    this.game.audio.sfx('chop');
  },
  _edUndo() {
    const ed = this.ed;
    if (!ed || !ed.undo.length) { this.game.audio.sfx('error'); return; }
    ed.course.objs = JSON.parse(ed.undo.pop());
    this._edChanged();
    this.game.audio.sfx('uiClose');
  },
  _edTest() {
    const ed = this.ed;
    const game = this.game;
    if (!hasStartFinish(ed.course.objs)) { game.ui.toast('출발 우체통(4)과 도착 우체통(5)을 먼저 놓아 주세요'); game.audio.sfx('error'); return; }
    const course = ed.course;
    this._closeEditor('test');
    this.startRun(course, { mode: 'test', key: course.id });
  },
  _closeEditor(reason) {
    const ed = this.ed;
    if (!ed) return;
    ed.reason = reason;
    this._edCam = { id: ed.course.id, target: ed.target.clone(), yaw: ed.yaw, pitch: ed.pitch, dist: ed.dist };
    if (ed.close) ed.close();
    else this._onEditorClosed();
  },
  _onEditorClosed() {
    const ed = this.ed;
    if (!ed) return;
    const game = this.game;
    this.ed = null;
    if (ed.reason === undefined) this._edCam = { id: ed.course.id, target: ed.target.clone(), yaw: ed.yaw, pitch: ed.pitch, dist: ed.dist };
    game.ui.modalLayer.classList.remove('tw-clear');
    if (this._preview) this._preview.group.visible = false;
    if (game.rig?.cine?.fn === ed.shotFn) game.rig.stopShot();
    if (game.player.state === 'locked' && game.player.lockReason === 'editor') game.player.unlock();
    game.hudVisible = game.cutsceneDepth === 0;
    ed.course.objs = sanitizeObjs(ed.course.objs);
    if (ed.reason === 'test' || ed.reason === 'run') return;
    this.unloadCourse();
    game.save?.();
    if (ed.reason !== 'reset' && ed.reason !== 'switch') {
      game.ui.toast(`「${ed.course.name}」 코스를 저장했어요`);
      if (ed.origin && game.player.pos.distanceTo(ed.origin) > 30) {
        const o = ed.origin;
        this._edOrigin = null;
        game.ui.fade(true).then(() => { game.player.teleport(o.x, o.y, o.z, game.player.yaw); game.rig?.snap?.(game.player); game.ui.fade(false); });
      } else this._edOrigin = null;
    }
  },
};
