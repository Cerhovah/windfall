// stats (A5): 스탯, 파생 수치, 출신, 숙성(레벨)과 숙성 UI, 잔향첩(기억 지불·되찾기), 이름 글자, 진액·소금·당도,
// 특성 자동 획득·장착, 숙련과 흉터. GDD 10.1~10.3, 10.7, 16.5, 21.
// 계약(ARCHITECTURE §5): derived, addEssence, spendEssence, addSalt, spendSalt, addSugar, ripen, burnMemory, regainMemory,
// memories, displayName, addTrait, penalizeMaxHp. 이벤트 essence, stats:ripen, memory:burn, memory:regain, trait, sugar.
import {
  ORIGINS, ORIGIN_ORDER, MEMORY_KIND, buildMemoryList, ripenNeed, RIPEN_MAX, RIPEN_HP_COST, RIPEN_HP_CAP,
  RIPEN_REFUSE_HUSK, SKILL_OFFER_LEVELS, MASTERY_STEPS, masteryLevelOf, MASTERY_POWER, MASTERY_RECOVERY, DEFAULT_REG_NO, NAME_PREFIX, RIPEN_MEMORY_SUGAR, NAME_LETTER_STAT,
  levelNeed, OPEN_LEVEL_MAX,
} from '../data/memories.js';
import { isOpen } from './progress.js';
import { TRAITS, TRAIT_ORDER, TRAIT_SLOTS, PERKS, PERK_ORDER, PERK_EVERY, perkAtLevel, perkOffer } from '../data/traits.js';
import { skillDamage as skillDamageCalc, weightTierOf, WEIGHT_NAMES } from '../data/items.js';
import { h } from '../ui/ui.js';
import { darkness } from '../data/creatures.js';
import { josa } from '../data/npcs.js';

export const STAT_KEYS = ['str', 'dex', 'vit', 'sen', 'wil'];
export const STAT_NAMES = { str: '근력', dex: '민첩', vit: '지구', sen: '감응', wil: '의지' };
/** 레벨 업 화면(자유 탐험)에 쓰는 능력치 설명 */
export const STAT_DESC = {
  str: '무거운 무기의 피해가 오른다. 들 수 있는 무게 +2, 막기 기력 소모 −1%',
  dex: '가벼운 무기의 피해가 오른다. 최대 기력 +2, 기력 회복 +1.4%',
  vit: '최대 체력 +8, 방어 +2, 덜 휘청인다',
  sen: '무기 기술과 계약 기술의 피해 +4%(20을 넘으면 +2%)',
  wil: '병 회복량 +6%, 부적 효과와 숫돌 시간 +5%, 막기 기력 소모 −2%(20을 넘으면 절반). 20이 되면 계약 위반 한 번을 넘긴다',
};
// ---- 자유 탐험의 감응·의지. 이야기 모드의 식은 그대로다(감응 0.04씩 끝까지, 의지는 당도와 금기만).
/** 이 값까지는 1점이 온전한 1점, 그 위로는 절반 */
export const OPEN_STAT_SOFT = 20;
export const OPEN_SEN_SKILL = 0.04;
/** 의지 1점(10 기준)이 더하는 몫. 의지 10점이 근력 10점과 비슷한 값이 되게 맞췄다(tools/economy.sim.mjs). */
export const OPEN_WIL = { flask: 0.06, proc: 0.05, guard: 0.02 };
export function openStatPoints(v) { return Math.min(OPEN_STAT_SOFT, v) - 10 + 0.5 * Math.max(0, v - OPEN_STAT_SOFT); }
/** 능력치 다시 나누기(자유 탐험, 화덕): 처음 한 번은 값이 없고, 그 뒤로는 은화 30 + 10 × 레벨 */
export function respecCost(level = 1, times = 0) { return times > 0 ? 30 + 10 * Math.max(1, level | 0) : 0; }
const SUGAR_STEPS = [30, 50, 75, 80, 90, 100];
const KILL_SOURCES = new Set(['kill', 'enemy', 'execute', 'boss', 'elite']);
const LANTERN_BASE_RANGE = 9;   // systems/lantern.js LANTERN.range (순환 import를 피하려고 값만 둔다)
const GLIDE_STAMINA_PER_SEC = 4; // 낙하 망토 활공 기력 소모(특성 '두 번 죽지 않은 날'이 배율로 깎는다)
const HUSK_CONFIRM_CHAPTER = 9;  // GDD 10.6: 9화 이후에만 쭉정이 전직 확정
const HUSK_SUGAR = -30;          // GDD 16.5: 쭉정이 전직 당도 −30
/** 독 장판(늘봄 포자 구름 등) 판별: zone 피해의 id·tag. */
function isPoisonZone(src) {
  if (!src || src.kind !== 'zone') return false;
  if (src.poison || src.tag === 'poison' || (Array.isArray(src.tags) && src.tags.includes('poison'))) return true;
  return /cloud|poison|spore|toxin/i.test(String(src.id || ''));
}

// ------------------------------------------------------------------ 시스템 문구 (마름 문체 3단계: s1 / s2 / s3)
// GDD 5.4 표에 있는 키는 systemUI.say(key)로 보내고, 여기 없는 A5 전용 문구는 단계별 세 벌을 직접 고른다.
const SAY_FALLBACK = {
  'levelup.offer': '[안내] 숙성(레벨 업)이 가능합니다. 정산 비용: 기억 1건.',
  'levelup.done': '[안내] 숙성 {n}단계를 축하합니다.',
  'levelup.refuse': '[안내] 숙성을 보류하였습니다. 다음 기회를 안내하겠습니다.',
  'memory.burn': "[안내] 항목 '{m}'{m~이/가} 정산되었습니다.",
  'memory.gone': '[안내] 이 항목은 귀하에게 필요하지 않습니다.',
  'forbid.break': '[안내] 계약 위반을 확인하였습니다. 계약이 파기됩니다.',
  'shop.greet': '[안내] 마름 상점입니다. 결제 수단: 최대 체력.',
  'shop.noreturn': '[안내] 반품 불가.',
};
export const LINES = {
  'ripen.locked': ['[안내] 숙성(레벨 업) 자격: 선별 통과 후 부여.', '[통지] 숙성 자격 없음.', '[수확] 아직 덜 익었다.'],
  'ripen.short': ['[안내] 진액(경험치) 부족. 필요 {need}.', '[통지] 진액 부족. {need} 필요.', '[수확] 더 모아 와라. {need}.'],
  'ripen.max': ['[안내] 숙성 상한에 도달하였습니다.', '[통지] 숙성 상한.', '[수확] 다 익었다.'],
  'ripen.husk': ['[안내] 숙성 대상이 아닙니다.', '[통지] 분류 외 개체.', '[수확] 껍질뿐이군.'],
  'ripen.offer2': ['[안내] 정산 비용: 기억 1건.', '[통지] 비용: 기억 1건.', '[수확] 껍질을 내놓아라.'],
  'ripen.pick': ['[안내] 선택하십시오.', '[통지] 선택할 것.', '[수확] 골라라.'],
  'ripen.hp': ['[안내] 최대 체력 −{n} 정산을 확인하였습니다.', '[통지] 최대 체력 −{n}.', '[수확] 살 {n}. 받았다.'],
  'ripen.husk.open': ['[경고] 보류 누적. 분류 재검토 대상.', '[경고] 거부 누적. 분류 보류.', '[수확] 익지 않는 것은 쭉정이다.'],
  'regain': ["[안내] 항목 '{m}' 복원. 기록 정정.", "[통지] '{m}' 복원.", "[수확] '{m}'. 뱉어 냈군."],
  'regain.none': ['[안내] 복원 가능한 항목이 없습니다.', '[통지] 복원 대상 없음.', '[수확] 남은 게 없다.'],
  'trait': ["[안내] 특성 '{t}' 등록.", "[통지] 특성 '{t}'.", "[수확] '{t}'. 맛이 든다."],
  'mastery': ['[안내] 숙련 {n}단계. 흉터 기록.', '[통지] 숙련 {n}. 흉터 1.', '[수확] 숙련 {n}. 잘 배었다.'],
  'name.gone': ['[안내] 낙과 {no}호 님, 확인되었습니다.', '[통지] 낙과 {no}호.', '[수확] {no}호. 이름은 이제 없다.'],
  'pts': ['[안내] 잔여 포인트 {n}.', '[통지] 잔여 포인트 {n}.', '[수확] {n}. 써라.'],
  'husk.wait': ['[안내] 분류 재검토 중. 9화 이후 확정 가능.', '[통지] 분류 확정 보류. 9화 이후.', '[수확] 아직은 껍질도 못 된다.'],
  'husk.done': ['[안내] 분류: 쭉정이. 숙성 대상에서 제외되었습니다.', '[통지] 분류 외 개체 등록.', '[수확] 껍질뿐이군. 버린다.'],
  'hp.cap': ['[안내] 이 대가는 더 지불할 수 없습니다.', '[통지] 지불 한도 초과.', '[수확] 더는 못 깎는다.'],
};
// 다른 팀이 쓰는 특성 이름(카멜·스네이크·GDD 한국어) → data/traits.js id
const TRAIT_ALIAS = {
  selectionSurvivor: 'sorting_survivor', selection_survivor: 'sorting_survivor', sortingSurvivor: 'sorting_survivor', '선별 생존자': 'sorting_survivor',
  carriedBack: 'carried_back', '남을 업은 등': 'carried_back', nightEye: 'night_eye', firstParry: 'first_parry', fireKeeper: 'fire_keeper',
  refusingHand: 'refusing_hand', tastySmell: 'tasty_smell', notTwice: 'not_twice', rewoundHand: 'rewound_hand',
};
export function traitId(id) {
  if (!id || TRAITS[id]) return id;
  if (TRAIT_ALIAS[id]) return TRAIT_ALIAS[id];
  const snake = String(id).replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
  if (TRAITS[snake]) return snake;
  for (const k in TRAITS) if (TRAITS[k].name === id) return k;
  return id;
}
function f(o, k) { return (o && o[k]) || 0; }
function fmt(s, vars) {
  if (!vars) return s;
  return s.replace(/\{(\w+)~([^/}]*)\/([^}]*)\}/g, (_, k, a, b) => (vars[k] != null ? (josa(String(vars[k]), a, b).slice(String(vars[k]).length)) : a))
    .replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
}
function stageOf(game) { return Math.max(1, Math.min(3, game?.state?.sys?.stage || 1)); }
/** GDD 5.4 키 문구: systemUI가 있으면 단계·스택 처리를 맡긴다. */
export function sysSay(game, key, vars) {
  const S = game?.sys?.systemUI;
  if (S?.say) { try { S.say(key, vars); return; } catch (e) { console.warn('[stats] systemUI.say', key, e); } }
  const t = SAY_FALLBACK[key];
  if (t) game?.ui?.toast?.(fmt(t, vars), '', 2800);
}
/** A5 전용 문구 키(LINES) 또는 이미 완성된 문장 배열 [s1,s2,s3]. */
export function sysLine(game, key, vars) {
  const set = Array.isArray(key) ? key : LINES[key];
  if (!set) return;
  const text = fmt(set[stageOf(game) - 1] || set[0], vars);
  const S = game?.sys?.systemUI;
  if (S?.stack) { try { S.stack([text]); return; } catch (e) { console.warn('[stats] systemUI.stack', e); } }
  game?.ui?.toast?.(text, '', 2800);
}
/** 하솔의 속삭임 채널(dialog), 없으면 자막. */
export function whisper(game, text, sec = 3.2) {
  if (isOpen(game)) return; // 하솔의 목소리는 이야기 전용
  const D = game?.sys?.dialog;
  if (D?.whisper) { try { D.whisper(text, sec); return; } catch (_) { /* fall through */ } }
  game?.ui?.subtitle?.(text, sec);
}
export function sfx(game, name, opts) { try { game?.audio?.sfx?.(name, opts); } catch (_) { /* optional sound */ } }

