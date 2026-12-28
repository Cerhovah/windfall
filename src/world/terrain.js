// Chunked LOD terrain mesh built from heightfield.height(). 16x16 chunks of 128 m.
// Two vertex colors are baked per vertex (GDD 28.2): `color` from the dark region palettes and
// `colorHarvest` from the old Tailwind Post palettes; restore R blends toward the latter.
import * as THREE from 'three';
import { height, normal, regionWeights, craterAt, roadDist, HALF } from './heightfield.js';
import { REGIONS } from '../data/regions.js';
import { ABYSS } from '../data/landmarks.js';
import { patchRestore } from './restore.js';
import { SimplexNoise, smoothstep as sstep } from '../core/noise.js';

const CHUNK = 128;
const COUNT = 2 * HALF / CHUNK; // 16
const LODS = [
  { dist: 230, step: 2 },
  { dist: 520, step: 4 },
  { dist: 1000, step: 8 },
  { dist: Infinity, step: 16 },
];

const cnoise = new SimplexNoise(77);
const toPal = (p) => ({ low: new THREE.Color(p.low), high: new THREE.Color(p.high), accent: new THREE.Color(p.accent), rock: new THREE.Color(p.rock), sand: new THREE.Color(p.sand) });
const PAL = REGIONS.map((r) => toPal(r.palette));
const HPAL = REGIONS.map((r) => toPal(r.harvestPalette || r.palette));
// 지역 색 보정(어두운 세계 쪽에만 곱한다): 밝아진 조명에서 지역마다 한 가지 색이 읽히게 한다.
// 0 들판 황록 · 1 해안 청회 · 2 쇠울음골 적갈 · 3 숲 녹 · 4 고원 청백 · 5 깊은목 보라 기
const TINT = [[1.2, 1.17, 0.88], [0.98, 1.03, 1.03], [1.02, 0.99, 0.96], [0.94, 1.08, 0.96], [0.98, 1.0, 1.06], [1.0, 0.96, 1.08]];

// dark world extras
const D = {
  cap: new THREE.Color('#b9bcc0'), // 재눈 on the high plateau
  wet: new THREE.Color('#3e3b35'),
  seabed: new THREE.Color('#1f2427'),
  soot: new THREE.Color('#2a2724'), // inside landing craters
  ashRing: new THREE.Color('#bdb7a6'), // ash thrown onto the crater rim
  throat: new THREE.Color('#0d0c0b'),
  rimRoad: new THREE.Color('#4a4541'),
  vein: new THREE.Color('#5b4a7a'), // 마름 흔적 in the bowl (kept dim: violet is the system's color)
};
// harvested extras (Tailwind Post look)
const H = {
  cap: new THREE.Color('#f4f6ff'),
  wet: new THREE.Color('#c9b98e'),
  seabed: new THREE.Color('#5c8f8f'),
  soot: new THREE.Color('#8fc76a'),
  ashRing: new THREE.Color('#ffe9a0'),
  throat: new THREE.Color('#8cbf6a'),
  rimRoad: new THREE.Color('#d8d0c0'),
  vein: new THREE.Color('#c9b8ff'),
};
const tA = new THREE.Color(), tB = new THREE.Color(), accD = new THREE.Color(), accH = new THREE.Color();

function regionMix(pal, k, n1, n2, h, ny, out) {
  const p = pal[k];
  out.copy(p.low).lerp(p.high, Math.min(1, n1 * 0.8 + (k === 2 ? 0 : 0.2 * Math.sin(h * 0.05))));
  if (k === 0 && n2 > 0.72) out.lerp(p.accent, 0.7); // white ash grass speckles (old: dandelions)
  if (k === 1 && n2 > 0.78) out.lerp(p.accent, 0.55); // salt crust
  if (k === 3 && n2 > 0.8) out.lerp(p.accent, 0.5); // mold
  if (k === 4 && n2 > 0.84) out.lerp(p.accent, 0.4);
  if (k === 2) { // canyon strata by height (rust bands)
    const band = Math.sin(h * 0.45 + n1 * 2) * 0.5 + 0.5;
    out.copy(p.low).lerp(p.high, band).lerp(p.accent, band * band * 0.4);
  }
  if (pal === PAL) { const t = TINT[k]; out.r *= t[0]; out.g *= t[1]; out.b *= t[2]; }
  const rockT = sstep(0.74, 0.5, ny);
  out.lerp(p.rock, rockT * (k === 4 ? 0.6 : 1));
  return out;
}

