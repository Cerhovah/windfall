// Village layout data (GDD 14.2, 15.3). Pure logic: depends only on the heightfield (bake() must have run)
// and the seeded RNG, so Node tools can import it (tools/villages.test.mjs).
// layoutVillages() → plain objects ({x,y,z}); the villages system turns them into Vector3s and meshes.
// Five villages: 염막 · 쇠울음 광산촌 · 이끼사원 (원주민, 초가와 돌담), 빙막 (낙과 천막촌), 빈울 (이미 수확된
// 바람길의 파스텔 마을, 모델과 색을 그대로 둔다). House tags stay the keepsake-clue vocabulary (delivery).
import { height, normal } from '../world/heightfield.js';
import { mulberry32, hashString } from '../core/noise.js';
import { REST_SITES, REST_CLEAR_R, SUBWAY_WRECK, ENDFIRE_HUT, DROWNED_SHRINE, ARENAS } from './landmarks.js';

// ------------------------------------------------------------------ tag vocabularies
export const ROOFS = ['red', 'blue', 'green', 'yellow', 'purple'];
export const DOORS = ['white', 'brown', 'skyblue'];
export const LIGHTS = ['evening', 'allnight', 'off'];
export const YARDS = ['cat', 'coop', 'pots', 'laundry', 'none'];
export const TAG_KEYS = ['roof', 'door', 'smoke', 'light', 'yard', 'floors'];

// 빈울 keeps the Tailwind Post colors exactly.
export const ROOF_COLORS = { red: '#e0594a', blue: '#4c8fdc', green: '#58b35e', yellow: '#f0c443', purple: '#9b6bd3' };
export const DOOR_COLORS = { white: '#f7f4ee', brown: '#8b5a36', skyblue: '#7fcbf2' };
// Native villages: thatch roofs carry a dyed ridge cloth (용마루 천) in the roof tag's color, dull and weathered.
export const CLOTH_COLORS = { red: '#6e3a32', blue: '#3c4b5c', green: '#46553f', yellow: '#7d6a3e', purple: '#4f4358' };
export const NATIVE_DOOR_COLORS = { white: '#a9a397', brown: '#4d3a2c', skyblue: '#55636b' };
// 빙막 tents: tarp colors (salvaged, sun-bleached)
export const TARP_COLORS = { red: '#7a4a42', blue: '#4a5a6c', green: '#55604c', yellow: '#8a7a52', purple: '#5c5266' };

// Korean words for clue text (delivery may reuse). Pattern names double as the color-blind cue.
export const ROOF_KO = { red: '빨간', blue: '파란', green: '초록', yellow: '노란', purple: '보라' };
export const ROOF_PATTERN_KO = { red: '줄무늬 기와', blue: '물결무늬 기와', green: '바둑무늬 기와', yellow: '물방울무늬 기와', purple: '비늘무늬 기와' };
export const CLOTH_KO = { red: '붉은', blue: '쪽빛', green: '풀빛', yellow: '누런', purple: '검보라' };
export const TARP_KO = { red: '붉은', blue: '푸른', green: '풀색', yellow: '누런', purple: '보랏빛' };
export const DOOR_KO = { white: '하얀', brown: '갈색', skyblue: '하늘색' };
export const NATIVE_DOOR_KO = { white: '바랜 흰', brown: '검은 갈색', skyblue: '물 빠진 파란' };
export const LIGHT_KO = { evening: '저녁에만 불이 켜지는', allnight: '밤새 불이 켜져 있는', off: '늘 불이 꺼져 있는', trust: '마음이 열린 만큼 불이 켜지는' };
export const YARD_KO = { cat: '고양이가 사는', coop: '닭장이 있는', pots: '화분이 늘어선', laundry: '빨랫줄이 있는', none: '마당이 휑한' };
export const NATIVE_YARD_KO = { cat: '검은 고양이가 지키는', coop: '닭장이 있는', pots: '독이 늘어선', laundry: '그물을 너는', none: '마당이 휑한' };
export const LANDMARK_KO = {
  windmill: '풍차', well: '우물', bigtree: '큰나무', lighthouse: '등대', bridge: '다리', arch: '바위 아치', mushroom: '버섯',
  hotspring: '온천', netrack: '그물대', saltpile: '소금 더미', forge: '대장간', carriage: '객차 조각', vending: '자판기',
  signpost: '승강장 표지판',
};
// Player-facing order words are compass words so they don't depend on which way the player faces.
// Internal keys stay 'left'/'middle'/'right' (tags, tests, greedyClue).
export const ORDER_KO = { left: '서쪽', middle: '가운데', right: '동쪽' };
/** Landmark order convention: sorted west→east (smaller x = 'left' = 서쪽) as on the north-up map. */
export const ORDER_RULE = 'x';

