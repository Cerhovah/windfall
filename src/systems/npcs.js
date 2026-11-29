// NPC system (GDD 3.4, 15.2, 16.1-6): dark silhouettes for the cast, instanced village residents, 눈알새 (the Maleum's eye),
// emote sprites, lantern halos, and the 눈알새 bubble — the Maleum's auxiliary notice channel (toriSay).
// Natives: elongated limbs ×1.15, hood, cloth mask, cloak, harpoon/pole, head bowed −12°. 낙과: flat modern clothes plates
// plus one detail (lanyard, earphone cord). 빈울: the old cozy pastel bodies, smiling and still.
// Motion is restrained: bounce amplitude ×0.25, period ×1.6 of the old cozy NPCs.
// Interaction: E → events 'npc:talk' {id, handled:false}; when no handler sets handled=true, the NPC plays its chatter.
// Echo (잔향): state.ledger.echo[npcId] 0–3 swaps lines (data/npcs.js echoLines). Cast placement follows story flags.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchRestore, patchCharacter } from '../world/restore.js';
import { height } from '../world/heightfield.js';
import { h } from '../ui/ui.js';
import {
  MAIN_NPCS, VIRTUAL_NPCS, PERSONALITY_STYLE, NAME_POOL, FALLEN_NAMES, HARVEST_NAMES, VILLAGE_PALETTES, TORI_QUIPS,
  VILLAGE_GROUP, VILLAGES, PLACE_NAMES, TAG,
  pickMainChatter, residentChatter, personalityFor, hashStr, hash01, npcVisible, npcHome, echoLines, echoLevel, openNpc,
} from '../data/npcs.js';

const CULL = 150;            // m: NPCs farther than this are not drawn / animated (GDD 25: 70 m for enemies, NPCs a bit more)
const HALO_RANGE = 110;
const TALK_RADIUS = 3.8;
const RES_TALK_RADIUS = 2.8;
const BOB_AMP = 0.25;        // GDD 3.4
const BOB_PERIOD = 1.6;
const HEAD_BOW = -12 * Math.PI / 180;

const _v = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const damp = (k, dt) => 1 - Math.exp(-k * dt);
function angLerp(a, b, t) {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}
function nightAmount(hh) {
  if (hh >= 19.5 || hh < 4.2) return 1;
  if (hh >= 18) return (hh - 18) / 1.5;
  if (hh < 5.5) return 1 - (hh - 4.2) / 1.3;
  return 0;
}
function shade(hex, k) {
  _c.set(hex);
  if (k < 0) _c.multiplyScalar(1 + k); else _c.lerp(new THREE.Color(1, 1, 1), k);
  return '#' + _c.getHexString();
}

/** 옷 색 보정: 어두운 회갈색 옷이 땅에 묻히지 않게 밝기와 채도를 올린다(색상은 그대로). */
const _hsl = { h: 0, s: 0, l: 0 };
function lift(hex) {
  _c.set(hex).getHSL(_hsl);
  _c.setHSL(_hsl.h, Math.min(0.46, _hsl.s * 1.7 + 0.07), Math.min(0.62, Math.max(0.36, _hsl.l * 1.35 + 0.07)));
  return '#' + _c.getHexString();
}

// ------------------------------------------------------------------ geometry
const G = {};
function templates() {
  if (G.box) return G;
  G.ico1 = new THREE.IcosahedronGeometry(1, 1);
  G.ico0 = new THREE.IcosahedronGeometry(1, 0);
  G.cyl = new THREE.CylinderGeometry(1, 1, 1, 7);
  G.cone = new THREE.ConeGeometry(1, 1, 7, 1, true);
  G.coneC = new THREE.ConeGeometry(1, 1, 6);
  G.torus = new THREE.TorusGeometry(1, 0.22, 4, 10);
  G.box = new THREE.BoxGeometry(1, 1, 1);
  G.oct = new THREE.OctahedronGeometry(1, 0);
  G.half = new THREE.SphereGeometry(1, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  return G;
}

class Parts {
  constructor() { this.litParts = []; this.glowParts = []; }
  _add(list, geo, color, p, s = [1, 1, 1], r = [0, 0, 0]) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
    _e.set(r[0], r[1], r[2], 'XYZ');
    _q.setFromEuler(_e);
    _m.compose(_v.set(p[0], p[1], p[2]), _q, _s.set(s[0], s[1], s[2]));
    g.applyMatrix4(_m);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    if (Array.isArray(color)) _c.setRGB(color[0], color[1], color[2]); else _c.set(color);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    list.push(g);
  }
  lit(geo, color, p, s, r) { this._add(this.litParts, geo, color, p, s, r); return this; }
  glow(geo, color, p, s, r) { this._add(this.glowParts, geo, color, p, s, r); return this; }
  build() {
    const lit = this.litParts.length ? mergeGeometries(this.litParts, false) : null;
    const glow = this.glowParts.length ? mergeGeometries(this.glowParts, false) : null;
    for (const g of [...this.litParts, ...this.glowParts]) g.dispose();
    if (lit) lit.computeBoundingSphere();
    if (glow) glow.computeBoundingSphere();
    return { lit, glow };
  }
}

/**
 * Humanoid silhouette (GDD 3.4). spec: {kind:'native'|'fallen'|'child'|'shell', color, acc:[], tint:boolean}
 * Feet at y=0, facing +z. Head bowed −12°. Returns {lit, glow, lanternY, top}.
 */
