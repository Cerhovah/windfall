// Story visuals, cinematics and live challenges used by the quests system (GDD 4, 17, 18, 19).
//  Cine         — 3D props (subway car, falling debris, target rings, 정산석, corpses, pyres, basin, puddle) and DOM
//                 overlays (letterbox, timer, blackout, contextual prompts, noise meter, credits, fallback crack/truth/flood).
//  SCRIPTS      — async cinematic sequences: (S = quests system, ctx = quest ctx) => Promise
//  CONTROLLERS  — per-step live logic: (S, ctx) => { update(dt), fixed?(dt), on?:{type:fn}, dispose() }
// Every call into another team's system is defensive; each scene still finishes when that system is missing.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { height } from '../world/heightfield.js';
import { patchRestore } from '../world/restore.js';
import { BELL_SPOTS, CREDITS, CHAPTERS, ENDINGS, SPOT, endingOptions } from '../data/quests.js';
import { MAIN_NPCS } from '../data/npcs.js';
import { BOSS_COMMON } from '../data/bosses.js';
import { STORY_LETTERS, RIPEN_WHISPER } from '../data/letters.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _o = new THREE.Object3D(), _e = new THREE.Euler();
const _col = new THREE.Color();
const gy = (x, z) => Math.max(0, height(x, z));
const fmtTime = (s) => { s = Math.max(0, Math.ceil(s)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const smooth = (k) => k * k * (3 - 2 * k);
const clamp = (x, a, b) => (x < a ? a : x > b ? b : x);
const KEY_KO = { Mouse0: '좌클릭', Mouse1: '휠 클릭', Mouse2: '우클릭', Space: 'Space', AltLeft: 'Alt', ShiftLeft: 'Shift', KeyF: 'F', KeyE: 'E', KeyC: 'C', KeyT: 'T' };
function keyOf(game, action, fb) {
  const c = game.input?.bindings?.[action]?.[0];
  if (!c) return fb;
  if (KEY_KO[c]) return KEY_KO[c];
  const m = /^Key([A-Z])$/.exec(c);
  return m ? m[1] : c;
}

// ------------------------------------------------------------------ geometry helpers
function colored(geo, color) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  if (g.attributes.uv) g.deleteAttribute('uv');
  if (!g.attributes.normal) g.computeVertexNormals();
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}
function at(geo, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  _o.position.set(x, y, z); _o.rotation.set(rx, ry, rz); _o.scale.set(sx, sy, sz); _o.updateMatrix();
  geo.applyMatrix4(_o.matrix);
  return geo;
}
const box = (w, h, d, color, x, y, z, rx, ry, rz) => at(colored(new THREE.BoxGeometry(w, h, d), color), x, y, z, rx, ry, rz);
function merge(list) { const g = mergeGeometries(list, false); for (const x of list) x.dispose(); g.computeBoundingSphere(); return g; }

function canvas(w, hgt) { const c = document.createElement('canvas'); c.width = w; c.height = hgt; return c; }
function glowTexture() {
  const c = canvas(64, 64);
  const g = c.getContext('2d');
  if (g?.createRadialGradient) {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.3, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c);
}

/** Window texture for the subway car: 'tunnel' (dark streaks) or 'sky' (ash sky). */
function windowTexture(kind) {
  const c = canvas(128, 64);
  const g = c.getContext('2d');
  if (g?.fillRect) {
    if (kind === 'sky') {
      const gr = g.createLinearGradient(0, 0, 0, 64);
      gr.addColorStop(0, '#8d8f93'); gr.addColorStop(1, '#5d5a4c');
      g.fillStyle = gr; g.fillRect(0, 0, 128, 64);
      g.fillStyle = 'rgba(60,58,54,.5)'; for (let i = 0; i < 5; i++) g.fillRect(i * 30, 40 + (i % 2) * 6, 22, 24);
    } else {
      g.fillStyle = '#0b0c0e'; g.fillRect(0, 0, 128, 64);
      g.fillStyle = 'rgba(120,120,110,.3)'; for (let i = 0; i < 9; i++) g.fillRect(i * 15, 0, 3, 64);
      g.fillStyle = 'rgba(255,190,120,.25)'; g.fillRect(0, 30, 128, 2);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Reflection faces (GDD 4 / 18.2). 'hasol': a stranger's young face. 'fruit': fruit-skin gloss, cracked eyes, two shadows. */
function faceTexture(kind) {
  const W = 256, H = 256;
  const c = canvas(W, H);
  const g = c.getContext('2d');
  if (!g?.fillRect) return new THREE.CanvasTexture(c);
  g.fillStyle = kind === 'fruit' ? '#2a2a26' : '#1c2024'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < 6; i++) { g.strokeStyle = `rgba(200,200,190,${0.05 + i * 0.012})`; g.lineWidth = 2; g.beginPath(); g.ellipse(128, 128, 30 + i * 18, 22 + i * 14, 0, 0, Math.PI * 2); g.stroke(); }
  if (kind === 'fruit') {
    // two shadows behind the face
    g.fillStyle = 'rgba(8,8,8,.75)';
    for (const dx of [-34, 30]) { g.beginPath(); g.ellipse(128 + dx, 122, 54, 68, 0, 0, Math.PI * 2); g.fill(); }
  }
  // face
  g.fillStyle = kind === 'fruit' ? '#cdb985' : '#6f645a';
  g.beginPath(); g.ellipse(128, 128, 50, 64, 0, 0, Math.PI * 2); g.fill();
  if (kind === 'fruit') {
    const gr = g.createRadialGradient(108, 100, 4, 108, 100, 46);
    gr.addColorStop(0, 'rgba(255,250,230,.75)'); gr.addColorStop(1, 'rgba(255,250,230,0)');
    g.fillStyle = gr; g.beginPath(); g.ellipse(128, 128, 50, 64, 0, 0, Math.PI * 2); g.fill();
  }
  // hair
  g.fillStyle = '#141414';
  g.beginPath(); g.ellipse(128, 84, 52, 28, 0, Math.PI, Math.PI * 2); g.fill();
  // eyes
  g.fillStyle = '#101010';
  g.fillRect(104, 120, 14, 5); g.fillRect(138, 120, 14, 5);
  if (kind === 'fruit') {
    g.strokeStyle = '#2a1a10'; g.lineWidth = 2;
    const crack = (x, y) => { g.beginPath(); g.moveTo(x, y - 18); g.lineTo(x + 4, y - 6); g.lineTo(x - 3, y + 2); g.lineTo(x + 5, y + 14); g.stroke(); };
    crack(110, 122); crack(146, 122);
  } else {
    // old scar above the eyebrow
    g.strokeStyle = 'rgba(170,150,130,.8)'; g.lineWidth = 2; g.beginPath(); g.moveTo(138, 108); g.lineTo(156, 104); g.stroke();
    g.fillStyle = '#191919'; g.fillRect(102, 113, 18, 3); g.fillRect(136, 113, 18, 3);
  }
  g.fillStyle = 'rgba(30,20,20,.8)'; g.fillRect(118, 160, 22, 3);
  // water ripple noise
  for (let i = 0; i < 800; i++) { g.fillStyle = `rgba(255,255,255,${Math.random() * 0.04})`; g.fillRect(Math.random() * W, Math.random() * H, 2, 1); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ------------------------------------------------------------------ prop builders (merged, vertex-colored)
function buildStone() {
  return merge([
    box(1.3, 2.6, 0.7, '#5c5a56', 0, 1.3, 0),
    box(1.0, 0.2, 0.75, '#4a4844', 0, 2.65, 0),
    box(1.6, 0.25, 1.0, '#3f3d3a', 0, 0.12, 0),
  ]);
}
function buildStoneGlyph() {
  // the Maleum's cold glyph lines (glow mesh)
  const L = [];
  for (let k = 0; k < 5; k++) L.push(box(0.8 - (k % 2) * 0.3, 0.04, 0.02, '#cfe3ff', 0, 0.8 + k * 0.32, 0.36));
  return merge(L);
}
function buildBody() {
  return merge([
    box(0.55, 0.3, 1.8, '#6a645c', 0, 0.15, 0),
    box(0.4, 0.26, 0.42, '#57524b', 0, 0.16, 0.95),
    box(0.6, 0.06, 0.12, '#3f3a34', 0, 0.31, 0.3), box(0.6, 0.06, 0.12, '#3f3a34', 0, 0.31, -0.4),
  ]);
}
function buildPyre() {
  return merge([
    box(0.5, 0.4, 1.4, '#2b2724', 0, 0.2, 0, 0, 0.3, 0.15),
    box(0.4, 0.3, 1.1, '#24211f', 0.3, 0.15, -0.2, 0, -0.5, 0),
    box(0.2, 0.2, 0.7, '#3a3530', -0.35, 0.1, 0.3, 0, 0.9, 0),
  ]);
}
function buildBasin() {
  const L = [colored(new THREE.CylinderGeometry(0.62, 0.5, 0.34, 10, 1, true), '#4a3d32')];
  at(L[0], 0, 0.17, 0);
  L.push(at(colored(new THREE.CylinderGeometry(0.64, 0.64, 0.05, 10), '#3a3028'), 0, 0.34, 0));
  L.push(at(colored(new THREE.CylinderGeometry(0.5, 0.5, 0.04, 10), '#3a3028'), 0, 0.02, 0));
  return merge(L);
}
function buildRubble() {
  const L = [];
  for (let i = 0; i < 6; i++) L.push(box(0.6 + (i % 3) * 0.4, 0.3 + (i % 2) * 0.25, 0.5 + (i % 2) * 0.4, i % 2 ? '#505458' : '#5f5a54', (i - 2.5) * 0.45, 0.2 + (i % 3) * 0.18, (i % 2) * 0.4, 0, i * 0.7, (i % 3) * 0.2));
  return merge(L);
}

/** Subway car interior (GDD 4 0:40): one box car, seats, poles, windows, tubes, six dozing passengers. */
function buildSubway(game) {
  const grp = new THREE.Group();
  grp.name = 'subway';
  const shell = new THREE.Mesh(new THREE.BoxGeometry(18, 2.6, 3.0), new THREE.MeshLambertMaterial({ color: '#a8a8a2', side: THREE.BackSide }));
  shell.position.y = 1.3;
  const floor = new THREE.Mesh(new THREE.BoxGeometry(18, 0.1, 3.0), new THREE.MeshLambertMaterial({ color: '#4a4a48' }));
  floor.position.y = 0.05;
  const L = [];
  for (const sz of [1, -1]) {
    L.push(box(16, 0.12, 0.55, '#5f6b74', 0, 0.48, sz * 1.18));
    L.push(box(16, 0.5, 0.1, '#55606a', 0, 0.75, sz * 1.42));
  }
  for (let i = -3; i <= 3; i++) L.push(at(colored(new THREE.CylinderGeometry(0.025, 0.025, 2.5, 6), '#c8c8c2'), i * 2.4, 1.25, 0));
  // six passengers (dozing, heads down)
  const seats = [[-6, 1], [-3.2, -1], [-1.0, 1], [2.2, -1], [4.0, 1], [6.4, -1]];
  for (const [x, s] of seats) {
    const z = s * 1.12;
    L.push(box(0.42, 0.55, 0.3, '#3b3d42', x, 0.82, z));
    L.push(box(0.4, 0.14, 0.5, '#2f3136', x, 0.5, z - s * 0.2));
    L.push(at(colored(new THREE.IcosahedronGeometry(0.13, 1), '#7d736a'), x, 1.15, z - s * 0.08, s * 0.4, 0, 0));
  }
  const fixtures = new THREE.Mesh(merge(L), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
  // windows (one mesh per side with a swappable texture)
  const winMat = new THREE.MeshBasicMaterial({ map: windowTexture('tunnel') });
  const wins = [];
  for (const sz of [1, -1]) {
    const w = new THREE.Mesh(new THREE.PlaneGeometry(15, 0.9), winMat);
    w.position.set(0, 1.55, sz * 1.48); w.rotation.y = sz > 0 ? Math.PI : 0;
    wins.push(w);
  }
  const tubeMat = new THREE.MeshBasicMaterial({ color: '#f2f4ee' });
  const tubes = new THREE.Mesh(new THREE.BoxGeometry(16, 0.05, 0.12), tubeMat);
  tubes.position.set(0, 2.5, 0);
  grp.add(shell, floor, fixtures, tubes, ...wins);
  return { grp, floor, winMat, tubeMat, wins };
}

const CSS = `
.qx{position:absolute;inset:0;pointer-events:none;overflow:hidden}
.qx-bars::before,.qx-bars::after{content:'';position:absolute;left:0;right:0;height:0;background:#050506;transition:height .8s ease}
.qx-bars::before{top:0}.qx-bars::after{bottom:0}
.qx-bars.on::before,.qx-bars.on::after{height:9vh}
.qx-black{position:absolute;inset:0;background:#000;opacity:0}
.qx-flash{position:absolute;inset:0;background:#f2f4f6;opacity:0}
.qx-timer{position:absolute;top:58px;left:50%;transform:translateX(-50%);background:rgba(8,10,16,.82);color:#cfe3ff;padding:5px 16px;font-family:"D2Coding","Consolas",monospace;font-size:17px;border:1px solid #8fa6c8;display:none;letter-spacing:1px}
.qx-timer.on{display:block}
.qx-timer.warn{border-color:#b3261e;color:#e8b0a8}
.qx-skip{position:absolute;right:28px;bottom:calc(9vh + 12px);color:#a39a8c;font-size:13px;opacity:0;transition:opacity .5s}
.qx-skip.on{opacity:.7}
.qx-tut{position:absolute;left:28px;top:42%;background:rgba(14,13,12,.88);border:1px solid #3a342e;border-left:3px solid #9c5a34;padding:10px 16px 12px;min-width:250px;max-width:330px;opacity:0;transform:translateX(-12px);transition:opacity .5s,transform .5s}
.qx-tut.on{opacity:1;transform:none}
.qx-tut .hd{font-size:11px;letter-spacing:3px;color:#8a8174}
.qx-tut .row{display:flex;gap:10px;align-items:center;font-size:16px;margin-top:6px;line-height:1.4;color:#d9d2c6}
.qx-tut .row .key{font-size:13px;padding:2px 8px;white-space:nowrap}
.qx-tut .dots{display:flex;gap:5px;margin-top:8px}
.qx-tut .dots i{width:14px;height:3px;background:#3a342e;display:block}
.qx-tut .dots i.on{background:#9c5a34}
.qx-meter{position:absolute;left:50%;bottom:16vh;transform:translateX(-50%);width:220px;display:none}
.qx-meter.on{display:block}
.qx-meter .lb{font-size:11px;letter-spacing:3px;color:#8a8174;text-align:center;margin-bottom:4px}
.qx-meter .bar{height:4px;background:#1c1a18;border:1px solid #3a342e}
.qx-meter .fill{height:100%;width:0;background:#8a8174;transition:width .15s}
.qx-meter.hot .fill{background:#b3261e}
.qx-credits{position:absolute;left:0;right:0;bottom:0;top:0;display:none;-webkit-mask-image:linear-gradient(transparent,#000 18%,#000 82%,transparent);mask-image:linear-gradient(transparent,#000 18%,#000 82%,transparent)}
.qx-credits.on{display:block}
.qx-credits .roll{position:absolute;left:0;right:0;top:0;text-align:center;color:#d9d2c6;text-shadow:0 2px 8px rgba(0,0,0,.8)}
.qx-credits .c1{font-size:12px;letter-spacing:4px;opacity:.6;margin-top:34px}
.qx-credits .c2{font-size:19px;margin-top:6px}
.qx-credits .big{font-size:30px;letter-spacing:6px;margin-top:14px}
.qx-credits .line{font-family:"Nanum Pen Script","Gaegu",cursive;font-style:italic;color:#d8c8b0;font-size:22px;margin-top:22px}
.qx-cskip{position:absolute;right:26px;bottom:16px;color:#a39a8c;font-size:12px;opacity:.6;display:none}
.qx-cskip.on{display:block}
.qx-shards{position:absolute;inset:0}
.qx-shard{position:absolute;background:rgba(207,227,255,.16);border:1px solid rgba(207,227,255,.6);animation:qxFall .9s ease-in forwards}
@keyframes qxFall{to{transform:translate(var(--dx),110vh) rotate(var(--rot));opacity:0}}
.qx-truth{position:absolute;left:50%;top:42%;transform:translate(-50%,-50%) scaleY(-1);font-family:"Nanum Pen Script","Gaegu",cursive;color:#e0a090;font-size:26px;line-height:1.5;text-align:center;opacity:0;transition:opacity 1s,transform 1.6s ease;text-shadow:0 0 14px rgba(0,0,0,.9)}
.qx-truth.on{opacity:.95;transform:translate(-50%,-50%)}
.qx-flood{position:absolute;inset:0;padding:60px 6vw;font-family:"D2Coding","Consolas",monospace;color:#cfe3ff;font-size:15px;line-height:1.55;overflow:hidden;opacity:.9}
`;

// ------------------------------------------------------------------ Cine
// STORY PACK (docs/OPEN_WORLD.md): this file holds story content only (Cine staging, SCRIPTS, CONTROLLERS). Nothing here runs
// by itself: the quest engine (systems/quests.js) is the only caller, and its storyOn() switch is false in the open-world mode.
export class Cine {
  constructor(game, S) {
    this.game = game;
    this.S = S;
    this.scene = game.scene;
    this.t = 0;
    this.tweens = [];
    this.props = [];
    this.creditsActive = false;
    this.glowTex = glowTexture();
    this.solidMat = patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.glyphMat = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 });
    this.flameMat = new THREE.SpriteMaterial({ map: this.glowTex, color: '#ff7a2a', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    this.geo = {};
    this.rings = [];
    this.flashV = 0; this.blackV = 0; this.blackT = 0; this.blackSpeed = 2;
    this.sub = null; this.debris = null;
    this._dom();
    this.prewarm();
  }

  /**
   * The falling debris has a shader of its own (instanced, with colours, not patched) and starts in full view, in the middle of the prologue: it hangs
   * hidden in the scene from the beginning, so that the warm-up at the title (game.js) draws it once. Changes nothing else; a second call does nothing.
   */
  prewarm() { this._debris(); }

  // ---------------------------------------------------------------- DOM
  _dom() {
    if (typeof document !== 'undefined' && !document.getElementById('qx-style')) {
      const st = document.createElement('style'); st.id = 'qx-style'; st.textContent = CSS; document.head.appendChild(st);
    }
    const root = document.createElement('div');
    root.className = 'qx';
    root.innerHTML = `<div class="qx-flood"></div><div class="qx-shards"></div><div class="qx-truth"></div><div class="qx-bars qx"></div>
      <div class="qx-tut"><div class="hd">몸이 기억하는 것</div><div class="row"><span class="key"></span><span class="tx"></span></div><div class="dots"></div></div>
      <div class="qx-meter"><div class="lb">소리</div><div class="bar"><div class="fill"></div></div></div>
      <div class="qx-timer"></div><div class="qx-skip"><span class="key">E</span> / <span class="key">Esc</span> 넘기기</div>
      <div class="qx-credits"><div class="roll"></div></div><div class="qx-cskip"><span class="key">Esc</span> 넘기기</div>
      <div class="qx-black"></div><div class="qx-flash"></div>`;
    const ui = this.game.ui;
    const anchor = ui.modalLayer && ui.modalLayer.parentNode === ui.root ? ui.modalLayer : ui.fadeEl;
    if (anchor && anchor.parentNode === ui.root) ui.root.insertBefore(root, anchor); else ui.root.appendChild(root);
    const q = (s) => root.querySelector(s);
    this.el = {
      root, flash: q('.qx-flash'), black: q('.qx-black'), bars: q('.qx-bars'), tut: q('.qx-tut'), tutKey: q('.qx-tut .key'), tutTx: q('.qx-tut .tx'), tutDots: q('.qx-tut .dots'),
      meter: q('.qx-meter'), meterFill: q('.qx-meter .fill'), timer: q('.qx-timer'), skip: q('.qx-skip'),
      credits: q('.qx-credits'), roll: q('.qx-credits .roll'), cskip: q('.qx-cskip'), shards: q('.qx-shards'), truth: q('.qx-truth'), flood: q('.qx-flood'),
    };
  }
  bars(on) { this.el.bars.classList.toggle('on', !!on); }
  skipHint(on) { this.el.skip.classList.toggle('on', !!on); }
  timer(text, warn = false) {
    const e = this.el.timer;
    if (!text) { e.classList.remove('on', 'warn'); return; }
    if (e.textContent !== text) e.textContent = text;
    e.classList.add('on'); e.classList.toggle('warn', !!warn);
  }
  flash(v = 0.9) { this.flashV = Math.max(this.flashV, v); }
  /** Blackout overlay: v 0..1 target, sec to get there (0 = instant). */
  blackout(v, sec = 0.8) {
    this.blackT = clamp(v, 0, 1);
    if (sec <= 0) { this.blackV = this.blackT; this.el.black.style.opacity = this.blackV.toFixed(3); }
    this.blackSpeed = sec > 0 ? 1 / sec : 99;
    return sec > 0 ? this.tween(sec, () => {}) : Promise.resolve();
  }
  /** Contextual prompt (combat tutorial). key: label shown in the key box; step/total → progress dots. */
  prompt(key, text, step = -1, total = 0) {
    const T = this.el;
    if (!text) { T.tut.classList.remove('on'); return; }
    T.tutKey.textContent = key || '';
    T.tutKey.style.display = key ? '' : 'none';
    T.tutTx.textContent = text;
    T.tutDots.innerHTML = total ? Array.from({ length: total }, (_, i) => `<i class="${i < step ? 'on' : ''}"></i>`).join('') : '';
    T.tut.classList.add('on');
  }
  meter(v, label) {
    if (v == null) { this.el.meter.classList.remove('on'); return; }
    this.el.meter.classList.add('on');
    this.el.meter.classList.toggle('hot', v > 70);
    this.el.meterFill.style.width = `${clamp(v, 0, 100).toFixed(0)}%`;
    if (label) this.el.meter.querySelector('.lb').textContent = label;
  }

  // ---------------------------------------------------------------- lifecycle
  resetAll() {
    this.tweens = [];
    for (const p of this.props.slice()) this.removeProp(p);
    this.bars(false); this.skipHint(false); this.timer(null); this.prompt(null); this.meter(null);
    this.ringsSet(null); this.creditsStop(); this.subwayShow(false); this.debrisStop();
    this.flashV = 0; this.blackout(0, 0);
    this.el.shards.innerHTML = ''; this.el.flood.innerHTML = ''; this.el.truth.classList.remove('on');
    this._emberRamp = null;
  }
  restoreWorld() { /* no persistent story props: every scene re-spawns what it needs */ }
  onSkip() {
    for (const tw of this.tweens) if (tw.skippable) tw.t = tw.dur;
    if (this.creditsActive) this.creditsStop();
  }

  /** Game-time tween: fn(k 0..1, dt). Resolves when done (or skipped if skippable). */
  tween(dur, fn, skippable = false) {
    return new Promise((res) => { this.tweens.push({ t: 0, dur, fn, res, skippable }); });
  }

  update(dt, playing) {
    const g = this.game;
    this.t += dt;
    if (playing && this.tweens.length) {
      const keep = [];
      for (const tw of this.tweens) {
        tw.t = Math.min(tw.dur, tw.t + dt);
        try { tw.fn(tw.dur > 0 ? tw.t / tw.dur : 1, dt); } catch (e) { console.error('[tween]', e); }
        if (tw.t >= tw.dur) tw.res(); else keep.push(tw);
      }
      this.tweens = keep;
    }
    if (playing) this._updateCredits(dt);
    this._updateProps(dt);
    if (this.rings.length) this._updateRings(dt);
    if (this.debris) this._updateDebris(dt);
    if (this.sub && this.sub.grp.visible) {
      const fl = this.sub.flicker > 0 ? (Math.random() < 0.35 ? 0.15 : 1) : (Math.random() < 0.01 ? 0.5 : 1);
      this.sub.tubeMat.color.setScalar(fl);
      if (this.sub.flicker > 0) this.sub.flicker -= dt;
    }
    if (this.flashV > 0) {
      this.flashV *= Math.exp(-dt * 4);
      if (this.flashV < 0.01) this.flashV = 0;
      this.el.flash.style.opacity = this.flashV.toFixed(3);
    }
    if (this.blackV !== this.blackT) {
      const d = this.blackT - this.blackV, st = this.blackSpeed * Math.max(dt, 0.016);
      this.blackV = Math.abs(d) <= st ? this.blackT : this.blackV + Math.sign(d) * st;
      this.el.black.style.opacity = this.blackV.toFixed(3);
    }
    if (this._emberRamp) {
      const r = this._emberRamp; r.t += dt;
      const u = g.restore?.uniforms?.uEmberGlobal;
      if (u) u.value = Math.max(u.value, Math.min(1, r.t / r.dur));
      if (r.t >= r.dur) this._emberRamp = null;
    }
  }

  /** Ending 불씨: ember colour over the whole island (restore G channel). */
  emberAll(dur = 8) {
    const g = this.game;
    this._emberRamp = { t: 0, dur };
    try { g.restore.wave(-1, 0, 0, 1500, dur, 'G'); } catch (_) { /* ignore */ }
  }

  // ---------------------------------------------------------------- props
  _geoFor(kind) {
    if (this.geo[kind]) return this.geo[kind];
    const B = { stone: buildStone, body: buildBody, pyre: buildPyre, basin: buildBasin, puddle: null, rubble: buildRubble }[kind];
    this.geo[kind] = B ? B() : null;
    return this.geo[kind];
  }
  addProp(kind, pos, opts = {}) {
    const grp = new THREE.Group();
    grp.position.copy(pos);
    if (opts.yaw) grp.rotation.y = opts.yaw;
    const geo = this._geoFor(kind);
    if (geo) { const m = new THREE.Mesh(geo, this.solidMat); m.castShadow = true; m.receiveShadow = true; grp.add(m); }
    const p = { kind, grp, t: 0, hp: 1 };
    if (kind === 'stone') { const gm = new THREE.Mesh(this.geo.stoneGlyph || (this.geo.stoneGlyph = buildStoneGlyph()), this.glyphMat); grp.add(gm); p.glyph = gm; }
    if (kind === 'basin' || kind === 'puddle') {
      const tex = faceTexture(opts.face || (kind === 'basin' ? 'fruit' : 'hasol'));
      const r = kind === 'basin' ? 0.5 : 1.1;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, opacity: kind === 'basin' ? 0.0 : 0.0, depthWrite: false });
      const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 24), mat);
      disc.rotation.x = -Math.PI / 2;
      disc.position.y = kind === 'basin' ? 0.3 : 0.03;
      grp.add(disc);
      if (kind === 'puddle') {
        const water = new THREE.Mesh(new THREE.CircleGeometry(r * 1.25, 24), new THREE.MeshLambertMaterial({ color: '#1d2126', transparent: true, opacity: 0.85 }));
        water.rotation.x = -Math.PI / 2; water.position.y = 0.02;
        grp.add(water);
      }
      p.face = disc; p.faceMat = mat;
    }
    if (kind === 'pyre') { const f = new THREE.Sprite(this.flameMat); f.scale.set(0, 0, 1); f.position.y = 0.7; grp.add(f); p.flame = f; }
    this.scene.add(grp);
    this.props.push(p);
    return p;
  }
  removeProp(p) {
    if (!p) return;
    this.scene.remove(p.grp);
    if (p.faceMat) { p.faceMat.map?.dispose(); p.faceMat.dispose(); p.face.geometry.dispose(); }
    this.props = this.props.filter((x) => x !== p);
  }
  burnProp(p) { if (p && p.flame) { p.burnT = 6; this.game.audio.sfx('corpseBurn', { volume: 0.8 }); } }
  _updateProps(dt) {
    for (const p of this.props) {
      p.t += dt;
      if (p.glyph) { p.glyph.visible = p.hp > 0; this.glyphMat.opacity = 0.5 + Math.sin(this.t * 2.3) * 0.25; }
      if (p.kind === 'stone') { const s = 0.35 + 0.65 * clamp(p.hp, 0, 1); p.grp.scale.set(1, s, 1); }
      if (p.flame && p.burnT > 0) {
        p.burnT -= dt;
        const k = clamp(p.burnT / 6, 0, 1);
        const s = (1.4 + Math.sin(this.t * 17) * 0.2) * Math.min(1, k * 3);
        p.flame.scale.set(s, s * 1.5, 1);
        if (p.burnT <= 0) { p.flame.scale.set(0, 0, 1); p.grp.scale.set(1, 0.35, 1); }
      }
    }
  }

  /** M07 coast work: 3 bodies to carry, 5 corpse heaps to burn (each emits corpse:burn). */
  coastWork(S, rt, addInteract) {
    if (!rt) return;
    const g = this.game, v = rt.ctx.vars;
    v.bodyDone = v.bodyDone || [0, 0, 0];
    v.pyreDone = v.pyreDone || [0, 0, 0, 0, 0];
    const bodies = [[452, 672], [470, 690], [498, 705]];
    const pyres = [[440, 650], [456, 640], [476, 660], [492, 646], [508, 672]];
    bodies.forEach(([x, z], i) => {
      if (v.bodyDone[i]) return;
      const pos = V(x, gy(x, z), z);
      const p = this.addProp('body', pos, { yaw: i * 1.3 });
      rt.props.push(p);
      addInteract({
        pos, radius: 2.6, label: '시신 수습', enabled: () => !v.bodyDone[i] && !rt.done,
        onInteract: async () => {
          v.bodyDone[i] = 1; v.bodies = (v.bodies | 0) + 1;
          this.removeProp(p);
          g.audio.sfx('pickup', { volume: 0.4, pitch: 0.6 });
          await S.say('narrator', [['소금에 절은 잠수부의 몸. 가볍다. 너무 가볍다.'], ['천으로 감싼 몸을 어깨에 진다. 하솔의 어깨가 그 무게를 안다.'], ['누군가의 아버지였을 것이다. 손에 작살 굳은살이 있다.']][i]);
          g.events.emit('quest:search', { village: 'yeommak' });
        },
      });
    });
    pyres.forEach(([x, z], i) => {
      if (v.pyreDone[i]) return;
      const pos = V(x, gy(x, z), z);
      const p = this.addProp('pyre', pos, { yaw: i * 0.9 });
      rt.props.push(p);
      addInteract({
        pos, radius: 2.4, label: '불씨로 태우기', enabled: () => !v.pyreDone[i] && !rt.done,
        onInteract: () => {
          v.pyreDone[i] = 1;
          this.burnProp(p);
          g.events.emit('corpse:burn', { pos: pos.clone(), source: 'quest' });
        },
      });
    });
  }

  // ---------------------------------------------------------------- subway car + debris (prologue / fall)
  subwayShow(on, pos) {
    if (!on) { if (this.sub) this.sub.grp.visible = false; return; }
    if (!this.sub) { this.sub = buildSubway(this.game); this.scene.add(this.sub.grp); this.sub.flicker = 0; }
    this.sub.grp.visible = true;
    if (pos) this.sub.grp.position.copy(pos);
    this.sub.floor.visible = true;
    this.sub.winMat.map = this.sub.tunnelTex || (this.sub.tunnelTex = this.sub.winMat.map);
    this.sub.winMat.needsUpdate = true;
  }
  subwaySky() {
    if (!this.sub) return;
    this.sub.winMat.map = this.sub.skyTex || (this.sub.skyTex = windowTexture('sky'));
    this.sub.winMat.needsUpdate = true;
  }
  /** The debris mesh, made once and hidden: { mesh, items, anchor, on }. */
  _debris() {
    if (!this.debris) {
      const geo = new THREE.BoxGeometry(1, 1, 1);
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ flatShading: true }), 12);
      mesh.frustumCulled = false;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      const kinds = [
        [3.2, 1.2, 1.4, '#7b7e80'], [2.6, 1.0, 1.4, '#6d7072'], [0.8, 1.8, 0.7, '#6a4a44'], [1.6, 0.4, 0.05, '#3f5568'],
        [1.2, 1.8, 0.4, '#6e6a60'], [2.0, 0.8, 1.2, '#7b7e80'], [0.5, 0.5, 0.5, '#5a5a58'], [1.0, 0.1, 2.2, '#8a8a84'],
        [0.7, 1.6, 0.6, '#5d4038'], [1.4, 0.3, 0.05, '#405060'], [2.4, 1.1, 1.3, '#717476'], [0.9, 0.9, 0.9, '#55524c'],
      ];
      const items = kinds.map((k, i) => {
        mesh.setColorAt(i, _col.set(k[3]));
        const a = (i / 12) * Math.PI * 2;
        return { s: V(k[0], k[1], k[2]), off: V(Math.cos(a) * (14 + (i % 4) * 7), (i % 5) * 6 - 12, Math.sin(a) * (14 + (i % 3) * 8)), rot: V(i, i * 0.7, i * 1.3), spin: V(0.4 + (i % 3) * 0.3, 0.2 + (i % 2) * 0.5, 0.3), drift: V((i % 3) - 1, (i % 2 ? 0.6 : -0.4), ((i + 1) % 3) - 1) };
      });
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      mesh.name = 'cine.debris'; mesh.visible = false;
      this.scene.add(mesh);
      this.debris = { mesh, items, anchor: V(), on: false };
    }
    return this.debris;
  }
  debrisStart(anchor) {
    const D = this._debris();
    D.anchor = anchor || D.anchor;
    D.mesh.visible = true;
    D.on = true;
  }
  debrisStop() { if (this.debris) { this.debris.on = false; this.debris.mesh.visible = false; } }
  _updateDebris(dt) {
    const D = this.debris;
    if (!D.on) return;
    const A = D.anchor;
    D.items.forEach((it, i) => {
      it.rot.addScaledVector(it.spin, dt);
      it.off.addScaledVector(it.drift, dt);
      if (it.off.y > 30) it.off.y = -25;
      if (it.off.y < -30) it.off.y = 25;
      _e.set(it.rot.x, it.rot.y, it.rot.z);
      _q.setFromEuler(_e);
      _m.compose(_a.copy(A).add(it.off), _q, it.s);
      D.mesh.setMatrixAt(i, _m);
    });
    D.mesh.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- target rings (fall)
  ringsSet(list) {
    if (!this._ringGeo) {
      this._ringGeo = new THREE.TorusGeometry(1, 0.06, 6, 40);
      this._ringMats = {
        next: new THREE.MeshBasicMaterial({ color: '#cfe3ff', transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }),
        idle: new THREE.MeshBasicMaterial({ color: '#e8eef8', transparent: true, opacity: 0.3, depthWrite: false, side: THREE.DoubleSide }),
      };
    }
    for (const r of this.rings) this.scene.remove(r.mesh);
    this.rings = [];
    if (!list) return;
    for (const d of list) {
      const m = new THREE.Mesh(this._ringGeo, this._ringMats.idle);
      m.position.set(d.x, d.y, d.z);
      m.scale.setScalar(d.r);
      if (d.dir) m.lookAt(d.x + d.dir.x, d.y + d.dir.y, d.z + d.dir.z);
      this.scene.add(m);
      this.rings.push({ mesh: m, d, state: 'idle', pop: 0 });
    }
  }
  ringState(i, state) { const r = this.rings[i]; if (r && r.state !== state) { if (state === 'done') r.pop = 1; r.state = state; } }
  _updateRings(dt) {
    for (const r of this.rings) {
      const m = r.mesh;
      if (r.state === 'done') {
        r.pop = Math.max(0, r.pop - dt * 1.5);
        m.visible = r.pop > 0;
        m.scale.setScalar(r.d.r * (1 + (1 - r.pop) * 0.4));
        continue;
      }
      m.visible = true;
      m.material = r.state === 'next' ? this._ringMats.next : this._ringMats.idle;
      m.rotateZ(dt * 0.3);
    }
  }

  // ---------------------------------------------------------------- fallback overlays (systemUI owns the real ones)
  shatter() {
    const W = this.el.shards;
    W.innerHTML = '';
    for (let i = 0; i < 26; i++) {
      const d = document.createElement('div');
      d.className = 'qx-shard';
      const w = 40 + Math.random() * 120, hh = 30 + Math.random() * 90;
      d.style.left = `${Math.random() * 90}vw`; d.style.top = `${Math.random() * 70}vh`;
      d.style.width = `${w}px`; d.style.height = `${hh}px`;
      d.style.clipPath = 'polygon(0 10%, 100% 0, 80% 100%, 10% 80%)';
      d.style.setProperty('--dx', `${(Math.random() - 0.5) * 40}vw`);
      d.style.setProperty('--rot', `${(Math.random() - 0.5) * 240}deg`);
      d.style.animationDelay = `${Math.random() * 0.25}s`;
      W.appendChild(d);
    }
    setTimeout(() => { W.innerHTML = ''; }, 1500);
  }
  truth(lines) {
    const T = this.el.truth;
    if (!lines) { T.classList.remove('on'); return; }
    T.innerHTML = lines.map((l) => `<div>${l}</div>`).join('');
    void T.offsetWidth;
    T.classList.add('on');
  }
  flood(line, n) {
    const F = this.el.flood;
    if (!line) { F.innerHTML = ''; return; }
    const cur = F.children.length;
    for (let i = cur; i < n; i++) { const d = document.createElement('div'); d.textContent = line; F.appendChild(d); }
  }

  // ---------------------------------------------------------------- credits roll
  creditsStart(name, endingId, dur = 70) {
    const roll = this.el.roll;
    roll.innerHTML = '';
    const add = (cls, text) => { const d = document.createElement('div'); d.className = cls; d.textContent = text; roll.appendChild(d); };
    const E = ENDINGS[endingId] || ENDINGS.return;
    add('big', CREDITS[0][1]);
    add('c1', `결말 · ${E.title}`);
    for (const [a, b] of CREDITS.slice(1)) { if (a) add('c1', a); add('c2', b); }
    const lines = this.game.state.lines || [];
    for (const l of lines.slice(0, 6)) add('line', `${l.who} — "${l.text}"`);
    add('c1', '그리고');
    add('c2', name || '이름 없는 낙과');
    add('line', E.last);
    this.el.credits.classList.add('on');
    this.el.cskip.classList.add('on');
    this.creditsActive = true;
    this._cr = { t: 0, dur };
  }
  creditsStop() {
    this.creditsActive = false;
    this._cr = null;
    this.el.credits.classList.remove('on');
    this.el.cskip.classList.remove('on');
  }
  _updateCredits(dt) {
    const C = this._cr;
    if (!C) return;
    C.t += dt;
    const H = this.el.credits.clientHeight || 600, R = this.el.roll.scrollHeight || 1400;
    const y = H - (H + R) * Math.min(1, C.t / (C.dur - 2));
    this.el.roll.style.transform = `translateY(${y.toFixed(1)}px)`;
    if (C.t >= C.dur) this.creditsStop();
  }
}

