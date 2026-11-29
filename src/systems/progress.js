// 진행도 서비스: 화 번호 대신 "지금 세계가 얼마나 열렸는가"를 한곳에서 답한다(docs/OPEN_WORLD.md).
//
// 모드: state.mode = 'open'(자유 탐험, 새 게임 기본) | 'story'(10화 이야기, 구판). 필드가 없는 state는 이야기 모드로 본다.
//   isOpen(game)      — 순수 함수. 다른 시스템은 이것 하나로 이야기 전용 동작을 끈다(progress 시스템이 없는 테스트에서도 동작).
//   chapterEq(game)   — 화 번호가 필요한 옛 공식(정예 확률·연출가 난이도)에 넣는 값. 이야기: state.chapter, 자유 탐험: 단계에서 환산.
//
// 단계 tier() 1..6 (자유 탐험):
//   p = 0.5 × min(1, (레벨 − 1) / 20) + 0.3 × (쓰러뜨린 보스 / 4) + 0.2 × ((발견한 지역 − 1) / 5)
//   tier = 1 + floor(5 × p), 1..6 으로 자른다.            이야기 모드: ceil(화 / 2), 1..6.
//   예) 레벨 1·보스 0·지역 1 → 1 / 레벨 8·보스 1·지역 3 → 2 / 레벨 12·보스 2·지역 4 → 3 / 레벨 16·보스 3·지역 5 → 4
//       레벨 20·보스 3·지역 6 → 5 / 레벨 21·보스 4·지역 6 → 6
//   단계 → 환산 화(chapterEq): 3, 4, 6, 7, 9, 10 (정예는 처음부터 나오고, 3단계부터 접사 둘이 붙을 수 있다).
//
// API (game.sys.progress):
//   isOpenWorld(), tier(), chapterEq(), level(), bossesDown(), bossDown(id), bossKills(id), regionsDiscovered(), discoverRegion(id),
//   regionLevel(regionId) → 권장 레벨(지역 배율 REGION_MUL 순위 × 3 + 1 = 1, 4, 7, 10, 13, 16), regionLevelRange(id) → [아래, 위],
//   abyssOpen(), beaconsLit(), objectives() → [{id, label, cur, max, done, text}], ui() → {mode, level, xp, xpNext, canLevelUp, coins, tier, objectives, xpDrop},
//   xpDrop() → {x, z, xp, space} | null, startOpenGame(), showHint(), hudWidget(false 로 두면 이 파일의 HUD 한 줄을 끈다)
// 이벤트: 'region:discover' {id, name, level}, 'progress:tier' {tier, old}, 'progress:ending' {}.
import { REGION_MUL } from '../data/enemies.js';
import { REGIONS } from '../data/regions.js';
import { regionAt } from '../world/heightfield.js';
import { levelNeed, ripenNeed, OPEN_LEVEL_MAX, RIPEN_MAX } from '../data/memories.js';

export const MAIN_BOSSES = ['scale', 'neulbom', 'minkyu', 'root'];
export const ABYSS_BOSSES_NEEDED = 3;
export const BEACON_COUNT = 5;
export const OPEN_START_SITE = 'first';
export const OPEN_START_HOUR = 9;
export const OPEN_PLAYER_NAME = '여행자';
const TIER_CHAPTER = [3, 4, 6, 7, 9, 10];
const END_DELAY = 5; // 최종 보스를 쓰러뜨린 뒤 끝 카드가 뜨기까지(초)
const HAS_DOM = typeof document !== 'undefined' && typeof document.createElement === 'function';

/** 자유 탐험 모드인가. state.mode가 없으면(옛 세이브·테스트용 state) 이야기 모드다. */
export const isOpen = (game) => game?.state?.mode === 'open';