function buildFigure(spec) {
  const T = templates();
  const P = new Parts();
  const tint = !!spec.tint;
  const kind = spec.kind || 'native';
  const acc = new Set(spec.acc || []);
  const native = kind === 'native' || kind === 'shell';
  const limb = native ? 1.15 : 1.0;
  const cloth = lift(spec.color || (native ? '#5f5850' : '#55585e'));
  const g = (hex, k) => (tint ? (() => { _c.set(shade(hex, k)); const l = (_c.r + _c.g + _c.b) / 3; return [l * 1.3, l * 1.3, l * 1.3]; })() : shade(hex, k));
  const C = {
    cloth: tint ? [0.9, 0.9, 0.9] : cloth,
    dark: tint ? [0.55, 0.55, 0.55] : shade(cloth, -0.35),
    light: tint ? [1.1, 1.1, 1.1] : shade(cloth, 0.18),
    skin: native ? g('#a5907c', 0) : (tint ? [0.85, 0.8, 0.76] : '#c4aa94'),
    mask: tint ? [1.05, 1.02, 0.98] : '#d2c9b4',
    metal: tint ? [0.7, 0.7, 0.72] : '#8f9499',
    wood: tint ? [0.6, 0.55, 0.5] : '#6c5846',
  };
  const legH = 0.82 * limb, legY = legH / 2;
  const hipY = legH;
  const torsoH = 0.58;
  const shY = hipY + torsoH;
  // legs
  P.lit(T.box, C.dark, [0.1, legY, 0], [0.13, legH, 0.15]);
  P.lit(T.box, C.dark, [-0.1, legY, 0], [0.13, legH, 0.15]);
  P.lit(T.box, C.dark, [0.1, 0.04, 0.04], [0.14, 0.08, 0.24]);
  P.lit(T.box, C.dark, [-0.1, 0.04, 0.04], [0.14, 0.08, 0.24]);
  // torso
  const pad = acc.has('padding') ? 1.18 : 1;
  P.lit(T.box, C.cloth, [0, hipY + torsoH / 2, 0], [0.42 * pad, torsoH, 0.24 * pad]);
  // arms (long, hanging, slightly forward)
  const armL = 0.66 * limb;
  for (const sx of [1, -1]) {
    P.lit(T.box, C.cloth, [0.27 * sx * pad, shY - armL / 2 + 0.02, 0.02], [0.1, armL, 0.11], [0.08, 0, 0.05 * sx]);
    P.lit(T.box, acc.has('wethands') ? (tint ? [0.4, 0.42, 0.44] : '#2f3a3c') : C.skin, [0.285 * sx * pad, shY - armL - 0.02, 0.07], [0.08, 0.1, 0.08]);
  }
  // neck + head (bowed)
  const headY = shY + 0.2;
  P.lit(T.cyl, C.skin, [0, shY + 0.05, 0.02], [0.06, 0.1, 0.06]);
  const hz = 0.05;
  P.lit(T.ico1, C.skin, [0, headY - 0.01, hz], [0.13, 0.15, 0.14], [HEAD_BOW, 0, 0]);
  let top = headY + 0.16;
  if (native) {
    // hood, cloth mask, cloak
    if (acc.has('hood') || kind === 'shell') {
      P.lit(T.half, C.dark, [0, headY - 0.02, hz - 0.01], [0.17, 0.2, 0.18], [HEAD_BOW, 0, 0]);
      P.lit(T.cone, C.dark, [0, headY - 0.1, hz - 0.03], [0.19, 0.24, 0.19], [Math.PI + HEAD_BOW, 0, 0]);
      top = headY + 0.2;
    }
    if (acc.has('mask')) P.lit(T.box, C.mask, [0, headY - 0.06, hz + 0.12], [0.17, 0.09, 0.03], [HEAD_BOW, 0, 0]);
    if (acc.has('cloak') || kind === 'shell') P.lit(T.cone, C.dark, [0, hipY + 0.05, -0.02], [0.4, torsoH + legH * 0.75, 0.32]);
    if (acc.has('shawl')) P.lit(T.torus, C.light, [0, shY - 0.04, 0], [0.26, 0.26, 0.4], [Math.PI / 2, 0, 0]);
    if (acc.has('apron')) P.lit(T.box, g('#3b322b', 0), [0, hipY + 0.15, 0.13], [0.36, torsoH + 0.4, 0.02]);
    if (acc.has('eyepatch')) P.lit(T.box, tint ? [0.3, 0.3, 0.3] : '#1c1a18', [0.05, headY + 0.02, hz + 0.135], [0.07, 0.05, 0.02], [HEAD_BOW, 0, 0]);
    if (acc.has('pole') || acc.has('harpoon')) {
      const px = 0.36, py = 1.05 * limb;
      P.lit(T.cyl, C.wood, [px, py, 0.12], [0.022, 2.2 * limb, 0.022], [0.05, 0, -0.04]);
      if (acc.has('harpoon')) P.lit(T.coneC, C.metal, [px - 0.05, py + 1.15 * limb, 0.17], [0.04, 0.2, 0.04], [0.05, 0, -0.04]);
      else P.glow(T.oct, '#ff7a2a', [px - 0.04, py + 1.1 * limb, 0.17], [0.06, 0.08, 0.06]);
    }
    if (kind === 'shell') {
      // 무명: white plates over the cloak, a blank panel where the face should be
      P.lit(T.box, '#d7d2c6', [0, headY - 0.02, hz + 0.13], [0.15, 0.17, 0.02], [HEAD_BOW, 0, 0]);
      P.lit(T.box, '#c9c4b8', [0.12, hipY + 0.3, 0.14], [0.14, 0.22, 0.02], [0, 0.2, 0]);
      P.lit(T.box, '#c9c4b8', [-0.1, hipY + 0.1, 0.16], [0.16, 0.18, 0.02], [0, -0.15, 0]);
    }
  } else {
    // 낙과: flat plates of modern clothes, one small detail
    if (acc.has('coat') || acc.has('jacket') || acc.has('hoodie')) {
      P.lit(T.box, C.light, [0, hipY + torsoH / 2 - (acc.has('coat') ? 0.18 : 0), 0.125], [0.44, torsoH + (acc.has('coat') ? 0.36 : 0.04), 0.02]);
      P.lit(T.box, C.dark, [0.08, shY - 0.05, 0.14], [0.08, 0.12, 0.02], [0, 0, 0.5]);
      P.lit(T.box, C.dark, [-0.08, shY - 0.05, 0.14], [0.08, 0.12, 0.02], [0, 0, -0.5]);
    }
    if (acc.has('hoodie')) P.lit(T.half, C.cloth, [0, shY + 0.02, -0.12], [0.18, 0.14, 0.12], [-0.8, 0, 0]);
    if (acc.has('padding')) for (let k = 0; k < 3; k++) P.lit(T.box, C.dark, [0, hipY + 0.12 + k * 0.17, 0.15], [0.5, 0.02, 0.02]);
    if (acc.has('uniform')) {
      P.lit(T.box, g('#4a4d56', 0), [0, hipY - 0.12, 0], [0.42, 0.28, 0.27]);
      P.lit(T.box, C.light, [0, shY - 0.08, 0.13], [0.16, 0.12, 0.02]);
    }
    if (acc.has('vest')) {
      P.lit(T.box, g('#5b5f55', 0), [0, hipY + torsoH / 2, 0.125], [0.44, torsoH, 0.02]);
      P.lit(T.box, tint ? [1.1, 1.1, 1.1] : '#a9aaa2', [0, hipY + 0.2, 0.135], [0.44, 0.035, 0.01]);
    }
    if (acc.has('badge')) {
      P.lit(T.box, tint ? [0.4, 0.4, 0.45] : '#3d4a5e', [0, shY - 0.15, 0.135], [0.014, 0.3, 0.01]);
      P.lit(T.box, tint ? [1.1, 1.1, 1.1] : '#c8c6bd', [0, shY - 0.33, 0.14], [0.07, 0.09, 0.01]);
    }
    if (acc.has('earphones')) {
      P.lit(T.box, tint ? [1.1, 1.1, 1.1] : '#d0cec8', [0.12, headY - 0.02, hz + 0.02], [0.02, 0.02, 0.02]);
      P.lit(T.box, tint ? [1.0, 1.0, 1.0] : '#bebbb3', [0.1, shY - 0.05, 0.12], [0.008, 0.34, 0.008], [0.2, 0, 0.15]);
    }
    if (acc.has('medbag')) P.lit(T.box, g('#5e3f3a', 0), [-0.27, hipY + 0.02, 0.06], [0.1, 0.16, 0.22]);
    if (acc.has('cane')) P.lit(T.cyl, C.wood, [0.36, 0.5, 0.18], [0.02, 1.0, 0.02], [0.1, 0, -0.08]);
    if (acc.has('phone')) P.glow(T.box, '#9fb3c8', [-0.26, shY - armL + 0.04, 0.16], [0.06, 0.1, 0.01], [-0.5, 0, 0]);
    // hair cap
    P.lit(T.half, tint ? [0.35, 0.33, 0.32] : '#2a2624', [0, headY + 0.03, hz - 0.01], [0.14, 0.12, 0.15], [HEAD_BOW, 0, 0]);
  }
  let lanternY = 0;
  if (acc.has('lantern')) {
    const lx = -0.29 * pad, ly = shY - armL - 0.18;
    P.lit(T.box, C.metal, [lx, ly + 0.13, 0.08], [0.012, 0.1, 0.012]);
    P.lit(T.box, C.metal, [lx, ly + 0.07, 0.08], [0.11, 0.015, 0.11]);
    P.glow(T.oct, '#ff9a4a', [lx, ly, 0.08], [0.07, 0.08, 0.07]);
    lanternY = ly;
  }
  return { ...P.build(), lanternY, top };
}

/** The old cozy body (빈울: harvested). Pastel, smiling, still. Tint mode for instancing. */
function buildHarvested(spec = {}) {
  const T = templates();
  const P = new Parts();
  const tint = spec.tint !== false;
  const body = tint ? [0.9, 0.9, 0.9] : (spec.color || '#ffd27a');
  P.lit(T.ico1, body, [0, 0.52, 0], [0.52, 0.5, 0.48]);
  P.lit(T.ico1, tint ? [1, 1, 1] : shade(body, 0.4), [0, 0.44, 0.2], [0.36, 0.32, 0.3]);
  P.lit(T.ico0, tint ? [0.6, 0.6, 0.6] : shade(body, -0.4), [0.2, 0.07, 0.1], [0.14, 0.08, 0.19]);
  P.lit(T.ico0, tint ? [0.6, 0.6, 0.6] : shade(body, -0.4), [-0.2, 0.07, 0.1], [0.14, 0.08, 0.19]);
  for (const sx of [1, -1]) {
    // closed smiling eyes (arcs) and pink cheeks: the face that never changes
    P.lit(T.torus, [0.22, 0.2, 0.28], [0.16 * sx, 0.67, 0.44], [0.06, 0.035, 0.03], [0, 0, Math.PI]);
    P.lit(T.ico0, [1.15, 0.75, 0.8], [0.29 * sx, 0.55, 0.385], [0.08, 0.05, 0.04]);
  }
  P.lit(T.torus, [0.22, 0.2, 0.28], [0, 0.55, 0.47], [0.07, 0.05, 0.03], [0, 0, Math.PI]);
  return { ...P.build(), lanternY: 0, top: 1.05 };
}

/** 눈알새: flat white plates with one eye (GDD 15.2). Returns {lit, glow, wing}. */
function buildEyeBird() {
  const T = templates();
  const P = new Parts();
  const white = '#e9e4d8', crease = '#bdb7aa';
  P.lit(T.box, white, [0, 0.5, 0], [0.5, 0.42, 0.62], [0.1, 0, 0]);
  P.lit(T.box, crease, [0, 0.58, -0.1], [0.46, 0.04, 0.5], [0.14, 0, 0]);
  P.lit(T.box, white, [0, 0.62, -0.42], [0.3, 0.05, 0.36], [0.45, 0, 0]);
  P.lit(T.box, white, [0, 0.78, 0.24], [0.46, 0.44, 0.38]);
  // one eye: wide 청백 sclera, dark pupil
  P.glow(T.ico1, '#cfe3ff', [0, 0.82, 0.43], [0.17, 0.17, 0.06]);
  P.lit(T.ico1, '#151820', [0, 0.82, 0.48], [0.07, 0.08, 0.03]);
  P.lit(T.coneC, crease, [0, 0.66, 0.46], [0.04, 0.08, 0.04], [2.0, 0, 0]);
  P.lit(T.box, crease, [0.09, 0.05, 0.08], [0.03, 0.16, 0.03]);
  P.lit(T.box, crease, [-0.09, 0.05, 0.08], [0.03, 0.16, 0.03]);
  const { lit, glow } = P.build();
  const rc = [0, 0.02, -0.02], p0 = [0, 0.04, 0.16], p1 = [0.6, -0.01, 0.05], p2 = [0.54, -0.03, -0.2], p3 = [0, 0, -0.22];
  const tris = [[rc, p0, p1], [rc, p1, p2], [rc, p2, p3]];
  const pos = [], cols = [];
  const cA = new THREE.Color(white), cB = new THREE.Color(crease);
  for (const t of tris) for (const v of t) { pos.push(v[0], v[1], v[2]); const c = v === p1 || v === p2 ? cB : cA; cols.push(c.r, c.g, c.b); }
  const wing = new THREE.BufferGeometry();
  wing.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  wing.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  wing.computeVertexNormals();
  return { lit, glow, wing };
}

