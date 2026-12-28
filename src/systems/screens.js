// 화면(GDD §23): 일시정지, 탭 책(상태·장비·기술·계약·잔향첩·작황표·수확 실적·지도), 의뢰서(J), 설정, 조작 안내,
// 대장간 openSmith(), 상점 openShop('native'|'maleum'), 데모 끝 showDemoEnd(). 다크 토큰은 ui/screens.css.
// 다른 시스템은 game.sys.screens?.openBook?.('map') 처럼 방어 호출한다. A5 API(stats/items/contracts)가 있으면 그것을 쓰고,
// 없으면 state를 직접 읽고 쓰는 대체 경로로 동작한다.
import { h } from '../ui/ui.js';
import '../ui/screens.css';
import { exportSaveCode, slotSummaries } from '../core/save.js';
import { WorldMap } from './worldMap.js';
import { regionAt } from '../world/heightfield.js';
import { REGIONS } from '../data/regions.js';
import { WEAPONS } from '../data/weapons.js';
import * as ITEMDATA from '../data/items.js';
import { GODS, MALEUM_SKILLS, NATIVE_SKILLS, ORIGINS, chapterTitle } from '../data/maleum.js';
import { isOpen } from './progress.js';
import { plain } from '../data/strings.js';
import { OPEN_SLOT2_LEVEL, OPEN_SWAP_COIN } from './contracts.js';
import { BASIC_SMITH_CAP, SHARD_SHOP } from './items.js';
import { injectStyle } from './bells.js';
import { infoK } from './abyss.js';
import { MARK_ICON } from '../ui/hud.js';

// ------------------------------------------------------------------ shared helpers (exports kept for other modules)
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
function sfx(game, n, o) { try { game.audio?.sfx?.(n, o); } catch (_) { /* audio not started */ } }

