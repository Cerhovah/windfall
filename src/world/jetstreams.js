// 잿바람 길 (ash-wind routes) — GDD 14.2, 28.2. 2nd build: DISABLED in the 1st build (JETSTREAMS_ENABLED = false).
// Nothing registers jets with physics while the flag is off; bells.js (now the beacon system) no longer builds
// the old golden ribbon network. In the 2nd build only 꼬리바람 contractors see three glide routes:
// 염막 → 장부의 문, 장부의 문 → 빙막, 빙막 → 끝불 오두막 (ASH_ROUTES + buildAshRoutes()).
// The pure geometry/shader helpers below are kept from the old network (ring/spokes) for that work and for
// tools/jetstreams.check.mjs; they have no side effects.
import * as THREE from 'three';
import { height } from './heightfield.js';
import { REGIONS } from '../data/regions.js';

export const RING_R = 520;
export const RING_Y = 280;
export const OUTER_R = 900;
export const OUTER_Y = 200;
export const MIN_CLEAR = 25;
export const STEP = 4;
export const JET_SLOTS = 12;
export const OUTER_INDEX = 10;
const TAU = Math.PI * 2;

/**
 * Bell sites (GDD 5.2, 10.1, 15.2). ground = terrain/base height, floorY = where the player stands at the rope,
 * freq = FM bell base note. village = fast-travel post key (flag post.<village>).
 */
export const BELL_SITES = [
  { n: 1, key: 'sallang', name: '살랑종', region: 0, village: 'sallang', villageName: '살랑리', x: -760, z: 380, ground: 95, floorY: 135.5, freq: 261.63, note: 'C4' },
  { n: 2, key: 'mulbi', name: '물비늘종', region: 1, village: 'mulbi', villageName: '물비늘포', x: 930, z: 880, ground: 35, floorY: 49.5, freq: 293.66, note: 'D4' },
  { n: 3, key: 'dalgum', name: '달굼종', region: 2, village: 'guriul', villageName: '구리울', x: 800, z: -420, ground: 175, floorY: 175.6, freq: 329.63, note: 'E4' },
  { n: 4, key: 'bandit', name: '반딧종', region: 3, village: 'mossnest', villageName: '이끼둥지', x: -760, z: -460, ground: 145, floorY: 145.6, freq: 392.0, note: 'G4' },
  { n: 5, key: 'seori', name: '서리종', region: 4, village: 'gimseorim', villageName: '김서림', x: 120, z: -830, ground: 360, floorY: 360.6, freq: 440.0, note: 'A4' },
];
export const GREAT_BELL = { n: 6, key: 'daebaram', name: '대바람종', region: 5, x: 0, z: 0, ground: 420, floorY: 421, freq: 130.81, note: 'C3' };

/** 1st build switch: ash-wind routes are a 2nd-build feature. */
export const JETSTREAMS_ENABLED = false;

/** GDD 14.2 ash-wind routes (2nd build). Points are coarse waypoints; buildAshRoutes() densifies and lifts them. */
export const ASH_ROUTES = [
  { id: 'yeommak-ledger', from: '염막', to: '장부의 문', pts: [[640, 700, 140], [700, 380, 210], [760, 40, 240], [760, -380, 230]] },
  { id: 'ledger-icecamp', from: '장부의 문', to: '빙막', pts: [[760, -380, 240], [520, -560, 300], [200, -660, 320], [-120, -640, 290]] },
  { id: 'icecamp-endfire', from: '빙막', to: '끝불 오두막', pts: [[-120, -640, 300], [-260, -320, 340], [-200, 40, 360], [0, 200, 340]] },
];

/** Dense, terrain-cleared polylines for ASH_ROUTES (call only when JETSTREAMS_ENABLED). */
export function buildAshRoutes() {
  return ASH_ROUTES.map((R) => {
    const curve = new THREE.CatmullRomCurve3(R.pts.map(([x, z, y]) => new THREE.Vector3(x, y, z)));
    const n = Math.max(8, Math.ceil(curve.getLength() / STEP));
    const points = liftPolyline(curve.getSpacedPoints(n), () => MIN_CLEAR, 0.3);
    return { id: R.id, from: R.from, to: R.to, points, length: polyLength(points) };
  });
}

/** Compass-like angle used everywhere here: x = sin(a)*r, z = cos(a)*r, a in [0, 2pi). */
export function angleOf(x, z) { let a = Math.atan2(x, z); if (a < 0) a += TAU; return a; }
export function ringPoint(a, r, y, out = new THREE.Vector3()) { return out.set(Math.sin(a) * r, y, Math.cos(a) * r); }

