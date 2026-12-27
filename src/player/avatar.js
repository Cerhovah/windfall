// Avatar: low-poly humanoid rig for the fallen modern worker (GDD 3.4, 8.6, 28.3).
// Purely visual. Joints: pelvis, spine, chest, neck, head, shoulders, elbows, wrists, hips, knees, ankles.
// Procedural key poses are blended from player.state / attack / dodge / guard / hitstun / knockdown / flask / execute /
// swim / glide / air / dead. Sugar mutations (fresnel sheen >= 50, double shadow >= 75, black left arm >= 90) and
// mastery scars are read from player.game.state.
//
// Public surface kept for game.js and older systems: constructor(scene), update(dt, player, groundY), setColors(o),
// root, scarf (empty Group), blob (shadow mesh), head, rider, board, boardMat, boardStripe, cap.
// New: handSocket (weapon attach, +Y = weapon direction), lanternSocket (belt hook, carries the lantern mesh), offHandSocket,
//      setLantern(on) (glass glow; also follows player.lantern each frame).
// Weapons: WEAPONS[id].stance picks the resting pose and carry directions (STANCE), move.pose the attack key poses (ATK). Both are looks only:
//      the hit test reads player.weaponSeg, never the rig. Off-hand blade (hand 'dual') and the left hand on two-handed shafts are posed here too.
import * as THREE from 'three';
import { patchCharacter } from '../world/restore.js';
import { WEAPONS } from '../data/weapons.js';
import { TUNING } from './tuning.js';

// Muted cloth swatches (index-compatible with the old scarf palette used by charSetup/screens).
export const SCARF_COLORS = ['#5b4a42', '#6b5a44', '#6e6a4e', '#4d5a46', '#465a5e', '#3f4a5c', '#4e4658', '#5e4650', '#8a857a', '#2e2b30', '#3e5552', '#6a5f4a'];

// ------------------------------------------------------------------ geometry merge helper (shared with weaponFx)
const _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(), _p = new THREE.Vector3();

/** Build a transform matrix from position [x,y,z], euler [x,y,z] and scale [x,y,z] (all optional). */
export function xform(pos, rot, scl) {
  _p.set(pos?.[0] || 0, pos?.[1] || 0, pos?.[2] || 0);
  _e.set(rot?.[0] || 0, rot?.[1] || 0, rot?.[2] || 0);
  _q.setFromEuler(_e);
  _s.set(scl?.[0] ?? 1, scl?.[1] ?? 1, scl?.[2] ?? 1);
  return new THREE.Matrix4().compose(_p, _q, _s);
}

/**
 * Merge parts into one non-indexed BufferGeometry with a per-vertex color attribute.
 * part: { geo, color: hex|THREE.Color, m?: Matrix4, role?: int }. Returns { geometry, roles: Uint8Array }.
 */
