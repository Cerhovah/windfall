// 유품 전달 D01~D06 (GDD 20). 주인이 살아 있는 유품을 작은 가방에 넣고, 집 생김새 단서(makeClue)로 주인 집을 찾아 돌려준다.
//  - 보상: 소금, 4건은 기억 되찾기(stats.regainMemory), 원주민 집이면 신뢰.
//  - 잘못 찾아간 집은 단서를 하나 더 알려 준다.
//  - 전작의 별점·스타일 점수·화물 수정자는 없앴다. player.mods는 건드리지 않는다.
//
// Public API (game.sys.delivery):
//   addKeepsake(sid|keepsakeId) / addItem(item, opts) / removeItem(id) / hasItem(id) / getItem(id) / items()
//   jobs() → [{sid, title, status:'unknown'|'carried'|'done', clue, village}]
//   clueFor(houseId, opts) → {text, keys, ok} / makeClue(houseId, opts) → string / extraClue(houseId, used, wrongHouseId)
//   pickHouseForClue(villageKey, opts) / deliverItem(id, opts) / bagSize()
// Events: delivery:bag{type, item}, delivery:done{id, sid, keepsake, house, village}, delivery:wrongHouse{item, house, extra}
// Flags: 'delivery.<sid>' = true when handed over here. Delivery ids (D01~D06) are their own id space and never collide
// with the story relics (letters.js RELICS S01~S06). Only a delivery that names the same object with an explicit
// `storyRelic: 'S0x'` field is closed (without a second reward) once the story flag 'relic.S0x.given' is set.
// Old saves that used S01~S06 for deliveries are remapped on load (cargo.js migrateDeliverySave).
import * as THREE from 'three';
import { height } from '../world/heightfield.js';
import { hashString, mulberry32 } from '../core/noise.js';
import { KEEPSAKE_BY_ID, DELIVERIES, DELIVERY_BY_SID, DELIVERY_BY_KEEPSAKE, WRONG_HOUSE, migrateDeliverySave } from '../data/cargo.js';

const BAG_SIZE = 4;
const VILLAGE_NAMES = {
  bingmak: '빙막', gimseorim: '빙막', yeommak: '염막', mulbi: '염막', soeul: '쇠울음', guriul: '쇠울음',
  iki: '이끼사원', mossnest: '이끼사원', binul: '빈울', sallang: '빈울',
};
const NATIVE_VILLAGES = new Set(['yeommak', 'mulbi', 'soeul', 'guriul', 'iki', 'mossnest']);
const TRUST_KEY = { yeommak: 'yeommak', mulbi: 'yeommak', soeul: 'soeul', guriul: 'soeul', iki: 'iki', mossnest: 'iki' };

