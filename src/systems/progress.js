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
//   nextGoal() → {kind, text, x, z, id} | null   다음 할 일 하나(자유 탐험, 설정 '다음 목표 표시'). 고르는 순서는 GOAL 주석.
//     kind: 'rest' | 'poi' | 'village' | 'board' | 'smith' | 'boss' | 'beacon' | 'region' | 'abyss'(깊은목 안: abyss.guide()를 그대로 옮긴다)
//     travel: {id, vista} 지도에서 이 쉼터(전망 지점)로 옮겨 가면 훨씬 가깝다(글에도 적힌다)
//     거리는 곧은 거리가 아니라 걸어서 가는 길이로 견준다(systems/wayfind.js, 수치는 ROUTE). 아직 재지 못했으면 곧은 거리.
// 데리고 있는 시스템: tips(systems/tips.js, game.sys.tips) — init / update / onNewGame / onLoad를 넘겨준다.
// 이벤트: 'region:discover' {id, name, level}, 'progress:tier' {tier, old}, 'progress:ending' {}, 'progress:canLevel' {level}(레벨마다 한 번).
// 기록: progress.graceNight — 새 게임의 첫 밤에는 밤의 정예가 나오지 않는다(깃발 enemies.noElite). 첫 새벽이나 레벨 4에 끝난다.
import { REGION_MUL } from '../data/enemies.js';
import { REGIONS } from '../data/regions.js';
import { BEACONS } from '../data/landmarks.js';
import { BOSSES } from '../data/bosses.js';
import { POIS } from '../data/pois.js';
import { josa } from '../data/npcs.js';
import { regionAt, height } from '../world/heightfield.js';
import { levelNeed, ripenNeed, OPEN_LEVEL_MAX, RIPEN_MAX } from '../data/memories.js';
import { MAP_VILLAGES } from './worldMap.js';
import { tipsSystem, keyOf } from './tips.js';
import { Wayfind } from './wayfind.js';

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

/** 첫머리 조작 안내 세 줄. 키 이름은 지금 바인딩에서 읽는다. */
export function hintLines(game) {
  const k = (a) => keyOf(game, a) || '-';
  const mv = ['forward', 'left', 'back', 'right'].map(k);
  return [
    `${mv.join(mv.every((c) => c.length === 1) ? '' : ' ')} 이동 · ${k('sprint')} 달리기 · ${k('dodge')} 구르기 · ${k('jump')} 점프, 공중에서 한 번 더 누르면 활공한다`,
    `${k('attackL')} 약공격 · ${k('attackH')} 강공격 · ${k('guard')} 막기 · ${k('flask')} 소금물 병 · ${k('lock')} 조준 고정`,
    `${k('interact')} 쉼터에서 쉬고 레벨을 올린다 · ${k('map')} 지도 · ${k('inventory')} 가방`,
  ];
}

/**
 * 다음 할 일(nextGoal)의 수치. L = 지금 레벨. 앞 번호가 먼저다.
 *   1 rest     레벨을 올릴 수 있다 → 쉼터. 길을 되돌리게 하지 않는 때에만 권한다(_restGoal, 수치는 REST). 병이 떨어지고 많이 다쳤을 때도 권한다
 *   1.2 board  새로 들른 마을의 게시판, 그다음 강화할 수 있으면 대장간(smith). 쓰거나 마을을 떠날 때까지(_visitGoal)
 *   2 poi      near m 안의 끝내지 않은 장소(권장 레벨 ≤ L + poiL), 가까운 것부터
 *   3 village  지금 지역의 아직 들르지 않은 마을(= 그 마을의 쉼터가 꺼져 있다). 지역 레벨 ≤ L + villageL 일 때만. near m 안이고 2의 장소보다 가까우면 2로 친다
 *   3.5 boss   미뤄 둔 보스: 어디 있든 L ≥ 권장 레벨 + lateL 이면 먼 장소보다 먼저(보스를 잡아야 상점·정예·의뢰의 단계가 오른다). L ≥ 권장 레벨 + overL 이면 가까운 장소보다도 먼저
 *   4 poi      far m 안의 끝내지 않은 장소
 *   5 boss     지금 지역의 보스(L ≥ 권장 레벨 − bossL)
 *   6 beacon   꺼져 있는 봉화(지역 레벨 ≤ L + regionL). 활공해야 닿는 봉화(LATE_BEACONS)는 맨 뒤
 *   7 region   아직 가 보지 않은 지역 중 레벨이 가장 낮은 곳(≤ L + regionL)
 *   8 boss     다른 지역의 보스(최종 던전 포함)      9 poi  더 먼 장소      10  남은 것 중 권장 레벨이 가장 낮은 것
 * 거리는 모두 걸어서 가는 길이다(ROUTE). 걸어서 닿지 못하는 곳은 활공 장소로 친다.
 * 같은 자리(장소·보스)에서 SETBACK.deaths번 쓰러지거나 시험에 실패하면, 또는 한참 애써도 가까워지지 않으면(_tryTick) 그곳은 레벨이나 무기 강화가 오르거나 SETBACK.sec초가 지날 때까지 권하지 않는다. 달리 알맞은 것이 없으면 그대로 둔다.
 * 한 번 고른 것은 끝내거나 더 앞 번호가 생길 때까지 바꾸지 않는다. keep* 는 고른 장소를 놓아주는 거리(m)로, 경계에서 뒤집히지 않게 조금 넓다.
 */
export const GOAL = { every: 2, near: 250, far: 500, keepNear: 300, keepFar: 600, keepOpen: 60, keepArea: 450, poiL: 1, villageL: 3, bossL: 1, lateL: 2, overL: 3, regionL: 2 };
/**
 * 레벨 업 안내(_restGoal)의 수치(m). 올릴 수 있는 단계가
 *   하나면   쉼터가 near(아직 켜지 않은 쉼터는 fresh) 안이고, 들렀다 다음 할 일로 가도 detour보다 덜 돌 때
 *   둘이면   쉼터가 near(fresh) 안이거나, 쉼터가 다음 할 일보다 가까울 때. 더 멀면 둘레에 할 일이 없을 때만(다음 할 일의 번호가 busy보다 뒤)
 *   셋부터는 어디에 있든
 * 권한다. 둘까지는, 마을로 가는 길이면 돌아서지 않는다(그 마을에도 쉼터가 있다. hold보다 덜 돌면 들른다). 먼 쉼터라도 다음 할 일로 가는 길이 그 곁을 지나면 가까워진 다음에 권한다. 다른 할 일이 없으면 언제나 권한다.
 *   more   켜진 쉼터가 near보다 멀 때, 켜지 않은 쉼터가 이만큼만 더 멀면 그쪽을 고른다. 켜진 것에서 apart보다 멀어야 한다(바로 옆이면 가 볼 뜻이 없다)
 * 같은 자리에서 막 두 번 막혔으면(beat초 안) 하나만 있어도 레벨부터 올리라고 한다.
 * 병이 하나도 없고 체력이 low보다 적으면 켜진 쉼터를 먼저 권한다(한 번 권하면 체력이 full을 넘거나 병이 생길 때까지). 걸어서 hurt보다 멀어도 지도에서 눌러 바로 간다(그럴 수 없을 때만 거리를 따진다).
 *   back   둘일 때, 쉼터에 들르느라 이보다 더 돌면 가까워도 권하지 않는다
 *   ahead  셋이 쌓였어도 가고 있는 마을이 이 안이면 돌아서지 않는다
 *   hold   이 안에 할 일이 있으면 그것부터 끝낸다    keep 놓아주는 거리의 여유    swap 다른 쉼터가 이만큼 더 가까워지면 그쪽으로 바꾼다    tail 이보다 멀면 지도에서 바로 가는 법을 함께 적는다
 */
export const REST = { near: 150, fresh: 180, detour: 180, busy: 5, more: 60, apart: 120, hold: 80, keep: 70, swap: 40, tail: 100, back: 520, ahead: 350, beat: 180, hurt: 420, low: 0.5, full: 0.8 };
/**
 * 길을 재서 고르는 수치(m, 초).
 *   travel 지도를 열어 켜진 쉼터·전망 지점으로 옮겨 가는 품: 이만큼 걷는 셈으로 친다    settle 재고 난 뒤 글이 깜박이지 않게 두는 여유(배)
 *   round·more  걷는 길이 곧은 거리의 round배를 넘고 more보다 더 길면 '돌아가는 길'    up 이보다 높은 곳이면 '높은 곳'
 *   far·save    걷는 길이 far보다 멀고, 켜진 쉼터에서 가면 절반이 안 되고 save 넘게 줄면 지도로 가라고 적는다
 *   try·closer  싸우지 않고 try초를 움직였는데 closer도 가까워지지 않으면 그 목표를 미뤄 둔다(SETBACK.way초). here 안이면 다 온 것이라 넉넉히 기다린다(linger초)
 *   jump        한 번에 이보다 멀리 옮겨졌으면(쓰러져 쉼터에서 깨어남, 지도로 이동) 가까워지려던 기록을 거기서부터 다시 잰다
 *   stuck·pocket·again  빠져나갈 길이 없는 웅덩이, 또는 pocket 안에서 stuck초를 애쓰면 지도로 나갈 수 있다고 알린다. again초에 한 번까지
 */