/** Arc ranges [a0, a1] (a1 may exceed 2pi) for the five land regions (ids 0..4), split at mid-angles. */
export function arcRanges() {
  const list = [];
  for (let id = 0; id < 5; id++) { const R = REGIONS[id]; list.push({ id, a: angleOf(R.center[0], R.center[1]) }); }
  list.sort((p, q) => p.a - q.a);
  const out = new Array(5);
  for (let i = 0; i < 5; i++) {
    const prev = list[(i + 4) % 5], cur = list[i], next = list[(i + 1) % 5];
    let pa = prev.a, na = next.a;
    if (pa > cur.a) pa -= TAU;
    if (na < cur.a) na += TAU;
    out[cur.id] = { id: cur.id, center: cur.a, a0: (pa + cur.a) / 2, a1: (cur.a + na) / 2 };
  }
  return out;
}

function clearanceAt(x, z) {
  let m = Math.max(0, height(x, z));
  m = Math.max(m, height(x + 10, z), height(x - 10, z), height(x, z + 10), height(x, z - 10));
  return m;
}

/**
 * Lift a dense polyline so every point is at least `clear` m above terrain (sampled with a 10 m neighbourhood),
 * with slope-limited ramps and a light smoothing pass. `clearFn(i)` may override the clearance per point.
 */
export function liftPolyline(pts, clearFn = () => MIN_CLEAR, maxSlope = 0.3) {
  const n = pts.length;
  const req = new Float32Array(n);
  for (let i = 0; i < n; i++) req[i] = clearanceAt(pts[i].x, pts[i].z) + clearFn(i);
  // only the deficit is spread out (slope-limited ramps), so the designed curve shape is kept elsewhere
  const def = new Float32Array(n);
  for (let i = 0; i < n; i++) def[i] = Math.max(0, req[i] - pts[i].y);
  const ds = (i, j) => Math.hypot(pts[i].x - pts[j].x, pts[i].z - pts[j].z);
  for (let i = 1; i < n; i++) def[i] = Math.max(def[i], def[i - 1] - maxSlope * ds(i, i - 1));
  for (let i = n - 2; i >= 0; i--) def[i] = Math.max(def[i], def[i + 1] - maxSlope * ds(i, i + 1));
  const y = new Float32Array(n);
  for (let i = 0; i < n; i++) y[i] = pts[i].y + def[i];
  for (let it = 0; it < 6; it++) {
    for (let i = 1; i < n - 1; i++) if (def[i] > 0) y[i] = Math.max(req[i], (y[i - 1] + 2 * y[i] + y[i + 1]) / 4);
  }
  for (let i = 0; i < n; i++) pts[i].y = y[i];
  return pts;
}

function arcPolyline(a0, a1, r, y0) {
  const len = Math.abs(a1 - a0) * r;
  const n = Math.max(2, Math.ceil(len / STEP));
  const pts = [];
  for (let i = 0; i <= n; i++) pts.push(ringPoint(a0 + (a1 - a0) * (i / n), r, y0));
  return pts;
}

/** Height profile of the (lifted) main ring, sampled every degree so spokes can meet it exactly. */
function ringProfile() {
  const N = 360;
  const pts = [];
  for (let i = 0; i < N; i++) pts.push(ringPoint((i / N) * TAU, RING_R, RING_Y));
  // closed loop: lift three copies end to end and keep the middle so the seam is smooth
  const loop = pts.concat(pts.map((p) => p.clone()), pts.map((p) => p.clone()));
  liftPolyline(loop, () => MIN_CLEAR, 0.25);
  const prof = new Float32Array(N);
  for (let i = 0; i < N; i++) prof[i] = loop[N + i].y;
  return (a) => {
    let f = (((a % TAU) + TAU) % TAU) / TAU * N;
    const i0 = Math.floor(f) % N, i1 = (i0 + 1) % N; f -= Math.floor(f);
    return prof[i0] * (1 - f) + prof[i1] * f;
  };
}

/**
 * Build the whole network.
 * sites: [{ n, region, x, z, y }] — bell positions; y = floor height where the player stands at the bell.
 * Returns { jets:[{index, kind:'arc'|'spoke'|'outer', region, points:Vector3[], length}], ringY(a), arcs }.
 */