// ============================================================================ clue vocabulary (per village style)
// Tag keys/values come from data/villages.js (roof/door: red|blue|green|yellow|purple / white|brown|skyblue …).
// The words follow what each style actually draws: native thatch carries a dyed ridge cloth (용마루 천) in the roof
// colour, refugee tents are salvaged tarps, 빈울 keeps the old pastel roofs. Unknown values are skipped.
const GENERIC_YARD = {
  cat: ['마당에 고양이가 웅크리고', '고양이가 사는'], coop: ['마당에 닭장이 있고', '닭장이 있는'],
  pots: ['마당에 화분이 늘어서 있고', '화분이 늘어선'], laundry: ['빨랫줄이 걸려 있고', '빨랫줄이 걸린'], none: ['마당이 휑하고', '마당이 휑한'],
};
const STYLES = {
  native: {
    roof: { red: '붉은', blue: '쪽빛', green: '풀빛', yellow: '누런', purple: '검보라' },
    roofAttr: (w) => `${w} 용마루 천을 얹은`, roofNoun: '초가', house: '집',
    door: { white: '바랜 흰', brown: '검은 갈색', skyblue: '물 빠진 파란' },
    yard: {
      cat: ['검은 고양이가 문간을 지키고', '검은 고양이가 지키는'], coop: ['마당에 닭장이 있고', '닭장이 있는'],
      pots: ['마당에 독이 늘어서 있고', '독이 늘어선'], laundry: ['마당에 그물을 널고', '그물을 너는'], none: ['마당이 휑하고', '마당이 휑한'],
    },
    smoke: { true: ['굴뚝에서 연기가 나고', '굴뚝에서 연기가 나는'], false: ['굴뚝이 식어 있고', '굴뚝이 식은'] },
    light: { evening: ['저녁에만 창에 불이 들고', '저녁에만 창에 불이 드는'], allnight: ['밤새 창에 불이 켜져 있고', '밤새 창에 불이 켜진'], off: ['창이 늘 어둡고', '창이 늘 어두운'] },
    floors: true,
  },
  tent: {
    roof: { red: '붉은', blue: '푸른', green: '풀색', yellow: '누런', purple: '보랏빛' },
    roofAttr: (w) => `${w} 방수포를 덮은`, roofNoun: '천막', house: '천막',
    door: { white: '하얀', brown: '갈색', skyblue: '하늘색' },
    yard: GENERIC_YARD,
    smoke: { true: ['연통에서 연기가 나고', '연통에서 연기가 나는'], false: ['연통이 식어 있고', '연통이 식은'] },
    light: { evening: ['저녁에만 불빛이 새고', '저녁에만 불빛이 새는'], allnight: ['밤새 불빛이 새고', '밤새 불빛이 새는'], off: ['늘 어둡고', '늘 어두운'] },
    floors: false,
  },
  pastel: {
    roof: { red: '빨간', blue: '파란', green: '초록', yellow: '노란', purple: '보라' },
    roofAttr: (w) => `${w} 지붕을 얹은`, roofNoun: null, house: '집',
    door: { white: '하얀', brown: '갈색', skyblue: '하늘색' },
    yard: GENERIC_YARD,
    smoke: { true: ['굴뚝에서 연기가 나고', '굴뚝에서 연기가 나는'], false: ['굴뚝이 조용하고', '굴뚝이 조용한'] },
    light: { evening: ['저녁에만 불이 켜지고', '저녁에만 불이 켜지는'], allnight: ['밤새 불이 켜져 있고', '밤새 불이 켜진'], off: ['늘 불이 꺼져 있고', '늘 불이 꺼진'] },
    floors: true,
  },
};
const STYLE_OF = { yeommak: 'native', soeul: 'native', iki: 'native', mulbi: 'native', guriul: 'native', mossnest: 'native', bingmak: 'tent', gimseorim: 'tent', binul: 'pastel', sallang: 'pastel' };
export function styleOf(villageKey) { return STYLE_OF[villageKey] || 'pastel'; }
const LANDMARK = {
  windmill: '풍차', well: '우물', bigtree: '큰나무', lighthouse: '등대', bridge: '다리', arch: '바위 아치', mushroom: '버섯',
  hotspring: '온천', netrack: '그물대', saltpile: '소금 더미', forge: '대장간', carriage: '객차 조각', vending: '자판기',
  signpost: '승강장 표지판', hearth: '공동 화덕', mast: '뼈 돛대', shrine: '사당',
};
const ORDER = { left: '서쪽', middle: '가운데', right: '동쪽' };
const COUNT = { 2: '둘', 3: '셋', 4: '넷', 5: '다섯' };
const SECTOR = {
  north: '북쪽', northeast: '북동쪽', east: '동쪽', southeast: '남동쪽',
  south: '남쪽', southwest: '남서쪽', west: '서쪽', northwest: '북서쪽', center: '한가운데',
};
const DIRS = {
  north: [0, -1], northeast: [0.7071, -0.7071], east: [1, 0], southeast: [0.7071, 0.7071],
  south: [0, 1], southwest: [-0.7071, 0.7071], west: [-1, 0], northwest: [-0.7071, -0.7071],
};
const POOL_KEYS = ['roof', 'yard', 'light', 'door', 'smoke', 'floors', 'sector'];
const SUPER_MARGIN = 4;

// ============================================================================ clue builder (pure, Node-checked)
export function villageFrame(houses, center, radius) {
  let cx = 0, cz = 0;
  if (center) { cx = center.x; cz = center.z; } else if (houses.length) {
    for (const h of houses) { cx += h.pos.x; cz += h.pos.z; }
    cx /= houses.length; cz /= houses.length;
  }
  let r = radius || 0;
  if (!r) for (const h of houses) r = Math.max(r, Math.hypot(h.pos.x - cx, h.pos.z - cz));
  return { x: cx, z: cz, r: Math.max(r, 1) };
}
export function sectorOf(pos, frame) {
  const dx = pos.x - frame.x, dz = pos.z - frame.z;
  if (Math.hypot(dx, dz) < frame.r * 0.28) return 'center';
  const ang = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
  return ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(ang / 45) % 8];
}
function directionWord(from, to) {
  const ang = (Math.atan2(to.x - from.x, -(to.z - from.z)) * 180 / Math.PI + 360) % 360;
  return SECTOR[['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'][Math.round(ang / 45) % 8]];
}
function tagValue(house, key, frame, W) {
  const t = house.tags || {};
  switch (key) {
    case 'roof': return W.roof[t.roof] ? t.roof : null;
    case 'door': return W.door[t.door] ? t.door : null;
    case 'smoke': return t.smoke == null ? null : !!t.smoke;
    case 'light': return W.light[t.light] ? t.light : null;
    case 'yard': return W.yard[t.yard] ? t.yard : null;
    case 'floors': return W.floors && (t.floors === 1 || t.floors === 2) ? t.floors : null;
    case 'sector': return sectorOf(house.pos, frame);
    default: return null;
  }
}
function satisfies(house, p, frame, W) {
  if (p.key === 'landmark') {
    const t = house.tags || {};
    if (t.landmark !== p.value.landmark) return false;
    return p.value.order == null || t.landmarkOrder === p.value.order;
  }
  return tagValue(house, p.key, frame, W) === p.value;
}
function extremeOf(cands, dir) {
  const [ux, uz] = DIRS[dir];
  let best = null, bestV = -Infinity, second = -Infinity;
  for (const h of cands) {
    const v = h.pos.x * ux + h.pos.z * uz;
    if (v > bestV) { second = bestV; bestV = v; best = h; } else if (v > second) second = v;
  }
  return { best, margin: bestV - second };
}
export function matchClue(preds, houses, frame, style = 'native') {
  const W = STYLES[style] || STYLES.native;
  let cands = houses.filter((h) => preds.every((p) => p.key === 'super' || satisfies(h, p, frame, W)));
  const sup = preds.find((p) => p.key === 'super');
  if (sup && cands.length > 1) {
    const { best, margin } = extremeOf(cands, sup.value);
    cands = best && margin >= SUPER_MARGIN - 1e-6 ? [best] : cands;
  }
  return cands;
}