export const ROUTE = { travel: 250, settle: 0.8, round: 1.6, more: 90, up: 60, far: 350, save: 150, long: 400, try: 60, closer: 8, jump: 25, here: 40, linger: 120, stuck: 45, pocket: 12, again: 240 };
/** 마을 안내(_visitGoal): 쉼터에서 이만큼(m) 벗어나면 떠난 것으로 본다 */
export const VISIT = { leave: 110 };
/** 같은 자리에서 거듭 쓰러졌을 때(next goal에서 잠시 뺀다). way: 져서가 아니라 가까워지지 못해서 미룬 것은 이만큼만(다른 볼일로 돌아섰거나 오르는 길을 찾던 중일 수 있다). r: 장소의 둘레(지키는 적의 활동 범위) */
export const SETBACK = { deaths: 2, sec: 600, way: 300, r: 60, arena: 15 };
const LATE_BEACONS = [2, 5];
const BOSS_REGION = { scale: 0, neulbom: 1, minkyu: 2, root: 5 };
/** 마을 → 그 마을의 쉼터(restSites id). 쉼터가 켜져 있으면 들른 마을이다(전망 지점이 멀리서 드러낸 것은 들른 것이 아니다). */
const VILLAGE_SITE = { binul: 'binul', yeommak: 'yeommak', soeul: 'smithy', iki: 'moss', bingmak: 'icecamp' };
/** 강화할 수 있는 마을: 이름과 한도(items.upgradeInfo의 cap). 이끼사원과 빙막은 쉼터 메뉴 안에 있다. */
const VILLAGE_SMITH = { binul: { name: '빈울 작업대', cap: 2 }, soeul: { name: '쇠울음 대장간' }, iki: { name: '이끼사원 쉼터' }, bingmak: { name: '빙막 쉼터' } };
const RIM_SITE = 'endfire'; // 마을이 없는 지역(테두리)으로 갈 때의 목적지
const POI_VERB = { camp: '정예 야영지를 소탕한다', chest: '봉인 상자를 연다', ruin: '유적을 뒤진다', boss: '숨은 우두머리를 쓰러뜨린다', vista: '전망 지점에서 둘러본다', shrine: '도전 제단의 시험을 치른다' };
const POI_NOUN = { camp: '정예 야영지', chest: '봉인 상자', ruin: '유적', boss: '숨은 우두머리', vista: '전망 지점', shrine: '도전 제단' };
const GLIDE_TAIL = '활공으로 닿는다';
const bossLevel = (id) => BOSSES[id]?.open?.level ?? 1;
const bossName = (id) => BOSSES[id]?.open?.name || BOSSES[id]?.name || id;

/** 첫 밤 유예가 끝나는 때: 둘째 날 이 시각(새벽), 또는 이 레벨. */
export const GRACE = { day: 2, hour: 4.6, level: 4 };