export const PERSONALITIES = ['과묵', '경계', '퉁명', '느긋'];
const BODY_COLORS = ['#7a6a5a', '#6a6258', '#5e6670', '#6b6450', '#70645e', '#5a5a52', '#76695c', '#646a62'];

const restXY = (id) => { const s = REST_SITES.find((r) => r.id === id); return [s.x, s.z]; };

// ------------------------------------------------------------------ village definitions
// Coordinates from GDD 14.2 / data/regions.js PLACES. Stamp radii come from heightfield STAMPS.
export const VILLAGE_DEFS = {
  yeommak: {
    key: 'yeommak', name: '염막', region: 1, center: [640, 700], y: 4, radius: 80, count: 9, style: 'salt',
    sub: '소금과 잠수부의 갯마을', smoke: [3, 4], trust: 'yeommak', trustMax: 5, oldKey: 'mulbi',
    clueKeys: ['roof', 'door', 'smoke', 'yard', 'floors'],
    names: ['옥분', '갯돌', '물밑', '염수', '바지', '곱새', '덕배', '말순', '숨비'],
    landmarks: [
      { kind: 'well', x: 612, z: 688 }, { kind: 'well', x: 662, z: 730 },
      { kind: 'netrack', x: 596, z: 740 }, { kind: 'saltpile', x: 676, z: 670 },
    ],
    plaza: { x: 640, z: 700, r: 10 }, // 공동 화덕 (rest site 5) stands in the middle
    blockers: [[640, 700, 13], [612, 688, 5], [662, 730, 5], [596, 740, 7], [676, 670, 6], [700, 720, 6], [712, 724, 6], [690, 690, 6], [686, 744, 5]],
    rMin: 18, rMax: 70, xMax: 704,
  },
  soeul: {
    key: 'soeul', name: '쇠울음 광산촌', region: 2, center: [520, -220], y: 35, radius: 80, count: 10, style: 'mine',
    sub: '쇠가 우는 골짜기의 광부 마을', smoke: [3, 4], trust: 'soeul', trustMax: 3, oldKey: 'guriul',
    clueKeys: ['roof', 'door', 'smoke', 'yard', 'floors'],
    names: ['쇠말', '갱목', '돌쇠', '철순', '무쇠', '곡쇠', '부싯돌', '광순', '옹기', '맷돌'],
    landmarks: [
      { kind: 'arch', x: 470, z: -250 }, { kind: 'arch', x: 555, z: -168 }, { kind: 'arch', x: 576, z: -262 },
      { kind: 'forge', x: 550, z: -199 },
    ],
    plaza: { x: 520, z: -220, r: ARENAS.soeulPlaza.r }, // 광장 = B4 arena, kept empty
    blockers: [[520, -220, ARENAS.soeulPlaza.r + 6], [470, -250, 8], [555, -168, 8], [576, -262, 8], [550, -199, 8]],
    rMin: 34, rMax: 70,
  },
  iki: {
    key: 'iki', name: '이끼사원', region: 3, center: [-520, -200], y: 50, radius: 80, count: 10, style: 'mossnest',
    sub: '거목에 기대 지은 젖은 사원', smoke: [3, 3], trust: 'iki', trustMax: 3, oldKey: 'mossnest',
    clueKeys: ['roof', 'door', 'smoke', 'yard', 'floors'],
    names: ['이령', '물이끼', '버들', '고사리', '다래', '머루', '새벽', '개암', '오디', '도라지'],
    landmarks: [
      { kind: 'bigtree', x: -545, z: -212 }, { kind: 'bigtree', x: -486, z: -226 }, { kind: 'bigtree', x: -520, z: -158 },
      { kind: 'mushroom', x: -566, z: -166 }, { kind: 'mushroom', x: -476, z: -180 },
    ],
    plaza: { x: -520, z: -200, r: 6 }, // the hearth (rest site 9) sits in the log circle
    trees: [{ x: -545, z: -212, houses: 4 }, { x: -486, z: -226, houses: 3 }, { x: -520, z: -158, houses: 3, mushroomHuts: true }],
    platformRise: 25,
    blockers: [],
    rMax: 70,
  },
  bingmak: {
    key: 'bingmak', name: '빙막', region: 4, center: [-120, -640], y: 240, radius: 70, count: 8, style: 'tent',
    sub: '먼저 떨어진 낙과들의 천막촌', smoke: [3, 4], trust: null, oldKey: 'gimseorim',
    clueKeys: ['roof', 'door', 'smoke', 'light', 'yard'], floorsFixed: 1,
    names: ['한설아', '김민재', '박서윤', '최도현', '정하린', '오세진', '유가람', '문지호'],
    landmarks: [
      { kind: 'carriage', x: -150, z: -662 }, { kind: 'vending', x: -90, z: -664 }, { kind: 'signpost', x: -146, z: -610 },
    ],
    plaza: { x: -120, z: -640, r: 7 }, // 낙과식 화덕 (rest site 11)
    blockers: [[-150, -662, 11], [-90, -664, 6], [-146, -610, 5], [-120, -640, 11], [-96, -622, 6]],
    rMin: 15, rMax: 56,
  },
  binul: {
    key: 'binul', name: '빈울', region: 0, center: [-560, 600], y: 22, radius: 90, count: 14, style: 'sallang',
    sub: '이미 거둬진 마을', smoke: [2, 2], trust: null, harvested: true, noResident: true, oldKey: 'sallang',
    clueKeys: TAG_KEYS,
    names: ['콩이', '단추', '호두', '율무', '밤톨', '조약', '솔잎', '들깨', '몽실', '보리', '깨비', '도토리', '찹쌀', '누룽지'],
    landmarks: [
      { kind: 'windmill', x: -620, z: 560 }, { kind: 'windmill', x: -600, z: 640 }, { kind: 'windmill', x: -500, z: 660 },
      { kind: 'well', x: -558, z: 598 }, { kind: 'bigtree', x: -522, z: 632 }, { kind: 'bridge', x: -625, z: 647 },
    ],
    plaza: { x: -558, z: 598, r: 9 },
    // [x, z, r] keep-out discs for houses (post office moved off rest site 3 at (-540, 580))
    blockers: [[-524, 562, 16], [-540, 580, 7], [-575, 615, 10], [-620, 560, 8], [-600, 640, 8], [-500, 660, 8], [-640, 590, 10],
      [-558, 598, 10], [-522, 632, 8], [-625, 647, 6], [-640, 625, 4], [-632, 636, 4], [-618, 658, 4], [-610, 670, 4]],
    rMax: 84,
  },
};
export const VILLAGE_KEYS = Object.keys(VILLAGE_DEFS);
/** Tailwind Post key → new key (old systems, saves). */
export const OLD_VILLAGE_KEYS = Object.fromEntries(VILLAGE_KEYS.map((k) => [VILLAGE_DEFS[k].oldKey, k]));

