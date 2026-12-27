// 동료 (GDD 15.2, 28.4): 잿불(잿빛 사냥개), 서지한(전직 구급대원), 4번째 정원(윤채 기본 / 노병태 / 강보름).
//  - 이동은 game.sys.steer(공용 지면 이동·장애물 회피)를 쓰고, 없으면 같은 규칙의 내부 이동으로 대신한다.
//  - 전투 보조는 최소: 대상에게 4초마다 1회 공격(피해 8, enemies.applyHit), 체력 30% 미만이면 후퇴.
//  - 잿불: 냄새 추적. 숨은 적과 유품 쪽으로 재 냄새 길(재 가루 입자)을 보여 준다(전작 반짝이 guide 로직).
//  - 서지한: 응급처치. 원주민 약초를 배우기 전에는 30% 실패.
//  - 4번째 동료: 등불을 든다(가짜 빛, 광원 추가 없음). 적의 주의를 끈다(aggroTargets()).
//  - 체력 0이면 쓰러짐. 불씨터에서 쉬거나 되감기면 일어난다. 서지한은 전투 밖에서 쓰러진 동료를 일으킬 수 있다.
//
// Public API (game.sys.companions):
//   add(id, {silent}) = join(id) / remove(id, {reason}) = leave(id) / has(id) / list() → 동료 객체 배열(보스 B1 '달기' 등이 읽음)
//   get(id), ids(), quotaMate(), hitCompanion(id, atk) = hurt(id, dmg, src), healAll(), reviveAll(), place(id, x, z, yaw), hold(id, on)
//   pose(i) (photo: i < 0 풀기), gone(id) → flag 'taken.<id>' / 'boreum.harvested' 로 떠난 동료인가
//  - npcs 핸들이 같은 id의 NPC를 follow(true)로 데리고 다니는 동안(각본 호위)은 동료 모형을 숨기고 그 NPC 자리를 따른다.
//   aggroTargets() → [{id, pos, weight, lantern}], guide(vec3|null), sniff(), setHerbKnowledge(on), aidFailChance()
//   jaebul = { guide, clearGuide, sniff }  (퀘스트 호환)
// Events: companion:joined{id}, companion:left{id, reason}, companion:downed{id}, companion:revived{id},
//         companion:attack{id, target}, companion:aid{id, ok, target}, companion:scent{kind, pos}, companion:hurt{id, dmg, hp}
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { patchRestore, patchCharacter } from '../world/restore.js';
import { physics } from '../world/physicsWorld.js';

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _e = new THREE.Euler(), _m = new THREE.Matrix4(), _s = new THREE.Vector3(), _p = new THREE.Vector3();
const TAU = Math.PI * 2;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const angDiff = (a, b) => { let d = (b - a) % TAU; if (d > Math.PI) d -= TAU; if (d < -Math.PI) d += TAU; return d; };

// ================================================================== definitions
const MATES = ['yunchae', 'byeongtae', 'boreum'];
export const COMPANION_DEFS = {
  jaebul: {
    id: 'jaebul', name: '잿불', kind: 'dog', role: 'hound', hpMax: 80, radius: 0.38, height: 0.8,
    walk: 2.6, run: 7.4, slot: [-1.5, -0.6],
    attack: { dmg: 8, poise: 6, every: 4, reach: 1.5, windup: 0.3 },
  },
  jihan: {
    id: 'jihan', name: '서지한', kind: 'human', role: 'medic', hpMax: 120, radius: 0.4, height: 1.76,
    walk: 2.2, run: 6.0, slot: [1.4, 1.7],
    attack: { dmg: 8, poise: 5, every: 4, reach: 1.8, windup: 0.42 },
    look: { jacket: '#3c4452', pants: '#2c2d31', skin: '#a8917f', hair: '#262321', accent: '#8e9196', extra: 'bag' },
  },
  yunchae: {
    id: 'yunchae', name: '윤채', kind: 'human', role: 'mate', hpMax: 90, radius: 0.36, height: 1.62,
    walk: 2.2, run: 5.8, slot: [-1.2, 2.5], lantern: true,
    look: { jacket: '#575b4d', pants: '#3a3f4a', skin: '#ad9584', hair: '#211d1b', accent: '#c8c4ba', extra: 'earphone', longHair: true },
  },
  byeongtae: {
    id: 'byeongtae', name: '노병태', kind: 'human', role: 'mate', hpMax: 70, radius: 0.4, height: 1.66,
    walk: 1.6, run: 4.0, slot: [-1.2, 2.5], lantern: true,
    look: { jacket: '#5a4a3d', pants: '#3b3631', skin: '#9d8676', hair: '#8a8580', accent: '#4a3c31', extra: 'cap', stoop: 0.18 },
  },
  boreum: {
    id: 'boreum', name: '강보름', kind: 'human', role: 'mate', hpMax: 85, radius: 0.36, height: 1.64,
    walk: 2.3, run: 6.0, slot: [-1.2, 2.5], lantern: true,
    look: { jacket: '#67676b', pants: '#2f3036', skin: '#b09a8a', hair: '#3a2f2b', accent: '#cfe3ff', extra: 'phone', hood: true },
  },
};

const LINES = {
  jaebul: {
    join: ['잿불이 냄새를 맡더니 당신 곁에 선다.'],
    downed: ['잿불이 쓰러졌다. 숨은 붙어 있다.'],
    retreat: ['잿불이 꼬리를 말고 물러선다.'],
    keepsake: ['잿불이 땅에 코를 박고 한 방향을 가리킨다.'],
    enemy: ['잿불이 낮게 으르렁거린다. 무언가 숨어 있다.'],
    revive: ['잿불이 몸을 털고 일어난다.'],
  },
  jihan: {
    join: ['같이 가요. 다친 사람은 내가 볼게요.'],
    aidStart: ['잠깐, 움직이지 마요.', '지혈부터 해요.'],
    aidOk: ['됐어요. 오래는 못 버텨요.', '숨 천천히 쉬어요.'],
    aidFail: ['…손이 미끄러졌어요. 다음엔 제대로 할게요.', '이 몸은 붕대가 안 먹어요. 처음 보는 상처예요.'],
    reviveOk: ['일어나. 아직이야.'],
    reviveFail: ['맥이 안 잡혀요. 조금만 더 쉬게 둬요.'],
    downed: ['나 신경 쓰지 말고 가요…'],
    retreat: ['나 빠질게요. 버텨요.'],
    revive: ['괜찮아요. 다시 갈 수 있어요.'],
  },
  yunchae: {
    join: ['등은 내가 들게요. 앞만 봐요.'],
    night: ['어두워요. 등 가까이 있어요.', '불빛 따라오는 소리가 나요. 저쪽으로 끌어 볼게요.'],
    downed: ['괜찮아요… 등만, 등만 꺼지지 않게…'],
    retreat: ['저 좀 뒤로 갈게요.'],
    revive: ['…나 또 살아 있네요.'],
  },
  byeongtae: {
    join: ['늙은이 걱정은 마시오. 불은 내가 들겠소.'],
    night: ['밤길은 늙은 눈이 더 밝소.', '이 불 보고 몰려들 거요. 내 쪽으로 오라지.'],
    downed: ['허… 다리가 말을 안 듣네.'],
    retreat: ['뒤로 좀 빠지겠소.'],
    revive: ['아직 안 죽었다.'],
  },
  boreum: {
    join: ['같이 가요. 지금 보는 사람이 꽤 많거든요.'],
    night: ['불 켜 둘게요. 화면엔 이게 더 잘 나와요.', '이쪽 봐, 이쪽. 그래, 나 보라고.'],
    downed: ['이거… 방송 끊기면 안 되는데…'],
    retreat: ['나 빠질게요, 진짜로.'],
    revive: ['살았다. 다들 봤죠.'],
  },
};