/** 단계 공식(순수). level 1.., bosses 0..4, regions 0..6 */
export function tierFrom(level = 1, bosses = 0, regions = 1) {
  const p = 0.5 * Math.min(1, Math.max(0, (level - 1) / 20)) + 0.3 * Math.min(1, Math.max(0, bosses / MAIN_BOSSES.length)) + 0.2 * Math.min(1, Math.max(0, (regions - 1) / 5));
  return Math.max(1, Math.min(6, 1 + Math.floor(5 * p + 1e-9)));
}
/** 지역 권장 레벨: 지역 배율(REGION_MUL)이 낮은 순서대로 1, 4, 7, 10, 13, 16. */
export function regionLevelOf(regionId) {
  const i = Math.max(0, Math.min(REGION_MUL.length - 1, regionId | 0));
  let rank = 0;
  for (const m of REGION_MUL) if (m < REGION_MUL[i]) rank++;
  return 1 + rank * 3;
}
function bossCount(st) {
  if (!st) return 0;
  let n = 0;
  for (const id of MAIN_BOSSES) if ((st.progress?.bosses?.[id] | 0) > 0 || st.flags?.['boss.' + id + '.dead']) n++;
  return n;
}
function tierOfState(st) {
  if (!st) return 1;
  if (st.mode !== 'open') return Math.max(1, Math.min(6, Math.ceil((st.chapter || 1) / 2)));
  return tierFrom(st.ripen || 1, bossCount(st), Math.max(1, st.progress?.regions?.length || 1));
}
/** 화 번호가 필요한 옛 공식에 넣는 값. */
export function chapterEq(game) {
  const st = game?.state;
  if (!st) return 1;
  if (st.mode !== 'open') return st.chapter || 1;
  return TIER_CHAPTER[tierOfState(st) - 1];
}

const HINT_LINES = [
  'WASD 이동 · Shift 달리기 · Space 구르기 · Alt 점프, 공중에서 Alt를 다시 누르면 활공한다',
  '좌클릭 약공격 · 우클릭 강공격 · F 막기 · C 회복 병 · 휠 버튼 조준 고정',
  'E 쉼터에서 쉬고 레벨을 올린다 · M 지도 · Tab 가방',
];

