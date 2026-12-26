// weaponFx (A2): procedural weapon meshes on the avatar's hand socket, swing trail ribbon, shared particle pool.
// GDD 3.1 (hit particle colors), 3.5 (VFX language), 8.6 (weapon hitbox), 11.1 (weapons).
//
// API (game.sys.weaponFx):
//   burst(pos, kind, n, dir?)  kind: 'sap' | 'ash' | 'paper' | 'amber' | 'spark' | 'shock' (low dust ring: ground slams)
//   emit(pos, n, color, spread, up, life)   legacy game.fx compatible emitter (same pool)
//   meshFor(weaponId) -> Object3D | null,  tipWorld(out) -> Vector3 (current weapon tip, world)
//   offMesh: the second dagger on the avatar's off-hand socket. Hidden while drinking, gliding, swimming and on the title screen.
//   pose(dt, player, avatar, groundY)  called by the avatar once the hands are placed: bends the chain (coiled at rest, straight along the hit line)
// The particle pool is one THREE.Points (<= 1024 particles, one draw call) shared with playerFx via getFxPool(game).
import * as THREE from 'three';
import { mergeParts, xform } from '../player/avatar.js';
import { WEAPONS } from '../data/weapons.js';

// ------------------------------------------------------------------ particle pool
const MAX = 1024;
const KIND = {
  //        colors (mixed by weight)                 speed      up    grav  drag  life        size          alpha shape flutter
  sap:   { cols: [['#1a1410', 0.72], ['#6b625a', 0.28]], sp: [2.4, 5.2], up: 1.6, g: 13, drag: 2.2, life: [0.4, 0.7], size: [0.07, 0.14], a: 0.95, shape: 0, cone: 0.75 },
  ash:   { cols: [['#6b625a', 0.6], ['#8a8178', 0.4]], sp: [0.4, 1.4], up: 0.6, g: -0.25, drag: 1.6, life: [1.0, 1.8], size: [0.1, 0.22], a: 0.5, shape: 0, cone: 1.6 },
  paper: { cols: [['#e9e4d8', 0.8], ['#cfc9bb', 0.2]], sp: [1.8, 3.8], up: 1.8, g: 2.4, drag: 3.2, life: [1.0, 1.6], size: [0.08, 0.13], a: 0.95, shape: 1, cone: 1.0, flutter: 1 },
  amber: { cols: [['#c98a2e', 0.7], ['#8f5f1e', 0.3]], sp: [3.6, 6.0], up: 1.2, g: 9, drag: 1.8, life: [0.55, 0.9], size: [0.08, 0.15], a: 0.95, shape: 0, ring: 1 },
  shock: { cols: [['#6b625a', 0.55], ['#8a8178', 0.45]], sp: [5.5, 8.5], up: 0.5, g: 2.5, drag: 3.6, life: [0.35, 0.65], size: [0.16, 0.3], a: 0.6, shape: 0, ring: 1 },
  spark: { cols: [['#e8eef8', 0.85], ['#ffffff', 0.15]], sp: [5, 9], up: 1.0, g: 6, drag: 3.0, life: [0.14, 0.3], size: [0.04, 0.07], a: 1.0, shape: 2, cone: 0.9 },
};
const _c = new THREE.Color(), _d = new THREE.Vector3(), _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3();
const _kindCols = {};
for (const [k, def] of Object.entries(KIND)) _kindCols[k] = def.cols.map(([hex, w]) => [new THREE.Color(hex), w]);

function rnd(a, b) { return a + Math.random() * (b - a); }