// ------------------------------------------------------------------ shot helpers
function npcV(S, id) { const p = S.npcPos(id); return V(p.x, p.y, p.z); }
function standY(S, x, z) {
  const t = gy(x, z);
  return Math.max(t, S.game.physics.groundAt(x, z, t + 1.5, 0.6).y);
}
function standPlayer(S, x, z, faceX, faceZ) {
  const p = S.game.player;
  p.teleport(x, standY(S, x, z), z, Math.atan2(faceX - x, faceZ - z));
  p.lock('cutscene');
}
function twoShot(S, a, b, dist = 6, hgt = 1.9) {
  const mid = a.clone().add(b).multiplyScalar(0.5);
  const d = b.clone().sub(a); d.y = 0;
  if (d.lengthSq() < 1e-4) d.set(1, 0, 0);
  d.normalize();
  const from = mid.clone().add(V(-d.z * dist, hgt, d.x * dist));
  from.y = Math.max(from.y, gy(from.x, from.z) + 1.4);
  S.game.rig.playShot({ from, look: mid.clone().add(V(0, 1.2, 0)), duration: 1.4, hold: true });
}
function shot(S, from, look, duration = 2, extra = {}) { S.game.rig.playShot({ from, look, duration, hold: true, ...extra }); }
async function waitFor(S, cond, max = 120, step = 0.1) {
  let t = 0;
  while (t < max) {
    try { if (cond()) return true; } catch (_) { /* ignore */ }
    if (S._skip) return false;
    await S.wait(step); t += step;
  }
  return false;
}
function setSky(S, hour) { try { S.game.sky?.setTime?.(hour); } catch (_) { /* ignore */ } }
function hasEnemies(g) { return typeof g.sys.enemies?.spawn === 'function'; }
// enemies are pooled: a freed corpse is reused (new id, alive again) by unrelated world spawns.
// Remember the id each object had when the story spawned it, and treat a changed id / freed slot as gone.
const SPAWN_IDS = new WeakMap();
function tagSpawn(e) { if (e && typeof e === 'object') SPAWN_IDS.set(e, e.id); return e; }
function ownSpawn(e) {
  if (!e || e.inUse === false) return false;
  if (!SPAWN_IDS.has(e)) tagSpawn(e);
  return SPAWN_IDS.get(e) === e.id;
}
function aliveOf(list) { return list.filter((e) => ownSpawn(e) && e.alive !== false && !(e.hp <= 0)); }
function playerName(g) { return g.sys.stats?.displayName?.() || g.state.name || '낙과'; }
function keptCount(g) { return g.sys.stats?.keptCount?.() ?? undefined; }

