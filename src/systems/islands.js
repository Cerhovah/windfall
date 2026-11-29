// 떠도는 섬 (floating islands) + 폭풍 고리 (storm ring) — GDD 5.2 #6/#7, 12.3 Q17–Q19, 12.5.
// Six sky islands above the clouds (종달새섬 + 5 small isles from PLACES.floatIsles): rocky inverted-cone
// undersides with dangling roots, grassy tops, walkable colliders, the wrecked airship 종달새호 and Hanui's
// little camp on 종달새섬, and floating wind-crystal anchors between the islands.
// Storm ring around the summit (r 180–300, y 150–520): swirling cloud wall + lightning; until flag 'storm.open'
// it pushes the player outward at 35 m/s. dissolveStorm() clears it for the ending.
import * as THREE from 'three';
import { patchRestore } from '../world/restore.js';
import { PLACES } from '../data/regions.js';
import { mulberry32 } from '../core/noise.js';
import { GeoBuilder, GlowPoints, nightFactor } from './bells.js';

const TAU = Math.PI * 2;
const STORM = { inner: 180, outer: 300, y0: 150, y1: 520, push: 35, pushTop: 900 }; // pushes above the wall too, so nobody sneaks over it
const _v = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3(1, 1, 1);
const _e = new THREE.Euler();

function angLerp(a, b, t) { const d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI; return a + d * t; }

// ---------------------------------------------------------------- island geometry

/** Radial jitter that matches across slice seams (depends only on angle + world height). */
function rockJitter(ang, y, seed) {
  return 1 + 0.13 * Math.sin(ang * 3 + y * 0.21 + seed) + 0.07 * Math.sin(ang * 7 - y * 0.45 + seed * 2.1) + 0.04 * Math.sin(ang * 13 + seed * 5);
}