export class FxPool {
  constructor(scene) {
    this.pos = new Float32Array(MAX * 3);
    this.col = new Float32Array(MAX * 3);
    this.size = new Float32Array(MAX);
    this.alpha = new Float32Array(MAX);
    this.shape = new Float32Array(MAX);
    this.vel = new Float32Array(MAX * 3);
    this.life = new Float32Array(MAX);
    this.life0 = new Float32Array(MAX);
    this.a0 = new Float32Array(MAX);
    this.grav = new Float32Array(MAX);
    this.drag = new Float32Array(MAX);
    this.flut = new Float32Array(MAX);
    for (let i = 0; i < MAX; i++) this.pos[i * 3 + 1] = -99999;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aShape', new THREE.BufferAttribute(this.shape, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 600 } }]),
      vertexShader: `
        attribute float aSize; attribute float aAlpha; attribute float aShape;
        varying vec3 vCol; varying float vA; varying float vShape;
        uniform float uScale;
        #include <fog_pars_vertex>
        void main() {
          vCol = color; vA = aAlpha; vShape = aShape;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = clamp(aSize * uScale / max(0.1, -mvPosition.z), 0.0, 96.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: `
        varying vec3 vCol; varying float vA; varying float vShape;
        #include <common>
        #include <fog_pars_fragment>
        void main() {
          vec2 q = gl_PointCoord - 0.5;
          float a;
          if (vShape > 1.5) { a = smoothstep(0.5, 0.0, length(q)); a = a * a; }                       // spark: hot core
          else if (vShape > 0.5) { vec2 r = abs(vec2(q.x * 0.8 + q.y * 0.6, q.y * 0.8 - q.x * 0.6)); a = step(max(r.x, r.y * 1.6), 0.34); } // paper scrap
          else { a = smoothstep(0.5, 0.18, length(q)); }                                                 // soft blob
          a *= vA;
          if (a < 0.02) discard;
          gl_FragColor = vec4(vCol, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
      vertexColors: true, transparent: true, depthWrite: false, fog: true,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    this.points.name = 'fx-pool';
    scene.add(this.points);
    this.i = 0;
    this.alive = 0;
    this._dirty = false;
  }

  _slot() { const i = this.i; this.i = (this.i + 1) % MAX; if (this.life[i] <= 0) this.alive++; return i; }

  _put(i, x, y, z, vx, vy, vz, color, size, alpha, life, grav, drag, shape, flut) {
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 3] = color.r; this.col[i * 3 + 1] = color.g; this.col[i * 3 + 2] = color.b;
    this.size[i] = size; this.alpha[i] = alpha; this.a0[i] = alpha; this.shape[i] = shape;
    this.life[i] = life; this.life0[i] = life; this.grav[i] = grav; this.drag[i] = drag; this.flut[i] = flut;
    this._dirty = true;
  }

  /** Typed burst (GDD 3.1 / 3.5). dir: optional Vector3 (direction of the blow / spray). */
  burst(pos, kind = 'sap', n = 8, dir = null) {
    const K = KIND[kind] || KIND.sap, cols = _kindCols[kind] || _kindCols.sap;
    // settings.fxIntensity ('연출 강도') scales sap (blood) particles
    if (kind === 'sap' || !KIND[kind]) {
      const v = this.game?.settings?.fxIntensity;
      if (v != null && isFinite(+v)) n = Math.round(n * Math.min(1, Math.max(0, +v)));
    }
    n = Math.max(0, Math.min(200, n | 0));
    const hasDir = !!(dir && (dir.x || dir.y || dir.z));
    if (hasDir) _d.copy(dir).normalize(); else _d.set(0, 1, 0);
    // ring basis (perpendicular to dir) for amber bursts
    if (K.ring) {
      if (Math.abs(_d.y) > 0.9) _t1.set(1, 0, 0); else _t1.set(0, 1, 0);
      _t2.crossVectors(_d, _t1).normalize(); _t1.crossVectors(_t2, _d).normalize();
      if (!hasDir) { _t1.set(1, 0, 0); _t2.set(0, 0, 1); }
    }
    for (let k = 0; k < n; k++) {
      const i = this._slot();
      let r = Math.random(), col = cols[0][0];
      for (const [c, w] of cols) { if (r < w) { col = c; break; } r -= w; }
      const sp = rnd(K.sp[0], K.sp[1]);
      let vx, vy, vz;
      if (K.ring) {
        const a = (k / n) * Math.PI * 2 + rnd(-0.15, 0.15);
        vx = (_t1.x * Math.cos(a) + _t2.x * Math.sin(a)) * sp; vy = (_t1.y * Math.cos(a) + _t2.y * Math.sin(a)) * sp + K.up * Math.random(); vz = (_t1.z * Math.cos(a) + _t2.z * Math.sin(a)) * sp;
      } else {
        const c = K.cone;
        vx = (_d.x + (Math.random() - 0.5) * 2 * c) * sp; vy = (_d.y + (Math.random() - 0.5) * 2 * c) * sp + K.up * Math.random(); vz = (_d.z + (Math.random() - 0.5) * 2 * c) * sp;
        if (!hasDir) { vx = (Math.random() - 0.5) * 2 * sp; vz = (Math.random() - 0.5) * 2 * sp; vy = Math.random() * sp * 0.6 + K.up; }
      }
      this._put(i, pos.x + (Math.random() - 0.5) * 0.12, pos.y + (Math.random() - 0.5) * 0.12, pos.z + (Math.random() - 0.5) * 0.12,
        vx, vy, vz, col, rnd(K.size[0], K.size[1]), K.a, rnd(K.life[0], K.life[1]), K.g, K.drag, K.shape, K.flutter ? rnd(2, 5) : 0);
    }
  }

  /** Legacy game.fx.emit(p, n, color, spread, up, life): soft dust puffs of any color. */
  emit(p, n = 8, color = '#6b625a', spread = 2, up = 2, life = 0.8) {
    _c.set(color);
    n = Math.max(0, Math.min(200, n | 0));
    for (let k = 0; k < n; k++) {
      const i = this._slot();
      this._put(i, p.x + (Math.random() - 0.5) * 0.6, p.y + 0.2, p.z + (Math.random() - 0.5) * 0.6,
        (Math.random() - 0.5) * spread, Math.random() * up, (Math.random() - 0.5) * spread,
        _c, rnd(0.14, 0.3), 0.7, life * (0.6 + Math.random() * 0.6), 4, 0.6, 0, 0);
    }
  }

  update(dt) {
    if (!this._dirty && this.alive <= 0) return;
    if (dt <= 0) { if (this._dirty) this._upload(); return; }
    let alive = 0;
    const P = this.pos, V = this.vel;
    for (let i = 0; i < MAX; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) { P[i * 3 + 1] = -99999; this.alpha[i] = 0; continue; }
      alive++;
      const dg = Math.exp(-this.drag[i] * dt);
      V[i * 3] *= dg; V[i * 3 + 2] *= dg; V[i * 3 + 1] = V[i * 3 + 1] * dg - this.grav[i] * dt;
      if (this.flut[i] > 0) { const f = this.flut[i]; const ph = this.life[i] * f * 3 + i; V[i * 3] += Math.sin(ph) * f * dt; V[i * 3 + 2] += Math.cos(ph * 1.3) * f * dt; if (V[i * 3 + 1] < -1.2) V[i * 3 + 1] = -1.2; }
      P[i * 3] += V[i * 3] * dt; P[i * 3 + 1] += V[i * 3 + 1] * dt; P[i * 3 + 2] += V[i * 3 + 2] * dt;
      const k = this.life[i] / this.life0[i];
      this.alpha[i] = this.a0[i] * Math.min(1, k * 2.5);
    }
    this.alive = alive;
    this._upload();
    this._dirty = false;
  }

