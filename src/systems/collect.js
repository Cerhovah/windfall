// 채집·유품·수확 실적 (GDD 4, 6, 11.5, 20) + 지역 진입·시간 이벤트.
//  - 채집점: 소금 결정, 고철, 약초, 재얼음. 지역별 배치(data/cargo.js GATHER_TYPES), 게임일마다 다시 돋는다.
//  - 유품 60점: 착지 자국과 객차 잔해 주변에 많고, 해안·협곡·숲·고원·깊은목 테두리에 흩어져 있다. E로 줍는다.
//    주인이 살아 있는 6점(S01~S06)은 delivery가 가방에 넣는다.
//  - 수확 실적 24 + 숨은 [수령 거부]: 조건 감지, 제안(마름 알림), 수령(당도 +5, 칭호)과 거부(거부 누적).
//    collect가 실적의 유일한 담당이다(감지·state.sys.achieve·보상·이벤트). systemUI/screens는 표시만 하고
//    claimAchieve/refuseAchieve 같은 화면 버튼은 이쪽 claim/refuse로 넘긴다. 이쪽은 systemUI의 실적 함수를 부르지 않는다.
//    이벤트: achieve:offer{id}, achieve:claim{id,title} (+ 호환 achieve:accept), achieve:refuse{id,total}, achieve:hidden{id}
//  - 빠른 이동은 restSites 담당이다(전작 우체통·벤치는 없앴다).
//  - 'region:enter'{id, prev, name}, 'time:hour'{h, day}, 'time:day'{day} 이벤트를 낸다(다른 시스템이 구독).
//
// Public API (game.sys.collect):
//   keepsakes() / keepsakeInfo(id) / hasKeepsake(id) / keepsakeCount() / nearestKeepsake(pos, r) / grantKeepsake(id, opts)
//   gatherNodes() / gatherAvailable(id)
//   achievements() / achieve(id) / claim(id) (= accept) / refuse(id) / titles() / equipTitle(nameOrId) / titleBonus()
//   currentRegion()
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as HF from '../world/heightfield.js';
import { patchRestore } from '../world/restore.js';
import { REGIONS } from '../data/regions.js';
import { mulberry32, hashString } from '../core/noise.js';
import { KEEPSAKES, KEEPSAKE_BY_ID, KEEPSAKE_SPOTS, KEEPSAKE_ESSENCE, GATHER_TYPES, GATHER_BY_KEY, MATERIAL_NAMES } from '../data/cargo.js';
import { ACHIEVEMENTS, ACHIEVEMENT_BY_ID, HIDDEN_ACHIEVEMENT, TITLES, achieveLabel, achieveMet, titleBonus, titleInfo } from '../data/stamps.js';
import { creatureInfo } from './photo.js';
import { plain } from '../data/strings.js';

/** Names for stamps that are not derived from a creature (photo-<kind> stamps use the creature name). */
const STAMP_NAMES = {};

// ------------------------------------------------------------------ constants
const REGION_SUB = [
  '흰 재풀이 무릎까지 자란 분지',
  '바다가 무엇이든 소금으로 덮는 곳',
  '바람이 녹슨 쇠를 울리는 협곡',
  '물이 빠지지 않는 숲',
  '재가 눈처럼 내려 녹지 않는 고원',
  '섬 한가운데, 바닥이 보이지 않는 목구멍',
];
const GATHER_SPACING = 20;
const PICK_R = 2.4;          // m: E range for nodes and keepsakes
const SALT_PINCH_CAP = 20;   // GDD 11.4 소금 한 줌 소지 20

/** Places nodes and keepsakes must stay clear of (villages, rest sites, arenas). Rough discs, [x, z, r]. */
const KEEP_CLEAR = [
  [640, 700, 70], [520, -220, 62], [-520, -200, 56], [-120, -640, 58], [-560, 600, 40],
  [-300, 330, 26], [-280, 345, 8], [430, 660, 40], [0, 200, 18], [820, 760, 14], [-760, 380, 14],
];

// ------------------------------------------------------------------ deterministic placement (pure, Node-checked)
function clearOf(x, z, extra) {
  for (const [cx, cz, r] of KEEP_CLEAR) { const dx = x - cx, dz = z - cz; if (dx * dx + dz * dz < r * r) return false; }
  if (extra) for (const e of extra) { const dx = x - e.x, dz = z - e.z; if (dx * dx + dz * dz < e.r * e.r) return false; }
  return true;
}

/**
 * Gather nodes for every type × region (GATHER_TYPES). Pure & deterministic given the baked heightfield.
 * Returns [{id, type, item, region, x, y, z, rot, s}].
 */
export function buildGatherNodes({ heightFn = HF.height, normalFn = HF.normal, regionFn = HF.regionAt, avoid = null } = {}) {
  const nodes = [];
  for (const T of GATHER_TYPES) {
    for (const [rk, count] of Object.entries(T.regions)) {
      const r = +rk;
      const R = REGIONS[r];
      const rng = mulberry32(hashString(`gather:${T.key}:${r}`));
      let placed = 0, tries = 0;
      while (placed < count && tries++ < 6000) {
        const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * R.radius * 0.9;
        const x = R.center[0] + Math.cos(a) * d, z = R.center[1] + Math.sin(a) * d;
        if (Math.abs(x) > 960 || Math.abs(z) > 960) continue;
        if (regionFn(x, z) !== r) continue;
        const y = heightFn(x, z);
        if (T.key === 'salt' && r === 1) { if (y < 1.2 || y > 14) continue; } // salt crusts along the shore
        else if (y < 2) continue;
        if (normalFn(x, z, 1.5).y < 0.82) continue;
        if (!clearOf(x, z, avoid)) continue;
        let ok = true;
        for (const n of nodes) { const dx = n.x - x, dz = n.z - z; if (dx * dx + dz * dz < GATHER_SPACING * GATHER_SPACING) { ok = false; break; } }
        if (!ok) continue;
        nodes.push({ id: `${T.key}-${r}-${String(placed).padStart(2, '0')}`, type: T.key, item: T.item, region: r, x, y, z, rot: rng() * Math.PI * 2, s: 0.85 + rng() * 0.35 });
        placed++;
      }
    }
  }
  return nodes;
}