// ------------------------------------------------------------------ 공용 스타일 (A5 모달·경고 오버레이)
let _styled = false;
export function ensureStyle() {
  if (_styled || typeof document === 'undefined') return;
  _styled = true;
  const css = `
.wf-sys{font-family:"D2Coding","Consolas",monospace;color:#cfe3ff;background:rgba(8,10,16,.93);border:1px solid #8fa6c8;padding:18px 22px;width:min(780px,94vw);max-height:90vh;overflow:auto;box-shadow:0 0 0 1px rgba(207,227,255,.06),0 24px 70px rgba(0,0,0,.65);letter-spacing:.01em;font-size:14px;line-height:1.5;border-radius:0}
.wf-sys h3{margin:0 0 4px;font-size:15px;font-weight:600;color:#cfe3ff}
.wf-sys .wf-line{margin:2px 0;color:#cfe3ff}
.wf-sys .wf-dim{color:#7f93b3}
.wf-sys .wf-warn{color:#c86a62}
.wf-sys .wf-rule{height:1px;background:#2c394d;margin:10px 0}
.wf-sys .wf-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:6px 0}
.wf-sys .wf-sp{flex:1}
.wf-btn{font:inherit;font-size:13px;color:#cfe3ff;background:rgba(12,16,24,.7);border:1px solid #6d82a3;padding:6px 14px;cursor:pointer;border-radius:0}
.wf-btn:hover{background:rgba(143,166,200,.16)}
.wf-btn.on{background:rgba(138,92,255,.24);border-color:#8a5cff;color:#e4dcff}
.wf-btn.main{border-color:#cfe3ff}
.wf-btn:disabled{opacity:.33;cursor:default;background:transparent}
.wf-grid{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:6px;margin-top:6px}
.wf-cell{font:inherit;border:1px solid #2c394d;padding:7px 6px;min-height:62px;font-size:12px;line-height:1.35;cursor:pointer;background:rgba(16,22,34,.75);color:#cfe3ff;text-align:left;border-radius:0;position:relative}
.wf-cell .k{display:block;color:#7f93b3;font-size:10px;margin-bottom:3px}
.wf-cell .b{display:block;color:#8fa6c8;font-size:10px;margin-top:4px}
.wf-cell.rec{border-color:#8fa6c8;box-shadow:inset 0 0 14px rgba(207,227,255,.10)}
.wf-cell.rec::after{content:"";position:absolute;inset:-1px;border:1px solid rgba(207,227,255,.5);animation:wfRec 2.4s ease-in-out infinite;pointer-events:none}
.wf-cell.sel{border-color:#8a5cff;background:rgba(138,92,255,.20)}
.wf-cell.name .ch{display:block;font-size:22px;color:#e9e4d8;margin-top:2px}
.wf-cell.burned{background:repeating-linear-gradient(-14deg,#070709 0 7px,#101013 7px 10px);color:#2f323a;cursor:default;text-decoration:line-through;border-color:#16181d}
.wf-cell.burned .k,.wf-cell.burned .b{color:#2a2d34}
.wf-cell.regained{border-style:dashed}
.wf-perks{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:8px 0 4px}
.wf-perkcell{min-height:96px;border-color:#8fa6c8;padding:10px}
.wf-perkcell:hover{background:rgba(143,166,200,.16)}
.wf-perkcell .nm{display:block;font-size:14px;color:#e9e4d8;margin:2px 0 6px}
.wf-perkcell .b{font-size:12px;color:#cfe3ff;line-height:1.45}
.wf-stat{display:inline-flex;gap:6px;align-items:center;border:1px solid #2c394d;padding:4px 8px}
.wf-sys.wf-level{font-family:var(--font,inherit);color:#e2dacb;background:rgba(16,13,11,.96);border-color:#6b5a42;width:min(640px,94vw);max-height:94vh}
.wf-sys.wf-level h3{color:#efe6d6;font-size:20px;letter-spacing:.2em;margin-bottom:8px}
.wf-sys.wf-level .wf-line{color:#e2dacb}
.wf-sys.wf-level .wf-dim{color:#a39a8a;font-size:13px}
.wf-sys.wf-level .wf-foot{position:sticky;bottom:-18px;margin:8px -22px -18px;padding:8px 22px 12px;background:#100d0b;border-top:1px solid #3a3128}
.wf-sys.wf-level .wf-warn{color:#d0806a}
.wf-sys.wf-level .wf-rule{background:#3a3128}
.wf-sys.wf-level .wf-lv{font-size:17px;color:#efe6d6}
.wf-sys.wf-level .wf-btn{color:#e2dacb;border-color:#6b5a42;background:rgba(30,24,20,.7)}
.wf-sys.wf-level .wf-btn.main{border-color:#d8c8b0}
.wf-sys.wf-level .wf-stat{border-color:#3a3128}
.wf-stats{display:grid;grid-template-columns:1fr;gap:6px;margin:8px 0 2px}
.wf-sys.wf-level .wf-cell{color:#e2dacb;background:rgba(30,24,20,.75);border-color:#4a3f33}
.wf-statcell{min-height:0;padding:5px 12px;font-size:14px;display:flex;flex-direction:column;gap:1px}
.wf-statcell:hover:not(:disabled){background:rgba(224,178,90,.14);border-color:#e0b25a}
.wf-statcell:disabled{opacity:.5;cursor:default}
.wf-statcell .nm{display:flex;justify-content:space-between;font-size:15px;color:#efe6d6}
.wf-statcell .nm .v{color:#e0b25a}
.wf-sys.wf-level .wf-statcell .b{color:#a39a8a;font-size:12.5px;margin-top:0}
.wf-sys.wf-level .wf-statcell .b.gain{color:#d9c9a4}
.wf-sys.wf-level .wf-perkcell{border-color:#6b5a42}
.wf-sys.wf-level .wf-perkcell .b{color:#cbbfa9}
.wf-sys.wf-level .wf-perkcell .k{color:#a39a8a}
.wf-tag{font-size:11px;color:#7f93b3;border:1px solid #2c394d;padding:1px 6px}
@keyframes wfRec{0%,100%{opacity:.15}50%{opacity:.8}}
#wf-edge{position:fixed;inset:0;pointer-events:none;z-index:40;opacity:0;box-shadow:inset 0 0 140px 24px rgba(179,38,30,.85)}
#wf-edge.pulse{animation:wfPulse .3s ease-out 1}
#wf-edge.grey{box-shadow:none;background:rgba(150,150,150,.18);backdrop-filter:grayscale(1);-webkit-backdrop-filter:grayscale(1);animation:wfGrey .45s ease-out 1}
#wf-edge.violet{box-shadow:inset 0 0 120px 18px rgba(138,92,255,.42);opacity:1;animation:none}
@keyframes wfPulse{0%{opacity:0}35%{opacity:1}100%{opacity:0}}
@keyframes wfGrey{0%{opacity:1}100%{opacity:0}}
`;
  const el = document.createElement('style');
  el.id = 'wf-a5-style';
  el.textContent = css;
  document.head.appendChild(el);
}

/** 화면 가장자리 연출: 'pulse'(금기 경고 붉은 맥동 0.3초) | 'grey'(되짚는 걸음) | 'violet'(강제 숙성 지속, on/off) */
let _edge = null;
export function edgeFx(kind, on = true) {
  if (typeof document === 'undefined') return;
  ensureStyle();
  if (!_edge) { _edge = document.createElement('div'); _edge.id = 'wf-edge'; document.body.appendChild(_edge); }
  if (kind === 'violet') { _edge.classList.toggle('violet', !!on); return; }
  _edge.classList.remove('pulse', 'grey');
  void _edge.offsetWidth; // restart animation
  _edge.classList.add(kind);
}