// Main NPCs who live in a village house (GDD 15.2). npcs spawns them by residentId.
const MAJOR_RESIDENTS = {
  yeommak: [{ name: '옥분', id: 'okbun', pick: 'near', at: [642, 704] }],
  soeul: [{ name: '쇠말', id: 'soemal', pick: 'near', at: [550, -199] }],
  iki: [{ name: '이령', id: 'iryeong', pick: 'tree0' }],
  bingmak: [{ name: '한설아', id: 'seolah', pick: 'near', at: [-120, -640] }],
};

// Post office local layout (front = +z, meters). Shared with world/buildings.js.
export const PO_LOCAL = {
  w: 14, d: 10, counter: [-2.0, 8.7], clerk: [-2.0, 5.9], board: [8.6, 7.0], bench: [3.0, 12.6],
  workshop: [-10.2, -0.5], postbox: [-6.8, 10.8], door: [3.0, 6.6],
};

// ------------------------------------------------------------------ helpers
const D2R = Math.PI / 180;
const SLOPE_OK = Math.cos(20 * D2R);

function pickW(rng, table) {
  let s = 0; for (const k in table) s += table[k];
  let r = rng() * s;
  for (const k in table) { r -= table[k]; if (r <= 0) return k; }
  return Object.keys(table)[0];
}
function shuffle(rng, a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
const dist2 = (ax, az, bx, bz) => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);
/** local (lx,lz) → world offset for rotation rotY (three.js Y rotation; local +z = facing). */
export function rotXZ(lx, lz, rotY) {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  return [lx * c + lz * s, -lx * s + lz * c];
}