function finish(acc, X, pal, x, z, h, ny, n1, w) {
  if (h < 2.8 && h > -0.5) acc.lerp(w[1] > 0.5 ? pal[1].sand : pal[0].sand, sstep(2.8, 1.0, h));
  if (h < 0.3) acc.lerp(X.wet, 0.5);
  if (h < -0.5) acc.lerp(X.seabed, Math.min(1, -h / 8));
  if (w[4] > 0.3 && h > 300) acc.lerp(X.cap, sstep(300, 370, h) * (ny > 0.6 ? 0.85 : 0.35) * w[4]);
  // landing craters: soot inside, pale ash on the rim
  const cr = craterAt(x, z);
  if (cr > 0) {
    if (cr > 0.25) acc.lerp(X.soot, Math.min(1, (cr - 0.25) * 1.6));
    else acc.lerp(X.ashRing, cr * 2.2 * (0.6 + 0.4 * n1));
  }
  // open-world roads (heightfield <ow-roads>): packed-earth band along the line, so the way is visible on the ground and on maps
  const rd = roadDist(x, z);
  if (rd < 7) acc.lerp(X.rimRoad, 0.6 * sstep(7, 3.5, rd) * (0.82 + 0.18 * n1));
  // 깊은목: rim road, darkening bowl, faint violet veins, black throat
  const r = Math.hypot(x - ABYSS.x, z - ABYSS.z);
  if (r < ABYSS.rimR + 40) {
    if (r > ABYSS.rimR - 8 && r < ABYSS.rimR + ABYSS.rimBand + 2 && ny > 0.9) acc.lerp(X.rimRoad, 0.55);
    if (r < ABYSS.rimR - 6) {
      const deep = sstep(ABYSS.rimR - 6, ABYSS.bowlR, r);
      acc.lerp(X.throat, deep * 0.55);
      const ang = Math.atan2(z - ABYSS.z, x - ABYSS.x);
      const vein = Math.abs(Math.sin(ang * 7 + r * 0.035 + n1 * 1.6));
      if (vein < 0.06 && r > ABYSS.bowlR + 4) acc.lerp(X.vein, (1 - vein / 0.06) * 0.6);
    }
    if (r < ABYSS.throatR + 3) acc.lerp(X.throat, 0.9);
  }
}

/**
 * Both terrain colors at once. out = dark color, outHarvest (optional) = harvested color.
 * Signature stays `terrainColor(x,z,h,ny,out)` for older callers (map renderers read the dark color).
 */
export function terrainColor(x, z, h, ny, out, outHarvest = null) {
  const w = regionWeights(x, z);
  accD.setRGB(0, 0, 0); accH.setRGB(0, 0, 0);
  const n1 = cnoise.noise2D(x / 37, z / 37) * 0.5 + 0.5;
  const n2 = cnoise.noise2D(x / 7.3, z / 7.3);
  for (let k = 0; k < w.length; k++) {
    const wk = w[k];
    if (wk < 0.01) continue;
    regionMix(PAL, k, n1, n2, h, ny, tA);
    accD.r += tA.r * wk; accD.g += tA.g * wk; accD.b += tA.b * wk;
    if (outHarvest) {
      regionMix(HPAL, k, n1, n2, h, ny, tB);
      accH.r += tB.r * wk; accH.g += tB.g * wk; accH.b += tB.b * wk;
    }
  }
  finish(accD, D, PAL, x, z, h, ny, n1, w);
  const v = 1 + n2 * 0.05;
  out.setRGB(accD.r * v, accD.g * v, accD.b * v);
  if (outHarvest) {
    finish(accH, H, HPAL, x, z, h, ny, n1, w);
    outHarvest.setRGB(accH.r * v, accH.g * v, accH.b * v);
  }
  return out;
}