export const progressSystem = {
  name: 'progress',
  hudWidget: true,
  _t: 0, _endT: 0, _hintT: 0, _lastTier: 0, _questKey: null, _wKey: '',

  init(game) {
    this.game = game;
    const ev = game.events;
    ev.on('boss:dead', (p) => this._onBossDead(p));
    ev.on('game:play', () => { if (this._hintPending && this.isOpenWorld()) { this._hintPending = false; this.showHint(); } });
    ev.on('rest:discover', () => { this._questKey = null; });
  },

  // ------------------------------------------------------------------ 조회
  isOpenWorld() { return isOpen(this.game); },
  tier() { return tierOfState(this.game?.state); },
  chapterEq() { return chapterEq(this.game); },
  level() { return this.game?.state?.ripen || 1; },
  bossesDown() { return bossCount(this.game?.state); },
  bossDown(id) { const st = this.game?.state; return !!((st?.progress?.bosses?.[id] | 0) > 0 || st?.flags?.['boss.' + id + '.dead']); },
  bossKills(id) { return this.game?.state?.progress?.bosses?.[id] | 0; },
  regionsDiscovered() { return (this.game?.state?.progress?.regions || []).slice(); },
  regionLevel(regionId) { return regionLevelOf(regionId); },
  regionLevelRange(regionId) { const lo = regionLevelOf(regionId); return [lo, lo + 4]; },
  beaconsLit() { let n = 0; const f = this.game?.state?.flags || {}; for (let i = 1; i <= BEACON_COUNT; i++) if (f['beacon.' + i]) n++; return n; },
  /** 최종 던전(깊은목)이 열렸는가. 자유 탐험: 보스 3체. 이야기 모드는 abyss.isOpen()이 따로 판단한다. */
  abyssOpen() { return this.bossesDown() >= ABYSS_BOSSES_NEEDED; },
  xpNeed() {
    const st = this.game.state, L = st.ripen || 1;
    return this.isOpenWorld() ? levelNeed(L) : ripenNeed(L);
  },
  xpDrop() {
    const M = this.game?.state?.mark;
    return M && Number.isFinite(M.x) ? { x: M.x, y: M.y, z: M.z, xp: Math.round(M.essence || 0), space: M.space || 'world' } : null;
  },
  objectives() {
    const b = this.bossesDown(), bc = this.beaconsLit();
    const rootDown = this.bossDown('root');
    const open = this.abyssOpen();
    // 깊은목 안: 지금 몇 층인지와 할 일(아래로 내려간다 / 뿌리에 도전한다)
    let fl = 0;
    try { fl = this.game?.interior?.abyss ? (this.game.sys.abyss?.floor | 0) : 0; } catch (_) { fl = 0; }
    // 층마다 어디로 가는지는 abyss.guide()가 준다(B3: 선로를 따라 터널 끝 구멍으로). 없으면 '아래로 내려간다'.
    let guide = null;
    try { guide = fl > 0 ? this.game.sys.abyss?.guide?.() || null : null; } catch (_) { guide = null; }
    const deep = fl > 0 && (!rootDown || fl < 4) ? (fl >= 4 ? '뿌리에 도전한다 (B4/4)' : `${guide?.text || '아래로 내려간다'} (B${fl}/4)`) : null;
    return [
      { id: 'boss', label: '보스', cur: b, max: MAIN_BOSSES.length, done: b >= MAIN_BOSSES.length, text: `보스 ${b}/${MAIN_BOSSES.length}` },
      { id: 'beacon', label: '봉화', cur: bc, max: BEACON_COUNT, done: bc >= BEACON_COUNT, text: `봉화 ${bc}/${BEACON_COUNT}` },
      { id: 'final', label: '최종 던전', cur: Math.min(b, ABYSS_BOSSES_NEEDED), max: ABYSS_BOSSES_NEEDED, done: rootDown,
        text: deep ? `최종 던전: ${deep}` : rootDown ? '최종 던전: 끝냈다' : deep ? `최종 던전: ${deep}` : open ? '최종 던전: 열렸다 (섬 한가운데 깊은목)' : `최종 던전: 보스 ${ABYSS_BOSSES_NEEDED}체 필요 (${Math.min(b, ABYSS_BOSSES_NEEDED)}/${ABYSS_BOSSES_NEEDED})` },
    ];
  },
  /** HUD·메뉴가 읽는 묶음(표시 담당용). */
  ui() {
    const st = this.game.state, open = this.isOpenWorld();
    const L = st.ripen || 1, need = this.xpNeed();
    let can = false;
    try { can = !!this.game.sys.stats?.canLevelUp?.(); } catch (_) { can = false; }
    return {
      mode: open ? 'open' : 'story', level: L, levelMax: open ? OPEN_LEVEL_MAX : RIPEN_MAX, xp: Math.round(st.essence || 0), xpNext: need, canLevelUp: can,
      coins: Math.round(st.salt || 0), tier: this.tier(), objectives: open ? this.objectives() : [], xpDrop: open ? this.xpDrop() : null,
    };
  },

  // ------------------------------------------------------------------ 기록
  _P(state) {
    const st = state || this.game.state;
    if (!st.progress || typeof st.progress !== 'object') st.progress = {};
    const P = st.progress;
    if (!Array.isArray(P.regions)) P.regions = [];
    for (const k of ['bosses', 'sites', 'hints']) if (!P[k] || typeof P[k] !== 'object') P[k] = {};
    return P;
  },
  /** 지역을 발견한 것으로 적는다. 새로 적었으면 true. */
  discoverRegion(id, silent = false) {
    id |= 0;
    if (id < 0 || id >= REGIONS.length) return false;
    const P = this._P();
    if (P.regions.includes(id)) return false;
    P.regions.push(id);
    const R = REGIONS[id], lv = this.regionLevelRange(id);
    this.game.events.emit('region:discover', { id, name: R?.name || '', level: lv[0] });
    // 지역 이름 띠는 collect가 한 번만 띄운다(처음이면 '발견: ○○' + 권장 레벨). 여기서 또 띄우면 띠가 두 번 바뀐다.
    this._checkTier();
    return true;
  },
  _onBossDead(p) {
    const id = p?.id;
    if (!MAIN_BOSSES.includes(id)) return;
    const P = this._P();
    P.bosses[id] = (P.bosses[id] | 0) + 1;
    this._questKey = null;
    this._checkTier();
    if (!this.isOpenWorld()) return;
    const b = this.bossesDown();
    if (P.bosses[id] === 1 && b === ABYSS_BOSSES_NEEDED && id !== 'root') {
      this.game.sys.hud?.loot?.({ tier: 'epic', tag: '최종 던전', text: '깊은목이 열렸다', sub: '섬 한가운데 구덩이로 내려간다', big: true });
    }
    if (id === 'root' && !P.ended) this._endT = END_DELAY;
  },
  _checkTier() {
    const t = this.tier();
    if (this._lastTier && t !== this._lastTier) this.game.events.emit('progress:tier', { tier: t, old: this._lastTier });
    this._lastTier = t;
  },

  // ------------------------------------------------------------------ 새 게임(자유 탐험)
  /**
   * game.newGame()이 모든 onNewGame 뒤에 부른다. 프롤로그 없이 첫 쉼터 앞, 낮, 시작 무기(쇠파이프)와 병 3개, 활공 가능.
   * 활공은 플래그 'ability.cloak'으로 준다(contracts._applyAbilities가 이 플래그를 보고 유지한다).
   */
  startOpenGame() {
    const g = this.game, st = g.state;
    if (!isOpen(g)) return false;
    const P = this._P(st);
    st.flags['ability.cloak'] = true;
    st.flags['ripen.unlocked'] = true;
    if (g.player?.abilities) g.player.abilities.cloak = true;
    // 시작 장비: 쇠파이프 한 자루(이미 있으면 그대로), 회복 병은 newState 기본값(3)
    if (!st.gear.weapons.length) st.gear.weapons.push({ id: 'pipe', lv: 0 });
    // 첫 쉼터: 밝혀져 있고 발견되어 있다
    st.rest = st.rest || { last: OPEN_START_SITE, visited: [] };
    st.rest.last = OPEN_START_SITE;
    if (!Array.isArray(st.rest.visited)) st.rest.visited = [];
    if (!st.rest.visited.includes(OPEN_START_SITE)) st.rest.visited.push(OPEN_START_SITE);
    P.sites[OPEN_START_SITE] = true;
    st.time = OPEN_START_HOUR;
    if (g.sky) { g.sky.hours = OPEN_START_HOUR; g.sky.paused = false; }
    const RS = g.sys.restSites;
    let sp = null;
    try { sp = RS?.spawnFor?.(OPEN_START_SITE) || null; } catch (_) { sp = null; }
    const p = g.player;
    if (sp && p?.teleport) {
      p.teleport(sp.x, sp.y, sp.z, sp.yaw);
      p.safe?.set?.(sp.x, sp.y, sp.z);
      st.player.pos = [sp.x, sp.y, sp.z]; st.player.safe = [sp.x, sp.y, sp.z]; st.player.yaw = sp.yaw;
      try { g.terrain?.buildAll?.(sp.x, sp.z); } catch (_) { /* no terrain (tests) */ }
      g.rig?.snap?.(p);
    }
    try { this.discoverRegion(regionAt(p.pos.x, p.pos.z), true); } catch (_) { this.discoverRegion(0, true); }
    this._lastTier = this.tier();
    this._hintPending = true;
    this._questKey = null;
    return true;
  },
  onNewGame(state, game) {
    this._P(state);
    this._endT = 0; this._loadedEnded = false; this._questKey = null; this._wKey = ''; this._lastTier = tierOfState(state);
    this._hideHint();
    this._syncHudMode();
  },
  onLoad(state, game) {
    const P = this._P(state);
    this._endT = 0; this._questKey = null; this._wKey = ''; this._lastTier = tierOfState(state);
    this._hideHint();
    if (isOpen(game)) {
      // 활공은 언제나 있다. 옛 진행 기록이 비어 있으면 플래그에서 채운다.
      state.flags['ability.cloak'] = true;
      if (game.player?.abilities) game.player.abilities.cloak = true;
      for (const id of MAIN_BOSSES) if (state.flags['boss.' + id + '.dead'] && !(P.bosses[id] > 0)) P.bosses[id] = 1;
      for (const id of state.rest?.visited || []) P.sites[id] = true;
      // 쓰러뜨린 보스의 플래그를 다시 세운다(재도전 중에 저장된 기록이 보스를 되살리지 않게)
      for (const id of MAIN_BOSSES) if (P.bosses[id] > 0 && !state.flags['boss.' + id + '.dead']) state.flags['boss.' + id + '.dead'] = true;
      // 끝을 본 기록: '다음 회차'가 열려 있어야 한다. 카드가 떠 있을 때 닫은 기록이면 최종 던전 바닥에서 시작하지 않게 지상으로 올린다(update에서).
      if (P.ended && !state.ending) state.ending = 'open';
      this._loadedEnded = !!P.ended;
    }
    this._syncHudMode();
  },
  /** 끝 카드의 조건을 기록에서 다시 읽는다: 뿌리를 쓰러뜨렸는데 아직 끝을 보지 않았으면 타이머를 건다(불러오기·일시정지로 타이머가 사라져도 다시 걸린다). */
  _armEnding() {
    if (this._endT > 0 || !this.isOpenWorld()) return false;
    const P = this._P();
    if (P.ended || !this.bossDown('root')) return false;
    this._endT = END_DELAY;
    return true;
  },
  /** 최종 던전(뿌리의 자리) 안에 서 있는가 */
  _inRootArena() {
    const g = this.game, p = g.player;
    if (!p || !(g.interior || g.physics?.interior)) return false;
    let A = null;
    try { A = g.sys.abyss?.arena?.(4) || null; } catch (_) { A = null; }
    if (!A) return !!g.interior?.abyss;
    return Math.hypot(p.pos.x - A.x, p.pos.z - A.z) < (A.r || 30) + 12 && Math.abs(p.pos.y - A.y) < 40;
  },
  /** 마지막으로 쉰 지상 쉼터(없으면 끝불 오두막)로 돌려보낸다. 최종 던전 바닥에 갇히지 않게. */
  _toSurface() {
    const g = this.game;
    try {
      const RS = g.sys.restSites, last = RS?.lastSite?.();
      const target = last && last.interior == null ? last.id : 'endfire';
      RS?.discover?.(target);
      if (g.state.rest && (!last || last.interior != null)) g.state.rest.last = target;
      if (g.interior || g.physics?.interior) RS?.placePlayer?.(target);
      return target;
    } catch (e) { console.error('[progress ending]', e); return null; }
  },

  // ------------------------------------------------------------------ 끝(자유 탐험): 최종 보스를 쓰러뜨린 뒤의 카드
  _showEnding() {
    const g = this.game, st = g.state, P = this._P();
    if (P.ended) return;
    P.ended = true;
    // state.ending이 있어야 쉼터 메뉴의 '다음 회차'(loot.canNextCycle)가 열린다
    if (!st.ending) st.ending = 'open';
    g.events.emit('progress:ending', {});
    g.save?.();
    if (!HAS_DOM || !g.ui?.openModal) return;
    this._css();
    const mins = Math.round((st.playTime || 0) / 60);
    let pois = null;
    try { const L = g.sys.pois?.list?.() || []; if (L.length) pois = `${L.filter((x) => x.cleared).length} / ${L.length}`; } catch (_) { pois = null; }
    const row = (k, v) => { const d = document.createElement('div'); d.className = 'ow-end-row'; const a = document.createElement('span'); a.textContent = k; const b = document.createElement('b'); b.textContent = v; d.append(a, b); return d; };
    const panel = document.createElement('div');
    panel.className = 'ow-end';
    const h2 = document.createElement('h2'); h2.textContent = '끝';
    const sub = document.createElement('div'); sub.className = 'ow-end-sub'; sub.textContent = '깊은목의 뿌리를 쓰러뜨렸다. 섬은 그대로 남아 있고, 가 보지 않은 곳도 남아 있다.';
    const rows = document.createElement('div'); rows.className = 'ow-end-rows';
    rows.append(row('레벨', String(st.ripen || 1)), row('보스', `${this.bossesDown()} / ${MAIN_BOSSES.length}`), row('봉화', `${this.beaconsLit()} / ${BEACON_COUNT}`));
    if (pois) rows.append(row('탐험 장소', pois));
    rows.append(row('쓰러진 횟수', String(st.ledger?.deaths || 0)), row('걸린 시간', `${Math.floor(mins / 60)}시간 ${mins % 60}분`));
    const credit = document.createElement('div'); credit.className = 'ow-end-credit'; credit.textContent = 'WINDFALL · 자유 탐험';
    const btns = document.createElement('div'); btns.className = 'ow-end-btns';
    const mk = (text, fn) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.addEventListener('click', fn); return b; };
    let close = () => {};
    const leave = () => {
      close();
      // 최종 던전 바닥에 갇히지 않게 마지막으로 쉰 지상 쉼터로 돌려보낸다
      this._toSurface();
      g.save?.();
    };
    btns.append(mk('계속 탐험', leave));
    if (g.sys.loot?.canNextCycle?.()) {
      let armed = false;
      const nb = mk('다음 회차', () => {
        if (!armed) { armed = true; nb.textContent = '확정: 다음 회차를 시작한다'; note.textContent = '레벨과 장비는 처음으로 돌아간다. 부적과 사냥 기록은 남고, 적은 1.4배 강해진다.'; return; }
        close();
        try { g.sys.loot.startNextCycle(); } catch (e) { console.error('[progress next cycle]', e); }
      });
      btns.append(nb);
    }
    const note = document.createElement('div'); note.className = 'ow-end-note'; note.textContent = '다음 회차는 쉼터 메뉴에서도 시작할 수 있다.';
    panel.append(h2, sub, rows, credit, btns, note);
    close = g.ui.openModal(panel, { escClose: false });
  },

  // ------------------------------------------------------------------ 조작 안내 3줄
  showHint(sec = 40) {
    if (!HAS_DOM || !this.game.ui?.root) return;
    this._css();
    if (!this.hintEl) {
      this.hintEl = document.createElement('div');
      this.hintEl.className = 'ow-hint';
      for (const l of HINT_LINES) { const d = document.createElement('div'); d.textContent = l; this.hintEl.appendChild(d); }
      this.game.ui.root.appendChild(this.hintEl);
    }
    this.hintEl.classList.add('on');
    this._hintT = sec;
    this._P().hints.controls = true;
  },
  _hideHint() { this._hintT = 0; this._hintPending = false; if (this.hintEl) this.hintEl.classList.remove('on'); },

  // ------------------------------------------------------------------ HUD: 레벨·경험치·은화 한 줄, 목표 추적
  /** 당도 줄은 자유 탐험에서 숨긴다(hud.js를 고치지 않고 여기서 가린다). */
  _syncHudMode() {
    const hud = this.game.sys?.hud;
    if (!HAS_DOM || !hud?.tl) return;
    const open = this.isOpenWorld();
    const sugarRow = hud.sgBar?.parentNode;
    if (sugarRow?.style) sugarRow.style.display = open ? 'none' : '';
    if (this.rowEl) this.rowEl.style.display = open && this.hudWidget ? '' : 'none';
    if (!open) { if (this._questKey) { hud.setQuest?.('', ''); } this._questKey = null; hud.setMarker?.('xpdrop', null); }
  },
  _hudRow(game) {
    const hud = game.sys.hud;
    if (!HAS_DOM || !hud?.tl || !this.hudWidget) { if (this.rowEl) this.rowEl.style.display = 'none'; return; }
    if (!this.rowEl) {
      this._css();
      this.rowEl = document.createElement('div');
      this.rowEl.className = 'ow-row';
      this.rowEl.innerHTML = '<span class="lv"></span><span class="xpb"><i></i></span><span class="xp"></span><span class="coin"></span><span class="up">쉼터에서 레벨 업</span>';
      const sugarRow = hud.sgBar?.parentNode;
      if (sugarRow && sugarRow.parentNode === hud.tl) hud.tl.insertBefore(this.rowEl, sugarRow.nextSibling); else hud.tl.appendChild(this.rowEl);
      this._syncHudMode();
    }
    const u = this.ui();
    const key = `${u.level}|${u.xp}|${u.xpNext}|${u.coins}|${u.canLevelUp ? 1 : 0}`;
    if (key === this._wKey) return;
    this._wKey = key;
    const q = (s) => this.rowEl.querySelector(s);
    q('.lv').textContent = `레벨 ${u.level}`;
    q('.xp').textContent = Number.isFinite(u.xpNext) ? `경험치 ${u.xp.toLocaleString()} / ${u.xpNext.toLocaleString()}` : `경험치 ${u.xp.toLocaleString()}`;
    q('.xpb i').style.width = `${Number.isFinite(u.xpNext) && u.xpNext > 0 ? Math.min(100, (u.xp / u.xpNext) * 100) : 100}%`;
    q('.coin').textContent = `은화 ${u.coins.toLocaleString()}`;
    this.rowEl.classList.toggle('can', !!u.canLevelUp);
  },
  /** 추적 칸(화면 오른쪽 위): 주 목표(보스·봉화 한 줄 + 최종 던전 한 줄)와 받은 게시판 의뢰를 3개까지 함께 쓴다. */
  _tracker(game) {
    const hud = game.sys.hud;
    if (!hud?.setQuest) return;
    const O = this.objectives();
    let act = [];
    const BS = game.sys.bounties;
    try { act = (BS?.active?.() || []).slice(0, 3); } catch (_) { act = []; }
    const bl = act.map((b) => { const D = BS.describe(b); return `의뢰 · ${D.title}${D.progress ? ` (${D.progress})` : ''}`; });
    const key = O.map((o) => o.text).join('|') + '#' + bl.join('|');
    const empty = hud.questEl ? hud.questEl.childElementCount === 0 : this._questKey == null;
    if (key === this._questKey && !empty) return;
    this._questKey = key;
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const head = O.filter((o) => o.id !== 'final');
    const fin = O.find((o) => o.id === 'final');
    let html = `<div class="ow-obj">${head.map((o) => `<span class="${o.done ? 'done' : ''}">${esc(o.text)}</span>`).join(' · ')}</div>`;
    if (fin) html += `<div class="ow-obj${fin.done ? ' done' : ''}">${esc(fin.text)}</div>`;
    html += bl.map((t) => `<div class="ow-obj ow-bounty">${esc(t)}</div>`).join('');
    hud.setQuest('목표', html);
  },
  _xpMarker(game) {
    const hud = game.sys.hud;
    if (!hud?.setMarker) return;
    const D = this.xpDrop();
    const here = D && D.space === (game.interior?.abyss ? 'abyss' : game.interior?.echo ? 'echo' : 'world');
    const k = here ? `${Math.round(D.x)}:${Math.round(D.z)}:${D.xp}` : '';
    if (k === this._xpKey) return;
    this._xpKey = k;
    hud.setMarker('xpdrop', here ? { x: D.x, z: D.z, icon: '✦', color: '#d9c27a', label: `떨어뜨린 경험치 ${D.xp}` } : null);
  },
  /** 깊은목 안: 아래층으로 가는 구멍을 나침반에 띄운다(abyss.guide()). */
  _abyssMarker(game) {
    const hud = game.sys.hud;
    if (!hud?.setMarker) return;
    let G = null;
    try { G = game.sys.abyss?.guide?.() || null; } catch (_) { G = null; }
    const k = G ? `${G.k}:${G.x}:${G.z}` : '';
    if (k === this._abyssKey) return;
    this._abyssKey = k;
    hud.setMarker('abyssNext', G ? { x: G.x, z: G.z, icon: '▼', color: '#cfe3ff', label: G.label } : null);
  },

  update(dt, game) {
    if (!isOpen(game)) return;
    if (this.hintEl && this._hintT > 0 && game.mode === 'play') { this._hintT -= dt; if (this._hintT <= 0) this.hintEl.classList.remove('on'); }
    // 조작 안내는 창(일시정지·책·쉼터 메뉴·상점) 위에 그려지지 않는다
    if (this.hintEl) { const hide = !!game.ui?.modalOpen || game.mode !== 'play' || game.cutsceneDepth > 0; if (hide !== this._hintHid) { this._hintHid = hide; this.hintEl.classList.toggle('hid', hide); } }
    if (game.mode !== 'play') return;
    if (this._loadedEnded) {
      // 끝을 본 기록을 최종 던전 바닥에서 불러왔다(끝 카드가 떠 있을 때 닫았다): 지상 쉼터로 올린다
      this._loadedEnded = false;
      if (this._inRootArena() && !game.sys.bosses?.active) { this._toSurface(); game.save?.(); }
    }
    if (this._endT > 0 && !game.ui?.modalOpen && !game.sys.bosses?.active && game.player?.state !== 'dead') { this._endT -= dt; if (this._endT <= 0) this._showEnding(); }
    this._t -= dt;
    if (this._t > 0) return;
    this._t = 0.5;
    this._armEnding();
    const p = game.player;
    if (p && !game.interior && !game.physics?.interior) {
      let r = -1;
      try { r = regionAt(p.pos.x, p.pos.z); } catch (_) { r = -1; }
      if (r >= 0) this.discoverRegion(r);
    }
    this._checkTier();
    this._hudRow(game);
    this._tracker(game);
    this._xpMarker(game);
    this._abyssMarker(game);
  },

  _css() {
    if (!HAS_DOM || this._cssDone || !document.head) return;
    this._cssDone = true;
    const s = document.createElement('style');
    s.id = 'ow-progress-css';
    s.textContent = `
      .ow-row{display:flex;align-items:center;gap:10px;margin-top:5px;font-size:13px;letter-spacing:.3px;color:#d8cfc2;text-shadow:0 1px 2px rgba(0,0,0,.8);white-space:nowrap}
      .ow-row .lv{font-weight:600;color:#efe6d6}
      .ow-row .xpb{display:inline-block;width:92px;height:5px;background:rgba(0,0,0,.5);border:1px solid rgba(216,207,194,.3)}
      .ow-row .xpb i{display:block;height:100%;background:#b9a36a}
      .ow-row .xp{opacity:.85}
      .ow-row .coin{color:#cfd3d8}
      .ow-row .up{display:none;color:#e0b25a;border:1px solid rgba(224,178,90,.6);padding:0 6px;font-size:12px}
      .ow-row.can .up{display:inline-block}
      .ow-row.can .xpb i{background:#e0b25a}
      .ow-obj{line-height:1.55}
      .ow-obj.done{opacity:.5;text-decoration:line-through}
      .ow-hint{position:fixed;left:50%;top:92px;transform:translateX(-50%);max-width:min(880px,92vw);padding:10px 16px;background:rgba(12,12,14,.72);border:1px solid rgba(216,207,194,.28);color:#e2dacb;font-size:14px;line-height:1.7;text-align:center;pointer-events:none;opacity:0;transition:opacity .6s;word-break:keep-all;z-index:6}
      .ow-hint.on{opacity:1}
      .ow-hint.hid{display:none}
      .ow-obj span.done{opacity:.5;text-decoration:line-through}
      .ow-obj.ow-bounty{color:#d9c98f;font-size:.94em}
      .ow-end{width:min(480px,92vw);padding:26px 28px 22px;background:rgba(14,13,12,.96);border:1px solid #6b5a42;color:#e2dacb;text-align:center;box-shadow:0 16px 60px rgba(0,0,0,.7)}
      .ow-end h2{margin:0 0 8px;font-size:30px;letter-spacing:.4em;font-weight:500;padding-left:.4em}
      .ow-end-sub{font-size:14px;line-height:1.7;opacity:.8;margin-bottom:16px;word-break:keep-all}
      .ow-end-rows{border-top:1px solid rgba(216,207,194,.2);border-bottom:1px solid rgba(216,207,194,.2);padding:10px 0;margin-bottom:12px}
      .ow-end-row{display:flex;justify-content:space-between;padding:3px 18px;font-size:15px}
      .ow-end-row b{font-weight:600}
      .ow-end-credit{font-size:12px;letter-spacing:.3em;opacity:.5;margin-bottom:16px}
      .ow-end-btns{display:flex;gap:10px;justify-content:center}
      .ow-end-btns .btn{min-width:150px}
      .ow-end-note{font-size:12.5px;opacity:.65;margin-top:12px;min-height:1.6em;word-break:keep-all}`;
    document.head.appendChild(s);
  },
};