function footprintOK(x, z, hw, hd, rotY) {
  if (normal(x, z, 1.5).y < SLOPE_OK) return false;
  const h0 = height(x, z);
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    const [ox, oz] = rotXZ(sx * hw, sz * hd, rotY);
    const xx = x + ox, zz = z + oz;
    if (normal(xx, zz, 1.5).y < SLOPE_OK) return false;
    if (Math.abs(height(xx, zz) - h0) > 1.2) return false;
  }
  return true;
}

/** Rest sites never get a house, wall or prop within REST_CLEAR_R (+pad). */
export function nearRestSite(x, z, pad = 0) {
  for (const s of REST_SITES) if (dist2(x, z, s.x, s.z) < (REST_CLEAR_R + pad) * (REST_CLEAR_R + pad)) return s;
  return null;
}

// ------------------------------------------------------------------ clue verification
/**
 * Greedy clue: start from village + nearest-landmark relation, then repeatedly add the tag that leaves the
 * fewest candidates, up to 4 tags. keys defaults to the house's village clueKeys (trust villages leave out
 * 'light', whose windows follow 신뢰; tents leave out 'floors'). Returns tag keys or null.
 */
export function greedyClue(house, all, maxTags = 4, keys = house.clueKeys || TAG_KEYS) {
  let cand = all.filter((o) => o.village === house.village && o.tags.landmark === house.tags.landmark && o.tags.landmarkOrder === house.tags.landmarkOrder);
  const used = [];
  while (cand.length > 1 && used.length < maxTags) {
    let best = null, bestN = cand.length;
    for (const k of keys) {
      if (used.includes(k)) continue;
      const n = cand.reduce((a, o) => a + (o.tags[k] === house.tags[k] ? 1 : 0), 0);
      if (n < bestN) { bestN = n; best = k; }
    }
    if (!best) return null;
    used.push(best);
    cand = cand.filter((o) => o.tags[best] === house.tags[best]);
  }
  return cand.length === 1 ? used : null;
}

// ------------------------------------------------------------------ layout
let _cache = null;

/** Deterministic layout of all villages + special buildings. Requires heightfield bake(). Cached. */
export function layoutVillages() {
  if (_cache) return _cache;
  const houses = [];
  const villages = {};
  for (const key of VILLAGE_KEYS) {
    const def = VILLAGE_DEFS[key];
    const rng = mulberry32(hashString('village-' + (def.oldKey || key)));
    const V = {
      key, name: def.name, region: def.region, style: def.style, sub: def.sub, trust: def.trust || null, trustMax: def.trustMax || 0,
      harvested: !!def.harvested, oldKey: def.oldKey,
      center: { x: def.center[0], y: def.y, z: def.center[1] }, radius: def.radius,
      plaza: { ...def.plaza, y: def.y },
      landmarks: [], houses: [], trees: [],
    };
    // landmarks with order by x
    const lm = def.landmarks.map((l, i) => ({ ...l, id: `${key}-${l.kind}-${i}`, y: height(l.x, l.z), name: LANDMARK_KO[l.kind], order: null, count: 1 }));
    const byKind = {};
    for (const l of lm) (byKind[l.kind] ||= []).push(l);
    for (const kind in byKind) {
      const arr = byKind[kind].slice().sort((a, b) => a.x - b.x);
      arr.forEach((l, i) => {
        l.count = arr.length;
        if (arr.length === 1) l.order = null;
        else if (arr.length === 2) l.order = i === 0 ? 'left' : 'right';
        else l.order = i === 0 ? 'left' : i === arr.length - 1 ? 'right' : 'middle';
      });
    }
    V.landmarks = lm;

    const raw = key === 'iki' ? placeTreeHouses(def, V, rng) : placeScatter(def, V, rng);
    // ids: sort clockwise from north around the center for stable numbering
    raw.sort((a, b) => angOf(a, V.center) - angOf(b, V.center));
    raw.forEach((h, i) => {
      h.index = i;
      h.id = `${key}-${String(i + 1).padStart(2, '0')}`;
      h.village = key; h.villageName = def.name; h.region = def.region;
      h.clueKeys = def.clueKeys;
      // nearest landmark, plain distance — clue text says '옆', so no far-away landmark may win
      let best = null, bd = Infinity;
      for (const l of lm) {
        const d = Math.sqrt(dist2(h.x, h.z, l.x, l.z));
        if (d < bd) { bd = d; best = l; }
      }
      h.landmark = best;
    });
    assignTags(def, raw, rng);
    assignResidents(def, V, raw, rng);
    // light rank: order in which windows light up as 신뢰 grows (center-out, deterministic)
    const rank = raw.slice().sort((a, b) => dist2(a.x, a.z, V.center.x, V.center.z) - dist2(b.x, b.z, V.center.x, V.center.z));
    rank.forEach((h, i) => { h.lightRank = i; });
    for (const h of raw) { V.houses.push(h.id); houses.push(h); }
    placeBoardPostbox(def, V);
    villages[key] = V;
  }
  const special = layoutSpecial();
  {
    // 빈울: the old notice board and postbox still stand in front of 바람우체국
    const po = special.postOffice, V = villages.binul;
    const at = ([lx, lz]) => { const [ox, oz] = rotXZ(lx, lz, po.rotY); const x = po.x + ox, z = po.z + oz; return { x, y: height(x, z), z, rotY: po.rotY }; };
    V.board = at(PO_LOCAL.board);
    V.postbox = at(PO_LOCAL.postbox);
  }
  const blockers = [];
  for (const key of VILLAGE_KEYS) for (const b of VILLAGE_DEFS[key].blockers) blockers.push({ x: b[0], z: b[1], r: b[2] });
  for (const h of houses) blockers.push({ x: h.x, z: h.z, r: 8 });
  for (const t of villages.iki.trees) blockers.push({ x: t.x, z: t.z, r: 18 });
  for (const s of Object.values(special)) if (s && s.x !== undefined) blockers.push({ x: s.x, z: s.z, r: s.r || 8 });
  _cache = { villages, houses, special, blockers };
  return _cache;
}