  _upload() {
    const a = this.geo.attributes;
    a.position.needsUpdate = true; a.color.needsUpdate = true; a.aSize.needsUpdate = true; a.aAlpha.needsUpdate = true; a.aShape.needsUpdate = true;
  }
}

/** One pool per game (created on first use by playerFx or weaponFx). */
export function getFxPool(game) {
  if (!game._fxPool) game._fxPool = new FxPool(game.scene);
  game._fxPool.game = game;
  return game._fxPool;
}

// ------------------------------------------------------------------ weapon meshes (grip at origin, blade along +Y)
const C = {
  steel: '#7d807c', steelDark: '#5d5f5b', tape: '#2a2826', rust: '#6e4a36', strap: '#3b3a36', handle: '#a89f7e',
  wood: '#5a4636', woodSea: '#4e4033', iron: '#5f605c', ironDark: '#4a4a47', edge: '#8a8b86', rope: '#6b6253', salt: '#a8a49a',
};

function buildPipe() {
  const parts = [];
  const L = 1.15;
  parts.push({ geo: new THREE.CylinderGeometry(0.022, 0.022, L, 7), color: C.steel, m: xform([0, L / 2 - 0.2, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.027, 0.027, 0.24, 7), color: C.tape, m: xform([0, -0.06, 0]) });
  // torn ceiling bracket at the far end
  parts.push({ geo: new THREE.CylinderGeometry(0.042, 0.042, 0.016, 8), color: C.steelDark, m: xform([0, L - 0.2, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.05, 0.03, 0.01), color: C.steelDark, m: xform([0.03, L - 0.18, 0], [0, 0, 0.5]) });
  // subway grab strap and triangle handle (old, sun-bleached plastic)
  parts.push({ geo: new THREE.CylinderGeometry(0.03, 0.03, 0.03, 7), color: C.steelDark, m: xform([0, 0.72, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.15, 0.03, 0.006), color: C.strap, m: xform([0.095, 0.69, 0], [0, 0, -0.35]) });
  parts.push({ geo: new THREE.TorusGeometry(0.055, 0.008, 3, 3), color: C.handle, m: xform([0.2, 0.62, 0], [0, 0, Math.PI / 2 + 0.35]) });
  // rust streaks
  parts.push({ geo: new THREE.BoxGeometry(0.046, 0.07, 0.01), color: C.rust, m: xform([0, 0.32, 0.017]) });
  parts.push({ geo: new THREE.BoxGeometry(0.01, 0.12, 0.046), color: C.rust, m: xform([0.017, 0.5, 0]) });
  return { parts, tip: L - 0.2 };
}

function buildSickle() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.02, 0.024, 0.52, 6), color: C.wood, m: xform([0, 0.17, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.026, 0.026, 0.04, 6), color: C.ironDark, m: xform([0, 0.43, 0]) });
  // crescent blade in the local XY plane
  const s = new THREE.Shape();
  const cx = 0.24, cy = 0.4, R = 0.24, cx2 = 0.25, cy2 = 0.37, R2 = 0.19;
  const a0 = Math.PI * 0.95, a1 = -Math.PI * 0.11, N = 9;
  s.moveTo(0.0, 0.42);
  for (let i = 0; i <= N; i++) { const a = a0 + (a1 - a0) * (i / N); s.lineTo(cx + Math.cos(a) * R, cy + Math.sin(a) * R); }
  for (let i = N; i >= 0; i--) { const a = a0 + (a1 - a0) * (i / N) * 0.97; s.lineTo(cx2 + Math.cos(a) * R2, cy2 + Math.sin(a) * R2); }
  s.lineTo(0.02, 0.4);
  const blade = new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false, curveSegments: 1 });
  parts.push({ geo: blade, color: C.iron, m: xform([0, 0, -0.006]) });
  // honed inner edge
  const e = new THREE.Shape();
  for (let i = 0; i <= N; i++) { const a = a0 + (a1 - a0) * (i / N) * 0.97; const x = cx2 + Math.cos(a) * R2, y = cy2 + Math.sin(a) * R2; if (i) e.lineTo(x, y); else e.moveTo(x, y); }
  for (let i = N; i >= 0; i--) { const a = a0 + (a1 - a0) * (i / N) * 0.97; e.lineTo(cx2 + Math.cos(a) * (R2 + 0.016), cy2 + Math.sin(a) * (R2 + 0.016)); }
  parts.push({ geo: new THREE.ExtrudeGeometry(e, { depth: 0.014, bevelEnabled: false, curveSegments: 1 }), color: C.edge, m: xform([0, 0, -0.007]) });
  return { parts, tip: 0.5 };
}