// ------------------------------------------------------------------ 시스템
export const statsSystem = {
  name: 'stats',
  game: null,
  derived: {
    hpMax: 100, staminaMax: 100, staminaRegenMul: 1, poise: 8, defense: 0, weightRatio: 0.2, weightTier: 0, weight: 0, capacity: 40,
    dodgeCostAdd: 0, attackStaminaMul: 1, blockStaminaMul: 1, flaskMul: 1, fallDmgMul: 1,
    str: 11, dex: 12, vit: 12, sen: 13, wil: 12,
    skillMul: 1, sugarGainMul: 1, essenceMul: 1, nightVision: 0, parryWindowAdd: 0, lanternRadiusAdd: 0, oilUseMul: 1,
    dejaLead: 0.3, restHealAdd: 0, enemyDmgMul: 1, detectMul: 1, executeMul: 1, thrustMul: 1, maleumCdMul: 1,
    poisonRes: 0, glideStaminaMul: 1, hearthFlaskMinus: 0, companionDefense: 0, willGrace: false, reqMet: true, procDurMul: 1,
  },
  _bare: { str: 11, dex: 12, vit: 12, sen: 13, wil: 12, hp: 0, sta: 0, staMul: 1, def: 0, block: 0, flask: 0, open: false }, // 장비를 뺀 몫(_recompute가 채운다)
  _list: [],          // 잔향첩 정의(출신·이름에 따라 다시 만든다)
  _byId: new Map(),
  _memDirty: true,
  _mem: { hp: 0, sta: 0, sen: 0, all: 0, origin: 0, names: 0, namesBurned: 0, str: 0, dex: 0, vit: 0, wil: 0 },
  _checkT: 0,
  _sig: '',
  _modal: null,
  _pk: {},            // 고른 특기의 정적 효과 합(perkFx). _pkSig가 바뀔 때만 다시 센다
  _pkSig: null,
  _pkDodgeT: 0,       // 특기 '회피 후 첫 공격 강화' 남은 초
  _pkAtk: null,

  init(game) {
    this.game = game;
    const ev = game.events;
    // 처치 진액은 enemies가 stats.addEssence(n, 'enemy:<kind>')로 직접 지급한다(블러드문·마무리 일격 배율 포함).
    // enemy:dead는 enemies가 지급하지 않은 경우(payload.granted 없음 + 직전 addEssence 기록 없음)에만 대신 지급한다.
    ev.on('enemy:dead', (p) => {
      if (!p || p.granted || p.essenceGranted || p.enemy?.isBoss) return;
      const kind = p.kind || p.enemy?.kind || '';
      if (this._justGranted && (this._justGranted === 'enemy:' + kind || this._justGranted.startsWith('enemy:'))) { this._justGranted = null; return; }
      if (game.sys.enemies?.applyHit) return; // enemies 시스템이 살아 있으면 지급 주체는 enemies
      const n = p.essence ?? p.enemy?.essence ?? 0;
      if (n > 0) this.addEssence(n, 'enemy:' + (kind || 'unknown'));
    });
    ev.on('boss:dead', (p) => {
      if (p?.id === 'scale') { game.setFlag('ripen.unlocked', true); game.setFlag('boss.scale', true); }
    });
    // 피해 보정 훅(combat:modify): 마무리 일격 피해(잿불 이빨), 적 공격력(관측 대상), 그늘 계열 추가 피해(불지기 등)
    ev.on('combat:modify', (ctx) => this._modify(ctx));
    ev.on('player:parry', () => this._count('parry'));
    for (const t of ['ritual', 'hearth:ritual', 'salt:ritual', 'ritual:salt']) ev.on(t, () => this._count('ritual'));
    ev.on('table', () => this._count('table'));
    // 공동 식탁: payload가 communal을 명시하면 그 값을, 없으면 원주민 화덕 식사(native + site)를 센다.
    ev.on('eat', (p) => {
      if (!p) return;
      const table = 'communal' in p ? !!p.communal : !!(p.table || (p.native && p.site));
      if (table) this._count('table');
    });
    // 독 저항(방어구 poisonRes): 독 장판 틱 피해를 그 비율만큼 되돌린다(walker.applyDamage는 사망 판정 전에 player:hurt를 낸다).
    ev.on('player:hurt', (p) => {
      const res = Math.min(0.9, this.derived?.poisonRes || 0);
      const pl = game.player;
      if (!(res > 0) || !pl || !isPoisonZone(p?.src) || !(p.dmg > 0)) return;
      pl.hp = Math.min(this.derived.hpMax, pl.hp + p.dmg * res);
    });
    ev.on('player:death', () => { this._count('deaths'); this._pkDodgeT = 0; });
    // 특기(숙성 3단계마다 고른 것) 가운데 전투 이벤트로 발동하는 것들
    ev.on('player:dodge', () => { if (this.hasPerk('after_dodge')) this._pkDodgeT = PERKS.after_dodge.dur; });
    ev.on('player:block', () => { if (this.hasPerk('block_stamina')) this._perkStamina(PERKS.block_stamina.stamina); });
    ev.on('enemy:broken', () => { const pl = game.player; if (pl && pl.state !== 'dead' && this.hasPerk('break_heal')) pl.heal?.(pl.hpMax * PERKS.break_heal.heal); });
    ev.on('combat:kill', (p) => {
      const pl = game.player;
      if (!pl || pl.state === 'dead') return;
      if (this.hasPerk('kill_stamina')) this._perkStamina(PERKS.kill_stamina.stamina);
      if (p?.execute && this.hasPerk('finish_heal')) pl.heal?.(pl.hpMax * PERKS.finish_heal.heal);
    });
    ev.on('flag', (p) => { if (p && typeof p.key === 'string') this._checkT = 0; });
    ev.on('charSetup:done', () => this._syncOrigin(true));
    ev.on('origin', () => this._syncOrigin(true));
    // 체력은 모든 시스템이 기록을 읽은 뒤에 한 번 더 맞춘다: 부적·계약은 stats보다 늦게 읽혀서, onLoad·onNewGame 안의 최대 체력은 아직 옛것이다
    ev.on('game:loaded', () => this._settleHp(this._savedHp));
    ev.on('game:new', () => this._settleHp());
    ev.on('loot:cycle', () => this._settleHp()); // 다음 회차: 부적은 새 게임이 시작된 뒤에 돌아온다
  },

  /** cur: 저장된 체력(없으면 가득). */
  _settleHp(cur) {
    const p = this.game?.player;
    if (!p) return;
    this._recompute(this.game);
    p.hp = Math.min(this.derived.hpMax, cur > 0 ? cur : this.derived.hpMax);
    p.stamina = Math.min(this.derived.staminaMax, cur > 0 ? p.stamina : this.derived.staminaMax);
  },

  onNewGame(state, game) {
    this._ensureState(state);
    this._pkDodgeT = 0; this._pkAtk = null; this._pkSig = null;
    this.applyOrigin(state.origin.job || 'conv', true);
    this._recompute(game);
    if (game.player) { game.player.hp = this.derived.hpMax; game.player.stamina = this.derived.staminaMax; }
  },

  onLoad(state, game) {
    this._ensureState(state);
    this._rebuildList();
    this._memDirty = true;
    this._pkDodgeT = 0; this._pkAtk = null; this._pkSig = null;
    this._recompute(game);
    this._savedHp = state.hp?.cur;
    if (game.player) game.player.hp = Math.min(this.derived.hpMax, state.hp?.cur > 0 ? state.hp.cur : this.derived.hpMax);
  },

  onSave(state, game) {
    state.hp.max = this.derived.hpMax;
    if (game.player) state.hp.cur = Math.max(1, Math.round(game.player.hp));
  },

  update(dt, game) {
    if (!game.state) return;
    this._syncT = (this._syncT || 0) - dt;
    if (this._syncT <= 0 || dt === 0) { this._syncT = 0.25; this._syncOrigin(false); }
    this._recompute(game);
    this._justGranted = null;
    if (this._pkDodgeT > 0 && game.mode === 'play') this._pkDodgeT -= dt;
    this._checkT -= dt;
    if (this._checkT <= 0) { this._checkT = 1; this._autoTraits(); this._payPendingRegain(); }
    this._glideStamina(dt, game);
  },

  /** 낙하 망토 활공 중 기력 소모(회복 정지 + 초당 소모 × glideStaminaMul). 강제 낙하(프롤로그 막)는 제외, 기력 0에서 멈춘다. */
  _glideStamina(dt, game) {
    const p = game.player;
    if (!p || !(dt > 0) || p.state !== 'glide' || p._forcedFall || typeof p.stamina !== 'number') return;
    p.staminaDelay = Math.max(p.staminaDelay || 0, 0.25);
    p.stamina = Math.max(0, p.stamina - GLIDE_STAMINA_PER_SEC * (this.derived.glideStaminaMul ?? 1) * dt);
  },

  // 자원 조회(getter): abyss·regression·bells가 stats.essence / sugar / salt로 읽는다.
  get essence() { return this.game?.state?.essence ?? 0; },
  get sugar() { return this.game?.state?.sugar ?? 0; },
  get salt() { return this.game?.state?.salt ?? 0; },

  /** delivery가 stats 준비 전에 쌓아 둔 기억 되찾기 빚(state.pendingRegain)을 갚는다. */
  _payPendingRegain() {
    const st = this.game.state;
    if (!(st.pendingRegain > 0)) return;
    if (!this.regainMemory(null, { silent: true })) return; // 태운 게 아직 없으면 다음에
    st.pendingRegain--;
  },

  /** combat:modify {src,dst,kind,mul,poiseMul,incoming,atk}. incoming:false = 플레이어 공격. */
  _modify(ctx) {
    if (!ctx) return;
    const d = this.derived;
    const pl = this.game.player;
    if (ctx.incoming) {
      if (d.enemyDmgMul && d.enemyDmgMul !== 1) ctx.mul = (ctx.mul ?? 1) * d.enemyDmgMul;
      // 특기 '빈사 시 피해 감소'
      if (pl && pl.hpMax > 0 && pl.hp < pl.hpMax * PERKS.last_stand.hp && this.hasPerk('last_stand')) ctx.mul = (ctx.mul ?? 1) * PERKS.last_stand.takenMul;
      return;
    }
    if (ctx.kind === 'execute' && d.executeMul && d.executeMul !== 1) ctx.mul = (ctx.mul ?? 1) * d.executeMul;
    // 특기: 회피 후 첫 공격(그 공격이 끝날 때까지), 체력이 가득인 적에게 넣는 타격. 둘은 서로 더한다.
    let padd = 0;
    const atk = pl?.attack || null;
    if (this._pkDodgeT > 0 && ctx.kind !== 'execute') { this._pkDodgeT = 0; this._pkAtk = atk || 1; }
    if (this._pkAtk) { if (this._pkAtk === 1 || this._pkAtk === atk) padd += PERKS.after_dodge.mul - 1; if (this._pkAtk !== atk) this._pkAtk = null; }
    const e0 = ctx.dst;
    if (e0 && e0.hpMax > 0 && e0.hp >= e0.hpMax && this.hasPerk('first_strike')) padd += PERKS.first_strike.mul - 1;
    if (padd) ctx.mul = (ctx.mul ?? 1) * (1 + padd);
    const sh = this.game.sys.items?.charmFx?.('shadowDmg') || 0;
    if (sh > 0 && this.game.player?.lantern) {
      const e = ctx.dst, tags = e?.tags || e?.def?.tags;
      const shadow = e && (e.shadow || e.def?.shadow || (Array.isArray(tags) && tags.includes('shadow')));
      if (shadow) ctx.mul = (ctx.mul ?? 1) * (1 + sh);
    }
  },

  /** 상태창용 상태 이상: 계약 저주 + 플레이어 상태 이상. [{id, name}] */
  debuffs() {
    const out = [];
    const p = this.game.player, st = this.game.state;
    const pd = p?.debuffs || st?.debuffs;
    if (Array.isArray(pd)) for (const x of pd) out.push(typeof x === 'string' ? { id: x } : x);
    else if (pd && typeof pd === 'object') for (const k in pd) if (pd[k]) out.push({ id: k });
    const curses = st?.contracts?.curses || [];
    const C = this.game.sys.contracts;
    for (const god of curses) {
      const row = C?.list?.().find((r) => r.id === god);
      out.push({ id: 'curse', name: row ? `저주 · ${row.curse}` : '저주' });
    }
    return out;
  },

  // ---------------------------------------------------------------- state
  _ensureState(st) {
    st.origin = st.origin || {};
    const O = st.origin;
    if (!O.name) O.name = st.name || '정다온';
    if (!Array.isArray(O.nameLetters) || !O.nameLetters.length) O.nameLetters = Array.from(O.name);
    if (!Array.isArray(O.burnedLetters)) O.burnedLetters = [];
    if (!O.job || !ORIGINS[O.job]) O.job = 'conv';
    if (!O.regNo) O.regNo = DEFAULT_REG_NO;
    st.stats = st.stats || { ...ORIGINS[O.job].stats, pts: 0 };
    for (const k of STAT_KEYS) if (typeof st.stats[k] !== 'number') st.stats[k] = ORIGINS[O.job].stats[k];
    if (typeof st.stats.pts !== 'number') st.stats.pts = 0;
    if (typeof st.stats.respecs !== 'number') st.stats.respecs = 0; // 능력치를 다시 나눈 횟수(자유 탐험)
    if (typeof st.ripen !== 'number') st.ripen = 1;
    if (typeof st.essence !== 'number') st.essence = 0;
    if (typeof st.salt !== 'number') st.salt = 0;
    if (typeof st.sugar !== 'number') st.sugar = 0;
    st.hp = st.hp || {};
    for (const k of ['max', 'maxPenalty', 'ripenPenalty', 'shopPenalty']) if (typeof st.hp[k] !== 'number') st.hp[k] = k === 'max' ? 100 : 0;
    st.memories = st.memories || {};
    if (!Array.isArray(st.memBurnLog)) st.memBurnLog = [];
    if (!st.memStat || typeof st.memStat !== 'object') st.memStat = {}; // 이름 글자 id → 올린 스탯
    st.traits = st.traits || {};
    if (!Array.isArray(st.traits.owned)) st.traits.owned = [];
    if (!Array.isArray(st.traits.equipped)) st.traits.equipped = [];
    st.skills = st.skills || {};
    st.skills.mastery = st.skills.mastery || {};
    st.sys = st.sys || {};
    st.sys.counters = st.sys.counters || {};
    for (const k of ['refusals', 'ripenRefusals', 'achieveRefusals', 'watch']) if (typeof st.sys[k] !== 'number') st.sys[k] = 0;
    st.flags = st.flags || {};
    // 특기: picks(고른 id), pending(아직 고르지 않은 수), offer(지금 보여 주는 셋)
    if (!st.perks || typeof st.perks !== 'object') st.perks = {};
    if (!Array.isArray(st.perks.picks)) st.perks.picks = [];
    st.perks.picks = st.perks.picks.filter((id) => PERKS[id]);
    if (typeof st.perks.pending !== 'number' || !(st.perks.pending >= 0)) st.perks.pending = 0;
    if (!Array.isArray(st.perks.offer)) st.perks.offer = null;
  },

  // ---------------------------------------------------------------- 특기(숙성 3단계마다 셋 중 하나)
  hasPerk(id) { return !!this.game?.state?.perks?.picks?.includes(id); },
  /** 고른 특기 목록 [{id, name, text}] */
  perks() { return (this.game.state.perks?.picks || []).map((id) => PERKS[id]).filter(Boolean); },
  perkPending() { return this.game?.state?.perks?.pending | 0; },
  /** 고른 특기의 정적 효과 합에서 key 값(없으면 0) */
  perkFx(key) { return this._perkSum()[key] || 0; },
  _perkSum() {
    const picks = this.game?.state?.perks?.picks || [];
    const sig = picks.join(',');
    if (sig === this._pkSig) return this._pk;
    const out = {};
    for (const id of picks) { const f = PERKS[id]?.fx; if (f) for (const k in f) out[k] = (out[k] || 0) + f[k]; }
    this._pkSig = sig; this._pk = out;
    return out;
  },
  _perkStamina(n) { const pl = this.game.player; if (pl && typeof pl.stamina === 'number') pl.stamina = Math.min(pl.staminaMax ?? this.derived.staminaMax, pl.stamina + n); },
  /** 다음 특기를 고르는 숙성 단계 */
  nextPerkLevel() { const L = this.game.state.ripen || 1; return (Math.floor(L / PERK_EVERY) + 1) * PERK_EVERY; },
  /** 지금 고를 수 있는 셋(고를 것이 없으면 []). 한 번 정해지면 고를 때까지 바뀌지 않는다. */
  perkChoices() {
    const st = this.game.state, K = st.perks;
    if (!K || K.pending <= 0) return [];
    const ok = Array.isArray(K.offer) && K.offer.length && K.offer.every((id) => PERKS[id] && !K.picks.includes(id));
    if (!ok) {
      let seed = 2166136261;
      for (const ch of `${st.seed || ''}|${st.created || 0}|${K.picks.length}|${st.origin?.job || ''}`) { seed ^= ch.charCodeAt(0); seed = Math.imul(seed, 16777619) >>> 0; }
      K.offer = perkOffer(K.picks, seed);
    }
    if (!K.offer.length) { K.pending = 0; K.offer = null; return []; }
    return K.offer.map((id) => PERKS[id]);
  },
  /** 특기 하나를 고른다(지금 보여 주는 셋 가운데). 성공하면 true. */
  pickPerk(id) {
    const st = this.game.state, K = st.perks;
    if (!K || K.pending <= 0 || !PERKS[id] || K.picks.includes(id)) return false;
    if (!this.perkChoices().some((p) => p.id === id)) return false;
    K.picks.push(id); K.pending--; K.offer = null;
    this._recompute(this.game);
    sfx(this.game, 'levelUp', { volume: 0.5 });
    this.game.events.emit('stats:perk', { id, picks: K.picks.slice(), pending: K.pending });
    return true;
  },
  /** HUD 버프 줄용: 특기가 걸어 둔 시간 버프 */
  buffs() {
    const out = [];
    if (this._pkDodgeT > 0) out.push({ id: 'pk_after_dodge', name: '회피 후', left: this._pkDodgeT, max: PERKS.after_dodge.dur, ready: true });
    else if (this._pkAtk) out.push({ id: 'pk_after_dodge', name: '회피 후', ready: true });
    return out;
  },
  /** 특기 고르기 창(쉼터 메뉴·상태 탭에서 연다). 고를 것이 없으면 false. */
  openPerkChoice(opts = {}) {
    const g = this.game;
    if (typeof document === 'undefined' || !g.ui?.openModal || !this.perkChoices().length) return false;
    ensureStyle();
    const root = h('div.wf-sys.wf-perk');
    let closeFn = null;
    const render = () => {
      root.innerHTML = '';
      root.appendChild(h('h3', {}, isOpen(g) ? '특기 선택' : '[안내] 특기 선택'));
      this._perkBlock(root, render, () => { if (!this.perkChoices().length && closeFn) closeFn(); });
      root.appendChild(h('div.wf-rule'));
      root.appendChild(h('div.wf-row', {}, h('span.wf-sp'), h('button.wf-btn', { onclick: () => closeFn && closeFn() }, '나중에 고른다')));
    };
    render();
    closeFn = g.ui.openModal(root, { keys: true, onClose: () => opts.onClose?.() });
    return true;
  },
  /** 특기 선택 블록(숙성 화면·특기 창 공용): 셋 중 하나를 누르면 바로 정해진다. */
  _perkBlock(root, rerender, after) {
    const list = this.perkChoices();
    if (!list.length) return false;
    const K = this.game.state.perks;
    root.appendChild(h('div.wf-line', {}, isOpen(this.game)
      ? `특기 하나를 고른다. ${PERK_EVERY}레벨마다 하나씩이고, 고르면 바꿀 수 없다.${K.pending > 1 ? ` (남은 선택 ${K.pending})` : ''}`
      : `[안내] 특기 하나를 고릅니다. 숙성 ${PERK_EVERY}단계마다 하나씩, 고르면 바꿀 수 없습니다.${K.pending > 1 ? ` (남은 선택 ${K.pending})` : ''}`));
    const grid = h('div.wf-perks');
    for (const p of list) {
      grid.appendChild(h('button.wf-cell.wf-perkcell', { onclick: (e) => { const el = e?.currentTarget; if (el && typeof getComputedStyle === 'function' && getComputedStyle(el).pointerEvents === 'none') return; /* 막 나타난 카드: 마우스처럼 키보드로도 아직 고르지 못한다 */ if (this.pickPerk(p.id)) { rerender(); after?.(); } } },
        h('span.k', {}, '특기'), h('span.nm', {}, p.name), h('span.b', {}, p.text)));
    }
    root.appendChild(grid);
    return true;
  },

  _rebuildList() {
    const st = this.game.state;
    this._list = buildMemoryList(st.origin.job, st.origin.nameLetters);
    this._byId.clear();
    for (const m of this._list) {
      this._byId.set(m.id, m);
      if (!st.memories[m.id]) st.memories[m.id] = 'kept';
    }
    for (const i of st.origin.burnedLetters) if (st.memories[NAME_PREFIX + i] === 'kept') st.memories[NAME_PREFIX + i] = 'burned';
    // 옛 세이브: 태운 이름 글자에 스탯 기록이 없으면 주 스탯으로 채운다(모든 스탯 +1 → 한 스탯 +2)
    for (const m of this._list) if (m.kind === 'name' && st.memories[m.id] === 'burned' && !st.memStat[m.id]) st.memStat[m.id] = this.primaryStat();
    this._sig = st.origin.job + '|' + st.origin.nameLetters.join('');
    this._memDirty = true;
  },

  /** 출신 적용(GDD 10.2): 시작 스탯, 출신 기억 3칸, 출신 특성. 숙성 1이고 아무것도 태우지 않았을 때만 다시 적용한다. */
  applyOrigin(job, force = false) {
    const st = this.game.state;
    this._ensureState(st);
    if (!ORIGINS[job]) job = 'conv';
    const burnedAny = Object.values(st.memories).some((v) => v === 'burned' || v === 'regained');
    if (!force && (st.ripen > 1 || burnedAny)) return false;
    const O = ORIGINS[job];
    st.origin.job = job;
    st.origin.appliedJob = job;
    st.stats = { ...O.stats, pts: st.stats?.pts || 0 };
    st.memories = {};
    st.origin.burnedLetters = [];
    // 출신 특성: 다른 출신의 특성은 걷어 낸다
    for (const id of ORIGIN_ORDER.map((k) => ORIGINS[k].trait).filter(Boolean)) {
      if (id !== O.trait) { st.traits.owned = st.traits.owned.filter((x) => x !== id); st.traits.equipped = st.traits.equipped.filter((x) => x !== id); }
    }
    this._rebuildList();
    if (O.trait) this.addTrait(O.trait, true);
    this.game.events.emit('stats:origin', { job });
    return true;
  },

  /** charSetup이 newGame 뒤에 state.origin을 바꿔도 따라간다. */
  _syncOrigin(force) {
    const st = this.game.state;
    if (!st?.origin) return;
    const O = st.origin;
    if (Array.isArray(O.nameLetters) && O.name && O.nameLetters.join('') !== O.name && !O.burnedLetters?.length) O.nameLetters = Array.from(O.name);
    const sig = (O.job || 'conv') + '|' + (O.nameLetters || []).join('');
    if (!force && sig === this._sig && O.appliedJob === O.job) return;
    if (O.appliedJob !== O.job) { if (!this.applyOrigin(O.job)) { O.appliedJob = O.job; this._rebuildList(); } }
    else this._rebuildList();
  },

  // ---------------------------------------------------------------- derived
  _memBonuses() {
    const st = this.game.state, M = this._mem;
    M.hp = M.sta = M.sen = M.all = M.origin = M.names = M.namesBurned = M.str = M.dex = M.vit = M.wil = 0;
    for (const m of this._list) {
      const s = st.memories[m.id];
      const paid = s === 'burned'; // 되찾은 기억은 보너스를 잃는다(다시 태우면 다시 붙는다)
      if (m.kind === 'name') { M.names++; if (s === 'burned') M.namesBurned++; }
      if (!paid) continue;
      const K = MEMORY_KIND[m.kind];
      if (K.hpMax) M.hp += K.hpMax;
      if (K.staminaMax) M.sta += K.staminaMax;
      if (K.sen) M.sen += K.sen;
      if (K.all) M.all += K.all;
      if (K.one) { const k = st.memStat?.[m.id]; if (k === 'sen') M.sen += K.one; else if (k && k in M) M[k] += K.one; }
      if (m.kind === 'origin') M.origin++;
    }
    this._memDirty = false;
  },

  _recompute(game) {
    const st = game.state, d = this.derived;
    if (!st?.stats) return;
    if (!this._list.length) this._rebuildList();
    if (this._memDirty) this._memBonuses();
    const M = this._mem;
    const I = game.sys.items, C = game.sys.contracts, S = game.sys.maleumSkills;
    const fx = I?.fxSum?.() || null;        // 방어구·부적·등불·음식
    const pk = this._perkSum();             // 고른 특기의 정적 효과
    const cf = C?.curseFx?.() || null;      // 계약 저주
    // traits (장착분만)
    let tAll = 0, tLowRegen = 0, tParry = 0, tLantern = 0, tSugar = 0, tEss = 0, tDetect = 0, tGlide = 0, tDeja = 0, tRest = 0, tEnemy = 0, tNight = 0, tComp = 0;
    for (const id of st.traits.equipped) {
      const x = TRAITS[id]?.fx; if (!x) continue;
      tAll += x.allStats || 0; tLowRegen += x.lowHpRegen || 0; tParry += x.parryWindowAdd || 0; tLantern += x.lanternRadiusAdd || 0;
      tSugar += x.sugarGainMul || 0; tEss += x.essenceMul || 0; tDetect += x.detectMul || 0; tGlide += x.glideStaminaMul || 0;
      tDeja += x.dejaLeadAdd || 0; tRest += x.restHealAdd || 0; tEnemy += x.enemyDmgMul || 0; tNight += x.nightVision || 0; tComp += x.companionDefense || 0;
    }
    const base = st.stats;
    const add = M.all + tAll;
    const tb = this._titleBonus(game);      // 칭호 보너스(collect.titleBonus)
    d.str = base.str + add + M.str + f(fx, 'str') + f(tb, 'str');
    d.dex = base.dex + add + M.dex + f(fx, 'dex') + f(tb, 'dex');
    d.vit = base.vit + add + M.vit + f(fx, 'vit') + f(tb, 'vit');
    d.sen = base.sen + add + M.sen + f(fx, 'sen') + f(tb, 'sen');
    d.wil = base.wil + add + M.wil + f(fx, 'wil') + f(tb, 'wil');
    // origin perk (출신 기억 1개당 ×0.5 가산: ×1.5, ×2.0, ×2.5)
    const O = ORIGINS[st.origin.job] || ORIGINS.conv;
    const perkKey = O.perk.key, perkVal = O.perk.value * (1 + 0.5 * M.origin);

    const gross = 100 + 8 * (d.vit - 10) + M.hp + f(fx, 'hpMax') + f(tb, 'hpMax');
    d.hpMaxGross = gross;
    d.hpMax = Math.max(10, Math.round(gross - (st.hp.maxPenalty || 0)));
    const staBase = 100 + 2 * (d.dex - 10) + M.sta + f(fx, 'staminaMax') + f(tb, 'staminaMax');
    d.staminaMax = Math.max(30, Math.min(160, Math.round(staBase * (1 + f(cf, 'staminaMaxMul')))));
    const p = game.player;
    const low = p && p.hp > 0 && p.hp < d.hpMax * 0.3;
    d.staminaRegenMul = Math.max(0.3, ((35 + 0.5 * (d.dex - 10)) / 35) * (low ? 1 + tLowRegen : 1) + f(fx, 'staminaRegenAdd') + f(pk, 'staminaRegenAdd'));
    // weight
    d.weight = I?.gearWeight?.() ?? 9;
    d.capacity = 40 + 2 * (d.str - 10);
    d.weightRatio = d.weight / Math.max(10, d.capacity);
    d.weightTier = weightTierOf(d.weightRatio);
    d.poise = [8, 16, 26][d.weightTier] + 0.3 * (d.vit - 10) + f(tb, 'poise');
    let comp = 0;
    if (tComp && p) { const near = game.sys.companions?.anyNear?.(p.pos, 8) ?? game.sys.companions?.nearPlayer?.(8); if (near) comp = tComp; }
    d.companionDefense = comp;
    d.defense = (I?.defense?.() ?? 8) + 2 * (d.vit - 10) + comp + f(pk, 'defense');
    d.reqMet = I?.reqMet?.() ?? true;
    d.dodgeCostAdd = (perkKey === 'dodgeCostAdd' ? perkVal : 0) + f(fx, 'dodgeCostAdd') + f(pk, 'dodgeCostAdd');
    d.attackStaminaMul = d.reqMet ? 1 : 1.25;
    // 자유 탐험: 의지가 병 회복·부적 효과 시간·막기 기력을 더한다(당도와 기억이 없는 모드라 의지에 할 일이 없었다)
    const open = isOpen(game), wilK = open ? openStatPoints(d.wil) : 0;
    const blockAdd = perkKey === 'blockStaminaMul' ? perkVal : 0, flaskAdd = (perkKey === 'flaskMul' ? perkVal : 0) + f(cf, 'flaskMul') + f(pk, 'flaskMul');
    d.blockStaminaMul = Math.max(0.3, 1 - 0.01 * (d.str - 10) - OPEN_WIL.guard * wilK + blockAdd + f(fx, 'blockStaminaAdd'));
    d.flaskMul = Math.max(0.2, 1 + (perkKey === 'flaskMul' ? perkVal : 0) + f(cf, 'flaskMul') + f(fx, 'flaskMul') + f(pk, 'flaskMul') + OPEN_WIL.flask * wilK);
    d.procDurMul = 1 + OPEN_WIL.proc * wilK;
    d.fallDmgMul = C?.plunging ? 0 : Math.max(0, (1 + f(fx, 'fallDmgMul')) * (1 + f(cf, 'fallDmgMul')));
    d.nightVision = (perkKey === 'nightVision' ? perkVal : 0) + tNight;
    const husk = !!st.flags['husk.job'];
    d.sugarGainMul = Math.max(0.1, 1 - 0.015 * (d.wil - 10) + (perkKey === 'sugarGainMul' ? perkVal : 0) + tSugar) * (husk ? 0.4 : 1);
    d.essenceMul = 1 + f(fx, 'essenceMul') + tEss + f(tb, 'essenceMul');
    d.skillMul = open ? 1 + OPEN_SEN_SKILL * openStatPoints(d.sen) : 1 + 0.04 * (d.sen - 10);
    d.parryWindowAdd = tParry + f(fx, 'parryWindowAdd') + f(pk, 'parryWindowAdd');
    // 밤 시야(야간 근무자의 눈 등): 어두울수록 등불 반경이 기본 반경 × nightVision만큼 넓어진다.
    let dark = 0;
    if (d.nightVision > 0) { try { dark = Math.max(darkness(game.sky?.hours ?? 12), game.sky?.nightness ?? 0); } catch (e) { dark = 0; } }
    d.nightLanternAdd = LANTERN_BASE_RANGE * d.nightVision * dark;
    d.lanternRadiusAdd = tLantern + f(fx, 'lanternRadiusAdd') + d.nightLanternAdd;
    d.oilUseMul = Math.max(0.3, 1 + f(cf, 'oilUseMul') + f(fx, 'oilMul') + f(pk, 'oilMul'));
    d.dejaLead = 0.3 + 0.3 * Math.min(1, Math.max(0, (d.sen - 10) / 30)) + tDeja;
    d.restHealAdd = tRest + f(fx, 'restHealAdd');
    d.enemyDmgMul = 1 + tEnemy;
    d.detectMul = 1 + tDetect + f(fx, 'detectAdd');
    d.reaperDetectMul = d.detectMul; // enemies가 읽는 이름(맛있는 냄새: 거둠이 탐지 +30%)
    d.executeMul = 1 + f(fx, 'executeMul');
    d.thrustMul = 1 + f(fx, 'thrustMul');
    d.maleumCdMul = Math.max(0.3, 1 + f(fx, 'maleumCdMul'));
    d.poisonRes = f(fx, 'poisonRes');
    d.glideStaminaMul = Math.max(0, 1 + tGlide);
    d.hearthFlaskMinus = f(cf, 'hearthFlaskMinus');
    d.willGrace = d.wil >= 20;
    d.apMul = S?.apMul?.() ?? 1;
    st.hp.max = d.hpMax;
    // 장비(fx)를 뺀 몫: figures()가 '바꾸면 이렇게 된다'를 셈할 때 쓴다
    const N = this._bare;
    for (const k of STAT_KEYS) N[k] = d[k] - f(fx, k);
    N.hp = M.hp + f(tb, 'hpMax'); N.sta = M.sta + f(tb, 'staminaMax'); N.staMul = 1 + f(cf, 'staminaMaxMul');
    N.def = comp + f(pk, 'defense'); N.block = blockAdd; N.flask = flaskAdd; N.open = open;
  },
  /**
   * 장비 효과 합 fx와 능력치 가산 ds({str: 1, …})로 셈한 값. 아무것도 바꾸지 않는다(items.previewGear가 부른다).
   * _recompute와 같은 식이어야 한다: tools/screens.test.mjs가 '미리 본 값 = 바꾼 뒤의 값'을 대조한다.
   */
  figures(fx, ds = null) {
    const N = this._bare, v = {};
    for (const k of STAT_KEYS) v[k] = N[k] + f(fx, k) + (ds?.[k] || 0);
    const wilK = N.open ? openStatPoints(v.wil) : 0;
    return {
      str: v.str, dex: v.dex, capacity: 40 + 2 * (v.str - 10), defenseAdd: 2 * (v.vit - 10) + N.def, thrustMul: 1 + f(fx, 'thrustMul'),
      hpMax: Math.max(10, Math.round(100 + 8 * (v.vit - 10) + N.hp + f(fx, 'hpMax') - (this.game.state.hp.maxPenalty || 0))),
      staminaMax: Math.max(30, Math.min(160, Math.round((100 + 2 * (v.dex - 10) + N.sta + f(fx, 'staminaMax')) * N.staMul))),
      skillMul: N.open ? 1 + OPEN_SEN_SKILL * openStatPoints(v.sen) : 1 + 0.04 * (v.sen - 10),
      flaskMul: Math.max(0.2, 1 + N.flask + f(fx, 'flaskMul') + OPEN_WIL.flask * wilK),
      blockStaminaMul: Math.max(0.3, 1 - 0.01 * (v.str - 10) - OPEN_WIL.guard * wilK + N.block + f(fx, 'blockStaminaAdd')),
      procDurMul: 1 + OPEN_WIL.proc * wilK,
    };
  },

  /** collect.titleBonus() 결과를 칭호가 바뀔 때만 다시 읽는다(매 프레임 할당 방지). */
  _titleBonus(game) {
    const key = game.state?.sys?.title || null;
    if (key === this._tbKey && this._tb) return this._tb;
    const C = game.sys.collect;
    if (key && !C?.titleBonus) return null; // collect가 아직 없으면 다음 프레임에 다시
    let b = null;
    try { b = key ? C.titleBonus() : null; } catch (_) { b = null; }
    this._tbKey = key; this._tb = b || {};
    return this._tb;
  },

  /** 스킬 피해 = 기본 × (1 + 0.04(감응−10)) × (1 + 0.05 숙련). 자유 탐험은 감응 20 위로 절반(derived.skillMul과 같은 배율). */
  skillDamage(base, masteryKey) {
    if (isOpen(this.game)) return skillDamageCalc(base * this.derived.skillMul, 10, masteryKey ? this.masteryLevel(masteryKey) : 0);
    return skillDamageCalc(base, this.derived.sen, masteryKey ? this.masteryLevel(masteryKey) : 0);
  },

  // ---------------------------------------------------------------- 자원
  addEssence(n, src = '') {
    const st = this.game.state;
    if (!n) return 0;
    let v = n;
    const s = String(src || '');
    const kill = KILL_SOURCES.has(s) || s.startsWith('enemy:');
    // 처치 진액: 특성·부적·칭호 배율만 곱한다. 블러드문 ×1.5와 마무리 일격 ×1.5는 enemies가 이미 곱해서 보낸다.
    if (n > 0 && kill) v *= this.derived.essenceMul;
    if (s.startsWith('enemy:')) this._justGranted = s;
    v = Math.round(v);
    st.essence = Math.max(0, st.essence + v);
    this.game.events.emit('essence', { v: st.essence, delta: v, src });
    return v;
  },
  spendEssence(n) {
    const st = this.game.state;
    if (n <= 0) return true;
    if (st.essence < n) return false;
    st.essence -= n;
    this.game.events.emit('essence', { v: st.essence, delta: -n, src: 'spend' });
    return true;
  },
  addSalt(n, src = '') {
    const st = this.game.state;
    st.salt = Math.max(0, st.salt + Math.round(n));
    this.game.events.emit('salt', { v: st.salt, delta: Math.round(n), src });
    return st.salt;
  },
  spendSalt(n) {
    const st = this.game.state;
    if (n <= 0) return true;
    if (st.salt < n) return false;
    st.salt -= n;
    this.game.events.emit('salt', { v: st.salt, delta: -n, src: 'spend' });
    return true;
  },
  /** 당도 증감(0~100). 증가분에는 의지·출신·특성 배율이 붙는다(감소는 그대로). */
  addSugar(delta, reason = '') {
    const st = this.game.state;
    // 자유 탐험: 당도는 0에 묶여 있다(수확·당도 문턱 이벤트가 나지 않는다)
    if (isOpen(this.game)) { st.sugar = 0; return 0; }
    if (!delta) return st.sugar;
    let dv = delta > 0 && reason !== 'debug' && reason !== 'restore' ? delta * this.derived.sugarGainMul : delta;
    const before = st.sugar;
    st.sugar = Math.max(0, Math.min(100, before + dv));
    dv = st.sugar - before;
    if (!dv) return st.sugar;
    this.game.events.emit('sugar', { v: st.sugar, delta: dv, reason });
    for (const t of SUGAR_STEPS) {
      if (before < t && st.sugar >= t) this.game.events.emit('sugar:threshold', { level: t, up: true });
      else if (before >= t && st.sugar < t) this.game.events.emit('sugar:threshold', { level: t, up: false });
    }
    if (st.sugar >= 100 && before < 100) this.game.events.emit('sugar:harvest', {});
    return st.sugar;
  },

  // ---------------------------------------------------------------- 최대 체력 대가
  /** 최대 체력 영구 감소. reason: 'ripen'|'shop'|'bill'|'curse'|... */
  penalizeMaxHp(n, reason = '') {
    const st = this.game.state;
    if (n <= 0) return false;
    st.hp.maxPenalty = (st.hp.maxPenalty || 0) + n;
    if (reason === 'ripen') st.hp.ripenPenalty = (st.hp.ripenPenalty || 0) + n;
    if (reason === 'shop') st.hp.shopPenalty = (st.hp.shopPenalty || 0) + n;
    this._recompute(this.game);
    const p = this.game.player;
    if (p && p.hp > this.derived.hpMax) p.hp = this.derived.hpMax;
    this.game.events.emit('stats:maxhp', { penalty: st.hp.maxPenalty, delta: -n, reason, hpMax: this.derived.hpMax });
    return true;
  },
  /** 패널티를 빼기 전 최대 체력(상점 50% 상한 계산용) */
  grossHpMax() { return this.derived.hpMaxGross || this.derived.hpMax + (this.game.state.hp.maxPenalty || 0); },

  // ---------------------------------------------------------------- 스탯 포인트
  allocate(stat) {
    const st = this.game.state;
    if (!STAT_KEYS.includes(stat) || st.stats.pts <= 0) return false;
    st.stats[stat]++; st.stats.pts--;
    this._recompute(this.game);
    this.game.events.emit('stats:alloc', { stat, v: st.stats[stat], pts: st.stats.pts });
    return true;
  },
  /** 능력치 다시 나누기 정보(자유 탐험): { points 돌려받을 점수, cost 은화, can, reason: 'story'|'none'|'salt'|null } */
  respecInfo() {
    const st = this.game.state, base = ORIGINS[st.origin?.job]?.stats || ORIGINS.conv.stats;
    let points = st.stats.pts | 0;
    for (const k of STAT_KEYS) points += st.stats[k] - base[k];
    const spent = points - (st.stats.pts | 0), cost = respecCost(st.ripen || 1, st.stats.respecs | 0);
    const reason = !isOpen(this.game) ? 'story' : spent <= 0 || points <= 0 ? 'none' : (st.salt || 0) < cost ? 'salt' : null;
    return { points, spent, cost, can: !reason, reason };
  },
  /** 올린 점수를 모두 돌려받아 남은 능력치 점수로 둔다(합은 그대로). 점수는 allocate로 다시 쓰고, 도중에 저장해도 잃지 않는다. 특기는 그대로다. */
  respec() {
    const g = this.game, st = g.state, info = this.respecInfo();
    if (!info.can) return { ok: false, reason: info.reason };
    if (info.cost > 0 && !this.spendSalt(info.cost)) return { ok: false, reason: 'salt' };
    const base = ORIGINS[st.origin?.job]?.stats || ORIGINS.conv.stats;
    for (const k of STAT_KEYS) st.stats[k] = base[k];
    st.stats.pts = info.points;
    st.stats.respecs = (st.stats.respecs | 0) + 1;
    this._recompute(g);
    const p = g.player;
    if (p && p.state !== 'dead') { p.hp = Math.min(p.hp, this.derived.hpMax); if (typeof p.stamina === 'number') p.stamina = Math.min(p.stamina, this.derived.staminaMax); }
    sfx(g, 'levelUp', { volume: 0.4 });
    g.events.emit('stats:respec', { points: info.points, cost: info.cost });
    return { ok: true, points: info.points, cost: info.cost };
  },
  /** 능력치 k를 1 올리면 실제로 바뀌는 값들(레벨 업 화면). ['최대 체력 116 → 124', …] */
  statGain(k) {
    let P = null;
    try { P = this.game.sys.items?.previewGear?.({ stats: { [k]: 1 } }) || null; } catch (_) { P = null; }
    if (!P) return [];
    const a = P.now, b = P.next, out = [], pct = (v) => `${v >= 0 ? '+' : '−'}${Math.abs(Math.round(v * 1000) / 10)}%`;
    const row = (label, x, y) => { if (x !== y) out.push(`${label} ${x} → ${y}`); };
    row('공격력', a.ap.toFixed(1), b.ap.toFixed(1));
    row('최대 체력', a.hpMax, b.hpMax);
    row('방어', Math.round(a.defense), Math.round(b.defense));
    row('최대 기력', a.staminaMax, b.staminaMax);
    row('기술 피해', pct(a.skillMul - 1), pct(b.skillMul - 1));
    row('병 회복량', pct(a.flaskMul - 1), pct(b.flaskMul - 1));
    row('부적 효과 시간', pct(a.procDurMul - 1), pct(b.procDurMul - 1));
    row('막기 기력 소모', pct(a.blockStaminaMul - 1), pct(b.blockStaminaMul - 1));
    row('무게 한도', a.capacity, b.capacity);
    if (a.tier !== b.tier) out.push(`장비 무게 ${WEIGHT_NAMES[a.tier]} → ${WEIGHT_NAMES[b.tier]}`);
    if (!a.reqMet && b.reqMet) out.push('손에 쥔 무기의 요구 능력치를 채운다');
    return out;
  },

  // ---------------------------------------------------------------- 잔향첩
  /** UI용 기억 목록: [{id, kind, kindLabel, label, flavor, status:'kept'|'burned'|'regained', paid, bonus, fav, letter?}] */
  memories() {
    const st = this.game.state;
    if (!this._list.length) this._rebuildList();
    return this._list.map((m) => {
      const s = st.memories[m.id] || 'kept';
      const letter = m.kind === 'name' ? st.origin.nameLetters[m.letterIndex] : null;
      return {
        id: m.id, kind: m.kind, kindLabel: MEMORY_KIND[m.kind].label, label: m.label, flavor: m.flavor, effect: m.effect || null,
        status: s, state: s, burned: s === 'burned', name: letter ?? m.label, type: m.kind === 'name' ? 'letter' : m.kind,
        paid: s === 'burned', bonus: MEMORY_KIND[m.kind].bonus, fav: st.memFav === m.id, stat: st.memStat?.[m.id] || null,
        letter,
      };
    });
  },
  memoryStatus(id) { return this.game.state.memories[id] || (this._byId.has(id) ? 'kept' : null); },
  keptCount() { let n = 0; for (const m of this._list) if (this.game.state.memories[m.id] !== 'burned') n++; return n; },
  burnedCount() { let n = 0; for (const m of this._list) if (this.game.state.memories[m.id] === 'burned') n++; return n; },
  setFavorite(id) { if (this._byId.has(id)) { this.game.state.memFav = id; this.game.events.emit('memory:fav', { id }); } },

  /** 주 스탯: 지금 가장 높은 기본 스탯(같으면 근력 → 의지 순). 이름 글자 보너스의 기본 대상. */
  primaryStat() {
    const b = this.game.state.stats || {};
    let best = 'str';
    for (const k of STAT_KEYS) if ((b[k] || 0) > (b[best] || 0)) best = k;
    return best;
  },
  /** 기억 1칸 지불. 이미 태운 칸이면 거절하고 false. opts.stat: 이름 글자가 올릴 스탯(없으면 주 스탯). */
  burnMemory(id, opts = {}) {
    if (typeof opts === 'string') opts = { reason: opts }; // regression: burnMemory(id, 'bill')
    opts = opts || {};
    const st = this.game.state, m = this._byId.get(id);
    if (!m) return false;
    if (st.memories[id] === 'burned') { if (!opts.silent) sysSay(this.game, 'memory.gone'); return false; }
    st.memories[id] = 'burned';
    st.memBurnLog.push(id);
    this.game.setFlag('mem.' + id, true);
    if (m.kind === 'name') st.memStat[id] = STAT_KEYS.includes(opts.stat) ? opts.stat : this.primaryStat();
    if (m.kind === 'name' && !st.origin.burnedLetters.includes(m.letterIndex)) {
      st.origin.burnedLetters.push(m.letterIndex);
      const name = this.displayName();
      this.game.events.emit('name:change', { name, letter: st.origin.nameLetters[m.letterIndex] });
      if (this._allNamesBurned()) {
        this.game.setFlag('name.gone', true);
        sysLine(this.game, 'name.gone', { no: st.origin.regNo || DEFAULT_REG_NO });
      }
    }
    if (st.memFav === id) st.memFav = null;
    this._memDirty = true;
    this._recompute(this.game);
    if (!opts.silent) sysSay(this.game, 'memory.burn', { m: m.kind === 'name' ? st.origin.nameLetters[m.letterIndex] : m.label });
    this.game.events.emit('memory:burn', { id, kind: m.kind, effect: m.effect || null, src: opts.reason || null });
    return true;
  },

  /**
   * 잔향 조각 등으로 1칸 되찾기. id를 주면 그 칸, 아니면 즐겨찾기 → 가장 최근에 태운 칸. 이름 글자는 불가.
   * 되찾은 id를 돌려준다. 되찾을 것이 없으면 false.
   */
  regainMemory(id, opts = {}) {
    const st = this.game.state;
    const ok = (x) => { const m = this._byId.get(x); return m && m.kind !== 'name' && st.memories[x] === 'burned'; };
    let pick = typeof id === 'string' && ok(id) ? id : null;
    if (!pick && st.memFav && ok(st.memFav)) pick = st.memFav;
    if (!pick) for (let i = st.memBurnLog.length - 1; i >= 0; i--) if (ok(st.memBurnLog[i])) { pick = st.memBurnLog[i]; break; }
    if (!pick) { if (!opts?.silent) sysLine(this.game, 'regain.none'); return false; }
    st.memories[pick] = 'regained';
    this.game.setFlag('mem.' + pick, false);
    this._memDirty = true;
    this._recompute(this.game); // 되찾은 기억의 보너스는 바로 빠진다
    sysLine(this.game, 'regain', { m: this._byId.get(pick).label });
    this.game.events.emit('memory:regain', { id: pick, kind: this._byId.get(pick).kind });
    return pick;
  },

  _allNamesBurned() {
    const st = this.game.state;
    let n = 0, b = 0;
    for (const m of this._list) if (m.kind === 'name') { n++; if (st.memories[m.id] === 'burned') b++; }
    return n > 0 && b >= n;
  },

  /** 태운 이름 글자를 뺀 이름. 모두 태우면 '낙과 0417호'. */
  displayName() {
    const st = this.game?.state;
    if (!st?.origin) return '낙과';
    const L = st.origin.nameLetters || Array.from(st.origin.name || '');
    const burned = st.origin.burnedLetters || [];
    let out = '';
    for (let i = 0; i < L.length; i++) if (!burned.includes(i) && st.memories?.[NAME_PREFIX + i] !== 'burned') out += L[i];
    return out || `낙과 ${st.origin.regNo || DEFAULT_REG_NO}호`;
  },

  /** 숙성 화면 추천 6칸: 이름 글자 1칸 + 종류별 1칸씩 + 나머지. 숙성 단계로 순환해 매번 조금 다르다. */
  recommend(n = 6) {
    const st = this.game.state;
    const kept = this._list.filter((m) => st.memories[m.id] !== 'burned');
    const out = [];
    const take = (m) => { if (m && !out.includes(m) && out.length < n) out.push(m); };
    take(kept.find((m) => m.kind === 'name'));
    const rot = st.ripen || 1;
    for (const kind of ['people', 'place', 'sense', 'origin', 'people', 'sense']) {
      const pool = kept.filter((m) => m.kind === kind && !out.includes(m));
      if (pool.length) take(pool[rot % pool.length]);
    }
    for (const m of kept) take(m);
    return out.map((m) => m.id);
  },

  // ---------------------------------------------------------------- 숙성
  need(L) { return isOpen(this.game) ? levelNeed(L ?? this.game.state.ripen) : ripenNeed(L ?? this.game.state.ripen); },
  /** 레벨 상한: 자유 탐험 40, 이야기 모드 30. */
  levelMax() { return isOpen(this.game) ? OPEN_LEVEL_MAX : RIPEN_MAX; },
  /** 지금 레벨을 올릴 수 있는가(경험치가 충분하고 상한이 아니다). 표시 담당이 '레벨 업 가능' 표시에 쓴다. */
  canLevelUp() {
    const g = this.game, st = g.state;
    if (!st) return false;
    if ((st.ripen || 1) >= this.levelMax()) return false;
    if (!isOpen(g) && (!this.canRipenEver() || st.flags['husk.job'])) return false;
    return (st.essence || 0) >= this.need();
  },
  /**
   * 자유 탐험의 레벨 업: 경험치만 낸다(기억·체력·당도 대가 없음). 능력치 하나를 +1, 3레벨마다 특기 선택 1회.
   * 이야기 모드에서는 쓰지 않는다(false) — 그쪽은 confirmRipen(대가)이다.
   */
  levelUp(statId) {
    const g = this.game, st = g.state;
    if (!isOpen(g) || !STAT_KEYS.includes(statId) || !this.canLevelUp()) return false;
    if (!this.spendEssence(this.need())) return false;
    st.ripen = (st.ripen || 1) + 1;
    st.stats[statId]++;
    if (perkAtLevel(st.ripen) && st.perks.picks.length + st.perks.pending < PERK_ORDER.length) st.perks.pending++;
    this._recompute(g);
    // 늘어난 최대 체력만큼은 바로 채운다(지구를 올렸는데 체력 칸이 비어 보이지 않게)
    const p = g.player;
    if (p && statId === 'vit' && p.state !== 'dead') p.hp = Math.min(this.derived.hpMax, p.hp + 8);
    sfx(g, 'levelUp', { volume: 0.6 });
    g.events.emit('stats:alloc', { stat: statId, v: st.stats[statId], pts: st.stats.pts });
    g.events.emit('stats:ripen', { level: st.ripen, cost: 'xp', stat: statId, nameLetter: false, perk: perkAtLevel(st.ripen) });
    g.events.emit('stats:level', { level: st.ripen, stat: statId });
    return true;
  },
  /** 레벨 업 화면을 연다(자유 탐험: 단순한 화면, 이야기 모드: 숙성 화면). 쉼터 메뉴와 상태 화면이 부른다. */
  openLevelUp(opts = {}) { return isOpen(this.game) ? this._openLevelUp(opts) : this.ripen(opts); },
  _openLevelUp(opts = {}) {
    const g = this.game, st = g.state;
    if (typeof document === 'undefined' || !g.ui?.openModal) return false;
    if (this._modal) return false;
    ensureStyle();
    const root = h('div.wf-sys.wf-level');
    let closeFn = null;
    const close = () => { if (closeFn) closeFn(); };
    const render = () => {
      root.innerHTML = '';
      const L = st.ripen || 1, max = this.levelMax(), need = this.need(), can = this.canLevelUp();
      root.appendChild(h('h3', {}, '레벨 업'));
      root.appendChild(h('div.wf-row', {},
        h('span.wf-lv', {}, L < max ? `레벨 ${L} → ${L + 1}` : `레벨 ${L} (최고)`),
        h('span.wf-sp'),
        h('span', { class: can || L >= max ? '' : 'wf-warn' }, `경험치 ${Math.round(st.essence).toLocaleString()} / ${Number.isFinite(need) ? need.toLocaleString() : '—'}`)));
      root.appendChild(h('div.wf-line.wf-dim', {}, `레벨마다 능력치 하나를 1 올린다. ${PERK_EVERY}레벨마다 특기 하나를 고른다. 드는 것은 경험치뿐이다.`));
      root.appendChild(h('div.wf-line.wf-dim', {}, '은화는 상점과 대장간에서 쓰고, 화덕에서 능력치를 다시 나눌 때도 든다. 경험치는 레벨에만 쓴다.'));
      root.appendChild(h('div.wf-rule'));
      // 남은 점수가 있으면(능력치를 다시 나눈 뒤) 그것부터 쓴다. 칸을 누르면 한 점씩 들어가고 경험치는 들지 않는다.
      const pts = st.stats.pts | 0;
      root.appendChild(h('div.wf-line', {}, pts > 0 ? `남은 능력치 점수 ${pts}. 올릴 능력치를 고른다. 경험치는 들지 않는다.` : L >= max ? '더 올릴 레벨이 없다.' : can ? '올릴 능력치를 고른다.' : `경험치가 ${Math.max(0, need - Math.round(st.essence)).toLocaleString()} 모자라다.`));
      const grid = h('div.wf-stats');
      for (const k of STAT_KEYS) {
        const on = pts > 0 || can;
        grid.appendChild(h('button.wf-cell.wf-statcell', { disabled: !on, 'data-stat': k, onclick: () => { if (pts > 0 ? this.allocate(k) : this.levelUp(k)) render(); } },
          h('span.nm', {}, STAT_NAMES[k], h('span.v', {}, on ? `${st.stats[k]} → ${st.stats[k] + 1}` : String(st.stats[k]))),
          h('span.b', {}, STAT_DESC[k]), h('span.b.gain', {}, this.statGain(k).join(' · '))));
      }
      root.appendChild(grid);
      if (this.perkChoices().length) { root.appendChild(h('div.wf-rule')); this._perkBlock(root, render); }
      else root.appendChild(h('div.wf-line.wf-dim', { style: { marginTop: '8px' } }, `다음 특기: 레벨 ${this.nextPerkLevel()}`));
      // 닫기 줄은 창 아래에 붙어 있어 낮은 화면이나 특기를 고를 때도 보인다
      root.appendChild(h('div.wf-row.wf-foot', {},
        h('span.wf-dim', {}, `최대 체력 ${this.derived.hpMax} · 최대 기력 ${this.derived.staminaMax}`),
        h('span.wf-sp'),
        h('button.wf-btn.main', { onclick: () => close() }, '닫기')));
    };
    render();
    closeFn = g.ui.openModal(root, { keys: true, onClose: () => { this._modal = null; opts.onClose?.(); } });
    this._modal = { root, close };
    return true;
  },
  canRipenEver() {
    const g = this.game, st = g.state;
    if (isOpen(g)) return true;
    return !!(st.ripen > 1 || g.flag('ripen.unlocked') || g.flag('ripen.qualified') || g.flag('m03.done') || g.flag('boss.scale') || g.flag('boss.scale.dead') || (st.chapter || 1) >= 3);
  },

  /** 흰 등에서 restSites가 부른다. 숙성 화면을 연다. opts.story(첫 숙성 컷신)는 자격 검사를 건너뛴다. */
  ripen(opts = {}) {
    const g = this.game, st = g.state;
    opts = opts || {};
    if (isOpen(g)) return this._openLevelUp(opts);
    if (opts.story && !g.flag('ripen.unlocked')) g.setFlag('ripen.unlocked', true);
    if (!this.canRipenEver()) { sysLine(g, 'ripen.locked'); return false; }
    if (st.flags['husk.job']) { sysLine(g, 'ripen.husk'); return false; }
    if (st.ripen >= RIPEN_MAX) { sysLine(g, 'ripen.max'); this._openRipen(opts); return false; }
    const need = this.need();
    if (st.essence >= need) sysSay(g, 'levelup.offer');
    else sysLine(g, 'ripen.short', { need });
    this._openRipen(opts);
    return true;
  },

  /** 숙성 거부(보류). 진액 보존, 포인트 없음, 거부 누적 +1. */
  refuseRipen() {
    const g = this.game, st = g.state;
    st.sys.refusals++; st.sys.ripenRefusals++;
    sysSay(g, 'levelup.refuse', { n: st.sys.ripenRefusals });
    g.events.emit('stats:refuse', { n: st.sys.ripenRefusals, total: st.sys.refusals });
    g.events.emit('refusal', { kind: 'ripen', total: st.sys.refusals });
    if (st.sys.ripenRefusals >= RIPEN_REFUSE_HUSK && !g.flag('husk.unlocked')) {
      g.setFlag('husk.unlocked', true);
      sysLine(g, 'ripen.husk.open');
    }
  },

  /** 쭉정이 전직 가능 여부(GDD 10.6): 거부 누적 해금 + 9화 이후 + 아직 미전직. */
  canTakeHusk() {
    const g = this.game, st = g.state;
    return !!(st && g.flag('husk.unlocked') && !st.flags['husk.job'] && (st.chapter || 1) >= HUSK_CONFIRM_CHAPTER);
  },
  /** 쭉정이 전직 확정(되돌릴 수 없음). husk.job·job.chaff·husk.alertsOff, 당도 −30, 'husk:job'·'job' 이벤트. */
  takeHuskJob() {
    const g = this.game, st = g.state;
    if (!this.canTakeHusk()) { if (st && g.flag('husk.unlocked') && !st.flags['husk.job']) sysLine(g, 'husk.wait'); return false; }
    sysLine(g, 'husk.done');
    g.setFlag('husk.job', true);
    g.setFlag('job.chaff', true);
    g.setFlag('husk.alertsOff', true);
    this.addSugar(HUSK_SUGAR, 'husk');
    this._recompute(g);
    g.events.emit('husk:job', { chapter: st.chapter || 1 });
    g.events.emit('job', { id: 'chaff', husk: true });
    return true;
  },

  /** 숙성 확정. cost: {type:'memory', id} | {type:'hp'}. 성공 시 true. UI 없이도 쓸 수 있다(컷신·테스트). */
  confirmRipen(cost) {
    const g = this.game, st = g.state;
    if (isOpen(g)) return false; // 자유 탐험은 levelUp(stat)만 쓴다(기억·체력 대가 없음)
    if (st.ripen >= RIPEN_MAX || st.flags['husk.job']) return false;
    const need = this.need();
    if (st.essence < need) return false;
    if (cost?.type === 'hp') {
      if ((st.hp.ripenPenalty || 0) + RIPEN_HP_COST > RIPEN_HP_CAP) { sysLine(g, 'hp.cap'); return false; }
    } else if (!cost?.id || st.memories[cost.id] === 'burned' || !this._byId.has(cost.id)) return false;
    if (!this.spendEssence(need)) return false;
    const first = st.ripen === 1;
    let nameLetter = false;
    if (cost.type === 'hp') { this.penalizeMaxHp(RIPEN_HP_COST, 'ripen'); sysLine(g, 'ripen.hp', { n: RIPEN_HP_COST }); }
    else {
      nameLetter = this._byId.get(cost.id).kind === 'name';
      this.burnMemory(cost.id, { stat: cost.stat });
      // 기억을 태워 익으면 그만큼 달아진다(수확에 가까워진다)
      this.addSugar(RIPEN_MEMORY_SUGAR, 'ripen');
    }
    st.ripen++;
    st.stats.pts++;
    // 숙성 3단계마다 특기 하나: 셋 중에 고른다(숙성 화면에서 바로, 또는 나중에 쉼터·상태 탭에서)
    if (perkAtLevel(st.ripen) && st.perks.picks.length + st.perks.pending < PERK_ORDER.length) st.perks.pending++;
    this._recompute(g);
    sysSay(g, 'levelup.done', { n: st.ripen });
    g.events.emit('stats:ripen', { level: st.ripen, cost: cost.type === 'hp' ? 'hp' : cost.id, nameLetter, perk: perkAtLevel(st.ripen) });
    if (first && !g.flag('hasol.firstRipen')) {
      g.setFlag('hasol.firstRipen', true);
      const line = nameLetter ? '…그건 팔지 마. 이름은 마지막까지 남겨 둬.' : '…다음엔 이름은 팔지 마.';
      setTimeout(() => whisper(g, line, 4), 900);
    }
    return true;
  },

  // ---------------------------------------------------------------- 숙성 화면(잔향첩 추천 6칸 + 전체 보기, 대가 토글, 2클릭)
  _openRipen(opts = {}) {
    const g = this.game, st = g.state;
    if (typeof document === 'undefined' || !g.ui?.openModal) return;
    if (this._modal) return;
    ensureStyle();
    const ui = { cost: 'memory', sel: null, all: false, done: false, lastLevel: st.ripen, stat: null };
    const root = h('div.wf-sys.wf-ripen');
    const render = () => {
      root.innerHTML = '';
      const need = this.need();
      const can = st.ripen < RIPEN_MAX && st.essence >= need && !st.flags['husk.job'];
      const hpUsed = st.hp.ripenPenalty || 0;
      const hpOk = hpUsed + RIPEN_HP_COST <= RIPEN_HP_CAP;
      root.appendChild(h('h3', {}, '[안내] 숙성(레벨 업)'));
      root.appendChild(h('div.wf-row', {},
        h('span', {}, `숙성 ${st.ripen}${st.ripen < RIPEN_MAX ? ` → ${st.ripen + 1}` : ''}`),
        h('span.wf-sp'),
        h('span', { class: can ? '' : 'wf-warn' }, `진액(경험치) ${st.essence.toLocaleString()} / ${Number.isFinite(need) ? need.toLocaleString() : '—'}`)));
      root.appendChild(h('div.wf-rule'));
      if (!ui.done) {
        root.appendChild(h('div.wf-line', {}, can ? '[안내] 숙성이 가능합니다.' : st.ripen >= RIPEN_MAX ? '[안내] 숙성 상한입니다.' : '[안내] 진액이 부족합니다.'));
        root.appendChild(h('div.wf-line.wf-dim', {}, `[안내] 정산 비용: 대가 1건. 보상: 스탯 포인트 1. 기억으로 내면 당도 +${RIPEN_MEMORY_SUGAR}(당도가 100이 되면 수확당한다).`));
        root.appendChild(h('div.wf-line.wf-dim', {}, `[안내] 숙성 ${PERK_EVERY}단계마다 특기 하나를 셋 중에서 고릅니다. 다음 특기: 숙성 ${this.nextPerkLevel()}.`));
        // cost toggle
        const bMem = h('button.wf-btn', { class: ui.cost === 'memory' ? 'wf-btn on' : 'wf-btn', onclick: () => { ui.cost = 'memory'; render(); } }, '기억 1조각');
        const bHp = h('button.wf-btn', { class: ui.cost === 'hp' ? 'wf-btn on' : 'wf-btn', disabled: !hpOk, onclick: () => { ui.cost = 'hp'; ui.sel = null; render(); } }, `최대 체력 −${RIPEN_HP_COST}`);
        root.appendChild(h('div.wf-row', {}, h('span.wf-dim', {}, '대가'), bMem, bHp, h('span.wf-tag', {}, `체력 대가 누적 −${hpUsed} / −${RIPEN_HP_CAP}`)));
        if (ui.cost === 'memory') {
          const list = this.memories();
          const rec = new Set(this.recommend(6));
          const shown = ui.all ? list : list.filter((m) => rec.has(m.id));
          root.appendChild(h('div.wf-row', {},
            h('span.wf-dim', {}, ui.all ? `잔향첩 전체 ${list.length}칸 · 남은 기억 ${this.keptCount()}` : '잔향첩 추천 6칸'),
            h('span.wf-sp'),
            h('button.wf-btn', { onclick: () => { ui.all = !ui.all; render(); } }, ui.all ? '추천만 보기' : '전체 보기')));
          const grid = h('div.wf-grid');
          for (const m of shown) {
            const burned = m.status === 'burned';
            const cls = ['wf-cell', m.kind === 'name' ? 'name' : '', burned ? 'burned' : '', m.status === 'regained' ? 'regained' : '', rec.has(m.id) && ui.all && !burned ? 'rec' : '', !ui.all && !burned ? 'rec' : '', ui.sel === m.id ? 'sel' : ''].filter(Boolean).join(' ');
            const cell = h('button', { class: cls, disabled: burned, title: m.flavor || '' },
              h('span.k', {}, m.kindLabel + (m.status === 'regained' ? ' · 복원' : '')),
              m.kind === 'name' ? h('span.ch', {}, m.letter || '') : h('span', {}, m.label),
              h('span.b', {}, burned ? '정산 완료' : m.bonus));
            if (!burned) cell.addEventListener('click', () => { ui.sel = ui.sel === m.id ? null : m.id; render(); });
            grid.appendChild(cell);
          }
          root.appendChild(grid);
          const selM = ui.sel ? list.find((x) => x.id === ui.sel) : null;
          root.appendChild(h('div.wf-line.wf-dim', { style: { minHeight: '22px', marginTop: '8px' } },
            selM ? `선택: ${selM.kind === 'name' ? `이름 글자 '${selM.letter}'` : selM.label} · ${selM.bonus}${selM.status === 'regained' ? ' (되찾은 기억: 다시 내면 보너스가 다시 붙는다)' : ''}` : '[안내] 선택하십시오.'));
          // 이름 글자: 올릴 스탯 하나를 고른다(기본은 주 스탯)
          if (selM && selM.kind === 'name') {
            const cur = ui.stat || this.primaryStat();
            const row = h('div.wf-row', {}, h('span.wf-dim', {}, `올릴 스탯 +${NAME_LETTER_STAT}`));
            for (const k of STAT_KEYS) row.appendChild(h('button', { class: cur === k ? 'wf-btn on' : 'wf-btn', onclick: () => { ui.stat = k; render(); } }, STAT_NAMES[k]));
            root.appendChild(row);
          }
        } else {
          root.appendChild(h('div.wf-line.wf-dim', { style: { margin: '10px 0 2px' } }, `최대 체력 ${this.derived.hpMax} → ${this.derived.hpMax - RIPEN_HP_COST}. 영구 적용. ${Math.floor(RIPEN_HP_CAP / RIPEN_HP_COST)}번까지만 낼 수 있다.`));
          root.appendChild(h('div.wf-line.wf-dim', { style: { margin: '0 0 10px' } }, `받은 포인트를 지구에 넣어도 체력은 +8이다. 결국 체력에서 ${RIPEN_HP_COST - 8}만큼 손해를 보는 선택이고, 그 값으로 기억과 이름을 지킨다.`));
        }
        // 쭉정이 전직(GDD 10.6): 해금 후 흰 등의 숙성 화면에서 제안, 9화 이후 되묻고 확정
        if (g.flag('husk.unlocked') && !st.flags['husk.job']) {
          root.appendChild(h('div.wf-rule'));
          const okHusk = this.canTakeHusk();
          root.appendChild(h('div.wf-line.wf-warn', {}, okHusk ? '[경고] 분류 재검토 대상. 쭉정이로 남을 수 있습니다.' : `[경고] 분류 재검토 대상. ${HUSK_CONFIRM_CHAPTER}화 이후 확정 가능.`));
          root.appendChild(h('div.wf-line.wf-dim', {}, '숙성 영구 불가 · 당도 획득 −60% · 마름 스킬 사용 불가 · 마름 알림 차단 · 당도 −30. 되돌릴 수 없음.'));
          root.appendChild(h('div.wf-row', {},
            h('button.wf-btn', { disabled: !okHusk, onclick: async () => {
              const S = g.sys.screens;
              if (S?.confirm && !await S.confirm({ text: '쭉정이로 남는다. 되돌릴 수 없다.', fine: '숙성 영구 불가 · 당도 획득 −60% · 마름 스킬 사용 불가 · 당도 −30', yes: '쭉정이로 남는다', no: '취소', danger: true })) return;
              if (!root.isConnected && 'isConnected' in root) return; // 묻는 사이에 창이 닫혔다
              if (this.takeHuskJob()) close(); else render();
            } }, '쭉정이로 남기')));
        }
        root.appendChild(h('div.wf-rule'));
        const ready = can && (ui.cost === 'hp' ? hpOk : !!ui.sel);
        root.appendChild(h('div.wf-row', {},
          h('button.wf-btn.main', { disabled: !ready, onclick: () => {
            if (!this.confirmRipen(ui.cost === 'hp' ? { type: 'hp' } : { type: 'memory', id: ui.sel, stat: ui.stat || undefined })) { render(); return; }
            ui.sel = null; ui.done = true; render();
          } }, '정산'),
          h('button.wf-btn', { disabled: !can, onclick: () => { this.refuseRipen(); close(); } }, '보류'),
          h('span.wf-sp'),
          h('button.wf-btn', { onclick: () => close() }, '닫기')));
      } else {
        root.appendChild(h('div.wf-line', {}, `[안내] 숙성 ${st.ripen}단계를 축하합니다.`));
        if (this._perkBlock(root, render)) root.appendChild(h('div.wf-rule'));
        root.appendChild(h('div.wf-line.wf-dim', {}, `잔여 포인트 ${st.stats.pts}`));
        const row = h('div.wf-row');
        for (const k of STAT_KEYS) {
          row.appendChild(h('span.wf-stat', {}, `${STAT_NAMES[k]} ${this.derived[k]}`,
            h('button.wf-btn', { disabled: st.stats.pts <= 0, onclick: () => { this.allocate(k); render(); } }, '+')));
        }
        root.appendChild(row);
        root.appendChild(h('div.wf-rule'));
        const again = st.ripen < RIPEN_MAX && st.essence >= this.need();
        root.appendChild(h('div.wf-row', {},
          h('button.wf-btn', { disabled: !again, onclick: () => { ui.done = false; ui.cost = 'memory'; render(); } }, '다시 숙성'),
          h('span.wf-sp'),
          h('button.wf-btn.main', { onclick: () => close() }, '닫기')));
      }
    };
    let closeFn = null;
    const close = () => { if (closeFn) closeFn(); };
    render();
    const startLevel = st.ripen;
    closeFn = g.ui.openModal(root, {
      keys: true,
      onClose: () => {
        this._modal = null;
        if (st.stats.pts > 0) sysLine(g, 'pts', { n: st.stats.pts });
        // 마름 기술 하사(숙성 3·6·10·14) — 이번에 지나간 단계 중 아직 묻지 않은 것
        const MS = g.sys.maleumSkills;
        for (const L of SKILL_OFFER_LEVELS) if (L > startLevel && L <= st.ripen) { MS?.offer?.(L); break; }
        opts.onClose?.();
      },
    });
    this._modal = { root, close };
  },

  // ---------------------------------------------------------------- 특성
  addTrait(id, silent = false) {
    const st = this.game.state;
    id = traitId(id);
    if (!TRAITS[id] || st.traits.owned.includes(id)) return false;
    st.traits.owned.push(id);
    if (st.traits.equipped.length < TRAIT_SLOTS) st.traits.equipped.push(id);
    if (!silent) sysLine(this.game, 'trait', { t: TRAITS[id].name });
    this.game.events.emit('trait', { id, equipped: st.traits.equipped.includes(id) });
    return true;
  },
  equipTrait(id) {
    const st = this.game.state;
    if (!st.traits.owned.includes(id) || st.traits.equipped.includes(id) || st.traits.equipped.length >= TRAIT_SLOTS) return false;
    st.traits.equipped.push(id);
    this.game.events.emit('trait:equip', { id, on: true });
    return true;
  },
  unequipTrait(id) {
    const st = this.game.state;
    const i = st.traits.equipped.indexOf(id);
    if (i < 0) return false;
    st.traits.equipped.splice(i, 1);
    this.game.events.emit('trait:equip', { id, on: false });
    return true;
  },
  traits() {
    const st = this.game.state;
    return TRAIT_ORDER.map((id) => ({ ...TRAITS[id], owned: st.traits.owned.includes(id), equipped: st.traits.equipped.includes(id) }));
  },

  _count(k) { const c = this.game?.state?.sys?.counters; if (!c) return; c[k] = (c[k] || 0) + 1; this._checkT = Math.min(this._checkT, 0.2); },

  _autoTraits() {
    const g = this.game, st = g.state;
    if (!st?.traits) return;
    const c = st.sys.counters || {};
    for (const id of TRAIT_ORDER) {
      if (st.traits.owned.includes(id)) continue;
      const w = TRAITS[id].when;
      let ok = false;
      if (w.origin) ok = st.origin.job === w.origin;
      else if (w.flag) ok = w.flag.some((k) => !!st.flags[k]);
      else if (w.count) ok = (c[w.count] || 0) >= w.n;
      else if (w.state) ok = this._traitState(w.state);
      if (ok) this.addTrait(id);
    }
  },
  _traitState(k) {
    const g = this.game, st = g.state;
    switch (k) {
      case 'allNameBurned': return this._allNamesBurned();
      case 'achieveRefused3': return (st.sys.achieveRefusals || 0) >= 3;
      case 'sugar50': return st.sugar >= 50;
      case 'tailwind7': return !!g.sys.contracts?.heldDays && g.sys.contracts.heldDays('kkoribaram') >= 7;
      case 'deaths20': return Math.max(st.ledger?.deaths || 0, st.sys.counters?.deaths || 0) >= 20;
      case 'watch10': return (st.sys.watch || 0) >= 10;
      default: return false;
    }
  },

  // ---------------------------------------------------------------- 숙련과 흉터
  /** 계약·마름 스킬 1회 사용 기록. key 예: 'c:hime', 'm:harvest'. */
  addMastery(key) {
    const st = this.game.state, M = st.skills.mastery;
    const before = masteryLevelOf(M[key] || 0);
    M[key] = (M[key] || 0) + 1;
    const after = masteryLevelOf(M[key]);
    if (after > before) {
      sysLine(this.game, 'mastery', { n: after });
      this.game.events.emit('mastery', { key, level: after });
      this.game.events.emit('scar', { total: this.scars(), key });
    }
    return after;
  },
  masteryLevel(key) { return masteryLevelOf(this.game.state.skills?.mastery?.[key] || 0); },
  masteryPower(key) { return 1 + MASTERY_POWER * this.masteryLevel(key); },
  masteryRecoveryMul(key) { return 1 + MASTERY_RECOVERY * this.masteryLevel(key); },
  /** 흉터 데칼 수 = 모든 숙련 단계의 합 */
  scars() { let n = 0; const M = this.game.state.skills?.mastery || {}; for (const k in M) n += masteryLevelOf(M[k]); return n; },
  /**
   * 화덕의 흉터 치유(소금 5): 숙련 2 내림.
   * healScar() 인자 없이 부르면(restSites — 소금은 호출 측이 이미 냈다) 가장 깊은 흉터를 고르고 소금을 받지 않는다.
   */
  healScar(key, cost) {
    const st = this.game.state, M = st.skills.mastery;
    if (cost == null) cost = key == null ? 0 : 5;
    if (key == null) key = this.topMastery();
    if (!key) return false;
    const lv = masteryLevelOf(M[key] || 0);
    if (lv <= 0) return false;
    if (cost > 0 && !this.spendSalt(cost)) return false;
    const target = Math.max(0, lv - 2);
    M[key] = target > 0 ? MASTERY_STEPS[target - 1] : 0;
    this.game.events.emit('scar', { total: this.scars(), key, healed: true });
    return true;
  },
  /** 가장 숙련이 높은 키(화덕 UI 기본 선택용) */
  topMastery() { const M = this.game.state.skills?.mastery || {}; let best = null, bl = 0; for (const k in M) { const l = masteryLevelOf(M[k]); if (l > bl) { bl = l; best = k; } } return best; },
};
