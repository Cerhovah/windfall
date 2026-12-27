// Static/moving colliders, grapple anchors, updraft sources and jet streams (GDD 5.5, 5.6, 6.4).
// Every gameplay system registers its structures here; the player queries it.
import * as THREE from 'three';
import { height, normal, surfaceAt } from './heightfield.js';

const CELL = 32;
const key = (i, j) => (i + 1000) * 4096 + (j + 1000);

/** The invisible edge of the world: how far (m) from the island's centre a body may go in the direction of (x, z). */
export const EDGE_R = 1180, EDGE_CORNER = 1300; // toward the sides / toward the corners of the 2048 m map square
const EDGE_IN = 1010; // the corner reach stays inside that square, so there is always a drawn seabed below
export function edgeRadius(x, z) {
  const m = Math.max(Math.abs(x), Math.abs(z)), R = Math.hypot(x, z);
  return m > 1e-6 ? Math.min(EDGE_CORNER, Math.max(EDGE_R, (EDGE_IN * R) / m)) : EDGE_R;
}

export class PhysicsWorld {
  constructor() {
    this.static = new Map(); // cell -> colliders
    this.moving = [];
    this.anchors = [];
    this.updrafts = [];
    this.jets = [];
    this.globalWind = new THREE.Vector3(3, 0, 0);
    this.calm = 0; // 0..1 calm factor (unrestored regions)
    this.time = 0;
    this.ridgeLiftMul = 1;
    this.updraftRadiusMul = 1;
    this._tmp = new THREE.Vector3();
    // per-cell cache of (static cell list + moving list); rebuilt lazily after any add/remove.
    // Cached arrays are never mutated, so a caller iterating one while colliders change keeps a stable snapshot.
    this._mergedVer = 0;
    this._merged = new Map(); // cell key -> { ver, arr }
  }

  // ---------- colliders ----------
  /**
   * Add a collider. Shapes:
   *  { type:'box', x,y,z (center), hx,hy,hz (half extents), rotY, surface?, walkable?(default true) }
   *  { type:'cyl', x,z, r, y0, y1, surface?, walkable? }
   * Set moving:true to have it re-evaluated every query (update its fields yourself; add vx,vy,vz for platform velocity).
   */
  addCollider(c) {
    c.walkable = c.walkable !== false;
    c.surface = c.surface || 'wood';
    if (c.type === 'box') {
      c.cos = Math.cos(c.rotY || 0); c.sin = Math.sin(c.rotY || 0);
    }
    this._mergedVer++;
    if (c.moving) { this.moving.push(c); return c; }
    const r = (c.type === 'box' ? Math.hypot(c.hx, c.hz) : c.r) + 1.0; // pad so capsule queries near cell borders see it
    const i0 = Math.floor((c.x - r) / CELL), i1 = Math.floor((c.x + r) / CELL);
    const j0 = Math.floor((c.z - r) / CELL), j1 = Math.floor((c.z + r) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = key(i, j);
      if (!this.static.has(k)) this.static.set(k, []);
      this.static.get(k).push(c);
      (c._cells || (c._cells = [])).push(k); // remember the cells so removal does not scan the whole grid
    }
    return c;
  }

  removeCollider(c) {
    if (!c) return;
    this._mergedVer++;
    if (c.moving) { this.moving = this.moving.filter((m) => m !== c); return; }
    if (!Array.isArray(c._cells)) {
      // registered before cell tracking (or by hand): fall back to the full scan
      for (const arr of this.static.values()) { const i = arr.indexOf(c); if (i >= 0) arr.splice(i, 1); }
      return;
    }
    // same result as the full scan: one occurrence removed from every cell that holds it
    const keys = new Set(c._cells);
    const left = [];
    for (const k of keys) {
      const arr = this.static.get(k);
      if (!arr) continue;
      const i = arr.indexOf(c);
      if (i >= 0) arr.splice(i, 1);
      if (arr.indexOf(c) >= 0) left.push(k); // added more than once: keep tracking the remaining copy
    }
    if (left.length) c._cells = left; else delete c._cells;
  }

  _near(x, z) {
    const k = key(Math.floor(x / CELL), Math.floor(z / CELL));
    const arr = this.static.get(k);
    if (!arr) return this.moving;
    if (!this.moving.length) return arr;
    const m = this._merged.get(k);
    if (m && m.ver === this._mergedVer) return m.arr;
    const merged = arr.concat(this.moving);
    if (m) { m.ver = this._mergedVer; m.arr = merged; } else this._merged.set(k, { ver: this._mergedVer, arr: merged });
    return merged;
  }