function angOf(h, c) {
  let a = Math.atan2(h.x - c.x, -(h.z - c.z)); // 0 = north, clockwise
  if (a < 0) a += Math.PI * 2;
  return a;
}

function houseDims(rng, style) {
  if (style === 'mossnest') return { w: 5.2, d: 5.2 };
  if (style === 'mine') return { w: 5.6 + rng() * 1.4, d: 4.6 + rng() * 0.9 };
  if (style === 'salt') return { w: 5.4 + rng() * 1.4, d: 4.4 + rng() * 0.9 };
  if (style === 'tent') return { w: 4.0 + rng() * 1.0, d: 3.6 + rng() * 0.8 };
  return { w: 5.6 + rng() * 1.8, d: 4.6 + rng() * 1.1 };
}

function placeScatter(def, V, rng) {
  const out = [];
  const cx = V.center.x, cz = V.center.z;
  const rMin = def.rMin ?? 16;
  let minD = def.style === 'tent' ? 11 : 14, tries = 0;
  while (out.length < def.count) {
    if (++tries > 6000) { minD -= 0.5; tries = 0; if (minD < 9) throw new Error('village layout failed: ' + def.key); }
    const a = rng() * Math.PI * 2;
    const r = rMin + Math.sqrt(rng()) * (def.rMax - rMin);
    const x = cx + Math.cos(a) * r, z = cz + Math.sin(a) * r;
    if (def.xMax !== undefined && x > def.xMax) continue;
    let bad = false;
    for (const b of def.blockers) if (dist2(x, z, b[0], b[1]) < (b[2] + 7) * (b[2] + 7)) { bad = true; break; }
    if (bad || nearRestSite(x, z, 7)) continue;
    for (const o of out) if (dist2(x, z, o.x, o.z) < minD * minD) { bad = true; break; }
    if (bad) continue;
    const dims = houseDims(rng, def.style);
    // face the plaza (+ a little jitter so streets feel hand-made)
    const px = V.plaza.x, pz = V.plaza.z;
    const rotY = Math.atan2(px - x, pz - z) + (rng() - 0.5) * 0.5;
    if (!footprintOK(x, z, dims.w / 2 + 2.5, dims.d / 2 + 2.5, rotY)) continue;
    out.push({ x, y: height(x, z), z, rotY, ...dims, platform: null, kind: def.style });
  }
  return out;
}