// Draw-call budget (ARCHITECTURE.md: ≤ 250): the 128 m chunks are the leaves of a small quadtree. Beyond the
// LOD0 ring 2x2 chunks are drawn as one 256 m block mesh, beyond the LOD1 ring 4x4 chunks as one 512 m mesh,
// so the far terrain costs a fraction of the draw calls. Geometry is identical (same step, same diagonal
// parity, skirts on the node edge). A node's replacement is built hidden and swapped in only when complete.
const LEVELS = [ // index = level (0 = chunk); merge: node is drawn whole beyond this distance
  { size: CHUNK, merge: 0, minLod: 0 },
  { size: CHUNK * 2, merge: LODS[0].dist, minLod: 1 },
  { size: CHUNK * 4, merge: LODS[1].dist, minLod: 2 },
];
const HYST = 24;
const SLICE_MS = 1.5; // per-frame time budget of the chunk builder while the player moves
const NEAR_M = 140, NEAR_MUL = 2.5; // fine ground still missing this close (a slow machine that fell behind): spend up to NEAR_MUL x the budget
const RUSH_JUMP = 96; // a camera jump of this many metres in one frame is a teleport: whole chunks per frame until settled
const RUSH_VERTS = 4500;

const jobC = new THREE.Color(), jobH = new THREE.Color();
/** Vertex index on edge e (0 north z0 · 1 south · 2 west x0 · 3 east) of an n×n grid. */
const edgeVert = (e, k, n) => (e === 0 ? k : e === 1 ? (n - 1) * n + k : e === 2 ? k * n : k * n + (n - 1));
const _index = new Map();
/** Triangle list of an n×n grid with four skirts (depends on n only, so it is computed once per size). */
function gridIndex(n) {
  let arr = _index.get(n);
  if (arr) return arr;
  const idx = [];
  for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
    const a = j * n + i, b = a + 1, cc = a + n, d = cc + 1;
    // alternate diagonal for less regular look
    if ((i + j) & 1) { idx.push(a, cc, b, b, cc, d); } else { idx.push(a, cc, d, a, d, b); }
  }
  for (let e = 0; e < 4; e++) {
    const base = n * n + e * n;
    for (let k = 0; k < n - 1; k++) {
      const a = edgeVert(e, k, n), b = edgeVert(e, k + 1, n), sa = base + k, sb = base + k + 1;
      if (e === 0 || e === 3) idx.push(a, b, sa, b, sb, sa); else idx.push(a, sa, b, b, sa, sb);
    }
  }
  arr = n * n + 4 * n > 65535 ? new Uint32Array(idx) : new Uint16Array(idx);
  _index.set(n, arr);
  return arr;
}
const byD = (a, b) => a.d - b.d;

/**
 * The seabed beyond the world: the chunks stop at HALF, and a swimmer near the edge saw through the clear water around him
 * the straight line where they end (the sky behind it is brighter). A floor in the same material and colours goes on from there.
 * It starts a little inside and below everything the chunks can show at the edge, so no gap opens at any level of detail.
 */