/**
 * Unique clue for `target` among `houses` (same village, target included).
 * House shape: { id, pos:{x,z}, tags:{roof,door,smoke,light,yard,floors,landmark,landmarkOrder} }
 * opts: { center, radius, villageName, style:'native'|'tent'|'pastel', prefer, only, landmark, maxTags } → { text, preds, keys, ok }
 */
export function buildClue(target, houses, opts = {}) {
  const style = STYLES[opts.style] ? opts.style : 'native';
  const W = STYLES[style];
  const frame = villageFrame(houses, opts.center, opts.radius);
  const attempt = (maxTags, pool, useLandmark) => {
    const preds = [];
    let cands = houses.slice();
    const t = target.tags || {};
    if (useLandmark && t.landmark && LANDMARK[t.landmark]) {
      const p = { key: 'landmark', value: { landmark: t.landmark, order: t.landmarkOrder || null } };
      preds.push(p);
      cands = cands.filter((h) => satisfies(h, p, frame, W));
    }
    const used = new Set();
    let added = 0;
    while (cands.length > 1 && added < maxTags) {
      let best = null, bestN = Infinity, bestTie = Infinity;
      for (let i = 0; i < pool.length; i++) {
        const key = pool[i];
        if (used.has(key)) continue;
        const value = tagValue(target, key, frame, W);
        if (value == null) continue;
        let n = 0;
        for (const h of cands) if (tagValue(h, key, frame, W) === value) n++;
        if (n >= cands.length) continue;
        const pi = opts.prefer ? opts.prefer.indexOf(key) : -1;
        const tie = (pi >= 0 ? -100 + pi : 0) + i * 0.01;
        if (n < bestN || (n === bestN && tie < bestTie)) { best = { key, value }; bestN = n; bestTie = tie; }
      }
      if (!best) break;
      used.add(best.key);
      preds.push(best);
      cands = cands.filter((h) => tagValue(h, best.key, frame, W) === best.value);
      added++;
    }
    if (cands.length > 1) {
      let pick = null, pickMargin = 0;
      for (const dir of Object.keys(DIRS)) {
        const { best, margin } = extremeOf(cands, dir);
        if (best === target && margin >= SUPER_MARGIN && margin > pickMargin) { pick = dir; pickMargin = margin; }
      }
      if (pick) preds.push({ key: 'super', value: pick });
    }
    const res = matchClue(preds, houses, frame, style);
    return { preds, ok: res.length === 1 && res[0] === target };
  };
  const basePool = opts.only ? POOL_KEYS.filter((k) => opts.only.includes(k)) : POOL_KEYS;
  const maxTags = opts.maxTags ?? 4;
  const useLm = opts.landmark !== false;
  let r = null;
  for (const [m, pool, lm] of [[maxTags, basePool, useLm], [Math.max(maxTags, 6), POOL_KEYS, useLm], [POOL_KEYS.length, POOL_KEYS, !useLm], [POOL_KEYS.length, POOL_KEYS, true]]) {
    r = attempt(m, pool, lm);
    if (r.ok) break;
  }
  const text = clueText(target, r.preds, houses, { frame, villageName: opts.villageName, style });
  return { text, preds: r.preds, keys: r.preds.map((p) => p.key), ok: r.ok };
}

function landmarkPhrase(p, houses) {
  const name = LANDMARK[p.value.landmark] || p.value.landmark;
  if (p.value.order == null) return `${name} 곁`;
  const orders = new Set();
  for (const h of houses) if (h.tags && h.tags.landmark === p.value.landmark && h.tags.landmarkOrder) orders.add(h.tags.landmarkOrder);
  const n = orders.has('middle') ? Math.max(3, orders.size) : Math.max(2, orders.size);
  return `${name} ${COUNT[n] || n + '개'} 중 ${ORDER[p.value.order] || p.value.order} 것 곁`;
}