/**
 * Keepsake positions (60). 'fixed' entries use their pos; 'crater' prefers the baked CRATERS list.
 * Returns [{id, x, y, z, rot}] in KEEPSAKES order.
 */
export function buildKeepsakeSpots({ heightFn = HF.height, normalFn = HF.normal, craters = HF.CRATERS } = {}) {
  const out = [];
  const taken = [];
  const free = (x, z) => { for (const t of taken) { const dx = t.x - x, dz = t.z - z; if (dx * dx + dz * dz < 9) return false; } return true; };
  const crList = Array.isArray(craters) && craters.length ? craters : null;
  for (const K of KEEPSAKES) {
    const rng = mulberry32(hashString('keepsake:' + K.id));
    let x = 0, z = 0, ok = false;
    if (K.spot === 'fixed' && K.pos) { x = K.pos[0]; z = K.pos[1]; ok = true; }
    for (let tries = 0; !ok && tries < 400; tries++) {
      if (K.spot === 'crater' && crList) {
        const C = crList[Math.floor(rng() * crList.length) % crList.length];
        const a = rng() * Math.PI * 2, d = C.r * (0.25 + rng() * 0.6);
        x = C.x + Math.cos(a) * d; z = C.z + Math.sin(a) * d;
      } else {
        const discs = KEEPSAKE_SPOTS[K.spot] || KEEPSAKE_SPOTS.crater;
        const D = discs[Math.floor(rng() * discs.length) % discs.length];
        const a = rng() * Math.PI * 2, d = Math.sqrt(rng()) * D[2];
        x = D[0] + Math.cos(a) * d; z = D[1] + Math.sin(a) * d;
      }
      const y = heightFn(x, z);
      if (y < 0.8) continue;
      if (normalFn(x, z, 1).y < 0.7) continue;
      if (!free(x, z)) continue;
      ok = true;
    }
    if (!ok) { const D = (KEEPSAKE_SPOTS[K.spot] || KEEPSAKE_SPOTS.crater)[0]; x = D[0]; z = D[1]; }
    taken.push({ x, z });
    out.push({ id: K.id, x, y: heightFn(x, z), z, rot: rng() * Math.PI * 2 });
  }
  return out;
}

// ------------------------------------------------------------------ geometry
const _m4 = new THREE.Matrix4(), _q4 = new THREE.Quaternion(), _p3 = new THREE.Vector3(), _s3 = new THREE.Vector3(), _e3 = new THREE.Euler();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);

function part(geo, color, pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  _q4.setFromEuler(_e3.set(rot[0], rot[1], rot[2]));
  _m4.compose(_p3.set(pos[0], pos[1], pos[2]), _q4, _s3.set(scl[0], scl[1], scl[2]));
  g.applyMatrix4(_m4);
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function merged(parts) { const g = mergeGeometries(parts, false); for (const p of parts) p.dispose(); g.computeVertexNormals(); return g; }

function nodeGeometry(key) {
  const oct = (r) => new THREE.OctahedronGeometry(r, 0);
  switch (key) {
    case 'salt': return merged([
      part(oct(0.22), '#c9c6bb', [0, 0.2, 0], [0, 0, 0], [0.8, 1.6, 0.8]),
      part(oct(0.16), '#b7b3a8', [0.22, 0.12, 0.05], [0.3, 0, 0.5], [0.8, 1.4, 0.8]),
      part(oct(0.14), '#d6d2c6', [-0.18, 0.1, -0.1], [-0.4, 0, -0.3], [0.8, 1.3, 0.8]),
      part(new THREE.CylinderGeometry(0.42, 0.5, 0.06, 7), '#a8a49a', [0, 0.02, 0]),
    ]);
    case 'scrap': return merged([
      part(new THREE.BoxGeometry(0.7, 0.05, 0.22), '#6e5a4c', [0, 0.1, 0], [0, 0.3, 0.35]),
      part(new THREE.BoxGeometry(0.05, 0.5, 0.05), '#4a4440', [0.15, 0.22, 0.12], [0.5, 0, 0.3]),
      part(new THREE.BoxGeometry(0.35, 0.18, 0.04), '#5c4a3e', [-0.2, 0.09, -0.1], [0, -0.6, -0.2]),
      part(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 6), '#7a6656', [0.05, 0.05, -0.2], [0, 0, Math.PI / 2]),
    ]);
    case 'herb': return merged([
      part(new THREE.ConeGeometry(0.07, 0.42, 4), '#4f6b55', [0, 0.21, 0], [0.15, 0, 0.1]),
      part(new THREE.ConeGeometry(0.06, 0.36, 4), '#5d7a63', [0.12, 0.18, 0.05], [0.1, 0, -0.4]),
      part(new THREE.ConeGeometry(0.06, 0.34, 4), '#46604c', [-0.1, 0.17, -0.06], [-0.2, 0, 0.45]),
      part(new THREE.ConeGeometry(0.05, 0.3, 4), '#5d7a63', [0.02, 0.15, -0.13], [-0.45, 0, 0]),
      part(new THREE.OctahedronGeometry(0.045, 0), '#b8b5a0', [0.02, 0.44, 0.02]),
    ]);
    default: return merged([ // ice shard
      part(new THREE.OctahedronGeometry(0.2, 0), '#9aa3ad', [0, 0.32, 0], [0.1, 0, 0.15], [0.7, 2.2, 0.7]),
      part(new THREE.OctahedronGeometry(0.14, 0), '#aab2bb', [0.2, 0.2, 0.06], [0, 0, -0.6], [0.7, 1.9, 0.7]),
      part(new THREE.OctahedronGeometry(0.12, 0), '#8a939d', [-0.16, 0.16, -0.08], [0.3, 0, 0.5], [0.7, 1.8, 0.7]),
    ]);
  }
}