function buildHarpoon() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.022, 0.026, 2.6, 6), color: C.woodSea, m: xform([0, 0.5, 0]) });
  for (const y of [-0.02, 0.12, 1.62, 1.72]) parts.push({ geo: new THREE.CylinderGeometry(0.031, 0.031, 0.05, 6), color: C.rope, m: xform([0, y, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.029, 0.023, 0.14, 6), color: C.ironDark, m: xform([0, 1.86, 0]) });
  parts.push({ geo: new THREE.ConeGeometry(0.036, 0.3, 4), color: C.iron, m: xform([0, 2.07, 0]) });
  parts.push({ geo: new THREE.ConeGeometry(0.016, 0.12, 3), color: C.iron, m: xform([0.035, 1.96, 0], [0, 0, 2.6]) });
  parts.push({ geo: new THREE.ConeGeometry(0.016, 0.12, 3), color: C.iron, m: xform([-0.035, 1.96, 0], [0, 0, -2.6]) });
  // salt crust
  parts.push({ geo: new THREE.BoxGeometry(0.03, 0.05, 0.02), color: C.salt, m: xform([0.018, 0.9, 0.012], [0.3, 0.2, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.022, 0.03, 0.03), color: C.salt, m: xform([-0.016, 1.3, -0.01], [0, 0.4, 0.3]) });
  return { parts, tip: 2.2 };
}

function buildAxe() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.024, 0.031, 1.2, 6), color: C.wood, m: xform([0, 0.35, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.03, 0.03, 0.12, 6), color: C.tape, m: xform([0, -0.12, 0]) });
  const s = new THREE.Shape();
  s.moveTo(-0.03, 0.8); s.lineTo(-0.03, 1.0); s.lineTo(0.06, 1.0); s.lineTo(0.2, 1.09); s.lineTo(0.235, 0.92); s.lineTo(0.215, 0.73); s.lineTo(0.07, 0.82); s.lineTo(-0.03, 0.8);
  parts.push({ geo: new THREE.ExtrudeGeometry(s, { depth: 0.05, bevelEnabled: false, curveSegments: 1 }), color: C.ironDark, m: xform([0, 0, -0.025]) });
  const e = new THREE.Shape();
  e.moveTo(0.2, 1.09); e.lineTo(0.235, 0.92); e.lineTo(0.215, 0.73); e.lineTo(0.198, 0.76); e.lineTo(0.215, 0.92); e.lineTo(0.185, 1.06);
  parts.push({ geo: new THREE.ExtrudeGeometry(e, { depth: 0.054, bevelEnabled: false, curveSegments: 1 }), color: C.edge, m: xform([0, 0, -0.027]) });
  parts.push({ geo: new THREE.BoxGeometry(0.06, 0.16, 0.06), color: C.ironDark, m: xform([-0.055, 0.9, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.04, 0.05, 0.052), color: C.rust, m: xform([0.09, 0.95, 0]) });
  return { parts, tip: 1.0 };
}

// ---- open-world weapons (data/weapons.js: daggers, greatsword, mace, spear, chain)
function buildDaggers() {
  // one blade; its twin is a second mesh on the avatar's off-hand socket (weaponFxSystem.offMesh)
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.018, 0.02, 0.14, 6), color: C.tape, m: xform([0, 0, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.11, 0.02, 0.034), color: C.ironDark, m: xform([0, 0.08, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.026, 0.02, 0.03, 6), color: C.ironDark, m: xform([0, -0.08, 0]) });
  const s = new THREE.Shape();
  s.moveTo(-0.03, 0.09); s.lineTo(0.03, 0.09); s.lineTo(0.026, 0.38); s.lineTo(0, 0.52); s.lineTo(-0.026, 0.38); s.lineTo(-0.03, 0.09);
  parts.push({ geo: new THREE.ExtrudeGeometry(s, { depth: 0.012, bevelEnabled: false, curveSegments: 1 }), color: C.edge, m: xform([0, 0, -0.006]) });
  parts.push({ geo: new THREE.BoxGeometry(0.012, 0.26, 0.016), color: C.steelDark, m: xform([0, 0.23, 0]) });
  return { parts, tip: 0.52 };
}