const AID_COOLDOWN = 75, REVIVE_COOLDOWN = 20, SNIFF_COOLDOWN = 32;
const COMBAT_RANGE = 14, LOSE_RANGE = 26, TELEPORT_DIST = 45;
const RETREAT_FRAC = 0.3, OOC_REGEN = 0.5, OOC_REGEN_CAP = 0.6;
const TRAIL_N = 28;

// ================================================================== geometry helpers
function colorize(g, color) {
  const c = new THREE.Color(color);
  const n = g.attributes.position.count;
  const a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  return g;
}
function part(geo, color, pos = [0, 0, 0], rot = [0, 0, 0], scl = [1, 1, 1]) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  if (g !== geo) geo.dispose();
  g.deleteAttribute('uv');
  _q.setFromEuler(_e.set(rot[0], rot[1], rot[2]));
  _m.compose(_p.set(pos[0], pos[1], pos[2]), _q, _s.set(scl[0], scl[1], scl[2]));
  g.applyMatrix4(_m);
  return colorize(g, color);
}
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, s = 6) => new THREE.CylinderGeometry(rt, rb, h, s);
const cone = (r, h, s = 4) => new THREE.ConeGeometry(r, h, s);
function merged(parts) {
  const g = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}
/** Limb box with its pivot at the top (y=0 down to y=-1), so instance scale.y = length. */
function limbGeo(w, d) {
  const g = new THREE.BoxGeometry(w, 1, d);
  g.translate(0, -0.5, 0);
  g.deleteAttribute('uv');
  return g;
}

function glowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,176,112,0.9)');
  gr.addColorStop(0.35, 'rgba(255,122,42,0.35)');
  gr.addColorStop(1, 'rgba(255,122,42,0)');
  x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// ================================================================== models
function buildDog(sys) {
  const ash = '#625d57', dark = '#423e3a', belly = '#77716a', nose = '#1d1a18';
  const root = new THREE.Group();
  const body = new THREE.Mesh(merged([
    part(box(0.28, 0.3, 0.8), ash, [0, 0.6, -0.02]),
    part(box(0.3, 0.34, 0.3), dark, [0, 0.64, 0.3]),            // chest
    part(box(0.2, 0.12, 0.62), belly, [0, 0.44, 0]),             // lean belly
    part(box(0.06, 0.06, 0.5), dark, [0, 0.66, -0.55], [0.9, 0, 0]), // tail, held low
    part(box(0.12, 0.2, 0.18), ash, [0, 0.72, 0.46], [-0.5, 0, 0]), // neck
  ]), sys.mat);
  body.castShadow = true;
  const head = new THREE.Group();
  head.position.set(0, 0.82, 0.55);
  const headMesh = new THREE.Mesh(merged([
    part(box(0.2, 0.18, 0.22), ash, [0, 0, 0]),
    part(box(0.12, 0.1, 0.2), dark, [0, -0.04, 0.18]),
    part(box(0.05, 0.04, 0.04), nose, [0, -0.01, 0.29]),
    part(cone(0.05, 0.14), dark, [0.07, 0.13, -0.04], [-0.35, 0, -0.2]),
    part(cone(0.05, 0.14), dark, [-0.07, 0.13, -0.04], [-0.35, 0, 0.2]),
  ]), sys.mat);
  headMesh.castShadow = true;
  const eyes = new THREE.Mesh(merged([
    part(box(0.035, 0.022, 0.01), '#ff7a2a', [0.055, 0.03, 0.111]),
    part(box(0.035, 0.022, 0.01), '#ff7a2a', [-0.055, 0.03, 0.111]),
  ]), sys.glowMat);
  head.add(headMesh, eyes);
  const legs = new THREE.InstancedMesh(limbGeo(0.075, 0.08), sys.mat, 4);
  legs.castShadow = true;
  legs.frustumCulled = false;
  const lc = new THREE.Color(dark);
  for (let i = 0; i < 4; i++) legs.setColorAt(i, lc);
  root.add(body, head, legs);
  return {
    root, body, head, legs,
    hips: [[0.1, 0.5, 0.3], [-0.1, 0.5, 0.3], [0.1, 0.5, -0.32], [-0.1, 0.5, -0.32]], legLen: 0.5,
  };
}

function buildHuman(sys, def) {
  const L = def.look;
  const s = def.height / 1.76;
  const root = new THREE.Group();
  const inner = new THREE.Group();
  inner.scale.setScalar(s);
  root.add(inner);
  const parts = [
    part(box(0.42, 0.58, 0.24), L.jacket, [0, 1.16, 0]),
    part(box(0.36, 0.2, 0.22), L.pants, [0, 0.86, 0]),
    part(box(0.12, 0.08, 0.12), L.skin, [0, 1.48, 0]),
    part(box(0.22, 0.26, 0.24), L.skin, [0, 1.63, 0.01]),
    part(box(0.24, 0.1, 0.26), L.hair, [0, 1.77, -0.005]),
    part(box(0.24, 0.18, 0.06), L.hair, [0, 1.66, -0.12]),
  ];
  if (L.longHair) parts.push(part(box(0.22, 0.28, 0.06), L.hair, [0, 1.5, -0.13]));
  if (L.extra === 'bag') {
    parts.push(part(box(0.43, 0.04, 0.25), L.accent, [0, 1.06, 0]));          // reflective stripe
    parts.push(part(box(0.16, 0.16, 0.1), '#4c3a33', [0.26, 0.9, 0.02]));      // first-aid bag
    parts.push(part(box(0.03, 0.5, 0.03), '#4c3a33', [0.12, 1.16, 0.12], [0, 0, 0.5]));
  } else if (L.extra === 'earphone') {
    parts.push(part(box(0.012, 0.36, 0.012), L.accent, [0.1, 1.42, 0.13], [0.1, 0, 0.08]));
  } else if (L.extra === 'cap') {
    parts.push(part(cyl(0.15, 0.15, 0.06, 8), L.accent, [0, 1.79, 0.01]));
    parts.push(part(box(0.2, 0.02, 0.1), L.accent, [0, 1.765, 0.15]));
    parts.push(part(cyl(0.018, 0.018, 0.9, 5), '#3b2f26', [0.3, 0.45, 0.12]));   // cane
  } else if (L.extra === 'phone') {
    parts.push(part(box(0.07, 0.12, 0.012), L.accent, [-0.12, 1.12, 0.14]));
  }
  if (L.hood) parts.push(part(box(0.3, 0.16, 0.12), L.jacket, [0, 1.48, -0.15]));
  const body = new THREE.Mesh(merged(parts), sys.mat);
  body.castShadow = true;
  if (L.stoop) { body.rotation.x = L.stoop; body.position.z = -0.08; }
  const limbs = new THREE.InstancedMesh(limbGeo(0.12, 0.13), sys.mat, 4);
  limbs.castShadow = true;
  limbs.frustumCulled = false;
  const cj = new THREE.Color(L.jacket), cp = new THREE.Color(L.pants);
  limbs.setColorAt(0, cj); limbs.setColorAt(1, cj); limbs.setColorAt(2, cp); limbs.setColorAt(3, cp);
  inner.add(body, limbs);
  const m = {
    root, inner, body, limbs, scale: s,
    joints: [[0.27, 1.42, 0, 0.6], [-0.27, 1.42, 0, 0.6], [0.1, 0.82, 0, 0.8], [-0.1, 0.82, 0, 0.8]], // x,y,z,len
  };
  if (def.lantern) {
    const lamp = new THREE.Mesh(merged([
      part(box(0.12, 0.02, 0.12), '#2a2420', [0, 0.11, 0]),
      part(box(0.12, 0.02, 0.12), '#2a2420', [0, -0.11, 0]),
      part(box(0.09, 0.18, 0.09), '#ff7a2a', [0, 0, 0]),
      part(box(0.01, 0.12, 0.01), '#2a2420', [0, 0.18, 0]),
    ]), sys.glowMat);
    const halo = new THREE.Sprite(sys.haloMat);
    halo.scale.set(1.6, 1.6, 1);
    lamp.add(halo);
    root.add(lamp);
    m.lamp = lamp; m.halo = halo;
  }
  return m;
}