function keepsakeGeometry() {
  // a small dropped bundle: flat object with a strap; per-instance colour tints it
  return merged([
    part(new THREE.BoxGeometry(0.26, 0.05, 0.18), '#ffffff', [0, 0.025, 0]),
    part(new THREE.BoxGeometry(0.03, 0.012, 0.42), '#bdbdbd', [0.06, 0.006, 0.08], [0, 0.5, 0]),
    part(new THREE.BoxGeometry(0.12, 0.02, 0.08), '#d0d0d0', [-0.05, 0.06, 0.02]),
  ]);
}

function glintTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, 'rgba(216,210,192,1)');
  g.addColorStop(0.3, 'rgba(216,210,192,0.45)');
  g.addColorStop(1, 'rgba(216,210,192,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const KEEPSAKE_TINTS = ['#5b5650', '#4a4d52', '#6a5f52', '#3f3b38', '#6d6a63', '#55504a', '#4f4a44', '#5f5a56'];

const CSS = `
  .ks-card{position:absolute;left:50%;bottom:16%;transform:translateX(-50%) translateY(8px);max-width:min(520px,80vw);
    padding:12px 18px 13px;background:rgba(14,13,12,.82);border-left:2px solid #6b625a;color:#cfc8bc;pointer-events:none;
    font:14px/1.55 "Pretendard","Noto Sans KR",sans-serif;opacity:0;transition:opacity .35s,transform .35s}
  .ks-card.on{opacity:1;transform:translateX(-50%)}
  .ks-card .ks-name{display:block;color:#e4ddd0;font-size:15px;margin-bottom:3px;letter-spacing:.02em}
  .ks-card .ks-sub{display:block;color:#8a8378;font-size:12px;margin-top:5px}
  .ac-offer{width:min(420px,86vw);padding:18px 20px;background:rgba(8,10,16,.92);border:1px solid #8fa6c8;color:#cfe3ff;
    font:14px/1.6 "D2Coding","Consolas",monospace}
  .ac-offer .ac-row{display:flex;gap:10px;margin-top:14px;justify-content:flex-end}
  .ac-offer button{background:transparent;border:1px solid #8fa6c8;color:#cfe3ff;padding:5px 16px;font:inherit;cursor:pointer}
  .ac-offer button:hover{background:rgba(143,166,200,.15)}
`;

// ------------------------------------------------------------------ system
export const collectSystem = {
  name: 'collect',

  init(game) {
    this.game = game;
    this._t = 0;
    this._region = -1; this._cand = -1; this._candT = 0; this._regionTime = 0; this._bannerPending = false; this._bannerLast = -99;
    this._lastPos = new THREE.Vector3();
    this._lastDay = -1; this._lastHour = -1;
    this._checkT = 2;
    this._offerQueue = [];
    this._offerOpen = false;
    this._cardT = 0;

    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    this.card = document.createElement('div');
    this.card.className = 'ks-card';
    (game.ui?.hudLayer || game.ui?.root || document.body).appendChild(this.card);

    this.mat = patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }));
    this.mat.name = 'collect.nodes';
    this._buildNodes(game);
    this._buildKeepsakes(game);

    // one interactable each for the nearest node / keepsake
    game.addInteractable({
      pos: () => this._nearNodePos,
      radius: PICK_R + 0.6,
      priority: 0.2,
      label: () => (this._nearNode ? `채집 · ${GATHER_BY_KEY[this._nearNode.type].name}` : ''),
      enabled: () => !!this._nearNode,
      onInteract: () => { if (this._nearNode) this._pick(this._nearNode); },
    });
    game.addInteractable({
      pos: () => this._nearKsPos,
      radius: PICK_R + 0.6,
      priority: 0.5,
      label: () => '유품 줍기',
      enabled: () => !!this._nearKs,
      onInteract: () => { if (this._nearKs) this._takeKeepsake(this._nearKs); },
    });
    this._nearNodePos = new THREE.Vector3(0, -9999, 0);
    this._nearKsPos = new THREE.Vector3(0, -9999, 0);

    this._bindEvents(game);
  },

  // ---------------------------------------------------------------- build
  _buildNodes(game) {
    let avoid = [];
    try {
      const vb = game.sys.villages?.blockers;
      if (Array.isArray(vb) && vb.length) for (const b of vb) avoid.push({ x: b.x, z: b.z, r: (b.r || 4) + 2 });
      // trunks, boulders and giant molds from nature (same {x, z, r, y0, y1, cap?} shape)
      const ko = game.sys.nature?.plan?.keepOuts;
      if (Array.isArray(ko)) for (const k of ko) if (k && Number.isFinite(k.x)) avoid.push({ x: k.x, z: k.z, r: Math.max(k.r || 1, k.cap?.r || 0) + 1 });
    } catch (_) { /* optional */ }
    if (!avoid.length) avoid = null;
    this.nodes = buildGatherNodes({ avoid });
    this._nodeById = new Map(this.nodes.map((n) => [n.id, n]));
    this.nodeMeshes = {};
    for (const T of GATHER_TYPES) {
      const list = this.nodes.filter((n) => n.type === T.key);
      const im = new THREE.InstancedMesh(nodeGeometry(T.key), this.mat, Math.max(1, list.length));
      im.castShadow = true; im.receiveShadow = true;
      im.name = 'collect.' + T.key;
      list.forEach((n, i) => { n._mesh = im; n._i = i; this._writeNode(n, true); });
      im.count = list.length;
      im.computeBoundingSphere();
      game.scene.add(im);
      this.nodeMeshes[T.key] = im;
    }
  },
  _writeNode(n, visible) {
    if (visible) {
      _q4.setFromEuler(_e3.set(0, n.rot, 0));
      _m4.compose(_p3.set(n.x, n.y - 0.03, n.z), _q4, _s3.set(n.s, n.s, n.s));
      n._mesh.setMatrixAt(n._i, _m4);
    } else n._mesh.setMatrixAt(n._i, ZERO);
    n._mesh.instanceMatrix.needsUpdate = true;
  },

  _buildKeepsakes(game) {
    this.ks = buildKeepsakeSpots();
    this._ksById = new Map(this.ks.map((k) => [k.id, k]));
    const im = new THREE.InstancedMesh(keepsakeGeometry(), this.mat, this.ks.length);
    im.castShadow = true;
    im.name = 'collect.keepsakes';
    const col = new THREE.Color();
    this.ks.forEach((k, i) => {
      k._i = i;
      col.set(KEEPSAKE_TINTS[i % KEEPSAKE_TINTS.length]);
      im.setColorAt(i, col);
    });
    this.ksMesh = im;
    game.scene.add(im);
    // faint ash-white glint above each untaken keepsake (one Points draw)
    this._glintPos = new Float32Array(this.ks.length * 3);
    const gg = new THREE.BufferGeometry();
    gg.setAttribute('position', new THREE.BufferAttribute(this._glintPos, 3));
    this.glintMat = new THREE.PointsMaterial({ size: 0.55, map: glintTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.5, sizeAttenuation: true });
    this.glint = new THREE.Points(gg, this.glintMat);
    this.glint.frustumCulled = false;
    game.scene.add(this.glint);
  },

  _refreshKeepsakes() {
    const taken = this._takenSet();
    let n = 0;
    for (const k of this.ks) {
      if (taken.has(k.id)) { this.ksMesh.setMatrixAt(k._i, ZERO); continue; }
      _q4.setFromEuler(_e3.set(0.08, k.rot, -0.05));
      _m4.compose(_p3.set(k.x, k.y + 0.01, k.z), _q4, _s3.set(1, 1, 1));
      this.ksMesh.setMatrixAt(k._i, _m4);
      this._glintPos[n * 3] = k.x; this._glintPos[n * 3 + 1] = k.y + 0.35; this._glintPos[n * 3 + 2] = k.z;
      n++;
    }
    this.ksMesh.instanceMatrix.needsUpdate = true;
    if (this.ksMesh.instanceColor) this.ksMesh.instanceColor.needsUpdate = true;
    this.ksMesh.computeBoundingSphere();
    this.glint.geometry.attributes.position.needsUpdate = true;
    this.glint.geometry.setDrawRange(0, n);
    this.glint.geometry.computeBoundingSphere();
  },

  // ---------------------------------------------------------------- state
  _ensure(state = this.game.state) {
    const C = state.collect || (state.collect = {});
    if (!Array.isArray(C.keepsakeIds)) C.keepsakeIds = [];
    if (!C.gatherDay || typeof C.gatherDay !== 'object') C.gatherDay = {};
    if (!C.counters || typeof C.counters !== 'object') C.counters = {};
    if (!C.counters.bosses) C.counters.bosses = {};
    if (!Array.isArray(C.visited)) C.visited = [];
    if (!Array.isArray(C.stampIds)) C.stampIds = [];
    if (C.chapterSeen === undefined) C.chapterSeen = state.chapter || 1;
    if (C.chapterDeaths === undefined) C.chapterDeaths = state.ledger?.deaths || 0;
    state.items = state.items || {};
    if (!Array.isArray(state.items.keepsakes)) state.items.keepsakes = [];
    const s = state.sys || (state.sys = {});
    s.achieve = s.achieve || {};
    if (typeof s.achieveRefusals !== 'number') s.achieveRefusals = 0;
    if (typeof s.refusals !== 'number') s.refusals = 0;
    return C;
  },
  _takenSet() { return new Set(this._ensure().keepsakeIds); },

  onNewGame(state) { this._ensure(state); this._resetRuntime(); this._refreshAll(); },
  onLoad(state) { this._ensure(state); this._resetRuntime(); this._refreshAll(); },
  onSave(state) { this._ensure(state); },
  _resetRuntime() {
    this._region = -1; this._cand = -1; this._candT = 0; this._bannerPending = false;
    this._lastDay = -1; this._lastHour = -1;
    this._offerQueue.length = 0;
  },
  _refreshAll() { this._refreshNodes(); this._refreshKeepsakes(); },

  // ---------------------------------------------------------------- photo stamps (photo.js rare shots)
  /** Stamp id for a kind of record. kind 'photo' + creature key → 'photo-<key>'. */
  stampIdFor(kind, key) {
    const k = String(key ?? '').toLowerCase();
    return (kind === 'photo' || !kind ? 'photo-' : String(kind).toLowerCase() + '-') + k;
  },
  /** Record a stamp. Returns true only when it is new (then saves and emits 'stamp' {id}). */
  grantStamp(id) {
    if (!id) return false;
    const C = this._ensure();
    const sid = String(id);
    if (C.stampIds.includes(sid)) return false;
    C.stampIds.push(sid);
    try { this.game.save?.(); } catch (e) { console.error('[collect] stamp save', e); }
    this.game.events?.emit?.('stamp', { id: sid });
    return true;
  },
  hasStamp(id) { return this._ensure().stampIds.includes(String(id)); },
  /** Display name of a stamp id, or '' when unknown. */
  stampName(id) {
    const sid = String(id ?? '');
    if (STAMP_NAMES[sid]) return STAMP_NAMES[sid];
    const m = /^photo-(.+)$/.exec(sid);
    if (m) { try { return creatureInfo(m[1]).name || ''; } catch (_) { return ''; } }
    return '';
  },

  /** Outdoor meshes are hidden inside the abyss / echo room (same as nature.js). */
  _setInterior(on) {
    this._interior = !!on;
    for (const im of Object.values(this.nodeMeshes || {})) if (im) im.visible = !on;
    if (this.ksMesh) this.ksMesh.visible = !on;
    if (this.glint) this.glint.visible = !on;
  },

  _day() { return this.game.sky?.day || this.game.state?.day || 1; },
  /** A node taken on day d grows back from day d+1. */
  gatherAvailable(id) {
    const d = this._ensure().gatherDay[id];
    return d == null || this._day() > d;
  },
  gatherNodes() { return this.nodes.map((n) => ({ id: n.id, type: n.type, region: n.region, x: n.x, y: n.y, z: n.z, available: this.gatherAvailable(n.id) })); },
  _refreshNodes() { for (const n of this.nodes) this._writeNode(n, this.gatherAvailable(n.id)); },

  // ---------------------------------------------------------------- gather
  _pick(n) {
    const g = this.game;
    if (!this.gatherAvailable(n.id)) return;
    const T = GATHER_BY_KEY[n.type];
    const rng = mulberry32(hashString(n.id + ':' + this._day()));
    const amount = T.amount[0] + Math.floor(rng() * (T.amount[1] - T.amount[0] + 1));
    this._ensure().gatherDay[n.id] = this._day();
    this._writeNode(n, false);
    let text;
    if (T.item === 'salt') {
      if (typeof g.sys.stats?.addSalt === 'function') g.sys.stats.addSalt(amount, 'gather');
      else { g.state.salt = (g.state.salt || 0) + amount; g.events.emit('salt', { v: g.state.salt, delta: amount }); }
      text = `${T.name} · 소금 +${amount}`;
      if (T.pinch && rng() < T.pinch && (g.state.items.saltPinch || 0) < SALT_PINCH_CAP) {
        this._addMaterial('saltPinch', 1);
        text += ` · ${MATERIAL_NAMES.saltPinch} +1`;
      }
    } else {
      this._addMaterial(T.item, amount);
      text = `${T.name} +${amount}`;
    }
    g.ui?.toast?.(text, '', 2200);
    this._sfx(n.type === 'scrap' ? 'mine' : n.type === 'herb' ? 'chop' : 'pickup', { volume: 0.55 });
    // credited: items.js would otherwise pay the same gather again
    g.events.emit('collect:gather', { id: n.id, item: T.item, n: amount, region: n.region, type: n.type, credited: true });
  },

  _addMaterial(id, n) {
    const g = this.game;
    const it = g.sys.items;
    if (typeof it?.addItem === 'function') { it.addItem(id, n, { src: 'gather' }); return; }
    if (typeof it?.addMaterial === 'function') { it.addMaterial(id, n); return; }
    g.state.items[id] = (g.state.items[id] || 0) + n;
    g.events.emit('items', { id, n, total: g.state.items[id] });
  },

  // ---------------------------------------------------------------- keepsakes
  keepsakeInfo(id) { return KEEPSAKE_BY_ID[id] || null; },
  hasKeepsake(id) { return this._ensure().keepsakeIds.includes(id); },
  keepsakeCount() { return this._ensure().keepsakeIds.length; },
  keepsakeTotal() { return KEEPSAKES.length; },
  /** Collected keepsakes (for the inventory / 잔향첩 screens): [{id, name, desc, delivery, carried}] */
  keepsakes() {
    const st = this.game.state;
    const carried = new Set(st.items?.keepsakes || []);
    return this._ensure().keepsakeIds.map((id) => {
      const K = KEEPSAKE_BY_ID[id];
      return K ? { id, name: K.name, desc: K.desc, delivery: K.delivery || null, carried: carried.has(id) } : null;
    }).filter(Boolean);
  },
  /** Nearest not-yet-collected keepsake within r (잿불's nose). → {id, x, y, z} | null */
  nearestKeepsake(pos, r = 80) {
    const taken = this._takenSet();
    let best = null, bd = r * r;
    for (const k of this.ks) {
      if (taken.has(k.id)) continue;
      const dx = k.x - pos.x, dz = k.z - pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = k; }
    }
    return best ? { id: best.id, x: best.x, y: best.y, z: best.z } : null;
  },
  keepsakePos(id) { const k = this._ksById.get(id); return k ? new THREE.Vector3(k.x, k.y, k.z) : null; },
  /** Quests/cutscenes may hand one over directly. opts: {silent} */
  grantKeepsake(id, opts = {}) {
    const k = this._ksById.get(id);
    if (!k || this.hasKeepsake(id)) return false;
    this._takeKeepsake(k, opts);
    return true;
  },

  _takeKeepsake(k, opts = {}) {
    const g = this.game;
    const C = this._ensure();
    if (C.keepsakeIds.includes(k.id)) return;
    const K = KEEPSAKE_BY_ID[k.id];
    C.keepsakeIds.push(k.id);
    if (!g.state.items.keepsakes.includes(k.id)) g.state.items.keepsakes.push(k.id);
    C.counters.keepsakes = C.keepsakeIds.length;
    this._refreshKeepsakes();
    // exploration reward (GDD 6): a little essence, sometimes a hardened lump
    if (typeof g.sys.stats?.addEssence === 'function') g.sys.stats.addEssence(KEEPSAKE_ESSENCE, 'keepsake');
    else { g.state.essence = (g.state.essence || 0) + KEEPSAKE_ESSENCE; g.events.emit('essence', { v: g.state.essence, delta: KEEPSAKE_ESSENCE }); }
    if (K.lump) this._addMaterial('essenceLump', 1);
    if (!opts.silent) {
      this._showCard(K);
      this._sfx('pickup', { volume: 0.5, pitch: 0.7 });
    }
    g.events.emit('collect:keepsake', { id: k.id, count: C.keepsakeIds.length, total: KEEPSAKES.length, delivery: K.delivery || null, name: K.name });
  },

  _showCard(K) {
    const c = this.card;
    c.innerHTML = '';
    const n = document.createElement('span'); n.className = 'ks-name'; n.textContent = K.name;
    const d = document.createElement('span'); d.textContent = K.desc;
    c.append(n, d);
    const sub = document.createElement('span'); sub.className = 'ks-sub';
    const cnt = this.keepsakeCount();
    sub.textContent = plain(this.game, K.delivery ? `유품 ${cnt} / ${KEEPSAKES.length} · 주인을 찾아 돌려줄 수 있다` : `유품 ${cnt} / ${KEEPSAKES.length}${K.lump ? ' · 진액 덩이 +1' : ''}`);
    c.append(sub);
    c.classList.add('on');
    this._cardT = 6;
  },

  _sfx(name, opts) {
    const A = this.game.audio;
    if (!A?.sfx || (typeof A.hasSfx === 'function' && !A.hasSfx(name))) return;
    A.sfx(name, opts);
  },

  // ---------------------------------------------------------------- achievements (수확 실적) — collect owns them
  /** systemUI present → it shows the offer line and the book shows the buttons; no fallback panel here. */
  _ui() { return this.game.sys.systemUI || null; },
  _stage() { return this.game.state?.sys?.stage | 0 || 1; },

  /** [{id, name, label, desc, title, titleDesc, status}] status: null | 'pending' | 'claimed' | 'refused' */
  achievements() {
    const a = this._ensure() && this.game.state.sys.achieve;
    const stage = this._stage();
    const list = ACHIEVEMENTS.map((d) => ({ id: d.id, name: d.name, label: achieveLabel(d, stage), desc: d.desc, title: d.title, titleDesc: TITLES[d.id]?.desc || '', status: a[d.id] || null }));
    if (a[HIDDEN_ACHIEVEMENT.id]) list.push({ id: HIDDEN_ACHIEVEMENT.id, name: HIDDEN_ACHIEVEMENT.name, label: HIDDEN_ACHIEVEMENT.name, desc: HIDDEN_ACHIEVEMENT.desc, title: null, titleDesc: '', status: a[HIDDEN_ACHIEVEMENT.id], hidden: true });
    return list;
  },

  /** Mark achieved → pending offer. Returns true when newly offered. */
  achieve(id) {
    const d = ACHIEVEMENT_BY_ID[id];
    if (!d || d === HIDDEN_ACHIEVEMENT) return false;
    const g = this.game;
    const s = this._ensure() && g.state.sys;
    const a = s.achieve;
    if (a[id]) return false;
    a[id] = 'pending';
    g.maleum?.say?.('achieve.offer', { a: achieveLabel(d, this._stage()) });
    if (!s.achieveHinted) { s.achieveHinted = true; setTimeout(() => g.maleum?.say?.('achieve.where'), 900); }
    g.events.emit('achieve:offer', { id });
    this._offerQueue.push(id);
    return true;
  },

  /** Accept a pending achievement: title + sugar +5 (GDD 20). */
  claim(id) {
    const a = this._ensure() && this.game.state.sys.achieve;
    if (a[id] !== 'pending') return false;
    const d = ACHIEVEMENT_BY_ID[id];
    a[id] = 'claimed';
    const title = TITLES[id]?.name || d?.title || null;
    if (title) this.game.state.sys.title = title;
    const g = this.game;
    if (typeof g.sys.stats?.addSugar === 'function') g.sys.stats.addSugar(5, 'achieve');
    else { g.state.sugar = Math.min(100, (g.state.sugar || 0) + 5); g.events.emit('sugar', { v: g.state.sugar, delta: 5 }); }
    g.maleum?.say?.('achieve.claim', { a: title || '' });
    g.events.emit('achieve:claim', { id, title });
    g.events.emit('achieve:accept', { id, title });
    if (title) g.events.emit('title', { name: title, id });
    return true;
  },
  accept(id) { return this.claim(id); },

  /** Refuse a pending achievement: 거부 누적 +1 (불씨 엔딩 조건, 문체 단계). */
  refuse(id) {
    const g = this.game;
    const a = this._ensure() && g.state.sys.achieve;
    if (a[id] !== 'pending') return false;
    a[id] = 'refused';
    const s = g.state.sys;
    // systemUI owns the refusal counters that drive its 문체 단계; fall back to counting here
    const ui = this._ui();
    let counted = false;
    if (typeof ui?.refuse === 'function') { try { ui.refuse('achieve'); counted = true; } catch (e) { console.error('[collect] systemUI.refuse', e); } }
    if (!counted) {
      s.achieveRefusals = (s.achieveRefusals || 0) + 1;
      s.refusals = (s.refusals || 0) + 1;
    }
    g.maleum?.say?.('achieve.refuse');
    g.events.emit('achieve:refuse', { id, total: s.achieveRefusals });
    return true;
  },

  _onRefused() {
    const g = this.game;
    const s = this._ensure() && g.state.sys;
    if ((s.achieveRefusals || 0) >= HIDDEN_ACHIEVEMENT.cond.n && !s.achieve[HIDDEN_ACHIEVEMENT.id]) {
      s.achieve[HIDDEN_ACHIEVEMENT.id] = 'hidden';
      g.events.emit('achieve:hidden', { id: HIDDEN_ACHIEVEMENT.id });
      try { g.steam?.unlock?.(HIDDEN_ACHIEVEMENT.id); } catch (_) { /* no steam bridge in the browser */ }
    }
  },

  /** Titles from claimed achievements: [{id, name, desc, equipped}] */
  titles() {
    const a = this._ensure() && this.game.state.sys.achieve;
    const cur = this.game.state.sys.title;
    return ACHIEVEMENTS.filter((d) => a[d.id] === 'claimed' && TITLES[d.id]).map((d) => ({ id: d.id, name: TITLES[d.id].name, desc: TITLES[d.id].desc, equipped: cur === TITLES[d.id].name }));
  },
  equipTitle(key) {
    const t = titleInfo(key);
    const a = this._ensure() && this.game.state.sys.achieve;
    if (key === null) { this.game.state.sys.title = null; this.game.events.emit('title', { name: null }); return true; }
    if (!t || a[t.id] !== 'claimed') return false;
    this.game.state.sys.title = t.name;
    this.game.events.emit('title', { name: t.name, id: t.id });
    return true;
  },
  /** Stat bonus of the equipped title (stats.derived adds it): {str?, dex?, vit?, sen?, wil?, hpMax?, staminaMax?, poise?, essenceMul?} */
  titleBonus() { return titleBonus(this.game.state?.sys?.title); },

  _counters() { return this._ensure().counters; },
  _bump(k, n = 1) { const c = this._counters(); c[k] = (c[k] || 0) + n; return c[k]; },

  _ctx() {
    const st = this.game.state;
    let rank = null;
    try {
      const R = this.game.sys.ranking;
      if (R && (typeof R.revealed !== 'function' || R.revealed())) rank = typeof R.playerRank === 'function' ? R.playerRank() : null;
    } catch (_) { rank = null; }
    const letters = st.origin?.nameLetters || [];
    const burned = st.origin?.burnedLetters || [];
    const f = st.flags || {};
    return {
      sugar: st.sugar || 0, ripen: st.ripen || 1, clock: st.ledger?.clock || 0, deaths: st.ledger?.deaths || 0,
      watch: st.sys?.watch || 0, refusals: st.sys?.achieveRefusals || 0, rank,
      nameLeft: Math.max(0, letters.length - burned.length), burnedLetters: burned.length,
      root: !!(f['abyss.b4'] || f['root.reached'] || f['q.M22']),
      ch2: !!(f['ch2.done'] || f['m03.done'] || f['boss.scale'] || f['q.M03'] === 'done' || (st.chapter || 1) >= 3),
      contracted: (st.contracts?.slots || []).some(Boolean),
    };
  },

  _checkAchievements() {
    if (this.game.state?.mode === 'open') return; // 수확 실적(칭호와 당도 보상)은 이야기 전용. 채집·유품·도장은 그대로 돈다
    const C = this._counters();
    const ctx = this._ctx();
    const a = this.game.state.sys.achieve;
    // a chapter finished without a single rewind
    const st = this.game.state;
    const S = this._ensure();
    const ch = st.chapter || 1;
    if (ch > S.chapterSeen) {
      if ((st.ledger?.deaths || 0) === S.chapterDeaths) C.cleanChapters = (C.cleanChapters || 0) + 1;
      S.chapterSeen = ch; S.chapterDeaths = st.ledger?.deaths || 0;
    }
    // name letters burned through any path (stats, bills) count even when memory:burn carried no kind
    if (ctx.burnedLetters > (C.burnName || 0)) C.burnName = ctx.burnedLetters;
    for (const d of ACHIEVEMENTS) if (!a[d.id] && achieveMet(d, C, ctx)) this.achieve(d.id);
  },

  _isNameMemory(e) {
    const id = String(e?.id || '');
    return e?.kind === 'name' || e?.name === true || /^name/i.test(id) || /letter/i.test(id);
  },

  _bindEvents(game) {
    const ev = game.events;
    ev.on('interior', (e) => this._setInterior(!!e?.on));
    ev.on('enemy:dead', (p) => {
      const e = p?.enemy || p;
      if (e?.isBoss) return;
      this._bump('kill');
      const k = String(p?.kind || e?.kind || '');
      if (e?.isFallen || /hunter|fallen|nakgwa|sweet|rival/i.test(k)) this._bump('killFallen');
    });
    ev.on('player:parry', () => this._bump('parry'));
    ev.on('enemy:broken', () => this._bump('broken'));
    ev.on('combat:execute', () => this._bump('execute'));
    ev.on('boss:dead', (p) => { if (p?.id) this._counters().bosses[p.id] = true; this._checkSoon(); });
    ev.on('boss:start', (p) => { if (p?.id === 'root') this._counters().bosses.rootSeen = true; });
    ev.on('stats:ripen', () => this._checkSoon());
    ev.on('memory:burn', (e) => { this._bump('burn'); if (this._isNameMemory(e)) this._bump('burnName'); this._checkSoon(); });
    ev.on('contract:sign', () => this._bump('contract'));
    // a purchase may be announced twice (shop screen + items); count it once
    const onShop = () => { const now = Date.now(); if (now - (this._shopT || 0) < 400) return; this._shopT = now; this._bump('maleumShop'); };
    ev.on('shop:buy', (p) => { if (p?.shop === 'maleum' || p?.kind === 'maleum') onShop(); });
    ev.on('shop:maleum', onShop);
    ev.on('quota:done', () => this._bump('quota'));
    ev.on('sugar', () => this._checkSoon());
    ev.on('achieve:refuse', () => this._onRefused());
    ev.on('rest', () => this._refreshNodes());
  },
  _checkSoon() { this._checkT = Math.min(this._checkT, 0.3); },

  /** Fallback offer panel (only when systemUI has no achievement flow of its own). */
  _maybeOffer(game) {
    if (this._offerOpen || !this._offerQueue.length || this._ui()) return;
    if (game.mode !== 'play' || game.ui.modalOpen || game.cutsceneDepth > 0) return;
    const p = game.player;
    if (p.lockTarget || game.sys.bosses?.active || p.state === 'attack' || p.state === 'hitstun' || p.state === 'dead') return;
    const id = this._offerQueue.shift();
    if (game.state.sys.achieve[id] !== 'pending') return;
    const d = ACHIEVEMENT_BY_ID[id];
    const stage = this._stage();
    const head = ['[안내]', '[통지]', '[수확]'][stage - 1] || '[안내]';
    const el = document.createElement('div');
    el.className = 'panel ac-offer';
    const l1 = document.createElement('div'); l1.textContent = `${head} 수확 실적 '${achieveLabel(d, stage)}'`;
    const l2 = document.createElement('div'); l2.textContent = `${head} 보상: 칭호 '${d.title}' (${TITLES[id]?.desc || ''}), 당도 +5`;
    const row = document.createElement('div'); row.className = 'ac-row';
    const bA = document.createElement('button'); bA.textContent = '수령';
    const bR = document.createElement('button'); bR.textContent = '거부';
    row.append(bR, bA);
    el.append(l1, l2, row);
    this._offerOpen = true;
    const close = game.ui.openModal(el, { escClose: false, onClose: () => { this._offerOpen = false; } });
    bA.addEventListener('click', () => { this.claim(id); close(); });
    bR.addEventListener('click', () => { this.refuse(id); close(); });
  },

  // ---------------------------------------------------------------- region & time
  _updateRegion(dt, game) {
    const playing = game.mode === 'play' || game.mode === 'cutscene';
    if (!playing || game.physics?.interior) return;
    const p = game.player.pos;
    const w = HF.regionWeights(p.x, p.z);
    let best = 0;
    for (let k = 1; k < w.length; k++) if (w[k] > w[best]) best = k;
    const jumped = this._lastPos.distanceToSquared(p) > 120 * 120;
    this._lastPos.copy(p);
    if (this._region < 0 || (jumped && best !== this._region)) { this._switchRegion(best, game); return; }
    if (best !== this._region && w[best] > 0.56) {
      if (this._cand !== best) { this._cand = best; this._candT = 0; }
      this._candT += dt;
      if (this._candT > 1.2) this._switchRegion(best, game);
    } else { this._cand = -1; this._candT = 0; }
    this._regionTime += dt;
    if (this._bannerPending && game.mode === 'play' && game.cutsceneDepth === 0 && !game.ui.modalOpen && this._t - this._bannerLast > 4) {
      this._bannerPending = false;
      this._bannerLast = this._t;
      const id = this._region;
      const C = this._ensure();
      const first = !C.visited.includes(id);
      if (first) C.visited.push(id);
      // 지역 띠는 여기서만 띄운다: 처음이면 '발견: ○○'과 소리, 아니면 이름만. 자유 탐험은 아랫줄에 권장 레벨을 쓴다.
      const name = REGIONS[id]?.name || '';
      let sub = REGION_SUB[id] || '';
      if (game.state?.mode === 'open') { try { const lv = game.sys.progress?.regionLevelRange?.(id); if (lv) sub = `권장 레벨 ${lv[0]}~${lv[1]}`; } catch (_) { /* progress 없음 */ } }
      game.ui.showBanner(first ? `발견: ${name}` : name, sub, first ? 4 : 2.6);
      if (first) { try { game.audio?.sfx?.('discover', { volume: 0.35 }); } catch (_) { /* optional sound */ } }
    }
  },
  currentRegion() { return this._region; },
  _switchRegion(id, game) {
    const prev = this._region;
    this._region = id;
    this._cand = -1; this._candT = 0;
    this._regionTime = 0;
    this._bannerPending = prev !== id;
    game.events.emit('region:enter', { id, prev, name: REGIONS[id]?.name || '' });
  },

  _updateTime(game) {
    const playing = game.mode === 'play' || game.mode === 'cutscene' || game.mode === 'paused';
    const sky = game.sky;
    if (!sky) return;
    const day = sky.day, hour = Math.floor(sky.hours);
    if (this._lastDay !== day) {
      const first = this._lastDay < 0;
      this._lastDay = day;
      this._refreshNodes();
      if (!first && playing) game.events.emit('time:day', { day });
    }
    if (!playing) { this._lastHour = hour; return; }
    if (this._lastHour < 0) { this._lastHour = hour; return; }
    if (hour !== this._lastHour) {
      this._lastHour = hour;
      game.events.emit('time:hour', { h: hour, day });
    }
  },

  // ---------------------------------------------------------------- frame
  update(dt, game) {
    if (game.mode === 'loading') return;
    const paused = game.mode === 'paused';
    if (!paused) this._t += dt;
    this._updateTime(game);
    this._updateRegion(dt, game);
    // keepsake glint breathes slowly
    this.glintMat.opacity = 0.32 + 0.18 * Math.sin(this._t * 1.7);
    if (this._cardT > 0) { this._cardT -= dt; if (this._cardT <= 0) this.card.classList.remove('on'); }

    if (game.mode !== 'play') { this._nearNode = null; this._nearKs = null; return; }
    const p = game.player.pos;
    const r2 = PICK_R * PICK_R;
    let nn = null, nd = r2;
    for (const n of this.nodes) {
      const dx = n.x - p.x, dz = n.z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > nd || Math.abs(n.y - p.y) > 2.5) continue;
      if (!this.gatherAvailable(n.id)) continue;
      nd = d2; nn = n;
    }
    this._nearNode = nn;
    if (nn) this._nearNodePos.set(nn.x, nn.y + 0.3, nn.z);
    let kk = null, kd = r2;
    const taken = this._ensure().keepsakeIds;
    for (const k of this.ks) {
      const dx = k.x - p.x, dz = k.z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > kd || Math.abs(k.y - p.y) > 2.5) continue;
      if (taken.includes(k.id)) continue;
      kd = d2; kk = k;
    }
    this._nearKs = kk;
    if (kk) this._nearKsPos.set(kk.x, kk.y + 0.2, kk.z);

    this._checkT -= dt;
    if (this._checkT <= 0) { this._checkT = 2; this._checkAchievements(); }
    this._maybeOffer(game);
  },
};