export function josa(word, withBatchim, without) {
  const s = String(word);
  const c = s.charCodeAt(s.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return s + (((c - 0xac00) % 28) ? withBatchim : without);
  return s + withBatchim.replace(/^(이|을|은|과)$/, (m) => ({ 이: '이(가)', 을: '을(를)', 은: '은(는)', 과: '과(와)' }[m]));
}
/** '으로' or '로' after a word (ㄹ 받침 and vowels take '로'). */
function toRo(word) {
  const s = String(word || '').trim();
  const c = s.charCodeAt(s.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) { const j = (c - 0xac00) % 28; return j && j !== 8 ? '으로' : '로'; }
  return /[036]$/.test(s) ? '으로' : '로';
}
export function fmtPlayTime(sec = 0) {
  const m = Math.floor(sec / 60), hh = Math.floor(m / 60);
  if (hh > 0) return `${hh}시간 ${m % 60}분`;
  return m > 0 ? `${m}분` : '0분';
}
const KEY_NAMES = {
  Space: 'Space', Tab: 'Tab', Escape: 'Esc', Enter: 'Enter', Backspace: 'Bksp', ShiftLeft: '왼 Shift', ShiftRight: '오른 Shift',
  ControlLeft: '왼 Ctrl', ControlRight: '오른 Ctrl', AltLeft: '왼 Alt', AltRight: '오른 Alt', MetaLeft: 'Win', MetaRight: 'Win',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', CapsLock: 'Caps', Backquote: '`', Minus: '-', Equal: '=',
  BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
  Insert: 'Ins', Delete: 'Del', Home: 'Home', End: 'End', PageUp: 'PgUp', PageDown: 'PgDn',
  Mouse0: '좌클릭', Mouse1: '휠 클릭', Mouse2: '우클릭', Mouse3: '마우스 4', Mouse4: '마우스 5',
};
/** 큰 수에는 자릿점을 찍는다(쉼터·대장간·상점·책이 같은 꼴). 수가 아니면 그대로. */
const num = (v) => (typeof v === 'string' ? v : Math.round(v || 0).toLocaleString());
export function keyLabel(code) {
  if (!code) return '없음';
  if (KEY_NAMES[code]) return KEY_NAMES[code];
  let m = code.match(/^Key([A-Z])$/); if (m) return m[1];
  m = code.match(/^Digit(\d)$/); if (m) return m[1];
  m = code.match(/^Numpad(.+)$/); if (m) return '숫자패드 ' + m[1];
  return code;
}
export async function copyText(text) {
  try { if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; } } catch (_) { /* fall back */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) { return false; }
}

// ------------------------------------------------------------------ data tables (display fallbacks; A5 데이터가 있으면 그쪽 이름 우선)
export const ARMOR = {
  fall: { name: '낙하 당시 옷', head: 2, body: 6, weight: 3 },
  quilt: { name: '염막 잠수복(누비)', head: 4, body: 10, weight: 6 },
  miner: { name: '쇠울음 광부 가죽', head: 6, body: 14, weight: 10 },
  clerk: { name: '마름 서기복', head: 8, body: 18, weight: 7, maleum: true },
  firekeeper: { name: '불지기 망토', head: 5, body: 12, weight: 5 },
};
export const LAMPS = { old: '낡은 휴대등', yeommak: '염막 등잔', firekeeper: '불지기 등' };
export const CHARMS = {
  saltKnot: { name: '소금 매듭', desc: '방어 +4' }, shellBell: { name: '조개 방울', desc: '구르기 기력 −2' }, rustNail: { name: '녹슨 못', desc: '근력 +1' },
  mossPouch: { name: '이끼 주머니', desc: '독 저항' }, emberTooth: { name: '잿불 이빨', desc: '마무리 일격 피해 +10%' }, wick: { name: '등잔 심지', desc: '기름 +15%' },
  netScrap: { name: '그물 조각', desc: '낙하 피해 −30%' }, harpoonTip: { name: '작살촉', desc: '찌르기 +8%' },
  whiteSeal: { name: '흰 도장', desc: '튕겨내기 판정 +0.03초. 착용 중 당도 +1/2분', maleum: true },
  receipt: { name: '접수표', desc: '진액 +25%. 착용 중 당도 +1/2분', maleum: true },
  ledgerPage: { name: '장부 쪽', desc: '마름 스킬 재사용 −30%. 착용 중 당도 +1/2분', maleum: true },
  ripener: { name: '숙성 촉진제', desc: '최대 체력 +20. 착용 중 당도 +1/2분', maleum: true },
};
const MEM_KIND = { person: '사람', people: '사람', place: '장소', sense: '감각', name: '이름 글자', origin: '출신' };

/** 강화 비용(§11.1). lv = 도달할 단계(1..5). trust = 쇠울음 신뢰 요구치. 원본은 data/items.js UPGRADE_COSTS 하나다. */
export const UPGRADE_TABLE = [null, ...ITEMDATA.UPGRADE_COSTS.map((c) => ({ ...c.mats, ...(c.salt ? { salt: c.salt } : {}), essence: c.essence, trust: c.trust || 0 }))];
export const MAT_NAMES = { scrap: '고철', iceShard: '재얼음', salt: '소금', coreStone: '과심석', essence: '진액', herb: '약초' };
/** 자유 탐험의 이름: 소금 → 은화, 진액 → 경험치. */
export const MAT_NAMES_OPEN = { ...MAT_NAMES, salt: '은화', essence: '경험치' };
export function upgradeCost(lv) { return UPGRADE_TABLE[lv] || null; }
/** 무기 AP 대체 계산: base × 강화 배율(+5까지 한 단계 10%, 그 위 6%) × (정산 1.25). */
export function weaponAPFallback(id, lv = 0, settled = false) {
  const w = WEAPONS[id];
  return w ? Math.round(w.base * ITEMDATA.upgradeApMul(lv) * (settled ? 1.25 : 1)) : 0;
}
/** 원주민 가격(§21): 당도 50 이상 +40%, 신뢰 4 이상 −20%. */
export function nativePrice(base, sugar = 0, trust = 0) {
  let p = base;
  if (sugar >= 50) p *= 1.4;
  if (trust >= 4) p *= 0.8;
  return Math.max(1, Math.round(p));
}
/** 마름 상점 결제 상한: 기준 최대 체력의 50%. */
export function maleumCanPay(spent, price, baseMax) { return spent + price <= Math.floor(baseMax * 0.5); }

export const NATIVE_GOODS = [
  { id: 'oil', name: '등불 기름', desc: '기름 +50.', price: 6, give: { oil: 50 } },
  { id: 'emberPot', name: '불씨 단지', desc: '투척. 반경 3 m 화염 6초. 소지 5.', price: 15, give: { emberPot: 1 }, cap: { emberPot: 5 } },
  { id: 'quilt', name: '염막 잠수복(누비)', desc: '머리 4 / 몸 10. 무게 6.', price: 60, armor: 'quilt', trust: ['yeommak', 3] },
  { id: 'miner', name: '쇠울음 광부 가죽', desc: '머리 6 / 몸 14. 무게 10.', price: 120, armor: 'miner', trust: ['soeul', 1] },
];
export const MALEUM_GOODS = [
  { id: 'settled', name: '정산된 무기', desc: '지금 쥔 무기의 AP +25%.', price: 12, kind: 'settle' },
  { id: 'clerk', name: '마름 서기복', desc: '머리 8 / 몸 18. 착용 중 당도 +1/분.', price: 16, armor: 'clerk' },
  { id: 'whiteSeal', name: '흰 도장', desc: CHARMS.whiteSeal.desc, price: 8, charm: 'whiteSeal' },
  { id: 'receipt', name: '접수표', desc: CHARMS.receipt.desc, price: 8, charm: 'receipt' },
  { id: 'ledgerPage', name: '장부 쪽', desc: CHARMS.ledgerPage.desc, price: 8, charm: 'ledgerPage' },
  { id: 'ripener', name: '숙성 촉진제', desc: CHARMS.ripener.desc, price: 8, charm: 'ripener' },
  { id: 'ampoule', name: '회복 앰플', desc: '즉시 체력 60% 회복, 당도 +4. 소지 3.', price: 2, give: { ampoule: 1 }, cap: { ampoule: 3 } },
  { id: 'flaskShard', name: '병 조각', desc: '2개로 소금물 병 +1(최대 6).', price: 10, give: { flaskShards: 1 } },
];

/** 불씨터 대체 표(§14.3). restSites.sites가 있으면 그쪽을 쓴다. */
export const REST_FALLBACK = [
  { id: 'first', name: '첫 흰 등', kind: 'lamp', x: -280, z: 345 },
  { id: 'gate', name: '선별장 문', kind: 'lamp', x: -300, z: 300 },
  { id: 'binul', name: '빈울 우물', kind: 'lamp', x: -540, z: 580 },
  { id: 'lighthouse', name: '불지기 등대', kind: 'hearth', x: 815, z: 755 },
  { id: 'yeommak', name: '염막 공동 화덕', kind: 'hearth', x: 640, z: 700 },
  { id: 'flats', name: '소금 갯벌 끝', kind: 'lamp', x: 470, z: 640 },
  { id: 'smithy', name: '쇠울음 대장간', kind: 'hearth', x: 530, z: -215 },
  { id: 'ledger', name: '장부의 문 아래', kind: 'lamp', x: 740, z: -360 },
  { id: 'iki', name: '이끼사원', kind: 'hearth', x: -520, z: -200 },
  { id: 'pilgrim', name: '순례자 길', kind: 'lamp', x: -420, z: -260 },
  { id: 'bingmak', name: '빙막', kind: 'hearth', x: -120, z: -640 },
  { id: 'endfire', name: '끝불 오두막', kind: 'hearth', x: 0, z: 200 },
];
export const BEACONS = [[1, -760, 380], [2, 930, 880], [3, 800, -420], [4, -747, -482], [5, 120, -830]];

/** 지도: 누른 자리에서 이만큼(px) 안에 옮겨 갈 수 있는 곳이 있으면 그곳을 누른 것으로 본다. */
const CONFIRM_WAIT = 1000; // ms. 되돌릴 수 없는 일을 되묻는 창은 이만큼 '예'를 받지 않는다(그동안 흐리게 보인다)
const DOUBLE_CLICK = 600; // ms. 키 바꾸기를 시작한 누르기의 두 번째 누르기(두 번 누르기)를 거른다
const PICK_PX = 13;
/** 지도의 표식이 비켜 서는 자리(px), 가까운 것부터. 위로 비킨 표식은 아래로 짧은 줄을 내린다. */
const MARK_SHIFT = [[0, 0], [0, -15], [15, 0], [-15, 0], [0, 15], [14, -14], [-14, -14], [14, 14], [-14, 14], [0, -30], [28, 0], [-28, 0]];
/** 깊은목 안에서는 그 층의 좌표를 가리키는 표식(아래로 가는 길, 다음 목표, 떨어뜨린 경험치) */
const INSIDE_MARKS = ['abyssNext', 'next', 'xpdrop'];
/** 깊은목의 구덩이 어귀(섬 한가운데) */
const PIT = { x: 0, z: 0 };

const ACTIONS = [
  ['forward', '앞으로'], ['back', '뒤로'], ['left', '왼쪽'], ['right', '오른쪽'], ['sprint', '달리기'], ['dodge', '구르기'], ['jump', '점프 / 펼치기'],
  ['attackL', '약공격'], ['attackH', '강공격(길게: 차지)'], ['guard', '막기 / 튕겨내기'], ['lock', '락온'], ['skill1', '계약 스킬 1'], ['skill2', '계약 스킬 2'],
  ['skillM', '마름 스킬'], ['flask', '소금물 병'], ['useItem', '퀵아이템'], ['hotbar1', '퀵아이템 1번 칸'], ['hotbar2', '퀵아이템 2번 칸'], ['hotbar3', '퀵아이템 3번 칸'], ['hotbar4', '퀵아이템 4번 칸'], ['lantern', '등불'], ['swap', '무기 교체'], ['weaponSkill', '무기 기술'], ['interact', '상호작용 · 마무리 일격'],
  ['inventory', '상태창(탭 책)'], ['map', '지도'], ['journal', '의뢰서'], ['photo', '사진 모드'],
];
export const SETTINGS_DEFAULTS = {
  master: 0.9, music: 0.55, sfx: 0.8, sensitivity: 1, invertY: false, subtitles: true, fontScale: 1, resScale: 1, shadows: true, quality: 'normal',
  brightness: 1, comfort: false, fxIntensity: 1, damageNumbers: true, trueHpAssist: false, lenientBill: false, streamer: false, streamerDelay: 20,
  slowRipen: false, hitstop: true, invertAir: false, assist: false, hudNextGoal: true, tips: true,
};
/** 상점 화면 제목(마을별). */
const SHOP_TITLES = { yeommak: '염막 잡화', soeul: '쇠울음 광산촌 상점', iki: '이끼사원 상점', bingmak: '빙막 상점', binul: '빈울 빵집 진열대' };
const QUALITY = { low: { shadows: false, resScale: 0.75 }, normal: { shadows: true, resScale: 1 }, high: { shadows: true, resScale: 1.25 } };
const BOOK_TABS = [['status', '상태'], ['gear', '장비'], ['skills', '기술'], ['contracts', '계약'], ['echo', '잔향첩'], ['rank', '작황표'], ['achieve', '수확 실적'], ['map', '지도']];
/** 자유 탐험에서 가리는 탭(이야기 전용): 잔향첩, 작황표, 수확 실적. */
const STORY_TABS = ['echo', 'rank', 'achieve'];
function bookTabs(game) { return isOpen(game) ? BOOK_TABS.filter(([k]) => !STORY_TABS.includes(k)) : BOOK_TABS; }
export const DEMO_LINKS = { wishlist: '' };

function head(title, sub, ref) {
  return h('div.tw-head', {},
    h('div.tw-title', {}, h('h2', {}, title), sub ? h('div.tw-sub', {}, sub) : null),
    h('button.tw-x', { title: '닫기 (Esc)', onclick: () => ref.close && ref.close() }, '×'));
}

export const screensSystem = {
  name: 'screens',
  _pauseDepth: 0,
  _pauseOpen: false,
  _book: null,
  _map: null,

  init(game) {
    this.game = game;
    this._defaultBindings = structuredClone(game.input.bindings);
    // 예전 키(lenientBilling) → regression이 읽는 lenientBill
    if (game.settings.lenientBill === undefined && game.settings.lenientBilling !== undefined) game.settings.lenientBill = !!game.settings.lenientBilling;
    for (const [k, v] of Object.entries(SETTINGS_DEFAULTS)) if (game.settings[k] === undefined) game.settings[k] = v;
    this._baseExposure = null;
    // 장비 비교·등불 줄·키 없는 동작의 모양. 어느 화면을 먼저 열든 있어야 하므로 처음에 한 번 넣는다.
    injectStyle('tw-delta-css', `
      .tw-delta{display:flex;flex-wrap:wrap;gap:.3em;align-items:center;margin-top:.15em}
      .tw-delta .lead{color:var(--tw-faint);font-size:.78em;margin-right:.15em}
      .tw-delta .tw-chip.up{border-color:#5d6b4a;color:#b9cc9c}
      .tw-row.opt{align-items:flex-start;padding-left:4.75em;flex-direction:column;gap:.1em}
      .tw-key-row.nokey .nm,.tw-key-row.nokey .btn{color:#e6b4ae}
      .tw-body>div:has(>.tw-keynote){position:sticky;top:-1em;z-index:2}
      .tw-keynote{margin:.3em 0 .5em;padding:.45em .7em;border-left:2px solid #6b2420;background:#271918;color:#e6b4ae}`);
    this.applyExtraSettings();
    game.sys.settings = { name: 'settings', open: (opts) => this.openSettings(opts) };

    game.events.on('ui:pause', (p) => { if (p?.handled) return; if (game.sys.regression?.isRewinding?.()) return; if (game.mode === 'play' && game.cutsceneDepth === 0 && !this._pauseOpen) this.openPause(); });
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement) { this._hadLock = true; return; }
      if (!this._hadLock) return;
      this._hadLock = false;
      if (game.sys.quests?.wantsEsc?.()) { game.sys.quests.skip(); return; }
      // 되감김 도중에는 멈추지 않는다(저장·타이틀로 가면 죽은 채로 남는다). 깨어난 뒤 다시 클릭하면 잡힌다.
      if (game.sys.regression?.isRewinding?.()) return;
      if (game.mode === 'play' && !game.ui.modalOpen && !game._suppressClickPrompt && game.cutsceneDepth === 0 && !this._pauseOpen) this.openPause();
    });
    window.addEventListener('keydown', (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
      if (this._book && this._isTop(this._book.el) && (e.code === 'KeyQ' || e.code === 'KeyE')) {
        const T = bookTabs(game);
        const i = Math.max(0, T.findIndex(([k]) => k === this._book.tab));
        const n = (i + (e.code === 'KeyE' ? 1 : T.length - 1)) % T.length;
        this._setBookTab(T[n][0]);
        return;
      }
      if (e.key === '?' || (e.code === 'F1' && !game.dev)) {
        if (e.code === 'F1') e.preventDefault();
        if (this._sheetClose) { this._sheetClose(); return; }
        if (game.mode === 'play' || game.mode === 'paused' || game.mode === 'title') this.openControls();
      }
    });
    // 대장간·원주민 상점 진입점(염막 상점 / 쇠울음 상점 / 쇠말의 모루). 위치는 villages가 지은 뒤 늦게 읽는다.
    game.events.on('game:ready', () => this._registerShops());
  },

  onNewGame() { this.applyExtraSettings(); game_flushCodes(this.game); this._registerShops(); },
  onLoad() { this.applyExtraSettings(); game_flushCodes(this.game); this._registerShops(); },

  // ------------------------------------------------------------------ shop / smith entry points
  _registerShops() {
    const game = this.game;
    if (this._shopIts || typeof game.addInteractable !== 'function') return;
    const FAR = { x: 1e9, y: -1e9, z: 1e9, distanceTo: () => Infinity };
    const V = () => game.sys.villages;
    const pick = (fn) => { let cache = null; return () => { if (cache) return cache; let p = null; try { p = fn(); } catch (_) { p = null; } if (p && typeof p.distanceTo === 'function') cache = p; return cache || FAR; }; };
    const free = () => game.mode === 'play' && !game.interior && game.cutsceneDepth === 0 && !game.ui.modalOpen;
    const fl = (k) => game.state?.flags?.[k];
    // 염막: 4화(소금값) 진입 뒤, 쇠울음: 5화(쇠울음) 진입 뒤. 쇠말이 수확되면 대장간은 닫힌다.
    // 자유 탐험: 처음부터 열려 있다.
    const yeommakOpen = () => isOpen(game) || !!fl('q.M07') || (game.state?.chapter || 1) >= 4;
    const soeulOpen = () => isOpen(game) || !!fl('q.M10') || (game.state?.chapter || 1) >= 5;
    const smithOpen = () => soeulOpen() && !fl('taken.soemal');
    this._shopIts = [
      game.addInteractable({
        pos: pick(() => V()?.villages?.yeommak?.shop),
        radius: 2.8, priority: 0.4, label: () => (isOpen(game) ? '상점 · 염막 (은화)' : '상점 · 염막 (소금)'),
        enabled: () => free() && yeommakOpen(),
        onInteract: () => this.openShop('native', { village: 'yeommak' }),
      }),
      game.addInteractable({
        pos: pick(() => V()?.villages?.soeul?.shop),
        radius: 2.6, priority: 0.4, label: () => (isOpen(game) ? '상점 · 쇠울음 (은화)' : '상점 · 쇠울음 (소금)'),
        enabled: () => free() && soeulOpen(),
        onInteract: () => this.openShop('native', { village: 'soeul' }),
      }),
      game.addInteractable({
        pos: pick(() => { const s = V()?.special?.smithy || V()?.villages?.soeul?.smithy; return s?.anvil || s?.forge || s?.pos; }),
        radius: 2.6, priority: 0.5, label: () => (isOpen(game) ? '대장간 · 무기 강화' : '대장간 · 쇠말에게 맡기기'),
        enabled: () => free() && smithOpen(),
        onInteract: () => this.openSmith(),
      }),
      // 빈울(자유 탐험만): 쉼터가 흰 등이라 화덕 메뉴가 없다. 빵집 앞에서 사고, 우체국 옆 작업대에서 +2까지 손본다.
      game.addInteractable({
        pos: pick(() => V()?.bakery?.counter),
        radius: 2.8, priority: 0.4, label: '상점 · 빈울 빵집 (은화)',
        enabled: () => free() && isOpen(game),
        onInteract: () => this.openShop('native', { village: 'binul' }),
      }),
      game.addInteractable({
        pos: pick(() => V()?.postOffice?.workshop),
        radius: 2.8, priority: 0.5, label: `작업대 · 무기 강화 (+${BASIC_SMITH_CAP}까지)`,
        enabled: () => free() && isOpen(game),
        onInteract: () => this.openSmith({ village: 'binul' }),
      }),
    ];
  },

  // ------------------------------------------------------------------ 장비 비교(자유 탐험)
  /**
   * 장비를 바꿨을 때 달라지는 수치 [{text, dir}] (dir 1 좋아짐, -1 나빠짐, 0 중립). items.previewGear(순수 계산)를 읽는다.
   * change는 previewGear와 같다. 달라지는 것이 없으면 빈 배열, 이야기 모드는 늘 빈 배열.
   */
  gearDeltas(change) {
    const game = this.game;
    if (!isOpen(game)) return [];
    let P = null;
    try { P = game.sys.items?.previewGear?.(change) || null; } catch (_) { P = null; }
    if (!P) return [];
    const { now: a, next: b } = P, out = [];
    const row = (k, label, mul = 1, unit = '', up = 1) => {
      const x = Math.round((a[k] || 0) * mul), y = Math.round((b[k] || 0) * mul);
      if (x !== y) out.push({ text: `${label} ${x}${unit} → ${y}${unit}`, dir: (y > x ? 1 : -1) * up });
    };
    row('ap', '공격력');
    row('defense', '방어');
    row('hpMax', '최대 체력');
    row('staminaMax', '기력');
    row('skillMul', '기술 피해', 100, '%');
    row('flaskMul', '병 회복', 100, '%');
    row('blockStaminaMul', '막기 기력 소모', 100, '%', -1);
    row('procDurMul', '효과 시간', 100, '%');
    row('ratio', '무게', 100, '%', -1);
    if (a.tier !== b.tier) out.push({ text: `${ITEMDATA.WEIGHT_NAMES[a.tier]} → ${ITEMDATA.WEIGHT_NAMES[b.tier]}`, dir: b.tier > a.tier ? -1 : 1 });
    if (a.reqMet !== b.reqMet) out.push({ text: b.reqMet ? '요구 능력치를 채운다' : '요구 능력치가 모자란다', dir: b.reqMet ? 1 : -1 });
    return out;
  },
  /** gearDeltas를 칩 줄로. 바뀌는 것이 없으면 none 문장(없으면 null). */
  _deltaRow(change, lead = '', none = '') {
    const list = this.gearDeltas(change);
    if (!list.length) return none && isOpen(this.game) ? h('div.tw-sub', {}, none) : null;
    return h('div.tw-delta', {}, lead ? h('span.lead', {}, lead) : null, ...list.map((d) => h('span.tw-chip' + (d.dir > 0 ? '.up' : d.dir < 0 ? '.bad' : ''), {}, d.text)));
  },
  /** 지금 장비 무게와 구르기: '무게 14.0 / 43 (33%) · 보통' */
  _weightRow() {
    const game = this.game;
    if (!isOpen(game)) return null;
    let F = null;
    try { F = game.sys.items?.previewGear?.({})?.now || null; } catch (_) { F = null; }
    if (!F) return null;
    const [lo, hi] = ITEMDATA.WEIGHT_LIMITS;
    return h('div', {},
      h('div.tw-row' + (F.tier === 2 ? '.bad' : ''), {}, h('span.lbl', {}, '무게'), h('span.val', {}, `${F.weight.toFixed(1)} / ${Math.round(F.capacity)} (${Math.round(F.ratio * 100)}%) · ${ITEMDATA.WEIGHT_NAMES[F.tier]}`)),
      h('div.tw-fine', { style: { marginTop: '0' } }, `${Math.round(lo * 100)}%까지 가벼움: 멀리 구르고 무적이 길다. ${Math.round(hi * 100)}%까지 보통. 그 위는 무거움: 구르기가 짧고 기력이 더 들지만 잘 밀리지 않는다.`));
  },

  /**
   * 플레이 → 타이틀 단일 경로. 보류 중인 결정(청구서, 기술 하사)은 해결하지 않고 버린다:
   * 소유 시스템이 저장된 상태(L.due, skills.offered)에서 불러오기 때 다시 묻는다.
   */
  returnToTitle() {
    const game = this.game;
    if (this._quittingNow) return;
    this._quittingNow = true;
    game._quitting = true;
    const R = game.sys.regression;
    const MS = game.sys.maleumSkills;
    const saved = MS ? { refuse: MS.refuse, offer: MS.offer } : null;
    try {
      // 청구서: bill을 비우면 _showBillLetter가 '!this.bill'에서 그냥 돌아간다(자동 징수 없음).
      if (R) R.bill = null;
      // 기술 하사: 닫힘을 '거절'로 기록하지 않고, 닫히는 스탯 창이 새 하사를 열지도 않게 한다.
      if (MS) { MS.refuse = () => false; MS.offer = () => false; }
      game.mode = 'title';
      // 진행 중 스크립트·도전 컨트롤러·대기를 끊고 연출 루트(튜토리얼 상자, 타이머, 미터, 바, 암전)를 지운다.
      try { game.sys.quests?._reset?.(); } catch (e) { console.error('[title] quests reset', e); }
      try { game.sys.quests?.cine?.resetAll?.(); } catch (_) { /* ignore */ }
      this._closeAll();
      this._pauseDepth = 0;
      this._pauseOpen = false;
      if (game.sky) game.sky.paused = this._prevSkyPaused || false;
      if (game.interior) { try { game.exitInterior(); } catch (e) { console.error('[title] exitInterior', e); } }
      if (R) {
        try { R.pulseEl?.classList?.remove('on'); } catch (_) { /* ignore */ }
        try { R._noise?.(false); } catch (_) { /* ignore */ }
        try { R._desat?.(0); } catch (_) { /* ignore */ }
      }
      try { game.ui.prompt(null); game.ui.showClickToPlay(false); } catch (_) { /* ignore */ }
      game.mode = 'title';
      try { game.events.emit('title:enter', {}); } catch (e) { console.error('[title:enter]', e); }
    } finally {
      if (MS && saved) { MS.refuse = saved.refuse; MS.offer = saved.offer; }
      game._quitting = false;
      this._quittingNow = false;
    }
    game.mode = 'title';
    game.sys.title?.show?.();
    // 끊긴 스크립트의 finally(end())가 다음 틱에 hudVisible을 되켜므로 타이틀에 머무는 동안 다시 끈다.
    const hideHud = () => { if (game.mode === 'title') { game.hudVisible = false; try { game.sys.quests?.cine?.resetAll?.(); } catch (_) { /* ignore */ } } };
    setTimeout(hideHud, 0);
    setTimeout(hideHud, 300);
  },

  update(dt, game) {
    const inp = game.input;
    const want = inp.pressed('inventory') ? 'status' : inp.pressed('map') ? 'map' : null;
    if (want) {
      if (this._book && this._isTop(this._book.el)) {
        if (this._book.tab === want) this._book.close(); else this._setBookTab(want);
      } else if (game.mode === 'play' && !game.ui.modalOpen && game.cutsceneDepth === 0 && game.hudVisible) this.openBook(want);
    } else if (inp.pressed('journal')) {
      if (this._journal && this._isTop(this._journal.el)) this._journal.close();
      else if (game.mode === 'play' && !game.ui.modalOpen && game.cutsceneDepth === 0) this.openJournal();
    }
    try { this.map.tick(dt); } catch (e) { if (!this._mapErr) { this._mapErr = true; console.error('[map]', e); } }
    if (this._book && this._book.tab === 'map' && this._mapView) this._updateMapLive();
  },

  // ------------------------------------------------------------------ modal plumbing
  _isTop(el) { const m = this.game.ui.modals; return m.length && m[m.length - 1].el === el; },
  _open(el, opts = {}) {
    const game = this.game;
    const pausing = opts.pause !== false && game.mode === 'play';
    if (pausing) this._pauseWorld();
    el.addEventListener('mousedown', (e) => { if (e.target.closest && e.target.closest('button')) e.preventDefault(); });
    el.addEventListener('keydown', (e) => { if (e.code === 'Tab') e.preventDefault(); });
    let closed = false;
    return game.ui.openModal(el, {
      escClose: opts.escClose, silent: opts.silent, keys: opts.keys,
      onClose: () => { if (closed) return; closed = true; if (pausing) this._resumeWorld(); if (opts.onClose) opts.onClose(); },
    });
  },
  _pauseWorld() {
    const game = this.game;
    if (this._pauseDepth++ === 0) {
      this._prevSkyPaused = !!game.sky?.paused;
      game.mode = 'paused';
      if (game.sky) game.sky.paused = true;
      game.ui.prompt(null);
      game.ui.showClickToPlay(false);
    }
  },
  _resumeWorld() {
    const game = this.game;
    this._pauseDepth = Math.max(0, this._pauseDepth - 1);
    if (this._pauseDepth === 0) {
      if (game.sky) game.sky.paused = this._prevSkyPaused || false;
      if (game.mode === 'paused') game.mode = 'play';
    }
  },
  _closeAll() {
    const ui = this.game.ui;
    let guard = 0;
    while (ui.modals.length && guard++ < 30) { const top = ui.modals[ui.modals.length - 1]; top.close ? top.close() : ui.closeModal(top); }
  },

  /** 확인 대화 → Promise<boolean>. fine: 작은 글씨 한 줄(예: '반품 불가.'). */
  /**
   * 되묻는 창. 되돌릴 수 없는 일(danger, sys)은 창이 뜨고 CONFIRM_WAIT 안에 '예'를 받지 않는다: 창이 누른 자리 바로 위에 뜨므로, 두 번 누르기의 두 번째 누르기가
   * '지우고 시작'을 눌러 기록을 지웠다('예'가 누른 자리에 놓이지도 않게 한다). 화면이 잠깐 멎었다가 밀린 누르기를 한꺼번에 받아도 같도록, 받은 때가 아니라 누른 때(e.timeStamp)로 잰다.
   * 뜨면 '아니요'에 초점을 둔다(뒤의 단추에 남아 있으면 Enter를 누를 때마다 창이 하나씩 더 뜬다). Tab과 좌우 화살표로 옮긴다. 되묻는 창은 한 번에 하나다.
   */
  confirm({ text, yes = '확인', no = '취소', danger = false, fine = '', sys = false }) {
    if (this._asking) return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      const born = performance.now();
      this._asking = true;
      const ref = {}, ui = this.game.ui;
      // 묻는 동안 뒤의 창은 눌리지 않는다: 비켜 뜬 창 옆으로 보이는 목록의 빈 칸을 누르면, 물음이 떠 있는 채로 새 게임이 시작됐다
      const behind = [...(ui.modalLayer?.children || [])].filter((q) => !q.inert);
      const end = () => { this._asking = false; for (const q of behind) q.inert = false; };
      const finish = (v) => { if (done) return; done = true; end(); resolve(v); ref.close && ref.close(); if (ui.modalOpen) ui.focusPanel?.(); };
      const noBtn = h('button.btn.ghost', { onclick: () => { sfx(this.game, 'ui'); finish(false); } }, no);
      const wait = danger || sys ? CONFIRM_WAIT : 0;
      const yesBtn = h('button.btn' + (danger ? '.danger' : sys ? '.sys' : '.accent') + (wait ? '.wait' : ''), { onclick: (e) => {
        const dt = (e?.timeStamp > 0 ? e.timeStamp : performance.now()) - born;
        if (dt < wait || (e?.detail > 1 && dt < 400)) return;
        sfx(this.game, 'ui'); finish(true);
      } }, yes);
      if (wait) setTimeout(() => yesBtn.classList.remove('wait'), wait);
      const el = h('div.panel.tw.tw-dialog' + (sys ? '.sys' : ''), {},
        h('div.tw-dlg-text', {}, text),
        fine ? h('div.tw-fine', {}, fine) : null,
        h('div.tw-dlg-btns', {}, noBtn, yesBtn));
      el.tabIndex = -1; // 글을 눌러도 초점이 창 안에 남는다
      el.addEventListener('keydown', (e) => {
        if (e.key !== 'Tab' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault(); e.stopPropagation();
        (document.activeElement === noBtn ? yesBtn : noBtn).focus();
      });
      ref.close = this._open(el, { pause: false, onClose: () => { if (!done) { done = true; end(); resolve(false); if (ui.modalOpen) ui.focusPanel?.(); } } });
      for (const q of behind) q.inert = true;
      noBtn.focus?.();
      // '예'가 방금 누른 자리에 놓였으면 창을 그 위로 비켜 띄운다: 아무리 천천히 두 번 눌러도 답이 되지 않는다
      const P = this.game.ui?.pointer, r = P && typeof yesBtn.getBoundingClientRect === 'function' ? yesBtn.getBoundingClientRect() : null;
      if (r && r.width > 0 && P.x > r.left - 12 && P.x < r.right + 12 && P.y > r.top - 12 && P.y < r.bottom + 12) {
        const up = r.bottom + 16 - P.y, box = el.getBoundingClientRect();
        el.style.translate = `0 ${Math.round(box.top - up > 8 ? -up : P.y + 16 - r.top)}px`;
      }
    });
  },
  notice({ title = '', text = '', button = '닫기' }) {
    return new Promise((resolve) => {
      const ref = {};
      const el = h('div.panel.tw.tw-dialog', {}, title ? h('h2', {}, title) : null, h('div.tw-dlg-text', {}, text),
        h('div.tw-dlg-btns', {}, h('button.btn', { onclick: () => ref.close() }, button)));
      ref.close = this._open(el, { pause: false, onClose: resolve });
    });
  },
  /** 짧은 알림. 알림 층은 창보다 아래에 깔려 있어서, 자유 탐험에서는 창이 열려 있는 동안 위로 올린다(이야기 모드는 예전 그대로). */
  _msg(text) {
    const ui = this.game.ui;
    if (ui.toasts?.style && isOpen(this.game)) ui.toasts.style.zIndex = ui.modalOpen ? '1' : '';
    ui.toast(text, '', 2600);
  },

  // ------------------------------------------------------------------ pause
  openPause() {
    const game = this.game;
    if (this._pauseOpen) return;
    if (game.sys.regression?.isRewinding?.()) return;
    this._pauseOpen = true;
    try { game.save({ quiet: true }); } catch (_) { /* save errors are toasted by game */ }
    const st = game.state;
    let region = '';
    try { region = REGIONS[game.regionAtPlayer()]?.name || ''; } catch (_) { region = ''; }
    const ref = {};
    const go = (fn) => () => { sfx(game, 'ui'); fn(); };
    const ch = st.chapter || 1;
    const open = isOpen(game);
    let bossN = 0;
    try { bossN = game.sys.progress?.bossesDown?.() | 0; } catch (_) { bossN = 0; }
    const takenBox = h('div'), note = h('div.tw-fine');
    let menu = null;
    const el = h('div.panel.tw.tw-pause', {},
      h('div.tw-pause-top', {},
        h('div.tw-pause-ch', {}, open ? `레벨 ${st.ripen || 1} · 보스 ${bossN}/4` : `제${ch}화 ${chapterTitle(ch)}`),
        h('div.tw-pause-meta', {}, [region, `${st.day || 1}일째`, fmtPlayTime(st.playTime), open ? '' : `작황 시계(죽을수록 오른다) ${st.ledger?.clock ?? 0}/10`].filter(Boolean).join(' · '))),
      takenBox,
      menu = h('div.tw-pause-menu', {},
        h('button.btn', { onclick: go(() => ref.close()) }, '계속'),
        h('button.btn', { onclick: go(() => { ref.close(); this.openBook('status'); }) }, '탭 책'),
        h('button.btn', { onclick: go(() => { ref.close(); this.openBook('map'); }) }, '지도'),
        h('button.btn', { onclick: go(() => { ref.close(); this.openJournal(); }) }, '의뢰서'),
        h('button.btn', { onclick: go(() => this.openSettings()) }, '설정'),
        h('button.btn', { onclick: go(() => this.openControls()) }, '조작 안내'),
        h('button.btn.ghost', { onclick: go(() => this._saveCode()) }, '세이브 코드 발급'),
        h('button.btn.ghost', { onclick: go(async () => {
          const ok = await this.confirm({ text: game.lastSave === 'taken' ? '타이틀로 돌아간다. 이 탭에서 한 것은 저장되지 않는다.' : game.lastSave === 'blocked' ? '타이틀로 돌아간다. 저장하지 못한 상태다. 브라우저 탭을 닫으면 마지막 저장 뒤에 한 것이 사라진다.' : '타이틀로 돌아간다. 마지막으로 쉰 쉼터의 기록은 남는다.', yes: '타이틀로', no: '계속', danger: game.lastSave === 'taken' || game.lastSave === 'blocked' });
          if (!ok) return;
          try { game.save({ quiet: true }); } catch (_) { /* ignore */ }
          this.returnToTitle();
        }) }, '타이틀로')),
      note);
    // 방금 한 저장이 어떻게 끝났는지 그대로 적는다(game.lastSave). 다른 탭이 이 칸을 이어 갔으면 여기서 고른다.
    this._pauseNote = () => {
      const how = game.lastSave;
      note.textContent = how === 'taken' ? '이 탭은 저장하지 않는다.' : how === 'blocked' ? '저장하지 못했다. 세이브 코드를 발급해 복사해 둔다.' : open ? '저장됨.' : '저장됨. 되감김 장부는 불러오기로 되돌릴 수 없다.';
      note.style.color = how === 'ok' ? '' : '#e6b4ae';
      takenBox.innerHTML = '';
      if (how === 'taken') takenBox.appendChild(this._takenCard(() => this._pauseNote?.()));
      Object.assign(menu.style, how === 'taken' ? { display: 'grid', gridTemplateColumns: '1fr 1fr' } : { display: '', gridTemplateColumns: '' }); // 두 줄로: 720 높이 화면에도 다 들어간다
    };
    this._pauseNote();
    ref.close = this._open(el, { keys: true, onClose: () => { this._pauseOpen = false; this._pauseNote = null; } });
  },
  /** 일시정지 메뉴 안: 다른 탭이 이 칸을 이어 했다. 그쪽 저장을 불러오거나, 이 탭의 것을 남긴다. */
  _takenCard(done) {
    const game = this.game, T = game.sys.title, slot = game.slot;
    let row = null;
    try { row = slotSummaries().find((s) => s.slot === slot && !s.empty && !s.damaged) || null; } catch (_) { row = null; }
    const line = row ? `다른 탭: ${(T?._meta?.(row) || '').replace('자유 탐험 · ', '')} · ${fmtPlayTime(row.playTime)}` : '';
    return h('div.tw-card', { style: { marginBottom: '.7em' } },
      h('div.tw-desc', {}, '다른 탭에서 이 기록을 이어 했다. 어느 쪽을 남길지 고른다.'),
      line ? h('div.tw-sub', {}, line) : null,
      h('button.btn.sm.accent', { onclick: async () => {
        sfx(game, 'ui');
        if (!await this.confirm({ text: '다른 탭의 저장을 불러온다. 이 탭에서 한 것은 사라진다.', yes: '불러오기', danger: true })) return;
        // 타이틀에서 이어하기를 누른 것과 같은 길
        this.returnToTitle(); T?.continueSlot?.(slot);
      } }, '다른 탭의 저장 불러오기'),
      h('button.btn.sm.ghost', { onclick: async () => {
        sfx(game, 'ui');
        const ok = await this.confirm({ text: '이 탭의 진행으로 저장한다. 다른 탭에서 한 것은 사라진다.', yes: '이 탭으로 저장', no: '취소', danger: true });
        if (!ok) return;
        try { game.keepThisGame(); } catch (_) { /* 결과는 아래 글이 알린다 */ }
        done();
      } }, '이 탭의 진행 남기기'));
  },
  async _saveCode() {
    const game = this.game;
    try {
      game.save();
      const code = await exportSaveCode(game.state);
      const ok = await copyText(code);
      this._msg(ok ? '세이브 코드를 복사했다.' : '복사가 막혔다. 코드 창에서 직접 복사할 것.');
      if (!ok) game.sys.codes?.showCode?.(code, '세이브 코드');
    } catch (e) { this._msg('코드를 만들지 못했다.'); }
  },

  // ------------------------------------------------------------------ journal (J)
  openJournal() {
    const game = this.game;
    const ref = {};
    const st = game.state;
    const q = game.sys.quests;
    let list = [];
    try { list = q?.active?.() || []; } catch (_) { list = []; }
    if (!Array.isArray(list)) list = Object.values(list);
    const rows = list.map((it) => {
      if (typeof it === 'string') { let info = null; try { info = q?.get?.(it) || null; } catch (_) { info = null; } return { title: info?.title || it, text: info?.text || info?.goal || '' }; }
      return { title: it.title || it.name || it.id || '', text: it.text || it.goal || it.stepText || it.step?.text || '' };
    });
    const daily = game.sys.daily;
    let cur = null, line = null;
    try { cur = daily?.current?.() || null; } catch (_) { cur = null; }
    try { line = daily?.hudLine?.() || null; } catch (_) { line = null; }
    const quota = st.quota || {};
    const task = quota.task;
    const reopen = () => { ref.close(); this.openJournal(); };
    let quotaCard;
    if (cur) {
      // daily.current(): {title, kind, progress, goal, done, refused, missStreak, canPay, canRefuse, text}
      const prog = cur.kind === 'pay' ? '' : ` (${cur.progress} / ${cur.goal})`;
      quotaCard = h('div.tw-card.sys', {}, h('div.nm', {}, (cur.title || line || '') + prog),
        h('div.tw-sub', {}, cur.text || (cur.done ? '달성.' : cur.refused ? '거부 기록.' : `미달 누적 ${cur.missStreak || 0}일`)),
        h('div.tw-row', {},
          cur.kind === 'pay' && !cur.done && !cur.refused && typeof daily.pay === 'function' ? h('button.btn.sys.sm', { disabled: !cur.canPay, onclick: () => {
            if (!daily.pay()) { this._msg('진액이 모자라다.'); return; }
            reopen();
          } }, cur.canPay ? `납부 (진액 ${cur.goal})` : `진액 부족 (${cur.goal})`) : null,
          cur.canRefuse !== false && !cur.done && !cur.refused ? h('button.btn.ghost.sm', { onclick: async () => {
            const ok = await this.confirm({ text: '이 할당을 거부한다.', fine: '거부 누적이 기록된다.', yes: '거부', no: '그만두기', danger: true });
            if (!ok) return;
            daily.refuse?.(); reopen();
          } }, '거부') : null));
    } else {
      const taskText = line || (task ? (typeof task === 'string' ? task : task.title || task.text || task.name || '') : '');
      const prog = !line && task && task.goal ? ` (${Math.min(task.progress || 0, task.goal)} / ${task.goal})` : '';
      quotaCard = taskText ? h('div.tw-card.sys', {}, h('div.nm', {}, taskText + prog), h('div.tw-sub', {}, quota.done ? '달성.' : quota.refused ? '거부 기록.' : `미달 누적 ${quota.missStreak || 0}일`),
        !quota.done && !quota.refused ? h('button.btn.ghost.sm', { onclick: async () => {
          const ok = await this.confirm({ text: '이 할당을 거부한다.', fine: '거부 누적이 기록된다.', yes: '거부', no: '그만두기', danger: true });
          if (!ok) return;
          if (daily?.refuse) daily.refuse(); else { quota.refused = true; game.events.emit('quota:refuse', {}); game.maleum?.say?.('quota.refuse'); }
          reopen();
        } }, '거부') : null)
        : h('div.tw-empty', {}, (st.chapter || 1) >= 4 ? '금일 할당 없음.' : '할당은 아직 발급되지 않았다.');
    }
    // 유품 전달(delivery.jobs): S01~S06
    let jobs = null;
    try { jobs = game.sys.delivery?.jobs?.() || null; } catch (_) { jobs = null; }
    const jobRows = (jobs || []).filter((j) => j.status !== 'unknown');
    const jobSec = jobs ? h('div.tw-sec.ember', {}, h('h3', {}, '돌려줄 것', h('span.tw-count', {}, `${(jobs || []).filter((j) => j.status === 'done').length} / ${jobs.length}`)),
      jobRows.length ? jobRows.map((j) => h('div.tw-card.ember' + (j.status === 'done' ? '.dim' : ''), {},
        h('div.nm', {}, j.title || j.sid, j.status === 'done' ? h('span.tw-chip', {}, '전함') : j.village ? h('span.tw-chip', {}, j.village) : null),
        j.keepsake ? h('div.tw-sub', {}, `유품: ${j.keepsake}`) : null,
        j.clue && j.status !== 'done' ? h('div.tw-desc', {}, j.clue) : null,
        ...(j.status !== 'done' ? (j.extra || []).map((c) => h('div.tw-sub', {}, `— ${c}`)) : [])))
        : h('div.tw-empty', {}, '주인이 있는 유품을 아직 줍지 않았다.')) : null;
    // 주운 유품(collect.keepsakes)
    let ks = null;
    try { ks = game.sys.collect?.keepsakes?.() || null; } catch (_) { ks = null; }
    let ksTotal = null;
    try { ksTotal = game.sys.collect?.keepsakeTotal?.() ?? null; } catch (_) { ksTotal = null; }
    const ksSec = ks ? h('div.tw-sec', {}, h('h3', {}, '유품', h('span.tw-count', {}, ksTotal ? `${ks.length} / ${ksTotal}` : String(ks.length))),
      ks.length ? h('div.tw-grid2', {}, ...ks.map((k) => h('div.tw-card' + (k.delivery ? '.ember' : '.dim'), {}, h('div.nm', {}, k.name), h('div.tw-sub', {}, k.desc || ''))))
        : h('div.tw-empty', {}, '아직 주운 것이 없다.')) : null;
    // 생물(creatures.dexList): 3종
    let dex = null;
    try { dex = game.sys.creatures?.dexList?.() || null; } catch (_) { dex = null; }
    const dexSec = dex && dex.length ? h('div.tw-sec', {}, h('h3', {}, '본 것', h('span.tw-count', {}, `${dex.filter((d) => d.seen).length} / ${dex.length}`)),
      h('div.tw-grid2', {}, ...dex.map((d) => h('div.tw-card' + (d.seen ? '' : '.locked'), {},
        h('div.nm', {}, d.seen ? d.name : '[ ? ]', d.rare ? h('span.tw-chip', {}, '드문 모습') : null),
        h('div.tw-sub', {}, d.seen ? d.place : (d.place === '곳곳' ? '곳곳에서 볼 수 있다' : `${d.place}에서 볼 수 있다`)),
        d.seen && d.rare && d.rareText ? h('div.tw-desc', {}, d.rareText) : null)))) : null;
    // 자유 탐험: 이야기·필수 할당 대신 목표(보스·봉화·최종 던전)와 받은 게시판 의뢰를 보인다.
    let openSecs = null;
    if (isOpen(game)) {
      let objs = [], bl = [];
      try { objs = game.sys.progress?.objectives?.() || []; } catch (_) { objs = []; }
      const BN = game.sys.bounties;
      try { bl = (BN?.active?.() || []).map((b) => BN.describe(b)); } catch (_) { bl = []; }
      openSecs = [
        h('div.tw-sec', {}, h('h3', {}, '목표'), objs.length ? objs.map((o) => h('div.tw-card.tw-quest' + (o.done ? '.dim' : ''), {}, h('div.nm', {}, o.text, o.done ? h('span.tw-chip', {}, '끝냄') : null))) : h('div.tw-empty', {}, '목표가 없다.')),
        h('div.tw-sec.ember', {}, h('h3', {}, '게시판 의뢰', h('span.tw-count', {}, `${bl.length}개`)),
          bl.length ? bl.map((D) => h('div.tw-card.ember', {}, h('div.nm', {}, D.title, D.progress ? h('span.tw-chip', {}, D.progress) : null), h('div.tw-sub', {}, D.text), h('div.tw-desc', {}, `보상: ${D.reward}`)))
            : h('div.tw-empty', {}, '받은 의뢰가 없다. 마을 게시판에서 받는다.')),
      ];
    }
    const body = h('div.tw-body', {},
      ...(openSecs || [
        h('div.tw-sec', {}, h('h3', {}, '이야기'), rows.length ? rows.map((r) => h('div.tw-card.tw-quest', {}, h('div.nm', {}, r.title), r.text ? h('div.tw-sub', {}, r.text) : null)) : h('div.tw-empty', {}, '진행 중인 일이 없다.')),
        h('div.tw-sec.sys', {}, h('h3', {}, '[안내] 필수 할당'), quotaCard)]),
      jobSec, ksSec, dexSec);
    const el = h('div.panel.tw.tw-journal', {}, head('의뢰서', '', ref), body, h('div.tw-foot', {}, h('span', {}, h('span.key', {}, this._k('journal')), ' 닫기')));
    this._journal = { el };
    ref.close = this._open(el, { keys: true, onClose: () => { this._journal = null; } });
    this._journal.close = ref.close;
  },

  /** 지금 묶인 첫 키의 이름. 화면에 적는 키는 이것을 거친다(설정에서 바꾸면 따라간다). */
  _k(action) { return keyLabel(this.game.input?.bindings?.[action]?.[0]); },
  /** 퀵아이템 칸을 고르는 키: 이어진 숫자면 '1~4', 아니면 하나씩 */
  _quickKeys() {
    const ks = [1, 2, 3, 4].map((i) => this._k('hotbar' + i));
    return ks.every((k, i) => /^\d$/.test(k) && +k === +ks[0] + i) ? `${ks[0]}~${ks[3]}` : ks.filter((k) => k !== '없음').join(' · ') || '없음';
  },

  // ------------------------------------------------------------------ book
  openBook(tab = 'status') {
    const game = this.game;
    if (isOpen(game) && STORY_TABS.includes(tab)) tab = 'status';
    if (this._book) { this._setBookTab(tab); return; }
    const ref = {};
    const tabs = h('div.tw-tabs');
    for (const [k, label] of bookTabs(game)) tabs.appendChild(h('button.tw-tab', { 'data-k': k, onclick: () => { sfx(game, 'ui'); this._setBookTab(k); } }, label));
    const body = h('div.tw-body');
    const el = h('div.panel.tw.tw-book', {}, head('탭 책', '', ref), tabs, body,
      h('div.tw-foot', {}, h('span', {}, h('span.key', {}, 'Q'), h('span.key', {}, 'E'), ' 넘기기'), h('span', {}, h('span.key', {}, this._k('inventory')), ' 상태'), h('span', {}, h('span.key', {}, this._k('map')), ' 지도'), h('span', {}, h('span.key', {}, 'Esc'), ' 닫기')));
    this._book = { el, tabs, body, tab, close: null };
    ref.close = this._open(el, { onClose: () => { this._book = null; this._mapView = null; } });
    this._book.close = ref.close;
    this._setBookTab(tab, true);
  },
  _setBookTab(tab, first = false) {
    const b = this._book;
    if (!b) return;
    if (isOpen(this.game) && STORY_TABS.includes(tab)) tab = 'status';
    if (b.tab === tab && !first) return;
    b.tab = tab;
    for (const t of b.tabs.children) t.classList.toggle('on', t.getAttribute('data-k') === tab);
    this._renderBookTab();
  },
  _renderBookTab() {
    const b = this._book; if (!b) return;
    const body = b.body;
    body.innerHTML = '';
    this._mapView = null;
    body.className = 'tw-body tab-' + b.tab;
    const r = {
      status: () => this._renderStatus(body), gear: () => this._renderGear(body), skills: () => this._renderSkills(body),
      contracts: () => this._renderContracts(body), echo: () => this._renderEcho(body), rank: () => this._renderRank(body),
      achieve: () => this._renderAchieve(body), map: () => this._renderMap(body),
    }[b.tab];
    try { r?.(); } catch (e) { console.error('[screens tab]', b.tab, e); body.appendChild(h('div.tw-empty', {}, '[열람 권한 없음]')); }
  },

  // ---- 상태
  _renderStatus(body) {
    const game = this.game;
    const sui = game.sys.systemUI;
    const wrap = h('div.tw-status');
    if (sui?.buildStatusWindow) wrap.appendChild(sui.buildStatusWindow().el);
    else wrap.appendChild(h('div.mr-status', {}, isOpen(game) ? '상태 정보를 불러오는 중이다.' : '[안내] 상태 정보를 불러오는 중입니다.'));
    const st = game.state, pts = st.stats?.pts || 0;
    const stats = game.sys.stats;
    if (pts > 0 && stats?.allocate) {
      const names = [['str', '근력'], ['dex', '민첩'], ['vit', '지구'], ['sen', '감응'], ['wil', '의지']];
      wrap.appendChild(h('div.tw-alloc', {}, h('span.tw-sub', {}, `잔여 포인트 ${pts}`),
        ...names.map(([k, n]) => h('button.btn.sys.sm', { onclick: () => { stats.allocate(k); this._renderBookTab(); } }, `${n} +1`))));
    }
    body.appendChild(wrap);
    // 낱말 풀이: 이야기 속 이름이 무엇을 뜻하는지 한 줄씩
    const open = isOpen(game);
    if (open) body.appendChild(h('div.tw-sec.tw-gloss', {}, h('h3', {}, '낱말 풀이'),
      h('div.tw-sub', {}, '레벨 = 쉼터에서 경험치를 써서 올린다. 레벨마다 능력치 1점, 3레벨마다 특기 하나 · 경험치 = 적을 쓰러뜨리고 장소를 끝내면 얻는다. 죽으면 그 자리에 남고, 돌아가면 되찾는다 · 은화 = 상점, 대장간, 흉터 치유, 계약 교체, 능력치 다시 나누기에 쓴다. 죽어도 잃지 않는다'),
      h('div.tw-sub', {}, '쉼터 = 흰 등과 화덕(쉬고, 저장하고, 레벨을 올린다). 화덕에서는 능력치도 다시 나눌 수 있다 · 과심석 = 무기 강화 재료 · 재얼음 = 강화와 숫돌에 쓰는 고원의 얼음')));
    else body.appendChild(h('div.tw-sec.tw-gloss', {}, h('h3', {}, '낱말 풀이'),
      h('div.tw-sub', {}, '숙성 = 레벨 업 · 진액 = 경험치(죽으면 그 자리에 남는다) · 당도 = 100이 되면 수확당하는 수치 · 쉼터 = 흰 등과 화덕(쉬고, 저장하고, 숙성한다)'),
      h('div.tw-sub', {}, '작황 시계 = 죽을수록 세상이 험해지는 눈금 · 기시감 = 한 번 죽은 공격이 다시 올 때 미리 보이는 흐린 그림자 · 과심석 = 무기 강화 재료 · 재얼음 = 강화와 숫돌에 쓰는 고원의 얼음')));
    // 특기: 숙성 3단계마다 셋 중 하나
    let perks = null, pend = 0, nextPerk = 0;
    try { perks = stats?.perks?.() || null; pend = stats?.perkPending?.() | 0; nextPerk = stats?.nextPerkLevel?.() | 0; } catch (_) { perks = null; }
    if (perks) {
      body.appendChild(h('div.tw-sec.tw-perks', {}, h('h3', {}, '특기', h('span.tw-count', {}, `${perks.length}개`)),
        pend > 0 && stats.openPerkChoice ? h('div.tw-alloc', {}, h('span.tw-sub', {}, `고르지 않은 특기 ${pend}개`),
          h('button.btn.sys.sm', { onclick: () => { stats.openPerkChoice({ onClose: () => this._renderBookTab() }); } }, '특기 고르기')) : null,
        perks.length ? h('div.tw-grid2', {}, ...perks.map((p) => h('div.tw-card.on', {}, h('div.nm', {}, p.name), h('div.tw-sub', {}, p.text))))
          : h('div.tw-sub', {}, '아직 고른 특기가 없다.'),
        nextPerk ? h('div.tw-fine', {}, open ? `3레벨마다 셋 중 하나를 고른다. 다음 특기: 레벨 ${nextPerk}.` : `숙성 3단계마다 셋 중 하나를 고른다. 다음 특기: 숙성 ${nextPerk}.`) : null));
    }
    // 특성(§10.6): stats.traits() → [{id, name, text, cond, owned, equipped}], 장착 3칸
    let traits = null;
    try { traits = stats?.traits?.() || null; } catch (_) { traits = null; }
    const owned = (traits || []).filter((t) => t.owned);
    if (owned.length) {
      const eqN = owned.filter((t) => t.equipped).length;
      body.appendChild(h('div.tw-sec', {}, h('h3', {}, '특성', h('span.tw-count', {}, `장착 ${eqN} / 3`)),
        h('div.tw-grid2', {}, ...owned.map((t) => h('div.tw-card' + (t.equipped ? '.on' : '.dim'), {},
          h('div.nm', {}, t.name || t.id, t.equipped ? h('span.tw-chip', {}, '장착') : null),
          h('div.tw-sub', {}, open ? String(t.text || t.desc || '').replace(/진액/g, '경험치') : t.text || t.desc || ''),
          t.equipped
            ? (stats.unequipTrait ? h('button.btn.sm.ghost', { onclick: () => { stats.unequipTrait(t.id); this._renderBookTab(); } }, '빼기') : null)
            : (stats.equipTrait ? h('button.btn.sm', { disabled: eqN >= 3, onclick: () => { if (!stats.equipTrait(t.id)) this._msg('특성 칸이 가득 찼다.'); this._renderBookTab(); } }, '장착') : null))))));
    }
  },

  // ---- 장비
  _renderGear(body) {
    const game = this.game, st = game.state;
    const items = game.sys.items;
    const gear = st.gear || { weapons: [], main: 0, armor: {}, charms: [] };
    // 자유 탐험: 책을 펴 둔 동안에는 능력치가 다시 셈해지지 않는다. 방금 갈아 낀 것까지 반영해야 무기 줄의 공격력과 비교 줄이 같은 수에서 시작한다.
    if (isOpen(game)) { try { game.sys.stats?._recompute?.(game); } catch (_) { /* 능력치 없이도 목록은 그린다 */ } }
    const A5 = { ARMOR: ITEMDATA.ARMOR || {}, LAMPS: ITEMDATA.LAMPS || {}, CHARMS: ITEMDATA.CHARMS || {} };
    const nameOf = (id, table, key) => { if (!id) return ''; if (key === 'CHARMS' && isOpen(game) && A5.CHARMS[id]) return plain(game, ITEMDATA.charmName(id, true)); const d = A5[key]?.[id]; return plain(game, d?.name || table[id]?.name || (typeof table[id] === 'string' ? table[id] : '') || id); };
    const wsec = h('div.tw-sec', {}, h('h3', {}, '무기', h('span.tw-count', {}, h('span.key', {}, this._k('swap')), ' 교체')));
    const wgrid = h('div.tw-grid2');
    let wl = null;
    try { wl = items?.weapons?.() || null; } catch (_) { wl = null; }
    gear.weapons.forEach((w, i) => {
      const W = WEAPONS[w.id] || {};
      const info = wl?.[i];
      const ap = info?.ap ?? weaponAPFallback(w.id, w.lv || 0, !!w.settled);
      const req = Object.entries(W.req || {}).map(([k, v]) => `${{ str: '근', dex: '민', vit: '지', sen: '감', wil: '의' }[k]} ${v}`).join(', ');
      wgrid.appendChild(h('div.tw-card.tw-weapon' + (i === gear.main ? '.on' : ''), {},
        h('div.nm', {}, info?.name || ((w.settled ? '정산된 ' : '') + (W.name || w.id) + (w.lv ? ` +${w.lv}` : '')), info && info.reqMet === false ? h('span.tw-chip.bad', {}, '요구 미달') : null, info?.alt ? h('span.tw-chip', {}, `${this._k('swap')} 교체 대상`) : null),
        h('div.tw-sub', {}, `${isOpen(game) ? '공격력' : 'AP'} ${Math.round(ap)} · 무게 ${W.weight ?? '—'}${req ? ` · 요구 ${req}` : ''}`),
        W.desc ? h('div.tw-desc', {}, W.desc + (w.settled ? ' 반품 불가.' : '')) : null,
        i === gear.main ? null : this._deltaRow({ main: i }, '쥐면', '쥐어도 수치는 그대로다.'),
        i === gear.main ? h('span.tw-chip', {}, '손에 쥠') : h('button.btn.sm', { onclick: () => {
          if (items?.setMain) items.setMain(i); else { gear.main = i; game.events.emit('gear:change', { main: i }); }
          this._renderBookTab();
        } }, '쥐기')));
    });
    if (!gear.weapons.length) wgrid.appendChild(h('div.tw-empty', {}, '빈손.'));
    wsec.appendChild(wgrid);
    // 방어구
    const owned = gear.owned?.armor || [gear.armor?.head, gear.armor?.body].filter(Boolean);
    const asec = h('div.tw-sec', {}, h('h3', {}, '방어구'));
    let def = null;
    try { def = items?.defense?.(); } catch (_) { def = null; }
    for (const [slot, label] of [['head', '머리'], ['body', '몸']]) {
      const cur = gear.armor?.[slot];
      const row = h('div.tw-row', {}, h('span.lbl', {}, label), h('span.val', {}, nameOf(cur, ARMOR, 'ARMOR') || '없음'));
      const opts = [...new Set(owned)].filter((id) => id !== cur);
      const btnOf = (id) => h('button.btn.sm.ghost', { onclick: () => { this._equipArmor(slot, id); this._renderBookTab(); } }, nameOf(id, ARMOR, 'ARMOR'));
      asec.appendChild(row);
      // 자유 탐험: 갈아입으면 무엇이 달라지는지 단추 밑에 적는다
      for (const id of opts) { if (isOpen(game)) asec.appendChild(h('div.tw-row.opt', {}, btnOf(id), this._deltaRow({ armor: { [slot]: id } }, '', '수치는 그대로다.'))); else row.appendChild(btnOf(id)); }
    }
    asec.appendChild(h('div.tw-row', {}, h('span.lbl', {}, '등불'), h('span.val', {}, nameOf(gear.armor?.lamp, LAMPS, 'LAMPS') || '없음')));
    // 등불 바꾸기(자유 탐험). 화 번호 조건은 items.equipArmor가 이야기 모드에서만 본다.
    if (isOpen(game)) for (const id of (gear.owned?.lamps || []).filter((x) => x !== gear.armor?.lamp && A5.LAMPS[x])) {
      asec.appendChild(h('div.tw-row.opt', {}, h('button.btn.sm.ghost', { onclick: () => { this._equipArmor('lamp', id); this._renderBookTab(); } }, nameOf(id, LAMPS, 'LAMPS')), h('div.tw-sub', {}, plain(game, A5.LAMPS[id].desc || ''))));
    }
    // 자유 탐험: 위의 비교(방어 12 → 16)와 같은 전체 방어를 적는다. 이야기 모드는 방어구 몫만(예전 그대로).
    const defAll = isOpen(game) ? Math.round(game.sys.items?.previewGear?.({})?.now?.defense ?? def ?? 0) : null;
    if (defAll != null && defAll !== Math.round(def ?? defAll)) asec.appendChild(h('div.tw-sub', {}, `방어 ${defAll} (방어구 ${Math.round(def)})`));
    else if (def != null) asec.appendChild(h('div.tw-sub', {}, `방어 ${Math.round(def)}`));
    { const wr = this._weightRow(); if (wr) asec.appendChild(wr); }
    // 부적: 등급 색, 효과와 대가, 세트 효과. 칸 수가 적으니 무엇을 낄지가 선택이다.
    const TIER = { common: '일반', rare: '희귀', epic: '영웅', legend: '전설' };
    const tierOf = (id) => A5.CHARMS[id]?.tier || 'common';
    const rankOf = (id) => { try { return items?.charmRank?.(id) || 1; } catch (_) { return 1; } };
    const lineOf = (id) => plain(game, (ITEMDATA.charmLine ? ITEMDATA.charmLine(id, rankOf(id)) : '') || A5.CHARMS[id]?.text || CHARMS[id]?.desc || '');
    // 단계 표시: ◆◆◇ + 다음 단계까지 조각 수 + 다음 단계에 붙는 것
    const rankRow = (id) => {
      let info = null;
      try { info = items?.charmInfo?.(id) || null; } catch (_) { info = null; }
      if (!info || !info.rankable) return null;
      const pips = '◆'.repeat(info.rank) + '◇'.repeat(3 - info.rank);
      return h('div.tw-rank', {}, h('span.pips', {}, pips), h('span', {}, ` ${info.rank}단계`),
        info.next ? h('span.tw-sub', {}, ` · 조각 ${info.next.have} / ${info.next.need}`) : h('span.tw-sub', {}, ' · 끝까지 올렸다'),
        info.next && info.nextLine ? h('div.tw-sub.next', {}, `${info.rank + 1}단계: ${info.nextLine}`) : null);
    };
    const csec = h('div.tw-sec', {}, h('h3', {}, '부적', h('span.tw-count', {}, `${(gear.charms || []).filter(Boolean).length} / ${(gear.charms || []).length}칸`)));
    const ownedCharms = gear.owned?.charms || [];
    const cgrid = h('div.tw-charms');
    (gear.charms || []).forEach((cid, i) => {
      const c = A5.CHARMS[cid] || CHARMS[cid];
      const mal = c?.maleum || c?.origin === 'maleum';
      cgrid.appendChild(h('div.tw-card.tw-charm' + (mal ? '.maleum' : '') + (cid ? '.lt-' + tierOf(cid) : '.empty'), {},
        h('div.nm', {}, cid ? nameOf(cid, CHARMS, 'CHARMS') : '빈 칸', cid ? h('span.tw-chip.lt', {}, TIER[tierOf(cid)]) : null), c ? h('div.tw-sub', {}, lineOf(cid)) : null,
        cid ? rankRow(cid) : null,
        cid ? h('button.btn.sm.ghost', { onclick: () => { this._equipCharm(i, null); this._renderBookTab(); } }, '빼기') : null));
    });
    csec.appendChild(cgrid);
    // 세트 효과
    const sets = ITEMDATA.CHARM_SETS || [];
    const eq = (gear.charms || []).filter(Boolean);
    const setRows = sets.filter((S) => S.parts.some((id) => ownedCharms.includes(id))).map((S) => {
      const on = S.parts.every((id) => eq.includes(id));
      return h('div.tw-row.tw-set' + (on ? '.on' : ''), {}, h('span.lbl', {}, '세트 효과'), h('span.val', {}, `${plain(game, S.name)} — ${S.parts.map((id) => (ownedCharms.includes(id) ? nameOf(id, CHARMS, 'CHARMS') : '알 수 없는 부적')).join(' + ')}`),
        h('span.tw-sub', {}, on ? `${S.text} (발동 중)` : S.text));
    });
    for (const r of setRows) csec.appendChild(r);
    const free = ownedCharms.filter((id) => !(gear.charms || []).includes(id));
    if (free.length) {
      const order = { legend: 0, epic: 1, rare: 2, common: 3 };
      free.sort((a, b) => (order[tierOf(a)] ?? 9) - (order[tierOf(b)] ?? 9));
      csec.appendChild(h('div.tw-sub', {}, `소지 ${free.length}개 — 눌러서 빈 칸에 낀다. 같은 부적이 또 나오면 조각이 되고, 조각 3개에 2단계, 6개를 더 모으면 3단계(새 규칙)가 된다.`));
      const fgrid = h('div.tw-charms.owned');
      for (const id of free) fgrid.appendChild(h('button.tw-card.tw-charm.pick.lt-' + tierOf(id) + ((A5.CHARMS[id]?.origin === 'maleum' || CHARMS[id]?.maleum) ? '.maleum' : ''), { onclick: () => {
        const slot = (gear.charms || []).indexOf(null);
        if (slot < 0) { this._msg('빈 부적 칸이 없다. 먼저 하나를 뺀다.'); return; }
        this._equipCharm(slot, id); this._renderBookTab();
      } }, h('div.nm', {}, nameOf(id, CHARMS, 'CHARMS'), h('span.tw-chip.lt', {}, TIER[tierOf(id)])), h('div.tw-sub', {}, lineOf(id)), rankRow(id),
      (gear.charms || []).includes(null) ? this._deltaRow({ charm: { slot: gear.charms.indexOf(null), id } }, '끼면') : null));
      csec.appendChild(fgrid);
    }
    // 소지품
    const it = st.items || {};
    const isec = h('div.tw-sec', {}, h('h3', {}, '소지품'),
      h('div.tw-wallet', {},
        ...[['소금물 병', `${it.flask ?? 0} / ${it.flaskMax ?? 3}`], ['병 조각', it.flaskShards || 0], ['회복 앰플', it.ampoule || 0], ['등불 기름', Math.round(it.oil ?? 0)],
          ['소금 한 줌', it.saltPinch || 0], ['불씨 단지', it.emberPot || 0], [isOpen(game) ? '경험치' : '진액', Math.round(st.essence || 0)], [isOpen(game) ? '은화' : '소금', Math.round(st.salt || 0)],
          ['약초 달인 물', it.tonic || 0], ['재얼음 숫돌', it.whetstone || 0],
          ['고철', it.scrap || 0], ['재얼음', it.iceShard || 0], ['약초', it.herb || 0], ['과심석', it.coreStone || 0], [isOpen(game) ? '경험치 덩이' : '진액 덩이', it.essenceLump || 0], [isOpen(game) ? '빛바랜 조각' : '잔향 조각', it.echoShard || 0]]
          .filter(([k]) => !(isOpen(game) && (k === '빛바랜 조각' || k === '회복 앰플') && !(k === '회복 앰플' ? it.ampoule : it.echoShard)))
          .map(([k, v]) => h('div.tw-stat', {}, h('span', {}, k), h('b', {}, num(v))))));
    // 퀵아이템 칸(쓰는 키와 고르는 키는 설정을 따른다): 눌러서 가진 것 중 다음 것으로 바꾼다
    if (items?.cycleQuick && Array.isArray(gear.quick)) {
      const use = this._k('useItem'), pick = this._quickKeys();
      const qrow = h('div.tw-row', {}, h('span.lbl', {}, '퀵아이템'));
      gear.quick.forEach((qid, i) => qrow.appendChild(h('button.btn.sm' + (i === gear.quickIdx ? '' : '.ghost'), { onclick: () => { items.cycleQuick(i); this._renderBookTab(); } },
        `${i + 1} · ${plain(game, ITEMDATA.CONSUMABLES?.[qid]?.name || qid)} ${it[qid] || 0}`)));
      isec.appendChild(qrow);
      isec.appendChild(h('div.tw-sub', {}, `칸을 누르면 가진 것 중 다음 것으로 바뀐다. ${use}${toRo(use)} 쓰고 ${pick}${toRo(pick)} 고른다.`));
    }
    // 사냥 기록: 적마다 처치 수, 나오는 부적, 확정 보상까지 남은 처치 수
    let hunt = null;
    try { hunt = game.sys.loot?.bestiary?.() || null; } catch (_) { hunt = null; }
    let hsec = null;
    if (hunt && hunt.length) {
      const seenN = hunt.filter((x) => x.seen).length;
      hsec = h('div.tw-sec', {}, h('h3', {}, '사냥 기록', h('span.tw-count', {}, `${seenN} / ${hunt.length}`)),
        h('div.tw-sub', {}, '희귀 이상은 정예, 마무리 일격 처치, 연속 타격 5회 이상에서 더 잘 나온다. 오래 빈손이면 다음 희귀가 확정된다. 정예는 그 적 부적의 조각 하나를 반드시 준다.'),
        h('div.tw-grid2', {}, ...hunt.map((x) => {
          const left = x.milestone > 0 ? Math.max(0, x.milestone - x.kills) : 0;
          const pending = x.charms.some((c) => !c.owned && A5.CHARMS[c.id]?.origin === 'drop');
          return h('div.tw-card.tw-hunt' + (x.seen ? '' : '.locked'), {},
            h('div.nm', {}, x.name, x.seen && x.kills >= 0 ? h('span.tw-chip', {}, `처치 ${x.kills}`) : null),
            ...x.charms.map((c) => h('div.tw-sub.lt-' + c.tier, {}, h('span.tw-chip.lt', {}, TIER[c.tier]),
              ` ${c.name}${c.owned ? ` — ${c.rankable ? `${c.rank}단계` : '획득'}` : ''}${c.rankable && c.next && (c.owned || c.shards > 0) ? ` · 조각 ${c.next.have} / ${c.next.need}` : ''}`)),
            x.affix ? h('div.tw-sub', {}, '이 특성을 단 정예에게서만 나온다.') : null,
            x.core ? h('div.tw-sub', {}, `과심석 ${x.core}`) : null,
            x.seen && pending && x.milestone > 0 ? h('div.tw-sub', {}, left > 0 ? `${left}회 더 처치하면 부적 확정` : '다음 처치에 부적 확정') : null);
        })));
    }
    body.append(wsec, asec, csec, isec);
    if (hsec) body.append(hsec);
  },
  _equipArmor(slot, id) {
    const game = this.game;
    if (game.sys.items?.equipArmor) { game.sys.items.equipArmor(slot, id); return; }
    game.state.gear.armor[slot] = id;
    game.events.emit('gear:change', { slot, id });
  },
  _equipCharm(i, id) {
    const game = this.game;
    if (game.sys.items?.equipCharm) { game.sys.items.equipCharm(i, id); return; }
    game.state.gear.charms[i] = id;
    game.events.emit('gear:change', { charm: i, id });
  },

  // ---- 기술
  _renderSkills(body) {
    const game = this.game, st = game.state;
    const mastery = st.skills?.mastery || {};
    const lvOf = (id) => { let v = null; try { v = game.sys.stats?.masteryLevel?.(id); } catch (_) { v = null; } if (v != null) return v; const m = mastery[id]; return typeof m === 'number' ? m : m?.lv || 0; };
    const col = (title, cls, rows) => h('div.tw-sec.tw-lineage' + cls, {}, h('h3', {}, title), ...rows);
    let ml = null;
    try { ml = game.sys.maleumSkills?.list?.() || null; } catch (_) { ml = null; }
    if (!ml) ml = Object.entries(MALEUM_SKILLS).map(([id, d]) => ({ id, name: d.name, text: `${d.desc} ${d.cost}.`, cd: d.cd, owned: (st.skills?.maleum || []).includes(id), mastery: lvOf('m:' + id) }));
    const malRows = ml.map((d) => h('div.tw-card.sys' + (d.owned ? '' : '.locked'), {},
      h('div.nm', {}, d.owned ? d.name : '[미하사]', d.owned ? h('span.tw-chip.sys', {}, `숙련 ${d.mastery || 0}`) : null, d.equipped ? h('span.tw-chip.sys', {}, this._k('skillM')) : null),
      h('div.tw-sub', {}, d.owned ? `${d.text || d.desc || ''}${d.sugar ? ` 당도 +${d.sugar}.` : ''} 재사용 ${d.cd}초.` : `쉼터(흰 등)에서 숙성 ${d.level || '3·6·10·14'}에 하사.`),
      d.owned && !d.equipped && game.sys.maleumSkills?.equip ? h('button.btn.sys.sm', { onclick: () => { game.sys.maleumSkills.equip(d.id); this._renderBookTab(); } }, `${this._k('skillM')}에 두기`) : null));
    const cl = this._contractList();
    const slots = st.contracts?.slots || [null, null];
    const SK = [this._k('skill1'), this._k('skill2')];
    const conRows = [0, 1].map((i) => {
      const g = cl.find((c) => c.id === slots[i]);
      return h('div.tw-card' + (g ? '' : '.locked'), {}, h('div.nm', {}, g ? `${SK[i]} · ${g.skill}` : `${SK[i]} · 빈 슬롯`, g ? h('span.tw-chip', {}, `숙련 ${lvOf('c:' + g.id)}`) : null),
        h('div.tw-sub', {}, g ? g.skillText : '죽은 신의 잔해와 계약하면 채워진다.'));
    });
    const nat = st.skills?.native || [];
    const openMode = isOpen(game);
    // 자유 탐험: 신뢰·동료 조건은 없다. 레벨로 익히는 기술만 보인다(조건도 레벨로 적는다).
    const natRows = Object.entries(NATIVE_SKILLS).filter(([, d]) => !openMode || d.openLevel).map(([id, d]) => {
      if (openMode) { const ok = (st.ripen || 1) >= d.openLevel; return h('div.tw-card.ember' + (ok ? '' : '.locked'), {}, h('div.nm', {}, d.name), h('div.tw-sub', {}, ok ? d.desc : `조건: 레벨 ${d.openLevel}`)); }
      let trustHas = false;
      try { trustHas = !!(d.flag && game.sys.trust?.has?.(d.flag)); } catch (_) { trustHas = false; }
      const comp = game.sys.companions;
      let compHas = false;
      try { compHas = !!(d.companion && (comp?.has?.(d.companion) || comp?.isWith?.(d.companion))); } catch (_) { compHas = false; }
      const has = nat.includes(id) || trustHas || (d.flag && !!st.flags['trust.' + d.flag]) || compHas || (d.companion && Array.isArray(st.companions) && st.companions.some((c) => (c?.id || c) === d.companion));
      return h('div.tw-card.ember' + (has ? '' : '.locked'), {}, h('div.nm', {}, d.name), h('div.tw-sub', {}, has ? d.desc : `조건: ${d.need}`));
    });
    // 자유 탐험: 마름 스킬은 얻을 길이 없으니 칸을 보이지 않는다.
    body.appendChild(h('div.tw-cols3', {},
      isOpen(game) ? null : col(`마름 스킬 · ${this._k('skillM')}`, '.sys', malRows),
      col(`계약 스킬 · ${SK[0]} / ${SK[1]}`, '', conRows),
      col(isOpen(game) ? '마을 기술' : '원주민 기술', '.ember', natRows)));
    body.appendChild(h('div.tw-fine', {}, '숙련은 사용 15 / 40 / 80 / 130 / 200회마다 오른다. 숙련 1당 위력 +5%, 후딜 +3%, 흉터 1개.'));
  },

  /** contracts.list()가 있으면 그것을, 없으면 GODS 표로 같은 모양을 만든다. */
  _contractList() {
    const game = this.game, C = game.state.contracts || { slots: [], broken: {}, curses: [] };
    let list = null;
    try { list = game.sys.contracts?.list?.() || null; } catch (_) { list = null; }
    if (list) return list;
    return Object.entries(GODS).map(([id, g]) => ({ id, name: g.name, title: g.title, skill: g.skill, skillText: g.desc, taboo: g.taboo, curse: g.curse, slot: (C.slots || []).indexOf(id), signed: (C.slots || []).includes(id), broken: !!C.broken?.[id], cursed: (C.curses || []).includes(id), cd: 0, second: id === 'jamgim' || id === 'beongeori' }));
  },

  // ---- 계약
  _renderContracts(body) {
    const game = this.game, st = game.state;
    const C = st.contracts || { slots: [], open: 1 };
    const list = this._contractList();
    const open = C.open ?? 1;
    const SK = [this._k('skill1'), this._k('skill2')];
    const sec = h('div.tw-sec', {}, h('h3', {}, '현재 계약', h('span.tw-count', {}, `${(C.slots || []).filter(Boolean).length} / ${open}`)));
    for (let i = 0; i < 2; i++) {
      const g = list.find((c) => c.id === (C.slots || [])[i]);
      sec.appendChild(g ? h('div.tw-card.tw-contract', {},
        h('div.nm', {}, `${g.title} '${g.name}'`, h('span.tw-chip', {}, SK[i])),
        h('div.tw-row', {}, h('span.lbl', {}, '스킬'), h('span.val', {}, `${g.skill}. ${g.skillText || ''}`)),
        h('div.tw-row.taboo', {}, h('span.lbl', {}, '금기'), h('span.val', {}, g.taboo)),
        h('div.tw-row', {}, h('span.lbl', {}, '파기 시'), h('span.val', {}, g.curse)),
        g.cd > 0.05 ? h('div.tw-sub', {}, `재사용 대기 ${Math.ceil(g.cd)}초`) : null,
        g.graceUsed ? h('div.tw-sub', {}, '의지 유예: 사용함') : null)
        : h('div.tw-card.locked', {}, h('div.nm', {}, `${SK[i]} · ${i < open ? '빈 슬롯' : '닫힌 슬롯'}`), h('div.tw-sub', {}, isOpen(game) ? (i < open ? '사당에서 죽은 신과 계약을 맺는다.' : `레벨 ${OPEN_SLOT2_LEVEL}에 두 번째 슬롯이 열린다.`) : i === 0 ? '3화에 첫 계약.' : '5화에 두 번째 슬롯이 열린다.')));
    }
    const broken = list.filter((c) => c.broken || c.cursed);
    const sec2 = h('div.tw-sec', {}, h('h3', {}, '파기와 저주'),
      broken.length ? broken.map((c) => h('div.tw-row.bad', {}, h('span.lbl', {}, c.name), h('span.val', {}, c.cursed ? `저주: ${c.curse}` : '파기'), isOpen(game) && c.healRests > 0 ? h('span.tw-chip', {}, `쉼터에서 ${c.healRests}번 더 쉬면 풀린다`) : null)) : h('div.tw-empty', {}, '파기한 계약 없음.'),
      h('div.tw-fine', {}, isOpen(game) ? `계약 교체는 쉼터에서 은화 ${OPEN_SWAP_COIN}. 빈 칸에 맺는 것은 값이 없다. 깨진 계약의 저주는 쉼터에서 2번 쉬면 풀리고, 그 뒤에는 다시 맺을 수 있다.` : '계약 교체는 쉼터(흰 등)에서 진액 200. 저주는 불지기 재희의 의식으로만 풀린다.'));
    const known = list.filter((c) => !c.signed && !c.second);
    const sec3 = h('div.tw-sec', {}, h('h3', {}, '알려진 잔해'),
      h('div.tw-grid2', {}, ...known.map((g) => h('div.tw-card.dim', {}, h('div.nm', {}, `${g.title} '${g.name}'`), h('div.tw-sub', {}, `${g.skill} · 금기: ${g.taboo}`)))));
    body.append(sec, sec2, sec3);
  },

  // ---- 잔향첩
  _memories() {
    const game = this.game, st = game.state;
    let list = null;
    try { list = game.sys.stats?.memories?.() || null; } catch (_) { list = null; }
    if (!list) {
      list = Object.entries(st.memories || {}).map(([id, status]) => ({ id, label: id, kind: id.startsWith('name') ? 'name' : 'person', status }));
      if (!list.length) {
        const o = ORIGINS.find((x) => x.id === st.origin?.job) || ORIGINS[0];
        list = [...(st.origin?.nameLetters || []).map((ch, i) => ({ id: `name.${i}`, label: `이름 '${ch}'`, kind: 'name', status: 'kept' })), ...o.memories.map((m, i) => ({ id: `origin.${i}`, label: m, kind: 'origin', status: 'kept' }))];
      }
    }
    return list.map((m) => ({ id: m.id, name: m.label || m.name || m.id, kind: m.kind || 'person', kindLabel: m.kindLabel || MEM_KIND[m.kind] || m.kind, status: m.status || st.memories?.[m.id] || 'kept', fav: m.fav ?? st.memFav === m.id, desc: m.flavor || m.desc || '' }));
  },
  _renderEcho(body) {
    const game = this.game, st = game.state;
    const list = this._memories();
    const burned = list.filter((m) => m.status === 'burned').length;
    const grid = h('div.tw-echo');
    for (let i = 0; i < 24; i++) {
      const m = list[i];
      if (!m) { grid.appendChild(h('div.tw-mem.void', {}, '')); continue; }
      const fav = m.fav;
      const cell = h('button.tw-mem.' + m.status + (fav ? '.fav' : ''), {
        title: m.status === 'burned' ? '' : (m.desc ? `${m.desc} — ` : '') + '즐겨찾기 지정(고지서 자동 징수 대상)',
        onclick: () => {
          if (m.status === 'burned') return;
          if (!fav && game.sys.stats?.setFavorite) game.sys.stats.setFavorite(m.id); else st.memFav = fav ? null : m.id;
          this._renderBookTab();
        },
      }, h('div.k', {}, m.kindLabel), h('div.nm', {}, m.status === 'burned' ? '' : m.name), m.status === 'burned' ? h('div.ink') : null, fav ? h('div.star', {}, '◆') : null);
      grid.appendChild(cell);
    }
    body.append(
      h('div.tw-sec', {}, h('h3', {}, '잔향첩', h('span.tw-count', {}, `남은 기억 ${list.length - burned} / ${list.length}`)), grid),
      h('div.tw-fine', {}, '태운 칸은 먹칠된다. ◆ 표시는 즐겨찾기 지정이다. 이름 글자는 되찾을 수 없다.'));
  },

  // ---- 작황표
  _renderRank(body) {
    const game = this.game;
    const R = game.sys.ranking;
    if (!R?.table || !R.revealed?.()) {
      body.appendChild(h('div.tw-sys-empty', {}, '[열람 권한 없음]', h('div.tw-sub', {}, '작황표는 선별 통과 후 공개됩니다.')));
      return;
    }
    const rows = R.table();
    const tbl = h('div.tw-rank');
    tbl.appendChild(h('div.tw-rank-row.head', {}, h('span', {}, '순위'), h('span', {}, '낙과'), h('span', {}, '점수'), h('span', {}, '비고')));
    for (const r of rows) {
      tbl.appendChild(h('div.tw-rank-row' + (r.self ? '.self' : '') + (r.ghost ? '.ghost' : '') + (r.harvested ? '.harvested' : ''), {},
        h('span', {}, r.harvested ? '—' : String(r.rank)), h('span', {}, r.name), h('span', {}, r.harvested ? '—' : String(r.score)), h('span', {}, r.note || '')));
    }
    body.append(h('div.tw-sec.sys', {}, h('h3', {}, R.title?.() || '작황표'), tbl,
      h('div.tw-fine', {}, '점수 = 당도 × 10 + 숙성 × 25 + 대형 개체 처리 × 100.'),
      h('div.tw-row', {},
        h('button.btn.sm.ghost', { onclick: async () => { const code = await game.sys.codes?.makeGhostCode?.(); if (!code) return; const ok = await copyText(code); this._msg(ok ? '유령 순위 코드를 복사했다.' : '복사가 막혔다.'); if (!ok) game.sys.codes?.showCode?.(code, '유령 순위 코드'); } }, '내 기록 코드 발급'),
        h('button.btn.sm.ghost', { onclick: () => game.sys.codes?.open?.() }, '코드 넣기'))));
  },

  // ---- 수확 실적
  _renderAchieve(body) {
    const game = this.game;
    const sui = game.sys.systemUI;
    const col = game.sys.collect;
    // 실적의 주인은 collect다(조건·수령·거부). collect가 없으면 systemUI 흐름으로 대신한다.
    let list = null;
    try { list = (typeof col?.achievements === 'function' ? col.achievements() : null) || sui?.achievements?.() || []; } catch (_) { list = sui?.achievements?.() || []; }
    const claim = (id) => { if (typeof col?.claim === 'function') col.claim(id); else sui?.claimAchieve?.(id); };
    const refuse = (id) => { if (typeof col?.refuse === 'function') col.refuse(id); else sui?.refuseAchieve?.(id); };
    const st = game.state.sys || {};
    const done = list.filter((a) => a.status === 'claimed').length;
    const grid = h('div.tw-achieve');
    for (const a of list) {
      const known = !!a.status;
      grid.appendChild(h('div.tw-card.tw-ach.' + (a.status || 'none'), {},
        h('div.nm', {}, known ? `[${a.label}]` : '[ ? ]'),
        h('div.tw-sub', {}, known ? a.desc : '미달성'),
        a.status === 'claimed' ? h('span.tw-chip', {}, `칭호 '${a.title}'`) : null,
        a.status === 'refused' ? h('span.tw-chip.gray', {}, '수령 거부') : null,
        a.status === 'pending' ? h('div.tw-row', {},
          h('button.btn.sys.sm', { onclick: () => { claim(a.id); this._renderBookTab(); } }, '수령(당도 +5)'),
          h('button.btn.ghost.sm', { onclick: () => { refuse(a.id); this._renderBookTab(); } }, '거부')) : null));
    }
    // 칭호(collect.titles / equipTitle)
    let titles = null;
    try { titles = col?.titles?.() || null; } catch (_) { titles = null; }
    const tsec = titles && titles.length && typeof col?.equipTitle === 'function'
      ? h('div.tw-row', {}, h('span.lbl', {}, '칭호'),
        ...titles.map((t) => h('button.btn.sm' + (t.equipped ? '.sys' : '.ghost'), { title: t.desc || '', onclick: () => { col.equipTitle(t.equipped ? null : t.id); this._renderBookTab(); } }, t.name)))
      : null;
    const shown = list.filter((a) => !a.hidden).length;
    body.append(h('div.tw-sec.sys', {}, h('h3', {}, '수확 실적', h('span.tw-count', {}, `수령 ${done} · 거부 ${st.achieveRefusals || 0} / ${shown}`)), grid,
      h('div.tw-fine', {}, `현재 칭호: ${st.title || '(없음)'}`), tsec));
  },

  // ---- 지도 (그림·안개·표식 자료는 systems/worldMap.js)
  /** 지도 자료(안개, 직접 찍는 표식, 나침반 표식). hud도 game.sys.screens.map 으로 읽는다. */
  get map() { return this._map || (this._map = new WorldMap(this.game)); },
  onSave() { try { this._map?.commit(); } catch (_) { /* ignore */ } },
  _renderMap(body) {
    const game = this.game, M = this.map;
    M.commit();
    const VS = 600; // 화면 캔버스 한 변(px)
    const cv = h('canvas', { width: VS, height: VS });
    const layer = h('div.tw-map-layer');
    const view = h('div.tw-map-view', {}, cv, layer);
    // 말풍선: 이야기 모드는 옆 칸 맨 아랫줄. 그 줄은 낮은 화면(720)에서 책 아래로 잘리므로 자유 탐험은 지도 위에, 가리킨 아이콘의 반대쪽(위나 아래)에 띄운다.
    const over = isOpen(game);
    const tip = h('div.tw-map-tip', over ? { style: { position: 'absolute', left: '6px', right: '6px', minHeight: '0', fontSize: '.85em', padding: '.45em .7em', background: 'rgba(14, 13, 12, .92)', border: '1px solid #55514a', pointerEvents: 'none', display: 'none' } } : {});
    if (over) view.appendChild(tip);
    const say = (text, el) => {
      tip.textContent = text;
      if (!over) return;
      tip.style.display = text ? '' : 'none';
      if (el) { const low = parseFloat(el.style.top) > 50; tip.style.top = low ? '6px' : 'auto'; tip.style.bottom = low ? 'auto' : '44px'; }
    };
    // 깊은목 아래에서는 내 좌표가 땅 위의 엉뚱한 곳에 떨어진다: 나를 구덩이 어귀에 세우고 몇 층인지 적는다. deep: 층(1~4), 0 이 지도에 없는 곳(잔향의 방), -1 땅 위
    const deep = !game.interior ? -1 : game.interior.abyss ? infoK(game.interior) + 1 : 0;
    const at = () => (deep < 0 ? game.player.pos : PIT);
    const p0 = at();
    const prev = this._mapState;
    const V = this._mapState = prev && prev.owner === game.state ? prev : { owner: game.state, cx: 0, cz: 0, zoom: 1, sel: null };
    const clampView = () => {
      V.zoom = clamp(V.zoom, 1, 8);
      const half = 1024 / V.zoom;
      V.cx = clamp(V.cx, -1024 + half, 1024 - half); V.cz = clamp(V.cz, -1024 + half, 1024 - half);
    };
    const toPct = (x, z) => { const span = 2048 / V.zoom; return [((x - (V.cx - span / 2)) / span) * 100, ((z - (V.cz - span / 2)) / span) * 100]; };
    const toWorld = (ev) => { const r = view.getBoundingClientRect(), span = 2048 / V.zoom; return [V.cx - span / 2 + ((ev.clientX - r.left) / r.width) * span, V.cz - span / 2 + ((ev.clientY - r.top) / r.height) * span]; };
    const items = []; // {el, x, z, mark}
    // 누르면 옮겨 가는 곳(켜진 쉼터, 발견한 전망 지점) {x, z, name, tip, go}: 표식이 곁에 있어도 누르기는 이쪽이 먼저 받는다
    const travel = [];
    const pxPerM = () => ((view.clientWidth || VS) * V.zoom) / 2048;
    const travelNear = (x, z) => { let best = null, bd = PICK_PX / pxPerM(); for (const t of travel) { const d = Math.hypot(t.x - x, t.z - z); if (d <= bd) { bd = d; best = t; } } return best; };
    const travelAt = (ev, it = null) => {
      if (!Number.isFinite(ev?.clientX)) return null;
      const [x, z] = toWorld(ev), t = travelNear(x, z);
      return t && (!it || it.mark || Math.hypot(t.x - x, t.z - z) < Math.hypot(it.x - x, it.z - z)) ? t : null;
    };
    const put = (el, x, z, tipText, onClick, mark = false, own = false) => { // own: 곁에 다른 쉼터가 있어도 제 일을 한다
      const it = { el, x, z, mark };
      items.push(it);
      if (tipText) { el.addEventListener('mouseenter', () => { say(typeof tipText === 'function' ? tipText() : tipText, el); }); el.addEventListener('mouseleave', () => say('')); }
      if (onClick) el.addEventListener('click', (ev) => { ev.stopPropagation(); if (performance.now() - (V._dragEnd || -1e9) < 250) return; const t = own ? null : travelAt(ev, it); if (t) t.go(); else onClick(ev); });
      layer.appendChild(el);
      return el;
    };
    const dist = (x, z) => { const p = at(); return Math.round(Math.hypot(x - p.x, z - p.z)); };
    const canTravel = !!game.sys.restSites?.fastTravel;
    const inFight = () => (game.sys.enemies?.aggroCount | 0) > 0 || !!game.sys.bosses?.active;
    // 지역 이름(가 보지 않은 곳은 흐리게)과 권장 레벨
    const rows = M.regionRows();
    for (const R of rows) if (R.center) put(h('div.tw-map-label' + (R.known ? '' : '.unk'), {}, h('b', {}, R.name), R.level ? h('i', {}, `권장 레벨 ${R.level[0]}~${R.level[1]}`) : null), R.center[0], R.center[1]);
    // 마을
    for (const v of M.villages()) if (v.found) put(h('div.tw-map-ic.village', { title: v.name }, h('span', {}, '⌂'), h('em', {}, v.name)), v.x, v.z, () => `${v.name} · 마을 · ${dist(v.x, v.z)} m`);
    // 봉화탑
    for (const b of M.beacons()) if (b.found || b.lit) put(h('div.tw-map-ic.beacon' + (b.lit ? '.lit' : ''), {}, h('span', {}, '▲')), b.x, b.z, () => `${b.name}${b.lit ? ' · 불을 올렸다' : ''} · ${dist(b.x, b.z)} m`);
    // 보스
    for (const B of M.bosses()) if (B.found) put(h('div.tw-map-ic.boss' + (B.down ? '.done' : ''), {}, h('span', {}, '☠')), B.x, B.z, () => `${B.full}${B.deep ? ' · 깊은목 아래' : ''}${B.down ? ' · 쓰러뜨렸다' : ' · 보스'} · ${dist(B.x, B.z)} m`);
    // 탐험 장소(발견한 것만). 발견한 전망 지점은 쉼터처럼 눌러서 옮겨 간다(pois.travelPoints가 주는 곳만).
    let spots = [];
    try { spots = (typeof game.sys.restSites?.fastTravelTo === 'function' && game.sys.restSites.travelSpots?.()) || []; } catch (_) { spots = []; }
    const spotOf = new Map(spots.map((p) => [p.id, p]));
    const under = []; // 자유 탐험: 표식이 위에 겹쳐 놓이는 장소와 쉼터 {x, z, name, tip, go}
    const veiled = []; // 자유 탐험: 아직 이름을 모르는 장소('?'로 보이거나, 안개 속이라 지도에 없는 곳) {x, z, level}
    const rewardOf = (id) => { if (!isOpen(game)) return ''; try { return game.sys.pois?.rewardInfo?.(id)?.text || ''; } catch (_) { return ''; } };
    for (const P of M.pois()) {
      if (isOpen(game) && (!P.found || P.type === 'unknown') && Number.isFinite(P.level)) veiled.push(P);
      if (!P.found) continue;
      const spot = spotOf.get(P.id);
      const tipText = () => { const rw = rewardOf(P.id); return `${P.name} · ${P.label} · 권장 레벨 ${P.level ?? '?'}${P.cleared ? ' · 끝냈다' : ''}${P.glide && !P.cleared ? ' · 활공으로 닿는다' : ''}${rw ? ` · ${rw}` : ''}${spot ? ' · 누르면 빠른 이동' : ''} · ${dist(P.x, P.z)} m`; };
      const go = async () => {
        if (!spot) { M.setWaypoint(P.x, P.z); sfx(game, 'ui'); refreshWp(); return; }
        if (inFight()) { say('싸우는 중에는 빠른 이동을 할 수 없다.'); sfx(game, 'uiDeny'); return; }
        const ok = await this.confirm({ text: `'${spot.name}'${toRo(spot.name)} 이동한다.`, yes: '이동', no: '취소' });
        if (!ok) return;
        this._closeAll();
        game.sys.restSites.fastTravelTo(spot);
      };
      const el = put(h('div.tw-map-ic.poi' + (P.cleared ? '.done' : ''), {}, h('span', {}, P.icon)), P.x, P.z, tipText, go);
      if (spot) travel.push({ id: P.id, x: P.x, z: P.z, name: P.name, tip: tipText, go });
      if (isOpen(game)) under.push({ x: P.x, z: P.z, name: P.name, tip: tipText, go });
      el.style.setProperty('--c', P.color);
    }
    const marks = []; // 나침반에 올라 있는 표식 {x, z, label}
    const beside = (x, z) => { const m = marks.find((q) => q.label && Math.hypot(q.x - x, q.z - z) <= PICK_PX / pxPerM()); return m ? ` · 가까이에 '${m.label}'` : ''; };
    // 쉼터: 발견한 곳은 밝게(누르면 빠른 이동), 지도에 드러났지만 가 보지 않은 곳은 흐리게
    for (const s of M.restSites()) {
      if (!s.found && !M.seenAt(s.x, s.z)) continue;
      const tipText = () => `${s.name} · ${s.kind === 'hearth' ? '쉼터(화덕)' : '쉼터(흰 등)'}${s.found ? (canTravel ? ' · 누르면 빠른 이동' : '') : ' · 아직 가 보지 않았다'} · ${dist(s.x, s.z)} m${beside(s.x, s.z)}`;
      const go = async () => {
        if (!s.found || !canTravel) return;
        if (inFight()) { say('싸우는 중에는 빠른 이동을 할 수 없다.'); sfx(game, 'uiDeny'); return; }
        const ok = await this.confirm({ text: `'${s.name}'${toRo(s.name)} 이동한다.`, yes: '이동', no: '취소' });
        if (!ok) return;
        this._closeAll();
        game.sys.restSites.fastTravel(s.id);
      };
      put(h('button.tw-map-site.' + s.kind + (s.found ? '.visited' : '') + (s.last ? '.last' : '')), s.x, s.z, tipText, go);
      if (s.found && canTravel) travel.push({ id: s.id, x: s.x, z: s.z, name: s.name, tip: tipText, go });
      if (isOpen(game) && s.found && canTravel) under.push({ x: s.x, z: s.z, name: s.name, tip: tipText, go });
    }
    // '다음' 줄이 지도에서 누르라고 한 곳(쉼터·전망 지점): 이름을 적어 준다. 아이콘만으로는 어느 것인지 찾을 수 없다
    let goSpot = null, goEl = null;
    if (isOpen(game) && deep < 0) {
      let G = null;
      try { G = game.settings?.hudNextGoal === false ? null : game.sys.progress?.nextGoal?.() || null; } catch (_) { G = null; }
      const want = G?.travel?.id ?? (G?.kind === 'rest' ? G.id : null), t = want == null ? null : travel.find((q) => q.id === want);
      if (t) { goSpot = t; goEl = put(h('div.tw-map-go', {}, t.name), t.x, t.z, t.tip, t.go, false, true); }
    }
    // 추적 중인 목표(나침반에 올라 있는 표식)
    // 이 표식은 장소 아이콘 위에 겹쳐 놓인다(가까운 탐험 장소 셋이 늘 그렇다). 그곳의 이름이 붙은 표식이면 말풍선과 누르기를 밑의 아이콘에 맡기고('의뢰 · ' 같은 앞말은 남긴다), 아니면 그 자리에 표식을 찍는다.
    // 아직 이름을 모르는 곳('?'이거나 안개 속)은 이름으로 견줄 수 없으므로 자리만 보고, 표식의 말에 권장 레벨을 덧붙인다(이름은 여전히 숨긴다).
    // 쉼터나 전망 지점이 바로 곁에 있으면 말풍선은 둘 다 적고, 누르면 그곳으로 옮겨 간다(표식은 layout이 그 위로 비켜 그린다).
    for (const [key, m] of game.sys.hud?.markers || []) {
      if (!Number.isFinite(m.x) || (deep >= 0 && INSIDE_MARKS.includes(key))) continue; // 아래층의 자리는 이 지도에서 엉뚱한 땅에 떨어진다
      const label = m.label || '', U = under.find((u) => Math.hypot(u.x - m.x, u.z - m.z) < 2 && (label.startsWith(u.name) || label.endsWith(u.name)));
      const hid = U ? null : veiled.find((u) => Math.hypot(u.x - m.x, u.z - m.z) < 2);
      const lead = U && !label.startsWith(U.name) ? label.slice(0, -U.name.length) : '';
      const near = () => { const t = travelNear(m.x, m.z); return t && t.go !== U?.go ? t : null; };
      const text = () => (U ? lead + U.tip() : `${label || '목표'}${hid ? ` · 권장 레벨 ${hid.level}` : ''} · ${dist(m.x, m.z)} m`);
      marks.push({ x: m.x, z: m.z, label: U ? '' : label });
      put(h('div.tw-map-q', m.color ? { style: { color: m.color } } : {}, m.icon || '◆'), m.x, m.z, () => { const t = near(); return t ? `${text()} — ${t.tip().replace(/ · 가까이에 '.*'$/, '')}` : U ? text() : `${text()} · 누르면 표식을 찍는다`; },
        () => { const t = near(); if (t) t.go(); else if (U) U.go(); else { M.setWaypoint(m.x, m.z); sfx(game, 'ui'); refreshWp(); } }, true);
    }
    // 직접 찍는 표식, 나
    const wpEl = put(h('div.tw-map-wp', {}, '▼'), 0, 0, () => { const w = M.waypoint; return w ? `표식 · ${dist(w.x, w.z)} m · 누르면 지운다` : ''; }, () => { M.setWaypoint(null); sfx(game, 'ui'); refreshWp(); }, true);
    const wpItem = items[items.length - 1];
    const me = h('div.tw-map-me', deep === 0 ? { style: { display: 'none' } } : {});
    layer.appendChild(me);
    if (deep >= 0) view.appendChild(h('div.tw-map-deep', {}, deep > 0 ? `지금 깊은목 아래 B${deep}에 있다. 이 지도는 땅 위만 보여 준다.` : '지금 있는 곳은 이 지도에 없다.'));
    const wpNote = h('div.tw-map-wpnote');
    const layout = () => {
      for (const it of items) {
        const [l, t] = toPct(it.x, it.z);
        const vis = l > -3 && l < 103 && t > -3 && t < 103;
        it.el.style.display = vis && it.el !== wpEl ? '' : it.el === wpEl && vis && M.waypoint ? '' : 'none';
        if (vis) { it.el.style.left = `${l.toFixed(2)}%`; it.el.style.top = `${t.toFixed(2)}%`; }
        // 지역 이름은 지도 가장자리에서 잘리지 않게 안쪽으로 당긴다
        if (vis && it.el.classList.contains('tw-map-label')) {
          if (!it.w) { it.w = it.el.offsetWidth || 0; it.hh = it.el.offsetHeight || 0; }
          const size = view.clientWidth || VS, half = (it.w / 2 / size) * 100, halfH = (it.hh / 2 / size) * 100;
          if (half) { it.el.style.left = `${clamp(l, Math.min(half, 50), Math.max(100 - half, 50)).toFixed(2)}%`; it.el.style.top = `${clamp(t, halfH, 100 - halfH).toFixed(2)}%`; }
        }
      }
      // 누르라고 한 곳의 이름: 아이콘 위, 아래, 왼쪽, 오른쪽, 비스듬히 위아래 가운데 그림 안이고 다른 쉼터나 단추를 덮지 않는 자리에 놓는다
      if (goEl && goEl.style.display !== 'none') {
        const W = view.clientWidth || VS, H = view.clientHeight || W, w = goEl.offsetWidth || 0, hh = goEl.offsetHeight || 0, [gl, gt] = toPct(goSpot.x, goSpot.z), px = (gl / 100) * W, py = (gt / 100) * H;
        const bw = (btns.offsetWidth || 0) + 10, bh = (btns.offsetHeight || 0) + 10, cx = clamp(px, w / 2 + 2, Math.max(w / 2 + 2, W - w / 2 - 2));
        const covers = ([x, y]) => travel.reduce((n, q) => { if (q === goSpot) return n; const [ql, qt] = toPct(q.x, q.z), X = (ql / 100) * W, Y = (qt / 100) * H; return n + (Math.abs(X - x) <= w / 2 + 7 && Y >= y - 7 && Y <= y + hh + 7 ? 1 : 0); }, 0);
        const inside = ([x, y]) => x - w / 2 >= 1 && x + w / 2 <= W - 1 && y >= 1 && y + hh <= H - 1 && !(x + w / 2 > W - bw && y + hh > H - bh);
        const up = py - 11 - hh, dn = py + 11, a = w / 2 - 10, b = w / 2 + 8;
        const at = [[cx, up], [cx, dn], [px - w / 2 - 13, py - hh / 2], [px + w / 2 + 13, py - hh / 2], ...[a, -a, b, -b].flatMap((d) => [[px + d, up], [px + d, dn]])];
        if (py > H - bh - hh - 40) at.push([cx, H - bh - hh - 2]); // 아이콘이 아래쪽 단추들 사이에 있다
        const ok = at.filter(inside).map((q) => [covers(q), q]).sort((q, r) => q[0] - r[0])[0]; // 빈자리가 없으면 가장 적게 덮는 자리
        const [x, y] = ok ? ok[1] : [cx, clamp(at[0][1], 1, Math.max(1, H - hh - 1))];
        goEl.style.left = `${x.toFixed(1)}px`; goEl.style.top = `${y.toFixed(1)}px`;
      }
      // 표식이 쉼터·전망 지점이나 먼저 그린 표식을 덮으면 바로 곁의 빈자리로 한 칸 비켜 세운다
      const k = pxPerM(), used = travel.map((t) => [t.x * k, t.z * k, 14]);
      for (const it of items) {
        if (!it.mark || (it.el === wpEl && !M.waypoint)) continue;
        const x = it.x * k, y = it.z * k;
        const [dx, dy] = MARK_SHIFT.find(([a, b]) => used.every(([ux, uy, rad]) => Math.hypot(ux - x - a, uy - y - b) >= rad)) || MARK_SHIFT[0];
        used.push([x + dx, y + dy, 9]);
        it.el.style.marginLeft = dx ? `${dx}px` : '';
        it.el.style.marginTop = dy ? `${dy}px` : '';
        it.el.classList.toggle('off', !dx && dy < 0);
      }
      layer.classList.toggle('far', V.zoom < 1.8);
    };
    if (typeof ResizeObserver === 'function') { const ro = new ResizeObserver(() => { if (view.isConnected) layout(); else ro.disconnect(); }); ro.observe(view); } // 창 크기를 바꾸면 이름의 자리도 다시 잰다
    const refreshWp = () => {
      const w = M.waypoint;
      if (w) { wpItem.x = w.x; wpItem.z = w.z; }
      wpNote.textContent = w ? `표식까지 ${dist(w.x, w.z)} m. 나침반에 ▼로 보인다.` : '지도를 누르면 표식을 찍는다. 표식은 나침반에 보인다.';
      layout();
    };
    const redraw = () => { clampView(); M.draw(cv, V); layout(); this._mapView.ver = M.version; this._mapView.key = ''; this._updateMapLive(); };
    const zoomAt = (f, wx, wz) => {
      const z0 = V.zoom; V.zoom = clamp(V.zoom * f, 1, 8);
      if (wx !== undefined) { const k = z0 / V.zoom; V.cx = wx + (V.cx - wx) * k; V.cz = wz + (V.cz - wz) * k; }
      redraw();
    };
    // 끌어서 옮기기 · 휠로 확대 · 눌러서 표식
    let drag = null;
    // 포인터 캡처는 실제로 끌기 시작한 뒤에만 건다(누르자마자 걸면 아이콘의 click이 지도 바탕으로 넘어가 쉼터·장소·표식이 눌리지 않는다)
    const isBg = (t) => t === view || t === cv || t === layer || !!t?.classList?.contains('tw-map-label');
    view.addEventListener('pointerdown', (ev) => { if (ev.button !== 0) return; drag = { x: ev.clientX, y: ev.clientY, cx: V.cx, cz: V.cz, moved: false, bg: isBg(ev.target), id: ev.pointerId }; });
    view.addEventListener('pointermove', (ev) => {
      if (!drag) return;
      const r = view.getBoundingClientRect(), span = 2048 / V.zoom;
      const dx = ev.clientX - drag.x, dy = ev.clientY - drag.y;
      if (!drag.moved && Math.hypot(dx, dy) < 5) return;
      if (!drag.moved) { try { view.setPointerCapture(drag.id); } catch (_) { /* ignore */ } }
      drag.moved = true; view.classList.add('drag');
      V.cx = drag.cx - (dx / r.width) * span; V.cz = drag.cz - (dy / r.height) * span;
      redraw();
    });
    const endDrag = (ev) => {
      if (!drag) return;
      const d = drag; drag = null; view.classList.remove('drag');
      if (d.moved) { try { view.releasePointerCapture(d.id); } catch (_) { /* ignore */ } V._dragEnd = performance.now(); return; }
      if (ev.type !== 'pointerup') return;
      if (!d.bg || !isBg(ev.target)) return; // 아이콘 위에서 누른 것은 아이콘의 click이 맡는다
      const near = travelAt(ev);
      if (near) { near.go(); return; }
      const [wx, wz] = toWorld(ev);
      M.setWaypoint(wx, wz); sfx(game, 'ui'); refreshWp();
    };
    view.addEventListener('pointerup', endDrag);
    view.addEventListener('pointercancel', endDrag);
    view.addEventListener('wheel', (ev) => { ev.preventDefault(); const [wx, wz] = toWorld(ev); zoomAt(ev.deltaY < 0 ? 1.25 : 0.8, wx, wz); }, { passive: false });
    view.addEventListener('contextmenu', (ev) => { ev.preventDefault(); M.setWaypoint(null); refreshWp(); });
    const btns = h('div.tw-map-btns', {},
      h('button.btn.sm.ghost', { title: '확대', onclick: () => zoomAt(1.5, V.cx, V.cz) }, '+'),
      h('button.btn.sm.ghost', { title: '축소', onclick: () => zoomAt(1 / 1.5, V.cx, V.cz) }, '−'),
      h('button.btn.sm.ghost', { title: '내 자리로', onclick: () => { const p = at(); V.cx = p.x; V.cz = p.z; if (V.zoom < 2.5) V.zoom = 2.5; redraw(); } }, '내 자리'),
      h('button.btn.sm.ghost', { title: '섬 전체', onclick: () => { V.zoom = 1; V.cx = 0; V.cz = 0; redraw(); } }, '전체'));
    view.appendChild(btns);

    // ---- 오른쪽: 지역 표, 범례
    const regList = h('div.tw-map-regs');
    const here = regionAt(p0.x, p0.z);
    for (const R of rows) {
      const S = R.sum;
      const line = !R.known ? '가 보지 않은 곳' : S ? `장소 ${S.found}/${S.total} · 끝낸 곳 ${S.cleared}${S.bossName && S.bossFound ? ` · ${S.bossName}${S.bossDown ? ' 처치' : ''}` : ''}` : `둘러본 땅 ${Math.round(R.seen * 100)}%`;
      const row = h('button.tw-map-reg' + (R.known ? '' : '.unk') + (here === R.id ? '.here' : ''), {
        onclick: () => { if (!R.center) return; V.cx = R.center[0]; V.cz = R.center[1]; V.zoom = Math.max(V.zoom, 2.2); redraw(); },
      }, h('i.sw', { style: { background: R.color } }), h('span.nm', {}, R.name), h('span.lv', {}, R.level ? `권장 ${R.level[0]}~${R.level[1]}` : ''),
      h('span.ln', {}, line), h('span.bar', {}, h('i', { style: { width: `${Math.round(R.seen * 100)}%` } })));
      regList.appendChild(row);
    }
    const kinds = new Map();
    for (const P of M.pois()) { const k = P.type + (P.hard ? '!' : ''); if (!kinds.has(k)) kinds.set(k, P); } // 붉은 '?'(버거움)는 따로 적는다
    const legend = h('div.tw-map-legend', {},
      h('div', {}, h('i.dot.me'), '나'), h('div', {}, h('i.dot.wp'), '직접 찍은 표식'),
      h('div', {}, h('i.dot.lamp'), '쉼터(흰 등)'), h('div', {}, h('i.dot.hearth'), '쉼터(화덕)'),
      h('div', {}, h('i.gl', {}, '⌂'), '마을'), h('div', {}, h('i.gl.boss', {}, '☠'), '보스'), h('div', {}, h('i.gl.beacon', {}, '▲'), '봉화탑'),
      ...[...kinds.values()].map((P) => h('div', {}, h('i.gl', { style: { color: P.color } }, P.icon), P.label)),
      ...(isOpen(game) ? [['◇', '#ffe2a0', '다음 목표'], ['◆', '#d98a3a', '받은 의뢰'], [MARK_ICON.worldEvent, '#8fd3c9', '들판의 사건'], ['✦', '#d9c27a', '떨어뜨린 경험치']].map(([ic, color, text]) => h('div', {}, h('i.gl', { style: { color } }, ic), text)) : []),
      h('div', {}, h('i.sw.road'), '길'), h('div', {}, h('i.sw.fog'), '가 보지 않은 곳'));
    const total = h('div.tw-map-total', {}, `둘러본 땅 ${Math.round(M.explored() * 100)}%`);
    const help = h('div.tw-fine', {}, `끌어서 옮기고 휠로 확대한다. 쉼터${spots.length ? '나 발견한 전망 지점을' : '를'} 누르면 빠른 이동, 빈 곳을 누르면 표식을 찍는다.`); // 범례가 긴 쪽(자유 탐험)은 지역 칸에, 짧은 쪽은 범례 아래에
    const side = h('div.tw-map-side', {},
      h('div.col', {}, h('h3', {}, '지역'), regList, total, wpNote, over ? help : tip),
      h('div.col.lg', {}, h('h3', {}, '범례'), legend, over ? null : help));
    const wrap = h('div.tw-map', {}, view, side);
    body.appendChild(wrap);
    this._mapView = { me, toPct, redraw, at, ver: -1, key: '' };
    // 처음 열 때, 그리고 내가 화면 밖에 있을 때는 내 자리를 가운데로
    { const half = 1024 / V.zoom; if (!prev || prev.owner !== game.state) { V.cx = p0.x; V.cz = p0.z; V.zoom = 1.6; } else if (Math.abs(p0.x - V.cx) > half * 0.9 || Math.abs(p0.z - V.cz) > half * 0.9) { V.cx = p0.x; V.cz = p0.z; V.fit = null; } }
    // 누르라고 한 곳이 그림 밖이면, 나와 그곳이 함께 보이게 연다(곳마다 한 번. 내 자리로 다시 맞춘 뒤에는 새로 센다)
    if (goSpot && V.fit !== goSpot.id) {
      V.fit = goSpot.id;
      const half = 1024 / V.zoom, dx = Math.abs(goSpot.x - p0.x), dz = Math.abs(goSpot.z - p0.z);
      if (Math.abs(goSpot.x - V.cx) > half * 0.88 || Math.abs(goSpot.z - V.cz) > half * 0.8) { V.cx = (goSpot.x + p0.x) / 2; V.cz = (goSpot.z + p0.z) / 2; V.zoom = clamp(2048 / (Math.max(dx, dz, 200) * 1.35), 1, V.zoom); }
    }
    refreshWp();
    redraw();
  },
  _updateMapLive() {
    const v = this._mapView; if (!v) return;
    if (v.ver !== this.map.version) { v.redraw(); return; }
    const p = this.game.player, pos = v.at();
    const [l, t] = v.toPct(pos.x, pos.z);
    const key = `${l.toFixed(1)}|${t.toFixed(1)}|${Math.round((Math.PI - p.yaw) * 30)}`;
    if (key === v.key) return;
    v.key = key;
    v.me.style.left = `${l.toFixed(2)}%`; v.me.style.top = `${t.toFixed(2)}%`;
    v.me.style.transform = `translate(-50%, -50%) rotate(${((Math.PI - p.yaw) * 180 / Math.PI).toFixed(0)}deg)`;
  },

  // ------------------------------------------------------------------ settings
  applyExtraSettings() {
    const game = this.game;
    if (!game) return;
    const s = game.settings;
    if (s.bindings && typeof s.bindings === 'object') {
      for (const [a, codes] of Object.entries(s.bindings)) if (Array.isArray(codes) && game.input.bindings[a]) game.input.bindings[a] = codes.slice();
    }
    const r = game.renderer;
    if (r) {
      if (this._baseExposure == null) this._baseExposure = r.toneMappingExposure;
      const pr = Math.min(window.devicePixelRatio || 1, 2) * clamp(s.resScale ?? 1, 0.4, 1.5);
      if (Math.abs(r.getPixelRatio() - pr) > 1e-3) { r.setPixelRatio(pr); game._resize?.(); }
      r.toneMappingExposure = this._baseExposure * clamp(s.brightness ?? 1, 0.6, 1.5);
      const sh = s.shadows !== false;
      if (this._lastShadows !== undefined && this._lastShadows !== sh) {
        r.shadowMap.enabled = sh;
        game.scene?.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) m.needsUpdate = true; });
      }
      this._lastShadows = sh;
    }
    if (game.rig) game.rig.motionComfort = !!s.comfort || (s.fxIntensity ?? 1) < 0.35;
    s.lenientBilling = !!s.lenientBill; // 구버전 이름을 읽는 쪽을 위해 같이 둔다
    document.documentElement.classList.toggle('wf-streamer', !!s.streamer);
  },
  _setSetting(k, v) {
    const game = this.game;
    game.settings[k] = v;
    game.saveSettings();
    this.applyExtraSettings();
    game.events.emit('settings', { key: k, value: v });
  },
  openSettings(opts = {}) {
    const game = this.game;
    return new Promise((resolve) => {
      const ref = {};
      const st = { tab: opts.tab || this._setTab || 'gfx' };
      this._keyNote = '';
      const tabsEl = h('div.tw-tabs');
      const body = h('div.tw-body');
      const render = () => {
        for (const t of tabsEl.children) t.classList.toggle('on', t.getAttribute('data-k') === st.tab);
        body.innerHTML = '';
        if (st.tab === 'gfx') this._setGfx(body, render);
        else if (st.tab === 'sound') this._setSound(body);
        else if (st.tab === 'ctrl') this._setCtrl(body, render);
        else this._setA11y(body, render);
      };
      for (const [k, label] of [['gfx', '화면'], ['sound', '소리'], ['ctrl', '조작'], ['a11y', '접근성 · 난이도']]) {
        tabsEl.appendChild(h('button.tw-tab', { 'data-k': k, onclick: () => { sfx(game, 'ui'); this._cancelCapture(); this._keyNote = ''; st.tab = k; render(); } }, label));
      }
      const el = h('div.panel.tw.tw-settings', {},
        head('설정', '바꾸는 즉시 적용되고 저장된다.', ref), tabsEl, body,
        h('div.tw-foot', { style: { justifyContent: 'space-between', alignItems: 'center' } },
          h('span', {}, '언어: 한국어'),
          h('button.btn.sm.ghost', { onclick: async () => {
            const ok = await this.confirm({ text: '모든 설정과 키 배치를 처음 값으로 되돌린다.', yes: '되돌리기', no: '취소', danger: true });
            if (!ok) return;
            Object.assign(game.settings, SETTINGS_DEFAULTS);
            delete game.settings.bindings;
            game.input.bindings = structuredClone(this._defaultBindings);
            game.saveSettings(); this.applyExtraSettings();
            this._keyNote = '';
            render();
          } }, '처음 값으로')));
      ref.close = this._open(el, { keys: true, onClose: () => { this._cancelCapture(); this._setTab = st.tab; game.saveSettings(); resolve(); } });
      render();
    });
  },
  _rowRange(label, desc, key, min, max, step, fmt) {
    const game = this.game;
    const cur = game.settings[key] ?? SETTINGS_DEFAULTS[key];
    const val = h('span.val', {}, fmt(cur));
    const inp = h('input.tw-range', { type: 'range', min, max, step, value: cur });
    inp.addEventListener('input', () => { const v = parseFloat(inp.value); val.textContent = fmt(v); this._setSetting(key, v); });
    return h('div.tw-set', {}, h('div.tw-set-l', {}, h('div.nm', {}, label), desc ? h('div.tw-sub', {}, desc) : null), h('div.tw-set-r', {}, inp, val));
  },
  _rowToggle(label, desc, key, onChange) {
    const game = this.game;
    const on = !!(game.settings[key] ?? SETTINGS_DEFAULTS[key]);
    const btn = h('button.tw-toggle' + (on ? '.on' : ''), { onclick: () => {
      const v = !(game.settings[key] ?? SETTINGS_DEFAULTS[key]);
      this._setSetting(key, v);
      btn.classList.toggle('on', v); btn.textContent = v ? '켬' : '끔';
      onChange?.(v);
    } }, on ? '켬' : '끔');
    return h('div.tw-set', {}, h('div.tw-set-l', {}, h('div.nm', {}, label), desc ? h('div.tw-sub', {}, desc) : null), h('div.tw-set-r', {}, btn));
  },
  _rowSeg(label, desc, key, options, onChange) {
    const game = this.game;
    const cur = game.settings[key] ?? SETTINGS_DEFAULTS[key];
    const seg = h('div.tw-seg');
    for (const [v, t] of options) {
      seg.appendChild(h('button' + (v === cur ? '.on' : ''), { onclick: () => {
        this._setSetting(key, v);
        for (const b of seg.children) b.classList.remove('on');
        seg.children[options.findIndex((o) => o[0] === v)].classList.add('on');
        onChange?.(v);
      } }, t));
    }
    return h('div.tw-set', {}, h('div.tw-set-l', {}, h('div.nm', {}, label), desc ? h('div.tw-sub', {}, desc) : null), h('div.tw-set-r', {}, seg));
  },
  _setGfx(body, render) {
    const game = this.game;
    body.append(
      this._rowSeg('그래픽 품질', '낮음: 그림자 끔, 해상도 0.75', 'quality', [['low', '낮음'], ['normal', '보통'], ['high', '높음']], (v) => { Object.assign(game.settings, QUALITY[v]); game.saveSettings(); this.applyExtraSettings(); render(); }),
      this._rowToggle('그림자', '', 'shadows'),
      this._rowRange('해상도', '', 'resScale', 0.5, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`),
      this._rowRange('밝기', '', 'brightness', 0.6, 1.5, 0.05, (v) => `${Math.round(v * 100)}%`),
      this._rowRange('연출 강도', '수액 파티클, 화면 흔들림, 스캔라인', 'fxIntensity', 0, 1, 0.05, (v) => `${Math.round(v * 100)}%`),
      this._rowToggle('화면 흔들림 줄이기', '카메라 흔들림과 펀치 줌을 줄인다', 'comfort'),
      this._rowToggle('히트스톱', '타격 순간 짧은 정지', 'hitstop'),
      this._rowToggle('피해 숫자', '기본 켬', 'damageNumbers'),
      this._rowRange('글자 크기', '', 'fontScale', 0.8, 1.4, 0.05, (v) => `${Math.round(v * 100)}%`),
      // 자유 탐험의 안내 두 가지(이야기 모드는 의뢰서와 대사가 안내를 맡는다)
      ...(isOpen(game) ? [
        this._rowToggle('다음 목표 표시', '화면 오른쪽 위에 다음에 할 일을 적는다', 'hudNextGoal'),
        this._rowToggle('도움말', '처음 겪는 일이 생기면 짧은 설명을 띄운다', 'tips')] : []));
  },
  _setSound(body) {
    body.append(
      this._rowRange('전체', '', 'master', 0, 1, 0.01, (v) => `${Math.round(v * 100)}`),
      this._rowRange('음악', '', 'music', 0, 1, 0.01, (v) => `${Math.round(v * 100)}`),
      this._rowRange('효과음', '', 'sfx', 0, 1, 0.01, (v) => `${Math.round(v * 100)}`),
      this._rowToggle('자막', isOpen(this.game) ? '대사' : '대사와 하솔의 속삭임', 'subtitles'));
  },
  _setA11y(body) {
    // 자유 탐험: 거짓 체력·고지서·작황 시계가 없으니 그 설정도 보이지 않는다.
    const story = !isOpen(this.game);
    body.append(...[
      story ? this._rowToggle('진짜 체력 보조 표시', '체력바 위에 실제 값을 붉은 실선으로 상시 표시', 'trueHpAssist') : null,
      story ? this._rowToggle('관대한 징수', '고지서 30초 타이머 없음', 'lenientBill') : null,
      this._rowToggle('스트리머 모드', '선택 지연 타이머, 알림 대형 표시', 'streamer'),
      this._rowSeg('선택 지연 타이머', '스트리머 모드에서 선택지가 열리기까지', 'streamerDelay', [[10, '10초'], [20, '20초'], [30, '30초']]),
      story ? this._rowToggle("난이도 '느린 숙성'", '작황 시계 증가 절반', 'slowRipen') : null,
      this._rowRange('마우스 감도', '', 'sensitivity', 0.3, 2.5, 0.05, (v) => v.toFixed(2)),
      this._rowToggle('세로 시점 반전', '', 'invertY'),
      this._rowToggle('활공 상하 반전', '공중에서만 앞뒤 입력을 뒤집는다', 'invertAir'),
      this._rowToggle('활공 보조', '손을 떼면 더 빨리 수평을 잡고, 더 느린 속도까지 버틴다. 상승 기류도 넓어진다', 'assist')].filter(Boolean));
  },
  _setCtrl(body, render) {
    const game = this.game;
    const list = h('div.tw-keys');
    for (const [action, label] of ACTIONS) {
      if (action === 'skillM' && isOpen(game)) continue;
      const codes = game.input.bindings[action] || [];
      const btn = h('button.btn.sm.ghost', { onclick: () => this._startCapture(action, btn, render) }, codes.map(keyLabel).join(' / ') || '없음');
      list.appendChild(h('div.tw-key-row' + (codes.length ? '' : '.nokey'), {}, h('span.nm', {}, label), btn));
    }
    body.append(h('div.tw-sub', {}, '항목을 누르고 새 키를 누른다. 마우스 버튼은 그 칸 위에서 누른다. Esc를 누르거나 다른 곳을 클릭하면 취소된다.'));
    const noteBox = h('div');
    body.append(noteBox, list,
      h('div.tw-fine', {}, `게임패드: RB 약공격, RT 강공격, LB 막기, B 구르기·달리기, A 점프·상호작용, X 병, Y 퀵아이템, LT+X/Y 계약${isOpen(game) ? '' : ', LT+B 마름 스킬'}.`));
    this._keyNoteBox = noteBox;
    this._showKeyNote(this._keyNote);
  },
  /** 키 기다리기를 끝낸다. note가 있으면 단추를 되돌리고 그 말을 창 안에 남긴다(목록을 다시 그리지 않는다: 지금 누른 다른 단추가 사라지면 그 클릭이 먹힌다). */
  _cancelCapture(note = '') {
    if (!this._capture) return;
    window.removeEventListener('keydown', this._capture, true); window.removeEventListener('mousedown', this._captureM, true);
    this._capture = this._captureM = null;
    const c = this._capBtn; this._capBtn = null;
    if (c) { c.btn.textContent = c.label; c.btn.classList.remove('capture'); }
    if (note) this._showKeyNote(note);
  },
  _showKeyNote(text) {
    this._keyNote = text || '';
    const box = this._keyNoteBox;
    if (!box) return;
    box.innerHTML = '';
    if (text) box.appendChild(h('div.tw-keynote', {}, text));
  },
  _startCapture(action, btn, render) {
    const name = ACTIONS.find(([k]) => k === action)?.[1] || action;
    this._cancelCapture();
    this._capBtn = { btn, label: btn.textContent };
    const born = performance.now();
    btn.textContent = '키를 누른다…';
    btn.classList.add('capture');
    const cancelled = `키 바꾸기를 취소했다. '${name}' 키는 그대로다.`;
    const done = (code) => {
      this._cancelCapture();
      const lost = this._bindKey(action, code);
      // 알림(toast)은 창 뒤에 깔려 보이지 않는다. 창 안에 적고, 다음 키를 바꾸거나 다른 탭으로 갈 때까지 남긴다.
      this._keyNote = lost.length ? this._lostKeyText(code, lost) : '';
      render();
    };
    this._capture = (e) => { e.preventDefault(); e.stopPropagation(); if (e.repeat) return; /* 칸을 고른 Enter를 누르고 있다 */ if (e.code === 'Escape') this._cancelCapture(cancelled); else done(e.code); };
    // 마우스 버튼은 이 칸 위에서 눌렀을 때만 건다. 다른 곳을 누르면 취소하고, 그 클릭은 누른 곳에 그대로 넘긴다.
    this._captureM = (e) => {
      if (e.target !== btn && !btn.contains?.(e.target)) { this._cancelCapture(cancelled); return; }
      e.preventDefault(); e.stopPropagation();
      if (e.button === 0 && performance.now() - born < DOUBLE_CLICK) return; // 두 번 누르기의 두 번째 누르기: 왼쪽 단추를 고른 것이 아니다
      done('Mouse' + e.button);
    };
    window.addEventListener('keydown', this._capture, true);
    const onMouse = this._captureM;
    setTimeout(() => { if (this._captureM === onMouse) window.addEventListener('mousedown', onMouse, true); }, 50);
  },
  /** 키를 빼앗긴 동작을 이름으로 알린다. */
  _lostKeyText(code, lost) {
    const b = this.game.input.bindings;
    const name = (a) => ACTIONS.find(([k]) => k === a)?.[1] || a;
    return lost.filter((a) => !(a === 'skillM' && isOpen(this.game))).map((a) => (b[a]?.length ? `'${name(a)}'에서 ${keyLabel(code)} 키가 빠졌다. 남은 키: ${b[a].map(keyLabel).join(' / ')}.` : `${keyLabel(code)} 키를 '${name(a)}'에서 가져왔다. 이제 '${name(a)}'에는 키가 없다.`)).join(' ');
  },
  /** action에 새 키를 건다. 같은 키를 쓰던 다른 동작에서는 빼고, 그 동작들의 이름(키)을 돌려준다. */
  _bindKey(action, code) {
    const game = this.game;
    const b = game.input.bindings;
    const lost = [];
    for (const [a, codes] of Object.entries(b)) if (a !== action && codes.includes(code) && a !== 'pause') { b[a] = codes.filter((c) => c !== code); lost.push(a); }
    // 새 키를 주 키로 두고, 이동 방향키 같은 화살표 보조 키만 남긴다
    b[action] = [code, ...(b[action] || []).filter((c) => c !== code && c.startsWith('Arrow'))];
    game.settings.bindings = structuredClone(b);
    game.saveSettings();
    return lost;
  },
  openControls() {
    const game = this.game;
    const ref = {};
    const kb = (a) => (game.input.bindings[a] || []).map(keyLabel).join(' / ') || '없음';
    const move = ['forward', 'left', 'back', 'right'].map((a) => this._k(a));
    const moveKeys = move.join(move.every((k) => k.length === 1) ? '' : ' · ');
    const inv = !!game.settings.invertAir; // 활공 상하 반전. 활공 줄은 날개가 있을 때만 적는다(이야기 모드는 나중에 얻는다)
    const rows = [
      ['이동 / 시점', `${moveKeys} / 마우스`], ['달리기', kb('sprint')], ['구르기', kb('dodge')], ['점프 / 펼치기', kb('jump')], ['약공격', kb('attackL')], ['강공격(길게: 차지)', kb('attackH')],
      ['막기 / 튕겨내기', `${kb('guard')} (누르는 순간 0.14초)`], ['락온 / 대상 전환', `${kb('lock')} / 휠`], ['무기 기술', kb('weaponSkill')], ['계약 스킬', `${kb('skill1')} · ${kb('skill2')}`], ['마름 스킬', kb('skillM')],
      ['소금물 병', kb('flask')], ['퀵아이템 / 순환', `${kb('useItem')} / ${this._quickKeys()}`], ['등불', kb('lantern')], ['무기 교체', kb('swap')], ['상호작용 · 마무리 일격', kb('interact')],
      ['상태창 / 지도 / 의뢰서', `${kb('inventory')} / ${kb('map')} / ${kb('journal')}`], ['일시정지 / 사진', `Esc / ${kb('photo')}`],
    ].filter(([a]) => !(a === '마름 스킬' && isOpen(game)));
    const el = h('div.panel.tw.tw-controls', {}, head('조작', '공격과 구르기 입력은 0.25초 동안 기억된다.', ref),
      h('div.tw-body', {}, h('div.tw-keys', {}, ...rows.map(([a, k]) => h('div.tw-key-row', {}, h('span.nm', {}, a), h('span.k', {}, k)))),
        !isOpen(game) && !game.player?.abilities?.cloak ? null : h('div.tw-row.tw-glide', {}, h('span.lbl', {}, '활공'), h('span.val', {}, `공중에서 ${this._k('jump')} 키로 날개를 펴고 접는다. 아무것도 누르지 않으면 가장 멀리 난다. ${move[inv ? 2 : 0]} 급강하, ${move[inv ? 0 : 2]} 감속, ${move[1]} · ${move[3]} 방향.`))));
    ref.close = this._open(el, { keys: true, onClose: () => { this._sheetClose = null; } });
    this._sheetClose = ref.close;
  },

  // ------------------------------------------------------------------ smith (쇠말)
  /** 대장간. opts.village 'binul'은 작업대: +2까지만(자유 탐험). */
  openSmith(opts = {}) {
    const game = this.game;
    const ref = {};
    const cap = isOpen(game) && opts.village === 'binul' ? BASIC_SMITH_CAP : 0;
    const maxLv = game.sys.items?.upgradeMax?.() || ITEMDATA.UPGRADE_MAX;
    const body = h('div.tw-body');
    const render = () => {
      body.innerHTML = '';
      const st = game.state, it = st.items || {}, gear = st.gear || { weapons: [] };
      const have = (k) => (k === 'essence' ? st.essence || 0 : k === 'salt' ? st.salt || 0 : it[k] || 0);
      // 자유 탐험: 은화와 재료만 든다(경험치·신뢰 조건 없음). 값이 0인 칸은 보이지 않는다.
      const open = isOpen(game);
      const NM = open ? MAT_NAMES_OPEN : MAT_NAMES;
      body.appendChild(h('div.tw-wallet', {}, ...['scrap', 'iceShard', 'salt', 'coreStone', 'essence'].filter((k) => !(open && k === 'essence')).map((k) => h('div.tw-stat', {}, h('span', {}, NM[k]), h('b', {}, num(have(k)))))));
      const trust = st.trust?.soeul || 0;
      gear.weapons.forEach((w, i) => {
        const W = WEAPONS[w.id] || { name: w.id };
        const lv = w.lv || 0;
        const next = lv + 1;
        let info = null;
        try { info = game.sys.items?.upgradeInfo?.(i, { cap }) || null; } catch (_) { info = null; }
        let cost = upgradeCost(next);
        if (info?.cost) { const c = info.cost; cost = { ...(c.mats || {}), ...(c.salt ? { salt: c.salt } : {}), essence: c.essence || 0, trust: c.trust || 0 }; }
        if (cost && open) { cost = { ...cost }; if (!cost.essence) delete cost.essence; delete cost.trust; }
        const apNow = Math.round(info?.apNow ?? weaponAPFallback(w.id, lv, w.settled)), apNext = Math.round(info?.apNext ?? weaponAPFallback(w.id, next, w.settled));
        const card = h('div.tw-card.tw-smith', {}, h('div.nm', {}, `${w.settled ? '정산된 ' : ''}${W.name}${lv ? ` +${lv}` : ''}`),
          h('div.tw-sub', {}, `${open ? '공격력' : 'AP'} ${apNow}${lv < maxLv ? ` → ${apNext}` : ''}`));
        if (!cost || lv >= maxLv) { card.appendChild(h('div.tw-sub', {}, '더 손볼 데가 없다.')); body.appendChild(card); return; }
        const gate = info?.reason === 'cap' || info?.reason === 'tier' ? this._smithGateText(info, cap) : '';
        const lacks = Object.entries(cost).filter(([k]) => k !== 'trust').filter(([k, n]) => have(k) < n);
        const trustLack = open ? false : info ? info.reason === 'trust' : (cost.trust || 0) > trust;
        card.appendChild(h('div.tw-costs', {}, ...Object.entries(cost).filter(([k]) => k !== 'trust').filter(([, n]) => !(open && !n)).map(([k, n]) => h('span.tw-chip' + (have(k) < n ? '.bad' : ''), {}, `${NM[k] || k} ${num(n)}`)),
          cost.trust ? h('span.tw-chip' + (trustLack ? '.bad' : ''), {}, `쇠울음 신뢰 ${cost.trust}`) : null));
        if (gate) card.appendChild(h('div.tw-row.bad', {}, h('span.lbl', { style: { minWidth: '0' } }, gate)));
        card.appendChild(h('button.btn.accent.sm', { disabled: lacks.length || trustLack || gate ? true : false, onclick: () => { if (this._upgrade(i, cost, { cap })) { sfx(game, 'build'); render(); } } }, `+${next} 강화`));
        body.appendChild(card);
      });
      body.appendChild(h('div.tw-fine', {}, open ? `강화 한 단계마다 무기의 기본 공격력이 +${ITEMDATA.UPGRADE_MAX}까지는 10%, 그 위로는 ${Math.round(ITEMDATA.UPGRADE_AP_STEP_HIGH * 100)}% 오른다(능력치로 붙는 몫은 그대로다). 실패는 없고, 가장 높은 단계는 +${maxLv}이다.` : '강화마다 AP +10%. +3부터는 쇠울음의 신뢰가 필요하다.'));
    };
    const el = h('div.panel.tw.tw-shop.ember', {}, isOpen(game) ? head(cap ? '작업대' : '대장간', cap ? `은화와 재료로 무기를 +${cap}까지 강화한다.` : '은화와 재료로 무기를 강화한다.', ref) : head('쇠말의 대장간', '“…두고 가. 해 지기 전에 와.”', ref), body);
    ref.close = this._open(el, { keys: true });
    render();
    game.events.emit('smith:open', {});
  },
  /** 아직 강화할 수 없는 까닭(자유 탐험): 작업대의 한도, 또는 진행 단계 */
  _smithGateText(info, cap) {
    if (info?.reason === 'cap') return `이 작업대에서는 +${cap}까지만 손볼 수 있다. 그 위는 쇠울음, 이끼사원, 빙막의 대장간에서 한다.`;
    if (info?.reason === 'tier') return `아직 이르다. 진행 단계 ${this.game.sys.progress?.tier?.() ?? 1} / ${info.tier}. 레벨을 올리고, 보스를 쓰러뜨리고, 새 지역에 가면 오른다.`;
    return '';
  },
  _upgrade(i, cost, opts = {}) {
    const game = this.game, st = game.state;
    const items = game.sys.items;
    if (items?.upgrade) {
      const r = items.upgrade(i, opts);
      if (r === false || r?.ok === false) { this._msg((isOpen(game) ? this._smithGateText(r, opts.cap) : r?.msg) || { trust: '쇠말이 아직 손대지 않겠다고 한다.', max: '더 손볼 데가 없다.', essence: isOpen(game) ? '경험치가 모자라다.' : '진액이 모자라다.', salt: isOpen(game) ? '은화가 모자라다.' : '소금이 모자라다.' }[r?.reason] || '재료가 모자라다.'); return false; }
      return true;
    }
    const it = st.items;
    for (const [k, n] of Object.entries(cost)) {
      if (k === 'trust') continue;
      const have = k === 'essence' ? st.essence : k === 'salt' ? st.salt : it[k] || 0;
      if (have < n) { this._msg('재료가 모자라다.'); return false; }
    }
    for (const [k, n] of Object.entries(cost)) {
      if (k === 'trust') continue;
      if (k === 'essence') { if (game.sys.stats?.spendEssence) game.sys.stats.spendEssence(n); else st.essence -= n; }
      else if (k === 'salt') { if (game.sys.stats?.spendSalt) game.sys.stats.spendSalt(n); else st.salt -= n; }
      else it[k] -= n;
    }
    st.gear.weapons[i].lv = (st.gear.weapons[i].lv || 0) + 1;
    game.events.emit('gear:upgrade', { index: i, lv: st.gear.weapons[i].lv });
    return true;
  },

  // ------------------------------------------------------------------ shops
  // items.shopList(kind, village) / items.buy(kind, key, opts)가 있으면 가격·재고·결제를 전부 A5에 맡긴다.
  openShop(kind = 'native', opts = {}) {
    return kind === 'maleum' ? this._maleumShop(opts) : this._nativeShop(opts);
  },
  _shopList(kind, village) {
    let list = null;
    try { list = this.game.sys.items?.shopList?.(kind, village) || null; } catch (_) { list = null; }
    return list;
  },
  _reasonText(r) { return { salt: isOpen(this.game) ? '은화 부족' : '소금 부족', owned: '가짐', full: '가득', broke: '결제 수단 부족', trust: '아직 내주지 않는다', none: '없음', sold: '쉬면 다시 들어온다' }[r] || ''; },
  /** 사기 전에 보는 비교(자유 탐험, 아직 없는 장비만). */
  _shopDelta(e) {
    const G = this.game.state?.gear;
    if (!G || e.reason === 'owned') return null;
    if (e.kind === 'weapon') return this._deltaRow({ main: { id: e.id, lv: 0 } }, '쥐면');
    if (e.kind === 'armor') return this._deltaRow({ armor: { head: e.id, body: e.id } }, '입으면');
    if (e.kind === 'charm' && G.charms.includes(null)) return this._deltaRow({ charm: { slot: G.charms.indexOf(null), id: e.id } }, '끼면');
    return null;
  },
  _nativeShop(opts = {}) {
    const game = this.game;
    const ref = {};
    const village = opts.village || 'yeommak';
    const body = h('div.tw-body');
    const order = new Map(); // 자유 탐험: 창을 연 때의 진열 순서. 산 것이 맨 아래로 내려가면 다음 물건이 누르던 자리로 올라와 두 번 누른 손에 팔린다.
    const render = () => {
      body.innerHTML = '';
      const st = game.state;
      const trust = st.trust?.[village] || 0;
      const coin = isOpen(game) ? '은화' : '소금';
      body.appendChild(h('div.tw-wallet', {}, h('div.tw-stat', {}, h('span', {}, coin), h('b', {}, num(st.salt))),
        (st.sugar || 0) >= 50 ? h('div.tw-stat.bad', {}, h('span', {}, '단내'), h('b', {}, '+40%')) : null,
        trust >= 4 ? h('div.tw-stat.good', {}, h('span', {}, '신뢰'), h('b', {}, '−20%')) : null));
      const list = this._shopList('native', village);
      if (list && isOpen(game)) { for (const e of list) if (!order.has(e.key)) order.set(e.key, order.size); list.sort((a, b) => order.get(a.key) - order.get(b.key)); }
      if (list) {
        if (!list.length) body.appendChild(h('div.tw-empty', {}, '내줄 것이 없다고 한다.'));
        let shards = false;
        for (const e of list) {
          if (e.kind === 'shard' && !shards) { shards = true; body.appendChild(h('div.tw-sub', { style: { margin: '.9em 0 .4em' } }, `부적 조각 · 쉴 때마다 합쳐서 ${SHARD_SHOP.perRest}개까지 판다. 이번에 남은 수 ${e.left}.`)); }
          body.appendChild(h('div.tw-card.tw-good', {}, h('div.nm', {}, e.name), h('div.tw-sub', {}, e.desc || ''), this._shopDelta(e),
            h('div.tw-row', {}, h('span.tw-chip', {}, `${coin} ${e.price?.salt == null ? '—' : num(e.price.salt)}`), !e.can && e.reason ? h('span.tw-chip.gray', {}, this._reasonText(e.reason)) : null,
              h('button.btn.sm.accent', { disabled: !e.can, onclick: () => {
                const r = game.sys.items.buy('native', e.key, { village });
                if (!r?.ok) { this._msg(this._reasonText(r?.reason) || '거래가 되지 않았다.'); return; }
                sfx(game, 'pickup'); render();
              } }, '사기'))));
        }
        return;
      }
      for (const g of NATIVE_GOODS) {
        const price = nativePrice(g.price, st.sugar || 0, trust);
        const tr = g.trust ? (st.trust?.[g.trust[0]] || 0) >= g.trust[1] : true;
        const owned = g.armor && (st.gear?.owned?.armor || []).includes(g.armor);
        const capped = g.cap && Object.entries(g.cap).some(([k, n]) => (st.items?.[k] || 0) >= n);
        body.appendChild(h('div.tw-card.tw-good', {}, h('div.nm', {}, g.name), h('div.tw-sub', {}, g.desc),
          h('div.tw-row', {}, h('span.tw-chip', {}, `${coin} ${price}`),
            !tr ? h('span.tw-chip.gray', {}, '아직 내주지 않는다') : null,
            h('button.btn.sm.accent', { disabled: !tr || owned || capped || (st.salt || 0) < price ? true : false, onclick: () => { if (this._buyNative(g, price)) render(); } }, owned ? '가짐' : capped ? '가득' : '사기'))));
      }
    };
    const el = h('div.panel.tw.tw-shop.ember', {}, head(opts.title || SHOP_TITLES[village] || SHOP_TITLES.yeommak, isOpen(game) ? '은화로 거래한다.' : '소금으로 거래한다.', ref), body);
    ref.close = this._open(el, { keys: true });
    render();
    game.events.emit('shop:open', { shop: 'native', village });
  },
  _buyNative(g, price) {
    const game = this.game, st = game.state;
    const ok = game.sys.stats?.spendSalt ? game.sys.stats.spendSalt(price) : (st.salt >= price ? ((st.salt -= price), true) : false);
    if (!ok) { this._msg(isOpen(game) ? '은화가 모자라다.' : '소금이 모자라다.'); return false; }
    this._give(g);
    sfx(game, 'pickup');
    game.events.emit('shop:buy', { shop: 'native', id: g.id, price });
    return true;
  },
  _give(g) {
    const game = this.game, st = game.state;
    const it = st.items;
    for (const [k, n] of Object.entries(g.give || {})) it[k] = Math.min(k === 'oil' ? 100 : 999, (it[k] || 0) + n);
    if (g.id === 'flaskShard' && it.flaskShards >= 2 && (it.flaskMax || 3) < 6) { it.flaskShards -= 2; it.flaskMax = (it.flaskMax || 3) + 1; this._msg('소금물 병이 하나 늘었다.'); }
    const owned = st.gear.owned || (st.gear.owned = { armor: [], charms: [] });
    if (g.armor && !owned.armor.includes(g.armor)) owned.armor.push(g.armor);
    if (g.charm && !owned.charms.includes(g.charm)) owned.charms.push(g.charm);
  },
  _maleumBase() {
    const game = this.game, st = game.state;
    try { const g = game.sys.stats?.grossHpMax?.(); if (g) return g; } catch (_) { /* ignore */ }
    const d = game.sys.stats?.derived;
    return (d?.hpMax || game.player?.hpMax || st.hp?.max || 100) + (st.hp?.maxPenalty || 0);
  },
  _maleumShop() {
    const game = this.game;
    const ref = {};
    const body = h('div.tw-body');
    game.maleum?.say?.('shop.greet');
    const render = () => {
      body.innerHTML = '';
      const st = game.state;
      const spent = st.hp?.shopPenalty ?? st.hp?.shopSpent ?? 0, base = this._maleumBase();
      const cap = Math.floor(base * 0.5);
      body.appendChild(h('div.tw-wallet.sys', {}, h('div.tw-stat', {}, h('span', {}, '결제 수단'), h('b', {}, '최대 체력')),
        h('div.tw-stat', {}, h('span', {}, '누적 결제'), h('b', {}, `${spent} / ${cap}`))));
      const list = this._shopList('maleum');
      const rows = list || MALEUM_GOODS.map((g) => {
        const wid = st.gear?.weapons?.[st.gear.main || 0];
        let reason = null;
        if (!maleumCanPay(spent, g.price, base)) reason = 'broke';
        if (g.kind === 'settle' && wid?.settled) reason = 'owned';
        if ((g.armor && (st.gear?.owned?.armor || []).includes(g.armor)) || (g.charm && (st.gear?.owned?.charms || []).includes(g.charm))) reason = 'owned';
        if (g.cap && Object.entries(g.cap).some(([k, n]) => (st.items?.[k] || 0) >= n)) reason = 'full';
        const name = g.kind === 'settle' ? `정산된 ${WEAPONS[wid?.id]?.name || '무기'}` : g.name;
        return { key: g.id, name, desc: `${g.desc} 반품 불가.`, price: { hp: g.price }, can: !reason, reason, _fallback: g };
      });
      if (rows.length && rows.every((r) => r.reason === 'broke')) { body.appendChild(h('div.tw-sys-empty', {}, '[안내] 결제 수단 부족.')); return; }
      for (const e of rows) {
        body.appendChild(h('div.tw-card.tw-good.sys', {}, h('div.nm', {}, e.name), h('div.tw-sub', {}, e.desc || ''),
          h('div.tw-row', {}, h('span.tw-chip.sys', {}, `최대 체력 −${e.price?.hp ?? '—'}`), !e.can && e.reason ? h('span.tw-chip.gray', {}, this._reasonText(e.reason)) : null,
            h('button.btn.sm.sys', { disabled: !e.can, onclick: () => this._buyMaleum(e, render) }, '결제'))));
      }
      body.appendChild(h('div.tw-fine', {}, '결제된 최대 체력은 되돌아오지 않는다. 원주민이 보고 있을 수 있다.'));
    };
    const el = h('div.panel.tw.tw-shop.sys', {}, head('[안내] 마름 상점', '결제 수단: 최대 체력', ref), body);
    ref.close = this._open(el, { keys: true });
    render();
    game.events.emit('shop:open', { shop: 'maleum' });
  },
  async _buyMaleum(e, render) {
    const game = this.game, st = game.state;
    const price = e.price?.hp || 0;
    const ok = await this.confirm({ text: `'${e.name}' 결제. 최대 체력 −${price}.`, fine: '반품 불가.', yes: '결제', no: '취소', sys: true });
    if (!ok) return;
    if (!e._fallback && game.sys.items?.buy) {
      const r = game.sys.items.buy('maleum', e.key);
      if (!r?.ok) { if (r?.reason !== 'broke') this._msg(this._reasonText(r?.reason) || '결제가 거절되었다.'); render(); return; }
      game.maleum?.say?.('shop.buy', { n: price });
      render();
      return;
    }
    const g = e._fallback;
    if (!maleumCanPay(st.hp.shopSpent || 0, price, this._maleumBase())) { game.maleum?.say?.('shop.closed'); render(); return; }
    if (game.sys.stats?.penalizeMaxHp) game.sys.stats.penalizeMaxHp(price, 'shop');
    else st.hp.maxPenalty = (st.hp.maxPenalty || 0) + price;
    if (g.kind === 'settle') { const w = st.gear.weapons[st.gear.main || 0]; if (w) w.settled = true; game.events.emit('gear:change', { settled: st.gear.main || 0 }); }
    else this._give(g);
    if (game.sys.stats?.addSugar) game.sys.stats.addSugar(2, 'shop');
    else { st.sugar = Math.min(100, (st.sugar || 0) + 2); game.events.emit('sugar', { v: st.sugar, delta: 2 }); }
    st.hp.shopSpent = (st.hp.shopSpent || 0) + price;
    game.maleum?.stack?.([{ key: 'shop.buy', vars: { n: price } }, 'shop.noreturn']);
    game.events.emit('shop:buy', { shop: 'maleum', id: g.id, price: { hp: price } });
    render();
  },

  // ------------------------------------------------------------------ demo end
  /** cutscenes가 3화 끝(?demo=1)에서 부르는 이름. */
  demoEnd() { return this.showDemoEnd(); },
  /** 저장 상태에서 M06(첫 숙성)을 끝난 것으로 적는다: 불러오면 firstRipen이 다시 돌지 않고 4화(M07)가 열린다. */
  _markChapter3Done() {
    const game = this.game, st = game.state;
    if (!st || !st.flags) return;
    const set = (k, v) => { if (typeof game.setFlag === 'function') game.setFlag(k, v); else st.flags[k] = v; };
    set('ripen.firstDone', true);
    set('ch3.end.seen', true);
    set('ch3.done', true);
    if (st.flags['q.M06'] !== 'done') set('q.M06', 'done');
    if (st.quests && typeof st.quests === 'object') {
      const qs = st.quests.M06 || (st.quests.M06 = { s: 0, v: {} });
      qs.s = Math.max(qs.s | 0, 1);
      if (st.quests._track === 'M06') st.quests._track = null;
    }
    if ((st.chapter || 1) < 3) st.chapter = 3;
  },
  showDemoEnd() {
    const game = this.game, st = game.state;
    const KEY = 'windfall.demo.stats';
    let agg = { runs: 0, byeongtae: 0, boreum: 0, yunchae: 0, none: 0 };
    try { agg = { ...agg, ...(JSON.parse(localStorage.getItem(KEY) || '{}')) }; } catch (_) { /* storage blocked */ }
    const f = (k) => !!(st.flags[`help.${k}`] || st.flags[`ch2.help.${k}`] || st.flags[`M02.${k}`]);
    const helped = ['byeongtae', 'boreum', 'yunchae'].filter(f);
    if (!st.flags['demo.counted']) {
      st.flags['demo.counted'] = true;
      agg.runs++;
      for (const k of helped) agg[k]++;
      if (!helped.length) agg.none++;
      try { localStorage.setItem(KEY, JSON.stringify(agg)); } catch (_) { /* ignore */ }
    }
    const names = { byeongtae: '노병태를 업었다', boreum: '강보름에게 병을 나눴다', yunchae: '윤채를 끌어냈다', none: '아무도 돕지 않았다' };
    const pct = (n) => (agg.runs ? Math.round((n / agg.runs) * 100) : 0);
    const ref = {};
    const codeBox = h('textarea.tw-codebox', { readonly: true, rows: 3, placeholder: '세이브 코드' });
    const el = h('div.panel.tw.tw-demo', {},
      h('div.tw-demo-head', {}, h('div.t', {}, '제3화 끝'), h('div.mr-line.s3', {}, h('span.mr-h', {}, '[수확]'), ' 수확 대상으로 등록되었습니다.')),
      h('div.tw-body', {},
        h('div.tw-sec', {}, h('h3', {}, '선별 선택 통계', h('span.tw-count', {}, `이 기기 ${agg.runs}회`)),
          ...['byeongtae', 'boreum', 'yunchae', 'none'].map((k) => h('div.tw-statbar' + ((k === 'none' ? !helped.length : helped.includes(k)) ? '.me' : ''), {},
            h('span.nm', {}, names[k]), h('span.bar', {}, h('i', { style: { width: `${pct(agg[k])}%` } })), h('span.v', {}, `${pct(agg[k])}%`)))),
        h('div.tw-sec', {}, h('h3', {}, '이어서'), h('div.tw-sub', {}, '본편에서 세이브 코드로 이어 할 수 있다. 4화 「소금값」부터.'),
          codeBox,
          h('div.tw-row', {},
            h('button.btn.sm', { onclick: async () => { const c = await exportSaveCode(st); codeBox.value = c; const ok = await copyText(c); this._msg(ok ? '세이브 코드를 복사했다.' : '코드 창에서 직접 복사할 것.'); } }, '세이브 코드 발급'),
            h('button.btn.sm.accent', { disabled: !DEMO_LINKS.wishlist, onclick: () => { if (DEMO_LINKS.wishlist) window.open(DEMO_LINKS.wishlist, '_blank', 'noopener'); } }, DEMO_LINKS.wishlist ? '위시리스트에 담기' : '위시리스트(출시 준비 중)')))),
      h('div.tw-foot', {}, h('button.btn.ghost.sm', { onclick: () => { ref.close(); this.returnToTitle(); } }, '타이틀로')));
    // 데모 끝은 firstRipen(M06 'ripen' 단계) 스크립트 안에서 열린다. 그대로 저장하면 불러올 때 첫 숙성이
    // 다시 돌아간다(공짜 진액 + 두 번째 강제 숙성). 저장·세이브 코드 전에 3화를 끝난 것으로 적는다.
    this._markChapter3Done();
    try { game.save(); } catch (_) { /* ignore */ }
    ref.close = this._open(el, { escClose: false });
    game.events.emit('demo:end', { helped });
  },
};

function game_flushCodes(game) { try { game?.sys?.codes?.flushPending?.(); } catch (_) { /* codes 없음 */ } }