function buildGreatsword() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.024, 0.026, 0.42, 6), color: C.tape, m: xform([0, -0.06, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.04, 0.03, 0.06, 6), color: C.ironDark, m: xform([0, -0.3, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.36, 0.045, 0.05), color: C.ironDark, m: xform([0, 0.17, 0]) });
  const s = new THREE.Shape();
  s.moveTo(-0.07, 0.19); s.lineTo(0.07, 0.19); s.lineTo(0.062, 1.5); s.lineTo(0, 1.7); s.lineTo(-0.062, 1.5); s.lineTo(-0.07, 0.19);
  parts.push({ geo: new THREE.ExtrudeGeometry(s, { depth: 0.022, bevelEnabled: false, curveSegments: 1 }), color: C.iron, m: xform([0, 0, -0.011]) });
  // fuller and a chipped, rust-eaten edge
  parts.push({ geo: new THREE.BoxGeometry(0.03, 1.1, 0.028), color: C.steelDark, m: xform([0, 0.8, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.02, 0.5, 0.026), color: C.edge, m: xform([0.062, 1.1, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.02, 0.4, 0.026), color: C.edge, m: xform([-0.064, 0.6, 0]) });
  parts.push({ geo: new THREE.BoxGeometry(0.05, 0.12, 0.03), color: C.rust, m: xform([0.045, 0.42, 0]) });
  return { parts, tip: 1.7 };
}

function buildMace() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.022, 0.028, 0.9, 6), color: C.ironDark, m: xform([0, 0.3, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.03, 0.03, 0.2, 6), color: C.tape, m: xform([0, -0.05, 0]) });
  // the reaper's lantern cage as the head: a dark frame around a dull ember core
  parts.push({ geo: new THREE.CylinderGeometry(0.1, 0.085, 0.22, 6), color: C.iron, m: xform([0, 0.86, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.055, 0.055, 0.18, 5), color: '#9a5a2c', m: xform([0, 0.86, 0]) });
  parts.push({ geo: new THREE.ConeGeometry(0.11, 0.1, 6), color: C.ironDark, m: xform([0, 1.02, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.11, 0.11, 0.03, 6), color: C.ironDark, m: xform([0, 0.74, 0]) });
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    parts.push({ geo: new THREE.ConeGeometry(0.025, 0.09, 4), color: C.edge, m: xform([Math.cos(a) * 0.12, 0.86, Math.sin(a) * 0.12], [Math.sin(a) * Math.PI / 2, 0, -Math.cos(a) * Math.PI / 2]) });
  }
  return { parts, tip: 1.05 };
}

function buildSpear() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.02, 0.024, 2.1, 6), color: C.wood, m: xform([0, 0.55, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.028, 0.028, 0.3, 6), color: C.tape, m: xform([0, 0.0, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.03, 0.022, 0.1, 6), color: C.ironDark, m: xform([0, 1.62, 0]) });
  const s = new THREE.Shape();
  s.moveTo(-0.014, 1.66); s.lineTo(0.014, 1.66); s.lineTo(0.05, 1.8); s.lineTo(0, 2.08); s.lineTo(-0.05, 1.8); s.lineTo(-0.014, 1.66);
  parts.push({ geo: new THREE.ExtrudeGeometry(s, { depth: 0.014, bevelEnabled: false, curveSegments: 1 }), color: C.iron, m: xform([0, 0, -0.007]) });
  parts.push({ geo: new THREE.BoxGeometry(0.012, 0.3, 0.018), color: C.edge, m: xform([0, 1.86, 0]) });
  // a faded soldier's pennant tied under the head
  parts.push({ geo: new THREE.BoxGeometry(0.16, 0.09, 0.006), color: '#6e4038', m: xform([0.09, 1.55, 0], [0, 0, -0.25]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.026, 0.026, 0.05, 6), color: C.rust, m: xform([0, -0.5, 0]) });
  return { parts, tip: 2.08 };
}

// The chain bends: one mesh, but every vertex belongs to a piece (role) that is placed on a curve each frame (weaponFxSystem.pose).
// piece 0 = handle (fixed), 1..CHAIN_N = links, CHAIN_N + 1 = hooked head. Links are built around the origin along +Y, 1 m long.
const CHAIN_N = 7, CHAIN_Y0 = 0.18, CHAIN_LEN = 2.3;
function buildChain() {
  const parts = [];
  parts.push({ geo: new THREE.CylinderGeometry(0.024, 0.026, 0.3, 6), color: C.wood, m: xform([0, 0, 0]) });
  parts.push({ geo: new THREE.CylinderGeometry(0.032, 0.032, 0.04, 6), color: C.ironDark, m: xform([0, 0.16, 0]) });
  for (let i = 0; i < CHAIN_N; i++) {
    // a long flat link, every other one a quarter turn (1 m here: pose() scales it to its stretch of the curve)
    const g = new THREE.TorusGeometry(0.5, 0.17, 4, 8).applyMatrix4(xform(null, null, [0.1, 0.78, 0.1])).applyMatrix4(xform(null, [0, i % 2 ? Math.PI / 2 : 0, 0]));
    parts.push({ geo: g, color: i % 3 === 2 ? C.rust : C.iron, role: i + 1 });
  }
  // weighted hooked head: from the last link to the point
  const H = CHAIN_N + 1;
  parts.push({ geo: new THREE.CylinderGeometry(0.045, 0.055, 0.13, 6), color: C.ironDark, m: xform([0, 0.08, 0]), role: H });
  parts.push({ geo: new THREE.ConeGeometry(0.045, 0.17, 4), color: C.edge, m: xform([0, 0.22, 0]), role: H });
  parts.push({ geo: new THREE.ConeGeometry(0.022, 0.13, 3), color: C.edge, m: xform([0.06, 0.07, 0], [0, 0, 2.5]), role: H });
  parts.push({ geo: new THREE.ConeGeometry(0.022, 0.13, 3), color: C.edge, m: xform([-0.06, 0.07, 0], [0, 0, -2.5]), role: H });
  return { parts, tip: CHAIN_LEN };
}
const CHAIN_HEAD = 0.305; // length of the head piece