function buildIsland(G, I, rnd, cols, glows) {
  const { x, z, top, r: R } = I;
  const seed = rnd() * 10;
  const D = R * 1.55 + 8; // underside depth
  // grassy top (slightly bumpy rim, flat walkable middle)
  {
    const g = new THREE.CylinderGeometry(R, R * 0.95, 2.2, 20, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      const ang = Math.atan2(px, pz);
      const k = 1 + (rockJitter(ang, top, seed) - 1) * 0.3;
      p.setXYZ(i, px * k, py + (py > 0 && Math.hypot(px, pz) > R * 0.6 ? (rnd() - 0.5) * 0.5 : 0), pz * k);
    }
    g.translate(x, top - 1.1, z);
    G.addRaw(g, '#8fd16a', 0.1);
  }
  // soil band
  {
    const g = new THREE.CylinderGeometry(R * 0.97, R * 0.84, 3.5, 20, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), pz = p.getZ(i), py = p.getY(i);
      const k = 1 + (rockJitter(Math.atan2(px, pz), top, seed) - 1) * 0.5;
      p.setXYZ(i, px * k, py, pz * k);
    }
    g.translate(x, top - 2.2 - 1.75, z);
    G.addRaw(g, '#8a6a4a', 0.12);
  }
  // rocky inverted cone in four strata slices
  const yTop = top - 5.7;
  const strata = ['#a59ab4', '#8c82a0', '#b4aac2', '#7d7392'];
  const slices = 4;
  for (let k = 0; k < slices; k++) {
    const f0 = k / slices, f1 = (k + 1) / slices;
    const r0 = R * 0.84 * Math.pow(1 - f0, 0.85), r1 = k === slices - 1 ? 0.01 : R * 0.84 * Math.pow(1 - f1, 0.85);
    const h = D / slices;
    const g = new THREE.CylinderGeometry(r0, r1, h, 16, 1, true);
    const p = g.attributes.position;
    const cy = yTop - (k + 0.5) * h;
    for (let i = 0; i < p.count; i++) {
      const px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      const wy = cy + py;
      const jit = rockJitter(Math.atan2(px, pz), wy, seed);
      p.setXYZ(i, px * jit, py, pz * jit);
    }
    g.translate(x, cy, z);
    G.addRaw(g, strata[k], 0.1);
  }
  cols.push({ type: 'cyl', x, z, r: R * 0.96, y0: yTop, y1: top, surface: 'grass' });
  cols.push({ type: 'cyl', x, z, r: R * 0.55, y0: yTop - D * 0.6, y1: yTop, walkable: false });
  // tiny floating pebbles below
  for (let i = 0; i < 3 + Math.floor(R / 10); i++) {
    const a = rnd() * TAU, rr = R * (0.3 + rnd() * 0.7);
    G.ball(0.8 + rnd() * 1.6, strata[i % 4], x + Math.sin(a) * rr, yTop - D * (0.4 + rnd() * 0.5) - 4, z + Math.cos(a) * rr, 0);
  }
  // dangling roots and vines
  const nRoots = Math.round(R / 2.2);
  for (let i = 0; i < nRoots; i++) {
    const a = (i / nRoots) * TAU + rnd() * 0.3;
    const rr = R * (0.72 + rnd() * 0.16);
    const len = 3 + rnd() * 7;
    const px = x + Math.sin(a) * rr, pz = z + Math.cos(a) * rr;
    const vine = rnd() < 0.35;
    G.add(new THREE.ConeGeometry(vine ? 0.18 : 0.3, len, 4), vine ? '#5e9a62' : '#7a5a3a', px, yTop - 1 - len / 2, pz, Math.PI + (rnd() - 0.5) * 0.4, 0, (rnd() - 0.5) * 0.4);
    if (vine && rnd() < 0.7) G.ball(0.35, rnd() < 0.5 ? '#ff9e9e' : '#f6e27a', px, yTop - 1 - len + 0.2, pz, 0);
  }
  // flowers, tufts, rocks
  const flowerC = ['#ffffff', '#f6e27a', '#ff9e9e', '#c9b8ff', '#8ec9ff'];
  for (let i = 0; i < Math.round(R * 1.3); i++) {
    const a = rnd() * TAU, rr = Math.sqrt(rnd()) * R * 0.86;
    const px = x + Math.sin(a) * rr, pz = z + Math.cos(a) * rr;
    if (I.clear && Math.hypot(px - I.clear.x, pz - I.clear.z) < I.clear.r) continue;
    if (i % 3 === 0) G.cone(0.35, 0.9, 4, '#6ab84a', px, top + 0.4, pz);
    else G.ball(0.22, flowerC[i % flowerC.length], px, top + 0.25, pz, 0);
  }
  for (let i = 0; i < Math.round(R / 8); i++) {
    const a = rnd() * TAU, rr = R * (0.5 + rnd() * 0.4);
    const px = x + Math.sin(a) * rr, pz = z + Math.cos(a) * rr;
    if (I.clear && Math.hypot(px - I.clear.x, pz - I.clear.z) < I.clear.r) continue;
    G.ball(0.9 + rnd() * 0.9, '#b4aac2', px, top + 0.3, pz, 0, 1.2, 0.7, 1);
  }
  // trees
  const nTrees = I.trees ?? (R >= 20 ? 2 : 1);
  for (let i = 0; i < nTrees; i++) {
    const a = rnd() * TAU, rr = R * (0.25 + rnd() * 0.45);
    const px = x + Math.sin(a) * rr, pz = z + Math.cos(a) * rr;
    if (I.clear && Math.hypot(px - I.clear.x, pz - I.clear.z) < I.clear.r + 3) continue;
    const s = 0.8 + rnd() * 0.6;
    if (rnd() < 0.5) {
      G.cyl(0.35 * s, 0.5 * s, 3.2 * s, 6, '#8a5a35', px, top + 1.6 * s, pz);
      G.ball(2.4 * s, '#7cc45a', px, top + 4.4 * s, pz, 1);
      G.ball(1.6 * s, '#9bd66e', px + 1.2 * s, top + 5.4 * s, pz - 0.6 * s, 0);
    } else {
      G.cyl(0.3 * s, 0.42 * s, 2.0 * s, 5, '#7a4f2f', px, top + 1.0 * s, pz);
      G.cone(2.2 * s, 3.4 * s, 7, '#4f9a5a', px, top + 3.2 * s, pz);
      G.cone(1.6 * s, 2.6 * s, 7, '#5fae66', px, top + 4.9 * s, pz);
    }
    cols.push({ type: 'cyl', x: px, z: pz, r: 0.5 * s, y0: top, y1: top + 3 * s, walkable: false });
  }
  // a lantern post at the rim (cosy at night)
  const la = rnd() * TAU;
  const lx = x + Math.sin(la) * R * 0.8, lz = z + Math.cos(la) * R * 0.8;
  G.cyl(0.12, 0.15, 2.6, 5, '#6b4a3a', lx, top + 1.3, lz);
  G.box(0.5, 0.6, 0.5, '#ffd27a', lx, top + 2.8, lz);
  glows.push({ x: lx, y: top + 2.8, z: lz, color: '#ffd68a', size: 2.4 });
}