// ------------------------------------------------------------------ emotes: only quiet marks ('…' and '?')
const EMOTE_KINDS = ['dots', 'question', 'ember'];
function emoteTexture(kind) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d');
  if (c?.fillRect) {
    c.fillStyle = 'rgba(18,16,14,.82)'; c.strokeStyle = 'rgba(160,150,136,.55)'; c.lineWidth = 3;
    c.beginPath(); c.arc(64, 58, 38, 0, Math.PI * 2); c.fill(); c.stroke();
    c.textAlign = 'center'; c.textBaseline = 'middle';
    if (kind === 'question') { c.fillStyle = '#c9c0b2'; c.font = '700 52px serif'; c.fillText('?', 64, 60); }
    else if (kind === 'ember') { c.fillStyle = '#ff7a2a'; c.beginPath(); c.arc(64, 60, 12, 0, 7); c.fill(); }
    else { c.fillStyle = '#c9c0b2'; for (let i = -1; i <= 1; i++) { c.beginPath(); c.arc(64 + i * 16, 62, 5, 0, 7); c.fill(); } }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

class Emotes {
  constructor(scene) {
    this.tex = {};
    for (const k of EMOTE_KINDS) this.tex[k] = emoteTexture(k);
    this.pool = [];
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.SpriteMaterial({ map: this.tex.dots, transparent: true, depthWrite: false, opacity: 1 });
      const sp = new THREE.Sprite(mat);
      sp.visible = false; sp.renderOrder = 20;
      scene.add(sp);
      this.pool.push({ sp, t: 0, dur: 2.2, anchor: null, off: 0.3, active: false });
    }
  }
  show(anchor, kind, off = 0.3) {
    if (kind === 'heart' || kind === 'note') kind = 'ember';
    if (!EMOTE_KINDS.includes(kind)) kind = 'dots';
    let e = this.pool.find((x) => x.active && x.anchor === anchor);
    if (!e) e = this.pool.find((x) => !x.active) || this.pool.reduce((a, b) => (a.t > b.t ? a : b));
    e.active = true; e.t = 0; e.anchor = anchor; e.off = off; e.dur = 2.2;
    e.sp.material.map = this.tex[kind]; e.sp.material.needsUpdate = true;
    e.sp.visible = true;
  }
  update(dt) {
    for (const e of this.pool) {
      if (!e.active) continue;
      e.t += dt;
      const k = e.t / e.dur;
      if (k >= 1) { e.active = false; e.sp.visible = false; e.anchor = null; continue; }
      const s = 0.5;
      e.sp.scale.set(s, s, 1);
      e.sp.position.set(e.anchor.x, e.anchor.y + e.off + k * 0.12, e.anchor.z);
      e.sp.material.opacity = k < 0.15 ? k / 0.15 : k > 0.75 ? (1 - k) / 0.25 : 1;
    }
  }
}

// ------------------------------------------------------------------ CSS (눈알새 bubble = Maleum auxiliary channel)
const CSS = `
.tori-bub { position:absolute; left:0; top:0; max-width:300px; padding:6px 11px; background:rgba(8,10,16,.82); color:#cfe3ff;
  font-family:"D2Coding","Consolas",monospace; font-size:calc(var(--fs) * .78); line-height:1.4; word-break:keep-all; border:1px solid #8fa6c8;
  pointer-events:none; opacity:0; transition:opacity .25s; will-change:transform; letter-spacing:.02em; }
.tori-bub.on { opacity:.92; }
.tori-bub.s3 { border-color:#8a5cff; color:#e4dcff; text-shadow:1px 0 rgba(255,59,59,.35), -1px 0 rgba(80,160,255,.35); }
.tori-bub .tn { color:#7f93b3; font-size:.86em; margin-right:7px; }
.tori-bub .tx { display:inline; }
`;
function injectCSS() {
  if (typeof document === 'undefined' || document.getElementById('npc-style')) return;
  const s = document.createElement('style'); s.id = 'npc-style'; s.textContent = CSS; document.head.appendChild(s);
}

// ------------------------------------------------------------------ helpers
function groundY(game, x, z, hintY) {
  const t = height(x, z);
  const ph = game.physics;
  if (hintY != null && Number.isFinite(hintY)) {
    const g = ph?.groundAt ? ph.groundAt(x, z, hintY + 1.5) : { y: t };
    if (g.y < hintY - 8) return hintY;
    return g.y;
  }
  const g = ph?.groundAt ? ph.groundAt(x, z, t + 1.6) : { y: t };
  return Math.max(g.y, t, 0.05);
}
function toSpot(o) {
  if (!o) return null;
  if (Array.isArray(o)) {
    if (o.length === 2 && o.every(Number.isFinite)) return { x: o[0], z: o[1] };
    if (o.length >= 3 && o.every(Number.isFinite)) return { x: o[0], y: o[1], z: o[2] };
    return null;
  }
  if (typeof o === 'object') {
    if (Number.isFinite(o.x) && Number.isFinite(o.z)) return { x: o.x, y: Number.isFinite(o.y) ? o.y : undefined, z: o.z };
    if (o.pos) return toSpot(o.pos);
  }
  return null;
}
const FIGURE_KINDS = new Set(['native', 'fallen', 'child', 'shell']);

// ------------------------------------------------------------------ main NPC actor
class Actor {
  constructor(sys, def) {
    this.sys = sys;
    this.def = def;
    this.id = def.id;
    this.name = def.name;
    this.kind = FIGURE_KINDS.has(def.kind) ? def.kind : (def.kind === 'deungbang' || def.kind === 'grandma' || def.kind === 'grandpa' ? 'native' : def.kind === 'harvested' ? 'harvested' : 'fallen');
    this.root = new THREE.Group();
    this.root.name = 'npc:' + this.id;
    this.model = new THREE.Group();
    this.root.add(this.model);
    let built;
    if (this.kind === 'harvested') built = buildHarvested({ tint: false, color: def.color });
    else built = buildFigure({ kind: this.kind === 'child' ? 'native' : this.kind, color: def.color, acc: def.acc || [] });
    const sc = (this.kind === 'child' ? 0.64 : 1) * (def.scale || 1);
    this.model.scale.setScalar(sc);
    this.scale = sc;
    this.body = new THREE.Mesh(built.lit, sys.bodyMat);
    this.body.castShadow = true;
    this.body.receiveShadow = true;
    this.glow = built.glow ? new THREE.Mesh(built.glow, sys.glowMat) : null;
    this.model.add(this.body);
    if (this.glow) this.model.add(this.glow);
    this.lanternY = built.lanternY;
    this.hasLantern = built.lanternY > 0 || (def.acc || []).includes('pole');
    this.topY = built.top;
    this.pos = this.root.position;
    this.home = new THREE.Vector3();
    this.target = null;
    this.walkSpeed = this.kind === 'child' ? 1.3 : 0.95;
    this.wander = def.wander ?? 1.0;
    this.idleT = 2 + Math.random() * 4;
    this.walkPh = 0; this.walking = false;
    this.yaw = def.yaw ?? 0; this.yawT = this.yaw;
    this.look = null;
    this.stayT = 0; this.stay = false;
    this.hidden = false; this.storyHidden = false;
    this.inView = false;
    this.follow = false;
    this.seed = hash01(this.id) * 100;
    this.t = this.seed;
    this.walkResolve = null;
    this.startY = 0; this.endY = 0; this.walkDist = 1;
    this.snapT = Math.random() * 3;
    this.lanternPos = new THREE.Vector3();
    this.emoteAnchor = new THREE.Vector3();
    this.homeKey = '';
  }

  setHome(x, y, z) {
    this.home.set(x, y, z);
    this.root.position.set(x, y, z);
    this.target = null;
    this.restY = y; this.baseY = y;
  }

  walkTo(x, z, speed) {
    const y = groundY(this.sys.game, x, z, this.home.y);
    if (this.walkResolve) { const r = this.walkResolve; this.walkResolve = null; r(); }
    this.home.set(x, y, z);
    this._setTarget(x, y, z);
    if (speed) this.walkSpeedOverride = speed;
    this.stayT = 60;
    return new Promise((res) => { this.walkResolve = res; });
  }

  _setTarget(x, y, z) {
    this.target = (this.target || new THREE.Vector3()).set(x, y, z);
    this.startY = this.baseY ?? this.home.y;
    this.endY = y;
    this.walkDist = Math.max(0.01, Math.hypot(x - this.root.position.x, z - this.root.position.z));
  }

  bounce() { this.walkPh += 0.25; }

