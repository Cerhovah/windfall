// 봉화탑 (beacons) — GDD 14.2, 15.3, 16.3, 16.5, 17 (M17/M19), 19.
// Five stone beacon platforms (봉수대: a stepped stone base with five chimneys) replace the old bell towers.
// light(n) runs the ignition sequence: chimneys catch one by one, ember glow + rising embers, restore G-channel
// wave over the region, sugar -8, harvest clock -1. A native companion is required for the full effect
// (trust check); lit alone the effect is halved and the tower can be rekindled with natives later.
//
// This file also hosts the small shared helpers used by the A9 systems (restSites, regression, lantern,
// abyss, whale): GeoBuilder (merged low-poly parts), GlowField (one-draw-call additive glows with per-point
// on/off), Motes (rising particles), Timeline (awaitable waits on game time), DOM style injection and
// defensive wrappers around the Maleum / stats / trust contracts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchRestore } from '../world/restore.js';
import { height, WORLD_SIZE } from '../world/heightfield.js';
import { mulberry32 } from '../core/noise.js';

const TAU = Math.PI * 2;
const _v = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _m = new THREE.Matrix4();
const _s = new THREE.Vector3(1, 1, 1);
export const HAS_DOM = typeof document !== 'undefined';

// ======================================================================= shared helpers

/** Accumulates low-poly parts with per-face jittered vertex colours and merges them into one geometry. */
export class GeoBuilder {
  constructor(seed = 1) { this.parts = []; this.rand = mulberry32(seed); }

  add(geo, color, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1, jitter = 0.07) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    _e.set(rx, ry, rz, 'YXZ');
    _q.setFromEuler(_e);
    _s.set(sx, sy, sz);
    _m.compose(_v.set(x, y, z), _q, _s);
    g.applyMatrix4(_m);
    this._color(g, color, jitter);
    this.parts.push(g);
    return g;
  }

  addRaw(geo, color, jitter = 0.07) {
    let g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    if (!g.attributes.normal) g.computeVertexNormals();
    this._color(g, color, jitter);
    this.parts.push(g);
    return g;
  }

  _color(g, color, jitter) {
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    const c = color instanceof THREE.Color ? color : new THREE.Color(color);
    for (let f = 0; f < n; f += 3) {
      const k = 1 + (this.rand() - 0.5) * 2 * jitter;
      for (let i = f; i < Math.min(n, f + 3); i++) {
        col[i * 3] = Math.min(1, c.r * k); col[i * 3 + 1] = Math.min(1, c.g * k); col[i * 3 + 2] = Math.min(1, c.b * k);
      }
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }

  box(w, h, d, color, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz); }
  cyl(rt, rb, h, seg, color, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), color, x, y, z, rx, ry, rz); }
  cone(r, h, seg, color, x, y, z, rx = 0, ry = 0, rz = 0) { return this.add(new THREE.ConeGeometry(r, h, seg), color, x, y, z, rx, ry, rz); }
  ball(r, color, x, y, z, detail = 0, sx = 1, sy = 1, sz = 1) { return this.add(new THREE.IcosahedronGeometry(r, detail), color, x, y, z, 0, 0, 0, sx, sy, sz); }

  /** Cylinder between two points. */
  beam(x0, y0, z0, x1, y1, z1, thick, color, seg = 4) {
    const a = new THREE.Vector3(x0, y0, z0), b = new THREE.Vector3(x1, y1, z1);
    const len = Math.max(0.01, a.distanceTo(b));
    const g = new THREE.CylinderGeometry(thick / 2, thick / 2, len, seg);
    if (seg === 4) g.rotateY(Math.PI / 4);
    const dir = b.clone().sub(a).normalize();
    _q.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    _m.compose(a.add(b).multiplyScalar(0.5), _q, _s.set(1, 1, 1));
    g.applyMatrix4(_m);
    return this.addRaw(g, color);
  }

  get empty() { return this.parts.length === 0; }

  build() {
    const g = mergeGeometries(this.parts, false);
    for (const p of this.parts) p.dispose();
    this.parts = [];
    g.computeBoundingSphere();
    return g;
  }
}

/** Flat-shaded vertex-colour Lambert material (optionally restore-patched for the outdoor world). */
export function flatMat(opts = {}) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, ...(opts.params || {}) });
  if (opts.restore) patchRestore(m, { strength: opts.strength ?? 1 });
  return m;
}

export function pixelScale(game) {
  const cam = game.camera, r = game.renderer;
  if (!cam || !r) return 600;
  const h = r.domElement ? r.domElement.height : 900;
  return h / (2 * Math.tan((cam.fov * Math.PI) / 360));
}

export function nightFactor(game) {
  const h = game.sky?.hours ?? 12;
  if (h >= 20 || h < 4.5) return 1;
  if (h >= 17.5) return (h - 17.5) / 2.5;
  if (h < 6.5) return 1 - (h - 4.5) / 2;
  return 0;
}

/**
 * Additive glow sprites in one draw call with a per-point on value (0..1).
 * items: [{x,y,z,color,size,seed?,flicker?}] ; opts: {fade:[near,far] distance fade, dayMul}
 */