// ================================================================== companion entity
class Companion {
  constructor(sys, def) {
    this.sys = sys;
    this.def = def;
    this.id = def.id;
    this.name = def.name;
    this.isCompanion = true;
    this.radius = def.radius;
    this.height = def.height;
    this.hpMax = def.hpMax;
    this.hp = def.hpMax;
    this.downed = false;
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.speed = 0;
    this.mode = 'follow';    // follow | engage | retreat | aid | sniff | point | guide | downed | hold
    this.target = null;      // enemy entity
    this.atkT = 1 + Math.random();
    this.windT = 0;
    this.flinchT = 0;
    this.phase = Math.random() * TAU;
    this.aidT = 20; this.reviveT = 0; this.actT = 0; this.actTarget = null;
    this.lineT = 0;
    this.held = false;
    this.offAng = (Math.random() - 0.5) * 1.6;
    this._seenAtk = new WeakMap();
    this.m = def.kind === 'dog' ? buildDog(sys) : buildHuman(sys, def);
    this.m.root.visible = false;
    sys.game.scene.add(this.m.root);
  }

  get alive() { return !this.downed; }
  get hpFrac() { return this.hpMax > 0 ? this.hp / this.hpMax : 0; }

  /** Same shape as the player's receiveHit for enemies/bosses that attack companions. */
  receiveHit(atk = {}) { return this.sys.hitCompanion(this.id, atk); }
  applyHit(hit = {}) { return this.sys.hitCompanion(this.id, hit); }

  place(x, z, yaw) {
    const y = physics.groundAt(x, z, this.sys.game.player.pos.y + 3).y;
    const py = this.sys.game.player.pos.y;
    this.pos.set(x, Number.isFinite(y) && y > py - 40 ? y : py, z);
    this.vel.set(0, 0, 0);
    if (yaw != null) this.yaw = yaw;
  }

  dispose() {
    this.m.root.removeFromParent();
    this.m.root.traverse((o) => { if (o.geometry) o.geometry.dispose(); });
  }
}