  update(dt, game, player, talking) {
    this.t += dt;
    const p = this.root.position;
    if (this.stayT > 0) this.stayT -= dt;
    if (this.follow && player && !talking) {
      const dx = player.pos.x - p.x, dz = player.pos.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 3.2) {
        const want = d > 30 ? 0 : 2.4;
        if (want === 0) { p.set(player.pos.x - Math.sin(player.yaw) * 2, player.pos.y, player.pos.z - Math.cos(player.yaw) * 2); this.restY = p.y; }
        else this._setTarget(p.x + dx / d * (d - want), groundY(game, p.x + dx / d * (d - want), p.z + dz / d * (d - want), p.y), p.z + dz / d * (d - want));
        this.walkSpeedOverride = clamp(d * 0.9, 1.2, 6.5);
      }
    }
    if (this.target) {
      const dx = this.target.x - p.x, dz = this.target.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.08 || talking) {
        if (!talking) { p.x = this.target.x; p.z = this.target.z; this.restY = this.endY; }
        else this.restY = this.baseY ?? this.endY;
        this.target = null; this.walkSpeedOverride = 0;
        if (this.walkResolve) { const r = this.walkResolve; this.walkResolve = null; r(); }
      } else {
        const sp = this.walkSpeedOverride || this.walkSpeed;
        const step = Math.min(d, sp * dt);
        p.x += (dx / d) * step; p.z += (dz / d) * step;
        this.yawT = Math.atan2(dx, dz);
        this.walking = true;
      }
    } else {
      this.walking = false;
      this.idleT -= dt;
      if (this.idleT <= 0 && !talking && !this.follow) {
        this.idleT = 4 + Math.random() * 7;
        if (this.wander > 0.05 && !this.stay && this.stayT <= 0 && Math.random() < 0.55) {
          const a = Math.random() * Math.PI * 2, r = this.wander * Math.sqrt(Math.random());
          const tx = this.home.x + Math.cos(a) * r, tz = this.home.z + Math.sin(a) * r;
          this._setTarget(tx, groundY(game, tx, tz, this.home.y), tz);
        } else this.yawT += (Math.random() - 0.5) * 1.2;
      }
    }
    // restrained gait: old hop rate / 1.6, amplitude × 0.25
    let bob = 0;
    if (this.walking) {
      this.walkPh += dt * (2.7 / BOB_PERIOD) * ((this.walkSpeedOverride || this.walkSpeed) / 0.95);
      bob = Math.abs(Math.sin(Math.PI * this.walkPh)) * 0.17 * BOB_AMP;
    }
    let gy;
    if (this.target) {
      const d = Math.hypot(this.target.x - p.x, this.target.z - p.z);
      const k = 1 - clamp(d / this.walkDist, 0, 1);
      gy = this.startY + (this.endY - this.startY) * k;
    } else {
      this.snapT -= dt;
      if (this.snapT <= 0) { this.snapT = 3 + Math.random(); this.restY = groundY(game, p.x, p.z, this.home.y); }
      gy = this.restY ?? this.home.y;
    }
    this.baseY = gy;
    p.y = gy + bob;
    const pp = player.pos;
    const pd = Math.hypot(pp.x - p.x, pp.z - p.z);
    if (this.look) this.yawT = Math.atan2(this.look.x - p.x, this.look.z - p.z);
    else if (talking || (pd < 5 && !this.target)) this.yawT = Math.atan2(pp.x - p.x, pp.z - p.z);
    this.yaw = angLerp(this.yaw, this.yawT, damp(talking ? 6 : 2.5, dt));
    this.root.rotation.y = this.yaw;
    const breath = Math.sin(this.t * 2.1 / BOB_PERIOD) * 0.008 + (talking ? Math.sin(this.t * 6) * 0.004 : 0);
    const sc = this.scale;
    this.model.scale.set(sc, sc * (1 + breath), sc);
    this.model.rotation.z = this.walking ? Math.sin(this.walkPh * Math.PI) * 0.025 : Math.sin(this.t * 0.6) * 0.008;
    this.lanternPos.set(p.x, p.y + (this.lanternY || 1.4) * sc, p.z);
    this.emoteAnchor.set(p.x, p.y + this.topY * sc, p.z);
  }
}

// ------------------------------------------------------------------ 눈알새
class EyeBird {
  constructor(sys) {
    this.sys = sys;
    const o = buildEyeBird();
    this.root = new THREE.Group();
    this.root.name = 'npc:nunalsae';
    this.model = new THREE.Group();
    this.model.scale.setScalar(0.34);
    this.root.add(this.model);
    this.body = new THREE.Mesh(o.lit, sys.birdMat);
    this.body.castShadow = true;
    this.eyes = new THREE.Mesh(o.glow, sys.glowMat);
    this.model.add(this.body, this.eyes);
    this.wingMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, side: THREE.DoubleSide });
    this.wingR = new THREE.Group(); this.wingR.position.set(0.25, 0.6, 0);
    this.wingL = new THREE.Group(); this.wingL.position.set(-0.25, 0.6, 0);
    const mr = new THREE.Mesh(o.wing, this.wingMat);
    const ml = new THREE.Mesh(o.wing, this.wingMat); ml.scale.x = -1;
    this.wingR.add(mr); this.wingL.add(ml);
    this.model.add(this.wingR, this.wingL);
    this.pos = this.root.position;
    this.rel = new THREE.Vector3(1, 2.4, -1);
    this.prev = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.mode = 'follow';
    this.stayPos = new THREE.Vector3();
    this.hidden = false;
    this.flap = 0;
    this.yaw = 0; this.pitch = 0; this.bank = 0;
    this.t = 0;
    this.emoteAnchor = new THREE.Vector3();
    this.lanternPos = new THREE.Vector3();
    this.lanternY = 0.8; this.topY = 1.1; this.scale = 0.34;
    this.id = 'nunalsae'; this.name = MAIN_NPCS.nunalsae.name;
    this._des = new THREE.Vector3();
  }

  reset(game) {
    this.mode = 'follow';
    this.hidden = false;
    const p = game.player;
    this.rel.set(1.4, 2.6, -1.2);
    if (p) this.root.position.copy(p.pos).add(this.rel);
    this.prev.copy(this.root.position);
  }

  update(dt, game, speaking) {
    const p = game.player;
    const playing = game.mode === 'play' || game.mode === 'cutscene' || game.mode === 'paused';
    const storyHide = !!(game.flag?.('nunalsae.hidden') || game.flag?.('nunalsae.lost'));
    const vis = playing && !this.hidden && !storyHide && !!p && !game.physics?.interior;
    this.root.visible = vis;
    if (!vis || game.mode === 'paused') return;
    this.t += dt;
    const yaw = p.yaw || 0;
    const fx = Math.sin(yaw), fz = Math.cos(yaw);
    const rx = -fz, rz = fx;
    const sp = p.vel ? p.vel.length() : 0;
    const g = clamp(sp / 25, 0, 1);
    const pos = this.root.position;
    if (this.mode === 'stay') {
      pos.lerp(this.stayPos, damp(2.2, dt));
      this.rel.copy(pos).sub(p.pos);
    } else {
      // hangs behind and above the shoulder, always watching
      const wob = Math.sin(this.t * 0.9) * 0.3;
      const d = this._des.set(rx * (1.2 + wob * 0.3) - fx * (1.4 + g * 1.5), 2.5 + Math.sin(this.t * 1.3) * 0.15, rz * (1.2 + wob * 0.3) - fz * (1.4 + g * 1.5));
      this.rel.lerp(d, damp(2.6 + g * 3, dt));
      pos.copy(p.pos).add(this.rel);
    }
    const gy = height(pos.x, pos.z);
    if (pos.y < gy + 0.5) { pos.y = gy + 0.5; this.rel.y = pos.y - p.pos.y; }
    this.vel.copy(pos).sub(this.prev).divideScalar(Math.max(1e-4, dt));
    this.prev.copy(pos);
    // the eye faces the player (or the camera while it speaks)
    _v.copy(speaking ? game.camera.position : p.pos).sub(pos);
    const yawT = Math.atan2(_v.x, _v.z);
    const oldYaw = this.yaw;
    this.yaw = angLerp(this.yaw, yawT, damp(4, dt));
    const turn = (this.yaw - oldYaw) / Math.max(1e-4, dt);
    this.bank += (clamp(-turn * 0.1, -0.4, 0.4) - this.bank) * damp(4, dt);
    this.pitch += (clamp(-_v.y * 0.08, -0.4, 0.4) - this.pitch) * damp(3, dt);
    this.root.rotation.set(0, this.yaw, 0);
    this.model.rotation.set(this.pitch, 0, this.bank);
    // stiff, mechanical wing beats (paper, not feathers)
    this.flap += dt * 7;
    const ang = Math.sign(Math.sin(this.flap)) * 0.45 + Math.sin(this.flap) * 0.15;
    this.model.position.y = Math.sin(this.flap) * 0.02;
    this.wingR.rotation.set(0, 0.1, ang);
    this.wingL.rotation.set(0, -0.1, -ang);
    this.emoteAnchor.set(pos.x, pos.y + 0.45, pos.z);
    this.lanternPos.set(pos.x, pos.y + 0.28, pos.z);
  }
}

// ------------------------------------------------------------------ residents (instanced per village)
class ResidentCluster {
  constructor(sys, key, list) {
    this.sys = sys;
    this.key = key;
    this.list = list;
    this.group = new THREE.Group();
    this.group.name = 'residents:' + key;
    const n = list.length;
    const grp = VILLAGE_GROUP[key] || key;
    this.harvested = grp === 'binul';
    const kind = VILLAGES[grp]?.kind === 'fallen' ? 'fallen' : 'native';
    const base = this.harvested ? buildHarvested({ tint: true }) : buildFigure({ tint: true, kind, acc: kind === 'native' ? ['hood', 'mask', 'cloak'] : ['padding'] });
    this.topY = base.top;
    this.body = new THREE.InstancedMesh(base.lit, this.harvested ? sys.pastelMat : sys.bodyMat, n);
    this.body.castShadow = true; this.body.receiveShadow = true;
    this.body.frustumCulled = false;
    this.body.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.body);
    let cx = 0, cz = 0;
    list.forEach((r, i) => {
      r.index = i;
      this.body.setColorAt(i, _c.set(this.harvested ? r.color : lift(r.color)));
      this.body.setMatrixAt(i, ZERO_M);
      cx += r.home.x; cz += r.home.z;
    });
    if (this.body.instanceColor) this.body.instanceColor.needsUpdate = true;
    this.center = new THREE.Vector3(cx / Math.max(1, n), 0, cz / Math.max(1, n));
    this.radius = 0;
    for (const r of list) this.radius = Math.max(this.radius, Math.hypot(r.home.x - this.center.x, r.home.z - this.center.z));
    this.radius += 8;
    this.active = false;
  }
  dispose() {
    this.group.parent?.remove(this.group);
    this.body.geometry.dispose(); this.body.dispose?.();
  }
}