/**
 * Draw-call saver: a glow/mote field with nothing switched on is skipped by the renderer. `visible` keeps the
 * owner's value (interior toggles etc.) and is combined with `hasAny()` when three reads it.
 */
function hideWhenEmpty(obj, hasAny) {
  let want = obj.visible;
  Object.defineProperty(obj, 'visible', { configurable: true, enumerable: true, get: () => want && hasAny(), set: (v) => { want = v; } });
}

export class GlowField {
  constructor(scene, items, opts = {}) {
    const n = Math.max(1, items.length);
    this.count = items.length;
    const pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n), seed = new Float32Array(n), on = new Float32Array(n), fl = new Float32Array(n);
    const c = new THREE.Color();
    items.forEach((it, i) => {
      pos[i * 3] = it.x; pos[i * 3 + 1] = it.y; pos[i * 3 + 2] = it.z;
      c.set(it.color || '#ff7a2a'); col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      size[i] = it.size || 2; seed[i] = it.seed ?? ((i * 0.6180339) % 1); on[i] = it.on ?? 1; fl[i] = it.flicker ?? 0.2;
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aOn', new THREE.BufferAttribute(on, 1));
    g.setAttribute('aFlick', new THREE.BufferAttribute(fl, 1));
    this.geo = g;
    this.onArr = on;
    this._lit = 0; for (let i = 0; i < this.count; i++) if (on[i] !== 0) this._lit++;
    const fade = opts.fade || [9000, 10000];
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 }, uNight: { value: 0 }, uScale: { value: 600 }, uDayMul: { value: opts.dayMul ?? 0.45 },
        uFadeNear: { value: fade[0] }, uFadeFar: { value: fade[1] },
      },
      vertexShader: /* glsl */`
        attribute vec3 aColor; attribute float aSize; attribute float aSeed; attribute float aOn; attribute float aFlick;
        uniform float uTime; uniform float uScale; uniform float uFadeNear; uniform float uFadeFar;
        varying vec3 vColor; varying float vA;
        void main() {
          vColor = aColor;
          float fl = 1.0 - aFlick + aFlick * (0.55 + 0.45 * sin(uTime * (5.0 + aSeed * 7.0) + aSeed * 40.0) * sin(uTime * (2.3 + aSeed * 3.0)));
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float d = -mv.z;
          vA = aOn * fl * (1.0 - smoothstep(uFadeNear, uFadeFar, d));
          gl_PointSize = clamp(aSize * uScale / max(1.0, d), 1.0, 220.0) * step(0.001, vA);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform float uNight; uniform float uDayMul;
        varying vec3 vColor; varying float vA;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r2 = dot(d, d) * 4.0;
          float a = exp(-r2 * 3.4) * (1.0 - smoothstep(0.7, 1.0, r2)) + exp(-r2 * 26.0) * 0.7;
          a *= mix(uDayMul, 1.0, uNight) * vA;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor * a, a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 3;
    if (!items.length) this.points.visible = false;
    hideWhenEmpty(this.points, () => this._lit > 0);
    scene.add(this.points);
  }
  setOn(i, v) {
    if (i < 0 || i >= this.count) return;
    const old = this.onArr[i];
    if (old !== v) {
      this.onArr[i] = v; this.geo.attributes.aOn.needsUpdate = true;
      if ((old === 0) !== (v === 0)) this._lit += v === 0 ? -1 : 1;
    }
  }
  setPos(i, x, y, z) { const p = this.geo.attributes.position; p.setXYZ(i, x, y, z); p.needsUpdate = true; }
  update(dt, game) {
    const u = this.mat.uniforms;
    u.uTime.value += dt;
    u.uNight.value = game.interior ? 1 : nightFactor(game);
    u.uScale.value = pixelScale(game);
  }
}

/** Back-compat name for the old helper (islands.js, 2nd build). */
export { GlowField as GlowPoints };

/** Rising motes (embers, ash, spray). columns: [{x,y,z,radius,height,color,count}] */
export class Motes {
  constructor(scene, columns, perColumn = 40) {
    this.columns = columns;
    let total = 0; for (const c of columns) total += c.count || perColumn;
    total = Math.max(1, total);
    const base = new Float32Array(total * 3), par = new Float32Array(total * 4), col = new Float32Array(total * 3);
    const c3 = new THREE.Color();
    let k = 0;
    const rnd = mulberry32(777);
    columns.forEach((c) => {
      const n = c.count || perColumn;
      c._start = k; c._n = n;
      c3.set(c.color || '#ffffff');
      for (let i = 0; i < n; i++, k++) {
        base[k * 3] = c.x; base[k * 3 + 1] = c.y; base[k * 3 + 2] = c.z;
        par[k * 4] = c.radius * Math.sqrt(rnd()); par[k * 4 + 1] = c.height; par[k * 4 + 2] = rnd(); par[k * 4 + 3] = (c.speed ?? 0.08) + rnd() * 0.1;
        col[k * 3] = c3.r; col[k * 3 + 1] = c3.g; col[k * 3 + 2] = c3.b;
      }
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(base, 3));
    g.setAttribute('aPar', new THREE.BufferAttribute(par, 4));
    g.setAttribute('aColor', new THREE.BufferAttribute(col, 3));
    const onA = new Float32Array(total);
    for (const c of columns) for (let i = c._start; i < c._start + c._n; i++) onA[i] = c.on === false ? 0 : 1;
    g.setAttribute('aOn', new THREE.BufferAttribute(onA, 1));
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uSize: { value: 1.1 }, uAlpha: { value: 0.75 } },
      vertexShader: /* glsl */`
        attribute vec4 aPar; attribute vec3 aColor; attribute float aOn;
        uniform float uTime; uniform float uScale; uniform float uSize;
        varying vec3 vColor; varying float vA;
        void main() {
          float k = fract(uTime * aPar.w + aPar.z);
          float ang = aPar.z * 6.2831 + uTime * (0.4 + aPar.w * 3.0);
          float r = aPar.x * (0.6 + 0.4 * k);
          vec3 p = position + vec3(cos(ang) * r, k * aPar.y, sin(ang) * r);
          vColor = aColor;
          vA = smoothstep(0.0, 0.12, k) * smoothstep(1.0, 0.7, k) * aOn;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = clamp(uSize * uScale / max(1.0, -mv.z), 1.0, 40.0) * step(0.001, aOn);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */`
        uniform float uAlpha;
        varying vec3 vColor; varying float vA;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float a = smoothstep(0.25, 0.0, dot(d, d)) * vA * uAlpha;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor * a, a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    if (!columns.length) this.points.visible = false;
    this._syncAny();
    hideWhenEmpty(this.points, () => this._any);
    scene.add(this.points);
  }
  setColumn(i, x, y, z, heightM, on) {
    const c = this.columns[i];
    if (!c) return;
    const pos = this.geo.attributes.position.array, par = this.geo.attributes.aPar.array, onA = this.geo.attributes.aOn.array;
    for (let k = c._start; k < c._start + c._n; k++) {
      if (x != null) { pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z; }
      if (heightM != null) par[k * 4 + 1] = heightM;
      onA[k] = on ? 1 : 0;
    }
    if (x != null) this.geo.attributes.position.needsUpdate = true;
    if (heightM != null) this.geo.attributes.aPar.needsUpdate = true;
    this.geo.attributes.aOn.needsUpdate = true;
    this._syncAny();
  }
  _syncAny() {
    const onA = this.geo.attributes.aOn.array;
    let any = false;
    for (const c of this.columns) if (c._n && onA[c._start] !== 0) { any = true; break; }
    this._any = any;
  }
  setOn(i, on) { this.setColumn(i, null, null, null, null, on); }
  update(dt, game) {
    this.mat.uniforms.uTime.value += dt;
    this.mat.uniforms.uScale.value = pixelScale(game);
  }
}

/** Awaitable waits on (scaled) game time. Call update(dt) every frame. */
export class Timeline {
  constructor() { this.t = 0; this.q = []; }
  wait(sec) { return new Promise((r) => this.q.push({ at: this.t + sec, r })); }
  update(dt) {
    this.t += dt;
    if (!this.q.length) return;
    let due = null;
    for (const x of this.q) if (x.at <= this.t) (due || (due = [])).push(x);
    if (!due) return;
    this.q = this.q.filter((x) => x.at > this.t);
    for (const d of due) d.r();
  }
}

/** Inject a <style> block once (A9 UI is self-styled so it does not depend on other teams' CSS). */
export function injectStyle(id, css) {
  if (!HAS_DOM || document.getElementById(id)) return;
  const el = document.createElement('style');
  el.id = id; el.textContent = css;
  document.head.appendChild(el);
}

/** Maleum stage 1|2|3 (state.sys.stage). */
export function stageOf(game) { return game.sys.systemUI?.stage ?? game.state?.sys?.stage ?? 1; }

/** Pick a stage-specific line from [s1, s2, s3]. */
export function byStage(game, lines) { const s = stageOf(game); return lines[Math.max(0, Math.min(lines.length - 1, s - 1))]; }

/** 자유 탐험(state.mode 'open')인가. 이 파일의 이야기 전용 도우미(마름 목소리·하솔 속삭임·당도·작황 시계)는 자유 탐험에서 아무것도 하지 않는다. */
export const openMode = (game) => game?.state?.mode === 'open';

/** maleum.say(key, vars) with a plain toast fallback. */
export function maleumSay(game, key, vars, fallback) {
  if (openMode(game)) return false;
  const m = game.maleum?.say ? game.maleum : game.sys.systemUI;
  if (m?.say) { try { m.say(key, vars); return true; } catch (e) { console.error('[maleum.say]', key, e); } }
  if (fallback) game.ui?.toast?.(fallback);
  return false;
}

/** maleum.stack(lines) with toast fallback. */
export function maleumStack(game, lines) {
  if (openMode(game)) return;
  const m = game.maleum?.stack ? game.maleum : game.sys.systemUI;
  if (m?.stack) { try { m.stack(lines); return; } catch (e) { console.error('[maleum.stack]', e); } }
  for (const l of lines) game.ui?.toast?.(l, '', 3200);
}

/** Hasol's whisper channel (left-edge handwriting). dialog.whisper is the single owner; systemUI.hasol delegates
 *  to it, so it is only a fallback here. Last resort is a subtitle. Returns the whisper promise when there is one. */
export function hasolWhisper(game, text, seconds = 4) {
  if (openMode(game)) return undefined;
  const d = game.sys.dialog;
  if (d?.whisper) { try { return d.whisper(text, seconds); } catch (_) { /* fall through */ } }
  const ui = game.sys.systemUI;
  if (ui?.hasol) { try { return ui.hasol(text, seconds); } catch (_) { /* fall through */ } }
  if (ui?.whisper) { try { return ui.whisper(text, seconds); } catch (_) { /* fall through */ } }
  game.ui?.subtitle?.(text, seconds);
  return undefined;
}

/** Play a GDD §24 sfx name (defensive: audio may not be started in tests; unknown names are skipped
 *  instead of falling into the engine's default beep when audio.hasSfx is available). */
export function sfx(game, name, opts) {
  const a = game.audio;
  if (!a?.sfx) return;
  try {
    if (typeof a.hasSfx === 'function' && !a.hasSfx(name)) return;
    a.sfx(name, opts || {});
  } catch (_) { /* ignore */ }
}

/** stats.addSugar with direct-state fallback. */
export function addSugar(game, delta, reason) {
  if (openMode(game)) return;
  const s = game.sys.stats;
  if (s?.addSugar) { try { s.addSugar(delta, reason); return; } catch (e) { console.error('[addSugar]', e); } }
  const st = game.state;
  st.sugar = Math.max(0, Math.min(100, (st.sugar || 0) + delta));
  game.events.emit('sugar', { v: st.sugar, delta, reason });
}

export function getSugar(game) { return game.sys.stats?.sugar ?? game.state?.sugar ?? 0; }

/** Change the harvest clock through regression (owner) with a state fallback. */
export function addClock(game, delta, reason) {
  if (openMode(game)) return 0;
  const r = game.sys.regression;
  if (r?.addClock) return r.addClock(delta, reason);
  const L = game.state.ledger;
  L.clock = Math.max(0, Math.min(10, (L.clock || 0) + delta));
  game.events.emit('clock', { n: L.clock, delta, reason });
  return L.clock;
}

/** Native trust for a village id (yeommak|soeul|iki). */
export function trustOf(game, village) {
  const t = game.sys.trust;
  if (t?.get) { try { const v = t.get(village); if (Number.isFinite(v)) return v; } catch (_) { /* ignore */ } }
  return game.state?.trust?.[village] ?? 0;
}

export function saltOf(game) { return game.sys.stats?.salt ?? game.state?.salt ?? 0; }
export function spendSalt(game, n) {
  const s = game.sys.stats;
  if (s?.spendSalt) return !!s.spendSalt(n);
  if ((game.state.salt || 0) < n) return false;
  game.state.salt -= n;
  return true;
}

export function smooth01(k) { k = Math.max(0, Math.min(1, k)); return k * k * (3 - 2 * k); }

// ======================================================================= beacons

/** GDD 14.2 beacon coordinates. village/need = native companion trust check (15.3); speaker = companion voice. */
export const BEACONS = [
  { n: 1, key: 'field', name: '들판 봉화탑', region: 0, x: -760, z: 380, village: 'yeommak', need: 3, speaker: 'jaehee', minChapter: 9 },
  { n: 2, key: 'needle', name: '바늘바위 봉화탑', region: 1, x: 930, z: 880, rise: 1.2, spur: true, village: 'yeommak', need: 3, speaker: 'jaehee', minChapter: 9 },
  { n: 3, key: 'mesa', name: '메사 봉화탑', region: 2, x: 800, z: -420, village: 'soeul', need: 2, speaker: 'soemal', minChapter: 9 },
  { n: 4, key: 'shrine', name: '수몰 성소 봉화탑', region: 3, x: -747, z: -482, village: 'iki', need: 2, speaker: 'iryeong', minChapter: 9 },
  { n: 5, key: 'ashsnow', name: '재눈 봉화탑', region: 4, x: 120, z: -830, village: 'yeommak', need: 3, speaker: 'jaehee', minChapter: 8 },
];
export const BEACON_FULL = { sugar: -8, clock: -1, radius: 240 };
/** 자유 탐험에서 봉화 하나를 처음 붙였을 때의 보상 */
export const BEACON_OPEN_REWARD = { xp: 300, coin: 60 };

const COMPANION_LINES = {
  jaehee: ['불은 혼자 붙이는 게 아니다. 손 대라.', '…이 불은 우리 거다. 그쪽 것도 아니고, 저쪽 것도 아니고.'],
  soemal: ['…쇠는 녹여도, 불은 남는다.', '끝까지 지켜봐라. 꺼지는 것까지.'],
  iryeong: ['물에 잠긴 것들도 이 불은 본다.', '젖은 손으로도 불은 옮겨진다.'],
};
const ALONE_LINE = '…혼자 붙인 불은 금방 사그라들어. 다음엔 사람을 데려와.';
const C = { stone: '#5f5a52', stone2: '#6d675e', dark: '#3a3631', wood: '#3f352c', rope: '#5a4f42', ash: '#26231f', soot: '#1d1b19' };

function buildTower(b, T) {
  const th = T.yaw, cs = Math.cos(th), sn = Math.sin(th);
  const W = (lx, lz) => [T.x + lx * cs + lz * sn, T.z - lx * sn + lz * cs];
  const top = T.top, bot = T.bottom;
  const hb = top - bot;
  // stepped stone base (two courses, slightly battered)
  {
    const [x, z] = W(0, 0);
    b.add(new THREE.BoxGeometry(9.4, hb * 0.55, 9.4), C.stone, x, bot + hb * 0.275, z, 0, th, 0);
    b.add(new THREE.BoxGeometry(9, hb * 0.45 - 0.1, 9), C.stone2, x, bot + hb * 0.775 - 0.05, z, 0, th, 0); // ends inside the floor slab, however tall the base is
    b.add(new THREE.BoxGeometry(9.2, 0.25, 9.2), C.dark, x, top - 0.125, z, 0, th, 0); // its top is the floor the player stands on
  }
  // irregular facing stones
  for (let i = 0; i < 26; i++) {
    const side = i % 4, t = (b.rand() - 0.5) * 8;
    const lx = side === 0 ? 4.6 : side === 1 ? -4.6 : t, lz = side === 2 ? 4.6 : side === 3 ? -4.6 : t;
    const [x, z] = W(lx, lz);
    const y = top - 0.4 - b.rand() * (top - bot - 1.2);
    b.add(new THREE.BoxGeometry(1.2 + b.rand(), 0.6 + b.rand() * 0.5, 0.5), b.rand() < 0.5 ? C.stone : C.dark, x, y, z, 0, th + (side < 2 ? Math.PI / 2 : 0) + (b.rand() - 0.5) * 0.2, 0);
  }
  // steps
  for (const s of T.steps) {
    const [x, z] = W(0, s.lz);
    b.add(new THREE.BoxGeometry(3.2, s.top - s.bot, 1.02), C.stone2, x, (s.top + s.bot) / 2, z, 0, th, 0);
  }
  // five chimneys (연조)
  for (let i = 0; i < 5; i++) {
    const [x, z] = W(-3.2 + i * 1.6, -1.6);
    b.cyl(0.62, 0.78, 2.3, 7, C.stone, x, top + 1.15, z);
    b.cyl(0.66, 0.66, 0.22, 7, C.dark, x, top + 2.32, z);
    b.cyl(0.42, 0.42, 0.06, 7, C.soot, x, top + 2.44, z);
  }
  // fire pot + wooden rack + rope
  {
    const [x, z] = W(0, 1.9);
    b.cyl(0.55, 0.42, 0.6, 8, C.dark, x, top + 0.3, z);
    b.cyl(0.5, 0.5, 0.05, 8, C.ash, x, top + 0.62, z);
    const [x1, z1] = W(-3.9, 2.8), [x2, z2] = W(3.9, 2.8);
    b.beam(x1, top, z1, x1, top + 1.7, z1, 0.18, C.wood);
    b.beam(x2, top, z2, x2, top + 1.7, z2, 0.18, C.wood);
    b.beam(x1, top + 1.6, z1, x2, top + 1.6, z2, 0.14, C.wood);
    for (let k = 0; k < 4; k++) {
      const [rx, rz] = W(-2.6 + k * 1.7, 2.8);
      b.beam(rx, top + 1.58, rz, rx, top + 0.9 - k * 0.1, rz, 0.05, C.rope, 3);
    }
  }
}

function prepTower(B) {
  const yaw = Math.atan2(-B.x, -B.z); // front (local +z) faces the island centre
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const W = (lx, lz) => [B.x + lx * cs + lz * sn, B.z - lx * sn + lz * cs];
  let gmax = -Infinity, gmin = Infinity;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
    const [x, z] = W(i * 4.4, j * 4.4);
    const h = height(x, z);
    gmax = Math.max(gmax, h); gmin = Math.min(gmin, h);
  }
  // rise: tower height over its ground. 바늘바위 is a small crown: a tall tower's stairs would only meet the ground beyond its edge, so whoever lands beside it could not get up
  const top = Math.max(gmax, 0.5) + (B.rise ?? 3.0);
  const steps = [];
  for (let i = 0; i < 18; i++) {
    const lz = 5.0 + i * 1.0;
    const stepTop = top - 0.4 * (i + 1);
    const [x, z] = W(0, lz);
    const gh = Math.max(height(x, z), 0);
    if (stepTop <= gh + 0.05) { if (B.spur) continue; break; } // spur: the flight goes on down past the edge of the crown
    steps.push({ lz, top: stepTop, bot: gh - 1.2 });
  }
  return { ...B, yaw, top, bottom: Math.min(gmin, 0) - 1.5, steps, W };
}

export const bellsSystem = {
  name: 'bells',

  init(game) {
    this.game = game;
    this.timeline = new Timeline();
    this.towers = BEACONS.map(prepTower);
    this.busy = false;

    // one merged mesh for all five towers
    const b = new GeoBuilder(5151);
    for (const T of this.towers) buildTower(b, T);
    this.mesh = new THREE.Mesh(b.build(), flatMat({ restore: true }));
    this.mesh.castShadow = true; this.mesh.receiveShadow = true;
    this.mesh.name = 'beacons';
    game.scene.add(this.mesh);

    // colliders + interactables
    for (const T of this.towers) {
      const [cx, cz] = T.W(0, 0);
      const hy = (T.top - T.bottom) / 2;
      T.colliders = [game.physics.addCollider({ type: 'box', x: cx, y: T.bottom + hy, z: cz, hx: 4.6, hy, hz: 4.6, rotY: T.yaw, surface: 'rock' })];
      for (const s of T.steps) {
        const [x, z] = T.W(0, s.lz);
        const sh = (s.top - s.bot) / 2;
        T.colliders.push(game.physics.addCollider({ type: 'box', x, y: s.bot + sh, z, hx: 1.6, hy: sh, hz: 0.5, rotY: T.yaw, surface: 'rock' }));
      }
      for (let i = 0; i < 5; i++) {
        const [x, z] = T.W(-3.2 + i * 1.6, -1.6);
        T.colliders.push(game.physics.addCollider({ type: 'cyl', x, z, r: 0.7, y0: T.top, y1: T.top + 2.4, surface: 'rock' }));
      }
      const [px, pz] = T.W(0, 1.9);
      T.potPos = new THREE.Vector3(px, T.top + 0.6, pz);
      T.center = new THREE.Vector3(cx, T.top, cz);
      T.fire = [0, 0, 0, 0, 0];
      T.fireTarget = [0, 0, 0, 0, 0];
      T.it = game.addInteractable({
        pos: new THREE.Vector3(px, T.top + 0.9, pz), radius: 3.4, priority: 0.5,
        label: () => this._label(T),
        enabled: () => !this.busy && game.mode === 'play' && !game.interior,
        onInteract: () => this._interact(T),
      });
    }

    // fire glow: 5 chimney flames + 1 halo per tower (fog-free, visible far away like a real beacon)
    const glow = [];
    for (const T of this.towers) {
      T.glow0 = glow.length;
      for (let i = 0; i < 5; i++) {
        const [x, z] = T.W(-3.2 + i * 1.6, -1.6);
        glow.push({ x, y: T.top + 2.9, z, color: i % 2 ? '#ff8a3a' : '#ff7a2a', size: 2.6, on: 0, flicker: 0.35 });
      }
      glow.push({ x: T.center.x, y: T.top + 5, z: T.center.z, color: '#ff7a2a', size: 16, on: 0, flicker: 0.12 });
    }
    this.glow = new GlowField(game.scene, glow, { dayMul: 0.55 });
    this.embers = new Motes(game.scene, this.towers.map((T) => ({ x: T.center.x, y: T.top + 2.6, z: T.center.z, radius: 3.4, height: 26, color: '#ff8a3a', count: 48, on: false, speed: 0.12 })));
    this.embers.mat.uniforms.uSize.value = 0.5;
    this.smoke = new Motes(game.scene, this.towers.map((T) => ({ x: T.center.x, y: T.top + 3, z: T.center.z, radius: 2.4, height: 70, color: '#3a3632', count: 26, on: false, speed: 0.03 })));
    this.smoke.mat.uniforms.uSize.value = 6;
    this.smoke.mat.uniforms.uAlpha.value = 0.35;
    this.smoke.mat.blending = THREE.NormalBlending;

    game.events.on('interior', (e) => {
      const vis = !e.on;
      this.mesh.visible = vis; this.glow.points.visible = vis; this.embers.points.visible = vis; this.smoke.points.visible = vis;
    });
  },

  // ------------------------------------------------------------------ API
  isLit(n) { return !!this.game.flag('beacon.' + n); },
  litCount() { let k = 0; for (const B of BEACONS) if (this.isLit(B.n)) k++; return k; },
  nativeCount() { let k = 0; for (const B of BEACONS) if (this.game.flag('beacon.' + B.n + '.native')) k++; return k; },
  /** Back-compat alias used by older quest code. */
  restoredCount() { return this.litCount(); },
  tower(n) { return this.towers[n - 1] || null; },
  beaconPos(n) { const T = this.towers[n - 1]; return T ? T.center.clone() : null; },
  isBusy() { return this.busy; },
  /** Map overlay points (screens map tab). */
  mapPoints() { return this.towers.map((T) => ({ n: T.n, name: T.name, x: T.x, z: T.z, lit: this.isLit(T.n), native: !!this.game.flag('beacon.' + T.n + '.native') })); },

  /** Does a native companion come along for beacon n? (GDD 15.3: trust; 염막 4 = 봉화 점화권 anywhere). */
  hasCompanion(n) {
    const T = this.towers[n - 1];
    if (!T) return false;
    const g = this.game;
    if (g.flag('beacon.' + n + '.companion')) return true; // quest scripts may force it
    if (trustOf(g, T.village) >= T.need) return true;
    return trustOf(g, 'yeommak') >= 4;
  },

  canLight(n) {
    const T = this.towers[n - 1];
    if (!T) return false;
    const g = this.game;
    // 자유 탐험: 봉화는 지역 목표다. 조건 없이 언제든 붙일 수 있다.
    if (openMode(g)) return true;
    if (g.flag('beacon.open.' + n) || g.flag('beacon.route')) return true;
    const ch = g.state.chapter || 1;
    if (n === 5) return ch >= T.minChapter;
    return ch >= T.minChapter && (this.isLit(5) || ch >= 9);
  },

  /**
   * Light beacon n. opts: {force (ignore gating), companion (override), native, with}.
   * quests (M17/M19) calls light(n, {native, with}): native decides full/half, the story already gated it and
   * spoke the native's lines, and quests itself emits 'beacon:lit' and sets 'beacon.n.native' afterwards, so
   * that path skips our companion line and our 'beacon:lit'. Sets flags 'beacon.n' and 'bell.n' (quests waits
   * for 'bell.n' before running its own fallback). Resolves when the sequence ends.
   */
  async light(n, opts = {}) {
    const g = this.game, T = this.towers[n - 1];
    if (!T || this.busy) return false;
    const fromQuest = opts.native !== undefined || opts.with !== undefined;
    const lit = this.isLit(n);
    const open = openMode(g);
    // 자유 탐험: 혼자서도 온전히 타오른다(신뢰·동행 조건 없음)
    const companion = open ? true : (opts.companion ?? (opts.native !== undefined ? !!opts.native : this.hasCompanion(n)));
    if (lit && (g.flag('beacon.' + n + '.native') || !companion)) { if (fromQuest) g.setFlag('bell.' + n, true); return false; }
    if (!lit && !opts.force && !fromQuest && !this.canLight(n)) return false;
    this.busy = true;
    const rekindle = lit;
    const end = g.beginCutscene?.() || (() => {});
    try {
      // orbiting shot around the platform
      const cx = T.center.x, cz = T.center.z, cy = T.top;
      const a0 = T.yaw + 0.6;
      g.rig?.playShot?.({
        duration: 7.5,
        fn: (k) => {
          const a = a0 + (k * k * (3 - 2 * k)) * 1.7;
          const r = 15 - k * 3;
          _v.set(cx + Math.sin(a) * r, cy + 5.5 + k * 3, cz + Math.cos(a) * r);
          return { pos: _v, look: _lk.set(cx, cy + 2.2 + k * 2, cz) };
        },
      });
      if (companion && T.speaker && !opts.with && !open) {
        const lines = COMPANION_LINES[T.speaker] || [];
        const say = g.sys.dialog?.say;
        if (say) { try { say.call(g.sys.dialog, T.speaker, [lines[rekindle ? 1 : 0] || lines[0]], { auto: true }); } catch (_) { /* ignore */ } }
        else g.ui?.subtitle?.(lines[0], 4);
      }
      await this.timeline.wait(1.0);
      sfx(g, 'fireCrackle', { volume: 1 });
      for (let i = 0; i < 5; i++) {
        T.fireTarget[i] = companion ? 1 : (i % 2 === 0 ? 0.85 : 0.5);
        sfx(g, 'fireCrackle', { volume: 0.6 + i * 0.1, delay: 0.05 });
        await this.timeline.wait(0.55);
      }
      this.embers.setOn(n - 1, true);
      this.smoke.setOn(n - 1, true);
      // colour comes back as ember warmth (restore G), not pastel
      const full = companion;
      const share = rekindle ? 0.5 : (full ? 1 : 0.5);
      const radius = BEACON_FULL.radius * (full ? 1 : 0.5);
      const R = g.restore;
      // 물결이 끝나면 그 지역 전체가 따뜻한 색이 된다. 자유 탐험은 물결이 지역 끝까지 가므로 240 m 밖이 한 프레임에 바뀌지 않는다.
      const reach = open ? Math.max(radius, T.reach ?? regionReach(R, T)) : radius;
      if (R?.paint && R.wave) {
        try {
          R.wave(T.region, T.center.x, T.center.z, reach, 8 * Math.sqrt(reach / radius), 'G', 1, open ? T.wave : null);
        } catch (e) { console.error('[beacon wave]', e); }
      }
      sfx(g, 'light', { volume: 0.8 });
      g.rig?.shake?.(0.08, 0.6);
      addSugar(g, Math.round(BEACON_FULL.sugar * share), 'beacon');
      addClock(g, BEACON_FULL.clock * share, 'beacon');
      g.setFlag('beacon.' + n, true);
      g.setFlag('bell.' + n, true);
      if (full) g.setFlag('beacon.' + n + '.native', true);
      if (!fromQuest) g.events.emit('beacon:lit', { n, native: full, rekindle, region: T.region, pos: T.center.clone() });
      if (open && !rekindle) {
        // 지역 목표 보상: 경험치와 은화
        g.sys.stats?.addEssence?.(BEACON_OPEN_REWARD.xp, 'beacon');
        g.sys.stats?.addSalt?.(BEACON_OPEN_REWARD.coin, 'beacon');
        let litN = 0; for (let i = 1; i <= this.towers.length; i++) if (g.flag('beacon.' + i)) litN++;
        g.sys.hud?.loot?.({ tier: 'epic', tag: `봉화 ${litN}/${this.towers.length}`, text: `${T.name}에 불을 붙였다`, sub: `경험치 +${BEACON_OPEN_REWARD.xp} · 은화 +${BEACON_OPEN_REWARD.coin}`, big: true });
      }
      await this.timeline.wait(1.6);
      maleumStack(g, [byStage(g, ['[경고] 등록되지 않은 불입니다.', '[경고] 미등록 발화. 기록.', '[수확] 그 불을 꺼라.'])]);
      if (!full) hasolWhisper(g, ALONE_LINE, 5);
      await this.timeline.wait(2.2);
    } finally {
      g.rig?.stopShot?.();
      end();
      this.busy = false;
    }
    g.save?.();
    return true;
  },

  _label(T) {
    const n = T.n;
    if (this.isLit(n)) {
      if (!openMode(this.game) && !this.game.flag('beacon.' + n + '.native') && this.hasCompanion(n)) return `${T.name} — 함께 다시 지피기`;
      return `${T.name} — 타오르는 중`;
    }
    return this.canLight(n) ? `${T.name} — 불 붙이기` : `${T.name} — 식은 재`;
  },

  _interact(T) {
    const g = this.game, n = T.n;
    if (this.isLit(n)) {
      if (!openMode(g) && !g.flag('beacon.' + n + '.native') && this.hasCompanion(n)) { this.light(n); return; }
      g.ui?.subtitle?.('불길이 바람을 거슬러 선다. 멀리서도 보일 것이다.', 3);
      return;
    }
    if (!this.canLight(n)) {
      g.ui?.subtitle?.('재가 식은 지 오래다. 아직 불을 들고 올 때가 아니다.', 3.5);
      return;
    }
    this.light(n);
  },

  _applyLit(snap) {
    const g = this.game;
    const F = g.state?.flags;
    for (const T of this.towers) {
      // older saves (or the quests fallback) may hold only one of 'beacon.n' / 'bell.n': keep both in step
      if (F && (F['bell.' + T.n] || F['beacon.' + T.n])) { F['bell.' + T.n] = true; F['beacon.' + T.n] = true; }
      const lit = this.isLit(T.n), native = !!g.flag('beacon.' + T.n + '.native');
      for (let i = 0; i < 5; i++) {
        const v = lit ? (native ? 1 : (i % 2 === 0 ? 0.85 : 0.5)) : 0;
        T.fireTarget[i] = v;
        if (snap) T.fire[i] = v;
      }
      this.embers.setOn(T.n - 1, lit);
      this.smoke.setOn(T.n - 1, lit);
      const R = g.restore;
      if (openMode(g) && T.reach === undefined && R?.regionMap?.length) prepareWave(R, T);
      // 자유 탐험: 불을 붙인 직후와 똑같이 그 지역 전체가 따뜻하다. 이야기 모드는 예전처럼 탑 둘레만 칠한다.
      if (lit && openMode(g) && R?.setRegion) { try { R.setRegion(T.region, 1, 'G'); } catch (e) { console.error('[beacon region]', e); } }
      else if (lit && R?.paint) { try { R.paint(T.center.x, T.center.z, BEACON_FULL.radius * (native ? 1 : 0.5), 'G', 1); } catch (e) { console.error('[beacon paint]', e); } }
    }
  },

  onNewGame() { this.busy = false; this._applyLit(true); },
  onLoad() { this.busy = false; this._applyLit(true); },

  update(dt, game) {
    this.timeline.update(dt);
    if (game.interior) return;
    this.glow.update(dt, game);
    this.embers.update(dt, game);
    this.smoke.update(dt, game);
    const k = 1 - Math.exp(-dt * 3);
    for (const T of this.towers) {
      let anyOn = 0;
      for (let i = 0; i < 5; i++) {
        const d = T.fireTarget[i] - T.fire[i];
        T.fire[i] = Math.abs(d) < 0.003 ? T.fireTarget[i] : T.fire[i] + d * k;
        const v = T.fire[i] < 0.01 ? 0 : T.fire[i];
        this.glow.setOn(T.glow0 + i, v);
        anyOn = Math.max(anyOn, v);
      }
      this.glow.setOn(T.glow0 + 5, anyOn * 0.9);
    }
  },
};

const _lk = new THREE.Vector3();

/** 봉화탑에서 그 탑이 속한 지역의 가장 먼 칸까지의 거리(m). 지역 지도(world/restore.js)가 없으면 0. */
function regionReach(R, T) {
  const map = R?.regionMap;
  if (!map?.length) return 0;
  const n = Math.sqrt(map.length) | 0, px = WORLD_SIZE / n;
  let far = 0;
  for (let k = 0; k < map.length; k++) if (map[k] === T.region) far = Math.max(far, Math.hypot(((k % n) + 0.5) * px - WORLD_SIZE / 2 - T.center.x, (((k / n) | 0) + 0.5) * px - WORLD_SIZE / 2 - T.center.z));
  return far + 20;
}

/** 자유 탐험의 물결이 가는 거리와 지나갈 칸을 불러올 때 재 둔다: 불을 붙이는 프레임에 지역 지도(65,536칸)를 훑으면 5~11 ms 걸린다. 지도는 바뀌지 않아 한 번이면 된다. */
function prepareWave(R, T) {
  T.reach = Math.max(BEACON_FULL.radius, regionReach(R, T));
  T.wave = R.prepareWave?.(T.region, T.center.x, T.center.z, T.reach) ?? null; // 없으면 물결이 첫 걸음에 스스로 고른다
}
