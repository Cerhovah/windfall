// 불씨터 (rest sites) — GDD 6, 14.3, 16.3, 22, 23 (불씨터 메뉴).
// Sixteen rest sites: 흰 등 (Maleum shelters, cold blue-white) and 화덕 (native hearths, ember orange); the
// twelve outdoor ones are GDD 14.3 (same coordinates as data/landmarks.js REST_SITES, which A8 keeps clear),
// plus the abyss B1/B2/B3 entrance lamps and the B3 track-end lamp next to the B4 shaft (GDD 14.3 B4 entry).
// Resting refills (event 'rest' {site, kind}: enemies.respawnAll, items.refill, companions … subscribe), sets
// the revive point, autosaves and, at hearths, keeps a '마지막 화덕' backup for the harvest ending.
// Menu: 쉬기 / 흰 등: 숙성 (stats.ripen), 계약 교체 (contracts.sign, 200 진액), 마름 상점 (screens.openShop),
// 이송 요청 / 화덕: 흉터 치유, 밥, 소금 의식, 하솔과 대화 (quests.hasolTalk) / 빠른 이동.
// Contract taboos are checked before acting (contracts.wouldViolate('restLamp'|'eatNative') -> warn + confirm).
//
// API (game.sys.restSites): sites[], site(id) (also accepts story / landmark aliases), lastSite(), rest(id),
//   fastTravel(id), discover(id) / visit(id), unlock(id), isUnlocked(id), isVisited(id), nearSite(pos, r),
//   placePlayer(id) (handles interior), enterSpace(site) + spawnFor(site) (used by regression before revive),
//   mapPoints(), restoreHearthBackup(), hasHearthBackup(), openMenu(id)
//   자유 탐험: rest(id, {until: 'morning'|'dusk'}), waitInfo(until), travelSpots(), fastTravelTo(point)
//
// 자유 탐험(state.mode 'open'): 화·신뢰 조건이 없다. 쉼터는 가까이(DISCOVER_R) 가면 불이 켜지고(발견 = 개방),
// 발견한 쉼터끼리 빠른 이동한다(발견한 전망 지점으로도 간다: pois.travelPoints). 메뉴는 쉬기 / 시간 보내기 / 레벨 업 / 계약 /
// (화덕) 밥·흉터 치유·능력치 다시 나누기·상점·대장간 / 특기 / 무기 기술 / 제작 / 빠른 이동.
// 마름 상점(최대 체력 결제)·이송 요청·소금 의식·하솔과 대화는 이야기 전용이라 나오지 않는다. 화폐는 은화 하나다.
import * as THREE from 'three';
import { height } from '../world/heightfield.js';
import { h } from '../ui/ui.js';
import { ARENAS } from '../data/landmarks.js';
import { josa } from '../data/npcs.js';
import { FLOORS, floorBase, infoK } from './abyss.js';
import { isOpen } from './progress.js';
import { patchLandmark } from '../world/restore.js';
import {
  GeoBuilder, GlowField, Motes, Timeline, flatMat, injectStyle, HAS_DOM,
  maleumStack, byStage, hasolWhisper, sfx, addSugar, addClock, trustOf, saltOf, spendSalt,
} from './bells.js';

const interiorY = (k) => floorBase(k) + (k === 2 ? 1.1 : 0);
/** Ground level for an interior site (the B3 track-end lamp stands on the track, not the platform). */
const siteFloorY = (S) => S.floorY ?? interiorY(S.interior);
const ch = (g) => g.state.chapter || 1;
/** 자유 탐험: 이 거리 안으로 들어오면 쉼터가 켜진다(발견). 높이 차는 DISCOVER_DY 안. */
export const DISCOVER_R = 28, DISCOVER_DY = 14;
/** 쉼터의 E 안내: 닿는 거리(m)와 기본 우선순위. talk: 곁의 사람보다 앞세울 때의 여유(game._interactables가 이미 뜬 안내를 0.5 m만큼 붙잡아 둔다), look: 쉼터를 보고 있다고 치는 각(라디안) */
export const REST_PROMPT = { reach: 3.2, base: 0.2, talk: 0.55, look: 0.6 };
/** 화덕 id → 상점의 마을 키(items.shopList). 자유 탐험에서는 이끼사원과 빙막 화덕에서도 상점이 열린다. */
export const SHOP_VILLAGE_OPEN = { yeommak: 'yeommak', smithy: 'soeul', moss: 'iki', icecamp: 'bingmak', lighthouse: 'yeommak' };
/** 자유 탐험에서 무기를 강화할 수 있는 화덕(빈울은 우체국 옆 작업대, screens._registerShops). */
export const SMITH_SITES_OPEN = ['smithy', 'moss', 'icecamp'];
/** 시간 보내기: 어느 시각까지 쉬는가 */
export const REST_UNTIL = { morning: { hour: 7, name: '아침', label: '아침까지 쉬기' }, dusk: { hour: 18, name: '해 질 녘', label: '해 질 녘까지 쉬기' } };
/** 지금(day일 hours시)부터 다음 hour시까지: { hours 걸리는 시간, day 그때의 날짜 }. 30분 안쪽이면 다음 날로 넘긴다. */
export function untilHour(hours, day, hour) {
  let d = hour - hours, nd = day;
  if (d < 0.5) { d += 24; nd += 1; }
  return { hours: d, day: nd };
}

/** GDD 14.3. unlock(g) -> bool. food = native meal served at the hearth. */
export const SITES = [
  { n: 1, id: 'first', name: '첫 흰 등', kind: 'lamp', x: -280, z: 345, unlock: (g) => ch(g) >= 1 },
  { n: 2, id: 'gate', name: '선별장 문', kind: 'lamp', x: -300, z: 300, unlock: (g) => ch(g) >= 1 },
  { n: 3, id: 'binul', name: '빈울 우물', kind: 'lamp', x: -540, z: 580, unlock: (g) => ch(g) >= 3 },
  { n: 4, id: 'lighthouse', name: '불지기 등대', kind: 'hearth', x: 815, z: 755, unlock: (g) => ch(g) >= 3, food: '말린 생선죽', priest: '재희' },
  { n: 5, id: 'yeommak', name: '염막 공동 화덕', kind: 'hearth', x: 640, z: 700, unlock: (g) => ch(g) >= 3 && trustOf(g, 'yeommak') >= 1, food: '소금국' },
  { n: 6, id: 'flats', name: '소금 갯벌 끝', kind: 'lamp', x: 470, z: 640, unlock: (g) => ch(g) >= 4 },
  { n: 7, id: 'smithy', name: '쇠울음 대장간', kind: 'hearth', x: 530, z: -215, unlock: (g) => ch(g) >= 5 && trustOf(g, 'soeul') >= 1, food: '보리 주먹밥' },
  { n: 8, id: 'ledger', name: '장부의 문 아래', kind: 'lamp', x: 740, z: -360, unlock: (g) => ch(g) >= 5 },
  { n: 9, id: 'moss', name: '이끼사원', kind: 'hearth', x: -520, z: -200, unlock: (g) => ch(g) >= 7, food: '버섯죽' },
  { n: 10, id: 'pilgrim', name: '순례자 길', kind: 'lamp', x: -420, z: -260, unlock: (g) => ch(g) >= 7 },
  { n: 11, id: 'icecamp', name: '빙막', kind: 'hearth', x: -120, z: -640, unlock: (g) => ch(g) >= 8, food: '라면 한 봉지', fallen: true },
  { n: 12, id: 'endfire', name: '끝불 오두막', kind: 'hearth', x: 0, z: 200, unlock: (g) => ch(g) >= 9, food: '식은 소금국' },
  { n: 13, id: 'b1', name: '깊은목 B1 입구', kind: 'lamp', interior: 0, unlock: (g) => ch(g) >= 9 || !!g.flag('abyss.b1') },
  { n: 14, id: 'b2', name: '깊은목 B2 입구', kind: 'lamp', interior: 1, unlock: (g) => ch(g) >= 9 || !!g.flag('abyss.b2') },
  { n: 15, id: 'b3', name: '깊은목 B3 입구', kind: 'lamp', interior: 2, unlock: (g) => ch(g) >= 10 || !!g.flag('abyss.b3') },
  // last lamp before the root (B4 arena): on the B3 track, 16 m short of the shaft, opens once the cover is gone
  { n: 16, id: 'b3end', name: '깊은목 B3 선로 끝', kind: 'lamp', interior: 2, track: true, unlock: (g) => !!(g.flag('b3.self') || g.flag('abyss.b4')) },
];
for (const S of SITES) {
  if (S.interior == null) continue;
  if (S.track) { const sh = FLOORS[2].shaft; S.x = sh.x + 2.6; S.z = sh.z + 16; S.floorY = floorBase(2); continue; }
  const L = FLOORS[S.interior].lamp; S.x = L.x; S.z = L.z;
}
/** Story ids (data/quests.js restUnlock) and data/landmarks.js REST_SITES ids -> our ids. */
export const SITE_ALIAS = {
  firstLamp: 'first', sortingGate: 'gate', binulWell: 'binul', firekeeperLight: 'lighthouse', yeommakHearth: 'yeommak',
  saltFlatEnd: 'flats', soeulForge: 'smithy', ledgerGate: 'ledger', ikiTemple: 'moss', iki: 'moss', pilgrimPath: 'pilgrim',
  bingmak: 'icecamp', endfireHut: 'endfire', emberhut: 'endfire', emberHut: 'endfire', keeperHut: 'endfire',
  b4: 'b3end', root: 'b3end',
};
const resolveId = (id) => (typeof id === 'string' ? (SITE_ALIAS[id] || id) : id);
/** Outdoor sites close to a boss arena face away from it, so waking up never lands inside the fog wall. */
function arenaAway(S) {
  for (const A of Object.values(ARENAS || {})) {
    const dx = S.x - A.x, dz = S.z - A.z, d = Math.hypot(dx, dz);
    if (d > 0.5 && d < A.r + 12) return [dx / d, dz / d];
  }
  return null;
}