export function buildNetwork(sites) {
  const ringY = ringProfile();
  const arcs = arcRanges();
  const jets = [];
  // ring arcs (each overlaps its neighbour by one step so the ring has no seam)
  for (const A of arcs) {
    const pad = STEP / RING_R;
    const pts = arcPolyline(A.a0 - pad, A.a1 + pad, RING_R, RING_Y);
    for (const p of pts) p.y = ringY(angleOf(p.x, p.z));
    jets.push({ index: A.id, kind: 'arc', region: A.id, points: pts, length: polyLength(pts) });
  }
  // spokes
  for (const S of sites) {
    const pts = spokePolyline(S, ringY);
    jets.push({ index: S.region + 5, kind: 'spoke', region: S.region, n: S.n, points: pts, length: polyLength(pts) });
  }
  // outer ring: one ribbon, split into 8 physics pieces
  {
    const pts = arcPolyline(0, TAU, OUTER_R, OUTER_Y);
    const loop = pts.concat(pts.map((p) => p.clone()), pts.map((p) => p.clone()));
    liftPolyline(loop, () => MIN_CLEAR, 0.25);
    const n = pts.length;
    for (let i = 0; i < n; i++) pts[i].y = loop[n + i].y;
    pts[n - 1].y = pts[0].y;
    jets.push({ index: OUTER_INDEX, kind: 'outer', region: -1, points: pts, length: polyLength(pts) });
  }
  return { jets, ringY, arcs };
}