export const progressSystem = {
  name: 'progress',
  hudWidget: true,
  _t: 0, _endT: 0, _hintT: 0, _lastTier: 0, _questKey: null, _wKey: '',
  _goal: null, _goalT: 0, _goalSig: '', _canLv: 0, _restFrom: 0,
  _way: null, _visit: null, _boards: {}, _try: null, _stuck: null, _tail: null, _blind: false,

  init(game) {
    this.game = game;
    const ev = game.events;
    tipsSystem.init(game);
    if (game.sys) game.sys.tips = tipsSystem;
    ev.on('boss:dead', (p) => this._onBossDead(p));
    ev.on('game:play', () => { if (this._hintPending && this.isOpenWorld()) { this._hintPending = false; this.showHint(); } });
    ev.on('rest:discover', (p) => { this._questKey = null; this._onVillage(p?.site); });
    ev.on('bounty:board', (p) => { this._boards[p?.village] = true; if (this._visit?.id === p?.village) this._visit.step = 'smith'; this._goalT = 0; });
    ev.on('smith:open', () => { if (this._visit?.step === 'smith') this._visit = null; });
    ev.on('poi:trial', (p) => this._onTrial(p));
    ev.on('enemy:dead', (p) => this._onTrialKill(p));
    ev.on('player:death', (p) => this._onDeath(p));
    ev.on('weapon:upgrade', () => { const P = isOpen(this.game) && this.game.state.progress; for (const id in P?.setbacks || {}) if (!P.setbacks[id]?.way) delete P.setbacks[id]; }); // 길이 없어 미룬 곳은 무기로 열리지 않는다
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
    const deep = fl > 0 ? (fl >= 4 ? '뿌리에 도전한다 (B4/4)' : `${guide?.text || '아래로 내려간다'} (B${fl}/4)`) : null;
    return [
      { id: 'boss', label: '보스', cur: b, max: MAIN_BOSSES.length, done: b >= MAIN_BOSSES.length, text: `보스 ${b}/${MAIN_BOSSES.length}` },
      { id: 'beacon', label: '봉화', cur: bc, max: BEACON_COUNT, done: bc >= BEACON_COUNT, text: `봉화 ${bc}/${BEACON_COUNT}` },
      { id: 'final', label: '최종 던전', cur: Math.min(b, ABYSS_BOSSES_NEEDED), max: ABYSS_BOSSES_NEEDED, done: rootDown,
        text: rootDown ? '최종 던전: 끝냈다' : deep ? `최종 던전: ${deep}` : open ? '최종 던전: 열렸다 (섬 한가운데 깊은목)' : `최종 던전: 보스 ${ABYSS_BOSSES_NEEDED}체 필요 (${Math.min(b, ABYSS_BOSSES_NEEDED)}/${ABYSS_BOSSES_NEEDED})` },
    ];
  },
  // ------------------------------------------------------------------ 다음 할 일
  /** 다음 할 일 하나 {kind, text, x, z, id, name} 또는 null. 순서와 거리는 GOAL 참고. 2초마다, 또는 일을 하나 끝낸 순간(레벨·장소·쉼터·보스·봉화) 다시 고른다. */
  nextGoal() {
    const g = this.game;
    if (!isOpen(g) || g.settings?.hudNextGoal === false || !g.player?.pos) return null;
    if (g.interior || g.physics?.interior) { this._goalT = 0; return this._deepGoal(g); }
    const sig = this._goalState(g);
    if (sig === this._goalSig && (this._goalT > 0 || (this._goal && this._wayHold))) return this._goal; // 막 옮겨 왔으면 길을 다 잴 때까지(길어야 1.5초) 그대로 둔다
    this._spotsT = 0;
    if (this._goal && g.sys.bosses?.active) return this._goal; // 보스와 싸우는 동안에는 바꾸지 않는다
    this._goalT = GOAL.every; this._goalSig = sig;
    return (this._goal = this._pickGoal(g));
  },
  /** 깊은목 안: abyss.guide()를 따른다. 맨 아래층은 최종 보스. */
  _deepGoal(g) {
    if (!g.interior?.abyss) return null;
    let G = null;
    try { G = g.sys.abyss?.guide?.() || null; } catch (_) { G = null; }
    if (G) return { kind: 'abyss', text: G.text, x: G.x, z: G.z, id: 'b' + G.floor, name: G.label };
    if ((g.sys.abyss?.floor | 0) < 4) return null;
    if (this.bossDown('root')) { // 다시 도전해 이긴 뒤에는 끝 카드가 뜨지 않는다: 나가는 법을 적는다
      const p = g.player.pos;
      return this._P().ended && !g.sys.bosses?.active ? { kind: 'abyss', text: `${this._mapWord()} 쉼터를 눌러 지상으로 나간다`, x: p.x, z: p.z, id: 'out', name: '지상' } : null;
    }
    const c = this._bossPos('root', true);
    return c ? { kind: 'boss', text: '뿌리에 도전한다', x: c.x, z: c.z, id: 'root', name: '뿌리' } : null;
  },
  /**
   * 고른 것이 낡았는지 보는 값: 올릴 수 있는 단계 수, 레벨, 보스, 봉화, 쉼터, 끝낸 장소, 거듭 쓰러져 미뤄 둔 곳.
   * 걷기만 해도 바뀌는 것(지역·장소의 발견)은 넣지 않는다: 지역 경계를 넘는 순간 2초를 기다리지 않고 목표가 바뀌게 된다.
   */
  _goalState(g) {
    const st = g.state;
    let c = 0, o = 0;
    for (const k in st.pois || {}) { const s = st.pois[k]; if (s?.c) c++; if (s?.o) o++; }
    return `${this._levelsReady()}|${this._hurt() ? 'h' : ''}|${this._visit ? this._visit.id + this._visit.step : ''}|${st.ripen}|${this.bossesDown()}|${this.beaconsLit()}|${st.rest?.visited?.length | 0}|${c}.${o}|${this._putOff().join()}`;
  },
  _canLevel() { try { return !!this.game.sys.stats?.canLevelUp?.(); } catch (_) { return false; } },
  /** 지금 가진 경험치로 올릴 수 있는 단계 수(3까지만 센다). */
  _levelsReady() {
    if (!this._canLevel()) return 0;
    const st = this.game.state;
    let L = st.ripen || 1, xp = st.essence || 0, n = 0;
    while (n < 3 && xp >= levelNeed(L)) { xp -= levelNeed(L); L++; n++; }
    return Math.max(1, n);
  },
  // ---- 거듭 쓰러진 자리: state.progress.setbacks = {장소·보스 id: {n 횟수, lv 그때 레벨, t 마지막 때(playTime)}}
  /** 이 자리는 어느 장소의 둘레인가. 보스전이면 그 보스, 아니면 지금 목표인 장소, 아니면 가장 가까운 장소(끝낸 곳은 빼고). */
  _placeAt(pos) {
    const g = this.game, B = g.sys.bosses, G = this._goal;
    const id = B?.active?.bossId || (G?.kind === 'boss' ? G.id : null); // active.id는 'boss.scale' 꼴이라 견줄 수 없다
    if (MAIN_BOSSES.includes(id) && !this.bossDown(id)) {
      let A = null;
      try { A = B?.arenaOf?.(id) || null; } catch (_) { A = null; }
      if (A && Math.hypot(A.x - pos.x, A.z - pos.z) <= (A.r || 20) + SETBACK.arena) return id;
    }
    let L = [];
    try { L = g.sys.pois?.list?.() || []; } catch (_) { L = []; }
    const near = L.filter((P) => !P.cleared).map((P) => ({ id: P.id, d: Math.hypot(P.x - pos.x, P.z - pos.z) })).filter((q) => q.d <= SETBACK.r).sort((a, b) => a.d - b.d);
    return (near.find((q) => G?.kind === 'poi' && q.id === G.id) || near[0])?.id || null;
  },
  _onDeath(p) {
    const g = this.game, pos = p?.pos || g.player?.pos;
    if (!isOpen(g) || !pos || g.interior || g.physics?.interior) return;
    const id = this._placeAt(pos);
    if (!id) return;
    this._setback(id);
  },
  /** 이 자리에서 한 번 막혔다. n: 한 번에 몇 번으로 칠까 */
  _setback(id, n = 1) {
    const P = this._P(), S = P.setbacks && typeof P.setbacks === 'object' && !Array.isArray(P.setbacks) ? P.setbacks : (P.setbacks = {});
    S[id] = { n: (this._stale(S[id]) ? 0 : S[id].n) + n, lv: this.level(), t: Math.round(this.game.state.playTime || 0) };
  },
  /**
   * 도전 제단의 시험. 실패는 쓰러진 것과 같이 센다(쓰러져서 실패한 것은 _onDeath가 이미 셌다).
   * 시험의 적은 이길 때까지 한 마리에 한 번만 경험치와 전리품을 준다: progress.trialPaid = {제단 id: 이미 값을 치른 마릿수}. 일부러 거듭 실패해 경험치를 버는 길을 막는다.
   */
  _onTrial(p) {
    const g = this.game, id = p?.id;
    if (!isOpen(g) || !id) return;
    const P = this._P(), paid = P.trialPaid && typeof P.trialPaid === 'object' ? P.trialPaid : (P.trialPaid = {});
    if (p.state === 'done') { delete paid[id]; return; }
    if (p.state === 'wave') {
      const E = g.sys.pois?.trial?.ents || [], n = paid[id] | 0;
      for (let i = 0; i < E.length && i < n; i++) if (E[i]?.e && !E[i].dead) { E[i].e.essence = 0; E[i].e.summoned = true; } // summoned: 진액 없이 불려 나온 것(enemies.js). 전리품·처치 수도 세지 않는다
      return;
    }
    // 한 대에 쓰러지면 '맞았다'(시험 실패)가 먼저, 쓰러진 것이 그다음에 온다: 체력이 없으면 _onDeath가 센다
    if (p.state === 'fail' && g.mode === 'play' && g.player?.state !== 'dead' && !(g.player?.hp <= 0) && !g.interior) this._setback(id);
  },
  _onTrialKill(p) {
    const T = isOpen(this.game) && this.game.sys.pois?.trial, e = p?.enemy;
    if (!T || !e || !(e.essence > 0) || !T.ents.some((q) => q.e === e && q.id === e.id)) return;
    const P = this._P(), paid = P.trialPaid || (P.trialPaid = {});
    paid[T.P.id] = (paid[T.P.id] | 0) + 1;
  },
  /** 그 뒤로 레벨이 올랐거나 시간이 지났으면 옛일이다. 길을 찾지 못해 미룬 것(way: 몇 번째인가)은 레벨이 올라도 그대로이고, 거듭될수록 오래 미룬다. */
  _stale(r) {
    if (!r || !(r.n > 0)) return true;
    const age = (this.game.state.playTime || 0) - (r.t || 0);
    return r.way ? age > SETBACK.way * Math.min(3, r.way | 0 || 1) : this.level() > (r.lv | 0) || age > SETBACK.sec;
  },
  /** 지금은 권하지 않을 곳 [id] */
  _putOff() {
    const S = this.game.state?.progress?.setbacks, out = [];
    if (S && typeof S === 'object') for (const id in S) if (S[id]?.n >= SETBACK.deaths && !this._stale(S[id])) out.push(id);
    return out;
  },
  /** 막 거듭 막혔는가(beat초 안): 다음 것을 권하기 전에 남은 레벨부터 올리라고 한다. */
  _beaten() {
    const S = this.game.state.progress?.setbacks || {}, now = this.game.state.playTime || 0;
    return this._putOff().some((id) => !S[id].way && now - (S[id].t || 0) <= REST.beat);
  },
  /** 병이 떨어졌고 많이 다쳤다. 이미 쉬러 가는 길이면 조금 나아져도 그대로 둔다. */
  _hurt() {
    const g = this.game, I = g.state?.items, p = g.player, max = p?.hpMax || 0;
    if (!I || !((I.flask ?? 1) <= 0) || !(max > 0) || !Number.isFinite(p.hp)) return false;
    if (!this._goal?.hurt && g.sys.enemies?.aggroCount > 0) return false; // 싸우는 동안에는 말을 바꾸지 않는다
    return p.hp > 0 && p.hp / max < (this._goal?.hurt ? REST.full : REST.low);
  },
  // ------------------------------------------------------------------ 걸어서 가는 길(wayfind)
  /** 빠른 이동 자리 [{id, name, x, z, vista}]: 켜진 쉼터와 다녀온 전망 지점 */
  _spots(g) {
    if (this._spotL && this._spotsT > 0) return this._spotL;
    const RS = g.sys.restSites;
    let L = [];
    if (typeof RS?.fastTravel === 'function') {
      try { L = (RS.mapPoints?.() || []).filter((s) => !s.interior && s.unlocked && s.visited && Number.isFinite(s.x)).map((s) => ({ id: s.id, name: s.name, x: s.x, z: s.z, vista: false })); } catch (_) { L = []; }
      try { for (const v of RS.travelSpots?.() || []) L.push({ id: v.id, name: v.name, x: v.x, z: v.z, vista: true }); } catch (_) { /* 전망 지점 없음 */ }
    }
    this._spotsT = 1;
    return (this._spotL = L);
  },
  /** 목표가 될 수 있는 자리 모두 [{x, z}] */
  _points(g) {
    const L = POIS.map((P) => ({ x: P.x, z: P.z }));
    for (const q of BEACONS) L.push({ x: q.x, z: q.z });
    for (const q of this._surfaceSites(g)) L.push({ x: q.x, z: q.z });
    for (const id of MAIN_BOSSES) { const c = this._bossPos(id); if (c) L.push({ x: c.x, z: c.z }); }
    return L;
  },
  /** 재는 일을 조금 한다(한 번에 1.2 ms까지). 공중에 있을 때는 재지 않는다. */
  _wayTick(dt, g) {
    if (g.interior || g.physics?.interior || (g.settings?.hudNextGoal === false && g.settings?.tips === false)) return;
    const W = this._way || (this._way = new Wayfind()), p = g.player;
    this._spotsT = (this._spotsT || 0) - dt;
    try { W.tick(dt, p.grounded || p.state === 'swim' ? p.pos : null, this._spots(g), this._pts || (this._pts = this._points(g))); } catch (e) { if (!this._wayErr) { this._wayErr = true; console.error('[progress way]', e); } }
    const known = W.walk(p.pos.x, p.pos.z, p.pos.x, p.pos.z) !== null;
    this._wayLeft = known ? 1.5 : (this._wayLeft || 0) - (p.grounded || p.state === 'swim' ? dt : 0); // 나는 동안에는 재지 못한다: 내려설 때까지 목표를 그대로 둔다
    this._wayHold = !known && this._wayLeft > 0;
  },
  /** 불러오는 동안 한 번에 재 둔다: 첫 목표부터 걷는 길로 고른다. */
  _wayNow(x, z) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return;
    try { (this._way || (this._way = new Wayfind())).flush({ x, z }, [], null); } catch (e) { console.error('[progress way]', e); }
  },
  /**
   * (x, z)까지의 길 {d 견줄 거리, s 곧은 거리, foot 걷는 길 | Infinity | null(모른다), spot 가장 가까운 빠른 이동 자리, via 거기서부터의 길, air 걸어서는 어디서도 닿지 않는다}
   */
  _route(p, x, z, spots) {
    const s = Math.hypot(x - p.x, z - p.z), W = this._way, foot = W ? W.walk(p.x, p.z, x, z) : null;
    if (foot === null) return { d: s, s, foot, spot: null, via: Infinity, air: false };
    const B = W.best(spots, x, z), d = Math.min(foot, ROUTE.travel + B.d);
    return { d: d < Infinity ? d : s, s, foot, spot: B.spot, via: B.d, air: d === Infinity && B.all && !W.closed };
  },
  /** 지상의 쉼터 [{id, name, x, z, open, d}] (가까운 순서) */
  _surfaceSites(g) {
    let L = [];
    try { L = g.sys.restSites?.mapPoints?.() || []; } catch (_) { L = []; }
    const p = g.player.pos;
    return L.filter((s) => !s.interior && Number.isFinite(s.x)).map((s) => ({ id: s.id, name: s.name, x: s.x, z: s.z, open: !!(s.unlocked || s.visited), d: Math.hypot(s.x - p.x, s.z - p.z) })).sort((a, b) => a.d - b.d);
  },
  _bossPos(id, inside = false) {
    if (id === 'root' && !inside) return { x: 0, z: 0 }; // 밖에서는 섬 한가운데 구덩이
    try { const c = this.game.sys.bosses?.challengePos?.(id); if (c) return c; } catch (_) { /* 보스 시스템 없음 */ }
    const O = BOSSES[id]?.open, A = O?.arena || BOSSES[id]?.arena;
    return A ? { x: A.x + (O?.mark?.[0] || 0), z: A.z + (O?.mark?.[1] || 0) } : null;
  },
  /** 고르기에 필요한 것을 한 번에 모은다. */
  _goalCtx(g) {
    const p = g.player.pos, L = g.state.ripen || 1;
    let region = -1, pois = [];
    try { region = regionAt(p.x, p.z); } catch (_) { region = -1; }
    try { pois = g.sys.pois?.list?.() || []; } catch (_) { pois = []; }
    const spots = this._spots(g), to = (x, z) => this._route(p, x, z, spots);
    pois = pois.map((P) => { let o = !!P.cleared; try { const s = g.sys.pois.state?.(P.id); if (s) o = !!s.o; } catch (_) { /* 상태를 못 읽으면 cleared로 본다 */ } const R = to(P.x, P.z); return { ...P, opened: o, d: R.d, glide: P.glide || R.air }; });
    const sites = this._surfaceSites(g).map((q) => { const f = this._way?.walk(p.x, p.z, q.x, q.z) ?? null; return f !== null && f < Infinity ? { ...q, d: f } : q; }).sort((a, b) => a.d - b.d);
    return { g, p, L, region, pois, sites, ready: this._levelsReady(), hurt: this._hurt(), beat: this._beaten(), off: this._putOff(), to, dist: (x, z) => Math.hypot(x - p.x, z - p.z) };
  },
  _mk(kind, id, name, text, at) { return { kind, text, x: at.x, z: at.z, id, name }; },
  _goalPoi(P) {
    const verb = P.cleared && !P.opened ? '남은 상자를 연다' : POI_VERB[P.type] || '가 본다';
    return this._mk('poi', P.id, POI_NOUN[P.type] || '장소', `${verb}${P.discovered && P.name ? ` (${P.name})` : ''} · 권장 레벨 ${P.level}${P.glide ? ` · ${GLIDE_TAIL}` : ''}`, P);
  },
  _goalBoss(id) {
    const c = this._bossPos(id);
    if (!c) return null;
    return id === 'root' ? this._mk('boss', id, '최종 던전', `최종 던전으로 내려간다 (깊은목) · 권장 레벨 ${bossLevel(id)}`, c)
      : this._mk('boss', id, BOSSES[id].short || bossName(id), `보스에 도전한다 (${bossName(id)}) · 권장 레벨 ${bossLevel(id)}`, c);
  },
  _villageOf(region) { return MAP_VILLAGES.find((v) => { try { return regionAt(v.x, v.z) === region; } catch (_) { return false; } }) || null; },
  /** 마을에 닿는 자리: 그 마을의 쉼터(다가가면 불이 켜지고, 그러면 들른 것이 된다) */
  _villageSite(C, v) { const s = C.sites.find((q) => q.id === VILLAGE_SITE[v.id]); return s || { id: v.id, x: v.x, z: v.z, open: false }; },
  /** 아직 자리 잡지 않은 지역인가: 가 보지 않았거나, 마을이 있는데 그 지역의 쉼터를 하나도 켜지 않았고 할 일이 남았다(가장자리를 스치거나 장소 하나만 끝낸 지역). 지금 서 있는 지역은 그 마을과 장소가 앞 번호에서 맡는다(kept: 가는 중이면 그대로 둔다). 마을로 가 보려다 막혀 미뤄 두었으면 아니다. */
  _newRegion(C, id, kept = false) {
    const v = this._villageOf(id), s = v && this._villageSite(C, v);
    if (s && (C.off.includes(v.id) || C.off.includes('rest.' + s.id))) return false;
    if (!this._knownRegion(C, id)) return true;
    if (id === C.region && !kept) return false;
    return !!s && !C.sites.some((q) => q.open && regionAt(q.x, q.z) === id) && C.pois.some((P) => P.region === id && !P.cleared);
  },
  _knownRegion(C, id) { return (C.g.state.progress?.regions || []).includes(id); },
  _bossReady(C, id) { return !this.bossDown(id) && !C.off.includes(id) && C.L >= bossLevel(id) - GOAL.bossL && (id !== 'root' || this.abyssOpen()); },
  /** 미뤄 둔 보스의 번호: 먼 장소보다 먼저(3.5), 더 미뤘으면 가까운 장소보다도 먼저(1.5), 아직이면 0 */
  _bossLate(C, id) { const over = C.L - bossLevel(id); return !this._bossReady(C, id) || over < GOAL.lateL ? 0 : over >= GOAL.overL ? 1.5 : 3.5; },
  /**
   * 레벨 업을 권할 쉼터의 목표, 지금은 권하지 않으면 null. o: 레벨 업이 아닌 다른 할 일(없으면 null).
   * 처음에는 레벨이 빨리 올라, 오를 때마다 켜진 쉼터로 돌려보내면 걷는 시간의 셋 중 하나가 쉼터로 되돌아가는 길이 된다. 그래서
   *   가까운 새 쉼터가 있으면 그쪽을 고르고(다가가면 켜지고 거기서도 레벨이 오른다), 먼 쉼터는 올릴 것이 쌓였을 때만 권한다.
   * 권하지 않는 동안에도 HUD의 '쉼터에서 레벨 업' 표시와 한 번 뜨는 알림(_canTick)은 그대로다.
   */
  _restGoal(C, o, rank) {
    if (C.hurt) { // 병도 체력도 없다: 쉼터부터(눈앞의 전망이나, 지키는 적이 없는 상자는 마저 본다). 켜진 쉼터보다 가까운 새 쉼터가 걸어서 fresh의 1.4배 안에 있으면 그쪽(다가가면 켜진다)
      const P = o?.kind === 'poi' && C.pois.find((q) => q.id === o.id), safe = P && P.d <= REST.hold && (P.cleared || P.type === 'vista' || (P.type === 'chest' && !P.guarded));
      const h = C.sites.find((q) => q.open), nu = C.sites.find((q) => q.d <= REST.fresh * 1.4 && this._freshWay(C, q) && this.regionLevel(regionAt(q.x, q.z)) <= C.L + GOAL.villageL);
      if (nu && !safe && !(h && h.d <= nu.d)) { this._restFrom = nu.d; return this._mkRest(C, nu); }
      if (h && (h.d <= REST.hurt * (this._goal?.hurt ? 1.3 : 1) || typeof C.g.sys.restSites?.fastTravel === 'function') && !safe) { this._restFrom = h.d; return this._mkRest(C, h); }
    }
    const s = C.ready ? this._restSite(C) : null;
    if (!s) return null;
    if (o && !C.beat) {
      const T = C.to(o.x, o.z), od = T.d, f = (T.foot !== null && this._way?.from(s.id, o.x, o.z)) || Infinity; // 두 길을 같은 자로 잰다
      if (o.kind === 'poi' && od <= REST.hold && s.d > od) return null; // 눈앞의 일부터
      const so = f < Infinity ? f : Math.hypot(o.x - s.x, o.z - s.z), near = s.d <= (s.open ? REST.near : REST.fresh), extra = s.d + so - od, onWay = extra <= REST.detour;
      if ((C.ready < 3 || od <= REST.ahead) && o.kind === 'village' && s.id !== VILLAGE_SITE[o.id] && extra > REST.hold) return null; // 가고 있는 마을에도 쉼터가 있다
      // 이 지역의 새 마을이 멀지 않으면, 그 사이의 장소를 먼저 권하는 동안에도 되돌아가지 않는다(가는 길의 상자 때문에 첫 마을 앞에서 등을 돌렸다)
      const v = s.open && s.d > REST.near && C.region >= 0 ? this._villageOf(C.region) : null, vs = v && !C.off.includes(v.id) ? this._villageSite(C, v) : null;
      if (vs && vs.id !== s.id && this._freshWay(C, vs) && this.regionLevel(C.region) <= C.L + GOAL.villageL && C.to(vs.x, vs.z).d <= REST.ahead
        && (C.dist(o.x, o.z) <= GOAL.keepNear || Math.hypot(o.x - vs.x, o.z - vs.z) <= C.dist(vs.x, vs.z) + REST.hold)) return null; // 먼 할 일이 마을 반대쪽이면 아니다
      if (C.ready === 1 && !(near && onWay)) return null;
      if (!near) {
        // 둘이 쌓였고 쉼터가 다음 할 일보다 가까우면 거기부터(길을 너무 많이 되짚지는 않는다). 가는 길에 들르게 되는 쉼터는 가까워진 다음에
        if (C.ready === 2 && (onWay || (rank <= REST.busy && !(s.d < od && extra <= REST.back)))) return null;
        // 다음 할 일로 가는 길이 쉼터 곁(near의 0.8배 안)을 지나면 가까워진 다음에 권한다
        const l = C.dist(o.x, o.z), k = Math.max(0, Math.min(1, ((s.x - C.p.x) * (o.x - C.p.x) + (s.z - C.p.z) * (o.z - C.p.z)) / (l * l || 1)));
        if (!this._behind(C, s) && Math.hypot(C.p.x + (o.x - C.p.x) * k - s.x, C.p.z + (o.z - C.p.z) * k - s.z) <= REST.near * 0.8) return null;
      }
    }
    this._restFrom = s.d;
    return this._mkRest(C, s);
  },
  /** 아직 켜지 않은 쉼터로 걸어갈 수 있는가(길이 없거나, 가 보려다 막혀 미뤄 두었으면 아니다) */
  _freshWay(C, s) { return !s.open && C.to(s.x, s.z).foot !== Infinity && !C.off.includes('rest.' + s.id); },
  /** 벼랑이나 물을 크게 돌아가야 닿는가 */
  _behind(C, s) { return s.d - C.dist(s.x, s.z) > ROUTE.more; },
  /**
   * 지금 자리에서 레벨을 올리기 좋은 쉼터: 가장 가까운 켜진 쉼터, 또는 더 가깝거나 조금만 더 먼 새 쉼터. 없으면 null.
   * 켜진 쉼터는 지도로 바로 가므로, 돌아가야 하는 새 쉼터나 가 보려다 막힌 새 쉼터는 켜진 쉼터가 있으면 권하지 않는다.
   */
  _restSite(C) {
    const lit = C.sites.find((q) => q.open), nu = C.sites.find((q) => !q.open && !(lit && (this._behind(C, q) || C.off.includes('rest.' + q.id))) && this.regionLevel(regionAt(q.x, q.z)) <= C.L + GOAL.villageL);
    const news = nu && (!lit || nu.d < lit.d || (lit.d > REST.near && nu.d <= lit.d + REST.more && C.sites.every((q) => !q.open || Math.hypot(nu.x - q.x, nu.z - q.z) > REST.apart)));
    return (news ? nu : lit) || null;
  },
  /** '지도(M)에서' (키 이름은 지금 바인딩) */
  _mapWord() { const k = keyOf(this.game, 'map'); return `지도${k ? `(${k})` : ''}에서`; },
  _mkRest(C, s) {
    // 켜진 쉼터는 지도에서 눌러 바로 갈 수 있다(싸우는 중만 아니면). 멀 때는 그 길을 알려 준다: 멀리 있는 새 쉼터를 권할 때도 그쪽이 더 빠르다
    const map = this._mapWord(), can = typeof this.game.sys.restSites?.fastTravel === 'function';
    if (!s.open) {
      const v = MAP_VILLAGES.find((q) => VILLAGE_SITE[q.id] === s.id), lit = can && s.d > REST.fresh ? C.sites.find((q) => q.open) : null;
      if (C.hurt) { const G = this._mk('rest', s.id, s.name, C.ready ? `${v ? '마을' : '새'} 쉼터에서 레벨을 올린다 (${v ? v.name : s.name})` : `${v ? '마을' : '새'} 쉼터에서 체력과 병을 채운다 (${v ? v.name : s.name})`, s); G.hurt = true; return G; }
      return this._mk('rest', s.id, s.name, `${v ? `마을 쉼터에서 레벨을 올린다 (${v.name})` : `새 쉼터에 들러 레벨을 올린다 (${s.name})`}${lit ? ` · 켜진 쉼터(${lit.name})는 ${map} 바로 간다` : ''}`, s);
    }
    const G = this._mk('rest', s.id, s.name, `${C.hurt && !C.ready ? '쉼터에서 체력과 병을 채운다' : '쉼터에서 레벨을 올린다'} (${s.name})${can && s.d > REST.tail ? ` · ${map} 누르면 바로 간다` : ''}`, s);
    if (C.hurt) G.hurt = true;
    return G;
  },
  /** 앞 번호부터 훑어 처음 맞는 것 [번호, 목표]. 아무것도 없으면 null(섬에 남은 일이 없다). kept: 지금 따라가고 있는(레벨 업이 아닌) 목표. 그대로 둘 것이면 레벨 업은 그 길을 두고 잰다. */
  _bestGoal(C, kept = null) {
    let o = this._nextBest(C);
    // 거듭 쓰러져 미뤄 둔 곳뿐이면(남은 것이 없거나 레벨에 벅찬 것뿐이면) 그대로 그곳을 준다
    if (C.off.length && (!o || o[0] >= 10)) o = this._nextBest({ ...C, off: [] }) || o;
    const vis = this._visitGoal(C);
    if (vis) o = vis;
    const w = kept && !(o && o[0] < kept[0]) ? kept : o, r = this._restGoal(C, w && w[1], w && w[0]);
    return r ? [1, r] : o;
  },
  /** 레벨 업 다음의 것들(번호 2부터). */
  _nextBest(C) {
    const { L } = C, box = this._leftOpen(C);
    if (box) return [1.1, this._goalPoi(box)];
    // 활공해야 닿는 장소는 걸어서 닿는 장소가 없을 때만
    const left = C.pois.filter((P) => !P.cleared && !C.off.includes(P.id)).sort((a, b) => (a.glide ? 1 : 0) - (b.glide ? 1 : 0) || a.d - b.d);
    const easy = left.filter((P) => P.level <= L + GOAL.poiL);
    // 3.5 미뤄 둔 보스(오래 미뤘으면 여기서 먼저 고른다)
    const late = MAIN_BOSSES.find((id) => this._bossLate(C, id)), ln = late ? this._bossLate(C, late) : 0;
    if (ln === 1.5) return [ln, this._goalBoss(late)];
    // 2 가까운 장소, 3 지금 지역의 마을(바로 앞까지 왔으면 더 먼 장소로 돌려세우지 않는다)
    const a = easy.find((P) => P.d <= GOAL.near);
    const v = C.region >= 0 && this.regionLevel(C.region) <= L + GOAL.villageL ? this._villageOf(C.region) : null;
    const vs = v && !C.off.includes(v.id) ? this._villageSite(C, v) : null, vg = vs && !vs.open ? this._goalVillage(v, vs) : null;
    if (a && !(vg && C.to(vs.x, vs.z).d < a.d)) return [2, this._goalPoi(a)];
    if (vg) return [a ? 2 : 3, vg];
    if (late) return [ln, this._goalBoss(late)];
    // 4 조금 먼 장소
    // (이 지역의 보스가 알맞으면, 지도로 옮겨 가야 가까운 다른 지역의 장소는 세지 않는다)
    const here = MAIN_BOSSES.find((id) => BOSS_REGION[id] === C.region && this._bossReady(C, id));
    const b = easy.find((P) => P.d <= GOAL.far && (!here || P.region === C.region || C.dist(P.x, P.z) <= GOAL.far));
    if (b) return [4, this._goalPoi(b)];
    // 5 지금 지역의 보스
    if (here) return [5, this._goalBoss(here)];
    // 6 봉화
    const F = C.g.state.flags || {};
    const be = BEACONS.filter((q) => !F['beacon.' + q.n] && !C.off.includes('beacon.' + q.n) && this.regionLevel(regionAt(q.x, q.z)) <= L + GOAL.regionL)
      .map((q) => ({ q, late: this._beaconLate(C, q) ? 1 : 0, d: C.to(q.x, q.z).d })).sort((x, y) => x.late - y.late || x.d - y.d)[0];
    // 7 새 지역. 봉화가 선 지역보다 쉬운 새 지역이 있으면 그쪽부터(레벨 7에게 권장 10~14인 숲의 봉화를 먼저 권해, 4~8인 해안을 건너뛰었다)
    const R = REGIONS.filter((r) => this._newRegion(C, r.id) && !C.off.includes('region.' + r.id) && this.regionLevel(r.id) <= L + GOAL.regionL).sort((x, y) => this.regionLevel(x.id) - this.regionLevel(y.id))[0];
    // 그 지역에 선 먼 봉화보다도 그 지역의 마을이 먼저다. 활공해야 닿는 봉화는 새 지역보다도 뒤다
    const br = be ? regionAt(be.q.x, be.q.z) : -1, bl = be ? this.regionLevel(br) : 0;
    if (be && !(R && (this.regionLevel(R.id) < bl || (R.id === br && be.d > GOAL.far) || (be.late && be.d > GOAL.far)))) return [be.late ? 6.5 : 6, this._mk('beacon', 'beacon.' + be.q.n, be.q.name, `봉화에 불을 붙인다 (${be.q.name})${bl > L ? ` · 권장 레벨 ${bl}` : ''}${be.late ? ` · ${GLIDE_TAIL}` : ''}`, be.q)];
    if (R) {
      const rv = this._villageOf(R.id);
      const at = rv ? this._villageSite(C, rv) : C.sites.find((s) => s.id === RIM_SITE) || { x: R.center[0], z: R.center[1] };
      return [7, this._mk('region', 'region.' + R.id, R.name, `${this._knownRegion(C, R.id) ? '덜 둘러본 지역에 간다' : '새 지역에 가 본다'} (${R.name}) · 권장 레벨 ${this.regionLevel(R.id)}`, at)];
    }
    // 8 다른 지역의 보스, 9 먼 장소
    const far = MAIN_BOSSES.find((id) => this._bossReady(C, id));
    if (far) return [8, this._goalBoss(far)];
    if (easy.length) return [9, this._goalPoi(easy[0])];
    // 10 남은 것 중 가장 쉬운 것
    const rest = [...left.map((P) => ({ lv: P.level, d: P.d, P })), ...MAIN_BOSSES.filter((id) => !this.bossDown(id) && !C.off.includes(id) && (id !== 'root' || this.abyssOpen())).map((id) => ({ lv: bossLevel(id), d: 1e6, id }))].sort((x, y) => x.lv - y.lv || x.d - y.d)[0];
    return rest ? [10, rest.P ? this._goalPoi(rest.P) : this._goalBoss(rest.id)] : null;
  },
  /** 활공해야 닿는 봉화인가: 길을 잴 수 있으면 잰 대로, 아직 모르면 표(LATE_BEACONS)대로 */
  _beaconLate(C, q) { const R = C.to(q.x, q.z); return R.foot === null || (!R.air && R.d === R.s && R.foot === Infinity) ? LATE_BEACONS.includes(q.n) : R.air; },
  // ---- 새로 들른 마을: 쉼터가 켜진 뒤 게시판, 그다음 강화할 수 있으면 대장간
  _onVillage(site) {
    const id = Object.keys(VILLAGE_SITE).find((v) => VILLAGE_SITE[v] === site);
    if (!id || !isOpen(this.game) || this.game.mode !== 'play' || typeof this.game.sys.bounties?.boardPos !== 'function') return;
    this._visit = { id, step: this._boards[id] ? 'smith' : 'board' };
  },
  /** 지금 강화할 수 있으면 그 자리 {x, z}, 아니면 null */
  _smithAt(C, id) {
    const g = C.g, S = VILLAGE_SMITH[id], I = g.sys.items, V = g.sys.villages;
    if (!S || typeof I?.upgradeInfo !== 'function') return null;
    try { if (!I.upgradeInfo(g.state.gear.main, S.cap ? { cap: S.cap } : {}).can) return null; } catch (_) { return null; }
    const at = id === 'binul' ? V?.postOffice?.workshop : id === 'soeul' ? V?.special?.smithy?.anvil : C.sites.find((q) => q.id === VILLAGE_SITE[id]);
    return at && Number.isFinite(at.x) ? at : null;
  },
  _visitGoal(C) {
    const T = this._visit;
    if (!T) return null;
    const v = MAP_VILLAGES.find((q) => q.id === T.id), s = v && C.sites.find((q) => q.id === VILLAGE_SITE[T.id]);
    if (!s || C.dist(s.x, s.z) > VISIT.leave) { this._visit = null; return null; } // 떠났다
    if (T.step === 'board') {
      let b = null;
      try { b = C.g.sys.bounties?.boardPos?.(T.id) || null; } catch (_) { b = null; }
      if (b && Number.isFinite(b.x)) return [1.2, this._mk('board', T.id, `게시판 (${v.name})`, `게시판을 본다 (${v.name})`, b)];
      T.step = 'smith';
    }
    const at = this._smithAt(C, T.id);
    if (!at) { this._visit = null; return null; }
    return [1.2, this._mk('smith', T.id, VILLAGE_SMITH[T.id].name, `무기를 강화한다 (${VILLAGE_SMITH[T.id].name})`, at)];
  },
  _goalVillage(v, s) { return this._mk('village', v.id, v.name, `마을에 들른다 (${v.name}) · 쉼터와 게시판이 있다`, s); },
  /** 바로 곁에, 지키던 적은 쓰러졌는데 아직 열지 않은 상자(다쳐서 쉼터를 권하는 사이에 풀린 상자를 두고 가게 했다) */
  _leftOpen(C) { return C.pois.find((P) => P.cleared && !P.opened && !P.active && P.d <= GOAL.keepOpen * (this._goal?.id === P.id ? 1 : 0.7) && !C.off.includes(P.id)) || null; }, // active: 쉬는 사이에 지키는 적이 돌아왔다
  /** 지금 목표를 그대로 둘 때의 번호와 새로 쓴 글. 끝났거나 너무 멀어졌으면 null. */
  _keepGoal(C, G) {
    if (this._leftOpen(C) && G.id !== this._leftOpen(C).id) return null;
    const d = C.dist(G.x, G.z), F = C.g.state.flags || {};
    if (G.kind === 'board' || G.kind === 'smith') { const w = this._visitGoal(C); return w && w[1].kind === G.kind && w[1].id === G.id ? w : null; }
    if (G.kind === 'rest' && G.hurt) { // 켜지 않은 쉼터는 갈 수 있고, 켜진 것이 더 가까워지지 않은 동안만
      const s = C.hurt && C.sites.find((q) => q.id === G.id), lit = s && !s.open && C.sites.find((q) => q.open);
      return s && (s.open || (this._freshWay(C, s) && !(lit && lit.d < s.d - REST.swap))) ? [1, this._mkRest(C, s)] : null;
    }
    if (G.kind === 'rest') { // 등을 돌리고 멀어진 사람을 따라가지 않는다(세 단계부터는 그대로 둔다). 걷다가 훨씬 가까운 쉼터가 생기면 그쪽으로 바꾼다
      const s = C.ready && C.sites.find((q) => q.id === G.id), n = s && this._restSite(C);
      if (n && n.id !== s.id && (n.d < s.d - REST.swap || (!s.open && (this._behind(C, s) || C.off.includes('rest.' + s.id))))) return null;
      return s && (C.ready >= 3 || s.d <= Math.max(s.open ? REST.near : REST.fresh, this._restFrom || 0) + REST.keep) ? [1, this._mkRest(C, s)] : null;
    }
    if (C.off.includes(G.id)) return null;
    if (G.kind === 'poi') {
      const P = C.pois.find((q) => q.id === G.id);
      if (!P || (P.cleared && (P.opened || d > GOAL.keepOpen))) return null; // 지키는 적만 쓰러뜨린 상자는 열 때까지(멀어지면 놓아준다)
      const w = Math.min(P.d, d); // 가는 동안 돌아가는 길이 길어졌다고 놓지 않는다: 놓으면 다른 목표와 번갈아 바뀐다. 정말 막혔으면 _tryTick이 미뤄 둔다
      return [w <= GOAL.keepNear ? 2 : w <= GOAL.keepFar ? 4 : 9, this._goalPoi(P)];
    }
    if (G.kind === 'village') {
      const v = MAP_VILLAGES.find((q) => q.id === G.id), s = v && this._villageSite(C, v);
      return s && !s.open && (d <= GOAL.keepArea || this._villageOf(C.region) === v) ? [d <= REST.ahead ? 2 : 3, G] : null; // 다 와 가는 마을은 길에서 벗어난 가까운 장소보다 먼저다
    }
    if (G.kind === 'boss') return this.bossDown(G.id) ? null : [this._bossLate(C, G.id) || (BOSS_REGION[G.id] === C.region || d <= GOAL.keepArea ? 5 : 8), G];
    if (G.kind === 'beacon') { const q = BEACONS.find((b) => 'beacon.' + b.n === G.id); return F[G.id] || !q ? null : [this._beaconLate(C, q) ? 6.5 : 6, G]; }
    if (G.kind === 'region') return this._newRegion(C, +G.id.slice(7), true) ? [7, G] : null;
    return null;
  },
  _pickGoal(g) {
    // 길을 모른 채 곧은 거리로 고른 목표는, 길을 재고 나면 처음부터 다시 고른다
    const blind = !!this._way && this._way.walk(g.player.pos.x, g.player.pos.z, g.player.pos.x, g.player.pos.z) === null, was = this._blind;
    this._blind = blind;
    const C = this._goalCtx(g), keep = this._goal && !(was && !blind && ['poi', 'village', 'beacon'].includes(this._goal.kind)) ? this._keepGoal(C, this._goal) : null;
    let best = null;
    try { best = this._bestGoal(C, keep && keep[1].kind !== 'rest' ? keep : null); } catch (e) { if (!this._goalErr) { this._goalErr = true; console.error('[progress goal]', e); } }
    const G = keep && !(best && best[0] < keep[0]) ? keep[1] : best ? best[1] : null;
    return G && this._howTo(C, G);
  },
  /** 가는 법을 한 토막 붙인다(활공 · 지도로 옮겨 가기 · 돌아가는 길 · 높은 곳 가운데 하나). 한번 붙은 말은 경계에서 깜박이지 않게 조금 더 둔다. */
  _howTo(C, G) {
    if (!['poi', 'village', 'boss', 'beacon', 'region'].includes(G.kind)) { this._tail = null; return G; }
    const base = G.base || G.text, R = C.to(G.x, G.z), id = G.kind + ':' + G.id, was = this._tail?.id === id ? this._tail.how : '';
    const k = (how) => (was === how ? ROUTE.settle : 1), walk = R.foot === null ? R.s : R.foot;
    let how = '', text = '', travel = null, y = 0;
    try { y = height(G.x, G.z); } catch (_) { y = 0; }
    if (base.includes(GLIDE_TAIL)) how = 'glide';
    else if (R.air) { how = 'glide'; text = GLIDE_TAIL; }
    else if (R.spot && walk > ROUTE.far * k('map') && walk - R.via > ROUTE.save * k('map') && (R.via < walk * 0.5 / k('map') || walk - R.via > ROUTE.long * k('map'))) {
      how = 'map'; travel = { id: R.spot.id, vista: R.spot.vista };
      text = R.spot.id === G.id ? `${this._mapWord()} 누르면 바로 간다` : `${this._mapWord()} ${josa(R.spot.name, '으로', '로')} 가면 가깝다`; // 와 보기만 하고 둘러보지 않은 전망 지점은 그곳이 곧 이동 자리다
    } else if (walk < Infinity && walk > R.s * ROUTE.round * k('round') && walk - R.s > ROUTE.more * k('round')) { how = 'round'; text = '돌아가는 길'; }
    else if (y - C.p.y > ROUTE.up * k('high')) { how = 'high'; text = '높은 곳'; }
    this._tail = { id, how };
    const full = text ? `${base} · ${text}` : base;
    if (full === G.text && (G.travel?.id || null) === (travel?.id || null)) return G;
    const out = { ...G, base, text: full };
    if (travel) out.travel = travel; else delete out.travel;
    return out;
  },
  // ------------------------------------------------------------------ 막힌 사람
  /** 움직이려고 하는가 / 다른 일을 하는 중인가(싸움·시험·창·장면) */
  _moving(p) { const m = p.input?.move; return !!m && Math.hypot(m.x || 0, m.y || 0) > 0.3; },
  _busy(g) { return !!(g.interior || g.physics?.interior || g.sys.bosses?.active || g.sys.pois?.trial || g.sys.enemies?.aggroCount > 0 || g.ui?.modalOpen || g.cutsceneDepth > 0 || g.player.state === 'dead' || g.player.state === 'locked'); },
  /** 목표로 가 보려 하는데(싸우지 않고 움직인 시간만 센다) ROUTE.try초 동안 조금도 가까워지지 않았다: 미뤄 두고 다른 것을 권한다. */
  _tryTick(dt, g) {
    const G = this._goal, p = g.player;
    const site = G?.kind === 'rest' && this._surfaceSites(g).find((q) => q.id === G.id), fresh = !!site && !site.open; // 켜진 쉼터는 지도로 갈 수 있다
    if (!G || !(fresh || ['poi', 'village', 'boss', 'beacon', 'region'].includes(G.kind)) || this._busy(g)) return;
    const key = G.kind + ':' + G.id, s = Math.hypot(G.x - p.pos.x, G.z - p.pos.z), f = this._way?.walk(p.pos.x, p.pos.z, G.x, G.z) ?? null, T = this._try;
    if (!T || T.key !== key || Math.hypot(p.pos.x - T.x, p.pos.z - T.z) > ROUTE.jump) { this._try = { key, s, f, t: 0, x: p.pos.x, z: p.pos.z }; return; }
    T.x = p.pos.x; T.z = p.pos.z;
    let up = 0;
    try { up = Math.abs(height(G.x, G.z) - p.pos.y); } catch (_) { up = 0; }
    const here = s <= ROUTE.here && up < 12;
    if (s < T.s - ROUTE.closer || (f !== null && f < (T.f ?? Infinity) - ROUTE.closer)) { T.s = Math.min(T.s, s); if (f !== null) T.f = Math.min(T.f ?? Infinity, f); T.t = 0; if (!here) return; }
    if (this._moving(p)) { if (here) { T.n = (T.n || 0) + dt; T.t = 0; } else T.t += dt; }
    if (T.t < ROUTE.try && !(T.n >= ROUTE.linger)) return;
    this._try = null;
    const id = (fresh ? 'rest.' : '') + G.id;
    const was = g.state.progress.setbacks?.[id]?.way | 0;
    this._setback(id, SETBACK.deaths);
    g.state.progress.setbacks[id].way = Math.min(3, was + 1); // 져서 물러난 것이 아니다: 레벨부터 올리라고 하지 않는다
    this._goalT = 0;
  },
  /** 빠져나갈 길이 없는 웅덩이나 바위틈에서 애쓰고 있다: 지도로 나갈 수 있다고 한 줄 알린다. */
  _stuckTick(dt, g) {
    const p = g.player, K = this._stuck || (this._stuck = { x: p.pos.x, z: p.pos.z, t: 0, cool: 0 }), W = this._way, G = this._goal;
    K.cool -= dt;
    if (this._busy(g) || !this._spots(g).length) return;
    // 웅덩이 안에 지금 목표가 있으면 갇힌 것이 아니라 볼일이 있는 것이다
    const pit = !!W?.closed && Math.hypot(p.pos.x - W.at.x, p.pos.z - W.at.z) < 90 && !(G && W.walk(p.pos.x, p.pos.z, G.x, G.z) < Infinity);
    const home = this._surfaceSites(g).some((q) => q.d < 40) || MAP_VILLAGES.some((v) => Math.hypot(v.x - p.pos.x, v.z - p.pos.z) < 60);
    if (home || (!pit && Math.hypot(p.pos.x - K.x, p.pos.z - K.z) > ROUTE.pocket)) { K.x = p.pos.x; K.z = p.pos.z; K.t = 0; return; }
    if (pit) { K.x = p.pos.x; K.z = p.pos.z; }
    if (this._moving(p)) K.t += dt;
    if (K.t < ROUTE.stuck || K.cool > 0 || g.sys.hud?._cue?.t > 0) return;
    K.t = 0; K.cool = ROUTE.again;
    g.sys.hud?.cue?.(`길이 막혔으면 ${this._mapWord()} 켜진 쉼터를 눌러 바로 갈 수 있다`, { key: 'stuck', sec: 8 });
  },
  /** 나침반의 '다음 할 일' 표식 하나. 깊은목 안에서는 아래층 표식(abyssNext)이 같은 일을 하므로 겹쳐 띄우지 않는다. */
  _goalMarker(game) {
    const hud = game.sys.hud;
    if (!hud?.setMarker) return;
    const G = this.nextGoal(), on = G && G.kind !== 'abyss';
    const k = on ? `${G.kind}:${G.id}:${Math.round(G.x)}:${Math.round(G.z)}` : '';
    if (k === this._goalKey) return;
    this._goalKey = k;
    hud.setMarker('next', on ? { x: G.x, z: G.z, icon: '◇', color: '#ffe2a0', label: `다음 · ${G.name}` } : null);
  },

  // ------------------------------------------------------------------ 레벨 업 신호 · 첫 밤
  /** 레벨을 올릴 만큼 경험치가 찼다: 레벨마다 한 번 알린다. 보스전·장면·창·죽음 중에는, 그리고 다른 한 줄 신호(층 규칙·도움말)가 떠 있으면 끝날 때까지 미룬다. */
  _canTick(game) {
    const L = this.level();
    if (this._canLv === L || !this._canLevel()) return;
    if (game.sys.bosses?.active || game.ui?.modalOpen || game.cutsceneDepth > 0 || game.hudVisible === false || game.player?.state === 'dead' || game.sys.hud?._cue?.t > 0) return;
    this._canLv = L;
    game.events.emit('progress:canLevel', { level: L });
    game.audio?.sfx?.('chime', { volume: 0.45, pitch: 1.2 });
    const s = game.interior ? null : this._surfaceSites(game).find((q) => q.open);
    game.sys.hud?.cue?.(s ? `레벨을 올릴 수 있다 · 가까운 쉼터: ${s.name}` : '레벨을 올릴 수 있다 · 쉼터에서 올린다', { key: 'canLevel', sec: 5, pos: s ? { x: s.x, z: s.z } : null });
  },
  /** 첫 밤 유예를 끝낸다(첫 새벽 또는 레벨 4). 유예를 받은 적 없는 기록의 깃발은 건드리지 않는다. */
  _graceTick(game) {
    const P = this._P();
    if (!P.graceNight) return;
    const day = game.sky?.day ?? 1, h = game.sky?.hours ?? 12;
    if (this.level() < GRACE.level && !(day > GRACE.day || (day === GRACE.day && h >= GRACE.hour))) return;
    P.graceNight = false;
    if (game.setFlag) game.setFlag('enemies.noElite', false); else game.state.flags['enemies.noElite'] = false;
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
    // 첫 밤 유예: 밤의 정예(거둠이)는 첫 새벽이나 레벨 4부터 나온다(_graceTick이 거둔다)
    P.graceNight = true;
    st.flags['enemies.noElite'] = true;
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
    this._wayNow(p?.pos?.x, p?.pos?.z);
    try { this.discoverRegion(regionAt(p.pos.x, p.pos.z), true); } catch (_) { this.discoverRegion(0, true); }
    this._lastTier = this.tier();
    this._hintPending = true;
    this._questKey = null;
    return true;
  },
  onNewGame(state, game) {
    this._P(state);
    this._endT = 0; this._loadedEnded = false; this._questKey = null; this._wKey = ''; this._lastTier = tierOfState(state);
    this._goal = null; this._goalT = 0; this._canLv = 0;
    this._wayReset();
    this._hideHint();
    this._syncHudMode();
    tipsSystem.onNewGame(state, game);
  },
  onLoad(state, game) {
    const P = this._P(state);
    this._endT = 0; this._questKey = null; this._wKey = ''; this._lastTier = tierOfState(state);
    this._goal = null; this._goalT = 0;
    this._wayReset();
    if (isOpen(game)) this._wayNow(state.player?.pos?.[0], state.player?.pos?.[2]);
    if (isOpen(game) && (!P.setbacks || typeof P.setbacks !== 'object' || Array.isArray(P.setbacks))) P.setbacks = {}; // 거듭 쓰러진 자리: 옛 기록에는 없다
    if (typeof P.graceNight !== 'boolean') P.graceNight = false; // 옛 기록에는 첫 밤 유예가 없다
    this._canLv = (state.essence || 0) >= this.xpNeed() ? state.ripen || 1 : 0; // 불러온 순간 이미 올릴 수 있던 레벨은 다시 알리지 않는다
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
    tipsSystem.onLoad(state, game);
  },
  _wayReset() { this._way?.reset(); this._visit = null; this._boards = {}; this._try = null; this._stuck = null; this._tail = null; this._spotL = null; this._pts = null; this._blind = false; this._wayHold = false; },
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
      // 되묻는 창으로 묻는다: 같은 자리의 단추가 '확정'으로 바뀌는 방식은 두 번 누르기에 저절로 눌려, 끝까지 키운 기록이 사라졌다
      btns.append(mk('다음 회차', async () => {
        const S = g.sys.screens;
        if (S?.confirm && !await S.confirm({ text: '다음 회차를 시작한다. 레벨과 장비는 처음으로 돌아간다.', fine: '부적과 사냥 기록은 남고, 적은 1.4배 강해진다. 되돌릴 수 없다.', yes: '다음 회차 시작', no: '취소', danger: true })) return;
        close();
        try { g.sys.loot.startNextCycle(); } catch (e) { console.error('[progress next cycle]', e); }
      }));
    }
    const note = document.createElement('div'); note.className = 'ow-end-note'; note.textContent = '다음 회차는 쉼터 메뉴에서도 시작할 수 있다.';
    panel.append(h2, sub, rows, credit, btns, note);
    close = g.ui.openModal(panel, { escClose: false, keys: true });
  },

  // ------------------------------------------------------------------ 조작 안내 3줄
  showHint(sec = 40) {
    if (!HAS_DOM || !this.game.ui?.root) return;
    this._css();
    if (!this.hintEl) {
      this.hintEl = document.createElement('div');
      this.hintEl.className = 'ow-hint';
      this.game.ui.root.appendChild(this.hintEl);
      this._hintSig = '';
    }
    this._fillHint();
    this.hintEl.classList.add('on');
    this._hintT = sec;
    this._P().hints.controls = true;
  },
  /** 안내 글을 지금 바인딩으로 다시 쓴다(떠 있는 동안 키를 바꾸면 따라 바뀐다). */
  _fillHint() {
    const L = hintLines(this.game), sig = L.join('|');
    if (!this.hintEl || sig === this._hintSig) return;
    this._hintSig = sig;
    this.hintEl.replaceChildren(...L.map((l) => { const d = document.createElement('div'); d.textContent = l; return d; }));
  },
  _hideHint() { this._hintT = 0; this._hintPending = false; if (this.hintEl) this.hintEl.classList.remove('on'); },

  // ------------------------------------------------------------------ HUD: 레벨·경험치·은화 한 줄, 목표 추적
  /** 당도 줄은 자유 탐험에서 숨긴다(hud.js를 고치지 않고 여기서 가린다). */
  _syncHudMode() {
    const hud = this.game.sys?.hud, open = this.isOpenWorld();
    // 이야기 모드로 바뀌었다: 자유 탐험이 써 둔 추적 칸과 표식을 거둔다(이야기의 것은 quests가 이 뒤에 쓴다)
    if (!open && hud) {
      if (this._questOn) hud.setQuest?.('', '');
      this._questOn = false; this._questKey = null;
      for (const id of ['xpdrop', 'abyssNext', 'next']) hud.setMarker?.(id, null);
      this._xpKey = this._abyssKey = this._goalKey = '';
    }
    if (!HAS_DOM || !hud?.tl) return;
    const sugarRow = hud.sgBar?.parentNode;
    if (sugarRow?.style) sugarRow.style.display = open ? 'none' : '';
    if (this.rowEl) this.rowEl.style.display = open && this.hudWidget ? '' : 'none';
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
  /** 추적 칸(화면 오른쪽 위): 다음 할 일 한 줄, 주 목표(보스·봉화 한 줄 + 최종 던전 한 줄), 받은 게시판 의뢰 3개까지. */
  _tracker(game) {
    const hud = game.sys.hud;
    if (!hud?.setQuest) return;
    const O = this.objectives(), G = this.nextGoal();
    // 깊은목 안에서는 '다음'과 최종 던전 줄이 같은 말이 된다: 아래 줄은 몇 층인지만 남긴다
    const fl = G && game.interior?.abyss ? game.sys.abyss?.floor | 0 : 0;
    if (fl > 0) { const f = O.find((o) => o.id === 'final'); if (f && !f.done) f.text = `최종 던전: B${fl}/4`; }
    let act = [];
    const BS = game.sys.bounties;
    try { act = (BS?.active?.() || []).slice(0, 3); } catch (_) { act = []; }
    const bl = act.map((b) => { const D = BS.describe(b); return `의뢰 · ${D.title}${D.progress ? ` (${D.progress})` : ''}`; });
    const key = (G ? G.text : '') + '#' + O.map((o) => o.text).join('|') + '#' + bl.join('|');
    const empty = hud.questEl ? hud.questEl.childElementCount === 0 : this._questKey == null;
    if (key === this._questKey && !empty) return;
    this._questKey = key;
    const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');
    const head = O.filter((o) => o.id !== 'final');
    const fin = O.find((o) => o.id === 'final');
    // 긴 줄은 ' · '에서 넘긴다: '지도(M)'와 '에서'가 두 줄로 갈라지지 않게. 첫 토막은 '다음:'과 한 줄에 둔다
    const next = G ? `다음: ${esc(G.text)}`.split(' · ') : [];
    let html = G ? `<div class="ow-obj ow-next">${next[0]}${next.slice(1).map((t) => ` · <span>${t}</span>`).join('')}</div>` : '';
    html += `<div class="ow-obj">${head.map((o) => `<span class="${o.done ? 'done' : ''}">${esc(o.text)}</span>`).join(' · ')}</div>`;
    if (fin) html += `<div class="ow-obj${fin.done ? ' done' : ''}">${esc(fin.text)}</div>`;
    html += bl.map((t) => `<div class="ow-obj ow-bounty">${esc(t)}</div>`).join('');
    this._questOn = true;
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
    if (game.mode === 'play') { this._goalT -= dt; this._wayTick(dt, game); }
    tipsSystem.update(dt, game);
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
    const el = 0.5 - this._t; // 지난번부터 흐른 시간
    this._t = 0.5;
    this._armEnding();
    const p = game.player;
    if (p && !game.interior && !game.physics?.interior) {
      let r = -1;
      try { r = regionAt(p.pos.x, p.pos.z); } catch (_) { r = -1; }
      if (r >= 0) this.discoverRegion(r);
    }
    this._checkTier();
    this._graceTick(game);
    this._canTick(game);
    if (game.settings?.hudNextGoal !== false) this._tryTick(el, game);
    if (game.settings?.tips !== false) this._stuckTick(el, game);
    if (this._hintT > 0) this._fillHint();
    this._hudRow(game);
    this._tracker(game);
    this._xpMarker(game);
    this._abyssMarker(game);
    this._goalMarker(game);
  },

  _css() {
    if (!HAS_DOM || this._cssDone || !document.head) return;
    this._cssDone = true;
    const s = document.createElement('style');
    s.id = 'ow-progress-css';
    s.textContent = `
      .ow-row{display:flex;align-items:center;gap:10px;margin-top:5px;font-size:13px;letter-spacing:.3px;color:#d8cfc2;text-shadow:var(--hud-edge);white-space:nowrap}
      .ow-row .lv{font-weight:600;color:#efe6d6}
      .ow-row .xpb{display:inline-block;width:92px;height:5px;background:rgba(0,0,0,.5);border:1px solid rgba(216,207,194,.3)}
      .ow-row .xpb i{display:block;height:100%;background:#b9a36a}
      .ow-row .coin{color:#cfd3d8}
      .ow-row .up{display:none;color:#e0b25a;border:1px solid rgba(224,178,90,.6);padding:0 6px;font-size:12px}
      .ow-row.can .up{display:inline-block}
      .ow-row.can .xpb i{background:#e0b25a}
      .ow-obj{line-height:1.55}
      .ow-obj.done{opacity:.5;text-decoration:line-through}
      .ow-obj.ow-next{color:#ffe2a0;font-weight:600;word-break:keep-all;margin-bottom:3px}
      .ow-obj.ow-next span{display:inline-block}
      .ow-hint{position:fixed;left:50%;top:158px;transform:translateX(-50%);max-width:min(880px,92vw);padding:10px 16px;background:rgba(12,12,14,.72);border:1px solid rgba(216,207,194,.28);color:#e2dacb;font-size:14px;line-height:1.7;text-align:center;pointer-events:none;opacity:0;transition:opacity .6s;word-break:keep-all;z-index:6}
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