const MEAL_LINES = {
  lighthouse: '말린 생선이 풀어진 죽이다. 재희는 아무 말 없이 그릇을 내 쪽으로 밀어 두었다.',
  yeommak: '짜다. 그래도 끝까지 먹었다. 누군가 말없이 한 국자를 더 떠 주었다.',
  smithy: '보리 주먹밥에 쇳가루 맛이 조금 섞였다. 쇠말이 자기 몫을 반으로 쪼갰다.',
  moss: '버섯죽에서 젖은 흙냄새가 난다. 이령이 먹기 전에 짧게 기도했다.',
  icecamp: '라면 한 봉지를 여섯이 나눴다. 국물은 금방 식었지만 다들 천천히 마셨다.',
  endfire: '식은 소금국이다. 데울 불은 있는데, 아무도 서두르지 않았다.',
};
const HASOL_LINES = [
  '…내 몸으로 불 쬐지 마. 뜨거운 건 나도 느껴.',
  '모래는 소금국을 싫어했어. 그래도 다 먹었지.',
  '엄마한테는 말하지 마. 내가 아직 여기 있다는 거.',
  '너, 원래 이름이 뭐였어. …아니, 말하지 마. 지켜.',
  '불 꺼지기 전에 자. 꿈은 내가 꿀게.',
  '이 불은 거짓말을 안 해. 따뜻하면 따뜻한 거야.',
  '네가 태운 거, 가끔 나한테도 들려. 남의 엄마 목소리 같은 거.',
  '…아까 아이들 앞에서 칼 넣은 거. 봤어.',
  '오늘은 말 안 할래. 그냥 앉아 있어.',
  '옥분 아줌마가 밥 덜 퍼 줘도 신경 쓰지 마. 원래 그래.',
  '네 쪽 하늘에도 별이 있었어? …그래.',
  '…둘 중 하나는 나가야 해. 알지.',
];
const HEARTH_KEY = (slot) => `windfall.hearth.v1.slot${slot}`;
const C = { plate: '#c9ccd0', plate2: '#aeb3ba', post: '#9aa0a8', dark: '#3a3d42', core: '#7d8794', stone: '#55504a', stone2: '#46423d', log: '#3b3029', char: '#1f1b18', iron: '#2f2c2a', cloth: '#5b4a3c' };
/** 자유 탐험의 화덕 색: 같은 모양을 낮과 밤 모두 알아보게 밝힌 것(이야기 모드는 C 그대로). */
const C_OPEN = { ...C, stone: '#948a7c', stone2: '#7d766b', log: '#78604a', char: '#3a322c', iron: '#6f6a66', cloth: '#8a7058' };

function buildLamp(b, e, x, y, z, yaw) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw);
  const W = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
  b.box(1.3, 0.22, 1.3, C.plate2, x, y + 0.11, z, 0, yaw, 0);
  b.box(0.9, 0.12, 0.9, C.plate, x, y + 0.28, z, 0, yaw + 0.3, 0);
  for (let i = 0; i < 6; i++) b.box(0.2 - i * 0.012, 0.44, 0.2 - i * 0.012, i % 2 ? C.plate : C.post, x, y + 0.56 + i * 0.44, z, 0, yaw + i * 0.15, 0);
  const [ax, az] = W(0.55, 0);
  b.box(1.15, 0.08, 0.1, C.post, (x + ax) / 2 + (ax - x) * 0.05, y + 3.0, (z + az) / 2 + (az - z) * 0.05, 0, yaw, 0);
  b.box(0.04, 0.4, 0.04, C.dark, ax, y + 2.78, az);
  b.box(0.46, 0.06, 0.46, C.plate, ax, y + 2.58, az, 0, yaw, 0);
  b.box(0.46, 0.06, 0.46, C.plate, ax, y + 2.02, az, 0, yaw, 0);
  for (const [px, pz] of [[-0.2, -0.2], [0.2, -0.2], [-0.2, 0.2], [0.2, 0.2]]) { const [qx, qz] = W(0.55 + px, pz); b.box(0.04, 0.56, 0.04, C.dark, qx, y + 2.3, qz); }
  e.box(0.3, 0.42, 0.3, C.core, ax, y + 2.3, az, 0, yaw, 0);
  // leaning white panels (Maleum shape language)
  for (let i = 0; i < 3; i++) {
    const [px, pz] = W(-0.9 + i * 0.25, -0.6 - i * 0.18);
    b.box(0.7, 1.1 - i * 0.2, 0.05, i ? C.plate2 : C.plate, px, y + 0.55, pz, -0.18 - i * 0.05, yaw + 0.4 * i, 0);
  }
  return { glow: [ax, y + 2.3, az] };
}

function buildHearth(b, x, y, z, yaw, rnd, fallen, C) {
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    b.ball(0.32 + rnd() * 0.12, i % 2 ? C.stone : C.stone2, x + Math.sin(a) * 1.05, y + 0.16, z + Math.cos(a) * 1.05, 0, 1.2, 0.7, 1);
  }
  b.cyl(0.9, 0.95, 0.06, 9, C.char, x, y + 0.03, z);
  for (let i = 0; i < 4; i++) {
    const a = yaw + i * 0.8;
    b.beam(x - Math.sin(a) * 0.7, y + 0.12, z - Math.cos(a) * 0.7, x + Math.sin(a) * 0.7, y + 0.32, z + Math.cos(a) * 0.7, 0.16, C.log, 5);
  }
  const top = y + 2.1;
  for (let i = 0; i < 3; i++) {
    const a = yaw + (i / 3) * Math.PI * 2;
    b.beam(x + Math.sin(a) * 1.25, y, z + Math.cos(a) * 1.25, x, top, z, 0.09, C.log, 4);
  }
  b.beam(x, top, z, x, y + 1.25, z, 0.03, C.iron, 3);
  b.cyl(0.36, 0.28, 0.4, 8, C.iron, x, y + 1.05, z);
  // a mat to sit on and a low stool (or a fallen-camp crate)
  const sx = x + Math.sin(yaw) * 2.1, sz = z + Math.cos(yaw) * 2.1;
  b.box(1.4, 0.05, 0.9, C.cloth, sx, y + 0.025, sz, 0, yaw, 0);
  const tx = x - Math.cos(yaw) * 1.9, tz = z + Math.sin(yaw) * 1.9;
  if (fallen) b.box(0.6, 0.42, 0.45, '#5c5f52', tx, y + 0.21, tz, 0, yaw + 0.3, 0);
  else b.cyl(0.24, 0.28, 0.38, 6, C.log, tx, y + 0.19, tz);
}