// ------------------------------------------------------------------ SCRIPTS
export const SCRIPTS = {
  // 1화 0:40 — the last train (GDD 4). Black, an announcement that stretches, flickering tubes, six dozing passengers.
  async prologue(S) {
    const g = S.game, C = S.cine, p = g.player;
    const CAR = V(-180, 900, 210);
    const end = S.cut({ skippable: true });
    try {
      C.blackout(1, 0);
      setSky(S, 0.78);
      C.subwayShow(true, CAR);
      p.teleport(CAR.x + 4, CAR.y + 0.1, CAR.z, -Math.PI / 2);
      p.lock('intro');
      g.audio.sfx('stationAnnounce', { volume: 0.9 });
      g.ui.subtitle('이번 역은…', 2.4);
      await S.wait(2.4);
      g.ui.subtitle('이번 역으으은…', 2.2);
      g.audio.sfx('subwayChime', { volume: 0.6, pitch: 0.7 });
      shot(S, V(CAR.x + 7.5, CAR.y + 1.6, CAR.z + 0.9), V(CAR.x - 4, CAR.y + 1.1, CAR.z - 0.4), 7, { fromEnd: V(CAR.x + 6.5, CAR.y + 1.5, CAR.z + 0.6) });
      await C.blackout(0, 1.6);
      g.ui.subtitle('0시 47분. 2호선 막차.', 3);
      await S.wait(3);
      g.ui.subtitle('객차 안에 여섯 사람. 다들 졸고 있다. 누군가의 이어폰에서 노래가 샌다.', 3.6);
      await S.wait(3.6);
      C.sub.flicker = 2.2;
      g.audio.sfx('glassCrack', { volume: 0.5, pitch: 0.6 });
      g.ui.subtitle('열차가 터널 한가운데서 멈춘다. 형광등이 숨을 쉰다.', 3);
      await S.wait(2.6);
      C.subwaySky();
      g.ui.subtitle('창밖이 잿빛이다. 터널이 아니라 하늘이다.', 3);
      await S.wait(2.8);
      g.rig.shake(0.3, 1.2);
      C.flash(0.4);
      C.sub.floor.visible = false;
      g.ui.subtitle('바닥이 사라진다.', 2);
      await S.wait(1.4);
    } finally {
      S.clearSkip();
      end();
    }
  },

  // 1화 1:30–3:10 — falling with the landing-correction membrane (wingboard glide), debris and three target rings.
  async fallControl(S, ctx) {
    const g = S.game, C = S.cine, p = g.player;
    const start = V(-170, 900, 200), land = V(SPOT.landing.x, 0, SPOT.landing.z);
    const rings = [0.25, 0.5, 0.75].map((k, i) => {
      const x = start.x + (land.x - start.x) * k + (i === 1 ? 18 : -10), z = start.z + (land.z - start.z) * k + (i === 1 ? -12 : 8);
      return { x, z, y: 900 - 560 * k, r: 16, dir: V(land.x - start.x, -480, land.z - start.z).normalize() };
    });
    C.subwayShow(false);
    p.unlock();
    p.teleport(start.x, start.y, start.z, Math.atan2(land.x - start.x, land.z - start.z));
    p.vel.set(Math.sin(p.yaw) * 10, -6, Math.cos(p.yaw) * 10);
    p.iframe = 999;
    p.startGlide(true);
    C.debrisStart(p.pos);
    C.ringsSet(rings);
    C.ringState(0, 'next');
    g.audio.sfx('maleumChime', { volume: 1 });
    S.maleum(['[안내] 낙하 상태를 감지하였습니다. 착지 보정을 준비합니다.']).catch(() => {});
    C.prompt('', '보정 막이 펼쳐졌다. 이동으로 기울여 흰 고리를 지난다. 실패해도 떨어진다.', 0, 3);
    const v = ctx.vars;
    v.rings = 0;
    let idx = 0, T = 0, screamed = false;
    const prev = p.pos.clone();
    try {
      while (T < 100) {
        await S.wait(0.05); T += 0.05;
        C.debris.anchor = p.pos;
        if (p.state !== 'glide' && p.pos.y - gy(p.pos.x, p.pos.z) > 30) p.startGlide(true);
        const r = rings[idx];
        if (r) {
          const dSeg = segDist(prev, p.pos, r);
          if (dSeg < r.r) { C.ringState(idx, 'done'); v.rings++; idx++; C.ringState(idx, 'next'); C.prompt('', '흰 고리를 지났다.', idx, 3); g.audio.sfx('ui', { volume: 0.4, pitch: 0.6 }); }
          else if (p.pos.y < r.y - 40) { C.ringState(idx, 'done'); idx++; C.ringState(idx, 'next'); }
        }
        prev.copy(p.pos);
        if (!screamed && T > 12) { screamed = true; g.ui.subtitle('(멀리서 누군가 비명을 지른다. 바람이 그 소리를 찢어 간다.)', 3.2); }
        if (T > 20 && T < 20.1) g.ui.subtitle('(섬 한가운데 거대한 구멍. 그 위를 시체 고래 한 마리가 천천히 돈다.)', 4);
        if (p.pos.y - gy(p.pos.x, p.pos.z) < 40) break;
      }
    } finally {
      C.prompt(null);
      C.ringsSet(null);
    }
    C.flash(1);
    g.hitstop?.(500);
    await S.maleum(['[안내] 착지 보정을 적용합니다.', '[안내] 보정 비용은 추후 정산됩니다.']);
    C.debrisStop();
    p.teleport(land.x, undefined, land.z, -0.76);
    p.iframe = 1.2;
    p.safe.copy(p.pos);
    setSky(S, 7.2);
    await S.wait(0.6);
  },

  // 2화 — 이도하 처리 (GDD 15.2): blackout and sound only.
  async dohaProcessed(S) {
    const g = S.game, C = S.cine;
    const end = S.cut({});
    try {
      S.musicDuck(true);
      await C.blackout(1, 0.8);
      g.ui.subtitle('이도하: 봐. 여기. 창 모서리를 길게 누르면 숨은 메뉴가 나와.', 3.4);
      await S.wait(3.2);
      g.ui.subtitle('이도하: …나왔다. 관리자 설정. 거봐, 게임이라니까.', 3);
      await S.wait(2.8);
      g.audio.sfx('maleumChime', { volume: 1.2, pitch: 0.5 });
      if (typeof g.maleum?.say === 'function') g.maleum.say('tamper');
      else await S.maleum(['[경고] 비정상 접근을 감지하였습니다.', '[경고] 처리 대상으로 분류합니다.']);
      await S.wait(1.6);
      g.ui.subtitle('이도하: 잠깐. 이거 왜 안 닫혀. 야, 이거 왜—', 2.4);
      await S.wait(2);
      g.audio.sfx('stampThud', { volume: 1.6 });
      g.rig.shake(0.2, 0.3);
      g.ui.subtitle('', 0.01);
      await S.wait(2.4);
      g.sys.dialog?.voice?.paper?.(1.2);
      await S.wait(1.2);
      await S.maleum(['[안내] 처리가 완료되었습니다.', '[안내] 선별을 계속합니다.']);
      g.setFlag('doha.processed', true);
      g.sys.npcs?.get?.('doha')?.setVisible?.(false);
      await S.wait(1);
      await C.blackout(0, 1.8);
      await S.say('jihan', ['…아무것도 못 봤어요.', '아무것도.']);
      await S.say('minkyu', ['일곱에서 여섯.', '…계산이 쉬워졌네요. 그런 말 하면 안 되는데.']);
    } finally {
      S.musicDuck(false);
      end();
    }
  },

  // 2화 끝 — 접목 (GDD 17 M03).
  async graft(S) {
    const g = S.game, C = S.cine;
    const end = S.cut({});
    try {
      await S.big(CHAPTERS[2].cliff);
      C.flash(0.9);
      await C.blackout(1, 1.2);
      g.ui.subtitle('몸이 접힌다. 누군가의 몸 안으로, 소매처럼.', 3.2);
      await S.wait(3.2);
      g.ui.subtitle('짠 냄새. 파도. 그리고 내 것이 아닌 심장 소리.', 3.2);
      await S.wait(3);
      g.setFlag('graft.done', true);
      const P = SPOT.wakePuddle;
      g.player.teleport(P.x - 1.6, undefined, P.z - 1.2, Math.atan2(1.6, 1.2));
      g.player.safe.copy(g.player.pos);
      setSky(S, 6.4);
    } finally { end(); }
  },

  // 3화 — 물웅덩이에 비친 남의 얼굴 (GDD 17 M04).
  async wakeHasol(S, ctx) {
    const g = S.game, C = S.cine, p = g.player;
    const P = SPOT.wakePuddle;
    const end = S.cut({});
    const pos = V(P.x, standY(S, P.x, P.z), P.z);
    const puddle = C.addProp('puddle', pos, { face: 'hasol' });
    try {
      C.blackout(1, 0);
      standPlayer(S, P.x - 1.3, P.z - 1.0, P.x, P.z);
      shot(S, pos.clone().add(V(-0.6, 2.2, -0.5)), pos.clone().add(V(0, 0, 0)), 3);
      await C.blackout(0, 2.4);
      await C.tween(1.6, (k) => { puddle.faceMat.opacity = k * 0.95; });
      await S.say('narrator', ['소금물 웅덩이. 비친 얼굴은 당신의 얼굴이 아니다.', '스물두 살쯤 된 청년. 젖은 머리, 눈썹 위의 오래된 흉터.']);
      await S.wait(0.6);
      await S.whisper('…내 몸에서 나가.');
      await S.say('narrator', ['목소리는 귀가 아니라 갈비뼈 안쪽에서 들린다.']);
      await S.maleum(['[안내] 접목이 완료되었습니다.', '[안내] 귀하의 상태는 \'양호\'입니다.']);
      await S.whisper('…양호 같은 소리 하네.');
      ctx.setFlag('hasol.awake', true);
    } finally {
      C.removeProp(puddle);
      end();
    }
  },

  // 3화 — 첫 숙성, 이름 글자 시그니처 (GDD 18.1).
  async firstRipen(S, ctx) {
    const g = S.game, C = S.cine, p = g.player;
    const W = SPOT.binulWell;
    // idempotent: a save taken after the first ripen (autosave in the modal, demo-end save) must not replay
    // it on load (free essence top-up + a second forced memory cost). The runner then completes M06.
    if (g.flag('ripen.firstDone')) return;
    g.events.emit('weather:clear', { reason: 'firstRipen' });
    // rain stops for the first ripen: weather.force(type|null) is A10's API (set() kept as an old fallback)
    try { const Wt = g.sys.weather; if (typeof Wt?.force === 'function') { Wt.force('clear'); setTimeout(() => { try { if (Wt._forced === 'clear') Wt.force(null); } catch (_) { /* ignore */ } }, 180000); } else Wt?.set?.('clear'); } catch (_) { /* ignore */ }
    p.lock('ripen');
    await S.maleum(['[안내] 축하합니다, 낙과 님. 숙성이 가능합니다.', '[안내] 정산 비용: 기억 1건.', '[안내] 선택하십시오.']);
    g.setFlag('hasol.firstRipen', true); // this scene speaks the whisper itself
    const st = g.state, stats = g.sys.stats;
    let res = null;
    if (typeof stats?.ripen === 'function') {
      const need = stats.need?.() ?? 100;
      if ((st.essence || 0) < need) stats.addEssence?.(need - (st.essence || 0), 'story');
      let done = null;
      const offR = g.events.on?.('stats:ripen', (e) => { done = { kind: e?.nameLetter ? 'name' : 'other', e }; });
      const offF = g.events.on?.('stats:refuse', () => { done = { kind: 'refuse' }; });
      p.unlock();
      stats.ripen({ story: true, first: true });
      let seen = false;
      await waitFor(S, () => { if (g.ui.modalOpen) seen = true; return done || (seen && !g.ui.modalOpen); }, 240, 0.1);
      if (typeof offR === 'function') offR();
      if (typeof offF === 'function') offF();
      p.lock('ripen');
      res = done || { kind: 'refuse' };
    } else {
      // fallback: a minimal two-click ripen with the name letter among six offers
      const letters = st.origin?.nameLetters || Array.from(st.name || '정다온');
      const li = Math.min(1, letters.length - 1);
      const opts = [`이름 글자 '${letters[li]}'`, '엄마가 "밥은?" 하고 묻던 목소리', '2호선 노선도', '비 오는 날 아스팔트 냄새', '최대 체력 4', '보류한다'];
      const r = await S.choose('maleum', '[안내] 정산 항목을 선택하십시오.', opts, { voice: 'maleum' });
      if (r === 5) res = { kind: 'refuse' };
      else {
        if (r === 0) { st.origin.burnedLetters = [...(st.origin.burnedLetters || []), li]; st.memories['name.' + li] = 'burned'; g.events.emit('name:change', { name: letters.filter((_, i) => !st.origin.burnedLetters.includes(i)).join('') }); }
        else if (r === 4) st.hp.maxPenalty = (st.hp.maxPenalty || 0) + 4;
        else st.memories[['mom_voice', 'line2_map', 'rain_asphalt'][r - 1]] = 'burned';
        st.ripen = (st.ripen || 1) + 1;
        g.events.emit('stats:ripen', { level: st.ripen, nameLetter: r === 0 });
        res = { kind: r === 0 ? 'name' : 'other' };
      }
    }
    g.setFlag('ripen.firstDone', true);
    await S.wait(0.8);
    await S.whisper(res.kind === 'name' ? RIPEN_WHISPER.name : res.kind === 'other' ? RIPEN_WHISPER.other : RIPEN_WHISPER.refuse);
    const end = S.cut({ bars: false });
    try {
      const wp = V(W.x, standY(S, W.x, W.z), W.z);
      standPlayer(S, W.x - 1.4, W.z - 0.4, W.x, W.z);
      shot(S, wp.clone().add(V(-0.4, 2.6, -0.2)), wp.clone().add(V(0, -0.5, 0)), 2.6);
      await S.say('narrator', ['일어나 우물을 들여다본다. 낯선 청년의 얼굴 위에 상태창이 겹친다.']);
      await S.maleum(CHAPTERS[3].cliff.slice(0, 2));
      const U = g.sys.systemUI;
      if (typeof U?.flickerHp === 'function') U.flickerHp(-17, 200);
      else g.ui.toast('체력 112 / 130', '', 200);
      await S.wait(1.2);
      await S.maleum(CHAPTERS[3].cliff.slice(2));
      await C.blackout(1, 1.4);
      g.ui.showBanner('제3화 끝', '', 3);
      await S.wait(3.2);
      if (ctx.demo()) {
        g.events.emit('demo:end', {});
        const Sc = g.sys.screens;
        const demoFn = Sc?.showDemoEnd || Sc?.demoEnd;
        if (typeof demoFn === 'function') { demoFn.call(Sc); await waitFor(S, () => !g.ui.modalOpen, 600, 0.25); }
        else await S.letter({ ...STORY_LETTERS.demo });
      }
      await C.blackout(0, 1.6);
    } finally { end(); }
  },

  // 4화 — 작황표 첫 공개, 필수 할당 시작 (GDD 16.4, 16.6).
  async rankReveal(S) {
    const g = S.game;
    g.audio.sfx('maleumChime', { volume: 1 });
    try { g.sys.ranking?.reveal?.(); } catch (e) { console.error('[ranking]', e); }
    await S.maleum(['[안내] 작황표가 공개되었습니다.', '[안내] 1위: 탁민규. 숙성 9.', '[안내] 현재 귀하: 4위. (4명 중)']);
    g.setFlag('rank.revealed', true);
    g.setFlag('quota.on', true);
    try { const D = g.sys.daily; (D?.begin || D?.start)?.call(D); } catch (e) { console.error('[daily]', e); }
    await S.maleum(['[안내] 금일부터 필수 할당이 발급됩니다.', '[안내] 할당 미달 시 처리됩니다.']);
    await S.whisper('…숫자로 세지 마. 엄마가 생선 셀 때처럼.');
  },

  // 4화 끝 — 늘봄 처치 직후 해안에 색이 돌아온다 (수확 파스텔 R 채널).
  async coastHarvest(S) {
    const g = S.game;
    const end = S.cut({});
    try {
      // M09's choice step already called bosses.choose(); only repeat it if that did not land
      if (!g.flag('boss.neulbom.choice')) { try { g.sys.bosses?.choose?.('neulbom', g.flag('neulbom.kill') ? 'end' : 'sleep'); } catch (_) { /* ignore */ } }
      shot(S, V(400, 40, 610), V(470, 6, 690), 7, { fromEnd: V(380, 70, 580) });
      // bosses.onBossDefeated already ran the pastel R wave and the 'boss.harvest' notice when it owns the fight
      if (!g.flag('boss.neulbom.dead')) {
        try { g.restore.wave(1, SPOT.saltFlat.x, SPOT.saltFlat.z, 420, 6, 'R'); } catch (_) { /* ignore */ }
        if (typeof g.maleum?.say === 'function') g.maleum.say('boss.harvest');
        else await S.maleum(['[안내] 위협 해소. 지역 정화를 개시합니다.']);
      }
      await S.say('narrator', ['갯벌 위로 색이 번진다. 분홍, 하늘색, 연두.', '너무 오랜만에 보는 색이라 눈이 아프다.']);
      await S.say('jaehee', ['곱구나.', '…너무 곱다.']);
      await S.whisper('…예쁘다. 이상하게, 무서워.');
      await S.big(CHAPTERS[4].cliff);
    } finally { end(); }
  },

  // 7화 — 잠긴 어머니, 대화로만 해결 (1차 빌드 고정). 눈알새가 처음으로 따라오지 못한다.
  async drownedMotherTalk(S, ctx) {
    const g = S.game, C = S.cine;
    const end = S.cut({});
    const M = SPOT.drownedShrine;
    try {
      g.setFlag('nunalsae.lost', true);
      g.sys.npcs?.toriSay?.('[경고] 관측 신호 약화.');
      shot(S, V(M.x + 12, gy(M.x, M.z) + 4, M.z + 14), V(M.x, gy(M.x, M.z) + 3, M.z), 3);
      await S.say('narrator', ['수몰된 왕버섯 아래, 물 위로 커다란 손 하나가 떠 있다. 손은 무언가를 안고 있다.']);
      const sp = { name: '잠긴 어머니', color: '#4f5c60', pitch: 82, formant: 0.8 };
      await S.say('mother', ['누가 왔니.', '…젖은 손이 아니구나. 마른 손이야.'], sp);
      let calm = 0;
      const r1 = await S.choose('mother', '나는 무엇을 안고 있니.', ['당신이 놓지 못한 아이', '거둬진 신의 껍데기', { text: '아무것도 안고 있지 않습니다', lie: true }], sp);
      if (r1 === 0) { calm++; await S.say('mother', ['…그래. 아이야. 이름은 잊었어. 무게는 안 잊었어.'], sp); }
      else await S.say('mother', ['그런 말은 마른 사람들이 하는 말이야.'], sp);
      const r2 = await S.choose('mother', '왜 아직도 물 밑에 있니.', ['놓으면 둘 다 떠오를 테니까', '마름이 그렇게 정했으니까', '모르겠습니다'], sp);
      if (r2 === 0) { calm++; await S.say('mother', ['떠오르면, 아이가 거둬질 거야. 위에는 장부가 있어.'], sp); }
      else if (r2 === 2) { calm++; await S.say('mother', ['정직하구나. 정직한 손은 오랜만이야.'], sp); }
      else await S.say('mother', ['정한 건 나야. 내가 놓지 않기로 했어.'], sp);
      const r3 = await S.choose('mother', '나는 이제 어떻게 하면 되니.', ['놓아도 됩니다. 장부는 제가 태우겠습니다.', { text: '계속 안고 계세요. 그게 안전합니다.', lie: true }], sp);
      if (r3 === 0) calm++;
      await S.say('narrator', calm >= 2
        ? ['큰 손이 천천히 열린다. 물 위로 아무것도 떠오르지 않는다.', '그게 위로였다. 아이는 이미 오래전에 물이 되어 있었다.']
        : ['큰 손이 조금 열렸다가, 다시 닫힌다. 그래도 물이 한결 맑아진다.']);
      await S.say('mother', calm >= 2 ? ['고맙구나. 마른 손으로 와 줘서.', '…위로 가거든, 그 장부에 불을 붙여 다오.'] : ['…다음에 또 와. 그땐 손을 적셔서.'], sp);
      g.setFlag('mother.calm', calm >= 2);
      await S.say('iryeong', ['어머니가 숨을 쉬셨다.', '이 대화는 마름의 장부에 남지 않는다. 물 밑까지는 새가 못 온다.']);
    } finally {
      end();
      await S.wait(0.4).catch(() => {});
      g.setFlag('nunalsae.lost', false);
      C.flash(0.15);
    }
  },

  // 9화 본편 시그니처 — 소금 대야 (GDD 18.2).
  async basinReveal(S, ctx) {
    const g = S.game, C = S.cine, U = g.sys.systemUI;
    const ok = npcV(S, 'okbun');
    const bpos = V(ok.x + 1.2, standY(S, ok.x + 1.2, ok.z + 1.0), ok.z + 1.0);
    const end = S.cut({});
    const basin = C.addProp('basin', bpos, { face: 'fruit' });
    const divers = [];
    try {
      standPlayer(S, bpos.x - 1.4, bpos.z - 0.9, bpos.x, bpos.z);
      twoShot(S, g.player.pos.clone(), ok, 5.5, 1.7);
      await S.say('okbun', ['하솔이 어릴 때, 열이 나면 여기 비춰 봤단다.', '물은 거짓말을 안 해.']);
      shot(S, bpos.clone().add(V(-0.3, 1.8, -0.2)), bpos.clone().add(V(0, 0.3, 0)), 2.4);
      await S.wait(1.6);
      await C.tween(1.4, (k) => { basin.faceMat.opacity = k; });
      await S.say('narrator', ['비친 얼굴은 하솔이 아니다. 과피처럼 번들거리는 피부, 금 간 눈.', '그 뒤에 그림자가 둘 서 있다.']);
      // the status window shakes, repeats, then floods with "it was an illusion" (GDD 18.2)
      for (let i = 0; i < 2; i++) { await S.maleum(["[안내] 귀하의 상태는 '양호'입니다."]); g.audio.sfx('maleumChime', { volume: 1, pitch: 1 - i * 0.15 }); }
      if (typeof U?.flood === 'function') {
        try { await Promise.race([U.flood('basin.illusion', { count: 42, last: 'basin.dontlook' }), S.wait(14)]); } catch (_) { /* ignore */ }
        S.musicDuck(true);
        await S.wait(2.4);
      } else {
        for (const n of [5, 10, 40]) { C.flood('[안내] 방금 보신 것은 착시입니다.', n); g.audio.sfx('maleumChime', { volume: 1, pitch: 0.8 - n * 0.01 }); await S.wait(1.4); }
        S.musicDuck(true);
        await S.wait(1.4);
        C.flood(null);
        C.flood('[통지] 보지 마.', 1);
        await S.wait(2.2);
        C.flood(null);
      }
      if (typeof U?.crackHUD === 'function') { try { await Promise.race([U.crackHUD(), S.wait(3)]); } catch (_) { /* ignore */ } }
      else { C.shatter(); g.audio.sfx('glassCrack', { volume: 1.2 }); await S.wait(1); }
      try { U?.clearFlood?.(); } catch (_) { /* ignore */ }
      g.audio.sfx('splash', { volume: 0.5 });
      if (typeof U?.showTrueStatus === 'function') { try { await Promise.race([U.showTrueStatus({ basin: true }), S.wait(6)]); } catch (_) { /* ignore */ } }
      else {
        const st = g.state;
        const hasolPct = Math.max(4, 100 - Math.round((st.sugar || 0) * 0.9) - (st.ripen || 1) * 2);
        C.truth([`당도 ${Math.round(st.sugar || 0)}`, `하솔 잔존 ${hasolPct}%`, `되감김 ${st.ledger?.deaths | 0}회`]);
        await S.wait(4.5);
        C.truth(null);
      }
      g.setFlag('truth.seen', true);
      // the camera tears up over the roof: the "purified" coast is pastel, rescued divers stand smiling, still
      try { g.restore.wave(1, SPOT.yeommak.x, SPOT.yeommak.z, 560, 5, 'R'); } catch (_) { /* ignore */ }
      const spots = [[612, 690], [622, 716], [660, 724], [672, 690], [596, 706]];
      spots.forEach(([x, z], i) => { const id = `diver${i}`; divers.push(id); ctx.spawnNpc({ id, name: '잠수부', kind: 'harvested', x, z, color: ['#ffd27a', '#ffb3a7', '#b8e07a', '#a8d8ff', '#f7c6e0'][i], talk: false, wander: 0, yaw: Math.atan2(bpos.x - x, bpos.z - z) }); g.sys.npcs?.get?.(id)?.stay?.(true); });
      g.events.emit('story:silence', { on: true, wind: true });
      shot(S, bpos.clone().add(V(0, 3, 0)), bpos.clone(), 6, { fromEnd: bpos.clone().add(V(-40, 90, -60)), lookEnd: V(SPOT.yeommak.x + 20, 0, SPOT.yeommak.z + 10) });
      await S.wait(3.5);
      ctx.stage(3);
      g.audio.sfx('maleumChime', { volume: 1, pitch: 0.5 });
      if (typeof g.maleum?.say === 'function') { g.maleum.say('basin.rate', { p: 87 }); await S.wait(2.4); }
      else await S.maleum(['[수확] 수확률 87%. 양호.']);
      await S.wait(2.6);
      twoShot(S, g.player.pos.clone(), ok, 4.2, 1.6);
      await S.say('narrator', ['옥분이 당신의 손을, 아들의 손을 잡는다.']);
      await S.say('okbun', ['아직 따뜻하구나.', '그럼 아직 안 늦은 거다.']);
      await S.wait(0.8);
      await S.whisper('…우리, 이거 끝내자.');
      g.setFlag('ch9.basin', true);
      g.setFlag('beacons.shown', true);
      g.events.emit('story:basin', {});
    } finally {
      C.removeProp(basin);
      S.musicDuck(false);
      end();
    }
  },

  // 9화 끝 — 끝불 오두막에서 깊은목으로. 봉화를 함께 올린 원주민들이 테두리까지 배웅한다.
  async descent(S, ctx) {
    const g = S.game, C = S.cine;
    // a save taken mid-script (descend autosaves on landing) must not replay the farewell in the void
    if (ctx?.resumed && (g.interior?.abyss || g.flag('abyss.b1') || g.sys.abyss?.zone)) return;
    const H = SPOT.emberHut;
    const end = S.cut({});
    try {
      const lit = [1, 2, 3, 4, 5].filter((n) => g.flag('beacon.' + n + '.native'));
      const who = [...new Set(lit.map((n) => BELL_SPOTS[n].native))];
      if (g.flag('q.M15') === 'done' && !g.flag('taken.seolah')) who.push('seolah');
      standPlayer(S, H.x, H.z - 10, 0, 0);
      who.forEach((id, i) => { ctx.spawnNpc({ id, x: H.x - 4 + i * 2.4, z: H.z - 6 }); g.sys.npcs?.get?.(id)?.setPos?.(H.x - 4 + i * 2.4, undefined, H.z - 6); });
      shot(S, V(H.x + 6, gy(H.x, H.z) + 3, H.z - 2), V(H.x, gy(H.x, H.z) + 1.4, H.z - 8), 2);
      if (!who.length) await S.say('narrator', ['아무도 배웅하지 않는다. 테두리의 바람만 분다.']);
      const BYE = {
        okbun: ['둘 다 돌아와라. 밥 해 놓는다.'], jaehee: ['맥이 둘 다 뛰는 동안은 괜찮다.'], soemal: ['쇠가 부러지면 다시 두드리면 된다. 사람도.'],
        iryeong: ['물이 아래까지 따라간다. 손을 적셔 둬라.'], seolah: ['라면 한 봉지 남겨 둘게. 국물은 네 거야.'],
      };
      for (const id of who) await S.say(id, BYE[id] || ['…']);
      await S.whisper('…가자. 아래로.');
      await C.blackout(1, 1.2);
    } finally { end(); }
    g.setFlag('abyss.open', true);
    const A = g.sys.abyss;
    let entered = false;
    // abyss.descend(k) takes a 0-based floor (0 = B1); enterFloor(k) is the instant variant
    for (const fn of ['descend', 'enterFloor', 'enter', 'start']) {
      if (typeof A?.[fn] === 'function') {
        try { await Promise.race([Promise.resolve(A[fn](0)), S.wait(6)]); entered = true; } catch (e) { if (e && e.abort) throw e; console.error('[abyss]', e); }
        break;
      }
    }
    if (!entered) {
      // no abyss system: tell the floors in the dark (B1 빛을 먹는 층, B2 말 없는 층)
      g.ui.subtitle('목구멍으로 떨어진다. 망토가 펼쳐지고, 120 m의 갱도가 지나간다.', 3.4);
      await S.wait(3.4);
      g.ui.subtitle('B1. 등불을 켜면 무언가가 깨어난다. 끄고 걷는다. 이끼만 길을 안다.', 3.6);
      g.setFlag('abyss.b1', true);
      await S.wait(3.6);
      g.ui.subtitle('B2. 말 없는 층. 발소리 하나에 천장의 고치가 흔들린다.', 3.6);
      g.setFlag('abyss.b2', true);
      await S.wait(3.6);
      g.setFlag('abyss.b3', true);
    }
    await C.blackout(0, 1.4);
  },

  // 10화 — B3 잔향의 층: 끝나지 않는 2호선 승강장. 막차에 타면 함정, 반대편 선로로 걸으면 진행 (GDD 14.4).
  async platform(S) {
    const g = S.game, C = S.cine;
    const A = g.sys.abyss;
    if (typeof A?.platform === 'function') {
      try { await A.platform(); } catch (e) { console.error('[abyss platform]', e); }
      if (g.flag('abyss.b3.cleared')) return;
    } else if (A && typeof A.enterFloor === 'function') {
      // abyss.js plays B3 live (train, boarding, refusal): wait until the player walks past the last train
      await waitFor(S, () => g.flag('b3.refused') || g.flag('b3.self') || g.flag('abyss.b3.cleared') || g.flag('abyss.b4'), 1e9, 0.5);
      g.setFlag('abyss.b3.cleared', true);
      return;
    }
    const end = S.cut({});
    try {
      const burned = (g.sys.stats?.memories?.() || []).filter((m) => m.status === 'burned' && m.kind !== 'name').map((m) => m.label);
      const lineBroken = g.flag('mem.line2_map');
      const station = lineBroken ? '■■■' : '시청';
      await S.say('narrator', ['형광등. 노란 안전선. 끝나지 않는 2호선 승강장.', `역 이름판: ${station}. 다음 역: ${station}.`]);
      if (burned.length) await S.say('narrator', [`승강장에 물건이 놓여 있다. 당신이 판 것들이다.`, burned.slice(0, 3).map((b) => `'${b}'`).join(', ') + '.']);
      for (let i = 1; i <= 5; i++) { g.ui.subtitle(`(${i}번째. 이번 역은 ${station}. ${station}.)`, 1.6); g.audio.sfx('subwayChime', { volume: 0.4, pitch: 1 - i * 0.05 }); await S.wait(1.6); }
      if ((g.state.ledger?.echo?.yunchae | 0) >= 3 || g.flag('party.fourth') === 'yunchae') await S.whisper('…윤채가 그랬어. 타지 말라고.');
      let boarded = 0;
      for (;;) {
        if (boarded >= 2) await S.whisper('…또 타면, 이번엔 안 돌아와.');
        g.audio.sfx('stationAnnounce', { volume: 0.8 });
        await S.say('narrator', ['여섯 번째. 막차가 들어온다. 문이 열린다. 안은 따뜻하고, 밝다.']);
        const r = await S.choose('narrator', '막차의 문이 열려 있다.', [{ text: '막차에 탄다', lie: false }, '반대편 선로로 걸어간다']);
        if (r === 1) break;
        await S.say('narrator', ['문이 닫힌다. 좌석이 푹신하다. 창밖으로 익숙한 역들이 지나간다.', '집 앞 정류장. 첫차. 현관문. 비밀번호를 누른다.']);
        S.maleum(['[안내] 귀가를 환영합니다.']).catch(() => {});
        if (typeof g.sys.stats?.addSugar === 'function') g.sys.stats.addSugar(20, 'lastTrain'); else g.state.sugar = Math.min(100, (g.state.sugar || 0) + 20);
        boarded++;
        if ((g.state.sugar || 0) >= 100) { await S.wait(0.5); await waitFor(S, () => !S._ending, 900, 0.25); }
        await C.blackout(1, 0.8);
        await S.maleum(['[수확] …다시.']);
        await C.blackout(0, 1.2);
        await S.say('narrator', ['형광등. 노란 안전선. 같은 승강장이다.']);
      }
      await S.say('narrator', ['선로로 내려선다. 막차가 등 뒤에서 떠난다. 반대편 어둠 속으로 걷는다.']);
      g.setFlag('abyss.b3.cleared', true);
    } finally { end(); }
  },

  // 10화 — 원래 세계의 나와 대면 (말이 없음).
  async selfMeet(S, ctx) {
    const g = S.game;
    if (g.sys.abyss && typeof g.sys.abyss.enterFloor === 'function') {
      // abyss.js stages the meeting itself ('abyss:self', flag b3.self)
      await waitFor(S, () => g.flag('b3.self') || g.flag('abyss.b4'), 1e9, 0.5);
      g.setFlag('self.met', true);
      return;
    }
    const end = S.cut({});
    const pp = g.player.pos.clone();
    const f = V(pp.x + Math.sin(g.player.yaw) * 4, pp.y, pp.z + Math.cos(g.player.yaw) * 4);
    try {
      ctx.spawnNpc({ id: 'self', name: g.state.origin?.name || g.state.name || '나', kind: 'fallen', x: f.x, z: f.z, y: f.y, acc: ['coat', 'badge'], talk: false, wander: 0 });
      g.sys.npcs?.get?.('self')?.lookAt?.(pp);
      twoShot(S, pp, f, 4.5, 1.6);
      await S.say('narrator', ['선로 끝에 누군가 서 있다. 낯익은 패딩, 낯익은 사원증 끈.', '당신이다. 떨어지기 전의 당신. 아무 말도 하지 않는다.']);
      await S.wait(1.2);
      const r = await S.choose('narrator', '그 얼굴이 당신을 본다.', ['고개를 끄덕인다', '손을 내민다', '지나간다']);
      await S.say('narrator', [['그도 고개를 끄덕인다. 그리고 막차 쪽으로 돌아선다.'], ['손이 닿기 전에 그는 흐려진다. 손바닥에 지하철 손잡이의 온기만 남는다.'], ['어깨가 스친다. 차갑지 않다. 그게 더 아프다.']][r]);
      await S.whisper('…너 원래 이렇게 생겼구나.');
      g.setFlag('self.met', true);
    } finally {
      g.sys.npcs?.despawn?.('self');
      end();
    }
  },

  // 10화 — 뿌리 이후, 하솔과의 마지막 대화와 엔딩 선택 (GDD 19).
  async hasolFinal(S) {
    const g = S.game, C = S.cine;
    if (g.flag('ending.done')) return; // 끝을 본 바로 뒤(의뢰가 닫히기 전 2초)에 끈 기록: 마지막 대화를 되풀이하지 않는다
    const end = S.cut({});
    let pick = 'return';
    try {
      S.musicDuck(true);
      await C.blackout(0.6, 1.6);
      await S.say('narrator', ['흰 창들이 바닥으로 무너진다. 장부가 젖은 종이처럼 녹는다.', '조용하다. 머릿속의 목소리만 남는다.']);
      await S.say('hasol', ['…끝났어.', '아니, 끝내야 해. 아직 하나 남았어.', '이 몸. 내 몸. 우리 몸.']);
      const kept = keptCount(g);
      if (kept != null) await S.say('hasol', [kept >= 8 ? '너 많이 남겼네. 이름도, 사람도.' : kept >= 4 ? '많이 팔았어. 그래도 아직 남은 게 있어.' : '거의 다 팔았구나. …괜찮아. 내가 기억해.']);
      const opts = endingOptions(g.state, kept);
      const avail = opts.filter((o) => o.ok);
      const r = await S.choose('hasol', '…어떻게 할래.', opts.map((o) => (o.ok ? o.title : { text: `${o.title} (닫힘: ${o.why})`, disabled: true })));
      pick = (opts[r] && opts[r].ok ? opts[r] : avail[0] || opts[0]).id;
    } finally {
      S.musicDuck(false);
      end();
    }
    await S.run('ending_' + pick, null);
  },

  ending_return: (S) => runEnding(S, 'return'),
  ending_together: (S) => runEnding(S, 'together'),
  ending_usurp: (S) => runEnding(S, 'usurp'),
  ending_ember: (S) => runEnding(S, 'ember'),
  ending_harvest: (S) => runEnding(S, 'harvest'),
};

