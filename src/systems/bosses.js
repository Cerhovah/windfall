// Bosses (GDD 13): B1 선별관 '저울', B2 늘봄(좌초 지상전), B4 탁민규(미러), B6 뿌리(P1~P3).
// Each boss is an entity registered with game.sys.enemies (isBoss) so player combat and lock-on work.
// Boss attacks reach the player through game.sys.combat.hitPlayer(boss, atk).
// Shared: phase machine with 1.2 s invulnerable transitions + short rig.playShot, fog walls (box colliders +
// animated mist cylinder) that close on start and open on death, boss bar (hud.setBoss or fallback DOM),
// boss:start / boss:phase / boss:dead events, retry without intro, arena entry triggers.
//
// Public API (game.sys.bosses):
//   start(id, {short}) · abort() · active · open(id) · isOpen(id) · isDead(id) · arenaOf(id)
//   choose(id, optionId)          — quests call this after their own choice UI (B2 'end' | 'sleep')
//   registerMate(m) / unregisterMate(m) — quota mates for B1 '달기': { id, name, pos:Vector3, hp?, hpMax?, onBossHit?(dmg) }
//   pendingChoice                 — { id, pos, options } after B2 dies, until choose() is called
//
// Open world (state.mode 'open', docs/OPEN_WORLD.md): no quest gates. Every boss waits in its arena and the fight starts
// by an explicit challenge at the marker inside the arena (E: bosses.challenge(id); never by proximity; the root needs
// the abyss, which opens at 3 bosses). boss:dead pays OPEN_BOSS_XP / OPEN_BOSS_COIN (first kill) or ×OPEN_BOSS_REMATCH.
// After a rest a defeated boss can be challenged again from a prompt at the arena centre (rematch(id)); B2's choice
// resolves by itself ('end'). The system-voice lines and Hasol's whispers are story-only and stay silent.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { physics } from '../world/physicsWorld.js';
import { height as terrainHeight } from '../world/heightfield.js';
import { patchRestore, patchCharacter } from '../world/restore.js';
import { BOSSES, BOSS_ORDER, BOSS_COMMON, phaseForFraction, harvestProgressStep, letterCount, stageText } from '../data/bosses.js';
import { QUEST_BY_ID } from '../data/quests.js';
import { cycleMul } from '../data/enemies.js';
import { isOpen } from './progress.js';
import { bossOpenName, bossOpenLevel } from '../data/bosses.js';
import { OPEN_BOSS_XP, OPEN_BOSS_COIN, OPEN_BOSS_REMATCH } from '../data/memories.js';

const TAU = Math.PI * 2;
const D2R = Math.PI / 180;
const HAS_DOM = typeof document !== 'undefined';

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _e = new THREE.Euler(), _s = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0), _down = new THREE.Vector3(0, -1, 0);
const _col = new THREE.Color();

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;
const rand = (a, b) => a + Math.random() * (b - a);
const ease = (k) => k * k * (3 - 2 * k);
/** Open world: start distance from the arena centre (default: arena radius − triggerInset). */
export const OPEN_TRIGGER_R = { scale: 14, neulbom: 30, minkyu: 6 };
const FLASH_LEAD = 0.40; // 흰 섬광 → 예상 접촉 (enemies.js와 같은 값)
function angDiff(a, b) { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; }
function yawTo(fx, fz, tx, tz) { return Math.atan2(tx - fx, tz - fz); }
function turnToward(cur, target, maxStep) { return cur + clamp(angDiff(cur, target), -maxStep, maxStep); }

// Palette (GDD 3.1: desaturated earth/ash; red/white only for telegraphs; violet = maleum system; amber = kept/execution)
const COL = {
  paper: '#e9e4d8', paperShade: '#cfc9bb', ink: '#3a3640', bone: '#c9c6bb', salt: '#d8d4c8',
  rot: '#5a625e', rotDark: '#3c4240', belly: '#8e8c84', flesh: '#6f6660', sinew: '#4a3a36',
  cloth: '#4a4641', clothDark: '#2e2c2b', skin: '#9c8a7a', rust: '#6e4a36', iron: '#55575a', wood: '#5e4a3e',
  amber: '#c98a2e', violet: '#8a5cff', tellRed: '#b3261e', tellWhite: '#e8eef8', poison: '#6c7457',
  pastel: '#ecd2c6', pastelGloss: '#e8d7a8', water: '#6f7d80', bark: '#2f2a28',
};
const RED = new THREE.Color(COL.tellRed), WHITE = new THREE.Color(COL.tellWhite), VIOLET = new THREE.Color(COL.violet), BLACK = new THREE.Color(0, 0, 0);

// ------------------------------------------------------------------ geometry / materials
/** Collects transformed primitives into one merged geometry with vertex colors (one draw call). */
class GeoBuilder {
  constructor(keepUv = false) { this.parts = []; this.keepUv = keepUv; }
  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && !(this.keepUv && k === 'uv')) g.deleteAttribute(k);
    if (this.keepUv && !g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    _e.set(rx, ry, rz); _q.setFromEuler(_e);
    _m.compose(_v1.set(x, y, z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    _col.set(color);
    const n = g.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { arr[i * 3] = _col.r; arr[i * 3 + 1] = _col.g; arr[i * 3 + 2] = _col.b; }
    g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    this.parts.push(g);
    return this;
  }
  build() {
    const m = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts.length = 0;
    m.computeBoundingSphere();
    return m;
  }
}

function lambert(color, opts = {}) {
  const m = new THREE.MeshLambertMaterial({ color, flatShading: true, ...opts });
  return patchRestore(m);
}

// Canvas texture: white 마름 paper with official-document text that scrolls (GDD 3.4 마름 소속).
let _docTex = null, _docCanvas = null, _docOpen = null;
/**
 * Paint the paper. Story: the Maleum's office words. 자유 탐험(open): the same ruled sheet with plain ink marks only —
 * no 당도/작황/숙성/수확/낙과, which mean nothing there. Repainted in place, so every material that maps it follows.
 */
function paintDoc(open) {
  if (!_docCanvas || _docOpen === open) return;
  _docOpen = open;
  const g = _docCanvas.getContext('2d');
  g.fillStyle = COL.paper; g.fillRect(0, 0, 256, 256);
  const words = ['수확', '정산', '접수', '선별', '숙성', '당도', '처리 대상', '양호', '정확', '작황', '분류', '이송', '기록', '낙과', '정원', '귀하'];
  g.font = '11px monospace'; g.textBaseline = 'top';
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let y = 4; y < 256; y += 13) {
    g.fillStyle = 'rgba(58,54,64,0.08)'; g.fillRect(0, y + 11, 256, 1);
    let x = 4;
    while (x < 250) {
      const w = words[Math.floor(rnd() * words.length)];
      g.fillStyle = `rgba(58,54,64,${0.22 + rnd() * 0.3})`;
      const wd = g.measureText(w).width || w.length * 11;
      if (open) {
        // neutral marks: a few short strokes where the word was (same rhythm and ink, nothing to read)
        let sx = x;
        for (let i = 0; i < w.length && sx < 250; i++) { const sw = 4 + rnd() * 5; g.fillRect(sx, y + 3 + Math.floor(rnd() * 3), sw, 2 + Math.floor(rnd() * 3)); sx += sw + 2; }
      } else g.fillText(w, x, y);
      x += wd + 6 + rnd() * 10;
    }
  }
  if (_docTex) _docTex.needsUpdate = true;
}
function docTexture() {
  if (_docTex !== null) return _docTex || null;
  if (!HAS_DOM) { _docTex = false; return null; }
  const c = _docCanvas = document.createElement('canvas'); c.width = c.height = 256;
  paintDoc(false);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  _docTex = t;
  return t;
}

/** Text atlas (memory names on white plates) for instanced letter projectiles. */
function buildAtlas(names, cols = 4, rows = 8, tint = '#f1ede4') {
  if (!HAS_DOM) return null;
  const cw = 128, ch = 64;
  const c = document.createElement('canvas'); c.width = cols * cw; c.height = rows * ch;
  const g = c.getContext('2d');
  for (let i = 0; i < cols * rows; i++) {
    const cx = (i % cols) * cw, cy = Math.floor(i / cols) * ch;
    g.fillStyle = tint; g.fillRect(cx + 2, cy + 2, cw - 4, ch - 4);
    g.strokeStyle = 'rgba(58,54,64,0.55)'; g.lineWidth = 2; g.strokeRect(cx + 4, cy + 4, cw - 8, ch - 8);
    const name = names.length ? names[i % names.length] : '';
    if (!name) continue;
    let fs = 26;
    g.font = `${fs}px serif`;
    while (g.measureText(name).width > cw - 16 && fs > 11) { fs -= 2; g.font = `${fs}px serif`; }
    g.fillStyle = '#2a2628'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(name, cx + cw / 2, cy + ch / 2 + 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function atlasMaterial(tex, cols, rows) {
  const m = new THREE.MeshBasicMaterial({ map: tex || null, color: 0xffffff, side: THREE.DoubleSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uGrid = { value: new THREE.Vector2(cols, rows) };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aCell;\nuniform vec2 uGrid;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
      #ifdef USE_MAP
      {
        float cx = mod(aCell, uGrid.x);
        float cy = floor(aCell / uGrid.x);
        vMapUv = vec2((uv.x + cx) / uGrid.x, 1.0 - (cy + 1.0 - uv.y) / uGrid.y);
      }
      #endif`);
  };
  m.customProgramCacheKey = () => 'bossAtlas' + (tex ? 1 : 0);
  return m;
}

/** Small canvas sprite label (overhead sugar meter, name tag). */
function labelSprite(text, color = COL.violet, w = 256, h = 64) {
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, fog: true }));
  spr.userData.canvas = null;
  spr.userData.set = (t, col = color) => {
    if (!HAS_DOM) return;
    if (spr.userData.last === t + col) return;
    spr.userData.last = t + col;
    let c = spr.userData.canvas;
    if (!c) { c = document.createElement('canvas'); c.width = w; c.height = h; spr.userData.canvas = c; }
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, h);
    g.font = '28px "D2Coding", Consolas, monospace'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(8,10,16,0.55)'; g.fillRect(w * 0.12, h * 0.15, w * 0.76, h * 0.7);
    g.fillStyle = col; g.fillText(t, w / 2, h / 2 + 1);
    if (!spr.material.map) { spr.material.map = new THREE.CanvasTexture(c); spr.material.map.colorSpace = THREE.SRGBColorSpace; spr.material.needsUpdate = true; }
    else spr.material.map.needsUpdate = true;
  };
  spr.scale.set(1.6, 0.4, 1);
  spr.userData.set(text, color);
  return spr;
}

// ------------------------------------------------------------------ sound (direct WebAudio primitives, guarded)
function snd(game, kind, vol = 1) {
  const a = game?.audio;
  if (!a || !a.started || typeof a._noise !== 'function' || typeof a._tone !== 'function') return;
  try {
    switch (kind) {
      case 'drum': // red-grain warning: low drum (GDD 3.1)
        a._tone({ freq: 58, type: 'sine', d: 0.55, peak: 0.3 * vol, slideTo: 38 });
        a._noise({ d: 0.22, peak: 0.14 * vol, freq: 140, type: 'lowpass', buf: 'brown' });
        break;
      case 'flash': a._tone({ freq: 2600, type: 'sine', d: 0.07, peak: 0.035 * vol }); break;
      case 'maleum':
        a._tone({ freq: 660, type: 'sine', d: 0.5, peak: 0.05 * vol, detune: -30 });
        a._tone({ freq: 990, type: 'sine', t: (a.ctx?.currentTime || 0) + 0.06, d: 0.45, peak: 0.04 * vol, detune: -45 });
        break;
      case 'slam':
        a._noise({ d: 0.55, peak: 0.36 * vol, freq: 200, type: 'lowpass', buf: 'brown' });
        a._tone({ freq: 50, type: 'sine', d: 0.6, peak: 0.28 * vol, slideTo: 30 });
        break;
      case 'swing': a._noise({ d: 0.22, peak: 0.12 * vol, freq: 900, slideTo: 280, q: 0.9 }); break;
      case 'paper': a._noise({ d: 0.1, peak: 0.08 * vol, freq: 3800, q: 1.2 }); break;
      case 'clink':
        a._tone({ freq: 1750, type: 'triangle', d: 0.14, peak: 0.07 * vol });
        a._noise({ d: 0.06, peak: 0.1 * vol, freq: 4200, q: 3 });
        break;
      case 'roar':
        a._tone({ freq: 74, type: 'sawtooth', a: 0.25, d: 1.9, peak: 0.12 * vol, slideTo: 42, filter: { freq: 320 } });
        a._noise({ a: 0.3, d: 1.6, peak: 0.08 * vol, freq: 260, type: 'lowpass', buf: 'pink' });
        break;
      case 'spout': a._noise({ a: 0.12, d: 1.5, peak: 0.2 * vol, freq: 1400, slideTo: 500, q: 0.5, buf: 'pink' }); break;
      case 'wave': a._noise({ a: 0.3, d: 2.2, peak: 0.22 * vol, freq: 520, type: 'lowpass', q: 0.4, buf: 'pink' }); break;
      case 'crack': a._noise({ d: 0.1, peak: 0.16 * vol, freq: 2200, q: 3 }); break;
      case 'break':
        a._tone({ freq: 320, type: 'triangle', d: 0.4, peak: 0.1 * vol, slideTo: 110 });
        a._noise({ d: 0.3, peak: 0.16 * vol, freq: 900, q: 0.8 });
        break;
      case 'drink':
        for (let i = 0; i < 3; i++) a._noise({ t: (a.ctx?.currentTime || 0) + i * 0.22, d: 0.09, peak: 0.07 * vol, freq: 800, q: 2 });
        break;
      case 'flip': a._noise({ d: 0.3, peak: 0.16 * vol, freq: 600, slideTo: 2200, q: 0.7 }); break;
      case 'shield': a._tone({ freq: 520, type: 'triangle', d: 0.3, peak: 0.06 * vol, slideTo: 390 }); break;
      default: break;
    }
  } catch (_) { /* audio is optional */ }
}

// ------------------------------------------------------------------ ground decals (draped telegraphs)
const DECAL_COLORS = { white: new THREE.Color('#e8eef8'), red: new THREE.Color('#b3261e'), gray: new THREE.Color('#77736c'), violet: new THREE.Color('#8a5cff'), poison: new THREE.Color('#6c7457') };

class Decals {
  constructor(sys, max = 14) {
    this.sys = sys;
    this.items = [];
    for (let i = 0; i < max; i++) {
      const mat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.visible = false; mesh.frustumCulled = false; mesh.renderOrder = 2;
      sys.game.scene.add(mesh);
      this.items.push({ mesh, mat, alive: false, t: 0, dur: 0, base: 0.5, pulse: 0, owner: null });
    }
  }
  _free() {
    let best = null;
    for (const it of this.items) { if (!it.alive) return it; if (!best || it.dur - it.t < best.dur - best.t) best = it; }
    return best;
  }
  /**
   * opts: { kind:'circle'|'ring'|'sector'|'rect', x, z, y (ground hint), r, r0, yaw, arc (rad), w, l,
   *         color:'white'|'red'|'gray'|'violet'|'poison', dur, alpha, pulse, owner }
   */
  show(o) {
    const it = this._free();
    const geo = this._geometry(o);
    it.mesh.geometry.dispose();
    it.mesh.geometry = geo;
    it.mat.color.copy(DECAL_COLORS[o.color || 'white'] || DECAL_COLORS.white);
    it.alive = true; it.t = 0; it.dur = o.dur ?? 1; it.base = o.alpha ?? 0.5; it.pulse = o.pulse ?? 6; it.owner = o.owner || null;
    it.mesh.visible = true;
    return it;
  }
  _geometry(o) {
    const pos = [], col = [], idx = [];
    const yHint = o.y ?? 0, lift = 0.12;
    const ground = (x, z) => this.sys.groundY(x, z, yHint) + lift;
    const edge = (t) => (t > 0.9 ? 1 : 0.32);
    if (o.kind === 'rect') {
      const fx = Math.sin(o.yaw || 0), fz = Math.cos(o.yaw || 0), rx = fz, rz = -fx;
      const us = [0, 0.04, 0.25, 0.5, 0.75, 0.96, 1], vs = [];
      const nl = Math.max(3, Math.ceil(o.l / 2));
      vs.push(0, 0.02); for (let i = 1; i < nl; i++) vs.push(i / nl); vs.push(0.98, 1);
      for (const v of vs) for (const u of us) {
        const x = o.x + fx * v * o.l + rx * (u - 0.5) * o.w, z = o.z + fz * v * o.l + rz * (u - 0.5) * o.w;
        pos.push(x, ground(x, z), z);
        const e = Math.max(Math.abs(u - 0.5) * 2, v < 0.03 || v > 0.97 ? 1 : 0);
        const a = edge(e);
        col.push(1, 1, 1, a);
      }
      const W = us.length;
      for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < W - 1; i++) {
        const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    } else {
      const r1 = o.r, r0 = o.kind === 'ring' ? (o.r0 ?? r1 * 0.8) : 0;
      const a0 = o.kind === 'sector' ? (o.yaw || 0) - (o.arc || Math.PI) / 2 : 0;
      const arc = o.kind === 'sector' ? (o.arc || Math.PI) : TAU;
      // resolution scales down for arena-sized shapes (<= ~1.5k ground samples)
      const segLen = Math.max(1.4, r1 / 12), ringLen = Math.max(1.6, r1 / 14);
      const segs = Math.max(12, Math.ceil(arc * r1 / segLen));
      const radii = [];
      const nr = Math.max(2, Math.ceil((r1 - r0) / ringLen));
      for (let i = 0; i <= nr; i++) radii.push(r0 + (r1 - r0) * 0.94 * (i / nr));
      radii.push(r1);
      for (let ri = 0; ri < radii.length; ri++) {
        const rr = radii[ri];
        for (let si = 0; si <= segs; si++) {
          const a = a0 + arc * (si / segs);
          const x = o.x + Math.sin(a) * rr, z = o.z + Math.cos(a) * rr;
          pos.push(x, ground(x, z), z);
          let e = rr >= r1 * 0.93 ? 1 : 0;
          if (o.kind === 'ring' && ri === 0) e = 1;
          if (o.kind === 'sector' && (si === 0 || si === segs)) e = 1;
          col.push(1, 1, 1, edge(e));
        }
      }
      const W = segs + 1;
      for (let j = 0; j < radii.length - 1; j++) for (let i = 0; i < segs; i++) {
        const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
        idx.push(a, c, b, b, c, d);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
    g.setIndex(idx);
    return g;
  }
  hide(it) { if (!it) return; it.alive = false; it.mesh.visible = false; }
  clear(owner = null) { for (const it of this.items) if (it.alive && (!owner || it.owner === owner)) this.hide(it); }
  update(dt, time) {
    for (const it of this.items) {
      if (!it.alive) continue;
      it.t += dt;
      if (it.t >= it.dur) { this.hide(it); continue; }
      const fin = Math.min(1, it.t / 0.12), fout = Math.min(1, (it.dur - it.t) / 0.15);
      const p = it.pulse > 0 ? 0.75 + 0.25 * Math.sin(time * it.pulse * TAU) : 1;
      it.mat.opacity = it.base * fin * fout * p;
    }
  }
}

// ------------------------------------------------------------------ projectiles (instanced plates)
class ProjPool {
  constructor(sys, { geo, mat, max = 64, atlas = false }) {
    this.sys = sys;
    this.atlas = atlas;
    if (atlas) geo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(max), 1));
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.count = 0; this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sys.game.scene.add(this.mesh);
    this.items = [];
    for (let i = 0; i < max; i++) this.items.push({ alive: false, p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, t: 0, delay: 0, r: 0.5, a: null, owner: null, id: '', spin: 0, roll: 0, cell: 0, scale: 1 });
    this.n = 0;
  }
  spawn(o) {
    let it = null;
    for (const x of this.items) if (!x.alive) { it = x; break; }
    if (!it) return null;
    it.alive = true; it.t = 0;
    it.p.set(o.x, o.y, o.z); it.v.set(o.vx || 0, o.vy || 0, o.vz || 0);
    it.life = o.life ?? 3; it.delay = o.delay || 0; it.r = o.r ?? 0.5; it.a = o.a; it.owner = o.owner; it.id = o.id || 'proj';
    it.spin = o.spin ?? 0; it.roll = Math.random() * TAU; it.cell = o.cell || 0; it.scale = o.scale ?? 1;
    it.hold = o.hold || null; // {x,y,z} hover point while delayed
    it.yHint = o.yHint ?? o.y;
    // volley: blades spawned together share one record. After one of them hits the player the rest of the
    // volley passes through, so a single misread line is one hit, not a forced chain.
    it.volley = o.volley || null; it.spent = false;
    return it;
  }
  clear(owner = null) { for (const it of this.items) if (!owner || it.owner === owner) it.alive = false; }
  fixed(dt, player) {
    const P = player.pos;
    for (const it of this.items) {
      if (!it.alive) continue;
      it.t += dt;
      if (it.delay > 0) { it.delay -= dt; continue; }
      it.p.addScaledVector(it.v, dt);
      it.life -= dt;
      if (it.life <= 0) { it.alive = false; continue; }
      if (((it.t * 120) | 0) % 4 === 0 && it.p.y < this.sys.groundY(it.p.x, it.p.z, it.yHint) - 0.3) { it.alive = false; continue; }
      if (!player.alive || it.spent) continue;
      const cy = clamp(it.p.y, P.y + 0.3, P.y + 1.4);
      const dx = it.p.x - P.x, dy = it.p.y - cy, dz = it.p.z - P.z;
      const rr = it.r + 0.4;
      if (dx * dx + dy * dy + dz * dz < rr * rr) {
        const V = it.volley;
        if (V && it.t < V.guardUntil) { it.spent = true; continue; }
        it.alive = false;
        if (it.owner) {
          const res = this.sys.dealPlayer(it.owner, it.a, it.id, { proj: it });
          // one connected blade spends the rest of its line: the 0.16 s gap is shorter than hitstun + knockback,
          // so later blades would otherwise chain (5 x 16 with no input). Parry/block leave the volley live.
          if (V && res && (res.result === 'hit' || res.result === 'knockdown')) V.guardUntil = Infinity;
        }
      }
    }
  }
  update(dt) {
    let n = 0;
    const cells = this.atlas ? this.mesh.geometry.attributes.aCell : null;
    for (const it of this.items) {
      if (!it.alive) continue;
      it.roll += it.spin * dt;
      const sp = it.v.lengthSq();
      if (sp > 1e-4) {
        _v1.copy(it.v).normalize();
        _q.setFromUnitVectors(_v2.set(0, 0, 1), _v1);
      } else _q.identity();
      _q2.setFromAxisAngle(_v2.set(0, 0, 1), it.roll);
      _q.multiply(_q2);
      const sc = it.delay > 0 ? Math.min(1, it.t / 0.25) * it.scale : it.scale;
      _m.compose(it.p, _q, _s.set(sc, sc, sc));
      this.mesh.setMatrixAt(n, _m);
      if (cells) cells.array[n] = it.cell;
      n++;
    }
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    if (cells) cells.needsUpdate = true;
    this.mesh.visible = n > 0;
  }
}

// ------------------------------------------------------------------ particles (sparks, paper flakes, ash)
class Sparks {
  constructor(sys, max = 256) {
    this.max = max;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 3);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.points = new THREE.Points(g, new THREE.PointsMaterial({ size: 0.2, vertexColors: true, transparent: true, opacity: 0.9, depthWrite: false }));
    this.points.frustumCulled = false;
    sys.game.scene.add(this.points);
    this.p = []; for (let i = 0; i < max; i++) this.p.push({ alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, g: 0, r: 1, gg: 1, b: 1 });
    this.head = 0;
  }
  burst(x, y, z, n, color, speed = 4, life = 0.6, gravity = 6, up = 0.4) {
    _col.set(color);
    for (let i = 0; i < n; i++) {
      const p = this.p[this.head]; this.head = (this.head + 1) % this.max;
      const a = Math.random() * TAU, e = (Math.random() - 0.5) * Math.PI * 0.9 + up;
      const s = speed * (0.4 + Math.random() * 0.6);
      p.alive = true; p.x = x; p.y = y; p.z = z;
      p.vx = Math.cos(a) * Math.cos(e) * s; p.vz = Math.sin(a) * Math.cos(e) * s; p.vy = Math.sin(e) * s;
      p.life = life * (0.6 + Math.random() * 0.4); p.g = gravity;
      p.r = _col.r; p.gg = _col.g; p.b = _col.b;
    }
  }
  update(dt) {
    const P = this.pos, C = this.col;
    let any = false;
    for (let i = 0; i < this.max; i++) {
      const p = this.p[i];
      if (!p.alive) { P[i * 3 + 1] = -1e5; continue; }
      p.life -= dt;
      if (p.life <= 0) { p.alive = false; P[i * 3 + 1] = -1e5; continue; }
      any = true;
      p.vy -= p.g * dt; p.vx *= 0.985; p.vz *= 0.985;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      P[i * 3] = p.x; P[i * 3 + 1] = p.y; P[i * 3 + 2] = p.z;
      const k = Math.min(1, p.life * 3);
      C[i * 3] = p.r * k; C[i * 3 + 1] = p.gg * k; C[i * 3 + 2] = p.b * k;
    }
    this.points.visible = any;
    if (any) { this.points.geometry.attributes.position.needsUpdate = true; this.points.geometry.attributes.color.needsUpdate = true; }
  }
}