function makeResident(house, i) {
  const id = house.residentId || `res-${house.id || i}`;
  const grp = VILLAGE_GROUP[house.village] || house.village || 'yeommak';
  const V = VILLAGES[grp];
  const harvested = grp === 'binul' || !!house.tags?.harvested;
  const pool = harvested ? HARVEST_NAMES : V?.kind === 'fallen' ? FALLEN_NAMES : NAME_POOL;
  const name = harvested ? pool[hashStr(id) % pool.length] : (house.residentDark || pool[hashStr(id) % pool.length]);
  const personality = personalityFor(id, house.personality);
  const style = PERSONALITY_STYLE[personality];
  const pal = VILLAGE_PALETTES[grp] || VILLAGE_PALETTES.default;
  const color = pal[hashStr(id + 'c') % pal.length];
  const child = !harvested && (house.child != null ? !!house.child : hash01(id, 3) < 0.14);
  const [p0, p1] = style.pitch;
  const pitch = Math.round((p0 + (p1 - p0) * hash01(id, 5)) * (child ? 1.35 : 1) * (V?.kind === 'fallen' ? 1.18 : 1));
  const door = house.door ? new THREE.Vector3(house.door.x, house.door.y ?? 0, house.door.z) : null;
  const hp = house.pos ? new THREE.Vector3(house.pos.x, house.pos.y ?? 0, house.pos.z) : new THREE.Vector3();
  const out = new THREE.Vector3();
  if (door) out.set(door.x - hp.x, 0, door.z - hp.z);
  if (out.lengthSq() < 0.01) out.set(Math.sin(house.rotY || 0), 0, Math.cos(house.rotY || 0));
  out.normalize();
  const home = door ? door.clone().addScaledVector(out, 0.8) : hp.clone().addScaledVector(out, 3.5);
  const side = new THREE.Vector3(out.z, 0, -out.x);
  return {
    id, name, house, houseId: house.id, village: house.village, group: grp, villageName: V?.name || house.villageName || '', region: V?.region ?? house.region ?? 0,
    personality, style, color, tag: harvested ? TAG.harvest : V?.kind === 'fallen' ? TAG.fallen : TAG.native, pitch, formant: child ? 1.2 : 1, child, harvested,
    scale: harvested ? 0.95 : (child ? 0.64 : 0.96 + hash01(id, 13) * 0.08),
    home, out, side, pos: home.clone(), yaw: Math.atan2(out.x, out.z), yawT: Math.atan2(out.x, out.z),
    target: null, startY: home.y, endY: home.y, walkDist: 1, restY: null,
    idleT: 2 + hash01(id, 15) * 6, walkPh: 0, walking: false, t: hash01(id, 17) * 50,
    inside: false, goingIn: false, pop: 1, shown: false,
    inT: harvested ? 99 : 19.2 + hash01(id, 9) * 0.8, outT: harvested ? -1 : 5.0 + hash01(id, 11) * 0.8,
    greetT: 0, lanternPos: new THREE.Vector3(), emoteAnchor: new THREE.Vector3(), index: 0, cluster: null, groundOk: !!door,
  };
}

/** When the villages system has no houses, residents stand around the five village centers (GDD 15.2 placement). */
function fallbackHouses() {
  const out = [];
  const counts = { yeommak: 9, soeul: 8, iki: 7, bingmak: 8, binul: 10 };
  for (const [key, V] of Object.entries(VILLAGES)) {
    const n = counts[key];
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + hash01(key, i) * 0.4, r = 14 + hash01(key, i + 9) * 18;
      const x = V.x + Math.cos(a) * r, z = V.z + Math.sin(a) * r;
      out.push({ id: `${key}-v${i}`, village: key, villageName: V.name, pos: { x, z }, door: null, rotY: a + Math.PI, residentId: `${key}-r${i}`, tags: key === 'binul' ? { harvested: true } : {} });
    }
  }
  return out;
}