function spokePolyline(S, ringY) {
  const a = angleOf(S.x, S.z);
  const r0 = Math.hypot(S.x, S.z);
  const dirX = -S.x / r0, dirZ = -S.z / r0;
  const start = new THREE.Vector3(S.x + dirX * 22, S.y + 2, S.z + dirZ * 22);
  const aEnd = a + 0.075;
  const yEnd = ringY(aEnd);
  const target = ringPoint(a, RING_R, ringY(a));
  const ctrl = [
    start,
    new THREE.Vector3().lerpVectors(start, target, 0.33),
    new THREE.Vector3().lerpVectors(start, target, 0.68),
    ringPoint(a + 0.02, RING_R + 45, yEnd),
    ringPoint(aEnd, RING_R, yEnd),
  ];
  const curve = new THREE.CatmullRomCurve3(ctrl, false, 'centripetal');
  const n = Math.max(8, Math.ceil(curve.getLength() / STEP));
  const pts = curve.getSpacedPoints(n);
  // height: smooth ease from the bell platform to the ring, by horizontal distance travelled
  const hd = [0];
  for (let i = 1; i < pts.length; i++) hd.push(hd[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
  const H = hd[hd.length - 1];
  for (let i = 0; i < pts.length; i++) {
    const k = hd[i] / H;
    const e = k * k * (3 - 2 * k) * 0.55 + k * 0.45; // mostly linear, soft at both ends
    pts[i].y = start.y + (yEnd - start.y) * e;
  }
  // near the bell the ribbon may hug the ground (it leaves from the bell platform); full 25 m clearance after 50 m
  const startClear = Math.min(MIN_CLEAR, Math.max(2, start.y - clearanceAt(start.x, start.z)));
  liftPolyline(pts, (i) => startClear + (MIN_CLEAR - startClear) * Math.min(1, hd[i] / 50), 0.35);
  pts[pts.length - 1].y = Math.max(pts[pts.length - 1].y, yEnd);
  return pts;
}

export function polyLength(pts) { let L = 0; for (let i = 1; i < pts.length; i++) L += pts[i].distanceTo(pts[i - 1]); return L; }

/** Point at distance d (m) along a polyline. */
export function pointAlong(pts, d, out = new THREE.Vector3()) {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = pts[i].distanceTo(pts[i - 1]);
    if (acc + l >= d) return out.lerpVectors(pts[i - 1], pts[i], (d - acc) / Math.max(l, 1e-6));
    acc += l;
  }
  return out.copy(pts[pts.length - 1]);
}

/** Split a polyline into `parts` overlapping chunks (for cheaper physics queries). */
export function splitPolyline(pts, parts) {
  const out = [];
  const n = pts.length;
  const per = Math.ceil(n / parts);
  for (let k = 0; k < parts; k++) {
    const i0 = Math.max(0, k * per - 1), i1 = Math.min(n, (k + 1) * per + 1);
    if (i1 - i0 >= 2) out.push(pts.slice(i0, i1));
  }
  return out;
}

// ------------------------------------------------------------------ ribbon mesh

/**
 * One merged geometry for every ribbon: a 6 m twisting main band plus a thin companion band.
 * Attributes: aT (0..1 along jet), aU (m along), aV (-1..1 across), aJet (ribbon index), aStrip (0 main, 1 thin).
 */
export function buildRibbonGeometry(jets) {
  const pos = [], aT = [], aU = [], aV = [], aJet = [], aStrip = [], idx = [];
  const T = new THREE.Vector3(), N0 = new THREE.Vector3(), B = new THREE.Vector3(), side = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  const strips = [{ half: 3, phase: 0, s: 0 }, { half: 1.4, phase: Math.PI / 2, s: 1 }];
  for (const J of jets) {
    const pts = J.points;
    const n = pts.length;
    const L = J.length || polyLength(pts);
    for (const S of strips) {
      const base = pos.length / 3;
      let u = 0;
      for (let i = 0; i < n; i++) {
        if (i > 0) u += pts[i].distanceTo(pts[i - 1]);
        const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
        T.subVectors(b, a).normalize();
        N0.crossVectors(T, UP);
        if (N0.lengthSq() < 1e-6) N0.set(1, 0, 0); else N0.normalize();
        B.crossVectors(N0, T).normalize();
        const phi = u / 46 + S.phase + J.index * 0.7;
        side.copy(N0).multiplyScalar(Math.cos(phi)).addScaledVector(B, Math.sin(phi) * 0.85);
        const p = pts[i];
        for (const sgn of [-1, 1]) {
          pos.push(p.x + side.x * S.half * sgn, p.y + side.y * S.half * sgn, p.z + side.z * S.half * sgn);
          aT.push(u / L); aU.push(u); aV.push(sgn); aJet.push(J.index); aStrip.push(S.s);
        }
        if (i < n - 1) {
          const k = base + i * 2;
          idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
        }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(aT, 1));
  g.setAttribute('aU', new THREE.Float32BufferAttribute(aU, 1));
  g.setAttribute('aV', new THREE.Float32BufferAttribute(aV, 1));
  g.setAttribute('aJet', new THREE.Float32BufferAttribute(aJet, 1));
  g.setAttribute('aStrip', new THREE.Float32BufferAttribute(aStrip, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  return g;
}

/** Flowing, additive golden ribbon. uRev[i] = reveal 0..1 along jet i, uGlow[i] = extra glow. */
export function createRibbonMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uRev: { value: new Array(JET_SLOTS).fill(0) },
      uGlow: { value: new Array(JET_SLOTS).fill(0) },
      uAll: { value: 0 }, // title screen / photo: show everything active
      uNight: { value: 0 },
    },
    vertexShader: /* glsl */`
      attribute float aT; attribute float aU; attribute float aV; attribute float aJet; attribute float aStrip;
      uniform float uRev[${JET_SLOTS}];
      uniform float uGlow[${JET_SLOTS}];
      uniform float uAll;
      varying float vU; varying float vV; varying float vOn; varying float vGlow; varying float vStrip; varying float vDist; varying float vT;
      void main() {
        int j = int(aJet + 0.5);
        float rev = max(uRev[j], uAll);
        vOn = clamp((rev * 1.08 - aT) / 0.08, 0.0, 1.0);
        vGlow = uGlow[j];
        vU = aU; vV = aV; vStrip = aStrip; vT = aT;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uNight;
      varying float vU; varying float vV; varying float vOn; varying float vGlow; varying float vStrip; varying float vDist; varying float vT;
      void main() {
        float across = abs(vV);
        float edge = smoothstep(1.0, 0.45, across);
        // active: streaks flowing along the jet, two lanes at different speeds
        float f1 = fract(vU / 22.0 - uTime * 1.9 + vStrip * 0.37);
        float f2 = fract(vU / 9.0 - uTime * 3.1 + vV * 0.15);
        float streak = smoothstep(0.0, 0.08, f1) * smoothstep(0.55, 0.1, f1);
        float fine = smoothstep(0.0, 0.05, f2) * smoothstep(0.3, 0.05, f2);
        float core = smoothstep(0.6, 0.0, across);
        float actv = (0.22 + 0.62 * streak + 0.3 * fine * core) * edge;
        // dormant: faint dotted line along the centre
        float d = fract(vU / 7.0 - uTime * 0.15);
        float dots = smoothstep(0.22, 0.0, abs(d - 0.5)) * smoothstep(0.55, 0.0, across) * (1.0 - vStrip);
        float a = mix(dots * 0.2, actv * (vStrip > 0.5 ? 0.45 : 0.6), vOn);
        a *= 1.0 + vGlow * 1.4;
        // fade with distance and very close to the camera (riding inside the tube)
        a *= smoothstep(2300.0, 1200.0, vDist) * smoothstep(1.5, 9.0, vDist);
        vec3 gold = mix(vec3(1.0, 0.78, 0.36), vec3(1.0, 0.95, 0.75), streak * 0.6 + vGlow * 0.5);
        gold = mix(gold, vec3(1.0, 0.86, 0.55), uNight * 0.3);
        vec3 dormant = vec3(0.85, 0.82, 0.72);
        vec3 col = mix(dormant, gold, vOn);
        gl_FragColor = vec4(col * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}
