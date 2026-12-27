// Save slots in localStorage (GDD 16). Systems read/write game.state; this module persists it.
import { encodeCode, decodeCode } from './codec.js';

const KEY = (slot) => `windfall.save.v1.slot${slot}`;
export const SAVE_VERSION = 1;

/** 게임 모드: 'open' = 자유 탐험(기본, 이야기 없음), 'story' = 10화 이야기(구판). 필드가 없는 옛 세이브는 migrate가 'story'로 읽는다. */
export const MODES = ['open', 'story'];
export function newState(name = '정다온', mode = 'open') {
  const letters = Array.from(name || '정다온');
  return {
    v: SAVE_VERSION, seed: 'MORAUN-0047', name, created: Date.now(), playTime: 0,
    mode: mode === 'story' ? 'story' : 'open',
    // 자유 탐험 진행도(systems/progress.js): 발견한 지역, 쓰러뜨린 보스(다시 잡은 횟수 포함), 밝힌 쉼터, 본 안내
    progress: { regions: [], bosses: {}, sites: {}, hints: {}, ended: false },
    // 탐험 장소(systems/pois.js)와 게시판 의뢰(systems/bounties.js)의 상태. 내용은 각 시스템이 채운다.
    pois: {}, bounties: {},
    // 죽은 자리에 남은 경험치(자유 탐험). 실제 값은 mark({x,y,z,essence,space})에 두고, 이 칸은 조회용 사본이다(progress.xpDrop()).
    xpDrop: null,
    time: 0.78, day: 1,
    player: { pos: [-300, 140, 330], yaw: -0.76, safe: [-300, 140, 330], cosmetic: { face: 0, hair: 0, cloth: 0 } },
    flags: {}, quests: {}, lines: [],
    // --- WINDFALL (GDD 22) ---
    origin: { name, nameLetters: letters, burnedLetters: [], job: 'conv', age: '20s', face: {} },
    stats: { str: 11, dex: 12, vit: 12, sen: 13, wil: 12, pts: 0 },
    ripen: 1, essence: 0, salt: 0,
    hp: { max: 100, maxPenalty: 0, cur: 100 }, sugar: 0,
    memories: {}, memFav: null, memStat: {},
    contracts: { slots: [null, null], broken: {}, curses: [], mastery: {} },
    skills: { maleum: [], native: [], mastery: {} },
    traits: { owned: [], equipped: [] },
    // 특기(숙성 3단계마다 셋 중 하나): 고른 id, 아직 고르지 않은 수, 지금 보여 주는 셋
    perks: { picks: [], pending: 0, offer: null },
    // 무기 기술 선택(쉼터 메뉴): 무기 id → 0 | 1
    skillPick: {},
    gear: { weapons: [{ id: 'pipe', lv: 0 }], main: 0, armor: { head: 'fall', body: 'fall', lamp: 'old' }, charms: [null, null], owned: { armor: ['fall'], charms: [] }, shards: {} },
    items: { flask: 3, flaskMax: 3, flaskShards: 0, ampoule: 0, oil: 100, saltPinch: 0, emberPot: 0, scrap: 0, iceShard: 0, herb: 0, coreStone: 0, essenceLump: 0, echoShard: 0, tonic: 0, whetstone: 0, keepsakes: [], timers: {} },
    rest: { last: 'first', visited: ['first'] },
    trust: { yeommak: 0, soeul: 0, iki: 0 },
    sys: { stage: 1, refusals: 0, achieve: {}, watch: 0, ripenRefusals: 0, achieveRefusals: 0 },
    ledger: { clock: 0, deaths: 0, deja: {}, echo: {}, bills: [], due: [] },
    mark: null,
    // 지도(systems/worldMap.js): 가 본 곳 64×64칸 비트(base64), 직접 찍은 표식 {x, z}
    mapSeen: '', waypoint: null,
    rank: { score: 0, ghosts: [] },
    companions: [], active: 0,
    collect: { keepsakeIds: [], gatherDay: {}, dex: {}, stampIds: [] },
    // 전리품(systems/loot.js): 빈손 보호 굴림 상태, 적별 처치 수·첫 처치, 보스 첫 처치, 주운 꾸러미, 바닥에 남은 것, 회차
    loot: { roll: { dry: 0, charmDry: {} }, kills: {}, first: {}, bossFirst: {}, caches: [], ground: [], cycle: 0 },
    quota: { day: 0, task: null, done: false, missStreak: 0 },
    chapter: 1, ending: null, demo: false,
    inv: {},
    bag: [], bagSize: 6,
    mailbox: [], settings: {},
  };
}