export const restSitesSystem = {
  name: 'restSites',
  sites: SITES,

  init(game) {
    this.game = game;
    this.timeline = new Timeline();
    this.menu = null;
    this.resting = false;
    const rng = () => { let s = 1234; return () => ((s = (s * 16807) % 2147483647) / 2147483647); };
    const rnd = rng(), rndO = rng();

    const lampB = new GeoBuilder(71), lampE = new GeoBuilder(72), hearthB = new GeoBuilder(73), hearthO = new GeoBuilder(73);
    const glow = [], embers = [];
    for (const S of SITES) {
      if (S.interior != null) S.y = siteFloorY(S);
      else {
        const hy = Math.max(height(S.x, S.z), 0.2);
        S.y = game.physics.groundAt(S.x, S.z, hy + 1.5, 0.5).y;
        if (!Number.isFinite(S.y) || S.y < -1000) S.y = hy;
      }
      const toward = S.track ? [0, 1]
        : S.interior != null ? [FLOORS[S.interior].entry.x - S.x, FLOORS[S.interior].entry.z - S.z]
          : (arenaAway(S) || [-S.x, -S.z]);
      const L = Math.hypot(toward[0], toward[1]) || 1;
      S.face = [toward[0] / L, toward[1] / L];
      S.yaw = Math.atan2(S.face[0], S.face[1]);
      S.pos = new THREE.Vector3(S.x, S.y + 0.9, S.z);
      S.glowIdx = glow.length;
      if (S.kind === 'lamp') {
        const r = buildLamp(lampB, lampE, S.x, S.y, S.z, S.yaw);
        glow.push({ x: r.glow[0], y: r.glow[1], z: r.glow[2], color: '#cfe3ff', size: 1.8, flicker: 0.06 });
        glow.push({ x: S.x, y: S.y + 0.4, z: S.z, color: '#9fb6d8', size: 6.5, flicker: 0.04 });
      } else {
        buildHearth(hearthB, S.x, S.y, S.z, S.yaw, rnd, !!S.fallen, C);
        buildHearth(hearthO, S.x, S.y, S.z, S.yaw, rndO, !!S.fallen, C_OPEN);
        glow.push({ x: S.x, y: S.y + 0.45, z: S.z, color: '#ff7a2a', size: 2.4, flicker: 0.4 });
        glow.push({ x: S.x, y: S.y + 0.9, z: S.z, color: '#ff8a3a', size: 8, flicker: 0.18 });
        S.emberIdx = embers.length;
        embers.push({ x: S.x, y: S.y + 0.4, z: S.z, radius: 0.5, height: 4.5, color: '#ff8a3a', count: 18, speed: 0.22 });
      }
    }
    this.lampMesh = new THREE.Mesh(lampB.build(), flatMat({ restore: true, strength: 0.4 }));
    this.lampCore = new THREE.Mesh(lampE.build(), new THREE.MeshBasicMaterial({ vertexColors: true }));
    this.hearthMesh = new THREE.Mesh(hearthB.build(), flatMat({ restore: true }));
    // 화덕의 두 모습(색과 밤 보조광만 다르다). 메시는 하나이고 모드에 따라 갈아 끼우므로 드로콜은 그대로다.
    this._hearthLook = {
      story: { geometry: this.hearthMesh.geometry, material: this.hearthMesh.material },
      open: { geometry: hearthO.build(), material: patchLandmark(flatMat({ restore: true }), { fill: 1.4, lift: 1 }) },
    };
    for (const m of [this.lampMesh, this.lampCore, this.hearthMesh]) { m.frustumCulled = false; game.scene.add(m); }
    this.lampMesh.castShadow = this.hearthMesh.castShadow = true;
    this.glow = new GlowField(game.scene, glow, { fade: [70, 190], dayMul: 0.5 });
    this.embers = new Motes(game.scene, embers);
    this.embers.mat.uniforms.uSize.value = 0.18;

    this._its = [];
    for (const S of SITES) {
      const it = {
        pos: S.pos, radius: REST_PROMPT.reach - REST_PROMPT.base, priority: REST_PROMPT.base,
        label: () => this._label(S),
        enabled: () => this._here(S) && !this.menu && !this.resting && game.mode === 'play',
        onInteract: () => this._interact(S),
      };
      game.addInteractable(it);
      this._its.push([S, it]);
    }
    this._css();
    game.events.on('flag', () => { this._dirty = true; });
    game.events.on('trust', () => { this._dirty = true; });
    game.events.on('chapter', () => { this._dirty = true; });
    this._dirty = true;
  },

  // ------------------------------------------------------------------ API
  site(id) { if (id && typeof id === 'object') return id; const k = resolveId(id); return SITES.find((s) => s.id === k) || null; },
  lastSite() { return this.site(this.game.state.rest?.last) || SITES[0]; },
  /** Story unlock (data/quests.js ctx.restUnlock): opens the site regardless of chapter/trust and marks it visited. */
  unlock(id) {
    const S = this.site(id);
    if (!S) return false;
    if (this.game.flag('rest.closed.' + S.id)) this.game.setFlag('rest.closed.' + S.id, false);
    if (!this.game.flag('rest.open.' + S.id)) this.game.setFlag('rest.open.' + S.id, true);
    this.discover(S.id);
    this._dirty = true;
    return true;
  },
  visit(id) { return this.discover(id); },
  /** Nearest site in the player's current space within r m: {id, n, name, kind, pos, x, z, dist, unlocked, interior, site} | null. */
  nearSite(pos, r = 30) {
    if (!pos) return null;
    let best = null, bd = r;
    for (const S of SITES) {
      if (!this._here(S)) continue;
      const d = Math.hypot(S.x - pos.x, S.z - pos.z);
      if (d >= bd) continue;
      if (S.interior != null && Number.isFinite(pos.y) && Math.abs(pos.y - S.y) > 30) continue;
      bd = d; best = S;
    }
    if (!best) return null;
    return { id: best.id, n: best.n, name: best.name, kind: best.kind, pos: best.pos, x: best.x, z: best.z, dist: bd, unlocked: this.isUnlocked(best), interior: best.interior ?? null, site: best };
  },
  isUnlocked(id) {
    const S = this.site(id);
    if (!S) return false;
    const g = this.game;
    // 자유 탐험: 발견한 쉼터가 곧 열린 쉼터다
    if (isOpen(g)) return !!g.state.progress?.sites?.[S.id] || (g.state.rest?.visited || []).includes(S.id);
    if (g.flag('rest.closed.' + S.id)) return false;
    if (g.flag('rest.open.' + S.id)) return true;
    try { return !!S.unlock(g); } catch (_) { return false; }
  },
  isVisited(id) { return (this.game.state.rest?.visited || []).includes(resolveId(id)); },
  /** Mark as visited (fast travel needs one visit). Interior entrances are discovered by abyss. */
  discover(id) {
    id = resolveId(id);
    const st = this.game.state;
    if (!st.rest) st.rest = { last: null, visited: [] };
    if (!st.rest.visited) st.rest.visited = [];
    if (!st.rest.visited.includes(id) && this.site(id)) {
      st.rest.visited.push(id);
      if (st.progress) { if (!st.progress.sites) st.progress.sites = {}; st.progress.sites[id] = true; }
      this._dirty = true;
      this.game.events.emit('rest:discover', { site: id });
      return true;
    }
    return false;
  },
  /** 자유 탐험: 가까이 온 쉼터를 켠다(0.5초마다). */
  _discoverNear() {
    const g = this.game, p = g.player;
    if (!p || p.state === 'dead') return;
    for (const S of SITES) {
      if (!this._here(S) || this.isUnlocked(S)) continue;
      if (Math.hypot(S.x - p.pos.x, S.z - p.pos.z) > DISCOVER_R || Math.abs(p.pos.y - S.y) > DISCOVER_DY) continue;
      if (!this.discover(S.id)) continue;
      sfx(g, S.kind === 'lamp' ? 'maleumChime' : 'fireCrackle', { stage: 1, volume: 0.6 });
      g.sys.hud?.loot?.({ tier: 'rare', tag: '쉼터 발견', text: S.name, sub: '쉬면 여기서 다시 시작한다 · 빠른 이동 가능' });
    }
  },
  mapPoints() {
    // interior is a boolean (screens filters on !!s.interior; B1 is k 0); k / floor tell which abyss floor
    // An abyss lamp has no place on the island map: its x/z lie under unrelated land, and the map lifted the fog there when it was found.
    return SITES.map((S) => ({ id: S.id, n: S.n, name: S.name, kind: S.kind, x: S.interior != null ? null : S.x, z: S.interior != null ? null : S.z, interior: S.interior != null, k: S.interior ?? null, floor: S.interior != null ? S.interior + 1 : null, unlocked: this.isUnlocked(S), visited: this.isVisited(S.id), last: this.game.state.rest?.last === S.id }));
  },

  /** Where to stand when waking/arriving at a site. */
  spawnFor(site) {
    const S = this.site(site) || SITES[0];
    const x = S.x + S.face[0] * 2.4, z = S.z + S.face[1] * 2.4;
    const ph = this.game.physics;
    let y;
    if (S.interior != null) y = ph.groundAt(x, z, siteFloorY(S) + 1).y;
    else y = ph.groundAt(x, z, Math.max(height(x, z), 0) + 1.5, 0.5).y;
    if (!Number.isFinite(y) || y < -90000) y = S.y;
    return { x, y: y + 0.05, z, yaw: S.yaw + Math.PI };
  },

  /** Switch to the right space (outdoors / abyss floor) for a site; no teleport. */
  enterSpace(site) {
    const S = this.site(site) || SITES[0];
    const g = this.game;
    if (S.interior != null) {
      if (g.sys.abyss?.enterFloor) g.sys.abyss.enterFloor(S.interior, { teleport: false });
      else if (!g.interior) g.enterInterior?.({ abyss: true, k: S.interior, floor: S.interior + 1 });
    } else if (g.interior) {
      if (g.sys.abyss?.leave) g.sys.abyss.leave(); else g.exitInterior?.();
    }
  },

  placePlayer(id) {
    const S = this.site(id) || this.lastSite();
    this.enterSpace(S);
    const sp = this.spawnFor(S);
    const p = this.game.player;
    p.teleport(sp.x, sp.y, sp.z, sp.yaw);
    this.game.rig?.snap?.(p);
    return sp;
  },

  /**
   * 시간 보내기(자유 탐험). until 'morning' | 'dusk' → { ok, reason: null|'story'|'fight'|'blood', hour, day, hours(걸리는 시간), next(다음 날인가) }.
   * 핏빛 달이 뜬 밤과 보스전 중에는 시간을 넘길 수 없다.
   */
  waitInfo(until) {
    const g = this.game, U = REST_UNTIL[until], sky = g.sky;
    if (!U || !sky) return { ok: false, reason: 'story' };
    const day = sky.day ?? 1, T = untilHour(sky.hours ?? 12, day, U.hour);
    const reason = !isOpen(g) ? 'story' : g.sys.bosses?.active ? 'fight' : sky.bloodMoon ? 'blood' : null;
    return { ok: !reason, reason, hour: U.hour, day: T.day, hours: T.hours, next: T.day > day };
  },

  /** 쉬기. opts.until 'morning' | 'dusk'(자유 탐험)이면 쉰 뒤 그 시각이 된다. 'rest' 이벤트는 어느 쪽이든 한 번뿐이다. */
  async rest(id, opts = {}) {
    const g = this.game, S = this.site(id);
    if (!S || this.resting) return false;
    const wait = opts.until ? this.waitInfo(opts.until) : null;
    if (wait && !wait.ok) { if (wait.reason === 'blood') g.ui?.subtitle?.('핏빛 달이 뜬 밤에는 잠들 수 없다.', 3); return false; }
    if (g.sys.bosses?.active && !opts.force) { g.ui?.subtitle?.(isOpen(g) ? '보스와 싸우는 중에는 쉴 수 없다.' : '지금은 앉을 수 없다. 무언가 아직 이쪽을 보고 있다.', 3); return false; }
    this.resting = true;
    try {
      this.discover(S.id);
      if (!opts.instant) await g.ui?.fade?.(true, true);
      // 시각은 적이 돌아오기 전에 넘긴다(밤에만 나오는 적과 날마다 돌아오는 것들이 새 시각을 본다). day를 함께 넘겨야 날짜가 실제로 간다.
      // 목표는 고른 때의 것을 쓴다: 화면이 어두워지는 사이에 '30분 안쪽'으로 넘어가도 하루가 더 가지 않는다.
      if (wait) g.sky.setTime(wait.hour, { day: wait.day });
      const p = g.player;
      p.hp = p.hpMax; p.stamina = p.staminaMax; p.exhaustT = 0;
      g.events.emit('player:heal', { n: p.hpMax });
      const st = g.state;
      st.rest.last = S.id;
      st.rest.rests = (st.rest.rests || 0) + 1;
      g.events.emit('rest', { site: S.id, kind: S.kind });
      sfx(g, S.kind === 'lamp' ? 'maleumChime' : 'fireCrackle', { stage: st.sys?.stage ?? 1, volume: 0.7 });
      if (!opts.instant) { await this.timeline.wait(0.5); g.ui?.fade?.(false, true); }
      if (isOpen(g)) {
        if (wait) g.ui?.toast?.(`${REST_UNTIL[opts.until].name}이 되었다. ${g.sky.day}일째. 체력과 병이 찼고, 쓰러뜨린 적이 돌아왔다.`, '', 4200);
        else if (st.rest.rests === 1) g.ui?.toast?.('쉬었다. 체력과 병이 찼고, 쓰러뜨린 적이 돌아왔다.', '', 4200);
      }
      else if (st.rest.rests === 1) {
        maleumStack(g, [
          byStage(g, ['[안내] 휴식이 완료되었습니다.', '[통지] 휴식 완료.', '[수확] 쉬어라. 익는다.']),
          byStage(g, ['[경고] 휴식 시 위협 개체가 재배치됩니다.', '[경고] 위협 개체 재배치.', '[수확] 다들 다시 일어났다.']),
        ]);
      }
      g.save?.();
      if (S.kind === 'hearth') this._backupHearth();
    } finally { this.resting = false; }
    return true;
  },

  async fastTravel(id) {
    const g = this.game, S = this.site(id);
    if (!S || !this.isUnlocked(S) || !this.isVisited(S.id) || this.resting) return false;
    if (g.sys.bosses?.active) { if (isOpen(g)) g.ui?.toast?.('보스와 싸우는 중에는 빠른 이동을 할 수 없다.', '', 3000); return false; }
    this.resting = true;
    try {
      await g.ui?.fade?.(true, true);
      this.placePlayer(S.id);
      // 자유 탐험: 던전 안 쉼터에서 지상으로 나오면 되살아나는 곳도 지상으로 옮긴다
      if (isOpen(g) && S.interior == null && this.lastSite()?.interior != null && g.state.rest) g.state.rest.last = S.id;
      g.events.emit('fasttravel', { site: S.id });
      await this.timeline.wait(0.4);
      g.ui?.fade?.(false, true);
    } finally { this.resting = false; }
    return true;
  },

  /** 쉼터가 아닌 빠른 이동 자리(자유 탐험): 발견한 전망 지점 [{id, name, x, z}]. 자료는 pois.travelPoints()가 준다(없으면 빈 배열). */
  travelSpots() {
    const g = this.game;
    if (!isOpen(g)) return [];
    let list = null;
    try { list = g.sys.pois?.travelPoints?.() || null; } catch (_) { list = null; }
    return Array.isArray(list) ? list.filter((p) => p && p.id != null && Number.isFinite(p.x) && Number.isFinite(p.z)) : [];
  },
  /** 표지나 바위 위가 아니라 그 옆의 평평한 땅을 고른다. */
  _standNear(x, z) {
    const ph = this.game.physics, hc = height(x, z);
    let best = null, bs = Infinity;
    for (const r of [2.6, 4]) for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2, px = x + Math.sin(a) * r, pz = z + Math.cos(a) * r, ht = height(px, pz);
      const y = ph.groundAt(px, pz, Math.max(ht, 0) + 1.5, 0.5).y;
      if (!Number.isFinite(y)) continue;
      const slope = Math.abs(height(px + 1, pz) - height(px - 1, pz)) + Math.abs(height(px, pz + 1) - height(px, pz - 1));
      const s = Math.abs(ht - hc) + Math.abs(y - ht) * 4 + slope * 1.5 + (ht < 0.2 ? 50 : 0) + r * 0.1;
      if (s < bs) { bs = s; best = { x: px, y: y + 0.05, z: pz }; }
    }
    return best || { x, y: Math.max(hc, 0) + 0.05, z };
  },
  /** 발견한 전망 지점으로 빠른 이동. point: travelSpots()의 항목이나 그 id. 막는 조건은 fastTravel과 같다. 'rest' 이벤트는 내지 않는다. */
  async fastTravelTo(point) {
    const g = this.game, id = point && typeof point === 'object' ? point.id : point;
    const P = this.travelSpots().find((p) => p.id === id);
    if (!P || this.resting) return false;
    if (g.sys.bosses?.active) { g.ui?.toast?.('보스와 싸우는 중에는 빠른 이동을 할 수 없다.', '', 3000); return false; }
    this.resting = true;
    try {
      await g.ui?.fade?.(true, true);
      this.enterSpace(SITES[0]); // 던전 안이었다면 지상으로 나온다
      const s = this._standNear(P.x, P.z);
      g.player.teleport(s.x, s.y, s.z, Math.atan2(P.x - s.x, P.z - s.z));
      g.rig?.snap?.(g.player);
      // 던전에서 나왔으면 되살아나는 곳도 지상으로(이 자리에서 가장 가까운 발견한 쉼터)
      if (g.state.rest && this.lastSite()?.interior != null) {
        let near = null, nd = Infinity;
        for (const S of SITES) {
          if (S.interior != null || !this.isUnlocked(S) || !this.isVisited(S.id)) continue;
          const d = Math.hypot(S.x - P.x, S.z - P.z);
          if (d < nd) { nd = d; near = S; }
        }
        g.state.rest.last = (near || SITES[0]).id;
      }
      g.events.emit('fasttravel', { site: null, poi: P.id });
      await this.timeline.wait(0.4);
      g.ui?.fade?.(false, true);
    } finally { this.resting = false; }
    return true;
  },

  /** Identity of a character state (seed + creation time): a backup is only ever applied to the character that made it. */
  _owner(st) { return `${st?.seed || ''}|${st?.created || ''}`; },
  /** In-memory copy, only when it was taken in this slot by this character. */
  _memFor() {
    const m = this._memBackup, g = this.game;
    return m && m.slot === g.slot && m.owner === this._owner(g.state) ? m.json : null;
  },
  /** The '마지막 화덕' backup JSON for the current slot and character, or null. */
  _readBackup() {
    const g = this.game;
    let json = null;
    if (HAS_DOM) { try { json = localStorage.getItem(HEARTH_KEY(g.slot)) || null; } catch (_) { json = null; } }
    if (json) {
      // a backup left by a previous occupant of this slot (overwritten / imported) belongs to someone else
      let st = null;
      try { st = JSON.parse(json); } catch (_) { st = null; }
      if (st && this._owner(st) === this._owner(g.state)) return json;
    }
    return this._memFor();
  },
  hasHearthBackup() { return !!this._readBackup(); },
  /** '마지막 화덕' backup (GDD 16.5): restart from the last hearth rest with sugar 85. */
  restoreHearthBackup() {
    const g = this.game;
    const json = this._readBackup();
    if (!json) return false;
    let st;
    try { st = JSON.parse(json); } catch (_) { return false; }
    st.sugar = 85;
    st.ending = null;
    if (st.flags) { delete st.flags['ending.harvest']; delete st.flags['ending.harvest.pending']; }
    g.loadState(st);
    g.startPlay?.();
    g.save?.();
    g.events.emit('rest:backupRestored', {});
    return true;
  },
  _backupHearth() {
    const g = this.game;
    let json;
    try { json = JSON.stringify(g.state); } catch (_) { return; }
    this._memBackup = { slot: g.slot, owner: this._owner(g.state), json };
    if (!HAS_DOM || g.slotTaken?.()) return; // another tab plays this slot now: its backup stays
    try { localStorage.setItem(HEARTH_KEY(g.slot), json); } catch (_) { /* memory copy kept */ }
  },

  // ------------------------------------------------------------------ interaction + menu
  _here(S) {
    const g = this.game;
    if (S.interior != null) return !!g.interior?.abyss && infoK(g.interior) === S.interior;
    return !g.interior;
  },
  _label(S) {
    if (!this.isUnlocked(S)) return S.kind === 'lamp' ? `${S.name} — 꺼진 흰 등` : `${S.name} — 식은 화덕`;
    // 이야기 속 이름(흰 등·화덕)은 그대로 두고, 무엇을 하는 곳인지 한 낱말(쉼터)을 앞에 붙인다
    const kind = S.kind === 'lamp' ? '흰 등' : '화덕';
    return `쉼터 · ${S.name}${String(S.name).endsWith(kind) ? '' : ` — ${kind}`}`; // '첫 흰 등 — 흰 등'처럼 겹쳐 쓰지 않는다
  },
  _interact(S) {
    const g = this.game;
    if (isOpen(g)) this.discover(S.id);
    if (!this.isUnlocked(S)) {
      if (S.kind === 'lamp') maleumStack(g, [byStage(g, ['[안내] 이 쉼터는 아직 개방되지 않았습니다.', '[통지] 미개방.', '[수확] 아직이다.'])]);
      else g.ui?.subtitle?.('화덕이 식어 있다. 아직 이 불가에 내 자리는 없다.', 3);
      return;
    }
    this.discover(S.id);
    if (!HAS_DOM || !g.ui?.openModal) { this.rest(S.id, { instant: true }); return; }
    this.openMenu(S.id);
  },

  openMenu(id) {
    const g = this.game, S = this.site(id);
    if (!S || this.menu || !HAS_DOM) return;
    const lamp = S.kind === 'lamp';
    const note = h('div.note');
    const list = h('div.list');
    const foot = h('div.foot'); // 떠나기·돌아가기: 넘겨 보는 목록 밖이라 언제나 보인다
    const open = isOpen(g);
    const panel = h(`div.ws-rest.${lamp ? 'lamp' : 'hearth'}${open ? '.plain' : ''}`, {},
      h('h3', {}, lamp && !open ? `[안내] ${S.name}` : S.name, h('span.kind', {}, lamp ? '쉼터 · 흰 등' : '쉼터 · 화덕')),
      h('div.sub', {}, open ? '쉬면 체력과 병이 차고, 쓰러뜨린 적이 돌아온다. 죽으면 마지막으로 쉰 쉼터에서 다시 시작한다.'
        : lamp ? byStage(g, ['마름 쉼터입니다. 편히 쉬십시오.', '마름 쉼터. 휴식 허가.', '쉬어라. 익어라.']) : '불이 낮게 타고 있다. 누군가 장작을 아껴 두었다.'),
      list, foot, note);
    const close = g.ui.openModal(panel, { onClose: () => { this.menu = null; } });
    this.menu = { S, panel, list, foot, note, close, page: 'main' };
    this._renderMain();
  },

  /** 하위 화면을 열 때: 앞 화면의 안내 글을 비우고 목록을 맨 위로 올린다. 같은 화면을 다시 그릴 때는 그대로 둔다. */
  _page(name) {
    const M = this.menu;
    if (M.page === name) return;
    M.page = name; M.note.textContent = ''; M.list.scrollTop = 0;
  },
  _back() {
    return this._btn('돌아가기', '', () => { const M = this.menu; if (!M) return; M.confirmRest = M.confirmEat = M.confirmRespec = M.confirmEcho = false; M.page = ''; this._page('main'); this._renderMain(); });
  },
  _fill(items, last) { const M = this.menu; M.list.replaceChildren(...items); M.foot.replaceChildren(last); },
  /** 쉼터에서 연 창을 닫으면 쉼터 메뉴로 돌아온다. */
  _reopen(S) { return () => { if (!this.menu && this.game.mode === 'play' && this._here(S)) this.openMenu(S.id); }; },

  _btn(text, cost, fn, disabled = false) {
    return h('button', { onclick: (e) => { e.stopPropagation(); if (!disabled) fn(); }, disabled }, text, cost ? h('span.cost', {}, cost) : null);
  },

  _renderMain() {
    const M = this.menu;
    if (!M) return;
    const g = this.game, S = M.S, lamp = S.kind === 'lamp';
    const day = g.sky?.day ?? 1;
    const st = g.state;
    const items = [];
    const fight = !!g.sys.bosses?.active;
    items.push(this._btn(M.confirmRest ? '그래도 쉰다' : '쉬기', fight && isOpen(g) ? '보스전 중에는 쉴 수 없다' : '', () => this._doRest(), fight));
    if (isOpen(g)) { this._renderMainOpen(items, fight); return; }
    if (lamp) {
      if (g.sys.stats?.ripen) items.push(this._btn('숙성', '레벨 업', () => this._handOff(() => g.sys.stats.ripen())));
      const C = g.sys.contracts;
      if (C?.openSwap) items.push(this._btn('계약', '', () => this._handOff(() => C.openSwap())));
      else if (C?.sign && C?.list) items.push(this._btn('계약 교체', '진액 200', () => this._renderContracts()));
      if (g.sys.screens?.openShop) items.push(this._btn('마름 상점', '최대 체력', () => this._handOff(() => g.sys.screens.openShop('maleum'))));
      if (g.sys.abyss?.enterEchoRoom && S.interior == null && ch(g) >= 4) items.push(this._btn(M.confirmEcho ? '이송을 확정한다' : '이송 요청', '', () => {
        if (M.confirmEcho && !this._again('confirmEcho')) return;
        if (!M.confirmEcho) { M.confirmEcho = performance.now(); M.note.textContent = '잔향의 방으로 끌려간다. 돌아오는 길은 직접 찾아야 한다.'; this._renderMain(); return; }
        this._handOff(() => g.sys.abyss.enterEchoRoom({ reason: 'request' }));
      }));
    } else {
      if (g.sys.stats?.healScar) items.push(this._btn('흉터 치유', '소금 5', () => this._healScar(), saltOf(g) < 5));
      const ate = st.rest.meals?.[S.id] === day;
      items.push(this._btn(ate ? `밥 — ${S.food} (먹었다)` : (M.confirmEat ? `그래도 먹는다 — ${S.food}` : `밥 — ${S.food}`), '', () => this._eat(), ate));
      if (!S.fallen) {
        const done = st.rest.ritualDay === day;
        items.push(this._btn(done ? '소금 의식 (오늘은 끝났다)' : (S.priest ? `소금 의식 — ${S.priest}` : '소금 의식'), '소금 40', () => this._ritual(), done || saltOf(g) < 40));
      }
      // 대장간(쇠말) · 원주민 상점(소금): 마을 화덕에서 바로 연다. 화덕 id → items.js의 village 키.
      const SC = g.sys.screens;
      if (S.id === 'smithy' && SC?.openSmith && !g.flag('taken.soemal')) items.push(this._btn('대장간', '쇠말', () => this._handOff(() => SC.openSmith())));
      const shopVillage = { yeommak: 'yeommak', smithy: 'soeul' }[S.id];
      if (shopVillage && SC?.openShop) items.push(this._btn('상점', '소금', () => this._handOff(() => SC.openShop('native', { village: shopVillage }))));
      items.push(this._btn('하솔과 대화', '', () => this._hasol()));
    }
    // 고르지 않은 특기가 있으면 여기서 고른다(숙성 3단계마다 하나)
    const pend = g.sys.stats?.perkPending?.() | 0;
    if (pend > 0 && g.sys.stats?.openPerkChoice) items.push(this._btn('특기 고르기', `${pend}개 남음`, () => this._handOff(() => g.sys.stats.openPerkChoice())));
    // 무기 기술: 무기마다 둘 중 하나를 골라 쓴다(전투 쪽 API가 있을 때만 보인다)
    if (typeof g.sys.combat?.weaponSkills === 'function' && this._skillRows().length) items.push(this._btn('무기 기술', '둘 중 하나', () => this._renderSkills()));
    // 제작: 약초·재얼음·고철로 소모품을 만든다(흰 등·화덕 공통). 재료가 쌓이기만 하지 않게 하는 소비처.
    if (g.sys.items?.recipes) {
      const rs = g.sys.items.recipes();
      const ready = rs.filter((r) => r.can).length;
      items.push(this._btn('제작', ready ? `${ready}가지 가능` : '재료 부족', () => this._renderCraft()));
    }
    // 다음 회차: 엔딩을 본 뒤에만. 부적·사냥 기록·특성은 남고, 적은 강해지고, 더 좋은 것이 나온다.
    if (g.sys.loot?.canNextCycle?.()) items.push(this._btn('다음 회차', '적 ×1.4 · 새 전설 부적', () => this._askCycle('이야기와 숙성은 처음으로 돌아간다(프롤로그는 건너뛴다). 부적과 그 단계, 사냥 기록, 특성은 남는다. 적의 체력과 공격이 1.4배가 되고, 조각이 더 많이 나오고, 보스마다 새 전설 부적이나 전설의 다음 단계를 준다.'), fight));
    const ftN = SITES.filter((x) => x.id !== S.id && this.isUnlocked(x) && this.isVisited(x.id)).length;
    items.push(this._btn('빠른 이동', ftN ? `${ftN}곳` : '', () => this._renderTravel(), !ftN || !!g.sys.bosses?.active));
    this._fill(items, this._btn('떠나기', '', () => M.close()));
  },

  /** 자유 탐험의 쉼터 메뉴(쉬기 다음 줄부터). 흰 등·화덕 공통: 레벨 업, 계약. 화덕: 밥, 흉터 치유, 마을이면 상점·대장간. */
  _renderMainOpen(items, fight) {
    const M = this.menu, g = this.game, S = M.S, st = g.state, lamp = S.kind === 'lamp';
    const ST = g.sys.stats;
    items.push(this._btn('시간 보내기', fight ? '' : '아침이나 해 질 녘까지', () => this._renderWait(), fight));
    if (ST?.openLevelUp) {
      const can = !!ST.canLevelUp?.();
      const need = ST.need?.() ?? 0, xp = Math.round(st.essence || 0);
      const pts = st.stats?.pts | 0; // 능력치를 다시 나누다 만 점수
      const tag = pts > 0 ? `남은 능력치 점수 ${pts}` : (st.ripen || 1) >= (ST.levelMax?.() ?? 99) ? '최고 레벨' : can ? '올릴 수 있다' : `경험치 ${Math.max(0, need - xp).toLocaleString()} 부족`;
      // 레벨 업 화면을 닫으면 쉼터 메뉴로 돌아온다
      items.push(this._btn('레벨 업', tag, () => this._handOff(() => ST.openLevelUp({ onClose: this._reopen(S) }))));
    }
    const C = g.sys.contracts;
    if (C?.openSwap) items.push(this._btn('계약', '', () => this._handOff(() => C.openSwap({ onClose: this._reopen(S) }))));
    if (!lamp) {
      const day = g.sky?.day ?? 1;
      const ate = st.rest.meals?.[S.id] === day;
      items.push(this._btn(ate ? `밥 — ${S.food} (먹었다)` : (M.confirmEat ? `그래도 먹는다 — ${S.food}` : `밥 — ${S.food}`), '체력 25%', () => this._eat(), ate));
      if (ST?.healScar) items.push(this._btn('흉터 치유', '은화 5', () => this._healScar(), saltOf(g) < 5));
      if (ST?.respecInfo && ST.respec) {
        const R = ST.respecInfo();
        items.push(this._btn(M.confirmRespec ? `그래도 다시 나눈다 — ${R.points}점` : '능력치 다시 나누기', R.reason === 'none' ? '올린 능력치가 없다' : R.cost ? `은화 ${R.cost}` : '처음 한 번은 무료', () => this._respec(), !R.can));
      }
      const SC = g.sys.screens;
      if (SMITH_SITES_OPEN.includes(S.id) && SC?.openSmith) items.push(this._btn('대장간', '은화로 강화', () => this._handOff(() => SC.openSmith())));
      const shopVillage = SHOP_VILLAGE_OPEN[S.id];
      if (shopVillage && SC?.openShop) items.push(this._btn('상점', `은화 ${Math.round(st.salt || 0).toLocaleString()}`, () => this._handOff(() => SC.openShop('native', { village: shopVillage }))));
    }
    const pend = ST?.perkPending?.() | 0;
    if (pend > 0 && ST?.openPerkChoice) items.push(this._btn('특기 고르기', `${pend}개 남음`, () => this._handOff(() => ST.openPerkChoice({ onClose: this._reopen(S) }))));
    if (typeof g.sys.combat?.weaponSkills === 'function' && this._skillRows().length) items.push(this._btn('무기 기술', '둘 중 하나', () => this._renderSkills()));
    if (g.sys.items?.recipes) {
      const rs = g.sys.items.recipes();
      const ready = rs.filter((r) => r.can).length;
      items.push(this._btn('제작', ready ? `${ready}가지 가능` : '재료 부족', () => this._renderCraft()));
    }
    if (g.sys.loot?.canNextCycle?.()) items.push(this._btn('다음 회차', '적 ×1.4 · 새 전설 부적', () => this._askCycle('레벨과 장비는 처음으로 돌아간다. 부적과 그 단계, 사냥 기록, 특성은 남는다. 적의 체력과 공격이 1.4배가 되고, 조각이 더 많이 나오고, 보스마다 새 전설 부적이나 전설의 다음 단계를 준다.'), fight));
    const ftN = SITES.filter((x) => x.id !== S.id && this.isUnlocked(x) && this.isVisited(x.id)).length + this.travelSpots().length;
    items.push(this._btn('빠른 이동', fight ? '보스전 중에는 이동할 수 없다' : ftN ? `${ftN}곳` : '다른 쉼터를 아직 발견하지 못했다', () => this._renderTravel(), !ftN || fight));
    this._fill(items, this._btn('떠나기', '', () => M.close()));
    if (fight) M.note.textContent = '보스와 싸우는 중이다. 보스를 쓰러뜨리거나 자리를 벗어나야 쉬기와 빠른 이동을 쓸 수 있다.';
    else if (!M.note.textContent) M.note.textContent = '경험치는 레벨에만 쓰고, 은화는 상점과 대장간에서 쓴다.';
  },

  /** 계약 교체 (GDD 10.5 / 16.3): gods met before (signed once, or flagged by the story) into an open slot. */
  _renderContracts() {
    const M = this.menu, g = this.game, C = g.sys.contracts;
    if (!M || !C) return;
    this._page('contracts');
    let list = [];
    try { list = C.list() || []; } catch (_) { list = []; }
    const CS = (() => { try { return C.state?.() || g.state.contracts || {}; } catch (_) { return g.state.contracts || {}; } })();
    const slots = Array.isArray(CS.slots) ? CS.slots : [];
    const open = Math.max(1, CS.open | 0 || 1);
    const nameOf = (id) => list.find((x) => x.id === id)?.name || id;
    const met = (x) => x.signed || CS.signedDay?.[x.id] != null || g.flag('contract.met.' + x.id) || g.flag('god.' + x.id + '.met');
    const items = [];
    const ess = g.sys.stats?.essence ?? g.state.essence ?? 0;
    for (const x of list) {
      if (x.signed || !x.available || !met(x)) continue;
      for (let s = 0; s < Math.min(open, 2); s++) {
        const cur = slots[s];
        const key = s === 0 ? 'Q' : 'R';
        const cost = cur ? 200 : 0;
        items.push(this._btn(`${x.name} → ${key}칸${cur ? ` (${nameOf(cur)} 해지)` : ''}`, cost ? '진액 200' : '', () => {
          let ok = false;
          try { ok = C.sign(x.id, s) !== false; } catch (e) { console.error('[restSites contract]', e); }
          if (ok) { M.note.textContent = `${josa(x.name, '과', '와')} 계약했다. 금기: ${x.taboo || '—'}`; M.page = 'main'; this._renderMain(); }
          else M.note.textContent = cost && ess < cost ? '진액이 모자라다. 교체 비용은 200이다.' : '이 칸에는 맺을 수 없다.';
        }, cost > 0 && ess < cost));
      }
    }
    if (!items.length) M.note.textContent = '바꿔 맺을 수 있는 신이 없다. 먼저 사당에서 만나야 한다.';
    this._fill(items, this._back());
  },

  /** 시간 보내기: 아침까지 / 해 질 녘까지. 쉬기와 똑같이 차고 돌아온다. */
  _renderWait() {
    const M = this.menu;
    if (!M) return;
    if (M.confirmRest) M.page = 'wait'; else this._page('wait'); // 금기 경고는 지우지 않는다
    const items = [];
    let blood = false;
    for (const [k, U] of Object.entries(REST_UNTIL)) {
      const w = this.waitInfo(k);
      if (w.reason === 'blood') { blood = true; continue; }
      items.push(this._btn(M.confirmRest ? `그래도 ${U.label.replace('쉬기', '쉰다')}` : U.label, `${w.next ? '다음 날 ' : ''}${U.hour}시 · ${Math.max(1, Math.round(w.hours))}시간`, () => this._doRest(k), !w.ok));
    }
    this._fill(items, this._back());
    if (blood) M.note.textContent = '핏빛 달이 떠 있다. 이 밤이 지나야 시간을 보낼 수 있다. 그냥 쉬는 것은 된다.';
    else if (!M.confirmRest) M.note.textContent = '쉬기와 같다. 체력과 병이 차고, 쓰러뜨린 적이 돌아온다.';
  },

  /** 능력치 다시 나누기(화덕). 한 번 더 눌러 확정하면 점수를 돌려받고 능력치 화면이 열린다. */
  _respec() {
    const M = this.menu, g = this.game, ST = g.sys.stats;
    if (!M || !ST?.respec) return;
    const R = ST.respecInfo();
    if (M.confirmRespec && !this._again('confirmRespec')) return;
    if (!M.confirmRespec) {
      M.confirmRespec = performance.now();
      this._renderMain();
      M.note.textContent = `올린 능력치 ${R.points}점을 모두 돌려받아 처음부터 다시 나눈다. ${R.cost ? `은화 ${R.cost}이 든다.` : '이번은 무료다. 다음부터는 은화가 든다.'} 레벨과 특기는 그대로다.`;
      return;
    }
    const r = ST.respec();
    if (!r?.ok) { M.confirmRespec = false; M.note.textContent = r?.reason === 'salt' ? '은화가 모자라다.' : '돌려받을 능력치가 없다.'; this._renderMain(); return; }
    const S = M.S;
    this._handOff(() => ST.openLevelUp({ onClose: this._reopen(S) }));
  },

  /** contracts.wouldViolate(action) -> god id | null (taboo pre-check), with contracts.warn(god). */
  _taboo(action) {
    const C = this.game.sys.contracts;
    if (!C?.wouldViolate) return null;
    let god = null;
    try { god = C.wouldViolate(action) || null; } catch (_) { god = null; }
    if (god) { try { C.warn?.(god); } catch (_) { /* ignore */ } }
    return god;
  },

  _renderTravel() {
    const M = this.menu;
    if (!M) return;
    this._page('travel');
    const items = [];
    for (const x of SITES) {
      if (x.id === M.S.id || !this.isUnlocked(x) || !this.isVisited(x.id)) continue;
      items.push(this._btn(x.name, x.kind === 'lamp' ? '쉼터 · 흰 등' : '쉼터 · 화덕', () => { M.close(); this.fastTravel(x.id); }));
    }
    const spots = this.travelSpots();
    if (spots.length) items.push(h('div.sec', {}, '전망 지점'));
    for (const p of spots) items.push(this._btn(p.name || '전망 지점', '전망 지점', () => { M.close(); this.fastTravelTo(p); }));
    this._fill(items, this._back());
  },

  /** 가진 무기마다 고를 수 있는 기술 [{weaponId, weaponName, skills:[{id,name,desc,stamina,cd}], pick}] (기술이 둘 이상인 무기만) */
  _skillRows() {
    const g = this.game, C = g.sys.combat, st = g.state;
    const out = [], seen = new Set();
    for (const w of st.gear?.weapons || []) {
      if (!w || seen.has(w.id)) continue;
      seen.add(w.id);
      let list = [];
      try { list = C.weaponSkills(w.id) || []; } catch (_) { list = []; }
      if (!Array.isArray(list) || list.length < 2) continue;
      const n = st.skillPick?.[w.id] | 0;
      out.push({ weaponId: w.id, weaponName: g.sys.items?.weaponName?.({ id: w.id, lv: 0 }) || w.id, skills: list, pick: n > 0 && n < list.length ? n : 0 });
    }
    return out;
  },
  /** 무기 기술 고르기: 무기마다 둘 중 하나. state.skillPick[무기 id] = 0 | 1 */
  _renderSkills() {
    const M = this.menu, g = this.game, st = g.state;
    if (!M) return;
    this._page('skills');
    const items = [];
    for (const row of this._skillRows()) {
      items.push(h('div.sec', {}, row.weaponName));
      row.skills.forEach((S, i) => {
        const on = i === row.pick;
        const cost = [S.stamina ? `기력 ${S.stamina}` : '', S.cd ? `재사용 ${S.cd}초` : ''].filter(Boolean).join(' · ');
        const b = h('button' + (on ? '.on' : ''), { onclick: (e) => {
          e.stopPropagation();
          if (!st.skillPick || typeof st.skillPick !== 'object') st.skillPick = {};
          st.skillPick[row.weaponId] = i;
          g.events.emit('skill:pick', { weapon: row.weaponId, index: i, id: S.id });
          M.note.textContent = on ? `${row.weaponName}의 기술은 이미 '${S.name}'이다.` : `이제 ${row.weaponName}의 기술은 '${S.name}'이다.`;
          this._renderSkills();
        } }, h('span.nm', {}, S.name, on ? h('span.chip', {}, '사용 중') : null), cost ? h('span.cost', {}, cost) : null, S.desc ? h('span.desc', {}, S.desc) : null);
        items.push(b);
      });
    }
    this._fill(items, this._back());
    if (!M.note.textContent) M.note.textContent = `무기마다 기술 하나를 골라 쓴다. 막기를 누른 채 강공격, 또는 ${this._key('weaponSkill', 'Z')}.`;
  },

  /** 제작 목록: 약초 달이기 · 숫돌 깎기 · 불씨 단지 빚기 */
  _renderCraft() {
    const M = this.menu, g = this.game, I = g.sys.items;
    if (!M || !I?.recipes) return;
    this._page('craft');
    const items = [];
    for (const r of I.recipes()) {
      items.push(this._btn(`${r.label} — ${r.name} (${r.have}/${r.max})`, r.needText, () => {
        const res = I.craft(r.id);
        M.note.textContent = res.ok ? `${r.name} 하나를 만들었다. 퀵아이템 칸에서 쓴다.` : res.reason === 'full' ? '더는 들 수 없다.' : '재료가 모자라다.';
        this._renderCraft();
      }, !r.can));
    }
    this._fill(items, this._back());
    if (!M.note.textContent) { const k = this._key('useItem', 'V'); M.note.textContent = `약초는 달이고, 재얼음은 깎는다. 만든 것은 ${josa(k, '으로', '로')} 쓴다.`; }
  },
  /** 화면에 적는 키: 바꾼 키를 따른다. */
  _key(action, dflt) { return this.game.keyLabel?.(action) || dflt; },

  /** 다음 회차: 되돌릴 수 없으므로 되묻는 창으로 묻는다(단추가 제자리에서 '확정'으로 바뀌면 두 번 누르기에 저절로 눌린다). */
  async _askCycle(fine) {
    const M = this.menu, SC = this.game.sys.screens;
    if (!M) return;
    if (SC?.confirm && !await SC.confirm({ text: '다음 회차를 시작한다. 되돌릴 수 없다.', fine, yes: '다음 회차 시작', no: '취소', danger: true })) return;
    if (this.menu === M) this._handOff(() => this.game.sys.loot.startNextCycle());
  },
  /** 한 번 더 눌러 확정하는 단추(M[k]에 처음 누른 때를 적는다): 곧바로 이어진 누르기는 두 번 누르기로 보고 거른다. true면 확정. */
  _again(k) { return performance.now() - this.menu[k] > 600; },
  _handOff(fn) {
    const M = this.menu;
    if (M) M.close();
    try { fn(); } catch (e) { console.error('[restSites]', e); }
  },

  async _doRest(until = null) {
    const M = this.menu;
    if (!M) return;
    if (M.confirmRest && !this._again('confirmRest')) return;
    if (M.S.kind === 'lamp' && !M.confirmRest && this._taboo('restLamp')) {
      M.confirmRest = performance.now();
      M.note.textContent = '계약의 금기가 손목을 조인다. 흰 등 아래에서 쉬면 금기를 어기게 된다.';
      if (until) this._renderWait(); else this._renderMain();
      return;
    }
    const id = M.S.id;
    M.close();
    await this.rest(id, until ? { until } : {});
  },

  _healScar() {
    const M = this.menu, g = this.game;
    if (!M || !spendSalt(g, 5)) return;
    let ok = false;
    try { ok = g.sys.stats.healScar() !== false; } catch (_) { ok = false; }
    if (!ok) { g.sys.stats?.addSalt?.(5); M.note.textContent = isOpen(g) ? '씻어 낼 흉터가 없다. 은화는 도로 넣었다.' : '씻어 낼 흉터가 없다. 소금은 도로 주머니에 넣었다.'; return; }
    sfx(g, 'splash', { volume: 0.4 });
    M.note.textContent = '소금물로 흉터를 씻어 낸다. 따갑다. 그래도 조금 옅어졌다.';
    this._renderMain();
  },

  _eat() {
    const M = this.menu, g = this.game;
    if (!M) return;
    const S = M.S, st = g.state;
    if (M.confirmEat && !this._again('confirmEat')) return;
    if (!S.fallen && !M.confirmEat && this._taboo('eatNative')) {
      M.confirmEat = performance.now();
      M.note.textContent = '계약의 금기가 목을 조인다. 원주민의 밥을 먹으면 금기를 어기게 된다.';
      this._renderMain();
      return;
    }
    M.confirmEat = false;
    if (!st.rest.meals) st.rest.meals = {};
    st.rest.meals[S.id] = g.sky?.day ?? 1;
    const p = g.player;
    p.heal?.(p.hpMax * 0.25);
    g.events.emit('eat', { site: S.id, food: S.food, native: !S.fallen, communal: !S.fallen });
    sfx(g, 'eat', { volume: 0.6 });
    this._renderMain();
    M.note.textContent = MEAL_LINES[S.id] || '따뜻하다. 그것만으로 충분했다.';
  },

  _ritual() {
    const M = this.menu, g = this.game;
    if (!M || !spendSalt(g, 40)) return;
    const st = g.state;
    st.rest.ritualDay = g.sky?.day ?? 1;
    addClock(g, -1, 'ritual');
    addSugar(g, -5, 'ritual');
    g.events.emit('ritual:salt', { site: M.S.id });
    sfx(g, 'fireCrackle', { volume: 0.8 });
    this._renderMain();
    M.note.textContent = (M.S.priest ? josa(M.S.priest, '이', '가') : '누군가') + ' 소금을 한 줌 쥐어 어깨 너머로 뿌린다. 시든 냄새가 한 걸음 물러난다.';
  },

  async _hasol() {
    const M = this.menu, g = this.game;
    if (!M) return;
    const st = g.state;
    // the story owns the 12 hearth talks (GDD 19): quests.hasolTalk() counts them, whispers, emits 'hasol:talk'
    const Q = g.sys.quests;
    if (typeof Q?.hasolTalk === 'function') {
      M.close();
      try { await Q.hasolTalk(); } catch (e) { console.error('[restSites hasolTalk]', e); }
      return;
    }
    st.rest.talks = (st.rest.talks || 0) + 1;
    const ev = { site: M.S.id, count: st.rest.talks, handled: false };
    g.events.emit('hasol:talk', ev);
    if (ev.handled) { M.close(); return; }
    const line = HASOL_LINES[(st.rest.talks - 1) % HASOL_LINES.length];
    M.note.textContent = line;
    hasolWhisper(g, line, 5);
  },

  /**
   * 쉼터 곁에는 늘 사람이 서 있어 E가 '말 걸기'에 먼저 잡히곤 했다(자유 탐험). 쉼터와 사람이 함께 손 닿는 곳에 있고
   * 쉼터가 더 가깝거나 쉼터를 보고 있으면 쉼터의 점수를 그 사람보다 조금 앞에 둔다. 사람에게 다가가 그쪽을 보면 전처럼 말을 건다.
   * 닿는 거리(reach)는 그대로다. 사람보다 더 가까이 있는 다른 것(상자·계산대)은 앞지르지 않는다.
   */
  _promptTick(game) {
    const p = game.player?.pos, on = isOpen(game) && game.mode === 'play';
    for (const [S, it] of this._its || []) {
      let pr = REST_PROMPT.base;
      if (on && p && Math.abs(S.x - p.x) < 4 && Math.abs(S.z - p.z) < 4 && it.enabled()) pr = Math.max(pr, this._overTalk(game, S, p));
      it.priority = pr; it.radius = REST_PROMPT.reach - pr;
    }
  },
  _overTalk(game, S, p) {
    const d = S.pos.distanceTo(p);
    if (d >= REST_PROMPT.reach) return 0;
    const flat = (q) => Math.hypot(q.x - p.x, q.z - p.z), yaw = game.rig?.viewYaw?.() ?? game.player.yaw ?? 0;
    const off = (q) => { const a = Math.atan2(q.x - p.x, q.z - p.z) - yaw; return Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); };
    let need = 0;
    for (const o of game.interactables || []) {
      if (!o.onInteract || (o.enabled && !o.enabled())) continue;
      const q = typeof o.pos === 'function' ? o.pos() : o.pos, s = q.distanceTo(p) - (o.priority || 0);
      if (s >= o.radius || !/^말 걸기/.test(String(typeof o.label === 'function' ? o.label() : o.label))) continue;
      if (flat(S) < flat(q) || (off(S) < REST_PROMPT.look && off(S) < off(q))) need = Math.max(need, d - s + REST_PROMPT.talk);
    }
    return need;
  },

  // ------------------------------------------------------------------ frame
  _refreshVisuals() {
    for (const S of SITES) {
      const on = this.isUnlocked(S) ? 1 : 0;
      this.glow.setOn(S.glowIdx, on);
      this.glow.setOn(S.glowIdx + 1, on * (S.kind === 'lamp' ? 0.5 : 0.8));
      if (S.emberIdx != null) this.embers.setOn(S.emberIdx, !!on);
    }
  },

  onNewGame(state) {
    // a new character never inherits the previous one's in-memory hearth backup
    this._memBackup = null;
    this._initRest(state);
  },
  onLoad(state) {
    this._initRest(state);
    if (!this._memFor()) this._memBackup = null;
  },
  _initRest(state) {
    if (!state.rest) state.rest = { last: 'first', visited: [] };
    if (!state.rest.last) state.rest.last = 'first';
    if (!state.rest.visited) state.rest.visited = [];
    // 이야기의 끝을 본 옛 기록: 마지막 쉼터가 심연 아래로 남아 있으면 끝에서 깨어난 염막으로 옮긴다
    if (state.mode !== 'open' && state.flags?.['ending.done'] && this.site(state.rest.last)?.interior != null) { state.rest.last = 'yeommak'; if (!state.rest.visited.includes('yeommak')) state.rest.visited.push('yeommak'); }
    this.menu = null; this.resting = false; this._dirty = true;
    const L = this._hearthLook?.[state.mode === 'open' ? 'open' : 'story'];
    if (L) { this.hearthMesh.geometry = L.geometry; this.hearthMesh.material = L.material; }
  },

  update(dt, game) {
    this.timeline.update(dt);
    this._promptTick(game);
    if (isOpen(game) && game.mode === 'play') { this._discT = (this._discT || 0) - dt; if (this._discT <= 0) { this._discT = 0.5; this._discoverNear(); } }
    if (this._dirty || (game.frame % 90) === 0) { this._dirty = false; this._refreshVisuals(); }
    this.glow.update(dt, game);
    this.embers.update(dt, game);
  },

  _css() {
    injectStyle('ws-rest-css', `
      .ws-rest{box-sizing:border-box;display:flex;flex-direction:column;min-width:min(300px,94vw);max-width:min(94vw,calc(400px*var(--ts,1)));max-height:94vh;padding:18px 20px 16px;background:rgba(16,13,11,.95);border:1px solid #6b4a32;color:#d8cfc2;font-family:var(--font);box-shadow:0 12px 40px rgba(0,0,0,.6);border-radius:2px;--edge:255,150,80;--bg:#100d0b}
      .ws-rest.lamp{border-color:#8fa6c8;color:#cfe3ff;font-family:"D2Coding","Consolas",monospace;background:rgba(8,10,16,.92);--edge:160,195,255;--bg:#080a10}
      .ws-rest>*{flex:none}
      .ws-rest h3{margin:0 0 4px;font-size:max(12px,calc(18px*var(--ts,1)));font-weight:600;letter-spacing:1px}
      .ws-rest .sub{font-size:max(12px,calc(13px*var(--ts,1)));opacity:.7;margin-bottom:12px;word-break:keep-all}
      .ws-rest button{display:block;width:100%;text-align:left;margin:4px 0;padding:9px 12px;background:transparent;border:1px solid rgba(216,207,194,.22);color:inherit;font:inherit;font-size:max(12px,calc(15px*var(--ts,1)));cursor:pointer;border-radius:1px}
      .ws-rest.hearth button:hover:not(:disabled){background:rgba(255,122,42,.12);border-color:#ff7a2a}
      .ws-rest.lamp button:hover:not(:disabled){background:rgba(207,227,255,.08);border-color:#cfe3ff}
      .ws-rest button:disabled{opacity:.35;cursor:default}
      .ws-rest .cost{float:right;opacity:.6;font-size:max(12px,calc(13px*var(--ts,1)))}
      .ws-rest .note{margin-top:8px;font-size:max(12px,calc(13.5px*var(--ts,1)));line-height:1.65;color:#d8c8b0;font-style:italic;min-height:1.6em;word-break:keep-all}
      .ws-rest.lamp .note{color:#a9bcd8;font-style:normal}
      .ws-rest.plain{font-family:var(--font)}
      .ws-rest.plain .note{font-style:normal}
      .ws-rest h3 .kind{float:right;font-size:max(12px,calc(11px*var(--ts,1)));font-weight:400;letter-spacing:1px;opacity:.6;border:1px solid currentColor;padding:1px 6px;margin-top:3px}
      /* 목록만 넘겨 본다. 위나 아래에 더 있으면 그쪽 가장자리가 밝아지고 넘김 막대가 보인다 */
      .ws-rest .list{flex:0 1 auto;min-height:5.5em;overflow-y:auto;background:linear-gradient(var(--bg) 40%,transparent) top/100% 30px no-repeat local,linear-gradient(transparent,var(--bg) 60%) bottom/100% 30px no-repeat local,linear-gradient(rgba(var(--edge),.34),transparent) top/100% 14px no-repeat scroll,linear-gradient(transparent,rgba(var(--edge),.34)) bottom/100% 14px no-repeat scroll}
      .ws-rest .list::-webkit-scrollbar{width:10px}
      .ws-rest .list::-webkit-scrollbar-thumb{background:rgba(var(--edge),.5)}
      .ws-rest .list::-webkit-scrollbar-track{background:rgba(255,255,255,.06)}
      .ws-rest .foot{margin-top:4px;padding-top:4px;border-top:1px solid rgba(216,207,194,.14)}
      .ws-rest .sec{font-size:max(12px,calc(12px*var(--ts,1)));letter-spacing:2px;opacity:.65;margin:10px 0 2px}
      .ws-rest button.on{border-color:currentColor;background:rgba(216,207,194,.08)}
      .ws-rest button .desc{display:block;clear:both;font-size:max(12px,calc(12.5px*var(--ts,1)));line-height:1.5;opacity:.75;margin-top:4px;white-space:normal;word-break:keep-all}
      .ws-rest button .chip{font-size:max(12px,calc(11px*var(--ts,1)));border:1px solid currentColor;padding:0 5px;margin-left:8px;opacity:.8}
      @media (max-height:800px){.ws-rest{padding:14px 18px 10px}.ws-rest .sub{margin-bottom:8px}.ws-rest button{margin:3px 0;padding:6px 12px}.ws-rest .note{margin-top:4px}}`);
  },
};