// ------------------------------------------------------------------ system
export const npcsSystem = {
  name: 'npcs',

  init(game) {
    this.game = game;
    injectCSS();
    this.bodyMat = patchCharacter(patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })), { key: 'npc' });
    this.pastelMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: new THREE.Color('#3a3030'), emissiveIntensity: 0.25 });
    this.birdMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, emissive: new THREE.Color('#2a2d33'), emissiveIntensity: 0.35 });
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: true });
    this.root = new THREE.Group();
    this.root.name = 'npcs';
    game.scene.add(this.root);
    this.actors = new Map();
    this.residents = [];
    this.resById = new Map();
    this.clusters = [];
    this.handles = new Map();
    this.speakingId = null;
    this.focusId = null;
    this.focusT = 0;
    this.lastLine = {};
    this._resTries = 0;
    this._resRetryT = 0;
    this._nearRes = null;
    this._night = 0;
    this._greetCD = 0;
    this._lastToriSay = -999;
    this._quipCD = 30;
    this._fastT = 0;
    this._idleQuipT = 0;
    this._lastHour = null;
    this._storyT = 0;
    this._childHidden = false;
    this.emotes = new Emotes(game.scene);
    this._buildHalos();
    this.tori = new EyeBird(this);
    this.root.add(this.tori.root);
    this.tori.root.visible = false;
    for (const id of Object.keys(MAIN_NPCS)) {
      if (VIRTUAL_NPCS.has(id) || !MAIN_NPCS[id].home) continue;
      this._addActor({ ...MAIN_NPCS[id] });
    }
    this._placeMains();
    this._tryBuildResidents();
    game.addInteractable({
      pos: () => (this._nearRes ? this._nearRes.pos : _v3.set(0, -9999, 0)),
      radius: RES_TALK_RADIUS,
      priority: -0.6,
      label: () => (this._nearRes ? `말 걸기 · ${this._nearRes.name}` : ''),
      enabled: () => !!this._nearRes && !this._busyTalk(),
      onInteract: () => { if (this._nearRes) this.talkTo(this._nearRes.id); },
    });
    this._buildToriBubble();
    const ev = game.events;
    ev.on('game:ready', () => { this._placeMains(); this._tryBuildResidents(); });
    ev.on('flag', () => { this._storyT = 0; });
    ev.on('trust:children', (e) => { this._childHidden = !!e?.hidden; });
    ev.on('delivery:done', (e) => { const r = this._residentOfHouse(e?.house); if (r) this.emotes.show(r.emoteAnchor, 'ember', 0.2); });
    ev.on('delivery:wrongHouse', (e) => { const r = this._residentOfHouse(e?.house); if (r) this.emotes.show(r.emoteAnchor, 'question', 0.2); });
    ev.on('region:enter', (e) => this._regionQuip(e?.id));
  },

  onNewGame(state, game) {
    state.npc = { talk: {}, echoHeard: {} };
    this._resetRuntime(game);
  },
  onLoad(state, game) {
    if (!state.npc || typeof state.npc !== 'object') state.npc = { talk: {}, echoHeard: {} };
    if (!state.npc.talk) state.npc.talk = {};
    if (!state.npc.echoHeard) state.npc.echoHeard = {};
    this._resetRuntime(game);
  },
  onSave(state) { if (!state.npc) state.npc = { talk: {}, echoHeard: {} }; },

  _resetRuntime(game) {
    for (const id of [...this.actors.keys()]) if (!MAIN_NPCS[id]) this.despawn(id);
    this.tori.reset(game);
    this.focusId = null; this.speakingId = null;
    for (const a of this.actors.values()) { a.look = null; a.stay = false; a.stayT = 0; a.hidden = false; a.follow = false; a.homeKey = ''; }
    this._storyT = 0;
    this._applyStory(true);
    this._lastToriSay = -999; this._quipCD = 30;
    this._hideBubble(true);
  },

  // ---------------------------------------------------------------- flags for data rules
  _flagFn() {
    const g = this.game, st = g.state || {};
    return (k) => {
      if (k.startsWith('$')) {
        const p = k.slice(1).split('.');
        if (p[0] === 'sugar') return st.sugar || 0;
        if (p[0] === 'trust') return st.trust?.[p[1]] || 0;
        if (p[0] === 'chapter') return st.chapter || 1; // 이야기 전용 규칙(자유 탐험에서는 늘 1: 주요 인물은 첫 자리에 머문다)
        if (p[0] === 'clock') return st.ledger?.clock || 0;
        if (p[0] === 'echo') return st.ledger?.echo?.[p[1]] || 0;
        return 0;
      }
      if (k === 'sys.stage3') return (st.sys?.stage || 1) >= 3;
      if (k.startsWith('flag.')) return st.flags?.[k.slice(5)];
      return st.flags?.[k];
    };
  },

  /** Story placement: visibility rules and chapter homes (data/npcs.js show/hide/homes). */
  _applyStory(force) {
    const game = this.game;
    const ff = this._flagFn();
    const open = game.state?.mode === 'open';
    for (const [id, a] of this.actors) {
      const def = MAIN_NPCS[id];
      if (!def) continue;
      // 자유 탐험: data/npcs.js OPEN_NPCS에 있는 인물만 선다(평범한 이름·자리·말). 이야기 규칙은 보지 않는다.
      const O = open ? openNpc(id) : null;
      a.name = O?.name || def.name;
      a.storyHidden = open ? !O : !npcVisible(def, ff);
      const hm = (O && O.home) || npcHome(def, ff);
      if (!hm) continue;
      const key = `${hm.x},${hm.z}`;
      if (key === a.homeKey && !force) continue;
      if (a.follow || (a.stayT > 0 && !force)) continue;
      a.homeKey = key;
      const spot = this._anchorSpot(def, hm) || hm;
      const y = groundY(game, spot.x, spot.z, spot.y);
      a.setHome(spot.x, y, spot.z);
      a.restY = y;
    }
  },

  _anchorSpot(def, hm) {
    // villages anchors only apply to the NPC's first home (chapter moves use GDD coordinates)
    if (!def.anchors || (def.home && (hm.x !== def.home.x || hm.z !== def.home.z))) return null;
    const V = this.game.sys.villages;
    for (const path of def.anchors) {
      let o = V;
      for (const k of path) o = o?.[k];
      const s = toSpot(o);
      if (s) return s;
    }
    return null;
  },

  // ---------------------------------------------------------------- public API
  get(id) {
    if (this.handles.has(id)) return this.handles.get(id);
    let hd = null;
    if (id === 'nunalsae' || id === 'tori') {
      const t = this.tori;
      hd = {
        id: 'nunalsae', name: t.name, pos: t.root.position, mesh: t.root,
        setPos: (x, y, z) => { t.mode = 'stay'; t.stayPos.set(x, y ?? (height(x, z) + 1.6), z); },
        lookAt: () => {},
        emote: (k) => this.emotes.show(t.emoteAnchor, k, 0.15),
        bounce: () => { t.flap += 2; },
        follow: (on = true) => { t.mode = on ? 'follow' : 'stay'; if (!on) t.stayPos.copy(t.root.position); },
        setVisible: (on) => { t.hidden = !on; },
        say: (lines, opts) => this.game.sys.dialog?.say?.('nunalsae', lines, opts) ?? Promise.resolve(),
      };
    } else if (this.actors.has(id)) {
      const a = this.actors.get(id);
      hd = {
        id, name: a.name, pos: a.root.position, mesh: a.root,
        setPos: (x, y, z) => {
          const yy = y ?? groundY(this.game, x, z, a.def.home?.y);
          a.setHome(x, yy, z); a.restY = yy; a.stayT = 45;
        },
        lookAt: (v) => { a.look = v ? (a.look || new THREE.Vector3()).copy(v) : null; },
        emote: (k) => this.emotes.show(a.emoteAnchor, k, 0.2),
        bounce: () => a.bounce(),
        walkTo: (x, z, speed) => a.walkTo(x, z, speed),
        stay: (on = true) => { a.stay = !!on; if (on) a.target = null; },
        follow: (on = true) => { a.follow = !!on; if (!on) { a.home.copy(a.root.position); a.stayT = 30; } },
        setVisible: (on) => { a.hidden = !on; },
        say: (lines, opts) => this.game.sys.dialog?.say?.(id, lines, opts) ?? Promise.resolve(),
      };
    } else if (this.resById.has(id)) {
      const r = this.resById.get(id);
      hd = {
        id, name: r.name, pos: r.pos, mesh: r.cluster?.body || null, resident: true, house: r.houseId,
        setPos: (x, y, z) => {
          const yy = y ?? groundY(this.game, x, z, r.home.y);
          r.pos.set(x, yy, z); r.home.set(x, yy, z); r.target = null; r.restY = yy; r.baseY = yy; r.endY = yy;
        },
        lookAt: (v) => { if (v) r.yawT = Math.atan2(v.x - r.pos.x, v.z - r.pos.z); },
        emote: (k) => this.emotes.show(r.emoteAnchor, k, 0.2),
        bounce: () => {},
        setVisible: (on) => { r.forceHidden = !on; },
        say: (lines, opts) => this.game.sys.dialog?.say?.(id, lines, opts) ?? Promise.resolve(),
      };
    }
    if (hd) this.handles.set(id, hd);
    return hd;
  },

  /** Add an NPC at runtime. kind: 'native' | 'fallen' | 'child' | 'shell' | 'harvested' (old kinds map to native). */
  spawn(o = {}) {
    if (!o.id) return null;
    const x = o.x ?? 0, z = o.z ?? 0;
    if (this.actors.has(o.id)) {
      const hd = this.get(o.id);
      if (!MAIN_NPCS[o.id]) hd.setPos(x, o.y, z);
      this.actors.get(o.id).hidden = false;
      return hd;
    }
    const kind = o.kind || 'native';
    const color = o.color || (kind === 'fallen' ? '#55585e' : kind === 'harvested' ? '#ffd27a' : '#5f5850');
    const def = {
      id: o.id, name: o.name || o.id, kind, color, tag: o.tag || (kind === 'fallen' ? TAG.fallen : kind === 'harvested' ? TAG.harvest : TAG.native),
      pitch: o.pitch ?? (kind === 'fallen' ? 170 : 140), formant: o.formant ?? (kind === 'child' ? 1.2 : 1), acc: o.acc || (kind === 'native' ? ['hood', 'mask', 'cloak'] : []),
      wander: o.wander ?? 0.8, lines: o.lines ? o.lines.map((l) => (Array.isArray(l) ? l : [l])) : [['…']],
      home: { x, z, y: o.y }, scale: o.scale, talk: o.talk !== false, yaw: o.yaw,
    };
    const a = this._addActor(def);
    const y = o.y ?? groundY(this.game, x, z);
    a.setHome(x, y, z); a.restY = y;
    this.handles.delete(o.id);
    return this.get(o.id);
  },

  despawn(id) {
    const a = this.actors.get(id);
    if (!a || MAIN_NPCS[id]) return;
    this.root.remove(a.root);
    a.body.geometry.dispose(); a.glow?.geometry.dispose();
    if (a.interactable) this.game.removeInteractable(a.interactable);
    this.actors.delete(id);
    this.handles.delete(id);
  },

  /** 눈알새 bubble: the Maleum's auxiliary notice channel. Text without a head gets the stage head. */
  toriSay(text, sec) {
    if (!text || !this.bub) return;
    if (this.game.flag?.('nunalsae.hidden') || this.game.flag?.('nunalsae.lost') || this.game.flag?.('husk.job')) return;
    let s = String(text);
    const stage = this.game.state?.sys?.stage || 1;
    if (!/^\[|^\(|^…/.test(s)) s = `${stage >= 3 ? '[수확]' : stage >= 2 ? '[통지]' : '[안내]'} ${s}`;
    const dur = sec ?? clamp(1.8 + Array.from(s).length * 0.08, 2.6, 6.5);
    this.bubTx.textContent = s;
    this._bubSize = null;
    this.bub.classList.toggle('s3', stage >= 3);
    this.bub.classList.add('on');
    this._bubT = dur;
    this._lastToriSay = this.game.time;
    this._toriVoice = Math.min(8, Array.from(s).filter((ch) => /[가-힣]/.test(ch)).length);
    this._toriVoiceT = 0;
  },

  /** Villagers turn toward the player and stop (used by story beats such as beacons or the basin scene). */
  cheer(villageKey, sec = 8) {
    for (const r of this.residents) if (!villageKey || r.village === villageKey || r.group === villageKey) { r.gatherT = sec; }
  },

  speakerInfo(id) {
    if (!id) return null;
    if (id === 'nunalsae' || id === 'tori') return { name: '눈알새', color: TAG.maleum, pitch: 104, formant: 1, mono: true, sys: true };
    const a = this.actors.get(id);
    if (a) return { name: a.name, color: a.def.tag || a.def.color, pitch: a.def.pitch ?? 150, formant: a.def.formant ?? 1, mono: !!a.def.maleum };
    const r = this.resById.get(id);
    if (r) return { name: r.name, color: r.tag, pitch: r.harvested ? 260 : r.pitch, formant: r.formant };
    const d = MAIN_NPCS[id];
    if (d) return { name: d.name, color: d.tag || d.color, pitch: d.pitch, formant: d.formant ?? 1, mono: !!d.maleum, sys: !!d.maleum };
    return null;
  },

  setSpeaking(id) { this.speakingId = id || null; if (id) { this.focusId = id; this.focusT = 0; } },
  talkPulse() {},

  /** Nearest visible native (cast actor or village resident) within r of pos → {id, name, village, pos, dist, resident} | null. trust (A11) uses it. */
  nearestNative(pos, r = 25) {
    if (!pos) return null;
    const REGION_VILLAGE = { 1: 'yeommak', 2: 'soeul', 3: 'iki', 4: 'bingmak', 5: 'binul' };
    let best = null, bd = r;
    for (const a of this.actors?.values?.() || []) {
      if (a.hidden || a.storyHidden || (a.kind !== 'native' && a.kind !== 'child')) continue;
      const d = Math.hypot(a.pos.x - pos.x, a.pos.z - pos.z);
      if (d < bd) { bd = d; best = { id: a.id, name: a.name, village: a.def.village || REGION_VILLAGE[a.def.region] || null, pos: a.pos, dist: d, resident: false }; }
    }
    for (const q of this.residents || []) {
      if (q.harvested || q.inside || !q.pos || q.tag === TAG.fallen) continue;
      const d = Math.hypot(q.pos.x - pos.x, q.pos.z - pos.z);
      if (d < bd) { bd = d; best = { id: q.id, name: q.name, village: q.group || q.village, pos: q.pos, dist: d, resident: true }; }
    }
    return best;
  },

  residentList() { return this.residents; },
  residentOf(houseId) { return this._residentOfHouse(houseId); },

  /** Lines a main NPC says now, with echo (잔향) taking over when its level rose since it was last heard. */
  _mainLines(id) {
    const g = this.game, st = g.state;
    const O = st.mode === 'open' ? openNpc(id) : null;
    if (O) {
      // 자유 탐험: 길·장소·보스를 알려 주는 한두 줄(같은 말을 잇달아 하지 않는다)
      let i = Math.floor(Math.random() * O.lines.length);
      if (O.lines.length > 1 && i === this.lastLine[id]) i = (i + 1) % O.lines.length;
      this.lastLine[id] = i;
      return O.lines[i].slice();
    }
    const raw = st.ledger?.echo?.[id] | 0;
    const lv = echoLevel(id, raw);
    const heard = st.npc.echoHeard[id] | 0;
    if (lv > 0 && (lv > heard || Math.random() < 0.25)) {
      const ld = st.ledger?.lastDeath || st.ledger?.lastDeathPos || null;
      const region = ld?.region ?? (ld && Number.isFinite(ld.x) ? g.hf?.regionAt?.(ld.x, ld.z) : null);
      const ls = echoLines(id, lv, { place: PLACE_NAMES[region] || null, player: g.sys.stats?.displayName?.() || st.name });
      if (ls) { st.npc.echoHeard[id] = lv; g.events.emit('npc:echo', { id, level: lv }); return ls; }
    }
    const pick = pickMainChatter(id, this._flagFn(), Math.random, this.lastLine[id] ?? -1);
    this.lastLine[id] = pick.index;
    return pick.lines;
  },

  /** E on an NPC: npc:talk first, default chatter if nobody handled it. */
  talkTo(id) {
    const game = this.game;
    if (this._busyTalk()) return;
    const a = this.actors.get(id);
    const r = a ? null : this.resById.get(id);
    if (!a && !r) return;
    this.focusId = id; this.focusT = 0;
    if (a) a.target = null;
    if (r) r.target = null;
    const payload = { id, handled: false, npc: this.get(id), resident: !!r, house: r ? r.houseId : undefined, village: r ? r.group : undefined };
    try { game.events.emit('npc:talk', payload); } catch (e) { console.error('[npc:talk]', e); }
    if (payload.handled) return;
    const st = game.state;
    if (!st.npc) st.npc = { talk: {}, echoHeard: {} };
    if (!st.npc.talk) st.npc.talk = {};
    if (!st.npc.echoHeard) st.npc.echoHeard = {};
    const count = st.npc.talk[id] || 0;
    st.npc.talk[id] = count + 1;
    let lines;
    if (r) {
      const V = VILLAGES[r.group];
      lines = residentChatter({
        group: r.group, personality: r.personality, name: r.name, village: V?.name, player: game.sys.stats?.displayName?.() || st.name || '낙과',
        trust: V?.trust ? (st.trust?.[V.trust] || 0) : (count > 2 ? 2 : count > 0 ? 1 : 0), sugar: st.sugar || 0, hour: game.sky?.hours ?? 12, first: count === 0,
      });
      if (!r.harvested && Math.random() < 0.3) this.emotes.show(r.emoteAnchor, r.style.emote, 0.2);
    } else if (MAIN_NPCS[id]) {
      lines = this._mainLines(id);
    } else {
      const L = a.def.lines || [['…']];
      let i = Math.floor(Math.random() * L.length);
      if (L.length > 1 && i === this.lastLine[id]) i = (i + 1) % L.length;
      this.lastLine[id] = i;
      lines = L[i].slice();
    }
    game.sys.dialog?.say?.(id, lines);
  },

  // ---------------------------------------------------------------- internals
  _busyTalk() {
    const d = this.game.sys.dialog;
    return !!(d && (d.busy || d.isOpen));
  },

  _addActor(def) {
    const a = new Actor(this, def);
    this.root.add(a.root);
    this.actors.set(def.id, a);
    if (def.talk !== false) {
      a.interactable = this.game.addInteractable({
        pos: () => a.root.position,
        radius: TALK_RADIUS,
        priority: 0.3,
        label: () => `말 걸기 · ${a.name}`,
        enabled: () => a.inView && !a.hidden && !a.storyHidden && a.def.talk !== false && !this._busyTalk(),
        onInteract: () => this.talkTo(a.id),
      });
    }
    return a;
  },

  /** Put main NPCs at their current story homes. */
  _placeMains() { for (const a of this.actors.values()) a.homeKey = ''; this._applyStory(true); },

  _tryBuildResidents(useFallback = false) {
    let houses = this.game.sys.villages?.houses;
    if ((!Array.isArray(houses) || !houses.length) && useFallback) houses = fallbackHouses();
    if (!Array.isArray(houses) || !houses.length) return false;
    if (this._resHouseCount === houses.length) return true;
    for (const c of this.clusters) c.dispose();
    this.clusters = []; this.residents = []; this.resById.clear();
    for (const [k, v] of this.handles) if (v.resident) this.handles.delete(k);
    const byVillage = new Map();
    houses.forEach((hs, i) => {
      if (!hs || hs.noResident) return;
      const r = makeResident(hs, i);
      if (this.resById.has(r.id) || this.actors.has(r.id)) return;
      if (!byVillage.has(r.village)) byVillage.set(r.village, []);
      byVillage.get(r.village).push(r);
      this.residents.push(r);
      this.resById.set(r.id, r);
    });
    for (const [key, list] of byVillage) {
      const c = new ResidentCluster(this, key, list);
      for (const r of list) {
        r.cluster = c;
        const y = groundY(this.game, r.home.x, r.home.z, r.groundOk ? r.home.y : undefined);
        r.home.y = y; r.pos.copy(r.home); r.restY = y; r.baseY = y; r.startY = r.endY = y;
      }
      this.clusters.push(c);
      this.root.add(c.group);
    }
    this._resHouseCount = houses.length;
    return true;
  },

  _residentOfHouse(house) {
    if (!house) return null;
    const hid = typeof house === 'string' ? house : house.id;
    for (const r of this.residents) if (r.houseId === hid) return r;
    return null;
  },

  _pushHalo(v, d) {
    const self = npcsSystem;
    const hn = self._hn;
    if (hn >= self._haloN || d >= HALO_RANGE || self._night <= 0.02) return;
    const hp = self._haloPos;
    hp[hn * 3] = v.x; hp[hn * 3 + 1] = v.y; hp[hn * 3 + 2] = v.z;
    self._hn = hn + 1;
  },

  _buildHalos() {
    const N = 24;
    this._haloN = N;
    this._haloPos = new Float32Array(N * 3);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this._haloPos, 3));
    g.setDrawRange(0, 0);
    const cv = document.createElement('canvas'); cv.width = cv.height = 64;
    const c = cv.getContext('2d');
    if (c?.createRadialGradient) {
      const grd = c.createRadialGradient(32, 32, 0, 32, 32, 32);
      grd.addColorStop(0, 'rgba(255,170,100,1)'); grd.addColorStop(0.3, 'rgba(255,122,42,.45)'); grd.addColorStop(1, 'rgba(255,122,42,0)');
      c.fillStyle = grd; c.fillRect(0, 0, 64, 64);
    }
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace;
    this.haloMat = new THREE.PointsMaterial({ map: tex, color: '#ffb070', size: 1.6, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.2 });
    this.halos = new THREE.Points(g, this.haloMat);
    this.halos.frustumCulled = false;
    this.halos.renderOrder = 5;
    this.game.scene.add(this.halos);
  },

  _buildToriBubble() {
    this.bubTx = h('span.tx');
    this.bub = h('div.tori-bub', {}, h('span.tn', {}, '눈알새'), this.bubTx);
    (this.game.ui.hudLayer || this.game.ui.root).appendChild(this.bub);
    this._bubT = 0;
  },

  _hideBubble() {
    if (!this.bub) return;
    this._bubT = 0;
    this.bub.classList.remove('on');
  },

  _updateBubble(dt, game) {
    if (!this.bub || this._bubT <= 0) return;
    this._bubT -= dt;
    if (this._bubT <= 0 || game.mode === 'title') { this._hideBubble(); return; }
    if (this._toriVoice > 0) {
      this._toriVoiceT -= dt;
      if (this._toriVoiceT <= 0) {
        this._toriVoiceT = 0.09;
        this._toriVoice--;
        game.sys.dialog?.blip?.(104, 1, 1, 0.5, true);
      }
    }
    const t = this.tori;
    _v.set(t.root.position.x, t.root.position.y + 0.5, t.root.position.z);
    _v.project(game.camera);
    const W = window.innerWidth, H = window.innerHeight;
    const onScreen = t.root.visible && _v.z < 1 && _v.x > -0.92 && _v.x < 0.92 && _v.y > -0.7 && _v.y < 0.85;
    if (!this._bubSize) this._bubSize = [this.bub.offsetWidth || 200, this.bub.offsetHeight || 30];
    const [bw, bh] = this._bubSize;
    let x, y;
    if (onScreen) { x = (_v.x * 0.5 + 0.5) * W - bw / 2; y = (-_v.y * 0.5 + 0.5) * H - bh - 12; }
    else { x = W / 2 - bw / 2; y = H * 0.18; }
    x = clamp(x, 12, W - bw - 12); y = clamp(y, 60, H - bh - 12);
    this.bub.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
  },

  _canQuip(game) {
    if (game.state?.mode === 'open') return false; // 자유 탐험: 눈알새의 안내 문구(마름의 말투)는 나오지 않는다
    if (game.mode !== 'play' || this._busyTalk() || game.ui?.modalOpen) return false;
    if (game.flag?.('tori.quiet') || game.flag?.('husk.job')) return false;
    if (this.tori.hidden || this.tori.mode !== 'follow' || !this.tori.root.visible) return false;
    if (game.time - this._lastToriSay < 14) return false;
    if (game.sys.enemies?.nearby?.(game.player.pos, 18)?.length) return false;
    return this._quipCD <= 0;
  },

  _regionQuip(id) {
    const game = this.game;
    if (id == null || !this._canQuip(game) || Math.random() > 0.5) return;
    const set = TORI_QUIPS.region[id];
    if (!set) return;
    const restored = (game.restore?.sample?.(game.player.pos.x, game.player.pos.z) ?? 0) > 0.5;
    const stage = game.state?.sys?.stage || 1;
    const arr = stage >= 3 ? TORI_QUIPS.stage[3] : restored ? set.restored : set.gray;
    this.toriSay(arr[Math.floor(Math.random() * arr.length)]);
    this._quipCD = 100;
  },

  _ambientQuips(dt, game) {
    this._quipCD -= dt;
    const p = game.player;
    if (!p) return;
    const sp = p.state === 'glide' ? p.speed : p.vel.length();
    this._fastT = sp > 30 ? this._fastT + dt : 0;
    this._idleQuipT = sp < 0.5 ? this._idleQuipT + dt : 0;
    const hr = game.sky?.hours ?? 12;
    const crossedNight = this._lastHour != null && this._lastHour < 19 && hr >= 19 && hr < 20;
    this._lastHour = hr;
    if (!this._canQuip(game)) return;
    const pick = (a) => a[Math.floor(Math.random() * a.length)];
    const stage = game.state?.sys?.stage || 1;
    if (this._fastT > 3) { this._fastT = -40; if (Math.random() < 0.4) { this.toriSay(pick(TORI_QUIPS.fast)); this._quipCD = 160; } }
    else if (crossedNight) { this.toriSay(pick(TORI_QUIPS.night)); this._quipCD = 140; }
    else if (this._idleQuipT > 50) { this._idleQuipT = -140; this.toriSay(pick(stage > 1 ? TORI_QUIPS.stage[stage] : TORI_QUIPS.idle)); this._quipCD = 200; }
  },

  update(dt, game) {
    if (!this.game) return;
    const playing = game.mode === 'play' || game.mode === 'cutscene';
    if (!this._resHouseCount) {
      this._resRetryT -= dt;
      if (this._resRetryT <= 0) { this._resRetryT = 3; this._resTries++; this._tryBuildResidents(this._resTries > 3); }
    }
    this._storyT -= dt;
    if (this._storyT <= 0) { this._storyT = 0.5; this._applyStory(false); }
    const hr = game.sky?.hours ?? 12;
    const night = nightAmount(hr);
    this._night = night;
    this.glowMat.color.setScalar(0.75 + 0.7 * night);
    this.haloMat.opacity = 0.05 + 0.55 * night;
    const cam = game.camera.position;
    const player = game.player;
    const ref = game.mode === 'title' ? cam : player.pos;
    const interior = !!game.physics?.interior;
    if (this.focusId && !this._busyTalk()) { this.focusT += dt; if (this.focusT > 0.6) this.focusId = null; }
    const adt = game.mode === 'paused' ? 0 : dt;
    this._hn = 0;
    const pushHalo = this._pushHalo;
    for (const a of this.actors.values()) {
      const d = Math.hypot(a.root.position.x - ref.x, a.root.position.z - ref.z);
      const childHide = a.kind === 'child' && ((game.state?.sugar || 0) >= 50 || this._childHidden);
      a.inView = !a.hidden && !a.storyHidden && !childHide && d < CULL && (!interior || a.follow);
      a.root.visible = a.inView;
      if (!a.inView) { if (a.walkResolve && a.target) { a.root.position.set(a.target.x, a.target.y, a.target.z); a.target = null; const r = a.walkResolve; a.walkResolve = null; r(); } continue; }
      a.update(adt, game, player, this.focusId === a.id);
      if (a.hasLantern) pushHalo(a.lanternPos, d);
    }
    this.tori.update(adt, game, this.speakingId === 'nunalsae' || this.focusId === 'nunalsae');
    if (!interior) this._updateResidents(adt, game, ref, hr);
    else for (const c of this.clusters) c.group.visible = false;
    this._greetCD -= adt;
    const hn = this._hn;
    this.halos.geometry.setDrawRange(0, hn);
    if (hn) this.halos.geometry.attributes.position.needsUpdate = true;
    this.halos.visible = hn > 0;
    this.emotes.update(adt);
    this._updateBubble(dt, game);
    if (playing) this._ambientQuips(dt, game);
  },

  _updateResidents(dt, game, ref, hr) {
    const player = game.player;
    let near = null, nearD = RES_TALK_RADIUS + 0.5;
    const canNear = game.mode === 'play';
    const sugar = game.state?.sugar || 0;
    const kidsHidden = sugar >= 50 || this._childHidden;
    for (const c of this.clusters) {
      const cd = Math.hypot(c.center.x - ref.x, c.center.z - ref.z);
      const active = cd < c.radius + CULL;
      if (!active) {
        if (c.active) { for (const r of c.list) this._hideResident(c, r); c.body.instanceMatrix.needsUpdate = true; }
        c.active = false;
        c.group.visible = false;
        continue;
      }
      c.active = true;
      c.group.visible = true;
      let dirty = false;
      for (const r of c.list) {
        const d = Math.hypot(r.pos.x - ref.x, r.pos.z - ref.z);
        if (d > CULL || r.forceHidden || (r.child && kidsHidden)) {
          if (r.shown) { this._hideResident(c, r); dirty = true; }
          continue;
        }
        this._animResident(r, dt, game, hr);
        if (r.pop <= 0.001) { if (r.shown) { this._hideResident(c, r); dirty = true; } continue; }
        this._writeResident(c, r);
        dirty = true;
        if (canNear && !r.goingIn && !r.inside) {
          const pd = Math.hypot(r.pos.x - player.pos.x, r.pos.z - player.pos.z);
          if (pd < nearD && Math.abs(r.pos.y - player.pos.y) < 2.5) { nearD = pd; near = r; }
        }
      }
      if (dirty) c.body.instanceMatrix.needsUpdate = true;
    }
    this._nearRes = near;
  },

  _wantInside(r, hr) { return hr >= r.inT || hr < r.outT; },

  _hideResident(c, r) { r.shown = false; c.body.setMatrixAt(r.index, ZERO_M); },

  _writeResident(c, r) {
    r.shown = true;
    const breath = r.harvested ? 0 : Math.sin(r.t * 2.1 / BOB_PERIOD) * 0.008;
    const s = r.scale * r.pop;
    _e.set(0, r.yaw, r.walking ? Math.sin(r.walkPh * Math.PI) * 0.02 : 0, 'YXZ');
    _q.setFromEuler(_e);
    _m.compose(r.pos, _q, _s.set(s, s * (1 + breath), s));
    c.body.setMatrixAt(r.index, _m);
    r.emoteAnchor.set(r.pos.x, r.pos.y + c.topY * s, r.pos.z);
  },

  _animResident(r, dt, game, hr) {
    r.t += dt;
    const talking = this.focusId === r.id;
    const player = game.player;
    const pd = Math.hypot(player.pos.x - r.pos.x, player.pos.z - r.pos.z);
    if (r.harvested) {
      // 빈울: they do not walk. They only turn, very slowly, to keep smiling at you.
      r.pop = 1;
      if (pd < 24) r.yawT = Math.atan2(player.pos.x - r.pos.x, player.pos.z - r.pos.z);
      r.yaw = angLerp(r.yaw, r.yawT, damp(0.35, dt));
      if (r.restY == null) r.restY = r.home.y;
      r.pos.y = r.restY;
      return;
    }
    const wantIn = this._wantInside(r, hr) && !talking;
    if (wantIn && !r.inside && !r.goingIn) {
      r.goingIn = true;
      this._resTarget(r, r.home.x - r.out.x * 0.8, r.home.y, r.home.z - r.out.z * 0.8);
    }
    if (!wantIn && (r.inside || r.goingIn)) {
      if (r.inside) { r.pos.copy(r.home); r.pop = 0.01; }
      r.inside = false; r.goingIn = false;
    }
    if (r.inside) { r.pop = 0; return; }
    if (r.goingIn && !r.target) {
      r.pop = Math.max(0, r.pop - dt * 2);
      if (r.pop <= 0) { r.inside = true; r.goingIn = false; }
    } else if (r.pop < 1) r.pop = Math.min(1, r.pop + dt * 2);
    const p = r.pos;
    if (r.target) {
      const dx = r.target.x - p.x, dz = r.target.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.08 || talking) { r.restY = talking ? (r.baseY ?? r.endY) : r.endY; r.target = null; }
      else {
        const sp = 0.85 * r.style.hop * (r.child ? 1.3 : 1);
        const step = Math.min(d, sp * dt);
        p.x += (dx / d) * step; p.z += (dz / d) * step;
        r.yawT = Math.atan2(dx, dz);
        r.walking = true;
      }
    }
    if (!r.target) {
      r.walking = false;
      r.idleT -= dt;
      if (r.idleT <= 0 && !talking && !r.goingIn) {
        r.idleT = (5 + Math.random() * 8) / r.style.hop;
        // natives keep their distance from a stranger with low trust
        const V = VILLAGES[r.group];
        const wary = V?.trust ? (game.state?.trust?.[V.trust] || 0) < 1 : false;
        if (wary && pd < 7) {
          const ax = (p.x - player.pos.x) / Math.max(0.1, pd), az = (p.z - player.pos.z) / Math.max(0.1, pd);
          const tx = p.x + ax * 2.5, tz = p.z + az * 2.5;
          this._resTarget(r, tx, groundY(game, tx, tz, r.home.y), tz);
        } else if (Math.random() < 0.55) {
          const W = r.style.wander;
          const fwd = 1 + Math.random() * W, lat = (Math.random() * 2 - 1) * W * 0.8;
          const tx = r.home.x + r.out.x * fwd + r.side.x * lat;
          const tz = r.home.z + r.out.z * fwd + r.side.z * lat;
          this._resTarget(r, tx, groundY(game, tx, tz, r.home.y), tz);
        } else r.yawT += (Math.random() - 0.5) * 1.4;
      }
    }
    if (r.gatherT > 0) { r.gatherT -= dt; r.yawT = Math.atan2(player.pos.x - p.x, player.pos.z - p.z); }
    let bob = 0;
    if (r.walking) { r.walkPh += dt * (2.7 / BOB_PERIOD) * r.style.hop; bob = Math.abs(Math.sin(Math.PI * r.walkPh)) * 0.15 * BOB_AMP; }
    let gy;
    if (r.target) {
      const d = Math.hypot(r.target.x - p.x, r.target.z - p.z);
      gy = r.startY + (r.endY - r.startY) * (1 - clamp(d / r.walkDist, 0, 1));
    } else gy = r.restY ?? r.home.y;
    r.baseY = gy;
    p.y = gy + bob;
    if (talking || (pd < 5 && !r.target && game.mode !== 'title')) r.yawT = Math.atan2(player.pos.x - p.x, player.pos.z - p.z);
    r.greetT -= dt;
    if (pd < 3.2 && r.greetT <= 0 && this._greetCD <= 0 && !talking && game.mode === 'play' && !r.goingIn) {
      r.greetT = 80; this._greetCD = 5;
      if (Math.random() < 0.5) this.emotes.show(r.emoteAnchor, r.style.greet, 0.2);
    }
    r.yaw = angLerp(r.yaw, r.yawT, damp(talking ? 6 : 2.5, dt));
  },

  _resTarget(r, x, y, z) {
    r.target = (r.target || new THREE.Vector3()).set(x, y, z);
    r.startY = r.baseY ?? r.home.y;
    r.endY = y;
    r.walkDist = Math.max(0.01, Math.hypot(x - r.pos.x, z - r.pos.z));
  },
};