// ================================================================== system
export const companionsSystem = {
  name: 'companions',
  active: [],

  init(game) {
    this.game = game;
    this.mat = patchCharacter(patchRestore(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })), { key: 'comp' }); // 인물 보조광·테두리
    this.mat.name = 'companions.body';
    this.glowMat = new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false });
    this.haloMat = new THREE.SpriteMaterial({ map: glowTexture(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.55 });
    this.active = [];
    this._byId = new Map();
    this._herbs = false;
    this._t = 0;
    this._lastPlayer = new THREE.Vector3();
    this._nightLine = -1;
    this._sniffT = 12;
    this._guide = null;      // { pos:Vector3, kind, until }
    this._steerWarned = false;

    // scent trail (ash motes from 잿불's nose toward a hidden thing)
    const tg = new THREE.OctahedronGeometry(0.07, 0);
    this.trailMat = new THREE.MeshBasicMaterial({ color: '#b3ada3', transparent: true, opacity: 0.6, depthWrite: false });
    this.trail = new THREE.InstancedMesh(tg, this.trailMat, TRAIL_N);
    this.trail.frustumCulled = false;
    this.trail.count = 0;
    this.trail.visible = false;
    game.scene.add(this.trail);
    this._trailK = 0;

    this._injectCss();
    this._buildHud(game);

    const self = this;
    this.jaebul = {
      guide: (v) => self.guide(v),
      clearGuide: () => self.guide(null),
      sniff: () => self.sniff(),
    };

    const ev = game.events;
    ev.on('rest', () => this.reviveAll(true));
    ev.on('player:revive', () => this.reviveAll(true));
    ev.on('rewind:done', () => this.reviveAll(true));
    ev.on('player:respawn', () => this._snapAll());
    ev.on('interior', () => this._snapAll());
    ev.on('flag', (e) => {
      if (!e) return;
      if (e.key === 'herbs.learned' || e.key === 'jihan.herbs') this._herbs = !!e.value || this._herbs;
      // story: 'taken.<id>' (5화 약관 결과) / 'boreum.harvested' → that companion is gone for good
      if (e.value && typeof e.key === 'string') {
        if (e.key === 'boreum.harvested') this.remove('boreum', { reason: 'taken' });
        else if (e.key.startsWith('taken.')) { const id = e.key.slice(6); if (COMPANION_DEFS[id]) this.remove(id, { reason: 'taken' }); }
      }
    });
  },

  // ---------------------------------------------------------------- state
  onNewGame(state) { this._clear(); this._ensure(state); },
  onLoad(state) {
    this._clear();
    this._ensure(state);
    state.companions = state.companions.filter((id) => !this.gone(id));
    for (const id of state.companions.slice()) this._spawn(id, true);
    const hp = state.companionHp || {};
    for (const c of this.active) {
      const s = hp[c.id];
      if (s) { c.hp = clamp(+s.hp || c.hpMax, 0, c.hpMax); c.downed = !!s.downed; if (c.downed) c.hp = 0; }
    }
    this._herbs = !!(state.flags['herbs.learned'] || state.flags['jihan.herbs']);
    this._snapAll();
  },
  onSave(state) {
    this._ensure(state);
    state.companions = this.active.map((c) => c.id);
    const hp = {};
    for (const c of this.active) hp[c.id] = { hp: Math.round(c.hp), downed: c.downed };
    state.companionHp = hp;
  },
  _ensure(state) {
    if (!Array.isArray(state.companions)) state.companions = [];
    state.companions = state.companions.filter((id) => COMPANION_DEFS[id]);
    if (!state.companionHp || typeof state.companionHp !== 'object') state.companionHp = {};
  },
  _clear() {
    for (const c of this.active) c.dispose();
    this.active = [];
    this._byId.clear();
    this._guide = null;
    this.trail.visible = false;
  },

  // ---------------------------------------------------------------- public API
  /** The fourth quota member chosen in chapter 2 (GDD 15.2): 윤채 unless someone else was saved. */
  quotaMate() {
    const f = this.game.state?.flags || {};
    const v = f['quota.fourth'] || f['ch2.fourth'] || f['fourth'];
    return MATES.includes(v) ? v : 'yunchae';
  },
  _resolve(id) { return id === 'mate' || id === 'fourth' ? this.quotaMate() : id; },

  /** Taken by the 약관 (flag 'taken.<id>') or harvested (강보름): never rejoins. */
  gone(id) {
    id = this._resolve(id);
    const f = this.game.state?.flags || {};
    return !!f['taken.' + id] || (id === 'boreum' && !!f['boreum.harvested']);
  },
  has(id) { return this._byId.has(this._resolve(id)); },
  ids() { return this.active.map((c) => c.id); },
  /** Live companion objects (pos, hp, hpMax, downed, alive, radius, height, receiveHit). Bosses read this. */
  list() { return this.active.slice(); },
  get(id) { return this._byId.get(this._resolve(id)) || null; },

  add(id, { silent = false } = {}) {
    id = this._resolve(id);
    if (!COMPANION_DEFS[id] || this.has(id) || this.gone(id)) return false;
    // only one quota mate walks with you
    if (COMPANION_DEFS[id].role === 'mate') for (const c of this.active.slice()) if (c.def.role === 'mate') this.remove(c.id, { reason: 'replaced', silent: true });
    const c = this._spawn(id, false);
    const st = this.game.state;
    if (!st.companions.includes(id)) st.companions.push(id);
    if (!silent) {
      this._line(c, 'join', true);
      this._sfx('quest', { volume: 0.4 });
    }
    this.game.events.emit('companion:joined', { id });
    return true;
  },

  /** reason: 'taken'(5화 약관 결과) | 'left' | 'replaced' … */
  remove(id, { reason = 'left', silent = false } = {}) {
    id = this._resolve(id);
    const c = this._byId.get(id);
    if (!c) return false;
    c.dispose();
    this.active = this.active.filter((x) => x !== c);
    this._byId.delete(id);
    const st = this.game.state;
    st.companions = (st.companions || []).filter((x) => x !== id);
    if (st.companionHp) delete st.companionHp[id];
    if (!silent && reason === 'taken') this.game.ui?.subtitle?.(`${c.name}의 자리가 비었다.`, 3.5);
    this.game.events.emit('companion:left', { id, reason });
    return true;
  },
  /** Story names (A7 quests._join/_leave call join/leave first). */
  join(id, opts) { return this.add(id, opts); },
  leave(id, opts) { return this.remove(id, opts); },

  _spawn(id, quiet) {
    const def = COMPANION_DEFS[id];
    const c = new Companion(this, def);
    this.active.push(c);
    this._byId.set(id, c);
    this._placeNearPlayer(c, quiet);
    c.m.root.visible = true;
    return c;
  },

  /** Damage a companion (enemy/boss attacks). atk: number | {dmg}. Returns {result, dmg}. */
  hitCompanion(id, atk = {}) {
    const c = this.get(id);
    if (!c || c.downed) return { result: 'ignored', dmg: 0 };
    const dmg = Math.max(0, typeof atk === 'number' ? atk : (atk.dmg ?? 10));
    c.hp = Math.max(0, c.hp - dmg);
    c.flinchT = 0.35;
    this.game.events.emit('companion:hurt', { id: c.id, dmg, hp: c.hp });
    if (c.hp <= 0) { this._down(c); return { result: 'dead', dmg }; }
    return { result: 'hit', dmg };
  },

  /** Boss mate hook (bosses.hitMate fallback): hurt(id, dmg, src). */
  hurt(id, dmg = 10, src = null) { return this.hitCompanion(id, { dmg: +dmg || 0, attacker: src }); },

  /** Photo mode pose: i ≥ 0 stand still and face the camera, i < 0 release. */
  pose(i) {
    const cam = this.game.camera?.position;
    for (const c of this.active) {
      if (c.downed) continue;
      c._posed = i >= 0;
      c.held = i >= 0;
      if (i >= 0 && cam) c.yaw = Math.atan2(cam.x - c.pos.x, cam.z - c.pos.z);
    }
  },

  healAll(frac = 1) { for (const c of this.active) if (!c.downed) c.hp = Math.min(c.hpMax, c.hp + c.hpMax * frac); },

  /** Revive everyone (rest / rewind). near: put them by the player. */
  reviveAll(near = true) {
    for (const c of this.active) {
      const was = c.downed;
      c.downed = false;
      c.hp = c.hpMax;
      c.mode = 'follow';
      c.target = null;
      if (near) this._placeNearPlayer(c, true);
      if (was) this.game.events.emit('companion:revived', { id: c.id });
    }
  },

  /** Any standing companion within r of pos (stats: '곁에 동료' traits). */
  anyNear(pos, r = 8) {
    for (const c of this.active) if (!c.downed && c.pos.distanceToSquared(pos) <= r * r) return true;
    return false;
  },
  nearPlayer(r = 8) { return this.anyNear(this.game.player.pos, r); },

  place(id, x, z, yaw) { const c = this.get(id); if (c) c.place(x, z, yaw); },
  /** Freeze a companion in place (cutscene staging). */
  hold(id, on = true) { const c = this.get(id); if (c) c.held = !!on; },

  /** For enemy AI: companions that pull attention. The lantern carrier pulls hardest at night. */
  aggroTargets() {
    const out = this._aggro || (this._aggro = []);
    out.length = 0;
    const night = !!this.game.sky?.isNight;
    for (const c of this.active) {
      if (c.downed) continue;
      const lit = !!c.def.lantern;
      out.push({ id: c.id, pos: c.pos, entity: c, lantern: lit, weight: lit ? (night ? 1.8 : 1.2) : (c.mode === 'engage' ? 0.8 : 0.3) });
    }
    return out;
  },

  setHerbKnowledge(on = true) { this._herbs = !!on; if (on) this.game.setFlag('herbs.learned', true); },
  aidFailChance() {
    const st = this.game.state;
    const knows = this._herbs || !!st.flags['herbs.learned'] || (st.trust?.yeommak || 0) >= 2 || (st.trust?.iki || 0) >= 1;
    return knows ? 0 : 0.3;
  },

  /** Lead the player toward a point (quests). null clears. */
  guide(v) {
    if (!v) { this._guide = null; return; }
    const g = this._guide || (this._guide = { pos: new THREE.Vector3(), kind: 'guide', until: Infinity });
    g.pos.set(v.x, v.y ?? physics.groundAt(v.x, v.z).y, v.z);
    g.kind = 'guide'; g.until = Infinity;
    const d = this.get('jaebul');
    if (d && !d.downed) d.mode = 'guide';
  },

  /** 잿불 sniffs for the nearest keepsake or hidden enemy. Returns what was found or null. */
  sniff() {
    const d = this.get('jaebul');
    if (!d || d.downed || this._inCombat()) return null;
    const found = this._scentTarget(d);
    if (!found) return null;
    const g = this._guide || (this._guide = { pos: new THREE.Vector3(), kind: 'keepsake', until: 0 });
    g.pos.copy(found.pos);
    g.kind = found.kind;
    g.until = this._t + 12;
    d.mode = 'sniff';
    d.actT = 1.2;
    this._sniffT = SNIFF_COOLDOWN;
    this._line(d, found.kind === 'enemy' ? 'enemy' : 'keepsake', true);
    if (found.kind === 'enemy') this._sfx('houndGrowl', { volume: 0.5 });
    this.game.events.emit('companion:scent', { kind: found.kind, pos: g.pos.clone() });
    return found;
  },

  // ---------------------------------------------------------------- helpers
  _placeNearPlayer(c, quiet) {
    const p = this.game.player;
    const [side, back] = c.def.slot;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    c.place(p.pos.x - fz * side - fx * (back + 0.8), p.pos.z + fx * side - fz * (back + 0.8), p.yaw);
    c.target = null;
    if (!quiet) c.mode = 'follow';
  },
  _snapAll() { for (const c of this.active) if (!c.downed) this._placeNearPlayer(c, true); this._lastPlayer.copy(this.game.player.pos); },

  /** Enemies near the player (enemies.nearby when present, else hittables). */
  _enemies() {
    const E = this.game.sys.enemies;
    let list = null;
    try {
      if (typeof E?.nearby === 'function') list = E.nearby(this.game.player.pos, LOSE_RANGE + 40);
      else list = E?.hittables?.() || null;
    } catch (_) { list = null; }
    return Array.isArray(list) ? list : [];
  },
  _isAggro(e) {
    if (!e) return false;
    if (e.aggro === true || e.alerted === true) return true;
    if (e.target && (e.target === this.game.player || e.target.isCompanion)) return true;
    const s = e.state || e.fsm || '';
    return ['alert', 'chase', 'approach', 'circle', 'strafe', 'flank', 'attack', 'windup', 'active', 'recovery', 'reposition', 'search', 'hunt'].includes(s);
  },
  _inCombat() {
    const p = this.game.player;
    if (p.lockTarget && p.lockTarget.alive !== false) return true;
    if (this.game.sys.bosses?.active) return true;
    for (const e of this._enemies()) {
      if (e.alive === false) continue;
      const dx = e.pos.x - p.pos.x, dz = e.pos.z - p.pos.z;
      if (dx * dx + dz * dz < COMBAT_RANGE * COMBAT_RANGE && this._isAggro(e)) return true;
    }
    return false;
  },
  _pickTarget(c) {
    const p = this.game.player;
    const lt = p.lockTarget;
    if (lt && lt.alive !== false && lt.pos && lt.pos.distanceTo(p.pos) < COMBAT_RANGE + 4) return lt;
    if (c.target && c.target.alive !== false && c.target.pos.distanceTo(p.pos) < LOSE_RANGE) return c.target;
    let best = null, bd = COMBAT_RANGE * COMBAT_RANGE;
    for (const e of this._enemies()) {
      if (e.alive === false || !e.pos) continue;
      if (!this._isAggro(e) && e.pos.distanceTo(p.pos) > 6) continue;
      const dx = e.pos.x - c.pos.x, dz = e.pos.z - c.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bd) { bd = d2; best = e; }
    }
    return best;
  },
  _scentTarget(d) {
    const p = this.game.player;
    let best = null, bd = Infinity;
    try {
      const k = this.game.sys.collect?.nearestKeepsake?.(p.pos, 80);
      if (k) { const dd = Math.hypot(k.x - p.pos.x, k.z - p.pos.z); if (dd > 4) { best = { kind: 'keepsake', pos: new THREE.Vector3(k.x, k.y ?? physics.groundAt(k.x, k.z).y, k.z) }; bd = dd; } }
    } catch (_) { /* collect not ready */ }
    for (const e of this._enemies()) {
      if (e.alive === false || e.isBoss || !e.pos || this._isAggro(e)) continue;
      const dd = e.pos.distanceTo(p.pos);
      if (dd < 18 || dd > 60) continue;
      if (dd < bd) { bd = dd; best = { kind: 'enemy', pos: e.pos.clone() }; }
    }
    return best;
  },

  _line(c, key, force = false) {
    const pool = LINES[c.id]?.[key];
    if (!pool || !pool.length) return;
    if (!force && c.lineT > 0) return;
    c.lineT = 9;
    const text = pool[Math.floor(Math.random() * pool.length)];
    this.game.ui?.subtitle?.(c.def.kind === 'dog' ? text : `${c.name}: ${text}`, 3.2);
  },

  _down(c) {
    if (c.downed) return;
    c.downed = true;
    c.hp = 0;
    c.mode = 'downed';
    c.target = null;
    c.vel.set(0, 0, 0);
    this._line(c, 'downed', true);
    this._sfx('hurt', { volume: 0.5, pitch: c.def.kind === 'dog' ? 1.6 : 0.8 });
    this.game.events.emit('companion:downed', { id: c.id });
  },

  /** Play a sound only when the bank has it (audio.sfx beeps for unknown names). */
  _sfx(name, opts) {
    const A = this.game.audio;
    if (!A?.sfx) return;
    if (typeof A.hasSfx === 'function' && !A.hasSfx(name)) return;
    A.sfx(name, opts);
  },

  /** An npcs actor with this id that the story is escorting (handle.follow(true)) → that actor, else null. */
  _scripted(c) {
    const N = this.game.sys.npcs;
    let a = null;
    try { a = N?.actors?.get?.(c.id) || null; } catch (_) { a = null; }
    return a && a.follow && !a.hidden && !a.storyHidden && a.root ? a : null;
  },

  // ---------------------------------------------------------------- movement (steer)
  /** Move toward (tx,tz) at `speed`, stopping within `arrive`. Uses game.sys.steer when present. */
  _moveTo(c, tx, tz, speed, dt, arrive = 0.4) {
    const S = this.game.sys.steer;
    if (S && typeof S.arrive === 'function' && typeof S.steerMove === 'function' && !this._steerBroken) {
      try {
        const des = S.arrive(c, tx, tz, speed, 1.5 + arrive, _v3, arrive);
        // keep a little room from the player and each other (no stacking)
        if (typeof S.separation === 'function') {
          const list = this._sepList || (this._sepList = []);
          list.length = 0;
          list.push(this.game.player);
          for (const o of this.active) if (o !== c && !o.downed) list.push(o);
          S.separation(c, list, list.length, 1.1, 1.6, des);
        }
        // companions never wade into the sea or step off cliffs; if the player does, they catch up by teleport
        S.steerMove(c, des, dt, physics, { noDrop: 3, accel: 10 });
        c.speed = Math.hypot(c.vel.x, c.vel.z);
        return;
      } catch (e) {
        this._steerBroken = true;
        console.warn('[companions] steer failed, using built-in movement', e);
      }
    }
    this._groundStep(c, tx, tz, speed, dt, arrive);
  },

  /** Built-in ground follow: arrival seek, obstacle push-out, slope/ledge probing with side-steps. */
  _groundStep(c, tx, tz, speed, dt, arrive) {
    const dx = tx - c.pos.x, dz = tz - c.pos.z;
    const d = Math.hypot(dx, dz);
    let want = 0;
    if (d > arrive) want = speed * clamp((d - arrive) / 1.5, 0.25, 1);
    let ux = d > 1e-4 ? dx / d : 0, uz = d > 1e-4 ? dz / d : 0;
    // probe ahead for a wall or a drop and side-step
    if (want > 0.1) {
      const look = 0.9;
      const y0 = c.pos.y;
      const blocked = (ax, az) => {
        const g = physics.groundAt(c.pos.x + ax * look, c.pos.z + az * look, y0 + 0.8);
        return !Number.isFinite(g.y) || g.y - y0 > 0.7 || y0 - g.y > 3.5;
      };
      if (blocked(ux, uz)) {
        for (const a of [0.8, -0.8, 1.5, -1.5]) {
          const ca = Math.cos(a), sa = Math.sin(a);
          const rx = ux * ca - uz * sa, rz = ux * sa + uz * ca;
          if (!blocked(rx, rz)) { ux = rx; uz = rz; break; }
        }
      }
    }
    const k = Math.min(1, dt * 10);
    c.vel.x += (ux * want - c.vel.x) * k;
    c.vel.z += (uz * want - c.vel.z) * k;
    const ox = c.pos.x, oz = c.pos.z;
    c.pos.x += c.vel.x * dt;
    c.pos.z += c.vel.z * dt;
    physics.resolve(c.pos, c.radius, c.height, 0.6);
    const g = physics.groundAt(c.pos.x, c.pos.z, c.pos.y + 0.8);
    if (!Number.isFinite(g.y) || g.y < c.pos.y - 40) { c.pos.x = ox; c.pos.z = oz; c.vel.set(0, 0, 0); }
    else {
      const gy = g.platform ? g.y : Math.max(g.y, -0.35); // wade, never sink
      c.pos.y += (gy - c.pos.y) * Math.min(1, dt * 14);
    }
    c.speed = Math.hypot(c.vel.x, c.vel.z);
  },

  _face(c, x, z, dt, rate = 8) {
    const want = Math.atan2(x - c.pos.x, z - c.pos.z);
    c.yaw += angDiff(c.yaw, want) * Math.min(1, dt * rate);
  },

  // ---------------------------------------------------------------- per-companion brain
  _think(c, dt, game, inCombat) {
    const p = game.player;
    c.lineT -= dt; c.aidT -= dt; c.reviveT -= dt; c.flinchT -= dt;
    if (c.downed) { c.vel.set(0, 0, 0); c.speed = 0; return; }
    if (c.held || game.mode === 'cutscene') { c.vel.multiplyScalar(0.8); c.speed = 0; return; }
    // scripted escort: the story walks the npcs actor; the companion rides along invisibly
    const sa = this._scripted(c);
    c._scriptHidden = !!sa;
    if (sa) { c.pos.copy(sa.root.position); c.vel.set(0, 0, 0); c.speed = 0; return; }

    // catch up when left far behind (teleport, fast travel, interior)
    if (c.pos.distanceTo(p.pos) > TELEPORT_DIST) { this._placeNearPlayer(c, true); return; }

    // out-of-combat slow regen up to 60 %
    if (!inCombat && c.hp < c.hpMax * OOC_REGEN_CAP) c.hp = Math.min(c.hpMax * OOC_REGEN_CAP, c.hp + OOC_REGEN * dt);

    const low = c.hpFrac < RETREAT_FRAC;
    if (inCombat) {
      if (c.mode === 'sniff' || c.mode === 'point' || c.mode === 'guide') c.mode = 'follow';
      if (c.def.role === 'medic' && (this._wantAid(c, p) || c.actTarget === 'player')) c.mode = 'aid';
      else if (low) { if (c.mode !== 'retreat') this._line(c, 'retreat'); c.mode = 'retreat'; }
      else if (c.def.attack) { c.target = this._pickTarget(c); c.mode = c.target ? 'engage' : 'follow'; }
      else c.mode = 'lure';
    } else if (c.mode === 'engage' || c.mode === 'retreat' || c.mode === 'lure') { c.mode = 'follow'; c.target = null; c.windT = 0; }
    if (c.mode !== 'aid' && c.actTarget) { c.actTarget = null; c.actT = 0; }

    if (!inCombat && c.def.role === 'medic' && c.mode !== 'aid') {
      if (this._wantAid(c, p)) c.mode = 'aid';
      else if (c.reviveT <= 0 && this.active.some((o) => o.downed && o !== c && o.pos.distanceTo(c.pos) < 30)) c.mode = 'aid';
    }

    switch (c.mode) {
      case 'engage': this._engage(c, dt); break;
      case 'retreat': this._retreat(c, dt, p); break;
      case 'lure': this._lure(c, dt, p); break;
      case 'aid': this._aid(c, dt, p, inCombat); break;
      case 'sniff': c.actT -= dt; c.vel.multiplyScalar(0.85); c.speed = 0; if (c.actT <= 0) c.mode = 'point'; break;
      case 'point': this._point(c, dt, p); break;
      case 'guide': this._lead(c, dt, p); break;
      default: this._follow(c, dt, p);
    }
  },

  _slot(c, p, out) {
    const [side, back] = c.def.slot;
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    // forward = (sin yaw, cos yaw); right = forward × up = (−cos yaw, sin yaw). side > 0 = right, back > 0 = behind.
    return out.set(p.pos.x - fz * side - fx * back, p.pos.y, p.pos.z + fx * side - fz * back);
  },

  _follow(c, dt, p) {
    const t = this._slot(c, p, _v1);
    const d = Math.hypot(t.x - c.pos.x, t.z - c.pos.z);
    const run = d > 5 || p.speed > 4.5;
    this._moveTo(c, t.x, t.z, run ? c.def.run : c.def.walk, dt, 0.35);
    if (c.speed > 0.4) this._face(c, c.pos.x + c.vel.x, c.pos.z + c.vel.z, dt);
    else this._face(c, c.pos.x + Math.sin(p.yaw), c.pos.z + Math.cos(p.yaw), dt, 3);
  },

  _engage(c, dt) {
    const e = c.target;
    if (!e || e.alive === false || !e.pos) { c.mode = 'follow'; c.target = null; return; }
    const A = c.def.attack;
    const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    // approach from our own side of the target so companions do not stack
    const ang = Math.atan2(dx, dz) + c.offAng * 0.3;
    const stand = (e.radius || 0.5) + A.reach * 0.75;
    const sx = e.pos.x + Math.sin(ang) * stand, sz = e.pos.z + Math.cos(ang) * stand;
    if (c.windT > 0) {
      c.windT -= dt;
      c.vel.multiplyScalar(0.8);
      this._face(c, e.pos.x, e.pos.z, dt, 12);
      if (c.windT <= 0) {
        if (d < stand + A.reach * 0.6 + 0.4) this._strike(c, e);
        c.atkT = A.every;
      }
      return;
    }
    c.atkT -= dt;
    this._moveTo(c, sx, sz, c.def.run, dt, 0.25);
    this._face(c, e.pos.x, e.pos.z, dt, 10);
    if (c.atkT <= 0 && d < stand + 0.6) c.windT = A.windup;
  },

  _strike(c, e) {
    const A = c.def.attack;
    const dir = _v2.set(e.pos.x - c.pos.x, 0, e.pos.z - c.pos.z).normalize();
    // contract shape (A3): kind/source 'companion' so enemies do not treat it as a player melee hit
    const hit = { dmg: A.dmg, poiseDmg: A.poise, kind: 'companion', source: 'companion', companion: c.id, bite: c.def.kind === 'dog', dir: dir.clone(), back: false, counter: false, attacker: c };
    const E = this.game.sys.enemies;
    let r = null;
    try {
      if (typeof E?.applyHit === 'function') r = E.applyHit(e, hit);
      else if (typeof e.applyHit === 'function') r = e.applyHit(hit);
    } catch (err) { console.error('[companions] applyHit', err); }
    this._sfx(c.def.kind === 'dog' ? 'houndBite' : 'hitFlesh', { volume: 0.45 });
    this.game.events.emit('companion:attack', { id: c.id, target: e, result: r });
  },

  _retreat(c, dt, p) {
    const e = c.target || this._pickTarget(c);
    let ax = -Math.sin(p.yaw), az = -Math.cos(p.yaw);
    if (e && e.pos) { const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z, l = Math.hypot(dx, dz) || 1; ax = dx / l; az = dz / l; }
    this._moveTo(c, p.pos.x + ax * 6, p.pos.z + az * 6, c.def.run, dt, 0.6);
    if (e && e.pos) this._face(c, e.pos.x, e.pos.z, dt, 6);
    if (c.hpFrac >= 0.45) c.mode = 'follow';
  },

  /** Lantern carrier in a fight: stays on the far side and holds the light up so threats turn toward it. */
  _lure(c, dt, p) {
    const e = this._pickTarget(c);
    if (!e) { this._follow(c, dt, p); return; }
    const dx = p.pos.x - e.pos.x, dz = p.pos.z - e.pos.z, l = Math.hypot(dx, dz) || 1;
    // off to one side of the player, 5 m out, so the player is never between the threat and the light
    const sx = -dz / l, sz = dx / l;
    const tx = p.pos.x + sx * 5 * Math.sign(c.offAng || 1) + (dx / l) * 1.5;
    const tz = p.pos.z + sz * 5 * Math.sign(c.offAng || 1) + (dz / l) * 1.5;
    this._moveTo(c, tx, tz, c.def.run, dt, 0.8);
    this._face(c, e.pos.x, e.pos.z, dt, 6);
    if (this.game.sky?.isNight) this._line(c, 'night');
  },

  _wantAid(c, p) {
    if (c.aidT > 0 || !p.alive || p.state === 'dead') return false;
    if (c.hpFrac < RETREAT_FRAC) return false;
    return p.hp / Math.max(1, p.hpMax) < 0.4 && c.pos.distanceTo(p.pos) < 14;
  },

  _aid(c, dt, p, inCombat) {
    // patient: the player first, otherwise a downed companion (only out of combat)
    let who = null;
    if (this._wantAid(c, p) || c.actTarget === 'player') who = 'player';
    else if (!inCombat) {
      let bd = 30;
      for (const o of this.active) if (o !== c && o.downed) { const dd = o.pos.distanceTo(c.pos); if (dd < bd) { bd = dd; who = o; } }
    }
    if (!who) { c.mode = 'follow'; c.actTarget = null; c.actT = 0; return; }
    const tp = who === 'player' ? p.pos : who.pos;
    const d = Math.hypot(tp.x - c.pos.x, tp.z - c.pos.z);
    if (c.actT <= 0 && d > 1.4) { this._moveTo(c, tp.x, tp.z, c.def.run, dt, 1.1); this._face(c, tp.x, tp.z, dt, 8); return; }
    if (c.actT <= 0) { c.actT = 1.6; c.actTarget = who; if (who === 'player') this._line(c, 'aidStart', true); }
    c.vel.multiplyScalar(0.7);
    this._face(c, tp.x, tp.z, dt, 8);
    c.actT -= dt;
    if (c.actT > 0) return;
    // resolve the treatment
    const fail = Math.random() < this.aidFailChance();
    const st = this.game.state;
    const herb = (st.items?.herb || 0) > 0;
    if (who === 'player') {
      c.aidT = AID_COOLDOWN;
      if (fail) this._line(c, 'aidFail', true);
      else {
        if (herb) st.items.herb -= 1;
        const amt = Math.round(p.hpMax * (herb ? 0.4 : 0.3));
        p.heal(amt);
        this._line(c, 'aidOk', true);
        this._sfx('bandage', { volume: 0.5 });
      }
      this.game.events.emit('companion:aid', { id: c.id, ok: !fail, target: 'player' });
    } else {
      c.reviveT = REVIVE_COOLDOWN;
      if (fail) this._line(c, 'reviveFail', true);
      else {
        who.downed = false; who.hp = who.hpMax * 0.4; who.mode = 'follow';
        this._line(c, 'reviveOk', true);
        this.game.events.emit('companion:revived', { id: who.id, by: c.id });
      }
      this.game.events.emit('companion:aid', { id: c.id, ok: !fail, target: who.id });
    }
    c.actTarget = null;
    c.mode = 'follow';
  },

  /** After a sniff: trot a few metres along the scent and stand pointing. */
  _point(c, dt, p) {
    const g = this._guide;
    if (!g || this._t > g.until) { c.mode = 'follow'; return; }
    const dx = g.pos.x - p.pos.x, dz = g.pos.z - p.pos.z, l = Math.hypot(dx, dz) || 1;
    const lead = Math.min(8, l - 1);
    const tx = p.pos.x + (dx / l) * lead, tz = p.pos.z + (dz / l) * lead;
    this._moveTo(c, tx, tz, c.def.run * 0.7, dt, 0.5);
    this._face(c, g.pos.x, g.pos.z, dt, 6);
    if (Math.hypot(g.pos.x - p.pos.x, g.pos.z - p.pos.z) < 5) { this._guide = null; c.mode = 'follow'; }
  },

  /** Quest guide: stay ~6 m ahead of the player along the way, wait if they lag. */
  _lead(c, dt, p) {
    const g = this._guide;
    if (!g) { c.mode = 'follow'; return; }
    const dx = g.pos.x - p.pos.x, dz = g.pos.z - p.pos.z, l = Math.hypot(dx, dz);
    if (l < 6) { this._guide = null; c.mode = 'follow'; return; }
    const lag = c.pos.distanceTo(p.pos);
    if (lag > 12) { this._moveTo(c, c.pos.x, c.pos.z, 0, dt); this._face(c, p.pos.x, p.pos.z, dt, 4); return; }
    const lead = Math.min(6, l);
    this._moveTo(c, p.pos.x + (dx / l) * lead, p.pos.z + (dz / l) * lead, c.def.run * 0.8, dt, 0.6);
    if (c.speed > 0.4) this._face(c, c.pos.x + c.vel.x, c.pos.z + c.vel.z, dt);
    else this._face(c, g.pos.x, g.pos.z, dt, 5);
  },

  /** Enemy attacks that reach a companion (cleaves and lunges) hurt it once per attack. */
  _incoming(c) {
    if (c.downed || c._scriptHidden) return;
    for (const e of this._enemies()) {
      const a = e.attack;
      if (!e.pos) continue;
      const active = !!a && e.alive !== false && (e.atkPhase === 'active' || a.phase === 'active');
      // one hit per active window: forget the enemy once its swing is over
      if (!active) { c._seenAtk.delete(e); continue; }
      const reach = (a.range ?? a.data?.range ?? 2.2) + c.radius;
      const dx = c.pos.x - e.pos.x, dz = c.pos.z - e.pos.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > reach * reach) continue;
      const fx = Math.sin(e.yaw || 0), fz = Math.cos(e.yaw || 0), d = Math.sqrt(d2) || 1;
      if ((fx * dx + fz * dz) / d < 0.25) continue;
      if (c._seenAtk.get(e) === a) continue;
      c._seenAtk.set(e, a);
      const dmg = (a.dmg ?? a.data?.dmg ?? 12) * 0.6;
      this.hitCompanion(c.id, { dmg });
    }
  },

  // ---------------------------------------------------------------- animation
  _animate(c, dt, t) {
    const m = c.m;
    m.root.position.copy(c.pos);
    m.root.rotation.set(0, c.yaw, 0);
    const sp = c.speed;
    if (sp > 0.2) c.phase += dt * (3 + sp * 1.6);
    const sw = Math.sin(c.phase);
    if (c.def.kind === 'dog') {
      const amp = Math.min(0.7, sp * 0.12);
      if (c.downed) {
        m.root.rotation.z = Math.PI / 2 * 0.92;
        m.root.position.y += 0.12;
      } else m.root.rotation.z = 0;
      const sniffing = c.mode === 'sniff' || (c.mode === 'point' && sp < 0.4);
      const lunge = c.windT > 0 ? Math.sin((1 - c.windT / c.def.attack.windup) * Math.PI) : 0;
      m.head.rotation.x = sniffing ? 0.55 + Math.sin(t * 9) * 0.05 : (c.mode === 'retreat' ? 0.25 : -0.05 + lunge * 0.35);
      m.head.position.z = 0.55 + lunge * 0.12;
      m.body.position.y = Math.abs(sw) * amp * 0.06;
      const phases = [0, Math.PI, Math.PI * 0.5, Math.PI * 1.5];
      for (let i = 0; i < 4; i++) {
        const [x, y, z] = m.hips[i];
        const a = c.downed ? 0.4 : Math.sin(c.phase + phases[i]) * amp;
        _q.setFromEuler(_e.set(a, 0, 0));
        _m.compose(_p.set(x, y + m.body.position.y, z), _q, _s.set(1, m.legLen, 1));
        m.legs.setMatrixAt(i, _m);
      }
      m.legs.instanceMatrix.needsUpdate = true;
      return;
    }
    // human
    const amp = Math.min(0.75, sp * 0.16);
    const kneel = (c.mode === 'aid' && c.actT > 0);
    m.root.rotation.z = c.downed ? Math.PI / 2 * 0.95 : 0;
    if (c.downed) m.root.position.y += 0.15;
    m.inner.position.y = kneel ? -0.35 : Math.abs(sw) * amp * 0.03;
    const swing = c.windT > 0 ? -1.6 * Math.sin((1 - c.windT / (c.def.attack?.windup || 0.4)) * Math.PI) : 0;
    const flinch = c.flinchT > 0 ? 0.3 : 0;
    for (let i = 0; i < 4; i++) {
      const [x, y, z, len] = m.joints[i];
      let a;
      if (i < 2) {
        a = -sw * amp * (i === 0 ? 1 : -1) * 0.8 + flinch;
        if (i === 0 && swing) a = swing;
        if (i === 0 && c.def.lantern) a = c.mode === 'lure' ? -1.9 : -0.35 + sw * amp * 0.2; // lamp held forward / raised
        if (kneel) a = -1.1;
      } else {
        a = sw * amp * (i === 2 ? 1 : -1);
        if (kneel) a = i === 2 ? -1.4 : 0.2;
      }
      _q.setFromEuler(_e.set(a, 0, 0));
      _m.compose(_p.set(x, y, z), _q, _s.set(1, len, 1));
      m.limbs.setMatrixAt(i, _m);
    }
    m.limbs.instanceMatrix.needsUpdate = true;
    if (m.lamp) {
      // hand = shoulder + rotate((0,-len,0)) about x; then into root space via inner scale
      const [x, y, z, len] = m.joints[0];
      const a = c.mode === 'lure' ? -1.9 : (kneel ? -1.1 : -0.35 + sw * amp * 0.2);
      const hy = y - Math.cos(a) * len, hz = z - Math.sin(a) * len;
      m.lamp.position.set(x * m.scale, (hy - 0.1 + m.inner.position.y) * m.scale, hz * m.scale);
      m.lamp.rotation.x = Math.sin(t * 2.3) * 0.08;
      const night = this.game.sky?.isNight ? 1 : 0.45;
      const flick = 0.85 + Math.sin(t * 17) * 0.06 + Math.sin(t * 7.3) * 0.05;
      m.halo.material.opacity = (c.downed ? 0.15 : 0.55) * flick;
      m.halo.scale.setScalar((1.2 + night * 0.9) * flick);
    }
  },

  // ---------------------------------------------------------------- scent trail
  _updateTrail(dt, t) {
    const g = this._guide;
    const d = this.get('jaebul');
    const show = !!(g && d && !d.downed && (g.kind === 'guide' || t <= g.until) && (d.mode === 'point' || d.mode === 'guide' || d.mode === 'sniff' || d.mode === 'follow'));
    this._trailK += ((show ? 1 : 0) - this._trailK) * Math.min(1, dt * 2);
    if (this._trailK < 0.02 || !d) { this.trail.visible = false; this.trail.count = 0; return; }
    this.trail.visible = true;
    this.trail.count = TRAIL_N;
    const sx = d.pos.x, sy = d.pos.y + 0.55, sz = d.pos.z;
    let ex = g ? g.pos.x : sx, ey = g ? g.pos.y + 0.3 : sy, ez = g ? g.pos.z : sz;
    const L = Math.hypot(ex - sx, ez - sz);
    if (L > 40) { const k = 40 / L; ex = sx + (ex - sx) * k; ez = sz + (ez - sz) * k; ey = sy + (ey - sy) * k; }
    const mx = (sx + ex) / 2, mz = (sz + ez) / 2, my = Math.max(sy, ey) + 0.6;
    for (let i = 0; i < TRAIL_N; i++) {
      const u = (i / TRAIL_N + t * 0.12) % 1;
      const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), cc = u * u;
      const wob = Math.sin(t * 2 + i * 1.7) * 0.18;
      const x = a * sx + b * mx + cc * ex + wob;
      const z = a * sz + b * mz + cc * ez - wob;
      let y = a * sy + b * my + cc * ey;
      const gy = physics.groundAt(x, z, y + 2).y;
      if (Number.isFinite(gy) && y < gy + 0.15) y = gy + 0.15;
      const sc = Math.sin(u * Math.PI) * this._trailK * (0.8 + 0.2 * Math.sin(t * 5 + i));
      _q.setFromEuler(_e.set(t + i, t * 0.7 + i, 0));
      _m.compose(_p.set(x, y, z), _q, _s.set(sc, sc, sc));
      this.trail.setMatrixAt(i, _m);
    }
    this.trail.instanceMatrix.needsUpdate = true;
  },

  // ---------------------------------------------------------------- HUD
  _injectCss() {
    if (document.getElementById('cmp-css')) return;
    const s = document.createElement('style');
    s.id = 'cmp-css';
    s.textContent = `
      .cmp-hud{position:absolute;left:18px;top:auto;bottom:calc(62% + 10px);display:flex;flex-direction:column;gap:6px;pointer-events:none;
        font:max(12px, calc(12px * var(--ts, 1)))/1.2 "Pretendard","Noto Sans KR",sans-serif;color:#c9c3b8;text-shadow:0 1px 2px #000;opacity:.88;transition:opacity .3s}
      .cmp-hud.hide{opacity:0}
      .cmp-row{display:flex;flex-direction:column;gap:2px;width:calc(110px * max(1, var(--ts, 1)))}
      .cmp-name{letter-spacing:.02em}
      .cmp-bar{height:3px;background:rgba(20,18,16,.7);border:1px solid rgba(120,112,100,.35)}
      .cmp-fill{height:100%;background:#8e8a80;width:100%;transition:width .2s}
      .cmp-row.low .cmp-fill{background:#8a3a30}
      .cmp-row.down .cmp-name{color:#6f6a62}
      .cmp-row.down .cmp-fill{width:0!important}
    `;
    document.head.appendChild(s);
  },
  _buildHud(game) {
    this.hud = document.createElement('div');
    this.hud.className = 'cmp-hud hide';
    (game.ui?.hudLayer || document.body).appendChild(this.hud);
    this._hudSig = '';
    this._hudRows = new Map();
  },
  _updateHud(game) {
    const show = game.mode === 'play' && game.hudVisible && this.active.length > 0 && !game.ui?.modalOpen;
    this.hud.classList.toggle('hide', !show);
    if (!show) return;
    const sig = this.active.map((c) => c.id).join(',');
    if (sig !== this._hudSig) {
      this._hudSig = sig;
      this.hud.innerHTML = '';
      this._hudRows.clear();
      for (const c of this.active) {
        const row = document.createElement('div');
        row.className = 'cmp-row';
        row.innerHTML = `<span class="cmp-name"></span><div class="cmp-bar"><div class="cmp-fill"></div></div>`;
        row.querySelector('.cmp-name').textContent = c.name;
        this.hud.appendChild(row);
        this._hudRows.set(c.id, { row, fill: row.querySelector('.cmp-fill'), name: row.querySelector('.cmp-name'), w: -1, st: '' });
      }
    }
    for (const c of this.active) {
      const r = this._hudRows.get(c.id);
      if (!r) continue;
      const w = Math.round(c.hpFrac * 100);
      if (w !== r.w) { r.w = w; r.fill.style.width = w + '%'; }
      const st = c.downed ? 'down' : c.hpFrac < RETREAT_FRAC ? 'low' : '';
      if (st !== r.st) {
        r.st = st;
        r.row.classList.toggle('down', st === 'down');
        r.row.classList.toggle('low', st === 'low');
        r.name.textContent = c.downed ? `${c.name} · 쓰러짐` : c.name;
      }
    }
  },

  // ---------------------------------------------------------------- frame
  update(dt, game) {
    if (game.mode === 'loading' || game.mode === 'title') { for (const c of this.active) c.m.root.visible = false; this._updateHud(game); return; }
    const paused = game.mode === 'paused';
    if (!paused) this._t += dt;
    const t = this._t;
    const p = game.player;
    // a big jump of the player (teleport, rewind, fast travel) snaps everyone along
    if (this._lastPlayer.distanceToSquared(p.pos) > 30 * 30) this._snapAll();
    this._lastPlayer.copy(p.pos);
    if (!this.active.length) { this.trail.visible = false; this._updateHud(game); return; }
    if (!paused) {
      const inCombat = this._inCombat();
      for (const c of this.active) {
        this._think(c, dt, game, inCombat);
        this._incoming(c);
      }
      // auto sniff: out of combat, every ~30 s
      const d = this.get('jaebul');
      if (d && !d.downed && game.mode === 'play' && !inCombat && d.mode === 'follow') {
        this._sniffT -= dt;
        if (this._sniffT <= 0) { if (!this.sniff()) this._sniffT = 8; }
      }
    }
    const cam = game.camera.position;
    for (const c of this.active) {
      const far = c.pos.distanceToSquared(cam) > 110 * 110 || !!c._scriptHidden;
      c.m.root.visible = !far;
      if (!far) this._animate(c, dt, t);
    }
    this._updateTrail(dt, t);
    this._updateHud(game);
  },
};