/** 이끼사원: houses on wooden decks around the giant trees at ground+25 m. */
function placeTreeHouses(def, V, rng) {
  const out = [];
  const trees = def.trees.map((t, i) => ({ ...t, i, ground: height(t.x, t.z) }));
  for (const t of trees) {
    t.platY = t.ground + def.platformRise;
    t.trunkBase = 6.0; t.trunkTop = 3.4; t.height = 54;
    t.rAt = (yRel) => t.trunkBase - (t.trunkBase - t.trunkTop) * Math.min(1, yRel / t.height);
    t.ringIn = t.rAt(def.platformRise) - 0.1;
    t.ringOut = 9.0;
    t.bridgeAngles = [];
  }
  // rope bridges between every pair of trees
  const bridges = [];
  for (let i = 0; i < trees.length; i++) for (let j = i + 1; j < trees.length; j++) {
    const A = trees[i], B = trees[j];
    const ang = Math.atan2(B.z - A.z, B.x - A.x);
    A.bridgeAngles.push(ang); B.bridgeAngles.push(ang + Math.PI);
    bridges.push({ a: i, b: j });
  }
  for (const t of trees) {
    // stairs: start facing the village center, spiral ~1.4 turns counter-clockwise up to the deck
    t.stairStart = Math.atan2(V.center.z - t.z, V.center.x - t.x);
    // houses spread evenly over the largest free arc between the two rope bridges (36° clearance each side)
    const TAU = Math.PI * 2;
    const br = t.bridgeAngles.map((x) => ((x % TAU) + TAU) % TAU).sort((p, q) => p - q);
    let g0 = 0, gLen = -1;
    for (let k = 0; k < br.length; k++) {
      const s0 = br[k], s1 = k + 1 < br.length ? br[k + 1] : br[0] + TAU;
      if (s1 - s0 > gLen) { gLen = s1 - s0; g0 = s0; }
    }
    const margin = 36 * D2R, usable = gLen - margin * 2;
    const chosen = [];
    for (let k = 0; k < t.houses; k++) chosen.push(g0 + margin + (t.houses === 1 ? usable / 2 : (usable * k) / (t.houses - 1)));
    t.houseAngles = chosen;
    const porch = 1.6;
    for (const a of chosen) {
      const dims = houseDims(rng, 'mossnest');
      const rc = t.ringOut + porch + dims.d / 2;
      const x = t.x + Math.cos(a) * rc, z = t.z + Math.sin(a) * rc;
      // door (local +z) faces the trunk
      const rotY = Math.atan2(t.x - x, t.z - z);
      out.push({
        x, y: t.platY, z, rotY, ...dims, kind: t.mushroomHuts ? 'mushroom' : 'mossnest',
        platform: { tree: t.i, angle: a, inner: t.ringOut - 0.3, outer: rc + dims.d / 2 + 1.0, width: dims.w + 5.4 },
      });
    }
  }
  V.trees = trees.map((t) => ({
    i: t.i, x: t.x, z: t.z, ground: t.ground, platY: t.platY, trunkBase: t.trunkBase, trunkTop: t.trunkTop, height: t.height,
    ringIn: t.ringIn, ringOut: t.ringOut, stairStart: t.stairStart, houseAngles: t.houseAngles, bridgeAngles: t.bridgeAngles,
  }));
  V.bridges = bridges;
  return out;
}

function assignTags(def, hs, rng) {
  const n = hs.length;
  const keys = def.clueKeys;
  const pins = new Map(); // index → partial tags
  if (def.key === 'binul') {
    // Tailwind Post's first clue still fits the empty house: "풍차 셋 중 가운데 옆, 빨간 지붕에 저녁에만 불이 켜지는 집, 단추 씨께"
    const mid = hs.filter((h) => h.landmark.kind === 'windmill' && h.landmark.order === 'middle');
    const target = (mid.length ? mid : hs).slice().sort((a, b) => dist2(a.x, a.z, -600, 640) - dist2(b.x, b.z, -600, 640))[0];
    target.pinName = '단추';
    pins.set(target.index, { roof: 'red', light: 'evening' });
  }
  let attempt = 0;
  for (; attempt < 20000; attempt++) {
    // roofs: balanced deck, then shuffled
    let deck = [];
    const pool = def.key === 'binul' ? ['red', 'blue', 'green', 'yellow'] : ROOFS;
    while (deck.length < n) deck.push(...shuffle(rng, pool.slice()));
    deck = deck.slice(0, n);
    if (def.key === 'binul') deck[Math.floor(rng() * n)] = 'purple'; // exactly one purple roof
    shuffle(rng, deck);
    const [s0, s1] = def.smoke;
    const nSmoke = s0 + Math.floor(rng() * (s1 - s0 + 1));
    const smokeIdx = new Set(shuffle(rng, [...Array(n).keys()]).slice(0, nSmoke));
    for (let i = 0; i < n; i++) {
      const h = hs[i];
      h.tags = {
        roof: deck[i],
        door: DOORS[Math.floor(rng() * 3)],
        smoke: smokeIdx.has(i),
        landmark: h.landmark.kind,
        landmarkOrder: h.landmark.order,
        light: keys.includes('light') ? pickW(rng, { evening: 0.42, allnight: 0.32, off: 0.26 }) : 'trust',
        yard: pickW(rng, { cat: 0.24, coop: 0.18, pots: 0.22, laundry: 0.2, none: 0.16 }),
        floors: def.floorsFixed || (rng() < 0.45 ? 2 : 1),
      };
      const p = pins.get(i);
      if (p) Object.assign(h.tags, p);
    }
    if (!checkVillageTags(def, hs)) continue;
    let ok = true;
    for (const h of hs) if (!greedyClue(h, hs, 4, keys)) { ok = false; break; }
    if (ok) break;
  }
  if (attempt >= 20000) throw new Error('tag assignment failed: ' + def.key);
}