const BUILDERS = { pipe: buildPipe, sickle: buildSickle, harpoon: buildHarpoon, axe: buildAxe, daggers: buildDaggers, greatsword: buildGreatsword, mace: buildMace, spear: buildSpear, chain: buildChain };

// ------------------------------------------------------------------ trail ribbon (16 verts = 8 samples x 2 edges)
const TRAIL_N = 8;
// 무기 무게(WEAPONS[id].trail)에 따른 궤적: inner(안쪽 가장자리, 0 = 손 .. 1 = 끝. 작을수록 넓다), fade(초, 길이), alpha
export const TRAIL = {
  thin: { inner: 0.68, fade: 0.09, alpha: 0.5 },
  mid:  { inner: 0.5,  fade: 0.12, alpha: 0.6 },
  wide: { inner: 0.32, fade: 0.17, alpha: 0.7 },
};
const TRAIL_COL = new THREE.Color('#d9d4cc');
const TRAIL_COUNTER = new THREE.Color('#d9a45a'); // counter swings (after a parry / just dodge): ember tint

const _cp = Array.from({ length: CHAIN_N + 2 }, () => new THREE.Vector3()); // chain curve: handle end, 6 joints, last link end, point
const _cq = _cp.map(() => new THREE.Vector3());
const _w1 = new THREE.Vector3(), _w2 = new THREE.Vector3(), _w3 = new THREE.Vector3(), _w4 = new THREE.Vector3();
const _mi = new THREE.Matrix4(), _wq = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0);