/** 종달새호 wreck + 하늬's camp, in island-local space (origin = island top centre). */
function buildLarkExtras(G, cols, glows, I) {
  const ox = I.x, oy = I.top, oz = I.z;
  const L = (x, y, z) => [ox + x, oy + y, oz + z];
  // --- airship envelope: deflated, tilted, patched, drooping over the east rim
  {
    const g = new THREE.SphereGeometry(1, 16, 10);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let px = p.getX(i), py = p.getY(i), pz = p.getZ(i);
      if (py < 0) py *= 0.35;                       // sagging belly
      py *= 1 + 0.12 * Math.sin(pz * 6 + px * 3);   // wrinkles
      p.setXYZ(i, px * 7.2, py * 5.6, pz * 17);
    }
    g.computeVertexNormals();
    _e.set(-0.1, 0.55, 0.22);
    _q.setFromEuler(_e);
    _m.compose(_v.set(...L(20, 3.4, -6)), _q, _s.set(1, 1, 1));
    g.applyMatrix4(_m);
    G.addRaw(g, '#f5ead2', 0.06);
    // red stripe rings + patches
    for (const zz of [-9, -3, 3, 9]) {
      const k = Math.sqrt(Math.max(0, 1 - (zz / 17) ** 2));
      const t = new THREE.TorusGeometry(1, 0.06, 4, 18);
      t.scale(7.3 * k, 5.7 * k * 0.75, 1);
      t.translate(0, -0.6 * k, zz);
      t.applyMatrix4(_m.compose(_v.set(...L(20, 3.4, -6)), _q, _s.set(1, 1, 1)));
      G.addRaw(t, zz % 2 ? '#e05a4a' : '#e8875a', 0.05);
    }
    G.box(2.2, 1.6, 0.3, '#c9b8ff', ...L(16.6, 6.8, -2.5), 0.3, 0.55, 0.2);
    G.box(1.6, 1.4, 0.3, '#8ec9ff', ...L(22.8, 5.9, -11), -0.2, 0.55, 0.4);
    cols.push({ type: 'box', x: ox + 20, y: oy + 3.4, z: oz - 6, hx: 5.2, hy: 3.4, hz: 13, rotY: 0.55, surface: 'wood' });
  }
  // --- gondola: little boat hull with cabin, broken mast, propeller
  {
    const gx = 9, gz = 2, ry = 0.45;
    const c = Math.cos(ry), s = Math.sin(ry);
    const P = (lx, ly, lz) => L(gx + lx * c + lz * s, ly, gz - lx * s + lz * c);
    G.box(3.4, 1.8, 8.6, '#9a6a45', ...P(0, 0.9, 0), 0, ry, 0.12);
    G.box(3.6, 0.3, 8.8, '#6b4a3a', ...P(0, 1.85, 0), 0, ry, 0.12);
    G.add(new THREE.ConeGeometry(1.9, 3.2, 4), '#9a6a45', ...P(0, 0.95, 5.8), Math.PI / 2, ry + Math.PI / 4, 0, 0.9, 1, 0.55);
    G.box(3.5, 0.35, 0.3, '#f6e27a', ...P(0, 1.2, -2.2), 0, ry, 0.12);
    G.ball(0.4, '#f6e27a', ...P(1.8, 1.2, 1.2), 0);
    G.cone(0.35, 0.9, 3, '#f6e27a', ...P(1.8, 1.25, 0.5), Math.PI / 2, 0, 0);
    G.box(2.4, 1.7, 3.0, '#e8dcc0', ...P(0, 2.9, -1), 0, ry, 0.12);
    G.box(2.6, 0.3, 3.3, '#e05a4a', ...P(0, 3.9, -1), 0, ry, 0.12);
    G.box(0.08, 0.6, 0.7, '#4a5a7a', ...P(1.22, 3.0, -1), 0, ry, 0.12);
    G.box(0.08, 0.6, 0.7, '#4a5a7a', ...P(-1.22, 2.8, -1), 0, ry, 0.12);
    G.cyl(0.14, 0.16, 3.6, 5, '#6b4a3a', ...P(0, 3.6, 2.4), 0.5, 0, 0.45);
    G.box(1.8, 1.0, 0.06, '#f5ead2', ...P(0.4, 4.6, 2.9), 0.3, ry, 0.6);
    G.cyl(0.25, 0.25, 0.6, 6, '#5a4a3a', ...P(0, 1.3, -4.6), Math.PI / 2, ry, 0);
    for (let k = 0; k < 3; k++) G.box(0.35, 2.4, 0.12, '#c8b08a', ...P(0, 1.3, -4.95), 0, ry, k * (TAU / 3) + 0.3);
    cols.push({ type: 'box', x: ox + gx, y: oy + 1.0, z: oz + gz, hx: 1.7, hy: 1.0, hz: 4.6, rotY: ry, surface: 'wood' });
    // ropes from gondola to envelope
    for (const [ax, az, bx, bz] of [[1.5, 3, 4, -1], [-1.5, 3, 2, -4], [1.5, -3, 7, -6], [-1.5, -3, 5, -9]]) {
      const a = P(ax, 1.9, az), b = L(gx + 6 + bx, 6.2, gz - 2 + bz);
      G.beam(a[0], a[1], a[2], b[0], b[1], b[2], 0.1, '#d9b98a', 3);
    }
    // scattered crates
    for (const [cx, cz, rr] of [[3.5, 7.5, 0.3], [5.2, 8.4, 0.9], [14, 9, 0.2]]) {
      G.box(1.2, 1.0, 1.2, '#b9824f', ...L(cx, 0.5, cz), 0, rr, 0);
      G.box(1.25, 0.12, 1.25, '#7d4f2f', ...L(cx, 0.65, cz), 0, rr, 0);
    }
    cols.push({ type: 'box', x: ox + 5.2, y: oy + 0.5, z: oz + 8.4, hx: 0.6, hy: 0.5, hz: 0.6, rotY: 0.9, surface: 'wood' });
  }
  // --- Hanui's camp (west side)
  const cx = -11, cz = 8;
  {
    // tent: canvas A-frame with a lilac patch and open flap
    const tent = new THREE.CylinderGeometry(2.4, 2.4, 4.4, 3, 1);
    tent.rotateX(Math.PI / 2);
    tent.rotateZ(Math.PI);
    tent.scale(1, 0.95, 1);
    G.add(tent, '#e8dcc0', ...L(cx - 3.5, 1.15, cz - 1.5), 0, 0.3, 0);
    G.box(1.0, 1.0, 0.08, '#c9b8ff', ...L(cx - 2.6, 1.4, cz + 0.7), -0.35, 0.3, 0.0);
    G.box(1.1, 1.5, 0.08, '#6b5a4a', ...L(cx - 3.0, 0.8, cz + 0.65), 0, 0.3, 0);
    G.cyl(0.06, 0.06, 2.8, 4, '#7d4f2f', ...L(cx - 3.5, 1.4, cz - 3.6));
    cols.push({ type: 'box', x: ox + cx - 3.5, y: oy + 1.1, z: oz + cz - 1.5, hx: 2.0, hy: 1.1, hz: 2.2, rotY: 0.3, surface: 'wood', walkable: false });
    // campfire with stones and logs
    for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; G.ball(0.32, '#9c9488', ...L(cx + 1.5 + Math.sin(a) * 0.9, 0.15, cz + 3 + Math.cos(a) * 0.9), 0, 1, 0.7, 1); }
    G.box(1.3, 0.22, 0.22, '#7d4f2f', ...L(cx + 1.5, 0.25, cz + 3), 0, 0.6, 0);
    G.box(1.3, 0.22, 0.22, '#7d4f2f', ...L(cx + 1.5, 0.3, cz + 3), 0, -0.7, 0);
    G.cone(0.35, 0.8, 5, '#ff9e4a', ...L(cx + 1.5, 0.75, cz + 3));
    glows.push({ x: ox + cx + 1.5, y: oy + 0.9, z: oz + cz + 3, color: '#ff9e4a', size: 3.2 });
    // log bench
    G.cyl(0.4, 0.4, 2.4, 7, '#8a5a35', ...L(cx + 1.4, 0.4, cz + 5.0), 0, 0, Math.PI / 2);
    cols.push({ type: 'box', x: ox + cx + 1.4, y: oy + 0.4, z: oz + cz + 5.0, hx: 1.2, hy: 0.4, hz: 0.4, surface: 'wood' });
    // the letter pile: seven unsent letters to his mother, plus many more
    const papers = ['#ffffff', '#fff6e2', '#f5ead2', '#fdf0f0'];
    const prnd = mulberry32(707);
    for (let i = 0; i < 18; i++) {
      const lx = cx + 3.4 + (prnd() - 0.5) * 1.2, lz = cz - 0.4 + (prnd() - 0.5) * 1.0;
      G.box(0.62, 0.06, 0.42, papers[i % 4], ...L(lx, 0.05 + i * 0.065, lz), (prnd() - 0.5) * 0.15, prnd() * 3, (prnd() - 0.5) * 0.15);
      if (i % 3 === 0) G.cyl(0.07, 0.07, 0.03, 6, '#e05a4a', ...L(lx, 0.1 + i * 0.065, lz));
    }
    for (let k = 0; k < 7; k++) {
      const a = k * 0.6;
      const bx = cx + 4.6 + Math.sin(a) * 0.6, bz = cz + 0.6 + Math.cos(a) * 0.4;
      G.box(0.6, 0.16, 0.4, '#f5ead2', ...L(bx, 0.08 + (k % 2) * 0.17, bz), 0, a, 0);
      G.box(0.62, 0.17, 0.05, '#e05a4a', ...L(bx, 0.08 + (k % 2) * 0.17, bz), 0, a, 0);
    }
    // lantern on a crooked pole
    G.cyl(0.08, 0.1, 3.0, 5, '#6b4a3a', ...L(cx + 3.0, 1.5, cz + 1.6), 0, 0, 0.08);
    G.box(0.9, 0.08, 0.08, '#6b4a3a', ...L(cx + 3.4, 2.95, cz + 1.6));
    G.cyl(0.25, 0.3, 0.55, 6, '#ffd27a', ...L(cx + 3.8, 2.55, cz + 1.6));
    G.cone(0.32, 0.25, 6, '#6b4a3a', ...L(cx + 3.8, 2.95, cz + 1.6));
    glows.push({ x: ox + cx + 3.8, y: oy + 2.55, z: oz + cz + 1.6, color: '#ffe08a', size: 3.6 });
    // little red mailbox (he never posted anything)
    G.cyl(0.08, 0.08, 1.2, 4, '#6b4a3a', ...L(cx + 5.8, 0.6, cz + 3.6));
    G.box(0.6, 0.45, 0.8, '#e05a4a', ...L(cx + 5.8, 1.35, cz + 3.6));
    G.box(0.05, 0.35, 0.2, '#f6e27a', ...L(cx + 6.12, 1.5, cz + 3.4));
    // laundry line with a scarf
    G.beam(...L(cx - 6, 2.0, cz + 2), ...L(cx - 1, 2.0, cz + 5), 0.05, '#d9b98a', 3);
    G.cyl(0.07, 0.07, 2.0, 4, '#7d4f2f', ...L(cx - 6, 1.0, cz + 2));
    G.cyl(0.07, 0.07, 2.0, 4, '#7d4f2f', ...L(cx - 1, 1.0, cz + 5));
    G.box(0.5, 1.1, 0.04, '#8ec9ff', ...L(cx - 4.5, 1.45, cz + 2.9), 0, -0.54, 0);
    G.box(0.5, 0.8, 0.04, '#f6e27a', ...L(cx - 2.8, 1.6, cz + 4.0), 0, -0.54, 0);
    // telescope on a tripod, pointed down toward the summit — he has been watching home
    const tx = cx - 1, tz = cz - 6;
    for (let k = 0; k < 3; k++) { const a = (k / 3) * TAU; G.beam(...L(tx, 1.4, tz), ...L(tx + Math.sin(a) * 0.7, 0, tz + Math.cos(a) * 0.7), 0.07, '#6b4a3a', 3); }
    G.cyl(0.14, 0.2, 1.6, 6, '#c8913a', ...L(tx + 0.25, 1.6, tz + 0.55), 1.2, 0.35, 0);
  }
  return { camp: new THREE.Vector3(ox + cx, oy, oz + cz), hanui: new THREE.Vector3(ox + cx + 1.4, oy, oz + cz + 4.0), wreck: new THREE.Vector3(ox + 14, oy, oz - 3) };
}

