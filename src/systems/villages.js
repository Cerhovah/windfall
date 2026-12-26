// villages — 마을 시스템 (GDD 14.2, 15.3, 3.4).
// Five villages: 염막 (640,700) · 쇠울음 광산촌 (520,-220) · 이끼사원 (-520,-200) · 빙막 (-120,-640, 낙과 천막촌) ·
// 빈울 (-560,600, Tailwind Post's pastel village kept as it was: the 'already harvested' place, restore R painted).
// Outposts: 불지기 등대 + 뼈 돛대 + 수몰 사당, 과심석 갱도, 얼어붙은 숲의 빈 오두막, 끝불 오두막, the fallen line-2 debris
// beside the landing point and the stake ring of 선별장.
// Native windows follow 신뢰: lit houses at night = 1 + trust × 1.5 (rounded, GDD 15.3), eave lamps glow ember.
// Geometry is merged per cluster (~10 static meshes) + one window mesh + a few instanced animated props.
// Contract: houses[], villages{}, houseById(id), housesIn(key), setLights(on), describe(id), clueTags(id),
// landmarks{} (named world hooks for quests), npcSpots{}, litCount(key).
import * as THREE from 'three';
import {
  layoutVillages, VILLAGE_DEFS, VILLAGE_KEYS, OLD_VILLAGE_KEYS, LANDMARK_KO, ROOF_KO, ROOF_PATTERN_KO, CLOTH_KO, TARP_KO,
  DOOR_KO, NATIVE_DOOR_KO, LIGHT_KO, YARD_KO, NATIVE_YARD_KO, ORDER_KO, greedyClue,
} from '../data/villages.js';
import { ARENAS, REST_SITES, NAMELESS_CAVE } from '../data/landmarks.js';
import { REGIONS } from '../data/regions.js';
import * as BL from '../world/buildings.js';
import { patchRestore, patchLandmark } from '../world/restore.js';
import { height } from '../world/heightfield.js';

/** 자유 탐험에서 화덕 둘레 돌바닥을 밝히는 배율(원래 색은 한낮에도 거의 검게 보인다). 그 밖의 마을은 그대로다. */
const PLAZA_GAIN_OPEN = { yeommak: 2.2, iki: 3.6 };
const V3 = (o) => (o ? new THREE.Vector3(o.x, o.y, o.z) : null);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const TAU = Math.PI * 2;

// ------------------------------------------------------------------ smoke / ember puffs
const PUFF_VS = `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uScale;
varying float vAlpha;
varying vec3 vColor;
#include <fog_pars_vertex>
void main() {
  vColor = aColor;
  vAlpha = aAlpha;
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = min(aSize * uScale / max(0.5, -mvPosition.z), 600.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const PUFF_FS = `
varying float vAlpha;
varying vec3 vColor;
#include <common>
#include <fog_pars_fragment>
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c);
  float a = smoothstep(0.5, 0.1, d) * vAlpha;
  if (a < 0.012) discard;
  gl_FragColor = vec4(vColor, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

const PUFF_KINDS = {
  smoke: { life: 5.2, s0: 0.9, s1: 3.8, a0: 0.42, vy: 1.3, spread: 0.25, drift: 0.45, col: [0.42, 0.41, 0.4], grow: true },
  ember: { life: 2.6, s0: 0.22, s1: 0.1, a0: 1.0, vy: 2.2, spread: 0.4, drift: 0.2, col: [1.0, 0.48, 0.16], grow: false },
  ash: { life: 7, s0: 0.35, s1: 0.3, a0: 0.6, vy: 0.5, spread: 0.6, drift: 0.3, col: [0.7, 0.68, 0.64], grow: false },
};

class Puffs {
  constructor(scene, max = 1200) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.colr = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.age = new Float32Array(max);
    this.life = new Float32Array(max).fill(0);
    this.kind = new Uint8Array(max);
    this.phase = new Float32Array(max);
    this.i = 0;
    this.alive = 0;
    const g = new THREE.BufferGeometry();
    for (let k = 0; k < max; k++) this.pos[k * 3 + 1] = -9999;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.colr, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = g;
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, { uScale: { value: 500 } }]),
      vertexShader: PUFF_VS, fragmentShader: PUFF_FS,
      transparent: true, depthWrite: false, fog: true,
    });
    this.points = new THREE.Points(g, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.points.name = 'villages.puffs';
    scene.add(this.points);
    this.kinds = Object.values(PUFF_KINDS);
    this.kindIndex = Object.fromEntries(Object.keys(PUFF_KINDS).map((k, i) => [k, i]));
  }
  emit(kindName, x, y, z, tint = null) {
    const ki = this.kindIndex[kindName];
    const K = this.kinds[ki];
    const i = this.i; this.i = (this.i + 1) % this.max;
    this.kind[i] = ki;
    this.pos[i * 3] = x + (Math.random() - 0.5) * K.spread;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * K.spread;
    this.vel[i * 3] = (Math.random() - 0.5) * 0.5;
    this.vel[i * 3 + 1] = K.vy * (0.8 + Math.random() * 0.4);
    this.vel[i * 3 + 2] = (Math.random() - 0.5) * 0.5;
    this.age[i] = 0;
    this.life[i] = K.life * (0.75 + Math.random() * 0.5);
    this.phase[i] = Math.random() * TAU;
    const c = tint || K.col;
    this.colr[i * 3] = c[0]; this.colr[i * 3 + 1] = c[1]; this.colr[i * 3 + 2] = c[2];
  }
  update(dt, wx, wz) {
    let alive = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] !== 0) { this.alpha[i] = 0; this.pos[i * 3 + 1] = -9999; } continue; }
      alive++;
      const K = this.kinds[this.kind[i]];
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) { this.life[i] = 0; this.alpha[i] = 0; this.pos[i * 3 + 1] = -9999; continue; }
      const vx = this.vel[i * 3], vz = this.vel[i * 3 + 2];
      this.vel[i * 3] += (wx * K.drift - vx) * Math.min(1, dt * 0.8);
      this.vel[i * 3 + 2] += (wz * K.drift - vz) * Math.min(1, dt * 0.8);
      this.vel[i * 3 + 1] *= 1 - dt * (K.grow ? 0.25 : 0.3);
      const sx = K.grow ? 0 : Math.sin(this.age[i] * 2.1 + this.phase[i]) * 0.3;
      this.pos[i * 3] += (this.vel[i * 3] + sx) * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.size[i] = K.s0 + (K.s1 - K.s0) * t;
      const fadeIn = Math.min(1, t * 6), fadeOut = 1 - t;
      this.alpha[i] = K.a0 * fadeIn * (K.grow ? fadeOut * fadeOut : Math.min(1, fadeOut * 3)) * (K.grow ? 1 : 0.7 + 0.3 * Math.sin(this.age[i] * 13 + this.phase[i]));
    }
    this.alive = alive;
    const a = this.geo.attributes;
    a.position.needsUpdate = true; a.aSize.needsUpdate = true; a.aAlpha.needsUpdate = true; a.aColor.needsUpdate = true;
  }
}

// ------------------------------------------------------------------ light colors (MeshBasic, not tone mapped)
const WARM_A = [1.0, 0.78, 0.42], WARM_B = [1.0, 0.64, 0.46]; // 빈울: Tailwind Post's window warmth, unchanged
const LAMP_C = [1.0, 0.95, 0.74];
const POSTBOX_C = [1.0, 0.86, 0.5];
const EMBER_A = [1.0, 0.5, 0.2], EMBER_B = [0.95, 0.42, 0.16]; // 잿불 #ff7a2a: natives' hope
const LED_C = [0.8, 0.84, 0.88]; // 낙과 LED lanterns
const COLD_C = [0.72, 0.82, 0.92]; // dying fluorescent / vending glow

const CLUSTER_TONE = { yeommak: BL.TONES.coast, soeul: BL.TONES.rust, iki: BL.TONES.moss, bingmak: BL.TONES.ash, binul: null };
// Lightness lift per cluster (BL.lifted): 쇠울음's soot stone and timber rendered black at noon against the rust canyon.
const CLUSTER_GAIN = { soeul: 2.3 };
const BANNER_COOLDOWN = 180; // s between repeat banners for the same village