  // local coords for box (out is reused when given)
  _local(c, x, z, out) {
    if (c.moving && c.rotY !== undefined) { c.cos = Math.cos(c.rotY); c.sin = Math.sin(c.rotY); }
    const dx = x - c.x, dz = z - c.z;
    const o = out || {};
    o.lx = dx * c.cos - dz * c.sin; o.lz = dx * c.sin + dz * c.cos;
    return o;
  }

  _contains(c, x, z, pad = 0) {
    if (c.type === 'cyl') { const dx = x - c.x, dz = z - c.z, rr = c.r + pad; return rr >= 0 && dx * dx + dz * dz <= rr * rr; }
    const l = this._local(c, x, z, this._lc || (this._lc = { lx: 0, lz: 0 }));
    return Math.abs(l.lx) <= c.hx + pad && Math.abs(l.lz) <= c.hz + pad;
  }

  _top(c) { return c.type === 'cyl' ? c.y1 : c.y + c.hy; }
  _bottom(c) { return c.type === 'cyl' ? c.y0 : c.y - c.hy; }

  /**
   * Ground under feet: highest walkable surface at (x,z) not higher than yFeet+stepUp.
   * Returns {y, nx,ny,nz, surface, platform (collider or null)}.
   */
  groundAt(x, z, yFeet = Infinity, stepUp = 1.0) {
    const th = this.interior ? -99999 : height(x, z);
    let bestY = th, bestP = null;
    for (const c of this._near(x, z)) {
      if (!c.walkable) continue;
      if (!this._contains(c, x, z)) continue;
      const top = this._top(c);
      if (top <= yFeet + stepUp && top > bestY) { bestY = top; bestP = c; }
    }
    if (bestP) return { y: bestY, nx: 0, ny: 1, nz: 0, surface: bestP.surface, platform: bestP };
    const n = normal(x, z);
    return { y: th, nx: n.x, ny: n.y, nz: n.z, surface: surfaceAt(x, z, th, n.y), platform: null };
  }

  /**
   * Push a vertical capsule (radius r, from yFeet to yFeet+hgt) out of colliders horizontally.
   * Returns null or {nx,nz, depth, collider}. Mutates pos.
   */
  resolve(pos, r = 0.45, hgt = 1.6, stepUp = 0.6) {
    let hit = null;
    for (const c of this._near(pos.x, pos.z)) {
      const top = this._top(c), bot = this._bottom(c);
      if (pos.y >= top - stepUp || pos.y + hgt <= bot) continue; // above or below
      if (c.type === 'cyl') {
        const dx = pos.x - c.x, dz = pos.z - c.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        const pen = c.r + r - d;
        if (pen > 0 && d > 1e-5) {
          pos.x += (dx / d) * pen; pos.z += (dz / d) * pen;
          hit = { nx: dx / d, nz: dz / d, depth: pen, collider: c };
        }
      } else {
        const l = this._local(c, pos.x, pos.z, this._lr || (this._lr = { lx: 0, lz: 0 }));
        const lx = l.lx, lz = l.lz;
        const ox = c.hx + r - Math.abs(lx), oz = c.hz + r - Math.abs(lz);
        if (ox > 0 && oz > 0) {
          let nlx = 0, nlz = 0, pen;
          if (ox < oz) { nlx = Math.sign(lx) || 1; pen = ox; } else { nlz = Math.sign(lz) || 1; pen = oz; }
          // rotate normal back to world
          const nx = nlx * c.cos + nlz * c.sin, nz = -nlx * c.sin + nlz * c.cos;
          pos.x += nx * pen; pos.z += nz * pen;
          hit = { nx, nz, depth: pen, collider: c };
        }
      }
    }
    return hit;
  }

  /** Ceiling check: lowest collider bottom above head at (x,z). */
  ceilingAt(x, z, yHead) {
    let best = Infinity;
    for (const c of this._near(x, z)) {
      const bot = this._bottom(c);
      if (bot >= yHead - 0.3 && bot < best && this._contains(c, x, z)) best = bot;
    }
    return best;
  }

  // ---------- anchors ----------
  /** { pos: Vector3 (live, may move), tag, enabled?:()=>bool, onAttach?, id } */
  addAnchor(a) { this.anchors.push(a); return a; }
  removeAnchor(a) { this.anchors = this.anchors.filter((x) => x !== a); }