const ENDING_SCENES = {
  async return(S) {
    const g = S.game;
    await S.say('hasol', ['…진짜로.', '고마워. 그리고 미안해. 네 것도 아닌 몸으로 그렇게 아팠잖아.']);
    await S.say('narrator', ['손끝부터 가벼워진다. 숨이 다른 사람의 리듬으로 바뀐다.', '마지막으로 남은 기억 하나가 다른 사람의 꿈 쪽으로 흘러간다.']);
    const kept = keptCount(g) ?? 0;
    if (kept >= 8) { g.audio.sfx('rain', { volume: 0.6 }); await S.say('narrator', ['(빗소리. 아주 먼 곳의, 서울의 빗소리.)']); }
    await S.say('morae', ['…오빠.', '오빠 맞아. 이번엔 진짜 오빠야.']);
    await S.letter({ ...STORY_LETTERS.returned });
  },
  async together(S) {
    await S.say('hasol', ['…그럼 같이 늙자.', '대신 아침은 내가 먼저 일어나. 바다는 내 거니까.']);
    await S.say('okbun', ['밥 두 공기.', '…한 입으로 먹어도 두 사람 몫이다.']);
    await S.letter({ ...STORY_LETTERS.together });
  },
  async usurp(S) {
    const g = S.game;
    await S.say('hasol', ['…너, 그 얼굴 뭐야.', '하지 마. 그건 마름이 하는 짓이야. 하지—']);
    await S.say('narrator', ['목소리가 끊긴다. 갈비뼈 안쪽이 조용해진다. 아주, 달다.']);
    g.audio.sfx('maleumChime', { volume: 1.2, pitch: 1 });
    await S.maleum(['[안내] 관리 권한이 이전되었습니다.', '[안내] 새 수확기를 개시합니다.']);
  },
  async ember(S) {
    const g = S.game, C = S.cine;
    await S.say('hasol', ['…불 붙여.', '우리가 피운 불로. 다섯 군데 다 봤잖아.']);
    g.audio.sfx('fireCrackle', { volume: 1.2 });
    C.emberAll(9);
    g.setFlag('status.closed', true);
    await S.say('narrator', ['뿌리가 안쪽부터 붉게 갈라진다. 상태창이 마지막으로 한 번 열리고, 닫힌다.']);
    await S.maleum(['[안내] …관측 대상 없음.']);
    await S.wait(1.6);
    await S.letter({ ...STORY_LETTERS.ember });
    await S.say('narrator', ['하솔의 집. 옥분이 소금국을 퍼 놓았다. 모래가 숟가락 두 개를 놓는다.', '섬의 풀이, 처음으로 씨를 맺는다.']);
  },
  async harvest(S) {
    const g = S.game, C = S.cine;
    await C.blackout(1, 0.4);
    await S.maleum(['[수확] 숙성 완료.', '[수확] 수확.']);
    try { g.sys.ranking?.markHarvested?.(); } catch (_) { /* ignore */ }
    g.ui.subtitle(`작황표 · ${playerName(g)} · 수확 완료`, 4);
    await S.wait(4);
  },
};