export function mergeParts(parts) {
  const arrs = [];
  let total = 0;
  for (const pt of parts) {
    let g = pt.geo.index ? pt.geo.toNonIndexed() : pt.geo.clone();
    if (pt.m) g.applyMatrix4(pt.m);
    const pos = g.attributes.position;
    arrs.push({ pos, color: pt.color instanceof THREE.Color ? pt.color : new THREE.Color(pt.color ?? '#808080'), role: pt.role ?? 0 });
    total += pos.count;
    pt.geo.dispose();
  }
  const P = new Float32Array(total * 3), C = new Float32Array(total * 3), R = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) {
    const src = a.pos.array;
    for (let i = 0; i < a.pos.count; i++) {
      P[(o + i) * 3] = src[i * 3]; P[(o + i) * 3 + 1] = src[i * 3 + 1]; P[(o + i) * 3 + 2] = src[i * 3 + 2];
      C[(o + i) * 3] = a.color.r; C[(o + i) * 3 + 1] = a.color.g; C[(o + i) * 3 + 2] = a.color.b;
      R[o + i] = a.role;
    }
    o += a.pos.count;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(P, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(C, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return { geometry, roles: R };
}

// ------------------------------------------------------------------ palette roles
const ROLE = { jacket: 0, jacketDark: 1, pants: 2, skin: 3, hair: 4, boots: 5, belt: 6, metal: 7, strap: 8, card: 9 };
// 밝기를 올린 기본 옷: 청록 회색 작업복 + 주황 목깃·소매 끝(strap이 강조색). 어느 지역 땅과도 색이 갈린다.
const DEFAULT_PALETTE = ['#5b808b', '#43626c', '#585866', '#d0ad90', '#3a302b', '#4c3f34', '#80603e', '#aeaea6', '#e08a3c', '#ece6d6'];

function mutedColor(hex, maxSat = 0.3) {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, Math.min(maxSat, hsl.s), Math.min(0.56, Math.max(0.3, hsl.l)));
  return c;
}

// ------------------------------------------------------------------ joints and poses
const JN = ['pelvis', 'spine', 'chest', 'neck', 'head', 'shL', 'elL', 'wrL', 'shR', 'elR', 'wrR', 'hipL', 'knL', 'anL', 'hipR', 'knR', 'anR'];
const J = {}; JN.forEach((n, i) => { J[n] = i; });
const NJ = JN.length;
const DY = NJ * 3, SQ = NJ * 3 + 1, PL = NJ * 3 + 2;
const MIRROR = JN.map((n) => (n.endsWith('L') ? J[n.slice(0, -1) + 'R'] : n.endsWith('R') ? J[n.slice(0, -1) + 'L'] : J[n]));
const TAU = Math.PI * 2;

function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function smooth(k) { k = clamp(k, 0, 1); return k * k * (3 - 2 * k); }
function easeOut(k) { k = clamp(k, 0, 1); return 1 - (1 - k) * (1 - k) * (1 - k); }
function easeInOut(k) { k = clamp(k, 0, 1); return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; }

/** Pose from a sparse definition. def: { joint:[x,y,z], dy, sq }. base: optional pose to start from. */
function pose(def, base) {
  const P = base ? new Float32Array(base) : new Float32Array(PL);
  if (!base) P[SQ] = 1;
  for (const [k, v] of Object.entries(def)) {
    if (k === 'dy') P[DY] = v;
    else if (k === 'sq') P[SQ] = v;
    else { const j = J[k] * 3; P[j] = v[0] || 0; P[j + 1] = v[1] || 0; P[j + 2] = v[2] || 0; }
  }
  return P;
}
function mirrorPose(src) {
  const P = new Float32Array(PL);
  for (let j = 0; j < NJ; j++) { const m = MIRROR[j] * 3; P[m] = src[j * 3]; P[m + 1] = -src[j * 3 + 1]; P[m + 2] = -src[j * 3 + 2]; }
  P[DY] = src[DY]; P[SQ] = src[SQ];
  return P;
}
function amplify(stance, p, k) { const P = new Float32Array(PL); for (let i = 0; i < PL; i++) P[i] = stance[i] + (p[i] - stance[i]) * k; return P; }
function lerpPose(out, a, b, k) { for (let i = 0; i < PL; i++) out[i] = a[i] + (b[i] - a[i]) * k; return out; }

const STAND = pose({
  spine: [0.04, 0, 0], chest: [0.02, 0, 0], neck: [0.21, 0, 0], head: [0.04, 0, 0],
  shL: [-0.06, 0, 0.1], elL: [-0.25, 0, 0], shR: [-0.12, 0, -0.1], elR: [-0.75, 0, 0], wrR: [0.15, 0, 0],
  hipL: [-0.03, 0, 0.03], knL: [0.06, 0, 0], hipR: [-0.03, 0, -0.03], knR: [0.06, 0, 0],
});
// Ready stance when locked on: knees bent, weapon raised a little.
const READY = pose({ spine: [0.12, -0.12, 0], neck: [0.12, 0, 0], shR: [-0.55, 0, -0.15], elR: [-1.0, 0, 0], shL: [-0.3, 0, 0.25], elL: [-0.7, 0, 0], hipL: [-0.25, 0, 0.06], knL: [0.32, 0, 0], hipR: [0.1, 0, -0.08], knR: [0.25, 0, 0], anL: [-0.08, 0, 0], dy: -0.05 }, STAND);
const EXHAUST = pose({ spine: [0.38, 0, 0], chest: [0.12, 0, 0], neck: [0.3, 0, 0], shL: [-0.25, 0, 0.12], elL: [-0.6, 0, 0], shR: [-0.25, 0, -0.12], knL: [0.25, 0, 0], knR: [0.25, 0, 0], hipL: [-0.2, 0, 0], hipR: [-0.2, 0, 0], dy: -0.05 }, STAND);

// Attack archetypes: [wind, strike, follow], one-hand / two-hand. Right-handed swing travels from the right side to the left.
function attackSet(defs) {
  const wind = pose(defs.wind, STAND), strike = pose(defs.strike, STAND), follow = pose(defs.follow, STAND);
  const windH = amplify(STAND, wind, 1.25);
  const n = { wind, strike, follow, windH };
  const m = { wind: mirrorPose(wind), strike: mirrorPose(strike), follow: mirrorPose(follow), windH: mirrorPose(windH) };
  return [n, m];
}
/** Set for one-handed weapons: the reverse swing is a real backhand (the weapon stays in the right hand), not a mirrored body. */
function handSet(defs, back) { return [[attackSet(defs)[0], attackSet(back)[0]]]; }
// legs shared by the open-world weapon poses
const STEP_IN = { hipL: [-0.5, 0, 0.05], knL: [0.48, 0, 0], hipR: [0.34, 0, -0.05], knR: [0.2, 0, 0] };
const SET_BACK = { hipL: [-0.26, 0, 0.05], knL: [0.34, 0, 0], hipR: [0.24, 0, -0.05], knR: [0.24, 0, 0] };
const KNEEL_IN = { hipL: [-1.05, 0, 0.06], knL: [1.25, 0, 0], hipR: [0.35, 0, -0.05], knR: [1.05, 0, 0], anR: [0.35, 0, 0] };
const BACKHAND = {
  wind: { spine: [0.1, 0.5, 0], chest: [0.02, 0.25, 0], shR: [-1.2, 0, 0.85], elR: [-1.35, 0, 0], shL: [-0.25, 0, 0.4], elL: [-0.8, 0, 0], hipL: [-0.2, 0, 0.05], knL: [0.28, 0, 0], hipR: [0.12, 0, -0.05], knR: [0.25, 0, 0], dy: -0.05, sq: 0.93 },
  strike: { spine: [0.14, -0.4, 0], chest: [0.05, -0.25, 0], shR: [-1.35, 0, -0.55], elR: [-0.18, 0, 0], shL: [0.3, 0, 0.5], elL: [-0.5, 0, 0], ...STEP_IN, dy: -0.08, sq: 1.05 },
  follow: { spine: [0.16, -0.65, 0], chest: [0.06, -0.3, 0], shR: [-0.95, 0, -1.05], elR: [-0.35, 0, 0], shL: [0.2, 0, 0.4], elL: [-0.5, 0, 0], ...STEP_IN, dy: -0.07 },
};
const ATK = {
  swing: [
    attackSet({
      wind: { spine: [0.05, -0.55, 0], chest: [0, -0.28, 0], shR: [-0.7, 0, -1.15], elR: [-0.85, 0, 0], wrR: [0, 0, 0.3], shL: [-0.65, 0, 0.35], elL: [-0.9, 0, 0], hipL: [-0.28, 0, 0.05], knL: [0.32, 0, 0], hipR: [0.22, 0, -0.05], knR: [0.18, 0, 0], dy: -0.05, sq: 0.92 },
      strike: { spine: [0.16, 0.55, 0], chest: [0.05, 0.3, 0], shR: [-1.45, 0, 0.55], elR: [-0.2, 0, 0], wrR: [0, 0, -0.3], shL: [0.25, 0, 0.45], elL: [-0.45, 0, 0], hipL: [-0.48, 0, 0.05], knL: [0.45, 0, 0], hipR: [0.32, 0, -0.05], knR: [0.2, 0, 0], dy: -0.08, sq: 1.06 },
      follow: { spine: [0.2, 0.8, 0], chest: [0.06, 0.35, 0], shR: [-0.95, 0, 0.95], elR: [-0.55, 0, 0], shL: [0.15, 0, 0.35], elL: [-0.4, 0, 0], hipL: [-0.4, 0, 0.05], knL: [0.4, 0, 0], hipR: [0.28, 0, -0.05], knR: [0.2, 0, 0], dy: -0.07 },
    }),
    attackSet({
      wind: { spine: [0.08, -0.6, 0], chest: [0, -0.3, 0], shR: [-0.8, 0, -1.0], elR: [-0.9, 0, 0], shL: [-1.0, 0, -0.35], elL: [-1.0, 0, 0], hipL: [-0.3, 0, 0.05], knL: [0.35, 0, 0], hipR: [0.25, 0, -0.05], knR: [0.2, 0, 0], dy: -0.07, sq: 0.92 },
      strike: { spine: [0.22, 0.6, 0], chest: [0.08, 0.3, 0], shR: [-1.35, 0, 0.5], elR: [-0.25, 0, 0], shL: [-1.3, 0, 0.75], elL: [-0.3, 0, 0], hipL: [-0.55, 0, 0.05], knL: [0.5, 0, 0], hipR: [0.35, 0, -0.05], knR: [0.22, 0, 0], dy: -0.1, sq: 1.06 },
      follow: { spine: [0.28, 0.85, 0], chest: [0.1, 0.35, 0], shR: [-0.9, 0, 0.9], elR: [-0.5, 0, 0], shL: [-0.8, 0, 1.0], elL: [-0.5, 0, 0], hipL: [-0.45, 0, 0.05], knL: [0.45, 0, 0], hipR: [0.3, 0, -0.05], knR: [0.22, 0, 0], dy: -0.09 },
    }),
  ],
  overhead: [
    attackSet({
      wind: { spine: [-0.2, -0.12, 0], chest: [-0.12, 0, 0], neck: [0.05, 0, 0], shR: [-2.75, 0, -0.12], elR: [-1.15, 0, 0], shL: [-0.7, 0, 0.3], elL: [-0.7, 0, 0], hipL: [-0.3, 0, 0.04], knL: [0.25, 0, 0], hipR: [0.2, 0, -0.04], knR: [0.15, 0, 0], dy: 0.02, sq: 0.92 },
      strike: { spine: [0.48, 0, 0], chest: [0.2, 0, 0], neck: [0.1, 0, 0], shR: [-1.05, 0, 0.1], elR: [-0.12, 0, 0], shL: [-0.3, 0, 0.35], elL: [-0.5, 0, 0], hipL: [-0.6, 0, 0.04], knL: [0.75, 0, 0], hipR: [0.35, 0, -0.04], knR: [0.38, 0, 0], dy: -0.15, sq: 1.06 },
      follow: { spine: [0.55, 0, 0], chest: [0.22, 0, 0], shR: [-0.6, 0, 0.1], elR: [-0.3, 0, 0], shL: [-0.2, 0, 0.3], elL: [-0.4, 0, 0], hipL: [-0.55, 0, 0.04], knL: [0.7, 0, 0], hipR: [0.3, 0, -0.04], knR: [0.35, 0, 0], dy: -0.14 },
    }),
    attackSet({
      wind: { spine: [-0.24, -0.1, 0], chest: [-0.14, 0, 0], neck: [0.05, 0, 0], shR: [-2.8, 0, -0.1], elR: [-1.2, 0, 0], shL: [-2.65, 0, 0.12], elL: [-1.25, 0, 0], hipL: [-0.32, 0, 0.04], knL: [0.28, 0, 0], hipR: [0.22, 0, -0.04], knR: [0.16, 0, 0], dy: 0.03, sq: 0.92 },
      strike: { spine: [0.52, 0, 0], chest: [0.22, 0, 0], shR: [-1.1, 0, 0.12], elR: [-0.12, 0, 0], shL: [-1.05, 0, -0.12], elL: [-0.25, 0, 0], hipL: [-0.62, 0, 0.04], knL: [0.8, 0, 0], hipR: [0.38, 0, -0.04], knR: [0.4, 0, 0], dy: -0.17, sq: 1.06 },
      follow: { spine: [0.6, 0, 0], chest: [0.24, 0, 0], shR: [-0.7, 0, 0.12], elR: [-0.3, 0, 0], shL: [-0.68, 0, -0.12], elL: [-0.35, 0, 0], hipL: [-0.58, 0, 0.04], knL: [0.75, 0, 0], hipR: [0.34, 0, -0.04], knR: [0.36, 0, 0], dy: -0.16 },
    }),
  ],
  thrust: [
    attackSet({
      wind: { spine: [0.02, -0.4, 0], chest: [0, -0.22, 0], shR: [-0.15, 0, -0.35], elR: [-1.9, 0, 0], shL: [-0.7, 0, 0.3], elL: [-0.8, 0, 0], hipL: [-0.4, 0, 0.04], knL: [0.35, 0, 0], hipR: [0.35, 0, -0.04], knR: [0.3, 0, 0], dy: -0.06, sq: 0.92 },
      strike: { spine: [0.25, 0.2, 0], chest: [0.1, 0.1, 0], shR: [-1.5, 0, 0.1], elR: [-0.1, 0, 0], shL: [-0.2, 0, 0.35], elL: [-0.4, 0, 0], hipL: [-0.72, 0, 0.04], knL: [0.5, 0, 0], hipR: [0.5, 0, -0.04], knR: [0.12, 0, 0], dy: -0.1, sq: 1.06 },
      follow: { spine: [0.22, 0.1, 0], chest: [0.08, 0.05, 0], shR: [-1.25, 0, 0.05], elR: [-0.4, 0, 0], shL: [-0.2, 0, 0.3], elL: [-0.4, 0, 0], hipL: [-0.6, 0, 0.04], knL: [0.45, 0, 0], hipR: [0.45, 0, -0.04], knR: [0.15, 0, 0], dy: -0.09 },
    }),
    attackSet({
      wind: { spine: [0.04, -0.5, 0], chest: [0, -0.25, 0], shR: [-0.2, 0, -0.35], elR: [-1.95, 0, 0], shL: [-1.05, 0, 0.2], elL: [-0.85, 0, 0], hipL: [-0.42, 0, 0.04], knL: [0.38, 0, 0], hipR: [0.36, 0, -0.04], knR: [0.3, 0, 0], dy: -0.07, sq: 0.92 },
      strike: { spine: [0.28, 0.22, 0], chest: [0.1, 0.1, 0], shR: [-1.48, 0, 0.12], elR: [-0.08, 0, 0], shL: [-1.38, 0, -0.22], elL: [-0.18, 0, 0], hipL: [-0.75, 0, 0.04], knL: [0.52, 0, 0], hipR: [0.52, 0, -0.04], knR: [0.12, 0, 0], dy: -0.11, sq: 1.06 },
      follow: { spine: [0.24, 0.12, 0], chest: [0.08, 0.06, 0], shR: [-1.25, 0, 0.1], elR: [-0.35, 0, 0], shL: [-1.15, 0, -0.2], elL: [-0.35, 0, 0], hipL: [-0.62, 0, 0.04], knL: [0.46, 0, 0], hipR: [0.46, 0, -0.04], knR: [0.15, 0, 0], dy: -0.1 },
    }),
  ],
  // ---- 쌍단검: 어느 손이든 짧게. 반전은 왼손이 벤다.
  slash: [attackSet({
    wind: { spine: [0.18, -0.45, 0], chest: [0.06, -0.3, 0], shR: [-0.9, 0, -1.0], elR: [-1.5, 0, 0], shL: [-0.85, 0, -0.1], elL: [-1.6, 0, 0], ...SET_BACK, dy: -0.1, sq: 0.94 },
    strike: { spine: [0.34, 0.5, 0], chest: [0.1, 0.35, 0], shR: [-1.4, 0, 0.6], elR: [-0.25, 0, 0], shL: [0.35, 0, 0.55], elL: [-1.2, 0, 0], ...STEP_IN, dy: -0.15, sq: 1.05 },
    follow: { spine: [0.34, 0.75, 0], chest: [0.1, 0.4, 0], shR: [-1.0, 0, 0.95], elR: [-0.8, 0, 0], shL: [0.3, 0, 0.5], elL: [-1.4, 0, 0], ...STEP_IN, dy: -0.13 },
  })],
  stab: [attackSet({
    wind: { spine: [0.2, -0.4, 0], chest: [0.04, -0.25, 0], shR: [0.55, 0, -0.3], elR: [-2.1, 0, 0], shL: [-0.9, 0, 0.05], elL: [-1.4, 0, 0], ...SET_BACK, dy: -0.1, sq: 0.94 },
    strike: { spine: [0.42, 0.35, 0], chest: [0.12, 0.25, 0], shR: [-1.6, 0, 0.15], elR: [-0.05, 0, 0], shL: [0.45, 0, 0.35], elL: [-1.5, 0, 0], hipL: [-0.85, 0, 0.04], knL: [0.7, 0, 0], hipR: [0.55, 0, -0.04], knR: [0.15, 0, 0], dy: -0.18, sq: 1.05 },
    follow: { spine: [0.36, 0.25, 0], chest: [0.1, 0.15, 0], shR: [-1.3, 0, 0.1], elR: [-0.6, 0, 0], shL: [0.2, 0, 0.35], elL: [-1.4, 0, 0], hipL: [-0.75, 0, 0.04], knL: [0.65, 0, 0], hipR: [0.48, 0, -0.04], knR: [0.18, 0, 0], dy: -0.16 },
  })],
  cross: [attackSet({ // 두 칼을 벌렸다가 한꺼번에 엇갈려 긋는다
    wind: { spine: [-0.1, 0, 0], chest: [-0.12, 0, 0], shR: [-1.1, 0, -1.25], elR: [-0.9, 0, 0], shL: [-1.1, 0, 1.25], elL: [-0.9, 0, 0], ...SET_BACK, dy: -0.06, sq: 0.94 },
    strike: { spine: [0.45, 0, 0], chest: [0.16, 0, 0], shR: [-1.35, 0, 0.65], elR: [-0.35, 0, 0], shL: [-1.2, 0, -0.65], elL: [-0.35, 0, 0], ...STEP_IN, dy: -0.18, sq: 1.06 },
    follow: { spine: [0.5, 0, 0], chest: [0.16, 0, 0], shR: [-0.95, 0, 0.95], elR: [-0.7, 0, 0], shL: [-0.8, 0, -0.95], elL: [-0.7, 0, 0], ...STEP_IN, dy: -0.17 },
  })],
  fang: [attackSet({ // 두 칼을 나란히 모아 몸째 찌른다
    wind: { spine: [0.3, -0.1, 0], chest: [0.05, 0, 0], shR: [0.65, 0, -0.35], elR: [-2.0, 0, 0], shL: [0.65, 0, 0.35], elL: [-2.0, 0, 0], hipL: [-0.75, 0, 0.05], knL: [0.95, 0, 0], hipR: [0.05, 0, -0.05], knR: [0.7, 0, 0], dy: -0.2, sq: 0.9 },
    strike: { spine: [0.62, 0, 0], chest: [0.18, 0, 0], neck: [-0.25, 0, 0], shR: [-1.95, 0, 0.12], elR: [-0.08, 0, 0], shL: [-1.95, 0, -0.12], elL: [-0.08, 0, 0], hipL: [-1.0, 0, 0.04], knL: [0.65, 0, 0], hipR: [0.75, 0, -0.04], knR: [0.1, 0, 0], dy: -0.22, sq: 1.08 },
    follow: { spine: [0.55, 0, 0], chest: [0.15, 0, 0], neck: [-0.2, 0, 0], shR: [-1.6, 0, 0.2], elR: [-0.5, 0, 0], shL: [-1.6, 0, -0.2], elL: [-0.5, 0, 0], hipL: [-0.9, 0, 0.04], knL: [0.65, 0, 0], hipR: [0.6, 0, -0.04], knR: [0.2, 0, 0], dy: -0.2 },
  })],
  // ---- 창: 뒷손으로 미는 짧은 찌르기, 몸째 길게 뻗는 찌르기, 자루째 휩쓸기
  jab: [attackSet({
    wind: { spine: [0.06, -0.55, 0], chest: [0, -0.3, 0], shR: [0.45, 0, -0.3], elR: [-1.55, 0, 0], shL: [-1.0, 0, 0.1], elL: [-0.5, 0, 0], hipL: [-0.42, 0, 0.05], knL: [0.4, 0, 0], hipR: [0.34, 0, -0.06], knR: [0.36, 0, 0], dy: -0.08, sq: 0.94 },
    strike: { spine: [0.24, -0.25, 0], chest: [0.08, -0.05, 0], shR: [-1.0, 0, 0.38], elR: [-0.6, 0, 0], shL: [-1.35, 0, -0.1], elL: [-0.15, 0, 0], hipL: [-0.68, 0, 0.05], knL: [0.55, 0, 0], hipR: [0.5, 0, -0.06], knR: [0.14, 0, 0], dy: -0.11, sq: 1.05 },
    follow: { spine: [0.18, -0.32, 0], chest: [0.06, -0.1, 0], shR: [-0.6, 0, 0.2], elR: [-0.95, 0, 0], shL: [-1.2, 0, 0], elL: [-0.3, 0, 0], hipL: [-0.58, 0, 0.05], knL: [0.5, 0, 0], hipR: [0.44, 0, -0.06], knR: [0.18, 0, 0], dy: -0.1 },
  })],
  pierce: [attackSet({
    wind: { spine: [0.1, -0.75, 0], chest: [0, -0.4, 0], shR: [0.85, 0, -0.35], elR: [-1.6, 0, 0], shL: [-1.1, 0, 0.3], elL: [-0.4, 0, 0], hipL: [-0.55, 0, 0.06], knL: [0.7, 0, 0], hipR: [0.35, 0, -0.08], knR: [0.75, 0, 0], dy: -0.2, sq: 0.9 },
    strike: { spine: [0.55, -0.12, 0], chest: [0.16, 0, 0], neck: [-0.15, 0.1, 0], shR: [-1.5, 0, 0.42], elR: [-0.4, 0, 0], shL: [-1.5, 0, 0], elL: [-0.3, 0, 0], hipL: [-1.1, 0, 0.05], knL: [0.95, 0, 0], hipR: [0.8, 0, -0.06], knR: [0.06, 0, 0], dy: -0.27, sq: 1.08 },
    follow: { spine: [0.48, -0.15, 0], chest: [0.14, 0, 0], neck: [-0.1, 0.1, 0], shR: [-1.3, 0, 0.38], elR: [-0.55, 0, 0], shL: [-1.4, 0, 0], elL: [-0.35, 0, 0], hipL: [-1.0, 0, 0.05], knL: [0.9, 0, 0], hipR: [0.7, 0, -0.06], knR: [0.1, 0, 0], dy: -0.25 },
  })],
  sweep: [attackSet({
    wind: { spine: [0.05, -0.9, 0], chest: [0, -0.45, 0], shR: [-0.5, 0, -0.9], elR: [-0.7, 0, 0], shL: [-1.2, 0, -0.55], elL: [-0.7, 0, 0], ...SET_BACK, dy: -0.1, sq: 0.93 },
    strike: { spine: [0.2, 0.65, 0], chest: [0.08, 0.35, 0], shR: [-1.3, 0, 0.45], elR: [-0.3, 0, 0], shL: [-0.7, 0, 0.75], elL: [-0.9, 0, 0], hipL: [-0.7, 0, 0.1], knL: [0.65, 0, 0], hipR: [0.5, 0, -0.1], knR: [0.2, 0, 0], dy: -0.16, sq: 1.05 },
    follow: { spine: [0.22, 1.0, 0], chest: [0.08, 0.45, 0], shR: [-1.0, 0, 0.85], elR: [-0.6, 0, 0], shL: [-0.3, 0, 0.9], elL: [-1.0, 0, 0], hipL: [-0.65, 0, 0.1], knL: [0.62, 0, 0], hipR: [0.46, 0, -0.1], knR: [0.2, 0, 0], dy: -0.15 },
  })],
  // ---- 대검: 어깨에서 허리로 돌려 휘두르고, 어깨 너머에서 몸째 내리친다
  heave: [attackSet({
    wind: { spine: [0.02, -0.95, 0.08], chest: [-0.02, -0.45, 0], shR: [-0.55, 0, -1.05], elR: [-0.75, 0, 0], shL: [-1.15, 0, -0.55], elL: [-0.7, 0, 0], hipL: [-0.45, 0, 0.12], knL: [0.55, 0, 0], hipR: [0.2, 0, -0.14], knR: [0.55, 0, 0], dy: -0.14, sq: 0.91 },
    strike: { spine: [0.32, 0.45, -0.06], chest: [0.1, 0.2, 0], shR: [-1.2, 0, 0.62], elR: [-0.6, 0, 0], shL: [-1.2, 0, 0.7], elL: [-0.35, 0, 0], hipL: [-0.75, 0, 0.12], knL: [0.75, 0, 0], hipR: [0.55, 0, -0.14], knR: [0.2, 0, 0], dy: -0.2, sq: 1.07 },
    follow: { spine: [0.36, 0.95, -0.08], chest: [0.12, 0.35, 0], shR: [-1.0, 0, 0.95], elR: [-0.6, 0, 0], shL: [-0.7, 0, 1.05], elL: [-0.6, 0, 0], hipL: [-0.7, 0, 0.12], knL: [0.72, 0, 0], hipR: [0.5, 0, -0.14], knR: [0.22, 0, 0], dy: -0.18 },
  })],
  slam: [attackSet({
    wind: { spine: [-0.34, -0.25, 0], chest: [-0.2, -0.1, 0], neck: [0.1, 0, 0], shR: [-2.7, 0, -0.35], elR: [-1.7, 0, 0], shL: [-2.45, 0, -0.1], elL: [-1.6, 0, 0], hipL: [-0.65, 0, 0.05], knL: [0.55, 0, 0], hipR: [0.3, 0, -0.08], knR: [0.3, 0, 0], dy: 0.02, sq: 0.9 },
    strike: { spine: [0.75, 0, 0], chest: [0.25, 0, 0], shR: [-1.1, 0, 0.14], elR: [-0.05, 0, 0], shL: [-1.05, 0, -0.14], elL: [-0.15, 0, 0], ...KNEEL_IN, dy: -0.34, sq: 1.08 },
    follow: { spine: [0.8, 0, 0], chest: [0.26, 0, 0], shR: [-0.8, 0, 0.14], elR: [-0.2, 0, 0], shL: [-0.78, 0, -0.14], elL: [-0.25, 0, 0], ...KNEEL_IN, dy: -0.33 },
  })],
  // ---- 철퇴: 어깨 위에서 비스듬히 내려치고, 낮게 되받아치고, 무릎을 꿇으며 땅을 찍고, 뛰어올라 내리찍는다
  smash: handSet({
    wind: { spine: [-0.1, -0.45, 0.06], chest: [-0.08, -0.25, 0], shR: [-2.3, 0, -0.75], elR: [-1.35, 0, 0], shL: [-0.9, 0, 0.2], elL: [-0.6, 0, 0], ...SET_BACK, dy: -0.02, sq: 0.92 },
    strike: { spine: [0.4, 0.4, 0], chest: [0.15, 0.25, 0], shR: [-1.1, 0, 0.4], elR: [-0.12, 0, 0], shL: [0.4, 0, 0.4], elL: [-0.6, 0, 0], ...STEP_IN, dy: -0.14, sq: 1.06 },
    follow: { spine: [0.5, 0.6, 0], chest: [0.18, 0.3, 0], shR: [-0.55, 0, 0.6], elR: [-0.35, 0, 0], shL: [0.35, 0, 0.4], elL: [-0.6, 0, 0], ...STEP_IN, dy: -0.15 },
  }, BACKHAND),
  backhand: handSet({
    wind: { spine: [0.2, -0.5, 0], chest: [0.04, -0.25, 0], shR: [-0.35, 0, -0.95], elR: [-0.5, 0, 0], shL: [-0.7, 0, 0.3], elL: [-0.9, 0, 0], ...SET_BACK, dy: -0.16, sq: 0.93 },
    strike: { spine: [0.38, 0.4, 0], chest: [0.1, 0.25, 0], shR: [-1.0, 0, 0.5], elR: [-0.15, 0, 0], shL: [0.3, 0, 0.5], elL: [-0.5, 0, 0], hipL: [-0.95, 0, 0.08], knL: [1.0, 0, 0], hipR: [0.4, 0, -0.08], knR: [0.55, 0, 0], dy: -0.24, sq: 1.05 },
    follow: { spine: [0.38, 0.7, 0], chest: [0.1, 0.3, 0], shR: [-0.8, 0, 0.95], elR: [-0.4, 0, 0], shL: [0.2, 0, 0.45], elL: [-0.5, 0, 0], hipL: [-0.9, 0, 0.08], knL: [0.95, 0, 0], hipR: [0.36, 0, -0.08], knR: [0.5, 0, 0], dy: -0.22 },
  }, {
    wind: { spine: [0.4, 0.75, 0], chest: [0.1, 0.35, 0], shR: [-0.8, 0, 0.9], elR: [-0.75, 0, 0], shL: [-0.2, 0, 0.5], elL: [-0.9, 0, 0], hipL: [-0.8, 0, 0.08], knL: [1.05, 0, 0], hipR: [0.1, 0, -0.08], knR: [0.85, 0, 0], dy: -0.26, sq: 0.93 },
    strike: { spine: [0.3, -0.4, 0], chest: [0.06, -0.25, 0], shR: [-0.85, 0, -0.65], elR: [-0.1, 0, 0], shL: [0.2, 0, 0.6], elL: [-0.6, 0, 0], hipL: [-0.7, 0, 0.08], knL: [0.85, 0, 0], hipR: [0.42, 0, -0.1], knR: [0.4, 0, 0], dy: -0.2, sq: 1.05 },
    follow: { spine: [0.2, -0.75, 0], chest: [0.04, -0.35, 0], shR: [-0.9, 0, -1.2], elR: [-0.3, 0, 0], shL: [0.15, 0, 0.5], elL: [-0.6, 0, 0], hipL: [-0.6, 0, 0.08], knL: [0.75, 0, 0], hipR: [0.38, 0, -0.1], knR: [0.35, 0, 0], dy: -0.16 },
  }),
  pound: [attackSet({
    wind: { spine: [-0.26, -0.15, 0], chest: [-0.15, 0, 0], neck: [0.05, 0, 0], shR: [-2.95, 0, -0.1], elR: [-0.9, 0, 0], shL: [-1.7, 0, 0.35], elL: [-0.5, 0, 0], hipL: [-0.35, 0, 0.04], knL: [0.3, 0, 0], hipR: [0.2, 0, -0.04], knR: [0.15, 0, 0], dy: 0.04, sq: 0.9 },
    strike: { spine: [0.7, 0.1, 0], chest: [0.25, 0, 0], shR: [-0.95, 0, 0.12], elR: [-0.05, 0, 0], shL: [0.55, 0, 0.55], elL: [-0.4, 0, 0], ...KNEEL_IN, dy: -0.36, sq: 1.08 },
    follow: { spine: [0.76, 0.1, 0], chest: [0.26, 0, 0], shR: [-0.75, 0, 0.12], elR: [-0.15, 0, 0], shL: [0.45, 0, 0.5], elL: [-0.45, 0, 0], ...KNEEL_IN, dy: -0.35 },
  })],
  leap: [attackSet({
    wind: { spine: [-0.3, 0, 0], chest: [-0.15, 0, 0], neck: [0.1, 0, 0], shR: [-2.8, 0, -0.15], elR: [-1.3, 0, 0], shL: [-1.4, 0, 0.75], elL: [-0.4, 0, 0], hipL: [-1.15, 0, 0.08], knL: [1.5, 0, 0], hipR: [0.1, 0, -0.08], knR: [1.15, 0, 0], anR: [0.5, 0, 0], dy: 0.04, sq: 0.95 },
    strike: { spine: [0.7, 0, 0], chest: [0.25, 0, 0], shR: [-0.95, 0, 0.1], elR: [-0.05, 0, 0], shL: [0.6, 0, 0.7], elL: [-0.3, 0, 0], hipL: [-1.35, 0, 0.12], knL: [1.65, 0, 0], hipR: [-0.35, 0, -0.12], knR: [1.45, 0, 0], anR: [0.4, 0, 0], dy: -0.42, sq: 1.1 },
    follow: { spine: [0.72, 0, 0], chest: [0.25, 0, 0], shR: [-0.75, 0, 0.1], elR: [-0.2, 0, 0], shL: [0.4, 0, 0.5], elL: [-0.4, 0, 0], hipL: [-1.3, 0, 0.12], knL: [1.6, 0, 0], hipR: [-0.35, 0, -0.12], knR: [1.4, 0, 0], anR: [0.4, 0, 0], dy: -0.4 },
  })],
  // ---- 채찍사슬: 팔을 크게 감았다가 손목으로 뿌린다
  lash: handSet({
    wind: { spine: [-0.05, -0.55, 0], chest: [-0.06, -0.3, 0], shR: [-2.1, 0, -1.15], elR: [-1.1, 0, 0], shL: [-0.7, 0, 0.6], elL: [-0.5, 0, 0], ...SET_BACK, dy: -0.03, sq: 0.94 },
    strike: { spine: [0.2, 0.35, 0], chest: [0.08, 0.2, 0], shR: [-1.55, 0, 0.25], elR: [-0.05, 0, 0], wrR: [0.4, 0, 0], shL: [0.45, 0, 0.75], elL: [-0.25, 0, 0], ...STEP_IN, dy: -0.07, sq: 1.05 },
    follow: { spine: [0.22, 0.65, 0], chest: [0.08, 0.3, 0], shR: [-1.05, 0, 0.8], elR: [-0.35, 0, 0], shL: [0.4, 0, 0.7], elL: [-0.3, 0, 0], ...STEP_IN, dy: -0.07 },
  }, {
    wind: { spine: [0.02, 0.6, 0], chest: [0, 0.3, 0], shR: [-2.0, 0, 0.85], elR: [-1.2, 0, 0], shL: [0.1, 0, 0.7], elL: [-0.4, 0, 0], ...SET_BACK, dy: -0.04, sq: 0.94 },
    strike: { spine: [0.16, -0.35, 0], chest: [0.06, -0.2, 0], shR: [-1.5, 0, -0.5], elR: [-0.05, 0, 0], shL: [0.35, 0, 0.8], elL: [-0.25, 0, 0], ...STEP_IN, dy: -0.07, sq: 1.05 },
    follow: { spine: [0.16, -0.6, 0], chest: [0.06, -0.3, 0], shR: [-1.1, 0, -1.2], elR: [-0.25, 0, 0], shL: [0.3, 0, 0.7], elL: [-0.3, 0, 0], ...STEP_IN, dy: -0.06 },
  }),
  whirl: [attackSet({
    wind: { spine: [-0.04, -0.3, 0], chest: [-0.05, -0.15, 0], shR: [-2.7, 0, -0.5], elR: [-0.6, 0, 0], shL: [-0.3, 0, 0.8], elL: [-0.4, 0, 0], ...SET_BACK, dy: -0.04, sq: 0.95 },
    strike: { spine: [0.04, 0.3, 0], chest: [0.02, 0.15, 0], shR: [-2.85, 0, 0.1], elR: [-0.3, 0, 0], shL: [-0.2, 0, 0.95], elL: [-0.3, 0, 0], hipL: [-0.35, 0, 0.12], knL: [0.45, 0, 0], hipR: [0.2, 0, -0.12], knR: [0.3, 0, 0], dy: -0.09, sq: 1.04 },
    follow: { spine: [0.08, 0.5, 0], chest: [0.04, 0.2, 0], shR: [-2.0, 0, 0.4], elR: [-0.6, 0, 0], shL: [0, 0, 0.8], elL: [-0.3, 0, 0], hipL: [-0.35, 0, 0.12], knL: [0.42, 0, 0], hipR: [0.2, 0, -0.12], knR: [0.28, 0, 0], dy: -0.08 },
  })],
  crack: [attackSet({
    wind: { spine: [-0.3, -0.5, 0], chest: [-0.16, -0.25, 0], shR: [-2.95, 0, -0.45], elR: [-1.5, 0, 0], shL: [-1.35, 0, 0.35], elL: [-0.2, 0, 0], hipL: [-0.45, 0, 0.05], knL: [0.25, 0, 0], hipR: [0.35, 0, -0.06], knR: [0.4, 0, 0], dy: -0.02, sq: 0.9 },
    strike: { spine: [0.45, 0.3, 0], chest: [0.15, 0.15, 0], shR: [-1.55, 0, 0.1], elR: [-0.03, 0, 0], shL: [0.6, 0, 0.6], elL: [-0.3, 0, 0], hipL: [-0.85, 0, 0.05], knL: [0.7, 0, 0], hipR: [0.6, 0, -0.06], knR: [0.12, 0, 0], dy: -0.18, sq: 1.08 },
    follow: { spine: [0.5, 0.35, 0], chest: [0.16, 0.15, 0], shR: [-1.05, 0, 0.15], elR: [-0.2, 0, 0], shL: [0.5, 0, 0.6], elL: [-0.35, 0, 0], hipL: [-0.8, 0, 0.05], knL: [0.7, 0, 0], hipR: [0.55, 0, -0.06], knR: [0.15, 0, 0], dy: -0.17 },
  })],
  cast: [attackSet({
    wind: { spine: [0, -0.7, 0], chest: [0, -0.3, 0], shR: [0.7, 0, -0.45], elR: [-0.9, 0, 0], shL: [-1.2, 0, 0.1], elL: [-0.2, 0, 0], ...SET_BACK, dy: -0.08, sq: 0.93 },
    strike: { spine: [0.3, 0.35, 0], chest: [0.1, 0.2, 0], shR: [-1.55, 0, 0.12], elR: [-0.03, 0, 0], shL: [0.5, 0, 0.5], elL: [-0.4, 0, 0], ...STEP_IN, dy: -0.12, sq: 1.05 },
    follow: { spine: [0.15, 0.1, 0], chest: [0.05, 0.05, 0], shR: [-0.9, 0, 0.1], elR: [-1.2, 0, 0], shL: [-0.6, 0, 0.1], elL: [-0.9, 0, 0], ...STEP_IN, dy: -0.1 },
  })],
};
ATK.swing[0][1] = attackSet(BACKHAND)[0]; // 한손 무기의 되받아 휘두르기: 무기를 쥔 오른손이 되돌아온다
// 선딜에 무기를 치켜드는 방향(아바타 기준: +X 왼쪽, +Y 위, +Z 앞). 없으면 판정이 시작되는 쪽을 겨눈다. 반전 동작은 좌우를 뒤집는다.
const COCK = {
  overhead: [0, 0.8, -0.6], slam: [-0.1, 0.45, -0.9], pound: [0, 0.75, -0.65], leap: [0, 0.6, -0.8], crack: [-0.2, 0.7, -0.7], smash: [-0.35, 0.85, -0.4],
  heave: [-0.75, 0.25, -0.6], sweep: [-0.8, 0.05, -0.6], lash: [-0.5, 0.6, -0.6], whirl: [-0.3, 0.9, 0.2], cross: [-0.75, 0.55, 0.1], slash: [-0.6, 0.6, 0.2],
  backhand: [-0.85, -0.15, 0.1], thrust: [0, 0.04, 1], jab: [0, 0.03, 1], pierce: [0, 0.02, 1], stab: [0, 0, 1], fang: [0, 0.02, 1], cast: [-0.3, -0.1, -0.9],
};
// Weapon carry directions in avatar space (+X left, +Y up, +Z forward), normalized at use.
const CARRY = {
  idle: [0.05, -0.72, 0.7],     // held low, tip toward the ground ahead
  ready: [0.15, 0.1, 1],        // locked on: tip toward the target
  run: [0.05, -0.55, -0.85],    // trailing behind while running
  staff: [0.1, 0.95, 0.3],      // harpoon carried upright
  guard: [0.85, 0.45, 0.3],     // across the body
  parry: [0.55, 0.75, 0.45],    // snapped up to meet the blow
  raise: [0, 0.55, -0.85],      // execution wind-up over the shoulder
  down: [0, -1, 0.12],          // plunge: point first
  plant: [0.05, -0.62, 0.78],   // driven into the ground after a plunge
};
const OFF_GUARD = [-0.8, 0.5, 0.3];
const LEAD = 0.12, LEAD_END = 0.012; // 선딜의 마지막 이만큼(초)은 이미 휘두르는 중이고, 판정이 살아나기 직전에 판정 선 위에 온다
const SPIN_COIL = 2.3;         // 한 바퀴 도는 베기: 휘두르기 전에 몸을 이만큼(rad) 감는다
const HAND_OUT = 0.4;           // 판정 동안 무기를 쥔 손은 가슴에서 판정 선을 따라 적어도 이만큼 나가 있다(m)
const PLUNGE_SINK = 0.45;       // 내리찍기: 무기 길이의 이만큼까지 땅에 박힌다
const TIP_CLEAR = 0.08;         // 들고 있는 무기 끝은 땅에서 이만큼 떠 있다(m)

const GUARD = pose({ spine: [0.14, 0.1, 0], chest: [0.05, 0, 0], neck: [0.1, 0, 0], shR: [-1.2, 0.3, 0.2], elR: [-1.35, 0, 0], wrR: [0, 0, 0.5], shL: [-1.0, 0, -0.35], elL: [-1.25, 0, 0], hipL: [-0.28, 0, 0.06], knL: [0.38, 0, 0], hipR: [0.1, 0, -0.08], knR: [0.3, 0, 0], dy: -0.08 }, STAND);
const PARRY = pose({ spine: [0.2, 0.25, 0], chest: [0.08, 0.1, 0], shR: [-1.55, 0.2, 0.35], elR: [-0.75, 0, 0], wrR: [0, 0, 0.6], shL: [-0.6, 0, -0.2], elL: [-1.0, 0, 0], hipL: [-0.35, 0, 0.06], knL: [0.42, 0, 0], hipR: [0.15, 0, -0.08], knR: [0.32, 0, 0], dy: -0.1, sq: 1.03 }, STAND);
const HIT = pose({ spine: [-0.32, 0.1, 0], chest: [-0.16, 0, 0], neck: [-0.1, 0, 0], head: [-0.12, 0, 0], shL: [-0.3, 0, 0.65], elL: [-0.5, 0, 0], shR: [-0.25, 0, -0.6], elR: [-0.6, 0, 0], hipL: [-0.2, 0, 0.05], knL: [0.3, 0, 0], hipR: [0.15, 0, -0.05], knR: [0.25, 0, 0], dy: -0.05, sq: 0.96 }, STAND);
const ROLL = pose({ spine: [0.65, 0, 0], chest: [0.35, 0, 0], neck: [0.45, 0, 0], shL: [-1.2, 0, 0.25], elL: [-1.3, 0, 0], shR: [-1.2, 0, -0.25], elR: [-1.35, 0, 0], hipL: [-1.7, 0, 0.1], knL: [2.2, 0, 0], hipR: [-1.6, 0, -0.1], knR: [2.1, 0, 0], anL: [0.4, 0, 0], anR: [0.4, 0, 0], dy: -0.38, sq: 0.95 }, STAND);
const BACKSTEP = pose({ spine: [-0.18, 0, 0], chest: [-0.06, 0, 0], neck: [0.05, 0, 0], shL: [-0.45, 0, 0.45], elL: [-0.6, 0, 0], shR: [-0.6, 0, -0.3], elR: [-0.9, 0, 0], hipL: [-0.35, 0, 0.05], knL: [0.5, 0, 0], hipR: [0.4, 0, -0.05], knR: [0.35, 0, 0], dy: -0.1 }, STAND);
const LIE_BACK = pose({ spine: [-0.05, 0, 0], neck: [-0.25, 0, 0], shL: [-0.6, 0, 0.9], elL: [-0.4, 0, 0], shR: [-0.5, 0, -1.0], elR: [-0.5, 0, 0], hipL: [-0.3, 0, 0.1], knL: [0.6, 0, 0], hipR: [-0.1, 0, -0.1], knR: [0.2, 0, 0] }, STAND);
const CROUCH_UP = pose({ spine: [0.5, 0, 0], neck: [0.2, 0, 0], shL: [-0.7, 0, 0.3], elL: [-0.6, 0, 0], shR: [-0.6, 0, -0.3], elR: [-0.9, 0, 0], hipL: [-1.3, 0, 0.1], knL: [1.9, 0, 0], hipR: [-0.6, 0, -0.1], knR: [1.4, 0, 0], dy: -0.42 }, STAND);
const KNEEL = pose({ spine: [0.42, 0, 0], chest: [0.15, 0, 0], neck: [0.5, 0, 0], shL: [0.05, 0, 0.12], elL: [-0.1, 0, 0], shR: [0.05, 0, -0.12], elR: [-0.2, 0, 0], hipL: [-0.15, 0, 0.05], knL: [1.75, 0, 0], hipR: [-0.25, 0, -0.05], knR: [1.8, 0, 0], anL: [0.5, 0, 0], anR: [0.5, 0, 0], dy: -0.45 }, STAND);
const LIE_FRONT = pose({ spine: [0.05, 0, 0], neck: [-0.3, 0.5, 0], shL: [-2.6, 0, 0.3], elL: [-0.3, 0, 0], shR: [-0.4, 0, -0.5], elR: [-0.3, 0, 0], hipL: [0.1, 0, 0.12], knL: [0.25, 0, 0], hipR: [0.05, 0, -0.1], knR: [0.4, 0, 0] }, STAND);
const FLASK = pose({ spine: [0.02, 0, 0], neck: [-0.12, 0, 0], head: [-0.15, 0, 0], shL: [-1.3, 0, -0.5], elL: [-2.15, 0, 0], wrL: [0.3, 0, 0] }, STAND);
const AIR = pose({ spine: [0.1, 0, 0], neck: [0.05, 0, 0], shL: [-0.6, 0, 0.55], elL: [-0.7, 0, 0], shR: [-0.7, 0, -0.5], elR: [-0.9, 0, 0], hipL: [-0.65, 0, 0.05], knL: [0.95, 0, 0], hipR: [-0.12, 0, -0.05], knR: [0.35, 0, 0], anL: [0.3, 0, 0] }, STAND);
const GLIDE = pose({ spine: [0, 0, 0], chest: [-0.05, 0, 0], neck: [-0.95, 0, 0], head: [-0.15, 0, 0], shL: [-0.25, 0, 1.45], elL: [-0.1, 0, 0], wrL: [0, 0, 0.1], shR: [-0.25, 0, -1.45], elR: [-0.1, 0, 0], wrR: [0, 0, -0.1], hipL: [0.05, 0, 0.14], knL: [0.15, 0, 0], hipR: [0.05, 0, -0.14], knR: [0.15, 0, 0], anL: [0.5, 0, 0], anR: [0.5, 0, 0] }, STAND);
const SWIM = pose({ spine: [-0.1, 0, 0], neck: [-0.95, 0, 0], head: [-0.1, 0, 0], hipL: [0, 0, 0.05], hipR: [0, 0, -0.05], knL: [0.2, 0, 0], knR: [0.2, 0, 0], anL: [0.6, 0, 0], anR: [0.6, 0, 0] }, STAND);

// ---- 내리찍기(player.plunge): 접기 → 낙하 → 착지
const PLUNGE_FOLD = pose({ spine: [-0.15, 0, 0], chest: [-0.12, 0, 0], neck: [0.15, 0, 0], shR: [-2.75, 0, -0.1], elR: [-1.2, 0, 0], shL: [-2.5, 0, 0.1], elL: [-1.2, 0, 0], hipL: [-1.35, 0, 0.08], knL: [1.9, 0, 0], hipR: [-0.9, 0, -0.08], knR: [1.8, 0, 0], anL: [0.4, 0, 0], anR: [0.5, 0, 0], sq: 0.94 }, STAND);
const PLUNGE_DROP = pose({ spine: [0.35, 0, 0], chest: [0.15, 0, 0], neck: [0.25, 0, 0], shR: [-1.05, 0, 0.3], elR: [-0.75, 0, 0], shL: [-1.05, 0, -0.3], elL: [-0.75, 0, 0], hipL: [-0.95, 0, 0.1], knL: [1.7, 0, 0], hipR: [-0.15, 0, -0.1], knR: [1.5, 0, 0], anL: [0.5, 0, 0], anR: [0.6, 0, 0], sq: 1.06 }, STAND);
const PLUNGE_LAND = pose({ spine: [0.72, 0, 0], chest: [0.22, 0, 0], neck: [0.05, 0, 0], shR: [-0.95, 0, 0.12], elR: [-0.3, 0, 0], shL: [0.35, 0, 0.75], elL: [-0.35, 0, 0], hipL: [-1.45, 0, 0.14], knL: [1.8, 0, 0], hipR: [-0.35, 0, -0.14], knR: [1.6, 0, 0], anR: [0.4, 0, 0], dy: -0.46, sq: 0.92 }, STAND);

// ---- 무기별 서 있는 자세. stand/ready(조준 고정)/run(달릴 때 섞는다), armL·armR: 걸을 때 팔이 흔들리는 정도,
// dirs: 무기 방향(avatar 기준), off: 왼손 칼 방향, grip: 왼손이 잡는 자루 위치(잡은 곳에서 무기 방향으로 m, 두손 무기), hold: 그 자세에서도 왼손이 자루를 잡는가
const LANCE_READY = pose({ spine: [0.14, -0.5, 0], chest: [0.02, -0.15, 0], neck: [0.1, 0.55, 0], shR: [0.5, 0, -0.3], elR: [-1.5, 0, 0], shL: [-1.05, 0, 0], elL: [-0.5, 0, 0], hipL: [-0.5, 0, 0.08], knL: [0.5, 0, 0], hipR: [0.32, 0, -0.1], knR: [0.4, 0, 0], dy: -0.11 }, STAND);
const HEFT_READY = pose({ spine: [0.16, -0.3, 0], neck: [0.1, 0.25, 0], shR: [-0.5, 0, 0.1], elR: [-0.95, 0, 0], shL: [-0.7, 0, -0.35], elL: [-0.95, 0, 0], hipL: [-0.4, 0, 0.12], knL: [0.5, 0, 0], hipR: [0.2, 0, -0.14], knR: [0.42, 0, 0], dy: -0.1 }, STAND);
const STANCE = {
  plain: { stand: STAND, ready: READY, armL: 1, armR: 0.45, dirs: { idle: CARRY.idle, walk: CARRY.idle, run: CARRY.run, ready: CARRY.ready } },
  staff: { stand: STAND, ready: LANCE_READY, armL: 1, armR: 0.3, grip: 0.55, dirs: { idle: CARRY.staff, walk: CARRY.staff, run: [-0.08, 0.38, -0.92], ready: [0.16, 0.12, 0.98] }, holdReady: true },
  haft: {
    stand: pose({ shR: [-0.1, 0, -0.16], elR: [-0.5, 0, 0], hipL: [-0.08, 0, 0.06], hipR: [0.02, 0, -0.06] }, STAND), ready: HEFT_READY, armL: 0.9, armR: 0.35, grip: 0.42,
    dirs: { idle: [-0.12, -0.74, 0.66], walk: [-0.1, -0.7, 0.7], run: CARRY.run, ready: [0.2, 0.35, 0.92] }, holdReady: true,
  },
  dual: {
    stand: pose({ spine: [0.12, 0, 0], neck: [0.13, 0, 0], shL: [-0.3, 0, 0.34], elL: [-1.05, 0, 0], shR: [-0.3, 0, -0.34], elR: [-1.05, 0, 0], hipL: [-0.2, 0, 0.09], knL: [0.3, 0, 0], hipR: [0.05, 0, -0.09], knR: [0.22, 0, 0], dy: -0.04 }, STAND),
    ready: pose({ spine: [0.24, -0.15, 0], neck: [0.03, 0.1, 0], shL: [-1.0, 0, 0.12], elL: [-1.15, 0, 0], shR: [-0.55, 0, -0.35], elR: [-1.35, 0, 0], hipL: [-0.42, 0, 0.1], knL: [0.55, 0, 0], hipR: [0.15, 0, -0.12], knR: [0.42, 0, 0], dy: -0.11 }, STAND),
    run: pose({ spine: [0.22, 0, 0], neck: [0.02, 0, 0], shL: [0.75, 0, 0.42], elL: [-0.3, 0, 0], shR: [0.75, 0, -0.42], elR: [-0.3, 0, 0] }, STAND),
    armL: 0.35, armR: 0.35, dirs: { idle: [-0.22, -0.32, 0.92], walk: [-0.22, -0.3, 0.92], run: [-0.3, -0.12, -0.94], ready: [-0.05, 0.6, 0.8] },
    off: { idle: [0.22, -0.32, 0.92], walk: [0.22, -0.3, 0.92], run: [0.3, -0.12, -0.94], ready: [-0.25, 0.45, 0.85] },
  },
  lance: {
    stand: pose({ spine: [0.05, -0.28, 0], neck: [0.2, 0.22, 0], shR: [0.3, 0, -0.22], elR: [-1.3, 0, 0], shL: [-0.85, 0, -0.1], elL: [-0.7, 0, 0], hipL: [-0.18, 0, 0.06], knL: [0.2, 0, 0], hipR: [0.12, 0, -0.08], knR: [0.14, 0, 0], dy: -0.02 }, STAND),
    ready: LANCE_READY,
    armL: 0.12, armR: 0.12, grip: 0.62, hold: true, dirs: { idle: [0.16, 0.36, 0.92], walk: [0.14, 0.3, 0.94], run: [0.12, 0.16, 0.98], ready: [0.05, 0.05, 1] }, holdReady: true,
  },
  heft: {
    stand: pose({ spine: [-0.02, 0.12, -0.03], neck: [0.2, -0.08, 0.03], shR: [-0.5, 0, -0.1], elR: [-2.15, 0, 0], shL: [0.02, 0, 0.16], elL: [-0.3, 0, 0], hipL: [-0.12, 0, 0.09], knL: [0.14, 0, 0], hipR: [0.03, 0, -0.08], knR: [0.05, 0, 0], dy: -0.01 }, STAND),
    ready: HEFT_READY,
    armL: 1, armR: 0.06, grip: -0.2, dirs: { idle: [-0.2, 0.5, -0.84], walk: [-0.2, 0.5, -0.84], run: [-0.16, 0.42, -0.89], ready: [-0.3, 0.3, 0.9] }, holdReady: true,
  },
  smash: {
    stand: pose({ spine: [0.02, -0.08, -0.02], shR: [-0.3, 0, -0.3], elR: [-1.45, 0, 0], shL: [0, 0, 0.18], elL: [-0.35, 0, 0], hipL: [-0.1, 0, 0.1], knL: [0.12, 0, 0], hipR: [0.03, 0, -0.1], knR: [0.12, 0, 0], dy: -0.01 }, STAND),
    ready: pose({ spine: [0.1, -0.35, 0], neck: [0.1, 0.3, 0], shR: [-1.0, 0, -0.65], elR: [-1.75, 0, 0], shL: [-0.85, 0, 0.1], elL: [-0.8, 0, 0], hipL: [-0.35, 0, 0.1], knL: [0.42, 0, 0], hipR: [0.15, 0, -0.12], knR: [0.36, 0, 0], dy: -0.08 }, STAND),
    run: pose({ shR: [-0.7, 0, -0.35], elR: [-2.0, 0, 0] }, STAND),
    armL: 1, armR: 0.15, dirs: { idle: [-0.28, 0.86, 0.42], walk: [-0.26, 0.88, 0.4], run: [-0.2, 0.62, -0.76], ready: [-0.15, 0.85, -0.5] },
  },
  whip: {
    stand: pose({ spine: [0, 0.06, 0], shR: [-0.18, 0, -0.3], elR: [-0.95, 0, 0], wrR: [0, 0, 0], shL: [0.05, 0, 0.14], elL: [-0.25, 0, 0], hipL: [-0.04, 0, 0.05], hipR: [0, 0, -0.07], knR: [0.12, 0, 0] }, STAND),
    ready: pose({ spine: [0.08, -0.2, 0], neck: [0.14, 0.15, 0], shR: [-0.35, 0, -0.75], elR: [-1.25, 0, 0], shL: [-0.7, 0, 0.35], elL: [-0.6, 0, 0], hipL: [-0.3, 0, 0.08], knL: [0.34, 0, 0], hipR: [0.14, 0, -0.1], knR: [0.28, 0, 0], dy: -0.06 }, STAND),
    armL: 0.9, armR: 0.25, dirs: { idle: [-0.15, 0.5, 0.85], walk: [-0.15, 0.45, 0.88], run: [-0.3, 0.55, 0.78], ready: [-0.35, 0.75, 0.55] },
  },
};
/** 자세 이름(tools/moveset.check.mjs가 무기 자료와 맞춰 본다). */
export const ATTACK_POSES = Object.keys(ATK), STANCE_NAMES = Object.keys(STANCE);
const DUAL_GUARD = pose({ spine: [0.2, 0, 0], chest: [0.05, 0, 0], neck: [0.06, 0, 0], shR: [-1.35, 0, 0.35], elR: [-1.2, 0, 0], shL: [-1.35, 0, -0.35], elL: [-1.2, 0, 0], hipL: [-0.34, 0, 0.08], knL: [0.45, 0, 0], hipR: [0.12, 0, -0.1], knR: [0.36, 0, 0], dy: -0.1 }, STAND);
const WHIP_GUARD = pose({ spine: [0.1, 0, 0], neck: [0.1, 0, 0], shR: [-1.5, 0, -0.35], elR: [-0.75, 0, 0], shL: [-1.5, 0, 0.35], elL: [-0.75, 0, 0], hipL: [-0.28, 0, 0.06], knL: [0.38, 0, 0], hipR: [0.1, 0, -0.08], knR: [0.3, 0, 0], dy: -0.08 }, STAND);
const R_ARM = [J.shR, J.elR, J.wrR];

// ------------------------------------------------------------------ shader patch (fresnel sheen + per-material darkening)
const SHEEN_COL = new THREE.Color('#e8d7a8'); // used raw (output space)
const DARK_COL = new THREE.Color('#1c1a1a');
function patchBodyMaterial(mat, uSheen, uDark) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSheen = uSheen;
    sh.uniforms.uDark = uDark;
    sh.uniforms.uDarkCol = { value: DARK_COL };
    sh.uniforms.uSheenCol = { value: new THREE.Vector3(SHEEN_COL.r, SHEEN_COL.g, SHEEN_COL.b) };
    sh.fragmentShader = 'uniform float uSheen;\nuniform float uDark;\nuniform vec3 uDarkCol;\nuniform vec3 uSheenCol;\n' + sh.fragmentShader
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tdiffuseColor.rgb = mix(diffuseColor.rgb, uDarkCol, uDark);')
      .replace('#include <dithering_fragment>', '\tfloat wfFr = pow(1.0 - clamp(abs(dot(normal, normalize(vViewPosition))), 0.0, 1.0), 2.5);\n\tgl_FragColor.rgb += uSheenCol * wfFr * uSheen;\n#include <dithering_fragment>');
  };
  mat.customProgramCacheKey = () => 'wf-avatar-body';
  return patchCharacter(mat, { rim: 1.25, key: 'av' }); // 인물 보조광·테두리(world/restore.js)
}