/** Predicates → Korean description, e.g. '염막 북쪽, 굴뚝에서 연기가 나는, 쪽빛 용마루 천을 얹은 초가' */
export function clueText(target, preds, houses, opts = {}) {
  const W = STYLES[opts.style] || STYLES.native;
  const vname = opts.villageName || target.villageName || '';
  const parts = [];
  const sector = preds.find((p) => p.key === 'sector');
  parts.push(sector ? `${vname} ${SECTOR[sector.value]}`.trim() : vname);
  const lm = preds.find((p) => p.key === 'landmark');
  if (lm) parts.push(landmarkPhrase(lm, houses));
  const frags = [];
  for (const key of ['smoke', 'light', 'yard']) {
    const p = preds.find((q) => q.key === key);
    if (!p) continue;
    const c = key === 'smoke' ? W.smoke[String(p.value)] : key === 'light' ? W.light[p.value] : W.yard[p.value];
    if (c) frags.push(c);
  }
  const door = preds.find((p) => p.key === 'door');
  if (door) frags.push([`${W.door[door.value]} 문을 달고`, `${W.door[door.value]} 문을 단`]);
  const roof = preds.find((p) => p.key === 'roof');
  const floors = preds.find((p) => p.key === 'floors');
  let noun = W.house;
  if (roof && W.roofNoun) noun = W.roofNoun;
  if (floors) noun = floors.value === 2 ? (noun === '집' ? '2층집' : `2층 ${noun}`) : (noun === '집' ? '단층집' : noun);
  const roofAttr = roof ? W.roofAttr(W.roof[roof.value]) : '';
  let desc = '';
  if (frags.length) desc = frags.map((f, i) => (i === frags.length - 1 ? f[1] : f[0])).join(' ') + (roofAttr ? `, ${roofAttr} ` : ' ') + noun;
  else if (roof || floors) desc = (roofAttr ? roofAttr + ' ' : '') + noun;
  const sup = preds.find((p) => p.key === 'super');
  if (sup) desc = desc ? `${desc} 가운데 가장 ${SECTOR[sup.value]} ${W.house}` : `가장 ${SECTOR[sup.value]} ${W.house}`;
  if (desc) parts.push(desc);
  else if (lm) parts[parts.length - 1] += ` ${W.house}`;
  else if (sector) parts[0] += `에 하나뿐인 ${W.house}`;
  else parts.push(`하나뿐인 ${W.house}`);
  return parts.filter(Boolean).join(', ');
}

/** One more fact about the target that was not told yet (wrong-house visit). → {key, text} */
export function extraClueFor(target, used = [], other = null, frame = null, style = 'native') {
  const W = STYLES[style] || STYLES.native;
  const fr = frame || { x: target.pos.x, z: target.pos.z, r: 1 };
  const usedSet = new Set(used);
  const valueOf = (h, k) => (k === 'landmark' ? (LANDMARK[(h.tags || {}).landmark] ? h.tags.landmark : null) : tagValue(h, k, fr, W));
  const H = W.house;
  const say = {
    roof: (v) => `그 ${H}은 ${W.roofAttr(W.roof[v])} ${W.roofNoun || H}이다.`,
    door: (v) => `그 ${H}에는 ${W.door[v]} 문이 달려 있다.`,
    smoke: (v) => `그 ${H}은 ${W.smoke[String(v)][1]} ${H}이다.`,
    light: (v) => `그 ${H}은 ${W.light[v][1]} ${H}이다.`,
    yard: (v) => `그 ${H}은 ${W.yard[v][1]} ${H}이다.`,
    floors: (v) => (v === 2 ? `그 ${H}은 2층이다.` : `그 ${H}은 단층이다.`),
    sector: (v) => (v === 'center' ? `그 ${H}은 마을 한가운데쯤 있다.` : `그 ${H}은 마을 ${SECTOR[v]}에 있다.`),
    landmark: (v, t) => `그 ${H}은 ${LANDMARK[v] || v}${t.landmarkOrder ? `(${ORDER[t.landmarkOrder]})` : ''} 바로 곁이다.`,
  };
  const options = ['yard', 'roof', 'door', 'light', 'smoke', 'floors', 'landmark', 'sector'].filter((k) => !usedSet.has(k) && valueOf(target, k) != null && !(k === 'sector' && !frame));
  let pick = other ? options.find((k) => valueOf(other, k) !== valueOf(target, k)) : null;
  if (!pick) pick = options[0];
  if (pick) { const text = say[pick](valueOf(target, pick), target.tags || {}); if (text) return { key: pick, text }; }
  if (other) return { key: 'dir', text: `여기서 보면 ${directionWord(other.pos, target.pos)} 어딘가다.` };
  return { key: 'name', text: `그 ${H}은 이 마을 어딘가에 있다.` };
}