async function runEnding(S, id) {
  const g = S.game, C = S.cine;
  if (g.flag('ending.' + id) && g.flag('ending.done')) return;
  const E = ENDINGS[id] || ENDINGS.return;
  const end = S.cut({});
  const fog = g.sky?.extraFogColor;
  try {
    setSky(S, E.hour);
    if (g.sky) g.sky.extraFogColor = new THREE.Color(E.sky);
    await ENDING_SCENES[id](S);
    g.state.ending = id;
    g.setFlag('ending.' + id, true);
    g.events.emit('ending', { id });
    await C.blackout(0.75, 1.5);
    C.creditsStart(playerName(g), id, 70);
    S.skippable = false;
    while (C.creditsActive) await S.wait(0.25);
    S.clearSkip();
    if (id === 'usurp') {
      // a new 낙과 is greeted in your name (GDD 19 찬탈)
      await C.blackout(1, 0.6);
      await S.maleum([`[안내] 환영합니다, 낙과 님. — ${playerName(g)}`]);
      await S.wait(2);
    }
    g.setFlag('ending.done', true);
  } finally {
    if (g.sky) g.sky.extraFogColor = fog || null;
    end();
  }
  if (id === 'harvest') {
    // restart from the last hearth backup, sugar 85 (GDD 16.5)
    const R = g.sys.regression, RS = g.sys.restSites;
    // '마지막 화덕' backup first (restSites reloads the state, which aborts this script), then regression's soft restart
    let restored = false;
    try { restored = !!RS?.restoreHearthBackup?.(); } catch (e) { console.error('[harvest backup]', e); }
    if (restored) return;
    const soft = R?.harvestRestore || R?._softRestart;
    if (typeof soft === 'function') { try { await soft.call(R); } catch (e) { console.error('[harvest]', e); } }
    else {
      g.setFlag('ending.done', false);
      g.state.ending = null;
      if (typeof g.sys.stats?.addSugar === 'function') g.sys.stats.addSugar(85 - (g.state.sugar || 0), 'harvestRestore'); else g.state.sugar = 85;
      const site = g.sys.restSites?.lastSite?.();
      const p = site?.pos || site || { x: SPOT.firstLamp.x, z: SPOT.firstLamp.z };
      g.player.revive?.(p.x, undefined, p.z, 0);
    }
  } else {
    // the finale runs inside B4 — come back outdoors before waking at okbun's house
    try {
      if (g.sys.abyss?.leave) g.sys.abyss.leave();
      else if (g.interior) g.exitInterior?.();
    } catch (e) { console.error('[ending leave]', e); if (g.interior) g.exitInterior?.(); }
    const Y = SPOT.okbunHouse;
    g.player.teleport(Y.x - 3, undefined, Y.z - 3, 0.6);
    g.rig?.snap?.(g.player);
    // 마지막 쉼터도 지상으로: 끝난 뒤 처음 쓰러지면 심연 바닥에서 깨어났다
    const RS = g.sys.restSites, last = RS?.lastSite?.();
    if (g.state.rest && (!last || last.interior != null)) { RS?.discover?.('yeommak'); g.state.rest.last = 'yeommak'; }
    if (g.state.rest) g.state.rest.homed = true; // restSites._initRest: 옛 기록만 옮긴다
  }
  await C.blackout(0, 2);
  if (g.mode === 'play') g.save();
}