export const weaponFxSystem = {
  name: 'weaponFx',

  init(game) {
    this.game = game;
    this.pool = getFxPool(game);
    // weapons
    this.weaponMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    this.holder = new THREE.Group(); this.holder.name = 'weapons';
    this.meshes = {};
    this.tips = {};
    for (const [id, build] of Object.entries(BUILDERS)) {
      const { parts, tip } = build();
      const { geometry, roles } = mergeParts(parts);
      const m = new THREE.Mesh(geometry, this.weaponMat);
      m.castShadow = true; m.visible = false; m.name = 'weapon-' + id;
      this.holder.add(m);
      this.meshes[id] = m;
      this.tips[id] = tip;
      if (id === 'chain') {
        geometry.attributes.position.setUsage(THREE.DynamicDrawUsage);
        geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 6); // the curve moves inside this
        this._chain = { mesh: m, base: geometry.attributes.position.array.slice(), roles, k: 0, tip: new THREE.Vector3(0, tip, 0), last: new THREE.Vector3(), side: new THREE.Vector3() };
      }
    }
    // the second dagger: same geometry and material, no shadow of its own (one extra draw call while the daggers are out)
    this.offMesh = new THREE.Mesh(this.meshes.daggers.geometry, this.weaponMat);
    this.offMesh.castShadow = false; this.offMesh.visible = false; this.offMesh.name = 'weapon-daggers-off';
    game.avatar?.offHandSocket?.add(this.offMesh);
    const sock = game.avatar?.handSocket;
    if (sock) sock.add(this.holder); else game.scene.add(this.holder);
    this._shownId = null;

    // trail
    const g = new THREE.BufferGeometry();
    this.tPos = new Float32Array(TRAIL_N * 2 * 3);
    this.tCol = new Float32Array(TRAIL_N * 2 * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.tPos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.tCol, 4).setUsage(THREE.DynamicDrawUsage));
    const idx = [];
    for (let i = 0; i < TRAIL_N - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    g.setIndex(idx);
    this.trail = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true }));
    this.trail.frustumCulled = false; this.trail.visible = false; this.trail.renderOrder = 2; this.trail.name = 'swing-trail';
    game.scene.add(this.trail);
    // samples: inner/outer points + time (ring buffer, newest at head)
    this.sIn = Array.from({ length: TRAIL_N }, () => new THREE.Vector3());
    this.sOut = Array.from({ length: TRAIL_N }, () => new THREE.Vector3());
    this.sT = new Float32Array(TRAIL_N).fill(-9);
    this.head = 0;
    this.clock = 0; this._sampleT = 0; this._wasActive = false; this._heavy = false; this._trail = TRAIL.mid;
  },

  burst(pos, kind = 'sap', n = 8, dir = null) { this.pool?.burst(pos, kind, n, dir); },
  emit(p, n, color, spread, up, life) { this.pool?.emit(p, n, color, spread, up, life); },
  meshFor(id) { return this.meshes?.[id] || null; },
  /** World position of the visible weapon's tip. */
  tipWorld(out = new THREE.Vector3()) {
    const id = this._shownId, m = id && this.meshes[id];
    if (!m) return out.copy(this.game.player.pos);
    return m.localToWorld(id === 'chain' && this._chain ? out.copy(this._chain.tip) : out.set(0, this.tips[id], 0));
  },

  /** Called by avatar.update after the hands are placed. Only the chain changes shape. */
  pose(dt, p, av, groundY) {
    const Ch = this._chain;
    if (!Ch || p.weaponId !== 'chain' || !Ch.mesh.visible || !av?.handSocket) return;
    const a = p.state === 'attack' ? p.attack : null, m = a?.move, n = CHAIN_N + 1;
    const M = this.holder.matrixWorld;
    const end = _w1.set(0, CHAIN_Y0, 0).applyMatrix4(M);
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), rx = -fz, rz = fx;
    // rest: a loose coil hanging under the hand, seen from behind. It sways a little and trails at a run.
    const sp = p.state === 'move' ? p.speed : 0, sway = Math.sin(av.t * (sp > 0.3 ? 7 : 1.6)) * (sp > 0.3 ? 0.05 : 0.015);
    for (let i = 0; i <= n; i++) {
      const u = i / n, th = u * Math.PI * 2 * 1.55, r = 0.15 + 0.03 * u;
      const lat = Math.sin(th) * r + sway * u, down = r * (1 - Math.cos(th)) + 0.1 * u, back = 0.045 * i * 0.6 + sp * 0.02 * u;
      _cq[i].set(end.x + rx * lat - fx * back, end.y - down, end.z + rz * lat - fz * back);
    }
    // stretched: along the hit line while it is live, behind the hand in the windup, taut between the hands on guard
    let want = 0, rate = 14;
    const L = CHAIN_LEN - CHAIN_Y0;
    if (a && m && !m.noHit && a.kind !== 'plunge') {
      const seg = p.weaponSeg, dir = _w2;
      const k = Math.max(0, Math.min(1, (a.t - m.windup) / Math.max(0.01, m.active)));
      if (a.phase === 'active') { want = 1; rate = 60; Ch.k = Math.max(Ch.k, 0.6); dir.copy(seg.tip); if (dt > 0) { _w3.copy(seg.tip).sub(Ch.last); Ch.side.lerp(_w3.lengthSq() > 1e-8 ? _w3.normalize() : _w3.set(0, 0, 0), 0.5); } }
      else if (a.phase === 'windup') { want = 0.85 * Math.min(1, a.t / Math.max(0.01, m.windup) * 1.6); rate = 30; dir.set(0, CHAIN_Y0 + L * 0.8, 0).applyMatrix4(M); Ch.side.set(0, 1.3, 0); }
      else { const q = (a.t - m.windup - m.active) / Math.max(0.01, m.recovery); want = 1 - Math.min(1, q * 2.4); rate = 16; if (p._tipAt) p._tipAt(m, a, 1, dir); else dir.copy(seg.tip); Ch.side.set(0, 0.5, 0); }
      Ch.last.copy(seg.tip);
      const bend = a.phase === 'active' ? 0.55 * (1 - k) + 0.12 : 0.35;
      for (let i = 0; i <= n; i++) {
        const u = i / n, b = Math.sin(Math.PI * u) * bend;
        _cp[i].copy(end).lerp(dir, u).addScaledVector(Ch.side, -b); // the middle lags behind the tip
      }
    } else if (p.state === 'guard' && av.offHandSocket) {
      want = 1; rate = 24;
      const to = av.offHandSocket.getWorldPosition(_w2);
      for (let i = 0; i <= n; i++) { const u = i / n; _cp[i].copy(end).lerp(to, u); _cp[i].y -= Math.sin(Math.PI * u) * 0.16; }
    } else if ((p.state === 'air' && p.plunge) || p.state === 'execute' || a?.kind === 'plunge') {
      want = p.plunge?.phase === 'fold' ? 0.4 : a ? 1 - Math.min(1, a.t * 3) : 0.75; rate = 24;
      const len = p.state === 'execute' ? 0.45 : 0.7;
      for (let i = 0; i <= n; i++) _cp[i].set(0, CHAIN_Y0 + L * len * (i / n), 0).applyMatrix4(M);
    } else for (let i = 0; i <= n; i++) _cp[i].set(0, CHAIN_Y0 + L * 0.8 * (i / n), 0).applyMatrix4(M);
    Ch.k += (want - Ch.k) * (1 - Math.exp(-rate * dt));
    const floor = (p.state === 'air' ? groundY : p.pos.y) + 0.09;
    const inv = _mi.copy(M).invert();
    for (let i = 0; i <= n; i++) { _cq[i].lerp(_cp[i], Ch.k); if (i && _cq[i].y < floor) _cq[i].y = floor; }
    for (let i = 0; i <= n; i++) _cq[i].applyMatrix4(inv);
    // the head keeps its length: the curve stops one head short of its last point
    const hd = _w4.copy(_cq[n]).sub(_cq[n - 1]); if (hd.lengthSq() < 1e-8) hd.set(0, 1, 0); hd.normalize();
    Ch.tip.copy(_cq[n]);
    const hx = _w3.copy(_cq[n]).addScaledVector(hd, -CHAIN_HEAD);
    if (hx.distanceTo(_cq[n - 2]) > 0.02 && _cq[n].distanceTo(_cq[n - 1]) < CHAIN_HEAD) _cq[n - 1].copy(hx);
    const P = Ch.mesh.geometry.attributes.position.array, B = Ch.base, R = Ch.roles;
    let role = -1;
    const org = _w1, dv = _w2;
    let sy = 1, th = 1;
    for (let v = 0; v < R.length; v++) {
      const q = R[v];
      if (q === 0) continue; // handle: fixed
      if (q !== role) {
        role = q;
        if (q <= CHAIN_N) { dv.copy(_cq[q]).sub(_cq[q - 1]); org.copy(_cq[q - 1]).addScaledVector(dv, 0.5); sy = Math.max(0.05, dv.length()) * 1.12; th = 0.75 + 0.25 * Math.min(1, sy / 0.25); }
        else { dv.copy(hd); org.copy(_cq[n]).addScaledVector(hd, -CHAIN_HEAD); sy = 1; th = 1; }
        if (dv.lengthSq() < 1e-10) dv.set(0, 1, 0); else dv.normalize();
        _wq.setFromUnitVectors(UP, dv);
      }
      _t1.set(B[v * 3] * th, B[v * 3 + 1] * sy, B[v * 3 + 2] * th).applyQuaternion(_wq);
      P[v * 3] = org.x + _t1.x; P[v * 3 + 1] = org.y + _t1.y; P[v * 3 + 2] = org.z + _t1.z;
    }
    Ch.mesh.geometry.attributes.position.needsUpdate = true;
  },

  fixed(dt, game) {
    this.clock += dt;
    const p = game.player, seg = p.weaponSeg;
    const active = !!(seg && seg.active && p.attack);
    if (active) {
      if (!this._wasActive) {
        // new swing: collapse the ribbon onto the first sample so it never links two swings
        this._heavy = p.attack.kind === 'heavy' || p.attack.kind === 'skill' || !!p.attack.finisher;
        this._counter = !!p.attack.counter;
        this._trail = TRAIL[WEAPONS[p.attack.weaponId || p.weaponId]?.trail] || TRAIL.mid;
        this._sample(seg, -9, true);
        this._sampleT = 0;
      }
      this._sampleT -= dt;
      if (this._sampleT <= 0) { this._sampleT += this._trail.fade / (TRAIL_N - 1); this.head = (this.head + 1) % TRAIL_N; }
      this._sample(seg, this.clock, false);
    }
    this._wasActive = active;
  },

  _sample(seg, t, fill) {
    // inner edge partway along the weapon line (wider for heavy weapons), outer edge at the tip
    const h = this.head;
    this.sIn[h].lerpVectors(seg.base, seg.tip, this._trail.inner);
    this.sOut[h].copy(seg.tip);
    this.sT[h] = t;
    if (fill) for (let i = 0; i < TRAIL_N; i++) { this.sIn[i].copy(this.sIn[h]); this.sOut[i].copy(this.sOut[h]); this.sT[i] = -9; }
  },

  update(dt, game) {
    const cam = game.camera, cv = game.renderer?.domElement;
    if (cam && cv) this.pool.mat.uniforms.uScale.value = cv.height / (2 * Math.tan((cam.fov * Math.PI) / 360));
    this.pool.update(dt);
    const p = game.player;
    // weapon visibility
    const id = p.weaponId;
    const hide = game.mode === 'title' || p.state === 'swim' || p.state === 'glide';
    const want = hide ? null : (this.meshes[id] ? id : 'pipe');
    if (want !== this._shownId) {
      for (const [k, m] of Object.entries(this.meshes)) m.visible = k === want;
      this._shownId = want;
    }
    this.offMesh.visible = want === 'daggers' && p.state !== 'flask';
    // trail ribbon
    let any = false;
    const P = this.tPos, Cc = this.tCol;
    const heavyMul = this._heavy ? 1.3 : 1, TR = this._trail;
    const TC = this._counter ? TRAIL_COUNTER : TRAIL_COL;
    for (let k = 0; k < TRAIL_N; k++) {
      const i = (this.head - k + TRAIL_N) % TRAIL_N;
      const age = this.clock - this.sT[i];
      let a = this.sT[i] < 0 ? 0 : Math.max(0, 1 - age / TR.fade) * TR.alpha * heavyMul * (1 - k / TRAIL_N * 0.7);
      if (a > 0.004) any = true; else a = 0;
      const vi = k * 2;
      P[vi * 3] = this.sIn[i].x; P[vi * 3 + 1] = this.sIn[i].y; P[vi * 3 + 2] = this.sIn[i].z;
      P[(vi + 1) * 3] = this.sOut[i].x; P[(vi + 1) * 3 + 1] = this.sOut[i].y; P[(vi + 1) * 3 + 2] = this.sOut[i].z;
      Cc[vi * 4] = TC.r; Cc[vi * 4 + 1] = TC.g; Cc[vi * 4 + 2] = TC.b; Cc[vi * 4 + 3] = a * 0.35;
      Cc[(vi + 1) * 4] = TC.r; Cc[(vi + 1) * 4 + 1] = TC.g; Cc[(vi + 1) * 4 + 2] = TC.b; Cc[(vi + 1) * 4 + 3] = a;
    }
    this.trail.visible = any && game.mode !== 'title';
    if (any) { this.trail.geometry.attributes.position.needsUpdate = true; this.trail.geometry.attributes.color.needsUpdate = true; }
  },

  onNewGame() { this._wasActive = false; this.sT.fill(-9); },
  onLoad() { this._wasActive = false; this.sT.fill(-9); },
};