// ------------------------------------------------------------------ scar atlas (8 kinds, 32x32 cells)
function scarAtlas() {
  if (typeof document === 'undefined') return null;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 32;
  const c = cv.getContext('2d');
  c.clearRect(0, 0, 256, 32);
  const line = (pts, w) => {
    c.lineCap = 'round';
    c.strokeStyle = 'rgba(150,112,98,0.55)'; c.lineWidth = w + 2; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
    c.strokeStyle = 'rgba(66,30,26,0.95)'; c.lineWidth = w; c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke();
  };
  const cells = [
    (o) => line([[o + 6, 8], [o + 26, 24]], 2.2),
    (o) => { line([[o + 5, 10], [o + 27, 14]], 1.8); line([[o + 6, 18], [o + 26, 22]], 1.6); },
    (o) => { line([[o + 8, 6], [o + 24, 26]], 2); line([[o + 24, 8], [o + 9, 24]], 1.6); },
    (o) => { for (let i = 0; i < 3; i++) line([[o + 8 + i * 6, 5], [o + 12 + i * 6, 27]], 1.5); },
    (o) => line([[o + 4, 20], [o + 12, 12], [o + 20, 16], [o + 28, 8]], 1.8),
    (o) => { line([[o + 6, 16], [o + 26, 16]], 2.4); for (let i = 0; i < 4; i++) line([[o + 9 + i * 5, 12], [o + 9 + i * 5, 20]], 1); },
    (o) => line([[o + 16, 4], [o + 13, 14], [o + 18, 20], [o + 15, 28]], 2),
    (o) => { line([[o + 5, 24], [o + 27, 6]], 1.4); line([[o + 10, 27], [o + 28, 13]], 1.2); },
  ];
  cells.forEach((f, i) => f(i * 32));
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
// bone, position, outward normal
const SCAR_SPOTS = [
  ['elR', [-0.047, -0.12, 0], [-1, 0, 0]],
  ['elL', [0.047, -0.1, 0], [1, 0, 0]],
  ['head', [0.083, 0.085, 0.07], [0.75, 0, 0.66]],
  ['shR', [-0.056, -0.13, 0.01], [-1, 0, 0]],
  ['head', [0.02, 0.165, 0.1], [0.1, 0.35, 0.93]],
  ['shL', [0.056, -0.15, 0.01], [1, 0, 0]],
  ['elR', [0, -0.15, 0.044], [0, 0, 1]],
  ['head', [-0.083, 0.08, 0.07], [-0.75, 0, 0.66]],
];

// temps
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _qId = new THREE.Quaternion();
const _mInv = new THREE.Matrix4();
const Y_AXIS = new THREE.Vector3(0, 1, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);

export class Avatar {
  constructor(scene) {
    this.scene = scene;
    this.root = new THREE.Group();
    this.root.name = 'avatar';
    scene.add(this.root);
    // tilt: whole-body rotations (roll, knockdown, glide, swim, death) about a variable pivot height
    this.tilt = new THREE.Group();
    this.root.add(this.tilt);
    this.content = new THREE.Group();
    this.tilt.add(this.content);
    this.rider = this.content; // legacy alias
    this.pivotH = 0.9;

    this.palette = DEFAULT_PALETTE.map((h) => new THREE.Color(h));
    this.uSheen = { value: 0 };
    this.bodyMat = patchBodyMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), this.uSheen, { value: 0 });
    this.armDark = [{ value: 0 }, { value: 0 }, { value: 0 }]; // upper, fore, hand
    this.armMats = this.armDark.map((u) => patchBodyMaterial(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), this.uSheen, u));
    this._meshes = []; // { mesh, roles }

    this._buildSkeleton();
    this._buildMembrane();

    // legacy fields (old board/scarf API). Board is gone; the scarf is an empty group kept for game.js.
    this.board = new THREE.Group(); this.board.visible = false; this.content.add(this.board);
    this.boardMat = new THREE.MeshLambertMaterial({ color: '#3a3733' });
    this.boardStripe = new THREE.MeshLambertMaterial({ color: '#3a3733' });
    this.scarf = new THREE.Group(); this.scarf.name = 'avatar-scarf';
    scene.add(this.scarf);
    this.sail = this.membrane; this.sailOpen = 0;

    // shadows
    const shGeo = new THREE.CircleGeometry(0.55, 14);
    this.blob = new THREE.Mesh(shGeo, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.3, depthWrite: false }));
    this.blob.rotation.x = -Math.PI / 2; this.blob.renderOrder = 1;
    scene.add(this.blob);
    this.blob2 = new THREE.Mesh(shGeo, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }));
    this.blob2.rotation.x = -Math.PI / 2; this.blob2.visible = false; this.blob2.renderOrder = 1;
    scene.add(this.blob2);
    this._b2 = new THREE.Vector3(); this._b2Init = false;

    this.root.traverse((o) => { if (o.isMesh) o.castShadow = true; });

    // animation state
    this._cur = new Float32Array(STAND); this._tgt = new Float32Array(PL); this._tmp = new Float32Array(PL); this._tmp2 = new Float32Array(PL);
    this.t = 0; this.phase = 0; this._tiltX = 0; this._tiltZ = 0; this._lift = 0;
    this._mutT = 0; this.sugar = 0; this._scarN = 0; this._scars = [];
    this._darkK = 0; this._sheenK = 0;
    this._lantVel = 0; this._lantAng = 0; this._lantVelZ = 0; this._lantAngZ = 0; this._prevVel = new THREE.Vector3();
    this._aimR = { w: 0, dir: new THREE.Vector3(0, -1, 0), init: false }; this._aimL = { w: 0, dir: new THREE.Vector3(0, -1, 0), init: false };
    this._S = STANCE.plain; this._gripK = 0; this._stabK = 0; this._hop = 0; this._spin = 0; this._shiftR = new THREE.Vector3(); this._shiftL = new THREE.Vector3(); this._plDir = [0, 1, 0]; this._cock = null; this._atkSet = null; this._mir = { mirror: false };
    this.recolor();
  }

  // ---------------------------------------------------------------- build
  _bone(name, parent, x, y, z) { const b = new THREE.Group(); b.name = 'av-' + name; b.position.set(x, y, z); parent.add(b); return b; }

  _mesh(bone, parts, mat) {
    const { geometry, roles } = mergeParts(parts);
    const m = new THREE.Mesh(geometry, mat || this.bodyMat);
    bone.add(m);
    this._meshes.push({ mesh: m, roles });
    return m;
  }

  _buildSkeleton() {
    const R = ROLE, P = this.palette;
    const cyl = (rt, rb, h, seg = 6) => new THREE.CylinderGeometry(rt, rb, h, seg);
    const box = (x, y, z) => new THREE.BoxGeometry(x, y, z);
    const part = (geo, role, pos, rot, scl) => ({ geo, role, color: P[role], m: xform(pos, rot, scl) });
    const B = this.bones = [];
    const c = this.content;
    const pelvis = this._bone('pelvis', c, 0, 0.96, 0);
    const spine = this._bone('spine', pelvis, 0, 0.1, 0);
    const chest = this._bone('chest', spine, 0, 0.2, 0);
    const neck = this._bone('neck', chest, 0, 0.27, -0.005);
    const head = this._bone('head', neck, 0, 0.07, 0.005);
    const shL = this._bone('shL', chest, 0.19, 0.2, -0.01), elL = this._bone('elL', shL, 0, -0.28, 0), wrL = this._bone('wrL', elL, 0, -0.25, 0);
    const shR = this._bone('shR', chest, -0.19, 0.2, -0.01), elR = this._bone('elR', shR, 0, -0.28, 0), wrR = this._bone('wrR', elR, 0, -0.25, 0);
    const hipL = this._bone('hipL', pelvis, 0.095, -0.05, 0), knL = this._bone('knL', hipL, 0, -0.43, 0), anL = this._bone('anL', knL, 0, -0.42, 0);
    const hipR = this._bone('hipR', pelvis, -0.095, -0.05, 0), knR = this._bone('knR', hipR, 0, -0.43, 0), anR = this._bone('anR', knR, 0, -0.42, 0);
    B.push(pelvis, spine, chest, neck, head, shL, elL, wrL, shR, elR, wrR, hipL, knL, anL, hipR, knR, anR);
    this.pelvis = pelvis; this.chest = chest; this.head = head; this.body = chest;

    // pelvis: pants seat, jacket hem, belt, lantern hook
    this._mesh(pelvis, [
      part(cyl(0.15, 0.155, 0.16), R.pants, [0, -0.03, 0], null, [1, 1, 0.74]),
      part(cyl(0.168, 0.178, 0.12), R.jacket, [0, 0.06, 0], null, [1, 1, 0.76]),
      part(cyl(0.16, 0.16, 0.035), R.belt, [0, -0.012, 0], null, [1, 1, 0.75]),
      part(box(0.03, 0.06, 0.02), R.metal, [0.15, -0.035, 0.07]),
      part(box(0.05, 0.04, 0.012), R.metal, [0, -0.012, 0.122]),
    ]);
    // spine: lower torso
    this._mesh(spine, [part(cyl(0.172, 0.165, 0.21), R.jacket, [0, 0.1, 0], null, [1, 1, 0.72])]);
    // chest: upper torso, collar, lanyard with ID card (the one modern detail), zipper line
    this._mesh(chest, [
      part(cyl(0.2, 0.172, 0.27), R.jacket, [0, 0.13, 0], null, [1, 1, 0.68]),
      part(cyl(0.085, 0.12, 0.07), R.strap, [0, 0.27, -0.005], null, [1, 1, 0.9]),
      part(box(0.012, 0.012, 0.25), R.jacketDark, [0, 0.12, 0.13], [Math.PI / 2, 0, 0], [1, 1, 1]),
      part(box(0.01, 0.2, 0.008), R.strap, [0.045, 0.17, 0.128], [0, 0, -0.32]),
      part(box(0.01, 0.2, 0.008), R.strap, [-0.045, 0.17, 0.128], [0, 0, 0.32]),
      part(box(0.055, 0.075, 0.007), R.card, [0, 0.055, 0.135]),
    ]);
    this._mesh(neck, [part(cyl(0.048, 0.055, 0.09, 5), R.skin, [0, 0.03, 0])]);
    // head: face, hair (bowed by default via neck pose), nose
    this._mesh(head, [
      part(new THREE.DodecahedronGeometry(0.112, 0), R.skin, [0, 0.11, 0.008], null, [0.9, 1.1, 1.0]),
      part(new THREE.DodecahedronGeometry(0.118, 0), R.hair, [0, 0.155, -0.024], [0.2, 0, 0], [0.98, 0.82, 1.0]),
      part(box(0.03, 0.04, 0.03), R.skin, [0, 0.095, 0.112]),
    ]);
    this.cap = new THREE.Group(); this.cap.position.set(0, 0.22, 0); head.add(this.cap);
    // arms (left arm meshes use their own materials for the sugar >= 90 mutation)
    const upper = (side) => [
      part(new THREE.IcosahedronGeometry(0.068, 0), R.jacket, [0, -0.01, 0]),
      part(cyl(0.058, 0.048, 0.28, 6), R.jacket, [0, -0.14, 0]),
    ];
    const fore = () => [
      part(cyl(0.048, 0.041, 0.25, 6), R.jacket, [0, -0.12, 0]),
      part(cyl(0.046, 0.046, 0.035, 6), R.strap, [0, -0.232, 0]),
    ];
    const hand = (side) => [
      part(box(0.068, 0.09, 0.046), R.skin, [0, -0.05, 0.006]),
      part(box(0.024, 0.05, 0.03), R.skin, [side * 0.042, -0.035, 0.026], [0, 0, side * 0.4]),
    ];
    this._mesh(shL, upper(1), this.armMats[0]); this._mesh(elL, fore(), this.armMats[1]); this._mesh(wrL, hand(1), this.armMats[2]);
    this._mesh(shR, upper(-1)); this._mesh(elR, fore()); this._mesh(wrR, hand(-1));
    // legs
    const thigh = () => [part(cyl(0.078, 0.06, 0.43, 6), R.pants, [0, -0.215, 0])];
    const shin = () => [part(cyl(0.058, 0.047, 0.42, 6), R.pants, [0, -0.21, 0]), part(cyl(0.06, 0.06, 0.07, 6), R.boots, [0, -0.39, 0])];
    const foot = () => [part(box(0.1, 0.07, 0.24), R.boots, [0, -0.025, 0.045]), part(box(0.104, 0.018, 0.25), R.jacketDark, [0, -0.055, 0.045])];
    this._mesh(hipL, thigh()); this._mesh(knL, shin()); this._mesh(anL, foot());
    this._mesh(hipR, thigh()); this._mesh(knR, shin()); this._mesh(anR, foot());

    // sockets
    this.handSocket = new THREE.Group(); this.handSocket.name = 'handSocket';
    this.handSocket.position.set(0, -0.065, 0.012); this.handSocket.rotation.x = Math.PI / 2;
    wrR.add(this.handSocket);
    this._socketRest = this.handSocket.quaternion.clone();
    this.offHandSocket = new THREE.Group(); this.offHandSocket.name = 'offHandSocket';
    this.offHandSocket.position.set(0, -0.065, 0.012); this.offHandSocket.rotation.x = Math.PI / 2;
    wrL.add(this.offHandSocket);
    this.lanternSocket = new THREE.Group(); this.lanternSocket.name = 'lanternSocket';
    this.lanternSocket.position.set(0.155, -0.07, 0.075);
    pelvis.add(this.lanternSocket);
    // 낡은 휴대등 hanging from the belt hook (lantern.js hides its own fallback mesh when this socket exists)
    const lf = mergeParts([
      { geo: new THREE.CylinderGeometry(0.004, 0.004, 0.06, 4), color: '#3a342e', m: xform([0, -0.03, 0]) },
      { geo: new THREE.BoxGeometry(0.1, 0.018, 0.1), color: '#2f2b27', m: xform([0, -0.065, 0]) },
      { geo: new THREE.BoxGeometry(0.1, 0.018, 0.1), color: '#2f2b27', m: xform([0, -0.215, 0]) },
      ...[[-0.044, -0.044], [0.044, -0.044], [-0.044, 0.044], [0.044, 0.044]].map(([x, z]) => ({ geo: new THREE.BoxGeometry(0.012, 0.14, 0.012), color: '#2f2b27', m: xform([x, -0.14, z]) })),
    ]);
    this.lanternFrame = new THREE.Mesh(lf.geometry, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.lanternCoreMat = new THREE.MeshBasicMaterial({ color: '#3b3128' });
    this.lanternCore = new THREE.Mesh(new THREE.BoxGeometry(0.064, 0.11, 0.064), this.lanternCoreMat);
    this.lanternCore.position.set(0, -0.14, 0);
    this.lanternMesh = new THREE.Group(); this.lanternMesh.name = 'avatar-lantern';
    this.lanternMesh.add(this.lanternFrame, this.lanternCore);
    this.lanternSocket.add(this.lanternMesh);
    this.lanternOn = false;
    // salt flask shown only while drinking
    const fl = mergeParts([
      { geo: new THREE.CylinderGeometry(0.032, 0.036, 0.1, 6), color: '#6f7468', m: xform([0, 0.0, 0]) },
      { geo: new THREE.CylinderGeometry(0.014, 0.018, 0.04, 5), color: '#3a2f26', m: xform([0, 0.07, 0]) },
    ]);
    this.flask = new THREE.Mesh(fl.geometry, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.flask.position.set(0, -0.02, 0.06); this.flask.rotation.x = -Math.PI / 2;
    this.flask.visible = false;
    this.offHandSocket.add(this.flask);
  }

  _buildMembrane() {
    // 10 points: 0 neckBack, 1 shL, 2 wrL, 3 shR, 4 wrR, 5 hipL, 6 anL, 7 hipR, 8 anR, 9 pelvisBack
    const idx = [0, 1, 9, 0, 9, 3, 1, 2, 5, 2, 6, 5, 3, 7, 4, 4, 7, 8, 1, 5, 9, 3, 9, 7, 5, 6, 9, 9, 6, 8, 9, 8, 7];
    const g = new THREE.BufferGeometry();
    this._memPos = new Float32Array(10 * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this._memPos, 3));
    g.setIndex(idx);
    this.membraneMat = patchCharacter(new THREE.MeshLambertMaterial({ color: '#4b6f7c', side: THREE.DoubleSide, flatShading: true }), { rim: 1.25, key: 'mem' }); // 등에 접힌 활공막: 검은 덩어리로 보이지 않게 옷과 같은 계열
    this.membrane = new THREE.Mesh(g, this.membraneMat);
    this.membrane.frustumCulled = false;
    this.membrane.visible = false;
    this.content.add(this.membrane);
    this.memOpen = 0;
    // folded positions (chest-local) and the bones they spread to when open
    this._memFold = [[0, 0.24, -0.13], [0.2, 0.19, -0.14], [0.25, -0.28, -0.17], [-0.2, 0.19, -0.14], [-0.25, -0.28, -0.17], [0.19, -0.42, -0.16], [0.2, -0.72, -0.19], [-0.19, -0.42, -0.16], [-0.2, -0.72, -0.19], [0, -0.48, -0.17]];
    this._memBones = ['neck', 'shL', 'wrL', 'shR', 'wrR', 'hipL', 'anL', 'hipR', 'anR', 'pelvis'];
    this._memOff = [[0, 0, -0.08], [0, 0, -0.06], [0, -0.05, 0], [0, 0, -0.06], [0, -0.05, 0], [0, 0, -0.07], [0, 0, -0.05], [0, 0, -0.07], [0, 0, -0.05], [0, -0.04, -0.1]];
  }

  /** Re-write vertex colors from the palette (role per vertex). */
  recolor() {
    for (const { mesh, roles } of this._meshes) {
      const col = mesh.geometry.attributes.color;
      for (let i = 0; i < roles.length; i++) { const c = this.palette[roles[i]]; col.setXYZ(i, c.r, c.g, c.b); }
      col.needsUpdate = true;
    }
  }

  setColors({ scarf, cloth, pants, skin, hair, board, stripe } = {}) {
    if (cloth) {
      const c = mutedColor(cloth, 0.3);
      this.palette[ROLE.jacket].copy(c);
      this.palette[ROLE.jacketDark].copy(c).multiplyScalar(0.68);
    }
    if (scarf) this.palette[ROLE.strap].copy(mutedColor(scarf, 0.25));
    if (pants) this.palette[ROLE.pants].copy(mutedColor(pants, 0.2));
    if (skin) this.palette[ROLE.skin].set(skin);
    if (hair) this.palette[ROLE.hair].copy(mutedColor(hair, 0.25));
    if (board) this.boardMat.color.set(board);
    if (stripe) this.boardStripe.color.set(stripe);
    this.recolor();
  }

  /** Belt lantern glass glow (lantern.js calls this; update() also follows player.lantern). */
  setLantern(on) {
    this.lanternOn = !!on;
    this.lanternCoreMat?.color.set(this.lanternOn ? '#ffb070' : '#3b3128');
  }

  // ---------------------------------------------------------------- per frame
  update(dt, p, groundY) {
    this.t += dt;
    const st = p.state;
    if (p.lantern !== undefined && !!p.lantern !== this.lanternOn) this.setLantern(p.lantern);
    // 손에 든 무기도 인물 보조광을 받는다(무기 재질은 weaponFx가 만든다. 한 번만 덧씌운다)
    if (!this._wpnLit) { const wm = p.game?.sys?.weaponFx?.weaponMat; if (wm) { this._wpnLit = true; if (!wm.userData.charLit) { wm.userData.charLit = true; patchCharacter(wm, { fill: 1.5, rim: 1.6, key: 'wpn' }); } } }
    this.root.position.copy(p.pos);
    this.root.rotation.set(0, p.yaw + this._spinYaw(p, dt), 0);
    if ((this._mutT -= dt) <= 0) { this._mutT = 0.5; this._readMutations(p); }

    const T = this._tgt;
    const Wd = WEAPONS[p.weaponId], S = this._S = STANCE[Wd?.stance] || STANCE.plain, dual = Wd?.hand === 'dual';
    this._hop = 0;
    T.set(S.stand);
    let rate = 12, tiltX = 0, tiltZ = 0, pivot = 0.9, lift = 0, direct = false, aim = 0, memTarget = 0;
    const hpK = p.hpMax > 0 ? p.hp / p.hpMax : 1;
    const limp = st === 'dead' ? 0 : clamp((0.3 - hpK) / 0.3, 0, 1);
    this.flask.visible = st === 'flask';

    switch (st) {
      case 'move': this._locomotion(T, p, dt, limp); break;
      case 'attack': aim = this._attackPose(T, p); rate = 38; break;
      case 'guard': {
        const G = dual ? DUAL_GUARD : S === STANCE.whip ? WHIP_GUARD : GUARD;
        T.set(G);
        if (p.parryT > 0) { lerpPose(T, G, PARRY, clamp(p.parryT / 0.14, 0, 1)); rate = 40; } else rate = 22;
        if (p.speed > 0.3) this._legCycle(T, p, dt, 0.5, limp);
        break;
      }
      case 'dodge': {
        const d = p.dodge;
        const k = d ? clamp(d.t / d.dur, 0, 1) : 1;
        if (d && d.back && p.lockTarget) {
          lerpPose(T, STAND, BACKSTEP, Math.sin(Math.PI * clamp(k * 1.1, 0, 1)));
          rate = 30;
        } else {
          lerpPose(T, STAND, ROLL, Math.sin(Math.PI * clamp(k * 1.05, 0, 1)) ** 0.6);
          tiltX = TAU * easeInOut(clamp((k - 0.04) / 0.82, 0, 1));
          pivot = 0.5; direct = true; rate = 40;
        }
        break;
      }
      case 'hitstun': {
        const t = p.stateT;
        const env = t < 0.06 ? t / 0.06 : Math.max(0, 1 - (t - 0.06) / 0.45);
        lerpPose(T, STAND, HIT, env); rate = 30;
        break;
      }
      case 'knockdown': {
        const t = p.stateT, rem = Math.max(0, p.stunT ?? 0);
        pivot = 0.02;
        if (rem < 0.4) {
          const k = 1 - rem / 0.4;
          lerpPose(T, LIE_BACK, CROUCH_UP, smooth(k));
          tiltX = -1.45 * (1 - easeOut(k)); lift = 0.13 * (1 - k);
        } else {
          T.set(LIE_BACK);
          tiltX = -1.45 * easeOut(t / 0.28); lift = 0.13 * smooth(t / 0.28);
        }
        direct = true; rate = 20;
        break;
      }
      case 'flask': {
        const k = clamp(p.stateT / 0.18, 0, 1) * clamp((p.flaskT ?? 0.2) / 0.15, 0, 1);
        lerpPose(T, STAND, FLASK, smooth(k));
        for (const j of R_ARM) for (let i = 0; i < 3; i++) T[j * 3 + i] = S.stand[j * 3 + i]; // 무기를 든 손은 하던 자세 그대로
        if (p.speed > 0.3) this._legCycle(T, p, dt, 0.4, limp);
        rate = 16;
        break;
      }
      case 'execute': aim = 0; this._executePose(T, p.stateT); rate = 34; break;
      case 'swim': {
        T.set(SWIM);
        const w = (2.4 + p.speed * 0.9) * this.t;
        T[J.shL * 3] = -1.6 + Math.sin(w) * 1.5; T[J.shR * 3] = -1.6 - Math.sin(w) * 1.5;
        T[J.shL * 3 + 2] = 0.35; T[J.shR * 3 + 2] = -0.35;
        T[J.elL * 3] = -0.4 - Math.max(0, Math.cos(w)) * 0.6; T[J.elR * 3] = -0.4 - Math.max(0, -Math.cos(w)) * 0.6;
        T[J.hipL * 3] = Math.sin(w * 2) * 0.22; T[J.hipR * 3] = -Math.sin(w * 2) * 0.22;
        tiltX = 1.2; pivot = 1.0; rate = 10;
        break;
      }
      case 'glide': {
        T.set(GLIDE);
        T[J.shL * 3 + 2] += Math.sin(this.t * 7.3) * 0.03; T[J.shR * 3 + 2] -= Math.sin(this.t * 6.1) * 0.03;
        tiltX = 1.35 - (p.pitch || 0); tiltZ = p.bank || 0; pivot = 1.0; rate = 8; memTarget = 1;
        break;
      }
      case 'air': {
        if (p.plunge) { T.set(p.plunge.phase === 'fold' ? PLUNGE_FOLD : PLUNGE_DROP); rate = 30; break; }
        T.set(AIR);
        if (S.armR < 0.2) for (const j of R_ARM) for (let i = 0; i < 3; i++) T[j * 3 + i] = S.stand[j * 3 + i];
        if (p.vel.y < -10) {
          const f = clamp((-p.vel.y - 10) / 10, 0, 1);
          T[J.shL * 3 + 2] += f * (0.8 + Math.sin(this.t * 13) * 0.3); T[J.shR * 3 + 2] -= f * (0.8 + Math.sin(this.t * 11) * 0.3);
          T[J.hipR * 3] -= f * 0.4 * Math.sin(this.t * 9);
        }
        rate = 9;
        break;
      }
      case 'dead': {
        const t = p.stateT;
        if (t < 0.45) { lerpPose(T, STAND, KNEEL, easeOut(t / 0.45)); }
        else {
          const k = easeInOut((t - 0.45) / 0.55);
          lerpPose(T, KNEEL, LIE_FRONT, k);
          tiltX = 1.42 * k; lift = 0.1 * k;
        }
        pivot = 0.12; direct = true; rate = 14;
        break;
      }
      default: { // idle, locked
        if (p.lockTarget && st === 'idle') { T.set(S.ready); rate = 10; }
        if (p.exhaustT > 0) lerpPose(T, T, EXHAUST, 0.8);
        break;
      }
    }

    // idle breathing (always, scaled down in big actions)
    if (st !== 'dead' && st !== 'dodge' && st !== 'swim') {
      const fast = p.exhaustT > 0 || hpK < 0.3;
      const period = fast ? 1.7 : 4.2, amp = fast ? 0.05 : 0.024;
      const b = Math.sin(TAU * this.t / period);
      const k = st === 'attack' || st === 'glide' ? 0.3 : 1;
      T[J.chest * 3] += b * amp * k;
      T[J.shL * 3 + 2] += b * amp * 0.6 * k; T[J.shR * 3 + 2] -= b * amp * 0.6 * k;
      T[J.neck * 3] -= b * amp * 0.4 * k;
      T[DY] += b * 0.005 * k;
    }

    // smooth toward target
    const C = this._cur;
    const kk = 1 - Math.exp(-rate * dt);
    for (let i = 0; i < PL; i++) C[i] += (T[i] - C[i]) * kk;
    const B = this.bones;
    for (let j = 0; j < NJ; j++) B[j].rotation.set(C[j * 3], C[j * 3 + 1], C[j * 3 + 2]);
    this.pelvis.position.y = 0.96 + C[DY];
    const sq = C[SQ];
    this.content.scale.set(1 / Math.sqrt(sq), sq, 1 / Math.sqrt(sq));

    // whole-body tilt
    if (direct) { this._tiltX = tiltX; this._tiltZ = tiltZ; this._lift = lift; this.pivotH = pivot; }
    else {
      const tk = 1 - Math.exp(-Math.min(rate, 12) * dt);
      // unwind full rolls instantly so the next state starts upright
      if (Math.abs(this._tiltX) > Math.PI * 1.5) this._tiltX -= Math.sign(this._tiltX) * TAU;
      this._tiltX += (tiltX - this._tiltX) * tk; this._tiltZ += (tiltZ - this._tiltZ) * tk;
      this._lift += (lift - this._lift) * tk; this.pivotH += (pivot - this.pivotH) * tk;
    }
    this.tilt.position.y = this.pivotH + this._lift + this._hop;
    this.content.position.y = -this.pivotH;
    this.tilt.rotation.set(this._tiltX, 0, this._tiltZ);

    // lantern sway (pendulum driven by acceleration)
    this._lanternSway(dt, p);

    // weapon direction: carried pose per state, and during attacks the actual hit segment tip
    this.root.updateMatrixWorld(true);
    this._aimWeapon(p, aim, dt, groundY, dual);
    p.game?.sys?.weaponFx?.pose?.(dt, p, this, groundY); // 사슬처럼 모양이 바뀌는 무기는 손 위치가 정해진 뒤에 그린다

    // landing membrane: folded cape on the back when owned, spread while gliding
    const showMem = !!(p.abilities && p.abilities.cloak) || st === 'glide' || this.memOpen > 0.02;
    this.memOpen += (memTarget - this.memOpen) * (1 - Math.exp(-(memTarget > this.memOpen ? 10 : 6) * dt));
    this.sailOpen = this.memOpen;
    this.membrane.visible = showMem;
    if (showMem) this._updateMembrane();

    // shadows
    this.blob.position.set(p.pos.x, groundY + 0.05, p.pos.z);
    const agl = Math.max(0, p.pos.y - groundY);
    const s = Math.max(0.2, 1 - agl / 40);
    this.blob.scale.setScalar(s * (st === 'knockdown' || st === 'dead' ? 1.5 : 1));
    this.blob.material.opacity = 0.3 * s;
    this.blob.visible = agl < 60 && st !== 'swim';
    this._updateSecondShadow(dt, p, groundY, s);
  }

  _legCycle(T, p, dt, scale, limp) {
    const sp = p.speed;
    const L = 1.3 + 0.9 * clamp(sp / 6.8, 0, 1);
    this.phase += TAU * sp * dt / L;
    const ph = this.phase, phL = ph - limp * 0.12 * TAU;
    const moveK = clamp(sp / 2.2, 0, 1) * scale;
    const hipA = 0.32 * moveK, kneeA = 0.5 * moveK;
    T[J.hipL * 3] += -Math.sin(phL) * hipA; T[J.hipR * 3] += Math.sin(ph) * hipA;
    T[J.knL * 3] += kneeA * Math.max(0, Math.cos(phL)); T[J.knR * 3] += kneeA * Math.max(0, -Math.cos(ph));
  }

  _locomotion(T, p, dt, limp) {
    const sp = p.speed;
    const runK = clamp((sp - 4.3) / 2.5, 0, 1);
    const moveK = clamp(sp / 2.2, 0, 1);
    const L = 1.3 + 0.9 * clamp(sp / 6.8, 0, 1);
    this.phase += TAU * sp * dt / L;
    const ph = this.phase, phL = ph - limp * 0.12 * TAU;
    const S = this._S;
    if (p.lockTarget) lerpPose(T, S.stand, S.ready, 0.6);
    else if (S.run && runK > 0) lerpPose(T, S.stand, S.run, runK);
    const hipA = (0.32 + 0.32 * runK) * moveK, kneeA = (0.5 + 0.65 * runK) * moveK, armA = (0.28 + 0.4 * runK) * moveK;
    T[J.hipL * 3] += -Math.sin(phL) * hipA;
    T[J.hipR * 3] += Math.sin(ph) * hipA;
    T[J.knL * 3] += kneeA * Math.max(0, Math.cos(phL)) + 0.05 * moveK;
    T[J.knR * 3] += kneeA * Math.max(0, -Math.cos(ph)) + 0.05 * moveK;
    T[J.anL * 3] += Math.sin(phL) * 0.15 * moveK; T[J.anR * 3] += -Math.sin(ph) * 0.15 * moveK;
    T[J.shL * 3] += Math.sin(ph) * armA * S.armL;
    T[J.shR * 3] += -Math.sin(ph) * armA * S.armR;
    T[J.elL * 3] -= 0.9 * runK * S.armL * (S.off ? 0 : 1); T[J.elR * 3] -= 0.78 * runK * S.armR * (S.run ? 0 : 1);
    T[J.spine * 3 + 1] += Math.sin(ph) * 0.07 * moveK;
    T[J.chest * 3 + 1] -= Math.sin(ph) * 0.09 * moveK;
    T[J.spine * 3] += 0.2 * runK;
    T[J.neck * 3] -= 0.06 * runK;
    T[DY] += -0.03 * moveK * Math.abs(Math.sin(ph)) - 0.02 * runK;
    if (limp > 0) {
      // the left leg drags: dip when it carries weight, hunch, left arm held in
      T[DY] -= 0.045 * limp * Math.max(0, Math.sin(phL));
      T[J.spine * 3] += 0.12 * limp; T[J.spine * 3 + 2] += 0.06 * limp * Math.sin(phL);
      T[J.shL * 3] = T[J.shL * 3] * (1 - 0.6 * limp) - 0.3 * limp; T[J.elL * 3] -= 0.6 * limp;
    }
    if (p.exhaustT > 0) lerpPose(T, T, EXHAUST, 0.5);
  }

  /** Whole-body turn for round sweeps (arc >= 300 deg: sickle whirl, axe finisher): one full turn over the active frames. */
  _spins(m) { return m.arc >= 300 && !m.shock && !m.thrust && !m.overhead && m.pose !== 'whirl'; } // 사슬은 몸이 아니라 머리 위에서 돈다
  _spinYaw(p, dt) {
    const a = p.state === 'attack' ? p.attack : null, m = a && a.move;
    if (!m || !this._spins(m)) {
      this._spin = Math.abs(this._spin) > 0.01 ? this._spin * Math.exp(-18 * dt) : 0;
      return this._spin;
    }
    // The body coils towards the side the blow starts from, turns once with the weapon in front of it (linear, like the hit sweep) and runs out
    // to the front again in the same direction.
    const s = a.mirror ? 1 : -1, t = a.t - m.windup - m.active;
    const k = a.phase === 'windup' ? this._lead(p) : a.phase === 'active' ? 1 : 1 - smooth(t / Math.max(0.01, m.recovery) / 0.5);
    const yaw = s * SPIN_COIL * k - (a.phase === 'active' ? s * TAU * clamp((a.t - m.windup) / Math.max(0.01, m.active), 0, 1) : 0);
    return (this._spin = yaw - TAU * Math.round(yaw / TAU)); // as drawn: a turn that is cut short (hit, roll) runs out from there, without a jump
  }

  /** Attack key poses. Returns weapon aim weight (0..1). */
  _attackPose(T, p) {
    const a = p.attack;
    this._atkSet = null; this._cock = null;
    if (!a || !a.move) return 0;
    const m = a.move, stand = this._S.stand;
    if (a.kind === 'plunge') {
      // 착지: 무릎을 꿇고 무기를 박았다가 일어선다
      const k = clamp(a.t / Math.max(0.01, m.recovery), 0, 1);
      if (k < 0.35) T.set(PLUNGE_LAND); else lerpPose(T, PLUNGE_LAND, stand, smooth((k - 0.35) / 0.65));
      return 0;
    }
    if (m.noHit) {
      // movement-only skill stage (harpoon step back): hop backwards, weapon held out
      const k = clamp(a.t / Math.max(0.01, m.windup + m.active + m.recovery), 0, 1);
      lerpPose(T, STAND, BACKSTEP, Math.sin(Math.PI * clamp(k * 1.15, 0, 1)));
      return 0;
    }
    const arch = ATK[m.pose] ? m.pose : m.thrust ? 'thrust' : m.overhead || m.shock ? 'overhead' : 'swing';
    const hands = ATK[arch], set = hands[WEAPONS[a.weaponId]?.hand === 'two' && hands[1] ? 1 : 0][a.mirror ? 1 : 0];
    const heavy = a.kind === 'heavy' || a.kind === 'skill' || !!m.finisher;
    const wind = m.shock ? set.strike : heavy ? set.windH : set.wind; // 충격파 단계는 내려친 자세 그대로다
    this._atkSet = set; this._cock = m.shock ? null : COCK[arch] || null;
    const wu = Math.max(0.01, m.windup), ac = Math.max(0.01, m.active), rc = Math.max(0.01, m.recovery);
    const t = a.t;
    let aim;
    if (a.phase === 'windup' || t < wu) {
      const k = clamp(t / wu, 0, 1);
      lerpPose(T, stand, wind, easeOut(k));
      if (arch === 'leap') this._hop = 0.42 * Math.sin(Math.PI * 0.5 * smooth(k));
      if (a.charging || a.charge > 0) {
        const ck = m.chargeMax ? clamp(a.charge / m.chargeMax, 0, 1) : 0;
        const tr = Math.sin(this.t * 41) * 0.018 * ck;
        T[J.shR * 3] += tr; T[J.spine * 3 + 1] += tr * 0.7; T[J.chest * 3] -= 0.06 * ck; T[SQ] = 0.92 - 0.02 * ck;
      }
      aim = smooth((k - 0.2) / 0.8);
    } else if (a.phase === 'active' || t < wu + ac) {
      const k = clamp((t - wu) / ac, 0, 1);
      lerpPose(T, wind, set.strike, easeInOut(k) * (this._spins(m) ? 0.3 : 1)); // 도는 베기는 몸 전체가 돌므로 허리는 감은 채로 둔다
      if (arch === 'leap') this._hop = 0.42 * Math.cos(Math.PI * 0.5 * smooth(k));
      aim = 1;
    } else {
      const k = clamp((t - wu - ac) / rc, 0, 1);
      if (k < 0.35) lerpPose(T, set.strike, set.follow, k / 0.35);
      else lerpPose(T, set.follow, stand, smooth((k - 0.35) / 0.65));
      aim = 1 - smooth(k / 0.6);
    }
    return aim;
  }

  _executePose(T, t) {
    const set = ATK.overhead[1][0];
    if (t < 0.28) lerpPose(T, STAND, set.windH, easeOut(t / 0.28));
    else if (t < 0.4) { lerpPose(T, set.windH, set.strike, easeInOut((t - 0.28) / 0.12)); T[DY] -= 0.12 * ((t - 0.28) / 0.12); }
    else if (t < 0.75) { T.set(set.strike); T[DY] -= 0.12; T[J.knL * 3] += 0.25; }
    else { lerpPose(T, set.strike, STAND, smooth((t - 0.75) / 0.25)); T[DY] -= 0.12 * (1 - (t - 0.75) / 0.25); }
  }

  /**
   * Orient the hand sockets. Every state has a carry direction (avatar-local, per stance); attacks blend toward the weapon
   * segment (the real hitbox line) with weight `atkW`; executions aim the stab at the target's chest. The tip of a carried
   * weapon never goes under the ground.
   */
  _aimWeapon(p, atkW, dt, groundY, dual) {
    const sock = this.handSocket, st = p.state, S = this._S, D = S.dirs, O = S.off;
    const a = st === 'attack' ? p.attack : null, m = a?.move;
    let w = 1, rate = 14, dir = D.idle, off = O?.idle, hold = !!S.hold;
    switch (st) {
      case 'move': dir = p.lockTarget ? D.ready : p.speed > 5.2 ? D.run : D.walk; off = p.lockTarget ? O?.ready : p.speed > 5.2 ? O?.run : O?.walk; hold = p.lockTarget ? !!S.holdReady : hold; break;
      case 'guard': dir = p.parryT > 0 || p.parryGapT > 0 ? CARRY.parry : CARRY.guard; off = OFF_GUARD; rate = p.parryGapT > 0 ? 12 : 30; hold = S.grip !== undefined; break; // a missed parry leaves the arm out before the guard settles
      case 'attack': rate = a?.phase === 'windup' && m ? 26 + 70 * this._lead(p) : 38; hold = S.grip !== undefined; if (a?.kind === 'plunge' && a.t < 0.4 * m.recovery) dir = off = CARRY.plant; break;
      case 'execute': dir = off = CARRY.raise; rate = 30; hold = S.grip !== undefined; break;
      case 'air': if (p.plunge) { dir = off = this._plungeDir(p.plunge); rate = 120; hold = S.grip !== undefined; } break;
      case 'hitstun': case 'flask': hold = false; break;
      case 'dodge': case 'knockdown': case 'dead': case 'swim': case 'glide': w = 0; hold = false; break;
      default: if (p.lockTarget) { dir = D.ready; off = O?.ready; hold = !!S.holdReady; }
    }
    // where the blow goes: cocked back in the windup, the hit line itself while active, the end of the swing afterwards
    const aim = st === 'execute' ? 2 : a && m && a.kind !== 'plunge' && atkW > 0 && p.weaponSeg ? 1 : 0;
    const len = p.game?.sys?.weaponFx?.tips?.[p.weaponId] ?? 1;
    // a plunge drives the point into the ground (up to PLUNGE_SINK of the weapon) and pulls it out again while getting up
    const sink = p.plunge?.phase === 'drop' ? 1 : a?.kind === 'plunge' ? 1 - smooth(a.t / Math.max(0.01, 0.4 * m.recovery)) : 0;
    const gy = (st === 'air' ? groundY : p.pos.y) - sink * PLUNGE_SINK * len;
    const n = st !== 'air' && p.groundNormal && p.groundNormal.y > 0.5 ? p.groundNormal : null;
    if (st === 'attack' || st === 'idle' || st === 'move') { this._armToLine(p, false, len, this._shiftR, dt, aim === 1); if (dual) this._armToLine(p, true, len, this._shiftL, dt, aim === 1); }
    else { this._shiftR.set(0, 0, 0); this._shiftL.set(0, 0, 0); }
    this._orient(sock, this._aimR, p, dir, aim, atkW, w, rate, dt, len, gy, n, false);
    // left hand: the second blade, or the shaft of a two-handed weapon
    if (dual && st !== 'flask') this._orient(this.offHandSocket, this._aimL, p, off || D.idle, aim & 1, atkW, w, rate, dt, len, gy, n, true);
    else if (this._aimL.init || this._aimL.w > 0) { this._aimL.init = false; this._aimL.w = 0; this.offHandSocket.quaternion.copy(this._socketRest); }
    const gk = hold && S.grip !== undefined ? 1 : 0;
    this._gripK += (gk - this._gripK) * (1 - Math.exp(-(st === 'attack' ? 26 : 12) * dt));
    if (this._gripK > 0.01) {
      if (this._bringShaft(S.grip, this._gripK)) this._orient(sock, this._aimR, p, dir, aim, atkW, w, rate, 0, len, gy, n, false);
      this._gripLeft(S.grip, this._gripK);
    }
  }

  /** Plunge: raised for a moment, then over the front and point down by the time the drop begins. Avatar-local direction. */
  _plungeDir(pl) {
    const fold = TUNING.combat.plunge.fold, k = pl.phase === 'fold' ? easeInOut(clamp((pl.t - fold * 0.35) / (fold * 0.55), 0, 1)) : 1;
    const up = Math.atan2(CARRY.raise[1], CARRY.raise[2]), a = up + (Math.atan2(CARRY.down[1], CARRY.down[2]) - up) * k, D = this._plDir;
    D[0] = 0; D[1] = Math.sin(a); D[2] = Math.cos(a);
    return D;
  }

  /** Avatar-local direction -> world (root yaw only). */
  _local(p, x, y, z, out) { const c = Math.cos(p.yaw), s = Math.sin(p.yaw); return out.set(x * c + z * s, y, -x * s + z * c); }

  /** Execution: from the raise to the target's chest. Unit direction in _v4, or null. */
  _aimStab(p, hand) {
    const tg = p.executeTarget;
    if (!tg?.pos || !(p.stateT > 0.26)) return null;
    this._stabK = smooth((p.stateT - 0.26) / 0.1);
    _v4.set(tg.pos.x, tg.pos.y + (tg.height ?? 1.6) * 0.45, tg.pos.z).sub(hand);
    const l = _v4.length();
    return l > 0.2 ? _v4.multiplyScalar(1 / l) : null;
  }

  /** Two daggers striking together (cross, fang). */
  _bothStrike(m) { return !!this._S.off && (m.pose === 'cross' || m.pose === 'fang'); }
  /** Does this hand deliver the blow? Otherwise its blade stays in its guard. */
  _strikes(p, isOff) { const a = p.attack; return this._bothStrike(a.move) || isOff === (!!this._S.off && !!a.mirror && !!this._atkSet); }

  /** World position of the end of the hit line for one hand: where the blow starts (windup), where it is (active), where it ended. */
  _hitTip(p, isOff, out) {
    const a = p.attack, m = a.move, phase = a.phase || 'active';
    const k = phase === 'active' ? clamp((a.t - m.windup) / Math.max(0.01, m.active), 0, 1) : phase === 'windup' ? 0 : 1;
    if (isOff && this._bothStrike(m) && p._tipAt) { this._mir.mirror = !a.mirror; p._tipAt(m, this._mir, k, out); }
    else if (phase === 'recovery' && p._tipAt) p._tipAt(m, a, 1, out);
    else out.copy(p.weaponSeg.tip);
    return out;
  }

  /**
   * How far the weapon has come round to the blow: 0 cocked back, 1 on the hit line. The last part of the windup already swings, so that the
   * weapon is there at the first live frame instead of starting to move at it. A heavy that is held to charge stays cocked.
   */
  _lead(p) {
    const a = p.attack, m = a.move;
    if (a.phase !== 'windup') return 1;
    if (a.charging || (a.kind === 'heavy' && m.chargeMax && !a.released && p.input?.attackHHeld)) return 0;
    const len = Math.min(LEAD, m.windup * 0.8);
    return easeInOut(clamp((a.t - (m.windup - LEAD_END - len)) / len, 0, 1));
  }

  /** Attack: cocked back in the windup, the hit line itself while active, the end of the swing afterwards. Unit direction in _v4, or null. */
  _aimSwing(p, hand, isOff) {
    if (!this._strikes(p, isOff)) return null;
    const a = p.attack, cock = a.phase === 'windup' ? this._cock : null, k = cock ? this._lead(p) : 1;
    const l = this._hitTip(p, isOff, _v4).sub(hand).length();
    if (l > 0.25) _v4.multiplyScalar(1 / l); else if (k >= 1) return null;
    if (k < 1) _v4.lerp(this._local(p, cock[0] * (a.mirror ? -1 : 1) * (isOff && this._bothStrike(a.move) ? -1 : 1), cock[1], cock[2], _v5).normalize(), 1 - k).normalize();
    return _v4;
  }

  /**
   * The hit line starts at the chest, the drawn weapon in the hand. While the blow is live the arm brings the hand to within a fifth of the
   * weapon's length of that line (two-bone IK over the key pose), so that what is seen swinging lies where it hits. Fades in with the end of the
   * windup and out early in the recovery; `o` (avatar-local shift of the hand) keeps it steady when one attack runs into the next.
   */
  _armToLine(p, isOff, len, o, dt, on) {
    const a = p.attack, m = a?.move, sock = isOff ? this.offHandSocket : this.handSocket;
    let k = 0;
    if (on && !m.noHit && !m.shock && m.pose !== 'whirl' && this._strikes(p, isOff)) // 사슬 돌리기는 손을 머리 위에 두고 사슬만 판정 선을 따라 돈다
      k = a.phase === 'windup' ? this._lead(p) : a.phase === 'active' ? 1 : 1 - smooth((a.t - m.windup - m.active) / Math.max(0.01, m.recovery) / 0.35);
    if (k <= 0 && o.lengthSq() < 1e-6) return;
    const hand = sock.getWorldPosition(_v2), c = Math.cos(p.yaw), s = Math.sin(p.yaw);
    _v3.set(0, 0, 0);
    if (k > 0) {
      const u = this._hitTip(p, isOff, _v1).sub(p.weaponSeg.base).normalize();
      _v3.copy(hand).sub(p.weaponSeg.base);
      const along = _v3.dot(u), off = _v3.addScaledVector(u, -along).length(), free = clamp(len * 0.2, 0.1, 0.36);
      _v3.multiplyScalar(off > free ? k * (free / off - 1) : 0).addScaledVector(u, m.thrust ? 0 : k * Math.max(0, HAND_OUT - along));
      _v3.set(_v3.x * c - _v3.z * s, _v3.y, _v3.x * s + _v3.z * c); // world -> avatar
    }
    o.lerp(_v3, k >= 1 ? 1 : 1 - Math.exp(-(24 + 96 * k) * dt));
    hand.x += o.x * c + o.z * s; hand.y += o.y; hand.z += -o.x * s + o.z * c;
    this._reach(this.bones[isOff ? J.shL : J.shR], this.bones[isOff ? J.elL : J.elR], hand, isOff ? 1 : -1, 1);
  }

  /** Two-bone IK: put the hand socket of one arm on a world point. side: +1 left arm, -1 right arm (elbow out and down). */
  _reach(sh, el, target, side, k) {
    const L1 = 0.28, L2 = 0.315, R = L1 + L2 - 0.01;
    _mInv.copy(sh.parent.matrixWorld).invert();
    _v1.copy(target).applyMatrix4(_mInv).sub(sh.position);
    const d = _v1.length();
    if (!(d > 1e-3)) return;
    const l = clamp(d, 0.12, R);
    _v1.multiplyScalar(1 / d);
    this._twoBone(sh, el, l, L1, L2, side, k);
  }

  /** Bend an arm so that its end lies `l` metres from the shoulder along the unit vector in _v1 (chest frame). */
  _twoBone(sh, el, l, L1, L2, side, k) {
    const c = clamp((L1 * L1 + l * l - L2 * L2) / (2 * L1 * l), -1, 1), s = Math.sqrt(1 - c * c);
    const px = 0.75 * side;
    _v2.set(px, -0.65, -0.1).addScaledVector(_v1, -(_v1.x * px - _v1.y * 0.65 - _v1.z * 0.1));  // elbow out and down
    if (_v2.lengthSq() < 1e-6) _v2.set(side, 0, 0); else _v2.normalize();
    _v3.copy(_v1).multiplyScalar(c).addScaledVector(_v2, s);                // upper arm
    _v4.copy(_v1).multiplyScalar(l).addScaledVector(_v3, -L1).normalize();  // forearm
    _v5.set(0, -1, 0);
    _qa.setFromUnitVectors(_v5, _v3);
    _qb.setFromUnitVectors(_v5, _v4);
    _qc.copy(_qa).invert().multiply(_qb);
    sh.quaternion.slerp(_qa, k);
    el.quaternion.slerp(_qc, k);
    sh.updateMatrixWorld(true);
  }

  /**
   * Turn one hand socket so that its +Y (the weapon) follows `dir`, blended by atkW toward the blow (aim 1) or toward the
   * executed enemy (aim 2). H: smoothing state of that hand.
   */
  _orient(sock, H, p, dir, aim, atkW, w, rate, dt, len, gy, n, isOff) {
    H.w += (w - H.w) * (1 - Math.exp(-20 * dt));
    if (H.w < 0.01) { sock.quaternion.copy(this._socketRest); H.init = false; return; }
    sock.parent.getWorldQuaternion(_qa);                   // wrist world rotation
    _qb.copy(_qa).multiply(this._socketRest);              // socket rest world rotation
    const restDir = _v1.copy(Y_AXIS).applyQuaternion(_qb);
    const hand = sock.getWorldPosition(_v2);
    const d = this._local(p, dir[0], dir[1], dir[2], _v3).normalize();
    const to = aim === 1 ? this._aimSwing(p, hand, isOff) : aim === 2 ? this._aimStab(p, hand) : null;
    const live = !!to && aim === 1 && p.attack.phase === 'active'; // while the blow can hit, the weapon is drawn where it hits: no smoothing
    if (to) d.lerp(to, p.state === 'execute' ? this._stabK : atkW);
    if (d.lengthSq() < 1e-6) d.set(0, 1, 0); else d.normalize();
    if (!H.init) { H.dir.copy(d); H.init = true; }
    else {
      if (!live && H.dir.dot(d) < -0.4) { d.y += 0.5; d.normalize(); } // a half turn goes over the shoulder, not through the body
      H.dir.lerp(d, live ? 1 : 1 - Math.exp(-rate * dt));
      if (H.dir.lengthSq() < 1e-6) H.dir.copy(d); else H.dir.normalize();
    }
    // keep the tip TIP_CLEAR above the ground plane under the feet
    d.copy(H.dir);
    for (let i = 0; i < 2; i++) {
      const g = gy + TIP_CLEAR - (n ? ((hand.x + d.x * len - p.pos.x) * n.x + (hand.z + d.z * len - p.pos.z) * n.z) / n.y : 0);
      if (hand.y + d.y * len >= g) break;
      const y = clamp((g - hand.y) / len, -1, 1), h = Math.sqrt(Math.max(0, 1 - y * y)), h0 = Math.hypot(d.x, d.z);
      if (h0 > 1e-3) { d.x *= h / h0; d.z *= h / h0; } else { d.x = Math.sin(p.yaw) * h; d.z = Math.cos(p.yaw) * h; }
      d.y = y;
    }
    _qc.setFromUnitVectors(restDir, d);
    _qc.slerp(_qId, 1 - H.w);
    // local = wristWorld^-1 * corr * wristWorld * rest
    _qc.multiply(_qb);
    sock.quaternion.copy(_qa.invert()).multiply(_qc);
    sock.updateMatrixWorld(true);
  }

  /** Range of the left hand along the shaft (m from the right hand): never on top of it, and not far past the usual place. */
  _gripLo(off) { return off > 0 ? 0.16 : off - 0.12; }
  _gripHi(off) { return off > 0 ? off : -0.1; }

  /**
   * A two-handed swing keeps both hands on the shaft: when the left arm cannot reach it, the right hand comes in towards the left shoulder by what
   * is missing. Returns true if the right arm moved (the weapon then has to be turned back to its direction).
   */
  _bringShaft(off, k) {
    const sh = this.bones[J.shL], R = 0.28 + 0.315 - 0.02;
    _mInv.copy(sh.parent.matrixWorld).invert().multiply(this.handSocket.matrixWorld);
    _v2.setFromMatrixPosition(_mInv).sub(sh.position);
    _v5.setFromMatrixColumn(_mInv, 1).normalize();
    const s0 = clamp(-_v2.dot(_v5), this._gripLo(off), this._gripHi(off));
    _v1.copy(_v2).addScaledVector(_v5, s0);                 // nearest point of the shaft the hand may hold
    const d = _v1.length();
    if (d <= R) return false;
    _v2.addScaledVector(_v1, -k * (d - R) / d).add(sh.position).applyMatrix4(sh.parent.matrixWorld);
    this._reach(this.bones[J.shR], this.bones[J.elR], _v2, -1, 1);
    return true;
  }

  /** Left hand onto the shaft, `off` metres from the right hand along the weapon (two-bone IK), blended in by k. */
  _gripLeft(off, k) {
    const sh = this.bones[J.shL], el = this.bones[J.elL], L1 = 0.28, L2 = 0.315, R = L1 + L2 - 0.01;
    _mInv.copy(sh.parent.matrixWorld).invert().multiply(this.handSocket.matrixWorld); // right hand and shaft in the chest's frame
    _v2.setFromMatrixPosition(_mInv).sub(sh.position);
    _v5.setFromMatrixColumn(_mInv, 1).normalize();
    // slide along the shaft to a point the arm can reach (near side of `off`, never on top of the right hand)
    const b = _v2.dot(_v5), q = b * b - _v2.lengthSq() + R * R;
    let s0 = off;
    if (q <= 0) s0 = -b; else { const r = Math.sqrt(q); s0 = clamp(off, -b - r, -b + r); }
    s0 = clamp(s0, this._gripLo(off), this._gripHi(off));
    _v1.copy(_v2).addScaledVector(_v5, s0);
    const d = _v1.length();
    if (!(d > 1e-3)) return;
    const l = clamp(d, 0.12, R);
    _v1.multiplyScalar(1 / d);
    this._twoBone(sh, el, l, L1, L2, 1, k);
  }

  _lanternSway(dt, p) {
    if (dt <= 0) return;
    // acceleration in the avatar's local frame
    const ax = (p.vel.x - this._prevVel.x) / dt, az = (p.vel.z - this._prevVel.z) / dt;
    this._prevVel.copy(p.vel);
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
    const fwd = clamp(ax * s + az * c, -40, 40), side = clamp(-ax * c + az * s, -40, 40);
    const k = 60, damp = 5;
    this._lantVel += (-k * this._lantAng - damp * this._lantVel - fwd * 0.08) * dt;
    this._lantAng = clamp(this._lantAng + this._lantVel * dt, -0.9, 0.9);
    this._lantVelZ += (-k * this._lantAngZ - damp * this._lantVelZ + side * 0.08) * dt;
    this._lantAngZ = clamp(this._lantAngZ + this._lantVelZ * dt, -0.9, 0.9);
    // keep the lantern hanging roughly vertical regardless of the pelvis pose
    this.lanternSocket.rotation.set(this._lantAng - this._cur[J.pelvis * 3], 0, this._lantAngZ);
  }

  _updateMembrane() {
    const open = this.memOpen;
    this.content.updateMatrixWorld(true);
    _mInv.copy(this.content.matrixWorld).invert();
    const pos = this._memPos;
    for (let i = 0; i < 10; i++) {
      const f = this._memFold[i];
      _v1.set(f[0], f[1], f[2]).applyMatrix4(this.chest.matrixWorld).applyMatrix4(_mInv);
      if (open > 0.001) {
        const b = this.bones[J[this._memBones[i]]], o = this._memOff[i];
        _v2.set(o[0], o[1], o[2]).applyMatrix4(b.matrixWorld).applyMatrix4(_mInv);
        _v1.lerp(_v2, open);
      }
      pos[i * 3] = _v1.x; pos[i * 3 + 1] = _v1.y; pos[i * 3 + 2] = _v1.z;
    }
    const g = this.membrane.geometry;
    g.attributes.position.needsUpdate = true;
    g.computeVertexNormals();
  }

  _updateSecondShadow(dt, p, groundY, s) {
    const on = this.sugar >= 75 && this.blob.visible && this.root.visible;
    this.blob2.visible = on;
    if (!on) { this._b2Init = false; return; }
    // the second shadow trails 0.6 m behind and lags a beat
    const ang = p.yaw + 2.4 + Math.sin(this.t * 0.37) * 0.35;
    const tx = p.pos.x + 0.6 * Math.cos(ang), tz = p.pos.z + 0.6 * Math.sin(ang);
    if (!this._b2Init) { this._b2.set(tx, 0, tz); this._b2Init = true; }
    const k = 1 - Math.exp(-3 * dt);
    this._b2.x += (tx - this._b2.x) * k; this._b2.z += (tz - this._b2.z) * k;
    this.blob2.position.set(this._b2.x, groundY + 0.045, this._b2.z);
    this.blob2.scale.setScalar(s * 0.95);
    this.blob2.material.opacity = 0.2 * s;
  }

  _readMutations(p) {
    const st = p.game?.state;
    const sugar = +(st?.sugar ?? 0) || 0;
    this.sugar = sugar;
    this.uSheen.value = sugar >= 50 ? 0.35 * smooth((sugar - 50) / 8) : 0;
    const dark = sugar >= 90 ? 1 : 0;
    // creeping: the hand darkens first, the shoulder last
    this.armDark[2].value = dark; this.armDark[1].value = dark * 0.97; this.armDark[0].value = dark * 0.9;
    // mastery scars
    let n = 0;
    const ms = st?.skills?.mastery;
    if (ms && typeof ms === 'object') for (const v of Object.values(ms)) n += typeof v === 'number' ? v : (v && typeof v.lv === 'number' ? v.lv : (v ? 1 : 0));
    n = clamp(Math.floor(n), 0, 8);
    if (n !== this._scarN) this._setScars(n);
  }

  _setScars(n) {
    if (!this._scarMat) {
      const tex = scarAtlas();
      if (!tex) { this._scarN = n; return; } // no DOM canvas (headless)
      this._scarMat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.15, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    }
    while (this._scars.length < n) {
      const i = this._scars.length;
      const [bone, pos, nrm] = SCAR_SPOTS[i];
      const g = new THREE.PlaneGeometry(0.075, 0.075);
      const uv = g.attributes.uv;
      for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / 8);
      const m = new THREE.Mesh(g, this._scarMat);
      m.position.set(pos[0], pos[1], pos[2]);
      m.quaternion.setFromUnitVectors(Z_AXIS, _v1.set(nrm[0], nrm[1], nrm[2]).normalize());
      m.rotateZ(i * 0.7);
      this.bones[J[bone]].add(m);
      this._scars.push(m);
    }
    for (let i = 0; i < this._scars.length; i++) this._scars[i].visible = i < n;
    this._scarN = n;
  }
}