function segDist(a, b, c) {
  const abx = b.x - a.x, aby = b.y - a.y, abz = b.z - a.z;
  const l2 = abx * abx + aby * aby + abz * abz;
  let t = l2 > 1e-6 ? ((c.x - a.x) * abx + (c.y - a.y) * aby + (c.z - a.z) * abz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a.x + abx * t - c.x, a.y + aby * t - c.y, a.z + abz * t - c.z);
}

// ------------------------------------------------------------------ CONTROLLERS
const TRIAL_SECONDS = 540;
const STONES = [[-314, 318], [-286, 322], [-300, 348]];

export const CONTROLLERS = {
  // 1화 5:30–8:00 — contextual prompts: light → roll → heavy (one 쭉정이), then three and a parry (GDD 4).
  combatTutorial(S, ctx) {
    const g = S.game, C = S.cine, p = g.player, v = ctx.vars;
    const E = g.sys.enemies;
    const real = hasEnemies(g);
    const steps = [
      { id: 'light', key: keyOf(g, 'attackL', '좌클릭'), text: '약공격. 짧게 끊어 친다.' },
      { id: 'roll', key: keyOf(g, 'dodge', 'Space'), text: '구르기. 할퀴기가 오기 직전에.' },
      { id: 'heavy', key: keyOf(g, 'attackH', '우클릭'), text: '강공격. 누르고 있으면 힘을 모으고, 떼면 내려친다. 끝까지 모으면 저절로 나간다.' },
      { id: 'parry', key: keyOf(g, 'guard', 'F'), text: '튕겨내기. 흰 섬광이 번쩍이는 순간 누른다.' },
    ];
    // parry step: it must not hold the player forever. Each extra chaff is one more try; after PARRY_HINT_AT tries the hint
    // gets plainer, after PARRY_PASS_AT the step passes. A block or a just dodge also counts as having read the blow.
    const PARRY_HINT_AT = 3, PARRY_PASS_AT = 5;
    v.tut = v.tut || 0; v.phase = v.phase || 'one'; v.parryTries = v.parryTries || 0;
    let spawned = [], cool = 0, parried = false, saidGroup = false, deadT = 0;
    const read = (line) => { if (v.tut === 3 && !v.parried) { v.parried = 1; C.prompt(steps[3].key, line, 4, 4); } };
    // the weapon skill is named once, for the weapon in hand (the swap hint only shows on a weapon change)
    const tellSkill = () => {
      if (v.skillTold) return;
      const sk = p.skill || p.weapon?.skill;
      if (!sk) return;
      v.skillTold = 1;
      g.ui.subtitle?.(`무기 기술 '${sk.name}': ${keyOf(g, 'guard', 'F')}를 누른 채 ${keyOf(g, 'attackH', '우클릭')}, 또는 ${keyOf(g, 'weaponSkill', 'Z')}. 한 번 쓰면 잠시 기다려야 한다.`, 6);
    };
    const show = () => {
      const s = steps[Math.min(v.tut, 3)];
      const phaseText = v.phase === 'one' ? '쭉정이 하나를' : '쭉정이 셋을';
      v.tutText = `${phaseText} 상대한다 · ${s.text}`;
      C.prompt(s.key, s.text, v.tut, 4);
    };
    const spawnAt = (n) => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = p.yaw + (i - (n - 1) / 2) * 0.7;
        const x = p.pos.x + Math.sin(a) * 7, z = p.pos.z + Math.cos(a) * 7;
        const e = ctx.enemy('chaff', x, z, { emerge: true, tutorial: true, aggro: true });
        if (e) out.push(e);
      }
      return out;
    };
    const advanceTo = (k) => { if (v.tut < k) { v.tut = k; show(); g.audio.sfx('ui', { volume: 0.3, pitch: 0.7 }); } };
    const start = async () => {
      await S.maleum(['[안내] 위협 개체: 쭉정이. 등급: 하품.', '[안내] 회피를 권장합니다.']).catch(() => {});
    };
    // enemies (A3): pause world spawns during the tutorial and keep elites away for chapter 1 (the new save starts at night)
    g.setFlag('enemies.off', true);
    g.setFlag('enemies.noElite', true);
    show();
    if (v.phase === 'one' && !v.spawnedOne) { v.spawnedOne = 1; spawned = spawnAt(1); start(); }
    else if (v.phase === 'group') spawned = spawnAt(3);
    else if (v.phase === 'one') spawned = spawnAt(1);
    const finish = () => {
      if (v.tutDone) return;
      v.tutDone = 1;
      C.prompt(null);
      g.setFlag('enemies.off', false);
      S.maleum(['[안내] 선별 대상 정리 완료.', '[안내] 위협 개체는 휴식 시 다시 자랍니다.']).catch(() => {});
    };
    return {
      on: {
        'player:attack': (e) => { if (e?.kind === 'light' && v.tut === 0) advanceTo(1); else if ((e?.kind === 'heavy' || e?.kind === 'skill') && v.tut === 2) { advanceTo(3); tellSkill(); } },
        'player:dodge': () => { if (v.tut === 1) advanceTo(2); },
        'player:parry': () => {
          if (!parried) { parried = true; g.hitstop?.(60, 0.3, 0.9); }
          read(`튕겨냈다. 균형이 무너지면 ${keyOf(g, 'interact', 'E')}로 마무리 일격을 넣는다.`);
        },
        'player:block': () => read('막아냈다. 조금만 더 늦게, 닿기 직전에 누르면 튕겨낸다.'),
        'player:justdodge': () => read('아슬아슬하게 피했다. 다음 한 방이 세게 들어간다.'),
        'player:exhausted': () => { g.ui.subtitle('숨이 찬다. 기력이 다 떨어지면 아무것도 못 한다.', 2.6); },
        'player:revive': () => { spawned = []; cool = 1; },
        'enemy:dead': () => {
          if (v.phase === 'one' && !v.firstKill) {
            v.firstKill = 1;
            if (!real) ctx.essence(12);
            S.maleum(['[안내] 첫 수확을 축하합니다. 진액 +12.']).catch(() => {});
          }
        },
      },
      update(dt) {
        if (v.tutDone) return;
        cool -= dt;
        if (!real) {
          // no enemy system: the prompts still teach the body; the parry is counted on a guard press
          if (v.tut >= 3 && g.input.pressed('guard')) { v.parried = 1; finish(); }
          return;
        }
        const alive = aliveOf(spawned);
        if (v.phase === 'one') {
          if (alive.length === 0 && spawned.length && cool <= 0) {
            if (!v.firstKill) { spawned = spawnAt(1); cool = 2; return; }
            v.phase = 'group'; advanceTo(Math.max(v.tut, 3)); cool = 2.4;
            if (!saidGroup) { saidGroup = true; S.say('jihan', ['또 와요. 셋.', '…저거 땅에서 나와요. 사람처럼 생긴 게.']).catch(() => {}); }
            spawned = [];
          } else if (!spawned.length && cool <= 0) { spawned = spawnAt(1); cool = 2; }
        } else if (v.phase === 'group') {
          if (!spawned.length && cool <= 0) { spawned = spawnAt(3); cool = 2; show(); }
          else if (spawned.length && alive.length === 0) {
            deadT += dt;
            if (deadT > 0.8) {
              if (!v.parried && v.tut >= 3 && v.parryTries < PARRY_PASS_AT) {
                v.parryTries++;
                spawned = spawnAt(1); deadT = 0;
                C.prompt(steps[3].key, v.parryTries >= PARRY_HINT_AT
                  ? `적이 팔을 치켜들면 기다린다. 흰 섬광이 번쩍일 때 한 번만 짧게 누른다. 누르고 있으면 막기가 된다. (${v.parryTries}/${PARRY_PASS_AT})`
                  : '하나 더. 이번엔 튕겨낸다.', 3, 4);
                return;
              }
              if (!v.parried && v.tut >= 3) g.ui.subtitle?.('튕겨내기는 싸우면서 익혀도 된다. 막기와 구르기로도 버틸 수 있다.', 4);
              finish();
            }
          }
        }
      },
      dispose() { C.prompt(null); g.setFlag('enemies.off', false); },
    };
  },

  // 2화 — 선별 과제: 해 질 녘까지 9분, 정산석 3기 방어. 노병태 업기 / 강보름 병 나누기 / 윤채 끌어내기 (GDD 15.2).
  quotaTrial(S, ctx) {
    const g = S.game, C = S.cine, p = g.player, v = ctx.vars;
    const real = hasEnemies(g);
    const total = real ? TRIAL_SECONDS : 60;
    v.left = v.left ?? total;
    v.stones = v.stones || [1, 1, 1];
    v.waveT = v.waveT ?? 6;
    const props = STONES.map(([x, z], i) => { const pr = C.addProp('stone', V(x, gy(x, z), z)); pr.hp = v.stones[i]; return pr; });
    const spawned = [];
    const interacts = [];
    const add = (o) => { const it = g.addInteractable(o); interacts.push(it); return it; };
    let carry = false, warned = {}, yunT = -1, boreumHurt = false, dohaSaid = false, lostSaid = 0, skyT = 0;
    const mates = ['jihan', 'minkyu', 'byeongtae', 'boreum', 'yunchae'];
    try { for (const id of mates) { const n = g.sys.npcs?.get?.(id); if (n) g.sys.bosses?.registerMate?.({ id, name: n.name, pos: n.pos }); } } catch (_) { /* ignore */ }
    setSky(S, 10 + (1 - v.left / total) * 9);
    // 노병태: carry him to the gate lamp
    add({
      pos: () => g.sys.npcs?.get?.('byeongtae')?.pos || V(-296, 0, 326), radius: 2.6, priority: 0.8,
      label: () => (carry ? '' : '노병태 업기'), enabled: () => !carry && !g.flag('help.byeongtae'),
      onInteract: () => {
        carry = true;
        p.mods.moveMul = 0.6;
        g.sys.npcs?.get?.('byeongtae')?.follow?.(true);
        S.say('byeongtae', ['허, 이 늙은이를…', '흰 등 있는 데까지만 부탁하오. 문 앞까지만.']).catch(() => {});
      },
    });
    // 강보름: she runs out of water
    add({
      pos: () => g.sys.npcs?.get?.('boreum')?.pos || V(-312, 0, 330), radius: 2.6, priority: 0.8,
      label: '소금물 병 나누기', enabled: () => boreumHurt && !g.flag('help.boreum'),
      onInteract: async () => {
        const it = g.state.items;
        if (!it || (it.flask | 0) <= 0) { g.ui.toast('남은 소금물 병이 없다', '', 2400); return; }
        it.flask--;
        g.events.emit('items:flask', { n: it.flask });
        g.setFlag('help.boreum', true);
        await S.say('boreum', ['…고마워요. 이거 방송이면 좋은 장면인데.', '아니다. 방송 아니어도 좋은 장면이에요.']);
      },
    });
    // 윤채: trapped under collapsing wreck
    let rubble = null;
    add({
      pos: () => V(-262, gy(-262, 358), 358), radius: 3, priority: 0.8,
      label: '잔해 들어 올리기', enabled: () => yunT > 0 && !g.flag('help.yunchae'),
      onInteract: async () => {
        g.setFlag('help.yunchae', true);
        yunT = -1;
        if (rubble) { C.removeProp(rubble); rubble = null; }
        g.rig.shake(0.15, 0.3);
        await S.say('yunchae', ['…끌어내 줬어요. 저를.', '등불, 안 놓쳤어요. 봐요.']);
      },
    });
    const dropCarry = () => { if (!carry) return; carry = false; p.mods.moveMul = 1; g.sys.npcs?.get?.('byeongtae')?.follow?.(false); };
    return {
      on: {
        'player:attack': () => { if (carry) { dropCarry(); g.ui.subtitle('노병태를 내려놓는다. 업고는 싸울 수 없다.', 2.4); } },
        'player:death': () => { dropCarry(); },
      },
      update(dt) {
        if (v.trialDone) return;
        if (g.ui.modalOpen) return;
        v.left -= dt;
        const k = 1 - v.left / total;
        skyT += dt;
        if (skyT > 1) { skyT = 0; setSky(S, 10 + k * 9); }
        // waves: 쭉정이 rise right beside the stones
        if (real) {
          v.waveT -= dt;
          if (v.waveT <= 0 && aliveOf(spawned).length < 7) {
            v.waveT = 22 + Math.random() * 8;
            const n = 2 + Math.min(3, Math.floor(k * 4));
            for (let i = 0; i < n; i++) {
              const si = Math.floor(Math.random() * 3);
              if (!v.stones[si]) continue;
              const [sx, sz] = STONES[si], a = Math.random() * Math.PI * 2;
              const e = ctx.enemy(k > 0.6 && i === 0 ? 'unripe' : 'chaff', sx + Math.cos(a) * 1.6, sz + Math.sin(a) * 1.6, { emerge: true, target: V(sx, 0, sz) });
              if (e) spawned.push(tagSpawn(e));
            }
          }
          for (let i = spawned.length - 1; i >= 0; i--) if (!aliveOf([spawned[i]]).length) spawned.splice(i, 1);
          for (let si = 0; si < 3; si++) {
            if (v.stones[si] <= 0) continue;
            const [sx, sz] = STONES[si];
            let near = 0;
            for (const e of spawned) if (e.pos && Math.hypot(e.pos.x - sx, e.pos.z - sz) < 2.4) near++;
            if (near) {
              v.stones[si] = Math.max(0, v.stones[si] - near * dt / 26);
              props[si].hp = v.stones[si];
              if (!warned[si] && v.stones[si] < 0.6) { warned[si] = 1; S.maleum([`[경고] 정산석 ${si + 1} 손상.`]).catch(() => {}); }
              if (v.stones[si] <= 0) { g.audio.sfx('glassCrack', { volume: 0.9, pitch: 0.7 }); S.maleum([`[안내] 정산석 ${si + 1} 소실.`]).catch(() => {}); }
            }
          }
        }
        // helps
        if (carry) {
          if (Math.hypot(p.pos.x - SPOT.gateLamp.x, p.pos.z - SPOT.gateLamp.z) < 6) {
            dropCarry();
            g.setFlag('help.byeongtae', true);
            g.setFlag('trait.carried', true);
            S.say('byeongtae', ['다 왔구려. 등이 따뜻하오, 젊은이.', '…택배는 받는 사람 앞까지 가야 끝나는 거요. 고맙소.']).catch(() => {});
          }
        }
        if (!boreumHurt && v.left < total - 110) { boreumHurt = true; S.say('boreum', ['저기요, 병 좀…', '아까 하나 남은 거 깨졌어요. 목이 너무 말라요.']).catch(() => {}); }
        if (yunT < 0 && !g.flag('help.yunchae') && !v.yunTried && v.left < total * 0.45) {
          v.yunTried = 1; yunT = 40;
          rubble = C.addProp('rubble', V(-262, gy(-262, 358), 358));
          g.rig.shake(0.25, 0.6);
          g.audio.sfx('hitMetal', { volume: 1, pitch: 0.5 });
          S.say('yunchae', ['객차가 무너졌어요. 다리가 껴서…', '누구 있어요. 등불 보이면 와 주세요.']).catch(() => {});
        }
        if (yunT > 0) { yunT -= dt; if (yunT <= 0 && rubble) { C.removeProp(rubble); rubble = null; g.ui.subtitle('윤채가 혼자 기어 나온다. 다리를 끌면서.', 3); } }
        if (!dohaSaid && v.left < total * 0.3) { dohaSaid = true; g.ui.subtitle('이도하: 창 좌표가 밀려 있어. 저기만 누르면 다 끝나.', 3.4); }
        const alive = v.stones.filter((s) => s > 0).length;
        v.trialText = `해 질 때까지 정산석을 지킨다 · ${fmtTime(v.left)} · 정산석 ${alive}/3`;
        C.timer(`해 질 녘까지 ${fmtTime(v.left)}`, v.left < 60);
        if (alive === 0) {
          // everything lost: the trial is re-run (the player can lose; GDD 2 이고깽 회피 ③)
          if (lostSaid++ === 0) S.maleum(['[안내] 정산석 전량 소실.', '[안내] 선별을 재시행합니다.']).catch(() => {});
          v.left = total; v.stones = [1, 1, 1]; for (let i = 0; i < 3; i++) props[i].hp = 1;
          warned = {};
          try { g.sys.enemies?.despawnAll?.(); } catch (_) { /* ignore */ }
          spawned.length = 0;
          return;
        }
        if (v.left <= 0) {
          v.trialDone = 1;
          C.timer(null);
          dropCarry();
          setSky(S, 19.1);
          for (let i = 0; i < 3; i++) g.events.emit('trial:stone', { i, ok: v.stones[i] > 0 });
          try { g.sys.enemies?.despawnAll?.(); } catch (_) { /* ignore */ }
          S.maleum(['[안내] 해가 졌습니다. 선별 과제를 종료합니다.', `[안내] 정산석 ${alive}기 보존.`]).catch(() => {});
        }
      },
      dispose() {
        C.timer(null);
        for (const pr of props) C.removeProp(pr);
        if (rubble) C.removeProp(rubble);
        for (const it of interacts) g.removeInteractable(it);
        if (carry) { p.mods.moveMul = 1; g.sys.npcs?.get?.('byeongtae')?.follow?.(false); }
        try { for (const id of mates) g.sys.bosses?.unregisterMate?.({ id }); } catch (_) { /* ignore */ }
      },
    };
  },

  // Boss gate: start the boss when the player is inside its arena; stand-in fight when no boss system exists.
  boss(S, ctx) {
    const g = S.game, v = ctx.vars;
    const B = ctx.step?.boss || {};
    const bosses = g.sys.bosses;
    let started = false, fb = null, fbT = 0, mates = false, outT = 0;
    // The fight closes the fog wall at once, so it starts only when the player is well inside the ring, by the same measure as bosses._gates().
    // Started from outside, the wall shut him out for good. In the air he has not arrived yet: he could glide out over the wall again.
    const inside = (x, z, r) => {
      const p = g.player;
      return Math.hypot(p.pos.x - x, p.pos.z - z) < (r || 30) - BOSS_COMMON.triggerInset && p.state !== 'glide' && p.state !== 'air';
    };
    const inArena = () => {
      // bosses.arenaOf(id) → {x, y?, z, r} is the live arena (B4 sits inside the abyss at abyss.arena(3))
      let A = null;
      try { A = bosses?.arenaOf?.(B.id) || null; } catch (_) { A = null; }
      if (A && Number.isFinite(A.x) && Number.isFinite(A.z)) {
        if (B.interior && !g.physics?.interior) return false;
        return inside(A.x, A.z, A.r || B.r) && (!Number.isFinite(A.y) || Math.abs(g.player.pos.y - A.y) < 40);
      }
      if (B.interior) return !!g.physics?.interior && S._abyssFloor() >= B.interior;
      return inside(B.x, B.z, B.r);
    };
    // the trial's mates stand in the ring with him: the scale weighs them too
    const joinMates = () => {
      if (B.id !== 'scale' || mates) return;
      mates = true;
      try { for (const id of ['jihan', 'minkyu', g.flag('party.fourth') || 'yunchae']) { const n = g.sys.npcs?.get?.(id); if (n) bosses.registerMate?.({ id, name: n.name, pos: n.pos }); } } catch (_) { /* ignore */ }
    };
    try { bosses?.open?.(B.id); } catch (_) { /* ignore */ }
    if (bosses?.isDead?.(B.id)) { setTimeout(() => ctx.advance(), 0); }
    return {
      // bosses._gates() watches the same line and is sometimes a step earlier: the fight is the same then
      on: { 'player:revive': () => { started = false; }, 'boss:start': (e) => { if (e?.id === B.id) { started = true; v.bossTried = 1; joinMates(); } } },
      update(dt) {
        if (B.interior && !g.sys.abyss && !g.physics?.interior) {
          // no abyss interior: fight at the throat's rim
          if (!v.bossPlaced) { v.bossPlaced = 1; g.player.teleport(B.x + 12, undefined, B.z + 190, Math.PI); }
        }
        const near = B.interior && !g.sys.abyss ? true : inArena();
        if (typeof bosses?.start === 'function') {
          if (near && !bosses.active && !started && !bosses.isDead?.(B.id)) {
            joinMates();
            try { bosses.start(B.id, { short: !!v.bossTried }); } catch (e) { console.error('[boss start]', e); }
            started = true; v.bossTried = 1;
          }
          if (started && !bosses.active && !near) started = false;
          // Out over the closed wall after all (glided, thrown): he can neither reach the boss nor get back in. The fight ends and starts anew inside.
          const A = bosses.active?.bossId === B.id && bosses.active.fighting !== false && g.player.state !== 'dead' ? bosses.arenaOf?.(B.id) : null;
          outT = A && Math.hypot(g.player.pos.x - A.x, g.player.pos.z - A.z) > A.r + 1.2 ? outT + dt : 0;
          if (outT > 1) { outT = 0; bosses.abort?.('left'); }
          return;
        }
        // fallback: stand-in enemies
        if (!near) return;
        if (!fb) {
          fb = [];
          for (let i = 0; i < (B.count || 2); i++) {
            const a = (i / (B.count || 2)) * Math.PI * 2;
            const e = ctx.enemy(B.stand || 'shell', B.x + Math.cos(a) * 6, B.z + Math.sin(a) * 6, { elite: true, boss: B.id });
            if (e) fb.push(e);
          }
          if (!fb.length) fb = null;
          S.maleum(['[경고] 위협 개체 접근.']).catch(() => {});
          fbT = 0;
          if (fb) return;
        }
        fbT += dt;
        if ((fb && !aliveOf(fb).length) || (!fb && fbT > 3)) {
          if (!v.fbDone) { v.fbDone = 1; g.setFlag('boss.' + B.id, true); g.events.emit('boss:dead', { id: B.id, fallback: true }); }
        }
      },
      dispose() {},
    };
  },

  // 5화 — 광부 둘을 갱도 끝까지 호위 (GDD 17 M11). 광부가 쓰러지면 처음부터.
  mineEscort(S, ctx) {
    const g = S.game, C = S.cine, p = g.player, v = ctx.vars;
    // along the 갱도 수레길 road stamp (heightfield 'mineRoad': basin y35 → shaft pit y120, every leg under ~30°)
    const path = [[560, -206], [596, -212], [628, -232], [662, -242], [696, -232], [711, -218], [710, -196], [704, -176]];
    const ids = ['miner_dol', 'miner_sut'];
    const names = ['돌이', '숯이'];
    v.wp = Math.min(v.wp | 0, path.length - 1);
    v.mhp = v.mhp || [1, 1];
    let walk = [null, null], spawned = [], ambushed = {}, restartT = 0;
    const place = (i, k) => { const [x, z] = path[k]; const hd = g.sys.npcs?.get?.(ids[i]); hd?.setPos?.(x + (i ? -1.4 : 1.4), undefined, z + (i ? 1 : -1)); };
    ids.forEach((id, i) => { ctx.spawnNpc({ id, name: names[i], kind: 'native', x: path[v.wp][0], z: path[v.wp][1], acc: ['hood', 'mask', 'pole'], talk: false, wander: 0 }); place(i, v.wp); });
    const restart = () => {
      v.wp = 0; v.mhp = [1, 1]; ambushed = {}; spawned = [];
      ids.forEach((_, i) => place(i, 0));
      S.say('soemal', ['…하나가 쓰러졌다.', '처음부터 다시. 둘 다 데리고 나와야 한다.']).catch(() => {});
    };
    return {
      on: { 'player:revive': () => { restartT = 1; } },
      update(dt) {
        if (v.escortDone) return;
        if (restartT > 0) { restartT -= dt; if (restartT <= 0) restart(); return; }
        const lead = g.sys.npcs?.get?.(ids[0]);
        if (!lead) return;
        const lp = lead.pos;
        const pd = Math.hypot(p.pos.x - lp.x, p.pos.z - lp.z);
        // drop dead / recycled entries so a pooled object reused elsewhere never counts as an ambusher
        for (let i = spawned.length - 1; i >= 0; i--) if (!aliveOf([spawned[i]]).length) spawned.splice(i, 1);
        const alive = spawned;
        // advance only with the player close and no threat near the miners
        if (pd < 10 && !alive.length && v.wp < path.length - 1 && !walk[0]) {
          v.wp++;
          const [x, z] = path[v.wp];
          walk = ids.map((id, i) => g.sys.npcs?.get?.(id)?.walkTo?.(x + (i ? -1.4 : 1.4), z + (i ? 1 : -1), 1.3) || Promise.resolve());
          Promise.all(walk).then(() => { walk = [null, null]; });
          if ((v.wp === 2 || v.wp === 4) && !ambushed[v.wp]) {
            ambushed[v.wp] = 1;
            const kinds = v.wp === 2 ? ['mole', 'chaff', 'chaff'] : ['mole', 'mole', 'shell'];
            kinds.forEach((kd, i) => { const e = ctx.enemy(kd, x + Math.cos(i * 2.1) * 6, z + Math.sin(i * 2.1) * 6, { emerge: true }); if (e) spawned.push(tagSpawn(e)); });
            g.ui.subtitle('바닥이 운다. 녹물 두더지다.', 2.4);
          }
        }
        // miners take damage while enemies are on them
        ids.forEach((id, i) => {
          const m = g.sys.npcs?.get?.(id)?.pos;
          if (!m) return;
          let near = 0;
          for (const e of alive) if (e.pos && Math.hypot(e.pos.x - m.x, e.pos.z - m.z) < 2.2) near++;
          if (near) v.mhp[i] = Math.max(0, v.mhp[i] - near * dt / 14);
        });
        if (v.mhp.some((h) => h <= 0)) { restartT = 0.01; return; }
        v.escortText = `광부 둘을 갱도 끝까지 데려간다 · ${v.wp}/${path.length - 1} · ${names[0]} ${Math.round(v.mhp[0] * 100)} · ${names[1]} ${Math.round(v.mhp[1] * 100)}`;
        if (v.wp >= path.length - 1 && !walk[0] && !alive.length) {
          v.escortDone = 1;
          g.setFlag('coreStone.found', true);
          if (g.state.items) g.state.items.coreStone = (g.state.items.coreStone | 0) + 1;
          g.events.emit('escort:done', { village: 'soeul' });
          S.say('narrator', ['갱도 끝, 붉은 과심석이 맥박처럼 깜빡인다. 광부들이 그것을 캐낸다.', '돌아 나오는 길에 그들은 처음으로 당신 앞에서 가면을 내린다.']).catch(() => {});
        }
      },
      dispose() { for (const id of ids) g.sys.npcs?.despawn?.(id); C.timer(null); },
    };
  },

  // 6화 — 단맛패 습격: 작황표 사냥꾼 4 + 쭉정이 무리, 쇠울음 광장 방어 (GDD 17 M12).
  sweetGangRaid(S, ctx) {
    const g = S.game, v = ctx.vars;
    const P = SPOT.soeul;
    v.wave = v.wave | 0;
    let spawned = [], gap = 1.5;
    const lost = g.flag('terms.lost');
    const spawnWave = (w) => {
      const list = w === 0 ? ['hunter', 'hunter', 'chaff', 'chaff', 'chaff', 'chaff'] : ['hunter', 'hunter', 'chaff', 'chaff', 'chaff'];
      list.forEach((kd, i) => {
        const a = (i / list.length) * Math.PI * 2 + w;
        const e = ctx.enemy(kd, P.x + Math.cos(a) * 18, P.z + Math.sin(a) * 18, { aggro: true, faction: 'sweet' });
        if (e) spawned.push(tagSpawn(e));
      });
      if (w === 1 && lost && lost !== 'jaebul') {
        const e = ctx.enemy('shell', P.x + 10, P.z - 12, { aggro: true, nameTag: MAIN_NPCS[lost]?.name || '서지한' });
        if (e) { spawned.push(tagSpawn(e)); S.say('narrator', [`껍데기 병사 하나의 가슴에 이름표가 붙어 있다. '${MAIN_NPCS[lost]?.name}'.`]).catch(() => {}); }
      } else if (w === 1 && lost === 'jaebul') {
        S.say('narrator', ['단맛패 뒤로 잿빛 개 한 마리가 끌려온다. 목줄에 흰 종이가 매달려 있다. 잿불은 당신을 보고도 짖지 않는다.']).catch(() => {});
      }
    };
    return {
      update(dt) {
        if (v.raidDone) return;
        if (!hasEnemies(g)) { gap -= dt; if (gap <= 0) v.raidDone = 1; return; }
        const alive = aliveOf(spawned);
        if (!spawned.length || !alive.length) {
          gap -= dt;
          if (gap > 0) return;
          if (spawned.length && !alive.length) v.wave++;
          if (v.wave >= 2) { v.raidDone = 1; return; }
          spawned = []; spawnWave(v.wave); gap = 2;
        }
        v.raidText = `쇠울음 광장을 지킨다 · ${v.wave + 1}/2파 · 남은 적 ${alive.length}`;
      },
      dispose() {},
    };
  },

  // 7화 — 눈 없는 순례자 구간: 걸으면 소리가 없고, 달리기·구르기·착지는 소리를 낸다 (GDD 12.2, 17 M13).
  stealthWalk(S, ctx) {
    const g = S.game, C = S.cine, p = g.player, v = ctx.vars;
    const from = SPOT.ikiTemple, to = { x: -740, z: -440 };
    const pts = [0.2, 0.4, 0.55, 0.7, 0.85].map((k, i) => ({ x: from.x + (to.x - from.x) * k + (i % 2 ? 8 : -8), z: from.z + (to.z - from.z) * k + (i % 2 ? -6 : 6) }));
    let pil = [], gauge = 0, woke = 0;
    if (hasEnemies(g)) for (const q of pts) { const e = ctx.enemy('pilgrim', q.x, q.z, { dormant: true, sleep: true }); if (e) pil.push(e); }
    C.meter(0, '소리');
    S.say('iryeong', ['걸어라. 세 걸음마다 멈춰라.', '순례자들은 발소리를 셋까지 센다.']).catch(() => {});
    return {
      on: {
        'player:dodge': () => { gauge += 26; },
        'player:land': (e) => { if (e?.type !== 'soft') gauge += 22; },
      },
      update(dt) {
        if (v.stealthDone) return;
        let near = false;
        for (const q of pts) if (Math.hypot(p.pos.x - q.x, p.pos.z - q.z) < 26) { near = true; break; }
        const n = p.noise || 0;
        if (near && n > 4.5) gauge += (n - 4) * dt * 5;
        gauge = Math.max(0, gauge - 10 * dt);
        if (gauge >= 100) {
          gauge = 40; woke++;
          g.ui.subtitle('순례자들이 고개를 든다. 눈이 없는 얼굴이 이쪽을 향한다.', 3);
          for (const e of pil) { try { e.wake?.(); e.alert?.(p.pos); } catch (_) { /* ignore */ } }
          g.events.emit('player:noise', { level: 100, pos: p.pos.clone() });
          if (hasEnemies(g) && woke <= 2) { const a = Math.random() * 6.28; const e = ctx.enemy('pilgrim', p.pos.x + Math.cos(a) * 9, p.pos.z + Math.sin(a) * 9, { aggro: true }); if (e) pil.push(e); }
        }
        C.meter(gauge, near ? '소리 · 순례자 가까움' : '소리');
        v.stealthText = `순례자 길을 소리 없이 지난다 · 성소까지 ${Math.round(Math.hypot(p.pos.x - to.x, p.pos.z - to.z))} m`;
        if (Math.hypot(p.pos.x - to.x, p.pos.z - to.z) < 14) { v.stealthDone = 1; C.meter(null); }
      },
      dispose() { C.meter(null); },
    };
  },
};