  // ---------- updrafts ----------
  /** { x,z, y0, height, radius, strength, enabled?:()=>bool, mul?:()=>number, tag } */
  addUpdraft(u) { this.updrafts.push(u); return u; }
  removeUpdraft(u) { this.updrafts = this.updrafts.filter((x) => x !== u); }

  updraftAt(x, y, z) {
    let up = 0, bestS = 0;
    this.lastUpdraft = null;
    for (const u of this.updrafts) {
      if (u.enabled && !u.enabled()) continue;
      const R = u.radius * this.updraftRadiusMul;
      const dx = x - u.x, dz = z - u.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > R * R) continue;
      const y0 = u.y0 ?? height(u.x, u.z);
      const y1 = y0 + u.height;
      if (y < y0 - 5 || y > y1) continue;
      let s = u.strength * (1 - d2 / (R * R));
      if (y > y1 - 20) s *= (y1 - y) / 20;
      if (u.mul) s *= u.mul();
      up += s;
      if (s > bestS) { bestS = s; this.lastUpdraft = u; }
    }
    return up;
  }

  // ---------- jet streams ----------
  /** points: array of Vector3 along the tube (dense, ~4 m apart). enabled: ()=>bool */
  addJet(j) {
    j.radius = j.radius || 12;
    // bounding box for fast reject
    const b = new THREE.Box3().setFromPoints(j.points);
    b.expandByScalar(j.radius + 2);
    j.box = b;
    this.jets.push(j);
    return j;
  }

  /** Returns null or {point, tangent, dist, jet} for nearest active jet within radius. */
  jetAt(p) {
    let best = null;
    for (const j of this.jets) {
      if (j.enabled && !j.enabled()) continue;
      if (!j.box.containsPoint(p)) continue;
      const pts = j.points;
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i], b = pts[i + 1];
        const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
        const l2 = abx * abx + aby * aby + abz * abz;
        let t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / l2;
        t = Math.max(0, Math.min(1, t));
        const cx = a.x + abx * t, cy = a.y + aby * t, cz = a.z + abz * t;
        const d = Math.hypot(p.x - cx, p.y - cy, p.z - cz);
        if (d < j.radius && (!best || d < best.dist)) {
          const l = Math.sqrt(l2);
          best = { point: new THREE.Vector3(cx, cy, cz), tangent: new THREE.Vector3(abx / l, aby / l, abz / l), dist: d, jet: j };
        }
      }
    }
    return best;
  }

  // ---------- wind ----------
  /** Horizontal+vertical wind vector at a point (excluding updraft columns). */
  windAt(x, y, z, out = this._tmp) {
    const calmK = 1 - this.calm * 0.85;
    out.copy(this.globalWind).multiplyScalar(calmK);
    // gust wobble
    const t = this.time;
    out.x += Math.sin(t * 0.7 + x * 0.01) * 0.6 * calmK;
    out.z += Math.cos(t * 0.5 + z * 0.01) * 0.6 * calmK;
    // ridge lift within 40 m of ground
    const gh = height(x, z);
    const agl = y - gh;
    if (agl < 40 && agl > -2) {
      const n = normal(x, z, 4);
      const ws = Math.hypot(out.x, out.z);
      if (ws > 0.01) {
        // wind blowing into upslope: -dot(windH, gradDir) where grad points uphill = -(n.x,n.z)
        const gx = -n.x, gz = -n.z; // uphill direction (unnormalized, magnitude ~ slope)
        const gl = Math.hypot(gx, gz);
        if (gl > 1e-3) {
          const into = Math.max(0, (out.x * gx + out.z * gz) / (ws * gl));
          out.y += 0.6 * into * Math.min(gl * 2, 1) * ws * (1 - agl / 40) * this.ridgeLiftMul;
        }
      }
    }
    return out;
  }

  update(dt) { this.time += dt; }

  // ---------- world edge ----------
  /** Keep a position inside the world edge (바늘바위 with beacon 2 stands 1280 m out, in the south-east corner). Mutates pos. */
  keepInside(pos) {
    const R = Math.hypot(pos.x, pos.z);
    if (R <= EDGE_R) return;
    const lim = edgeRadius(pos.x, pos.z);
    if (R > lim) { const k = lim / R; pos.x *= k; pos.z *= k; }
  }
}

export const physics = new PhysicsWorld();