function checkVillageTags(def, hs) {
  const keys = def.clueKeys;
  const count = (k, v) => hs.reduce((a, h) => a + (h.tags[k] === v ? 1 : 0), 0);
  if (def.key === 'binul' && count('roof', 'purple') !== 1) return false;
  if (def.key !== 'binul') for (const r of ROOFS) if (count('roof', r) < 1) return false;
  for (const d of DOORS) if (count('door', d) < 1) return false;
  if (keys.includes('light')) for (const l of LIGHTS) if (count('light', l) < 1) return false;
  if (count('yard', 'cat') < 1 || count('yard', 'none') > Math.ceil(hs.length * 0.25)) return false;
  for (const y of ['coop', 'pots', 'laundry']) if (count('yard', y) < 1) return false;
  if (keys.includes('floors')) {
    const two = count('floors', 2);
    if (two < Math.round(hs.length * 0.25) || two > Math.round(hs.length * 0.65)) return false;
  }
  return true;
}

function assignResidents(def, V, hs, rng) {
  const majors = MAJOR_RESIDENTS[def.key] || [];
  const taken = new Set();
  const byPin = hs.find((h) => h.pinName);
  if (byPin) { byPin.resident = byPin.pinName; taken.add(byPin.index); }
  for (const m of majors) {
    let cand = hs.filter((h) => !taken.has(h.index));
    if (m.pick === 'tree0') cand = cand.filter((h) => h.platform && h.platform.tree === 0);
    let h;
    if (m.pick === 'near') {
      const [ax, az] = m.at;
      h = cand.slice().sort((a, b) => dist2(a.x, a.z, ax, az) - dist2(b.x, b.z, ax, az))[0];
    } else h = cand[Math.floor(rng() * cand.length)];
    h.resident = m.name; h.residentId = m.id; h.major = true;
    taken.add(h.index);
  }
  const majorNames = new Set(majors.map((m) => m.name));
  const pool = shuffle(rng, def.names.filter((nm) => !majorNames.has(nm) && nm !== (byPin && byPin.pinName)));
  for (const h of hs) {
    if (!h.resident) h.resident = pool.pop();
    if (!h.residentId) h.residentId = 'r-' + h.id;
    h.major = !!h.major;
    h.noResident = !!def.noResident; // 빈울: the name plates stay, nobody answers
    h.personality = PERSONALITIES[Math.floor(rng() * PERSONALITIES.length)];
    h.pitch = 0.8 + rng() * 0.4;
    h.bodyColor = BODY_COLORS[Math.floor(rng() * BODY_COLORS.length)];
  }
}