// ============================================================================ system
export const deliverySystem = {
  name: 'delivery',
  bag: [],

  init(game) {
    this.game = game;
    this.bag = [];
    this._busy = false;
    this._regIds = new Set();
    this._targetVillages = new Set();
    this._fallbackIts = [];
    this._hintedVillage = null;
    this._registerHouses();
    game.events.on('collect:keepsake', (e) => { if (e?.delivery) this.addKeepsake(e.delivery); });
    game.events.on('region:enter', () => this._registerHouses());
  },

  onNewGame(state) { this._load(state); },
  onLoad(state) { this._load(state); },
  onSave(state) {
    state.bag = this.bag.map((it) => ({ ...it }));
    state.bagSize = BAG_SIZE;
    if (!state.deliveries) state.deliveries = {};
  },
  _load(state) {
    // old saves: delivery ids S01~S06 (collided with the story relics) → D01~D06
    try { migrateDeliverySave(state); } catch (e) { console.error('[delivery] migrate', e); }
    if (!state.deliveries || typeof state.deliveries !== 'object') state.deliveries = {};
    const raw = Array.isArray(state.bag) ? state.bag : [];
    // only keepsake/quest items survive (old letter bags from the previous game are dropped)
    this.bag = raw.filter((it) => it && it.id && (it.sid || it.kind === 'quest'));
    state.bagSize = BAG_SIZE;
    // keepsakes collected but never bagged (e.g. collect ran first in an old save)
    for (const id of state.collect?.keepsakeIds || []) {
      const D = DELIVERY_BY_KEEPSAKE[id];
      if (D && !state.deliveries[D.sid] && !this.hasItem(D.sid)) this.addKeepsake(D.sid, { silent: true, force: true });
    }
    this._refreshTargets();
    this._hintedVillage = null;
  },

  bagSize() { return BAG_SIZE; },
  /** The story's relic quest already handed over the same object. Only deliveries with an explicit storyRelic link count. */
  _storyGiven(sid) {
    const rel = DELIVERY_BY_SID[sid]?.storyRelic;
    return !!(rel && this.game.state?.flags?.['relic.' + rel + '.given']);
  },
  _sfx(name, opts) {
    const A = this.game.audio;
    if (!A?.sfx || (typeof A.hasSfx === 'function' && !A.hasSfx(name))) return;
    A.sfx(name, opts);
  },

  // ---------------------------------------------------------------- villages access (defensive)
  _villages() { return this.game.sys.villages || null; },
  _houses() { return this._villages()?.houses || []; },
  _house(id) {
    if (!id) return null;
    const V = this._villages();
    return V?.houseById?.(id) || this._houses().find((x) => x.id === id) || null;
  },
  _villageKeyFor(list) {
    const vs = this._villages()?.villages || {};
    for (const k of list) if (vs[k] || this._villageHouses(k).length) return k;
    return null;
  },
  _villageHouses(key) {
    const V = this._villages();
    let list = null;
    try { list = V?.housesIn?.(key); } catch (_) { list = null; }
    if (!Array.isArray(list) || !list.length) list = this._houses().filter((x) => x.village === key);
    if (list.length && typeof list[0] === 'string') list = list.map((id) => this._house(id)).filter(Boolean);
    return list.filter((h) => h && h.pos && !h.harvested && !(h.tags && h.tags.harvested));
  },
  _villageInfo(key) {
    const v = this._villages()?.villages?.[key];
    const c = v?.center;
    const hs = this._villageHouses(key);
    const fr = villageFrame(hs.map((h) => ({ pos: h.pos })), c ? { x: c.x, z: c.z } : null, v?.radius);
    // drawing style decides the clue words: tents (빙막), pastel (빈울), otherwise native thatch
    const style = v?.style ? (v.style === 'tent' ? 'tent' : v.style === 'sallang' || v.style === 'pastel' ? 'pastel' : 'native') : styleOf(key);
    return { key, name: v?.name || VILLAGE_NAMES[key] || key, x: fr.x, z: fr.z, r: fr.r, style };
  },
  _pure(hs, vname) { return { id: hs.id, village: hs.village, villageName: vname, pos: { x: hs.pos.x, z: hs.pos.z }, tags: hs.tags || {}, resident: hs.resident }; },

  // ---------------------------------------------------------------- clues (contract kept from the old delivery)
  clueFor(houseId, opts = {}) {
    const hs = this._house(houseId);
    if (!hs) return { text: '', keys: [], ok: false };
    const info = this._villageInfo(hs.village);
    const houses = this._villageHouses(hs.village);
    const list = houses.includes(hs) ? houses : houses.concat([hs]);
    const pure = list.map((x) => this._pure(x, info.name));
    const target = pure[list.indexOf(hs)];
    const c = buildClue(target, pure, { center: { x: info.x, z: info.z }, radius: info.r, villageName: info.name, style: info.style, ...opts });
    return { text: c.text, keys: c.keys, ok: c.ok, preds: c.preds };
  },
  makeClue(houseId, opts) { return this.clueFor(houseId, opts).text; },
  extraClue(houseId, used = [], wrongHouseId = null) { return this._extra(houseId, used, wrongHouseId).text; },
  _extra(houseId, used = [], wrongHouseId = null) {
    const hs = this._house(houseId);
    if (!hs) return { key: 'none', text: '' };
    const info = this._villageInfo(hs.village);
    const wrong = wrongHouseId ? this._house(wrongHouseId) : null;
    const frame = { x: info.x, z: info.z, r: info.r };
    return extraClueFor(this._pure(hs, info.name), used, wrong ? this._pure(wrong, info.name) : null, frame, info.style);
  },
  /** A house in a village whose clue satisfies opts {only, require, where, exclude}. → {houseId, clue, exact} | null */
  pickHouseForClue(villageKey, opts = {}) {
    const exclude = new Set(opts.exclude || []);
    const houses = this._villageHouses(villageKey).filter((x) => !exclude.has(x.id) && (!opts.where || opts.where(x)));
    const req = opts.require || [];
    let fallback = null;
    for (const hs of houses) {
      const c = this.clueFor(hs.id, { only: opts.only, landmark: opts.landmark, maxTags: opts.maxTags, prefer: req.length ? req : opts.prefer });
      if (!c.ok) continue;
      if (!fallback) fallback = { houseId: hs.id, clue: c.text, exact: false };
      if (!req.every((k) => c.keys.includes(k))) continue;
      return { houseId: hs.id, clue: c.text, exact: true };
    }
    return fallback;
  },

  // ---------------------------------------------------------------- bag
  /** Put a keepsake with a living owner in the bag and work out whose house it belongs to. */
  addKeepsake(key, opts = {}) {
    const D = DELIVERY_BY_SID[key] || DELIVERY_BY_KEEPSAKE[key];
    if (!D) return false;
    const st = this.game.state;
    if (st.deliveries?.[D.sid] === 'done' || this.hasItem(D.sid)) return true;
    if (this._storyGiven(D.sid)) { st.deliveries = st.deliveries || {}; st.deliveries[D.sid] = 'done'; return true; }
    const K = KEEPSAKE_BY_ID[D.keepsake];
    const vkey = this._villageKeyFor(D.village);
    let toHouse = null, clue = '', clueKeys = [];
    if (vkey) {
      const hs = this._ownerHouse(D, vkey);
      if (hs) { toHouse = hs.id; const c = this.clueFor(hs.id); clue = c.text; clueKeys = c.keys; }
    }
    const item = {
      id: D.sid, sid: D.sid, keepsake: D.keepsake, title: K?.name || D.title, village: vkey || D.village[0],
      toHouse, clue, clueKeys, extraKeys: [], extraClues: [], note: D.note,
      fallback: toHouse ? null : { ...D.fallback },
    };
    return this.addItem(item, opts);
  },

  _ownerHouse(D, vkey) {
    const hs = this._villageHouses(vkey).filter((h) => !h.major).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (!hs.length) return null;
    // two owners in one village never share a house
    const taken = new Set(this.bag.map((it) => it.toHouse).filter(Boolean));
    const r = mulberry32(hashString('owner:' + D.sid));
    let i = Math.floor(r() * hs.length);
    for (let k = 0; k < hs.length; k++, i = (i + 1) % hs.length) if (!taken.has(hs[i].id)) return hs[i];
    return hs[0];
  },

  /** Generic bag add (quests may hand over their own items). opts: {force, silent} → bool */
  addItem(item, opts = {}) {
    const g = this.game;
    if (!item || !item.id) return false;
    if (this.hasItem(item.id)) return true;
    if (!opts.force && this.bag.length >= BAG_SIZE) {
      if (!opts.silent) { g.ui?.toast?.(`가방이 가득 찼다. ${BAG_SIZE}칸`, '', 2600); this._sfx('error'); }
      return false;
    }
    const it = { kind: item.sid ? 'keepsake' : 'quest', extraKeys: [], extraClues: [], clueKeys: [], ...item };
    if (it.toHouse && !it.clue) { const c = this.clueFor(it.toHouse); it.clue = c.text; it.clueKeys = c.keys; }
    this.bag.push(it);
    if (it.sid) { const st = g.state; st.deliveries = st.deliveries || {}; st.deliveries[it.sid] = 'carried'; }
    this._refreshTargets();
    if (!opts.silent) {
      const where = it.clue ? `단서 · ${it.clue}` : (it.note || '주인을 찾아 돌려줄 수 있다.');
      setTimeout(() => g.ui?.toast?.(`유품 가방 · ${it.title}`, '', 3000), 1200);
      setTimeout(() => g.ui?.toast?.(where, '', 5200), 2400);
    }
    g.events.emit('delivery:bag', { type: 'add', item: it });
    return true;
  },

  removeItem(id) {
    const i = this.bag.findIndex((x) => x.id === id);
    if (i < 0) return false;
    const [it] = this.bag.splice(i, 1);
    this._refreshTargets();
    this.game.events.emit('delivery:bag', { type: 'remove', item: it });
    return true;
  },
  hasItem(id) { return this.bag.some((x) => x.id === id); },
  getItem(id) { return this.bag.find((x) => x.id === id) || null; },
  items() { return this.bag.map((it) => ({ ...it })); },

  /** D01~D06 for the journal: status unknown (not found yet) / carried / done. */
  jobs() {
    const st = this.game.state;
    return DELIVERIES.map((D) => {
      const it = this.getItem(D.sid);
      const status = st.deliveries?.[D.sid] === 'done' ? 'done' : it ? 'carried' : 'unknown';
      return {
        sid: D.sid, title: D.title, status, village: VILLAGE_NAMES[it?.village || D.village[0]] || '',
        clue: it ? (it.clue || it.note || '') : '', extra: it ? it.extraClues.slice() : [], keepsake: status === 'unknown' ? null : KEEPSAKE_BY_ID[D.keepsake]?.name,
      };
    });
  },

  _refreshTargets() {
    this._targetVillages.clear();
    for (const it of this.bag) if (it.village) this._targetVillages.add(it.village);
    this._syncFallbacks();
  },

  // ---------------------------------------------------------------- interaction
  _registerHouses() {
    for (const hs of this._houses()) {
      if (!hs || !hs.id || this._regIds.has(hs.id)) continue;
      this._regIds.add(hs.id);
      const toV = (p) => (p.isVector3 ? p : new THREE.Vector3(p.x, p.y ?? height(p.x, p.z), p.z));
      const pts = [hs.door, hs.mailbox].filter((p) => p && p.x != null).map(toV);
      if (!pts.length && hs.pos) pts.push(toV(hs.pos));
      if (!pts.length) continue;
      const pl = this.game.player;
      const posFn = pts.length === 1 ? () => pts[0] : () => (pts[0].distanceToSquared(pl.pos) <= pts[1].distanceToSquared(pl.pos) ? pts[0] : pts[1]);
      this.game.addInteractable({
        pos: posFn,
        radius: 3.2,
        priority: 0.4,
        label: () => '유품 내밀기',
        enabled: () => !this._busy && this._targetVillages.has(hs.village) && !(hs.tags && hs.tags.harvested),
        onInteract: () => this.interactHouse(hs),
      });
    }
  },

  /** Owners whose village has no house data are met at the village centre (refugee camp fire, quay). */
  _syncFallbacks() {
    const g = this.game;
    const want = this.bag.filter((it) => it.fallback && !it.toHouse);
    for (const f of this._fallbackIts) g.removeInteractable(f);
    this._fallbackIts = [];
    for (const it of want) {
      const f = it.fallback;
      const pos = new THREE.Vector3(f.x, height(f.x, f.z), f.z);
      this._fallbackIts.push(g.addInteractable({
        pos, radius: Math.max(4, f.r * 0.2), priority: 0.4,
        label: () => '유품 내밀기',
        enabled: () => !this._busy && this.hasItem(it.id),
        onInteract: () => { if (!this._busy) this._complete(it, null); },
      }));
    }
  },

  interactHouse(hs) {
    if (this._busy) return;
    const it = this.bag.find((x) => x.toHouse === hs.id);
    if (it) { this._complete(it, hs); return; }
    this._wrongHouse(hs);
  },

  async _wrongHouse(hs) {
    this._busy = true;
    try {
      const native = NATIVE_VILLAGES.has(hs.village);
      const pool = native ? WRONG_HOUSE.native : WRONG_HOUSE.fallen;
      const target = this.bag.find((it) => it.toHouse && it.village === hs.village);
      let extra = null;
      const lines = [pool[Math.floor(Math.random() * pool.length)]];
      if (target) {
        extra = this._extra(target.toHouse, target.clueKeys.concat(target.extraKeys), hs.id);
        if (extra.key && !target.extraKeys.includes(extra.key)) target.extraKeys.push(extra.key);
        if (extra.text && !target.extraClues.includes(extra.text)) target.extraClues.push(extra.text);
        if (extra.text) lines.push(native ? `그 물건 임자라면… ${extra.text}` : `그거 주인이라면요, ${extra.text}`);
      }
      this._sfx('error', { volume: 0.25 });
      this.game.events.emit('delivery:wrongHouse', { item: target || null, house: hs, extra: extra ? extra.text : null });
      await this._say(hs.residentId || hs.id, hs.resident || (native ? '주민' : '피난민'), lines);
    } finally { this._busy = false; }
  },

  /** Programmatic hand-over (quests/cutscenes). → bool */
  deliverItem(id, opts = {}) {
    const it = this.getItem(id);
    if (!it) return false;
    this._complete(it, opts.house || this._house(it.toHouse), opts);
    return true;
  },

  async _complete(it, hs, opts = {}) {
    const g = this.game;
    this._busy = true;
    try {
      this.removeItem(it.id);
      const st = g.state;
      const D = it.sid ? DELIVERY_BY_SID[it.sid] : null;
      const dup = !!(D && this._storyGiven(D.sid));
      if (D) {
        st.deliveries = st.deliveries || {};
        st.deliveries[D.sid] = 'done';
        g.setFlag?.('delivery.' + D.sid, true);
        if (Array.isArray(st.items?.keepsakes)) st.items.keepsakes = st.items.keepsakes.filter((k) => k !== D.keepsake);
      }
      const name = hs?.resident || D?.owner || '주인';
      if (!opts.silent && D) await this._say(hs?.residentId || D.sid, name, D.give);
      if (D && !dup) this._reward(D, hs);
      g.events.emit('delivery:done', { id: it.id, sid: it.sid || null, keepsake: it.keepsake || null, house: hs || null, village: it.village || null, item: it });
      if (it.sid) g.events.emit('keepsake:delivered', { sid: it.sid, keepsake: it.keepsake });
    } finally { this._busy = false; }
  },

  _reward(D, hs) {
    const g = this.game;
    const R = D.reward || {};
    const msgs = [];
    if (R.salt) {
      if (typeof g.sys.stats?.addSalt === 'function') g.sys.stats.addSalt(R.salt, 'keepsake');
      else { g.state.salt = (g.state.salt || 0) + R.salt; g.events.emit('salt', { v: g.state.salt, delta: R.salt }); }
      msgs.push(`소금 +${R.salt}`);
    }
    if (R.trust) {
      const v = TRUST_KEY[hs?.village] || TRUST_KEY[R.trust.village] || R.trust.village;
      const T = g.sys.trust;
      // points (35 = a third of a level); addPts is explicit, add() also accepts point-sized values
      if (typeof T?.addPts === 'function') T.addPts(v, R.trust.pts, 'keepsake');
      else T?.add?.(v, R.trust.pts, 'keepsake');
    }
    g.ui?.toast?.(`유품을 돌려주었다${msgs.length ? ' · ' + msgs.join(' · ') : ''}`, '', 3200);
    this._sfx('fireCrackle', { volume: 0.45 });
    if (R.memory) {
      const S = g.sys.stats;
      if (typeof S?.regainMemory === 'function') {
        let got = null;
        try { got = S.regainMemory('keepsake'); } catch (e) { console.error('[delivery] regainMemory', e); got = false; }
        // false/null = nothing was burned yet; the owner's thanks is the whole reward then
        if (got !== false && got !== null) setTimeout(() => g.ui?.subtitle?.('…잊었던 것 하나가 돌아온다.', 3.4), 600);
      } else {
        // stats not ready: keep the debt so it can be paid later (stats may read state.pendingRegain)
        g.state.pendingRegain = (g.state.pendingRegain || 0) + 1;
      }
    }
  },

  _say(speakerId, name, lines) {
    const d = this.game.sys.dialog;
    if (d && typeof d.say === 'function') {
      try { return Promise.resolve(d.say(speakerId, lines, { name })).catch(() => {}); } catch (_) { /* fall through */ }
    }
    let t = 0;
    for (const line of lines) {
      setTimeout(() => this.game.ui?.subtitle?.(`${name}: ${line}`, 3), t * 1000);
      t += 3;
    }
    return new Promise((r) => setTimeout(r, t * 1000));
  },

  // ---------------------------------------------------------------- frame
  update(dt, game) {
    if (game.mode !== 'play') return;
    this._chkT = (this._chkT || 0) - dt;
    if (this._chkT > 0) return;
    this._chkT = 1;
    // a memory owed while stats was not ready is paid as soon as it is
    const st = game.state;
    if ((st.pendingRegain || 0) > 0 && typeof game.sys.stats?.regainMemory === 'function') {
      st.pendingRegain -= 1;
      try { game.sys.stats.regainMemory('keepsake'); } catch (e) { console.error('[delivery] pending regain', e); }
    }
    // a delivery explicitly linked (storyRelic) to a story relic that was already given: close our bag entry quietly
    for (const it of this.bag.slice()) if (it.sid && this._storyGiven(it.sid)) { this.removeItem(it.id); st.deliveries[it.sid] = 'done'; }
    if (!this.bag.length) { this._hintedVillage = null; return; }
    // first time inside a village an owner lives in: remind the clue once per visit
    const p = game.player.pos;
    let inside = null;
    for (const key of this._targetVillages) {
      const info = this._villageInfo(key);
      if (Math.hypot(p.x - info.x, p.z - info.z) < info.r + 8) { inside = key; break; }
    }
    if (inside !== this._hintedVillage) {
      this._hintedVillage = inside;
      if (inside) {
        const it = this.bag.find((x) => x.village === inside);
        if (it) game.ui?.toast?.(`${it.title} · ${it.clue || it.note || ''}`, '', 5200);
      }
    }
  },
};