const migrations = {
  // 1: (s) => { ...; s.v = 2; return s; }
};

export function migrate(s) {
  let guard = 0;
  while (migrations[s.v] && guard++ < 50) s = migrations[s.v](s);
  // saves written before the open-world conversion have no mode: they are story saves and keep working as such
  if (s.mode !== 'open' && s.mode !== 'story') s.mode = 'story';
  // fill missing fields from a fresh state (forward compatible)
  const fresh = newState(s.name, s.mode);
  for (const k of Object.keys(fresh)) if (s[k] === undefined) s[k] = fresh[k];
  for (const k of ['inv', 'gear', 'items', 'stats', 'sys', 'ledger', 'collect', 'trust', 'hp', 'contracts', 'skills', 'traits', 'rest', 'quota', 'origin', 'loot', 'perks', 'progress']) if (s[k] && fresh[k]) for (const kk of Object.keys(fresh[k])) if (s[k][kk] === undefined) s[k][kk] = fresh[k][kk];
  return s;
}

let storageOk = true;
const memory = {}; // slot → JSON that could not be written (storage full or blocked); only as long as it is newer than the stored copy
const good = {};   // slot → JSON known to be readable (written or read by this page), so the backup copy needs no second parse

const BAK = (slot) => `${KEY(slot)}.bak`;
const store = {
  get(k) { try { return localStorage.getItem(k) ?? null; } catch (_) { storageOk = false; return null; } },
  set(k, v) { try { localStorage.setItem(k, v); return true; } catch (_) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (_) { /* ignore */ } },
};

export function storageAvailable() { return storageOk; }

// ---- several tabs with one slot. A page only writes over what it knows: see takenElsewhere.
const TAB = (slot) => `windfall.tab.v1.slot${slot}`; // the page that opened or wrote the slot last
const PAGE = (() => { try { return crypto.getRandomValues(new Uint32Array(2)).join('-'); } catch (_) { return String(Date.now()); } })();
const seen = {}; // slot → { text, tab } as this page's game last read or wrote them. Looking at a slot (title rows, code window) does not count.

/** This page plays the slot from now on: what is stored there now is known to it, and any other page playing the same slot can tell. */
export function claimSlot(slot) {
  if (store.get(TAB(slot)) !== PAGE) store.set(TAB(slot), PAGE);
  seen[slot] = { text: store.get(KEY(slot)), tab: store.get(TAB(slot)) };
}

/**
 * Has another page (tab, window) written this slot, or begun to play it, since this page last read or wrote it? Then no save of this page may
 * go there unasked. Compared by content, never by the clock. An empty slot is not taken: there is nothing in it to lose.
 */
export function takenElsewhere(slot) {
  const text = store.get(KEY(slot)), s = seen[slot];
  return text !== null && (!s || text !== s.text || store.get(TAB(slot)) !== s.tab);
}

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const isPos = (v) => Array.isArray(v) && v.length >= 3 && [0, 1, 2].every((i) => Number.isFinite(v[i]));
/** A save with these parts broken cannot be started. Where the hero stands and what time it is can be made up; without the flags the progress is gone. */
function mend(s) {
  if (!isObj(s.flags)) return null;
  const fresh = newState(s.name, s.mode), p = isObj(s.player) ? s.player : (s.player = {});
  if (!isPos(p.pos)) p.pos = isPos(p.safe) ? p.safe.slice() : fresh.player.pos;
  if (p.safe != null && !isPos(p.safe)) p.safe = p.pos.slice();
  if (p.yaw != null && !Number.isFinite(p.yaw)) p.yaw = 0;
  if (!isObj(p.cosmetic)) p.cosmetic = fresh.player.cosmetic;
  for (const k of ['time', 'day', 'playTime']) if (!Number.isFinite(s[k])) s[k] = fresh[k];
  return s;
}