export const villagesSystem = {
  name: 'villages',
  houses: [],
  villages: {},
  postOffice: null,
  bakery: null,
  storehouse: null,
  windmills: [],
  lighthouse: null,
  pier: null,
  saltHut: null,
  masts: [],
  special: {},
  landmarks: {},
  npcSpots: {},
  warmZones: [],
  blockers: [],
  ready: false,

  // ================================================================ init
  init(game) {
    this.game = game;
    const L = layoutVillages();
    this.layout = L;
    this._byId = new Map();
    this._lightOverride = null;
    this._festival = {};
    this._inside = {};
    this._lastBanner = {};
    this._lightT = 0; this._entryT = 0; this._lightsDirty = true;
    this._interior = false;
    this.clusters = [];
    this._plazas = [];
    this.emitters = [];
    this.cats = []; this.chickens = []; this.cloths = [];
    this.anchors = [];

    this.Wn = new BL.GeoBuilder({ uv: false, normal: false });
    const atlas = BL.getAtlas();
    // patchLandmark: night fill so walls away from the moon are not black cut-outs (world/restore.js)
    this.mat = patchLandmark(patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, map: atlas })));
    this.mat.name = 'villages.world';

    // houses → API records (positions filled while building)
    for (const h of L.houses) {
      const def = VILLAGE_DEFS[h.village];
      const rec = {
        id: h.id, village: h.village, villageName: h.villageName, region: h.region,
        pos: new THREE.Vector3(h.x, h.y, h.z), door: null, mailbox: null, rotY: h.rotY,
        tags: { ...h.tags }, resident: h.resident, residentId: h.residentId,
        major: h.major, personality: h.personality, pitch: h.pitch, bodyColor: h.bodyColor,
        kind: h.kind, platform: !!h.platform, size: { w: h.w, d: h.d, h: 0 },
        landmarkId: h.landmark.id, landmarkName: h.landmark.name, landmarkCount: h.landmark.count,
        landmarkPos: new THREE.Vector3(h.landmark.x, h.landmark.y, h.landmark.z),
        clueKeys: h.clueKeys, lightRank: h.lightRank, trust: def.trust || null,
        noResident: !!h.noResident, harvested: !!def.harvested, lit: false,
        roof: null, chimney: null, lamp: null, _raw: h,
      };
      this.houses.push(rec);
      this._byId.set(h.id, rec);
    }

    for (const key of VILLAGE_KEYS) this._buildVillage(game, key, L);
    this._buildSpecials(game, L);
    this._finishMeshes(game);
    this._aliasOldKeys();
    this._buildNpcSpots(L);

    for (const b of L.blockers) this.blockers.push({ x: b.x, z: b.z, r: b.r });
    for (const r of this.houses) delete r._raw;

    // 빈울 was harvested long ago: its land shows the pastel (restore R) for good
    try {
      const B = this.villages.binul;
      game.restore?.paint?.(B.center.x, B.center.z, B.radius + 30, 'R', 1, 40);
    } catch (e) { console.warn('[villages] harvest paint', e); }

    game.events.on('flag', () => { this._lightsDirty = true; });
    game.events.on('trust', () => { this._lightsDirty = true; });
    game.events.on('bell:rung', () => { this._lightsDirty = true; });
    game.events.on('beacon:lit', () => { this._lightsDirty = true; });
    game.events.on('interior', (e) => this._setInterior(!!e?.on));
    this.ready = true;
    this._updateLights(game);
  },

  // ---------------------------------------------------------------- cluster helpers
  _cluster(key, x, y, z, cull, tone = null) {
    const c = { key, center: new THREE.Vector3(x, y, z), cull, B: new BL.GeoBuilder({ tone, gain: CLUSTER_GAIN[key] || 1 }), mesh: null };
    this.clusters.push(c);
    return c;
  },
  _cols(list) { for (const c of list) this.game.physics.addCollider(c); },
  _tagGroups(from, village) { for (let i = from; i < this.Wn.groups.length; i++) if (!this.Wn.groups[i].village) this.Wn.groups[i].village = village; },
  _smoke(p, opts = {}) {
    if (!p) return;
    this.emitters.push({ kind: opts.kind || 'smoke', x: p.x, y: p.y, z: p.z, rate: opts.rate || 1.8, acc: Math.random(), range: opts.range || 380 });
  },
  _free(x, z, r, extra = []) {
    for (const h of this.houses) if (Math.hypot(h.pos.x - x, h.pos.z - z) < r + 6) return false;
    for (const b of extra) if (Math.hypot(b.x - x, b.z - z) < r + (b.r || 0)) return false;
    for (const s of REST_SITES) if (Math.hypot(s.x - x, s.z - z) < r + 5) return false;
    return true;
  },
  _anchor(pos, tag, id) {
    const a = this.game.physics.addAnchor?.({ pos, tag, id });
    if (a) this.anchors.push(a);
    return a;
  },

  _addHouseProps(meta, style) {
    if (meta.cat) this.cats.push({ ...meta.cat, phase: Math.random() * TAU, blinkAt: 1 + Math.random() * 4, blinkT: 0, color: null, style });
    for (const ch of meta.chickens) this.chickens.push({ ...ch, phase: Math.random() * TAU, style });
    if (meta.laundry) {
      const { a, b, n, seed } = meta.laundry;
      const dx = b.x - a.x, dz = b.z - a.z;
      const yaw = Math.atan2(-dz, dx);
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n;
        this.cloths.push({
          x: a.x + dx * t, y: a.y + (b.y - a.y) * t - 0.02, z: a.z + dz * t, yaw,
          w: 0.55 + ((seed + i * 3) % 4) * 0.08, h: 0.55 + ((seed + i * 5) % 3) * 0.14, phase: i * 1.3 + seed,
          colorIdx: (seed + i) % 6, style,
        });
      }
    }
  },

  // ---------------------------------------------------------------- villages
  _buildVillage(game, key, L) {
    const def = VILLAGE_DEFS[key];
    const V = L.villages[key];
    const cl = this._cluster(key, V.center.x, V.center.y, V.center.z, 1500, CLUSTER_TONE[key]);
    const B = cl.B;
    const g0 = this.Wn.groups.length;
    const vy = V.center.y;
    const out = {
      key, name: V.name, region: V.region, sub: V.sub, style: V.style, oldKey: def.oldKey, bell: REGIONS[V.region]?.bellKey || null,
      trust: def.trust || null, trustMax: def.trustMax || 0, harvested: !!def.harvested,
      center: new THREE.Vector3(V.center.x, vy, V.center.z), radius: V.radius,
      plaza: new THREE.Vector3(V.plaza.x, height(V.plaza.x, V.plaza.z), V.plaza.z), plazaR: V.plaza.r,
      houses: V.houses.slice(), landmarks: [], board: null, postbox: null, postboxArrive: null, sign: null, shop: null,
    };
    const lmBlock = [];

    // --- plaza (빈울 keeps its pale flagstones; native plazas are beaten earth and slag)
    const plazaHex = key === 'binul' ? '#d9cdb8' : key === 'soeul' ? '#8a6652' : key === 'iki' ? '#38423a' : key === 'bingmak' ? '#7d7f82' : '#6a665c';
    const pv0 = B.vertexCount;
    BL.buildPlaza(B, V.plaza.x, height(V.plaza.x, V.plaza.z), V.plaza.z, V.plaza.r, plazaHex);
    if (PLAZA_GAIN_OPEN[key]) this._plazas.push({ cluster: cl, from: pv0, to: B.vertexCount, gain: PLAZA_GAIN_OPEN[key], base: null });

    // --- landmarks
    for (const lm of V.landmarks) {
      const ly = height(lm.x, lm.z);
      out.landmarks.push({ id: lm.id, kind: lm.kind, name: lm.name, order: lm.order, count: lm.count, pos: new THREE.Vector3(lm.x, ly, lm.z) });
      lmBlock.push({ x: lm.x, z: lm.z, r: 7 });
      const face = Math.atan2(V.center.x - lm.x, V.center.z - lm.z);
      switch (lm.kind) {
        case 'well': this._cols(BL.buildWell(B, lm.x, ly, lm.z, face, false)); break;
        case 'bigtree':
          if (key === 'iki') break; // the giant trees are built below
          this._cols(BL.buildBigTree(B, lm.x, ly, lm.z, key === 'binul' ? 'oak' : 'seapine', lm.x * 0.1));
          break;
        case 'arch': this._cols(BL.buildArch(B, lm.x, ly, lm.z, face, 9, 9)); break;
        case 'mushroom': this._cols(BL.buildMushroom(B, this.Wn, lm.x, ly, lm.z, 1.0, lm.x < V.center.x ? '#4f4358' : '#5a4a4a').colliders); break;
        case 'netrack': this._cols(BL.buildNetRack(B, lm.x, ly, lm.z, face + Math.PI / 2)); break;
        case 'saltpile': this._cols(BL.buildSaltPile(B, lm.x, ly, lm.z, 3)); break;
        case 'carriage': {
          const car = BL.buildSubwayCar(B, this.Wn, { x: lm.x, y: ly, z: lm.z, rotY: face + 1.2, tilt: -0.08 }, { len: 11 });
          this._cols(car.colliders);
          break;
        }
        case 'vending': this._cols(BL.buildVendingMachine(B, this.Wn, { x: lm.x, y: ly, z: lm.z, rotY: face }).colliders); break;
        case 'signpost': this._cols(BL.buildPlatformSign(B, this.Wn, { x: lm.x, y: ly, z: lm.z, rotY: face, text: 'last', lean: 0.12 }).colliders); break;
        default: break; // windmill / bridge / forge are built as special structures
      }
    }

    // --- village-specific structures
    if (key === 'binul') this._buildBinul(game, L, B, out);
    if (key === 'yeommak') this._buildYeommak(game, L, B, out);
    if (key === 'soeul') this._buildSoeul(game, L, B, out);
    if (key === 'iki') this._buildIki(game, L, B, out, V);
    if (key === 'bingmak') this._buildBingmak(game, L, B, out, V);

    // --- houses
    for (const id of V.houses) {
      const rec = this._byId.get(id);
      const h = rec._raw;
      if (h.platform) this._cols(BL.buildHouseDeck(B, h).colliders);
      const mode = def.trust ? { type: 'trust', village: key, house: id } : { type: h.tags.light, village: key, house: id };
      const meta = BL.buildHouse(B, this.Wn, h, { lightMode: mode });
      this._cols(meta.colliders);
      rec.door = V3(meta.door);
      rec.mailbox = V3(meta.mailbox);
      rec.roof = V3(meta.roofTop);
      rec.chimney = V3(meta.chimneyTop);
      rec.lamp = V3(meta.lamp);
      rec.size.h = meta.ridge;
      if (h.tags.smoke) this._smoke(meta.chimneyTop, { rate: key === 'bingmak' ? 1.2 : 1.8 });
      this._addHouseProps(meta, key === 'binul' ? 'pastel' : key === 'bingmak' ? 'camp' : 'native');
    }

    // --- board, keepsake shelf / postbox, lamps, sign
    if (key !== 'binul') {
      const b = V.board;
      this._cols(BL.buildNoticeBoard(B, b.x, b.y, b.z, b.rotY));
      out.board = new THREE.Vector3(b.x, b.y, b.z);
    }
    {
      const p = V.postbox;
      if (key === 'binul') this._cols(BL.buildPostbox(B, this.Wn, p.x, p.y, p.z, p.rotY, key));
      else {
        // 마을 유품 단: where unclaimed keepsakes are laid for the village
        B.withTone(null, () => {
          B.pushT(p.x, p.y, p.z, p.rotY);
          B.box(0, 0.45, 0, 1.6, 0.9, 0.7, '#46433f', { uv: BL.TILES.stone });
          B.box(0, 0.95, 0, 1.8, 0.1, 0.85, '#3a3028');
          for (let i = 0; i < 3; i++) B.cyl(-0.5 + i * 0.5, 1.0, 0, 0.14, 0.14, '#5a4a3e', { seg: 7, top: 1.25 });
          B.pop();
        });
        this._cols([{ type: 'box', x: p.x, y: p.y + 0.5, z: p.z, hx: 0.9, hy: 0.5, hz: 0.45, rotY: p.rotY, surface: 'rock' }]);
      }
      out.postbox = new THREE.Vector3(p.x, p.y, p.z);
      const ax = p.x + Math.sin(p.rotY) * 2.2, az = p.z + Math.cos(p.rotY) * 2.2;
      out.postboxArrive = new THREE.Vector3(ax, game.physics.groundAt(ax, az, p.y + 3).y, az);
      out.postboxYaw = p.rotY;
      out.keepsakeShelf = out.postbox;
    }
    if (key === 'binul') {
      const P = V.plaza;
      for (let k = 0; k < 4; k++) {
        const a = Math.PI / 4 + (k * Math.PI) / 2;
        const x = P.x + Math.cos(a) * (P.r + 1.6), z = P.z + Math.sin(a) * (P.r + 1.6);
        if (Math.hypot(x - V.board.x, z - V.board.z) < 3 || Math.hypot(x - V.postbox.x, z - V.postbox.z) < 3) continue;
        BL.buildLampPost(B, this.Wn, x, height(x, z), z, -a);
      }
    } else {
      // ember lantern poles around the plaza (none inside the 쇠울음 arena)
      const P = V.plaza, n = key === 'soeul' ? 6 : 4;
      const rr = P.r + (key === 'soeul' ? 3.5 : 2.2);
      for (let k = 0; k < n; k++) {
        const a = Math.PI / 4 + (k * TAU) / n;
        const x = P.x + Math.cos(a) * rr, z = P.z + Math.sin(a) * rr;
        if (!this._free(x, z, 1.5, lmBlock) || Math.hypot(x - V.board.x, z - V.board.z) < 3 || Math.hypot(x - V.postbox.x, z - V.postbox.z) < 3) continue;
        const mode = key === 'bingmak' ? { type: 'night', color: 'led' } : { type: 'night', color: 'ember' };
        this._cols(BL.buildLanternPole(B, this.Wn, x, height(x, z), z, -a, mode));
      }
    }
    {
      // village name sign at the main approach (toward the 착지점 for 빈울, the abyss for the rest)
      const toX = key === 'binul' ? -300 : 0, toZ = key === 'binul' ? 330 : 0;
      let dx = toX - V.center.x, dz = toZ - V.center.z;
      const dl = Math.hypot(dx, dz); dx /= dl; dz /= dl;
      let r = V.radius * 0.74, sx = 0, sz = 0;
      for (let k = 0; k < 12; k++, r -= 4) {
        sx = V.center.x + dx * r; sz = V.center.z + dz * r;
        if (this._free(sx, sz, 3, lmBlock) && Math.abs(height(sx, sz) - vy) < 1.2) break;
      }
      BL.buildSign(B, sx, height(sx, sz), sz, Math.atan2(dx, dz), 't_' + key);
      out.sign = new THREE.Vector3(sx, height(sx, sz), sz);
    }

    this._tagGroups(g0, key);
    this.villages[key] = out;
  },

  /** 빈울: the old post office, bakery, storehouse, stopped mills and canal, all in their Tailwind colors. */
  _buildBinul(game, L, B, out) {
    const S = L.special;
    const po = BL.buildPostOffice(B, this.Wn, S.postOffice);
    this._cols(po.colliders);
    this.postOffice = {
      pos: new THREE.Vector3(S.postOffice.x, S.postOffice.y, S.postOffice.z), rotY: S.postOffice.rotY,
      counter: V3(po.counter), clerk: V3(po.clerk), board: V3(po.board), bench: V3(po.bench),
      workshop: V3(po.workshop), door: V3(po.door), postbox: V3(po.postbox), roof: V3(po.roofTop),
    };
    out.board = this.postOffice.board;
    const bk = BL.buildBakery(B, this.Wn, S.bakery);
    this._cols(bk.colliders);
    this.bakery = { pos: new THREE.Vector3(S.bakery.x, S.bakery.y, S.bakery.z), rotY: S.bakery.rotY, door: V3(bk.door), counter: V3(bk.counter), roof: V3(bk.roofTop) };
    this._smoke(bk.chimneyTop, { rate: 1.6 }); // someone is still baking. Nobody comes out.
    const sh = BL.buildStorehouse(B, this.Wn, S.storehouse);
    this._cols(sh.colliders);
    this.storehouse = { pos: new THREE.Vector3(S.storehouse.x, S.storehouse.y, S.storehouse.z), rotY: S.storehouse.rotY, roofTop: V3(sh.roofTop), door: V3(sh.door) };
    // 조문 풍차 3기: towers static, broken sails stopped (instanced, never turning)
    for (const wm of S.windmills) {
      const m = BL.buildWindmillTower(B, this.Wn, wm);
      this._cols(m.colliders);
      this.windmills.push({
        i: wm.i, pos: new THREE.Vector3(wm.x, wm.y, wm.z), hub: V3(m.hub), top: V3(m.top), standTop: V3(m.standTop),
        facing: m.facing, bladeLen: m.bladeLen, angle: 0.35 + wm.i * 0.9, speed: 0, broken: true,
      });
    }
    this._cols(BL.buildCanalBridge(B, S.canal, height(S.canal.bridge[0], S.canal.bridge[1])));
  },

  _buildYeommak(game, L, B, out) {
    const S = L.special;
    const p = BL.buildPier(B, this.Wn, S.pier, height(S.pier.a[0], S.pier.a[1]));
    this._cols(p.colliders);
    this.pier = { start: V3(p.start), end: V3(p.end), mid: V3(p.mid) };
    BL.buildFishRack(B, 690, height(690, 690), 690, 0.4);
    BL.buildFishRack(B, 686, height(686, 744), 744, -0.3);
    for (const [x, z, r, c] of [[714, 698, 0.9, '#3e4a52'], [712, 684, 1.3, '#5a544a'], [708, 706, 0.4, '#4a4238']]) BL.buildBoat(B, x, height(x, z) + 0.05, z, r, c);
    out.shop = new THREE.Vector3(652, height(652, 712), 712);
  },

  _buildSoeul(game, L, B, out) {
    const sm = L.special.smithy;
    const m = BL.buildSmithy(B, this.Wn, sm);
    this._cols(m.colliders);
    this.special.smithy = { pos: new THREE.Vector3(sm.x, sm.y, sm.z), anvil: V3(m.anvil), forge: V3(m.forge), front: V3(m.front), rotY: sm.rotY };
    this._smoke(m.chimneyTop, { rate: 2.4 });
    this.emitters.push({ kind: 'ember', x: m.forge.x, y: m.forge.y + 0.1, z: m.forge.z, rate: 3, acc: 0, range: 140 });
    out.shop = V3(m.front);
    out.smithy = this.special.smithy;
    // ore carts and slag heaps at the canyon wall (never inside the arena)
    let placed = 0;
    for (let i = 0; i < 30 && placed < 7; i++) {
      const a = i * 2.39996, r = 40 + (i * 7) % 22;
      const x = out.center.x + Math.cos(a) * r, z = out.center.z + Math.sin(a) * r;
      if (Math.hypot(x - ARENAS.soeulPlaza.x, z - ARENAS.soeulPlaza.z) < ARENAS.soeulPlaza.r + 6) continue;
      if (!this._free(x, z, 3)) continue;
      const y = height(x, z);
      if (Math.abs(y - out.center.y) > 1.5) continue;
      B.withTone(null, () => {
        if (i % 2) {
          B.box(x, y + 0.6, z, 1.2, 0.8, 1.6, '#4a3d35', { ry: a, uv: BL.TILES.rust });
          for (let k = 0; k < 3; k++) B.ball(x + (k - 1) * 0.3, y + 1.05, z, 0.5, 0.35, 0.5, '#2e2622');
        } else B.cone(x, y, z, 2.0 + (i % 3) * 0.4, 1.4, '#2e2a28', { seg: 7 });
      });
      game.physics.addCollider({ type: 'cyl', x, z, r: 1.2, y0: y, y1: y + 1.3, surface: 'rock' });
      placed++;
    }
  },

  _buildIki(game, L, B, out, V) {
    out.trees = [];
    for (const t of V.trees) {
      const m = BL.buildGiantTree(B, this.Wn, t);
      this._cols(m.colliders);
      out.trees.push({ pos: new THREE.Vector3(t.x, t.ground, t.z), deckY: t.platY, stairBase: V3(m.stairBase), ringOut: t.ringOut });
    }
    for (const br of V.bridges) {
      const A = V.trees[br.a], Bt = V.trees[br.b];
      const dx = Bt.x - A.x, dz = Bt.z - A.z, d = Math.hypot(dx, dz);
      const ux = dx / d, uz = dz / d;
      const ra = A.ringOut - 0.3, rb = Bt.ringOut - 0.3;
      this._cols(BL.buildRopeBridge(B, A.x + ux * ra, A.platY, A.z + uz * ra, Bt.x - ux * rb, Bt.platY, Bt.z - uz * rb, 1.4));
    }
    // log-seat circle around the temple hearth (the hearth itself is a rest site, built by restSites)
    const P = V.plaza, py = height(P.x, P.z);
    B.withTone(null, () => {
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * TAU;
        B.cyl(P.x + Math.cos(a) * 4.4, py, P.z + Math.sin(a) * 4.4, 0.42, 0.5, '#3a3028', { seg: 7, uv: BL.TILES.logs });
      }
      // moss-eaten stone steles of the 젖은 성소
      for (const [x, z, r] of [[-500, -192, 0.2], [-537, -186, -0.3], [-528, -219, 0.5]]) {
        const y = height(x, z);
        B.box(x, y + 1.1, z, 0.8, 2.2, 0.32, '#3a3842', { ry: r, uv: BL.TILES.stone });
        B.ball(x, y + 2.25, z, 0.9, 0.35, 0.45, '#3e5244', { ry: r });
        game.physics.addCollider({ type: 'cyl', x, z, r: 0.5, y0: y, y1: y + 2.2, surface: 'rock' });
      }
    });
  },

  _buildBingmak(game, L, B, out, V) {
    // salvage barricade on the windward north side
    const c = V.center;
    const pts = [];
    for (let i = 0; i <= 8; i++) {
      const a = -Math.PI * 0.85 + (i / 8) * Math.PI * 0.7;
      pts.push([c.x + Math.cos(a) * 62, c.z + Math.sin(a) * 62]);
    }
    this._cols(BL.buildBarricade(B, pts, height, 5));
    // warm zone around the camp hearth (cold plateau)
    this.warmZones.push({ x: c.x, z: c.z, r: 14 });
    out.shop = new THREE.Vector3(c.x + 9, height(c.x + 9, c.z - 6), c.z - 6);
  },

  // ---------------------------------------------------------------- outposts
  _buildSpecials(game, L) {
    const S = L.special;
    // 불지기 등대 + 뼈 돛대 + 수몰 사당
    {
      const lh = S.lighthouse;
      const cl = this._cluster('coastEast', 840, 10, 790, 1400, BL.TONES.coast);
      const g0 = this.Wn.groups.length;
      const m = BL.buildLighthouse(cl.B, this.Wn, lh);
      this._cols(m.colliders);
      this._smoke(m.chimneyTop, { rate: 1.4 });
      this.lighthouse = {
        pos: new THREE.Vector3(lh.x, lh.y, lh.z), gallery: V3(m.gallery), lamp: V3(m.lamp), door: V3(m.door), top: V3(m.top),
        hutDoor: V3(m.hutDoor), hutMailbox: V3(m.hutMailbox),
      };
      cl.B.withTone(BL.TONES.bone, () => {
        for (const mt of S.masts) {
          const r = BL.buildMast(cl.B, mt);
          this._cols(r.colliders);
          this.masts.push({ pos: new THREE.Vector3(mt.x, 0, mt.z), top: V3(r.top), nest: V3(r.nest) });
        }
      });
      const ds = S.drownedShrine;
      const sh = BL.buildDrownedShrine(cl.B, this.Wn, ds, height);
      this._cols(sh.colliders);
      this.special.drownedShrine = { pos: V3(sh.center), mouth: V3(sh.mouth), steles: sh.steles.map(V3) };
      this._tagGroups(g0, 'yeommak');
      this.special.lighthouseHut = { pos: this.lighthouse.pos.clone(), door: this.lighthouse.hutDoor };
    }
    // 과심석 갱도 (mine house + headframe + entrance)
    {
      const mn = S.mine;
      const cl = this._cluster('mine', mn.x, mn.y, mn.z, 1100, BL.TONES.rust);
      const g0 = this.Wn.groups.length;
      const m = BL.buildMineHouse(cl.B, this.Wn, mn);
      this._cols(m.colliders);
      this._smoke(m.chimneyTop, { rate: 1.4 });
      this.special.mine = { pos: new THREE.Vector3(mn.x, mn.y, mn.z), door: V3(m.door), mailbox: V3(m.mailbox), entrance: V3(m.entrance) };
      this._tagGroups(g0, 'soeul');
    }
    // abandoned hut in 얼어붙은 낙과의 숲
    {
      const cb = S.lowerCabin;
      const cl = this._cluster('lowerCabin', cb.x, cb.y, cb.z, 1000, BL.TONES.ash);
      const g0 = this.Wn.groups.length;
      const m = BL.buildStiltCabin(cl.B, this.Wn, cb, height);
      this._cols(m.colliders);
      this.special.lowerCabin = { pos: new THREE.Vector3(cb.x, m.deckY, cb.z), door: V3(m.door) };
      this._tagGroups(g0, 'bingmak');
    }
    // 끝불 오두막 on the abyss rim
    {
      const eh = S.endfireHut;
      const cl = this._cluster('endfire', eh.x, eh.y, eh.z, 1600, null);
      const g0 = this.Wn.groups.length;
      const m = BL.buildEndfireHut(cl.B, this.Wn, eh, height);
      this._cols(m.colliders);
      this._smoke(m.chimneyTop, { rate: 1.2 });
      this.emitters.push({ kind: 'ember', x: m.brazier.x, y: m.brazier.y, z: m.brazier.z, rate: 4, acc: 0, range: 220 });
      this.special.endfireHut = { pos: new THREE.Vector3(eh.x, eh.y, eh.z), door: V3(m.door), brazier: V3(m.brazier) };
      this.special.keeperHut = this.special.endfireHut; // legacy name
      this._tagGroups(g0, 'endfire');
    }
    // 객차 잔해 · 자판기 · 승강장 표지판 · 편의점 진열대, and the 선별장 stake ring
    {
      const W = S.subwayWreck;
      const cl = this._cluster('wreck', W.x, W.y, W.z, 1400, null);
      const g0 = this.Wn.groups.length;
      const car = BL.buildSubwayCar(cl.B, this.Wn, W.car, { len: 18 });
      this._cols(car.colliders);
      const vm = BL.buildVendingMachine(cl.B, this.Wn, W.vending);
      this._cols(vm.colliders);
      this._cols(BL.buildFallenShelf(cl.B, W.shelf));
      const signs = W.signs.map((s) => { const r = BL.buildPlatformSign(cl.B, this.Wn, s); this._cols(r.colliders); return { pos: V3(r.pos), text: s.text }; });
      const A = ARENAS.sorting;
      BL.buildStakeRing(cl.B, A.x, A.z, A.r + 1.5, 36, height);
      this._tagGroups(g0, 'wreck');
      this.special.subwayWreck = { car: V3(W.car), handle: V3(car.handle), carDoor: V3(car.door), carRoof: V3(car.roof), vending: V3(W.vending), vendingFront: V3(vm.front), shelf: V3(W.shelf), signs };
    }
  },

  /** Named world positions for quests, cutscenes and the HUD (GDD 4, 14.2). */
  _buildNamedLandmarks() {
    const W = this.special.subwayWreck;
    const g = (x, z) => new THREE.Vector3(x, height(x, z), z);
    this.landmarks = {
      subwayCar: { pos: W.car, handle: W.handle, door: W.carDoor, roof: W.carRoof, name: '객차 잔해' },
      vendingMachine: { pos: W.vending, front: W.vendingFront, name: '자판기' },
      platformSigns: W.signs.map((s) => ({ pos: s.pos, text: s.text, name: '승강장 표지판' })),
      storeShelf: { pos: W.shelf, name: '편의점 진열대' },
      sortingField: { pos: g(ARENAS.sorting.x, ARENAS.sorting.z), r: ARENAS.sorting.r, name: '선별장' },
      saltFlat: { pos: g(ARENAS.saltFlat.x, ARENAS.saltFlat.z), r: ARENAS.saltFlat.r, name: '소금 갯벌' },
      soeulPlaza: { pos: g(ARENAS.soeulPlaza.x, ARENAS.soeulPlaza.z), r: ARENAS.soeulPlaza.r, name: '쇠울음 광장' },
      smithy: { pos: this.special.smithy.pos, anvil: this.special.smithy.anvil, forge: this.special.smithy.forge, name: '쇠울음 대장간' },
      endfireHut: { pos: this.special.endfireHut.pos, door: this.special.endfireHut.door, brazier: this.special.endfireHut.brazier, name: '끝불 오두막' },
      firekeeperLight: { pos: this.lighthouse.pos, door: this.lighthouse.door, hutDoor: this.lighthouse.hutDoor, lamp: this.lighthouse.lamp, name: '불지기 등대' },
      drownedShrine: { pos: this.special.drownedShrine.pos, steles: this.special.drownedShrine.steles, name: '수몰 사당' },
      boneMasts: { pos: this.masts.map((m) => m.top), name: '뼈 돛대' },
      oreShaft: { pos: this.special.mine.entrance, name: '과심석 갱도' },
      frozenHut: { pos: this.special.lowerCabin.pos, door: this.special.lowerCabin.door, name: '얼어붙은 숲의 빈 오두막' },
      binulPostOffice: { pos: this.postOffice.pos, door: this.postOffice.door, name: '바람우체국' },
      binulMills: { pos: this.windmills.map((w) => w.pos), name: '조문 풍차' },
    };
  },

  _buildNpcSpots(L) {
    this._buildNamedLandmarks();
    const doorOf = (id) => this.houses.find((h) => h.residentId === id)?.door || null;
    const ok = doorOf('okbun');
    const sm = this.special.smithy;
    const ik = this.houses.find((h) => h.residentId === 'iryeong');
    const bm = this.villages.bingmak;
    this.npcSpots = {
      okbun: ok ? ok.clone() : this.villages.yeommak.plaza.clone(),
      morae: ok ? ok.clone().add(new THREE.Vector3(1.6, 0, 1.2)) : this.villages.yeommak.plaza.clone(),
      jaehee: this.lighthouse.door ? this.lighthouse.door.clone() : this.lighthouse.pos.clone(),
      soemal: sm.front ? sm.front.clone().lerp(sm.anvil, 0.6) : sm.pos.clone(),
      iryeong: ik?.door ? ik.door.clone() : this.villages.iki.plaza.clone(),
      seolah: bm.plaza.clone().add(new THREE.Vector3(4, 0, 3)),
      mumyeong: new THREE.Vector3(NAMELESS_CAVE.x, height(NAMELESS_CAVE.x, NAMELESS_CAVE.z + 6), NAMELESS_CAVE.z + 6),
    };
    for (const k of Object.keys(this.npcSpots)) { const p = this.npcSpots[k]; p.y = this.game.physics.groundAt(p.x, p.z, p.y + 3).y; }
  },

  /** Old Tailwind keys (sallang, mulbi, …) still resolve: villages.mulbi === villages.yeommak (non-enumerable). */
  _aliasOldKeys() {
    for (const [oldKey, key] of Object.entries(OLD_VILLAGE_KEYS)) {
      if (!oldKey || oldKey in this.villages) continue;
      Object.defineProperty(this.villages, oldKey, { get: () => this.villages[key], enumerable: false, configurable: true });
    }
  },

  _finishMeshes(game) {
    const scene = game.scene;
    for (const c of this.clusters) {
      const geo = c.B.geometry();
      const mesh = new THREE.Mesh(geo, this.mat);
      mesh.name = 'villages.' + c.key;
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false; mesh.updateMatrix();
      scene.add(mesh);
      c.mesh = mesh;
      geo.computeBoundingSphere(); c.bs = geo.boundingSphere; // world space (identity matrix): fog culling
      c.B = null;
    }
    // windows (vertex colors rewritten when lights change)
    this.winGeo = this.Wn.geometry();
    this.winGroups = this.Wn.groups;
    this.winGroups.forEach((g, i) => { g.var = ((i * 2654435761) >>> 0) % 1000 / 1000; });
    this.flickerGroups = this.winGroups.filter((g) => g.mode.type === 'flicker');
    this.winMat = patchRestore(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }), { strength: 0.35 });
    this.winMesh = new THREE.Mesh(this.winGeo, this.winMat);
    this.winMesh.name = 'villages.windows';
    this.winMesh.frustumCulled = false;
    this.winMesh.matrixAutoUpdate = false;
    scene.add(this.winMesh);
    this.Wn = null;

    // windmill sails (빈울, broken and still)
    this.bladeMesh = new THREE.InstancedMesh(BL.brokenBladeGeometry(), this.mat, Math.max(1, this.windmills.length));
    this.bladeMesh.name = 'villages.blades';
    this.bladeMesh.castShadow = true;
    this.bladeMesh.frustumCulled = false;
    scene.add(this.bladeMesh);

    // cats (black, grey), hens, laundry / drying cloth
    const nc = Math.max(1, this.cats.length);
    this.catBody = new THREE.InstancedMesh(BL.catBodyGeometry(), this.mat, nc);
    this.catTail = new THREE.InstancedMesh(BL.catTailGeometry(), this.mat, nc);
    this.catEyes = new THREE.InstancedMesh(BL.catEyesGeometry(), this.mat, nc);
    const catDark = ['#1e1c1c', '#2e2c2a', '#4a4846', '#252220'].map((c) => new THREE.Color(c));
    const catPastel = ['#f0a050', '#9aa0aa', '#f3e2c0', '#f6f4f0'].map((c) => new THREE.Color(c));
    const eyeC = new THREE.Color('#9a8a4a');
    this.cats.forEach((c, i) => {
      c.color = (c.style === 'pastel' ? catPastel : catDark)[i % 4];
      this.catBody.setColorAt(i, c.color); this.catTail.setColorAt(i, c.color); this.catEyes.setColorAt(i, eyeC);
    });
    this.chickMesh = new THREE.InstancedMesh(BL.chickenGeometry(), this.mat, Math.max(1, this.chickens.length));
    const chDark = ['#4a4238', '#3a3632', '#5e5448'].map((c) => new THREE.Color(c));
    const chPastel = ['#ffffff', '#f2dcc0', '#c98a5a'].map((c) => new THREE.Color(c));
    this.chickens.forEach((c, i) => this.chickMesh.setColorAt(i, (c.style === 'pastel' ? chPastel : chDark)[i % 3]));
    this.clothMesh = new THREE.InstancedMesh(BL.clothGeometry(), this.mat, Math.max(1, this.cloths.length));
    const clPastel = ['#ff9aa8', '#8fd3ff', '#ffe08a', '#b9f0a8', '#ffffff', '#d4b8ff'].map((c) => new THREE.Color(c));
    const clNative = ['#6a6258', '#4a5a66', '#7a6e5a', '#5a4e44', '#8a8476', '#4e463e'].map((c) => new THREE.Color(c));
    const clCamp = ['#5a6a7a', '#7a5a52', '#6a6a5a', '#4a4a52', '#7a7a76', '#5e5248'].map((c) => new THREE.Color(c));
    this.cloths.forEach((c, i) => this.clothMesh.setColorAt(i, (c.style === 'pastel' ? clPastel : c.style === 'camp' ? clCamp : clNative)[c.colorIdx]));
    this.propMeshes = [this.catBody, this.catTail, this.catEyes, this.chickMesh, this.clothMesh];
    for (const m of this.propMeshes) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
      m.frustumCulled = false;
      m.castShadow = true;
      m.name = 'villages.props';
      scene.add(m);
    }
    if (!this.cats.length) for (const m of [this.catBody, this.catTail, this.catEyes]) m.count = 0;
    if (!this.chickens.length) this.chickMesh.count = 0;
    if (!this.cloths.length) this.clothMesh.count = 0;

    // 불지기 등대 beam: a slow ember sweep once the first native fire is lit
    this.beamMat = new THREE.MeshBasicMaterial({ color: 0xff8a40, transparent: true, opacity: 0.12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: true });
    this.beam = new THREE.Mesh(BL.beamGeometry(), this.beamMat);
    this.beam.name = 'villages.beam';
    this.beam.position.copy(this.lighthouse.lamp);
    this.beam.visible = false;
    this.beam.renderOrder = 3;
    scene.add(this.beam);

    this.puffs = new Puffs(scene);
    this._m4 = new THREE.Matrix4(); this._q = new THREE.Quaternion(); this._e = new THREE.Euler();
    this._p = new THREE.Vector3(); this._s = new THREE.Vector3(1, 1, 1);
    this._animProps(0, 0, game, true);
    this._placeBlades();
    // the sails never move after placement: cull them (main + shadow pass) by their real bounds
    this.bladeMesh.computeBoundingSphere(); this.bladeMesh.frustumCulled = true;
  },

  _setInterior(on) {
    this._interior = on;
    const vis = !on;
    for (const c of this.clusters) if (c.mesh) c.mesh.visible = vis;
    for (const m of [this.winMesh, this.bladeMesh, this.beam, this.puffs?.points, ...(this.propMeshes || [])]) if (m) m.visible = vis && m !== this.beam;
  },

  // ================================================================ per-frame
  update(dt, game) {
    if (!this.ready || this._interior) return;
    const cam = game.camera.position;
    // Linear fog works on view depth, so a mesh whose nearest point is past 2 × fog.far is solid fog colour even in
    // the screen corners: skip it (fog.far ≈ 175 m by day, stretched while high up; read live, last frame's value).
    const fog = game.scene.fog, fogR = fog && fog.isFog ? 2 * fog.far : Infinity;
    for (const c of this.clusters) {
      let vis = c.center.distanceToSquared(cam) < c.cull * c.cull;
      if (vis && c.bs) vis = c.bs.center.distanceTo(cam) - c.bs.radius < fogR;
      c.mesh.visible = vis;
    }
    let near = Infinity;
    for (const key of VILLAGE_KEYS) near = Math.min(near, this.villages[key].center.distanceTo(cam));
    const propsOn = near < 360;
    for (const m of this.propMeshes) m.visible = propsOn;
    if (propsOn) this._animProps(dt, game.time, game, false);

    // 불지기 등대 beam (flag 'lighthouse.on')
    const lhOn = !!game.flag('lighthouse.on');
    this.beam.visible = lhOn;
    if (lhOn) {
      this.beam.rotation.y += dt * 0.35;
      this.beamMat.opacity = 0.03 + 0.14 * (1 - this._daylight(game));
    }

    // puffs: smoke, ember sparks
    this._emit(dt, game, cam);
    const wind = game.physics.globalWind, calmK = 1 - (game.physics.calm || 0) * 0.6;
    this.puffs.update(dt, wind.x * calmK, wind.z * calmK);
    const r = game.renderer;
    if (r) this.puffs.mat.uniforms.uScale.value = r.domElement.height / (2 * Math.tan((game.camera.fov * Math.PI) / 360));

    // lights (full rewrite twice a second, flickering tubes every frame)
    this._lightT -= dt;
    if (this._lightT <= 0 || this._lightsDirty) { this._lightT = 0.5; this._lightsDirty = false; this._updateLights(game); }
    else if (this.flickerGroups.length) this._updateFlicker(game);

    // arrivals
    this._entryT -= dt;
    if (this._entryT <= 0) { this._entryT = 0.3; if (game.mode === 'play') this._checkEntry(game); }
  },

  _daylight(game) {
    const c = game.sky && game.sky.colors;
    return c ? clamp((c.hemi - 0.22) / 0.3, 0, 1) : 1;
  },

  _placeBlades() {
    for (const w of this.windmills) {
      this._e.set(0, w.facing, w.angle, 'YXZ');
      this._q.setFromEuler(this._e);
      this._m4.compose(w.hub, this._q, this._s.set(1, 1, 1));
      this.bladeMesh.setMatrixAt(w.i, this._m4);
    }
    this.bladeMesh.instanceMatrix.needsUpdate = true;
  },

  _animProps(dt, t, game, force) {
    const m4 = this._m4, q = this._q, e = this._e, p = this._p, s = this._s;
    // cats: slow breathing, tail flick, rare blink
    for (let i = 0; i < this.cats.length; i++) {
      const c = this.cats[i];
      const breathe = 1 + Math.sin(t * 1.4 + c.phase) * 0.02;
      const yaw = c.rotY + Math.sin(t * 0.13 + c.phase) * 0.2;
      e.set(0, yaw, 0, 'YXZ'); q.setFromEuler(e);
      m4.compose(p.set(c.x, c.y, c.z), q, s.set(1, breathe, 1));
      this.catBody.setMatrixAt(i, m4);
      const cs = Math.cos(yaw), sn = Math.sin(yaw);
      const wag = Math.sin(t * (1.3 + (i % 3) * 0.3) + c.phase) * 0.35;
      e.set(0, yaw + wag, 0, 'YXZ'); q.setFromEuler(e);
      m4.compose(p.set(c.x + -0.22 * sn, c.y + 0.1, c.z + -0.22 * cs), q, s.set(1, 1, 1));
      this.catTail.setMatrixAt(i, m4);
      if (!force) {
        c.blinkAt -= dt;
        if (c.blinkAt <= 0) { c.blinkT = 0.16; c.blinkAt = 3 + Math.random() * 6; }
        if (c.blinkT > 0) c.blinkT -= dt;
      }
      e.set(0, yaw, 0, 'YXZ'); q.setFromEuler(e);
      m4.compose(p.set(c.x + 0.215 * sn, c.y + 0.5 * breathe, c.z + 0.215 * cs), q, s.set(1, c.blinkT > 0 ? 0.12 : 1, 1));
      this.catEyes.setMatrixAt(i, m4);
    }
    // hens: pecking + slow turning
    for (let i = 0; i < this.chickens.length; i++) {
      const c = this.chickens[i];
      const k = Math.max(0, Math.sin(t * 1.1 + c.phase));
      const peck = Math.pow(k, 6) * 0.8;
      e.set(peck, c.rotY + Math.sin(t * 0.25 + c.phase) * 0.8, 0, 'YXZ'); q.setFromEuler(e);
      m4.compose(p.set(c.x, c.y, c.z), q, s.set(1, 1, 1));
      this.chickMesh.setMatrixAt(i, m4);
    }
    // cloth: heavy, slow swing with the wind
    const wind = game.physics.globalWind, calmK = 1 - (game.physics.calm || 0) * 0.6;
    const wx = wind.x * calmK, wz = wind.z * calmK;
    for (let i = 0; i < this.cloths.length; i++) {
      const c = this.cloths[i];
      const nz = wx * Math.sin(c.yaw) + wz * Math.cos(c.yaw);
      const lean = clamp(-nz * 0.05, -0.5, 0.5);
      const sw = Math.sin(t * 1.2 + c.phase) * 0.09 + lean;
      e.set(sw, c.yaw, Math.sin(t * 0.9 + c.phase) * 0.04, 'YXZ'); q.setFromEuler(e);
      m4.compose(p.set(c.x, c.y, c.z), q, s.set(c.w, c.h, 1));
      this.clothMesh.setMatrixAt(i, m4);
    }
    for (const m of this.propMeshes) m.instanceMatrix.needsUpdate = true;
  },

  _emit(dt, game, cam) {
    const P = this.puffs;
    for (const em of this.emitters) {
      const dx = em.x - cam.x, dz = em.z - cam.z;
      if (dx * dx + dz * dz > em.range * em.range) continue;
      em.acc += em.rate * dt;
      while (em.acc >= 1) { em.acc -= 1; P.emit(em.kind, em.x, em.y, em.z); }
    }
    // feast: ember sparks from every lit roof (공동 식탁, celebrate)
    const now = game.time;
    for (const key in this._festival) {
      const f = this._festival[key];
      if (now > f.until) { delete this._festival[key]; this._lightsDirty = true; continue; }
      if (!f.lanterns) continue;
      const v = this.villages[key];
      if (!v || v.center.distanceTo(cam) > 700) continue;
      f.acc += dt * v.houses.length * 0.5;
      while (f.acc >= 1) {
        f.acc -= 1;
        const h = this._byId.get(v.houses[Math.floor(Math.random() * v.houses.length)]);
        const src = h && (h.chimney || h.roof);
        if (src) P.emit('ember', src.x + (Math.random() - 0.5), src.y, src.z + (Math.random() - 0.5));
      }
    }
  },

  /** Trust of a native village (0 when unknown). */
  trustOf(key) {
    const def = VILLAGE_DEFS[key];
    if (!def?.trust) return 0;
    const v = this.game?.state?.trust?.[def.trust];
    return Number.isFinite(v) ? v : 0;
  },
  /** Night windows lit in a village: 1 + trust × 1.5 (rounded, clamped to the house count). */
  litCount(key) {
    const V = this.villages[key];
    if (!V) return 0;
    const def = VILLAGE_DEFS[key];
    if (!def.trust) return V.houses.length;
    const n = V.houses.length;
    const T = this.game?.sys?.trust;
    if (typeof T?.windowLights === 'function') {
      try { const v = T.windowLights(def.trust, n); if (Number.isFinite(v)) return clamp(Math.round(v), 0, n); } catch (_) { /* fall back */ }
    }
    return clamp(Math.round(1 + this.trustOf(key) * 1.5), 0, n);
  },

  _isNight(h) { return h >= 18.2 || h < 5.4; },

  _isLit(g, h, game) {
    const md = g.mode;
    const fest = g.village && this._festival[g.village];
    switch (md.type) {
      case 'flag': return !!game.flag(md.param) || game.mode === 'title';
      case 'postbox': return this._isNight(h);
      case 'night': return fest || this._isNight(h);
      case 'always': return true;
      case 'flicker': return true;
      case 'off': return !!fest;
      case 'trust': {
        if (fest || this._lightOverride === true) return true;
        if (this._lightOverride === false) return false;
        const hs = this._byId.get(md.house);
        return !!hs && hs.lightRank < this.litCount(md.village) && this._isNight(h);
      }
      default: break;
    }
    if (fest || this._lightOverride === true) return true;
    if (this._lightOverride === false) return false;
    if (md.type === 'evening') return h >= 17.5 && h < 23;
    if (md.type === 'allnight') return h >= 17.5 || h < 6;
    return false;
  },

  _colorFor(g, lit, gk) {
    const md = g.mode;
    if (!lit) {
      if (md.color === 'cold' || md.type === 'flicker') return [0.05 * gk, 0.055 * gk, 0.06 * gk];
      return g.village === 'binul' ? [0.13 * gk, 0.17 * gk, 0.24 * gk] : [0.07 * gk, 0.065 * gk, 0.06 * gk];
    }
    if (md.color === 'ember') return [EMBER_A[0], EMBER_A[1] + (EMBER_B[1] - EMBER_A[1]) * g.var, EMBER_A[2] + (EMBER_B[2] - EMBER_A[2]) * g.var];
    if (md.color === 'led') return LED_C;
    if (md.color === 'cold') return COLD_C;
    if (md.color === 'lamp') return LAMP_C;
    if (md.type === 'postbox') return POSTBOX_C;
    if (g.village === 'binul') {
      if (md.type === 'night') return LAMP_C;
      return [WARM_A[0], WARM_A[1] + (WARM_B[1] - WARM_A[1]) * g.var, WARM_A[2] + (WARM_B[2] - WARM_A[2]) * g.var];
    }
    if (g.village === 'bingmak') return LED_C;
    // native rice-paper windows: low hearth light
    return [0.95, 0.58 + 0.06 * g.var, 0.3];
  },

  _flickerK(g, t) {
    const s = (g.mode.seed || 0) * 1.37;
    const a = Math.sin(t * 23 + s * 5) + Math.sin(t * 7.3 + s) + Math.sin(t * 1.9 + s * 3);
    return a > 1.6 ? 0.15 : a > -0.6 ? 1 : 0.45;
  },

  _writeGroup(arr, g, c) {
    const end = (g.start + g.count) * 3;
    for (let i = g.start * 3; i < end; i += 3) { arr[i] = c[0]; arr[i + 1] = c[1]; arr[i + 2] = c[2]; }
  },

  _updateLights(game) {
    if (!this.winGeo) return;
    const h = game.sky ? game.sky.hours : 12;
    const day = this._daylight(game);
    const gk = 0.45 + 0.85 * day;
    const arr = this.winGeo.attributes.color.array;
    const t = game.time || 0;
    for (const hs of this.houses) hs.lit = false;
    for (const g of this.winGroups) {
      const lit = this._isLit(g, h, game);
      let c = this._colorFor(g, lit, gk);
      if (g.mode.type === 'flicker') { const k = this._flickerK(g, t); c = [c[0] * k, c[1] * k, c[2] * k]; }
      if (lit && g.mode.house) { const hs = this._byId.get(g.mode.house); if (hs) hs.lit = true; }
      this._writeGroup(arr, g, c);
    }
    const attr = this.winGeo.attributes.color;
    attr.clearUpdateRanges?.();
    attr.needsUpdate = true;
  },

  _updateFlicker(game) {
    const arr = this.winGeo.attributes.color.array;
    const attr = this.winGeo.attributes.color;
    const t = game.time || 0;
    attr.clearUpdateRanges?.();
    for (const g of this.flickerGroups) {
      const k = this._flickerK(g, t);
      if (k === g._k) continue;
      g._k = k;
      this._writeGroup(arr, g, [COLD_C[0] * k, COLD_C[1] * k, COLD_C[2] * k]);
      attr.addUpdateRange?.(g.start * 3, g.count * 3);
      attr.needsUpdate = true;
    }
  },

  _checkEntry(game) {
    const p = game.player.pos;
    for (const key of VILLAGE_KEYS) {
      const v = this.villages[key];
      const d = Math.hypot(p.x - v.center.x, p.z - v.center.z);
      if (!this._inside[key]) {
        if (d < v.radius && p.y - v.center.y < 120) {
          this._inside[key] = true;
          const first = !game.flag('visited.' + key);
          if (first) game.setFlag('visited.' + key, true);
          game.events.emit('village:enter', { key, name: v.name, first, harvested: v.harvested });
          const last = this._lastBanner[key] ?? -Infinity;
          if (!game.cutsceneDepth && (first || game.time - last > BANNER_COOLDOWN)) {
            this._lastBanner[key] = game.time;
            game.ui?.showBanner?.(v.name, v.sub, 3.2);
            if (first) game.audio?.sfx?.('discover', { volume: 0.4 });
          }
        }
      } else if (d > v.radius + 40) {
        this._inside[key] = false;
        game.events.emit('village:leave', { key, name: v.name });
      }
    }
  },

  _resetSession(game) {
    this._festival = {};
    this._lightOverride = null;
    this._lastBanner = {};
    const p = game.player && game.player.pos;
    for (const key of VILLAGE_KEYS) {
      const v = this.villages[key];
      this._inside[key] = !!p && Math.hypot(p.x - v.center.x, p.z - v.center.z) < v.radius + 40;
    }
    this._lightsDirty = true;
  },
  onNewGame(state, game) { this._resetSession(game); this._plazaLook(state?.mode === 'open'); },
  onLoad(state, game) { this._resetSession(game); this._plazaLook(state?.mode === 'open'); },
  /** 자유 탐험: 화덕을 둘러싼 돌바닥의 꼭짓점 색만 밝힌다(이야기 모드로 돌아가면 원래 색). 메시와 재질은 그대로라 드로콜이 늘지 않는다. */
  _plazaLook(open) {
    if (!!this._plazaOpen === open) return;
    this._plazaOpen = open;
    for (const P of this._plazas || []) {
      const col = P.cluster.mesh?.geometry?.attributes?.color;
      if (!col) continue;
      const a = P.from * 3, b = P.to * 3, arr = col.array;
      if (!P.base) P.base = arr.slice(a, b);
      for (let i = a; i < b; i++) arr[i] = P.base[i - a] * (open ? P.gain : 1);
      col.needsUpdate = true;
    }
  },

  // ================================================================ public API
  /** Resolve an old Tailwind key (sallang, mulbi, guriul, mossnest, gimseorim) to the new one. */
  keyOf(key) { return VILLAGE_DEFS[key] ? key : OLD_VILLAGE_KEYS[key] || key; },
  /** House record by id ('yeommak-03'). */
  houseById(id) { return this._byId ? this._byId.get(id) || null : null; },
  /** All house records of a village key ('yeommak' | 'soeul' | 'iki' | 'bingmak' | 'binul'; old keys accepted). */
  housesIn(key) { const k = this.keyOf(key); return this.houses.filter((h) => h.village === k); },
  /** Force all house windows on (true) / off (false); null returns to the schedule (and 신뢰). */
  setLights(on) { this._lightOverride = on === true ? true : on === false ? false : null; this._lightsDirty = true; },
  /** Nearest house whose door or keepsake shelf is within maxDist of pos. */
  nearestHouse(pos, maxDist = 6) {
    let best = null, bd = maxDist;
    for (const h of this.houses) {
      const d = Math.min(h.door ? h.door.distanceTo(pos) : Infinity, h.mailbox ? h.mailbox.distanceTo(pos) : Infinity);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  },
  /** Village key containing (x,z) or null. */
  villageAt(x, z) {
    for (const key of VILLAGE_KEYS) { const v = this.villages[key]; if (Math.hypot(x - v.center.x, z - v.center.z) < v.radius + 10) return key; }
    return null;
  },
  /** Landmarks of a village, optionally of one kind. */
  landmarksOf(key, kind) { const v = this.villages[this.keyOf(key)]; return v ? v.landmarks.filter((l) => !kind || l.kind === kind) : []; },
  /** True inside a warm zone (빙막 camp hearth). */
  inWarmZone(x, y, z) {
    for (const w of this.warmZones) {
      const dx = x - w.x, dz = z - w.z;
      if (dx * dx + dz * dz < w.r * w.r && y - height(w.x, w.z) < 12) return true;
    }
    return false;
  },
  /** Keep-out discs for other systems' scatter (vegetation, rocks…). */
  isBlocked(x, z, pad = 0) {
    for (const b of this.blockers) { const r = b.r + pad; if ((x - b.x) * (x - b.x) + (z - b.z) * (z - b.z) < r * r) return true; }
    return false;
  },
  /** Feast: every window of the village lit + ember sparks from the roofs (공동 식탁). */
  festival(key, seconds = 90, lanterns = true) {
    const k = this.keyOf(key);
    if (!this.villages[k]) return;
    this._festival[k] = { until: (this.game ? this.game.time : 0) + seconds, lanterns, acc: 0 };
    this._lightsDirty = true;
  },
  /** Every village at once (불씨 ending). */
  celebrate(seconds = 120) { for (const key of VILLAGE_KEYS) if (key !== 'binul') this.festival(key, seconds, true); },
  /** Korean description pieces for one house (keepsake clue helpers for delivery/dialog). */
  describe(id) {
    const h = this.houseById(id);
    if (!h) return null;
    const T = h.tags;
    const style = VILLAGE_DEFS[h.village]?.style;
    const native = style !== 'sallang';
    const countKo = ['', '하나', '둘', '셋', '넷', '다섯'][h.landmarkCount] || String(h.landmarkCount);
    const roof = style === 'tent' ? `${TARP_KO[T.roof]} 방수포 천막`
      : native ? `용마루에 ${CLOTH_KO[T.roof]} 천을 묶은 초가`
        : `${ROOF_KO[T.roof]} 지붕(${ROOF_PATTERN_KO[T.roof]})`;
    return {
      village: h.villageName,
      landmark: T.landmarkOrder ? `${LANDMARK_KO[T.landmark]} ${countKo} 중 ${ORDER_KO[T.landmarkOrder]}` : LANDMARK_KO[T.landmark],
      roof,
      door: style === 'tent' ? '천막 입구' : `${(native ? NATIVE_DOOR_KO : DOOR_KO)[T.door]} 문`,
      smoke: T.smoke ? (style === 'tent' ? '연통에서 연기가 나는' : '굴뚝에서 연기가 나는') : '연기가 없는',
      light: LIGHT_KO[T.light] || '',
      yard: (native ? NATIVE_YARD_KO : YARD_KO)[T.yard],
      floors: T.floors === 2 ? (native ? '다락이 있는' : '2층') : (native ? '낮은' : '1층'),
      resident: h.resident,
      empty: h.noResident,
    };
  },
  /** Greedy clue tag list for a house (null if impossible — never for generated villages). */
  clueTags(id) { const h = this.houseById(id); return h ? greedyClue(h, this.houses, 4, h.clueKeys) : null; },
};
