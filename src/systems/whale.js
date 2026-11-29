// 늘봄 (the drifting whale corpse) — GDD 1, 4 (1:40), 13 B2, 23 (title), 28.4.
// 1st build: a 40 m bloated whale corpse drifting on a slow orbit over the island (r 700, y >= 300),
// ribs open on one flank, a torn fin, old net ropes trailing below. It exhales ash every so often.
// No back platform in the 1st build. It leaves the sky as soon as the B2 fight can happen: flag
// 'boss.neulbom.open' (bosses.open), quest M09 active (flag 'q.M09'), 'boss.neulbom.dead', or the legacy
// 'neulbom.stranded' / 'neulbom.dead'. The stranded corpse on the salt flats (430, 660) belongs to A4 (bosses)
// from then on, alive or dead; this file never builds one. Hidden while the player is inside the abyss.
//
// API (game.sys.whale): pos (Vector3), visible, spouting, isSpouting(), isVisible(), spoutPos(), mesh
// Events: whale:spout {pos}
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { height } from '../world/heightfield.js';
import { mulberry32 } from '../core/noise.js';
import { Motes } from './bells.js';

const TAU = Math.PI * 2;
const ORBIT_R = 700;
const ORBIT_Y = 300;
const ORBIT_PERIOD = 420;
const EXHALE_EVERY = 52;
const EXHALE_LEN = 8;
const BLOWHOLE = new THREE.Vector3(0, 5.6, 15);
const _v = new THREE.Vector3();
const GONE_FLAGS = ['boss.neulbom.open', 'boss.neulbom.dead', 'neulbom.stranded', 'neulbom.dead'];

function sstep(e0, e1, x) { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); }

function bodyProfile(zn) {
  if (zn >= 0) return Math.pow(Math.max(0, 1 - Math.pow(zn, 2.2)), 0.45);
  const t = -zn;
  return Math.max(0.1, Math.pow(Math.max(0, 1 - Math.pow(t, 1.7)), 0.85));
}