function placeBoardPostbox(def, V) {
  const p = V.plaza;
  if (def.key === 'binul') return; // set from the post office in layoutSpecial
  if (def.key === 'iki') {
    const t = V.trees[0];
    const a = t.stairStart - 0.55;
    const r = t.trunkBase + 6.5;
    V.board = { x: t.x + Math.cos(a) * r, z: t.z + Math.sin(a) * r };
    V.board.rotY = Math.atan2(V.center.x - V.board.x, V.center.z - V.board.z);
    const a2 = t.stairStart + 0.55;
    V.postbox = { x: t.x + Math.cos(a2) * r, z: t.z + Math.sin(a2) * r };
    V.postbox.rotY = Math.atan2(V.center.x - V.postbox.x, V.center.z - V.postbox.z);
  } else {
    // board (마을 알림판 / 구인 쪽지) on the north-east edge, keepsake shelf (유품 단) on the south-west edge
    const off = p.r + 3.0;
    V.board = { x: p.x + off * 0.72, z: p.z - off * 0.7 };
    V.postbox = { x: p.x - off * 0.75, z: p.z + off * 0.66 };
    V.board.rotY = Math.atan2(p.x - V.board.x, p.z - V.board.z);
    V.postbox.rotY = Math.atan2(p.x - V.postbox.x, p.z - V.postbox.z);
  }
  V.board.y = height(V.board.x, V.board.z);
  V.postbox.y = height(V.postbox.x, V.postbox.z);
}

/** Relic buildings of 빈울, native outposts and the subway debris. */
function layoutSpecial() {
  const S = {};
  const face = (x, z, tx, tz) => Math.atan2(tx - x, tz - z);
  // 빈울 (Tailwind Post relics)
  S.postOffice = { x: -524, z: 562, y: height(-524, 562), rotY: face(-524, 562, -558, 598), r: 15 };
  S.bakery = { x: -575, z: 615, y: height(-575, 615), rotY: face(-575, 615, -558, 598), r: 10 };
  S.storehouse = { x: -640, z: 590, y: height(-640, 590), rotY: face(-640, 590, -560, 600), r: 9 };
  S.windmills = [[-620, 560], [-600, 640], [-500, 660]].map(([x, z], i) => ({ i, x, z, y: height(x, z), facing: face(x, z, -300, 330) }));
  S.bigtreeSallang = { x: -522, z: 632, y: height(-522, 632) };
  S.canal = { a: [-640, 625], b: [-610, 670], bridge: [-625, 647.5] };
  // 소금무덤 해안
  S.lighthouse = { x: 820, z: 760, y: height(820, 760), rotY: face(820, 760, 700, 720), r: 10 }; // 불지기 등대
  S.pier = { a: [700, 720], dir: Math.atan2(40, 120), len: 62 };
  S.masts = [[870, 800, 0.16, 0.3], [900, 840, -0.12, 1.4], [915, 865, 0.2, 2.6]].map(([x, z, tilt, yaw], i) => ({ i, x, z, tilt, yaw })); // 뼈 돛대
  S.drownedShrine = { x: DROWNED_SHRINE.x, z: DROWNED_SHRINE.z, y: height(DROWNED_SHRINE.x, DROWNED_SHRINE.z), rotY: face(DROWNED_SHRINE.x, DROWNED_SHRINE.z, 640, 700), r: 9 };
  // 쇠울음골
  S.mine = { x: 703, z: -160, y: height(703, -160), rotY: -Math.PI / 2, r: 8 }; // 과심석 갱도
  S.smithy = { x: 550, z: -199, y: height(550, -199), rotY: face(550, -199, 530, -215), r: 7 };
  // 재눈 고원
  S.lowerCabin = { x: -60, z: -480, y: height(-60, -480), rotY: face(-60, -480, -120, -640), r: 8 }; // abandoned hut in 얼어붙은 숲
  // 깊은목
  S.endfireHut = { x: -3, z: 210, y: ENDFIRE_HUT.y, rotY: Math.PI, r: 6 }; // door faces north toward the throat
  // 객차 잔해 (GDD 4)
  const W = SUBWAY_WRECK;
  S.subwayWreck = {
    x: W.x, z: W.z, y: height(W.x, W.z), r: 14,
    car: { x: W.x - 3, z: W.z + 2, y: height(W.x - 3, W.z + 2), rotY: 0.42, tilt: 0.12 },
    vending: { x: W.x + 9, z: W.z - 9, y: height(W.x + 9, W.z - 9), rotY: face(W.x + 9, W.z - 9, -300, 330) },
    shelf: { x: W.x + 12, z: W.z + 5, y: height(W.x + 12, W.z + 5), rotY: 1.9 },
    signs: [
      { x: W.x - 12, z: W.z - 10, rotY: 0.9, text: 'station', lean: 0.25 },
      { x: W.x + 6, z: W.z + 13, rotY: -0.6, text: 'line', lean: -0.4 },
    ].map((s) => ({ ...s, y: height(s.x, s.z) })),
  };
  return S;
}
