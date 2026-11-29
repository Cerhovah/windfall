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
const TINT = [[1.2, 1.17, 0.88], [0.98, 1.03, 1.03], [1.08, 0.98, 0.92], [0.94, 1.08, 0.96], [0.98, 1.0, 1.06], [1.0, 0.96, 1.08]];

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
const byD = (a, b) => a.d - b.d;

export class Terrain {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'terrain';
    scene.add(this.group);
    this.material = patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), { harvestAttr: true });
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
    this.buildBudget = 3;
    this.stats = { builds: 0 };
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

  _build(c, lod) {
    const step = LODS[lod].step;
    const n = c.size / step + 1;
    const verts = n * n + 4 * n; // + skirts
    const pos = new Float32Array(verts * 3);
    const col = new Float32Array(verts * 3);
    const colH = new Float32Array(verts * 3);
    const color = new THREE.Color(), colorH = new THREE.Color();
    let p = 0;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = c.x0 + i * step, z = c.z0 + j * step;
      const h = height(x, z);
      const ny = normal(x, z, Math.max(4, step)).y;
      pos[p * 3] = x; pos[p * 3 + 1] = h; pos[p * 3 + 2] = z;
      terrainColor(x, z, h, ny, color, colorH);
      col[p * 3] = color.r; col[p * 3 + 1] = color.g; col[p * 3 + 2] = color.b;
      colH[p * 3] = colorH.r; colH[p * 3 + 1] = colorH.g; colH[p * 3 + 2] = colorH.b;
      p++;
    }
    const idx = [];
    for (let j = 0; j < n - 1; j++) for (let i = 0; i < n - 1; i++) {
      const a = j * n + i, b = a + 1, cc = a + n, d = cc + 1;
      // alternate diagonal for less regular look
      if ((i + j) & 1) { idx.push(a, cc, b, b, cc, d); } else { idx.push(a, cc, d, a, d, b); }
    }
    // skirts: for each edge, duplicate verts lowered
    const drop = step * 2 + 2;
    const edges = [
      { get: (k) => k, dir: 0 }, // z = z0 (north edge), i = k
      { get: (k) => (n - 1) * n + k, dir: 1 }, // south
      { get: (k) => k * n, dir: 2 }, // west
      { get: (k) => k * n + (n - 1), dir: 3 }, // east
    ];
    for (const e of edges) {
      const base = p;
      for (let k = 0; k < n; k++) {
        const src = e.get(k);
        pos[p * 3] = pos[src * 3]; pos[p * 3 + 1] = pos[src * 3 + 1] - drop; pos[p * 3 + 2] = pos[src * 3 + 2];
        for (let q = 0; q < 3; q++) { col[p * 3 + q] = col[src * 3 + q] * 0.8; colH[p * 3 + q] = colH[src * 3 + q] * 0.8; }
        p++;
      }
      for (let k = 0; k < n - 1; k++) {
        const a = e.get(k), b = e.get(k + 1), sa = base + k, sb = base + k + 1;
        if (e.dir === 0 || e.dir === 3) idx.push(a, b, sa, b, sb, sa); else idx.push(a, sa, b, b, sa, sb);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('colorHarvest', new THREE.BufferAttribute(colH, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    g.computeBoundingBox();
    const mesh = new THREE.Mesh(g, this.material);
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    if (c.mesh) { this.group.remove(c.mesh); c.mesh.geometry.dispose(); }
    c.mesh = mesh;
    c.lod = lod;
    this.group.add(mesh);
    this.stats.builds++;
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

  /** Build every chunk around (x,z) synchronously (loading screen). */
  buildAll(x, z) {
    this._settled = false;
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
    // settled and the camera moved < 1 m: nothing can change (LOD/merge hysteresis is 24 m)
    const mx = camX - this._lastX, mz = camZ - this._lastZ;
    if (this._settled && mx * mx + mz * mz < 1) return;
    this._lastX = camX; this._lastZ = camZ;
    const R = this.roots, N = this.nodes;
    for (let i = 0; i < R.length; i++) this._cut(R[i], camX, camZ, false);
    const pending = this._pending;
    for (let i = 0; i < N.length; i++) {
      const n = N[i];
      if (!n.inD) continue;
      const want = this._lodFor(n, camX, camZ);
      if (want === n.lod) continue;
      const hs = n.size / 2;
      const e = this._pool.pop() || { node: null, want: 0, d: 0 };
      // missing meshes (an area waiting for its swap) and refinements come first
      e.node = n; e.want = want; e.d = Math.sqrt((camX - n.x0 - hs) ** 2 + (camZ - n.z0 - hs) ** 2) - (!n.mesh || want < n.lod ? 2000 : 0);
      pending.push(e);
    }
    this._settled = !pending.length;
    if (pending.length) {
      pending.sort(byD);
      let cost = 0;
      for (let k = 0; k < pending.length; k++) {
        const e = pending[k];
        const n = e.node.size / LODS[e.want].step + 1;
        if (k > 0 && cost + n * n > 4500) break;
        cost += n * n;
        const shown = !!(e.node.mesh && e.node.mesh.visible);
        this._build(e.node, e.want);
        e.node.mesh.visible = shown; // a rebuilt LOD swaps in place; a new mesh waits for _vis
      }
      for (const e of pending) { e.node = null; this._pool.push(e); }
      pending.length = 0;
    }
    this._complete();
    for (let i = 0; i < R.length; i++) this._vis(R[i]);
  }
}