/** Corpse geometry with colours and aFlex (tail sag weight). Local: +z head, +y back. */
function buildCorpseGeometry() {
  const parts = [];
  const rnd = mulberry32(4407);
  const cBelly = new THREE.Color('#5f5a52'), cFlank = new THREE.Color('#7c776e'), cBack = new THREE.Color('#8d887e');
  const cRot = new THREE.Color('#3d3833'), cWound = new THREE.Color('#1d1a18'), tmp = new THREE.Color();
  const finish = (g, colorFn, flexFn) => {
    g = g.index ? g.toNonIndexed() : g;
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    const pos = g.attributes.position.array, n = pos.length / 3;
    const col = new Float32Array(n * 3), flex = new Float32Array(n);
    for (let f = 0; f < n; f += 3) {
      const cx = (pos[f * 3] + pos[f * 3 + 3] + pos[f * 3 + 6]) / 3;
      const cy = (pos[f * 3 + 1] + pos[f * 3 + 4] + pos[f * 3 + 7]) / 3;
      const cz = (pos[f * 3 + 2] + pos[f * 3 + 5] + pos[f * 3 + 8]) / 3;
      colorFn(tmp, cx, cy, cz);
      const j = 1 + (rnd() - 0.5) * 0.1;
      for (let i = f; i < f + 3; i++) {
        col[i * 3] = Math.min(1, tmp.r * j); col[i * 3 + 1] = Math.min(1, tmp.g * j); col[i * 3 + 2] = Math.min(1, tmp.b * j);
        flex[i] = flexFn(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]);
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aFlex', new THREE.BufferAttribute(flex, 1));
    parts.push(g);
  };
  const bodyFlex = (x, y, z) => sstep(-6, -30, z);
  // bloated body, belly sagging, one flank caved in where the ribs show
  {
    const g = new THREE.SphereGeometry(1, 18, 24);
    g.rotateX(Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const ring = Math.sqrt(Math.max(1e-6, 1 - z * z));
      const k = bodyProfile(z) / Math.max(0.02, ring);
      x *= k * 9.4; y *= k * (y > 0 ? 6.6 : 7.4); z *= 28;
      if (y < -3) y -= (y + 3) * -0.25 * Math.max(0, 1 - Math.abs(z) / 20);
      if (x > 4 && z > -14 && z < 8 && y > -4 && y < 4) x -= 2.2 * Math.cos((z + 3) / 11 * 1.57) * Math.cos(y / 4 * 1.57);
      const n = Math.sin(x * 1.7 + z * 0.9) * Math.sin(y * 2.1 - z * 0.5);
      x += n * 0.25; y += n * 0.2;
      p.setXYZ(i, x, y, z);
    }
    g.computeVertexNormals();
    finish(g, (c, x, y, z) => {
      c.copy(cBelly).lerp(cFlank, sstep(-3, 0, y)).lerp(cBack, sstep(1.5, 5, y));
      const rot = Math.sin(x * 0.7 + z * 0.31) * Math.sin(z * 0.23 - y * 0.6);
      if (rot > 0.55) c.lerp(cRot, 0.7);
      if (x > 5 && z > -14 && z < 8 && Math.abs(y) < 4) c.copy(cWound);
    }, bodyFlex);
  }
  const blob = (r, detail, color, x, y, z, sx, sy, sz, ry = 0, rz = 0, flexFn = bodyFlex) => {
    const g = new THREE.IcosahedronGeometry(r, detail);
    g.scale(sx, sy, sz);
    if (rz) g.rotateZ(rz);
    if (ry) g.rotateY(ry);
    g.translate(x, y, z);
    const cc = new THREE.Color(color);
    finish(g, (c) => c.copy(cc), flexFn);
  };
  // exposed ribs across the caved flank
  for (let i = 0; i < 7; i++) {
    const z = -12 + i * 3.1;
    const g = new THREE.TorusGeometry(5.2 - Math.abs(i - 3) * 0.25, 0.32, 4, 10, Math.PI * 0.62);
    g.rotateY(Math.PI / 2);
    g.rotateX(-Math.PI * 0.31);
    g.translate(4.6, 0.4, z);
    finish(g, (c) => c.set('#bdb5a6'), bodyFlex);
  }
  // clouded dead eyes
  for (const s of [-1, 1]) blob(0.8, 1, '#8f8c86', s * 7.1, 0.6, 16.4, 0.6, 0.8, 0.8);
  blob(1, 0, '#2a2622', 0, 5.6, 15, 1.0, 0.3, 0.6);
  // fins: left torn to a stub, right long and limp
  blob(1, 1, '#6a655d', -10.4, -3.2, 6, 2.2, 0.5, 1.8, -0.2, 0.3, () => 0);
  blob(1, 1, '#6f6a62', 12.6, -4.6, 5.6, 4.6, 0.5, 2.2, 0.35, -0.55, () => 0);
  // tail: one fluke lobe gone
  blob(1, 1, '#76716a', -5.2, 0.1, -31, 5.4, 0.55, 2.6, -0.55, 0, () => 1);
  blob(1, 1, '#76716a', 2.4, 0.3, -30.2, 1.8, 0.5, 1.6, 0.4, 0, () => 1);
  // barnacles / salt crust
  for (let i = 0; i < 26; i++) {
    const a = rnd() * TAU, z = (rnd() - 0.5) * 40;
    const r = bodyProfile(z / 28);
    blob(0.35 + rnd() * 0.4, 0, rnd() < 0.5 ? '#9a958a' : '#a8a39a', Math.cos(a) * 9.2 * r, Math.sin(a) * 6.8 * r, z, 1, 0.6, 1);
  }
  // trailing net ropes (hang below the belly, sway with the tail weight)
  for (let i = 0; i < 9; i++) {
    const x = (rnd() - 0.5) * 12, z = -18 + rnd() * 30, L = 18 + rnd() * 34;
    const g = new THREE.CylinderGeometry(0.08, 0.05, L, 3, 4);
    g.translate(x, -6.4 - L / 2, z);
    finish(g, (c) => c.set('#2f2a25'), (px, py) => sstep(-6, -50, py) * 0.6);
  }
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeBoundingSphere();
  return g;
}

export const whaleSystem = {
  name: 'whale',

  init(game) {
    this.game = game;
    this.t = 0;
    this.pos = new THREE.Vector3(0, -5000, 0);
    this.yaw = 0;
    this.visible = true;
    this.spouting = false;
    this._lastExhale = -1;
    this._inside = false;
    this.phase = 1.4;

    this.orbitY = new Float32Array(360);
    for (let i = 0; i < 360; i++) {
      const a = (i / 360) * TAU;
      let mh = 0;
      for (const dr of [-40, 0, 40]) for (const da of [-0.04, 0, 0.04]) mh = Math.max(mh, height(Math.sin(a + da) * (ORBIT_R + dr), Math.cos(a + da) * (ORBIT_R + dr)));
      this.orbitY[i] = Math.max(ORBIT_Y, mh + 70);
    }
    for (let it = 0; it < 20; it++) {
      const c = this.orbitY.slice();
      for (let i = 0; i < 360; i++) this.orbitY[i] = Math.max(c[i], (c[(i + 359) % 360] + 2 * c[i] + c[(i + 1) % 360]) / 4);
    }

    this.uni = { uTime: { value: 0 } };
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uni);
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float aFlex; uniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          {
            float wv = sin(uTime * 0.35 - position.z * 0.05);
            transformed.y += aFlex * aFlex * 1.4 * wv - aFlex * 1.2;
            transformed.x += aFlex * sin(uTime * 0.27 + position.y * 0.04) * 0.9;
          }`);
      // keep a faint silhouette through heavy fog (the corpse is always somewhere in the sky)
      shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
        #ifdef USE_FOG
          #ifdef FOG_EXP2
            float wfog = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
          #else
            float wfog = smoothstep( fogNear, fogFar, vFogDepth );
          #endif
          gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, wfog * 0.84 );
        #endif`);
    };
    mat.customProgramCacheKey = () => 'neulbomCorpse';
    this.mesh = new THREE.Mesh(buildCorpseGeometry(), mat);
    this.mesh.castShadow = false;
    this.mesh.frustumCulled = false;
    this.mesh.name = 'neulbom';
    game.scene.add(this.mesh);

    this.ash = new Motes(game.scene, [{ x: 0, y: -5000, z: 0, radius: 3, height: 40, color: '#5a5650', count: 80, on: false, speed: 0.05 }]);
    this.ash.mat.uniforms.uSize.value = 3.2;
    this.ash.mat.uniforms.uAlpha.value = 0.4;
    this.ash.mat.blending = THREE.NormalBlending;

    game.events.on('flag', (e) => { if (GONE_FLAGS.includes(e?.key) || e?.key === 'q.M09') this._apply(); });
    game.events.on('interior', (e) => { this._inside = !!e.on; this._apply(); });
  },

  // ------------------------------------------------------------------ API
  isSpouting() { return this.spouting; },
  isVisible() { return this.visible; },
  spoutPos(out = new THREE.Vector3()) { return out.copy(BLOWHOLE).applyMatrix4(this.mesh.matrixWorld); },

  /** The sky corpse is gone once the grounded B2 boss exists (or is dead). */
  isGone() {
    const g = this.game;
    if (GONE_FLAGS.some((k) => !!g.flag(k))) return true;
    try { if (g.sys.quests?.isActive?.('M09')) return true; } catch (_) { /* ignore */ }
    const q = g.flag('q.M09');
    return q === 'active' || q === 'done';
  },

  _apply() {
    const gone = this.isGone();
    this.visible = !gone;
    this.mesh.visible = this.visible && !this._inside;
    if (!this.mesh.visible) { this.spouting = false; this._ashOn = false; this.ash.setOn(0, false); }
  },

  _pose(t, out) {
    const a = this.phase + (t / ORBIT_PERIOD) * TAU;
    const i = ((Math.floor(((a % TAU) + TAU) % TAU / TAU * 360)) % 360 + 360) % 360;
    out.set(Math.sin(a) * ORBIT_R, this.orbitY[i] + Math.sin(t * 0.05) * 6, Math.cos(a) * ORBIT_R);
    return a;
  },

  onNewGame() { this.t = 0; this._apply(); },
  onLoad(state) { this.t = (state.playTime || 0) % ORBIT_PERIOD; this._apply(); },

  update(dt, game) {
    this.t += dt;
    this.uni.uTime.value = this.t;
    // quest state can change without a flag event (load, quests resuming): re-check about once a second
    if ((this._chk = (this._chk || 0) - dt) <= 0) { this._chk = 1; if (this.visible === this.isGone()) this._apply(); }
    if (!this.mesh.visible) return;
    const a = this._pose(this.t, this.pos);
    // facing along the orbit (counter-clockwise tangent), slow dead roll
    this.yaw = a + Math.PI / 2;
    this.mesh.position.copy(this.pos);
    this.mesh.rotation.set(Math.sin(this.t * 0.06) * 0.05 - 0.04, this.yaw, 0.22 + Math.sin(this.t * 0.043) * 0.07, 'YXZ');
    // ash exhale
    const k = Math.floor(this.t / EXHALE_EVERY);
    const ph = this.t - k * EXHALE_EVERY;
    const on = ph < EXHALE_LEN;
    if (on !== this.spouting) {
      this.spouting = on;
      if (on && k !== this._lastExhale) { this._lastExhale = k; game.events.emit('whale:spout', { pos: this.spoutPos(_v).clone() }); }
    }
    if (on || this._ashOn) {
      this.mesh.updateMatrixWorld();
      this.spoutPos(_v);
      this.ash.setColumn(0, _v.x, _v.y, _v.z, null, on);
      this._ashOn = on;
    }
    if (on) this.ash.update(dt, game);
  },
};