// ---------------------------------------------------------------- storm ring

function buildStorm() {
  const H = STORM.y1 - STORM.y0;
  const layers = [195, 240, 288];
  const pos = [], uv = [], lay = [], idx = [];
  const SEG = 72, HS = 12;
  layers.forEach((r, L) => {
    const base = pos.length / 3;
    for (let j = 0; j <= HS; j++) {
      const y = STORM.y0 + (j / HS) * H;
      for (let i = 0; i <= SEG; i++) {
        const a = (i / SEG) * TAU;
        pos.push(Math.sin(a) * r, y, Math.cos(a) * r);
        uv.push(i / SEG, j / HS);
        lay.push(L);
      }
    }
    for (let j = 0; j < HS; j++) for (let i = 0; i < SEG; i++) {
      const a = base + j * (SEG + 1) + i, b = a + SEG + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aLayer', new THREE.Float32BufferAttribute(lay, 1));
  g.setIndex(idx);
  g.computeBoundingSphere();
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 }, uDissolve: { value: 0 }, uFlash: { value: 0 }, uFlashAng: { value: 0 }, uNight: { value: 0 },
      uDark: { value: new THREE.Color('#5d5a7a') }, uLight: { value: new THREE.Color('#d9d4ea') },
    },
    vertexShader: /* glsl */`
      attribute float aLayer;
      uniform float uTime; uniform float uDissolve;
      varying float vLayer; varying float vY; varying float vAng; varying float vR; varying float vDist;
      void main() {
        vec3 p = position;
        float ang = uv.x * 6.2831853;
        float r = length(p.xz);
        float bulge = sin(ang * 5.0 + p.y * 0.02 + uTime * 0.4 + aLayer * 2.0) * 9.0 + sin(ang * 11.0 - uTime * 0.7 + p.y * 0.05) * 4.0;
        r += bulge + uDissolve * uDissolve * 320.0 * (0.7 + aLayer * 0.3);
        p.x = sin(ang) * r; p.z = cos(ang) * r;
        p.y += uDissolve * 60.0 * (aLayer - 1.0);
        vLayer = aLayer; vY = (position.y - ${STORM.y0.toFixed(1)}) / ${(STORM.y1 - STORM.y0).toFixed(1)}; vAng = ang; vR = r;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vDist = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform float uDissolve; uniform float uFlash; uniform float uFlashAng; uniform float uNight;
      uniform vec3 uDark; uniform vec3 uLight;
      varying float vLayer; varying float vY; varying float vAng; varying float vR; varying float vDist;
      float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
      float vnoise(vec3 x) {
        vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                   mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
      }
      void main() {
        float sw = vAng + uTime * (0.045 + vLayer * 0.02);
        vec3 q = vec3(sin(sw) * 4.2, vY * 5.0 - uTime * 0.05, cos(sw) * 4.2) + vLayer * 7.3;
        float n = vnoise(q) * 0.62 + vnoise(q * 2.3 + 11.0) * 0.38;
        float dens = smoothstep(0.32, 0.78, n);
        float edgeY = smoothstep(0.0, 0.14, vY) * smoothstep(1.0, 0.8, vY);
        float a = (0.18 + 0.62 * dens) * edgeY * (1.0 - uDissolve) * (0.55 + 0.2 * vLayer);
        a *= smoothstep(6.0, 40.0, vDist);
        float da = abs(mod(vAng - uFlashAng + 3.14159, 6.28318) - 3.14159);
        float flash = uFlash * (0.35 + 0.65 * exp(-da * da * 10.0));
        vec3 col = mix(uDark, uLight, dens * 0.8 + 0.1);
        col = mix(col, col * 0.55, uNight * 0.6);
        col += vec3(0.85, 0.8, 1.0) * flash * (0.6 + dens * 0.6);
        gl_FragColor = vec4(col, a);
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(g, mat);
  mesh.renderOrder = 1;
  mesh.frustumCulled = false;
  return mesh;
}

// ---------------------------------------------------------------- system

export const islandsSystem = {
  name: 'islands',
  storm: STORM,

  init(game) {
    this.game = game;
    this.t = 0;
    const rnd = mulberry32(5150);
    const L = PLACES.larkIsle;
    this.isles = [{ key: 'lark', name: '종달새섬', x: L.x, z: L.z, top: L.y, r: L.r, trees: 3, clear: { x: L.x, z: L.z, r: 30 } }];
    const names = ['솜구름섬', '물방울섬', '해바라기섬', '깃털섬', '별사탕섬'];
    PLACES.floatIsles.forEach(([x, z, y, r], i) => this.isles.push({ key: 'isle' + i, name: names[i] || '떠도는 섬', x, z, top: y, r }));

    const cols = [], glows = [];
    const G = new GeoBuilder(9090);
    for (const I of this.isles) buildIsland(G, I, rnd, cols, glows);
    this.mat = patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.mesh = new THREE.Mesh(G.build(), this.mat);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    game.scene.add(this.mesh);

    const G2 = new GeoBuilder(6060);
    const lark = this.isles[0];
    const spots = buildLarkExtras(G2, cols, glows, lark);
    this.campPos = spots.camp; this.hanuiPos = spots.hanui; this.wreckPos = spots.wreck;
    this.extras = new THREE.Mesh(G2.build(), this.mat);
    this.extras.castShadow = true; this.extras.receiveShadow = true;
    game.scene.add(this.extras);

    for (const c of cols) game.physics.addCollider(c);
    // rim anchors (a stone horn on each island's rim)
    for (const I of this.isles) {
      const a = rnd() * TAU;
      game.physics.addAnchor({ pos: new THREE.Vector3(I.x + Math.sin(a) * I.r * 0.9, I.top + 3.5, I.z + Math.cos(a) * I.r * 0.9), tag: 'isleRim' });
    }

    // floating wind-crystal anchors between islands (and near the whale column top)
    const pairs = [];
    for (let i = 0; i < this.isles.length; i++) for (let j = i + 1; j < this.isles.length; j++) {
      const A = this.isles[i], B = this.isles[j];
      const d = Math.hypot(A.x - B.x, A.z - B.z) - A.r - B.r;
      if (d > 14 && d < 120) pairs.push([A, B, d]);
    }
    pairs.sort((p, q) => p[2] - q[2]);
    this.crystals = [];
    const used = new Set();
    for (const [A, B, d] of pairs) {
      const k = A.key + B.key;
      if (used.has(k) || this.crystals.length >= 9) continue;
      used.add(k);
      const ax = A.x + (B.x - A.x) * 0.5, az = A.z + (B.z - A.z) * 0.5;
      const y = Math.max(A.top, B.top) + 10 + (d > 60 ? 6 : 0);
      this.crystals.push({ base: new THREE.Vector3(ax, y, az), pos: new THREE.Vector3(ax, y, az), ph: rnd() * TAU });
      if (d > 60) {
        const bx = A.x + (B.x - A.x) * 0.28, bz = A.z + (B.z - A.z) * 0.28;
        this.crystals.push({ base: new THREE.Vector3(bx, y - 4, bz), pos: new THREE.Vector3(bx, y - 4, bz), ph: rnd() * TAU });
      }
    }
    const wc = PLACES.whaleColumn;
    this.crystals.push({ base: new THREE.Vector3(wc.x + 18, 628, wc.z + 12), pos: new THREE.Vector3(), ph: 1.3 });
    this.crystalMesh = new THREE.InstancedMesh(new THREE.OctahedronGeometry(1.3, 0), new THREE.MeshLambertMaterial({ color: '#bfe9ff', emissive: new THREE.Color('#6fc8ff'), emissiveIntensity: 0.55, flatShading: true }), this.crystals.length);
    this.crystalMesh.frustumCulled = false;
    game.scene.add(this.crystalMesh);
    for (const c of this.crystals) {
      c.pos.copy(c.base);
      game.physics.addAnchor({ pos: c.pos, tag: 'skyCrystal' });
      glows.push({ x: c.base.x, y: c.base.y, z: c.base.z, color: '#bfe9ff', size: 3.4 });
    }
    this._glowCrystalStart = glows.length - this.crystals.length;
    this.glow = new GlowPoints(game.scene, glows);
    this._syncCrystals();

    // storm ring
    this.stormMesh = buildStorm();
    game.scene.add(this.stormMesh);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(26 * 3 * 2), 3));
    this.bolt = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#f6efff', transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.bolt.frustumCulled = false;
    this.bolt.visible = false;
    game.scene.add(this.bolt);
    this.flash = { next: 3, seq: null };
    this.dissolve = null;
    this._warnT = 0;
    this._applyFlags();
    game.events.on('flag', (e) => this._onFlag(e));
  },

  // ------------------------------------------------------------------ API
  /** True while the storm wall still pushes players away. */
  stormBlocking() {
    const g = this.game;
    return this.stormVisible && !(g.flag('storm.open') || g.flag('storm.pass') || g.flag('storm.cleared'));
  },
  /** Let players through (Q19 start). The cloud wall stays visible until dissolveStorm(). */
  openStorm() { this.game.setFlag('storm.open', true); },
  /** Ending: the storm scatters outward and fades over `sec` seconds. */
  dissolveStorm(sec = 5) {
    if (!this.stormVisible) return Promise.resolve();
    this.game.setFlag('storm.open', true);
    return new Promise((resolve) => { this.dissolve = { t: 0, dur: sec, resolve }; this.flash.next = 0; });
  },
  isleAt(x, z) { return this.isles.find((I) => Math.hypot(x - I.x, z - I.z) < I.r) || null; },

  _applyFlags() {
    const g = this.game;
    this.stormVisible = !(g.flag('bell.final') || g.flag('ending.done') || g.flag('storm.cleared'));
    this.stormMesh.visible = this.stormVisible;
    this.stormMesh.material.uniforms.uDissolve.value = 0;
    if (this.dissolve) { const r = this.dissolve.resolve; this.dissolve = null; r(); }
  },

  onNewGame() { this._applyFlags(); },
  _onFlag(e) {
    if (e.key === 'storm.cleared' && e.value && this.stormVisible && !this.dissolve) this.dissolveStorm(4);
  },
  onLoad() { this._applyFlags(); },

  _syncCrystals() {
    const attr = this.glow.points.geometry.attributes.position;
    for (let i = 0; i < this.crystals.length; i++) {
      const c = this.crystals[i];
      c.pos.set(c.base.x, c.base.y + Math.sin(this.t * 0.8 + c.ph) * 1.2, c.base.z);
      _e.set(0.2, this.t * 0.6 + c.ph, 0, 'XYZ');
      _q.setFromEuler(_e);
      _m.compose(c.pos, _q, _s.set(1, 1.5, 1));
      this.crystalMesh.setMatrixAt(i, _m);
      attr.setXYZ(this._glowCrystalStart + i, c.pos.x, c.pos.y, c.pos.z);
    }
    this.crystalMesh.instanceMatrix.needsUpdate = true;
    attr.needsUpdate = true;
  },

  // ------------------------------------------------------------------ storm push (120 Hz, play only)
  fixed(dt, game) {
    if (!this.stormBlocking()) return;
    const p = game.player;
    if (!p || p.state === 'locked') return;
    const r = Math.hypot(p.pos.x, p.pos.z);
    if (r < STORM.inner || r > STORM.outer || p.pos.y < STORM.y0 || p.pos.y > STORM.pushTop) return;
    const nx = p.pos.x / r, nz = p.pos.z / r;
    const vn = p.vel.x * nx + p.vel.z * nz;
    const inward = Math.max(0, -vn);
    // cancel any inward motion and carry the player outward at 35 m/s
    p.pos.x += nx * (inward + STORM.push) * dt;
    p.pos.z += nz * (inward + STORM.push) * dt;
    if (vn < STORM.push) {
      const k = Math.min(1, dt * 6) * (STORM.push - vn);
      p.vel.x += nx * k; p.vel.z += nz * k;
    }
    if (p.state === 'glide') p.yaw = angLerp(p.yaw, Math.atan2(nx, nz), Math.min(1, dt * 1.4));
    this._pushed = true;
  },

  // ------------------------------------------------------------------ frame
  update(dt, game) {
    if (game.mode === 'loading') return;
    if (game.mode !== 'paused') this.t += dt;
    const cam = game.camera.position;
    // islands: distance culling
    if ((game.frame & 15) === 0) {
      const d = Math.hypot(cam.x - 20, cam.z + 440);
      this.mesh.visible = d < 2400;
      this.extras.visible = d < 900;
      this.crystalMesh.visible = d < 1400;
    }
    if (this.crystalMesh.visible) this._syncCrystals();
    this.glow.update(dt, game);

    // storm
    if (!this.stormVisible) { this.bolt.visible = false; return; }
    const U = this.stormMesh.material.uniforms;
    U.uTime.value = this.t;
    U.uNight.value = nightFactor(game);
    if (this.dissolve) {
      const D = this.dissolve;
      D.t += dt;
      const k = Math.min(1, D.t / D.dur);
      U.uDissolve.value = k * k * (3 - 2 * k);
      if (k >= 1) {
        this.stormVisible = false; this.stormMesh.visible = false; this.bolt.visible = false;
        this.dissolve = null; D.resolve();
        return;
      }
    }
    this._lightning(dt, game, U);

    // warning when pushed
    this._warnT = Math.max(0, this._warnT - dt);
    if (this._pushed) {
      this._pushed = false;
      if (this._warnT <= 0 && game.mode === 'play') {
        this._warnT = 9;
        game.ui?.toast?.('폭풍이 너무 거세요! 다섯 바람이 모이면 길이 열릴 거예요');
        game.rig?.shake?.(0.12, 0.6);
        this._gust(game);
      }
    }
  },

  _lightning(dt, game, U) {
    const F = this.flash;
    if (!F.seq) {
      F.next -= dt;
      if (F.next <= 0) {
        F.next = this.dissolve ? 0.35 + Math.random() * 0.4 : 2.5 + Math.random() * 5.5;
        F.seq = { t: 0, ang: Math.random() * TAU };
        this._makeBolt(F.seq.ang);
        U.uFlashAng.value = F.seq.ang;
        this._thunder(game, F.seq.ang);
      }
    }
    if (F.seq) {
      F.seq.t += dt;
      const t = F.seq.t;
      const on = (t < 0.08) || (t > 0.15 && t < 0.27) || (t > 0.36 && t < 0.42);
      const lvl = on ? (t < 0.08 ? 1 : t < 0.27 ? 0.8 : 0.45) : 0;
      U.uFlash.value = lvl * (1 - (U.uDissolve.value || 0) * 0.5);
      this.bolt.visible = lvl > 0;
      this.bolt.material.opacity = lvl;
      if (t > 0.5) { F.seq = null; U.uFlash.value = 0; this.bolt.visible = false; }
    }
  },

  _makeBolt(ang) {
    const arr = this.bolt.geometry.attributes.position.array;
    let x = Math.sin(ang) * 238, z = Math.cos(ang) * 238, y = STORM.y1 - 30;
    const n = 26;
    const yEnd = STORM.y0 + 40 + Math.random() * 80;
    const step = (y - yEnd) / n;
    for (let i = 0; i < n; i++) {
      const nx = x + (Math.random() - 0.5) * 14, nz = z + (Math.random() - 0.5) * 14, ny = y - step * (0.7 + Math.random() * 0.6);
      arr.set([x, y, z, nx, ny, nz], i * 6);
      x = nx; y = ny; z = nz;
    }
    this.bolt.geometry.attributes.position.needsUpdate = true;
    this.bolt.geometry.computeBoundingSphere();
  },

  _thunder(game, ang) {
    const a = game.audio;
    if (!a?.started || !a.ctx || !a._noiseBuf) return;
    const px = Math.sin(ang) * 240, pz = Math.cos(ang) * 240;
    const d = Math.hypot(game.player.pos.x - px, game.player.pos.z - pz);
    if (d > 1400) return;
    const v = Math.pow(1 - d / 1400, 1.5) * (this.dissolve ? 0.6 : 1);
    const c = a.ctx, t = c.currentTime + Math.min(3, d / 343);
    const s = c.createBufferSource(); s.buffer = a._noiseBuf; s.loop = true;
    const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.setValueAtTime(420, t); lp.frequency.exponentialRampToValueAtTime(90, t + 2.6); lp.Q.value = 0.8;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32 * v, t + 0.05);
    g.gain.exponentialRampToValueAtTime(0.14 * v, t + 0.6); g.gain.exponentialRampToValueAtTime(0.0001, t + 3.0);
    s.connect(lp); lp.connect(g); g.connect(a.sfxBus);
    s.start(t, Math.random()); s.stop(t + 3.1);
  },

  _gust(game) {
    const a = game.audio;
    if (!a?.started || !a.ctx || !a._noiseBuf) return;
    const c = a.ctx, t = c.currentTime;
    const s = c.createBufferSource(); s.buffer = a._noiseBuf; s.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.7;
    bp.frequency.setValueAtTime(300, t); bp.frequency.exponentialRampToValueAtTime(1600, t + 0.5); bp.frequency.exponentialRampToValueAtTime(500, t + 1.6);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.2); g.gain.exponentialRampToValueAtTime(0.0001, t + 1.8);
    s.connect(bp); bp.connect(g); g.connect(a.sfxBus);
    s.start(t, Math.random()); s.stop(t + 1.9);
  },
};