/** Save text → state, or null when the text is not a save that can be played. */
function parseSave(json) {
  if (!json) return null;
  try {
    const s = JSON.parse(json);
    return isObj(s) ? mend(migrate(s)) : null;
  } catch (_) { return null; }
}

/**
 * Write a slot. The readable save it replaces moves to `<key>.bak` first, so one good copy survives a torn write.
 * A write that fails keeps the state in memory (readSlot then prefers it, being newer) and returns false.
 */
export function writeSlot(slot, state) {
  const json = JSON.stringify(state);
  const prev = store.get(KEY(slot));
  const prevOk = prev !== null && (prev === good[slot] || !!parseSave(prev));
  if (prev === null) store.del(BAK(slot)); // nothing to replace: a backup left here would belong to an older character
  else if (prevOk && prev !== json) store.set(BAK(slot), prev); // a damaged save never replaces the good backup
  let ok = store.set(KEY(slot), json);
  // storage full: the current save matters more than the spare one (kept when it is the only readable copy)
  if (!ok && prevOk) { store.del(BAK(slot)); ok = store.set(KEY(slot), json); }
  storageOk = ok;
  if (ok) { good[slot] = json; delete memory[slot]; claimSlot(slot); } else memory[slot] = json;
  return ok;
}

/**
 * Look at a slot without changing it: { state, from: 'main' | 'memory' | 'bak' | null, damaged, raw }.
 * from 'bak' = the save itself was unreadable and the backup stood in; damaged = nothing readable is left (raw holds the broken text).
 */
export function inspectSlot(slot) {
  const main = store.get(KEY(slot));
  let state = parseSave(main), from = state ? 'main' : null;
  if (state) good[slot] = main;
  else if (main !== null) { state = parseSave(store.get(BAK(slot))); if (state) from = 'bak'; }
  const mem = memory[slot] ? parseSave(memory[slot]) : null;
  if (mem && (!state || (mem.saved || 0) >= (state.saved || 0))) { state = mem; from = 'memory'; }
  const damaged = !state && main !== null;
  return { state, from, damaged, raw: damaged ? main || store.get(BAK(slot)) || '' : null };
}

export function readSlot(slot) { return inspectSlot(slot).state; }
/** The save before the stored one, or null: for a save that reads well but cannot be opened. */
export function readSpare(slot) { return parseSave(store.get(BAK(slot))); }

export function deleteSlot(slot) {
  store.del(KEY(slot));
  store.del(BAK(slot));
  // the per-slot ledger mirror (regression) and hearth backup (restSites) belong to the old character too
  store.del(`windfall.ledger.v1.slot${slot}`);
  store.del(`windfall.hearth.v1.slot${slot}`);
  store.del(TAB(slot));
  delete memory[slot]; delete good[slot]; delete seen[slot];
}

/** One row per slot: { slot, empty } | { slot, damaged, name } (unreadable: never shown as empty) | the save's summary (recovered: read from the backup). */
export function slotSummaries() {
  const out = [];
  for (let s = 1; s <= 3; s++) {
    const { state: st, from, damaged } = inspectSlot(s);
    if (damaged) { out.push({ slot: s, damaged: true, name: '손상된 저장' }); continue; }
    out.push(st ? { slot: s, name: st.name || '낙과', mode: st.mode || 'story', bosses: ['scale', 'neulbom', 'minkyu', 'root'].filter((b) => (st.progress?.bosses?.[b] | 0) > 0 || st.flags?.['boss.' + b + '.dead']).length, chapter: st.chapter || 1, ripen: st.ripen || 1, deaths: st.ledger?.deaths || 0, playTime: st.playTime, saved: st.saved || 0, ...(from === 'bak' ? { recovered: true } : {}) } : { slot: s, empty: true });
  }
  return out;
}

export async function exportSaveCode(state) { return encodeCode('S', state); }
export async function importSaveCode(code) {
  const { kind, data } = await decodeCode(code);
  if (kind !== 'S') throw new Error('세이브 코드가 아니다.');
  return migrate(data);
}