function seabedApron(material) {
  const IN = HALF - 6, OUT = HALF + 1500, STEP = 16, pos = [], col = [], colH = [], idx = [], c = new THREE.Color(), ch = new THREE.Color();
  for (const at of [(a, b) => [a, b], (a, b) => [-a, -b], (a, b) => [b, -a], (a, b) => [-b, a]]) { // each runs so that the faces look up
    const n0 = pos.length / 3, m = Math.round(2 * IN / STEP), low = [];
    for (let i = 0; i <= m; i++) { const t = -IN + 2 * IN * i / m; low.push(Math.min(...[IN, HALF].flatMap((r) => [-8, 0, 8].map((d) => { const [x, z] = at(t + d, r); return height(x, z); })))); }
    for (let i = 0; i <= m; i++) {
      const t = -1 + 2 * i / m, [x, z] = at(t * IN, IN), [X, Z] = at(t * OUT, OUT), y = Math.min(-6, low[Math.max(0, i - 1)], low[i], low[Math.min(m, i + 1)]) - 1.5;
      terrainColor(x, z, y, 1, c, ch);
      pos.push(x, y, z, X, y, Z); col.push(c.r, c.g, c.b, c.r, c.g, c.b); colH.push(ch.r, ch.g, ch.b, ch.r, ch.g, ch.b);
      if (i) { const k = n0 + i * 2; idx.push(k - 2, k - 1, k, k, k - 1, k + 1); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('colorHarvest', new THREE.Float32BufferAttribute(colH, 3)); g.setIndex(idx);
  g.computeVertexNormals(); // the chunks have normals too: a shared material takes its shader from the first mesh drawn
  const mesh = new THREE.Mesh(g, material);
  mesh.name = 'terrain.apron'; mesh.receiveShadow = true; mesh.visible = false; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
  return mesh;
}
const APRON_NEAR = 420; // m from the edge: drawn (one call) only where it can be seen

export class Terrain {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.material = patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { harvestAttr: true });
    this.apron = seabedApron(this.material);
    this.group.add(this.apron);
    this.chunks = [];
    this.nodes = []; // every node, children before parents
    const top = LEVELS.length - 1, tsize = LEVELS[top].size, tcount = 2 * HALF / tsize;
    const make = (level, x0, z0) => {
      const L = LEVELS[level];
      const n = { level, x0, z0, size: L.size, lod: -1, mesh: null, inD: false, ok: false, kids: null };
      if (level > 0) {
        n.kids = [];
        const hs = L.size / 2;
        for (let b = 0; b < 2; b++) for (let a = 0; a < 2; a++) n.kids.push(make(level - 1, x0 + a * hs, z0 + b * hs));
      } else this.chunks.push(n);
      this.nodes.push(n);
      return n;
    };
    this.roots = [];
    for (let j = 0; j < tcount; j++) for (let i = 0; i < tcount; i++) this.roots.push(make(top, -HALF + i * tsize, -HALF + j * tsize));
    this._pending = [];
    this._pool = [];
    this._lastX = 0; this._lastZ = 0; this._settled = false;
    this._active = null; // the job being built across frames
    this._rush = false;
    this.sliceMs = SLICE_MS; // 0 = no slicing: whole chunks per frame, as in rush mode (tools/stream.sim.mjs measures both)
    this.stats = { builds: 0, dropped: 0 };
  }

  _dist(c, cx, cz) {
    const hs = c.size / 2, mx = c.x0 + hs, mz = c.z0 + hs;
    const dx = Math.max(Math.abs(cx - mx) - hs, 0), dz = Math.max(Math.abs(cz - mz) - hs, 0);
    return Math.sqrt(dx * dx + dz * dz);
  }

  _lodFor(c, cx, cz) {
    const minLod = LEVELS[c.level].minLod;
    const d = this._dist(c, cx, cz);
    let k = LODS.length - 1;
    for (let i = 0; i < LODS.length; i++) if (d < LODS[i].dist) { k = i; break; }
    if (k < minLod) k = minLod;
    // hysteresis: keep the current LOD within a 24 m margin
    if (c.lod >= minLod && k !== c.lod) {
      if (k > c.lod && d <= LODS[c.lod].dist + HYST) return c.lod;
      if (k < c.lod && d >= LODS[k].dist - HYST) return c.lod;
    }
    return k;
  }

  /** Mark the wanted cut D (node.inD) top-down; nodes under a D node are not in D. */
  _cut(n, cx, cz, above) {
    if (above) n.inD = false;
    else if (!n.kids) n.inD = true;
    else {
      const d = this._dist(n, cx, cz), m = LEVELS[n.level].merge;
      n.inD = n.inD ? d >= m - HYST : d >= m + HYST;
    }
    const K = n.kids;
    if (K) for (let i = 0; i < 4; i++) this._cut(K[i], cx, cz, above || n.inD);
  }

  // ---- chunk building is a resumable job: update() advances it row by row inside a time budget (no glide hitch),
  // buildAll() runs it to the end in one go. Both take the same steps, so the geometry is bit-identical.
  _job(node, lod) {
    const step = LODS[lod].step;
    const n = node.size / step + 1;
    const verts = n * n + 4 * n; // + skirts
    return { node, lod, step, n, row: 0, stage: 0, pos: new Float32Array(verts * 3), col: new Float32Array(verts * 3), colH: new Float32Array(verts * 3), geo: null };
  }

  /** Advance a job by one small step (one vertex row, then the finishing stages). Returns true when the geometry is ready. */
  _advance(J) {
    if (J.stage === 0) { // one row of heights and colors (the expensive part)
      const { node: c, step, n, pos, col, colH } = J, j = J.row;
      let p = j * n;
      for (let i = 0; i < n; i++) {
        const x = c.x0 + i * step, z = c.z0 + j * step;
        const h = height(x, z);
        const ny = normal(x, z, Math.max(4, step)).y;
        pos[p * 3] = x; pos[p * 3 + 1] = h; pos[p * 3 + 2] = z;
        terrainColor(x, z, h, ny, jobC, jobH);
        col[p * 3] = jobC.r; col[p * 3 + 1] = jobC.g; col[p * 3 + 2] = jobC.b;
        colH[p * 3] = jobH.r; colH[p * 3 + 1] = jobH.g; colH[p * 3 + 2] = jobH.b;
        p++;
      }
      if (++J.row >= n) J.stage = 1;
      return false;
    }
    if (J.stage === 1) { // skirts (each edge duplicated and lowered) + the shared index list
      const { step, n, pos, col, colH } = J;
      const drop = step * 2 + 2;
      let p = n * n;
      for (let e = 0; e < 4; e++) for (let k = 0; k < n; k++) {
        const src = edgeVert(e, k, n);
        pos[p * 3] = pos[src * 3]; pos[p * 3 + 1] = pos[src * 3 + 1] - drop; pos[p * 3 + 2] = pos[src * 3 + 2];
        for (let q = 0; q < 3; q++) { col[p * 3 + q] = col[src * 3 + q] * 0.8; colH[p * 3 + q] = colH[src * 3 + q] * 0.8; }
        p++;
      }
      const g = J.geo = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.setAttribute('colorHarvest', new THREE.BufferAttribute(colH, 3));
      g.setIndex(new THREE.BufferAttribute(gridIndex(n), 1)); // same numbers for every chunk of this size; each geometry owns its GPU buffer
      J.stage = 2;
      return false;
    }
    if (J.stage === 2) { J.geo.computeVertexNormals(); J.stage = 3; return false; }
    if (J.stage === 3) { J.geo.computeBoundingSphere(); J.geo.computeBoundingBox(); J.stage = 4; }
    return true;
  }

  /** Swap a finished job's geometry in. */
  _install(J) {
    const c = J.node;
    const mesh = new THREE.Mesh(J.geo, this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); }
    c.mesh = mesh;
    c.lod = J.lod;
    this.group.add(mesh);
    this.stats.builds++;
  }

  /** Build one node completely, now. */
  _build(c, lod) {
    const J = this._job(c, lod);
    while (!this._advance(J)) { /* run to the end */ }
    this._install(J);
  }

  _drop(c) {
    if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); }
    c.mesh = null; c.lod = -1;
  }

  _dropBelow(n) {
    const K = n.kids;
    if (K) for (let i = 0; i < 4; i++) { this._drop(K[i]); this._dropBelow(K[i]); }
  }

  _hideBelow(n) {
    const K = n.kids;
    if (K) for (let i = 0; i < 4; i++) { if (K[i].mesh) K[i].mesh.visible = false; this._hideBelow(K[i]); }
  }

  /** Is the wanted cut under (or at) n fully built? Children are listed before parents in this.nodes. */
  _complete() {
    const N = this.nodes;
    for (let i = 0; i < N.length; i++) {
      const n = N[i];
      if (n.inD) n.ok = !!n.mesh;
      else if (n.kids) n.ok = n.kids[0].ok && n.kids[1].ok && n.kids[2].ok && n.kids[3].ok;
      else n.ok = false; // leaf under a D node
    }
  }

  /** Show exactly one mesh per area: the wanted one when ready, else whatever was shown before. */
  _vis(n) {
    if (n.inD) {
      if (n.mesh) { n.mesh.visible = true; this._dropBelow(n); return; }
      this._legacy(n); // not built yet: keep the old finer meshes
      return;
    }
    // the wanted cut is below n
    if (n.mesh && n.mesh.visible && !n.ok) { this._hideBelow(n); return; } // old coarse mesh stays until the cut is complete
    this._drop(n);
    const K = n.kids;
    if (K) for (let i = 0; i < 4; i++) this._vis(K[i]);
  }

  _legacy(n) {
    const K = n.kids;
    if (!K) return;
    for (let i = 0; i < 4; i++) {
      const k = K[i];
      if (k.mesh && k.mesh.visible) { this._hideBelow(k); continue; }
      this._legacy(k);
    }
  }

  /** Throw the unfinished job away (its chunk is no longer wanted, or everything is rebuilt). */
  _dropJob() {
    if (!this._active) return;
    this._active.geo?.dispose();
    this._active = null;
    this.stats.dropped++;
  }

  /** Build every chunk around (x,z) synchronously (loading screen). */
  buildAll(x, z) {
    this._settled = false; this._rush = false;
    this._dropJob();
    this._lastX = x; this._lastZ = z;
    for (const n of this.nodes) { this._drop(n); n.inD = false; }
    for (const r of this.roots) this._cut(r, x, z, false);
    for (const n of this.nodes) if (n.inD) this._build(n, this._lodFor(n, x, z));
    this._complete();
    for (const r of this.roots) this._vis(r);
  }

  /** Hide/show the outdoor terrain (깊은목 interiors). LOD rebuilds pause while hidden. */
  setVisible(v) { this.group.visible = !!v; }

  update(camX, camZ) {
    if (!this.group.visible) return;
    this.apron.visible = HALF - Math.max(Math.abs(camX), Math.abs(camZ)) < APRON_NEAR;
    // settled and the camera moved < 1 m: nothing can change (LOD/merge hysteresis is 24 m)
    const mx = camX - this._lastX, mz = camZ - this._lastZ, m2 = mx * mx + mz * mz;
    if (this._settled && m2 < 1) return;
    if (m2 > RUSH_JUMP * RUSH_JUMP) this._rush = true;
    this._lastX = camX; this._lastZ = camZ;
    const R = this.roots, N = this.nodes;
    for (let i = 0; i < R.length; i++) this._cut(R[i], camX, camZ, false);
    const pending = this._pending;
    let keep = false; // is the unfinished job still wanted?
    let near = false; // is the finest ground late close to the camera?
    const J = this._active;
    for (let i = 0; i < N.length; i++) {
      const n = N[i];
      if (!n.inD) continue;
      const want = this._lodFor(n, camX, camZ);
      if (want === n.lod) continue;
      if (!near && want === 0 && this._dist(n, camX, camZ) < NEAR_M) near = true;
      if (J && J.node === n && J.lod === want) { keep = true; continue; }
      const hs = n.size / 2;
      const e = this._pool.pop() || { node: null, want: 0, d: 0 };
      // missing meshes (an area waiting for its swap) and refinements come first
      e.node = n; e.want = want; e.d = Math.sqrt((camX - n.x0 - hs) ** 2 + (camZ - n.z0 - hs) ** 2) - (!n.mesh || want < n.lod ? 2000 : 0);
      pending.push(e);
    }
    if (J && !keep) this._dropJob(); // its chunk left the ring or wants another LOD now
    this._settled = !pending.length && !keep;
    if (this._settled) this._rush = false;
    else {
      if (pending.length > 1) pending.sort(byD);
      if (this._rush || !(this.sliceMs > 0)) this._buildWhole(pending); else this._buildSlice(pending, near ? this.sliceMs * NEAR_MUL : this.sliceMs);
      for (const e of pending) { e.node = null; this._pool.push(e); }
      pending.length = 0;
    }
    this._complete();
    for (let i = 0; i < R.length; i++) this._vis(R[i]);
  }

  /** Install a finished job. A rebuilt LOD swaps in place; a new mesh waits hidden for _vis. */
  _finish(J) {
    const n = J.node, shown = !!(n.mesh && n.mesh.visible);
    this._install(J);
    n.mesh.visible = shown;
  }

  /** After a teleport: whole chunks, at least one per frame (the screen is loading anyway, coarse ground must not linger). */
  _buildWhole(pending) {
    let cost = 0;
    if (this._active) { const J = this._active; this._active = null; while (!this._advance(J)) { /* to the end */ } this._finish(J); cost = J.n * J.n; }
    for (let k = 0; k < pending.length; k++) {
      const e = pending[k];
      const n = e.node.size / LODS[e.want].step + 1;
      if (cost > 0 && cost + n * n > RUSH_VERTS) break;
      cost += n * n;
      const J = this._job(e.node, e.want);
      while (!this._advance(J)) { /* to the end */ }
      this._finish(J);
    }
  }

  /** Normal play: advance the current job (then the next ones) until the time budget is spent. */
  _buildSlice(pending, ms) {
    const t0 = performance.now();
    let k = 0, steps = 0; // the step cap only matters where the clock is coarse (privacy-hardened browsers)
    do {
      if (!this._active) {
        if (k >= pending.length) return;
        this._active = this._job(pending[k].node, pending[k].want); k++;
      }
      if (this._active.stage === 2 && steps > 2) return; // normals are one ~1 ms step: leave them a frame of their own
      if (this._advance(this._active)) { const J = this._active; this._active = null; this._finish(J); }
    } while (++steps < 72 && performance.now() - t0 < ms);
  }
}