// ------------------------------------------------------------------ fog wall (colliders + animated mist)
const FOG_VS = `
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const FOG_FS = `
varying vec2 vUv;
uniform float uTime; uniform float uAlpha; uniform vec3 uColor; uniform float uLow;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(h21(i), h21(i+vec2(1.0,0.0)), f.x), mix(h21(i+vec2(0.0,1.0)), h21(i+vec2(1.0,1.0)), f.x), f.y); }
void main(){
  vec2 p = vec2(vUv.x * 64.0, vUv.y * 5.0);
  float n = vn(p + vec2(uTime * 0.35, -uTime * 0.5)) * 0.6 + vn(p * 2.1 - vec2(uTime * 0.6, uTime * 0.25)) * 0.4;
  float h = vUv.y;
  float band = smoothstep(0.0, uLow, h) * (1.0 - smoothstep(0.35, 1.0, h));
  float a = uAlpha * band * (0.3 + 0.7 * n);
  gl_FragColor = vec4(uColor * (0.85 + 0.15 * n), a);
}`;

function fogMaterial(low = 0.2) {
  return new THREE.ShaderMaterial({
    vertexShader: FOG_VS, fragmentShader: FOG_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide,
    uniforms: { uTime: { value: 0 }, uAlpha: { value: 0 }, uColor: { value: new THREE.Color('#d9d6cf') }, uLow: { value: low } },
  });
}

/**
 * 자유 탐험의 한밤에 그 싸움터의 안개 벽 색에 곱하는 값. 저울과 탁민규는 몸이 밝아 벽이 어두울수록 잘 보인다(1.1~2.1배 → 2~4배).
 * 없는 보스는 1: 늘봄은 몸이 어두워 흰 벽 앞에서 가장 잘 보인다. tools/world.check.mjs 가 잰다.
 */
export const FOG_WALL_NIGHT = { scale: 0.4, minkyu: 0.4 };

class FogWall {
  constructor(sys, arena, night = 1) {
    this.sys = sys; this.arena = arena; this.night = night;
    this.colliders = [];
    this.alpha = 0; this.target = 0;
    // sample the ring to fit the cylinder over uneven ground
    // 내부 싸움터(뿌리): 벽은 바깥을 걷는 동안 처음 만들어지는데, 그때 재면 깊은목 위쪽 산의 높이가 나와 벽이 땅 위에 선다. 바닥 높이를 그대로 쓴다(두 모드 모두)
    const flat = arena.interior;
    let mn = Infinity, mx = -Infinity;
    for (let i = 0; i < 48; i++) {
      const a = (i / 48) * TAU;
      const y = flat ? arena.y : sys.groundY(arena.x + Math.sin(a) * arena.r, arena.z + Math.cos(a) * arena.r, arena.y);
      mn = Math.min(mn, y); mx = Math.max(mx, y);
    }
    this.base = mn - 1.5;
    this.h = (mx - mn) + BOSS_COMMON.fogWallHeight;
    const geo = new THREE.CylinderGeometry(arena.r, arena.r, this.h, 72, 1, true);
    this.mat = fogMaterial(Math.min(0.2, 2.5 / this.h));
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.set(arena.x, this.base + this.h / 2, arena.z);
    this.mesh.visible = false; this.mesh.renderOrder = 3;
    this.color = this.mat.uniforms.uColor.value.clone(); this.dim = 1;
    sys.game.scene.add(this.mesh);
  }
  get closed() { return this.colliders.length > 0; }
  close() {
    if (this.colliders.length) { this.target = 1; return; }
    const A = this.arena, segLen = 4.5;
    const N = Math.ceil((TAU * A.r) / segLen);
    for (let i = 0; i < N; i++) {
      const a = (i / N) * TAU;
      const x = A.x + Math.sin(a) * (A.r + 0.6), z = A.z + Math.cos(a) * (A.r + 0.6);
      const gy = this.sys.groundY(x, z, A.y);
      const c = physics.addCollider({ type: 'box', x, y: gy + 9, z, hx: (TAU * (A.r + 0.6) / N) / 2 + 0.4, hy: 12, hz: 0.6, rotY: a, walkable: false, surface: 'stone', tag: 'bossFog' });
      this.colliders.push(c);
    }
    this.target = 1;
  }
  open(fadeTo = 0.12) {
    for (const c of this.colliders) physics.removeCollider(c);
    this.colliders.length = 0;
    this.target = fadeTo;
  }
  update(dt, time, near) {
    this.alpha += (this.target - this.alpha) * Math.min(1, dt * (this.target > this.alpha ? 2.5 : 0.8));
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uAlpha.value = this.alpha * 0.85;
    // 자유 탐험의 밤: 빛을 받지 않는 흰 벽이 낮 그대로 밝으면 앞에 선 밝은 보스가 묻힌다. 어두운 만큼 벽도 어둡게(실내 싸움터와 이야기 모드는 그대로)
    const g = this.sys.game, dim = isOpen(g) && !this.arena.interior ? 1 - (1 - this.night) * Math.min(1, Math.max(0, g.sky?.nightness || 0)) : 1;
    if (dim !== this.dim) { this.dim = dim; this.mat.uniforms.uColor.value.copy(this.color).multiplyScalar(dim); }
    this.mesh.visible = near && this.alpha > 0.01;
  }
}

// ------------------------------------------------------------------ boss base (entity contract)
/** Extra hittable capsule that shares the owner's HP (whale head/fins, scale plates, ...). */
function makePart(owner, partId, spec) {
  const part = {
    id: owner.id + '.' + partId, partId, kind: owner.kind, isBoss: true, isElite: false, isPart: true, owner,
    pos: new THREE.Vector3(), yaw: 0, radius: spec.radius, height: spec.height,
    dmgMul: spec.dmgMul ?? 1, plungeMul: spec.plungeMul, enabled: true, mesh: null,
    get name() { return owner.name; },
    get hp() { return owner.hp; }, set hp(_) { /* owner is the single source of truth */ },
    get hpMax() { return owner.hpMax; }, set hpMax(_) { /* read-only */ },
    get poise() { return owner.poise; }, set poise(_) { /* read-only */ },
    get poiseMax() { return owner.poiseMax; }, set poiseMax(_) { /* read-only */ },
    get broken() { return owner.broken; }, set broken(_) { /* read-only */ },
    get defense() { return owner.defense; },
    get alive() { return owner.alive && part.enabled; }, set alive(_) { /* read-only */ },
    get attack() { return owner.attack; }, set attack(_) { /* read-only */ },
    applyHit(hit) { return owner.applyHit(hit, part); },
    onParried() { owner.onParried(); },
  };
  return part;
}

class BossBase {
  constructor(sys, def) {
    this.sys = sys; this.game = sys.game; this.def = def;
    this.bossId = def.id;
    this.id = 'boss.' + def.id; this.kind = 'boss.' + def.id;
    this.name = def.name;
    this.isBoss = true; this.isElite = false;
    this.pos = new THREE.Vector3(); this.yaw = 0;
    this.radius = def.radius; this.height = def.height;
    this.hpMax = def.hp; this.hp = def.hp;
    this.poiseMax = def.poiseMax; this.poise = 0; this.broken = false;
    this.alive = false; this.attack = null;
    this.state = 'dormant'; // dormant | intro | fight | transition | dying | dead
    this.phase = 1;
    this.parts = [];
    this.mats = []; this.flashMats = [];
    this.root = null; this.mesh = null;
    this.time = 0; this.registered = false;
    this.windupMul = 1; this.dmgMul = 1;
    this.faceOnStart = true;
    this._resetTimers();
  }
  _resetTimers() {
    this.act = null; this.attack = null; this.cool = 1.2;
    this.invulnT = 0; this.transT = 0; this.introT = 0; this.brokenT = 0; this.poiseIdle = 0;
    this.redT = 0; this.flashT = 0; this.violetT = 0; this.hitFlashT = 0; this.flinchT = 0; this.flinchCd = 0;
    this.dyingT = 0; this._parriedAt = -9;
    this.breaks = 0; this._plunge = { t: -9, dmg: 0, poise: 0 }; this._swing = { id: null, dmg: 0, poise: 0 };
  }
  get stage() { return this.game.state?.sys?.stage || 1; }
  get player() { return this.game.player; }
  get A() { return this.sys.arenaOf(this.bossId); }
  /** 쓰러뜨린 보스인가. 재도전 중(rematching)에는 싸울 수 있게 false를 준다. 저장되는 플래그 boss.<id>.dead는 재도전 중에도 그대로다. */
  get dead() { return !this.rematching && !!this.game.flag?.(`boss.${this.bossId}.dead`); }
  get fighting() { return this.state === 'intro' || this.state === 'fight' || this.state === 'transition'; }
  /** 플레이어 공격을 줄이는 방어(combat이 def/(def+60)로 읽는다). 자유 탐험만: data/bosses.js open.defense. 이야기 모드는 0(def.armor는 피해와 무관하다). */
  get defense() { return this.openTune?.defense || 0; }
  atk(id) { return this.def.attacks[id]; }

  // ---- lifecycle
  /** 메시만 만든다(미리 데우기에서도 부른다). 자리에 놓거나 충돌체를 거는 일은 처음 보일 때(ensureBuilt) 한다. */
  buildMeshes() {
    if (this.root) return;
    this.root = new THREE.Group();
    this.root.name = this.id;
    this.build();
    this.game.scene.add(this.root);
    this.mesh = this.root;
    this.root.visible = false;
  }
  /** 처음 보이는 단계. 메시가 미리 만들어져 있었더라도(prewarm) 여기까지 와야 '나온' 보스로 친다(_shown). */
  ensureBuilt() {
    this.buildMeshes();
    if (this._shown) return;
    this._shown = true;
    this.onFirstShown();
    this.placeAtSpawn();
  }
  /** 보스 몸 재질: 인물 보조광·테두리(world/restore.js patchCharacter)를 얹어 어두운 땅에서도 윤곽이 보인다. */
  mat(color, opts) { const m = patchCharacter(lambert(color, opts), { rim: 1.15, key: 'boss', occlude: true }); this.mats.push(m); return m; }
  register() {
    if (this.registered) return;
    const E = this.game.sys.enemies;
    E?.register?.(this);
    for (const p of this.parts) E?.register?.(p);
    this.registered = true;
  }
  unregister() {
    if (!this.registered) return;
    const E = this.game.sys.enemies;
    E?.unregister?.(this);
    for (const p of this.parts) E?.unregister?.(p);
    this.registered = false;
    const pl = this.game.player;
    if (pl && (pl.lockTarget === this || this.parts.includes(pl.lockTarget))) pl.lockTarget = null;
  }
  resetStats() {
    // 다음 회차: 보스도 체력·피해·붕괴 ×1.4^회차. 싸움을 시작할 때(begin → resetStats) 한 번 정한다.
    // 체력과 붕괴는 수치 자체를 키우므로 출혈·계약·아이템·동료 피해에도 똑같이 버틴다. 피해는 dealPlayer·zoneTick에서 곱한다.
    // 자유 탐험: 보스마다 권장 레벨에 맞춘 체력·피해(data/bosses.js open). hpMul은 체력에, cycMul은 피해에 곱한다.
    const cm = cycleMul(this.game?.state?.loot?.cycle);
    const T = this.openTune = isOpen(this.game) ? (BOSSES[this.bossId]?.open || (this.bossId === 'mumyeong' ? BOSSES.root.open : null)) : null;
    this.hpMul = cm; this.cycMul = cm * (T?.dmg ?? 1);
    this.name = (this.bossId !== 'mumyeong' && T?.name) || this.def.name;
    this.hpMax = Math.round((T?.hp ?? this.def.hp) * cm); this.hp = this.hpMax;
    this.hitHeight = T?.hitHeight; // combat이 읽는 무기 판정 높이(없으면 height)
    this.poiseMax = this._poise0 = Math.round(this.def.poiseMax * cm);
    this.poise = 0; this.broken = false; this.phase = 1;
    this.windupMul = 1; this.dmgMul = 1;
    this._resetTimers();
    this.onResetStats();
  }
  begin(short) {
    this.ensureBuilt();
    this.resetStats();
    this.placeAtSpawn();
    const p = this.player;
    if (this.faceOnStart) this.yaw = yawTo(this.pos.x, this.pos.z, p.pos.x, p.pos.z);
    this.state = 'intro';
    this.introT = short ? BOSS_COMMON.retryShot : BOSS_COMMON.introShot;
    this.invulnT = this.introT;
    this.alive = true;
    this.root.visible = true;
    this.register();
    this.onBegin(short);
  }
  /** Back to dormant (retry after death or abort). */
  reset() {
    this.rematching = false;
    this.unregister();
    this.alive = false;
    this.resetStats();
    this.state = this.dead ? 'dead' : 'dormant';
    if (this._shown) this.placeAtSpawn();
    this.onReset();
  }
  defeat(outcome = 'killed') {
    if (this.state === 'dying' || this.state === 'dead') return;
    this.cancelAct();
    this.broken = false; this.brokenT = 0;
    this.state = 'dying'; this.dyingT = 0;
    this.alive = false;
    this.unregister();
    this.sys.onBossDefeated(this, outcome);
    this.onDefeat(outcome);
  }

  // ---- simulation (120 Hz)
  fixedStep(dt) {
    this.time += dt;
    if (this.redT > 0) this.redT -= dt;
    if (this.flashT > 0) this.flashT -= dt;
    if (this.violetT > 0) this.violetT -= dt;
    if (this.hitFlashT > 0) this.hitFlashT -= dt;
    if (this.state === 'dormant' || this.state === 'dead') { this.idleFixed(dt); return; }
    if (this.invulnT > 0) this.invulnT -= dt;
    if (this.flinchCd > 0) this.flinchCd -= dt;
    switch (this.state) {
      case 'intro':
        this.introT -= dt;
        if (this.introT <= 0) { this.state = 'fight'; this.onFightStart(); }
        break;
      case 'transition':
        this.transT -= dt;
        this.transitionFixed(dt);
        if (this.transT <= 0) { this.state = 'fight'; this.onTransitionEnd(); }
        break;
      case 'fight': {
        if (this.broken) {
          this.brokenT -= dt;
          if (this.brokenT <= 0) { this.broken = false; this.poise = 0; this.game.events.emit('boss:recover', { id: this.bossId }); }
        } else {
          this.poiseIdle += dt;
          if (this.poiseIdle > BOSS_COMMON.poiseDecayDelay) this.poise = Math.max(0, this.poise - BOSS_COMMON.poiseDecayRate * dt);
          if (this.flinchT > 0) this.flinchT -= dt;
          else if (!this.player.alive) this.idleThink(dt);
          else this.think(dt);
          if (this.act) this.tickAct(dt);
        }
        break;
      }
      case 'dying':
        this.dyingT += dt;
        this.dyingFixed(dt);
        break;
      default: break;
    }
    if (this.state !== 'dormant' && this.state !== 'dead') this.hazardsFixed(dt);
  }

  // ---- attacks
  windupOf(a) { return Math.max(BOSS_COMMON.minWindup, (a.windup ?? 0.8) * (this.windupMul || 1)); }
  startAct(id, data = {}, aOverride = null) {
    const a = aOverride || this.atk(id);
    const w = this.windupOf(a);
    const A = { id, a, t: 0, pt: 0, windup: w, active: a.active ?? 0.1, recovery: a.recovery ?? 0.6, phase: 'windup', hits: new Set(), data, n: 0 };
    this.act = A;
    this.attack = {
      id: this.bossId + '.' + id, windup: w, active: A.active, recovery: A.recovery,
      dmg: a.dmg || 0, poiseDmg: a.poiseDmg || 0, unparryable: !!a.unparryable,
      tells: { flash: a.tell === 'flash', redGrain: a.tell === 'red' }, range: a.range ?? a.reach ?? a.length ?? a.radius ?? 3,
      arc: a.arcDeg ?? (a.radius != null && a.range == null ? 360 : 90), move: { dist: a.lunge ?? 0 },
      heavy: !!a.heavy, knockdown: !!a.knockdown, tags: [a.tell || 'none', a.heavy ? 'heavy' : 'light'].concat(a.unparryable ? ['unparryable'] : []),
    };
    // 섬광 예고(§3.1)는 예상 접촉 FLASH_LEAD초 전에 켠다 (tickAct). 돌진은 이동 거리만큼 접촉이 늦어진다.
    const contactDelay = this._contactDelay(a, A.active);
    A.flashAt = a.tell === 'flash' ? Math.max(0, w + contactDelay - FLASH_LEAD) : -1;
    A.flashed = a.tell !== 'flash';
    this.tell(a.tell, w);
    this.game.events.emit('enemy:windup', { enemy: this, attackId: this.attack.id, duration: w, attack: this.attack, contactDelay, flashAt: A.flashAt });
    this.onActStart(A);
    return A;
  }
  // 빨간/보라 예고는 막을 수 없는 경고라 윈드업 시작에 켠다. 흰 섬광은 tickAct가 A.flashAt에 켠다.
  tell(kind, dur) {
    if (kind === 'red') { this.redT = dur; snd(this.game, 'drum'); }
    else if (kind === 'maleum') { this.violetT = dur; snd(this.game, 'maleum'); }
  }
  /** 활성 시작부터 접촉까지의 예상 시간(초). 짧은 전진(≤1.2 m)은 0. */
  _contactDelay(a, active) {
    const L = a.lunge ?? 0, p = this.player;
    if (!(L > 1.2) || !p?.pos) return 0;
    const reach = (a.length ?? a.range ?? a.reach ?? 3) + 0.4;
    const d = Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
    const act = Math.max(0.05, active || 0.1);
    return Math.min(act, Math.max(0, (d - reach) / (L / act)));
  }
  tickAct(dt) {
    const A = this.act;
    A.t += dt; A.pt += dt;
    if (!A.flashed && A.t >= A.flashAt) { A.flashed = true; this.flashT = 0.1; snd(this.game, 'flash'); }
    if (A.phase === 'windup' && A.t >= A.windup) {
      A.phase = 'active'; A.pt = 0;
      this.game.events.emit('enemy:attack', { enemy: this, attackId: this.attack?.id });
      this.onActive(A);
    } else if (A.phase === 'active' && A.t >= A.windup + A.active) {
      A.phase = 'recovery'; A.pt = 0;
      this.onRecovery(A);
    }
    if (this.act !== A) return;
    this.actTick(A, dt);
    if (this.act === A && A.phase === 'recovery' && A.t >= A.windup + A.active + A.recovery) this.endAct();
  }
  endAct() {
    const A = this.act;
    this.act = null; this.attack = null;
    const cd = this.def.cooldown || { min: 1, max: 1.6 };
    this.cool = rand(cd.min, cd.max);
    this.onActEnd(A);
  }
  cancelAct() {
    if (this.act) this.onActCancel(this.act);
    this.act = null; this.attack = null; this.redT = 0; this.violetT = 0;
  }

  // ---- spatial tests (player capsule radius 0.4)
  baseY() { return this.pos.y; }
  feetOk(band) { return band == null || this.sys.feetAbove() <= band; }
  verticalOk(y0 = this.baseY(), up = 4) { const py = this.player.pos.y; return py > y0 - 1.6 && py < y0 + up; }
  testCircle(x, z, r, band = null, y0 = this.baseY(), up = 4) {
    const p = this.player.pos, dx = p.x - x, dz = p.z - z, rr = r + 0.4;
    return dx * dx + dz * dz <= rr * rr && this.feetOk(band) && this.verticalOk(y0, up);
  }
  testArc(cx, cz, yaw, range, arcRad, band = null, y0 = this.baseY(), up = 4) {
    const p = this.player.pos, dx = p.x - cx, dz = p.z - cz;
    const d = Math.hypot(dx, dz);
    if (d > range + 0.4) return false;
    if (d > 0.8 && Math.abs(angDiff(yaw, Math.atan2(dx, dz))) > arcRad / 2 + Math.asin(Math.min(1, 0.4 / d))) return false;
    return this.feetOk(band) && this.verticalOk(y0, up);
  }
  testRect(x, z, yaw, len, w, band = null, y0 = this.baseY(), up = 4) {
    const p = this.player.pos, dx = p.x - x, dz = p.z - z;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const along = dx * fx + dz * fz, side = dx * fz - dz * fx;
    return along >= -0.4 && along <= len + 0.4 && Math.abs(side) <= w / 2 + 0.4 && this.feetOk(band) && this.verticalOk(y0, up);
  }
  hitOnce(A, a, extra = {}) {
    if (A.hits.has('p')) return null;
    A.hits.add('p');
    return this.sys.dealPlayer(this, a, this.bossId + '.' + A.id, extra);
  }
  distToPlayer() { const p = this.player.pos; return Math.hypot(p.x - this.pos.x, p.z - this.pos.z); }
  yawToPlayer() { const p = this.player.pos; return yawTo(this.pos.x, this.pos.z, p.x, p.z); }
  /** Keep a point inside the arena (horizontal). */
  clampArena(v, inset = 2) {
    const A = this.A; const dx = v.x - A.x, dz = v.z - A.z, d = Math.hypot(dx, dz), m = A.r - inset;
    if (d > m) { v.x = A.x + (dx / d) * m; v.z = A.z + (dz / d) * m; }
    return v;
  }

  // ---- receiving hits
  invulnerable(/* part, hit */) { return false; }
  preHit(/* hit, part */) { return null; }
  applyHit(hit = {}, part = null) {
    if (!this.alive || this.state === 'dying' || this.state === 'dead') return { killed: false, broke: false, ignored: true, dmg: 0 };
    if (this.invulnT > 0 || this.state === 'intro' || this.state === 'transition' || this.invulnerable(part, hit)) {
      this.sys.clinkAt(part || this);
      return { killed: false, broke: false, ignored: true, dmg: 0 };
    }
    const pre = this.preHit(hit, part);
    if (pre) return pre;
    // GDD 8.8 x0.85 is applied by combat (hitDamage boss:true). Only a source that explicitly says it did not reduce gets it here.
    let dmg = this._plungeBase((hit.dmg || 0) * (hit.bossReduced === false ? BOSS_COMMON.damageTakenMul : 1), hit) * (part?.dmgMul ?? 1);
    if (hit.kind === 'plunge' && part?.plungeMul) dmg *= part.plungeMul;
    let hitPoise = hit.poiseDmg || 0;
    if (hit.kind === 'plunge' && this.openTune) {
      const one = this._plungeOnce(dmg, hitPoise);
      if (!one) return { killed: false, broke: false, ignored: true, dmg: 0 };
      dmg = one.dmg; hitPoise = one.poise;
    } else if (hit.swing && this.openTune) {
      const one = this._swingOnce(hit.swing, dmg, hitPoise);
      if (!one) return { killed: false, broke: false, ignored: true, touched: true, dmg: 0 }; // 닿기는 했다(저울이 접시에 닿은 횟수를 센다)
      dmg = one.dmg; hitPoise = one.poise;
    }
    let broke = false;
    const executing = hit.kind === 'execute';
    const wasBroken = this.broken;
    this.hitFlashT = 0.08;
    this.applyDamage(dmg, hit, part);
    if (this.state === 'dying' || this.state === 'dead') return { killed: true, broke: false, dmg };
    if (executing && wasBroken) {
      this.broken = false; this.brokenT = 0; this.poise = 0;
      this.onExecuted(hit);
    } else if (!this.broken && !executing) {
      let pd = hitPoise;
      if (hit.back) pd *= 1.5;
      this.poise += pd; this.poiseIdle = 0;
      if (this.poise >= this.poiseMax) { broke = true; this.enterBroken(); }
      else this.flinchCheck(pd, hit);
    }
    this.game.events.emit('boss:hit', { id: this.bossId, dmg, part: part?.partId || null, kind: hit.kind });
    return { killed: this.state === 'dying' || this.state === 'dead', broke, dmg };
  }
  /** 자유 탐험: 내려찍기의 높이 배율은 보스에게 ×2까지만 듣는다(부위 배율을 곱하기 전, 방어를 뺀 공격력 기준). */
  _plungeBase(dmg, hit) {
    if (hit.kind !== 'plunge' || !this.openTune) return dmg;
    const ap = +this.game.sys.combat?.weaponAP?.();
    if (!(ap > 0)) return dmg;
    const def = this.defense, mit = hit.bossReduced === false ? 0 : Math.min(0.7, def / (def + 60)); // 계약 내려찍기(bossReduced:false)는 방어를 거치지 않은 값이다
    return Math.min(dmg, BOSS_COMMON.openPlunge.mul * ap * BOSS_COMMON.damageTakenMul * (1 - mit));
  }
  /**
   * 자유 탐험: 부위 배율까지 곱한 뒤 최대 체력의 12%로 자른다. 몸·접시·숨구멍처럼 여러 부위가 한 번에 맞아도
   * 한 번의 내려찍기는 한 번의 타격이므로, 먼저 들어간 몫보다 센 만큼만 더한다. 더할 것이 없으면 null.
   */
  _plungeOnce(dmg, poise) {
    const C = BOSS_COMMON.openPlunge, P = this._plunge;
    if (this.time < P.t || this.time - P.t > C.window) { P.t = this.time; P.dmg = 0; P.poise = 0; }
    const cap = Math.min(dmg, this.hpMax * C.hpFrac);
    const d = Math.max(0, cap - P.dmg), q = Math.max(0, poise - P.poise);
    if (d <= 0 && q <= 0) return null;
    P.dmg += d; P.poise += q;
    return { dmg: d, poise: q };
  }
  /**
   * 자유 탐험: 한 번 휘두른 무기가 몸과 접시, 몸통과 지느러미처럼 여러 부위에 닿아도 가장 센 부위 하나의 피해다.
   * 나중에 닿은 부위가 더 세면 그 차이만 더한다. 더할 것이 없으면 null. swing: 한 번의 휘두름을 가리키는 표(combat이 넘긴다).
   */
  _swingOnce(swing, dmg, poise) {
    const P = this._swing;
    if (P.id !== swing) { P.id = swing; P.dmg = 0; P.poise = 0; }
    const d = Math.max(0, dmg - P.dmg), q = Math.max(0, poise - P.poise);
    if (d <= 0 && q <= 0) return null;
    P.dmg += d; P.poise += q;
    return { dmg: d, poise: q };
  }
  applyDamage(dmg, hit, part) {
    if (dmg <= 0) return;
    this.hp = Math.max(0, this.hp - dmg);
    this.onDamaged(dmg, hit, part);
    if (this.state === 'dying' || this.state === 'dead') return;
    this.checkPhase();
    if (this.hp <= 0 && (this.state === 'fight' || this.state === 'transition')) this.onZeroHp(hit);
  }
  onZeroHp() { this.defeat('killed'); }
  checkPhase() {
    if (this.state !== 'fight') return;
    const idx = phaseForFraction(this.def, this.hp / this.hpMax) + 1;
    if (idx > this.phase && this.hp > 0) this.enterPhase(idx);
  }
  enterPhase(n) {
    this.phase = n;
    this.cancelAct();
    this.broken = false; this.brokenT = 0; this.poise = 0; this.flinchT = 0;
    this.state = 'transition';
    this.transT = BOSS_COMMON.phaseInvuln; this.invulnT = this.transT;
    this.sys.clearHostile(this);
    this.sys.phaseShot(this);
    this.game.events.emit('boss:phase', { id: this.bossId, phase: n });
    this.onPhase(n);
  }
  enterBroken() {
    this.cancelAct();
    // 자유 탐험: 한 싸움에서 붕괴가 되풀이될수록 다음 붕괴가 멀어진다(×1.2씩, 게이지는 가득 찬 채로 보인다)
    if (this.openTune && !this.broken) { this.breaks++; this.poiseMax = Math.round(this._poise0 * BOSS_COMMON.openBreakGrow ** this.breaks); this.poise = this.poiseMax; }
    this.broken = true; this.brokenT = BOSS_COMMON.breakTime;
    snd(this.game, 'break');
    this.sys.sparks.burst(this.pos.x, this.pos.y + this.height * 0.6, this.pos.z, 18, COL.paper, 5, 0.8);
    this.game.events.emit('enemy:broken', { enemy: this });
    this.game.events.emit('boss:broken', { id: this.bossId });
    this.onBroken();
  }
  flinchCheck(/* pd, hit */) { }
  onParried() {
    if (this.time - this._parriedAt < 0.05) return;
    this._parriedAt = this.time;
    if (!this.alive || this.broken) return;
    this.poise += BOSS_COMMON.parryPoise; this.poiseIdle = 0;
    this.onParriedHook();
    if (this.poise >= this.poiseMax) this.enterBroken();
  }

  // ---- visuals
  updateVisual(dt) {
    let c = null, k = 0;
    if (this.redT > 0) { c = RED; k = 0.5 + 0.5 * Math.abs(Math.sin(this.time * 29)) * (0.55 + 0.45 * Math.random()); }
    else if (this.violetT > 0) { c = VIOLET; k = 0.35 + 0.25 * Math.sin(this.time * 14); }
    else if (this.hitFlashT > 0) { c = WHITE; k = 0.22; }
    else if (this.broken) { c = WHITE; k = 0.06 + 0.06 * Math.sin(this.time * 6); }
    for (const m of this.mats) { if (c) m.emissive.copy(c).multiplyScalar(k); else m.emissive.copy(BLACK); }
    if (this.flashT > 0) { const f = 1.6 * (this.flashT / 0.1); for (const m of this.flashMats) m.emissive.copy(WHITE).multiplyScalar(f); }
    this.animate(dt);
  }

  // ---- hooks (subclasses override)
  build() { }
  looseMeshes() { return []; } // root 밖에 따로 붙는 메시(표식·물결·바닥…): 미리 데우기가 함께 그린다
  onFirstShown() { } // 물리 충돌체처럼 싸움터에 실제로 놓이는 것
  placeAtSpawn() { const A = this.A; this.pos.set(A.x, this.sys.groundY(A.x, A.z, A.y), A.z); }
  onResetStats() { }
  onBegin() { }
  onFightStart() { }
  onReset() { }
  onDefeat() { }
  onPhase() { }
  onTransitionEnd() { }
  onBroken() { }
  onExecuted() { }
  onParriedHook() { }
  onDamaged() { }
  onActStart() { }
  onActive() { }
  onRecovery() { }
  onActEnd() { }
  onActCancel() { }
  actTick() { }
  think() { }
  idleThink() { }
  idleFixed() { }
  transitionFixed() { }
  dyingFixed() { }
  hazardsFixed() { }
  animate() { }
}

// ================================================================== B1 선별관 '저울'
class ScaleBoss extends BossBase {
  constructor(sys) {
    super(sys, BOSSES.scale);
    this.plateParts = [makePart(this, 'plateL', { radius: 1.25, height: 0.7, dmgMul: 1 }), makePart(this, 'plateR', { radius: 1.25, height: 0.7, dmgMul: 1 })];
    this.parts.push(...this.plateParts);
    this.armT = [new THREE.Vector3(-1.75, 0.9, 0.25), new THREE.Vector3(1.75, 0.9, 0.25)];
    this.armGoal = [new THREE.Vector3(), new THREE.Vector3()];
    this.discs = [];
    this.weigh = null;
    this.quota = null;
    this.walkPhase = 0; this.lean = 0; this.twist = 0; this.twistGoal = 0;
  }
  build() {
    const R = this.root;
    const tex = docTexture();
    this.matPaper = this.mat(COL.paper, tex ? { map: tex } : {});
    this.matDark = this.mat(COL.clothDark);
    this.matIron = this.mat(COL.iron);
    this.flashMats.push(this.matIron);
    // legs
    this.legs = [];
    for (const s of [-1, 1]) {
      const g = new THREE.Group(); g.position.set(s * 0.45, 2.1, 0);
      const b = new GeoBuilder();
      b.add(new THREE.BoxGeometry(0.3, 2.1, 0.3), COL.paperShade, 0, -1.05, 0);
      b.add(new THREE.BoxGeometry(0.5, 0.14, 0.75), COL.ink, 0, -2.05, 0.12);
      b.add(new THREE.BoxGeometry(0.4, 0.5, 0.4), COL.paperShade, 0, -0.95, 0, 0.1, 0, 0);
      const m = new THREE.Mesh(b.build(), this.mat(0xffffff, { vertexColors: true }));
      m.castShadow = true; g.add(m); R.add(g); this.legs.push(g);
    }
    // torso (stacked official panels)
    this.torso = new THREE.Group(); this.torso.position.set(0, 2.1, 0); R.add(this.torso);
    const tb = new GeoBuilder(true);
    const tiers = [[1.4, 0.55, 0.25, 0.9], [1.7, 0.5, 0.75, 1.0], [1.95, 0.5, 1.2, 1.05], [1.6, 0.42, 1.62, 0.95]];
    tiers.forEach(([w, h, y, d], i) => tb.add(new THREE.BoxGeometry(w, h, d), '#ffffff', 0, y, 0, 0, (i % 2 ? 0.06 : -0.05), 0));
    for (let i = 0; i < 9; i++) { // hanging skirt of documents
      const a = (i / 9) * TAU;
      tb.add(new THREE.BoxGeometry(0.62, 1.2, 0.05), '#f2eee6', Math.sin(a) * 0.72, -0.35, Math.cos(a) * 0.5, 0.12 * Math.cos(a), a, 0);
    }
    tb.add(new THREE.BoxGeometry(0.84, 1.05, 0.08), '#ffffff', 0, 2.25, 0.12); // window-panel face
    const torsoMesh = new THREE.Mesh(tb.build(), this.matPaper);
    torsoMesh.castShadow = true;
    this.torso.add(torsoMesh);
    const db = new GeoBuilder();
    db.add(new THREE.BoxGeometry(0.6, 0.08, 0.04), COL.ink, 0, 2.3, 0.17); // eye slit
    db.add(new THREE.BoxGeometry(0.04, 0.9, 0.04), COL.ink, 0, 2.2, 0.17);
    db.add(new THREE.BoxGeometry(3.6, 0.16, 0.2), COL.iron, 0, 1.75, 0); // balance beam
    db.add(new THREE.CylinderGeometry(0.12, 0.12, 0.5, 6), COL.iron, 0, 1.95, 0);
    db.add(new THREE.ConeGeometry(0.16, 0.5, 5), COL.iron, 0, 2.95, 0); // needle
    this.torso.add(new THREE.Mesh(db.build(), this.mat(0xffffff, { vertexColors: true })));
    // arms: chain + plate (IK toward a target point)
    this.arms = [];
    for (const s of [-1, 1]) {
      const pivot = new THREE.Group(); pivot.position.set(s * 1.75, 1.75, 0);
      const chainGeo = new THREE.CylinderGeometry(0.05, 0.05, 1, 5); chainGeo.translate(0, -0.5, 0);
      const chain = new THREE.Mesh(chainGeo, this.matIron);
      const plate = new THREE.Group();
      const pts = [new THREE.Vector2(0, 0), new THREE.Vector2(0.9, 0.05), new THREE.Vector2(1.15, 0.25), new THREE.Vector2(1.18, 0.32), new THREE.Vector2(1.0, 0.18), new THREE.Vector2(0, 0.12)];
      const plateMesh = new THREE.Mesh(new THREE.LatheGeometry(pts, 14), this.matIron);
      plateMesh.position.y = -0.2; plateMesh.castShadow = true;
      const hooks = new THREE.Mesh(new THREE.ConeGeometry(0.9, 0.9, 3, 1, true), this.matIron);
      hooks.position.y = 0.3; hooks.rotation.x = Math.PI;
      plate.add(plateMesh, hooks);
      pivot.add(chain, plate);
      this.torso.add(pivot);
      this.arms.push({ pivot, chain, plate, plateMesh, hooks, side: s, attached: true });
    }
    // weigh marker (white downward cone over the measured target)
    this.marker = new THREE.Mesh(new THREE.ConeGeometry(0.28, 0.6, 4), new THREE.MeshBasicMaterial({ color: COL.tellWhite, transparent: true, opacity: 0.9, depthWrite: false }));
    this.marker.rotation.x = Math.PI; this.marker.visible = false;
    this.game.scene.add(this.marker);
  }
  looseMeshes() { return [this.marker]; }
  onResetStats() {
    this.weigh = null; this.quota = null; this.weighT = 6; this.discT = 4; this.lean = 0; this.twist = 0; this.twistGoal = 0;
    if (this.marker) this.marker.visible = false;
    this._reattachPlates();
  }
  onReset() { this.clearHazards(); }
  clearHazards() {
    if (this.quota?.decal) this.sys.decals.hide(this.quota.decal);
    if (this.quota?.painted) this.game.restore?.paint?.(this.quota.px, this.quota.pz, this.quota.pr, 'B', 0);
    this.quota = null;
    if (this.marker) this.marker.visible = false;
    this.weigh = null;
  }
  _reattachPlates() {
    if (!this.arms) return;
    for (const d of this.discs) { this.game.scene.remove(d.group); }
    this.discs.length = 0;
    for (const a of this.arms) {
      if (!a.attached) { a.plate.add(a.plateMesh); a.plateMesh.position.set(0, -0.2, 0); a.plateMesh.rotation.set(0, 0, 0); a.attached = true; }
      a.hooks.visible = true; a.plateMesh.visible = true;
    }
  }
  _detachPlates() {
    for (const a of this.arms) {
      if (!a.attached) continue;
      a.attached = false;
      const g = new THREE.Group();
      a.plateMesh.getWorldPosition(_v1);
      g.position.copy(_v1);
      a.plate.remove(a.plateMesh);
      a.plateMesh.position.set(0, 0, 0); a.plateMesh.rotation.set(Math.PI / 2, 0, 0);
      g.add(a.plateMesh);
      this.game.scene.add(g);
      this.discs.push({ group: g, pos: g.position.clone(), vel: new THREE.Vector3(), state: 'home', t: 0, bounces: 0, side: a.side, hits: new Set(), spin: 0, a: null });
    }
  }
  // ----- AI
  think(dt) {
    const d = this.distToPlayer(), yp = this.yawToPlayer(), def = this.def;
    if (this.act) {
      if (this.act.phase === 'windup' && this.act.id !== 'sweep') this.yaw = turnToward(this.yaw, this._faceYaw(), def.turnRate * 0.6 * dt);
      return;
    }
    if (this.weigh) { this._weighThink(dt); return; }
    this.weighT -= dt;
    this.yaw = turnToward(this.yaw, yp, def.turnRate * dt);
    if (d > 4.0) this._walkToward(this.player.pos, def.walkSpeed, dt, 3.6);
    this.cool -= dt;
    if (this.cool > 0) return;
    if (this.weighT <= 0) { this._startWeigh(); return; }
    const p2 = this.phase >= 2;
    if (p2 && d > 6 && Math.random() < 0.65) { this.startAct('ledger'); return; }
    if (d < 5.6) {
      if (Math.random() < 0.58) {
        const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
        const p = this.player.pos, side = (p.x - this.pos.x) * fz - (p.z - this.pos.z) * fx;
        this.startAct('slam', { side: side >= 0 ? 1 : -1 });
      } else this.startAct('sweep');
      return;
    }
    if (p2 && Math.random() < 0.4) { this.startAct('ledger'); return; }
    this.cool = 0.25;
  }
  _faceYaw() {
    const W = this.weigh;
    if (W && W.target !== 'player') return yawTo(this.pos.x, this.pos.z, W.target.pos.x, W.target.pos.z);
    return this.yawToPlayer();
  }
  _walkToward(target, speed, dt, stopAt) {
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z, d = Math.hypot(dx, dz);
    if (d <= stopAt) return;
    const step = Math.min(speed * dt, d - stopAt);
    this.pos.x += (dx / d) * step; this.pos.z += (dz / d) * step;
    this.clampArena(this.pos, 3);
    this.pos.y = this.sys.groundY(this.pos.x, this.pos.z, this.A.y);
    this.walkPhase += step * 1.6;
  }
  _startWeigh() {
    const p = this.player, cands = [];
    const pr = p.hp / Math.max(1, p.hpMax);
    cands.push({ t: 'player', ratio: pr });
    const A = this.A;
    for (const m of this.sys.mates()) {
      if (cands.length > this.def.attacks.weigh.maxMates) break;
      if (Math.hypot(m.pos.x - A.x, m.pos.z - A.z) > A.r) continue;
      cands.push({ t: m, ratio: this.sys.mateHpRatio(m) - 0.001 });
    }
    cands.sort((a, b) => a.ratio - b.ratio);
    const target = cands[0].t;
    this.weigh = { target, phase: 'mark', t: 0, strikes: 0, plateHits: 0 };
    const name = target === 'player' ? stageText(this.def.text.youName, this.stage) : (target.name || '동기');
    const line = stageText(this.def.text.mark, this.stage);
    if (line) this.sys.say([line.replace('{name}', name)]);
    snd(this.game, 'maleum');
    this.weighT = 14;
  }
  _weighThink(dt) {
    const W = this.weigh, a = this.def.attacks.weigh;
    const tp = W.target === 'player' ? this.player.pos : W.target.pos;
    if (W.target !== 'player' && (W.target.downed || !W.target.pos)) { this._endWeigh(); return; }
    this.yaw = turnToward(this.yaw, yawTo(this.pos.x, this.pos.z, tp.x, tp.z), this.def.turnRate * dt);
    this._walkToward(tp, this.def.walkSpeed * 1.4, dt, 2.6);
    if (W.phase === 'mark') {
      W.t += dt;
      if (W.t >= a.markTime) { W.phase = 'strike'; this.startAct('weigh', { side: W.strikes % 2 ? 1 : -1 }); }
    } else if (!this.act) {
      if (W.strikes >= a.hits) this._endWeigh();
      else this.startAct('weigh', { side: W.strikes % 2 ? 1 : -1 });
    }
  }
  _endWeigh() { this.weigh = null; this.cool = rand(this.def.cooldown.min, this.def.cooldown.max) + 0.4; if (this.marker) this.marker.visible = false; }
  onActStart(A) {
    const a = A.a, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    if (A.id === 'slam') {
      const s = A.data.side;
      A.data.x = this.pos.x + fx * a.reach + fz * s * 1.2; A.data.z = this.pos.z + fz * a.reach - fx * s * 1.2;
      A.data.decal = this.sys.decals.show({ kind: 'circle', x: A.data.x, z: A.data.z, y: this.pos.y, r: a.radius, color: 'white', dur: A.windup + 0.1, alpha: 0.35, owner: this });
    } else if (A.id === 'sweep') {
      A.data.a0 = this.yawToPlayer() - (a.arcDeg * D2R) / 2;
      A.data.prev = 0;
      A.data.decal = this.sys.decals.show({ kind: 'sector', x: this.pos.x, z: this.pos.z, y: this.pos.y, r: a.range, yaw: this.yawToPlayer(), arc: a.arcDeg * D2R, color: 'red', dur: A.windup + a.active, alpha: 0.32, owner: this });
      this.twistGoal = -1.2;
    } else if (A.id === 'weigh') {
      const W = this.weigh;
      const tp = W && W.target !== 'player' ? W.target.pos : this.player.pos;
      A.data.x = tp.x; A.data.z = tp.z; A.data.target = W ? W.target : 'player';
      A.data.decal = this.sys.decals.show({ kind: 'circle', x: tp.x, z: tp.z, y: this.pos.y, r: a.radius, color: 'white', dur: A.windup + 0.1, alpha: 0.4, owner: this });
    } else if (A.id === 'ledger') {
      this.lean = -0.2;
    }
  }
  onActive(A) {
    const a = A.a;
    if (A.id === 'slam' || A.id === 'weigh') {
      snd(this.game, 'slam');
      this.game.rig?.shake?.(0.18, 0.25);
      const gy = this.sys.groundY(A.data.x, A.data.z, this.pos.y);
      this.sys.sparks.burst(A.data.x, gy + 0.2, A.data.z, 16, '#6b625a', 5, 0.8, 9, 0.9);
      this.sys.sparks.burst(A.data.x, gy + 0.2, A.data.z, 8, COL.paper, 4, 0.9, 5, 0.9);
      if (A.id === 'weigh' && A.data.target !== 'player' && A.data.target) {
        const m = A.data.target;
        if (Math.hypot(m.pos.x - A.data.x, m.pos.z - A.data.z) <= a.radius + 0.5) this.sys.hitMate(m, a.mateDmg, this);
      }
    } else if (A.id === 'ledger') {
      snd(this.game, 'paper');
      const p = this.player.pos;
      const ox = this.pos.x + Math.sin(this.yaw) * 1.1, oz = this.pos.z + Math.cos(this.yaw) * 1.1, oy = this.pos.y + 3.0;
      const base = yawTo(ox, oz, p.x, p.z), dist = Math.max(2, Math.hypot(p.x - ox, p.z - oz));
      const tt = dist / a.speed, vy = clamp((p.y + 1.0 - oy) / tt, -8, 4);
      // 자유 탐험(open.fanOnce): 한 번 던진 장부 쪽은 한 번만 맞는다(붙어 있으면 여러 장이 같은 순간에 겹쳐 맞던 것)
      const volley = this.openTune?.fanOnce ? { guardUntil: -1 } : null;
      for (let i = 0; i < a.count; i++) {
        const yy = base + ((i / (a.count - 1)) - 0.5) * a.spreadDeg * D2R;
        this.sys.paper.spawn({ x: ox, y: oy, z: oz, vx: Math.sin(yy) * a.speed, vy, vz: Math.cos(yy) * a.speed, life: a.life, r: a.radius, a, owner: this, id: 'scale.ledger', spin: 9, yHint: this.pos.y, volley });
      }
    } else if (A.id === 'sweep') {
      snd(this.game, 'swing');
    }
  }
  actTick(A) {
    const a = A.a;
    if (A.phase !== 'active') return;
    if (A.id === 'slam' || A.id === 'weigh') {
      // the player is hit inside the telegraphed circle whoever was marked (collateral is telegraphed too)
      if (this.testCircle(A.data.x, A.data.z, a.radius)) this.hitOnce(A, a);
    } else if (A.id === 'sweep') {
      const arc = a.arcDeg * D2R;
      const k = clamp(A.pt / A.active, 0, 1), cur = arc * k;
      const p = this.player.pos;
      const rel = ((angDiff(A.data.a0, Math.atan2(p.x - this.pos.x, p.z - this.pos.z)) % TAU) + TAU) % TAU;
      const d = Math.hypot(p.x - this.pos.x, p.z - this.pos.z);
      if (rel >= A.data.prev - 0.05 && rel <= cur + 0.05 && d <= a.range + 0.4 && this.feetOk(a.band) && this.verticalOk()) this.hitOnce(A, a);
      A.data.prev = cur;
      this.twist = -1.2 + arc * k * 0.9;
      if (((A.pt * 60) | 0) % 6 === 0) {
        const ang = A.data.a0 + cur;
        this.sys.sparks.burst(this.pos.x + Math.sin(ang) * a.range * 0.9, this.pos.y + 0.3, this.pos.z + Math.cos(ang) * a.range * 0.9, 2, '#6b625a', 2, 0.5, 6, 0.6);
      }
    }
  }
  onRecovery(A) { if (A.id === 'sweep') this.twistGoal = 0; if (A.id === 'ledger') this.lean = 0; }
  onActEnd(A) { if (A.id === 'weigh' && this.weigh) this.weigh.strikes++; this.twistGoal = 0; }
  onActCancel(A) { if (A.data?.decal) this.sys.decals.hide(A.data.decal); this.twistGoal = 0; }
  flinchCheck(pd) {
    if (pd >= this.def.armor && !this.act && !this.weigh && this.flinchCd <= 0) { this.flinchT = this.def.flinch.time; this.flinchCd = this.def.flinch.cooldown; }
  }
  applyHit(hit = {}, part = null) {
    const r = super.applyHit(hit, part);
    const W = this.weigh;
    if (W && W.target !== 'player' && part && part.partId?.startsWith('plate') && (!r.ignored || r.touched)) {
      W.plateHits++;
      if (W.plateHits >= this.def.attacks.weigh.switchHits) {
        W.target = 'player';
        const line = stageText(this.def.text.markSwitch, this.stage);
        if (line) this.sys.say([line]);
      }
    }
    return r;
  }
  onPhase(n) {
    if (n === 2) {
      this.sys.say(stageText(this.def.text.phase2, this.stage));
      this.weigh = null; if (this.marker) this.marker.visible = false;
    }
  }
  onTransitionEnd() { if (this.phase === 2 && this.arms.some((a) => a.attached)) { this._detachPlates(); this.discT = 2.5; } }
  transitionFixed(dt) { this.lean = Math.sin(this.transT * 6) * 0.08; void dt; }
  onFightStart() { this.cool = 1.0; }
  onBegin(short) { if (!short) this.sys.say(stageText(this.def.text.intro, this.stage)); }

  // ----- hazards: rolling discs (P2), quota zone (20%)
  hazardsFixed(dt) {
    const a = this.def.attacks.disc;
    if (this.discs.length && this.state !== 'dying') {
      this.discT -= dt;
      const sweeping = this.act?.id === 'sweep';
      if (this.discT <= 0 && !sweeping && this.state === 'fight' && !this.broken && this.player.alive && this.discs.every((d) => d.state === 'home')) {
        this.discT = a.period;
        const p = this.player.pos;
        this.discs.forEach((d, i) => {
          d.state = 'wind'; d.t = -i * 0.55; d.hits.clear(); d.bounces = 0;
          const yy = yawTo(d.pos.x, d.pos.z, p.x, p.z) + (i ? 0.3 : -0.3);
          d.dir = yy;
          d.decal = this.sys.decals.show({ kind: 'rect', x: d.pos.x, z: d.pos.z, y: this.pos.y, yaw: yy, l: this.A.r * 1.6, w: a.radius * 2, color: 'white', dur: a.windup + 0.25 - d.t, alpha: 0.3, owner: this });
        });
        snd(this.game, 'clink');
      }
    }
    const A = this.A;
    for (let i = 0; i < this.discs.length; i++) {
      const d = this.discs[i];
      if (d.state === 'home') {
        const s = i ? 1 : -1;
        _v1.set(this.pos.x + Math.cos(this.yaw) * s * 2.6, 0, this.pos.z - Math.sin(this.yaw) * s * 2.6);
        d.pos.x += (_v1.x - d.pos.x) * Math.min(1, dt * 3); d.pos.z += (_v1.z - d.pos.z) * Math.min(1, dt * 3);
        d.spin += dt * 1.5;
      } else if (d.state === 'wind') {
        d.t += dt;
        d.spin += dt * 6;
        if (d.t >= a.windup) { d.state = 'roll'; d.vel.set(Math.sin(d.dir) * a.speed, 0, Math.cos(d.dir) * a.speed); }
      } else if (d.state === 'roll') {
        d.pos.addScaledVector(d.vel, dt);
        d.spin += (a.speed / a.radius) * dt;
        const dx = d.pos.x - A.x, dz = d.pos.z - A.z, dist = Math.hypot(dx, dz);
        if (dist > A.r - a.radius) {
          const nx = dx / dist, nz = dz / dist, dot = d.vel.x * nx + d.vel.z * nz;
          if (dot > 0) { d.vel.x -= 2 * dot * nx; d.vel.z -= 2 * dot * nz; d.bounces++; snd(this.game, 'clink', 0.7); d.hits.clear(); }
          d.pos.x = A.x + nx * (A.r - a.radius); d.pos.z = A.z + nz * (A.r - a.radius);
          if (d.bounces > a.bounces) d.state = 'return';
        }
        this._discHit(d, a);
      } else if (d.state === 'return') {
        const s = i ? 1 : -1;
        _v1.set(this.pos.x + Math.cos(this.yaw) * s * 2.6, 0, this.pos.z - Math.sin(this.yaw) * s * 2.6);
        const dx = _v1.x - d.pos.x, dz = _v1.z - d.pos.z, dist = Math.hypot(dx, dz);
        if (dist < 0.6) d.state = 'home';
        else { d.pos.x += (dx / dist) * a.returnSpeed * dt; d.pos.z += (dz / dist) * a.returnSpeed * dt; d.spin += (a.returnSpeed / a.radius) * dt; d.dir = Math.atan2(dx, dz); }
      }
      d.pos.y = this.sys.groundY(d.pos.x, d.pos.z, this.pos.y) + a.radius;
      const part = this.plateParts[i];
      part.pos.set(d.pos.x, d.pos.y - 0.6, d.pos.z);
    }
    // quota zone (정원 조정)
    const q = this.def.attacks.quota;
    if (this.phase >= 2 && this.state === 'fight' && this.hp / this.hpMax <= q.at) {
      if (!this.quota) this._startQuota();
      else if (this.quota.phase === 'off') { this.quota.t += dt; if (this.quota.t >= q.repeat) this._startQuota(); }
    }
    if (this.quota && this.quota.phase !== 'off') {
      const Q = this.quota; Q.t += dt;
      if (Q.phase === 'tele' && Q.t >= q.telegraph) {
        Q.phase = 'on'; Q.t = 0;
        Q.decal = this.sys.decals.show({ kind: 'sector', x: A.x, z: A.z, y: A.y, r: A.r, yaw: Q.yaw, arc: Math.PI / 2, color: 'gray', dur: q.dur, alpha: 0.62, pulse: 0, owner: this });
        Q.px = A.x + Math.sin(Q.yaw) * A.r * 0.5; Q.pz = A.z + Math.cos(Q.yaw) * A.r * 0.5; Q.pr = A.r * 0.5;
        if (typeof this.game.restore?.paint === 'function') { this.game.restore.paint(Q.px, Q.pz, Q.pr, 'B', 1); Q.painted = true; }
        this.sys.zoneReset('scale.quota');
      } else if (Q.phase === 'on') {
        const p = this.player.pos, dx = p.x - A.x, dz = p.z - A.z;
        if (Math.hypot(dx, dz) < A.r && Math.abs(angDiff(Q.yaw, Math.atan2(dx, dz))) < Math.PI / 4 && this.player.alive) this.sys.zoneTick('scale.quota', dt, q.dps, this);
        if (Q.t >= q.dur) {
          if (Q.painted) this.game.restore?.paint?.(Q.px, Q.pz, Q.pr, 'B', 0);
          Q.painted = false; Q.phase = 'off'; Q.t = 0;
        }
      }
    }
  }
  _discHit(d, a) {
    const p = this.player.pos;
    if (d.hits.has('p') || !this.player.alive) return;
    const cy = clamp(d.pos.y, p.y + 0.3, p.y + 1.4);
    const dx = d.pos.x - p.x, dy = d.pos.y - cy, dz = d.pos.z - p.z;
    if (dx * dx + dy * dy + dz * dz < (a.radius + 0.4) ** 2) { d.hits.add('p'); this.sys.dealPlayer(this, a, 'scale.disc', { projPos: d.pos }); }
  }
  _startQuota() {
    const A = this.A, p = this.player.pos;
    const ang = Math.atan2(p.x - A.x, p.z - A.z);
    const yaw = (Math.floor((ang + Math.PI) / (Math.PI / 2)) + 0.5) * (Math.PI / 2) - Math.PI;
    const tele = this.sys.decals.show({ kind: 'sector', x: A.x, z: A.z, y: A.y, r: A.r, yaw, arc: Math.PI / 2, color: 'red', dur: this.def.attacks.quota.telegraph, alpha: 0.3, owner: this });
    this.quota = { phase: 'tele', t: 0, yaw, tele, decal: null, painted: false };
    this.sys.say(stageText(this.def.text.quota, this.stage));
    snd(this.game, 'drum');
  }
  // ----- death
  onDefeat() {
    this.clearHazards();
    for (const d of this.discs) d.state = 'dead';
    this.sys.sparks.burst(this.pos.x, this.pos.y + 3, this.pos.z, 40, COL.paper, 6, 1.4, 3, 0.8);
  }
  dyingFixed(dt) {
    this.lean = Math.min(1.25, this.lean + dt * 0.7);
    if (this.dyingT > 1.2) this.pos.y -= dt * 0.6;
    for (const d of this.discs) { d.pos.y = Math.max(this.sys.groundY(d.pos.x, d.pos.z, this.pos.y) + 0.15, d.pos.y - dt * 3); }
    if (this.dyingT > 4.5) { this.state = 'dead'; this.root.visible = false; for (const d of this.discs) d.group.visible = false; }
  }
  idleFixed(dt) { this.walkPhase += dt * 0.2; }
  // ----- visuals
  animate(dt) {
    if (!this.root) return;
    const R = this.root;
    R.position.copy(this.pos); R.rotation.y = this.yaw;
    this.twist += (this.twistGoal - this.twist) * Math.min(1, dt * (this.act?.id === 'sweep' && this.act.phase === 'active' ? 0 : 5));
    this.torso.rotation.set(this.lean + (this.broken ? 0.5 : 0), this.twist, 0);
    this.torso.position.y = 2.1 - (this.broken ? 0.5 : 0) - Math.max(0, this.lean) * 0.4;
    const sw = Math.sin(this.walkPhase) * 0.35;
    this.legs[0].rotation.x = sw; this.legs[1].rotation.x = -sw;
    // plate goals (root-local)
    const A = this.act, t = this.time;
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1, g = this.armGoal[i];
      g.set(s * 1.75, 1.0 + Math.sin(t * 0.9 + i) * 0.12, 0.3);
      if (this.weigh && (!A || A.id !== 'weigh')) g.set(s * 1.9, 4.6 + Math.sin(t * 2.2 + i * Math.PI) * 0.5, 0.2);
      if (A) {
        if ((A.id === 'slam' || A.id === 'weigh') && A.data.side === s) {
          if (A.phase === 'windup') g.set(s * 1.5, 6.3, -0.9);
          else { _v2.set(A.data.x, 0, A.data.z); R.worldToLocal(_v2); g.set(_v2.x, 0.15, _v2.z); }
        } else if (A.id === 'sweep' && s === 1) {
          g.set(A.phase === 'windup' ? 2.4 : 6.2, A.phase === 'windup' ? 1.2 : 0.35, A.phase === 'windup' ? -2.2 : 0.4);
        } else if (A.id === 'ledger') g.set(s * 1.3, 3.6, 1.2);
      }
      if (this.state === 'dying') g.set(s * 2.2, 0.1, 1.0);
      if (this.broken) g.set(s * 1.9, 0.2, 0.8);
      const k = A && A.phase === 'active' ? 30 : 7;
      this.armT[i].lerp(g, Math.min(1, dt * k));
    }
    R.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const arm = this.arms[i];
      _v1.copy(this.armT[i]); R.localToWorld(_v1); this.torso.worldToLocal(_v1);
      _v1.sub(arm.pivot.position);
      let len = _v1.length();
      if (!arm.attached) len = Math.min(len, 1.6);
      if (len > 1e-3) { _v1.normalize(); arm.pivot.quaternion.setFromUnitVectors(_down, _v1); }
      arm.chain.scale.y = Math.max(0.2, len);
      arm.plate.position.set(0, -len, 0);
      arm.plate.quaternion.copy(arm.pivot.quaternion).invert();
      arm.hooks.visible = true;
      if (arm.attached) {
        arm.plateMesh.getWorldPosition(_v2);
        this.plateParts[i].pos.set(_v2.x, _v2.y - 0.35, _v2.z);
      }
    }
    for (const d of this.discs) {
      d.group.position.copy(d.pos);
      d.group.rotation.set(0, (d.dir ?? this.yaw) + Math.PI / 2, 0);
      d.group.children[0].rotation.set(Math.PI / 2, 0, 0);
      d.group.children[0].rotateY(d.spin);
      d.group.visible = this.root.visible;
    }
    // weigh marker
    const W = this.weigh;
    if (W && this.state === 'fight') {
      const tp = W.target === 'player' ? this.player.pos : W.target.pos;
      this.marker.visible = true;
      this.marker.position.set(tp.x, tp.y + 2.5 + Math.sin(t * 5) * 0.12, tp.z);
      this.marker.rotation.y = t * 2;
    } else this.marker.visible = false;
  }
}

// ================================================================== B2 떠도는 시체 고래 '늘봄' (좌초 지상전)
class NeulbomBoss extends BossBase {
  constructor(sys) {
    super(sys, BOSSES.neulbom);
    this.faceOnStart = false;
    const P = this.def.parts;
    this.partList = [];
    for (const [k, spec] of Object.entries(P)) {
      const part = makePart(this, k, spec);
      part.spec = spec;
      this.parts.push(part); this.partList.push(part);
    }
    // extra body segments along the 40 m length so weapon sweeps connect anywhere on the flank
    for (const off of [-14, -8, 4]) {
      const spec = { offset: off, side: 0, y: 0.6, radius: off < -10 ? 2.8 : 4.2, height: 6, dmgMul: 0.8 };
      const part = makePart(this, 'body' + off, spec); part.spec = spec;
      this.parts.push(part); this.partList.push(part);
    }
    this.anchor = new THREE.Vector3();
    this.slide = 0;
    this.colliders = [];
    this.clouds = [];
    this.surge = null;
    this.summoned = [];
    this.finLift = [0, 0]; this.headPitch = 0; this.jaw = 0; this.roll = 0; this.breath = 0;
    this.choice = null; this.sinkT = 0;
    this.blow = this.partList.find((q) => q.partId === 'blowhole');
    this._backReset();
  }
  placeAtSpawn() {
    const A = this.A;
    this.anchor.set(A.x, this.sys.groundY(A.x, A.z, A.y), A.z);
    if (this._yaw0 == null) this._yaw0 = -0.65; // lies diagonally across the salt flat, head toward the sea
    this.yaw = this._yaw0;
    this.slide = 0;
    this.pos.copy(this.anchor);
  }
  build() {
    const R = this.root;
    this.matSkin = this.mat(0xffffff, { vertexColors: true });
    this.matBone = this.mat(COL.bone);
    this.flashMats.push(this.matBone);
    // body: flattened lathe along +z, sunk into the flat
    const prof = [];
    const L = [[-21, 0.4], [-19, 1.2], [-15, 2.4], [-10, 3.8], [-4, 5.2], [2, 6.0], [8, 5.8], [12, 5.0], [14.5, 4.2], [15.5, 3.4]];
    for (const [z, r] of L) prof.push(new THREE.Vector2(r, z));
    const lathe = new THREE.LatheGeometry(prof, 11);
    lathe.rotateX(Math.PI / 2); lathe.scale(1, 0.72, 1);
    const b = new GeoBuilder();
    b.add(lathe, COL.rot, 0, 1.9, 0);
    // belly folds, rot holes and salt crust
    for (let i = 0; i < 7; i++) b.add(new THREE.IcosahedronGeometry(1.3 + (i % 3) * 0.4, 0), COL.salt, Math.sin(i * 2.3) * 2.2, 5.6 - (i % 2) * 0.4, -10 + i * 3.3, i, i * 0.7, 0, 1.4, 0.35, 1.6);
    for (let i = 0; i < 5; i++) b.add(new THREE.IcosahedronGeometry(1.0, 0), COL.sinew, -4.6 - (i % 2) * 0.4, 2.8, -7 + i * 3.2, 0, i, 0, 0.5, 1.1, 1.3);
    // exposed ribs on the left flank
    for (let i = 0; i < 7; i++) {
      const tor = new THREE.TorusGeometry(4.6 - Math.abs(i - 3) * 0.25, 0.2, 4, 7, Math.PI * 0.75);
      b.add(tor, COL.bone, -0.4, 2.2, -7 + i * 2.0, 0, Math.PI / 2, Math.PI * 0.6);
    }
    // tail flukes
    b.add(new THREE.BoxGeometry(9, 0.35, 2.6), COL.rotDark, 0, 0.6, -21.5, 0, 0, 0.1);
    b.add(new THREE.BoxGeometry(3.2, 0.3, 2.2), COL.rotDark, -4, 0.55, -22.6, 0, 0.5, 0);
    b.add(new THREE.BoxGeometry(3.2, 0.3, 2.2), COL.rotDark, 4, 0.55, -22.6, 0, -0.5, 0);
    // blowhole rim
    b.add(new THREE.TorusGeometry(0.9, 0.28, 4, 8), COL.rotDark, 0, 6.05, 8.5, Math.PI / 2, 0, 0);
    b.add(new THREE.CylinderGeometry(0.75, 0.6, 0.3, 8), '#151312', 0, 6.0, 8.5);
    const body = new THREE.Mesh(b.build(), this.matSkin);
    body.castShadow = true; body.receiveShadow = true;
    this.body = new THREE.Group(); this.body.add(body); R.add(this.body);
    // 닫힌 숨구멍의 덮개(자유 탐험: 등에 탄 사람을 털어 낸 뒤 약점이 아닌 동안만 보인다)
    const lid = new GeoBuilder();
    lid.add(new THREE.CylinderGeometry(0.42, 0.95, 0.4, 7), COL.rot, 0, 6.24, 8.5);
    lid.add(new THREE.BoxGeometry(1.5, 0.12, 0.14), COL.rotDark, 0, 6.46, 8.5, 0, 0.35, 0);
    this.lid = new THREE.Mesh(lid.build(), this.matSkin); this.lid.receiveShadow = true; this.lid.visible = false;
    this.body.add(this.lid);
    // head (pivot at the neck)
    this.head = new THREE.Group(); this.head.position.set(0, 2.4, 15); this.body.add(this.head);
    const hb = new GeoBuilder();
    hb.add(new THREE.BoxGeometry(6.4, 3.6, 8), COL.rot, 0, 0.6, 3.6, -0.05, 0, 0, 1, 1, 1);
    hb.add(new THREE.BoxGeometry(5.6, 1.4, 7.2), COL.belly, 0, -0.9, 3.8);
    hb.add(new THREE.BoxGeometry(5.0, 1.0, 1.4), COL.salt, 0, 2.5, 1.2, 0.2, 0, 0);
    hb.add(new THREE.BoxGeometry(0.9, 0.6, 0.5), '#131111', -3.1, 0.9, 4.6); // eye sockets
    hb.add(new THREE.BoxGeometry(0.9, 0.6, 0.5), '#131111', 3.1, 0.9, 4.6);
    for (let i = 0; i < 9; i++) hb.add(new THREE.BoxGeometry(0.16, 1.0, 0.5), COL.bone, -2.2 + i * 0.55, -0.6, 7.5); // baleen
    const headMesh = new THREE.Mesh(hb.build(), this.matSkin); headMesh.castShadow = true;
    this.head.add(headMesh);
    this.jawG = new THREE.Group(); this.jawG.position.set(0, -1.5, 0.6); this.head.add(this.jawG);
    const jb = new GeoBuilder();
    jb.add(new THREE.BoxGeometry(5.8, 0.9, 7.8), COL.rotDark, 0, 0, 3.6);
    jb.add(new THREE.BoxGeometry(0.4, 0.5, 7.0), COL.bone, -2.8, 0.4, 3.6);
    jb.add(new THREE.BoxGeometry(0.4, 0.5, 7.0), COL.bone, 2.8, 0.4, 3.6);
    this.jawG.add(new THREE.Mesh(jb.build(), this.matSkin));
    // pectoral fins
    this.fins = [];
    for (const s of [-1, 1]) {
      const g = new THREE.Group(); g.position.set(s * 5.6, 1.4, 4.5); this.body.add(g);
      const fb = new GeoBuilder();
      fb.add(new THREE.BoxGeometry(7.5, 0.45, 2.6), COL.rotDark, s * 3.6, 0, -0.4, 0, s * 0.25, 0, 1, 1, 1);
      fb.add(new THREE.BoxGeometry(2.5, 0.5, 1.6), COL.bone, s * 7.4, 0.05, -1.0, 0, s * 0.5, 0);
      const fm = new THREE.Mesh(fb.build(), this.matSkin); fm.castShadow = true;
      g.add(fm); this.fins.push(g);
    }
    // sweep wave (salt surf front)
    this.waveMat = new THREE.MeshLambertMaterial({ color: COL.salt, transparent: true, opacity: 0.6, depthWrite: false, flatShading: true });
    this.wave = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.9, 1, 1, 1, 6), this.waveMat);
    this.wave.visible = false; this.game.scene.add(this.wave);
    // spout column
    this.spoutMat = new THREE.MeshBasicMaterial({ color: COL.poison, transparent: true, opacity: 0, depthWrite: false });
    this.spout = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1.6, 1, 8, 1, true), this.spoutMat);
    this.spout.visible = false; this.game.scene.add(this.spout);
    // poison clouds (3 pooled instanced puffs)
    for (let i = 0; i < 3; i++) {
      const m = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1.9, 0), new THREE.MeshLambertMaterial({ color: COL.poison, transparent: true, opacity: 0.42, depthWrite: false, flatShading: true }), 10);
      m.visible = false; m.frustumCulled = false; this.game.scene.add(m);
      const offs = []; for (let k = 0; k < 10; k++) { const a = rand(0, TAU), r = Math.sqrt(Math.random()) * 4.6; offs.push([Math.sin(a) * r, rand(0.4, 2.2), Math.cos(a) * r, rand(0.8, 1.4)]); }
      this.clouds.push({ mesh: m, offs, phase: 'off', t: 0, x: 0, z: 0, y: 0, decal: null });
    }
    // salt-water surge (half disc)
    this.surgeMat = new THREE.MeshLambertMaterial({ color: COL.water, transparent: true, opacity: 0.55, depthWrite: false, flatShading: true });
    const half = new THREE.CircleGeometry(1, 28, 0, Math.PI); half.rotateX(-Math.PI / 2);
    this.surgeMesh = new THREE.Mesh(half, this.surgeMat);
    this.surgeMesh.visible = false; this.game.scene.add(this.surgeMesh);
    // body colliders (moving: the corpse lunges and turns)
    const segs = [[-15, 2.2, 4, 2.2], [-7, 4.2, 4, 3.0], [1, 5.3, 4, 3.6], [8.5, 5.0, 3.6, 3.4], [15.5, 3.2, 4.6, 2.8]];
    for (const [z, hx, hz, hy] of segs) {
      const c = { type: 'box', moving: true, x: 0, y: 0, z: 0, hx, hy, hz, rotY: 0, surface: 'rock', walkable: true, tag: 'neulbom', _z: z, _hy: hy };
      this.colliders.push(c);
    }
  }
  looseMeshes() { return [this.wave, this.spout, this.surgeMesh, ...this.clouds.map((c) => c.mesh)]; }
  _addColliders() { if (this._colAdded) return; for (const c of this.colliders) physics.addCollider(c); this._colAdded = true; this._syncColliders(); }
  _removeColliders() { if (!this._colAdded) return; for (const c of this.colliders) physics.removeCollider(c); this._colAdded = false; }
  _syncColliders() {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    for (const c of this.colliders) {
      c.x = this.pos.x + fx * c._z; c.z = this.pos.z + fz * c._z;
      c.y = this.pos.y + c._hy - 0.6 - this.sinkT * 0.06;
      c.rotY = this.yaw;
    }
  }
  _syncParts() {
    const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = fz, rz = -fx;
    for (const part of this.partList) {
      const s = part.spec;
      part.pos.x = this.pos.x + fx * s.offset + rx * s.side;
      part.pos.z = this.pos.z + fz * s.offset + rz * s.side;
      part.pos.y = (s.y > 5 ? this.pos.y : this.sys.groundY(part.pos.x, part.pos.z, this.pos.y)) + (s.y > 5 ? s.y - 0.8 : 0) + (part.partId === 'head' ? this.headPitch * -3 : 0);
      part.yaw = this.yaw;
    }
    if (this.openTune?.back && this.onBack()) { // 등 위에는 앞뒤가 없다: 어디에 서든 뒤치기(×1.5)가 아니다
      const p = this.player.pos;
      for (const part of this.partList) part.yaw = yawTo(part.pos.x, part.pos.z, p.x, p.z);
    }
  }
  blowholePos(out) { const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw); return out.set(this.pos.x + fx * 8.5, this.pos.y + 6.1, this.pos.z + fz * 8.5); }
  onResetStats() {
    this.slide = 0; this.finLift[0] = this.finLift[1] = 0; this.headPitch = 0; this.jaw = 0; this.roll = 0;
    this.surgeT = 8; this.summonedOnce = false;
    this._backReset();
  }
  onBegin(short) {
    this._addColliders();
    if (!short) { this.sys.say(stageText(this.def.text.intro, this.stage)); snd(this.game, 'roar'); }
    this.shotDist = 26; this.shotHeight = 9; this.shotLook = 3;
  }
  onFightStart() { this.cool = 1.4; }
  onReset() { this.clearHazards(); }
  clearHazards() {
    for (const c of this.clouds) { c.phase = 'off'; c.mesh.visible = false; if (c.decal) this.sys.decals.hide(c.decal); }
    this._endSurge(true);
    if (this.wave) this.wave.visible = false;
    if (this.spout) this.spout.visible = false;
    this.spoutT = 0;
    if (this.updraft) { physics.removeUpdraft(this.updraft); this.updraft = null; }
    if (this.p2draft) { physics.removeUpdraft(this.p2draft); this.p2draft = null; }
    const E = this.game.sys.enemies;
    for (const e of this.summoned) {
      if (!e) continue;
      try {
        if (typeof E?.despawn === 'function') E.despawn(e);
        else if (typeof E?._free === 'function') E._free(e);
        else { e.alive = false; e.noCorpse = true; }
      } catch (_) { /* enemies optional */ }
    }
    this.summoned.length = 0;
  }
  // ---- 등에 올라탄 사람(자유 탐험만: data/bosses.js open.back)
  _backReset() { this.ride = { t: 0, dmg: 0 }; this.shutT = 0; this._offBack = false; if (this.lid) this.lid.visible = false; }
  /** 등에서 벤 것은 열린 숨구멍과 꺾기만 제 값이다. 닫힌 숨구멍과 두꺼운 등가죽은 hide배. 땅에서 벤 것은 부위 값 그대로다. */
  applyHit(hit = {}, part = null) {
    const B = this.openTune?.back;
    if (B) {
      const on = this.onBack(), shut = this.shutT > 0;
      for (const q of this.partList) q.dmgMul = (q === this.blow ? shut : on) ? B.hide : q.spec.dmgMul;
      this.blow.plungeMul = shut ? 1 : this.blow.spec.plungeMul;
      if (on && !part && hit.kind !== 'execute') hit = { ...hit, back: false, dmg: (hit.dmg || 0) * B.hide / (hit.back ? 1.5 : 1) }; // 부위가 아니라 몸 전체로 맞은 것(부위와 달리 뒤치기가 이미 곱해져 있다)
    }
    return super.applyHit(hit, part);
  }
  /** 등을 밟고 있거나 등 바로 위에 떠 있는가(제자리에서 뛰어오른 것도 등 위로 친다). pad: 옆으로 이만큼 벗어나도 등 위다. */
  onBack(pad = 0.3) {
    if (!this._colAdded) return false;
    const p = this.player.pos, over = this.openTune.back.over;
    for (const c of this.colliders) { const h = p.y - c.y - c.hy; if (h > -0.7 && h < over && physics._contains(c, p.x, p.z, pad)) return true; }
    return false;
  }
  /** 싸우는 동안 매 걸음: 참는 시간을 재고, 다 차면 털기 시작한다. 털기 시작했으면 true. */
  _backStep(dt) {
    const B = this.openTune?.back;
    if (!B || this.act?.id === 'shake') return false;
    const R = this.ride;
    if (!this.onBack()) { R.t = Math.max(0, R.t - B.rest * dt); return false; }
    R.t += dt;
    if (R.t < B.stay && R.dmg < this.hpMax * B.share) return false;
    if (this.act?.phase === 'active') return false; // 휩쓸거나 들이받는 중이면 그 동작이 끝난 다음에
    if (this.act) this.cancelAct();
    this.startAct('shake', {}, B);
    return true;
  }
  /** 물기둥이 솟는 순간: 등 위의 사람을 옆구리 밖으로 던진다. 구른 사람은 다치지 않을 뿐 함께 떨어진다. */
  _throwOff(A) {
    const B = A.a, p = this.player, q = p.pos;
    if (A.hits.has('p') || !p.alive || p.state === 'locked') return;
    this.blowholePos(_v1);
    const inColumn = Math.hypot(q.x - _v1.x, q.z - _v1.z) < B.column && q.y > _v1.y - 1 && q.y < _v1.y + B.columnUp;
    const on = this.onBack(0.6);
    if (!on && !inColumn) return;
    this.hitOnce(A, B, { dir: _up });
    if (!on || !p.alive) return; // 물기둥에 맞은 활공은 그대로 날아간다
    const L = this._playerLocal(), s = L.side >= 0 ? 1 : -1, rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    let hx = 0; for (const c of this.colliders) if (Math.abs(L.along - c._z) < c.hz + 0.6) hx = Math.max(hx, c.hx);
    // 등 높이까지 되떨어지기 전에 옆구리 밖으로 나가게 옆 속도를 정한다(제 무게로 떨어지는 시간: 2 × up ÷ 중력 22)
    const v = (Math.max(0, hx - Math.abs(L.side)) + 1.6) / (2 * B.up / 22);
    p.setState('air'); p.airTime = 0; p.coyoteT = 0;
    p.plunge = null; this._offBack = true; // 내려찍던 사람도, 등 바로 위를 날던 사람도 똑같이 던져지고 부드럽게 내려선다
    p.pos.y += 0.05; p.vel.set(rx * s * v, B.up, rz * s * v); p.speed = v;
  }
  /** 등에서 떨어지는 사람은 갯벌에 부드럽게 내려선다: 땅에 닿을 때까지 떨어지는 빠르기를 묶는다(낙하 피해 없음). 날개를 폈다 접어도 같고, 등보다 훨씬 높이 날아오르면 끝난다. */
  _softFall() {
    const p = this.player, B = this.openTune?.back;
    if (!B) return;
    if (p.state === 'glide') { if (p.pos.y > this.pos.y + B.softH) this._offBack = false; return; }
    if (p.state !== 'air') { this._offBack = p.grounded && p.platform?.tag === 'neulbom'; return; }
    if (this._offBack && !p.plunge && p.vel.y < -B.fall) p.vel.y = -B.fall;
  }
  onDamaged(dmg, hit, part) {
    if (!this.openTune?.back || !this.onBack()) return;
    this.ride.dmg += dmg;
    if (part === this.blow && this.shutT > 0 && this.act?.id !== 'shake') this.game.sys.hud?.cue?.(this.openTune.back.shutText, { key: 'neulbom.shut', sec: 2 });
  }
  // local coords of the player relative to the body
  _playerLocal() {
    const p = this.player.pos, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
    const dx = p.x - this.pos.x, dz = p.z - this.pos.z;
    return { along: dx * fx + dz * fz, side: dx * fz - dz * fx, dist: Math.hypot(dx, dz) };
  }
  think(dt) {
    if (this._backStep(dt)) return;
    const def = this.def;
    const L = this._playerLocal();
    const want = yawTo(this.pos.x, this.pos.z, this.player.pos.x, this.player.pos.z);
    if (!this.act || this.act.phase === 'windup') this.yaw = turnToward(this.yaw, want, def.turnRate * dt * (L.along > 0 ? 1 : 0.4));
    if (this.act) return;
    // recover from lunge
    if (this.slide > 0) this.slide = Math.max(0, this.slide - 2.2 * dt);
    if (this.phase >= 2) this.surgeT -= dt;
    this.cool -= dt;
    if (this.cool > 0) return;
    if (this.phase >= 2 && this.surgeT <= 0 && !this.surge) { this.surgeT = def.attacks.surge.period; this.startAct('surge', { side: L.side >= 0 ? 1 : -1 }); return; }
    const front = L.along > 10 && Math.abs(L.side) < 9 && L.dist < 34;
    const cloudFree = this.clouds.some((c) => c.phase === 'off');
    const r = Math.random();
    if (front && r < 0.55) { this.startAct('headRam'); return; }
    if (r < 0.5 || !cloudFree) { this.startAct('finSweep', { from: L.side >= 0 ? -1 : 1 }); return; }
    this.startAct('spout');
  }
  onActStart(A) {
    const a = A.a;
    if (A.id === 'finSweep') {
      const Ar = this.A;
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      A.data.s0 = A.data.from * Ar.r; A.data.prev = A.data.s0;
      // whole floor is the hit zone: faint red over the arena + a bright start line on the far side
      A.data.decal = this.sys.decals.show({ kind: 'circle', x: Ar.x, z: Ar.z, y: Ar.y, r: Ar.r, color: 'red', dur: A.windup, alpha: 0.2, pulse: 3, owner: this });
      const s0 = A.data.s0 * 0.8, half = Math.sqrt(Math.max(1, Ar.r * Ar.r - s0 * s0));
      A.data.line = this.sys.decals.show({ kind: 'rect', x: Ar.x + rx * s0 - Math.sin(this.yaw) * half, z: Ar.z + rz * s0 - Math.cos(this.yaw) * half, y: Ar.y, yaw: this.yaw, l: half * 2, w: 2.4, color: 'red', dur: A.windup, alpha: 0.55, owner: this });
      snd(this.game, 'roar', 0.7);
    } else if (A.id === 'headRam') {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      A.data.x = this.pos.x + fx * 12; A.data.z = this.pos.z + fz * 12; A.data.yaw = this.yaw;
      A.data.decal = this.sys.decals.show({ kind: 'rect', x: A.data.x, z: A.data.z, y: this.pos.y, yaw: this.yaw, l: a.length + a.lunge, w: a.width, color: 'white', dur: A.windup + 0.1, alpha: 0.32, owner: this });
    } else if (A.id === 'spout') {
      snd(this.game, 'spout', 0.6);
      this.blowholePos(_v1);
      this.sys.sparks.burst(_v1.x, _v1.y, _v1.z, 10, COL.poison, 3, 0.8, 2, 1.2);
    } else if (A.id === 'surge') {
      snd(this.game, 'roar');
    } else if (A.id === 'shake') {
      snd(this.game, 'roar', 0.8);
      this.shutT = A.windup + a.shut;
      this.game.rig?.shake?.(0.1, A.windup);
      this.game.sys.hud?.cue?.(a.warn, { tone: 'warn', key: 'neulbom.back', sec: 2.2 });
    }
  }
  onActive(A) {
    const a = A.a;
    if (A.id === 'finSweep') {
      snd(this.game, 'wave');
      this.game.rig?.shake?.(0.12, 0.6);
      this.wave.visible = true;
    } else if (A.id === 'headRam') {
      snd(this.game, 'slam');
      this.game.rig?.shake?.(0.25, 0.4);
    } else if (A.id === 'spout') {
      this.spoutT = 3;
      this.blowholePos(_v1);
      if (!this.updraft) {
        const u = a.updraft;
        this.updraft = physics.addUpdraft({ x: _v1.x, z: _v1.z, y0: this.pos.y, height: u.height, radius: u.radius, strength: u.strength, enabled: () => this.spoutT > 0, tag: 'neulbom.spout' });
      }
      const c = this.clouds.find((k) => k.phase === 'off');
      if (c) {
        const p = this.player.pos;
        c.phase = 'tele'; c.t = 0; c.x = p.x; c.z = p.z; c.y = this.sys.groundY(p.x, p.z, this.pos.y);
        // 붉은 테두리: 다른 바닥 예고와 같은 색이라 흰 소금밭에서도 밤에도 읽힌다. 예고 동안은 빠르게 뛰고, 독이 퍼진 뒤에는 닿는 곳의 가장자리로 남는다
        c.decal = this.sys.decals.show({ kind: 'circle', x: c.x, z: c.z, y: c.y, r: a.radius, color: 'red', dur: a.telegraph + a.dur, alpha: 0.75, pulse: 4, owner: this });
      }
    } else if (A.id === 'surge') {
      this._startSurge(A.data.side);
    } else if (A.id === 'shake') {
      snd(this.game, 'spout', 1.2); snd(this.game, 'slam', 0.7);
      this.game.rig?.shake?.(0.28, 0.45);
      this.spoutT = 1.6; // 물기둥(보이는 것만: 떠오르는 바람은 물 뿜기 동작에서만 생긴다)
      this.blowholePos(_v1);
      this.sys.sparks.burst(_v1.x, _v1.y + 0.5, _v1.z, 34, COL.salt, 9, 1.1, 9, 1.2);
      this.ride.t = Math.max(0, a.stay - a.again); this.ride.dmg = 0;
    }
  }
  actTick(A, dt) {
    const a = A.a;
    if (A.id === 'finSweep' && A.phase === 'active') {
      const Ar = this.A;
      const k = clamp(A.pt / A.active, 0, 1);
      const s = A.data.s0 + (-2 * A.data.from * Ar.r) * k;
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      const p = this.player.pos;
      const sp = (p.x - Ar.x) * rx + (p.z - Ar.z) * rz;
      const lo = Math.min(A.data.prev, s) - a.width / 2, hi = Math.max(A.data.prev, s) + a.width / 2;
      if (sp >= lo && sp <= hi && Math.hypot(p.x - Ar.x, p.z - Ar.z) < Ar.r + 1 && this.feetOk(a.band) && this.verticalOk(Ar.y - 3, 6)) this.hitOnce(A, a);
      A.data.prev = s;
      this.wave.position.set(Ar.x + rx * s, Ar.y + 0.3, Ar.z + rz * s);
      this.wave.rotation.y = this.yaw;
      this.wave.scale.set(1, 1, Ar.r * 2 * Math.sqrt(Math.max(0.05, 1 - (s / Ar.r) ** 2)));
      if (((A.pt * 60) | 0) % 3 === 0) this.sys.sparks.burst(this.wave.position.x, Ar.y + 0.6, this.wave.position.z, 4, COL.salt, 3, 0.6, 7, 1.0);
    } else if (A.id === 'headRam') {
      if (A.phase === 'active') {
        this.slide = Math.min(a.lunge, this.slide + (a.lunge / A.active) * dt);
        const fx = Math.sin(A.data.yaw), fz = Math.cos(A.data.yaw);
        if (this.testRect(this.pos.x + fx * 12, this.pos.z + fz * 12, A.data.yaw, a.length, a.width, null, this.pos.y, 6)) this.hitOnce(A, a, { dir: _v4.set(fx, 0, fz) });
      }
    } else if (A.id === 'shake') {
      if (A.phase === 'active') this._throwOff(A);
      else if (A.phase === 'windup' && ((A.t * 60) | 0) % 5 === 0) { // 숨구멍에서 물보라가 새고 갈수록 거세진다
        this.blowholePos(_v1);
        this.sys.sparks.burst(_v1.x, _v1.y + 0.3, _v1.z, 2, COL.salt, 2.5 + 3 * (A.t / A.windup), 0.7, 5, 1.2);
      }
    }
  }
  onRecovery(A) { if (A.id === 'finSweep') this.wave.visible = false; }
  onActCancel(A) {
    if (A.data?.decal) this.sys.decals.hide(A.data.decal);
    if (A.data?.line) this.sys.decals.hide(A.data.line);
    if (this.wave) this.wave.visible = false;
  }
  onActEnd(A) { if (A.id === 'finSweep') this.wave.visible = false; }
  _startSurge(side) {
    const a = this.def.attacks.surge;
    const Ar = this.A;
    this.surge = { side, t: 0, base: Ar.y - 0.5, yaw: this.yaw };
    this.surgeMesh.visible = true;
    this.surgeMesh.position.set(Ar.x, Ar.y - 0.5, Ar.z);
    this.surgeMesh.scale.set(Ar.r, 1, Ar.r);
    // half-disc covers the side where the player stands (theta 0..PI spans local +x when rotated by yaw)
    // the flat half-disc covers local -z; rotate so it covers the whale's right (+1) or left (-1) side
    this.surgeMesh.rotation.set(0, this.yaw + (side > 0 ? -Math.PI / 2 : Math.PI / 2), 0);
    snd(this.game, 'wave', 1.2);
    void a;
  }
  _endSurge(instant) {
    if (!this.surge) return;
    if (instant) { this.surge = null; if (this.surgeMesh) this.surgeMesh.visible = false; this.sys.setSlow('neulbom.surge', 1); }
  }
  hazardsFixed(dt) {
    if (this.shutT > 0) this.shutT -= dt;
    this._softFall();
    // spout updraft timer
    if (this.spoutT > 0) {
      this.spoutT -= dt;
      if (this.updraft) { this.blowholePos(_v1); this.updraft.x = _v1.x; this.updraft.z = _v1.z; }
      if (this.spoutT <= 0 && this.updraft) { physics.removeUpdraft(this.updraft); this.updraft = null; }
    }
    if (this.p2draft) { this.blowholePos(_v1); this.p2draft.x = _v1.x; this.p2draft.z = _v1.z; this.p2draft.y0 = this.pos.y + 5; }
    // poison clouds
    const sp = this.def.attacks.spout;
    for (const c of this.clouds) {
      if (c.phase === 'off') continue;
      c.t += dt;
      if (c.phase === 'tele' && c.t >= sp.telegraph) { c.phase = 'on'; c.t = 0; c.mesh.visible = true; if (c.decal?.owner === this) { c.decal.base = 0.6; c.decal.pulse = 0.5; } this.sys.zoneReset('neulbom.cloud'); this.sys.sparks.burst(c.x, c.y + 1, c.z, 14, COL.poison, 4, 1, 1, 0.3); }
      else if (c.phase === 'on') {
        if (this.testCircle(c.x, c.z, sp.radius - 0.4, null, c.y, 5) && this.player.alive) this.sys.zoneTick('neulbom.cloud', dt, sp.dps, this);
        if (c.t >= sp.dur) { c.phase = 'off'; c.mesh.visible = false; }
      }
    }
    // salt surge
    if (this.surge) {
      const a = this.def.attacks.surge, S = this.surge;
      S.t += dt;
      const total = a.rise + a.dur + a.fall;
      const lvl = S.t < a.rise ? S.t / a.rise : S.t < a.rise + a.dur ? 1 : Math.max(0, 1 - (S.t - a.rise - a.dur) / a.fall);
      const top = S.base + 0.5 + a.level * lvl;
      this.surgeMesh.position.y = top;
      this.surgeMat.opacity = 0.55 * Math.min(1, lvl * 2);
      const Ar = this.A, p = this.player.pos;
      const rx = Math.cos(S.yaw), rz = -Math.sin(S.yaw);
      const side = ((p.x - Ar.x) * rx + (p.z - Ar.z) * rz) * S.side;
      const inside = side > 0 && Math.hypot(p.x - Ar.x, p.z - Ar.z) < Ar.r && p.y < top - 0.05 && lvl > 0.2;
      this.sys.setSlow('neulbom.surge', inside ? a.slow : 1);
      if (S.t >= total) this._endSurge(true);
    }
    // keep body colliders and part capsules on the corpse
    if (this.state !== 'dormant') {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      this.pos.set(this.anchor.x + fx * this.slide, this.anchor.y - this.sinkT * 0.06, this.anchor.z + fz * this.slide);
      this._syncColliders();
      this._syncParts();
    }
  }
  idleFixed(dt) {
    if (this.choice === 'sleep') this.breath += dt;
    if (this.choice === 'end' && this.sinkT < 20) { this.sinkT += dt; this.pos.y = this.anchor.y - this.sinkT * 0.06; this._syncColliders(); }
  }
  onPhase(n) {
    if (n === 2) {
      this.sys.say(stageText(this.def.text.phase2, this.stage));
      this.roll = 0.12;
    }
  }
  onTransitionEnd() {
    if (this.phase === 2 && !this.summonedOnce) {
      this.summonedOnce = true;
      const sm = this.def.attacks.summon, fx = Math.sin(this.yaw), fz = Math.cos(this.yaw), rx = fz, rz = -fx;
      const E = this.game.sys.enemies;
      for (let i = 0; i < sm.count; i++) {
        const s = i % 2 ? 1 : -1, along = -8 + (i >> 1) * 7;
        const x = this.pos.x + fx * along + rx * s * 7.5, z = this.pos.z + fz * along + rz * s * 7.5;
        this.sys.sparks.burst(x, this.pos.y + 2, z, 10, COL.salt, 4, 0.9, 6, 1.0);
        if (typeof E?.spawn !== 'function') continue;
        let e = null;
        for (const kind of [sm.kind, ...sm.fallbackKinds]) {
          try { e = E.spawn(kind, x, z, { aggro: true, emerge: true, persistent: true, summoned: true, source: 'neulbom', region: 1, noRespawn: true }); } catch (_) { e = null; }
          if (e) break;
        }
        if (e) this.summoned.push(e);
      }
      const u = this.def.p2Updraft;
      this.blowholePos(_v1);
      if (!this.p2draft) this.p2draft = physics.addUpdraft({ x: _v1.x, z: _v1.z, y0: this.pos.y + 5, height: u.height, radius: u.radius, strength: u.strength, enabled: () => this.phase >= 2 && this.fighting, tag: 'neulbom.p2' });
    }
  }
  onDefeat() {
    this.clearHazards();
    snd(this.game, 'roar', 1.2);
    this.sys.sparks.burst(this.pos.x, this.pos.y + 6, this.pos.z, 40, COL.salt, 7, 1.6, 4, 1.0);
  }
  dyingFixed() { if (this.dyingT > 3) { this.state = 'dead'; this.sys.setPendingChoice(this); } }
  applyChoice(opt) {
    this.choice = opt;
    if (opt === 'end') { this.sinkT = 0; this.sys.sparks.burst(this.pos.x, this.pos.y + 6, this.pos.z, 30, COL.bone, 4, 1.4, 2, 1.2); }
  }
  onShowDead() {
    this.ensureBuilt();
    this.state = 'dead';
    this.choice = this.game.flag('boss.neulbom.choice') || null;
    this.sinkT = this.choice === 'end' ? 20 : 0;
    this.placeAtSpawn();
    this.pos.y = this.anchor.y - this.sinkT * 0.06;
    this._addColliders();
    this._syncColliders();
  }
  animate(dt) {
    const R = this.root;
    R.position.copy(this.pos); R.rotation.y = this.yaw;
    const A = this.act, t = this.time;
    // fins: sweep fin rises during windup, slams during active
    for (let i = 0; i < 2; i++) {
      const s = i ? 1 : -1;
      let goal = Math.sin(t * 0.7 + i) * 0.04;
      if (A?.id === 'finSweep' && A.data.from === s) goal = A.phase === 'windup' ? 1.1 : -0.25;
      if (A?.id === 'surge') goal = A.phase === 'windup' ? 0.6 : -0.1;
      this.finLift[i] += (goal - this.finLift[i]) * Math.min(1, dt * (A?.phase === 'active' ? 14 : 3));
      this.fins[i].rotation.z = s * this.finLift[i];
    }
    let hp = 0, jaw = 0.08 + Math.sin(t * 0.5) * 0.03;
    if (A?.id === 'headRam') { hp = A.phase === 'windup' ? -0.28 : A.phase === 'active' ? 0.12 : 0.05; jaw = A.phase === 'windup' ? 0.35 : 0.05; }
    if (A?.id === 'spout' && A.phase === 'windup') hp = -0.08;
    if (A?.id === 'shake') hp = A.phase === 'windup' ? 0.03 * Math.sin(A.t * 24) : -0.1;
    if (this.broken) { hp = 0.12; jaw = 0.4; }
    if (this.state === 'dying' || this.state === 'dead') { hp = 0.16; jaw = 0.45; }
    this.headPitch += (hp - this.headPitch) * Math.min(1, dt * (A?.phase === 'active' ? 10 : 3));
    this.jaw += (jaw - this.jaw) * Math.min(1, dt * 4);
    this.head.rotation.x = this.headPitch;
    this.lid.visible = this.shutT > 0 && (this.state === 'fight' || this.state === 'transition');
    this.jawG.rotation.x = this.jaw;
    let roll = this.phase >= 2 && this.fighting ? 0.06 * Math.sin(t * 0.6) : 0;
    if (A?.id === 'surge' && A.phase === 'windup') roll = 0.16 * Math.sin(A.t * 9);
    this.roll += (roll - this.roll) * Math.min(1, dt * 3);
    this.body.rotation.z = this.roll + (A?.id === 'shake' && A.phase !== 'recovery' ? Math.min(0.07, 0.02 + 0.05 * A.t / A.windup) * Math.sin(A.t * 26) : 0);
    const br = this.choice === 'sleep' ? 1 + Math.sin(this.breath * 0.8) * 0.015 : this.state === 'dead' ? 0.93 : 1;
    this.body.scale.set(1, br, 1);
    // spout column
    if (this.spoutT > 0) {
      this.blowholePos(_v1);
      const k = clamp(this.spoutT / 3, 0, 1);
      this.spout.visible = true;
      this.spout.position.set(_v1.x, _v1.y + 6 * k, _v1.z);
      this.spout.scale.set(1 + (1 - k), 12 * k + 0.5, 1 + (1 - k));
      this.spoutMat.opacity = 0.35 * k;
    } else if (this.phase >= 2 && this.fighting) {
      this.blowholePos(_v1);
      this.spout.visible = true;
      this.spout.position.set(_v1.x, _v1.y + 10, _v1.z);
      this.spout.scale.set(1.6, 20, 1.6);
      this.spoutMat.opacity = 0.12 + Math.sin(t * 3) * 0.04;
    } else this.spout.visible = false;
    for (const c of this.clouds) {
      if (c.phase !== 'on') continue;
      let i = 0;
      for (const o of c.offs) {
        const k = Math.min(1, c.t * 2) * o[3];
        _m.compose(_v1.set(c.x + o[0] + Math.sin(t * 0.6 + i) * 0.4, c.y + o[1], c.z + o[2]), _q.setFromAxisAngle(_up, t * 0.2 + i), _s.set(k, k * 0.7, k));
        c.mesh.setMatrixAt(i++, _m);
      }
      c.mesh.instanceMatrix.needsUpdate = true;
      c.mesh.material.opacity = 0.42 * Math.min(1, (this.def.attacks.spout.dur - c.t) / 1.2);
    }
  }
}

// ================================================================== humanoid rig (탁민규, 무명)
const POSE_KEYS = ['hy', 'hx', 'sx', 'sy', 'hd', 'arx', 'arz', 'frx', 'alx', 'alz', 'flx', 'llx', 'lrx', 'slx', 'srx'];
const POSES = {
  idle: { hy: 0, hx: 0.05, sx: 0.08, sy: 0.25, hd: -0.12, arx: -0.55, arz: -0.15, frx: -0.95, alx: -0.3, alz: 0.2, flx: -0.55, llx: -0.15, lrx: 0.2, slx: 0.25, srx: 0.3 },
  windL: { hy: -0.05, hx: 0.1, sx: 0, sy: 0.95, hd: -0.05, arx: -2.3, arz: -0.65, frx: -0.6, alx: -0.6, alz: 0.3, flx: -0.6, llx: -0.35, lrx: 0.35, slx: 0.3, srx: 0.4 },
  strikeL: { hy: -0.1, hx: 0.25, sx: 0.3, sy: -0.85, hd: 0, arx: -0.9, arz: 0.35, frx: -0.15, alx: 0.2, alz: 0.3, flx: -0.4, llx: -0.5, lrx: 0.5, slx: 0.2, srx: 0.6 },
  windH: { hy: -0.15, hx: -0.1, sx: -0.35, sy: 0.3, hd: -0.25, arx: -3.0, arz: -0.2, frx: -0.8, alx: -2.6, alz: 0.2, flx: -0.7, llx: -0.4, lrx: 0.4, slx: 0.5, srx: 0.6 },
  strikeH: { hy: -0.3, hx: 0.55, sx: 0.5, sy: 0, hd: 0.1, arx: -0.45, arz: 0, frx: 0, alx: -0.5, alz: 0.1, flx: 0, llx: -0.7, lrx: 0.6, slx: 0.3, srx: 0.9 },
  windS: { hy: -0.15, hx: 0.1, sx: 0, sy: 1.45, hd: 0, arx: -1.3, arz: -1.3, frx: -0.3, alx: -0.4, alz: 0.5, flx: -0.4, llx: -0.4, lrx: 0.4, slx: 0.4, srx: 0.5 },
  strikeS: { hy: -0.2, hx: 0.2, sx: 0.2, sy: -1.5, hd: 0, arx: -1.25, arz: -1.4, frx: 0, alx: 0, alz: 0.6, flx: -0.2, llx: -0.6, lrx: 0.6, slx: 0.3, srx: 0.6 },
  drink: { hy: 0, hx: 0, sx: -0.12, sy: 0.2, hd: -0.45, arx: -0.3, arz: -0.2, frx: -0.6, alx: -2.0, alz: 0.4, flx: -1.9, llx: -0.1, lrx: 0.1, slx: 0.1, srx: 0.2 },
  parry: { hy: -0.05, hx: 0.1, sx: 0.1, sy: 0.5, hd: 0, arx: -1.6, arz: -0.9, frx: -1.2, alx: -0.5, alz: 0.4, flx: -0.6, llx: -0.3, lrx: 0.4, slx: 0.3, srx: 0.4 },
  broken: { hy: -0.45, hx: 0.6, sx: 0.6, sy: 0, hd: 0.5, arx: 0.2, arz: -0.1, frx: 0, alx: 0.2, alz: 0.1, flx: 0, llx: -1.2, lrx: 0.2, slx: 1.6, srx: 1.4 },
  ripen: { hy: 0.05, hx: -0.1, sx: -0.35, sy: 0, hd: -0.6, arx: -0.4, arz: -1.1, frx: -0.2, alx: -0.4, alz: 1.1, flx: -0.2, llx: -0.1, lrx: 0.1, slx: 0.1, srx: 0.1 },
  stunned: { hy: -0.4, hx: 0.5, sx: 0.4, sy: 0, hd: 0.4, arx: 0.1, arz: -0.1, frx: -0.2, alx: -0.6, alz: 0.2, flx: -1.0, llx: -1.1, lrx: 0.1, slx: 1.5, srx: 1.4 },
  plungeW: { hy: -0.4, hx: 0.4, sx: 0.3, sy: 0, hd: -0.3, arx: -2.8, arz: 0, frx: -0.5, alx: -0.5, alz: 0.4, flx: -0.4, llx: -0.9, lrx: -0.6, slx: 1.4, srx: 1.2 },
  harvested: { hy: 0.05, hx: -0.05, sx: -0.2, sy: 0, hd: -0.5, arx: 0.1, arz: -0.25, frx: 0, alx: 0.1, alz: 0.25, flx: 0, llx: 0, lrx: 0, slx: 0, srx: 0 },
  guard: { hy: -0.05, hx: 0.08, sx: 0.05, sy: 0.4, hd: -0.1, arx: -1.1, arz: -0.5, frx: -1.3, alx: -0.9, alz: 0.3, flx: -1.1, llx: -0.3, lrx: 0.35, slx: 0.35, srx: 0.4 },
};

function buildHumanoid(boss, o) {
  const rig = {};
  const root = new THREE.Group();
  const tumble = new THREE.Group(); tumble.position.y = 0.95; root.add(tumble);
  const hips = new THREE.Group(); tumble.add(hips);
  const cloth = boss.mat(o.cloth), dark = boss.mat(o.dark), skin = boss.mat(o.skin);
  const metal = boss.mat(o.metal || COL.iron);
  boss.flashMats.push(metal);
  rig.skinMat = skin; rig.clothMat = cloth; rig.metalMat = metal;
  const box = (w, h, d, m, x, y, z, parent) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh; };
  box(0.36, 0.2, 0.22, dark, 0, 0, 0, hips);
  const spine = new THREE.Group(); spine.position.y = 0.08; hips.add(spine);
  box(0.46, 0.58, 0.28, cloth, 0, 0.32, 0, spine);
  box(0.5, 0.14, 0.3, dark, 0, 0.6, 0, spine);
  if (o.detail) box(0.02, 0.36, 0.02, boss.mat(o.detail), 0.08, 0.36, 0.15, spine);
  const head = new THREE.Group(); head.position.y = 0.72; spine.add(head);
  box(0.22, 0.26, 0.24, skin, 0, 0.14, 0.01, head);
  if (o.hood) { box(0.28, 0.3, 0.3, dark, 0, 0.16, -0.02, head); box(0.24, 0.06, 0.04, boss.mat('#151414'), 0, 0.16, 0.15, head); }
  else box(0.24, 0.08, 0.26, dark, 0, 0.27, 0, head);
  const limb = (side, upper, lower, w, m, parent, y) => {
    const g = new THREE.Group(); g.position.set(side, y, 0); parent.add(g);
    box(w, upper, w, m, 0, -upper / 2, 0, g);
    const j = new THREE.Group(); j.position.y = -upper; g.add(j);
    box(w * 0.9, lower, w * 0.9, m, 0, -lower / 2, 0, j);
    return [g, j];
  };
  const [armR, foreR] = limb(-0.3, 0.3, 0.28, 0.11, cloth, spine, 0.6);
  const [armL, foreL] = limb(0.3, 0.3, 0.28, 0.11, cloth, spine, 0.6);
  const [legR, shinR] = limb(-0.12, 0.45, 0.45, 0.14, dark, hips, -0.02);
  const [legL, shinL] = limb(0.12, 0.45, 0.45, 0.14, dark, hips, -0.02);
  box(0.1, 0.1, 0.12, skin, 0, -0.31, 0.02, foreR); box(0.1, 0.1, 0.12, skin, 0, -0.31, 0.02, foreL);
  box(0.14, 0.08, 0.26, boss.mat('#1e1c1b'), 0, -0.47, 0.05, shinR); box(0.14, 0.08, 0.26, boss.mat('#1e1c1b'), 0, -0.47, 0.05, shinL);
  // weapon in the right hand (points forward along -y of the forearm, rotated to +z)
  const weapon = new THREE.Group(); weapon.position.set(0, -0.32, 0.04); weapon.rotation.x = Math.PI / 2; foreR.add(weapon);
  const wood = boss.mat(o.handle || COL.wood);
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, o.weaponLen || 1.0, 5), wood);
  handle.position.y = -(o.weaponLen || 1.0) / 2 + 0.12; weapon.add(handle);
  if (o.weapon === 'axe') {
    const blade = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.26, 0.3), metal); blade.position.set(0, -(o.weaponLen || 1.0) + 0.2, 0.12); weapon.add(blade);
  } else {
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.3, 4), metal); tip.position.y = -(o.weaponLen || 1.0) + 0.0; tip.rotation.x = Math.PI; weapon.add(tip);
  }
  Object.assign(rig, { root, tumble, hips, spine, head, armR, foreR, armL, foreL, legR, shinR, legL, shinL, weapon });
  rig.cur = { ...POSES.idle };
  rig.walk = 0; rig.walkAmp = 0; rig.roll = 0;
  return rig;
}

function applyPose(rig, target, k, walkSpeed, dt) {
  const c = rig.cur;
  for (const key of POSE_KEYS) c[key] += ((target[key] ?? 0) - c[key]) * k;
  rig.walkAmp += (clamp(walkSpeed / 4, 0, 1) - rig.walkAmp) * Math.min(1, dt * 8);
  rig.walk += walkSpeed * dt * 2.3;
  const w = Math.sin(rig.walk) * 0.6 * rig.walkAmp, wk = Math.max(0, Math.sin(rig.walk + 1.2)) * 0.7 * rig.walkAmp, wk2 = Math.max(0, Math.sin(rig.walk + 1.2 + Math.PI)) * 0.7 * rig.walkAmp;
  rig.tumble.position.y = 0.95 + c.hy + Math.abs(Math.sin(rig.walk)) * 0.04 * rig.walkAmp;
  rig.tumble.rotation.x = rig.roll;
  rig.hips.rotation.x = c.hx;
  rig.spine.rotation.set(c.sx, c.sy, 0);
  rig.head.rotation.x = c.hd;
  rig.armR.rotation.set(c.arx - w * 0.4, 0, c.arz);
  rig.foreR.rotation.x = c.frx;
  rig.armL.rotation.set(c.alx + w * 0.5, 0, c.alz);
  rig.foreL.rotation.x = c.flx;
  rig.legL.rotation.x = c.llx + w; rig.legR.rotation.x = c.lrx - w;
  rig.shinL.rotation.x = c.slx + wk; rig.shinR.rotation.x = c.srx + wk2;
}

/** Shared mirror-duel AI: roll, parry, feint, combos, flinch. Subclasses add specials. */
class Duelist extends BossBase {
  constructor(sys, def, look) {
    super(sys, def);
    this.look = look;
    this.rig = null;
    this.rollT = 0; this.rollCd = 0; this.parryCd = 0; this.riposteT = 0; this.drinkT = 0; this.stunT = 0; this.parryPoseT = 0;
    this.moveSpeedNow = 0; this.strafeDir = 1; this.strafeT = 0;
    this.cds = {};
    this._seenAtk = null;
  }
  build() {
    this.rig = buildHumanoid(this, this.look);
    this.root.add(this.rig.root);
  }
  onResetStats() {
    this.rollT = 0; this.rollCd = 0; this.parryCd = 0; this.riposteT = 0; this.drinkT = 0; this.stunT = 0; this.parryPoseT = 0;
    this.cds = {}; this.ampUsed = 0; this.buffT = 0; this.dmgMul = 1;
    if (this.rig) this.rig.roll = 0;
  }
  get M() { return this.def.mirror; }
  _cd(id) { return (this.cds[id] || 0) <= 0; }
  _tickCds(dt) { for (const k in this.cds) this.cds[k] -= dt; if (this.rollCd > 0) this.rollCd -= dt; if (this.parryCd > 0) this.parryCd -= dt; if (this.parryPoseT > 0) this.parryPoseT -= dt; }
  _move(dx, dz, speed, dt) {
    const d = Math.hypot(dx, dz);
    if (d < 1e-4) { this.moveSpeedNow = 0; return; }
    this.pos.x += (dx / d) * speed * dt; this.pos.z += (dz / d) * speed * dt;
    const p = this.player.pos, px = this.pos.x - p.x, pz = this.pos.z - p.z, pd = Math.hypot(px, pz);
    if (pd < 1.0 && pd > 1e-4) { this.pos.x = p.x + (px / pd) * 1.0; this.pos.z = p.z + (pz / pd) * 1.0; }
    this.clampArena(this.pos, 1.5);
    this.pos.y = this.sys.groundY(this.pos.x, this.pos.z, this.A.y);
    this.moveSpeedNow = speed;
  }
  think(dt) {
    const M = this.M, p = this.player;
    this._tickCds(dt);
    this.moveSpeedNow = 0;
    const d = this.distToPlayer(), yp = this.yawToPlayer();
    if (this.rollT > 0) {
      this.rollT -= dt;
      const sp = M.rollDist / M.rollTime;
      this._move(Math.sin(this.rollDir), Math.cos(this.rollDir), sp, dt);
      this.rig && (this.rig.roll = (1 - clamp(this.rollT / M.rollTime, 0, 1)) * TAU);
      if (this.rollT <= 0 && this.rig) this.rig.roll = 0;
      return;
    }
    if (this.drinkT > 0) {
      this.drinkT -= dt;
      this._move(-Math.sin(yp), -Math.cos(yp), 0.8, dt);
      if (this.drinkT <= 0) this.finishDrink();
      return;
    }
    if (this.stunT > 0) { this.stunT -= dt; return; }
    if (this.riposteT > 0) { this.riposteT -= dt; if (this.riposteT <= 0 && !this.act) this.startAct('riposte', { lunge: 0.8 }); return; }
    if (this.act) {
      const A = this.act;
      if (A.phase === 'windup') this.yaw = turnToward(this.yaw, yp, this.def.turnRate * (A.t < 0.25 ? 1 : 0.35) * dt);
      if (A.id === 'heavy' && A.data.feint && A.phase === 'windup' && A.t >= M.feintAt) {
        this.cancelAct();
        this.startAct('light', { combo: 0, lunge: 0.6, feinted: true });
        return;
      }
      if (A.phase === 'active' && A.data.lunge && d > 1.3) this._move(Math.sin(this.yaw), Math.cos(this.yaw), A.data.lunge / Math.max(0.05, A.active), dt);
      this.thinkAct?.(A, dt);
      return;
    }
    this.yaw = turnToward(this.yaw, yp, this.def.turnRate * dt);
    // reactive roll: once per player swing
    const pa = p.attack;
    if (pa && pa !== this._seenAtk && p.state === 'attack' && pa.phase === 'windup') {
      this._seenAtk = pa;
      if (d < 3.8 && this.rollCd <= 0 && Math.random() < M.rollChance) { this.startRoll(yp); return; }
    }
    if (this.specialThink?.(dt, d)) return;
    // movement
    this.cool -= dt;
    this.strafeT -= dt;
    if (this.strafeT <= 0) { this.strafeT = rand(1.2, 2.4); this.strafeDir = Math.random() < 0.5 ? -1 : 1; }
    const tx = Math.cos(yp) * this.strafeDir, tz = -Math.sin(yp) * this.strafeDir;
    if (d > M.engage + 0.6 && this.cool <= 0.4) this._move(Math.sin(yp), Math.cos(yp), this.def.moveSpeed ?? 4, dt);
    else if (d > M.strafeRadius + 1.2) this._move(Math.sin(yp) + tx * 0.6, Math.cos(yp) + tz * 0.6, this.def.moveSpeed ?? 4, dt);
    else if (d < 1.6) this._move(-Math.sin(yp) + tx * 0.3, -Math.cos(yp) + tz * 0.3, 2.4, dt);
    else if (this.cool > 0) this._move(tx + Math.sin(yp) * (d - M.strafeRadius) * 0.3, tz + Math.cos(yp) * (d - M.strafeRadius) * 0.3, this.def.strafeSpeed ?? 2.6, dt);
    if (this.cool <= 0 && d <= M.engage + 0.6) this.chooseAttack(d);
  }
  chooseAttack(d) {
    if (this.chooseSpecial?.(d)) return;
    const M = this.M;
    if (Math.random() < 0.6) this.startAct('light', { combo: 0, lunge: 0.6 });
    else this.startAct('heavy', { feint: Math.random() < M.feintChance, lunge: 0.9 });
  }
  startRoll(yp) {
    const M = this.M;
    const side = Math.random() < 0.5 ? -1 : 1;
    this.rollDir = yp + Math.PI + side * 1.1;
    this.rollT = M.rollTime; this.rollCd = M.rollCooldown;
    snd(this.game, 'swing', 0.5);
  }
  startDrink() {
    this.drinkT = this.M.drinkTime; this.ampUsed++;
    snd(this.game, 'drink');
  }
  finishDrink() { this.hp = Math.min(this.hpMax, this.hp + this.hpMax * this.M.drinkHeal); }
  // generic melee arcs
  actTick(A) {
    const a = A.a;
    if (A.phase !== 'active' || !a.range) return;
    if (this.testArc(this.pos.x, this.pos.z, this.yaw, a.range, (a.arcDeg || 90) * D2R)) {
      const res = this.hitOnce(A, a);
      if (res) this.onMeleeResult?.(A, res);
    }
  }
  onActive(A) { if (A.a.range) snd(this.game, 'swing'); }
  onActEnd(A) {
    if (A.id === 'light') {
      const a = A.a, n = (A.data.combo || 0) + 1;
      if (n < (a.combo || 1) && this.distToPlayer() < a.range + 1.6 && Math.random() < 0.75 && this.player.alive) {
        this.startAct('light', { combo: n, lunge: 0.5 }, { ...a, windup: a.comboWindup ?? a.windup });
        return;
      }
    }
    this.onActEndExtra?.(A);
  }
  preHit(hit) {
    if (this.rollT > 0.06 && this.rollT < this.M.rollTime - 0.04) return { killed: false, broke: false, ignored: true, dodged: true, dmg: 0 };
    if (hit.kind === 'execute' || this.broken) return null;
    const neutral = !this.act && this.drinkT <= 0 && this.stunT <= 0 && this.flinchT <= 0 && this.riposteT <= 0;
    const p = this.player.pos;
    const facing = Math.abs(angDiff(this.yaw, yawTo(this.pos.x, this.pos.z, p.x, p.z))) < 1.2;
    if (neutral && facing && this.parryCd <= 0 && Math.random() < this.M.parryChance) {
      this.parryCd = 1.4; this.parryPoseT = 0.35; this.riposteT = 0.2;
      this.rig?.weapon.getWorldPosition(_v1);
      this.sys.sparks.burst(_v1.x, _v1.y, _v1.z, 12, COL.tellWhite, 6, 0.35, 4, 0.3);
      snd(this.game, 'clink', 1.2);
      this.sys.parryPlayer(this);
      return { killed: false, broke: false, ignored: true, parried: true, dmg: 0 };
    }
    return null;
  }
  flinchCheck(pd) {
    const M = this.M, A = this.act;
    if (pd < M.flinchPoise || this.flinchCd > 0 || this.rollT > 0) return;
    if (A && A.a.heavy && A.phase !== 'recovery') return;
    this.cancelAct(); this.drinkT = 0;
    this.flinchT = M.flinchTime; this.flinchCd = M.flinchCooldown;
  }
  onParriedHook() { this.cancelAct(); this.flinchT = 0.7; this.riposteT = 0; }
  posePick() {
    const A = this.act;
    if (this.broken) return POSES.broken;
    if (this.stunT > 0) return POSES.stunned;
    if (this.drinkT > 0) return POSES.drink;
    if (this.parryPoseT > 0) return POSES.parry;
    if (this.flinchT > 0) return POSES.guard;
    if (A) {
      const w = A.phase === 'windup';
      switch (A.id) {
        case 'light': case 'riposte': return w ? POSES.windL : POSES.strikeL;
        case 'heavy': case 'devour': return w ? POSES.windH : POSES.strikeH;
        case 'harvestSlash': return w ? POSES.windS : POSES.strikeS;
        case 'forceRipen': case 'ember': case 'rewind': return POSES.ripen;
        case 'plunge': return w ? POSES.plungeW : POSES.strikeH;
        default: return POSES.idle;
      }
    }
    return POSES.idle;
  }
  animate(dt) {
    if (!this.rig) return;
    this.root.position.copy(this.pos);
    this.root.rotation.y = this.yaw;
    const A = this.act;
    const pose = this.state === 'dying' || this.state === 'dead' ? (this.deathPose || POSES.broken) : this.posePick();
    const fast = A && A.phase === 'active' ? 30 : A && A.phase === 'windup' ? Math.max(4, 3 / Math.max(0.2, A.windup)) : 9;
    applyPose(this.rig, pose, Math.min(1, dt * fast), this.moveSpeedNow, dt);
  }
}

// ================================================================== B4 작황 1위 '탁민규' (미러전)
class MinkyuBoss extends Duelist {
  constructor(sys) {
    super(sys, BOSSES.minkyu, { cloth: '#a8873f', dark: '#5a544c', skin: COL.skin, metal: '#8d9096', weapon: 'axe', weaponLen: 1.0, detail: '#d8d4c8' });
    this.progress = 0; this.sugar = this.def.mirror.sugarStart; this.outcome = null; this.flakeT = 0;
  }
  build() {
    super.build();
    this.sugarSpr = labelSprite(`${this.def.text.sugarLabel} ${this.sugar}`, COL.violet);
    this.sugarSpr.position.set(0, 2.35, 0);
    this.root.add(this.sugarSpr);
    this.skinBase = this.rig.skinMat.color.clone();
    this.clothBase = this.rig.clothMat.color.clone();
  }
  onResetStats() {
    super.onResetStats();
    this.progress = 0; this.sugar = this.def.mirror.sugarStart; this.outcome = null; this.buffT = 0; this.flakeT = 0; this.deathPose = null;
    if (this.rig) { this.rig.skinMat.color.copy(this.skinBase); this.rig.clothMat.color.copy(this.clothBase); this.root.scale.set(1, 1, 1); }
    this._sugarText();
  }
  _sugarText() { if (this.sugarSpr) this.sugarSpr.userData.set(`${this.def.text.sugarLabel} ${Math.round(this.sugar)}`, COL.violet); }
  onBegin(short) {
    if (!short) { this.sys.say(stageText(this.def.text.intro, this.stage)); this.sys.voice(this.def.short, this.def.text.voiceIntro, 0.4); }
    this.shotDist = 5; this.shotHeight = 1.4; this.shotLook = 1.5;
  }
  onFightStart() { this.cool = 0.6; }
  specialThink(dt, d) {
    const M = this.M;
    if (this.ampUsed < M.ampoules && this.hp / this.hpMax < M.ampouleAt[this.ampUsed] && d > 2.4 && this.buffT <= 0) { this.startDrink(); return true; }
    return false;
  }
  finishDrink() {
    super.finishDrink();
    this.sugar = Math.min(this.phase >= 2 ? 100 : 89, this.sugar + this.M.sugarPerDrink);
    this._sugarText();
  }
  chooseSpecial() {
    const a = this.def.attacks, p2 = this.phase >= 2;
    if (this._cd('forceRipen') && this.buffT <= 0 && Math.random() < (p2 ? 0.5 : 0.22)) {
      this.cds.forceRipen = p2 ? a.forceRipen.cooldownP2 : a.forceRipen.cooldown;
      this.startAct('forceRipen');
      return true;
    }
    if (this._cd('harvestSlash') && Math.random() < (p2 ? 0.55 : 0.28)) {
      this.cds.harvestSlash = p2 ? a.harvestSlash.cooldownP2 : a.harvestSlash.cooldown;
      this.startAct('harvestSlash', { lunge: 1.2 });
      return true;
    }
    return false;
  }
  onActive(A) {
    super.onActive(A);
    if (A.id === 'forceRipen') {
      this.buffT = A.a.buff; this.dmgMul = A.a.buffMul;
      this.sys.sparks.burst(this.pos.x, this.pos.y + 1.2, this.pos.z, 16, COL.violet, 3, 0.9, -1, 0.8);
    }
  }
  hazardsFixed(dt) {
    if (this.buffT > 0) {
      this.buffT -= dt;
      this.violetT = Math.max(this.violetT, 0.05);
      if (this.buffT <= 0) { this.dmgMul = 1; this.stunT = this.def.attacks.forceRipen.stunAfter; this.cancelAct(); }
    }
    if (this.phase >= 2 && this.state === 'fight') {
      this.progress = Math.min(100, this.progress + harvestProgressStep(this.def, dt, 0));
      if (this.progress >= 100) this.finish('harvested');
    }
  }
  transitionFixed() {
    const k = 1 - clamp(this.transT / BOSS_COMMON.phaseInvuln, 0, 1);
    this.sugar = lerp(this.def.p2.sugarFrom, this.def.p2.sugarTo, k);
    this._sugarText();
    this.rig.skinMat.color.copy(this.skinBase).lerp(_col.set(COL.pastel), k * 0.85);
  }
  onPhase(n) {
    if (n !== 2) return;
    this.windupMul = this.def.p2.windupMul;
    this.progress = 0;
    this.sys.say(stageText(this.def.text.phase2, this.stage));
    this.sys.voice(this.def.short, this.def.text.voiceP2, 1.4);
    this.cds.harvestSlash = 1.5; this.cds.forceRipen = 4;
  }
  onDamaged(dmg) { if (this.phase >= 2 && this.state === 'fight') this.progress = Math.min(100, this.progress + harvestProgressStep(this.def, 0, dmg)); }
  onZeroHp() { if (this.phase >= 2) { this.progress = 100; this.finish('harvested'); } else this.defeat('killed'); }
  applyHit(hit = {}, part = null) {
    if (hit.kind === 'execute' && this.broken && this.phase >= 2 && this.alive) { this.finish('executed'); return { killed: true, broke: false, dmg: hit.dmg || 0 }; }
    const r = super.applyHit(hit, part);
    if (this.progress >= 100 && this.alive) this.finish('harvested');
    return r;
  }
  finish(outcome) {
    if (!this.alive) return;
    this.outcome = outcome;
    this.deathPose = outcome === 'harvested' ? POSES.harvested : POSES.broken;
    this.defeat(outcome);
    const T = this.def.text;
    this.sys.say(stageText(outcome === 'harvested' ? T.harvested : T.executed, this.stage));
    this.sys.voice(this.def.short, outcome === 'harvested' ? T.lastHarvested : T.lastExecuted, 0.8);
  }
  dyingFixed(dt) {
    if (this.outcome === 'harvested') {
      this.flakeT -= dt;
      if (this.flakeT <= 0 && this.dyingT < 4.5) { this.flakeT = 0.08; this.sys.sparks.burst(this.pos.x, this.pos.y + 1.0 + Math.random() * 0.8, this.pos.z, 3, COL.paper, 1.2, 1.6, -1.5, 1.2); }
      const k = clamp(this.dyingT / 3, 0, 1);
      this.rig.skinMat.color.copy(this.skinBase).lerp(_col.set(COL.pastel), 0.85 + 0.15 * k);
      this.rig.clothMat.color.copy(this.clothBase).lerp(_col.set(COL.pastelGloss), k * 0.6);
      if (this.dyingT > 3.2) this.root.scale.y = Math.max(0.55, 1 - (this.dyingT - 3.2) * 0.25);
      if (this.dyingT > 3.2) this.deathPose = POSES.stunned;
    }
    if (this.dyingT > 6) { this.state = 'dead'; }
  }
  hudInfo() {
    if (this.phase >= 2) return { name: this.name, hp: this.progress, max: 100, extra: { mode: 'harvest', label: this.openTune?.progressLabel || this.def.text.progressLabel, phase: 2 } };
    return null;
  }
  animate(dt) {
    super.animate(dt);
    if (this.sugarSpr) this.sugarSpr.visible = !isOpen(this.game) && (this.fighting || this.state === 'dormant'); // '당도' 이름표는 이야기 모드에만
    if (this.buffT > 0) this.rig.metalMat.emissive.copy(VIOLET).multiplyScalar(0.5 + 0.3 * Math.sin(this.time * 10));
  }
}

// ================================================================== B6 P2 '무명' (아군 / 적 미러)
function contractKit(game) {
  const out = new Set();
  let list = null;
  try { list = game.sys.contracts?.list?.(); } catch (_) { list = null; }
  if (!Array.isArray(list)) list = game.state?.contracts?.slots || [];
  for (const it of list) {
    if (it && typeof it === 'object' && (it.signed === false || it.broken === true)) continue; // contracts.list() returns every god
    const id = String((it && typeof it === 'object' ? (it.god || it.godId || it.id) : it) || '').toLowerCase();
    if (!id || id === 'null' || id === 'undefined') continue;
    if (/him|lamp|ember|희미/.test(id)) out.add('ember');
    else if (/dol|back|rewind|돌아/.test(id)) out.add('rewind');
    else if (/ippal|teeth|tooth|gate|devour|이빨/.test(id)) out.add('devour');
    else if (/kkori|tail|wind|꼬리/.test(id)) out.add('plunge');
  }
  if (!out.size) { out.add('ember'); out.add('plunge'); }
  return out;
}

class MumyeongFigure extends Duelist {
  constructor(sys, rootBoss) {
    const R = BOSSES.root, md = R.mumyeong;
    const def = {
      id: 'mumyeong', name: R.text.mumyeongName, hp: md.hp, poiseMax: md.poiseMax, radius: md.radius, height: md.height,
      attacks: md.attacks, cooldown: md.cooldown, mirror: md.mirror, moveSpeed: md.moveSpeed, strafeSpeed: 2.8, turnRate: 7,
      phases: [{ id: 1, at: 1.0 }], text: {},
    };
    super(sys, def, { cloth: '#3a3836', dark: '#232120', skin: '#8a7c70', metal: '#4a4c50', weapon: 'pipe', weaponLen: 1.1, hood: true });
    this.rootBoss = rootBoss;
    this.mode = 'enemy';
    this.hist = []; this.histT = 0; this.emberT = 0; this.yielded = false;
    this.faceOnStart = true;
  }
  get A() { return this.sys.arenaOf('root'); }
  build() {
    super.build();
    this.tag = labelSprite(BOSSES.root.text.mumyeongTag, '#d9d4cc');
    this.tag.position.set(0, 2.3, 0);
    this.root.add(this.tag);
  }
  spawn(mode) {
    this.ensureBuilt();
    this.mode = mode;
    this.resetStats();
    this.kit = contractKit(this.game);
    this.yielded = false; this.hist.length = 0; this.emberT = 0;
    const A = this.A, p = this.player.pos;
    const a = yawTo(A.x, A.z, p.x, p.z) + (mode === 'ally' ? 0.5 : Math.PI * 0.6);
    this.pos.set(A.x + Math.sin(a) * (A.r - 6), A.y, A.z + Math.cos(a) * (A.r - 6));
    this.pos.y = this.sys.groundY(this.pos.x, this.pos.z, A.y);
    this.yaw = yawTo(this.pos.x, this.pos.z, p.x, p.z);
    this.state = 'fight'; this.alive = true;
    this.root.visible = true;
    this.deathPose = null;
    if (mode === 'enemy') { this.register(); this.cool = 1.2; }
    this.sys.sparks.burst(this.pos.x, this.pos.y + 1, this.pos.z, 20, '#2a2628', 3, 1.0, 0, 0.8);
  }
  despawn() {
    this.unregister();
    this.alive = false; this.state = 'dormant';
    if (this.root) this.root.visible = false;
  }
  think(dt) {
    if (this.mode === 'ally') { this._allyThink(dt); return; }
    this.histT -= dt;
    if (this.histT <= 0) { this.histT = 0.25; this.hist.push({ x: this.pos.x, z: this.pos.z, hp: this.hp }); if (this.hist.length > 13) this.hist.shift(); }
    if (this.emberT > 0) { this.emberT -= dt; this.flashT = 0; }
    super.think(dt);
  }
  _allyThink(dt) {
    this._tickCds(dt);
    this.moveSpeedNow = 0;
    const A = this.A, p = this.player.pos;
    const tg = this.rootBoss.allyFocus(_v3);
    const fx = tg ? tg.x : A.x, fz = tg ? tg.z : A.z;
    // stand between the player and the threat
    const dx = fx - p.x, dz = fz - p.z, d = Math.hypot(dx, dz) || 1;
    const gx = p.x + (dx / d) * 2.6, gz = p.z + (dz / d) * 2.6;
    const mx = gx - this.pos.x, mz = gz - this.pos.z, md = Math.hypot(mx, mz);
    if (md > 0.8) this._move(mx, mz, Math.min(this.def.moveSpeed, md * 3), dt);
    this.yaw = turnToward(this.yaw, yawTo(this.pos.x, this.pos.z, fx, fz), 6 * dt);
  }
  deflect() {
    this.parryPoseT = 0.35;
    this.rig?.weapon.getWorldPosition(_v1);
    this.sys.sparks.burst(_v1.x, _v1.y, _v1.z, 10, COL.tellWhite, 5, 0.35, 4, 0.3);
    snd(this.game, 'clink');
  }
  specialThink(dt, d) {
    const a = this.def.attacks;
    if (this.kit.has('rewind') && this._cd('rewind') && this.hist.length >= 12) {
      const old = this.hist[0];
      if (old.hp - this.hp > this.hpMax * 0.12) { this.cds.rewind = a.rewind.cooldown; this.startAct('rewind', { x: old.x, z: old.z, hp: old.hp }); return true; }
    }
    if (this.kit.has('ember') && this._cd('ember') && this.emberT <= 0 && d > 3) { this.cds.ember = a.ember.cooldown; this.startAct('ember'); return true; }
    if (this.kit.has('plunge') && this._cd('plunge') && d > 4 && d < 14) { this.cds.plunge = a.plunge.cooldown; this.startAct('plunge'); return true; }
    return false;
  }
  chooseSpecial(d) {
    const a = this.def.attacks;
    if (this.kit.has('devour') && this._cd('devour') && Math.random() < 0.35) { this.cds.devour = a.devour.cooldown; this.startAct('devour', { lunge: 0.9 }); return true; }
    if (this.kit.has('plunge') && this._cd('plunge') && Math.random() < 0.2) { this.cds.plunge = a.plunge.cooldown; this.startAct('plunge'); return true; }
    void d;
    return false;
  }
  onActStart(A) {
    if (A.id === 'plunge') {
      const p = this.player.pos;
      A.data.sx = this.pos.x; A.data.sz = this.pos.z; A.data.sy = this.pos.y;
      _v1.set(p.x, 0, p.z); this.clampArena(_v1, 2);
      A.data.x = _v1.x; A.data.z = _v1.z; A.data.y = this.sys.groundY(_v1.x, _v1.z, this.A.y);
      A.data.decal = this.sys.decals.show({ kind: 'circle', x: A.data.x, z: A.data.z, y: A.data.y, r: A.a.radius, color: 'red', dur: A.windup + 0.1, alpha: 0.38, owner: this });
    }
  }
  onActive(A) {
    super.onActive(A);
    if (A.id === 'ember') { this.emberT = A.a.buff; }
    else if (A.id === 'rewind') {
      this.sys.sparks.burst(this.pos.x, this.pos.y + 1, this.pos.z, 14, '#d9d4cc', 3, 0.6, 0, 0.5);
      this.pos.set(A.data.x, this.sys.groundY(A.data.x, A.data.z, this.A.y), A.data.z);
      this.hp = Math.max(this.hp, A.data.hp);
      this.hist.length = 0;
      this.sys.sparks.burst(this.pos.x, this.pos.y + 1, this.pos.z, 14, '#d9d4cc', 3, 0.6, 0, 0.5);
    } else if (A.id === 'plunge') {
      this.pos.set(A.data.x, A.data.y, A.data.z);
      snd(this.game, 'slam');
      this.game.rig?.shake?.(0.2, 0.3);
      this.sys.sparks.burst(A.data.x, A.data.y + 0.2, A.data.z, 18, '#6b625a', 5, 0.8, 8, 0.9);
    }
  }
  thinkAct(A) {
    if (A.id === 'plunge' && A.phase === 'windup') {
      const k = clamp(A.t / A.windup, 0, 1);
      this.pos.x = lerp(A.data.sx, A.data.x, k); this.pos.z = lerp(A.data.sz, A.data.z, k);
      this.pos.y = lerp(A.data.sy, A.data.y, k) + Math.sin(k * Math.PI) * 5;
    }
  }
  actTick(A) {
    if (A.id === 'plunge') {
      if (A.phase === 'active' && this.testCircle(A.data.x, A.data.z, A.a.radius, null, A.data.y)) this.hitOnce(A, A.a);
      return;
    }
    super.actTick(A);
  }
  onMeleeResult(A, res) {
    const landed = res && (res.result === 'hit' || res.result === 'knockdown' || res.result === 'dead' || res.result === 'block');
    if (!landed) return;
    if (A.id === 'devour') this.hp = Math.min(this.hpMax, this.hp + (res.dmg || A.a.dmg) * A.a.heal);
    if (this.emberT > 0 && res.result !== 'block') { const e = this.def.attacks.ember; this.sys.burnPlayer(e.burnDps, e.burnTime, this); }
  }
  invulnerable() { return this.mode === 'ally'; }
  onZeroHp() {
    this.yielded = true;
    this.cancelAct();
    this.alive = false; this.state = 'dying'; this.dyingT = 0;
    this.unregister();
    this.deathPose = POSES.stunned;
    this.game.events.emit('boss:mumyeong', { state: 'yield' });
  }
  dyingFixed() { }
  animate(dt) {
    super.animate(dt);
    if (this.emberT > 0) this.rig.metalMat.emissive.set(COL.ember).multiplyScalar(0.55 + 0.25 * Math.sin(this.time * 18));
  }
}

// ================================================================== B6 마름의 심장 '뿌리' (깊은목 B4, 내부 공간)
class RootBoss extends BossBase {
  constructor(sys) {
    super(sys, BOSSES.root);
    this.faceOnStart = false;
    this.panels = []; this.cores = []; this.tentacles = [];
    this.mumyeong = new MumyeongFigure(sys, this);
    this.floorBuilt = false;
    this.letterNames = [];
  }
  placeAtSpawn() { const A = this.A; this.pos.set(A.x, A.y, A.z); this.yaw = 0; }
  build() {
    const A = this.A, F = this.def.floor;
    const tex = docTexture();
    this.matPanel = this.mat(0xffffff, tex ? { map: tex } : {});
    this.flashMats.push(this.matPanel);
    // trunk: stacked white window panels
    const N = 150;
    this.trunk = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 2.2, 0.12), this.matPanel, N);
    this.trunk.castShadow = true;
    this.trunkBase = []; this.trunkOpen = [];
    for (let i = 0; i < N; i++) {
      const h = Math.pow(Math.random(), 0.8) * 14;
      const r = lerp(5.2, 1.2, h / 14) + rand(-0.4, 0.4);
      const a = rand(0, TAU);
      const base = new THREE.Matrix4().compose(_v1.set(Math.sin(a) * r, h + 1, Math.cos(a) * r), _q.setFromEuler(_e.set(rand(-0.5, 0.5), a, rand(-0.4, 0.4))), _s.set(1, rand(0.8, 1.3), 1));
      const ro = r + rand(5, 11);
      const open = new THREE.Matrix4().compose(_v1.set(Math.sin(a) * ro, Math.max(0.1, h * 0.25), Math.cos(a) * ro), _q.setFromEuler(_e.set(-Math.PI / 2 + rand(-0.2, 0.2), a, rand(-0.5, 0.5))), _s.set(1, 1, 1));
      this.trunkBase.push(base); this.trunkOpen.push(open);
      this.trunk.setMatrixAt(i, base);
    }
    this.root.add(this.trunk);
    // heart
    this.heartMat = this.mat(COL.violet);
    this.heart = new THREE.Mesh(new THREE.IcosahedronGeometry(1.5, 0), this.heartMat);
    this.heart.position.y = 5.5; this.root.add(this.heart);
    // outer strata: windows layered like cliffs around the arena
    const M2 = 110;
    const wall = new THREE.InstancedMesh(new THREE.BoxGeometry(3.2, 2.4, 0.2), this.matPanel, M2);
    for (let i = 0; i < M2; i++) {
      const a = (i / M2) * TAU * 3 + rand(-0.1, 0.1);
      const r = A.r + 2 + rand(0, 6), h = rand(0, 22);
      _m.compose(_v1.set(Math.sin(a) * r, h, Math.cos(a) * r), _q.setFromEuler(_e.set(rand(-0.3, 0.3), a + Math.PI, rand(-0.3, 0.3))), _s.set(1, 1, 1));
      wall.setMatrixAt(i, _m);
    }
    this.root.add(wall);
    // floor panels (flip) + catch floor 2 m below
    const P = F.panel, n = Math.ceil((A.r * 2) / P) + 1;
    const tmp = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const x = A.x - A.r - P / 2 + (i + 0.5) * P, z = A.z - A.r - P / 2 + (j + 0.5) * P;
      if (Math.hypot(x - A.x, z - A.z) > A.r + P * 0.4) continue;
      tmp.push({ i, j, x, z });
    }
    this.floorMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(P - 0.1, F.thickness, P - 0.1), lambert(0xffffff, tex ? { map: tex } : {}), tmp.length);
    this.floorMesh.receiveShadow = true;
    this.game.scene.add(this.floorMesh);
    this.panelIndex = new Map();
    tmp.forEach((t, k) => {
      const c = { type: 'box', x: t.x, y: A.y - F.thickness / 2, z: t.z, hx: P / 2, hy: F.thickness / 2, hz: P / 2, surface: 'stone', tag: 'root.panel' }; // 물리에는 onFirstShown에서 건다
      const shade = 0.78 + Math.random() * 0.18;
      const pnl = { ...t, k, c, cy: c.y, state: 'up', t: 0, ang: 0, drop: 0, tint: 0, shade };
      this.panels.push(pnl);
      this.panelIndex.set(t.i * 1000 + t.j, pnl);
      this.floorMesh.setColorAt(k, _col.setRGB(shade, shade * 0.98, shade * 0.95));
    });
    this.catchFloor = { type: 'cyl', x: A.x, z: A.z, r: A.r + 3, y0: A.y - F.drop - 1, y1: A.y - F.drop, surface: 'stone', tag: 'root.catch' };
    const pit = new THREE.Mesh(new THREE.CircleGeometry(A.r + 3, 40), new THREE.MeshLambertMaterial({ color: '#3d3a42' })); // 바닥 아래 구덩이: 판보다 어둡되 검게 뭉개지지 않게
    pit.rotation.x = -Math.PI / 2; pit.position.set(A.x, A.y - F.drop + 0.01, A.z);
    this.game.scene.add(pit);
    this.pit = pit;
    this.floorMesh.visible = pit.visible = false; // 보이기는 update가 정한다
    this._writeFloor();
    // cores (P2)
    const C = this.def.cores;
    for (let i = 0; i < C.count; i++) {
      const a = Math.PI / 4 + (i / C.count) * TAU;
      const g = new THREE.Group();
      g.position.set(Math.sin(a) * C.ring, 0, Math.cos(a) * C.ring);
      const pb = new GeoBuilder(true);
      for (let k = 0; k < 6; k++) pb.add(new THREE.BoxGeometry(1.4, 2.0, 0.1), '#ffffff', Math.sin(k) * 0.5, 0.9, Math.cos(k) * 0.5, rand(-0.3, 0.3), k, rand(-0.2, 0.2));
      g.add(new THREE.Mesh(pb.build(), this.matPanel));
      const cm = this.mat(COL.violet);
      const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), cm);
      crystal.position.y = 2.2; g.add(crystal);
      g.visible = false;
      this.root.add(g);
      const core = this._makeCore(i, g, crystal, cm);
      core.pos.set(A.x + g.position.x, A.y, A.z + g.position.z);
      this.cores.push(core);
    }
    // tentacles (P2)
    for (let i = 0; i < 3; i++) {
      const tb = new GeoBuilder();
      tb.add(new THREE.CylinderGeometry(0.12, 0.75, 5, 6, 3), COL.bark, 0, 2.5, 0);
      for (let k = 0; k < 5; k++) tb.add(new THREE.BoxGeometry(0.5, 0.7, 0.05), COL.paper, Math.sin(k * 2) * 0.5, 0.8 + k * 0.8, Math.cos(k * 2) * 0.5, 0.3, k * 2, 0);
      const mesh = new THREE.Mesh(tb.build(), this.mat(0xffffff, { vertexColors: true }));
      mesh.visible = false; this.game.scene.add(mesh);
      this.tentacles.push({ mesh, state: 'off', t: 0, x: 0, z: 0, target: null, hits: new Set(), decal: null });
    }
    // amber shields (P3, kept memories) orbit the player
    const S = this.def.shields;
    this.shieldMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.42, 0.56, 0.04), new THREE.MeshLambertMaterial({ color: COL.amber, emissive: new THREE.Color(COL.amber).multiplyScalar(0.35), transparent: true, opacity: 0.85 }), S.max);
    this.shieldMesh.count = 0; this.shieldMesh.frustumCulled = false;
    this.game.scene.add(this.shieldMesh);
  }
  looseMeshes() { return [this.floorMesh, this.pit, this.shieldMesh, ...this.tentacles.map((t) => t.mesh)]; }
  /** 판·핵은 싸움터 좌표로 만든다. 미리 만든 뒤에 깊은목이 다른 자리를 알려 주었으면, 처음 보이기 전에 그 자리로 다시 만든다. */
  buildMeshes() {
    const A = this.A, at = [A.x, A.y, A.z, A.r].join();
    if (this.root && !this._shown && this._builtAt !== at) {
      for (const o of [this.root, ...this.looseMeshes()]) { o.parent?.remove(o); o.traverse((n) => n.geometry?.dispose()); }
      for (const m of this.mats) m.dispose();
      this.mats.length = this.flashMats.length = this.panels.length = this.cores.length = this.tentacles.length = 0;
      this.root = this.mesh = null;
    }
    if (!this.root) this._builtAt = at;
    super.buildMeshes();
  }
  onFirstShown() {
    for (const q of this.panels) physics.addCollider(q.c);
    physics.addCollider(this.catchFloor);
    this.floorBuilt = true;
  }
  _makeCore(i, group, crystal, cm) {
    const owner = this, C = this.def.cores;
    const core = {
      id: this.id + '.core' + i, kind: 'boss.root.core', isBoss: true, isElite: false, isPart: true, owner, name: this.name,
      pos: new THREE.Vector3(), yaw: 0, radius: C.radius, height: C.height, hp: C.hp, hpMax: C.hp, poise: 0, poiseMax: 99999, broken: false,
      attack: null, group, crystal, cm, dead: false,
      get defense() { return owner.defense; },
      get alive() { return owner.alive && owner.phase === 2 && !core.dead && owner.state === 'fight'; }, set alive(_) { /* derived */ },
      applyHit(hit) { return owner.coreHit(core, hit); },
      onParried() { },
    };
    return core;
  }
  coreHit(core, hit) {
    if (!core.alive) return { killed: false, broke: false, ignored: true, dmg: 0 };
    let dmg = this._plungeBase((hit.dmg || 0) * (hit.bossReduced === false ? BOSS_COMMON.damageTakenMul : 1), hit);
    if (hit.kind === 'plunge' && this.openTune) {
      const one = this._plungeOnce(dmg, 0);
      if (!one) return { killed: false, broke: false, ignored: true, dmg: 0 };
      dmg = one.dmg;
    }
    core.hp = Math.max(0, core.hp - dmg);
    this.sys.sparks.burst(core.pos.x, core.pos.y + 2.2, core.pos.z, 6, COL.violet, 4, 0.5, 4, 0.5);
    snd(this.game, 'crack');
    this.hp = this.cores.reduce((s, c) => s + c.hp, 0);
    if (core.hp <= 0) {
      core.dead = true;
      this.game.sys.enemies?.unregister?.(core);
      const pl = this.player; if (pl.lockTarget === core) pl.lockTarget = null;
      core.crystal.visible = false;
      this.sys.sparks.burst(core.pos.x, core.pos.y + 2.2, core.pos.z, 30, COL.violet, 6, 1.0, 6, 0.8);
      snd(this.game, 'break');
      // 자유 탐험: 핵 하나가 부서지면 솟은 줄기가 걷히고 잠시 조용하다(다음 핵으로 옮겨 갈 틈)
      if (this.openTune) { this._clearTentacles(); this.tentT = Math.max(this.tentT, BOSS_COMMON.openCoreQuiet); }
      this.game.events.emit('boss:core', { id: 'root', left: this.cores.filter((c) => !c.dead).length });
    }
    return { killed: core.hp <= 0, broke: false, dmg };
  }
  _clearTentacles() {
    for (const t of this.tentacles) {
      if (t.state === 'tele' && t.decal) this.sys.decals.hide(t.decal);
      t.state = 'off'; if (t.mesh) t.mesh.visible = false;
    }
  }
  _writeFloor() {
    if (!this.floorMesh) return;
    const F = this.def.floor;
    for (const p of this.panels) {
      _q.setFromAxisAngle(_v2.set(1, 0, 0), p.ang);
      _m.compose(_v1.set(p.x, this.A.y - F.thickness / 2 - p.drop, p.z), _q, _s.set(1, 1, 1));
      this.floorMesh.setMatrixAt(p.k, _m);
      if (p.tintDirty) {
        const s = p.shade;
        if (p.tint > 0) _col.setRGB(lerp(s, 0.7, p.tint), lerp(s, 0.15, p.tint), lerp(s, 0.12, p.tint));
        else _col.setRGB(s, s * 0.98, s * 0.95);
        this.floorMesh.setColorAt(p.k, _col);
        p.tintDirty = false;
        this._colorDirty = true;
      }
    }
    this.floorMesh.instanceMatrix.needsUpdate = true;
    if (this._colorDirty && this.floorMesh.instanceColor) { this.floorMesh.instanceColor.needsUpdate = true; this._colorDirty = false; }
  }
  _panelAt(x, z) {
    if (!this.panelIndex) return null;
    const A = this.A, P = this.def.floor.panel;
    const i = Math.floor((x - (A.x - A.r - P / 2)) / P), j = Math.floor((z - (A.z - A.r - P / 2)) / P);
    return this.panelIndex.get(i * 1000 + j) || null;
  }
  _restoreFloor() {
    for (const p of this.panels) { p.state = 'up'; p.ang = 0; p.drop = 0; p.tint = 0; p.tintDirty = true; p.c.y = p.cy; }
    this._writeFloor();
    this._liftFromPit();
  }
  /** A player in the 2 m pit under a closed panel (returned, or knocked sideways) is lifted back onto the floor. */
  _liftFromPit() {
    if (!this.floorBuilt) return;
    const p = this.player, A = this.A, F = this.def.floor;
    if (p.pos.y >= A.y - 0.3 || p.pos.y < A.y - F.drop - 1.5) return;
    if (Math.hypot(p.pos.x - A.x, p.pos.z - A.z) > A.r + 1) return;
    const q = this._panelAt(p.pos.x, p.pos.z);
    if (q && q.state !== 'up') return;
    p.pos.y = A.y + 0.02; p.vel.y = 0;
    if (p.state === 'air') p.setState?.('idle');
  }
  onResetStats() {
    this.hpMax = Math.round(this._phaseHp(0) * (this.hpMul || 1)); this.hp = this.hpMax;
    this.trunkK = 0; this.tentT = 2; this.letterT = 2.5; this.flipT = 8; this.lineT = 4;
    this.mumyeongMode = null;
    if (this.floorBuilt) this._restoreFloor();
    for (const c of this.cores) { c.hpMax = Math.round((this.openTune?.coreHp ?? this.def.cores.hp) * (this.hpMul || 1)); c.hp = c.hpMax; c.dead = false; c.crystal.visible = true; c.group.visible = false; }
    for (const t of this.tentacles) { t.state = 'off'; t.mesh.visible = false; }
    this.mumyeong.despawn();
    this.sys.setupShields(0);
    this.radius = this.def.radius; this.height = this.def.height;
  }
  _phaseHp(i) { return (this.openTune?.phaseHp || this.def.phaseHp)[i]; }
  onReset() { this.clearHazards(); }
  clearHazards() {
    for (const t of this.tentacles) { t.state = 'off'; if (t.mesh) t.mesh.visible = false; if (t.decal) this.sys.decals.hide(t.decal); }
    this.mumyeong.despawn();
    this.sys.setupShields(0);
    if (this.floorBuilt) this._restoreFloor();
  }
  onBegin(short) {
    if (!short) this.sys.say(stageText(this.def.text.intro, this.stage));
    this.shotDist = 22; this.shotHeight = 6; this.shotLook = 6;
  }
  /** 단계 이름: 이야기 모드는 창·무명·잔향, 자유 탐험은 1~3단계. */
  _phaseName(n) { return this.openTune ? `${n}단계` : this.def.text.phaseName[n - 1]; }
  onFightStart() { this.cool = 1.2; this.sys.banner(this._phaseName(1), this.def.short); }
  invulnerable() { return this.phase === 2; }
  applyDamage(dmg, hit) {
    if (dmg <= 0 || this.phase === 2) return;
    this.hp = Math.max(0, this.hp - dmg);
    if (this.hp <= 0 && this.state === 'fight') {
      if (this.phase === 1) this.enterPhase(2);
      else if (this.phase === 3) this.defeat('killed');
    }
    void hit;
  }
  checkPhase() { }
  onPhase(n) {
    const T = this.def.text;
    this.sys.banner(this._phaseName(n), this.def.short);
    if (n === 2) {
      this.hpMax = Math.round(this._phaseHp(1) * (this.hpMul || 1)); this.hp = this.hpMax;
      // 자유 탐험: 줄기가 다치지 않는 까닭을 화면에 적는다(핵을 먼저 부숴야 한다)
      if (this.openTune?.p2Hint) { this.game.ui?.subtitle?.(this.openTune.p2Hint, 6); this._hintT = 14; }
      for (const c of this.cores) { c.group.visible = true; c.dead = false; c.hp = c.hpMax; c.crystal.visible = true; this.game.sys.enemies?.register?.(c); }
      const f = this.game.flag('mumyeong.ally');
      this.mumyeongMode = f === true || f === 'ally' ? 'ally' : f === false || f === 'enemy' ? 'enemy' : null;
      if (this.mumyeongMode) {
        this.mumyeong.spawn(this.mumyeongMode);
        this.sys.say(stageText(T.p2Say, this.stage));
        this.sys.voice(T.mumyeongName, this.mumyeongMode === 'ally' ? T.p2Ally : T.p2Enemy, 0.8);
      }
      this.tentT = 1.6;
    } else if (n === 3) {
      if (this._hintT > 0) this.game.ui?.subtitle?.('', 0); // 핵이 모두 부서졌다: 2단계 안내를 바로 지운다
      this._hintT = 0;
      for (const c of this.cores) { this.game.sys.enemies?.unregister?.(c); c.group.visible = false; }
      if (this.mumyeongMode === 'ally') this.mumyeong.despawn();
      this.hpMax = Math.round(this._phaseHp(2) * (this.hpMul || 1)); this.hp = this.hpMax;
      this.radius = 2.6; this.height = 8;
      const mem = this.sys.readMemories();
      this.burned = mem.burned.length; this.kept = mem.kept.length;
      const openLetters = !!this.openTune;
      if (openLetters) { this.burned = this.openTune.letters | 0; this.kept = 0; }
      this.letterNames = openLetters ? [this.def.short] : mem.burned.slice(0, 32).map((s) => (s.length > 9 ? s.slice(0, 8) + '…' : s));
      if (!this.letterNames.length) this.letterNames = [T.letterFallback];
      this.sys.setLetterAtlas(this.letterNames);
      this.sys.setupShields(this.kept);
      this.sys.say(stageText(T.p3Say, this.stage));
      this.sys.hasol(this.kept > 0 ? T.p3Hasol : T.p3HasolNone);
      this.letterT = 2.2; this.flipT = 7; this.lineT = 3;
    }
  }
  transitionFixed(dt) {
    if (this.phase === 3) this.trunkK = Math.min(1, this.trunkK + dt / BOSS_COMMON.phaseInvuln);
  }
  allyFocus(out) {
    for (const t of this.tentacles) if (t.state !== 'off') return out.set(t.x, 0, t.z);
    let best = null, bd = Infinity;
    const p = this.player.pos;
    for (const c of this.cores) { if (c.dead) continue; const d = c.pos.distanceToSquared(p); if (d < bd) { bd = d; best = c; } }
    return best ? out.set(best.pos.x, 0, best.pos.z) : null;
  }
  think(dt) {
    if (this.act) return;
    this.cool -= dt;
    if (this.phase === 3) { this.flipT -= dt; this.lineT -= dt; }
    if (this.cool > 0) return;
    const p = this.player.pos;
    const onPanel = Math.abs(p.y - this.A.y) < 0.6 && !!this._panelAt(p.x, p.z);
    if (this.phase === 1) {
      const r = Math.random();
      if (r < 0.38) this.startAct('bladeLine');
      else if (r < 0.74 || !onPanel) this.startAct('bladeFan');
      else this.startAct('floorFlip');
    } else if (this.phase === 2) {
      if (Math.random() < 0.5) this.startAct('bladeLine'); else this.cool = 1.5;
      this.cool = Math.max(this.cool, 2.5);
    } else {
      if (this.flipT <= 0 && onPanel) { this.flipT = 12; this.startAct('floorFlip'); }
      else if (this.burned === 0 && this.lineT <= 0) { this.lineT = 6; this.startAct('bladeLine'); }
      else if (this.lineT <= 0 && Math.random() < 0.3) { this.lineT = 9; this.startAct('bladeFan'); }
      else this.cool = 0.5;
    }
  }
  onActStart(A) {
    if (A.id === 'floorFlip') {
      const p = this.player.pos, F = this.def.floor;
      const c = this._panelAt(p.x, p.z);
      A.data.cells = [];
      if (c) for (let di = -1; di <= 1; di++) for (let dj = -1; dj <= 1; dj++) {
        const q = this.panelIndex.get((c.i + di) * 1000 + (c.j + dj));
        if (q && q.state === 'up') { q.state = 'tele'; q.t = 0; A.data.cells.push(q); }
      }
      void F;
    } else {
      this.heartPulse = 1;
    }
  }
  onActive(A) {
    const a = A.a, p = this.player.pos, Ar = this.A;
    if (A.id === 'bladeLine' || A.id === 'bladeFan') {
      const yy = yawTo(Ar.x, Ar.z, p.x, p.z);
      const ox = Ar.x + Math.sin(yy) * 4.5, oz = Ar.z + Math.cos(yy) * 4.5, oy = Ar.y + 1.3;
      const aim = yawTo(ox, oz, p.x, p.z);
      snd(this.game, 'paper', 1.4);
      if (A.id === 'bladeLine') {
        const volley = { guardUntil: -1 };
        for (let i = 0; i < a.count; i++) this.sys.blades.spawn({ x: ox, y: oy, z: oz, vx: Math.sin(aim) * a.speed, vz: Math.cos(aim) * a.speed, life: a.life, r: a.radius, a, owner: this, id: 'root.bladeLine', delay: i * a.gap, spin: 14, yHint: Ar.y, scale: 1, volley });
      } else {
        // one fan = one hit: all nine leave the same point, so at point-blank five of them used to land in the same tick
        const volley = { guardUntil: -1 };
        for (let i = 0; i < a.count; i++) {
          const y2 = aim + ((i / (a.count - 1)) - 0.5) * a.spreadDeg * D2R;
          this.sys.blades.spawn({ x: ox, y: oy, z: oz, vx: Math.sin(y2) * a.speed, vz: Math.cos(y2) * a.speed, life: a.life, r: a.radius, a, owner: this, id: 'root.bladeFan', spin: 10, yHint: Ar.y, volley });
        }
      }
    } else if (A.id === 'floorFlip') {
      const F = this.def.floor;
      snd(this.game, 'flip');
      let onIt = false;
      for (const q of A.data.cells) {
        q.state = 'flip'; q.t = 0; q.c.y = -1e5;
        if (Math.abs(p.x - q.x) < F.panel / 2 + 0.2 && Math.abs(p.z - q.z) < F.panel / 2 + 0.2 && Math.abs(p.y - this.A.y) < 0.7) onIt = true;
      }
      if (onIt) this.sys.dealPlayer(this, { dmg: F.dmg, poiseDmg: 30, unparryable: true }, 'root.floorFlip');
    }
  }
  onActCancel(A) {
    if (A.id === 'floorFlip') for (const q of A.data.cells || []) if (q.state === 'tele') { q.state = 'up'; q.tint = 0; q.tintDirty = true; }
  }
  hazardsFixed(dt) {
    const F = this.def.floor, p = this.player;
    // floor panels
    for (const q of this.panels) {
      if (q.state === 'up') continue;
      q.t += dt;
      if (q.state === 'tele') { const nt = 0.5 + 0.5 * Math.sin(q.t * 30); if (Math.abs(nt - q.tint) > 0.08) { q.tint = nt; q.tintDirty = true; } }
      else if (q.state === 'flip') {
        const k = clamp(q.t / F.flipTime, 0, 1);
        q.ang = (Math.PI / 2) * k; q.drop = k * 1.0; q.tint = 0.3; q.tintDirty = true;
        if (q.t >= F.downTime) { q.state = 'back'; q.t = 0; }
      } else if (q.state === 'back') {
        const k = clamp(q.t / F.flipTime, 0, 1);
        q.ang = (Math.PI / 2) * (1 - k); q.drop = (1 - k) * 1.0;
        if (k >= 1) {
          q.state = 'up'; q.c.y = q.cy; q.tint = 0; q.tintDirty = true; q.ang = 0; q.drop = 0;
        }
      }
    }
    this._liftFromPit();
    // P2: tentacles + cores + mumyeong
    if (this.phase === 2 && this.state === 'fight') {
      const T = this.def.attacks.tentacle;
      if (this.openTune?.p2Hint) { this._hintT = (this._hintT || 0) - dt; if (this._hintT <= 0) { this._hintT = 14; this.game.ui?.subtitle?.(this.openTune.p2Hint, 5); } }
      this.tentT -= dt;
      if (this.tentT <= 0) {
        this.tentT = T.period * (this.mumyeongMode === 'enemy' ? 1.6 : 1);
        const t = this.tentacles.find((k) => k.state === 'off');
        if (t) {
          const ally = this.mumyeongMode === 'ally' && this.mumyeong.alive;
          const tgt = ally && Math.random() < T.allyBias ? this.mumyeong.pos : p.pos;
          t.target = tgt === p.pos ? 'player' : 'ally';
          t.x = tgt.x; t.z = tgt.z; t.state = 'tele'; t.t = 0; t.hits.clear();
          t.decal = this.sys.decals.show({ kind: 'circle', x: t.x, z: t.z, y: this.A.y, r: T.radius, color: 'red', dur: T.windup + 0.05, alpha: 0.4, owner: this });
          snd(this.game, 'drum', 0.7);
        }
      }
      for (const t of this.tentacles) {
        if (t.state === 'off') continue;
        t.t += dt;
        if (t.state === 'tele' && t.t >= T.windup) { t.state = 'up'; t.t = 0; snd(this.game, 'crack'); this.sys.sparks.burst(t.x, this.A.y + 0.3, t.z, 10, COL.paper, 4, 0.6, 7, 1.0); }
        else if (t.state === 'up') {
          if (!t.hits.has('p') && this.testCircle(t.x, t.z, T.radius, null, this.A.y, 5)) { t.hits.add('p'); this.sys.dealPlayer(this, T, 'root.tentacle'); }
          if (!t.hits.has('m') && this.mumyeongMode === 'ally' && this.mumyeong.alive && Math.hypot(this.mumyeong.pos.x - t.x, this.mumyeong.pos.z - t.z) < T.radius + 1.5) { t.hits.add('m'); this.mumyeong.deflect(); }
          if (t.t >= T.active) { t.state = 'down'; t.t = 0; }
        } else if (t.state === 'down' && t.t >= T.recovery) t.state = 'off';
      }
      const coresLeft = this.cores.some((c) => !c.dead);
      const enemyUp = this.mumyeongMode === 'enemy' && this.mumyeong.alive;
      if (!coresLeft && !enemyUp) this.enterPhase(3);
    }
    if (this.mumyeong.state !== 'dormant') this.mumyeong.fixedStep(dt);
    // P3 letter barrage
    if (this.phase === 3 && this.state === 'fight' && this.player.alive) {
      this.letterT -= dt;
      const n = letterCount(this.def, this.burned);
      if (this.letterT <= 0 && n > 0) {
        const L = this.def.attacks.letters;
        this.letterT = L.period;
        const Ar = this.A;
        snd(this.game, 'paper', 1.6);
        for (let i = 0; i < n; i++) {
          const a = rand(0, TAU), r = rand(5, 10);
          const x = Ar.x + Math.sin(a) * r, z = Ar.z + Math.cos(a) * r, y = Ar.y + rand(2.5, 6.5);
          const tx = p.pos.x + rand(-1.2, 1.2), tz = p.pos.z + rand(-1.2, 1.2), ty = p.pos.y + 1.0;
          const dx = tx - x, dy = ty - y, dz = tz - z, d = Math.hypot(dx, dy, dz) || 1;
          this.sys.letters.spawn({ x, y, z, vx: (dx / d) * L.speed, vy: (dy / d) * L.speed, vz: (dz / d) * L.speed, life: L.life, r: L.radius, a: L, owner: this, id: 'root.letters', delay: L.windup + i * L.gap, spin: 0, cell: i % Math.max(1, this.letterNames.length), yHint: Ar.y, scale: 1.4 });
        }
      }
    }
  }
  onDefeat() {
    this.clearHazards();
    this.sys.say(stageText(this.def.text.dead, this.stage));
    this.sys.sparks.burst(this.pos.x, this.pos.y + 5.5, this.pos.z, 50, COL.violet, 7, 1.6, 3, 0.6);
    this.sys.sparks.burst(this.pos.x, this.pos.y + 6, this.pos.z, 40, COL.paper, 5, 2.0, 1, 0.9);
    for (const c of this.cores) this.game.sys.enemies?.unregister?.(c);
  }
  dyingFixed(dt) {
    this.trunkK = Math.min(1, this.trunkK + dt * 0.4);
    if (this.dyingT > 5) { this.state = 'dead'; if (this.root) this.root.visible = false; }
  }
  hudInfo() {
    if (this.phase === 2) {
      const hp = this.cores.reduce((s, c) => s + c.hp, 0);
      const M = this.mumyeong;
      const sub = this.mumyeongMode === 'enemy' ? { name: M.name, hp: M.alive ? M.hp : 0, max: M.hpMax } : null;
      const left = this.cores.filter((c) => !c.dead).length;
      const max = this.cores.reduce((a, c) => a + c.hpMax, 0) || Math.round(this._phaseHp(1) * (this.hpMul || 1));
      return { name: this.name, hp, max, extra: { phase: 2, label: this.openTune ? `핵 ${left}/${this.cores.length} — 핵을 먼저 부순다` : this.def.text.phaseName[1], sub } };
    }
    return { name: this.name, hp: this.hp, max: this.hpMax, extra: { phase: this.phase, label: this._phaseName(this.phase) } };
  }
  animate(dt) {
    if (!this.root) return;
    this.root.position.copy(this.pos);
    const t = this.time;
    // trunk opens in P3 / collapses on death
    const k = ease(this.trunkK || 0);
    if (k !== this._lastK) {
      this._lastK = k;
      for (let i = 0; i < this.trunkBase.length; i++) {
        const b = this.trunkBase[i], o = this.trunkOpen[i];
        b.decompose(_v1, _q, _s); o.decompose(_v2, _q2, _v3);
        _v1.lerp(_v2, k); _q.slerp(_q2, k);
        _m.compose(_v1, _q, _s);
        this.trunk.setMatrixAt(i, _m);
      }
      this.trunk.instanceMatrix.needsUpdate = true;
    }
    this.heart.rotation.y = t * 0.4; this.heart.rotation.x = t * 0.23;
    const pulse = 1 + Math.sin(t * (this.phase === 3 ? 3 : 1.6)) * 0.06;
    this.heart.scale.setScalar(pulse * (this.state === 'dying' ? Math.max(0.05, 1 - this.dyingT * 0.2) : 1));
    if (!(this.redT > 0 || this.violetT > 0 || this.hitFlashT > 0)) this.heartMat.emissive.copy(VIOLET).multiplyScalar(0.45 + 0.15 * Math.sin(t * 2));
    this._writeFloor();
    // cores
    for (const c of this.cores) {
      if (!c.group.visible) continue;
      c.crystal.rotation.y = t * 1.2;
      c.crystal.position.y = 2.2 + Math.sin(t * 2 + c.pos.x) * 0.12;
      c.cm.emissive.copy(VIOLET).multiplyScalar(0.5 + 0.3 * Math.sin(t * 4 + c.pos.z));
    }
    // tentacles
    const T = this.def.attacks.tentacle;
    for (const tt of this.tentacles) {
      if (tt.state === 'off' || tt.state === 'tele') { tt.mesh.visible = false; continue; }
      const h = tt.state === 'up' ? clamp(tt.t / 0.12, 0, 1) : 1 - clamp(tt.t / T.recovery, 0, 1);
      tt.mesh.visible = h > 0.02;
      tt.mesh.position.set(tt.x, this.A.y - 0.2, tt.z);
      tt.mesh.scale.set(1, Math.max(0.02, h), 1);
      tt.mesh.rotation.y = t * 2;
    }
    if (this.mumyeong.root && this.mumyeong.state !== 'dormant') this.mumyeong.updateVisual(dt);
  }
}

// ================================================================== system
const BAR_CSS = `
.wf-bossbar{position:absolute;left:50%;bottom:7.5%;transform:translateX(-50%);width:min(760px,72vw);pointer-events:none;
  font-family:"D2Coding",Consolas,monospace;color:#cfe3ff;text-shadow:0 1px 2px rgba(0,0,0,.8);transition:opacity .35s;opacity:0}
.wf-bossbar.on{opacity:1}
.wf-bossbar .nm{font-size:15px;letter-spacing:.08em;margin:0 0 5px 2px;display:flex;justify-content:space-between}
.wf-bossbar .nm .lb{font-size:12px;color:#8fa6c8;letter-spacing:.04em}
.wf-bossbar .bar{position:relative;height:9px;background:rgba(8,10,16,.78);border:1px solid #8fa6c8}
.wf-bossbar .fill,.wf-bossbar .lag{position:absolute;left:0;top:0;bottom:0}
.wf-bossbar .lag{background:#7a6f66;transition:width .6s ease .25s}
.wf-bossbar .fill{background:#d9d4cc;transition:width .08s linear}
.wf-bossbar.harvest .fill{background:#8a5cff}
.wf-bossbar.harvest .lag{background:#4d3a80}
.wf-bossbar .ps{height:2px;margin-top:3px;background:rgba(8,10,16,.6)}
.wf-bossbar .pf{height:100%;width:0;background:#e9e4d8;opacity:.75}
.wf-bossbar.broken .pf{background:#c98a2e;opacity:1}
.wf-bossbar .sub{margin-top:8px;display:none}
.wf-bossbar .sub .bar{height:5px}
.wf-bossbar .sub .t{font-size:12px;margin-bottom:3px}`;

/** 도전 표식의 불빛. 자유 탐험에서 붉은 기둥은 "지금은 버거운 곳"(data/pois.js BEAM_TINT)이라는 뜻이라, 첫 쉼터 곁의 이 표식은 따뜻한 흰 금빛으로 둔다. */
export const MARK_TINT = { open: '#ffe9b8', story: '#ff5a3c' };

export const bossesSystem = {
  name: 'bosses',
  active: null,
  bosses: {},
  pendingChoice: null,

  init(game) {
    this.game = game;
    this._arena = {};
    // the document paper (boss cloth, B4 floor panels, paper projectiles) follows the mode of the game being played
    { const sync = () => paintDoc(isOpen(game)); for (const ev of ['game:new', 'game:loaded', 'game:play']) game.events.on(ev, sync); }
    this.extraMates = []; this._mateCache = new Map(); this._mateBuf = []; this._mateHp = new Map();
    this._zones = {}; this._slows = {}; this._slowApplied = 1;
    this._voiceQ = []; this._burn = null; this._unlockT = 0; this._gateT = 0; this._hudT = 0; this._hudOn = false; this._saveT = 0; this._clinkT = 0;
    this.time = 0;
    this.shields = { count: 0, timers: [], max: BOSSES.root.shields.max };
    this.walls = {};
    this.decals = new Decals(this);
    this.sparks = new Sparks(this);
    const tex = docTexture();
    this.paper = new ProjPool(this, { geo: new THREE.PlaneGeometry(0.55, 0.75), mat: new THREE.MeshBasicMaterial({ map: tex, color: COL.paper, side: THREE.DoubleSide }), max: 48 });
    this.blades = new ProjPool(this, { geo: new THREE.BoxGeometry(1.3, 0.06, 0.9), mat: new THREE.MeshLambertMaterial({ map: tex, color: '#f4f1ea', emissive: new THREE.Color('#2a2833') }), max: 40 });
    this.letters = new ProjPool(this, { geo: new THREE.PlaneGeometry(1.0, 0.5), mat: atlasMaterial(null, 4, 8), max: 64, atlas: true });
    this.bosses = {
      scale: new ScaleBoss(this),
      neulbom: new NeulbomBoss(this),
      minkyu: new MinkyuBoss(this),
      root: new RootBoss(this),
    };
    this._shieldOrbit = 0;
    const ev = game.events;
    ev.on('player:death', () => { if (this.active) this._playerDown = true; });
    ev.on('player:revive', () => { this._playerDown = false; if (this.active) this.abort('death'); });
    ev.on('title:enter', () => this._resetAll()); // 싸우다 타이틀로 나가면 보스와 안개 벽이 뒤의 들판에 남지 않게
    ev.on('rest', () => {
      if (this.active) this.abort('rest');
      // open world: a rest re-arms every defeated boss for a rematch (reduced rewards)
      if (isOpen(game)) for (const id of BOSS_ORDER) if (this.isDead(id)) game.setFlag(`boss.${id}.rematch`, true);
    });
    // 자유 탐험: 보스는 걸어 들어가서 시작하지 않는다. 자리 안의 도전 표식에서 E로 건다(첫 도전·재도전 모두).
    this._marks = {};
    if (typeof game.addInteractable === 'function') for (const id of BOSS_ORDER) {
      const pos = new THREE.Vector3(0, -9999, 0);
      game.addInteractable({
        pos: () => { const c = isOpen(game) ? this.challengePos(id) : null; return c ? pos.set(c.x, c.y + 1, c.z) : pos.set(0, -9999, 0); },
        radius: 3.6, priority: 0.6,
        label: () => this.challengeLabel(id),
        enabled: () => this.canChallenge(id),
        onInteract: () => this.challenge(id),
      });
    }
    ev.on('player:parry', (e) => {
      const a = e?.attacker;
      if (!a) return;
      const owner = a.isPart ? a.owner : a;
      if (owner && owner.isBoss && typeof owner.onParried === 'function' && Object.values(this.bosses).some((b) => b === owner || b.mumyeong === owner)) owner.onParried();
    });
  },

  // ---------------------------------------------------------------- public API
  start(id, opts = {}) {
    const b = this.bosses[id];
    if (!b) return false;
    if (this.active && this.active !== b) return false;
    if (b.dead && !opts.force) return false;
    if (b.fighting) return true;
    // 재도전: 저장되는 처치 플래그는 건드리지 않는다(지면 보스가 되살아난 것으로 남던 문제). 싸우는 동안만 메모리에서 살아 있는 것으로 친다.
    if (b.dead && opts.force) b.rematching = true;
    const seen = !!this.game.flag(`boss.${id}.seen`);
    const short = opts.short ?? seen;
    this.active = b;
    this._playerDown = false;
    b.begin(short);
    this.wall(id).close();
    this.game.setFlag(`boss.${id}.seen`, true);
    this.introShot(b, short);
    if (!short) this.banner(this.nameOf(id), (isOpen(this.game) && b.def.open?.epithet) || b.def.epithet);
    this._hudT = 0;
    this.game.events.emit('boss:start', { id, short });
    return true;
  },
  abort(reason = 'abort') {
    const b = this.active;
    if (!b) return;
    const wasRematch = !!b.rematching;
    this.clearHostile(b);
    b.reset();
    this.active = null;
    // 재도전에 실패했다: 보스는 쓰러뜨린 채로 남고, 다시 도전할 수 있다
    if (wasRematch && isOpen(this.game)) this.game.setFlag(`boss.${b.bossId}.rematch`, true);
    this.wall(b.bossId).open(this.isOpen(b.bossId) ? 0.12 : 0);
    this._clearPlayerEffects();
    this._setBar(null);
    if (reason === 'left' && isOpen(this.game)) this.game.ui?.toast?.('싸움터를 벗어나 싸움이 끝났다. 보스는 체력을 되찾았다.', '', 5000);
    this.game.events.emit('boss:reset', { id: b.bossId, reason });
  },
  /** Open world: a defeated boss can be fought again after a rest (not while another fight runs). */
  canRematch(id) {
    const g = this.game;
    if (!isOpen(g) || this.active || !this.isDead(id) || !g.flag(`boss.${id}.rematch`)) return false;
    const b = this.bosses[id];
    if (!b || b.state === 'dying') return false;
    if (id === 'neulbom' && this.pendingChoice) return false;
    const A = this.arenaOf(id), p = g.player;
    if (!A || !p) return false;
    return A.interior ? p.pos.y < -500 : !g.interior;
  },
  rematch(id) {
    if (!this.canRematch(id)) return false;
    this.game.setFlag(`boss.${id}.rematch`, false);
    return this.start(id, { force: true, short: true });
  },
  // ---------------------------------------------------------------- open world: explicit challenge
  /** 도전 표식의 자리(자리 안쪽, 보스에게서 떨어진 곳). */
  challengePos(id) {
    const A = this.arenaOf(id), d = BOSSES[id];
    if (!A || !d) return null;
    const key = id + ':' + A.x + ':' + A.z + ':' + A.y;
    const c = this._chal?.[id];
    if (c && c.key === key) return c;
    let x = A.x, z = A.z;
    if (A.interior) {
      // 깊은목 바닥: 내려선 자리(층 입구)에서 줄기 쪽으로 몇 걸음
      let e = null;
      try { e = this.game.sys.abyss?.entry?.(d.arena.floor) || null; } catch (_) { e = null; }
      const dx = (e?.x ?? A.x) - A.x, dz = (e?.z ?? A.z - 1) - A.z, L = Math.hypot(dx, dz) || 1;
      const k = Math.min(L - 5, A.r - 12);
      x = A.x + (dx / L) * k; z = A.z + (dz / L) * k;
    } else {
      const m = d.open?.mark || [0, A.r * 0.6];
      x = A.x + m[0]; z = A.z + m[1];
    }
    const y = A.interior ? A.y : this.groundY(x, z, A.y);
    (this._chal || (this._chal = {}))[id] = { key, x, y, z };
    return this._chal[id];
  },
  challengeLabel(id) {
    const again = this.isDead(id);
    const rec = bossOpenLevel(id), L = this.game.state?.ripen || 1;
    return `${again ? '보스에 다시 도전한다' : '보스에 도전한다'}: ${this.nameOf(id)} · 권장 레벨 ${rec}${again ? ' (보상 25%)' : ''} · 지금 레벨 ${L}${L <= rec - 3 ? ' · 위험' : ''}`;
  },
  /** 지금 이 보스에게 도전을 걸 수 있는가(자유 탐험). 쓰러뜨린 보스는 쉰 뒤에만. */
  canChallenge(id) {
    const g = this.game, b = this.bosses[id];
    if (!isOpen(g) || !b || this.active || g.mode !== 'play') return false;
    if (this.isDead(id)) return this.canRematch(id);
    if (b.state !== 'dormant') return false;
    const A = this.arenaOf(id), p = g.player;
    if (!A || !p || !p.alive) return false;
    return A.interior ? p.pos.y < -500 && !!g.interior : !g.interior;
  },
  challenge(id) {
    if (!this.canChallenge(id)) return false;
    if (this.isDead(id)) return this.rematch(id);
    return this.start(id);
  },
  /** 도전 표식(돌기둥 + 불빛, MARK_TINT): 보스가 기다리는 동안 자리 가까이에서만 보인다. */
  _markUpdate(id, show, time) {
    let m = this._marks[id];
    if (!show) { if (m) m.visible = false; return; }
    const c = this.challengePos(id);
    if (!c) return;
    if (!m) m = this._buildMark(id);
    const tint = isOpen(this.game) ? MARK_TINT.open : MARK_TINT.story;
    if (m.userData.tint !== tint) { m.userData.tint = tint; for (const o of m.userData.lit) o.material.color.set(tint); }
    m.visible = true;
    m.position.set(c.x, c.y, c.z);
    const f = m.userData.flame;
    f.rotation.y = time * 1.4; f.position.y = 2.05 + Math.sin(time * 2.2) * 0.08;
  },
  _buildMark(id) {
    const m = this._marks[id] = new THREE.Group();
    const stone = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.5, 1.5, 6), patchCharacter(lambert('#8a8378'), { rim: 1.0, key: 'boss' }));
    stone.position.y = 0.75;
    const flame = new THREE.Mesh(new THREE.OctahedronGeometry(0.32, 0), new THREE.MeshBasicMaterial({ color: MARK_TINT.story, fog: false }));
    flame.position.y = 2.05;
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 9, 5, 1, true), new THREE.MeshBasicMaterial({ color: MARK_TINT.story, transparent: true, opacity: 0.3, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }));
    beam.position.y = 6.6;
    m.add(stone, flame, beam);
    m.userData.flame = flame; m.userData.lit = [flame, beam]; m.userData.tint = MARK_TINT.story;
    this.game.scene.add(m);
    m.visible = false;
    return m;
  },
  open(id) { this.game.setFlag(`boss.${id}.open`, true); },
  isOpen(id) {
    const g = this.game;
    // open world: every arena is armed without a quest (the root sits in the abyss, gated by abyss.isOpen())
    if (isOpen(g)) return !!BOSSES[id];
    if (g.flag(`boss.${id}.open`)) return true;
    const q = BOSSES[id]?.quest;
    if (!q) return false;
    // A quest that runs a controller step (raid, escort, …) before its boss step must not arm the gate early:
    // M12 fights the sweetGangRaid in minkyu's own plaza, so B4 waits for the 'boss' ctrl to call open(id).
    if (this._preBossStep(id, q)) return false;
    if (g.sys.quests?.isActive?.(q)) return true;
    const v = g.flag('q.' + q) ?? g.flag('q.' + q.toLowerCase());
    return v === 'active';
  },
  /** true while the boss's quest is still on a ctrl-driven step that precedes the boss step. */
  _preBossStep(id, q) {
    const def = QUEST_BY_ID[q];
    const steps = def?.steps;
    if (!Array.isArray(steps)) return false;
    const bi = steps.findIndex((st) => st && st.ctrl === 'boss' && (!st.boss?.id || st.boss.id === id));
    if (bi <= 0) return false;
    const s = this.game.state?.quests?.[q]?.s;
    if (!Number.isFinite(s) || s >= bi) return false;
    for (let i = Math.max(0, s | 0); i < bi; i++) if (steps[i]?.ctrl && steps[i].ctrl !== 'boss') return true;
    return false;
  },
  isDead(id) { return !!this.game.flag(`boss.${id}.dead`); },
  /** 화면에 보이는 보스 이름(자유 탐험: 평범한 이름). */
  nameOf(id) { return isOpen(this.game) ? bossOpenName(id) : (BOSSES[id]?.name || id); },
  list() { return BOSS_ORDER.map((id) => ({ id, name: this.nameOf(id), state: this.bosses[id].state, dead: this.isDead(id), open: this.isOpen(id), arena: this.arenaOf(id) })); },
  arenaOf(id) {
    if (id === 'mumyeong') id = 'root';
    const B0 = BOSSES[id];
    if (!B0?.arena) return null;
    // 자유 탐험의 자리는 따로 있다(쉼터가 안개 벽 안에 들지 않게). 모드가 바뀌면 자리·벽·표식 자리를 다시 만든다.
    const mode = isOpen(this.game) ? 'open' : 'story';
    if (this._arenaMode !== mode) {
      this._arenaMode = mode; this._arena = {}; this._chal = {};
      for (const k of Object.keys(this.walls || {})) this._dropWall(k);
    }
    const d = mode === 'open' && !B0.arena.interior && B0.open?.arena ? B0.open.arena : B0.arena;
    let a = this._arena[id];
    if (a && (a.final || (!d.interior && !(a.guess && !physics.interior)))) return a;
    if (d.interior) {
      let info = null;
      try { info = this.game.sys.abyss?.arena?.(d.floor); } catch (_) { info = null; }
      if (info && Number.isFinite(info.y)) a = { x: info.x ?? d.x, y: info.y, z: info.z ?? d.z, r: info.r ?? d.r, interior: true };
      else a = { x: d.x, y: d.y, z: d.z, r: d.r, interior: true };
      if (this.bosses.root?._shown) a.final = true;
    } else {
      const th = terrainHeight(d.x, d.z);
      // 깊은목 안에서는 물리 지면이 꺼져 있어(-99999) 땅 높이로 어림하고, 밖으로 나온 뒤에 다시 잰다(두 모드 모두: 안에서 불러온 기록)
      const guess = physics.interior;
      const y = guess ? th : physics.groundAt(d.x, d.z, th + 3, 0.5).y;
      a = { x: d.x, y, z: d.z, r: d.r, interior: false };
      if (guess) a.guess = true;
      else if (this._arena[id]?.guess) { this._dropWall(id); delete this._chal?.[id]; } // 어림한 높이로 세운 벽·표식 자리도 다시 만든다
    }
    this._arena[id] = a;
    return a;
  },
  _dropWall(id) {
    const w = this.walls?.[id];
    if (!w) return;
    w.open(0); w.mesh.parent?.remove(w.mesh); w.mesh.geometry.dispose(); w.mat.dispose();
    delete this.walls[id];
  },
  choose(id, option) {
    const b = this.bosses[id];
    const opts = BOSSES[id]?.choice?.options;
    if (!b || !opts || !opts.some((o) => o.id === option)) return false;
    this.game.setFlag(`boss.${id}.choice`, option);
    b.applyChoice?.(option);
    const t = BOSSES[id].text?.chosen?.[option];
    if (t) this.say(stageText(t, this.game.state?.sys?.stage || 1));
    this.pendingChoice = null;
    this.game.events.emit('boss:chosen', { id, choice: option });
    return true;
  },
  registerMate(m) {
    if (!m) return m;
    const id = typeof m === 'string' ? m : m.id;
    const i = id != null ? this.extraMates.findIndex((x) => x.id === id) : -1;
    if (i >= 0) { const old = this.extraMates[i]; m.downed = old.downed && m.downed !== false; this.extraMates[i] = m; }
    else if (!this.extraMates.includes(m)) this.extraMates.push(m);
    return m;
  },
  /** Accepts the registered object, a {id} stub or an id string. */
  unregisterMate(m) {
    const id = typeof m === 'string' ? m : m?.id;
    this.extraMates = this.extraMates.filter((x) => x !== m && (id == null || x.id !== id));
  },

  // ---------------------------------------------------------------- helpers used by bosses
  wall(id) {
    if (!this.walls[id]) this.walls[id] = new FogWall(this, this.arenaOf(id), FOG_WALL_NIGHT[id]);
    return this.walls[id];
  },
  groundY(x, z, yHint) {
    if (yHint == null || !Number.isFinite(yHint)) return physics.groundAt(x, z, terrainHeight(x, z) + 3, 0.5).y;
    const g = physics.groundAt(x, z, yHint + 1.5, 0.5);
    let y = g.y;
    if (!Number.isFinite(y) || y < yHint - 60) y = yHint;
    if (yHint > -500 && y < -0.45) y = -0.45;
    return y;
  },
  feetAbove() {
    const p = this.game.player;
    if (p.state === 'swim') return 0;
    const g = physics.groundAt(p.pos.x, p.pos.z, p.pos.y + 0.3, 0.5);
    return Math.max(0, p.pos.y - Math.max(g.y, -0.6));
  },
  say(lines) {
    if (!lines || isOpen(this.game)) return; // the system voice is story-only
    const arr = (Array.isArray(lines) ? lines : [lines]).filter(Boolean);
    if (!arr.length) return;
    const g = this.game, M = g.maleum || g.sys.systemUI;
    if (typeof M?.stack === 'function') { try { M.stack(arr); return; } catch (_) { /* fall through */ } }
    for (const l of arr) g.ui?.toast?.(l, '', 3200);
  },
  voice(speaker, lines, delay = 0) {
    if (!lines) return;
    let t = delay;
    for (const l of lines) { this._voiceQ.push({ t, text: `${speaker}: ${l}` }); t += 3.2; }
  },
  hasol(text) {
    const g = this.game;
    if (isOpen(g)) return; // story-only voice
    // dialog.whisper is the single owner of Hasol's channel; systemUI.hasol/whisper only delegate to it
    const D = g.sys.dialog;
    if (typeof D?.whisper === 'function') { try { const r = D.whisper(text); r?.catch?.(() => {}); return; } catch (_) { /* fall through */ } }
    const U = g.sys.systemUI, H = U?.hasol || U?.whisper;
    if (typeof H === 'function') { try { H.call(U, text); return; } catch (_) { /* fall through */ } }
    g.ui?.subtitle?.(text, 4);
  },
  banner(title, sub) { this.game.ui?.showBanner?.(title, sub || '', 2.6); },
  clinkAt(ent) {
    if (this.time - this._clinkT < 0.15) return;
    this._clinkT = this.time;
    const p = ent.pos;
    this.sparks.burst(p.x, p.y + Math.min(2, (ent.height || 2) * 0.5), p.z, 5, COL.tellWhite, 3, 0.25, 4, 0.3);
    snd(this.game, 'clink', 0.6);
  },
  dealPlayer(src, a, atkId, extra = {}) {
    const g = this.game, p = g.player;
    if (!p || !p.alive || !a) return null;
    if (this.shields.count > 0 && this.active?.bossId === 'root' && this.active.phase === 3 && this.consumeShield()) return { result: 'shield', dmg: 0 };
    const owner = src.isPart ? src.owner : src;
    const mul = (owner.dmgMul || 1) * (owner.cycMul || 1) * (extra.mul || 1);
    // 자유 탐험: 한 번에 들어가는 피해의 상한(data/bosses.js open.hitCap, 권장 레벨 체력의 30% 안팎). 다음 회차 배율은 상한에도 곱한다.
    const cap = owner.openTune?.hitCap ? owner.openTune.hitCap * (owner.hpMul || 1) : Infinity;
    const atk = {
      id: atkId, dmg: Math.min((a.dmg || 0) * mul, cap), poiseDmg: a.poiseDmg ?? 10, unparryable: !!a.unparryable, knockdown: !!a.knockdown,
      kind: a.heavy ? 'bossHeavy' : 'boss', heavy: !!a.heavy, boss: true, proj: !!(extra.proj || extra.projPos),
      // projectile world position: combat.hitPlayer derives hit.dir / hit.facingSrc (parry front test) from it, not the boss
      projPos: extra.proj?.p ?? extra.projPos ?? null,
    };
    const C = g.sys.combat;
    let res = null;
    if (C && typeof C.hitPlayer === 'function') res = C.hitPlayer(owner, atk);
    else res = this._fallbackHit(owner, atk, extra);
    return res;
  },
  _fallbackHit(src, atk, extra) {
    const g = this.game, p = g.player;
    const def = g.sys.stats?.derived?.defense ?? 0;
    const red = Math.min(0.7, def / (def + 60));
    const dir = _v4.set(p.pos.x - src.pos.x, 0, p.pos.z - src.pos.z);
    if (extra.proj) dir.set(extra.proj.v.x, 0, extra.proj.v.z);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
    dir.normalize();
    const r = p.receiveHit({ dmg: atk.dmg * (1 - red), poiseDmg: atk.poiseDmg, unparryable: atk.unparryable, attacker: src, dir: dir.clone(), kind: atk.kind, knockdown: atk.knockdown, id: atk.id });
    if (r?.result === 'parry') src.onParried?.();
    else if (r && (r.result === 'hit' || r.result === 'knockdown' || r.result === 'dead')) { g.hitstop?.(atk.heavy ? 110 : 70); g.rig?.shake?.(atk.heavy ? 0.3 : 0.15, atk.heavy ? 0.35 : 0.2); }
    else if (r?.result === 'block') g.rig?.shake?.(0.08, 0.12);
    return r;
  },
  parryPlayer(src) {
    const g = this.game, p = g.player;
    g.events.emit('enemy:parry', { enemy: src });
    if (p && p.alive && (p.state === 'attack' || p.state === 'idle' || p.state === 'move')) {
      p.attack = null;
      if (p.weaponSeg) p.weaponSeg.active = false;
      p.stunT = 0.55;
      p.setState?.('hitstun');
    }
    g.hitstop?.(80);
    g.rig?.shake?.(0.08, 0.12);
  },
  zoneTick(key, dt, dps, src) {
    const z = this._zones[key] || (this._zones[key] = { acc: 0 });
    z.acc += dt;
    if (z.acc < 0.5) return;
    z.acc -= 0.5;
    const p = this.game.player;
    if (!p.alive || p.state === 'locked' || this._held(this.game)) return;
    const def = this.game.sys.stats?.derived?.defense ?? 0;
    const zo = src?.isPart ? src.owner : src;
    const dmg = dps * 0.5 * (zo?.cycMul || 1) * (1 - Math.min(0.7, def / (def + 60)));
    p.applyDamage(dmg, { kind: 'zone', attacker: src, id: key });
    this.game.events.emit('boss:zone', { id: key, dmg });
  },
  zoneReset(key) { const z = this._zones[key] || (this._zones[key] = { acc: 0 }); z.acc = 0.35; },
  burnPlayer(dps, time, src) { this._burn = { dps, t: time, src }; this.zoneReset('burn'); },
  setSlow(key, f) { if (f >= 1) delete this._slows[key]; else this._slows[key] = f; this._applySlow(); },
  _applySlow() {
    let f = 1;
    for (const k in this._slows) f *= this._slows[k];
    const p = this.game.player;
    if (!p?.mods) return;
    if (Math.abs(f - this._slowApplied) < 1e-6) return;
    const base = (p.mods.moveMul ?? 1) / (this._slowApplied || 1);
    p.mods.moveMul = base * f;
    this._slowApplied = f;
  },
  _clearPlayerEffects() {
    this._slows = {}; this._applySlow();
    this._burn = null; this._zones = {};
    this.setupShields(0);
    const p = this.game.player;
    if (p && p.lockReason === 'boss') p.unlock();
    this._unlockT = 0;
  },
  clearHostile(b) {
    for (const pool of [this.paper, this.blades, this.letters]) { pool.clear(b); if (b.mumyeong) pool.clear(b.mumyeong); }
    this.decals.clear(b);
    if (b.mumyeong) this.decals.clear(b.mumyeong);
  },
  mates() {
    const out = this._mateBuf; out.length = 0;
    for (const m of this.extraMates) if (m && m.pos && !m.downed) out.push(m);
    const C = this.game.sys.companions;
    let L = null;
    try { L = C?.list?.(); } catch (_) { L = null; }
    if (Array.isArray(L)) for (const it of L) { const m = this._mateFrom(it, C); if (m && !m.downed && !m.ref?.downed && m.ref?.alive !== false && !out.includes(m)) out.push(m); }
    return out;
  },
  _mateFrom(it, C) {
    const id = typeof it === 'string' ? it : (it?.id || it?.key);
    let ent = typeof it === 'string' ? (C?.get?.(it) || C?.actor?.(it) || C?.byId?.[it] || null) : it;
    if (!ent) return null;
    const pos = ent.pos || ent.position || ent.mesh?.position || ent.root?.position || ent.group?.position;
    if (!pos || !pos.isVector3) return null;
    let w = this._mateCache.get(id || ent);
    if (!w) { w = { id: id || 'mate', name: ent.name || ent.def?.name || ent.info?.name || '동기', pos, ref: ent, downed: false }; this._mateCache.set(id || ent, w); }
    w.pos = pos;
    return w;
  },
  mateHpRatio(m) {
    const r = m.ref || m;
    if (Number.isFinite(r.hp) && Number.isFinite(r.hpMax) && r.hpMax > 0) return r.hp / r.hpMax;
    return (this._mateHp.get(m.id) ?? 100) / 100;
  },
  hitMate(m, dmg, src) {
    const r = m.ref || m;
    try {
      if (typeof r.onBossHit === 'function') r.onBossHit(dmg, src);
      else if (typeof r.receiveHit === 'function') r.receiveHit({ dmg, attacker: src, kind: 'boss', unparryable: true });
      else if (typeof this.game.sys.companions?.hurt === 'function') this.game.sys.companions.hurt(m.id, dmg, src);
    } catch (_) { /* mate hooks are optional */ }
    const hp = (this._mateHp.get(m.id) ?? 100) - dmg;
    this._mateHp.set(m.id, hp);
    this.sparks.burst(m.pos.x, m.pos.y + 1, m.pos.z, 10, '#1a1410', 4, 0.6, 8, 0.6);
    this.game.events.emit('boss:mateHit', { id: m.id, dmg, boss: src?.bossId });
    const realHp = Number.isFinite(r.hp) ? r.hp : hp;
    if (realHp <= 0 && !m.downed) { m.downed = true; this.game.events.emit('boss:mateDown', { id: m.id, boss: src?.bossId }); }
  },
  readMemories() {
    const g = this.game, st = g.state || {};
    const burned = [], kept = [];
    let list = null;
    try { list = g.sys.stats?.memories?.(); } catch (_) { list = null; }
    const nameOf = (m, id) => String((m && typeof m === 'object' ? (m.letter || m.name || m.label || m.title || m.text || m.short || m.id) : null) || id || '');
    const isBurned = (m) => m === true || m === 'burned' || m === 'gone' || (!!m && typeof m === 'object' && (m.burned === true || m.state === 'burned' || m.status === 'burned' || m.gone === true || m.spent === true));
    let hasLetters = false;
    if (Array.isArray(list) && list.length) {
      for (const m of list) { (isBurned(m) ? burned : kept).push(nameOf(m)); if (m && (m.kind === 'letter' || m.type === 'letter' || m.kind === 'name' || m.letter)) hasLetters = true; }
    } else if (st.memories && typeof st.memories === 'object') {
      for (const [id, m] of Object.entries(st.memories)) { (isBurned(m) ? burned : kept).push(nameOf(m, id)); if (m && (m.kind === 'letter' || m.type === 'letter')) hasLetters = true; }
    }
    if (!hasLetters) {
      const letters = st.origin?.nameLetters || [], gone = st.origin?.burnedLetters || [];
      for (const l of gone) burned.push(String(l));
      const left = letters.slice();
      for (const l of gone) { const i = left.indexOf(l); if (i >= 0) left.splice(i, 1); }
      for (const l of left) kept.push(String(l));
    }
    if (!burned.length && st.flags) for (const k of Object.keys(st.flags)) if (k.startsWith('mem.') && st.flags[k]) burned.push(k.slice(4));
    return { burned, kept };
  },
  setLetterAtlas(names) {
    const tex = buildAtlas(names);
    const m = this.letters.mesh.material;
    if (m.map && m.map !== tex) m.map.dispose();
    m.map = tex; m.needsUpdate = true;
  },
  setupShields(n) {
    const S = this.shields;
    S.count = Math.min(S.max, Math.max(0, n | 0));
    S.timers = new Array(S.count).fill(0);
  },
  consumeShield() {
    const S = this.shields;
    for (let i = 0; i < S.count; i++) {
      if (S.timers[i] > 0) continue;
      S.timers[i] = BOSSES.root.shields.regen;
      const p = this.game.player.pos;
      this.sparks.burst(p.x, p.y + 1.1, p.z, 12, COL.amber, 4, 0.6, 3, 0.4);
      snd(this.game, 'shield');
      this.game.events.emit('boss:shield', { left: S.timers.filter((t) => t <= 0).length });
      return true;
    }
    return false;
  },
  setPendingChoice(b) {
    if (this.game.flag(`boss.${b.bossId}.choice`)) return;
    this.pendingChoice = { id: b.bossId, pos: b.pos.clone(), options: BOSSES[b.bossId].choice.options.map((o) => ({ ...o })), prompt: BOSSES[b.bossId].choice.prompt };
    // open world: no choice scene; the corpse is put to rest
    if (isOpen(this.game)) { this.choose(b.bossId, BOSSES[b.bossId].choice.options[0].id); return; }
    this.game.events.emit('boss:choice', this.pendingChoice);
  },
  onBossDefeated(b, outcome) {
    const g = this.game, id = b.bossId;
    b.rematching = false;
    g.setFlag(`boss.${id}.dead`, true);
    g.setFlag(`boss.${id}.outcome`, outcome);
    this.wall(id).open(0);
    this.clearHostile(b);
    this._clearPlayerEffects();
    this._setBar(null);
    if (this.active === b) this.active = null;
    let essence = b.def.essence || 0, coin = 0;
    const open = isOpen(g);
    // open world: the boss itself pays (no quest reward follows). A boss beaten before pays the rematch share.
    const first = !((g.state.progress?.bosses?.[id] | 0) > 0);
    if (open) {
      const k = first ? 1 : OPEN_BOSS_REMATCH;
      essence = Math.round((OPEN_BOSS_XP[id] || 0) * k);
      coin = Math.round((OPEN_BOSS_COIN[id] || 0) * k);
      if (coin > 0) g.sys.stats?.addSalt?.(coin, 'boss:' + id);
      g.setFlag(`boss.${id}.rematch`, false);
    }
    if (essence > 0) g.sys.stats?.addEssence?.(essence, 'boss:' + id);
    if (open) g.sys.hud?.loot?.({ tier: first ? 'legend' : 'epic', tag: first ? '보스 처치' : '보스 재처치', text: this.nameOf(id), sub: `경험치 +${essence.toLocaleString()} · 은화 +${coin.toLocaleString()}`, big: true });
    if (id === 'scale') {
      // GDD 13 B1 reward: 숙성 자격 + 특성 '선별 생존자'
      g.setFlag('ripen.qualified', true);
      try { g.sys.stats?.addTrait?.(b.def.rewardTrait); } catch (_) { /* stats optional */ }
      this.say(stageText(b.def.text.dead, g.state?.sys?.stage || 1));
    }
    if (id === 'neulbom') g.setFlag('neulbom.dead', true); // whale.js hides the sky corpse on this flag
    const storyOwns = id === 'neulbom' && !!(g.sys.quests?.isActive?.(b.def.quest) || g.flag('q.' + b.def.quest) === 'active');
    if (id === 'neulbom' && !storyOwns) {
      const A = this.arenaOf(id);
      try { g.restore?.wave?.(1, A.x, A.z, 380, 10, 'R'); } catch (_) { /* restore API optional */ }
      const M = g.maleum || g.sys.systemUI;
      if (typeof M?.say === 'function') { try { M.say('boss.harvest'); } catch (_) { this.say(stageText(b.def.text.dead, g.state?.sys?.stage || 1)); } }
      else this.say(stageText(b.def.text.dead, g.state?.sys?.stage || 1));
    }
    this._saveT = 2.5;
    g.events.emit('boss:dead', { id, outcome, essence, coin, first, rematch: open && !first });
    // 자유 탐험: 처치는 그 자리에서 저장한다(보상·처치 기록·progress.bosses). 끝 카드가 뜨기 전에 닫아도 잃지 않는다.
    if (open && g.mode === 'play') { try { g.save?.(); this._saveT = 0; } catch (e) { console.error('[bosses save]', e); } }
  },
  introShot(b, short) {
    const g = this.game;
    const dur = short ? BOSS_COMMON.retryShot : BOSS_COMMON.introShot;
    this._lockPlayer(dur);
    if (!g.rig?.playShot || g.cutsceneDepth > 0) return;
    const c = b.pos, p = g.player.pos;
    const a0 = yawTo(c.x, c.z, p.x, p.z);
    const R = b.shotDist || 10, H = b.shotHeight || 3, L = b.shotLook || 2.5;
    const pos = new THREE.Vector3(), look = new THREE.Vector3();
    const eye = new THREE.Vector3(p.x - Math.sin(a0) * -3, p.y + 2.2, p.z - Math.cos(a0) * -3);
    g.rig.playShot({
      duration: dur,
      fn: (k) => {
        const e = ease(k);
        if (short) {
          pos.set(c.x + Math.sin(a0) * R * 1.2, c.y + H + 1, c.z + Math.cos(a0) * R * 1.2).lerp(eye, 1 - e * 0.5);
        } else {
          const a = a0 - 0.7 + e * 1.0;
          pos.set(c.x + Math.sin(a) * R * (1.25 - e * 0.25), c.y + H * (0.6 + e * 0.5), c.z + Math.cos(a) * R * (1.25 - e * 0.25));
        }
        look.set(c.x, c.y + L, c.z);
        return { pos, look };
      },
    });
  },
  phaseShot(b) {
    const g = this.game, dur = BOSS_COMMON.phaseShot;
    if (!g.rig?.playShot || g.cutsceneDepth > 0) return;
    this._lockPlayer(dur);
    const c = b.pos, p = g.player.pos;
    const a0 = yawTo(c.x, c.z, p.x, p.z);
    const R = b.shotDist || 9, H = b.shotHeight || 3, L = b.shotLook || 2;
    const pos = new THREE.Vector3(), look = new THREE.Vector3();
    g.rig.playShot({ duration: dur, fn: (k) => { const a = a0 + (k - 0.5) * 0.45; pos.set(c.x + Math.sin(a) * R, c.y + H + k * 0.6, c.z + Math.cos(a) * R); look.set(c.x, c.y + L, c.z); return { pos, look }; } });
  },
  _lockPlayer(dur) {
    const p = this.game.player;
    if (!p || !p.alive || this.game.cutsceneDepth > 0) return;
    if (p.lockReason && p.lockReason !== 'boss') return;
    if (p.state !== 'locked' && !p.grounded) return;
    p.lock('boss');
    this._unlockT = dur;
  },

  // ---------------------------------------------------------------- HUD
  _hud(dt) {
    const b = this.active;
    const show = b && (b.state === 'fight' || b.state === 'transition' || (b.state === 'intro' && b.introT < 0.9));
    if (!show) { if (this._hudOn) this._setBar(null); return; }
    this._hudT -= dt;
    if (this._hudT > 0) return;
    this._hudT = BOSS_COMMON.hudThrottle;
    const info = b.hudInfo?.() || { name: b.name, hp: b.hp, max: b.hpMax, extra: { phase: b.phase } };
    info.extra = info.extra || {};
    info.extra.poise = b.poise; info.extra.poiseMax = b.poiseMax; info.extra.broken = b.broken; info.extra.id = b.bossId;
    this._setBar(info);
  },
  _setBar(info) {
    const H = this.game.sys.hud;
    if (H && typeof H.setBoss === 'function') {
      try { if (info) H.setBoss(info.name, info.hp, info.max, info.extra); else H.setBoss(null); } catch (_) { /* hud optional */ }
      this._hudOn = !!info;
      return;
    }
    this._fallbackBar(info);
  },
  _fallbackBar(info) {
    const layer = this.game.ui?.hudLayer;
    if (!HAS_DOM || !layer) { this._hudOn = !!info; return; }
    if (!this._bar) {
      const st = document.createElement('style'); st.textContent = BAR_CSS; document.head.appendChild(st);
      const root = document.createElement('div'); root.className = 'wf-bossbar';
      root.innerHTML = '<div class="nm"><span class="n"></span><span class="lb"></span></div><div class="bar"><div class="lag"></div><div class="fill"></div></div><div class="ps"><div class="pf"></div></div><div class="sub"><div class="t"></div><div class="bar"><div class="lag"></div><div class="fill"></div></div></div>';
      layer.appendChild(root);
      const q = (s) => root.querySelector(s);
      this._bar = { root, n: q('.nm .n'), lb: q('.nm .lb'), fill: q(':scope > .bar .fill'), lag: q(':scope > .bar .lag'), pf: q('.pf'), sub: q('.sub'), st: q('.sub .t'), sf: q('.sub .fill'), sl: q('.sub .lag') };
    }
    const B = this._bar;
    if (!info) { B.root.classList.remove('on'); this._hudOn = false; return; }
    this._hudOn = true;
    B.root.classList.toggle('on', !!this.game.hudVisible);
    const x = info.extra || {};
    if (B.n.textContent !== info.name) B.n.textContent = info.name;
    const lbl = x.label || '';
    if (B.lb.textContent !== lbl) B.lb.textContent = lbl;
    const f = clamp(info.hp / Math.max(1, info.max), 0, 1) * 100;
    B.fill.style.width = f.toFixed(1) + '%'; B.lag.style.width = f.toFixed(1) + '%';
    B.root.classList.toggle('harvest', x.mode === 'harvest');
    B.root.classList.toggle('broken', !!x.broken);
    B.pf.style.width = (clamp((x.poise || 0) / Math.max(1, x.poiseMax || 1), 0, 1) * 100).toFixed(1) + '%';
    if (x.sub) {
      B.sub.style.display = 'block';
      if (B.st.textContent !== x.sub.name) B.st.textContent = x.sub.name;
      const sf = clamp(x.sub.hp / Math.max(1, x.sub.max), 0, 1) * 100;
      B.sf.style.width = sf.toFixed(1) + '%'; B.sl.style.width = sf.toFixed(1) + '%';
    } else B.sub.style.display = 'none';
  },

  // ---------------------------------------------------------------- first show / prewarm
  /** 보스가 처음 보이는 단계: 자리에 놓고 싸움터 충돌체를 걸며, 내부 싸움터는 그 자리로 굳힌다. 쓰러뜨린 보스는 주검으로 놓는다. */
  _firstShow(b) {
    b.ensureBuilt();
    const A = this.arenaOf(b.bossId);
    if (A?.interior) A.final = true;
    if (b.state === 'dead' && b.onShowDead) b.onShowDead();
  }, // _shown을 세우는 곳은 BossBase.ensureBuilt 하나다. prewarm은 메시만 만들고 여기를 부르지 않는다.
  /**
   * 불러오는 화면 뒤에서 보스 메시·셰이더를 미리 만든다(처음 다가갈 때의 끊김 방지). 상태·플래그·저장·이벤트·물리는 건드리지 않고
   * '나온' 것으로 치지도 않는다. 돌려주는 함수를 부르면 보이기 상태가 원래대로 돌아간다(그 사이에 한 번 그리면 GPU에 올라간다).
   */
  prewarm() {
    if (this._warm) return this._warm; // 아직 되돌리지 않은 미리 데우기가 있으면 그것을 돌려준다
    // 자리 계산값은 남기지 않는다: 실제로 처음 쓸 때 그때의 모드·땅으로 다시 구한다
    const keep = this._arenaMode === undefined;
    const objs = [];
    for (const id of BOSS_ORDER) {
      const b = this.bosses[id];
      b.buildMeshes();
      objs.push(b.root, ...b.looseMeshes().filter(Boolean));
      objs.push(this._marks[id] || this._buildMark(id));
    }
    if (keep) { this._arenaMode = undefined; this._arena = {}; this._chal = {}; }
    // 안개 벽: 벽은 자리마다 처음 쓸 때 만들지만 셰이더는 같다
    if (!this._fogWarm) { this._fogWarm = new THREE.Mesh(new THREE.PlaneGeometry(0.01, 0.01), fogMaterial()); this._fogWarm.visible = false; this.game.scene.add(this._fogWarm); }
    objs.push(this._fogWarm, this.paper.mesh, this.blades.mesh, this.letters.mesh);
    // 바닥 예고: 투명도가 든 정점색 도형이 한 번 그려져야 그 셰이더가 생긴다
    const dc = this.decals.items[0];
    if (!dc.alive && !dc.mesh.geometry.attributes.position) { dc.mesh.geometry.dispose(); dc.mesh.geometry = this.decals._geometry({ kind: 'circle', x: 0, z: 0, y: 0, r: 0.5 }); }
    objs.push(dc.mesh);
    // 글자 탄막(뿌리 3단계): 그림이 붙은 재질로도 한 번 그린다
    const lm = this.letters.mesh.material, tex = docTexture(), swap = !lm.map && !!tex;
    const was = [];
    for (const o of objs) o.traverse((n) => { was.push([n, n.visible, n.frustumCulled]); n.visible = true; n.frustumCulled = false; });
    if (swap) { lm.map = tex; lm.needsUpdate = true; }
    const restore = () => {
      if (this._warm !== restore) return;
      this._warm = null;
      for (const [n, v, f] of was) { n.visible = v; n.frustumCulled = f; }
      if (swap && lm.map === tex) { lm.map = null; lm.needsUpdate = true; }
    };
    return (this._warm = restore);
  },

  // ---------------------------------------------------------------- loop
  /** 자유 탐험: 창(책·쉼터 메뉴·상점)이나 대화가 열려 있는 동안 보스전은 멈춘다. */
  _held(game) { return isOpen(game) && (!!game.ui?.modalOpen || game.player?.lockReason === 'dialog'); },
  fixed(dt, game) {
    const p = game.player;
    if (this._held(game)) return;
    for (const id of BOSS_ORDER) {
      const b = this.bosses[id];
      if (b._shown || b.state !== 'dormant') b.fixedStep(dt);
    }
    this.paper.fixed(dt, p); this.blades.fixed(dt, p); this.letters.fixed(dt, p);
    if (this._burn) {
      this._burn.t -= dt;
      this.zoneTick('burn', dt, this._burn.dps, this._burn.src);
      if (this._burn.t <= 0) this._burn = null;
    }
    const S = this.shields;
    for (let i = 0; i < S.count; i++) if (S.timers[i] > 0) S.timers[i] -= dt;
    this._gateT -= dt;
    if (this._gateT <= 0) { this._gateT = 0.25; this._gates(); }
    const b = this.active;
    if (b && b.fighting) {
      const A = this.arenaOf(b.bossId);
      const d = Math.hypot(p.pos.x - A.x, p.pos.z - A.z);
      // 자유 탐험: 활공으로 닫힌 벽을 넘어 나가면 다시 들어갈 길이 없다. 1초 넘게 밖이면 싸움을 끝내 벽을 연다(이야기 모드는 cutscenes.js의 boss가 같은 일을 한다)
      // 날고 있는 동안에는 세지 않는다(늘봄의 2단계 바람은 벽 위까지 올려 준다). 센 것은 안으로 돌아와야 지워진다: 밖에서 깡충깡충 날아 싸움을 끌 수 없게. 멀리 날아가면 아래의 거리에 걸린다
      if (!isOpen(game) || A.interior || d <= A.r + 1.2) this._outT = 0;
      else if (p.state !== 'glide') this._outT = (this._outT || 0) + dt;
      const far = d > A.r + 20 || Math.abs(p.pos.y - A.y) > 80 || this._outT > 1;
      if (far && p.alive) { this._outT = 0; this.abort('left'); }
    }
  },
  _gates() {
    const g = this.game, p = g.player;
    if (this.active || g.mode !== 'play' || !p || !p.alive || p.state === 'locked') return;
    if (isOpen(g)) return; // 자유 탐험: 가까이 갔다고 시작하지 않는다. 도전 표식에서 E(challenge)
    for (const id of BOSS_ORDER) {
      const b = this.bosses[id];
      if (b.dead || b.state === 'dying') continue;
      if (!this.isOpen(id)) continue;
      const A = this.arenaOf(id);
      if (A.interior && p.pos.y > -500) continue;
      const trig = A.r - BOSS_COMMON.triggerInset;
      if (Math.hypot(p.pos.x - A.x, p.pos.z - A.z) > trig) continue;
      if (Math.abs(p.pos.y - A.y) > (A.interior ? 6 : 25)) continue;
      this.start(id);
      break;
    }
  },
  update(dt, game) {
    if (game.mode === 'title' || game.mode === 'loading') return;
    if (this._evac && game.mode === 'play') {
      this._evac = false;
      try {
        const RS = game.sys.restSites, sp = RS?.placePlayer?.(game.state.rest?.last);
        if (sp) { game.player.safe?.set?.(sp.x, sp.y, sp.z); game.player.hp = Math.max(game.player.hp, game.player.hpMax * 0.5); game.ui?.toast?.('보스전 도중에 끊긴 기록이다. 마지막으로 쉰 쉼터에서 다시 시작한다.', '', 5000); game.save?.(); }
      } catch (e) { console.error('[bosses evac]', e); }
    }
    const vdt = game.mode === 'paused' ? 0 : dt;
    this.time += vdt;
    const p = game.player;
    // presence / visibility
    for (const id of BOSS_ORDER) {
      const b = this.bosses[id];
      const A = this.arenaOf(id);
      const d = Math.hypot(p.pos.x - A.x, p.pos.z - A.z) + (A.interior ? Math.abs(p.pos.y - A.y) : 0);
      const open = b.state === 'dormant' && !b.dead && this.isOpen(id);
      const persistent = b.state === 'dead' && id === 'neulbom';
      // chapter 4: the corpse is stranded on the salt flat from the moment M09 opens (whale.js hides the sky whale on this flag)
      if (id === 'neulbom' && (open || b.fighting || b.dead) && !game.flag('neulbom.stranded')) game.setFlag('neulbom.stranded', true);
      const relevant = b.fighting || b.state === 'dying' || open || persistent || (id === 'minkyu' && b.state === 'dead' && d < 60 && b.root?.visible);
      const near = A.interior ? d < 260 && p.pos.y < -500 : d < 340;
      // the B4 panel floor is arena geometry: build it as soon as the player is down in the abyss
      if (A.interior && !b._shown && p.pos.y < -500 && d < 420) this._firstShow(b);
      if (relevant && near) {
        if (!b._shown) this._firstShow(b);
        if (id === 'neulbom' && (open || persistent) && !b._colAdded) { b.placeAtSpawn(); b._addColliders(); }
        b.root.visible = true;
        b.updateVisual(vdt);
      } else if (b.root) b.root.visible = false;
      if (id === 'root' && b.floorMesh) { const vis = p.pos.y < -500 && d < 400; b.floorMesh.visible = vis; b.pit.visible = vis; }
      this._markUpdate(id, isOpen(game) && near && d < 160 && !this.active && (open || this.canRematch(id)), this.time);
      // fog wall
      if (open || b.fighting || this.walls[id]?.alpha > 0.01) {
        const w = this.wall(id);
        if (!b.fighting && !w.closed) w.target = open ? 0.12 : 0;
        w.update(vdt, this.time, d < 200);
      }
    }
    if (_docTex) _docTex.offset.y = (this.time * 0.03) % 1;
    this.decals.update(vdt, this.time);
    this.sparks.update(vdt);
    this.paper.update(vdt); this.blades.update(vdt); this.letters.update(vdt);
    this._updateShields(vdt);
    this._hud(vdt);
    // voice queue
    if (this._voiceQ.length) {
      for (const v of this._voiceQ) v.t -= vdt;
      while (this._voiceQ.length && this._voiceQ[0].t <= 0) { const v = this._voiceQ.shift(); game.ui?.subtitle?.(v.text, 3.1); }
    }
    if (this._unlockT > 0) {
      this._unlockT -= dt;
      if (this._unlockT <= 0 && p.lockReason === 'boss') p.unlock();
    }
    if (this._saveT > 0) { this._saveT -= vdt; if (this._saveT <= 0 && game.mode === 'play') game.save?.(); }
  },
  _updateShields(dt) {
    const S = this.shields, B = this.bosses.root;
    const mesh = B?.shieldMesh;
    if (!mesh) return;
    if (!S.count || !(this.active === B && B.phase === 3)) { mesh.count = 0; mesh.visible = false; return; }
    this._shieldOrbit += dt * 1.4;
    const p = this.game.player.pos, R = BOSSES.root.shields.orbitRadius;
    let n = 0;
    for (let i = 0; i < S.count; i++) {
      if (S.timers[i] > 0) continue;
      const a = this._shieldOrbit + (i / S.count) * TAU;
      const ring = i % 2;
      _m.compose(_v1.set(p.x + Math.sin(a) * (R + ring * 0.35), p.y + 0.9 + ring * 0.45 + Math.sin(a * 2) * 0.08, p.z + Math.cos(a) * (R + ring * 0.35)), _q.setFromAxisAngle(_up, a), _s.set(1, 1, 1));
      mesh.setMatrixAt(n++, _m);
    }
    mesh.count = n; mesh.visible = n > 0;
    mesh.instanceMatrix.needsUpdate = true;
  },

  // ---------------------------------------------------------------- save / load
  _resetAll() {
    if (this.active) { this.clearHostile(this.active); this.active.reset(); this.active = null; }
    this._clearPlayerEffects();
    this._slowApplied = 1;
    this._setBar(null);
    this.pendingChoice = null;
    this._voiceQ.length = 0;
    this.extraMates.length = 0; this._mateCache.clear(); this._mateHp.clear();
    for (const id of BOSS_ORDER) {
      const b = this.bosses[id];
      b.reset();
      if (b.root) b.root.visible = false;
      if (id === 'neulbom') { b._removeColliders(); b.choice = null; b.sinkT = 0; }
      if (this.walls[id]) { this.walls[id].open(0); this.walls[id].alpha = 0; this.walls[id].mesh.visible = false; }
      if (this._marks?.[id]) this._marks[id].visible = false;
    }
  },
  onNewGame() { this._resetAll(); },
  onLoad(state, game) {
    this._resetAll();
    // 끝나지 않은 보스전 도중에 저장된 기록: 자리 안에서 다시 시작하지 않고 마지막으로 쉰 쉼터로 돌려보낸다(첫 프레임에 옮긴다)
    this._evac = !!(isOpen(game) && state?.progress?.inBoss);
    if (state?.progress) delete state.progress.inBoss;
    const nb = this.bosses.neulbom;
    if (game.flag('boss.neulbom.dead')) {
      // 자유 탐험에는 고르는 장면이 없다. 쓰러지는 도중에 꺼진 기록은 선택이 비어 있고, 비워 두면 다시 도전할 수 없다: setPendingChoice와 같은 값으로 채운다
      if (isOpen(game) && !game.flag('boss.neulbom.choice')) state.flags['boss.neulbom.choice'] = BOSSES.neulbom.choice.options[0].id;
      nb.choice = game.flag('boss.neulbom.choice') || null;
      if (nb._shown) nb.onShowDead();
      if (!nb.choice) this.pendingChoice = { id: 'neulbom', pos: new THREE.Vector3(BOSSES.neulbom.arena.x, 0, BOSSES.neulbom.arena.z), options: BOSSES.neulbom.choice.options.map((o) => ({ ...o })), prompt: BOSSES.neulbom.choice.prompt };
    }
  },
  /** boss progress lives in state.flags (boss.<id>.seen/open/dead/outcome/choice). 자유 탐험: 싸움 도중의 저장에는 표시를 남긴다. */
  onSave(state) {
    if (!state || state.mode !== 'open' || !state.progress) return;
    if (this.active && this.active.fighting) state.progress.inBoss = this.active.bossId; else delete state.progress.inBoss;
  },
};

export { BossBase, ScaleBoss, NeulbomBoss, MinkyuBoss, RootBoss, MumyeongFigure, contractKit };
